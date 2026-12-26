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
    private static final ResultColumns RESULT = new ResultColumns(List.of("报价"),Map.of(1,List.of("12")));

    private Path small(String first, String second, String drawing) throws IOException {
        return small(first,second,drawing,"");
    }

    private Path small(String first, String second, String drawing, String definedNames) throws IOException {
        Path path = dir.resolve("small.xlsx");
        var parts = new LinkedHashMap<String,String>();
        parts.put("xl/workbook.xml","<workbook><sheets><sheet name=\"客户\" id=\"a\"/>"
                +"<sheet name=\"其他表\" id=\"b\"/></sheets>"+definedNames+"</workbook>");
        parts.put("xl/_rels/workbook.xml.rels","<Relationships>"
                +"<Relationship Id=\"a\" Target=\"worksheets/sheet1.xml\"/>"
                +"<Relationship Id=\"b\" Target=\"worksheets/sheet2.xml\"/></Relationships>");
        parts.put("xl/sharedStrings.xml","<sst><si><t>123</t></si><si><r><t>45</t></r><r><t>6</t></r></si></sst>");
        parts.put(SHEET,"<worksheet>"+first+"</worksheet>");
        parts.put("xl/worksheets/sheet2.xml","<worksheet><sheetData><row><c><f>"+second
                +"</f></c></row></sheetData></worksheet>");
        if (drawing != null) {
            parts.put("xl/worksheets/_rels/sheet1.xml.rels","<Relationships><Relationship Id=\"d\""
                    +" Target=\"../drawings/drawing1.xml\"/></Relationships>");
            parts.put(DRAWING,drawing);
        }
        try (var zip = new ZipOutputStream(Files.newOutputStream(path))) {
            for (var part : parts.entrySet()) {
                zip.putNextEntry(new ZipEntry(part.getKey()));
                zip.write(part.getValue().getBytes(UTF_8));
            }
        }
        return path;
    }

    @Test void rejectOverBudgetEvenOnEmptyStyledRowsAndRichStringRuns() throws Exception {
        Path file = small("<sheetData><row><c t=\"s\"><v>0</v></c><c/></row><row><c/></row></sheetData>","1",null);
        Map<String,Limits> cases = Map.of(
                "ZIP 条目数",new Limits(4096,4,2,6,2,3),
                "共享字符串条数",new Limits(4096,5,1,6,2,3),
                "共享字符串总字符数",new Limits(4096,5,2,5,2,3),
                "解析行数",new Limits(4096,5,2,6,1,3),
                "解析单元格数",new Limits(4096,5,2,6,2,2),
                "实际解压字节数",new Limits(200,5,2,6,2,3));
        for (var c : cases.entrySet()) {
            var limited = new InquiryExcelEngine(c.getValue());
            var error = assertThrows(IOException.class,() -> limited.read(file,"客户"));
            assertTrue(error.getMessage().contains(c.getKey()),error::getMessage);
        }
        var exact = new InquiryExcelEngine(new Limits(4096,5,2,6,2,3));
        assertEquals(1,exact.read(file,"客户").rows().size());
        assertThrows(IOException.class,() -> new InquiryExcelEngine(cases.get("ZIP 条目数")).sheets(file));
    }

    @Test void repeatedInflationInReceiptWriterConsumesTheSameActualByteBudget() throws Exception {
        Path file = small("<sheetData><row><c><v>23</v></c></row></sheetData>","1",null);
        long all;
        try (var zip = new ZipFile(file.toFile())) {
            all = zip.stream().mapToLong(ZipEntry::getSize).sum();
        }
        var limits = new Limits(all,5,2,6,2,2);
        var limited = new InquiryExcelEngine(limits);
        assertEquals(1,limited.read(file,"客户").rows().size());
        // Preflight exactly fits. Only re-reading the target XML can exhaust this budget.
        var error = assertThrows(IOException.class,() -> limited.append(file,"客户",RESULT,OutputStream.nullOutputStream()));
        assertTrue(error.getMessage().contains("实际解压字节数"),error::getMessage);
        // Exercise both actual-read paths independently of ZIP metadata.
        try (var input = new WorkbookInput(file,limits);
             var stream = input.counted(new ByteArrayInputStream(new byte[(int)all+1]))) {
            assertEquals(all,stream.readNBytes((int)all).length);
            assertThrows(IOException.class,stream::read);
        }
    }

    @Test void headerInsertionRebuildsCalculationChainAndBoundsRanges() throws Exception {
        String rows="<sheetData><row><c><v>1</v></c></row></sheetData>";
        for (String invalid:List.of("<autoFilter ref=\"A2:A1048576\"/>","<mergeCell ref=\"A1:A1048577\"/>",
                "<conditionalFormatting sqref=\"A2 A3:A1048576\"/>","<tableParts count=\"1\"/>")) {
            Path file=small(rows+invalid,"1",null);
            assertThrowsAnyRangeError(file);
        }
        Path file=small(rows+"<conditionalFormatting sqref=\"1:10 $B$1:A1048575\"/>","1",null);
        String rel="xl/_rels/workbook.xml.rels",types="[Content_Types].xml";
        try (var fs=FileSystems.newFileSystem(file)) {
            Files.writeString(fs.getPath("/xl/calcChain.xml"),"<calcChain/>");
            Files.writeString(fs.getPath("/"+types),"<Types><Override PartName=\"/xl/calcChain.xml\"/></Types>");
            var path=fs.getPath("/"+rel);
            Files.writeString(path,Files.readString(path).replace("</Relationships>",
                "<Relationship Id=\"calc\" Type=\"x/calcChain\" Target=\"calcChain.xml\"/></Relationships>"));
        }
        Path output=dir.resolve("shifted.xlsx");
        try (var out=Files.newOutputStream(output)) { engine.append(file,"客户",RESULT,out); }
        try (var zip=new ZipFile(output.toFile())) {
            assertNull(zip.getEntry("xl/calcChain.xml"));
            for (String name:List.of(rel,types))
                assertFalse(new String(zip.getInputStream(zip.getEntry(name)).readAllBytes(),UTF_8).contains("calcChain"));
            assertTrue(new String(zip.getInputStream(zip.getEntry(SHEET)).readAllBytes(),UTF_8).contains("2:11 $B$2:A1048576"));
        }
        assertEquals(2,engine.sheets(output).size());
    }

    private void assertThrowsAnyRangeError(Path file) {
        var ex=assertThrows(Exception.class,()->engine.append(file,"客户",RESULT,OutputStream.nullOutputStream()));
        assertTrue(ex instanceof IOException || ex instanceof IllegalArgumentException);
        assertTrue(ex.getMessage().contains("超界") || ex.getMessage().contains("表格"));
    }

    @Test void mixedReferencesAndImageFunctions() throws Exception {
        Path file = small("""
                <sheetData><row r="1">
                <c r="A1" t="s"><v>0</v></c>
                <c r="B1"><f>A1+其他表!B1+SUM('其他表'!$C$2:D3)+$E1+LEN("A1!")</f></c>
                <c r="C1"><f>IMAGE(A1)</f></c>
                <c r="D1"><f>_xlfn.IMAGE(CONCAT(A1,"/a"))</f><v>1</v></c>
                <c r="E1"><f>IF(A1,IMAGE(B1),"")</f></c>
                <c r="F1"><f>LEN("IMAGE(A1)")</f><v>9</v></c>
                </row></sheetData>
                ""","LEN(\"客户!A1\")",null);
        var cells = engine.read(file,"客户").rows().getFirst().cells();
        for (int i : List.of(2,3,4)) assertEquals(EXTERNAL_IMAGE_LINK,cells.get(i).warning());
        assertNull(cells.get(5).warning());
        var output = dir.resolve("mixed.xlsx");
        try (var out = Files.newOutputStream(output)) { engine.append(file,"客户",RESULT,out); }
        preserved(file,output,SHEET);
        try (var zip = new ZipFile(output.toFile())) {
            String xml = new String(zip.getInputStream(zip.getEntry(SHEET)).readAllBytes(),UTF_8);
            assertTrue(xml.contains("A2+其他表!B1+SUM('其他表'!$C$2:D3)+$E2+LEN(\"A1!\")"),xml);
            assertTrue(xml.contains("IMAGE(A2)"));
        }
    }

    @Test void rejectIncomingReferencesBeforeStartingOutput() throws Exception {
        for (String formula : List.of("客户!A1","SUM('客户'!$A$1:B2)","INDIRECT(\"客户!A1\")")) {
            Path file = small("<sheetData><row><c><v>1</v></c></row></sheetData>",formula,null);
            var out = new ByteArrayOutputStream();
            var error = assertThrows(IOException.class,() -> engine.append(file,"客户",RESULT,out));
            assertTrue(error.getMessage().contains("跨表"));
            assertEquals(0,out.size());
        }
    }

    @Test void insertHeaderShiftsWholeRowsOnlyOnTheTargetSheet() throws Exception {
        Path file = small("""
                <sheetData><row r="1"><c r="A1"><v>2</v></c></row>
                <row r="5"><c r="A5"><f>SUM(1:1)+SUM($1:$3)+SUM('客户'!1:$2)+SUM(其他表!1:3)+LEN("1:1")</f></c></row>
                </sheetData>
                <conditionalFormatting sqref="A5"><cfRule type="expression" priority="1">
                  <formula>SUM(1:1)>0</formula></cfRule></conditionalFormatting>
                <dataValidations count="1"><dataValidation type="custom" sqref="A5">
                  <formula1>SUM($1:$3)>0</formula1></dataValidation></dataValidations>
                ""","1",null);
        Path output = dir.resolve("whole-rows.xlsx");
        try (var out = Files.newOutputStream(output)) { engine.append(file,"客户",RESULT,out); }
        preserved(file,output,SHEET);
        try (var zip = new ZipFile(output.toFile())) {
            String xml = new String(zip.getInputStream(zip.getEntry(SHEET)).readAllBytes(),UTF_8);
            assertTrue(xml.contains("SUM(2:2)+SUM($2:$4)+SUM('客户'!2:$3)+SUM(其他表!1:3)+LEN(\"1:1\")"),xml);
            assertTrue(xml.contains("<formula>SUM(2:2)"));
            assertTrue(xml.contains("<formula1>SUM($2:$4)"));
        }
        assertEquals("SUM($2 : 4)",WorksheetFormula.shift("SUM($1 : 3)","客户"));
        assertThrows(IllegalArgumentException.class,() -> WorksheetFormula.shift("SUM(1:1048576)","客户"));
    }

    @Test void rejectTargetDefinedNamesBeforeWritingOnlyWhenInsertingHeader() throws Exception {
        String data = "<sheetData><row r=\"1\"><c><v>2</v></c></row></sheetData>";
        for (String definition : List.of(
                "<definedName name=\"Price\">'客户'!$A$1:$A$8</definedName>",
                "<definedName name=\"Rows\">SUM(客户!1:3)</definedName>",
                "<definedName name=\"Local\" localSheetId=\"0\">$A$1</definedName>",
                "<definedName name=\"OtherScope\" localSheetId=\"1\">客户!$B$2</definedName>")) {
            Path input = small(data,"1",null,"<definedNames>"+definition+"</definedNames>");
            var out = new ByteArrayOutputStream();
            var error = assertThrows(IOException.class,() -> engine.append(input,"客户",RESULT,out),definition);
            assertTrue(error.getMessage().contains("名称定义"),error::getMessage);
            assertEquals(0,out.size());
        }
        String unrelated = """
                <definedNames><definedName name="Elsewhere">其他表!$B$1</definedName>
                <definedName name="Text">"客户!A1"</definedName><definedName name="Local" localSheetId="1">1:3</definedName>
                </definedNames>
                """;
        Path output = dir.resolve("names.xlsx");
        Path input = small(data,"1",null,unrelated);
        try (var out = Files.newOutputStream(output)) { engine.append(input,"客户",RESULT,out); }
        preserved(input,output,SHEET);
        input = small(data.replace("<v>2</v>","<v>OE</v>"),"1",null,
                "<definedNames><definedName name=\"Price\">客户!A1</definedName></definedNames>");
        try (var out = Files.newOutputStream(output)) {
            engine.append(input,"客户",new ResultColumns(List.of("报价"),Map.of()),out);
        }
        preserved(input,output,SHEET);
    }

    @Test void qualifiedRangesAndQuotedIdentifiersDoNotSuppressLocalShifts() throws Exception {
        String formula = "A1+'O''Brien'!B1+'A1'!$B$3:$C4+客户!D1+Table1[A1]+LOG10(E2)";
        assertEquals("A2+'O''Brien'!B1+'A1'!$B$3:$C4+客户!D2+Table1[A1]+LOG10(E3)",
                WorksheetFormula.shift(formula,"客户"));
        assertThrows(IOException.class,() -> WorksheetFormula.checkIncoming(formula,"O'Brien"));
        assertThrows(IOException.class,() -> WorksheetFormula.checkIncoming("SUM(A1:C3!D4)","B2"));
        assertFalse(WorksheetFormula.hasImage("_xlfn.DISPIMG(\"ID_1\",1)"));
        assertTrue(WorksheetFormula.hasImage("=_xlfn.image (A1)"));
    }

    @Test void oneCellExtentRoundsUpToTheNextColumnEvenForOneExtraEmu() throws Exception {
        var widths = new ColumnWidths();
        assertEquals(3,widths.after(1,0,2L*64*9525));
        assertEquals(4,widths.after(1,0,2L*64*9525+1));
        assertThrows(IOException.class,() -> widths.after(0,1,Long.MAX_VALUE));
    }

    @Test void oneCellExtentUsesOffsetAndActualColumnWidths() throws Exception {
        Path file = small("""
                <cols><col min="2" max="3" width="4"/><col min="4" max="4" hidden="1"/></cols>
                <sheetData><row><c><v>1</v></c></row></sheetData><drawing id="d"/>
                ""","1","""
                <xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing">
                  <xdr:oneCellAnchor>
                    <xdr:from><xdr:col>1</xdr:col><xdr:colOff>95250</xdr:colOff><xdr:row>0</xdr:row></xdr:from>
                    <xdr:ext cx="1143000" cy="95250"/>
                  </xdr:oneCellAnchor>
                </xdr:wsDr>
                """);
        Path target = dir.resolve("wide.xlsx");
        try (var out = Files.newOutputStream(target)) { engine.append(file,"客户",RESULT,out); }
        // B and C cover 28 px each, D hidden, E covers 64. 130 px spills into F.
        assertEquals(7,engine.read(target,"客户").lastColumn());
        try (var zip = new ZipFile(target.toFile())) {
            String drawing = new String(zip.getInputStream(zip.getEntry(DRAWING)).readAllBytes(),UTF_8);
            assertTrue(drawing.contains("<xdr:row>1</xdr:row>"));
        }
    }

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
