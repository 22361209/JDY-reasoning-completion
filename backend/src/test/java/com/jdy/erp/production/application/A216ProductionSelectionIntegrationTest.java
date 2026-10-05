package com.jdy.erp.production.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.when;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Supplier;
import com.jdy.erp.purchase.application.PurchaseRequisitionAppService;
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
import org.junit.jupiter.api.Timeout;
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
class A216ProductionSelectionIntegrationTest {
    private static final String PARENT = "A216-PARENT";
    private static final String CHILD = "A216-CHILD";
    private static final String OTHER = "A216-OTHER";
    private static final String OTHER_WAREHOUSE = "A216-OTHER-WH";
    private static final String WAREHOUSE = "A216-WH";
    private static final String DEPARTMENT = "A216-DEPT";
    private static final String BOM = "A216-BOM";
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
    @Autowired PurchaseRequisitionAppService requisitions;
    @Autowired PlatformTransactionManager transactionManager;
    @MockitoBean CurrentSessionService session;

    private IsolatedAdminFixture.Identity identity;
    private Map<String, Object> tenant;
    private Long namespaceOid;
    private List<String> ownedTables;
    private String taskNo;
    private final List<OwnedTenant> ownedTenants = new ArrayList<>();

    @BeforeEach
    @SuppressWarnings("unchecked")
    void setUp() {
        TenantContext.clear();
        identity = IsolatedAdminFixture.create(platform, "a216-production-capability");
        var request = new MockHttpServletRequest();
        request.getSession(true).setAttribute(CurrentSessionService.SESSION_USERNAME, identity.username());
        RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(request));
        when(session.currentUsername()).thenReturn(identity.username());
        when(session.currentDisplayName()).thenReturn("A216 生产物料能力验收");
        when(session.currentRoleCode()).thenReturn("ADMIN");
        when(session.currentUserId()).thenReturn(identity.id());
        var code = "A216CAP" + UUID.randomUUID().toString().replace("-", "").substring(0, 12);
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
        ownedTenants.add(new OwnedTenant(tenant, namespaceOid, ownedTables));
        TenantContext.setTenant(tenant);
        when(session.currentAccountSetId()).thenAnswer(invocation -> TenantContext.requireTenant().accountSetId());
        when(session.currentAccountSetCode()).thenAnswer(invocation -> TenantContext.requireTenant().accountSetCode());
        seedMasterData();
    }

    private void seedMasterData() {

        var warehouseId = jdbc.queryForObject("""
            INSERT INTO md_warehouse(code, name, warehouse_type, enabled, audit_status)
            VALUES (?, 'A216 独立仓库', 'GENERAL', TRUE, 'AUDITED') RETURNING id::text
            """, String.class, WAREHOUSE);
        var departmentId = jdbc.queryForObject("""
            INSERT INTO md_production_department(code, name, enabled, audit_status)
            VALUES (?, 'A216 独立车间', TRUE, 'AUDITED') RETURNING id::text
            """, String.class, DEPARTMENT);
        seedProduct(PARENT, warehouseId, departmentId, true);
        seedProduct(CHILD, warehouseId, departmentId, false);
        var otherWarehouseId = jdbc.queryForObject("""
            INSERT INTO md_warehouse(code, name, warehouse_type, enabled, audit_status)
            VALUES (?, 'A216 子件B仓库', 'GENERAL', TRUE, 'AUDITED') RETURNING id::text
            """, String.class, OTHER_WAREHOUSE);
        seedProduct(OTHER, otherWarehouseId, departmentId, false);
        jdbc.update("""
            INSERT INTO inv_stock_balance(account_set_id, product_id, warehouse_id,
                qty_on_hand, qty_available, qty_reserved)
            SELECT ?::uuid, id, default_warehouse_id, 50, 50, 0 FROM md_product WHERE code IN (?, ?)
            """, scopes.currentScopeId("inventory"), CHILD, OTHER);
    }

    @AfterEach
    void cleanUp() {
        TenantContext.clear();
        RequestContextHolder.resetRequestAttributes();
        pools.close();
        for (var owned : ownedTenants) {
            var tenant = owned.tenant();
            var namespaceOid = owned.namespaceOid();
            var ownedTables = owned.tables();
            var schema = String.valueOf(tenant.get("schemaName"));
            assertThat(schema).matches("tenant_a216cap[a-f0-9]{12}");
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
    void selectingAOnlyPreservesBThroughSaveAuditReverseAndRedLifecycle() {
        taskNo = manualTask(TEN, false);
        production.auditTask(taskNo);
        var issue = saveIssue(null, List.of(line(1, "4")));
        assertLines(issue, List.of(1), List.of("4"));
        assertBalance(CHILD, "50");
        assertBalance(OTHER, "50");
        assertIssued("0", "0");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM inv_stock_txn", Integer.class)).isZero();

        issues.audit(issue);
        assertSelectedState("46", "4");
        issues.reverse(issue);
        assertSelectedState("50", "0");
        issues.audit(issue);
        assertSelectedState("46", "4");
        var red = bill(issues.redReverse(issue, new MaterialIssueAppService.RedReverseRequest(null)));
        assertLines(red, List.of(1), List.of("-4"));
        issues.audit(red);
        assertSelectedState("50", "0");
        issues.reverse(red);
        assertSelectedState("46", "4");
        assertThat(jdbc.queryForObject("""
            SELECT count(*) FROM inv_stock_txn txn
            LEFT JOIN production_material_issue_line line ON line.id = txn.source_bill_line_id
            WHERE txn.source_bill_no IN (?, ?)
                AND (txn.product_id <> (SELECT id FROM md_product WHERE code = ?) OR line.line_no <> 1
                    OR txn.trace_quality <> 'EXACT' OR line.id IS NULL)
            """, Integer.class, issue, red, CHILD)).isZero();
        assertThat(jdbc.queryForObject("""
            SELECT sum(qty_delta) FROM inv_stock_txn WHERE source_bill_no IN (?, ?)
            """, BigDecimal.class, issue, red)).isEqualByComparingTo("-4");

        var laterB = saveIssue(null, List.of(line(2, null)));
        assertLines(laterB, List.of(2), List.of("10"));
        issues.audit(laterB);
        assertBalance(CHILD, "46");
        assertBalance(OTHER, "40");
        assertIssued("4", "10");
        assertThat(jdbc.queryForObject("SELECT issued_qty FROM production_task WHERE bill_no = ?", BigDecimal.class, taskNo))
            .isEqualByComparingTo("4");
    }

    @Test
    void defaultsExplicitSourceLegacyLineAndPositionHaveDifferentSelectionSemantics() {
        taskNo = manualTask(TEN, false);
        production.auditTask(taskNo);
        var issue = saveIssue(null, null);
        assertLines(issue, List.of(1, 2), List.of("10", "10"));
        saveIssue(issue, List.of(new MaterialIssueAppService.IssueLineRequest(1, 2, OTHER, null, null)));
        assertLines(issue, List.of(2), List.of("10"));
        saveIssue(issue, List.of(new MaterialIssueAppService.IssueLineRequest(2, null, OTHER, null, bd("3"))));
        assertLines(issue, List.of(2), List.of("3"));
        saveIssue(issue, List.of(new MaterialIssueAppService.IssueLineRequest(null, null, CHILD, null, null)));
        assertLines(issue, List.of(1), List.of("10"));
        saveIssue(issue, null);
        assertLines(issue, List.of(1, 2), List.of("10", "10"));
    }

    @Test
    void repeatedMaterialKeepsItsSourceIdentityWhenOnlySecondOccurrenceIsSelected() {
        taskNo = manualTask(TEN, true);
        production.auditTask(taskNo);
        var issue = saveIssue(null, List.of(new MaterialIssueAppService.IssueLineRequest(1, 2, CHILD, null, bd("3"))));
        assertLines(issue, List.of(2), List.of("3"));
        issues.audit(issue);
        assertIssued("0", "3");
        assertBalance(CHILD, "47");
        assertBalance(OTHER, "50");
    }

    @Test
    void malformedSelectionsAndExhaustedDefaultsAtomicallyPreserveExistingDraft() {
        taskNo = manualTask(TEN, false);
        production.auditTask(taskNo);
        var issue = saveIssue(null, List.of(line(1, "4")));
        List<List<MaterialIssueAppService.IssueLineRequest>> invalid = new ArrayList<>();
        invalid.add(List.of());
        invalid.add(Arrays.asList((MaterialIssueAppService.IssueLineRequest) null));
        invalid.add(List.of(line(1, "1"), line(1, "2")));
        invalid.add(List.of(line(999, "1")));
        invalid.add(List.of(line(0, "1")));
        invalid.add(List.of(line(-1, "1")));
        invalid.add(List.of(line(1, "0")));
        invalid.add(List.of(line(1, "-1")));
        invalid.add(List.of(line(1, "11")));
        invalid.add(List.of(line(1, "1"), new MaterialIssueAppService.IssueLineRequest(null, null, OTHER, null, bd("1"))));
        invalid.add(List.of(line(1, "1"), line(2, "11")));
        invalid.add(List.of(
            new MaterialIssueAppService.IssueLineRequest(null, null, CHILD, null, bd("1")),
            new MaterialIssueAppService.IssueLineRequest(null, null, OTHER, null, bd("1")),
            new MaterialIssueAppService.IssueLineRequest(null, null, OTHER, null, bd("1"))));
        for (var selection : invalid) {
            rejectedWithoutWrites(() -> saveIssue(issue, selection), null);
        }
        rejectedWithoutWrites(() -> saveIssue(null, List.of(line(1, "1"), line(2, "11"))), null);
        assertLines(issue, List.of(1), List.of("4"));
        var consumeAll = saveIssue(null, null);
        issues.audit(consumeAll);
        rejectedWithoutWrites(() -> saveIssue(issue, List.of(line(1, null))), "大于 0");
        rejectedWithoutWrites(() -> saveIssue(issue, null), "没有可领用料");
        assertLines(issue, List.of(1), List.of("4"));
    }

    @Test
    void unselectedMaterialCapabilityAndWarehouseDoNotBlockSelectedLineButSelectedFailuresRollBack() {
        taskNo = manualTask(TEN, false);
        production.auditTask(taskNo);
        jdbc.update("UPDATE md_product SET is_inventory = FALSE WHERE code = ?", OTHER);
        jdbc.update("UPDATE md_warehouse SET enabled = FALSE WHERE code = ?", OTHER_WAREHOUSE);
        var issue = saveIssue(null, List.of(line(1, "4")));
        issues.audit(issue);
        assertSelectedState("46", "4");
        rejectedWithoutWrites(() -> saveIssue(null, List.of(line(2, "1"))), "库存");
        jdbc.update("UPDATE md_product SET is_inventory = TRUE WHERE code = ?", OTHER);
        rejectedWithoutWrites(() -> saveIssue(null, List.of(line(2, "1"))), "仓库");
    }

    @Test
    void staleSelectedDraftRechecksRemainingQuantityAtAudit() {
        taskNo = manualTask(TEN, false);
        production.auditTask(taskNo);
        var stale = saveIssue(null, List.of(line(1, "8")));
        var current = saveIssue(null, List.of(line(1, "4")));
        issues.audit(current);
        rejectedWithoutWrites(() -> issues.audit(stale), "剩余");
        assertSelectedState("46", "4");
    }

    @Test
    void independentManualAndPlanRootCanChangeQuantityAndSameValuePreservesFrozenSnapshot() {
        var manual = manualTask(TEN, false);
        production.createTask(taskRequest(manual, null, bd("5")));
        assertTaskQty(manual, "5");
        assertRequired(manual, "5", "5");
        var plan = createPlan(bd("20"));
        var root = bill(production.createTask(taskRequest(null, plan, TEN)));
        production.createTask(taskRequest(root, plan, bd("5")));
        assertTaskQty(root, "5");
        assertRequired(root, "5", "5");
        var before = materialSnapshots(root);
        jdbc.update("UPDATE md_product SET name = 'A216 当前名称已变化' WHERE code = ?", CHILD);
        production.createTask(taskRequest(root, plan, bd("5.0000")));
        assertThat(materialSnapshots(root)).isEqualTo(before);
        assertThat(document(root)).containsEntry("quantityChangeBlocked", false);

        var otherBom = BOM + "-OTHER";
        production.saveBom(new ProductionTaskAppService.BomRequest(otherBom, PARENT, BigDecimal.ONE,
            "生产BOM", "A216合法切换", List.of(bomLine(CHILD, "2", WAREHOUSE))));
        production.auditBom(otherBom, new ProductionTaskAppService.BomAuditRequest(true, BOM, "1"));
        production.createTask(new ProductionTaskAppService.TaskRequest(manual, null, otherBom, WAREHOUSE, bd("5")));
        assertRequired(manual, "10");
    }

    @Test
    void childrenGrandchildrenRootLinksAndVoidBlockChangesButSameValueDoesNotRebuild() {
        auditedBom(false);
        var plan = createPlan(bd("30"));
        var root = bill(production.createTask(taskRequest(null, plan, TEN)));
        var child = linkedTask(root, root, plan, "2");
        var grandchild = linkedTask(child, null, plan, "1");
        var rootOnly = linkedTask(null, root, plan, "1");
        jdbc.update("UPDATE production_task SET status = 'VOID' WHERE bill_no = ?", child);
        var requisition = generateRequisition(plan, grandchild);
        assertThat(blockers(root)).extracting(row -> row.get("billNo"))
            .contains(child, grandchild, rootOnly, requisition);
        assertThat(blockers(root)).anySatisfy(row -> assertThat(row)
            .containsEntry("billNo", child).containsEntry("status", "VOID"));
        rejectedWithoutWrites(() -> production.createTask(taskRequest(root, plan, bd("5"))), child);
        rejectedWithoutWrites(() -> production.createTask(taskRequest(root, plan, null)), "不能单独修改数量");
        rejectedWithoutWrites(() -> production.createTask(taskRequest(child, plan, bd("2"))), "不可编辑");
        var before = materialSnapshots(root);
        production.createTask(taskRequest(root, plan, bd("10.0000")));
        assertThat(materialSnapshots(root)).isEqualTo(before);
        assertTaskQty(child, "2");
        assertTaskQty(grandchild, "1");
    }

    @Test
    void directPurchaseLegacyAndMissingHeaderSourcesBlockPreciselyWithoutBlockingExplicitSibling() {
        auditedBom(false);
        var plan = createPlan(bd("30"));
        var root = bill(production.createTask(taskRequest(null, plan, TEN)));
        var sibling = bill(production.createTask(taskRequest(null, plan, TEN)));
        var requisition = generateRequisition(plan, root);
        assertThat(blockers(root)).singleElement().satisfies(row -> assertThat(row)
            .containsEntry("documentType", "PURCHASE_REQUISITION").containsEntry("billNo", requisition)
            .containsEntry("sourceLineNo", 1));
        rejectedWithoutWrites(() -> production.createTask(taskRequest(root, plan, bd("5"))), requisition);
        jdbc.update("UPDATE purchase_requisition SET status = 'VOID' WHERE bill_no = ?", requisition);
        rejectedWithoutWrites(() -> production.createTask(taskRequest(root, plan, bd("5"))), requisition);

        jdbc.update("UPDATE purchase_requisition_line SET source_task_id = ?::uuid", taskId(sibling));
        assertThat(blockers(root)).isEmpty();
        production.createTask(taskRequest(root, plan, bd("5")));
        assertTaskQty(root, "5");
        rejectedWithoutWrites(() -> production.createTask(taskRequest(sibling, plan, bd("5"))), requisition);
        jdbc.update("UPDATE purchase_requisition_line SET source_task_id = NULL");
        rejectedWithoutWrites(() -> production.createTask(taskRequest(root, plan, bd("4"))), "历史来源");
        jdbc.update("UPDATE purchase_requisition_line SET source_plan_line_id = NULL");
        rejectedWithoutWrites(() -> production.createTask(taskRequest(root, plan, bd("4"))), "历史来源待复核");
        jdbc.update("DELETE FROM purchase_requisition_line");
        assertThat(blockers(root)).singleElement().satisfies(row -> assertThat(row)
            .containsEntry("billNo", requisition).doesNotContainKey("sourceLineNo"));
        rejectedWithoutWrites(() -> production.createTask(taskRequest(root, plan, bd("4"))), "历史来源待复核");
    }

    @Test
    void identicalNumbersInAnotherTenantDoNotBlockOrChangeTheSelectedTenant() {
        auditedBom(false);
        var plan = createPlan(bd("20"));
        var root = bill(production.createTask(taskRequest(null, plan, TEN)));
        var child = linkedTask(root, root, plan, "1");
        var firstTenant = tenant;
        var firstState = snapshot();
        var second = createAdditionalTenant();
        TenantContext.setTenant(second);
        seedMasterData();
        auditedBom(false);
        var planB = createPlan(bd("20"));
        assertThat(planB).isEqualTo(plan);
        var rootB = bill(production.createTask(taskRequest(null, planB, TEN)));
        assertThat(rootB).isEqualTo(root);
        assertThat(blockers(root)).isEmpty();
        production.createTask(taskRequest(root, planB, bd("5")));
        assertTaskQty(root, "5");
        var secondState = snapshot();
        TenantContext.setTenant(firstTenant);
        assertThat(blockers(root)).extracting(row -> row.get("billNo")).contains(child);
        rejectedWithoutWrites(() -> production.createTask(taskRequest(root, plan, bd("5"))), child);
        // Platform logs legitimately include successful operations in tenant B.
        firstState.remove("actorLogs");
        var currentA = snapshot();
        currentA.remove("actorLogs");
        assertThat(currentA).isEqualTo(firstState);
        TenantContext.setTenant(second);
        assertThat(snapshot()).isEqualTo(secondState);
    }
    @Test
    @Timeout(60)
    void purchaseGenerationFirstMakesWaitingQuantityChangeReReadAndReject() throws Exception {
        auditedBom(false);
        var plan = createPlan(bd("20"));
        var root = bill(production.createTask(taskRequest(null, plan, TEN)));
        var held = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        var ownerPid = new AtomicInteger();
        var waitingPid = new AtomicInteger();
        try (var executor = Executors.newFixedThreadPool(2)) {
            var owner = executor.submit(() -> inTenantTransaction(ownerPid, () -> {
                var requisition = generateRequisition(plan, root);
                var before = snapshot();
                held.countDown();
                await(release);
                return Map.of("requisition", requisition, "state", before);
            }));
            try {
                assertThat(held.await(10, TimeUnit.SECONDS)).isTrue();
                var waiter = executor.submit(() -> inTenantTransaction(waitingPid,
                    () -> production.createTask(taskRequest(root, plan, bd("5")))));
                assertLockWait(waitingPid, ownerPid, "production_plan");
                release.countDown();
                @SuppressWarnings("unchecked")
                var expected = (Map<String, Object>) owner.get(20, TimeUnit.SECONDS);
                assertThat(waiter.get(20, TimeUnit.SECONDS)).isInstanceOfSatisfying(ResponseStatusException.class,
                    error -> assertThat(error.getReason()).contains(String.valueOf(expected.get("requisition"))));
                assertThat(snapshot()).isEqualTo(expected.get("state"));
                assertTaskQty(root, "10");
            } finally {
                release.countDown();
            }
        }
    }

    @Test
    @Timeout(60)
    void quantityChangeFirstMakesWaitingPlanPushDownUseNewRemainingQuota() throws Exception {
        auditedBom(false);
        var plan = createPlan(bd("20"));
        var root = bill(production.createTask(taskRequest(null, plan, TEN)));
        var held = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        var ownerPid = new AtomicInteger();
        var waitingPid = new AtomicInteger();
        try (var executor = Executors.newFixedThreadPool(2)) {
            var owner = executor.submit(() -> inTenantTransaction(ownerPid, () -> {
                var result = production.createTask(taskRequest(root, plan, bd("5")));
                held.countDown();
                await(release);
                return result;
            }));
            try {
                assertThat(held.await(10, TimeUnit.SECONDS)).isTrue();
                var waiter = executor.submit(() -> inTenantTransaction(waitingPid, () -> production.pushDownPlan(plan)));
                assertLockWait(waitingPid, ownerPid, "production_plan");
                release.countDown();
                assertThat(owner.get(20, TimeUnit.SECONDS)).isInstanceOf(Map.class);
                assertThat(waiter.get(20, TimeUnit.SECONDS)).isInstanceOf(Map.class);
                assertTaskQty(root, "5");
                assertThat(jdbc.queryForList("""
                    SELECT qty FROM production_task WHERE plan_id = (SELECT id FROM production_plan WHERE bill_no = ?)
                        AND source_kind = 'PLAN_ROOT' ORDER BY qty
                    """, BigDecimal.class, plan)).usingComparatorForType(BigDecimal::compareTo, BigDecimal.class)
                    .containsExactly(bd("5"), bd("15"));
                assertPlanAssigned(plan, "20");
            } finally {
                release.countDown();
            }
        }
    }

    @Test
    @Timeout(60)
    void planPushDownFirstMakesWaitingSaveRecheckPlanQuotaWithoutTaskPlanDeadlock() throws Exception {
        auditedBom(false);
        var plan = createPlan(bd("20"));
        var root = bill(production.createTask(taskRequest(null, plan, TEN)));
        var held = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        var ownerPid = new AtomicInteger();
        var waitingPid = new AtomicInteger();
        try (var executor = Executors.newFixedThreadPool(2)) {
            var owner = executor.submit(() -> inTenantTransaction(ownerPid, () -> {
                production.pushDownPlan(plan);
                var before = snapshot();
                held.countDown();
                await(release);
                return before;
            }));
            try {
                assertThat(held.await(10, TimeUnit.SECONDS)).isTrue();
                var waiter = executor.submit(() -> inTenantTransaction(waitingPid,
                    () -> production.createTask(taskRequest(root, plan, bd("15")))));
                assertLockWait(waitingPid, ownerPid, "production_plan");
                release.countDown();
                var expected = owner.get(20, TimeUnit.SECONDS);
                assertThat(waiter.get(20, TimeUnit.SECONDS)).isInstanceOfSatisfying(ResponseStatusException.class,
                    error -> assertThat(error.getReason()).contains("超过"));
                assertThat(snapshot()).isEqualTo(expected);
                assertPlanAssigned(plan, "20");
                assertTaskQty(root, "10");
            } finally {
                release.countDown();
            }
        }
    }

    @Test
    @Timeout(60)
    void concurrentlyAppearingBillCannotBypassExistingTaskGuardThroughUpsert() throws Exception {
        auditedBom(false);
        var plan = createPlan(bd("20"));
        var billNo = new AtomicReference<String>();
        var held = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        var ownerPid = new AtomicInteger();
        var waitingPid = new AtomicInteger();
        try (var executor = Executors.newFixedThreadPool(2)) {
            var owner = executor.submit(() -> inTenantTransaction(ownerPid, () -> {
                billNo.set(bill(production.createTask(taskRequest(null, plan, TEN))));
                linkedTask(billNo.get(), billNo.get(), plan, "1");
                var before = snapshot();
                held.countDown();
                await(release);
                return before;
            }));
            try {
                assertThat(held.await(10, TimeUnit.SECONDS)).isTrue();
                var waiter = executor.submit(() -> inTenantTransaction(waitingPid,
                    () -> production.createTask(taskRequest(billNo.get(), plan, bd("5")))));
                assertLockWait(waitingPid, ownerPid, "production_plan");
                release.countDown();
                var expected = owner.get(20, TimeUnit.SECONDS);
                assertThat(waiter.get(20, TimeUnit.SECONDS)).isInstanceOfSatisfying(ResponseStatusException.class,
                    error -> assertThat(error.getReason()).contains("刷新"));
                assertThat(snapshot()).isEqualTo(expected);
                assertTaskQty(billNo.get(), "10");
            } finally {
                release.countDown();
            }
        }
    }

    @Test
    @Timeout(60)
    void sameDraftIdConcurrentRetriesRemainIdempotentWithPlanLockOrder() throws Exception {
        auditedBom(false);
        var plan = createPlan(TEN);
        var request = new ProductionTaskAppService.TaskRequest(null, plan, BOM, WAREHOUSE, TEN, 1,
            UUID.randomUUID().toString());
        var held = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        var ownerPid = new AtomicInteger();
        var waitingPid = new AtomicInteger();
        try (var executor = Executors.newFixedThreadPool(2)) {
            var owner = executor.submit(() -> inTenantTransaction(ownerPid, () -> {
                var result = production.createTask(request);
                held.countDown();
                await(release);
                return result;
            }));
            try {
                assertThat(held.await(10, TimeUnit.SECONDS)).isTrue();
                var waiter = executor.submit(() -> inTenantTransaction(waitingPid, () -> production.createTask(request)));
                assertLockWait(waitingPid, ownerPid, "pg_advisory_xact_lock");
                release.countDown();
                @SuppressWarnings("unchecked")
                var first = (Map<String, Object>) owner.get(20, TimeUnit.SECONDS);
                @SuppressWarnings("unchecked")
                var second = (Map<String, Object>) waiter.get(20, TimeUnit.SECONDS);
                assertThat(first.get("id")).isEqualTo(second.get("id")).isEqualTo(request.draftId());
                assertThat(first.get("billNo")).isEqualTo(second.get("billNo"));
                assertThat(jdbc.queryForObject("SELECT count(*) FROM production_task", Integer.class)).isEqualTo(1);
                assertPlanAssigned(plan, "10");
            } finally {
                release.countDown();
            }
        }
    }

    private void seedProduct(String code, String warehouseId, String departmentId, boolean produce) {
        assertThat(jdbc.update("""
            INSERT INTO md_product(code, name, spec, unit, product_category_id, unit_id,
                enabled, audit_status, is_purchase, is_sale, is_inventory, is_produce, is_subcontract,
                default_warehouse_id, default_warehouse_code, default_workshop_id)
            SELECT ?, ?, '', u.code, c.id, u.id, TRUE, 'AUDITED', TRUE, FALSE, TRUE, ?, FALSE,
                ?::uuid, (SELECT code FROM md_warehouse WHERE id = ?::uuid), ?::uuid
            FROM md_unit u CROSS JOIN md_product_category c WHERE u.code = 'PCS' AND c.code = 'RAW'
            """, code, code, produce, warehouseId, warehouseId, departmentId)).isEqualTo(1);
    }

    private ProductionTaskAppService.BomLineRequest bomLine(String product, String quantity, String warehouse) {
        return new ProductionTaskAppService.BomLineRequest(product, bd(quantity), BigDecimal.ONE, bd(quantity), bd(quantity),
            "按单领料", warehouse, BigDecimal.ZERO, BigDecimal.ZERO, null, "A216 " + product + "冻结备注");
    }

    private void auditedBom(boolean repeated) {
        production.saveBom(new ProductionTaskAppService.BomRequest(BOM, PARENT, BigDecimal.ONE, "生产BOM", "A216", List.of(
            bomLine(CHILD, "1", WAREHOUSE), bomLine(repeated ? CHILD : OTHER, "1", repeated ? WAREHOUSE : OTHER_WAREHOUSE))));
        production.auditBom(BOM);
    }

    private String manualTask(BigDecimal qty, boolean repeated) {
        auditedBom(repeated);
        return bill(production.createTask(taskRequest(null, null, qty)));
    }

    private String createPlan(BigDecimal qty) {
        var plan = bill(production.createPlan(new ProductionTaskAppService.PlanRequest(
            null, PARENT, BOM, WAREHOUSE, qty, "SELF", DEPARTMENT, null)));
        production.auditPlan(plan);
        return plan;
    }

    private ProductionTaskAppService.TaskRequest taskRequest(String billNo, String plan, BigDecimal qty) {
        return new ProductionTaskAppService.TaskRequest(billNo, plan, BOM, WAREHOUSE, qty, plan == null ? null : 1);
    }

    private MaterialIssueAppService.IssueLineRequest line(Integer source, String qty) {
        return new MaterialIssueAppService.IssueLineRequest(null, source, null, null, qty == null ? null : bd(qty));
    }

    private String saveIssue(String billNo, List<MaterialIssueAppService.IssueLineRequest> lines) {
        return bill(issues.saveDraft(new MaterialIssueAppService.IssueDraftRequest(billNo, taskNo, null, "A216 选择领料", lines)));
    }

    private String linkedTask(String parentNo, String rootNo, String planNo, String qty) {
        var child = bill(production.createTask(taskRequest(null, null, bd(qty))));
        jdbc.update("""
            UPDATE production_task SET source_kind = ?,
                parent_task_id = (SELECT id FROM production_task WHERE bill_no = ?),
                root_task_id = (SELECT id FROM production_task WHERE bill_no = ?),
                source_bom_line_id = (SELECT line.id FROM prod_bom_line line
                    JOIN prod_bom bom ON bom.id = line.bom_id WHERE bom.code = ? AND line.line_no = 1),
                plan_id = (SELECT id FROM production_plan WHERE bill_no = ?),
                plan_line_id = (SELECT line.id FROM production_plan_line line
                    JOIN production_plan plan ON plan.id = line.plan_id WHERE plan.bill_no = ? AND line.line_no = 1),
                source_level = ?
            WHERE bill_no = ?
            """, parentNo == null ? "PLAN_ROOT" : "BOM_CHILD", parentNo, rootNo, BOM, planNo, planNo,
            parentNo == null ? 0 : 1, child);
        return child;
    }

    private String generateRequisition(String planNo, String sourceTaskNo) {
        var source = jdbc.queryForMap("""
            SELECT plan.id::text AS "planId", line.id::text AS "planLineId", bom_line.id::text AS "bomLineId",
                bom.version_no, product.id::text AS "productId", product.unit,
                product.default_warehouse_id::text AS "warehouseId"
            FROM production_plan plan JOIN production_plan_line line ON line.plan_id = plan.id
            JOIN prod_bom bom ON bom.id = line.bom_id
            JOIN prod_bom_line bom_line ON bom_line.bom_id = bom.id AND bom_line.line_no = 1
            JOIN md_product product ON product.id = bom_line.material_id
            WHERE plan.bill_no = ? AND line.line_no = 1
            """, planNo);
        var demand = new PurchaseRequisitionAppService.GeneratedLine(
            String.valueOf(source.get("planLineId")), 1, taskId(sourceTaskNo), 0,
            String.valueOf(source.get("bomLineId")), BOM, ((Number) source.get("version_no")).intValue(), 1,
            "ROOT/1", String.valueOf(source.get("productId")), CHILD, CHILD, "", String.valueOf(source.get("unit")),
            null, null, String.valueOf(source.get("warehouseId")), null, null, null, TEN, null, DEPARTMENT);
        return bill(requisitions.createFromProductionPlan(String.valueOf(source.get("planId")), planNo, List.of(demand)));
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

    private void rejectedWithoutWrites(Runnable action, String reason) {
        var before = snapshot();
        assertThatThrownBy(action::run).isInstanceOfSatisfying(ResponseStatusException.class, error -> {
            assertThat(error.getStatusCode().value()).isIn(400, 409);
            if (reason != null) assertThat(error.getReason()).contains(reason);
        });
        assertThat(snapshot()).isEqualTo(before);
    }

    private List<Map<String, Object>> materialSnapshots(String task) {
        return jdbc.queryForList("""
            SELECT snapshot.* FROM production_task_material_snapshot snapshot
            JOIN production_task task ON task.id = snapshot.task_id WHERE task.bill_no = ? ORDER BY snapshot.line_no
            """, task);
    }

    private String taskId(String task) {
        return jdbc.queryForObject("SELECT id::text FROM production_task WHERE bill_no = ?", String.class, task);
    }

    @SuppressWarnings("unchecked")
    private Map<String, Object> document(String task) {
        return (Map<String, Object>) production.taskDetail(task).get("document");
    }

    @SuppressWarnings("unchecked")
    private List<Map<String, Object>> blockers(String task) {
        return (List<Map<String, Object>>) document(task).get("quantityChangeBlockers");
    }

    @SuppressWarnings("unchecked")
    private void assertLines(String issue, List<Integer> sourceLines, List<String> quantities) {
        var lines = (List<Map<String, Object>>) issues.detail(issue).get("lines");
        assertThat(lines).extracting(row -> row.get("sourceLineNo")).containsExactlyElementsOf(sourceLines);
        for (int index = 0; index < quantities.size(); index++) {
            assertThat((BigDecimal) lines.get(index).get("qty")).isEqualByComparingTo(quantities.get(index));
        }
    }

    private void assertBalance(String product, String expected) {
        var balance = jdbc.queryForMap("""
            SELECT qty_on_hand, qty_available, qty_reserved FROM inv_stock_balance b
            JOIN md_product p ON p.id = b.product_id
            WHERE p.code = ? AND b.account_set_id = ?::uuid
            """, product, scopes.currentScopeId("inventory"));
        assertThat((BigDecimal) balance.get("qty_on_hand")).isEqualByComparingTo(expected);
        assertThat((BigDecimal) balance.get("qty_available")).isEqualByComparingTo(expected);
        assertThat((BigDecimal) balance.get("qty_reserved")).isZero();
    }

    private void assertIssued(String... quantities) {
        var rows = materialSnapshots(taskNo);
        assertThat(rows).hasSize(quantities.length);
        for (int index = 0; index < quantities.length; index++) {
            assertThat((BigDecimal) rows.get(index).get("issued_qty")).isEqualByComparingTo(quantities[index]);
        }
    }

    private void assertRequired(String task, String... quantities) {
        var rows = materialSnapshots(task);
        assertThat(rows).hasSize(quantities.length);
        for (int index = 0; index < quantities.length; index++) {
            assertThat((BigDecimal) rows.get(index).get("required_qty")).isEqualByComparingTo(quantities[index]);
        }
    }

    private void assertSelectedState(String stockA, String issuedA) {
        assertBalance(CHILD, stockA);
        assertBalance(OTHER, "50");
        assertIssued(issuedA, "0");
        assertThat(jdbc.queryForObject("SELECT issued_qty FROM production_task WHERE bill_no = ?", BigDecimal.class, taskNo))
            .isZero();
    }

    private void assertTaskQty(String task, String expected) {
        assertThat(jdbc.queryForObject("SELECT qty FROM production_task WHERE bill_no = ?", BigDecimal.class, task))
            .isEqualByComparingTo(expected);
    }

    private void assertPlanAssigned(String plan, String expected) {
        assertThat(jdbc.queryForObject("""
            SELECT sum(task.qty) FROM production_task task JOIN production_plan plan ON plan.id = task.plan_id
            WHERE plan.bill_no = ? AND task.source_kind = 'PLAN_ROOT' AND task.status <> 'VOID'
            """, BigDecimal.class, plan)).isEqualByComparingTo(expected);
    }

    private Object inTenantTransaction(AtomicInteger pid, Supplier<?> action) {
        var request = new MockHttpServletRequest();
        request.getSession(true).setAttribute(CurrentSessionService.SESSION_USERNAME, identity.username());
        RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(request));
        TenantContext.setTenant(tenant);
        try {
            return new TransactionTemplate(transactionManager).execute(status -> {
                jdbc.execute("SET LOCAL lock_timeout = '15s'");
                jdbc.execute("SET LOCAL statement_timeout = '20s'");
                pid.set(jdbc.queryForObject("SELECT pg_backend_pid()", Integer.class));
                return action.get();
            });
        } catch (ResponseStatusException expected) {
            return expected;
        } finally {
            TenantContext.clear();
            RequestContextHolder.resetRequestAttributes();
        }
    }

    private void assertLockWait(AtomicInteger waitingPid, AtomicInteger ownerPid, String queryContains) throws InterruptedException {
        var deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(10);
        while (System.nanoTime() < deadline) {
            if (waitingPid.get() != 0) {
                var wait = platform.queryForList("""
                    SELECT query FROM pg_stat_activity
                    WHERE pid = ? AND wait_event_type = 'Lock' AND ? = ANY(pg_blocking_pids(pid))
                    """, waitingPid.get(), ownerPid.get());
                if (!wait.isEmpty()) {
                    if (queryContains != null) assertThat(String.valueOf(wait.getFirst().get("query"))).contains(queryContains);
                    return;
                }
            }
            Thread.sleep(25);
        }
        throw new AssertionError("Expected actual PostgreSQL lock wait was not observed");
    }

    private void await(CountDownLatch latch) {
        try {
            assertThat(latch.await(15, TimeUnit.SECONDS)).isTrue();
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            throw new AssertionError(exception);
        }
    }

    @SuppressWarnings("unchecked")
    private Map<String, Object> createAdditionalTenant() {
        var code = "A216CAP" + UUID.randomUUID().toString().replace("-", "").substring(0, 12);
        var result = (Map<String, Object>) accounts.createAccountSet(
            new AccountSetManagementService.AccountSetCreateRequest(code, code, "测试", null, null, null, null, "2026-10", "2026-10"))
            .get("accountSet");
        var schema = String.valueOf(result.get("schemaName"));
        var oid = platform.queryForObject("SELECT oid::bigint FROM pg_namespace WHERE nspname = ?", Long.class, schema);
        var tables = platform.queryForList("SELECT tablename FROM pg_tables WHERE schemaname = ? ORDER BY tablename", String.class, schema);
        ownedTenants.add(new OwnedTenant(result, oid, tables));
        return result;
    }

    private static String bill(Map<String, Object> row) {
        assertThat(row.get("billNo")).isInstanceOf(String.class);
        return String.valueOf(row.get("billNo"));
    }

    private static BigDecimal bd(String value) {
        return new BigDecimal(value);
    }

    private static String quoted(String identifier) {
        assertThat(identifier).matches("[a-z][a-z0-9_]*");
        return "\"" + identifier + "\"";
    }

    private record OwnedTenant(Map<String, Object> tenant, Long namespaceOid, List<String> tables) { }
}
