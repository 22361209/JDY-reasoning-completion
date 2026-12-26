package com.bld.erp.sales.catalogcore;

import java.io.*;
import java.lang.management.ManagementFactory;
import java.nio.file.*;
import java.security.MessageDigest;
import java.util.*;
import java.util.zip.*;
import org.apache.poi.ss.usermodel.*;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import static java.nio.charset.StandardCharsets.UTF_8;
import static com.bld.erp.sales.catalogcore.InquiryExcelEngine.*;
import static com.bld.erp.sales.catalogcore.InquiryExcelEngine.Warning.*;
import static org.junit.jupiter.api.Assertions.*;

class InquiryExcelEngineTest {
    @TempDir Path dir;
    private final InquiryExcelEngine engine = new InquiryExcelEngine();
    private static final String SHEET = "xl/worksheets/sheet1.xml";
    private static final String DRAWING = "xl/drawings/drawing1.xml";
    private static final String BIG = "xl/media/big.bin";

    private Path fixture(boolean large) throws Exception {
        var bytes = new ByteArrayOutputStream();
        try (var book = new XSSFWorkbook()) {
            var input = book.createSheet("客户");
            var row = input.createRow(0);
            row.createCell(0).setCellValue("AB 1234");
            var style = book.createCellStyle();
            style.setDataFormat(book.createDataFormat().getFormat("000000"));
            row.createCell(1).setCellValue(23);
            row.getCell(1).setCellStyle(style);
            row.createCell(2).setCellErrorValue(FormulaError.NA.getCode());
            row.createCell(3).setCellFormula("$B$1+B1+LEN(\"A1\")");
            row.createCell(4).setCellValue("https://example.invalid/pic");
            row.createCell(5).setCellValue("REPLACE_IMAGE");
            row.createCell(6).setCellValue("REPLACE_WPS");
            row.createCell(7).setCellValue("=IMAGE(\"http://example.invalid/a\")");
            var anchor = book.getCreationHelper().createClientAnchor();
            anchor.setRow1(0); anchor.setRow2(1);
            anchor.setCol1(6); anchor.setCol2(9);
            input.createDrawingPatriarch().createPicture(anchor,
                    book.addPicture(CatalogExcelExporterTest.photo(),Workbook.PICTURE_TYPE_PNG));
            var second = book.createSheet("标准");
            second.createRow(2).createCell(0).setCellValue("OE NO.1");
            second.createRow(3).createCell(3).setCellValue("原始备注");
            book.write(bytes);
        }
        Path file = dir.resolve("input.xlsx");
        try (var src = new ZipInputStream(new ByteArrayInputStream(bytes.toByteArray()));
             var zip = new ZipOutputStream(new BufferedOutputStream(Files.newOutputStream(file)))) {
            for (ZipEntry entry; (entry = src.getNextEntry()) != null;) {
                String name = entry.getName();
                zip.putNextEntry(new ZipEntry(name));
                if (name.equals(SHEET)) {
                    String xml = new String(src.readAllBytes(),UTF_8)
                            .replaceFirst("<c r=\"F1\"[^>]*>.*?</c>",
                                "<c r=\"F1\"><f>_xlfn.IMAGE(\"https://example.invalid/pic\")</f></c>")
                            .replaceFirst("<c r=\"G1\"[^>]*>.*?</c>",
                                "<c r=\"G1\"><f>_xlfn.DISPIMG(\"ID_1\",1)</f></c>");
                    int end = xml.indexOf("</sheetData>");
                    zip.write(xml.substring(0,end).getBytes(UTF_8));
                    if (!large) for (int i=2; i<=100001; i++)
                        zip.write(("<row r=\""+i+"\"><c r=\"A"+i+"\" s=\"1\"/></row>").getBytes(UTF_8));
                    zip.write(xml.substring(end).getBytes(UTF_8));
                } else if (name.equals("xl/_rels/workbook.xml.rels")) {
                    String rels = new String(src.readAllBytes(),UTF_8).replace("</Relationships>",
                            "<Relationship Type=\"http://www.wps.cn/officeDocument/2017/relationships/cellImage\""
                            +" Target=\"cellimages.xml\" Id=\"rIdWPS\"/></Relationships>");
                    zip.write(rels.getBytes(UTF_8));
                } else if (name.equals("[Content_Types].xml")) {
                    String types = new String(src.readAllBytes(),UTF_8).replace("</Types>",
                            "<Default Extension=\"bin\" ContentType=\"application/octet-stream\"/>"
                            +"<Override PartName=\"/xl/cellimages.xml\" ContentType=\"application/vnd.wps-officedocument.cellimage+xml\"/></Types>");
                    zip.write(types.getBytes(UTF_8));
                } else src.transferTo(zip);
                zip.closeEntry();
            }
            zip.putNextEntry(new ZipEntry("xl/cellimages.xml"));
            zip.write("""
                <etc:cellImages xmlns:etc="http://www.wps.cn/officeDocument/2017/etCustomData"
                  xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing"
                  xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
                  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
                  <etc:cellImage><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="1" name="ID_1"/><xdr:cNvPicPr/></xdr:nvPicPr>
                  <xdr:blipFill><a:blip r:embed="rId1"/></xdr:blipFill><xdr:spPr/></xdr:pic></etc:cellImage>
                </etc:cellImages>
                """.getBytes(UTF_8));
            zip.putNextEntry(new ZipEntry("xl/_rels/cellimages.xml.rels"));
            zip.write("""
                <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
                <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image"
                Target="media/image1.png"/></Relationships>
                """.getBytes(UTF_8));
            zip.putNextEntry(new ZipEntry("xl/richData/rdrichvalue.xml"));
            zip.write("<rvData/>".getBytes(UTF_8));
            if (large) {
                zip.setLevel(Deflater.NO_COMPRESSION);
                zip.putNextEntry(new ZipEntry(BIG));
                byte[] chunk = new byte[65536];
                for (int i=0; i<1600; i++) zip.write(chunk);
            }
        }
        return file;
    }

    private static byte[] hash(ZipFile zip, String name) throws Exception {
        var digest = MessageDigest.getInstance("SHA-256");
        try (var in = zip.getInputStream(zip.getEntry(name))) {
            byte[] buffer = new byte[32768];
            for (int n; (n = in.read(buffer)) != -1;) digest.update(buffer,0,n);
        }
        return digest.digest();
    }

    private static void preserved(Path before, Path after, String... changed) throws Exception {
        try (var src = new ZipFile(before.toFile()); var dst = new ZipFile(after.toFile())) {
            assertEquals(src.size(),dst.size());
            for (var entry : Collections.list(src.entries())) {
                String name = entry.getName();
                if (!List.of(changed).contains(name))
                    assertArrayEquals(hash(src,name),hash(dst,name),name);
            }
            if (src.getEntry(BIG) != null)
                System.out.println("media SHA-256 "+HexFormat.of().formatHex(hash(dst,BIG)));
        }
    }

    @Test void skipsMediaAndPreservesOriginalPackage() throws Exception {
        Path file = fixture(true);
        var bean = (com.sun.management.ThreadMXBean)ManagementFactory.getThreadMXBean();
        long allocated = bean.getCurrentThreadAllocatedBytes();
        long start = System.nanoTime();
        var sheet = engine.read(file,"客户");
        long elapsed = System.nanoTime()-start;
        long delta = bean.getCurrentThreadAllocatedBytes()-allocated;
        System.out.printf("xlsx=%d readMs=%.2f threadAllocated=%d%n",Files.size(file),elapsed/1e6,delta);
        assertEquals(0,sheet.headerRow());
        var cells = sheet.rows().getFirst().cells();
        assertEquals("AB 1234",cells.get(0).text());
        assertEquals("000023",cells.get(1).text());
        assertEquals(ERROR_VALUE,cells.get(2).warning());
        assertEquals(UNCACHED_FORMULA,cells.get(3).warning());
        for (int i : List.of(4,5,7)) assertEquals(EXTERNAL_IMAGE_LINK,cells.get(i).warning());
        var output = dir.resolve("result.xlsx");
        try (var out = Files.newOutputStream(output)) {
            engine.append(file,"客户",new ResultColumns(List.of("匹配","报价"),Map.of(1,List.of("=1+2","19.99"))),out);
        }
        preserved(file,output,SHEET,DRAWING);
        try (var zip = new ZipFile(output.toFile())) {
            String xml = new String(zip.getInputStream(zip.getEntry(SHEET)).readAllBytes(),UTF_8);
            assertTrue(xml.contains("DISPIMG(\"ID_1\",1)"));
            assertTrue(xml.contains("$B$2+B2+LEN(\"A1\")"));
            assertTrue(xml.contains("r=\"K2\" t=\"inlineStr\""));
            String drawing = new String(zip.getInputStream(zip.getEntry(DRAWING)).readAllBytes(),UTF_8);
            assertTrue(drawing.contains("<xdr:row>1</xdr:row>") && drawing.contains("<xdr:row>2</xdr:row>"));
        }
        assertEquals("=1+2",engine.read(output,"客户").rows().get(1).cells().get(8).text());
        // Destroy the first deflate block in place. A reader opening the payload must now fail.
        try (var z = org.apache.commons.compress.archivers.zip.ZipFile.builder().setPath(file).get();
             var random = new RandomAccessFile(file.toFile(),"rw")) {
            random.seek(z.getEntry(BIG).getDataOffset());
            random.write(7);
        }
        try (var z = new ZipFile(file.toFile()); var in = z.getInputStream(z.getEntry(BIG))) {
            assertThrows(IOException.class,() -> in.read());
        }
        assertEquals(sheet,engine.read(file,"客户"));
    }

    @Test void sparseTailMultiSheetAndExistingHeader() throws Exception {
        Path file = fixture(false);
        assertEquals(List.of("客户","标准"),engine.sheets(file));
        assertEquals(1,engine.read(file,"客户").rows().size());
        assertEquals(3,engine.read(file,"标准").headerRow());
        var output = dir.resolve("standard.xlsx");
        try (var out = Files.newOutputStream(output)) {
            engine.append(file,"标准",new ResultColumns(List.of("结果"),Map.of(4,List.of("=2+2"))),out);
        }
        preserved(file,output,"xl/worksheets/sheet2.xml");
        var sheet = engine.read(output,"标准");
        assertEquals(5,sheet.lastColumn());
        assertEquals("原始备注",sheet.rows().getLast().cells().getFirst().text());
        assertEquals("=2+2",sheet.rows().getLast().cells().getLast().text());
        assertThrows(IllegalArgumentException.class,() -> engine.append(file,"标准",
                new ResultColumns(List.of("结果"),Map.of(3,List.of("X"))),OutputStream.nullOutputStream()));
    }
}
