package com.jdy.erp.system.application.list;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.jdy.erp.purchase.application.PurchaseReceiptQuantityQuery;
import com.jdy.erp.shared.application.CsvSafety;
import com.jdy.erp.system.tenant.TenantJdbc;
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
    private static final String EXECUTION = """
        WITH quantities AS (
        """ + PurchaseReceiptQuantityQuery.sql() + """
        ), facts AS (
          SELECT po.id AS "orderId", l.id AS "orderLineId", po.version::text AS version,
            po.bill_no AS "billNo", l.line_no AS "lineNo", po.bill_date AS "billDate",
            l.plan_delivery_date AS "planDeliveryDate", po.status AS "documentStatus",
            COALESCE(NULLIF(trim(po.supplier_code_snapshot),''),'历史未留存') AS "supplierCode",
            COALESCE(NULLIF(trim(po.supplier_name_snapshot),''),'历史未留存') AS supplier,
            s.name AS "currentSupplier", p.name AS "currentProduct", w.name AS "currentWarehouse",
            COALESCE(NULLIF(trim(l.warehouse_code_snapshot),''),'历史未留存') AS "warehouseCode",
            COALESCE(NULLIF(trim(l.warehouse_name_snapshot),''),'历史未留存') AS warehouse,
            COALESCE(NULLIF(trim(l.product_code_snapshot),''),'历史未留存') AS "productCode",
            COALESCE(NULLIF(trim(l.product_name_snapshot),''),'历史未留存') AS "productName",
            l.product_spec_snapshot AS spec, NULLIF(trim(l.product_unit_snapshot),'') AS unit,
            COALESCE(l.partner_material_code,l.supplier_material_code) AS "partnerMaterialCode",
            l.partner_material_name AS "partnerMaterialName", l.source_requisition_no AS "sourceBillNo",
            l.source_requisition_line_no AS "sourceLineNo", l.source_purchase_plan_no AS "sourcePlanNo",
            po.currency, CASE WHEN fx.known THEN l.exchange_rate END AS "exchangeRate",
            l.original_unit_price AS "originalUnitPrice", CASE WHEN l.tax_included THEN '是' ELSE '否' END AS "taxIncluded",
            l.unit_price AS "unitPrice", CASE WHEN l.tax_included THEN l.original_unit_price
              ELSE round(l.unit_price*(1+coalesce(l.tax_rate,0)/100),6) END AS "taxInclusiveUnitPrice",
            l.tax_rate AS "taxRate", l.amount, l.tax_amount AS "taxAmount", l.price_tax_total AS "priceTaxTotal",
            CASE WHEN fx.known THEN l.base_net_amount END AS "baseNetAmount",
            CASE WHEN fx.known THEN l.base_amount END AS "baseAmount",
            l.qty AS "orderQty", q.gross_received_qty AS "grossReceivedQty", q.total_returned_qty AS "returnedQty",
            q.credited_return_qty AS "creditedQty", q.pending_review_qty AS "pendingReviewQty",
            q.net_received_qty AS "netReceivedQty", q.effective_received_qty AS "effectiveQty",
            l.qty-q.effective_received_qty AS "differenceQty", q.remaining_qty AS available,
            po.close_status AS "closeStatus", l.line_close_status AS "lineCloseStatus",
            po.frozen_status AS "frozenStatus", l.line_frozen_status AS "lineFrozenStatus",
            CASE WHEN bool_and(l.line_close_status='CLOSED') OVER (PARTITION BY po.id) THEN '是' ELSE '否' END AS "allClosed",
            concat_ws('、', CASE WHEN q.invalid_basis THEN '收退依据异常' END,
              CASE WHEN l.received_qty NOT BETWEEN q.net_received_qty AND q.gross_received_qty-q.credited_return_qty
                THEN '账实异常' END,
              CASE WHEN NOT fx.known THEN '缺汇率，未折算' END,
              CASE WHEN (l.source_requisition_no IS NOT NULL OR l.source_requisition_line_id IS NOT NULL)
                AND NOT EXISTS (SELECT 1 FROM purchase_requisition_line rl WHERE rl.requisition_id=r.id
                  AND rl.line_no=l.source_requisition_line_no AND rl.product_id=l.product_id
                  AND (l.source_requisition_line_id IS NULL OR rl.id=l.source_requisition_line_id))
                OR (l.source_purchase_plan_no IS NOT NULL OR l.source_purchase_plan_id IS NOT NULL
                    OR l.source_purchase_plan_line_no IS NOT NULL OR l.source_purchase_plan_line_id IS NOT NULL)
                AND NOT EXISTS (SELECT 1 FROM purchase_plan_line pl WHERE pl.plan_id=plan.id
                    AND (l.source_purchase_plan_id IS NULL OR plan.id=l.source_purchase_plan_id)
                    AND pl.line_no=l.source_purchase_plan_line_no AND pl.product_id=l.product_id
                    AND (l.source_purchase_plan_line_id IS NULL OR pl.id=l.source_purchase_plan_line_id))
                OR EXISTS (SELECT 1 FROM purchase_in i JOIN purchase_in_line il ON il.bill_id=i.id
                  WHERE i.status='AUDITED' AND (i.source_order_id=po.id OR il.source_order_no=po.bill_no)
                    AND ((i.source_order_id IS NOT NULL AND i.source_order_id<>po.id)
                      OR il.source_order_no IS DISTINCT FROM po.bill_no OR i.supplier_id<>po.supplier_id
                      OR i.currency<>po.currency OR NOT EXISTS (
                      SELECT 1 FROM purchase_order_line ol WHERE ol.order_id=po.id
                      AND ol.line_no=il.source_line_no AND ol.product_id=il.product_id)))
                THEN '来源缺链' END) AS warning
          FROM purchase_order po JOIN purchase_order_line l ON l.order_id=po.id
          JOIN quantities q ON q.order_line_id=l.id
          LEFT JOIN md_product p ON p.id=l.product_id LEFT JOIN md_supplier s ON s.id=po.supplier_id
          LEFT JOIN md_warehouse w ON w.id=l.warehouse_id
          LEFT JOIN purchase_requisition r ON r.bill_no=l.source_requisition_no
          LEFT JOIN purchase_plan plan ON plan.bill_no=l.source_purchase_plan_no
          CROSS JOIN LATERAL (SELECT coalesce(po.fx_status='KNOWN' AND l.fx_status='KNOWN'
             AND l.exchange_rate>0 AND l.base_amount IS NOT NULL,false) AS known) fx
        ), execution AS (
          SELECT *, CASE WHEN warning='' THEN available ELSE 0 END AS "remainingQty",
            CASE WHEN "documentStatus"='VOID' THEN '作废' WHEN "documentStatus"='DRAFT' THEN '草稿'
              WHEN "closeStatus"='CLOSED' THEN '订单关闭' WHEN "lineCloseStatus"='CLOSED' THEN '行关闭'
              WHEN "frozenStatus"='FROZEN' OR "lineFrozenStatus"='FROZEN' THEN '冻结'
              WHEN warning<>'' THEN '异常' WHEN "effectiveQty"=0 THEN '未收'
              WHEN "effectiveQty"<"orderQty" THEN '部分收' ELSE '已收齐' END AS status
          FROM facts
        )
        """;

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
