package com.jdy.erp.production.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.jdy.erp.system.application.list.KitAnalysisListQueryAdapter;
import com.jdy.erp.system.application.list.ListQueryAdapter;
import com.jdy.erp.system.application.list.ListQueryContractRegistry;
import com.jdy.erp.system.application.list.ListQueryRequest;
import com.jdy.erp.system.application.list.ListQueryResult;
import com.jdy.erp.system.application.list.ListQuerySupport;
import com.jdy.erp.system.application.list.StubListSeedRowsProvider;
import com.jdy.erp.system.tenant.TenantDataScopeService;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Properties;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.aop.framework.ProxyFactory;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.transaction.annotation.AnnotationTransactionAttributeSource;
import org.springframework.transaction.interceptor.TransactionInterceptor;
import org.springframework.web.server.ResponseStatusException;

/** Real PostgreSQL query tests; mutation-chain acceptance is covered by the A218 tenant scenario. */
class ProductionTaskKitQueryIntegrationTest {
    private static final List<String> TABLES = List.of("md_product", "md_warehouse", "prod_bom", "prod_bom_line",
        "production_plan", "production_plan_line", "production_task", "production_task_material_snapshot", "inv_stock_balance");
    private final String schema = "a218_" + UUID.randomUUID().toString().replace("-", "");
    private final UUID scope = UUID.randomUUID();
    private final ListQuerySupport support = new ListQuerySupport(new ObjectMapper());
    private final ListQueryContractRegistry registry = new ListQueryContractRegistry();
    private JdbcTemplate admin;
    private ObservingJdbc jdbc;
    private ListQueryAdapter adapter;
    private StubListSeedRowsProvider provider;
    private UUID warehouse, material, finished, bom, task, plan, planLine;

    @BeforeEach
    void prepare() {
        var url = System.getenv("JDY_DB_URL");
        assertThat(url).matches("jdbc:postgresql://127\\.0\\.0\\.1:25432/jdy_a196_[a-z0-9_]+");
        admin = new JdbcTemplate(new DriverManagerDataSource(url, System.getenv("JDY_DB_USERNAME"), System.getenv("JDY_DB_PASSWORD")));
        admin.execute("CREATE SCHEMA " + schema);
        cloneTables(schema);
        var dataSource = dataSource(schema);
        jdbc = new ObservingJdbc(dataSource);
        var scopes = new TenantDataScopeService(null) {
            @Override public String currentScopeId(String namespace) { return scope.toString(); }
        };
        provider = new StubListSeedRowsProvider(jdbc, scopes);
        var proxy = new ProxyFactory(new KitAnalysisListQueryAdapter(jdbc, scopes));
        proxy.addAdvice(new TransactionInterceptor(new DataSourceTransactionManager(dataSource), new AnnotationTransactionAttributeSource()));
        adapter = (ListQueryAdapter) proxy.getProxy();
        warehouse = warehouse("W1", true, "AUDITED");
        material = product("M1", "件");
        finished = product("F1", "台");
        jdbc.update("UPDATE md_product SET default_warehouse_id=? WHERE id=?", warehouse, material);
        bom = UUID.randomUUID();
        jdbc.update("INSERT INTO prod_bom(id,code,product_id) VALUES (?,'B1',?)", bom, finished);
        plan = UUID.randomUUID();
        jdbc.update("INSERT INTO production_plan(id,bill_no,bom_id,product_id,warehouse_id,planned_qty,status) VALUES (?,'P1',?,?,?,1,'AUDITED')",
            plan, bom, finished, warehouse);
        planLine = UUID.randomUUID();
        jdbc.update("""
            INSERT INTO production_plan_line(id,plan_id,line_no,bom_id,product_id,product_code_snapshot,product_name_snapshot,
                product_unit_snapshot,warehouse_id,bom_code_snapshot,bom_version_no,planned_qty)
            VALUES (?,?,1,?,?,'F1','F1','台',?,'B1',1,1)
            """, planLine, plan, bom, finished, warehouse);
        task = task("T1", "PLAN_ROOT", plan, null, null);
    }

    @AfterEach
    void cleanup() {
        if (admin != null) admin.execute("DROP SCHEMA IF EXISTS " + schema + " CASCADE");
    }

    @Test
    void mergesTwoTasksOnceAndRetainsEveryFrozenSourceContribution() {
        var first = snapshot(task, 1, material, warehouse, "8", "0");
        var secondTask = task("T2", "PLAN_ROOT", plan, null, null);
        var second = snapshot(secondTask, 1, material, warehouse, "8", "0");
        stock(material, warehouse, scope, "10");
        var result = query("TASK", "header", "", "", 1, 200, false);
        assertThat(result.total()).isEqualTo(1);
        var row = result.rows().getFirst();
        quantities(row, "16", "0", "16", "10", "6");
        assertRow(row).containsEntry("groupId", group(material, warehouse)).containsEntry("id", group(material, warehouse))
            .containsEntry("taskNo", "T1、T2").containsEntry("planNo", "P1").containsEntry("status", "缺料");
        assertThat(((Number) row.get("taskCount")).intValue()).isEqualTo(2);
        assertThat(((Number) row.get("sourceCount")).intValue()).isEqualTo(2);
        var sources = query("TASK", "detail", "", filter("groupId", group(material, warehouse)), 1, 200, false).rows();
        assertThat(sources).hasSize(2);
        assertThat(sources.stream().map(source -> String.class.cast(source.get("id")))).containsExactly(first.toString(), second.toString());
        for (var source : sources) {
            assertRow(source).containsEntry("requiredQty", "8").containsEntry("netIssuedQty", "0").containsEntry("unissuedQty", "8")
                .containsEntry("planLineNo", 1).containsEntry("bomVersionNo", 1).containsEntry("sourceLineNo", 1);
            assertThat(source).doesNotContainKeys("availableQty", "shortageQty");
        }
    }

    @Test
    void zeroUnissuedRemainsVisibleAndTaskSetsAndCompletedQtyAreNotDeductedAgain() {
        snapshot(task, 1, material, warehouse, "10", "10");
        jdbc.update("UPDATE production_task SET qty=5,issued_qty=5,completed_qty=2 WHERE id=?", task);
        quantities(header(), "10", "10", "0", "0", "0");
        assertRow(header()).containsEntry("status", "齐套");
        // Simulate persisted net facts only; production write-chain tests verify how these facts are posted.
        jdbc.update("UPDATE production_task_material_snapshot SET issued_qty=8 WHERE task_id=?", task);
        stock(material, warehouse, scope, "2");
        quantities(header(), "10", "8", "2", "2", "0");
        jdbc.update("UPDATE inv_stock_balance SET qty_on_hand=0,qty_available=0 WHERE account_set_id=?", scope);
        quantities(header(), "10", "8", "2", "0", "2");
        jdbc.update("UPDATE production_task_material_snapshot SET issued_qty=10 WHERE task_id=?", task);
        quantities(header(), "10", "10", "0", "0", "0");
    }

    @Test
    void repeatedMaterialLinesAreSeparateSourcesAndDoNotRepeatStock() {
        snapshot(task, 1, material, warehouse, "5", "5");
        snapshot(task, 2, material, warehouse, "7", "2");
        stock(material, warehouse, scope, "3");
        quantities(header(), "12", "7", "5", "3", "2");
        var rows = query("TASK", "detail", "", "", 1, 200, false).rows();
        assertThat(rows).hasSize(2);
        assertRow(rows.get(0)).containsEntry("unissuedQty", "0");
        assertRow(rows.get(1)).containsEntry("unissuedQty", "5");
    }

    @Test
    void warehousesNullAndInactiveStockStaySeparatedAndOtherScopeStockIsIgnored() {
        var secondWarehouse = warehouse("W2", true, "AUDITED");
        var disabled = warehouse("WD", false, "AUDITED");
        var draft = warehouse("WX", true, "DRAFT");
        snapshot(task, 1, material, warehouse, "8", "0");
        snapshot(task, 2, material, secondWarehouse, "8", "0");
        snapshot(task, 3, material, disabled, "8", "0");
        snapshot(task, 4, material, draft, "8", "0");
        snapshot(task, 5, material, null, "8", "0");
        stock(material, warehouse, scope, "10");
        stock(material, secondWarehouse, scope, "3");
        stock(material, disabled, scope, "100");
        stock(material, draft, scope, "100");
        stock(material, warehouse, UUID.randomUUID(), "100");
        var rows = query("TASK", "header", "", "", 1, 200, false).rows();
        assertThat(rows).hasSize(5);
        quantities(at(rows, warehouse), "8", "0", "8", "10", "0");
        quantities(at(rows, secondWarehouse), "8", "0", "8", "3", "5");
        for (var row : List.of(at(rows, disabled), at(rows, draft), at(rows, null))) quantities(row, "8", "0", "8", "0", "8");
    }

    @Test
    void currentBomAndDefaultWarehouseChangesCannotRewriteFrozenTaskDemand() {
        snapshot(task, 1, material, warehouse, "8.1256", "1.0001");
        jdbc.update("INSERT INTO prod_bom_line(bom_id,line_no,material_id,qty,unit_qty,issue_warehouse_id) VALUES (?,1,?,80,80,?)",
            bom, material, warehouse);
        var replacement = warehouse("NEW", true, "AUDITED");
        jdbc.update("UPDATE prod_bom_line SET qty=99,unit_qty=99,issue_warehouse_id=?", replacement);
        jdbc.update("UPDATE md_product SET default_warehouse_id=? WHERE id=?", replacement, material);
        stock(material, replacement, scope, "1000");
        quantities(header(), "8.1256", "1.0001", "7.1255", "0", "7.1255");
        assertRow(header()).containsEntry("issueWarehouseId", warehouse.toString()).containsEntry("bomCode", "B1");
        assertRow(query("PLAN", "header", "", "", 1, 200, false).rows().getFirst()).containsEntry("requiredQty", "99");
    }

    @Test
    void manualRootAndChildTasksTraceTheirActualSourcesWithoutRecursiveDuplication() {
        snapshot(task, 1, material, warehouse, "2", "0");
        var manual = task("MANUAL", "MANUAL", null, null, null);
        snapshot(manual, 1, material, warehouse, "3", "0");
        var child = task("CHILD", "BOM_CHILD", plan, task, task);
        snapshot(child, 1, material, warehouse, "4", "0");
        quantities(header(), "9", "0", "9", "0", "9");
        var rows = query("TASK", "detail", "", "", 1, 200, false).rows();
        assertThat(rows).hasSize(3);
        assertRow(rows.stream().filter(row -> "MANUAL".equals(row.get("taskNo"))).findFirst().orElseThrow())
            .containsEntry("sourceKind", "MANUAL").containsEntry("planNo", "").containsEntry("planId", null);
        assertRow(rows.stream().filter(row -> "CHILD".equals(row.get("taskNo"))).findFirst().orElseThrow())
            .containsEntry("sourceKind", "BOM_CHILD").containsEntry("sourceLevel", 1)
            .containsEntry("parentTaskNo", "T1").containsEntry("rootTaskNo", "T1");
    }

    @Test
    void onlyAuditedOpenNormalTaskHeadersEnterDemand() {
        snapshot(task, 1, material, warehouse, "8", "0");
        for (var status : List.of("DRAFT", "VOID", "REVERSED")) {
            jdbc.update("UPDATE production_task SET status=? WHERE id=?", status, task);
            assertThat(query("TASK", "header", "", "", 1, 200, false).rows()).isEmpty();
        }
        jdbc.update("UPDATE production_task SET status='AUDITED',close_status='CLOSED' WHERE id=?", task);
        assertThat(query("TASK", "header", "", "", 1, 200, false).rows()).isEmpty();
        jdbc.update("UPDATE production_task SET close_status='OPEN',frozen_status='FROZEN' WHERE id=?", task);
        assertThat(query("TASK", "header", "", "", 1, 200, false).rows()).isEmpty();
        jdbc.update("UPDATE production_task SET frozen_status='NORMAL' WHERE id=?", task);
        quantities(header(), "8", "0", "8", "0", "8");
    }

    @Test
    void closedAndFrozenLinesAreExcludedWithoutMistakingThemForMissingSnapshots() {
        var open = snapshot(task, 1, material, warehouse, "2", "0");
        var closed = snapshot(task, 2, material, warehouse, "4", "0");
        var frozen = snapshot(task, 3, material, warehouse, "8", "0");
        jdbc.update("UPDATE production_task_material_snapshot SET line_close_status='CLOSED' WHERE id=?", closed);
        jdbc.update("UPDATE production_task_material_snapshot SET line_frozen_status='FROZEN' WHERE id=?", frozen);
        quantities(header(), "2", "0", "2", "0", "2");
        assertThat(query("TASK", "detail", "", "", 1, 200, false).rows()).hasSize(1);
        jdbc.update("UPDATE production_task_material_snapshot SET line_close_status='CLOSED' WHERE id=?", open);
        assertThat(query("TASK", "header", "", "", 1, 200, false).rows()).isEmpty();
    }

    @Test
    void missingFrozenSnapshotFailsWithTaskNumberInsteadOfEmptyOrKit() {
        conflict("缺少冻结用料快照");
        jdbc.update("UPDATE production_task SET close_status='CLOSED' WHERE id=?", task);
        assertThat(query("TASK", "header", "", "", 1, 200, false).rows()).isEmpty();
    }

    @Test
    void invalidFrozenQuantitiesIncludingNanFailBeforeClampingAndFiltering() {
        snapshot(task, 1, material, warehouse, "10", "0");
        for (var values : List.of(new String[]{"-1", "0"}, new String[]{"10", "-1"}, new String[]{"10", "11"},
            new String[]{"NaN", "0"}, new String[]{"10", "NaN"})) {
            jdbc.update("UPDATE production_task_material_snapshot SET required_qty=?,issued_qty=? WHERE task_id=?",
                values[0].equals("NaN") ? Double.NaN : new BigDecimal(values[0]),
                values[1].equals("NaN") ? Double.NaN : new BigDecimal(values[1]), task);
            conflict("冻结用料或净已领数量异常");
            assertThatThrownBy(() -> query("TASK", "detail", "unmatched", "", 1, 200, true))
                .isInstanceOfSatisfying(ResponseStatusException.class, e -> assertThat(e.getStatusCode()).isEqualTo(HttpStatus.CONFLICT));
        }
    }

    @Test
    void invalidTaskQuantitiesAndInsufficientCompletedRetentionFailClosed() {
        snapshot(task, 1, material, warehouse, "10", "5");
        for (var values : List.of(new String[]{"0", "0"}, new String[]{"-1", "0"}, new String[]{"10", "-1"},
            new String[]{"10", "11"}, new String[]{"10", "6"})) {
            jdbc.update("UPDATE production_task SET qty=?,completed_qty=? WHERE id=?", new BigDecimal(values[0]), new BigDecimal(values[1]), task);
            conflict("冻结用料或净已领数量异常");
        }
    }

    @Test
    void oneMaterialWithIncompatibleFrozenUnitsCannotBeAddedSilently() {
        snapshot(task, 1, material, warehouse, "8", "0");
        var second = snapshot(task, 2, material, warehouse, "2", "0");
        jdbc.update("UPDATE production_task_material_snapshot SET product_unit_snapshot='kg' WHERE id=?", second);
        conflict("冻结单位不一致");
    }

    @Test
    void invalidAvailableStockCannotProduceAnApparentKit() {
        snapshot(task, 1, material, warehouse, "8", "0");
        stock(material, warehouse, scope, "10");
        jdbc.update("UPDATE inv_stock_balance SET qty_available='NaN'::numeric WHERE account_set_id=?", scope);
        conflict("可用库存异常");
    }

    @Test
    void distinctMaterialsKeepUnitsAndLargePreciseNumbersRemainDecimalText() {
        snapshot(task, 1, material, warehouse, "99999999999.9999", "0.0001");
        var kg = product("M2", "kg");
        snapshot(task, 2, kg, warehouse, "2.5", "1.5");
        var rows = query("TASK", "header", "", "", 1, 200, false).rows();
        assertThat(rows).hasSize(2);
        assertRow(rows.stream().filter(row -> material.toString().equals(row.get("materialId"))).findFirst().orElseThrow())
            .containsEntry("unit", "件").containsEntry("requiredQty", "99999999999.9999").containsEntry("unissuedQty", "99999999999.9998");
        assertRow(rows.stream().filter(row -> kg.toString().equals(row.get("materialId"))).findFirst().orElseThrow())
            .containsEntry("unit", "kg").containsEntry("unissuedQty", "1");
    }

    @Test
    void filtersSelectWholeGroupsAndDetailPaginationExportKeepEveryContribution() {
        snapshot(task, 1, material, warehouse, "8", "0");
        var otherTask = task("T2", "MANUAL", null, null, null);
        snapshot(otherTask, 1, material, warehouse, "8", "0");
        var extra = product("M2", "kg");
        snapshot(otherTask, 2, extra, warehouse, "1", "0");
        stock(material, warehouse, scope, "10");
        var filtered = query("TASK", "header", "T1", "", 1, 1, false);
        assertThat(filtered.total()).isEqualTo(1);
        quantities(filtered.rows().getFirst(), "16", "0", "16", "10", "6");
        var groupFilter = filter("groupId", group(material, warehouse));
        var page1 = query("TASK", "detail", "", groupFilter, 1, 1, false);
        var page2 = query("TASK", "detail", "", groupFilter, 2, 1, false);
        var page3 = query("TASK", "detail", "", groupFilter, 3, 1, false);
        assertThat(page1.total()).isEqualTo(2);
        assertThat(page2.total()).isEqualTo(2);
        assertThat(page3.total()).isEqualTo(2);
        assertThat(page3.rows()).isEmpty();
        var joined = new ArrayList<Map<String, ?>>(); joined.addAll(page1.rows()); joined.addAll(page2.rows());
        assertThat(query("TASK", "detail", "", groupFilter, 1, 1, true).rows()).containsExactlyElementsOf(joined);
        assertThat(query("TASK", "header", "", "", 1, 1, true).rows()).hasSize(2);
    }

    @Test
    void defaultModeStillUsesPlanEstimateAndInvalidModesCannotFallBack() {
        // The task has no snapshot: PLAN must not trigger task validation.
        jdbc.update("INSERT INTO prod_bom_line(bom_id,line_no,material_id,qty,unit_qty,issue_warehouse_id) VALUES (?,1,?,8,8,?)",
            bom, material, warehouse);
        stock(material, warehouse, scope, "10");
        var defaults = query("", "header", "", "", 1, 200, false).rows();
        assertThat(defaults).containsExactlyElementsOf(query("PLAN", "header", "", "", 1, 200, false).rows());
        assertRow(defaults.getFirst()).containsEntry("requiredQty", "8").containsEntry("availableQty", "10").containsEntry("shortageQty", "0");
        assertThatThrownBy(() -> query("MRP", "header", "", "", 1, 200, false))
            .isInstanceOfSatisfying(ResponseStatusException.class, e -> assertThat(e.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST));
    }

    @Test
    void tenantSchemaAndMissingTablesNeverBorrowPublicOrOtherTenantData() {
        snapshot(task, 1, material, warehouse, "8", "0");
        var emptySchema = schema + "_empty";
        admin.execute("CREATE SCHEMA " + emptySchema);
        try {
            cloneTables(emptySchema);
            var empty = new JdbcTemplate(dataSource(emptySchema));
            ProductionKitQuery.validateTaskData(empty, scope.toString());
            assertThat(empty.queryForList(ProductionKitQuery.taskSql(false), scope.toString())).isEmpty();
            admin.execute("DROP TABLE " + emptySchema + ".production_task_material_snapshot");
            assertThatThrownBy(() -> ProductionKitQuery.validateTaskData(empty, scope.toString()))
                .isInstanceOf(org.springframework.dao.DataAccessException.class);
        } finally { admin.execute("DROP SCHEMA " + emptySchema + " CASCADE"); }
    }

    @Test
    void validationAndPagingReadOneRepeatableSnapshotAndLaterRefreshReadsNewStock() {
        snapshot(task, 1, material, warehouse, "8", "0");
        stock(material, warehouse, scope, "10");
        jdbc.beforePage = () -> admin.update("UPDATE " + schema + ".inv_stock_balance SET qty_on_hand=0,qty_available=0");
        quantities(header(), "8", "0", "8", "10", "0");
        quantities(header(), "8", "0", "8", "0", "8");
        assertThat(jdbc.pageReadOnly).isTrue();
        assertThat(jdbc.pageIsolation).isEqualTo(java.sql.Connection.TRANSACTION_REPEATABLE_READ);
    }

    @Test
    void queryAndTraceDoNotWriteTaskSnapshotsOrStock() {
        snapshot(task, 1, material, warehouse, "8", "0");
        stock(material, warehouse, scope, "10");
        var before = new ArrayList<String>();
        for (var table : List.of("production_task", "production_task_material_snapshot", "inv_stock_balance"))
            before.add(jdbc.queryForObject("SELECT jsonb_agg(row ORDER BY id)::text FROM " + table + " row", String.class));
        query("TASK", "header", "", "", 1, 200, false);
        query("TASK", "detail", "", "", 1, 200, true);
        var after = new ArrayList<String>();
        for (var table : List.of("production_task", "production_task_material_snapshot", "inv_stock_balance"))
            after.add(jdbc.queryForObject("SELECT jsonb_agg(row ORDER BY id)::text FROM " + table + " row", String.class));
        assertThat(after).containsExactlyElementsOf(before);
    }

    private ListQueryResult query(String mode, String view, String keyword, String filters, int page, int size, boolean export) {
        var request = new ListQueryRequest("kit-analysis-list", keyword, "", page, size, view, "", "asc", filters,
            "", "", "", "", "", "current", "", "", "", export, mode);
        return adapter.query(request, registry.contractFor("kit-analysis-list", view), support, provider);
    }

    private Map<String, ?> header() { return query("TASK", "header", "", "", 1, 200, false).rows().getFirst(); }
    private org.assertj.core.api.MapAssert<String, Object> assertRow(Map<String, ?> row) {
        return assertThat(new LinkedHashMap<String, Object>(row));
    }
    private String filter(String field, String value) {
        try { return new ObjectMapper().writeValueAsString(Map.of(field, Map.of("operator", "等于", "value", value))); }
        catch (com.fasterxml.jackson.core.JsonProcessingException e) { throw new IllegalStateException(e); }
    }
    private String group(UUID productId, UUID warehouseId) { return "TASK:" + productId + ":" + (warehouseId == null ? "none" : warehouseId); }
    private Map<String, ?> at(List<Map<String, ?>> rows, UUID warehouseId) {
        return rows.stream().filter(row -> group(material, warehouseId).equals(row.get("groupId"))).findFirst().orElseThrow();
    }
    private void quantities(Map<String, ?> row, String required, String issued, String unissued, String available, String shortage) {
        assertRow(row).containsEntry("requiredQty", required).containsEntry("netIssuedQty", issued)
            .containsEntry("unissuedQty", unissued).containsEntry("availableQty", available).containsEntry("shortageQty", shortage);
    }
    private void conflict(String reason) {
        assertThatThrownBy(this::header).isInstanceOfSatisfying(ResponseStatusException.class, e -> {
            assertThat(e.getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
            assertThat(e.getReason()).contains(reason, "T1");
        });
    }
    private void cloneTables(String targetSchema) {
        for (var table : TABLES) admin.execute("CREATE TABLE " + targetSchema + "." + table + " (LIKE public." + table + " INCLUDING ALL)");
    }
    private DriverManagerDataSource dataSource(String targetSchema) {
        var dataSource = new DriverManagerDataSource(System.getenv("JDY_DB_URL"), System.getenv("JDY_DB_USERNAME"), System.getenv("JDY_DB_PASSWORD"));
        var properties = new Properties(); properties.setProperty("options", "-c search_path=" + targetSchema + ",pg_catalog");
        dataSource.setConnectionProperties(properties); return dataSource;
    }
    private UUID warehouse(String code, boolean enabled, String audit) {
        var id = UUID.randomUUID(); jdbc.update("INSERT INTO md_warehouse(id,code,name,enabled,audit_status) VALUES (?,?,?,?,?)", id, code, code, enabled, audit); return id;
    }
    private UUID product(String code, String unit) {
        var id = UUID.randomUUID(); jdbc.update("INSERT INTO md_product(id,code,name,unit,unit_id,product_category_id) VALUES (?,?,?,?,?,?)",
            id, code, code, unit, UUID.randomUUID(), UUID.randomUUID()); return id;
    }
    private UUID task(String number, String kind, UUID planId, UUID parentId, UUID rootId) {
        var id = UUID.randomUUID();
        jdbc.update("""
            INSERT INTO production_task(id,bill_no,bom_id,product_id,warehouse_id,qty,status,plan_id,plan_line_id,
                source_kind,parent_task_id,root_task_id,source_bom_line_id,source_level,
                product_code_snapshot,product_name_snapshot,bom_code_snapshot,bom_version_no)
            VALUES (?,?,?,?,?,10,'AUDITED',?,?,?,?,?,?,?,'F1','F1','B1',1)
            """, id, number, bom, finished, warehouse, planId, planId == null ? null : planLine, kind,
            parentId, rootId == null ? id : rootId, parentId == null ? null : UUID.randomUUID(), parentId == null ? 0 : 1);
        return id;
    }
    private UUID snapshot(UUID taskId, int line, UUID productId, UUID warehouseId, String required, String issued) {
        var id = UUID.randomUUID();
        jdbc.update("""
            INSERT INTO production_task_material_snapshot(id,task_id,line_no,product_id,unit_qty,required_qty,issued_qty,
                issue_warehouse_id,product_code_snapshot,product_name_snapshot,product_unit_snapshot,
                bom_code_snapshot,bom_version_no)
            SELECT ?,?,?,?,1,?,?,?,code,name,unit,'B1',1 FROM md_product WHERE id=?
            """, id, taskId, line, productId, new BigDecimal(required), new BigDecimal(issued), warehouseId, productId);
        return id;
    }
    private void stock(UUID productId, UUID warehouseId, UUID accountId, String quantity) {
        jdbc.update("INSERT INTO inv_stock_balance(product_id,warehouse_id,account_set_id,qty_on_hand,qty_available) VALUES (?,?,?,?,?)",
            productId, warehouseId, accountId, new BigDecimal(quantity), new BigDecimal(quantity));
    }

    private static class ObservingJdbc extends JdbcTemplate {
        Runnable beforePage;
        boolean pageReadOnly;
        int pageIsolation;
        ObservingJdbc(DriverManagerDataSource dataSource) { super(dataSource); }
        @Override public List<Map<String, Object>> queryForList(String sql, Object... args) {
            if (sql.contains("WITH source AS MATERIALIZED")) {
                execute((org.springframework.jdbc.core.ConnectionCallback<Void>) connection -> {
                    pageReadOnly = connection.isReadOnly(); pageIsolation = connection.getTransactionIsolation(); return null;
                });
                var action = beforePage; beforePage = null;
                if (action != null) action.run();
            }
            return super.queryForList(sql, args);
        }
    }
}
