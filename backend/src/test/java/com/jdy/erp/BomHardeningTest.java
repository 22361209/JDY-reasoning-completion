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

    final String user = "bom_" + UUID.randomUUID();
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
        var name = "tenant_" + UUID.randomUUID().toString().replace("-", "").substring(0, 16);
        var info = NativeFixture.create(nativeLifecycle,registry,user,name);
        tenants.add(info);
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
        for (var info : tenants) routes.evictAndClose(info.get("id").toString());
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
    @Autowired com.jdy.erp.inventory.application.OtherStockOutAppService other;

    @Test void issuePolicyAndTeamConsumption() {
        var main=line("Q",ONE,null);
        var common=new BomLineRequest("R",ONE,ONE,ONE,null,"公用辅料",null,ZERO,ZERO,null);
        for (String value:List.of("不领料","倒冲领料","BACKFLUSH","unknown","实领")) {
            var bad=new BomLineRequest("R",ONE,ONE,ONE,null,value,null,ZERO,ZERO,null,null,null,null,null,null,"COMMON");
            rejects(400,()->app.saveBom(new BomRequest(null,null,null,"P",ONE,null,null,List.of(main,bad))));
        }
        rejects(409,()->app.saveBom(new BomRequest(null,null,null,"P",ONE,null,null,List.of(main,common))));
        db.update("update md_product set is_produce=false where code='R'");
        rejects(409,()->app.saveBom(new BomRequest(null,null,null,"P",ONE,null,null,List.of(common))));
        var saved=app.saveBom(new BomRequest(null,null,null,"P",ONE,null,null,List.of(main,common)));
        assertThat(str("select string_agg(issue_strategy||issue_method,',' order by line_no) from prod_bom_line"))
            .isEqualTo("ISSUE实领,COMMON公用辅料");
        db.update("update prod_bom_line set issue_method='按单领料' where line_no=1");
        assertThat(rev(app.bomDetail(id(saved)))).isEqualTo(rev(saved));
        audit(saved);
        var out=other.saveDraft(new com.jdy.erp.inventory.application.OtherStockOutAppService.OtherStockOutDraftRequest(
            null,null,java.time.LocalDate.now().toString(),"焊接",null,"班组领用",List.of(
            new com.jdy.erp.inventory.application.OtherStockOutAppService.OtherStockOutLineRequest(null,"R","CK-001",null,ONE,ZERO,null))));
        other.audit(out.get("billNo").toString());
        assertThat(str("select remark from other_stock_out")).isEqualTo("班组领用");
        assertThat(str("select count(*) from inv_stock_txn")).isEqualTo("1");
        assertThat(str("select qty_on_hand=9 from inv_stock_balance where product_id=(select id from md_product where code='R')")).isIn("true","t");
        assertThat(str("select count(*) from production_material_issue")).isEqualTo("0");
    }

    @Test void importValidatesLiveBranchesAndStopsAtReplacement() throws Exception {
        db.update("""
            insert into md_product(code,name,unit,unit_id,product_category_id,is_produce,audit_status,default_warehouse_id,default_warehouse_code)
            select 'S','S',unit,unit_id,product_category_id,false,'AUDITED',default_warehouse_id,default_warehouse_code
            from md_product where code='Q'
            """);
        audit(save("R","S",1));
        audit(save("Q","R",1));
        var bytes=workbook(sheet->importLine(sheet,2,"P","Q","1","上级"));
        var before=imports.preview("bom","bom.xlsx",bytes.length,new java.io.ByteArrayInputStream(bytes),1,10);
        assertThat(before.status()).isEqualTo("VALIDATED");
        for (String method:List.of("不领料","倒冲领料","公用辅料")) {
            db.update("update prod_bom_line set issue_method=?,issue_strategy=? where bom_id=(select id from prod_bom where code='R')",
                method,"公用辅料".equals(method)?"COMMON":"ISSUE");
            var bad=imports.preview("bom","bom.xlsx",bytes.length,new java.io.ByteArrayInputStream(bytes),1,10);
            assertThat(bad.status()).isEqualTo("INVALID");
            assertThat(bad.batchError()).contains("公用辅料".equals(method)?"无主料":"升版确认");
        }
        rejects(409,()->imports.confirm(before.id(),1,10));
        var upgrade=workbook(sheet->{
            importLine(sheet,2,"P","Q","1","上级");
            importLine(sheet,3,"R","S","1","明确实领");
        });
        var fixed=imports.preview("bomUpgrade","bom.xlsx",upgrade.length,new java.io.ByteArrayInputStream(upgrade),1,10);
        assertThat(fixed.status()).as(fixed.rows().toString()).isEqualTo("VALIDATED");
        assertThat(imports.confirm(fixed.id(),1,10).status()).isEqualTo("COMMITTED");
    }

    @Test void secondGroupFailureRestoresImportFacts() throws Exception {
        var bytes=workbook(sheet->{
            importLine(sheet,2,"P","Q","1","首组");
            importLine(sheet,3,"Q","R","1","次组");
        });
        var job=imports.preview("bom","bom.xlsx",bytes.length,new java.io.ByteArrayInputStream(bytes),1,10);
        assertThat(job.status()).isEqualTo("VALIDATED");
        var raw=new org.springframework.jdbc.core.JdbcTemplate(new org.springframework.jdbc.datasource.DriverManagerDataSource(
            System.getenv("JDY_DB_URL").replace("erp_platform",str("select current_database()")),
            System.getenv("JDY_MAINTENANCE_DB_USERNAME"),System.getenv("JDY_MAINTENANCE_DB_PASSWORD")));
        raw.execute("""
            create sequence second_group_probe;
            create function reject_second() returns trigger language plpgsql as $$
            begin
                if exists(select from prod_bom_line where bom_id<>new.bom_id) then
                    perform nextval('second_group_probe');
                    raise exception 'second group' using errcode='23514';
                end if;
                return new;
            end $$;
            grant usage on sequence second_group_probe to public;
            create trigger reject_second before insert on prod_bom_line for each row execute function reject_second()
            """);
        try {
            var facts=List.of("prod_bom","prod_bom_line","document_number_sequence","sys_operation_log","production_task_material_snapshot");
            java.util.function.Supplier<List<String>> digest=()->facts.stream().map(table->str(
                "select md5(coalesce(string_agg(to_jsonb(t)::text,',' order by to_jsonb(t)::text),'')) from "+table+" t")).toList();
            var before=digest.get();
            rejects(409,()->imports.confirm(job.id(),1,10));
            assertThat(raw.queryForObject("select is_called from second_group_probe",Boolean.class)).isTrue();
            assertThat(digest.get()).isEqualTo(before);
        } finally {
            raw.execute("drop trigger reject_second on prod_bom_line; drop function reject_second(); drop sequence second_group_probe");
        }
    }

    @Test void auditChecksFrozenStrategyAndDiff() {
        var bom=audit(save("P","Q",1));
        db.update("insert into production_task(bill_no,bom_id,product_id,warehouse_id,qty) select 'T',b.id,b.product_id,w.id,1 from prod_bom b,md_warehouse w where w.code='CK-001'");
        db.update("insert into production_task_material_snapshot(task_id,line_no,product_id,unit_qty,required_qty) select t.id,n,p.id,1,1 from production_task t,md_product p,generate_series(1,2) n where p.code='Q'");
        for (String method:List.of("不领料","倒冲领料","BACKFLUSH","公用辅料")) {
            db.update("update production_task_material_snapshot set issue_strategy=?,issue_method_snapshot=? where line_no=2",
                "BACKFLUSH".equals(method)?method:"ISSUE",method);
            rejects(409,()->app.auditTask("T"));
        }
        db.update("update production_task_material_snapshot set issue_strategy='COMMON',issue_method_snapshot=null where line_no=2");
        app.auditTask("T");
        var alt=new BomLineRequest("Q",ONE,valueOf(125,2),ONE,null,"公用辅料",null,ZERO,ZERO,null);
        var changes=differences.compare(id(bom),null,new BomRequest(null,null,null,"P",ONE,null,null,List.of(alt)));
        assertThat(changes.get("lineDiffs").toString()).contains("MODIFIED","实领","公用辅料");
    }

    @Test void importReportsCommonOnlyAlongsideOtherErrors() throws Exception {
        db.update("update md_product set is_produce=false where code='R'");
        var bytes=workbook(sheet->{
            sheet.getRow(1).createCell(1).setCellValue("发料方式");
            importLine(sheet,2,"P","R","1","辅料");
            sheet.getRow(2).createCell(1).setCellValue("公用辅料");
            importLine(sheet,3,"Q","UNKNOWN","1","其他错误");
        });
        var job=imports.preview("bom","bom.xlsx",bytes.length,new java.io.ByteArrayInputStream(bytes),1,10);
        assertThat(job.errorRows()).isEqualTo(2);
        assertThat(job.rows().getFirst().errors().toString()).contains("INVALID_ENUM");
    }

    @Test void strategyImportRejectsAmbiguousGroupAtomically() throws Exception {
        db.update("update md_product set is_produce=false where code='R'");
        db.update("update md_product set default_warehouse_id=null,default_warehouse_code=null where code='R'");
        for (String method:List.of("倒冲领料","不领料","UNKNOWN","公用辅料","实领")) {
            var bytes=workbook(sheet->{
                sheet.getRow(1).createCell(1).setCellValue("发料方式");
                importLine(sheet,2,"P","Q","1","主料");
                sheet.getRow(2).createCell(1).setCellValue("按单领料");
                importLine(sheet,3,"P","R","1","辅料");
                sheet.getRow(3).createCell(1).setCellValue(method);
                importLine(sheet,4,"Q","R","1","独立组");
                sheet.getRow(1).createCell(5).setCellValue("发料仓库编码");
                sheet.getRow(4).createCell(5).setCellValue("CK-001");
                sheet.getRow(3).createCell(5).setCellValue("CK-001");
            });
            var job=imports.preview("bom","bom.xlsx",bytes.length,new java.io.ByteArrayInputStream(bytes),1,100);
            if ("实领".equals(method)) {
                assertThat(job.errorRows()).as(job.rows().toString()).isZero();
                assertThat(imports.confirm(job.id(),1,100).status()).isEqualTo("COMMITTED");
                assertThat(str("select count(*) from prod_bom_line where line_no=2 and issue_strategy='ISSUE' and issue_warehouse_id is not null")).isEqualTo("1");
                db.update("update prod_bom_line set issue_strategy='COMMON',issue_method='公用辅料',issue_warehouse_id=null where line_no=2");
                assertThat(str("select count(*) from prod_bom_line where issue_strategy='COMMON' and issue_warehouse_id is null")).isEqualTo("1");
            } else {
                assertThat(job.errorRows()).isPositive();
                rejects(409,()->imports.confirm(job.id(),1,100));
                assertThat(str("select count(*) from prod_bom")).isEqualTo("0");
            }
        }
    }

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
            insert into document_number_sequence(document_type,prefix,width,last_number)
            values (?,?,?,0) on conflict(document_type) do update set prefix=excluded.prefix,width=excluded.width
            """, type,old,9-old.length());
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

    @Autowired @Qualifier("tenantTransactionManager") PlatformTransactionManager routed;
    @Autowired PurchaseOrderAppService orders;
    @Autowired PurchaseInAppService receipts;
    @Autowired com.jdy.erp.shared.application.DocumentLockService locks;
    @Autowired com.jdy.erp.purchase.application.PurchaseRequisitionAppService requisitions;
    @Autowired com.jdy.erp.shared.api.BillLifecycleController lifecycle;
    @Autowired com.jdy.erp.production.application.MaterialIssueAppService issues;
    @Autowired com.jdy.erp.production.application.ProductInAppService completions;

    private void scopeConflict(org.assertj.core.api.ThrowableAssert.ThrowingCallable call) {
        assertThatThrownBy(call).isInstanceOfSatisfying(ResponseStatusException.class, e -> {
            assertThat(e.getStatusCode().value()).isEqualTo(409);
            assertThat(e.getReason()).contains("未独占业务空间").doesNotContain("至少","87","SECRET");
        });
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
        if (!path.endsWith("/draft")) {
            TenantContext.setTenant(session.currentAccountSet());
            var parts=path.split("/");
            var table=switch(parts[parts.length-3]) {
                case "purchaseOrder" -> "purchase_order";
                case "purchaseIn", "purchase-ins" -> "purchase_in";
                case "purchaseReturn" -> "purchase_return";
                default -> throw new AssertionError(path);
            };
            var row=db.queryForMap("SELECT id,version FROM "+table+" WHERE bill_no=?",parts[parts.length-2]);
            json="{\"documentId\":\""+row.get("id")+"\",\"expectedVersion\":"+row.get("version")+","+json.substring(1);
        }
        var previous = RequestContextHolder.getRequestAttributes();
        TenantContext.clear();
        try {
            var response = http.perform(post(path).header("X-Account-Set-Id",session.currentAccountSet().get("id")).sessionAttr(CurrentSessionService.SESSION_USERNAME,user)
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
            var response = http.perform(request.header("X-Account-Set-Id",session.currentAccountSet().get("id")).sessionAttr(CurrentSessionService.SESSION_USERNAME,user))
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
        db.update("insert into purchase_requisition(source_type,bill_no,supplier_id) select 'MANUAL','REQ',id from md_supplier where code='S'");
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
        rejects(409, () -> orders.saveDraft(planOrder(null,id,lineId,"PLAN",1)));
        db.update("update purchase_plan set currency_code='CNY',exchange_rate=1,fx_status='KNOWN' where bill_no='PLAN'");
        db.update("update purchase_plan_line set currency_code='CNY',exchange_rate=1,fx_status='KNOWN' where id=?::uuid",lineId);
        rejects(409, () -> orders.saveDraft(planOrder(null,id,lineId,"PLAN",1)));
        assertThat(purchasePlans.detail("PLAN")).containsKey("lines");
        var no = orders.saveDraft(planOrder(null,null,null,null,null)).get("billNo").toString();
        validOrderLocks(no);
        db.update("""
            update purchase_order_line set source_purchase_plan_id=?::uuid,source_purchase_plan_line_id=?::uuid,
                source_purchase_plan_no='PLAN',source_purchase_plan_line_no=1
            """,id,lineId);
        rejects(409, () -> orders.saveDraft(planOrder(no,null,null,null,null)));
        rejects(409, () -> orders.audit(no));
        genericVoid("purchaseOrder",no,409);
        var previous = RequestContextHolder.getRequestAttributes();
        TenantContext.clear();
        try {
            for (var request : List.of(post("/api/purchase-plans"),post("/api/purchase-plans/draft"),
                    post("/api/purchase-plans/PLAN/audit"),post("/api/purchase-plans/PLAN/reverse"),
                    post("/api/purchase-plans/PLAN/push-down-order"),delete("/api/purchase-plans/PLAN"),
                    post("/api/purchase-requisitions/REQ/push-down"))) {
                var response = http.perform(request.header("X-Account-Set-Id",session.currentAccountSet().get("id"))
                    .sessionAttr(CurrentSessionService.SESSION_USERNAME,user)).andReturn().getResponse();
                assertThat(response.getStatus()).isEqualTo(410);
                assertThat(response.getContentAsString()).contains("PURCHASE_PLAN_RETIRED");
            }
        } finally {
            TenantContext.setTenant(tenants.getFirst());
            RequestContextHolder.setRequestAttributes(previous);
        }
        assertThat(str("select count(*) from purchase_plan")).isEqualTo("1");
        db.update("update purchase_requisition set status='AUDITED' where bill_no='REQ'");
        rejects(409,()->requisitions.reverse("REQ"));
        rejects(409,()->requisitions.delete("REQ"));
        rejects(409,()->requisitions.voidBill("REQ","test"));
        db.update("update purchase_order_line set source_purchase_plan_no='LOST',source_purchase_plan_line_id=null");
        var stale = cleanupRequest("ORDER");
        db.update("update purchase_order set version=version+1");
        rejects(409,()->legacy.cleanup(stale));
        legacy.cleanup(cleanupRequest("ORDER"));
        assertThat(str("select status from purchase_order")).isEqualTo("VOID");
        rejects(409,()->requisitions.reverse("REQ"));
        legacy.cleanup(cleanupRequest("PLAN"));
        assertThat(str("select count(*) from purchase_plan where retired_at is not null and status='AUDITED'")).isEqualTo("1");
        assertThat(str("select count(*) from sys_operation_log where action_code in ('RETIRE_PLAN','VOID_LEGACY_ORDER')")).isEqualTo("2");
        var draft=purchaseOrder(1);
        db.update("""
            update purchase_order_line set source_requisition_no='REQ',source_requisition_line_no=1
            where order_id=(select id from purchase_order where bill_no=?)
            """,draft);
        rejects(409,()->requisitions.reverse("REQ"));
        assertThat(str("select status from purchase_requisition")).isEqualTo("AUDITED");
        assertThat(str("select count(*) from purchase_order where status='DRAFT'")).isEqualTo("1");
        when(session.currentRoleCode()).thenReturn("NO_PURCHASE_READ");
        try {
            assertThatThrownBy(()->requisitions.reverse("REQ")).isInstanceOf(ResponseStatusException.class)
                .hasMessageContaining("409").hasMessageContaining("下游订单").hasMessageNotContaining(draft);
        } finally { when(session.currentRoleCode()).thenReturn("ADMIN"); }
        db.update("update purchase_requisition set status='DRAFT'");
        rejects(409,()->requisitions.delete("REQ"));
        rejects(409,()->requisitions.voidBill("REQ","test"));
    }

    @Autowired com.jdy.erp.purchase.application.LegacyPurchaseCleanupService legacy;
    @Autowired com.jdy.erp.shared.application.PurchaseWriteCoordinator purchaseWrites;

    private com.jdy.erp.purchase.application.LegacyPurchaseCleanupService.Cleanup cleanupRequest(String kind) {
        var row=legacy.preview(1).stream().filter(r->kind.equals(r.get("kind"))).findFirst().orElseThrow();
        return new com.jdy.erp.purchase.application.LegacyPurchaseCleanupService.Cleanup(kind,
            (UUID)row.get("id"),(Long)row.get("version"),row.get("digest").toString(),"历史核查",UUID.randomUUID().toString(),UUID.randomUUID());
    }

    private String newAuditedRequest() {
        var payload=Map.of("currencyCode","CNY","exchangeRate","1","lines",List.of(
            Map.of("productCode","P","supplierCode","S","warehouseCode","CK-001","qty",1,"unitPrice",1,"taxRate",0)));
        String no=requisitions.saveDraft(mapper.convertValue(payload,
            com.jdy.erp.purchase.application.PurchaseRequisitionAppService.PurchaseRequisitionDraftRequest.class))
            .get("billNo").toString();
        requisitions.audit(no);
        return no;
    }

    private PurchaseOrderDraftRequest sourcedDraft(String order,String request) {
        var source=db.queryForMap("""
            SELECT l.id FROM purchase_requisition_line l JOIN purchase_requisition r
            ON r.id=l.requisition_id WHERE r.bill_no=?
            """,request);
        var line=Map.of("productCode","P","warehouseCode","CK-001","qty",1,"unitPrice",1,"taxRate",0,
            "sourceOrderNo",request,"sourceLineNo",1,"sourceRequisitionLineId",source.get("id"));
        return mapper.convertValue(Map.of("billNo",order,"supplierCode","S","billDate","2026-12-23",
            "currencyCode","CNY","exchangeRate",1,"lines",List.of(line)),PurchaseOrderDraftRequest.class);
    }

    @Test void previewGroupsWholeExchangeRateWithoutExponent() throws Exception {
        var line=Map.of("productCode","P","supplierCode","S","warehouseCode","CK-001","qty",1,"unitPrice",1);
        var payload=Map.of("currency","USD","exchangeRate","10.000000","lines",List.of(line,line));
        var no=requisitions.saveDraft(mapper.convertValue(payload,
            com.jdy.erp.purchase.application.PurchaseRequisitionAppService.PurchaseRequisitionDraftRequest.class))
            .get("billNo").toString();
        requisitions.audit(no);
        var selection=new com.jdy.erp.purchase.application.RequisitionOrders.Selection(true,null,false);
        var json=mapper.writeValueAsString(conversion.convert(no,selection,true));
        var groups=mapper.readTree(json).required("groups");
        assertThat(groups.size()).isOne();
        assertThat(groups.at("/0/lines").size()).isEqualTo(2);
        assertThat(json).contains("\"exchangeRate\":10.000000").doesNotContain("1E+1");
    }

    @Test void ordinaryOrderPricesUnpricedSourceAndReversesHistoricalOrder() {
        for (boolean legacy:List.of(false,true)) for (int price:List.of(0,1)) {
            var payload=Map.of("currency","CNY","lines",List.of(
                Map.of("productCode","P","supplierCode","S","warehouseCode","CK-001","qty",1)));
            var no=requisitions.saveDraft(mapper.convertValue(payload,
                com.jdy.erp.purchase.application.PurchaseRequisitionAppService.PurchaseRequisitionDraftRequest.class))
                .get("billNo").toString();
            requisitions.audit(no);
            if (legacy) {
                assertThat(db.update("""
                    UPDATE purchase_requisition_line SET price_source=NULL
                    WHERE requisition_id=(SELECT id FROM purchase_requisition WHERE bill_no=?) AND unit_price IS NULL
                    """,no)).isOne();
                var selection=new com.jdy.erp.purchase.application.RequisitionOrders.Selection(true,null,false);
                assertThat(conversion.convert(no,selection,true).get("blockers").toString()).contains("待定价");
                rejects(409,()->conversion.convert(no,selection,false));
            }
            var request=mapper.valueToTree(sourcedDraft("",no));
            ((com.fasterxml.jackson.databind.node.ObjectNode)request.at("/lines/0")).put("unitPrice",price);
            var po=orders.saveDraft(mapper.convertValue(request,PurchaseOrderDraftRequest.class)).get("billNo").toString();
            assertThat(orders.selectableRequisitionLines("S",po).get("lines").toString()).contains("inFlightDraftQty=0");
            assertThat(orders.selectableRequisitionLines("S").get("lines").toString()).contains("inFlightDraftQty=1");
            orders.audit(po);
            orders.reverse(po);
            assertThat(str("select count(*) from purchase_requisition_line where unit_price is not null")).isEqualTo("0");
        }
    }

    @Test void requisitionLegacyAndTenantBoundaries() {
        var no=newAuditedRequest();
        var selection=new com.jdy.erp.purchase.application.RequisitionOrders.Selection(true,null,false);
        var draft=sourcedDraft("",no);
        db.update("update md_product set enabled=false where code='P'");
        assertThat(conversion.convert(no,selection,true).get("blockers").toString()).contains("物料未审核");
        rejects(409,()->conversion.convert(no,selection,false));
        assertThat(orders.selectableRequisitionLines("S").get("lines").toString()).isEqualTo("[]");
        db.update("update md_product set enabled=true where code='P'");
        db.update("update purchase_requisition set source_type='LEGACY_UNKNOWN'");
        assertThat(requisitions.detail(no).get("document").toString()).contains("LEGACY_UNKNOWN");
        assertThat(conversion.convert(no,selection,true).get("blockers").toString()).contains("来源不可执行");
        rejects(409,()->conversion.convert(no,selection,false));
        rejects(409,()->orders.saveDraft(draft));
        rejects(409,()->requisitions.reverse(no));
        db.update("update purchase_requisition set status='DRAFT'");
        rejects(409,()->requisitions.delete(no));
        rejects(409,()->requisitions.voidBill(no,"历史"));
        rejects(409,()->requisitions.audit(no));
        var edit=mapper.convertValue(Map.of("billNo",no,"expectedVersion",1,"lines",List.of(Map.of("qty",1))),
            com.jdy.erp.purchase.application.PurchaseRequisitionAppService.PurchaseRequisitionDraftRequest.class);
        rejects(409,()->requisitions.saveDraft(edit));
        tenant();
        rejects(404,()->requisitions.detail(no));
        assertThat(orders.selectableRequisitionLines("S").get("lines").toString()).isEqualTo("[]");
        assertThat(str("select count(*) from purchase_requisition")).isEqualTo("0");
        assertThat(str("select count(*) from purchase_order")).isEqualTo("0");
    }

    @Test void competingOrdersConsumeLastUnitOnce() throws Exception {
        enableHttp(tenants.getFirst());
        var source=newAuditedRequest();
        var drafts=List.of(orders.saveDraft(sourcedDraft("",source)),orders.saveDraft(sourcedDraft("",source)));
        var gate=new CyclicBarrier(2);
        var pids=ConcurrentHashMap.<String>newKeySet();
        var results=new ConcurrentLinkedQueue<Integer>();
        parallel(i->{
            try {
                new TransactionTemplate(routed).executeWithoutResult(tx->{
                    pids.add(str("select pg_backend_pid()"));
                    try { gate.await(10,TimeUnit.SECONDS); }
                    catch(Exception ex) { throw new AssertionError(ex); }
                    var no=drafts.get(i).get("billNo").toString();
                    var body=mapper.createObjectNode().put("id",str("select id from purchase_order where bill_no='"+no+"'"))
                        .put("expectedVersion",0);
                    purchaseWrites.execute("purchaseOrder",no,"AUDIT",null,body,()->orders.audit(no));
                });
                results.add(200);
            } catch(ResponseStatusException ex) { results.add(ex.getStatusCode().value()); }
        });
        assertThat(pids).hasSize(2);
        assertThat(results).containsExactlyInAnyOrder(200,409);
        assertThat(str("select string_agg(status,',' order by status) from purchase_order")).isEqualTo("AUDITED,DRAFT");
        assertThat(str("select ordered_qty=1 from purchase_requisition_line")).isIn("t","true");
        assertThat(str("select deadlocks from pg_stat_database where datname=current_database()")).isEqualTo("0");
    }

    @Test void swapRequisitionAndAuditCompeteOnSameOrder() throws Exception {
        enableHttp(tenants.getFirst());
        var first=newAuditedRequest();
        var next=newAuditedRequest();
        var no=orders.saveDraft(sourcedDraft("",first)).get("billNo").toString();
        var edit=sourcedDraft(no,next);
        var identity=mapper.createObjectNode().put("documentId",str("select id from purchase_order")).put("expectedVersion",0);
        var save=identity.deepCopy();
        save.putArray("lines").addObject().put("sourceOrderNo",next).put("sourceVersion",1)
            .put("sourceRequisitionLineId",edit.lines().getFirst().sourceRequisitionLineId().toString());
        var gate=new CyclicBarrier(2);
        var pids=ConcurrentHashMap.<String>newKeySet();
        var results=new ConcurrentLinkedQueue<Integer>();
        parallel(i->{
            try {
                new TransactionTemplate(routed).executeWithoutResult(tx->{
                    pids.add(str("select pg_backend_pid()"));
                    try { gate.await(10,TimeUnit.SECONDS); }
                    catch(Exception ex) { throw new AssertionError(ex); }
                    if (i==0) purchaseWrites.execute("purchaseOrder",no,"SAVE",null,save,()->orders.saveDraft(edit));
                    else purchaseWrites.execute("purchaseOrder",no,"AUDIT",null,identity,()->orders.audit(no));
                });
                results.add(200);
            } catch(ResponseStatusException ex) { results.add(ex.getStatusCode().value()); }
        });
        assertThat(pids).hasSize(2);
        assertThat(results).containsExactlyInAnyOrder(200,409);
        assertThat(str("select status||':'||source_requisition_no from purchase_order join purchase_order_line on order_id=purchase_order.id"))
            .isIn("AUDITED:"+first,"DRAFT:"+next);
        assertThat(str("select deadlocks from pg_stat_database where datname=current_database()")).isEqualTo("0");
    }

    @Autowired com.jdy.erp.purchase.application.RequisitionOrders conversion;

    @Test void previewRejectsLegacyFxAndPlansAndAuditRejectsChangedSupplier() {
        var no=newAuditedRequest();
        var order=orders.saveDraft(sourcedDraft("",no)).get("billNo").toString();
        db.update("insert into md_supplier(code,name,audit_status) values ('CHANGED','CHANGED','AUDITED')");
        // Simulate stale data from before the active draft guard was introduced.
        db.update("update purchase_requisition_line set supplier_id=(select id from md_supplier where code='CHANGED')");
        rejects(409,()->orders.audit(order));
        db.update("""
            insert into purchase_plan(bill_no,source_requisition_id,source_requisition_no,supplier_id,
                supplier_code_snapshot,supplier_name_snapshot,status)
            select 'PLAN',id,bill_no,supplier_id,'S','S','AUDITED' from purchase_requisition
            """);
        db.update("""
            update purchase_requisition set fx_status='LEGACY_UNKNOWN',exchange_rate=null,
                base_amount=null,base_net_amount=null,base_tax_amount=null
            """);
        var pick=new com.jdy.erp.purchase.application.RequisitionOrders.Pick(
            UUID.fromString(str("select id from purchase_requisition_line")),valueOf(2));
        var selection=new com.jdy.erp.purchase.application.RequisitionOrders.Selection(false,List.of(pick),false);
        assertThat(conversion.convert(no,selection,true).get("blockers").toString())
            .contains("汇率不明","超过余量","旧采购计划");
        rejects(409,()->conversion.convert(no,selection,false));
    }

    @Test void sameVersionAcrossTwoPurchaseConnections() throws Exception {
        enableHttp(tenants.getFirst());
        var no=purchaseOrder(1);
        var body=mapper.createObjectNode().put("documentId",str("select id from purchase_order")).put("expectedVersion",0);
        var barrier=new CyclicBarrier(2);
        var pids=ConcurrentHashMap.<String>newKeySet();
        try (var pool=Executors.newFixedThreadPool(2)) {
            Callable<Integer> update=()->{
                TenantContext.setTenant(tenants.getFirst());
                login();
                try {
                    return new TransactionTemplate(routed).execute(tx->{
                        pids.add(str("select pg_backend_pid()"));
                        try { barrier.await(10,TimeUnit.SECONDS); }
                        catch (Exception ex) { throw new IllegalStateException(ex); }
                        purchaseWrites.execute("purchaseOrder",no,"SAVE",null,body,
                            ()->orders.saveDraft(planOrder(no,null,null,null,null)));
                        return 200;
                    });
                } catch (ResponseStatusException ex) { return ex.getStatusCode().value(); }
                finally { TenantContext.clear(); RequestContextHolder.resetRequestAttributes(); }
            };
            var first=pool.submit(update);
            var second=pool.submit(update);
            assertThat(List.of(first.get(20,TimeUnit.SECONDS),second.get(20,TimeUnit.SECONDS))).containsExactlyInAnyOrder(200,409);
        }
        assertThat(pids).hasSize(2);
        assertThat(str("select version from purchase_order")).isEqualTo("1");
        assertThat(str("select deadlocks from pg_stat_database where datname=current_database()")).isEqualTo("0");
    }

    @Test void commandReplayAndLogInsertFailureAreAtomic() {
        enableHttp(tenants.getFirst());
        var body=mapper.createObjectNode().put("requestId",UUID.randomUUID().toString());
        var first=purchaseWrites.execute("purchaseOrder",null,"SAVE",null,body,
            ()->orders.saveDraft(planOrder(null,null,null,null,null)));
        var again=purchaseWrites.execute("purchaseOrder",null,"SAVE",null,body,()->{ throw new AssertionError(); });
        assertThat(again).containsEntry("replayed",true).containsEntry("id",first.get("id"));
        rejects(409,()->purchaseWrites.execute("purchaseOrder",null,"SAVE",null,body.deepCopy().put("currency","USD"),Map::of));
        var id=UUID.randomUUID().toString();
        body.put("requestId",id);
        assertThatThrownBy(()->purchaseWrites.execute("purchaseOrder",null,"SAVE",null,body,()->{
            var result=orders.saveDraft(planOrder(null,null,null,null,null));
            db.update("""
                INSERT INTO sys_operation_log(module_code,action_code,target_type,success,account_set_id,
                    operated_by,actor_type,actor_username,after_state)
                SELECT module_code,action_code,target_type,success,account_set_id,operated_by,actor_type,
                    actor_username,jsonb_build_object('requestId',?::text) FROM sys_operation_log
                WHERE action_code='SAVE' AND module_code='PURCHASE' AND after_state->>'requestId' IS NOT NULL LIMIT 1
                """,id);
            return result;
        })).hasRootCauseInstanceOf(org.postgresql.util.PSQLException.class)
            .hasStackTraceContaining("purchase_command_request");
        assertThat(str("select count(*) from purchase_order")).isEqualTo("1");
        assertThat(str("select count(*) from sys_operation_log where after_state->>'requestId' is not null")).isEqualTo("1");
    }

    @Test void separatePurchaseTargetsAndDeleteReplay() {
        enableHttp(tenants.getFirst());
        var body=mapper.createObjectNode().put("requestId",UUID.randomUUID().toString());
        var order=purchaseWrites.execute("purchaseOrder",null,"SAVE",null,body,
            ()->orders.saveDraft(planOrder(null,null,null,null,null)));
        var receipt=purchaseWrites.execute("purchaseIn",null,"SAVE",null,body,
            ()->Map.of("billNo",receiptDraft(null)));
        assertThat(purchaseWrites.execute("purchaseIn",null,"SAVE",null,body,Map::of))
            .containsEntry("id",receipt.get("id")).containsEntry("replayed",true);
        String no=order.get("billNo").toString();
        body.put("expectedVersion",0).put("documentId",order.get("id").toString()).put("reason","清理草稿");
        purchaseWrites.execute("purchaseOrder",no,"DELETE",null,body,()->orders.delete(no));
        assertThat(purchaseWrites.execute("purchaseOrder",no,"DELETE",null,body,Map::of))
            .containsEntry("status","DELETED").containsEntry("replayed",true);
    }

    @Test void receiptLineReplacementKeepsEveryPostedField() {
        enableHttp(tenants.getFirst());
        var no=receiptDraft(null);
        receipts.audit(no);
        receipts.reverse(no);
        var sql="select jsonb_agg(to_jsonb(t) order by t.id)::text from inv_stock_txn t";
        var original=str(sql);
        var old=str("select id from purchase_in_line");
        assertThat(original).contains(old);
        var line=new PurchaseInLineRequest(null,"P","CK-001",null,null,ONE,ONE,ZERO,null);
        receipts.saveDraft(new PurchaseInDraftRequest(no,null,"S","2026-12-21",null,null,List.of(line)));
        assertThat(str("select id from purchase_in_line")).isNotEqualTo(old);
        assertThat(str(sql)).isEqualTo(original);
        rejects(409,()->receipts.delete(no));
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
        for (var reason : List.of("超".repeat(1001),exact,exact+"x","\\".repeat(4100))) {
            purchasePost(path,mapper.writeValueAsString(Map.of("reason",reason,"password","fixture")),400);
            assertThat(str(snapshot)).isEqualTo(before);
            assertThat(str("select count(*) from sys_operation_log")).isEqualTo(count);
            assertThat(str("select count(*) from doc_edit_lock")).isEqualTo("1");
        }
        purchasePost(path,mapper.writeValueAsString(Map.of("reason",exact,"password","fixture","requestId",UUID.randomUUID())),400);
        assertThat(str(snapshot)).isEqualTo(before);
        assertThat(str("select count(*) from sys_operation_log")).isEqualTo(count);
        var limit = prefix + "测".repeat(1000-prefix.length());
        purchasePost(path,mapper.writeValueAsString(Map.of("reason",limit,"password","fixture")),200);
        assertThat(str("select status from purchase_return")).isEqualTo("VOID");
        assertThat(str("select after_state->>'voidReason' from sys_operation_log where action_code='VOID'")).isEqualTo(limit);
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
            "sourceOrderNo":"%s","sourceVersion":%s,"sourceLineNo":1,"qty":1,"unitPrice":1,"taxRate":0}]}
            """;
        purchasePost("/api/purchase-ins/draft",body.formatted("MISSING",0),409);
        purchasePost("/api/purchase-returns/draft",body.formatted("MISSING",0),409);
        var original = new ArrayList<String>();
        for (int i=0;i<rounds;i++) {
            var receipt = receiptDraft(order);
            receipts.audit(receipt);
            original.add(receipt);
        }
        var orderVersion=str("select version from purchase_order");
        var receiptVersion=str("select version from purchase_in where bill_no='"+forReturn+"'");
        purchasePost("/api/purchase-ins/draft",body.formatted(order,"null"),400);
        purchasePost("/api/purchase-ins/draft",body.formatted(order,9999),409);
        long start = System.nanoTime();
        try (var pool = Executors.newFixedThreadPool(3)) {
            for (var receipt : original) {
                var barrier = new CyclicBarrier(3);
                var jobs = new ArrayList<Future<?>>();
                for (int worker : List.of(0,1,2)) jobs.add(pool.submit(() -> {
                    try {
                        barrier.await(5,TimeUnit.SECONDS);
                        switch (worker) {
                            case 0 -> purchasePost("/api/purchase-ins/draft",body.formatted(order,orderVersion),201);
                            case 1 -> purchasePost("/api/purchase-ins/"+receipt+"/red-reverse","{\"reason\":\"核查\",\"billDate\":\"2026-12-21\"}",201);
                            case 2 -> purchasePost("/api/purchase-returns/draft",body.formatted(forReturn,receiptVersion),201);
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
        assertThat(str("""
            select count(*) from sys_operation_log blue join sys_operation_log red
              on blue.after_state->>'correlationId'=red.after_state->>'correlationId'
            join purchase_in r on r.id=red.target_id and r.red_source_bill_id=blue.target_id
            where blue.action_code='RED_REVERSE' and red.action_code='CREATE_RED_DRAFT'
              and coalesce(red.before_state,'{}'::jsonb)='{}'::jsonb
            """)).isEqualTo("10");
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
                                    .header("X-Account-Set-Id",session.currentAccountSet().get("id")).sessionAttr(CurrentSessionService.SESSION_USERNAME,user)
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
            var response = http.perform(get("/api/lists/bom-list"+suffix).header("X-Account-Set-Id",session.currentAccountSet().get("id")).sessionAttr(CurrentSessionService.SESSION_USERNAME,user))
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
    @Autowired com.jdy.erp.masterdata.application.MasterDataImportService imports;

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

    @Test void workbookPrecisionAndGroups() throws Exception {
        var bytes = workbook(sheet -> {
            importLine(sheet,2,"P","Q","1.23456","ERROR:文本");
            importLine(sheet,5,"Q","R","1.2345E3","真实值");
            importLine(sheet,6,"P","R","99999999999999.9999","上限");
            importLine(sheet,7,"R","P","100000000000000","越界");
        });
        var job = imports.preview("bom","test.xlsx",bytes.length,new java.io.ByteArrayInputStream(bytes),1,1);
        assertThat(job.rowTotal()).isEqualTo(3);
        assertThat(job.errorRows()).isEqualTo(2);
        assertThat(job.rows()).extracting(r -> r.rowNo()).containsExactly(3,7);
        assertThat(job.rows().getFirst().errors()).singleElement().satisfies(e -> assertThat(e.field()).isEqualTo("qty"));
        assertThat(job.rows().getLast().payload()).containsEntry("qty","99999999999999.9999");
        assertThat(imports.get(job.id(),2,1).rows().getFirst().payload()).containsEntry("qty","1234.5");
        try (var receipt = new org.apache.poi.xssf.usermodel.XSSFWorkbook(new java.io.ByteArrayInputStream(imports.errorReceipt(job.id()).bytes()))) {
            var sheet = receipt.getSheetAt(0);
            assertThat(sheet.getRow(1).getCell(0).toString()).isEqualTo("*子件用量");
            assertThat(sheet.getRow(2).getCell(0).toString()).isEqualTo("1.23456");
            assertThat(sheet.getRow(2).getCell(3).toString()).isEqualTo("ERROR:文本");
            assertThat(sheet.getRow(2).getCell(8).toString()).contains("子件用量");
            assertThat((Object) sheet.getRow(3)).isNull();
            assertThat(sheet.getRow(5).getCell(0).toString()).isEqualTo("1.2345E3");
        }
        var loop = workbook(sheet -> {
            importLine(sheet,2,"P","Q","1","上级");
            importLine(sheet,3,"Q","R","1","环");
            importLine(sheet,4,"R","Q","1","环");
        });
        var errors = imports.preview("bom","cycle.xlsx",loop.length,new java.io.ByteArrayInputStream(loop),1,100);
        assertThat(errors.rows().getLast().errors().getFirst().message()).contains("循环","Q","R");
    }

    @Test void cycleOnlyMarksItsEdges() throws Exception {
        var bytes = workbook(sheet -> {
            importLine(sheet,2,"P","Q","1","上级");
            importLine(sheet,3,"Q","R","1","环");
            importLine(sheet,4,"R","Q","1","环");
        });
        var job = imports.preview("bom","cycle.xlsx",bytes.length,new java.io.ByteArrayInputStream(bytes),1,10);
        assertThat(job.errorRows()).isEqualTo(2);
        assertThat(job.rows().getFirst().valid()).isTrue();
        assertThat(job.rows().getLast().errors().getFirst().message()).contains("Q → R → Q");
    }

    @Test void cycleSkipsUnrelatedSibling() throws Exception {
        var bytes = workbook(sheet -> {
            importLine(sheet,2,"Q","P","1","无关");
            importLine(sheet,3,"Q","R","1","环");
            importLine(sheet,4,"R","Q","1","环");
        });
        var job = imports.preview("bom","sibling.xlsx",bytes.length,new java.io.ByteArrayInputStream(bytes),1,10);
        assertThat(job.rows().stream().filter(r -> !r.valid()).map(r -> r.rowNo())).containsExactly(4,5);
        assertThat(job.canConfirm()).isFalse();
    }

    @Test void ancestorOverflowIsBatchError() throws Exception {
        var bytes = workbook(sheet -> importLine(sheet,2,"Q","R","1","子件"));
        var before = imports.preview("bom","before.xlsx",bytes.length,new java.io.ByteArrayInputStream(bytes),1,10);
        assertThat(before.canConfirm()).isTrue();
        db.update("insert into prod_bom(code,product_id) select 'ROOT',id from md_product where code='P'");
        db.update("""
            insert into prod_bom_line(bom_id,line_no,material_id,qty)
            select b.id,n,p.id,1 from prod_bom b,md_product p,generate_series(1,500) n
            where b.code='ROOT' and p.code='Q'
            """);
        rejects(409, () -> imports.confirm(before.id(),1,10));
        var stale = imports.get(before.id(),1,10);
        assertThat(stale.status()).isEqualTo("STALE");
        assertThat(stale.batchError()).contains("批次错误","上级","500");
        var job = imports.preview("bom","after.xlsx",bytes.length,new java.io.ByteArrayInputStream(bytes),1,10);
        assertThat(job.status()).isEqualTo("INVALID");
        assertThat(job.canConfirm()).isFalse();
        assertThat(job.errorRows()).isZero();
        assertThat(job.rows().getFirst().errors()).isEmpty();
        assertThat(job.bomSummary()).contains("错误 1","批次错误").doesNotContain("检查路径");
        assertThat(job.batchError()).contains("批次错误","上级","500","检查路径 P → Q → R","导入行 3");
        try (var receipt = new org.apache.poi.xssf.usermodel.XSSFWorkbook(new java.io.ByteArrayInputStream(imports.errorReceipt(job.id()).bytes()))) {
            assertThat(receipt.getSheetAt(0).getRow(0).getCell(1).toString()).contains("批次错误","P → Q → R","导入行 3");
            assertThat(receipt.getSheetAt(0).getRow(2).getCell(8).toString()).isEmpty();
        }
        assertThat(str("select count(*) from prod_bom")).isEqualTo("1");
    }

    @Test void originalTemplatesAndNumericInputs() throws Exception {
        var registry = new com.jdy.erp.masterdata.application.MasterDataImportDefinitionRegistry();
        var parser = new com.jdy.erp.masterdata.application.MasterDataImportWorkbookService(registry);
        for (var def : registry.all()) {
            if (def.bomImport()) continue;
            try (var input = getClass().getResourceAsStream("/" + def.resourcePath())) {
                var bytes = input.readAllBytes();
                assertThat(parser.parse(def,def.fileName(),bytes.length,new java.io.ByteArrayInputStream(bytes)).type())
                    .isEqualTo(def.type());
            }
        }
        var numeric = workbook(sheet -> {
            importLine(sheet,2,"P","Q","1234","整数");
            importLine(sheet,3,"P","R","1e-4","下限");
            importLine(sheet,4,"Q","R","1e-5","小数超限");
            importLine(sheet,5,"R","P","NaN","非法");
            importLine(sheet,6,"R","Q","1e99999999","异常指数");
        });
        var result = parser.parse("bom","values.xlsx",numeric.length,new java.io.ByteArrayInputStream(numeric));
        assertThat(result.rows().getFirst().payload()).containsEntry("qty","1234");
        assertThat(result.rows().get(1).payload()).containsEntry("qty","0.0001");
        assertThat(result.rows().subList(2,5)).allSatisfy(row -> assertThat(row.errors()).isNotEmpty());
    }

    @Test void sharedStringsBudget() throws Exception {
        var bytes = workbook(sheet -> {
            String repeated = "大".repeat(32767);
            for (int i=2;i<550;i++) sheet.createRow(i).createCell(3).setCellValue(repeated);
        });
        rejects(400, () -> imports.preview("bom","big.xlsx",bytes.length,new java.io.ByteArrayInputStream(bytes),1,10));
        assertThat(str("select count(*) from md_import_batch")).isEqualTo("0");
    }

    @Test void importSharedDraftAndRejectExistingDraft() throws Exception {
        byte[] bytes;
        try (var in = getClass().getResourceAsStream("/master-data-import/bom.xlsx");
             var book = new org.apache.poi.xssf.usermodel.XSSFWorkbook(in);
             var out = new java.io.ByteArrayOutputStream()) {
            for (int i=0;i<2;i++) {
                var row = book.getSheetAt(0).createRow(2+i);
                row.createCell(0).setCellValue(i==0 ? "P" : "Q");
                row.createCell(1).setCellValue("R");
                row.createCell(2).setCellValue(1);
                row.createCell(3).setCellValue(3);
            }
            book.write(out);
            bytes = out.toByteArray();
        }
        var job = imports.preview("bom","bom.xlsx",bytes.length,new java.io.ByteArrayInputStream(bytes),1,100);
        assertThat(job.canConfirm()).isTrue();
        assertThat(job.rows().getFirst().payload()).containsEntry("resolved","CK-001");
        db.update("insert into document_number_sequence(document_type,prefix,width,last_number,enabled) values ('bom','BOM',6,0,false)");
        try {
            rejects(409, () -> imports.confirm(job.id(),1,100));
            assertThat(imports.get(job.id(),1,100).status()).isEqualTo("STALE");
            assertThat(str("select count(*) from prod_bom")).isEqualTo("0");
        } finally {
            db.update("update document_number_sequence set enabled=true where document_type='bom'");
        }
        var retry = imports.preview("bom","bom.xlsx",bytes.length,new java.io.ByteArrayInputStream(bytes),1,100);
        for (int i=0;i<2;i++) assertThat(imports.confirm(retry.id(),1,100).status()).isEqualTo("COMMITTED");
        assertThat(str("select count(*) from prod_bom where audit_status='DRAFT' and not is_current")).isEqualTo("2");
        assertThat(str("select count(*) from prod_bom_line where child_bom_id is null")).isEqualTo("2");
        assertThat(str("select count(*) from prod_bom_line where qty_numerator=1 and qty_denominator=3")).isEqualTo("2");
        var stale = imports.preview("bomUpgrade","bom.xlsx",bytes.length,new java.io.ByteArrayInputStream(bytes),1,100);
        assertThat(stale.errorRows()).isEqualTo(2);
    }

    @Test void emptyBomAndMissingWarehouse() throws Exception {
        rejects(400, () -> app.saveBom(new BomRequest(null,null,null,"P",ONE,null,null,List.of())));
        db.update("UPDATE md_product SET default_warehouse_id=NULL,default_warehouse_code=NULL WHERE code='Q'");
        var draft = save("P","Q",1);
        rejects(400, () -> audit(draft));
        assertThat(str("select audit_status from prod_bom")).isEqualTo("DRAFT");
        when(session.currentAccountSet()).thenReturn(tenants.getFirst());
        when(session.isAuthenticated()).thenReturn(true);
        TenantContext.clear();
        var response = http.perform(post("/api/production/boms").contentType("application/json")
            .content("{\"productCode\":\"P\",\"qty\":1,\"lines\":[]}")
            .header("X-Account-Set-Id",session.currentAccountSet().get("id"))
            .sessionAttr(CurrentSessionService.SESSION_USERNAME,user)).andReturn().getResponse();
        assertThat(response.getStatus()).isEqualTo(400);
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
            assertThat(http.perform(get("/api/master-data/import/templates")
                .header("X-Account-Set-Id",session.currentAccountSet().get("id"))
                .sessionAttr(CurrentSessionService.SESSION_USERNAME,user)).andReturn().getResponse().getStatus()).isEqualTo(403);
            String path = "/api/production/boms";
            var response = http.perform(get(path+"/current-lookup").param("productCode","P")
                .header("X-Account-Set-Id",session.currentAccountSet().get("id")).sessionAttr(CurrentSessionService.SESSION_USERNAME,user)).andReturn().getResponse();
            assertThat(response.getStatus()).isEqualTo(200);
            assertThat(response.getContentAsString()).contains("versionNo","P","bomId",id(b),"revision",rev(b)).doesNotContain("lines");
            for (var request : List.of(post(path),post(path+"/"+id(b)+"/audit"),get(path+"/"+id(b)),
                    post(path+"/"+id(b)+"/reverse"),post(path+"/"+id(b)+"/enable"),post(path+"/"+id(b)+"/disable"),
                    org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete(path+"/"+id(b))))
                assertThat(http.perform(request.header("X-Account-Set-Id",session.currentAccountSet().get("id")).sessionAttr(CurrentSessionService.SESSION_USERNAME,user)).andReturn()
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

    @Test void concurrentProductionPurchaseAndVoidRetry() throws Exception {
        db.update("update md_product set is_produce=false where code='Q'");
        audit(save("P","Q",1));
        var bom=app.currentBom("P");
        var line=new PlanLineRequest(str("select id from md_product where code='P'"),"P","P","CK-001",
            ONE,null,null,false,true,null,(Integer)bom.get("versionNo"),(String)bom.get("bomId"),(String)bom.get("revision"));
        app.createPlan(new PlanRequest(null,null,null,null,null,null,null,null,List.of(line)));
        var no=str("select bill_no from production_plan");
        app.auditPlan(no);
        freezePlan();
        var pids=ConcurrentHashMap.<String>newKeySet();
        var start=new CyclicBarrier(2);
        var conflicts=new java.util.concurrent.atomic.AtomicInteger();
        parallel(i->{
            try {
                new TransactionTemplate(routed).executeWithoutResult(tx->{
                    pids.add(str("select pg_backend_pid()"));
                    try { start.await(10,TimeUnit.SECONDS); }
                    catch(Exception e) { throw new AssertionError(e); }
                    generate(no,true);
                });
            } catch(ResponseStatusException e) {
                assertThat(e.getStatusCode().value()).isEqualTo(409);
                conflicts.incrementAndGet();
            }
        });
        assertThat(pids).hasSize(2);
        assertThat(conflicts.get()).isOne();
        var original=str("select bill_no from purchase_requisition");
        var sourceId=str("select id from purchase_requisition_line limit 1");
        var edit=mapper.createObjectNode().put("billNo",original).put("expectedVersion",Long.parseLong(str("select version from purchase_requisition")));
        var lines=edit.putArray("lines");
        org.assertj.core.api.ThrowableAssert.ThrowingCallable save=()->requisitions.saveDraft(mapper.convertValue(edit,
            com.jdy.erp.purchase.application.PurchaseRequisitionAppService.PurchaseRequisitionDraftRequest.class));
        rejects(400,()->new com.jdy.erp.purchase.application.PurchaseRequisitionAppService.PurchaseRequisitionDraftRequest(
            original,0L,List.of()));
        var changedLine=lines.addObject().put("qty",1);
        rejects(400,save);
        changedLine.put("id",UUID.randomUUID().toString());
        rejects(400,save);
        changedLine.put("id",sourceId).put("productCode","P");
        rejects(400,save);
        changedLine.remove("productCode");
        changedLine.put("qty",999999);
        rejects(409,save);
        rejects(409,()->requisitions.delete(original));
        requisitions.voidBill(original,"采购需求重算");
        generate(no,false);
        generate(no,true);
        assertThat(str("select count(*) from production_task")).isEqualTo("1");
        assertThat(str("select count(*) from purchase_requisition where status<>'VOID'")).isEqualTo("1");
        assertThat(str("select count(*) from purchase_requisition where status='VOID'")).isEqualTo("1");
    }


    @Autowired com.jdy.erp.production.application.ProductionPreviewService previews;
    @Autowired com.jdy.erp.production.application.ProductionConfirmationService confirmations;
    @Autowired com.jdy.erp.production.application.ProductionWriteCoordinator coordinator;

    private void generate(String no,boolean purchase) {
        var input=mapper.createObjectNode().put("targetPlanId",str("select id from production_plan where bill_no='"+no+"'"));
        var preview=previews.preview(input);
        var command=mapper.createObjectNode().put("previewToken",preview.get(purchase?"requisitionToken":"previewToken").toString())
            .put("expectedVersion",str("select version from production_plan where bill_no='"+no+"'"))
            .put("requestId",UUID.randomUUID().toString());
        command.set("preview",input);
        coordinator.execute("productionPlan",no,purchase?"GENERATE_REQUISITION":"GENERATE_TASKS",command,
            ()->confirmations.generate(no,command,purchase));
    }

    private void freezePlan() {
        db.update("UPDATE production_plan_line l SET plan_delivery_date=current_date+2,bom_revision="+com.jdy.erp.production.application.BomIntegrity.REVISION+
            " FROM prod_bom b WHERE l.bom_id=b.id");
        db.update("UPDATE inv_stock_balance SET qty_available=0,qty_on_hand=0");
    }

    @Test void exactMaintenanceKitAndSnapshot() {
        var three = valueOf(3);
        var invalid = new BomLineRequest("Q",ONE,three,ONE,null,null,null,ZERO,ZERO,null,null,null,null,ONE,TEN);
        rejects(400, () -> app.saveBom(new BomRequest(null,null,null,"P",ONE,null,null,List.of(invalid))));
        assertThat(str("select count(*) from prod_bom")).isEqualTo("0");
        var line = new BomLineRequest("Q",ONE,three,ONE,null,null,null,ZERO,ZERO,null);
        var saved = app.saveBom(new BomRequest(null,null,null,"P",ONE,null,null,List.of(line)));
        db.update("update prod_bom set code='P'");
        audit(app.bomDetail(id(saved)));
        assertThat(str("select qty_numerator||'/'||qty_denominator from prod_bom_line")).isEqualTo("1/3");
        var plan = app.createPlan(planFor(app.currentBom("P")));
        var no = plan.get("billNo").toString();
        db.update("update production_plan_line set planned_qty=3");
        app.auditPlan(no);
        var detail = com.jdy.erp.production.application.ProductionKitQuery.rows(db,no,false).getFirst();
        assertThat(detail.get("requiredQty").toString()).isEqualTo("1.0000");
        assertThat(lists.seedRows("kit-analysis-list","header",10).getFirst().get("requiredQty")).isEqualTo("1.0000");
        rejects(409,()->app.createTask(new TaskRequest(null,null,"P","CK-001",three)));
        freezePlan();
        generate(no,false);
        assertThat(str("select required_qty from production_task_material_snapshot")).isEqualTo("1.0000");
        assertThat(str("select policy_version from production_task")).isEqualTo("2");
        assertThat(str("select qty_numerator||'/'||qty_denominator from production_task_material_snapshot")).isEqualTo("1/3");
        db.update("update production_task set policy_version=1");
        db.update("update prod_bom_line set loss_rate=20");
        var task = str("select bill_no from production_task");
        app.createTask(new TaskRequest(task,no,"P","CK-001",three,null,null,"只改备注"));
        audit(save("R","Q",1));
        rejects(409, () -> app.createTask(new TaskRequest(task,null,"R","CK-001",three)));
        app.auditTask(task);
        app.reverseTask(task);
        rejects(409, () -> app.createTask(new TaskRequest(task,null,"P","CK-001",TEN)));
        assertThat(str("select required_qty from production_task_material_snapshot")).isEqualTo("1.0000");
    }

    @Test void kitRowLimitRejectsRatherThanTruncates() {
        audit(save("P","Q",1));
        var no = app.createPlan(planFor(app.currentBom("P"))).get("billNo").toString();
        db.update("""
            insert into production_plan_line(plan_id,line_no,bom_id,product_id,warehouse_id,planned_qty,
                product_code_snapshot,product_name_snapshot,bom_code_snapshot,bom_version_no)
            select id,n,bom_id,product_id,warehouse_id,1,'P','P','P',1 from production_plan,generate_series(2,20000) n
            """);
        assertThat(com.jdy.erp.production.application.ProductionKitQuery.rows(db,no,false)).hasSize(1);
        db.update("""
            insert into production_plan_line(plan_id,line_no,bom_id,product_id,warehouse_id,planned_qty,
                product_code_snapshot,product_name_snapshot,bom_code_snapshot,bom_version_no)
            select id,20001,bom_id,product_id,warehouse_id,1,'P','P','P',1 from production_plan
            """);
        rejects(409, () -> com.jdy.erp.production.application.ProductionKitQuery.rows(db,no,false));
    }

    @Test void legacyOrphanCannotRebuild() {
        audit(save("P","Q",1));
        db.update("""
            insert into production_task(bill_no,bom_id,product_id,warehouse_id,qty)
            select 'OLD',b.id,b.product_id,w.id,1 from prod_bom b,md_warehouse w where w.code='CK-001'
            """);
        rejects(409, () -> app.createTask(new TaskRequest("OLD",null,"P","CK-001",TEN)));
        assertThat(str("select count(*) from production_task_material_snapshot")).isEqualTo("0");
    }

    @Test void exactChildRelease() {
        db.update("update md_product set is_produce=false where code='R'");
        db.update("insert into md_production_department(code,name,audit_status) values ('EX','精算','AUDITED')");
        db.update("update md_product set default_workshop_id=(select id from md_production_department where code='EX') where code='Q'");
        audit(save("Q","R",10000));
        var parent = save("P","Q",1);
        db.update("update prod_bom_line set loss_rate=0.004 where bom_id=?::uuid",id(parent));
        audit(app.bomDetail(id(parent)));
        var plan = app.createPlan(planFor(app.currentBom("P")));
        String no = plan.get("billNo").toString();
        db.update("update production_plan_line set expand_multilevel_tasks=true");
        app.auditPlan(no);
        freezePlan();
        generate(no,false);
        assertThat(str("select qty from production_task where source_kind='BOM_CHILD'")).isEqualTo("1.0001");
        assertThat(str("select required_qty from production_task_material_snapshot s join production_task t on t.id=s.task_id where t.source_kind='BOM_CHILD'"))
            .isEqualTo("10000.4000");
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

    private com.jdy.erp.masterdata.application.MasterDataImportService.JobView previewBom(byte[] bytes) {
        return imports.preview("bom","test.xlsx",bytes.length,new java.io.ByteArrayInputStream(bytes),1,100);
    }

    @Test void dateFormatsAndEmptyErrors() throws Exception {
        var bytes=workbook(sheet -> {
            int i=2;
            for (var type : List.of("e","b","d")) {
                for (boolean empty : List.of(false,true)) {
                    var cell=sheet.createRow(i++).createCell(0).getCTCell();
                    cell.setT(org.openxmlformats.schemas.spreadsheetml.x2006.main.STCellType.Enum.forString(type));
                    if (empty) cell.setV("");
                }
            }
            importLine(sheet,i++,"P","Q","1.2E1","=1+2");
            for (var fmt : List.of("m/d/yy","yyyy-mm-dd","yyyy年m月d日","0.00E+00")) {
                importLine(sheet,i,"P","Q","46378",fmt);
                var cell=sheet.getRow(i++).getCell(0);
                cell.getCellStyle().setDataFormat(sheet.getWorkbook().createDataFormat().getFormat(fmt));
                if (fmt.contains("-")) cell.getCTCell().unsetT();
            }
            importLine(sheet,i,"Q","R","1","异常");
            sheet.getRow(i).getCell(0).setCellErrorValue(org.apache.poi.ss.usermodel.FormulaError.DIV0.getCode());
        });
        var job=previewBom(bytes);
        assertThat(job.totalRows()).isEqualTo(6);
        assertThat(job.errorRows()).isEqualTo(4);
        assertThat(job.rows().getFirst().rowNo()).isEqualTo(9);
        assertThat(job.rows().getFirst().valid()).isTrue();
        for (var row : job.rows().subList(1,4)) assertThat(row.errors().toString()).contains("DATE_CELL","qty");
        assertThat(job.rows().get(4).valid()).isTrue();
        assertThat(job.rows().getLast().errors().toString()).contains("CELL_ERROR","#DIV/0!");
        assertThat(str("select count(*) from prod_bom")).isEqualTo("0");
        try (var receipt=new org.apache.poi.xssf.usermodel.XSSFWorkbook(new java.io.ByteArrayInputStream(imports.errorReceipt(job.id()).bytes()))) {
            var text=receipt.getSheetAt(0).getRow(8).getCell(3);
            assertThat(text.getStringCellValue()).isEqualTo("=1+2");
            assertThat(text.getCellStyle().getDataFormatString()).isEqualTo("@");
        }
    }

    @Test void excelLimitsAndFormula() throws Exception {
        var parser=new com.jdy.erp.masterdata.application.MasterDataImportWorkbookService(
            new com.jdy.erp.masterdata.application.MasterDataImportDefinitionRegistry());
        var formula=workbook(s -> s.createRow(2).createCell(0).setCellFormula("1/0"));
        rejects(400,()->previewBom(formula));
        var wide=workbook(s -> s.createRow(2).createCell(64).setCellValue("x"));
        rejects(400,()->previewBom(wide));
        for (int n : List.of(5000,5001)) {
            var bytes=workbook(s -> {
                s.getRow(1).createCell(63).setCellValue("行号");
                for(int i=0;i<n;i++) {
                    var row=s.createRow(i+2);
                    row.createCell(0).setCellValue(1);
                    row.createCell(2).setCellValue("Q");
                    row.createCell(4).setCellValue("P"+i);
                    row.createCell(63).setCellValue(1);
                }
            });
            if (n==5001) rejects(413,()->previewBom(bytes));
            else {
                var size=10*1024*1024;
                var padded=new byte[size];
                System.arraycopy(bytes,0,padded,0,bytes.length);
                // Insert padding before the central directory and update its EOCD offset.
                var buffer=java.nio.ByteBuffer.wrap(padded).order(java.nio.ByteOrder.LITTLE_ENDIAN);
                int offset=buffer.getInt(bytes.length-6);
                Arrays.fill(padded,offset,size,(byte)0);
                System.arraycopy(bytes,offset,padded,offset+size-bytes.length,bytes.length-offset);
                buffer.putInt(size-6,offset+size-bytes.length);
                assertThat(parser.parse("bom","limit.xlsx",size,new java.io.ByteArrayInputStream(padded)).rows()).hasSize(5000);
                rejects(413,()->previewBom(Arrays.copyOf(padded,size+1)));
            }
        }
        var out=new java.io.ByteArrayOutputStream();
        try(var zip=new java.util.zip.ZipOutputStream(out)) {
            for(int i=0;i<1025;i++) zip.putNextEntry(new java.util.zip.ZipEntry("a"+i+".xml"));
        }
        assertThatThrownBy(()->previewBom(out.toByteArray())).hasMessageContaining("1024");
        assertThat(str("select count(*) from md_import_batch")).isEqualTo("0");
    }

    @Test void textOnlyBomCodes() throws Exception {
        db.update("insert into md_warehouse(code,name,audit_status) values ('12','W12','AUDITED'),('0012','W0012','AUDITED')");
        db.update("""
            insert into md_product(code,name,unit,unit_id,product_category_id,is_produce,audit_status,default_warehouse_id)
            select x,x,'PCS',unit_id,product_category_id,true,'AUDITED',default_warehouse_id
            from md_product,unnest(array['12','0012']) x where code='P'
            """);
        var invalid=previewBom(workbook(s -> {
            s.getRow(1).createCell(1).setCellValue("发料仓库编码");
            int n=2;
            for (var format : List.of("0000","0.00E+00","yyyy-mm-dd","boolean","error")) {
                importLine(s,n,"P","Q","1","");
                var row=s.getRow(n++);
                row.createCell(1);
                for(int col : List.of(4,2,1)) {
                    var cell=row.getCell(col);
                    if(format.equals("boolean")) cell.setCellValue(true);
                    else if(format.equals("error")) cell.setCellErrorValue(org.apache.poi.ss.usermodel.FormulaError.DIV0.getCode());
                    else {
                        cell.setCellValue(12);
                        cell.getCTCell().setV("12");
                        if(col==2) cell.getCTCell().unsetT();
                        var style=s.getWorkbook().createCellStyle();
                        style.setDataFormat(s.getWorkbook().createDataFormat().getFormat(format));
                        cell.setCellStyle(style);
                    }
                }
            }
            importLine(s,n,"P","Q","1","合法同行");
        }));
        assertThat(invalid.errorRows()).isEqualTo(5);
        for(var row:invalid.rows().subList(0,5)) {
            assertThat(row.errors()).extracting(e->e.field()).containsExactlyInAnyOrder("code","child","warehouse");
            assertThat(row.errors()).allSatisfy(e->assertThat(e.message()).contains("请设为文本格式"));
            assertThat(row.payload()).doesNotContainKeys("code","child","warehouse","resolved");
        }
        try(var book=new org.apache.poi.xssf.usermodel.XSSFWorkbook(new java.io.ByteArrayInputStream(imports.errorReceipt(invalid.id()).bytes()))) {
            var sheet=book.getSheetAt(0);
            for(int col:List.of(1,2,4)) {
                for(int row=2;row<=4;row++) assertThat(sheet.getRow(row).getCell(col).getStringCellValue()).isEqualTo("12");
                assertThat(sheet.getRow(5).getCell(col).getStringCellValue()).isEqualTo("1");
                assertThat(sheet.getRow(6).getCell(col).getStringCellValue()).isEqualTo("#DIV/0!");
            }
            assertThat(sheet.getRow(2).getCell(8).toString()).contains("B3","C3","E3","请设为文本格式");
        }
        rejects(409,()->imports.confirm(invalid.id(),1,10));
        for (int index : List.of(1,2,4)) {
            var single=previewBom(workbook(s -> {
                s.getRow(1).createCell(1).setCellValue("发料仓库编码");
                importLine(s,2,"P","Q","1","");
                var cell=s.getRow(2).createCell(index);
                cell.setCellValue(12);
                var style=s.getWorkbook().createCellStyle();
                style.setDataFormat(s.getWorkbook().createDataFormat().getFormat("0000"));
                cell.setCellStyle(style);
            }));
            assertThat(single.canConfirm()).isFalse();
            assertThat(single.rows().getFirst().errors()).singleElement().satisfies(e->assertThat(e.code()).isEqualTo("CODE_TYPE"));
            assertThat(single.rows().getFirst().payload()).doesNotContainKey("resolved");
        }
        var formula=workbook(s -> {
            importLine(s,2,"P","Q","1","");
            s.getRow(2).getCell(4).setCellFormula("6*2");
        });
        assertThatThrownBy(()->previewBom(formula)).hasMessageContaining("400").hasMessageContaining("E3").hasMessageContaining("请设为文本格式");
        assertThat(str("select count(*) from prod_bom")).isEqualTo("0");
        assertThat(str("select count(*) from prod_bom_line")).isEqualTo("0");
        assertThat(str("select count(*) from md_import_batch where status='COMMITTED'")).isEqualTo("0");
        var valid=previewBom(workbook(s -> {
            s.getRow(1).createCell(1).setCellValue("发料仓库编码");
            importLine(s,2," 0012 ","R","1","");
            importLine(s,3,"12","R","2","");
            importLine(s,4,"P","0012","3","");
            importLine(s,5,"Q"," 12 ","4","");
            s.getRow(2).createCell(1).setCellValue("0012");
            s.getRow(3).createCell(1).setCellValue(" 12 ");
            s.getRow(4).createCell(1).setBlank();
        }));
        assertThat(imports.confirm(valid.id(),1,10).status()).isEqualTo("COMMITTED");
        assertThat(db.queryForList("""
            select p.code||'/'||c.code||'/'||w.code from prod_bom b join prod_bom_line l on l.bom_id=b.id
            join md_product p on p.id=b.product_id join md_product c on c.id=l.material_id
            join md_warehouse w on w.id=l.issue_warehouse_id order by l.qty
            """,String.class)).containsExactly("0012/R/0012","12/R/12","P/0012/CK-001","Q/12/CK-001");
    }

    private String historicalSnapshots() {
        return str("""
            select jsonb_build_array(to_jsonb(t),to_jsonb(s),to_jsonb(w),to_jsonb(c))::text
            from production_task t join production_task_material_snapshot s on s.task_id=t.id
            join outsourcing_work_order_line w on w.bom_id=t.bom_id
            join outsourcing_work_order_component c on c.work_order_id=w.work_order_id
            join prod_bom_line l on l.bom_id=t.bom_id and l.id=s.source_bom_line_id and l.id=c.source_bom_line_id
            where t.bom_version_no=1 and w.bom_version_no=1
            """);
    }

    @Test void upgradePreservesHistoricalSnapshots() throws Exception {
        audit(save("P","Q",1));
        var plan=app.createPlan(planFor(app.currentBom("P")));
        var planNo=plan.get("billNo").toString();
        app.auditPlan(planNo);
        freezePlan();
        generate(planNo,false);
        outside.saveWorkOrder(new WorkOrderRequest(null,"S","P",ONE,null,null,null,null,null,"VENDOR_POOL"));
        var snapshots=historicalSnapshots();
        var oldHeader=str("select to_jsonb(b)::text from prod_bom b");
        var oldLine=str("select to_jsonb(l)::text from prod_bom_line l");
        // A retired higher version must not be reused just because V1 is still current.
        db.update("""
            insert into prod_bom(code,product_id,version_no,enabled,is_current,audit_status)
            select 'P-HISTORY',id,4,false,false,'AUDITED' from md_product where code='P'
            """);
        var bytes=workbook(s -> importLine(s,2,"P","R","2.1234","新版"));
        var job=imports.preview("bomUpgrade","upgrade.xlsx",bytes.length,new java.io.ByteArrayInputStream(bytes),1,10);
        assertThat(imports.confirm(job.id(),1,10).status()).isEqualTo("COMMITTED");
        assertThat(str("select to_jsonb(b)::text from prod_bom b where version_no=1 and is_current")).isEqualTo(oldHeader);
        assertThat(str("select to_jsonb(l)::text from prod_bom_line l join prod_bom b on l.bom_id=b.id where version_no=1")).isEqualTo(oldLine);
        var draft=str("""
            select b.id from prod_bom b join prod_bom_line l on b.id=l.bom_id join md_product p on p.id=l.material_id
            where b.version_no=5 and b.audit_status='DRAFT' and not b.is_current and l.line_no=1 and p.code='R'
            and l.unit_qty=2.1234 and l.material_qty=2.1234 and l.issue_warehouse_code='CK-001'
            and l.line_remark='新版' and l.child_bom_id is null
            """);
        assertThat(str("select count(*) from prod_bom_line")).isEqualTo("2");
        app.auditBom(draft,new BomAuditRequest(rev(app.bomDetail(draft)),true,"P-HISTORY","4"));
        assertThat(str("select id from prod_bom where is_current and enabled and audit_status='AUDITED'")).isEqualTo(draft);
        assertThat(str("select to_jsonb(l)::text from prod_bom_line l join prod_bom b on l.bom_id=b.id where version_no=1 and not is_current")).isEqualTo(oldLine);
        assertThat(historicalSnapshots()).isEqualTo(snapshots);
    }

    @Test void concurrentImportAndImplicitDag() throws Exception {
        db.update("""
            insert into md_product(code,name,unit,unit_id,product_category_id,is_produce,audit_status,default_warehouse_id)
            select 'S','S','PCS',unit_id,product_category_id,true,'AUDITED',default_warehouse_id from md_product where code='P'
            """);
        var job=previewBom(workbook(s -> {
            importLine(s,2,"P","Q","1","");
            importLine(s,3,"S","Q","2","");
            importLine(s,4,"Q","R","3","");
        }));
        parallel(i -> assertThat(imports.confirm(job.id(),1,10).status()).isEqualTo("COMMITTED"));
        assertThat(str("select count(*) from sys_operation_log where action_code='CONFIRM_MASTER_DATA_IMPORT'")).isEqualTo("1");
        assertThat(str("select count(*) from prod_bom")).isEqualTo("3");
        assertThat(str("select count(*) from prod_bom_line where child_bom_id is null")).isEqualTo("3");
        for(var code:List.of("Q","P","S")) {
            var id=str("select b.id from prod_bom b join md_product p on p.id=b.product_id where p.code='"+code+"'");
            audit(app.bomDetail(id));
            if(!code.equals("Q")) assertThat(queries.query(false,id,null,null,"current",ONE).nodes())
                .extracting(n -> n.get("linkType")).containsExactly("IMPLICIT","LEAF");
        }
        var swap=workbook(s -> {
            importLine(s,2,"Q","P","1","");
            importLine(s,3,"P","R","1","");
        });
        assertThat(previewBom(swap).bomSummary()).contains("升版 0");
        var upgrade=imports.preview("bomUpgrade","swap.xlsx",swap.length,new java.io.ByteArrayInputStream(swap),1,10);
        assertThat(upgrade.canConfirm()).isTrue();
        assertThat(imports.confirm(upgrade.id(),1,10).status()).isEqualTo("COMMITTED");
        assertThat(str("select count(*) from prod_bom where version_no=2 and audit_status='DRAFT' and not is_current")).isEqualTo("2");
    }

    @Test void historicNonProducerAndDepth() throws Exception {
        db.update("insert into prod_bom(code,product_id) select 'HIST',id from md_product where code='Q'");
        db.update("""
            insert into prod_bom_line(bom_id,line_no,material_id,qty)
            select b.id,n,p.id,1 from prod_bom b,md_product p,generate_series(1,500) n
            where b.code='HIST' and p.code='R'
            """);
        var bytes=workbook(s -> importLine(s,2,"P","Q","2",""));
        assertThat(previewBom(bytes).canConfirm()).isFalse();
        db.update("update md_product set is_produce=false where code='Q'");
        assertThat(previewBom(bytes).canConfirm()).isTrue();
        db.update("""
            insert into md_product(code,name,unit,unit_id,product_category_id,is_produce,audit_status,default_warehouse_id)
            select 'N'||n,'N'||n,'PCS',unit_id,product_category_id,true,'AUDITED',default_warehouse_id
            from md_product,generate_series(1,22) n where code='P'
            """);
        for(int n:List.of(20,21)) {
            var job=previewBom(workbook(s -> {
                for(int i=1;i<=n;i++) importLine(s,i+1,"N"+i,"N"+(i+1),"1","");
            }));
            assertThat(job.canConfirm()).isEqualTo(n==20);
            if(n==21) assertThat(job.batchError()).contains("N1 → N2","20层");
        }
    }

    @ParameterizedTest @ValueSource(strings={"name='new'","unit='new'","enabled=false","default_warehouse_id=null","warehouse","draft","active"})
    void staleImport(String change) throws Exception {
        var job=previewBom(workbook(s -> importLine(s,2,"P","Q","1","")));
        assertThat(job.canConfirm()).isTrue();
        switch(change) {
            case "warehouse" -> db.update("update md_warehouse set enabled=false where code='CK-001'");
            case "draft" -> save("P","R",1);
            case "active" -> audit(save("P","R",1));
            default -> db.update("update md_product set "+change+" where code='Q'");
        }
        rejects(409,()->imports.confirm(job.id(),1,10));
        var stale=imports.get(job.id(),1,10);
        assertThat(stale.status()).isEqualTo("STALE");
        assertThat(stale.errorRows()).isOne();
        assertThat(stale.bomSummary()).contains("错误 1","升版 0");
        assertThat(imports.list(1,10).jobs().getFirst().bomSummary()).isEqualTo(stale.bomSummary());
        assertThat(str("select count(*) from prod_bom_line where material_id=(select id from md_product where code='Q')")).isEqualTo("0");
    }

    @Test void issueWarehouseAndEmptyDiff() throws Exception {
        rejects(400,()->differences.compare(null,null,new BomRequest(null,null,null,"P",ONE,null,null,List.of())));
        audit(save("P","Q",1));
        db.update("insert into production_task(bill_no,bom_id,product_id,warehouse_id,qty,status) select 'T',b.id,b.product_id,w.id,1,'AUDITED' from prod_bom b,md_warehouse w where w.code='CK-001'");
        db.update("insert into production_task_material_snapshot(task_id,line_no,product_id,unit_qty,required_qty) select t.id,1,p.id,1,1 from production_task t,md_product p where p.code='Q'");
        rejects(400,()->issues.previewFromTask("T"));
        rejects(400,()->issues.issue("T",null));
        assertThat(str("select count(*) from production_material_issue")).isEqualTo("0");
        db.update("update production_task_material_snapshot set issue_warehouse_id=(select id from md_warehouse where code='CK-001')");
        issues.issue("T",null);
        var bill=str("select bill_no from production_material_issue");
        db.update("update md_warehouse set enabled=false where code='CK-001'");
        rejects(400,()->issues.previewFromTask("T"));
        rejects(400,()->issues.issue("T",null));
        assertThat(issues.detail(bill).toString()).contains("CK-001");
        rejects(400,()->issues.audit(bill));
        assertThat(str("select count(*) from inv_stock_txn")).isEqualTo("0");
    }

    @Test void missingCodeAndControlCharacters() throws Exception {
        var job=previewBom(workbook(s -> importLine(s,2,"","Q","1","文字\t换行\n")));
        assertThat(job.bomSummary()).contains("母件 0","新建 0","升版 0","错误 1");
        assertThat(job.canConfirm()).isFalse();
        assertThat(job.rowTotal()).isZero();
        var original=workbook(s -> importLine(s,2,"P","Q","1","CONTROL"));
        // XSSFWorkbook sanitizes illegal characters on write. Inject one in the actual XML.
        var output=new java.io.ByteArrayOutputStream();
        try(var input=new java.util.zip.ZipInputStream(new java.io.ByteArrayInputStream(original));
            var zip=new java.util.zip.ZipOutputStream(output)) {
            for(var entry=input.getNextEntry();entry!=null;entry=input.getNextEntry()) {
                zip.putNextEntry(new java.util.zip.ZipEntry(entry.getName()));
                var data=input.readAllBytes();
                if(entry.getName().equals("xl/sharedStrings.xml"))
                    data=new String(data,java.nio.charset.StandardCharsets.UTF_8).replace("CONTROL","非法"+(char)1)
                        .getBytes(java.nio.charset.StandardCharsets.UTF_8);
                zip.write(data);
            }
        }
        rejects(400,()->previewBom(output.toByteArray()));
    }
    private void caseMasters() {
        db.update("insert into md_warehouse(code,name,audit_status) values ('wh-i','Depot','AUDITED')");
        db.update("""
            insert into md_product(code,name,unit,unit_id,product_category_id,is_produce,audit_status,
                default_warehouse_id,default_warehouse_code)
            select x,x||'Mixed',p.unit,p.unit_id,p.product_category_id,true,'AUDITED',w.id,w.code
            from md_product p cross join md_warehouse w cross join unnest(array['a01','Ab01','i02','straße']) x
            where p.code='P' and w.code='wh-i'
            """);
    }

    private byte[] mixedCodes() throws Exception {
        return workbook(s -> {
            var header=s.getRow(1);
            header.createCell(1).setCellValue("发料仓库编码");
            header.createCell(5).setCellValue("母件名称");
            header.createCell(6).setCellValue("子件名称");
            header.createCell(7).setCellValue("BOM 分类");
            var parents=List.of(" a01 ","A01","a01","aB01","AB01");
            var children=List.of("i02","I02","i02","sTraße","STRASSE");
            var warehouses=List.of(" wh-i ","Wh-I","CK-001","WH-I","");
            for(int j=0;j<parents.size();j++) {
                importLine(s,j+2,parents.get(j),children.get(j),"1.2345","MixEd"+j);
                var row=s.getRow(j+2);
                row.createCell(1).setCellValue(warehouses.get(j));
                row.createCell(5).setCellValue(j<3?"a01Mixed":"Ab01Mixed");
                row.createCell(6).setCellValue(j<3?"i02Mixed":"straßeMixed");
                row.createCell(7).setCellValue("PartType");
            }
        });
    }

    @Test void rootLocaleCodesAndLegacyMasters() throws Exception {
        caseMasters();
        var bytes=mixedCodes();
        var original=Locale.getDefault();
        com.jdy.erp.masterdata.application.MasterDataImportService.JobView job;
        try {
            Locale.setDefault(Locale.forLanguageTag("tr-TR"));
            job=previewBom(bytes);
        } finally {
            Locale.setDefault(original);
        }
        assertThat(job.canConfirm()).as(job.rows().toString()).isTrue();
        assertThat(job.rowTotal()).isEqualTo(2);
        assertThat(job.bomSummary()).contains("母件 2","新建 2","告警 3");
        assertThat(job.rows()).extracting(r -> r.businessCode()).containsExactly("A01","A01","A01","AB01","AB01");
        assertThat(job.rows().getFirst().payload()).containsEntry("warehouse","WH-I").containsEntry("child","I02")
            .containsEntry("name","a01Mixed").containsEntry("childName","i02Mixed").containsEntry("remark","MixEd0");
        assertThat(job.rows().getLast().payload()).containsEntry("resolved","WH-I").containsEntry("child","STRASSE");
        for(int n=0;n<2;n++) assertThat(imports.confirm(job.id(),1,10).status()).isEqualTo("COMMITTED");
        assertThat(str("select count(*) from prod_bom where bom_category='PartType'")).isEqualTo("2");
        assertThat(db.queryForList("""
            select p.code||'/'||c.code||'/'||w.code||'/'||l.line_remark
            from prod_bom b join md_product p on p.id=b.product_id
            join prod_bom_line l on l.bom_id=b.id join md_product c on c.id=l.material_id
            join md_warehouse w on w.id=l.issue_warehouse_id and w.code=l.issue_warehouse_code
            where l.unit_qty=1.2345 order by l.line_remark
            """,String.class)).containsExactly("a01/i02/wh-i/MixEd0","a01/i02/wh-i/MixEd1","a01/i02/CK-001/MixEd2",
                "Ab01/straße/wh-i/MixEd3","Ab01/straße/wh-i/MixEd4");
        var next=workbook(s -> importLine(s,2," A01 ","r","1","vTwo"));
        var rejected=imports.preview("bomUpgrade","upgrade.xlsx",next.length,new java.io.ByteArrayInputStream(next),1,10);
        assertThat(rejected.rows().getFirst().errors().toString()).contains("草稿");
        var id=str("select b.id from prod_bom b join md_product p on p.id=b.product_id where p.code='a01'");
        audit(app.bomDetail(id));
        assertThat(previewBom(next).canConfirm()).isFalse();
        var upgrade=imports.preview("bomUpgrade","upgrade.xlsx",next.length,new java.io.ByteArrayInputStream(next),1,10);
        assertThat(upgrade.bomSummary()).contains("升版 1");
        assertThat(imports.confirm(upgrade.id(),1,10).status()).isEqualTo("COMMITTED");
        assertThat(str("""
            select p.code from prod_bom b join md_product p on p.id=b.product_id
            where b.version_no=2 and b.audit_status='DRAFT' and not b.is_current
            """)).isEqualTo("a01");
    }

    @Test void normalizedDuplicateAndGraph() throws Exception {
        caseMasters();
        var duplicate=previewBom(workbook(s -> {
            s.getRow(1).createCell(1).setCellValue("发料仓库编码");
            importLine(s,2,"A01","I02","1","same");
            importLine(s,3," a01 ","i02","1","same");
            s.getRow(3).createCell(1).setCellValue(" Wh-i ");
        }));
        assertThat(duplicate.rowTotal()).isOne();
        assertThat(duplicate.rows().getLast().errors().toString()).contains("重复");
        try(var receipt=new org.apache.poi.xssf.usermodel.XSSFWorkbook(new java.io.ByteArrayInputStream(imports.errorReceipt(duplicate.id()).bytes()))) {
            var row=receipt.getSheetAt(0).getRow(3);
            assertThat(row.getCell(4).getStringCellValue()).isEqualTo(" a01 ");
            assertThat(row.getCell(2).getStringCellValue()).isEqualTo("i02");
            assertThat(row.getCell(1).getStringCellValue()).isEqualTo(" Wh-i ");
        }
        var head=previewBom(workbook(s -> {
            s.getRow(1).createCell(1).setCellValue("BOM 分类");
            s.getRow(1).createCell(5).setCellValue("母件名称");
            importLine(s,2,"A01","Q","1","");
            importLine(s,3,"a01","R","1","");
            s.getRow(2).createCell(1).setCellValue("Ab");
            s.getRow(3).createCell(1).setCellValue("AB");
            s.getRow(2).createCell(5).setCellValue("a01Mixed");
            s.getRow(3).createCell(5).setCellValue("A01MIXED");
        }));
        assertThat(head.rows().getLast().errors().toString()).contains("分类不一致","名称与物料主档不一致");
        var self=previewBom(workbook(s -> importLine(s,2,"a01","A01","1","")));
        assertThat(self.rows().getFirst().errors().toString()).contains("A01 → A01");
        audit(save("a01","Ab01",1));
        var loop=previewBom(workbook(s -> importLine(s,2,"aB01","A01","1","")));
        assertThat(loop.rows().getFirst().errors().toString()).contains("AB01 → A01 → AB01");
    }

    @ParameterizedTest @ValueSource(strings={"bom","bomUpgrade"})
    void onlyResolvableParentsHaveVersions(String type) throws Exception {
        caseMasters();
        audit(save("P","R",1));
        save("Q","R",1);
        var bytes=workbook(s -> {
            importLine(s,2,"a01","i02","1","");
            importLine(s,3,"missing","R","1","");
            importLine(s,4,"P","R","1","");
            importLine(s,5,"Q","R","1","");
        });
        var job=imports.preview(type,"mixed.xlsx",bytes.length,new java.io.ByteArrayInputStream(bytes),1,10);
        assertThat(job.status()).isEqualTo("INVALID");
        var upgrade=type.equals("bomUpgrade");
        assertThat(job.bomSummary()).contains("母件 4 · 新建 1 · 升版 "+(upgrade?1:0));
        assertThat(job.rows()).extracting(row -> row.payload().get("next"))
            .containsExactly("1",null,upgrade?"2":null,null);
        assertThat(str("select count(*) from prod_bom")).isEqualTo("2");
    }

    @ParameterizedTest @ValueSource(strings={"code","child","warehouse","default"})
    void ambiguousMasterStopsConfirmation(String field) throws Exception {
        caseMasters();
        var bytes=workbook(s -> {
            s.getRow(1).createCell(1).setCellValue("发料仓库编码");
            importLine(s,2,"A01","i02","1","");
            if (!field.equals("default")) s.getRow(2).createCell(1).setCellValue("wh-I");
        });
        var before=previewBom(bytes);
        assertThat(before.canConfirm()).isTrue();
        if(field.equals("warehouse") || field.equals("default"))
            db.update("insert into md_warehouse(code,name,audit_status) values ('WH-I','Other','AUDITED')");
        else db.update("""
            insert into md_product(code,name,unit,unit_id,product_category_id,is_produce,audit_status,enabled)
            select ?,'Other',unit,unit_id,product_category_id,true,'AUDITED',false from md_product where code='P'
            """,field.equals("code")?"A01":"I02");
        rejects(409,()->imports.confirm(before.id(),1,10));
        var stale=imports.get(before.id(),1,10);
        assertThat(stale.status()).isEqualTo("STALE");
        var invalid=previewBom(bytes);
        assertThat(invalid.status()).isEqualTo("INVALID");
        for(var job:List.of(stale,invalid)) {
            if (field.equals("code")) {
                assertThat(job.bomSummary()).contains("母件 1 · 新建 0 · 升版 0");
                assertThat(job.rows().getFirst().payload()).doesNotContainKey("next");
            } else {
                assertThat(job.bomSummary()).contains("母件 1 · 新建 1 · 升版 0");
                assertThat(job.rows().getFirst().payload()).containsEntry("next","1");
            }
            assertThat(job.canConfirm()).isFalse();
            assertThat(job.rows().getFirst().errors()).anyMatch(e -> e.field().equals(field.equals("default")?"warehouse":field)
                && e.message().contains("编码大小写归一后歧义"));
        }
        assertThat(str("select count(*) from prod_bom")).isEqualTo("0");
        assertThat(str("select count(*) from prod_bom_line")).isEqualTo("0");
    }
}
