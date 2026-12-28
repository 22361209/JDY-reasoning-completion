package com.bld.erp.sales.catalogcore;

import java.awt.*;
import java.awt.image.BufferedImage;
import java.io.*;
import java.util.List;
import javax.imageio.ImageIO;
import javax.imageio.stream.MemoryCacheImageInputStream;
import org.apache.poi.ss.usermodel.*;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;

/** Accept authorized image bytes only. Re-encode without EXIF or external relationships. */
public final class CatalogExcelExporter {
    public record Product(String bld, String brand, String name, String models, String oeNo1, String oeNo2,
                          byte[] image) {}
    private static final int MAX_SIDE = 240;

    public void write(List<Product> products, OutputStream out) throws IOException {
        write(products, out, false);
    }

    public void write(List<Product> products, OutputStream out, boolean english) throws IOException {
        try (XSSFWorkbook book = new XSSFWorkbook()) {
            Sheet sheet = book.createSheet(english ? "Product Catalog" : "产品目录");
            sheet.createFreezePane(0,1);
            Drawing<?> drawing = sheet.createDrawingPatriarch();
            if (english) {
                cells(sheet.createRow(0),"Item Code","Brand","Product Name","Fitment","OE NO.1","OE NO.2","Photo");
            } else {
                cells(sheet.createRow(0),"物料编码","品牌","物料名称","适用车型","OE NO.1","OE NO.2","产品图");
            }
            for (int col=0; col<=6; col++) sheet.setColumnWidth(col,(col >= 3 ? 36 : 22)*256);
            int index = 0;
            for (Product p : products) {
                Row row = sheet.createRow(++index);
                cells(row,p.bld(),p.brand(),p.name(),p.models(),p.oeNo1(),p.oeNo2());
                if (p.image() == null) continue;
                row.setHeightInPoints(180);
                byte[] png = thumbnail(p.image());
                ClientAnchor anchor = book.getCreationHelper().createClientAnchor();
                anchor.setCol1(6);
                anchor.setCol2(7);
                anchor.setRow1(index);
                anchor.setRow2(index+1);
                drawing.createPicture(anchor,book.addPicture(png,Workbook.PICTURE_TYPE_PNG));
            }
            book.write(out);
        }
    }

    private static void cells(Row row, String... values) {
        for (int i=0; i<values.length; i++) {
            String text=values[i];
            if (text!=null && text.length()>32767)
                text=text.substring(0,Character.isHighSurrogate(text.charAt(32766))?32766:32767);
            row.createCell(i,CellType.STRING).setCellValue(text);
        }
    }

    private static byte[] thumbnail(byte[] bytes) throws IOException {
        try (var in = new MemoryCacheImageInputStream(new ByteArrayInputStream(bytes))) {
            var readers = ImageIO.getImageReaders(in);
            if (!readers.hasNext()) throw new IOException("无法识别产品图片");
            var reader = readers.next();
            try {
                reader.setInput(in,true,true);
                int width = reader.getWidth(0), height = reader.getHeight(0);
                if ((long)width * height > 80_000_000L) throw new IOException("产品图片尺寸过大");
                int step = Math.max(1,Math.max(width,height)/MAX_SIDE);
                var options = reader.getDefaultReadParam();
                options.setSourceSubsampling(step,step,0,0);
                BufferedImage image = reader.read(0,options);
                double scale = Math.min(1d, (double)MAX_SIDE/Math.max(width,height));
                int w = Math.max(1,(int)Math.round(width*scale)), h = Math.max(1,(int)Math.round(height*scale));
                var tile = new BufferedImage(MAX_SIDE,MAX_SIDE,BufferedImage.TYPE_INT_ARGB);
                Graphics2D g = tile.createGraphics();
                try {
                    g.setRenderingHint(RenderingHints.KEY_INTERPOLATION,RenderingHints.VALUE_INTERPOLATION_BICUBIC);
                    g.drawImage(image,(MAX_SIDE-w)/2,(MAX_SIDE-h)/2,w,h,null);
                } finally { g.dispose(); }
                var buffer = new ByteArrayOutputStream();
                ImageIO.write(tile,"png",buffer);
                return buffer.toByteArray();
            } finally { reader.dispose(); }
        }
    }
}
