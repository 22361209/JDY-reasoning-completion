package com.bld.erp.system.tenant;

import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/** Both projections can be replayed after either side commits or the process exits. */
@Component
public record TenantReconciliation(PlatformJdbc platform, TenantJdbc tenant, TenantDataSourceRegistry registry,
        @org.springframework.beans.factory.annotation.Qualifier("platformTransactionManager")
        org.springframework.transaction.PlatformTransactionManager manager) {
    private void recoverEmployees(TenantContext.Snapshot route) {
        new org.springframework.transaction.support.TransactionTemplate(manager).executeWithoutResult(tx->{
            if(!platform.queryForObject("SELECT pg_try_advisory_xact_lock(268)",Boolean.class)) return;
            for(var row:platform.queryForList("""
                SELECT employee_id,employee_code FROM employee_creation_pending
                WHERE account_set_id=?::uuid AND database_id=?::uuid AND created_at < now()-interval '30 seconds' ORDER BY created_at LIMIT 100
                """,route.accountSetId(),route.databaseId())) {
                var code=row.get("employee_code");
                var id=row.get("employee_id");
                if(!platform.queryForObject("""
                    SELECT EXISTS(SELECT FROM sys_user_account_set WHERE account_set_id=?::uuid AND employee_code=?)
                    """,Boolean.class,route.accountSetId(),code)) {
                    tenant.update("DELETE FROM md_employee WHERE id=? AND code=? AND version=0",id,code);
                }
                platform.update("DELETE FROM employee_creation_pending WHERE employee_id=?",id);
            }
        });
    }

    @Scheduled(initialDelay=30000,fixedDelay=30000)
    public void retry() {
        for (var account : registry.readyAccounts()) {
            TenantContext.setTenant(account);
            try (var lease = registry.acquire()) {
                var route = TenantContext.requireTenant();
                recoverEmployees(route);
                var state = tenant.queryForMap("SELECT * FROM tenant_runtime_state WHERE singleton_key");
                platform.update("""
                    UPDATE sys_account_set SET initialized=?, initialized_at=?, inventory_opening_locked=?,
                       inventory_opening_locked_at=?,inventory_opening_lock_reason=?,version=version+1
                    WHERE id=?::uuid AND database_id=?::uuid AND route_version=? AND status='READY'
                      AND (NOT inventory_opening_locked OR ?) AND (NOT initialized OR ?)
                      AND (initialized<>? OR inventory_opening_locked<>?)
                    """,state.get("initialized"),state.get("initialized_at"),state.get("inventory_opening_locked"),
                    state.get("inventory_opening_locked_at"),state.get("inventory_opening_lock_reason"),
                    route.accountSetId(),route.databaseId(),route.routeVersion(),state.get("inventory_opening_locked"),
                    state.get("initialized"),state.get("initialized"),state.get("inventory_opening_locked"));
                for (var row : platform.queryForList("""
                    SELECT l.* FROM employee_audit_pending p JOIN sys_platform_operation_log l ON l.id=p.log_id
                    WHERE p.account_set_id=?::uuid AND p.database_id=?::uuid ORDER BY l.operated_at LIMIT 100
                    """,route.accountSetId(),route.databaseId())) {
                    tenant.update("""
                        INSERT INTO sys_operation_log(id,module_code,action_code,target_type,target_id,target_no,
                          before_state,after_state,success,failure_reason,operated_by,operated_at,actor_type,
                          actor_username,actor_display_name,account_set_id,account_set_code,account_set_name)
                        VALUES (?,?,?,?,?,?,?,?,true,?,?,?,?,?,?,?::uuid,?,?) ON CONFLICT(id) DO NOTHING
                        """,row.get("id"),row.get("module_code"),row.get("action_code"),row.get("target_type"),
                        row.get("target_id"),row.get("target_no"),row.get("before_state"),row.get("after_state"),
                        row.get("failure_reason"),row.get("operated_by"),row.get("operated_at"),row.get("actor_type"),
                        row.get("actor_username"),row.get("actor_display_name"),route.accountSetId(),
                        route.accountSetCode(),route.accountSetName());
                    platform.update("DELETE FROM employee_audit_pending WHERE log_id=?",row.get("id"));
                }
            } catch (RuntimeException ex) {
                org.slf4j.LoggerFactory.getLogger(TenantReconciliation.class)
                    .warn("跨库对账待重试 {}",account.get("id"));
            } finally { TenantContext.clear(); }
        }
    }
}
