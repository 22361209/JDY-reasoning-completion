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
import org.springframework.web.server.ResponseStatusException;
import java.util.concurrent.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.when;
import com.jdy.erp.system.application.list.ListQueryContractRegistry;
import com.jdy.erp.system.application.list.ListQuerySupport;
import com.jdy.erp.system.application.list.SourceSelectorListQueryAdapter;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static java.math.BigDecimal.*;
import com.jdy.erp.system.security.*;
import com.jdy.erp.system.tenant.*;
import java.util.*;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.web.context.request.*;

@org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc
@SpringBootTest(properties = "spring.datasource.url=${JDY_DB_URL}")
abstract class BomTestFixture {
    @Autowired org.springframework.test.web.servlet.MockMvc http;
    @Autowired com.jdy.erp.system.tenant.TenantJdbc db;
    @Autowired com.jdy.erp.system.tenant.AccountLifecycle nativeLifecycle;
    @Autowired @Qualifier("platformJdbcTemplate")
    com.jdy.erp.system.tenant.PlatformJdbc registry;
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

    @Autowired com.jdy.erp.inventory.application.OtherStockOutAppService other;

    BomRequest newDraft(String code, String child) {
        return new BomRequest(null,null,code,"P",ONE,null,null,List.of(line(child,ONE,null)));
    }

    @Autowired NumberingService numbers;

    void configure(String type, String prefix, int width, long last) {
        var current = numbers.listRules().stream().filter(row -> type.equals(row.get("documentType"))).findFirst().orElseThrow();
        numbers.saveRule(type, prefix, width, LongNode.valueOf(last), true,
            LongNode.valueOf(Long.parseLong(current.get("version").toString())));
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

    void scopeConflict(org.assertj.core.api.ThrowableAssert.ThrowingCallable call) {
        assertThatThrownBy(call).isInstanceOfSatisfying(ResponseStatusException.class, e -> {
            assertThat(e.getStatusCode().value()).isEqualTo(409);
            assertThat(e.getReason()).contains("未独占业务空间").doesNotContain("至少","87","SECRET");
        });
    }

    @Autowired PurchaseReturnAppService returns;
    @Autowired SalesOrderAppService sales;
    @Autowired com.jdy.erp.sales.application.DeliveryNoticeAppService deliveries;
    @Autowired com.jdy.erp.reports.api.DocumentOutputController output;

    void enableHttp(Map<String,Object> tenant) {
        when(session.currentAccountSet()).thenReturn(tenant);
        when(session.isAuthenticated()).thenReturn(true);
    }

    void purchasePost(String path, String json, int expected) {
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

    void genericVoid(String type, String number, int expected) {
        purchasePost("/api/document-lifecycle/"+type+"/"+number+"/void",
            "{\"reason\":\"测试作废\",\"password\":\"fixture\"}",expected);
    }

    String purchaseOrder(int qty) {
        var draft = orders.saveDraft(new PurchaseOrderDraftRequest(null,"S","2026-12-21",null,null,
            List.of(new PurchaseOrderLineRequest(null,"P","CK-001",valueOf(qty),ONE,ZERO,null,null,null,null,null))));
        return draft.get("billNo").toString();
    }

    String receiptDraft(String order) {
        var plain = new PurchaseInLineRequest(null,"P","CK-001",null,null,ONE,ONE,ZERO,null);
        return receipts.saveDraft(new PurchaseInDraftRequest(null,order,"S","2026-12-21",null,null,List.of(plain)))
            .get("billNo").toString();
    }

    @Autowired com.jdy.erp.shared.application.BillLifecycleService lifecycleService;
    @Autowired com.fasterxml.jackson.databind.ObjectMapper mapper;
    @Autowired com.jdy.erp.purchase.application.PurchasePlanAppService purchasePlans;

    PurchaseOrderDraftRequest planOrder(String bill, String id, String lineId, String no, Integer lineNo) {
        var line = new PurchaseOrderLineRequest(null,"P","CK-001",ONE,ONE,ZERO,null,null,null,null,null,
            id,lineId,no,lineNo);
        return new PurchaseOrderDraftRequest(bill,"S","2026-12-21",null,null,List.of(line));
    }

    void orderLock(String no, String action, int expected) throws Exception {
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
            TenantContext.setTenant(firstTenant);
            RequestContextHolder.setRequestAttributes(previous);
        }
    }

    void validOrderLocks(String no) throws Exception {
        orderLock(no,"acquire",200);
        orderLock(no,"override",200);
        locks.assertWritable("purchaseOrder",no);
        orderLock(no,"release",200);
    }

    @Autowired com.jdy.erp.purchase.application.LegacyPurchaseCleanupService legacy;
    @Autowired com.jdy.erp.shared.application.PurchaseWriteCoordinator purchaseWrites;

    com.jdy.erp.purchase.application.LegacyPurchaseCleanupService.Cleanup cleanupRequest(String kind) {
        var row=legacy.preview(1).stream().filter(r->kind.equals(r.get("kind"))).findFirst().orElseThrow();
        return new com.jdy.erp.purchase.application.LegacyPurchaseCleanupService.Cleanup(kind,
            (UUID)row.get("id"),(Long)row.get("version"),row.get("digest").toString(),"历史核查",UUID.randomUUID().toString(),UUID.randomUUID());
    }

    String newAuditedRequest() {
        var payload=Map.of("currencyCode","CNY","exchangeRate","1","lines",List.of(
            Map.of("productCode","P","supplierCode","S","warehouseCode","CK-001","qty",1,"unitPrice",1,"taxRate",0)));
        String no=requisitions.saveDraft(mapper.convertValue(payload,
            com.jdy.erp.purchase.application.PurchaseRequisitionAppService.PurchaseRequisitionDraftRequest.class))
            .get("billNo").toString();
        requisitions.audit(no);
        return no;
    }

    PurchaseOrderDraftRequest sourcedDraft(String order,String request) {
        var source=db.queryForMap("""
            SELECT l.id FROM purchase_requisition_line l JOIN purchase_requisition r
            ON r.id=l.requisition_id WHERE r.bill_no=?
            """,request);
        var line=Map.of("productCode","P","warehouseCode","CK-001","qty",1,"unitPrice",1,"taxRate",0,
            "sourceOrderNo",request,"sourceLineNo",1,"sourceRequisitionLineId",source.get("id"));
        return mapper.convertValue(Map.of("billNo",order,"supplierCode","S","billDate","2026-12-23",
            "currencyCode","CNY","exchangeRate",1,"lines",List.of(line)),PurchaseOrderDraftRequest.class);
    }

    @Autowired com.jdy.erp.purchase.application.RequisitionOrders conversion;

    String purchaseSnapshot() {
        return str("""
            select jsonb_agg(doc order by doc)::text from (
                select to_jsonb(i) doc from purchase_in i where bill_no='SECRET-IN'
                union all select to_jsonb(l) from purchase_in_line l join purchase_in i on i.id=l.bill_id where bill_no='SECRET-IN'
                union all select to_jsonb(r) from purchase_return r where bill_no='SECRET-RET'
                union all select to_jsonb(l) from purchase_return_line l join purchase_return r on r.id=l.bill_id where bill_no='SECRET-RET'
            ) snapshot
            """);
    }

    void assertSourceOrderProtected() {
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

    void protectedBom(Map<String,Object> b) {
        rejects(409, () -> app.reverseBom(id(b),rev(b)));
        rejects(409, () -> app.deleteBom(id(b),rev(b)));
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

    Map<String,Object> parent(Map<String,Object> child) {
        var line = new BomLineRequest("Q",ONE,ONE,ONE,null,null,null,ZERO,ZERO,"Q",null,
            id(child),(Integer)child.get("versionNo"));
        return app.saveBom(new BomRequest(null,null,null,"P",ONE,null,null,List.of(line)));
    }

    @Autowired com.jdy.erp.production.application.ProductionPreviewService previews;
    @Autowired com.jdy.erp.production.application.ProductionConfirmationService confirmations;
    @Autowired com.jdy.erp.production.application.ProductionWriteCoordinator coordinator;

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
        db.update("UPDATE production_plan_line l SET plan_delivery_date=current_date+2,bom_revision="+com.jdy.erp.production.application.BomIntegrity.REVISION+
            " FROM prod_bom b WHERE l.bom_id=b.id");
        db.update("UPDATE inv_stock_balance SET qty_available=0,qty_on_hand=0");
    }

    PlanRequest planFor(Map<String,Object> lookup) {
        var line = new PlanLineRequest(str("select id from md_product where code='P'"),"P","P","CK-001",
            ONE,null,null,false,false,null,(Integer)lookup.get("versionNo"),
            (String)lookup.get("bomId"),(String)lookup.get("revision"));
        return new PlanRequest(null,null,null,null,null,null,null,null,List.of(line));
    }

    com.jdy.erp.masterdata.application.MasterDataImportService.JobView previewBom(byte[] bytes) {
        return imports.preview("bom","test.xlsx",bytes.length,new java.io.ByteArrayInputStream(bytes),1,100);
    }

    String historicalSnapshots() {
        return str("""
            select jsonb_build_array(to_jsonb(t),to_jsonb(s),to_jsonb(w),to_jsonb(c))::text
            from production_task t join production_task_material_snapshot s on s.task_id=t.id
            join outsourcing_work_order_line w on w.bom_id=t.bom_id
            join outsourcing_work_order_component c on c.work_order_id=w.work_order_id
            join prod_bom_line l on l.bom_id=t.bom_id and l.id=s.source_bom_line_id and l.id=c.source_bom_line_id
            where t.bom_version_no=1 and w.bom_version_no=1
            """);
    }

    void caseMasters() {
        db.update("insert into md_warehouse(code,name,audit_status) values ('wh-i','Depot','AUDITED')");
        db.update("""
            insert into md_product(code,name,unit,unit_id,product_category_id,is_produce,audit_status,
                default_warehouse_id,default_warehouse_code)
            select x,x||'Mixed',p.unit,p.unit_id,p.product_category_id,true,'AUDITED',w.id,w.code
            from md_product p cross join md_warehouse w cross join unnest(array['a01','Ab01','i02','straße']) x
            where p.code='P' and w.code='wh-i'
            """);
    }

    byte[] mixedCodes() throws Exception {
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
}
