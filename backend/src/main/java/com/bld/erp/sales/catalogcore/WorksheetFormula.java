package com.bld.erp.sales.catalogcore;

import java.io.IOException;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.apache.poi.ss.util.CellReference;

/** Tokenize only the Excel constructs affected by top-row insertion. */
final class WorksheetFormula {
    private WorksheetFormula() {}

    private static final String BOUNDARY = "(?<![\\p{L}\\p{N}_.$])";
    private static final String NAME = "(?:'(?:[^']|'')*+'|" + BOUNDARY + "[\\p{L}\\p{N}_.]++)";
    private static final String ADDRESS = "\\$?[A-Z]{1,3}\\$?[1-9]\\d{0,6}(?![\\p{L}\\p{N}_.(])";
    private static final Pattern TOKEN = Pattern.compile(
            "\"(?:[^\"]|\"\")*+\"|\\[[^\\]]*+\\]"
            + "|(?<sheet>" + NAME + "(?::" + NAME + ")?)\\s*!\\s*"
            + "|"+ BOUNDARY + "(?<image>(?:_xlfn\\.)?IMAGE)\\s*\\("
            + "|"+ BOUNDARY + "(?<indirect>(?:_xlfn\\.)?INDIRECT)\\s*\\("
            + "|"+ BOUNDARY + "(?<address>" + ADDRESS + "(?:\\s*:\\s*" + ADDRESS + ")?)",
            Pattern.CASE_INSENSITIVE);
    private static final Pattern REF = Pattern.compile("(\\$?[A-Za-z]{1,3}\\$?)([1-9]\\d{0,6})");

    static boolean hasImage(String formula) {
        Matcher tokens = TOKEN.matcher(formula);
        while (tokens.find()) if (tokens.group("image") != null) return true;
        return false;
    }

    private static String sheetName(Matcher tokens) throws IOException {
        if (tokens.group("indirect") != null)
            throw new IOException("插入表头无法确认 INDIRECT 动态跨表引用");
        String qualifier = tokens.group("sheet");
        if (qualifier == null) return null;
        if (qualifier.contains(":")) throw new IOException("插入表头不支持三维跨表引用");
        return qualifier.startsWith("'")
                ? qualifier.substring(1,qualifier.length()-1).replace("''","'") : qualifier;
    }

    static void checkIncoming(String formula, String target) throws IOException {
        Matcher tokens = TOKEN.matcher(formula);
        while (tokens.find()) {
            if (target.equalsIgnoreCase(sheetName(tokens)))
                throw new IOException("其他工作表跨表引用了目标表，无法安全插入表头");
        }
    }

    static String shift(String formula, String target) throws IOException {
        Matcher tokens = TOKEN.matcher(formula);
        StringBuilder out = new StringBuilder();
        int foreignStart = -1;
        while (tokens.find()) {
            String qualifier = sheetName(tokens);
            if (qualifier != null && !target.equalsIgnoreCase(qualifier)) foreignStart = tokens.end();
            if (tokens.group("address") == null || tokens.start() == foreignStart) continue;
            String shifted = REF.matcher(tokens.group()).replaceAll(m -> {
                int row = Integer.parseInt(m.group(2));
                if (CellReference.convertColStringToIndex(m.group(1).replace("$","")) >= 16384)
                    return Matcher.quoteReplacement(m.group());
                if (row >= 1048576) throw new IllegalArgumentException("公式引用超出工作表行数");
                return Matcher.quoteReplacement(m.group(1)+(row+1));
            });
            tokens.appendReplacement(out,Matcher.quoteReplacement(shifted));
        }
        return tokens.appendTail(out).toString();
    }
}
