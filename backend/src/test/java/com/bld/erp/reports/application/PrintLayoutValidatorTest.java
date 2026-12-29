package com.bld.erp.reports.application;

import com.bld.erp.reports.application.PrintRegistry.PrintDocumentMeta;
import com.bld.erp.reports.application.PrintRegistry.PrintFieldDef;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.util.List;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class PrintLayoutValidatorTest {
    private static final PrintDocumentMeta META = new PrintDocumentMeta(
        "material-issue", "生产领料单", "生产", "production.document", List.of("AUDITED"),
        List.of(PrintRegistry.DisplayMode.OWN), true, false, List.of(),
        List.of(field("lineNo"), field("productName"), field("productCode"), field("qty"),
            field("unitPrice"), field("amount")), List.of(), true, true);

    private static PrintFieldDef field(String key) {
        return new PrintFieldDef(key, key, "line", "text", null, "", true, "");
    }

    private static ObjectNode layout(int version) {
        var root = PrintLayoutValidator.parse("""
            {"schemaVersion":1,"documentType":"material-issue","codeMode":"OWN",
             "page":{"size":"A4","orientation":"PORTRAIT","copies":1,"marginMm":[10,10,10,10]},
             "header":{"companyName":"","titleOverride":"","headerNote":"","showPrintTime":true,"fields":[]},
             "table":{"repeatHead":true,"columns":[]},
             "summary":{"visible":false,"showInWords":false,"fields":[]},
             "signatures":{"visible":false,"showSeal":false,"slots":[]},
             "footer":{"footerNote":"","showPageNumber":true}}
            """);
        if (version == 1) return root;
        root.put("schemaVersion",2);
        var page = (ObjectNode)root.get("page");
        page.remove("marginMm");
        page.put("widthMm",210).put("heightMm",297).put("preset","LASER").put("copyMode","PLAIN_MULTI")
            .putArray("copyLabels").add("第一联");
        page.putObject("margins").put("topMm",10).put("bottomMm",10).put("leftMm",10).put("rightMm",10);
        page.putObject("offset").put("xMm",0).put("yMm",0);
        page.putObject("qrCode").put("enabled",false).put("placement","TOP_RIGHT");
        var styles = root.putObject("styles");
        for (var key : List.of("company","title","header","tableHead","tableBody","summary","footer","signature"))
            styles.putObject(key).put("fontId","SANS").put("sizePt",10).put("color","#000000").put("bold",false).put("align","left");
        ((ObjectNode)root.get("header")).put("columns",2);
        ((ObjectNode)root.get("table")).put("headMinHeightMm",6).put("rowMinHeightMm",6)
            .put("fixedRowsPerPage",0).put("overflowMode","WRAP");
        root.putObject("summary").put("showTotalQty",true).put("showPageSubtotal",false)
            .put("showAmountUpper",false).put("showTotalAmount",false);
        root.putObject("footer").put("leftText","").put("showPageNumber",true).put("showCopyLabel",true);
        root.remove("signatures");
        root.putObject("signature").put("placement","PAGE_BOTTOM").put("columns",2).put("gapMm",4)
            .put("visible",false).put("showSeal",false).putArray("slots");
        return root;
    }

    private static ObjectNode add(ObjectNode layout, String key, boolean visible, int width) {
        return ((ArrayNode)layout.at("/table/columns")).addObject().put("key",key).put("label","定制-"+key)
            .put("align","center").put("visible",visible)
            .put(layout.path("schemaVersion").asInt()==1 ? "widthPct" : "widthMm",width);
    }

    private static void trim(ObjectNode layout, int minimum) {
        var columns = (ArrayNode)layout.at("/table/columns");
        var unitPrice = columns.get(0).deepCopy();
        var amount = columns.get(1).deepCopy();
        PrintLayoutValidator.trimProductionBindings(META,layout);
        PrintLayoutValidator.validate(META,layout);
        columns = (ArrayNode)layout.at("/table/columns");
        assertThat(columns.get(0)).isEqualTo(unitPrice);
        assertThat(columns.get(1)).isEqualTo(amount);
        assertThat(columns.toString()).doesNotContain("current");
        assertThat(columns.valueStream().filter(c -> c.path("visible").asBoolean()).count()).isEqualTo(minimum);
        var once = layout.deepCopy();
        PrintLayoutValidator.trimProductionBindings(META,layout);
        assertThat(layout).isEqualTo(once);
    }

    @Test void v1WithNoSurvivorsKeepsHiddenPricesAndCustomColumns() {
        var layout = layout(1);
        add(layout,"unitPrice",false,11);
        add(layout,"amount",false,14);
        var hidden = add(layout,"productName",false,17).deepCopy();
        add(layout,"currentProductName",true,40);
        add(layout,"currentWarehouseName",true,60);
        trim(layout,2);
        assertThat(layout.at("/table/columns/2")).isEqualTo(hidden);
    }

    @Test void v1WithOneSurvivorKeepsColumnAndBalancesWidths() {
        var layout = layout(1);
        add(layout,"unitPrice",false,11);
        add(layout,"amount",false,14);
        add(layout,"qty",true,7);
        add(layout,"currentProductName",true,43);
        add(layout,"currentWarehouseName",true,50);
        trim(layout,2);
        var qty = layout.at("/table/columns/2");
        assertThat(qty.path("label").asText()).isEqualTo("定制-qty");
        assertThat(qty.path("align").asText()).isEqualTo("center");
        assertThat(qty.path("visible").asBoolean()).isTrue();
        assertThat(qty.path("widthPct").asInt()).isEqualTo(20);
    }

    @Test void v1ReusesOnlyTwoNonPriceBindingsWhenEveryColumnIsConfigured() {
        var layout = layout(1);
        add(layout,"unitPrice",false,11);
        add(layout,"amount",false,14);
        for (var key : List.of("lineNo","productName","productCode","qty")) add(layout,key,false,12);
        add(layout,"currentProductName",true,50);
        add(layout,"currentWarehouseName",true,50);
        trim(layout,2);
        assertThat(layout.at("/table/columns").size()).isEqualTo(6);
        assertThat(layout.at("/table/columns/3/label").asText()).isEqualTo("定制-productName");
        assertThat(layout.at("/table/columns/3/align").asText()).isEqualTo("center");
    }

    @Test void v2ReusesOneConfiguredColumnWithinThePrintableWidth() {
        for (int width : List.of(0, 90, 250)) {
            var layout = layout(2);
            add(layout,"unitPrice",false,11);
            add(layout,"amount",false,14);
            for (var key : List.of("lineNo","productName","productCode","qty")) add(layout,key,false,width);
            add(layout,"currentWarehouseName",true,20);
            trim(layout,1);
            assertThat(layout.at("/table/columns").size()).isEqualTo(6);
            assertThat(layout.at("/table/columns/3/widthMm").asInt()).isEqualTo(width == 90 ? 90 : 30);
            assertThat(layout.at("/table/columns/3/label").asText()).isEqualTo("定制-productName");
        }
    }

    @Test void v2KeepsHiddenColumnsAvailableForSelection() {
        var layout = layout(2);
        add(layout,"unitPrice",false,11);
        add(layout,"amount",false,14);
        var qty = add(layout,"qty",false,17);
        add(layout,"currentProductName",true,30);
        trim(layout,1);
        assertThat(layout.at("/table/columns/2")).isSameAs(qty);
        assertThat(qty.path("visible").asBoolean()).isFalse();
        assertThat(qty.path("widthMm").asInt()).isEqualTo(17);
        qty.put("visible",true);
        PrintLayoutValidator.validate(META,layout);
    }
}
