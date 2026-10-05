package com.jdy.erp.purchase.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static com.jdy.erp.testsupport.InventoryTraceAssertions.assertExactLifecycle;
import static com.jdy.erp.testsupport.InventoryTraceAssertions.fact;
import static com.jdy.erp.testsupport.InventoryTraceAssertions.reversal;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.reset;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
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
import com.jdy.erp.finance.application.FinancePostingService;
import com.jdy.erp.system.application.AccountSetManagementService;
import com.jdy.erp.system.application.list.ListQueryRequest;
import com.jdy.erp.system.application.list.ListQueryService;
import com.jdy.erp.system.application.list.StubListSeedRowsProvider;
import com.jdy.erp.shared.application.BillLifecycleService.VoidRequest;
import com.jdy.erp.system.security.CurrentSessionService;
import com.jdy.erp.system.tenant.TenantContext;
import com.jdy.erp.system.tenant.TenantDataSourceRegistry;
import com.jdy.erp.testsupport.IsolatedAdminFixture;
import com.jdy.erp.testsupport.InventoryTraceAssertions.ExpectedFact;
import com.jdy.erp.testsupport.InventoryTraceAssertions.SourceDocument;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;
import org.springframework.web.server.ResponseStatusException;

/** Real tenant-owned purchase documents; concurrency asserts actual PostgreSQL waits. */
@SpringBootTest
class A219PurchaseReplenishmentIntegrationTest {
    private static final String PRODUCT="A219-MAT", SUPPLIER="A219-SUP", WAREHOUSE="A219-WH", ORDER="A219-ORDER";
    private static final List<String> STATE_TABLES=List.of("purchase_order","purchase_order_line","purchase_in","purchase_in_line",
        "purchase_return","purchase_return_line","inv_stock_txn","inv_stock_balance","ap_payable","document_number_sequence");
    @Autowired JdbcTemplate jdbc;
    @Autowired @Qualifier("platformJdbcTemplate") JdbcTemplate platform;
    @Autowired @Qualifier("platformTransactionManager") PlatformTransactionManager platformTransactions;
    @Autowired PlatformTransactionManager transactionManager;
    @Autowired AccountSetManagementService accounts;
    @Autowired TenantDataSourceRegistry pools;
    @Autowired PurchaseInAppService receipts;
    @Autowired PurchaseReturnAppService returns;
    @Autowired PurchaseOrderAppService orders;
    @Autowired ListQueryService lists;
    @Autowired StubListSeedRowsProvider listRows;
    @MockitoBean CurrentSessionService session;
    @MockitoSpyBean FinancePostingService financePosting;
    private IsolatedAdminFixture.Identity identity;
    private Map<String,Object> tenant;
    private final List<OwnedTenant> ownedTenants=new ArrayList<>();

    @BeforeEach void setUp() {
        TenantContext.clear(); identity=IsolatedAdminFixture.create(platform,"a219-purchase"); requestActor();
        when(session.currentUsername()).thenReturn(identity.username()); when(session.currentDisplayName()).thenReturn("A219采购验收");
        when(session.currentRoleCode()).thenReturn("ADMIN"); when(session.currentUserId()).thenReturn(identity.id());
        when(session.currentAccountSetId()).thenAnswer(invocation -> TenantContext.requireTenant().accountSetId());
        when(session.currentAccountSetCode()).thenAnswer(invocation -> TenantContext.requireTenant().accountSetCode());
        tenant=newTenant(); TenantContext.setTenant(tenant); seed();
    }
    private void seed() {
        var warehouse=jdbc.queryForObject("INSERT INTO md_warehouse(code,name,warehouse_type,enabled,audit_status) VALUES (?,'A219仓','GENERAL',TRUE,'AUDITED') RETURNING id::text",String.class,WAREHOUSE);
        var supplier=jdbc.queryForObject("INSERT INTO md_supplier(code,name,enabled,audit_status) VALUES (?,'A219供应商',TRUE,'AUDITED') RETURNING id::text",String.class,SUPPLIER);
        var product=jdbc.queryForObject("""
            INSERT INTO md_product(code,name,spec,unit,product_category_id,unit_id,enabled,audit_status,is_purchase,is_sale,is_inventory,is_produce,is_subcontract)
            SELECT ?,?,'',u.code,c.id,u.id,TRUE,'AUDITED',TRUE,FALSE,TRUE,FALSE,FALSE
            FROM md_unit u CROSS JOIN md_product_category c WHERE u.code='PCS' AND c.code='RAW' RETURNING id::text
            """,String.class,PRODUCT,PRODUCT);
        var order=jdbc.queryForObject("INSERT INTO purchase_order(bill_no,supplier_id,bill_date,status,currency,total_amount) VALUES (?,?::uuid,?,'AUDITED','CNY',1000) RETURNING id::text",
            String.class,ORDER,supplier,LocalDate.now());
        jdbc.update("INSERT INTO purchase_order_line(order_id,line_no,product_id,warehouse_id,qty,unit_price,amount) VALUES (?::uuid,1,?::uuid,?::uuid,100,10,1000)",order,product,warehouse);
    }

    @Test void autoReturnRestoresOriginalOrderAndAllDirectReads() {
        var receipt=receive("100"); var returned=draftReturn(receipt,"10");
        quantities("100","0","0","100","0"); returns.audit(returned);
        quantities("100","10","10","90","10");
        assertThat(returns.replenishmentPreview(returned)).containsEntry("status","AUTO_APPLIED").containsEntry("canConfirm",false);
        assertThat(lines(orders.selectableLines(SUPPLIER))).hasSize(1);
        receive("10"); quantities("110","10","10","100","0");
        assertThat(lines(orders.selectableLines(SUPPLIER))).isEmpty();
    }
    @Test void replenishmentBlocksReturnReverseUntilSupplementReversed() {
        var receipt=receive("100"); var returned=returnAudited(receipt,"10"); var supplement=receive("10");
        rejected(() -> returns.reverse(returned)); quantities("110","10","10","100","0");
        receipts.reverse(supplement); returns.reverse(returned); quantities("100","0","0","100","0");
        returns.audit(returned); quantities("100","10","10","90","10");
    }
    @Test void duplicateSourceLinesAreGroupedAndRollbackOverReturn() {
        var receipt=receive("100"); var draft=bill(returns.saveDraft(new PurchaseReturnAppService.PurchaseReturnDraftRequest(null,SUPPLIER,today(),"采购",identity.username(),"",
            List.of(returnLine(receipt,"60"),returnLine(receipt,"60")))));
        rejected(() -> returns.audit(draft)); quantities("100","0","0","100","0");
    }
    @Test void legacyRequiresExplicitReviewAndDoesNotRepostStockOrFinance() {
        var receipt=receive("100"); var returned=legacyReturn(receipt,"10");
        quantities("100","10","0","100","0"); var preview=returns.replenishmentPreview(returned);
        assertThat(preview).containsEntry("status","LEGACY_PENDING").containsEntry("canConfirm",true);
        var facts=inventoryFinance(); var request=reviewRequest(preview);
        returns.reviewReplenishment(returned,request); quantities("100","10","10","90","10");
        assertThat(inventoryFinance()).isEqualTo(facts);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM sys_operation_log WHERE action_code='REVIEW_REPLENISHMENT'",Integer.class)).isEqualTo(1);
        var reviewed=snapshot(); returns.reviewReplenishment(returned,request); assertThat(snapshot()).isEqualTo(reviewed);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM sys_operation_log WHERE action_code='REVIEW_REPLENISHMENT'",Integer.class)).isEqualTo(1);
    }
    @Test void legacyReverseReauditCannotWashAwayReviewRequirement() {
        var receipt=receive("100"); var returned=legacyReturn(receipt,"10"); returns.reverse(returned);
        assertThat(jdbc.queryForObject("SELECT replenishment_basis->>'policy' FROM purchase_return WHERE bill_no=?",String.class,returned)).isEqualTo("LEGACY_PENDING");
        returns.saveDraft(new PurchaseReturnAppService.PurchaseReturnDraftRequest(returned,SUPPLIER,today(),"采购",identity.username(),"",
            List.of(returnLine(receipt,"10")))); returns.audit(returned);
        quantities("100","10","0","100","0"); assertThat(returns.replenishmentPreview(returned)).containsEntry("status","LEGACY_PENDING");
    }
    @Test void reviewedReverseAndChangedDraftRequireFreshReview() {
        var receipt=receive("100"); var returned=legacyReturn(receipt,"10"); returns.reviewReplenishment(returned,reviewRequest(returns.replenishmentPreview(returned)));
        returns.reverse(returned); returns.saveDraft(new PurchaseReturnAppService.PurchaseReturnDraftRequest(returned,SUPPLIER,today(),"采购",identity.username(),"",
            List.of(returnLine(receipt,"5")))); returns.audit(returned);
        quantities("100","5","0","100","0"); assertThat(returns.replenishmentPreview(returned)).containsEntry("status","LEGACY_PENDING");
    }
    @Test void staleReviewVersionOrQuantitySnapshotCannotCommit() {
        var receipt=receive("90"); var returned=legacyReturn(receipt,"10"); var request=reviewRequest(returns.replenishmentPreview(returned));
        receive("5"); rejected(() -> returns.reviewReplenishment(returned,request));
        quantities("95","10","0","95","5");
    }
    @ParameterizedTest @ValueSource(strings={"null","[]","{}","{\"schemaVersion\":2}","{\"schemaVersion\":1,\"policy\":\"AUTO\",\"lines\":\"bad\"}"})
    void malformedBasisNeverGrantsCreditOrThrowsQueryCast(String corrupt) {
        var receipt=receive("100"); var returned=returnAudited(receipt,"10");
        jdbc.update("UPDATE purchase_return SET replenishment_basis=?::jsonb WHERE bill_no=?",corrupt,returned);
        var q=query(); assertDecimal(q,"credited_return_qty","0"); assertDecimal(q,"effective_received_qty","100");
        assertThat(q.get("invalid_basis")).isEqualTo(true); assertThat(returns.replenishmentPreview(returned)).containsEntry("status","INVALID");
        rejected(() -> returns.reverse(returned));
    }
    @Test void duplicateOrChangedBasisLinesInvalidateWholeDocument() {
        var receipt=receive("100"); var returned=returnAudited(receipt,"10");
        jdbc.update("UPDATE purchase_return SET replenishment_basis=jsonb_set(replenishment_basis,'{lines}',(replenishment_basis->'lines')||(replenishment_basis->'lines')) WHERE bill_no=?",returned);
        assertThat(jdbc.queryForObject("SELECT replenishment_basis IS NOT NULL AND jsonb_array_length(replenishment_basis->'lines')=2 FROM purchase_return WHERE bill_no=?",Boolean.class,returned)).isTrue();
        var q=query(); assertDecimal(q,"credited_return_qty","0"); assertThat(q.get("invalid_basis")).isEqualTo(true);
        rejectWithoutAnyTenantWrite(() -> returns.reverse(returned));
    }
    @Test void realNoOrderReceiptReturnsNormallyWithoutOrderCredit() {
        var receipt=bill(receipts.saveDraft(receiptRequest(null,"20"))); receipts.audit(receipt); var returned=returnAudited(receipt,"5");
        assertThat(returns.replenishmentPreview(returned)).containsEntry("status","NOT_APPLICABLE"); quantities("0","0","0","0","100");
    }
    @Test void missingOrderSourceNeverBecomesNoOrder() {
        var receipt=receive("100"); var returned=draftReturn(receipt,"10");
        jdbc.update("UPDATE purchase_in_line SET source_order_no='MISSING' WHERE bill_id=(SELECT id FROM purchase_in WHERE bill_no=?)",receipt);
        rejected(() -> returns.audit(returned)); assertThat(returns.replenishmentPreview(returned)).containsEntry("status","INVALID");
    }
    @Test void redDraftAndReturnDraftAreMutuallyExclusive() {
        var receipt=receive("100"); draftReturn(receipt,"10");
        rejected(() -> receipts.redReverse(receipt,new PurchaseInAppService.RedReverseRequest(null,today(),identity.username())));
    }
    @Test void redSourceIsAbsentFromReturnCandidatesAndCannotSaveReturn() {
        var receipt=receive("100"); receipts.redReverse(receipt,new PurchaseInAppService.RedReverseRequest(null,today(),identity.username()));
        assertThat(lines(returns.selectableLines(SUPPLIER))).isEmpty(); rejected(() -> draftReturn(receipt,"10"));
    }
    @Test void reverseRedCannotOverfillOrderAfterReplacement() {
        var receipt=receive("100"); var red=bill(receipts.redReverse(receipt,new PurchaseInAppService.RedReverseRequest(null,today(),identity.username())));
        receipts.audit(red); quantities("0","0","0","0","100"); receive("100"); rejected(() -> receipts.reverse(red));
        quantities("100","0","0","100","0");
    }
    @Test void purchaseRedAuditReverseAndReauditConserveFactsAndRejectDuplicates() {
        var receipt=receive("100"); var originalFacts=receiptFacts(receipt); var beforeDraft=inventoryFinance();
        var red=bill(receipts.redReverse(receipt,new PurchaseInAppService.RedReverseRequest(null,today(),identity.username())));
        assertThat(inventoryFinance()).isEqualTo(beforeDraft); assertStockAndOrder("100","ALL_IN");
        assertThat(operationLogs().stream().filter(row -> red.equals(row.get("target_no"))).map(row -> row.get("action_code")).toList())
            .containsExactly("CREATE_RED_DRAFT");
        rejectWithoutAnyTenantWrite(() -> receipts.redReverse(receipt,new PurchaseInAppService.RedReverseRequest(null,today(),identity.username())));

        var before=allTenantSnapshot(); var logs=operationLogs(); var transactions=tableRows("inv_stock_txn");
        receipts.audit(red);
        assertRedPostingChangedOnlyExpectedTables(before); assertRedFacts(receipt,red,1);
        assertThat(tableRows("inv_stock_txn")).containsAll(transactions);
        assertLogAppend(logs,new ExpectedLog("AUDIT",red,"DRAFT","AUDITED"),
            new ExpectedLog("CREATE_AP",payableBill(red,false),null,"OPEN"),new ExpectedLog("RED_REVERSE",red,"DRAFT","AUDITED"));
        assertThat(receiptFacts(receipt)).isEqualTo(originalFacts);
        rejectWithoutAnyTenantWrite(() -> receipts.audit(red));

        before=allTenantSnapshot(); logs=operationLogs(); transactions=tableRows("inv_stock_txn");
        receipts.reverse(red);
        assertRedPostingChangedOnlyExpectedTables(before); assertRedFacts(receipt,red,2);
        assertThat(tableRows("inv_stock_txn")).containsAll(transactions);
        assertLogAppend(logs,new ExpectedLog("REVERSE",red,"AUDITED","DRAFT"),
            new ExpectedLog("CREATE_AP",payableBill(red,true),null,"OPEN"));
        assertThat(receiptFacts(receipt)).isEqualTo(originalFacts);
        rejectWithoutAnyTenantWrite(() -> receipts.reverse(red));

        before=allTenantSnapshot(); logs=operationLogs(); transactions=tableRows("inv_stock_txn");
        receipts.audit(red);
        assertRedPostingChangedOnlyExpectedTables(before); assertRedFacts(receipt,red,3);
        assertThat(tableRows("inv_stock_txn")).containsAll(transactions);
        assertLogAppend(logs,new ExpectedLog("AUDIT",red,"DRAFT","AUDITED"),
            new ExpectedLog("CREATE_AP",payableBill(red,false),null,"OPEN"),new ExpectedLog("RED_REVERSE",red,"DRAFT","AUDITED"));
        assertThat(receiptFacts(receipt)).isEqualTo(originalFacts);
        rejectWithoutAnyTenantWrite(() -> receipts.audit(red));
    }
    @Test void purchaseRedAuditAndReverseRollBackEveryTableAfterRealFinanceWrites() {
        var receipt=receive("100");
        var red=bill(receipts.redReverse(receipt,new PurchaseInAppService.RedReverseRequest(null,today(),identity.username())));
        for (var reverse:List.of(false,true)) {
            if (reverse) receipts.audit(red);
            var before=allTenantSnapshot(); var logs=operationLogs(); var observedRealWrite=new AtomicInteger();
            var txnType=reverse?"PURCHASE_IN_RED_REVERSE":"PURCHASE_IN_RED";
            try {
                doAnswer(invocation -> {
                    invocation.callRealMethod();
                    // These reads share the service transaction and prove the failure is after actual writes.
                    assertRedFacts(receipt,red,reverse?2:1);
                    assertLogAppend(logs,new ExpectedLog(reverse?"REVERSE":"AUDIT",red,reverse?"AUDITED":"DRAFT",reverse?"DRAFT":"AUDITED"),
                        new ExpectedLog("CREATE_AP",payableBill(red,reverse),null,"OPEN"));
                    observedRealWrite.incrementAndGet();
                    throw new IllegalStateException("A219 forced post-finance failure "+txnType);
                }).when(financePosting).post(argThat(context -> context!=null && txnType.equals(context.txnType()) && red.equals(context.sourceBillNo())));
                assertThatThrownBy(() -> { if (reverse) receipts.reverse(red); else receipts.audit(red); })
                    .isInstanceOf(IllegalStateException.class).hasMessage("A219 forced post-finance failure "+txnType);
                verify(financePosting).post(argThat(context -> context!=null && txnType.equals(context.txnType()) && red.equals(context.sourceBillNo())));
                assertThat(observedRealWrite.get()).isEqualTo(1);
                assertThat(allTenantSnapshot()).as("All tenant rows, logs and platform account after %s rollback",txnType).isEqualTo(before);
            } finally {
                reset(financePosting);
            }
        }
    }
    @Test void closedOrderDisplaysNoActionableRemainingButKeepsFacts() {
        var receipt=receive("100"); returnAudited(receipt,"10");
        jdbc.update("UPDATE purchase_order SET close_status='CLOSED' WHERE bill_no=?",ORDER);
        assertDecimal(query(),"net_received_qty","90"); assertDecimal(query(),"remaining_qty","0");
    }
    @Test void orderCannotReverseWhileAnyAuditedReceiptExistsEvenNetZero() {
        var receipt=receive("100"); returnAudited(receipt,"100"); rejected(() -> orders.reverse(ORDER));
    }
    @Test @Timeout(60) void competingSupplementsWaitThenOnlyOneUsesQuota() throws Exception {
        var receipt=receive("100"); returnAudited(receipt,"10"); var a=draftReceipt("10"); var b=draftReceipt("10");
        assertWaitThenReject(() -> receipts.audit(a),() -> receipts.audit(b)); quantities("110","10","10","100","0");
    }
    @Test @Timeout(60) void concurrentReturnsWaitThenCannotExceedSource() throws Exception {
        var receipt=receive("100"); var a=draftReturn(receipt,"60"); var b=draftReturn(receipt,"60");
        assertWaitThenReject(() -> returns.audit(a),() -> returns.audit(b)); quantities("100","60","60","40","60");
    }
    @Test @Timeout(60) void returnReverseWaitsForSupplementAndRejectsOverfill() throws Exception {
        var receipt=receive("100"); var returned=returnAudited(receipt,"10"); var supplement=draftReceipt("10");
        assertWaitThenReject(() -> receipts.audit(supplement),() -> returns.reverse(returned)); quantities("110","10","10","100","0");
    }
    @Test void sameNumbersInAnotherTenantDoNotShareCredit() {
        var receipt=receive("100"); returnAudited(receipt,"10"); var first=tenant;
        tenant=newTenant(); TenantContext.setTenant(tenant); seed(); receive("100"); quantities("100","0","0","100","0");
        tenant=first; TenantContext.setTenant(first); quantities("100","10","10","90","10");
    }

    @ParameterizedTest @ValueSource(strings={"returnLineId","qty"})
    void wrongUuidOrQuantityCannotReuseStoredCredit(String field) {
        var receipt=receive("100"); var returned=returnAudited(receipt,"10");
        if (field.equals("qty")) jdbc.update("UPDATE purchase_return SET replenishment_basis=jsonb_set(replenishment_basis,'{lines,0,qty}','9'::jsonb) WHERE bill_no=?",returned);
        else jdbc.update("UPDATE purchase_return SET replenishment_basis=jsonb_set(replenishment_basis,'{lines,0,returnLineId}',to_jsonb(?::text)) WHERE bill_no=?",UUID.randomUUID().toString(),returned);
        assertDecimal(query(),"credited_return_qty","0"); assertThat(returns.replenishmentPreview(returned)).containsEntry("status","INVALID");
        rejected(() -> returns.reverse(returned));
    }
    @Test void oneReceiptAndReturnCanRestoreTwoDistinctOriginalOrders() {
        secondOrder(); var receipt=multiReceipt(); var returned=multiReturn(receipt,"10",false); returns.audit(returned);
        quantities("100","10","10","90","10");
        assertThat(jdbc.queryForObject("SELECT q.remaining_qty FROM ("+PurchaseReceiptQuantityQuery.sql()+") q JOIN purchase_order p ON p.id=q.order_id WHERE p.bill_no='A219-ORDER-2'",BigDecimal.class)).isEqualByComparingTo("10");
    }
    @Test @Timeout(60) void oppositeMultiOrderLineSequenceUsesSameLockOrder() throws Exception {
        secondOrder(); var receipt=multiReceipt(); var first=multiReturn(receipt,"60",false); var second=multiReturn(receipt,"60",true);
        assertWaitThenReject(() -> returns.audit(first),() -> returns.audit(second)); quantities("100","60","60","40","60");
    }
    private void secondOrder() {
        var id=jdbc.queryForObject("INSERT INTO purchase_order(bill_no,supplier_id,bill_date,status,currency,total_amount) SELECT 'A219-ORDER-2',supplier_id,bill_date,status,currency,total_amount FROM purchase_order WHERE bill_no=? RETURNING id::text",String.class,ORDER);
        jdbc.update("INSERT INTO purchase_order_line(order_id,line_no,product_id,warehouse_id,qty,unit_price,amount) SELECT ?::uuid,1,product_id,warehouse_id,qty,unit_price,amount FROM purchase_order_line WHERE order_id=(SELECT id FROM purchase_order WHERE bill_no=?)",id,ORDER);
    }
    private String multiReceipt() {
        var lines=List.of(new PurchaseInAppService.PurchaseInLineRequest(null,PRODUCT,WAREHOUSE,ORDER,1,bd("100"),bd("10"),BigDecimal.ZERO,""),
            new PurchaseInAppService.PurchaseInLineRequest(null,PRODUCT,WAREHOUSE,"A219-ORDER-2",1,bd("100"),bd("10"),BigDecimal.ZERO,""));
        var no=bill(receipts.saveDraft(new PurchaseInAppService.PurchaseInDraftRequest(null,null,SUPPLIER,today(),"采购",identity.username(),"CNY","",lines)));
        receipts.audit(no); return no;
    }
    private String multiReturn(String receipt,String qty,boolean opposite) {
        var first=returnLine(receipt,qty);
        var second=new PurchaseReturnAppService.PurchaseReturnLineRequest(null,PRODUCT,WAREHOUSE,receipt,2,bd(qty),bd("10"),BigDecimal.ZERO,"");
        return bill(returns.saveDraft(new PurchaseReturnAppService.PurchaseReturnDraftRequest(null,SUPPLIER,today(),"采购",identity.username(),"",opposite?List.of(second,first):List.of(first,second))));
    }

    @Test void basisPreservesFullNumericEighteenFourQuantity() {
        jdbc.update("UPDATE purchase_order_line SET qty=99999999999999.9999 WHERE order_id=(SELECT id FROM purchase_order WHERE bill_no=?)",ORDER);
        var receipt=receive("99999999999999.9999"); var returned=returnAudited(receipt,"99999999999990.0001");
        assertThat(returns.replenishmentPreview(returned)).containsEntry("status","AUTO_APPLIED");
        assertDecimal(query(),"credited_return_qty","99999999999990.0001");
        assertDecimal(query(),"effective_received_qty","9.9998");
    }

    @Test void receiptDraftProtectsSourceOrderUntilVoided() {
        var draft=draftReceipt("10"); rejected(() -> orders.reverse(ORDER));
        receipts.voidBill(draft,new VoidRequest("取消本次入库草稿",identity.username(),"fixture"));
        orders.reverse(ORDER);
        assertThat(jdbc.queryForObject("SELECT status FROM purchase_order WHERE bill_no=?",String.class,ORDER)).isEqualTo("DRAFT");
    }
    @Test void removingDraftSourceAllowsOriginalOrderReverse() {
        var draft=draftReceipt("10"); rejected(() -> orders.reverse(ORDER));
        var independent=receiptRequest(null,"10");
        receipts.saveDraft(new PurchaseInAppService.PurchaseInDraftRequest(draft,null,SUPPLIER,today(),"采购",identity.username(),"CNY","",independent.lines()));
        orders.reverse(ORDER);
        assertThat(jdbc.queryForObject("SELECT status FROM purchase_order WHERE bill_no=?",String.class,ORDER)).isEqualTo("DRAFT");
    }
    @Test @Timeout(60) void receiptDraftSaveLocksOrderAgainstReverse() throws Exception {
        assertWaitThenReject(() -> draftReceipt("10"),() -> orders.reverse(ORDER));
        assertThat(jdbc.queryForObject("SELECT status FROM purchase_order WHERE bill_no=?",String.class,ORDER)).isEqualTo("AUDITED");
    }
    @Test @Timeout(60) void orderReversePreventsConcurrentDraftCreation() throws Exception {
        assertWaitThenReject(() -> orders.reverse(ORDER),() -> draftReceipt("10"));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM purchase_in",Integer.class)).isZero();
    }
    @ParameterizedTest @ValueSource(strings={"order-close","order-freeze","line-close","line-freeze","order-qty","order-version","receipt-version","receipt-qty","receipt-status","line-price"})
    void everySourceEligibilityAndDisplayedFactInvalidatesReviewSnapshot(String mutation) {
        var receipt=receive("100"); var returned=legacyReturn(receipt,"10"); var request=reviewRequest(returns.replenishmentPreview(returned));
        switch(mutation) {
            case "order-close" -> jdbc.update("UPDATE purchase_order SET close_status='CLOSED' WHERE bill_no=?",ORDER);
            case "order-freeze" -> jdbc.update("UPDATE purchase_order SET frozen_status='FROZEN' WHERE bill_no=?",ORDER);
            case "line-close" -> jdbc.update("UPDATE purchase_order_line SET line_close_status='CLOSED' WHERE order_id=(SELECT id FROM purchase_order WHERE bill_no=?)",ORDER);
            case "line-freeze" -> jdbc.update("UPDATE purchase_order_line SET line_frozen_status='FROZEN' WHERE order_id=(SELECT id FROM purchase_order WHERE bill_no=?)",ORDER);
            case "order-qty" -> jdbc.update("UPDATE purchase_order_line SET qty=110 WHERE order_id=(SELECT id FROM purchase_order WHERE bill_no=?)",ORDER);
            case "order-version" -> jdbc.update("UPDATE purchase_order SET version=version+1 WHERE bill_no=?",ORDER);
            case "receipt-version" -> jdbc.update("UPDATE purchase_in SET version=version+1 WHERE bill_no=?",receipt);
            case "receipt-qty" -> jdbc.update("UPDATE purchase_in_line SET qty=110 WHERE bill_id=(SELECT id FROM purchase_in WHERE bill_no=?)",receipt);
            case "receipt-status" -> jdbc.update("UPDATE purchase_in SET status='DRAFT' WHERE bill_no=?",receipt);
            case "line-price" -> jdbc.update("UPDATE purchase_order_line SET unit_price=11 WHERE order_id=(SELECT id FROM purchase_order WHERE bill_no=?)",ORDER);
            default -> throw new AssertionError(mutation);
        }
        var before=reviewSnapshot();
        assertThatThrownBy(() -> returns.reviewReplenishment(returned,request)).isInstanceOfSatisfying(ResponseStatusException.class,e -> assertThat(e.getStatusCode().value()).isEqualTo(409));
        assertThat(reviewSnapshot()).isEqualTo(before);
        if (mutation.endsWith("close") || mutation.endsWith("freeze") || mutation.equals("receipt-status") || mutation.equals("receipt-qty")) {
            assertThat(returns.replenishmentPreview(returned)).containsEntry("canConfirm",false).containsEntry("snapshotToken","");
        }
    }
    @Test void actualListAdaptersAgreeForNewReturnHistoricalPendingAndReviewed() {
        var receipt=receive("100"); var returned=returnAudited(receipt,"10");
        assertPurchaseLists("90","10","0");
        jdbc.update("UPDATE purchase_return SET replenishment_basis=NULL WHERE bill_no=?",returned);
        jdbc.update("UPDATE purchase_order_line SET received_qty=100 WHERE order_id=(SELECT id FROM purchase_order WHERE bill_no=?)",ORDER);
        assertPurchaseLists("100","0","10");
        returns.reviewReplenishment(returned,reviewRequest(returns.replenishmentPreview(returned)));
        assertPurchaseLists("90","10","0");
    }
    @Test void actualReturnSourceAdapterExcludesRedDraftAndAuditedRed() {
        var receipt=receive("100");
        assertThat(list("purchase-in-source-selector","header",receipt)).hasSize(1);
        var red=bill(receipts.redReverse(receipt,new PurchaseInAppService.RedReverseRequest(null,today(),identity.username())));
        assertThat(list("purchase-in-source-selector","header",receipt)).isEmpty();
        receipts.audit(red);
        assertThat(list("purchase-in-source-selector","header",receipt)).isEmpty();
        assertThat(list("purchase-in-source-selector","header",red)).isEmpty();
    }
    private void assertPurchaseLists(String effective,String remaining,String pending) {
        for (var view:List.of("header","detail")) {
            var result=list("purchase-order-form-list",view,ORDER); assertThat(result).hasSize(1);
            var row=result.getFirst(); decimalValue(row,"receivedQty",effective); decimalValue(row,"remainingQty",remaining);
            decimalValue(row,"grossReceivedQty","100"); decimalValue(row,"returnedQty","10"); decimalValue(row,"netReceivedQty","90"); decimalValue(row,"pendingReviewQty",pending);
        }
        var candidates=list("purchase-order-source-selector","header",ORDER);
        if (bd(remaining).signum()==0) assertThat(candidates).isEmpty();
        else { assertThat(candidates).hasSize(1); decimalValue(candidates.getFirst(),"receivedQty",effective); decimalValue(candidates.getFirst(),"remainingQty",remaining); decimalValue(candidates.getFirst(),"pendingReviewQty",pending); }
        var summary=list("purchase-summary-report","header",SUPPLIER); assertThat(summary).hasSize(1);
        var row=summary.getFirst(); decimalValue(row,"inQty","100"); decimalValue(row,"returnQty","10"); decimalValue(row,"remainingQty",remaining); decimalValue(row,"pendingReviewQty",pending);
    }
    private List<Map<String,?>> list(String key,String view,String keyword) {
        return lists.query(new ListQueryRequest(key,keyword,"",1,200,view,"","asc","","","","","","","","","",false),listRows).rows();
    }
    private void decimalValue(Map<String,?> row,String key,String expected) {
        assertThat(row).containsKey(key); assertThat(new BigDecimal(String.valueOf(row.get(key)))).isEqualByComparingTo(expected);
    }
    private Map<String,String> reviewSnapshot() {
        var tables=new ArrayList<>(STATE_TABLES); tables.add("sys_operation_log"); return snapshot(tables);
    }

    @Test void identicalSourceSnapshotCannotReuseTokenUnderDifferentAccountIdentity() {
        var receipt=receive("100"); var returned=legacyReturn(receipt,"10");
        var request=reviewRequest(returns.replenishmentPreview(returned)); var before=reviewSnapshot();
        // Only the trusted current account identity changes: all business UUIDs and rows are identical.
        when(session.currentAccountSetId()).thenReturn(UUID.randomUUID().toString());
        try {
            assertThat(returns.replenishmentPreview(returned).get("snapshotToken")).isNotEqualTo(request.snapshotToken());
            assertThatThrownBy(() -> returns.reviewReplenishment(returned,request)).isInstanceOfSatisfying(ResponseStatusException.class,e -> assertThat(e.getStatusCode().value()).isEqualTo(409));
            assertThat(reviewSnapshot()).isEqualTo(before);
        } finally {
            when(session.currentAccountSetId()).thenAnswer(invocation -> TenantContext.requireTenant().accountSetId());
        }
    }

    private void assertRedFacts(String receipt,String red,int stage) {
        var audited=stage!=2; var qty=audited?"0":"100";
        assertThat(jdbc.queryForObject("SELECT status FROM purchase_in WHERE bill_no=?",String.class,red)).isEqualTo(audited?"AUDITED":"DRAFT");
        assertStockAndOrder(qty,audited?"NOT_IN":"ALL_IN");
        quantities(qty,"0","0",qty,audited?"100":"0");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM inv_stock_txn",Integer.class)).isEqualTo(stage+1);
        assertExactLifecycle(jdbc,new SourceDocument("purchase_in","purchase_in_line","bill_id","bill_date",receipt),
            "PURCHASE_IN",PRODUCT,WAREHOUSE,fact("PURCHASE_IN","AUDIT","100","100"));
        var redFacts=new ArrayList<ExpectedFact>();
        redFacts.add(fact("PURCHASE_IN_RED","RED_AUDIT","-100","0"));
        if (stage>=2) redFacts.add(reversal("PURCHASE_IN_RED_REVERSE","RED_REVERSE","100","100",0));
        if (stage==3) redFacts.add(fact("PURCHASE_IN_RED","RED_AUDIT","-100","0"));
        assertExactLifecycle(jdbc,new SourceDocument("purchase_in","purchase_in_line","bill_id","bill_date",red),
            "PURCHASE_IN",PRODUCT,WAREHOUSE,redFacts.toArray(ExpectedFact[]::new));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM ap_payable",Integer.class)).isEqualTo(stage==1?2:3);
        assertPayable("YF-"+receipt,receipt,"1000","OPEN");
        assertPayable(payableBill(red,false),red,"-1000","OPEN");
        if (stage>=2) assertPayable(payableBill(red,true),red,"1000",stage==2?"OPEN":"REVERSED");
        assertThat(jdbc.queryForObject("SELECT sum(amount) FROM ap_payable WHERE status<>'REVERSED'",BigDecimal.class))
            .isEqualByComparingTo(audited?"0":"1000");
    }
    private void assertStockAndOrder(String qty,String inStatus) {
        var balances=jdbc.queryForList("SELECT * FROM inv_stock_balance"); assertThat(balances).hasSize(1);
        var balance=balances.getFirst(); assertDecimal(balance,"qty_on_hand",qty); assertDecimal(balance,"qty_available",qty); assertDecimal(balance,"qty_reserved","0");
        var context=TenantContext.requireTenant(); assertThat(context.isTenant()).isTrue();
        assertThat(context.accountSetId()).isEqualTo(String.valueOf(tenant.get("id")));
        assertThat(context.databaseName()).isNotBlank().isEqualTo(tenant.get("databaseName"));
        assertThat(context.schemaName()).isEqualTo(tenant.get("schemaName")).matches("tenant_a219pur[a-f0-9]{12}");
        var location=jdbc.queryForMap("SELECT current_database() AS database_name,current_schema() AS schema_name");
        assertThat(location).containsEntry("database_name",context.databaseName()).containsEntry("schema_name",context.schemaName());
        var inventoryScope=UUID.nameUUIDFromBytes(("inventory:"+location.get("database_name")+":"+location.get("schema_name")).getBytes(StandardCharsets.UTF_8));
        assertThat(String.valueOf(balance.get("account_set_id"))).isEqualTo(inventoryScope.toString());
        assertThat(jdbc.queryForObject("SELECT received_qty FROM purchase_order_line",BigDecimal.class)).isEqualByComparingTo(qty);
        assertThat(jdbc.queryForMap("SELECT status,in_status FROM purchase_order WHERE bill_no=?",ORDER))
            .containsEntry("status","AUDITED").containsEntry("in_status",inStatus);
    }
    private String payableBill(String red,boolean reversal) {
        return jdbc.queryForObject("SELECT bill_no FROM ap_payable WHERE source_bill_no=? AND amount "+(reversal?">":"<")+" 0",String.class,red);
    }
    private void assertPayable(String payable,String source,String amount,String status) {
        var row=jdbc.queryForMap("SELECT * FROM ap_payable WHERE bill_no=?",payable);
        assertThat(row).containsEntry("source_bill_no",source).containsEntry("status",status).containsEntry("currency","CNY");
        assertDecimal(row,"amount",amount); assertDecimal(row,"paid_amount","0");
        assertThat(String.valueOf(row.get("supplier_id"))).isEqualTo(jdbc.queryForObject("SELECT id::text FROM md_supplier WHERE code=?",String.class,SUPPLIER));
    }
    private Map<String,String> receiptFacts(String receipt) {
        var facts=new LinkedHashMap<String,String>();
        for (var table:List.of("purchase_in","inv_stock_txn","ap_payable")) {
            var key="purchase_in".equals(table)?"bill_no":"source_bill_no";
            facts.put(table,jdbc.queryForObject("SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY to_jsonb(r)::text),'[]'::jsonb)::text FROM "+quoted(table)+" r WHERE "+key+"=?",String.class,receipt));
        }
        return facts;
    }
    private Map<String,String> allTenantSnapshot() {
        var owned=ownedTenants.stream().filter(value -> value.tenant().get("id").equals(tenant.get("id"))).findFirst().orElseThrow();
        assertThat(owned.tables()).contains("sys_operation_log");
        var result=snapshot(owned.tables());
        result.put("platform_account",jdbc.queryForObject("SELECT to_jsonb(r)::text FROM public.sys_account_set r WHERE id=?::uuid",String.class,tenant.get("id")));
        result.put("platform_account_logs",jdbc.queryForObject("SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY to_jsonb(r)::text),'[]'::jsonb)::text FROM public.sys_operation_log r WHERE account_set_id=?::uuid OR target_id=?::uuid",String.class,tenant.get("id"),tenant.get("id")));
        return result;
    }
    private void assertRedPostingChangedOnlyExpectedTables(Map<String,String> before) {
        var after=allTenantSnapshot(); assertThat(after.keySet()).isEqualTo(before.keySet());
        assertThat(after.keySet().stream().filter(table -> !after.get(table).equals(before.get(table))).toList())
            .containsExactlyInAnyOrder("purchase_order","purchase_order_line","purchase_in","inv_stock_txn","inv_stock_balance","ap_payable","sys_operation_log");
    }
    private void rejectWithoutAnyTenantWrite(Runnable action) {
        var before=allTenantSnapshot();
        assertThatThrownBy(action::run).isInstanceOfSatisfying(ResponseStatusException.class,error -> assertThat(error.getStatusCode().value()).isEqualTo(409));
        assertThat(allTenantSnapshot()).isEqualTo(before);
    }
    private List<String> tableRows(String table) {
        return jdbc.queryForList("SELECT to_jsonb(r)::text FROM "+quoted(table)+" r ORDER BY id",String.class);
    }
    private List<Map<String,Object>> operationLogs() {
        return jdbc.queryForList("SELECT * FROM sys_operation_log ORDER BY id");
    }
    private void assertLogAppend(List<Map<String,Object>> before,ExpectedLog... expected) {
        var after=operationLogs(); assertThat(after).containsAll(before).hasSize(before.size()+expected.length);
        var added=after.stream().filter(row -> !before.contains(row)).toList(); assertThat(added).hasSize(expected.length);
        for (var event:expected) {
            var matching=added.stream().filter(row -> event.action().equals(row.get("action_code")) && event.billNo().equals(row.get("target_no"))).toList();
            assertThat(matching).hasSize(1); var row=matching.getFirst(); var finance="CREATE_AP".equals(event.action());
            var target=finance?"ap_payable":"purchase_in";
            assertThat(row).containsEntry("module_code",finance?"FINANCE":"PURCHASE").containsEntry("target_type",target)
                .containsEntry("success",true).containsEntry("actor_username",identity.username()).containsEntry("account_set_code",tenant.get("code"));
            assertThat(String.valueOf(row.get("account_set_id"))).isEqualTo(String.valueOf(tenant.get("id")));
            assertThat(String.valueOf(row.get("target_id"))).isEqualTo(jdbc.queryForObject("SELECT id::text FROM "+target+" WHERE bill_no=?",String.class,event.billNo()));
            assertJsonState(row.get("before_state"),event.before()==null?null:"{\"status\":\""+event.before()+"\"}");
            var afterState="{\"status\":\""+event.after()+"\"";
            if (finance) afterState+=",\"amount\":"+jdbc.queryForObject("SELECT amount FROM ap_payable WHERE bill_no=?",BigDecimal.class,event.billNo())+",\"currency\":\"CNY\"";
            assertJsonState(row.get("after_state"),afterState+"}");
        }
    }
    private void assertJsonState(Object actual,String expected) {
        if (expected==null) { assertThat(actual).isNull(); return; }
        assertThat(jdbc.queryForObject("SELECT ?::jsonb = ?::jsonb",Boolean.class,String.valueOf(actual),expected)).isTrue();
    }
    private record ExpectedLog(String action,String billNo,String before,String after) { }

    private String receive(String qty) { var no=draftReceipt(qty); receipts.audit(no); return no; }
    private String draftReceipt(String qty) { return bill(receipts.saveDraft(receiptRequest(ORDER,qty))); }
    private PurchaseInAppService.PurchaseInDraftRequest receiptRequest(String order,String qty) {
        return new PurchaseInAppService.PurchaseInDraftRequest(null,order,SUPPLIER,today(),"采购",identity.username(),"CNY","",
            List.of(new PurchaseInAppService.PurchaseInLineRequest(null,PRODUCT,WAREHOUSE,order,order==null?null:1,bd(qty),bd("10"),BigDecimal.ZERO,"")));
    }
    private PurchaseReturnAppService.PurchaseReturnLineRequest returnLine(String receipt,String qty) {
        return new PurchaseReturnAppService.PurchaseReturnLineRequest(null,PRODUCT,WAREHOUSE,receipt,1,bd(qty),bd("10"),BigDecimal.ZERO,"");
    }
    private String draftReturn(String receipt,String qty) { return bill(returns.saveDraft(new PurchaseReturnAppService.PurchaseReturnDraftRequest(null,SUPPLIER,today(),"采购",identity.username(),"",List.of(returnLine(receipt,qty))))); }
    private String returnAudited(String receipt,String qty) { var no=draftReturn(receipt,qty); returns.audit(no); return no; }
    private String legacyReturn(String receipt,String qty) {
        var no=returnAudited(receipt,qty); jdbc.update("UPDATE purchase_return SET replenishment_basis=NULL WHERE bill_no=?",no);
        jdbc.update("UPDATE purchase_order_line SET received_qty=received_qty+? WHERE order_id=(SELECT id FROM purchase_order WHERE bill_no=?)",bd(qty),ORDER); return no;
    }
    private PurchaseReturnAppService.ReplenishmentReviewRequest reviewRequest(Map<String,Object> preview) {
        return new PurchaseReturnAppService.ReplenishmentReviewRequest(((Number)preview.get("expectedVersion")).longValue(),String.valueOf(preview.get("snapshotToken")),"核对原订单仍需补齐");
    }
    private Map<String,Object> query() { return jdbc.queryForMap("SELECT q.* FROM ("+PurchaseReceiptQuantityQuery.sql()+") q JOIN purchase_order po ON po.id=q.order_id WHERE po.bill_no=?",ORDER); }
    private void quantities(String gross,String total,String credited,String effective,String remaining) {
        var q=query(); assertDecimal(q,"gross_received_qty",gross); assertDecimal(q,"total_returned_qty",total); assertDecimal(q,"credited_return_qty",credited);
        assertDecimal(q,"effective_received_qty",effective); assertDecimal(q,"remaining_qty",remaining); assertDecimal(q,"net_received_qty",bd(gross).subtract(bd(total)).toPlainString());
    }
    private void assertDecimal(Map<String,Object> row,String key,String value) { assertThat((BigDecimal)row.get(key)).isEqualByComparingTo(value); }
    @SuppressWarnings("unchecked") private List<Map<String,Object>> lines(Map<String,Object> value) { return (List<Map<String,Object>>)value.get("lines"); }
    private Map<String,String> snapshot() { return snapshot(STATE_TABLES); }
    private Map<String,String> inventoryFinance() { return snapshot(List.of("inv_stock_txn","inv_stock_balance","ap_payable")); }
    private Map<String,String> snapshot(List<String> tables) {
        var result=new LinkedHashMap<String,String>(); for(var table:tables) result.put(table,jdbc.queryForObject("SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY to_jsonb(r)::text),'[]'::jsonb)::text FROM "+quoted(table)+" r",String.class)); return result;
    }
    private void rejected(Runnable action) {
        var before=snapshot(); assertThatThrownBy(action::run).isInstanceOfSatisfying(ResponseStatusException.class,e -> assertThat(e.getStatusCode().value()).isIn(400,404,409)); assertThat(snapshot()).isEqualTo(before);
    }
    private static String today() { return LocalDate.now().toString(); }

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
                    assertThat(String.valueOf(waiting.getFirst().get("query"))).contains("purchase_order"); return;
                }
            }
            Thread.sleep(25);
        }
        throw new AssertionError("Actual PostgreSQL purchase order lock wait was not observed");
    }

    private void await(CountDownLatch latch) {
        try { assertThat(latch.await(15,TimeUnit.SECONDS)).isTrue(); }
        catch (InterruptedException error) { Thread.currentThread().interrupt(); throw new AssertionError(error); }
    }


    private void requestActor() {
        var request=new MockHttpServletRequest(); request.getSession(true).setAttribute(CurrentSessionService.SESSION_USERNAME,identity.username());
        RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(request));
    }

    @SuppressWarnings("unchecked") private Map<String,Object> newTenant() {
        var code="A219PUR"+UUID.randomUUID().toString().replace("-","").substring(0,12);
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
            assertThat(schema).matches("tenant_a219pur[a-f0-9]{12}"); assertThat(owned.oid()).isNotNull(); assertThat(owned.tables()).isNotEmpty();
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
