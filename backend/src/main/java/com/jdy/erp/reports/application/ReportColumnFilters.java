package com.jdy.erp.reports.application;

import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

/** Only validated report aliases enter SQL. All values remain bind parameters. */
public final class ReportColumnFilters {
    private static final ObjectMapper JSON = new ObjectMapper()
        .enable(JsonParser.Feature.STRICT_DUPLICATE_DETECTION)
        .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS);
    private static final Set<String> OPS = Set.of("包含", "不包含", "等于", "不等于", "以……开始", "以……结束", "为空", "不为空");
    public record Condition(String operator, String value) {}
    private final Map<String, Condition> conditions = new TreeMap<>();

    public static ReportColumnFilters parse(String raw, Collection<String> allowed) {
        var result = new ReportColumnFilters();
        if (raw == null) return result;
        try {
            var root = JSON.readTree(raw);
            if (!root.isObject() || allowed.isEmpty()) throw invalid();
            for (var field : root.properties()) {
                var key = field.getKey();
                var node = field.getValue();
                if (!allowed.contains(key) || !node.isObject() || node.size() != 2
                    || !node.path("operator").isTextual() || !node.path("value").isTextual()) throw invalid();
                var op = node.get("operator").asText();
                var value = node.get("value").asText().strip();
                if (!OPS.contains(op) || value.length() > 200 || value.indexOf(0) >= 0
                    || (value.isEmpty() && !op.endsWith("为空"))) throw invalid();
                result.conditions.put(key, new Condition(op, value));
            }
            return result;
        } catch (java.io.IOException ex) {
            throw invalid();
        }
    }

    private static ResponseStatusException invalid() {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST, "报表列筛选格式、字段或操作不合法");
    }

    public String json() {
        try {
            return JSON.writeValueAsString(conditions);
        } catch (java.io.IOException ex) {
            throw new IllegalStateException(ex);
        }
    }

    public void append(List<String> predicates, List<Object> args) {
        conditions.forEach((key, filter) -> {
            var col = "report_row.\"" + key + "\"";
            var display = switch (key) {
                case "qty", "orderQty", "noticeQty", "directOutQty", "executedQty", "shippedQty",
                     "returnedQty", "netDeliveredQty", "unexecutedQty", "executedUnshippedQty", "amount",
                     "taxAmount", "priceTaxTotal", "unitPrice", "inboundQty", "outboundQty", "qtyOnHandAfter",
                     "inQty", "returnQty", "remainingQty", "pendingReviewQty", "orderAmount", "inAmount",
                     "returnAmount", "netPurchaseAmount", "onHand", "available", "safetyQty", "maxQty",
                     "diffQty", "netWeight", "grossWeight" -> "trim_scale(" + col + "::numeric)";
                case "documentType" -> "CASE " + col + " WHEN 'SALES_OUT' THEN '销售出库' WHEN 'SALES_RETURN' THEN '销售退货' ELSE " + col + " END";
                case "dimension" -> "CASE " + col + " WHEN 'CUSTOMER' THEN '客户' WHEN 'PRODUCT_UNIT' THEN '商品 + 单位' ELSE " + col + " END";
                case "executionStatus" -> "CASE " + col + " WHEN 'NOT_EXECUTED' THEN '未执行' WHEN 'PARTIALLY_EXECUTED' THEN '部分执行'"
                    + " WHEN 'EXECUTED' THEN '已执行' WHEN 'INCONSISTENT' THEN '数据不一致' ELSE " + col + " END";
                case "shipmentStatus" -> "CASE " + col + " WHEN 'NOT_SHIPPED' THEN '未出库' WHEN 'PARTIALLY_SHIPPED' THEN '部分出库'"
                    + " WHEN 'FULLY_SHIPPED' THEN '已出库' WHEN 'INCONSISTENT' THEN '数据不一致' ELSE " + col + " END";
                case "consistencyStatus" -> "CASE " + col + " WHEN 'CONSISTENT' THEN '一致' WHEN 'INCONSISTENT' THEN '数据不一致' ELSE " + col + " END";
                case "postingAction" -> "CASE " + col + " WHEN 'AUDIT' THEN '审核过账' WHEN 'REVERSE' THEN '反审核'"
                    + " WHEN 'RED_AUDIT' THEN '红字审核' WHEN 'RED_REVERSE' THEN '红字反审核'"
                    + " WHEN 'RESERVE' THEN '预留' WHEN 'RELEASE' THEN '释放' ELSE " + col + " END";
                case "traceQuality" -> "CASE " + col + " WHEN 'EXACT' THEN '精确到行' WHEN 'CONTROLLED' THEN '受控来源'"
                    + " WHEN 'HEADER_ONLY' THEN '仅源单头' WHEN 'LEGACY' THEN '历史流水' ELSE " + col + " END";
                default -> col;
            };
            var text = "lower(regexp_replace(coalesce((" + display + ")::text,''), '^[[:space:]]+|[[:space:]]+$', '', 'g'))";
            var value = "lower(?::text)";
            if (!filter.operator().endsWith("为空")) {
                args.add(filter.value());
                if (key.equals("qtyOnHandAfter")) text = "CASE WHEN " + col + " IS NULL THEN '历史结存不可精确还原' ELSE " + text + " END";
            }
            predicates.add(switch (filter.operator()) {
                case "为空" -> text + " = ''";
                case "不为空" -> text + " <> ''";
                case "等于" -> text + " = " + value;
                case "不等于" -> text + " <> " + value;
                case "以……开始" -> "starts_with(" + text + "," + value + ")";
                case "以……结束" -> "starts_with(reverse(" + text + "),reverse(" + value + "))";
                case "包含" -> "strpos(" + text + "," + value + ") > 0";
                case "不包含" -> "strpos(" + text + "," + value + ") = 0";
                default -> throw invalid();
            });
        });
    }
}
