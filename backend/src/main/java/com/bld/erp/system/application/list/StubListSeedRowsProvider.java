package com.bld.erp.system.application.list;

import com.bld.erp.shared.application.CustomerPo;
import com.bld.erp.production.application.ProductionSnapshotSql;
import com.bld.erp.masterdata.application.FitmentReads;

import com.bld.erp.purchase.application.PurchaseOrderExecutionQuery;

import java.util.List;
import java.util.Map;

import com.bld.erp.production.application.ProductionKitQuery;
import com.bld.erp.production.application.ProductionMaterialQuantityService;
import com.bld.erp.system.security.CurrentPermissionService;
import org.springframework.http.HttpStatus;
import com.bld.erp.system.tenant.PlatformJdbc;
import com.bld.erp.system.tenant.TenantContext;
import com.bld.erp.system.tenant.TenantJdbc;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

@Component
public class StubListSeedRowsProvider implements ListSeedRowsProvider {
    private final FitmentReads fitmentReads;
    private final TenantJdbc jdbcTemplate;

    private final PlatformJdbc platform;
    private final CurrentPermissionService permissions;

    public StubListSeedRowsProvider(TenantJdbc jdbcTemplate, PlatformJdbc platform, FitmentReads fitmentReads, CurrentPermissionService permissions) {
        this.permissions=permissions;
        this.fitmentReads = fitmentReads;
        this.jdbcTemplate = jdbcTemplate;
        this.platform = platform;
    }

    public boolean platformList(String key) {
        return "role-list".equals(key) || "user-role-list".equals(key);
    }

    @com.bld.erp.system.tenant.PlatformTransactional(readOnly = true,
        isolation = org.springframework.transaction.annotation.Isolation.REPEATABLE_READ)
    public void exportPlatform(ListQueryService queries, ListQueryRequest request, ListQueryService.BatchWriter writer)
            throws java.io.IOException {
        queries.writePages(request, this, writer);
    }

    private org.springframework.jdbc.core.JdbcOperations channel(String key) {
        return platformList(key) ? platform : jdbcTemplate;
    }

    @Override
    public List<Map<String, ?>> seedRows(String listKey, String view, int pageSize) {
        var source = sourceFor(listKey, view);
        var rows = List.<Map<String, ?>>copyOf(channel(listKey).queryForList(source.sql(), source.params().toArray()));
        return source.lifecycle() ? withLifecycleColumns(rows) : rows;
    }

    @Override
    public boolean streamReport(ListQueryRequest request, ListQueryContract contract,
                                ListQuerySupport support, ListQueryService.BatchWriter writer) {
        if (!List.of("purchase-summary-report", "inventory-query-list", "stock-alert-list").contains(request.listKey()))
            return false;
        ReportListSql.query(channel(request.listKey()), sourceFor(request.listKey(), request.normalizedView()),
            request, contract, support, ListExportColumnProvider.reportColumns(request.listKey()), writer);
        return true;
    }

    @Override
    public ListQueryResult queryPage(ListQueryRequest request, ListQueryContract contract, ListQuerySupport support) {
        if ("task-track-report".equals(request.listKey())) {
            ListQueryContractRegistry.validateTracking(request, permissions.hasPermission("production.document.read"));
        }
        boolean taskList=List.of("production-task-list","production-task-form-list").contains(request.listKey());
        var source = request.exportMode() && taskList ? productionTaskRows(true)
            : sourceFor(request.listKey(), request.normalizedView());
        var result = ListSqlQuery.query(channel(request.listKey()), source, request, contract, support,
            "product-master-list".equals(request.listKey()) && fitmentReads.allowed());
        if (!request.exportMode() && taskList) {
            var parents=com.bld.erp.production.application.ProductionParents.details(jdbcTemplate,
                result.rows().stream().map(r->r.get("id").toString()).toList());
            var rows=new java.util.ArrayList<Map<String,?>>();
            for (var row:result.rows()) {
                var item=new java.util.LinkedHashMap<String,Object>(row);
                item.put("parentLines",parents.getOrDefault(row.get("id"),List.of()));
                rows.add(item);
            }
            return new ListQueryResult(result.page(),result.pageSize(),result.view(),result.sortField(),
                result.sortOrder(),result.total(),result.snapshotToken(),rows,result.totals());
        }
        if ("product-master-list".equals(request.listKey())) {
            var baseRows = source.lifecycle() ? withLifecycleColumns(result.rows()) : result.rows();
            var data = fitmentReads.summaries(baseRows.stream().map(r -> r.get("id").toString()).toList(),false);
            var rows = new java.util.ArrayList<Map<String,?>>();
            for (var row : baseRows) {
                var item = new java.util.LinkedHashMap<String,Object>(row);
                item.putAll(data.getOrDefault(row.get("id"),Map.of()));
                rows.add(item);
            }
            return new ListQueryResult(result.page(),result.pageSize(),result.view(),result.sortField(),
                result.sortOrder(),result.total(),result.snapshotToken(),rows,result.totals());
        }
        // Only numeric SQL projections may become signed CSV numbers. Keep the
        // list JSON decimal strings and supplier-controlled text unchanged.
        if (request.exportMode() && List.of("purchase-in-list","purchase-in-form-list",
                "sales-out-list","sales-out-form-list","stock-count-list","stock-count-form-list").contains(request.listKey())) {
            var typed = new java.util.ArrayList<Map<String,?>>();
            for (var row : result.rows()) {
                var copy = new java.util.LinkedHashMap<String,Object>(row);
                for (String field : List.of("qty","amount","priceTaxTotal","unitPrice","taxInclusiveUnitPrice","taxAmount",
                        "diffQty","diffAmount","systemQty","countedQty","baseAmount","baseNetAmount","baseTaxAmount")) {
                    if (copy.get(field) instanceof String text && com.bld.erp.shared.application.CsvSafety.isDecimal(text))
                        copy.put(field,new java.math.BigDecimal(text));
                }
                typed.add(copy);
            }
            return new ListQueryResult(result.page(), result.pageSize(), result.view(), result.sortField(),
                result.sortOrder(), result.total(), source.lifecycle() ? withLifecycleColumns(typed) : typed);
        }
        if (!ListExportColumnProvider.reportColumns(request.listKey()).isEmpty()) return result;
        return new ListQueryResult(result.page(), result.pageSize(), result.view(), result.sortField(),
            result.sortOrder(), result.total(), source.lifecycle() ? withLifecycleColumns(result.rows()) : result.rows());
    }

    private ListSqlQuery.Source source(String sql, Object... params) {
        return new ListSqlQuery.Source(sql, java.util.Arrays.asList(params), false);
    }

    private String normalizedView(String view) {
        return "detail".equalsIgnoreCase(view) ? "detail" : "header";
    }

    private ListSqlQuery.Source sourceFor(String listKey, String view) {
        if (List.of("purchase-summary-report", "purchase-in-list", "purchase-in-form-list",
                "purchase-return-list", "purchase-return-form-list", "purchase-requisition-list", "purchase-order-form-list", "material-issue-list",
                "material-issue-form-list", "product-in-list", "product-in-form-list",
                "bom-list", "production-plan-list", "kit-analysis-list", "production-task-list",
                "production-task-form-list", "task-track-report").contains(listKey)) {
            TenantContext.requireTenant();
        }
        if (listKey.startsWith("outsourcing-")) TenantContext.requireTenant();
        if ("detail".equals(normalizedView(view))) {
            var detailRows = documentDetailRows(listKey);
            if (detailRows != null && Boolean.TRUE.equals(jdbcTemplate.queryForObject(
                "SELECT EXISTS (SELECT 1 FROM (" + detailRows.sql() + ") detail LIMIT 1)",
                Boolean.class, detailRows.params().toArray()))) {
                return detailRows;
            }
        }
        var rows = switch (listKey) {
            case "product-master-selector" -> productCandidates();
            case "product-master-list" -> realProductRows();
            case "product-name-list" -> realProductNameRows();
            case "product-category-list" -> realProductCategoryRows();
            case "unit-master-list" -> realUnitRows();
            case "customer-master-list" -> realCustomerRows();
            case "supplier-master-list" -> realSupplierRows(false);
            case "supplier-master-selector" -> realSupplierRows(true);
            case "warehouse-master-list" -> realWarehouseRows();
            case "customer-master-selector" -> candidates(realCustomerRows(), """
                id AS id, code, name, "defaultCurrencyCode"
                """);
            case "warehouse-master-selector" -> candidates(realWarehouseRows(), """
                id AS id, code, name, "warehouseType"
                """);
            case "unit-master-selector" -> candidates(realUnitRows(), """
                id AS id, code, name, "decimalPlaces"
                """);
            case "production-department-selector" -> candidates(realProductionDepartmentRows(), """
                id AS id, code, name
                """);
            case "product-name-selector" -> candidates(realProductNameRows(), """
                id AS id, code, name, "categoryIds", "isUniversal"
                """);
            case "product-category-selector" -> candidates(realProductCategoryRows(), """
                id AS id, code, name, "parentCode", "parentName", "sortNo", "defaultCatalogVisible", "defaultUnitCode", "defaultWarehouseCode", "defaultIsPurchase", "defaultIsSale", "defaultIsInventory", "defaultIsProduce", "defaultIsSubcontract"
                """);
            case "employee-master-list" -> employeeRows(false);
            case "employee-master-selector" -> employeeRows(true);
            case "financial-account-master-list" -> financialAccountRows(false);
            case "financial-account-master-selector" -> financialAccountRows(true);
            case "financial-account-settlement-selector" -> financialSettlementAccountRows();
            case "production-department-list" -> realProductionDepartmentRows();
            case "sales-quote-form-list" -> salesQuoteRows();
            case "purchase-requisition-list" -> purchaseRequisitionRows();
            case "purchase-order-form-list" -> purchaseOrderRows();
            case "delivery-notice-form-list" -> deliveryNoticeRows();
            case "purchase-in-list", "purchase-in-form-list" -> purchaseInRows();
            case "purchase-return-list", "purchase-return-form-list" -> purchaseReturnRows();
            case "purchase-summary-report" -> purchaseSummaryRows();
            case "sales-out-list", "sales-out-form-list" -> salesOutRows();
            case "sales-return-form-list" -> salesReturnRows();
            case "other-in-list", "other-in-form-list" -> otherStockInRows();
            case "other-out-list", "other-out-form-list" -> otherStockOutRows();
            case "stock-transfer-list", "stock-transfer-form-list" -> stockTransferRows();
            case "stock-count-list", "stock-count-form-list" -> stockCountRows();
            case "stock-count-gain-list", "stock-count-gain-form-list" -> stockCountDiffRows("stock_count_gain", "stock_count_gain_line");
            case "stock-count-loss-list", "stock-count-loss-form-list" -> stockCountDiffRows("stock_count_loss", "stock_count_loss_line");
            case "inventory-query-list" -> realInventoryRows();
            case "stock-alert-list" -> stockAlertRows();
            case "bom-list" -> bomRows();
            case "production-plan-list" -> productionPlanRows();
            case "kit-analysis-list" -> kitAnalysisRows();
            case "production-task-list", "production-task-form-list", "task-track-report" -> productionTaskRows("task-track-report".equals(listKey));
            case "material-issue-list", "material-issue-form-list" -> materialIssueRows();
            case "product-in-list", "product-in-form-list" -> productInRows();
            case "outsourcing-work-order-list" -> outsourcingWorkOrderRows();
            case "outsourcing-issue-list" -> outsourcingIssueRows();
            case "outsourcing-receipt-list" -> outsourcingReceiptRows();
            case "outsourcing-return-list" -> outsourcingReturnRows();
            case "outsourcing-scrap-list" -> outsourcingScrapRows();
            case "role-list", "user-role-list" -> roleRows();
            default -> throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Unknown list key: " + listKey);
        };
        return rows.withLifecycle(!isStockCountHeader(listKey) && !listKey.endsWith("-selector"));
    }

    private boolean isStockCountHeader(String listKey) {
        return "stock-count-list".equals(listKey)
            || "stock-count-form-list".equals(listKey)
            || "stock-count-gain-list".equals(listKey)
            || "stock-count-gain-form-list".equals(listKey)
            || "stock-count-loss-list".equals(listKey)
            || "stock-count-loss-form-list".equals(listKey);
    }

    private ListSqlQuery.Source stockCountRows() {
        return source("""
            SELECT to_char(b.bill_date, 'YYYY-MM-DD') AS "billDate",
                   b.bill_no AS "billNo",
                   b.business_type AS "businessType",
                   CASE
                       WHEN b.status = 'DRAFT' THEN '草稿'
                       WHEN b.status = 'REVERSED' THEN '已反审核'
                       WHEN b.status = 'VOID' THEN '已作废'
                       ELSE '已审核'
                   END AS status,
                   COALESCE(b.department, '') AS department,
                   COALESCE(line.product_code_snapshot, product.code) AS "productCode",
                   COALESCE(line.product_name_snapshot, product.name) AS "productName",
                   warehouse.name AS warehouse,
                   COALESCE(line.product_unit_snapshot, product.unit, '') AS unit,
                   COALESCE(trim_scale(COALESCE(line.net_weight_snapshot, product.net_weight))::text, '') AS "netWeight",
                   COALESCE(trim_scale(COALESCE(line.gross_weight_snapshot, product.gross_weight))::text, '') AS "grossWeight",
                   trim(to_char(line.system_qty, 'FM9999999990.####')) AS "systemQty",
                   trim(to_char(line.counted_qty, 'FM9999999990.####')) AS "countedQty",
                   trim_scale(line.diff_qty)::text AS "diffQty"
            FROM stock_count b
            JOIN LATERAL (
                SELECT candidate.*
                FROM stock_count_line candidate
                WHERE candidate.bill_id = b.id
                ORDER BY candidate.line_no
                LIMIT 1
            ) line ON TRUE
            JOIN md_product product ON product.id = line.product_id
            JOIN md_warehouse warehouse ON warehouse.id = line.warehouse_id
            ORDER BY b.updated_at DESC
            """);
    }

    private ListSqlQuery.Source stockCountDiffRows(String headerTable, String lineTable) {
        return source("""
            SELECT to_char(b.bill_date, 'YYYY-MM-DD') AS "billDate",
                   b.bill_no AS "billNo",
                   COALESCE(source.bill_no, '') AS "sourceBillNo",
                   CASE
                       WHEN b.status = 'DRAFT' THEN '草稿'
                       WHEN b.status = 'REVERSED' THEN '已反审核'
                       WHEN b.status = 'VOID' THEN '已作废'
                       ELSE '已审核'
                   END AS status,
                   COALESCE(line.product_code_snapshot, product.code) AS "productCode",
                   COALESCE(line.product_name_snapshot, product.name) AS "productName",
                   warehouse.name AS warehouse,
                   COALESCE(line.product_unit_snapshot, product.unit, '') AS unit,
                   COALESCE(trim_scale(COALESCE(line.net_weight_snapshot, product.net_weight))::text, '') AS "netWeight",
                   COALESCE(trim_scale(COALESCE(line.gross_weight_snapshot, product.gross_weight))::text, '') AS "grossWeight",
                   trim(to_char(line.qty, 'FM9999999990.####')) AS qty,
                   trim(to_char(line.amount, 'FM9999999990.00')) AS amount
            FROM %s b
            JOIN LATERAL (
                SELECT candidate.*
                FROM %s candidate
                WHERE candidate.bill_id = b.id
                ORDER BY candidate.line_no
                LIMIT 1
            ) line ON TRUE
            JOIN md_product product ON product.id = line.product_id
            JOIN md_warehouse warehouse ON warehouse.id = line.warehouse_id
            LEFT JOIN stock_count source ON source.id = COALESCE(line.source_bill_id, b.source_bill_id)
            ORDER BY b.updated_at DESC
            """.formatted(headerTable, lineTable));
    }

    private List<Map<String, ?>> withLifecycleColumns(List<Map<String, ?>> rows) {
        return rows.stream()
            .<Map<String, ?>>map(row -> {
                var copy = new java.util.LinkedHashMap<String, Object>(row);
                copy.putIfAbsent("auditStatus", auditStatusLabel(copy.get("statusCode"), copy.get("status")));
                copy.putIfAbsent("closeStatusLabel", closeStatusLabel(copy.get("closeStatus")));
                copy.putIfAbsent("frozenStatusLabel", frozenStatusLabel(copy.get("frozenStatus")));
                copy.putIfAbsent("voidStatus", voidStatusLabel(copy.get("statusCode"), copy.get("status")));
                return copy;
            })
            .toList();
    }

    private String auditStatusLabel(Object statusCodeValue, Object statusValue) {
        var statusCode = stringValue(statusCodeValue);
        var status = stringValue(statusValue);
        if ("VOID".equals(statusCode) || "已作废".equals(status)) {
            return "已作废";
        }
        if ("DRAFT".equals(statusCode) || "草稿".equals(status)) {
            return "未审核";
        }
        if ("REVERSED".equals(statusCode) || "已反审核".equals(status)) {
            return "已反审核";
        }
        if ("RED_REVERSED".equals(statusCode) || "已红冲".equals(status)) {
            return "已红冲";
        }
        if ("AUDITED".equals(statusCode)) {
            return "已审核";
        }
        if ("已审核".equals(status) || "未领料".equals(status) || "部分领料".equals(status) || "完全领料".equals(status) || "已完工".equals(status) || "已关闭".equals(status) || "已冻结".equals(status)) {
            return "已审核";
        }
        return status.isBlank() ? "" : status;
    }

    private String closeStatusLabel(Object value) {
        var status = stringValue(value);
        if ("CLOSED".equals(status) || "已关闭".equals(status)) {
            return "已关闭";
        }
        if ("PART_CLOSED".equals(status)) {
            return "部分关闭";
        }
        if ("OPEN".equals(status) || status.isBlank()) {
            return "未关闭";
        }
        return status;
    }

    private String frozenStatusLabel(Object value) {
        var status = stringValue(value);
        if ("FROZEN".equals(status) || "已冻结".equals(status)) {
            return "已冻结";
        }
        if ("NORMAL".equals(status) || status.isBlank()) {
            return "未冻结";
        }
        return status;
    }

    private String voidStatusLabel(Object statusCodeValue, Object statusValue) {
        return "VOID".equals(stringValue(statusCodeValue)) || "已作废".equals(stringValue(statusValue)) ? "已作废" : "未作废";
    }

    private String stringValue(Object value) {
        return value == null ? "" : value.toString();
    }

    private ListSqlQuery.Source documentDetailRows(String listKey) {
        return switch (listKey) {
            case "sales-quote-form-list" -> queryDetailRows("""
                SELECT concat(sq.id::text, '-', l.line_no) AS id, sq.version,
                       sq.bill_no AS "billNo",
                       c.code AS "customerCode",
                       COALESCE(l.partner_material_code,l.customer_material_code, '') AS "customerMaterialCode",
                       COALESCE(l.customer_order_no, '') AS "customerOrderNo",
                       to_char(sq.bill_date, 'YYYY-MM-DD') AS "billDate",
                       to_char(l.plan_delivery_date, 'YYYY-MM-DD') AS "planDeliveryDate",
                       c.name AS partner,
                       CASE WHEN sq.status = 'DRAFT' THEN '草稿' WHEN sq.status = 'VOID' THEN '已作废' ELSE '已审核' END AS status,
                       l.line_no AS "lineNo",
                       COALESCE(l.product_code_snapshot, p.code) AS "productCode",
                       COALESCE(l.product_name_snapshot, p.name) AS "productName",
                       COALESCE(l.product_spec_snapshot, p.spec, '') AS spec,
                   COALESCE(l.product_unit_snapshot, p.unit, '') AS unit,
                   trim_scale(COALESCE(l.net_weight_snapshot, p.net_weight))::text AS "netWeight",
                   trim_scale(COALESCE(l.gross_weight_snapshot, p.gross_weight))::text AS "grossWeight",
                       COALESCE(w.name, '') AS warehouse,
                       trim(to_char(COALESCE(l.qty, 0), 'FM9999999990.####')) AS qty,
                       l.currency_code AS currency, l.currency_code AS "currencyCode", l.exchange_rate AS "exchangeRate", l.fx_status AS "fxStatus",
                       l.base_amount AS "baseAmount", l.base_net_amount AS "baseNetAmount", l.base_tax_amount AS "baseTaxAmount",
                       l.partner_mapping_id AS "partnerMappingId", l.partner_material_code AS "partnerMaterialCode",
                       l.partner_material_name AS "partnerMaterialName", l.tax_included AS "taxIncluded",
                       l.original_unit_price AS "originalUnitPrice", l.price_source AS "priceSource", l.price_version AS "priceVersion",
                       trim_scale(l.unit_price)::text AS "unitPrice",
                       trim(to_char(COALESCE(l.tax_rate, 13), 'FM9999999990.####')) AS "taxRate",
                       trim(to_char(l.amount, 'FM9999999990.00')) AS amount,
                       trim(to_char(l.price_tax_total, 'FM9999999990.00')) AS "priceTaxTotal",
                       COALESCE(l.line_remark, '') AS "lineRemark",
                       '' AS "sourceBillNo",
                       '' AS "sourceLineNo"
                FROM sales_quote sq
                JOIN sales_quote_line l ON l.quote_id = sq.id
                JOIN md_customer c ON c.id = sq.customer_id
                JOIN md_product p ON p.id = l.product_id
                LEFT JOIN md_warehouse w ON w.id = l.warehouse_id
                ORDER BY sq.updated_at DESC, l.line_no
                """);
            case "sales-order-form-list" -> queryDetailRows("""
                SELECT concat(so.id::text, '-', l.line_no) AS id,
                       so.bill_no AS "billNo", l.customer_po_no AS "customerPoNo",
                       c.code AS "customerCode",
                       COALESCE(l.partner_material_code,l.customer_material_code, '') AS "customerMaterialCode",
                       COALESCE(l.customer_order_no, '') AS "customerOrderNo",
                       to_char(so.bill_date, 'YYYY-MM-DD') AS "billDate",
                       to_char(l.plan_delivery_date, 'YYYY-MM-DD') AS "planDeliveryDate",
                       c.name AS partner,
                       CASE WHEN so.status = 'DRAFT' THEN '草稿' WHEN so.status = 'VOID' THEN '已作废' ELSE '已审核' END AS status,
                       so.close_status AS "closeStatus",
                       so.close_mode AS "closeMode",
                       CASE
                           WHEN so.close_status = 'OPEN' THEN '未关闭'
                           WHEN so.close_status = 'CLOSED' AND so.close_mode = 'AUTO' THEN '自动关闭'
                           WHEN so.close_status = 'CLOSED' AND so.close_mode = 'MANUAL' THEN '手动关闭'
                           WHEN so.close_status = 'CLOSED' THEN '历史已关闭'
                           ELSE COALESCE(so.close_status, '')
                       END AS "closeStatusLabel",
                       so.frozen_status AS "frozenStatus",
                       CASE WHEN so.frozen_status = 'FROZEN' THEN '已冻结' ELSE '正常' END AS "frozenStatusLabel",
                       l.line_no AS "lineNo",
                       COALESCE(l.product_code_snapshot, p.code) AS "productCode",
                       COALESCE(l.product_name_snapshot, p.name) AS "productName",
                       COALESCE(l.product_spec_snapshot, p.spec, '') AS spec,
                   COALESCE(l.product_unit_snapshot, p.unit, '') AS unit,
                   trim_scale(COALESCE(l.net_weight_snapshot, p.net_weight))::text AS "netWeight",
                   trim_scale(COALESCE(l.gross_weight_snapshot, p.gross_weight))::text AS "grossWeight",
                       COALESCE(w.name, '') AS warehouse,
                       trim(to_char(l.qty, 'FM9999999990.####')) AS qty,
                       trim(to_char(COALESCE(l.shipped_qty, 0), 'FM9999999990.####')) AS "shippedQty",
                       trim(to_char(GREATEST(0, l.qty - COALESCE(l.shipped_qty, 0)), 'FM9999999990.####')) AS "remainingQty",
                       l.currency_code AS currency, l.currency_code AS "currencyCode", l.exchange_rate AS "exchangeRate", l.fx_status AS "fxStatus",
                       l.base_amount AS "baseAmount", l.base_net_amount AS "baseNetAmount", l.base_tax_amount AS "baseTaxAmount",
                       l.partner_mapping_id AS "partnerMappingId", l.partner_material_code AS "partnerMaterialCode",
                       l.partner_material_name AS "partnerMaterialName", l.tax_included AS "taxIncluded",
                       l.original_unit_price AS "originalUnitPrice", l.price_source AS "priceSource", l.price_version AS "priceVersion",
                       trim_scale(l.unit_price)::text AS "unitPrice",
                       trim(to_char(COALESCE(l.tax_rate, 13), 'FM9999999990.####')) AS "taxRate",
                       trim(to_char(l.amount, 'FM9999999990.00')) AS amount,
                       trim(to_char(l.price_tax_total, 'FM9999999990.00')) AS "priceTaxTotal",
                       COALESCE(l.line_remark, '') AS "lineRemark",
                       '' AS "sourceBillNo",
                       '' AS "sourceLineNo"
                FROM sales_order so
                JOIN sales_order_line l ON l.order_id = so.id
                JOIN md_customer c ON c.id = so.customer_id
                JOIN md_product p ON p.id = l.product_id
                LEFT JOIN md_warehouse w ON w.id = l.warehouse_id
                ORDER BY so.updated_at DESC, l.line_no
                """);
            case "purchase-order-form-list" -> queryDetailRows("""
                SELECT concat(po.id::text, '-', l.line_no) AS id, po.id::text AS "documentId", po.version,
                       po.close_status AS "closeStatus", po.frozen_status AS "frozenStatus",
                       po.bill_no AS "billNo",
                       %s AS "pendingTodo",
                       s.code AS "supplierCode",
                       to_char(po.bill_date, 'YYYY-MM-DD') AS "billDate",
                       to_char(l.plan_delivery_date, 'YYYY-MM-DD') AS "planDeliveryDate",
                       s.name AS partner,
                       CASE WHEN po.status = 'DRAFT' THEN '草稿' WHEN po.status = 'VOID' THEN '已作废' ELSE '已审核' END AS status,
                       l.line_no AS "lineNo",
                       COALESCE(l.partner_material_code,l.supplier_material_code, '') AS "supplierMaterialCode",
                       COALESCE(l.product_code_snapshot, p.code) AS "productCode",
                       COALESCE(l.product_name_snapshot, p.name) AS "productName",
                       COALESCE(l.product_spec_snapshot, p.spec, '') AS spec,
                   COALESCE(l.product_unit_snapshot, p.unit, '') AS unit,
                   trim_scale(COALESCE(l.net_weight_snapshot, p.net_weight))::text AS "netWeight",
                   trim_scale(COALESCE(l.gross_weight_snapshot, p.gross_weight))::text AS "grossWeight",
                       COALESCE(w.name, '') AS warehouse,
                       trim(to_char(l.qty, 'FM9999999990.####')) AS qty,
                       trim_scale(q.effective_received_qty)::text AS "receivedQty",
                       trim_scale(q.remaining_qty)::text AS "remainingQty",
                       trim_scale(q.over_received_qty)::text AS "overReceivedQty",
                       trim_scale(q.receivable_with_tolerance)::text AS "receivableWithTolerance",
                       trim_scale(q.gross_received_qty)::text AS "grossReceivedQty",
                   trim_scale(q.total_returned_qty)::text AS "returnedQty",
                   trim_scale(q.net_received_qty)::text AS "netReceivedQty",
                   trim_scale(q.pending_review_qty)::text AS "pendingReviewQty",
                       l.currency_code AS currency, l.currency_code AS "currencyCode", l.exchange_rate AS "exchangeRate", l.fx_status AS "fxStatus",
                       l.base_amount AS "baseAmount", l.base_net_amount AS "baseNetAmount", l.base_tax_amount AS "baseTaxAmount",
                       l.partner_mapping_id AS "partnerMappingId", l.partner_material_code AS "partnerMaterialCode",
                       l.partner_material_name AS "partnerMaterialName", l.tax_included AS "taxIncluded",
                       l.original_unit_price AS "originalUnitPrice", l.price_source AS "priceSource", l.price_version AS "priceVersion",
                       trim_scale(l.unit_price)::text AS "unitPrice",
                       trim_scale(CASE WHEN l.tax_included THEN l.original_unit_price ELSE round(l.unit_price * (1 + COALESCE(l.tax_rate, 0) / 100), 6) END)::text AS "taxInclusiveUnitPrice",
                       trim(to_char(COALESCE(l.tax_rate, 13), 'FM9999999990.####')) AS "taxRate",
                       trim(to_char(l.amount, 'FM9999999990.00')) AS amount,
                       trim(to_char(l.price_tax_total, 'FM9999999990.00')) AS "priceTaxTotal",
                       '' AS "sourceBillNo",
                       '' AS "sourceLineNo"
                FROM purchase_order po
                JOIN purchase_order_line l ON l.order_id = po.id
                JOIN md_supplier s ON s.id = po.supplier_id
                JOIN md_product p ON p.id = l.product_id
                LEFT JOIN md_warehouse w ON w.id = l.warehouse_id
                JOIN (%s) q ON q.order_line_id = l.id
                ORDER BY po.updated_at DESC, l.line_no
                """.formatted(PendingTodoQuery.asText(PendingTodoQuery.PURCHASE_LINE), PurchaseOrderExecutionQuery.receiptSources()));
            case "sales-out-list", "sales-out-form-list" -> queryDetailRows("""
                SELECT concat(so.id::text, '-', l.line_no) AS id, so.version,
                       so.bill_no AS "billNo", %s AS "customerPoNo",
                       c.code AS "customerCode",
                       COALESCE(l.partner_material_code,l.customer_material_code, '') AS "customerMaterialCode",
                       COALESCE(l.customer_order_no, '') AS "customerOrderNo",
                       to_char(so.bill_date, 'YYYY-MM-DD') AS "billDate",
                       to_char(l.plan_delivery_date, 'YYYY-MM-DD') AS "planDeliveryDate",
                       c.name AS partner,
                       CASE
                           WHEN so.status = 'DRAFT' THEN '草稿'
                           WHEN so.status = 'REVERSED' THEN '已反审核'
                           WHEN so.status = 'RED_REVERSED' THEN '已红冲'
                           WHEN so.status = 'VOID' THEN '已作废'
                           ELSE '已审核'
                       END AS status,
                       l.line_no AS "lineNo",
                       COALESCE(l.product_code_snapshot, p.code) AS "productCode",
                       COALESCE(l.product_name_snapshot, p.name) AS "productName",
                       COALESCE(l.product_spec_snapshot, p.spec, '') AS spec,
                   COALESCE(l.product_unit_snapshot, p.unit, '') AS unit,
                   trim_scale(COALESCE(l.net_weight_snapshot, p.net_weight))::text AS "netWeight",
                   trim_scale(COALESCE(l.gross_weight_snapshot, p.gross_weight))::text AS "grossWeight",
                       w.name AS warehouse,
                       trim(to_char(l.qty, 'FM9999999990.####')) AS qty,
                       l.currency_code AS currency, l.currency_code AS "currencyCode", l.exchange_rate AS "exchangeRate", l.fx_status AS "fxStatus",
                       l.base_amount AS "baseAmount", l.base_net_amount AS "baseNetAmount", l.base_tax_amount AS "baseTaxAmount",
                       l.partner_mapping_id AS "partnerMappingId", l.partner_material_code AS "partnerMaterialCode",
                       l.partner_material_name AS "partnerMaterialName", l.tax_included AS "taxIncluded",
                       l.original_unit_price AS "originalUnitPrice", l.price_source AS "priceSource", l.price_version AS "priceVersion",
                       trim_scale(l.unit_price)::text AS "unitPrice",
                       trim(to_char(COALESCE(l.tax_rate, 13), 'FM9999999990.####')) AS "taxRate",
                       trim(to_char(l.amount, 'FM9999999990.00')) AS amount,
                       trim(to_char(l.price_tax_total, 'FM9999999990.00')) AS "priceTaxTotal",
                       COALESCE(l.line_remark, '') AS "lineRemark",
                       COALESCE(l.source_delivery_notice_no, l.source_order_no, '') AS "sourceBillNo",
                       COALESCE(l.source_delivery_line_no::text, l.source_line_no::text, '') AS "sourceLineNo"
                FROM sales_out so
                JOIN sales_out_line l ON l.bill_id = so.id
                JOIN md_customer c ON c.id = so.customer_id
                JOIN md_product p ON p.id = l.product_id
                JOIN md_warehouse w ON w.id = l.warehouse_id
                ORDER BY so.updated_at DESC, l.line_no
                """.formatted(CustomerPo.OUT));
            case "delivery-notice-form-list" -> queryDetailRows("""
                SELECT concat(dn.id::text, '-', l.line_no) AS id, dn.version,
                       dn.bill_no AS "billNo", %s AS "customerPoNo",
                       c.code AS "customerCode",
                       COALESCE(l.partner_material_code,l.customer_material_code, '') AS "customerMaterialCode",
                       COALESCE(l.customer_order_no, '') AS "customerOrderNo",
                       to_char(dn.bill_date, 'YYYY-MM-DD') AS "billDate",
                       to_char(l.plan_delivery_date, 'YYYY-MM-DD') AS "planDeliveryDate",
                       c.name AS partner,
                       CASE
                           WHEN dn.status = 'DRAFT' THEN '草稿'
                           WHEN dn.status = 'REVERSED' THEN '已反审核'
                           WHEN dn.status = 'VOID' THEN '已作废'
                           ELSE '已审核'
                       END AS status,
                       l.line_no AS "lineNo",
                       COALESCE(l.product_code_snapshot, p.code) AS "productCode",
                       COALESCE(l.product_name_snapshot, p.name) AS "productName",
                       COALESCE(l.product_spec_snapshot, p.spec, '') AS spec,
                   COALESCE(l.product_unit_snapshot, p.unit, '') AS unit,
                   trim_scale(COALESCE(l.net_weight_snapshot, p.net_weight))::text AS "netWeight",
                   trim_scale(COALESCE(l.gross_weight_snapshot, p.gross_weight))::text AS "grossWeight",
                       w.name AS warehouse,
                       trim(to_char(l.qty, 'FM9999999990.####')) AS qty,
                       l.currency_code AS currency, l.currency_code AS "currencyCode", l.exchange_rate AS "exchangeRate", l.fx_status AS "fxStatus",
                       l.base_amount AS "baseAmount", l.base_net_amount AS "baseNetAmount", l.base_tax_amount AS "baseTaxAmount",
                       l.partner_mapping_id AS "partnerMappingId", l.partner_material_code AS "partnerMaterialCode",
                       l.partner_material_name AS "partnerMaterialName", l.tax_included AS "taxIncluded",
                       l.original_unit_price AS "originalUnitPrice", l.price_source AS "priceSource", l.price_version AS "priceVersion",
                       trim_scale(l.unit_price)::text AS "unitPrice",
                       trim(to_char(COALESCE(l.tax_rate, 13), 'FM9999999990.####')) AS "taxRate",
                       trim(to_char(l.amount, 'FM9999999990.00')) AS amount,
                       trim(to_char(l.price_tax_total, 'FM9999999990.00')) AS "priceTaxTotal",
                       COALESCE(l.line_remark, '') AS "lineRemark",
                       COALESCE(l.source_order_no, '') AS "sourceBillNo",
                       COALESCE(l.source_line_no::text, '') AS "sourceLineNo"
                FROM delivery_notice dn
                JOIN delivery_notice_line l ON l.bill_id = dn.id
                JOIN md_customer c ON c.id = dn.customer_id
                JOIN md_product p ON p.id = l.product_id
                JOIN md_warehouse w ON w.id = l.warehouse_id
                ORDER BY dn.updated_at DESC, l.line_no
                """.formatted(CustomerPo.NOTICE));
            case "purchase-in-list", "purchase-in-form-list" -> queryDetailRows("""
                SELECT concat(pi.id::text, '-', l.line_no) AS id, pi.id::text AS "documentId", pi.version,
                       pi.bill_no AS "billNo",
                       s.code AS "supplierCode",
                       to_char(pi.bill_date, 'YYYY-MM-DD') AS "billDate",
                       s.name AS partner,
                       CASE
                           WHEN pi.status = 'DRAFT' THEN '草稿'
                           WHEN pi.status = 'REVERSED' THEN '已反审核'
                           WHEN pi.status = 'RED_REVERSED' THEN '已红冲'
                           WHEN pi.status = 'VOID' THEN '已作废'
                           ELSE '已审核'
                       END AS status,
                       l.line_no AS "lineNo",
                       COALESCE(l.product_code_snapshot, p.code) AS "productCode",
                       COALESCE(l.product_name_snapshot, p.name) AS "productName",
                       COALESCE(l.product_spec_snapshot, p.spec, '') AS spec,
                   COALESCE(l.product_unit_snapshot, p.unit, '') AS unit,
                   trim_scale(COALESCE(l.net_weight_snapshot, p.net_weight))::text AS "netWeight",
                   trim_scale(COALESCE(l.gross_weight_snapshot, p.gross_weight))::text AS "grossWeight",
                       w.name AS warehouse,
                       trim(to_char(l.qty, 'FM9999999990.####')) AS qty,
                       l.currency_code AS currency, l.currency_code AS "currencyCode", l.exchange_rate AS "exchangeRate", l.fx_status AS "fxStatus",
                       l.base_amount AS "baseAmount", l.base_net_amount AS "baseNetAmount", l.base_tax_amount AS "baseTaxAmount",
                       l.partner_mapping_id AS "partnerMappingId", l.partner_material_code AS "partnerMaterialCode",
                       l.partner_material_name AS "partnerMaterialName", l.tax_included AS "taxIncluded",
                       l.original_unit_price AS "originalUnitPrice", l.price_source AS "priceSource", l.price_version AS "priceVersion",
                       trim_scale(l.unit_price)::text AS "unitPrice",
                       trim(to_char(l.amount, 'FM9999999990.00')) AS amount,
                       trim(to_char(l.price_tax_total, 'FM9999999990.00')) AS "priceTaxTotal",
                       COALESCE(l.source_order_no, '') AS "sourceBillNo",
                       COALESCE(l.source_line_no::text, '') AS "sourceLineNo"
                FROM purchase_in pi
                JOIN purchase_in_line l ON l.bill_id = pi.id
                JOIN md_supplier s ON s.id = pi.supplier_id
                JOIN md_product p ON p.id = l.product_id
                JOIN md_warehouse w ON w.id = l.warehouse_id
                ORDER BY pi.updated_at DESC, l.line_no
                """);
            case "purchase-return-list", "purchase-return-form-list" -> queryDetailRows("""
                SELECT concat(pr.id::text, '-', l.line_no) AS id, pr.id::text AS "documentId", pr.version,
                       pr.bill_no AS "billNo",
                       s.code AS "supplierCode",
                       to_char(pr.bill_date, 'YYYY-MM-DD') AS "billDate",
                       s.name AS partner,
                       CASE
                           WHEN pr.status = 'DRAFT' THEN '草稿'
                           WHEN pr.status = 'REVERSED' THEN '已反审核'
                           WHEN pr.status = 'VOID' THEN '已作废'
                           ELSE '已审核'
                       END AS status,
                       l.line_no AS "lineNo",
                       COALESCE(l.product_code_snapshot, p.code) AS "productCode",
                       COALESCE(l.product_name_snapshot, p.name) AS "productName",
                       COALESCE(l.product_spec_snapshot, p.spec, '') AS spec,
                   COALESCE(l.product_unit_snapshot, p.unit, '') AS unit,
                   trim_scale(COALESCE(l.net_weight_snapshot, p.net_weight))::text AS "netWeight",
                   trim_scale(COALESCE(l.gross_weight_snapshot, p.gross_weight))::text AS "grossWeight",
                       w.name AS warehouse,
                       trim(to_char(l.qty, 'FM9999999990.####')) AS qty,
                       l.currency_code AS currency, l.currency_code AS "currencyCode", l.exchange_rate AS "exchangeRate", l.fx_status AS "fxStatus",
                       l.base_amount AS "baseAmount", l.base_net_amount AS "baseNetAmount", l.base_tax_amount AS "baseTaxAmount",
                       l.partner_mapping_id AS "partnerMappingId", l.partner_material_code AS "partnerMaterialCode",
                       l.partner_material_name AS "partnerMaterialName", l.tax_included AS "taxIncluded",
                       l.original_unit_price AS "originalUnitPrice", l.price_source AS "priceSource", l.price_version AS "priceVersion",
                       trim_scale(l.unit_price)::text AS "unitPrice",
                       trim(to_char(l.amount, 'FM9999999990.00')) AS amount,
                       trim(to_char(l.price_tax_total, 'FM9999999990.00')) AS "priceTaxTotal",
                       COALESCE(l.source_in_no, '') AS "sourceBillNo",
                       COALESCE(l.source_line_no::text, '') AS "sourceLineNo",
                       COALESCE(l.line_remark, '') AS "lineRemark"
                FROM purchase_return pr
                JOIN purchase_return_line l ON l.bill_id = pr.id
                JOIN md_supplier s ON s.id = pr.supplier_id
                JOIN md_product p ON p.id = l.product_id
                JOIN md_warehouse w ON w.id = l.warehouse_id
                ORDER BY pr.updated_at DESC, l.line_no
                """);
            case "sales-return-form-list" -> queryDetailRows("""
                SELECT concat(sr.id::text, '-', l.line_no) AS id,
                       sr.bill_no AS "billNo", %s AS "customerPoNo",
                       c.code AS "customerCode",
                       to_char(sr.bill_date, 'YYYY-MM-DD') AS "billDate",
                       c.name AS partner,
                       CASE
                           WHEN sr.status = 'DRAFT' THEN '草稿'
                           WHEN sr.status = 'REVERSED' THEN '已反审核'
                           WHEN sr.status = 'VOID' THEN '已作废'
                           ELSE '已审核'
                       END AS status,
                       sr.status AS "statusCode",
                       sr.close_status AS "closeStatus",
                       sr.frozen_status AS "frozenStatus",
                       l.line_no AS "lineNo",
                       COALESCE(l.product_code_snapshot, p.code) AS "productCode",
                       COALESCE(l.product_name_snapshot, p.name) AS "productName",
                       COALESCE(l.product_spec_snapshot, p.spec, '') AS spec,
                       COALESCE(l.product_unit_snapshot, p.unit, '') AS unit,
                       trim_scale(COALESCE(l.net_weight_snapshot, p.net_weight))::text AS "netWeight",
                       trim_scale(COALESCE(l.gross_weight_snapshot, p.gross_weight))::text AS "grossWeight",
                       w.name AS warehouse,
                       trim_scale(l.qty)::text AS qty,
                       l.currency_code AS currency, l.currency_code AS "currencyCode", l.exchange_rate AS "exchangeRate", l.fx_status AS "fxStatus",
                       l.base_amount AS "baseAmount", l.base_net_amount AS "baseNetAmount", l.base_tax_amount AS "baseTaxAmount",
                       l.partner_mapping_id AS "partnerMappingId", l.partner_material_code AS "partnerMaterialCode",
                       l.partner_material_name AS "partnerMaterialName", l.tax_included AS "taxIncluded",
                       l.original_unit_price AS "originalUnitPrice", l.price_source AS "priceSource", l.price_version AS "priceVersion",
                       trim_scale(l.unit_price)::text AS "unitPrice",
                       trim_scale(CASE WHEN l.tax_included THEN l.original_unit_price ELSE round(l.unit_price * (1 + COALESCE(l.tax_rate, 0) / 100), 6) END)::text AS "taxInclusiveUnitPrice",
                       trim(to_char(l.amount, 'FM9999999990.00')) AS amount,
                       trim_scale(l.tax_rate)::text AS "taxRate",
                       trim(to_char(l.tax_amount, 'FM9999999990.00')) AS "taxAmount",
                       trim(to_char(l.price_tax_total, 'FM9999999990.00')) AS "priceTaxTotal",
                       l.source_out_no AS "sourceBillNo",
                       l.source_line_no AS "sourceLineNo",
                       COALESCE(l.line_remark, '') AS "lineRemark"
                FROM sales_return sr
                JOIN sales_return_line l ON l.bill_id = sr.id
                JOIN md_customer c ON c.id = sr.customer_id
                JOIN md_product p ON p.id = l.product_id
                JOIN md_warehouse w ON w.id = l.warehouse_id
                ORDER BY sr.updated_at DESC, l.line_no
                """.formatted(CustomerPo.RETURN));
            case "material-issue-list", "material-issue-form-list" -> queryDetailRows(ProductionSnapshotSql.read("""
                SELECT concat(i.id::text, '-', l.line_no) AS id,
                       i.bill_no AS "billNo",
                   l.heat_lot_no AS "heatLotNo",
                       to_char(i.created_at, 'YYYY-MM-DD') AS "billDate",
                       %1$s AS partner,
                       CASE WHEN i.status='DRAFT' THEN '草稿' WHEN i.status='VOID' THEN '已作废' WHEN i.status = 'REVERSED' THEN '已反审核' WHEN i.status = 'RED_REVERSED' THEN '已红冲' ELSE '已审核' END AS status,
                       l.line_no AS "lineNo",
                       {display:l.product_code_snapshot} AS "productCode",
                       {display:l.product_name_snapshot} AS "productName",
                       {display:l.product_spec_snapshot} AS spec,
                   {display:l.product_unit_snapshot} AS unit,
                   trim_scale(l.net_weight_snapshot)::text AS "netWeight",
                   trim_scale(l.gross_weight_snapshot)::text AS "grossWeight",
                       {display:l.warehouse_name_snapshot} AS warehouse,
                       {current:p.name:currentProductName},{current:w.name:currentWarehouseName},
                       {display:i.operator_name_snapshot} AS "ownerName",{display:i.auditor_name_snapshot} AS "auditorName",
                       {display:i.workshop_name_snapshot} AS "workshopName",
                       (SELECT name FROM md_production_department WHERE code=t.department_code) AS "currentWorkshopName",
                       i.version,i.status AS "statusCode",
                       trim(to_char(l.qty, 'FM9999999990.####')) AS qty,
                       trim(to_char(l.unit_price, 'FM9999999990.00')) AS "unitPrice",
                       trim(to_char(l.amount, 'FM9999999990.00')) AS amount,
                       COALESCE(l.line_remark, '') AS "lineRemark",
                       %1$s AS "sourceBillNo",
                       '' AS "sourceLineNo"
                FROM production_material_issue i
                JOIN production_task t ON t.id = i.task_id
                JOIN production_material_issue_line l ON l.issue_id = i.id
                JOIN md_product p ON p.id = l.product_id
                JOIN md_warehouse w ON w.id = l.warehouse_id
                ORDER BY i.created_at DESC, l.line_no
                """).formatted(com.bld.erp.production.application.ProductionParents.PUBLIC_LINE));
            case "product-in-list", "product-in-form-list" -> queryDetailRows(ProductionSnapshotSql.read("""
                SELECT concat(c.id::text, '-', l.line_no) AS id,
                       c.bill_no AS "billNo",
                   c.mold_no AS "moldNo",
                       to_char(c.created_at, 'YYYY-MM-DD') AS "billDate",
                       %1$s AS partner,
                       CASE WHEN c.status='DRAFT' THEN '草稿' WHEN c.status='VOID' THEN '已作废' WHEN c.status = 'REVERSED' THEN '已反审核' WHEN c.status = 'RED_REVERSED' THEN '已红冲' ELSE '已审核' END AS status,
                       l.line_no AS "lineNo",
                       {display:l.product_code_snapshot} AS "productCode",
                       {display:l.product_name_snapshot} AS "productName",
                       {display:l.product_spec_snapshot} AS spec,
                   {display:l.product_unit_snapshot} AS unit,
                   trim_scale(l.net_weight_snapshot)::text AS "netWeight",
                   trim_scale(l.gross_weight_snapshot)::text AS "grossWeight",
                       {display:l.warehouse_name_snapshot} AS warehouse,
                       {current:p.name:currentProductName},{current:w.name:currentWarehouseName},
                       {display:c.operator_name_snapshot} AS "ownerName",{display:c.auditor_name_snapshot} AS "auditorName",
                       {display:c.workshop_name_snapshot} AS "workshopName",
                       (SELECT name FROM md_production_department WHERE code=t.department_code) AS "currentWorkshopName",
                       c.version,c.status AS "statusCode",
                       trim(to_char(l.qty, 'FM9999999990.####')) AS qty,
                       trim(to_char(l.unit_price, 'FM9999999990.00')) AS "unitPrice",
                       trim(to_char(l.amount, 'FM9999999990.00')) AS amount,
                       COALESCE(l.line_remark, '') AS "lineRemark",
                       %1$s AS "sourceBillNo",
                       '' AS "sourceLineNo"
                FROM production_completion c
                JOIN production_task t ON t.id = c.task_id
                JOIN production_completion_line l ON l.completion_id = c.id
                JOIN md_product p ON p.id = l.product_id
                JOIN md_warehouse w ON w.id = l.warehouse_id
                ORDER BY c.created_at DESC, l.line_no
                """).formatted(com.bld.erp.production.application.ProductionParents.PUBLIC_LINE));
            case "other-in-list", "other-in-form-list" -> inventoryDetailRows("other_stock_in", "other_stock_in_line", "warehouse_id", "其他入库");
            case "other-out-list", "other-out-form-list" -> inventoryDetailRows("other_stock_out", "other_stock_out_line", "warehouse_id", "其他出库");
            case "stock-transfer-list", "stock-transfer-form-list" -> queryDetailRows("""
                SELECT concat(b.id::text, '-', l.line_no) AS id, b.version,
                       b.bill_no AS "billNo",
                       to_char(b.bill_date, 'YYYY-MM-DD') AS "billDate",
                       COALESCE(b.department, '') AS partner,
                       CASE WHEN b.status = 'DRAFT' THEN '草稿' WHEN b.status = 'REVERSED' THEN '已反审核' WHEN b.status = 'VOID' THEN '已作废' ELSE '已审核' END AS status,
                       l.line_no AS "lineNo",
                       COALESCE(l.product_code_snapshot, p.code) AS "productCode",
                       COALESCE(l.product_name_snapshot, p.name) AS "productName",
                       COALESCE(l.product_spec_snapshot, p.spec, '') AS spec,
                   COALESCE(l.product_unit_snapshot, p.unit, '') AS unit,
                   trim_scale(COALESCE(l.net_weight_snapshot, p.net_weight))::text AS "netWeight",
                   trim_scale(COALESCE(l.gross_weight_snapshot, p.gross_weight))::text AS "grossWeight",
                       concat(sw.name, ' → ', tw.name) AS warehouse,
                       trim(to_char(l.qty, 'FM9999999990.####')) AS qty,
                       trim(to_char(l.unit_price, 'FM9999999990.00')) AS "unitPrice",
                       trim(to_char(l.amount, 'FM9999999990.00')) AS amount,
                       '' AS "sourceBillNo",
                       '' AS "sourceLineNo"
                FROM stock_transfer b
                JOIN stock_transfer_line l ON l.bill_id = b.id
                JOIN md_product p ON p.id = l.product_id
                JOIN md_warehouse sw ON sw.id = l.source_warehouse_id
                JOIN md_warehouse tw ON tw.id = l.target_warehouse_id
                ORDER BY b.updated_at DESC, l.line_no
                """);
            case "stock-count-list", "stock-count-form-list" -> queryDetailRows("""
                SELECT concat(b.id::text, '-', l.line_no) AS id,
                       b.bill_no AS "billNo",
                       to_char(b.bill_date, 'YYYY-MM-DD') AS "billDate",
                       COALESCE(b.department, '') AS partner,
                       CASE WHEN b.status = 'DRAFT' THEN '草稿' WHEN b.status = 'REVERSED' THEN '已反审核' WHEN b.status = 'VOID' THEN '已作废' ELSE '已审核' END AS status,
                       l.line_no AS "lineNo",
                       COALESCE(l.product_code_snapshot, p.code) AS "productCode",
                       COALESCE(l.product_name_snapshot, p.name) AS "productName",
                       COALESCE(l.product_spec_snapshot, p.spec, '') AS spec,
                   COALESCE(l.product_unit_snapshot, p.unit, '') AS unit,
                   trim_scale(COALESCE(l.net_weight_snapshot, p.net_weight))::text AS "netWeight",
                   trim_scale(COALESCE(l.gross_weight_snapshot, p.gross_weight))::text AS "grossWeight",
                       w.name AS warehouse,
                       trim(to_char(l.counted_qty, 'FM9999999990.####')) AS qty,
                       trim(to_char(l.unit_price, 'FM9999999990.00')) AS "unitPrice",
                       trim(to_char(l.diff_qty * l.unit_price, 'FM9999999990.00')) AS amount,
                       '' AS "sourceBillNo",
                       '' AS "sourceLineNo"
                FROM stock_count b
                JOIN stock_count_line l ON l.bill_id = b.id
                JOIN md_product p ON p.id = l.product_id
                JOIN md_warehouse w ON w.id = l.warehouse_id
                ORDER BY b.updated_at DESC, l.line_no
                """);
            case "stock-count-gain-list", "stock-count-gain-form-list" -> stockCountDiffDetailRows("stock_count_gain", "stock_count_gain_line");
            case "stock-count-loss-list", "stock-count-loss-form-list" -> stockCountDiffDetailRows("stock_count_loss", "stock_count_loss_line");
            default -> null;
        };
    }

    private ListSqlQuery.Source inventoryDetailRows(String headerTable, String lineTable, String warehouseColumn, String fallbackBusinessType) {
        return queryDetailRows("""
            SELECT concat(b.id::text, '-', l.line_no) AS id,
                   b.bill_no AS "billNo",
                   to_char(b.bill_date, 'YYYY-MM-DD') AS "billDate",
                   COALESCE(b.department, b.business_type, '%s') AS partner,
                   CASE WHEN b.status = 'DRAFT' THEN '草稿' WHEN b.status = 'REVERSED' THEN '已反审核' WHEN b.status = 'VOID' THEN '已作废' ELSE '已审核' END AS status,
                   l.line_no AS "lineNo",
                   COALESCE(l.product_code_snapshot, p.code) AS "productCode",
                       COALESCE(l.product_name_snapshot, p.name) AS "productName",
                       COALESCE(l.product_spec_snapshot, p.spec, '') AS spec,
                   COALESCE(l.product_unit_snapshot, p.unit, '') AS unit,
                   trim_scale(COALESCE(l.net_weight_snapshot, p.net_weight))::text AS "netWeight",
                   trim_scale(COALESCE(l.gross_weight_snapshot, p.gross_weight))::text AS "grossWeight",
                   w.name AS warehouse,
                   trim(to_char(l.qty, 'FM9999999990.####')) AS qty,
                   trim(to_char(l.unit_price, 'FM9999999990.00')) AS "unitPrice",
                   trim(to_char(l.amount, 'FM9999999990.00')) AS amount,
                   '' AS "sourceBillNo",
                   '' AS "sourceLineNo"
            FROM %s b
            JOIN %s l ON l.bill_id = b.id
            JOIN md_product p ON p.id = l.product_id
            JOIN md_warehouse w ON w.id = l.%s
            ORDER BY b.updated_at DESC, l.line_no
            """.formatted(fallbackBusinessType, headerTable, lineTable, warehouseColumn));
    }

    private ListSqlQuery.Source stockCountDiffDetailRows(String headerTable, String lineTable) {
        return queryDetailRows("""
            SELECT concat(b.id::text, '-', l.line_no) AS id,
                   b.bill_no AS "billNo",
                   to_char(b.bill_date, 'YYYY-MM-DD') AS "billDate",
                   COALESCE(b.department, b.business_type, '') AS partner,
                   CASE WHEN b.status = 'DRAFT' THEN '草稿' WHEN b.status = 'REVERSED' THEN '已反审核' WHEN b.status = 'VOID' THEN '已作废' ELSE '已审核' END AS status,
                   l.line_no AS "lineNo",
                   COALESCE(l.product_code_snapshot, p.code) AS "productCode",
                       COALESCE(l.product_name_snapshot, p.name) AS "productName",
                       COALESCE(l.product_spec_snapshot, p.spec, '') AS spec,
                   COALESCE(l.product_unit_snapshot, p.unit, '') AS unit,
                   trim_scale(COALESCE(l.net_weight_snapshot, p.net_weight))::text AS "netWeight",
                   trim_scale(COALESCE(l.gross_weight_snapshot, p.gross_weight))::text AS "grossWeight",
                   w.name AS warehouse,
                   trim(to_char(l.qty, 'FM9999999990.####')) AS qty,
                   trim(to_char(l.unit_price, 'FM9999999990.00')) AS "unitPrice",
                   trim(to_char(l.amount, 'FM9999999990.00')) AS amount,
                   COALESCE(sc.bill_no, '') AS "sourceBillNo",
                   COALESCE(l.source_line_no::text, '') AS "sourceLineNo"
            FROM %s b
            JOIN %s l ON l.bill_id = b.id
            JOIN md_product p ON p.id = l.product_id
            JOIN md_warehouse w ON w.id = l.warehouse_id
            LEFT JOIN stock_count sc ON sc.id = l.source_bill_id
            ORDER BY b.updated_at DESC, l.line_no
            """.formatted(headerTable, lineTable));
    }

    private ListSqlQuery.Source queryDetailRows(String sql) {
        return source(sql);
    }

    private ListSqlQuery.Source productCandidates() {
        return source("""
            SELECT p.id::text AS id, p.code, p.name, coalesce(p.spec,'') AS spec, p.unit,
                   p.system_no::text AS "systemNo", trim_scale(p.net_weight)::text AS "netWeight",
                   trim_scale(p.gross_weight)::text AS "grossWeight",
                   coalesce(p.short_name,'') AS "shortName", coalesce(p.barcode,'') AS barcode,
                   coalesce(p.brand,'') AS brand, coalesce(p.oe_no,'') AS "oeNo",
                   p.category, p.product_category_id::text AS "categoryId", p.product_type AS "productType",
                   CASE WHEN p.is_purchase THEN '是' ELSE '否' END AS "isPurchase",
                   CASE WHEN p.is_sale THEN '是' ELSE '否' END AS "isSale",
                   CASE WHEN p.is_inventory THEN '是' ELSE '否' END AS "isInventory",
                   CASE WHEN p.is_produce THEN '是' ELSE '否' END AS "isProduce",
                   CASE WHEN p.is_subcontract THEN '是' ELSE '否' END AS "isSubcontract",
                   coalesce(p.default_warehouse_code,'') AS "defaultWarehouseCode",
                   coalesce(p.default_workshop,'') AS "defaultWorkshop", coalesce(d.code,'') AS "defaultWorkshopCode",
                   coalesce(p.sale_unit,p.unit) AS "saleUnit", coalesce(p.purchase_unit,p.unit) AS "purchaseUnit",
                   coalesce(p.bom_unit,p.unit) AS "bomUnit", coalesce(p.issue_warehouse_code,'') AS "issueWarehouseCode",
                   p.issue_method AS "issueMethod", trim_scale(p.tax_rate)::text AS "taxRate",
                   '启用' AS status, '已审核' AS "auditStatus", to_char(p.updated_at AT TIME ZONE (SELECT default_time_zone FROM sys_business_params WHERE id=1), 'YYYY-MM-DD HH24:MI:SS') AS "updatedAt"
            FROM md_product p LEFT JOIN md_production_department d ON d.id=p.default_workshop_id
            WHERE p.enabled AND p.audit_status='AUDITED' ORDER BY p.code
            """);
    }

    private ListSqlQuery.Source realProductRows() {
        return source("""
            SELECT id::text AS id,
                   system_no::text AS "systemNo",
                   code,
                   name,
                   COALESCE(short_name, '') AS "shortName",
                   COALESCE(barcode, '') AS barcode,
                   COALESCE(brand, '') AS brand,
                   COALESCE(spec, '') AS spec,
                   category, product_category_id::text AS "categoryId",
                   product_type AS "productType",
                   unit,
                   trim_scale(net_weight)::text AS "netWeight",
                   trim_scale(purchase_over_receipt_pct_override)::text AS "purchaseOverReceiptPctOverride",
                   trim_scale(production_over_completion_pct_override)::text AS "productionOverCompletionPctOverride",
                   trim_scale(gross_weight)::text AS "grossWeight",
                   trim_scale(unit_volume_cbm)::text AS "unitVolumeCbm",
                   COALESCE(oe_no, '') AS "oeNo",
                   COALESCE(position_name, '') AS "positionName",
                   COALESCE(surface_treatment, '') AS "surfaceTreatment",
                   CASE WHEN is_purchase THEN '是' ELSE '否' END AS "isPurchase",
                   CASE WHEN is_sale THEN '是' ELSE '否' END AS "isSale",
                   CASE WHEN is_inventory THEN '是' ELSE '否' END AS "isInventory",
                   CASE WHEN is_produce THEN '是' ELSE '否' END AS "isProduce",
                   CASE WHEN catalog_visible THEN '是' ELSE '否' END AS "catalogVisible",
                   CASE WHEN is_subcontract THEN '是' ELSE '否' END AS "isSubcontract",
                   COALESCE(default_warehouse_code, '') AS "defaultWarehouseCode",
                   COALESCE(default_workshop, '') AS "defaultWorkshop",
                   COALESCE((
                       SELECT department.code
                       FROM md_production_department department
                       WHERE department.id = md_product.default_workshop_id
                   ), '') AS "defaultWorkshopCode",
                   COALESCE(sale_unit, unit) AS "saleUnit",
                   COALESCE(purchase_unit, unit) AS "purchaseUnit",
                   COALESCE(bom_unit, unit) AS "bomUnit",
                   COALESCE(default_supplier_code, '') AS "defaultSupplierCode",
                   COALESCE(issue_warehouse_code, '') AS "issueWarehouseCode",
                   issue_method AS "issueMethod",
                   trim_scale(tax_rate)::text AS "taxRate",
                   default_sale_price::text AS "defaultSalePrice",
                   cost_price::text AS "costPrice",
                   min_sale_price::text AS "minSalePrice",
                   purchase_price::text AS "purchasePrice",
                   trim(to_char(max_purchase_price, 'FM9999999990.00')) AS "maxPurchasePrice",
                   trim(to_char(subcontract_price, 'FM9999999990.00')) AS "subcontractPrice",
                   trim(to_char(wholesale_price, 'FM9999999990.00')) AS "wholesalePrice",
                   trim(to_char(retail_price, 'FM9999999990.00')) AS "retailPrice",
                   trim(to_char(min_stock_qty, 'FM9999999990.####')) AS "minStockQty",
                   trim(to_char(safety_stock_qty, 'FM9999999990.####')) AS "safetyStockQty",
                   trim(to_char(max_stock_qty, 'FM9999999990.####')) AS "maxStockQty",
                   COALESCE(remark, '') AS remark,
                   COALESCE(drawing_file_name, '') AS "drawingFileName",
                   COALESCE(image_file_names, '') AS "imageFileNames",
                   version,
                   CASE WHEN enabled THEN '启用' ELSE '禁用' END AS status,
                   CASE WHEN audit_status = 'AUDITED' THEN '已审核' ELSE '未审核' END AS "auditStatus",
                   to_char(updated_at::timestamptz AT TIME ZONE (SELECT default_time_zone FROM sys_business_params WHERE id=1), 'YYYY-MM-DD HH24:MI:SS') AS "updatedAt"
            FROM md_product
            ORDER BY code
            """);
    }

    private ListSqlQuery.Source realProductCategoryRows() {
        return source("""
            SELECT id::text AS id,
                   id IN (SELECT catalog_default_categories()) AS "defaultCatalogVisible",
                   default_is_purchase AS "defaultIsPurchase",
                   default_is_sale AS "defaultIsSale",
                   default_is_inventory AS "defaultIsInventory",
                   default_is_produce AS "defaultIsProduce",
                   default_is_subcontract AS "defaultIsSubcontract",
                   (SELECT u.code FROM md_unit u WHERE u.code=md_product_category.default_unit_code
                       AND u.enabled AND u.audit_status='AUDITED') AS "defaultUnitCode",
                   (SELECT h.code FROM md_warehouse h WHERE h.code=md_product_category.default_warehouse_code
                       AND h.enabled AND h.audit_status='AUDITED') AS "defaultWarehouseCode",
                   code,
                   version,
                   name,
                   COALESCE(parent_code, '') AS "parentCode",
                   (SELECT p.id FROM md_product_category p WHERE p.code=md_product_category.parent_code) AS "parentId",
                   (SELECT p.name FROM md_product_category p WHERE p.code=md_product_category.parent_code) AS "parentName",
                   sort_no AS "sortNo",
                   COALESCE(remark, '') AS remark,
                   CASE WHEN enabled THEN '启用' ELSE '禁用' END AS status,
                   CASE WHEN audit_status = 'AUDITED' THEN '已审核' ELSE '未审核' END AS "auditStatus",
                   to_char(updated_at::timestamptz AT TIME ZONE (SELECT default_time_zone FROM sys_business_params WHERE id=1), 'YYYY-MM-DD HH24:MI:SS') AS "updatedAt"
            FROM md_product_category
            ORDER BY code::numeric, code
            """);
    }

    private ListSqlQuery.Source realProductNameRows() {
        return source("""
            SELECT id::text AS id,
                   is_universal AS "isUniversal",
                   COALESCE((SELECT string_agg(x.category_id::text,',' ORDER BY x.category_id)
                       FROM md_product_name_category x WHERE x.name_id=md_product_name.id),'') AS "categoryIds",
                   COALESCE((SELECT string_agg(c.name,'、' ORDER BY c.code::numeric,c.code)
                       FROM md_product_name_category x JOIN md_product_category c ON c.id=x.category_id
                       WHERE x.name_id=md_product_name.id),'') AS "categoryNames",
                   CASE WHEN is_universal THEN '通用' ELSE '限定分类' END AS "scopeLabel",
                   code,
                   name,
                   COALESCE(remark, '') AS remark,
                   version,
                   CASE WHEN enabled THEN '启用' ELSE '禁用' END AS status,
                   CASE WHEN audit_status = 'AUDITED' THEN '已审核' ELSE '未审核' END AS "auditStatus",
                   to_char(updated_at::timestamptz AT TIME ZONE (SELECT default_time_zone FROM sys_business_params WHERE id=1), 'YYYY-MM-DD HH24:MI:SS') AS "updatedAt"
            FROM md_product_name
            ORDER BY name
            """);
    }

    private ListSqlQuery.Source realUnitRows() {
        return source("""
            SELECT id::text AS id,
                   code,
                   name,
                   decimal_places AS "decimalPlaces",
                   sort_no AS "sortNo",
                   COALESCE(remark, '') AS remark,
                   version,
                   CASE WHEN enabled THEN '启用' ELSE '禁用' END AS status,
                   CASE WHEN audit_status = 'AUDITED' THEN '已审核' ELSE '未审核' END AS "auditStatus",
                   to_char(updated_at::timestamptz AT TIME ZONE (SELECT default_time_zone FROM sys_business_params WHERE id=1), 'YYYY-MM-DD HH24:MI:SS') AS "updatedAt"
            FROM md_unit
            ORDER BY sort_no, code
            """);
    }

    private ListSqlQuery.Source candidates(ListSqlQuery.Source rows, String projection) {
        // Only server-defined columns reach the filtering, sorting and export pipeline.
        return source("""
            SELECT %s, status, "auditStatus" FROM (%s) eligible
            WHERE status='启用' AND "auditStatus"='已审核' ORDER BY code
            """.formatted(projection, rows.sql()));
    }

    private ListSqlQuery.Source realCustomerRows() {
        return source("""
            SELECT id::text AS id,
                   system_no::text AS "systemNo",
                   code,
                   name,
                   COALESCE(short_name, '') AS "shortName",
                   default_currency_code AS "defaultCurrencyCode",
                   customer_level AS "customerLevel",
                   COALESCE(contact, '') AS contact,
                   COALESCE(phone, '') AS phone,
                   COALESCE(region, '') AS region,
                   COALESCE(tax_no, '') AS "taxNo",
                   COALESCE(address, '') AS address,
                   trim(to_char(credit_limit, 'FM9999999990.00')) AS "creditLimit",
                   settlement_method AS "settlementMethod",
                   COALESCE(owner_name, '') AS "ownerName",
                   COALESCE(remark, '') AS remark,
                   version,
                   CASE WHEN enabled THEN '启用' ELSE '禁用' END AS status,
                   CASE WHEN audit_status = 'AUDITED' THEN '已审核' ELSE '未审核' END AS "auditStatus"
            FROM md_customer
            ORDER BY code
            """);
    }

    private ListSqlQuery.Source realSupplierRows(boolean selectorOnly) {
        if (selectorOnly) {
            return source("""
                SELECT id::text AS id,
                       code,
                       default_currency_code AS "defaultCurrencyCode",
                       name,
                       CASE WHEN enabled THEN '启用' ELSE '禁用' END AS status,
                       CASE WHEN audit_status = 'AUDITED' THEN '已审核' ELSE '未审核' END AS "auditStatus"
                FROM md_supplier
                WHERE enabled = TRUE
                  AND audit_status = 'AUDITED'
                ORDER BY code
                """);
        }
        return source("""
            SELECT id::text AS id,
                   system_no::text AS "systemNo",
                   code,
                   name,
                   COALESCE(short_name, '') AS "shortName",
                   default_currency_code AS "defaultCurrencyCode",
                   supplier_level AS "supplierLevel",
                   COALESCE(contact, '') AS contact,
                   COALESCE(phone, '') AS phone,
                   COALESCE(tax_no, '') AS "taxNo",
                   COALESCE(address, '') AS address,
                   COALESCE(bank_account, '') AS "bankAccount",
                   settlement_method AS "settlementMethod",
                   COALESCE(owner_name, '') AS "ownerName",
                   COALESCE(remark, '') AS remark,
                   version,
                   CASE WHEN enabled THEN '启用' ELSE '禁用' END AS status,
                   CASE WHEN audit_status = 'AUDITED' THEN '已审核' ELSE '未审核' END AS "auditStatus"
            FROM md_supplier
            ORDER BY code
            """);
    }

    private ListSqlQuery.Source realWarehouseRows() {
        return source("""
            SELECT id::text AS id,
                   system_no::text AS "systemNo",
                   code,
                   name,
                   warehouse_type AS "warehouseType",
                   COALESCE(manager, '') AS manager,
                   COALESCE(phone, '') AS phone,
                   COALESCE(address, '') AS address,
                   COALESCE(remark, '') AS remark,
                   version,
                   CASE WHEN enabled THEN '启用' ELSE '禁用' END AS status,
                   CASE WHEN audit_status = 'AUDITED' THEN '已审核' ELSE '未审核' END AS "auditStatus"
            FROM md_warehouse
            ORDER BY code
            """);
    }

    private ListSqlQuery.Source employeeRows(boolean selectorOnly) {
        var selectorFilter = selectorOnly
            ? "WHERE enabled = TRUE AND audit_status = 'AUDITED'"
            : "";
        return source("""
            SELECT id::text AS id,
                   system_no::text AS "systemNo",
                   code,
                   name,
                   COALESCE(position, '') AS position,
                   COALESCE(department, '') AS department,
                   COALESCE(phone, '') AS phone,
                   COALESCE(email, '') AS email,
                   COALESCE(remark, '') AS remark,
                   version,
                   CASE WHEN enabled THEN '启用' ELSE '禁用' END AS status,
                   CASE WHEN audit_status = 'AUDITED' THEN '已审核' ELSE '未审核' END AS "auditStatus",
                   to_char(updated_at::timestamptz AT TIME ZONE (SELECT default_time_zone FROM sys_business_params WHERE id=1), 'YYYY-MM-DD HH24:MI:SS') AS "updatedAt"
            FROM md_employee
            %s
            ORDER BY code
            """.formatted(selectorFilter));
    }

    private ListSqlQuery.Source financialAccountRows(boolean selectorOnly) {
        var selectorFilter = selectorOnly
            ? "WHERE enabled = TRUE AND audit_status = 'AUDITED'"
            : "";
        return source("""
            SELECT id::text AS id,
                   system_no::text AS "systemNo",
                   code,
                   name,
                   account_type AS "accountType",
                   COALESCE(bank_name, '') AS "bankName",
                   COALESCE(account_no, '') AS "accountNo",
                   COALESCE(account_holder, '') AS "accountHolder",
                   currency,
                   COALESCE(remark, '') AS remark,
                   version,
                   CASE WHEN enabled THEN '启用' ELSE '禁用' END AS status,
                   CASE WHEN audit_status = 'AUDITED' THEN '已审核' ELSE '未审核' END AS "auditStatus",
                   to_char(updated_at::timestamptz AT TIME ZONE (SELECT default_time_zone FROM sys_business_params WHERE id=1), 'YYYY-MM-DD HH24:MI:SS') AS "updatedAt"
            FROM md_financial_account
            %s
            ORDER BY code
            """.formatted(selectorFilter));
    }

    private ListSqlQuery.Source financialSettlementAccountRows() {
        return source("""
            SELECT id::text AS id,
                   code,
                   name,
                   account_type AS "accountType",
                   COALESCE(bank_name, '') AS "bankName",
                   currency,
                   '启用' AS status,
                   '已审核' AS "auditStatus"
            FROM md_financial_account
            WHERE enabled = TRUE
              AND audit_status = 'AUDITED'
            ORDER BY code
            """);
    }

    private ListSqlQuery.Source realProductionDepartmentRows() {
        return source("""
            SELECT id::text AS id,
                   system_no::text AS "systemNo",
                   code,
                   name,
                   COALESCE(manager, '') AS manager,
                   COALESCE(remark, '') AS remark,
                   version,
                   CASE WHEN enabled THEN '启用' ELSE '禁用' END AS status,
                   CASE WHEN audit_status = 'AUDITED' THEN '已审核' ELSE '未审核' END AS "auditStatus",
                   to_char(updated_at::timestamptz AT TIME ZONE (SELECT default_time_zone FROM sys_business_params WHERE id=1), 'YYYY-MM-DD HH24:MI:SS') AS "updatedAt"
            FROM md_production_department
            ORDER BY code
            """);
    }

    private ListSqlQuery.Source realInventoryRows() {
        return source("""
            SELECT b.id::text AS id,
                   p.code,
                   p.name,
                   COALESCE(p.spec, '') AS spec,
                   COALESCE(p.unit, '') AS unit,
                   trim_scale(p.net_weight)::text AS "netWeight",
                   trim_scale(p.gross_weight)::text AS "grossWeight",
                   w.name AS warehouse,
                   b.qty_on_hand AS "onHand",
                   b.qty_available AS available,
                   CASE
                       WHEN b.qty_available < s.safety_qty THEN '低库存'
                       WHEN s.max_qty IS NOT NULL AND b.qty_available > s.max_qty THEN '高库存'
                       ELSE '正常'
                   END AS status
            FROM inv_stock_balance b
            JOIN md_product p ON p.id = b.product_id
            JOIN md_warehouse w ON w.id = b.warehouse_id
            LEFT JOIN inv_safety_stock_setting s ON s.product_id = b.product_id AND s.warehouse_id = b.warehouse_id
            ORDER BY p.code, w.code
            """);
    }

    private ListSqlQuery.Source stockAlertRows() {
        return source("""
            SELECT s.id::text AS id,
                   p.code AS "productCode",
                   p.name AS "productName",
                   COALESCE(p.category, '') AS "productCategory",
                   COALESCE(p.spec, '') AS spec,
                   p.unit,
                   trim_scale(p.net_weight)::text AS "netWeight",
                   trim_scale(p.gross_weight)::text AS "grossWeight",
                   w.code AS "warehouseCode",
                   w.name AS "warehouseName",
                   b.qty_on_hand AS "onHand",
                   b.qty_available AS available,
                   s.safety_qty AS "safetyQty",
                   s.max_qty AS "maxQty",
                   CASE
                       WHEN b.qty_available < s.safety_qty THEN '低于安全库存'
                       WHEN s.max_qty IS NOT NULL AND b.qty_available > s.max_qty THEN '高于库存上限'
                       ELSE '正常'
                   END AS status,
                   CASE
                       WHEN b.qty_available < s.safety_qty THEN s.safety_qty - b.qty_available
                       WHEN s.max_qty IS NOT NULL AND b.qty_available > s.max_qty THEN b.qty_available - s.max_qty
                       ELSE 0
                   END AS "diffQty"
            FROM inv_safety_stock_setting s
            JOIN inv_stock_balance b ON b.product_id = s.product_id AND b.warehouse_id = s.warehouse_id
            JOIN md_product p ON p.id = s.product_id
            JOIN md_warehouse w ON w.id = s.warehouse_id
            WHERE b.qty_available < s.safety_qty
               OR (s.max_qty IS NOT NULL AND b.qty_available > s.max_qty)
            ORDER BY
                CASE WHEN b.qty_available < s.safety_qty THEN 0 ELSE 1 END,
                p.code,
                w.code
            """);
    }

    private ListSqlQuery.Source purchaseRequisitionRows() {
        return source("""
            SELECT pr.id::text AS id, pr.version,
                   pr.bill_no AS "billNo",
                   pr.currency_code AS currency, pr.total_amount AS "totalAmount", pr.currency_code AS "currencyCode", pr.exchange_rate AS "exchangeRate", pr.fx_status AS "fxStatus",
                   pr.base_amount AS "baseAmount", pr.base_net_amount AS "baseNetAmount", pr.base_tax_amount AS "baseTaxAmount",
                   COALESCE(pr.source_plan_no, '') AS "sourcePlanNo",
                   to_char(pr.bill_date, 'YYYY-MM-DD') AS "billDate",
                   COUNT(line.id) AS "lineCount",
                   COUNT(DISTINCT COALESCE(line.supplier_id, pr.supplier_id)) AS "supplierCount",
                   COUNT(*) FILTER (WHERE COALESCE(line.supplier_id, pr.supplier_id) IS NULL) AS "missingSupplierCount",
                   COALESCE(string_agg(DISTINCT concat_ws(' ',
                       COALESCE(line.supplier_code_snapshot, supplier.code),
                       COALESCE(line.supplier_name_snapshot, supplier.name)
                   ), '、'), '') AS suppliers,
                   trim(to_char(COALESCE(SUM(line.qty), 0), 'FM9999999990.####')) AS "totalQty",
                   trim(to_char(COALESCE(SUM(line.planned_qty), 0), 'FM9999999990.####')) AS "plannedQty",
                   trim(to_char(COALESCE(SUM(GREATEST(0, line.qty - COALESCE(line.planned_qty, 0) - COALESCE(line.ordered_qty, 0))), 0), 'FM9999999990.####')) AS "remainingQty",
                   pr.status AS "statusCode",
                   CASE WHEN pr.status = 'DRAFT' THEN '草稿' ELSE '已审核' END AS status
            FROM purchase_requisition pr
            JOIN purchase_requisition_line line ON line.requisition_id = pr.id
            LEFT JOIN md_supplier supplier ON supplier.id = COALESCE(line.supplier_id, pr.supplier_id)
            GROUP BY pr.id, pr.bill_no, pr.source_plan_no, pr.bill_date, pr.status, pr.updated_at
            ORDER BY pr.updated_at DESC
            """);
    }

    private ListSqlQuery.Source purchaseOrderRows() {
        return source("""
            SELECT po.id::text AS id, po.version,
                   po.bill_no AS "billNo",
                   po.currency AS "currencyCode", po.exchange_rate AS "exchangeRate", po.fx_status AS "fxStatus",
                   po.base_amount AS "baseAmount", po.base_net_amount AS "baseNetAmount", po.base_tax_amount AS "baseTaxAmount",
                   %s AS "pendingTodo",
                   s.code AS "supplierCode",
                   s.name AS supplier,
                   to_char(po.bill_date, 'YYYY-MM-DD') AS "billDate",
                   po.currency,
                   CASE WHEN po.status = 'DRAFT' THEN '草稿' WHEN po.status = 'VOID' THEN '已作废' ELSE '已审核' END AS status,
                   CASE
                       WHEN po.in_status = 'ALL_IN' THEN '全部入库'
                       WHEN po.in_status = 'PART_IN' THEN '部分入库'
                       ELSE '未入库'
                   END AS "inStatus",
                   po.close_status AS "closeStatus",
                   po.frozen_status AS "frozenStatus",
                   trim(to_char(COALESCE(extra.qty, 0), 'FM9999999990.####')) AS qty,
                   trim_scale(COALESCE(extra.received_qty, 0))::text AS "receivedQty",
                   COALESCE(extra.excess,'0') AS "overReceivedQty",
                   COALESCE(extra.capacity,'0') AS "receivableWithTolerance",
                   COALESCE(extra.remaining_qty,'0') AS "remainingQty",
                   trim_scale(COALESCE(extra.gross_received_qty, 0))::text AS "grossReceivedQty",
                   trim_scale(COALESCE(extra.total_returned_qty, 0))::text AS "returnedQty",
                   trim_scale(COALESCE(extra.net_received_qty, 0))::text AS "netReceivedQty",
                   trim_scale(COALESCE(extra.pending_review_qty, 0))::text AS "pendingReviewQty",
                   trim(to_char(COALESCE(extra.amount, 0), 'FM9999999990.00')) AS amount,
                   trim(to_char(po.total_amount, 'FM9999999990.00')) AS "priceTaxTotal",
                   COALESCE(po.owner_name, '') AS owner
            FROM purchase_order po
            JOIN md_supplier s ON s.id = po.supplier_id
            LEFT JOIN (
                SELECT order_id, SUM(qty) AS qty, BOOL_OR(pending_receipt) AS pending_receipt,
                       SUM(received_qty) AS received_qty, SUM(gross_received_qty) AS gross_received_qty,
                       SUM(total_returned_qty) AS total_returned_qty, SUM(net_received_qty) AS net_received_qty,
                       SUM(pending_review_qty) AS pending_review_qty, SUM(amount) AS amount,
                       CASE WHEN count(*)=1 THEN trim_scale(max(remaining_qty))::text
                            ELSE string_agg(trim_scale(remaining_qty)||' '||unit,'、' ORDER BY unit) END AS remaining_qty,
                       CASE WHEN count(*)=1 THEN trim_scale(max(excess))::text
                            ELSE string_agg(trim_scale(excess)||' '||unit,'、' ORDER BY unit) END AS excess,
                       CASE WHEN count(*)=1 THEN trim_scale(max(capacity))::text
                            ELSE string_agg(trim_scale(capacity)||' '||unit,'、' ORDER BY unit) END AS capacity
                FROM (
                SELECT pol.order_id, coalesce(nullif(trim(pol.product_unit_snapshot),''),'未知单位') AS unit,
                       SUM(pol.qty) AS qty,
                       BOOL_OR(%s) AS pending_receipt,
                       SUM(q.effective_received_qty) AS received_qty,
                       SUM(q.remaining_qty) AS remaining_qty, SUM(q.over_received_qty) AS excess,
                       SUM(q.receivable_with_tolerance) AS capacity,
                       SUM(q.gross_received_qty) AS gross_received_qty,
                       SUM(q.total_returned_qty) AS total_returned_qty,
                       SUM(q.net_received_qty) AS net_received_qty,
                       SUM(q.pending_review_qty) AS pending_review_qty,
                       SUM(pol.amount) AS amount
                FROM purchase_order_line pol
                JOIN (%s) q ON q.order_line_id = pol.id
                GROUP BY pol.order_id, 2
                ) by_unit GROUP BY order_id
            ) extra ON extra.order_id = po.id
            ORDER BY po.updated_at DESC
            """.formatted(PendingTodoQuery.asText(PendingTodoQuery.PURCHASE_HEADER),
                PendingTodoQuery.PURCHASE_LINE, PurchaseOrderExecutionQuery.receiptSources()));
    }

    private ListSqlQuery.Source salesQuoteRows() {
        return source("""
            SELECT sq.id::text AS id, sq.version,
                   sq.bill_no AS "billNo",
                   sq.currency_code AS currency, sq.currency_code AS "currencyCode", sq.exchange_rate AS "exchangeRate", sq.fx_status AS "fxStatus",
                   sq.base_amount AS "baseAmount", sq.base_net_amount AS "baseNetAmount", sq.base_tax_amount AS "baseTaxAmount",
                   c.code AS "customerCode",
                   c.name AS customer,
                   to_char(sq.bill_date, 'YYYY-MM-DD') AS "billDate",
                   COALESCE(to_char(extra.plan_delivery_date, 'YYYY-MM-DD'), '') AS "planDeliveryDate",
                   to_char(sq.valid_until, 'YYYY-MM-DD') AS "validUntil",
                   CASE
                       WHEN sq.status = 'DRAFT' THEN '草稿'
                       WHEN sq.status = 'REVERSED' THEN '已反审核'
                       WHEN sq.status = 'VOID' THEN '已作废'
                       ELSE '已审核'
                   END AS status,
                   CASE
                       WHEN sq.status <> 'AUDITED' THEN '未生效'
                       WHEN sq.enabled = FALSE THEN '已失效'
                       WHEN sq.valid_until < CURRENT_DATE THEN '已过期'
                       ELSE '有效'
                   END AS "validStatus",
                   trim(to_char(COALESCE(extra.amount, 0), 'FM9999999990.00')) AS amount,
                   trim(to_char(sq.total_amount, 'FM9999999990.00')) AS "priceTaxTotal",
                   COALESCE(sq.remark, '') AS remark,
                   COALESCE(sq.owner_name, '') AS owner
            FROM sales_quote sq
            JOIN md_customer c ON c.id = sq.customer_id
            LEFT JOIN (
                SELECT quote_id,
                       MIN(plan_delivery_date) AS plan_delivery_date,
                       SUM(amount) AS amount
                FROM sales_quote_line
                GROUP BY quote_id
            ) extra ON extra.quote_id = sq.id
            ORDER BY sq.updated_at DESC
            """);
    }

    private ListSqlQuery.Source purchaseInRows() {
        return source("""
            SELECT pi.id::text AS id, pi.version,
                   pi.bill_no AS "billNo",
                   pi.currency AS "currencyCode", pi.exchange_rate AS "exchangeRate", pi.fx_status AS "fxStatus",
                   pi.base_amount AS "baseAmount", pi.base_net_amount AS "baseNetAmount", pi.base_tax_amount AS "baseTaxAmount",
                   s.code AS "supplierCode",
                   s.name AS supplier,
                   to_char(pi.bill_date, 'YYYY-MM-DD') AS "billDate",
                   pi.currency,
                   CASE
                       WHEN pi.status = 'DRAFT' THEN '草稿'
                       WHEN pi.status = 'REVERSED' THEN '已反审核'
                       WHEN pi.status = 'RED_REVERSED' THEN '已红冲'
                       WHEN pi.status = 'VOID' THEN '已作废'
                       ELSE '已审核'
                   END AS status,
                   trim(to_char(COALESCE(extra.qty, 0), 'FM9999999990.####')) AS qty,
                   trim(to_char(COALESCE(extra.amount, 0), 'FM9999999990.00')) AS amount,
                   trim(to_char(pi.total_amount, 'FM9999999990.00')) AS "priceTaxTotal",
                   COALESCE(src.source_bill_no, '') AS "sourceBillNo",
                   COALESCE(w.name, '') AS warehouse
            FROM purchase_in pi
            JOIN md_supplier s ON s.id = pi.supplier_id
            LEFT JOIN purchase_in_line l ON l.bill_id = pi.id AND l.line_no = 1
            LEFT JOIN (
                SELECT bill_id, string_agg(DISTINCT source_order_no, '、' ORDER BY source_order_no) AS source_bill_no
                FROM purchase_in_line
                WHERE source_order_no IS NOT NULL AND source_order_no <> ''
                GROUP BY bill_id
            ) src ON src.bill_id = pi.id
            LEFT JOIN (
                SELECT bill_id,
                       SUM(qty) AS qty,
                       SUM(amount) AS amount
                FROM purchase_in_line
                GROUP BY bill_id
            ) extra ON extra.bill_id = pi.id
            LEFT JOIN md_warehouse w ON w.id = l.warehouse_id
            ORDER BY pi.updated_at DESC
            """);
    }

    private ListSqlQuery.Source purchaseReturnRows() {
        return source("""
            SELECT pr.id::text AS id, pr.version,
                   pr.bill_no AS "billNo",
                   pr.currency_code AS currency, pr.currency_code AS "currencyCode", pr.exchange_rate AS "exchangeRate", pr.fx_status AS "fxStatus",
                   pr.base_amount AS "baseAmount", pr.base_net_amount AS "baseNetAmount", pr.base_tax_amount AS "baseTaxAmount",
                   s.code AS "supplierCode",
                   s.name AS supplier,
                   to_char(pr.bill_date, 'YYYY-MM-DD') AS "billDate",
                   CASE
                       WHEN pr.status = 'DRAFT' THEN '草稿'
                       WHEN pr.status = 'REVERSED' THEN '已反审核'
                       WHEN pr.status = 'VOID' THEN '已作废'
                       ELSE '已审核'
                   END AS status,
                   pr.close_status AS "closeStatus",
                   pr.frozen_status AS "frozenStatus",
                   trim(to_char(COALESCE(extra.qty, 0), 'FM9999999990.####')) AS qty,
                   trim(to_char(COALESCE(extra.amount, 0), 'FM9999999990.00')) AS amount,
                   trim(to_char(pr.total_amount, 'FM9999999990.00')) AS "priceTaxTotal",
                   COALESCE(src.source_bill_no, '') AS "sourceBillNo",
                   COALESCE(w.name, '') AS warehouse,
                   COALESCE(pr.remark, '') AS remark,
                   COALESCE(pr.owner_name, '') AS owner
            FROM purchase_return pr
            JOIN md_supplier s ON s.id = pr.supplier_id
            LEFT JOIN purchase_return_line l ON l.bill_id = pr.id AND l.line_no = 1
            LEFT JOIN (
                SELECT bill_id, string_agg(DISTINCT source_in_no, '、' ORDER BY source_in_no) AS source_bill_no
                FROM purchase_return_line
                WHERE source_in_no IS NOT NULL AND source_in_no <> ''
                GROUP BY bill_id
            ) src ON src.bill_id = pr.id
            LEFT JOIN (
                SELECT bill_id,
                       SUM(qty) AS qty,
                       SUM(amount) AS amount
                FROM purchase_return_line
                GROUP BY bill_id
            ) extra ON extra.bill_id = pr.id
            LEFT JOIN md_warehouse w ON w.id = l.warehouse_id
            ORDER BY pr.updated_at DESC
            """);
    }

    private ListSqlQuery.Source purchaseSummaryRows() {
        return source("""
            WITH legacy_currency AS (
                SELECT h.id, min(i.currency) AS currency
                FROM purchase_return h JOIN purchase_return_line r ON r.bill_id=h.id
                LEFT JOIN purchase_in i ON i.bill_no=r.source_in_no AND i.supplier_id=h.supplier_id AND i.status='AUDITED'
                LEFT JOIN purchase_in_line d ON d.bill_id=i.id AND d.line_no=r.source_line_no AND d.product_id=r.product_id
                WHERE h.fx_status='LEGACY_UNKNOWN' AND h.currency_code IS NULL
                GROUP BY h.id HAVING count(*)=count(d.id) AND count(*)=count(i.currency) AND count(DISTINCT i.currency)=1
            ), facts AS (
                SELECT po.supplier_id, l.product_id, po.currency, NULLIF(trim(l.product_unit_snapshot),'') AS source_unit,
                       l.qty AS ordered, q."remainingQty" AS remaining_qty,
                       q."overReceivedQty" AS excess, q."receivableWithTolerance" AS capacity,
                       q."pendingReviewQty" AS pending_review_qty, l.amount AS ordered_amount, 0 AS received, 0 AS received_amount,
                       0 AS returned, 0 AS returned_amount, 0 AS net,
                       q."baseAmount" AS base_order,
                       NULL::numeric AS base_net,
                       CASE WHEN q."exchangeRate" IS NULL THEN 1 ELSE 0 END AS missing,
                       q."exchangeRate" AS fx, l.partner_material_code AS partner_code, l.partner_material_name AS partner_name,
                       po.supplier_code_snapshot, po.supplier_name_snapshot, l.product_code_snapshot, l.product_name_snapshot
                FROM purchase_order po
                JOIN purchase_order_line l ON l.order_id = po.id
                JOIN (%s) q ON q."orderLineId" = l.id
                WHERE po.status = 'AUDITED'
                UNION ALL
                SELECT pi.supplier_id, l.product_id, pi.currency, NULLIF(trim(l.product_unit_snapshot),''),
                       0, 0, 0, 0, 0, 0, l.qty, l.amount, 0, 0, l.price_tax_total, NULL,
                       CASE WHEN pi.fx_status='KNOWN' AND l.fx_status='KNOWN' AND l.exchange_rate>0 AND l.base_amount IS NOT NULL THEN l.base_amount END,
                       CASE WHEN pi.fx_status='KNOWN' AND l.fx_status='KNOWN' AND l.exchange_rate>0 AND l.base_amount IS NOT NULL THEN 0 ELSE 1 END,
                       CASE WHEN pi.fx_status='KNOWN' AND l.fx_status='KNOWN' AND l.exchange_rate>0 AND l.base_amount IS NOT NULL THEN l.exchange_rate END, l.partner_material_code, l.partner_material_name,
                       pi.supplier_code_snapshot, pi.supplier_name_snapshot, l.product_code_snapshot, l.product_name_snapshot
                FROM purchase_in pi
                JOIN purchase_in_line l ON l.bill_id = pi.id
                WHERE pi.status = 'AUDITED'
                UNION ALL
                SELECT pr.supplier_id, l.product_id, COALESCE(pr.currency_code, legacy.currency, '来源币种缺失'), NULLIF(trim(l.product_unit_snapshot),''),
                       0, 0, 0, 0, 0, 0, 0, 0, l.qty, l.amount, -l.price_tax_total, NULL,
                       CASE WHEN pr.fx_status='KNOWN' AND l.fx_status='KNOWN' AND l.exchange_rate>0 AND l.base_amount IS NOT NULL THEN -l.base_amount END,
                       CASE WHEN pr.fx_status='KNOWN' AND l.fx_status='KNOWN' AND l.exchange_rate>0 AND l.base_amount IS NOT NULL THEN 0 ELSE 1 END,
                       CASE WHEN pr.fx_status='KNOWN' AND l.fx_status='KNOWN' AND l.exchange_rate>0 AND l.base_amount IS NOT NULL THEN l.exchange_rate END, l.partner_material_code, l.partner_material_name,
                       pr.supplier_code_snapshot, pr.supplier_name_snapshot, l.product_code_snapshot, l.product_name_snapshot
                FROM purchase_return pr
                JOIN purchase_return_line l ON l.bill_id = pr.id
                LEFT JOIN legacy_currency legacy ON legacy.id=pr.id
                WHERE pr.status = 'AUDITED'
            )
            SELECT jsonb_build_array(s.id, p.id, f.currency, COALESCE(f.source_unit, '未知单位'))::text AS id,
                   s.name AS "currentSupplier", p.name AS "currentProduct", p.code AS "currentCode",
                   string_agg(DISTINCT coalesce(nullif(trim(f.supplier_code_snapshot),''),'历史未留存'),'、' ORDER BY coalesce(nullif(trim(f.supplier_code_snapshot),''),'历史未留存')) AS "supplierCode",
                   string_agg(DISTINCT coalesce(nullif(trim(f.supplier_name_snapshot),''),'历史未留存'),'、' ORDER BY coalesce(nullif(trim(f.supplier_name_snapshot),''),'历史未留存')) AS supplier,
                   string_agg(DISTINCT coalesce(nullif(trim(f.product_code_snapshot),''),'历史未留存'),'、' ORDER BY coalesce(nullif(trim(f.product_code_snapshot),''),'历史未留存')) AS "productCode",
                   string_agg(DISTINCT coalesce(nullif(trim(f.product_name_snapshot),''),'历史未留存'),'、' ORDER BY coalesce(nullif(trim(f.product_name_snapshot),''),'历史未留存')) AS "productName", COALESCE(p.spec, '') AS spec,
                   COALESCE(f.source_unit, '未知单位') AS unit, f.currency,
                   string_agg(DISTINCT COALESCE(f.fx::text,'缺汇率，未折算'), '、' ORDER BY COALESCE(f.fx::text,'缺汇率，未折算')) AS "exchangeRates",
                   string_agg(DISTINCT COALESCE(NULLIF(f.partner_code,''),'未维护'), '、' ORDER BY COALESCE(NULLIF(f.partner_code,''),'未维护')) AS "partnerMaterialCode",
                   string_agg(DISTINCT COALESCE(NULLIF(f.partner_name,''),'未维护'), '、' ORDER BY COALESCE(NULLIF(f.partner_name,''),'未维护')) AS "partnerMaterialName",
                   trim_scale(p.net_weight)::text AS "netWeight", trim_scale(p.gross_weight)::text AS "grossWeight",
                   SUM(ordered) AS "orderQty", SUM(received) AS "inQty", SUM(returned) AS "returnQty",
                   SUM(remaining_qty) AS "remainingQty", SUM(excess) AS "overReceivedQty",
                   SUM(capacity) AS "receivableWithTolerance", SUM(pending_review_qty) AS "pendingReviewQty",
                   SUM(ordered_amount) AS "orderAmount", SUM(received_amount) AS "inAmount",
                   SUM(returned_amount) AS "returnAmount", SUM(net) AS "netPurchaseAmount",
                   SUM(base_net) AS "knownBaseAmount", SUM(base_order) AS "knownBaseOrderAmount", SUM(base_net) AS "knownBaseNetPurchaseAmount",
                   SUM(missing) AS "missingFxCount"
            FROM facts f
            JOIN md_supplier s ON s.id = f.supplier_id
            JOIN md_product p ON p.id = f.product_id
            GROUP BY s.id, p.id, f.currency, COALESCE(f.source_unit, '未知单位')
            ORDER BY s.code, p.code, f.currency
            """.formatted(PurchaseOrderTrackingQuery.executionSql()));
    }

    private ListSqlQuery.Source salesOutRows() {
        return source("""
            SELECT so.id::text AS id, so.version,
                   so.bill_no AS "billNo", %s AS "customerPoNo",
                   so.currency AS "currencyCode", so.exchange_rate AS "exchangeRate", so.fx_status AS "fxStatus",
                   so.base_amount AS "baseAmount", so.base_net_amount AS "baseNetAmount", so.base_tax_amount AS "baseTaxAmount",
                   c.code AS "customerCode",
                   c.name AS customer,
                   to_char(so.bill_date, 'YYYY-MM-DD') AS "billDate",
                   so.currency,
                   COALESCE(to_char(extra.plan_delivery_date, 'YYYY-MM-DD'), '') AS "planDeliveryDate",
                   CASE
                       WHEN so.status = 'DRAFT' THEN '草稿'
                       WHEN so.status = 'REVERSED' THEN '已反审核'
                       WHEN so.status = 'RED_REVERSED' THEN '已红冲'
                       WHEN so.status = 'VOID' THEN '已作废'
                       ELSE '已审核'
                   END AS status,
                   trim(to_char(COALESCE(extra.amount, 0), 'FM9999999990.00')) AS amount,
                   trim(to_char(so.total_amount, 'FM9999999990.00')) AS "priceTaxTotal",
                   COALESCE(so.remark, '') AS remark,
                   COALESCE(src.source_bill_no, '') AS "sourceBillNo",
                   COALESCE(w.name, '') AS warehouse
            FROM sales_out so
            JOIN md_customer c ON c.id = so.customer_id
            LEFT JOIN sales_out_line l ON l.bill_id = so.id AND l.line_no = 1
            LEFT JOIN (
                SELECT bill_id, string_agg(DISTINCT COALESCE(source_delivery_notice_no, source_order_no), '、' ORDER BY COALESCE(source_delivery_notice_no, source_order_no)) AS source_bill_no
                FROM sales_out_line
                WHERE COALESCE(source_delivery_notice_no, source_order_no) IS NOT NULL AND COALESCE(source_delivery_notice_no, source_order_no) <> ''
                GROUP BY bill_id
            ) src ON src.bill_id = so.id
            LEFT JOIN (
                SELECT bill_id,
                       MIN(plan_delivery_date) AS plan_delivery_date,
                       SUM(amount) AS amount
                FROM sales_out_line
                GROUP BY bill_id
            ) extra ON extra.bill_id = so.id
            LEFT JOIN md_warehouse w ON w.id = l.warehouse_id
            ORDER BY so.updated_at DESC
            """.formatted(CustomerPo.summary("sales_out", "so")));
    }

    private ListSqlQuery.Source salesReturnRows() {
        return source("""
            SELECT sr.id::text AS id,
                   sr.bill_no AS "billNo", %s AS "customerPoNo",
                   sr.currency AS "currencyCode", sr.exchange_rate AS "exchangeRate", sr.fx_status AS "fxStatus",
                   sr.base_amount AS "baseAmount", sr.base_net_amount AS "baseNetAmount", sr.base_tax_amount AS "baseTaxAmount",
                   c.code AS "customerCode",
                   c.name AS customer,
                   to_char(sr.bill_date, 'YYYY-MM-DD') AS "billDate",
                   sr.currency,
                   CASE
                       WHEN sr.status = 'DRAFT' THEN '草稿'
                       WHEN sr.status = 'REVERSED' THEN '已反审核'
                       WHEN sr.status = 'VOID' THEN '已作废'
                       ELSE '已审核'
                   END AS status,
                   sr.status AS "statusCode",
                   sr.close_status AS "closeStatus",
                   sr.frozen_status AS "frozenStatus",
                   trim_scale(COALESCE(lines.qty, 0))::text AS qty,
                   trim(to_char(COALESCE(lines.amount, 0), 'FM9999999990.00')) AS amount,
                   trim(to_char(sr.total_amount, 'FM9999999990.00')) AS "priceTaxTotal",
                   COALESCE(sources.source_bill_no, '') AS "sourceBillNo",
                   COALESCE(w.name, '') AS warehouse,
                   COALESCE(sr.remark, '') AS remark,
                   COALESCE(sr.owner_name, '') AS owner
            FROM sales_return sr
            JOIN md_customer c ON c.id = sr.customer_id
            LEFT JOIN sales_return_line first_line ON first_line.bill_id = sr.id AND first_line.line_no = 1
            LEFT JOIN md_warehouse w ON w.id = first_line.warehouse_id
            LEFT JOIN (
                SELECT bill_id,
                       SUM(qty) AS qty,
                       SUM(amount) AS amount
                FROM sales_return_line
                GROUP BY bill_id
            ) lines ON lines.bill_id = sr.id
            LEFT JOIN (
                SELECT bill_id,
                       string_agg(DISTINCT source_out_no, '、' ORDER BY source_out_no) AS source_bill_no
                FROM sales_return_line
                GROUP BY bill_id
            ) sources ON sources.bill_id = sr.id
            ORDER BY sr.updated_at DESC
            """.formatted(CustomerPo.summary("sales_return", "sr")));
    }

    private ListSqlQuery.Source deliveryNoticeRows() {
        return source("""
            SELECT dn.id::text AS id, dn.version,progress."packingStatus",progress."totalCartons",
                   progress."pickingQty",progress."packedQty",extra."releasedQty",extra."cartonCount",extra."shippingMark",
                   dn.bill_no AS "billNo", %s AS "customerPoNo",
                   dn.currency AS "currencyCode", dn.exchange_rate AS "exchangeRate", dn.fx_status AS "fxStatus",
                   dn.base_amount AS "baseAmount", dn.base_net_amount AS "baseNetAmount", dn.base_tax_amount AS "baseTaxAmount",
                   c.code AS "customerCode",
                   c.name AS customer,
                   to_char(dn.bill_date, 'YYYY-MM-DD') AS "billDate",
                   dn.currency,
                   COALESCE(to_char(extra.plan_delivery_date, 'YYYY-MM-DD'), '') AS "planDeliveryDate",
                   CASE
                       WHEN dn.status = 'DRAFT' THEN '草稿'
                       WHEN dn.status = 'REVERSED' THEN '已反审核'
                       WHEN dn.status = 'VOID' THEN '已作废'
                       ELSE '已审核'
                   END AS status,
                   dn.close_status AS "closeStatus",
                   dn.frozen_status AS "frozenStatus",
                   trim(to_char(COALESCE(extra.amount, 0), 'FM9999999990.00')) AS amount,
                   trim(to_char(dn.total_amount, 'FM9999999990.00')) AS "priceTaxTotal",
                   COALESCE(dn.remark, '') AS remark,
                   COALESCE(src.source_bill_no, '') AS "sourceBillNo",
                   COALESCE(w.name, '') AS warehouse
            FROM delivery_notice dn JOIN (%s) progress ON progress.id=dn.id
            JOIN md_customer c ON c.id = dn.customer_id
            LEFT JOIN delivery_notice_line l ON l.bill_id = dn.id AND l.line_no = 1
            LEFT JOIN (
                SELECT bill_id, string_agg(DISTINCT source_order_no, '、' ORDER BY source_order_no) AS source_bill_no
                FROM delivery_notice_line
                WHERE source_order_no IS NOT NULL AND source_order_no <> ''
                GROUP BY bill_id
            ) src ON src.bill_id = dn.id
            LEFT JOIN (
                SELECT bill_id,
                       SUM(released_qty) AS "releasedQty", SUM(carton_count) AS "cartonCount",
                       string_agg(DISTINCT NULLIF(shipping_mark,''), '、') AS "shippingMark",
                       MIN(plan_delivery_date) AS plan_delivery_date,
                       SUM(amount) AS amount
                FROM delivery_notice_line
                GROUP BY bill_id
            ) extra ON extra.bill_id = dn.id
            LEFT JOIN md_warehouse w ON w.id = l.warehouse_id
            ORDER BY dn.updated_at DESC
            """.formatted(CustomerPo.summary("delivery_notice", "dn"), com.bld.erp.sales.application.PackingService.PROGRESS_SQL));
    }

    private ListSqlQuery.Source otherStockInRows() {
        return source("""
            SELECT b.id::text AS id,
                   b.bill_no AS "billNo",
                   to_char(b.bill_date, 'YYYY-MM-DD') AS "billDate",
                   b.business_type AS "businessType",
                   CASE
                       WHEN b.status = 'DRAFT' THEN '草稿'
                       WHEN b.status = 'REVERSED' THEN '已反审核'
                       WHEN b.status = 'VOID' THEN '已作废'
                       ELSE '已审核'
                   END AS status,
                   COALESCE(b.department, '') AS department,
                   COALESCE(l.product_code_snapshot, p.code, '') AS "productCode",
                   COALESCE(l.product_name_snapshot, p.name, '') AS "productName",
                   CASE WHEN NOT EXISTS (
                       SELECT 1 FROM other_stock_in_line sibling
                       WHERE sibling.bill_id = b.id
                         AND (sibling.product_id <> l.product_id OR
                              COALESCE(sibling.product_spec_snapshot, p.spec, '') <> COALESCE(l.product_spec_snapshot, p.spec, ''))
                   ) THEN COALESCE(l.product_spec_snapshot, p.spec, '') ELSE '' END AS spec,
                   COALESCE(w.name, '') AS warehouse,
                   COALESCE(l.product_unit_snapshot, p.unit, '') AS unit,
                   trim_scale(COALESCE(l.net_weight_snapshot, p.net_weight))::text AS "netWeight",
                   trim_scale(COALESCE(l.gross_weight_snapshot, p.gross_weight))::text AS "grossWeight",
                   trim(to_char(COALESCE(l.qty, 0), 'FM9999999990.####')) AS qty,
                   trim(to_char(COALESCE(l.unit_price, 0), 'FM9999999990.00')) AS "unitCost",
                   trim(to_char(COALESCE(l.amount, 0), 'FM9999999990.00')) AS "inCost"
            FROM other_stock_in b
            LEFT JOIN other_stock_in_line l ON l.bill_id = b.id AND l.line_no = 1
            LEFT JOIN md_product p ON p.id = l.product_id
            LEFT JOIN md_warehouse w ON w.id = l.warehouse_id
            ORDER BY b.updated_at DESC
            """);
    }

    private ListSqlQuery.Source otherStockOutRows() {
        return source("""
            SELECT b.id::text AS id,
                   b.bill_no AS "billNo",
                   to_char(b.bill_date, 'YYYY-MM-DD') AS "billDate",
                   b.business_type AS "businessType",
                   CASE
                       WHEN b.status = 'DRAFT' THEN '草稿'
                       WHEN b.status = 'REVERSED' THEN '已反审核'
                       WHEN b.status = 'VOID' THEN '已作废'
                       ELSE '已审核'
                   END AS status,
                   COALESCE(b.department, '') AS department,
                   COALESCE(l.product_code_snapshot, p.code, '') AS "productCode",
                   COALESCE(l.product_name_snapshot, p.name, '') AS "productName",
                   CASE WHEN NOT EXISTS (
                       SELECT 1 FROM other_stock_out_line sibling
                       WHERE sibling.bill_id = b.id
                         AND (sibling.product_id <> l.product_id OR
                              COALESCE(sibling.product_spec_snapshot, p.spec, '') <> COALESCE(l.product_spec_snapshot, p.spec, ''))
                   ) THEN COALESCE(l.product_spec_snapshot, p.spec, '') ELSE '' END AS spec,
                   COALESCE(w.name, '') AS warehouse,
                   COALESCE(l.product_unit_snapshot, p.unit, '') AS unit,
                   trim_scale(COALESCE(l.net_weight_snapshot, p.net_weight))::text AS "netWeight",
                   trim_scale(COALESCE(l.gross_weight_snapshot, p.gross_weight))::text AS "grossWeight",
                   trim(to_char(COALESCE(l.qty, 0), 'FM9999999990.####')) AS qty,
                   trim(to_char(COALESCE(l.unit_price, 0), 'FM9999999990.00')) AS "unitCost",
                   trim(to_char(COALESCE(l.amount, 0), 'FM9999999990.00')) AS "outCost"
            FROM other_stock_out b
            LEFT JOIN other_stock_out_line l ON l.bill_id = b.id AND l.line_no = 1
            LEFT JOIN md_product p ON p.id = l.product_id
            LEFT JOIN md_warehouse w ON w.id = l.warehouse_id
            ORDER BY b.updated_at DESC
            """);
    }

    private ListSqlQuery.Source stockTransferRows() {
        return source("""
            SELECT b.id::text AS id, b.version,
                   b.bill_no AS "billNo",
                   to_char(b.bill_date, 'YYYY-MM-DD') AS "billDate",
                   b.business_type AS "businessType",
                   CASE
                       WHEN b.status = 'DRAFT' THEN '草稿'
                       WHEN b.status = 'REVERSED' THEN '已反审核'
                       WHEN b.status = 'VOID' THEN '已作废'
                       ELSE '已审核'
                   END AS status,
                   COALESCE(b.department, '') AS department,
                   COALESCE(l.product_code_snapshot, p.code, '') AS "productCode",
                   COALESCE(l.product_name_snapshot, p.name, '') AS "productName",
                   CASE WHEN NOT EXISTS (
                       SELECT 1 FROM stock_transfer_line sibling
                       WHERE sibling.bill_id = b.id
                         AND (sibling.product_id <> l.product_id OR
                              COALESCE(sibling.product_spec_snapshot, p.spec, '') <> COALESCE(l.product_spec_snapshot, p.spec, ''))
                   ) THEN COALESCE(l.product_spec_snapshot, p.spec, '') ELSE '' END AS spec,
                   COALESCE(sw.name, '') AS "sourceWarehouse",
                   COALESCE(tw.name, '') AS "targetWarehouse",
                   COALESCE(l.product_unit_snapshot, p.unit, '') AS unit,
                   trim_scale(COALESCE(l.net_weight_snapshot, p.net_weight))::text AS "netWeight",
                   trim_scale(COALESCE(l.gross_weight_snapshot, p.gross_weight))::text AS "grossWeight",
                   trim(to_char(COALESCE(l.qty, 0), 'FM9999999990.####')) AS qty
            FROM stock_transfer b
            LEFT JOIN stock_transfer_line l ON l.bill_id = b.id AND l.line_no = 1
            LEFT JOIN md_product p ON p.id = l.product_id
            LEFT JOIN md_warehouse sw ON sw.id = l.source_warehouse_id
            LEFT JOIN md_warehouse tw ON tw.id = l.target_warehouse_id
            ORDER BY b.updated_at DESC
            """);
    }

    private ListSqlQuery.Source productionTaskRows(boolean tracking) {
        String documents=tracking && permissions.hasPermission("production.document.read") ? """
            (SELECT bill_no FROM production_completion WHERE id=t.source_scrap_completion_id) AS "sourceScrapCompletionBillNo",
            (SELECT string_agg(DISTINCT h.bill_no,'、' ORDER BY h.bill_no) FROM production_completion h
               WHERE h.task_id=t.id AND h.status='AUDITED') AS "completionBillNo",
            (SELECT string_agg(DISTINCT h.mold_no,'、' ORDER BY h.mold_no) FROM production_completion h
               WHERE h.task_id=t.id AND h.status='AUDITED') AS "moldNo",
            (SELECT string_agg(DISTINCT l.heat_lot_no,'、' ORDER BY l.heat_lot_no) FROM production_material_issue h
               JOIN production_material_issue_line l ON l.issue_id=h.id WHERE h.task_id=t.id AND h.status='AUDITED') AS "heatLotNo",
            """ : "";
        return source(ProductionSnapshotSql.read("""
            SELECT %s AS id, %s %s,
                   trim_scale(coalesce(issue_progress.unissued,0))::text AS "netUnissued",
                   trim_scale(coalesce(issue_progress.loss,0))::text AS "loss",
                   trim_scale(coalesce(issue_progress.shortage,0))::text AS "lossShortage",
                   trim_scale(coalesce(issue_progress.surplus,0))::text AS "unreconciled",
                   CASE WHEN t.status='AUDITED' AND t.close_status='OPEN' AND t.frozen_status='NORMAL'
                             AND issue_progress.needs_issue THEN '是' ELSE '' END AS "awaitingIssue",
                   CASE WHEN t.status='AUDITED' AND t.close_status='OPEN' AND t.frozen_status='NORMAL'
                             AND issue_progress.lost_short THEN '是' ELSE '' END AS "lossMissing",
                   CASE WHEN t.status='AUDITED' AND t.close_status='OPEN' AND t.frozen_status='NORMAL'
                             AND totals.pending>0 THEN '是' ELSE '' END AS "awaitingReplenish",
                   doc.bill_no AS "billNo", doc.version, link.line_no AS "parentLineNo",
                   {display:t.operator_name_snapshot} AS "ownerName",
                   {display:t.auditor_name_snapshot} AS "auditorName",
                   {display:t.department_name_snapshot} AS "departmentName",
                   (SELECT name FROM md_production_department WHERE code=t.department_code) AS "currentDepartmentName",
                   %s AS "pendingTodo",
                   COALESCE(pl.bill_no, '') AS "planNo",
                   t.source_kind AS "sourceKind",
                   CASE t.source_kind WHEN 'SCRAP_REPLENISH' THEN '报废补产' WHEN 'BOM_CHILD' THEN '多层子任务' WHEN 'PLAN_ROOT' THEN '计划根任务' ELSE '手工任务' END AS "sourceKindLabel",
                   t.source_level AS "sourceLevel",
                   COALESCE(parent.bill_no, '') AS "parentTaskNo",
                   CASE WHEN link.managed THEN doc.bill_no ELSE COALESCE(root.bill_no,doc.bill_no) END AS "rootTaskNo",
                   {display:t.bom_code_snapshot} AS "bomCode",
                   {display:t.bom_version_no} AS "bomVersionNo",
                   {display:t.workshop_name_snapshot} AS "workshopName",
                   (SELECT name FROM md_production_department WHERE id=t.workshop_id OR (t.workshop_id IS NULL AND code=t.department_code)) AS "currentWorkshopName",
                   {display:t.product_code_snapshot} AS "productCode",
                   {display:t.product_name_snapshot} AS "productName",
                   {display:t.product_spec_snapshot} AS spec,
                   {display:t.product_unit_snapshot} AS unit,
                   trim_scale(t.net_weight_snapshot)::text AS "netWeight",
                   trim_scale(t.gross_weight_snapshot)::text AS "grossWeight",
                   t.status AS "statusCode",
                   CASE WHEN %s AND link.closed THEN 'CLOSED' ELSE t.close_status END AS "closeStatus",
                   CASE WHEN %s AND link.frozen THEN 'FROZEN' ELSE t.frozen_status END AS "frozenStatus",
                   {display:t.warehouse_name_snapshot} AS warehouse, {current:w.name:currentWarehouseName}, {current:p.name:currentProductName},
                   trim_scale(totals.planned)::text AS qty,
                   trim_scale(COALESCE(issue_progress.issued_sets, 0))::text AS "issuedQty",
                   trim_scale(totals.completed)::text AS "completedQty",
                   CASE
                       WHEN t.status = 'VOID' THEN '已作废'
                       WHEN t.status = 'AUDITED' AND t.close_status = 'CLOSED' THEN '已关闭'
                       WHEN t.status = 'AUDITED' AND t.frozen_status = 'FROZEN' THEN '已冻结'
                       WHEN t.status = 'AUDITED' AND NOT EXISTS (SELECT FROM production_task_parent_balance a WHERE a.%s=t.id AND a.completed_qty+a.scrap_qty<a.planned_qty) THEN '已完工'
                       WHEN t.status = 'AUDITED' AND COALESCE(issue_progress.all_issued, FALSE) THEN '完全领料'
                       WHEN t.status = 'AUDITED' AND COALESCE(issue_progress.any_issued, FALSE) THEN '部分领料'
                       WHEN t.status = 'AUDITED' THEN '未领料'
                       ELSE '草稿'
                   END AS status
            FROM production_task t
            JOIN production_task_parent_line link ON link.id=t.id JOIN production_task doc ON doc.id=link.task_id
            JOIN LATERAL (
                SELECT sum(a.qty) planned,sum(a.completed_qty) completed,sum(outp.scrap) scrap,
                       sum(outp.pending) pending,sum(greatest(a.qty-a.completed_qty-outp.scrap,0)) remaining
                FROM production_task_parent_line member JOIN production_task a ON a.id=member.id %s
                WHERE member.%s=t.id
            ) totals ON TRUE
            LEFT JOIN production_plan pl ON pl.id = t.plan_id
            LEFT JOIN production_task parent ON parent.id = t.parent_task_id
            LEFT JOIN production_task root ON root.id = t.root_task_id
            JOIN prod_bom b ON b.id = t.bom_id
            JOIN md_product p ON p.id = t.product_id
            JOIN md_warehouse w ON w.id = t.warehouse_id
            LEFT JOIN LATERAL (
                SELECT sum(issued_sets) issued_sets,bool_or(any_issued) any_issued,bool_and(all_issued) all_issued,
                       sum(unissued) unissued,sum(loss) loss,sum(shortage) shortage,sum(surplus) surplus,
                       bool_or(needs_issue) needs_issue,bool_or(lost_short) lost_short
                FROM (
                    SELECT least(a.qty,min(CASE WHEN s.required_qty>0
                               THEN div((s.issued_qty-losses.loss)*a.qty*10000,s.required_qty)/10000 ELSE a.qty END)) issued_sets,
                           bool_or(s.issued_qty>0) any_issued,bool_and(metrics.shortage=0) all_issued,
                           sum(metrics.unissued) unissued,sum(losses.loss) loss,
                           sum(metrics.shortage) shortage,sum(metrics.surplus) surplus,
                           bool_or(s.line_close_status='OPEN' AND s.line_frozen_status='NORMAL' AND metrics.unissued>0) needs_issue,
                           bool_or(s.line_close_status='OPEN' AND s.line_frozen_status='NORMAL'
                                   AND losses.loss>0 AND metrics.shortage>0) lost_short
                    FROM production_task_material_snapshot s %s
                    JOIN production_task a ON a.id=s.task_id JOIN production_task_parent_line member ON member.id=a.id
                    WHERE member.%s=t.id AND s.issue_strategy='ISSUE' GROUP BY a.id
                ) per_parent
            ) issue_progress ON TRUE
            WHERE %s ORDER BY doc.updated_at DESC,link.line_no
            """).formatted(tracking ? "encode(sha256(convert_to(current_database()||t.id::text,'UTF8')),'hex')" : "t.id::text",
                documents,"""
                    trim_scale(totals.completed)::text AS "goodQty",trim_scale(totals.scrap)::text AS "scrapQty",
                    trim_scale(totals.completed+totals.scrap)::text AS "processedQty",
                    trim_scale(totals.remaining)::text AS "reportableRemaining",trim_scale(totals.pending)::text AS "pendingReplenishQty"
                    """,PendingTodoQuery.asText(PendingTodoQuery.productionTask(tracking)),
                tracking,tracking,tracking?"id":"task_id",ProductionMaterialQuantityService.outputJoin("a"),tracking?"id":"task_id",ProductionMaterialQuantityService.materialJoin(),
                tracking?"id":"task_id",tracking?"TRUE":"link.id=link.task_id"));
    }

    private ListSqlQuery.Source productionPlanRows() {
        return source(ProductionSnapshotSql.read("""
            SELECT pl.id::text AS id,
                   pl.bill_no AS "billNo", pl.version,
                   {display:pl.operator_name_snapshot} AS "ownerName",
                   {display:pl.auditor_name_snapshot} AS "auditorName",
                   {display:pl.department_name_snapshot} AS "departmentName",
                   (SELECT name FROM md_production_department WHERE code=pl.department_code) AS "currentDepartmentName",
                   string_agg(DISTINCT p.name,'、' ORDER BY p.name) AS "currentProductName",
                   string_agg(DISTINCT w.name,'、' ORDER BY w.name) AS "currentWarehouseName",
                   string_agg(DISTINCT b.code,'、' ORDER BY b.code) AS "currentBomCode",
                   COUNT(plan_line.id) AS "lineCount",
                   string_agg(DISTINCT {display:plan_line.bom_code_snapshot}, '、' ORDER BY {display:plan_line.bom_code_snapshot}) AS "bomCode",
                   string_agg(DISTINCT {display:plan_line.bom_version_no}, '、' ORDER BY {display:plan_line.bom_version_no}) AS "bomVersionNo",
                   string_agg(DISTINCT {display:plan_line.product_code_snapshot}, '、' ORDER BY {display:plan_line.product_code_snapshot}) AS "productCode",
                   string_agg(DISTINCT {display:plan_line.product_name_snapshot}, '、' ORDER BY {display:plan_line.product_name_snapshot}) AS "productName",
                   string_agg(DISTINCT {display:plan_line.product_unit_snapshot}, '、' ORDER BY {display:plan_line.product_unit_snapshot}) AS unit,
                   CASE WHEN COUNT(plan_line.id) = 1 THEN trim_scale(MAX(plan_line.net_weight_snapshot))::text ELSE '' END AS "netWeight",
                   CASE WHEN COUNT(plan_line.id) = 1 THEN trim_scale(MAX(plan_line.gross_weight_snapshot))::text ELSE '' END AS "grossWeight",
                   string_agg(DISTINCT COALESCE(plan_line.department_code, ''), '、' ORDER BY COALESCE(plan_line.department_code, '')) AS "departmentCode",
                   string_agg(DISTINCT {display:plan_line.warehouse_name_snapshot}, '、' ORDER BY {display:plan_line.warehouse_name_snapshot}) AS warehouse,
                   trim(to_char(SUM(plan_line.planned_qty), 'FM9999999990.####')) AS qty,
                   string_agg(DISTINCT COALESCE(to_char(plan_line.plan_delivery_date, 'YYYY-MM-DD'), ''), '、' ORDER BY COALESCE(to_char(plan_line.plan_delivery_date, 'YYYY-MM-DD'), '')) AS "planDeliveryDate",
                   trim(to_char(SUM(COALESCE(plan_line.in_progress_qty, 0)), 'FM9999999990.####')) AS "inProgressQty",
                   trim(to_char(SUM(COALESCE(task_qty.assigned_qty, 0)), 'FM9999999990.####')) AS "assignedQty",
                   trim(to_char(SUM(GREATEST(plan_line.planned_qty - COALESCE(task_qty.assigned_qty, 0), 0)), 'FM9999999990.####')) AS "remainingQty",
                   CASE
                       WHEN pl.source_type = 'SELF' THEN '自发计划'
                       ELSE pl.source_type
                   END AS "sourceType",
                   CASE
                       WHEN pl.status = 'AUDITED' THEN '已审核'
                       ELSE '草稿'
                   END AS status
            FROM production_plan pl
            JOIN production_plan_line plan_line ON plan_line.plan_id = pl.id
            JOIN prod_bom b ON b.id = plan_line.bom_id
            JOIN md_product p ON p.id = plan_line.product_id
            JOIN md_warehouse w ON w.id = plan_line.warehouse_id
            LEFT JOIN (
                SELECT plan_line_id, SUM(qty) AS assigned_qty
                FROM production_task
                WHERE plan_line_id IS NOT NULL
                  AND status <> 'VOID'
                  AND source_kind = 'PLAN_ROOT'
                GROUP BY plan_line_id
            ) task_qty ON task_qty.plan_line_id = plan_line.id
            GROUP BY pl.id, pl.bill_no, pl.source_type, pl.status, pl.updated_at
            ORDER BY pl.updated_at DESC
            """));
    }

    private ListSqlQuery.Source kitAnalysisRows() {
        return source(ProductionKitQuery.LIST_SQL, ProductionKitQuery.listPayload(jdbcTemplate));
    }

    private ListSqlQuery.Source materialIssueRows() {
        return source(ProductionSnapshotSql.read("""
	            SELECT i.id::text AS id,
	                   i.bill_no AS "billNo",
                   (SELECT string_agg(lot.heat_lot_no,'、' ORDER BY lot.first_line)
                       FROM (SELECT heat_lot_no,min(line_no) AS first_line FROM production_material_issue_line
                             WHERE issue_id=i.id AND NULLIF(btrim(heat_lot_no), '') IS NOT NULL GROUP BY heat_lot_no) lot) AS "heatLotNo", i.version,
                   {display:i.operator_name_snapshot} AS "ownerName",
                   {display:i.auditor_name_snapshot} AS "auditorName",
                   {display:i.workshop_name_snapshot} AS "workshopName",
                   (SELECT name FROM md_production_department WHERE code=t.department_code) AS "currentWorkshopName",
                   (SELECT string_agg(DISTINCT p.name,'、' ORDER BY p.name) FROM production_material_issue_line l
                       JOIN md_product p ON p.id=l.product_id WHERE l.issue_id=i.id) AS "currentProductName",
                   (SELECT string_agg(DISTINCT w.name,'、' ORDER BY w.name) FROM production_material_issue_line l
                       JOIN md_warehouse w ON w.id=l.warehouse_id WHERE l.issue_id=i.id) AS "currentWarehouseName",
	                   (SELECT h.bill_no FROM production_task_parent_line l JOIN production_task h ON h.id=l.task_id WHERE l.id=t.id) AS "sourceOrderNo",t.id::text AS "parentLineId",
	                   to_char(i.created_at, 'YYYY-MM-DD') AS "billDate",
	                   i.status AS "statusCode",
	                   CASE
	                       WHEN i.status = 'DRAFT' THEN '草稿'
	                       WHEN i.status = 'REVERSED' THEN '已反审核'
	                       WHEN i.status = 'RED_REVERSED' THEN '已红冲'
	                       WHEN i.status = 'VOID' THEN '已作废'
	                       ELSE '已审核'
	                   END AS status,
                   trim(to_char(COALESCE((
                       SELECT SUM(il.amount)
                       FROM production_material_issue_line il
                       WHERE il.issue_id = i.id
                   ), 0), 'FM9999999990.00')) AS amount,
                   COALESCE((
                       SELECT {display:il.warehouse_name_snapshot}
                       FROM production_material_issue_line il
                       JOIN md_warehouse w ON w.id = il.warehouse_id
                       WHERE il.issue_id = i.id
                       ORDER BY il.line_no
                       LIMIT 1
                   ), '') AS warehouse
            FROM production_material_issue i
            JOIN production_task t ON t.id = i.task_id
            ORDER BY i.created_at DESC
            """));
    }

    private ListSqlQuery.Source productInRows() {
        return source(ProductionSnapshotSql.read("""
	            SELECT c.id::text AS id,
	                   c.bill_no AS "billNo",
                   c.mold_no AS "moldNo", c.version,
                   {display:c.operator_name_snapshot} AS "ownerName",
                   {display:c.auditor_name_snapshot} AS "auditorName",
                   {display:c.workshop_name_snapshot} AS "workshopName",
                   (SELECT name FROM md_production_department WHERE code=t.department_code) AS "currentWorkshopName",
                   (SELECT string_agg(DISTINCT p.name,'、' ORDER BY p.name) FROM production_completion_line l
                       JOIN md_product p ON p.id=l.product_id WHERE l.completion_id=c.id) AS "currentProductName",
                   (SELECT string_agg(DISTINCT w.name,'、' ORDER BY w.name) FROM production_completion_line l
                       JOIN md_warehouse w ON w.id=l.warehouse_id WHERE l.completion_id=c.id) AS "currentWarehouseName",
	                   (SELECT h.bill_no FROM production_task_parent_line l JOIN production_task h ON h.id=l.task_id WHERE l.id=t.id) AS "sourceOrderNo",t.id::text AS "parentLineId",
	                   to_char(c.created_at, 'YYYY-MM-DD') AS "billDate",
	                   c.status AS "statusCode",
	                   CASE
	                       WHEN c.status = 'DRAFT' THEN '草稿'
	                       WHEN c.status = 'REVERSED' THEN '已反审核'
	                       WHEN c.status = 'RED_REVERSED' THEN '已红冲'
	                       WHEN c.status = 'VOID' THEN '已作废'
	                       ELSE '已审核'
	                   END AS status,
                   trim(to_char(COALESCE((
                       SELECT SUM(cl.amount)
                       FROM production_completion_line cl
                       WHERE cl.completion_id = c.id
                   ), 0), 'FM9999999990.00')) AS amount,
                   COALESCE((
                       SELECT {display:cl.warehouse_name_snapshot}
                       FROM production_completion_line cl
                       JOIN md_warehouse w ON w.id = cl.warehouse_id
                       WHERE cl.completion_id = c.id
                       ORDER BY cl.line_no
                       LIMIT 1
                   ), '') AS warehouse
            FROM production_completion c
            JOIN production_task t ON t.id = c.task_id
            ORDER BY c.created_at DESC
            """));
    }

    private ListSqlQuery.Source outsourcingWorkOrderRows() {
        return source("""
            SELECT h.id::text AS id,
                   h.bill_no AS "billNo",
                   COALESCE(h.source_bill_no, '') AS "sourceBillNo",
                   h.supplier_code_snapshot AS "supplierCode",
                   h.supplier_name_snapshot AS "supplierName",
                   l.product_code_snapshot AS "productCode",
                   l.product_name_snapshot AS "productName",
                   COALESCE(l.product_spec_snapshot, p.spec, '') AS spec,
                   l.bom_code_snapshot AS "bomCode",
                   l.bom_version_no AS "bomVersion",
                   COALESCE(l.product_unit_snapshot, '') AS unit,
                   trim_scale(l.qty)::text AS qty,
                   COALESCE((SELECT string_agg(c.product_code_snapshot||' '||trim_scale(c.issued_qty)||'/'||trim_scale(c.required_qty)
                       ||coalesce(c.product_unit_snapshot,''),'、' ORDER BY c.line_no)
                       FROM outsourcing_work_order_component c WHERE c.work_order_id=h.id), '无需发料') AS "issuedQty",
                   trim_scale(l.received_qty)::text AS "receivedQty",
                   COALESCE(to_char(l.plan_delivery_date, 'YYYY-MM-DD'), '') AS "planDeliveryDate",
                   CASE
                       WHEN h.close_status = 'CLOSED' THEN '已结案'
                       WHEN h.status = 'AUDITED' THEN '已审核'
                       WHEN h.status = 'REVERSED' THEN '已反审核'
                       WHEN h.status = 'VOID' THEN '已作废'
                       ELSE '草稿'
                   END AS status
            FROM outsourcing_work_order h
            JOIN outsourcing_work_order_line l ON l.work_order_id = h.id
            LEFT JOIN md_product p ON p.id = l.product_id
            ORDER BY h.updated_at DESC, h.id, l.line_no
            """);
    }

    private ListSqlQuery.Source outsourcingIssueRows() {
        return source("""
            SELECT (h.id::text || '-' || l.line_no::text) AS id,
                   h.bill_no AS "billNo",
                   h.source_work_order_no AS "sourceOrderNo",
                   h.supplier_name_snapshot AS "supplierName",
                   l.product_code_snapshot AS "productCode",
                   l.product_name_snapshot AS "productName",
                   COALESCE(l.product_spec_snapshot, p.spec, '') AS spec,
                   COALESCE(l.warehouse_code_snapshot, '') AS warehouse,
                   COALESCE(l.product_unit_snapshot, '') AS unit,
                   trim_scale(l.qty)::text AS qty,
                   CASE
                       WHEN h.status = 'AUDITED' THEN '已审核'
                       WHEN h.status = 'REVERSED' THEN '已反审核'
                       WHEN h.status = 'VOID' THEN '已作废'
                       ELSE '草稿'
                   END AS status
            FROM outsourcing_material_issue h
            JOIN outsourcing_material_issue_line l ON l.issue_id = h.id
            LEFT JOIN md_product p ON p.id = l.product_id
            ORDER BY h.updated_at DESC, l.line_no
            """);
    }

    private ListSqlQuery.Source outsourcingReceiptRows() {
        return source("""
            SELECT (h.id::text || '-' || l.line_no::text) AS id,
                   h.bill_no AS "billNo",
                   h.source_work_order_no AS "sourceOrderNo",
                   h.supplier_name_snapshot AS "supplierName",
                   l.product_code_snapshot AS "productCode",
                   l.product_name_snapshot AS "productName",
                   COALESCE(l.product_spec_snapshot, p.spec, '') AS spec,
                   COALESCE(l.warehouse_code_snapshot, '') AS warehouse,
                   COALESCE(l.product_unit_snapshot, '') AS unit,
                   trim_scale(l.qty)::text AS qty,
                   CASE
                       WHEN h.status = 'AUDITED' THEN '已审核'
                       WHEN h.status = 'REVERSED' THEN '已反审核'
                       WHEN h.status = 'VOID' THEN '已作废'
                       ELSE '草稿'
                   END AS status
            FROM outsourcing_receipt h
            JOIN outsourcing_receipt_line l ON l.receipt_id = h.id
            LEFT JOIN md_product p ON p.id = l.product_id
            ORDER BY h.updated_at DESC, l.line_no
            """);
    }

    private ListSqlQuery.Source outsourcingReturnRows() {
        return source("""
            SELECT (h.id::text || '-' || l.line_no::text) AS id,
                   h.bill_no AS "billNo", h.version,
                   h.source_receipt_no AS "sourceOrderNo",
                   h.supplier_name_snapshot AS "supplierName",
                   l.product_code_snapshot AS "productCode",
                   l.product_name_snapshot AS "productName",
                   COALESCE(l.product_spec_snapshot, p.spec, '') AS spec,
                   COALESCE(l.warehouse_code_snapshot, '') AS warehouse,
                   COALESCE(l.product_unit_snapshot, '') AS unit,
                   trim_scale(l.qty)::text AS qty,
                   CASE
                       WHEN h.status = 'AUDITED' THEN '已审核'
                       WHEN h.status = 'REVERSED' THEN '已反审核'
                       WHEN h.status = 'VOID' THEN '已作废'
                       ELSE '草稿'
                   END AS status
            FROM outsourcing_return h
            JOIN outsourcing_return_line l ON l.return_id = h.id
            LEFT JOIN md_product p ON p.id = l.product_id
            ORDER BY h.updated_at DESC, l.line_no
            """);
    }

    private ListSqlQuery.Source outsourcingScrapRows() {
        return source("""
            SELECT (h.id::text || '-' || l.line_no::text) AS id,
                   h.bill_no AS "billNo", h.version,
                   h.source_receipt_no AS "sourceOrderNo",
                   h.supplier_name_snapshot AS "supplierName",
                   l.product_code_snapshot AS "productCode",
                   l.product_name_snapshot AS "productName",
                   COALESCE(l.product_spec_snapshot, p.spec, '') AS spec,
                   COALESCE(l.warehouse_code_snapshot, '') AS warehouse,
                   COALESCE(l.product_unit_snapshot, '') AS unit,
                   trim_scale(l.qty)::text AS qty,
                   CASE
                       WHEN h.status = 'AUDITED' THEN '已审核'
                       WHEN h.status = 'REVERSED' THEN '已反审核'
                       WHEN h.status = 'VOID' THEN '已作废'
                       ELSE '草稿'
                   END AS status
            FROM outsourcing_scrap h
            JOIN outsourcing_scrap_line l ON l.scrap_id = h.id
            LEFT JOIN md_product p ON p.id = l.product_id
            ORDER BY h.updated_at DESC, l.line_no
            """);
    }

    private ListSqlQuery.Source bomRows() {
        return source("""
            SELECT b.id::text AS id,
                   b.code,
                   COALESCE(b.bom_category, '') AS "bomCategory",
                   p.code AS "productCode",
                   p.name AS "productName",
                   COALESCE(p.spec, '') AS spec,
                   COALESCE(p.unit, '') AS unit,
                   trim_scale(p.net_weight)::text AS "netWeight",
                   trim_scale(p.gross_weight)::text AS "grossWeight",
                   trim_scale(b.qty)::text AS qty, %s AS revision,
                   b.version_no AS "versionNo",
                   CASE WHEN b.is_current THEN '是' ELSE '否' END AS "isCurrent",
                   CASE WHEN b.audit_status = 'AUDITED' THEN '已审核' ELSE '未审核' END AS "auditStatus",
                   b.enabled AS enabled,
                   CASE WHEN b.enabled THEN '启用' ELSE '禁用' END AS status,
                   COALESCE(b.remark, '') AS remark,
                   COALESCE(b.updated_by_name, '-') AS "updatedBy",
                   to_char(b.updated_at AT TIME ZONE (SELECT default_time_zone FROM sys_business_params WHERE id=1), 'YYYY-MM-DD HH24:MI:SS') AS "updatedAt"
            FROM prod_bom b
            JOIN md_product p ON p.id = b.product_id
            ORDER BY b.updated_at DESC, b.code
            """.formatted(com.bld.erp.production.application.BomIntegrity.REVISION));
    }

    private ListSqlQuery.Source roleRows() {
        return source("""
            SELECT r.id::text AS id,
                   r.code,
                   r.name,
                   CASE WHEN r.enabled THEN '启用' ELSE '禁用' END AS status,
                   COALESCE(string_agg(p.permission_code, ', ' ORDER BY p.permission_code) FILTER (WHERE p.enabled), '') AS permissions
            FROM sys_role r
            LEFT JOIN sys_permission p ON p.role_id = r.id
              AND p.permission_code NOT IN ('finance.settle', 'finance.report.view')
            GROUP BY r.id, r.code, r.name, r.enabled
            ORDER BY r.code
            """);
    }

}
