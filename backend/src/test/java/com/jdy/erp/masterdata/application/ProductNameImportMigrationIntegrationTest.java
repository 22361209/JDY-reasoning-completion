package com.jdy.erp.masterdata.application;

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

/** Runs only in throwaway databases on the explicitly owned A213 test instance. */
@EnabledIfEnvironmentVariable(named = "JDY_MIGRATION_TEST_ISOLATED", matches = "true")
class ProductNameImportMigrationIntegrationTest {
    private static final List<String> OLD_TYPES = List.of("product", "productCategory", "unit", "customer",
        "supplier", "warehouse", "employee", "financialAccount");
    private static final List<String> SCHEMAS = List.of("public", "tenant_a213_a_active",
        "tenant_a213_z_inactive", "bk_a213_import", "unregistered_a213_import");

    @Test
    void v127AddsOnlyNinthTypeAndPreservesRowsTopologyAndNewTenantSync() throws Exception {
        try (var database = new IsolatedDatabase(); var connection = database.connect()) {
            prepare(database, connection);
            var beforeRows = rowSnapshot(connection);
            var beforeOtherMetadata = metadata(connection, true);
            var excludedChecks = excludedChecks(connection);
            var beforeHistory = history(connection);

            assertThat(database.flyway("127").migrate().migrationsExecuted).isEqualTo(1);
            assertThat(history(connection).subList(0, beforeHistory.size())).isEqualTo(beforeHistory);
            assertThat(rowSnapshot(connection)).isEqualTo(beforeRows);
            assertThat(metadata(connection, true)).isEqualTo(beforeOtherMetadata);
            assertThat(excludedChecks(connection)).isEqualTo(excludedChecks);
            var definition = typeDefinition(connection, "public");
            assertThat(definition).contains("'productName'::character varying");
            for (var schema : SCHEMAS.subList(0, 3)) {
                assertThat(typeDefinition(connection, schema)).isEqualTo(definition);
                assertThat(value(connection, "SELECT count(*)::text FROM " + id(schema) + ".md_import_batch"))
                    .isEqualTo("8");
                assertAcceptedTypeAndRejectedUnknown(connection, schema);
            }
            assertThat(value(connection, "SELECT enabled::text || ':' || initialized::text FROM public.sys_account_set"
                + " WHERE schema_name='tenant_a213_z_inactive'")).isEqualTo("false:false");

            var normalizedMetadata = metadata(connection, false);
            for (var schema : SCHEMAS.subList(1, 3)) {
                assertThat(value(connection, "SELECT public.jdy_sync_tenant_schema(" + str(schema) + ",FALSE)::text"))
                    .isEqualTo("92");
            }
            assertThat(database.flyway("127").migrate().migrationsExecuted).isZero();
            assertThat(metadata(connection, false)).isEqualTo(normalizedMetadata);
            assertThat(rowSnapshot(connection)).isEqualTo(beforeRows);
            var fresh = registerTenant(connection, database.name, "new", true, false);
            assertThat(value(connection, "SELECT public.jdy_sync_tenant_schema(" + str(fresh) + ",TRUE)::text"))
                .isEqualTo("92");
            assertThat(typeDefinition(connection, fresh)).isEqualTo(definition);
            assertAcceptedTypeAndRejectedUnknown(connection, fresh);
            assertThat(value(connection, "SELECT public.jdy_sync_tenant_schema(" + str(fresh) + ",FALSE)::text"))
                .isEqualTo("92");
            System.out.println("A213 V127: old eight and ninth type accepted, unknown rejected; public/active/inactive/new tenant agree; all rows and unrelated metadata preserved; Flyway repeat=0");
        }
    }

    @Test
    void v127RejectsUnknownLaterTargetsWithoutChangingEarlierSchemas() throws Exception {
        try (var database = new IsolatedDatabase(); var connection = database.connect()) {
            prepare(database, connection);
            var badTable = "tenant_a213_z_inactive.md_import_batch";
            var replace = "ALTER TABLE " + badTable + " DROP CONSTRAINT ck_md_import_batch_type; ALTER TABLE "
                + badTable + " ADD CONSTRAINT ck_md_import_batch_type ";
            var cases = new LinkedHashMap<String, String>();
            cases.put("unknown definition", replace + "CHECK (import_type <> 'UNKNOWN')");
            cases.put("missing CHECK", "ALTER TABLE " + badTable + " DROP CONSTRAINT ck_md_import_batch_type");
            cases.put("unvalidated CHECK", replace + "CHECK (import_type IN (" + oldTypesSql() + ")) NOT VALID");
            cases.put("wrong type width", "ALTER TABLE " + badTable + " ALTER COLUMN import_type TYPE VARCHAR(41)");
            cases.put("nullable type", "ALTER TABLE " + badTable + " ALTER COLUMN import_type DROP NOT NULL");
            cases.put("missing table", "DROP TABLE " + badTable);
            cases.put("unsafe registered schema", "UPDATE public.sys_account_set SET schema_name='Unsafe_A213'"
                + " WHERE schema_name='tenant_a213_z_inactive'");
            var migration = migrationSql();
            for (var entry : cases.entrySet()) {
                var baseline = snapshot(connection);
                connection.setAutoCommit(false);
                try {
                    execute(connection, entry.getValue());
                    var malformed = snapshot(connection);
                    var boundary = connection.setSavepoint();
                    assertThatThrownBy(() -> execute(connection, migration)).as(entry.getKey())
                        .isInstanceOf(SQLException.class).hasMessageContaining("V127 ");
                    connection.rollback(boundary);
                    assertThat(snapshot(connection)).as(entry.getKey()).isEqualTo(malformed);
                } finally {
                    connection.rollback();
                    connection.setAutoCommit(true);
                }
                assertThat(snapshot(connection)).as("fixture rollback: " + entry.getKey()).isEqualTo(baseline);
            }
            System.out.println("A213 V127: seven malformed later-target variants rejected; earlier schemas, full rows and migration history unchanged");
        }
    }

    private static void prepare(IsolatedDatabase database, Connection connection) throws Exception {
        database.flyway("126").migrate();
        registerTenant(connection, database.name, "a_active", true, true);
        registerTenant(connection, database.name, "z_inactive", false, false);
        for (var schema : SCHEMAS.subList(1, 3)) {
            assertThat(value(connection, "SELECT public.jdy_sync_tenant_schema(" + str(schema) + ",TRUE)::text"))
                .isEqualTo("92");
        }
        for (var schema : SCHEMAS.subList(0, 3)) {
            for (var type : OLD_TYPES) insertBatch(connection, schema, type);
        }
        // Exercise the exact old parse/serialize form as well as native V104 IN.
        var inactive = SCHEMAS.get(2);
        var reparsed = typeDefinition(connection, inactive);
        execute(connection, "ALTER TABLE " + id(inactive) + ".md_import_batch DROP CONSTRAINT ck_md_import_batch_type,"
            + " ADD CONSTRAINT ck_md_import_batch_type " + reparsed);
        assertThat(typeDefinition(connection, inactive)).isNotEqualTo(typeDefinition(connection, "public"));
        for (var schema : SCHEMAS.subList(3, 5)) {
            execute(connection, "CREATE SCHEMA " + id(schema));
            execute(connection, "CREATE TABLE " + id(schema) + ".md_import_batch (LIKE public.md_import_batch INCLUDING ALL)");
            execute(connection, "INSERT INTO " + id(schema) + ".md_import_batch SELECT * FROM public.md_import_batch");
        }
    }

    private static String registerTenant(Connection connection, String database, String suffix,
                                         boolean enabled, boolean initialized) throws SQLException {
        var schema = "tenant_a213_" + suffix;
        try (var statement = connection.prepareStatement("""
            INSERT INTO public.sys_account_set (id,code,name,environment,database_name,schema_name,
              attachment_prefix,redis_key_prefix,accounting_period,business_period,enabled,initialized)
            VALUES (?,?,?,'A213 isolated migration',?,?,?,?,'2026-10','2026-10',?,?)
            """)) {
            statement.setObject(1, UUID.randomUUID());
            statement.setString(2, "A213-" + suffix);
            statement.setString(3, "A213 " + suffix);
            statement.setString(4, database);
            statement.setString(5, schema);
            statement.setString(6, "attachments/a213/" + suffix);
            statement.setString(7, "jdy:a213:" + suffix + ":");
            statement.setBoolean(8, enabled);
            statement.setBoolean(9, initialized);
            statement.executeUpdate();
        }
        return schema;
    }

    private static void insertBatch(Connection connection, String schema, String type) throws SQLException {
        try (var statement = connection.prepareStatement("INSERT INTO " + id(schema) + """
            .md_import_batch (account_set_id,account_set_code,created_by,created_by_username,import_type,
              original_file_name,file_sha256,file_size_bytes,status,expires_at)
            VALUES (?, 'A213-MIGRATION', ?, 'a213-owned-test', ?, 'fixture.xlsx', repeat('a',64), 100,
              'INVALID', now()+interval '1 hour')
            """)) {
            statement.setObject(1, UUID.randomUUID());
            statement.setObject(2, UUID.randomUUID());
            statement.setString(3, type);
            statement.executeUpdate();
        }
    }

    private static void assertAcceptedTypeAndRejectedUnknown(Connection connection, String schema) throws SQLException {
        connection.setAutoCommit(false);
        try {
            insertBatch(connection, schema, "productName");
            assertThatThrownBy(() -> insertBatch(connection, schema, "UNKNOWN"))
                .isInstanceOf(SQLException.class).hasMessageContaining("ck_md_import_batch_type");
        } finally {
            connection.rollback();
            connection.setAutoCommit(true);
        }
    }

    private static String typeDefinition(Connection connection, String schema) throws SQLException {
        return value(connection, "SELECT pg_get_constraintdef(oid,TRUE) FROM pg_constraint WHERE conrelid="
            + str(schema + ".md_import_batch") + "::regclass AND conname='ck_md_import_batch_type'");
    }

    private static List<String> excludedChecks(Connection connection) throws SQLException {
        return List.of(typeDefinition(connection, SCHEMAS.get(3)), typeDefinition(connection, SCHEMAS.get(4)));
    }

    private static Map<String, String> rowSnapshot(Connection connection) throws SQLException {
        var result = new LinkedHashMap<String, String>();
        for (var schema : SCHEMAS) {
            var tables = new ArrayList<String>();
            try (var statement = connection.createStatement(); var rows = statement.executeQuery(
                "SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname="
                + str(schema) + " AND c.relkind='r' AND c.relname<>'flyway_schema_history' ORDER BY c.relname")) {
                while (rows.next()) tables.add(rows.getString(1));
            }
            for (var table : tables) result.put(schema + "." + table, value(connection,
                "SELECT jsonb_build_object('count',count(*),'sha256',encode(public.digest(COALESCE("
                + "string_agg(to_jsonb(t)::text,E'\\n' ORDER BY to_jsonb(t)::text),''),'sha256'),'hex'))::text FROM "
                + id(schema) + "." + id(table) + " t"));
        }
        return result;
    }

    private static String metadata(Connection connection, boolean omitTypeCheck) throws SQLException {
        // Preserve relation/index/column OIDs and definitions, every unrelated
        // CHECK, and function bodies. Only the one expected CHECK may change.
        return value(connection, """
            WITH relations AS (
              SELECT c.* FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
              WHERE n.nspname IN ('public','tenant_a213_a_active','tenant_a213_z_inactive',
                'bk_a213_import','unregistered_a213_import') AND c.relname NOT LIKE 'flyway_schema_history%'
                AND c.relkind IN ('r','p','i','S','v','m')
            ) SELECT jsonb_build_object(
              'relations',(SELECT jsonb_agg(jsonb_build_object('oid',r.oid,'name',r.relname,'namespace',r.relnamespace,
                'kind',r.relkind) ORDER BY r.oid) FROM relations r),
              'columns',(SELECT jsonb_agg(to_jsonb(a) ORDER BY a.attrelid,a.attnum) FROM pg_attribute a
                JOIN relations r ON r.oid=a.attrelid WHERE a.attnum>0),
              'constraints',(SELECT jsonb_agg(jsonb_build_object('catalog',to_jsonb(c),
                'definition',pg_get_constraintdef(c.oid,TRUE)) ORDER BY c.oid) FROM pg_constraint c
                JOIN relations r ON r.oid=c.conrelid WHERE
            """ + (omitTypeCheck ? "c.conname <> 'ck_md_import_batch_type'" : "TRUE") + """
              ),
              'functions',(SELECT jsonb_agg(jsonb_build_object('oid',p.oid,'definition',pg_get_functiondef(p.oid))
                ORDER BY p.oid) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
                WHERE n.nspname='public' AND p.prokind='f'))::text
            """);
    }

    private record Snapshot(String metadata, Map<String, String> rows, List<String> history) {}
    private static Snapshot snapshot(Connection connection) throws SQLException {
        return new Snapshot(metadata(connection, false), rowSnapshot(connection), history(connection));
    }
    private static List<String> history(Connection connection) throws SQLException {
        var result = new ArrayList<String>();
        try (var statement = connection.createStatement(); var rows = statement.executeQuery(
            "SELECT to_jsonb(h)::text FROM public.flyway_schema_history h ORDER BY installed_rank")) {
            while (rows.next()) result.add(rows.getString(1));
        }
        return result;
    }
    private static String migrationSql() throws Exception {
        try (var resource = ProductNameImportMigrationIntegrationTest.class.getResourceAsStream(
            "/db/migration/V127__product_name_import_type.sql")) {
            assertThat(resource).isNotNull();
            return new String(resource.readAllBytes(), StandardCharsets.UTF_8);
        }
    }
    private static String oldTypesSql() { return String.join(",", OLD_TYPES.stream().map(ProductNameImportMigrationIntegrationTest::str).toList()); }
    private static String id(String value) {
        assertThat(value).matches("[a-z][a-z0-9_]{0,62}");
        return "\"" + value + "\"";
    }
    private static String str(String value) { return "'" + value.replace("'", "''") + "'"; }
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
        private final String name = "jdy_a213_mig_" + UUID.randomUUID().toString().replace("-", "");
        private final String rootUrl = System.getenv("JDY_DB_URL");
        private final String user = System.getenv("JDY_DB_USERNAME");
        private final String password = System.getenv("JDY_DB_PASSWORD");
        private final String url;
        private IsolatedDatabase() throws SQLException {
            if (!"true".equals(System.getenv("JDY_MIGRATION_TEST_ISOLATED")) || rootUrl == null
                || !rootUrl.matches("jdbc:postgresql://127\\.0\\.0\\.1:25432/jdy_a196_a213_[a-f0-9]{16}")
                || user == null || user.isBlank() || password == null || password.isBlank()) {
                throw new IllegalStateException("A213 migration tests require the explicitly owned throwaway PostgreSQL instance");
            }
            url = rootUrl.substring(0, rootUrl.lastIndexOf('/') + 1) + name;
            try (var connection = DriverManager.getConnection(rootUrl, user, password)) {
                execute(connection, "CREATE DATABASE " + name);
            }
        }
        private Connection connect() throws SQLException { return DriverManager.getConnection(url, user, password); }
        private Flyway flyway(String target) {
            return Flyway.configure().dataSource(url, user, password).locations("classpath:db/migration").target(target).load();
        }
        @Override
        public void close() throws SQLException {
            try (var connection = DriverManager.getConnection(rootUrl, user, password)) {
                execute(connection, "DROP DATABASE " + name + " WITH (FORCE)");
                assertThat(value(connection, "SELECT count(*)::text FROM pg_database WHERE datname=" + str(name))).isEqualTo("0");
                System.out.println("A213 owned migration database removed: " + name);
            }
        }
    }
}
