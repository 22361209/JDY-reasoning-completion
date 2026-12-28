package com.bld.erp.reports.application;

import com.bld.erp.shared.application.AccountTimeZone;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.text.DecimalFormat;
import java.text.DecimalFormatSymbols;
import java.time.Instant;
import java.util.*;
import java.util.stream.Collectors;
import static com.bld.erp.reports.application.PrintRegistry.*;

/** Paper presentation only. CSV, templates and posting calculations retain their raw decimal values. */
final class CommercialPrint {
    private CommercialPrint() {}
    static final Set<String> SALES = Set.of("sales-order","delivery-notice","sales-out","sales-return");
    static boolean landscape(String type) { return SALES.contains(type) || type.equals("purchase-order"); }
    static String status(Object value) {
        return switch (Objects.toString(value,"")) {
            case "DRAFT" -> "草稿";
            case "AUDITED","APPROVED" -> "已审核";
            case "CLOSED" -> "已关闭";
            case "VOID","CANCELLED" -> "已作废";
            case "IN_TRANSIT","DISPATCHED_IN_TRANSIT" -> "在途";
            case "RECEIVED" -> "已签收";
            case "RECEIVED_WITH_VARIANCE" -> "差异签收";
            case "REVERSED" -> "已反审核";
            default -> "状态待核";
        };
    }

    static List<Column> columns(String type, DisplayMode mode, boolean priced, boolean sameRoute) {
        var columns = new ArrayList<>(List.of(new Column("lineNo","序号",true)));
        boolean sales = SALES.contains(type);
        boolean trade = landscape(type);
        boolean task = type.equals("production-task");
        if (sales) columns.add(new Column("customerPoNo","客户订单号"));
        if (!trade) columns.add(new Column("productCode","物料编码"));
        else {
            if (mode != DisplayMode.PARTNER) columns.add(new Column("ownCode","物料编码"));
            if (mode != DisplayMode.OWN) columns.add(new Column("partnerCode",sales?"客户料号":"供应商料号"));
        }
        columns.add(!trade ? new Column("productName","物料名称") : mode == DisplayMode.PARTNER
            ? new Column("partnerName",sales?"客户品名":"供应商品名") : new Column("ownName","物料名称"));
        columns.add(new Column("spec","规格型号"));
        if (task || !trade && !sameRoute) columns.add(new Column("warehouse",task?"仓库":"调出仓 / 调入仓"));
        columns.add(new Column("qty",task?"计划量":"数量",true));
        if (task) columns.add(new Column("completedQty","完工量",true));
        else if (priced && (trade || sameRoute)) columns.add(new Column("unitPrice","单价",true));
        columns.add(new Column("unit","单位"));
        if (priced && !task) columns.add(new Column("amount","金额",true));
        columns.add(new Column("lineRemark","备注"));
        return columns;
    }

    static boolean compact(String type) {
        return landscape(type) || type.equals("stock-transfer") || type.equals("production-task");
    }

    static boolean priced(DocumentPayload data) {
        return data.lines().stream().anyMatch(r -> !"UNPRICED".equals(r.get("priceSource")));
    }

    static boolean sameWarehouse(DocumentPayload data) {
        return data.lines().stream().map(r -> r.get("warehouse")).distinct().count()==1;
    }

    static Map<String,Object> previewFields(String type,DocumentPayload data) {
        var fields=new LinkedHashMap<>(data.header());
        if (!compact(type)) return fields;
        fields.put("totalQty",total(data,"qty"));
        if (type.equals("production-task")) fields.put("totalCompleted",total(data,"completedQty"));
        if (type.equals("stock-transfer")) {
            fields.put("fromWarehouse",distinct(data,"fromWarehouse"));
            fields.put("toWarehouse",distinct(data,"toWarehouse"));
            fields.put("vehicle",Objects.toString(fields.get("vehicle"),"____________"));
        }
        if (landscape(type)) {
            fields.put("warehouse",sameWarehouse(data)?distinct(data,"warehouse"):"分仓");
            fields.put("taxBasis",distinct(data,"taxIncluded"));
            fields.put("taxRates",rates(data));
            fields.put("netTotal",total(data,"amount"));
            fields.put("taxTotal",total(data,"taxAmount"));
            var gross=total(data,"priceTaxTotal");
            fields.put("grossTotal",gross);
            if (gross!=null && "CNY".equals(fields.get("currency"))) fields.put("amountUpper",uppercase(gross));
        }
        return fields;
    }

    private static String rates(DocumentPayload data) {
        var rates=distinct(data,"taxRate");
        return rates.isEmpty() ? "" : rates.replace("、","%、")+"%";
    }

    private static String number(String raw, boolean money) {
        try {
            var value = new BigDecimal(raw);
            var format = new DecimalFormat(money ? "#,##0.00" : "#,##0", DecimalFormatSymbols.getInstance(Locale.ROOT));
            if (!money) format.setMaximumFractionDigits(Math.max(0,value.scale()));
            format.setRoundingMode(RoundingMode.HALF_UP);
            return format.format(value);
        } catch (NumberFormatException invalid) { return raw; }
    }

    static String uppercase(BigDecimal amount) {
        var fen = amount.abs().setScale(2,RoundingMode.HALF_UP).toPlainString();
        var digits = "零壹贰叁肆伍陆柒捌玖";
        var whole = fen.substring(0,fen.length()-3);
        var out = new StringBuilder(amount.signum()<0 ? "负" : "");
        boolean zero = false;
        for (int i=0; i<whole.length(); i++) {
            int place = whole.length()-1-i, digit = whole.charAt(i)-'0';
            if (digit==0) zero=true;
            else {
                if (zero) out.append('零');
                zero=false;
                out.append(digits.charAt(digit));
                if (place%4!=0) out.append(" 拾佰仟".charAt(place%4));
            }
            if (place>0 && place%4==0 && !whole.substring(Math.max(0,i-3),i+1).matches("0+"))
                out.append(" 万亿兆京垓秭穰".charAt(place/4));
        }
        if (whole.equals("0")) out.append('零');
        out.append('元');
        int j=fen.charAt(fen.length()-2)-'0', f=fen.charAt(fen.length()-1)-'0';
        if (j>0) out.append(digits.charAt(j)).append('角');
        else if (f>0 && !whole.equals("0")) out.append('零');
        if (f>0) out.append(digits.charAt(f)).append('分');
        else if (j==0) out.append('整');
        return out.toString();
    }

    private static String text(Map<String,Object> row,String key) { return Objects.toString(row.get(key),""); }
    private static String distinct(DocumentPayload data,String key) {
        return data.lines().stream().map(r -> text(r,key)).filter(v -> !v.isBlank()).distinct().collect(Collectors.joining("、"));
    }
    static BigDecimal total(DocumentPayload data,String key) {
        BigDecimal sum=BigDecimal.ZERO;
        for (var row:data.lines()) {
            try { sum=sum.add(new BigDecimal(text(row,key))); }
            catch (NumberFormatException missing) { return null; }
        }
        return sum;
    }
    private static String sum(DocumentPayload data,String key,boolean money) {
        var value=total(data,key);
        return value==null?"历史未留存":number(value.toPlainString(),money);
    }
    private static String e(String s) { return PrintRegistry.escapeHtml(s); }
    private static void meta(StringBuilder out,String label,String value) {
        if (!value.isBlank()) out.append("<span>").append(label).append("：").append(e(value)).append("</span>");
    }
    static String value(Column column,Map<String,Object> row) {
        String raw=column.value(row);
        return column.numeric() ? number(raw,Set.of("taxAmount","amount","priceTaxTotal","baseAmount").contains(column.key())) : raw;
    }

    static List<Column> paperColumns(String type,DocumentPayload data) {
        return compact(type) ? columns(type,data.mode(),priced(data),sameWarehouse(data)) : data.columns();
    }

    static String totals(String type,DocumentPayload data) {
        var out=new StringBuilder(type.equals("production-task")?"计划量合计：":"数量合计：").append(sum(data,"qty",false));
        if (type.equals("production-task")) out.append("　完工量合计：").append(sum(data,"completedQty",false));
        if (type.equals("stock-transfer")) out.append("　金额合计：").append(sum(data,"amount",true));
        if (data.mode()!=null && priced(data)) {
            out.append("　未税金额：").append(sum(data,"amount",true)).append("　税额：").append(sum(data,"taxAmount",true))
                .append("　含税合计：").append(sum(data,"priceTaxTotal",true));
            if (!"CNY".equals(data.header().get("currency"))) out.append("　本位币含税合计：").append(number(data.summary("baseAmount"),true));
            else if (total(data,"priceTaxTotal")!=null) out.append("\n价税合计（人民币大写）：").append(uppercase(total(data,"priceTaxTotal")));
        }
        return out.toString();
    }

    private static String cell(Column column,Map<String,Object> row) {
        String css=switch(column.key()) {
            case "lineRemark" -> "remark";
            case "productCode","ownCode","partnerCode","customerPoNo" -> "code";
            default -> column.numeric()?"num":"";
        };
        return (css.isEmpty()?"<td>":"<td class=\""+css+"\">")+e(value(column,row))+"</td>";
    }

    static String render(String type,String title,DocumentPayload data,PrintTemplate t,PageSpec page) {
        var h=data.header();
        boolean task=type.equals("production-task"), transfer=type.equals("stock-transfer");
        boolean trade=data.mode()!=null;
        boolean priced=priced(data);
        boolean same=sameWarehouse(data);
        var cols=paperColumns(type,data);
        var out=new StringBuilder("<!doctype html><html lang=\"zh-CN\"><meta charset=\"utf-8\"><title>")
            .append(e(title)).append("</title><style>@page{size:")
            .append(landscape(type) && "A4".equals(t.paperSize()) ? "297mm 210mm" : page.cssSize())
            .append(";margin:").append(page.cssMargin()).append("}").append("""
            body{margin:0;padding:10mm;color:#111827;font:10pt/1.55 sans-serif}
            @media print { body { margin: 0; padding: 0; } }
            article+article{break-before:page;margin-top:8mm}
            header,footer,.sign-footer,.meta{display:flex;justify-content:space-between;align-items:center;gap:2mm 5mm;flex-wrap:wrap}
            header,footer{color:#334155;font-size:9pt}header{border-bottom:1pt solid #334155;padding-bottom:2mm}
            header strong{font-size:12pt;color:#111827}h1{text-align:center;letter-spacing:3pt;font-size:17pt;margin:4mm 0}
            .meta{margin-bottom:3mm;justify-content:flex-start}.meta span{max-width:100%;overflow-wrap:break-word}
            .id,.num,th{white-space:nowrap}.num{text-align:right;font-variant-numeric:tabular-nums;word-break:keep-all}
            table{border-collapse:collapse;width:100%;font-size:9pt}
            th,td{padding:1.8mm 1.1mm;border:.65pt solid #64748b;text-align:left}
            th,tfoot{background:#f1f5f9;font-weight:600}thead { display: table-header-group; }
            tr, tfoot, .sign-footer { break-inside: avoid; }
            tfoot{display:table-row-group}tfoot td{padding:2.5mm}
            .code{word-break:keep-all;overflow-wrap:break-word;max-width:42mm}
            .remark{min-width:140px;overflow-wrap:break-word;max-width:54mm}
            .sign-footer{margin:7mm 0;line-height:9mm}.seal{padding:1mm 5mm;border:1px dashed #64748b}
            footer{border-top:1px solid #64748b;padding-top:2mm}
            </style><body>
            """);
        String time=AccountTimeZone.formatDateTime(Instant.now());
        for (int i=1;i<=t.copyCount();i++) {
            out.append("<article><header><strong>").append(e(t.companyName())).append("</strong>")
                .append(e(t.headerNote())).append("<span>第").append(i).append("联 / 共").append(t.copyCount())
                .append("联</span></header><h1>").append(e(title)).append("</h1><div class=\"meta\"><b class=\"id\">单据编号：")
                .append(e(text(h,"billNo"))).append("</b><b class=\"id\">业务日期：").append(e(text(h,"billDate"))).append("</b>");
            meta(out,"状态",status(h.get("status")));
            if (transfer) {
                if (same) out.append("<b>调出仓：").append(e(distinct(data,"fromWarehouse"))).append("　调入仓：").append(e(distinct(data,"toWarehouse"))).append("</b>");
                meta(out,"承运车辆",Objects.toString(h.get("vehicle"),"____________"));
            } else meta(out,trade?(type.startsWith("purchase-")?"供应商":"客户"):task?"生产车间":"往来单位",counterparty(data));
            for (var c:data.extras()) meta(out,c.title(),c.value(h));
            if (data.mode()!=DisplayMode.PARTNER) meta(out,"来源原单",text(h,"redSourceBillNo"));
            if (trade && (priced || !landscape(type))) {
                meta(out,"币种",text(h,"currency"));
                meta(out,"含税录入",distinct(data,"taxIncluded"));
                meta(out,"税率",rates(data));
                meta(out,"汇率",data.summary("exchangeRate"));
                if (!landscape(type)) meta(out,"本位币含税合计",data.summary("baseAmount"));
            }
            if (trade && same) meta(out,"仓库",distinct(data,"warehouse"));
            out.append("</div><table><thead><tr>");
            for (var c:cols) out.append("<th>").append(c.title()).append("</th>");
            out.append("</tr></thead><tbody>");
            for (var row:data.lines()) {
                out.append("<tr>");
                for (var c:cols) out.append(cell(c,row));
                out.append("</tr>");
            }
            out.append("</tbody><tfoot><tr><td colspan=\"").append(cols.size()).append("\">")
                .append(e(totals(type,data)).replace("\n","<br>"));
            out.append("</td></tr></tfoot></table><section class=\"sign-footer\">");
            if (t.showSignature()) {
                meta(out,task?"生管制单":"制单",text(h,"createdByName").isBlank()?"________":text(h,"createdByName"));
                meta(out,"审核",text(h,"auditorName").isBlank()?"________":text(h,"auditorName"));
                out.append(task?"<span>车间领班：________</span><span>质检：________</span>":transfer?
                    "<span>发货仓管：______</span><span>承运司机：______</span><span>收货签收：______</span>":
                    "<span>财务：________</span><span>仓管：________</span>");
            }
            if (t.showSeal() && !transfer && !task) out.append("<span class=\"seal\">公司章</span>");
            out.append("</section><footer><span>").append(e(t.footerNote())).append("</span><span>打印时间：").append(time).append("</span></footer></article>");
        }
        return out.append("</body></html>").toString();
    }
}
