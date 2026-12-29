package com.bld.erp.reports.application;

import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.bld.erp.reports.application.PrintRegistry.PrintDocumentMeta;
import com.bld.erp.reports.application.PrintRegistry.PrintFieldDef;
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

    private static void fields(JsonNode list, List<PrintFieldDef> defs, boolean columns, String mode) {
        require(list.isArray());
        var remaining = new HashSet<String>();
        if (defs == null) remaining.addAll(List.of("maker","auditor","finance","warehouse","receiver"));
        else defs.forEach(f -> remaining.add(f.key()));
        BigDecimal sum = BigDecimal.ZERO;
        for (var item : list) {
            if (columns) keys(item,"key","label","visible","align","widthPct");
            else keys(item,"key","label","visible");
            String key = text(item,"key",80);
            require(remaining.remove(key));
            if (columns && item.path("visible").asBoolean()) {
                if (mode.equals("OWN")) require(!Set.of("partnerCode","partnerName").contains(key));
                if (mode.equals("PARTNER")) require(!Set.of("ownCode","ownName").contains(key));
            }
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

    // Retire only the V27 header binding on a copy or a freshly parsed revision.
    static void removeLegacyPo(String type, ObjectNode layout) {
        if (!CommercialPrint.SALES.contains(type)) return;
        if (layout.at("/header/fields") instanceof com.fasterxml.jackson.databind.node.ArrayNode fields) {
            for (int i = fields.size() - 1; i >= 0; i--)
                if ("customerPoNo".equals(fields.get(i).path("key").asText())) fields.remove(i);
        }
    }

    // Stored production revisions may still bind retired master names. Change only the parsed copy.
    static void trimProductionBindings(PrintDocumentMeta meta, ObjectNode layout) {
        if (layout.at("/header/fields") instanceof com.fasterxml.jackson.databind.node.ArrayNode fields)
            fields.removeIf(item -> retiredName(item, meta.headerFields()));
        if (!(layout.at("/table/columns") instanceof ArrayNode columns)) return;
        boolean percentage = layout.path("schemaVersion").asInt() == 1;
        var visible = new java.util.ArrayList<ObjectNode>();
        var freed = BigDecimal.ZERO;
        boolean removed = false;
        for (int i = columns.size() - 1; i >= 0; i--) {
            var item = columns.get(i);
            if (retiredName(item, meta.lineColumns())) {
                columns.remove(i);
                if (!item.path("visible").asBoolean()) continue;
                removed = true;
                if (percentage) freed = freed.add(item.path("widthPct").decimalValue());
            } else if (item instanceof ObjectNode column && column.path("visible").asBoolean()) {
                visible.add(column);
            }
        }
        if (!removed) return;
        if (!percentage) {
            if (visible.isEmpty()) {
                var column = addNonPriceColumn(meta, columns);
                var width = column.path("widthMm").decimalValue();
                if (width.compareTo(BigDecimal.ONE) < 0
                        || width.compareTo(BigDecimal.valueOf(pageV2(layout.path("page")), 2)) > 0)
                    column.put("widthMm",30);
            }
            return;
        }
        if (visible.size() < 2) {
            // Keep the surviving width whenever its complement also fits the 80% cap.
            var first = visible.isEmpty() ? addNonPriceColumn(meta, columns) : visible.getFirst();
            var width = visible.isEmpty() ? BigDecimal.valueOf(50)
                : first.path("widthPct").decimalValue().max(BigDecimal.valueOf(20));
            first.put("widthPct",width);
            addNonPriceColumn(meta, columns).put("widthPct",BigDecimal.valueOf(100).subtract(width));
            return;
        }
        // V1 requires exactly 100% with at most 80% per column. Fill widest columns first.
        visible.sort(java.util.Comparator.comparing((ObjectNode c) -> c.path("widthPct").decimalValue()).reversed());
        int remaining = visible.size();
        for (var column : visible) {
            var width = column.path("widthPct").decimalValue();
            var share = remaining == 1 ? freed : freed.divide(BigDecimal.valueOf(remaining), 2, RoundingMode.DOWN)
                .min(BigDecimal.valueOf(80).subtract(width));
            remaining--;
            column.put("widthPct",width.add(share));
            freed = freed.subtract(share);
        }
    }

    // Prefer a missing binding. Only reuse a hidden column if all safe choices are already configured.
    private static ObjectNode addNonPriceColumn(PrintDocumentMeta meta, ArrayNode columns) {
        var configured = new java.util.HashMap<String,ObjectNode>();
        for (var item : columns) {
            if (item instanceof ObjectNode column) configured.put(column.path("key").asText(),column);
        }
        ObjectNode hidden = null;
        for (var key : List.of("productName","productCode","lineNo","qty","warehouse","spec","unit")) {
            var field = meta.lineColumns().stream().filter(f -> f.key().equals(key)).findFirst();
            if (field.isEmpty()) continue;
            var existing = configured.get(key);
            if (existing == null)
                return columns.addObject().put("key",key).put("label",field.get().label())
                    .put("align",field.get().type().equals("decimal") ? "right" : "left").put("visible",true);
            if (hidden == null && !existing.path("visible").asBoolean()) hidden = existing;
        }
        require(hidden != null);
        return hidden.put("visible",true);
    }

    private static boolean retiredName(JsonNode item, List<PrintFieldDef> definitions) {
        String key = item.path("key").asText();
        return key.startsWith("current") && key.endsWith("Name") && definitions.stream().noneMatch(d -> d.key().equals(key));
    }

    static ObjectNode validate(PrintDocumentMeta meta, JsonNode root) {
        if (CommercialPrint.SALES.contains(meta.documentType()) && root.isObject()) {
            root = root.deepCopy();
            removeLegacyPo(meta.documentType(), (ObjectNode) root);
        }
        if (root.path("schemaVersion").isInt() && root.get("schemaVersion").intValue()==2)
            return validateV2(meta,root);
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
        fields(header.path("fields"),meta.headerFields(),false,mode);
        var table = root.path("table");
        keys(table,"repeatHead","columns");
        flag(table,"repeatHead");
        fields(table.path("columns"),meta.lineColumns(),true,mode);
        var summary = root.path("summary");
        keys(summary,"visible","showInWords","fields");
        flag(summary,"visible");
        flag(summary,"showInWords");
        fields(summary.path("fields"),meta.summaryFields(),false,mode);
        var signatures = root.path("signatures");
        keys(signatures,"visible","showSeal","slots");
        flag(signatures,"visible");
        flag(signatures,"showSeal");
        fields(signatures.path("slots"),null,false,mode);
        var footer = root.path("footer");
        keys(footer,"footerNote","showPageNumber");
        text(footer,"footerNote",240);
        flag(footer,"showPageNumber");
        require(root.toString().getBytes(StandardCharsets.UTF_8).length <= 65536);
        return (ObjectNode)root;
    }

    private static int units(JsonNode n, String key, int min, int max) {
        var value = number(n.path(key),min,max).stripTrailingZeros();
        require(value.scale()<=2);
        return value.movePointRight(2).intValueExact();
    }

    private static int integer(JsonNode n, String key, int min, int max) {
        require(n.path(key).isInt());
        int value = n.get(key).intValue();
        require(value>=min && value<=max);
        return value;
    }

    private static String choice(JsonNode n, String key, String... values) {
        var value = text(n,key,32);
        require(List.of(values).contains(value));
        return value;
    }

    private static int pageV2(JsonNode page) {
        boolean carbon = choice(page,"copyMode","CARBON_SINGLE","PLAIN_MULTI").equals("CARBON_SINGLE");
        keys(page,"size","orientation","widthMm","heightMm","margins","offset","copies","copyMode",
            "preset","qrCode",carbon ? "carbonPlacement" : "copyLabels","carbonText");
        require(carbon || !page.has("carbonText"));
        int copies = integer(page,"copies",1,5);
        if (carbon) {
            require(copies==1);
            choice(page,"carbonPlacement","RIGHT_VERTICAL","FOOTER_RIGHT","NONE");
            text(page,"carbonText",60);
        } else {
            var labels = page.path("copyLabels");
            require(labels.isArray() && labels.size()==copies);
            for (var label:labels) require(!clean(label.textValue(),12).isBlank());
        }
        choice(page,"preset","DOT_MATRIX","LASER");
        var qr = page.path("qrCode");
        keys(qr,"enabled","placement");
        flag(qr,"enabled");
        choice(qr,"placement","TOP_RIGHT");
        var offset = page.path("offset");
        keys(offset,"xMm","yMm");
        units(offset,"xMm",-10,10);
        units(offset,"yMm",-10,10);
        var size = choice(page,"size","A4","A5","CUSTOM");
        boolean portrait = choice(page,"orientation","PORTRAIT","LANDSCAPE").equals("PORTRAIT");
        int w = units(page,"widthMm",60,500), h = units(page,"heightMm",60,500);
        require(portrait ? w<=h : w>=h);
        if (!size.equals("CUSTOM")) {
            boolean a4 = size.equals("A4");
            require(Math.min(w,h)==(a4 ? 21000 : 14800) && Math.max(w,h)==(a4 ? 29700 : 21000));
        }
        var m = page.path("margins");
        keys(m,"topMm","rightMm","bottomMm","leftMm");
        w -= units(m,"leftMm",0,50)+units(m,"rightMm",0,50);
        h -= units(m,"topMm",0,50)+units(m,"bottomMm",0,50);
        require(w>=6000 && h>=6000);
        return w;
    }

    private static void fieldsV2(JsonNode list, List<PrintFieldDef> defs, int width, String mode) {
        require(list.isArray());
        var allowed = new HashSet<String>();
        defs.forEach(f -> allowed.add(f.key()));
        int used = 0;
        for (var item:list) {
            if (width>0) keys(item,"key","label","visible","widthMm","align");
            else keys(item,"key","label","visible");
            var key = text(item,"key",80);
            require(allowed.remove(key));
            text(item,"label",width>0 ? 40 : 24);
            flag(item,"visible");
            if (width==0) continue;
            if (item.has("align")) choice(item,"align","left","center","right");
            boolean visible = item.get("visible").booleanValue();
            int mm = units(item,"widthMm",visible ? 1 : 0,500);
            if (visible) {
                if (mode.equals("OWN")) require(!Set.of("partnerCode","partnerName").contains(key));
                if (mode.equals("PARTNER")) require(!Set.of("ownCode","ownName").contains(key));
                used += mm;
            }
        }
        require(width==0 || (used>0 && used<=width));
    }

    private static ObjectNode validateV2(PrintDocumentMeta meta, JsonNode root) {
        keys(root,"schemaVersion","documentType","page","codeMode","styles","header","table","summary","signature","footer");
        require(meta.documentType().equals(text(root,"documentType",80)));
        String mode = text(root,"codeMode",7);
        require(meta.supportsDisplayMode().stream().anyMatch(m -> m.name().equals(mode)));
        int width = pageV2(root.path("page"));
        var styles = root.path("styles");
        String[] zones = {"company","title","header","tableHead","tableBody","summary","footer","signature"};
        keys(styles,zones);
        for (String key:zones) {
            var st = styles.path(key);
            keys(st,"fontId","sizePt","bold","color","align");
            choice(st,"fontId","SANS","SONG","HEI","MONO");
            units(st,"sizePt",6,36);
            flag(st,"bold");
            require(text(st,"color",7).matches("#[0-9A-Fa-f]{6}"));
            choice(st,"align","left","center","right");
        }
        var header = root.path("header");
        keys(header,"companyName","titleOverride","headerNote","showPrintTime","columns","fields");
        text(header,"companyName",200);
        text(header,"titleOverride",120);
        text(header,"headerNote",240);
        flag(header,"showPrintTime");
        integer(header,"columns",2,4);
        fieldsV2(header.path("fields"),meta.headerFields(),0,mode);
        var table = root.path("table");
        keys(table,"headMinHeightMm","rowMinHeightMm","fixedRowsPerPage","overflowMode","columns","repeatHead");
        flag(table,"repeatHead");
        units(table,"headMinHeightMm",3,50);
        units(table,"rowMinHeightMm",3,50);
        integer(table,"fixedRowsPerPage",0,50);
        choice(table,"overflowMode","WRAP","TRUNCATE");
        fieldsV2(table.path("columns"),meta.lineColumns(),width,mode);
        var summary = root.path("summary");
        String[] switches = {"showTotalQty","showPageSubtotal","showAmountUpper","showTotalAmount"};
        keys(summary,switches);
        for (var key:switches) flag(summary,key);
        var footer = root.path("footer");
        keys(footer,"leftText","showPageNumber","showCopyLabel");
        text(footer,"leftText",120);
        flag(footer,"showPageNumber");
        flag(footer,"showCopyLabel");
        var sign = root.path("signature");
        keys(sign,"placement","columns","gapMm","slots","visible","showSeal");
        flag(sign,"visible");
        flag(sign,"showSeal");
        choice(sign,"placement","AFTER_SUMMARY","PAGE_BOTTOM","BEFORE_TABLE");
        integer(sign,"columns",1,6);
        units(sign,"gapMm",2,30);
        var slots = sign.path("slots");
        require(slots.isArray() && slots.size()<=12);
        var seen = new HashSet<String>();
        for (var slot:slots) {
            keys(slot,"key","label","kind","lineWidthMm","visible");
            var key = text(slot,"key",80);
            require(seen.add(key) && (Set.of("maker","auditor","finance","warehouse","receiver").contains(key)
                || key.matches("custom_[A-Za-z0-9_-]+")));
            text(slot,"label",24);
            choice(slot,"kind","LINE","DATE","TEXT");
            units(slot,"lineWidthMm",5,100);
            flag(slot,"visible");
        }
        require(root.toString().getBytes(StandardCharsets.UTF_8).length<=65536);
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

    private static void commercialColumns(ObjectNode layout,List<PrintRegistry.Column> columns) {
        var list = (com.fasterxml.jackson.databind.node.ArrayNode)layout.at("/table/columns");
        var fields = new java.util.LinkedHashMap<String,ObjectNode>();
        list.forEach(n -> fields.put(n.path("key").asText(),(ObjectNode)n));
        list.removeAll();
        int index=0;
        for (var column:columns) {
            var item=fields.remove(column.key());
            if (item == null) throw new IllegalStateException(column.key());
            int width=10000/columns.size();
            list.add(item.put("label",column.title()).put("visible",true)
                .put("widthPct",BigDecimal.valueOf(++index==columns.size()?10000-width*(index-1):width,2)));
        }
        fields.values().forEach(n -> list.add(n.put("visible",false)));
    }

    // Only generated layouts change with the document. Never rewrite a user's published revision.
    static void paperDefaults(ObjectNode layout,String type,PrintRegistry.DocumentPayload data) {
        boolean priced=CommercialPrint.priced(data);
        boolean local="CNY".equals(data.header().get("currency"));
        boolean same=CommercialPrint.sameWarehouse(data);
        if (!CommercialPrint.landscape(type)) ((ObjectNode)layout.get("signatures")).put("showSeal",false);
        if (data.mode()!=null) layout.put("codeMode",data.mode().name());
        commercialColumns(layout,CommercialPrint.columns(type,data.mode(),priced,same));
        for (var item:layout.at("/header/fields")) {
            String key=item.path("key").asText();
            if (Set.of("createdByName","auditorName").contains(key)
                    || type.equals("stock-transfer") && (key.equals("counterparty") || !same && key.endsWith("Warehouse"))
                    || !priced && Set.of("currency","taxBasis","taxRates","exchangeRate").contains(key))
                ((ObjectNode)item).put("visible",false);
        }
        for (var item:layout.at("/summary/fields")) {
            String key=item.path("key").asText();
            if (type.equals("production-task") && key.equals("totalQty")) ((ObjectNode)item).put("label","计划量合计");
            if (CommercialPrint.landscape(type)) ((ObjectNode)item).put("visible",key.equals("totalQty") ||
                priced && Set.of("netTotal","taxTotal","grossTotal",local?"amountUpper":"baseAmount").contains(key));
        }
    }

    static ObjectNode merge(PrintDocumentMeta meta, Map<String,Object> row, ObjectNode layout) {
        if (layout == null) {
            layout = JSON.createObjectNode().put("schemaVersion",1).put("documentType",meta.documentType()).put("codeMode","OWN");
            defaults(layout.putObject("header").put("titleOverride","").put("showPrintTime",true),"fields",meta.headerFields());
            defaults(layout.putObject("table").put("repeatHead",true),"columns",meta.lineColumns());
            if (CommercialPrint.compact(meta.documentType())) {
                var columns = CommercialPrint.columns(meta.documentType(),PrintRegistry.DisplayMode.BOTH,true,true);
                if (CommercialPrint.landscape(meta.documentType())) layout.put("codeMode","BOTH");
                commercialColumns(layout,columns);
            }
            defaults(layout.putObject("summary").put("visible",true).put("showInWords",false),"fields",meta.summaryFields());
            var slots = layout.putObject("signatures").putArray("slots");
            slots.addObject().put("key","maker").put("label","制单").put("visible",true);
            slots.addObject().put("key","auditor").put("label","审核").put("visible",true);
            if (CommercialPrint.compact(meta.documentType())) {
                boolean task=meta.documentType().equals("production-task"), transfer=meta.documentType().equals("stock-transfer");
                if (task) ((ObjectNode)slots.get(0)).put("label","生管制单");
                slots.addObject().put("key","finance").put("label",task?"车间领班":transfer?"发货仓管":"财务").put("visible",true);
                slots.addObject().put("key","warehouse").put("label",task?"质检":transfer?"承运司机":"仓管").put("visible",true);
                if (transfer) slots.addObject().put("key","receiver").put("label","收货签收").put("visible",true);
            }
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
