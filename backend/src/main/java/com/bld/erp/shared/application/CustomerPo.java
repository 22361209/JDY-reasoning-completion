package com.bld.erp.shared.application;

import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.stream.Collectors;

/** Read the original order through immutable source line links. Never trust editable line text. */
public final class CustomerPo {
    private CustomerPo() {}

    // The caller binds the current line as l.
    public static final String NOTICE = "(SELECT po.customer_po_no FROM sales_order po WHERE po.id=l.source_order_id)";
    public static final String OUT = """
        (SELECT po.customer_po_no FROM delivery_notice_line dnpo
         JOIN sales_order po ON po.id=dnpo.source_order_id WHERE dnpo.id=l.source_notice_line_id)
        """;
    public static final String RETURN = """
        (SELECT po.customer_po_no FROM sales_out_line ship
         JOIN delivery_notice_line dnpo ON dnpo.id=ship.source_notice_line_id
         JOIN sales_order po ON po.id=dnpo.source_order_id WHERE ship.id=l.source_out_line_id)
        """;

    public static String line(String table) {
        return switch (table) {
            case "sales_order" -> "b.customer_po_no";
            case "delivery_notice" -> NOTICE;
            case "sales_out" -> OUT;
            case "sales_return" -> RETURN;
            default -> null;
        };
    }

    public static String projection(String table) {
        return line(table) == null ? "" : line(table) + " AS \"customerPoNo\", ";
    }

    public static String summary(String table, String header) {
        if (line(table) == null) throw new IllegalArgumentException(table);
        return "(SELECT string_agg(DISTINCT ref, '、' ORDER BY ref) FROM (SELECT " + line(table)
            + " AS ref FROM " + table + "_line l WHERE l.bill_id=" + header + ".id) refs)";
    }

    public static String summary(List<Map<String,Object>> lines) {
        return lines.stream().map(row -> row.get("customerPoNo")).filter(Objects::nonNull)
            .map(Object::toString).distinct().sorted().collect(Collectors.joining("、"));
    }
}
