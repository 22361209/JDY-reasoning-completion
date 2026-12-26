package com.bld.erp.purchase.application;

import java.math.BigDecimal;
import com.bld.erp.shared.application.TradeSnapshots;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import com.bld.erp.shared.application.ValidationService;
import org.springframework.http.HttpStatus;
import com.bld.erp.system.tenant.TenantContext;
import com.bld.erp.system.tenant.TenantJdbc;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

@Service
public class PurchasePlanAppService {
    private static final TradeSnapshots.Kind KIND = TradeSnapshots.Kind.PURCHASE_PLAN;
    private final TradeSnapshots snapshots;
    private final TenantJdbc jdbcTemplate;
    private final ValidationService validationService;

    public PurchasePlanAppService(
        TradeSnapshots snapshots, TenantJdbc jdbcTemplate,
        ValidationService validationService
    ) {
        this.snapshots = snapshots;
        this.jdbcTemplate = jdbcTemplate;
        this.validationService = validationService;
    }

    public Map<String, Object> detail(String billNo) {
        TenantContext.requireTenant();
        var normalizedBillNo = validationService.required(billNo, "采购计划单号");
        var headers = jdbcTemplate.queryForList("""
            SELECT plan.id::text AS id,
                   plan.bill_no AS "billNo",
                   plan.source_requisition_id::text AS "sourceRequisitionId",
                   plan.source_requisition_no AS "sourceRequisitionNo",
                   plan.supplier_id::text AS "supplierId",
                   COALESCE(plan.supplier_code_snapshot, supplier.code) AS "supplierCode",
                   COALESCE(plan.supplier_name_snapshot, supplier.name) AS "supplierName",
                   to_char(plan.bill_date, 'YYYY-MM-DD') AS "billDate",
                   plan.department,
                   plan.status,
                   plan.owner_name AS "ownerName",
                   to_char(plan.created_at, 'YYYY-MM-DD HH24:MI:SS') AS "createdAt",
                   to_char(plan.updated_at, 'YYYY-MM-DD HH24:MI:SS') AS "updatedAt",
                   plan.retired_at AS "retiredAt", plan.version
            FROM purchase_plan plan
            JOIN md_supplier supplier ON supplier.id = plan.supplier_id
            WHERE plan.bill_no = ?
            """, normalizedBillNo);
        if (headers.isEmpty()) {
            throw notFound("采购计划不存在");
        }
        var lines = jdbcTemplate.queryForList("""
            SELECT line.id::text AS id,
                   line.line_no AS "lineNo",
                   line.source_requisition_line_id::text AS "sourceRequisitionLineId",
                   line.source_requisition_no AS "sourceRequisitionNo",
                   line.source_requisition_line_no AS "sourceRequisitionLineNo",
                   line.product_id::text AS "productId",
                   COALESCE(line.product_code_snapshot, product.code) AS "productCode",
                   COALESCE(line.product_name_snapshot, product.name) AS "productName",
                   COALESCE(line.product_spec_snapshot, product.spec, '') AS spec,
                   COALESCE(line.product_unit_snapshot, product.unit, '') AS unit,
                   trim_scale(COALESCE(line.net_weight_snapshot, product.net_weight))::text AS "netWeight",
                   trim_scale(COALESCE(line.gross_weight_snapshot, product.gross_weight))::text AS "grossWeight",
                   line.warehouse_id::text AS "warehouseId",
                   warehouse.code AS "warehouseCode",
                   line.qty,
                   COALESCE(line.ordered_qty, 0) AS "orderedQty",
                   GREATEST(line.qty - COALESCE(line.ordered_qty, 0), 0) AS "remainingOrderQty",
                   line.unit_price_snapshot AS "unitPrice",
                   line.tax_rate_snapshot AS "taxRate",
                   to_char(line.plan_delivery_date, 'YYYY-MM-DD') AS "planDeliveryDate"
            FROM purchase_plan plan
            JOIN purchase_plan_line line ON line.plan_id = plan.id
            JOIN md_product product ON product.id = line.product_id
            LEFT JOIN md_warehouse warehouse ON warehouse.id = line.warehouse_id
            WHERE plan.bill_no = ?
            ORDER BY line.line_no
            """, normalizedBillNo);
        var totalQty = lines.stream()
            .map(line -> (BigDecimal) line.get("qty"))
            .reduce(BigDecimal.ZERO, BigDecimal::add);
        var document = new LinkedHashMap<String, Object>(headers.get(0));
        document.put("totalQty", totalQty);
        document.put("lineCount", lines.size());
        return snapshots.detail(KIND, normalizedBillNo, Map.of(
            "action", "DETAIL",
            "document", document,
            "lines", lines
        ));
    }

    private ResponseStatusException notFound(String message) {
        return new ResponseStatusException(HttpStatus.NOT_FOUND, message);
    }
}
