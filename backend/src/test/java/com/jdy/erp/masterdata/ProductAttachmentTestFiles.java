package com.jdy.erp.masterdata;

import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.List;
import java.util.Map;

import com.fasterxml.jackson.databind.ObjectMapper;

public final class ProductAttachmentTestFiles {
    private static final ObjectMapper JSON = new ObjectMapper();
    private ProductAttachmentTestFiles() {}

    public static byte[] pdf() {
        return pdfWithComment(0);
    }

    private static byte[] pdfWithComment(int commentSize) {
        var text = new StringBuilder("%PDF-1.4\n");
        if (commentSize > 0) text.append('%').append("A".repeat(commentSize)).append('\n');
        var offsets = new java.util.ArrayList<Integer>();
        for (var object : List.of("<</Type /Catalog /Pages 2 0 R>>", "<</Type /Pages /Kids [3 0 R] /Count 1>>",
            "<</Type /Page /Parent 2 0 R /MediaBox [0 0 100 100]>>")) {
            offsets.add(text.length());
            text.append(offsets.size()).append(" 0 obj\n").append(object).append("\nendobj\n");
        }
        var start = text.length();
        text.append("xref\n0 4\n0000000000 65535 f \n");
        offsets.forEach(offset -> text.append(String.format(java.util.Locale.ROOT, "%010d 00000 n \n", offset)));
        text.append("trailer\n<</Size 4 /Root 1 0 R>>\nstartxref\n").append(start).append("\n%%EOF\n");
        return text.toString().getBytes(StandardCharsets.US_ASCII);
    }

    public static byte[] png() {
        return image("png");
    }

    public static byte[] jpeg() {
        return image("jpeg");
    }

    private static byte[] image(String format) {
        try {
            var output = new ByteArrayOutputStream();
            javax.imageio.ImageIO.write(new java.awt.image.BufferedImage(1, 1, java.awt.image.BufferedImage.TYPE_INT_RGB), format, output);
            return output.toByteArray();
        } catch (java.io.IOException exception) {
            throw new IllegalStateException(exception);
        }
    }

    public static byte[] pdfOfSize(int size) {
        var padding = size - pdf().length - 2;
        var result = pdfWithComment(padding);
        return pdfWithComment(padding + size - result.length);
    }

    public static byte[] pngOfSize(int size) {
        var original = png();
        var padding = size - original.length - 12;
        var chunk = java.nio.ByteBuffer.allocate(padding + 12);
        chunk.putInt(padding).put("tEXt".getBytes(StandardCharsets.US_ASCII));
        chunk.put((byte) 'K').put((byte) 0);
        while (chunk.position() < padding + 8) chunk.put((byte) 'A');
        var crc = new java.util.zip.CRC32();
        crc.update(chunk.array(), 4, padding + 4);
        chunk.putInt((int) crc.getValue());
        var output = new ByteArrayOutputStream();
        output.writeBytes(java.util.Arrays.copyOf(original, original.length - 12));
        output.writeBytes(chunk.array());
        output.writeBytes(java.util.Arrays.copyOfRange(original, original.length - 12, original.length));
        return output.toByteArray();
    }

    public static Map<String, Object> file(String name, String type, byte[] bytes) {
        return Map.of("name", name, "type", type, "size", bytes.length,
            "data", "data:" + type + ";base64," + Base64.getEncoder().encodeToString(bytes));
    }

    @SafeVarargs
    public static String group(Map<String, Object>... files) {
        try {
            return JSON.writeValueAsString(List.of(files));
        } catch (java.io.IOException exception) {
            throw new IllegalStateException(exception);
        }
    }

    public static String pdfGroup(String name) { return group(file(name, "application/pdf", pdf())); }
    public static String pngGroup(String name) { return group(file(name, "image/png", png())); }
}
