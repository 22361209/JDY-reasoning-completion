package com.bld.erp.quality;

import com.bld.erp.system.tenant.*;
import java.io.*;
import java.nio.file.*;
import java.security.*;
import java.util.*;
import java.util.concurrent.TimeUnit;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.*;
import static com.bld.erp.quality.QualityService.check;

@Component
class PrivateImages {
    record Image(byte[] data, String mime, int width, int height) {}
    private final TenantJdbc db;
    PrivateImages(TenantJdbc db) { this.db=db; }

    static Path root() {
        var value=System.getenv("BLD_PRIVATE_ROOT");
        check(value!=null && Path.of(value).isAbsolute());
        var root=Path.of(value);
        for(Path p=root;p!=null;p=p.getParent()) check(!Files.isSymbolicLink(p));
        check(root.normalize().equals(root) && Files.isDirectory(root));
        try {
            check(Files.getPosixFilePermissions(root).stream().allMatch(bit->bit.name().startsWith("OWNER_")));
        } catch(IOException e) { throw new UncheckedIOException(e); }
        return root;
    }

    static Path file(UUID id,int version,boolean create) throws IOException {
        var tenant=TenantContext.requireTenant();
        Path p=root();
        for(String key:List.of(tenant.accountSetId(),tenant.databaseId(),id.toString())) {
            p=p.resolve(UUID.fromString(key).toString());
            if(create && !Files.exists(p,LinkOption.NOFOLLOW_LINKS)) {
                try { Files.createDirectory(p); } catch(FileAlreadyExistsException race) { /* verify below */ }
            }
            check(Files.isDirectory(p,LinkOption.NOFOLLOW_LINKS));
        }
        p=p.resolve(Integer.toString(version));
        check(!Files.isSymbolicLink(p));
        return p;
    }

    static String digest(byte[] data) {
        try { return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(data)); }
        catch(NoSuchAlgorithmException impossible) { throw new IllegalStateException(impossible); }
    }

    UUID save(UUID owner,int version,String kind,int ordinal,Image image) {
        UUID id=UUID.randomUUID();
        boolean photo=kind.equals("PHOTO");
        try {
            Path p=file(id,version,true);
            Files.createFile(p);
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                public void afterCompletion(int status) {
                    if(status==STATUS_ROLLED_BACK) try { Files.delete(p); Files.delete(p.getParent()); }
                    catch(IOException failure) { throw new UncheckedIOException(failure); }
                }
            });
            try(var out=java.nio.channels.FileChannel.open(p,StandardOpenOption.WRITE,LinkOption.NOFOLLOW_LINKS)) {
                var buf=java.nio.ByteBuffer.wrap(image.data);
                while(buf.hasRemaining()) out.write(buf);
                out.force(true);
            }
            db.update("""
                INSERT INTO quality_file(id,version,drawing_id,inspection_id,kind,ordinal,mime,bytes,sha256,width,height)
                VALUES(?,?,?,?,?,?,?,?,?,?,?)
                """,id,version,photo?null:owner,photo?owner:null,kind,ordinal,image.mime,image.data.length,
                digest(image.data),image.width,image.height);
            return id;
        } catch(IOException error) { throw new UncheckedIOException(error); }
    }

    static Image upload(String name,String mime,String encoded,boolean photo) {
        check(name.matches("[^/\\\\.\\p{Cntrl}]{1,120}\\.[a-zA-Z]+") && encoded.length()<=13981016);
        byte[] data;
        try { data=Base64.getDecoder().decode(encoded); }
        catch(IllegalArgumentException invalid) { throw QualityService.bad(); }
        check(data.length>=8 && data.length<=(photo?400000:10485760));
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

    // One OS lock across JVMs on the shared private root. No client paths or shell.
    static synchronized List<Image> render(Image original) {
        try(var channel=java.nio.channels.FileChannel.open(root().resolve(".render.lock"),
                StandardOpenOption.CREATE,StandardOpenOption.WRITE,LinkOption.NOFOLLOW_LINKS);
            var lock=channel.lock(); var script=PrivateImages.class.getResourceAsStream("/quality-render.py")) {
            String code=new String(script.readAllBytes(),java.nio.charset.StandardCharsets.UTF_8);
            Path work=Files.createTempDirectory(root(),".render-");
            try {
                Files.write(work.resolve("source"),original.data,StandardOpenOption.CREATE_NEW);
                long deadline=System.nanoTime()+TimeUnit.SECONDS.toNanos(90);
                List<Image> pages=new ArrayList<>();
                for(int i=0,count=1;i<count;i++) {
                    var builder=new ProcessBuilder(System.getenv().getOrDefault("BLD_QUALITY_PYTHON","python3"),
                        "-I","-B","-c",code,"source",original.mime,Integer.toString(i)).directory(work.toFile());
                    builder.environment().clear();
                    var process=builder.redirectError(ProcessBuilder.Redirect.DISCARD).start();
                    try {
                        check(process.waitFor(Math.min(deadline-System.nanoTime(),TimeUnit.SECONDS.toNanos(15)),
                            TimeUnit.NANOSECONDS) && process.exitValue()==0);
                    } finally { process.destroyForcibly().waitFor(); }
                    String[] size=Files.readString(work.resolve("size")).split(" ");
                    count=Integer.parseInt(size[0]);
                    var page=work.resolve("page");
                    check(count<=10 && Files.size(page)<=8388608);
                    pages.add(new Image(Files.readAllBytes(page),"image/png",Integer.parseInt(size[1]),Integer.parseInt(size[2])));
                }
                return pages;
            } finally {
                for(String name:List.of("source","size","page")) Files.deleteIfExists(work.resolve(name));
                Files.delete(work);
            }
        } catch(IOException e) { throw new UncheckedIOException(e); }
        catch(InterruptedException e) { Thread.currentThread().interrupt(); throw QualityService.bad(); }
    }
}
