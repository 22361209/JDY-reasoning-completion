package com.jdy.erp.system.application.list;

import static org.assertj.core.api.Assertions.assertThat;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.jdy.erp.system.tenant.TenantDataScopeService;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Properties;
import java.util.UUID;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class DefaultSqlListQueryIntegrationTest {
    private final String schema = "a198_" + UUID.randomUUID().toString().replace("-", "");
    private final ObjectMapper mapper = new ObjectMapper();
    private final ListQuerySupport support = new ListQuerySupport(mapper);
    private final ListQueryContractRegistry registry = new ListQueryContractRegistry();
    private JdbcTemplate admin;
    private CountingJdbc jdbc;
    private StubListSeedRowsProvider provider;
    private UUID unit, category, warehouse;

    @BeforeAll
    void prepare() throws Exception {
        var url = System.getenv("JDY_DB_URL");
        assertThat(url).matches("jdbc:postgresql://127\\.0\\.0\\.1:25432/jdy_a196_[a-z0-9_]+");
        var user = System.getenv("JDY_DB_USERNAME"); var password = System.getenv("JDY_DB_PASSWORD");
        admin = new JdbcTemplate(new DriverManagerDataSource(url, user, password));
        admin.execute("CREATE SCHEMA " + schema);
        var tables = admin.queryForList("SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename", String.class);
        for (var table : tables) {
            assertThat(table).matches("[a-z0-9_]+");
            admin.execute("CREATE TABLE " + schema + "." + table + " (LIKE public." + table + " INCLUDING ALL)");
            var columns = admin.queryForList("SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name=? AND is_generated='NEVER' ORDER BY ordinal_position", String.class, table);
            var names = columns.stream().map(name -> "\"" + name + "\"").reduce((a,b) -> a + "," + b).orElseThrow();
            admin.execute("INSERT INTO " + schema + "." + table + " (" + names + ") OVERRIDING SYSTEM VALUE SELECT " + names + " FROM public." + table);
        }
        var scoped = new DriverManagerDataSource(url, user, password);
        var properties = new Properties(); properties.setProperty("options", "-c search_path=" + schema + ",pg_catalog");
        scoped.setConnectionProperties(properties); jdbc = new CountingJdbc(scoped);
        var scope = jdbc.queryForObject("SELECT id::text FROM sys_account_set WHERE code='BLD-TEST'", String.class);
        provider = new StubListSeedRowsProvider(jdbc, new TenantDataScopeService(null) {
            @Override public String currentScopeId(String namespace) { return scope; }
        });
        unit = jdbc.queryForObject("SELECT id FROM md_unit ORDER BY code LIMIT 1", UUID.class);
        category = jdbc.queryForObject("SELECT id FROM md_product_category ORDER BY code LIMIT 1", UUID.class);
        warehouse = jdbc.queryForObject("SELECT id FROM md_warehouse ORDER BY code LIMIT 1", UUID.class);
        businessFixtures();
    }

    @AfterAll
    void cleanup() { if (admin != null) admin.execute("DROP SCHEMA IF EXISTS " + schema + " CASCADE"); }

    @Test
    void all65DefaultKeysAndBothViewsKeepTheirFullProjectionAndUseBoundedSqlPages() throws Exception {
        var coverage = new LinkedHashMap<String, Object>();
        for (var key : KEYS) for (var view : List.of("header", "detail")) {
            assertThat(registry.contractFor(key, view).adapterKey()).isEqualTo("kit-analysis-list".equals(key) ? "kitAnalysis" : "default");
            var oldRows = provider.seedRows(key, view, 200);
            assertThat(oldRows).as(key + "/" + view + " must have actual business rows").isNotEmpty();
            var all = query(request(key, view, "", "", "asc", "", "", "", 1, 200, true));
            assertThat(canonical(all.rows())).as(key + "/" + view).containsExactlyElementsOf(canonical(oldRows));
            assertThat(all.total()).isEqualTo(oldRows.size());
            var page = query(request(key, view, "", "", "asc", "", "", "", 1, 3, false));
            assertThat(page.rows()).hasSize(Math.min(3, oldRows.size()));
            assertThat(jdbc.lastReturnedRows).isLessThanOrEqualTo(3);
            assertThat(jdbc.lastSql).contains("LIMIT ? OFFSET ?", "count(*)");
            var beyond = query(request(key, view, "", "", "asc", "", "", "", Integer.MAX_VALUE, 200, false));
            assertThat(beyond.rows()).isEmpty(); assertThat(beyond.total()).isEqualTo(oldRows.size());
            var selectedField = oldRows.getFirst().containsKey("billNo") ? "billNo" : oldRows.getFirst().containsKey("code") ? "code" : "id";
            var selectedValue = String.valueOf(oldRows.getFirst().get(selectedField));
            var selectedFilter = mapper.writeValueAsString(Map.of(selectedField, Map.of("operator", "等于", "value", selectedValue)));
            equivalent(request(key, view, "", selectedField, "desc", selectedFilter, "", "", 1, 200, true));
            equivalent(request(key, view, "A198", selectedField, "asc", "", "2026-09-01", "2026-09-30", 1, 200, true));
            coverage.put(key + "/" + view, oldRows.size());
        }
        assertThat(coverage).hasSize(130);
        System.out.println("A198_MATRIX " + mapper.writeValueAsString(coverage));
    }

    @Test
    void filteringSortingDatesAndPaginationMatchTheExistingJavaSemantics() throws Exception {
        var prefix = "A198-FILTER-";
        var values = List.of("Alpha", "alpha", "%_literal", "中文", "O'Reilly", "", "\u3000", "\u00a0", "\uE000", "😀", "10", "2");
        try {
            for (int i = 0; i < values.size(); i++) product(prefix + i, values.get(i), LocalDateTime.of(2026, 9, i + 1, 12, 0));
            for (var keyword : List.of(prefix, prefix + " Alpha", prefix + " alpha", prefix + " %", prefix + " _", prefix + " 中文", prefix + " O'Reilly", prefix + " absent")) {
                equivalent(request("product-master-list", "header", keyword, "name", "asc", "", "", "", 1, 200, true));
            }
            for (var operator : List.of("包含", "不包含", "等于", "不等于", "以……开始", "以……结束", "为空", "不为空")) {
                for (var value : List.of("", "a", "%", "_", "\u3000")) {
                    var filters = mapper.writeValueAsString(Map.of("name", Map.of("operator", operator, "value", value)));
                    equivalent(request("product-master-list", "header", prefix, "name", "desc", filters, "", "", 1, 200, true));
                }
            }
            for (var field : List.of("auditStatus", "voidStatus", "closeStatusLabel", "frozenStatusLabel", "missing", "name\"); DROP TABLE md_product; --")) {
                var filters = mapper.writeValueAsString(Map.of(field, Map.of("operator", "不为空", "value", "")));
                equivalent(request("product-master-list", "header", prefix, field, "asc", filters, "", "", 1, 200, true));
            }
            equivalent(request("product-master-list", "header", prefix, "name", "asc", "invalid json", "2026-09-04", "2026-09-09", 1, 200, true));
            var full = query(request("product-master-list", "header", prefix, "name", "asc", "", "", "", 1, 3, true));
            var paged = new ArrayList<Map<String, ?>>();
            for (int page = 1; page <= 4; page++) paged.addAll(query(request("product-master-list", "header", prefix, "name", "asc", "", "", "", page, 3, false)).rows());
            assertThat(paged).containsExactlyElementsOf(full.rows());
            assertThat(paged.stream().map(row -> row.get("id")).distinct()).hasSize(values.size());
        } finally { jdbc.update("DELETE FROM md_product WHERE code LIKE ?", prefix + "%"); }
    }

    @Test
    void equalSortValuesHaveStableUniqueOrderAndListReadsCannotModifyInventory() throws Exception {
        var prefix = "A198-TIES-";
        try {
            for (int i = 0; i < 13; i++) product(prefix + i, "same", LocalDateTime.of(2026, 9, 1, 12, 0));
            var before = jdbc.queryForObject("SELECT COALESCE(jsonb_agg(b ORDER BY id),'[]')::text FROM inv_stock_balance b", String.class);
            var first = query(request("product-master-list", "header", prefix, "name", "desc", "", "", "", 1, 5, true));
            var repeat = query(request("product-master-list", "header", prefix, "name", "desc", "", "", "", 1, 5, true));
            assertThat(repeat.rows()).containsExactlyElementsOf(first.rows());
            var pages = new ArrayList<Map<String, ?>>();
            for (int page = 1; page <= 3; page++) pages.addAll(query(request("product-master-list", "header", prefix, "name", "desc", "", "", "", page, 5, false)).rows());
            assertThat(pages).containsExactlyElementsOf(first.rows());
            assertThat(jdbc.queryForObject("SELECT COALESCE(jsonb_agg(b ORDER BY id),'[]')::text FROM inv_stock_balance b", String.class)).isEqualTo(before);
        } finally { jdbc.update("DELETE FROM md_product WHERE code LIKE ?", prefix + "%"); }
    }

    @Test
    void productExportUsesTheWholeFilteredSetBeyondOneThousandAndKeepsSixDecimalPrices() throws Exception {
        var prefix = "000A211-EXPORT-";
        try {
            jdbc.update("""
                INSERT INTO md_product (id, code, name, unit, unit_id, product_category_id,
                    purchase_price, cost_price, min_sale_price, default_supplier_code)
                SELECT gen_random_uuid(), ? || lpad(n::text, 6, '0'),
                    CASE WHEN n <= 1005 THEN '导出选中' ELSE '导出排除' END, '件', ?, ?,
                    0.123456, 999999999999.999999, 0.000001, '000007'
                FROM generate_series(1, 1010) n
                """, prefix, unit, category);
            var filter = mapper.writeValueAsString(Map.of("name", Map.of("operator", "等于", "value", "导出选中")));
            var page = query(request("product-master-list", "header", prefix, "code", "desc", filter, "", "", 1, 20, false));
            assertThat(page.rows()).hasSize(20);
            assertThat(page.total()).isEqualTo(1005);
            var exported = query(request("product-master-list", "header", prefix, "code", "desc", filter, "", "", 1, 1000, true));
            assertThat(exported.rows()).hasSize(1005);
            assertThat(exported.total()).isEqualTo(1005);
            assertThat(jdbc.lastSql).doesNotContain("LIMIT ? OFFSET ?");
            assertThat(exported.rows().getFirst().get("code")).isEqualTo(prefix + "001005");
            assertThat(exported.rows().getLast().get("code")).isEqualTo(prefix + "000001");
            assertThat(exported.rows()).allSatisfy(row -> assertThat(new LinkedHashMap<String, Object>(row))
                .containsEntry("name", "导出选中").containsEntry("purchasePrice", "0.123456")
                .containsEntry("costPrice", "999999999999.999999").containsEntry("minSalePrice", "0.000001")
                .containsEntry("defaultSupplierCode", "000007"));
            assertThat(query(request("product-master-list", "header", prefix + "absent", "code", "asc", filter, "", "", 1, 1000, true)).rows()).isEmpty();
        } finally { jdbc.update("DELETE FROM md_product WHERE code LIKE ?", prefix + "%"); }
    }

    @Test
    void inventoryLowStockUsesTheActualWarehouseSettingAndPreservesScopeAndMissingBalance() {
        var code = "A211-STOCK-" + UUID.randomUUID().toString().substring(0, 8);
        product(code, code, LocalDateTime.of(2026, 10, 4, 12, 0));
        var productId = jdbc.queryForObject("SELECT id FROM md_product WHERE code = ?", UUID.class, code);
        var scope = jdbc.queryForObject("SELECT id FROM sys_account_set WHERE code = 'BLD-TEST'", UUID.class);
        var otherWarehouse = jdbc.queryForObject("SELECT id FROM md_warehouse WHERE id <> ? ORDER BY code LIMIT 1", UUID.class, warehouse);
        try {
            jdbc.update("INSERT INTO inv_safety_stock_setting(product_id, warehouse_id, safety_qty) VALUES (?, ?, 20), (?, ?, 100)",
                productId, warehouse, productId, otherWarehouse);
            // Existing stock-alert semantics exclude settings without a balance.
            assertThat(query(request("stock-alert-list", "header", code, "", "asc", "", "", "", 1, 20, true)).rows()).isEmpty();
            jdbc.update("""
                INSERT INTO inv_stock_balance(product_id, warehouse_id, account_set_id, qty_on_hand, qty_available)
                VALUES (?, ?, ?, 50, 50), (?, ?, ?, 50, 50), (?, ?, ?, 1, 1)
                """, productId, warehouse, scope, productId, otherWarehouse, scope, productId, warehouse, UUID.randomUUID());
            var before = jdbc.queryForObject("SELECT jsonb_agg(b ORDER BY id)::text FROM inv_stock_balance b WHERE product_id = ?", String.class, productId);
            var inventory = query(request("inventory-query-list", "header", code, "", "asc", "", "", "", 1, 20, true));
            assertThat(inventory.rows()).hasSize(2);
            assertThat(inventory.rows().stream().map(row -> String.valueOf(row.get("status"))).toList()).containsExactlyInAnyOrder("正常", "低库存");
            var alerts = query(request("stock-alert-list", "header", code, "", "asc", "", "", "", 1, 20, true));
            assertThat(alerts.rows()).hasSize(1);
            assertThat(new LinkedHashMap<String, Object>(alerts.rows().getFirst())).containsEntry("diffQty", "50").containsEntry("status", "低于安全库存");
            jdbc.update("UPDATE inv_safety_stock_setting SET safety_qty = 100 WHERE product_id = ? AND warehouse_id = ?", productId, warehouse);
            assertThat(query(request("inventory-query-list", "header", code, "", "asc", "", "", "", 1, 20, true)).rows())
                .hasSize(2).allSatisfy(row -> assertThat(row.get("status")).isEqualTo("低库存"));
            assertThat(query(request("stock-alert-list", "header", code, "", "asc", "", "", "", 1, 20, true)).rows()).hasSize(2);
            jdbc.update("UPDATE inv_safety_stock_setting SET safety_qty = 50 WHERE product_id = ? AND warehouse_id = ?", productId, warehouse);
            assertThat(query(request("stock-alert-list", "header", code, "", "asc", "", "", "", 1, 20, true)).rows()).hasSize(1);
            jdbc.update("UPDATE inv_safety_stock_setting SET safety_qty = 0, max_qty = 40 WHERE product_id = ? AND warehouse_id = ?", productId, warehouse);
            assertThat(query(request("inventory-query-list", "header", code, "", "asc", "", "", "", 1, 20, true)).rows())
                .hasSize(2).extracting(row -> String.valueOf(row.get("status"))).containsExactlyInAnyOrder("高库存", "低库存");
            assertThat(query(request("stock-alert-list", "header", code, "", "asc", "", "", "", 1, 20, true)).rows())
                .hasSize(2).extracting(row -> String.valueOf(row.get("status"))).containsExactlyInAnyOrder("高于库存上限", "低于安全库存");
            jdbc.update("DELETE FROM inv_safety_stock_setting WHERE product_id = ? AND warehouse_id = ?", productId, warehouse);
            assertThat(query(request("inventory-query-list", "header", code, "", "asc", "", "", "", 1, 20, true)).rows())
                .hasSize(2).extracting(row -> String.valueOf(row.get("status"))).containsExactlyInAnyOrder("正常", "低库存");
            assertThat(jdbc.queryForObject("SELECT jsonb_agg(b ORDER BY id)::text FROM inv_stock_balance b WHERE product_id = ?", String.class, productId)).isEqualTo(before);
        } finally {
            jdbc.update("DELETE FROM inv_safety_stock_setting WHERE product_id = ?", productId);
            jdbc.update("DELETE FROM inv_stock_balance WHERE product_id = ?", productId);
            jdbc.update("DELETE FROM md_product WHERE id = ?", productId);
        }
    }

    @Test
    void tenAndFiftyThousandRowsKeepPageReadsBoundedAndMeasured() throws Exception {
        var prefix = "A198-SCALE-";
        try {
            for (int scale : List.of(10000, 50000)) {
                var from = scale == 10000 ? 1 : 10001;
                jdbc.update("INSERT INTO md_product(id,code,name,unit,unit_id,product_category_id,default_warehouse_id) SELECT gen_random_uuid(),? || lpad(n::text,6,'0'),'同一名称','件',?,?,? FROM generate_series(?,?) n", prefix, unit, category, warehouse, from, scale);
                var request = request("product-master-list", "header", prefix, "name", "asc", "", "", "", 2, 200, false);
                query(request); // Warm-up is separate from the recorded three samples.
                var times = new ArrayList<Long>();
                for (int i = 0; i < 3; i++) {
                    var start = System.nanoTime(); var result = query(request); var ms = (System.nanoTime() - start) / 1_000_000;
                    times.add(ms); assertThat(result.total()).isEqualTo(scale); assertThat(result.rows()).hasSize(200);
                    assertThat(jdbc.lastReturnedRows).isEqualTo(200);
                }
                System.out.println("A198_SCALE " + scale + " rows, page=200, milliseconds=" + times);
                assertThat(times).allMatch(ms -> ms <= 2000);
            }
        } finally { jdbc.update("DELETE FROM md_product WHERE code LIKE ?", prefix + "%"); }
    }

    @Test
    void detailFallbackAndTenantConnectionsKeepTheirOriginalBoundaries() {
        var detailRequest = request("sales-quote-form-list", "detail", "", "", "asc", "", "", "", 1, 200, false);
        assertThat(query(detailRequest).rows()).hasSize(4).allSatisfy(row -> assertThat(row).containsKey("lineNo"));
        var missing = request("sales-quote-form-list", "detail", "nonexistent A198", "", "asc", "", "", "", 1, 200, false);
        assertThat(query(missing).rows()).isEmpty();
        var transaction = new org.springframework.transaction.support.TransactionTemplate(new org.springframework.jdbc.datasource.DataSourceTransactionManager(jdbc.getDataSource()));
        transaction.execute(status -> {
            jdbc.update("DELETE FROM sales_quote_line");
            assertThat(query(detailRequest).rows()).hasSize(2).allSatisfy(row -> assertThat(row).doesNotContainKey("lineNo"));
            status.setRollbackOnly(); return null;
        });
        assertThat(query(detailRequest).rows()).hasSize(4);
        var empty = schema + "_empty";
        admin.execute("CREATE SCHEMA " + empty);
        try {
            for (var table : List.of("md_product", "md_unit", "md_product_category", "md_warehouse", "md_supplier", "md_production_department", "inv_stock_balance", "inv_safety_stock_setting"))
                admin.execute("CREATE TABLE " + empty + "." + table + " (LIKE " + schema + "." + table + " INCLUDING ALL)");
            var dataSource = new DriverManagerDataSource(System.getenv("JDY_DB_URL"), System.getenv("JDY_DB_USERNAME"), System.getenv("JDY_DB_PASSWORD"));
            var properties = new Properties(); properties.setProperty("options", "-c search_path=" + empty + ",pg_catalog"); dataSource.setConnectionProperties(properties);
            var isolated = new StubListSeedRowsProvider(new JdbcTemplate(dataSource), new TenantDataScopeService(null) {
                @Override public String currentScopeId(String namespace) { return "00000000-0000-0000-0000-000000000001"; }
            });
            for (var key : List.of("product-master-list", "inventory-query-list")) {
                var request = request(key,"header","","","asc","","","",1,200,false);
                assertThat(isolated.queryPage(request,registry.contractFor(key,"header"),support).total()).isZero();
            }
        } finally { admin.execute("DROP SCHEMA " + empty + " CASCADE"); }
    }

    private void businessFixtures() {
        var products = jdbc.queryForList("SELECT id FROM md_product ORDER BY code", UUID.class);
        var customer = jdbc.queryForObject("SELECT id FROM md_customer ORDER BY code LIMIT 1", UUID.class);
        var supplier = jdbc.queryForObject("SELECT id FROM md_supplier ORDER BY code LIMIT 1", UUID.class);
        var tables = List.of("md_employee", "md_financial_account", "prod_bom", "sales_quote", "sales_order", "delivery_notice", "sales_out", "sales_return",
            "purchase_order", "purchase_in", "purchase_return", "purchase_requisition", "purchase_plan", "other_stock_in", "other_stock_out", "stock_transfer",
            "stock_count", "stock_count_gain", "stock_count_loss", "ar_receivable", "ap_payable", "ar_receipt", "ap_payment", "production_plan", "production_task",
            "production_material_issue", "production_completion", "outsourcing_surface_process", "outsourcing_work_order", "outsourcing_material_issue", "outsourcing_receipt", "outsourcing_return", "outsourcing_scrap");
        var lineParents = new LinkedHashMap<String, String>();
        for (var table : List.of("sales_quote", "sales_order", "delivery_notice", "sales_out", "sales_return", "purchase_order", "purchase_in", "purchase_return",
            "purchase_requisition", "purchase_plan", "other_stock_in", "other_stock_out", "stock_transfer", "stock_count", "stock_count_gain", "stock_count_loss",
            "production_plan", "production_material_issue", "production_completion", "outsourcing_work_order", "outsourcing_material_issue", "outsourcing_receipt", "outsourcing_return", "outsourcing_scrap")) lineParents.put(table + "_line", table);
        for (int batch = 1; batch <= 2; batch++) {
            var identities = new LinkedHashMap<String, UUID>();
            for (var table : tables) identities.put(table, UUID.randomUUID());
            var common = new LinkedHashMap<String, Object>();
            common.put("product_id", products.get(batch - 1)); common.put("customer_id", customer); common.put("supplier_id", supplier);
            common.put("warehouse_id", warehouse); common.put("source_warehouse_id", warehouse); common.put("target_warehouse_id", warehouse);
            common.put("bom_id", identities.get("prod_bom")); common.put("task_id", identities.get("production_task")); common.put("plan_id", identities.get("production_plan"));
            common.put("source_plan_id", identities.get("production_plan")); common.put("source_work_order_id", identities.get("outsourcing_work_order"));
            common.put("source_receipt_id", identities.get("outsourcing_receipt")); common.put("source_requisition_id", identities.get("purchase_requisition"));
            common.put("source_requisition_no", "A198-" + batch + "-purchase_requisition"); common.put("source_bill_id", identities.get("stock_count"));
            common.put("receipt_id", identities.get("ar_receipt")); common.put("payment_id", identities.get("ap_payment"));
            common.put("receivable_id", identities.get("ar_receivable")); common.put("payable_id", identities.get("ap_payable"));
            common.put("audit_status", "AUDITED"); common.put("currency", "CNY"); common.put("account_type", "CASH");
            for (var table : tables) {
                var values = new LinkedHashMap<>(common); values.put("id", identities.get(table));
                values.put("code", "A198-" + batch + "-" + table); values.put("bill_no", "A198-" + batch + "-" + table);
                values.put("name", "A198 " + batch + " " + table);
                values.put("party_id", table.equals("ap_payment") ? supplier : customer);
                if (List.of("production_plan", "purchase_order", "purchase_in", "purchase_return").contains(table)) values.put("status", "AUDITED");
                insertFixture(table, values);
            }
            for (var entry : lineParents.entrySet()) for (int line = 1; line <= 2; line++) {
                var parent = entry.getValue(); var values = new LinkedHashMap<>(common);
                values.put("id", UUID.randomUUID()); values.put("line_no", line); values.put("product_id", products.get(line - 1));
                for (var owner : List.of("bill_id", "order_id", "quote_id", "requisition_id", "plan_id", "issue_id", "completion_id", "work_order_id", "receipt_id", "return_id", "scrap_id")) values.put(owner, identities.get(parent));
                values.put("product_code_snapshot", "A198-P" + line); values.put("product_name_snapshot", "A198 产品 " + line);
                insertFixture(entry.getKey(), values);
            }
            insertFixture("prod_bom_line", Map.of("bom_id",identities.get("prod_bom"),"line_no",1,"material_id",products.getLast(),"issue_warehouse_id",warehouse));
        }
        jdbc.update("INSERT INTO inv_safety_stock_setting(product_id,warehouse_id,safety_qty) SELECT DISTINCT product_id,warehouse_id,100000 FROM inv_stock_balance ON CONFLICT(product_id,warehouse_id) DO UPDATE SET safety_qty=100000,max_qty=200000");
    }

    private void insertFixture(String table, Map<String, Object> supplied) {
        // This helper writes only the generated test schema: required-column
        // defaults do not bypass any production service or original schema.
        assertThat(table).matches("[a-z0-9_]+");
        var columns = jdbc.queryForList("SELECT column_name,data_type,is_nullable,column_default FROM information_schema.columns WHERE table_schema=? AND table_name=? ORDER BY ordinal_position", schema, table);
        assertThat(columns).as(table).isNotEmpty();
        var names = new ArrayList<String>(); var values = new ArrayList<Object>();
        for (var column : columns) {
            var name = column.get("column_name").toString(); Object value = supplied.get(name);
            if (value == null && column.get("column_default") == null && "NO".equals(column.get("is_nullable"))) {
                value = switch (column.get("data_type").toString()) {
                    case "uuid" -> UUID.randomUUID();
                    case "integer", "bigint", "smallint" -> 1;
                    case "numeric" -> new java.math.BigDecimal("10");
                    case "date" -> java.time.LocalDate.of(2026,9,1);
                    case "boolean" -> true;
                    default -> "A198 fixture";
                };
            }
            if (value != null) { names.add("\"" + name + "\""); values.add(value); }
        }
        jdbc.update("INSERT INTO " + table + " (" + String.join(",", names) + ") VALUES (" + String.join(",", java.util.Collections.nCopies(names.size(), "?")) + ")", values.toArray());
    }

    private void product(String code, String name, LocalDateTime updated) {
        jdbc.update("INSERT INTO md_product(id,code,name,unit,unit_id,product_category_id,default_warehouse_id,updated_at) VALUES (?,?,?,'件',?,?,?,?)", UUID.randomUUID(), code, name, unit, category, warehouse, updated);
    }
    private ListQueryResult query(ListQueryRequest request) { return provider.queryPage(request, registry.contractFor(request.listKey(), request.view()), support); }
    private void equivalent(ListQueryRequest request) throws Exception {
        var contract = registry.contractFor(request.listKey(), request.view());
        var expected = provider.seedRows(request.listKey(), request.view(), request.pageSize()).stream()
            .filter(row -> support.matchesKeywordTokens(row, contract.keywordFields(), support.keywordTokens(request.keyword())))
            .filter(row -> support.matchesDateRange(row, contract.dateField(), request.dateFrom(), request.dateTo()))
            .filter(row -> support.matchesColumnFilters(row, support.columnFilters(request)))
            .sorted(support.comparator(request.sortField(), request.sortOrder())).toList();
        var result = query(request);
        assertThat(result.total()).isEqualTo(expected.size());
        // Sorting ties may gain a stable unique key, but the filtered rows and
        // every distinct sort value must remain identical to the old comparator.
        assertThat(canonical(result.rows())).containsExactlyElementsOf(canonical(expected));
        assertThat(result.rows().stream().map(row -> String.valueOf(row.getOrDefault(request.sortField(), null))).toList())
            .containsExactlyElementsOf(expected.stream().map(row -> String.valueOf(row.getOrDefault(request.sortField(), null))).toList());
    }
    private List<String> canonical(List<Map<String, ?>> rows) throws Exception {
        var values = new ArrayList<String>();
        for (var row : rows) values.add(mapper.writeValueAsString(new java.util.TreeMap<>(row)));
        values.sort(Comparator.naturalOrder()); return values;
    }
    private ListQueryRequest request(String key, String view, String keyword, String sort, String direction, String filters, String from, String to, int page, int size, boolean export) {
        return new ListQueryRequest(key,keyword,"",page,size,view,sort,direction,filters,"","","","","","current",from,to,export);
    }
    private static class CountingJdbc extends JdbcTemplate {
        int lastReturnedRows; String lastSql;
        CountingJdbc(DriverManagerDataSource dataSource) { super(dataSource); }
        @Override public List<Map<String, Object>> queryForList(String sql, Object... args) {
            var rows = super.queryForList(sql,args); lastSql = sql; lastReturnedRows = rows.size(); return rows;
        }
    }
    private static final List<String> KEYS = List.of(
        "ap-payable-list",
        "ap-payment-form-list",
        "ar-receipt-form-list",
        "ar-receivable-list",
        "bom-list",
        "customer-master-list",
        "delivery-notice-form-list",
        "employee-master-list",
        "employee-master-selector",
        "financial-account-master-list",
        "financial-account-master-selector",
        "inventory-query-list",
        "kit-analysis-list",
        "material-issue-form-list",
        "material-issue-list",
        "other-in-form-list",
        "other-in-list",
        "other-out-form-list",
        "other-out-list",
        "outsourcing-issue-list",
        "outsourcing-receipt-list",
        "outsourcing-return-list",
        "outsourcing-scrap-list",
        "outsourcing-surface-list",
        "outsourcing-work-order-list",
        "payable-list",
        "product-category-list",
        "product-in-form-list",
        "product-in-list",
        "product-master-list",
        "product-name-list",
        "production-department-list",
        "production-plan-list",
        "production-task-form-list",
        "production-task-list",
        "purchase-in-form-list",
        "purchase-in-list",
        "purchase-order-form-list",
        "purchase-plan-list",
        "purchase-requisition-list",
        "purchase-return-form-list",
        "purchase-return-list",
        "purchase-summary-report",
        "receivable-list",
        "role-list",
        "sales-out-form-list",
        "sales-out-list",
        "sales-quote-form-list",
        "sales-return-form-list",
        "stock-alert-list",
        "stock-count-form-list",
        "stock-count-gain-form-list",
        "stock-count-gain-list",
        "stock-count-list",
        "stock-count-loss-form-list",
        "stock-count-loss-list",
        "stock-transfer-form-list",
        "stock-transfer-list",
        "supplier-master-list",
        "supplier-master-selector",
        "task-track-report",
        "unit-master-list",
        "user-role-list",
        "warehouse-master-list",
        "warehouse-master-selector"
    );
}
