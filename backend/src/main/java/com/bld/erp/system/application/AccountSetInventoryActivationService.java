package com.bld.erp.system.application;

import java.sql.Timestamp;
import java.sql.SQLException;
import java.time.Instant;
import java.util.Map;
import java.util.UUID;

import com.bld.erp.shared.application.OperationLogCommand;
import com.bld.erp.shared.application.OperationLogService;
import com.bld.erp.system.security.CurrentSessionService;
import org.springframework.dao.DataAccessException;
import org.springframework.http.HttpStatus;
import com.bld.erp.system.tenant.PlatformJdbc;
import com.bld.erp.system.tenant.TenantContext;
import com.bld.erp.system.tenant.TenantJdbc;
import com.bld.erp.system.tenant.TenantTransactional;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.web.server.ResponseStatusException;

/** Coordinates opening stock and formal posting on the routed business transaction. */
@Service
public class AccountSetInventoryActivationService {
    private static final String LOCKED_MESSAGE = "本账套已正式启用或已有正式库存记录，期初已锁定，请通过正常库存单据调整";
    private final TenantJdbc jdbcTemplate;
    private final CurrentSessionService currentSessionService;
    private final OperationLogService operationLogService;

    public AccountSetInventoryActivationService(
        TenantJdbc jdbcTemplate,
        CurrentSessionService currentSessionService,
        OperationLogService operationLogService
    ) {
        this.jdbcTemplate = jdbcTemplate;
        this.currentSessionService = currentSessionService;
        this.operationLogService = operationLogService;
    }

    @TenantTransactional(readOnly = true)
    public Activation currentActivation() {
        var account = currentAccount(false, false);
        return effectiveActivation(account);
    }

    @TenantTransactional
    public Map<String, Object> repairLockedInitialization(String expectedAccountSetId) {
        if (!"ADMIN".equals(currentSessionService.currentRoleCode())) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "仅管理员可补齐初始化状态");
        }
        var account = currentAccount(true, false);
        requireTarget(account, expectedAccountSetId);
        if (!isLocked(account) || !Boolean.FALSE.equals(account.get("initialized"))) {
            throw conflict("仅可补齐未初始化且期初已锁定的历史账套");
        }
        var id = account.get("id").toString();
        int updated = jdbcTemplate.update("""
            UPDATE tenant_runtime_state
            SET initialized = TRUE, initialized_at = now(), updated_at = now(), version = version + 1
            WHERE account_set_id = ?::uuid AND NOT initialized AND inventory_opening_locked
            """, id);
        mirrorAfterCommit();
        if (updated != 1) throw conflict("账套状态已变化，请刷新");
        operationLogService.logCurrent(OperationLogCommand.success(
            "SYSTEM", "REPAIR_LOCKED_INITIALIZATION", "sys_account_set", UUID.fromString(id),
            account.get("code").toString(), OperationLogCommand.ActorMode.CURRENT_USER, null,
            OperationLogCommand.state(OperationLogCommand.StateField.INITIALIZED, false,
                OperationLogCommand.StateField.LOCKED, true),
            OperationLogCommand.state(OperationLogCommand.StateField.INITIALIZED, true,
                OperationLogCommand.StateField.LOCKED, true),
            "补齐历史账套初始化状态，保留期初锁"
        ));
        return Map.of("ok", true, "message", "初始化状态已补齐，业务数据、编号规则与期初锁均已保留。");
    }

    private void requirePlatformAdmin() {
        if (!"ADMIN".equals(currentSessionService.platformRoleCode())) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "仅平台超级管理员可操作");
        }
    }

    @TenantTransactional
    public Activation activateCurrent(String expectedAccountSetId) {
        requirePlatformAdmin();
        var account = currentAccount(true, false);
        requireTarget(account, expectedAccountSetId);
        requireInitialized(account);
        if (!isLocked(account)) {
            seal(account, firstFormalFact() == null ? "MANUAL" : "EXISTING_FORMAL_STOCK", true);
        }
        return persistedActivation(account);
    }

    @TenantTransactional(propagation = Propagation.MANDATORY)
    public void assertOpeningEditable(String expectedAccountSetId) {
        var account = currentAccount(true, false);
        assertExpectedAccount(account, expectedAccountSetId);
        assertOpen(account);
    }

    @TenantTransactional(propagation = Propagation.MANDATORY)
    public void beforeStockPosting(boolean formal) {
        // TEST facts must not activate a real account, but still coordinate with reset/opening.
        var account = currentAccount(true, false);
        if (formal) requireInitialized(account);
        if (formal) {
            jdbcTemplate.update("""
                UPDATE tenant_runtime_state SET first_formal_stock_at=clock_timestamp()
                WHERE singleton_key AND first_formal_stock_at IS NULL
                """);
        }
        if (formal && !isLocked(account)) {
            seal(account, firstFormalFact() == null ? "FIRST_FORMAL_STOCK" : "EXISTING_FORMAL_STOCK", false);
        }
    }

    @TenantTransactional(propagation = Propagation.MANDATORY)
    public Map<String, Object> lockForInitialization(String expectedAccountSetId) {
        requirePlatformAdmin();
        var account = currentAccount(true, true);
        requireTarget(account, expectedAccountSetId);
        assertOpen(account);
        jdbcTemplate.execute("SET LOCAL lock_timeout = '1s'");
        return account;
    }

    private Map<String, Object> currentAccount(boolean lock, boolean nowait) {
        var context = TenantContext.current().filter(TenantContext.Snapshot::isTenant)
            .orElseThrow(() -> conflict("业务请求缺少绑定的账套范围"));
        var accountSetId = currentSessionService.currentAccountSetId();
        if (!context.accountSetId().equals(accountSetId)) {
            throw conflict("当前会话与请求账套不一致");
        }
        java.util.List<Map<String, Object>> rows;
        try {
            rows = jdbcTemplate.queryForList("""
                SELECT account_set_id::text AS id, account_set_code AS code, initialized, inventory_opening_locked AS locked,
                       inventory_opening_locked_at AS "lockedAt", inventory_opening_lock_reason AS "lockReason"
                FROM tenant_runtime_state WHERE account_set_id = ?::uuid
                """ + (lock ? " FOR UPDATE" + (nowait ? " NOWAIT" : "") : ""), accountSetId);
        } catch (DataAccessException exception) {
            throw nowait ? initializationLockFailure(exception) : exception;
        }
        if (rows.isEmpty()) {
            throw conflict("当前账套注册信息不存在");
        }
        var account = rows.getFirst();
        return account;
    }

    static void requireTarget(Map<String, Object> account, String expectedAccountSetId) {
        if (expectedAccountSetId == null || expectedAccountSetId.isBlank()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "请确认目标账套后重试");
        }
        assertExpectedAccount(account, expectedAccountSetId);
    }

    private static void assertExpectedAccount(Map<String, Object> account, String expectedAccountSetId) {
        if (expectedAccountSetId != null && !expectedAccountSetId.equals(account.get("id"))) {
            throw conflict("当前账套已切换，请刷新页面后重试");
        }
    }

    private void assertOpen(Map<String, Object> account) {
        if (isLocked(account) || firstFormalFact() != null) {
            throw conflict(LOCKED_MESSAGE);
        }
    }

    private Instant firstFormalFact() {
        return jdbcTemplate.queryForObject("""
            SELECT min(occurred_at) FROM inv_stock_txn
            WHERE trace_quality IS DISTINCT FROM 'TEST'
              AND (txn_type IS DISTINCT FROM 'OPENING_STOCK' OR source_bill_type IS DISTINCT FROM 'OPENING_STOCK')
            """,
            (rs, rowNum) -> rs.getTimestamp(1) == null ? null : rs.getTimestamp(1).toInstant());
    }

    private Activation effectiveActivation(Map<String, Object> account) {
        if (!isLocked(account)) {
            var historicalAt = firstFormalFact();
            if (historicalAt != null) {
                return new Activation(String.valueOf(account.get("id")), String.valueOf(account.get("code")),
                    "LOCKED", historicalAt, "EXISTING_FORMAL_STOCK");
            }
        }
        return persistedActivation(account);
    }

    private void requireInitialized(Map<String, Object> account) {
        if (!Boolean.TRUE.equals(account.get("initialized"))) {
            throw conflict("账套尚未初始化，不能正式启用或进行正式库存过账");
        }
    }

    @org.springframework.beans.factory.annotation.Autowired
    private PlatformJdbc platform;

    void mirrorAfterCommit() {
        var route = TenantContext.requireTenant();
        var state = jdbcTemplate.queryForMap("SELECT * FROM tenant_runtime_state WHERE singleton_key");
        org.springframework.transaction.support.TransactionSynchronizationManager.registerSynchronization(
            new org.springframework.transaction.support.TransactionSynchronization() {
                public void afterCommit() {
                    if (!CurrentSessionService.deferTransferMirror(this::mirror)) mirror();
                }

                private void mirror() {
                    try {
                        platform.update("""
                        UPDATE sys_account_set SET initialized=?, initialized_at=?, inventory_opening_locked=?,
                            inventory_opening_locked_at=?, inventory_opening_lock_reason=?, version=version+1
                        WHERE id=?::uuid AND database_id=?::uuid AND route_version=?
                          AND (NOT inventory_opening_locked OR ?)
                        """, state.get("initialized"), state.get("initialized_at"), state.get("inventory_opening_locked"),
                        state.get("inventory_opening_locked_at"), state.get("inventory_opening_lock_reason"),
                        route.accountSetId(), route.databaseId(), route.routeVersion(), state.get("inventory_opening_locked"));
                    } catch (org.springframework.dao.DataAccessException ex) {
                        org.slf4j.LoggerFactory.getLogger(AccountSetInventoryActivationService.class)
                            .warn("期初锁已提交，等待平台对账 {}",route.accountSetId());
                    }
                }
            });
    }

    private void seal(Map<String, Object> account, String reason, boolean manual) {
        var lockedAt = jdbcTemplate.queryForObject("""
            UPDATE tenant_runtime_state
            SET inventory_opening_locked = TRUE, inventory_opening_locked_at = clock_timestamp(),
                inventory_opening_lock_reason = ?, updated_at = now(), version = version + 1
            WHERE account_set_id = ?::uuid AND inventory_opening_locked = FALSE
            RETURNING inventory_opening_locked_at
            """, Timestamp.class, reason, account.get("id"));
        mirrorAfterCommit();
        account.put("locked", true);
        account.put("lockedAt", lockedAt);
        account.put("lockReason", reason);
        operationLogService.logCurrent(OperationLogCommand.success(
            "SYSTEM", "ACTIVATE_INVENTORY", "sys_account_set", UUID.fromString(String.valueOf(account.get("id"))),
            String.valueOf(account.get("code")),
            manual ? OperationLogCommand.ActorMode.CURRENT_USER : OperationLogCommand.ActorMode.SYSTEM,
            null, OperationLogCommand.state(OperationLogCommand.StateField.LOCKED, false),
            OperationLogCommand.state(OperationLogCommand.StateField.LOCKED, true), reason
        ));
    }

    private Activation persistedActivation(Map<String, Object> account) {
        var lockedAt = account.get("lockedAt");
        return new Activation(String.valueOf(account.get("id")), String.valueOf(account.get("code")),
            isLocked(account) ? "LOCKED" : "OPEN", lockedAt == null ? null : ((Timestamp) lockedAt).toInstant(),
            (String) account.get("lockReason"));
    }

    private boolean isLocked(Map<String, Object> account) {
        return Boolean.TRUE.equals(account.get("locked"));
    }

    private RuntimeException initializationLockFailure(DataAccessException exception) {
        // PostgreSQL NOWAIT is 55P03; Spring may leave it uncategorized. Do not
        // relabel deadlocks, missing relations, permissions or other SQL failures.
        for (Throwable cause = exception; cause != null; cause = cause.getCause()) {
            if (cause instanceof SQLException sqlException && "55P03".equals(sqlException.getSQLState())) {
                return conflict("账套正在执行其他业务操作，暂不能初始化，请稍后重试");
            }
        }
        return exception;
    }

    private static ResponseStatusException conflict(String message) {
        return new ResponseStatusException(HttpStatus.CONFLICT, message);
    }

    public record Activation(String accountSetId, String accountSetCode, String state, Instant lockedAt, String lockReason) {
    }
}
