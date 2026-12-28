package com.bld.erp.sales.catalogcore;

import java.io.*;
import java.awt.image.BufferedImage;
import javax.imageio.ImageIO;
import java.util.List;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.apache.poi.ss.usermodel.CellType;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class CatalogExcelExporterTest {
    static byte[] photo() throws IOException {
        var data = new ByteArrayOutputStream();
        var image = new BufferedImage(960,480,BufferedImage.TYPE_INT_RGB);
        ImageIO.write(image,"png",data);
        return data.toByteArray();
    }

    @Test void embedsRealImageAndLiteralCells() throws Exception {
        var data = new ByteArrayOutputStream();
        new CatalogExcelExporter().write(List.of(
                new CatalogExcelExporter.Product("B1","","","甲".repeat(32766)+"🚗","","",null),
                new CatalogExcelExporter.Product("=1+2","品牌","=CMD()","车型","0012","",photo())),data);
        assertEquals("Catalog.xlsx", com.bld.erp.shared.application.PrivateAttachmentStore
                .identify("Catalog.xlsx",data.toByteArray()).name());
        try (var wb = new XSSFWorkbook(new ByteArrayInputStream(data.toByteArray()))) {
            var sheet = wb.getSheetAt(0);
            assertEquals("物料编码",sheet.getRow(0).getCell(0).getStringCellValue());
            assertEquals("物料名称",sheet.getRow(0).getCell(2).getStringCellValue());
            assertEquals(32766,sheet.getRow(1).getCell(3).getStringCellValue().length());
            assertEquals(CellType.STRING,sheet.getRow(2).getCell(0).getCellType());
            assertEquals("'=CMD()",sheet.getRow(2).getCell(2).getStringCellValue());
            var pic = wb.getAllPictures().getFirst();
            var image = ImageIO.read(new ByteArrayInputStream(pic.getData()));
            assertEquals(240,image.getWidth());
            assertEquals(240,image.getHeight());
            assertEquals(0xff000000,image.getRGB(120,120));
            var anchor = sheet.getDrawingPatriarch().getCTDrawing().getTwoCellAnchorArray(0);
            assertEquals(2,anchor.getFrom().getRow());
            assertEquals(3,anchor.getTo().getRow());
        }
    }

    @Test void customOrderAndStreamedImages() throws Exception {
        var budget=new CatalogExcelExporter.Budget();
        for (int i=0;i<CatalogExcelExporter.MAX_ROWS;i++) budget.row();
        assertThrows(CatalogExcelExporter.LimitExceeded.class,budget::row);
        var chunk=new byte[1024*1024];
        for (int i=0;i<40;i++) budget.picture(chunk);
        assertThrows(CatalogExcelExporter.LimitExceeded.class,()->budget.picture(new byte[1]));
        assertEquals("",CatalogExcelExporter.englishText("Outer 外箱"));
        assertEquals("300×200",CatalogExcelExporter.englishText("300×200"));
        var keys=List.of("photo","name","packQty","price");
        assertTrue(CatalogExcelExporter.valid(keys,true,true));
        assertFalse(CatalogExcelExporter.valid(List.of("name","name"),false,false));
        assertFalse(CatalogExcelExporter.valid(List.of("costPrice"),false,false));
        var visible=CatalogExcelExporter.selected(keys,false,false);
        assertEquals(List.of("photo","name"),visible);
        var logo=photo();
        var layout=new CatalogExcelExporter.Layout(true,visible,"BLD","","Orders");
        assertThrows(IOException.class,()->new CatalogExcelExporter().write(layout,sink->{
            sink.accept(new CatalogExcelExporter.Entry(java.util.Map.of("name","Arm"),logo));
        },new OutputStream() {
            @Override public void write(int b) throws IOException { throw new IOException("Disconnected"); }
        }));
        // Read the central directory of this generated ZIP64 file only. Do not relax POI upload limits.
        var file=java.nio.file.Files.createTempFile("catalog-test-", ".xlsx");
        String sheet,drawing;
        int photos=0;
        try {
            try (var out=java.nio.file.Files.newOutputStream(file)) {
                new CatalogExcelExporter().write(layout,sink->{
                    for (int i=0;i<1001;i++) sink.accept(new CatalogExcelExporter.Entry(java.util.Map.of("name","Arm "+i),logo));
                },out);
            }
            try (var zip=new java.util.zip.ZipFile(file.toFile())) {
                for (var part:zip.stream().filter(p->p.getName().startsWith("xl/media/")).toList()) {
                    try (var input=zip.getInputStream(part)) {
                        assertNotNull(ImageIO.read(input));
                        photos++;
                    }
                }
                sheet=new String(zip.getInputStream(zip.getEntry("xl/worksheets/sheet1.xml")).readAllBytes(),
                    java.nio.charset.StandardCharsets.UTF_8);
                drawing=new String(zip.getInputStream(zip.getEntry("xl/drawings/drawing1.xml")).readAllBytes(),
                    java.nio.charset.StandardCharsets.UTF_8);
            }
        } finally { java.nio.file.Files.deleteIfExists(file); }
        assertEquals(1001,photos);
        assertEquals(1001,java.util.regex.Pattern.compile("<(?:\\w+:)?twoCellAnchor\\b").matcher(drawing).results().count());
        var cells=javax.xml.parsers.DocumentBuilderFactory.newInstance().newDocumentBuilder()
            .parse(new org.xml.sax.InputSource(new java.io.StringReader(sheet))).getElementsByTagName("c");
        var contents=new java.util.HashMap<String,String>();
        for (int i=0;i<cells.getLength();i++) {
            var cell=(org.w3c.dom.Element)cells.item(i);
            contents.put(cell.getAttribute("r"),cell.getTextContent());
        }
        assertEquals("Photo",contents.get("A2"));
        assertEquals("Arm 1000",contents.get("B1003"));
        assertEquals("Orders",contents.get("A1004"));
    }

    @Test void neutralizesTextAndWritesPlainPrices() throws Exception {
        var data=new ByteArrayOutputStream();
        var layout=new CatalogExcelExporter.Layout(true,List.of("name","price"),"@BLD",""," +orders");
        new CatalogExcelExporter().write(layout,sink->sink.accept(new CatalogExcelExporter.Entry(
            java.util.Map.of("name"," -cmd","price",new java.math.BigDecimal("1E+10")),null)),data);
        try (var wb=new XSSFWorkbook(new ByteArrayInputStream(data.toByteArray()))) {
            var sheet=wb.getSheetAt(0);
            assertEquals("'@BLD",sheet.getRow(0).getCell(0).getStringCellValue());
            assertEquals("' -cmd",sheet.getRow(2).getCell(0).getStringCellValue());
            assertEquals("10000000000",sheet.getRow(2).getCell(1).getStringCellValue());
            assertEquals("' +orders",sheet.getRow(3).getCell(0).getStringCellValue());
        }
    }

    @Test void writesEnglishSheetAndHeadersWhenRequested() throws Exception {
        var data = new ByteArrayOutputStream();
        new CatalogExcelExporter().write(List.of(
                new CatalogExcelExporter.Product("FG401", "BLD", "Control Arm", "Car401", "OE-1", "OE-2", null)),
                data, true);
        try (var wb = new XSSFWorkbook(new ByteArrayInputStream(data.toByteArray()))) {
            var sheet = wb.getSheetAt(0);
            assertEquals("Product Catalog", sheet.getSheetName());
            var expected = List.of("Item Code", "Brand", "Product Name", "Fitment", "OE NO.1", "OE NO.2", "Photo");
            for (int i = 0; i < expected.size(); i++) {
                assertEquals(expected.get(i), sheet.getRow(0).getCell(i).getStringCellValue());
            }
            assertEquals("FG401", sheet.getRow(1).getCell(0).getStringCellValue());
            assertEquals("Car401", sheet.getRow(1).getCell(3).getStringCellValue());
        }
    }
}
