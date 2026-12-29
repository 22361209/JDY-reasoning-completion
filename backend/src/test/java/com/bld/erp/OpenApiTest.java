package com.bld.erp;

import com.bld.erp.collaboration.TaskService;
import com.bld.erp.open.*;
import com.bld.erp.purchase.application.PurchaseOrderAppService;
import com.bld.erp.sales.application.SalesOrderAppService;
import com.bld.erp.shared.application.*;
import com.bld.erp.system.application.ApiTokens;
import com.bld.erp.system.security.*;
import com.bld.erp.system.tenant.*;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.math.BigDecimal;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.*;
import org.springframework.http.HttpStatus;
import org.springframework.mock.web.*;
import org.springframework.web.context.request.*;
import org.springframework.web.method.HandlerMethod;
import org.springframework.web.server.ResponseStatusException;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class OpenApiTest {
    private final ObjectMapper json=com.fasterxml.jackson.databind.json.JsonMapper.builder().findAndAddModules().build();
    private final UUID id=UUID.randomUUID(), account=UUID.randomUUID(), role=UUID.randomUUID();
    private final String secret="bld_live_"+"c".repeat(64), prefix=secret.substring(0,17);
    private final PlatformJdbc db=mock(PlatformJdbc.class);
    private final CurrentPermissionService permissions=mock(CurrentPermissionService.class);
    private final CurrentSessionService sessions=mock(CurrentSessionService.class);
    private final OperationLogService logs=mock(OperationLogService.class);
    private final ApiTokens tokens=new ApiTokens(db,permissions,sessions,logs);

    private Map<String,Object> row() {
        var row=new HashMap<String,Object>();
        row.put("token_id",id);
        row.put("token_hash",OpenAccess.digest(secret));
        row.put("token_name","接单");
        row.put("token_prefix",prefix);
        row.put("id",account.toString());
        row.put("role_id",role);
        row.put("enabled",true);
        row.put("databaseId",UUID.randomUUID().toString());
        row.put("routeVersion",1L);
        row.put("status","READY");
        row.put("scopes","[\"inventory.stock.view\",\"sales.order.create\",\"sales.order.read\"]");
        return row;
    }

    @AfterEach void release() {
        RequestContextHolder.resetRequestAttributes();
        TenantContext.clear();
    }

    @Test void issueStoresOnlyDigestAndRevokeChecksVersion() {
        var c=new ApiTokens.Create("接单",account,"WAREHOUSE",List.of("inventory.stock.view"),false,60,null);
        assertEquals(403,assertThrows(ResponseStatusException.class,()->tokens.create(c)).getStatusCode().value());
        when(permissions.platformAdmin()).thenReturn(true);
        when(sessions.currentUserId()).thenReturn(id.toString());
        when(db.queryForList(contains("FOR SHARE"),eq(account),eq("WAREHOUSE"))).thenReturn(List.of(Map.of("id",account)));
        var created=tokens.create(c);
        String token=created.token();
        assertFalse(created.toString().contains(token));
        assertEquals(token,json.valueToTree(created).path("token").asText());
        assertTrue(token.matches("bld_live_[0-9a-f]{64}"));
        verify(db).update(contains("INSERT INTO sys_api_token"),eq(created.id()),eq("接单"),
            eq(token.substring(0,17)),eq(OpenAccess.digest(token)),eq(account),eq("WAREHOUSE"),
            eq("[\"inventory.stock.view\"]"),eq(false),eq(60),isNull(),eq(id.toString()));
        assertEquals(409,assertThrows(ResponseStatusException.class,
            ()->tokens.revoke(new ApiTokens.Revoke(id,3L))).getStatusCode().value());
        when(db.queryForList(contains("version=? AND revoked_at IS NULL"),eq(String.class),eq(id.toString()),eq(id),eq(0L)))
            .thenReturn(List.of(prefix));
        tokens.revoke(new ApiTokens.Revoke(id,0L));
        verify(logs,times(2)).logPlatform(argThat(cmd->!cmd.toString().contains(token)));
        assertThrows(ResponseStatusException.class,()->tokens.create(new ApiTokens.Create("接单",account,
            "WAREHOUSE",List.of("sales.order.audit"),false,60,null)));
    }

    @Test void eachCallRevalidatesDigestExpiryAndRevocation() {
        var expired=row();
        expired.put("expires_at",Timestamp.from(Instant.EPOCH));
        var wrong=row();
        wrong.put("token_hash","a".repeat(64));
        when(db.queryForList(contains("t.revoked_at IS NULL"),eq(OpenAccess.digest(secret))))
            .thenReturn(List.of(row())).thenReturn(List.of()).thenReturn(List.of(expired)).thenReturn(List.of(wrong));
        when(db.queryForList(contains("p.role_id"),eq(String.class),eq(role)))
            .thenReturn(List.of("inventory.stock.view","purchase.order.read","sales.order.create"));
        var remote="1".repeat(64);
        when(db.update(contains("minute_calls"),eq(remote),eq(id))).thenReturn(1);
        var access=tokens.authenticate(secret,List.of(),remote+"suffix");
        assertEquals(Set.of("inventory.stock.view"),access.scopes());
        assertFalse(access.allowWriteDraft());
        for(int i=0;i<3;i++)
            assertEquals(401,assertThrows(ResponseStatusException.class,()->tokens.authenticate(secret,List.of(),"ip")).getStatusCode().value());
        verify(db,times(4)).queryForList(contains("a.enabled AND a.status='READY'"),eq(OpenAccess.digest(secret)));
    }

    private MockHttpServletResponse request(String method,String path,String accountHeader) throws Exception {
        var request=new MockHttpServletRequest(method,path);
        request.addHeader("Authorization","Bearer "+secret);
        if (accountHeader!=null) request.addHeader("X-Account-Set-Id",accountHeader);
        var response=new MockHttpServletResponse();
        new OpenTokenFilter(tokens).doFilter(request,response,(req,res)->fail("denied route dispatched"));
        return response;
    }

    @Test void rejectsOtherAccountsAndAllUndeclaredOperations() throws Exception {
        for(String path:List.of("/api/system/api-tokens","/api/users","/api/roles","/api/sales-orders/1/audit",
                "/api/open/v1/stock/audit","/api/open/v1/drafts/purchase-orders/reverse","/api/system/login"))
            assertEquals(403,request("POST",path,null).getStatus());
        assertEquals(403,request("DELETE","/api/open/v1/stock",null).getStatus());
        verifyNoInteractions(db);
        when(db.queryForList(contains("t.token_hash=?"),eq(OpenAccess.digest(secret)))).thenAnswer(i->List.of(row()));
        assertEquals(403,request("GET","/api/open/v1/stock",UUID.randomUUID().toString()).getStatus());
        var response=request("GET","/api/open/v1/stock",account.toString());
        assertEquals(429,response.getStatus());
        assertTrue(Integer.parseInt(response.getHeader("Retry-After"))>0);
        assertFalse(response.getContentAsString().contains(secret));
        assertEquals("application/json;charset=UTF-8",response.getContentType());
        assertEquals(429,json.readTree(response.getContentAsString()).path("status").intValue());
        verify(db).update(contains("minute_calls<rate_limit_per_min"),anyString(),eq(id));
    }

    @Test void cookieOnlyStopsBeforeTenantAndOnlySpecMayUseBrowserSession() throws Exception {
        var filter=new OpenTokenFilter(tokens);
        for (String path:List.of("whoami","stock","drafts/sales-orders")) {
            var request=new MockHttpServletRequest("GET",OpenAccess.ROOT+"/"+path);
            request.setSession(new MockHttpSession());
            var response=new MockHttpServletResponse();
            filter.doFilter(request,response,(req,res)->fail("cookie dispatched"));
            assertEquals(401,response.getStatus());
            assertEquals("no-store",response.getHeader("Cache-Control"));
            assertTrue(response.getContentAsString().contains("有效的访问凭据"));
        }
        var response=new MockHttpServletResponse();
        filter.doFilter(new MockHttpServletRequest("GET",OpenAccess.ROOT+"/openapi.json"),response,
            (req,res)->response.setStatus(204));
        assertEquals(204,response.getStatus());
        verifyNoInteractions(db);
    }

    @Test void bindsTenantAndReleasesLeaseWithoutBrowserSession() {
        var registry=mock(TenantDataSourceRegistry.class);
        var lease=mock(TenantDataSourceRegistry.Lease.class);
        when(registry.acquire()).thenReturn(lease);
        var interceptor=new TenantContextInterceptor(sessions,registry,mock(TenantJdbc.class));
        var request=new MockHttpServletRequest("GET","/api/open/v1/whoami");
        request.setAttribute(OpenAccess.ATTRIBUTE,new OpenAccess(id,"接单",prefix,row(),Set.of(),false,null));
        var response=new MockHttpServletResponse();
        var handler=mock(HandlerMethod.class);
        assertTrue(interceptor.preHandle(request,response,handler));
        assertEquals(account.toString(),TenantContext.requireTenant().accountSetId());
        interceptor.afterCompletion(request,response,handler,null);
        verify(lease).close();
        verifyNoInteractions(sessions);
        assertTrue(TenantContext.current().isEmpty());
    }

    @Test void singleDraftAuditAndReviewOnReplay() {
        var request=new MockHttpServletRequest();
        var access=new OpenAccess(id,"接单",prefix,row(),Set.of(OpenAccess.SALES,"sales.order.read"),true,null);
        request.setAttribute(OpenAccess.ATTRIBUTE,access);
        RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(request));
        TenantContext.setTenant(access.account());
        assertThrows(ResponseStatusException.class,()->access.check(OpenAccess.PURCHASE));
        var tenant=mock(TenantJdbc.class);
        var sales=mock(SalesOrderAppService.class);
        var tasks=mock(TaskService.class);
        var drafts=new OpenDrafts(tenant,sales,mock(PurchaseOrderAppService.class),mock(PurchaseWriteCoordinator.class),
            logs,tasks,json,sessions);
        var reviewer=Optional.of(new OpenDrafts.Reviewer(role,"审核人"));
        var lines=List.of(new OpenDrafts.Line("P","W",BigDecimal.ONE,BigDecimal.TEN,BigDecimal.ZERO,null));
        var draft=new OpenDrafts.Draft("C",java.time.LocalDate.of(2026,12,29),null,lines);
        assertThrows(ResponseStatusException.class,()->drafts.create(true,"",draft,reviewer));
        var receipt=new AtomicReference<String>();
        when(tenant.queryForList(contains("WHERE dedup_key"),anyString())).thenAnswer(i->
            receipt.get()==null?List.of():List.of(Map.of("digest",receipt.get(),"number","SO-1")));
        when(sales.saveDraft(any())).thenReturn(Map.of("billNo","SO-1","id",account.toString()));
        doAnswer(i->{receipt.set(i.getArgument(6));return null;}).when(tasks)
            .requestDraftReview(eq(role),eq("审核人"),eq(true),eq(account),eq("SO-1"),anyString(),anyString());
        assertEquals(new OpenDrafts.Result("SO-1","DRAFT",false),drafts.create(true,"r1",draft,reviewer));
        var equivalent=new OpenDrafts.Draft("C",draft.billDate(),null,List.of(
            new OpenDrafts.Line("P","W",new BigDecimal("1.000"),new BigDecimal("10.00"),BigDecimal.ZERO,null)));
        assertTrue(drafts.create(true,"r1",equivalent,Optional.empty()).replayed());
        verify(tenant,times(2)).queryForList(contains("WHERE dedup_key"),eq("api/"+id+"/"+OpenAccess.digest("r1")));
        assertEquals(409,assertThrows(ResponseStatusException.class,()->drafts.create(true,"r1",
            new OpenDrafts.Draft("Z",null,null,lines),reviewer)).getStatusCode().value());
        request.setAttribute(OpenAccess.ATTRIBUTE,new OpenAccess(id,"接单",prefix,access.account(),
            Set.of(OpenAccess.PURCHASE,"purchase.order.read"),true,null));
        assertEquals(409,assertThrows(ResponseStatusException.class,()->drafts.create(false,"r1",draft,reviewer))
            .getStatusCode().value());
        verify(sales).saveDraft(argThat(r->r.billNo()==null));
        verify(logs).logCurrent(argThat(cmd->cmd.reason().equals("API Token: 接单 ("+prefix+")")));
        verify(tasks).requestDraftReview(eq(role),anyString(),eq(true),eq(account),anyString(),anyString(),anyString());
        verifyNoMoreInteractions(sales,tasks);
        verifyNoInteractions(db,sessions);
    }

    @Test void purchaseCoordinatorReceivesSupplierAndOnlyNewDraft() {
        var request=new MockHttpServletRequest();
        var access=new OpenAccess(id,"接单",prefix,row(),Set.of(OpenAccess.PURCHASE,"purchase.order.read"),true,null);
        request.setAttribute(OpenAccess.ATTRIBUTE,access);
        RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(request));
        TenantContext.setTenant(access.account());
        assertEquals(access.actor(),CurrentSessionService.tenantActorName());
        assertEquals(access.actor(),new OperationActorProvider(db).currentUser().displayName());
        var tenant=mock(TenantJdbc.class);
        var purchase=mock(PurchaseOrderAppService.class);
        var writes=mock(PurchaseWriteCoordinator.class);
        var tasks=mock(TaskService.class);
        var drafts=new OpenDrafts(tenant,mock(SalesOrderAppService.class),purchase,writes,logs,tasks,json,sessions);
        var draft=new OpenDrafts.Draft("S",null,null,List.of(
            new OpenDrafts.Line("P","W",BigDecimal.ONE,BigDecimal.TEN,BigDecimal.ZERO,null)));
        assertThrows(ResponseStatusException.class,()->drafts.create(false,"k",draft,Optional.empty()));
        verifyNoInteractions(purchase,writes,tasks);
        when(writes.execute(eq("purchaseOrder"),isNull(),eq("SAVE"),isNull(),
            argThat(body->body.path("supplierCode").asText().equals("S")),any()))
            .thenAnswer(i->i.getArgument(5,java.util.function.Supplier.class).get());
        when(purchase.saveDraft(any())).thenReturn(Map.of("id",account,"billNo","PO-1"));
        assertEquals("DRAFT",drafts.create(false,"k",draft,Optional.of(new OpenDrafts.Reviewer(role,"审核人"))).status());
        verify(purchase).saveDraft(argThat(r->r.billNo()==null && r.supplierCode().equals("S")));
        verify(tasks).requestDraftReview(eq(role),anyString(),eq(false),eq(account),eq("PO-1"),anyString(),anyString());
        verifyNoMoreInteractions(purchase,tasks);
        verifyNoInteractions(sessions,db);
    }

    @Test void pageLimitsAndPricePermissionsFailBeforeSql() {
        var tenant=mock(TenantJdbc.class);
        var service=new OpenQueries(tenant,mock(StockSnapshotQueryService.class));
        assertThrows(ResponseStatusException.class,()->service.query("stock",Map.of()));
        var request=new MockHttpServletRequest();
        var access=new OpenAccess(id,"接单",prefix,row(),Set.of("master.customerMaterialPrice.read"),false,null);
        request.setAttribute(OpenAccess.ATTRIBUTE,access);
        RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(request));
        TenantContext.setTenant(access.account());
        for (var filter:List.of(Map.of("size","101"),Map.of("page","0"),Map.of("page","201"),
                Map.of("partnerType","supplier"))) {
            assertThrows(ResponseStatusException.class,()->service.query("prices/history",filter));
        }
        assertThrows(ResponseStatusException.class,()->service.query("stock",Map.of()));
        verifyNoInteractions(tenant);
        service.query("prices/history",Map.of("page","2","size","5","q","ABC"));
        verify(tenant).queryForList(contains("JOIN sales_out_line"),eq(false),eq("ABC"),eq(""),eq(5),eq(5));
    }

    @Test void specAndAllowListAgree() {
        var spec=json.valueToTree(OpenSpec.document());
        assertEquals("3.1.0",spec.path("openapi").asText());
        assertEquals(10,spec.path("paths").size());
        assertEquals("apiKey",spec.at("/components/securitySchemes/session/type").asText());
        assertEquals(2,spec.at("/paths/~1openapi.json/get/security").size());
        spec.path("paths").fields().forEachRemaining(e->{
            String method=e.getValue().has("post")?"POST":"GET";
            assertTrue(OpenAccess.allowed(method,OpenAccess.ROOT+e.getKey()));
            if (method.equals("POST")) assertTrue(e.getValue().at("/post/parameters/0/required").asBoolean());
        });
    }
}
