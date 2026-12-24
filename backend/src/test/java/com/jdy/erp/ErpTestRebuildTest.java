package com.jdy.erp;

import static java.math.BigDecimal.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.when;
import com.jdy.erp.finance.application.CashTransferAppService;
import com.jdy.erp.inventory.application.*;
import com.jdy.erp.masterdata.api.MasterDataController;
import com.jdy.erp.production.application.MaterialScrapAppService;
import com.jdy.erp.production.application.MaterialIssueAppService;
import com.jdy.erp.production.application.MaterialReturnAppService;
import com.jdy.erp.production.application.ProductionTaskAppService;
import com.jdy.erp.purchase.application.*;
import com.jdy.erp.reports.api.ReportQueryController;
import com.jdy.erp.sales.application.*;
import com.jdy.erp.shared.application.BillLifecycleService;
import com.jdy.erp.shared.application.PostingContext;
import com.jdy.erp.shared.application.PostingPipeline;
import com.jdy.erp.system.application.list.ListQueryRequest;
import com.jdy.erp.system.application.list.ListQueryService;
import com.jdy.erp.system.application.list.StubListSeedRowsProvider;
import com.jdy.erp.system.security.*;
import com.jdy.erp.system.tenant.*;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.*;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders;
import org.springframework.test.web.servlet.result.MockMvcResultMatchers;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.context.request.*;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.web.servlet.mvc.method.annotation.RequestMappingHandlerMapping;

@SpringBootTest(properties = "spring.datasource.url=${JDY_DB_URL}")
class ErpTestRebuildTest {
    @Autowired com.jdy.erp.system.tenant.TenantJdbc db;
    @Autowired com.jdy.erp.system.tenant.AccountLifecycle nativeLifecycle;
    @Autowired com.jdy.erp.system.tenant.TenantDataSourceRegistry routes;
    @Autowired @Qualifier("platformJdbcTemplate")
    com.jdy.erp.system.tenant.PlatformJdbc registry;
    @Autowired @Qualifier("platformTransactionManager")
    PlatformTransactionManager platform;
    @Autowired TenantDataScopeService scopes;
    @Autowired InventoryPostingService stock;
    @org.springframework.test.context.bean.override.mockito.MockitoSpyBean PostingPipeline pipeline;
    @Autowired SalesOrderAppService orders;
    @Autowired DeliveryNoticeAppService notices;
    @Autowired SalesOutAppService outs;
    @Autowired SalesReturnAppService returns;
    @Autowired PurchaseOrderAppService purchases;
    @Autowired PurchaseInAppService receipts;
    @Autowired PurchaseReturnAppService refunds;
    @Autowired MaterialScrapAppService productionScraps;
    @Autowired MaterialIssueAppService issues;
    @Autowired MaterialReturnAppService productionReturns;
    @Autowired com.jdy.erp.production.application.ProductInAppService productIns;
    @Autowired ProductionTaskAppService productionTasks;
    @Autowired com.jdy.erp.production.application.ProductionWriteCoordinator productionWrites;
    @Autowired com.fasterxml.jackson.databind.ObjectMapper json;
    @Autowired @Qualifier("tenantTransactionManager") PlatformTransactionManager productionTx;
    @Autowired PasswordHashService hashes;
    @MockitoBean CurrentSessionService session;
    @org.springframework.test.context.bean.override.mockito.MockitoSpyBean
    com.jdy.erp.shared.application.OperationLogService productionLogs;

    static final String W = "CK-001", DATE = LocalDate.now().toString();
    static final List<String> FINANCE = List.of("ar_receivable", "ar_receipt", "ar_receipt_fund_line",
        "ar_receipt_allocation", "ap_payable", "ap_payment", "ap_payment_fund_line",
        "ap_payment_allocation", "sales_return_finance_allocation");
    final List<Map<String, Object>> tenants = new ArrayList<>();

    final String user = "m1_" + UUID.randomUUID();
    void login() {
        var request = new MockHttpServletRequest();
        request.getSession(true).setAttribute(CurrentSessionService.SESSION_USERNAME, user);
        RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(request));
    }

    @BeforeEach
    void setup() {
        login();
        registry.update("insert into sys_user(username, display_name, password_hash) values (?, 'M1', ?)", user, hashes.encode(UUID.randomUUID().toString()));
        when(session.currentUsername()).thenReturn(user);
        when(session.currentDisplayName()).thenReturn("测试");
        when(session.currentRoleCode()).thenReturn("ADMIN");
        when(session.currentUserId()).thenReturn(registry.queryForObject("select id from sys_user where username=?", String.class, user));
        when(session.currentAccountSetId()).thenAnswer(i -> TenantContext.requireTenant().accountSetId());
        tenant();
    }

    void tenant() {
        TenantContext.clear();
        var name = "m1_" + UUID.randomUUID().toString().replace("-", "").substring(0, 16);
        var info = NativeFixture.create(nativeLifecycle,registry,user,name);
        tenants.add(info);
        TenantContext.setTenant(info);
        assertThat(str("select current_database()")).isEqualTo(info.get("databaseName"));
        db.update("update tenant_runtime_state set initialized=true");
        registry.update("update sys_account_set set initialized=true where id=?::uuid",info.get("id"));
        db.update("delete from inv_safety_stock_setting");
        db.update("delete from md_product");
        db.update("insert into md_customer(code, name, audit_status) values ('C', 'C', 'AUDITED')");
        db.update("insert into md_supplier(code, name, audit_status) values ('S', 'S', 'AUDITED')");
        db.update("""
            insert into md_product(code, name, unit, unit_id, product_category_id, is_purchase, is_sale, audit_status)
            select x, x, 'PCS', u.id, c.id, true, true, 'AUDITED'
            from md_unit u, md_product_category c, unnest(array['P', 'Q', 'R']) x
            where u.code='PCS' and c.code='YCL'
            """);
        db.update("""
            insert into inv_stock_balance( product_id, warehouse_id, qty_on_hand, qty_available, qty_reserved)
            select p.id, w.id, 10, 10, 0 from md_product p, md_warehouse w where w.code='CK-001'
            """);
        noFinance();
    }

    void noFinance() {
        for (String table : FINANCE) assertThat(str("select to_regclass('public."+table+"')::text")).isNull();
    }

    @AfterEach
    void cleanup() {
        TenantContext.clear();
        RequestContextHolder.resetRequestAttributes();
        for (var info : tenants) routes.evictAndClose(info.get("id").toString());
    }

    String str(String sql) { return db.queryForObject(sql, String.class); }
    int num(String sql) { return db.queryForObject(sql, Integer.class); }
    String no(Map<String, Object> bill) { return Objects.requireNonNull(bill.get("billNo")).toString(); }
    int facts() { return num("select count(*) from inv_stock_txn"); }
    void conflict(Runnable action) {
        assertThatThrownBy(action::run).isInstanceOfSatisfying(ResponseStatusException.class,
            e -> assertThat(e.getStatusCode().value()).as(e.getReason()).isEqualTo(409));
    }

    void balance(int onHand, int reserved) {
        assertThat(num("select count(*) from inv_stock_balance")).isEqualTo(3);
        assertThat(num("""
            select count(*) from inv_stock_balance b full join (
              select product_id, warehouse_id, sum(qty_delta) delta from inv_stock_txn group by 1, 2
            ) t using(product_id, warehouse_id)
            where qty_on_hand is distinct from 10+coalesce(delta, 0) or qty_available<>qty_on_hand-qty_reserved
            """)).isZero();
        assertThat(num("select count(*) from inv_stock_txn where posting_action in ('RESERVE', 'RELEASE') and qty_delta<>0")).isZero();
        assertThat(num("select count(*) from inv_stock_balance b join md_product p on p.id=b.product_id where code='P' and qty_on_hand="
            + onHand + " and qty_reserved=" + reserved)).isOne();
    }

    InventoryPostingCommand cmd(long version, int qty) {
        return new InventoryPostingCommand("P", W, valueOf(qty), "TEST", "TEST", UUID.randomUUID(), UUID.randomUUID(),
            "T", LocalDate.now(), InventoryPostingCommand.PostingAction.AUDIT, InventoryPostingCommand.TraceQuality.TEST, version);
    }

    void race(Runnable action) throws Exception {
        assertThat(race(action, action)).containsExactlyInAnyOrder(200, 409);
    }

    List<Integer> race(Runnable left, Runnable right) throws Exception {
        var barrier = new CyclicBarrier(2);
        var info = tenants.getFirst();
        java.util.function.Function<Runnable, Callable<Integer>> contender = action -> () -> {
            login();
            TenantContext.setTenant(info);
            try {
                barrier.await(10, TimeUnit.SECONDS);
                action.run();
                return 200;
            } catch (ResponseStatusException e) {
                return e.getStatusCode().value();
            } finally { RequestContextHolder.resetRequestAttributes(); TenantContext.clear(); }
        };
        try (var pool = Executors.newFixedThreadPool(2)) {
            var results = pool.invokeAll(List.of(contender.apply(left), contender.apply(right)), 30, TimeUnit.SECONDS);
            return List.of(results.getFirst().get(), results.getLast().get());
        }
    }

    @Test
    void versionRace() throws Exception {
        int v = num("select min(version) from inv_stock_balance");
        race(() -> stock.post(cmd(v, -1)));
        unchanged(() -> pipeline.post(PostingContext.inventory(cmd(v, -1))));
        unchanged(() -> stock.post(cmd(v+1, -11)));
        assertThat(facts()).isOne();
        assertThat(num("select version from inv_stock_balance where qty_on_hand=9")).isEqualTo(v+1);
        balance(9, 0);
    }

    SalesOutAppService.SalesOutDraftRequest draft(String bill, Long version, String remark, String order, String notice, String id) {
        var line = new SalesOutAppService.SalesOutLineRequest(id, "P", W, order, order==null?null:1, notice, notice==null?null:1,
            ONE, ONE, ZERO, null, null, null, null);
        return new SalesOutAppService.SalesOutDraftRequest(bill, order, "C", DATE, null, null, remark, "CNY", List.of(line), version);
    }

    @Test
    void staleDraftAndConcurrentAudit() throws Exception {
        var bill = saleDraft();
        var order = str("select bill_no from sales_order");
        var notice = str("select bill_no from delivery_notice");
        int initial = facts();
        long v = num("select version from sales_out");
        outs.saveDraft(draft(bill, v, "first", order, notice, null));
        var before = outs.detail(bill);
        unchanged(() -> outs.saveDraft(draft(bill, v, "second", order, notice, null)));
        assertThat(outs.detail(bill)).isEqualTo(before);
        assertThat(str("select remark from sales_out")).isEqualTo("first");
        assertThat(num("select version from sales_out")).isEqualTo((int)v+1);
        unchanged(() -> outs.saveDraft(draft(bill, null, "missing", order, notice, null)));
        assertThat(facts()).isEqualTo(initial);
        race(() -> outs.audit(bill));
        // Rejected transitions deliberately retain a separate failure audit record.
        conflict(() -> outs.audit(bill));
        assertThat(num("select count(*) from sys_operation_log where target_type='sales_out' and action_code='AUDIT' and not success")).isEqualTo(2);
        salesExecution(1, 9);
        assertThat(str("select status from sales_out")).isEqualTo("AUDITED");
        assertThat(num("select count(*) from sys_operation_log where target_type='sales_out' and action_code='AUDIT' and success")).isOne();
        assertThat(facts()).isEqualTo(initial+1);
        balance(9, 9);
    }

    @Test
    void repeatedSkuAndHistoricalPayable() {
        var line = new PurchaseInAppService.PurchaseInLineRequest(null, "P", W, null, null, ONE, ONE, ZERO, null);
        var bill = no(receipts.saveDraft(new PurchaseInAppService.PurchaseInDraftRequest(
            null, null, "S", DATE, null, null, "CNY", null, List.of(line, line))));
        assertThat(facts()).isZero();
        receipts.audit(bill);
        assertThat(facts()).isEqualTo(2);
        balance(12, 0);
        receipts.reverse(bill);
        balance(10, 0);
        receipts.audit(bill);
        noFinance();
        receipts.reverse(bill);
        balance(10, 0);
        conflict(() -> masters.reverseAudit("supplier", "S"));
    }

    @Test
    void purchase() {
        var line = new PurchaseOrderAppService.PurchaseOrderLineRequest(null, "P", W, TEN, ONE, ZERO, null, null, null, null, null, null, null, null, null);
        var order = no(purchases.saveDraft(new PurchaseOrderAppService.PurchaseOrderDraftRequest(null, "S", DATE, null, null, "CNY", null, List.of(line))));
        purchases.audit(order);
        var in = new PurchaseInAppService.PurchaseInLineRequest(null, "P", W, order, 1, TEN, ONE, ZERO, null);
        var bill = no(receipts.saveDraft(new PurchaseInAppService.PurchaseInDraftRequest(null, order, "S", DATE, null, null, "CNY", null, List.of(in))));
        assertThat(facts()).isZero();
        receipts.audit(bill);
        balance(20, 0);
        assertThat(num("select received_qty from purchase_order_line")).isEqualTo(10);
        receipts.reverse(bill);
        assertThat(num("select received_qty from purchase_order_line")).isZero();
        balance(10, 0);
        receipts.audit(bill);
        var red = no(receipts.redReverse(bill, new PurchaseInAppService.RedReverseRequest(null, DATE, null)));
        assertThat(facts()).isEqualTo(3);
        receipts.audit(red);
        assertThat(num("select received_qty from purchase_order_line")).isZero();
        balance(10, 0);
        receipts.reverse(red);
        balance(20, 0);
        assertThat(num("select received_qty from purchase_order_line")).isEqualTo(10);
    }

    private Map<String, Object> saveOrder(String bill, JsonNode expected, int qty) {
        var line = new SalesOrderAppService.SalesOrderLineRequest(null, "P", W, null, null,
            valueOf(qty), ONE, ZERO, null, null, null, null);
        return orders.saveDraft(new SalesOrderAppService.SalesOrderDraftRequest(
            bill, "C", DATE, null, null, "qty" + qty, "CNY", List.of(line), expected));
    }

    @Test
    void salesOrderRejectsStaleWritesAcrossAuditAndReverse() {
        var bill = no(saveOrder(null, null, 1));
        assertThat(saveOrder(bill, LongNode.valueOf(0), 2)).containsEntry("version", 1L);
        var original = db.queryForMap("select * from sales_order_line");
        assertThat(orders.audit(bill)).containsEntry("version", 2L);
        for (var version : Arrays.asList(null, LongNode.valueOf(1), LongNode.valueOf(2), LongNode.valueOf(99))) {
            conflict(() -> saveOrder(bill, version, 3));
        }
        assertThat(str("select status || version || remark from sales_order")).isEqualTo("AUDITED2qty2");
        assertThat(db.queryForMap("select * from sales_order_line")).isEqualTo(original);
        assertThat(orders.reverse(bill)).containsEntry("version", 3L);
        for (JsonNode version : Arrays.<JsonNode>asList(null, NullNode.instance, LongNode.valueOf(1), LongNode.valueOf(2),
                LongNode.valueOf(-1), DoubleNode.valueOf(3.0), BooleanNode.TRUE, TextNode.valueOf("03"),
                TextNode.valueOf("9223372036854775808"), JsonNodeFactory.instance.arrayNode())) {
            conflict(() -> saveOrder(bill, version, 3));
        }
        assertThat(str("select status || version || remark from sales_order")).isEqualTo("DRAFT3qty2");
        assertThat(db.queryForMap("select * from sales_order_line")).isEqualTo(original);
        assertThat(saveOrder(bill, TextNode.valueOf("3"), 4)).containsEntry("status", "DRAFT").containsEntry("version", 4L);
        assertThat(num("select qty from sales_order_line")).isEqualTo(4);
    }

    @Test
    void salesOrderLifecycleChecksWindowVersionAndAllowsLegacyListCalls() {
        var bill = no(saveOrder(null, null, 3));
        assertThat(saveOrder(bill, LongNode.valueOf(0), 10)).containsEntry("version", 1L);
        var saved = db.queryForMap("select * from sales_order_line");
        conflict(() -> orders.audit(bill, LongNode.valueOf(0)));
        conflict(() -> orders.audit(bill, NullNode.instance));
        conflict(() -> orders.audit(bill, DoubleNode.valueOf(1.0)));
        assertThat(str("select status || version from sales_order")).isEqualTo("DRAFT1");
        assertThat(num("select qty from sales_order_line")).isEqualTo(10);
        assertThat(orders.audit(bill, TextNode.valueOf("1"))).containsEntry("status", "AUDITED").containsEntry("version", 2L);
        conflict(() -> orders.reverse(bill, LongNode.valueOf(1)));
        conflict(() -> orders.reverse(bill, TextNode.valueOf("02")));
        assertThat(str("select status || version from sales_order")).isEqualTo("AUDITED2");
        assertThat(orders.reverse(bill, LongNode.valueOf(2))).containsEntry("status", "DRAFT").containsEntry("version", 3L);
        assertThat(orders.audit(bill)).containsEntry("version", 4L);
        assertThat(orders.reverse(bill)).containsEntry("version", 5L);
        assertThat(db.queryForMap("select * from sales_order_line")).isEqualTo(saved);
    }

    @Test
    void versionedSalesAuditAndDraftSaveHaveOnlyOneWinner() throws Exception {
        var bill = no(saveOrder(null, null, 3));
        var results = race(() -> saveOrder(bill, LongNode.valueOf(0), 10),
            () -> orders.audit(bill, LongNode.valueOf(0)));
        assertThat(results).containsExactlyInAnyOrder(200, 409);
        boolean saved = results.getFirst() == 200;
        assertThat(str("select status || version from sales_order")).isEqualTo(saved ? "DRAFT1" : "AUDITED1");
        assertThat(num("select qty from sales_order_line")).isEqualTo(saved ? 10 : 3);
    }

    @Test
    void salesOrderSaveAndAuditSerializeHeaderAndLines() throws Exception {
        var bill = no(saveOrder(null, null, 1));
        var results = race(() -> saveOrder(bill, LongNode.valueOf(0), 2), () -> orders.audit(bill));
        assertThat(results.getLast()).isEqualTo(200);
        assertThat(results.getFirst()).isIn(200, 409);
        int finalQty = results.getFirst() == 200 ? 2 : 1;
        assertThat(str("select status || version || remark from sales_order")).isEqualTo("AUDITED" + finalQty + "qty" + finalQty);
        assertThat(num("select qty from sales_order_line")).isEqualTo(finalQty);
    }

    String saleDraft() {
        var line = new SalesOrderAppService.SalesOrderLineRequest(null, "P", W, null, null, TEN, ONE, ZERO, null, null, null, null);
        var receipt = orders.saveDraft(new SalesOrderAppService.SalesOrderDraftRequest(null, "C", DATE, null, null, null, "CNY", List.of(line)));
        var order = no(receipt);
        assertThat(receipt).containsEntry("status", "DRAFT");
        assertThat(receipt.get("version")).isInstanceOf(Number.class);
        var detail = (java.util.Map<?, ?>) orders.detail(order).get("order");
        assertThat(detail.get("version")).isEqualTo(receipt.get("version"));
        var audited = orders.audit(order);
        assertThat(((Number) audited.get("version")).longValue())
            .isEqualTo(((Number) receipt.get("version")).longValue() + 1);
        var source = new DeliveryNoticeAppService.DeliveryNoticeLineRequest(null, "P", W, order, 1, TEN, ONE, ZERO, null, null, null, null);
        var notice = no(notices.saveDraft(new DeliveryNoticeAppService.DeliveryNoticeDraftRequest(null, order, "C", DATE, null, null, null, "CNY", List.of(source))));
        assertThat(facts()).isZero();
        notices.audit(notice);
        balance(10, 10);
        notices.reverse(notice);
        balance(10, 0);
        notices.audit(notice);
        return no(outs.saveDraft(draft(null, null, null, order, notice, null)));
    }

    String sale() {
        var bill = saleDraft();
        assertThat(facts()).isEqualTo(3);
        outs.audit(bill);
        balance(9, 9);
        return bill;
    }

    void salesExecution(int shipped, int remaining) {
        assertThat(num("select shipped_qty from sales_order_line")).isEqualTo(shipped);
        var detail = notices.detail(str("select bill_no from delivery_notice"));
        var line = (Map<?, ?>)((List<?>)detail.get("lines")).getFirst();
        assertThat(new BigDecimal(line.get("remainingQty").toString())).isEqualByComparingTo(valueOf(remaining));
    }

    @Test
    void sales() {
        var bill = sale();
        salesExecution(1, 9);
        outs.reverse(bill);
        salesExecution(0, 9);
        balance(10, 10);
        outs.audit(bill);
        var red = no(outs.redReverse(bill, new SalesOutAppService.RedReverseRequest(null, DATE, null)));
        outs.audit(red);
        salesExecution(0, 10);
        balance(10, 10);
        outs.reverse(red);
        salesExecution(1, 10);
        balance(9, 9);
    }

    @Test
    void production() {
        productionFixture();
        var first = new MaterialIssueAppService.IssueLineRequest(1, 1, "P", W, ONE, null);
        var second = new MaterialIssueAppService.IssueLineRequest(2, 2, "Q", W, ONE, null);
        var bill = no(issues.saveDraft(new MaterialIssueAppService.IssueDraftRequest(null, "TASK", W, null, List.of(first, second))));
        assertThat(facts()).isZero();
        issues.audit(bill);
        balance(9, 0);
        issues.reverse(bill);
        balance(10, 0);
        var shortLine = new MaterialIssueAppService.IssueLineRequest(2, 2, "Q", W, valueOf(11), null);
        var original = db.queryForList("select * from inv_stock_txn order by id");
        unchanged(() -> issues.saveDraft(new MaterialIssueAppService.IssueDraftRequest(bill, "TASK", W, null, List.of(first, shortLine))));
        var request = json.<ObjectNode>valueToTree(new MaterialIssueAppService.IssueDraftRequest(bill, "TASK", W, "备注", List.of(first, second)));
        request.put("expectedVersion",num("select version from production_material_issue"));
        request.putNull("issueType");
        productionWrites.execute("materialIssue",null,"SAVE",request,()->{throw new AssertionError();});
        assertThat(str("select remark from production_material_issue")).isEqualTo("备注");
        assertThat(db.queryForList("select * from inv_stock_txn order by id")).isEqualTo(original);
        assertThat(num("select count(*) from inv_stock_txn where trace_quality='EXACT' and source_bill_line_id is not null")).isEqualTo(4);
        issues.audit(bill);
        assertThat(db.queryForList("select * from inv_stock_txn order by id")).containsAll(original).hasSizeGreaterThan(original.size());
        issues.reverse(bill);
        var shortBill = no(issues.saveDraft(new MaterialIssueAppService.IssueDraftRequest(null, "TASK", W, null, List.of(first, shortLine))));
        unchanged(() -> issues.audit(shortBill));
        assertThat(str("select distinct status from production_material_issue")).isEqualTo("DRAFT");
    }

    @Autowired com.jdy.erp.production.api.ProductionController productionApi;
    @Autowired com.jdy.erp.system.api.ListStubController listApi;

    private void weighingFixture() {
        productionFixture();
        db.update("update inv_stock_balance set qty_on_hand=100,qty_available=100");
        db.update("update production_task set qty=100,department_code='CY'");
        db.update("delete from production_task_material_snapshot where line_no=2");
        db.update("""
            update production_task_material_snapshot set unit_qty=0.3755,required_qty=37.55,
                issue_warehouse_id=(select warehouse_id from production_task),issue_warehouse_code_snapshot='CK-001'
            """);
    }

    private MaterialIssueAppService.IssueDraftRequest weighing(String qty,String reason,String limit) {
        var line=new MaterialIssueAppService.IssueLineRequest(1,1,"P",W,new BigDecimal(qty),null,"　0045A　","PCS");
        return new MaterialIssueAppService.IssueDraftRequest(null,"TASK",W,null,List.of(line),
            limit==null?"MANUAL":"SUPPLEMENT",reason,limit);
    }

    private String returnLeftover(String source,String qty) {
        String line=db.queryForObject("""
            select l.id::text from production_material_issue_line l join production_material_issue i on l.issue_id=i.id
            where i.bill_no=?
            """,String.class,source);
        return no(productionReturns.saveDraft(new MaterialReturnAppService.ReturnDraftRequest(null,source,LocalDate.now(),null,
            List.of(new MaterialReturnAppService.ReturnLineRequest(line,"P",W,new BigDecimal(qty),null)))));
    }

    private void materialBalance(String net,String consumed) {
        assertThat(db.queryForObject("select issued_qty from production_task_material_snapshot",BigDecimal.class)).isEqualByComparingTo(net);
        assertThat(db.queryForObject("select reconciled_qty from production_task_material_snapshot",BigDecimal.class)).isEqualByComparingTo(consumed);
    }

    private ObjectNode weldRequest(String task,String good,String scrap) {
        var body=json.createObjectNode().put("sourceOrderNo",task).put("requestId",UUID.randomUUID().toString());
        body.putArray("lines").addObject().put("productCode","R").put("warehouseCode",W)
            .put("qty",good).put("scrapQty",scrap).put("scrapReason","焊损");
        return body;
    }

    @Test void weldPureScrap() {
        weighingFixture();
        issues.audit(no(issues.saveDraft(weighing("37.55",null,null))));
        var request=weldRequest("TASK","0","2");
        var line=(ObjectNode)request.at("/lines/0");
        line.put("reworkPendingQty","1");
        assertThatThrownBy(()->productionApi.saveProductInDraft(request)).isInstanceOfSatisfying(ResponseStatusException.class,
            e->assertThat(e.getStatusCode().value()).isEqualTo(400));
        line.remove("reworkPendingQty");
        int before=facts();
        String bill=no(productionApi.saveProductInDraft(request));
        productIns.audit(bill);
        materialBalance("37.55","0.751");
        assertThat(facts()).isEqualTo(before);
        assertThat(num("select completed_qty from production_task")).isZero();
        conflict(()->productIns.redReverse(bill,new MaterialIssueAppService.RedReverseRequest(null)));
        productIns.reverse(bill);
        materialBalance("37.55","0");
        assertThat(facts()).isEqualTo(before);
        request.put("billNo",bill).put("expectedVersion",num("select version from production_completion"));
        line.put("scrapReason","更改历史原因");
        conflict(()->productionApi.saveProductInDraft(request));
        line.put("scrapReason","焊损");
        request.put("remark","核对后重存");
        assertThat(no(productionApi.saveProductInDraft(request))).isEqualTo(bill);
        line.put("scrapQty","3");
        request.put("billNo",bill).put("expectedVersion",num("select version from production_completion"));
        conflict(()->productionApi.saveProductInDraft(request));
    }

    private void weldPlan() {
        db.update("update prod_bom set audit_status='AUDITED',enabled=true,is_current=true");
        db.update("insert into production_plan(bill_no,bom_id,product_id,warehouse_id,planned_qty,status) select 'PL',bom_id,product_id,warehouse_id,100,'AUDITED' from production_task");
        db.update("insert into production_plan_line(plan_id,line_no,bom_id,product_id,warehouse_id,planned_qty,product_code_snapshot,product_name_snapshot,bom_code_snapshot,bom_version_no) select id,1,bom_id,product_id,warehouse_id,100,'R','R','B',1 from production_plan");
        db.update("insert into prod_bom_line(bom_id,line_no,material_id,qty,unit_qty,material_qty,issue_warehouse_id,issue_warehouse_code) select b.id,1,p.id,.3755,.3755,.3755,w.id,w.code from prod_bom b,md_product p,md_warehouse w where p.code='P' and w.code='CK-001'");
        db.update("""
            update production_task t set plan_id=l.plan_id,plan_line_id=l.id,root_task_id=t.id,source_kind='PLAN_ROOT',
                policy_version=2,bom_code_snapshot='B',bom_version_no=1,bom_revision=%s
            from production_plan_line l,prod_bom b where b.id=t.bom_id
            """.formatted(com.jdy.erp.production.application.BomIntegrity.REVISION));
    }

    @Test void weldOutputAndReplenish() throws Exception {
        weighingFixture();
        weldPlan();
        issues.audit(no(issues.saveDraft(weighing("37.55",null,null))));
        String bill=no(productionApi.saveProductInDraft(weldRequest("TASK","98","2")));
        productIns.audit(bill);
        materialBalance("37.55","37.55");
        assertThat(num("select completed_qty from production_task")).isEqualTo(98);
        assertThat(num("select sum(qty_delta) from inv_stock_txn where source_bill_type='PRODUCTION_COMPLETION'")).isEqualTo(98);
        assertThat(str("select consumption_detail #>> '{materials,0,scrapConsumed}' from production_completion_line")).isEqualTo("0.7510");
        UUID line=UUID.fromString(str("select id::text from production_completion_line"));
        var two=json.createObjectNode().put("expectedVersion",num("select version from production_completion"))
            .put("requestId",UUID.randomUUID().toString()).put("qty","2").put("reason","补产");
        var one=two.deepCopy().put("qty","1").put("requestId",UUID.randomUUID().toString());
        var tx=new TransactionTemplate(productionTx);
        var started=new java.util.concurrent.CountDownLatch(1);
        var outcomes=race(()->tx.executeWithoutResult(status->{
            productionWrites.replenish(bill,line,two);
            started.countDown();
            long deadline=System.nanoTime()+TimeUnit.SECONDS.toNanos(5);
            while(num("select count(*) from pg_stat_activity where pid<>pg_backend_pid() and pg_backend_pid()=any(pg_blocking_pids(pid))")==0) {
                db.queryForList("select pg_stat_clear_snapshot()");
                assertThat(System.nanoTime()).isLessThan(deadline);
            }
        }),()->{
            try { assertThat(started.await(6,TimeUnit.SECONDS)).isTrue(); } catch(InterruptedException e) {throw new IllegalStateException(e);}
            productionWrites.replenish(bill,line,one);
        });
        assertThat(outcomes).containsExactlyInAnyOrder(200,409);
        assertThat(num("select deadlocks from pg_stat_database where datname=current_database()")).isZero();
        productionWrites.replenish(bill,line,two);
        conflict(()->productionWrites.replenish(bill,line,two.deepCopy().put("qty","1")));
        conflict(()->productionWrites.replenish(bill,line,one.put("expectedVersion",num("select version from production_completion"))));
        assertThat(num("select sum(qty) from production_task where source_kind='SCRAP_REPLENISH' and root_task_id=id and parent_task_id is null")).isEqualTo(2);
        conflict(()->productIns.reverse(bill));
    }

    @Autowired com.jdy.erp.outsourcing.application.OutsourcingDocumentAppService workshop;
    private static final com.jdy.erp.shared.application.BillLifecycleService.BillLifecycleTarget TASK_TARGET=
        new com.jdy.erp.shared.application.BillLifecycleService.BillLifecycleTarget(
            "production_task","production_task_material_snapshot","task_id","PRODUCTION","production_task");

    private void closeTask(String task) {
        productionWrites.execute("productionTask",task,"CLOSE",json.createObjectNode()
            .put("expectedVersion",db.queryForObject("select version from production_task where bill_no=?",Long.class,task))
            .put("reason","余料已清，短关"),()->lifecycle.closeBill(TASK_TARGET,task,"余料已清，短关"));
    }

    @Test void weldLossAndBatch() {
        productionFixture();
        db.update("update production_task set department_code='HJ'");
        db.update("""
            insert into production_task(bill_no,bom_id,product_id,warehouse_id,qty,status,product_code_snapshot,product_name_snapshot)
            select 'A',bom_id,product_id,warehouse_id,1,'AUDITED','R','R' from production_task
            """);
        db.update("""
            insert into production_task_material_snapshot(task_id,line_no,product_id,unit_qty,required_qty)
            select t.id,1,p.id,1,1 from production_task t,md_product p where t.bill_no='A' and p.code='P'
            """);
        var issue=issueDraft();
        issues.audit(issue);
        var batch=json.createObjectNode().put("reason","批量关闭");
        var targets=batch.putArray("targets");
        for(var no:List.of("A","TASK")) targets.addObject().put("billNo",no)
            .put("expectedVersion",db.queryForObject("select version from production_task where bill_no=?",Long.class,no));
        conflict(()->productionWrites.batch("productionTask","CLOSE",batch,no->lifecycle.closeBill(TASK_TARGET,no,"批量关闭")));
        assertThat(num("select count(*) from production_task where close_status='CLOSED'")).isZero();
        var lines=new ArrayList<MaterialScrapAppService.ScrapLineRequest>();
        for(int n:List.of(1,2)) lines.add(new MaterialScrapAppService.ScrapLineRequest(
            str("select id::text from production_material_issue_line where line_no="+n),ONE,"损失",ZERO,false,null));
        int before=facts();
        var loss=no(productionScraps.saveDraft(new MaterialScrapAppService.ScrapDraftRequest(
            null,issue,LocalDate.now(),"PRODUCTION_SCRAP",lines)));
        productionScraps.audit(loss);
        assertThat(facts()).isEqualTo(before);
        conflict(()->productIns.complete("TASK",null));
        conflict(()->productionWrites.replenish(loss,UUID.fromString(str("select id::text from production_material_scrap_line limit 1")),
            json.createObjectNode().put("requestId",UUID.randomUUID().toString()).put("expectedVersion",0).put("reason","补产").put("qty","1")));
        closeTask("TASK");
        assertThat(str("select close_status from production_task where bill_no='TASK'")).isEqualTo("CLOSED");
        conflict(()->productionScraps.reverse(loss));
    }

    @Test void weldSourceQuotaAndSecondGeneration() {
        weighingFixture();
        issues.audit(no(issues.saveDraft(weighing("37.55",null,null))));
        String bill=no(productionApi.saveProductInDraft(weldRequest("TASK","98","2")));
        productIns.audit(bill);
        UUID line=UUID.fromString(str("select id::text from production_completion_line"));
        var body=json.createObjectNode().put("requestId",UUID.randomUUID().toString()).put("expectedVersion",0)
            .put("reason","补产").put("qty","2");
        conflict(()->productionWrites.replenish(bill,line,body));
        weldPlan();
        for (String state:List.of("line_close_status='CLOSED'","line_frozen_status='FROZEN'")) {
            db.update("update production_plan_line set "+state);
            conflict(()->productionWrites.replenish(bill,line,body));
            db.update("update production_plan_line set line_close_status='OPEN',line_frozen_status='NORMAL'");
        }
        db.update("update md_warehouse set enabled=false where code=?",W);
        conflict(()->productionWrites.replenish(bill,line,body));
        db.update("update md_warehouse set enabled=true where code=?",W);
        assertThat(db.update("update md_production_department set enabled=false where code='CY'")).isOne();
        conflict(()->productionWrites.replenish(bill,line,body));
        db.update("update md_production_department set enabled=true where code='CY'");
        var draft=no(productionWrites.replenish(bill,line,body));
        var origin=(Map<?,?>)productionTasks.taskDetail("TASK").get("document");
        assertThat(origin.get("goodQty")).isEqualTo("98");
        assertThat(origin.get("scrapQty")).isEqualTo("2");
        assertThat(origin.get("processedQty")).isEqualTo("100");
        assertThat(origin.get("reportableRemaining")).isEqualTo("0");
        assertThat(origin.get("pendingReplenishQty")).isEqualTo("0");
        assertThat(((Map<?,?>)productionTasks.taskDetail(draft).get("document")).get("sourceScrapCompletionBillNo")).isEqualTo(bill);
        conflict(()->closeTask("TASK"));
        productionWrites.execute("productionTask",draft,"VOID",json.createObjectNode().put("expectedVersion",0).put("reason","作废"),
            ()->lifecycle.voidBill(TASK_TARGET,draft,new com.jdy.erp.shared.application.BillLifecycleService.VoidRequest("作废",user,"test")));
        assertThat(num("select version from production_completion")).isEqualTo(2);
        var child=no(productionWrites.replenish(bill,line,body.put("expectedVersion",2).put("requestId",UUID.randomUUID().toString())));
        productionTasks.auditTask(child);
        issues.audit(no(issues.saveDraft(new MaterialIssueAppService.IssueDraftRequest(null,child,W,null,
            List.of(new MaterialIssueAppService.IssueLineRequest(1,1,"P",W,new BigDecimal("0.7510"),null))))));
        String second=no(productionApi.saveProductInDraft(weldRequest(child,"0","2")));
        productIns.audit(second);
        UUID childLine=db.queryForObject("select l.id from production_completion_line l join production_completion c on c.id=l.completion_id where c.bill_no=?",UUID.class,second);
        productionWrites.replenish(second,childLine,body.put("expectedVersion",0).put("requestId",UUID.randomUUID().toString()));
        assertThat(num("select count(*) from production_task where source_kind='SCRAP_REPLENISH' and status<>'VOID'")).isEqualTo(2);
        closeTask("TASK");
        conflict(()->productionWrites.replenish(bill,line,body.put("expectedVersion",3).put("requestId",UUID.randomUUID().toString())));
    }

    @Test void weldLossNeverOffsetsAnotherMaterial() {
        productionFixture();
        db.update("update production_task set department_code='HJ',qty=2");
        db.update("update production_task_material_snapshot set required_qty=2,unit_qty=1");
        var issue=issueDraft();
        issues.audit(issue);
        var extra=no(issues.saveDraft(new MaterialIssueAppService.IssueDraftRequest(null,"TASK",W,null,
            List.of(new MaterialIssueAppService.IssueLineRequest(2,2,"Q",W,ONE,null)))));
        issues.audit(extra);
        var loss=no(productionScraps.saveDraft(new MaterialScrapAppService.ScrapDraftRequest(null,issue,LocalDate.now(),
            "PRODUCTION_SCRAP",List.of(new MaterialScrapAppService.ScrapLineRequest(
                str("select id::text from production_material_issue_line where line_no=1"),ONE,"独立损失",ZERO,false,null)))));
        productionScraps.audit(loss);
        conflict(()->productIns.complete("TASK",new com.jdy.erp.production.application.ProductInAppService.CompleteRequest(null,ONE,null)));
        conflict(()->closeTask("TASK"));
        conflict(()->productionReturns.preview(issue));
        productionScraps.reverse(loss);
        productIns.audit(no(productIns.complete("TASK",null)));
        assertThat(num("select completed_qty from production_task")).isOne();
    }

    @Test void weldOutsourceFirst() throws Exception { weldRace(true); }
    @Test void weldRedFirst() throws Exception { weldRace(false); }
    private void weldRace(boolean outsourceFirst) throws Exception {
        weighingFixture();
        weldPlan();
        issues.audit(no(issues.saveDraft(weighing("37.55",null,null))));
        String bill=no(productIns.complete("TASK",null));
        productIns.audit(bill);
        db.update("update md_product set default_warehouse_id=(select id from md_warehouse where code='CK-001'),default_warehouse_code='CK-001' where code='R'");
        Runnable wo=()->workshop.saveWorkOrder(new com.jdy.erp.outsourcing.application.OutsourcingDocumentAppService
            .WorkOrderRequest(null,"S","R",ONE,null,null,bill,null,null,"VENDOR_SUPPLIED"));
        Runnable red=()->productionWrites.execute("productIn",bill,"RED_REVERSE",json.createObjectNode()
            .put("expectedVersion",0).put("requestId",UUID.randomUUID().toString()).put("reason","冲销"),
            ()->productIns.redReverse(bill,new MaterialIssueAppService.RedReverseRequest(null)));
        var first=outsourceFirst?wo:red;
        var second=outsourceFirst?red:wo;
        var ready=new java.util.concurrent.CountDownLatch(1);
        var outcomes=race(()->new TransactionTemplate(productionTx).executeWithoutResult(status->{
            first.run();
            ready.countDown();
            long deadline=System.nanoTime()+TimeUnit.SECONDS.toNanos(5);
            while(num("select count(*) from pg_stat_activity where pid<>pg_backend_pid() and pg_backend_pid()=any(pg_blocking_pids(pid))")==0) {
                db.queryForList("select pg_stat_clear_snapshot()");
                assertThat(System.nanoTime()).isLessThan(deadline);
            }
        }),()->{
            try { assertThat(ready.await(6,TimeUnit.SECONDS)).isTrue(); } catch(InterruptedException e) {throw new IllegalStateException(e);}
            second.run();
        });
        assertThat(outcomes).containsExactlyInAnyOrder(200,409);
        assertThat(num("select count(*) from outsourcing_work_order")).isEqualTo(outsourceFirst?1:0);
        assertThat(num("select count(*) from production_completion where red_source_bill_id is not null")).isEqualTo(outsourceFirst?0:1);
        assertThat(num("select deadlocks from pg_stat_database where datname=current_database()")).isZero();
    }

    private String lossBill(String issue,String amount,boolean stockIn) {
        var line=db.queryForObject("select l.id::text from production_material_issue_line l join production_material_issue h on h.id=l.issue_id where h.bill_no=?",String.class,issue);
        return no(productionScraps.saveDraft(new MaterialScrapAppService.ScrapDraftRequest(null,issue,LocalDate.now(),"PRODUCTION_SCRAP",
            List.of(new MaterialScrapAppService.ScrapLineRequest(line,new BigDecimal(amount),"焊损",ZERO,stockIn,stockIn?W:null)))));
    }

    @Test void weldExactFloorAndPureReturn() {
        weighingFixture();
        db.update("update production_task set qty=3");
        db.update("update production_task_material_snapshot set required_qty=1");
        var issue=no(issues.saveDraft(weighing("1",null,null)));
        issues.audit(issue);
        for (var bad:List.of("\u2060","\u0007","焊损\u202e")) {
            var request=weldRequest("TASK","0","1");
            ((ObjectNode)request.at("/lines/0")).put("scrapReason",bad);
            assertThatThrownBy(()->productionApi.saveProductInDraft(request)).isInstanceOfSatisfying(ResponseStatusException.class,
                e->assertThat(e.getStatusCode().value()).isEqualTo(400));
        }
        productIns.audit(no(productionApi.saveProductInDraft(weldRequest("TASK","0","1"))));
        var preview=json.valueToTree(productionReturns.preview(issue));
        assertThat(preview.at("/lines/0/remainingQty").decimalValue()).isEqualByComparingTo("0.6666");
        conflict(()->returnLeftover(issue,"0.6667"));
        var loss=lossBill(issue,"0.6667",false);
        conflict(()->productionScraps.audit(loss));
        assertThat(str("select status from production_material_scrap")).isEqualTo("DRAFT");
    }

    @Test void weldFifoLoss() {
        weighingFixture();
        db.update("update production_task set qty=2");
        db.update("update production_task_material_snapshot set required_qty=2");
        var first=no(issues.saveDraft(weighing("2",null,null)));
        issues.audit(first);
        productionReturns.audit(returnLeftover(first,"0.5"));
        var second=no(issues.saveDraft(weighing("1","损耗补领","0.5")));
        issues.audit(second);
        var loss=lossBill(second,"1",true);
        productionScraps.audit(loss);
        productionScraps.stockIn(loss);
        var good=weldRequest("TASK","1","0");
        ((ObjectNode)good.at("/lines/0")).remove("scrapReason");
        productIns.audit(no(productionApi.saveProductInDraft(good)));
        productionReturns.audit(returnLeftover(first,"0.5"));
        closeTask("TASK");
        conflict(()->productionScraps.reverseStockIn(loss));
    }

    @Test void weldThirdsAndAuditRollback() {
        weighingFixture();
        db.update("update production_task set qty=3");
        db.update("update production_task_material_snapshot set required_qty=1");
        var issue=no(issues.saveDraft(weighing("1",null,null)));
        issues.audit(issue);
        String bill=no(productionApi.saveProductInDraft(weldRequest("TASK","1","1")));
        var before=productionState();
        try {
            org.mockito.Mockito.doAnswer(invocation->{
                invocation.callRealMethod();
                throw new IllegalStateException("weld posting failure");
            }).when(pipeline).post(org.mockito.ArgumentMatchers.any());
            assertThatThrownBy(()->productIns.audit(bill)).isInstanceOf(IllegalStateException.class).hasMessage("weld posting failure");
        } finally { org.mockito.Mockito.reset(pipeline); }
        assertThat(productionState()).isEqualTo(before);
        try {
            org.mockito.Mockito.doAnswer(invocation->{
                var cmd=invocation.getArgument(0,com.jdy.erp.shared.application.OperationLogCommand.class);
                var id=invocation.callRealMethod();
                if (cmd.action().equals("CMD_AUDIT")) throw new IllegalStateException("weld failure");
                return id;
            }).when(productionLogs).logCurrent(org.mockito.ArgumentMatchers.any());
            assertThatThrownBy(()->productionApi.auditCompletion(bill,json.createObjectNode().put("expectedVersion",0)))
                .isInstanceOf(IllegalStateException.class).hasMessage("weld failure");
        } finally { org.mockito.Mockito.reset(productionLogs); }
        assertThat(productionState()).isEqualTo(before);
        productIns.audit(bill);
        materialBalance("1","0.6667");
        assertThat(str("select consumption_detail #>> '{materials,0,scrapConsumed}' from production_completion_line")).isEqualTo("0.3334");
        conflict(()->returnLeftover(issue,"0.3334"));
        productIns.audit(no(productIns.complete("TASK",null)));
        materialBalance("1","1");
    }

    @Test void weighedConsumptionAndReturnFloor() throws Exception {
        weighingFixture();
        String issue=no(issues.saveDraft(weighing("40","整板称重","2.45")));
        issues.audit(issue);
        var issued=json.valueToTree(issues.detail(issue));
        assertThat(issued.at("/lines/0/heatLotNo").asText()).isEqualTo("0045A");
        assertThat(issued.at("/document/supplementReason").asText()).isEqualTo("整板称重");
        assertThat(issued.at("/document/issueType").asText()).isEqualTo("SUPPLEMENT");
        var complete=no(productIns.complete("TASK",new com.jdy.erp.production.application.ProductInAppService.CompleteRequest(
            null,valueOf(100),null," 009M ")));
        productIns.audit(complete);
        assertThat(json.valueToTree(productIns.detail(complete)).at("/document/moldNo").asText()).isEqualTo("009M");
        assertThat(str("select consumption_detail #>> '{materials,0,consumedQty}' from production_completion_line")).isEqualTo("37.5500");
        assertThat(str("select jsonb_typeof(consumption_detail #> '{materials,0,consumedQty}') from production_completion_line")).isEqualTo("string");
        materialBalance("40","37.55");
        var detail=json.readTree(str("select consumption_detail::text from production_completion_line"));
        for (String key:List.of("taskQty","before","after")) assertThat(detail.path(key).isTextual()).isTrue();
        for (String key:List.of("requiredQty","consumedQty")) assertThat(detail.at("/materials/0/"+key).isTextual()).isTrue();
        var returned=returnLeftover(issue,"2.45");
        productionReturns.audit(returned);
        materialBalance("37.55","37.55");
        conflict(()->returnLeftover(issue,"0.01"));
        conflict(()->issues.saveDraft(weighing("2.46",null,null)));
        var again=no(issues.saveDraft(weighing("2.45",null,null)));
        issues.audit(again);
        materialBalance("40","37.55");
        conflict(()->returnLeftover(issue,"0.01"));
        assertThat(productionReturns.preview(again)).containsKey("lines");
        conflict(()->productionReturns.reverse(returned));
        var original=db.queryForList("select * from inv_stock_txn order by id");
        productIns.reverse(complete);
        var cleared=json.createObjectNode().put("billNo",complete).put("sourceOrderNo","TASK")
            .put("expectedVersion",num("select version from production_completion")).putNull("moldNo");
        cleared.putArray("lines").addObject().put("productCode","R").put("warehouseCode",W).put("qty","100");
        conflict(()->productionApi.saveProductInDraft(cleared));
        materialBalance("40","0");
        productIns.audit(complete);
        var red=no(productIns.redReverse(complete,new MaterialIssueAppService.RedReverseRequest(null)));
        productIns.audit(red);
        materialBalance("40","0");
        productIns.reverse(red);
        materialBalance("40","37.55");
        assertThat(db.queryForList("select * from inv_stock_txn order by id")).containsAll(original).hasSizeGreaterThan(original.size());
        assertListField("product-in-form-list","header","moldNo","009M",2);
    }

    @Test void partialConsumptionCarriesRoundingAfterEarlierReversal() {
        weighingFixture();
        db.update("update production_task set qty=3");
        db.update("update production_task_material_snapshot set required_qty=1");
        issues.audit(no(issues.saveDraft(weighing("1",null,null))));
        var one=new com.jdy.erp.production.application.ProductInAppService.CompleteRequest(null,ONE,null);
        String historical=no(productIns.complete("TASK",one));
        productIns.audit(historical);
        db.update("update production_completion_line set consumption_detail=null");
        db.update("update production_task_material_snapshot set reconciled_qty=0");
        productIns.audit(no(productIns.redReverse(historical,new MaterialIssueAppService.RedReverseRequest(null))));
        materialBalance("1","0");
        for (var bad:List.of("A".repeat(129),"A\u200bB","A\u202eB","A\ufeffB"))
            assertStatus(400,()->productIns.complete("TASK",new com.jdy.erp.production.application.ProductInAppService.CompleteRequest(null,ONE,null,bad)));
        String first=no(productIns.complete("TASK",one));
        productIns.audit(first);
        materialBalance("1","0.3333");
        productIns.audit(no(productIns.complete("TASK",one)));
        materialBalance("1","0.6667");
        productIns.reverse(first);
        materialBalance("1","0.3334");
        productIns.audit(no(productIns.complete("TASK",null)));
        materialBalance("1","1");
    }

    @Test void negativeLegacyCompletionRejectsAudit() {
        weighingFixture();
        issues.audit(no(issues.saveDraft(weighing("37.55",null,null))));
        var one=new com.jdy.erp.production.application.ProductInAppService.CompleteRequest(null,ONE,null);
        var original=no(productIns.complete("TASK",one));
        productIns.audit(original);
        productIns.audit(no(productIns.redReverse(original,new MaterialIssueAppService.RedReverseRequest(null))));
        // Simulate missing detail only on the historical red line.
        assertThat(db.update("update production_completion_line set consumption_detail=null where qty<0")).isOne();
        assertThat(num("select sum(qty) from production_completion_line where consumption_detail is null")).isEqualTo(-1);
        var next=no(productIns.complete("TASK",one));
        int before=facts();
        assertThatThrownBy(()->productIns.audit(next)).isInstanceOfSatisfying(ResponseStatusException.class,e->{
            assertThat(e.getStatusCode().value()).isEqualTo(409);
            assertThat(e.getReason()).isEqualTo("历史完工核销记录状态不合法");
        });
        assertThat(facts()).isEqualTo(before);
        materialBalance("37.55","0");
    }

    @Test void identifierLimitCountsCodePoints() {
        weighingFixture();
        String atLimit="🧱".repeat(128);
        var line=new MaterialIssueAppService.IssueLineRequest(1,1,"P",W,valueOf(40),null,atLimit,"PCS");
        var draft=new MaterialIssueAppService.IssueDraftRequest(null,"TASK",W,null,List.of(line),"SUPPLEMENT","称重","2.45");
        var tooLong=json.<ObjectNode>valueToTree(draft).put("requestId",UUID.randomUUID().toString());
        ((ObjectNode)tooLong.at("/lines/0")).put("heatLotNo",atLimit+"🧱");
        assertStatus(400,()->productionApi.saveIssueDraft(tooLong));
        issues.audit(no(issues.saveDraft(draft)));
        assertThat(str("select heat_lot_no from production_material_issue_line")).isEqualTo(atLimit);
        assertStatus(400,()->productIns.complete("TASK",
            new com.jdy.erp.production.application.ProductInAppService.CompleteRequest(null,ONE,null,atLimit+"🧱")));
        productIns.complete("TASK",new com.jdy.erp.production.application.ProductInAppService.CompleteRequest(null,ONE,null,atLimit));
        assertThat(str("select mold_no from production_completion")).isEqualTo(atLimit);
    }

    @Test void positiveLegacyConsumptionIsNotChargedTwice() {
        weighingFixture();
        db.update("update production_task set qty=3");
        db.update("update production_task_material_snapshot set required_qty=1");
        issues.audit(no(issues.saveDraft(weighing("1",null,null))));
        var one=new com.jdy.erp.production.application.ProductInAppService.CompleteRequest(null,ONE,null);
        productIns.audit(no(productIns.complete("TASK",one)));
        db.update("update production_completion_line set consumption_detail=null");
        db.update("update production_task_material_snapshot set reconciled_qty=0");
        String second=no(productIns.complete("TASK",one));
        productIns.audit(second);
        materialBalance("1","0.3334");
        productIns.audit(no(productIns.complete("TASK",one)));
        materialBalance("1","0.6667");
        productIns.reverse(second);
        productIns.audit(second);
        materialBalance("1","0.6667");
    }

    @Test void approvedSupplementIsSymmetric() {
        weighingFixture();
        String manual=no(issues.saveDraft(weighing("37.55",null,null)));
        issues.audit(manual);
        var extra=no(issues.saveDraft(weighing("2.45","整板称重","2.45")));
        issues.audit(extra);
        materialBalance("40","0");
        conflict(()->productionApi.redReverseIssue(extra,json.createObjectNode().put("qty","1")));
        issues.reverse(extra);
        for (String key:List.of("issueType","supplementReason","approvedSupplementLimit")) {
            var edit=json.createObjectNode().put("billNo",extra).put("sourceOrderNo","TASK")
                .put("expectedVersion",num("select version from production_material_issue where issue_type='SUPPLEMENT'")).putNull(key);
            edit.putArray("lines").addObject().put("productCode","P").put("warehouseCode",W).put("qty","2.45");
            conflict(()->productionApi.saveIssueDraft(edit));
        }
        conflict(()->issues.saveDraft(weighing("0.01",null,null)));
        issues.audit(extra);
        String red=no(issues.redReverse(extra,new MaterialIssueAppService.RedReverseRequest(null)));
        issues.audit(red);
        materialBalance("37.55","0");
        conflict(()->issues.saveDraft(weighing("0.01",null,null)));
        issues.reverse(red);
        materialBalance("40","0");
    }

    @Test void supplementAuditRace() throws Exception {
        weighingFixture();
        var a=no(issues.saveDraft(weighing("40","甲","2.45")));
        var b=no(issues.saveDraft(weighing("40","乙","2.45")));
        productionContenders(()->issues.audit(a),()->issues.audit(b));
        materialBalance("40","0");
        assertThat(facts()).isOne();
    }

    @Test void weighingInputGuards() {
        weighingFixture();
        for (String reason:List.of(" ","\u200b　","甲\u0001乙","甲".repeat(1001)))
            assertStatus(400,()->issues.saveDraft(weighing("40",reason,"2.45")));
        for (String limit:List.of("0","-1","1e3","2.45001","100000000000000"))
            assertStatus(400,()->issues.saveDraft(weighing("40","称重",limit)));
        var draft=weighing("40","称重","2.45");
        var line=draft.lines().getFirst();
        for (var lines:List.of(List.of(line,new MaterialIssueAppService.IssueLineRequest(2,2,"Q",W,ONE,null)),
                List.of(new MaterialIssueAppService.IssueLineRequest(1,1,"P","INVALID",ONE,null)),
                List.of(new MaterialIssueAppService.IssueLineRequest(1,1,"Q",W,ONE,null,null,"PCS")),
                List.of(new MaterialIssueAppService.IssueLineRequest(1,1,"P",W,ONE,null,null,"kg"))))
            assertStatus(400,()->issues.saveDraft(new MaterialIssueAppService.IssueDraftRequest(null,"TASK",W,null,lines,
                "SUPPLEMENT","称重","2.45")));
        var otherWarehouse=new MaterialIssueAppService.IssueLineRequest(1,1,"P","CK-002",ONE,null,null,"PCS");
        assertStatus(409,()->issues.saveDraft(new MaterialIssueAppService.IssueDraftRequest(null,"TASK",W,null,
            List.of(otherWarehouse),"SUPPLEMENT","称重","2.45")));
        conflict(()->issues.saveDraft(weighing("40","称重","2.44")));
        var body=json.<ObjectNode>valueToTree(draft).put("requestId",UUID.randomUUID().toString()).put("expectedVersion",0);
        body.put("issueType"," backFLUSH ");
        for (Runnable action:List.<Runnable>of(()->productionApi.issue("TASK",body),()->productionApi.saveIssueDraft(body),
            ()->productionApi.auditIssue("ISSUE",body),()->productionApi.materialIssuePreview("TASK",Map.of("issueType"," Backflush ")),
            ()->productionApi.materialIssuePreview("TASK",Map.of("backflushCompletionId","1"))))
            assertThatThrownBy(action::run).isInstanceOfSatisfying(ResponseStatusException.class,e->assertThat(e.getStatusCode().value()).isEqualTo(400));
        body.put("issueType","SUPPLEMENT").put("approvedSupplementLimit",2.45);
        assertThatThrownBy(()->productionApi.saveIssueDraft(body)).isInstanceOfSatisfying(ResponseStatusException.class,
            e->assertThat(e.getStatusCode().value()).isEqualTo(400));
        body.put("approvedSupplementLimit","2.45");
        when(session.currentRoleCode()).thenReturn("NO_AUDIT");
        assertThatThrownBy(()->productionApi.issue("TASK",body)).isInstanceOfSatisfying(ResponseStatusException.class,
            e->assertThat(e.getStatusCode().value()).isEqualTo(403));
        assertThat(num("select count(*) from production_material_issue")).isZero();
        assertThat(facts()).isZero();
    }

    @Test void supplementPermissionAndIdentifiers() {
        weighingFixture();
        var body=json.<ObjectNode>valueToTree(weighing("40","称重","2.45")).put("requestId",UUID.randomUUID().toString());
        for (var bad:List.of("A".repeat(129),"A\u200bB","A\u202eB","A\ufeffB")) {
            ((ObjectNode)body.at("/lines/0")).put("heatLotNo",bad);
            assertStatus(400,()->productionApi.saveIssueDraft(body));
        }
        ((ObjectNode)body.at("/lines/0")).put("heatLotNo","00123");
        var existing=no(issues.saveDraft(weighing("40","称重","2.45")));
        when(session.currentRoleCode()).thenReturn("NO_AUDIT");
        assertStatus(403,()->productionApi.saveIssueDraft(body));
        body.put("issueType"," MANUAL ").remove(List.of("approvedSupplementLimit","supplementReason"));
        ((ObjectNode)body.at("/lines/0")).put("qty","1");
        assertStatus(403,()->productionApi.saveIssueDraft(body.deepCopy().putNull("approvedSupplementLimit")));
        assertStatus(403,()->productionApi.saveIssueDraft(body.deepCopy().putNull("supplementReason")));
        var update=body.deepCopy().put("billNo",existing).put("expectedVersion",0);
        assertStatus(403,()->productionApi.saveIssueDraft(update));
        assertThat(num("select count(*) from production_material_issue")).isOne();
        productionApi.saveIssueDraft(body);
        assertThat(num("select count(*) from production_material_issue where issue_type='MANUAL'")).isOne();
        assertThat(facts()).isZero();
    }

    private void assertStatus(int expected,Runnable call) {
        assertThatThrownBy(call::run).isInstanceOfSatisfying(ResponseStatusException.class,
            e->assertThat(e.getStatusCode().value()).isEqualTo(expected));
    }

    private void assertListField(String key,String view,String field,String value,int total) throws Exception {
        var filter=json.writeValueAsString(Map.of(field,Map.of("operator","包含","value",value)));
        var request=new ListQueryRequest(key,"","",1,1,view,"","",filter,"","","","","","","","",false);
        var result=lists.query(request,provider);
        assertThat(result.total()).isEqualTo(total);
        assertThat(result.rows()).hasSize(1);
        assertThat(result.rows().getFirst().get(field)).isEqualTo(value);
        var csv=MockMvcBuilders.standaloneSetup(listApi).build().perform(MockMvcRequestBuilders.get("/api/lists/"+key+"/export.csv")
            .param("view",view).param("columnFilters",filter)).andExpect(MockMvcResultMatchers.status().isOk())
            .andReturn().getResponse().getContentAsString(java.nio.charset.StandardCharsets.UTF_8);
        var prefix="=+-@".indexOf(value.charAt(0))>=0?"'":"";
        assertThat(csv).contains("\""+prefix+"\t"+value+"\"");
    }

    @Test void lotAggregationAndCsv() throws Exception {
        productionFixture();
        db.update("""
            insert into production_task_material_snapshot(task_id,line_no,product_id,unit_qty,required_qty,product_code_snapshot,product_name_snapshot)
            select task_id,3,product_id,1,1,'P','P' from production_task_material_snapshot where line_no=1
            """);
        var lines=List.of(new MaterialIssueAppService.IssueLineRequest(1,1,"P",W,ONE,null,"0045A","PCS"),
            new MaterialIssueAppService.IssueLineRequest(2,2,"Q",W,ONE,null,"=1+1","PCS"),
            new MaterialIssueAppService.IssueLineRequest(3,3,"P",W,ONE,null,"0045A","PCS"));
        issues.saveDraft(new MaterialIssueAppService.IssueDraftRequest(null,"TASK",W,null,lines));
        assertListField("material-issue-form-list","header","heatLotNo","0045A、=1+1",1);
        assertListField("material-issue-form-list","detail","heatLotNo","0045A",2);
        assertListField("material-issue-form-list","detail","heatLotNo","=1+1",1);
        for (var lot:List.of("00123","01E2","01-02","+00123","-00123","=00123","@00123")) {
            db.update("update production_material_issue_line set heat_lot_no=?",lot);
            assertListField("material-issue-form-list","header","heatLotNo",lot,1);
        }
        issues.saveDraft(new MaterialIssueAppService.IssueDraftRequest(null,"TASK",W,null,lines));
        for (int page:List.of(1,2)) {
            var result=lists.query(new ListQueryRequest("material-issue-form-list","","",page,1,"header","","","","","","","","","","","",false),provider);
            assertThat(result.total()).isEqualTo(2);
            assertThat(result.rows()).hasSize(1);
        }
    }

    private void productionFixture() {
        db.update("update md_product set is_produce=true where code='R'");
        db.update("insert into prod_bom(code, product_id) select 'B', id from md_product where code='R'");
        db.update("""
            insert into production_task(bill_no, bom_id, product_id, warehouse_id, qty, status, product_code_snapshot, product_name_snapshot)
            select 'TASK', b.id, b.product_id, w.id, 1, 'AUDITED', 'R', 'R' from prod_bom b, md_warehouse w where w.code='CK-001'
            """);
        db.update("""
            insert into production_task_material_snapshot(task_id, line_no, product_id, unit_qty, required_qty, product_code_snapshot, product_name_snapshot)
            select t.id, row_number() over(order by p.code), p.id, 12, 12, p.code, p.name from production_task t, md_product p where p.code in ('P', 'Q')
            """);
    }

    @Test void taskBomReferenceKeepsHistoricalCode() {
        productionFixture();
        db.update("update production_task set bom_code_snapshot='B'");
        db.update("update prod_bom set code='RENAMED'");
        var product = (Map<?,?>) productionTasks.taskDetail("TASK").get("productInfo");
        assertThat(product.get("bomCode")).isEqualTo("B");
        assertThat(product.get("currentBomCode")).isEqualTo("RENAMED");
        db.update("update production_task set bom_code_snapshot=null");
        assertThat(((Map<?,?>)productionTasks.taskDetail("TASK").get("productInfo")).get("bomCode")).isEqualTo("历史未留存");
        db.update("""
            insert into production_plan(bill_no,bom_id,product_id,warehouse_id,planned_qty,status)
            select 'HIST',bom_id,product_id,warehouse_id,1,'AUDITED' from production_task
            """);
        db.update("""
            insert into production_plan_line(plan_id,line_no,bom_id,product_id,warehouse_id,planned_qty,
                product_code_snapshot,product_name_snapshot,bom_code_snapshot,bom_version_no)
            select id,1,bom_id,product_id,warehouse_id,1,'R','R','B',1 from production_plan
            """);
        db.update("insert into prod_bom_line(bom_id,line_no,material_id,qty) select b.id,1,p.id,1 from prod_bom b,md_product p where p.code='P'");
        assertThat(productionTasks.planDetail("HIST").get("lines").toString()).contains("bomCode=B","currentBomCode=RENAMED");
        assertThat(com.jdy.erp.production.application.ProductionKitQuery.rows(db,"HIST",false).getFirst()).containsEntry("bomCode","B");
    }

    @Test void productionRequestsRace() throws Exception {
        productionFixture();
        var gate=new CyclicBarrier(2);
        var pids=ConcurrentHashMap.<Integer>newKeySet();
        var requestId=UUID.randomUUID().toString();
        var tx=new TransactionTemplate(productionTx);
        var first=new MaterialIssueAppService.IssueLineRequest(1,1,"P",W,ONE,null);
        var second=new MaterialIssueAppService.IssueLineRequest(2,2,"Q",W,ONE,null);
        java.util.function.Function<String,ObjectNode> payload=remark -> json.<ObjectNode>valueToTree(
            new MaterialIssueAppService.IssueDraftRequest(null,"TASK",W,remark,List.of(first,second))).put("requestId",requestId);
        java.util.function.Function<String,Runnable> contender=remark -> () -> tx.executeWithoutResult(status -> {
            pids.add(num("select pg_backend_pid()"));
            try { gate.await(5,TimeUnit.SECONDS); } catch(Exception e) { throw new IllegalStateException(e); }
            var body=payload.apply(remark);
            productionWrites.execute("materialIssue",null,"SAVE",body,
                ()->issues.saveDraft(productionWrites.parse(body,MaterialIssueAppService.IssueDraftRequest.class)));
        });
        assertThat(race(contender.apply("一"),contender.apply("二"))).containsExactlyInAnyOrder(200,409);
        assertThat(pids).hasSize(2);
        assertThat(num("select deadlocks from pg_stat_database where datname=current_database()")).isZero();
        var body=payload.apply(str("select remark from production_material_issue"));
        var replay=productionWrites.execute("materialIssue",null,"SAVE",body,()->{throw new AssertionError();});
        String assigned=str("select bill_no from production_material_issue");
        assertThat(no(replay)).isEqualTo(assigned);
        conflict(()->productionWrites.execute("materialIssue",null,"SAVE",
            payload.apply("冲突").put("billNo",assigned).put("requestId",UUID.randomUUID().toString()),Map::of));
        assertThat(num("select count(*) from production_material_issue")).isOne();
        assertThat(num("select count(*) from sys_operation_log where action_code='CMD_SAVE'")).isOne();
        for (var input:List.of(json.createObjectNode(),json.createObjectNode().put("expectedVersion",-1))) {
            assertThatThrownBy(()->productionWrites.execute("materialIssue",assigned,"AUDIT",input,Map::of))
                .isInstanceOfSatisfying(ResponseStatusException.class,e->assertThat(e.getStatusCode().value()).isEqualTo(400));
        }
        conflict(()->productionWrites.execute("materialIssue",assigned,"AUDIT",body.put("expectedVersion",99),Map::of));
    }

    @Test void productionPostingBoundaries() {
        productionFixture();
        String insert="""
            INSERT INTO inv_stock_txn(txn_type,source_bill_type,source_bill_id,source_bill_line_id,product_id,warehouse_id,
                qty_delta,trace_quality,posting_action,unit_cost,amount)
            SELECT 'S1',?,id,gen_random_uuid(),product_id,warehouse_id,1,'EXACT','AUDIT',?,? FROM production_task
            """;
        db.update(insert,"TEST",null,0);
        for (String type:List.of(" production_material_issue:x","PRODUCTION_MATERIAL_RETURN","production_material_scrap",
                "PRODUCTION_COMPLETION","purchase_in","purchase_return")) {
            assertThatThrownBy(()->db.update(insert,type,1,0)).isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
            assertThatThrownBy(()->db.update(insert,type,null,1)).isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
            assertThatThrownBy(()->db.update("update inv_stock_txn set source_bill_type=?",type))
                .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        }
        assertThat(str("select source_bill_type from inv_stock_txn")).isEqualTo("TEST");
        assertThat(str("select has_table_privilege(current_user,'inv_stock_txn','TRUNCATE')::text")).isEqualTo("false");
    }

    @Test void productionHistoryReferences() {
        productionFixture();
        db.update("insert into prod_bom_line(bom_id,line_no,material_id,qty) select b.id,1,p.id,1 from prod_bom b,md_product p where p.code='P'");
        db.update("insert into outsourcing_work_order(bill_no,supplier_id) select 'O',id from md_supplier where code='S'");
        db.update("""
            insert into outsourcing_work_order_component(work_order_id,line_no,product_id,required_qty,source_bom_line_id)
            select h.id,1,b.material_id,1,b.id from outsourcing_work_order h,prod_bom_line b
            """);
        db.update("delete from production_task_material_snapshot");
        db.update("delete from production_task");
        for (String sql:List.of("delete from prod_bom_line","delete from prod_bom"))
            assertThatThrownBy(()->db.update(sql)).isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class)
                .hasMessageContaining("Production history referenced");
        db.update("""
            insert into production_task(bill_no,bom_id,product_id,warehouse_id,qty)
            select 'PARENT',b.id,b.product_id,w.id,1 from prod_bom b,md_warehouse w where w.code='CK-001'
            """);
        db.update("""
            insert into production_task(bill_no,bom_id,product_id,warehouse_id,qty,parent_task_id,source_kind,source_level,source_bom_line_id)
            select 'CHILD',t.bom_id,t.product_id,t.warehouse_id,1,t.id,'BOM_CHILD',1,l.id from production_task t,prod_bom_line l
            """);
        assertThatThrownBy(()->db.update("delete from production_task where bill_no='PARENT'"))
            .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class).hasMessageContaining("Production history referenced");
    }

    private void retainFacts(String type,String table,String number,ObjectNode request,Runnable reAudit) {
        var sql="select * from inv_stock_txn where source_bill_id=(select id from "+table+" where bill_no=?) order by id";
        var original=db.queryForList(sql,number);
        assertThat(original).isNotEmpty().allMatch(row->"EXACT".equals(row.get("trace_quality")));
        request.put("expectedVersion",db.queryForObject("select version from "+table+" where bill_no=?",Long.class,number))
            .put("billNo",number).put("remark","原凭证留存");
        productionWrites.execute(type,null,"SAVE",request,()->{throw new AssertionError("history rebuilt");});
        assertThat(db.queryForList(sql,number)).isEqualTo(original);
        reAudit.run();
        assertThat(db.queryForList(sql,number)).containsAll(original).hasSizeGreaterThan(original.size());
    }

    @Test void inheritedSnapshotsCannotBeFabricated() {
        productionFixture();
        var issue=issueDraft();
        issues.audit(issue);
        db.update("update production_material_issue_line set product_name_snapshot='  ' where line_no=1");
        var line=str("select id::text from production_material_issue_line where line_no=1");
        var draft=new MaterialReturnAppService.ReturnDraftRequest(null,issue,LocalDate.now(),null,
            List.of(new MaterialReturnAppService.ReturnLineRequest(line,"P",W,ONE,null)));
        conflict(()->productionReturns.saveDraft(draft));
        db.update("update production_material_issue_line set product_name_snapshot='原名',product_code_snapshot=null where line_no=1");
        conflict(()->productionReturns.saveDraft(draft));
        db.update("update production_material_issue_line set product_code_snapshot='P',warehouse_code_snapshot=null where line_no=1");
        conflict(()->productionReturns.saveDraft(draft));
        assertThat(num("select count(*) from production_material_return")).isZero();
    }

    @Test void previewUsesActiveWarehouseWithoutFillingLegacyCode() {
        productionFixture();
        db.update("update production_task_material_snapshot set issue_warehouse_id=(select warehouse_id from production_task),issue_warehouse_code_snapshot=null");
        assertThat(issues.previewFromTask("TASK").get("lines").toString()).contains("warehouseName").doesNotContain("activeWarehouseCode");
        for (var change:List.of("enabled=false","enabled=true,audit_status='DRAFT'")) {
            db.update("update md_warehouse set "+change+" where code='CK-001'");
            assertThatThrownBy(()->issues.previewFromTask("TASK")).isInstanceOfSatisfying(ResponseStatusException.class,
                e->assertThat(e.getStatusCode().value()).isEqualTo(400));
        }
    }

    @Test void sameBomRevisionSurvivesSnapshotRestore() {
        productionFixture();
        db.update("update prod_bom set enabled=true,is_current=true,audit_status='AUDITED'");
        db.update("update production_task set status='DRAFT',bom_code_snapshot='B',bom_version_no=(select version_no from prod_bom),bom_revision='previous'");
        String revision=str("select "+com.jdy.erp.production.application.BomIntegrity.REVISION+" from prod_bom b");
        var body=json.createObjectNode().put("billNo","TASK").put("expectedVersion",0).put("bomCode","B")
            .put("expectedBomId",str("select id::text from prod_bom")).put("expectedBomVersion",str("select version_no::text from prod_bom"))
            .put("expectedBomRevision",revision).put("warehouseCode",W).put("qty","1").put("productLineRemark","保留冻结修订");
        var task=productionWrites.parse(body,com.jdy.erp.production.application.ProductionTaskAppService.TaskRequest.class);
        conflict(()->productionWrites.execute("productionTask","TASK","SAVE",body,()->productionTasks.createTask(task)));
        body.put("expectedBomRevision","previous");
        var result=productionWrites.execute("productionTask","TASK","SAVE",body,()->productionTasks.createTask(task));
        assertThat(str("select product_line_remark_snapshot from production_task")).isEqualTo("保留冻结修订");
        assertThat(str("select bom_revision from production_task")).isEqualTo("previous");
        assertThat(result).containsEntry("auditorName","");
    }

    @Test void inheritedWarehouseAndReturnReceipt() {
        productionFixture();
        db.update("insert into md_production_department(code,name,audit_status) values ('S1','一车间','AUDITED')");
        db.update("update production_task set department_code='S1'");
        var issue=issueDraft();
        issues.audit(issue);
        db.update("update production_material_issue set workshop_name_snapshot='旧车间',workshop_snapshot_origin='CAPTURED'");
        db.update("update production_material_issue_line set warehouse_name_snapshot='旧名称'");
        db.update("update md_warehouse set code='NEW',name='新名称' where code='CK-001'");
        var draft=new MaterialReturnAppService.ReturnDraftRequest(null,issue,LocalDate.now(),null,List.of(
            new MaterialReturnAppService.ReturnLineRequest(str("select id::text from production_material_issue_line where line_no=1"),"P",W,ONE,null)));
        var body=json.<ObjectNode>valueToTree(draft).put("requestId",UUID.randomUUID().toString());
        var receipt=productionWrites.execute("materialReturn",null,"SAVE",body,()->productionReturns.saveDraft(draft));
        assertThat(receipt).containsEntry("department","旧车间").containsEntry("customer","旧车间");
        assertThat(productionWrites.execute("materialReturn",null,"SAVE",body,()->{throw new AssertionError();}))
            .containsEntry("department","旧车间").containsEntry("customer","旧车间");
        assertThat(str("select warehouse_code_snapshot||warehouse_name_snapshot from production_material_return_line")).isEqualTo(W+"旧名称");
    }

    @Test void inheritedScrapWarehouseAfterRename() {
        productionFixture();
        db.update("insert into md_production_department(code,name,audit_status) values ('S1','一车间','AUDITED')");
        db.update("update production_task set department_code='S1'");
        var issue=issueDraft();
        issues.audit(issue);
        db.update("update production_material_issue set workshop_name_snapshot='旧车间',workshop_snapshot_origin='CAPTURED'");
        db.update("update production_material_issue_line set warehouse_name_snapshot='旧名称'");
        db.update("update md_warehouse set code='NEW',name='新名称' where code='CK-001'");
        var scrap=new MaterialScrapAppService.ScrapDraftRequest(null,issue,LocalDate.now(),"PRODUCTION_SCRAP",
            List.of(new MaterialScrapAppService.ScrapLineRequest(str("select id::text from production_material_issue_line where line_no=2"),ONE,"报废",BigDecimal.ZERO,false,null)));
        productionWrites.execute("materialScrap",null,"SAVE",json.<ObjectNode>valueToTree(scrap).put("requestId",UUID.randomUUID().toString()),
            ()->productionScraps.saveDraft(scrap));
        assertThat(str("select source_warehouse_code_snapshot||source_warehouse_name_snapshot from production_material_scrap_line")).isEqualTo(W+"旧名称");
    }

    @Test void returnHistory() {
        productionFixture();
        var issue=issueDraft();
        issues.audit(issue);
        var line=str("select id::text from production_material_issue_line where line_no=1");
        var draft=new MaterialReturnAppService.ReturnDraftRequest(null,issue,LocalDate.now(),null,
            List.of(new MaterialReturnAppService.ReturnLineRequest(line,"P",W,ONE,null)));
        var bill=no(productionReturns.saveDraft(draft));
        productionReturns.audit(bill);
        conflict(()->productionReturns.audit(bill));
        productionReturns.reverse(bill);
        retainFacts("materialReturn","production_material_return",bill,json.valueToTree(draft),()->productionReturns.audit(bill));
    }

    @Test void scrapHistory() {
        productionFixture();
        db.update("insert into md_production_department(code,name,audit_status) values ('S1','一车间','AUDITED')");
        db.update("update production_task set department_code='S1'");
        var issue=issueDraft();
        issues.audit(issue);
        var draft=new MaterialScrapAppService.ScrapDraftRequest(null,issue,LocalDate.now(),"PRODUCTION_SCRAP",
            List.of(new MaterialScrapAppService.ScrapLineRequest(str("select id::text from production_material_issue_line where line_no=1"),ONE,"报废",BigDecimal.ZERO,true,W),
                new MaterialScrapAppService.ScrapLineRequest(str("select id::text from production_material_issue_line where line_no=2"),ONE,"报废",BigDecimal.ZERO,false,null)));
        var bill=no(productionScraps.saveDraft(draft));
        productionScraps.audit(bill);
        productionScraps.stockIn(bill);
        assertThatThrownBy(()->db.update("""
            insert into inv_stock_txn(txn_type,source_bill_type,source_bill_id,source_bill_line_id,product_id,warehouse_id,
                qty_delta,trace_quality,posting_action,amount)
            select 'S1','PRODUCTION_MATERIAL_SCRAP',scrap_id,id,product_id,source_warehouse_id,scrap_qty,'EXACT','AUDIT',0
            from production_material_scrap_line where not is_stock_in
            """)).isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        productionScraps.reverseStockIn(bill);
        productionScraps.reverse(bill);
        retainFacts("materialScrap","production_material_scrap",bill,json.valueToTree(draft),()->{
            productionScraps.audit(bill);
            productionScraps.stockIn(bill);
        });
    }

    @Test void productionPostingMutationGuard() {
        productionFixture();
        var bill=issueDraft();
        issues.audit(bill);
        var original=db.queryForList("select * from inv_stock_txn order by id");
        for (String sql:List.of("update inv_stock_txn set amount=0","delete from inv_stock_txn",
                "update inv_stock_txn set source_bill_type='TEST'")) {
            assertThatThrownBy(()->db.update(sql)).isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        }
        String insert="""
            INSERT INTO inv_stock_txn(txn_type,source_bill_type,source_bill_id,source_bill_line_id,product_id,warehouse_id,
                qty_delta,trace_quality,posting_action,unit_cost,amount,reversal_of_txn_id)
            SELECT txn_type,source_bill_type,source_bill_id,%s,product_id,warehouse_id,%s,null,0,%s
            FROM inv_stock_txn WHERE posting_action='AUDIT' ORDER BY id LIMIT 1
            """;
        for (String projection:List.of("-qty_delta,'EXACT','AUDIT'", "-qty_delta,'EXACT','RED_AUDIT'",
                "qty_delta,'HEADER_ONLY','AUDIT'",
                "qty_delta,'EXACT','OTHER'","-qty_delta,'EXACT','REVERSE'")) {
            assertThatThrownBy(()->db.update(insert.formatted("source_bill_line_id",projection,
                projection.contains("REVERSE")?"gen_random_uuid()":"NULL")))
                .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        }
        assertThatThrownBy(()->db.update(insert.formatted("NULL","qty_delta,'EXACT','AUDIT'","NULL")))
            .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        assertThat(db.queryForList("select * from inv_stock_txn order by id")).isEqualTo(original);
        issues.reverse(bill);
        assertThatThrownBy(()->db.update(insert.formatted("source_bill_line_id","-qty_delta,'EXACT','REVERSE'","id")))
            .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
    }

    private String issueDraft() {
        var first=new MaterialIssueAppService.IssueLineRequest(1,1,"P",W,ONE,null);
        var second=new MaterialIssueAppService.IssueLineRequest(2,2,"Q",W,ONE,null);
        return no(issues.saveDraft(new MaterialIssueAppService.IssueDraftRequest(null,"TASK",W,null,List.of(first,second))));
    }

    private List<String> productionState() {
        var all=snapshot();
        for (var table:db.queryForList("select tablename from pg_tables where schemaname='public' and (tablename like 'production_%' or tablename='document_number_sequence') order by tablename",String.class))
            all.add(str("select coalesce(jsonb_agg(t order by to_jsonb(t)::text)::text,'[]') from "+table+" t"));
        return all;
    }

    @Test void productionAuditRollback() {
        productionFixture();
        String bill=issueDraft();
        var before=productionState();
        try {
            org.mockito.Mockito.doAnswer(invocation->{
                var cmd=invocation.getArgument(0,com.jdy.erp.shared.application.OperationLogCommand.class);
                var id=invocation.callRealMethod();
                if (cmd.action().equals("CMD_AUDIT")) throw new IllegalStateException("audit log failure");
                return id;
            }).when(productionLogs).logCurrent(org.mockito.ArgumentMatchers.any());
            assertThatThrownBy(()->productionWrites.execute("materialIssue",bill,"AUDIT",
                json.createObjectNode().put("expectedVersion",0),()->issues.audit(bill)))
                .isInstanceOf(IllegalStateException.class).hasMessage("audit log failure");
        } finally { org.mockito.Mockito.reset(productionLogs); }
        assertThat(productionState()).isEqualTo(before);
    }

    private void productionContenders(Runnable left,Runnable right) throws Exception {
        var gate=new CyclicBarrier(2);
        var pids=ConcurrentHashMap.<Integer>newKeySet();
        var tx=new TransactionTemplate(productionTx);
        java.util.function.Function<Runnable,Runnable> contender=action -> () -> tx.executeWithoutResult(status->{
            pids.add(num("select pg_backend_pid()"));
            try { gate.await(5,TimeUnit.SECONDS); } catch(Exception e) {throw new IllegalStateException(e);}
            action.run();
        });
        assertThat(race(contender.apply(left),contender.apply(right))).containsExactlyInAnyOrder(200,409);
        assertThat(pids).hasSize(2);
        assertThat(num("select deadlocks from pg_stat_database where datname=current_database()")).isZero();
    }

    @Test void taskReverseAgainstIssue() throws Exception {
        productionFixture();
        var reverse=json.createObjectNode().put("expectedVersion",0).put("reason","纠错");
        var issue=json.createObjectNode().put("expectedVersion",0).put("requestId",UUID.randomUUID().toString());
        productionContenders(
            ()->productionWrites.execute("productionTask","TASK","REVERSE",reverse,()->productionTasks.reverseTask("TASK")),
            ()->productionWrites.execute("productionTask","TASK","ISSUE",issue,
                ()->issues.issue("TASK",new MaterialIssueAppService.IssueRequest(null,W))));
        assertThat(num("select count(*) from production_material_issue i join production_task t on t.id=i.task_id where t.status<>'AUDITED'")).isZero();
    }

    private void redIssue(String source) {
        var red=no(productionWrites.execute("materialIssue",source,"RED_REVERSE",json.createObjectNode()
            .put("expectedVersion",num("select version from production_material_issue where red_source_bill_id is null"))
            .put("requestId",UUID.randomUUID().toString()).put("reason","冲销"),
            ()->issues.redReverse(source,new MaterialIssueAppService.RedReverseRequest(null))));
        productionWrites.execute("materialIssue",red,"AUDIT",json.createObjectNode().put("expectedVersion",0),()->issues.audit(red));
    }

    @Test void completionRedPosting() {
        productionFixture();
        db.update("update production_task_material_snapshot set unit_qty=1,required_qty=1");
        String issue=issueDraft();
        issues.audit(issue);
        String bill=no(productIns.completeFromIssue(issue,null));
        productIns.audit(bill);
        productIns.reverse(bill);
        var request=json.createObjectNode().put("sourceOrderNo","TASK");
        request.putArray("lines").addObject().put("productCode","R").put("warehouseCode",W).put("qty",1);
        retainFacts("productIn","production_completion",bill,request,()->productIns.audit(bill));
        int v=num("select version from production_completion");
        String red=no(productionWrites.execute("productIn",bill,"RED_REVERSE",json.createObjectNode()
            .put("expectedVersion",v).put("requestId",UUID.randomUUID().toString()).put("reason","纠错"),
            ()->productIns.redReverse(bill,new MaterialIssueAppService.RedReverseRequest(null))));
        productionWrites.execute("productIn",red,"AUDIT",json.createObjectNode().put("expectedVersion",0),()->productIns.audit(red));
        assertThat(num("select count(*) from production_completion_line where qty<0")).isOne();
        assertThat(num("select sum(qty_delta) from inv_stock_txn where source_bill_type='PRODUCTION_COMPLETION'")).isZero();
    }

    @Test void invalidProductionReasons() {
        for (var value:List.of(true,123,List.of(),Map.of(),"\u200b\ufeff","a".repeat(1001))) {
            var body=json.createObjectNode().put("expectedVersion",0);
            body.set("reason",json.valueToTree(value));
            assertThatThrownBy(()->productionWrites.execute("productionTask","TASK","REVERSE",body,Map::of))
                .isInstanceOfSatisfying(ResponseStatusException.class,e->assertThat(e.getStatusCode().value()).isEqualTo(400));
        }
    }

    @Test void redAuditAgainstCompletion() throws Exception {
        productionFixture();
        db.update("update production_task_material_snapshot set unit_qty=1,required_qty=1");
        var first=new MaterialIssueAppService.IssueLineRequest(1,1,"P",W,ONE,null);
        var second=new MaterialIssueAppService.IssueLineRequest(2,2,"Q",W,ONE,null);
        var source=no(issues.saveDraft(new MaterialIssueAppService.IssueDraftRequest(null,"TASK",W,null,List.of(first,second))));
        issues.audit(source);

        var request=json.createObjectNode().put("expectedVersion",num("select version from production_material_issue where red_source_bill_id is null"))
            .put("requestId",UUID.randomUUID().toString());
        productionContenders(
            ()->redIssue(source),
            ()->productionWrites.execute("materialIssue",source,"PUSH_PRODUCT_IN",request,()->productIns.completeFromIssue(source,null)));
        assertThat(num("select count(*) from production_completion")+num("select count(*) from production_material_issue where red_source_bill_id is not null and status='AUDITED'")).isOne();
    }

    @Test void redAuditAgainstReturn() throws Exception {
        productionFixture();
        db.update("update production_task_material_snapshot set unit_qty=1,required_qty=1");
        var first=new MaterialIssueAppService.IssueLineRequest(1,1,"P",W,ONE,null);
        var second=new MaterialIssueAppService.IssueLineRequest(2,2,"Q",W,ONE,null);
        var source=no(issues.saveDraft(new MaterialIssueAppService.IssueDraftRequest(null,"TASK",W,null,List.of(first,second))));
        issues.audit(source);
        String line=str("select id::text from production_material_issue_line where line_no=1");

        var draft=new MaterialReturnAppService.ReturnDraftRequest(null,source,LocalDate.now(),null,
            List.of(new MaterialReturnAppService.ReturnLineRequest(line,"P",W,ONE,null)));
        var request=json.<ObjectNode>valueToTree(draft).put("requestId",UUID.randomUUID().toString());
        productionContenders(
            ()->redIssue(source),
            ()->productionWrites.execute("materialReturn",null,"SAVE",request,()->productionReturns.saveDraft(draft)));
        assertThat(num("select count(*) from production_material_return")+num("select count(*) from production_material_issue where red_source_bill_id is not null and status='AUDITED'")).isOne();
    }

    @Test void productionProgressRace() throws Exception {
        productionFixture();
        String bill=issueDraft();
        var target=new com.jdy.erp.shared.application.BillLifecycleService.BillLifecycleTarget(
            "production_task","production_task_material_snapshot","task_id","PRODUCTION","production_task");
        productionContenders(
            ()->productionWrites.execute("materialIssue",bill,"AUDIT",json.createObjectNode().put("expectedVersion",0),()->issues.audit(bill)),
            ()->productionWrites.execute("productionTask","TASK","CLOSE",json.createObjectNode().put("expectedVersion",0)
                .put("reason","关闭"),()->lifecycle.closeBill(target,"TASK","关闭")));
        assertThat(num("select version from production_task")).isOne();
        assertThat(num("select count(*) from production_task where close_status='CLOSED'")+
            num("select count(*) from production_material_issue where status='AUDITED'")).isOne();
    }

    @Test void productionFrozenAndClosed() {
        productionFixture();
        for (String state: List.of("frozen_status='FROZEN'","close_status='CLOSED',frozen_status='NORMAL'")) {
            db.update("update production_task set "+state);
            unchanged(()->productionWrites.execute("productionTask","TASK","REVERSE",
                json.createObjectNode().put("expectedVersion",0).put("reason","纠错"),Map::of));
        }
    }

    List<String> snapshot() {
        var rows = new ArrayList<String>();
        noFinance();
        for (var table : List.of("inv_stock_txn", "inv_stock_balance", "sys_operation_log", "sales_out", "sales_out_line",
                "sales_order", "sales_order_line", "delivery_notice", "delivery_notice_line", "sales_return", "sales_return_line",
                "purchase_order", "purchase_order_line", "purchase_in", "purchase_in_line", "purchase_return", "purchase_return_line",
                "production_material_issue", "production_material_issue_line", "production_task")) {
            rows.add(str("select coalesce(jsonb_agg(t order by id)::text, '[]') from " + table + " t"));
        }
        return rows;
    }

    void unchanged(Runnable action) {
        var before = snapshot();
        conflict(action);
        assertThat(snapshot()).isEqualTo(before);
    }

    String refund(String source) {
        var line = new PurchaseReturnAppService.PurchaseReturnLineRequest(null, "P", W, source, 1, TEN, ONE, ZERO, null);
        return no(refunds.saveDraft(new PurchaseReturnAppService.PurchaseReturnDraftRequest(null, "S", DATE, null, null, null, List.of(line))));
    }

    @Test
    void purchaseQuotaAndShortage() {
        var line = new PurchaseInAppService.PurchaseInLineRequest(null, "P", W, null, null, TEN, ONE, ZERO, null);
        var bill = no(receipts.saveDraft(new PurchaseInAppService.PurchaseInDraftRequest(null, null, "S", DATE, null, null, "CNY", null, List.of(line))));
        receipts.audit(bill);
        var one = refund(bill);
        var two = refund(bill);
        refunds.audit(one);
        unchanged(() -> refunds.audit(two));
        refunds.reverse(one);
        stock.post(cmd(num("select version from inv_stock_balance where qty_on_hand=20"), -12));
        unchanged(() -> refunds.audit(two));
        balance(8, 0);
    }

    String salesReturn(String bill) {
        var line = new SalesReturnAppService.SalesReturnLineRequest(bill, 1, ONE, null);
        returns.saveDraft(new SalesReturnAppService.SalesReturnDraftRequest(null, null, DATE, null, List.of(line)));
        return str("select bill_no from sales_return");
    }

    @Test
    void zeroReceivablesReturn() {
        var bill = sale();
        int initial = facts();
        var ret = salesReturn(bill);
        assertThat(facts()).isEqualTo(initial);
        returns.audit(ret);
        balance(10, 9);
        unchanged(() -> salesReturn(bill));
        returns.reverse(ret);
        balance(9, 9);
        noFinance();
    }

    @Autowired BillLifecycleService lifecycle;
    @Autowired MasterDataController masters;

    @Test
    void historicalChainAndForeignId() {
        var bill = sale();
        var ret = salesReturn(bill);
        var product = str("select id from md_product where code='P'");
        var order = str("select bill_no from sales_order");
        var notice = str("select bill_no from delivery_notice");
        noFinance();
        tenant();
        var clean = saleDraft();
        assertThat(clean).isEqualTo(bill);
        var before = snapshot();
        long v = num("select version from sales_out");
        assertThatThrownBy(() -> outs.saveDraft(draft(clean, v, "foreign", order, notice, product)))
            .isInstanceOf(ResponseStatusException.class);
        assertThat(snapshot()).isEqualTo(before);
        outs.audit(clean);
        balance(9, 9);
        outs.reverse(clean);
        balance(10, 10);
    }

    @Autowired @Qualifier("tenantTransactionManager")
    PlatformTransactionManager tenantTransactions;

    @Autowired CashTransferAppService transfers;
    @Autowired com.jdy.erp.reports.api.DocumentOutputController output;

    List<String> cashAccounts() {
        db.update("""
            insert into md_financial_account(code,name,account_type,audit_status)
            values ('A','A','CASH','AUDITED'),('B','B','CASH','AUDITED')
            """);
        return db.queryForList("select id::text from md_financial_account order by id", String.class);
    }

    String transferDraft(List<String> ids) {
        return no(transfers.saveDraft(new CashTransferAppService.CashTransferDraftRequest(
            null, DATE, ids.getFirst(), ids.getLast(), ONE, null, null)));
    }

    CashTransferAppService.CashTransferDraftRequest editTransfer(String bill,List<String> ids,JsonNode version) {
        return new CashTransferAppService.CashTransferDraftRequest(
            bill, DATE, ids.getFirst(), ids.getLast(), valueOf(2), null, version);
    }

    @Test
    void transferStale() {
        var ids = cashAccounts();
        var bill = transferDraft(ids);
        transfers.saveDraft(editTransfer(bill, ids, IntNode.valueOf(0)));
        conflict(() -> transfers.saveDraft(editTransfer(bill, ids.reversed(), IntNode.valueOf(0))));
        conflict(() -> transfers.saveDraft(editTransfer(bill, ids.reversed(), null)));
        assertThat(str("select source_account_id::text from cash_transfer")).isEqualTo(ids.getFirst());
    }

    // Hold the first resource until the other transaction actually queues behind it.
    void transferRace(String firstLock, Runnable first, java.util.function.Consumer<org.springframework.transaction.TransactionStatus> second) throws Exception {
        var ready = new CountDownLatch(1);
        var otherPid = new CompletableFuture<Integer>();
        var tx = new TransactionTemplate(tenantTransactions);
        var results = race(() -> tx.executeWithoutResult(s -> {
            int pid = num("select pg_backend_pid()");
            db.queryForList(firstLock);
            ready.countDown();
            long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(8);
            int other = otherPid.orTimeout(5, TimeUnit.SECONDS).join();
            assertThat(other).isNotEqualTo(pid);
            while (!db.queryForObject("select pg_backend_pid() = any(pg_blocking_pids(?))", Boolean.class, other)) {
                if (System.nanoTime() > deadline) throw new AssertionError("No lock wait");
                try { Thread.sleep(10); } catch (InterruptedException e) { throw new AssertionError(e); }
            }
            first.run();
        }), () -> tx.executeWithoutResult(s -> {
            otherPid.complete(num("select pg_backend_pid()"));
            try { assertThat(ready.await(5, TimeUnit.SECONDS)).isTrue(); }
            catch (InterruptedException e) { throw new AssertionError(e); }
            second.accept(s);
        }));
        assertThat(results).containsExactly(200, 200);
    }

    @Test
    void transferOpposite() throws Exception {
        var ids = cashAccounts();
        var a = transferDraft(ids);
        var b = no(transfers.saveDraft(editTransfer(null, ids.reversed(), null)));
        transferRace("select id from md_financial_account order by id limit 1 for update",
            () -> transfers.audit(a, IntNode.valueOf(0)), s -> transfers.audit(b, IntNode.valueOf(0)));
        assertThat(num("select count(*) from cash_transfer_fact")).isEqualTo(4);
        assertThat(num("select count(*) from cash_transfer where status='AUDITED' and version=1")).isEqualTo(2);
        assertThat(db.queryForList("select sum(amount_delta) from cash_transfer_fact group by account_id order by account_id", Integer.class))
            .containsExactly(1,-1);
        assertThat(num("select deadlocks from pg_stat_database where datname=current_database()")).isZero();
    }

    @Test
    void sameVersionTransferWriters() throws Exception {
        var ids = cashAccounts();
        var bill = transferDraft(ids);
        var edit = editTransfer(bill, ids, IntNode.valueOf(0));
        String lock = "select id from cash_transfer for update";
        transferRace(lock, () -> transfers.saveDraft(edit), tx -> {
            conflict(() -> transfers.saveDraft(edit));
            tx.setRollbackOnly();
        });
        assertThat(num("select count(*) from cash_transfer where version=1 and amount=2 and status='DRAFT'")).isOne();
        assertThat(num("select count(*) from cash_transfer_fact")).isZero();
        transferRace(lock, () -> transfers.audit(bill, IntNode.valueOf(1)), tx -> {
            conflict(() -> transfers.audit(bill, IntNode.valueOf(1)));
            tx.setRollbackOnly();
        });
        assertThat(num("select count(*) from cash_transfer where version=2 and amount=2 and status='AUDITED'")).isOne();
        assertThat(num("select count(*) from cash_transfer_fact")).isEqualTo(2);
        assertThat(num("select deadlocks from pg_stat_database where datname=current_database()")).isZero();
    }

    @Test
    void transferSaveAudit() throws Exception {
        var ids = cashAccounts();
        var bill = transferDraft(ids);
        int version = num("select version from cash_transfer");
        transferRace("select id from cash_transfer for update", () -> transfers.audit(bill, IntNode.valueOf(0)), s -> {
            conflict(() -> transfers.saveDraft(editTransfer(bill, ids, IntNode.valueOf(version))));
            s.setRollbackOnly();
        });
        assertThat(num("select count(*) from cash_transfer_fact")).isEqualTo(2);
        assertThat(num("select count(*) from cash_transfer where amount=1 and status='AUDITED' and version=1")).isOne();
        assertThat(num("select deadlocks from pg_stat_database where datname=current_database()")).isZero();
    }

    @Test
    void printTemplateBySessionRole() {
        db.update("""
            insert into sys_print_template(document_type,template_code,template_name,company_name,role_code,is_default)
            values ('sales-order','ADM','Admin','','ADMIN',true),('sales-order','BIZ','Business','','SALES',true)
            """);
        for (var entry : Map.of("ADMIN","ADM","SALES","BIZ","OTHER","STANDARD").entrySet()) {
            when(session.currentRoleCode()).thenReturn(entry.getKey());
            assertThat(output.printTemplateConfig("sales-order")).containsEntry("templateCode", entry.getValue());
            assertThat(output.printTemplates().stream().filter(row -> "sales-order".equals(row.get("documentType")))
                .findFirst().orElseThrow()).containsEntry("templateCode", entry.getValue());
        }
        when(session.currentRoleCode()).thenReturn("OTHER");
        db.update("update sys_print_template set enabled=false where document_type='sales-order' and role_code is null");
        assertThat(output.printTemplateConfig("sales-order")).containsEntry("templateCode", "STANDARD");
        assertThat(output.printTemplates()).noneMatch(row -> "sales-order".equals(row.get("documentType")));
    }

    @Autowired StubListSeedRowsProvider provider;
    @Autowired ListQueryService lists;
    @Autowired CurrentPermissionService permissions;
    @Autowired ReportQueryController reports;
    @Autowired RequestMappingHandlerMapping requestMappingHandlerMapping;

    @Test
    void cutAndTransfer() throws Exception {
        assertThat(requestMappingHandlerMapping.getHandlerMethods().keySet()).noneMatch(mapping ->
            mapping.getPatternValues().stream().anyMatch(path -> path.startsWith("/api/finance/")));
        var mvc = MockMvcBuilders.standaloneSetup(reports).build();
        for (var key : List.of("receivable-detail", "receivable-summary", "payable-detail", "payable-summary")) {
            for (var suffix : List.of("", "/export.csv")) {
                mvc.perform(MockMvcRequestBuilders.get("/api/reports/"+key+suffix))
                    .andExpect(MockMvcResultMatchers.status().isGone());
            }
        }
        assertThat(permissions.hasPermission("finance.settle")).isFalse();
        assertThat(permissions.hasPermission("finance.report.view")).isFalse();
        for (var key : List.of("receivable-list", "ar-receivable-list", "payable-list", "ap-payable-list",
                "ar-receipt-form-list", "ap-payment-form-list", "receipt-form-list", "payment-form-list")) {
            var request = new ListQueryRequest(key, "", "", 1, 10, "header", "", "", "", "", "", "", "", "", "", "", "", false);
            assertThatThrownBy(() -> lists.query(request, provider)).isInstanceOfSatisfying(ResponseStatusException.class,
                e -> assertThat(e.getStatusCode().value()).isEqualTo(404));
        }
        db.update("""
            insert into md_financial_account(code, name, account_type, audit_status)
            values ('A', 'A', 'CASH', 'AUDITED'), ('B', 'B', 'CASH', 'AUDITED')
            """);
        var accounts = provider.seedRows("financial-account-settlement-selector", "header", 10);
        assertThat(accounts).hasSize(2);
        var bill = no(transfers.saveDraft(new CashTransferAppService.CashTransferDraftRequest(
            null, DATE, accounts.getFirst().get("id").toString(), accounts.getLast().get("id").toString(), ONE, null, null)));
        assertThat(num("select count(*) from cash_transfer_fact")).isZero();
        transfers.audit(bill, IntNode.valueOf(0));
        assertTransfer("AUDITED", "AUDIT", -1, 2);
        transfers.reverse(bill, IntNode.valueOf(1));
        assertTransfer("DRAFT", "REVERSE", 1, 4);
        assertThat(num("""
            select count(*) from (select account_id from cash_transfer_fact
            group by account_id having sum(amount_delta)=0 and count(*)=2) settled
            """)).isEqualTo(2);
        conflict(() -> masters.reverseAudit("product", "P"));
    }

    void assertTransfer(String status, String action, int sourceDelta, int factCount) {
        assertThat(str("select status from cash_transfer")).isEqualTo(status);
        assertThat(num("select count(*) from cash_transfer_fact")).isEqualTo(factCount);
        assertThat(db.queryForList("""
            select a.code from cash_transfer_fact f
            join cash_transfer t on t.id=f.cash_transfer_id and t.version=f.posting_version
            join md_financial_account a on a.id=f.account_id
            where f.posting_action=? and f.currency=t.currency and t.amount=1
              and ((a.id=t.source_account_id and f.amount_delta=?) or
                   (a.id=t.target_account_id and f.amount_delta=?))
            order by a.code
            """, String.class, action, sourceDelta, -sourceDelta)).containsExactly("A", "B");
    }
}
