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
            "master.customerMaterialPrice.read","sales.out.read","master.product.read");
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

    private JsonNode prices() throws Exception {
        return call(get(API+"prices/history").param("partner","C416").header("Authorization",bearer),200).required("items");
    }
}
