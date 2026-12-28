package com.bld.erp.system.application.list;

import com.bld.erp.reports.application.ReportColumnFilters;
import com.bld.erp.reports.application.SqlReportQueryExecutor;
import java.util.*;
import org.springframework.http.HttpStatus;
import com.bld.erp.system.tenant.*;
import org.springframework.web.server.ResponseStatusException;

/** Server-owned projection. Count, grouped totals and page share one database snapshot. */
final class ReportListSql {
    private static final String PURCHASE = "purchase-summary-report";
    private static final String TOTALS = """
        SELECT currency, unit,
               CASE WHEN grouping(unit)=0 THEN SUM("orderQty") END AS "orderQty",
               CASE WHEN grouping(unit)=0 THEN SUM("inQty") END AS "inQty",
               CASE WHEN grouping(unit)=0 THEN SUM("returnQty") END AS "returnQty",
               CASE WHEN grouping(unit)=0 THEN SUM("remainingQty") END AS "remainingQty",
               CASE WHEN grouping(unit)=0 THEN SUM("overReceivedQty") END AS "overReceivedQty",
               CASE WHEN grouping(unit)=0 THEN SUM("receivableWithTolerance") END AS "receivableWithTolerance",
               CASE WHEN grouping(unit)=0 THEN SUM("pendingReviewQty") END AS "pendingReviewQty",
               CASE WHEN grouping(currency)=0 THEN SUM("orderAmount") END AS "orderAmount",
               CASE WHEN grouping(currency)=0 THEN SUM("inAmount") END AS "inAmount",
               CASE WHEN grouping(currency)=0 THEN SUM("returnAmount") END AS "returnAmount",
               CASE WHEN grouping(currency)=0 THEN SUM("netPurchaseAmount") END AS "netPurchaseAmount",
               CASE WHEN grouping(currency)=0 THEN SUM("knownBaseAmount") END AS "knownBaseAmount",
               CASE WHEN grouping(currency)=0 THEN SUM("knownBaseOrderAmount") END AS "knownBaseOrderAmount",
               CASE WHEN grouping(currency)=0 THEN SUM("knownBaseNetPurchaseAmount") END AS "knownBaseNetPurchaseAmount",
               CASE WHEN grouping(currency)=0 THEN SUM("missingFxCount") END AS "missingFxCount",
               (SELECT SUM("knownBaseOrderAmount") FROM filtered) AS "filteredKnownBaseOrderAmount",
               (SELECT SUM("knownBaseNetPurchaseAmount") FROM filtered) AS "filteredKnownBaseNetPurchaseAmount",
               (SELECT SUM("missingFxCount") FROM filtered) AS "filteredMissingFxCount"
        FROM filtered GROUP BY GROUPING SETS ((currency),(unit))
        ORDER BY currency, unit
        """;

    static ListQueryResult query(org.springframework.jdbc.core.JdbcOperations jdbc, ListSqlQuery.Source source, ListQueryRequest request,
                                 ListQueryContract contract, ListQuerySupport support, List<ListExportColumn> columns) {
        return query(jdbc, source, request, contract, support, columns, null);
    }

    static ListQueryResult query(org.springframework.jdbc.core.JdbcOperations jdbc, ListSqlQuery.Source source,
                                 ListQueryRequest request, ListQueryContract contract, ListQuerySupport support,
                                 List<ListExportColumn> columns, ListQueryService.BatchWriter writer) {
        var fields = new ArrayList<>(columns.stream().map(ListExportColumn::field).toList());
        // Retain the legacy filter alias without exporting the same value twice.
        if (PURCHASE.equals(request.listKey())) fields.add("knownBaseAmount");
        var sort = request.sortField();
        var purchase = PURCHASE.equals(request.listKey());
        if (request.page() < 1 || request.pageSize() < 1 || request.pageSize() > 1000
            || (support.hasText(sort) && !fields.contains(sort))
            || (support.hasText(request.sortOrder()) && !request.sortOrder().matches("(?i)asc|desc"))
            || (support.hasText(request.view()) && !Set.of("header", "detail").contains(request.view()))
            || support.hasText(request.dateFrom()) || support.hasText(request.dateTo())
            || (support.hasText(request.scope()) && !"current".equals(request.scope()))) throw invalid();

        var args = new ArrayList<Object>(source.params());
        var clauses = new ArrayList<String>();
        var json = request.columnFiltersJson();
        var filters = ReportColumnFilters.parse(json == null || json.isEmpty() ? null : json, fields);
        filters.append(clauses, args);
        if (support.hasText(request.legacyStatus())) {
            if (!fields.contains("status")) throw invalid();
            clauses.add("status = ?");
            args.add(request.legacyStatus());
        }
        for (var token : support.keywordTokens(request.keyword())) {
            var alternatives = new ArrayList<String>();
            for (var field : contract.keywordFields()) {
                if (!fields.contains(field) && !("warehouseCode".equals(field) && "stock-alert-list".equals(request.listKey()))) continue;
                alternatives.add("strpos(lower(\"" + field + "\"::text),lower(?)) > 0");
                args.add(token);
            }
            clauses.add("(" + String.join(" OR ", alternatives) + ")");
        }
        String order = switch (request.listKey()) {
            case PURCHASE -> "\"supplierCode\", \"productCode\", \"currentCode\", currency, id";
            case "stock-alert-list" -> "CASE WHEN status='低于安全库存' THEN 0 ELSE 1 END, \"productCode\", \"warehouseCode\", id";
            default -> "code, warehouse, id";
        };
        if (support.hasText(sort)) {
            order = "\"" + sort + "\"" + ("desc".equalsIgnoreCase(request.sortOrder()) ? " DESC" : " ASC") + ", " + order;
        }
        String filtered = "WITH filtered AS (SELECT * FROM (" + source.sql() + ") report_row"
            + (clauses.isEmpty() ? "" : " WHERE " + String.join(" AND ", clauses)) + ") ";
        String rowsSql = "SELECT * FROM filtered ORDER BY " + order + " LIMIT ? OFFSET ?";
        args.add(request.pageSize());
        args.add((long) (request.page() - 1) * request.pageSize());
        var rows = new ArrayList<Map<String, ?>>();
        var totals = new ArrayList<Map<String, ?>>();
        long total;
        if (request.exportMode()) {
            total = jdbc.queryForObject(filtered + "SELECT count(*) FROM (SELECT 1 FROM filtered LIMIT 20001) probe",
                Long.class, args.subList(0, args.size() - 2).toArray());
            if (total > SqlReportQueryExecutor.EXPORT_ROW_LIMIT)
                throw new ResponseStatusException(HttpStatus.PAYLOAD_TOO_LARGE, "报表引出最多允许 20000 行，请缩小筛选范围");
            if (writer == null) {
                rows.addAll(jdbc.queryForList(filtered + rowsSql, args.toArray()));
            } else {
                // Run costly aggregate projections only once after the bounded probe.
                args.set(args.size() - 2, SqlReportQueryExecutor.EXPORT_ROW_LIMIT);
                var mapper = new org.springframework.jdbc.core.ColumnMapRowMapper();
                jdbc.query(filtered + rowsSql, statement -> {
                    statement.setFetchSize(request.pageSize());
                    new org.springframework.jdbc.core.ArgumentPreparedStatementSetter(args.toArray()).setValues(statement);
                }, (org.springframework.jdbc.core.ResultSetExtractor<Void>) result -> {
                    int seen = 0, page = 1;
                    do {
                        var batch = new ArrayList<Map<String, ?>>(request.pageSize());
                        while (batch.size() < request.pageSize() && result.next())
                            batch.add(mapper.mapRow(result, seen++));
                        if (seen > total || (batch.size() < request.pageSize() && seen != total))
                            throw new IllegalStateException("报表引出期间数据已变化，请重新引出");
                        try {
                            writer.write(new ListQueryResult(page++, request.pageSize(), request.normalizedView(),
                                sort, request.sortOrder(), total, batch));
                        } catch (java.io.IOException failure) {
                            throw new java.io.UncheckedIOException(failure);
                        }
                    } while (seen < total);
                    return null;
                });
            }
        } else {
            // Zip independent row sets by ordinal, avoiding a page × totals cross product.
            var statement = filtered + ", page_rows AS (" + rowsSql + "), "
                + "numbered AS (SELECT row_number() OVER (ORDER BY " + order + ") AS ordinal, * FROM page_rows), "
                + "stats AS (SELECT count(*) AS matched FROM filtered) "
                + (purchase ? """
                    , grouped AS (SELECT row_number() OVER (ORDER BY currency, unit) AS ordinal, t.* FROM (
                    """ + TOTALS + ") t) " : "")
                + "SELECT stats.matched, numbered.* "
                + (purchase ? ", grouped.ordinal AS group_no, grouped.\"filteredKnownBaseOrderAmount\", grouped.\"filteredKnownBaseNetPurchaseAmount\", grouped.\"filteredMissingFxCount\", " + fields.stream()
                    .filter(ReportListSql::summaryField)
                    .map(field -> "grouped.\"" + field + "\" AS \"sum_" + field + "\"")
                    .collect(java.util.stream.Collectors.joining(", ")) : "")
                + " FROM stats LEFT JOIN "
                + (purchase ? "(numbered FULL JOIN grouped USING(ordinal))" : "numbered")
                + " ON TRUE ORDER BY " + (purchase ? "coalesce(numbered.ordinal, grouped.ordinal)" : "numbered.ordinal");
            var result = jdbc.queryForList(statement, args.toArray());
            total = ((Number) result.getFirst().get("matched")).longValue();
            for (var row : result) {
                if (row.get("id") != null) {
                    var visible = new LinkedHashMap<>(row);
                    visible.keySet().removeIf(key -> !fields.contains(key) && !"id".equals(key));
                    visible.replaceAll((field, value) -> decimalText(value));
                    rows.add(visible);
                }
            }
            for (var row : result) {
                if (row.get("group_no") == null) continue;
                var group = new LinkedHashMap<String, Object>();
                for (var field : fields) {
                    var value = row.get("sum_" + field);
                    if (value != null) group.put(field, decimalText(value));
                }
                if (group.containsKey("currency")) {
                    for (var key : List.of("filteredKnownBaseOrderAmount", "filteredKnownBaseNetPurchaseAmount", "filteredMissingFxCount"))
                        group.put(key, decimalText(row.get(key)));
                }
                totals.add(group);
            }
        }
        return new ListQueryResult(request.page(), request.pageSize(), request.normalizedView(), sort,
            request.sortOrder(), total, "", rows, totals);
    }

    private static Object decimalText(Object value) {
        return value instanceof java.math.BigDecimal decimal ? decimal.stripTrailingZeros().toPlainString() : value;
    }

    private static boolean summaryField(String field) {
        return field.equals("receivableWithTolerance") || field.equals("missingFxCount") || field.equals("currency") || field.equals("unit") || field.endsWith("Qty") || field.endsWith("Amount");
    }

    private static ResponseStatusException invalid() {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST, "报表分页、范围或排序参数不合法");
    }
}
