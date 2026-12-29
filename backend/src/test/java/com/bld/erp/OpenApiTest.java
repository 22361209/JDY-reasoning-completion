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

    private void access(String... scopes) {
        var request=new MockHttpServletRequest();
        var token=new OpenAccess(id,"查询",prefix,row(),Set.of(scopes),false,null);
        request.setAttribute(OpenAccess.ATTRIBUTE,token);
        RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(request));
        TenantContext.setTenant(token.account());
    }

    @Test void shortageNeedsBothPermissionsAndDoesNotReadHiddenDetails() {
        var tenant=mock(TenantJdbc.class);
        var service=new OpenQueries(tenant,mock(StockSnapshotQueryService.class));
        for (String scope:List.of("inventory.stock.view","sales.order.read")) {
            access(scope);
            assertEquals(403,assertThrows(ResponseStatusException.class,()->service.query("shortage",Map.of()))
                .getStatusCode().value());
        }
        verifyNoInteractions(tenant);
        access("inventory.stock.view","sales.order.read");
        when(tenant.queryForList(contains("FROM md_product p"),eq(""),eq(""),eq("X"),eq(20),eq(0)))
            .thenAnswer(i->List.of(new HashMap<>(Map.of("productId","P","availableQty",new BigDecimal("2.0001"),
                "onHandQty",new BigDecimal("3"),"lockedQty",new BigDecimal("0.9999")))));
        when(tenant.queryForList(contains("FROM sales_order h"),eq("P"),eq(""),eq("")))
            .thenAnswer(i->List.of(new HashMap<>(Map.of("product","P","total",new BigDecimal("4.1234"),"rn",1,"remaining",new BigDecimal("4.1234")))));
        var result=service.query("shortage",Map.of("q"," X ")).items().getFirst();
        assertEquals(new BigDecimal("2.1233"),result.get("immediateShortageQty"));
        assertEquals(new BigDecimal("2.1233"),result.get("netShortageQty"));
        assertNull(result.get("purchaseInTransitQty"));
        assertEquals(false,result.get("purchaseIncluded"));
        assertEquals(List.of("purchaseInTransit","productionInProgress"),result.get("excludedSupply"));
        assertEquals(false,result.get("purchaseDetailsIncluded"));
        assertEquals(false,result.get("productionIncluded"));
        assertTrue(result.containsKey("productionInProgressQty"));
        assertNull(result.get("productionInProgressQty"));
        assertEquals(List.of(),result.get("productionTasks"));
        assertEquals(List.of(),result.get("purchaseOrders"));
        verify(tenant,times(2)).queryForList(anyString(),any(Object[].class));
        access("inventory.stock.view","sales.order.read","purchase.order.read");
        when(tenant.queryForList(contains("JOIN supply s"),eq("P"),eq(""),eq("")))
            .thenAnswer(i->List.of(new HashMap<>(Map.of("product","P","total",new BigDecimal("1.1"),"remaining",new BigDecimal("1.1")))));
        var purchased=service.query("shortage",Map.of("q","X")).items().getFirst();
        assertEquals(new BigDecimal("1.0233"),purchased.get("netShortageQty"));
        assertEquals(List.of("productionInProgress"),purchased.get("excludedSupply"));
        access("inventory.stock.view","sales.order.read","purchase.order.read","production.task.read");
        when(tenant.queryForList(contains("production_task_parent_balance"),eq("P"),eq(""),eq("")))
            .thenReturn(List.of(new HashMap<>(Map.of("product","P","total",BigDecimal.TEN,"workshop","车间","remaining",BigDecimal.TEN))));
        var full=service.query("shortage",Map.of("q","X")).items().getFirst();
        assertEquals(BigDecimal.ZERO,full.get("netShortageQty"));
        assertEquals(true,full.get("purchaseDetailsIncluded"));
        assertEquals(BigDecimal.TEN,full.get("productionInProgressQty"));
        assertEquals(List.of(Map.of("workshop","车间","inProgressQty",BigDecimal.TEN)),full.get("productionTasks"));
    }

    @Test void ordersLoadOneBatchWithStrippedFilterAndKeepHeader() {
        access("sales.order.read","purchase.order.read");
        for (String path:List.of("sales-orders","purchase-orders")) {
            var tenant=mock(TenantJdbc.class);
            var service=new OpenQueries(tenant,mock(StockSnapshotQueryService.class));
            when(tenant.queryForList(contains("HAVING bool_or"),eq(""),eq(""),eq(""),eq(""),
                isNull(),isNull(),eq("MX"),eq(20),eq(0))).thenReturn(List.of(
                    new HashMap<>(Map.of("orderId","A","billNo","1","lineCount",1)),new HashMap<>(Map.of("orderId","B","billNo","2","lineCount",1))));
            when(tenant.queryForList(contains("l.order_id=ANY"),anyString())).thenReturn(List.of(
                new HashMap<>(Map.of("orderId","B","lineNo",1)),new HashMap<>(Map.of("orderId","A","lineNo",2))));
            var items=service.query(path,Map.of("product"," MX ")).items();
            assertEquals(List.of(Map.of("billNo","1","lineCount",1,"linesTruncated",false,"lines",List.of(Map.of("lineNo",2))),
                Map.of("billNo","2","lineCount",1,"linesTruncated",false,"lines",List.of(Map.of("lineNo",1)))),items);
            verify(tenant,times(2)).queryForList(anyString(),any(Object[].class));
        }
    }

    @Test void analyticsRejectsBadPeriodsAndBoundsBeforeSql() {
        var tenant=mock(TenantJdbc.class);
        var service=new OpenQueries(tenant,mock(StockSnapshotQueryService.class));
        access("inventory.stock.view");
        assertEquals(403,assertThrows(ResponseStatusException.class,()->service.analytics(Map.of())).getStatusCode().value());
        access("sales.order.read");
        assertEquals(403,assertThrows(ResponseStatusException.class,()->service.analytics(Map.of(
            "dateFrom","2026-01-01","dateTo","2026-02-01","basis","OUTBOUND"))).getStatusCode().value());
        var dates=Map.of("dateFrom","2026-01-01","dateTo","2026-12-31");
        for (var bad:List.of(Map.of("dateFrom","2026-02-29"),Map.of("dateFrom","2027-01-01"),
            Map.of("dateFrom","2020-01-01"),Map.of("topN","0"),Map.of("topN","51"),Map.of("basis","X"),Map.of("currency","INVALID"),
            Map.of("compareFrom","2024-01-01"),Map.of("comparePreviousYear","1"))) {
            var args=new HashMap<>(dates);
            args.putAll(bad);
            assertEquals(400,assertThrows(ResponseStatusException.class,()->service.analytics(args)).getStatusCode().value());
        }
        assertThrows(ResponseStatusException.class,()->service.analytics(Map.of()));
        verifyNoInteractions(tenant);

        var outbound=Map.of("dateFrom","2026-01-01","dateTo","2026-02-01","basis","OUTBOUND");
        access("sales.order.read","sales.out.read");
        service.analytics(outbound);
        access("sales.order.read");
        assertEquals(403,assertThrows(ResponseStatusException.class,()->service.analytics(outbound)).getStatusCode().value());
        verify(tenant,times(1)).queryForList(contains("signed_sales"),any(Object[].class));
    }

    private List<Map<String,Object>> customer(String code,int qty,int amount) {
        var total=Map.<String,Object>of("known_base",BigDecimal.valueOf(amount),"missing_fx",0L,"orders",1L,"products",1L,"customers",1L,"qty",BigDecimal.valueOf(qty));
        var money=Map.<String,Object>of("orders",1L,"currency","CNY","amount",BigDecimal.valueOf(amount),"qty",BigDecimal.valueOf(qty));
        var line=new HashMap<>(total);
        line.putAll(Map.of("cid",code,"customerCode",code,"customerName",code));
        var part=new HashMap<>(money);
        part.put("cid",code);
        return List.of(total,money,line,part);
    }

    @Test void analyticsComparesAllCustomersBeforeTakingTopN() {
        access("sales.order.read");
        var tenant=mock(TenantJdbc.class);
        var service=new OpenQueries(tenant,mock(StockSnapshotQueryService.class));
        var rows=new ArrayList<>(customer("all",14,200).subList(0,2));
        rows.addAll(customer("A",4,150).subList(2,4));
        rows.addAll(customer("B",10,50).subList(2,4));
        var prior=new ArrayList<>(customer("all",15,160).subList(0,2));
        prior.addAll(customer("A",12,140).subList(2,4));
        prior.addAll(customer("C",3,20).subList(2,4));
        when(tenant.queryForList(contains("GROUPING SETS"),any(Object[].class))).thenReturn(rows).thenReturn(prior);
        var data=json.valueToTree(service.analytics(Map.of("dateFrom","2026-01-01","dateTo","2026-12-31",
            "comparePreviousYear","true","topN","1")));
        assertEquals(1,data.at("/comparison/byCurrencyComparison").size());
        assertEquals("A",data.at("/topCustomersByAmount/0/customerCode").asText());
        assertEquals("B",data.at("/topCustomersByQty/0/customerCode").asText());
        assertEquals("DOWN",data.at("/comparison/qtyTrend").asText());
        assertEquals("UP",data.at("/comparison/amountTrend").asText());
        assertEquals(25,data.at("/comparison/amountGrowthRate").asInt());
        assertEquals(2,data.at("/comparison/customerChangeSummary/growingCount").asInt());
        assertEquals(1,data.at("/comparison/customerChangeSummary/newCount").asInt());
        assertEquals(1,data.at("/comparison/customerChangeSummary/churnedCount").asInt());
        assertEquals("C",data.at("/comparison/decliningCustomers/0/customerCode").asText());
        assertEquals(1,data.at("/comparison/growingCustomers").size());
    }

    @Test void businessRoutesCheckEveryPermissionAndRejectInvalidInputsBeforeSql() {
        var tenant=mock(TenantJdbc.class);
        var service=new OpenAnalytics(tenant,null,null,json);
        access("master.supplierMaterialPrice.read");
        for (var route:List.of("sales-trends","inventory","inventory-movements","bom-kitting","trade-and-margin")) {
            assertFalse(OpenAccess.allowed("POST",OpenAccess.ROOT+"/analytics/"+route));
            assertEquals(403,assertThrows(ResponseStatusException.class,()->service.query(route,Map.of())).getStatusCode().value());
        }
        access("inventory.stock.view","sales.order.read");
        assertEquals(403,assertThrows(ResponseStatusException.class,()->service.query("bom-kitting",Map.of("mode","PLAN"))).getStatusCode().value());
        assertEquals(403,assertThrows(ResponseStatusException.class,()->service.query("sales-trends",Map.of("basis","OUTBOUND"))).getStatusCode().value());
        access("inventory.stock.view","production.task.read","sales.order.read","purchase.in.read");
        for (var args:List.of(Map.of("productCode","P"),Map.of("mode","PLAN","qty","1"),Map.of("mode","TASK","size","51"),
                Map.of("productCode","P","qty","1.00001"),Map.of("productCode","P","qty","0")))
            assertEquals(400,assertThrows(ResponseStatusException.class,()->service.query("bom-kitting",args)).getStatusCode().value());
        for (var route:List.of("sales-trends","inventory-movements","trade-and-margin"))
            for (var from:List.of("2026-02-29","0000-01-01","2021-01-01","2026-06-02"))
                assertEquals(400,assertThrows(ResponseStatusException.class,()->service.query(route,
                    Map.of("dateFrom",from,"dateTo","2026-06-01"))).getStatusCode().value());
        for (var args:List.of(Map.of("dormantDays","3651"),Map.of("q","abc\n"),Map.of("accountSetId","X")))
            assertEquals(400,assertThrows(ResponseStatusException.class,()->service.query("inventory",args)).getStatusCode().value());
        verifyNoInteractions(tenant);
    }

    @Test void referencePricesCannotUseInboundWithoutItsLiveScope() throws Exception {
        access("inventory.stock.view","sales.out.read","master.supplierMaterialPrice.read");
        var tenant=mock(TenantJdbc.class);
        var service=new OpenAnalytics(tenant,mock(com.bld.erp.masterdata.costing.CostService.class),null,json);
        var product=Map.<String,Object>of("pid",id,"code","P","name","物料","lines",1,"customerCode","C","customerName","甲");
        when(tenant.queryForList(contains("GROUP BY pid,code,name,spec,unit,category"),any(Object[].class)))
            .thenAnswer(call->List.of(new HashMap<>(product)));
        when(tenant.queryForList(contains("count(*) AS lines"),any(Object[].class))).thenReturn(List.of(product));
        when(tenant.queryForList(contains("AS priority"),eq(true),any(UUID[].class)))
            .thenReturn(List.of(Map.of("id",id,"source","PURCHASE_IN","currency","CNY","price",BigDecimal.TEN,"unit","只")));
        var inv=json.readTree(service.query("inventory",Map.of()));
        var trade=json.readTree(service.query("trade-and-margin",Map.of("dateFrom","2026-01-01","dateTo","2026-12-31")));
        for (var block:List.of(inv.required("referenceValuation"),trade.required("referenceMargin"))) {
            assertFalse(block.toString().contains("PURCHASE_IN"));
            assertFalse(block.required("costBasis").asText().contains("入库"));
        }
        assertEquals(1,inv.at("/referenceValuation/missingPriceSkuCount").asInt());
        assertEquals(1,trade.at("/referenceMargin/missingCostLineCount").asInt());
        assertTrue(trade.at("/referenceMargin/marginAmount").isNull());
        assertTrue(trade.required("purchaseInboundNet").isNull());
        verify(tenant,times(2)).queryForList(contains("WHERE ? AND l.product_id=p.id"),eq(false),any(UUID[].class));
        access("purchase.in.read");
        var gross=json.readTree(service.query("trade-and-margin",Map.of("dateFrom","2026-01-01","dateTo","2026-12-31")));
        assertFalse(gross.required("purchaseInboundNet").required("returnsIncluded").asBoolean());
        verify(tenant,never()).queryForList(contains("FROM purchase_return"),any(Object[].class));
    }

    @Test void documentPageHasConstantQueryCount() {
        access("production.task.read","inventory.stock.view");
        var bills=java.util.stream.IntStream.range(0,50).mapToObj(i->"B"+i).toList();
        for (var mode:List.of("PLAN","TASK")) {
            var tenant=mock(TenantJdbc.class);
            when(tenant.queryForList(anyString(),eq(String.class),any(Object[].class))).thenReturn(bills);
            new OpenAnalytics(tenant,null,null,json).query("bom-kitting",Map.of("mode",mode,"size","50"));
            assertEquals(mode.equals("PLAN")?2:3,mockingDetails(tenant).getInvocations().size());
            if (mode.equals("TASK"))
                verify(tenant,times(2)).queryForList(contains("doc.bill_no=ANY(?::text[])"),any(Object[].class));
        }
    }

    @Test void restrictedInventorySkipsCostQueriesAndCapsUtf8() throws Exception {
        access("inventory.stock.view");
        var tenant=mock(TenantJdbc.class);
        var service=new OpenAnalytics(tenant,null,null,json);
        var result=json.readTree(service.query("inventory",Map.of()));
        assertTrue(result.required("referenceValuation").isNull());
        assertFalse(result.required("valuationIncluded").asBoolean());
        verify(tenant,never()).queryForList(contains("purchase_in"),any(Object[].class));
        when(tenant.queryForList(contains("AS \"skuCount\""),any(Object[].class)))
            .thenReturn(Collections.nCopies(101,Map.of("category","A")));
        var capped=json.readTree(service.query("inventory",Map.of()));
        for (var key:List.of("categoryDistribution","warehouseDistribution")) {
            assertEquals(100,capped.required(key).size());
            assertTrue(capped.required(key+"Truncated").asBoolean());
        }
        when(tenant.queryForList(contains("AS \"skuCount\""),any(Object[].class)))
            .thenReturn(List.of(Map.of("category","汉".repeat(1500000))));
        assertEquals(413,assertThrows(ResponseStatusException.class,()->service.query("inventory",Map.of())).getStatusCode().value());
    }

    @Test void specAndAllowListAgree() {
        var spec=json.valueToTree(OpenSpec.document());
        assertEquals("3.1.0",spec.path("openapi").asText());
        assertEquals(22,spec.path("paths").size());
        String fields="/get/responses/200/content/application~1json/schema/properties";
        var shortage=spec.at("/paths/~1shortage"+fields+"/items/items/properties");
        assertTrue(shortage.has("purchaseIncluded") && shortage.has("excludedSupply"));
        for (String key:List.of("salesOrders","purchaseOrders","productionTasks"))
            assertEquals(20,shortage.path(key).path("maxItems").asInt());
        for (String route:List.of("sales-orders","purchase-orders")) {
            var path=spec.at("/paths/~1"+route);
            assertEquals(50,path.at(fields+"/items/items/properties/lines/maxItems").asInt());
            assertTrue(path.at(fields+"/items/items/properties").has("linesTruncated"));
            assertTrue(path.at(fields+"/items/items/properties/lines/items/properties").has("spec"));
            for (String key:List.of("product","dateFrom","dateTo")) assertTrue(path.at("/get/parameters").toString().contains(key));
        }
        var vendor=spec.at("/paths/~1analytics~1outsourcing/get/parameters");
        assertFalse(vendor.get(0).required("required").asBoolean());
        assertEquals(50,spec.at("/paths/~1analytics~1purchase"+fields+"/overduePurchaseOrders/maxItems").asInt());
        assertEquals(20,spec.at("/paths/~1analytics~1quality"+fields+"/openFailedTodos/properties/items/maxItems").asInt());
        assertEquals(4,spec.at("/paths/~1analytics~1production"+fields+"/scrapSummary/properties").size());
        assertTrue(spec.at("/paths/~1analytics~1boss-brief"+fields).has("excludedSections"));
        var trade=spec.at("/paths/~1analytics~1trade-and-margin"+fields);
        assertTrue(trade.at("/referenceMargin/properties").has("marginGrowthRate"));
        assertTrue(trade.at("/purchaseInboundNet/properties").has("returnsIncluded"));
        assertTrue(trade.at("/salesOutboundNet/properties").has("totalAmount"));
        assertEquals(100,spec.at("/paths/~1analytics~1sales-trends"+fields+"/categoryShare/maxItems").asInt());
        assertEquals(100,spec.at("/paths/~1analytics~1bom-kitting"+fields+"/items/items/properties/bottlenecks/maxItems").asInt());
        var stats=spec.at("/paths/~1analytics~1sales"+fields);
        assertEquals(2,stats.at("/period/properties/basis/enum").size());
        assertTrue(stats.at("/summary/properties").has("missingFxCount"));
        assertTrue(stats.has("topCustomersByAmount") && stats.has("topCustomersByQty"));
        assertTrue(stats.at("/comparison/properties").has("customerChangeSummary"));
        assertEquals("apiKey",spec.at("/components/securitySchemes/session/type").asText());
        assertEquals(2,spec.at("/paths/~1openapi.json/get/security").size());
        spec.path("paths").fields().forEachRemaining(e->{
            String method=e.getValue().has("post")?"POST":"GET";
            assertTrue(OpenAccess.allowed(method,OpenAccess.ROOT+e.getKey()));
            if (method.equals("POST")) assertTrue(e.getValue().at("/post/parameters/0/required").asBoolean());
        });
    }

    @Test void closingAnalyticsRejectUnrelatedScopesAndInvalidRangesBeforeSql() {
        var tenant=mock(TenantJdbc.class);
        var service=new OpenAnalytics(tenant,null,null,json);
        assertTrue(OpenAccess.LABELS.keySet().stream().noneMatch(s->s.endsWith(".audit")));
        access("production.routing.read","purchase.in.read","purchase.return.read");
        for (String route:List.of("purchase","production","outsourcing","quality","boss-brief")) {
            assertFalse(OpenAccess.allowed("POST",OpenAccess.ROOT+"/analytics/"+route));
            assertEquals(403,assertThrows(ResponseStatusException.class,()->service.query(route,Map.of())).getStatusCode().value());
        }
        access("purchase.order.read","production.document.read","quality.inspection.view");
        for (String route:List.of("purchase","production","outsourcing","quality")) {
            for (var args:List.of(Map.of("dateTo","2026-12-29"),Map.of("dateFrom","2026-02-29","dateTo","2026-12-29"),
                    Map.of("dateFrom","2020-02-29","dateTo","2025-03-01"),Map.of("topN","51"),
                    Map.of("product","　"),Map.of("product","P\t"),Map.of("accountSetId","other")))
                assertEquals(400,assertThrows(ResponseStatusException.class,()->service.query(route,args)).getStatusCode().value());
        }
        assertEquals(400,assertThrows(ResponseStatusException.class,()->service.query("boss-brief",Map.of("window","YEAR"))).getStatusCode().value());
        verifyNoInteractions(tenant);
    }

    @Test void eachBriefScopeWorksAloneAndOnlyVisibleSqlRuns() throws Exception {
        for (var entry:OpenAccess.BRIEF.entrySet()) {
            access(entry.getValue());
            var tenant=mock(TenantJdbc.class);
            var service=new OpenAnalytics(tenant,null,null,json);
            var data=json.readTree(service.query("boss-brief",Map.of("window","WEEK")));
            var today=AccountTimeZone.today();
            assertEquals(today.with(java.time.DayOfWeek.MONDAY).toString(),data.required("dateFrom").asText());
            assertEquals(today.toString(),data.required("dateTo").asText());
            assertEquals(1,data.required("includedSections").size());
            assertEquals(6,data.required("excludedSections").size());
            for (var key:OpenAccess.BRIEF.keySet()) {
                assertEquals(key.equals(entry.getKey()),data.required(key).isObject());
                assertEquals(key.equals(entry.getKey()),data.required(key+"Included").asBoolean());
            }
            for (var call:mockingDetails(tenant).getInvocations()) {
                assertTrue(call.getMethod().getName().startsWith("query"));
                String sql=call.getArgument(0);
                assertFalse(sql.toLowerCase(Locale.ROOT).contains("current_date"));
                if (!entry.getKey().equals("quality")) assertFalse(sql.contains("quality_inspection"));
                if (!entry.getKey().equals("outsourcing")) assertFalse(sql.contains("outsourcing_work_order"));
            }
        }
    }

    @Test void taskAndScrapScopesDoNotReadOneAnother() throws Exception {
        var dates=Map.of("dateFrom","2024-02-29","dateTo","2029-02-28");
        for (var scope:List.of("production.task.read","production.document.read")) {
            access(scope);
            var tenant=mock(TenantJdbc.class);
            var data=json.readTree(new OpenAnalytics(tenant,null,null,json).query("production",dates));
            boolean tasks=scope.equals("production.task.read");
            assertEquals(tasks,data.required("tasksIncluded").asBoolean());
            assertEquals(tasks,data.required("workshopOutput").isArray());
            assertEquals(tasks,data.required("scrapSummary").isNull());
            assertFalse(data.required("routingIncluded").asBoolean());
            assertTrue(data.required("routingSummary").isNull());
            assertEquals(tasks?2:1,mockingDetails(tenant).getInvocations().size());
        }
    }

}
