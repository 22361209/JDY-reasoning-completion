package com.jdy.erp.system.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.nio.charset.StandardCharsets;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;

/** All databases and fixtures belong to the explicitly isolated A214 test instance. */
@EnabledIfEnvironmentVariable(named = "JDY_MIGRATION_TEST_ISOLATED", matches = "true")
class AccountSetInventoryActivationMigrationIntegrationTest {
    private static final String OPEN_TENANT = "tenant_a214_a_open";
    private static final String LIVE_TENANT = "tenant_a214_z_live";
    private static final List<String> SCHEMAS = List.of("public", OPEN_TENANT, LIVE_TENANT,
        "bk_a214_inventory", "unregistered_a214_inventory");
    private static final String FIELDS = "ARRAY['inventory_opening_locked','inventory_opening_locked_at',"
        + "'inventory_opening_lock_reason']::text[]";

    @Test
    void v128ProtectsAllFormalHistoryWithoutChangingBusinessRowsOrExistingAccountFields() throws Exception {
        try (var database = new IsolatedDatabase(); var connection = database.connect()) {
            var expected = prepare(database, connection);
            var before = snapshot(connection);
            var history = history(connection);
            assertThat(database.flyway("128").migrate().migrationsExecuted).isEqualTo(1);
            assertThat(snapshot(connection)).isEqualTo(before);
            assertThat(history(connection).subList(0, history.size())).isEqualTo(history);
            for (var account : expected.entrySet()) {
                assertThat(value(connection, "SELECT inventory_opening_locked::text FROM public.sys_account_set WHERE code="
                    + str(account.getKey()))).as(account.getKey()).isEqualTo(account.getValue().toString());
                assertThat(value(connection, "SELECT CASE WHEN inventory_opening_locked THEN "
                    + "inventory_opening_lock_reason='EXISTING_FORMAL_STOCK' AND inventory_opening_locked_at="
                    + "'2026-01-02T03:04:05Z'::timestamptz ELSE inventory_opening_locked_at IS NULL AND "
                    + "inventory_opening_lock_reason IS NULL END FROM public.sys_account_set WHERE code="
                    + str(account.getKey()))).as(account.getKey() + " metadata").isEqualTo("t");
            }
            assertThat(value(connection, "SELECT enabled::text || ':' || initialized::text FROM public.sys_account_set"
                + " WHERE schema_name=" + str(LIVE_TENANT))).isEqualTo("false:false");
            assertThat(value(connection, "SELECT public.jdy_sync_tenant_schema(" + str(OPEN_TENANT) + ",FALSE)::text"))
                .isEqualTo("92");
            assertThat(value(connection, "SELECT public.jdy_sync_tenant_schema(" + str(LIVE_TENANT) + ",FALSE)::text"))
                .isEqualTo("92");
            var activation = value(connection, "SELECT jsonb_agg(to_jsonb(a) ORDER BY id)::text FROM public.sys_account_set a");
            assertThat(database.flyway("128").migrate().migrationsExecuted).isZero();
            assertThat(value(connection, "SELECT jsonb_agg(to_jsonb(a) ORDER BY id)::text FROM public.sys_account_set a"))
                .isEqualTo(activation);
            assertThat(snapshot(connection)).isEqualTo(before);

            register(connection, database.name, "fresh", "tenant_a214_fresh", true);
            assertThat(value(connection, "SELECT public.jdy_sync_tenant_schema('tenant_a214_fresh',TRUE)::text"))
                .isEqualTo("92");
            assertThat(value(connection, "SELECT inventory_opening_locked::text FROM public.sys_account_set"
                + " WHERE code='A214-fresh'")).isEqualTo("false");
            assertStateConstraint(connection);
            System.out.println("A214 V128: formal history protected across public and inactive tenant; TEST/opening/new accounts remain open; business and original registry fields preserved; repeat=0");
        }
    }

    @Test
    void v128RejectsUnknownRegisteredTargetsAndRollsBackAllChanges() throws Exception {
        try (var database = new IsolatedDatabase(); var connection = database.connect()) {
            prepare(database, connection);
            var migration = migrationSql();
            var cases = new LinkedHashMap<String, String>();
            cases.put("missing history", "ALTER TABLE " + LIVE_TENANT + ".inv_stock_txn RENAME TO hidden_history");
            cases.put("unsafe schema", "UPDATE public.sys_account_set SET schema_name='Unsafe_A214' WHERE schema_name="
                + str(LIVE_TENANT));
            cases.put("missing schema", "UPDATE public.sys_account_set SET schema_name='tenant_a214_missing' WHERE schema_name="
                + str(LIVE_TENANT));
            cases.put("history view", "ALTER TABLE " + LIVE_TENANT + ".inv_stock_txn RENAME TO hidden_history; CREATE VIEW "
                + LIVE_TENANT + ".inv_stock_txn AS SELECT * FROM " + LIVE_TENANT + ".hidden_history");
            for (var entry : cases.entrySet()) {
                var before = snapshot(connection);
                var beforeHistory = history(connection);
                connection.setAutoCommit(false);
                try {
                    execute(connection, entry.getValue());
                    var malformed = snapshot(connection);
                    var boundary = connection.setSavepoint();
                    assertThatThrownBy(() -> execute(connection, migration)).as(entry.getKey())
                        .isInstanceOf(SQLException.class).hasMessageContaining("V128 ");
                    connection.rollback(boundary);
                    assertThat(snapshot(connection)).isEqualTo(malformed);
                    assertThat(value(connection, "SELECT count(*)::text FROM pg_attribute WHERE attrelid="
                        + "'public.sys_account_set'::regclass AND attname=ANY(" + FIELDS + ") AND NOT attisdropped"))
                        .isEqualTo("0");
                    assertThat(history(connection)).isEqualTo(beforeHistory);
                } finally {
                    connection.rollback();
                    connection.setAutoCommit(true);
                }
                assertThat(snapshot(connection)).as(entry.getKey() + " fixture rollback").isEqualTo(before);
            }
            System.out.println("A214 V128: malformed registered targets rejected atomically; no fields, data or history partially changed");
        }
    }

    private static Map<String, Boolean> prepare(IsolatedDatabase database, Connection c) throws Exception {
        database.flyway("127").migrate();
        seedReferences(c, "public");
        var expected = new LinkedHashMap<String, Boolean>();
        for (var suffix : List.of("empty", "test", "opening", "legacy", "header", "controlled", "null",
                "unknown", "exact", "reservation", "netzero", "partialopening")) {
            var account = register(c, database.name, suffix, "public", true);
            var formal = !List.of("empty", "test", "opening").contains(suffix);
            expected.put("A214-" + suffix, formal);
            if (suffix.equals("empty")) continue;
            var trace = switch (suffix) {
                case "test" -> "TEST";
                case "legacy" -> "LEGACY";
                case "header" -> "HEADER_ONLY";
                case "controlled" -> "CONTROLLED";
                case "null", "opening" -> null;
                case "unknown" -> "FUTURE_TRACE";
                default -> "EXACT";
            };
            var txn = suffix.contains("opening") ? "OPENING_STOCK" : suffix.equals("reservation") ? "RESERVE" : "OTHER_STOCK_OUT";
            var source = suffix.equals("opening") ? "OPENING_STOCK" : "OTHER_STOCK_OUT";
            insertFact(c, "public", account, trace, txn, source, suffix.equals("reservation") ? 0 : -20);
            if (suffix.equals("netzero")) {
                insertFact(c, "public", account, "HEADER_ONLY", "OTHER_STOCK_OUT_REVERSE", source, 20);
                execute(c, "UPDATE public.inv_stock_txn r SET product_id=a.product_id,warehouse_id=a.warehouse_id "
                    + "FROM public.inv_stock_txn a WHERE r.account_set_id=" + str(account.toString()) + "::uuid "
                    + "AND a.account_set_id=r.account_set_id AND a.txn_type='OTHER_STOCK_OUT' "
                    + "AND r.txn_type='OTHER_STOCK_OUT_REVERSE'");
                assertThat(value(c, "SELECT sum(qty_delta)::text FROM public.inv_stock_txn WHERE account_set_id="
                    + str(account.toString()) + "::uuid")).isEqualTo("0.0000");
            }
        }
        register(c, database.name, "blank", "", true);
        expected.put("A214-blank", false);
        for (var schema : List.of(OPEN_TENANT, LIVE_TENANT)) {
            var open = schema.equals(OPEN_TENANT);
            register(c, database.name, open ? "tenant-open" : "tenant-live", schema, open);
            execute(c, "SELECT public.jdy_sync_tenant_schema(" + str(schema) + ",TRUE)");
            seedReferences(c, schema);
            // Exclusive schemas use a derived inventory scope, not the account UUID.
            insertFact(c, schema, UUID.randomUUID(), open ? "TEST" : "LEGACY", "OTHER_STOCK_OUT", "OTHER_STOCK_OUT", -20);
            expected.put(open ? "A214-tenant-open" : "A214-tenant-live", !open);
        }
        for (var schema : SCHEMAS.subList(3, 5)) {
            execute(c, "CREATE SCHEMA " + schema);
            execute(c, "CREATE TABLE " + schema + ".inv_stock_txn (LIKE public.inv_stock_txn INCLUDING ALL)");
            execute(c, "INSERT INTO " + schema + ".inv_stock_txn SELECT * FROM public.inv_stock_txn");
        }
        return expected;
    }

    private static UUID register(Connection c, String database, String suffix, String schema, boolean enabled) throws SQLException {
        var account = UUID.randomUUID();
        try (var s = c.prepareStatement("""
            INSERT INTO public.sys_account_set(id,code,name,database_name,schema_name,enabled,initialized)
            VALUES (?,?,?,?,?,?,FALSE)
            """)) {
            s.setObject(1, account); s.setString(2, "A214-" + suffix); s.setString(3, "A214 " + suffix);
            s.setString(4, database); s.setString(5, schema); s.setBoolean(6, enabled); s.executeUpdate();
        }
        return account;
    }

    private static void seedReferences(Connection c, String schema) throws SQLException {
        // Flyway's public dictionaries and provisioner's defaults use different
        // codes. Own both references instead of assuming RAW/PCS already exist.
        execute(c, "INSERT INTO " + schema + ".md_product_category(code,name) VALUES ('A214-CATEGORY','A214 migration category')");
        execute(c, "INSERT INTO " + schema + ".md_unit(code,name) VALUES ('A214-UNIT','A214 migration unit')");
    }

    private static void insertFact(Connection c, String schema, UUID scope, String trace, String txn, String source, int qty) throws SQLException {
        var product = UUID.randomUUID();
        var warehouse = UUID.randomUUID();
        execute(c, "INSERT INTO " + schema + ".md_product(id,code,name,unit,product_category_id,unit_id) VALUES (" + str(product.toString())
            + "::uuid," + str("A214-" + product) + ",'migration product','A214-UNIT',"
            + "(SELECT id FROM " + schema + ".md_product_category WHERE code='A214-CATEGORY'),"
            + "(SELECT id FROM " + schema + ".md_unit WHERE code='A214-UNIT'))");
        execute(c, "INSERT INTO " + schema + ".md_warehouse(id,code,name) VALUES (" + str(warehouse.toString())
            + "::uuid," + str("A214-" + warehouse) + ",'migration warehouse')");
        try (var s = c.prepareStatement("INSERT INTO " + schema + """
            .inv_stock_txn(account_set_id,product_id,warehouse_id,source_bill_id,txn_type,source_bill_type,
              qty_delta,trace_quality,occurred_at)
            VALUES (?,?,?,?,?,?,?,?, '2026-01-02T03:04:05Z'::timestamptz)
            """)) {
            s.setObject(1, scope); s.setObject(2, product); s.setObject(3, warehouse); s.setObject(4, UUID.randomUUID());
            s.setString(5, txn); s.setString(6, source); s.setInt(7, qty); s.setString(8, trace); s.executeUpdate();
        }
    }

    private static void assertStateConstraint(Connection c) throws SQLException {
        var invalid = List.of(
            "inventory_opening_locked=TRUE",
            "inventory_opening_locked=TRUE,inventory_opening_locked_at=now()",
            "inventory_opening_locked=TRUE,inventory_opening_lock_reason='MANUAL'",
            "inventory_opening_locked=TRUE,inventory_opening_locked_at=now(),inventory_opening_lock_reason='UNKNOWN'",
            "inventory_opening_locked_at=now()", "inventory_opening_lock_reason='MANUAL'");
        c.setAutoCommit(false);
        try {
            for (var set : invalid) {
                var boundary = c.setSavepoint();
                assertThatThrownBy(() -> execute(c, "UPDATE public.sys_account_set SET " + set + " WHERE code='A214-fresh'"))
                    .isInstanceOf(SQLException.class).hasMessageContaining("ck_sys_account_set_inventory_activation");
                c.rollback(boundary);
            }
            for (var reason : List.of("MANUAL", "FIRST_FORMAL_STOCK", "EXISTING_FORMAL_STOCK")) {
                execute(c, "UPDATE public.sys_account_set SET inventory_opening_locked=TRUE,inventory_opening_locked_at=now(),"
                    + "inventory_opening_lock_reason=" + str(reason) + " WHERE code='A214-fresh'");
            }
        } finally { c.rollback(); c.setAutoCommit(true); }
    }

    private static Map<String, String> snapshot(Connection c) throws SQLException {
        var result = new LinkedHashMap<String, String>();
        for (var schema : SCHEMAS) {
            var tables = new ArrayList<String>();
            try (var s = c.createStatement(); var rows = s.executeQuery("SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace"
                + " WHERE n.nspname=" + str(schema) + " AND c.relkind='r' AND c.relname<>'flyway_schema_history' ORDER BY c.relname")) {
                while (rows.next()) tables.add(rows.getString(1));
            }
            for (var table : tables) {
                var row = schema.equals("public") && table.equals("sys_account_set") ? "to_jsonb(t)-" + FIELDS : "to_jsonb(t)";
                result.put(schema + "." + table, value(c, "SELECT jsonb_build_object('count',count(*),'sha256',encode(public.digest(COALESCE("
                    + "string_agg((" + row + ")::text,E'\\n' ORDER BY (" + row + ")::text),''),'sha256'),'hex'))::text FROM "
                    + schema + "." + table + " t"));
            }
        }
        return result;
    }

    private static List<String> history(Connection c) throws SQLException {
        var result = new ArrayList<String>();
        try (var s = c.createStatement(); var rows = s.executeQuery("SELECT to_jsonb(h)::text FROM public.flyway_schema_history h ORDER BY installed_rank")) {
            while (rows.next()) result.add(rows.getString(1));
        }
        return result;
    }
    private static String migrationSql() throws Exception {
        try (var resource = AccountSetInventoryActivationMigrationIntegrationTest.class.getResourceAsStream("/db/migration/V128__account_set_inventory_activation.sql")) {
            assertThat(resource).isNotNull();
            return new String(resource.readAllBytes(), StandardCharsets.UTF_8);
        }
    }
    private static String str(String value) { return "'" + value.replace("'", "''") + "'"; }
    private static void execute(Connection c, String sql) throws SQLException {
        try (var s = c.createStatement()) { s.execute(sql); }
    }
    private static String value(Connection c, String sql) throws SQLException {
        try (var s = c.createStatement(); var rows = s.executeQuery(sql)) {
            assertThat(rows.next()).isTrue(); return rows.getString(1);
        }
    }

    private static final class IsolatedDatabase implements AutoCloseable {
        private final String name = "jdy_a214_mig_" + UUID.randomUUID().toString().replace("-", "");
        private final String rootUrl = System.getenv("JDY_DB_URL");
        private final String user = System.getenv("JDY_DB_USERNAME");
        private final String password = System.getenv("JDY_DB_PASSWORD");
        private final String url;
        private IsolatedDatabase() throws SQLException {
            if (!"true".equals(System.getenv("JDY_MIGRATION_TEST_ISOLATED")) || rootUrl == null
                || !rootUrl.matches("jdbc:postgresql://127\\.0\\.0\\.1:25432/jdy_a196_a214_[a-f0-9]{16}")
                || user == null || user.isBlank() || password == null || password.isBlank()) {
                throw new IllegalStateException("A214 migration tests require the explicitly owned throwaway PostgreSQL instance");
            }
            url = rootUrl.substring(0, rootUrl.lastIndexOf('/') + 1) + name;
            try (var c = DriverManager.getConnection(rootUrl, user, password)) { execute(c, "CREATE DATABASE " + name); }
        }
        private Connection connect() throws SQLException { return DriverManager.getConnection(url, user, password); }
        private Flyway flyway(String target) {
            return Flyway.configure().dataSource(url, user, password).locations("classpath:db/migration").target(target).load();
        }
        @Override
        public void close() throws SQLException {
            try (var c = DriverManager.getConnection(rootUrl, user, password)) {
                execute(c, "DROP DATABASE " + name + " WITH (FORCE)");
                assertThat(value(c, "SELECT count(*)::text FROM pg_database WHERE datname=" + str(name))).isEqualTo("0");
                System.out.println("A214 owned migration database removed: " + name);
            }
        }
    }
}
