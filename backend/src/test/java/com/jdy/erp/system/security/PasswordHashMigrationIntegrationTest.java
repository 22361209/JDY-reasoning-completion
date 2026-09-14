package com.jdy.erp.system.security;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.util.Map;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;

/** Real PostgreSQL/Flyway upgrades, exclusively in databases created by this test. */
class PasswordHashMigrationIntegrationTest {
    private final PasswordHashService passwords = new PasswordHashService();

    @Test
    void legacyUpgradeIsAtomicPreservesPasswordsAndRejectsPlaintextWrites() throws Exception {
        try (var database = new IsolatedDatabase()) {
            database.flyway("123").migrate();
            try (var connection = database.connect()) {
                var values = Map.of(
                    "plain", "old plaintext",
                    "noop", "{noop}  Legacy!密码🔒  ",
                    "same", "{noop}old plaintext",
                    "long", "{noop}A!" + "x".repeat(150),
                    "inactive", "{noop}Inactive!1"
                );
                for (var entry : values.entrySet()) insert(connection, entry.getKey(), entry.getValue(), !entry.getKey().equals("inactive"));
                insert(connection, "empty", "", true);
                insert(connection, "null", null, true);
                insert(connection, "blank", "{noop} \t", true);
                insert(connection, "unknown", "{future}DoNotPrintThisCredential", true);
                execute(connection, """
                    UPDATE public.sys_user SET active_session_token = 'old-empty-session', session_generation = 7
                    WHERE username = 'a196_mig_empty'
                    """);
                assertThatThrownBy(() -> database.flyway(null).migrate())
                    .hasStackTraceContaining("unknown credential format count=1")
                    .hasStackTraceContaining("no credentials changed")
                    .satisfies(error -> assertThat(stackTrace(error)).doesNotContain("DoNotPrintThisCredential"));
                assertThat(value(connection, "SELECT password_hash FROM public.sys_user WHERE username='a196_mig_plain'"))
                    .isEqualTo(values.get("plain"));
                execute(connection, "DELETE FROM public.sys_user WHERE username='a196_mig_unknown'");

                // A failure after another row was written must roll the whole migration back.
                execute(connection, """
                    CREATE FUNCTION public.a196_inject_migration_failure() RETURNS trigger LANGUAGE plpgsql AS $$
                    BEGIN
                        IF NEW.username = 'a196_mig_noop' THEN RAISE EXCEPTION 'injected-private-failure'; END IF;
                        RETURN NEW;
                    END $$;
                    CREATE TRIGGER a196_migration_failure BEFORE UPDATE ON public.sys_user
                    FOR EACH ROW EXECUTE FUNCTION public.a196_inject_migration_failure()
                    """);
                assertThatThrownBy(() -> database.flyway(null).migrate())
                    .hasStackTraceContaining("credential migration failed")
                    .satisfies(error -> assertThat(stackTrace(error)).doesNotContain("injected-private-failure"));
                assertThat(value(connection, "SELECT password_hash FROM public.sys_user WHERE username='a196_mig_plain'"))
                    .isEqualTo(values.get("plain"));
                execute(connection, "DROP TRIGGER a196_migration_failure ON public.sys_user; DROP FUNCTION public.a196_inject_migration_failure()");

                var result = database.flyway(null).migrate();
                assertThat(result.migrationsExecuted).isEqualTo(1);
                for (var entry : values.entrySet()) {
                    var stored = userHash(connection, "a196_mig_" + entry.getKey());
                    var raw = entry.getValue().startsWith("{noop}") ? entry.getValue().substring(6) : entry.getValue();
                    assertThat(passwords.matches(raw, stored)).isTrue();
                }
                assertThat(userHash(connection, "a196_mig_plain")).isNotEqualTo(userHash(connection, "a196_mig_same"));
                assertThat(value(connection, "SELECT enabled::text FROM public.sys_user WHERE username='a196_mig_inactive'")).isEqualTo("false");
                for (var suffix : new String[]{"empty", "null", "blank"}) {
                    assertThat(userHash(connection, "a196_mig_" + suffix)).isEqualTo(PasswordHashService.DISABLED);
                }
                assertThat(value(connection, "SELECT session_generation::text FROM public.sys_user WHERE username='a196_mig_empty'")).isEqualTo("8");
                assertThat(value(connection, "SELECT active_session_token FROM public.sys_user WHERE username='a196_mig_empty'")).isNull();
                var stableHash = userHash(connection, "a196_mig_noop");
                assertThat(database.flyway(null).migrate().migrationsExecuted).isZero();
                assertThat(userHash(connection, "a196_mig_noop")).isEqualTo(stableHash);
                for (var invalid : new String[]{null, "", "{noop}MustNotLeak", "RawMustNotLeak", "{future}MustNotLeak"}) {
                    assertThatThrownBy(() -> insert(connection, "invalid", invalid, true))
                        .isInstanceOf(SQLException.class).hasMessageContaining("Invalid credential storage format")
                        .hasMessageNotContaining("MustNotLeak").hasMessageNotContaining("Failing row");
                }
                assertThat(value(connection, "SELECT script FROM public.flyway_schema_history WHERE version='124'"))
                    .isEqualTo("db.migration.V124__secure_user_passwords");
                assertThat(value(connection, "SELECT checksum::text FROM public.flyway_schema_history WHERE version='124'"))
                    .isEqualTo("124196001");
            }
        }
    }

    @Test
    void freshDatabaseConvertsHistoricalSeedsBeforeApplicationStartup() throws Exception {
        try (var database = new IsolatedDatabase()) {
            database.flyway(null).migrate();
            try (var connection = database.connect()) {
                assertThat(passwords.matches("admin123", userHash(connection, "admin"))).isTrue();
                assertThat(passwords.matches("warehouse123", userHash(connection, "warehouse"))).isTrue();
                assertThat(value(connection, "SELECT count(*)::text FROM public.sys_user WHERE password_hash LIKE '{noop}%' OR password_hash IS NULL")).isEqualTo("0");
                assertThat(database.flyway(null).migrate().migrationsExecuted).isZero();
            }
        }
    }

    @Test
    void onlyOwnedTombstonesConvertAndInvalidCredentialScopesAreRevoked() throws Exception {
        try (var database = new IsolatedDatabase()) {
            database.flyway("123").migrate();
            try (var connection = database.connect()) {
                execute(connection, """
                    INSERT INTO public.sys_user(id,username,display_name,password_hash,enabled,created_by,updated_by)
                    VALUES ('12345678-1234-4234-8234-123456789abc','r_a196_0123456789abcdef','owned tombstone',
                        '{noop}JDY_REGRESSION_FIXTURE_V1_DISABLED',FALSE,
                        '12345678-1234-4234-8234-123456789abc','12345678-1234-4234-8234-123456789abc');
                    INSERT INTO public.sys_user(username,display_name,password_hash,enabled)
                    VALUES ('r_bad_0123456789abcdef','unowned tombstone','{noop}JDY_REGRESSION_FIXTURE_V1_DISABLED',FALSE)
                    """);
                insert(connection, "malformed", "{pbkdf2-sha256-v1}broken", true);
                assertThatThrownBy(() -> database.flyway(null).migrate()).hasStackTraceContaining("unknown credential format count=2");
                execute(connection, "DELETE FROM public.sys_user WHERE username IN ('r_bad_0123456789abcdef','a196_mig_malformed')");
                insert(connection, "empty", null, true);
                execute(connection, """
                    INSERT INTO public.sys_session_account_scope(session_token,user_id,account_set_id,scope_token)
                    SELECT gen_random_uuid(),u.id,a.id,gen_random_uuid()
                    FROM public.sys_user u CROSS JOIN public.sys_account_set a
                    WHERE u.username='a196_mig_empty' AND a.code='BLD-TEST'
                    """);
                var roleLinks = value(connection, "SELECT count(*)::text FROM public.sys_user_role");
                var grants = value(connection, "SELECT count(*)::text FROM public.sys_user_account_set");
                database.flyway(null).migrate();
                assertThat(userHash(connection, "r_a196_0123456789abcdef")).isEqualTo(PasswordHashService.DISABLED);
                assertThat(value(connection, "SELECT count(*)::text FROM public.sys_user WHERE username='r_a196_0123456789abcdef' AND NOT enabled AND created_by=id AND updated_by=id")).isEqualTo("1");
                assertThat(value(connection, "SELECT count(*)::text FROM public.sys_session_account_scope")).isEqualTo("0");
                assertThat(value(connection, "SELECT count(*)::text FROM public.sys_user_role")).isEqualTo(roleLinks);
                assertThat(value(connection, "SELECT count(*)::text FROM public.sys_user_account_set")).isEqualTo(grants);
            }
        }
    }

    @Test
    void concurrentLegacyWriterWaitsForMigrationThenFailsWithoutPersistingPlaintext() throws Exception {
        try (var database = new IsolatedDatabase(); var pool = java.util.concurrent.Executors.newFixedThreadPool(2)) {
            database.flyway("123").migrate();
            var locked = new java.util.concurrent.CountDownLatch(1);
            var proceed = new java.util.concurrent.CountDownLatch(1);
            var writerStarted = new java.util.concurrent.CountDownLatch(1);
            var migration = pool.submit(() -> {
                try (var real = database.connect()) {
                    real.setAutoCommit(false);
                    var connection = (Connection) java.lang.reflect.Proxy.newProxyInstance(
                        Connection.class.getClassLoader(), new Class<?>[]{Connection.class}, (proxy, method, args) -> {
                            try {
                                var result = method.invoke(real, args);
                                if (!method.getName().equals("createStatement")) return result;
                                return java.lang.reflect.Proxy.newProxyInstance(java.sql.Statement.class.getClassLoader(),
                                    new Class<?>[]{java.sql.Statement.class}, (statementProxy, operation, arguments) -> {
                                        try {
                                            var value = operation.invoke(result, arguments);
                                            if (operation.getName().equals("execute") && arguments[0].toString().startsWith("LOCK TABLE")) {
                                                locked.countDown();
                                                if (!proceed.await(10, java.util.concurrent.TimeUnit.SECONDS)) throw new IllegalStateException("migration synchronization timed out");
                                            }
                                            return value;
                                        } catch (java.lang.reflect.InvocationTargetException exception) { throw exception.getCause(); }
                                    });
                            } catch (java.lang.reflect.InvocationTargetException exception) { throw exception.getCause(); }
                        });
                    new db.migration.V124__secure_user_passwords().migrate(new org.flywaydb.core.api.migration.Context() {
                        public Connection getConnection() { return connection; }
                        public org.flywaydb.core.api.configuration.Configuration getConfiguration() { return database.flyway("123").getConfiguration(); }
                    });
                    real.commit();
                }
                return true;
            });
            try {
                assertThat(locked.await(10, java.util.concurrent.TimeUnit.SECONDS)).isTrue();
                var writer = pool.submit(() -> {
                    try (var connection = database.connect()) {
                        writerStarted.countDown();
                        assertThatThrownBy(() -> insert(connection, "racing", "{noop}racing-private-value", true))
                            .isInstanceOf(SQLException.class).hasMessageContaining("Invalid credential storage format")
                            .hasMessageNotContaining("racing-private-value");
                    }
                    return true;
                });
                assertThat(writerStarted.await(10, java.util.concurrent.TimeUnit.SECONDS)).isTrue();
                assertThatThrownBy(() -> writer.get(150, java.util.concurrent.TimeUnit.MILLISECONDS))
                    .isInstanceOf(java.util.concurrent.TimeoutException.class);
                proceed.countDown();
                assertThat(migration.get(10, java.util.concurrent.TimeUnit.SECONDS)).isTrue();
                assertThat(writer.get(10, java.util.concurrent.TimeUnit.SECONDS)).isTrue();
                try (var connection = database.connect()) {
                    assertThat(value(connection, "SELECT count(*)::text FROM public.sys_user WHERE username='a196_mig_racing'")).isEqualTo("0");
                }
            } finally { proceed.countDown(); }
        }
    }

    private static String stackTrace(Throwable error) {
        var text = new java.io.StringWriter();
        error.printStackTrace(new java.io.PrintWriter(text));
        return text.toString();
    }

    private static void insert(Connection connection, String suffix, String stored, boolean enabled) throws SQLException {
        try (var statement = connection.prepareStatement("INSERT INTO public.sys_user(username,display_name,password_hash,enabled,id) VALUES (?, 'A196 migration fixture', ?, ?, ?)")) {
            statement.setString(1, "a196_mig_" + suffix);
            statement.setString(2, stored);
            statement.setBoolean(3, enabled);
            statement.setObject(4, suffix.equals("plain") ? new UUID(0, 1) : suffix.equals("noop") ? new UUID(-1, -1) : UUID.randomUUID());
            statement.executeUpdate();
        }
    }

    private static String userHash(Connection connection, String username) throws SQLException {
        try (var statement = connection.prepareStatement("SELECT password_hash FROM public.sys_user WHERE username=?")) {
            statement.setString(1, username);
            try (var rows = statement.executeQuery()) {
                assertThat(rows.next()).isTrue();
                return rows.getString(1);
            }
        }
    }

    private static void execute(Connection connection, String sql) throws SQLException {
        try (var statement = connection.createStatement()) { statement.execute(sql); }
    }

    private static String value(Connection connection, String sql) throws SQLException {
        try (var statement = connection.createStatement(); var rows = statement.executeQuery(sql)) {
            assertThat(rows.next()).isTrue();
            return rows.getString(1);
        }
    }

    private static final class IsolatedDatabase implements AutoCloseable {
        private final String name = "jdy_a196_mig_" + UUID.randomUUID().toString().replace("-", "");
        private final String rootUrl;
        private final String url;
        private final String user = System.getenv("JDY_DB_USERNAME");
        private final String password = System.getenv("JDY_DB_PASSWORD");

        private IsolatedDatabase() throws SQLException {
            rootUrl = System.getenv("JDY_DB_URL");
            if (rootUrl == null || !rootUrl.matches("jdbc:postgresql://127\\.0\\.0\\.1:25432/jdy_a196_[a-z0-9_]+")) {
                throw new IllegalStateException("A196 migration tests require the explicit isolated database at port 25432");
            }
            url = rootUrl.substring(0, rootUrl.lastIndexOf('/') + 1) + name;
            try (var connection = DriverManager.getConnection(rootUrl, user, password)) {
                execute(connection, "CREATE DATABASE " + name);
            }
        }

        private Connection connect() throws SQLException { return DriverManager.getConnection(url, user, password); }

        private Flyway flyway(String target) {
            var config = Flyway.configure().dataSource(url, user, password).locations("classpath:db/migration");
            if (target != null) config.target(target);
            return config.load();
        }

        @Override
        public void close() throws SQLException {
            try (var connection = DriverManager.getConnection(rootUrl, user, password)) {
                execute(connection, "DROP DATABASE " + name + " WITH (FORCE)");
            }
        }
    }
}
