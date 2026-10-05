package com.jdy.erp.system.security;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;

/** Real Flyway upgrades in individually owned databases; no application, Redis or browser is started. */
@EnabledIfEnvironmentVariable(named = "JDY_MIGRATION_TEST_ISOLATED", matches = "true")
class DocumentActionPermissionMigrationIntegrationTest {
    // Independent A220 contract, deliberately not parsed from V131 or the runtime permission policy.
    private static final List<String> GROUPS = List.of(
        "sales.order", "sales.out", "purchase.order", "purchase.in", "purchase.return",
        "production.task", "production.document", "inventory.other_stock_in", "inventory.other_stock_out",
        "inventory.stock_transfer", "inventory.stock_count", "inventory.stock_count_gain", "inventory.stock_count_loss");
    private static final List<String> NEW_ACTIONS = List.of("read", "create", "reverse", "delete");
    private static final Set<String> NEW_CODES = codes(GROUPS, NEW_ACTIONS);
    private static final Set<String> OLD_CODES = codes(GROUPS, List.of("audit"));
    private static final List<String> TENANTS = List.of("tenant_a220_active", "tenant_a220_inactive", "tenant_a220_uninitialized");
    private static final List<String> EXCLUDED_SCHEMAS = List.of("bk_a220_permissions", "unregistered_a220_permissions");

    enum OldCatalog { ENABLED, DISABLED, MISSING }

    @ParameterizedTest(name = "13 groups with old catalog {0}")
    @EnumSource(OldCatalog.class)
    void onlyTheThreeEffectiveLegacyConditionsExpandForAllThirteenGroups(OldCatalog catalog) throws Exception {
        try (var database = new IsolatedDatabase(); var c = database.connect()) {
            database.flyway("130").migrate();
            clearDocumentGrants(c);
            assertThat(count(c, "public.sys_permission_catalog", in("permission_code", OLD_CODES))).isEqualTo(13);
            if (catalog == OldCatalog.MISSING) {
                execute(c, "DELETE FROM public.sys_permission_catalog WHERE " + in("permission_code", OLD_CODES));
            } else {
                execute(c, "UPDATE public.sys_permission_catalog SET enabled=" + (catalog == OldCatalog.ENABLED)
                    + " WHERE " + in("permission_code", OLD_CODES));
            }

            var expected = new LinkedHashMap<String, Set<String>>();
            // Full role enabled/disabled x old grant enabled/disabled/missing matrix for each group.
            for (boolean roleEnabled : List.of(true, false)) {
                for (String grantState : List.of("enabled", "disabled", "missing")) {
                    var code = "A220_" + roleEnabled + "_" + grantState;
                    var id = role(c, code, roleEnabled);
                    if (!grantState.equals("missing")) {
                        for (var group : GROUPS) grant(c, id, group + ".audit", grantState.equals("enabled"));
                    }
                    expected.put(code, roleEnabled && grantState.equals("enabled") && catalog == OldCatalog.ENABLED
                        ? NEW_CODES : Set.of());
                }
            }

            // Built-in names receive no privilege: ADMIN/FINANCE mix effective, revoked and missing groups.
            for (var code : List.of("ADMIN", "FINANCE")) {
                var id = role(c, code, true);
                var expectedCodes = new LinkedHashSet<String>();
                for (int i = 0; i < GROUPS.size(); i++) {
                    if (i % 3 != 2) grant(c, id, GROUPS.get(i) + ".audit", i % 3 == 0);
                    if (i % 3 == 0 && catalog == OldCatalog.ENABLED) expectedCodes.addAll(codes(List.of(GROUPS.get(i)), NEW_ACTIONS));
                }
                expected.put(code, expectedCodes);
            }
            var warehouse = role(c, "WAREHOUSE", false);
            for (var group : GROUPS) grant(c, warehouse, group + ".audit", true);
            expected.put("WAREHOUSE", Set.of());
            role(c, "A220_EMPTY_BEFORE", true);
            expected.put("A220_EMPTY_BEFORE", Set.of());

            var rolesBefore = rows(c, "public.sys_role", "TRUE");
            var legacyBefore = rows(c, "public.sys_permission", "NOT " + in("permission_code", NEW_CODES));
            var catalogBefore = rows(c, "public.sys_permission_catalog", "NOT " + in("permission_code", NEW_CODES));
            var untouched = snapshot(c, false);
            var oldHistory = history(c);
            assertThat(database.flyway("131").migrate().migrationsExecuted).isEqualTo(1);
            assertNewGrants(c, expected);
            assertThat(count(c, "public.sys_permission_catalog", in("permission_code", NEW_CODES) + " AND enabled")).isEqualTo(52);
            assertThat(rows(c, "public.sys_role", "TRUE")).isEqualTo(rolesBefore);
            assertThat(rows(c, "public.sys_permission", "NOT " + in("permission_code", NEW_CODES))).isEqualTo(legacyBefore);
            assertThat(rows(c, "public.sys_permission_catalog", "NOT " + in("permission_code", NEW_CODES))).isEqualTo(catalogBefore);
            assertThat(snapshot(c, false)).as("no unrelated platform or business writes").isEqualTo(untouched);
            assertHistoryAdvancedOnce(c, oldHistory);
            assertThat(count(c, "public.sys_permission", "role_id NOT IN (SELECT id FROM public.sys_role)")).isZero();
            assertStableRepeat(database, c);
        }
    }

    @Test
    void explicitChoicesSurviveAndRevocationOrNewRolesNeverTriggerBackfill() throws Exception {
        try (var database = new IsolatedDatabase(); var c = database.connect()) {
            database.flyway("130").migrate();
            clearDocumentGrants(c);
            var id = role(c, "A220_CHOICES", true);
            for (var group : GROUPS) {
                grant(c, id, group + ".audit", true);
                catalog(c, group + ".read", false);
                catalog(c, group + ".create", true);
                catalog(c, group + ".delete", true);
                grant(c, id, group + ".create", false);
                grant(c, id, group + ".delete", true);
            }
            createTenantAndBackupSentinels(database, c);
            var oldGrants = rows(c, "public.sys_permission", "TRUE");
            var oldCatalog = rows(c, "public.sys_permission_catalog", "TRUE");
            var untouched = snapshot(c, false);
            var oldHistory = history(c);
            assertThat(database.flyway("131").migrate().migrationsExecuted).isEqualTo(1);
            assertThat(rows(c, "public.sys_permission", "NOT " + in("permission_code", codes(GROUPS, List.of("reverse"))))).isEqualTo(oldGrants);
            assertThat(rows(c, "public.sys_permission_catalog", "NOT " + in("permission_code", codes(GROUPS, List.of("reverse"))))).isEqualTo(oldCatalog);
            for (var group : GROUPS) {
                assertGrant(c, id, group + ".read", null);
                assertGrant(c, id, group + ".create", false);
                assertGrant(c, id, group + ".reverse", true);
                assertGrant(c, id, group + ".delete", true);
                assertThat(value(c, "SELECT enabled::text FROM public.sys_permission_catalog WHERE permission_code=" + str(group + ".read")))
                    .as(group + " disabled catalog").isEqualTo("false");
            }
            assertThat(snapshot(c, false)).as("tenant states, shadow permissions, backup, business facts and unrelated platform facts").isEqualTo(untouched);
            assertHistoryAdvancedOnce(c, oldHistory);

            // Both ordinary disabled-row revocation and physical absence survive a real second migrate.
            execute(c, "UPDATE public.sys_permission SET enabled=false WHERE role_id=" + str(id)
                + "::uuid AND " + in("permission_code", codes(GROUPS, List.of("reverse"))));
            execute(c, "DELETE FROM public.sys_permission WHERE role_id=" + str(id)
                + "::uuid AND " + in("permission_code", codes(GROUPS, List.of("delete"))));
            var empty = role(c, "A220_EMPTY_AFTER", true);
            var revokedSnapshot = snapshot(c, true);
            var migratedHistory = history(c);
            assertThat(database.flyway("131").migrate().migrationsExecuted).isZero();
            assertThat(snapshot(c, true)).isEqualTo(revokedSnapshot);
            assertThat(history(c)).isEqualTo(migratedHistory);
            for (var group : GROUPS) {
                assertGrant(c, id, group + ".reverse", false);
                assertGrant(c, id, group + ".delete", null);
                assertGrant(c, id, group + ".create", false);
            }
            assertThat(count(c, "public.sys_permission", "role_id=" + str(empty) + "::uuid")).isZero();
            // JDBC insertion proves migration behavior only; login/role-service behavior has separate HTTP coverage.
        }
    }

    @Test
    void flywayFailureAfterCatalogInsertRollsBackBothPhasesAndHistory() throws Exception {
        try (var database = new IsolatedDatabase(); var c = database.connect()) {
            database.flyway("130").migrate();
            clearDocumentGrants(c);
            var id = role(c, "A220_FAILURE", true);
            for (var group : GROUPS) grant(c, id, group + ".audit", true);
            createTenantAndBackupSentinels(database, c);
            execute(c, "CREATE FUNCTION public.a220_fail_permission_insert() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN "
                + "IF " + in("NEW.permission_code", NEW_CODES) + " THEN "
                + "IF (SELECT count(*) FROM public.sys_permission_catalog WHERE " + in("permission_code", NEW_CODES) + ") = 52 THEN "
                + "RAISE EXCEPTION 'A220 injected failure after all 52 catalogs visible'; "
                + "ELSE RAISE EXCEPTION 'A220 fault before catalog completion'; END IF; END IF; RETURN NEW; END $$");
            execute(c, "CREATE TRIGGER a220_permission_failure BEFORE INSERT ON public.sys_permission "
                + "FOR EACH ROW EXECUTE FUNCTION public.a220_fail_permission_insert()");
            var before = snapshot(c, true);
            var oldHistory = history(c);
            assertThatThrownBy(() -> database.flyway("131").migrate())
                .hasStackTraceContaining("A220 injected failure after all 52 catalogs visible");
            assertThat(snapshot(c, true)).as("actual Flyway transaction restores both catalog and grants, plus unrelated facts").isEqualTo(before);
            assertThat(history(c)).as("no committed or failed V131 history row on PostgreSQL rollback").isEqualTo(oldHistory);
            assertThat(count(c, "public.sys_permission_catalog", in("permission_code", NEW_CODES))).isZero();
            assertThat(count(c, "public.sys_permission", in("permission_code", NEW_CODES))).isZero();
            execute(c, "DROP TRIGGER a220_permission_failure ON public.sys_permission");
            execute(c, "DROP FUNCTION public.a220_fail_permission_insert()");
            assertThat(database.flyway("131").migrate().migrationsExecuted).isEqualTo(1);
            assertNewGrants(c, Map.of("A220_FAILURE", NEW_CODES));
            assertHistoryAdvancedOnce(c, oldHistory);
            assertStableRepeat(database, c);
        }
    }

    @Test
    void freshClasspathMigrationExpandsOnlyTheHistoricalSeedGrantsOnce() throws Exception {
        try (var database = new IsolatedDatabase(); var c = database.connect()) {
            assertThat(database.flyway("131").migrate().migrationsExecuted).isGreaterThan(1);
            assertThat(value(c, "SELECT script FROM public.flyway_schema_history WHERE version='124'"))
                .as("classpath includes the Java password migration").isEqualTo("db.migration.V124__secure_user_passwords");
            assertThat(count(c, "public.sys_permission_catalog", in("permission_code", NEW_CODES) + " AND enabled")).isEqualTo(52);
            // Frozen from V19, V32–37 and V64 seed contracts, not derived from V131's joins.
            var seededGroups = Map.of(
                "ADMIN", Set.copyOf(GROUPS),
                "WAREHOUSE", Set.of("sales.out", "purchase.in", "production.document", "inventory.other_stock_in",
                    "inventory.other_stock_out", "inventory.stock_transfer", "inventory.stock_count", "inventory.stock_count_gain", "inventory.stock_count_loss"),
                "FINANCE", Set.<String>of());
            var expected = new LinkedHashMap<String, Set<String>>();
            for (var entry : seededGroups.entrySet()) {
                assertThat(permissionCodes(c, entry.getKey(), OLD_CODES)).isEqualTo(codes(List.copyOf(entry.getValue()), List.of("audit")));
                expected.put(entry.getKey(), codes(List.copyOf(entry.getValue()), NEW_ACTIONS));
            }
            assertNewGrants(c, expected);
            assertThat(count(c, "public.flyway_schema_history", "version='131' AND success")).isEqualTo(1);
            assertStableRepeat(database, c);
        }
    }

    private static void clearDocumentGrants(Connection c) throws SQLException {
        var all = new LinkedHashSet<>(OLD_CODES);
        all.addAll(NEW_CODES);
        execute(c, "DELETE FROM public.sys_permission WHERE " + in("permission_code", all));
        assertThat(count(c, "public.sys_permission_catalog", in("permission_code", NEW_CODES)))
            .as("V130 has no A220 new codes").isZero();
    }

    private static String role(Connection c, String code, boolean enabled) throws SQLException {
        try (var s = c.prepareStatement("INSERT INTO public.sys_role(code,name,enabled) VALUES (?,?,?) "
            + "ON CONFLICT(code) DO UPDATE SET enabled=EXCLUDED.enabled RETURNING id::text")) {
            s.setString(1, code); s.setString(2, code); s.setBoolean(3, enabled);
            try (var result = s.executeQuery()) { assertThat(result.next()).isTrue(); return result.getString(1); }
        }
    }

    private static void grant(Connection c, String roleId, String code, boolean enabled) throws SQLException {
        try (var s = c.prepareStatement("INSERT INTO public.sys_permission(role_id,permission_code,enabled) VALUES (?::uuid,?,?)")) {
            s.setString(1, roleId); s.setString(2, code); s.setBoolean(3, enabled); s.executeUpdate();
        }
    }

    private static void catalog(Connection c, String code, boolean enabled) throws SQLException {
        try (var s = c.prepareStatement("INSERT INTO public.sys_permission_catalog(permission_code,module_name,permission_name,sort_no,enabled) VALUES (?,'A220 prior choice',?,777,?)")) {
            s.setString(1, code); s.setString(2, "Do not replace " + code); s.setBoolean(3, enabled); s.executeUpdate();
        }
    }

    private static void assertGrant(Connection c, String id, String code, Boolean enabled) throws SQLException {
        var found = values(c, "SELECT enabled::text FROM public.sys_permission WHERE role_id=" + str(id)
            + "::uuid AND permission_code=" + str(code));
        assertThat(found).as(code).isEqualTo(enabled == null ? List.of() : List.of(enabled.toString()));
    }

    private static void assertNewGrants(Connection c, Map<String, Set<String>> expected) throws SQLException {
        for (var entry : expected.entrySet()) {
            assertThat(permissionCodes(c, entry.getKey(), NEW_CODES)).as(entry.getKey()).isEqualTo(entry.getValue());
        }
        assertThat(count(c, "public.sys_permission", in("permission_code", NEW_CODES)))
            .as("no other role or disabled/duplicate new grants").isEqualTo(expected.values().stream().mapToInt(Set::size).sum());
        assertThat(count(c, "public.sys_permission", in("permission_code", NEW_CODES) + " AND NOT enabled")).isZero();
    }

    private static Set<String> permissionCodes(Connection c, String role, Set<String> allowed) throws SQLException {
        return new LinkedHashSet<>(values(c, "SELECT p.permission_code FROM public.sys_permission p JOIN public.sys_role r ON r.id=p.role_id "
            + "WHERE r.code=" + str(role) + " AND p.enabled AND " + in("p.permission_code", allowed) + " ORDER BY p.permission_code"));
    }

    private static void assertHistoryAdvancedOnce(Connection c, List<String> oldHistory) throws SQLException {
        var current = history(c);
        assertThat(current).hasSize(oldHistory.size() + 1);
        assertThat(current.subList(0, oldHistory.size())).isEqualTo(oldHistory);
        assertThat(count(c, "public.flyway_schema_history", "version='131' AND success")).isEqualTo(1);
    }

    private static void assertStableRepeat(IsolatedDatabase database, Connection c) throws SQLException {
        var before = snapshot(c, true);
        var oldHistory = history(c);
        assertThat(database.flyway("131").migrate().migrationsExecuted).isZero();
        assertThat(snapshot(c, true)).isEqualTo(before);
        assertThat(history(c)).isEqualTo(oldHistory);
    }

    private static void createTenantAndBackupSentinels(IsolatedDatabase database, Connection c) throws SQLException {
        for (int i = 0; i < TENANTS.size(); i++) {
            var schema = TENANTS.get(i);
            try (var s = c.prepareStatement("INSERT INTO public.sys_account_set(code,name,database_name,schema_name,enabled,initialized) VALUES (?,?,?,?,?,?)")) {
                s.setString(1, "A220-" + i); s.setString(2, "A220 migration sentinel " + i);
                s.setString(3, database.name); s.setString(4, schema); s.setBoolean(5, i != 1); s.setBoolean(6, i != 2); s.executeUpdate();
            }
            assertThat(value(c, "SELECT public.jdy_sync_tenant_schema(" + str(schema) + ",TRUE)::text")).isEqualTo("92");
            execute(c, "INSERT INTO " + schema + ".md_supplier(code,name) VALUES ('A220-S','A220 sentinel supplier')");
            execute(c, "INSERT INTO " + schema + ".purchase_order(bill_no,supplier_id,bill_date,status,in_status,total_amount,version) "
                + "SELECT 'A220-ORDER',id,DATE '2026-10-01','AUDITED','PART_IN',113.00,7 FROM " + schema + ".md_supplier WHERE code='A220-S'");
            shadowPermissions(c, schema);
        }
        for (var schema : EXCLUDED_SCHEMAS) {
            execute(c, "CREATE SCHEMA " + schema);
            execute(c, "CREATE TABLE " + schema + ".purchase_order AS TABLE " + TENANTS.get(0) + ".purchase_order");
            shadowPermissions(c, schema);
        }
        execute(c, "INSERT INTO public.sys_account_set_backup(account_set_id,account_set_code,account_set_name,backup_name,backup_schema_name,table_count) "
            + "SELECT id,code,name,'A220 permissions backup sentinel','bk_a220_permissions',4 FROM public.sys_account_set WHERE code='A220-0'");
    }

    private static void shadowPermissions(Connection c, String schema) throws SQLException {
        for (var table : List.of("sys_role", "sys_permission", "sys_permission_catalog")) {
            execute(c, "CREATE TABLE " + schema + "." + table + " AS TABLE public." + table);
        }
    }

    /** Row digests keep user/auth data out of assertion output; relation/column/constraint identities are also compared. */
    private static Map<String, String> snapshot(Connection c, boolean includePermissions) throws SQLException {
        var snapshot = new LinkedHashMap<String, String>();
        var schemas = new ArrayList<>(List.of("public"));
        schemas.addAll(TENANTS); schemas.addAll(EXCLUDED_SCHEMAS);
        for (var schema : schemas) {
            for (var table : values(c, "SELECT relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname="
                + str(schema) + " AND c.relkind='r' AND c.relname<>'flyway_schema_history' ORDER BY relname")) {
                if (!includePermissions && schema.equals("public") && Set.of("sys_permission", "sys_permission_catalog").contains(table)) continue;
                var relation = identifier(schema) + "." + identifier(table);
                snapshot.put(schema + "." + table, value(c, "SELECT count(*)::text||':'||encode(public.digest(COALESCE(string_agg(to_jsonb(t)::text,E'\\n' ORDER BY to_jsonb(t)::text),''),'sha256'),'hex') FROM " + relation + " t"));
                snapshot.put(schema + "." + table + ".oid", value(c, "SELECT " + str(relation) + "::regclass::oid::text"));
                snapshot.put(schema + "." + table + ".columns", value(c, "SELECT COALESCE(jsonb_agg(jsonb_build_array(a.attname,a.atttypid,a.atttypmod,a.attnotnull,a.attidentity,a.attgenerated,pg_get_expr(d.adbin,d.adrelid)) ORDER BY a.attnum),'[]'::jsonb)::text "
                    + "FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum WHERE a.attrelid=" + str(relation) + "::regclass AND a.attnum>0 AND NOT a.attisdropped"));
                snapshot.put(schema + "." + table + ".constraints", value(c, "SELECT COALESCE(jsonb_agg(jsonb_build_array(conname,contype,pg_get_constraintdef(oid,true)) ORDER BY conname),'[]'::jsonb)::text FROM pg_constraint WHERE conrelid=" + str(relation) + "::regclass"));
            }
        }
        return snapshot;
    }

    private static List<String> history(Connection c) throws SQLException {
        return values(c, "SELECT to_jsonb(h)::text FROM public.flyway_schema_history h ORDER BY installed_rank");
    }

    private static List<String> rows(Connection c, String table, String where) throws SQLException {
        return values(c, "SELECT to_jsonb(t)::text FROM " + table + " t WHERE " + where + " ORDER BY to_jsonb(t)::text");
    }

    private static int count(Connection c, String table, String where) throws SQLException {
        return Integer.parseInt(value(c, "SELECT count(*)::text FROM " + table + " WHERE " + where));
    }

    private static Set<String> codes(List<String> groups, List<String> actions) {
        var result = new LinkedHashSet<String>();
        for (var group : groups) for (var action : actions) result.add(group + "." + action);
        return result;
    }

    private static String in(String column, Set<String> values) {
        return column + " IN (" + String.join(",", values.stream().map(DocumentActionPermissionMigrationIntegrationTest::str).toList()) + ")";
    }

    private static String str(String value) { return "'" + value.replace("'", "''") + "'"; }
    private static String identifier(String value) { return "\"" + value.replace("\"", "\"\"") + "\""; }
    private static void execute(Connection c, String sql) throws SQLException {
        try (var s = c.createStatement()) { s.execute(sql); }
    }
    private static List<String> values(Connection c, String sql) throws SQLException {
        var result = new ArrayList<String>();
        try (var s = c.createStatement(); var rows = s.executeQuery(sql)) { while (rows.next()) result.add(rows.getString(1)); }
        return result;
    }
    private static String value(Connection c, String sql) throws SQLException {
        var result = values(c, sql);
        assertThat(result).hasSize(1);
        return result.get(0);
    }

    private static final class IsolatedDatabase implements AutoCloseable {
        private final String name = "jdy_a220_mig_" + UUID.randomUUID().toString().replace("-", "");
        private final String rootUrl = System.getenv("JDY_DB_URL");
        private final String user = System.getenv("JDY_DB_USERNAME");
        private final String password = System.getenv("JDY_DB_PASSWORD");
        private final String url;

        private IsolatedDatabase() throws SQLException {
            if (!"true".equals(System.getenv("JDY_MIGRATION_TEST_ISOLATED")) || rootUrl == null
                || !rootUrl.matches("jdbc:postgresql://127\\.0\\.0\\.1:25432/jdy_a196_a220_[a-f0-9]{16}")
                || user == null || user.isBlank() || password == null || password.isBlank()) {
                throw new IllegalStateException("A220 migration tests require the explicitly owned throwaway PostgreSQL instance");
            }
            url = rootUrl.substring(0, rootUrl.lastIndexOf('/') + 1) + name;
            try (var c = DriverManager.getConnection(rootUrl, user, password)) { execute(c, "CREATE DATABASE " + name); }
            System.out.println("A220 owned migration database created: " + name);
        }

        private Connection connect() throws SQLException { return DriverManager.getConnection(url, user, password); }
        private Flyway flyway(String target) {
            return Flyway.configure().dataSource(url, user, password).locations("classpath:db/migration")
                .defaultSchema("public").target(target).load();
        }

        @Override
        public void close() throws SQLException {
            try (var c = DriverManager.getConnection(rootUrl, user, password)) {
                execute(c, "DROP DATABASE " + name + " WITH (FORCE)");
                assertThat(count(c, "pg_database", "datname=" + str(name))).isZero();
                System.out.println("A220 owned migration database removed: " + name);
            }
        }
    }
}
