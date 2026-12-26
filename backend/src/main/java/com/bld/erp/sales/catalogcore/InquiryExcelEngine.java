package com.bld.erp.sales.catalogcore;

import java.io.*;
import java.math.BigDecimal;
import java.net.URI;
import java.nio.file.Path;
import java.util.*;
import java.util.regex.Pattern;
import java.util.zip.ZipEntry;
import javax.xml.stream.*;
import org.apache.poi.ss.util.CellReference;

/** Reads a path-backed package. Row and column numbers are one based, headerRow=0 means absent. */
public final class InquiryExcelEngine {
    public enum Warning { ERROR_VALUE, UNCACHED_FORMULA, EXTERNAL_IMAGE_LINK }
    public record Cell(int column, String text, Warning warning) {}
    public record Row(int number, List<Cell> cells) {}
    public record Sheet(String name, int headerRow, int lastColumn, List<Row> rows) {}
    public record ResultColumns(List<String> headers, Map<Integer,List<String>> byOriginalRow) {}
    record Layout(Sheet sheet, int maxRow, List<String> drawings, ColumnWidths widths) {}
    private record Workbook(Map<String,String> sheets, boolean targetNamed) {}
    private record Value(String type, int style, String raw, String formula) {}
    private static final Pattern LINK = Pattern.compile("(?i)^\\s*(?:https?://|(?:_xlfn\\.)?IMAGE\\s*\\()");
    private static final Pattern HEADER = Pattern.compile(
            "OE(M)?(NO|NUMBER|REF|REFERENCE|号|号码|编号|编码)?[12]?|BLD(NO|号|编码)?|PART(NO|NUMBER)|品牌号|物料编码|原厂号|零件号|产品编码|询价号码|品号|匹配结果");
    private static final Set<String> ERRORS = Set.of("#N/A","#REF!","#DIV/0!","#VALUE!","#NAME?","#NULL!","#NUM!");
    private static final int MAX_COLUMNS = 16384;
    private static final int MAX_ROWS = 1048576;

    record Limits(long xmlBytes, int entries, int strings, int characters, int rows, int cells) {}
    private final Limits limits;

    public InquiryExcelEngine() {
        this(new Limits(128L * 1024 * 1024, 4096, 200_000, 8_000_000, 250_000, 1_000_000));
    }

    InquiryExcelEngine(Limits limits) { this.limits = limits; }

    public static boolean isNumberHeader(String text) {
        return HEADER.matcher(text.toUpperCase(Locale.ROOT).replaceAll("[\\s.#_-]","")).matches();
    }

    public List<String> sheets(Path file) throws IOException, XMLStreamException {
        try (WorkbookInput zip = new WorkbookInput(file,limits)) {
            return List.copyOf(workbook(zip,null).sheets().keySet());
        }
    }

    public Sheet read(Path file, String name) throws IOException, XMLStreamException {
        try (WorkbookInput zip = new WorkbookInput(file,limits)) {
            return scan(zip, name, sheetPath(workbook(zip,null).sheets(),name)).sheet();
        }
    }

    /** Caller supplies a separate output stream and owns its lifecycle. */
    public void append(Path file, String name, ResultColumns results, OutputStream out)
            throws IOException, XMLStreamException {
        try (WorkbookInput zip = new WorkbookInput(file,limits)) {
            Workbook book = workbook(zip,name);
            String path = sheetPath(book.sheets(), name);
            Layout layout = scan(zip, name, path);
            Sheet sheet = layout.sheet();
            int width = results.headers().size();
            Set<Integer> remaining = new HashSet<>(results.byOriginalRow().keySet());
            for (Row row : sheet.rows()) {
                if (row.number() > sheet.headerRow() && remaining.remove(row.number())
                        && results.byOriginalRow().get(row.number()).size() != width)
                    throw new IllegalArgumentException("结果列数不一致");
            }
            if (!remaining.isEmpty()) throw new IllegalArgumentException("结果行与原表不一致");
            if (sheet.headerRow() == 0) {
                if (book.targetNamed())
                    throw new IOException("工作簿名称定义可能引用目标表，无法安全插入表头");
                for (String other : book.sheets().values()) {
                    if (other.equals(path)) continue;
                    parse(zip,other,r -> {
                        zip.countElement(r);
                        if (formulaElement(r))
                            WorksheetFormula.checkIncoming(text(r,null),name);
                    });
                }
            }
            Set<String> drawings = new HashSet<>();
            int right = sheet.lastColumn();
            if (!layout.drawings().isEmpty()) {
                Map<String,String> links = relations(zip, path);
                for (String id : layout.drawings()) {
                    String part = links.get(id);
                    if (part == null || !part.startsWith("xl/drawings/") || !part.endsWith(".xml") || zip.getEntry(part) == null)
                        throw new IOException("无法定位浮图");
                    int edge = drawingEdge(zip, part,layout.widths());
                    right = Math.max(right, edge);
                    if (sheet.headerRow() == 0 && edge > 0) drawings.add(part);
                }
            }
            if (width == 0 || width > MAX_COLUMNS - right
                    || sheet.headerRow() == 0 && layout.maxRow() >= MAX_ROWS)
                throw new IllegalArgumentException("没有足够的空白行或列");
            ReceiptWriter.write(zip,file, path, drawings, layout, right, results, out);
        }
    }

    // Drawing sizes and offsets are EMUs. Use the Excel default (64 pixels)
    // unless the sheet overrides it. Round usable column space down, never up.
    static final class ColumnWidths {
        private static final long EMU_PER_PIXEL = 9525;
        private long standard = 64 * EMU_PER_PIXEL;
        private long[] custom;

        void read(XMLStreamReader r) throws IOException {
            if (start(r,"sheetFormatPr")) {
                String width = attr(r,"defaultColWidth");
                if (!width.isEmpty()) standard = emu(width);
                return;
            }
            int min = number(attr(r,"min"),0), max = number(attr(r,"max"),0);
            if (min < 1 || min > max || max > MAX_COLUMNS) throw new IOException("列范围无效");
            if (custom == null) {
                custom = new long[MAX_COLUMNS];
                Arrays.fill(custom,standard);
            }
            String width = attr(r,"width");
            String hidden = attr(r,"hidden");
            long value = "1".equals(hidden) || "true".equalsIgnoreCase(hidden) ? 0
                    : width.isEmpty() ? standard : emu(width);
            Arrays.fill(custom,min-1,max,value);
        }

        private static long emu(String text) throws IOException {
            double width = Double.parseDouble(text);
            if (!Double.isFinite(width) || width < 0 || width > 255) throw new IOException("列宽无效");
            return (long)Math.floor(width*7) * EMU_PER_PIXEL;
        }

        int after(int col, long offset, long cx) throws IOException {
            if (col < 0 || offset < 0 || cx <= 0 || cx > Long.MAX_VALUE-offset)
                throw new IOException("单锚图片尺寸或位置无效");
            long remaining = cx + offset;
            while (remaining > 0 && col < MAX_COLUMNS) {
                remaining -= custom == null ? standard : custom[col];
                col++;
            }
            return col;
        }
    }

    private static int drawingEdge(WorkbookInput zip, String path, ColumnWidths widths)
            throws IOException, XMLStreamException {
        class Edge implements Visitor {
            int right, origin;
            long offset;
            boolean marker, single, hasExtent;
            public void accept(XMLStreamReader r) throws XMLStreamException, IOException {
                if (start(r,"oneCellAnchor")) {
                    single = true;
                    hasExtent = false;
                    origin = -1;
                    offset = 0;
                } else if (start(r,"from") || start(r,"to")) {
                    marker = true;
                } else if (marker && start(r,"col")) {
                    int col = Integer.parseInt(text(r,null).strip());
                    if (col < 0 || col >= MAX_COLUMNS) throw new IOException("图片列号无效");
                    right = Math.max(right,col+1);
                    if (single) origin = col;
                } else if (marker && single && start(r,"colOff")) {
                    offset = Long.parseLong(text(r,null).strip());
                } else if (single && !hasExtent && start(r,"ext") && !attr(r,"cx").isEmpty()) {
                    right = Math.max(right,widths.after(origin,offset,Long.parseLong(attr(r,"cx"))));
                    hasExtent = true;
                } else if (r.isEndElement()) {
                    switch (r.getLocalName()) {
                        case "from","to" -> marker = false;
                        case "oneCellAnchor" -> {
                            if (!hasExtent) throw new IOException("缺少单锚图片尺寸");
                            single = false;
                        }
                    }
                }
            }
        }
        Edge edge = new Edge();
        parse(zip,path,edge);
        return edge.right;
    }

    private static String sheetPath(Map<String,String> sheets, String name) {
        String path = sheets.get(name);
        if (path == null) throw new IllegalArgumentException("找不到工作表");
        return path;
    }

    private static Workbook workbook(WorkbookInput zip, String target) throws IOException, XMLStreamException {
        String path = "xl/workbook.xml";
        Map<String,String> links = relations(zip, path);
        Map<String,String> sheets = new LinkedHashMap<>();
        class Index implements Visitor {
            int sheetCount, targetIndex = -1;
            boolean targetNamed;

            public void accept(XMLStreamReader r) throws XMLStreamException, IOException {
                if (start(r,"sheet")) {
                    String name = attr(r,"name");
                    String part = links.get(attr(r,"id"));
                    // localSheetId is zero-based and includes chart sheets.
                    if (name.equals(target)) targetIndex = sheetCount;
                    sheetCount++;
                    if (part != null && part.startsWith("xl/worksheets/") && part.endsWith(".xml"))
                        sheets.put(name,part);
                } else if (target != null && !targetNamed && start(r,"definedName")) {
                    int scope = number(attr(r,"localSheetId"),-1);
                    boolean localOrGlobal = scope < 0 || scope == targetIndex || scope >= sheetCount;
                    targetNamed = WorksheetFormula.nameMayReferTo(text(r,null),target,localOrGlobal);
                }
            }
        }
        Index index = new Index();
        parse(zip,path,index);
        return new Workbook(sheets,index.targetNamed);
    }

    private static Map<String,String> relations(WorkbookInput zip, String path) throws IOException, XMLStreamException {
        Map<String,String> links = new HashMap<>();
        int slash = path.lastIndexOf('/') + 1;
        String rels = path.substring(0,slash) + "_rels/" + path.substring(slash) + ".rels";
        parse(zip,rels,r -> {
            if (start(r,"Relationship") && !"External".equals(attr(r,"TargetMode"))) {
                URI target = URI.create("/" + path).resolve(attr(r,"Target").replace(" ","%20")).normalize();
                if (target.getScheme() == null && target.getAuthority() == null && target.getPath().startsWith("/xl/"))
                    links.put(attr(r,"Id"),target.getPath().substring(1));
            }
        });
        return links;
    }

    static XMLInputFactory factory() {
        XMLInputFactory f = XMLInputFactory.newFactory();
        f.setProperty(XMLInputFactory.SUPPORT_DTD,false);
        f.setProperty(XMLInputFactory.IS_SUPPORTING_EXTERNAL_ENTITIES,false);
        f.setProperty("jdk.xml.maxElementDepth",128);
        return f;
    }

    @FunctionalInterface
    private interface Visitor { void accept(XMLStreamReader r) throws XMLStreamException, IOException; }

    private static void parse(WorkbookInput zip, String path, Visitor visitor) throws IOException, XMLStreamException {
        ZipEntry part = zip.getEntry(path);
        if (part == null) throw new IOException("工作簿部件缺失 " + path);
        try (InputStream in = zip.open(part)) {
            XMLStreamReader r = factory().createXMLStreamReader(in);
            try {
                while (r.hasNext()) {
                    r.next();
                    visitor.accept(r);
                }
            } finally { r.close(); }
        } catch (XMLStreamException failure) {
            throw WorkbookInput.xmlFailure(failure);
        }
    }

    private static boolean start(XMLStreamReader r, String name) {
        return r.isStartElement() && r.getLocalName().equals(name);
    }

    // Cells, conditional formatting and validation rules can all refer to entire rows.
    static boolean formulaElement(XMLStreamReader r) {
        if (start(r,"f") || start(r,"formula")) return true;
        if (!start(r,"formula1") && !start(r,"formula2")) return false;
        // In x14 validation, formula1/2 wrap an xm:f child instead of holding text.
        return !"http://schemas.microsoft.com/office/spreadsheetml/2009/9/main".equals(r.getNamespaceURI());
    }

    private static String attr(XMLStreamReader r, String name) {
        for (int i=0; i<r.getAttributeCount(); i++)
            if (r.getAttributeLocalName(i).equals(name)) return r.getAttributeValue(i);
        return "";
    }

    private static int number(String s, int fallback) {
        return s.isEmpty() ? fallback : Integer.parseInt(s);
    }

    // Limit text while reading chunks, before allocating a complete shared string.
    static String text(XMLStreamReader r, WorkbookInput shared) throws XMLStreamException, IOException {
        StringBuilder out = new StringBuilder();
        while (r.next() != XMLStreamConstants.END_ELEMENT) {
            if (r.isStartElement()) throw new IOException("无效的工作簿文本");
            if (!r.isCharacters()) continue;
            if (shared != null) shared.characters(r.getTextLength());
            if (r.getTextLength() > 32767 - out.length()) throw new IOException("单元格文本长度超限");
            out.append(r.getTextCharacters(),r.getTextStart(),r.getTextLength());
        }
        return out.toString();
    }

    private static List<String> strings(WorkbookInput zip) throws IOException, XMLStreamException {
        List<String> list = new ArrayList<>();
        String path = "xl/sharedStrings.xml";
        if (zip.getEntry(path) != null) parse(zip,path,r -> {
            if (start(r,"si")) {
                zip.sharedString();
                StringBuilder s = new StringBuilder();
                while (r.next() != XMLStreamConstants.END_ELEMENT || !"si".equals(r.getLocalName())) {
                    if (start(r,"t")) s.append(text(r,zip));
                    if (s.length() > 32767) throw new IOException("共享字符串长度超限");
                }
                list.add(s.toString());
            }
        });
        return list;
    }

    private static List<Integer> formats(WorkbookInput zip) throws IOException, XMLStreamException {
        String path = "xl/styles.xml";
        Map<String,Integer> widths = new HashMap<>();
        List<Integer> styles = new ArrayList<>();
        if (zip.getEntry(path) != null) parse(zip,path,r -> {
            if (start(r,"numFmt")) {
                if (widths.size() >= 65536) throw new IOException("数字格式数量超限");
                String code = attr(r,"formatCode");
                if (code.length() <= 256 && code.matches("0+")) widths.put(attr(r,"numFmtId"),code.length());
            }
            if (start(r,"cellXfs")) {
                while (r.next() != XMLStreamConstants.END_ELEMENT || !"cellXfs".equals(r.getLocalName())) {
                    if (start(r,"xf")) styles.add(widths.getOrDefault(attr(r,"numFmtId"),0));
                    if (styles.size() > 65536) throw new IOException("单元格样式数量超限");
                }
            }
        });
        return styles;
    }

    private static Layout scan(WorkbookInput zip, String name, String path) throws IOException, XMLStreamException {
        List<String> strings = strings(zip);
        List<Integer> styles = formats(zip);
        class Rows implements Visitor {
            final ColumnWidths widths = new ColumnWidths();
            final List<Row> data = new ArrayList<>();
            final List<String> drawings = new ArrayList<>();
            int row, column, last, header;
            final List<Cell> cells = new ArrayList<>();

            public void accept(XMLStreamReader r) throws XMLStreamException, IOException {
                zip.countElement(r);
                if (start(r,"col") || start(r,"sheetFormatPr")) widths.read(r);
                else if (start(r,"row")) {
                    int next = number(attr(r,"r"),row+1);
                    if (next <= row || next > MAX_ROWS) throw new IOException("工作表行号无效");
                    row = next;
                    column = 0;
                    cells.clear();
                } else if (start(r,"c")) {
                    String ref = attr(r,"r");
                    column = ref.isEmpty() ? column+1 : new CellReference(ref).getCol()+1;
                    if (column < 1 || column > MAX_COLUMNS) throw new IOException("列号无效");
                    last = Math.max(last,column);
                    Cell cell = decode(column, value(r), strings, styles);
                    if (cell != null) cells.add(cell);
                } else if (r.isEndElement() && r.getLocalName().equals("row") && !cells.isEmpty()) {
                    if (header == 0 && data.size() < 20 && cells.stream().anyMatch(c ->
                            isNumberHeader(c.text())))
                        header = row;
                    data.add(new Row(row,List.copyOf(cells)));
                } else if (start(r,"mergeCell")) {
                    String range = attr(r,"ref");
                    last = Math.max(last,new CellReference(range.substring(range.lastIndexOf(':')+1)).getCol()+1);
                } else if (start(r,"drawing")) drawings.add(attr(r,"id"));
            }
        }
        Rows rows = new Rows();
        parse(zip,path,rows);
        return new Layout(new Sheet(name,rows.header,rows.last,List.copyOf(rows.data)),rows.row,rows.drawings,rows.widths);
    }

    private static Value value(XMLStreamReader r) throws XMLStreamException, IOException {
        String type = attr(r,"t");
        int style = number(attr(r,"s"),0);
        StringBuilder raw = new StringBuilder();
        String formula = null;
        while (r.next() != XMLStreamConstants.END_ELEMENT || !"c".equals(r.getLocalName())) {
            if (start(r,"f")) formula = text(r,null);
            else if (start(r,"v") || start(r,"t")) raw.append(text(r,null));
            if (raw.length() > 32767) throw new IOException("单元格文本长度超限");
        }
        return new Value(type,style,raw.toString(),formula);
    }

    private static Cell decode(int col, Value v, List<String> strings, List<Integer> styles) throws IOException {
        String raw = v.raw();
        if (v.type().equals("s") && !raw.isBlank()) {
            int index = Integer.parseInt(raw);
            if (index < 0 || index >= strings.size()) throw new IOException("共享字符串索引无效");
            raw = strings.get(index);
        }
        if (LINK.matcher(raw).find() || v.formula() != null && WorksheetFormula.hasImage(v.formula())
                || raw.stripLeading().startsWith("=") && WorksheetFormula.hasImage(raw))
            return new Cell(col,"",Warning.EXTERNAL_IMAGE_LINK);
        if (v.type().equals("e") || ERRORS.contains(raw)) return new Cell(col,"",Warning.ERROR_VALUE);
        if (raw.isBlank()) return v.formula() == null ? null : new Cell(col,"",Warning.UNCACHED_FORMULA);
        if ((v.type().isEmpty() || v.type().equals("n")) && v.style() >= 0 && v.style() < styles.size()) {
            int width = styles.get(v.style());
            if (width > 0) {
                BigDecimal n = new BigDecimal(raw);
                if (n.signum() >= 0 && n.precision() - (long)n.scale() <= 256 && n.stripTrailingZeros().scale() <= 0) {
                    String digits = n.toBigIntegerExact().toString();
                    raw = "0".repeat(Math.max(0,width-digits.length())) + digits;
                }
            }
        }
        return new Cell(col,raw,null);
    }
}
