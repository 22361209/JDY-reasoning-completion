package com.bld.erp.shared.application;

import java.io.*;
import java.util.*;
import java.util.zip.DeflaterOutputStream;
import org.apache.fontbox.ttf.TTFParser;
import org.apache.fontbox.ttf.TTFSubsetter;
import org.apache.pdfbox.io.RandomAccessReadBuffer;
import static java.nio.charset.StandardCharsets.ISO_8859_1;

/** Both PDF writers use UTF-16BE character codes and reserve object 3 for the font.
 * Keep character codes stable for extraction, mapping them to the subset's new glyph IDs. */
public final class PdfFont {
    private static final byte[] FONT_BYTES = loadFont();

    private PdfFont() {}

    private static byte[] loadFont() {
        try (var input = PdfFont.class.getResourceAsStream("/fonts/NotoSansSC-Regular.ttf")) {
            return Objects.requireNonNull(input, "找不到单据字体").readAllBytes();
        } catch (IOException e) {
            throw new UncheckedIOException("无法读取单据字体", e);
        }
    }

    // Identity-H uses one two-byte code per glyph. Normalize before wrapping and encoding.
    public static String clean(String text) {
        if (text == null) return "";
        var result = new StringBuilder(text.length());
        text.codePoints().forEach(cp -> {
            if (cp > 0xFFFF || Character.isSurrogate((char) cp)) result.append('?');
            else result.append(Character.isISOControl(cp) ? ' ' : (char) cp);
        });
        return result.toString();
    }

    private static String mappings(TreeSet<Integer> codes) {
        var entries = codes.iterator();
        var out = new StringBuilder();
        for (int left = codes.size(); left > 0; left -= 100) {
            int count = Math.min(left, 100);
            out.append(count).append(" beginbfchar\n");
            for (int i = 0; i < count; i++) {
                var hex = HexFormat.of().withUpperCase().toHexDigits((char) entries.next().intValue());
                out.append('<').append(hex).append("> <").append(hex).append(">\n");
            }
            out.append("endbfchar\n");
        }
        return out.toString();
    }

    public static List<String> objects(Collection<String> lines) {
        var codes = new TreeSet<Integer>();
        if (lines != null) for (String line : lines) {
            if (line != null) clean(line).codePoints().forEach(codes::add);
        }
        if (codes.isEmpty()) codes.add(0x0020);
        try (var data = new RandomAccessReadBuffer(FONT_BYTES);
             var font = new TTFParser().parse(data)) {
            var subset = new TTFSubsetter(font);
            subset.setPrefix("BLDERP+");
            subset.addAll(codes);
            var glyphs = new HashMap<Integer,Integer>();
            subset.getGIDMap().forEach((newId, oldId) -> glyphs.put(oldId, newId));
            var cmap = font.getUnicodeCmapLookup();
            var map = new byte[2 * (codes.last() + 1)];
            var widths = new StringBuilder();
            for (int code : codes) {
                int oldId = cmap.getGlyphId(code);
                int id = glyphs.getOrDefault(oldId, 0);
                map[2 * code] = (byte) (id >>> 8);
                map[2 * code + 1] = (byte) id;
                int width = Math.round(1000f * font.getAdvanceWidth(oldId) / font.getUnitsPerEm());
                if (width != 1000) widths.append(code).append(" [").append(width).append("] ");
            }
            var bytes = new ByteArrayOutputStream();
            subset.writeToStream(bytes);
            var name = "/BLDERP+" + font.getName();
            return List.of(
                "<< /Type /Font /Subtype /Type0 /BaseFont " + name + " /Encoding /Identity-H /DescendantFonts [4 0 R] /ToUnicode 6 0 R >>",
                "<< /Type /Font /Subtype /CIDFontType2 /BaseFont " + name + " /FontDescriptor 5 0 R /CIDToGIDMap 7 0 R "
                    + "/CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /DW 1000 /W [" + widths + "] >>",
                "<< /Type /FontDescriptor /FontName " + name + " /Flags 4 /FontBBox [-1002 -1048 2928 1808] "
                    + "/ItalicAngle 0 /Ascent 1160 /Descent -288 /CapHeight 733 /StemV 80 /FontFile2 8 0 R >>",
                stream("", """
                    /CIDInit /ProcSet findresource begin
                    12 dict begin begincmap
                    /CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def
                    /CMapName /DocumentUnicode def /CMapType 2 def
                    1 begincodespacerange <0000> <FFFF> endcodespacerange
                    %s
                    endcmap CMapName currentdict /CMap defineresource pop end end
                    """.formatted(mappings(codes)).getBytes(ISO_8859_1)),
                stream("", map), stream("/Length1 " + bytes.size(), bytes.toByteArray()));
        } catch (IOException e) {
            throw new UncheckedIOException("无法内嵌单据字体", e);
        }
    }

    private static String stream(String properties, byte[] raw) throws IOException {
        var compressed = new ByteArrayOutputStream();
        try (var out = new DeflaterOutputStream(compressed)) { out.write(raw); }
        return "<< " + properties + " /Filter /FlateDecode /Length " + compressed.size()
            + " >>\nstream\n" + compressed.toString(ISO_8859_1) + "\nendstream";
    }
}
