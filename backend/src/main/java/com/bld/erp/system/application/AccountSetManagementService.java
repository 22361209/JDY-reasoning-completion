package com.bld.erp.system.application;

import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

import com.bld.erp.shared.application.OperationLogCommand;
import com.bld.erp.shared.application.OperationLogService;
import com.bld.erp.system.security.CurrentSessionService;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.http.HttpStatus;
import com.bld.erp.system.tenant.AccountSetView;
import com.bld.erp.system.tenant.PlatformJdbc;
import com.bld.erp.system.tenant.TenantDataSourceRegistry;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

@Service
public class AccountSetManagementService {
    @org.springframework.beans.factory.annotation.Autowired
    private org.springframework.context.ApplicationEventPublisher lifecycleEvents;

    private final com.bld.erp.system.tenant.AccountLifecycle lifecycle;
    private final PlatformJdbc platformJdbcTemplate;
    private final CurrentSessionService currentSessionService;
    private final TenantDataSourceRegistry registry;
    private final OperationLogService operationLogService;

    public AccountSetManagementService(
        @Qualifier("platformJdbcTemplate") PlatformJdbc platformJdbcTemplate,
        com.bld.erp.system.tenant.AccountLifecycle lifecycle, CurrentSessionService currentSessionService,
        TenantDataSourceRegistry registry,
        OperationLogService operationLogService
    ) {
        this.platformJdbcTemplate = platformJdbcTemplate;
        this.currentSessionService = currentSessionService;
        this.registry = registry;
        this.lifecycle = lifecycle;
        this.operationLogService = operationLogService;
    }

    public Map<String, Object> createAccountSet(AccountSetCreateRequest request) {
        var period = java.time.YearMonth.now().toString();
        if (required(request.name(),"账套名称").length()>200 || optionalText(request.environment(),"正式").length()>80)
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"名称或环境过长");
        return lifecycle.create(UUID.fromString(currentSessionService.currentUserId()),request.requestId(),
            normalizeCode(optionalText(request.code(),"AS"+UUID.randomUUID().toString().substring(0,12))),
            required(request.name(),"账套名称"),optionalText(request.environment(),"正式"),
            validPeriod(optionalText(request.accountingPeriod(),period)),
            validPeriod(optionalText(request.businessPeriod(),period)));
    }

    public List<Map<String, Object>> accountSets() {
        return currentSessionService.availableAccountSets().stream().map(AccountSetView::external).toList();
    }

    public List<Map<String, Object>> managedAccountSets() {
        lifecycle.requireAdmin(UUID.fromString(currentSessionService.currentUserId()));
        return visibleAccounts();
    }

    private List<Map<String,Object>> visibleAccounts() {
        var rows = platformJdbcTemplate.queryForList(AccountSetView.SELECT + """
            , COALESCE(a.disabled_reason, '') AS "disabledReason"
            FROM sys_account_set a WHERE ? OR EXISTS (
               SELECT FROM sys_user_account_set g JOIN sys_role r ON r.id=g.role_id AND r.enabled
               JOIN sys_permission p ON p.role_id=r.id AND p.enabled
               WHERE g.account_set_id=a.id AND g.user_id=?::uuid AND g.enabled
               AND p.permission_code='system.account_set.manage')
            ORDER BY a.created_at, a.code
            ""","ADMIN".equals(currentSessionService.platformRoleCode()),currentSessionService.currentUserId());
        rows.forEach(AccountSetView::describe);
        return rows.stream().map(AccountSetView::external).toList();
    }

    public record RenameRequest(String name, UUID expectedAccountSetId, Long expectedVersion) {}

    @com.bld.erp.system.tenant.PlatformTransactional
    public Map<String, Object> rename(String code, RenameRequest request) {
        UUID actor = UUID.fromString(currentSessionService.currentUserId());
        lifecycle.requireAdmin(actor);
        String name = required(request.name(), "账套名称");
        if (name.codePointCount(0, name.length()) > 200)
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "账套名称不能超过200字");
        UUID id = request.expectedAccountSetId();
        var conflict = new ResponseStatusException(HttpStatus.CONFLICT, "账套已变化或有维护任务，请刷新后重试");
        var names = platformJdbcTemplate.queryForList("""
            SELECT name FROM sys_account_set WHERE code=? AND id=? AND version=?
              AND status IN ('READY','DISABLED') FOR UPDATE
            """, String.class, code, id, request.expectedVersion());
        if (names.isEmpty()) throw conflict;
        UUID current = UUID.fromString(currentSessionService.currentAccountSetId());
        if (!current.equals(id)) lifecycle.authorize(actor, current);
        lifecycle.authorize(actor, id);
        // The foreign key on jobs takes a key-share lock. Check in a fresh snapshot after locking.
        if (platformJdbcTemplate.queryForObject("""
            SELECT EXISTS(SELECT FROM sys_account_set_job WHERE account_set_id=?
                AND status IN ('PENDING','RUNNING','RETRYING'))
            """, Boolean.class, id)) throw conflict;
        String before = names.getFirst();
        if (!before.equals(name)) {
            if (platformJdbcTemplate.update("""
                UPDATE sys_account_set SET name=?, updated_at=now(), version=version+1
                WHERE code=? AND id=? AND version=? AND status IN ('READY','DISABLED')
                """, name, code, id, request.expectedVersion()) != 1) throw conflict;
            logAccountSetOperation("UPDATE_ACCOUNT_SET_NAME", id.toString(), code,
                OperationLogCommand.state(OperationLogCommand.StateField.DISPLAY_NAME, before),
                OperationLogCommand.state(OperationLogCommand.StateField.DISPLAY_NAME, name), "修改账套名称");
        }
        return visibleAccounts().stream().filter(row -> id.toString().equals(row.get("id")))
            .findFirst().orElseThrow(() -> conflict);
    }

    public Map<String, Object> setEnabled(String accountSetCode, boolean enabled, String reason) {
        synchronized (lifecycle) {
            return changeEnabled(accountSetCode,enabled,reason);
        }
    }

    private Map<String,Object> changeEnabled(String accountSetCode,boolean enabled,String reason) {
        var normalizedCode = normalizeCode(required(accountSetCode, "账套编码"));
        if (!enabled && normalizedCode.equalsIgnoreCase(currentSessionService.currentAccountSetCode())) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "不能禁用当前正在使用的账套，请先切换到其他账套。");
        }
        var rows = platformJdbcTemplate.queryForList("""
            SELECT id::text AS id, code, name, enabled, status, EXISTS (SELECT FROM sys_account_set_job j
                WHERE j.account_set_id=sys_account_set.id AND j.status IN ('PENDING','RUNNING','RETRYING')) AS busy
            FROM sys_account_set WHERE code = ? LIMIT 1
            """, normalizedCode);
        if (rows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "账套不存在");
        }
        var accountSet = rows.get(0);
        lifecycle.authorize(UUID.fromString(currentSessionService.currentUserId()),UUID.fromString(accountSet.get("id").toString()));
        if (Boolean.TRUE.equals(accountSet.get("busy")) || !(enabled ? "DISABLED" : "READY").equals(accountSet.get("status")))
            throw new ResponseStatusException(HttpStatus.CONFLICT, "账套有活动任务或状态不允许切换");
        if (!enabled) lifecycle.disableRoute(UUID.fromString(accountSet.get("id").toString()));
        lifecycle.prepareDisabledAccount(UUID.fromString(accountSet.get("id").toString()),enabled);
        int changed = platformJdbcTemplate.update("""
            UPDATE sys_account_set
            SET enabled = ?, status = CASE WHEN ? THEN 'READY' ELSE 'DISABLED' END,
                disabled_at = CASE WHEN ? = FALSE THEN now() ELSE NULL END,
                disabled_reason = CASE WHEN ? = FALSE THEN ? ELSE '' END,
                updated_at = now(),
                version = version + 1
            WHERE id = ?::uuid AND status='DISABLED'
            """, enabled, enabled, enabled, enabled, optionalText(reason, ""), accountSet.get("id"));
        if (changed != 1) throw new ResponseStatusException(HttpStatus.CONFLICT, "账套状态不允许切换");
        if(enabled) lifecycleEvents.publishEvent(new com.bld.erp.system.tenant.TenantContext.Ready(accountSet.get("id").toString()));
        logAccountSetOperation(
            enabled ? "ENABLE_ACCOUNT_SET" : "DISABLE_ACCOUNT_SET",
            String.valueOf(accountSet.get("id")),
            String.valueOf(accountSet.get("code")),
            OperationLogCommand.state(OperationLogCommand.StateField.ENABLED, accountSet.get("enabled")),
            OperationLogCommand.state(OperationLogCommand.StateField.ENABLED, enabled),
            optionalText(reason, enabled ? "enabled=true" : "enabled=false")
        );
        return Map.of(
            "ok", true,
            "accountSets", visibleAccounts(),
            "message", enabled ? "账套已启用。" : "账套已禁用。"
        );
    }

    void logAccountSetOperation(
        String action,
        String accountSetId,
        String accountSetCode,
        Map<OperationLogCommand.StateField, Object> beforeState,
        Map<OperationLogCommand.StateField, Object> afterState,
        String reason
    ) {
        operationLogService.logPlatform(OperationLogCommand.success(
            "SYSTEM",
            action,
            "sys_account_set",
            UUID.fromString(accountSetId),
            accountSetCode,
            OperationLogCommand.ActorMode.CURRENT_USER,
            null,
            beforeState,
            afterState,
            reason
        ));
    }

    private String required(String value, String label) {
        var normalized = value == null ? "" : value.trim();
        if (normalized.isBlank()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, label + "不能为空");
        }
        return normalized;
    }

    private String optionalText(String value, String defaultValue) {
        var normalized = value == null ? "" : value.trim();
        return normalized.isBlank() ? defaultValue : normalized;
    }

    private String validPeriod(String value) {
        if (!value.matches("[0-9]{4}-(0[1-9]|1[0-2])"))
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"期间格式应为 YYYY-MM");
        return value;
    }

    private String normalizeCode(String code) {
        var normalized = code.toUpperCase(Locale.ROOT);
        if (!normalized.matches("[A-Z0-9_-]{2,40}")) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "账套编码只能使用 2-40 位字母、数字、下划线或短横线");
        }
        return normalized;
    }

    public record AccountSetCreateRequest(String requestId,String code,String name,String environment,
        String accountingPeriod,String businessPeriod) {}
}
