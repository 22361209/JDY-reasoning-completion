package com.jdy.erp;

import com.jdy.erp.masterdata.application.MasterDataImportService;
import com.jdy.erp.system.tenant.*;
import java.time.Duration;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.*;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

@SpringBootTest
class ImportDrainRaceTest {
    @Autowired org.springframework.beans.factory.config.AutowireCapableBeanFactory beans;
    @Autowired PlatformJdbc platform;
    @Autowired TenantJdbc tenant;
    @Autowired AccountLifecycle lifecycle;
    @Autowired MasterDataImportService imports;
    @Autowired @Qualifier("tenantTransactionManager") PlatformTransactionManager transactions;
    @MockitoSpyBean TenantDataSourceRegistry registry;

    private Map<String,Object> create() {
        return NativeFixture.create(lifecycle, platform, System.getenv("JDY_BOOTSTRAP_ADMIN"),
            "D" + UUID.randomUUID().toString().substring(0, 12));
    }

    private void seed(Map<String,Object> row) {
        TenantContext.setTenant(row);
        try {
            tenant.update("""
                INSERT INTO md_import_batch(account_set_id,account_set_code,created_by,created_by_username,
                  import_type,original_file_name,file_sha256,file_size_bytes,status,created_at,expires_at)
                VALUES (?::uuid,?,gen_random_uuid(),'fixture','product','fixture.xlsx',repeat('a',64),1,
                  'INVALID',now()-interval '2 hours',now()-interval '1 hour')
                """, row.get("id"), row.get("code"));
        } finally { TenantContext.clear(); }
    }

    private void expired(Map<String,Object> row) {
        TenantContext.setTenant(row);
        try {
            assertThat(tenant.queryForObject("SELECT count(*) FROM md_import_batch WHERE status='EXPIRED' " +
                "AND payload_cleared_at IS NOT NULL",Integer.class)).isOne();
        } finally { TenantContext.clear(); }
    }

    private static void await(CountDownLatch latch) {
        try {
            if (!latch.await(10, TimeUnit.SECONDS)) throw new AssertionError("Latch timed out");
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            throw new AssertionError(ex);
        }
    }

    @Test void afterSnapshot() throws Exception { race(false); }
    @Test void holdingLease() throws Exception {
        unguardedContention();
        race(true);
    }

    private void unguardedContention() throws Exception {
        var row = create();
        String id = row.get("id").toString();
        // No sweep barrier here. The production registry alone must reject
        // new leases and wait for the old reader before disabling the route.
        try (var cleanup = (OwnedTenantCleanup.AutoCloseableCleanup) () -> {
            TenantContext.clear();
            OwnedTenantCleanup.closeAll(platform, id, new HashSet<>(Set.of(row.get("databaseName").toString())));
        }) {
            TenantContext.setTenant(row);
            var writer = new FutureTask<Void>(() -> { registry.evictAndClose(id); return null; });
            try (var lease = registry.acquire()) {
                Thread.ofPlatform().daemon(true).start(writer);
                org.awaitility.Awaitility.await().atMost(Duration.ofSeconds(5)).until(() ->
                    platform.queryForObject("SELECT status='DRAINING' FROM sys_account_set WHERE id=?::uuid",
                        Boolean.class, id));
                assertThat(writer.isDone()).isFalse();
                assertThatThrownBy(registry::acquire).isInstanceOf(RuntimeException.class);
            }
            writer.get(10, TimeUnit.SECONDS);
            assertThatThrownBy(registry::acquire).isInstanceOf(RuntimeException.class);
            org.awaitility.Awaitility.await().atMost(Duration.ofSeconds(3)).until(() ->
                platform.queryForObject("SELECT status='DISABLED' AND NOT enabled AND route_version=? FROM sys_account_set WHERE id=?::uuid",
                    Boolean.class, ((Number)row.get("routeVersion")).longValue() + 1, id));
        }
    }

    private void race(boolean lease) throws Exception {
        var target = create();
        var healthy = create();
        seed(healthy);
        var reached = new CountDownLatch(1);
        var proceed = new CountDownLatch(1);
        var entered = new CountDownLatch(1);
        var sweep = new FutureTask<Void>(() -> {
            SweepBarrier.sweep(imports::expireOverdueImportBatches);
            return null;
        });
        var reader = new Thread(sweep);
        Runnable pause = () -> { reached.countDown(); await(proceed); };
        if (lease) {
            doAnswer(inv -> {
                var held = (TenantDataSourceRegistry.Lease) inv.callRealMethod();
                try {
                    if (Thread.currentThread() == reader &&
                        TenantContext.requireTenant().accountSetId().equals(target.get("id"))) pause.run();
                    return held;
                } catch (Throwable error) { held.close(); throw error; }
            }).when(registry).acquire();
        } else {
            doAnswer(inv -> {
                var rows = inv.callRealMethod();
                if (Thread.currentThread() == reader) pause.run();
                return rows;
            }).when(registry).readyAccounts();
        }
        var drain = new FutureTask<Void>(() -> {
            SweepBarrier.drain(() -> {
                entered.countDown();
                registry.evictAndClose(target.get("id").toString());
            });
            return null;
        });
        var writer = new Thread(drain);
        reader.start();
        try {
            await(reached);
            writer.start();
            org.awaitility.Awaitility.await().atMost(Duration.ofSeconds(5)).until(() -> SweepBarrier.queued(writer));
            assertThat(entered.getCount()).isOne();
        } finally {
            proceed.countDown();
            reader.join(15000);
            writer.join(15000);
        }
        sweep.get(1, TimeUnit.SECONDS);
        drain.get(1, TimeUnit.SECONDS);
        assertThat(entered.getCount()).isZero();
        expired(healthy);
        assertThat(platform.queryForObject("SELECT status FROM sys_account_set WHERE id=?::uuid",
            String.class,target.get("id"))).isEqualTo("DISABLED");
    }

    @Test void failedTransactionReleasesBarrier() throws Exception {
        var row = create();
        var failure = new IllegalStateException("rollback probe");
        var inside = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        var failed = CompletableFuture.runAsync(() -> SweepBarrier.sweep(() -> {
            TenantContext.setTenant(row);
            try {
                new TransactionTemplate(transactions).executeWithoutResult(status -> {
                    tenant.queryForObject("SELECT 1", Integer.class);
                    inside.countDown();
                    await(release);
                    throw failure;
                });
            } finally { TenantContext.clear(); }
        }));
        var drained = new FutureTask<Void>(() -> {
            SweepBarrier.drain(() -> registry.evictAndClose(row.get("id").toString()));
            return null;
        });
        var writer = new Thread(drained);
        try {
            await(inside);
            writer.start();
            org.awaitility.Awaitility.await().atMost(Duration.ofSeconds(5)).until(() -> SweepBarrier.queued(writer));
        } finally { release.countDown(); }
        assertThatThrownBy(() -> failed.get(10, TimeUnit.SECONDS)).hasCause(failure);
        drained.get(10, TimeUnit.SECONDS);
        writer.join(10000);
        assertThat(writer.isAlive()).isFalse();
        assertThat(SweepBarrier.queued(writer)).isFalse();
    }

    @Test void reenabledRouteAndOldPool() {
        var existing = ContextBudgetListener.registries().stream().filter(r -> r != registry).findFirst();
        var other = existing.orElseGet(() -> beans.createBean(TenantDataSourceRegistry.class));
        try { verifyReplacement(other); }
        finally { if (existing.isEmpty()) beans.destroyBean(other); }
    }

    private void verifyReplacement(TenantDataSourceRegistry other) {
        var row = create();
        String id = row.get("id").toString();
        String database = row.get("databaseId").toString();
        String name = row.get("databaseName").toString();
        long old = ((Number)row.get("routeVersion")).longValue();
        TenantContext.setTenant(row);
        try (var held = other.acquire()) {
            org.junit.jupiter.api.Assertions.assertTimeout(Duration.ofSeconds(1), () -> {
                assertThat(LocalPools.close(other,id,database,name,old,Duration.ofSeconds(5))).isFalse();
            });
        } finally { TenantContext.clear(); }
        var acquired = new CountDownLatch(1);
        var releaseReader = new CountDownLatch(1);
        var reader = CompletableFuture.runAsync(() -> {
            TenantContext.setTenant(row);
            try (var lease = other.acquire()) {
                acquired.countDown();
                await(releaseReader);
            } finally { TenantContext.clear(); }
        });
        try {
            await(acquired);
            long start = System.nanoTime();
            assertThat(LocalPools.close(other,id,database,name,old,Duration.ofMillis(100))).isFalse();
            assertThat(System.nanoTime() - start).isGreaterThanOrEqualTo(TimeUnit.MILLISECONDS.toNanos(90));
        } finally {
            releaseReader.countDown();
            reader.orTimeout(10, TimeUnit.SECONDS).join();
        }
        SweepBarrier.drain(() -> registry.evictAndClose(id));
        lifecycle.prepareDisabledAccount(UUID.fromString(id), true);
        assertThat(platform.update("UPDATE sys_account_set SET status='READY',enabled=true,route_version=route_version+1 "
            + "WHERE id=?::uuid AND status='DISABLED'",id)).isOne();
        var next = platform.queryForMap(AccountSetView.SELECT + " FROM sys_account_set a WHERE id=?::uuid",id);
        long version = ((Number)next.get("routeVersion")).longValue();
        assertThat(version).isEqualTo(old+2);
        TenantContext.setTenant(next);
        try (var held = other.acquire()) {
            assertThat(held.maximumPoolSize()).isEqualTo(4);
        } finally { TenantContext.clear(); }
        assertThat(LocalPools.close(other,id,database,"erp_t_"+"0".repeat(32),old,Duration.ZERO)).isFalse();
        assertThat(LocalPools.close(other,id,database,name,old,Duration.ofSeconds(1))).isTrue();
        assertThat(LocalPools.summaries(other)).anyMatch(s -> s.startsWith(id+"/"+database+"/"+version+"/"));
        seed(next);
        SweepBarrier.sweep(imports::expireOverdueImportBatches);
        expired(next);
    }
}
