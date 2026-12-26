package com.bld.erp.system.application.list;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.bld.erp.purchase.application.PurchaseOrderExecutionQuery;
import com.bld.erp.shared.application.CsvSafety;
import com.bld.erp.system.tenant.TenantJdbc;
import java.io.*;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.stream.Collectors;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.ColumnMapRowMapper;
import org.springframework.jdbc.core.RowCallbackHandler;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.web.server.ResponseStatusException;

@Component
public class PurchaseOrderTrackingQuery implements ListQueryAdapter {
    static final String KEY = "purchase-order-tracking";
    private static final List<ListExportColumn> COLUMNS = ListExportColumnProvider.reportColumns(KEY);
    private static final ObjectMapper JSON = new ObjectMapper()
        .enable(com.fasterxml.jackson.core.JsonParser.Feature.STRICT_DUPLICATE_DETECTION)
        .enable(com.fasterxml.jackson.databind.DeserializationFeature.FAIL_ON_TRAILING_TOKENS);
    private static final String EXECUTION = PurchaseOrderExecutionQuery.tracking();

    static String executionSql() {
        return EXECUTION + " SELECT * FROM execution";
    }

    private static final String SOURCE = EXECUTION + """
        , tracking AS (
          SELECT *, CASE WHEN (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Shanghai')::date>"planDeliveryDate"
            AND "remainingQty">0 THEN '是' ELSE '否' END AS overdue FROM execution
        ), filtered AS (SELECT * FROM tracking WHERE true
        """;
    private static final String TOTALS = """
        SELECT CASE WHEN grouping(unit)=0 THEN '单位合计' WHEN grouping(currency)=0 THEN '币种合计'
            ELSE '全部合计' END AS "billNo", unit,currency,
            count(*) AS matched,count(DISTINCT "orderId") AS orders,
            count(*) FILTER (WHERE "exchangeRate" IS NULL) AS "missingFxCount",
            count(DISTINCT "orderId") FILTER (WHERE "exchangeRate" IS NULL) AS "missingFxOrders",
            CASE WHEN grouping(unit)=0 THEN sum("overReceivedQty") END AS "overReceivedQty",
            CASE WHEN grouping(unit)=0 THEN sum("receivableWithTolerance") END AS "receivableWithTolerance",
            CASE WHEN grouping(unit)=0 THEN sum("remainingQty") END AS "remainingQty",
            CASE WHEN grouping(unit)=0 THEN sum("orderQty") END AS "orderQty",
            CASE WHEN grouping(unit)=0 THEN sum("grossReceivedQty") END AS "grossReceivedQty",
            CASE WHEN grouping(unit)=0 THEN sum("returnedQty") END AS "returnedQty",
            CASE WHEN grouping(unit)=0 THEN sum("creditedQty") END AS "creditedQty",
            CASE WHEN grouping(unit)=0 THEN sum("pendingReviewQty") END AS "pendingReviewQty",
            CASE WHEN grouping(unit)=0 THEN sum("netReceivedQty") END AS "netReceivedQty",
            CASE WHEN grouping(unit)=0 THEN sum("effectiveQty") END AS "effectiveQty",
            CASE WHEN grouping(unit)=0 THEN sum("differenceQty") END AS "differenceQty",
            CASE WHEN grouping(currency)=0 THEN sum("amount") END AS "amount",
            CASE WHEN grouping(currency)=0 THEN sum("taxAmount") END AS "taxAmount",
            CASE WHEN grouping(currency)=0 THEN sum("priceTaxTotal") END AS "priceTaxTotal",
            CASE WHEN grouping(unit)=1 THEN sum("baseNetAmount") END AS "baseNetAmount",
            CASE WHEN grouping(unit)=1 THEN sum("baseAmount") END AS "baseAmount"
        FROM filtered GROUP BY GROUPING SETS ((),(unit),(currency))
        ORDER BY grouping(unit) + grouping(currency) DESC, grouping(unit), unit,currency
        """;
    private final TenantJdbc jdbc;
    private final TransactionTemplate snapshot;

    public PurchaseOrderTrackingQuery(TenantJdbc jdbc, @Qualifier("tenantTransactionManager") PlatformTransactionManager manager) {
        this.jdbc=jdbc;
        snapshot=new TransactionTemplate(manager);
        snapshot.setReadOnly(true);
        snapshot.setIsolationLevel(TransactionDefinition.ISOLATION_REPEATABLE_READ);
        snapshot.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
    }
    public String key() { return KEY; }

    private record Plan(String sql, String order, List<Object> args) {}
    private static ResponseStatusException invalid() {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST,"跟踪查询参数无效");
    }
    private static Plan plan(ListQueryRequest request) {
        var direction=request.sortOrder().toLowerCase(Locale.ROOT);
        var sort=request.sortField().isBlank()?"billNo":request.sortField();
        if (COLUMNS.stream().limit(COLUMNS.size()-4).noneMatch(c->c.field().equals(sort))
            || !Set.of("asc","desc").contains(direction) || request.page()<1
            || request.pageSize()<1 || request.pageSize()>1000) throw invalid();
        var args=new ArrayList<Object>();
        var sql=new StringBuilder(SOURCE);
        try {
            var node=JSON.readTree(request.columnFiltersJson().isBlank()?"{}":request.columnFiltersJson());
            if (!node.isObject()) throw invalid();
            var fields=node.fields();
            while (fields.hasNext()) {
                var entry=fields.next();
                if (!entry.getValue().isTextual()) throw invalid();
                String field=entry.getKey(), value=entry.getValue().asText().trim();
                if (value.isEmpty()) continue;
                if (Set.of("billDateFrom","billDateTo","planDeliveryDateFrom","planDeliveryDateTo").contains(field)) {
                    sql.append(" AND \"").append(field.replaceFirst("(From|To)$","")).append(field.endsWith("From")?"\">=?":"\"<=?");
                    var date=java.time.LocalDate.parse(value);
                    if (date.getYear()<1 || date.getYear()>9999) throw invalid();
                    args.add(date);
                } else if ("currency".equals(field)) {
                    sql.append(" AND upper(currency)=upper(?)");
                    args.add(value);
                } else if (Set.of("status","closeStatus","lineCloseStatus","frozenStatus","lineFrozenStatus","overdue").contains(field)) {
                    sql.append(" AND \"").append(field).append("\"=?");
                    args.add(value);
                } else {
                    String columns=switch(field) {
                        case "supplier" -> "supplier,\"supplierCode\",\"currentSupplier\"";
                        case "warehouse" -> "warehouse,\"warehouseCode\",\"currentWarehouse\"";
                        case "material" -> "\"productCode\",\"productName\",spec,\"currentProduct\",\"partnerMaterialCode\",\"partnerMaterialName\"";
                        case "billNo","sourceBillNo" -> "\""+field+"\"";
                        default -> throw invalid();
                    };
                    sql.append(" AND strpos(lower(concat_ws(' ',").append(columns).append(")),lower(?))>0");
                    args.add(value);
                }
            }
        } catch (IOException | java.time.DateTimeException e) { throw invalid(); }
        if (!request.legacyStatus().isBlank()) {
            sql.append(" AND status=?");
            args.add(request.legacyStatus());
        }
        if (!request.keyword().isBlank()) {
            sql.append(" AND strpos(lower(concat_ws(' ',\"billNo\",\"sourceBillNo\",supplier,\"productCode\",\"productName\",\"partnerMaterialCode\",\"partnerMaterialName\")),lower(?))>0");
            args.add(request.keyword());
        }
        return new Plan(sql.append(") ").toString(),"SELECT * FROM filtered ORDER BY \""+sort+"\" "+direction+",\"orderId\",\"orderLineId\"",args);
    }

    private static Map<String,?> display(Map<String,Object> row, boolean page) {
        row.remove("available");
        row.remove("capacity");
        if (row.containsKey("orderId")) {
            row.putIfAbsent("planDeliveryDate","未约定");
            row.putIfAbsent("exchangeRate","缺汇率，未折算");
        }
        if (row.containsKey("orderId") || "单位合计".equals(row.get("billNo"))) row.putIfAbsent("unit","未知单位");
        if (page) row.replaceAll((k,v)->v instanceof BigDecimal n?n.stripTrailingZeros().toPlainString():v);
        return row;
    }

    public ListQueryResult query(ListQueryRequest request,ListQueryContract contract,ListQuerySupport support,ListSeedRowsProvider seed) {
        return snapshot.execute(tx -> page(request));
    }

    private ListQueryResult page(ListQueryRequest request) {
        var plan=plan(request);
        var totals=jdbc.queryForList(plan.sql+TOTALS,plan.args.toArray()).stream().<Map<String,?>>map(r->display(r,true)).toList();
        var args=new ArrayList<>(plan.args);
        args.add(request.pageSize());
        args.add((long)(request.page()-1)*request.pageSize());
        var rows=jdbc.queryForList(plan.sql+plan.order+" LIMIT ? OFFSET ?",args.toArray()).stream().<Map<String,?>>map(r->display(r,true)).toList();
        return new ListQueryResult(request.page(),request.pageSize(),"header",request.sortField(),request.sortOrder(),
            ((Number)totals.getFirst().get("matched")).longValue(),"",rows,totals);
    }

    public void export(ListQueryRequest request,String mode,OutputStream output) {
        prepareExport(request,mode).accept(output);
    }

    public java.util.function.Consumer<OutputStream> prepareExport(ListQueryRequest request,String mode) {
        if (!Set.of("OWN","BOTH","PARTNER").contains(mode)) throw invalid();
        var plan=plan(request);
        var columns=COLUMNS.stream().filter(c->switch(mode) {
            case "OWN" -> !c.field().startsWith("partnerMaterial");
            case "PARTNER" -> !Set.of("productCode","productName","currentProduct","spec").contains(c.field());
            default -> true;
        }).toList();
        return output -> snapshot.executeWithoutResult(tx -> stream(plan,columns,output));
    }

    private void stream(Plan plan,List<ListExportColumn> columns,OutputStream output) {
        var totals=jdbc.queryForList(plan.sql+TOTALS,plan.args.toArray());
        var out=new BufferedWriter(new OutputStreamWriter(output,StandardCharsets.UTF_8));
        try {
            out.write('\ufeff');
            out.write(columns.stream().map(c->CsvSafety.cell(c.title())).collect(Collectors.joining(","))+"\r\n");
            var mapper=new ColumnMapRowMapper();
            jdbc.query(connection->{
                var stmt=connection.prepareStatement(plan.sql+plan.order);
                stmt.setFetchSize(256);
                for(int i=0;i<plan.args.size();i++) stmt.setObject(i+1,plan.args.get(i));
                return stmt;
            }, (RowCallbackHandler) rs->write(out,columns,display(mapper.mapRow(rs,0),false)));
            totals.forEach(row->write(out,columns,display(row,false)));
            out.flush();
        } catch(IOException e) { throw new UncheckedIOException(e); }
    }

    private static void write(Writer out,List<ListExportColumn> columns,Map<String,?> row) {
        try {
            out.write(columns.stream().map(c->CsvSafety.cell(row.get(c.field()))).collect(Collectors.joining(","))+"\r\n");
        } catch(IOException e) { throw new UncheckedIOException(e); }
    }
}
