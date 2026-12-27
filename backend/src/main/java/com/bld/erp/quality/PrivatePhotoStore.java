package com.bld.erp.quality;

import java.io.*;
import java.nio.file.*;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

/** Media boundary shared with production. Business ownership stays in the calling module. */
@Component
public class PrivatePhotoStore {
    public record Upload(String name, String mime, String data) {}
    public record Stored(UUID id, String mime, int bytes, String sha256) {}

    public static final class Prepared implements AutoCloseable {
        private final PrivateImages.Batch batch = new PrivateImages.Batch();

        public Stored publish() {
            var file = batch.files.getFirst();
            try {
                return new Stored(PrivateImages.publish(1,file),file.mime(),file.bytes(),file.sha256());
            } catch (ResponseStatusException ex) { throw storageFailure(ex); }
        }

        public void close() { batch.close(); }
    }

    public Prepared prepare(Upload upload) {
        if (upload == null || upload.data == null || upload.data.length()>533336 || upload.mime == null ||
            upload.name == null || !upload.name.matches("[^/\\\\.:\\p{Cntrl}]{1,120}\\.[a-zA-Z]+"))
            throw invalid();
        byte[] data;
        try { data=Base64.getDecoder().decode(upload.data); }
        catch (IllegalArgumentException invalid) { throw invalid(); }
        if (data.length<12 || data.length>400000) throw invalid();
        String suffix=upload.name.substring(upload.name.lastIndexOf('.')+1).toLowerCase(Locale.ROOT);
        String magic=HexFormat.of().formatHex(data,0,12);
        if (!switch(upload.mime) {
            case "image/jpeg" -> Set.of("jpg","jpeg").contains(suffix) && magic.startsWith("ffd8ff");
            case "image/png" -> suffix.equals("png") && magic.startsWith("89504e470d0a1a0a");
            case "image/webp" -> suffix.equals("webp") && magic.startsWith("52494646") && magic.endsWith("57454250");
            default -> false;
        }) throw invalid();
        var staged = new Prepared();
        try {
            staged.batch.addPhoto(new PrivateImages.Image(data,upload.mime,0,0));
            return staged;
        } catch (PrivateImages.RenderBusy busy) {
            staged.close();
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,"图片处理繁忙，请稍后重试");
        } catch (PrivateImages.InvalidMedia invalid) {
            staged.close();
            throw invalid();
        } catch (RuntimeException error) {
            staged.close();
            throw error;
        }
    }

    public byte[] read(Stored file) {
        try {
            var path=PrivateImages.file(file.id,1,false);
            if (!Files.isRegularFile(path,LinkOption.NOFOLLOW_LINKS) || Files.size(path)!=file.bytes) throw unavailable();
            try (var input=Files.newInputStream(path,LinkOption.NOFOLLOW_LINKS)) {
                var bytes=input.readNBytes(file.bytes+1);
                if (bytes.length!=file.bytes || !PrivateImages.digest(bytes).equals(file.sha256)) throw unavailable();
                return bytes;
            }
        } catch (ResponseStatusException ex) { throw storageFailure(ex); }
        catch (IOException ex) { throw new UncheckedIOException(ex); }
    }

    private static Unavailable storageFailure(ResponseStatusException ex) {
        return ex instanceof Unavailable failure ? failure : unavailable();
    }

    public static final class Unavailable extends ResponseStatusException {
        private Unavailable() { super(HttpStatus.SERVICE_UNAVAILABLE,"私图读写失败，请稍后重试"); }
    }

    public static Unavailable unavailable() { return new Unavailable(); }

    private static ResponseStatusException invalid() {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST,"图片无效，请使用 长边不超过 1600 像素、400 KB 以内的 JPEG、PNG 或 WebP");
    }
}
