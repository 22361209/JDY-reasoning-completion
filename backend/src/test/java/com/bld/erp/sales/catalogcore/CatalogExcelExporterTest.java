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
        try (var wb = new XSSFWorkbook(new ByteArrayInputStream(data.toByteArray()))) {
            var sheet = wb.getSheetAt(0);
            assertEquals("物料编码",sheet.getRow(0).getCell(0).getStringCellValue());
            assertEquals("物料名称",sheet.getRow(0).getCell(2).getStringCellValue());
            assertEquals(32766,sheet.getRow(1).getCell(3).getStringCellValue().length());
            assertEquals(CellType.STRING,sheet.getRow(2).getCell(0).getCellType());
            assertEquals("=CMD()",sheet.getRow(2).getCell(2).getStringCellValue());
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
}
