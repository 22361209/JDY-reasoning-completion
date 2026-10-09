package com.jdy.erp.system.application.list;

import static org.assertj.core.api.Assertions.assertThat;

import java.math.BigDecimal;
import java.sql.Connection;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.jdy.erp.purchase.application.PurchaseReceiptQuantityQuery;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;

/** Opt-in real PostgreSQL verification. Every table and fixture is transaction-owned. */
@EnabledIfEnvironmentVariable(named = "JDY_A221_TEST_DB_URL", matches = "jdbc:postgresql://127\\.0\\.0\\.1:[0-9]+/jdy_cloud_83471162")
class A221PendingTodoIntegrationTest {
    private static final String FILTER = "{\"pendingTodo\":{\"operator\":\"等于\",\"value\":\"true\"}}";
    private static final UUID PARTY = UUID.fromString("00000000-0000-0000-0000-000000000001");
    private static final UUID PRODUCT = UUID.fromString("00000000-0000-0000-0000-000000000002");
    private static final UUID WAREHOUSE = UUID.fromString("00000000-0000-0000-0000-000000000003");
    private static final UUID BOM = UUID.fromString("00000000-0000-0000-0000-000000000004");
    private final List<String> schemas = new ArrayList<>();
    private final ListQuerySupport support = new ListQuerySupport(new ObjectMapper());
    private final ListQueryContractRegistry registry = new ListQueryContractRegistry();
    private SingleConnectionDataSource dataSource;
    private Connection connection;
    private JdbcTemplate jdbc;
    private ListQueryService service;
    private StubListSeedRowsProvider provider;

    @BeforeEach
    void prepareOwnedSchema() throws Exception {
        var url = System.getenv("JDY_A221_TEST_DB_URL");
        assertThat(url).matches("jdbc:postgresql://127\\.0\\.0\\.1:[0-9]+/jdy_cloud_83471162");
        connection = new DriverManagerDataSource(url, System.getenv("JDY_A221_TEST_DB_USERNAME"),
            System.getenv("JDY_A221_TEST_DB_PASSWORD")).getConnection();
        connection.setAutoCommit(false);
        dataSource = new SingleConnectionDataSource(connection, true);
        jdbc = new JdbcTemplate(dataSource);
        createOwnedSchema();
        provider = new StubListSeedRowsProvider(jdbc, null);
        service = new ListQueryService(registry, support,
            List.of(new DefaultStubListQueryAdapter(), new SalesOrderListQueryAdapter(jdbc)));
    }

    @AfterEach
    void rollbackEveryOwnedSchemaAndFixture() throws Exception {
        if (connection == null) return;
        try {
            connection.rollback();
            for (var schema : schemas) {
                assertThat(jdbc.queryForObject("SELECT to_regnamespace(?)::text", String.class, schema))
                    .as("All A221 test DDL and rows must disappear on rollback").isNull();
            }
            connection.rollback();
        } finally {
            connection.close();
        }
    }

    @Test
    void purchaseIncludesPartialOpenLinesAndCountsEachEligibleOrderOnce() {
        var partial = order("purchase", "P-partial", "AUDITED", "OPEN", "NORMAL", 10, 4);
        line("purchase", partial, 2, 10, 10, "OPEN", "NORMAL");
        line("purchase", partial, 3, 10, 0, "CLOSED", "NORMAL");
        line("purchase", partial, 4, 10, 0, "OPEN", "FROZEN");
        order("purchase", "P-complete", "AUDITED", "OPEN", "NORMAL", 10, 10);
        order("purchase", "P-draft", "DRAFT", "OPEN", "NORMAL", 10, 0);
        order("purchase", "P-reversed", "REVERSED", "OPEN", "NORMAL", 10, 0);
        order("purchase", "P-closed", "AUDITED", "CLOSED", "NORMAL", 10, 0);
        order("purchase", "P-frozen", "AUDITED", "OPEN", "FROZEN", 10, 0);
        var closedLine = order("purchase", "P-closed-line", "AUDITED", "OPEN", "NORMAL", 10, 0);
        jdbc.update("UPDATE purchase_order_line SET line_close_status='CLOSED' WHERE order_id=?", closedLine);
        var frozenLine = order("purchase", "P-frozen-line", "AUDITED", "OPEN", "NORMAL", 10, 0);
        jdbc.update("UPDATE purchase_order_line SET line_frozen_status='FROZEN' WHERE order_id=?", frozenLine);

        assertSameCountAndRows("purchase-order-form-list", List.of("P-partial"));
        var detail = query("purchase-order-form-list", "detail", 1, 200, false, "");
        assertThat(detail.total()).isEqualTo(1);
        assertThat(detail.rows()).singleElement().satisfies(row -> {
            assertThat(row.get("lineNo")).isEqualTo(1);
            assertThat(row.get("remainingQty")).isEqualTo("6");
        });
    }

    @Test
    void purchaseUsesCreditedReturnBasisRatherThanRawStoredOrHistoricalReturnQuantity() {
        var order = order("purchase", "P-replenish", "AUDITED", "OPEN", "NORMAL", 100, 90);
        var inId = UUID.randomUUID();
        jdbc.update("INSERT INTO purchase_in(id,bill_no,status,supplier_id,currency) VALUES (?,'IN-replenish','AUDITED',?,'CNY')", inId, PARTY);
        jdbc.update("INSERT INTO purchase_in_line(id,bill_id,line_no,product_id,warehouse_id,qty,source_order_no,source_line_no) VALUES (?,?,1,?,?,100,'P-replenish',1)",
            UUID.randomUUID(), inId, PRODUCT, WAREHOUSE);
        var returnId = UUID.randomUUID();
        jdbc.update("INSERT INTO purchase_return(id,bill_no,status,supplier_id) VALUES (?,'RETURN-replenish','AUDITED',?)", returnId, PARTY);
        jdbc.update("INSERT INTO purchase_return_line(id,bill_id,line_no,product_id,warehouse_id,qty,source_in_no,source_line_no) VALUES (?,?,1,?,?,10,'IN-replenish',1)",
            UUID.randomUUID(), returnId, PRODUCT, WAREHOUSE);

        // Unreviewed history does not restore quota even if a stored counter is lower.
        assertThat(query("purchase-order-form-list", "header", 1, 1, false, "").total()).isZero();
        jdbc.update("UPDATE purchase_return pr SET replenishment_basis=jsonb_build_object('schemaVersion',1,'documentId',pr.id::text,'policy','HISTORICAL_REVIEW','lines',facts.expected_lines) FROM ("
            + PurchaseReceiptQuantityQuery.returnFactsSql() + ") facts WHERE pr.id=facts.return_id AND pr.id=?", returnId);
        assertSameCountAndRows("purchase-order-form-list", List.of("P-replenish"));
        assertThat(query("purchase-order-form-list", "header", 1, 200, false, "").rows().getFirst().get("remainingQty")).isEqualTo("10");

        // A draft return and a broken approved basis cannot create actionable work.
        jdbc.update("UPDATE purchase_return SET status='DRAFT' WHERE id=?", returnId);
        assertThat(query("purchase-order-form-list", "header", 1, 1, false, "").total()).isZero();
        jdbc.update("UPDATE purchase_return SET status='AUDITED', replenishment_basis= '{}'::jsonb WHERE id=?", returnId);
        jdbc.update("UPDATE purchase_in_line SET qty=90 WHERE bill_id=?", inId);
        assertThat(jdbc.queryForObject("SELECT remaining_qty FROM (" + PurchaseReceiptQuantityQuery.sql() + ") q WHERE order_id=?", BigDecimal.class, order))
            .isEqualByComparingTo("10");
        assertThat(query("purchase-order-form-list", "header", 1, 1, false, "").total()).isZero();
        assertThat(jdbc.queryForObject("SELECT received_qty FROM purchase_order_line WHERE order_id=?", BigDecimal.class, order)).isEqualByComparingTo("90");
    }

    @Test
    void salesNotifiedButUnshippedRemainsPendingAndLineLifecycleIsRespected() {
        var notified = order("sales", "S-notified", "AUDITED", "OPEN", "NORMAL", 10, 0);
        var notice = UUID.randomUUID();
        jdbc.update("INSERT INTO delivery_notice(id,bill_no,status) VALUES (?,'NOTICE-full','AUDITED')", notice);
        jdbc.update("INSERT INTO delivery_notice_line(bill_id,source_order_no,source_line_no,qty) VALUES (?,'S-notified',1,10)", notice);
        line("sales", notified, 2, 10, 10, "OPEN", "NORMAL");
        line("sales", notified, 3, 10, 0, "CLOSED", "NORMAL");
        line("sales", notified, 4, 10, 0, "OPEN", "FROZEN");
        order("sales", "S-partial", "AUDITED", "OPEN", "NORMAL", 10, 4);
        order("sales", "S-complete", "AUDITED", "OPEN", "NORMAL", 10, 10);
        order("sales", "S-draft", "DRAFT", "OPEN", "NORMAL", 10, 0);
        order("sales", "S-reversed", "REVERSED", "OPEN", "NORMAL", 10, 0);
        order("sales", "S-closed", "AUDITED", "CLOSED", "NORMAL", 10, 0);
        order("sales", "S-frozen", "AUDITED", "OPEN", "FROZEN", 10, 0);
        var frozen = order("sales", "S-frozen-line", "AUDITED", "OPEN", "NORMAL", 10, 0);
        jdbc.update("UPDATE sales_order_line SET line_frozen_status='FROZEN' WHERE order_id=?", frozen);
        var closed = order("sales", "S-closed-line", "AUDITED", "OPEN", "NORMAL", 10, 0);
        jdbc.update("UPDATE sales_order_line SET line_close_status='CLOSED' WHERE order_id=?", closed);
        assertSameCountAndRows("sales-order-form-list", List.of("S-notified", "S-partial"));
        assertThat(query("sales-order-form-list", "detail", 1, 200, false, "").total()).isEqualTo(2);
        jdbc.update("UPDATE sales_order_line SET shipped_qty=qty WHERE order_id=?", notified);
        assertSameCountAndRows("sales-order-form-list", List.of("S-partial"));
    }

    @Test
    void productionIncludesTasksWaitingForMaterialsAndBothListAliasesAgree() {
        task("T-unissued", "AUDITED", "OPEN", "NORMAL", 10, 0);
        task("T-partial", "AUDITED", "OPEN", "NORMAL", 10, 4);
        task("T-complete", "AUDITED", "OPEN", "NORMAL", 10, 10);
        task("T-draft", "DRAFT", "OPEN", "NORMAL", 10, 0);
        task("T-reversed", "REVERSED", "OPEN", "NORMAL", 10, 0);
        task("T-closed", "AUDITED", "CLOSED", "NORMAL", 10, 0);
        task("T-frozen", "AUDITED", "OPEN", "FROZEN", 10, 0);
        for (var key : List.of("production-task-list", "production-task-form-list")) {
            assertSameCountAndRows(key, List.of("T-unissued", "T-partial"));
            assertThat(query(key, "header", 1, 200, false, "").rows())
                .allSatisfy(row -> assertThat(row.get("status")).isEqualTo("未领料"));
        }
    }

    @Test
    void twoHundredAndOneDocumentsKeepTotalIndependentOfPageSizeAndHonorAdditionalFilters() {
        for (int i = 0; i < 201; i++) {
            var no = "page-" + String.format("%03d", i);
            order("sales", no, "AUDITED", "OPEN", "NORMAL", 1, 0);
            order("purchase", no, "AUDITED", "OPEN", "NORMAL", 1, 0);
            task(no, "AUDITED", "OPEN", "NORMAL", 1, 0);
        }
        for (var key : List.of("sales-order-form-list", "purchase-order-form-list", "production-task-form-list")) {
            var home = query(key, "header", 1, 1, false, "");
            var first = query(key, "header", 1, 200, false, "");
            var last = query(key, "header", 2, 200, false, "");
            assertThat(home.total()).isEqualTo(201);
            assertThat(home.rows()).hasSize(1);
            assertThat(first.total()).isEqualTo(home.total());
            assertThat(first.rows()).hasSize(200);
            assertThat(last.total()).isEqualTo(home.total());
            assertThat(last.rows()).hasSize(1);
            assertThat(query(key, "header", 3, 200, false, "").rows()).isEmpty();
            assertThat(query(key, "header", 1, 1, true, "").rows()).hasSize(201);
            assertThat(query(key, "header", 1, 1, false, "page-200").total()).isEqualTo(1);
        }
    }

    @Test
    void isolatedTenantSchemasCannotLeakCountsOrRowsAndRepeatedReadsSeeFreshState() {
        var firstSchema = schemas.getFirst();
        order("sales", "S-first", "AUDITED", "OPEN", "NORMAL", 1, 0);
        order("purchase", "P-first", "AUDITED", "OPEN", "NORMAL", 1, 0);
        task("T-first", "AUDITED", "OPEN", "NORMAL", 1, 0);
        createOwnedSchema();
        for (var key : List.of("sales-order-form-list", "purchase-order-form-list", "production-task-form-list")) {
            assertThat(query(key, "header", 1, 1, false, "").total()).isZero();
            assertThat(query(key, "header", 1, 200, false, "").rows()).isEmpty();
        }
        task("T-second", "AUDITED", "OPEN", "NORMAL", 1, 0);
        assertSameCountAndRows("production-task-form-list", List.of("T-second"));
        jdbc.execute("SET LOCAL search_path TO " + firstSchema + ", pg_catalog");
        assertSameCountAndRows("production-task-form-list", List.of("T-first"));
        jdbc.update("UPDATE production_task SET completed_qty=qty");
        assertThat(query("production-task-form-list", "header", 1, 1, false, "").total()).isZero();
        assertSameCountAndRows("sales-order-form-list", List.of("S-first"));
        assertSameCountAndRows("purchase-order-form-list", List.of("P-first"));
    }

    private void assertSameCountAndRows(String key, List<String> bills) {
        var home = query(key, "header", 1, 1, false, "");
        var list = query(key, "header", 1, 200, false, "");
        assertThat(home.total()).isEqualTo(bills.size());
        assertThat(list.total()).isEqualTo(home.total());
        assertThat(list.rows().stream().map(row -> String.valueOf(row.get("billNo"))).toList())
            .containsExactlyInAnyOrderElementsOf(bills);
        assertThat(list.rows()).allSatisfy(row -> assertThat(row.get("pendingTodo")).isEqualTo("true"));
    }

    private ListQueryResult query(String key, String view, int page, int size, boolean export, String keyword) {
        return service.query(new ListQueryRequest(key, keyword, "", page, size, view, "billNo", "asc", FILTER,
            "", "", "", "", "", "current", "", "", export), provider);
    }

    private UUID order(String type, String no, String status, String close, String frozen, int qty, int done) {
        var id = UUID.randomUUID();
        var partyColumn = "sales".equals(type) ? "customer_id" : "supplier_id";
        jdbc.update("INSERT INTO " + type + "_order(id,bill_no," + partyColumn + ",status,close_status,frozen_status) VALUES (?,?,?,?,?,?)",
            id, no, PARTY, status, close, frozen);
        line(type, id, 1, qty, done, "OPEN", "NORMAL");
        return id;
    }

    private void line(String type, UUID order, int line, int qty, int done, String close, String frozen) {
        var doneColumn = "sales".equals(type) ? "shipped_qty" : "received_qty";
        jdbc.update("INSERT INTO " + type + "_order_line(id,order_id,line_no,product_id,warehouse_id,qty," + doneColumn + ",line_close_status,line_frozen_status) VALUES (?,?,?,?,?,?,?,?,?)",
            UUID.randomUUID(), order, line, PRODUCT, WAREHOUSE, qty, done, close, frozen);
    }

    private void task(String no, String status, String close, String frozen, int qty, int done) {
        jdbc.update("INSERT INTO production_task(id,bill_no,bom_id,product_id,warehouse_id,status,close_status,frozen_status,qty,completed_qty) VALUES (?,?,?,?,?,?,?,?,?,?)",
            UUID.randomUUID(), no, BOM, PRODUCT, WAREHOUSE, status, close, frozen, qty, done);
    }

    private void createOwnedSchema() {
        var schema = "a221_todo_" + UUID.randomUUID().toString().replace("-", "");
        schemas.add(schema);
        jdbc.execute("CREATE SCHEMA " + schema);
        // No public fallback, production seeds, migrations, sequences or shared writes.
        jdbc.execute("SET LOCAL search_path TO " + schema + ", pg_catalog");
        for (var statement : DDL.split(";")) if (!statement.isBlank()) jdbc.execute(statement);
        jdbc.update("INSERT INTO md_customer(id,code,name) VALUES (?,'C','Customer')", PARTY);
        jdbc.update("INSERT INTO md_supplier(id,code,name) VALUES (?,'S','Supplier')", PARTY);
        jdbc.update("INSERT INTO md_product(id,code,name,unit) VALUES (?,'P','Product','件')", PRODUCT);
        jdbc.update("INSERT INTO md_warehouse(id,code,name) VALUES (?,'W','Warehouse')", WAREHOUSE);
        jdbc.update("INSERT INTO prod_bom(id,code,version_no) VALUES (?,'BOM',1)", BOM);
    }

    private static final String DDL = """
        CREATE TABLE md_customer(id uuid, code text, name text);
        CREATE TABLE md_supplier(id uuid, code text, name text);
        CREATE TABLE md_product(id uuid, code text, name text, spec text, unit text, net_weight numeric, gross_weight numeric);
        CREATE TABLE md_warehouse(id uuid, code text, name text);
        CREATE TABLE purchase_order(id uuid, bill_no text, supplier_id uuid, bill_date date DEFAULT DATE '2026-10-08', currency text DEFAULT 'CNY', status text, close_status text, frozen_status text, in_status text DEFAULT 'NOT_IN', total_amount numeric DEFAULT 0, owner_name text, updated_at timestamp DEFAULT now());
        CREATE TABLE purchase_order_line(id uuid, order_id uuid, line_no int, product_id uuid, warehouse_id uuid, qty numeric, received_qty numeric, line_close_status text, line_frozen_status text, supplier_material_code text, product_code_snapshot text, product_name_snapshot text, product_spec_snapshot text, product_unit_snapshot text, net_weight_snapshot numeric, gross_weight_snapshot numeric, plan_delivery_date date, unit_price numeric DEFAULT 1, tax_rate numeric DEFAULT 0, amount numeric DEFAULT 1, price_tax_total numeric DEFAULT 1);
        CREATE TABLE purchase_in(id uuid, bill_no text, status text, red_source_bill_id uuid, supplier_id uuid, currency text, version int DEFAULT 0);
        CREATE TABLE purchase_in_line(id uuid, bill_id uuid, line_no int, product_id uuid, warehouse_id uuid, qty numeric, source_order_no text, source_line_no int);
        CREATE TABLE purchase_return(id uuid, bill_no text, status text, supplier_id uuid, version int DEFAULT 0, replenishment_basis jsonb);
        CREATE TABLE purchase_return_line(id uuid, bill_id uuid, line_no int, product_id uuid, warehouse_id uuid, qty numeric, source_in_no text, source_line_no int, product_code_snapshot text, product_name_snapshot text);
        CREATE TABLE sales_order(id uuid, bill_no text, customer_id uuid, bill_date date DEFAULT DATE '2026-10-08', status text, close_status text, close_mode text, frozen_status text, out_status text DEFAULT 'NOT_OUT', total_amount numeric DEFAULT 0, remark text, owner_name text, updated_at timestamp DEFAULT now());
        CREATE TABLE sales_order_line(id uuid, order_id uuid, line_no int, product_id uuid, warehouse_id uuid, qty numeric, shipped_qty numeric, line_close_status text, line_frozen_status text, customer_material_code text, customer_order_no text, product_code_snapshot text, product_name_snapshot text, product_spec_snapshot text, product_unit_snapshot text, net_weight_snapshot numeric, gross_weight_snapshot numeric, plan_delivery_date date, unit_price numeric DEFAULT 1, tax_rate numeric DEFAULT 0, amount numeric DEFAULT 1, price_tax_total numeric DEFAULT 1, line_remark text);
        CREATE TABLE delivery_notice(id uuid, bill_no text, status text);
        CREATE TABLE delivery_notice_line(bill_id uuid, source_order_no text, source_line_no int, qty numeric);
        CREATE TABLE prod_bom(id uuid, code text, version_no int);
        CREATE TABLE production_plan(id uuid, bill_no text);
        CREATE TABLE production_task(id uuid, bill_no text, plan_id uuid, parent_task_id uuid, root_task_id uuid, bom_id uuid, product_id uuid, warehouse_id uuid, source_kind text DEFAULT 'MANUAL', source_level int DEFAULT 0, bom_code_snapshot text, bom_version_no int, product_code_snapshot text, product_name_snapshot text, product_unit_snapshot text, net_weight_snapshot numeric, gross_weight_snapshot numeric, status text, close_status text, frozen_status text, qty numeric, completed_qty numeric, updated_at timestamp DEFAULT now());
        CREATE TABLE production_task_material_snapshot(task_id uuid, required_qty numeric, issued_qty numeric);
        """;
}
