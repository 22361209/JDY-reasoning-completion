package com.bld.erp.shipmentphoto;

import java.awt.image.BufferedImage;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.text.Normalizer;
import java.util.HexFormat;
import javax.imageio.ImageIO;
import javax.imageio.stream.MemoryCacheImageInputStream;

record PhotoFile(String name, String extension, byte[] bytes, String digest) {
    static final int MAX_BYTES = 10 * 1024 * 1024;
    private static final byte[] PNG = HexFormat.of().parseHex("89504e470d0a1a0a");
    private static final byte[] JPEG = HexFormat.of().parseHex("ffd8ff");

    static PhotoFile validate(String filename, byte[] input) {
        if (input == null || input.length == 0 || input.length > MAX_BYTES)
            throw new IllegalArgumentException("图片必须在 10 MiB 以内");
        String name = safe(filename);
        byte[] bytes = input.clone();
        String ext;
        if (starts(bytes, JPEG)) ext = "jpg";
        else if (starts(bytes, PNG)) ext = "png";
        else if (webp(bytes)) ext = "webp";
        else throw new IllegalArgumentException("仅支持 JPEG、PNG 或 WebP 图片");
        int dot = name.lastIndexOf('.');
        if (dot < 1 || !(ext.equalsIgnoreCase(name.substring(dot + 1))
                || ext.equals("jpg") && name.substring(dot + 1).equalsIgnoreCase("jpeg")))
            throw new IllegalArgumentException("图片类型与扩展名不符");
        if (!ext.equals("webp")) {
            try {
                readImage(bytes, true);
            } catch (IOException e) {
                throw new IllegalArgumentException("图片头损坏或像素超限");
            }
        }
        return new PhotoFile(name, ext, bytes, digest(bytes));
    }

    static String safe(String value) {
        if (value == null) throw new IllegalArgumentException("文件名为空");
        String name = Normalizer.normalize(value, Normalizer.Form.NFKC).strip();
        if (!name.matches("[\\p{L}\\p{N}_][\\p{L}\\p{N}_.() -]{0,99}") || name.contains("..")
                || name.endsWith(".") || name.matches("(?i)(con|aux|nul|prn|com[1-9]|lpt[1-9])(\\..*)?"))
            throw new IllegalArgumentException("文件名或目录含不安全字符");
        return name;
    }

    // Business labels can contain slashes and punctuation. They are never used as paths.
    static String segment(String value) {
        String text = Normalizer.normalize(value, Normalizer.Form.NFKC).strip()
                .replaceAll("[^\\p{L}\\p{N}_.() -]", "_")
                .replaceAll("\\.{2,}", "_")
                .replaceFirst("^[^\\p{L}\\p{N}_]", "_")
                .replaceFirst("[. ]+$", "_");
        if (text.isEmpty()) return "_";
        if (text.length() > 70) text = text.substring(0, 64) + "_";
        if (text.matches("(?i)(con|aux|nul|prn|com[1-9]|lpt[1-9])(\\..*)?")) text = "_" + text;
        return safe(text);
    }

    static String digest(byte[] bytes) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    private static boolean starts(byte[] data, byte[] prefix) {
        if (data.length < prefix.length) return false;
        for (int i = 0; i < prefix.length; i++) if (data[i] != prefix[i]) return false;
        return true;
    }

    private static boolean webp(byte[] b) {
        if (b.length < 30) return false;
        var header = java.nio.ByteBuffer.wrap(b).order(java.nio.ByteOrder.LITTLE_ENDIAN);
        return header.getInt(0) == 0x46464952 && header.getInt(4) == b.length - 8
                && new String(b, 8, 8, StandardCharsets.US_ASCII).matches("WEBPVP8[ LX]")
                && header.getInt(16) >= 5 && Integer.toUnsignedLong(header.getInt(16)) <= b.length - 20;
    }

    private static void checkDimensions(int width, int height) throws IOException {
        if (width < 1 || height < 1 || width > 32768 || height > 32768 || (long) width * height > 24_000_000)
            throw new IOException("图片像素过大");
    }

    static BufferedImage decode(byte[] bytes) throws IOException {
        return readImage(bytes, false);
    }

    private static BufferedImage readImage(byte[] bytes, boolean headerOnly) throws IOException {
        try (var source = new MemoryCacheImageInputStream(new ByteArrayInputStream(bytes))) {
            var readers = ImageIO.getImageReaders(source);
            if (!readers.hasNext()) throw new IOException("缺少图片解码器，请由媒体服务转码");
            var reader = readers.next();
            try {
                reader.setInput(source);
                checkDimensions(reader.getWidth(0), reader.getHeight(0));
                return headerOnly ? null : reader.read(0);
            } finally {
                reader.dispose();
            }
        }
    }
}
