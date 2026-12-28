package com.bld.erp.system.application.list;

import com.bld.erp.shared.application.CustomerPo;
import com.bld.erp.production.application.ProductionSnapshotSql;

import com.bld.erp.purchase.application.PurchaseOrderExecutionQuery;
import com.bld.erp.shared.application.DocumentSourceProjection;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import org.springframework.http.HttpStatus;
import com.bld.erp.system.tenant.TenantContext;
import com.bld.erp.system.tenant.TenantJdbc;
import com.bld.erp.system.tenant.TenantTransactional;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

@Component
public class SourceSelectorListQueryAdapter implements ListQueryAdapter {
    private final TenantJdbc jdbcTemplate;

    public SourceSelectorListQueryAdapter(TenantJdbc jdbcTemplate) {
        this.jdbcTemplate = jdbcTemplate;
    }

    @Override
    public String key() {
        return "sourceSelector";
    }

    @Override
    @TenantTransactional(readOnly = true)
    public ListQueryResult query(ListQueryRequest request, ListQueryContract contract, ListQuerySupport support, ListSeedRowsProvider seedRowsProvider) {
        var filters = support.columnFilters(request);
        var tokens = support.keywordTokens(request.keyword());
        var spec = entryProjection(request.listKey(), sourceSpec(request.listKey()));
        if (DocumentSourceProjection.supports(request.listKey())) {
            if (request.exportMode()) {
                throw new ResponseStatusException(HttpStatus.FORBIDDEN, "录单来源候选不支持整表导出");
            }
            if ((request.sortField() != null && !request.sortField().isBlank() && !isAllowedField(spec, request.sortField()))
                || filters.keySet().stream().anyMatch(field -> !isAllowedField(spec, field))) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "来源查询包含不支持的字段");
            }
        }
        var where = new ArrayList<String>();
        var params = new ArrayList<>(spec.params());
        appendKeywordConditions(spec, where, params, contract.keywordFields(), tokens);
        appendDateConditions(spec, where, params, contract.dateField(), request.dateFrom(), request.dateTo());
        appendColumnFilterConditions(spec, where, params, filters);

        var whereSql = where.isEmpty() ? "" : " WHERE " + String.join(" AND ", where);
        var pageSize = Math.max(1, request.pageSize());
        var page = Math.max(1, request.page());
        var totalSql = "SELECT COUNT(*) FROM (" + spec.sql() + ") source" + whereSql;
        var total = jdbcTemplate.queryForObject(totalSql, Long.class, params.toArray());
        var rowParams = new ArrayList<>(params);
        var selectedFields = DocumentSourceProjection.supports(request.listKey()) ? String.join(", ", spec.fields().values()) : "*";
        var rowSql = "SELECT " + selectedFields + " FROM (" + spec.sql() + ") source"
            + whereSql
            + " ORDER BY " + orderExpression(spec, request.sortField(), request.sortOrder())
            + (request.exportMode() ? "" : " LIMIT ? OFFSET ?");
        if (!request.exportMode()) {
            rowParams.add(pageSize);
            rowParams.add((page - 1) * pageSize);
        }
        var rows = jdbcTemplate.queryForList(rowSql, rowParams.toArray());
        List<Map<String, ?>> pageRows = new ArrayList<>(rows);
        return new ListQueryResult(
            page,
            pageSize,
            "detail",
            request.sortField(),
            support.normalizedSortOrder(request.sortOrder()),
            total == null ? 0 : total,
            pageRows
        );
    }

    private SourceQuerySpec sourceSpec(String listKey) {
        if (listKey.startsWith("outsourcing-")) TenantContext.requireTenant();
        if ("purchase-in-source-selector".equals(listKey) || "sales-order-source-selector".equals(listKey)
                || "delivery-notice-source-selector".equals(listKey) || "purchase-requisition-source-selector".equals(listKey) || "purchase-order-source-selector".equals(listKey)
                || "production-task-source-selector".equals(listKey) || "product-in-task-source-selector".equals(listKey)) {
            TenantContext.requireTenant();
        }
        return switch (listKey) {
            case "sales-quote-source-selector" -> salesQuoteSpec();
            case "sales-order-source-selector" -> salesOrderSpec();
            case "delivery-notice-source-selector" -> deliveryNoticeSpec();
            case "sales-out-return-source-selector" -> salesOutReturnSpec();
            case "purchase-requisition-source-selector" -> purchaseRequisitionSpec();
            case "purchase-order-source-selector" -> purchaseOrderSpec();
            case "purchase-in-source-selector" -> purchaseInSpec();
            case "production-task-source-selector" -> productionTaskSpec();
            case "product-in-task-source-selector" -> productInTaskSpec();
            case "outsourcing-work-order-issue-source-selector" -> outsourcingWorkOrderIssueSpec();
            case "outsourcing-work-order-receipt-source-selector" -> outsourcingWorkOrderReceiptSpec();
            case "outsourcing-receipt-return-source-selector" -> outsourcingReceiptSpec("return");
            case "outsourcing-receipt-scrap-source-selector" -> outsourcingReceiptSpec("scrap");
            default -> throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Unknown source selector key: " + listKey);
        };
    }

    private SourceQuerySpec entryProjection(String purpose, SourceQuerySpec source) {
        if (!DocumentSourceProjection.supports(purpose)) return source;
        var allowed = DocumentSourceProjection.fields(purpose);
        var fields = new LinkedHashMap<String, String>();
        source.fields().forEach((key, expression) -> {
            if (allowed.contains(key)) fields.put(key, expression);
        });
        if (allowed.contains("currencyCode")) {
            fields.putAll(sourceFields("currencyCode", "exchangeRate", "fxStatus", "baseAmount", "baseNetAmount", "baseTaxAmount",
        "partnerMappingId", "partnerMaterialCode", "partnerMaterialName", "taxIncluded", "originalUnitPrice",
        "priceSource", "priceVersion"));
        }
        if (fields.isEmpty()) throw new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR, "来源用途缺少投影字段");
        return new SourceQuerySpec(source.sql(), source.params(), fields);
    }

    private void appendKeywordConditions(SourceQuerySpec spec, List<String> where, List<Object> params, List<String> fields, List<String> tokens) {
        for (var token : tokens) {
            var expressions = fields.stream()
                .filter(field -> isAllowedField(spec, field))
                .map(field -> fieldExpression(spec, field) + " ILIKE ?")
                .toList();
            if (expressions.isEmpty()) {
                continue;
            }
            where.add("(" + String.join(" OR ", expressions) + ")");
            for (int i = 0; i < expressions.size(); i += 1) {
                params.add("%" + token + "%");
            }
        }
    }

    private void appendDateConditions(SourceQuerySpec spec, List<String> where, List<Object> params, String field, String dateFrom, String dateTo) {
        if (!isAllowedField(spec, field)) {
            return;
        }
        var expression = fieldExpression(spec, field);
        if (dateFrom != null && !dateFrom.isBlank()) {
            where.add(expression + " >= ?");
            params.add(dateFrom);
        }
        if (dateTo != null && !dateTo.isBlank()) {
            where.add(expression + " <= ?");
            params.add(dateTo);
        }
    }

    private void appendColumnFilterConditions(SourceQuerySpec spec, List<String> where, List<Object> params, Map<String, Map<String, String>> filters) {
        filters.forEach((field, filter) -> {
            if (!isAllowedField(spec, field)) {
                return;
            }
            var expression = fieldExpression(spec, field);
            var operator = filter.getOrDefault("operator", "包含");
            var value = filter.getOrDefault("value", "");
            switch (operator) {
                case "不包含" -> {
                    where.add(expression + " NOT ILIKE ?");
                    params.add("%" + value + "%");
                }
                case "等于" -> {
                    where.add(expression + " = ?");
                    params.add(value);
                }
                case "不等于" -> {
                    where.add(expression + " <> ?");
                    params.add(value);
                }
                case "以……开始" -> {
                    where.add(expression + " ILIKE ?");
                    params.add(value + "%");
                }
                case "以……结束" -> {
                    where.add(expression + " ILIKE ?");
                    params.add("%" + value);
                }
                case "为空" -> where.add(expression + " = ''");
                case "不为空" -> where.add(expression + " <> ''");
                default -> {
                    where.add(expression + " ILIKE ?");
                    params.add("%" + value + "%");
                }
            }
        });
    }

    private String orderExpression(SourceQuerySpec spec, String sortField, String sortOrder) {
        var field = isAllowedField(spec, sortField) ? sortField : defaultSortField(spec);
        var direction = "asc".equalsIgnoreCase(sortOrder) ? "ASC" : "DESC";
        var expression = rawFieldExpression(spec, field);
        var fallback = new ArrayList<String>();
        if (!"billDate".equals(field) && isAllowedField(spec, "billDate")) {
            fallback.add(rawFieldExpression(spec, "billDate") + " DESC");
        }
        if (!"billNo".equals(field) && isAllowedField(spec, "billNo")) {
            fallback.add(rawFieldExpression(spec, "billNo") + " DESC");
        }
        if (!"parentLineNo".equals(field) && isAllowedField(spec, "parentLineNo"))
            fallback.add(rawFieldExpression(spec, "parentLineNo") + " ASC");
        if (!"lineNo".equals(field) && isAllowedField(spec, "lineNo")) {
            fallback.add(rawFieldExpression(spec, "lineNo") + " ASC");
        }
        return fallback.isEmpty() ? expression + " " + direction : expression + " " + direction + ", " + String.join(", ", fallback);
    }

    private String defaultSortField(SourceQuerySpec spec) {
        if (isAllowedField(spec, "billDate")) {
            return "billDate";
        }
        if (isAllowedField(spec, "billNo")) {
            return "billNo";
        }
        return spec.fields().keySet().stream().findFirst().orElse("billNo");
    }

    private boolean isAllowedField(SourceQuerySpec spec, String field) {
        return field != null && spec.fields().containsKey(field);
    }

    private String fieldExpression(SourceQuerySpec spec, String field) {
        return "COALESCE(" + rawFieldExpression(spec, field) + "::text, '')";
    }

    private String rawFieldExpression(SourceQuerySpec spec, String field) {
        return spec.fields().get(field);
    }

    private Map<String, String> sourceFields(String... fieldNames) {
        var fields = new LinkedHashMap<String, String>();
        for (var field : fieldNames) {
            fields.put(field, "source.\"" + field + "\"");
        }
        return fields;
    }

    private record SourceQuerySpec(String sql, List<Object> params, Map<String, String> fields) {}

    private SourceQuerySpec salesQuoteSpec() {
        return new SourceQuerySpec("""
            SELECT sq.bill_no AS "billNo", c.id::text AS "customerId",
                   c.code AS "customerCode",
                   c.name AS customer,
                   to_char(sq.bill_date, 'YYYY-MM-DD') AS "billDate",
                   to_char(sq.valid_until, 'YYYY-MM-DD') AS "validUntil",
                   sq.department,
                   sq.owner_name AS "ownerName",
                   l.line_no AS "lineNo",
                   l.product_id::text AS "productId",
                   COALESCE(l.product_code_snapshot, p.code) AS "productCode",
                   COALESCE(l.product_name_snapshot, p.name) AS "productName",
                   COALESCE(l.product_spec_snapshot, p.spec, '') AS spec,
                   COALESCE(l.product_unit_snapshot, p.unit, '') AS unit,
                   trim_scale(COALESCE(l.net_weight_snapshot, p.net_weight))::text AS "netWeight",
                   trim_scale(COALESCE(l.gross_weight_snapshot, p.gross_weight))::text AS "grossWeight",
                   COALESCE(w.code, 'CK-001') AS "warehouseCode",
                   l.qty AS "sourceQty",
                   l.currency_code AS "currencyCode", l.exchange_rate AS "exchangeRate", l.fx_status AS "fxStatus",
                   l.base_amount AS "baseAmount", l.base_net_amount AS "baseNetAmount", l.base_tax_amount AS "baseTaxAmount",
                   l.partner_mapping_id AS "partnerMappingId", l.partner_material_code AS "partnerMaterialCode",
                   l.partner_material_name AS "partnerMaterialName", l.tax_included AS "taxIncluded",
                   l.original_unit_price AS "originalUnitPrice", l.price_source AS "priceSource", l.price_version AS "priceVersion",
                   l.unit_price AS "unitPrice",
                   CASE WHEN l.tax_included THEN l.original_unit_price ELSE round(l.unit_price * (1 + COALESCE(l.tax_rate, 0) / 100), 6) END AS "taxInclusiveUnitPrice",
                   l.tax_rate AS "taxRate",
                   l.amount,
                   l.tax_amount AS "taxAmount",
                   l.price_tax_total AS "priceTaxTotal",
                   COALESCE(l.customer_material_code, '') AS "customerMaterialCode",
                   COALESCE(l.customer_order_no, '') AS "customerOrderNo",
                   COALESCE(l.line_remark, '') AS "lineRemark",
                   to_char(l.plan_delivery_date, 'YYYY-MM-DD') AS "planDeliveryDate"
            FROM sales_quote sq
            JOIN md_customer c ON c.id = sq.customer_id
            JOIN sales_quote_line l ON l.quote_id = sq.id
            JOIN md_product p ON p.id = l.product_id
            LEFT JOIN md_warehouse w ON w.id = l.warehouse_id
            WHERE sq.status = 'AUDITED'
              AND sq.enabled = TRUE
              AND sq.valid_until >= CURRENT_DATE
              AND NOT EXISTS (
                  SELECT 1
                  FROM sales_order_line sol
                  JOIN sales_order so ON so.id = sol.order_id
                  WHERE sol.source_order_no = sq.bill_no
                    AND sol.source_line_no = l.line_no
                    AND so.status <> 'VOID'
              )
            """, List.of(), sourceFields(
                "billNo", "customerId", "customerCode", "customer", "billDate", "validUntil", "department", "ownerName",
                "lineNo", "productId", "productCode", "productName", "spec", "unit", "netWeight", "grossWeight",
                "warehouseCode", "sourceQty", "unitPrice", "taxInclusiveUnitPrice", "taxRate", "amount", "taxAmount", "priceTaxTotal",
                "customerMaterialCode", "customerOrderNo", "lineRemark", "planDeliveryDate"
            ));
    }

    private SourceQuerySpec salesOrderSpec() {
        return new SourceQuerySpec("""
            SELECT so.bill_no AS "billNo", %s AS "customerPoNo",
                   c.code AS "customerCode",
                   c.name AS customer,
                   to_char(so.bill_date, 'YYYY-MM-DD') AS "billDate",
                   so.currency,
                   so.department,
                   so.owner_name AS "ownerName",
                   l.line_no AS "lineNo",
                   l.product_id::text AS "productId",
                   COALESCE(l.product_code_snapshot, p.code) AS "productCode",
                   COALESCE(l.product_name_snapshot, p.name) AS "productName",
                   COALESCE(l.product_spec_snapshot, p.spec, '') AS spec,
                   COALESCE(l.product_unit_snapshot, p.unit, '') AS unit,
                   trim_scale(COALESCE(l.net_weight_snapshot, p.net_weight))::text AS "netWeight",
                   trim_scale(COALESCE(l.gross_weight_snapshot, p.gross_weight))::text AS "grossWeight",
                   w.code AS "warehouseCode",
                   l.qty AS "sourceQty",
                   so.id AS "sourceOrderId",l.id AS "sourceOrderLineId",so.version AS "sourceVersion",
                   l.shipped_qty AS "shippedQty",
                   GREATEST(0, l.qty+l.reship_qty-l.closed_short_qty-l.shipped_qty - COALESCE(notice.noticed_qty, 0)) AS "remainingQty",
                   GREATEST(0, l.qty+l.reship_qty-l.closed_short_qty-l.shipped_qty - COALESCE(notice.noticed_qty, 0)) AS "availableNoticeQty",
                   l.line_close_status AS "lineCloseStatus",
                   l.line_frozen_status AS "lineFrozenStatus",
                   l.currency_code AS "currencyCode", l.exchange_rate AS "exchangeRate", l.fx_status AS "fxStatus",
                   l.base_amount AS "baseAmount", l.base_net_amount AS "baseNetAmount", l.base_tax_amount AS "baseTaxAmount",
                   l.partner_mapping_id AS "partnerMappingId", l.partner_material_code AS "partnerMaterialCode",
                   l.partner_material_name AS "partnerMaterialName", l.tax_included AS "taxIncluded",
                   l.original_unit_price AS "originalUnitPrice", l.price_source AS "priceSource", l.price_version AS "priceVersion",
                   l.unit_price AS "unitPrice",
                   CASE WHEN l.tax_included THEN l.original_unit_price ELSE round(l.unit_price * (1 + COALESCE(l.tax_rate, 0) / 100), 6) END AS "taxInclusiveUnitPrice",
                   l.tax_rate AS "taxRate",
                   l.amount,
                   l.tax_amount AS "taxAmount",
                   l.price_tax_total AS "priceTaxTotal",
                   COALESCE(l.customer_material_code, '') AS "customerMaterialCode",
                   COALESCE(l.customer_order_no, '') AS "customerOrderNo",
                   COALESCE(l.line_remark, '') AS "lineRemark",
                   to_char(l.plan_delivery_date, 'YYYY-MM-DD') AS "planDeliveryDate",
                   COALESCE(b.qty_on_hand, 0) AS "stockOnHand",
                   COALESCE(b.qty_reserved, 0) AS "stockReserved",
                   COALESCE(b.qty_available, 0) AS "stockAvailable",
                   COALESCE(it.qty, 0) AS "stockInTransit"
            FROM sales_order so
            JOIN md_customer c ON c.id = so.customer_id
            JOIN sales_order_line l ON l.order_id = so.id
            JOIN md_product p ON p.id = l.product_id
            JOIN md_warehouse w ON w.id = l.warehouse_id
            LEFT JOIN inv_stock_balance b ON b.product_id = l.product_id AND b.warehouse_id = l.warehouse_id
            LEFT JOIN (
                SELECT pol.product_id, pol.warehouse_id,
                       SUM(GREATEST(0, pol.qty - pol.received_qty)) AS qty
                FROM purchase_order_line pol
                JOIN purchase_order po ON po.id = pol.order_id
                WHERE po.status = 'AUDITED'
                  AND pol.qty > pol.received_qty
                GROUP BY pol.product_id, pol.warehouse_id
            ) it ON it.product_id = l.product_id AND it.warehouse_id = l.warehouse_id
            LEFT JOIN (
                SELECT source_order_no, source_line_no, SUM(dnl.picking_qty+dnl.packed_qty) AS noticed_qty
                FROM delivery_notice_line dnl
                JOIN delivery_notice dn ON dn.id = dnl.bill_id
                WHERE dn.status = 'AUDITED'
                GROUP BY source_order_no, source_line_no
            ) notice ON notice.source_order_no = so.bill_no AND notice.source_line_no = l.line_no
            WHERE so.status = 'AUDITED'
              AND so.close_status = 'OPEN'
              AND so.frozen_status = 'NORMAL'
              AND l.line_close_status = 'OPEN'
              AND l.line_frozen_status = 'NORMAL'
              AND GREATEST(0, l.qty+l.reship_qty-l.closed_short_qty-l.shipped_qty - COALESCE(notice.noticed_qty, 0)) > 0
            """.formatted("l.customer_po_no"), List.of(), sourceFields(
                "customerPoNo",
                "billNo", "customerCode", "customer", "billDate", "currency", "department", "ownerName",
                "sourceOrderId","sourceOrderLineId","sourceVersion","lineNo", "productId", "productCode", "productName", "spec", "unit", "netWeight", "grossWeight",
                "warehouseCode", "sourceQty", "shippedQty", "remainingQty", "availableNoticeQty",
                "lineCloseStatus", "lineFrozenStatus", "unitPrice", "taxInclusiveUnitPrice", "taxRate", "amount", "taxAmount", "priceTaxTotal", "customerMaterialCode",
                "customerOrderNo", "lineRemark", "planDeliveryDate", "stockOnHand", "stockReserved",
                "stockAvailable", "stockInTransit"
            ));
    }

    private SourceQuerySpec deliveryNoticeSpec() {
        return new SourceQuerySpec("""
            SELECT dn.bill_no AS "billNo", %s AS "customerPoNo",
                   c.code AS "customerCode",
                   c.name AS customer,
                   to_char(dn.bill_date, 'YYYY-MM-DD') AS "billDate",
                   dn.currency,
                   dn.department,
                   dn.owner_name AS "ownerName",
                   l.line_no AS "lineNo",
                   dn.id AS "sourceNoticeId",l.id AS "noticeLineId",dn.version AS "sourceVersion",
                   l.picking_qty AS "pickingQty",l.packed_qty AS "packedQty",l.carton_count AS "cartonCount",l.shipping_mark AS "shippingMark",
                   l.source_order_no AS "sourceOrderNo",
                   l.source_line_no AS "sourceLineNo",
                   l.product_id::text AS "productId",
                   COALESCE(l.product_code_snapshot, p.code) AS "productCode",
                   COALESCE(l.product_name_snapshot, p.name) AS "productName",
                   COALESCE(l.product_spec_snapshot, p.spec, '') AS spec,
                   COALESCE(l.product_unit_snapshot, p.unit, '') AS unit,
                   trim_scale(COALESCE(l.net_weight_snapshot, p.net_weight))::text AS "netWeight",
                   trim_scale(COALESCE(l.gross_weight_snapshot, p.gross_weight))::text AS "grossWeight",
                   w.code AS "warehouseCode",
                   l.qty AS "sourceQty",
                   COALESCE(out_qty.shipped_qty, 0) AS "shippedQty",
                   (l.picking_qty+l.packed_qty) AS "remainingQty",
                   l.currency_code AS "currencyCode", l.exchange_rate AS "exchangeRate", l.fx_status AS "fxStatus",
                   l.base_amount AS "baseAmount", l.base_net_amount AS "baseNetAmount", l.base_tax_amount AS "baseTaxAmount",
                   l.partner_mapping_id AS "partnerMappingId", l.partner_material_code AS "partnerMaterialCode",
                   l.partner_material_name AS "partnerMaterialName", l.tax_included AS "taxIncluded",
                   l.original_unit_price AS "originalUnitPrice", l.price_source AS "priceSource", l.price_version AS "priceVersion",
                   l.unit_price AS "unitPrice",
                   CASE WHEN l.tax_included THEN l.original_unit_price ELSE round(l.unit_price * (1 + COALESCE(l.tax_rate, 0) / 100), 6) END AS "taxInclusiveUnitPrice",
                   l.tax_rate AS "taxRate",
                   l.amount,
                   l.tax_amount AS "taxAmount",
                   l.price_tax_total AS "priceTaxTotal",
                   COALESCE(l.customer_material_code, '') AS "customerMaterialCode",
                   COALESCE(l.customer_order_no, '') AS "customerOrderNo",
                   COALESCE(l.line_remark, '') AS "lineRemark",
                   to_char(l.plan_delivery_date, 'YYYY-MM-DD') AS "planDeliveryDate",
                   COALESCE(b.qty_on_hand, 0) AS "stockOnHand",
                   COALESCE(b.qty_reserved, 0) AS "stockReserved",
                   COALESCE(b.qty_available, 0) AS "stockAvailable",
                   COALESCE(it.qty, 0) AS "stockInTransit"
            FROM delivery_notice dn
            JOIN md_customer c ON c.id = dn.customer_id
            JOIN delivery_notice_line l ON l.bill_id = dn.id
            JOIN md_product p ON p.id = l.product_id
            JOIN md_warehouse w ON w.id = l.warehouse_id
            LEFT JOIN inv_stock_balance b ON b.product_id = l.product_id AND b.warehouse_id = l.warehouse_id
            LEFT JOIN (
                SELECT pol.product_id, pol.warehouse_id,
                       SUM(GREATEST(0, pol.qty - pol.received_qty)) AS qty
                FROM purchase_order_line pol
                JOIN purchase_order po ON po.id = pol.order_id
                WHERE po.status = 'AUDITED'
                  AND pol.qty > pol.received_qty
                GROUP BY pol.product_id, pol.warehouse_id
            ) it ON it.product_id = l.product_id AND it.warehouse_id = l.warehouse_id
            LEFT JOIN (
                SELECT source_delivery_notice_no, source_delivery_line_no, SUM(qty) AS shipped_qty
                FROM sales_out_line sol
                JOIN sales_out so ON so.id = sol.bill_id
                WHERE so.status IN ('AUDITED','RED_REVERSED')
                GROUP BY source_delivery_notice_no, source_delivery_line_no
            ) out_qty ON out_qty.source_delivery_notice_no = dn.bill_no AND out_qty.source_delivery_line_no = l.line_no
            WHERE dn.status = 'AUDITED'
              AND dn.close_status='OPEN' AND dn.frozen_status='NORMAL' AND NOT l.line_closed AND l.line_frozen_status='NORMAL'
              AND (l.picking_qty+l.packed_qty) > 0
            """.formatted(CustomerPo.NOTICE), List.of(), sourceFields(
                "customerPoNo",
                "billNo", "customerCode", "customer", "billDate", "currency", "department", "ownerName",
                "sourceNoticeId","noticeLineId","sourceVersion","pickingQty","packedQty","cartonCount","shippingMark",
                "lineNo", "sourceOrderNo", "sourceLineNo", "productId", "productCode", "productName", "spec",
                "unit", "netWeight", "grossWeight", "warehouseCode", "sourceQty", "shippedQty", "remainingQty",
                "unitPrice", "taxInclusiveUnitPrice", "taxRate", "amount", "taxAmount", "priceTaxTotal", "customerMaterialCode", "customerOrderNo", "lineRemark",
                "planDeliveryDate", "stockOnHand", "stockReserved", "stockAvailable", "stockInTransit"
            ));
    }

    private SourceQuerySpec salesOutReturnSpec() {
        return new SourceQuerySpec("""
            SELECT so.bill_no AS "billNo", %s AS "customerPoNo",
                   so.bill_no AS "sourceOutNo",
                   l.line_no AS "lineNo",
                   l.line_no AS "sourceLineNo",
                   l.id::text AS "sourceOutLineId",
                   c.id::text AS "customerId",
                   c.code AS "customerCode",
                   c.name AS customer,
                   to_char(so.bill_date, 'YYYY-MM-DD') AS "billDate",
                   so.currency,
                   l.product_id::text AS "productId",
                   COALESCE(l.product_code_snapshot, p.code) AS "productCode",
                   COALESCE(l.product_name_snapshot, p.name) AS "productName",
                   COALESCE(l.product_spec_snapshot, p.spec, '') AS spec,
                   COALESCE(l.product_unit_snapshot, p.unit, '') AS unit,
                   trim_scale(COALESCE(l.net_weight_snapshot, p.net_weight))::text AS "netWeight",
                   trim_scale(COALESCE(l.gross_weight_snapshot, p.gross_weight))::text AS "grossWeight",
                   l.warehouse_id::text AS "warehouseId",
                   w.code AS "warehouseCode",
                   w.name AS warehouse,
                   l.qty AS "sourceQty",
                   COALESCE(returned.returned_qty, 0) AS "returnedQty",
                   GREATEST(0, l.qty - COALESCE(returned.returned_qty, 0)) AS "remainingQty",
                   l.currency_code AS "currencyCode", l.exchange_rate AS "exchangeRate", l.fx_status AS "fxStatus",
                   l.base_amount AS "baseAmount", l.base_net_amount AS "baseNetAmount", l.base_tax_amount AS "baseTaxAmount",
                   l.partner_mapping_id AS "partnerMappingId", l.partner_material_code AS "partnerMaterialCode",
                   l.partner_material_name AS "partnerMaterialName", l.tax_included AS "taxIncluded",
                   l.original_unit_price AS "originalUnitPrice", l.price_source AS "priceSource", l.price_version AS "priceVersion",
                   l.unit_price AS "unitPrice",
                   CASE WHEN l.tax_included THEN l.original_unit_price ELSE round(l.unit_price * (1 + COALESCE(l.tax_rate, 0) / 100), 6) END AS "taxInclusiveUnitPrice",
                   COALESCE(l.tax_rate, 0) AS "taxRate",
                   COALESCE(l.line_remark, '') AS "lineRemark"
            FROM sales_out so
            JOIN sales_out_line l ON l.bill_id = so.id
            JOIN md_customer c ON c.id = so.customer_id
            JOIN md_product p ON p.id = l.product_id
            JOIN md_warehouse w ON w.id = l.warehouse_id
            LEFT JOIN (
                SELECT return_line.source_out_line_id,
                       SUM(return_line.qty) AS returned_qty
                FROM sales_return_line return_line
                JOIN sales_return return_bill ON return_bill.id = return_line.bill_id
                WHERE return_bill.status = 'AUDITED'
                GROUP BY return_line.source_out_line_id
            ) returned ON returned.source_out_line_id = l.id
            WHERE so.status = 'AUDITED'
              AND so.red_source_bill_id IS NULL
              AND l.qty > 0
              AND NOT EXISTS (
                  SELECT 1
                  FROM sales_out red
                  WHERE red.red_source_bill_id = so.id
                    AND red.status <> 'VOID'
              )
              AND GREATEST(0, l.qty - COALESCE(returned.returned_qty, 0)) > 0
            """.formatted(CustomerPo.OUT), List.of(), sourceFields(
                "customerPoNo",
                "billNo", "sourceOutNo", "lineNo", "sourceLineNo", "sourceOutLineId", "customerId", "customerCode", "customer",
                "billDate", "currency", "productId", "productCode", "productName", "spec", "unit", "netWeight", "grossWeight",
                "warehouseId", "warehouseCode", "warehouse", "sourceQty", "returnedQty", "remainingQty", "unitPrice",
                "taxInclusiveUnitPrice", "taxRate", "lineRemark"
            ));
    }

    private SourceQuerySpec purchaseRequisitionSpec() {
        var context=org.springframework.web.context.request.RequestContextHolder.getRequestAttributes();
        String editing=context instanceof org.springframework.web.context.request.ServletRequestAttributes attrs
            ? attrs.getRequest().getParameter("editingBillNo") : null;
        return new SourceQuerySpec("""
            SELECT pr.bill_no AS "billNo", pr.version, l.id::text AS "sourceRequisitionLineId",
                   l.id AS "requisitionLineId",pr.version AS "requisitionVersion",l.unit_price IS NULL AS "unpriced",
                   l.supplier_id AS "supplierId",l.warehouse_id AS "warehouseId",
                   coalesce((SELECT sum(d.qty) FROM purchase_order_line d JOIN purchase_order o ON o.id=d.order_id
                     WHERE o.status='DRAFT' AND o.bill_no IS DISTINCT FROM ?::text AND (d.source_requisition_line_id=l.id OR
                       (d.source_requisition_line_id IS NULL AND d.source_requisition_no=pr.bill_no AND d.source_requisition_line_no=l.line_no))),0) AS "inFlightDraftQty",
                   COALESCE(l.supplier_code_snapshot, pr.supplier_code_snapshot, s.code) AS "supplierCode",
                   COALESCE(l.supplier_name_snapshot, pr.supplier_name_snapshot, s.name) AS supplier,
                   to_char(pr.bill_date, 'YYYY-MM-DD') AS "billDate",
                   pr.department,
                   pr.owner_name AS "ownerName",
                   l.line_no AS "lineNo",
                   l.product_id::text AS "productId",
                   COALESCE(l.product_code_snapshot, p.code) AS "productCode",
                   COALESCE(l.product_name_snapshot, p.name) AS "productName",
                   COALESCE(l.product_spec_snapshot, p.spec, '') AS spec,
                   COALESCE(l.product_unit_snapshot, p.unit, '') AS unit,
                   trim_scale(COALESCE(l.net_weight_snapshot, p.net_weight))::text AS "netWeight",
                   trim_scale(COALESCE(l.gross_weight_snapshot, p.gross_weight))::text AS "grossWeight",
                   COALESCE(w.code, '') AS "warehouseCode",
                   l.qty AS "sourceQty",
                   COALESCE(l.ordered_qty, 0) AS "receivedQty",
                   GREATEST(0, l.qty - COALESCE(l.ordered_qty, 0) - COALESCE(l.planned_qty, 0)) AS "remainingQty",
                   COALESCE(l.supplier_material_code, '') AS "supplierMaterialCode",
                   l.currency_code AS "currencyCode", l.exchange_rate AS "exchangeRate", l.fx_status AS "fxStatus",
                   l.base_amount AS "baseAmount", l.base_net_amount AS "baseNetAmount", l.base_tax_amount AS "baseTaxAmount",
                   l.partner_mapping_id AS "partnerMappingId", l.partner_material_code AS "partnerMaterialCode",
                   l.partner_material_name AS "partnerMaterialName", l.tax_included AS "taxIncluded",
                   l.original_unit_price AS "originalUnitPrice", l.price_source AS "priceSource", l.price_version AS "priceVersion",
                   l.unit_price AS "unitPrice",
                   CASE WHEN l.tax_included THEN l.original_unit_price ELSE round(l.unit_price * (1 + coalesce(l.tax_rate, 0) / 100), 6) END AS "taxInclusiveUnitPrice",
                   l.tax_rate AS "taxRate",
                   l.tax_amount AS "taxAmount",
                   l.price_tax_total AS "priceTaxTotal",
                   coalesce(l.line_remark,'') AS "lineRemark",
                   to_char(l.plan_delivery_date, 'YYYY-MM-DD') AS "planDeliveryDate"
            FROM purchase_requisition pr
            JOIN purchase_requisition_line l ON l.requisition_id = pr.id
            JOIN md_supplier s ON s.id = COALESCE(l.supplier_id, pr.supplier_id)
            JOIN md_product p ON p.id = l.product_id
            LEFT JOIN md_warehouse w ON w.id = l.warehouse_id
            WHERE pr.status = 'AUDITED' AND pr.source_type <> 'LEGACY_UNKNOWN'
              AND pr.fx_status='KNOWN' AND l.fx_status='KNOWN' AND pr.exchange_rate=l.exchange_rate
              AND pr.currency_code=l.currency_code AND p.enabled AND p.audit_status='AUDITED' AND p.is_purchase
              AND s.enabled AND s.audit_status='AUDITED'
              AND (l.warehouse_id IS NULL OR (w.enabled AND w.audit_status='AUDITED'))
              AND NOT EXISTS (SELECT 1 FROM purchase_plan p0 LEFT JOIN purchase_plan_line pl ON pl.plan_id=p0.id
                WHERE p0.retired_at IS NULL AND (p0.source_requisition_id=pr.id OR p0.source_requisition_no=pr.bill_no OR pl.source_requisition_line_id=l.id OR
                  (pl.source_requisition_no=pr.bill_no AND pl.source_requisition_line_no=l.line_no)))
              AND l.line_close_status = 'OPEN'
              AND l.line_frozen_status = 'NORMAL'
              AND GREATEST(0, l.qty - COALESCE(l.ordered_qty, 0) - COALESCE(l.planned_qty, 0)) > 0
            """, List.of(editing==null?"":editing), sourceFields(
                "billNo", "version", "sourceRequisitionLineId", "requisitionLineId", "requisitionVersion", "unpriced", "inFlightDraftQty", "supplierId", "warehouseId", "supplierCode", "supplier", "billDate", "department", "ownerName",
                "lineNo", "productId", "productCode", "productName", "spec", "unit", "netWeight", "grossWeight",
                "warehouseCode", "sourceQty", "receivedQty", "remainingQty", "supplierMaterialCode",
                "unitPrice", "taxInclusiveUnitPrice", "taxRate", "taxAmount", "priceTaxTotal", "lineRemark", "planDeliveryDate"
            ));
    }

    private SourceQuerySpec purchaseOrderSpec() {
        return new SourceQuerySpec("""
            SELECT po.bill_no AS "billNo", po.version,
                   s.code AS "supplierCode",
                   s.name AS supplier,
                   to_char(po.bill_date, 'YYYY-MM-DD') AS "billDate",
                   po.currency,
                   po.department,
                   po.owner_name AS "ownerName",
                   l.line_no AS "lineNo",
                   l.product_id::text AS "productId",
                   COALESCE(l.product_code_snapshot, p.code) AS "productCode",
                   COALESCE(l.product_name_snapshot, p.name) AS "productName",
                   COALESCE(l.product_spec_snapshot, p.spec, '') AS spec,
                   COALESCE(l.product_unit_snapshot, p.unit, '') AS unit,
                   trim_scale(COALESCE(l.net_weight_snapshot, p.net_weight))::text AS "netWeight",
                   trim_scale(COALESCE(l.gross_weight_snapshot, p.gross_weight))::text AS "grossWeight",
                   w.code AS "warehouseCode",
                   l.qty AS "sourceQty",
                   q.effective_received_qty AS "receivedQty",
                   q.remaining_qty AS "remainingQty", q.over_received_qty AS "overReceivedQty",
                   q.receivable_with_tolerance AS "receivableWithTolerance",
                   trim_scale(q.gross_received_qty)::text AS "grossReceivedQty",
                   trim_scale(q.total_returned_qty)::text AS "returnedQty",
                   trim_scale(q.net_received_qty)::text AS "netReceivedQty",
                   trim_scale(q.pending_review_qty)::text AS "pendingReviewQty",
                   l.line_close_status AS "lineCloseStatus",
                   l.line_frozen_status AS "lineFrozenStatus",
                   COALESCE(l.supplier_material_code, '') AS "supplierMaterialCode",
                   l.currency_code AS "currencyCode", l.exchange_rate AS "exchangeRate", l.fx_status AS "fxStatus",
                   l.base_amount AS "baseAmount", l.base_net_amount AS "baseNetAmount", l.base_tax_amount AS "baseTaxAmount",
                   l.partner_mapping_id AS "partnerMappingId", l.partner_material_code AS "partnerMaterialCode",
                   l.partner_material_name AS "partnerMaterialName", l.tax_included AS "taxIncluded",
                   l.original_unit_price AS "originalUnitPrice", l.price_source AS "priceSource", l.price_version AS "priceVersion",
                   l.unit_price AS "unitPrice",
                   CASE WHEN l.tax_included THEN l.original_unit_price ELSE round(l.unit_price * (1 + COALESCE(l.tax_rate, 0) / 100), 6) END AS "taxInclusiveUnitPrice",
                   l.tax_rate AS "taxRate",
                   l.tax_amount AS "taxAmount",
                   l.price_tax_total AS "priceTaxTotal",
                   COALESCE(l.line_remark, '') AS "lineRemark",
                   to_char(l.plan_delivery_date, 'YYYY-MM-DD') AS "planDeliveryDate"
            FROM purchase_order po
            JOIN md_supplier s ON s.id = po.supplier_id
            JOIN purchase_order_line l ON l.order_id = po.id
            JOIN md_product p ON p.id = l.product_id
            LEFT JOIN md_warehouse w ON w.id = l.warehouse_id
            JOIN (%s) q ON q.order_line_id = l.id
            WHERE po.status = 'AUDITED'
              AND po.close_status = 'OPEN'
              AND po.frozen_status = 'NORMAL'
              AND l.line_close_status = 'OPEN'
              AND l.line_frozen_status = 'NORMAL'
              AND q.receivable_with_tolerance > 0 AND NOT q.invalid_basis
            """.formatted(PurchaseOrderExecutionQuery.receiptSources()), List.of(), sourceFields(
                "billNo", "version", "supplierCode", "supplier", "billDate", "currency", "department", "ownerName",
                "lineNo", "productId", "productCode", "productName", "spec", "unit", "netWeight", "grossWeight",
                "warehouseCode", "sourceQty", "receivedQty", "remainingQty", "overReceivedQty", "receivableWithTolerance", "grossReceivedQty", "returnedQty", "netReceivedQty", "pendingReviewQty", "lineCloseStatus",
                "lineFrozenStatus", "supplierMaterialCode", "unitPrice", "taxInclusiveUnitPrice", "taxRate", "taxAmount",
                "priceTaxTotal", "lineRemark", "planDeliveryDate"
            ));
    }

    private SourceQuerySpec purchaseInSpec() {
        return new SourceQuerySpec("""
            SELECT pi.bill_no AS "billNo", pi.version,
                   s.code AS "supplierCode",
                   s.name AS supplier,
                   to_char(pi.bill_date, 'YYYY-MM-DD') AS "billDate",
                   pi.currency,
                   pi.department,
                   pi.owner_name AS "ownerName",
                   l.line_no AS "lineNo",
                   l.product_id::text AS "productId",
                   COALESCE(l.product_code_snapshot, p.code) AS "productCode",
                   COALESCE(l.product_name_snapshot, p.name) AS "productName",
                   COALESCE(l.product_spec_snapshot, p.spec, '') AS spec,
                   COALESCE(l.product_unit_snapshot, p.unit, '') AS unit,
                   trim_scale(COALESCE(l.net_weight_snapshot, p.net_weight))::text AS "netWeight",
                   trim_scale(COALESCE(l.gross_weight_snapshot, p.gross_weight))::text AS "grossWeight",
                   w.code AS "warehouseCode",
                   l.qty AS "sourceQty",
                   COALESCE(returned.returned_qty, 0) AS "returnedQty",
                   GREATEST(0, l.qty - COALESCE(returned.returned_qty, 0)) AS "remainingQty",
                   l.currency_code AS "currencyCode", l.exchange_rate AS "exchangeRate", l.fx_status AS "fxStatus",
                   l.base_amount AS "baseAmount", l.base_net_amount AS "baseNetAmount", l.base_tax_amount AS "baseTaxAmount",
                   l.partner_mapping_id AS "partnerMappingId", l.partner_material_code AS "partnerMaterialCode",
                   l.partner_material_name AS "partnerMaterialName", l.tax_included AS "taxIncluded",
                   l.original_unit_price AS "originalUnitPrice", l.price_source AS "priceSource", l.price_version AS "priceVersion",
                   l.unit_price AS "unitPrice",
                   CASE WHEN l.tax_included THEN l.original_unit_price ELSE round(l.unit_price * (1 + COALESCE(l.tax_rate, 0) / 100), 6) END AS "taxInclusiveUnitPrice",
                   l.tax_rate AS "taxRate",
                   l.tax_amount AS "taxAmount",
                   l.price_tax_total AS "priceTaxTotal",
                   COALESCE(l.line_remark, '') AS "lineRemark"
            FROM purchase_in pi
            JOIN md_supplier s ON s.id = pi.supplier_id
            JOIN purchase_in_line l ON l.bill_id = pi.id
            JOIN md_product p ON p.id = l.product_id
            JOIN md_warehouse w ON w.id = l.warehouse_id
            LEFT JOIN (
                SELECT source_in_no, source_line_no, SUM(qty) AS returned_qty
                FROM purchase_return_line prl
                JOIN purchase_return pr ON pr.id = prl.bill_id
                WHERE pr.status = 'AUDITED'
                GROUP BY source_in_no, source_line_no
            ) returned ON returned.source_in_no = pi.bill_no AND returned.source_line_no = l.line_no
            WHERE pi.status = 'AUDITED'
              AND pi.red_source_bill_id IS NULL
              AND NOT EXISTS (SELECT 1 FROM purchase_in red
                              WHERE red.red_source_bill_id = pi.id AND red.status <> 'VOID')
              AND GREATEST(0, l.qty - COALESCE(returned.returned_qty, 0)) > 0
            """, List.of(), sourceFields(
                "billNo", "version", "supplierCode", "supplier", "billDate", "currency", "department", "ownerName",
                "lineNo", "productId", "productCode", "productName", "spec", "unit", "netWeight", "grossWeight",
                "warehouseCode", "sourceQty", "returnedQty", "remainingQty", "unitPrice", "taxInclusiveUnitPrice", "taxRate",
                "taxAmount", "priceTaxTotal", "lineRemark"
            ));
    }

    private SourceQuerySpec productionTaskSpec() {
        return new SourceQuerySpec(ProductionSnapshotSql.read("""
            SELECT doc.bill_no AS "billNo",t.id::text AS "parentLineId",link.line_no AS "parentLineNo",
                   COALESCE(pl.bill_no, '') AS "planNo",
                   to_char(t.created_at, 'YYYY-MM-DD') AS "billDate",
                   {display:t.department_name_snapshot} AS department,
                   (SELECT name FROM md_production_department WHERE code=t.department_code) AS "currentDepartmentName",
                   {display:t.product_code_snapshot} AS "productCode",
                   {display:t.product_name_snapshot} AS "productName",
                   {display:t.product_spec_snapshot} AS spec,
                   {display:t.product_unit_snapshot} AS unit,
                   t.warehouse_code_snapshot AS "warehouseCode",{display:t.warehouse_name_snapshot} AS "warehouseName",
                   {current:w.name:currentWarehouseName},{current:p.name:currentProductName},
                   {display:t.bom_code_snapshot} AS "bomCode",
                   t.bom_version_no AS "bomVersionNo",
                   t.qty AS "taskQty",
                   t.completed_qty AS "completedQty",
                   GREATEST(t.qty - t.completed_qty, 0) AS "remainingProductQty",
                   SUM(s.required_qty) AS "requiredQty",
                   SUM(s.issued_qty) AS "issuedQty",
                   SUM({ordinaryRemaining}) AS "remainingQty"
            FROM production_task t JOIN production_task_parent_line link ON link.id=t.id JOIN production_task doc ON doc.id=link.task_id
            LEFT JOIN production_plan pl ON pl.id = t.plan_id
            JOIN md_product p ON p.id = t.product_id
            JOIN md_warehouse w ON w.id = t.warehouse_id
            JOIN production_task_material_snapshot s ON s.task_id = t.id AND s.issue_strategy='ISSUE'
            WHERE t.status = 'AUDITED'
              AND t.close_status = 'OPEN' AND NOT link.closed AND NOT link.frozen
              AND t.frozen_status = 'NORMAL'
              AND s.line_close_status = 'OPEN'
              AND s.line_frozen_status = 'NORMAL'
            GROUP BY doc.id,link.line_no,t.id, pl.bill_no, p.code, p.name, p.spec, p.unit, w.code, w.name
            HAVING SUM({ordinaryRemaining}) > 0
            """).replace("{ordinaryRemaining}",com.bld.erp.production.application.ProductionMaterialQuantityService.ORDINARY_REMAINING), List.of(), sourceFields(
                "billNo", "parentLineId", "parentLineNo", "planNo", "billDate", "department", "productCode", "productName", "spec", "unit",
                "warehouseCode", "warehouseName", "currentProductName", "currentWarehouseName",
                "currentDepartmentName", "bomCode", "bomVersionNo", "taskQty", "completedQty", "remainingProductQty",
                "requiredQty", "issuedQty", "remainingQty"
            ));
    }

    private SourceQuerySpec productInTaskSpec() {
        return new SourceQuerySpec(ProductionSnapshotSql.read("""
            SELECT doc.bill_no AS "billNo",t.id::text AS "parentLineId",link.line_no AS "parentLineNo",
                   COALESCE(plan.bill_no, '') AS "planNo",
                   to_char(t.created_at, 'YYYY-MM-DD') AS "billDate",
                   {display:t.department_name_snapshot} AS department,
                   (SELECT name FROM md_production_department WHERE code=t.department_code) AS "currentDepartmentName",
                   t.product_id::text AS "productId",
                   {display:t.product_code_snapshot} AS "productCode",
                   {display:t.product_name_snapshot} AS "productName",
                   {display:t.product_spec_snapshot} AS spec,
                   {display:t.product_unit_snapshot} AS unit,
                   COALESCE(t.product_line_remark_snapshot, '') AS "productLineRemark",
                   t.warehouse_code_snapshot AS "warehouseCode",{display:t.warehouse_name_snapshot} AS "warehouseName",
                   {current:warehouse.name:currentWarehouseName},{current:product.name:currentProductName},
                   {display:t.bom_code_snapshot} AS "bomCode",
                   t.bom_version_no AS "bomVersionNo",
                   t.qty AS "taskQty",
                   t.completed_qty AS "completedQty",
                   COALESCE(progress.issued_sets, 0) AS "issuedSets",
                   GREATEST(t.qty - t.completed_qty - discarded.qty, 0) AS "remainingProductQty",
                   TRUNC(GREATEST(LEAST(policy.maximum, COALESCE(progress.issued_sets, 0)) - t.completed_qty - discarded.qty, 0), 4) AS "completableQty",
                   COALESCE(progress.required_qty, 0) AS "requiredQty",
                   COALESCE(progress.issued_qty, 0) AS "issuedQty"
            FROM production_task t JOIN production_task_parent_line link ON link.id=t.id JOIN production_task doc ON doc.id=link.task_id
            CROSS JOIN LATERAL (SELECT %s AS qty) discarded
            LEFT JOIN production_plan plan ON plan.id = t.plan_id
            JOIN md_product product ON product.id = t.product_id
            JOIN md_warehouse warehouse ON warehouse.id = t.warehouse_id
            CROSS JOIN sys_business_params bp CROSS JOIN LATERAL (SELECT %3$s AS maximum) policy
            LEFT JOIN LATERAL (
                SELECT LEAST(
                           policy.maximum,
                           COALESCE(MIN(
                               CASE
                                   WHEN snapshot.required_qty > 0
                                   THEN DIV((snapshot.issued_qty-%s) * t.qty * 10000, snapshot.required_qty) * 0.0001
                               END
                           ), 0)
                       ) AS issued_sets,
                       SUM(snapshot.required_qty) AS required_qty,
                       SUM(snapshot.issued_qty) AS issued_qty
                FROM production_task_material_snapshot snapshot
                WHERE snapshot.task_id = t.id AND snapshot.issue_strategy='ISSUE'
            ) progress ON TRUE
            WHERE t.status = 'AUDITED'
              AND t.close_status = 'OPEN' AND NOT link.closed AND NOT link.frozen
              AND t.frozen_status = 'NORMAL'
              AND TRUNC(GREATEST(LEAST(policy.maximum, COALESCE(progress.issued_sets, 0)) - t.completed_qty - discarded.qty, 0), 4) > 0
            """.formatted(com.bld.erp.production.application.ProductionMaterialQuantityService.scrapSql("t"),com.bld.erp.production.application.ProductionMaterialQuantityService.lossSql("snapshot"),
                com.bld.erp.shared.application.QuantityTolerance.PRODUCTION)), List.of(), sourceFields(
                "billNo", "parentLineId", "parentLineNo", "planNo", "billDate", "department", "productId", "productCode", "productName",
                "spec", "unit", "productLineRemark", "warehouseCode", "warehouseName", "currentProductName", "currentWarehouseName",
                "currentDepartmentName", "bomCode", "bomVersionNo", "taskQty", "completedQty",
                "issuedSets", "remainingProductQty", "completableQty", "requiredQty", "issuedQty"
            ));
    }

    private SourceQuerySpec outsourcingWorkOrderReceiptSpec() {
        return new SourceQuerySpec("""
            SELECT h.bill_no AS "billNo",
                   h.supplier_code_snapshot AS "supplierCode",
                   h.supplier_name_snapshot AS "supplierName",
                   h.supplier_name_snapshot AS supplier,
                   to_char(h.created_at, 'YYYY-MM-DD') AS "billDate",
                   l.line_no AS "sourceLineNo",
                   l.line_no AS "lineNo",
                   l.product_code_snapshot AS "productCode",
                   l.product_name_snapshot AS "productName",
                   l.product_spec_snapshot AS spec,
                   COALESCE(l.product_unit_snapshot, '') AS unit,
                   l.warehouse_code_snapshot AS "warehouseCode",
                   l.qty AS "sourceQty",
                   l.received_qty AS "receivedQty",
                   l.qty - l.received_qty AS "remainingQty",
                   '' AS "lineRemark"
            FROM outsourcing_work_order h
            JOIN outsourcing_work_order_line l ON l.work_order_id = h.id
            WHERE h.status = 'AUDITED' AND h.close_status='OPEN'
              AND l.qty > l.received_qty
            """, List.of(), sourceFields(
                "billNo", "supplierCode", "supplierName", "supplier", "billDate", "sourceLineNo", "lineNo",
                "productCode", "productName", "spec", "unit", "warehouseCode", "sourceQty", "receivedQty",
                "remainingQty", "lineRemark"
            ));
    }

    private SourceQuerySpec outsourcingWorkOrderIssueSpec() {
        return new SourceQuerySpec("""
            SELECT h.bill_no AS "billNo",
                   h.supplier_code_snapshot AS "supplierCode",
                   h.supplier_name_snapshot AS "supplierName",
                   h.supplier_name_snapshot AS supplier,
                   to_char(h.created_at, 'YYYY-MM-DD') AS "billDate",
                   MIN(c.line_no) AS "sourceLineNo",
                   MIN(c.line_no) AS "lineNo",
                   l.product_code_snapshot AS "productCode",
                   l.product_name_snapshot AS "productName",
                   COALESCE(l.product_spec_snapshot, '') AS spec,
                   COALESCE(l.product_unit_snapshot, '') AS unit,
                   '' AS "warehouseCode",
                   SUM(c.required_qty) AS "sourceQty",
                   SUM(c.issued_qty) AS "issuedQty",
                   SUM(greatest(0,c.required_qty - c.issued_qty)) AS "remainingQty",
                   '' AS "lineRemark"
            FROM outsourcing_work_order h
            -- Components belong to the order, not to a particular parent line.
            -- Collapse duplicate parents and leave ambiguous parent fields blank.
            JOIN LATERAL (
                SELECT CASE WHEN count(*) = 1 THEN min(product_code_snapshot) END AS product_code_snapshot,
                       CASE WHEN count(*) = 1 THEN min(product_name_snapshot) END AS product_name_snapshot,
                       CASE WHEN count(*) = 1 THEN min(product_spec_snapshot) END AS product_spec_snapshot,
                       CASE WHEN count(*) = 1 THEN min(product_unit_snapshot) END AS product_unit_snapshot
                FROM (
                    SELECT DISTINCT product_id, product_code_snapshot, product_name_snapshot,
                                    product_spec_snapshot, product_unit_snapshot
                    FROM outsourcing_work_order_line
                    WHERE work_order_id = h.id
                ) parents
                HAVING count(*) > 0
            ) l ON TRUE
            JOIN outsourcing_work_order_component c ON c.work_order_id = h.id
            WHERE h.status = 'AUDITED'
              AND h.close_status='OPEN' AND h.supply_mode='VENDOR_POOL'
            GROUP BY h.bill_no, h.supplier_code_snapshot, h.supplier_name_snapshot,
                     l.product_code_snapshot, l.product_name_snapshot, l.product_spec_snapshot, l.product_unit_snapshot, h.created_at
            """, List.of(), sourceFields(
                "billNo", "supplierCode", "supplierName", "supplier", "billDate", "sourceLineNo", "lineNo",
                "productCode", "productName", "spec", "unit", "warehouseCode", "sourceQty", "issuedQty",
                "remainingQty", "lineRemark"
            ));
    }

    private SourceQuerySpec outsourcingReceiptSpec(String target) {
        return new SourceQuerySpec("""
            SELECT h.bill_no AS "billNo",
                   h.source_work_order_no AS "sourceBillNo",
                   h.supplier_code_snapshot AS "supplierCode",
                   h.supplier_name_snapshot AS "supplierName",
                   h.supplier_name_snapshot AS supplier,
                   to_char(h.created_at, 'YYYY-MM-DD') AS "billDate",
                   l.line_no AS "sourceLineNo",
                   l.line_no AS "lineNo",
                   l.product_code_snapshot AS "productCode",
                   l.product_name_snapshot AS "productName",
                   l.product_spec_snapshot AS spec,
                   COALESCE(l.product_unit_snapshot, '') AS unit,
                   l.warehouse_code_snapshot AS "warehouseCode",
                   l.qty AS "sourceQty",
                   l.returned_qty AS "returnedQty",
                   l.scrapped_qty AS "scrappedQty",
                   l.qty - l.returned_qty - l.scrapped_qty AS "remainingQty",
                   '' AS "lineRemark",
                   ? AS "target"
            FROM outsourcing_receipt h
            JOIN outsourcing_receipt_line l ON l.receipt_id = h.id
            WHERE h.status = 'AUDITED'
              AND l.qty > l.returned_qty + l.scrapped_qty
            """, List.of(target), sourceFields(
                "billNo", "sourceBillNo", "supplierCode", "supplierName", "supplier", "billDate", "sourceLineNo",
                "lineNo", "productCode", "productName", "spec", "unit", "warehouseCode", "sourceQty",
                "returnedQty", "scrappedQty", "remainingQty", "lineRemark", "target"
            ));
    }


}
