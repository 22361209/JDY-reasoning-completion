package com.bld.erp.system.application;

import com.bld.erp.system.tenant.TenantJdbc;

public final class AccountSetMaintenanceService {
    private AccountSetMaintenanceService() {}

    public static void reconcileAfterRestore(TenantJdbc jdbc) {
        jdbc.update("DELETE FROM doc_edit_lock");
        expireRestoredImportBatches(jdbc);
        recalculatePurchasePlanReservations(jdbc);
    }

    private static void expireRestoredImportBatches(TenantJdbc jdbc) {
        jdbc.update("""
            UPDATE md_import_batch
            SET status = 'EXPIRED',
                fitment_plan = CASE WHEN fitment_mode IS NOT NULL THEN '{}'::jsonb END,
                partner_price_plan = CASE WHEN partner_price_plan IS NOT NULL THEN '{"expired":true}'::jsonb END,
                committed_rows = 0,
                committed_at = NULL,
                rows_payload = '[]'::jsonb,
                payload_cleared_at = GREATEST(now(), created_at),
                updated_at = GREATEST(now(), created_at),
                version = version + 1
            WHERE status IN ('VALIDATED', 'INVALID', 'STALE', 'FAILED')
            """);
    }

    private static void recalculatePurchasePlanReservations(TenantJdbc jdbc) {
        jdbc.update("""
            UPDATE purchase_requisition_line source_line
            SET planned_qty = COALESCE((
                    SELECT SUM(plan_line.qty)
                    FROM purchase_plan_line plan_line
                    JOIN purchase_plan plan ON plan.id = plan_line.plan_id
                    WHERE plan.status = 'AUDITED' AND plan.retired_at IS NULL
                      AND plan_line.source_requisition_line_id = source_line.id
                ), 0),
                updated_at = now()
            WHERE source_line.planned_qty IS DISTINCT FROM COALESCE((
                    SELECT SUM(plan_line.qty)
                    FROM purchase_plan_line plan_line
                    JOIN purchase_plan plan ON plan.id = plan_line.plan_id
                    WHERE plan.status = 'AUDITED' AND plan.retired_at IS NULL
                      AND plan_line.source_requisition_line_id = source_line.id
                ), 0)
            """);
    }

}
