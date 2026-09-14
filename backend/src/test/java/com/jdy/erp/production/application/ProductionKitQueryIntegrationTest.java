package com.jdy.erp.production.application;

import static org.assertj.core.api.Assertions.assertThat;
import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
import java.util.Properties;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

class ProductionKitQueryIntegrationTest {
    private final String schema = "a197_" + UUID.randomUUID().toString().replace("-", "");
    private final UUID scope = UUID.randomUUID();
    private JdbcTemplate admin;
    private JdbcTemplate jdbc;
    private UUID warehouse;
    private UUID material;
    private UUID finished;
    private UUID bom;
    private UUID plan;

    @BeforeEach
    void prepare() {
        var url = System.getenv("JDY_DB_URL");
        assertThat(url).matches("jdbc:postgresql://127\\.0\\.0\\.1:25432/jdy_a196_[a-z0-9_]+");
        var dataSource = new DriverManagerDataSource(url, System.getenv("JDY_DB_USERNAME"), System.getenv("JDY_DB_PASSWORD"));
        admin = new JdbcTemplate(dataSource);
        admin.execute("CREATE SCHEMA " + schema);
        for (var table : List.of("md_product", "md_warehouse", "prod_bom", "prod_bom_line", "production_plan", "production_plan_line", "inv_stock_balance")) {
            admin.execute("CREATE TABLE " + schema + "." + table + " (LIKE public." + table + " INCLUDING ALL)");
        }
        var properties = new Properties();
        properties.setProperty("options", "-c search_path=" + schema + ",pg_catalog");
        var scoped = new DriverManagerDataSource(url, System.getenv("JDY_DB_USERNAME"), System.getenv("JDY_DB_PASSWORD"));
        scoped.setConnectionProperties(properties);
        jdbc = new JdbcTemplate(scoped);
        warehouse = warehouse("W1", true, "AUDITED");
        material = product("M1", "件");
        finished = product("F1", "台");
        jdbc.update("UPDATE md_product SET default_warehouse_id=? WHERE id=?", warehouse, material);
        bom = bom("B1", finished);
        plan = plan("P1", "AUDITED");
    }

    @AfterEach
    void cleanup() { if (admin != null) admin.execute("DROP SCHEMA IF EXISTS " + schema + " CASCADE"); }

    @Test
    void mergesTwoProductsAndPreservesListDetailQuantitiesWithoutChangingStock() {
        line(bom, 1, material, warehouse, "8", "0", "0");
        planLine(plan, 1, bom, finished, "1");
        var otherFinished = product("F2", "台");
        var otherBom = bom("B2", otherFinished);
        line(otherBom, 1, material, warehouse, "8", "0", "0");
        planLine(plan, 2, otherBom, otherFinished, "1");
        stock(material, warehouse, scope, "10");
        var before = jdbc.queryForObject("SELECT jsonb_agg(b ORDER BY id)::text FROM inv_stock_balance b", String.class);
        var detail = rows("P1", false);
        assertThat(detail).hasSize(1);
        quantities(detail.getFirst(), "16", "10", "6");
        assertThat(detail.getFirst()).containsEntry("productCode", "F1、F2").containsEntry("bomCode", "B1、B2").containsEntry("status", "缺料");
        var list = rows(null, true);
        assertThat(list).hasSize(1);
        quantities(list.getFirst(), "16", "10", "6");
        assertThat(list.getFirst().get("id")).isEqualTo(detail.getFirst().get("id"));
        assertThat(jdbc.queryForObject("SELECT jsonb_agg(b ORDER BY id)::text FROM inv_stock_balance b", String.class)).isEqualTo(before);
    }

    @Test
    void mergesRepeatedBomLinesAfterApplyingEachFixedAndProportionalLoss() {
        line(bom, 1, material, warehouse, "2", "1", "10");
        line(bom, 2, material, warehouse, "2", "2", "0");
        planLine(plan, 1, bom, finished, "5");
        stock(material, warehouse, scope, "20");
        quantities(rows("P1", false).getFirst(), "24", "20", "4");
        jdbc.update("UPDATE inv_stock_balance SET qty_on_hand=30,qty_available=30");
        quantities(rows("P1", false).getFirst(), "24", "30", "0");
        assertThat(rows("P1", false).getFirst()).containsEntry("status", "齐套");
    }

    @Test
    void separatesWarehousesAndUsesDefaultWithoutBorrowingInvalidOrOtherScopeStock() {
        var otherWarehouse = warehouse("W2", true, "AUDITED");
        var disabled = warehouse("WD", false, "AUDITED");
        var draft = warehouse("WX", true, "DRAFT");
        line(bom, 1, material, null, "8", "0", "0");
        line(bom, 2, material, otherWarehouse, "8", "0", "0");
        line(bom, 3, material, disabled, "8", "0", "0");
        line(bom, 4, material, draft, "8", "0", "0");
        planLine(plan, 1, bom, finished, "1");
        stock(material, warehouse, scope, "10");
        stock(material, otherWarehouse, scope, "3");
        stock(material, disabled, scope, "100");
        stock(material, draft, scope, "100");
        stock(material, warehouse, UUID.randomUUID(), "100");
        var rows = rows("P1", false);
        assertThat(rows).hasSize(4);
        quantities(at(rows, "W1"), "8", "10", "0");
        quantities(at(rows, "W2"), "8", "3", "5");
        quantities(at(rows, "WD"), "8", "0", "8");
        quantities(at(rows, "WX"), "8", "0", "8");
    }

    @Test
    void plansAreIndependentAndOnlyListExcludesDrafts() {
        line(bom, 1, material, warehouse, "8", "0", "0");
        planLine(plan, 1, bom, finished, "1");
        var second = plan("P2", "AUDITED");
        planLine(second, 1, bom, finished, "1");
        var draft = plan("P3", "DRAFT");
        planLine(draft, 1, bom, finished, "1");
        stock(material, warehouse, scope, "10");
        assertThat(rows(null, true)).hasSize(2).allSatisfy(row -> quantities(row, "8", "10", "0"));
        quantities(rows("P3", false).getFirst(), "8", "10", "0");
        assertThat(rows("missing", false)).isEmpty();
    }

    @Test
    void missingWarehouseCannotUseStockAndDifferentMaterialsKeepTheirUnits() {
        jdbc.update("UPDATE md_product SET default_warehouse_id=NULL WHERE id=?", material);
        var otherMaterial = product("M2", "kg");
        line(bom, 1, material, null, "8", "0", "0");
        line(bom, 2, otherMaterial, warehouse, "2.5", "0", "0");
        planLine(plan, 1, bom, finished, "1");
        stock(material, warehouse, scope, "100");
        stock(otherMaterial, warehouse, scope, "1.5");
        var rows = rows("P1", false);
        assertThat(rows).hasSize(2);
        quantities(at(rows, ""), "8", "0", "8");
        assertThat(at(rows, "")).containsEntry("unit", "件");
        quantities(at(rows, "W1"), "2.5", "1.5", "1");
        assertThat(at(rows, "W1")).containsEntry("unit", "kg");
        // A different schema with the same table names and account scope has no access to these rows.
        var emptySchema = schema + "_empty";
        admin.execute("CREATE SCHEMA " + emptySchema);
        try {
            for (var table : List.of("md_product", "md_warehouse", "prod_bom", "prod_bom_line", "production_plan", "production_plan_line", "inv_stock_balance"))
                admin.execute("CREATE TABLE " + emptySchema + "." + table + " (LIKE " + schema + "." + table + " INCLUDING ALL)");
            var scoped = new DriverManagerDataSource(System.getenv("JDY_DB_URL"), System.getenv("JDY_DB_USERNAME"), System.getenv("JDY_DB_PASSWORD"));
            var properties = new Properties(); properties.setProperty("options", "-c search_path=" + emptySchema + ",pg_catalog"); scoped.setConnectionProperties(properties);
            assertThat(ProductionKitQuery.rows(new JdbcTemplate(scoped), scope.toString(), null, true)).isEmpty();
        } finally { admin.execute("DROP SCHEMA " + emptySchema + " CASCADE"); }
    }

    private List<Map<String, Object>> rows(String number, boolean list) { return ProductionKitQuery.rows(jdbc, scope.toString(), number, list); }
    private Map<String, Object> at(List<Map<String, Object>> rows, String warehouseCode) { return rows.stream().filter(row -> warehouseCode.equals(row.get("issueWarehouseCode"))).findFirst().orElseThrow(); }
    private void quantities(Map<String, Object> row, String required, String available, String shortage) {
        assertThat(new BigDecimal(row.get("requiredQty").toString())).isEqualByComparingTo(required);
        assertThat(new BigDecimal(row.get("availableQty").toString())).isEqualByComparingTo(available);
        assertThat(new BigDecimal(row.get("shortageQty").toString())).isEqualByComparingTo(shortage);
    }
    private UUID warehouse(String code, boolean enabled, String audit) {
        var id = UUID.randomUUID(); jdbc.update("INSERT INTO md_warehouse(id,code,name,enabled,audit_status) VALUES (?,?,?,?,?)", id, code, code, enabled, audit); return id;
    }
    private UUID product(String code, String unit) {
        var id = UUID.randomUUID(); jdbc.update("INSERT INTO md_product(id,code,name,unit,unit_id,product_category_id) VALUES (?,?,?,?,?,?)", id, code, code, unit, UUID.randomUUID(), UUID.randomUUID()); return id;
    }
    private UUID bom(String code, UUID product) {
        var id = UUID.randomUUID(); jdbc.update("INSERT INTO prod_bom(id,code,product_id) VALUES (?,?,?)", id, code, product); return id;
    }
    private UUID plan(String no, String status) {
        var id = UUID.randomUUID(); jdbc.update("INSERT INTO production_plan(id,bill_no,bom_id,product_id,warehouse_id,planned_qty,status) VALUES (?,?,?,?,?,1,?)", id, no, bom, finished, warehouse, status); return id;
    }
    private void planLine(UUID planId, int number, UUID bomId, UUID productId, String qty) {
        jdbc.update("INSERT INTO production_plan_line(plan_id,line_no,bom_id,product_id,product_code_snapshot,product_name_snapshot,warehouse_id,bom_code_snapshot,bom_version_no,planned_qty) SELECT ?,?,?,?,code,name,?,'fixture',1,? FROM md_product WHERE id=?", planId, number, bomId, productId, warehouse, new BigDecimal(qty), productId);
    }
    private void line(UUID bomId, int number, UUID productId, UUID issueWarehouse, String qty, String fixed, String loss) {
        jdbc.update("INSERT INTO prod_bom_line(bom_id,line_no,material_id,qty,unit_qty,issue_warehouse_id,fixed_loss_qty,loss_rate) VALUES (?,?,?,?,?,?,?,?)", bomId, number, productId, new BigDecimal(qty), new BigDecimal(qty), issueWarehouse, new BigDecimal(fixed), new BigDecimal(loss));
    }
    private void stock(UUID product, UUID warehouseId, UUID account, String qty) {
        jdbc.update("INSERT INTO inv_stock_balance(product_id,warehouse_id,account_set_id,qty_on_hand,qty_available) VALUES (?,?,?,?,?)", product, warehouseId, account, new BigDecimal(qty), new BigDecimal(qty));
    }
}
