package com.bld.erp.shared.application;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.regex.Pattern;
import javax.imageio.ImageIO;
import javax.imageio.stream.MemoryCacheImageInputStream;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

/** PDF, PNG and JPEG validation shared by product records and sales attachments. */
public final class AttachmentContent {
    private AttachmentContent() {}

    public static final int MAX_IMAGE_DIMENSION = 16384;
    public static final long MAX_IMAGE_PIXELS = 25_000_000;
    private static final byte[] PNG_SIGNATURE = {(byte) 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a};
    private static final byte[] PNG_END = {0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, (byte) 0xae, 0x42, 0x60, (byte) 0x82};
    private static final Pattern PDF_END = Pattern.compile("startxref\\s+(\\d+)\\s+%%EOF\\s*\\z");

    public static void validate(String type, byte[] bytes) {
        if (!matchesSignature(type, bytes)) throw invalid("附件内容签名与类型不匹配");
        validateContent(type, bytes);
    }

    private static boolean matchesSignature(String type, byte[] bytes) {
        if (type.equals("application/pdf")) {
            return bytes.length >= 5 && bytes[0] == '%' && bytes[1] == 'P' && bytes[2] == 'D' && bytes[3] == 'F' && bytes[4] == '-';
        }
        if (type.equals("image/jpeg")) {
            return bytes.length >= 3 && bytes[0] == (byte) 0xff && bytes[1] == (byte) 0xd8 && bytes[2] == (byte) 0xff;
        }
        if (bytes.length < PNG_SIGNATURE.length) return false;
        for (var i = 0; i < PNG_SIGNATURE.length; i++) if (bytes[i] != PNG_SIGNATURE[i]) return false;
        return true;
    }

    private static void validateContent(String type, byte[] bytes) {
        if (type.equals("application/pdf")) {
            // Basic PDF container checks, not a general PDF parser or active-content scanner.
            var header = new String(bytes, 0, Math.min(10, bytes.length), StandardCharsets.ISO_8859_1);
            if (!header.matches("(?s)%PDF-(?:1\\.[0-7]|2\\.0)[\\r\\n].*")) throw invalid("PDF 版本头不合法或内容已截断");
            var tail = new String(bytes, Math.max(0, bytes.length - 4096), Math.min(4096, bytes.length), StandardCharsets.ISO_8859_1);
            var end = PDF_END.matcher(tail);
            if (!end.find()) throw invalid("PDF 缺少完整结尾或交叉引用位置");
            final long offset;
            try { offset = Long.parseLong(end.group(1)); }
            catch (NumberFormatException exception) { throw invalid("PDF 交叉引用位置不合法"); }
            if (offset < 9 || offset >= bytes.length) throw invalid("PDF 交叉引用位置不合法");
            var target = new String(bytes, (int) offset, Math.min(8192, bytes.length - (int) offset), StandardCharsets.ISO_8859_1);
            var table = target.matches("(?s)xref\\s+.*");
            var streamStart = target.indexOf("stream");
            var stream = target.matches("(?s)\\d+\\s+\\d+\\s+obj\\b.*") && streamStart > 0
                && Pattern.compile("/Type\\s*/XRef\\b").matcher(target.substring(0, streamStart)).find();
            if (!table && !stream) throw invalid("PDF 交叉引用内容不合法");
            return;
        }
        if (type.equals("image/png")) {
            if (bytes.length < PNG_END.length) throw invalid("PNG 内容已截断");
            for (var i = 0; i < PNG_END.length; i++) {
                if (bytes[bytes.length - PNG_END.length + i] != PNG_END[i]) throw invalid("PNG 缺少完整结束块");
            }
        } else if (bytes.length < 2 || bytes[bytes.length - 2] != (byte) 0xff || bytes[bytes.length - 1] != (byte) 0xd9) {
            throw invalid("JPEG 缺少完整结束标记");
        }
        try (var input = new MemoryCacheImageInputStream(new ByteArrayInputStream(bytes))) {
            var readers = ImageIO.getImageReaders(input);
            if (!readers.hasNext()) throw invalid("图片内容无法解码");
            var reader = readers.next();
            try {
                reader.setInput(input, true, true);
                var width = reader.getWidth(0);
                var height = reader.getHeight(0);
                if (width <= 0 || height <= 0 || width > MAX_IMAGE_DIMENSION || height > MAX_IMAGE_DIMENSION
                    || (long) width * height > MAX_IMAGE_PIXELS) throw invalid("图片单边不得超过 16384 像素，总像素不得超过 2500 万");
                var image = reader.read(0);
                if (image == null || image.getWidth() != width || image.getHeight() != height) throw invalid("图片内容无法完整解码");
                image.flush();
            } finally {
                reader.dispose();
            }
        } catch (IOException | IllegalArgumentException exception) {
            throw invalid("图片内容无法完整解码");
        }
    }

    private static ResponseStatusException invalid(String message) {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST, message);
    }
}
