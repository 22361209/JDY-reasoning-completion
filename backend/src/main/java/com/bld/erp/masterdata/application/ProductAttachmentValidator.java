package com.bld.erp.masterdata.application;

import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.regex.Pattern;

import javax.imageio.ImageIO;
import javax.imageio.stream.MemoryCacheImageInputStream;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

/** Validation local to the four existing product attachment columns. */
public final class ProductAttachmentValidator {
    public static final long MAX_FILE_BYTES = 10L * 1024 * 1024;
    public static final long MAX_TOTAL_BYTES = 11L * 1024 * 1024;
    public static final int MAX_IMAGE_DIMENSION = 16384;
    public static final long MAX_IMAGE_PIXELS = 25_000_000;
    private static final long MAX_BASE64_LENGTH = 4 * ((MAX_FILE_BYTES + 2) / 3);
    private static final long MAX_GROUP_JSON_LENGTH = 4 * ((MAX_TOTAL_BYTES + 2) / 3) + 8192;
    private static final Set<String> FIELDS = Set.of("drawingFileName", "drawingFileData", "imageFileNames", "imageFileData");
    private static final Set<String> FILE_FIELDS = Set.of("name", "type", "size", "data");
    private static final ObjectMapper MAPPER = new ObjectMapper()
        .enable(DeserializationFeature.FAIL_ON_READING_DUP_TREE_KEY)
        .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS);
    private static final byte[] PNG_SIGNATURE = {(byte) 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a};
    private static final byte[] PNG_END = {0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, (byte) 0xae, 0x42, 0x60, (byte) 0x82};
    private static final Pattern PDF_END = Pattern.compile("startxref\\s+(\\d+)\\s+%%EOF\\s*\\z");

    private ProductAttachmentValidator() {}

    public static byte[] catalogImage(String names, String data) {
        var files = readableGroup(names, data, false);
        if (files.isEmpty()) return null;
        String uri = files.getFirst().data();
        return Base64.getDecoder().decode(uri.substring(uri.indexOf(',') + 1));
    }

    static boolean modifiesAttachments(Set<String> fields) {
        return fields.stream().anyMatch(FIELDS::contains);
    }

    static void validateCreate(Map<String, String> payload) {
        var drawing = validateGroup(payload.get("drawingFileName"), payload.get("drawingFileData"), true);
        var images = validateGroup(payload.get("imageFileNames"), payload.get("imageFileData"), false);
        validateTotal(drawing, images);
    }

    static void validateChanges(Map<String, JsonNode> changes, Map<String, Object> current) {
        var drawingChanged = changes.containsKey("drawingFileName") || changes.containsKey("drawingFileData");
        var imagesChanged = changes.containsKey("imageFileNames") || changes.containsKey("imageFileData");
        var drawing = drawingChanged
            ? changedGroup(changes, "drawingFileName", "drawingFileData", true)
            : readableGroup(text(current.get("drawing_file_name")), text(current.get("drawing_file_data")), true);
        var images = imagesChanged
            ? changedGroup(changes, "imageFileNames", "imageFileData", false)
            : readableGroup(text(current.get("image_file_names")), text(current.get("image_file_data")), false);
        validateTotal(drawing, images);
    }

    private static List<AttachmentFile> changedGroup(Map<String, JsonNode> changes, String name, String data, boolean drawing) {
        if (!changes.containsKey(name) || !changes.containsKey(data)) {
            throw invalid("附件名称和内容必须同时提交；移除时同时清空");
        }
        return validateGroup(requestText(changes.get(name)), requestText(changes.get(data)), drawing);
    }

    private static String requestText(JsonNode value) {
        if (value == null || value.isNull()) return null;
        if (!value.isTextual()) throw invalid("附件字段必须为文本或空值");
        return value.textValue();
    }

    static List<AttachmentFile> readableGroup(String names, String data, boolean drawing) {
        try {
            return validateGroup(names, data, drawing);
        } catch (ResponseStatusException exception) {
            return List.of();
        }
    }

    static List<AttachmentFile> validateGroup(String names, String data, boolean drawing) {
        if (empty(names) && empty(data)) return List.of();
        if (empty(names) || empty(data)) throw invalid("附件名称和内容不配对");
        if (names.length() > (drawing ? 255 : 5 * 255 + 8) || data.length() > MAX_GROUP_JSON_LENGTH) {
            throw invalid("附件名称或编码内容超过限制");
        }
        final JsonNode nodes;
        try {
            nodes = MAPPER.readTree(data);
        } catch (JsonProcessingException exception) {
            throw invalid("附件内容必须为合法的文件数组");
        }
        if (nodes == null || !nodes.isArray() || nodes.isEmpty() || nodes.size() > (drawing ? 1 : 5)) {
            throw invalid(drawing ? "图纸只允许一份 PDF" : "图片只允许一至五张 PNG/JPEG");
        }
        var files = new ArrayList<AttachmentFile>();
        for (var node : nodes) {
            if (!node.isObject() || node.size() != FILE_FIELDS.size()
                || !FILE_FIELDS.stream().allMatch(node::has)
                || !node.path("name").isTextual() || !node.path("type").isTextual()
                || !node.path("data").isTextual() || !node.path("size").isIntegralNumber()
                || !node.path("size").canConvertToLong()) {
                throw invalid("附件元数据不完整");
            }
            var name = node.path("name").textValue();
            var type = node.path("type").textValue();
            var dataUrl = node.path("data").textValue();
            var size = node.path("size").longValue();
            validateName(name);
            var lower = name.toLowerCase(java.util.Locale.ROOT);
            var allowed = drawing
                ? type.equals("application/pdf") && lower.endsWith(".pdf")
                : type.equals("image/png") && lower.endsWith(".png")
                    || type.equals("image/jpeg") && (lower.endsWith(".jpg") || lower.endsWith(".jpeg"));
            if (!allowed) throw invalid("附件扩展名与类型不匹配");
            if (size <= 0 || size > MAX_FILE_BYTES) throw invalid("单个附件必须大于零且不超过 10 MiB");
            var prefix = "data:" + type + ";base64,";
            if (!dataUrl.startsWith(prefix)) throw invalid("附件 dataURL 类型不匹配");
            var encodedLength = dataUrl.length() - prefix.length();
            if (encodedLength == 0 || encodedLength > MAX_BASE64_LENGTH || encodedLength % 4 != 0) {
                throw invalid("附件 base64 长度不合法");
            }
            var encoded = dataUrl.substring(prefix.length());
            var padding = encoded.endsWith("==") ? 2 : encoded.endsWith("=") ? 1 : 0;
            if ((long) encodedLength / 4 * 3 - padding != size) throw invalid("附件声明大小与内容不一致");
            final byte[] bytes;
            try {
                bytes = Base64.getDecoder().decode(encoded);
            } catch (IllegalArgumentException exception) {
                throw invalid("附件 base64 内容不合法");
            }
            if (bytes.length != size || !Base64.getEncoder().encodeToString(bytes).equals(encoded)) {
                throw invalid("附件声明大小或 base64 编码不合法");
            }
            if (!matchesSignature(type, bytes)) throw invalid("附件内容签名与类型不匹配");
            validateContent(type, bytes);
            files.add(new AttachmentFile(name, type, size, dataUrl));
        }
        var pairedNames = String.join("; ", files.stream().map(AttachmentFile::name).toList());
        if (!names.equals(pairedNames)) throw invalid("附件名称与文件内容不配对");
        if (total(files) > MAX_TOTAL_BYTES) throw invalid("所有附件解码后总量不得超过 11 MiB");
        return List.copyOf(files);
    }

    private static void validateName(String name) {
        if (name.isBlank() || name.length() > 255 || !name.equals(name.trim())
            || name.codePoints().anyMatch(c -> c == '/' || c == '\\' || Character.isISOControl(c)
                || Character.getType(c) == Character.FORMAT)) {
            throw invalid("附件文件名不能为空、包含路径或控制字符，且不得超过 255 字符");
        }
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

    static void validateTotal(List<AttachmentFile> drawing, List<AttachmentFile> images) {
        if (total(drawing) + total(images) > MAX_TOTAL_BYTES) throw invalid("所有附件解码后总量不得超过 11 MiB");
    }

    private static long total(List<AttachmentFile> files) {
        return files.stream().mapToLong(AttachmentFile::size).sum();
    }

    static boolean empty(String value) { return value == null || value.isEmpty(); }
    static String text(Object value) { return value == null ? null : String.valueOf(value); }
    private static ResponseStatusException invalid(String message) {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST, message);
    }

    public record AttachmentFile(String name, String type, long size, String data) {}
}
