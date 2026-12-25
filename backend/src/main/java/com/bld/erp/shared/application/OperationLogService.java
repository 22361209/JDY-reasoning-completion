package com.bld.erp.shared.application;

import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.beans.factory.annotation.Qualifier;
import com.bld.erp.system.tenant.PlatformJdbc;
import com.bld.erp.system.tenant.TenantContext;
import com.bld.erp.system.tenant.TenantJdbc;
import org.springframework.stereotype.Service;

@Service
public final class OperationLogService {
    private static final int MAX_STATE_JSON_LENGTH = 8 * 1024;

    private final TenantJdbc routedJdbcTemplate;
    private final PlatformJdbc platformJdbcTemplate;
    private final OperationActorProvider actorProvider;
    private final ObjectMapper objectMapper;

    public OperationLogService(
        TenantJdbc routedJdbcTemplate,
        @Qualifier("platformJdbcTemplate") PlatformJdbc platformJdbcTemplate,
        OperationActorProvider actorProvider,
        ObjectMapper objectMapper
    ) {
        this.routedJdbcTemplate = routedJdbcTemplate;
        this.platformJdbcTemplate = platformJdbcTemplate;
        this.actorProvider = actorProvider;
        this.objectMapper = objectMapper;
    }

    public UUID logCurrent(OperationLogCommand success) {
        requireSuccess(success);
        if (PurchaseAudit.collect(success)) return null;
        return writeCurrent(success);
    }

    public UUID logPlatform(OperationLogCommand success) {
        requireSuccess(success);
        return writePlatform(success);
    }

    public UUID logTenant(TenantTarget target, OperationLogCommand success) {
        requireSuccess(success);
        return writeTenant(target, success);
    }

    UUID writeCurrent(OperationLogCommand command) {
        var context = TenantContext.current().orElseThrow(() -> new IllegalStateException("操作日志缺少请求 scope"));
        if (context.isTenant()) {
            return insert(routedJdbcTemplate, command, actorProvider.resolve(command), new AccountScope(
                uuid(context.accountSetId(), "tenant accountSetId"),
                required(context.accountSetCode(), "tenant accountSetCode"),
                required(context.accountSetName(), "tenant accountSetName")
            ));
        }
        return insert(platformJdbcTemplate, command, actorProvider.resolve(command), AccountScope.platform());
    }

    UUID writePlatform(OperationLogCommand command) {
        return insert(platformJdbcTemplate, command, actorProvider.resolve(command), AccountScope.platform());
    }

    UUID writeTenant(TenantTarget target, OperationLogCommand command) {
        var route = TenantContext.requireTenant();
        if (!route.accountSetId().equals(target.accountSetId().toString())
            || !route.databaseId().equals(target.databaseId())) throw new IllegalStateException("审计账套不匹配");
        return writeCurrent(command);
    }

    private UUID insert(
        org.springframework.jdbc.core.JdbcOperations jdbcTemplate,
        OperationLogCommand command,
        OperationActor actor,
        AccountScope scope
    ) {
        actor.validateForNewWrite();
        var beforeState = json(command.beforeState());
        var afterState = json(command.afterState());
        var table = jdbcTemplate == platformJdbcTemplate ? "sys_platform_operation_log" : "sys_operation_log";
        var rows = jdbcTemplate.queryForList("""
            INSERT INTO %s (
                module_code, action_code, target_type, target_id, target_no,
                before_state, after_state, success, failure_reason,
                operated_by, actor_type, actor_username, actor_display_name,
                account_set_id, account_set_code, account_set_name
            )
            VALUES (?, ?, ?, ?::uuid, ?, ?::jsonb, ?::jsonb, ?, ?, ?::uuid, ?, ?, ?, ?::uuid, ?, ?)
            RETURNING id::text AS id
            """.formatted(table),
            command.module(),
            command.action(),
            command.targetType(),
            command.targetId() == null ? null : command.targetId().toString(),
            command.targetNo() == null ? "" : command.targetNo(),
            beforeState,
            afterState,
            command.outcome() == OperationLogCommand.Outcome.SUCCESS,
            command.reason(),
            actor.operatedBy() == null ? null : actor.operatedBy().toString(),
            actor.type().name(),
            actor.username(),
            actor.displayName(),
            scope.accountSetId() == null ? null : scope.accountSetId().toString(),
            scope.code(),
            scope.name()
        );
        return UUID.fromString(String.valueOf(rows.getFirst().get("id")));
    }

    boolean fitsStateLimit(Map<OperationLogCommand.StateField, Object> state) {
        return fitsStateLimit(serializeState(state));
    }

    private static boolean fitsStateLimit(String json) {
        return json == null || json.getBytes(StandardCharsets.UTF_8).length <= MAX_STATE_JSON_LENGTH;
    }

    private String json(Map<OperationLogCommand.StateField, Object> state) {
        var json = serializeState(state);
        if (!fitsStateLimit(json)) throw new IllegalArgumentException("操作日志状态快照超过 8KiB");
        return json;
    }

    private String serializeState(Map<OperationLogCommand.StateField, Object> state) {
        if (state == null || state.isEmpty()) {
            return null;
        }
        var jsonState = new LinkedHashMap<String, Object>();
        state.forEach((field, value) -> jsonState.put(field.jsonName(), value));
        try {
            return objectMapper.writeValueAsString(jsonState);
        } catch (JsonProcessingException exception) {
            throw new IllegalArgumentException("操作日志状态快照无法序列化", exception);
        }
    }

    private void requireSuccess(OperationLogCommand command) {
        if (command == null || command.outcome() != OperationLogCommand.Outcome.SUCCESS) {
            throw new IllegalArgumentException("失败日志必须通过 OperationLogFailureService 写入");
        }
    }

    private UUID uuid(String value, String label) {
        try {
            return UUID.fromString(required(value, label));
        } catch (IllegalArgumentException exception) {
            throw new IllegalStateException(label + " 不是有效 UUID", exception);
        }
    }

    private String required(String value, String label) {
        if (value == null || value.isBlank()) {
            throw new IllegalStateException(label + " 不能为空");
        }
        return value.trim();
    }

    private record AccountScope(UUID accountSetId, String code, String name) {
        static AccountScope platform() {
            return new AccountScope(null, "platform", "平台");
        }
    }

    public record TenantTarget(UUID accountSetId, String code, String name, String databaseId) {
        public TenantTarget {
            if (accountSetId == null || code == null || code.isBlank() || name == null || name.isBlank()
                || databaseId == null || databaseId.isBlank()) {
                throw new IllegalArgumentException("显式 tenant 日志目标字段不完整");
            }
            code = code.trim();
            name = name.trim();
            databaseId = databaseId.trim();
        }

    }
}
