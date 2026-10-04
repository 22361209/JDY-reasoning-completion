package com.jdy.erp.inventory.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.function.Supplier;

import com.jdy.erp.inventory.application.StockCountAppService.RecountLine;
import com.jdy.erp.inventory.application.StockCountAppService.RecountRequest;
import com.jdy.erp.inventory.application.StockCountAppService.StockCountDraftRequest;
import com.jdy.erp.inventory.application.StockCountAppService.StockCountLineRequest;
import com.jdy.erp.inventory.application.StockCountBaselineService.Candidate;
import com.jdy.erp.inventory.application.StockCountBaselineService.MutationRequest;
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
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;
import org.springframework.web.server.ResponseStatusException;

/** Real routed transactions, an owned tenant schema and a fully authenticated owned ADMIN session. */
@SpringBootTest
class StockCountBaselineIntegrationTest {
    @Autowired StockCountAppService counts;
    @Autowired StockCountGainAppService gains;
    @Autowired StockCountLossAppService losses;
    @Autowired OpeningStockService opening;
    @Autowired InventoryPostingService posting;
    @Autowired OtherStockInAppService otherStockIn;
    @Autowired AccountSetManagementService accounts;
    @Autowired CurrentSessionService sessions;
    @Autowired TenantDataScopeService scopes;
    @Autowired TenantDataSourceRegistry dataSources;
    @Autowired PlatformTransactionManager transactionManager;
    @Autowired JdbcTemplate jdbc;
    @Autowired @Qualifier("platformJdbcTemplate") JdbcTemplate platform;
    private IsolatedAdminFixture.Identity identity;
    private Map<String, Object> account;
    private MockHttpSession session;
    private String accountCode;
    private String accountId;
    private String schema;
    private String product;
    private String warehouseA;
    private String warehouseB;
    private String scope;
    private TransactionTemplate transaction;
    private final Map<String, String> billAliases = new LinkedHashMap<>();

    @BeforeEach
    void createTenantAndAuthenticatedSession() {
        identity = IsolatedAdminFixture.create(platform, "a215");
        login("BLD-TEST");
        accountCode = "A215-" + UUID.randomUUID().toString().substring(0, 8).toUpperCase();
        var result = accounts.createAccountSet(new AccountSetManagementService.AccountSetCreateRequest(
            accountCode, accountCode + " 盘点基准验收", "测试", null, null, null, null, "2026-10", "2026-10"));
        account = castMap(result.get("accountSet"));
        schema = (String) account.get("schemaName");
        accountId = (String) account.get("id");
        login(accountCode);
        account = sessions.currentAccountSet();
        session = (MockHttpSession) ((ServletRequestAttributes) RequestContextHolder.currentRequestAttributes()).getRequest().getSession(false);
        scope = scopes.currentScopeId("inventory");
        transaction = new TransactionTemplate(transactionManager);
        product = jdbc.queryForObject("""
            INSERT INTO md_product (code,name,spec,unit,product_category_id,unit_id,enabled,audit_status,is_inventory)
            SELECT 'A215-P','盘点验收物料','','PCS',c.id,u.id,TRUE,'AUDITED',TRUE
            FROM md_product_category c CROSS JOIN md_unit u WHERE c.code='RAW' AND u.code='PCS' RETURNING id::text
            """, String.class);
        warehouseA = warehouse("A215-A"); warehouseB = warehouse("A215-B");
        opening.saveRows(List.of(
            new OpeningStockService.OpeningStockLineRequest("A215-P", "A215-A", new BigDecimal("100"), BigDecimal.ONE, "A215"),
            new OpeningStockService.OpeningStockLineRequest("A215-P", "A215-B", new BigDecimal("100"), BigDecimal.ONE, "A215")));
        assertThat(scope).isNotEqualTo(accountId);
    }

    @AfterEach
    void removeOnlyOwnedFixture() {
        TenantContext.clear(); RequestContextHolder.resetRequestAttributes();
        dataSources.close();
        if (schema != null) {
            assertThat(schema).matches("[a-z][a-z0-9_]+");
            platform.execute("DROP SCHEMA IF EXISTS \"" + schema + "\" CASCADE");
        }
        if (accountId != null) {
            platform.update("DELETE FROM sys_user_account_set WHERE account_set_id=?::uuid", accountId);
            platform.update("DELETE FROM sys_session_account_scope WHERE account_set_id=?::uuid", accountId);
            platform.update("DELETE FROM sys_account_set WHERE id=?::uuid", accountId);
        }
        IsolatedAdminFixture.remove(platform, identity);
    }

    @Test
    void ordinarySaveDeletionAndReaddingNeverRefreshAnObservedKey() {
        create("C1", line("A215-A", "95"), line("A215-B", "100"));
        var original = countRows("C1").getFirst();
        var registry = registry("C1");
        move("A215-A", "-10");
        save("C1", line("A215-A", "95"), line("A215-B", "100"));
        assertThat(countRows("C1").getFirst()).containsEntry("systemQty", new BigDecimal("100.0000"))
            .containsEntry("diffQty", new BigDecimal("-5.0000")).containsEntry("baselineStatus", "CHANGED");
        assertThat(registry("C1")).isEqualTo(registry);
        save("C1", line("A215-B", "100"));
        var preview = counts.bookQuantity(null, "A215-P", "A215-A", bill("C1"));
        assertThat(preview.get("lineId")).isEqualTo(original.get("lineId"));
        assertThat((BigDecimal) preview.get("bookQuantity")).isEqualByComparingTo("100");
        save("C1", line("A215-A", "95"), line("A215-B", "100"));
        assertThat(countRows("C1").getFirst().get("lineId")).isEqualTo(original.get("lineId"));
        conflict(() -> counts.audit(bill("C1"), mutation("stock_count", "C1")));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM stock_count_loss", Integer.class)).isZero();
        assertThat(status("stock_count", "C1")).isEqualTo("DRAFT");
        assertQuantity("A215-A", "90");
    }

    @Test
    void identitiesVersionsAccountAndPrecisionCannotBeBypassed() {
        create("C2", line("A215-A", "100"));
        var version = mutation("stock_count", "C2");
        var row = countRows("C2").getFirst();
        conflict(() -> create("C2", line("A215-A", "100")));
        conflict(() -> save("C2", line("A215-A", "100"), line("A215-A", "99")));
        var wrongKey = new StockCountLineRequest(product, null, "A215-B", null, BigDecimal.ONE, BigDecimal.ONE, null, (String) row.get("lineId"));
        conflict(() -> save("C2", wrongKey));
        badRequest(() -> counts.audit(bill("C2")));
        badRequest(() -> save("C2", line("A215-A", "1.00001")));
        conflict(() -> counts.audit(bill("C2"), new MutationRequest(version.documentId(), version.version(), UUID.randomUUID().toString())));
        save("C2", line("A215-B", "100"), line("A215-A", "100"));
        assertThat(countRows("C2").get(1).get("lineId")).isEqualTo(row.get("lineId"));
        conflict(() -> counts.audit(bill("C2"), version));
        assertThat(countRows("C2")).allSatisfy(line -> assertThat(line.get("baselineStatus")).isEqualTo("CURRENT"));
    }

    @Test
    void explicitRecountChangesBaselineOnlyAfterCompleteReentryAndLogsIt() {
        create("C3", line("A215-A", "95"), line("A215-B", "100"));
        move("A215-A", "-10");
        var facts = facts();
        var before = mutation("stock_count", "C3");
        var preview = counts.recountPreview(bill("C3"), before);
        assertThat(mutation("stock_count", "C3")).isEqualTo(before);
        var request = recount(preview, "95", "100");
        badRequest(() -> counts.recount(bill("C3"), new RecountRequest(request.documentId(), request.version(), accountId, List.of(request.lines().getFirst()))));
        var missingQty = new RecountLine(request.lines().getFirst().lineId(), request.lines().getFirst().candidate(), null);
        badRequest(() -> counts.recount(bill("C3"), new RecountRequest(request.documentId(), request.version(), accountId, List.of(missingQty, request.lines().get(1)))));
        counts.recount(bill("C3"), request);
        assertThat(countRows("C3").getFirst()).containsEntry("systemQty", new BigDecimal("90.0000"))
            .containsEntry("diffQty", new BigDecimal("5.0000")).containsEntry("baselineStatus", "CURRENT");
        assertThat(facts()).isEqualTo(facts);
        assertThat(status("stock_count", "C3")).isEqualTo("DRAFT");
        assertThat(platform.queryForObject("SELECT inventory_opening_locked FROM sys_account_set WHERE id=?::uuid", Boolean.class, accountId)).isFalse();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM sys_operation_log WHERE action_code='RECOUNT' AND target_no=?", Integer.class, bill("C3"))).isEqualTo(1);
        conflict(() -> counts.recount(bill("C3"), request));
    }

    @Test
    void netZeroMovementAndAbsentToPresentInvalidateCandidates() {
        create("C4", line("A215-A", "100"));
        var request = recount(counts.recountPreview(bill("C4"), mutation("stock_count", "C4")), "100");
        var originalRegistry = registry("C4");
        move("A215-A", "-1"); move("A215-A", "1");
        conflict(() -> counts.recount(bill("C4"), request));
        assertThat(registry("C4")).isEqualTo(originalRegistry);
        assertQuantity("A215-A", "100");
        warehouse("A215-EMPTY");
        create("C4-EMPTY", line("A215-EMPTY", "0"));
        var absent = recount(counts.recountPreview(bill("C4-EMPTY"), mutation("stock_count", "C4-EMPTY")), "0");
        assertThat(absent.lines().getFirst().candidate().state()).isEqualTo("ABSENT");
        jdbc.update("INSERT INTO inv_stock_balance(account_set_id,product_id,warehouse_id,qty_on_hand,qty_available,qty_reserved) SELECT ?::uuid,?::uuid,id,0,0,0 FROM md_warehouse WHERE code='A215-EMPTY'", scope, product);
        conflict(() -> counts.recount(bill("C4-EMPTY"), absent));
        assertThat(countRows("C4-EMPTY").getFirst().get("baselineStatus")).isEqualTo("CHANGED");
    }

    @Test
    void legacyUnknownAndMalformedMetadataAreNeverSilentlyRecaptured() {
        create("C5", line("A215-A", "95"), line("A215-B", "100"));
        jdbc.update("UPDATE stock_count SET baseline_registry=NULL WHERE bill_no=?", bill("C5"));
        var oldId = countRows("C5").getFirst().get("lineId");
        save("C5", line("A215-B", "100"));
        move("A215-A", "-10");
        save("C5", line("A215-A", "95"), line("A215-B", "100"));
        assertThat(countRows("C5").getFirst()).containsEntry("lineId", oldId).containsEntry("baselineStatus", "UNKNOWN")
            .containsEntry("systemQty", new BigDecimal("100.0000"));
        conflict(() -> counts.audit(bill("C5"), mutation("stock_count", "C5")));
        counts.recount(bill("C5"), recount(counts.recountPreview(bill("C5"), mutation("stock_count", "C5")), "95", "100"));
        assertThat(countRows("C5").getFirst().get("baselineStatus")).isEqualTo("CURRENT");
        var before = registry("C5");
        jdbc.update("UPDATE stock_count SET baseline_registry=jsonb_set(baseline_registry,ARRAY[?, 'balanceVersion'],'7'::jsonb) WHERE bill_no=?", product + "|" + warehouseA, bill("C5"));
        conflict(() -> save("C5", line("A215-A", "95"), line("A215-B", "100")));
        assertThat(registry("C5")).isNotEqualTo(before);
        assertThat(jdbc.queryForObject("SELECT system_qty FROM stock_count_line WHERE bill_id=(SELECT id FROM stock_count WHERE bill_no=?) AND warehouse_id=?::uuid", BigDecimal.class, bill("C5"), warehouseA)).isEqualByComparingTo("90");
    }

    @Test
    void sourceEditsPreserveIdentityAndMixedDirectionsValidateOnlyTheirOwnKeys() {
        create("C6", line("A215-A", "105"), line("A215-B", "95"));
        counts.audit(bill("C6"), mutation("stock_count", "C6"));
        var original = adjustmentRows("stock_count_gain", "PY-C6").getFirst();
        gains.saveDraft(gainRequest("PY-C6", "5", "合法备注"));
        assertThat(adjustmentRows("stock_count_gain", "PY-C6").getFirst().get("lineId")).isEqualTo(original.get("lineId"));
        assertThat(jdbc.queryForObject("SELECT source_bill_id::text FROM stock_count_gain_line WHERE id=?::uuid", String.class, original.get("lineId")))
            .isEqualTo(mutation("stock_count", "C6").documentId());
        conflict(() -> gains.saveDraft(gainRequest("PY-C6", "6", "不得改数量")));
        badRequest(() -> gains.audit(bill("PY-C6")));
        gains.audit(bill("PY-C6"), mutation("stock_count_gain", "PY-C6"));
        losses.audit(bill("PK-C6"), mutation("stock_count_loss", "PK-C6"));
        assertQuantity("A215-A", "105"); assertQuantity("A215-B", "95");
        conflict(() -> counts.reverse(bill("C6"), mutation("stock_count", "C6")));
        gains.reverse(bill("PY-C6"), mutation("stock_count_gain", "PY-C6"));
        conflict(() -> gains.audit(bill("PY-C6"), mutation("stock_count_gain", "PY-C6")));
        assertQuantity("A215-A", "100");
    }

    @Test
    void historicalReverseUsesExactFactsWithoutDemandingOldBaselineOrAuditedParent() {
        create("C7", line("A215-A", "105"));
        counts.audit(bill("C7"), mutation("stock_count", "C7"));
        gains.audit(bill("PY-C7"), mutation("stock_count_gain", "PY-C7"));
        jdbc.update("UPDATE stock_count SET baseline_registry=NULL,status='DRAFT' WHERE bill_no=?", bill("C7"));
        gains.reverse(bill("PY-C7"), mutation("stock_count_gain", "PY-C7"));
        assertQuantity("A215-A", "100");
        gains.saveDraft(gainRequest("PY-C7", "5", "历史反审后仍可改备注"));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM inv_stock_txn WHERE source_bill_no=? AND trace_quality='EXACT' AND source_bill_line_id IS NOT NULL", Integer.class, bill("PY-C7"))).isEqualTo(2);
        conflict(() -> gains.audit(bill("PY-C7"), mutation("stock_count_gain", "PY-C7")));
        jdbc.update("UPDATE stock_count_gain SET source_bill_id=NULL WHERE bill_no=?", bill("PY-C7"));
        conflict(() -> gains.saveDraft(gainRequest("PY-C7", "5", "来源缺损")));
    }

    @Test
    void occupiedAdjustmentNumberCannotBeTakenOverAndFailedReservationRollsBack() {
        create("C8", line("A215-A", "105"), line("A215-B", "95"));
        var manual = losses.saveDraft(new StockCountLossAppService.StockCountLossDraftRequest(null, null, "2026-10-05", "A215", "A215",
            List.of(new StockCountLossAppService.StockCountLossLineRequest(product, null, "A215-A", null, BigDecimal.ONE, BigDecimal.ONE, null))));
        // The old same-number manual document is a deliberate fixture confined to this owned tenant.
        // Create its valid contents with automatic numbering, then reproduce the historical collision.
        jdbc.update("UPDATE stock_count_loss SET bill_no=? WHERE id=?::uuid", bill("PK-C8"), manual.get("id"));
        conflict(() -> counts.audit(bill("C8"), mutation("stock_count", "C8")));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM stock_count_gain WHERE bill_no=?", Integer.class, bill("PY-C8"))).isZero();
        assertThat(mutation("stock_count_loss", "PK-C8").documentId()).isEqualTo(manual.get("id"));
        assertThat(jdbc.queryForObject("SELECT source_bill_id FROM stock_count_loss WHERE bill_no=?", Object.class, bill("PK-C8"))).isNull();
        losses.audit(bill("PK-C8"));
        assertQuantity("A215-A", "99");
    }

    @Test
    void voidDownstreamStillFreezesItsParentAndBalanceIdentityIsPartOfRecountCas() {
        create("C8-VOID", line("A215-A", "105"));
        counts.audit(bill("C8-VOID"), mutation("stock_count", "C8-VOID"));
        gains.voidBill(bill("PY-C8-VOID"), new com.jdy.erp.shared.application.BillLifecycleService.VoidRequest("取消本次调整", identity.username(), IsolatedAdminFixture.PASSWORD));
        conflict(() -> counts.reverse(bill("C8-VOID"), mutation("stock_count", "C8-VOID")));
        // Simulate an existing historical draft parent; VOID descendants must still block every rewrite.
        jdbc.update("UPDATE stock_count SET status='DRAFT' WHERE bill_no=?", bill("C8-VOID"));
        conflict(() -> save("C8-VOID", line("A215-A", "105")));
        conflict(() -> counts.recountPreview(bill("C8-VOID"), mutation("stock_count", "C8-VOID")));
        create("C8-IDENTITY", line("A215-B", "100"));
        var request = recount(counts.recountPreview(bill("C8-IDENTITY"), mutation("stock_count", "C8-IDENTITY")), "100");
        jdbc.update("UPDATE inv_stock_balance SET id=gen_random_uuid() WHERE product_id=?::uuid AND warehouse_id=?::uuid", product, warehouseB);
        conflict(() -> counts.recount(bill("C8-IDENTITY"), request));
    }

    @Test
    void adjustmentValidatesAllLinesBeforePostingAnyOfThem() {
        create("C9", line("A215-A", "105"), line("A215-B", "105"));
        counts.audit(bill("C9"), mutation("stock_count", "C9"));
        move("A215-B", "-1");
        var facts = facts();
        conflict(() -> gains.audit(bill("PY-C9"), mutation("stock_count_gain", "PY-C9")));
        assertThat(facts()).isEqualTo(facts);
        assertQuantity("A215-A", "100"); assertQuantity("A215-B", "99");
        assertThat(status("stock_count_gain", "PY-C9")).isEqualTo("DRAFT");
    }

    @Test
    void simultaneousSaveAndRecountHaveExactlyOneWinner() throws Exception {
        create("C10", line("A215-A", "95"));
        var current = mutation("stock_count", "C10");
        var request = recount(counts.recountPreview(bill("C10"), current), "96");
        var draft = draft("C10", current, List.of(line("A215-A", "97")));
        var start = new CountDownLatch(1);
        try (var executor = Executors.newFixedThreadPool(2)) {
            var a = executor.submit(() -> threaded(() -> { await(start); return counts.recount(bill("C10"), request); }));
            var b = executor.submit(() -> threaded(() -> { await(start); return counts.saveDraft(draft); }));
            start.countDown();
            var results = List.of(a.get(15, TimeUnit.SECONDS), b.get(15, TimeUnit.SECONDS));
            assertThat(results.stream().filter(Map.class::isInstance).count()).isEqualTo(1);
            assertThat(results.stream().filter(ResponseStatusException.class::isInstance).count()).isEqualTo(1);
            assertThat(mutation("stock_count", "C10").version()).isEqualTo("1");
        }
    }

    @Test
    void countAuditWaitsForAccountPostingThenRejectsTheChangedBaseline() throws Exception {
        create("C11", line("A215-A", "95"));
        var mutation = mutation("stock_count", "C11");
        var name = "a215-account-" + UUID.randomUUID();
        var future = new ArrayList<Future<Object>>();
        try (var executor = Executors.newSingleThreadExecutor()) {
            transaction.executeWithoutResult(tx -> {
                jdbc.queryForList("SELECT id FROM public.sys_account_set WHERE id=?::uuid FOR UPDATE", accountId);
                future.add(executor.submit(() -> threaded(() -> transaction.execute(inner -> {
                    jdbc.queryForObject("SELECT set_config('application_name',?,true)", String.class, name);
                    return counts.audit(bill("C11"), mutation);
                }))));
                waitForDatabaseLock(name);
                move("A215-A", "-10");
            });
            assertConflictResult(future.getFirst().get(15, TimeUnit.SECONDS));
        }
        assertThat(status("stock_count", "C11")).isEqualTo("DRAFT");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM stock_count_loss", Integer.class)).isZero();
        assertQuantity("A215-A", "90");
    }

    @Test
    void sourceAuditWaitsOnParentBeforeTakingChildLockAndRejectsConcurrentSave() throws Exception {
        create("C12", line("A215-A", "105"));
        counts.audit(bill("C12"), mutation("stock_count", "C12"));
        var mutation = mutation("stock_count_gain", "PY-C12");
        var request = gainRequest("PY-C12", "5", "并发父锁下保存");
        var name = "a215-parent-" + UUID.randomUUID();
        var future = new ArrayList<Future<Object>>();
        try (var executor = Executors.newSingleThreadExecutor()) {
            transaction.executeWithoutResult(tx -> {
                jdbc.queryForList("SELECT id FROM stock_count WHERE bill_no=? FOR UPDATE", bill("C12"));
                future.add(executor.submit(() -> threaded(() -> transaction.execute(inner -> {
                    jdbc.queryForObject("SELECT set_config('application_name',?,true)", String.class, name);
                    return gains.audit(bill("PY-C12"), mutation);
                }))));
                waitForDatabaseLock(name);
                // This succeeds only when the blocked audit has not locked the child first.
                assertThat(jdbc.queryForList("SELECT id FROM stock_count_gain WHERE bill_no=? FOR UPDATE NOWAIT", bill("PY-C12"))).hasSize(1);
                gains.saveDraft(request);
            });
            assertConflictResult(future.getFirst().get(15, TimeUnit.SECONDS));
        }
        assertThat(status("stock_count_gain", "PY-C12")).isEqualTo("DRAFT");
        assertQuantity("A215-A", "100");
    }

    @Test
    void countAuditCommitsBeforeFormalInventoryPostingAndGeneratedAdjustmentBecomesStale() throws Exception {
        create("C13", line("A215-A", "95"));
        var countMutation = mutation("stock_count", "C13");
        var originalRegistry = registry("C13");
        var receipt = formalReceiptDraft("A215-A", "1");
        var originalFacts = facts();
        var result = serializeAtAccountLock(
            () -> counts.audit(bill("C13"), countMutation),
            () -> otherStockIn.audit(receipt));
        assertThat(result).isInstanceOf(Map.class);
        assertThat(status("stock_count", "C13")).isEqualTo("AUDITED");
        assertThat(status("other_stock_in", receipt)).isEqualTo("AUDITED");
        assertThat(status("stock_count_loss", "PK-C13")).isEqualTo("DRAFT");
        assertThat(facts()).isEqualTo(originalFacts + 1);
        assertQuantity("A215-A", "101");
        assertThat(registry("C13")).isEqualTo(originalRegistry);
        var adjustmentMutation = mutation("stock_count_loss", "PK-C13");
        conflict(() -> losses.audit(bill("PK-C13"), adjustmentMutation));
        assertThat(mutation("stock_count_loss", "PK-C13")).isEqualTo(adjustmentMutation);
        assertThat(facts()).isEqualTo(originalFacts + 1);
        assertFormalReceiptFact(receipt, "1");
    }

    @Test
    void sourceAuditAndReverseSerializeWithFormalPostingInBothOrders() throws Exception {
        // Shared account coordination gets both orders for each action, while Gain/Loss supply both sign paths.
        // A full Cartesian product would repeat the same locking contract without adding another outcome.
        var cases = List.of(new SourceRace(true, false, true), new SourceRace(false, false, false),
            new SourceRace(true, true, false), new SourceRace(false, true, true));
        var caseNumber = 0;
        for (var scenario : cases) {
            var countAlias = "C14-" + ++caseNumber;
            var beforeCount = (BigDecimal) counts.bookQuantity(null, "A215-P", "A215-A").get("bookQuantity");
            var delta = new BigDecimal(scenario.gain() ? "5" : "-5");
            create(countAlias, line("A215-A", beforeCount.add(delta).toPlainString()));
            counts.audit(bill(countAlias), mutation("stock_count", countAlias));
            var sourceAlias = (scenario.gain() ? "PY-" : "PK-") + countAlias;
            var sourceTable = scenario.gain() ? "stock_count_gain" : "stock_count_loss";
            if (scenario.reverse()) {
                if (scenario.gain()) gains.audit(bill(sourceAlias), mutation(sourceTable, sourceAlias));
                else losses.audit(bill(sourceAlias), mutation(sourceTable, sourceAlias));
            }
            var sourceMutation = mutation(sourceTable, sourceAlias);
            var originalRegistry = registry(countAlias);
            var receipt = formalReceiptDraft("A215-A", "1");
            var originalFacts = facts();
            Supplier<Object> sourceAction = () -> {
                if (scenario.reverse()) {
                    return scenario.gain() ? gains.reverse(bill(sourceAlias), sourceMutation) : losses.reverse(bill(sourceAlias), sourceMutation);
                }
                return scenario.gain() ? gains.audit(bill(sourceAlias), sourceMutation) : losses.audit(bill(sourceAlias), sourceMutation);
            };
            Supplier<Object> receiptAction = () -> otherStockIn.audit(receipt);
            var result = scenario.sourceFirst() ? serializeAtAccountLock(sourceAction, receiptAction)
                : serializeAtAccountLock(receiptAction, sourceAction);
            var staleForward = !scenario.reverse() && !scenario.sourceFirst();
            if (staleForward) {
                assertConflictResult(result);
                assertThat(mutation(sourceTable, sourceAlias)).isEqualTo(sourceMutation);
            } else {
                assertThat(result).isInstanceOf(Map.class);
            }
            var expectedQuantity = beforeCount.add(BigDecimal.ONE);
            if (!scenario.reverse() && !staleForward) expectedQuantity = expectedQuantity.add(delta);
            assertQuantity("A215-A", expectedQuantity.toPlainString());
            assertThat(facts()).isEqualTo(originalFacts + (staleForward ? 1 : 2));
            assertThat(status(sourceTable, sourceAlias)).isEqualTo(scenario.reverse() || staleForward ? "DRAFT" : "AUDITED");
            assertThat(registry(countAlias)).isEqualTo(originalRegistry);
            assertThat(jdbc.queryForObject("SELECT count(*) FROM inv_stock_txn WHERE source_bill_no=?", Integer.class, bill(sourceAlias)))
                .isEqualTo(scenario.reverse() ? 2 : staleForward ? 0 : 1);
            if (scenario.reverse()) {
                assertThat(jdbc.queryForObject("""
                    SELECT count(*) FROM inv_stock_txn reversal
                    JOIN inv_stock_txn original ON original.id=reversal.reversal_of_txn_id
                    WHERE reversal.source_bill_no=? AND original.source_bill_no=?
                      AND reversal.trace_quality='EXACT' AND original.trace_quality='EXACT'
                      AND reversal.source_bill_line_id=original.source_bill_line_id
                      AND reversal.qty_delta=-original.qty_delta
                    """, Integer.class, bill(sourceAlias), bill(sourceAlias))).isEqualTo(1);
            }
            assertFormalReceiptFact(receipt, "1");
            assertThat(jdbc.queryForObject("SELECT sum(qty_delta) FROM inv_stock_txn WHERE account_set_id=?::uuid AND product_id=?::uuid AND warehouse_id=?::uuid",
                BigDecimal.class, scope, product, warehouseA)).isEqualByComparingTo(expectedQuantity);
        }
    }

    @Test
    void absentBaselineAndFirstFormalReceiptSerializeInBothOrders() throws Exception {
        for (var countFirst : List.of(true, false)) {
            var warehouse = countFirst ? "A215-ABSENT-COUNT" : "A215-ABSENT-RECEIPT";
            var warehouseId = warehouse(warehouse);
            var alias = countFirst ? "C15-COUNT" : "C15-RECEIPT";
            create(alias, line(warehouse, "5"));
            var before = mutation("stock_count", alias);
            var preview = recount(counts.recountPreview(bill(alias), before), "5");
            assertThat(preview.lines().getFirst().candidate().state()).isEqualTo("ABSENT");
            var originalRegistry = registry(alias);
            var receipt = formalReceiptDraft(warehouse, "7");
            var originalFacts = facts();
            Supplier<Object> countAction = () -> counts.audit(bill(alias), before);
            Supplier<Object> receiptAction = () -> otherStockIn.audit(receipt);
            var result = countFirst ? serializeAtAccountLock(countAction, receiptAction)
                : serializeAtAccountLock(receiptAction, countAction);
            if (countFirst) assertThat(result).isInstanceOf(Map.class);
            else {
                assertConflictResult(result);
                assertThat(mutation("stock_count", alias)).isEqualTo(before);
            }
            assertThat(status("stock_count", alias)).isEqualTo(countFirst ? "AUDITED" : "DRAFT");
            assertThat(registry(alias)).isEqualTo(originalRegistry);
            assertThat(jdbc.queryForObject("SELECT count(*) FROM stock_count_gain WHERE source_bill_id=?::uuid", Integer.class, before.documentId()))
                .isEqualTo(countFirst ? 1 : 0);
            assertThat(jdbc.queryForObject("SELECT count(*) FROM stock_count_loss WHERE source_bill_id=?::uuid", Integer.class, before.documentId())).isZero();
            assertThat(jdbc.queryForObject("SELECT count(*) FROM inv_stock_balance WHERE account_set_id=?::uuid AND product_id=?::uuid AND warehouse_id=?::uuid",
                Integer.class, scope, product, warehouseId)).isEqualTo(1);
            assertQuantity(warehouse, "7");
            assertThat(facts()).isEqualTo(originalFacts + 1);
            assertFormalReceiptFact(receipt, "7");
            if (countFirst) {
                var gainAlias = "PY-" + alias;
                var child = mutation("stock_count_gain", gainAlias);
                conflict(() -> gains.audit(bill(gainAlias), child));
                assertThat(mutation("stock_count_gain", gainAlias)).isEqualTo(child);
                assertThat(facts()).isEqualTo(originalFacts + 1);
            }
        }
    }

    @Test
    void nonemptySourceSubsetIsRejectedAtomicallyWhileFullMaintenanceRemainsAllowed() {
        create("C16", line("A215-A", "105"), line("A215-B", "105"));
        counts.audit(bill("C16"), mutation("stock_count", "C16"));
        var sourceAlias = "PY-C16";
        var sourceMutation = mutation("stock_count_gain", sourceAlias);
        var originalLines = adjustmentRows("stock_count_gain", sourceAlias);
        assertThat(originalLines).hasSize(2);
        var originalHeader = jdbc.queryForObject("SELECT to_jsonb(header)::text FROM stock_count_gain header WHERE bill_no=?",
            String.class, bill(sourceAlias));
        var originalLineState = jdbc.queryForObject("""
            SELECT jsonb_agg(to_jsonb(line) ORDER BY line.line_no)::text
            FROM stock_count_gain_line line JOIN stock_count_gain header ON header.id=line.bill_id WHERE header.bill_no=?
            """, String.class, bill(sourceAlias));
        var originalRegistry = registry("C16");
        var originalFacts = facts();
        var first = new StockCountGainAppService.StockCountGainLineRequest(product, null, "A215-A",
            (Integer) originalLines.getFirst().get("sourceLineNo"), new BigDecimal("5"), new BigDecimal("2"), "第一行维护",
            (String) originalLines.getFirst().get("lineId"));
        var partial = new StockCountGainAppService.StockCountGainDraftRequest(bill(sourceAlias), null, "2026-10-05", "A215", "A215", "遗漏第二行",
            List.of(first), sourceMutation.documentId(), sourceMutation.version(), accountId);
        conflict(() -> gains.saveDraft(partial));
        assertThat(mutation("stock_count_gain", sourceAlias)).isEqualTo(sourceMutation);
        assertThat(jdbc.queryForObject("SELECT to_jsonb(header)::text FROM stock_count_gain header WHERE bill_no=?",
            String.class, bill(sourceAlias))).isEqualTo(originalHeader);
        assertThat(jdbc.queryForObject("""
            SELECT jsonb_agg(to_jsonb(line) ORDER BY line.line_no)::text
            FROM stock_count_gain_line line JOIN stock_count_gain header ON header.id=line.bill_id WHERE header.bill_no=?
            """, String.class, bill(sourceAlias))).isEqualTo(originalLineState);
        assertThat(facts()).isEqualTo(originalFacts);
        assertQuantity("A215-A", "100"); assertQuantity("A215-B", "100");
        var second = new StockCountGainAppService.StockCountGainLineRequest(product, null, "A215-B",
            (Integer) originalLines.get(1).get("sourceLineNo"), new BigDecimal("5"), new BigDecimal("3"), "第二行维护",
            (String) originalLines.get(1).get("lineId"));
        gains.saveDraft(new StockCountGainAppService.StockCountGainDraftRequest(bill(sourceAlias), null, "2026-10-05", "A215", "A215", "完整集合维护",
            List.of(first, second), sourceMutation.documentId(), sourceMutation.version(), accountId));
        assertThat(adjustmentRows("stock_count_gain", sourceAlias)).isEqualTo(originalLines);
        assertThat(Long.parseLong(mutation("stock_count_gain", sourceAlias).version())).isEqualTo(Long.parseLong(sourceMutation.version()) + 1);
        assertThat(jdbc.queryForObject("SELECT remark FROM stock_count_gain WHERE bill_no=?", String.class, bill(sourceAlias))).isEqualTo("完整集合维护");
        assertThat(jdbc.queryForObject("SELECT total_amount FROM stock_count_gain WHERE bill_no=?", BigDecimal.class, bill(sourceAlias)))
            .isEqualByComparingTo("25");
        assertThat(registry("C16")).isEqualTo(originalRegistry);
        assertThat(facts()).isEqualTo(originalFacts);
        assertQuantity("A215-A", "100"); assertQuantity("A215-B", "100");
    }

    private record SourceRace(boolean gain, boolean reverse, boolean sourceFirst) {}

    private String formalReceiptDraft(String warehouse, String quantity) {
        var created = otherStockIn.saveDraft(new OtherStockInAppService.OtherStockInDraftRequest(null, null, "2026-10-05", "A215", "A215",
            List.of(new OtherStockInAppService.OtherStockInLineRequest(product, null, warehouse, null,
                new BigDecimal(quantity), BigDecimal.ONE, "真实正式入库并发验收"))));
        return (String) created.get("billNo");
    }

    /** The first business action itself must retain the real account lock until the outer transaction commits. */
    private Object serializeAtAccountLock(Supplier<Object> first, Supplier<Object> second) throws Exception {
        var name = "a215-serialized-" + UUID.randomUUID();
        var future = new ArrayList<Future<Object>>();
        try (var executor = Executors.newSingleThreadExecutor()) {
            transaction.executeWithoutResult(tx -> {
                assertThat(first.get()).isInstanceOf(Map.class);
                var holderPid = jdbc.queryForObject("SELECT pg_backend_pid()", Integer.class);
                future.add(executor.submit(() -> threaded(() -> transaction.execute(inner -> {
                    jdbc.queryForObject("SELECT set_config('application_name',?,true)", String.class, name);
                    return second.get();
                }))));
                waitForAccountBlocker(name, holderPid);
            });
            return future.getFirst().get(15, TimeUnit.SECONDS);
        }
    }

    private void waitForAccountBlocker(String name, int holderPid) {
        var deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(8);
        while (System.nanoTime() < deadline) {
            var blockedByHolder = platform.queryForObject("""
                SELECT EXISTS (SELECT 1 FROM pg_stat_activity activity
                    WHERE activity.application_name=? AND activity.wait_event_type='Lock'
                      AND ?=ANY(pg_blocking_pids(activity.pid))
                      AND activity.query LIKE '%FROM public.sys_account_set%')
                """, Boolean.class, name, holderPid);
            if (Boolean.TRUE.equals(blockedByHolder)) return;
            try { Thread.sleep(20); } catch (InterruptedException error) { Thread.currentThread().interrupt(); throw new AssertionError(error); }
        }
        throw new AssertionError("Expected account query blocked by transaction " + holderPid + ": " + name);
    }

    private void assertFormalReceiptFact(String receipt, String quantity) {
        assertThat(status("other_stock_in", receipt)).isEqualTo("AUDITED");
        var rows = jdbc.queryForList("""
            SELECT txn.qty_delta,txn.trace_quality,txn.source_bill_type,txn.posting_action,
                   txn.source_bill_id=header.id AND txn.source_bill_line_id=line.id AS exact_identity
            FROM inv_stock_txn txn JOIN other_stock_in header ON header.bill_no=txn.source_bill_no
            JOIN other_stock_in_line line ON line.bill_id=header.id
            WHERE header.bill_no=? AND txn.account_set_id=?::uuid
            """, receipt, scope);
        assertThat(rows).hasSize(1);
        assertThat(rows.getFirst()).containsEntry("trace_quality", "EXACT").containsEntry("source_bill_type", "OTHER_STOCK_IN")
            .containsEntry("posting_action", "AUDIT").containsEntry("exact_identity", true);
        assertThat((BigDecimal) rows.getFirst().get("qty_delta")).isEqualByComparingTo(quantity);
        assertThat(platform.queryForObject("SELECT inventory_opening_locked FROM sys_account_set WHERE id=?::uuid", Boolean.class, accountId)).isTrue();
    }

    private void login(String code) {
        TenantContext.clear();
        RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(new MockHttpServletRequest()));
        sessions.login(identity.username(), IsolatedAdminFixture.PASSWORD, code);
        TenantContext.setTenant(sessions.currentAccountSet());
    }
    private Object threaded(Supplier<Object> work) {
        TenantContext.setTenant(account);
        var request = new MockHttpServletRequest(); request.setSession(session);
        RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(request));
        try { return work.get(); }
        catch (RuntimeException error) { return error; }
        finally { TenantContext.clear(); RequestContextHolder.resetRequestAttributes(); }
    }
    private void waitForDatabaseLock(String name) {
        var deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(8);
        while (System.nanoTime() < deadline) {
            var waiting = platform.queryForObject("SELECT count(*) FROM pg_stat_activity WHERE application_name=? AND wait_event_type='Lock'", Integer.class, name);
            if (waiting != null && waiting > 0) return;
            try { Thread.sleep(20); } catch (InterruptedException error) { Thread.currentThread().interrupt(); throw new AssertionError(error); }
        }
        throw new AssertionError("Expected database lock wait: " + name);
    }
    private static void await(CountDownLatch latch) {
        try { assertThat(latch.await(8, TimeUnit.SECONDS)).isTrue(); }
        catch (InterruptedException error) { Thread.currentThread().interrupt(); throw new AssertionError(error); }
    }
    private String warehouse(String code) {
        return jdbc.queryForObject("INSERT INTO md_warehouse(code,name,warehouse_type,enabled,audit_status) VALUES (?,?,'原料仓',TRUE,'AUDITED') RETURNING id::text", String.class, code, code);
    }
    private StockCountLineRequest line(String warehouse, String qty) {
        return new StockCountLineRequest(product, null, warehouse, null, new BigDecimal(qty), BigDecimal.ONE, null);
    }
    private void create(String alias, StockCountLineRequest... lines) {
        // A repeated alias deliberately submits the existing number as a new document, exercising the 409 collision.
        var result = counts.saveDraft(draft(billAliases.get(alias), null, List.of(lines)));
        billAliases.put(alias, (String) result.get("billNo"));
    }
    private String bill(String aliasOrBillNo) {
        if (aliasOrBillNo == null) return null;
        var existing = billAliases.get(aliasOrBillNo);
        if (existing != null) return existing;
        if (aliasOrBillNo.startsWith("PY-") || aliasOrBillNo.startsWith("PK-")) {
            var parent = billAliases.get(aliasOrBillNo.substring(3));
            if (parent != null) return aliasOrBillNo.substring(0, 3) + parent;
        }
        if (aliasOrBillNo.matches("(?:PY-|PK-)?C[0-9].*")) throw new IllegalArgumentException("Unknown test bill alias: " + aliasOrBillNo);
        return aliasOrBillNo;
    }
    private void save(String billNo, StockCountLineRequest... lines) { counts.saveDraft(draft(billNo, mutation("stock_count", billNo), List.of(lines))); }
    private StockCountDraftRequest draft(String billNo, MutationRequest mutation, List<StockCountLineRequest> lines) {
        return new StockCountDraftRequest(bill(billNo), null, "2026-10-05", "A215", "A215", "盘点", lines,
            mutation == null ? null : mutation.documentId(), mutation == null ? null : mutation.version(), accountId);
    }
    private MutationRequest mutation(String table, String billNo) {
        var row = jdbc.queryForMap("SELECT id::text AS id,version::text AS version FROM " + table + " WHERE bill_no=?", bill(billNo));
        return new MutationRequest((String) row.get("id"), (String) row.get("version"), accountId);
    }
    @SuppressWarnings("unchecked") private static Map<String, Object> castMap(Object value) { return (Map<String, Object>) value; }
    @SuppressWarnings("unchecked") private List<Map<String, Object>> countRows(String billNo) { return (List<Map<String, Object>>) counts.detail(bill(billNo)).get("lines"); }
    private List<Map<String, Object>> adjustmentRows(String table, String billNo) {
        return jdbc.queryForList("SELECT l.id::text AS \"lineId\",l.source_line_no AS \"sourceLineNo\" FROM " + table + "_line l JOIN " + table + " h ON h.id=l.bill_id WHERE h.bill_no=? ORDER BY l.line_no", bill(billNo));
    }
    private String registry(String billNo) { return jdbc.queryForObject("SELECT baseline_registry::text FROM stock_count WHERE bill_no=?", String.class, bill(billNo)); }
    private String status(String table, String billNo) { return jdbc.queryForObject("SELECT status FROM " + table + " WHERE bill_no=?", String.class, bill(billNo)); }
    private int facts() { return jdbc.queryForObject("SELECT count(*) FROM inv_stock_txn", Integer.class); }
    private void move(String warehouse, String qty) {
        posting.post(InventoryPostingCommand.testAdjustment("A215-P", warehouse, new BigDecimal(qty), "A215_MOVE", "A215_MOVE",
            UUID.randomUUID(), UUID.randomUUID(), "A215-MOVE-" + UUID.randomUUID(), LocalDate.of(2026, 10, 5)));
    }
    private void assertQuantity(String warehouse, String qty) {
        assertThat((BigDecimal) counts.bookQuantity(null, "A215-P", warehouse).get("bookQuantity")).isEqualByComparingTo(qty);
    }
    @SuppressWarnings("unchecked") private RecountRequest recount(Map<String, Object> preview, String... quantities) {
        var rows = (List<Map<String, Object>>) preview.get("lines");
        assertThat(rows).hasSize(quantities.length);
        var lines = new ArrayList<RecountLine>();
        for (var i = 0; i < rows.size(); i++) lines.add(new RecountLine((String) rows.get(i).get("lineId"), (Candidate) rows.get(i).get("candidate"), new BigDecimal(quantities[i])));
        return new RecountRequest((String) preview.get("documentId"), (String) preview.get("version"), accountId, lines);
    }
    private StockCountGainAppService.StockCountGainDraftRequest gainRequest(String billNo, String qty, String remark) {
        var mutation = mutation("stock_count_gain", billNo);
        var row = adjustmentRows("stock_count_gain", billNo).getFirst();
        return new StockCountGainAppService.StockCountGainDraftRequest(bill(billNo), null, "2026-10-05", "A215", "A215", remark,
            List.of(new StockCountGainAppService.StockCountGainLineRequest(product, null, "A215-A", (Integer) row.get("sourceLineNo"),
                new BigDecimal(qty), new BigDecimal("2"), remark, (String) row.get("lineId"))), mutation.documentId(), mutation.version(), accountId);
    }
    private static void conflict(Runnable work) {
        assertThatThrownBy(work::run).isInstanceOfSatisfying(ResponseStatusException.class, error -> assertThat(error.getStatusCode()).isEqualTo(HttpStatus.CONFLICT));
    }
    private static void badRequest(Runnable work) {
        assertThatThrownBy(work::run).isInstanceOfSatisfying(ResponseStatusException.class, error -> assertThat(error.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST));
    }
    private static void assertConflictResult(Object result) {
        assertThat(result).isInstanceOfSatisfying(ResponseStatusException.class, error -> assertThat(error.getStatusCode()).isEqualTo(HttpStatus.CONFLICT));
    }
}
