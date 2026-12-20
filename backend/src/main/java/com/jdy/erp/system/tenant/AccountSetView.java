package com.jdy.erp.system.tenant;

import java.util.Map;

/** Common authenticated account projection. Destructive writes revalidate under lock. */
public final class AccountSetView {
    private AccountSetView() {}

    public static final String SELECT = """
            SELECT a.id::text AS id,
                   a.code,
                   a.name,
                   a.environment,
                   COALESCE(a.database_name, '') AS "databaseName",
                   COALESCE(a.schema_name, '') AS "schemaName",
                   COALESCE(a.attachment_prefix, '') AS "attachmentPrefix",
                   COALESCE(a.redis_key_prefix, '') AS "redisKeyPrefix",
                   a.accounting_period AS "accountingPeriod",
                   a.business_period AS "businessPeriod",
                   a.enabled,
                   a.initialized,
                   a.inventory_opening_locked AS locked,
                   (SELECT count(*) FROM sys_account_set other
                    WHERE lower(trim(other.schema_name)) = lower(trim(a.schema_name))) <> 1 AS shared
            """;

    public static Map<String, Object> describe(Map<String, Object> row) {
        boolean locked = Boolean.TRUE.equals(row.remove("locked"));
        var schema = (String) row.get("schemaName");
        boolean shared = Boolean.TRUE.equals(row.remove("shared")) || "public".equalsIgnoreCase(schema)
            || !schema.matches("[a-z][a-z0-9_]{0,62}");
        var reason = locked ? (Boolean.TRUE.equals(row.get("initialized")) ? "已正式启用，禁止重置"
            : "历史异常：未初始化但期初已锁定，请联系管理员核查")
            : shared ? "缺少独占数据空间，禁止重置" : "";
        row.put("openingState", locked ? "LOCKED" : "OPEN");
        row.put("canInitialize", reason.isEmpty());
        row.put("cannotInitializeReason", reason);
        return row;
    }
}
