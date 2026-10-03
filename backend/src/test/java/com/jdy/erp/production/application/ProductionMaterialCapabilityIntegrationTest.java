package com.jdy.erp.production.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.when;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import com.jdy.erp.system.application.AccountSetManagementService;
import com.jdy.erp.system.security.CurrentSessionService;
import com.jdy.erp.system.tenant.TenantContext;
import com.jdy.erp.system.tenant.TenantDataScopeService;
import com.jdy.erp.system.tenant.TenantDataSourceRegistry;
import com.jdy.erp.testsupport.IsolatedAdminFixture;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;
import org.springframework.web.server.ResponseStatusException;

/** Real service transactions in a newly owned tenant; only the login identity is mocked. */
@SpringBootTest
class ProductionMaterialCapabilityIntegrationTest {
    private static final String PARENT = "A210-PARENT";
    private static final String CHILD = "A210-CHILD";
    private static final String WAREHOUSE = "A210-WH";
    private static final String DEPARTMENT = "A210-DEPT";
    private static final String BOM = "A210-BOM";
    private static final BigDecimal FIVE = new BigDecimal("5");
    private static final BigDecimal TEN = new BigDecimal("10");
    private static final List<String> STATE_TABLES = List.of(
        "md_product", "prod_bom", "prod_bom_line", "production_plan", "production_plan_line",
        "production_task", "production_task_material_snapshot", "production_material_issue",
        "production_material_issue_line", "production_completion", "production_completion_line",
        "production_material_return", "production_material_return_line", "inv_stock_balance",
        "inv_stock_txn", "document_number_sequence", "purchase_requisition", "purchase_requisition_line",
        "sys_operation_log"
    );

    @Autowired JdbcTemplate jdbc;
    @Autowired @Qualifier("platformJdbcTemplate") JdbcTemplate platform;
    @Autowired @Qualifier("platformTransactionManager") PlatformTransactionManager platformTransactions;
    @Autowired AccountSetManagementService accounts;
    @Autowired TenantDataSourceRegistry pools;
    @Autowired TenantDataScopeService scopes;
    @Autowired ProductionTaskAppService production;
    @Autowired MaterialIssueAppService issues;
    @Autowired MaterialReturnAppService returns;
    @Autowired ProductInAppService completions;
    @MockitoBean CurrentSessionService session;

    private IsolatedAdminFixture.Identity identity;
    private Map<String, Object> tenant;
    private Long namespaceOid;
    private List<String> ownedTables;
    private String taskNo;

    @BeforeEach
    @SuppressWarnings("unchecked")
    void setUp() {
        TenantContext.clear();
        identity = IsolatedAdminFixture.create(platform, "a210-production-capability");
        var request = new MockHttpServletRequest();
        request.getSession(true).setAttribute(CurrentSessionService.SESSION_USERNAME, identity.username());
        RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(request));
        when(session.currentUsername()).thenReturn(identity.username());
        when(session.currentDisplayName()).thenReturn("A210 生产物料能力验收");
        when(session.currentRoleCode()).thenReturn("ADMIN");
        when(session.currentUserId()).thenReturn(identity.id());
        var code = "A210CAP" + UUID.randomUUID().toString().replace("-", "").substring(0, 12);
        tenant = (Map<String, Object>) accounts.createAccountSet(
            new AccountSetManagementService.AccountSetCreateRequest(
                code, code, "测试", null, null, null, null, "2026-10", "2026-10"
            )
        ).get("accountSet");
        var schema = String.valueOf(tenant.get("schemaName"));
        namespaceOid = platform.queryForObject("SELECT oid::bigint FROM pg_namespace WHERE nspname = ?", Long.class, schema);
        ownedTables = platform.queryForList(
            "SELECT tablename FROM pg_tables WHERE schemaname = ? ORDER BY tablename", String.class, schema);
        assertThat(ownedTables).containsAll(STATE_TABLES);
        TenantContext.setTenant(tenant);
        when(session.currentAccountSetId()).thenReturn(String.valueOf(tenant.get("id")));
        when(session.currentAccountSetCode()).thenReturn(code);

        var warehouseId = jdbc.queryForObject("""
            INSERT INTO md_warehouse(code, name, warehouse_type, enabled, audit_status)
            VALUES (?, 'A210 独立仓库', 'GENERAL', TRUE, 'AUDITED') RETURNING id::text
            """, String.class, WAREHOUSE);
        var departmentId = jdbc.queryForObject("""
            INSERT INTO md_production_department(code, name, enabled, audit_status)
            VALUES (?, 'A210 独立车间', TRUE, 'AUDITED') RETURNING id::text
            """, String.class, DEPARTMENT);
        seedProduct(PARENT, warehouseId, departmentId, true);
        seedProduct(CHILD, warehouseId, departmentId, false);
        jdbc.update("""
            INSERT INTO inv_stock_balance(account_set_id, product_id, warehouse_id,
                qty_on_hand, qty_available, qty_reserved)
            SELECT ?::uuid, id, ?::uuid, 50, 50, 0 FROM md_product WHERE code = ?
            """, scopes.currentScopeId("inventory"), warehouseId, CHILD);
    }

    @AfterEach
    void cleanUp() {
        TenantContext.clear();
        RequestContextHolder.resetRequestAttributes();
        pools.close();
        if (tenant != null) {
            var schema = String.valueOf(tenant.get("schemaName"));
            assertThat(schema).matches("tenant_a210cap[a-f0-9]{12}");
            assertThat(namespaceOid).isNotNull();
            assertThat(ownedTables).isNotEmpty();
            new TransactionTemplate(platformTransactions).executeWithoutResult(status -> {
                var registered = platform.queryForList("""
                    SELECT id::text AS id, code, schema_name AS schema
                    FROM sys_account_set WHERE id = ?::uuid FOR UPDATE
                    """, tenant.get("id"));
                assertThat(registered).hasSize(1);
                assertThat(registered.getFirst()).containsEntry("code", tenant.get("code")).containsEntry("schema", schema);
                assertThat(platform.queryForObject("SELECT oid::bigint FROM pg_namespace WHERE nspname = ?",
                    Long.class, schema)).isEqualTo(namespaceOid);
                assertThat(platform.queryForList("SELECT tablename FROM pg_tables WHERE schemaname = ? ORDER BY tablename",
                    String.class, schema)).isEqualTo(ownedTables);
                // A single RESTRICT drop permits the tenant's internal FKs, but never cascades into another schema.
                var tableList = ownedTables.stream().map(table -> quoted(schema) + "." + quoted(table))
                    .collect(java.util.stream.Collectors.joining(", "));
                platform.execute("DROP TABLE " + tableList + " RESTRICT");
                platform.execute("DROP SCHEMA " + quoted(schema) + " RESTRICT");
                platform.update("DELETE FROM sys_operation_log WHERE target_id = ?::uuid OR account_set_id = ?::uuid",
                    tenant.get("id"), tenant.get("id"));
                platform.update("DELETE FROM sys_user_account_set WHERE account_set_id = ?::uuid", tenant.get("id"));
                assertThat(platform.update("DELETE FROM sys_account_set WHERE id = ?::uuid", tenant.get("id"))).isEqualTo(1);
            });
            assertThat(platform.queryForObject("SELECT count(*) FROM pg_namespace WHERE nspname = ?", Integer.class, schema)).isZero();
        }
        IsolatedAdminFixture.remove(platform, identity);
    }

    @Test
    void bomSaveAndAuditRecheckMotherProduceAndChildInventoryWithoutPartialReplacement() {
        setCapability(PARENT, "is_produce", false);
        rejectedWithoutWrites(() -> production.saveBom(bomRequest("A210-NEW-BOM", TEN)), "可自制");
        setCapability(PARENT, "is_produce", true);
        production.saveBom(bomRequest(BOM, new BigDecimal("2")));

        setCapability(PARENT, "is_produce", false);
        rejectedWithoutWrites(() -> production.saveBom(bomRequest(BOM, TEN)), "可自制");
        rejectedWithoutWrites(() -> production.auditBom(BOM), "可自制");
        setCapability(PARENT, "is_produce", true);
        setCapability(CHILD, "is_inventory", false);
        // Child rejection occurs after the existing BOM header/lines have been changed inside saveBom.
        rejectedWithoutWrites(() -> production.saveBom(bomRequest(BOM, TEN)), "可库存");
        rejectedWithoutWrites(() -> production.auditBom(BOM), "可库存");
        setCapability(CHILD, "is_inventory", true);
        production.auditBom(BOM);
        assertThat(jdbc.queryForObject("SELECT audit_status FROM prod_bom WHERE code = ?", String.class, BOM)).isEqualTo("AUDITED");
        setCapability(PARENT, "is_produce", false);
        setCapability(CHILD, "is_inventory", false);
        production.reverseBom(BOM);
        assertThat(jdbc.queryForObject("SELECT audit_status FROM prod_bom WHERE code = ?", String.class, BOM)).isEqualTo("DRAFT");
    }

    @Test
    void planSaveAndStoredDraftAuditRejectMotherWithoutProduceAndReverseStillWorks() {
        auditedBom();
        var plan = bill(production.createPlan(planRequest(null, FIVE)));
        setCapability(PARENT, "is_produce", false);
        rejectedWithoutWrites(() -> production.createPlan(planRequest(null, TEN)), "母件没有当前可用 BOM");
        rejectedWithoutWrites(() -> production.createPlan(planRequest(plan, TEN)), "母件没有当前可用 BOM");
        rejectedWithoutWrites(() -> production.auditPlan(plan), "可自制");
        setCapability(PARENT, "is_produce", true);
        production.auditPlan(plan);
        setCapability(PARENT, "is_produce", false);
        production.reversePlan(plan);
        assertStatus("production_plan", plan, "DRAFT");
    }

    @Test
    void taskFromPlanSaveAndStoredDraftAuditRejectMotherWithoutProduceAndReverseStillWorks() {
        var plan = auditedPlan();
        var task = bill(production.createTask(taskRequest(null, plan, new BigDecimal("2"))));
        setCapability(PARENT, "is_produce", false);
        rejectedWithoutWrites(() -> production.createTask(taskRequest(null, plan, BigDecimal.ONE)), "可自制");
        rejectedWithoutWrites(() -> production.createTask(taskRequest(task, plan, new BigDecimal("4"))), "可自制");
        rejectedWithoutWrites(() -> production.auditTask(task), "可自制");
        setCapability(PARENT, "is_produce", true);
        production.auditTask(task);
        setCapability(PARENT, "is_produce", false);
        production.reverseTask(task);
        assertStatus("production_task", task, "DRAFT");
    }

    @Test
    void issueChildRequiresInventoryAtSaveAndAuditAndOriginalReverseRemainsAllowed() {
        auditedTask();
        var draft = bill(issues.saveDraft(issueRequest(null, TEN)));
        setCapability(CHILD, "is_inventory", false);
        rejectedWithoutWrites(() -> issues.issue(taskNo, new MaterialIssueAppService.IssueRequest(null, WAREHOUSE)), "可库存");
        rejectedWithoutWrites(() -> issues.saveDraft(issueRequest(null, BigDecimal.ONE)), "可库存");
        rejectedWithoutWrites(() -> issues.saveDraft(issueRequest(draft, new BigDecimal("8"))), "可库存");
        rejectedWithoutWrites(() -> issues.audit(draft), "可库存");
        assertBalance(CHILD, "50");
        setCapability(CHILD, "is_inventory", true);
        issues.audit(draft);
        assertBalance(CHILD, "40");
        setCapability(CHILD, "is_inventory", false);
        issues.reverse(draft);
        assertBalance(CHILD, "50");
        assertTaskQuantities("0", "0");
        assertStatus("production_material_issue", draft, "DRAFT");
        assertTrace("PRODUCTION_MATERIAL_ISSUE", "REVERSE", 1);
    }

    @Test
    void completionRequiresProduceAndInventoryAtSaveAndAuditWithAtomicFailure() {
        auditedTask();
        var issue = auditedIssue();
        var draft = bill(completions.saveDraft(completionRequest(null, BigDecimal.ONE)));
        for (var capability : List.of("is_produce", "is_inventory")) {
            var label = capability.equals("is_produce") ? "可自制" : "可库存";
            setCapability(PARENT, capability, false);
            rejectedWithoutWrites(() -> completions.complete(taskNo,
                new ProductInAppService.CompleteRequest(null, BigDecimal.ONE, null)), label);
            rejectedWithoutWrites(() -> completions.completeFromIssue(issue,
                new ProductInAppService.CompleteRequest(null, BigDecimal.ONE, null)), label);
            rejectedWithoutWrites(() -> completions.saveDraft(completionRequest(null, BigDecimal.ONE)), label);
            rejectedWithoutWrites(() -> completions.saveDraft(completionRequest(draft, new BigDecimal("2"))), label);
            rejectedWithoutWrites(() -> completions.audit(draft), label);
            setCapability(PARENT, capability, true);
        }
        completions.audit(draft);
        assertBalance(PARENT, "1");
        assertTaskQuantities("5", "1");
        setCapability(PARENT, "is_produce", false);
        setCapability(PARENT, "is_inventory", false);
        completions.reverse(draft);
        assertBalance(PARENT, "0");
        assertTaskQuantities("5", "0");
        assertStatus("production_completion", draft, "DRAFT");
        assertTrace("PRODUCTION_COMPLETION", "REVERSE", 1);
    }

    @Test
    void actualSourceReturnStillSavesAuditsAndReversesAfterCapabilitiesAreRemoved() {
        auditedTask();
        var source = auditedIssue();
        var sourceLine = jdbc.queryForObject("""
            SELECT l.id::text FROM production_material_issue_line l
            JOIN production_material_issue i ON i.id = l.issue_id WHERE i.bill_no = ?
            """, String.class, source);
        setCapability(CHILD, "is_inventory", false);
        setCapability(PARENT, "is_produce", false);
        var saved = returns.saveDraft(new MaterialReturnAppService.ReturnDraftRequest(
            null, source, LocalDate.now(), "A210 来源退料", List.of(
                new MaterialReturnAppService.ReturnLineRequest(sourceLine, CHILD, WAREHOUSE, new BigDecimal("3"), "原来源行")
            )
        ));
        var bill = bill(saved);
        returns.audit(bill);
        assertStatus("production_material_return", bill, "AUDITED");
        assertBalance(CHILD, "43");
        assertTaskQuantities("3.5", "0");
        assertTrace("PRODUCTION_MATERIAL_RETURN", "AUDIT", 1);
        returns.reverse(bill);
        assertBalance(CHILD, "40");
        assertTaskQuantities("5", "0");
        assertStatus("production_material_return", bill, "DRAFT");
        assertTrace("PRODUCTION_MATERIAL_RETURN", "REVERSE", 1);
    }

    @Test
    void actualSourceIssueRedAuditAndRedReverseIgnoreRemovedInventoryCapability() {
        auditedTask();
        var source = auditedIssue();
        setCapability(CHILD, "is_inventory", false);
        setCapability(PARENT, "is_produce", false);
        var red = bill(issues.redReverse(source, new MaterialIssueAppService.RedReverseRequest(null)));
        issues.audit(red);
        assertStatus("production_material_issue", source, "AUDITED");
        assertStatus("production_material_issue", red, "AUDITED");
        assertBalance(CHILD, "50");
        assertTaskQuantities("0", "0");
        assertTrace("PRODUCTION_MATERIAL_ISSUE", "RED_AUDIT", 1);
        issues.reverse(red);
        assertBalance(CHILD, "40");
        assertTaskQuantities("5", "0");
        assertTrace("PRODUCTION_MATERIAL_ISSUE", "RED_REVERSE", 1);
    }

    @Test
    void actualSourceCompletionRedAuditAndRedReverseIgnoreRemovedProduceAndInventory() {
        auditedTask();
        auditedIssue();
        var source = bill(completions.saveDraft(completionRequest(null, BigDecimal.ONE)));
        completions.audit(source);
        setCapability(PARENT, "is_produce", false);
        setCapability(PARENT, "is_inventory", false);
        var red = bill(completions.redReverse(source, new MaterialIssueAppService.RedReverseRequest(null)));
        completions.audit(red);
        assertStatus("production_completion", source, "AUDITED");
        assertStatus("production_completion", red, "AUDITED");
        assertBalance(PARENT, "0");
        assertTaskQuantities("5", "0");
        assertTrace("PRODUCTION_COMPLETION", "RED_AUDIT", 1);
        completions.reverse(red);
        assertBalance(PARENT, "1");
        assertTaskQuantities("5", "1");
        assertTrace("PRODUCTION_COMPLETION", "RED_REVERSE", 1);
    }

    private void seedProduct(String code, String warehouseId, String departmentId, boolean produce) {
        assertThat(jdbc.update("""
            INSERT INTO md_product(code, name, spec, unit, product_category_id, unit_id,
                enabled, audit_status, is_purchase, is_sale, is_inventory, is_produce, is_subcontract,
                default_warehouse_id, default_warehouse_code, default_workshop_id)
            SELECT ?, ?, '', u.code, c.id, u.id, TRUE, 'AUDITED', FALSE, FALSE, TRUE, ?, FALSE,
                ?::uuid, ?, ?::uuid
            FROM md_unit u CROSS JOIN md_product_category c WHERE u.code = 'PCS' AND c.code = 'RAW'
            """, code, code, produce, warehouseId, WAREHOUSE, departmentId)).isEqualTo(1);
    }

    private ProductionTaskAppService.BomRequest bomRequest(String code, BigDecimal materialQty) {
        return new ProductionTaskAppService.BomRequest(code, PARENT, BigDecimal.ONE, "生产BOM", "A210", List.of(
            new ProductionTaskAppService.BomLineRequest(CHILD, materialQty, BigDecimal.ONE, materialQty, materialQty,
                "按单领料", WAREHOUSE, BigDecimal.ZERO, BigDecimal.ZERO, null, "A210 子件快照")
        ));
    }

    private ProductionTaskAppService.PlanRequest planRequest(String billNo, BigDecimal qty) {
        return new ProductionTaskAppService.PlanRequest(billNo, PARENT, BOM, WAREHOUSE, qty, "SELF", DEPARTMENT, null);
    }

    private ProductionTaskAppService.TaskRequest taskRequest(String billNo, String plan, BigDecimal qty) {
        return new ProductionTaskAppService.TaskRequest(billNo, plan, BOM, WAREHOUSE, qty, 1);
    }

    private MaterialIssueAppService.IssueDraftRequest issueRequest(String billNo, BigDecimal qty) {
        return new MaterialIssueAppService.IssueDraftRequest(billNo, taskNo, WAREHOUSE, List.of(
            new MaterialIssueAppService.IssueLineRequest(1, 1, CHILD, WAREHOUSE, qty)
        ));
    }

    private ProductInAppService.ProductInDraftRequest completionRequest(String billNo, BigDecimal qty) {
        return new ProductInAppService.ProductInDraftRequest(billNo, taskNo, qty, List.of(
            new ProductInAppService.CompleteLineRequest(null, PARENT, WAREHOUSE, qty, new BigDecimal("3.25"))
        ));
    }

    private void auditedBom() {
        production.saveBom(bomRequest(BOM, new BigDecimal("2")));
        production.auditBom(BOM);
    }

    private String auditedPlan() {
        auditedBom();
        var plan = bill(production.createPlan(planRequest(null, FIVE)));
        production.auditPlan(plan);
        return plan;
    }

    private void auditedTask() {
        var plan = auditedPlan();
        taskNo = bill(production.createTask(taskRequest(null, plan, FIVE)));
        production.auditTask(taskNo);
    }

    private String auditedIssue() {
        var issue = bill(issues.saveDraft(issueRequest(null, TEN)));
        issues.audit(issue);
        assertBalance(CHILD, "40");
        assertTaskQuantities("5", "0");
        assertTrace("PRODUCTION_MATERIAL_ISSUE", "AUDIT", 1);
        return issue;
    }

    private void setCapability(String code, String capability, boolean enabled) {
        assertThat(List.of("is_produce", "is_inventory")).contains(capability);
        assertThat(jdbc.update("UPDATE md_product SET " + capability + " = ? WHERE code = ?", enabled, code)).isEqualTo(1);
    }

    private Map<String, String> snapshot() {
        var result = new LinkedHashMap<String, String>();
        for (var table : STATE_TABLES) {
            result.put(table, jdbc.queryForObject("SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY to_jsonb(r)::text), '[]'::jsonb)::text FROM "
                + quoted(table) + " r", String.class));
        }
        result.put("actorLogs", platform.queryForObject("""
            SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY to_jsonb(r)::text), '[]'::jsonb)::text
            FROM sys_operation_log r WHERE operated_by = ?::uuid OR actor_username = ?
            """, String.class, identity.id(), identity.username()));
        return result;
    }

    private void rejectedWithoutWrites(Runnable action, String capabilityLabel) {
        var before = snapshot();
        assertThatThrownBy(action::run).isInstanceOfSatisfying(ResponseStatusException.class, error -> {
            assertThat(error.getStatusCode().value()).isEqualTo(400);
            if (capabilityLabel != null) assertThat(error.getReason()).contains(capabilityLabel);
        });
        assertThat(snapshot()).isEqualTo(before);
    }

    private void assertStatus(String table, String billNo, String expected) {
        assertThat(STATE_TABLES).contains(table);
        assertThat(jdbc.queryForObject("SELECT status FROM " + quoted(table) + " WHERE bill_no = ?", String.class, billNo)).isEqualTo(expected);
    }

    private void assertBalance(String product, String expected) {
        var balance = jdbc.queryForMap("""
            SELECT qty_on_hand, qty_available, qty_reserved FROM inv_stock_balance b
            JOIN md_product p ON p.id = b.product_id JOIN md_warehouse w ON w.id = b.warehouse_id
            WHERE p.code = ? AND w.code = ? AND b.account_set_id = ?::uuid
            """, product, WAREHOUSE, scopes.currentScopeId("inventory"));
        assertThat((BigDecimal) balance.get("qty_on_hand")).isEqualByComparingTo(expected);
        assertThat((BigDecimal) balance.get("qty_available")).isEqualByComparingTo(expected);
        assertThat((BigDecimal) balance.get("qty_reserved")).isZero();
    }

    private void assertTaskQuantities(String issued, String completed) {
        var row = jdbc.queryForMap("SELECT issued_qty, completed_qty FROM production_task WHERE bill_no = ?", taskNo);
        assertThat((BigDecimal) row.get("issued_qty")).isEqualByComparingTo(issued);
        assertThat((BigDecimal) row.get("completed_qty")).isEqualByComparingTo(completed);
        var materialQty = jdbc.queryForObject("""
            SELECT s.issued_qty FROM production_task_material_snapshot s
            JOIN production_task t ON t.id = s.task_id WHERE t.bill_no = ?
            """, BigDecimal.class, taskNo);
        assertThat(materialQty).isEqualByComparingTo(new BigDecimal(issued).multiply(new BigDecimal("2")));
    }

    private void assertTrace(String sourceType, String postingAction, int expected) {
        assertThat(jdbc.queryForObject("""
            SELECT count(*) FROM inv_stock_txn WHERE source_bill_type = ? AND posting_action = ? AND trace_quality = 'EXACT'
            """, Integer.class, sourceType, postingAction)).isEqualTo(expected);
    }

    private static String bill(Map<String, Object> row) {
        assertThat(row.get("billNo")).isInstanceOf(String.class);
        return String.valueOf(row.get("billNo"));
    }

    private static String quoted(String identifier) {
        assertThat(identifier).matches("[a-z][a-z0-9_]*");
        return '"' + identifier + '"';
    }
}
