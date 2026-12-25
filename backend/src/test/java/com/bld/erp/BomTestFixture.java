package com.bld.erp;

import com.fasterxml.jackson.databind.node.LongNode;
import com.bld.erp.production.application.ProductionTaskAppService.*;
import com.bld.erp.production.application.ProductionTaskAppService;
import com.bld.erp.shared.application.NumberingService;
import com.bld.erp.system.security.*;
import com.bld.erp.system.tenant.*;
import java.math.BigDecimal;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.web.context.request.*;
import org.springframework.web.server.ResponseStatusException;
import static java.math.BigDecimal.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.when;

@org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc
@SpringBootTest(properties = "spring.datasource.url=${BLD_DB_URL}")
abstract class BomTestFixture {
    @Autowired org.springframework.test.web.servlet.MockMvc http;
    @Autowired com.bld.erp.system.tenant.TenantJdbc db;
    @Autowired com.bld.erp.system.tenant.AccountLifecycle nativeLifecycle;
    @Autowired @Qualifier("platformJdbcTemplate")
    com.bld.erp.system.tenant.PlatformJdbc registry;

    @Autowired @Qualifier("platformTransactionManager")
    PlatformTransactionManager platform;

    @Autowired TenantDataScopeService scopes;

    @MockitoBean CurrentSessionService session;

    Map<String, Object> firstTenant;

    final String user = "bom_" + UUID.randomUUID();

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
        var name = "tenant_" + UUID.randomUUID().toString().replace("-", "").substring(0, 16);
        var info = NativeFixture.create(nativeLifecycle,registry,user,name);
        if (firstTenant == null) firstTenant = info;
        TenantContext.setTenant(info);
        assertThat(str("select current_database()")).isEqualTo(info.get("databaseName"));
        db.update("update tenant_runtime_state set initialized=true");
        registry.update("update sys_account_set set initialized=true where id=?::uuid",info.get("id"));
        assertThat(str("show server_version_num")).startsWith("16");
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
        db.update("update md_product set is_produce=true, default_warehouse_id=w.id, default_warehouse_code=w.code from md_warehouse w where w.code='CK-001'");
    }

    @AfterEach
    void cleanup() {
        TenantContext.clear();
        RequestContextHolder.resetRequestAttributes();
    }

    String str(String sql) { return db.queryForObject(sql, String.class); }

    @Autowired ProductionTaskAppService app;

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

    BomRequest newDraft(String code, String child) {
        return new BomRequest(null,null,code,"P",ONE,null,null,List.of(line(child,ONE,null)));
    }

    @Autowired NumberingService numbers;

    void configure(String type, String prefix, int width, long last) {
        var current = numbers.listRules().stream().filter(row -> type.equals(row.get("documentType"))).findFirst().orElseThrow();
        numbers.saveRule(type, prefix, width, LongNode.valueOf(last), true,
            LongNode.valueOf(Long.parseLong(current.get("version").toString())));
    }

    @Autowired com.fasterxml.jackson.databind.ObjectMapper mapper;

    void parallel(java.util.function.IntConsumer action) throws Exception {
        var barrier = new CyclicBarrier(2);
        try (var executor = Executors.newFixedThreadPool(2)) {
            var jobs = new ArrayList<Future<?>>();
            for (int index : List.of(0,1)) jobs.add(executor.submit(() -> {
                login();
                TenantContext.setTenant(firstTenant);
                try { barrier.await(10,TimeUnit.SECONDS); action.accept(index); return null; }
                finally { TenantContext.clear(); RequestContextHolder.resetRequestAttributes(); }
            }));
            for (var job : jobs) job.get(20,TimeUnit.SECONDS);
        }
    }

    @Autowired com.bld.erp.masterdata.application.MasterDataImportService imports;

    static byte[] workbook(java.util.function.Consumer<org.apache.poi.xssf.usermodel.XSSFSheet> fill) throws Exception {
        try (var book = new org.apache.poi.xssf.usermodel.XSSFWorkbook();
             var out = new java.io.ByteArrayOutputStream()) {
            var sheet = book.createSheet("导入数据");
            sheet.createRow(0).createCell(0).setCellValue("BOM_IMPORT_V1");
            var header = sheet.createRow(1);
            header.createCell(0).setCellValue("*子件用量");
            header.createCell(2).setCellValue("*子件编码");
            header.createCell(3).setCellValue("备注");
            header.createCell(4).setCellValue("*母件编码");
            fill.accept(sheet);
            book.write(out);
            return out.toByteArray();
        }
    }

    static void importLine(org.apache.poi.xssf.usermodel.XSSFSheet sheet, int index, String parent, String child, String qty, String text) {
        var row = sheet.createRow(index);
        var cell = row.createCell(0);
        cell.setCellValue(1);
        cell.getCTCell().setV(qty);
        var style = sheet.getWorkbook().createCellStyle();
        style.setDataFormat((short)4);
        cell.setCellStyle(style);
        row.createCell(2).setCellValue(child);
        row.createCell(3).setCellValue(text);
        row.createCell(4).setCellValue(parent);
    }

    @Autowired com.bld.erp.production.application.ProductionPreviewService previews;
    @Autowired com.bld.erp.production.application.ProductionConfirmationService confirmations;
    @Autowired com.bld.erp.production.application.ProductionWriteCoordinator coordinator;

    void generate(String no,boolean purchase) {
        var input=mapper.createObjectNode().put("targetPlanId",str("select id from production_plan where bill_no='"+no+"'"));
        var preview=previews.preview(input);
        var command=mapper.createObjectNode().put("previewToken",preview.get(purchase?"requisitionToken":"previewToken").toString())
            .put("expectedVersion",str("select version from production_plan where bill_no='"+no+"'"))
            .put("requestId",UUID.randomUUID().toString());
        command.set("preview",input);
        coordinator.execute("productionPlan",no,purchase?"GENERATE_REQUISITION":"GENERATE_TASKS",command,
            ()->confirmations.generate(no,command,purchase));
    }

    void freezePlan() {
        db.update("UPDATE production_plan_line l SET plan_delivery_date=current_date+2,bom_revision="+com.bld.erp.production.application.BomIntegrity.REVISION+
            " FROM prod_bom b WHERE l.bom_id=b.id");
        db.update("UPDATE inv_stock_balance SET qty_available=0,qty_on_hand=0");
    }

    PlanRequest planFor(Map<String,Object> lookup) {
        var line = new PlanLineRequest(str("select id from md_product where code='P'"),"P","P","CK-001",
            ONE,null,null,false,false,null,(Integer)lookup.get("versionNo"),
            (String)lookup.get("bomId"),(String)lookup.get("revision"));
        return new PlanRequest(null,null,null,null,null,null,null,null,List.of(line));
    }

    com.bld.erp.masterdata.application.MasterDataImportService.JobView previewBom(byte[] bytes) {
        return imports.preview("bom","test.xlsx",bytes.length,new java.io.ByteArrayInputStream(bytes),1,100);
    }
}
