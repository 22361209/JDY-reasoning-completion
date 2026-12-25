package com.bld.erp.system.tenant;

import java.util.Map;

/** Common authenticated account projection. Destructive writes revalidate under lock. */
public final class AccountSetView {
    private AccountSetView() {}

    public static final String SELECT = """
            SELECT a.id::text AS id,
                   a.code, a.version,
                   a.name,
                   a.environment,
                   COALESCE(a.database_name, '') AS "databaseName",
                   a.database_id::text AS "databaseId", a.route_version AS "routeVersion", a.status,
                   COALESCE(a.attachment_prefix, '') AS "attachmentPrefix",
                   COALESCE(a.redis_key_prefix, '') AS "redisKeyPrefix",
                   a.accounting_period AS "accountingPeriod",
                   a.business_period AS "businessPeriod",
                   a.enabled,
                   a.initialized,
                   a.inventory_opening_locked AS locked
            """;

    public static Map<String,Object> external(Map<String,Object> row) {
        var result = new java.util.LinkedHashMap<>(row);
        result.keySet().removeAll(java.util.Set.of("databaseName","databaseId","attachmentPrefix","redisKeyPrefix","routeVersion"));
        return result;
    }

    public static Map<String, Object> describe(Map<String, Object> row) {
        boolean locked = Boolean.TRUE.equals(row.remove("locked"));
        var reason = locked ? (Boolean.TRUE.equals(row.get("initialized")) ? "已正式启用，禁止重置"
            : "历史异常：未初始化但期初已锁定，请联系管理员核查")
            : !"READY".equals(row.get("status")) ? "账套未就绪" : "";
        row.put("openingState", locked ? "LOCKED" : "OPEN");
        row.put("canInitialize", reason.isEmpty());
        row.put("cannotInitializeReason", reason);
        return row;
    }
}
