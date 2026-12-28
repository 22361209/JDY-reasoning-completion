package com.bld.erp.shipmentphoto;

import com.bld.erp.shared.application.PdfFont;
import org.junit.jupiter.api.Test;
import javax.imageio.ImageIO;
import javax.imageio.stream.MemoryCacheImageOutputStream;
import java.awt.image.BufferedImage;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.time.*;
import java.util.*;
import java.util.zip.*;

import static com.bld.erp.shipmentphoto.ShipmentPhotos.*;
import static com.bld.erp.shipmentphoto.PhotoExportPort.Format.*;
import static org.junit.jupiter.api.Assertions.*;

class ShipmentPhotosTest {
    private final Map<PhotoStoragePort.ObjectKey, byte[]> images = new HashMap<>();
    private final PhotoStoragePort storage = new PhotoStoragePort() {
        public void putIfAbsent(ObjectKey key, byte[] data) { images.putIfAbsent(key, data); }
        public byte[] read(ObjectKey key) { return images.get(key); }
    };
    private final Clock clock = Clock.fixed(Instant.parse("2026-12-27T04:00:00Z"), ZoneOffset.UTC);
    private final Line part = new Line("01-A", "BLD-08", "控制臂");
    private final PhotoExporter export = new PhotoExporter(storage);
    private final ShipmentPhotos photos = create(true, List.of(part), List.of(), List.of());
    private final Key key = photos.slots().getFirst().key();

    private ShipmentPhotos create(boolean fresh, List<Line> lines, List<String> containers, List<String> extra) {
        return new ShipmentPhotos(new Order(new PhotoStoragePort.Scope("tenant", "CH01"), "SO-01", "远航汽配",
                fresh, lines, containers, "内袋热封", "打标方向向上", extra, List.of()), storage, clock);
    }

    private static Command command(ShipmentPhotos doc, Channel channel) {
        return new Command("req-" + doc.version(), doc.version(), channel == Channel.DESK ? "李梅" : "陈林", channel);
    }

    private static byte[] image(String type) throws IOException {
        var image = new BufferedImage(24, 16, BufferedImage.TYPE_INT_RGB);
        image.setRGB(0, 0, 0x336699);
        var bytes = new ByteArrayOutputStream();
        try (var stream = new MemoryCacheImageOutputStream(bytes)) {
            assertTrue(ImageIO.write(image, type, stream));
        }
        return bytes.toByteArray();
    }

    @Test void switchAndAudit() {
        ShipmentPhotos old = create(false, List.of(part), List.of(), List.of());
        assertTrue(old.enabled());
        assertTrue(photos.enabled());
        for (Stage stage : Stage.values()) {
            assertThrows(IllegalArgumentException.class, () -> photos.setRequired(command(photos, Channel.DESK), false, stage, "客户免检"));
            var cmd = command(old, Channel.DESK);
            assertThrows(IllegalArgumentException.class, () -> old.setRequired(cmd, false, stage, " "));
            var receipt = old.setRequired(cmd, false, stage, "客户免检");
            assertEquals(Decision.ALLOWED, old.gate().decision());
            assertThrows(IllegalStateException.class, old::approved);
            assertEquals(new Change(false, "李梅", stage, clock.instant(), "客户免检"), old.changes().getLast());
            old.setRequired(command(old, Channel.DESK), true, stage, "");
            assertEquals(receipt, old.setRequired(cmd, false, stage, "客户免检"));
            assertEquals(Decision.BLOCKED, old.gate().decision());
        }
        assertEquals(8, old.changes().size());
        assertTrue(photos.changes().isEmpty());
    }

    @Test void rejectionAndReplay() throws IOException {
        assertEquals(12, photos.gate().missing().size());
        var upload = command(photos, Channel.MOBILE);
        assertThrows(IllegalStateException.class, () -> photos.review(command(photos, Channel.DESK), key, true, ""));
        var receipt = photos.upload(upload, key, "a.png", image("png"));
        assertEquals(1, photos.gate().pending().size());
        assertEquals(Decision.BLOCKED, photos.gate().decision());
        assertThrows(IllegalArgumentException.class, () -> photos.upload(upload, key, "b.png", image("png")));
        assertThrows(IllegalStateException.class, () -> photos.upload(command(photos, Channel.MOBILE), key, "a.png", image("png")));
        assertThrows(IllegalStateException.class, () -> photos.review(new Command("stale", 0, "李梅", Channel.DESK), key, true, ""));
        assertThrows(IllegalArgumentException.class, () -> photos.review(command(photos, Channel.MOBILE), key, true, ""));
        var reject = command(photos, Channel.DESK);
        assertThrows(IllegalArgumentException.class, () -> photos.review(reject, key, false, " "));
        photos.review(reject, key, false, "模糊");
        assertEquals(key, photos.gate().rejected().getFirst().key());
        assertEquals(receipt, photos.upload(upload, key, "a.png", image("png")));
        assertEquals(2, photos.version());
        photos.upload(command(photos, Channel.MOBILE), key, "b.jpg", image("jpg"));
        photos.review(reject, key, false, "模糊");
        var slot = photos.gate().pending().getFirst();
        assertEquals(2, slot.current().number());
        assertEquals("模糊", slot.history().getFirst().reason());
        assertEquals("李梅", slot.history().getFirst().reviewer());
        assertThrows(IllegalStateException.class, photos::approved);
    }

    @Test void gateWithMultipleTargetsAndCustomItems() throws IOException {
        var doc = create(true, List.of(part, new Line("02-B", part.partNo(), part.product())),
                List.of("柜/A", "柜_A"), List.of("防锈油/标贴"));
        assertEquals(26, doc.slots().size());
        var last = doc.slots().getLast().key();
        for (var slot : doc.slots()) {
            if (slot.key().equals(last)) break;
            takeAndApprove(doc, slot.key(), "jpg");
        }
        assertBlocked(doc, doc.gate().missing());
        doc.upload(command(doc, Channel.MOBILE), last, "a.png", image("png"));
        assertBlocked(doc, doc.gate().pending());
        doc.review(command(doc, Channel.DESK), last, false, "封条反光");
        assertBlocked(doc, doc.gate().rejected());
        takeAndApprove(doc, last, "jpg");
        assertEquals(Decision.ALLOWED, doc.gate().decision());
        var entries = unpack(export.export(doc.approved(), ZIP));
        assertEquals(26, entries.size());
        assertTrue(entries.containsKey("SO-01/BLD-08_2/08_防锈油_标贴.jpg"));
        assertTrue(entries.containsKey("SO-01/_整批与装柜/柜_A_2/01_整托盘.jpg"));
    }

    private static void assertBlocked(ShipmentPhotos doc, List<Slot> blockers) {
        assertEquals(Decision.BLOCKED, doc.gate().decision());
        assertEquals(1, blockers.size());
        assertThrows(IllegalStateException.class, doc::approved);
    }

    @Test void competingUploadsCommitOnce() throws Exception {
        byte[] png = image("png");
        try (var pool = java.util.concurrent.Executors.newFixedThreadPool(2)) {
            var start = new java.util.concurrent.CyclicBarrier(2);
            var jobs = List.of("first", "second").stream().map(id -> pool.submit(() -> {
                start.await();
                try {
                    photos.upload(new Command(id, 0, "陈林", Channel.MOBILE), key, "原图.png", png);
                    return true;
                } catch (IllegalStateException stale) {
                    assertTrue(stale.getMessage().contains("已更新"));
                    return false;
                }
            })).toList();
            assertNotEquals(jobs.getFirst().get(), jobs.getLast().get());
            assertEquals(1, photos.version());
            assertEquals(1, photos.slots().getFirst().history().size());
        }
    }

    @Test void uploadValidation() throws IOException {
        var png = image("png");
        for (String name : List.of("../a.png", "a\\b.png", "/a.png", "＝x.png", " @x.png", "a.jpg", "+a.png", "a%2fb.png"))
            assertThrows(IllegalArgumentException.class, () -> photos.upload(command(photos, Channel.MOBILE), key, name, png));
        assertThrows(IllegalArgumentException.class, () -> PhotoFile.validate("a.png", new byte[10]));
        assertThrows(IllegalArgumentException.class, () -> PhotoFile.validate("a.png", Arrays.copyOf(png, 8)));
        assertEquals("_x", PhotoFile.segment("=x"));
        assertEquals("_", PhotoFile.segment("\u00a0"));
        var old=create(false,List.of(part),List.of(),List.of());
        var waived=old.slots().stream().map(Slot::key).collect(java.util.stream.Collectors.toSet());
        assertThrows(IllegalStateException.class, () -> old.approvedSnapshot(2,Map.of(),waived));
        assertFalse(PhotoFile.segment("../../危险").contains(".."));
        assertThrows(IllegalArgumentException.class, () -> PhotoFile.validate("a.png", Arrays.copyOf(png, PhotoFile.MAX_BYTES + 1)));
        var webp = Base64.getDecoder().decode("UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA");
        assertEquals("webp", PhotoFile.validate("a.webp", webp).extension());
        assertTrue(images.isEmpty());
        assertEquals(0, photos.version());
    }

    private static void takeAndApprove(ShipmentPhotos doc, Key key, String type) throws IOException {
        doc.upload(command(doc, Channel.MOBILE), key, "原图." + type, image(type));
        doc.review(command(doc, Channel.DESK), key, true, "");
    }

    private static Map<String, byte[]> unpack(byte[] bytes) throws IOException {
        var result = new HashMap<String, byte[]>();
        try (var zip = new ZipInputStream(new ByteArrayInputStream(bytes))) {
            for (ZipEntry e; (e = zip.getNextEntry()) != null;) {
                assertFalse(e.getName().contains(".."));
                assertNull(result.put(e.getName(), zip.readAllBytes()));
            }
        }
        return result;
    }

    private Approved originalBudgetFixture(int extraBytes, boolean breakFirstImage) throws IOException {
        // Repeated objects count per slot: 11 * 5 MiB + 9 MiB, plus the requested excess.
        byte[] png = image("png");
        byte[] small = Arrays.copyOf(png, 5 * 1024 * 1024);
        byte[] large = Arrays.copyOf(png, 9 * 1024 * 1024 + extraBytes);
        var slots = photos.slots();
        for (Slot slot : slots) {
            byte[] data = slot == slots.getLast() ? large : small;
            // Keep only the PNG signature and IHDR to detect premature decoding of page one.
            if (breakFirstImage && slot == slots.getFirst())
                data = Arrays.copyOf(Arrays.copyOf(png, 33), small.length);
            photos.upload(command(photos, Channel.MOBILE), slot.key(), "原图.png", data);
            photos.review(command(photos, Channel.DESK), slot.key(), true, "");
        }
        return photos.approved();
    }

    @Test void bothFormatsAcceptExactly64MiBOfOriginals() throws IOException {
        var snapshot = originalBudgetFixture(0, false);
        for (var format : List.of(PDF, ZIP))
            assertTrue(export.export(snapshot, format).length > 0);
    }

    @Test void bothFormatsCheckAllOriginalsBeforeDecoding() throws IOException {
        var snapshot = originalBudgetFixture(1, true);
        for (var format : List.of(PDF, ZIP)) {
            var error = assertThrows(IOException.class, () -> export.export(snapshot, format));
            assertEquals("货照原件合计超过 64 MiB", error.getMessage());
        }
    }

    private static String toUnicode(Collection<String> lines) throws IOException {
        var stream = PdfFont.objects(lines).get(3);
        var data = stream.substring(stream.indexOf("\nstream\n") + 8,stream.lastIndexOf("\nendstream"));
        try (var in = new InflaterInputStream(new ByteArrayInputStream(data.getBytes(StandardCharsets.ISO_8859_1)))) {
            return new String(in.readAllBytes(), StandardCharsets.ISO_8859_1);
        }
    }

    private static void verifyUnicodeSubset() throws IOException {
        assertEquals("中????      文", PdfFont.clean("中😀𠀀\ud800\ud800\r\n\t\0\u001f\u007f文"));
        assertEquals("?", PdfFont.clean("\udfff"));
        var blank = toUnicode(Arrays.asList(null, ""));
        assertEquals(blank, toUnicode(null));
        assertEquals(blank, toUnicode(List.of()));
        assertTrue(blank.contains("1 beginbfchar\n<0020> <0020>\nendbfchar"));
        var text = new StringBuilder();
        for (int i=0; i<201; i++) text.appendCodePoint(0x4ff0+i);
        var cmap = toUnicode(Arrays.asList(text.toString(),null,"😀\t"));
        assertFalse(cmap.contains("beginbfrange"));
        assertTrue(cmap.contains("<0020> <0020>\n<003F> <003F>"));
        var blocks = java.util.regex.Pattern.compile("(\\d+) beginbfchar\\n([\\s\\S]*?)endbfchar").matcher(cmap);
        for (int count : List.of(100,100,3)) {
            assertTrue(blocks.find());
            assertEquals(count,Integer.parseInt(blocks.group(1)));
            assertEquals(count,blocks.group(2).lines().count());
            blocks.group(2).lines().forEach(line -> assertTrue(line.matches("<([0-9A-F]{4})> <\\1>")));
        }
        assertFalse(blocks.find());
        assertTrue(cmap.contains("<4FFF> <4FFF>\n<5000> <5000>"));
    }

    @Test void roundTrip() throws IOException {
        verifyUnicodeSubset();
        for (Slot slot : photos.slots()) takeAndApprove(photos, slot.key(), slot.sequence() == 1 ? "jpg" : "png");
        var snapshot = photos.approved();
        var entries = unpack(export.export(snapshot, ZIP));
        assertEquals(12, entries.size());
        assertArrayEquals(image("jpg"), entries.get("SO-01/BLD-08/01_产品正面.jpg"));
        assertArrayEquals(image("jpg"), entries.get("SO-01/_整批与装柜/01_整托盘.jpg"));
        assertArrayEquals(image("png"), entries.get("SO-01/BLD-08/02_产品背面.png"));
        byte[] pdf = export.export(snapshot, PDF);
        parsePdf(pdf);
        try (var doc = org.apache.pdfbox.Loader.loadPDF(pdf)) {
            var font = doc.getPage(0).getResources().getFont(org.apache.pdfbox.cos.COSName.getPDFName("F1"));
            assertTrue(font.isEmbedded());
            var program = font.getFontDescriptor().getFontFile2();
            assertNotNull(program);
            assertTrue(program.getLength() > 0 && program.getLength() < 512 * 1024);
            var extracted = new org.apache.pdfbox.text.PDFTextStripper().getText(doc);
            for (var term : List.of("货照确认书","客户：远航汽配","产品正面","李梅","控制臂")) {
                assertTrue(extracted.contains(term),term);
                for (int code : term.codePoints().toArray())
                    assertFalse(((org.apache.pdfbox.pdmodel.font.PDType0Font)font).getPath(code).getBounds().isEmpty());
            }
            var page = new org.apache.pdfbox.rendering.PDFRenderer(doc).renderImage(0);
            for (int x=42; x<142; x+=20) {
                int ink=0;
                for(int i=x;i<x+20;i++) for(int y=30;y<55;y++)
                    if ((page.getRGB(i,y)&255)<128) ink++;
                assertTrue(ink>15,"标题字符未呈现");
            }
        }
        if (System.getProperty("photo.pdf") != null)
            Files.write(Path.of(System.getProperty("photo.pdf")), pdf, StandardOpenOption.CREATE_NEW);
        images.clear();
        assertThrows(IOException.class, () -> export.export(snapshot, ZIP));
    }

    // Follow startxref and read binary streams at the declared lengths, never search compressed data.
    private static void parsePdf(byte[] bytes) throws IOException {
        var text = new String(bytes, StandardCharsets.ISO_8859_1);
        assertTrue(text.startsWith("%PDF-1.4"));
        int offset = Integer.parseInt(text.substring(text.lastIndexOf("startxref\n") + 10, text.indexOf("%%EOF")).strip());
        String[] xref = text.substring(offset).split("\n");
        assertEquals("xref", xref[0]);
        int pages = 0, images = 0;
        for (int i = 1; i < Integer.parseInt(xref[1].split(" ")[1]); i++) {
            int start = Integer.parseInt(xref[i + 2].substring(0, 10));
            assertTrue(text.startsWith(i + " 0 obj", start));
            String dict = text.substring(start, text.indexOf(">>", start));
            if (dict.contains("/Type /Page ")) pages++;
            if (!dict.contains("/Subtype /Image")) continue;
            int length = Integer.parseInt(dict.split("/Length ")[1].strip());
            int stream = text.indexOf("stream\n", start) + 7;
            if (dict.contains("/DCTDecode")) {
                var photo = PhotoFile.decode(Arrays.copyOfRange(bytes, stream, stream + length));
                assertEquals(24, photo.getWidth());
                assertEquals(16, photo.getHeight());
            } else try (var rgb = new InflaterInputStream(new ByteArrayInputStream(bytes, stream, length))) {
                byte[] pixels = rgb.readAllBytes();
                assertEquals(24 * 16 * 3, pixels.length);
                if (images == 1) assertArrayEquals(new byte[]{51, 102, -103}, Arrays.copyOf(pixels, 3));
            }
            images++;
        }
        assertEquals(12, pages);
        assertEquals(pages, images);
        for (String term : List.of("远航汽配", "产品正面", "李梅", "SO-01", "控制臂", "2026-12-27 12:00:00"))
            assertTrue(text.contains(HexFormat.of().formatHex(term.getBytes(StandardCharsets.UTF_16BE))));
        assertFalse(text.contains(HexFormat.of().formatHex("2026-12-27T04:00:00Z".getBytes(StandardCharsets.UTF_16BE))));
    }
}
