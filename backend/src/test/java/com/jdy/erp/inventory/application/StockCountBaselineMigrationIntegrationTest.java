package com.jdy.erp.inventory.application;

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

/** Runs only against a root-owned throwaway instance; each case owns a separate database. */
@EnabledIfEnvironmentVariable(named = "JDY_MIGRATION_TEST_ISOLATED", matches = "true")
class StockCountBaselineMigrationIntegrationTest {
    private static final String ACTIVE = "tenant_a215_a_active";
    private static final String INACTIVE = "tenant_a215_z_inactive";
    private static final List<String> LIVE = List.of("public", ACTIVE, INACTIVE);
    private static final List<String> SCHEMAS = List.of("public", ACTIVE, INACTIVE,
        "bk_a215_count", "unregistered_a215_count");

    @Test
    void migrationPreservesOldFactsAndUnknownBasisAcrossPublicExistingAndNewTenants() throws Exception {
        try (var database = new IsolatedDatabase(); var c = database.connect()) {
            prepare(database, c);
            var before = snapshot(c);
            var oldHistory = history(c);
            var oldTopology = topology(c);
            assertThat(database.flyway("129").migrate().migrationsExecuted).isEqualTo(1);
            assertThat(snapshot(c)).isEqualTo(before);
            assertThat(history(c).subList(0, oldHistory.size())).isEqualTo(oldHistory);
            assertThat(topology(c)).isEqualTo(oldTopology);
            for (var schema : LIVE) {
                assertColumn(c, schema);
                assertThat(value(c, "SELECT count(*)::text FROM " + schema + ".stock_count WHERE baseline_registry IS NOT NULL"))
                    .as(schema + " historical basis remains unknown").isEqualTo("0");
                assertThat(value(c, "SELECT system_qty::text||':'||counted_qty::text||':'||diff_qty::text FROM "
                    + schema + ".stock_count_line WHERE line_remark='A215 migration'"))
                    .isEqualTo("100.0000:95.0000:-5.0000");
            }
            for (var schema : SCHEMAS.subList(3, 5)) {
                assertThat(value(c, "SELECT count(*)::text FROM information_schema.columns WHERE table_schema="
                    + str(schema) + " AND table_name='stock_count' AND column_name='baseline_registry'"))
                    .as(schema + " excluded from migration").isEqualTo("0");
            }
            assertThat(value(c, "SELECT enabled::text||':'||initialized::text FROM public.sys_account_set WHERE schema_name="
                + str(INACTIVE))).isEqualTo("false:false");
            for (var schema : LIVE.subList(1, 3)) {
                assertThat(value(c, "SELECT public.jdy_sync_tenant_schema(" + str(schema) + ",FALSE)::text")).isEqualTo("92");
            }
            assertThat(snapshot(c)).isEqualTo(before);
            register(c, database.name, "fresh", "tenant_a215_fresh", true);
            assertThat(value(c, "SELECT public.jdy_sync_tenant_schema('tenant_a215_fresh',TRUE)::text")).isEqualTo("92");
            assertColumn(c, "tenant_a215_fresh");
            assertThat(value(c, "SELECT count(*)::text FROM tenant_a215_fresh.stock_count")).isEqualTo("0");
            var finalSnapshot = snapshot(c);
            assertThat(database.flyway("129").migrate().migrationsExecuted).isZero();
            assertThat(snapshot(c)).isEqualTo(finalSnapshot);
            System.out.println("A215 V129: original rows and topology preserved; live basis NULL; old backup/unregistered schemas untouched; new and existing tenant synchronization=92; repeat=0");
        }
    }

    @Test
    void malformedRegisteredTargetsRejectAtomicallyWithoutInventingMetadata() throws Exception {
        try (var database = new IsolatedDatabase(); var c = database.connect()) {
            prepare(database, c);
            var sql = migrationSql();
            var cases = new LinkedHashMap<String, String>();
            cases.put("missing header", "ALTER TABLE " + INACTIVE + ".stock_count RENAME TO hidden_count");
            cases.put("header view", "ALTER TABLE " + INACTIVE + ".stock_count RENAME TO hidden_count; CREATE VIEW "
                + INACTIVE + ".stock_count AS SELECT * FROM " + INACTIVE + ".hidden_count");
            cases.put("unsafe registered name", "UPDATE public.sys_account_set SET schema_name='Unsafe_A215' WHERE schema_name=" + str(INACTIVE));
            cases.put("missing registered schema", "UPDATE public.sys_account_set SET schema_name='tenant_a215_missing' WHERE schema_name=" + str(INACTIVE));
            cases.put("unknown existing metadata", "ALTER TABLE " + INACTIVE + ".stock_count ADD COLUMN baseline_registry TEXT");
            cases.put("unreviewed extra column", "ALTER TABLE " + INACTIVE + ".stock_count ADD COLUMN future_unknown TEXT");
            cases.put("changed version nullability", "ALTER TABLE " + INACTIVE + ".stock_count ALTER COLUMN version DROP NOT NULL");
            for (var entry : cases.entrySet()) {
                var before = snapshot(c);
                var oldHistory = history(c);
                c.setAutoCommit(false);
                try {
                    execute(c, entry.getValue());
                    var malformed = snapshot(c);
                    var boundary = c.setSavepoint();
                    assertThatThrownBy(() -> execute(c, sql)).as(entry.getKey())
                        .isInstanceOf(SQLException.class).hasMessageContaining("V129 ");
                    c.rollback(boundary);
                    assertThat(snapshot(c)).as(entry.getKey() + " atomic migration rollback").isEqualTo(malformed);
                    assertThat(history(c)).isEqualTo(oldHistory);
                    assertThat(value(c, "SELECT count(*)::text FROM pg_attribute WHERE attrelid='public.stock_count'::regclass"
                        + " AND attname='baseline_registry' AND attnum>0 AND NOT attisdropped")).isEqualTo("0");
                } finally {
                    c.rollback(); c.setAutoCommit(true);
                }
                assertThat(snapshot(c)).as(entry.getKey() + " fixture restored").isEqualTo(before);
            }
            System.out.println("A215 V129: all seven malformed target cases rejected and transactionally restored");
        }
    }

    private static void prepare(IsolatedDatabase database, Connection c) throws SQLException {
        database.flyway("128").migrate();
        register(c, database.name, "public", "public", true);
        for (var schema : LIVE.subList(1, 3)) {
            register(c, database.name, schema.equals(ACTIVE) ? "active" : "inactive", schema, schema.equals(ACTIVE));
            assertThat(value(c, "SELECT public.jdy_sync_tenant_schema(" + str(schema) + ",TRUE)::text")).isEqualTo("92");
        }
        for (var schema : LIVE) {
            execute(c, "INSERT INTO " + schema + ".md_product_category(code,name) VALUES ('A215-CAT','A215 migration category')");
            execute(c, "INSERT INTO " + schema + ".md_unit(code,name) VALUES ('A215-UNIT','A215 migration unit')");
            execute(c, "INSERT INTO " + schema + ".md_product(code,name,unit,product_category_id,unit_id) SELECT 'A215-P','A215 migration product','A215-UNIT',c.id,u.id FROM "
                + schema + ".md_product_category c CROSS JOIN " + schema + ".md_unit u WHERE c.code='A215-CAT' AND u.code='A215-UNIT'");
            execute(c, "INSERT INTO " + schema + ".md_warehouse(code,name) VALUES ('A215-W','A215 migration warehouse')");
            execute(c, "INSERT INTO " + schema + ".stock_count(bill_no,bill_date,remark) VALUES ('A215-PD',DATE '2026-10-05','Historical count remains unchanged')");
            execute(c, "INSERT INTO " + schema + ".stock_count_line(bill_id,line_no,product_id,warehouse_id,system_qty,counted_qty,diff_qty,unit_price,line_remark)"
                + " SELECT b.id,1,p.id,w.id,100,95,-5,1.234567,'A215 migration' FROM " + schema + ".stock_count b CROSS JOIN " + schema
                + ".md_product p CROSS JOIN " + schema + ".md_warehouse w WHERE b.bill_no='A215-PD' AND p.code='A215-P' AND w.code='A215-W'");
        }
        for (var schema : SCHEMAS.subList(3, 5)) {
            execute(c, "CREATE SCHEMA " + schema);
            execute(c, "CREATE TABLE " + schema + ".stock_count AS TABLE public.stock_count");
            execute(c, "CREATE TABLE " + schema + ".stock_count_line AS TABLE public.stock_count_line");
        }
    }

    private static void register(Connection c, String database, String suffix, String schema, boolean enabled) throws SQLException {
        try (var s = c.prepareStatement("INSERT INTO public.sys_account_set(id,code,name,database_name,schema_name,enabled,initialized) VALUES (?,?,?,?,?,?,FALSE)")) {
            s.setObject(1, UUID.randomUUID()); s.setString(2, "A215-" + suffix); s.setString(3, "A215 " + suffix);
            s.setString(4, database); s.setString(5, schema); s.setBoolean(6, enabled); s.executeUpdate();
        }
    }

    private static void assertColumn(Connection c, String schema) throws SQLException {
        assertThat(value(c, "SELECT count(*)::text FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum"
            + " WHERE a.attrelid=" + str(schema + ".stock_count") + "::regclass AND a.attname='baseline_registry' AND a.attnum>0"
            + " AND NOT a.attisdropped AND a.atttypid='jsonb'::regtype AND a.atttypmod=-1 AND NOT a.attnotnull"
            + " AND a.attidentity='' AND a.attgenerated='' AND d.oid IS NULL")).as(schema + " nullable registry").isEqualTo("1");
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
                var row = table.equals("stock_count") ? "to_jsonb(t)-'baseline_registry'" : "to_jsonb(t)";
                result.put(schema + "." + table, value(c, "SELECT jsonb_build_object('count',count(*),'sha256',encode(public.digest(COALESCE("
                    + "string_agg((" + row + ")::text,E'\\n' ORDER BY (" + row + ")::text),''),'sha256'),'hex'))::text FROM " + schema + "." + table + " t"));
                if (table.equals("stock_count")) result.put(schema + ".columnShape", value(c, "SELECT COALESCE(jsonb_agg(jsonb_build_array(attname,atttypid,atttypmod,attnotnull,attidentity,attgenerated,attcollation)"
                    + " ORDER BY attnum),'[]'::jsonb)::text FROM pg_attribute WHERE attrelid=" + str(schema + ".stock_count")
                    + "::regclass AND attnum>0 AND NOT attisdropped AND attname<>'baseline_registry'"));
            }
        }
        return result;
    }

    private static String topology(Connection c) throws SQLException {
        return value(c, "SELECT jsonb_agg(jsonb_build_array(n.nspname,c.relname,k.contype,k.conname,pg_get_constraintdef(k.oid,true))"
            + " ORDER BY n.nspname,c.relname,k.conname)::text FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid"
            + " JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('public'," + str(ACTIVE) + "," + str(INACTIVE) + ")");
    }
    private static List<String> history(Connection c) throws SQLException {
        var result = new ArrayList<String>();
        try (var s = c.createStatement(); var rows = s.executeQuery("SELECT to_jsonb(h)::text FROM public.flyway_schema_history h ORDER BY installed_rank")) {
            while (rows.next()) result.add(rows.getString(1));
        }
        return result;
    }
    private static String migrationSql() throws Exception {
        try (var resource = StockCountBaselineMigrationIntegrationTest.class.getResourceAsStream("/db/migration/V129__stock_count_baseline_registry.sql")) {
            assertThat(resource).isNotNull(); return new String(resource.readAllBytes(), StandardCharsets.UTF_8);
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
        private final String name = "jdy_a215_mig_" + UUID.randomUUID().toString().replace("-", "");
        private final String rootUrl = System.getenv("JDY_DB_URL");
        private final String user = System.getenv("JDY_DB_USERNAME");
        private final String password = System.getenv("JDY_DB_PASSWORD");
        private final String url;
        private IsolatedDatabase() throws SQLException {
            if (!"true".equals(System.getenv("JDY_MIGRATION_TEST_ISOLATED")) || rootUrl == null
                || !rootUrl.matches("jdbc:postgresql://127\\.0\\.0\\.1:25432/jdy_a196_a215_[a-f0-9]{16}")
                || user == null || user.isBlank() || password == null || password.isBlank()) {
                throw new IllegalStateException("A215 migration tests require the explicitly owned throwaway PostgreSQL instance");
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
                System.out.println("A215 owned migration database removed: " + name);
            }
        }
    }
}
