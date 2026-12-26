package com.bld.erp.system.tenant;

import java.sql.Connection;
import java.sql.SQLException;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.locks.ReentrantReadWriteLock;
import com.zaxxer.hikari.HikariDataSource;
import jakarta.annotation.PreDestroy;
import org.springframework.stereotype.Component;

@Component
public final class TenantDataSourceRegistry {
    @org.springframework.beans.factory.annotation.Autowired
    private org.springframework.context.ApplicationEventPublisher lifecycleEvents;

    private record Route(String account, String database, long version) {}
    private final ConcurrentHashMap<Route,HikariDataSource> pools = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String,ReentrantReadWriteLock> locks = new ConcurrentHashMap<>();
    private final PlatformJdbc platform;
    private final TenantCredentialCipher cipher;
    private final String base;

    public TenantDataSourceRegistry(PlatformJdbc platform, TenantCredentialCipher cipher, HikariDataSource platformDataSource) {
        this.platform = platform;
        this.cipher = cipher;
        var url = platformDataSource.getJdbcUrl();
        if (!url.matches("jdbc:postgresql://[^/?@]+/erp_platform")) throw new IllegalArgumentException("平台库地址非法");
        base = url.substring(0, url.lastIndexOf('/') + 1);
    }

    private ReentrantReadWriteLock lock(String id) {
        return locks.computeIfAbsent(java.util.UUID.fromString(id).toString(), ignored -> new ReentrantReadWriteLock(true));
    }

    public java.util.List<java.util.Map<String,Object>> readyAccounts() {
        return platform.queryForList(AccountSetView.SELECT + " FROM sys_account_set a WHERE a.enabled AND a.status='READY'");
    }

    public java.util.List<java.util.Map<String,Object>> readyAccount(String accountId) {
        return platform.queryForList(AccountSetView.SELECT +
            " FROM sys_account_set a WHERE a.id=?::uuid AND a.enabled AND a.status='READY'",accountId);
    }

    public Lease acquire() {
        var tenant = TenantContext.requireTenant();
        var key = new Route(tenant.accountSetId(), tenant.databaseId(), tenant.routeVersion());
        var read = lock(key.account()).readLock();
        if (!read.tryLock()) throw new IllegalStateException("账套排空中");
        try {
            var row = platform.queryForMap("""
                SELECT runtime_username, password_ciphertext FROM sys_account_set a
                JOIN sys_account_set_db_credential c ON c.account_set_id=a.id AND c.database_id=a.database_id
                WHERE a.id=?::uuid AND a.database_id=?::uuid AND route_version=? AND status='READY'
                  AND enabled AND database_name=? AND runtime_username=database_name||'_rt' AND key_version=1
                """, key.account(), key.database(), key.version(), tenant.databaseName());
            var pool = pools.computeIfAbsent(key, ignored -> {
                var source = new HikariDataSource();
                source.setJdbcUrl(base + tenant.databaseName());
                source.setUsername((String) row.get("runtime_username"));
                source.setPassword(cipher.decrypt((String) row.get("password_ciphertext"), key.database()));
                source.setMinimumIdle(0);
                source.setMaximumPoolSize(4);
                source.setConnectionTimeout(5000);
                source.setIdleTimeout(300000);
                source.setMaxLifetime(1800000);
                try {
                    var valid = new TenantJdbc(source).queryForObject("""
                        SELECT current_database()=? AND current_user=? AND database_id=?::uuid AND account_set_id=?::uuid
                        FROM tenant_runtime_state WHERE singleton_key
                        """, Boolean.class, tenant.databaseName(), source.getUsername(), key.database(), key.account());
                    if (!Boolean.TRUE.equals(valid)) throw new IllegalStateException("账套身份不匹配");
                    return source;
                } catch (RuntimeException e) {
                    source.close();
                    throw e;
                }
            });
            return new Lease(pool, read);
        } catch (RuntimeException | Error e) {
            read.unlock();
            throw e;
        }
    }

    public static final class Lease implements AutoCloseable {
        private final HikariDataSource pool;
        private final java.util.concurrent.locks.Lock read;
        private boolean closed;
        Lease(HikariDataSource pool, java.util.concurrent.locks.Lock read) {
            this.pool = pool;
            this.read = read;
        }
        public int maximumPoolSize() { return pool.getMaximumPoolSize(); }
        public int minimumIdle() { return pool.getMinimumIdle(); }
        Connection connection() throws SQLException {
            return pool.getConnection();
        }
        public void close() {
            if (!closed) {
                closed = true;
                read.unlock();
            }
        }
    }

    public void evictAndClose(String accountSetId) {
        beginDrain(accountSetId);
        finishDrain(accountSetId);
    }

    void beginDrain(String accountSetId) {
        var id = java.util.UUID.fromString(accountSetId).toString();
        if (lock(id).getReadHoldCount() > 0) throw new IllegalStateException("不能驱逐当前租约");
        if (platform.queryForObject("""
            WITH draining AS (
              UPDATE sys_account_set SET status='DRAINING', route_version=route_version+1
            WHERE id=?::uuid AND status='READY' RETURNING id
            ), invalidated AS (
              DELETE FROM sys_session_account_scope WHERE account_set_id IN (SELECT id FROM draining)
            ) SELECT count(*) FROM draining
            """, Integer.class,id) != 1) throw new IllegalStateException("无法排空账套");
    }

    void finishDrain(String accountSetId) {
        var id=java.util.UUID.fromString(accountSetId).toString();
        lifecycleEvents.publishEvent(new com.bld.erp.system.tenant.TenantContext.Revoked(id,null,null));
        var write = lock(id).writeLock();
        write.lock();
        try {
            pools.forEach((key,pool) -> {
                if (key.account().equals(id) && pools.remove(key, pool)) pool.close();
            });
            if (platform.update("""
                UPDATE sys_account_set SET status='DISABLED', enabled=false
                WHERE id=?::uuid AND status='DRAINING'
                """, id) != 1) throw new IllegalStateException("账套排空期间状态已变更");
        } finally {
            write.unlock();
        }
    }

    // Local only. Never change the platform route or close a replacement pool.
    boolean closeLocalRoute(String accountId, String databaseId, String dbName, long routeVersion,
                            java.time.Duration timeout) {
        if (accountId == null || databaseId == null)
            throw new IllegalArgumentException("Missing local route identity");
        var account = java.util.UUID.fromString(accountId).toString();
        var database = java.util.UUID.fromString(databaseId).toString();
        if (!account.equals(accountId) || !database.equals(databaseId)
                || dbName == null || !dbName.matches("erp_t_[0-9a-f]{32}") || timeout == null || timeout.isNegative())
            throw new IllegalArgumentException("Invalid local route or timeout");
        var key = new Route(account, database, routeVersion);
        var local = locks.get(account);
        if (local == null || local.getReadHoldCount() > 0 || !pools.containsKey(key)) return false;
        var write = local.writeLock();
        try {
            if (!write.tryLock(timeout.toNanos(), java.util.concurrent.TimeUnit.NANOSECONDS)) return false;
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            return false;
        }
        try {
            var pool = pools.get(key);
            if (pool == null || !(base + dbName).equals(pool.getJdbcUrl()) || !pools.remove(key, pool))
                return false;
            pool.close();
            return pool.isClosed();
        } finally {
            write.unlock();
        }
    }

    java.util.List<String> localPoolSummaries() {
        return pools.entrySet().stream().map(entry -> {
            var route = entry.getKey();
            var pool = entry.getValue();
            var url = pool.getJdbcUrl();
            var name = url != null && url.startsWith(base) ? url.substring(base.length()) : "";
            var stats = pool.getHikariPoolMXBean();
            return route.account() + "/" + route.database() + "/" + route.version() + "/"
                + (name.matches("erp_t_[0-9a-f]{32}") ? name : "invalid")
                + (stats == null ? " active=? total=?"
                    : " active=" + stats.getActiveConnections() + " total=" + stats.getTotalConnections());
        }).sorted().toList();
    }

    @PreDestroy
    void close() {
        pools.values().forEach(HikariDataSource::close);
    }
}
