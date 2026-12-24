package com.jdy.erp;

import com.jdy.erp.outsourcing.api.OutsourcingController;
import com.jdy.erp.outsourcing.application.OutsourcingDocumentAppService.*;
import com.jdy.erp.outsourcing.application.OutsourcingDocumentAppService;
import com.jdy.erp.reports.api.ReportQueryController;
import com.jdy.erp.system.api.ListStubController;
import com.jdy.erp.system.security.*;
import com.jdy.erp.system.tenant.*;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.request.*;
import org.springframework.web.server.ResponseStatusException;
import static java.math.BigDecimal.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;

@org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc
@SpringBootTest(properties = "spring.datasource.url=${JDY_DB_URL}")
abstract class OutsourcingFixture {
    @Autowired com.jdy.erp.system.tenant.TenantJdbc db;

    @Autowired com.jdy.erp.system.tenant.AccountLifecycle nativeLifecycle;

    @Autowired @Qualifier("platformJdbcTemplate")
    com.jdy.erp.system.tenant.PlatformJdbc registry;

    @MockitoBean CurrentSessionService session;

    Map<String, Object> firstTenant;

    final String user = "outs_" + UUID.randomUUID();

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
        var name = "outs_" + UUID.randomUUID().toString().replace("-", "").substring(0, 16);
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
    }

    @AfterEach
    void cleanup() {
        TenantContext.clear();
        RequestContextHolder.resetRequestAttributes();
    }

    String str(String sql) { return db.queryForObject(sql, String.class); }

    @Autowired OutsourcingDocumentAppService service;

    @Autowired OutsourcingController controller;

    @Autowired ListStubController lists;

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

    List<String> race(Callable<Map<String,Object>> first, Callable<Map<String,Object>> second) throws Exception {
        var barrier = new CyclicBarrier(2);
        try (var pool = Executors.newFixedThreadPool(2)) {
            var jobs = List.of(first,second).stream().map(action -> pool.submit(() -> {
                login();
                TenantContext.setTenant(firstTenant);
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

    @Autowired com.jdy.erp.masterdata.application.MasterDataImportService imports;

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

    @Autowired com.jdy.erp.production.api.ProductionController production;
}
