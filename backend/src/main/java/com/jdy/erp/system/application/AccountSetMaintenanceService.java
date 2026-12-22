package com.jdy.erp.system.application;

import java.util.*;
import com.jdy.erp.system.tenant.TenantContext;
import com.jdy.erp.system.tenant.TenantJdbc;
import com.jdy.erp.system.tenant.TenantTransactional;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.http.HttpStatus;

@Service
public class AccountSetMaintenanceService {
    private final TenantJdbc jdbc;
    public AccountSetMaintenanceService(TenantJdbc jdbc) {
        this.jdbc = jdbc;
    }

    public List<Map<String,Object>> currentBackups() {
        throw unavailable();
    }

    public Map<String,Object> backupCurrentAccountSet() {
        throw unavailable();
    }

    public Map<String,Object> restoreCurrentAccountSet(String backupName, String expectedAccountSetId) {
        throw unavailable();
    }

    private ResponseStatusException unavailable() {
        return new ResponseStatusException(HttpStatus.NOT_IMPLEMENTED, "原生数据库备份恢复尚未启用");
    }

    @TenantTransactional
    public void reconcileAfterRestore() {
        TenantContext.requireTenant();
        expireRestoredImportBatches();
        recalculatePurchasePlanReservations();
    }

    private void expireRestoredImportBatches() {
        jdbc.update("""
            UPDATE md_import_batch
            SET status = 'EXPIRED',
                committed_rows = 0,
                committed_at = NULL,
                rows_payload = '[]'::jsonb,
                payload_cleared_at = GREATEST(now(), created_at),
                updated_at = GREATEST(now(), created_at),
                version = version + 1
            WHERE status IN ('VALIDATED', 'INVALID', 'STALE', 'FAILED')
            """);
    }

    private void recalculatePurchasePlanReservations() {
        jdbc.update("""
            UPDATE purchase_requisition_line source_line
            SET planned_qty = COALESCE((
                    SELECT SUM(plan_line.qty)
                    FROM purchase_plan_line plan_line
                    JOIN purchase_plan plan ON plan.id = plan_line.plan_id
                    WHERE plan.status = 'AUDITED'
                      AND plan_line.source_requisition_line_id = source_line.id
                ), 0),
                updated_at = now()
            WHERE source_line.planned_qty IS DISTINCT FROM COALESCE((
                    SELECT SUM(plan_line.qty)
                    FROM purchase_plan_line plan_line
                    JOIN purchase_plan plan ON plan.id = plan_line.plan_id
                    WHERE plan.status = 'AUDITED'
                      AND plan_line.source_requisition_line_id = source_line.id
                ), 0)
            """);
    }

}
