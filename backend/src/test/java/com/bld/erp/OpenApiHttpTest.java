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
            "inventory.stock.view","production.task.read","purchase.in.read","purchase.return.read","master.supplierMaterialPrice.read",
            "production.document.read","production.routing.read","quality.inspection.view");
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
        disable("master.supplierMaterialPrice.read");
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

    private void disable(String scope) {
        platform.update("UPDATE sys_permission SET enabled=false WHERE role_id=? AND permission_code=?",role,scope);
    }

    private JsonNode business(String route,String... extra) throws Exception {
        var params=new ArrayList<>(List.of("dateFrom","2026-01-01","dateTo","2026-12-31"));
        params.addAll(List.of(extra));
        return read("analytics/"+route,params.toArray(String[]::new));
    }

    @Test void monthlyTrendsAndQuoteConversionRespectLiveScopes() throws Exception {
        orders();
        raw.update("""
            INSERT INTO sales_quote(bill_no,customer_id,bill_date,status,total_amount,valid_until,currency_code)
            SELECT n,id,date '2026-01-02',state,10,current_date+7,'CNY'
            FROM md_customer CROSS JOIN (VALUES ('Q1','AUDITED'),('Q2','AUDITED'),('Q3','DRAFT'),('Q4','VOID')) x(n,state)
            WHERE code='C416'
            """);
        raw.update("""
            INSERT INTO sales_quote_line(quote_id,line_no,product_id,qty,unit_price,amount)
            SELECT h.id,1,p.id,1,10,10 FROM sales_quote h,md_product p WHERE p.code='CP-001'
            """);
        raw.update("UPDATE sales_order_line SET source_order_no='Q1',source_line_no=1,plan_delivery_date=current_date-1 WHERE order_id=(SELECT id FROM sales_order WHERE bill_no='S527')");
        var result=business("sales-trends","granularity","QUARTER","comparePreviousYear","true");
        assertThat(result.at("/series/0/period").asText()).isEqualTo("2026-Q2");
        number(result,"/series/0/qty","64");
        number(result,"/quotationConversion/quotationCount","2");
        number(result,"/quotationConversion/conversionRate","50");
        assertThat(result.at("/quotationConversion/topUnconverted/0/billNo").asText()).isEqualTo("Q2");
        number(result,"/overdueLineCount","2");
        number(result,"/overdueOrderCount","1");
        assertThat(result.required("previousSeries").size()).isZero();
        raw.update("UPDATE sales_order SET bill_date=date '2025-05-01' WHERE bill_no='CLOSED'");
        var previous=business("sales-trends","comparePreviousYear","true");
        assertThat(previous.at("/previousSeries/0/period").asText()).isEqualTo("2025-05");
        number(previous,"/previousSeries/0/qty","20");
        disable("sales.out.read");
        var hidden=business("sales-trends");
        assertThat(hidden.required("returnsSummary").isNull()).isTrue();
        assertThat(hidden.required("deliveryIncluded").asBoolean()).isFalse();
        assertThat(hidden.required("onTimeDeliveryRate").isNull()).isTrue();
        assertThat(hidden.required("returnsIncluded").asBoolean()).isFalse();
        call(get(API+"analytics/sales-trends").param("basis","OUTBOUND").header("Authorization",bearer),403);
        disable("sales.order.read");
        call(get(API+"analytics/sales-trends").header("Authorization",bearer),403);
    }

    @Test void balanceAlertsDormancyAndFormalMovementHistory() throws Exception {
        raw.update("""
            INSERT INTO inv_stock_balance(product_id,warehouse_id,qty_on_hand,qty_reserved,qty_available)
            SELECT p.id,w.id,8,2,6 FROM md_product p,md_warehouse w WHERE p.code='CP-001' AND w.code='CK-001'
            ON CONFLICT(product_id,warehouse_id) DO UPDATE SET qty_on_hand=8,qty_available=6,qty_reserved=2
            """);
        raw.update("""
            INSERT INTO inv_safety_stock_setting(product_id,warehouse_id,safety_qty)
            SELECT p.id,w.id,7 FROM md_product p,md_warehouse w WHERE p.code='CP-001' AND w.code='CK-001'
            ON CONFLICT(product_id,warehouse_id) DO UPDATE SET safety_qty=EXCLUDED.safety_qty,max_qty=NULL
            """);
        var inv=read("analytics/inventory","q","CP-001","warehouseCode","CK-001");
        number(inv,"/safetyStockAlerts/belowSafety/0/onHandQty","8");
        number(inv,"/safetyStockAlerts/belowSafety/0/availableQty","6");
        number(inv,"/safetyStockAlerts/belowSafety/0/gap","1");
        number(inv,"/referenceValuation/missingPriceSkuCount","1");
        assertThat(inv.at("/dormantStock/items/0/lastMovementDate").isNull()).isTrue();
        raw.update("""
            INSERT INTO inv_stock_txn(txn_type,product_id,warehouse_id,qty_delta,source_bill_type,source_bill_id,
                trace_quality,source_bill_no,occurred_at,source_bill_date,qty_on_hand_after)
            SELECT 'IN',p.id,w.id,x.n,'OTHER',gen_random_uuid(),x.quality,'F528',x.day::date+time '12:00',
                CASE WHEN x.quality='LEGACY' THEN NULL ELSE x.day::date END,4
            FROM md_product p,md_warehouse w,(VALUES (2,'LEGACY','2025-12-25'),(4,'LEGACY','2026-02-01'),
               (-2,'CONTROLLED','2026-02-03'),(900,'TEST','2026-02-06'),(0,'CONTROLLED','2026-02-07')) x(n,quality,day)
            WHERE p.code='CP-001' AND w.code='CK-001'
            """);
        var moves=business("inventory-movements","q","CP-001","warehouseCode","CK-001");
        number(moves,"/items/0/openingQty","2");
        number(moves,"/items/0/inQty","4");
        number(moves,"/items/0/outQty","2");
        number(moves,"/items/0/closingQty","4");
        number(moves,"/totalTxnCount","2");
        number(moves,"/recentTxns/0/qtyDelta","-2");
        disable("master.supplierMaterialPrice.read");
        var hidden=read("analytics/inventory");
        assertThat(hidden.required("valuationIncluded").asBoolean()).isFalse();
        assertThat(hidden.required("referenceValuation").isNull()).isTrue();
        disable("inventory.stock.view");
        for (var route:List.of("inventory","inventory-movements","bom-kitting"))
            call(get(API+"analytics/"+route).header("Authorization",bearer),403);
    }

    @Test void kitTrialAccountsForFixedLossAndDetectsCycles() throws Exception {
        raw.update("INSERT INTO prod_bom(code,product_id) SELECT 'B528',id FROM md_product WHERE code='CP-001'");
        raw.update("""
            INSERT INTO prod_bom_line(bom_id,line_no,material_id,qty,fixed_loss_qty,issue_strategy)
            SELECT b.id,1,p.id,2,1,'ISSUE' FROM prod_bom b,md_product p WHERE b.code='B528' AND p.code='PJ-014'
            """);
        raw.update("""
            INSERT INTO inv_stock_balance(product_id,warehouse_id,qty_on_hand,qty_available)
            SELECT p.id,w.id,8,8 FROM md_product p,md_warehouse w WHERE p.code='PJ-014' AND w.code='CK-001'
            ON CONFLICT(product_id,warehouse_id) DO UPDATE SET qty_on_hand=8,qty_available=8,qty_reserved=0
            """);
        var route="analytics/bom-kitting";
        for (var mode:List.of("PLAN","TASK")) assertThat(read(route,"mode",mode).required("items").size()).isZero();
        raw.update("""
            INSERT INTO production_plan(bill_no,bom_id,product_id,warehouse_id,planned_qty,status)
            SELECT 'PL528',b.id,b.product_id,w.id,6,'AUDITED' FROM prod_bom b,md_warehouse w WHERE b.code='B528' AND w.code='CK-001'
            """);
        raw.update("""
            INSERT INTO production_plan_line(plan_id,line_no,bom_id,product_id,warehouse_id,planned_qty,
                product_code_snapshot,product_name_snapshot,bom_code_snapshot,bom_version_no)
            SELECT id,1,bom_id,product_id,warehouse_id,planned_qty,'CP-001','母件','B528',1 FROM production_plan WHERE bill_no='PL528'
            """);
        var plan=read(route,"mode","PLAN","q","CP-001");
        number(plan,"/items/0/kittingRate","0");
        number(plan,"/items/0/bottlenecks/0/requiredQty","13");
        raw.update("""
            INSERT INTO production_task(bill_no,bom_id,product_id,warehouse_id,qty,status)
            SELECT 'T528',bom_id,product_id,warehouse_id,6,'AUDITED' FROM production_plan WHERE bill_no='PL528'
            """);
        raw.update("""
            INSERT INTO production_task_material_snapshot(task_id,line_no,product_id,unit_qty,required_qty,issued_qty,issue_warehouse_id)
            SELECT t.id,1,p.id,2,12,1,t.warehouse_id FROM production_task t,md_product p WHERE t.bill_no='T528' AND p.code='PJ-014'
            """);
        var task=read(route,"mode","TASK","billNo","T528");
        number(task,"/items/0/kittingRate","0");
        number(task,"/items/0/bottlenecks/0/shortageQty","3");
        raw.update("UPDATE production_plan_line SET line_frozen_status='FROZEN'");
        assertThat(read(route,"mode","PLAN").required("items").size()).isZero();
        raw.update("UPDATE production_plan_line SET line_frozen_status='NORMAL'");
        raw.update("UPDATE production_plan SET frozen_status='FROZEN'");
        assertThat(read(route,"mode","PLAN").required("items").size()).isZero();
        raw.update("UPDATE production_task_parent_line SET frozen=true");
        assertThat(read(route,"mode","TASK").required("items").size()).isZero();
        var kit=read(route,"productCode","CP-001","qty","4");
        number(kit,"/components/0/requiredQty","9");
        number(kit,"/components/0/shortageQty","1");
        number(kit,"/maxProducibleQty","3");
        disable("purchase.order.read");
        assertThat(read(route,"productCode","CP-001","qty","1").at("/components/0/purchaseInTransitQty").isNull()).isTrue();
        raw.update("UPDATE md_product SET is_produce=true WHERE code IN ('PJ-014','CP-001')");
        raw.update("INSERT INTO prod_bom(code,product_id) SELECT 'B528-2',id FROM md_product WHERE code='PJ-014'");
        raw.update("""
            INSERT INTO prod_bom_line(bom_id,line_no,material_id,qty,issue_strategy)
            SELECT b.id,1,p.id,3,'ISSUE' FROM prod_bom b,md_product p WHERE b.code='B528-2' AND p.code='CP-118'
            """);
        var nested=read(route,"productCode","CP-001","qty","4");
        assertThat(nested.required("purchaseIncluded").asBoolean()).isFalse();
        assertThat(nested.at("/components/0/purchaseInTransitQty").isNull()).isTrue();
        assertThat(nested.at("/components/0/code").asText()).isEqualTo("CP-118");
        number(nested,"/components/0/requiredQty","27");
        raw.update("UPDATE prod_bom_line SET material_id=(SELECT id FROM md_product WHERE code='CP-001') WHERE bom_id=(SELECT id FROM prod_bom WHERE code='B528')");
        call(get(API+route).param("productCode","CP-001").param("qty","1").header("Authorization",bearer),409);
        disable("production.task.read");
        call(get(API+route).param("mode","PLAN").header("Authorization",bearer),403);
    }

    @Test void tradeKeepsNetSeparateFromReferencePricing() throws Exception {
        orders();
        raw.update("UPDATE purchase_in SET bill_date='2026-01-01',fx_status='KNOWN',exchange_rate=1 WHERE bill_no='IN527'");
        raw.update("UPDATE purchase_in_line SET fx_status='KNOWN',exchange_rate=1,currency_code='CNY',base_net_amount=amount");
        raw.update("""
            INSERT INTO sales_out(bill_no,customer_id,bill_date,status,currency,exchange_rate,fx_status)
            SELECT x.n,c.id,date '2026-05-02','AUDITED',x.cc,x.fx,'KNOWN' FROM md_customer c,
              (VALUES ('A528','CNY',1),('B528','USD',7)) x(n,cc,fx) WHERE c.code='C416'
            """);
        raw.update("""
            INSERT INTO sales_out_line(bill_id,line_no,product_id,warehouse_id,qty,unit_price,amount,currency_code,
                exchange_rate,fx_status,base_net_amount)
            SELECT h.id,1,p.id,w.id,1,10,10,h.currency,h.exchange_rate,'KNOWN',10*h.exchange_rate
            FROM sales_out h,md_product p,md_warehouse w WHERE p.code='CP-001' AND w.code='CK-001'
            """);
        var trade=business("trade-and-margin","comparePreviousYear","true");
        assertThat(trade.at("/salesOutboundNet/totalAmount").isNull()).isTrue();
        number(trade,"/salesOutboundNet/knownBaseNetAmount","80");
        number(trade,"/referenceMargin/marginAmount","70");
        number(trade,"/referenceMargin/previousYear/pricedLineCount","0");
        number(trade,"/purchaseInboundNet/totalAmount","10");
        raw.update("""
            INSERT INTO inv_stock_balance(product_id,warehouse_id,qty_on_hand,qty_available)
            SELECT product_id,warehouse_id,2,2 FROM purchase_in_line
            ON CONFLICT(product_id,warehouse_id) DO UPDATE SET qty_on_hand=2,qty_available=2,qty_reserved=0
            """);
        assertThat(read("analytics/inventory","q","CP-001").at("/referenceValuation/topProducts/0/source").asText())
            .isEqualTo("PURCHASE_IN");
        disable("purchase.in.read");
        var stock=read("analytics/inventory","q","CP-001").required("referenceValuation");
        var restricted=business("trade-and-margin","comparePreviousYear","true");
        assertThat(restricted.required("purchaseInboundNet").isNull()).isTrue();
        assertThat(restricted.required("purchaseIncluded").asBoolean()).isFalse();
        var margin=restricted.required("referenceMargin");
        for (var block:List.of(stock,margin)) {
            assertThat(block.toString()).doesNotContain("PURCHASE_IN");
            assertThat(block.required("costBasis").asText()).doesNotContain("采购入库");
            assertThat(block.required("topProducts").size()).isZero();
        }
        number(stock,"/missingPriceSkuCount","1");
        number(margin,"/missingCostLineCount","2");
        assertThat(margin.required("marginAmount").isNull()).isTrue();
        platform.update("UPDATE sys_permission SET enabled=true WHERE role_id=? AND permission_code='purchase.in.read'",role);
        raw.update("UPDATE sales_out SET bill_date=date '2025-05-02' WHERE bill_no='A528'");
        var prior=business("trade-and-margin","comparePreviousYear","true");
        number(prior,"/referenceMargin/previousYear/marginAmount","5");
        number(prior,"/referenceMargin/marginGrowthRate","1200");
        raw.update("UPDATE sales_out SET bill_date=date '2026-05-02' WHERE bill_no='A528'");
        raw.update("""
            INSERT INTO md_cost_card(product_id,shape,locked_kg,locked_price_kg,basis,target_tax,updated_by)
            SELECT id,'MANUAL_FALLBACK',2,2,'NOMINAL',0,gen_random_uuid() FROM md_product WHERE code='CP-001'
            """);
        number(business("trade-and-margin"),"/referenceMargin/marginAmount","72");
        raw.update("UPDATE md_product SET unit='KG',purchase_unit='KG' WHERE code='CP-001'");
        raw.update("UPDATE purchase_in_line SET product_unit_snapshot='KG'");
        var fallback=read("analytics/inventory","q","CP-001");
        assertThat(fallback.at("/referenceValuation/topProducts/0/source").asText()).isEqualTo("PURCHASE_IN");
        number(fallback,"/referenceValuation/topProducts/0/amount","10");
        raw.update("""
            INSERT INTO purchase_return(bill_no,supplier_id,bill_date,status,currency_code,fx_status,exchange_rate)
            SELECT 'PR528',supplier_id,date '2026-02-01','AUDITED','CNY','KNOWN',1 FROM purchase_in WHERE bill_no='IN527'
            """);
        raw.update("""
            INSERT INTO purchase_return_line(bill_id,line_no,product_id,warehouse_id,qty,unit_price,amount,source_in_no,
                source_line_no,currency_code,fx_status,exchange_rate,base_net_amount)
            SELECT r.id,1,d.product_id,d.warehouse_id,1,5,5,h.bill_no,1,'CNY','KNOWN',1,5 FROM purchase_return r,
                purchase_in h JOIN purchase_in_line d ON d.bill_id=h.id WHERE h.bill_no='IN527' AND r.bill_no='PR528'
            """);
        disable("master.supplierMaterialPrice.read");
        var hidden=business("trade-and-margin");
        assertThat(hidden.required("marginIncluded").asBoolean()).isFalse();
        assertThat(hidden.required("referenceMargin").isNull()).isTrue();
        disable("sales.out.read");
        var onlyPurchase=business("trade-and-margin");
        number(onlyPurchase,"/purchaseInboundNet/totalAmount","5");
        assertThat(onlyPurchase.at("/purchaseInboundNet/returnsIncluded").asBoolean()).isTrue();
        disable("purchase.return.read");
        var gross=business("trade-and-margin","comparePreviousYear","true").required("purchaseInboundNet");
        number(gross,"/totalAmount","10");
        assertThat(gross.required("returnsIncluded").asBoolean()).isFalse();
        assertThat(gross.required("previousYear").required("returnsIncluded").asBoolean()).isFalse();
        assertThat(gross.required("basisNote").asText()).isEqualTo("仅已审核采购入库总额（未含采购退货与收付款核销）");
        assertThat(onlyPurchase.required("salesOutboundNet").isNull()).isTrue();
        disable("purchase.in.read");
        call(get(API+"analytics/trade-and-margin").header("Authorization",bearer),403);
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
            INSERT INTO purchase_order(bill_no,supplier_id,bill_date,status,fx_status,exchange_rate)
            SELECT 'P527',id,date '2026-05-01','AUDITED','KNOWN',1 FROM md_supplier WHERE code='SUP527'
            """);
        raw.update("""
            INSERT INTO purchase_order_line(order_id,line_no,product_id,warehouse_id,qty,received_qty,unit_price,amount,
                fx_status,currency_code,exchange_rate,base_amount)
            SELECT h.id,1,p.id,w.id,7,2,5,35,'KNOWN','CNY',1,35 FROM purchase_order h,md_product p,md_warehouse w
            WHERE h.bill_no='P527' AND p.code='CP-001' AND w.code='CK-001'
            """);
        raw.update("""
            INSERT INTO purchase_in(bill_no,supplier_id,bill_date,status)
            SELECT 'IN527',supplier_id,current_date,'AUDITED' FROM purchase_order WHERE bill_no='P527'
            """);
        raw.update("""
            INSERT INTO purchase_in_line(bill_id,line_no,product_id,warehouse_id,qty,unit_price,amount,source_order_no,source_line_no)
            SELECT i.id,1,l.product_id,l.warehouse_id,2,5,10,h.bill_no,1 FROM purchase_in i,purchase_order h
            JOIN purchase_order_line l ON l.order_id=h.id WHERE h.bill_no='P527' AND i.bill_no='IN527'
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
            SELECT x.n,b.id,b.product_id,w.id,6,2,x.state,d.id,NULL,x.closing
            FROM prod_bom b,md_warehouse w,md_production_department d,
                (VALUES ('T527','AUDITED','OPEN'),('TC','AUDITED','CLOSED'),('TD','DRAFT','OPEN'),('TF','AUDITED','OPEN')) x(n,state,closing)
            WHERE b.code='B527' AND w.code='CK-001' AND d.code='DEP527'
            """);
        raw.update("UPDATE production_task_parent_line SET frozen=true WHERE id=(SELECT id FROM production_task WHERE bill_no='TF')");
        raw.update("INSERT INTO production_completion(bill_no,task_id,qty,status) SELECT 'DONE527',id,2,'AUDITED' FROM production_task WHERE bill_no='T527'");
        raw.update("""
            INSERT INTO production_completion_line(completion_id,line_no,product_id,warehouse_id,qty,scrap_qty,is_final_scrap_output)
            SELECT c.id,1,t.product_id,t.warehouse_id,2,1,true FROM production_completion c
            JOIN production_task t ON t.id=c.task_id WHERE c.bill_no='DONE527'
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
        assertThat(read("production-tasks","q","CP-001").at("/items/0/productCode").asText()).isEqualTo("CP-001");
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
            assertThat(limited.required("purchaseIncluded").asBoolean()).isFalse();
            assertThat(limited.required("purchaseInTransitQty").isNull()).isTrue();
            assertThat(limited.required("excludedSupply").size()).isEqualTo(2);
            number(limited,"/netShortageQty","36");
        }
        platform.update("UPDATE sys_permission SET enabled=false WHERE role_id=? AND permission_code='inventory.stock.view'",role);
        call(get(API+"shortage").header("Authorization",bearer),403);
    }

    @Test void outboundScopeIsIndependentOfPricesAndRecheckedOnEveryRequest() throws Exception {
        for (boolean outbound:List.of(false,true)) {
            var scopes=outbound?List.of("sales.order.read","sales.out.read"):List.of("sales.order.read");
            var issued=call(post(ADMIN).session(session).contentType("application/json").content(json.writeValueAsBytes(
                Map.of("name",code+"-"+outbound,"roleCode",code,"accountSetId",id,"scopes",scopes,"allowWriteDraft",false))),200);
            var auth="Bearer "+issued.required("token").asText();
            call(get(API+"prices/history").header("Authorization",auth),403);
            call(get(API+"analytics/sales").header("Authorization",auth).param("dateFrom","2026-01-01")
                .param("dateTo","2026-01-31").param("basis","OUTBOUND"),outbound?200:403);
        }
        platform.update("UPDATE sys_permission SET enabled=false WHERE role_id=? AND permission_code='sales.out.read'",role);
        call(get(API+"analytics/sales").header("Authorization",bearer).param("dateFrom","2026-01-01")
            .param("dateTo","2026-01-31").param("basis","OUTBOUND"),403);
        number(stats(),"/summary/orderCount","0");
    }

    @Test void executableBalancesExcludeFrozenClosedAndDisabledSourcesAndCapLines() throws Exception {
        orders();
        raw.update("UPDATE sales_order_line SET reship_qty=4,closed_short_qty=1 WHERE order_id=(SELECT id FROM sales_order WHERE bill_no='S527') AND line_no=1");
        raw.update("UPDATE md_warehouse SET enabled=false WHERE code='W527'");
        raw.update("""
            INSERT INTO inv_stock_balance(product_id,warehouse_id,qty_on_hand,qty_available)
            SELECT p.id,w.id,100,100 FROM md_product p,md_warehouse w WHERE p.code='CP-001' AND w.code='W527'
            """);
        var item=read("shortage","q","ZX-527").at("/items/0");
        number(item,"/salesPendingQty","20");
        number(item,"/availableQty","0");
        var sales=read("sales-orders","billNo","S527").at("/items/0");
        number(sales,"/lines/0/pendingQty","20");
        number(sales,"/lines/1/pendingQty","0");
        raw.update("UPDATE sales_order_line SET line_frozen_status='FROZEN' WHERE line_no=1");
        number(read("shortage","q","ZX-527"),"/items/0/salesPendingQty","0");
        number(read("sales-orders","billNo","S527"),"/items/0/lines/0/pendingQty","0");
        for (String state:List.of("CLOSED","FROZEN","DRAFT")) {
            raw.update("UPDATE purchase_order SET close_status=?,frozen_status=?,status=? WHERE bill_no='P527'",
                state.equals("CLOSED")?state:"OPEN",state.equals("FROZEN")?state:"NORMAL",state.equals("DRAFT")?state:"AUDITED");
            var po=read("purchase-orders","billNo","P527").at("/items/0");
            number(po,"/inTransit","0");
            number(po,"/lines/0/inTransitQty","0");
            number(read("shortage","q","ZX-527"),"/items/0/purchaseInTransitQty","0");
        }
        raw.update("""
            INSERT INTO sales_order_line(order_id,line_no,product_id,qty,unit_price,amount)
            SELECT h.id,n,p.id,1,1,1 FROM sales_order h,md_product p,generate_series(3,55) n
            WHERE h.bill_no='S527' AND p.code='CP-001'
            """);
        raw.update("""
            INSERT INTO purchase_order_line(order_id,line_no,product_id,qty,unit_price,amount)
            SELECT h.id,n,p.id,1,1,1 FROM purchase_order h,md_product p,generate_series(2,55) n
            WHERE h.bill_no='P527' AND p.code='CP-001'
            """);
        for (var path:List.of("sales-orders","purchase-orders")) {
            var capped=read(path,"billNo","527").at("/items/0");
            number(capped,"/lineCount","55");
            assertThat(capped.required("linesTruncated").asBoolean()).isTrue();
            assertThat(capped.required("lines").size()).isEqualTo(50);
            number(capped,"/lines/49/lineNo","50");
        }
    }

    @Test void foreignCurrencyOnlyUsesKnownBaseNetAndLeapDayComparison() throws Exception {
        raw.update("INSERT INTO md_customer(code,name) VALUES ('EUR527','欧元客户')");
        raw.update("""
            INSERT INTO sales_order(bill_no,customer_id,bill_date,status,currency,fx_status,exchange_rate)
            SELECT n,c.id,day::date,'AUDITED',curr,'KNOWN',rate FROM md_customer c JOIN (VALUES
                ('USD','C416','2024-02-29','USD',7),('EUR','EUR527','2024-02-29','EUR',8),
                ('PREV','C416','2023-02-28','USD',7)) x(n,customer,day,curr,rate) ON c.code=x.customer
            """);
        raw.update("""
            INSERT INTO sales_order_line(order_id,line_no,product_id,qty,unit_price,amount,fx_status,
                currency_code,exchange_rate,base_net_amount,base_amount)
            SELECT h.id,1,p.id,x.qty,x.price,x.qty*x.price,'KNOWN',h.currency,h.exchange_rate,
                x.qty*x.price*h.exchange_rate,x.qty*x.price*h.exchange_rate
            FROM sales_order h JOIN (VALUES ('USD',1,100),('EUR',2,45),('PREV',5,10)) x(n,qty,price)
                ON h.bill_no=x.n, md_product p WHERE p.code='CP-001'
            """);
        var data=read("analytics/sales","dateFrom","2024-02-29","dateTo","2024-02-29","comparePreviousYear","true");
        assertThat(data.path("rankingBasis").asText()).isEqualTo("BASE_NET");
        number(data,"/summary/knownBaseNetAmount","1420");
        number(data,"/summary/missingFxCount","0");
        assertThat(data.at("/topCustomersByAmount/0/customerCode").asText()).isEqualTo("EUR527");
        assertThat(data.at("/comparison/dateFrom").asText()).isEqualTo("2023-02-28");
        number(data,"/comparison/customerChangeSummary/growingCount","2");
        number(data,"/comparison/customerChangeSummary/decliningCount","0");
        number(data,"/comparison/byCurrencyComparison/1/amountDelta","50");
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
        assertThat(read("sales-orders","billNo","A","product","ZX-527").at("/items/0/lines").size()).isEqualTo(2);
        number(stats("currency","USD"),"/summary/totalAmount","500");
        var incomplete=stats();
        assertThat(incomplete.required("topCustomersByAmount").size()).isZero();
        assertThat(incomplete.path("rankingBasis").asText()).isEqualTo("QUANTITY");
        number(incomplete,"/summary/missingFxCount","5");
        number(incomplete,"/comparison/customerChangeSummary/growingCount","3");
        number(incomplete,"/comparison/customerChangeSummary/decliningCount","1");
        raw.update("UPDATE sales_order SET fx_status='KNOWN',exchange_rate=CASE WHEN currency='USD' THEN 7 ELSE 1 END");
        raw.update("""
            UPDATE sales_order_line l SET fx_status='KNOWN',currency_code=h.currency,exchange_rate=h.exchange_rate,
                base_amount=l.amount*h.exchange_rate,base_net_amount=l.amount*h.exchange_rate
            FROM sales_order h WHERE h.id=l.order_id
            """);
        var all=stats("topN","1");
        assertThat(all.at("/summary/totalAmount").isNull()).isTrue();
        assertThat(all.at("/summary/byCurrency").size()).isEqualTo(2);
        number(all,"/summary/byCurrency/0/amount","260");
        number(all,"/summary/byCurrency/1/amount","500");
        assertThat(all.at("/comparison/amountDelta").isNull()).isTrue();
        number(all,"/comparison/byCurrencyComparison/0/amountDelta","100");
        number(all,"/comparison/qtyDelta","13");
        assertThat(all.at("/topCustomersByAmount/0/customerCode").asText()).isEqualTo("USD527");
        assertThat(all.at("/topCustomersByQty/0/customerCode").asText()).isEqualTo("NEW527");
        assertThat(all.at("/topCustomersByQty").size()).isOne();
        number(all,"/comparison/customerChangeSummary/newCount","2");
        number(all,"/comparison/customerChangeSummary/growingCount","3");
        number(all,"/comparison/customerChangeSummary/churnedCount","1");
        assertThat(all.at("/comparison/growingCustomers/0/customerCode").asText()).isEqualTo("USD527");
        assertThat(all.at("/comparison/decliningCustomers/0/customerCode").asText()).isEqualTo("OLD527");
        number(all,"/comparison/decliningCustomers/0/currentQty","0");
        raw.update("UPDATE sales_order SET customer_id=(SELECT id FROM md_customer WHERE code='C416') WHERE bill_no='F'");
        var cross=stats("customer","C416");
        number(cross,"/comparison/qtyDelta","-1");
        number(cross,"/comparison/customerChangeSummary/growingCount","1");
        number(cross,"/comparison/currentKnownBaseNetAmount","3720");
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
        number(business("sales-trends","basis","OUTBOUND"),"/returnsSummary/returnCount","1");
        number(business("trade-and-margin"),"/salesOutboundNet/totalAmount","20");
        number(outbound,"/summary/totalAmount","20");
        number(outbound,"/summary/orderCount","1");
        number(stats(),"/summary/totalQty","63");
        number(read("shortage","q","ZX-527"),"/items/0/salesPendingQty","21");
        raw.update("UPDATE sales_return SET bill_date=date '2027-01-01' WHERE bill_no='RET'");
        number(stats(),"/summary/totalQty","64");
        number(read("analytics/sales","dateFrom","2027-01-01","dateTo","2027-01-01"),"/summary/totalQty","-1");
        raw.update("UPDATE sales_return SET bill_date=date '2026-05-04' WHERE bill_no='RET'");
        raw.update("UPDATE sales_return_line SET reship_required=true");
        raw.update("UPDATE sales_order_line SET reship_qty=1 WHERE order_id=(SELECT id FROM sales_order WHERE bill_no='S527') AND line_no=1");
        number(stats(),"/summary/totalQty","64");
        number(read("shortage","q","ZX-527"),"/items/0/salesPendingQty","22");
        raw.update("UPDATE sales_order_line SET closed_short_qty=5 WHERE order_id=(SELECT id FROM sales_order WHERE bill_no='CLOSED')");
        number(stats(),"/summary/totalQty","59");
        number(stats(),"/summary/totalAmount","590");
        raw.update("INSERT INTO md_customer(code,name) VALUES ('REV527','全额红冲')");
        raw.update("UPDATE sales_out SET customer_id=(SELECT id FROM md_customer WHERE code='REV527') WHERE bill_no IN ('OUT1','RED')");
        assertFullyReversed();
        raw.update("UPDATE sales_out SET status='AUDITED' WHERE bill_no='OUT1'");
        assertFullyReversed();
        number(stats("basis","OUTBOUND"),"/summary/distinctCustomerCount","1");
        assertCrossPeriodFxBalance();
        raw.update("UPDATE sales_order_line SET line_frozen_status='FROZEN'");
        raw.update("""
            UPDATE sales_order_line SET line_frozen_status='NORMAL',closed_short_qty=18
            WHERE order_id=(SELECT id FROM sales_order WHERE bill_no='S527') AND line_no=1
            """);
        number(business("sales-trends"),"/onTimeDeliveryRate","100");
        raw.update("UPDATE sales_order_line SET closed_short_qty=17 WHERE line_frozen_status='NORMAL'");
        number(business("sales-trends"),"/onTimeDeliveryRate","0");
        raw.update("UPDATE sales_order SET frozen_status='FROZEN' WHERE bill_no='S527'");
        assertThat(business("sales-trends").required("onTimeDeliveryRate").isNull()).isTrue();
    }

    private void assertCrossPeriodFxBalance() throws Exception {
        // May contains OUT1 and a return against April's OUT2. OUT1 is reversed in June.
        raw.update("""
            UPDATE sales_out SET customer_id=(SELECT id FROM md_customer WHERE code='C416'),
                currency='USD',fx_status='KNOWN',exchange_rate=CASE WHEN bill_no='OUT2' THEN 8 ELSE 7 END,
                bill_date=CASE bill_no WHEN 'RED' THEN date '2026-06-01' WHEN 'OUT2' THEN date '2026-04-01' ELSE bill_date END
            WHERE bill_no IN ('OUT1','OUT2','RED')
            """);
        raw.update("""
            UPDATE sales_out_line l SET currency_code='USD',exchange_rate=h.exchange_rate,
                base_net_amount=l.amount*h.exchange_rate,base_amount=l.amount*h.exchange_rate
            FROM sales_out h WHERE l.bill_id=h.id AND h.bill_no IN ('OUT1','OUT2','RED')
            """);
        raw.update("UPDATE sales_return SET currency='USD',fx_status='KNOWN',exchange_rate=8 WHERE bill_no='RET'");
        raw.update("""
            UPDATE sales_return_line SET qty=2,amount=20,price_tax_total=20,currency_code='USD',
                fx_status='KNOWN',exchange_rate=8,base_net_amount=160,base_amount=160 WHERE source_out_no='OUT2'
            """);
        var may=read("analytics/sales","basis","OUTBOUND","dateFrom","2026-05-01","dateTo","2026-05-31");
        number(may,"/summary/orderCount","0");
        number(may,"/summary/totalQty","0");
        number(may,"/summary/totalAmount","0");
        number(may,"/summary/knownBaseNetAmount","-20");
        var series=business("sales-trends","basis","OUTBOUND").required("series");
        assertThat(series.size()).isEqualTo(3);
        number(series,"/1/knownBaseNetAmount","-20");
        number(series,"/2/qty","-2");
        number(may,"/summary/missingFxCount","0");
        number(may,"/customers/0/knownBaseNetAmount","-20");
        number(read("analytics/trade-and-margin","dateFrom","2026-05-01","dateTo","2026-05-31"),
            "/salesOutboundNet/topCustomers/0/knownBaseNetAmount","-20");
        number(may,"/products/0/knownBaseNetAmount","-20");
        var negative=read("analytics/sales","basis","OUTBOUND","dateFrom","2026-05-04","dateTo","2026-05-04");
        number(negative,"/summary/distinctCustomerCount","1");
        number(negative,"/customers/0/orderCount","0");
        number(negative,"/customers/0/qty","-2");
        number(negative,"/customers/0/amount","-20");
        number(negative,"/customers/0/knownBaseNetAmount","-160");
        raw.update("UPDATE sales_return SET fx_status='LEGACY_UNKNOWN',exchange_rate=NULL WHERE bill_no='RET'");
        var partial=read("analytics/sales","basis","OUTBOUND","dateFrom","2026-05-01","dateTo","2026-05-31");
        number(partial,"/summary/knownBaseNetAmount","140");
        number(partial,"/summary/missingFxCount","1");
    }

    private void assertFullyReversed() throws Exception {
        var trends=business("sales-trends","basis","OUTBOUND","customer","REV527");
        assertThat(trends.required("series").size()).isZero();
        assertThat(trends.required("categoryShare").size()).isZero();
        var reversed=stats("basis","OUTBOUND","customer","REV527");
        number(reversed,"/summary/distinctCustomerCount","0");
        number(reversed,"/comparison/customerChangeSummary/flatCount","0");
        for (String list:List.of("customers","topCustomersByAmount","topCustomersByQty"))
            assertThat(reversed.required(list).size()).isZero();
        number(reversed,"/summary/orderCount","0");
        number(reversed,"/summary/totalQty","0");
        number(reversed,"/summary/totalAmount","0");
        number(reversed,"/comparison/customerChangeSummary/newCount","0");
        assertThat(reversed.at("/comparison/growingCustomers").size()).isZero();
    }

    private JsonNode prices() throws Exception {
        return call(get(API+"prices/history").param("partner","C416").header("Authorization",bearer),200).required("items");
    }

    @Test void purchaseRanksExecutableLinesAndOnlyComparablePrices() throws Exception {
        orders();
        raw.update("UPDATE purchase_order_line SET plan_delivery_date=date '2020-01-01',base_net_amount=amount");
        raw.update("UPDATE purchase_in SET bill_date='2026-01-01' WHERE bill_no='IN527'");
        var overdue=business("purchase");
        number(overdue,"/overdueOrderCount","1");
        number(overdue,"/overdueLineCount","1");
        number(overdue,"/overduePurchaseOrders/0/remainingQty","5");
        number(read("analytics/purchase","dateFrom","2020-01-01","dateTo","2020-01-31"),"/onTimeDelivery/0/onTimeRate","0");
        raw.update("""
            INSERT INTO purchase_in(bill_no,supplier_id,bill_date,status,currency)
            SELECT x.n,s.id,x.day,'AUDITED',x.cc FROM md_supplier s,
              (VALUES ('I529',date '2026-02-01','CNY'),('KG529',date '2026-03-01','CNY'),
                      ('FX529',date '2026-04-01','USD')) x(n,day,cc) WHERE s.code='SUP527'
            """);
        raw.update("""
            INSERT INTO purchase_in_line(bill_id,line_no,product_id,warehouse_id,qty,unit_price,amount)
            SELECT h.id,1,p.id,w.id,1,6,6 FROM purchase_in h,md_product p,md_warehouse w
            WHERE h.bill_no IN ('I529','KG529','FX529') AND p.code='CP-001' AND w.code='CK-001'
            """);
        raw.update("UPDATE purchase_in_line SET product_unit_snapshot='另一单位' WHERE bill_id=(SELECT id FROM purchase_in WHERE bill_no='KG529')");
        raw.update("""
            INSERT INTO purchase_return(bill_no,supplier_id,bill_date,status,currency_code,fx_status,exchange_rate)
            SELECT 'R529',supplier_id,date '2026-02-01','AUDITED','CNY','KNOWN',1 FROM purchase_in WHERE bill_no='IN527'
            """);
        raw.update("""
            INSERT INTO purchase_return_line(bill_id,line_no,product_id,warehouse_id,qty,unit_price,amount,source_in_no,
                source_line_no,currency_code,fx_status,exchange_rate,base_net_amount)
            SELECT r.id,1,d.product_id,d.warehouse_id,1,5,5,h.bill_no,1,'CNY','KNOWN',1,5 FROM purchase_return r,
                purchase_in h JOIN purchase_in_line d ON d.bill_id=h.id WHERE h.bill_no='IN527' AND r.bill_no='R529'
            """);
        var result=business("purchase","comparePreviousYear","true","supplier","SUP527");
        number(result,"/topSuppliersByAmount/0/amount","35");
        number(result,"/topSuppliersByQty/0/qty","7");
        number(result,"/comparison/growingSuppliers/0/qtyDelta","7");
        number(result,"/priceVolatility/0/priceDelta","1");
        assertThat(result.required("priceVolatility").size()).isEqualTo(1);
        number(result,"/returnsSummary/totalQty","1");
        number(result,"/receiptsSummary/totalQty","4");
        disable("purchase.return.read");
        var gross=business("purchase");
        assertThat(gross.required("returnsSummary").isNull()).isTrue();
        assertThat(gross.required("returnsIncluded").asBoolean()).isFalse();
        number(gross,"/receiptsSummary/totalQty","5");
        disable("purchase.in.read");
        var hidden=business("purchase");
        for (var key:List.of("receiptsSummary","onTimeDelivery","priceVolatility")) assertThat(hidden.required(key).isNull()).isTrue();
        assertThat(hidden.required("receiptsIncluded").asBoolean()).isFalse();
        raw.update("UPDATE purchase_order SET frozen_status='FROZEN'");
        number(business("purchase"),"/overdueOrderCount","0");
        number(business("purchase"),"/summary/orderCount","0");
        disable("purchase.order.read");
        call(get(API+"analytics/purchase").header("Authorization",bearer),403);
    }

    @Test void qualityIgnoresDiscardedDraftsOldEditionsAndResolvedMeasurements() throws Exception {
        raw.update("INSERT INTO quality_drawing(id,product_id,version) SELECT gen_random_uuid(),id,1 FROM md_product WHERE code='CP-001'");
        raw.update("""
            INSERT INTO quality_spec(id,product_id,drawing_id,stage,version,definition)
            SELECT gen_random_uuid(),product_id,id,'DAILY',1,'{}' FROM quality_drawing
            """);
        raw.update("""
            INSERT INTO quality_inspection(id,spec_id,snapshot,status,report)
            SELECT gen_random_uuid(),s.id,'{"openedAt":"2026-03-10T01:00:00Z","items":[{"id":"A","name":"孔径"}]}',
              x.state,'{"edition":1}' FROM quality_spec s,
              (VALUES ('PASSED'),('FAILED'),('VOIDED'),('DRAFT'),('DRAFT')) x(state)
            """);
        raw.update("""
            INSERT INTO quality_receipt SELECT gen_random_uuid(),gen_random_uuid(),jsonb_build_object('discardedDraft',id::text),'{}'
            FROM quality_inspection WHERE status='DRAFT' LIMIT 1
            """);
        raw.update("""
            INSERT INTO quality_measurement SELECT id,'A',x.sample,x.round_no,'1',x.ok,x.edition FROM quality_inspection,
              (VALUES (1,0,false,0),(1,0,false,1),(1,1,true,1),(2,0,false,1)) x(sample,round_no,ok,edition) WHERE status='FAILED'
            """);
        raw.update("""
            INSERT INTO collab_task(assignee_user_id,assignee_display_name,task_type,intent,summary_code,summary_params,dedup_key,status)
            SELECT gen_random_uuid(),'检验员','TODO','HANDLE','QUALITY_FAILED',
              jsonb_build_object('link','/api/quality/inspections/'||id),x.state,x.state
            FROM quality_inspection,(VALUES ('OPEN'),('DONE')) x(state) WHERE status='FAILED'
            """);
        var result=business("quality","product","CP-001");
        number(result,"/summary/totalAuditedReports","2");
        for (var key:List.of("draftCount","passedCount","failedCount","voidedCount")) number(result,"/summary/"+key,"1");
        number(result,"/summary/passRate","50");
        number(result,"/topDefectiveProducts/0/defectRate","50");
        number(result,"/topOutOfToleranceItems/0/outOfToleranceCount","1");
        number(result,"/openFailedTodos/count","1");
        assertThat(result.at("/failedReports/0/reportNo").asText()).startsWith("JY-");
        assertThat(business("quality","product","absent529").at("/summary/passRate").isNull()).isTrue();
        disable("quality.inspection.view");
        call(get(API+"analytics/quality").header("Authorization",bearer),403);
    }

    @Test void briefUsesAuditEventsAndOutboundCanStandAlone() throws Exception {
        orders();
        raw.update("""
            INSERT INTO sys_operation_log(module_code,action_code,target_type,target_id,success,actor_type)
            SELECT 'SALES','AUDIT','sales_order',id,true,'SYSTEM' FROM sales_order WHERE bill_no='S527'
            UNION ALL SELECT 'PURCHASE','AUDIT','purchase_order',id,true,'SYSTEM' FROM purchase_order WHERE bill_no='P527'
            """);
        var issued=call(post(ADMIN).session(session).contentType("application/json").content(json.writeValueAsBytes(
            Map.of("name",code+"-brief","roleCode",code,"accountSetId",id,
                "scopes",OpenAccess.BRIEF.values(),"allowWriteDraft",false))),200);
        bearer="Bearer "+issued.required("token").asText();
        var brief=read("analytics/boss-brief","window","MONTH");
        number(brief,"/sales/orderCount","1");
        number(brief,"/sales/netQty","24");
        number(brief,"/sales/byCurrency/0/amount","240");
        number(brief,"/sales/draftOrderCount","1");
        number(brief,"/purchase/orderCount","1");
        assertThat(brief.required("excludedSections").size()).isZero();
        disable("sales.out.read");
        var ordersOnly=read("analytics/boss-brief");
        assertThat(ordersOnly.at("/sales/outbound").isNull()).isTrue();
        assertThat(ordersOnly.required("excludedSections").toString()).contains("outbound");
        platform.update("UPDATE sys_permission SET enabled=permission_code='sales.out.read' WHERE role_id=?",role);
        var outbound=read("analytics/boss-brief");
        assertThat(outbound.required("outbound").isObject()).isTrue();
        for (var name:List.of("sales","inventory","purchase","outsourcing","quality","production")) {
            assertThat(outbound.required(name).isNull()).isTrue();
            assertThat(outbound.required("excludedSections").toString()).contains(name);
        }
        platform.update("UPDATE sys_permission SET enabled=true WHERE role_id=? AND permission_code='master.product.read'",role);
        disable("sales.out.read");
        call(get(API+"analytics/boss-brief").header("Authorization",bearer),403);
    }


    @Test void workshopAndVendorFactsKeepFourScrapSourcesIndependent() throws Exception {
        orders();
        raw.update("INSERT INTO prod_bom(code,product_id) SELECT 'B529',id FROM md_product WHERE code='CP-001'");
        raw.update("INSERT INTO md_production_department(code,name,audit_status) VALUES ('DEP529','车间529','AUDITED')");
        raw.update("""
            INSERT INTO production_task(bill_no,bom_id,product_id,warehouse_id,qty,completed_qty,status,workshop_id,due_date,created_at)
            SELECT 'T529',b.id,b.product_id,w.id,20,10,'AUDITED',d.id,date '2020-01-01','2026-05-10T12:00:00Z'
            FROM prod_bom b,md_warehouse w,md_production_department d
            WHERE b.code='B529' AND w.code='CK-001' AND d.code='DEP529'
            """);
        raw.update("""
            INSERT INTO production_completion(bill_no,task_id,qty,status,created_at)
            SELECT 'C529',id,10,'AUDITED',created_at FROM production_task WHERE bill_no='T529'
            """);
        raw.update("""
            INSERT INTO production_completion_line(completion_id,line_no,product_id,warehouse_id,qty,scrap_qty,is_final_scrap_output)
            SELECT h.id,1,t.product_id,t.warehouse_id,10,2,true FROM production_completion h
            JOIN production_task t ON t.id=h.task_id WHERE h.bill_no='C529'
            """);
        raw.update("INSERT INTO production_material_issue(bill_no,task_id,status) SELECT 'I529',id,'AUDITED' FROM production_task WHERE bill_no='T529'");
        raw.update("""
            INSERT INTO production_material_issue_line(issue_id,line_no,product_id,warehouse_id,qty)
            SELECT h.id,1,t.product_id,t.warehouse_id,5 FROM production_material_issue h JOIN production_task t ON t.id=h.task_id
            WHERE h.bill_no='I529'
            """);
        raw.update("""
            INSERT INTO production_material_scrap(bill_no,bill_date,source_issue_id,workshop_id,workshop_code_snapshot,workshop_name_snapshot,status)
            SELECT 'M529',date '2026-05-10',h.id,d.id,d.code,d.name,'AUDITED' FROM production_material_issue h,md_production_department d
            WHERE h.bill_no='I529' AND d.code='DEP529'
            """);
        raw.update("""
            INSERT INTO production_material_scrap_line(scrap_id,line_no,source_issue_line_id,product_id,product_code_snapshot,
              product_name_snapshot,product_unit_snapshot,source_warehouse_id,source_warehouse_code_snapshot,issue_qty_snapshot,
              available_scrap_qty_snapshot,scrap_qty)
            SELECT h.id,1,l.id,p.id,p.code,p.name,p.unit,l.warehouse_id,'CK-001',5,5,1 FROM production_material_scrap h
            JOIN production_material_issue_line l ON l.issue_id=h.source_issue_id JOIN md_product p ON p.id=l.product_id
            WHERE h.bill_no='M529'
            """);
        raw.update("""
            INSERT INTO outsourcing_work_order(bill_no,supplier_id,status)
            SELECT 'W529',id,'AUDITED' FROM md_supplier WHERE code='SUP527'
            """);
        raw.update("""
            INSERT INTO outsourcing_work_order_line(work_order_id,line_no,product_id,qty,received_qty,plan_delivery_date)
            SELECT h.id,1,p.id,12,3,date '2020-01-01' FROM outsourcing_work_order h,md_product p WHERE h.bill_no='W529' AND p.code='CP-001'
            """);
        raw.update("""
            INSERT INTO outsourcing_receipt(bill_no,source_work_order_id,supplier_id,status,bill_date)
            SELECT 'R529',id,supplier_id,'AUDITED',date '2026-05-10' FROM outsourcing_work_order WHERE bill_no='W529'
            """);
        raw.update("""
            INSERT INTO outsourcing_receipt_line(receipt_id,line_no,source_work_order_line_id,product_id,qty)
            SELECT r.id,1,l.id,l.product_id,3 FROM outsourcing_receipt r JOIN outsourcing_work_order_line l ON l.work_order_id=r.source_work_order_id
            WHERE r.bill_no='R529'
            """);
        raw.update("""
            INSERT INTO outsourcing_scrap(bill_no,source_receipt_id,supplier_id,status,bill_date)
            SELECT 'S529',id,supplier_id,'AUDITED',bill_date FROM outsourcing_receipt WHERE bill_no='R529'
            """);
        raw.update("""
            INSERT INTO outsourcing_scrap_line(scrap_id,line_no,source_receipt_line_id,product_id,qty)
            SELECT h.id,1,l.id,l.product_id,3 FROM outsourcing_scrap h JOIN outsourcing_receipt_line l ON l.receipt_id=h.source_receipt_id
            WHERE h.bill_no='S529'
            """);
        raw.update("""
            INSERT INTO outsourcing_pool_scrap(bill_no,supplier_id,bill_date,status,created_by)
            SELECT 'P529',id,date '2026-05-10','AUDITED','529' FROM md_supplier WHERE code='SUP527'
            """);
        raw.update("""
            INSERT INTO outsourcing_pool_scrap_line(document_id,line_no,material_id,qty,reason)
            SELECT h.id,1,p.id,4,'破损' FROM outsourcing_pool_scrap h,md_product p WHERE h.bill_no='P529' AND p.code='CP-001'
            """);
        raw.update("""
            INSERT INTO outsourcing_vendor_pool_balance(supplier_id,material_id,qty_balance,total_opening_qty,total_scrap_qty)
            SELECT s.id,p.id,6,10,4 FROM md_supplier s,md_product p WHERE s.code='SUP527' AND p.code='CP-001'
            """);
        raw.update("""
            INSERT INTO prod_routing(code,name,is_template,status,created_by,updated_by)
            VALUES ('RT529','共用路线',true,'ENABLED',gen_random_uuid(),gen_random_uuid())
            """);
        raw.update("""
            INSERT INTO prod_product_routing(product_id,routing_id,updated_by)
            SELECT p.id,r.id,gen_random_uuid() FROM md_product p,prod_routing r WHERE p.code='CP-001' AND r.code='RT529'
            """);
        raw.update("""
            INSERT INTO prod_routing_step(routing_id,seq,step_name,exec_mode,workshop,next_destination)
            SELECT id,1,'冲压','IN_HOUSE','车间529','入库' FROM prod_routing WHERE code='RT529'
            """);
        var production=business("production");
        number(production,"/routingSummary/enabledRoutingCount","1");
        number(production,"/routingSummary/steps/0/taskCount","1");
        number(production,"/workshopOutput/0/achievementRate","50");
        number(production,"/overdueTasks/0/remainingQty","8");
        int qty=1;
        for (var kind:List.of("MATERIAL","COMPLETION_FINAL","OUTSOURCING","OUTSOURCING_POOL"))
            number(production,"/scrapSummary/"+kind+"/totalQty",String.valueOf(qty++));
        var vendor=business("outsourcing","vendor","SUP527");
        number(vendor,"/vendorPoolBalances/0/qtyBalance","6");
        number(vendor,"/openWorkOrderCount","1");
        number(vendor,"/overdueWorkOrders/0/remainingQty","9");
        number(vendor,"/periodSummary/receivedQty","3");
        number(vendor,"/periodSummary/poolScrapQty","4");
        assertThat(read("analytics/outsourcing").required("periodSummary").isNull()).isTrue();
        disable("production.task.read");
        var docs=business("production");
        assertThat(docs.required("workshopOutput").isNull()).isTrue();
        assertThat(docs.at("/routingSummary/steps").isNull()).isTrue();
        number(docs,"/scrapSummary/MATERIAL/totalQty","1");
        disable("production.document.read");
        for (var name:List.of("production","outsourcing")) call(get(API+"analytics/"+name).header("Authorization",bearer),403);
    }

}
