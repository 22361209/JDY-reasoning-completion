package com.bld.erp.sales.catalogcore;

import com.bld.erp.shared.application.CsvSafety;
import java.awt.Graphics2D;
import java.awt.RenderingHints;
import java.awt.image.BufferedImage;
import java.io.*;
import java.nio.file.*;
import java.nio.file.attribute.PosixFilePermissions;
import java.util.*;
import java.util.function.Consumer;
import javax.imageio.ImageIO;
import javax.imageio.stream.MemoryCacheImageInputStream;
import javax.imageio.stream.MemoryCacheImageOutputStream;
import org.apache.poi.ss.usermodel.*;
import org.apache.poi.ss.util.CellRangeAddress;
import org.apache.poi.util.TempFile;
import org.apache.poi.util.TempFileCreationStrategy;
import com.bld.erp.shared.application.StreamingWorkbook;
import org.apache.poi.xssf.streaming.SXSSFWorkbook;

/** Sheet rows spill to private disk. Only reduced, metadata-free images enter the drawing. */
public final class CatalogExcelExporter {
    private static final int MAX_SIDE=240;
    public static final int MAX_ROWS=5_000;
    private static final long MAX_PICTURE_BYTES=40L*1024*1024;

    public static final class LimitExceeded extends RuntimeException {
        public LimitExceeded(String message) { super(message); }
    }

    static final class Budget {
        private long embedded;
        private int rows;
        void row() {
            if (++rows>MAX_ROWS) throw new LimitExceeded("单次目录最多导出 5000 行，请缩小搜索范围");
        }
        byte[] picture(byte[] jpeg) {
            embedded+=jpeg.length;
            if (embedded>MAX_PICTURE_BYTES)
                throw new LimitExceeded("目录缩略图合计超过 40 MiB，请缩小搜索范围或选用无图模板");
            return jpeg;
        }
    }

    public static String englishText(String value) {
        return value==null || value.codePoints().anyMatch(c -> Character.UnicodeScript.of(c)==Character.UnicodeScript.HAN)
            ? "" : value;
    }
    private record Column(String zh,String en,int width) {}
    private static final Map<String,Column> COLUMNS=Map.ofEntries(
        Map.entry("bld",new Column("物料编码","Item Code",22)), Map.entry("brand",new Column("品牌","Brand",22)),
        Map.entry("name",new Column("物料名称","Product Name",30)), Map.entry("models",new Column("适用车型","Fitment",36)),
        Map.entry("oe1",new Column("OE NO.1","OE NO.1",28)), Map.entry("oe2",new Column("品牌号","OE NO.2",28)),
        Map.entry("photo",new Column("产品图","Photo",24)), Map.entry("price",new Column("含税目录价（元）","Price incl. tax (CNY)",24)),
        Map.entry("packQty",new Column("装箱数","Qty per box",16)), Map.entry("net",new Column("净重 kg","Net weight (kg)",20)),
        Map.entry("gross",new Column("毛重 kg","Gross weight (kg)",20)), Map.entry("box",new Column("外箱 mm","Carton (mm)",24)),
        Map.entry("bag",new Column("内袋 mm","Inner bag (mm)",24)), Map.entry("volume",new Column("单件体积 m³","Volume (m³)",20)),
        Map.entry("state",new Column("产品状态","Status",18)),Map.entry("spec",new Column("规格型号","Specification",28)));
    private static final Set<String> PACK=Set.of("packQty","net","gross","box","bag","volume");
    public static boolean valid(List<String> columns,boolean prices,boolean packaging) {
        return columns!=null && columns.stream().noneMatch(Objects::isNull) && COLUMNS.keySet().containsAll(columns)
            && new HashSet<>(columns).size()==columns.size() && (!prices || columns.contains("price"))
            && (!packaging || !Collections.disjoint(columns,PACK)) && !selected(columns,prices,packaging).isEmpty();
    }
    public static List<String> selected(List<String> columns,boolean prices,boolean packaging) {
        return columns.stream().filter(k->(prices || !k.equals("price")) && (packaging || !PACK.contains(k))).toList();
    }
    public record Layout(boolean english,List<String> columns,String heading,String logo,String contact) {}
    public record Entry(Map<String,?> values,byte[] image) {}
    public record Product(String bld,String brand,String name,String models,String oeNo1,String oeNo2,byte[] image) {}
    public void write(List<Product> products,OutputStream out) throws IOException { write(products,out,false); }
    public void write(List<Product> products,OutputStream out,boolean english) throws IOException {
        var keys=List.of("bld","brand","name","models","oe1","oe2","photo");
        write(new Layout(english,keys,"","",""),sink->products.forEach(p->{
            var values=new HashMap<String,String>();
            var data=Arrays.asList(p.bld,p.brand,p.name,p.models,p.oeNo1,p.oeNo2);
            for (int i=0;i<data.size();i++) values.put(keys.get(i),data.get(i));
            sink.accept(new Entry(values,p.image));
        }),out);
    }

    private static final class PrivateFiles implements TempFileCreationStrategy, AutoCloseable {
        private final Deque<Path> paths=new ArrayDeque<>();
        public File createTempFile(String prefix,String suffix) throws IOException {
            paths.push(Files.createTempFile(prefix,suffix,PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rw-------"))));
            return paths.peek().toFile();
        }
        public File createTempDirectory(String prefix) throws IOException {
            paths.push(Files.createTempDirectory(prefix,PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rwx------"))));
            return paths.peek().toFile();
        }
        public void close() throws IOException {
            IOException failure=null;
            for (var path:paths) try { Files.deleteIfExists(path); }
            catch (IOException e) { if (failure==null) failure=e; else failure.addSuppressed(e); }
            if (failure!=null) throw failure;
        }
    }
    public void write(Layout layout,Consumer<Consumer<Entry>> source,OutputStream out) throws IOException {
        try (var files=new PrivateFiles()) {
            TempFile.withStrategy(files,()->{
                try (var book=StreamingWorkbook.create(40, false, false)) {
                    render(book,layout,source);
                    book.write(out);
                    return true;
                } catch (IOException e) { throw new UncheckedIOException(e); }
            });
        } catch (UncheckedIOException e) { throw e.getCause(); }
    }
    private static void render(SXSSFWorkbook book,Layout layout,Consumer<Consumer<Entry>> source) throws IOException {
        var budget=new Budget();
        var sheet=book.createSheet(layout.english?"Product Catalog":"产品目录");
        var drawing=sheet.createDrawingPatriarch();
        var title=style(book,IndexedColors.DARK_BLUE,true);
        var header=style(book,IndexedColors.ROYAL_BLUE,true);
        var odd=style(book,IndexedColors.WHITE,false);
        var even=style(book,IndexedColors.PALE_BLUE,false);
        var keys=layout.columns;
        int last=keys.size()-1, photo=keys.indexOf("photo");
        boolean logo=!layout.logo.isBlank();
        if (logo) {
            var row=sheet.createRow(0);
            row.setHeightInPoints(68);
            addPicture(book,drawing,0,0,budget.picture(logo(layout.logo)));
        }
        var heading=layout.english ? englishText(layout.heading) : layout.heading;
        if (!heading.isBlank()) banner(sheet,last,heading,title);
        var head=sheet.createRow(sheet.getPhysicalNumberOfRows());
        head.setHeightInPoints(26);
        sheet.createFreezePane(0,head.getRowNum()+1);
        for (int i=0;i<keys.size();i++) {
            var col=COLUMNS.get(keys.get(i));
            sheet.setColumnWidth(i,col.width*256);
            cell(head,i,layout.english?col.en:col.zh,header);
        }
        int[] index={head.getRowNum()};
        source.accept(entry->{
            budget.row();
            var row=sheet.createRow(++index[0]);
            row.setHeightInPoints(photo>=0?118:48);
            for (int i=0;i<keys.size();i++) {
                Object raw=entry.values.get(keys.get(i));
                String text=raw instanceof java.math.BigDecimal amount ? amount.stripTrailingZeros().toPlainString()
                    : Objects.toString(raw,"");
                cell(row,i,layout.english ? englishText(text) : text,index[0]%2==0?odd:even,raw instanceof Number);
            }
            if (photo>=0 && entry.image!=null) {
                try { addPicture(book,drawing,photo,index[0],budget.picture(thumbnail(entry.image))); }
                catch (IOException e) { throw new UncheckedIOException(e); }
            }
        });
        var contact=layout.english ? englishText(layout.contact) : layout.contact;
        if (!contact.isBlank()) banner(sheet,last,contact,title);
    }
    private static void addPicture(Workbook book,Drawing<?> drawing,int col,int row,byte[] bytes) {
        ClientAnchor anchor=book.getCreationHelper().createClientAnchor();
        anchor.setCol1(col); anchor.setCol2(col+1); anchor.setRow1(row); anchor.setRow2(row+1);
        drawing.createPicture(anchor,book.addPicture(bytes,Workbook.PICTURE_TYPE_JPEG));
    }
    private static CellStyle style(Workbook book,IndexedColors color,boolean bold) {
        var style=book.createCellStyle();
        style.setWrapText(true);
        style.setVerticalAlignment(VerticalAlignment.CENTER);
        style.setAlignment(HorizontalAlignment.CENTER);
        style.setFillForegroundColor(color.getIndex());
        style.setFillPattern(FillPatternType.SOLID_FOREGROUND);
        var font=book.createFont();
        font.setBold(bold);
        font.setColor((bold?IndexedColors.WHITE:IndexedColors.DARK_BLUE).getIndex());
        style.setFont(font);
        return style;
    }
    private static void banner(Sheet sheet,int last,String text,CellStyle style) {
        var row=sheet.createRow(sheet.getPhysicalNumberOfRows());
        row.setHeightInPoints(36);
        if (last>0) sheet.addMergedRegion(new CellRangeAddress(row.getRowNum(),row.getRowNum(),0,last));
        cell(row,0,text,style);
    }
    private static void cell(Row row,int i,String text,CellStyle style) {
        cell(row,i,text,style,false);
    }
    private static void cell(Row row,int i,String text,CellStyle style,boolean numeric) {
        if (!numeric && CsvSafety.startsFormula(text)) text="'"+text;
        if (text.length()>32767) text=text.substring(0,Character.isHighSurrogate(text.charAt(32766))?32766:32767);
        var cell=row.createCell(i,CellType.STRING);
        cell.setCellStyle(style);
        cell.setCellValue(text);
    }
    public static byte[] logo(String data) throws IOException {
        if (!data.startsWith("data:image/png;base64,") && !data.startsWith("data:image/jpeg;base64,"))
            throw new IOException("Logo 格式无效");
        byte[] bytes = Base64.getDecoder().decode(data.substring(data.indexOf(',')+1));
        boolean png = data.startsWith("data:image/png;");
        if (bytes.length < 8 || bytes.length > 250 * 1024 ||
            (png ? bytes[0] != (byte)0x89 || bytes[1] != 'P' || bytes[2] != 'N' || bytes[3] != 'G'
                 : bytes[0] != (byte)0xff || bytes[1] != (byte)0xd8 || bytes[2] != (byte)0xff))
            throw new IOException("Logo 格式或大小无效");
        return thumbnail(bytes);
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
                var tile = new BufferedImage(MAX_SIDE,MAX_SIDE,BufferedImage.TYPE_INT_RGB);
                Graphics2D g = tile.createGraphics();
                try {
                    g.setColor(java.awt.Color.WHITE);
                    g.fillRect(0,0,MAX_SIDE,MAX_SIDE);
                    g.setRenderingHint(RenderingHints.KEY_INTERPOLATION,RenderingHints.VALUE_INTERPOLATION_BICUBIC);
                    g.drawImage(image,(MAX_SIDE-w)/2,(MAX_SIDE-h)/2,w,h,null);
                } finally { g.dispose(); }
                var buffer = new ByteArrayOutputStream();
                try (var output=new MemoryCacheImageOutputStream(buffer)) { ImageIO.write(tile,"jpeg",output); }
                return buffer.toByteArray();
            } finally { reader.dispose(); }
        }
    }
}
