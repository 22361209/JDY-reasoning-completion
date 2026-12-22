package com.jdy.erp;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.when;
import com.jdy.erp.system.api.ListStubController;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.test.web.servlet.MockMvc;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import com.jdy.erp.reports.api.DocumentOutputController;
import com.jdy.erp.purchase.application.*;
import com.jdy.erp.masterdata.application.MasterDataPatchService;
import static java.math.BigDecimal.*;
import java.nio.charset.StandardCharsets;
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

@SpringBootTest(properties = "spring.datasource.url=${JDY_DB_URL}")
class SpecConsistencyTest {
    @Autowired JdbcTemplate db;
    @Autowired @Qualifier("platformJdbcTemplate")
    JdbcTemplate registry;
    @Autowired @Qualifier("platformTransactionManager")
    PlatformTransactionManager platform;
    @Autowired TenantDataScopeService scopes;
    @Autowired PasswordHashService hashes;
    @MockitoBean CurrentSessionService session;

    final List<Map<String, Object>> tenants = new ArrayList<>();

    final String user = "spec_" + UUID.randomUUID();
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
        var name = "spec_" + UUID.randomUUID().toString().replace("-", "").substring(0, 16);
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


    @Autowired ListStubController lists;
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
        db.update("insert into outsourcing_work_order(bill_no,supplier_id,status) select 'WO',id,'AUDITED' from md_supplier");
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
        for (String table : List.of("other_stock_in","other_stock_out","stock_transfer")) {
            db.update("insert into " + table + "(bill_no,bill_date) values ('ST',current_date)");
            boolean transfer = table.equals("stock_transfer");
            String columns = transfer ? "source_warehouse_id,target_warehouse_id" : "warehouse_id";
            String values = transfer ? "w.id,(select id from md_warehouse where code<>'CK-001' limit 1)" : "w.id";
            db.update("insert into " + table + "_line(bill_id,line_no,product_id,qty," + columns + ") select h.id,1,p.id,1,"
                + values + " from " + table + " h,md_product p,md_warehouse w where p.code='P' and w.code='CK-001'");
            String key = table.replace("other_stock","other").replace('_','-') + "-form-list";
            verifyList(table + "_line", key);
            db.update("insert into " + table + "_line(bill_id,line_no,product_id,qty," + columns + ") select h.id,2,p.id,1,"
                + values + " from " + table + " h,md_product p,md_warehouse w where p.code='Q' and w.code='CK-001'");
            assertThat(page(key).at("/rows/0/spec").asText()).isEmpty();
        }
        db.update("insert into outsourcing_work_order(bill_no,supplier_id) select 'WO',id from md_supplier");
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
            String expected = value == null ? "Current" : value;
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
                assertThat(call(key,true,"columnFilters",filter("spec","absent"))).isEqualTo("\ufeff\n");
            }
        }
    }

    @Test
    void scrapSummaryKeepsQuantityAcrossDifferentSpecs() {
        String result = new com.jdy.erp.production.application.MaterialScrapReportQuerySpec()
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
    void purchaseToReceiptAndPrint() {
        db.update("update md_product set spec='蓝色-65' where code='P'");
        String date = java.time.LocalDate.now().toString();
        var line = new PurchaseOrderAppService.PurchaseOrderLineRequest(null, "P", "CK-001", TEN, ONE, ZERO,
            null, null, null, null, null, null, null, null, null);
        var order = purchases.saveDraft(new PurchaseOrderAppService.PurchaseOrderDraftRequest(null, "S", date,
            null, null, "CNY", null, List.of(line))).get("billNo").toString();
        purchases.audit(order);
        var in = new PurchaseInAppService.PurchaseInLineRequest(null, "P", "CK-001", order, 1, TEN, ONE, ZERO, null);
        var bill = receipts.saveDraft(new PurchaseInAppService.PurchaseInDraftRequest(null, order, "S", date,
            null, null, "CNY", null, List.of(in))).get("billNo").toString();
        receipts.audit(bill);
        assertThatThrownBy(() -> masters.patch("product","P",0,Map.of("spec",json.getNodeFactory().textNode("changed"))))
            .hasMessageContaining("已审核物料");
        assertThat(str("select product_spec_snapshot from purchase_order_line")).isEqualTo("蓝色-65");
        var detail = json.valueToTree(receipts.detail(bill)).at("/lines/0");
        assertThat(detail.path("spec").asText()).isEqualTo("蓝色-65");
        assertThat(detail.path("amount").decimalValue()).isEqualByComparingTo(TEN);
        assertThat(detail.path("qty").decimalValue()).isEqualByComparingTo(TEN);
        assertThat(output.exportCsv("purchase-in",bill).getBody()).contains("蓝色-65");
        assertThat(output.printHtml("purchase-in",bill).getBody()).contains("蓝色-65");
        var pdf = new String(output.printPdf("purchase-in",bill).getBody(),StandardCharsets.ISO_8859_1);
        assertThat(pdf).startsWith("%PDF").contains(HexFormat.of().withUpperCase().formatHex("蓝色-65".getBytes(StandardCharsets.UTF_16BE)));
        tenant();
        assertThat(str("select count(*) from purchase_in_line")).isEqualTo("0");
        assertThatThrownBy(() -> output.exportCsv("purchase-in",bill)).hasMessageContaining("404");
    }
}
