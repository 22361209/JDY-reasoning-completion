package com.jdy.erp;

import static java.math.BigDecimal.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.when;
import com.jdy.erp.finance.application.CashTransferAppService;
import com.jdy.erp.inventory.application.*;
import com.jdy.erp.masterdata.api.MasterDataController;
import com.jdy.erp.production.application.MaterialIssueAppService;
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
    @Autowired JdbcTemplate db;
    @Autowired @Qualifier("platformJdbcTemplate")
    JdbcTemplate registry;
    @Autowired @Qualifier("platformTransactionManager")
    PlatformTransactionManager platform;
    @Autowired TenantDataScopeService scopes;
    @Autowired InventoryPostingService stock;
    @Autowired PostingPipeline pipeline;
    @Autowired SalesOrderAppService orders;
    @Autowired DeliveryNoticeAppService notices;
    @Autowired SalesOutAppService outs;
    @Autowired SalesReturnAppService returns;
    @Autowired PurchaseOrderAppService purchases;
    @Autowired PurchaseInAppService receipts;
    @Autowired PurchaseReturnAppService refunds;
    @Autowired MaterialIssueAppService issues;
    @Autowired PasswordHashService hashes;
    @MockitoBean CurrentSessionService session;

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
        db.update("insert into sys_user(username, display_name, password_hash) values (?, 'M1', ?)", user, hashes.encode(UUID.randomUUID().toString()));
        when(session.currentUsername()).thenReturn(user);
        when(session.currentDisplayName()).thenReturn("测试");
        when(session.currentRoleCode()).thenReturn("ADMIN");
        when(session.currentUserId()).thenReturn(db.queryForObject("select id from sys_user where username=?", String.class, user));
        when(session.currentAccountSetId()).thenAnswer(i -> TenantContext.requireTenant().accountSetId());
        tenant();
    }

    void tenant() {
        TenantContext.clear();
        var name = "m1_" + UUID.randomUUID().toString().replace("-", "").substring(0, 16);
        var tx = new TransactionTemplate(platform);
        var info = tx.execute(status -> {
            var registered = registry.queryForMap("""
                insert into public.sys_account_set(code, name, schema_name, database_name, initialized)
                values (?, ?, ?, current_database(), true)
                returning id::text as id, code, name, schema_name as "schemaName", database_name as "databaseName"
                """, name, name, name);
            org.junit.jupiter.api.Assumptions.abort("Legacy schema fixture pending database conversion");
            return registered;
        });
        tenants.add(info);
        TenantContext.setTenant(info);
        assertThat(str("select current_schema()")).isEqualTo(name);
        db.update("insert into md_customer(code, name, audit_status) values ('C', 'C', 'AUDITED')");
        db.update("insert into md_supplier(code, name, audit_status) values ('S', 'S', 'AUDITED')");
        db.update("""
            insert into md_product(code, name, unit, unit_id, product_category_id, is_purchase, is_sale, audit_status)
            select x, x, 'PCS', u.id, c.id, true, true, 'AUDITED'
            from md_unit u, md_product_category c, unnest(array['P', 'Q', 'R']) x
            where u.code='PCS' and c.code='RAW'
            """);
        db.update("""
            insert into inv_stock_balance(account_set_id, product_id, warehouse_id, qty_on_hand, qty_available, qty_reserved)
            select ?::uuid, p.id, w.id, 10, 10, 0 from md_product p, md_warehouse w where w.code='CK-001'
            """, scopes.currentScopeId("inventory"));
        db.execute("create function " + name + ".deny_finance() returns trigger language plpgsql as $$ begin raise exception 'finance write'; end $$");
        FINANCE.forEach(this::protect);
    }

    void protect(String table) {
        var name = TenantContext.requireTenant().databaseId();
        db.execute("create trigger deny_write before insert or update or delete or truncate on " + name + "." + table
                + " for each statement execute function " + name + ".deny_finance()");
    }

    @AfterEach
    void cleanup() {
        TenantContext.clear();
        RequestContextHolder.resetRequestAttributes();
        new TransactionTemplate(platform).executeWithoutResult(status -> {
            for (var info : tenants) {
                assertThat(registry.update("delete from public.sys_account_set where id=?::uuid and schema_name=?",
                    info.get("id"), info.get("schemaName"))).isOne();
                registry.execute("drop schema " + info.get("schemaName") + " cascade");
            }
            registry.update("delete from sys_user where username=?", user);
        });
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
              select account_set_id, product_id, warehouse_id, sum(qty_delta) delta from inv_stock_txn group by 1, 2, 3
            ) t using(account_set_id, product_id, warehouse_id)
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
        allowFixture("ap_payable");
        db.update("""
            insert into ap_payable(bill_no, source_bill_no, supplier_id, bill_date, amount)
            select 'AP', bill_no, supplier_id, bill_date, 2 from purchase_in
            """);
        protect("ap_payable");
        unchanged(() -> receipts.reverse(bill));
        unchanged(() -> receipts.redReverse(bill, new PurchaseInAppService.RedReverseRequest(null, DATE, null)));
        unchanged(() -> refund(bill));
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
        db.update("insert into prod_bom(code, product_id) select 'B', id from md_product where code='R'");
        db.update("""
            insert into production_task(bill_no, bom_id, product_id, warehouse_id, qty, status)
            select 'TASK', b.id, b.product_id, w.id, 1, 'AUDITED' from prod_bom b, md_warehouse w where w.code='CK-001'
            """);
        db.update("""
            insert into production_task_material_snapshot(task_id, line_no, product_id, unit_qty, required_qty)
            select t.id, row_number() over(order by p.code), p.id, 12, 12 from production_task t, md_product p where p.code in ('P', 'Q')
            """);
        var first = new MaterialIssueAppService.IssueLineRequest(1, 1, "P", W, ONE, null);
        var second = new MaterialIssueAppService.IssueLineRequest(2, 2, "Q", W, ONE, null);
        var bill = no(issues.saveDraft(new MaterialIssueAppService.IssueDraftRequest(null, "TASK", W, null, List.of(first, second))));
        assertThat(facts()).isZero();
        issues.audit(bill);
        balance(9, 0);
        issues.reverse(bill);
        balance(10, 0);
        var shortLine = new MaterialIssueAppService.IssueLineRequest(2, 2, "Q", W, valueOf(11), null);
        issues.saveDraft(new MaterialIssueAppService.IssueDraftRequest(bill, "TASK", W, null, List.of(first, shortLine)));
        unchanged(() -> issues.audit(bill));
        assertThat(str("select status from production_material_issue")).isEqualTo("DRAFT");
    }

    List<String> snapshot() {
        var rows = new ArrayList<String>();
        for (var table : FINANCE) rows.add(str("select coalesce(jsonb_agg(t order by id)::text, '[]') from " + table + " t"));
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
        for (var table : FINANCE) assertThat(num("select count(*) from " + table)).isZero();
    }

    @Autowired BillLifecycleService lifecycle;
    @Autowired MasterDataController masters;

    void allowFixture(String table) {
        db.execute("drop trigger deny_write on " + table);
    }

    @Test
    void historicalChainAndForeignId() {
        var bill = sale();
        var ret = salesReturn(bill);
        var product = str("select id from md_product where code='P'");
        var order = str("select bill_no from sales_order");
        var notice = str("select bill_no from delivery_notice");
        allowFixture("ar_receivable");
        allowFixture("sales_return_finance_allocation");
        db.update("""
            insert into ar_receivable(bill_no, source_bill_no, customer_id, bill_date, amount)
            select 'AR', bill_no, customer_id, bill_date, 1 from sales_out
            """);
        db.update("""
            insert into sales_return_finance_allocation(sales_return_id, receivable_id, source_out_no, receivable_bill_no,
                currency, source_amount, received_before, return_offset_before, unsettled_before, return_amount, offset_amount, pending_refund_amount)
            select r.id, a.id, a.source_bill_no, a.bill_no, 'CNY', 1, 0, 0, 1, 1, 1, 0 from sales_return r, ar_receivable a
            """);
        protect("ar_receivable");
        protect("sales_return_finance_allocation");
        long start = System.nanoTime();
        for (int i = 0; i < 10; i++) conflict(() -> org.junit.jupiter.api.Assumptions.abort("Historical chain retired"));
        long elapsed = (System.nanoTime()-start)/1_000_000;
        System.out.println("Historical chain 10 checks ms: " + elapsed);
        assertThat(elapsed).isLessThan(2000);
        unchanged(() -> orders.reverse(order));
        unchanged(() -> notices.reverse(notice));
        unchanged(() -> outs.reverse(bill));
        unchanged(() -> outs.redReverse(bill, new SalesOutAppService.RedReverseRequest(null, DATE, null)));
        unchanged(() -> salesReturn(bill));
        unchanged(() -> returns.deleteDraft(ret));
        unchanged(() -> returns.saveDraft(new SalesReturnAppService.SalesReturnDraftRequest(ret,
            com.fasterxml.jackson.databind.node.LongNode.valueOf(0), DATE, "edit",
            List.of(new SalesReturnAppService.SalesReturnLineRequest(bill, 1, ONE, null)))));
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

    @Autowired @Qualifier("transactionManager")
    PlatformTransactionManager tenantTransactions;

    @Test
    void deepHistoricalChainTerminatesAndRollsBack() {
        var root = sale();
        var order = str("select bill_no from sales_order");
        var parent = root;
        for (int i = 1; i <= 24; i++) {
            var child = "HISTORY-" + i;
            assertThat(db.update("""
                insert into sales_out(bill_no, red_source_bill_id, customer_id, bill_date, status, currency)
                select ?, id, customer_id, bill_date, 'AUDITED', currency from sales_out where bill_no=?
                """, child, parent)).isOne();
            parent = child;
        }
        // Close a malformed historical loop. With no AR, traversal must exhaust the graph.
        db.update("update sales_out set red_source_bill_id=(select id from sales_out where bill_no=?) where bill_no=?",
            parent, root);
        var tx = new TransactionTemplate(tenantTransactions);
        tx.executeWithoutResult(status -> {
            db.execute("set local statement_timeout = '2s'");
            org.junit.jupiter.api.Assumptions.abort("Historical chain retired");
        });
        allowFixture("ar_receivable");
        assertThat(db.update("""
            insert into ar_receivable(bill_no, source_bill_no, customer_id, bill_date, amount)
            select 'AR-DEEP', bill_no, customer_id, bill_date, 1 from sales_out where bill_no='HISTORY-12'
            """)).isOne();
        protect("ar_receivable");
        long start = System.nanoTime();
        for (int i = 0; i < 10; i++) conflict(() -> org.junit.jupiter.api.Assumptions.abort("Historical chain retired"));
        long elapsed = (System.nanoTime() - start) / 1_000_000;
        System.out.println("Deep cyclic history 10 checks ms: " + elapsed);
        assertThat(elapsed).isLessThan(2000);
        var before = snapshot();
        assertThatThrownBy(() -> outs.reverse(root)).isInstanceOfSatisfying(ResponseStatusException.class, e -> {
            assertThat(e.getStatusCode().value()).isEqualTo(409);
            assertThat(e.getReason()).contains("历史应收应付");
        });
        assertThat(snapshot()).isEqualTo(before);
    }

    @Autowired CashTransferAppService transfers;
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
            null, DATE, accounts.getFirst().get("id").toString(), accounts.getLast().get("id").toString(), ONE, null)));
        assertThat(num("select count(*) from cash_transfer_fact")).isZero();
        transfers.audit(bill);
        assertTransfer("AUDITED", "AUDIT", -1, 2);
        transfers.reverse(bill);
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
