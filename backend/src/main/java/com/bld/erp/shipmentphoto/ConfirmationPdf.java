package com.bld.erp.shipmentphoto;

import java.awt.image.BufferedImage;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.zip.DeflaterOutputStream;

import static com.bld.erp.shipmentphoto.ShipmentPhotos.*;

/** PDF 1.4, one reviewed image per A4 page. Offsets always count bytes. */
final class ConfirmationPdf {
    private final PhotoExporter.LimitedOutput out;
    private final List<Integer> offsets = new ArrayList<>();

    private ConfirmationPdf(PhotoExporter.LimitedOutput out) { this.out = out; }

    static void write(Approved snapshot, Map<PhotoStoragePort.ObjectKey, byte[]> originals,
                      PhotoExporter.LimitedOutput out) throws IOException {
        var pdf = new ConfirmationPdf(out);
        pdf.header(snapshot.slots.size());
        for (Slot slot : snapshot.slots) {
            pdf.page(snapshot.order, slot, originals.get(slot.current().object()));
        }
        pdf.finish();
    }

    private void header(int pages) {
        ascii("%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n");
        object("<< /Type /Catalog /Pages 2 0 R >>");
        var kids = new StringBuilder();
        for (int i = 0; i < pages; i++) kids.append(7 + i * 3).append(" 0 R ");
        object("<< /Type /Pages /Count " + pages + " /Kids [" + kids + "] >>");
        object("<< /Type /Font /Subtype /Type0 /BaseFont /STSong-Light /Encoding /UniGB-UCS2-H "
                + "/DescendantFonts [4 0 R] /ToUnicode 6 0 R >>");
        object("<< /Type /Font /Subtype /CIDFontType0 /BaseFont /STSong-Light /FontDescriptor 5 0 R "
                + "/CIDSystemInfo << /Registry (Adobe) /Ordering (GB1) /Supplement 4 >> /DW 1000 >>");
        object("<< /Type /FontDescriptor /FontName /STSong-Light /Flags 6 /FontBBox [-25 -254 1000 880] "
                + "/ItalicAngle 0 /Ascent 880 /Descent -120 /CapHeight 880 /StemV 80 >>");
        stream("", ("""
                /CIDInit /ProcSet findresource begin
                12 dict begin begincmap
                /CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def
                /CMapName /ShipmentUnicode def /CMapType 2 def
                1 begincodespacerange <0000> <FFFF> endcodespacerange
                1 beginbfrange <0000> <FFFF> <0000> endbfrange
                endcmap CMapName currentdict /CMap defineresource pop end end
                """).getBytes(StandardCharsets.US_ASCII));
    }

    private void page(Order order, Slot slot, byte[] original) throws IOException {
        BufferedImage image = PhotoFile.decode(original);
        int id = offsets.size() + 1;
        object("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> "
                + "/XObject << /Photo " + (id + 2) + " 0 R >> >> /Contents " + (id + 1) + " 0 R >>");
        var revision = slot.current();
        var lines = List.of("订单号：" + order.orderNo(), "客户：" + order.customer(),
                slot.line() == null ? "整批与装柜" : "客户料号：" + slot.line().partNo() + "　品名：" + slot.line().product(),
                (slot.line() == null ? "柜号：" : "行批次：") + slot.key().target(),
                "拍摄阶段：" + slot.label(), "审核通过：" + revision.reviewer(),
                "审核时间：" + com.bld.erp.shared.application.AccountTimeZone.formatDateTime(revision.reviewedAt()));
        var content = new StringBuilder("BT /F1 20 Tf 42 793 Td ").append(hex("货照确认书")).append(" Tj /F1 11 Tf 0 -12 Td\n");
        int y = 781;
        for (String text : lines) {
            for (int i = 0; i < text.length(); i += 44) {
                content.append("0 -16 Td ").append(hex(text.substring(i, Math.min(i + 44, text.length())))).append(" Tj\n");
                y -= 16;
            }
        }
        int w = image.getWidth(), h = image.getHeight();
        double scale = Math.min(511.0 / w, (y - 72.0) / h);
        int width = Math.max(1, (int) (w * scale)), height = Math.max(1, (int) (h * scale));
        content.append("ET\nq ").append(width).append(" 0 0 ").append(height).append(' ')
                .append((595 - width) / 2).append(' ').append(y - 24 - height).append(" cm /Photo Do Q\n");
        stream("", content.toString().getBytes(StandardCharsets.US_ASCII));
        // Keep ordinary camera JPEGs compressed without introducing another lossy pass.
        boolean jpeg = revision.extension().equals("jpg") && image.getColorModel().getNumColorComponents() == 3;
        stream("/Type /XObject /Subtype /Image /Width " + w + " /Height " + h
                + " /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter " + (jpeg ? "/DCTDecode" : "/FlateDecode"),
                jpeg ? original : rgb(image));
    }

    private static byte[] rgb(BufferedImage image) throws IOException {
        var bytes = new PhotoExporter.LimitedOutput();
        try (var deflater = new DeflaterOutputStream(bytes)) {
            byte[] row = new byte[3 * image.getWidth()];
            for (int y = 0; y < image.getHeight(); y++) {
                int index = 0;
                for (int x = 0; x < image.getWidth(); x++) {
                    int pixel = image.getRGB(x, y);
                    int alpha = pixel >>> 24;
                    for (int shift = 16; shift >= 0; shift -= 8)
                        row[index++] = (byte) (((pixel >>> shift) & 255) * alpha / 255 + 255 - alpha);
                }
                deflater.write(row);
            }
        }
        return bytes.toByteArray();
    }

    private void finish() {
        int start = out.size();
        int size = offsets.size() + 1;
        ascii("xref\n0 " + size + "\n0000000000 65535 f \n");
        for (int offset : offsets) ascii(String.format(Locale.ROOT, "%010d 00000 n \n", offset));
        ascii("trailer\n<< /Size " + size + " /Root 1 0 R >>\nstartxref\n" + start + "\n%%EOF\n");
    }

    private static String hex(String s) {
        return "<" + HexFormat.of().formatHex(s.getBytes(StandardCharsets.UTF_16BE)) + ">";
    }

    private void ascii(String s) { out.writeBytes(s.getBytes(StandardCharsets.ISO_8859_1)); }
    private void begin() {
        offsets.add(out.size());
        ascii(offsets.size() + " 0 obj\n");
    }
    private void object(String body) { begin(); ascii(body + "\nendobj\n"); }
    private void stream(String properties, byte[] data) {
        begin();
        ascii("<< " + properties + " /Length " + data.length + " >>\nstream\n");
        out.writeBytes(data);
        ascii("\nendstream\nendobj\n");
    }
}
