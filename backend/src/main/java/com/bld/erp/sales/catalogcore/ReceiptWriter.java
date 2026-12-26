package com.bld.erp.sales.catalogcore;

import java.io.*;
import java.nio.file.Path;
import java.util.*;
import java.util.regex.Pattern;
import javax.xml.stream.*;
import org.apache.commons.compress.archivers.zip.*;
import org.apache.poi.ss.util.CellReference;
import static com.bld.erp.sales.catalogcore.InquiryExcelEngine.*;

/** Preserve compressed streams of every untouched part, including unknown vendor extensions. */
final class ReceiptWriter {
    private static final Pattern ADDRESS = Pattern.compile("(\\$?[A-Z]{1,3}\\$?)([1-9]\\d{0,6})");
    private static final Pattern LOCAL_REF = Pattern.compile(
            "(?i)(?<![\\p{L}\\d_.])" + ADDRESS.pattern() + "(?![\\p{L}\\d_.(])");
    private static final Set<String> RANGE_ATTRIBUTES = Set.of("ref","sqref","activeCell","topLeftCell");
    private final Layout layout;
    private final ResultColumns results;
    private final int offset;
    private final int right;
    private int row;
    private String prefix;

    private ReceiptWriter(Layout layout, int right, ResultColumns results) {
        this.layout = layout;
        this.right = right;
        this.results = results;
        offset = layout.sheet().headerRow() == 0 ? 1 : 0;
    }

    static void write(Path file, String sheet, Set<String> drawings, Layout layout, int right, ResultColumns results,
                      OutputStream out) throws IOException, XMLStreamException {
        ReceiptWriter writer = new ReceiptWriter(layout,right,results);
        try (ZipFile source = ZipFile.builder().setPath(file).get();
             ZipArchiveOutputStream zip = new ZipArchiveOutputStream(new FilterOutputStream(out) {
                 @Override public void close() throws IOException { flush(); }
                 @Override public void write(byte[] b,int off,int len) throws IOException { out.write(b,off,len); }
             })) {
            var entries = source.getEntriesInPhysicalOrder();
            while (entries.hasMoreElements()) {
                var entry = entries.nextElement();
                String name = entry.getName();
                if (!sheet.equals(name) && !drawings.contains(name)) {
                    try (var raw = source.getRawInputStream(entry)) { zip.addRawArchiveEntry(entry,raw); }
                    continue;
                }
                zip.putArchiveEntry(new ZipArchiveEntry(name));
                try (var in = source.getInputStream(entry)) {
                    writer.transform(in,zip,drawings.contains(name));
                }
                zip.closeArchiveEntry();
            }
        }
    }

    private void transform(InputStream in, OutputStream out, boolean drawing) throws XMLStreamException {
        XMLStreamReader r = factory().createXMLStreamReader(in);
        XMLStreamWriter w = XMLOutputFactory.newFactory().createXMLStreamWriter(out,"UTF-8");
        try {
            w.writeStartDocument("UTF-8","1.0");
            String parent = "";
            Deque<String> stack = new ArrayDeque<>();
            while (r.hasNext()) {
                switch (r.next()) {
                    case XMLStreamConstants.START_ELEMENT -> {
                        String tag = r.getLocalName();
                        if (!drawing && tag.equals("row")) {
                            String number = r.getAttributeValue(null,"r");
                            row = number == null ? row+1 : Integer.parseInt(number);
                        }
                        open(r,w,drawing);
                        if (!drawing && offset == 1 && tag.equals("f") && parent.equals("c")) {
                            w.writeCharacters(shiftLocalFormula(r.getElementText()));
                            w.writeEndElement();
                            continue;
                        }
                        if (drawing && tag.equals("row") && ("from".equals(parent) || "to".equals(parent))) {
                            w.writeCharacters(Integer.toString(Integer.parseInt(r.getElementText().strip())+1));
                            w.writeEndElement();
                            continue;
                        }
                        if (!drawing && tag.equals("sheetData")) {
                            prefix = r.getPrefix().isEmpty() ? "" : r.getPrefix()+":";
                            if (offset == 1) {
                                w.writeStartElement(prefix+"row");
                                w.writeAttribute("r","1");
                                appendCells(w,1,results.headers());
                                w.writeEndElement();
                            }
                        }
                        stack.push(parent);
                        parent = tag;
                    }
                    case XMLStreamConstants.END_ELEMENT -> {
                        if (!drawing && r.getLocalName().equals("row")) {
                            var values = row == layout.sheet().headerRow()
                                    ? results.headers() : results.byOriginalRow().get(row);
                            if (values != null) appendCells(w,row+offset,values);
                        }
                        w.writeEndElement();
                        parent = stack.pop();
                    }
                    case XMLStreamConstants.CHARACTERS, XMLStreamConstants.SPACE, XMLStreamConstants.CDATA ->
                            w.writeCharacters(r.getText());
                    case XMLStreamConstants.COMMENT -> w.writeComment(r.getText());
                    case XMLStreamConstants.PROCESSING_INSTRUCTION -> w.writeProcessingInstruction(r.getPITarget(), r.getPIData());
                    default -> { }
                }
            }
            w.writeEndDocument();
            w.flush();
        } finally {
            r.close();
            w.close();
        }
    }

    private void open(XMLStreamReader r, XMLStreamWriter w, boolean drawing) throws XMLStreamException {
        String tag = r.getLocalName();
        w.writeStartElement(r.getPrefix(),tag,Objects.toString(r.getNamespaceURI(),""));
        for (int i=0; i<r.getNamespaceCount(); i++)
            w.writeNamespace(r.getNamespacePrefix(i),r.getNamespaceURI(i));
        for (int i=0; i<r.getAttributeCount(); i++) {
            String name = r.getAttributeLocalName(i);
            String value = r.getAttributeValue(i);
            if (!drawing && r.getAttributePrefix(i).isEmpty()) {
                if (tag.equals("row") && name.equals("spans")) continue;
                if (tag.equals("dimension") && name.equals("ref")) {
                    int last = right + results.headers().size();
                    value = "A1:"+address(last,layout.maxRow()+offset);
                } else if (offset == 1) {
                    if (tag.equals("row") && name.equals("r")) value = Integer.toString(row+1);
                    else if (tag.equals("c") && name.equals("r") || RANGE_ATTRIBUTES.contains(name))
                        value = ADDRESS.matcher(value).replaceAll(m ->
                                java.util.regex.Matcher.quoteReplacement(m.group(1)+(Integer.parseInt(m.group(2))+1)));
                }
            }
            if (r.getAttributePrefix(i).isEmpty()) w.writeAttribute(name,value);
            else w.writeAttribute(r.getAttributePrefix(i),r.getAttributeNamespace(i),name,value);
        }
    }

    private static String address(int col, int row) {
        return CellReference.convertNumToColString(col-1) + row;
    }

    // Only unqualified local A1 formulas. Leave cross-sheet and structured references
    // as authored. Quoted strings include DISPIMG identifiers and IMAGE URLs.
    private static String shiftLocalFormula(String formula) {
        if (formula.contains("!") || formula.contains("[")) return formula;
        String[] parts = formula.split("\"",-1);
        for (int i=0; i<parts.length; i+=2) {
            parts[i] = LOCAL_REF.matcher(parts[i]).replaceAll(m -> {
                int number = Integer.parseInt(m.group(2));
                if (number >= 1048576 || CellReference.convertColStringToIndex(m.group(1).replace("$","")) >= 16384)
                    return java.util.regex.Matcher.quoteReplacement(m.group());
                return java.util.regex.Matcher.quoteReplacement(m.group(1)+(number+1));
            });
        }
        return String.join("\"",parts);
    }

    private void appendCells(XMLStreamWriter w, int target, List<String> values) throws XMLStreamException {
        int col = right;
        for (String text : values) {
            if (text.length() > 32767 || text.codePoints().anyMatch(c -> c < 32 && c != 9 && c != 10 && c != 13))
                throw new IllegalArgumentException("结果文本无效");
            w.writeStartElement(prefix+"c");
            w.writeAttribute("r",address(++col,target));
            w.writeAttribute("t","inlineStr");
            w.writeStartElement(prefix+"is");
            w.writeStartElement(prefix+"t");
            w.writeAttribute("xml:space","preserve");
            w.writeCharacters(text);
            w.writeEndElement();
            w.writeEndElement();
            w.writeEndElement();
        }
    }
}
