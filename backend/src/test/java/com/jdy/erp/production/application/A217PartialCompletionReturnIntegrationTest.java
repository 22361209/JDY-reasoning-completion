package com.jdy.erp.production.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.when;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Supplier;
import com.jdy.erp.shared.api.BillLifecycleController;
import com.jdy.erp.shared.application.BillLifecycleService.VoidRequest;
import com.jdy.erp.system.application.AccountSetManagementService;
import com.jdy.erp.system.application.list.ListQueryRequest;
import com.jdy.erp.system.application.list.ListQueryService;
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

/** Real routed transactions and PostgreSQL blocking evidence; every schema is created and owned by this test. */
@SpringBootTest
class A217PartialCompletionReturnIntegrationTest {
    private static final String TASK = "A217-TASK";
    private static final String PARENT = "A217-PARENT";
    private static final String MATERIAL = "A217-MAT";
    private static final String OTHER = "A217-OTHER";
    private static final String WAREHOUSE = "A217-WH";
    private static final List<String> STATE_TABLES = List.of(
        "md_product", "prod_bom", "prod_bom_line", "production_plan", "production_task",
        "production_task_material_snapshot", "production_material_issue", "production_material_issue_line",
        "production_completion", "production_completion_line", "production_material_return",
        "production_material_return_line", "inv_stock_balance", "inv_stock_txn", "document_number_sequence",
        "sys_operation_log");

    @Autowired JdbcTemplate jdbc;
    @Autowired @Qualifier("platformJdbcTemplate") JdbcTemplate platform;
    @Autowired @Qualifier("platformTransactionManager") PlatformTransactionManager platformTransactions;
    @Autowired PlatformTransactionManager transactionManager;
    @Autowired AccountSetManagementService accounts;
    @Autowired TenantDataSourceRegistry pools;
    @Autowired TenantDataScopeService scopes;
    @Autowired MaterialIssueAppService issues;
    @Autowired MaterialReturnAppService returns;
    @Autowired ProductInAppService completions;
    @Autowired BillLifecycleController lifecycle;
    @Autowired ListQueryService lists;
    @MockitoBean CurrentSessionService session;
    private IsolatedAdminFixture.Identity identity;
    private Map<String,Object> tenant;
    private final List<OwnedTenant> ownedTenants = new ArrayList<>();
    private String taskId;

    @BeforeEach void setUp() {
        TenantContext.clear();
        identity = IsolatedAdminFixture.create(platform, "a217-partial-return");
        requestActor();
        when(session.currentUsername()).thenReturn(identity.username());
        when(session.currentDisplayName()).thenReturn("A217 部分完工退料验收");
        when(session.currentRoleCode()).thenReturn("ADMIN");
        when(session.currentUserId()).thenReturn(identity.id());
        when(session.currentAccountSetId()).thenAnswer(invocation -> TenantContext.requireTenant().accountSetId());
        when(session.currentAccountSetCode()).thenAnswer(invocation -> TenantContext.requireTenant().accountSetCode());
        tenant = newTenant();
        TenantContext.setTenant(tenant);
        seed();
    }

    private void seed() {
        var warehouse = jdbc.queryForObject("""
            INSERT INTO md_warehouse(code,name,warehouse_type,enabled,audit_status)
            VALUES (?,'A217原仓','GENERAL',TRUE,'AUDITED') RETURNING id::text
            """,String.class,WAREHOUSE);
        for (var code : List.of(PARENT,MATERIAL,OTHER)) {
            assertThat(jdbc.update("""
                INSERT INTO md_product(code,name,spec,unit,product_category_id,unit_id,enabled,audit_status,
                    is_purchase,is_sale,is_inventory,is_produce,is_subcontract,default_warehouse_id,default_warehouse_code)
                SELECT ?,?,'',u.code,c.id,u.id,TRUE,'AUDITED',TRUE,FALSE,TRUE,?,FALSE,?::uuid,?
                FROM md_unit u CROSS JOIN md_product_category c WHERE u.code='PCS' AND c.code='RAW'
                """,code,code,PARENT.equals(code),warehouse,WAREHOUSE)).isEqualTo(1);
        }
        jdbc.update("""
            INSERT INTO inv_stock_balance(account_set_id,product_id,warehouse_id,qty_on_hand,qty_available,qty_reserved)
            SELECT ?::uuid,id,?::uuid,100,100,0 FROM md_product WHERE code IN (?,?)
            """,scopes.currentScopeId("inventory"),warehouse,MATERIAL,OTHER);
        var bom = jdbc.queryForObject("""
            INSERT INTO prod_bom(code,product_id,qty,enabled,is_current,audit_status)
            SELECT 'A217-BOM',id,1,FALSE,FALSE,'AUDITED' FROM md_product WHERE code=? RETURNING id::text
            """,String.class,PARENT);
        var plan = jdbc.queryForObject("""
            INSERT INTO production_plan(bill_no,bom_id,product_id,warehouse_id,planned_qty,department_code,status)
            SELECT 'A217-PLAN',?::uuid,id,?::uuid,10,'CY','AUDITED' FROM md_product WHERE code=? RETURNING id::text
            """,String.class,bom,warehouse,PARENT);
        taskId = jdbc.queryForObject("""
            INSERT INTO production_task(bill_no,bom_id,product_id,warehouse_id,qty,status,plan_id,department_code)
            SELECT ?,?::uuid,id,?::uuid,10,'AUDITED',?::uuid,'CY' FROM md_product WHERE code=? RETURNING id::text
            """,String.class,TASK,bom,warehouse,plan,PARENT);
        addMaterial(1,MATERIAL,"10");
    }

    @Test void tenIssuedFourCompletedTwoReturnedLeavesFourCompletableAndExactTrace() {
        var issue=issue("10"); complete("4");
        var before=snapshot(); var bill=draft(issue,"2");
        assertNumbers("10","4"); assertStock(MATERIAL,"90");
        assertThat(facts(issue,1)).containsEntry("taskQty",bd("10.0000"));
        assertFact(issue,1,"minimumRetainedQty","4"); assertFact(issue,1,"remainingQty","6");
        returns.audit(bill); returns.audit(bill);
        assertNumbers("8","4"); assertStock(MATERIAL,"92");
        assertFact(issue,1,"sourceRemainingQty","8"); assertFact(issue,1,"taskReturnableQty","4");
        assertThat(lines(returns.detail(bill)).getFirst().get("remainingQty")).isEqualTo(facts(issue,1).get("remainingQty"));
        var next=completionDraft(null);
        assertThat(jdbc.queryForObject("SELECT qty FROM production_completion WHERE bill_no=?",BigDecimal.class,next)).isEqualByComparingTo("4");
        rejected(() -> completionDraft("4.0001"));
        completions.audit(next); assertNumbers("8","8");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM inv_stock_txn WHERE source_bill_no=? AND posting_action='AUDIT'",Integer.class,bill)).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM inv_stock_txn WHERE trace_quality<>'EXACT' OR source_bill_line_id IS NULL",Integer.class)).isZero();
        assertThat(snapshot()).isNotEqualTo(before);
    }

    @Test void sixIsExactReturnBoundaryAndDraftCompletionDoesNotReserveIt() {
        var issue=issue("10"); complete("4"); var pending=completionDraft("6");
        rejected(() -> draft(issue,"6.0001"));
        var bill=draft(issue,"6"); returns.audit(bill); assertNumbers("4","4");
        rejected(() -> completions.audit(pending));
        rejected(() -> returns.preview(issue));
    }

    @Test void draftsAreRevalidatedAfterASeparateCompletionAudit() {
        var issue=issue("10"); var bill=draft(issue,"7");
        complete("4"); rejected(() -> returns.audit(bill));
        assertNumbers("10","4"); assertStock(MATERIAL,"90");
        assertFact(issue,1,"remainingQty","6");
    }

    @Test void multipleIssueSourcesShareOneTaskQuotaWithoutAllocatingCompletionToEitherIssue() {
        var small=issue("2"); var large=issue("8"); complete("4");
        assertFact(small,1,"remainingQty","2"); assertFact(large,1,"remainingQty","6");
        var one=draft(small,"2"); var two=draft(large,"6");
        returns.audit(one); rejected(() -> returns.audit(two));
        assertFact(large,1,"remainingQty","4");
        returns.audit(draft(large,"4")); assertNumbers("4","4");
    }

    @Test void differentMaterialRatiosAndRepeatedProductSparseLinesRemainSeparate() {
        addMaterial(3,OTHER,"20"); addMaterial(7,MATERIAL,"5");
        var issue=issue(Map.of(1,"10",3,"20",7,"5")); complete("4");
        assertFact(issue,1,"minimumRetainedQty","4"); assertFact(issue,3,"minimumRetainedQty","8");
        assertFact(issue,7,"minimumRetainedQty","2");
        rejected(() -> draft(issue,Map.of(7,"3.0001")));
        rejected(() -> draft(issue,Map.of(1,"2",3,"13")));
        var bill=draft(issue,Map.of(1,"2",3,"10",7,"1")); returns.audit(bill);
        assertThat(jdbc.queryForList("SELECT issued_qty FROM production_task_material_snapshot ORDER BY line_no",BigDecimal.class))
            .usingComparatorForType(BigDecimal::compareTo,BigDecimal.class).containsExactly(bd("8"),bd("10"),bd("4"));
        var next=completionDraft(null);
        assertThat(jdbc.queryForObject("SELECT qty FROM production_completion WHERE bill_no=?",BigDecimal.class,next)).isEqualByComparingTo("1");
        rejected(() -> completionDraft("1.0001"));
    }

    @Test void fractionalRetentionRoundsUpAndDefaultCompletionRoundsDown() {
        setTaskAndRequired("3","1"); var issue=issue("1"); complete("1");
        assertFact(issue,1,"minimumRetainedQty","0.3334"); assertFact(issue,1,"remainingQty","0.6666");
        rejected(() -> draft(issue,"0.6667")); returns.audit(draft(issue,"0.6666"));
        assertNumbers("0.3334","1");
        var next=completionDraft(null);
        assertThat(jdbc.queryForObject("SELECT qty FROM production_completion WHERE bill_no=?",BigDecimal.class,next)).isEqualByComparingTo("0.0002");
        rejected(() -> completionDraft("0.0003"));
    }

    @Test void exactRatiosRejectRoundedTaskSetsAndTruncateRecurringDefaultQuantity() {
        setTaskAndRequired("10","3"); var issue=issue("3");
        returns.audit(draft(issue,"2.5"));
        assertThat(jdbc.queryForObject("SELECT issued_qty FROM production_task WHERE id=?::uuid",BigDecimal.class,taskId)).isEqualByComparingTo("1.6667");
        var next=completionDraft(null);
        assertThat(jdbc.queryForObject("SELECT qty FROM production_completion WHERE bill_no=?",BigDecimal.class,next)).isEqualByComparingTo("1.6666");
        rejected(() -> completionDraft("1.6667")); completions.audit(next);
        assertNumbers("0.5","1.6666");
    }

    @Test void largeLegalQuantitiesKeepSqlRetentionEqualToExactCeiling() {
        setTaskAndRequired("10000000000000.0001","10000000000000.0000");
        jdbc.update("UPDATE inv_stock_balance SET qty_on_hand=10000000000000,qty_available=10000000000000 WHERE product_id=(SELECT id FROM md_product WHERE code=?)",MATERIAL);
        var issue=issue("10000000000000.0000"); var completion=complete("10000000000000.0000");
        assertFact(issue,1,"minimumRetainedQty","10000000000000.0000");
        assertFact(issue,1,"remainingQty","0"); rejected(() -> draft(issue,"0.0001"));
        completions.reverse(completion); returns.audit(draft(issue,"0.0001"));
        var next=completionDraft(null);
        assertThat(jdbc.queryForObject("SELECT qty FROM production_completion WHERE bill_no=?",BigDecimal.class,next))
            .isEqualByComparingTo("9999999999999.9999");
        var selector=lists.query(new ListQueryRequest("product-in-task-source-selector",TASK,"",1,200,"header",
            "","asc","","","","","","","","","",false), (key,view,pageSize) -> List.of());
        assertThat(selector.rows()).hasSize(1);
        assertThat((BigDecimal)selector.rows().getFirst().get("completableQty")).isEqualByComparingTo("9999999999999.9999");
        rejected(() -> completionDraft("10000000000000.0000"));
    }

    @Test void tinyMaterialAndFrozenLossRequirementsNeverUseTheLiveBom() {
        setTaskAndRequired("3","0.0001"); var issue=issue("0.0001"); complete("1");
        assertFact(issue,1,"minimumRetainedQty","0.0001"); assertFact(issue,1,"remainingQty","0");
        rejected(() -> draft(issue,"0.0001"));
        completions.reverse(jdbc.queryForObject("SELECT bill_no FROM production_completion WHERE status='AUDITED'",String.class));
        jdbc.update("UPDATE production_task SET qty=10");
        jdbc.update("UPDATE production_task_material_snapshot SET required_qty=13");
        issue("12.9999"); complete("4");
        jdbc.update("UPDATE prod_bom SET qty=99");
        jdbc.update("UPDATE production_task_material_snapshot SET unit_qty=99");
        assertFact(issue,1,"minimumRetainedQty","5.2");
    }

    @Test void returnReverseRestoresNetIssueButReissueAndStockShortageAreAtomicRejections() {
        var issue=issue("10"); complete("4"); var bill=draft(issue,"2"); returns.audit(bill);
        returns.reverse(bill); assertNumbers("10","4"); assertStock(MATERIAL,"90");
        returns.audit(bill); issue("2"); rejected(() -> returns.reverse(bill)); assertNumbers("10","4");
        // A separate source return creates real warehouse availability before the controlled insufficient-stock case.
        var second=draft(issue,"1"); returns.audit(second);
        jdbc.update("UPDATE inv_stock_balance SET qty_on_hand=0,qty_available=0 WHERE product_id=(SELECT id FROM md_product WHERE code=?)",MATERIAL);
        rejected(() -> returns.reverse(second)); assertNumbers("9","4");
    }

    @Test void completionReverseReleasesRetentionAndRedReverseRechecksItsRestoration() {
        var issue=issue("10"); var original=complete("4");
        var returned=draft(issue,"2"); returns.audit(returned);
        completions.reverse(original); assertNumbers("8","0"); assertFact(issue,1,"remainingQty","8");
        completions.audit(original); assertNumbers("8","4");
        var red=bill(completions.redReverse(original,new MaterialIssueAppService.RedReverseRequest(null)));
        completions.audit(red); assertNumbers("8","0");
        var later=draft(issue,"5"); returns.audit(later); assertNumbers("3","0");
        rejected(() -> completions.reverse(red));
        returns.reverse(later); completions.reverse(red); assertNumbers("8","4");
    }

    @Test void issueRedReverseCannotRestoreMoreThanFrozenRequirementAfterReissue() {
        var original=issue("10"); var red=bill(issues.redReverse(original,new MaterialIssueAppService.RedReverseRequest(null)));
        issues.audit(red); assertNumbers("0","0"); var replacement=issue("8");
        rejected(() -> issues.reverse(red)); assertNumbers("8","0");
        issues.reverse(replacement); issues.reverse(red); assertNumbers("10","0");
    }

    @Test void closedAndFrozenTasksRequireLifecycleRecoveryForEveryQuantityMutation() {
        var issue=issue("10"); var completion=complete("4"); var bill=draft(issue,"2"); returns.audit(bill);
        var pending=draft(issue,"1"); var completionPending=completionDraft("1");
        for (var column:List.of("close_status","frozen_status")) {
            if (column.equals("close_status")) lifecycle.close("productionTask",TASK,new BillLifecycleController.ReasonRequest("A217关闭测试"));
            else lifecycle.freeze("productionTask",TASK,new BillLifecycleController.ReasonRequest("A217冻结测试"));
            rejected(() -> returns.preview(issue)); rejected(() -> draft(issue,"1"));
            rejected(() -> returns.audit(pending)); rejected(() -> returns.reverse(bill));
            rejected(() -> completions.audit(completionPending)); rejected(() -> completions.reverse(completion));
            rejected(() -> completions.redReverse(completion,new MaterialIssueAppService.RedReverseRequest(null)));
            if (column.equals("close_status")) lifecycle.unclose("productionTask",TASK,null);
            else lifecycle.unfreeze("productionTask",TASK,null);
        }
        returns.reverse(bill); assertNumbers("10","4");
    }

    @Test void fullyCompletedTaskHasNoTheoreticalSurplus() {
        var issue=issue("10"); var bill=draft(issue,"1"); complete("10");
        assertFact(issue,1,"minimumRetainedQty","10"); assertFact(issue,1,"remainingQty","0");
        rejected(() -> returns.preview(issue)); rejected(() -> draft(issue,"0.0001")); rejected(() -> returns.audit(bill));
    }

    @Test void historicalNullBomReferenceWorksButMissingOrMismatchedSnapshotIsNeverInvented() {
        var issue=issue("10"); complete("4");
        assertThat(jdbc.queryForObject("SELECT source_bom_line_id FROM production_task_material_snapshot",String.class)).isNull();
        var bill=draft(issue,"2"); returns.audit(bill); returns.reverse(bill);
        jdbc.update("UPDATE production_task_material_snapshot SET product_id=(SELECT id FROM md_product WHERE code=?)",OTHER);
        rejected(() -> returns.audit(bill)); rejected(() -> draft(issue,"1"));
        assertThat(lines(returns.detail(bill))).hasSize(1);
        assertThat(lines(returns.detail(bill)).getFirst().get("minimumRetainedQty")).isNull();
        jdbc.update("DELETE FROM production_task_material_snapshot WHERE task_id=?::uuid",taskId);
        assertThat(lines(returns.detail(bill))).hasSize(1); rejected(() -> returns.audit(bill));
    }

    @Test void voidHistoricalReturnKeepsSnapshotAfterSourceLineReplacement() {
        var issue=issue("10"); var bill=draft(issue,"2"); returns.audit(bill); returns.reverse(bill);
        lifecycle.voidBill("materialReturn",bill,new VoidRequest("A217历史来源保留",identity.username(),"mock-password"));
        var historical=lines(returns.detail(bill)).getFirst();
        issues.reverse(issue);
        issues.saveDraft(new MaterialIssueAppService.IssueDraftRequest(issue,TASK,WAREHOUSE,
            List.of(new MaterialIssueAppService.IssueLineRequest(1,1,MATERIAL,WAREHOUSE,bd("10")))));
        issues.audit(issue);
        var retained=lines(returns.detail(bill)).getFirst();
        assertThat(retained).containsEntry("sourceIssueLineId",historical.get("sourceIssueLineId"))
            .containsEntry("issueQty",historical.get("issueQty")).containsEntry("qty",historical.get("qty"));
        assertThat(retained.get("remainingQty")).isNull();
        rejected(() -> returns.saveDraft(new MaterialReturnAppService.ReturnDraftRequest(null,issue,LocalDate.now(),null,
            List.of(new MaterialReturnAppService.ReturnLineRequest(String.valueOf(historical.get("sourceIssueLineId")),MATERIAL,WAREHOUSE,bd("1"),null)))));
    }

    @Test void identicalTenantNumbersDoNotExposeOrConsumeForeignSourceUuids() {
        var source=issue("10"); complete("4"); var draft=draft(source,"2");
        var originalTenant=tenant; var sourceId=String.valueOf(lines(returns.detail(draft)).getFirst().get("sourceIssueLineId"));
        var before=snapshot(); var other=newTenant(); TenantContext.setTenant(other); seed();
        issue("10"); rejected(() -> returns.saveDraft(new MaterialReturnAppService.ReturnDraftRequest(null,source,LocalDate.now(),null,
            List.of(new MaterialReturnAppService.ReturnLineRequest(sourceId,MATERIAL,WAREHOUSE,bd("2"),null)))));
        var otherState=snapshot(); TenantContext.setTenant(originalTenant);
        before.remove("actorLogs"); var current=snapshot(); current.remove("actorLogs"); assertThat(current).isEqualTo(before);
        TenantContext.setTenant(other); assertThat(snapshot()).isEqualTo(otherState);
    }

    @Test @Timeout(60) void completionFirstMakesWaitingReturnReReadTheCommittedCompletion() throws Exception {
        var issue=issue("10"); var returned=draft(issue,"6"); var completed=completionDraft("5");
        assertWaitThenReject(() -> completions.audit(completed),() -> returns.audit(returned));
        assertNumbers("10","5");
    }

    @Test @Timeout(60) void returnFirstMakesWaitingCompletionReReadTheCommittedNetIssue() throws Exception {
        var issue=issue("10"); var returned=draft(issue,"5"); var completed=completionDraft("6");
        assertWaitThenReject(() -> returns.audit(returned),() -> completions.audit(completed));
        assertNumbers("5","0");
    }

    @Test @Timeout(60) void redCompletionReverseFirstMakesWaitingReturnRetainRestoredCompletion() throws Exception {
        var issue=issue("10"); var original=complete("6");
        var red=bill(completions.redReverse(original,new MaterialIssueAppService.RedReverseRequest(null))); completions.audit(red);
        var returned=draft(issue,"5");
        assertWaitThenReject(() -> completions.reverse(red),() -> returns.audit(returned));
        assertNumbers("10","6");
    }

    @Test @Timeout(60) void returnFirstMakesWaitingRedCompletionReverseRejectRestoration() throws Exception {
        var issue=issue("10"); var original=complete("6");
        var red=bill(completions.redReverse(original,new MaterialIssueAppService.RedReverseRequest(null))); completions.audit(red);
        var returned=draft(issue,"5");
        assertWaitThenReject(() -> returns.audit(returned),() -> completions.reverse(red));
        assertNumbers("5","0");
    }

    @Test @Timeout(60) void distinctSourceIssuesActuallyWaitOnTheSharedTaskQuota() throws Exception {
        var sourceA=issue("5"); var sourceB=issue("5"); complete("4");
        var one=draft(sourceA,"4"); var two=draft(sourceB,"4");
        assertWaitThenReject(() -> returns.audit(one),() -> returns.audit(two));
        assertNumbers("6","4");
    }

    private void assertWaitThenReject(Supplier<?> ownerAction,Supplier<?> waiterAction) throws Exception {
        var held=new CountDownLatch(1); var release=new CountDownLatch(1);
        var ownerPid=new AtomicInteger(); var waiterPid=new AtomicInteger();
        try (var executor=Executors.newFixedThreadPool(2)) {
            var owner=executor.submit(() -> inTenantTransaction(ownerPid,() -> {
                ownerAction.get(); var expected=snapshot(); held.countDown(); await(release); return expected;
            }));
            try {
                assertThat(held.await(10,TimeUnit.SECONDS)).isTrue();
                var waiter=executor.submit(() -> inTenantTransaction(waiterPid,waiterAction));
                assertLockWait(waiterPid,ownerPid);
                release.countDown(); var expected=owner.get(20,TimeUnit.SECONDS);
                assertThat(waiter.get(20,TimeUnit.SECONDS)).isInstanceOfSatisfying(ResponseStatusException.class,
                    error -> assertThat(error.getStatusCode().value()).isEqualTo(409));
                assertThat(snapshot()).isEqualTo(expected);
            } finally { release.countDown(); }
        }
    }

    private Object inTenantTransaction(AtomicInteger pid,Supplier<?> action) {
        requestActor(); TenantContext.setTenant(tenant);
        try {
            return new TransactionTemplate(transactionManager).execute(status -> {
                jdbc.execute("SET LOCAL lock_timeout='15s'"); jdbc.execute("SET LOCAL statement_timeout='20s'");
                pid.set(jdbc.queryForObject("SELECT pg_backend_pid()",Integer.class)); return action.get();
            });
        } catch (ResponseStatusException expected) { return expected; }
        finally { TenantContext.clear(); RequestContextHolder.resetRequestAttributes(); }
    }

    private void assertLockWait(AtomicInteger waiter,AtomicInteger owner) throws InterruptedException {
        var deadline=System.nanoTime()+TimeUnit.SECONDS.toNanos(10);
        while (System.nanoTime()<deadline) {
            if (waiter.get()!=0) {
                var waiting=platform.queryForList("""
                    SELECT query FROM pg_stat_activity
                    WHERE pid=? AND wait_event_type='Lock' AND ?=ANY(pg_blocking_pids(pid))
                    """,waiter.get(),owner.get());
                if (!waiting.isEmpty()) {
                    assertThat(String.valueOf(waiting.getFirst().get("query"))).contains("production_task"); return;
                }
            }
            Thread.sleep(25);
        }
        throw new AssertionError("Actual PostgreSQL task lock wait was not observed");
    }

    private void await(CountDownLatch latch) {
        try { assertThat(latch.await(15,TimeUnit.SECONDS)).isTrue(); }
        catch (InterruptedException error) { Thread.currentThread().interrupt(); throw new AssertionError(error); }
    }

    private void addMaterial(int line,String product,String required) {
        jdbc.update("""
            INSERT INTO production_task_material_snapshot(task_id,line_no,product_id,unit_qty,required_qty,issue_warehouse_id)
            SELECT ?::uuid,?,p.id,1,?,w.id FROM md_product p CROSS JOIN md_warehouse w WHERE p.code=? AND w.code=?
            """,taskId,line,bd(required),product,WAREHOUSE);
    }

    private void setTaskAndRequired(String task,String required) {
        jdbc.update("UPDATE production_task SET qty=? WHERE id=?::uuid",bd(task),taskId);
        jdbc.update("UPDATE production_task_material_snapshot SET required_qty=? WHERE task_id=?::uuid",bd(required),taskId);
    }

    private String issue(String quantity) { return issue(Map.of(1,quantity)); }
    private String issue(Map<Integer,String> quantities) {
        var requested=quantities.entrySet().stream().sorted(Map.Entry.comparingByKey()).map(entry ->
            new MaterialIssueAppService.IssueLineRequest(entry.getKey(),entry.getKey(),null,WAREHOUSE,bd(entry.getValue()))).toList();
        var result=bill(issues.saveDraft(new MaterialIssueAppService.IssueDraftRequest(null,TASK,WAREHOUSE,requested)));
        issues.audit(result); return result;
    }

    private String draft(String source,String quantity) { return draft(source,Map.of(1,quantity)); }
    private String draft(String source,Map<Integer,String> quantities) {
        var requested=quantities.entrySet().stream().sorted(Map.Entry.comparingByKey()).map(entry -> {
            var sourceLine=jdbc.queryForMap("""
                SELECT l.id::text AS id,p.code FROM production_material_issue_line l
                JOIN production_material_issue i ON i.id=l.issue_id JOIN md_product p ON p.id=l.product_id
                WHERE i.bill_no=? AND l.line_no=?
                """,source,entry.getKey());
            return new MaterialReturnAppService.ReturnLineRequest(String.valueOf(sourceLine.get("id")),
                String.valueOf(sourceLine.get("code")),WAREHOUSE,bd(entry.getValue()),"A217");
        }).toList();
        return bill(returns.saveDraft(new MaterialReturnAppService.ReturnDraftRequest(null,source,LocalDate.now(),"A217",requested)));
    }

    private String completionDraft(String quantity) {
        return bill(completions.saveDraft(new ProductInAppService.ProductInDraftRequest(null,TASK,
            quantity==null?null:bd(quantity),List.of())));
    }
    private String complete(String quantity) { var result=completionDraft(quantity); completions.audit(result); return result; }
    private Map<String,Object> facts(String issue,int line) {
        return jdbc.queryForMap(MaterialReturnAppService.sourceLinesSql()+" WHERE i.bill_no=? AND l.line_no=?",issue,line);
    }
    private void assertFact(String issue,int line,String key,String expected) { assertThat((BigDecimal)facts(issue,line).get(key)).isEqualByComparingTo(expected); }
    private void assertNumbers(String net,String completed) {
        assertThat(jdbc.queryForObject("SELECT issued_qty FROM production_task_material_snapshot WHERE task_id=?::uuid AND line_no=1",BigDecimal.class,taskId)).isEqualByComparingTo(net);
        assertThat(jdbc.queryForObject("SELECT completed_qty FROM production_task WHERE id=?::uuid",BigDecimal.class,taskId)).isEqualByComparingTo(completed);
        assertThat(jdbc.queryForObject("SELECT COALESCE(sum(qty),0) FROM production_completion WHERE task_id=?::uuid AND status='AUDITED'",BigDecimal.class,taskId)).isEqualByComparingTo(completed);
    }
    private void assertStock(String product,String expected) {
        assertThat(jdbc.queryForObject("SELECT b.qty_on_hand FROM inv_stock_balance b JOIN md_product p ON p.id=b.product_id WHERE p.code=?",BigDecimal.class,product)).isEqualByComparingTo(expected);
    }
    @SuppressWarnings("unchecked") private List<Map<String,Object>> lines(Map<String,Object> detail) { return (List<Map<String,Object>>)detail.get("lines"); }

    private Map<String,String> snapshot() {
        var result=new LinkedHashMap<String,String>();
        for (var table:STATE_TABLES) result.put(table,jdbc.queryForObject(
            "SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY to_jsonb(r)::text),'[]'::jsonb)::text FROM "+quoted(table)+" r",String.class));
        result.put("actorLogs",platform.queryForObject("""
            SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY to_jsonb(r)::text),'[]'::jsonb)::text
            FROM sys_operation_log r WHERE operated_by=?::uuid OR actor_username=?
            """,String.class,identity.id(),identity.username()));
        return result;
    }
    private void rejected(Runnable action) {
        var before=snapshot(); assertThatThrownBy(action::run).isInstanceOfSatisfying(ResponseStatusException.class,
            error -> assertThat(error.getStatusCode().value()).isIn(400,404,409));
        assertThat(snapshot()).isEqualTo(before);
    }

    private void requestActor() {
        var request=new MockHttpServletRequest(); request.getSession(true).setAttribute(CurrentSessionService.SESSION_USERNAME,identity.username());
        RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(request));
    }

    @SuppressWarnings("unchecked") private Map<String,Object> newTenant() {
        var code="A217CAP"+UUID.randomUUID().toString().replace("-","").substring(0,12);
        var result=(Map<String,Object>)accounts.createAccountSet(new AccountSetManagementService.AccountSetCreateRequest(
            code,code,"测试",null,null,null,null,"2026-10","2026-10")).get("accountSet");
        var schema=String.valueOf(result.get("schemaName"));
        var oid=platform.queryForObject("SELECT oid::bigint FROM pg_namespace WHERE nspname=?",Long.class,schema);
        var tables=platform.queryForList("SELECT tablename FROM pg_tables WHERE schemaname=? ORDER BY tablename",String.class,schema);
        assertThat(tables).containsAll(STATE_TABLES); ownedTenants.add(new OwnedTenant(result,oid,tables)); return result;
    }

    @AfterEach void cleanUp() {
        TenantContext.clear(); RequestContextHolder.resetRequestAttributes(); pools.close();
        for (var owned:ownedTenants) {
            var account=owned.tenant(); var schema=String.valueOf(account.get("schemaName"));
            assertThat(schema).matches("tenant_a217cap[a-f0-9]{12}"); assertThat(owned.oid()).isNotNull(); assertThat(owned.tables()).isNotEmpty();
            new TransactionTemplate(platformTransactions).executeWithoutResult(status -> {
                var registered=platform.queryForList("SELECT id::text AS id,code,schema_name AS schema FROM sys_account_set WHERE id=?::uuid FOR UPDATE",account.get("id"));
                assertThat(registered).hasSize(1); assertThat(registered.getFirst()).containsEntry("code",account.get("code")).containsEntry("schema",schema);
                assertThat(platform.queryForObject("SELECT oid::bigint FROM pg_namespace WHERE nspname=?",Long.class,schema)).isEqualTo(owned.oid());
                assertThat(platform.queryForList("SELECT tablename FROM pg_tables WHERE schemaname=? ORDER BY tablename",String.class,schema)).isEqualTo(owned.tables());
                var tableList=owned.tables().stream().map(table -> quoted(schema)+"."+quoted(table)).collect(java.util.stream.Collectors.joining(", "));
                platform.execute("DROP TABLE "+tableList+" RESTRICT"); platform.execute("DROP SCHEMA "+quoted(schema)+" RESTRICT");
                platform.update("DELETE FROM sys_operation_log WHERE target_id=?::uuid OR account_set_id=?::uuid",account.get("id"),account.get("id"));
                platform.update("DELETE FROM sys_user_account_set WHERE account_set_id=?::uuid",account.get("id"));
                assertThat(platform.update("DELETE FROM sys_account_set WHERE id=?::uuid",account.get("id"))).isEqualTo(1);
            });
            assertThat(platform.queryForObject("SELECT count(*) FROM pg_namespace WHERE nspname=?",Integer.class,schema)).isZero();
        }
        IsolatedAdminFixture.remove(platform,identity);
    }

    private static String quoted(String value) { assertThat(value).matches("[a-z][a-z0-9_]*"); return "\""+value+"\""; }
    private static BigDecimal bd(String value) { return new BigDecimal(value); }
    private static String bill(Map<String,Object> value) { return String.valueOf(value.get("billNo")); }
    private record OwnedTenant(Map<String,Object> tenant,Long oid,List<String> tables) { }
}
