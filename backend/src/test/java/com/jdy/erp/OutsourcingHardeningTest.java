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
class OutsourcingHardeningTest {
    @Autowired org.springframework.test.web.servlet.MockMvc http;
    @Autowired JdbcTemplate db;
    @Autowired @Qualifier("platformJdbcTemplate")
    JdbcTemplate registry;
    @Autowired @Qualifier("platformTransactionManager")
    PlatformTransactionManager platform;
    @Autowired TenantSchemaProvisioner schemas;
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
        var name = "outs_" + UUID.randomUUID().toString().replace("-", "").substring(0, 16);
        var tx = new TransactionTemplate(platform);
        var info = tx.execute(status -> {
            var registered = registry.queryForMap("""
                insert into public.sys_account_set(code, name, schema_name, database_name, initialized)
                values (?, ?, ?, current_database(), true)
                returning id::text as id, code, name, schema_name as "schemaName", database_name as "databaseName"
                """, name, name, name);
            schemas.provisionNewSchema(name);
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
        service.auditIssue(i);
        stock("Q",2);
        assertThat(str("select count(*) from inv_stock_txn where source_bill_type='OUTSOURCING_MATERIAL_ISSUE'")).isEqualTo("1");
        var r = no(service.pushReceipt(w,qty(4)));
        service.auditReceipt(r);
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
        fails(409, () -> service.reverseReceipt(r));
        service.reverseScrap(b);
        stock("P",13);
        service.reverseReturn(a);
        stock("P",14);
        fails(409, () -> service.reverseReceipt(r));
        service.voidDraft("returns",a,2L);
        service.voidDraft("scraps",b,2L);
        service.reverseReceipt(r);
        stock("P",10);
        fails(409, () -> service.reverseIssue(i));
        service.voidDraft("receipts",r,2L);
        service.reverseIssue(i);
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
        fails(409, () -> service.auditIssue(i));
        assertThat(service.issueDetail(i)).containsEntry("status","DRAFT");
        var r = no(service.pushReceipt(w,qty(4)));
        service.auditReceipt(r);
        var a = no(service.pushReturn(r,qty(2)));
        var b = no(service.pushScrap(r,qty(2)));
        db.update("update inv_stock_balance set qty_on_hand=0,qty_available=0");
        fails(409, () -> service.auditReturn(a));
        fails(409, () -> service.auditScrap(b));
        assertThat(service.returnDetail(a)).containsEntry("status","DRAFT");
        assertThat(service.scrapDetail(b)).containsEntry("status","DRAFT");
        assertThat(str("select count(*) from outsourcing_receipt_line where returned_qty+scrapped_qty=0")).isEqualTo("1");
        assertThat(str("select count(*) from inv_stock_txn")).isEqualTo("1");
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
        assertThat(issues).allMatch(no -> !no.startsWith("blocked:")).containsOnly(issues.getFirst());
        assertThat(receipts).allMatch(no -> !no.startsWith("blocked:")).containsOnly(receipts.getFirst());
        assertThat(str("select count(*) from outsourcing_material_issue")).isEqualTo("1");
        assertThat(str("select count(*) from outsourcing_receipt")).isEqualTo("1");
        service.auditIssue(issues.getFirst());
        stock("Q",2);
        var r = receipts.getFirst();
        service.auditReceipt(r);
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
        assertThat(no(service.pushIssue(w))).isNotEqualTo(i);
        var r = no(service.pushReceipt(w,qty(4)));
        service.auditReceipt(r);
        for (var invalid : Arrays.asList(null,new QtyRequest(null),qty(0),qty(-1),new QtyRequest(valueOf(12345,5)))) {
            fails(400, () -> service.pushReceipt(w,invalid));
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
        fails(409, () -> service.auditIssue(i));
        stock("Q",10);
        var r = no(service.pushReceipt(w,new QtyRequest(valueOf(325,2))));
        var lines = (List<?>) service.receiptDetail(r).get("lines");
        assertThat(((Map<?,?>) lines.getFirst()).get("qty")).isEqualTo("3.25");
        assertThat(service.pushReceipt(w,qty(1))).containsEntry("reused",true).containsEntry("billNo",r);
        db.update("update outsourcing_work_order_line set received_qty=1");
        fails(409, () -> service.auditReceipt(r));
        stock("P",10);
        assertThat(str("select count(*) from inv_stock_txn")).isEqualTo("0");
        db.update("update outsourcing_work_order set status='DRAFT'");
        fails(409, () -> service.auditReceipt(r));
        fails(409, () -> service.auditIssue(i));
    }

    @Test
    void tenantAndDeniedPermissions() throws Exception {
        var w = order();
        service.auditIssue(no(service.pushIssue(w)));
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
                var request = post("/api/outsourcing/work-orders/"+w+"/void")
                    .sessionAttr(CurrentSessionService.SESSION_USERNAME,user)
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
}
