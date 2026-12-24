package com.jdy.erp;

import com.jdy.erp.system.tenant.*;
import java.time.Duration;
import java.util.*;
import org.springframework.web.context.request.RequestContextHolder;

final class OwnedTenantCleanup {
    private static final ThreadLocal<List<Route>> OWNED = new ThreadLocal<>();

    private record Route(String id, String database, String name, long version) {
        static Route from(Map<String,Object> row) {
            String name = row.get("databaseName").toString();
            NativeFixture.tenantUrl(name);
            if ("FIRST".equals(row.get("code")) || name.equals("erp_t_" + "a".repeat(32))
                    || name.equals("erp_t_" + "b".repeat(32))) throw new AssertionError("Protected tenant");
            return new Route(row.get("id").toString(), row.get("databaseId").toString(), name,
                ((Number) row.get("routeVersion")).longValue());
        }
    }

    static void begin() {
        if (OWNED.get() != null) throw new AssertionError("Unfinished tenant cleanup");
        OWNED.set(new ArrayList<>());
    }

    static void register(Map<String,Object> row) {
        Objects.requireNonNull(OWNED.get(), "No active test method").add(Route.from(row));
    }

    static void finish(PlatformJdbc db, TenantDataSourceRegistry owner) {
        TenantContext.clear();
        RequestContextHolder.resetRequestAttributes();
        var owned = OWNED.get();
        OWNED.remove();
        if (owned == null || owned.isEmpty()) return;
        try {
            SweepBarrier.drain(() -> releaseAll(db, owner, owned));
        } catch (RuntimeException | AssertionError failure) {
            for (var route : owned) {
                try {
                    var state = db.queryForMap("SELECT status,enabled,route_version FROM sys_account_set WHERE id=?::uuid",
                        route.id);
                    failure.addSuppressed(new AssertionError(route + " state=" + state));
                } catch (RuntimeException probe) { failure.addSuppressed(probe); }
            }
            throw failure;
        }
    }

    private static void releaseAll(PlatformJdbc db, TenantDataSourceRegistry owner, List<Route> owned) {
        AssertionError failure = null;
        for (var route : owned) {
            try { release(db, owner, route); }
            catch (RuntimeException | AssertionError ex) {
                if (failure == null) failure = new AssertionError("Cleanup failed " + route
                    + " pools=" + ContextBudgetListener.pools(), ex);
                else failure.addSuppressed(ex);
            }
        }
        if (failure != null) throw failure;
    }

    private static void release(PlatformJdbc db, TenantDataSourceRegistry owner, Route first) {
        var row = db.queryForMap(AccountSetView.SELECT + " FROM sys_account_set a WHERE id=?::uuid", first.id);
        var last = Route.from(row);
        String status = row.get("status").toString();
        if ("READY".equals(status)) {
            // One conditional transition, including session invalidation. No
            // unbounded write-lock wait inside production evictAndClose().
            if (db.queryForObject("""
                WITH draining AS (
                    UPDATE sys_account_set SET status='DRAINING',route_version=route_version+1
                    WHERE id=?::uuid AND database_id=?::uuid AND database_name=? AND route_version=?
                      AND enabled AND status='READY' AND code<>'FIRST' RETURNING id
                ), invalidated AS (
                    DELETE FROM sys_session_account_scope WHERE account_set_id IN (SELECT id FROM draining)
                ) SELECT count(*) FROM draining
                """, Integer.class,last.id,last.database,last.name,last.version) != 1)
                throw new AssertionError("Route changed " + last);
            close(owner, last);
            if (db.update("""
                UPDATE sys_account_set SET status='DISABLED',enabled=false
                WHERE id=?::uuid AND status='DRAINING' AND database_id=?::uuid AND route_version=?
                """,last.id,last.database,last.version+1) != 1) throw new AssertionError("Drain changed " + last);
        } else if (!Set.of("DISABLED", "DELETED").contains(status)) {
            throw new AssertionError("Unexpected owned route state " + status);
        }
        for (var registry : ContextBudgetListener.registries()) {
            close(registry, first);
            close(registry, last);
            for (var pool : LocalPools.summaries(registry)) {
                if (pool.startsWith(last.id + "/")) throw new AssertionError("Residual owned pool " + pool);
            }
        }
        org.awaitility.Awaitility.await("PG sessions " + last).pollDelay(Duration.ZERO)
            .pollInterval(Duration.ofMillis(30)).atMost(Duration.ofSeconds(3))
            .until(() -> db.queryForObject("SELECT NOT EXISTS (SELECT FROM pg_stat_activity WHERE usename IN (?,?))",
                Boolean.class, first.name + "_rt", last.name + "_rt"));
        if (db.queryForObject("""
            SELECT enabled OR status NOT IN ('DISABLED','DELETED')
            FROM sys_account_set WHERE id=?::uuid
            """,Boolean.class,last.id))
            throw new AssertionError("Residual owned route " + last);
    }

    private static void close(TenantDataSourceRegistry registry, Route route) {
        LocalPools.close(registry, route.id, route.database, route.name, route.version, Duration.ofSeconds(5));
        String prefix = route.id + "/" + route.database + "/" + route.version + "/";
        if (LocalPools.summaries(registry).stream().anyMatch(s -> s.startsWith(prefix)))
            throw new AssertionError("Timed out closing " + route);
    }
}
