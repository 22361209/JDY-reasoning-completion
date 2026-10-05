package com.jdy.erp.purchase.application;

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

/** Each case owns a database on the root-owned, explicitly isolated A219 PostgreSQL instance. */
@EnabledIfEnvironmentVariable(named = "JDY_MIGRATION_TEST_ISOLATED", matches = "true")
class PurchaseReturnReplenishmentMigrationIntegrationTest {
    private static final String ACTIVE = "tenant_a219_a_active";
    private static final String INACTIVE = "tenant_a219_b_inactive";
    private static final String UNINITIALIZED = "tenant_a219_z_uninitialized";
    private static final String BACKUP = "bk_a219_purchase_return";
    private static final String UNREGISTERED = "unregistered_a219_purchase_return";
    private static final List<String> LIVE = List.of("public", ACTIVE, INACTIVE, UNINITIALIZED);
    private static final List<String> EXCLUDED = List.of(BACKUP, UNREGISTERED);
    private static final List<String> SCHEMAS = List.of("public", ACTIVE, INACTIVE, UNINITIALIZED, BACKUP, UNREGISTERED, "tenant_a219_fresh");
    private static final List<String> FACT_TABLES = List.of("purchase_order", "purchase_order_line", "purchase_in",
        "purchase_in_line", "purchase_return", "purchase_return_line", "ap_payable", "inv_stock_balance", "inv_stock_txn");

    @Test
    void migrationOnlyAddsUnknownBasisAndPreservesHistoricalPurchaseStockAndPayableFacts() throws Exception {
        try (var database = new IsolatedDatabase(); var c = database.connect()) {
            prepare(database, c);
            var before = snapshot(c, true);
            var oldHistory = history(c);
            var oldTopology = topology(c);
            assertThat(database.flyway("130").migrate().migrationsExecuted).isEqualTo(1);
            assertThat(snapshot(c, true)).as("all historical rows, columns and relation identities").isEqualTo(before);
            assertThat(history(c).subList(0, oldHistory.size())).isEqualTo(oldHistory);
            assertThat(topology(c)).as("no constraint or index changes").isEqualTo(oldTopology);
            for (var schema : LIVE) {
                assertColumn(c, schema);
                assertHistoricalFacts(c, schema);
                assertThat(value(c, "SELECT count(*)::text FROM " + schema + ".purchase_return WHERE replenishment_basis IS NOT NULL"))
                    .as(schema + " historical AUDITED and DRAFT returns remain unclassified").isEqualTo("0");
            }
            for (var schema : EXCLUDED) {
                assertThat(value(c, "SELECT count(*)::text FROM information_schema.columns WHERE table_schema=" + str(schema)
                    + " AND table_name='purchase_return' AND column_name='replenishment_basis'"))
                    .as(schema + " is outside the registered live tenant migration").isEqualTo("0");
            }
            assertThat(value(c, "SELECT enabled::text||':'||initialized::text FROM public.sys_account_set WHERE code='A219-inactive'"))
                .isEqualTo("false:true");
            assertThat(value(c, "SELECT enabled::text||':'||initialized::text FROM public.sys_account_set WHERE code='A219-uninitialized'"))
                .isEqualTo("true:false");
            for (var schema : LIVE.subList(1, LIVE.size())) {
                assertThat(value(c, "SELECT public.jdy_sync_tenant_schema(" + str(schema) + ",FALSE)::text")).isEqualTo("92");
                assertColumn(c, schema);
            }
            assertThat(snapshot(c, true)).as("existing tenant synchronization preserves business facts").isEqualTo(before);
            register(c, database.name, "fresh", "tenant_a219_fresh", true, false);
            assertThat(value(c, "SELECT public.jdy_sync_tenant_schema('tenant_a219_fresh',TRUE)::text")).isEqualTo("92");
            assertThat(value(c, "SELECT count(*)::text FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace"
                + " WHERE n.nspname='tenant_a219_fresh' AND c.relkind='r'"))
                .as("new tenant contains all 92 managed tables").isEqualTo("92");
            assertColumn(c, "tenant_a219_fresh");
            for (var table : FACT_TABLES) {
                assertThat(value(c, "SELECT count(*)::text FROM tenant_a219_fresh." + table))
                    .as("fresh tenant " + table).isEqualTo("0");
            }
            var finalSnapshot = snapshot(c, false);
            var finalHistory = history(c);
            assertThat(database.flyway("130").migrate().migrationsExecuted).isZero();
            assertThat(snapshot(c, false)).isEqualTo(finalSnapshot);
            assertThat(history(c)).isEqualTo(finalHistory);
            assertColumn(c, "tenant_a219_fresh");
            System.out.println("A219 V130: public and three registered tenant states preserve AUDITED/DRAFT returns, source quantities, inventory and payable facts; basis NULL; backup/unregistered unchanged; sync=92; repeat=0");
        }
    }

    @Test
    void sevenMalformedRegisteredTargetsRejectAndRollbackWithoutChangingAnyFacts() throws Exception {
        try (var database = new IsolatedDatabase(); var c = database.connect()) {
            prepare(database, c);
            var sql = migrationSql();
            var cases = new LinkedHashMap<String, String>();
            cases.put("missing header", "ALTER TABLE " + UNINITIALIZED + ".purchase_return RENAME TO hidden_return");
            cases.put("header view", "ALTER TABLE " + UNINITIALIZED + ".purchase_return RENAME TO hidden_return; CREATE VIEW "
                + UNINITIALIZED + ".purchase_return AS SELECT * FROM " + UNINITIALIZED + ".hidden_return");
            cases.put("unsafe registered name", "UPDATE public.sys_account_set SET schema_name='Unsafe_A219' WHERE schema_name=" + str(UNINITIALIZED));
            cases.put("missing registered schema", "UPDATE public.sys_account_set SET schema_name='tenant_a219_missing' WHERE schema_name=" + str(UNINITIALIZED));
            cases.put("unreviewed existing basis", "ALTER TABLE " + UNINITIALIZED + ".purchase_return ADD COLUMN replenishment_basis TEXT DEFAULT 'unreviewed existing value'");
            cases.put("unreviewed extra column", "ALTER TABLE " + UNINITIALIZED + ".purchase_return ADD COLUMN future_unknown TEXT");
            cases.put("changed version nullability", "ALTER TABLE " + UNINITIALIZED + ".purchase_return ALTER COLUMN version DROP NOT NULL");
            for (var entry : cases.entrySet()) {
                var before = snapshot(c, false);
                var oldHistory = history(c);
                var oldTopology = topology(c);
                c.setAutoCommit(false);
                try {
                    execute(c, entry.getValue());
                    var malformed = snapshot(c, false);
                    var malformedTopology = topology(c);
                    var boundary = c.setSavepoint();
                    assertThatThrownBy(() -> execute(c, sql)).as(entry.getKey())
                        .isInstanceOf(SQLException.class).hasMessageContaining("V130 ");
                    c.rollback(boundary);
                    assertThat(snapshot(c, false)).as(entry.getKey() + " atomic row/schema rollback").isEqualTo(malformed);
                    assertThat(topology(c)).as(entry.getKey() + " atomic topology rollback").isEqualTo(malformedTopology);
                    assertThat(history(c)).isEqualTo(oldHistory);
                    for (var schema : LIVE.subList(0, 3)) {
                        assertThat(value(c, "SELECT count(*)::text FROM pg_attribute WHERE attrelid=" + str(schema + ".purchase_return")
                            + "::regclass AND attname='replenishment_basis' AND attnum>0 AND NOT attisdropped"))
                            .as(entry.getKey() + " earlier target remains untouched: " + schema).isEqualTo("0");
                    }
                } finally {
                    c.rollback();
                    c.setAutoCommit(true);
                }
                assertThat(snapshot(c, false)).as(entry.getKey() + " fixture restored").isEqualTo(before);
                assertThat(topology(c)).isEqualTo(oldTopology);
            }
            System.out.println("A219 V130: all seven malformed registered target cases rejected; business facts, metadata, topology and migration history restored atomically");
        }
    }

    private static void prepare(IsolatedDatabase database, Connection c) throws SQLException {
        database.flyway("129").migrate();
        register(c, database.name, "public", "public", true, true);
        register(c, database.name, "active", ACTIVE, true, true);
        register(c, database.name, "inactive", INACTIVE, false, true);
        register(c, database.name, "uninitialized", UNINITIALIZED, true, false);
        for (var schema : LIVE.subList(1, LIVE.size())) {
            assertThat(value(c, "SELECT public.jdy_sync_tenant_schema(" + str(schema) + ",TRUE)::text")).isEqualTo("92");
        }
        for (var schema : LIVE) seedHistoricalFacts(c, schema);
        for (var schema : EXCLUDED) {
            execute(c, "CREATE SCHEMA " + schema);
            for (var table : FACT_TABLES) execute(c, "CREATE TABLE " + schema + "." + table + " AS TABLE public." + table);
        }
        execute(c, "INSERT INTO public.sys_account_set_backup(account_set_id,account_set_code,account_set_name,backup_name,backup_schema_name,table_count)"
            + " SELECT id,code,name,'A219 historical backup'," + str(BACKUP) + ",9 FROM public.sys_account_set WHERE code='A219-public'");
    }

    private static void seedHistoricalFacts(Connection c, String schema) throws SQLException {
        execute(c, "INSERT INTO " + schema + ".md_product_category(code,name) VALUES ('A219-CAT','A219 migration category')");
        execute(c, "INSERT INTO " + schema + ".md_unit(code,name) VALUES ('A219-UNIT','A219 migration unit')");
        execute(c, "INSERT INTO " + schema + ".md_product(code,name,unit,product_category_id,unit_id) SELECT 'A219-P','A219 migration product','A219-UNIT',c.id,u.id FROM "
            + schema + ".md_product_category c CROSS JOIN " + schema + ".md_unit u WHERE c.code='A219-CAT' AND u.code='A219-UNIT'");
        execute(c, "INSERT INTO " + schema + ".md_warehouse(code,name) VALUES ('A219-W','A219 migration warehouse')");
        execute(c, "INSERT INTO " + schema + ".md_supplier(code,name) VALUES ('A219-S','A219 migration supplier')");
        execute(c, "INSERT INTO " + schema + ".purchase_order(bill_no,supplier_id,bill_date,status,in_status,total_amount,version)"
            + " SELECT 'A219-ORDER',id,DATE '2026-10-01','AUDITED','ALL_IN',1130,7 FROM " + schema + ".md_supplier WHERE code='A219-S'");
        execute(c, "INSERT INTO " + schema + ".purchase_order_line(order_id,line_no,product_id,warehouse_id,qty,received_qty,unit_price,amount,tax_rate,tax_amount,price_tax_total)"
            + " SELECT b.id,1,p.id,w.id,100,100,10,1000,13,130,1130 FROM " + schema + ".purchase_order b CROSS JOIN " + schema
            + ".md_product p CROSS JOIN " + schema + ".md_warehouse w WHERE b.bill_no='A219-ORDER' AND p.code='A219-P' AND w.code='A219-W'");
        execute(c, "INSERT INTO " + schema + ".purchase_in(bill_no,source_order_id,supplier_id,bill_date,status,total_amount,version)"
            + " SELECT 'A219-IN',id,supplier_id,DATE '2026-10-02','AUDITED',1130,4 FROM " + schema + ".purchase_order WHERE bill_no='A219-ORDER'");
        execute(c, "INSERT INTO " + schema + ".purchase_in_line(bill_id,line_no,source_order_no,source_line_no,product_id,warehouse_id,qty,unit_price,amount,tax_rate,tax_amount,price_tax_total)"
            + " SELECT b.id,1,'A219-ORDER',1,l.product_id,l.warehouse_id,100,10,1000,13,130,1130 FROM " + schema + ".purchase_in b JOIN "
            + schema + ".purchase_order_line l ON l.order_id=b.source_order_id WHERE b.bill_no='A219-IN'");
        for (var status : List.of("AUDITED", "DRAFT")) {
            var qty = status.equals("AUDITED") ? "10" : "3";
            execute(c, "INSERT INTO " + schema + ".purchase_return(bill_no,supplier_id,bill_date,status,total_amount,remark,version)"
                + " SELECT 'A219-RETURN-" + status + "',supplier_id,DATE '2026-10-03'," + str(status) + "," + qty
                + "*11.30,'Historical return must not replenish automatically',5 FROM " + schema + ".purchase_in WHERE bill_no='A219-IN'");
            execute(c, "INSERT INTO " + schema + ".purchase_return_line(bill_id,line_no,source_in_no,source_line_no,product_id,warehouse_id,qty,unit_price,amount,tax_rate,tax_amount,price_tax_total,line_remark)"
                + " SELECT r.id,1,'A219-IN',1,l.product_id,l.warehouse_id," + qty + ",10," + qty + "*10,13," + qty + "*1.30," + qty
                + "*11.30,'A219 historical source' FROM " + schema + ".purchase_return r CROSS JOIN " + schema + ".purchase_in_line l JOIN "
                + schema + ".purchase_in b ON b.id=l.bill_id WHERE r.bill_no='A219-RETURN-" + status + "' AND b.bill_no='A219-IN'");
        }
        execute(c, "INSERT INTO " + schema + ".ap_payable(bill_no,source_bill_no,supplier_id,bill_date,amount,paid_amount,currency,status)"
            + " SELECT 'A219-PAY-IN',bill_no,supplier_id,bill_date,1130,200,'CNY','OPEN' FROM " + schema + ".purchase_in WHERE bill_no='A219-IN'");
        execute(c, "INSERT INTO " + schema + ".ap_payable(bill_no,source_bill_no,supplier_id,bill_date,amount,paid_amount,currency,status)"
            + " SELECT 'A219-PAY-RETURN',bill_no,supplier_id,bill_date,-113,0,'CNY','OPEN' FROM " + schema + ".purchase_return WHERE bill_no='A219-RETURN-AUDITED'");
        var account = "(SELECT id FROM public.sys_account_set WHERE code=" + str("A219-" + accountSuffix(schema)) + ")";
        execute(c, "INSERT INTO " + schema + ".inv_stock_balance(account_set_id,product_id,warehouse_id,qty_on_hand,qty_available,qty_reserved,version)"
            + " SELECT " + account + ",p.id,w.id,90,90,0,3 FROM " + schema + ".md_product p CROSS JOIN " + schema
            + ".md_warehouse w WHERE p.code='A219-P' AND w.code='A219-W'");
        seedInventoryFact(c, schema, account, "purchase_in", "A219-IN", "PURCHASE_IN", "100", "100");
        seedInventoryFact(c, schema, account, "purchase_return", "A219-RETURN-AUDITED", "PURCHASE_RETURN", "-10", "90");
        assertHistoricalFacts(c, schema);
    }

    private static void seedInventoryFact(Connection c, String schema, String account, String table, String billNo,
                                         String type, String delta, String after) throws SQLException {
        execute(c, "INSERT INTO " + schema + ".inv_stock_txn(account_set_id,txn_type,product_id,warehouse_id,qty_delta,source_bill_type,source_bill_id,source_bill_line_id,source_bill_no,source_bill_date,posting_action,qty_on_hand_after,trace_quality)"
            + " SELECT " + account + "," + str(type) + ",l.product_id,l.warehouse_id," + delta + "," + str(type)
            + ",b.id,l.id,b.bill_no,b.bill_date,'AUDIT'," + after + ",'EXACT' FROM " + schema + "." + table + " b JOIN "
            + schema + "." + table + "_line l ON l.bill_id=b.id WHERE b.bill_no=" + str(billNo));
    }

    private static void assertHistoricalFacts(Connection c, String schema) throws SQLException {
        assertThat(value(c, "SELECT status||':'||in_status||':'||l.qty::text||':'||l.received_qty::text FROM " + schema
            + ".purchase_order b JOIN " + schema + ".purchase_order_line l ON l.order_id=b.id WHERE b.bill_no='A219-ORDER'"))
            .as(schema + " no historical replenishment or order execution rewrite").isEqualTo("AUDITED:ALL_IN:100.0000:100.0000");
        assertThat(value(c, "SELECT string_agg(status||':'||l.qty::text,',' ORDER BY status) FROM " + schema
            + ".purchase_return b JOIN " + schema + ".purchase_return_line l ON l.bill_id=b.id WHERE b.bill_no LIKE 'A219-RETURN-%'"))
            .isEqualTo("AUDITED:10.0000,DRAFT:3.0000");
        assertThat(value(c, "SELECT count(*)::text FROM " + schema + ".purchase_return_line r JOIN " + schema
            + ".purchase_return h ON h.id=r.bill_id JOIN " + schema + ".purchase_in i ON i.bill_no=r.source_in_no JOIN " + schema
            + ".purchase_in_line il ON il.bill_id=i.id AND il.line_no=r.source_line_no JOIN " + schema
            + ".purchase_order o ON o.bill_no=il.source_order_no JOIN " + schema
            + ".purchase_order_line ol ON ol.order_id=o.id AND ol.line_no=il.source_line_no WHERE h.bill_no LIKE 'A219-RETURN-%'"
            + " AND r.product_id=il.product_id AND il.product_id=ol.product_id AND r.warehouse_id=il.warehouse_id AND il.warehouse_id=ol.warehouse_id"))
            .as(schema + " both historical returns retain the exact source chain").isEqualTo("2");
        assertThat(value(c, "SELECT qty_on_hand::text||':'||qty_available::text||':'||qty_reserved::text FROM " + schema
            + ".inv_stock_balance WHERE product_id=(SELECT id FROM " + schema + ".md_product WHERE code='A219-P')"))
            .isEqualTo("90.0000:90.0000:0.0000");
        assertThat(value(c, "SELECT count(*)::text||':'||sum(qty_delta)::text FROM " + schema
            + ".inv_stock_txn WHERE source_bill_no IN ('A219-IN','A219-RETURN-AUDITED')"))
            .isEqualTo("2:90.0000");
        assertThat(value(c, "SELECT count(*)::text||':'||sum(amount)::text||':'||sum(paid_amount)::text FROM " + schema
            + ".ap_payable WHERE bill_no IN ('A219-PAY-IN','A219-PAY-RETURN')"))
            .isEqualTo("2:1017.00:200.00");
    }

    private static String accountSuffix(String schema) {
        if (schema.equals("public")) return "public";
        if (schema.equals(ACTIVE)) return "active";
        if (schema.equals(INACTIVE)) return "inactive";
        return "uninitialized";
    }

    private static void register(Connection c, String database, String suffix, String schema,
                                 boolean enabled, boolean initialized) throws SQLException {
        try (var s = c.prepareStatement("INSERT INTO public.sys_account_set(id,code,name,database_name,schema_name,enabled,initialized) VALUES (?,?,?,?,?,?,?)")) {
            s.setObject(1, UUID.randomUUID()); s.setString(2, "A219-" + suffix); s.setString(3, "A219 " + suffix);
            s.setString(4, database); s.setString(5, schema); s.setBoolean(6, enabled); s.setBoolean(7, initialized); s.executeUpdate();
        }
    }

    private static void assertColumn(Connection c, String schema) throws SQLException {
        assertThat(value(c, "SELECT count(*)::text FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum"
            + " WHERE a.attrelid=" + str(schema + ".purchase_return") + "::regclass AND a.attname='replenishment_basis' AND a.attnum>0"
            + " AND NOT a.attisdropped AND a.atttypid='jsonb'::regtype AND a.atttypmod=-1 AND NOT a.attnotnull"
            + " AND a.attidentity='' AND a.attgenerated='' AND d.oid IS NULL"))
            .as(schema + " nullable JSONB basis without a default or generated value").isEqualTo("1");
    }

    private static Map<String, String> snapshot(Connection c, boolean ignoreNewColumn) throws SQLException {
        var result = new LinkedHashMap<String, String>();
        for (var schema : SCHEMAS) {
            var tables = new ArrayList<String>();
            try (var s = c.createStatement(); var rows = s.executeQuery("SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace"
                + " WHERE n.nspname=" + str(schema) + " AND c.relkind='r' AND c.relname<>'flyway_schema_history' ORDER BY c.relname")) {
                while (rows.next()) tables.add(rows.getString(1));
            }
            for (var table : tables) {
                var relation = identifier(schema) + "." + identifier(table);
                var row = ignoreNewColumn && table.equals("purchase_return") ? "to_jsonb(t)-'replenishment_basis'" : "to_jsonb(t)";
                result.put(schema + "." + table, value(c, "SELECT jsonb_build_object('count',count(*),'sha256',encode(public.digest(COALESCE("
                    + "string_agg((" + row + ")::text,E'\\n' ORDER BY (" + row + ")::text),''),'sha256'),'hex'))::text FROM " + relation + " t"));
                result.put(schema + "." + table + ".oid", value(c, "SELECT " + str(relation) + "::regclass::oid::text"));
                result.put(schema + "." + table + ".columns", value(c, "SELECT COALESCE(jsonb_agg(jsonb_build_array(a.attname,a.atttypid,a.atttypmod,a.attnotnull,a.attidentity,a.attgenerated,a.attcollation,pg_get_expr(d.adbin,d.adrelid))"
                    + " ORDER BY a.attnum),'[]'::jsonb)::text FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum WHERE a.attrelid="
                    + str(relation) + "::regclass AND a.attnum>0 AND NOT a.attisdropped"
                    + (ignoreNewColumn && table.equals("purchase_return") ? " AND a.attname<>'replenishment_basis'" : "")));
            }
        }
        return result;
    }

    private static String topology(Connection c) throws SQLException {
        var schemas = String.join(",", SCHEMAS.stream().map(PurchaseReturnReplenishmentMigrationIntegrationTest::str).toList());
        return value(c, "SELECT jsonb_build_object('constraints',(SELECT jsonb_agg(jsonb_build_array(n.nspname,c.relname,k.contype,k.conname,pg_get_constraintdef(k.oid,true))"
            + " ORDER BY n.nspname,c.relname,k.conname) FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ("
            + schemas + ")), 'indexes',(SELECT jsonb_agg(jsonb_build_array(schemaname,tablename,indexname,indexdef) ORDER BY schemaname,tablename,indexname)"
            + " FROM pg_indexes WHERE schemaname IN (" + schemas + ")))::text");
    }

    private static List<String> history(Connection c) throws SQLException {
        var result = new ArrayList<String>();
        try (var s = c.createStatement(); var rows = s.executeQuery("SELECT to_jsonb(h)::text FROM public.flyway_schema_history h ORDER BY installed_rank")) {
            while (rows.next()) result.add(rows.getString(1));
        }
        return result;
    }

    private static String migrationSql() throws Exception {
        try (var resource = PurchaseReturnReplenishmentMigrationIntegrationTest.class.getResourceAsStream("/db/migration/V130__purchase_return_replenishment_basis.sql")) {
            assertThat(resource).isNotNull();
            return new String(resource.readAllBytes(), StandardCharsets.UTF_8);
        }
    }

    private static String str(String value) { return "'" + value.replace("'", "''") + "'"; }
    private static String identifier(String value) { return "\"" + value.replace("\"", "\"\"") + "\""; }
    private static void execute(Connection c, String sql) throws SQLException {
        try (var s = c.createStatement()) { s.execute(sql); }
    }
    private static String value(Connection c, String sql) throws SQLException {
        try (var s = c.createStatement(); var rows = s.executeQuery(sql)) {
            assertThat(rows.next()).isTrue();
            return rows.getString(1);
        }
    }

    private static final class IsolatedDatabase implements AutoCloseable {
        private final String name = "jdy_a219_mig_" + UUID.randomUUID().toString().replace("-", "");
        private final String rootUrl = System.getenv("JDY_DB_URL");
        private final String user = System.getenv("JDY_DB_USERNAME");
        private final String password = System.getenv("JDY_DB_PASSWORD");
        private final String url;
        private IsolatedDatabase() throws SQLException {
            if (!"true".equals(System.getenv("JDY_MIGRATION_TEST_ISOLATED")) || rootUrl == null
                || !rootUrl.matches("jdbc:postgresql://127\\.0\\.0\\.1:25432/jdy_a196_a219_[a-f0-9]{16}")
                || user == null || user.isBlank() || password == null || password.isBlank()) {
                throw new IllegalStateException("A219 migration tests require the explicitly owned throwaway PostgreSQL instance");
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
                System.out.println("A219 owned migration database removed: " + name);
            }
        }
    }
}
