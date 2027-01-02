package com.bld.erp;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.when;
import com.bld.erp.system.api.ListStubController;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.test.web.servlet.MockMvc;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import com.bld.erp.reports.api.DocumentOutputController;
import com.bld.erp.purchase.application.*;
import com.bld.erp.sales.application.*;
import com.bld.erp.inventory.application.StockTransferAppService;
import com.bld.erp.shared.application.DocumentFxCalculator.Currency;
import com.bld.erp.reports.api.DocumentOutputController.DisplayMode;
import com.bld.erp.masterdata.application.MasterDataPatchService;
import static java.math.BigDecimal.*;
import java.nio.charset.StandardCharsets;
import com.bld.erp.system.security.*;
import com.bld.erp.system.tenant.*;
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

@SpringBootTest(properties = "spring.datasource.url=${BLD_DB_URL}")
class SpecConsistencyTest {
    @Autowired com.bld.erp.system.tenant.TenantJdbc db;
    @Autowired com.bld.erp.system.tenant.AccountLifecycle nativeLifecycle;
    @Autowired @Qualifier("platformJdbcTemplate")
    com.bld.erp.system.tenant.PlatformJdbc registry;
    @Autowired @Qualifier("platformTransactionManager")
    PlatformTransactionManager platform;
    @Autowired TenantDataScopeService scopes;
    @MockitoBean CurrentSessionService session;

    Map<String, Object> firstTenant;

    final String user = "spec_" + UUID.randomUUID();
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
        var name = "spec_" + UUID.randomUUID().toString().replace("-", "").substring(0, 16);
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
            where u.code='PCS' and c.code='002'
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


    @Autowired ListStubController lists;

    private String csvExport(String key, String keyword) {
        var response = new org.springframework.mock.web.MockHttpServletResponse();
        try {
            lists.exportCsv(key, keyword, "", 100, "header", "", "asc", "", "", "", "", "",
                "", "current", "", "", "PLAN", response);
            return response.getContentAsString();
        } catch (java.io.IOException e) {
            throw new java.io.UncheckedIOException(e);
        }
    }
    @Autowired PurchaseOrderAppService purchases;
    @Autowired PurchaseInAppService receipts;
    @Autowired MasterDataPatchService masters;
    @Autowired DocumentOutputController output;
    final ObjectMapper json = new ObjectMapper();
    MockMvc mvc;

    String call(String key, boolean csv, String... params) throws Exception {
        if (mvc == null) mvc = MockMvcBuilders.standaloneSetup(lists).build();
        var request = get("/api/lists/" + key + (csv ? "/export.csv" : ""));
        request.sessionAttr(CurrentSessionService.SESSION_USERNAME, user);
        for (int i = 0; i < params.length; i += 2) request.param(params[i], params[i+1]);
        var result = mvc.perform(request).andReturn();
        assertThat(result.getResponse().getStatus()).as("%s %s %s", key, Arrays.toString(params),
            result.getResolvedException()).isEqualTo(200);
        return result.getResponse().getContentAsString(java.nio.charset.StandardCharsets.UTF_8);
    }

    JsonNode page(String key, String... params) throws Exception {
        return json.readTree(call(key, false, params));
    }

    String filter(String key, String value) throws Exception {
        return json.writeValueAsString(Map.of(key, Map.of("operator","等于","value",value)));
    }

    @Test
    void orderComponentsCountOnce() throws Exception {
        db.update("insert into outsourcing_work_order(bill_no,supplier_id,status) select 'WO',id,'AUDITED' from md_supplier where code='S'");
        db.update("""
            insert into outsourcing_work_order_line(work_order_id,line_no,product_id,product_code_snapshot,product_spec_snapshot,qty)
            select h.id,n,p.id,p.code,'Parent',1 from outsourcing_work_order h, md_product p, generate_series(1,2) n where p.code='P'
            """);
        db.update("""
            insert into outsourcing_work_order_component(work_order_id,line_no,product_id,product_spec_snapshot,required_qty,issued_qty)
            select h.id,n,p.id,'Child',n+2,1 from outsourcing_work_order h, md_product p, generate_series(1,2) n where p.code='Q'
            """);
        String key = "outsourcing-work-order-issue-source-selector";
        var rows = page(key).path("rows");
        assertThat(rows.size()).isOne();
        var row = rows.get(0);
        assertThat(row.path("spec").asText()).isEqualTo("Parent");
        // The selector exposes only the remaining quantity to the caller.
        assertThat(row.has("sourceQty") || row.has("issuedQty")).isFalse();
        assertThat(row.path("remainingQty").asDouble()).isEqualTo(5);
        db.update("update outsourcing_work_order_line set product_id=(select id from md_product where code='R') where line_no=2");
        rows = page(key).path("rows");
        assertThat(rows.size()).isOne();
        assertThat(rows.get(0).path("spec").asText()).isEmpty();
        assertThat(rows.get(0).path("remainingQty").asDouble()).isEqualTo(5);
    }

    @Test
    void snapshotFallbackFiltersAndExports() throws Exception {
        db.update("update md_product set spec='Current'");
        db.update("insert into prod_bom(code,product_id) select 'B',id from md_product where code='P'");
        db.update("""
            insert into production_task(bill_no,bom_id,product_id,warehouse_id,qty)
            select 'T',b.id,b.product_id,w.id,1 from prod_bom b,md_warehouse w where w.code='CK-001'
            """);
        verifyList("production_task","production-task-form-list","task-track-report");
        db.update("insert into production_material_issue(bill_no,task_id) select 'ISS',id from production_task where bill_no='T'");
        db.update("insert into production_material_issue(bill_no,task_id,red_source_bill_id) select 'RED',task_id,id from production_material_issue where bill_no='ISS'");
        db.update("insert into production_material_return(bill_no,bill_date,source_issue_id) select 'RET',current_date,id from production_material_issue where bill_no='ISS'");
        db.update("insert into production_completion(bill_no,task_id,qty) select 'FIN',id,1 from production_task where bill_no='T'");
        assertThat(output.printData("material-issue","RED",DisplayMode.OWN).header()).containsEntry("redSourceBillNo","ISS");
        assertThat(output.printData("material-return","RET",DisplayMode.OWN).header()).containsEntry("billNo","RET");
        assertThat(output.printData("product-in","FIN",DisplayMode.OWN).header()).containsEntry("billNo","FIN");
        db.update("update production_material_issue set status='RED_REVERSED' where bill_no='ISS'");
        assertThatThrownBy(() -> output.printData("material-issue","ISS",DisplayMode.OWN)).hasMessageContaining("409");
        for (String table : List.of("other_stock_in","other_stock_out","stock_transfer","stock_count_loss")) {
            db.update("insert into " + table + "(bill_no,bill_date) values ('ST',current_date)");
            boolean transfer = table.equals("stock_transfer");
            if (transfer) assertThat(output.printData("stock-transfer","ST",DisplayMode.OWN).summary())
                .containsEntry("totalAmount","0");
            String columns = transfer ? "source_warehouse_id,target_warehouse_id" : "warehouse_id";
            String values = transfer ? "w.id,(select id from md_warehouse where code='CK-002')" : "w.id";
            db.update("insert into " + table + "_line(bill_id,line_no,product_id,qty," + columns + ") select h.id,1,p.id,1,"
                + values + " from " + table + " h,md_product p,md_warehouse w where p.code='P' and w.code='CK-001'");
            var warehouse = str("select name from md_warehouse where code='CK-001'");
            var destination = str("select name from md_warehouse where code='CK-002'");
            var type = table.replace('_','-');
            db.update("update md_warehouse set enabled=false where code in ('CK-001','CK-002')");
            for (var status : List.of("DRAFT","AUDITED","REVERSED")) {
                db.update("update " + table + " set status=?",status);
                var printed = output.printData(type,"ST",DisplayMode.OWN);
                assertThat(printed.lines().getFirst()).as(type + " " + status)
                    .containsEntry("warehouse",transfer ? warehouse + " -> " + destination : warehouse);
                if (transfer) assertThat(printed.header()).containsEntry("fromWarehouse",warehouse).containsEntry("toWarehouse",destination);
            }
            if (transfer) {
                db.update("update md_warehouse set name=' ' where code='CK-002'");
                assertThat(output.printData(type,"ST",DisplayMode.OWN).header()).containsEntry("toWarehouse","CK-002");
                db.update("update md_warehouse set name=? where code='CK-002'",destination);
            }
            db.update("update md_warehouse set enabled=true where code in ('CK-001','CK-002')");
            db.update("update " + table + " set status='DRAFT'");
            if (table.equals("stock_count_loss")) continue;
            String key = table.replace("other_stock","other").replace('_','-') + "-form-list";
            verifyList(table + "_line", key);
            db.update("update "+table+"_line set product_name_snapshot=null,product_code_snapshot=' ',product_unit_snapshot=' '");
            db.update("update md_product set name='现名' where code='P'");
            var row=output.printData(table.replace('_','-'),"ST",DisplayMode.OWN).lines().getFirst();
            assertThat(row).containsEntry("spec","历史未留存").containsEntry("productName","历史未留存")
                .containsEntry("productCode","历史未留存").containsEntry("unit","历史未留存")
                .containsEntry("warehouse",transfer ? warehouse + " -> " + destination : warehouse).doesNotContainValue("现名");
            assertThat(new java.util.ArrayList<>(row.keySet()).indexOf("unit")).isLessThan(new java.util.ArrayList<>(row.keySet()).indexOf("qty"));
            db.update("insert into " + table + "_line(bill_id,line_no,product_id,qty," + columns + ") select h.id,2,p.id,1,"
                + values + " from " + table + " h,md_product p,md_warehouse w where p.code='Q' and w.code='CK-001'");
            assertThat(page(key).at("/rows/0/spec").asText()).isEmpty();
        }
        db.update("insert into outsourcing_work_order(bill_no,supplier_id) select 'WO',id from md_supplier where code='S'");
        for (String kind : List.of("work_order","material_issue","receipt","return","scrap")) {
            String table = "outsourcing_" + kind;
            if (!kind.equals("work_order")) {
                String source = List.of("return","scrap").contains(kind) ? "receipt" : "work_order";
                db.update("insert into " + table + "(bill_no,supplier_id,source_" + source
                    + "_id) select 'TEST',supplier_id,id from outsourcing_" + source);
            }
            String owner = kind.replace("material_", "") + "_id";
            db.update("insert into " + table + "_line(" + owner + ",line_no,product_id,qty) select h.id,1,p.id,1 from "
                + table + " h,md_product p where p.code='P'");
            verifyList(table + "_line", table.replace("material_", "").replace('_','-') + "-list");
        }
    }

    void verifyList(String table, String... keys) throws Exception {
        for (String value : new String[]{"Frozen","",null}) {
            db.update("update " + table + " set product_spec_snapshot=?", value);
            String expected = table.equals("production_task") && (value == null || value.isBlank())
                ? "历史未留存" : value == null ? "Current" : value;
            for (String key : keys) {
                String match = expected.isEmpty() ? "{\"spec\":{\"operator\":\"为空\",\"value\":\"\"}}" : filter("spec",expected);
                var rows = page(key,"columnFilters",match).path("rows");
                assertThat(rows.size()).as(key + " " + expected).isOne();
                assertThat(rows.get(0).required("spec").asText()).isEqualTo(expected);
                String csv = call(key,true,"columnFilters",match);
                assertThat(csv).contains("规格型号");
                if (!expected.isEmpty()) {
                    assertThat(csv).contains(expected);
                    assertThat(page(key,"keyword",expected).path("total").asInt()).isOne();
                } else assertThat(csv).doesNotContain("Current");
                String header = csv.substring(0, csv.indexOf('\n') + 1);
                assertThat(header).contains("规格型号");
                assertThat(call(key,true,"columnFilters",filter("spec","absent"))).isEqualTo(header);
            }
        }
    }

    @Test
    void scrapSummaryKeepsQuantityAcrossDifferentSpecs() {
        String result = new com.bld.erp.production.application.MaterialScrapReportQuerySpec()
            .materialScrapSummaryReportQuerySpec().resultSql();
        var row = db.queryForMap("""
            WITH report_fact AS (
                SELECT 'W' AS "workshopId", 'W' AS "workshopCode", 'W' AS "workshopName",
                       'P' AS "productId", 'P' AS "productCode", 'P' AS "productName",
                       'SCRAP' AS "businessType", 'PCS' AS "unit", spec AS "productSpec", qty AS "scrapQty"
                FROM (VALUES ('A', 2), ('B', 3), ('', 4)) f(spec,qty)
            )
            """ + result);
        assertThat(row.get("productSpec")).isEqualTo("多规格");
        assertThat(row.get("scrapQty")).isEqualTo(9L);
    }

    @Test
    void purchaseToReceiptAndPrint() throws java.io.IOException {
        db.update("update md_product set spec='蓝色-65' where code='P'");
        String date = java.time.LocalDate.now().toString();
        var line = new PurchaseOrderAppService.PurchaseOrderLineRequest(null, "P", "CK-001", TEN, ONE, ZERO,
            null, null, null, null, null, null, null, null, null);
        var order = purchases.saveDraft(new PurchaseOrderAppService.PurchaseOrderDraftRequest(null, "S", date,
            null, "伪造", "CNY", null, List.of(line))).get("billNo").toString();
        assertThat(str("select owner_name from purchase_order")).isEqualTo("测试");
        purchases.audit(order);
        var in = new PurchaseInAppService.PurchaseInLineRequest(null, "P", "CK-001", order, 1, TEN, ONE, ZERO, null);
        var bill = receipts.saveDraft(new PurchaseInAppService.PurchaseInDraftRequest(null, order, "S", date,
            null, null, "CNY", null, List.of(in))).get("billNo").toString();
        receipts.audit(bill);
        assertThatThrownBy(() -> masters.patch("product","P",0,Map.of("spec",json.getNodeFactory().textNode("changed")),
            null,new MasterDataPatchService.PatchIdentity(str("select id::text from md_product where code='P'"),null)))
            .hasMessageContaining("已审核物料");
        assertThat(str("select product_spec_snapshot from purchase_order_line")).isEqualTo("蓝色-65");
        var detail = json.valueToTree(receipts.detail(bill)).at("/lines/0");
        assertThat(detail.path("spec").asText()).isEqualTo("蓝色-65");
        assertThat(detail.path("amount").decimalValue()).isEqualByComparingTo(TEN);
        assertThat(detail.path("qty").decimalValue()).isEqualByComparingTo(TEN);
        assertThat(output.exportCsv("purchase-in",bill).getBody()).contains("蓝色-65");
        assertThat(output.printHtml("purchase-in",bill).getBody()).contains("蓝色-65");
        var bytes = output.printPdf("purchase-in",bill).getBody();
        try (var doc = org.apache.pdfbox.Loader.loadPDF(bytes)) {
            var font = doc.getPage(0).getResources().getFont(org.apache.pdfbox.cos.COSName.getPDFName("F1"));
            assertThat(font.isEmbedded()).isTrue();
            assertThat(font.getFontDescriptor().getFontFile2().getLength()).isBetween(1,512 * 1024);
            assertThat(new org.apache.pdfbox.text.PDFTextStripper().getText(doc)).contains("采购入库单","蓝色-65");
        }
        var pdf = new String(bytes,StandardCharsets.ISO_8859_1);
        assertThat(pdf).contains(" Tm <" + HexFormat.of().withUpperCase()
            .formatHex("价税合计（人民币大写）：".getBytes(StandardCharsets.UTF_16BE)));
        assertThat(pdf).startsWith("%PDF").contains(HexFormat.of().withUpperCase().formatHex("蓝色-65".getBytes(StandardCharsets.UTF_16BE)));
        var warehouse = str("select name from md_warehouse where code='CK-001'");
        db.update("update md_supplier set name='供应商现名',enabled=false where code='S'");
        db.update("update md_warehouse set name='仓库现名',enabled=false where code='CK-001'");
        for (var mode : DisplayMode.values()) {
            assertThat(output.printData("purchase-order",order,mode).header())
                .containsEntry("counterparty","S").containsEntry("warehouse",warehouse);
            assertThat(output.printData("purchase-in",bill,mode).lines().getFirst()).containsEntry("warehouse",warehouse);
        }
        for (String origin : List.of("LEGACY_UNKNOWN","CAPTURED","INHERITED")) {
            db.update("update purchase_order set supplier_snapshot_origin=?, supplier_name_snapshot=null, supplier_code_snapshot=null",origin);
            db.update("update purchase_order_line set warehouse_snapshot_origin=?, warehouse_name_snapshot=' ', warehouse_code_snapshot=null",origin);
            for (var mode : DisplayMode.values()) {
                assertThat(output.printData("purchase-order",order,mode).header())
                    .containsEntry("counterparty","历史未留存").containsEntry("warehouse","历史未留存");
                assertThat(output.printHtml("purchase-order",order,mode).getBody())
                    .contains("供应商：历史未留存","仓库：历史未留存").doesNotContain("供应商现名","仓库现名");
            }
            db.update("update purchase_order set supplier_code_snapshot='OLD-S'");
            db.update("update purchase_order_line set warehouse_code_snapshot='OLD-W'");
            assertThat(output.printData("purchase-order",order,DisplayMode.BOTH).header())
                .containsEntry("counterparty","OLD-S").containsEntry("warehouse","OLD-W");
        }
        db.update("update purchase_in_line set product_spec_snapshot=null,product_name_snapshot=null,product_code_snapshot=null,product_unit_snapshot=null");
        assertThat(json.valueToTree(receipts.detail(bill)).at("/lines/0/productCode").asText()).isEqualTo("P");
        assertThat(output.exportCsv("purchase-in",bill).getBody()).contains("蓝色-65").doesNotContain("未维护");
        tenant();
        assertThat(str("select count(*) from purchase_in_line")).isEqualTo("0");
        assertThatThrownBy(() -> output.exportCsv("purchase-in",bill)).hasMessageContaining("404");
    }
    @Autowired SalesQuoteAppService quotes;
    @Autowired SalesOrderAppService orders;
    @Autowired DeliveryNoticeAppService notices;
    @Autowired SalesOutAppService shipments;
    @Autowired SalesReturnAppService salesReturns;
    @Autowired PurchaseReturnAppService purchaseReturns;
    @Autowired PurchaseRequisitionAppService requisitions;
    @Autowired PurchasePlanAppService plans;
    @Autowired SalesPriceMemoryService memory;

    @Test
    void customerPoFollowsEachSourceLine() throws Exception {
        var warehouse = "CK-001";
        var date = java.time.LocalDate.now().toString();
        var pos = List.of("PO-A", "PO-B", "PO-C");
        var lines = List.of("PO-A", "PO-B", "PO-A").stream().map(po ->
            new SalesOrderAppService.SalesOrderLineRequest(null,"P",warehouse,null,null,ONE,ONE,ZERO,null,"OLD",null,null,po)).toList();
        var order = orders.saveDraft(new SalesOrderAppService.SalesOrderDraftRequest(null,"C",date,null,null,null,lines))
            .get("billNo").toString();
        var other = orders.saveDraft(new SalesOrderAppService.SalesOrderDraftRequest(null,"C",date,null,null,null,
            List.of(new SalesOrderAppService.SalesOrderLineRequest(null,"P",warehouse,null,null,ONE,ONE,ZERO,null,null,null,null,"PO-C"))))
            .get("billNo").toString();
        for (var no: List.of(order,other)) orders.audit(no,com.fasterxml.jackson.databind.node.LongNode.valueOf(0));
        var key = "sales-order-form-list";
        var header = page(key,"view","header","keyword","PO-B","columnFilters",filter("customerPoNo","PO-B"));
        assertThat(header.at("/rows/0/customerPoNo").asText()).isEqualTo("PO-A、PO-B");
        assertThat(call(key,true,"keyword","PO-B","view","header")).contains("PO-A、PO-B");
        var detail = page(key,"view","detail","keyword","PO-B");
        assertThat(detail.path("rows").size()).isOne();
        assertThat(detail.at("/rows/0/lineNo").asInt()).isEqualTo(2);
        assertThat(page(key,"view","detail","sortField","customerPoNo","sortOrder","desc")
            .at("/rows/0/customerPoNo").asText()).isEqualTo("PO-C");
        checkPoSource("sales-order-source-selector");
        var notice = notices.saveDraft(new DeliveryNoticeAppService.DeliveryNoticeDraftRequest(null,null,"C",date,null,null,null,null,
            List.of(new DeliveryNoticeAppService.DeliveryNoticeLineRequest(null,"P",warehouse,order,1,ONE,ONE,ZERO,null,null,null,null),
                    new DeliveryNoticeAppService.DeliveryNoticeLineRequest(null,"P",warehouse,order,2,ONE,ONE,ZERO,null,null,null,null),
                    new DeliveryNoticeAppService.DeliveryNoticeLineRequest(null,"P",warehouse,other,1,ONE,ONE,ZERO,null,null,null,null))))
            .get("billNo").toString();
        notices.audit(notice,0L);
        checkPoSource("delivery-notice-source-selector");
        var out = shipments.saveDraft(new SalesOutAppService.SalesOutDraftRequest(null,null,"C",date,null,null,null,"CNY",
            List.of(1,2,3).stream().map(n -> new SalesOutAppService.SalesOutLineRequest(null,"P",warehouse,n==3?other:order,n==3?1:n,
                notice,n,ONE,ONE,ZERO,null,null,null,null,true,null)).toList(),null)).get("billNo").toString();
        shipments.audit(out,0L);
        checkPoSource("sales-out-return-source-selector");
        var refund = json.valueToTree(salesReturns.saveDraft(new SalesReturnAppService.SalesReturnDraftRequest(null,null,date,null,
            List.of(1,2,3).stream().map(n -> new SalesReturnAppService.SalesReturnLineRequest(out,n,ONE,null)).toList())))
            .at("/document/billNo").asText();
        postReturn(refund,false);
        for (var entry:Map.of("delivery-notice",notice,"sales-out",out,"sales-return",refund).entrySet()) {
            var list = entry.getKey()+"-form-list";
            assertThat(page(list,"keyword","PO-B","view","header","columnFilters",filter("customerPoNo","PO-B")).at("/rows/0/customerPoNo").asText()).isEqualTo("PO-A、PO-B、PO-C");
            var rows = page(list,"view","detail","keyword","PO-B").path("rows");
            assertThat(rows.size()).isOne();
            assertThat(rows.get(0).path("customerPoNo").asText()).isEqualTo("PO-B");
            for (var mode:DisplayMode.values()) {
                var data = output.printData(entry.getKey(),entry.getValue(),mode);
                assertThat(data.header()).doesNotContainKey("customerPoNo");
                assertThat(data.lines()).extracting(row -> row.get("customerPoNo")).containsExactlyElementsOf(pos);
                var html = output.printHtml(entry.getKey(),entry.getValue(),mode).getBody();
                assertThat(html.substring(0,html.indexOf("<table"))).doesNotContain("客户订单号","PO-A");
                assertThat(html).containsSubsequence("客户订单号","PO-A","PO-B","PO-C");
                if (mode==DisplayMode.PARTNER)
                    assertThat(data.lines()).allSatisfy(row -> assertThat(row).doesNotContainKeys(
                        "ownCode","ownName","productCode","productName","sourceOrderNo","sourceBillNo"));
            }
        }
    }

    private void checkPoSource(String list) throws Exception {
        var rows = page(list,"keyword","PO-B","view","detail").path("rows");
        assertThat(rows.size()).as(list).isOne();
        assertThat(rows.get(0).path("customerPoNo").asText()).isEqualTo("PO-B");
    }

    private void modes(String type, String no) {
        for (var mode:DisplayMode.values()) {
            var data=output.printData(type,no,mode);
            if (mode==DisplayMode.PARTNER) {
                assertThat(data.header()).doesNotContainKeys("redSourceBillNo","sourceBillNo");
                assertThat(data.lines()).allSatisfy(line->assertThat(line).doesNotContainKey("sourceOrderNo"));
            }
            assertThat(data.summary()).containsEntry("exchangeRate","0.051234");
            assertThat(data.lines()).isNotEmpty();
            for (var row:data.lines()) {
                assertThat(row.get("qty")).matches("-?[0-9]+([.][0-9]+)?");
                assertThat(row.containsKey("ownCode")).isEqualTo(mode!=DisplayMode.PARTNER);
                assertThat(row.containsKey("partnerCode")).isEqualTo(mode!=DisplayMode.OWN);
            }
            var csv=output.exportCsv(type,no,mode).getBody();
            var html=output.printHtml(type,no,mode).getBody();
            var pdf=new String(output.printPdf(type,no,mode).getBody(),StandardCharsets.ISO_8859_1);
            assertThat(csv).contains("JPY","1.234567");
            assertThat(html).contains("JPY","1.234567").doesNotContain("<script>");
            assertThat(pdf).startsWith("%PDF");
            var hex=HexFormat.of().withUpperCase();
            assertThat(csv).startsWith("\ufeff").contains("汇率","0.051234","含税录入","原始单价","单位","含税单价","税率","税额","本位币含税金额").doesNotContain("P / =CODE");
            boolean compact = Set.of("sales-order","delivery-notice","sales-out","sales-return","purchase-order").contains(type);
            var warehouse = str("select name from md_warehouse where code='CK-001'");
            assertThat(data.lines()).allSatisfy(row -> assertThat(row).containsEntry("warehouse",warehouse));
            if (compact) {
                boolean buying = type.startsWith("purchase-");
                var party = buying ? "远航供应" : "远航客户";
                assertThat(data.header()).containsEntry("counterparty",party).containsEntry("warehouse",warehouse);
                assertThat(html).contains((buying ? "供应商：" : "客户：")+party,"仓库："+warehouse)
                    .doesNotContain("客户：历史未留存","供应商：历史未留存","仓库：历史未留存");
                assertThat(data.summary()).containsKeys("totalQty","netTotal","taxTotal","grossTotal");
                assertThat(data.layout().at("/page/orientation").asText()).isEqualTo("LANDSCAPE");
                assertThat(html).contains("297mm 210mm","<tfoot>","本位币含税合计","0.051234","已审核")
                    .doesNotContain("原始单价","含税单价","标准套打模板","纸张：","AUDITED");
                if (!type.startsWith("purchase")) {
                    assertThat(data.header()).doesNotContainKey("customerPoNo");
                    assertThat(data.layout().at("/header/fields").toString()).doesNotContain("customerPoNo");
                    assertThat(data.lines()).allSatisfy(row -> assertThat(row).containsEntry("customerPoNo","PO-410"));
                    assertThat(html).contains("<th>客户订单号</th>","PO-410");
                    assertThat(csv).contains("客户订单号","PO-410");
                }
                if (mode==DisplayMode.PARTNER) assertThat(html).doesNotContain("<th>物料编码","<th>物料名称");
            } else assertThat(html).contains("本位币含税金额","0.051234","原始单价","含税单价");
            assertThat(pdf).contains(hex.formatHex((compact?"含税合计":"含税金额").getBytes(StandardCharsets.UTF_16BE)));
            var partner = type.startsWith("purchase-") ? "供应商" : "客户";
            for (boolean own : List.of(true, false)) {
                boolean visible = mode==DisplayMode.BOTH || own==(mode==DisplayMode.OWN);
                String code = own ? "物料编码" : partner+"料号";
                String name = own ? "物料名称" : partner+"品名";
                assertThat(csv.contains(code+","+name)).isEqualTo(visible);
                assertThat(html.contains("<th>"+code+"</th>")).isEqualTo(visible);
                assertThat(pdf.contains(hex.formatHex(code.getBytes(StandardCharsets.UTF_16BE)))).isEqualTo(visible);
            }
            if (mode!=DisplayMode.OWN) {
                assertThat(csv).contains("'=CODE");
                if (!compact || mode==DisplayMode.PARTNER) assertThat(html).contains("&lt;script&gt;");
                assertThat(pdf).contains(hex.formatHex("=CODE".getBytes(StandardCharsets.UTF_16BE)));
            } else {
                assertThat(csv).doesNotContain("=CODE");
                assertThat(html).doesNotContain("=CODE");
            }
        }
    }

    private Map<String,Object> bill(String party,Map<String,Object> line) {
        var request=new HashMap<String,Object>();
        request.put(party.equals("C")?"customerCode":"supplierCode",party);
        request.put("currencyCode","JPY");
        request.put("exchangeRate","0.051234");
        request.put("billDate","2026-12-22");
        request.put("lines",List.of(line));
        return request;
    }

    private Map<String,Object> tradeLine() {
        return new HashMap<>(Map.of("productCode","P","warehouseCode","CK-001","qty","3","unitPrice","1.234567",
            "taxRate","13","partnerMaterialCode","=CODE","partnerMaterialName","<script>"));
    }

    @Test
    void salesFxChain() throws Exception {
        salesFxChain(false);
        var no="HIST-439";
        db.update("INSERT INTO stock_transfer(bill_no,bill_date,status,version) VALUES(?,current_date,'AUDITED',1)",no);
        assertThat(db.update("""
            INSERT INTO stock_transfer_line(bill_id,line_no,product_id,source_warehouse_id,target_warehouse_id,qty,unit_price,amount,
                product_code_snapshot,product_name_snapshot,product_unit_snapshot)
            SELECT h.id,1,p.id,s.id,t.id,1,2,2,p.code,p.name,p.unit
            FROM stock_transfer h,md_product p,md_warehouse s,md_warehouse t
            WHERE h.bill_no=? AND p.code='Q' AND s.code='CK-001' AND t.code='CK-002'
            """,no)).isOne();
        var before=str("select count(*) from inv_stock_txn");
        for (Runnable write:List.<Runnable>of(()->transfers.saveDraft(null),()->transfers.audit(no,1L),
            ()->transfers.reverse(no,1L),()->transfers.deleteDraft(no,1L),()->transfers.voidBill(no,null)))
            assertThatThrownBy(write::run).isInstanceOfSatisfying(org.springframework.web.server.ResponseStatusException.class,
                e->assertThat(e.getStatusCode().value()).isEqualTo(410));
        assertThat(str("select count(*) from inv_stock_txn")).isEqualTo(before);
        assertThat(output.printData("stock-transfer",no,DisplayMode.OWN).header())
            .containsEntry("fromWarehouse",str("select name from md_warehouse where code='CK-001'"))
            .containsEntry("toWarehouse",str("select name from md_warehouse where code='CK-002'"));
        listVersion("stock-transfer-list",no,1);
    }

    @Autowired StockTransferAppService transfers;
    @Autowired com.bld.erp.shared.api.BillLifecycleController actions;

    private void listVersion(String key,String no,int version) throws Exception {
        for (var view : List.of("header","detail")) {
            var value = page(key,"keyword",no,"view",view).at("/rows/0/version");
            assertThat(value.isIntegralNumber()).as("%s %s version",key,view).isTrue();
            assertThat(value.asInt()).isEqualTo(version);
        }
    }

    private void rejectStale(Map<String,Object> draft,String no,Runnable save,java.util.function.Consumer<Long> audit) {
        draft.put("billNo",no);
        for (Long v:Arrays.asList(null,99L)) {
            draft.put("expectedVersion",v);
            assertThatThrownBy(save::run).hasMessageContaining("409");
            assertThatThrownBy(()->audit.accept(v)).hasMessageContaining("409");
        }
        draft.remove("expectedVersion");
        draft.remove("billNo");
    }

    private void rejectReverse(java.util.function.Consumer<Long> reverse) {
        for (Long v:Arrays.asList(null,99L)) assertThatThrownBy(()->reverse.accept(v)).hasMessageContaining("409");
    }

    @Test void negativeCountDifferenceAndText() {
        db.update("insert into stock_count(bill_no,bill_date,department) values('SC-N',current_date,'-12.34')");
        db.update("""
            insert into stock_count_line(bill_id,line_no,product_id,warehouse_id,system_qty,counted_qty,diff_qty)
            select h.id,1,p.id,w.id,8,5.5,-2.5 from stock_count h,md_product p,md_warehouse w
            where h.bill_no='SC-N' and p.code='P' and w.code='CK-001'
            """);
        assertThat(csvExport("stock-count-list", "SC-N"))
            .contains("'-12.34",",-2.5").doesNotContain("'-2.5");
    }

    @Test void redSalesExcludedFromHistory() throws Exception { salesFxChain(true); }

    private void salesFxChain(boolean redCase) throws Exception {
        db.update("update md_customer set name='远航客户' where code='C'");
        var line=tradeLine();
        var request=bill("C",line);
        request.put("validUntil","2099-01-01");
        var quote=quotes.saveDraft(json.convertValue(request,SalesQuoteAppService.SalesQuoteDraftRequest.class))
            .get("billNo").toString();
        rejectStale(request,quote,()->quotes.saveDraft(json.convertValue(request,SalesQuoteAppService.SalesQuoteDraftRequest.class)),
            v->quotes.audit(quote,v));
        quotes.audit(quote, 0L);
        rejectReverse(v->quotes.reverse(quote,v));
        var next=json.valueToTree(quotes.setValid(quote,false)).at("/document/version").asLong();
        assertThat(next).isEqualTo(2);
        listVersion("sales-quote-form-list",quote,2);
        quotes.reverse(quote,next);
        quotes.audit(quote,3L);
        assertThat(json.valueToTree(quotes.setValid(quote,true)).at("/document/version").asLong()).isEqualTo(5);
        modes("sales-quote",quote);
        request.remove("validUntil");
        line.put("sourceOrderNo",quote);
        line.put("sourceLineNo",1);
        line.put("unitPrice","9");
        request.put("exchangeRate","7");
        assertThatThrownBy(() -> orders.saveDraft(json.convertValue(request,SalesOrderAppService.SalesOrderDraftRequest.class)))
            .hasMessageContaining("409");
        request.remove("exchangeRate");
        request.put("currencyCode"," JPY ");
        line.put("customerPoNo","𠮷".repeat(101));
        assertThatThrownBy(() -> orders.saveDraft(json.convertValue(request,SalesOrderAppService.SalesOrderDraftRequest.class)))
            .hasMessageContaining("400");
        line.put("customerPoNo","   ");
        var draft=orders.saveDraft(json.convertValue(request,SalesOrderAppService.SalesOrderDraftRequest.class));
        var order=draft.get("billNo").toString();
        assertThat(draft).doesNotContainKey("customerPoNo");
        assertThat(str("SELECT customer_po_no FROM sales_order_line")).isNull();
        for (String op:List.of("不包含","不等于")) {
            var negative=json.writeValueAsString(Map.of("customerPoNo",Map.of("operator",op,"value","PO-410")));
            assertThat(page("sales-order-form-list","view","detail","columnFilters",negative).path("rows").size()).isOne();
        }
        request.put("billNo",order);
        request.put("expectedVersion",draft.get("version"));
        line.put("customerPoNo","  PO-410  ");
        var edit=json.convertValue(request,SalesOrderAppService.SalesOrderDraftRequest.class);
        assertThat(orders.saveDraft(edit)).doesNotContainKey("customerPoNo");
        assertThatThrownBy(()->orders.saveDraft(edit)).hasMessageContaining("409");
        assertThat(str("select after_state->'lineCustomerPoNos'->>0 from sys_operation_log where target_type='sales_order' and action_code='UPDATE' and success")).isEqualTo("PO-410");
        request.remove("billNo");
        request.remove("expectedVersion");
        line.remove("customerPoNo");
        orders.audit(order,com.fasterxml.jackson.databind.node.LongNode.valueOf(1));
        modes("sales-order",order);
        listVersion("sales-order-form-list",order,2);
        for (var view:List.of("header","detail")) {
            assertThat(page("sales-order-form-list","view",view,"keyword","PO-410","columnFilters",filter("customerPoNo","PO-410"))
                .at("/rows/0/customerPoNo").asText()).isEqualTo("PO-410");
        }
        var bucket=new SalesPriceMemoryService.Bucket(Currency.JPY,null,"=code","PCS",false);
        assertThat(memory.unitPrice("C","P",bucket).get("unitPrice").toString()).isEqualTo("1.234567");
        assertThat(memory.unitPriceSources("C","P",bucket)).containsKey("buckets");
        for (var other:List.of(new SalesPriceMemoryService.Bucket(Currency.USD,null,"=code","PCS",false),
            new SalesPriceMemoryService.Bucket(Currency.JPY,null,"","PCS",false),
            new SalesPriceMemoryService.Bucket(Currency.JPY,null,"=code","PCS",true),
            new SalesPriceMemoryService.Bucket(Currency.JPY,UUID.randomUUID(),"=code","PCS",false)))
            assertThat(memory.unitPrice("C","P",other).get("unitPrice")).isNull();
        line.put("sourceOrderNo",order);
        request.put("sourceOrderNo",order);
        var notice=notices.saveDraft(json.convertValue(request,DeliveryNoticeAppService.DeliveryNoticeDraftRequest.class))
            .get("billNo").toString();
        rejectStale(request,notice,()->notices.saveDraft(json.convertValue(request,DeliveryNoticeAppService.DeliveryNoticeDraftRequest.class)),
            v->notices.audit(notice,v));
        notices.audit(notice, 0L);
        rejectReverse(v->notices.reverse(notice,v));
        var reason=json.createObjectNode().put("reason","版本验证");
        actions.close("deliveryNotice",notice,reason);
        actions.unclose("deliveryNotice",notice,reason);
        actions.freeze("deliveryNotice",notice,reason);
        actions.unfreeze("deliveryNotice",notice,reason);
        listVersion("delivery-notice-form-list",notice,5);
        notices.reverse(notice,5L);
        notices.audit(notice,6L);
        line.put("urgentDirectShip",true);
        modes("delivery-notice",notice);
        line.put("sourceDeliveryNoticeNo",notice);
        line.put("sourceDeliveryLineNo",1);
        request.put("ownerName","伪造");
        var out=shipments.saveDraft(json.convertValue(request,SalesOutAppService.SalesOutDraftRequest.class))
            .get("billNo").toString();
        assertThat(str("select owner_name from sales_out")).isEqualTo("测试");
        var stock=str("select sum(qty_on_hand) from inv_stock_balance");
        var movements=str("select count(*) from inv_stock_txn");
        for (Long v : Arrays.asList(null,99L)) {
            assertThatThrownBy(()->shipments.audit(out,v)).hasMessageContaining("409");
            assertThat(str("select status from sales_out")).isEqualTo("DRAFT");
            assertThat(str("select sum(qty_on_hand) from inv_stock_balance")).isEqualTo(stock);
            assertThat(str("select count(*) from inv_stock_txn")).isEqualTo(movements);
        }
        shipments.audit(out, 0L);
        listVersion("sales-out-list",out,1);
        modes("sales-out",out);
        if (redCase) {
            db.update("update sales_out_line set partner_material_code='ONLYOUT'");
            var onlyOut=new SalesPriceMemoryService.Bucket(Currency.JPY,null,"ONLYOUT","",false);
            assertThat(memory.unitPrice("C","P",onlyOut).get("sourceBillNo")).isEqualTo(out);
            shipments.redReverse(out,new SalesOutAppService.RedReverseRequest(null,"2026-12-22","伪造"));
            var red=str("select bill_no from sales_out where red_source_bill_id is not null");
            assertThat(json.valueToTree(shipments.detail(red)).at("/lines/0/customerPoNo").isNull()).isTrue();
            var signed=str("select total_amount from sales_out where red_source_bill_id is not null");
            assertThat(signed).startsWith("-");
            assertThat(csvExport("sales-out-list", red))
                .contains(","+signed).doesNotContain("'"+signed);
            assertThat(str("select owner_name from sales_out where red_source_bill_id is not null")).isEqualTo("测试");
            db.update("update sales_out_line set base_tax_amount=1 where bill_id=(select id from sales_out where red_source_bill_id is not null)");
            assertThatThrownBy(() -> shipments.audit(red, 0L)).hasMessageContaining("409");
            db.update("""
                update sales_out_line set base_tax_amount=base_amount-base_net_amount
                where bill_id=(select id from sales_out where red_source_bill_id is not null)
                """);
            shipments.audit(red, 0L);
            assertThat(memory.unitPrice("C","P",onlyOut).get("unitPrice")).isNull();
            return;
        }
        assertThat(str("select count(*) from inv_stock_txn where amount<>0")).isEqualTo("0");
        assertThat(str("select qty_on_hand::int from inv_stock_balance where product_id=(select id from md_product where code='P')")).isEqualTo("7");
        for (int i=0;i<3;i++) {
            var result=salesReturns.saveDraft(new SalesReturnAppService.SalesReturnDraftRequest(null,null,"2026-12-22",null,
                List.of(new SalesReturnAppService.SalesReturnLineRequest(out,1,ONE,null))));
            var no=json.valueToTree(result).at("/document/billNo").asText();
            assertThat(json.valueToTree(salesReturns.detail(" "+no+" ")).at("/document/billNo").asText()).isEqualTo(no);
            postReturn(no, false);
            modes("sales-return",no);
            if (i==0) for (var key:List.of("sales-order-form-list","delivery-notice-form-list","sales-out-list","sales-return-form-list")) {
                for (var view:List.of("header","detail")) {
                    assertThat(page(key,"view",view).at("/rows/0/customerPoNo").asText()).as(key+" "+view).isEqualTo("PO-410");
                    assertThat(call(key,true,"view",view)).as(key+" "+view).contains("客户订单号","PO-410");
                }
            }
        }
        assertThat(str("select sum(base_amount)=(select base_amount from sales_out) from sales_return")).isEqualTo("t");
        assertThat(str("select sum(price_tax_total)=(select total_amount from sales_out) from sales_return_line")).isEqualTo("t");
    }

    @Test
    void productionPlanSourceInRequisitionOutputs() {
        db.update("insert into prod_bom(code,product_id) select 'B',id from md_product where code='P'");
        db.update("insert into prod_bom_line(bom_id,line_no,material_id,qty) select b.id,1,p.id,1 from prod_bom b,md_product p where p.code='Q'");
        db.update("""
            insert into production_plan(bill_no,bom_id,product_id,warehouse_id,planned_qty)
            select 'PLAN-77',b.id,b.product_id,w.id,1 from prod_bom b,md_warehouse w where w.code='CK-001'
            """);
        db.update("""
            insert into production_plan_line(plan_id,line_no,bom_id,product_id,product_code_snapshot,
                product_name_snapshot,warehouse_id,bom_code_snapshot,bom_version_no,planned_qty)
            select id,1,bom_id,product_id,'P','P',warehouse_id,'B',1,1 from production_plan
            """);
        var line = new PurchaseRequisitionAppService.GeneratedLine(str("select id from production_plan_line"),1,
            null,0,str("select id from prod_bom_line"),"B",1,1,null,str("select id from md_product where code='Q'"),
            "Q","Q",null,"PCS",null,null,str("select warehouse_id from production_plan"),null,"S","S",ONE,null,null);
        var no = requisitions.createFromProductionPlan(str("select id from production_plan"),"PLAN-77",List.of(line))
            .get("billNo").toString();
        var type = "purchase-requisition";
        assertThat(output.exportCsv(type,no).getBody()).contains("PLAN-77","汇率,1.000000","本位币含税合计,0.00");
        assertThat(output.printHtml(type,no).getBody()).contains("<td>PLAN-77</td>","汇率：1.000000","本位币含税合计：0.00");
        var pdf = new String(output.printPdf(type,no).getBody(),StandardCharsets.ISO_8859_1);
        for (var text:List.of("源单号：PLAN-77","汇率：1.000000","本位币含税合计：0.00"))
            assertThat(pdf).contains(HexFormat.of().withUpperCase().formatHex(text.getBytes(StandardCharsets.UTF_16BE)));
    }

    @Test
    void purchaseFxChain() {
        db.update("update md_supplier set name='远航供应' where code='S'");
        db.update("insert into purchase_requisition(source_type,bill_no) values ('MANUAL','REQ')");
        db.update("""
            insert into purchase_requisition_line(requisition_id,line_no,product_id,warehouse_id,qty,product_code_snapshot,product_name_snapshot)
            select r.id,1,p.id,w.id,3,p.code,p.name from purchase_requisition r,md_product p,md_warehouse w
            where p.code='P' and w.code='CK-001'
            """);
        var line=tradeLine();
        line.remove("productCode");
        line.remove("warehouseCode");
        line.put("id"," "+str("select id from purchase_requisition_line")+" ");
        var req=bill("S",line);
        req.remove("supplierCode");
        req.remove("billDate");
        req.put("version",0);
        req.put("billNo","REQ");
        line.remove("unitPrice");
        requisitions.saveDraft(json.convertValue(req,PurchaseRequisitionAppService.PurchaseRequisitionDraftRequest.class));
        assertThat(str("select unit_price from purchase_requisition_line")).isNull();
        assertThat(output.printData("purchase-requisition","REQ",DisplayMode.OWN).lines().getFirst())
            .containsEntry("unitPrice","").containsEntry("taxInclusiveUnitPrice","").containsEntry("amount","");
        assertThat(output.printHtml("purchase-requisition","REQ").getBody())
            .contains("<td class=\"num\"></td><td class=\"num\"></td>");
        assertThat(output.exportCsv("purchase-requisition","REQ").getBody()).contains("\"\",\"\",\"\",\"\"");
        var unpricedPdf=new String(output.printPdf("purchase-requisition","REQ").getBody(),StandardCharsets.ISO_8859_1);
        assertThat(unpricedPdf).contains(HexFormat.of().withUpperCase().formatHex("金额：    含税单价：".getBytes(StandardCharsets.UTF_16BE)));
        line.put("supplierCode","S");
        line.put("unitPrice","1.234567");
        req.put("version",1);
        requisitions.saveDraft(json.convertValue(req,PurchaseRequisitionAppService.PurchaseRequisitionDraftRequest.class));
        requisitions.audit("REQ");
        modes("purchase-requisition","REQ");
        assertThat(json.valueToTree(purchases.selectableRequisitionLines("S")).at("/lines/0/taxInclusiveUnitPrice").decimalValue())
            .isEqualByComparingTo("1.395061");
        var direct=tradeLine();
        direct.put("sourceOrderNo","REQ");
        direct.put("sourceRequisitionLineId",str("select id from purchase_requisition_line"));
        direct.put("sourceLineNo",1);
        var order=purchases.saveDraft(json.convertValue(bill("S",direct),PurchaseOrderAppService.PurchaseOrderDraftRequest.class))
            .get("billNo").toString();
        assertThatThrownBy(() -> requisitions.reverse("REQ")).hasMessageContaining("409");
        assertThat(str("select count(*) from purchase_plan")).isEqualTo("0");
        purchases.audit(order);
        db.update("update md_supplier set name='改名后的供应商' where code='S'");
        modes("purchase-order",order);
        var in=tradeLine();
        in.put("sourceOrderNo",order);
        in.put("sourceLineNo",1);
        var forged=bill("S",in);
        forged.put("ownerName","伪造");
        var receipt=receipts.saveDraft(json.convertValue(forged,PurchaseInAppService.PurchaseInDraftRequest.class))
            .get("billNo").toString();
        assertThat(str("select owner_name from purchase_in")).isEqualTo("测试");
        receipts.audit(receipt);
        modes("purchase-in",receipt);
        assertThat(str("select count(*) from inv_stock_txn where amount<>0")).isEqualTo("0");
        assertThat(str("select qty_on_hand::int from inv_stock_balance where product_id=(select id from md_product where code='P')")).isEqualTo("13");
        in.put("sourceOrderNo",receipt);
        in.put("qty","1");
        for (int i=0;i<3;i++) {
            var no=purchaseReturns.saveDraft(json.convertValue(forged,PurchaseReturnAppService.PurchaseReturnDraftRequest.class))
                .get("billNo").toString();
            assertThat(str("select count(*) from purchase_return where owner_name is distinct from '测试'")).isEqualTo("0");
            purchaseReturns.audit(no);
            modes("purchase-return",no);
        }
        assertThat(str("select sum(base_amount)=(select base_amount from purchase_in) from purchase_return")).isEqualTo("t");
    }

    @Autowired com.bld.erp.masterdata.application.MasterDataCreateService create;
    @Autowired com.bld.erp.masterdata.api.MasterDataImportController imports;
    @Autowired com.bld.erp.masterdata.application.MasterDataImportWorkbookService workbooks;
    @Autowired com.bld.erp.masterdata.application.MasterDataImportDefinitionRegistry definitions;

    @Test
    void partnerTemplatesExposeCurrencyAndRemainImportable() throws Exception {
        for (var type:List.of("customer","supplier")) {
            var def=definitions.require(type);
            var resource=imports.template(type).getBody();
            try (var stream=resource.getInputStream();
                 var book=new org.apache.poi.xssf.usermodel.XSSFWorkbook(stream)) {
                assertThat(book.getSheet("导入数据").getRow(1).getCell(def.fields().size()-1).getStringCellValue())
                    .isEqualTo("默认币种");
            }
            try (var stream=resource.getInputStream()) {
                assertThat(workbooks.parse(def,def.fileName(),resource.contentLength(),stream).type()).isEqualTo(type);
            }
        }
    }

    @Test
    void rateValidationAndDefaultCurrencies() {
        for (var type:List.of("customer","supplier")) {
            var created=create.create(type,Map.of("code","TEST","name","测试","defaultCurrencyCode","GBP"));
            assertThat(created.get("defaultCurrencyCode")).isEqualTo("GBP");
            assertThatThrownBy(() -> create.create(type,Map.of("code","INVALID","name","测试","defaultCurrencyCode","ABC")))
                .hasMessageContaining("400");
        }
        var data=bill("S",tradeLine());
        data.remove("exchangeRate");
        assertThatThrownBy(() -> purchases.saveDraft(json.convertValue(data,PurchaseOrderAppService.PurchaseOrderDraftRequest.class)))
            .hasMessageContaining("400");
        data.put("currencyCode","CNY");
        data.put("exchangeRate","2");
        assertThatThrownBy(() -> purchases.saveDraft(json.convertValue(data,PurchaseOrderAppService.PurchaseOrderDraftRequest.class)))
            .hasMessageContaining("400");
        data.remove("exchangeRate");
        data.put("fxStatus","LEGACY_UNKNOWN");
        assertThatThrownBy(() -> purchases.saveDraft(json.convertValue(data,PurchaseOrderAppService.PurchaseOrderDraftRequest.class)))
            .hasMessageContaining("400");
        data.remove("fxStatus");
        var result=purchases.saveDraft(json.convertValue(data,PurchaseOrderAppService.PurchaseOrderDraftRequest.class));
        assertThat(result.get("exchangeRate").toString()).isEqualTo("1.000000");
        assertThat(result.get("fxStatus")).isEqualTo("KNOWN");
    }

    @Test
    void mappingPriceFreezesBeforeQuantityChanges() {
        db.update("""
            insert into md_product_partner_code(partner_type,customer_id,product_id,partner_product_code,partner_product_name)
            select 'CUSTOMER',c.id,p.id,'PART','Frozen' from md_customer c,md_product p where c.code='C' and p.code='P'
            """);
        var mapping=str("select id from md_product_partner_code");
        db.update("""
            insert into md_product_partner_price(mapping_id,currency_code,unit_price,tax_included,tax_rate,created_by,updated_by)
            values (?::uuid,'JPY',1.234567,true,13,gen_random_uuid(),gen_random_uuid())
            """,mapping);
        var line=tradeLine();
        line.put("partnerMaterialCode","PART");
        line.put("partnerMaterialName","Frozen");
        line.put("partnerMappingId",mapping);
        line.put("mappingVersion",0);
        line.put("priceVersion",0);
        line.put("taxIncluded",true);
        var data=bill("C",line);
        data.put("validUntil","2099-12-31");
        var saved=quotes.saveDraft(json.convertValue(data,SalesQuoteAppService.SalesQuoteDraftRequest.class));
        var no=saved.get("billNo").toString();
        db.update("update md_product_partner_price set unit_price=8,version=version+1");
        assertThatThrownBy(() -> quotes.saveDraft(json.convertValue(data,SalesQuoteAppService.SalesQuoteDraftRequest.class)))
            .hasMessageContaining("409");
        assertThat(output.exportCsv("sales-quote",no,DisplayMode.BOTH).getBody()).contains("1.234567","PART");
        when(session.currentRoleCode()).thenReturn("NO_PRICE");
        assertThatThrownBy(() -> quotes.saveDraft(json.convertValue(data,SalesQuoteAppService.SalesQuoteDraftRequest.class)))
            .hasMessageContaining("403");
        data.put("billNo",no);
        data.put("expectedVersion",saved.get("version"));
        line.remove("partnerMappingId");
        line.put("qty","10");
        saved=quotes.saveDraft(json.convertValue(data,SalesQuoteAppService.SalesQuoteDraftRequest.class));
        data.put("expectedVersion",saved.get("version"));
        var frozen=json.valueToTree(quotes.detail(no)).at("/lines/0");
        assertThat(frozen.path("priceSource").asText()).isEqualTo("MAPPING");
        assertThat(frozen.path("unitPrice").decimalValue()).isEqualByComparingTo("1.092537");
        assertThat(frozen.path("priceTaxTotal").decimalValue()).isEqualByComparingTo("12.35");
        line.put("unitPrice","2.222222");
        saved=quotes.saveDraft(json.convertValue(data,SalesQuoteAppService.SalesQuoteDraftRequest.class));
        data.put("expectedVersion",saved.get("version"));
        assertThat(str("select price_source from sales_quote_line")).isEqualTo("MANUAL");
        line.put("partnerMappingId",mapping);
        line.put("priceSource","MAPPING");
        line.put("priceVersion",1);
        line.put("unitPrice","8");
        assertThatThrownBy(() -> quotes.saveDraft(json.convertValue(data,SalesQuoteAppService.SalesQuoteDraftRequest.class)))
            .hasMessageContaining("403");
        when(session.currentRoleCode()).thenReturn("ADMIN");
        saved=quotes.saveDraft(json.convertValue(data,SalesQuoteAppService.SalesQuoteDraftRequest.class));
        data.put("expectedVersion",saved.get("version"));
        assertThat(str("select price_source from sales_quote_line where price_version=1 and original_unit_price=8")).isEqualTo("MAPPING");
        line.put("partnerMappingId",null);
        quotes.saveDraft(json.convertValue(data,SalesQuoteAppService.SalesQuoteDraftRequest.class));
        assertThat(str("""
            select price_source from sales_quote_line where price_version is null and partner_mapping_id is null
            and partner_material_code is null and customer_material_code is null
            """)).isEqualTo("MANUAL");
        assertThat(output.printData("sales-quote",no,DisplayMode.PARTNER).lines().getFirst())
            .containsEntry("partnerCode","未维护").doesNotContainKey("ownCode");
        assertThat(output.exportCsv("sales-quote",no,DisplayMode.PARTNER).getBody()).contains("未维护");
    }

    @Test
    void redReceiptCopiesSixDecimals() {
        var data=bill("S",tradeLine());
        var no=receipts.saveDraft(json.convertValue(data,PurchaseInAppService.PurchaseInDraftRequest.class)).get("billNo").toString();
        receipts.audit(no);
        receipts.redReverse(no,new PurchaseInAppService.RedReverseRequest(null,"2026-12-22","伪造"));
        var red=str("select bill_no from purchase_in where red_source_bill_id is not null");
        assertThat(str("select owner_name from purchase_in where red_source_bill_id is not null")).isEqualTo("测试");
        assertThat(output.exportCsv("purchase-in",red).getBody()).contains(",-3,","-3.70").doesNotContain("'-3");
        db.update("update md_supplier set name='-12.34' where code='S'");
        assertThat(csvExport("purchase-in-list", red))
            .contains("'-12.34",",-3.7,").doesNotContain("'-3.70");
        db.update("update purchase_in set base_amount=1 where red_source_bill_id is not null");
        assertThatThrownBy(() -> receipts.audit(red)).hasMessageContaining("409");
        db.update("update purchase_in set base_amount=-(select base_amount from purchase_in where red_source_bill_id is null) where red_source_bill_id is not null");
        receipts.audit(red);
        assertThat(str("select count(*) from purchase_in_line where unit_price=1.234567")).isEqualTo("2");
        assertThat(str("select sum(base_amount)=0 and sum(price_tax_total)=0 from purchase_in_line")).isEqualTo("t");
    }

    @Test
    void requisitionGroupsBySupplierAndFrozenRate() {
        db.update("insert into md_supplier(code,name,audit_status) values ('S2','S2','AUDITED')");
        db.update("insert into purchase_requisition(source_type,bill_no) values ('MANUAL','GROUP')");
        db.update("""
            insert into purchase_requisition_line(requisition_id,line_no,product_id,warehouse_id,qty,product_code_snapshot,product_name_snapshot)
            select r.id,n,p.id,w.id,1,p.code,p.name from purchase_requisition r,md_product p,md_warehouse w,generate_series(1,2) n
            where p.code='P' and w.code='CK-001'
            """);
        db.update("update purchase_requisition_line set product_name_snapshot=NULL,product_code_snapshot=' ',product_spec_snapshot=NULL");
        db.update("update md_product set name='新主档名' where code='P'");
        var legacy=output.printData("purchase-requisition","GROUP",DisplayMode.BOTH);
        assertThat(legacy.summary()).containsEntry("exchangeRate","历史未留存");
        assertThat(legacy.lines()).hasSize(2).allSatisfy(row -> assertThat(row)
            .containsEntry("originalUnitPrice","历史未留存").containsEntry("partnerCode","未维护")
            .containsEntry("ownName","历史未留存").containsEntry("ownCode","历史未留存")
            .containsEntry("spec","历史未留存").doesNotContainValue("新主档名"));
        var lines=db.queryForList("""
            select l.id,l.qty,s.id as "supplierId",1.1 as "unitPrice" from purchase_requisition_line l
            join md_supplier s on s.code=case l.line_no when 1 then 'S' else 'S2' end
            """);
        var req=Map.of("billNo","GROUP","version",0,"currency","EUR","exchangeRate","7.123456","lines",lines);
        requisitions.saveDraft(json.convertValue(req,PurchaseRequisitionAppService.PurchaseRequisitionDraftRequest.class));
        requisitions.audit("GROUP");
        assertThat(str("select count(*) from purchase_plan")).isEqualTo("0");
        assertThat(str("select count(distinct supplier_id) from purchase_requisition_line where currency_code='EUR' and exchange_rate=7.123456"))
            .isEqualTo("2");
    }

    @Autowired @Qualifier("tenantTransactionManager") PlatformTransactionManager routed;

    @Test void reverseAndPushUseDistinctSessionsWithoutDeadlock() throws Exception {
        db.update("insert into purchase_requisition(source_type,bill_no) values ('MANUAL','RACE')");
        db.update("""
            insert into purchase_requisition_line(requisition_id,line_no,product_id,warehouse_id,qty)
            select r.id,1,p.id,w.id,1 from purchase_requisition r,md_product p,md_warehouse w
            where p.code='P' and w.code='CK-001'
            """);
        var line=Map.of("id",str("select id from purchase_requisition_line"),"qty",1,"supplierCode","S","unitPrice",1);
        var data=Map.of("billNo","RACE","version",0,"currencyCode","CNY","lines",List.of(line));
        requisitions.saveDraft(json.convertValue(data,PurchaseRequisitionAppService.PurchaseRequisitionDraftRequest.class));
        requisitions.audit("RACE");
        var barrier=new java.util.concurrent.CyclicBarrier(2);
        var sessions=java.util.concurrent.ConcurrentHashMap.<String>newKeySet();
        try (var pool=java.util.concurrent.Executors.newFixedThreadPool(2)) {
            var direct=tradeLine();
            direct.put("qty",1);
            direct.put("sourceOrderNo","RACE");
            direct.put("sourceRequisitionLineId",line.get("id"));
            direct.put("sourceLineNo",1);
            direct.put("unitPrice",1);
            var matching=bill("S",direct);
            matching.put("currencyCode","CNY");
            matching.put("exchangeRate","1");
            var draft=json.convertValue(matching,PurchaseOrderAppService.PurchaseOrderDraftRequest.class);
            var conflicts=new java.util.concurrent.atomic.AtomicInteger();
            var tasks=List.<Runnable>of(() -> requisitions.reverse("RACE"), () -> purchases.saveDraft(draft));
            var futures=tasks.stream().map(task -> pool.submit(() -> {
                login();
                TenantContext.setTenant(firstTenant);
                try {
                    new TransactionTemplate(routed).executeWithoutResult(tx -> {
                        sessions.add(str("select pg_backend_pid()"));
                        try { barrier.await(10,java.util.concurrent.TimeUnit.SECONDS); }
                        catch (Exception e) { throw new AssertionError(e); }
                        task.run();
                    });
                } catch (org.springframework.web.server.ResponseStatusException e) {
                    assertThat(e.getStatusCode().value()).isEqualTo(409);
                    conflicts.incrementAndGet();
                    assertThat(e.getReason()).doesNotContain("40P01");
                } finally {
                    TenantContext.clear();
                    RequestContextHolder.resetRequestAttributes();
                }
            })).toList();
            for (var future:futures) future.get(15,java.util.concurrent.TimeUnit.SECONDS);
            assertThat(conflicts.get()).isOne();
        }
        assertThat(sessions).hasSize(2);
        assertThat(str("select deadlocks from pg_stat_database where datname=current_database()")).isEqualTo("0");
        assertThat(str("select status||':'||(select count(*) from purchase_order) from purchase_requisition"))
            .isIn("DRAFT:0","AUDITED:1");
        assertThat(str("select count(*) from purchase_plan")).isEqualTo("0");
    }

    @Test void csvPrefixesAndMultiPagePdf() {
        var line=tradeLine();
        line.put("partnerMaterialCode","\u00a0\ufeff=SUM(A1)");
        line.put("partnerMaterialName","\ufeff\u00a0+X");
        var data=bill("C",line);
        data.put("validUntil","2099-12-31");
        data.put("lines",Collections.nCopies(15,line));
        var no=quotes.saveDraft(json.convertValue(data,SalesQuoteAppService.SalesQuoteDraftRequest.class)).get("billNo").toString();
        assertThat(output.exportCsv("sales-quote",no,DisplayMode.BOTH).getBody()).contains("'\u00a0\ufeff=SUM(A1)","'\ufeff\u00a0+X");
        var pdf=new String(output.printPdf("sales-quote",no,DisplayMode.BOTH).getBody(),StandardCharsets.ISO_8859_1);
        assertThat(pdf).contains(HexFormat.of().withUpperCase().formatHex("行号：15".getBytes(StandardCharsets.UTF_16BE)));
        assertThat(pdf.split("/Type /Page ").length).isGreaterThan(2);
    }

    private void postReturn(String bill, boolean reverse) {
        var header = (java.util.Map<?, ?>) salesReturns.detail(bill).get("document");
        var revision = new com.bld.erp.shared.application.DocumentRevision(
            java.util.UUID.fromString(header.get("id").toString()), header.get("version").toString());
        if (reverse) salesReturns.reverse(bill, revision);
        else salesReturns.audit(bill, revision);
    }
}
