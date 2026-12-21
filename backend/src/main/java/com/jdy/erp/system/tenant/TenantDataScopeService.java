package com.jdy.erp.system.tenant;

import java.nio.charset.StandardCharsets;
import java.util.UUID;

import com.jdy.erp.system.security.CurrentSessionService;
import org.springframework.stereotype.Service;

@Service
public class TenantDataScopeService {
    private final CurrentSessionService currentSessionService;

    public TenantDataScopeService(CurrentSessionService currentSessionService) {
        this.currentSessionService = currentSessionService;
    }

    // Schema-only business data must have exactly one registered owner, even for
    // the default search path. Disabled registrations still own their history.
    public static void requireExclusiveSchema(org.springframework.jdbc.core.JdbcTemplate db) {
        if (!hasExclusiveSchema(db)) {
            throw new org.springframework.web.server.ResponseStatusException(org.springframework.http.HttpStatus.CONFLICT,
                "当前账套未独占业务空间，无法访问委外单据与在制台账");
        }
    }

    public static boolean hasExclusiveSchema(org.springframework.jdbc.core.JdbcTemplate db) {
        var context = TenantContext.current().filter(TenantContext.Snapshot::isTenant);
        return context.isPresent() && Boolean.TRUE.equals(db.queryForObject("""
            SELECT count(*) = 1 AND bool_and(id::text = ? AND enabled)
            FROM public.sys_account_set
            WHERE coalesce(nullif(btrim(database_name),''),current_database()) = current_database()
              AND coalesce(nullif(lower(btrim(schema_name)),''),'public') = current_schema()
              AND current_schema() = coalesce(nullif(lower(btrim(?)),''),'public')
            """, Boolean.class, context.get().accountSetId(), context.get().schemaName()));
    }

    public String currentScopeId(String namespace) {
        var normalizedNamespace = namespace == null ? "" : namespace.trim().toLowerCase();
        if (normalizedNamespace.isBlank()) {
            throw new IllegalArgumentException("数据范围命名空间不能为空");
        }
        var context = TenantContext.current().orElse(null);
        if (context == null || !context.isTenant() || isPlatformSchema(context.schemaName())) {
            return currentSessionService.currentAccountSetId();
        }
        return schemaScopeId(normalizedNamespace, context.databaseName(), context.schemaName());
    }

    public static String schemaScopeId(String normalizedNamespace, String database, String schema) {
        return UUID.nameUUIDFromBytes((
            normalizedNamespace + ":" + database + ":" + schema
        ).getBytes(StandardCharsets.UTF_8)).toString();
    }

    private boolean isPlatformSchema(String schemaName) {
        return schemaName == null || schemaName.isBlank() || "public".equalsIgnoreCase(schemaName);
    }
}
