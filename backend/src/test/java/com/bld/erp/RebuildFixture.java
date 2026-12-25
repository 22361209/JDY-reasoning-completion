package com.bld.erp;

import com.bld.erp.production.application.MaterialIssueAppService;
import com.bld.erp.shared.application.PostingPipeline;
import com.bld.erp.system.application.list.ListQueryRequest;
import com.bld.erp.system.application.list.ListQueryService;
import com.bld.erp.system.application.list.StubListSeedRowsProvider;
import com.bld.erp.system.security.*;
import com.bld.erp.system.tenant.*;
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
import static java.math.BigDecimal.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.when;

@SpringBootTest(properties = "spring.datasource.url=${BLD_DB_URL}")
abstract class RebuildFixture {
    @Autowired com.bld.erp.system.tenant.TenantJdbc db;
    @Autowired com.bld.erp.system.tenant.AccountLifecycle nativeLifecycle;
    @Autowired @Qualifier("platformJdbcTemplate")
    com.bld.erp.system.tenant.PlatformJdbc registry;

    @Autowired @Qualifier("platformTransactionManager")
    PlatformTransactionManager platform;

    @Autowired TenantDataScopeService scopes;

    @org.springframework.test.context.bean.override.mockito.MockitoSpyBean PostingPipeline pipeline;

    @Autowired MaterialIssueAppService issues;
    @Autowired com.fasterxml.jackson.databind.ObjectMapper json;
    @Autowired @Qualifier("tenantTransactionManager") PlatformTransactionManager productionTx;

    @MockitoBean CurrentSessionService session;

    @org.springframework.test.context.bean.override.mockito.MockitoSpyBean
    com.bld.erp.shared.application.OperationLogService productionLogs;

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

    void checkListField(ListQueryService lists, StubListSeedRowsProvider provider,
                        com.bld.erp.system.api.ListStubController listApi,
                        String key, String view, String field, String value, int total) throws Exception {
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

}
