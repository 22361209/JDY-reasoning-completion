package com.jdy.erp.production.application;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.when;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.*;
import java.util.concurrent.*;
import com.jdy.erp.production.application.MaterialReturnAppService.ReturnDraftRequest;
import com.jdy.erp.production.application.MaterialReturnAppService.ReturnLineRequest;
import com.jdy.erp.shared.api.BillLifecycleController;
import com.jdy.erp.shared.application.BillLifecycleService.VoidRequest;
import com.jdy.erp.system.application.AccountSetManagementService;
import com.jdy.erp.system.security.CurrentSessionService;
import com.jdy.erp.system.tenant.TenantContext;
import com.jdy.erp.testsupport.IsolatedAdminFixture;
import com.jdy.erp.system.tenant.TenantDataSourceRegistry;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.*;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.web.context.request.*;
import org.springframework.web.server.ResponseStatusException;

/** Real tenant schemas and issue/return posting transactions; only login identity is mocked. */
@SpringBootTest
class MaterialReturnAppServiceIntegrationTest {
    @Autowired JdbcTemplate jdbc;
    @Autowired @Qualifier("platformJdbcTemplate") JdbcTemplate platform;
    @Autowired AccountSetManagementService accounts;
    @Autowired TenantDataSourceRegistry pools;
    @Autowired com.jdy.erp.system.tenant.TenantDataScopeService scopes;
    @Autowired MaterialReturnAppService returns;
    @Autowired com.jdy.erp.system.application.list.ListQueryService kitLists;
    @Autowired MaterialIssueAppService issues;
    @Autowired MaterialScrapAppService scraps;
    @Autowired BillLifecycleController lifecycle;
    @MockitoBean CurrentSessionService session;
    final List<Map<String,Object>> tenants=new ArrayList<>();
    Map<String,Object> tenant;
    String product, warehouse, task, issue, sourceLine;
    IsolatedAdminFixture.Identity identity;

    @BeforeEach void setUp() {
        identity=IsolatedAdminFixture.create(platform,"a200");
        requestActor();
        when(session.currentUsername()).thenReturn(identity.username());
        when(session.currentDisplayName()).thenReturn("A200 定向验收");
        when(session.currentRoleCode()).thenReturn("ADMIN");
        when(session.currentUserId()).thenReturn(identity.id());
        tenant=newTenant(); bind(tenant);
        var productId=jdbc.queryForObject("""
            INSERT INTO md_product(code,name,spec,unit,product_category_id,unit_id,enabled,audit_status)
            SELECT 'A200-MAT','A200材料','',u.code,c.id,u.id,TRUE,'AUDITED'
            FROM md_unit u CROSS JOIN md_product_category c WHERE u.code='PCS' AND c.code='RAW' RETURNING id::text
            """,String.class);
        product="A200-MAT"; warehouse="A200-SRC";
        var warehouseId=jdbc.queryForObject("INSERT INTO md_warehouse(code,name,warehouse_type,enabled,audit_status) VALUES (?,'A200原仓','GENERAL',TRUE,'AUDITED') RETURNING id::text",String.class,warehouse);
        var bom=jdbc.queryForObject("INSERT INTO prod_bom(code,product_id,qty,enabled,is_current,audit_status) VALUES ('A200-BOM',?::uuid,1,FALSE,FALSE,'AUDITED') RETURNING id::text",String.class,productId);
        var plan=jdbc.queryForObject("INSERT INTO production_plan(bill_no,bom_id,product_id,warehouse_id,planned_qty,department_code,status) VALUES ('A200-PLAN',?::uuid,?::uuid,?::uuid,5,'CY','AUDITED') RETURNING id::text",String.class,bom,productId,warehouseId);
        task=jdbc.queryForObject("INSERT INTO production_task(bill_no,bom_id,product_id,warehouse_id,qty,issued_qty,completed_qty,status,plan_id,department_code) VALUES ('A200-TASK',?::uuid,?::uuid,?::uuid,5,0,0,'AUDITED',?::uuid,'CY') RETURNING id::text",String.class,bom,productId,warehouseId,plan);
        jdbc.update("INSERT INTO production_task_material_snapshot(task_id,line_no,product_id,unit_qty,required_qty,issued_qty,issue_warehouse_id) VALUES (?::uuid,1,?::uuid,2,10,0,?::uuid)",task,productId,warehouseId);
        jdbc.update("INSERT INTO inv_stock_balance(account_set_id,product_id,warehouse_id,qty_on_hand,qty_available,qty_reserved) VALUES (?::uuid,?::uuid,?::uuid,50,50,0)",scopes.currentScopeId("inventory"),productId,warehouseId);
        issue=newIssue("10");
        sourceLine=jdbc.queryForObject("SELECT l.id::text FROM production_material_issue_line l JOIN production_material_issue i ON i.id=l.issue_id WHERE i.bill_no=?",String.class,issue);
        assertState("40","10","5",0);
    }

    @AfterEach void clean() {
        TenantContext.clear();RequestContextHolder.resetRequestAttributes();pools.close();
        for(var row:tenants) {
            var schema=String.valueOf(row.get("schemaName"));assertThat(schema).matches("tenant_a200[a-z0-9_]+" );
            platform.execute("DROP SCHEMA IF EXISTS \""+schema+"\" CASCADE");
            platform.update("DELETE FROM sys_operation_log WHERE target_id=?::uuid OR account_set_id=?::uuid",row.get("id"),row.get("id"));
            platform.update("DELETE FROM sys_user_account_set WHERE account_set_id=?::uuid",row.get("id"));
            platform.update("DELETE FROM sys_account_set WHERE id=?::uuid",row.get("id"));
        }
        IsolatedAdminFixture.remove(platform,identity);
    }
    MockHttpServletRequest actorRequest() {
        var request=new MockHttpServletRequest();request.getSession(true).setAttribute(CurrentSessionService.SESSION_USERNAME,identity.username());return request;
    }
    void requestActor() {RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(actorRequest()));}
    @SuppressWarnings("unchecked") Map<String,Object> newTenant() {
        var code="A200"+UUID.randomUUID().toString().replace("-","").substring(0,10);
        var row=(Map<String,Object>)accounts.createAccountSet(new AccountSetManagementService.AccountSetCreateRequest(code,code,"测试",null,null,null,null,"2026-09","2026-09")).get("accountSet");
        tenants.add(row);return row;
    }
    void bind(Map<String,Object> row) {
        TenantContext.setTenant(row);RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(actorRequest()));
        when(session.currentAccountSetId()).thenReturn(String.valueOf(row.get("id")));
        when(session.currentAccountSetCode()).thenReturn(String.valueOf(row.get("code")));
    }
    String newIssue(String qty) {
        var saved=issues.saveDraft(new MaterialIssueAppService.IssueDraftRequest(null,"A200-TASK",warehouse,List.of(new MaterialIssueAppService.IssueLineRequest(1,1,product,warehouse,new BigDecimal(qty)))));
        var bill=String.valueOf(saved.get("billNo"));issues.audit(bill);return bill;
    }
    ReturnLineRequest line(String qty) {return new ReturnLineRequest(sourceLine,product,warehouse,new BigDecimal(qty),"A200");}
    ReturnDraftRequest request(String bill,List<ReturnLineRequest> lines) {return new ReturnDraftRequest(bill,issue,LocalDate.now(),"A200",lines);}
    String draft(String qty) {return String.valueOf(returns.saveDraft(request(null,List.of(line(qty)))).get("billNo"));}
    BigDecimal number(String sql) {return jdbc.queryForObject(sql,BigDecimal.class);}
    void assertState(String stock,String material,String sets,int returnTxn) {
        assertThat(number("SELECT qty_on_hand FROM inv_stock_balance")).isEqualByComparingTo(stock);
        assertThat(number("SELECT issued_qty FROM production_task_material_snapshot")).isEqualByComparingTo(material);
        assertThat(number("SELECT issued_qty FROM production_task")).isEqualByComparingTo(sets);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM inv_stock_txn WHERE source_bill_type LIKE 'PRODUCTION_MATERIAL_RETURN%'",Integer.class)).isEqualTo(returnTxn);
    }
    void rejected(Runnable action) {assertThatThrownBy(action::run).isInstanceOf(ResponseStatusException.class);}
    @SuppressWarnings("unchecked") BigDecimal remaining() {return (BigDecimal)((List<Map<String,Object>>)returns.preview(issue).get("lines")).getFirst().get("remainingQty");}

    @Test void partialReturnIdempotencyAndReverseUseMaterialRatioAndExactTrace() {
        var bill=draft("3");assertThat(bill).startsWith("SCTL");assertState("40","10","5",0);
        returns.audit(bill);returns.audit(bill);assertState("43","7","3.5",1);assertThat(remaining()).isEqualByComparingTo("7");
        rejected(()->draft("8"));
        assertThat(jdbc.queryForObject("SELECT trace_quality FROM inv_stock_txn WHERE source_bill_type='PRODUCTION_MATERIAL_RETURN'",String.class)).isEqualTo("EXACT");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM inv_stock_txn t JOIN production_material_return_line l ON l.id=t.source_bill_line_id JOIN production_material_return r ON r.id=t.source_bill_id AND r.id=l.return_id WHERE t.qty_delta=3",Integer.class)).isEqualTo(1);
        returns.reverse(bill);assertState("40","10","5",2);assertThat(remaining()).isEqualByComparingTo("10");
        rejected(()->returns.deleteDraft(bill));
        lifecycle.voidBill("materialReturn",bill,new VoidRequest("验收作废",identity.username(),"mock-password"));
        assertThat(((Map<?,?>)returns.detail(bill).get("document")).get("status")).isEqualTo("VOID");
    }
    @Test void taskNetDemandFollowsActualReturnAndIssueRedReverseTransactions() {
        assertKitDemand("10", "0", "40");
        var bill=draft("3"); assertKitDemand("10", "0", "40");
        returns.audit(bill); assertKitDemand("7", "3", "43");
        returns.reverse(bill); assertKitDemand("10", "0", "40");
        lifecycle.voidBill("materialReturn",bill,new VoidRequest("净需求验收",identity.username(),"mock-password"));
        var red=issues.redReverse(issue,new MaterialIssueAppService.RedReverseRequest(null));
        assertKitDemand("10", "0", "40");
        issues.audit(String.valueOf(red.get("billNo")));
        assertKitDemand("0", "10", "50");
        issues.reverse(String.valueOf(red.get("billNo")));
        assertKitDemand("10", "0", "40");
    }
    private void assertKitDemand(String net, String unissued, String available) {
        var request = new com.jdy.erp.system.application.list.ListQueryRequest("kit-analysis-list", "", "", 1, 20,
            "header", "", "asc", "", "", "", "", "", "", "current", "", "", "", false, "TASK");
        var rows = kitLists.query(request, null).rows();
        assertThat(rows).hasSize(1); var row=rows.getFirst();
        assertThat(new BigDecimal(row.get("requiredQty").toString())).isEqualByComparingTo("10");
        assertThat(new BigDecimal(row.get("netIssuedQty").toString())).isEqualByComparingTo(net);
        assertThat(new BigDecimal(row.get("unissuedQty").toString())).isEqualByComparingTo(unissued);
        assertThat(new BigDecimal(row.get("availableQty").toString())).isEqualByComparingTo(available);
        assertThat(new BigDecimal(row.get("shortageQty").toString())).isZero();
    }
    @Test void competingDraftsDoNotReserveAndConcurrentAuditNeverExceedsTen() throws Exception {
        var one=draft("6");var two=draft("6");assertState("40","10","5",0);
        var outcomes=race(one,two);assertThat(outcomes).containsExactlyInAnyOrder(true,false);assertState("46","4","2",1);
    }
    @Test void concurrentIdenticalAuditPostsOnce() throws Exception {
        var bill=draft("3");assertThat(race(bill,bill)).containsExactly(true,true);assertState("43","7","3.5",1);
    }
    List<Boolean> race(String a,String b) throws Exception {
        try(var executor=Executors.newFixedThreadPool(2)) {
            var gate=new CountDownLatch(1);var ready=new CountDownLatch(2);var pending=new ArrayList<Future<Boolean>>();
            for(var bill:List.of(a,b)) pending.add(executor.submit(()->{
                TenantContext.setTenant(tenant);RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(actorRequest()));
                try{ready.countDown();if(!gate.await(10,TimeUnit.SECONDS))throw new AssertionError("gate timeout");returns.audit(bill);return true;}
                catch(ResponseStatusException conflict){assertThat(conflict.getStatusCode().value()).isEqualTo(409);return false;}
                finally{TenantContext.clear();RequestContextHolder.resetRequestAttributes();}
            }));
            assertThat(ready.await(10,TimeUnit.SECONDS)).isTrue();gate.countDown();
            return List.of(pending.get(0).get(20,TimeUnit.SECONDS),pending.get(1).get(20,TimeUnit.SECONDS));
        }
    }
    @Test void reissueBlocksReverseWithoutPartialTaskOrStockWrite() {
        var bill=draft("3");returns.audit(bill);newIssue("3");assertState("40","10","5",1);
        rejected(()->returns.reverse(bill));assertState("40","10","5",1);
        var foreignLine=jdbc.queryForObject("SELECT l.id::text FROM production_material_issue_line l JOIN production_material_issue i ON i.id=l.issue_id WHERE i.bill_no<>?",String.class,issue);
        rejected(()->returns.saveDraft(request(null,List.of(new ReturnLineRequest(foreignLine,product,warehouse,BigDecimal.ONE,"跨源")))));
        assertState("40","10","5",1);
    }
    @Test void insufficientStockRollsBackTaskRestorationAndHeader() {
        var bill=draft("3");returns.audit(bill);
        jdbc.update("UPDATE inv_stock_balance SET qty_on_hand=2,qty_available=2");
        rejected(()->returns.reverse(bill));assertState("2","7","3.5",1);
        assertThat(((Map<?,?>)returns.detail(bill).get("document")).get("status")).isEqualTo("AUDITED");
    }
    @Test void forgedAndDuplicateSourceLinesAndInvalidQuantitiesAreRejected() {
        rejected(()->returns.saveDraft(request(null,List.of(line("1"),line("1")))));
        for(var qty:List.of("0","-1","1.00001","11")) rejected(()->draft(qty));
        rejected(()->returns.saveDraft(request(null,List.of(new ReturnLineRequest(UUID.randomUUID().toString(),product,warehouse,BigDecimal.ONE,"")))));
        rejected(()->returns.saveDraft(request(null,List.of(new ReturnLineRequest(sourceLine,"FORGED",warehouse,BigDecimal.ONE,"")))));
        rejected(()->returns.saveDraft(request(null,List.of(new ReturnLineRequest(sourceLine,product,"OTHER-WAREHOUSE",BigDecimal.ONE,"")))));
        assertState("40","10","5",0);
    }
    @Test void nonVoidReturnProtectsSourceAndMutuallyExcludesScrap() {
        var bill=draft("3");
        rejected(()->issues.reverse(issue));rejected(()->issues.redReverse(issue,new MaterialIssueAppService.RedReverseRequest(null)));
        rejected(()->issues.saveDraft(new MaterialIssueAppService.IssueDraftRequest(issue,"A200-TASK",warehouse,List.of())));
        rejected(()->lifecycle.voidBill("materialIssue",issue,new VoidRequest("验收",identity.username(),"mock-password")));
        rejected(()->scraps.previewFromIssue(issue));
        returns.deleteDraft(bill);assertThat(returns.preview(issue)).containsKey("lines");
    }
    @Test void sourceLifecycleAndScrapBlockWhileDraftCompletionDoesNotConsumeMaterial() {
        var bill=draft("3");
        for(var update:List.of("UPDATE production_material_issue SET frozen_status='FROZEN'","UPDATE production_material_issue SET status='DRAFT'","UPDATE production_task SET close_status='CLOSED'")) {
            jdbc.update(update);rejected(()->returns.audit(bill));
            jdbc.update("UPDATE production_material_issue SET frozen_status='NORMAL',status='AUDITED'");jdbc.update("UPDATE production_task SET close_status='OPEN'");
        }
        var completion=jdbc.queryForObject("INSERT INTO production_completion(bill_no,task_id,status,qty) VALUES ('A200-COMP',?::uuid,'DRAFT',1) RETURNING id::text",String.class,task);
        assertThat(returns.preview(issue)).containsKey("lines");jdbc.update("DELETE FROM production_completion WHERE id=?::uuid",completion);
        jdbc.update("INSERT INTO production_material_scrap(bill_no,bill_date,source_issue_id,workshop_id,workshop_code_snapshot,workshop_name_snapshot,status) SELECT 'A200-SCRAP',CURRENT_DATE,i.id,d.id,d.code,d.name,'DRAFT' FROM production_material_issue i CROSS JOIN md_production_department d WHERE i.bill_no=? AND d.code='CY'",issue);
        rejected(()->returns.audit(bill));assertState("40","10","5",0);
    }
    @Test void redLinkedOriginalAndRedIssueCannotBeReturnSources() {
        var red=issues.redReverse(issue,new MaterialIssueAppService.RedReverseRequest(null));
        rejected(()->returns.preview(issue));
        rejected(()->returns.preview(String.valueOf(red.get("billNo"))));
        assertState("40","10","5",0);
    }
    @Test void tenantSwitchCannotReadOrConsumeForeignIssueUuid() {
        var bill=draft("3");var other=newTenant();bind(other);
        rejected(()->returns.detail(bill));rejected(()->returns.preview(issue));rejected(()->returns.saveDraft(request(null,List.of(line("3")))));
        bind(tenant);assertState("40","10","5",0);
    }
}
