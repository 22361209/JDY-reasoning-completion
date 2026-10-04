package com.jdy.erp.system.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.when;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.function.Supplier;
import java.util.stream.Stream;

import com.jdy.erp.inventory.application.InventoryPostingCommand;
import com.jdy.erp.inventory.application.InventoryPostingCommand.PostingAction;
import com.jdy.erp.inventory.application.InventoryPostingService;
import com.jdy.erp.inventory.application.OpeningStockService;
import com.jdy.erp.inventory.application.OtherStockOutAppService;
import com.jdy.erp.system.security.CurrentSessionService;
import com.jdy.erp.system.tenant.TenantContext;
import com.jdy.erp.system.tenant.TenantDataScopeService;
import com.jdy.erp.system.tenant.TenantSchemaProvisioner;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;
import org.springframework.web.server.ResponseStatusException;

@SpringBootTest
class AccountSetInventoryActivationIntegrationTest {
    @Autowired private JdbcTemplate jdbc;
    @Autowired @Qualifier("platformJdbcTemplate") private JdbcTemplate platform;
    @Autowired private AccountSetInventoryActivationService activation;
    @Autowired private AccountSetInitializationService initialization;
    @Autowired private OpeningStockService opening;
    @Autowired private InventoryPostingService posting;
    @Autowired private OtherStockOutAppService otherOut;
    @Autowired private TenantSchemaProvisioner provisioner;
    @Autowired private TenantDataScopeService scopes;
    @Autowired private PlatformTransactionManager transactionManager;
    @MockitoBean private CurrentSessionService session;

    private final List<Map<String, Object>> accounts = new ArrayList<>();
    private Map<String, Object> account;
    private String userId;

    @BeforeEach
    void setUp() {
        TenantContext.clear();
        userId = platform.queryForObject("SELECT id::text FROM public.sys_user WHERE username = 'admin'", String.class);
        when(session.currentAccountSetId()).thenAnswer(invocation -> TenantContext.requireTenant().accountSetId());
        when(session.currentAccountSetCode()).thenAnswer(invocation -> TenantContext.requireTenant().accountSetCode());
        when(session.currentUserId()).thenReturn(userId);
        when(session.currentDisplayName()).thenReturn("A214 验收员");
        when(session.currentRoleCode()).thenReturn("ADMIN");
        when(session.isAuthenticated()).thenReturn(true);
        account = createAccount(true);
        bind(account);
        seedProduct();
    }

    @AfterEach
    void cleanUp() {
        TenantContext.clear();
        RequestContextHolder.resetRequestAttributes();
        for (var owned : accounts) {
            var schema = String.valueOf(owned.get("schemaName"));
            if (!"public".equals(schema)) {
                platform.execute("DROP SCHEMA IF EXISTS \"" + schema + "\" CASCADE");
            } else {
                platform.update("DELETE FROM public.inv_stock_txn WHERE account_set_id = ?::uuid", owned.get("id"));
                platform.update("DELETE FROM public.inv_stock_opening WHERE account_set_id = ?::uuid", owned.get("id"));
                platform.update("DELETE FROM public.inv_stock_balance WHERE account_set_id = ?::uuid", owned.get("id"));
                platform.update("DELETE FROM public.sys_operation_log WHERE account_set_id = ?::uuid", owned.get("id"));
            }
            platform.update("DELETE FROM public.sys_account_set WHERE id = ?::uuid", owned.get("id"));
        }
    }

    @Test
    void manualActivationIsIdempotentAndRejectsRemarkOnlyOpeningWithoutRestoringConsumedStock() {
        var open = activation.currentActivation();
        assertThat(open.state()).isEqualTo("OPEN");
        assertThat(open.lockedAt()).isNull();
        assertThat(open.lockReason()).isNull();
        assertThat(scopes.currentScopeId("inventory")).isNotEqualTo(account.get("id"));
        assertThat(initialization.initializeCurrentAccountSet(false).get("accountSet"))
            .isInstanceOfSatisfying(Map.class, row -> assertThat(row.get("initialized")).isEqualTo(true));
        saveOpening("100", "original");
        var locked = activateCurrent();
        assertThat(locked.state()).isEqualTo("LOCKED");
        assertThat(locked.lockReason()).isEqualTo("MANUAL");
        var afterActivation = snapshot();
        assertThat(activateCurrent()).isEqualTo(locked);
        assertThat(snapshot()).isEqualTo(afterActivation);
        posting.post(command("-20", PostingAction.AUDIT, false));
        var beforeRejectedSave = snapshot();
        assertConflict(() -> saveOpening("100", "remark only"), "期初已锁定");
        assertThat(snapshot()).isEqualTo(beforeRejectedSave);
        assertThat(balance()).isEqualByComparingTo("80");
        assertConflict(() -> initialization.initializeCurrentAccountSet(false), "期初已锁定");
        assertConflict(() -> initialization.initializeCurrentAccountSet(true), "期初已锁定");
        assertThat(snapshot()).isEqualTo(beforeRejectedSave);
    }

    @Test
    void draftAndTestDoNotActivateAndFailedFormalPostingRollsBackActivationAndLogs() {
        saveOpening("100", "original");
        var draft = otherOut.saveDraft(new OtherStockOutAppService.OtherStockOutDraftRequest(
            null, null, "2026-10-04", "A214", "admin", List.of(
                new OtherStockOutAppService.OtherStockOutLineRequest(null, "A214-P", "CK-001", null,
                    new BigDecimal("20"), BigDecimal.ONE, null))));
        assertThat(draft.get("billNo")).isNotNull();
        assertThat(activation.currentActivation().state()).isEqualTo("OPEN");
        posting.post(command("1", PostingAction.AUDIT, true));
        assertThat(activation.currentActivation().state()).isEqualTo("OPEN");
        var before = snapshot();
        assertConflict(() -> posting.post(command("-102", PostingAction.AUDIT, false)), "库存不足");
        assertThat(snapshot()).isEqualTo(before);
        otherOut.audit(String.valueOf(draft.get("billNo")));
        assertThat(activation.currentActivation().lockReason()).isEqualTo("FIRST_FORMAL_STOCK");
        otherOut.reverse(String.valueOf(draft.get("billNo")));
        assertThat(activation.currentActivation().state()).isEqualTo("LOCKED");
        assertConflict(() -> saveOpening("101", "after reversal"), "期初已锁定");
    }

    @Test
    void expectedAccountMismatchRejectsAllWritesBeforeChangingNewCurrentAccount() {
        saveOpening("100", "account A");
        var expectedA = String.valueOf(account.get("id"));
        var accountAState = snapshot();
        var nextAccount = createAccount(true);
        bind(nextAccount);
        seedProduct();
        saveOpening("200", "account B");
        var before = snapshot();
        assertConflict(() -> activation.activateCurrent(expectedA), "账套已切换");
        assertThatThrownBy(() -> activation.activateCurrent(null)).isInstanceOfSatisfying(ResponseStatusException.class,
            error -> assertThat(error.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST));
        for (boolean clear : new boolean[] {false, true}) {
            assertConflict(() -> initialization.initializeCurrentAccountSet(clear, expectedA), "账套已切换");
        }
        assertConflict(() -> opening.saveRows(List.of(new OpeningStockService.OpeningStockLineRequest(
            "A214-P", "CK-001", new BigDecimal("100"), BigDecimal.ONE, "stale A")), expectedA), "账套已切换");
        assertThat(snapshot()).isEqualTo(before);
        assertThat(balance()).isEqualByComparingTo("200");
        bind(account);
        assertThat(snapshot()).isEqualTo(accountAState);
    }

    @Test
    void reservationWithoutStockMovementActivatesAndReleaseDoesNotReopen() {
        saveOpening("100", "original");
        var reserve = command("20", PostingAction.RESERVE, false);
        posting.reserve(reserve);
        assertThat(activation.currentActivation().lockReason()).isEqualTo("FIRST_FORMAL_STOCK");
        assertThat(jdbc.queryForObject("SELECT qty_delta FROM inv_stock_txn WHERE posting_action = 'RESERVE'", BigDecimal.class))
            .isEqualByComparingTo("0");
        posting.releaseReservation(new InventoryPostingCommand(reserve.productCode(), reserve.warehouseCode(), reserve.quantity(),
            reserve.txnType(), reserve.sourceBillType(), reserve.sourceBillId(), reserve.sourceBillLineId(), reserve.sourceBillNo(),
            reserve.sourceBillDate(), PostingAction.RELEASE, reserve.traceQuality()));
        assertThat(activation.currentActivation().state()).isEqualTo("LOCKED");
        assertConflict(() -> initialization.initializeCurrentAccountSet(true), "期初已锁定");
    }

    static Stream<Arguments> historyCases() {
        return Stream.of(
            Arguments.of("LEGACY", "OLD", "OLD", "AUDIT", "0"),
            Arguments.of("HEADER_ONLY", "OLD", "OLD", "REVERSE", "-1"),
            Arguments.of("CONTROLLED", "RESERVE", "DELIVERY_NOTICE", "RESERVE", "0"),
            Arguments.of(null, "OLD", "OLD", null, "0"),
            Arguments.of("UNKNOWN", "OPENING_STOCK", "OTHER", "AUDIT", "0"),
            Arguments.of("CONTROLLED", "OTHER", "OPENING_STOCK", "AUDIT", "0")
        );
    }

    @ParameterizedTest
    @MethodSource("historyCases")
    void everyNonTestNonPureOpeningHistoryProtectsWithoutReadOrRejectionSideEffects(
        String quality, String type, String sourceType, String action, String qty
    ) {
        insertHistory(quality, type, sourceType, action, qty);
        var before = snapshot();
        var effective = activation.currentActivation();
        assertThat(effective.state()).isEqualTo("LOCKED");
        assertThat(effective.lockReason()).isEqualTo("EXISTING_FORMAL_STOCK");
        assertConflict(() -> saveOpening("100", "attempt"), "期初已锁定");
        for (boolean clear : new boolean[] {false, true}) {
            assertConflict(() -> initialization.initializeCurrentAccountSet(clear), "期初已锁定");
        }
        assertThat(snapshot()).isEqualTo(before);
        assertThat(activateCurrent().lockReason()).isEqualTo("EXISTING_FORMAL_STOCK");
    }

    @Test
    void explicitTestAndPureOpeningHistoryKeepOpeningEditableAndOtherTenantIndependent() {
        insertHistory("TEST", "OTHER", "OTHER", "AUDIT", "0");
        insertHistory("CONTROLLED", "OPENING_STOCK", "OPENING_STOCK", "AUDIT", "0");
        saveOpening("100", "still open");
        var other = createAccount(true);
        bind(other);
        seedProduct();
        saveOpening("200", "other");
        activateCurrent();
        bind(account);
        assertThat(activation.currentActivation().state()).isEqualTo("OPEN");
        saveOpening("101", "independent");
        bind(other);
        assertThat(balance()).isEqualByComparingTo("200");
        assertThat(activation.currentActivation().state()).isEqualTo("LOCKED");
    }

    @Test
    void publicAndMismatchedOrIncompleteSchemaResetAlwaysRejectBeforeMutations() {
        var publicAccount = createAccount(false);
        bind(publicAccount);
        var publicBefore = platform.queryForList("SELECT * FROM public.sys_account_set ORDER BY id");
        for (boolean clear : new boolean[] {false, true}) {
            assertConflict(() -> initialization.initializeCurrentAccountSet(clear), "public");
        }
        assertThat(platform.queryForList("SELECT * FROM public.sys_account_set ORDER BY id")).isEqualTo(publicBefore);
        var tampered = new HashMap<>(account);
        tampered.put("schemaName", "public");
        bind(tampered);
        assertConflict(() -> initialization.initializeCurrentAccountSet(true), "不一致");
        bind(account);
        var before = snapshot();
        jdbc.execute("ALTER TABLE md_customer RENAME TO a214_missing_customer");
        try {
            assertConflict(() -> initialization.initializeCurrentAccountSet(false), "尚未完整准备");
            assertConflict(() -> initialization.initializeCurrentAccountSet(true), "尚未完整准备");
            assertThat(snapshot()).isEqualTo(before);
        } finally {
            jdbc.execute("ALTER TABLE a214_missing_customer RENAME TO md_customer");
        }
    }

    @Test
    void openIndependentSchemaCanInitializeWithAndWithoutClearAndReadOwnUpdatedAccount() {
        saveOpening("100", "resettable");
        var preserved = jdbc.queryForList("SELECT * FROM inv_stock_opening");
        var result = initialization.initializeCurrentAccountSet(false);
        assertThat(((Map<?, ?>) result.get("accountSet")).get("initialized")).isEqualTo(true);
        assertThat(jdbc.queryForList("SELECT * FROM inv_stock_opening")).isEqualTo(preserved);
        initialization.initializeCurrentAccountSet(true);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM inv_stock_opening", Integer.class)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM inv_stock_txn", Integer.class)).isZero();
        assertThat(activation.currentActivation().state()).isEqualTo("OPEN");
        saveOpening("80", "new opening");
        assertThat(balance()).isEqualByComparingTo("80");
    }

    @Test
    void activationAndOpeningSerializeInBothCommitOrders() throws Exception {
        saveOpening("100", "original");
        runRace(() -> saveOpening("120", "first"), this::activateCurrent, false);
        assertThat(balance()).isEqualByComparingTo("120");
        assertThat(activation.currentActivation().state()).isEqualTo("LOCKED");
        var second = createAccount(true);
        bind(second);
        seedProduct();
        saveOpening("100", "original");
        runRace(this::activateCurrent, () -> saveOpening("120", "too late"), true);
        assertThat(balance()).isEqualByComparingTo("100");
    }

    @Test
    void firstFormalPostingAndOpeningSerializeAcrossProductsAndWarehouses() throws Exception {
        saveOpening("100", "original");
        runRace(() -> saveOpening("120", "first"), () -> posting.post(command("-20", PostingAction.AUDIT, false)), false);
        assertThat(balance()).isEqualByComparingTo("100");
        var second = createAccount(true);
        bind(second);
        seedProduct();
        saveOpening("100", "original");
        jdbc.update("""
            INSERT INTO md_product (code, name, unit, product_category_id, unit_id, enabled, audit_status, is_inventory)
            SELECT 'A214-Q', '第二物料', unit, product_category_id, unit_id, TRUE, 'AUDITED', TRUE
            FROM md_product WHERE code = 'A214-P'
            """);
        runRace(() -> posting.post(command("-20", PostingAction.AUDIT, false)), () -> opening.saveRows(List.of(
            new OpeningStockService.OpeningStockLineRequest("A214-Q", "CK-002", BigDecimal.TEN, null, "cross scope"))), true);
        assertThat(balance()).isEqualByComparingTo("80");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM inv_stock_opening", Integer.class)).isEqualTo(1);
    }

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void documentAuditWinningBeforeResetRejectsResetWithoutDeadlockOrSideEffects(boolean clear) throws Exception {
        saveOpening("100", "original");
        var billNo = createDraft();
        var before = snapshot();
        var documentLocked = new CountDownLatch(1);
        var continueAudit = new CountDownLatch(1);
        var executor = Executors.newSingleThreadExecutor();
        try {
            var audit = executor.submit(() -> inTenant(account, () -> new TransactionTemplate(transactionManager).execute(status -> {
                jdbc.queryForList("SELECT id FROM other_stock_out WHERE bill_no = ? FOR UPDATE", billNo);
                documentLocked.countDown();
                await(continueAudit);
                return otherOut.audit(billNo);
            })));
            assertThat(documentLocked.await(10, TimeUnit.SECONDS)).isTrue();
            assertConflict(() -> initialization.initializeCurrentAccountSet(clear), "其他业务操作");
            assertThat(snapshot()).isEqualTo(before);
            continueAudit.countDown();
            assertThat(audit.get(10, TimeUnit.SECONDS)).isNotNull();
            assertThat(balance()).isEqualByComparingTo("80");
            assertThat(activation.currentActivation().state()).isEqualTo("LOCKED");
        } finally {
            continueAudit.countDown();
            executor.shutdownNow();
        }
    }

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void resetWinningBeforeDocumentAuditCommitsAtomicallyThenAuditUsesRemainingData(boolean clear) throws Exception {
        saveOpening("100", "original");
        var billNo = createDraft();
        var initialized = new CountDownLatch(1);
        var commit = new CountDownLatch(1);
        var executor = Executors.newFixedThreadPool(2);
        try {
            var reset = executor.submit(() -> inTenant(account, () -> new TransactionTemplate(transactionManager).execute(status -> {
                var result = initialization.initializeCurrentAccountSet(clear);
                initialized.countDown();
                await(commit);
                return result;
            })));
            assertThat(initialized.await(10, TimeUnit.SECONDS)).isTrue();
            var audit = executor.submit(() -> inTenant(account, () -> {
                try { return otherOut.audit(billNo); }
                catch (ResponseStatusException exception) { return exception; }
            }));
            awaitWaiter("%other_stock_out%");
            assertThat(audit.isDone()).isFalse();
            commit.countDown();
            assertThat(reset.get(10, TimeUnit.SECONDS)).isNotNull();
            var result = audit.get(10, TimeUnit.SECONDS);
            if (clear) {
                assertThat(result).isInstanceOf(ResponseStatusException.class);
                assertThat(jdbc.queryForObject("SELECT count(*) FROM inv_stock_balance", Integer.class)).isZero();
                assertThat(activation.currentActivation().state()).isEqualTo("OPEN");
            } else {
                assertThat(result).isInstanceOf(Map.class);
                assertThat(balance()).isEqualByComparingTo("80");
                assertThat(activation.currentActivation().state()).isEqualTo("LOCKED");
            }
        } finally {
            commit.countDown();
            executor.shutdownNow();
        }
    }

    @Test
    void resetNowaitRejectsBothAccountLockAndDocumentLockWithoutPartialChanges() throws Exception {
        saveOpening("100", "original");
        for (boolean clear : new boolean[] {false, true}) {
            assertResetConflictWhileLocked(clear, false);
            assertResetConflictWhileLocked(clear, true);
        }
    }

    private void assertResetConflictWhileLocked(boolean clear, boolean documentFirst) throws Exception {
        var before = snapshot();
        var acquired = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        var target = new HashMap<>(account);
        var executor = Executors.newSingleThreadExecutor();
        try {
            var blocker = executor.submit(() -> inTenant(target, () -> new TransactionTemplate(transactionManager).execute(status -> {
                if (documentFirst) {
                    jdbc.execute("LOCK TABLE other_stock_out IN ROW EXCLUSIVE MODE");
                } else {
                    jdbc.queryForList("SELECT id FROM public.sys_account_set WHERE id = ?::uuid FOR UPDATE", target.get("id"));
                }
                acquired.countDown();
                await(release);
                return true;
            })));
            assertThat(acquired.await(10, TimeUnit.SECONDS)).isTrue();
            assertConflict(() -> initialization.initializeCurrentAccountSet(clear), "其他业务操作");
            assertThat(snapshot()).isEqualTo(before);
            release.countDown();
            assertThat(blocker.get(10, TimeUnit.SECONDS)).isEqualTo(true);
        } finally {
            release.countDown();
            executor.shutdownNow();
        }
    }

    private void runRace(Supplier<?> first, Supplier<?> second, boolean secondRejected) throws Exception {
        var target = new HashMap<String, Object>();
        var ctx = TenantContext.requireTenant();
        accounts.stream().filter(row -> row.get("id").equals(ctx.accountSetId())).findFirst().ifPresent(target::putAll);
        var firstFinished = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        var secondStarted = new CountDownLatch(1);
        var executor = Executors.newFixedThreadPool(2);
        try {
            var firstFuture = executor.submit(() -> inTenant(target, () -> new TransactionTemplate(transactionManager).execute(status -> {
                var result = first.get();
                firstFinished.countDown();
                await(release);
                return result;
            })));
            assertThat(firstFinished.await(10, TimeUnit.SECONDS)).isTrue();
            var secondFuture = executor.submit(() -> inTenant(target, () -> {
                secondStarted.countDown();
                try {
                    return second.get();
                } catch (ResponseStatusException exception) {
                    return exception;
                }
            }));
            assertThat(secondStarted.await(10, TimeUnit.SECONDS)).isTrue();
            awaitAccountWaiter();
            assertThat(secondFuture.isDone()).isFalse();
            release.countDown();
            assertThat(firstFuture.get(10, TimeUnit.SECONDS)).isNotNull();
            var result = secondFuture.get(10, TimeUnit.SECONDS);
            if (secondRejected) {
                assertThat(result).isInstanceOfSatisfying(ResponseStatusException.class,
                    exception -> assertThat(exception.getStatusCode()).isEqualTo(HttpStatus.CONFLICT));
            } else {
                assertThat(result).isNotInstanceOf(Throwable.class);
            }
        } finally {
            release.countDown();
            executor.shutdownNow();
        }
    }

    private void awaitAccountWaiter() throws InterruptedException {
        awaitWaiter("%FROM public.sys_account_set WHERE id = %FOR UPDATE%");
    }

    private void awaitWaiter(String queryPattern) throws InterruptedException {
        for (int attempt = 0; attempt < 200; attempt++) {
            if (Boolean.TRUE.equals(platform.queryForObject("""
                SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database()
                  AND wait_event_type = 'Lock' AND query LIKE ?)
                """, Boolean.class, queryPattern))) {
                return;
            }
            Thread.sleep(20);
        }
        throw new AssertionError("竞争请求未进入账套行锁等待");
    }

    private void await(CountDownLatch latch) {
        try {
            assertThat(latch.await(10, TimeUnit.SECONDS)).isTrue();
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException(exception);
        }
    }

    private <T> T inTenant(Map<String, Object> target, Supplier<T> work) {
        bind(target);
        try {
            return work.get();
        } finally {
            TenantContext.clear();
            RequestContextHolder.resetRequestAttributes();
        }
    }

    private Map<String, Object> createAccount(boolean independent) {
        var suffix = UUID.randomUUID().toString().replace("-", "").substring(0, 12);
        var schema = independent ? "a214_" + suffix : "public";
        var row = platform.queryForMap("""
            INSERT INTO public.sys_account_set (code, name, database_name, schema_name, redis_key_prefix, attachment_prefix)
            VALUES (?, 'A214 独立验收', current_database(), ?, ?, ?)
            RETURNING id::text AS id, code, name, database_name AS "databaseName", schema_name AS "schemaName",
                      redis_key_prefix AS "redisKeyPrefix", attachment_prefix AS "attachmentPrefix"
            """, "A214-" + suffix, schema, "A214-" + suffix, "account-sets/A214-" + suffix);
        accounts.add(row);
        if (independent) provisioner.provisionNewSchema(schema);
        return row;
    }

    private void bind(Map<String, Object> target) {
        TenantContext.setTenant(target);
        var request = new MockHttpServletRequest();
        request.getSession(true).setAttribute(CurrentSessionService.SESSION_USERNAME, "admin");
        RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(request));
    }

    private void seedProduct() {
        jdbc.update("""
            INSERT INTO md_product (code, name, unit, product_category_id, unit_id, enabled, audit_status, is_inventory)
            SELECT 'A214-P', 'A214 期初物料', u.code, c.id, u.id, TRUE, 'AUDITED', TRUE
            FROM md_product_category c CROSS JOIN md_unit u WHERE c.code = 'RAW' AND u.code = 'PCS'
            """);
    }

    private String createDraft() {
        return String.valueOf(otherOut.saveDraft(new OtherStockOutAppService.OtherStockOutDraftRequest(
            null, null, "2026-10-04", "A214", "admin", List.of(
                new OtherStockOutAppService.OtherStockOutLineRequest(null, "A214-P", "CK-001", null,
                    new BigDecimal("20"), BigDecimal.ONE, null)))).get("billNo"));
    }

    private AccountSetInventoryActivationService.Activation activateCurrent() {
        return activation.activateCurrent(TenantContext.requireTenant().accountSetId());
    }

    private Map<String, Object> saveOpening(String qty, String remark) {
        return opening.saveRows(List.of(new OpeningStockService.OpeningStockLineRequest(
            "A214-P", "CK-001", new BigDecimal(qty), BigDecimal.ONE, remark)));
    }

    private InventoryPostingCommand command(String qty, PostingAction action, boolean test) {
        return new InventoryPostingCommand("A214-P", "CK-001", new BigDecimal(qty), "A214_STOCK", "A214",
            UUID.randomUUID(), UUID.randomUUID(), "A214-" + UUID.randomUUID(), LocalDate.of(2026, 10, 4), action,
            test ? InventoryPostingCommand.TraceQuality.TEST : InventoryPostingCommand.TraceQuality.EXACT);
    }

    private void insertHistory(String quality, String type, String sourceType, String action, String qty) {
        jdbc.update("""
            INSERT INTO inv_stock_txn (account_set_id, product_id, warehouse_id, txn_type, source_bill_type,
                                       posting_action, trace_quality, qty_delta, amount, source_bill_id)
            SELECT ?::uuid, p.id, w.id, ?, ?, ?, ?, ?, 0, gen_random_uuid()
            FROM md_product p CROSS JOIN md_warehouse w WHERE p.code = 'A214-P' AND w.code = 'CK-001'
            """, scopes.currentScopeId("inventory"), type, sourceType, action, quality, new BigDecimal(qty));
    }

    private BigDecimal balance() {
        return jdbc.queryForObject("SELECT qty_on_hand FROM inv_stock_balance b JOIN md_product p ON p.id = b.product_id WHERE p.code = 'A214-P'", BigDecimal.class);
    }

    private Map<String, Object> snapshot() {
        return Map.of(
            "account", platform.queryForList("SELECT * FROM public.sys_account_set WHERE id = ?::uuid", TenantContext.requireTenant().accountSetId()),
            "balances", jdbc.queryForList("SELECT * FROM inv_stock_balance ORDER BY id"),
            "openings", jdbc.queryForList("SELECT * FROM inv_stock_opening ORDER BY id"),
            "facts", jdbc.queryForList("SELECT * FROM inv_stock_txn ORDER BY id"),
            "numbering", jdbc.queryForList("SELECT * FROM document_number_sequence ORDER BY document_type"),
            "logs", jdbc.queryForList("SELECT * FROM sys_operation_log ORDER BY id"),
            "warehouses", jdbc.queryForList("SELECT * FROM md_warehouse ORDER BY id")
        );
    }

    private void assertConflict(Runnable work, String message) {
        assertThatThrownBy(work::run).isInstanceOfSatisfying(ResponseStatusException.class, error -> {
            assertThat(error.getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
            assertThat(error.getReason()).contains(message);
        });
    }
}
