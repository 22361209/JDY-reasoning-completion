package com.jdy.erp.system.application;

import java.sql.Timestamp;
import java.sql.SQLException;
import java.time.Instant;
import java.util.Map;
import java.util.UUID;

import com.jdy.erp.shared.application.OperationLogCommand;
import com.jdy.erp.shared.application.OperationLogService;
import com.jdy.erp.system.security.CurrentSessionService;
import com.jdy.erp.system.tenant.TenantContext;
import com.jdy.erp.system.tenant.TenantDataScopeService;
import org.springframework.dao.DataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

/** Coordinates opening stock and formal posting on the routed business transaction. */
@Service
public class AccountSetInventoryActivationService {
    private static final String LOCKED_MESSAGE = "本账套已正式启用或已有正式库存记录，期初已锁定，请通过正常库存单据调整";
    private final JdbcTemplate jdbcTemplate;
    private final CurrentSessionService currentSessionService;
    private final TenantDataScopeService tenantDataScopeService;
    private final OperationLogService operationLogService;

    public AccountSetInventoryActivationService(
        JdbcTemplate jdbcTemplate,
        CurrentSessionService currentSessionService,
        TenantDataScopeService tenantDataScopeService,
        OperationLogService operationLogService
    ) {
        this.jdbcTemplate = jdbcTemplate;
        this.currentSessionService = currentSessionService;
        this.tenantDataScopeService = tenantDataScopeService;
        this.operationLogService = operationLogService;
    }

    @Transactional(readOnly = true)
    public Activation currentActivation() {
        var account = currentAccount(false, false);
        return effectiveActivation(account);
    }

    @Transactional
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
            UPDATE public.sys_account_set
            SET initialized = TRUE, initialized_at = now(), updated_at = now(), version = version + 1
            WHERE id = ?::uuid AND enabled AND NOT initialized AND inventory_opening_locked
            """, id);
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

    @Transactional
    public Activation activateCurrent(String expectedAccountSetId) {
        var account = currentAccount(true, false);
        requireTarget(account, expectedAccountSetId);
        requireInitialized(account);
        if (!isLocked(account)) {
            seal(account, firstFormalFact() == null ? "MANUAL" : "EXISTING_FORMAL_STOCK", true);
        }
        return persistedActivation(account);
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public void assertOpeningEditable(String expectedAccountSetId) {
        var account = currentAccount(true, false);
        assertExpectedAccount(account, expectedAccountSetId);
        assertOpen(account);
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public void beforeStockPosting(boolean formal) {
        // TEST facts must not activate a real account, but still coordinate with reset/opening.
        var account = currentAccount(true, false);
        if (formal) requireInitialized(account);
        if (formal && !isLocked(account)) {
            seal(account, firstFormalFact() == null ? "FIRST_FORMAL_STOCK" : "EXISTING_FORMAL_STOCK", false);
        }
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public Map<String, Object> lockForInitialization(String expectedAccountSetId) {
        var account = currentAccount(true, true);
        requireTarget(account, expectedAccountSetId);
        var context = TenantContext.requireTenant();
        var schema = String.valueOf(account.get("schemaName"));
        if (schema.isBlank() || "public".equalsIgnoreCase(schema) || !schema.matches("[a-z][a-z0-9_]{0,62}")) {
            throw conflict("共享 public 或空 schema 账套不支持初始化，请使用独立账套");
        }
        var registrations = jdbcTemplate.queryForObject("""
            SELECT count(*) FROM public.sys_account_set
            WHERE lower(btrim(schema_name)) = ?
            """, Integer.class, schema);
        if (registrations == null || registrations != 1 || !context.schemaName().equals(schema)) {
            throw conflict("当前账套 schema 不是注册独占的请求范围，不能初始化");
        }
        var tables = jdbcTemplate.queryForList("""
            SELECT table_name FROM public.sys_tenant_managed_table ORDER BY table_name
            """, String.class);
        if (tables.isEmpty() || tables.stream().anyMatch(table -> !table.matches("[a-z][a-z0-9_]{0,62}"))) {
            throw conflict("账套受管表清单无效，不能初始化");
        }
        for (var table : tables) {
            if (!Boolean.TRUE.equals(jdbcTemplate.queryForObject("""
                SELECT EXISTS (
                    SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                    WHERE n.nspname = ? AND c.relname = ? AND c.relkind IN ('r', 'p')
                )
                """, Boolean.class, schema, table))) {
                throw conflict("账套 schema 尚未完整准备，不能初始化");
            }
        }
        assertOpen(account);
        // Auditing locks a document before requesting the account lock. Never wait for
        // that document here: a NOWAIT failure rolls back before reset or any side effect.
        try {
            var qualifiedTables = tables.stream().map(table -> "\"" + schema + "\".\"" + table + "\"")
                .collect(java.util.stream.Collectors.joining(", "));
            jdbcTemplate.execute("LOCK TABLE " + qualifiedTables + " IN ACCESS EXCLUSIVE MODE NOWAIT");
        } catch (DataAccessException exception) {
            throw initializationLockFailure(exception);
        }
        assertOpen(account);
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
                SELECT id::text AS id, code, name, environment,
                       COALESCE(database_name, '') AS "databaseName",
                       COALESCE(schema_name, '') AS "schemaName",
                       COALESCE(attachment_prefix, '') AS "attachmentPrefix",
                       COALESCE(redis_key_prefix, '') AS "redisKeyPrefix",
                       accounting_period AS "accountingPeriod", business_period AS "businessPeriod",
                       enabled, initialized, inventory_opening_locked AS locked,
                       inventory_opening_locked_at AS "lockedAt", inventory_opening_lock_reason AS "lockReason"
                FROM public.sys_account_set WHERE id = ?::uuid
                """ + (lock ? " FOR UPDATE" + (nowait ? " NOWAIT" : "") : ""), accountSetId);
        } catch (DataAccessException exception) {
            throw nowait ? initializationLockFailure(exception) : exception;
        }
        if (rows.isEmpty()) {
            throw conflict("当前账套注册信息不存在");
        }
        var account = rows.getFirst();
        var schema = String.valueOf(account.get("schemaName"));
        var database = String.valueOf(account.get("databaseName"));
        var actual = jdbcTemplate.queryForMap("SELECT current_schema() AS schema, current_database() AS database");
        var expectedSchema = schema.isBlank() ? "public" : schema;
        if (!context.schemaName().equals(schema) || !context.databaseName().equals(database)
            || !expectedSchema.equals(actual.get("schema"))
            || (!database.isBlank() && !database.equals(actual.get("database")))) {
            throw conflict("当前连接与注册账套 schema 或数据库不一致");
        }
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
        var context = TenantContext.requireTenant();
        var shared = context.schemaName().isBlank() || "public".equalsIgnoreCase(context.schemaName());
        return jdbcTemplate.queryForObject("""
            SELECT min(occurred_at) FROM inv_stock_txn
            WHERE trace_quality IS DISTINCT FROM 'TEST'
              AND (txn_type IS DISTINCT FROM 'OPENING_STOCK' OR source_bill_type IS DISTINCT FROM 'OPENING_STOCK')
            """ + (shared ? " AND account_set_id = ?::uuid" : ""),
            (rs, rowNum) -> rs.getTimestamp(1) == null ? null : rs.getTimestamp(1).toInstant(),
            shared ? new Object[] {tenantDataScopeService.currentScopeId("inventory")} : new Object[0]);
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

    private void seal(Map<String, Object> account, String reason, boolean manual) {
        var lockedAt = jdbcTemplate.queryForObject("""
            UPDATE public.sys_account_set
            SET inventory_opening_locked = TRUE, inventory_opening_locked_at = clock_timestamp(),
                inventory_opening_lock_reason = ?, updated_at = now(), version = version + 1
            WHERE id = ?::uuid AND inventory_opening_locked = FALSE
            RETURNING inventory_opening_locked_at
            """, Timestamp.class, reason, account.get("id"));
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
