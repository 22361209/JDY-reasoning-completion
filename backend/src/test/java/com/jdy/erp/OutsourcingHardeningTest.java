package com.jdy.erp;
import com.jdy.erp.outsourcing.application.OutsourcingDocumentAppService;
import com.jdy.erp.outsourcing.application.OutsourcingDocumentAppService.*;
import com.jdy.erp.outsourcing.api.OutsourcingController;
import com.jdy.erp.reports.api.ReportQueryController;
import org.springframework.web.server.ResponseStatusException;
import java.util.concurrent.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.when;
import com.jdy.erp.system.api.ListStubController;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static java.math.BigDecimal.*;
import com.jdy.erp.system.security.*;
import com.jdy.erp.system.tenant.*;
import java.util.*;
import org.junit.jupiter.api.*;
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
// Release the disposable tenant pools before the next integration class starts.
@org.springframework.test.annotation.DirtiesContext(classMode=org.springframework.test.annotation.DirtiesContext.ClassMode.AFTER_CLASS)
class OutsourcingHardeningTest {
    @Autowired org.springframework.test.web.servlet.MockMvc http;
    @Autowired com.jdy.erp.system.tenant.TenantJdbc db;
    @Autowired com.jdy.erp.system.tenant.AccountLifecycle nativeLifecycle;
    @Autowired com.jdy.erp.system.tenant.TenantDataSourceRegistry routes;
    @Autowired @Qualifier("platformJdbcTemplate")
    com.jdy.erp.system.tenant.PlatformJdbc registry;
    @Autowired @Qualifier("platformTransactionManager")
    PlatformTransactionManager platform;
    @Autowired TenantDataScopeService scopes;
    @Autowired PasswordHashService hashes;
    @MockitoBean CurrentSessionService session;

    final List<Map<String, Object>> tenants = new ArrayList<>();

    final String user = "outs_" + UUID.randomUUID();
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
        var name = "outs_" + UUID.randomUUID().toString().replace("-", "").substring(0, 16);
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
    }

    @AfterEach
    void cleanup() {
        TenantContext.clear();
        RequestContextHolder.resetRequestAttributes();
        for (var info : tenants) routes.evictAndClose(info.get("id").toString());
    }

    String str(String sql) { return db.queryForObject(sql, String.class); }

    @Autowired OutsourcingDocumentAppService service;
    @Autowired OutsourcingController controller;
    @Autowired ListStubController lists;
    @Autowired PermissionGuardInterceptor guard;
    @Autowired ReportQueryController reports;

    void bom() {
        db.update("""
            update md_product set default_warehouse_id=w.id, default_warehouse_code=w.code
            from md_warehouse w where w.code='CK-001'
            """);
        db.update("insert into prod_bom(code, product_id, audit_status, is_current) select 'B',id,'AUDITED',true from md_product where code='P'");
        db.update("insert into prod_bom_line(bom_id,line_no,material_id,qty,unit_qty) select b.id,1,p.id,2,2 from prod_bom b,md_product p where p.code='Q'");
    }

    WorkOrderRequest draft(String no, Long version, String source) {
        return new WorkOrderRequest(no,"S","P",valueOf(4),null,null,source,null,version);
    }

    String no(Map<String,Object> row) { return (String) row.get("billNo"); }
    QtyRequest qty(int n) { return new QtyRequest(valueOf(n)); }

    String order() {
        bom();
        var no = no(service.saveWorkOrder(draft(null,null,null)));
        service.auditWorkOrder(no,0L);
        return no;
    }

    void stock(String product, int expected) {
        assertThat(db.queryForObject("""
            select qty_available from inv_stock_balance b join md_product p on b.product_id=p.id
            where p.code=? and qty_available=qty_on_hand
            """, java.math.BigDecimal.class, product)).isEqualByComparingTo(valueOf(expected));
    }

    void fails(int expected, Runnable action) {
        assertThatThrownBy(action::run).isInstanceOfSatisfying(ResponseStatusException.class,
            ex -> assertThat(ex.getStatusCode().value()).isEqualTo(expected));
    }

    @Test
    void postingAndRollbackChain() throws Exception {
        var w = order();
        var i = no(service.pushIssue(w));
        service.auditIssue(i,0L);
        stock("Q",2);
        assertThat(str("select count(*) from inv_stock_txn where source_bill_type='OUTSOURCING_MATERIAL_ISSUE'")).isEqualTo("1");
        var r = no(service.pushReceipt(w,qty(4)));
        service.auditReceipt(r,0L);
        stock("P",14);
        var a = no(service.pushReturn(r,qty(1)));
        var b = no(service.pushScrap(r,qty(3)));
        service.auditReturn(a);
        stock("P",13);
        service.auditScrap(b);
        stock("P",10);
        var response = MockMvcBuilders.standaloneSetup(reports).build().perform(get("/api/reports/inventory-movement-detail")
            .sessionAttr(CurrentSessionService.SESSION_USERNAME,user).param("dateFrom","2001-01-01").param("dateTo","2099-12-31"))
            .andReturn().getResponse();
        assertThat(response.getContentAsString(java.nio.charset.StandardCharsets.UTF_8)).contains("委外产品退货");
        fails(409, () -> service.reverseReceipt(r,1L));
        service.reverseScrap(b);
        stock("P",13);
        service.reverseReturn(a);
        stock("P",14);
        fails(409, () -> service.reverseReceipt(r,1L));
        service.voidDraft("returns",a,2L);
        service.voidDraft("scraps",b,2L);
        service.reverseReceipt(r,1L);
        stock("P",10);
        fails(409, () -> service.reverseIssue(i,0L));
        service.voidDraft("receipts",r,2L);
        service.reverseIssue(i,1L);
        stock("Q",10);
        fails(409, () -> service.reverseWorkOrder(w,1L));
        service.voidDraft("issues",i,2L);
        service.reverseWorkOrder(w,1L);
        service.voidDraft("work-orders",w,2L);
        assertThat(str("select count(*) from inv_stock_txn")).isEqualTo("8");
    }

    @Test
    void insufficientStockRollsBack() {
        var w = order();
        var i = no(service.pushIssue(w));
        db.update("update inv_stock_balance set qty_on_hand=0,qty_available=0");
        fails(409, () -> service.auditIssue(i,0L));
        assertThat(service.issueDetail(i)).containsEntry("status","DRAFT");
        db.update("update inv_stock_balance set qty_on_hand=8,qty_available=8");
        service.auditIssue(i,0L);
        var r = no(service.pushReceipt(w,qty(4)));
        service.auditReceipt(r,0L);
        var a = no(service.pushReturn(r,qty(2)));
        var b = no(service.pushScrap(r,qty(2)));
        db.update("update inv_stock_balance set qty_on_hand=0,qty_available=0");
        fails(409, () -> service.auditReturn(a));
        fails(409, () -> service.auditScrap(b));
        assertThat(service.returnDetail(a)).containsEntry("status","DRAFT");
        assertThat(service.scrapDetail(b)).containsEntry("status","DRAFT");
        assertThat(str("select count(*) from outsourcing_receipt_line where returned_qty+scrapped_qty=0")).isEqualTo("1");
        assertThat(str("select count(*) from inv_stock_txn")).isEqualTo("2");
    }

    List<String> race(Callable<Map<String,Object>> first, Callable<Map<String,Object>> second) throws Exception {
        var barrier = new CyclicBarrier(2);
        try (var pool = Executors.newFixedThreadPool(2)) {
            var jobs = List.of(first,second).stream().map(action -> pool.submit(() -> {
                login();
                TenantContext.setTenant(tenants.get(0));
                try {
                    barrier.await(10,TimeUnit.SECONDS);
                    return no(action.call());
                } catch (ResponseStatusException e) {
                    return "blocked:" + e.getStatusCode().value();
                } finally {
                    TenantContext.clear();
                    RequestContextHolder.resetRequestAttributes();
                }
            })).toList();
            return List.of(jobs.get(0).get(20,TimeUnit.SECONDS),jobs.get(1).get(20,TimeUnit.SECONDS));
        }
    }

    @Test
    void singlePushAndSharedCapacity() throws Exception {
        var w = order();
        var issues = race(() -> service.pushIssue(w),() -> service.pushIssue(w));
        var receipts = race(() -> service.pushReceipt(w,qty(4)),() -> service.pushReceipt(w,qty(4)));
        assertThat(issues).allMatch(no -> !no.startsWith("blocked:")).doesNotHaveDuplicates();
        assertThat(receipts).allMatch(no -> !no.startsWith("blocked:")).doesNotHaveDuplicates();
        assertThat(str("select count(*) from outsourcing_material_issue")).isEqualTo("2");
        assertThat(str("select count(*) from outsourcing_receipt")).isEqualTo("2");
        service.auditIssue(issues.getFirst(),0L);
        stock("Q",2);
        var r = receipts.getFirst();
        service.auditReceipt(r,0L);
        stock("P",14);
        var a = no(service.pushReturn(r,qty(3)));
        var b = no(service.pushScrap(r,qty(3)));
        assertThat(race(() -> service.auditReturn(a),() -> service.auditScrap(b))).containsExactlyInAnyOrder("blocked:409",
            "AUDITED".equals(service.returnDetail(a).get("status")) ? a : b);
        stock("P",11);
        assertThat(str("select count(*) from outsourcing_receipt_line where returned_qty+scrapped_qty=3")).isEqualTo("1");
    }

    @Test
    void pushAndReverseSerialize() throws Exception {
        var w = order();
        var outcome = race(() -> service.pushIssue(w),() -> service.reverseWorkOrder(w,1L));
        if (outcome.getFirst().startsWith("blocked:")) {
            assertThat(outcome).containsExactly("blocked:400", w);
        } else {
            assertThat(outcome).containsExactly(no(service.issueDetail(outcome.getFirst())), "blocked:409");
        }
        assertThat(str("select count(*) from outsourcing_material_issue i join outsourcing_work_order w on w.id=i.source_work_order_id where w.status <> 'AUDITED'")).isEqualTo("0");
    }

    @Test
    void staleDraftVoidAndQuantity() {
        bom();
        var w = no(service.saveWorkOrder(draft(null,null,null)));
        service.saveWorkOrder(draft(w,0L,null));
        fails(409, () -> service.saveWorkOrder(draft(w,0L,null)));
        fails(409, () -> service.saveWorkOrder(draft(w,null,null)));
        service.auditWorkOrder(w,1L);
        fails(409, () -> service.voidDraft("work-orders",w,2L));
        var i = no(service.pushIssue(w));
        fails(409, () -> service.voidDraft("issues",i,null));
        fails(409, () -> service.voidDraft("issues",i,1L));
        service.voidDraft("issues",i,0L);
        assertThat(service.issueDetail(i)).containsEntry("status","VOID");
        var second=no(service.pushIssue(w));
        assertThat(second).isNotEqualTo(i);
        service.auditIssue(second,0L);
        var r = no(service.pushReceipt(w,qty(4)));
        service.auditReceipt(r,0L);
        for (var invalid : Arrays.asList(null,new QtyRequest(null),qty(0),qty(-1),new QtyRequest(valueOf(12345,5)))) {
            if (invalid!=null && invalid.qty()!=null) fails(400, () -> service.pushReceipt(w,invalid));
            fails(400, () -> service.pushReturn(r,invalid));
            fails(400, () -> service.pushScrap(r,invalid));
        }
    }

    @Test
    void sourceProductAndRemainingQuantity() throws Exception {
        bom();
        db.update("insert into production_task(bill_no,bom_id,product_id,warehouse_id,qty) select 'T',b.id,b.product_id,w.id,4 from prod_bom b,md_warehouse w where w.code='CK-001'");
        db.update("insert into production_completion(bill_no,task_id,qty,status) select 'C',id,4,'AUDITED' from production_task");
        db.update("insert into production_completion_line(completion_id,line_no,product_id,warehouse_id,qty) select c.id,1,p.id,w.id,4 from production_completion c,md_product p,md_warehouse w where p.code='Q' and w.code='CK-001'");
        fails(400, () -> service.saveWorkOrder(draft(null,null,"C")));
        db.update("update production_completion_line set product_id=(select id from md_product where code='P'),qty=3");
        fails(400, () -> service.saveWorkOrder(draft(null,null,"C")));
        db.update("update production_completion_line set qty=4");
        var results = race(() -> service.saveWorkOrder(draft(null,null,"C")),
            () -> service.saveWorkOrder(draft(null,null,"C")));
        assertThat(results).containsOnlyOnce("blocked:400");
        assertThat(str("select count(*) from outsourcing_work_order")).isEqualTo("1");
        var w = str("select bill_no from outsourcing_work_order");
        assertThat(results).contains(w);
        assertThat(service.saveWorkOrder(draft(w,0L,"C"))).containsEntry("version",1L);
        fails(400, () -> service.saveWorkOrder(draft(null,null,"C")));
        service.voidDraft("work-orders",w,1L);
        assertThat(no(service.saveWorkOrder(draft(null,null,"C")))).isNotEqualTo(w);
    }

    @Test
    void auditRechecksLimitsAndDecimalDetail() {
        var w = order();
        var i = no(service.pushIssue(w));
        db.update("update outsourcing_work_order_component set issued_qty=1");
        assertThat(service.issueDetail(i)).containsEntry("overIssued",true);
        stock("Q",10);
        var r = no(service.pushReceipt(w,new QtyRequest(valueOf(325,2))));
        var lines = (List<?>) service.receiptDetail(r).get("lines");
        assertThat(((Map<?,?>) lines.getFirst()).get("qty")).isEqualTo("3.25");
        assertThat(service.pushReceipt(w,qty(1))).doesNotContainEntry("billNo",r);
        db.update("update outsourcing_work_order_line set received_qty=1");
        fails(409, () -> service.auditReceipt(r,0L));
        stock("P",10);
        assertThat(str("select count(*) from inv_stock_txn")).isEqualTo("0");
        db.update("update outsourcing_work_order set status='DRAFT'");
        fails(409, () -> service.auditReceipt(r,0L));
        fails(409, () -> service.auditIssue(i,0L));
    }

    @Test
    void tenantAndDeniedPermissions() throws Exception {
        var w = order();
        service.auditIssue(no(service.pushIssue(w)),0L);
        tenant();
        assertThat(str("select count(*) from outsourcing_work_order")).isEqualTo("0");
        assertThat(str("select count(*) from inv_stock_txn")).isEqualTo("0");
        stock("Q",10);
        var mvc = MockMvcBuilders.standaloneSetup(controller,lists).addInterceptors(guard).build();
        when(session.currentRoleCode()).thenReturn("NO_PERMISSION");
        for (var request : List.of(get("/api/outsourcing/work-orders/"+w),post("/api/outsourcing/issues/X/void"),
                post("/api/outsourcing/work-orders/"+w+"/audit"),post("/api/outsourcing/work-orders/"+w+"/reverse"),
                get("/api/lists/outsourcing-issue-list/export.csv"),get("/api/lists/outsourcing-work-order-issue-source-selector"))) {
            assertThat(mvc.perform(request.sessionAttr(CurrentSessionService.SESSION_USERNAME,user)).andReturn().getResponse().getStatus()).as(request.toString()).isEqualTo(403);
        }
    }

    @Test
    void staleWindowCannotAuditOrReverse() throws Exception {
        bom();
        var w = no(service.saveWorkOrder(draft(null,null,null)));
        var edited = new WorkOrderRequest(w,"S","P",valueOf(3),null,"乙修改",null,null,0L);
        assertThat(service.saveWorkOrder(edited)).containsEntry("version",1L);
        var mvc = MockMvcBuilders.standaloneSetup(controller).build();
        var path = "/api/outsourcing/work-orders/" + w;
        for (var action : List.of("/audit","/reverse")) {
            assertThat(mvc.perform(post(path+action)).andReturn().getResponse().getStatus()).isEqualTo(409);
            assertThat(mvc.perform(post(path+action).contentType("application/json").content("{\"expectedVersion\":0}"))
                .andReturn().getResponse().getStatus()).isEqualTo(409);
            var unchanged = service.workOrderDetail(w);
            assertThat(unchanged).containsEntry("remark","乙修改")
                .containsEntry("version",action.equals("/audit") ? 1L : 2L)
                .containsEntry("status",action.equals("/audit") ? "DRAFT" : "AUDITED");
            if (action.equals("/audit")) {
                assertThat(service.auditWorkOrder(w,1L)).containsEntry("version",2L);
            } else {
                fails(409, () -> service.reverseWorkOrder(w,1L));
                assertThat(service.reverseWorkOrder(w,2L)).containsEntry("version",3L);
            }
        }
    }

    @Test
    void retiredListAndExportRequireSessionBeforeGone() throws Exception {
        when(session.currentAccountSet()).thenReturn(tenants.getFirst());
        when(session.isAuthenticated()).thenAnswer(invocation -> {
            var attributes = (ServletRequestAttributes) RequestContextHolder.currentRequestAttributes();
            var requestSession = attributes.getRequest().getSession(false);
            return requestSession != null && user.equals(requestSession.getAttribute(CurrentSessionService.SESSION_USERNAME));
        });
        TenantContext.clear();
        assertThat(http.perform(get("/api/outsourcing/vendor-pool/summary")).andReturn().getResponse().getStatus()).isEqualTo(401);
        for (var suffix : List.of("","/export.csv")) {
            var path = "/api/lists/outsourcing-surface-list" + suffix;
            assertThat(http.perform(get(path)).andReturn().getResponse().getStatus()).isEqualTo(401);
            var response = http.perform(get(path).sessionAttr(CurrentSessionService.SESSION_USERNAME,user))
                .andReturn().getResponse();
            assertThat(response.getStatus()).isEqualTo(410);
            assertThat(response.getContentAsString()).doesNotContain("supplier", "qty");
        }
    }

    @Test
    void voidRequiresReadAndDelete() throws Exception {
        bom();
        var w = no(service.saveWorkOrder(draft(null,null,null)));
        var role = "OUT_" + UUID.randomUUID();
        when(session.currentRoleCode()).thenReturn(role);
        when(session.currentAccountSet()).thenReturn(tenants.getFirst());
        when(session.isAuthenticated()).thenReturn(true);
        var id = registry.queryForObject("insert into sys_role(code,name) values (?,?) returning id", UUID.class,role,role);
        try {
            TenantContext.clear();
            for (var permission : List.of("read","delete")) {
                registry.update("insert into sys_permission(role_id,permission_code) values (?,?)",id,"production.document."+permission);
                if (permission.equals("read")) {
                    for (var path:List.of("pool-scraps/draft","material-returns/draft","work-orders/X/audit-and-issue","work-orders/X/close"))
                        assertThat(http.perform(post("/api/outsourcing/"+path).header("X-Account-Set-Id",session.currentAccountSet().get("id")).sessionAttr(CurrentSessionService.SESSION_USERNAME,user))
                            .andReturn().getResponse().getStatus()).isEqualTo(403);
                    assertThat(http.perform(get("/api/outsourcing/vendor-pool/summary").header("X-Account-Set-Id",session.currentAccountSet().get("id")).sessionAttr(CurrentSessionService.SESSION_USERNAME,user))
                        .andReturn().getResponse().getStatus()).isEqualTo(200);
                }
                var request = post("/api/outsourcing/work-orders/"+w+"/void")
                    .header("X-Account-Set-Id",session.currentAccountSet().get("id")).sessionAttr(CurrentSessionService.SESSION_USERNAME,user)
                    .contentType("application/json").content("{\"expectedVersion\":0}");
                var result = http.perform(request).andReturn();
                assertThat(result.getResponse().getStatus()).as("%s %s",permission,result.getResolvedException())
                    .isEqualTo(permission.equals("read") ? 403 : 200);
            }
            TenantContext.setTenant(tenants.getFirst());
            assertThat(service.workOrderDetail(w)).containsEntry("status","VOID");
        } finally {
            registry.update("delete from sys_permission where role_id=?",id);
            registry.update("delete from sys_role where id=?",id);
        }
    }

    String make(String p,int n,String mode) {
        return no(service.saveWorkOrder(new WorkOrderRequest(null,"S",p,valueOf(n),null,null,null,null,null,mode)));
    }
    UUID warehouse() { return UUID.fromString(str("select id from md_warehouse where code='CK-001'")); }
    Item item(int n) {
        return new Item(1,warehouse(),valueOf(n),valueOf(n),UUID.fromString(str("select id from md_product where code='Q'")),"Q",null,"盘点");
    }
    String send(String w,int n,boolean over) {
        var i=no(service.pushIssue(w));
        assertThat(service.saveBatch(i,new Batch(0L,null,"分批",null,null,null,List.of(item(n)),null),true))
            .containsEntry("overIssued",over);
        fails(409,()->service.auditIssue(i,0L));
        service.auditIssue(i,1L);
        return i;
    }
    void balance(int expected) {
        assertThat(db.queryForObject("select qty_balance from outsourcing_vendor_pool_balance",java.math.BigDecimal.class))
            .isEqualByComparingTo(valueOf(expected));
    }
    void receive(String w,int n) {
        var receipt=no(service.pushReceipt(w,null));
        service.saveBatch(receipt,new Batch(0L,null,null,"VENDOR_POOL",warehouse(),valueOf(n),null,null),false);
        service.auditReceipt(receipt,1L);
    }

    @Autowired com.jdy.erp.masterdata.application.MasterDataImportService imports;

    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.CsvSource({"VENDOR_POOL,2","BACKFLUSH_WAREHOUSE,2",
        "BACKFLUSH_WAREHOUSE,2.1234","VENDOR_SUPPLIED,2"})
    void importedSupplyModes(String mode, java.math.BigDecimal usage) throws Exception {
        db.update("update md_product set is_produce=true where code='P'");
        var bytes = BomHardeningTest.workbook(sheet -> BomHardeningTest.importLine(sheet,2,"P","Q",usage.toPlainString(),"测试"));
        var missing = imports.preview("bom","missing.xlsx",bytes.length,new java.io.ByteArrayInputStream(bytes),1,10);
        assertThat(missing.errorRows()).isOne();
        assertThat(str("select count(*) from inv_stock_txn")).isEqualTo("0");
        assertThat(str("select count(*) from outsourcing_vendor_pool_balance")).isEqualTo("0");
        db.update("update md_product set default_warehouse_id=?,default_warehouse_code='CK-001'",warehouse());
        var job = imports.preview("bom","bom.xlsx",bytes.length,new java.io.ByteArrayInputStream(bytes),1,10);
        assertThat(imports.confirm(job.id(),1,10).status()).isEqualTo("COMMITTED");
        var id = str("select id from prod_bom");
        var revision = production.bomDetail(id).get("revision").toString();
        production.auditBom(id,new com.jdy.erp.production.application.ProductionTaskAppService.BomAuditRequest(revision,false,null,null));
        var order = make("P",1,mode);
        service.auditWorkOrder(order,0L);
        if ("VENDOR_POOL".equals(mode)) {
            send(order,2,false);
            balance(2);
            receive(order,1);
            balance(0);
        } else {
            var receipt = no(service.pushReceipt(order,null));
            if ("BACKFLUSH_WAREHOUSE".equals(mode)) {
                service.saveBatch(receipt,new Batch(0L,null,null,mode,warehouse(),ONE,null,null),false);
                service.auditReceipt(receipt,1L);
            } else service.auditReceipt(receipt,0L);
            assertThat(str("select count(*) from outsourcing_vendor_pool_balance")).isEqualTo("0");
        }
        var supplied = "VENDOR_SUPPLIED".equals(mode);
        stock("P",11);
        var consumed = supplied ? ZERO : usage;
        assertThat(db.queryForObject("""
            select qty_available from inv_stock_balance b join md_product p on b.product_id=p.id
            where p.code='Q' and qty_available=qty_on_hand
            """,java.math.BigDecimal.class)).isEqualByComparingTo(TEN.subtract(consumed));
        assertThat(str("select count(*) from outsourcing_work_order_component")).isEqualTo(supplied ? "0" : "1");
        assertThat(str("select count(*) from outsourcing_receipt_consumption")).isEqualTo(supplied ? "0" : "1");
        assertThat(db.queryForObject("select coalesce(sum(actual_qty),0) from outsourcing_receipt_consumption",
            java.math.BigDecimal.class)).isEqualByComparingTo(consumed);
        if (supplied) assertThat(str("""
            select count(*) from inv_stock_txn t join md_product p on p.id=t.product_id where p.code='Q'
            """)).isEqualTo("0");
    }

    @Test void sharedBlanks() {
        bom();
        db.update("update inv_stock_balance set qty_available=3000,qty_on_hand=3000");
        db.update("update prod_bom_line set qty=1,unit_qty=1");
        db.update("insert into prod_bom(code,product_id,audit_status,is_current) select 'B2',id,'AUDITED',true from md_product where code='R'");
        db.update("insert into prod_bom_line(bom_id,line_no,material_id,qty,unit_qty) select b.id,1,p.id,1,1 from prod_bom b,md_product p where p.code='Q' and b.code='B2'");
        var a=make("P",2000,null);
        var b=make("R",800,null);
        service.auditWorkOrder(a,0L);
        service.auditWorkOrder(b,0L);
        var i=send(a,1000,false);
        send(a,1000,false);
        balance(2000);
        receive(b,800);
        balance(1200);
        receive(a,600);
        receive(a,600);
        balance(0);
        fails(409,()->service.reverseIssue(i,2L));
        send(a,800,true);
        receive(a,800);
        balance(0);
        stock("Q",200);
        fails(400,()->service.pushReceipt(a,null));
    }

    @Test void firstWritersAndLastBalance() throws Exception {
        var a=order();
        var b=make("P",4,null);
        service.auditWorkOrder(b,0L);
        var i=no(service.pushIssue(a));
        var j2=no(service.pushIssue(b));
        db.update("update inv_stock_balance set qty_available=16,qty_on_hand=16");
        assertThat(race(()->service.auditIssue(i,0L),()->service.auditIssue(j2,0L))).containsExactly(i,j2);
        balance(16);
        service.reverseIssue(j2,1L);
        assertThat(str("select count(*) from pg_indexes where schemaname=current_schema() and tablename='outsourcing_vendor_pool_txn'")).isEqualTo("2");
        var x=no(service.pushReceipt(a,null));
        var y=no(service.pushReceipt(b,null));
        assertThat(race(()->service.auditReceipt(x,0L),()->service.auditReceipt(y,0L))).containsOnlyOnce("blocked:409");
        var loser="DRAFT".equals(service.receiptDetail(x).get("status"))?x:y;
        assertThatThrownBy(()->service.auditReceipt(loser,0L)).hasMessageContaining("请先补录委外发料单");
        balance(0);
        stock("P",20);
        assertThat(str("select sum(received_qty)::int from outsourcing_work_order_line")).isEqualTo("4");
    }

    void reportHas(String label) throws Exception {
        var response=MockMvcBuilders.standaloneSetup(reports).build().perform(get("/api/reports/inventory-movement-detail")
            .sessionAttr(CurrentSessionService.SESSION_USERNAME,user).param("dateFrom","2001-01-01").param("dateTo","2099-12-31"))
            .andReturn().getResponse();
        var json=response.getContentAsString(java.nio.charset.StandardCharsets.UTF_8);
        assertThat(json).contains(label);
        if (label.startsWith("outsourcing")) {
            var rows=new com.fasterxml.jackson.databind.ObjectMapper().readTree(json).findParents("sourceTarget");
            assertThat(rows.stream().filter(row->label.equals(row.path("sourceTarget").asText()))
                .filter(row->row.path("sourceLineNo").asInt()>0).map(row->row.path("postingAction").asText()))
                .contains("AUDIT","REVERSE");
        }
    }

    @Test void quickCloseAndModes() throws Exception {
        bom();
        var w=make("P",4,null);
        fails(409,()->service.quick(w,null));
        assertThat(service.quick(w,0L)).containsKey("issueBillNo");
        var other=make("P",4,null);
        fails(409,()->service.quick(other,0L));
        assertThat(service.workOrderDetail(other)).containsEntry("status","DRAFT");
        assertThat(str("select count(*) from outsourcing_material_issue")).isEqualTo("1");
        var b=make("P",4,"BACKFLUSH_WAREHOUSE");
        service.auditWorkOrder(b,0L);
        fails(400,()->service.pushIssue(b));
        var r=no(service.pushReceipt(b,null));
        fails(409,()->service.auditReceipt(r,0L));
        service.saveBatch(r,new Batch(0L,null,null,"BACKFLUSH_WAREHOUSE",warehouse(),ONE,null,null),false);
        service.auditReceipt(r,1L);
        reportHas("委外入库倒冲领料");
        stock("Q",0);
        service.reverseReceipt(r,2L);
        reportHas("outsourcingReceipt");
        stock("Q",2);
        var v=make("R",3,"VENDOR_SUPPLIED");
        service.auditWorkOrder(v,0L);
        fails(409,()->service.close(v,null,true,null));
        service.close(v,1L,true,"完成");
        fails(400,()->service.pushReceipt(v,null));
        fails(409,()->service.reverseWorkOrder(v,2L));
        fails(409,()->service.close(v,1L,false,null));
        service.close(v,2L,false,null);
        fails(400,()->service.pushIssue(v));
        var vr=no(service.pushReceipt(v,null));
        fails(400,()->service.saveBatch(vr,new Batch(0L,null,null,"VENDOR_POOL",warehouse(),ONE,null,null),false));
        service.auditReceipt(vr,0L);
        stock("R",13);
        stock("Q",2);
        balance(8);
    }

    @Test void settlements() throws Exception {
        var w=order();
        service.auditIssue(no(service.pushIssue(w)),0L);
        var supplier=UUID.fromString(str("select id from md_supplier where code='S'"));
        for(boolean scrap:List.of(false,true)) {
            var big=no(service.saveSettlement(scrap,null,new Settlement(null,supplier,null,null,null,List.of(item(9)))));
            fails(409,()->service.settle(scrap,big,0L,"audit"));
            service.saveSettlement(scrap,big,new Settlement(0L,supplier,null,null,null,List.of(item(3))));
            service.settle(scrap,big,1L,"audit");
            stock("Q",scrap?2:5);
            balance(5);
            service.settle(scrap,big,2L,"reverse");
            service.settle(scrap,big,3L,"void");
            stock("Q",2);
            balance(8);
        }
        assertThat(str("select count(*) from inv_stock_txn")).isEqualTo("3");
        var mvc=MockMvcBuilders.standaloneSetup(controller).build();
        for(String path:List.of("vendor-pool/summary","material-returns")) {
            var result=mvc.perform(get("/api/outsourcing/"+path+"/export.csv")).andReturn().getResponse();
            assertThat(result.getStatus()).isEqualTo(200);
            assertThat(result.getContentAsString(java.nio.charset.StandardCharsets.UTF_8)).contains("外协厂","Q");
        }
        reportHas("outsourcingMaterialReturn");
        reportHas("委外毛坯退料");
        assertThat(controller.list("txns",Map.of())).containsEntry("total",5L);
        tenant();
        assertThat(str("select count(*) from outsourcing_vendor_pool_balance")).isEqualTo("0");
    }

    @Test void historicalReversal() {
        var w=order();
        var i=no(service.pushIssue(w));
        var r=no(service.pushReceipt(w,null));
        // Preserve the original inventory facts, project the pre-V132 absence of pool facts.
        service.auditIssue(i,0L);
        service.auditReceipt(r,0L);
        db.update("update outsourcing_material_issue set pool_posted=false");
        db.update("update outsourcing_receipt set consumption_posted=false");
        db.update("delete from outsourcing_receipt_consumption");
        assertThatThrownBy(()->db.update("delete from outsourcing_vendor_pool_txn")).hasMessageContaining("仅可追加");
        db.execute("truncate outsourcing_vendor_pool_txn");
        db.update("delete from outsourcing_vendor_pool_balance");
        fails(409,()->service.reverseIssue(i,1L));
        service.reverseReceipt(r,1L);
        service.voidDraft("receipts",r,2L);
        service.reverseIssue(i,1L);
        stock("P",10);
        stock("Q",10);
        assertThat(str("select count(*) from outsourcing_vendor_pool_txn")).isEqualTo("0");
    }

    @Test void httpBatchesAndSupplierBoundary() throws Exception {
        var w=order();
        var no=no(service.pushIssue(w));
        var mvc=MockMvcBuilders.standaloneSetup(controller).build();
        var url="/api/outsourcing/issues/"+no;
        var body="""
            {"expectedVersion":0,"remark":"半批","billDate":"2026-12-01",
             "lines":[{"lineNo":1,"productCode":"Q","qty":4,"warehouseId":"%s"}]}
            """.formatted(warehouse());
        for (var invalid:List.of(body.replace("Q","R"),body.replace("4,","0.12345,"),body.replace("4,","0,"))) {
            var bad=mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put(url).sessionAttr(CurrentSessionService.SESSION_USERNAME,user)
                .contentType("application/json").content(invalid)).andReturn().getResponse();
            assertThat(bad.getStatus()).isEqualTo(400);
        }
        for (var status:List.of(200,409)) {
            var saved=mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put(url).sessionAttr(CurrentSessionService.SESSION_USERNAME,user)
                .contentType("application/json").content(body)).andReturn().getResponse();
            assertThat(saved.getStatus()).isEqualTo(status);
        }
        assertThat(mvc.perform(post(url+"/audit")).andReturn().getResponse().getStatus()).isEqualTo(409);
        service.auditIssue(no,1L);
        db.update("insert into md_supplier(code,name,audit_status) values ('S2','异厂','AUDITED')");
        var other=no(service.saveWorkOrder(new WorkOrderRequest(null,"S2","P",ONE,null,null,null,null,null)));
        service.auditWorkOrder(other,0L);
        var r=no(service.pushReceipt(other,null));
        fails(409,()->service.auditReceipt(r,0L));
        balance(4);
        var b=no(service.pushReceipt(w,qty(2)));
        var saved=service.saveBatch(b,new Batch(0L,null,null,"VENDOR_POOL",warehouse(),ONE,null,List.of(item(3))),false);
        var consumption=(Map<?,?>)((List<?>)saved.get("consumptions")).getFirst();
        assertThat(consumption.get("theoreticalQty").toString()).isEqualTo("2.0000");
        service.auditReceipt(b,1L);
        balance(1);
        service.reverseReceipt(b,2L);
        balance(4);
        var supplier=UUID.fromString(str("select id from md_supplier where code='S'"));
        var orderId=UUID.fromString(service.workOrderDetail(other).get("id").toString());
        fails(400,()->service.saveSettlement(false,null,new Settlement(null,supplier,orderId,null,null,List.of(item(1)))));
        var linked=make("P",1,null);
        service.auditWorkOrder(linked,0L);
        var linkedId=UUID.fromString(service.workOrderDetail(linked).get("id").toString());
        var ret=no(service.saveSettlement(false,null,new Settlement(null,supplier,linkedId,null,null,List.of(item(1)))));
        fails(409,()->service.reverseWorkOrder(linked,1L));
        service.settle(false,ret,0L,"void");
        service.reverseWorkOrder(linked,1L);
    }

    @Autowired com.jdy.erp.production.api.ProductionController production;
    @Autowired com.jdy.erp.shared.api.ResponseStatusExceptionHandler errors;

    @Test void closedOrderFreezesBothReversals() {
        var w=order();
        var i=no(service.pushIssue(w));
        service.auditIssue(i,0L);
        var r=no(service.pushReceipt(w,qty(1)));
        service.auditReceipt(r,0L);
        service.close(w,1L,true,"结束");
        for (Runnable action:List.<Runnable>of(()->service.reverseReceipt(r,1L),()->service.reverseIssue(i,1L))) {
            assertThatThrownBy(action::run).isInstanceOf(ResponseStatusException.class)
                .hasMessageContaining("所属委外加工单已结案，请先反结案后再反审核");
            stock("P",11);
            stock("Q",2);
            balance(6);
            assertThat(str("select count(*) from inv_stock_txn")).isEqualTo("2");
            assertThat(str("select count(*) from outsourcing_vendor_pool_txn")).isEqualTo("2");
            assertThat(str("select issued_qty::int from outsourcing_work_order_component")).isEqualTo("8");
            assertThat(str("select received_qty::int from outsourcing_work_order_line")).isEqualTo("1");
            for (var h:List.of(service.issueDetail(i),service.receiptDetail(r)))
                assertThat(h).containsEntry("status","AUDITED").containsEntry("version",1L);
        }
        service.close(w,2L,false,null);
        service.reverseReceipt(r,1L);
        service.reverseIssue(i,1L);
        balance(0);
    }

    @Test void concurrentReceiptDetailsUseOneSnapshot() throws Exception {
        var w=order();
        var r=no(service.pushReceipt(w,qty(1)));
        var wh=warehouse();
        var results=race(()->{
            for(long v=0;v<32;v++)
                service.saveBatch(r,new Batch(v,null,"批"+(v+1),"VENDOR_POOL",wh,valueOf(1+(v+1)%4),null,null),false);
            return service.receiptDetail(r);
        },()->{
            for(int i=0;i<80;i++) {
                var detail=service.receiptDetail(r);
                long version=(Long)detail.get("version");
                var line=(Map<?,?>)((List<?>)detail.get("lines")).getFirst();
                var use=(Map<?,?>)((List<?>)detail.get("consumptions")).getFirst();
                assertThat(line.get("qty")).isEqualTo(""+(1+version%4));
                assertThat(new java.math.BigDecimal(use.get("actualQty").toString())).isEqualByComparingTo(valueOf(2*(1+version%4)));
            }
            return service.receiptDetail(r);
        });
        assertThat(results).containsExactly(r,r);
    }

    @Autowired com.jdy.erp.shared.application.NumberingService numbers;

    @Test void customNumberingCannotReusePoolPrefixes() {
        var zero=com.fasterxml.jackson.databind.node.IntNode.valueOf(0);
        fails(409,()->numbers.saveRule("salesOrder","wwtl",6,zero,true,zero));
        fails(409,()->numbers.saveRule("salesOrder","WWTL0",5,zero,true,zero));
        fails(409,()->numbers.saveRule("outsourcingPoolScrap","wwtl0",5,zero,true,zero));
        fails(409,()->numbers.saveRule("outsourcingPoolScrap","WWFL",6,zero,true,zero));
    }
    @Test void requestsAndOpening() throws Exception {
        var w=order();
        var ids=race(()->service.pushIssue(w,"i"),()->service.pushIssue(w,"i"));
        assertThat(ids).containsOnly(ids.getFirst());
        service.auditIssue(ids.getFirst(),0L);
        db.update("update outsourcing_material_issue set pool_posted=false");
        var rs=race(()->service.pushReceipt(w,qty(1),"r"),()->service.pushReceipt(w,qty(1),"r"));
        assertThat(rs).containsOnly(rs.getFirst());
        assertThat(no(service.pushReceipt(w,qty(1),"other"))).isNotEqualTo(rs.getFirst());
        fails(409,()->service.auditReceipt(rs.getFirst(),0L));
        balance(8);
        var opening=new Opening(w,List.of(item(2)),"期初核对");
        controller.opening(opening);
        fails(409,()->controller.opening(opening));
        balance(10);
        stock("Q",2);
        service.auditReceipt(rs.getFirst(),0L);
        balance(8);
        assertThat(str("select count(*) from outsourcing_vendor_pool_txn where txn_type='OPENING_INIT'")).isEqualTo("1");
        for (String update:List.of("qty_balance=9","total_scrap_qty=-1,qty_balance=9","total_opening_qty=-1,qty_balance=5"))
            assertThatThrownBy(()->db.update("update outsourcing_vendor_pool_balance set "+update))
                .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
    }

    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.CsvSource({"3,2.0000","3,1.0000","2,0.3333","3,0.0001"})
    void cumulative(int plan,String required) {
        bom();
        var w=make("P",plan,null);
        service.auditWorkOrder(w,0L);
        db.update("update outsourcing_work_order_component set required_qty=?::numeric",required);
        service.auditIssue(no(service.pushIssue(w)),0L);
        var bills=new ArrayList<String>();
        for(int i=0;i<plan;i++) bills.add(no(service.pushReceipt(w,qty(1))));
        for(var bill:bills) service.auditReceipt(bill,0L);
        balance(0);
        assertThat(str("select sum(actual_qty) from outsourcing_receipt_consumption")).isEqualTo(required);
        service.reverseReceipt(bills.getFirst(),1L);
        service.auditReceipt(no(service.pushReceipt(w,qty(1))),0L);
        balance(0);
    }

    @Test void csvProbeAndList() throws Exception {
        var w=order();
        send(w,2,false);
        service.close(w,1L,true,"完成");
        var mvc=MockMvcBuilders.standaloneSetup(controller,lists).build();
        for (var suffix:List.of("","/export.csv")) {
            var list=mvc.perform(get("/api/lists/outsourcing-work-order-list"+suffix).param("status","已结案")
                .sessionAttr(CurrentSessionService.SESSION_USERNAME,user)).andReturn().getResponse();
            assertThat(list.getContentAsString(java.nio.charset.StandardCharsets.UTF_8)).contains("已结案","2/8");
        }
        var supplier=UUID.fromString(str("select id from md_supplier where code='S'"));
        service.saveSettlement(false,null,new Settlement(null,supplier,null,null,"@header",List.of(item(1))));
        db.update("update outsourcing_material_return_line set remark='=line'");
        var path="/api/outsourcing/material-returns/export.csv";
        var response=mvc.perform(get(path)).andReturn().getResponse();
        assertThat(response.getHeader("Content-Disposition")).contains("attachment","material-returns.csv");
        assertThat(response.getHeader("X-Content-Type-Options")).isEqualTo("nosniff");
        assertThat(response.getContentAsString(java.nio.charset.StandardCharsets.UTF_8)).contains("'=line","'@header");
        db.update("""
            insert into outsourcing_material_return_line(document_id,line_no,material_id,qty,warehouse_id)
            select document_id,n,material_id,qty,warehouse_id from outsourcing_material_return_line,generate_series(2,20001)n
            """);
        assertThat(mvc.perform(get(path)).andReturn().getResponse().getStatus()).isEqualTo(400);
    }

    @Test void concurrentStocks() throws Exception {
        bom();
        var w=make("P",1,"BACKFLUSH_WAREHOUSE");
        var x=make("P",1,"BACKFLUSH_WAREHOUSE");
        service.auditWorkOrder(w,0L);
        service.auditWorkOrder(x,0L);
        var first=no(service.pushReceipt(w,null));
        var second=no(service.pushReceipt(x,null));
        service.auditReceipt(first,0L);
        assertThat(race(()->service.reverseReceipt(first,1L),()->service.auditReceipt(second,0L))).containsExactly(first,second);
        stock("P",11);
        stock("Q",8);
        var y=make("P",2,null);
        service.auditWorkOrder(y,0L);
        send(y,4,false);
        var wh=db.queryForObject("insert into md_warehouse(code,name,audit_status) values ('SECOND','SECOND','AUDITED') returning id",UUID.class);
        var a=item(1);
        var b=new Item(2,wh,ONE,ONE,a.materialId(),"Q",null,null);
        var supplier=UUID.fromString(str("select id from md_supplier where code='S'"));
        var left=no(service.saveSettlement(false,null,new Settlement(null,supplier,null,null,null,List.of(a,b))));
        var right=no(service.saveSettlement(false,null,new Settlement(null,supplier,null,null,null,List.of(b,a))));
        assertThat(race(()->service.settle(false,left,0L,"audit"),()->service.settle(false,right,0L,"audit"))).containsExactly(left,right);
        balance(0);
        assertThat(str("select sum(qty_on_hand)::int from inv_stock_balance where product_id=(select id from md_product where code='Q')")).isEqualTo("8");
    }

    @Test void suppliedCanSwitchToDynamicBom() {
        bom();
        var w=make("P",2,"VENDOR_SUPPLIED");
        service.auditWorkOrder(w,0L);
        var r=no(service.pushReceipt(w,qty(1)));
        service.saveBatch(r,new Batch(0L,null,null,"BACKFLUSH_WAREHOUSE",warehouse(),ONE,null,null),false);
        service.auditReceipt(r,1L);
        stock("Q",8);
        service.reverseReceipt(r,2L);
        stock("Q",10);
    }
    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(strings={"BACKFLUSH_WAREHOUSE","VENDOR_POOL"})
    void suppliedBatchDoesNotConsumeOurMaterialLater(String mode) {
        bom();
        var w=make("P",2,null);
        service.auditWorkOrder(w,0L);
        send(w,4,false);
        var first=no(service.pushReceipt(w,qty(1)));
        service.saveBatch(first,new Batch(0L,null,null,"VENDOR_SUPPLIED",warehouse(),ONE,null,null),false);
        service.auditReceipt(first,1L);
        var second=no(service.pushReceipt(w,qty(1)));
        var detail=service.saveBatch(second,new Batch(0L,null,null,mode,warehouse(),ONE,null,null),false);
        assertThat(((Map<?,?>)((List<?>)detail.get("consumptions")).getFirst()).get("theoreticalQty")).isEqualTo("2.0000");
        service.auditReceipt(second,1L);
        assertThat(str("select actual_qty from outsourcing_receipt_consumption")).isEqualTo("2.0000");
        balance(mode.equals("VENDOR_POOL")?2:4);
        stock("Q",mode.equals("VENDOR_POOL")?6:4);
    }

    @Test void openingValidatesEveryHistoricalMaterialBeforePosting() {
        var w=order();
        send(w,3,false);
        send(w,5,false);
        var old=no(service.pushReceipt(w,qty(1)));
        service.auditReceipt(old,0L);
        db.update("update outsourcing_material_issue set pool_posted=false");
        db.update("update outsourcing_receipt set consumption_posted=false");
        db.update("delete from outsourcing_receipt_consumption");
        db.execute("truncate outsourcing_vendor_pool_txn");
        db.update("delete from outsourcing_vendor_pool_balance");
        var other=new Item(2,null,ONE,null,UUID.fromString(str("select id from md_product where code='R'")),null,null,null);
        for(var invalid:List.of(List.of(item(1),item(1)),List.of(item(9)),List.of(item(1),other))) {
            fails(400,()->service.opening(new Opening(w,invalid,"核对")));
            assertThat(str("select count(*) from outsourcing_vendor_pool_txn")).isEqualTo("0");
            assertThat(str("select count(*) from outsourcing_vendor_pool_balance")).isEqualTo("0");
            assertThat(str("select count(*) from outsourcing_work_order where legacy_wip_reconciled")).isEqualTo("0");
        }
        service.opening(new Opening(w,List.of(item(6)),"旧单余量"));
        balance(6);
        stock("Q",2);
        for(int left:List.of(4,2,0)) {
            var batch=no(service.pushReceipt(w,qty(1)));
            assertThat(str("select actual_qty from outsourcing_receipt_consumption c join outsourcing_receipt h on h.id=c.receipt_id where h.status='DRAFT'")).isEqualTo("2.0000");
            service.auditReceipt(batch,0L);
            balance(left);
        }
        assertThat(str("select total_consumed_qty from outsourcing_vendor_pool_balance")).isEqualTo("6.0000");
    }

    @Test void settlementQuantityRoundTrip() throws Exception {
        var mvc=MockMvcBuilders.standaloneSetup(controller).build();
        for(String kind:List.of("material-returns","pool-scraps")) {
            String amount="10000000000000.0001";
            var body="""
                {"supplierId":"%s","lines":[{"materialId":"%s","warehouseId":"%s","qty":"%s","reason":"盘点"}]}
                """.formatted(str("select id from md_supplier where code='S'"),item(1).materialId(),warehouse(),amount);
            var path="/api/outsourcing/"+kind+"/draft";
            for(String invalid:List.of("100000000000000","1.00001","1e1","0"))
                assertThat(mvc.perform(post(path).sessionAttr(CurrentSessionService.SESSION_USERNAME,user).contentType("application/json").content(body.replace(amount,invalid)))
                    .andReturn().getResponse().getStatus()).isEqualTo(400);
            var result=mvc.perform(post(path).sessionAttr(CurrentSessionService.SESSION_USERNAME,user).contentType("application/json").content(body)).andReturn().getResponse();
            assertThat(result.getStatus()).as("%s %s",kind,result.getErrorMessage()).isEqualTo(200);
            assertThat(result.getContentAsString()).contains("\"qty\":\""+amount+"\"");
            var table=kind.equals("material-returns")?"outsourcing_material_return_line":"outsourcing_pool_scrap_line";
            assertThat(str("select qty from "+table)).isEqualTo(amount);
        }
    }

    @Test void stockHistorySurvivesLineReplacement() throws Exception {
        bom();
        var w=make("P",2,"BACKFLUSH_WAREHOUSE");
        service.auditWorkOrder(w,0L);
        var receipt=no(service.pushReceipt(w,qty(1)));
        service.auditReceipt(receipt,0L);
        service.reverseReceipt(receipt,1L);
        service.saveBatch(receipt,new Batch(2L,null,null,"BACKFLUSH_WAREHOUSE",warehouse(),valueOf(2),null,null),false);
        service.auditReceipt(receipt,3L);
        var source=make("P",2,null);
        service.auditWorkOrder(source,0L);
        send(source,4,false);
        var supplier=UUID.fromString(str("select id from md_supplier where code='S'"));
        var ret=no(service.saveSettlement(false,null,new Settlement(null,supplier,null,null,null,List.of(item(1),item(2)))));
        service.settle(false,ret,0L,"audit");
        service.settle(false,ret,1L,"reverse");
        service.saveSettlement(false,ret,new Settlement(2L,supplier,null,null,null,List.of(item(3))));
        service.settle(false,ret,3L,"audit");
        var response=MockMvcBuilders.standaloneSetup(reports).build().perform(get("/api/reports/inventory-movement-detail")
            .sessionAttr(CurrentSessionService.SESSION_USERNAME,user).param("dateFrom","2001-01-01").param("dateTo","2099-12-31"))
            .andReturn().getResponse();
        var rows=new com.fasterxml.jackson.databind.ObjectMapper().readTree(response.getContentAsByteArray()).findParents("sourceBillType");
        for(boolean receiptFlow:List.of(true,false)) {
            var type=receiptFlow?"OUTSOURCING_BACKFLUSH":"OUTSOURCING_MATERIAL_RETURN";
            var entries=rows.stream().filter(r->type.equals(r.path("sourceBillType").asText())).map(r->{
                assertThat(r.path("sourceBillNo").asText()).isEqualTo(receiptFlow?receipt:ret);
                assertThat(r.path("sourceTarget").asText()).isEqualTo(receiptFlow?"outsourcingReceipt":"outsourcingMaterialReturn");
                return r.path("postingAction").asText()+r.path("sourceLineNo").asInt();
            }).toList();
            assertThat(entries).containsExactlyInAnyOrderElementsOf(receiptFlow?List.of("AUDIT1","REVERSE1","AUDIT1"):
                List.of("AUDIT1","REVERSE1","AUDIT2","REVERSE2","AUDIT1"));
        }
    }
    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.CsvSource({"R,2,8,8","Q,3,5,10"})
    void dynamicBomVersionSeparatesBothSidesOfConsumption(String material,int usage,int q,int r) {
        bom();
        var w=make("P",2,"VENDOR_SUPPLIED");
        service.auditWorkOrder(w,0L);
        var batch=new Batch(0L,null,null,"BACKFLUSH_WAREHOUSE",warehouse(),ONE,null,null);
        var first=no(service.pushReceipt(w,qty(1)));
        service.saveBatch(first,batch,false);
        service.auditReceipt(first,1L);
        stock("Q",8);
        db.update("update prod_bom set is_current=false where code='B'");
        db.update("""
            insert into prod_bom(code,product_id,audit_status,is_current,version_no)
            select 'B2',id,'AUDITED',true,2 from md_product where code='P'
            """);
        db.update("""
            insert into prod_bom_line(bom_id,line_no,material_id,qty,unit_qty)
            select b.id,1,p.id,?,? from prod_bom b,md_product p where p.code=? and b.code='B2'
            """,usage,usage,material);
        var second=no(service.pushReceipt(w,qty(1)));
        var draft=service.saveBatch(second,batch,false);
        var line=(Map<?,?>)((List<?>)draft.get("consumptions")).getFirst();
        assertThat(line.get("productCode")).isEqualTo(material);
        assertThat(line.get("theoreticalQty")).isEqualTo(usage+".0000");
        assertThat(str("select count(distinct source_bom_id) from outsourcing_receipt")).isEqualTo("2");
        db.update("update prod_bom set is_current=false where code='B2'");
        db.update("update prod_bom set is_current=true where code='B'");
        service.auditReceipt(second,1L);
        stock("Q",q);
        stock("R",r);
        service.reverseReceipt(second,2L);
        stock("Q",8);
        stock("R",10);
    }

    @Test void dynamicBomSameVersionSettlesRoundingAcrossDrafts() {
        bom();
        db.update("update prod_bom_line set qty=0.3333,unit_qty=0.3333,fixed_loss_qty=0.0001");
        var w=make("P",3,"VENDOR_SUPPLIED");
        service.auditWorkOrder(w,0L);
        var bills=new ArrayList<String>();
        for(int i=0;i<3;i++) {
            var bill=no(service.pushReceipt(w,qty(1)));
            service.saveBatch(bill,new Batch(0L,null,null,"BACKFLUSH_WAREHOUSE",warehouse(),ONE,null,null),false);
            bills.add(bill);
        }
        for(var bill:bills) service.auditReceipt(bill,1L);
        assertThat(str("select sum(actual_qty) from outsourcing_receipt_consumption")).isEqualTo("1.0000");
        stock("Q",9);
    }

    @Test void maximumConsumptionSurvivesHttpReloadAndResave() throws Exception {
        var bill=no(service.pushReceipt(order(),qty(1)));
        var mvc=MockMvcBuilders.standaloneSetup(controller).build();
        var path="/api/outsourcing/receipts/"+bill;
        var mapper=new com.fasterxml.jackson.databind.ObjectMapper();
        var max="99999999999999.9999";
        for(int version=0;version<=2;version++) {
            var response=mvc.perform(get(path).sessionAttr(CurrentSessionService.SESSION_USERNAME,user)).andReturn().getResponse();
            var usage=mapper.readTree(response.getContentAsByteArray()).path("consumptions").get(0);
            assertThat(usage.has("qty")).isFalse();
            assertThat(usage.path("actualQty").isTextual()).isTrue();
            assertThat(usage.path("theoreticalQty").isTextual()).isTrue();
            if (version>0) assertThat(usage.path("actualQty").asText()).isEqualTo(max);
            if (version==2) break;
            var payload=Map.of("expectedVersion",version,"warehouseId",warehouse(),"qty","1","supplyMode","VENDOR_POOL",
                "consumptions",List.of(Map.of("lineNo",usage.path("lineNo"),"materialId",usage.path("materialId"),
                    "warehouseId",usage.path("warehouseId"),"actualQty",version==0?max:usage.path("actualQty").asText())));
            var saved=mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put(path)
                .sessionAttr(CurrentSessionService.SESSION_USERNAME,user).contentType("application/json")
                .content(mapper.writeValueAsBytes(payload))).andReturn().getResponse();
            assertThat(saved.getStatus()).as(saved.getErrorMessage()).isEqualTo(200);
        }
        assertThat(str("select actual_qty from outsourcing_receipt_consumption")).isEqualTo(max);
    }

    private void importedChain() throws Exception {
        db.update("update md_product set is_produce=true,default_warehouse_id=?,default_warehouse_code='CK-001'",warehouse());
        var bytes=BomHardeningTest.workbook(sheet -> {
            sheet.getRow(1).createCell(1).setCellValue("母件基准数量");
            BomHardeningTest.importLine(sheet,2,"P","Q","4.2469","上级");
            sheet.getRow(2).createCell(1).setCellValue(2);
            BomHardeningTest.importLine(sheet,3,"Q","R","3","下级");
        });
        var job=imports.preview("bom","chain.xlsx",bytes.length,new java.io.ByteArrayInputStream(bytes),1,10);
        assertThat(imports.confirm(job.id(),1,10).status()).isEqualTo("COMMITTED");
        for(var code:List.of("Q","P")) {
            var id=str("select b.id from prod_bom b join md_product p on p.id=b.product_id where p.code='"+code+"'");
            var revision=production.bomDetail(id).get("revision").toString();
            production.auditBom(id,new com.jdy.erp.production.application.ProductionTaskAppService.BomAuditRequest(revision,false,null,null));
        }
    }

    private void exact(String sql,String expected) {
        assertThat(db.queryForObject(sql,java.math.BigDecimal.class)).isEqualByComparingTo(expected);
    }

    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(strings={"VENDOR_POOL","BACKFLUSH_WAREHOUSE","VENDOR_SUPPLIED"})
    void splitImportedChain(String mode) throws Exception {
        importedChain();
        var order=make("P",3,mode);
        service.auditWorkOrder(order,0L);
        boolean pool=mode.equals("VENDOR_POOL"), supplied=mode.equals("VENDOR_SUPPLIED");
        if (pool) {
            var issue=no(service.pushIssue(order));
            service.auditIssue(issue,0L);
            exact("select qty_balance from outsourcing_vendor_pool_balance","6.3705");
            exact("select delta_qty from outsourcing_vendor_pool_txn","6.3705");
        }
        for (int i=1;i<=2;i++) {
            var receipt=no(service.pushReceipt(order,null));
            service.saveBatch(receipt,new Batch(0L,null,null,mode,warehouse(),valueOf(15,1),null,null),false);
            service.auditReceipt(receipt,1L);
            String total=i==1?"3.1853":"6.3705";
            exact("select coalesce(sum(actual_qty),0) from outsourcing_receipt_consumption",supplied?"0":total);
            exact("select count(*) from outsourcing_receipt_consumption",supplied?"0":String.valueOf(i));
            exact("select count(*) from outsourcing_work_order_component",supplied?"0":"1");
            exact("select count(*) from outsourcing_vendor_pool_txn",pool?String.valueOf(i+1):"0");
            if(pool) {
                exact("select qty_balance from outsourcing_vendor_pool_balance",i==1?"3.1852":"0");
                exact("select sum(delta_qty) from outsourcing_vendor_pool_txn",i==1?"3.1852":"0");
            } else exact("select count(*) from outsourcing_vendor_pool_balance","0");
            exact("select qty_on_hand from inv_stock_balance b join md_product p on b.product_id=p.id where p.code='Q' and qty_available=qty_on_hand",
                supplied?"10":pool||i==2?"3.6295":"6.8147");
            exact("select count(*) from inv_stock_txn t join md_product p on p.id=t.product_id where p.code='Q'",supplied?"0":pool?"1":String.valueOf(i));
            exact("select coalesce(sum(qty_delta),0) from inv_stock_txn t join md_product p on p.id=t.product_id where p.code='Q'",supplied?"0":pool?"-6.3705":"-"+total);
            exact("select qty_on_hand from inv_stock_balance b join md_product p on b.product_id=p.id where p.code='P'",i==1?"11.5":"13");
            exact("select count(*) from inv_stock_txn t join md_product p on p.id=t.product_id where p.code='R'","0");
        }
    }

    @Test void chainWarehouseRollback() throws Exception {
        importedChain();
        db.update("update prod_bom_line set issue_warehouse_id=null,issue_warehouse_code=null");
        db.update("update md_product set default_warehouse_id=null,default_warehouse_code=null where code='Q'");
        fails(400,()->make("P",3,"VENDOR_POOL"));
        exact("select count(*) from outsourcing_work_order","0");
        db.update("update md_product set default_warehouse_id=?,default_warehouse_code='CK-001'",warehouse());
        var order=make("P",3,"VENDOR_POOL");
        service.auditWorkOrder(order,0L);
        var issue=no(service.pushIssue(order));
        var other=make("P",3,"BACKFLUSH_WAREHOUSE");
        service.auditWorkOrder(other,0L);
        var receipt=no(service.pushReceipt(other,null));
        var draft=make("P",3,"VENDOR_POOL");
        db.update("update outsourcing_material_issue_line set warehouse_id=null");
        fails(400,()->service.auditIssue(issue,0L));
        db.update("update outsourcing_material_issue_line set warehouse_id=?",warehouse());
        db.update("update outsourcing_receipt_line set warehouse_id=null");
        fails(400,()->service.auditReceipt(receipt,0L));
        db.update("update outsourcing_receipt_line set warehouse_id=?",warehouse());
        assertThat(db.update("update outsourcing_receipt_consumption set warehouse_id=null")).isOne();
        fails(400,()->service.auditReceipt(receipt,0L));
        db.update("update outsourcing_receipt_consumption set warehouse_id=?",warehouse());
        db.update("update md_warehouse set enabled=false where code='CK-001'");
        fails(400,()->service.auditWorkOrder(draft,0L));
        fails(400,()->make("P",3,"VENDOR_POOL"));
        fails(400,()->service.auditIssue(issue,0L));
        fails(400,()->service.auditReceipt(receipt,0L));
        exact("select count(*) from inv_stock_txn","0");
        exact("select count(*) from inv_stock_balance where qty_on_hand<>10 or qty_available<>10","0");
        exact("select count(*) from outsourcing_vendor_pool_balance","0");
        exact("select count(*) from outsourcing_vendor_pool_txn","0");
        exact("select count(*) from outsourcing_receipt where status='AUDITED'","0");
        exact("select count(*) from outsourcing_material_issue where status='AUDITED'","0");
    }
}
