package com.bld.erp.system.tenant;

import java.util.Map;
import java.util.Optional;

public final class TenantContext {
    private static final ThreadLocal<Snapshot> CURRENT = new ThreadLocal<>();

    public record Revoked(String tenant,String user,String token) {
        @Override public String toString() { return "Revoked"; }
    }
    public record Ready(String tenant) {}

    // Bound to this request only. Resolve lazily so normal requests need no parameter read.
    private static final ThreadLocal<java.util.function.Supplier<java.time.ZoneId>> ZONE = new ThreadLocal<>();

    static void bindTimeZone(TenantJdbc db) {
        var tenant = requireTenant();
        ZONE.set(() -> {
            if (CURRENT.get() != tenant) return null;
            var zone = java.time.ZoneId.of(db.queryForObject(
                "SELECT default_time_zone FROM sys_business_params WHERE id=1", String.class));
            ZONE.set(() -> zone);
            return zone;
        });
    }

    public static Optional<java.time.ZoneId> timeZone() {
        return current().filter(Snapshot::isTenant).map(t -> ZONE.get()).map(java.util.function.Supplier::get);
    }

    private TenantContext() {
    }

    public static void setPlatform() {
        clear();
        CURRENT.set(Snapshot.platform());
    }

    public static void setTenant(Map<String, Object> accountSet) {
        clear();
        if (!Boolean.TRUE.equals(accountSet.get("enabled")) || !"READY".equals(accountSet.get("status"))) throw new IllegalStateException("账套未就绪");
        CURRENT.set(Snapshot.tenant(
            java.util.UUID.fromString(stringValue(accountSet.get("id"))).toString(),
            stringValue(accountSet.get("code")),
            stringValue(accountSet.get("name")),
            stringValue(accountSet.get("databaseName")),
            java.util.UUID.fromString(stringValue(accountSet.get("databaseId"))).toString(),
            Long.parseLong(stringValue(accountSet.get("routeVersion"))),
            stringValue(accountSet.get("redisKeyPrefix")),
            stringValue(accountSet.get("attachmentPrefix"))
        ));
    }

    public static Optional<Snapshot> current() {
        return Optional.ofNullable(CURRENT.get());
    }

    public static Snapshot requireTenant() {
        var snapshot = CURRENT.get();
        if (snapshot == null || snapshot.scope() != Scope.TENANT) {
            throw new IllegalStateException("业务请求缺少账套上下文");
        }
        return snapshot;
    }

    public static void clear() {
        ZONE.remove();
        CURRENT.remove();
    }

    private static String stringValue(Object value) {
        return value == null ? "" : String.valueOf(value);
    }

    public enum Scope {
        PLATFORM,
        TENANT
    }

    public record Snapshot(
        Scope scope,
        String accountSetId,
        String accountSetCode,
        String accountSetName,
        String databaseName,
        String databaseId, long routeVersion,
        String redisKeyPrefix,
        String attachmentPrefix
    ) {
        static Snapshot platform() {
            return new Snapshot(Scope.PLATFORM, "", "platform", "平台", "", "", 0, "platform", "platform");
        }

        static Snapshot tenant(
            String accountSetId,
            String accountSetCode,
            String accountSetName,
            String databaseName,
            String databaseId, long routeVersion,
            String redisKeyPrefix,
            String attachmentPrefix
        ) {
            var normalizedCode = accountSetCode == null || accountSetCode.isBlank() ? "tenant" : accountSetCode;
            var normalizedName = accountSetName == null || accountSetName.isBlank() ? normalizedCode : accountSetName;
            return new Snapshot(
                Scope.TENANT,
                accountSetId,
                normalizedCode,
                normalizedName,
                databaseName == null ? "" : databaseName,
                databaseId, routeVersion,
                redisKeyPrefix == null || redisKeyPrefix.isBlank() ? normalizedCode : redisKeyPrefix,
                attachmentPrefix == null || attachmentPrefix.isBlank() ? "account-sets/" + normalizedCode : attachmentPrefix
            );
        }

        public boolean isTenant() {
            return scope == Scope.TENANT;
        }
    }
}
