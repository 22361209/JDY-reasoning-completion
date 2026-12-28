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
    private PdfFont() {}

    public static List<String> objects(Collection<String> lines) {
        var codes = new TreeSet<Integer>();
        for (String line : lines) line.chars().forEach(codes::add);
        try (var input = PdfFont.class.getResourceAsStream("/fonts/NotoSansSC-Regular.ttf");
             var data = new RandomAccessReadBuffer(Objects.requireNonNull(input));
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
                    1 beginbfrange <0000> <FFFF> <0000> endbfrange
                    endcmap CMapName currentdict /CMap defineresource pop end end
                    """.getBytes(ISO_8859_1)),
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
