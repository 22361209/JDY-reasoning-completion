package com.jdy.erp.system.application;

import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

import com.jdy.erp.shared.application.OperationLogCommand;
import com.jdy.erp.shared.application.OperationLogService;
import com.jdy.erp.system.security.CurrentSessionService;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.http.HttpStatus;
import com.jdy.erp.system.tenant.AccountSetView;
import com.jdy.erp.system.tenant.PlatformJdbc;
import com.jdy.erp.system.tenant.TenantDataSourceRegistry;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

@Service
public class AccountSetManagementService {
    private final PlatformJdbc platformJdbcTemplate;
    private final CurrentSessionService currentSessionService;
    private final TenantDataSourceRegistry registry;
    private final OperationLogService operationLogService;

    public AccountSetManagementService(
        @Qualifier("platformJdbcTemplate") PlatformJdbc platformJdbcTemplate,
        CurrentSessionService currentSessionService,
        TenantDataSourceRegistry registry,
        OperationLogService operationLogService
    ) {
        this.platformJdbcTemplate = platformJdbcTemplate;
        this.currentSessionService = currentSessionService;
        this.registry = registry;
        this.operationLogService = operationLogService;
    }

    public Map<String, Object> createAccountSet(AccountSetCreateRequest request) {
        throw new ResponseStatusException(HttpStatus.NOT_IMPLEMENTED, "原生建库流程尚未启用");
    }

    public List<Map<String, Object>> accountSets() {
        return currentSessionService.availableAccountSets();
    }

    public List<Map<String, Object>> managedAccountSets() {
        var rows = platformJdbcTemplate.queryForList(AccountSetView.SELECT + """
            , COALESCE(a.disabled_reason, '') AS "disabledReason"
            FROM sys_account_set a ORDER BY a.created_at, a.code
            """);
        rows.forEach(AccountSetView::describe);
        return rows;
    }

    public Map<String, Object> setEnabled(String accountSetCode, boolean enabled, String reason) {
        var normalizedCode = normalizeCode(required(accountSetCode, "账套编码"));
        if (!enabled && normalizedCode.equalsIgnoreCase(currentSessionService.currentAccountSetCode())) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "不能禁用当前正在使用的账套，请先切换到其他账套。");
        }
        var rows = platformJdbcTemplate.queryForList("""
            SELECT id::text AS id, code, name, enabled
            FROM sys_account_set
            WHERE code = ?
            LIMIT 1
            """, normalizedCode);
        if (rows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "账套不存在");
        }
        var accountSet = rows.get(0);
        if (!enabled) registry.evictAndClose(accountSet.get("id").toString());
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
            "accountSets", managedAccountSets(),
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

    private String normalizeCode(String code) {
        var normalized = code.toUpperCase(Locale.ROOT);
        if (!normalized.matches("[A-Z0-9_-]{2,40}")) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "账套编码只能使用 2-40 位字母、数字、下划线或短横线");
        }
        return normalized;
    }

    public record AccountSetCreateRequest(
        String code,
        String name,
        String environment,
        String databaseName,
        String schemaName,
        String attachmentPrefix,
        String redisKeyPrefix,
        String accountingPeriod,
        String businessPeriod,
        String attachmentDir,
        String redisPrefix
    ) {
        public AccountSetCreateRequest(String code, String name, String environment, String databaseName,
            String schemaName, String attachmentPrefix, String redisKeyPrefix, String accountingPeriod, String businessPeriod) {
            this(code, name, environment, databaseName, schemaName, attachmentPrefix, redisKeyPrefix,
                accountingPeriod, businessPeriod, null, null);
        }
    }
}
