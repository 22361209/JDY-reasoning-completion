package com.bld.erp;

import com.bld.erp.system.security.OpenAccess;
import com.bld.erp.system.tenant.TenantContext;
import com.fasterxml.jackson.databind.*;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.*;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.server.ResponseStatusException;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;

class OpenApiHttpTest extends HttpSecurityFixture {
    private static final String API=OpenAccess.ROOT+"/", ADMIN="/api/system/api-tokens";
    private final ObjectMapper json=new ObjectMapper();
    private final String code="OPEN"+UUID.randomUUID().toString().substring(0,8).toUpperCase(Locale.ROOT);
    private JdbcTemplate raw;
    private UUID role;
    private String bearer;

    @BeforeEach void isolate() throws Exception {
        mvc=MockMvcBuilders.webAppContextSetup(context).apply(springSecurity()).build();
        var target=NativeFixture.create(lifecycle,platform,owner,code);
        id=target.get("id").toString();
        raw=new JdbcTemplate(new DriverManagerDataSource(NativeFixture.tenantUrl(target.get("databaseName").toString()),
            System.getenv("BLD_MAINTENANCE_DB_USERNAME"),System.getenv("BLD_MAINTENANCE_DB_PASSWORD")));
        raw.update("UPDATE tenant_runtime_state SET initialized=true");
        platform.update("UPDATE sys_account_set SET initialized=true WHERE id=?::uuid",id);
        raw.update("UPDATE md_product SET enabled=true,is_sale=true,is_purchase=true,audit_status='AUDITED' WHERE code='CP-001'");
        raw.update("UPDATE md_warehouse SET enabled=true,audit_status='AUDITED' WHERE code='CK-001'");
        raw.update("INSERT INTO md_customer(code,name,audit_status) VALUES('C416','接口客户','AUDITED')");
        role=platform.queryForObject("INSERT INTO sys_role(code,name) VALUES (?,?) RETURNING id",UUID.class,code,code);
        var scopes=List.of("sales.order.read",OpenAccess.SALES,"purchase.order.read",OpenAccess.PURCHASE,
            "master.customerMaterialPrice.read","sales.out.read","master.product.read",
            "inventory.stock.view","production.task.read");
        for (String scope:scopes) platform.update(
            "INSERT INTO sys_permission(role_id,permission_code,enabled) VALUES (?,?,true)",role,scope);
        var issued=call(post(ADMIN).session(session).contentType("application/json").content(json.writeValueAsBytes(
            Map.of("name",code,"roleCode",code,"accountSetId",id,"scopes",scopes,"allowWriteDraft",true))),200);
        bearer="Bearer "+issued.required("token").asText();
    }

    @AfterEach void clean() {
        if(role==null) return;
        platform.update("DELETE FROM sys_api_token WHERE role_code=? AND account_set_id=?::uuid",code,id);
        platform.update("DELETE FROM sys_permission WHERE role_id=?",role);
        platform.update("DELETE FROM sys_role WHERE id=?",role);
    }

    private JsonNode call(MockHttpServletRequestBuilder request,int expected) throws Exception {
        var result=mvc.perform(request).andReturn();
        assertThat(OpenAccess.get(result.getRequest())).isNull();
        assertThat(TenantContext.current()).isEmpty();
        var response=result.getResponse();
        assertThat(response.getStatus()).isEqualTo(expected);
        return json.readTree(response.getContentAsByteArray());
    }

    @Test void bearerNeverInheritsCookieAndRechecksGrants() throws Exception {
        assertThat(call(get(API+"whoami").session(session).header("Authorization",bearer),200)
            .path("accountCode").asText()).isEqualTo(code);
        call(get(ADMIN).session(session),200);
        call(get(API+"openapi.json").session(session),200);
        for (var path:List.of("stock","whoami","materials","prices/history")) {
            assertThat(call(get(API+path).session(session),401).path("status").asInt()).isEqualTo(401);
        }
        call(post(API+"drafts/sales-orders").session(session),401);
        call(get(ADMIN).session(session).header("Authorization",bearer),403);
        call(get(API+"whoami").session(session).header("Authorization","Bearer invalid"),401);
        call(get(API+"whoami").header("Authorization",bearer).header(HEADER,UUID.randomUUID()),403);
        var traversal=mvc.perform(get(java.net.URI.create(API+"../system/users")).session(session)
            .header("Authorization",bearer)).andReturn();
        assertThat(traversal.getResponse().getStatus()).isIn(400,403);
        assertThat(OpenAccess.get(traversal.getRequest())).isNull();
        var denied=call(get(API+"prices/history").param("partnerType","supplier").header("Authorization",bearer),403);
        assertThat(denied.size()).isEqualTo(2);
        assertThat(denied.path("status").asInt()).isEqualTo(403);
        call(get(API+"materials").header("Authorization",bearer),200);
        platform.update("UPDATE sys_permission SET enabled=false WHERE role_id=? AND permission_code='master.product.read'",role);
        call(get(API+"materials").header("Authorization",bearer).session(session),403);
        call(get(ADMIN).session(session),200);
    }

    @Test void ordinaryAccountCannotManageKeys() throws Exception {
        var user=platform.queryForObject("""
            INSERT INTO sys_user(username,display_name,password_hash)
            SELECT ?,?,password_hash FROM sys_user WHERE username=? RETURNING id
            """,UUID.class,code,code,owner);
        try {
            platform.update("INSERT INTO sys_user_role(user_id,role_id) VALUES (?,?)",user,role);
            platform.update("""
                INSERT INTO sys_user_account_set(user_id,account_set_id,role_id,role_code,is_default)
                VALUES (?,?::uuid,?,'MEMBER',true)
                """,user,id,role);
            var login=mvc.perform(post("/api/system/login").contentType("application/json").content(json.writeValueAsBytes(
                Map.of("username",code,"password",System.getenv("BLD_BOOTSTRAP_PASSWORD"),"accountSetCode",code)))).andReturn();
            assertThat(login.getResponse().getStatus()).isEqualTo(200);
            var ordinary=(MockHttpSession)login.getRequest().getSession(false);
            call(get(ADMIN).session(ordinary).header(HEADER,id),403);
            mvc.perform(post("/api/system/logout").session(ordinary));
        } finally {
            platform.update("DELETE FROM sys_user_account_set WHERE user_id=?",user);
            platform.update("DELETE FROM sys_user_role WHERE user_id=?",user);
            platform.update("DELETE FROM sys_user WHERE id=?",user);
        }
    }

    @Test void minuteLimitAndVersionedRevocation() throws Exception {
        var issued=call(post(ADMIN).session(session).contentType("application/json").content(json.writeValueAsBytes(
            Map.of("name",code+"-limit","roleCode",code,"accountSetId",id,"scopes",List.of("master.product.read"),
                "allowWriteDraft",false,"rateLimitPerMin",1))),200);
        var tokenId=issued.required("id").asText();
        var auth="Bearer "+issued.required("token").asText();
        call(post(ADMIN+"/revoke").session(session).contentType("application/json")
            .content(json.writeValueAsBytes(Map.of("id",tokenId,"expectedVersion",1))),409);
        call(get(API+"whoami").header("Authorization",auth),200);
        String bucket="SELECT date_trunc('minute',last_used_at) FROM sys_api_token WHERE id=?::uuid";
        var first=platform.queryForObject(bucket,java.sql.Timestamp.class,tokenId);
        var limited=mvc.perform(get(API+"whoami").header("Authorization",auth)).andReturn().getResponse();
        if (limited.getStatus()==200) {
            // Allow a second success only if PostgreSQL actually crossed a minute boundary.
            assertThat(platform.queryForObject(bucket,java.sql.Timestamp.class,tokenId)).isAfter(first);
            limited=mvc.perform(get(API+"whoami").header("Authorization",auth)).andReturn().getResponse();
        }
        assertThat(limited.getStatus()).isEqualTo(429);
        assertThat(Integer.parseInt(limited.getHeader("Retry-After"))).isBetween(1,60);
        assertThat(limited.getHeader("Cache-Control")).isEqualTo("no-store");
        assertThat(limited.getContentType()).isEqualTo("application/json;charset=UTF-8");
        assertThat(json.readTree(limited.getContentAsByteArray()))
            .isEqualTo(json.createObjectNode().put("status",429).put("message","请求过于频繁，请稍后再试"));
        call(post(ADMIN+"/revoke").session(session).contentType("application/json")
            .content(json.writeValueAsBytes(Map.of("id",tokenId,"expectedVersion",0))),200);
        call(get(API+"whoami").header("Authorization",auth),401);
    }

    private JsonNode draft(String type,String key,String price,int status) throws Exception {
        String body="""
            {"partnerCode":"C416","lines":[{"productCode":"CP-001","warehouseCode":"CK-001",
            "qty":1,"unitPrice":%s,"taxRate":0}]}
            """.formatted(price);
        return call(post(API+"drafts/"+type+"-orders").header("Authorization",bearer)
            .header("X-Idempotency-Key",key).contentType("application/json").content(body),status);
    }

    @Test void tokenWideReceiptSerializesConcurrentOrders() throws Exception {
        var start=new CyclicBarrier(2);
        try (var pool=Executors.newFixedThreadPool(2)) {
            Callable<JsonNode> create=()->{
                start.await(5,TimeUnit.SECONDS);
                return draft("sales","same","10",200);
            };
            var a=pool.submit(create);
            var b=pool.submit(create);
            var first=a.get(30,TimeUnit.SECONDS);
            var second=b.get(30,TimeUnit.SECONDS);
            assertThat(first.required("billNo")).isEqualTo(second.required("billNo"));
            assertThat(first.required("replayed")).isNotEqualTo(second.required("replayed"));
        }
        assertThat(draft("sales","same","10.00",200).required("replayed").asBoolean()).isTrue();
        draft("sales","same","10.01",409);
        draft("purchase","same","10",409);
        assertThat(raw.queryForObject("SELECT count(*) FROM sales_order WHERE status='DRAFT'",Integer.class)).isOne();
        assertThat(raw.queryForObject("SELECT count(*) FROM collab_task WHERE summary_params->>'source'='OPEN_API'",Integer.class)).isOne();
    }

    @Test void purchaseDraftHasSystemReview() throws Exception {
        raw.update("INSERT INTO md_supplier(code,name,audit_status) VALUES('C416','接口供应商','AUDITED')");
        var order=draft("purchase","purchase-only","10",200);
        assertThat(order.required("status").asText()).isEqualTo("DRAFT");
        assertThat(order.required("replayed").asBoolean()).isFalse();
        var task=raw.queryForObject("""
            SELECT t.id FROM purchase_order p JOIN collab_task t ON t.doc_id=p.id
            WHERE p.bill_no=? AND p.status='DRAFT' AND t.doc_type='purchaseOrder' AND t.intent='AUDIT'
                AND t.status='OPEN' AND t.summary_params->>'source'='OPEN_API'
            """,UUID.class,order.required("billNo").asText());
        var detail=call(get("/api/collaboration/tasks/"+task).session(loginAccount(code)).header(HEADER,id),200);
        assertThat(detail.required("issuerDisplayName").isNull()).isTrue();
    }

    @Test void afterTaskInsertFailureRollsBackBothAndAllowsRetry() throws Exception {
        doThrow(new ResponseStatusException(HttpStatus.CONFLICT,"模拟待办审计失败")).doCallRealMethod()
            .when(audit).logCurrent(argThat(command->command!=null && "TASK_CREATE".equals(command.action())));
        draft("sales","rollback","10",409);
        assertThat(raw.queryForObject("SELECT count(*) FROM collab_task WHERE dedup_key LIKE 'api/%'",Integer.class)).isZero();
        assertThat(raw.queryForObject("SELECT count(*) FROM sales_order",Integer.class)).isZero();
        assertThat(draft("sales","rollback","10",200).required("replayed").asBoolean()).isFalse();
    }

    @Test void redReversalRemovesOnlyAuditedTradeFromHistory() throws Exception {
        raw.update("""
            INSERT INTO sales_out(bill_no,customer_id,bill_date,status,currency,exchange_rate,fx_status)
            SELECT 'O416',id,current_date,'AUDITED','CNY',1,'KNOWN' FROM md_customer WHERE code='C416'
            """);
        raw.update("""
            INSERT INTO sales_out_line(bill_id,line_no,product_id,warehouse_id,qty,unit_price,amount,tax_rate,
                price_tax_total,currency_code,exchange_rate,fx_status)
            SELECT h.id,1,p.id,w.id,1,10,10,0,10,'CNY',1,'KNOWN' FROM sales_out h,md_product p,md_warehouse w
            WHERE h.bill_no='O416' AND p.code='CP-001' AND w.code='CK-001'
            """);
        raw.update("""
            INSERT INTO sales_out(bill_no,bill_date,customer_id,status,red_source_bill_id)
            SELECT 'R416',current_date,customer_id,'DRAFT',id FROM sales_out WHERE bill_no='O416'
            """);
        assertThat(prices().size()).isOne();
        raw.update("UPDATE sales_out SET status='AUDITED' WHERE bill_no='R416'");
        assertThat(prices().size()).isZero();
    }

    private JsonNode read(String route,String... params) throws Exception {
        var request=get(API+route).header("Authorization",bearer);
        for (int i=0;i<params.length;i+=2) request.param(params[i],params[i+1]);
        return call(request,200);
    }

    private static void number(JsonNode data,String pointer,String expected) {
        var value=data.at(pointer);
        assertThat(value.isNumber()).as(pointer).isTrue();
        assertThat(value.decimalValue()).as(pointer).isEqualByComparingTo(expected);
    }

    private void orders() {
        raw.update("UPDATE md_product SET spec='ZX-527' WHERE code='CP-001'");
        raw.update("INSERT INTO md_warehouse(code,name,audit_status) VALUES ('W527','二仓','AUDITED')");
        raw.update("INSERT INTO md_supplier(code,name,audit_status) VALUES('SUP527','供应商527','AUDITED')");
        raw.update("""
            INSERT INTO sales_order(bill_no,customer_id,bill_date,status,close_status,total_amount)
            SELECT x.n,c.id,date '2026-05-01',x.state,x.closing,200 FROM md_customer c CROSS JOIN
                (VALUES ('S527','AUDITED','OPEN'),('CLOSED','AUDITED','CLOSED'),('D','DRAFT','OPEN'),
                    ('V','VOID','OPEN'),('LC','AUDITED','OPEN')) x(n,state,closing) WHERE c.code='C416'
            """);
        raw.update("""
            INSERT INTO sales_order_line(order_id,line_no,product_id,warehouse_id,qty,shipped_qty,unit_price,
                amount,plan_delivery_date,line_closed,line_close_status)
            SELECT h.id,1,p.id,w.id,20,3,10,200,date '2026-05-02',h.bill_no='LC',
                CASE WHEN h.bill_no='LC' THEN 'CLOSED' ELSE 'OPEN' END
            FROM sales_order h,md_product p,md_warehouse w WHERE p.code='CP-001' AND w.code='CK-001'
            """);
        raw.update("""
            INSERT INTO sales_order_line(order_id,line_no,product_id,warehouse_id,qty,unit_price,amount,plan_delivery_date)
            SELECT h.id,2,p.id,w.id,4,10,40,date '2026-05-01'
            FROM sales_order h,md_product p,md_warehouse w WHERE h.bill_no='S527' AND p.code='CP-001' AND w.code='W527'
            """);
        raw.update("""
            INSERT INTO purchase_order(bill_no,supplier_id,bill_date,status)
            SELECT 'P527',id,date '2026-05-01','AUDITED' FROM md_supplier WHERE code='SUP527'
            """);
        raw.update("""
            INSERT INTO purchase_order_line(order_id,line_no,product_id,warehouse_id,qty,received_qty,unit_price,amount)
            SELECT h.id,1,p.id,w.id,7,2,5,35 FROM purchase_order h,md_product p,md_warehouse w
            WHERE h.bill_no='P527' AND p.code='CP-001' AND w.code='CK-001'
            """);
    }

    @Test void shortageAndOrderLinesRespectWarehouseDatesAndLiveRoles() throws Exception {
        orders();
        raw.update("""
            INSERT INTO inv_stock_balance(product_id,warehouse_id,qty_on_hand,qty_reserved,qty_available)
            SELECT p.id,w.id,8,2,6 FROM md_product p,md_warehouse w WHERE p.code='CP-001' AND w.code='CK-001'
            ON CONFLICT(product_id,warehouse_id) DO UPDATE SET qty_on_hand=8,qty_reserved=2,qty_available=6
            """);
        raw.update("INSERT INTO prod_bom(code,product_id) SELECT 'B527',id FROM md_product WHERE code='CP-001'");
        raw.update("INSERT INTO md_production_department(code,name,audit_status) VALUES ('DEP527','车间527','AUDITED')");
        raw.update("""
            INSERT INTO production_task(bill_no,bom_id,product_id,warehouse_id,qty,completed_qty,status,workshop_id,
                product_spec_snapshot,close_status)
            SELECT x.n,b.id,b.product_id,w.id,5,2,x.state,d.id,'ZX-527',x.closing
            FROM prod_bom b,md_warehouse w,md_production_department d,
                (VALUES ('T527','AUDITED','OPEN'),('TC','AUDITED','CLOSED'),('TD','DRAFT','OPEN')) x(n,state,closing)
            WHERE b.code='B527' AND w.code='CK-001' AND d.code='DEP527'
            """);
        var row=read("shortage","q"," zx-527 ","warehouseCode","CK-001").at("/items/0");
        number(row,"/onHandQty","8");
        number(row,"/lockedQty","2");
        number(row,"/availableQty","6");
        number(row,"/salesPendingQty","17");
        number(row,"/purchaseInTransitQty","5");
        number(row,"/productionInProgressQty","3");
        number(row,"/immediateShortageQty","11");
        number(row,"/netShortageQty","3");
        assertThat(row.at("/productionTasks/0/workshop").asText()).isEqualTo("车间527");
        assertThat(row.at("/purchaseOrders/0/supplierName").asText()).isEqualTo("供应商527");
        assertThat(row.at("/salesOrders/0/billNo").asText()).isEqualTo("S527");
        var all=read("shortage","q","ZX-527").at("/items/0");
        assertThat(all.required("warehouseCode").isNull()).isTrue();
        number(all,"/salesPendingQty","21");
        number(all,"/netShortageQty","7");
        number(all,"/salesOrders/0/lineNo","2");
        assertThat(read("shortage","warehouseCode","missing").required("items").size()).isZero();
        for (var path:List.of("stock","production-tasks"))
            assertThat(read(path,"q","zx-527").at("/items/0/spec").asText()).isEqualTo("ZX-527");
        for (boolean sales:List.of(true,false)) {
            String path=sales?"sales-orders":"purchase-orders";
            var order=read(path,"product"," zx-527 ","billNo",sales?"S527":"P527",
                "dateFrom","2026-05-01","dateTo","2026-05-01").at("/items/0");
            assertThat(order.required("lines").size()).isEqualTo(sales?2:1);
            assertThat(order.at("/lines/0/spec").asText()).isEqualTo("ZX-527");
            number(order,sales?"/lines/0/pendingQty":"/lines/0/inTransitQty",sales?"17":"5");
            if (!sales) number(order,"/inTransit","5");
            assertThat(read(path,"product","missing").required("items").size()).isZero();
            assertThat(read(path,"dateFrom","2026-05-02").required("items").size()).isZero();
            assertThat(read(path,"dateTo","2026-04-30").required("items").size()).isZero();
        }
        raw.update("""
            INSERT INTO sales_order_line(order_id,line_no,product_id,warehouse_id,qty,unit_price,amount,plan_delivery_date)
            SELECT h.id,n,p.id,w.id,1,10,10,date '2026-05-01'+n FROM sales_order h,md_product p,
                md_warehouse w,generate_series(3,23) n WHERE h.bill_no='S527' AND p.code='CP-001' AND w.code='W527'
            """);
        var capped=read("shortage","q","ZX-527","warehouseCode","W527").at("/items/0");
        assertThat(capped.required("salesOrders").size()).isEqualTo(20);
        number(capped,"/salesPendingQty","25");
        number(capped,"/salesOrders/19/lineNo","21");
        var key=call(post(ADMIN).session(session).contentType("application/json").content(json.writeValueAsBytes(
            Map.of("name",code+"-minimal","roleCode",code,"accountSetId",id,
                "scopes",List.of("inventory.stock.view","sales.order.read"),"allowWriteDraft",false))),200);
        String minimal="Bearer "+key.required("token").asText();
        for (String auth:List.of(minimal,bearer)) {
            if (auth.equals(bearer)) platform.update("""
                UPDATE sys_permission SET enabled=false WHERE role_id=?
                  AND permission_code IN ('purchase.order.read','production.task.read')
                """,role);
            var limited=call(get(API+"shortage").param("q","ZX-527").header("Authorization",auth),200).at("/items/0");
            assertThat(limited.required("productionIncluded").asBoolean()).isFalse();
            assertThat(limited.required("purchaseDetailsIncluded").asBoolean()).isFalse();
            assertThat(limited.required("productionInProgressQty").isNull()).isTrue();
            assertThat(limited.required("productionTasks").size()).isZero();
            assertThat(limited.required("purchaseOrders").size()).isZero();
            assertThat(limited.toString()).doesNotContain("供应商527","P527","车间527","T527","unitPrice");
            number(limited,"/netShortageQty","31");
        }
        platform.update("UPDATE sys_permission SET enabled=false WHERE role_id=? AND permission_code='inventory.stock.view'",role);
        call(get(API+"shortage").header("Authorization",bearer),403);
    }

    private JsonNode stats(String... extra) throws Exception {
        var params=new ArrayList<>(List.of("dateFrom","2026-01-01","dateTo","2026-12-31","comparePreviousYear","true"));
        params.addAll(List.of(extra));
        return read("analytics/sales",params.toArray(String[]::new));
    }

    @Test void analyticsKeepsCurrenciesSeparateAndIncludesNewAndLostCustomers() throws Exception {
        raw.update("UPDATE md_product SET spec='ZX-527' WHERE code='CP-001'");
        raw.update("""
            INSERT INTO md_product(code,name,spec,unit,unit_id,product_category_id,audit_status)
            SELECT 'P527','第二款','OTHER',unit,unit_id,product_category_id,'AUDITED' FROM md_product WHERE code='CP-001'
            """);
        raw.update("INSERT INTO md_customer(code,name) VALUES ('NEW527','新客户'),('OLD527','老客户'),('USD527','美元客户')");
        raw.update("""
            INSERT INTO sales_order(bill_no,customer_id,bill_date,status,currency)
            SELECT x.n,c.id,x.day::date,x.state,x.curr FROM md_customer c JOIN (VALUES
              ('A','C416','2026-01-01','AUDITED','CNY'),('B','C416','2026-12-31','AUDITED','CNY'),
              ('C','C416','2025-03-01','AUDITED','CNY'),('D','NEW527','2026-03-01','AUDITED','CNY'),
              ('E','OLD527','2025-01-01','AUDITED','CNY'),('F','USD527','2026-04-01','AUDITED','USD'),
              ('G','C416','2026-03-01','DRAFT','CNY'),('H','C416','2026-03-01','VOID','CNY'))
              x(n,customer,day,state,curr) ON c.code=x.customer
            """);
        raw.update("""
            INSERT INTO sales_order_line(order_id,line_no,product_id,qty,unit_price,amount)
            SELECT h.id,x.line,p.id,x.qty,x.price,x.qty*x.price FROM sales_order h JOIN (VALUES
              ('A',1,'CP-001',5,30),('A',2,'P527',1,10),('B',1,'CP-001',2,30),('C',1,'CP-001',10,10),
              ('D',1,'CP-001',20,2),('E',1,'CP-001',6,10),('F',1,'CP-001',1,500),
              ('G',1,'CP-001',100,10),('H',1,'CP-001',100,10)) x(n,line,code,qty,price) ON h.bill_no=x.n
              JOIN md_product p ON p.code=x.code
            """);
        var current=stats("customer"," c416 ");
        number(current,"/summary/orderCount","2");
        number(current,"/summary/distinctProductCount","2");
        number(current,"/summary/totalAmount","220");
        var model=stats("customer","接口客户","product"," zx-527 ");
        number(model,"/summary/totalQty","7");
        number(model,"/comparison/qtyDelta","-3");
        number(model,"/comparison/amountDelta","110");
        assertThat(model.at("/comparison/qtyTrend").asText()).isEqualTo("DOWN");
        assertThat(model.at("/comparison/amountTrend").asText()).isEqualTo("UP");
        var all=stats("topN","1");
        assertThat(all.at("/summary/totalAmount").isNull()).isTrue();
        assertThat(all.at("/summary/byCurrency").size()).isEqualTo(2);
        number(all,"/summary/byCurrency/0/amount","260");
        number(all,"/summary/byCurrency/1/amount","500");
        assertThat(all.at("/comparison/amountDelta").isNull()).isTrue();
        number(all,"/comparison/byCurrencyComparison/0/amountDelta","100");
        number(all,"/comparison/qtyDelta","13");
        assertThat(all.at("/topCustomersByAmount/0/customerCode").asText()).isEqualTo("C416");
        assertThat(all.at("/topCustomersByQty/0/customerCode").asText()).isEqualTo("NEW527");
        assertThat(all.at("/topCustomersByQty").size()).isOne();
        number(all,"/comparison/customerChangeSummary/newCount","2");
        number(all,"/comparison/customerChangeSummary/growingCount","3");
        number(all,"/comparison/customerChangeSummary/churnedCount","1");
        assertThat(all.at("/comparison/growingCustomers/0/customerCode").asText()).isEqualTo("C416");
        assertThat(all.at("/comparison/decliningCustomers/0/customerCode").asText()).isEqualTo("OLD527");
        number(all,"/comparison/decliningCustomers/0/currentQty","0");
        var custom=stats("compareFrom","2024-01-01","compareTo","2024-12-31");
        assertThat(custom.at("/comparison/qtyGrowthRate").isNull()).isTrue();
        assertThat(custom.at("/comparison/qtyTrend").asText()).isEqualTo("NO_BASELINE");
        platform.update("UPDATE sys_permission SET enabled=false WHERE role_id=? AND permission_code='sales.order.read'",role);
        call(get(API+"analytics/sales").header("Authorization",bearer),403);
        call(get(API+"shortage").header("Authorization",bearer),403);
    }

    @Test void signedOutboundRedAndReturnAreDeductedOnceWithoutCreatingDemand() throws Exception {
        orders();
        raw.update("""
            INSERT INTO sales_out(bill_no,customer_id,bill_date,status,currency,exchange_rate,fx_status)
            SELECT x.n,c.id,date '2026-05-02',x.state,'CNY',1,'KNOWN' FROM md_customer c,
              (VALUES ('OUT1','RED_REVERSED'),('OUT2','AUDITED')) x(n,state) WHERE c.code='C416'
            """);
        raw.update("""
            INSERT INTO sales_out(bill_no,customer_id,bill_date,status,currency,red_source_bill_id)
            SELECT 'RED',customer_id,date '2026-05-03','AUDITED','CNY',id FROM sales_out WHERE bill_no='OUT1'
            """);
        raw.update("""
            INSERT INTO sales_out_line(bill_id,line_no,product_id,warehouse_id,qty,unit_price,amount,source_order_no,
                source_line_no,currency_code,exchange_rate,fx_status)
            SELECT h.id,1,p.id,w.id,x.qty,10,10*x.qty,'S527',1,'CNY',1,'KNOWN'
            FROM sales_out h JOIN (VALUES ('OUT1',2),('OUT2',3),('RED',-2)) x(n,qty) ON h.bill_no=x.n,
                md_product p,md_warehouse w WHERE p.code='CP-001' AND w.code='CK-001'
            """);
        raw.update("""
            INSERT INTO sales_return(bill_no,customer_id,bill_date,status,currency)
            SELECT 'RET',id,date '2026-05-04','AUDITED','CNY' FROM md_customer WHERE code='C416'
            """);
        raw.update("""
            INSERT INTO sales_return_line(bill_id,line_no,source_out_line_id,source_out_no,source_line_no,product_id,
                product_code_snapshot,product_name_snapshot,warehouse_id,qty,unit_price,amount,price_tax_total)
            SELECT r.id,1,d.id,h.bill_no,1,p.id,p.code,p.name,d.warehouse_id,1,10,10,10
            FROM sales_return r,sales_out h JOIN sales_out_line d ON d.bill_id=h.id JOIN md_product p ON p.id=d.product_id
            WHERE r.bill_no='RET' AND h.bill_no='OUT2'
            """);
        var outbound=stats("basis","OUTBOUND");
        number(outbound,"/summary/totalQty","2");
        number(outbound,"/summary/totalAmount","20");
        number(outbound,"/summary/orderCount","2");
        number(stats(),"/summary/totalQty","61");
        number(read("shortage","q","ZX-527"),"/items/0/salesPendingQty","21");
    }

    private JsonNode prices() throws Exception {
        return call(get(API+"prices/history").param("partner","C416").header("Authorization",bearer),200).required("items");
    }
}
