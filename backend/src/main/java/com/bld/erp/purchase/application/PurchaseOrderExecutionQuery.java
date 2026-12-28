package com.bld.erp.purchase.application;

public final class PurchaseOrderExecutionQuery {
    private PurchaseOrderExecutionQuery() {}

    private static final String EXECUTION = execution(PurchaseReceiptQuantityQuery.sql());

    private static String execution(String quantities) {
        return """
        WITH quantities AS (
        """ + quantities + """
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
            q.over_received_qty AS "overReceivedQty", q.receivable_with_tolerance AS capacity,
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
          SELECT *, CASE WHEN warning='' THEN capacity ELSE 0 END AS "receivableWithTolerance",
            CASE WHEN warning='' THEN available ELSE 0 END AS "remainingQty",
            CASE WHEN "documentStatus"='VOID' THEN '作废' WHEN "documentStatus"='DRAFT' THEN '草稿'
              WHEN "closeStatus"='CLOSED' THEN '订单关闭' WHEN "lineCloseStatus"='CLOSED' THEN '行关闭'
              WHEN "frozenStatus"='FROZEN' OR "lineFrozenStatus"='FROZEN' THEN '冻结'
              WHEN warning<>'' THEN '异常' WHEN "effectiveQty"=0 THEN '未收'
              WHEN "effectiveQty"<"orderQty" THEN '部分收' ELSE '已收齐' END AS status
          FROM facts
        )
        """;
    }

    public static String tracking() { return EXECUTION; }

    /** Use the same warnings for draft allocation, selectors and audit as for tracking. */
    public static String receiptSources() {
        return EXECUTION + RECEIPT_SOURCES;
    }

    /** Bind the inclusive deadline once, before aggregating any receipts. */
    public static String dueReceiptSources() {
        return execution(PurchaseReceiptQuantityQuery.dueSql()) + RECEIPT_SOURCES;
    }

    private static final String RECEIPT_SOURCES = """
            SELECT q.order_id, q.order_line_id, q.gross_received_qty, q.total_returned_qty,
                   q.credited_return_qty, q.pending_review_qty, q.net_received_qty, q.effective_received_qty,
                   q.invalid_basis, q.source_executable, q.over_received_qty, q.policy_version, q.current_limit,
                   e.warning, e."remainingQty" AS remaining_qty, e."receivableWithTolerance" AS receivable_with_tolerance
            FROM quantities q JOIN execution e ON e."orderLineId"=q.order_line_id
            """;

    public static String supply() {
        return EXECUTION + """
            SELECT l.id, e."billNo" bill_no, l.line_no, l.product_id, l.warehouse_id, e.unit, l.plan_delivery_date, e.version,
                   e."remainingQty" AS qty
            FROM execution e JOIN purchase_order_line l ON l.id=e."orderLineId"
            JOIN quantities q ON q.order_line_id=l.id
            WHERE q.source_executable AND NOT q.invalid_basis AND e.warning='' AND e."remainingQty">0
            ORDER BY l.id
            """;
    }
}
