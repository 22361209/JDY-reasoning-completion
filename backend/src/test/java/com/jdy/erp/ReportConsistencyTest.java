package com.jdy.erp;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.when;
import com.jdy.erp.system.api.ListStubController;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.test.web.servlet.MockMvc;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import com.jdy.erp.reports.api.ReportQueryController;
import com.jdy.erp.system.security.*;
import com.jdy.erp.system.tenant.*;
import java.math.BigDecimal;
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
class ReportConsistencyTest {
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

    final String user = "reports_" + UUID.randomUUID();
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
        var name = "reports_" + UUID.randomUUID().toString().replace("-", "").substring(0, 16);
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


    @Autowired ReportQueryController reports;
    @Autowired ListStubController lists;
    static final List<String> KEYS = List.of("sales-detail", "sales-summary", "sales-order-tracking",
        "inventory-movement-detail", "purchase-summary-report", "inventory-query-list", "stock-alert-list");
    final ObjectMapper json = new ObjectMapper();
    MockMvc mvc;

    String call(String key, boolean csv, int expected, String... params) throws Exception {
        if (mvc == null) mvc = MockMvcBuilders.standaloneSetup(reports, lists).build();
        boolean list = key.endsWith("-list") || key.endsWith("-report");
        var request = get((list ? "/api/lists/" : "/api/reports/") + key + (csv ? "/export.csv" : ""));
        request.sessionAttr(CurrentSessionService.SESSION_USERNAME, user);
        var supplied = new HashSet<String>();
        for (int i = 0; i < params.length; i += 2) supplied.add(params[i]);
        if (!list && !supplied.contains("dateFrom")) request.param("dateFrom", "2001-01-01");
        if (!list && !supplied.contains("dateTo")) request.param("dateTo", "2099-12-31");
        if (key.equals("sales-summary") && !supplied.contains("dimension")) request.param("dimension", "PRODUCT_UNIT");
        for (int i = 0; i < params.length; i += 2) request.param(params[i], params[i+1]);
        var result = mvc.perform(request).andReturn();
        assertThat(result.getResponse().getStatus()).as("%s %s %s", key, Arrays.toString(params),
            result.getResolvedException()).isEqualTo(expected);
        return result.getResponse().getContentAsString(java.nio.charset.StandardCharsets.UTF_8);
    }

    JsonNode page(String key, String... params) throws Exception {
        return json.readTree(call(key, false, 200, params));
    }

    String filter(String key, String value) throws Exception {
        return json.writeValueAsString(Map.of(key, Map.of("operator","等于","value",value)));
    }

    String condition(String key, String operator, String value) throws Exception {
        return json.writeValueAsString(Map.of(key, Map.of("operator", operator, "value", value)));
    }

    @Test
    void typedComparisonsAndAliases() throws Exception {
        facts();
        for (var key : List.of("sales-detail", "purchase-summary-report")) {
            var field = key.equals("sales-detail") ? "qty" : "orderQty";
            var equal = condition(field, "equals", "2.00");
            assertThat(page(key,"columnFilters", equal).path("total").asInt()).isEqualTo(key.equals("sales-detail") ? 55 : 56);
            assertThat(page(key,"columnFilters", condition(field,"not_equals","2.00")).path("total").asInt()).isZero();
            for (boolean csv : List.of(false, true)) {
                call(key,csv,400,"columnFilters",filter(field,"2x"));
                call(key,csv,400,"columnFilters",condition(field,"not_equals","NaN"));
            }
        }
        for (var key : KEYS) {
            var filled = page(key,"columnFilters",condition("unit","is_not_empty",""));
            assertThat(filled.path("total").asInt()).as(key).isPositive();
            assertThat(page(key,"columnFilters",condition("unit","is_empty","")).path("total").asInt()).isZero();
        }
        call("sales-detail",false,400,"dateFrom","2026-02-29");
        call("sales-detail",false,400,"columnFilters",filter("billDate","2026-02-29"));
        call("sales-order-tracking",true,400,"columnFilters",condition("planDeliveryDate","not_equals","2026-04-31"));
        assertThat(page("sales-detail","columnFilters",filter("billDate",str("select current_date::text")))
            .path("total").asInt()).isEqualTo(55);
        assertThat(page("sales-detail","columnFilters",condition("qty","contains","x")).path("total").asInt()).isZero();
        var customer = page("sales-summary","dimension","CUSTOMER");
        assertThat(customer.path("total").asInt()).isOne();
        assertThat(customer.path("rows").get(0).get("specification").isNull()).isTrue();
        assertThat(page("sales-summary","dimension","PRODUCT_UNIT").path("total").asInt()).isEqualTo(55);
    }

    @Test
    void postingTimeRoundTrip() throws Exception {
        facts();
        String key = "inventory-movement-detail";
        for (var sql : List.of("UPDATE inv_stock_txn SET amount=0", "DELETE FROM inv_stock_txn",
                "UPDATE inv_stock_txn SET source_bill_type='OTHER'")) {
            assertThatThrownBy(() -> db.update(sql + " WHERE source_bill_no='Z00001'"))
                .hasMessageContaining("Purchase stock history is immutable");
        }
        for (var alias:List.of("purchase_in"," PURCHASE_IN:CGRK0001 ","purchase_return:old")) {
            var insert="""
                INSERT INTO inv_stock_txn(id,product_id,warehouse_id,qty_delta,txn_type,source_bill_type,
                    source_bill_id,trace_quality,posting_action,unit_cost,amount,source_bill_no)
                SELECT ?::uuid,product_id,warehouse_id,-1,'OUT',?,gen_random_uuid(),'LEGACY','AUDIT',NULL,0,'ALIAS'
                FROM inv_stock_txn WHERE source_bill_no='Z00001'
                """;
            var aliasId=java.util.UUID.randomUUID();
            assertThat(db.update(insert,aliasId,alias)).isOne();
            assertThatThrownBy(()->db.update("update inv_stock_txn set source_bill_type='OTHER' where id=?",aliasId))
                .hasMessageContaining("immutable");
            assertThatThrownBy(()->db.update("delete from inv_stock_txn where id=?",aliasId)).hasMessageContaining("immutable");
            assertThatThrownBy(()->db.update(insert.replace("NULL,0,","NULL,NULL,"),java.util.UUID.randomUUID(),alias))
                .hasMessageContaining("quantity-only");
        }
        for (var cost : List.of("0,null", "null,1","null,null","0,0")) {
            assertThatThrownBy(() -> db.update("""
                INSERT INTO inv_stock_txn(product_id,warehouse_id,qty_delta,txn_type,source_bill_type,
                    source_bill_id,trace_quality,posting_action,unit_cost,amount)
                SELECT product_id,warehouse_id,-1,'OUT','PURCHASE_RETURN',gen_random_uuid(),'LEGACY','AUDIT',
                """ + cost + " FROM inv_stock_txn WHERE source_bill_no='Z00001'"))
                .hasMessageContaining("quantity-only");
        }
        var row = page(key,"sourceBillNo","Z00001").path("rows").get(0);
        var display = row.path("occurredAt").asText();
        assertThat(display).isEqualTo("2024-01-02 00:23:45");
        for (var input : List.of(display, "2024-01-01T16:23:45.987654Z","2024-01-02T00:23:45+08:00",
                "2024-01-02T00:23:45.001")) {
            var result = page(key,"columnFilters",filter("occurredAt",input));
            assertThat(result.path("total").asInt()).as(input).isOne();
            assertThat(result.path("rows").get(0).path("id")).isEqualTo(row.path("id"));
        }
        var csv = call(key,true,200,"columnFilters",filter("occurredAt",display));
        assertThat(csv).contains("记账时间",display);
        assertThat(csv.lines().count()).isEqualTo(2);
        call(key,false,400,"columnFilters",filter("occurredAt","2024-02-30 01:02:03"));
        call(key,true,400,"columnFilters",filter("occurredAt","2024-01-02 28:00:00"));
    }

    void products(int count) {
        db.update("""
            INSERT INTO md_product(code, name, spec, unit, unit_id, product_category_id, is_purchase, is_sale, audit_status)
            SELECT 'Z'||lpad(n::text,5,'0'), '同名', CASE WHEN n=55 THEN 'Last%_!' ELSE '批量' END,
                   CASE WHEN n=2 THEN 'KG' ELSE 'PCS' END, unit_id, product_category_id, true, true, 'AUDITED'
            FROM md_product CROSS JOIN generate_series(1,?) n WHERE code='P'
            """, count);
        db.update("""
            INSERT INTO inv_stock_balance(product_id,warehouse_id,qty_on_hand,qty_available)
            SELECT p.id,w.id,2.125,2.125 FROM md_product p, md_warehouse w
            WHERE p.code LIKE 'Z%' AND w.code='CK-001'
            """);
        db.update("""
            INSERT INTO inv_safety_stock_setting(product_id,warehouse_id,safety_qty)
            SELECT p.id,w.id,20 FROM md_product p, md_warehouse w WHERE p.code LIKE 'Z%' AND w.code='CK-001'
            """);
    }

    void facts() {
        facts(55);
    }

    void facts(int count) {
        products(count);
        db.update("""
            INSERT INTO inv_stock_txn( product_id, warehouse_id, qty_delta, txn_type,
                source_bill_type,source_bill_id,source_bill_no,trace_quality,posting_action,amount,occurred_at)
            SELECT p.id,warehouse_id,2.125,'IN','PURCHASE_IN',gen_random_uuid(),p.code,'LEGACY','AUDIT',0,
                CASE WHEN p.code='Z00001' THEN '2024-01-01 16:23:45.987654+00'::timestamptz ELSE now() END
            FROM inv_stock_balance b JOIN md_product p ON b.product_id=p.id WHERE p.code LIKE 'Z%'
            """);
        for (var table : List.of("sales_order", "sales_out")) {
            db.update("INSERT INTO " + table + "(bill_no,customer_id,bill_date,status,currency) "
                + "SELECT 'SO',id,current_date,'AUDITED','CNY' FROM md_customer WHERE code='C'");
            var fk = table.equals("sales_out") ? "bill_id" : "order_id";
            db.update("INSERT INTO " + table + "_line(" + fk + ",line_no,product_id,warehouse_id,qty,unit_price,amount,price_tax_total) "
                + "SELECT h.id,row_number() OVER(ORDER BY p.code),p.id,w.id,2,5,10,10 FROM " + table
                + " h, md_product p, md_warehouse w WHERE p.code LIKE 'Z%' AND w.code='CK-001'");
        }
        db.update("""
            INSERT INTO purchase_order(bill_no,supplier_id,bill_date,status,currency)
            SELECT x,id,current_date,'AUDITED',x FROM md_supplier CROSS JOIN unnest(array['CNY','USD']) x WHERE code='S'
            """);
        db.update("""
            INSERT INTO purchase_order_line(order_id,line_no,product_id,warehouse_id,qty,unit_price,amount,price_tax_total)
            SELECT h.id,row_number() OVER(PARTITION BY h.id ORDER BY p.code),p.id,w.id,2,5,10,10
            FROM purchase_order h, md_product p, md_warehouse w WHERE p.code LIKE 'Z%' AND w.code='CK-001'
              AND (h.currency='CNY' OR p.code='Z00001')
            """);
    }

    @Test
    void tradeSummaryFields() throws Exception {
        facts(1);
        for (var field : List.of("knownBaseAmount","knownBaseNetAmount","knownBaseTaxAmount","missingFxCount"))
            page("sales-summary","columnFilters",condition(field,"equals","1"));
        var csv = call("purchase-summary-report",true,200);
        assertThat(csv).contains("已知本位币净采购含税金额","对方物料编码","汇率").doesNotContain("已知本位币净采购金额");
    }

    @Test
    void sevenReports() throws Exception {
        facts();
        for (var key : KEYS) {
            String field = key.startsWith("sales") ? "specification" : key.endsWith("-detail") ? "productSpec" : "spec";
            String sort = key.equals("inventory-query-list") ? "code" : "productCode";
            var first = page(key,"pageSize","20","sortField",sort);
            assertThat(first.path("total").asInt()).as(key).isGreaterThan(40);
            assertThat(first.path("rows").toString()).doesNotContain("Last%_!");
            var last = page(key,"page","3","pageSize","20","sortField",sort);
            assertThat(last.path("rows").toString()).as(key).contains("Last%_!");
            var beyond = page(key,"page","99","pageSize","20");
            assertThat(beyond.path("rows").size()).isZero();
            assertThat(beyond.path("total")).isEqualTo(first.path("total"));
            assertThat(beyond.path("totals")).isEqualTo(first.path("totals"));
            String match = filter(field, " last%_! ");
            var filtered = page(key,"columnFilters",match);
            assertThat(filtered.path("total").asInt()).as(key).isOne();
            assertThat(filtered.path("page").asInt()).isOne();
            assertThat(filtered.path("rows").get(0).path(field).asText()).isEqualTo("Last%_!");
            assertThat(page(key,"keyword","Last%_!").path("total").asInt()).as(key).isOne();
            var csv = call(key,true,200,"columnFilters",match);
            assertThat(csv.lines().count()).isEqualTo(2);
            assertThat(csv).contains("Last%_!");
            var full = call(key,true,200,"sortField",sort,"pageSize","20");
            assertThat(full.lines().count()).as(key).isEqualTo(first.path("total").asInt()+1);
            assertThat(full.lines().toList().getLast()).contains("Last%_!");
            var empty = filter(field,"无此记录");
            var none = page(key,"columnFilters",empty);
            assertThat(none.path("total").asInt()).isZero();
            assertThat(none.path("totals").size()).isZero();
            assertThat(call(key,true,200,"columnFilters",empty).stripTrailing()).contains("规格").doesNotContain("__jdy", "\n");
        }
        assertThat(page("inventory-movement-detail","columnFilters",filter("traceQuality","历史流水"))
            .path("total").asInt()).isEqualTo(55);
        assertThat(page("inventory-movement-detail","columnFilters",filter("qtyOnHandAfter","历史结存不可精确还原"))
            .path("total").asInt()).isEqualTo(55);
        assertThat(page("stock-alert-list","columnFilters",filter("status","低于安全库存")).path("total").asInt()).isEqualTo(55);
        assertThat(page("sales-order-tracking","columnFilters",filter("executionStatus","未执行"))
            .path("total").asInt()).isEqualTo(55);
        var mixed = "{\"available\":{\"operator\":\"等于\",\"value\":\"2.125\"},"
            + "\"spec\":{\"operator\":\"包含\",\"value\":\"%_!\"}}";
        assertThat(page("inventory-query-list","columnFilters",mixed).path("total").asInt()).isOne();
        tenant();
        products(1);
        for (var key : KEYS) assertThat(page(key,"keyword","Last%_!").path("total").asInt()).isZero();
    }

    @Test
    void validationAndPermissions() throws Exception {
        for (var key : KEYS) {
            for (boolean csv : List.of(false,true)) {
                for (var invalid : List.of("{", "null", "{}{}", "{\"id\":{\"operator\":\"为空\",\"value\":\"\"}}",
                    "{\"unit\":{\"operator\":\"bad\",\"value\":\"x\"}}",
                    "{\"unit\":{\"operator\":\"等于\",\"value\":\"x\",\"value\":\"y\"}}",
                    "{\"unit\":{\"operator\":\"为空\",\"value\":\"\"},\"unit\":{\"operator\":\"为空\",\"value\":\"\"}}")) {
                    call(key,csv,400,"columnFilters",invalid);
                }
                call(key,csv,400,"columnFilters","{}","columnFilters","{}");
                call(key,csv,400,"tenantId","other");
                call(key,csv,400,"sortField","unknown");
                call(key,csv,400,"sortField","unit","sortOrder","bad");
                call(key,csv,400,"dateFrom","2026-02-31");
            }
        }
        page("material-scrap-summary");
        page("task-track-report");
        when(session.currentRoleCode()).thenReturn("NO_REPORTS");
        for (var key : KEYS) {
            call(key,false,403);
            call(key,true,403);
        }
        for (var key : List.of("receivable-detail","receivable-summary","payable-detail","payable-summary")) {
            call(key,false,410);
            call(key,true,410);
        }
    }

    @Test
    void boundedExports() throws Exception {
        facts(20001);
        db.update("DELETE FROM purchase_order_line WHERE order_id=(SELECT id FROM purchase_order WHERE currency='USD')");
        db.update("DELETE FROM inv_stock_balance WHERE product_id IN (SELECT id FROM md_product WHERE code IN ('P','Q','R'))");
        for (var key : KEYS) call(key,true,413);
        for (var key : List.of("inventory-query-list","stock-alert-list","purchase-summary-report")) {
            String csv = call(key,true,200,"columnFilters",filter("spec","批量"));
            assertThat(csv.lines().count()).isEqualTo(20001);
        }
    }

    BigDecimal total(JsonNode result, String group, String name, String field) {
        for (var row : result.path("totals")) {
            if (row.path(group).asText().equals(name)) return new BigDecimal(row.get(field).asText());
        }
        throw new AssertionError(result.path("totals"));
    }

    @Test
    void purchaseCurrencyUnitAndReview() throws Exception {
        facts();
        db.update("""
            INSERT INTO purchase_in(bill_no,supplier_id,bill_date,currency,status)
            SELECT 'IN',id,current_date,'USD','AUDITED' FROM md_supplier WHERE code='S'
            """);
        db.update("""
            INSERT INTO purchase_in_line(bill_id,line_no,product_id,warehouse_id,qty,unit_price,amount,
                price_tax_total,source_order_no,source_line_no)
            SELECT h.id,1,p.id,w.id,2,5,10,11,'USD',1 FROM purchase_in h,md_product p,md_warehouse w
            WHERE p.code='Z00001' AND w.code='CK-001'
            """);
        db.update("""
            INSERT INTO purchase_return(bill_no,supplier_id,bill_date,status)
            SELECT 'RET',id,current_date,'AUDITED' FROM md_supplier WHERE code='S'
            """);
        db.update("""
            INSERT INTO purchase_return_line(bill_id,line_no,product_id,warehouse_id,qty,unit_price,amount,
                price_tax_total,source_in_no,source_line_no)
            SELECT h.id,1,p.id,w.id,1,5,5,5.5,'IN',1 FROM purchase_return h,md_product p,md_warehouse w
            WHERE p.code='Z00001' AND w.code='CK-001'
            """);
        var result = page("purchase-summary-report","pageSize","20","page","2");
        assertThat(result.path("totals").size()).isEqualTo(4);
        for (var currency : List.of("USD","CNY")) {
            assertThat(total(result,"currency",currency,"orderAmount")).isEqualByComparingTo(
                db.queryForObject("select sum(amount) from purchase_order_line l join purchase_order o on o.id=l.order_id where currency=?",
                    BigDecimal.class,currency));
        }
        assertThat(total(result,"currency","USD","netPurchaseAmount")).isEqualByComparingTo("5.5");
        assertThat(total(result,"unit","PCS","orderQty")).isEqualByComparingTo("110");
        assertThat(total(result,"unit","KG","orderQty")).isEqualByComparingTo("2");
        assertThat(total(result,"unit","PCS","pendingReviewQty")).isEqualByComparingTo("1");
        db.update("UPDATE purchase_order_line SET product_unit_snapshot='箱' WHERE line_no=3");
        var historical = page("purchase-summary-report","columnFilters",filter("unit","箱"));
        assertThat(total(historical,"unit","箱","orderQty")).isEqualByComparingTo("2");
        db.update("update purchase_in set exchange_rate=7,fx_status='KNOWN',base_amount=77");
        db.update("update purchase_in_line set currency_code='USD',exchange_rate=7,fx_status='KNOWN',base_amount=77");
        var selected = page("purchase-summary-report","columnFilters",filter("currency","USD"));
        assertThat(total(selected,"currency","USD","filteredKnownBaseNetPurchaseAmount")).isEqualByComparingTo("77");
        assertThat(total(selected,"currency","USD","filteredMissingFxCount")).isEqualByComparingTo("2");
        assertThat(selected.path("totals").size()).isEqualTo(2);
        assertThat(total(selected,"unit","PCS","pendingReviewQty")).isEqualByComparingTo("1");
        assertThat(page("purchase-summary-report","columnFilters",condition("knownBaseAmount","equals","77.00"))
            .path("total").asInt()).isOne();
        db.update("UPDATE purchase_return_line SET source_in_no='MISSING' WHERE source_in_no='IN'");
        var missing = page("purchase-summary-report");
        assertThat(total(missing,"currency","来源币种缺失","netPurchaseAmount")).isEqualByComparingTo("-5.5");
        assertThat(total(missing,"currency","USD","netPurchaseAmount")).isEqualByComparingTo("11");
        assertThat(total(missing,"currency","CNY","netPurchaseAmount")).isEqualByComparingTo("0");
        db.update("UPDATE purchase_return_line SET source_in_no='IN'");
        db.update("INSERT INTO purchase_in(bill_no,supplier_id,bill_date,currency,status) SELECT 'ALT',supplier_id,current_date,'EUR','AUDITED' FROM purchase_in");
        db.update("""
            INSERT INTO purchase_in_line(bill_id,line_no,product_id,warehouse_id,qty,unit_price,amount,price_tax_total)
            SELECT h.id,1,l.product_id,l.warehouse_id,1,5,5,5.5 FROM purchase_in h,purchase_return_line l WHERE h.bill_no='ALT'
            """);
        db.update("""
            INSERT INTO purchase_return_line(bill_id,line_no,product_id,warehouse_id,qty,unit_price,amount,price_tax_total,source_in_no,source_line_no)
            SELECT bill_id,2,product_id,warehouse_id,1,5,5,5.5,'ALT',1 FROM purchase_return_line
            """);
        var mixed = page("purchase-summary-report","columnFilters",filter("currency","来源币种缺失"));
        assertThat(mixed.path("total").asInt()).isOne();
        assertThat(total(mixed,"currency","来源币种缺失","netPurchaseAmount")).isEqualByComparingTo("-11");
    }

    @Test
    void signedSalesAndAggregateFilters() throws Exception {
        facts();
        db.update("UPDATE sales_out SET status='RED_REVERSED'");
        db.update("""
            INSERT INTO sales_return(bill_no,customer_id,bill_date,status,currency)
            SELECT 'RET',id,current_date,'AUDITED','CNY' FROM md_customer WHERE code='C'
            """);
        db.update("""
            INSERT INTO sales_return_line(bill_id,line_no,source_out_line_id,source_out_no,source_line_no,product_id,
                product_code_snapshot,product_name_snapshot,product_spec_snapshot,warehouse_id,qty,unit_price,amount,price_tax_total)
            SELECT r.id,1,l.id,'SO',1,l.product_id,'Z00001','同名','退货规格',l.warehouse_id,1,5,5,5
            FROM sales_return r,sales_out_line l WHERE l.line_no=1
            """);
        db.update("UPDATE sales_out_line SET product_spec_snapshot='' WHERE line_no=2");
        var expected = db.queryForObject("select (select sum(amount) from sales_out_line)-(select sum(amount) from sales_return_line)",BigDecimal.class);
        for (var key : List.of("sales-detail","sales-summary")) {
            assertThat(total(page(key,"pageSize","20"),"currency","CNY","amount")).isEqualByComparingTo(expected);
        }
        assertThat(page("sales-detail").at("/rows/0").has("exchangeRate")).isTrue();
        for (var key:List.of("knownBaseNetAmount","knownBaseTaxAmount","partnerMaterialCode","partnerMaterialName"))
            assertThat(page("sales-detail").at("/rows/0").has(key)).as(key).isTrue();
        assertThat(total(page("sales-detail"),"currency","CNY","missingFxCount")).isPositive();
        assertThat(page("sales-detail").at("/totals/0/filteredBaseAmount").isNull()).isTrue();
        var match = filter("specification","多规格");
        var result = page("sales-summary","columnFilters",match);
        assertThat(result.path("total").asInt()).isOne();
        assertThat(total(result,"currency","CNY","amount")).isEqualByComparingTo("5");
        assertThat(call("sales-summary",true,200,"columnFilters",match)).contains("多规格");
        var blank = "{\"specification\":{\"operator\":\"为空\",\"value\":\"\"}}";
        assertThat(page("sales-detail","columnFilters",blank).path("total").asInt()).isOne();
        var movement = page("inventory-movement-detail","pageSize","20");
        assertThat(total(movement,"productCode","Z00055","inboundQty")).isEqualByComparingTo("2.125");
    }
}
