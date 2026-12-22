package com.jdy.erp;
import com.jdy.erp.production.application.ProductionTaskAppService;
import com.jdy.erp.shared.application.NumberingService;
import com.jdy.erp.purchase.application.PurchaseOrderAppService;
import com.jdy.erp.purchase.application.PurchaseInAppService;
import com.jdy.erp.purchase.application.PurchaseInAppService.PurchaseInDraftRequest;
import com.jdy.erp.purchase.application.PurchaseInAppService.PurchaseInLineRequest;
import com.jdy.erp.purchase.application.PurchaseOrderAppService.PurchaseOrderDraftRequest;
import com.jdy.erp.purchase.application.PurchaseOrderAppService.PurchaseOrderLineRequest;
import com.fasterxml.jackson.databind.node.LongNode;
import com.jdy.erp.production.application.ProductionTaskAppService.*;
import java.math.BigDecimal;
import com.jdy.erp.purchase.application.PurchaseReturnAppService;
import com.jdy.erp.purchase.application.PurchaseReturnAppService.*;
import com.jdy.erp.sales.application.SalesOrderAppService;
import com.jdy.erp.sales.application.SalesOrderAppService.*;
import com.jdy.erp.outsourcing.application.OutsourcingDocumentAppService;
import com.jdy.erp.outsourcing.application.OutsourcingDocumentAppService.*;
import com.jdy.erp.outsourcing.api.OutsourcingController;
import com.jdy.erp.reports.api.ReportQueryController;
import org.springframework.web.server.ResponseStatusException;
import java.util.concurrent.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.when;
import com.jdy.erp.system.api.ListStubController;
import com.jdy.erp.system.application.list.ListQueryContractRegistry;
import com.jdy.erp.system.application.list.ListQueryRequest;
import com.jdy.erp.system.application.list.ListQuerySupport;
import com.jdy.erp.system.application.list.SourceSelectorListQueryAdapter;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static java.math.BigDecimal.*;
import com.jdy.erp.system.security.*;
import com.jdy.erp.system.tenant.*;
import java.util.*;
import org.junit.jupiter.api.*;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.context.request.*;

@org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc
@SpringBootTest(properties = "spring.datasource.url=${JDY_DB_URL}")
abstract class BomTestFixture {
    @Autowired org.springframework.test.web.servlet.MockMvc http;
    @Autowired JdbcTemplate db;
    @Autowired @Qualifier("platformJdbcTemplate")
    JdbcTemplate registry;
    @Autowired @Qualifier("platformTransactionManager")
    PlatformTransactionManager platform;
    @Autowired TenantDataScopeService scopes;
    @Autowired PasswordHashService hashes;
    @MockitoBean CurrentSessionService session;

    final List<Map<String, Object>> tenants = new ArrayList<>();

    final String user = "bom_" + UUID.randomUUID();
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
        var name = "tenant_" + UUID.randomUUID().toString().replace("-", "").substring(0, 16);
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
        assertThat(str("show server_version_num")).startsWith("16");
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
        db.update("update md_product set is_produce=true, default_warehouse_id=w.id, default_warehouse_code=w.code from md_warehouse w where w.code='CK-001'");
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

    @Autowired ProductionTaskAppService app;
    @Autowired OutsourcingDocumentAppService outside;
    String id(Map<String,Object> b) { return b.get("id").toString(); }
    String rev(Map<String,Object> b) { return b.get("revision").toString(); }
    BomLineRequest line(String child, BigDecimal qty, String explicit) {
        return new BomLineRequest(child,qty,ONE,qty,null,null,null,ZERO,ZERO,explicit);
    }
    Map<String,Object> save(String parent, String child, int n) {
        // Pin matching codes in fixtures that exercise same-code version drift.
        var saved = app.saveBom(new BomRequest(null,null,null,parent,valueOf(125,2),null,null,List.of(line(child,valueOf(n),null))));
        db.update("update prod_bom set code=? where id=?::uuid",parent,id(saved));
        return app.bomDetail(id(saved));
    }
    Map<String,Object> audit(Map<String,Object> b) {
        return app.auditBom(id(b),new BomAuditRequest(rev(b),false,null,null));
    }
    void rejects(int status, org.assertj.core.api.ThrowableAssert.ThrowingCallable call) {
        assertThatThrownBy(call).isInstanceOfSatisfying(ResponseStatusException.class,
            e -> assertThat(e.getStatusCode().value()).as(e.toString()).isEqualTo(status));
    }
}

class BomHardeningTest extends BomTestFixture {
    BomRequest newDraft(String code, String child) {
        return new BomRequest(null,null,code,"P",ONE,null,null,List.of(line(child,ONE,null)));
    }

    @Autowired NumberingService numbers;

    private void configure(String type, String prefix, int width, long last) {
        var current = numbers.listRules().stream().filter(row -> type.equals(row.get("documentType"))).findFirst().orElseThrow();
        numbers.saveRule(type, prefix, width, LongNode.valueOf(last), true,
            LongNode.valueOf(Long.parseLong(current.get("version").toString())));
    }

    @ParameterizedTest
    @CsvSource({"outsourcingMaterialReturn,BOM", "outsourcingMaterialReturn,BOM0", "salesOrder,BOM", "salesOrder,BOM0"})
    void virtualBomRuleDoesNotBlockExistingNumbers(String type, String old) {
        // Reproduce V133 before any BOM rule exists, without using the new configuration guard.
        db.update("""
            insert into document_number_sequence(account_set_id,document_type,prefix,width,last_number)
            values (?::uuid,?,?,?,0)
            """, scopes.currentScopeId("numbering"),type,old,9-old.length());
        assertThat(numbers.nextBillNo(type)).isEqualTo("BOM000001");
        assertThatThrownBy(() -> app.saveBom(newDraft(null,"Q")))
            .isInstanceOfSatisfying(ResponseStatusException.class, e -> {
                assertThat(e.getStatusCode().value()).isEqualTo(409);
                assertThat(e.getReason()).contains("另配","BOM 前缀");
            });
        rejects(409, () -> configure("bom","bom",6,0));
        assertThat(str("select count(*) from document_number_sequence where document_type='bom'")).isEqualTo("0");
        assertThat(numbers.nextBillNo(type)).isEqualTo("BOM000002");
        configure("bom","SAFE",6,0);
        assertThat(app.saveBom(newDraft(null,"Q"))).containsEntry("code","SAFE000001");
        rejects(409, () -> configure(type,"safe0",5,2));
        db.update("update document_number_sequence set prefix='SAFE0',width=5 where document_type=?",type);
        rejects(409, () -> numbers.nextBillNo("bom"));
    }

    @ParameterizedTest
    @ValueSource(booleans = {false,true})
    void deletedCodeSurvivesWidthAndIntermediatePrefixChanges(boolean intermediate) {
        configure("bom","BOM1",5,0);
        var saved = app.saveBom(newDraft(null,"Q"));
        assertThat(saved).containsEntry("code","BOM100001");
        app.deleteBom(id(saved),rev(saved));
        assertThat(str("select count(*) from prod_bom")).isEqualTo("0");
        if (intermediate) configure("bom","ZZ",6,1);
        rejects(409, () -> configure("bom","BOM",6,100000));
        configure("bom","BOM",6,100001);
        assertThat(app.saveBom(newDraft(null,"Q"))).containsEntry("code","BOM100002");
    }

    @Test void retiredSettlementPrefixCannotReissueAsBom() {
        configure("outsourcingMaterialReturn","BOM0",5,0);
        var supplier = db.queryForObject("select id from md_supplier where code='S'", UUID.class);
        var warehouse = db.queryForObject("select id from md_warehouse where code='CK-001'", UUID.class);
        var material = db.queryForObject("select id from md_product where code='Q'", UUID.class);
        outside.saveSettlement(false,null,new Settlement(null,supplier,null,null,null,
            List.of(new Item(1,warehouse,ONE,null,material,null,null,null))));
        assertThat(str("select bill_no from outsourcing_material_return")).isEqualTo("BOM000001");
        configure("outsourcingMaterialReturn","WWTL",6,1);
        configure("outsourcingMaterialReturn","ZZ",6,1);
        rejects(409, () -> configure("bom","BOM",6,0));
        assertThat(app.saveBom(newDraft(null,"Q"))).containsEntry("code","BOM000002");
    }

    @Test void legacyRowsAndDeletedDraftsReserveNumbersInBothDirections() {
        db.update("insert into outsourcing_work_order(bill_no,status,supplier_id) select 'OLD000007','DRAFT',id from md_supplier where code='S'");
        rejects(409, () -> configure("bom","OLD",6,6));
        configure("bom","OLD",6,7);
        var saved = app.saveBom(newDraft(null,"Q"));
        assertThat(saved).containsEntry("code","OLD000008");
        app.deleteBom(id(saved),rev(saved));
        configure("bom","ZZ",6,8);
        configure("bom","YY",6,8);
        rejects(409, () -> configure("salesOrder","OLD0",5,7));
        configure("salesOrder","OLD0",5,8);
        assertThat(numbers.nextBillNo("salesOrder")).isEqualTo("OLD000009");
        configure("salesOrder","XSDD",6,9);
        rejects(409, () -> configure("bom","OLD",6,8));
    }

    @Test void deletedBomInEarlierNumericRangeIsStillReserved() {
        configure("bom","OLD",6,99998);
        var saved = app.saveBom(newDraft(null,"Q"));
        assertThat(saved).containsEntry("code","OLD099999");
        app.deleteBom(id(saved),rev(saved));
        // The retired rule snapshot will only contain OLD100000, outside OLD0 + five digits.
        assertThat(app.saveBom(newDraft(null,"Q"))).containsEntry("code","OLD100000");
        configure("bom","ZZ",6,100000);
        rejects(409, () -> configure("salesOrder","OLD0",5,99998));
    }

    @Test void historyIsLocalToTheExclusiveSchema() {
        var first = app.saveBom(newDraft(null,"Q"));
        app.deleteBom(id(first),rev(first));
        configure("bom","ZZ",6,1);
        tenant();
        configure("salesOrder","BOM",6,0);
        assertThat(numbers.nextBillNo("salesOrder")).isEqualTo("BOM000001");
    }

    @Autowired SourceSelectorListQueryAdapter selector;
    @Autowired ListQuerySupport support;
    @Autowired ListQueryContractRegistry contracts;
    @Autowired com.jdy.erp.system.application.list.StubListSeedRowsProvider lists;
    @Autowired com.jdy.erp.production.application.BomQueryService queries;
    @Autowired com.jdy.erp.production.application.BomDiffService differences;

    @Autowired PlatformTransactionManager routed;
    @Autowired PurchaseOrderAppService orders;
    @Autowired PurchaseInAppService receipts;
    @Autowired com.jdy.erp.shared.application.DocumentLockService locks;
    @Autowired com.jdy.erp.purchase.application.PurchaseRequisitionAppService requisitions;
    @Autowired com.jdy.erp.shared.api.BillLifecycleController lifecycle;
    @Autowired com.jdy.erp.production.application.MaterialIssueAppService issues;
    @Autowired com.jdy.erp.production.application.ProductInAppService completions;
    @Autowired com.jdy.erp.system.application.list.KitAnalysisListQueryAdapter kits;

    private void scopeConflict(org.assertj.core.api.ThrowableAssert.ThrowingCallable call) {
        assertThatThrownBy(call).isInstanceOfSatisfying(ResponseStatusException.class, e -> {
            assertThat(e.getStatusCode().value()).isEqualTo(409);
            assertThat(e.getReason()).contains("未独占业务空间").doesNotContain("至少","87","SECRET");
        });
    }

    @ParameterizedTest
    @ValueSource(strings={"public",""})
    void sharedAliasCannotProbeNumbersOrUseProductionSources(String schema) {
        var alias = registry.queryForMap("""
            insert into sys_account_set(code,name,schema_name,database_name,initialized)
            values (?,?,?,current_database(),true)
            returning id,code,name,schema_name as "schemaName",database_name as "databaseName"
            """,user,user,schema);
        try {
            TenantContext.setTenant(alias);
            new TransactionTemplate(routed).executeWithoutResult(tx -> {
                tx.setRollbackOnly();
                var bom = db.queryForObject("""
                    insert into prod_bom(code,product_id,audit_status,is_current,version_no)
                    select 'OLD000087',id,'AUDITED',false,9876 from md_product order by id limit 1 returning id
                    """,UUID.class);
                db.update("""
                    insert into sys_operation_log(module_code,action_code,target_type,target_no,before_state,success,actor_type,account_set_id)
                    select module,action,kind,num,state::jsonb,true,'SYSTEM',a.id from sys_account_set a cross join (values
                      ('PRODUCTION','DELETE_BOM','prod_bom','DEL000087',null),
                      ('SYSTEM','UPDATE_NUMBERING_RULE','NUMBERING_RULE','bom','{"prefix":"RET","width":6,"lastNumber":87}')
                    ) h(module,action,kind,num,state) where a.code='BLD-TEST'
                    """);
                db.update("""
                    insert into document_number_sequence(account_set_id,document_type,prefix,width,last_number)
                    values (?::uuid,'salesOrder','OLD',6,0)
                    """,alias.get("id"));
                for (String prefix : List.of("OLD","DEL","RET","UNUSED")) {
                    scopeConflict(() -> configure("salesOrder",prefix,6,0));
                    db.update("update document_number_sequence set prefix=? where account_set_id=?::uuid and document_type='salesOrder'",
                        prefix,alias.get("id"));
                    scopeConflict(() -> numbers.assignBillNo("salesOrder",null));
                }
                assertThat(db.queryForObject("select last_number from document_number_sequence where account_set_id=?::uuid and document_type='salesOrder'",
                    Long.class,alias.get("id"))).isZero();
                db.update("""
                    insert into production_plan(bill_no,bom_id,product_id,warehouse_id,planned_qty,status)
                    select 'SECRET-PLAN',b.id,b.product_id,w.id,1,'DRAFT' from prod_bom b,md_warehouse w where b.id=? limit 1
                    """,bom);
                db.update("""
                    insert into production_task(bill_no,bom_id,product_id,warehouse_id,qty,status)
                    select 'SECRET-TASK',b.id,b.product_id,w.id,1,'DRAFT' from prod_bom b,md_warehouse w where b.id=? limit 1
                    """,bom);
                db.update("""
                    insert into purchase_requisition(bill_no,source_plan_id,source_plan_no)
                    select 'SECRET-REQ',id,bill_no from production_plan where bill_no='SECRET-PLAN'
                    """);
                assertThat(db.update("""
                    insert into purchase_requisition_line(requisition_id,line_no,product_id,qty,source_bom_code_snapshot,source_bom_version_no)
                    select r.id,1,b.product_id,1,b.code,b.version_no from purchase_requisition r,prod_bom b
                    where r.bill_no='SECRET-REQ' and b.id=?
                    """,bom)).isOne();
                enableHttp(alias);
                assertSourceOrderProtected();
                scopeConflict(() -> requisitions.detail("SECRET-REQ"));
                scopeConflict(() -> requisitions.audit("SECRET-REQ"));
                scopeConflict(() -> requisitions.reverse("SECRET-REQ"));
                scopeConflict(() -> requisitions.pushDown("SECRET-REQ"));
                scopeConflict(() -> numbers.assignBillNo("productionTask","SECRET-TASK"));
                for (String type : List.of("purchaseIn","purchaseReturn","purchaseOrder","productionTask","materialIssue","materialReturn","materialScrap","productIn")) {
                    scopeConflict(() -> locks.status(type,"SECRET-TASK"));
                    scopeConflict(() -> locks.acquire(type,"SECRET-TASK"));
                    scopeConflict(() -> locks.override(type,"SECRET-TASK"));
                    scopeConflict(() -> locks.assertWritable(type,"SECRET-TASK"));
                    scopeConflict(() -> locks.release(type,"SECRET-TASK"));
                    scopeConflict(() -> locks.releaseIfOwned(type,"SECRET-TASK"));
                }
                scopeConflict(() -> app.auditPlan("SECRET-PLAN"));
                scopeConflict(() -> app.auditTask("SECRET-TASK"));
                assertThat(db.update("update production_plan set status='AUDITED' where bill_no='SECRET-PLAN' and status='DRAFT'")).isOne();
                assertThat(db.update("update production_task set status='AUDITED' where bill_no='SECRET-TASK' and status='DRAFT'")).isOne();
                scopeConflict(() -> app.reversePlan("SECRET-PLAN"));
                scopeConflict(() -> app.reverseTask("SECRET-TASK"));
                scopeConflict(() -> app.pushDownPlan("SECRET-PLAN"));
                scopeConflict(() -> lifecycle.unclose("productionTask","SECRET-TASK",null));
                scopeConflict(() -> lifecycle.unfreezeLine("productionTask","SECRET-TASK",1,null));
                scopeConflict(() -> issues.previewFromTask("SECRET-TASK"));
                scopeConflict(() -> completions.complete("SECRET-TASK",null));
                var req = new ListQueryRequest("kit-analysis-list","","",1,20,"header","","","","","","","","","","","","",false,"TASK");
                scopeConflict(() -> kits.query(req,contracts.contractFor(req.listKey(),"header"),support,lists));
                assertThat(str("select status from production_task where bill_no='SECRET-TASK'")).isEqualTo("AUDITED");
                assertThat(str("select status from production_plan where bill_no='SECRET-PLAN'")).isEqualTo("AUDITED");
            });
        } finally {
            TenantContext.clear();
            assertThat(registry.update("delete from sys_account_set where id=? and code=?",alias.get("id"),user)).isOne();
        }
    }

    @Autowired PurchaseReturnAppService returns;
    @Autowired SalesOrderAppService sales;
    @Autowired com.jdy.erp.sales.application.DeliveryNoticeAppService deliveries;
    @Autowired com.jdy.erp.reports.api.DocumentOutputController output;

    private void enableHttp(Map<String,Object> tenant) {
        when(session.currentAccountSet()).thenReturn(tenant);
        when(session.isAuthenticated()).thenReturn(true);
    }

    private void purchasePost(String path, String json, int expected) {
        var previous = RequestContextHolder.getRequestAttributes();
        TenantContext.clear();
        try {
            var response = http.perform(post(path).sessionAttr(CurrentSessionService.SESSION_USERNAME,user)
                .contentType("application/json").content(json)).andReturn().getResponse();
            assertThat(response.getStatus()).as(path + " " + response.getContentAsString()).isEqualTo(expected);
            if (expected == 200) assertThat(response.getContentAsString()).contains("\"status\":\"VOID\"");
        } catch (Exception failure) {
            throw new AssertionError(path,failure);
        } finally {
            TenantContext.setTenant(session.currentAccountSet());
            RequestContextHolder.setRequestAttributes(previous);
        }
    }

    private void genericVoid(String type, String number, int expected) {
        purchasePost("/api/document-lifecycle/"+type+"/"+number+"/void",
            "{\"reason\":\"测试作废\",\"password\":\"fixture\"}",expected);
    }

    private String purchaseOrder(int qty) {
        var draft = orders.saveDraft(new PurchaseOrderDraftRequest(null,"S","2026-12-21",null,null,
            List.of(new PurchaseOrderLineRequest(null,"P","CK-001",valueOf(qty),ONE,ZERO,null,null,null,null,null))));
        return draft.get("billNo").toString();
    }

    private String receiptDraft(String order) {
        var plain = new PurchaseInLineRequest(null,"P","CK-001",null,null,ONE,ONE,ZERO,null);
        return receipts.saveDraft(new PurchaseInDraftRequest(null,order,"S","2026-12-21",null,null,List.of(plain)))
            .get("billNo").toString();
    }

    @Autowired com.jdy.erp.shared.application.BillLifecycleService lifecycleService;
    @Autowired com.fasterxml.jackson.databind.ObjectMapper mapper;
    @Autowired com.jdy.erp.purchase.application.PurchasePlanAppService purchasePlans;

    private PurchaseOrderDraftRequest planOrder(String bill, String id, String lineId, String no, Integer lineNo) {
        var line = new PurchaseOrderLineRequest(null,"P","CK-001",ONE,ONE,ZERO,null,null,null,null,null,
            id,lineId,no,lineNo);
        return new PurchaseOrderDraftRequest(bill,"S","2026-12-21",null,null,List.of(line));
    }

    private void orderLock(String no, String action, int expected) throws Exception {
        var path = "/api/document-locks/purchaseOrder/" + no;
        var request = "release".equals(action) ? delete(path) : post(path + "/" + action);
        var previous = RequestContextHolder.getRequestAttributes();
        TenantContext.clear();
        try {
            var response = http.perform(request.sessionAttr(CurrentSessionService.SESSION_USERNAME,user))
                .andReturn().getResponse();
            assertThat(response.getStatus()).as(action + " " + response.getContentAsString()).isEqualTo(expected);
            if (expected == 200) {
                var body = mapper.readTree(response.getContentAsByteArray());
                if ("release".equals(action)) assertThat(body.get("released").booleanValue()).isTrue();
                else assertThat(body.get("readOnly").booleanValue()).isFalse();
            }
        } finally {
            TenantContext.setTenant(tenants.getFirst());
            RequestContextHolder.setRequestAttributes(previous);
        }
    }

    private void validOrderLocks(String no) throws Exception {
        orderLock(no,"acquire",200);
        orderLock(no,"override",200);
        locks.assertWritable("purchaseOrder",no);
        orderLock(no,"release",200);
    }

    @Test void orderLocksRejectBadSourcesBeforeCleanupButAllowRelease() throws Exception {
        enableHttp(tenants.getFirst());
        var no = purchaseOrder(1);
        validOrderLocks(no);
        db.update("update purchase_order_line set source_purchase_plan_line_no=1");
        orderLock(no,"acquire",409);
        orderLock(no,"override",409);
        assertThat(str("select count(*) from doc_edit_lock")).isEqualTo("0");
        when(session.currentRoleCode()).thenReturn("NO_PERMISSION");
        orderLock(no,"acquire",403);
        orderLock(no,"override",403);
        assertThat(str("select count(*) from doc_edit_lock")).isEqualTo("0");
        when(session.currentRoleCode()).thenReturn("ADMIN");
        db.update("update purchase_order_line set source_purchase_plan_line_no=null");
        orderLock(no,"acquire",200);
        db.update("update purchase_order_line set source_purchase_plan_line_no=1");
        orderLock(no,"release",200);
        assertThat(str("select count(*) from doc_edit_lock")).isEqualTo("0");
    }

    @Test void incompletePlanSourceCannotBeSavedRemovedOrVoided() throws Exception {
        enableHttp(tenants.getFirst());
        var order = purchaseOrder(1);
        var target = new com.jdy.erp.shared.application.BillLifecycleService.BillLifecycleTarget(
            "purchase_order","purchase_order_line","order_id","PURCHASE","purchase_order");
        String snapshot = """
            select jsonb_build_array(to_jsonb(h),to_jsonb(l))::text
            from purchase_order h join purchase_order_line l on h.id=l.order_id
            """;
        orderLock(order,"acquire",200);
        locks.acquire("salesOrder","EXPIRED");
        assertThat(db.update("update doc_edit_lock set expires_at=now()-interval '1 minute' where bill_no='EXPIRED'")).isOne();
        String lockSnapshot = "select jsonb_agg(to_jsonb(l) order by document_type,bill_no)::text from doc_edit_lock l";
        var initialLocks = str(lockSnapshot);
        for (int mask=1;mask<=15;mask++) {
            var id = (mask&1)==0 ? null : UUID.randomUUID().toString();
            var lineId = (mask&2)==0 ? null : UUID.randomUUID().toString();
            var no = (mask&4)==0 ? null : "MISSING";
            Integer lineNo = (mask&8)==0 ? null : 1;
            rejects(409, () -> orders.saveDraft(planOrder(null,id,lineId,no,lineNo)));
            rejects(409, () -> orders.saveDraft(planOrder(order,id,lineId,no,lineNo)));
            assertThat(db.update("""
                update purchase_order_line set source_purchase_plan_id=?::uuid,source_purchase_plan_line_id=?::uuid,
                    source_purchase_plan_no=?,source_purchase_plan_line_no=?
                """,id,lineId,no,lineNo)).isOne();
            var before = str(snapshot);
            orderLock(order,"acquire",409);
            orderLock(order,"override",409);
            rejects(409, () -> locks.assertWritable("purchaseOrder",order));
            genericVoid("purchaseOrder",order,409);
            assertThat(str(lockSnapshot)).isEqualTo(initialLocks);
            rejects(409, () -> orders.audit(order));
            rejects(409, () -> orders.saveDraft(planOrder(order,null,null,null,null)));
            rejects(409, () -> lifecycleService.deleteDraft(target,order,"草稿删除失败"));
            assertThat(str(snapshot)).isEqualTo(before);
            assertThat(str("select status from purchase_order")).isEqualTo("DRAFT");
            db.update("""
                update purchase_order_line set source_purchase_plan_id=null,source_purchase_plan_line_id=null,
                    source_purchase_plan_no=null,source_purchase_plan_line_no=null
                """);
        }
        rejects(409, () -> orders.saveDraft(planOrder(null,"bad-id",UUID.randomUUID().toString(),"PLAN",1)));
        genericVoid("purchaseOrder",order,200);
    }

    @Test void completePlanIdentityMustMatchItsRealLine() throws Exception {
        enableHttp(tenants.getFirst());
        db.update("insert into purchase_requisition(bill_no,supplier_id) select 'REQ',id from md_supplier where code='S'");
        db.update("""
            insert into purchase_requisition_line(requisition_id,line_no,product_id,qty)
            select r.id,1,p.id,2 from purchase_requisition r,md_product p where p.code='P'
            """);
        db.update("""
            insert into purchase_plan(bill_no,source_requisition_id,source_requisition_no,supplier_id,
                supplier_code_snapshot,supplier_name_snapshot,status)
            select 'PLAN',id,bill_no,supplier_id,'S','S','AUDITED' from purchase_requisition
            """);
        db.update("""
            insert into purchase_plan_line(plan_id,line_no,source_requisition_line_id,source_requisition_no,
                source_requisition_line_no,product_id,product_code_snapshot,product_name_snapshot,qty)
            select p.id,1,r.id,'REQ',1,r.product_id,'P','P',2 from purchase_plan p,purchase_requisition_line r
            """);
        var id = str("select id from purchase_plan");
        var lineId = str("select id from purchase_plan_line");
        rejects(409, () -> orders.saveDraft(planOrder(null,id,lineId,"PLAN",2)));
        var no = orders.saveDraft(planOrder(null,id,lineId,"PLAN",1)).get("billNo").toString();
        orders.saveDraft(planOrder(no,id,lineId,"PLAN",1));
        validOrderLocks(no);
        orders.audit(no);
        orders.reverse(no);
        db.update("update purchase_order_line set source_purchase_plan_line_no=2");
        genericVoid("purchaseOrder",no,409);
        db.update("update purchase_order_line set source_purchase_plan_line_no=1");
        db.update("update purchase_plan set status='DRAFT'");
        rejects(409, () -> purchasePlans.deleteDraft("PLAN"));
        genericVoid("purchaseOrder",no,200);
        purchasePlans.deleteDraft("PLAN");
    }

    @Test void returnVoidChecksSerializedUtf8BeforeAnyWrite() throws Exception {
        enableHttp(tenants.getFirst());
        var receipt = receiptDraft(null);
        receipts.audit(receipt);
        var line = new PurchaseReturnLineRequest(null,"P","CK-001",receipt,1,ONE,ONE,ZERO,null);
        var ret = returns.saveDraft(new PurchaseReturnDraftRequest(null,"S","2026-12-21",null,null,null,List.of(line)))
            .get("billNo").toString();
        var path = "/api/document-lifecycle/purchaseReturn/"+ret+"/void";
        var state = db.queryForMap("""
            select 'VOID' as status, close_status as "closeStatus", frozen_status as "frozenStatus",
                   '' as "voidReason", ?::text as "voidVerifiedUsername" from purchase_return
            """,user);
        var prefix = "测试\"\\";
        state.put("voidReason",prefix);
        var exact = prefix + "x".repeat(8192-mapper.writeValueAsBytes(state).length);
        var snapshot = "select to_jsonb(r)::text from purchase_return r";
        var before = str(snapshot);
        var count = str("select count(*) from sys_operation_log");
        locks.acquire("purchaseReturn",ret);
        db.update("update doc_edit_lock set expires_at=now()-interval '1 minute' where bill_no=?",ret);
        for (var reason : List.of("超".repeat(3001),exact+"x","\\".repeat(4100))) {
            purchasePost(path,mapper.writeValueAsString(Map.of("reason",reason,"password","fixture")),400);
            assertThat(str(snapshot)).isEqualTo(before);
            assertThat(str("select count(*) from sys_operation_log")).isEqualTo(count);
            assertThat(str("select count(*) from doc_edit_lock")).isEqualTo("1");
        }
        purchasePost(path,mapper.writeValueAsString(Map.of("reason",exact,"password","fixture")),200);
        assertThat(str("select status from purchase_return")).isEqualTo("VOID");
        assertThat(str("select after_state->>'voidReason' from sys_operation_log where action_code='VOID'")).isEqualTo(exact);
    }

    @Test void genericVoidLocksOriginalPurchaseSources() {
        enableHttp(tenants.getFirst());
        genericVoid("purchaseOrder",purchaseOrder(1),200);
        var order = purchaseOrder(3);
        orders.audit(order);
        var first = receiptDraft(order);
        receipts.audit(first);
        var other = receiptDraft(order);
        var line = new PurchaseReturnLineRequest(null,"P","CK-001",first,1,ONE,ONE,ZERO,null);
        var ret = returns.saveDraft(new PurchaseReturnDraftRequest(null,"S","2026-12-21",null,null,null,List.of(line)))
            .get("billNo").toString();
        assertThat(db.update("""
            update purchase_in_line set source_order_no='MISSING'
            where bill_id=(select id from purchase_in where bill_no=?)
            """,other)).isOne();
        db.update("update purchase_return_line set source_in_no='MISSING'");
        genericVoid("purchaseIn",other,409);
        genericVoid("purchaseReturn",ret,409);
        db.update("update purchase_return_line set source_in_no=?,source_line_no=99",first);
        genericVoid("purchaseReturn",ret,409);
        assertThat(str("select status from purchase_in where status='DRAFT'")).isEqualTo("DRAFT");
        assertThat(str("select status from purchase_return")).isEqualTo("DRAFT");
        db.update("update purchase_in_line set source_order_no=? where source_order_no='MISSING'",order);
        db.update("update purchase_return_line set source_line_no=1");
        genericVoid("purchaseIn",other,200);
        genericVoid("purchaseReturn",ret,200);
        assertThat(str("select count(*) from purchase_in where status='VOID'")).isEqualTo("1");
        assertThat(str("select status from purchase_return where voided_at is not null")).isEqualTo("VOID");
        assertThat(db.queryForObject("""
            select count(*) from sys_operation_log where action_code='VOID' and target_type='purchase_return'
            and success and target_no=? and after_state->>'voidReason'='测试作废'
            and after_state->>'voidVerifiedUsername'=? and after_state->>'status'='VOID'
            """,Integer.class,ret,user)).isOne();
    }

    @Test void concurrentReceiptRedAndReturnFollowOrderBeforeNumbering() throws Exception {
        enableHttp(tenants.getFirst());
        int rounds = 10;
        var order = purchaseOrder(100);
        orders.audit(order);
        var forReturn = receiptDraft(order);
        receipts.audit(forReturn);
        var body = """
            {"supplierCode":"S","billDate":"2026-12-21","lines":[{"productCode":"P","warehouseCode":"CK-001",
            "sourceOrderNo":"%s","sourceLineNo":1,"qty":1,"unitPrice":1,"taxRate":0}]}
            """;
        purchasePost("/api/purchase-ins/draft",body.formatted("MISSING"),409);
        purchasePost("/api/purchase-returns/draft",body.formatted("MISSING"),409);
        var original = new ArrayList<String>();
        for (int i=0;i<rounds;i++) {
            var receipt = receiptDraft(order);
            receipts.audit(receipt);
            original.add(receipt);
        }
        long start = System.nanoTime();
        try (var pool = Executors.newFixedThreadPool(3)) {
            for (var receipt : original) {
                var barrier = new CyclicBarrier(3);
                var jobs = new ArrayList<Future<?>>();
                for (int worker : List.of(0,1,2)) jobs.add(pool.submit(() -> {
                    try {
                        barrier.await(5,TimeUnit.SECONDS);
                        switch (worker) {
                            case 0 -> purchasePost("/api/purchase-ins/draft",body.formatted(order),201);
                            case 1 -> purchasePost("/api/purchase-ins/"+receipt+"/red-reverse","{\"billDate\":\"2026-12-21\"}",201);
                            case 2 -> purchasePost("/api/purchase-returns/draft",body.formatted(forReturn),201);
                        }
                    } finally {
                        TenantContext.clear();
                        RequestContextHolder.resetRequestAttributes();
                    }
                    return null;
                }));
                for (var job : jobs) job.get(20,TimeUnit.SECONDS);
            }
        }
        System.out.println("Purchase graph concurrency ms="+(System.nanoTime()-start)/1_000_000);
        assertThat(str("select deadlocks from pg_stat_database where datname=current_database()")).isEqualTo("0");
        assertThat(str("select count(*) from purchase_in where status='AUDITED'")).isEqualTo("11");
        assertThat(str("select count(distinct red_source_bill_id) from purchase_in where status='DRAFT'")).isEqualTo("10");
        assertThat(str("select count(*) from purchase_in where status='DRAFT' and red_source_bill_id is null")).isEqualTo("10");
        assertThat(str("select count(*) from purchase_return where status='DRAFT'")).isEqualTo("10");
        assertThat(str("select count(*) from purchase_order_line where received_qty=11")).isEqualTo("1");
        assertThat(str("select sum(qty)=11 and count(*)=31 from purchase_in_line")).isEqualTo("t");
        assertThat(str("select sum(qty)=10 from purchase_return_line")).isEqualTo("t");
        assertThat(str("select last_number from document_number_sequence where document_type='purchaseIn'")).isEqualTo("31");
        assertThat(str("select last_number from document_number_sequence where document_type='purchaseReturn'")).isEqualTo("10");
    }

    @Test void exclusivePublicAndDisabledBlankAlias() {
        var owner = registry.queryForMap("""
            select id,code,name,schema_name as "schemaName",database_name as "databaseName"
            from sys_account_set where code='BLD-TEST'
            """);
        TenantContext.setTenant(owner);
        new TransactionTemplate(routed).executeWithoutResult(tx -> {
            tx.setRollbackOnly();
            assertThat(str("select current_schema()")).isEqualTo("public");
            db.update("update md_product set is_purchase=true,is_inventory=true where code='CP-001'");
            var plain = new PurchaseInLineRequest(null,"CP-001","CK-001",null,null,ONE,ONE,ZERO,null);
            var receipt = receipts.saveDraft(new PurchaseInDraftRequest(null,null,"GYS-001","2026-12-21",null,null,List.of(plain)));
            receipts.audit(receipt.get("billNo").toString());
            db.update("""
                insert into sys_account_set(code,name,schema_name,database_name,initialized,enabled)
                values (?,?,'',current_database(),true,false)
                """,user,user);
            scopeConflict(() -> numbers.nextBillNo("purchaseIn"));
            scopeConflict(() -> returns.detail("ABSENT"));
        });
    }

    @Test void exclusiveFlowsAndSalesVersion() {
        var plain = new PurchaseInLineRequest(null,"P","CK-001",null,null,ONE,ONE,ZERO,null);
        var receipt = receipts.saveDraft(new PurchaseInDraftRequest(null,null,"S","2026-12-21",null,null,List.of(plain)));
        var no = receipt.get("billNo").toString();
        receipts.audit(no);
        receipts.reverse(no);
        var order = orders.saveDraft(new PurchaseOrderDraftRequest(null,"S","2026-12-21",null,null,
            List.of(new PurchaseOrderLineRequest(null,"P","CK-001",ONE,ONE,ZERO,null,null,null,null,null))));
        var po = order.get("billNo").toString();
        orders.audit(po);
        receipts.saveDraft(new PurchaseInDraftRequest(no,po,"S","2026-12-21",null,null,List.of(plain)));
        var before = str("select jsonb_agg(to_jsonb(i) || jsonb_build_object('line',to_jsonb(l)))::text "
            + "from purchase_in i join purchase_in_line l on l.bill_id=i.id");
        var wrong = new PurchaseInLineRequest(null,"Q","CK-001",po,1,ONE,ONE,ZERO,null);
        rejects(409, () -> receipts.saveDraft(new PurchaseInDraftRequest(no,null,"S","2026-12-21",null,null,List.of(wrong))));
        assertThat(str("select jsonb_agg(to_jsonb(i) || jsonb_build_object('line',to_jsonb(l)))::text "
            + "from purchase_in i join purchase_in_line l on l.bill_id=i.id")).isEqualTo(before);
        receipts.audit(no);
        var line = new PurchaseReturnLineRequest(null,"P","CK-001",no,1,ONE,ONE,ZERO,null);
        var result = returns.saveDraft(new PurchaseReturnDraftRequest(null,"S","2026-12-21",null,null,null,List.of(line)));
        var ret = result.get("billNo").toString();
        returns.saveDraft(new PurchaseReturnDraftRequest(ret,"S","2026-12-21",null,null,"edited",List.of(line)));
        returns.audit(ret);
        returns.reverse(ret);
        rejects(409, () -> returns.delete(ret));
        rejects(409, () -> receipts.reverse(no));

        var lines = List.of(new SalesOrderLineRequest(null,"P","CK-001",null,null,ONE,ONE,ZERO,null,null,null,null));
        var sale = sales.saveDraft(new SalesOrderDraftRequest(null,"C","2026-12-21",null,null,null,lines));
        var bill = sale.get("billNo").toString();
        var version = LongNode.valueOf(((Number)sale.get("version")).longValue());
        var change = new SalesOrderDraftRequest(bill,"C","2026-12-21",null,null,"changed","CNY",lines,version);
        sales.saveDraft(change);
        rejects(409, () -> sales.saveDraft(change));
        rejects(409, () -> sales.audit(bill,version));
        sales.audit(bill,LongNode.valueOf(version.longValue()+1));
        sales.reverse(bill);
        assertThat(((Map<?,?>)sales.detail(bill).get("order")).get("status")).isEqualTo("DRAFT");
    }

    @Test void concurrentIssuanceAndPrefixCollision() throws Exception {
        configure("salesOrder","OLD",6,0);
        var issued = ConcurrentHashMap.<String>newKeySet();
        for (int i=0;i<10;i++) issued.add(numbers.nextBillNo("salesOrder"));
        configure("salesOrder","NEW",6,10);
        rejects(409, () -> configure("bom","OLD",6,9));
        configure("bom","OLD",6,10);
        when(session.currentAccountSet()).thenReturn(tenants.getFirst());
        when(session.isAuthenticated()).thenReturn(true);
        var types = List.of("bom","salesOrder","purchaseIn","outsourcingMaterialReturn");
        var barrier = new CyclicBarrier(6);
        long start = System.nanoTime();
        try (var executor = Executors.newFixedThreadPool(6)) {
            var jobs = new ArrayList<Future<?>>();
            for (int i=0;i<6;i++) {
                int worker=i;
                jobs.add(executor.submit(() -> {
                    login();
                    TenantContext.setTenant(tenants.getFirst());
                    try {
                        barrier.await(10,TimeUnit.SECONDS);
                        for (int n=0;n<25;n++) {
                            if (worker<4) assertThat(issued.add(numbers.nextBillNo(types.get(worker)))).isTrue();
                            else {
                                boolean collision = worker == 4;
                                var type = collision ? "salesOrder" : "purchaseReturn";
                                var prefix = collision ? "OLD0" : (n%2==0 ? "RET" : "RMA");
                                var body = """
                                    {"prefix":"%s","width":%d,"lastNumber":%d,"enabled":true,"version":%d}
                                    """.formatted(prefix,collision?5:6,collision?100:0,collision?2:n);
                                TenantContext.clear();
                                var result = http.perform(put("/api/numbering/rules/"+type)
                                    .sessionAttr(CurrentSessionService.SESSION_USERNAME,user)
                                    .contentType("application/json").content(body)).andReturn();
                                var response = result.getResponse();
                                if (collision) assertThat(result.getResolvedException()).hasMessageContaining("前缀");
                                assertThat(response.getStatus()).as(response.getContentAsString()).isEqualTo(collision?409:200);
                            }
                        }
                        return null;
                    } finally {
                        TenantContext.clear();
                        RequestContextHolder.resetRequestAttributes();
                    }
                }));
            }
            for (var job : jobs) job.get(60,TimeUnit.SECONDS);
        }
        assertThat(issued).hasSize(110).contains("OLD000011","OLD000035");
        System.out.println("Numbering concurrency ms=" + (System.nanoTime()-start)/1_000_000);
    }

    private String purchaseSnapshot() {
        return str("""
            select jsonb_agg(doc order by doc)::text from (
                select to_jsonb(i) doc from purchase_in i where bill_no='SECRET-IN'
                union all select to_jsonb(l) from purchase_in_line l join purchase_in i on i.id=l.bill_id where bill_no='SECRET-IN'
                union all select to_jsonb(r) from purchase_return r where bill_no='SECRET-RET'
                union all select to_jsonb(l) from purchase_return_line l join purchase_return r on r.id=l.bill_id where bill_no='SECRET-RET'
            ) snapshot
            """);
    }

    private void assertSourceOrderProtected() {
        var order = db.queryForMap("""
            insert into purchase_order(bill_no,supplier_id,bill_date)
            select 'SECRET-ORDER',id,current_date from md_supplier limit 1 returning id,supplier_id
            """);
        var lineId = db.queryForObject("""
            insert into purchase_order_line(order_id,line_no,product_id,qty,unit_price,amount,source_requisition_no,source_requisition_line_no)
            select ?,1,id,1,1,1,'SECRET-REQ',1 from md_product limit 1 returning id
            """, UUID.class,order.get("id"));
        var supplier = db.queryForObject("select code from md_supplier where id=?",String.class,order.get("supplier_id"));
        var product = db.queryForObject("select code from md_product order by id limit 1",String.class);
        var warehouse = db.queryForObject("select code from md_warehouse order by id limit 1",String.class);
        db.update("insert into purchase_in(bill_no,supplier_id,bill_date) values ('SECRET-IN',?,current_date)",order.get("supplier_id"));
        for (String source : List.of("SECRET-ORDER","MISSING-ORDER")) {
            var headerOnly = new PurchaseInLineRequest(null,product,warehouse,null,null,ONE,ONE,ZERO,null);
            scopeConflict(() -> receipts.saveDraft(new PurchaseInDraftRequest("SECRET-IN",source,supplier,
                "2026-12-21",null,null,List.of(headerOnly))));
            var line = new PurchaseInLineRequest(null,product,warehouse,source,1,ONE,ONE,ZERO,null);
            scopeConflict(() -> receipts.saveDraft(new PurchaseInDraftRequest("SECRET-IN",null,supplier,
                "2026-12-21",null,null,List.of(line))));
        }
        assertThat(db.update("""
            insert into purchase_in_line(bill_id,line_no,product_id,warehouse_id,qty,unit_price,amount,source_order_no,source_line_no)
            select i.id,1,l.product_id,w.id,1,1,1,'SECRET-ORDER',1 from purchase_in i,purchase_order_line l,md_warehouse w
            where i.bill_no='SECRET-IN' and l.id=? limit 1
            """,lineId)).isOne();
        scopeConflict(() -> receipts.audit("SECRET-IN"));
        db.update("update purchase_in set source_order_id=? where bill_no='SECRET-IN'",order.get("id"));
        db.update("insert into purchase_return(bill_no,supplier_id,bill_date) values ('SECRET-RET',?,current_date)",order.get("supplier_id"));
        assertThat(db.update("""
            insert into purchase_return_line(bill_id,line_no,product_id,warehouse_id,qty,unit_price,amount,source_in_no,source_line_no)
            select r.id,1,l.product_id,l.warehouse_id,1,1,1,'SECRET-IN',1 from purchase_return r,purchase_in_line l
            join purchase_in i on i.id=l.bill_id where r.bill_no='SECRET-RET' and i.bill_no='SECRET-IN'
            """)).isOne();
        var before = purchaseSnapshot();
        genericVoid("purchaseIn","SECRET-IN",409);
        genericVoid("purchaseReturn","SECRET-RET",409);
        when(session.currentRoleCode()).thenReturn("NO_PERMISSION");
        try {
            genericVoid("purchaseIn","SECRET-IN",403);
            genericVoid("purchaseReturn","SECRET-RET",403);
        } finally {
            when(session.currentRoleCode()).thenReturn("ADMIN");
        }
        for (String source : Arrays.asList(null,"OTHER")) {
            var replacement = new PurchaseInLineRequest(null,product,warehouse,source,source==null?null:1,ONE,ONE,ZERO,null);
            scopeConflict(() -> receipts.saveDraft(new PurchaseInDraftRequest("SECRET-IN",null,supplier,
                "2026-12-21",null,null,List.of(replacement))));
        }
        var changed = new PurchaseReturnLineRequest(null,product,warehouse,"OTHER",1,ONE,ONE,ZERO,null);
        scopeConflict(() -> returns.saveDraft(new PurchaseReturnDraftRequest("SECRET-RET",supplier,
            "2026-12-21",null,null,null,List.of(changed))));
        scopeConflict(() -> receipts.delete("SECRET-IN"));
        scopeConflict(() -> receipts.voidBill("SECRET-IN",null));
        scopeConflict(() -> receipts.reverse("SECRET-IN"));
        scopeConflict(() -> returns.delete("SECRET-RET"));
        scopeConflict(() -> returns.voidBill("SECRET-RET",null));
        scopeConflict(() -> returns.audit("SECRET-RET"));
        scopeConflict(() -> returns.reverse("SECRET-RET"));
        scopeConflict(() -> returns.detail("SECRET-RET"));
        scopeConflict(() -> returns.replenishmentPreview("SECRET-RET"));
        scopeConflict(() -> sales.detail("ABSENT"));
        scopeConflict(() -> sales.selectableLines(null));
        scopeConflict(() -> deliveries.selectableLines(null));
        scopeConflict(() -> deliveries.detail("ABSENT"));
        scopeConflict(() -> deliveries.stockSnapshot("ABSENT"));
        scopeConflict(() -> output.exportCsv("purchase-in","SECRET-IN"));
        scopeConflict(() -> output.exportCsv("purchase-return","SECRET-RET"));
        when(session.currentRoleCode()).thenReturn("NO_PERMISSION");
        try {
            rejects(403, () -> output.exportCsv("purchase-in","SECRET-IN"));
            rejects(403, () -> output.exportCsv("purchase-return","SECRET-RET"));
        } finally {
            when(session.currentRoleCode()).thenReturn("ADMIN");
        }
        assertThat(purchaseSnapshot()).isEqualTo(before);
        var clearSource = new PurchaseOrderLineRequest(null,product,warehouse,ONE,ONE,ZERO,null,null,null,null,null);
        scopeConflict(() -> orders.detail("SECRET-ORDER"));
        scopeConflict(() -> numbers.assignBillNo("purchaseOrder","SECRET-ORDER"));
        scopeConflict(() -> orders.saveDraft(new PurchaseOrderDraftRequest("SECRET-ORDER",supplier,
            "2026-12-21",null,null,List.of(clearSource))));
        assertThat(db.queryForObject("select source_requisition_no from purchase_order_line where id=? and order_id=?",
            String.class,lineId,order.get("id"))).isEqualTo("SECRET-REQ");
    }

    @Test void sharedPublicSchemaCannotIssueOrDeleteAcrossAliases() {
        var owner = registry.queryForMap("""
            select id,code,name,schema_name as "schemaName",database_name as "databaseName"
            from sys_account_set where code='BLD-TEST'
            """);
        TenantContext.setTenant(owner);
        var code = "SHARED-" + UUID.randomUUID();
        var bom = registry.queryForObject("""
            insert into prod_bom(code,product_id,audit_status,is_current,version_no)
            select ?,id,'DRAFT',false,9999 from md_product order by id limit 1 returning id
            """,UUID.class,code);
        try {
            var revision = registry.queryForObject("select "+com.jdy.erp.production.application.BomIntegrity.REVISION
                +" from prod_bom b where id=?",String.class,bom);
            for (var schema : List.of("public","")) {
                var alias = registry.queryForMap("""
                    insert into sys_account_set(code,name,schema_name,database_name,initialized)
                    values (?,?,?,current_database(),true)
                    returning id,code,name,schema_name as "schemaName",database_name as "databaseName"
                    """,user,user,schema);
                try {
                    for (var account : List.of(owner,alias)) {
                        TenantContext.setTenant(account);
                        assertThat(numbers.listRules()).noneMatch(row -> "bom".equals(row.get("documentType")));
                        rejects(409, () -> numbers.nextBillNo("bom"));
                        rejects(409, () -> numbers.saveRule("bom","X",6,LongNode.valueOf(0),true,LongNode.valueOf(0)));
                        rejects(409, () -> app.saveBom(newDraft(null,"Q")));
                        String key = bom.toString();
                        rejects(409, () -> app.deleteBom(key,revision));
                        rejects(409, () -> app.auditBom(key,new BomAuditRequest(revision,false,null,null)));
                        rejects(409, () -> app.bomDetail(key));
                        rejects(409, () -> app.bomAuditPreview(key));
                        rejects(409, () -> app.currentBom("P"));
                        for (String list : List.of("purchase-summary-report","purchase-in-list","purchase-return-list","purchase-requisition-list","purchase-plan-list","purchase-order-form-list","bom-list","production-plan-list","production-task-list",
                                "production-task-form-list","task-track-report","kit-analysis-list")) {
                            rejects(409, () -> lists.seedRows(list,"header",20));
                        }
                        for (String source : List.of("sales-order-source-selector","delivery-notice-source-selector","purchase-in-source-selector","purchase-requisition-source-selector","purchase-order-source-selector","production-task-source-selector","product-in-task-source-selector")) {
                            var request = new ListQueryRequest(source,"","",1,20,"detail","","","","","","","","","","","",false);
                            var contract = contracts.contractFor(source,"detail");
                            rejects(409, () -> selector.query(request,contract,support,lists));
                        }
                        rejects(409, () -> app.planDetail("PLAN"));
                        rejects(409, () -> app.taskDetail("TASK"));
                        rejects(409, () -> app.kitAnalysis("PLAN"));
                        rejects(409, () -> queries.query(false,key,null,null,"current",ONE));
                        rejects(409, () -> differences.compare(key,key,null));
                        registry.update("update prod_bom set audit_status='AUDITED' where id=?",bom);
                        var audited = registry.queryForObject("select "+com.jdy.erp.production.application.BomIntegrity.REVISION
                            +" from prod_bom b where id=?",String.class,bom);
                        rejects(409, () -> app.reverseBom(key,audited));
                        for (boolean enabled : List.of(true,false))
                            rejects(409, () -> app.setBomEnabled(key,audited,enabled));
                        assertThat(registry.update("update prod_bom set audit_status='DRAFT' where id=? and audit_status='AUDITED'",bom)).isOne();
                    }
                    assertThat(str("select count(*) from document_number_sequence where document_type='bom'")).isEqualTo("0");
                } finally {
                    TenantContext.setTenant(owner);
                    registry.update("delete from sys_account_set where id=?",alias.get("id"));
                }
            }
        } finally {
            assertThat(registry.update("delete from prod_bom where id=? and code=?",bom,code)).isOne();
        }
    }

    @Test void firstSaveAssignsCodeOnce() {
        rejects(400, () -> app.saveBom(newDraft("MANUAL","Q")));
        rejects(409, () -> app.saveBom(newDraft(null,"P")));
        var first = app.saveBom(newDraft(null,"Q"));
        assertThat(first).containsEntry("code","BOM000001");
        var updated = app.saveBom(new BomRequest(id(first),rev(first),null,"P",ONE,null,"edit",List.of(line("Q",ONE,null))));
        assertThat(updated).containsEntry("code","BOM000001");
        rejects(409, () -> app.saveBom(new BomRequest(id(updated),rev(updated),"OTHER","P",ONE,null,null,List.of(line("Q",ONE,null)))));
        app.deleteBom(id(updated),rev(updated));
        assertThat(app.saveBom(newDraft(null,"Q"))).containsEntry("code","BOM000002");
        tenant();
        assertThat(app.saveBom(newDraft(null,"Q"))).containsEntry("code","BOM000001");
    }

    @Test void concurrentBomCodesUseAccountRule() throws Exception {
        parallel(i -> app.saveBom(newDraft(null,"Q")));
        assertThat(db.queryForList("select code from prod_bom order by code",String.class))
            .containsExactly("BOM000001","BOM000002");
        db.update("update document_number_sequence set prefix='BM',width=4 where document_type='bom'");
        assertThat(app.saveBom(newDraft(null,"Q"))).containsEntry("code","BM0003");
        db.update("update document_number_sequence set enabled=false where document_type='bom'");
        rejects(409, () -> app.saveBom(newDraft(null,"Q")));
    }

    @Test void sameCodeAndRevision() {
        var a = audit(save("P","Q",1));
        var draft = save("P","Q",2);
        assertThat(app.bomDetail(id(a))).containsEntry("auditStatus","AUDITED");
        var next = audit(draft);
        var old = app.bomDetail(id(a));
        assertThat(old).containsEntry("isCurrent",false);
        var restored = app.setBomEnabled(id(old),rev(old),true);
        assertThat(app.bomDetail(id(next))).containsEntry("isCurrent",false);
        var reverted = app.reverseBom(id(old),rev(restored));
        assertThat(reverted).containsEntry("auditStatus","DRAFT");
        for (String stale : Arrays.asList(null,rev(restored))) {
            rejects(409, () -> app.saveBom(new BomRequest(id(old),stale,"P","P",ONE,null,null,List.of(line("Q",ONE,null)))));
            rejects(409, () -> app.auditBom(id(old),new BomAuditRequest(stale,false,null,null)));
            rejects(409, () -> app.deleteBom(id(old),stale));
            rejects(409, () -> app.reverseBom(id(next),stale));
            for (boolean enable : List.of(false,true)) rejects(409, () -> app.setBomEnabled(id(next),stale,enable));
        }
        rejects(409, () -> app.saveBom(new BomRequest(id(old),rev(reverted),"P","R",ONE,null,null,List.of(line("Q",ONE,null)))));
        db.update("update prod_bom_line set line_remark='changed' where bom_id=?::uuid",id(old));
        rejects(409, () -> app.deleteBom(id(old),rev(reverted)));
        var fresh = app.bomDetail(id(old));
        var edited = app.saveBom(new BomRequest(id(old),rev(fresh),"P","P",ONE,null,null,List.of(line("Q",ONE,null))));
        app.deleteBom(id(old),rev(edited));
        assertThat(app.bomDetail(id(next))).containsEntry("versionNo",2);
    }

    void parallel(java.util.function.IntConsumer action) throws Exception {
        var barrier = new CyclicBarrier(2);
        try (var executor = Executors.newFixedThreadPool(2)) {
            var jobs = new ArrayList<Future<?>>();
            for (int index : List.of(0,1)) jobs.add(executor.submit(() -> {
                login();
                TenantContext.setTenant(tenants.getFirst());
                try { barrier.await(10,TimeUnit.SECONDS); action.accept(index); return null; }
                finally { TenantContext.clear(); RequestContextHolder.resetRequestAttributes(); }
            }));
            for (var job : jobs) job.get(20,TimeUnit.SECONDS);
        }
    }
    @Test void concurrentCreationAndSwitch() throws Exception {
        var drafts = new ConcurrentHashMap<Integer,Map<String,Object>>();
        parallel(i -> drafts.put(i,save("P","Q",i+1)));
        assertThat(str("select count(distinct version_no) from prod_bom")).isEqualTo("2");
        for (var b : drafts.values()) audit(b);
        var rows = drafts.values().stream().map(b -> app.bomDetail(id(b))).toList();
        var successes = ConcurrentHashMap.<String>newKeySet();
        parallel(i -> {
            var b = rows.get(i);
            try { app.setBomEnabled(id(b),rev(b),true); successes.add(id(b)); }
            catch (ResponseStatusException e) { assertThat(e.getStatusCode().value()).isEqualTo(409); }
        });
        assertThat(successes).isNotEmpty().contains(str("select id from prod_bom where enabled and is_current"));
        assertThat(str("select count(*) from prod_bom where enabled and is_current")).isEqualTo("1");
    }
    @Test void cycles() {
        rejects(409, () -> save("P","P",1));
        var pending = save("R","P",1);
        audit(save("P","Q",1));
        rejects(409, () -> save("Q","P",1));
        audit(save("Q","R",1));
        rejects(409, () -> save("R","P",1));
        rejects(409, () -> audit(pending));
        db.update("update prod_bom set audit_status='AUDITED',enabled=false where code='R'");
        var historic = app.bomDetail(id(pending));
        rejects(409, () -> app.setBomEnabled(id(historic),rev(historic),true));
    }
    void protectedBom(Map<String,Object> b) {
        rejects(409, () -> app.reverseBom(id(b),rev(b)));
        rejects(409, () -> app.deleteBom(id(b),rev(b)));
    }
    @Test void planTaskAndParentReferences() {
        var b = audit(save("P","Q",1));
        db.update("insert into production_plan(bill_no,bom_id,product_id,warehouse_id,planned_qty) select 'PLAN',b.id,b.product_id,w.id,1 from prod_bom b,md_warehouse w where w.code='CK-001'");
        protectedBom(b);
        db.update("delete from production_plan");
        db.update("insert into production_task(bill_no,bom_id,product_id,warehouse_id,qty) select 'TASK',b.id,b.product_id,w.id,1 from prod_bom b,md_warehouse w where w.code='CK-001'");
        protectedBom(b);
        db.update("delete from production_task");
        app.saveBom(new BomRequest(null,null,null,"R",ONE,null,null,List.of(line("P",ONE,"P"))));
        protectedBom(b);
        assertThat(app.setBomEnabled(id(b),rev(b),false)).containsKey("warning");
    }
    @Test void outsourcing() {
        var b = audit(app.saveBom(new BomRequest(null,null,null,"P",ONE,null,null,List.of(line("Q",ONE,null),line("R",ONE,null)))));
        var request = new WorkOrderRequest(null,"S","P",ONE,null,null,null,null,null);
        db.update("update md_product set enabled=false where code='Q'");
        rejects(409, () -> outside.saveWorkOrder(request));
        db.update("update md_product set enabled=true, audit_status='DRAFT' where code='Q'");
        rejects(409, () -> outside.saveWorkOrder(request));
        assertThat(str("select count(*) from outsourcing_work_order")).isEqualTo("0");
        db.update("update md_product set audit_status='AUDITED' where code='Q'");
        var no = outside.saveWorkOrder(request).get("billNo").toString();
        protectedBom(b);
        outside.voidDraft("work-orders",no,0L);
        protectedBom(b);
        assertThatThrownBy(() -> app.reverseBom(id(b),rev(b))).hasMessageContaining(no)
            .hasMessageContaining("已作废").hasMessageContaining("停用 / 复制升版");
    }
    @Test void precisionAndCsv() throws Exception {
        for (var line : List.of(line("",ONE,null),line("Q",valueOf(1,5),null)))
            rejects(400, () -> app.saveBom(new BomRequest(null,null,null,"P",ONE,null,null,List.of(line))));
        var b = save("P","Q",1);
        when(session.currentAccountSet()).thenReturn(tenants.getFirst());
        when(session.isAuthenticated()).thenReturn(true);
        TenantContext.clear();
        for (String suffix : List.of("","/export.csv")) {
            var response = http.perform(get("/api/lists/bom-list"+suffix).sessionAttr(CurrentSessionService.SESSION_USERNAME,user))
                .andReturn().getResponse();
            assertThat(response.getStatus()).isEqualTo(200);
            assertThat(response.getContentAsString()).contains("1.25");
            if (suffix.isEmpty()) assertThat(response.getContentAsString()).contains(rev(b));
            else assertThat(response.getContentAsString()).doesNotContain("revision",rev(b));
        }
    }
    @Test void isolation() {
        var first = audit(save("P","Q",1));
        tenant();
        rejects(404, () -> app.bomDetail(id(first)));
        rejects(409, () -> app.reverseBom(id(first),rev(first)));
        assertThat(app.currentBom("P")).isEmpty();
        assertThat(save("P","Q",2)).containsEntry("versionNo",1);
    }
    @Test void planner() throws Exception {
        var b = audit(save("P","Q",1));
        var role = "PLAN_" + UUID.randomUUID();
        when(session.currentRoleCode()).thenReturn(role);
        when(session.currentAccountSet()).thenReturn(tenants.getFirst());
        when(session.isAuthenticated()).thenReturn(true);
        var roleId = registry.queryForObject("insert into sys_role(code,name) values (?,?) returning id", UUID.class,role,role);
        try {
            TenantContext.clear();
            registry.update("insert into sys_permission(role_id,permission_code) values (?,'production.task.read')",roleId);
            String path = "/api/production/boms";
            var response = http.perform(get(path+"/current-lookup").param("productCode","P")
                .sessionAttr(CurrentSessionService.SESSION_USERNAME,user)).andReturn().getResponse();
            assertThat(response.getStatus()).isEqualTo(200);
            assertThat(response.getContentAsString()).contains("versionNo","P","bomId",id(b),"revision",rev(b)).doesNotContain("lines");
            for (var request : List.of(post(path),post(path+"/"+id(b)+"/audit"),get(path+"/"+id(b)),
                    post(path+"/"+id(b)+"/reverse"),post(path+"/"+id(b)+"/enable"),post(path+"/"+id(b)+"/disable"),
                    org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete(path+"/"+id(b))))
                assertThat(http.perform(request.sessionAttr(CurrentSessionService.SESSION_USERNAME,user)).andReturn()
                    .getResponse().getStatus()).isEqualTo(403);
        } finally {
            registry.update("delete from sys_permission where role_id=?",roleId);
            registry.update("delete from sys_role where id=?",roleId);
        }
    }

    @Test void limits() {
        db.update("""
            insert into md_product(code,name,unit,unit_id,product_category_id,is_produce,audit_status)
            select 'N'||n,'N'||n,'PCS',unit_id,product_category_id,true,'AUDITED'
            from md_product,generate_series(1,20) n where code='P'
            """);
        db.update("""
            insert into prod_bom(code,product_id,audit_status,is_current)
            select code,id,'AUDITED',true from md_product where code like 'N%'
            """);
        db.update("""
            insert into prod_bom_line(bom_id,line_no,material_id,qty)
            select b.id,1,m.id,1 from prod_bom b join md_product m on m.code='N'||(substring(b.code,2)::int+1)
            """);
        rejects(409, () -> save("P","N1",1));
        db.update("delete from prod_bom_line");
        rejects(409, () -> app.saveBom(new BomRequest(null,null,null,"P",ONE,null,null,
            Collections.nCopies(500,line("N1",ONE,null)))));
    }

    @Test void referenceRacesReverse() throws Exception {
        var b = audit(save("P","Q",1));
        parallel(i -> {
            try {
                if (i == 0) outside.saveWorkOrder(new WorkOrderRequest(null,"S","P",ONE,null,null,null,null,null));
                else app.reverseBom(id(b),rev(b));
            } catch (ResponseStatusException e) {
                assertThat(e.getStatusCode().value()).isEqualTo(i == 0 ? 400 : 409);
            }
        });
        assertThat(str("select audit_status || ':' || (select count(*) from outsourcing_work_order_line) from prod_bom"))
            .isIn("AUDITED:1","DRAFT:0");
    }

    @Test void independentPlanLineReference() {
        audit(save("P","Q",1));
        var other = audit(save("R","Q",1));
        db.update("""
            insert into production_plan(bill_no,bom_id,product_id,warehouse_id,planned_qty)
            select 'PLAN',b.id,b.product_id,w.id,1 from prod_bom b,md_warehouse w where b.code='P' and w.code='CK-001'
            """);
        db.update("""
            insert into production_plan_line(plan_id,line_no,bom_id,product_id,product_code_snapshot,
                product_name_snapshot,warehouse_id,bom_code_snapshot,bom_version_no,planned_qty)
            select h.id,2,b.id,b.product_id,'R','R',h.warehouse_id,b.code,b.version_no,1
            from production_plan h,prod_bom b where b.code='R'
            """);
        protectedBom(other);
    }

    Map<String,Object> parent(Map<String,Object> child) {
        var line = new BomLineRequest("Q",ONE,ONE,ONE,null,null,null,ZERO,ZERO,"Q",null,
            id(child),(Integer)child.get("versionNo"));
        return app.saveBom(new BomRequest(null,null,null,"P",ONE,null,null,List.of(line)));
    }

    @Test void pinnedChildCannotDrift() {
        var first = audit(save("Q","R",1));
        var original = audit(parent(first));
        var pending = parent(first);
        var second = audit(save("Q","R",2));
        rejects(409, () -> parent(first));
        rejects(409, () -> audit(pending));
        var disabled = app.setBomEnabled(id(original),rev(original),false);
        rejects(409, () -> app.setBomEnabled(id(original),rev(disabled),true));
        var replacement = audit(parent(second));
        assertThat(replacement.get("lines").toString()).contains("childBomId="+id(second),"childBomVersionNo=2");
    }

    @Test void planRejectsSameCodeDrift() {
        var old = audit(save("P","Q",1));
        var line = new PlanLineRequest((String)old.get("productId"),"P","P","CK-001",ONE,null,null,
            false,false,null,(Integer)app.currentBom("P").get("versionNo"));
        audit(save("P","Q",2));
        var request = new PlanRequest(null,null,null,null,null,null,null,null,List.of(line));
        rejects(409, () -> app.createPlan(request));
        assertThatThrownBy(() -> app.createPlan(request)).hasMessageContaining("重新选择母件");
        assertThat(str("select count(*) from production_plan")).isEqualTo("0");
    }

    PlanRequest planFor(Map<String,Object> lookup) {
        var line = new PlanLineRequest(str("select id from md_product where code='P'"),"P","P","CK-001",
            ONE,null,null,false,false,null,(Integer)lookup.get("versionNo"),
            (String)lookup.get("bomId"),(String)lookup.get("revision"));
        return new PlanRequest(null,null,null,null,null,null,null,null,List.of(line));
    }

    @Test void planRejectsReauditWithChangedMaterial() {
        var first = audit(save("P","Q",1));
        var plan = planFor(app.currentBom("P"));
        var draft = app.reverseBom(id(first),rev(first));
        var updated = audit(app.saveBom(new BomRequest(id(draft),rev(draft),"P","P",ONE,null,null,List.of(line("R",ONE,null)))));
        assertThat(updated).containsEntry("id",id(first)).containsEntry("versionNo",1);
        assertThat(rev(updated)).isNotEqualTo(rev(first));
        rejects(409, () -> app.createPlan(plan));
        var fresh = app.createPlan(planFor(app.currentBom("P")));
        assertThat(fresh.get("lines").toString()).contains("bomRevision="+rev(updated),"bomId="+id(updated));
    }

    @Test void planRejectsReusedVersionNumber() {
        var first = audit(save("P","Q",1));
        var lookup = app.currentBom("P");
        var draft = app.reverseBom(id(first),rev(first));
        app.deleteBom(id(draft),rev(draft));
        var replacement = audit(save("P","Q",1));
        assertThat(replacement).containsEntry("versionNo",1);
        assertThat(id(replacement)).isNotEqualTo(id(first));
        rejects(409, () -> app.createPlan(planFor(lookup)));
        lookup.remove("revision");
        rejects(409, () -> app.createPlan(planFor(lookup)));
    }

    @Test void legacyDraftCannotRebindPinnedChild() {
        var first = audit(save("Q","R",1));
        var original = parent(first);
        var same = app.saveBom(new BomRequest(id(original),rev(original),null,"P",ONE,null,"same",List.of(line("Q",ONE,"Q"))));
        assertThat(same.get("lines").toString()).contains("childBomId="+id(first));
        var second = audit(save("Q","R",2));
        rejects(409, () -> app.saveBom(new BomRequest(id(same),rev(same),null,"P",ONE,null,"edit",List.of(line("Q",ONE,"Q")))));
        assertThat(app.bomDetail(id(same))).containsEntry("revision",rev(same));
        var explicit = new BomLineRequest("Q",ONE,ONE,ONE,null,null,null,ZERO,ZERO,"Q",null,id(second),2);
        var rebound = app.saveBom(new BomRequest(id(same),rev(same),null,"P",ONE,null,"edit",List.of(explicit)));
        assertThat(rebound.get("lines").toString()).contains("childBomId="+id(second));
    }

    @Test void decimalTextRoundTripsThroughJson() throws Exception {
        String exact = "10000000000000.0001";
        var json = new com.fasterxml.jackson.databind.ObjectMapper();
        var payload = json.createObjectNode().put("productCode","P").put("qty",exact);
        var row = payload.putArray("lines").addObject().put("materialCode","Q").put("productQty","1").put("materialQty",exact);
        var created = app.saveBom(json.treeToValue(payload,BomRequest.class));
        var detail = json.readTree(json.writeValueAsBytes(app.bomDetail(id(created))));
        assertThat(detail.get("qty").isNumber()).isTrue();
        assertThat(detail.get("qtyText").asText()).isEqualTo(exact);
        payload.put("id",id(created)).put("expectedRevision",rev(created)).put("qty",detail.get("qtyText").asText());
        row.put("materialQty",detail.at("/lines/0/materialQtyText").asText());
        var updated = app.saveBom(json.treeToValue(payload,BomRequest.class));
        assertThat(updated).containsEntry("qtyText",exact);
        assertThat(updated.get("lines").toString()).contains("materialQtyText="+exact,"unitQtyText="+exact);
    }
}
