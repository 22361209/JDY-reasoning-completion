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
abstract class RebuildFixture {
    @Autowired com.jdy.erp.system.tenant.TenantJdbc db;
    @Autowired com.jdy.erp.system.tenant.AccountLifecycle nativeLifecycle;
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
    @MockitoBean CurrentSessionService session;
    @org.springframework.test.context.bean.override.mockito.MockitoSpyBean
    com.jdy.erp.shared.application.OperationLogService productionLogs;

    static final String W = "CK-001", DATE = LocalDate.now().toString();
    static final List<String> FINANCE = List.of("ar_receivable", "ar_receipt", "ar_receipt_fund_line",
        "ar_receipt_allocation", "ap_payable", "ap_payment", "ap_payment_fund_line",
        "ap_payment_allocation", "sales_return_finance_allocation");
    Map<String, Object> firstTenant;

    final String user = "m1_" + UUID.randomUUID();
    void login() {
        var request = new MockHttpServletRequest();
        request.getSession(true).setAttribute(CurrentSessionService.SESSION_USERNAME, user);
        RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(request));
    }

    @BeforeEach
    void setup() {
        login();
        registry.update("insert into sys_user(username, display_name, password_hash) values (?, 'M1', ?)", user, FixturePasswordHash.forMockSession());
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
        if (firstTenant == null) firstTenant = info;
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
        var info = firstTenant;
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

    SalesOutAppService.SalesOutDraftRequest draft(String bill, Long version, String remark, String order, String notice, String id) {
        var line = new SalesOutAppService.SalesOutLineRequest(id, "P", W, order, order==null?null:1, notice, notice==null?null:1,
            ONE, ONE, ZERO, null, null, null, null);
        return new SalesOutAppService.SalesOutDraftRequest(bill, order, "C", DATE, null, null, remark, "CNY", List.of(line), version);
    }

    Map<String, Object> saveOrder(String bill, JsonNode expected, int qty) {
        var line = new SalesOrderAppService.SalesOrderLineRequest(null, "P", W, null, null,
            valueOf(qty), ONE, ZERO, null, null, null, null);
        return orders.saveDraft(new SalesOrderAppService.SalesOrderDraftRequest(
            bill, "C", DATE, null, null, "qty" + qty, "CNY", List.of(line), expected));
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

    @Autowired com.jdy.erp.production.api.ProductionController productionApi;
    @Autowired com.jdy.erp.system.api.ListStubController listApi;

    void weighingFixture() {
        productionFixture();
        db.update("update inv_stock_balance set qty_on_hand=100,qty_available=100");
        db.update("update production_task set qty=100,department_code='CY'");
        db.update("delete from production_task_material_snapshot where line_no=2");
        db.update("""
            update production_task_material_snapshot set unit_qty=0.3755,required_qty=37.55,
                issue_warehouse_id=(select warehouse_id from production_task),issue_warehouse_code_snapshot='CK-001'
            """);
    }

    MaterialIssueAppService.IssueDraftRequest weighing(String qty,String reason,String limit) {
        var line=new MaterialIssueAppService.IssueLineRequest(1,1,"P",W,new BigDecimal(qty),null,"　0045A　","PCS");
        return new MaterialIssueAppService.IssueDraftRequest(null,"TASK",W,null,List.of(line),
            limit==null?"MANUAL":"SUPPLEMENT",reason,limit);
    }

    String returnLeftover(String source,String qty) {
        String line=db.queryForObject("""
            select l.id::text from production_material_issue_line l join production_material_issue i on l.issue_id=i.id
            where i.bill_no=?
            """,String.class,source);
        return no(productionReturns.saveDraft(new MaterialReturnAppService.ReturnDraftRequest(null,source,LocalDate.now(),null,
            List.of(new MaterialReturnAppService.ReturnLineRequest(line,"P",W,new BigDecimal(qty),null)))));
    }

    void materialBalance(String net,String consumed) {
        assertThat(db.queryForObject("select issued_qty from production_task_material_snapshot",BigDecimal.class)).isEqualByComparingTo(net);
        assertThat(db.queryForObject("select reconciled_qty from production_task_material_snapshot",BigDecimal.class)).isEqualByComparingTo(consumed);
    }

    ObjectNode weldRequest(String task,String good,String scrap) {
        var body=json.createObjectNode().put("sourceOrderNo",task).put("requestId",UUID.randomUUID().toString());
        body.putArray("lines").addObject().put("productCode","R").put("warehouseCode",W)
            .put("qty",good).put("scrapQty",scrap).put("scrapReason","焊损");
        return body;
    }

    void weldPlan() {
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

    @Autowired com.jdy.erp.outsourcing.application.OutsourcingDocumentAppService workshop;
    static final com.jdy.erp.shared.application.BillLifecycleService.BillLifecycleTarget TASK_TARGET=
        new com.jdy.erp.shared.application.BillLifecycleService.BillLifecycleTarget(
            "production_task","production_task_material_snapshot","task_id","PRODUCTION","production_task");

    void closeTask(String task) {
        productionWrites.execute("productionTask",task,"CLOSE",json.createObjectNode()
            .put("expectedVersion",db.queryForObject("select version from production_task where bill_no=?",Long.class,task))
            .put("reason","余料已清，短关"),()->lifecycle.closeBill(TASK_TARGET,task,"余料已清，短关"));
    }

    void weldRace(boolean outsourceFirst) throws Exception {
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

    String lossBill(String issue,String amount,boolean stockIn) {
        var line=db.queryForObject("select l.id::text from production_material_issue_line l join production_material_issue h on h.id=l.issue_id where h.bill_no=?",String.class,issue);
        return no(productionScraps.saveDraft(new MaterialScrapAppService.ScrapDraftRequest(null,issue,LocalDate.now(),"PRODUCTION_SCRAP",
            List.of(new MaterialScrapAppService.ScrapLineRequest(line,new BigDecimal(amount),"焊损",ZERO,stockIn,stockIn?W:null)))));
    }

    void assertStatus(int expected,Runnable call) {
        assertThatThrownBy(call::run).isInstanceOfSatisfying(ResponseStatusException.class,
            e->assertThat(e.getStatusCode().value()).isEqualTo(expected));
    }

    void assertListField(String key,String view,String field,String value,int total) throws Exception {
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

    void productionFixture() {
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

    void retainFacts(String type,String table,String number,ObjectNode request,Runnable reAudit) {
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

    String issueDraft() {
        var first=new MaterialIssueAppService.IssueLineRequest(1,1,"P",W,ONE,null);
        var second=new MaterialIssueAppService.IssueLineRequest(2,2,"Q",W,ONE,null);
        return no(issues.saveDraft(new MaterialIssueAppService.IssueDraftRequest(null,"TASK",W,null,List.of(first,second))));
    }

    List<String> productionState() {
        var all=snapshot();
        for (var table:db.queryForList("select tablename from pg_tables where schemaname='public' and (tablename like 'production_%' or tablename='document_number_sequence') order by tablename",String.class))
            all.add(str("select coalesce(jsonb_agg(t order by to_jsonb(t)::text)::text,'[]') from "+table+" t"));
        return all;
    }

    void productionContenders(Runnable left,Runnable right) throws Exception {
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

    void redIssue(String source) {
        var red=no(productionWrites.execute("materialIssue",source,"RED_REVERSE",json.createObjectNode()
            .put("expectedVersion",num("select version from production_material_issue where red_source_bill_id is null"))
            .put("requestId",UUID.randomUUID().toString()).put("reason","冲销"),
            ()->issues.redReverse(source,new MaterialIssueAppService.RedReverseRequest(null))));
        productionWrites.execute("materialIssue",red,"AUDIT",json.createObjectNode().put("expectedVersion",0),()->issues.audit(red));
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

    String salesReturn(String bill) {
        var line = new SalesReturnAppService.SalesReturnLineRequest(bill, 1, ONE, null);
        returns.saveDraft(new SalesReturnAppService.SalesReturnDraftRequest(null, null, DATE, null, List.of(line)));
        return str("select bill_no from sales_return");
    }

    @Autowired BillLifecycleService lifecycle;
    @Autowired MasterDataController masters;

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

    @Autowired StubListSeedRowsProvider provider;
    @Autowired ListQueryService lists;
    @Autowired CurrentPermissionService permissions;
    @Autowired ReportQueryController reports;
    @Autowired RequestMappingHandlerMapping requestMappingHandlerMapping;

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
