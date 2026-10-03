package com.jdy.erp.system.tenant;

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

/** Real PostgreSQL/Flyway checks in databases owned exclusively by this test. */
@EnabledIfEnvironmentVariable(named = "JDY_MIGRATION_TEST_ISOLATED", matches = "true")
class MaterialReturnStatusConstraintMigrationIntegrationTest {
    private static final String MIGRATION_RESOURCE = "/db/migration/V126__normalize_material_return_status_constraint.sql";

    @Test
    void v125UpgradeExposesExactConstraintMismatch() throws Exception {
        try (var database = new IsolatedDatabase()) {
            database.flyway("124").migrate();
            try (var connection = database.connect()) {
                var historyBefore = history(connection);
                var active = registerTenant(connection, database.name, "a_active", true, true);
                var inactive = registerTenant(connection, database.name, "b_inactive", false, false);
                for (var schema : List.of(active, inactive)) {
                    assertThat(value(connection, "SELECT public.jdy_sync_tenant_schema(" + literal(schema) + ", TRUE)::text"))
                        .isEqualTo("90");
                }
                assertThat(database.flyway("125").migrate().migrationsExecuted).isEqualTo(1);
                assertThat(history(connection).subList(0, historyBefore.size())).isEqualTo(historyBefore);

                for (var schema : List.of(active, inactive)) {
                    var differences = constraintDifferences(connection, schema);
                    assertThat(differences).hasSize(1);
                    var difference = differences.getFirst();
                    assertThat(difference.tableName()).isEqualTo("production_material_return");
                    assertThat(difference.type()).isEqualTo("c");
                    assertThat(difference.name()).isEqualTo("ck_material_return_status");
                    assertThat(difference.targetDefinition()).isNotNull().isNotEqualTo(difference.publicDefinition());
                    assertThat(value(connection, "SELECT convalidated::text FROM pg_constraint WHERE conrelid="
                        + literal(schema + ".production_material_return") + "::regclass AND conname='ck_material_return_status'"))
                        .isEqualTo("true");
                    var beforeRejectedSync = constraintSnapshot(connection, schema);
                    // Autocommit makes the rejected sync one atomic statement;
                    // no failed transaction can poison later observations.
                    assertThat(connection.getAutoCommit()).isTrue();
                    assertThatThrownBy(() -> execute(connection,
                        "SELECT public.jdy_sync_tenant_schema(" + literal(schema) + ", FALSE)"))
                        .isInstanceOf(SQLException.class)
                        .hasMessageContaining("tenant constraint name collision")
                        .hasMessageContaining("ck_material_return_status");
                    assertThat(constraintSnapshot(connection, schema)).isEqualTo(beforeRejectedSync);
                    System.out.println("A209-R2 V125 exact mismatch: database=" + database.name
                        + " schema=" + schema + " " + difference);
                }
            }
        }
    }

    @Test
    void v126NormalizesOnlyKnownTenantFormsAndPreservesEveryBusinessRow() throws Exception {
        try (var database = new IsolatedDatabase(); var connection = database.connect()) {
            var fixture = prepareV125Fixture(database, connection);
            var historyBefore = history(connection);
            var dataBefore = dataSnapshot(connection, fixture.schemas());
            var publicBefore = metadataSnapshot(connection, List.of("public"));
            var excludedBefore = metadataSnapshot(connection, List.of(fixture.backup(), fixture.unregistered()));
            var normalBefore = constraintSnapshot(connection, fixture.normal());
            var activeOtherConstraints = constraintSnapshot(connection, fixture.active(), true);
            var inactiveOtherConstraints = constraintSnapshot(connection, fixture.inactive(), true);
            var activeStatusBefore = statusConstraint(connection, fixture.active());
            var inactiveStatusBefore = statusConstraint(connection, fixture.inactive());
            var tableShapesBefore = tableShapeSnapshot(connection, fixture.schemas());

            assertThat(database.flyway("126").migrate().migrationsExecuted).isEqualTo(1);
            assertThat(history(connection).subList(0, historyBefore.size())).isEqualTo(historyBefore);
            assertThat(dataSnapshot(connection, fixture.schemas())).isEqualTo(dataBefore);
            assertThat(metadataSnapshot(connection, List.of("public"))).isEqualTo(publicBefore);
            assertThat(metadataSnapshot(connection, List.of(fixture.backup(), fixture.unregistered()))).isEqualTo(excludedBefore);
            assertThat(tableShapeSnapshot(connection, fixture.schemas())).isEqualTo(tableShapesBefore);
            assertThat(constraintSnapshot(connection, fixture.normal())).isEqualTo(normalBefore);
            assertThat(constraintSnapshot(connection, fixture.active(), true)).isEqualTo(activeOtherConstraints);
            assertThat(constraintSnapshot(connection, fixture.inactive(), true)).isEqualTo(inactiveOtherConstraints);
            assertThat(statusConstraint(connection, fixture.active())).isNotEqualTo(activeStatusBefore);
            assertThat(statusConstraint(connection, fixture.inactive())).isNotEqualTo(inactiveStatusBefore);
            assertThat(value(connection, "SELECT enabled::text || ':' || initialized::text FROM public.sys_account_set WHERE schema_name="
                + literal(fixture.inactive()))).isEqualTo("false:false");

            for (var schema : fixture.tenants()) {
                assertLatestTopology(connection, schema);
                assertThat(value(connection, "SELECT string_agg(status,',' ORDER BY status) FROM "
                    + identifier(schema) + ".production_material_return"))
                    .isEqualTo("AUDITED,DRAFT,VOID");
                assertThatThrownBy(() -> execute(connection, "UPDATE " + identifier(schema)
                    + ".production_material_return SET status='UNKNOWN' WHERE status='DRAFT'"))
                    .isInstanceOf(SQLException.class).hasMessageContaining("ck_material_return_status");
            }
            assertThat(dataSnapshot(connection, fixture.schemas())).isEqualTo(dataBefore);
            var normalizedMetadata = metadataSnapshot(connection, fixture.schemas());
            var normalizedHistory = history(connection);
            assertThat(database.flyway("126").migrate().migrationsExecuted).isZero();
            for (var schema : fixture.tenants()) {
                for (int repeat = 0; repeat < 2; repeat++) {
                    assertThat(value(connection, "SELECT public.jdy_sync_tenant_schema(" + literal(schema) + ",FALSE)::text"))
                        .isEqualTo("92");
                }
                assertLatestTopology(connection, schema);
            }
            assertThat(metadataSnapshot(connection, fixture.schemas())).isEqualTo(normalizedMetadata);
            assertThat(dataSnapshot(connection, fixture.schemas())).isEqualTo(dataBefore);
            assertThat(history(connection)).isEqualTo(normalizedHistory);
            System.out.println("A209-R2 V126 normalized active/inactive tenants; canonical/public/backup/unregistered unchanged; all rows unchanged; repeat Flyway=0 and tenant sync=92 twice");
        }
    }

    @Test
    void v126RejectsUnknownLaterTargetsAndRollsBackAllEarlierObjects() throws Exception {
        try (var database = new IsolatedDatabase(); var connection = database.connect()) {
            var fixture = prepareV125Fixture(database, connection);
            var migration = migrationSql();
            var beforeDuplicateRegistration = fullSnapshot(connection, fixture.schemas());
            // V98 already forbids duplicate normalized registrations. Prove that
            // boundary without weakening the index to reach V126's extra guard.
            assertThatThrownBy(() -> execute(connection, """
                INSERT INTO public.sys_account_set (
                    id, code, name, environment, database_name, schema_name,
                    attachment_prefix, redis_key_prefix, accounting_period, business_period,
                    enabled, initialized
                ) SELECT gen_random_uuid(),
                """ + literal("A209R2-duplicate-" + UUID.randomUUID()) + """
                    ,name,environment,database_name,' ' || schema_name || ' ',
                    attachment_prefix,redis_key_prefix,accounting_period,business_period,
                    enabled,initialized FROM public.sys_account_set WHERE schema_name=
                """ + literal(fixture.inactive())))
                .isInstanceOfSatisfying(SQLException.class, failure -> {
                    assertThat(failure.getSQLState()).isEqualTo("23505");
                    assertThat(failure.getMessage()).contains("uq_sys_account_set_tenant_schema_name");
                });
            assertThat(fullSnapshot(connection, fixture.schemas())).isEqualTo(beforeDuplicateRegistration);
            System.out.println("A209-R2 duplicate BTRIM registration blocked by existing V98 unique index; V126 duplicate branch not applicable without weakening that guard");
            var badTable = identifier(fixture.inactive()) + ".production_material_return";
            var replaceCheck = "ALTER TABLE " + badTable + " DROP CONSTRAINT ck_material_return_status; ALTER TABLE "
                + badTable + " ADD CONSTRAINT ck_material_return_status ";
            var malformed = new LinkedHashMap<String, String>();
            malformed.put("unknown state set", replaceCheck + "CHECK (status IN ('DRAFT','AUDITED','VOID','UNKNOWN'))");
            malformed.put("missing CHECK", "ALTER TABLE " + badTable + " DROP CONSTRAINT ck_material_return_status");
            malformed.put("unvalidated CHECK", replaceCheck + "CHECK (status IN ('DRAFT','AUDITED','VOID')) NOT VALID");
            malformed.put("wrong status type", "ALTER TABLE " + badTable + " ALTER COLUMN status TYPE VARCHAR(41)");
            malformed.put("nullable status", "ALTER TABLE " + badTable + " ALTER COLUMN status DROP NOT NULL");
            malformed.put("wrong constraint type", replaceCheck + "UNIQUE (status)");
            malformed.put("missing status column", "ALTER TABLE " + badTable + " DROP COLUMN status CASCADE");
            malformed.put("missing return table", "DROP TABLE " + badTable + " CASCADE");
            malformed.put("unsafe schema registration", "UPDATE public.sys_account_set SET schema_name='Unsafe_A209R2' WHERE schema_name="
                + literal(fixture.inactive()));
            malformed.put("missing schema registration target", "UPDATE public.sys_account_set SET schema_name='tenant_a209r2_missing' WHERE schema_name="
                + literal(fixture.inactive()));

            for (var entry : malformed.entrySet()) {
                var baseline = fullSnapshot(connection, fixture.schemas());
                connection.setAutoCommit(false);
                try {
                    execute(connection, entry.getValue());
                    // Freeze AFTER injecting the malformed fixture. Rolling back
                    // the migration savepoint must preserve that exact state.
                    var beforeMigration = fullSnapshot(connection, fixture.schemas());
                    var migrationBoundary = connection.setSavepoint("before_v126");
                    assertThatThrownBy(() -> execute(connection, migration)).as(entry.getKey())
                        .isInstanceOf(SQLException.class).hasMessageContaining("V126 ");
                    connection.rollback(migrationBoundary);
                    assertThat(fullSnapshot(connection, fixture.schemas())).as(entry.getKey())
                        .isEqualTo(beforeMigration);
                    assertThat(constraintDifferences(connection, fixture.active())).hasSize(1);
                    System.out.println("A209-R2 V126 rejected " + entry.getKey()
                        + "; earlier reparsable tenant DDL OIDs, all definitions and row digests unchanged");
                } finally {
                    connection.rollback();
                    connection.setAutoCommit(true);
                }
                assertThat(fullSnapshot(connection, fixture.schemas())).as("fixture rollback: " + entry.getKey())
                    .isEqualTo(baseline);
            }
        }
    }

    private record MigrationFixture(String active, String inactive, String normal, String backup, String unregistered) {
        private List<String> tenants() { return List.of(active, inactive, normal); }
        private List<String> schemas() { return List.of("public", active, inactive, normal, backup, unregistered); }
    }

    private static MigrationFixture prepareV125Fixture(IsolatedDatabase database, Connection connection) throws Exception {
        database.flyway("124").migrate();
        var active = registerTenant(connection, database.name, "a_reparsed", true, true);
        var inactive = registerTenant(connection, database.name, "b_reparsed_inactive", false, false);
        for (var schema : List.of(active, inactive)) {
            assertThat(value(connection, "SELECT public.jdy_sync_tenant_schema(" + literal(schema) + ",TRUE)::text"))
                .isEqualTo("90");
        }
        assertThat(database.flyway("125").migrate().migrationsExecuted).isEqualTo(1);
        for (var schema : List.of(active, inactive)) {
            var differences = constraintDifferences(connection, schema);
            assertThat(differences).hasSize(1);
            assertThat(differences.getFirst().name()).isEqualTo("ck_material_return_status");
        }
        var normal = registerTenant(connection, database.name, "c_normal", true, false);
        assertThat(value(connection, "SELECT public.jdy_sync_tenant_schema(" + literal(normal) + ",TRUE)::text"))
            .isEqualTo("92");
        assertThat(constraintDifferences(connection, normal)).isEmpty();
        for (var schema : List.of(active, inactive, normal)) seedBusinessRows(connection, schema);

        var backup = "bk_a209r2_v125";
        execute(connection, "CREATE SCHEMA " + identifier(backup));
        var backupTables = tableNames(connection, active);
        long backupRowCount = 0;
        for (var table : backupTables) {
            execute(connection, "CREATE TABLE " + identifier(backup) + "." + identifier(table)
                + " AS TABLE " + identifier(active) + "." + identifier(table));
            backupRowCount += Long.parseLong(value(connection,
                "SELECT count(*)::text FROM " + identifier(backup) + "." + identifier(table)));
        }
        execute(connection, """
            INSERT INTO public.sys_account_set_backup (
                account_set_id, account_set_code, account_set_name, backup_name,
                backup_schema_name, table_count, row_count
            ) SELECT id,code,name,'A209-R2-V125',
            """ + literal(backup) + "," + backupTables.size() + "," + backupRowCount
            + " FROM public.sys_account_set WHERE schema_name=" + literal(active));
        var unregistered = "a209r2_unregistered";
        execute(connection, "CREATE SCHEMA " + identifier(unregistered));
        execute(connection, "CREATE TABLE " + identifier(unregistered)
            + ".production_material_return (status VARCHAR(40) NOT NULL, CONSTRAINT ck_material_return_status CHECK (status='UNREGISTERED'))");
        execute(connection, "INSERT INTO " + identifier(unregistered) + ".production_material_return VALUES ('UNREGISTERED')");
        return new MigrationFixture(active, inactive, normal, backup, unregistered);
    }

    private static void seedBusinessRows(Connection connection, String schema) throws SQLException {
        var prefix = identifier(schema) + ".";
        var unit = UUID.randomUUID();
        var category = UUID.randomUUID();
        var product = UUID.randomUUID();
        var warehouse = UUID.randomUUID();
        var bom = UUID.randomUUID();
        var task = UUID.randomUUID();
        var issue = UUID.randomUUID();
        var issueLine = UUID.randomUUID();
        execute(connection, "INSERT INTO " + prefix + "md_unit(id,code,name,decimal_places,audit_status) VALUES ("
            + literal(unit.toString()) + ",'R2-PCS','R2件',0,'AUDITED')");
        execute(connection, "INSERT INTO " + prefix + "md_product_category(id,code,name,audit_status) VALUES ("
            + literal(category.toString()) + ",'R2-CAT','R2原料','AUDITED')");
        execute(connection, "INSERT INTO " + prefix + "md_product(id,code,name,unit,unit_id,product_category_id,audit_status) VALUES ("
            + literal(product.toString()) + ",'R2-MAT','R2非空迁移事实','R2件'," + literal(unit.toString()) + ","
            + literal(category.toString()) + ",'AUDITED')");
        execute(connection, "INSERT INTO " + prefix + "md_warehouse(id,code,name,warehouse_type,audit_status) VALUES ("
            + literal(warehouse.toString()) + ",'R2-WH','R2原仓','GENERAL','AUDITED')");
        execute(connection, "INSERT INTO " + prefix + "prod_bom(id,code,product_id,qty,audit_status) VALUES ("
            + literal(bom.toString()) + ",'R2-BOM'," + literal(product.toString()) + ",1,'AUDITED')");
        execute(connection, "INSERT INTO " + prefix + "production_task(id,bill_no,bom_id,product_id,warehouse_id,qty,status) VALUES ("
            + literal(task.toString()) + ",'R2-TASK'," + literal(bom.toString()) + "," + literal(product.toString()) + ","
            + literal(warehouse.toString()) + ",10,'AUDITED')");
        execute(connection, "INSERT INTO " + prefix + "production_material_issue(id,bill_no,task_id,status) VALUES ("
            + literal(issue.toString()) + ",'R2-ISSUE'," + literal(task.toString()) + ",'AUDITED')");
        execute(connection, "INSERT INTO " + prefix + "production_material_issue_line(id,issue_id,line_no,product_id,warehouse_id,qty) VALUES ("
            + literal(issueLine.toString()) + "," + literal(issue.toString()) + ",1," + literal(product.toString()) + ","
            + literal(warehouse.toString()) + ",10)");
        for (var status : List.of("DRAFT", "AUDITED", "VOID")) {
            var returned = UUID.randomUUID();
            execute(connection, "INSERT INTO " + prefix + "production_material_return(id,bill_no,bill_date,source_issue_id,status,remark) VALUES ("
                + literal(returned.toString()) + "," + literal("R2-RETURN-" + status) + ",CURRENT_DATE,"
                + literal(issue.toString()) + "," + literal(status) + ",'R2保留原行')");
            execute(connection, "INSERT INTO " + prefix + "production_material_return_line(return_id,line_no,source_issue_line_id,source_line_no,"
                + "product_id,warehouse_id,product_code_snapshot,product_name_snapshot,product_unit_snapshot,warehouse_code_snapshot,issue_qty_snapshot,qty) VALUES ("
                + literal(returned.toString()) + ",1," + literal(issueLine.toString()) + ",1," + literal(product.toString()) + ","
                + literal(warehouse.toString()) + ",'R2-MAT','R2非空迁移事实','R2件','R2-WH',10,1)");
        }
    }

    private static String migrationSql() throws Exception {
        try (var input = MaterialReturnStatusConstraintMigrationIntegrationTest.class.getResourceAsStream(MIGRATION_RESOURCE)) {
            assertThat(input).as("versioned V126 migration classpath resource").isNotNull();
            return new String(input.readAllBytes(), StandardCharsets.UTF_8);
        }
    }

    private static String registerTenant(Connection connection, String database, String suffix,
                                         boolean enabled, boolean initialized) throws SQLException {
        var schema = "tenant_a209r2_" + suffix;
        var code = "A209R2-" + suffix.toUpperCase(java.util.Locale.ROOT);
        try (var statement = connection.prepareStatement("""
            INSERT INTO public.sys_account_set (
                id, code, name, environment, database_name, schema_name,
                attachment_prefix, redis_key_prefix, accounting_period, business_period,
                enabled, initialized
            ) VALUES (?, ?, ?, 'A209-R2 isolated migration', ?, ?, ?, ?, '2026-10', '2026-10', ?, ?)
            """)) {
            statement.setObject(1, UUID.randomUUID());
            statement.setString(2, code);
            statement.setString(3, code + " migration fixture");
            statement.setString(4, database);
            statement.setString(5, schema);
            statement.setString(6, "account-sets/" + code);
            statement.setString(7, code);
            statement.setBoolean(8, enabled);
            statement.setBoolean(9, initialized);
            statement.executeUpdate();
        }
        return schema;
    }

    private record ConstraintDifference(String tableName, String type, String name,
                                        String publicDefinition, String targetDefinition) {}

    private static List<ConstraintDifference> constraintDifferences(Connection connection, String schema)
        throws SQLException {
        var result = new ArrayList<ConstraintDifference>();
        try (var statement = connection.prepareStatement("""
            SELECT source_table.relname, source.contype::text, source.conname,
                   pg_get_constraintdef(source.oid, TRUE),
                   (SELECT pg_get_constraintdef(named.oid, TRUE)
                    FROM pg_constraint named JOIN pg_class target_table ON target_table.oid=named.conrelid
                    JOIN pg_namespace target_namespace ON target_namespace.oid=target_table.relnamespace
                    WHERE target_namespace.nspname=? AND target_table.relname=source_table.relname
                      AND named.conname=source.conname)
            FROM pg_constraint source JOIN pg_class source_table ON source_table.oid=source.conrelid
            JOIN pg_namespace source_namespace ON source_namespace.oid=source_table.relnamespace
            JOIN public.sys_tenant_managed_table managed ON managed.table_name=source_table.relname
            WHERE source_namespace.nspname='public' AND source.contype IN ('p','u','c')
              AND NOT EXISTS (
                SELECT 1 FROM pg_constraint target JOIN pg_class target_table ON target_table.oid=target.conrelid
                JOIN pg_namespace target_namespace ON target_namespace.oid=target_table.relnamespace
                WHERE target_namespace.nspname=? AND target_table.relname=source_table.relname
                  AND target.contype=source.contype
                  AND pg_get_constraintdef(target.oid,TRUE)=pg_get_constraintdef(source.oid,TRUE)
              )
            ORDER BY source_table.relname,source.contype,source.conname
            """)) {
            statement.setString(1, schema);
            statement.setString(2, schema);
            try (var rows = statement.executeQuery()) {
                while (rows.next()) result.add(new ConstraintDifference(rows.getString(1), rows.getString(2),
                    rows.getString(3), rows.getString(4), rows.getString(5)));
            }
        }
        return result;
    }

    private static String constraintSnapshot(Connection connection, String schema) throws SQLException {
        return constraintSnapshot(connection, schema, false);
    }

    private static String constraintSnapshot(Connection connection, String schema, boolean excludeReturnStatus) throws SQLException {
        return value(connection, """
            SELECT COALESCE(jsonb_agg(jsonb_build_object(
              'oid',c.oid::text,'table',t.relname,'name',c.conname,'type',c.contype,
              'definition',pg_get_constraintdef(c.oid,TRUE),'validated',c.convalidated,
              'columns',c.conkey,'local',c.conislocal,'inherited',c.coninhcount,
              'parent',c.conparentid::text,'noInherit',c.connoinherit
            ) ORDER BY t.relname,c.conname),'[]'::jsonb)::text
            FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid
            JOIN pg_namespace n ON n.oid=t.relnamespace WHERE n.nspname=
            """ + literal(schema) + (excludeReturnStatus
                ? " AND NOT (t.relname='production_material_return' AND c.conname='ck_material_return_status')" : ""));
    }

    private static String statusConstraint(Connection connection, String schema) throws SQLException {
        return value(connection, "SELECT jsonb_build_object('oid',oid::text,'definition',pg_get_constraintdef(oid,TRUE))::text"
            + " FROM pg_constraint WHERE conrelid=" + literal(schema + ".production_material_return")
            + "::regclass AND conname='ck_material_return_status'");
    }

    private static List<String> tableNames(Connection connection, String schema) throws SQLException {
        var result = new ArrayList<String>();
        try (var statement = connection.prepareStatement("""
            SELECT relation.relname FROM pg_class relation JOIN pg_namespace namespace ON namespace.oid=relation.relnamespace
            WHERE namespace.nspname=? AND relation.relkind IN ('r','p') AND relation.relname<>'flyway_schema_history'
            ORDER BY relation.relname
            """)) {
            statement.setString(1, schema);
            try (var rows = statement.executeQuery()) { while (rows.next()) result.add(rows.getString(1)); }
        }
        return result;
    }

    private static Map<String, String> dataSnapshot(Connection connection, List<String> schemas) throws SQLException {
        var result = new LinkedHashMap<String, String>();
        for (var schema : schemas) {
            for (var table : tableNames(connection, schema)) {
                // Hash each complete row in stable order, including timestamps,
                // identifiers and nullable fields. Never expose credential rows.
                var summary = value(connection, "SELECT jsonb_build_object('count',count(*),'sha256',"
                    + "encode(public.digest(COALESCE(string_agg(to_jsonb(row_value)::text,E'\\n' ORDER BY to_jsonb(row_value)::text),''),'sha256'),'hex'))::text"
                    + " FROM " + identifier(schema) + "." + identifier(table) + " row_value");
                result.put(schema + "." + table, summary);
            }
        }
        return result;
    }

    private static Map<String, String> tableShapeSnapshot(Connection connection, List<String> schemas) throws SQLException {
        var result = new LinkedHashMap<String, String>();
        for (var schema : schemas) {
            var shape = value(connection, """
                WITH relations AS (
                  SELECT c.oid,c.relname,c.relkind FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
                  WHERE n.nspname=
                """ + literal(schema) + """
                    AND c.relkind IN ('r','p','S','v','m')
                ) SELECT jsonb_build_object(
                  'relations',(SELECT COALESCE(jsonb_agg(jsonb_build_object('oid',oid::text,'name',relname,'kind',relkind)
                    ORDER BY relname),'[]'::jsonb) FROM relations),
                  'columns',(SELECT COALESCE(jsonb_agg(jsonb_build_object(
                    'table',r.relname,'attnum',a.attnum,'name',a.attname,'type',format_type(a.atttypid,a.atttypmod),
                    'notNull',a.attnotnull,'identity',a.attidentity,'generated',a.attgenerated,'dropped',a.attisdropped,
                    'collation',a.attcollation::text,'default',pg_get_expr(d.adbin,d.adrelid)) ORDER BY r.relname,a.attnum),'[]'::jsonb)
                    FROM relations r JOIN pg_attribute a ON a.attrelid=r.oid AND a.attnum>0
                    LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum),
                  'indexes',(SELECT COALESCE(jsonb_agg(jsonb_build_object('oid',i.indexrelid::text,
                    'table',r.relname,'definition',pg_get_indexdef(i.indexrelid)) ORDER BY r.relname,i.indexrelid),'[]'::jsonb)
                    FROM relations r JOIN pg_index i ON i.indrelid=r.oid)
                )::text
                """);
            result.put(schema, shape);
        }
        return result;
    }

    private static Map<String, String> metadataSnapshot(Connection connection, List<String> schemas) throws SQLException {
        var result = new LinkedHashMap<>(tableShapeSnapshot(connection, schemas));
        for (var schema : schemas) result.put(schema + ".constraints", constraintSnapshot(connection, schema));
        return result;
    }

    private record DatabaseSnapshot(Map<String, String> metadata, Map<String, String> rows, List<String> history) {}

    private static DatabaseSnapshot fullSnapshot(Connection connection, List<String> schemas) throws SQLException {
        return new DatabaseSnapshot(metadataSnapshot(connection, schemas), dataSnapshot(connection, schemas), history(connection));
    }

    private static void assertLatestTopology(Connection connection, String schema) throws SQLException {
        assertThat(value(connection, """
            SELECT (SELECT count(*) FROM public.sys_tenant_managed_table m
                    WHERE to_regclass(format('%I.%I',
            """ + literal(schema) + """
                    ,m.table_name)) IS NOT NULL)::text || '/' ||
                   count(*) FILTER (WHERE c.contype='p')::text || '/' ||
                   count(*) FILTER (WHERE c.contype='u')::text || '/' ||
                   count(*) FILTER (WHERE c.contype='f')::text || '/' ||
                   count(*) FILTER (WHERE c.contype='c')::text || '/' ||
                   count(*) FILTER (WHERE NOT c.convalidated)::text
            FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid
            JOIN pg_namespace n ON n.oid=t.relnamespace
            JOIN public.sys_tenant_managed_table m ON m.table_name=t.relname WHERE n.nspname=
            """ + literal(schema))).isEqualTo("92/92/90/203/130/0");
        assertThat(constraintDifferences(connection, schema)).isEmpty();
    }

    private static String identifier(String value) {
        assertThat(value).matches("[a-z][a-z0-9_]{0,62}");
        return "\"" + value + "\"";
    }

    private static List<String> history(Connection connection) throws SQLException {
        var rows = new ArrayList<String>();
        try (var statement = connection.createStatement(); var result = statement.executeQuery("""
            SELECT version || ':' || script || ':' || COALESCE(checksum::text,'') || ':' || success::text
            FROM public.flyway_schema_history WHERE type IN ('SQL','JDBC') ORDER BY installed_rank
            """)) {
            while (result.next()) rows.add(result.getString(1));
        }
        return rows;
    }

    private static String literal(String value) { return "'" + value.replace("'", "''") + "'"; }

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
        private final String name = "jdy_a209r2_mig_" + UUID.randomUUID().toString().replace("-", "");
        private final String rootUrl = System.getenv("JDY_DB_URL");
        private final String user = System.getenv("JDY_DB_USERNAME");
        private final String password = System.getenv("JDY_DB_PASSWORD");
        private final String url;

        private IsolatedDatabase() throws SQLException {
            if (!"true".equals(System.getenv("JDY_MIGRATION_TEST_ISOLATED"))
                || !"jdbc:postgresql://127.0.0.1:5432/jdy_erp".equals(rootUrl)
                || user == null || user.isBlank() || password == null || password.isBlank()) {
                throw new IllegalStateException("A209-R2 requires the explicitly verified isolated PostgreSQL target and credentials");
            }
            assertThat(name).matches("jdy_a209r2_mig_[a-f0-9]{32}");
            url = rootUrl.substring(0, rootUrl.lastIndexOf('/') + 1) + name;
            try (var connection = DriverManager.getConnection(rootUrl, user, password)) {
                execute(connection, "CREATE DATABASE " + name);
            }
        }

        private Connection connect() throws SQLException { return DriverManager.getConnection(url, user, password); }

        private Flyway flyway(String target) {
            return Flyway.configure().dataSource(url, user, password).locations("classpath:db/migration")
                .target(target).load();
        }

        @Override
        public void close() throws SQLException {
            try (var connection = DriverManager.getConnection(rootUrl, user, password)) {
                execute(connection, "DROP DATABASE " + name + " WITH (FORCE)");
                assertThat(value(connection, "SELECT count(*)::text FROM pg_database WHERE datname=" + literal(name)))
                    .isEqualTo("0");
                System.out.println("A209-R2 isolated database removed: " + name);
            }
        }
    }
}
