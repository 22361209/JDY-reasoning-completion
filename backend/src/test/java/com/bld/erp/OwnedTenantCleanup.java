package com.bld.erp;

import com.bld.erp.system.tenant.*;
import java.time.Duration;
import java.util.*;
import org.springframework.web.context.request.RequestContextHolder;

final class OwnedTenantCleanup {
    // JUnit runs methods serially. Capture the scope before submitting a create,
    // including when a fixture is invoked from a worker thread.
    private static volatile Scope active;
    private static final Set<String> TERMINAL = Set.of("DISABLED","DELETED","ARCHIVED","FAILED");

    static final class Scope implements AutoCloseable {
        private final PlatformJdbc db;
        private final Map<String,Set<String>> names = new LinkedHashMap<>();

        Scope(PlatformJdbc db) { this.db = db; }

        synchronized void register(Object id) {
            names.computeIfAbsent(UUID.fromString(id.toString()).toString(), ignored -> new LinkedHashSet<>());
        }

        synchronized void remember(Map<String,Object> row) {
            names.get(row.get("id").toString()).add(row.get("databaseName").toString());
        }

        @Override public synchronized void close() {
            if (names.isEmpty()) return;
            boolean interrupted = Thread.interrupted();
            try {
                SweepBarrier.drain(this::releaseOwned);
            } catch (RuntimeException | Error error) {
                error.addSuppressed(new AssertionError("Owned accounts " + names.keySet()
                    + " pools=" + ContextBudgetListener.pools()));
                throw error;
            } finally {
                if (interrupted) Thread.currentThread().interrupt();
            }
        }

        private void releaseOwned() {
            Throwable failure = null;
            for (var entry : names.entrySet()) {
                try { release(db, entry.getKey(), entry.getValue()); }
                catch (RuntimeException | Error error) {
                    if (failure == null) failure = error;
                    else failure.addSuppressed(error);
                }
            }
            if (failure instanceof Error e) throw e;
            if (failure instanceof RuntimeException e) throw e;
        }
    }

    static void begin(PlatformJdbc db) {
        if (active != null) throw new AssertionError("Unfinished tenant cleanup");
        active = new Scope(db);
    }

    static Scope current() { return Objects.requireNonNull(active, "No active test method"); }

    static void finish() {
        TenantContext.clear();
        RequestContextHolder.resetRequestAttributes();
        var scope = active;
        active = null;
        if (scope != null) scope.close();
    }

    private static void release(PlatformJdbc db, String id, Set<String> names) {
        var row = db.queryForMap(AccountSetView.SELECT + " FROM sys_account_set a WHERE id=?::uuid", id);
        if ("FIRST".equals(row.get("code"))) throw new AssertionError("Protected tenant");
        String status = row.get("status").toString();
        String name = row.get("databaseName").toString();
        NativeFixture.tenantUrl(name);
        names.add(name);
        long version = ((Number)row.get("routeVersion")).longValue();
        boolean ready = "READY".equals(status);
        // Keep the first failure and attach any errors from the mandatory
        // quarantine, pool close and session verification as suppressed.
        try (var cleanup = (AutoCloseableCleanup) () -> {
            try (var pools = (AutoCloseableCleanup) () -> closeAll(db, id, names)) {
                // Fence unfinished CREATE jobs so their final conditional
                // MIGRATING -> READY update cannot re-enable a timed-out fixture.
                db.update("""
                    UPDATE sys_account_set SET enabled=false,
                      status=CASE WHEN status IN ('PROVISIONING','MIGRATING') THEN 'FAILED' ELSE status END
                    WHERE id=?::uuid AND code<>'FIRST' AND (enabled OR status IN ('PROVISIONING','MIGRATING'))
                    """, id);
            }
        }) {
            if (ready) {
                if (db.queryForObject("""
                    WITH draining AS (
                        UPDATE sys_account_set SET status='DRAINING',route_version=route_version+1
                        WHERE id=?::uuid AND database_id=?::uuid AND database_name=? AND route_version=?
                          AND enabled AND status='READY' AND code<>'FIRST' RETURNING id
                    ), invalidated AS (
                        DELETE FROM sys_session_account_scope WHERE account_set_id IN (SELECT id FROM draining)
                    ) SELECT count(*) FROM draining
                    """, Integer.class,id,row.get("databaseId"),name,version) != 1)
                    throw new AssertionError("Route changed " + id);
            } else if (!TERMINAL.contains(status) || Boolean.TRUE.equals(row.get("enabled"))) {
                throw new AssertionError("Unexpected owned route state " + status + " " + id + " v" + version);
            }
        }
        if (ready && db.update("""
            UPDATE sys_account_set SET status='DISABLED'
            WHERE id=?::uuid AND status='DRAINING' AND NOT enabled AND database_id=?::uuid AND route_version=?
            """,id,row.get("databaseId"),version+1) != 1) throw new AssertionError("Drain changed " + id);
        if (!db.queryForObject("""
            SELECT NOT enabled AND status IN ('DISABLED','DELETED','ARCHIVED','FAILED')
            FROM sys_account_set WHERE id=?::uuid
            """, Boolean.class,id)) throw new AssertionError("Residual owned route " + id);
    }

    @FunctionalInterface interface AutoCloseableCleanup extends AutoCloseable {
        @Override void close();
    }

    static void closeAll(PlatformJdbc db, String id, Set<String> names) {
        var failures = new ArrayList<Throwable>();
        for (var registry : ContextBudgetListener.registries()) {
            for (var summary : LocalPools.summaries(registry)) {
                if (!summary.startsWith(id + "/")) continue;
                var route = summary.split(" ", 2)[0].split("/");
                names.add(route[3]);
                try {
                    LocalPools.close(registry, id, route[1], route[3], Long.parseLong(route[2]), Duration.ofSeconds(5));
                } catch (RuntimeException | Error error) { failures.add(error); }
            }
            for (var summary : LocalPools.summaries(registry)) {
                if (summary.startsWith(id + "/")) failures.add(new AssertionError("Residual owned pool " + summary));
            }
        }
        if (!failures.isEmpty()) {
            var error = new AssertionError("Failed closing routes " + id);
            failures.forEach(error::addSuppressed);
            throw error;
        }
        var roles = names.stream().map(name -> name + "_rt").toArray();
        String sql = "SELECT NOT EXISTS (SELECT FROM pg_stat_activity WHERE usename IN ("
            + String.join(",", Collections.nCopies(roles.length, "?")) + "))";
        org.awaitility.Awaitility.await("PG sessions " + id).pollDelay(Duration.ZERO)
            .pollInterval(Duration.ofMillis(30)).atMost(Duration.ofSeconds(3))
            .until(() -> db.queryForObject(sql, Boolean.class, roles));
    }
}
