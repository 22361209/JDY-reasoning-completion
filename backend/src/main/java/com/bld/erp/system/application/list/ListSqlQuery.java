package com.bld.erp.system.application.list;
import com.bld.erp.masterdata.application.FitmentReads;
import com.bld.erp.shared.application.CustomerPo;

import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import com.bld.erp.system.tenant.*;

/** Parameterized paging around the existing business projection; no business rows cached. */
public final class ListSqlQuery {
    private ListSqlQuery() { }

    public record Source(String sql, List<Object> params, boolean lifecycle) {
        public Source {
            params = Collections.unmodifiableList(new ArrayList<>(params));
        }
        public Source withLifecycle(boolean enabled) { return new Source(sql, params, enabled); }
        String stableSql() {
            // Every supplied projection has a fixed ORDER BY and either its UUID
            // row identity or (stock-count headers) a unique bill number.
            return sql.stripTrailing() + (sql.matches("(?s).*\\bAS id\\b.*") ? ", id" : ", \"billNo\"");
        }
    }

    public static ListQueryResult query(org.springframework.jdbc.core.JdbcOperations jdbc, Source source, ListQueryRequest request,
                                        ListQueryContract contract, ListQuerySupport support) {
        return query(jdbc, source, request, contract, support, false);
    }

    static ListQueryResult query(org.springframework.jdbc.core.JdbcOperations jdbc, Source source, ListQueryRequest request,
                                 ListQueryContract contract, ListQuerySupport support, boolean allowed) {
        var columns = ListExportColumnProvider.reportColumns(request.listKey());
        if (!columns.isEmpty()) return ReportListSql.query(jdbc, source, request, contract, support, columns);
        var args = new ArrayList<Object>(source.params());
        var clauses = new ArrayList<String>();
        boolean products = allowed && "product-master-list".equals(request.listKey());
        String poTable = "header".equals(request.normalizedView()) ? switch (request.listKey()) {
            case "sales-out-list", "sales-out-form-list" -> "sales_out";
            case "sales-return-form-list" -> "sales_return";
            case "delivery-notice-form-list" -> "delivery_notice";
            default -> null;
        } : null;
        for (var token : support.searchTokens(request)) {
            if (contract.keywordFields().isEmpty()) {
                clauses.add("EXISTS (SELECT 1 FROM jsonb_each_text(normalized.row) value WHERE strpos(lower(value.value), lower(?)) > 0)");
                args.add(token);
            } else {
                var fields = new ArrayList<String>();
                for (var field : contract.keywordFields()) {
                    if (poTable != null && field.equals("customerPoNo")) {
                        fields.add(CustomerPo.headerMatch(poTable, "包含", token, args));
                        continue;
                    }
                    fields.add("strpos(lower(" + field(args, field) + "), lower(?)) > 0"); args.add(token);
                }
                clauses.add("(" + String.join(" OR ", fields) + ")");
            }
            if (products) {
                var original = clauses.removeLast();
                clauses.add("(" + original + " OR " + FitmentReads.VEHICLE + " OR " + FitmentReads.OE + ")");
                args.addAll(java.util.Collections.nCopies(4,token));
            }
        }
        if (products && request.terms().isEmpty() && clauses.size()>1) {
            var words = String.join(" AND ",clauses);
            clauses.clear();
            clauses.add("((" + words + ") OR " + FitmentReads.OE + ")");
            args.add(request.keyword());
        }
        if (support.hasText(contract.dateField())) {
            if (support.hasText(request.dateFrom())) {
                clauses.add("left(" + field(args, contract.dateField()) + ", 10) COLLATE \"C\" >= ?"); args.add(request.dateFrom());
            }
            if (support.hasText(request.dateTo())) {
                clauses.add("left(" + field(args, contract.dateField()) + ", 10) COLLATE \"C\" <= ?"); args.add(request.dateTo());
            }
        }
        for (var entry : support.columnFilters(request).entrySet()) {
            // Keep the category predicate in the filtered CTE, before total, paging and export.
            if (("product-master-list".equals(request.listKey()) || "product-master-selector".equals(request.listKey())) && "bomParent".equals(entry.getKey())) {
                clauses.add("(source.\"isProduce\"='是' OR source.\"isSubcontract\"='是')");
                continue;
            }
            boolean names = List.of("product-name-list", "product-name-selector").contains(request.listKey());
            boolean tree = "categoryTreeId".equals(entry.getKey());
            if ((tree && (names || "product-master-list".equals(request.listKey()) || "product-master-selector".equals(request.listKey())))
                || (names && "categoryId".equals(entry.getKey()))) {
                String descendants = tree ? """
                    UNION ALL SELECT child.id,child.code FROM md_product_category child
                    JOIN branch parent ON child.parent_code=parent.code
                    WHERE child.enabled AND child.audit_status='AUDITED'
                    """ : "";
                String cycle = tree ? " CYCLE id SET is_cycle USING path" : "";
                String valid = tree ? " WHERE NOT is_cycle" : "";
                String matches = names ? """
                    source."isUniversal" OR EXISTS (SELECT 1 FROM md_product_name_category link
                        WHERE link.name_id=source.id::uuid AND link.category_id IN (SELECT id FROM branch%s))
                    """ : """
                    source."categoryId" IN (SELECT id::text FROM branch%s)
                    """;
                clauses.add("""
                    (WITH RECURSIVE branch(id,code) AS (
                        SELECT id,code FROM md_product_category WHERE id::text=? AND enabled AND audit_status='AUDITED'
                        %s
                    )%s SELECT EXISTS (SELECT 1 FROM branch%s) AND (%s))
                    """.formatted(descendants,cycle,valid,matches.formatted(valid)));
                args.add(entry.getValue().getOrDefault("value",""));
                continue;
            }
            if (poTable != null && entry.getKey().equals("customerPoNo")) {
                var filter = entry.getValue();
                clauses.add(CustomerPo.headerMatch(poTable, filter.getOrDefault("operator","包含"), filter.getOrDefault("value",""), args));
                continue;
            }
            var expression = field(args, entry.getKey());
            var filter = entry.getValue();
            var value = filter.getOrDefault("value", "");
            switch (filter.getOrDefault("operator", "包含")) {
                case "等于" -> { clauses.add(expression + " = ?"); args.add(value); }
                case "不等于" -> { clauses.add(expression + " <> ?"); args.add(value); }
                case "不包含" -> { clauses.add("strpos(" + expression + ", ?) = 0"); args.add(value); }
                case "以……开始" -> { clauses.add("starts_with(" + expression + ", ?)"); args.add(value); }
                case "以……结束" -> { clauses.add("right(" + expression + ", length(?)) = ?"); args.add(value); args.add(value); }
                case "为空", "不为空" -> {
                    clauses.add("btrim(" + expression + ", ?) " + ("为空".equals(filter.get("operator")) ? "=" : "<>") + " ''");
                    args.add(JAVA_WHITESPACE);
                }
                default -> { clauses.add("strpos(" + expression + ", ?) > 0"); args.add(value); }
            }
        }
        var order = "\"__bld_order\"";
        // Override both legacy saved sorts and the generic selector order before pagination.
        if ("product-category-list".equals(request.listKey()) || "product-category-selector".equals(request.listKey())) {
            order = "(\"__bld_row\" ->> 'code')::numeric, \"__bld_row\" ->> 'code'";
        } else if (support.hasText(request.sortField())) {
            // Java's previous Comparator<String> compares UTF-16 code units.
            // UTF-8 database collation differs for supplementary-plane symbols.
            boolean numeric = "kit-analysis-list".equals(request.listKey())
                && List.of("requiredQty","availableQty","shortageQty","netIssuedQty","unissuedQty",
                    "loss","lossShortage","unreconciled","supportedSets","materialSets").contains(request.sortField());
            order = (numeric ? "NULLIF(\"__bld_row\" ->> ?::text, '')::numeric" : utf16SortKey("COALESCE(\"__bld_row\" ->> ?::text, '')"))
                + ("desc".equalsIgnoreCase(request.sortOrder()) ? " DESC" : " ASC") + ", " + order;
            args.add(request.sortField());
        }
        var page = Math.max(1, request.page());
        var pageSize = Math.max(1, request.pageSize());
        var pagination = " LIMIT ? OFFSET ?";
        args.add(pageSize);
        args.add((long) (page - 1) * pageSize);
        var countSource = request.exportMode() ? "(SELECT 1 FROM filtered LIMIT 20001) probe" : "filtered";
        var sql = """
            WITH source AS MATERIALIZED (
                SELECT original.*, to_jsonb(original) AS "__bld_base", row_number() OVER () AS "__bld_order"
                FROM (%s) original
            ), filtered AS MATERIALIZED (
                SELECT source.*, normalized.row AS "__bld_row"
                FROM source
                CROSS JOIN LATERAL (SELECT %s AS row) normalized
                %s
            ), totals AS (SELECT count(*) AS "__bld_total" FROM %s)
            SELECT totals."__bld_total", page.* FROM totals
            LEFT JOIN LATERAL (
                SELECT filtered.*, TRUE AS "__bld_present", row_number() OVER (ORDER BY %s) AS "__bld_page_order"
                FROM filtered ORDER BY "__bld_page_order"%s
            ) page ON TRUE
            ORDER BY page."__bld_page_order"
            """.formatted(source.stableSql(), normalizedRow(source.lifecycle()),
                clauses.isEmpty() ? "" : "WHERE " + String.join(" AND ", clauses), countSource, order, pagination);
        var raw = jdbc.queryForList(sql, args.toArray());
        long total = ((Number) raw.getFirst().get("__bld_total")).longValue();
        var rows = new ArrayList<Map<String, ?>>();
        for (var row : raw) {
            if (!Boolean.TRUE.equals(row.get("__bld_present"))) continue;
            var visible = new LinkedHashMap<String, Object>();
            row.forEach((key, value) -> { if (!key.startsWith("__bld_")) visible.put(key, value); });
            rows.add(visible);
        }
        return new ListQueryResult(page, pageSize, request.normalizedView(), request.sortField(), request.sortOrder(), total, rows);
    }

    private static String field(List<Object> args, String name) {
        args.add(name);
        return "COALESCE(normalized.row ->> ?::text, '')";
    }

    private static String utf16SortKey(String expression) {
        return "(SELECT COALESCE(string_agg(CASE WHEN ascii(c) <= 65535 THEN lpad(to_hex(ascii(c)),4,'0') "
            + "ELSE lpad(to_hex(55296+(ascii(c)-65536)/1024),4,'0') || lpad(to_hex(56320+(ascii(c)-65536)%1024),4,'0') END, '' ORDER BY n),'') "
            + "FROM regexp_split_to_table(" + expression + ", '') WITH ORDINALITY chars(c,n)) COLLATE \"C\"";
    }

    private static String normalizedRow(boolean lifecycle) {
        var row = "source.\"__bld_base\"";
        if (!lifecycle) return row;
        return row + " || jsonb_build_object(" +
            "'auditStatus', COALESCE(" + row + "->>'auditStatus', CASE " +
            "WHEN " + row + "->>'statusCode'='VOID' OR " + row + "->>'status'='已作废' THEN '已作废' " +
            "WHEN " + row + "->>'statusCode'='DRAFT' OR " + row + "->>'status'='草稿' THEN '未审核' " +
            "WHEN " + row + "->>'statusCode'='REVERSED' OR " + row + "->>'status'='已反审核' THEN '已反审核' " +
            "WHEN " + row + "->>'statusCode'='RED_REVERSED' OR " + row + "->>'status'='已红冲' THEN '已红冲' " +
            "WHEN " + row + "->>'statusCode'='AUDITED' OR " + row + "->>'status' IN ('已审核','未领料','部分领料','完全领料','已完工','已关闭','已冻结') THEN '已审核' " +
            "ELSE COALESCE(" + row + "->>'status','') END), " +
            "'closeStatusLabel', COALESCE(" + row + "->>'closeStatusLabel', CASE " +
            "WHEN " + row + "->>'closeStatus' IN ('CLOSED','已关闭') THEN '已关闭' " +
            "WHEN " + row + "->>'closeStatus'='PART_CLOSED' THEN '部分关闭' " +
            "WHEN COALESCE(" + row + "->>'closeStatus','') IN ('OPEN','') THEN '未关闭' ELSE " + row + "->>'closeStatus' END), " +
            "'frozenStatusLabel', COALESCE(" + row + "->>'frozenStatusLabel', CASE " +
            "WHEN " + row + "->>'frozenStatus' IN ('FROZEN','已冻结') THEN '已冻结' " +
            "WHEN COALESCE(" + row + "->>'frozenStatus','') IN ('NORMAL','') THEN '未冻结' ELSE " + row + "->>'frozenStatus' END), " +
            "'voidStatus', COALESCE(" + row + "->>'voidStatus', CASE " + row + "->>'statusCode'='VOID' OR " + row + "->>'status'='已作废' WHEN TRUE THEN '已作废' ELSE '未作废' END))";
    }

    private static final String JAVA_WHITESPACE = "\t\n\u000B\f\r\u001C\u001D\u001E\u001F \u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2008\u2009\u200A\u2028\u2029\u205F\u3000";
}
