package com.bld.erp.shared.application;

import java.util.List;

/** Read the original order through immutable source line links. Never trust editable line text. */
public final class CustomerPo {
    private CustomerPo() {}

    // The caller binds the current line as l.
    public static final String NOTICE = "(SELECT po.customer_po_no FROM sales_order_line po WHERE po.id=l.source_order_line_id AND po.order_id=l.source_order_id)";
    public static final String OUT = """
        (SELECT po.customer_po_no FROM delivery_notice_line dnpo
         JOIN sales_order_line po ON po.id=dnpo.source_order_line_id AND po.order_id=dnpo.source_order_id
         WHERE dnpo.id=l.source_notice_line_id AND dnpo.bill_id=l.source_notice_id
           AND EXISTS (SELECT 1 FROM sales_out h WHERE h.id=l.bill_id AND h.red_source_bill_id IS NULL))
        """;
    public static final String RETURN = """
        (SELECT po.customer_po_no FROM sales_out_line ship
         JOIN delivery_notice_line dnpo ON dnpo.id=ship.source_notice_line_id AND dnpo.bill_id=ship.source_notice_id
         JOIN sales_order_line po ON po.id=dnpo.source_order_line_id AND po.order_id=dnpo.source_order_id
         WHERE ship.id=l.source_out_line_id
           AND EXISTS (SELECT 1 FROM sales_out h WHERE h.id=ship.bill_id AND h.red_source_bill_id IS NULL))
        """;

    public static String line(String table) {
        return switch (table) {
            case "sales_order" -> "l.customer_po_no";
            case "delivery_notice" -> NOTICE;
            case "sales_out" -> OUT;
            case "sales_return" -> RETURN;
            default -> null;
        };
    }

    public static String projection(String table) {
        return line(table) == null ? "" : line(table) + " AS \"customerPoNo\", ";
    }

    // Match whole line values, never a substring across the summary delimiter.
    public static String headerMatch(String table, String operator, String value, List<Object> args) {
        String expression = line(table);
        if (expression == null) throw new IllegalArgumentException(table);
        String link = table.equals("sales_order") ? "l.order_id=so.id" : "l.bill_id=source.id::uuid";
        boolean negative = List.of("为空", "不等于", "不包含").contains(operator);
        String condition = switch (operator) {
            case "为空", "不为空" -> expression + " <> ''";
            case "等于", "不等于" -> { args.add(value); yield expression + " = ?"; }
            case "以……开始" -> { args.add(value); yield "starts_with(lower(" + expression + "), lower(?))"; }
            case "以……结束" -> {
                args.add(value);
                args.add(value);
                yield "right(lower(" + expression + "), length(?)) = lower(?)";
            }
            default -> { args.add(value); yield "strpos(lower(" + expression + "), lower(?)) > 0"; }
        };
        return (negative ? "NOT " : "") + "EXISTS (SELECT 1 FROM " + table + "_line l WHERE " + link + " AND " + condition + ")";
    }

    public static String summary(String table, String header) {
        if (line(table) == null) throw new IllegalArgumentException(table);
        var fk = table.equals("sales_order") ? "order_id" : "bill_id";
        return """
            (SELECT COALESCE(string_agg(ref, '、' ORDER BY first_line), '')
             FROM (SELECT ref, min(line_no) AS first_line
                   FROM (SELECT l.line_no, %s AS ref FROM %s_line l WHERE l.%s=%s.id) refs
                   WHERE NULLIF(btrim(ref), '') IS NOT NULL GROUP BY ref) distinct_refs)
            """.formatted(line(table), table, fk, header);
    }
}
