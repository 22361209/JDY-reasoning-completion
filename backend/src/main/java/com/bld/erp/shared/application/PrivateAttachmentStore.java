package com.bld.erp.shared.application;

import com.bld.erp.system.tenant.PrivateImageRoot;
import com.bld.erp.system.tenant.TenantContext;
import java.io.*;
import java.nio.file.*;
import java.nio.file.attribute.PosixFilePermissions;
import java.security.MessageDigest;
import java.util.*;
import java.util.zip.ZipInputStream;
import org.slf4j.LoggerFactory;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.http.HttpStatus.*;

public final class PrivateAttachmentStore {
    private PrivateAttachmentStore() {}
    public static final int MAX = 10 * 1024 * 1024;
    private static final Map<String,String> TYPES = Map.of(
        "pdf","application/pdf","jpeg","image/jpeg","jpg","image/jpeg","png","image/png","webp","image/webp",
        "xls","application/vnd.ms-excel","doc","application/msword",
        "xlsx","application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "docx","application/vnd.openxmlformats-officedocument.wordprocessingml.document");
    public record FileInfo(UUID id,String name,String key,String type,int size,String hash) {}

    private static ResponseStatusException invalid() {
        return new ResponseStatusException(BAD_REQUEST,"附件格式或文件名无效，请上传 PDF、图片、Excel 或 Word");
    }

    private static boolean office(byte[] data,String prefix) throws IOException {
        boolean types=false,document=false;
        String main=prefix.equals("xl/")?"xl/workbook.xml":"word/document.xml";
        long limit=Math.min(64L*1024*1024,Math.max(1024L*1024,data.length*100L));
        int total=0,count=0;
        var names=new HashSet<String>();
        byte[] buffer=new byte[8192];
        try (var zip=new ZipInputStream(new ByteArrayInputStream(data))) {
            for (var entry=zip.getNextEntry();entry!=null;entry=zip.getNextEntry()) {
                String name=entry.getName();
                String lower=name.toLowerCase(Locale.ROOT);
                boolean manifest=name.equals("[Content_Types].xml");
                boolean excelPart=prefix.equals("xl/") && (lower.matches("xl/printersettings/printersettings[0-9]+[.]bin")
                    || lower.matches("xl/drawings/vmldrawing[0-9]+[.]vml"));
                if (++count>2000 || !names.add(lower) || name.contains("..") || name.startsWith("/")
                        || name.contains("\\") || name.contains(":") || name.contains("//")
                        || lower.contains("vbaproject") || lower.contains("activex") || lower.contains("macrosheets/")
                        || !(manifest || name.startsWith(prefix) || name.startsWith("_rels/")
                            || name.startsWith("docProps/") || name.startsWith("customXml/"))
                        || !(entry.isDirectory() || excelPart || lower.matches(".+[.](xml|rels|jpe?g|png|gif|bmp|emf|wmf|tiff?)")))
                    return false;
                var xml=manifest || name.equals(main) ? new ByteArrayOutputStream() : null;
                int length=0;
                for(int n;(n=zip.read(buffer))!=-1;) {
                    length+=n;
                    total+=n;
                    if(total>limit || (manifest && length>1024*1024)
                            || (name.equals(main) && length>4*1024*1024)) return false;
                    if(xml!=null) xml.write(buffer,0,n);
                }
                if(xml!=null) {
                    if(!validXml(xml.toByteArray(),manifest,main)) return false;
                    if(manifest) types=true;
                    else document=true;
                }
            }
        }
        return types && document;
    }

    private static boolean validXml(byte[] data,boolean manifest,String main) {
        var factory=javax.xml.stream.XMLInputFactory.newFactory();
        factory.setProperty(javax.xml.stream.XMLInputFactory.SUPPORT_DTD,false);
        factory.setProperty(javax.xml.stream.XMLInputFactory.IS_SUPPORTING_EXTERNAL_ENTITIES,false);
        boolean sheet=main.startsWith("xl/");
        String root=manifest?"Types":sheet?"workbook":"document";
        String mime=TYPES.get(sheet?"xlsx":"docx")+".main+xml";
        boolean first=true,found=false;
        try {
            var xml=factory.createXMLStreamReader(new ByteArrayInputStream(data));
            try {
                while(xml.hasNext()) {
                    int event=xml.next();
                    if(event==javax.xml.stream.XMLStreamConstants.DTD) return false;
                    if(!xml.isStartElement()) continue;
                    if(first && !root.equals(xml.getLocalName())) return false;
                    first=false;
                    if(manifest) {
                        String type=Objects.toString(xml.getAttributeValue(null,"ContentType"),"");
                        if(type.toLowerCase(Locale.ROOT).matches(".*(macro|vba|script|activex).*")) return false;
                        if("Override".equals(xml.getLocalName()) && ("/"+main).equals(xml.getAttributeValue(null,"PartName"))) {
                            if(found || !mime.equals(type)) return false;
                            found=true;
                        }
                    }
                }
                return !first && (!manifest || found);
            } finally { xml.close(); }
        } catch(javax.xml.stream.XMLStreamException e) { return false; }
    }

    private static String hash(byte[] bytes) {
        try { return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes)); }
        catch (java.security.NoSuchAlgorithmException e) { throw new IllegalStateException(e); }
    }

    public static FileInfo identify(String raw,byte[] bytes) {
        if (bytes.length>MAX) throw new ResponseStatusException(PAYLOAD_TOO_LARGE,"单文件不能超过 10 MiB");
        String name=Objects.toString(raw,"").strip();
        if(name.codePointCount(0,name.length())>255 || name.matches("(?s).*[\\p{Cntrl}/\\\\\"<>].*") || name.lastIndexOf('.')<=0) throw invalid();
        String ext=name.substring(name.lastIndexOf('.')+1).toLowerCase(Locale.ROOT);
        String sig=HexFormat.of().formatHex(bytes,0,Math.min(12,bytes.length));
        try {
            boolean ok=switch (ext) {
                case "pdf","jpeg","jpg","png" -> {
                    AttachmentContent.validate(TYPES.get(ext),bytes);
                    yield true;
                }
                case "webp" -> sig.matches("52494646.{8}57454250") && bytes.length>=20
                    && java.nio.ByteBuffer.wrap(bytes).order(java.nio.ByteOrder.LITTLE_ENDIAN).getInt(4)==bytes.length-8
                    && Set.of("VP8 ","VP8L","VP8X").contains(new String(bytes,12,4,java.nio.charset.StandardCharsets.US_ASCII));
                case "xls","doc" -> sig.startsWith("d0cf11e0a1b11ae1") && bytes.length>=512
                    && bytes[28]==(byte)0xfe && bytes[29]==(byte)0xff;
                case "xlsx","docx" -> sig.startsWith("504b0304") && office(bytes,ext.equals("xlsx")?"xl/":"word/");
                default -> false;
            };
            if (!ok) throw invalid();
        } catch(IOException | IllegalArgumentException e) { throw invalid(); }
        UUID id=UUID.randomUUID();
        return new FileInfo(id,name,id+"."+ext,TYPES.get(ext),bytes.length,hash(bytes));
    }

    private static Path location(UUID account,String key,boolean create) throws IOException {
        if (!key.matches("[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}[.](pdf|jpg|jpeg|png|webp|xlsx?|docx?)")) throw invalid();
        Path dir=PrivateImageRoot.root().toRealPath();
        var rights=PosixFilePermissions.fromString("rwx------");
        for (String part:List.of(account.toString(),"sales-order-attachments")) {
            Path next=dir.resolve(part);
            if (create) {
                try { Files.createDirectory(next,PosixFilePermissions.asFileAttribute(rights)); }
                catch(FileAlreadyExistsException exists) { /* validate shared directory below */ }
            }
            if (!Files.isDirectory(next,LinkOption.NOFOLLOW_LINKS) || !next.toRealPath().equals(next)
                    || !Files.getPosixFilePermissions(next,LinkOption.NOFOLLOW_LINKS).equals(rights))
                throw new IOException("私有附件目录不可用");
            dir=next;
        }
        Path path=dir.resolve(key);
        if(Files.isSymbolicLink(path)) throw new IOException("附件路径不可用");
        return path;
    }

    private static UUID account() { return UUID.fromString(TenantContext.requireTenant().accountSetId()); }
    private static void discard(UUID account,String key) {
        try { Files.deleteIfExists(location(account,key,false)); }
        catch(IOException | RuntimeException e) {
            LoggerFactory.getLogger(PrivateAttachmentStore.class).warn("订单附件物理清理失败，账套 {}，存储键 {}",account,key,e);
        }
    }

    public static final class Staged implements AutoCloseable {
        private final UUID tenant=account();
        private final FileInfo file;
        private final Path path;
        private boolean published;

        private Staged(FileInfo file) throws IOException {
            this.file=file;
            path=Files.createTempFile(location(tenant,file.key,true).getParent(),".order-",".part",
                PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rw-------")));
        }

        public void publish() {
            if(!tenant.equals(account()) || !TransactionSynchronizationManager.isActualTransactionActive())
                throw new IllegalStateException();
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override public void afterCompletion(int status) {
                    if (published && status==STATUS_ROLLED_BACK) discard(tenant,file.key);
                }
            });
            try {
                Files.move(path,location(tenant,file.key,false),StandardCopyOption.ATOMIC_MOVE);
                published=true;
            } catch(IOException e) { throw new UncheckedIOException("发布订单附件失败",e); }
        }

        @Override public void close() {
            if(published) return;
            try { Files.deleteIfExists(path); }
            catch(IOException e) { LoggerFactory.getLogger(PrivateAttachmentStore.class).warn("清理订单临时附件失败 {}",file.id,e); }
        }
    }

    public static Staged stage(FileInfo file,byte[] bytes) {
        if(TransactionSynchronizationManager.isActualTransactionActive()) throw new IllegalStateException();
        try {
            var staged=new Staged(file);
            try(var out=java.nio.channels.FileChannel.open(staged.path,StandardOpenOption.WRITE,LinkOption.NOFOLLOW_LINKS)) {
                var buffer=java.nio.ByteBuffer.wrap(bytes);
                while(buffer.hasRemaining()) out.write(buffer);
                out.force(true);
                return staged;
            } catch(IOException | RuntimeException e) {
                staged.close();
                throw e;
            }
        } catch(IOException e) { throw new UncheckedIOException("写入订单附件失败",e); }
    }

    public static byte[] read(String key,int size,String digest) {
        try {
            Path path=location(account(),key,false);
            if(!Files.isRegularFile(path,LinkOption.NOFOLLOW_LINKS) || Files.size(path)!=size || size>MAX
                    || !Files.getAttribute(path,"unix:nlink",LinkOption.NOFOLLOW_LINKS).equals(1)) throw new IOException();
            try(var input=Files.newInputStream(path,LinkOption.NOFOLLOW_LINKS)) {
                byte[] data=input.readNBytes(MAX+1);
                if(data.length!=size || !hash(data).equals(digest)) throw new IOException();
                return data;
            }
        } catch(IOException e) { throw new ResponseStatusException(CONFLICT,"附件缺失或损坏，请联系管理员"); }
    }

    public static void removeAfterCommit(List<String> keys) {
        if(keys.isEmpty()) return;
        var tenant=account();
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override public void afterCommit() { keys.forEach(key->discard(tenant,key)); }
        });
    }
}
