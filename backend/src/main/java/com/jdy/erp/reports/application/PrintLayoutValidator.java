package com.jdy.erp.reports.application;

import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.jdy.erp.reports.application.PrintRegistry.PrintDocumentMeta;
import com.jdy.erp.reports.application.PrintRegistry.PrintFieldDef;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

final class PrintLayoutValidator {
    private static final ObjectMapper JSON = new ObjectMapper().enable(JsonParser.Feature.STRICT_DUPLICATE_DETECTION)
        .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS, DeserializationFeature.USE_BIG_DECIMAL_FOR_FLOATS);
    private static final Pattern UNSAFE = Pattern.compile(
        "[<>]|(?:java|vb|live)script:|//|www\\.",Pattern.CASE_INSENSITIVE);
    private static final String GAP = "[\\s\\p{Z}]*";
    private static final Pattern EXTERNAL = Pattern.compile("(?<![a-z])(?:"
        + java.util.stream.Stream.of("data","http","https","ftp","ftps","file","mailto","blob","about","ws","wss","view-source","jar")
            .map(word -> String.join(GAP,word.split(""))).collect(java.util.stream.Collectors.joining("|"))
        + "|" + String.join(GAP,"ftp".split("")) + GAP + "s?" + GAP + "[+](?:[a-z0-9+.-]" + GAP + ")+"
        + ")" + GAP + ":", Pattern.CASE_INSENSITIVE);
    private static final Pattern CONTROL = Pattern.compile("[\\p{Cc}&&[^\\n]]|\\p{Cf}|\\p{Cs}");
    // Match complete tokens first so a malformed numeric suffix cannot be ignored.
    private static final Pattern ENTITY = Pattern.compile("&[^;\\s&]+;|&#(?:[xX][0-9a-fA-F]+|[0-9]+)");
    private static final Pattern NUMBER = Pattern.compile("&#([xX][0-9a-fA-F]+|[0-9]+);?");

    private static String decodeEntity(String token) {
        if (token.startsWith("&#")) {
            var number = NUMBER.matcher(token);
            require(number.matches());
            String digits = number.group(1);
            boolean hex = !Character.isDigit(digits.charAt(0));
            try {
                int point = Integer.parseInt(hex ? digits.substring(1) : digits,hex ? 16 : 10);
                require(Character.isValidCodePoint(point)
                    && (point < Character.MIN_SURROGATE || point > Character.MAX_SURROGATE));
                return Character.toString(point);
            } catch (NumberFormatException invalid) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"打印模板字符不合法");
            }
        }
        String decoded = switch (token) {
            case "&apos;" -> "'";
            case "&colon;" -> ":";
            case "&Tab;" -> "\t";
            case "&NewLine;" -> "\n";
            case "&sol;" -> "/";
            case "&period;" -> ".";
            case "&LT;" -> "<";
            case "&GT;" -> ">";
            case "&AMP;" -> "&";
            case "&QUOT;" -> "\"";
            default -> org.springframework.web.util.HtmlUtils.htmlUnescape(token);
        };
        require(!decoded.equals(token));
        return decoded;
    }

    static void require(boolean ok) {
        if (!ok) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "打印模板参数或版式不合法");
    }

    static ObjectNode parse(String raw) {
        require(raw != null && raw.getBytes(StandardCharsets.UTF_8).length <= 65536);
        return stored(raw);
    }

    // PostgreSQL jsonb adds whitespace when rendered as text. Bound input at the HTTP boundary only.
    static ObjectNode stored(String raw) {
        try {
            var node = JSON.readTree(raw);
            require(node != null && node.isObject());
            return (ObjectNode) node;
        } catch (java.io.IOException | ArithmeticException invalid) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "打印模板格式不合法");
        }
    }

    static void keys(JsonNode node, String... allowed) {
        require(node.isObject());
        var names = Set.of(allowed);
        node.fieldNames().forEachRemaining(k -> require(names.contains(k)));
    }

    static String clean(String s, int length) {
        require(s != null && s.length() <= length);
        String check = s;
        for (int round=0; round<6; round++) {
            var entities = ENTITY.matcher(check);
            if (!entities.find()) break;
            check = entities.replaceAll(match -> java.util.regex.Matcher.quoteReplacement(decodeEntity(match.group())));
        }
        require(!ENTITY.matcher(check).find());
        require(!CONTROL.matcher(check).find() && !EXTERNAL.matcher(check).find() && !UNSAFE.matcher(check.replaceAll("[\\s\\p{Z}]","")).find());
        return s;
    }

    static String text(JsonNode n, String key, int length) {
        return clean(n.path(key).textValue(), length);
    }

    private static void flag(JsonNode n, String key) { require(n.path(key).isBoolean()); }

    private static BigDecimal number(JsonNode n, int min, int max) {
        require(n.isNumber() && !((com.fasterxml.jackson.databind.node.NumericNode)n).isNaN());
        var v = n.decimalValue();
        require(Math.abs((long)v.scale()) <= 100 && v.compareTo(BigDecimal.valueOf(min)) >= 0
            && v.compareTo(BigDecimal.valueOf(max)) <= 0);
        return v;
    }

    private static void fields(JsonNode list, List<PrintFieldDef> defs, boolean columns) {
        require(list.isArray());
        var remaining = new HashSet<String>();
        if (defs == null) remaining.addAll(List.of("maker","auditor","finance","warehouse","receiver"));
        else defs.forEach(f -> remaining.add(f.key()));
        BigDecimal sum = BigDecimal.ZERO;
        for (var item : list) {
            if (columns) keys(item,"key","label","visible","align","widthPct");
            else keys(item,"key","label","visible");
            require(remaining.remove(text(item,"key",80)));
            text(item,"label",defs == null ? 24 : 40);
            flag(item,"visible");
            if (columns) {
                require(Set.of("left","center","right").contains(text(item,"align",6)));
                var width = number(item.path("widthPct"),item.get("visible").booleanValue() ? 3 : 0,80);
                if (item.get("visible").booleanValue()) sum = sum.add(width);
            }
        }
        if (columns) require(sum.subtract(new BigDecimal("100")).abs().compareTo(new BigDecimal("0.01")) <= 0);
    }

    static ObjectNode validate(PrintDocumentMeta meta, JsonNode root) {
        keys(root,"schemaVersion","documentType","page","codeMode","header","table","summary","signatures","footer");
        require(root.path("schemaVersion").isInt() && root.get("schemaVersion").intValue() == 1);
        require(meta.documentType().equals(text(root,"documentType",80)));
        String mode = text(root,"codeMode",7);
        require(meta.supportsDisplayMode().stream().anyMatch(m -> m.name().equals(mode)));
        var page = root.path("page");
        keys(page,"size","orientation","marginMm","copies");
        var size = text(page,"size",2).toUpperCase(Locale.ROOT);
        var orientation = text(page,"orientation",9).toUpperCase(Locale.ROOT);
        require(Set.of("A4","A5").contains(size) && Set.of("PORTRAIT","LANDSCAPE").contains(orientation));
        ((ObjectNode)page).put("size",size).put("orientation",orientation);
        require(page.path("copies").isInt() && page.get("copies").intValue() >= 1 && page.get("copies").intValue() <= 5);
        var margins = page.path("marginMm");
        require(margins.isArray() && margins.size() == 4);
        for (var margin : margins) require(number(margin,0,50).stripTrailingZeros().scale() <= 2);
        for (int i=0; i<2; i++) {
            boolean longer = (i == 0) == orientation.equals("PORTRAIT");
            int length = size.equals("A4") ? (longer ? 297 : 210) : (longer ? 210 : 148);
            require(number(margins.get(i),0,50).add(number(margins.get(i+2),0,50))
                .compareTo(BigDecimal.valueOf(length-60)) <= 0);
        }
        var header = root.path("header");
        keys(header,"companyName","titleOverride","headerNote","showPrintTime","fields");
        text(header,"companyName",200);
        text(header,"titleOverride",120);
        text(header,"headerNote",240);
        flag(header,"showPrintTime");
        fields(header.path("fields"),meta.headerFields(),false);
        var table = root.path("table");
        keys(table,"repeatHead","columns");
        flag(table,"repeatHead");
        fields(table.path("columns"),meta.lineColumns(),true);
        var summary = root.path("summary");
        keys(summary,"visible","showInWords","fields");
        flag(summary,"visible");
        flag(summary,"showInWords");
        fields(summary.path("fields"),meta.summaryFields(),false);
        var signatures = root.path("signatures");
        keys(signatures,"visible","showSeal","slots");
        flag(signatures,"visible");
        flag(signatures,"showSeal");
        fields(signatures.path("slots"),null,false);
        var footer = root.path("footer");
        keys(footer,"footerNote","showPageNumber");
        text(footer,"footerNote",240);
        flag(footer,"showPageNumber");
        require(root.toString().getBytes(StandardCharsets.UTF_8).length <= 65536);
        return (ObjectNode)root;
    }

    private static void defaults(ObjectNode parent, String name, List<PrintFieldDef> defs) {
        var list = parent.putArray(name);
        long count = defs.stream().filter(PrintFieldDef::defaultVisible).count();
        var width = BigDecimal.valueOf(100).divide(BigDecimal.valueOf(Math.max(1,count)),2,RoundingMode.DOWN);
        var rest = BigDecimal.valueOf(100);
        for (var def : defs) {
            var item = list.addObject().put("key",def.key()).put("label",def.label()).put("visible",def.defaultVisible());
            if (name.equals("columns")) {
                item.put("align",def.type().equals("decimal") ? "right" : "left");
                item.put("widthPct",def.defaultVisible() && --count == 0 ? rest : width);
                if (def.defaultVisible()) rest = rest.subtract(width);
            }
        }
    }

    static ObjectNode merge(PrintDocumentMeta meta, Map<String,Object> row, ObjectNode layout) {
        if (layout == null) {
            layout = JSON.createObjectNode().put("schemaVersion",1).put("documentType",meta.documentType()).put("codeMode","OWN");
            defaults(layout.putObject("header").put("titleOverride","").put("showPrintTime",true),"fields",meta.headerFields());
            defaults(layout.putObject("table").put("repeatHead",true),"columns",meta.lineColumns());
            defaults(layout.putObject("summary").put("visible",true).put("showInWords",false),"fields",meta.summaryFields());
            var slots = layout.putObject("signatures").putArray("slots");
            slots.addObject().put("key","maker").put("label","制单").put("visible",true);
            slots.addObject().put("key","auditor").put("label","审核").put("visible",true);
            layout.putObject("footer").put("showPageNumber",true);
        }
        var margins = layout.putObject("page").put("size",row.get("paperSize").toString())
            .put("orientation",row.get("pageOrientation").toString()).put("copies",(Integer)row.get("copyCount")).putArray("marginMm");
        for (String side : List.of("Top","Right","Bottom","Left")) margins.add(new BigDecimal(row.get("margin"+side+"Mm").toString()));
        ((ObjectNode)layout.get("header")).put("companyName",row.get("companyName").toString()).put("headerNote",row.get("headerNote").toString());
        ((ObjectNode)layout.get("footer")).put("footerNote",row.get("footerNote").toString());
        ((ObjectNode)layout.get("signatures")).put("visible",(Boolean)row.get("showSignature")).put("showSeal",(Boolean)row.get("showSeal"));
        return layout;
    }
}
