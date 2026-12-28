package com.bld.erp.purchase.application;

/** Fixed, tenant-routed purchase facts shared by writes, selectors and lists. */
public final class PurchaseReceiptQuantityQuery {
    private PurchaseReceiptQuantityQuery() {}

    /** Includes drafts so the very same source snapshot can be used before audit. */
    public static String returnFactsSql() {
        return returnFactsSql(false);
    }

    private static String returnFactsSql(boolean dueOnly) {
        // Select whole return documents. Their stored basis covers every sibling line.
        String returns = dueOnly ? """
                WHERE pr.id IN (
                    SELECT rl.bill_id FROM due_receipt_lines d
                    JOIN purchase_return_line rl ON rl.source_in_no=d.in_no AND rl.source_line_no=d.in_line_no
                )
                """ : "";
        return """
            WITH source_lines AS (
                SELECT pr.id AS return_id, pr.bill_no, pr.status, pr.version,
                       pr.replenishment_basis AS basis,
                       rl.id AS return_line_id, rl.line_no AS return_line_no, rl.qty,
                       rl.product_id, rl.warehouse_id,
                       COALESCE(rl.product_code_snapshot, p.code) AS product_code,
                       COALESCE(rl.product_name_snapshot, p.name) AS product_name,
                       rl.source_in_no, rl.source_line_no AS source_in_line_no,
                       pi.id AS source_in_id, il.id AS source_in_line_id,
                       il.source_order_no, il.source_line_no AS source_order_line_no,
                       po.id AS order_id, ol.id AS order_line_id,
                       to_jsonb(pi)::text AS source_in_snapshot,
                       to_jsonb(il)::text AS source_in_line_snapshot,
                       to_jsonb(po)::text AS source_order_snapshot,
                       to_jsonb(ol)::text AS source_order_line_snapshot,
                       (NULLIF(btrim(il.source_order_no), '') IS NULL AND il.source_line_no IS NULL) AS no_order,
                       COALESCE(pi.status = 'AUDITED' AND pi.red_source_bill_id IS NULL
                         AND il.qty > 0 AND rl.qty > 0
                         AND il.product_id = rl.product_id AND il.warehouse_id = rl.warehouse_id
                         AND pi.supplier_id = pr.supplier_id
                         AND NOT EXISTS (SELECT 1 FROM purchase_in red
                                         WHERE red.red_source_bill_id = pi.id AND red.status <> 'VOID')
                         AND ((NULLIF(btrim(il.source_order_no), '') IS NULL AND il.source_line_no IS NULL)
                           OR (po.status = 'AUDITED' AND ol.id IS NOT NULL
                               AND ol.product_id = il.product_id AND po.supplier_id = pi.supplier_id
                               AND po.currency = pi.currency)), FALSE) AS source_valid
                FROM purchase_return pr
                JOIN purchase_return_line rl ON rl.bill_id = pr.id
                JOIN md_product p ON p.id = rl.product_id
                LEFT JOIN purchase_in pi ON pi.bill_no = rl.source_in_no
                LEFT JOIN purchase_in_line il ON il.bill_id = pi.id AND il.line_no = rl.source_line_no
                LEFT JOIN purchase_order po ON po.bill_no = il.source_order_no
                LEFT JOIN purchase_order_line ol ON ol.order_id = po.id AND ol.line_no = il.source_line_no
            """ + returns + """
            ), snapshots AS (
                SELECT return_id, bool_and(source_valid) AS sources_valid,
                       jsonb_agg(jsonb_build_object(
                         'returnLineId', return_line_id::text, 'returnLineNo', return_line_no, 'qty', qty,
                         'productId', product_id::text, 'warehouseId', warehouse_id::text,
                         'sourceInId', source_in_id::text, 'sourceInLineId', source_in_line_id::text,
                         'sourceInNo', source_in_no, 'sourceInLineNo', source_in_line_no,
                         'sourceOrderId', order_id::text, 'sourceOrderLineId', order_line_id::text,
                         'sourceOrderNo', source_order_no, 'sourceOrderLineNo', source_order_line_no,
                         'applicability', CASE WHEN no_order THEN 'NO_ORDER' ELSE 'ORDER' END
                       ) ORDER BY return_line_id::text) AS expected_lines
                FROM source_lines GROUP BY return_id
            )
            SELECT sl.*, sn.expected_lines, sn.sources_valid,
                   COALESCE(sn.sources_valid
                     AND sl.basis->'schemaVersion' = '1'::jsonb
                     AND sl.basis->>'documentId' = sl.return_id::text
                     AND sl.basis->>'policy' IN ('AUTO', 'HISTORICAL_REVIEW')
                     AND sl.basis->'lines' = sn.expected_lines, FALSE) AS basis_valid,
                   (NOT sn.sources_valid OR (sl.basis IS NOT NULL
                     AND NOT COALESCE(sl.basis->'schemaVersion' = '1'::jsonb
                       AND sl.basis->>'documentId' = sl.return_id::text
                       AND (sl.basis->>'policy' = 'LEGACY_PENDING'
                         OR (sl.basis->>'policy' IN ('AUTO', 'HISTORICAL_REVIEW')
                             AND sl.basis->'lines' = sn.expected_lines)), FALSE))) AS invalid_basis
            FROM source_lines sl JOIN snapshots sn ON sn.return_id = sl.return_id
            """;
    }

    /** One row per real order line. No caller-supplied SQL or relation names. */
    public static String sql() {
        return quantities(false);
    }

    static String dueSql() {
        return quantities(true);
    }

    private static String quantities(boolean dueOnly) {
        String receipts = dueOnly ? """
            WITH due_orders AS MATERIALIZED (
                SELECT l.id,po.bill_no,l.line_no
                FROM purchase_order_line l JOIN purchase_order po ON po.id=l.order_id
                WHERE l.plan_delivery_date <= ? AND po.status='AUDITED'
                  AND po.close_status='OPEN' AND po.frozen_status='NORMAL'
                  AND l.line_close_status='OPEN' AND l.line_frozen_status='NORMAL'
            ), due_receipt_lines AS MATERIALIZED (
                SELECT d.id AS order_line_id,pi.bill_no AS in_no,il.line_no AS in_line_no,il.qty,pi.status
                FROM due_orders d JOIN purchase_in_line il
                  ON il.source_order_no=d.bill_no AND il.source_line_no=d.line_no
                JOIN purchase_in pi ON pi.id=il.bill_id
            ), receipts AS (
                SELECT order_line_id,SUM(qty) AS gross_received_qty
                FROM due_receipt_lines WHERE status='AUDITED' GROUP BY order_line_id
            """ : """
            WITH receipts AS (
                SELECT ol.id AS order_line_id, SUM(il.qty) AS gross_received_qty
                FROM purchase_in pi
                JOIN purchase_in_line il ON il.bill_id = pi.id
                JOIN purchase_order po ON po.bill_no = il.source_order_no
                JOIN purchase_order_line ol ON ol.order_id = po.id AND ol.line_no = il.source_line_no
                WHERE pi.status = 'AUDITED' GROUP BY ol.id
            """;
        return receipts + """
            ), return_facts AS (
            """ + returnFactsSql(dueOnly) + """
            ), return_totals AS (
                SELECT order_line_id, SUM(qty) AS total_returned_qty,
                       SUM(CASE WHEN basis_valid THEN qty ELSE 0 END) AS credited_return_qty,
                       bool_or(invalid_basis) AS invalid_basis
                FROM return_facts WHERE status = 'AUDITED' AND order_line_id IS NOT NULL
                GROUP BY order_line_id
            ), quantities AS (
                SELECT ol.order_id, ol.id AS order_line_id, ol.qty AS order_qty, bp.version AS policy_version,
                       ol.receipt_policy_version, ol.receipt_limit, %s AS current_limit,
                       (po.status='AUDITED' AND po.close_status='OPEN' AND po.frozen_status='NORMAL'
                         AND ol.line_close_status='OPEN' AND ol.line_frozen_status='NORMAL') AS source_executable,
                       COALESCE(r.gross_received_qty, 0) AS gross_received_qty,
                       COALESCE(t.total_returned_qty, 0) AS total_returned_qty,
                       COALESCE(t.credited_return_qty, 0) AS credited_return_qty,
                       COALESCE(t.total_returned_qty, 0) - COALESCE(t.credited_return_qty, 0) AS pending_review_qty,
                       COALESCE(r.gross_received_qty, 0) - COALESCE(t.total_returned_qty, 0) AS net_received_qty,
                       GREATEST(ol.received_qty, COALESCE(r.gross_received_qty, 0) - COALESCE(t.credited_return_qty, 0)) AS effective_received_qty,
                       COALESCE(t.invalid_basis, FALSE) AS invalid_basis
                FROM purchase_order_line ol JOIN purchase_order po ON po.id=ol.order_id
                %s
                JOIN md_product product ON product.id=ol.product_id CROSS JOIN sys_business_params bp
                LEFT JOIN receipts r ON r.order_line_id = ol.id
                LEFT JOIN return_totals t ON t.order_line_id = ol.id
            ), checked AS (
                SELECT *, (invalid_basis OR net_received_qty < 0 OR (effective_received_qty > order_qty AND
                     (receipt_policy_version IS NULL OR receipt_limit IS NULL OR effective_received_qty > receipt_limit
                       OR effective_received_qty <> gross_received_qty-credited_return_qty))) AS invalid
                FROM quantities
            )
            SELECT order_id, order_line_id, gross_received_qty, total_returned_qty, credited_return_qty,
                   pending_review_qty, net_received_qty, effective_received_qty,
                   CASE WHEN source_executable THEN GREATEST(0, order_qty - effective_received_qty) ELSE 0 END AS remaining_qty,
                   greatest(0,effective_received_qty-order_qty) AS over_received_qty,
                   CASE WHEN source_executable AND NOT invalid THEN greatest(0,current_limit-effective_received_qty)
                        ELSE 0 END AS receivable_with_tolerance,
                   source_executable, invalid AS invalid_basis, policy_version, current_limit, order_qty
            FROM checked
            """.formatted(com.bld.erp.shared.application.QuantityTolerance.PURCHASE,
                dueOnly ? "JOIN due_orders d ON d.id=ol.id" : "");
    }
}
