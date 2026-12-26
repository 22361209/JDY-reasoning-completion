package com.bld.erp.sales.catalogcore;

import java.io.*;
import java.math.BigDecimal;
import java.net.URI;
import java.nio.file.Path;
import java.util.*;
import java.util.regex.Pattern;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;
import javax.xml.stream.*;
import org.apache.poi.ss.util.CellReference;

/** Reads a path-backed package. Row and column numbers are one based, headerRow=0 means absent. */
public final class InquiryExcelEngine {
    public enum Warning { ERROR_VALUE, UNCACHED_FORMULA, EXTERNAL_IMAGE_LINK }
    public record Cell(int column, String text, Warning warning) {}
    public record Row(int number, List<Cell> cells) {}
    public record Sheet(String name, int headerRow, int lastColumn, List<Row> rows) {}
    public record ResultColumns(List<String> headers, Map<Integer,List<String>> byOriginalRow) {}
    record Layout(Sheet sheet, int maxRow, List<String> drawings) {}
    private record Value(String type, int style, String raw, String formula) {}
    private static final Pattern LINK = Pattern.compile("(?is)^\\s*(?:https?://|=?\\s*(?:_xlfn\\.)?IMAGE\\s*\\(\\s*\"https?://).*");
    private static final Pattern HEADER = Pattern.compile(
            "OE(M)?(NO|NUMBER|REF|REFERENCE|号|号码|编号|编码)?[12]?|BLD(NO|号|编码)?|PART(NO|NUMBER)|品牌号|物料编码|原厂号|零件号|产品编码|询价号码|品号|匹配结果");
    private static final Set<String> ERRORS = Set.of("#N/A","#REF!","#DIV/0!","#VALUE!","#NAME?","#NULL!","#NUM!");
    private static final int MAX_COLUMNS = 16384;
    private static final int MAX_ROWS = 1048576;

    public List<String> sheets(Path file) throws IOException, XMLStreamException {
        try (ZipFile zip = new ZipFile(file.toFile())) {
            return List.copyOf(workbook(zip).keySet());
        }
    }

    public Sheet read(Path file, String name) throws IOException, XMLStreamException {
        try (ZipFile zip = new ZipFile(file.toFile())) {
            return scan(zip, name, sheetPath(zip, name)).sheet();
        }
    }

    /** Caller supplies a separate output stream and owns its lifecycle. */
    public void append(Path file, String name, ResultColumns results, OutputStream out)
            throws IOException, XMLStreamException {
        try (ZipFile zip = new ZipFile(file.toFile())) {
            String path = sheetPath(zip, name);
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
            Set<String> drawings = new HashSet<>();
            int right = sheet.lastColumn();
            if (!layout.drawings().isEmpty()) {
                Map<String,String> links = relations(zip, path);
                for (String id : layout.drawings()) {
                    String part = links.get(id);
                    if (part == null || !part.startsWith("xl/drawings/") || !part.endsWith(".xml") || zip.getEntry(part) == null)
                        throw new IOException("无法定位浮图");
                    int edge = drawingEdge(zip, part);
                    right = Math.max(right, edge);
                    if (sheet.headerRow() == 0 && edge > 0) drawings.add(part);
                }
            }
            if (width == 0 || width > MAX_COLUMNS - right
                    || sheet.headerRow() == 0 && layout.maxRow() >= MAX_ROWS)
                throw new IllegalArgumentException("没有足够的空白行或列");
            ReceiptWriter.write(file, path, drawings, layout, right, results, out);
        }
    }

    // A floating picture may extend well beyond the last populated cell.
    private static int drawingEdge(ZipFile zip, String path) throws IOException, XMLStreamException {
        class Edge implements Visitor {
            int right;
            boolean marker;
            public void accept(XMLStreamReader r) throws XMLStreamException, IOException {
                if (start(r,"from") || start(r,"to")) marker = true;
                else if (marker && start(r,"col")) {
                    int col = Integer.parseInt(r.getElementText().strip());
                    if (col < 0 || col >= MAX_COLUMNS) throw new IOException("图片列号无效");
                    right = Math.max(right,col+1);
                } else if (r.isEndElement() && Set.of("from","to").contains(r.getLocalName())) marker = false;
            }
        }
        Edge edge = new Edge();
        parse(zip,path,edge);
        return edge.right;
    }

    private static String sheetPath(ZipFile zip, String name) throws IOException, XMLStreamException {
        String path = workbook(zip).get(name);
        if (path == null) throw new IllegalArgumentException("找不到工作表");
        return path;
    }

    private static Map<String,String> workbook(ZipFile zip) throws IOException, XMLStreamException {
        String path = "xl/workbook.xml";
        Map<String,String> links = relations(zip, path);
        Map<String,String> sheets = new LinkedHashMap<>();
        parse(zip,path,r -> {
            if (start(r,"sheet")) {
                String target = links.get(attr(r,"id"));
                if (target != null && target.startsWith("xl/worksheets/") && target.endsWith(".xml"))
                    sheets.put(attr(r,"name"), target);
            }
        });
        return sheets;
    }

    private static Map<String,String> relations(ZipFile zip, String path) throws IOException, XMLStreamException {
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
        return f;
    }

    @FunctionalInterface
    private interface Visitor { void accept(XMLStreamReader r) throws XMLStreamException, IOException; }

    private static void parse(ZipFile zip, String path, Visitor visitor) throws IOException, XMLStreamException {
        ZipEntry part = zip.getEntry(path);
        if (part == null || part.getSize() > 256L * 1024 * 1024) throw new IOException("工作簿部件缺失或过大 " + path);
        try (InputStream in = zip.getInputStream(part)) {
            XMLStreamReader r = factory().createXMLStreamReader(in);
            try {
                while (r.hasNext()) {
                    r.next();
                    visitor.accept(r);
                }
            } finally { r.close(); }
        }
    }

    private static boolean start(XMLStreamReader r, String name) {
        return r.isStartElement() && r.getLocalName().equals(name);
    }

    private static String attr(XMLStreamReader r, String name) {
        for (int i=0; i<r.getAttributeCount(); i++)
            if (r.getAttributeLocalName(i).equals(name)) return r.getAttributeValue(i);
        return "";
    }

    private static int number(String s, int fallback) {
        return s.isEmpty() ? fallback : Integer.parseInt(s);
    }

    private static List<String> strings(ZipFile zip) throws IOException, XMLStreamException {
        List<String> list = new ArrayList<>();
        String path = "xl/sharedStrings.xml";
        if (zip.getEntry(path) != null) parse(zip,path,r -> {
            if (start(r,"si")) {
                StringBuilder s = new StringBuilder();
                while (r.next() != XMLStreamConstants.END_ELEMENT || !"si".equals(r.getLocalName())) {
                    if (start(r,"t")) s.append(r.getElementText());
                }
                list.add(s.toString());
            }
        });
        return list;
    }

    private static List<Integer> formats(ZipFile zip) throws IOException, XMLStreamException {
        String path = "xl/styles.xml";
        Map<String,Integer> widths = new HashMap<>();
        List<Integer> styles = new ArrayList<>();
        if (zip.getEntry(path) != null) parse(zip,path,r -> {
            if (start(r,"numFmt")) {
                String code = attr(r,"formatCode");
                if (code.length() <= 256 && code.matches("0+")) widths.put(attr(r,"numFmtId"),code.length());
            }
            if (start(r,"cellXfs")) {
                while (r.next() != XMLStreamConstants.END_ELEMENT || !"cellXfs".equals(r.getLocalName()))
                    if (start(r,"xf")) styles.add(widths.getOrDefault(attr(r,"numFmtId"),0));
            }
        });
        return styles;
    }

    private static Layout scan(ZipFile zip, String name, String path) throws IOException, XMLStreamException {
        List<String> strings = strings(zip);
        List<Integer> styles = formats(zip);
        class Rows implements Visitor {
            final List<Row> data = new ArrayList<>();
            final List<String> drawings = new ArrayList<>();
            int row, column, last, header;
            final List<Cell> cells = new ArrayList<>();

            public void accept(XMLStreamReader r) throws XMLStreamException, IOException {
                if (start(r,"row")) {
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
                            HEADER.matcher(c.text().toUpperCase(Locale.ROOT).replaceAll("[\\s.#_-]","")).matches()))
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
        return new Layout(new Sheet(name,rows.header,rows.last,List.copyOf(rows.data)),rows.row,rows.drawings);
    }

    private static Value value(XMLStreamReader r) throws XMLStreamException {
        String type = attr(r,"t");
        int style = number(attr(r,"s"),0);
        String raw = "", formula = null;
        while (r.next() != XMLStreamConstants.END_ELEMENT || !"c".equals(r.getLocalName())) {
            if (start(r,"f")) formula = r.getElementText();
            else if (start(r,"v")) raw = r.getElementText();
            else if (start(r,"t")) raw += r.getElementText();
        }
        return new Value(type,style,raw,formula);
    }

    private static Cell decode(int col, Value v, List<String> strings, List<Integer> styles) throws IOException {
        String raw = v.raw();
        if (v.type().equals("s") && !raw.isBlank()) {
            int index = Integer.parseInt(raw);
            if (index < 0 || index >= strings.size()) throw new IOException("共享字符串索引无效");
            raw = strings.get(index);
        }
        if (LINK.matcher(Objects.toString(v.formula(),"")).matches() || LINK.matcher(raw).matches())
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
