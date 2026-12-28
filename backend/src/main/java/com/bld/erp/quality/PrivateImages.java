package com.bld.erp.quality;

import com.bld.erp.system.tenant.*;
import java.io.*;
import java.nio.file.*;
import java.nio.file.attribute.PosixFilePermissions;
import java.security.*;
import java.util.*;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.locks.ReentrantLock;
import java.nio.channels.*;
import org.springframework.stereotype.Component;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.transaction.support.*;
import static com.bld.erp.quality.QualityService.check;

@Component
class PrivateImages {
    private static final org.slf4j.Logger LOG = org.slf4j.LoggerFactory.getLogger(PrivateImages.class);
    record Image(byte[] data, String mime, int width, int height) {}
    private final TenantJdbc db;
    PrivateImages(TenantJdbc db) { this.db=db; }

    private static final java.nio.file.attribute.FileAttribute<?> DIRECTORY =
        PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rwx------"));
    private static final java.nio.file.attribute.FileAttribute<?> FILE =
        PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rw-------"));
    static Path root() { return PrivateImageRoot.root(); }

    static Path file(UUID id,int version,boolean create) throws IOException {
        var tenant=TenantContext.requireTenant();
        Path base=root(),p=base;
        for(String key:List.of(tenant.accountSetId(),tenant.databaseId(),id.toString())) {
            p=p.resolve(UUID.fromString(key).toString());
            if(create && !Files.exists(p,LinkOption.NOFOLLOW_LINKS)) {
                try { Files.createDirectory(p,DIRECTORY); } catch(FileAlreadyExistsException race) { /* verify below */ }
            }
            check(Files.isDirectory(p,LinkOption.NOFOLLOW_LINKS));
        }
        p=p.resolve(Integer.toString(version));
        check(!Files.isSymbolicLink(p));
        check((create?p.getParent():p).toRealPath().startsWith(base.toRealPath()));
        return p;
    }

    static String digest(byte[] data) {
        try { return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(data)); }
        catch(NoSuchAlgorithmException impossible) { throw new IllegalStateException(impossible); }
    }

    record Staged(Path path,String mime,int bytes,String sha256,int width,int height) {}

    // All byte writes, fsync and checksums happen before acquiring the publication transaction.
    static final class Batch implements AutoCloseable {
        final Path work;
        final List<Staged> files=new ArrayList<>();

        Batch() {
            try { work=Files.createTempDirectory(root(),".render-",DIRECTORY); }
            catch(IOException e) { throw new UncheckedIOException(e); }
        }
        void stage(String name,Image image) throws IOException {
            Path path=work.resolve(name);
            try(var out=FileChannel.open(path,Set.of(StandardOpenOption.CREATE_NEW,StandardOpenOption.WRITE),FILE)) {
                var buf=java.nio.ByteBuffer.wrap(image.data);
                while(buf.hasRemaining()) out.write(buf);
                out.force(true);
            }
            files.add(new Staged(path,image.mime,image.data.length,digest(image.data),image.width,image.height));
        }
        void addPhoto(Image original) throws RenderBusy {
            try(var photo=new Batch()) {
                render(photo,original,true);
                var source=photo.files.getFirst();
                var path=Files.move(source.path,work.resolve("photo-"+files.size()),StandardCopyOption.ATOMIC_MOVE);
                files.add(new Staged(path,source.mime,source.bytes,source.sha256,source.width,source.height));
            } catch(IOException e) { throw new UncheckedIOException(e); }
        }
        @Override public void close() {
            try {
                try(var entries=Files.newDirectoryStream(work)) {
                    for (Path entry : entries) {
                        try { Files.delete(entry); }
                        catch (IOException e) { LOG.warn("未能删除转图临时文件 {}", entry.getFileName(), e); }
                    }
                }
                Files.delete(work);
            } catch(IOException | DirectoryIteratorException e) {
                LOG.warn("未能清理转图临时目录 {}", work.getFileName(), e);
            }
        }
    }

    static UUID publish(int version, Staged image) {
        UUID id=UUID.randomUUID();

        try {
            Path p=file(id,version,true);
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                public void afterCompletion(int status) {
                    if(status==STATUS_ROLLED_BACK) try { Files.deleteIfExists(p); Files.delete(p.getParent()); }
                    catch(IOException failure) { throw new UncheckedIOException(failure); }
                }
            });
            Files.move(image.path,p,StandardCopyOption.ATOMIC_MOVE);
            return id;
        } catch(IOException error) { throw new UncheckedIOException(error); }
    }

    UUID save(UUID owner,int version,String kind,int ordinal,Staged image) {
            UUID id=publish(version,image);
            boolean photo=kind.equals("PHOTO");
            db.update("""
                INSERT INTO quality_file(id,version,drawing_id,inspection_id,kind,ordinal,mime,bytes,sha256,width,height)
                VALUES(?,?,?,?,?,?,?,?,?,?,?)
                """,id,version,photo?null:owner,photo?owner:null,kind,ordinal,image.mime,image.bytes,
                image.sha256,image.width,image.height);
            return id;
    }

    static Image upload(String name,String mime,String encoded,boolean photo) {
        check(name.matches("[^/\\\\.\\p{Cntrl}]{1,120}\\.[a-zA-Z]+"));
        if(encoded.length()>(photo?533336:13981016)) {
            if(photo) throw QualityService.bad();
            throw drawingTooLarge();
        }
        byte[] data;
        try { data=Base64.getDecoder().decode(encoded); }
        catch(IllegalArgumentException invalid) { throw QualityService.bad(); }
        if(!photo && data.length>10485760) throw drawingTooLarge();
        check(data.length>=8 && (!photo || data.length<=400000));
        String ext=name.substring(name.lastIndexOf('.')+1).toLowerCase(Locale.ROOT);
        String signature=HexFormat.of().formatHex(data,0,8);
        check(switch(mime) {
            case "image/jpeg" -> Set.of("jpg","jpeg").contains(ext) && signature.startsWith("ffd8ff");
            case "image/png" -> !photo && ext.equals("png") && signature.equals("89504e470d0a1a0a");
            case "application/pdf" -> !photo && ext.equals("pdf") && signature.startsWith("255044462d");
            default -> false;
        });
        return new Image(data,mime,0,0);
    }

    private static ResponseStatusException drawingTooLarge() {
        return new ResponseStatusException(HttpStatus.PAYLOAD_TOO_LARGE,"图纸原件不能超过 10 MiB");
    }

    private static final ReentrantLock RENDER=new ReentrantLock(true);

    // No rendering result exists when admission fails. Keep this separate from decoder errors.
    static final class RenderBusy extends Exception {}
    static final class InvalidMedia extends RuntimeException {}

    private static FileLock claim(FileChannel channel,long until) throws IOException,InterruptedException,RenderBusy {
        while(System.nanoTime()<until) {
            try {
                var lock=channel.tryLock();
                if(lock!=null) return lock;
            } catch(OverlappingFileLockException busy) { /* another context in the same JVM */ }
            Thread.sleep(50);
        }
        throw new RenderBusy();
    }

    // One bounded queue across JVMs on the shared private root. Neither lock needs a DB lease.
    static void render(Batch batch,Image original,boolean photo) throws RenderBusy {
        if(TransactionSynchronizationManager.isActualTransactionActive())
            throw new IllegalStateException("Cannot render inside a transaction");
        Path work=batch.work;
        try {
            batch.stage("source",original);
            long until=System.nanoTime()+TimeUnit.SECONDS.toNanos(10);
            if(!RENDER.tryLock(10,TimeUnit.SECONDS)) throw new RenderBusy();
            try(var channel=FileChannel.open(root().resolve(".render.lock"),
                    Set.of(StandardOpenOption.CREATE,StandardOpenOption.WRITE,LinkOption.NOFOLLOW_LINKS),FILE);
                var lock=claim(channel,until); var script=PrivateImages.class.getResourceAsStream("/quality-render.py")) {
                String code=new String(script.readAllBytes(),java.nio.charset.StandardCharsets.UTF_8);
                long deadline=System.nanoTime()+TimeUnit.SECONDS.toNanos(90);
                for(int i=0,count=1;i<count;i++) {
                    if(System.nanoTime()>=deadline) throw QualityService.RenderFailure.timeout();
                    var builder=new ProcessBuilder(System.getenv().getOrDefault("BLD_QUALITY_PYTHON","python3"),
                        "-I","-B","-c",code,"source",original.mime,Integer.toString(i),photo?"photo":"drawing").directory(work.toFile());
                    builder.environment().clear();
                    var process=builder.redirectOutput(ProcessBuilder.Redirect.DISCARD)
                        .redirectError(ProcessBuilder.Redirect.DISCARD).start();
                    try {
                        if(!process.waitFor(Math.min(deadline-System.nanoTime(),TimeUnit.SECONDS.toNanos(15)),
                            TimeUnit.NANOSECONDS)) throw QualityService.RenderFailure.timeout();
                        if(process.exitValue()==2) throw new InvalidMedia();
                        if(process.exitValue()==3) throw new ResponseStatusException(
                            HttpStatus.PAYLOAD_TOO_LARGE,"预览页超过 8 MiB，请降低图纸分辨率");
                        if(process.exitValue()!=0) {
                            LOG.warn("转图进程退出，状态码 {}",process.exitValue());
                            throw QualityService.RenderFailure.decoder();
                        }
                    } finally { process.destroyForcibly().waitFor(); }
                    String[] size=Files.readString(work.resolve("size")).split(" ");
                    count=Integer.parseInt(size[0]);
                    check(count>=1 && count<=10);
                    int width=Integer.parseInt(size[1]),height=Integer.parseInt(size[2]);
                    if(photo) {
                        // Inspection and shipment photos publish the decoded original only.
                        check(count==1 && Math.max(width,height)<=1600);
                        var source=batch.files.getFirst();
                        batch.files.set(0,new Staged(source.path,source.mime,source.bytes,source.sha256,width,height));
                    } else {
                        var page=work.resolve("page");
                        check(Files.size(page)<=8388608);
                        batch.stage("page-"+i,new Image(Files.readAllBytes(page),"image/png",width,height));
                    }
                }
            } finally { RENDER.unlock(); }
        } catch(IOException e) { throw new UncheckedIOException(e); }
        catch(InterruptedException e) { Thread.currentThread().interrupt(); throw QualityService.RenderFailure.interrupted(); }
    }
}
