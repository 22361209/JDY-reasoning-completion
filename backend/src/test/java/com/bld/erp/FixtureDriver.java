package com.bld.erp;

import com.bld.erp.system.tenant.PlatformJdbc;
import java.lang.reflect.*;
import java.sql.*;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Pattern;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.core.env.MapPropertySource;

/**
 * Only installed inside a disposable DBPT test JVM. Keep the logical platform
 * URL expected by production and route both Hikari and DriverManager to the
 * same private physical platform. Never fall through to the shared platform.
 */
public final class FixtureDriver extends org.postgresql.Driver {
    private static final String PLATFORM = System.getenv("DBPT_SHARD_PLATFORM");
    private static final String INDEX = System.getenv("DBPT_SHARD_INDEX");
    private static final String TEMPLATE = System.getenv("DBPT_TENANT_TEMPLATE");
    private static final String URL = System.getenv("BLD_DB_URL");
    private static final Pattern CREATE = Pattern.compile(
        "CREATE DATABASE (erp_t_[a-f0-9]{32}) TEMPLATE template0 ALLOW_CONNECTIONS false");
    private static final Set<String> ELIGIBLE = Set.of(
        System.getenv().getOrDefault("DBPT_CLONE_SUITES", "").split(","));
    private static final Map<String,PlatformJdbc> REQUESTS = new ConcurrentHashMap<>();
    private static final Map<String,String> CLONES = new ConcurrentHashMap<>();
    private static volatile boolean eligible;
    private static boolean installed;

    static synchronized void install(ConfigurableApplicationContext context) {
        if (INDEX == null && PLATFORM == null && TEMPLATE == null) return;
        NativeFixture.requirePlatform();
        String run = System.getProperty("dbpt.run");
        if (run == null || !run.matches("[a-f0-9]{32}") || !run.equals(System.getenv("DBPT_RUN_ID"))
                || (INDEX != null && !INDEX.matches("[0-3]"))
                || !Objects.equals(PLATFORM, INDEX == null || "0".equals(INDEX) ? null : "bld_platform_" + run + "_" + INDEX)
                || (TEMPLATE != null && !TEMPLATE.matches("bld_tenant_template_[a-f0-9]{32}")))
            throw new IllegalStateException("Invalid fixture identity");
        if (INDEX != null) {
            // The rate limiter speaks RESP directly on DB 0, outside Spring Data.
            context.getEnvironment().getPropertySources().addFirst(new MapPropertySource(
                "isolatedRedis", Map.of("spring.data.redis.database", redisDatabase(),
                    "spring.session.redis.namespace", "dbpt:" + run + ":" + INDEX,
                    "bld.security.password-reset.redis-key-prefix", resetPrefix())));
        }
        if (PLATFORM == null && TEMPLATE == null) return;
        if (!installed) {
            try {
                DriverManager.getDriver(URL);
                org.postgresql.Driver.deregister();
                DriverManager.registerDriver(new FixtureDriver());
                if (!(DriverManager.getDriver(URL) instanceof FixtureDriver))
                    throw new SQLException("Unexpected platform driver");
                installed = true;
            } catch (SQLException e) { throw new IllegalStateException(e); }
        }
        if (PLATFORM != null) {
            context.getEnvironment().getPropertySources().addFirst(new MapPropertySource(
                "isolatedPlatform", Map.of("spring.datasource.driver-class-name", FixtureDriver.class.getName())));
        }
    }

    private static int redisDatabase() { return 1 + Integer.parseInt(INDEX); }

    private static String resetPrefix() {
        return "dbpt:{" + System.getProperty("dbpt.run") + ":" + INDEX + "}:password-reset";
    }

    static void begin(Class<?> suite, org.springframework.context.ApplicationContext context, PlatformJdbc db) {
        if (INDEX != null) {
            var redis = context.getBean(org.springframework.data.redis.core.StringRedisTemplate.class);
            var reset = context.getBean(com.bld.erp.system.security.PasswordResetRequestProperties.class);
            if (!(redis.getConnectionFactory() instanceof org.springframework.data.redis.connection.lettuce.LettuceConnectionFactory factory)
                    || factory.getDatabase() != redisDatabase() || !resetPrefix().equals(reset.redisKeyPrefix()))
                throw new AssertionError("Shared Redis in test shard");
        }
        String expected = PLATFORM == null ? "erp_platform" : PLATFORM;
        if (!expected.equals(db.queryForObject("SELECT current_database()", String.class)))
            throw new AssertionError("Shared platform in business shard");
        eligible = TEMPLATE != null && ELIGIBLE.contains(suite.getName());
    }

    static void end() { eligible = false; }

    static boolean register(String request, PlatformJdbc db) {
        if (!eligible) return false;
        if (REQUESTS.putIfAbsent(request, db) != null) throw new AssertionError("Duplicate fixture request");
        return true;
    }

    static void finish(String request, String database) {
        REQUESTS.remove(request);
        String cloned = CLONES.remove(request);
        if (database != null && !database.equals(cloned)) throw new AssertionError("Missing physical clone");
    }

    // Only a running CREATE with this exact fixture request may opt in.
    // Bootstrap, restores, migrations and lifecycle tests keep template0.
    private static String creation(String sql) {
        var match = CREATE.matcher(sql);
        if (!match.matches()) return sql;
        String name = match.group(1);
        for (var entry : REQUESTS.entrySet()) {
            if (entry.getValue().queryForObject("""
                SELECT EXISTS(SELECT FROM sys_account_set_job j JOIN sys_account_set a ON a.id=j.account_set_id
                  WHERE j.request_id=? AND j.job_type='CREATE' AND j.status='RUNNING'
                    AND a.database_name=? AND a.status='PROVISIONING' AND a.code<>'FIRST')
                """, Boolean.class, entry.getKey(), name)) {
                if (CLONES.putIfAbsent(entry.getKey(), name) != null)
                    throw new IllegalStateException("Duplicate database creation");
                return sql.replace("template0", TEMPLATE);
            }
        }
        return sql;
    }

    @Override public Connection connect(String url, Properties info) throws SQLException {
        if (info == null) info = new Properties();
        if (PLATFORM != null && URL.equals(url))
            return super.connect(URL.replace("/erp_platform", "/" + PLATFORM), info);
        var connection = super.connect(url, info);
        if (connection == null || REQUESTS.isEmpty() || !url.equals(URL.replace("/erp_platform", "/postgres"))
                || !"erp_maintenance".equals(info.getProperty("user"))) return connection;
        return intercept(Connection.class, connection);
    }

    // All JVMs open the maintenance connection on postgres. Hold the lock on
    // that same session, outside a transaction, only while copying the template.
    private static boolean cloneDatabase(Statement statement, String sql) throws SQLException {
        try (var guard = statement.getConnection().createStatement()) {
            guard.execute("SELECT pg_advisory_lock(447, 1)");
            Throwable primary = null;
            try {
                for (int retry = 0; ; retry++) {
                    try {
                        return statement.execute(sql);
                    } catch (SQLException busy) {
                        if (!"55006".equals(busy.getSQLState()) || retry >= 5) throw busy;
                        try {
                            Thread.sleep(100L + 50L * retry);
                        } catch (InterruptedException interrupted) {
                            Thread.currentThread().interrupt();
                            busy.addSuppressed(interrupted);
                            throw busy;
                        }
                    }
                }
            } catch (SQLException | RuntimeException | Error failure) {
                primary = failure;
                throw failure;
            } finally {
                try (var release = guard.executeQuery("SELECT pg_advisory_unlock(447, 1)")) {
                    if (!release.next() || !release.getBoolean(1))
                        throw new SQLException("Template lock lost");
                } catch (SQLException unlock) {
                    if (primary == null) throw unlock;
                    primary.addSuppressed(unlock);
                }
            }
        }
    }

    private static <T> T intercept(Class<T> type, T delegate) {
        return type.cast(Proxy.newProxyInstance(FixtureDriver.class.getClassLoader(), new Class<?>[]{type},
            (proxy, method, args) -> {
                if (type == Statement.class && method.getName().equals("execute")
                        && args.length == 1 && args[0] instanceof String sql) {
                    String rewritten = creation(sql);
                    if (!rewritten.equals(sql)) return cloneDatabase((Statement)delegate, rewritten);
                }
                try {
                    Object result = method.invoke(delegate, args);
                    if (type == Connection.class && method.getName().equals("createStatement"))
                        return intercept(Statement.class, (Statement)result);
                    return result;
                } catch (InvocationTargetException e) { throw e.getCause(); }
            }));
    }
}
