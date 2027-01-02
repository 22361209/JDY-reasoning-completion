package com.bld.erp;

import com.bld.erp.system.tenant.*;
import java.util.*;
import org.junit.jupiter.api.*;
import org.springframework.mock.web.MockHttpSession;
import static org.assertj.core.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class TradeHttpTest extends HttpSecurityFixture {
    @Test void legacyFxHttpGuards() throws Exception {
        for (String path:List.of("delivery-notices/packing/recipients","sales-orders/FX","sales-returns/FX",
                "sales-quotes/FX","reports/sales-order-tracking","reports/sales-order-tracking/export.csv")) {
            mvc.perform(get("/api/"+path).session(session)).andExpect(status().isConflict())
                .andExpect(header().string("X-Account-Conflict","true"));
        }
        String receiptBody,returnBody;
        var fxAccount=NativeFixture.create(lifecycle,platform,owner,"FXTEST");
        var fxId=fxAccount.get("id").toString();
        var login=new com.fasterxml.jackson.databind.ObjectMapper().writeValueAsString(Map.of(
            "username",owner,"password",System.getenv("BLD_BOOTSTRAP_PASSWORD"),"accountSetCode","FXTEST"));
        var fxUser=(MockHttpSession)mvc.perform(post("/api/system/login").contentType("application/json").content(login))
            .andExpect(status().isOk()).andReturn().getRequest().getSession(false);
        try {
            TenantContext.setTenant(fxAccount);
            tenant.update("INSERT INTO sales_out(bill_no,customer_id,bill_date,currency) SELECT 'FX',id,current_date,'USD' FROM md_customer LIMIT 1");
            tenant.update("INSERT INTO purchase_in(bill_no,supplier_id,bill_date,currency) SELECT 'FX',id,current_date,'USD' FROM md_supplier LIMIT 1");
            tenant.update("""
                INSERT INTO sales_out_line(bill_id,line_no,product_id,warehouse_id,qty,unit_price,amount)
                SELECT h.id,1,p.id,w.id,1,2,2 FROM sales_out h,md_product p,md_warehouse w WHERE h.bill_no='FX' LIMIT 1
                """);
            tenant.update("INSERT INTO sales_return(bill_no,customer_id,bill_date,currency) SELECT 'FX',customer_id,current_date,'USD' FROM sales_out WHERE bill_no='FX'");
            tenant.update("INSERT INTO purchase_return(bill_no,supplier_id,bill_date) SELECT 'FX',supplier_id,current_date FROM purchase_in WHERE bill_no='FX'");
            tenant.update("""
                INSERT INTO sales_return_line(bill_id,line_no,source_out_line_id,source_out_no,source_line_no,
                    product_id,product_code_snapshot,product_name_snapshot,warehouse_id,qty,unit_price,amount)
                SELECT r.id,1,d.id,'FX',1,d.product_id,'FX','FX',d.warehouse_id,1,2,2 FROM sales_return r,
                    sales_out_line d JOIN sales_out h ON h.id=d.bill_id WHERE h.bill_no='FX' AND r.bill_no='FX'
                """);
            tenant.update("""
                INSERT INTO purchase_return_line(bill_id,line_no,source_in_no,source_line_no,product_id,warehouse_id,qty,unit_price,amount)
                SELECT r.id,1,'FX',1,p.id,w.id,1,2,2 FROM purchase_return r,md_product p,md_warehouse w WHERE r.bill_no='FX' LIMIT 1
                """);
        } finally { TenantContext.clear(); }
        mvc.perform(get("/api/sales-returns/{no}"," FX ").session(fxUser).header(HEADER,fxId))
            .andExpect(status().isOk()).andExpect(jsonPath("$.document.billNo").value("FX"));
        try {
            TenantContext.setTenant(fxAccount);
            for (var table:List.of("sales_out","purchase_in"))
                tenant.update("UPDATE "+table+" SET status='AUDITED' WHERE bill_no='FX'");
            receiptBody=tenant.queryForObject("SELECT json_build_object('id',id,'expectedVersion',version,'reason','核查')::text FROM purchase_in WHERE bill_no='FX'",String.class);
            returnBody=tenant.queryForObject("SELECT json_build_object('id',id,'expectedVersion',version)::text FROM purchase_return WHERE bill_no='FX'",String.class);
        } finally { TenantContext.clear(); }
        for (var route:List.of("sales-outs","purchase-ins"))
            mvc.perform(post("/api/"+route+"/{no}/red-reverse"," FX ").session(fxUser).header(HEADER,fxId)
                .contentType("application/json").content(route.equals("purchase-ins")?receiptBody:"{}")).andExpect(status().isConflict());
        for (var route:List.of("sales-returns","purchase-returns"))
            mvc.perform(post("/api/"+route+"/{no}/audit"," FX ").session(fxUser).header(HEADER,fxId)
                .contentType("application/json").content(route.equals("purchase-returns")?returnBody:"{}"))
                .andExpect(status().isConflict());
        for(boolean legacy:List.of(true,false)) {
            try {
                TenantContext.setTenant(fxAccount);
                for(String table:List.of("sales_out","purchase_in"))
                    tenant.update("UPDATE "+table+" SET legacy_fx_source=? WHERE bill_no='FX'",legacy);
            } finally { TenantContext.clear(); }
            for(int i=0;i<6;i++) {
                var result=mvc.perform(post("/api/test-partner-fx/"+i).session(fxUser).header(HEADER,fxId));
                result.andExpect(status().is(legacy?409:200));
                if (legacy) result.andExpect(jsonPath("$.message").value("来源单缺少历史汇率证据，暂不能退货或红冲"));
            }
        }
    }

    private void workspaceBoundary(String body) throws Exception {
        for (var route:List.of("paste-resolve","line-context","quick-search")) {
            String url="/api/workspace/"+route;
            for (var value:Arrays.asList(null,"","   ",UUID.randomUUID().toString(),id)) {
                var request=route.equals("paste-resolve") ? post(url).contentType("application/json").content(body)
                    : get(url).param("documentType","salesOut").param("productCode","CP-001").param("q","CP-");
                if (value!=null) request.header(HEADER,value);
                if (id.equals(value)) mvc.perform(request).andExpect(status().isUnauthorized());
                else mvc.perform(request.session(session)).andExpect(status().isConflict())
                    .andExpect(header().string("X-Account-Conflict","true"));
            }
        }
    }

    private void searchBudget() {
        var permissions=org.mockito.Mockito.mock(com.bld.erp.system.security.CurrentPermissionService.class);
        org.mockito.Mockito.when(permissions.hasPermission(org.mockito.ArgumentMatchers.anyString())).thenReturn(true);
        var calls=new ArrayList<String>();
        var db=org.mockito.Mockito.mock(TenantJdbc.class, invocation -> {
            if (invocation.getMethod().getName().equals("query")) {
                var callback=invocation.getArgument(1,org.springframework.jdbc.core.RowCallbackHandler.class);
                var row=org.mockito.Mockito.mock(java.sql.ResultSet.class);
                for (var type:List.of("salesQuote","salesOrder","salesOut","purchaseOrder","purchaseIn")) {
                    org.mockito.Mockito.when(row.getString(1)).thenReturn(type);
                    org.mockito.Mockito.when(row.getString(2)).thenReturn("SHARED");
                    callback.processRow(row);
                }
            } else if (invocation.getMethod().getName().equals("queryForList")) {
                String sql=invocation.getArgument(0);
                calls.add(sql);
                if (sql.contains("'document'")) return Collections.nCopies(sql.contains("bill_no = ?") ? 1 : 5,Map.of("kind","document"));
                return List.of();
            }
            return org.mockito.Mockito.RETURNS_DEFAULTS.answer(invocation);
        });
        var queries=new com.bld.erp.shared.application.WorkspaceAssistQueryService(db,permissions,
            new com.bld.erp.shared.application.DocumentPermissionPolicy(permissions),
            org.mockito.Mockito.mock(com.bld.erp.masterdata.application.FitmentReads.class));
        queries.search("CP-001X");
        assertThat(calls).singleElement().asString().contains("md_product");
        calls.clear();
        queries.search("PRIOR001");
        assertThat(calls).hasSize(6);
        calls.clear();
        queries.search("XSCK-A36-20260624102716");
        assertThat(calls).hasSize(2);
        assertThat(calls.getLast()).contains("FROM sales_out WHERE bill_no = ?");
        calls.clear();
        assertThat((List<?>)queries.search("SHARED").get("items")).hasSize(20);
        assertThat(calls).hasSize(4).allMatch(sql->sql.contains("'document'"));
    }

    private void workspaceAccess() throws Exception {
        searchBudget();
        String supplier;
        String customer;
        String oldPrefix;
        String oldWarehouseName;
        try {
            TenantContext.setTenant(platform.queryForMap(AccountSetView.SELECT+" FROM sys_account_set a WHERE code='FIRST'"));
            var manager=context.getBean("tenantTransactionManager",org.springframework.transaction.PlatformTransactionManager.class);
            new org.springframework.transaction.support.TransactionTemplate(manager).executeWithoutResult(tx->{
                tenant.execute("SET LOCAL enable_seqscan=off");
                var plan=tenant.queryForList("""
                    EXPLAIN SELECT name FROM md_product p WHERE p.enabled AND p.audit_status='AUDITED'
                        AND upper(p.code) LIKE upper(?) ESCAPE '!'
                    """,String.class,"cp-00%");
                assertThat(String.join(" ",plan)).contains("idx_md_product_upper_code_prefix","Index Cond");
            });
            oldPrefix=tenant.queryForObject("select (select prefix from document_number_sequence where document_type='salesOut')",String.class);
            oldWarehouseName=tenant.queryForObject("select name from md_warehouse where code='CK-003'",String.class);
            supplier=tenant.queryForObject("select id from md_supplier where code='GYS-001'",String.class);
            tenant.update("""
                insert into purchase_in(bill_no,supplier_id,bill_date,status,currency,exchange_rate,fx_status)
                values ('CGRK-HX001',?::uuid,current_date,'AUDITED','CNY',1,'KNOWN')
                """,supplier);
            tenant.update("""
                insert into purchase_in_line(bill_id,line_no,product_id,warehouse_id,qty,unit_price,amount,
                    tax_rate,price_tax_total,product_unit_snapshot,currency_code,exchange_rate,fx_status)
                select h.id,1,p.id,w.id,1,7.123456,7.12,0,7.12,p.unit,'CNY',1,'KNOWN'
                from purchase_in h,md_product p,md_warehouse w where h.bill_no='CGRK-HX001' and p.code='CP-001' limit 1
                """);
            tenant.update("""
                insert into sales_order(bill_no,customer_id,bill_date,status)
                select 'XSDD-HX001',id,current_date,'AUDITED' from md_customer where code='HX-C'
                """);
            tenant.update("""
                insert into sales_out(bill_no,customer_id,source_order_id,bill_date,status)
                select x,customer_id,id,current_date,case when x='OLD002' then 'VOID' else 'AUDITED' end
                from sales_order,unnest(array['OLD001','OLD002']) x where bill_no='XSDD-HX001'
                """);
            tenant.update("""
                insert into document_number_sequence(document_type,prefix) values('salesOut','HXNEW')
                on conflict(document_type) do update set prefix=excluded.prefix
                """);
            customer=tenant.queryForObject("select id from md_customer where code='HX-C'",String.class);
            tenant.update("""
                insert into md_product(code,name,unit,unit_id,product_category_id,audit_status,enabled)
                select x,x,unit,unit_id,product_category_id,case when x='HXD' then 'DRAFT' else 'AUDITED' end,x<>'HXN'
                from md_product,unnest(array['001','HXD','HXN','HXO','HXA','CP-001X'] || array(select 'OEX'||i from generate_series(11,22) i)) x where code='CP-001'
                """);
            tenant.update("update md_warehouse set name='同名仓' where code in ('CK-001','CK-002')");
            tenant.update("""
                insert into md_product_partner_code(partner_type,customer_id,product_id,partner_product_code)
                select 'CUSTOMER',c.id,p.id,x from md_product p,md_customer c,unnest(array['001','abc']) x
                where c.code='HX-C' and p.code='CP-001'
                """);
            tenant.update("""
                insert into md_product_oe(product_id,oe_no)
                select id,case when code='HXO' then '001' else 'OE'||code end from md_product where code in ('HXO','HXN','HXD','HXA')
                """);
            tenant.update("insert into md_product_oe(product_id,oe_no) select id,'001' from md_product where code like 'OEX%'");
            tenant.update("update md_warehouse set name='CK-001' where code='CK-003'");
            tenant.update("update sales_out_line set tax_rate=0 where bill_id=(select id from sales_out where bill_no='HX-1')");
        } finally { TenantContext.clear(); }
        String route="/api/workspace/paste-resolve";
        String body="""
            {"documentType":"salesOut","codeMode":"BOTH","partnerId":"%s","items":[
            {"rowIndex":0,"rawCode":"001","rawWarehouse":"同名仓"},{"rowIndex":1,"rawCode":"　AbC ","rawWarehouse":"CK-001"},
            {"rowIndex":2,"rawCode":"HXD"},{"rowIndex":3,"rawCode":"HXN"}]}
            """.formatted(customer);
        workspaceBoundary(body);
        var items=purchasePost(route,body,200).path("items");
        assertThat(items.at("/0/candidates").size()).isEqualTo(10);
        for (int i=2;i<10;i++) assertThat(items.at("/0/candidates/"+i+"/matchKind").asText()).isEqualTo("OE");
        assertThat(items.at("/0/status").asText()).isEqualTo("CANDIDATES");
        assertThat(items.at("/0/warehouseStatus").asText()).isEqualTo("WAREHOUSE_UNRESOLVED");
        assertThat(items.at("/1/warehouseCode").asText()).isEqualTo("CK-001");
        assertThat(items.at("/0/candidates/0/code").asText()).isEqualTo("001");
        for (int i=0;i<3;i++) assertThat(items.at("/0/candidates/"+i+"/matchKind").asText()).isEqualTo(List.of("OWN","PARTNER","OE").get(i));
        for (int i=2;i<4;i++) assertThat(items.at("/"+i+"/status").asText()).isEqualTo("NOT_FOUND");
        var queries=org.mockito.Mockito.mock(com.bld.erp.shared.application.WorkspaceAssistQueryService.class);
        org.mockito.Mockito.when(queries.search("SLOW")).thenThrow(new org.springframework.dao.QueryTimeoutException(
            "SQL",new java.sql.SQLException("private","57014")));
        assertThat(new com.bld.erp.shared.api.WorkspaceAssistController(queries).search("SLOW"))
            .isEqualTo(Map.of("items",List.of(),"message","检索超时，请缩小范围"));
        String quick="/api/workspace/quick-search";
        for (String q:List.of("HX","HXN","HXD","OEHXN","OEHXD","HX%","HX_","HX!"))
            mvc.perform(get(quick).session(session).header(HEADER,id).param("q",q)).andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());
        mvc.perform(get(quick).session(session).header(HEADER,id).param("q","x".repeat(65))).andExpect(status().isBadRequest());
        mvc.perform(get(quick).session(session).header(HEADER,id).param("q","OEHXA")).andExpect(jsonPath("$.items[0].kind").value("oe"));
        var line="/api/workspace/line-context";
        mvc.perform(get(line).session(session).header(HEADER,id).param("documentType","purchaseOrder")
            .param("productCode","CP-001").param("partnerId",supplier)).andExpect(status().isOk())
            .andExpect(jsonPath("$.recentPrices[0].taxUnitPrice").value("7.123456"))
            .andExpect(result->assertThat(result.getResponse().getContentAsString().toLowerCase(Locale.ROOT)).doesNotContain("cost"));
        mvc.perform(get(line).session(session).header(HEADER,id).param("documentType","salesOrder")
            .param("productCode","CP-001").param("billNo"," XSDD-HX001 ")).andExpect(status().isOk())
            .andExpect(jsonPath("$.documentChain.length()").value(1))
            .andExpect(jsonPath("$.documentChain[0].length()").value(5))
            .andExpect(jsonPath("$.documentChain[0].relation").value("DOWNSTREAM"))
            .andExpect(jsonPath("$.documentChain[0].billNo").value("OLD001"));
        mvc.perform(get(line).session(session).header(HEADER,id).param("documentType","salesOut")
            .param("productCode","CP-001").param("billNo","OLD001")).andExpect(status().isOk())
            .andExpect(jsonPath("$.documentChain[0].relation").value("UPSTREAM"))
            .andExpect(jsonPath("$.documentChain[0].billNo").value("XSDD-HX001"));
        mvc.perform(get(quick).session(session).header(HEADER,id).param("q","CP-001X"))
            .andExpect(jsonPath("$.items[0].kind").value("product"));
        for (String q:List.of("XSDD-HX","XSDD-HX001","OLD001"))
            mvc.perform(get(quick).session(session).header(HEADER,id).param("q",q)).andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].billNo").value(q.startsWith("OLD")?q:"XSDD-HX001"));
        String access="update sys_permission set enabled=? where role_id=(select id from sys_role where code='ADMIN') and permission_code=?";
        var disabled=new java.util.ArrayList<String>();
        try {
            for (var key:List.of("master.data.manage","purchase.order.create","sales.order.create","purchase.in.create",
                    "sales.out.create","master.customerMaterialPrice.manage","master.supplierMaterialPrice.manage"))
                if (platform.update(access+" and enabled",false,key)>0) disabled.add(key);
            for (var sale:List.of(false,true)) {
                String table=sale?"md_customer":"md_supplier";
                String code=sale?"HX-C":"GYS-001";
                TenantContext.setTenant(platform.queryForMap(AccountSetView.SELECT+" FROM sys_account_set a WHERE code='FIRST'"));
                boolean enabled;
                try {
                    enabled=tenant.queryForObject("select enabled from "+table+" where code=?",Boolean.class,code);
                    tenant.update("update "+table+" set enabled=false where code=?",code);
                } finally { TenantContext.clear(); }
                try {
                    mvc.perform(get(line).session(session).header(HEADER,id).param("documentType",sale?"salesOrder":"purchaseOrder")
                        .param("productCode","CP-001").param("partnerCode"," "+code+" ")).andExpect(status().isOk())
                        .andExpect(jsonPath("$.recentPrices[0].taxUnitPrice").value(sale?"999999999999.123456":"7.123456"));
                } finally {
                    TenantContext.setTenant(platform.queryForMap(AccountSetView.SELECT+" FROM sys_account_set a WHERE code='FIRST'"));
                    try { tenant.update("update "+table+" set enabled=? where code=?",enabled,code); }
                    finally { TenantContext.clear(); }
                }
            }
            for (String key:disabled) platform.update(access,true,key);
            disabled.clear();
            for (var key:List.of("master.customerMaterialPrice.read","inventory.stock.view","master.fitment.read","master.fitment.manage"))
                if (platform.update(access+" and enabled",false,key)>0) disabled.add(key);
            assertThat(purchasePost(route,body.replace("BOTH","PARTNER"),200).at("/items/1/status").asText()).isEqualTo("UNIQUE");
            mvc.perform(get(quick).session(session).header(HEADER,id).param("q","OEHXA")).andExpect(jsonPath("$.items").isEmpty());
            var context="/api/workspace/line-context";
            var data=mvc.perform(get(context).session(session).header(HEADER,id).param("documentType","salesOrder")
                .param("partnerId",customer).param("productCode","CP-001")).andExpect(status().isOk())
                .andExpect(jsonPath("$.stocks").doesNotExist()).andExpect(jsonPath("$.recentPrices[0].taxUnitPrice").value("999999999999.123456"));
            assertThat(data.andReturn().getResponse().getContentAsString().toLowerCase(java.util.Locale.ROOT)).doesNotContain("cost");
            for (var state:List.of("DRAFT","VOID","AUDITED")) {
                try {
                    TenantContext.setTenant(platform.queryForMap(AccountSetView.SELECT+" FROM sys_account_set a WHERE code='FIRST'"));
                    tenant.update("update sales_out set status=? where bill_no='HX-1'",state);
                    if (state.equals("AUDITED")) tenant.update("""
                        insert into sales_out(bill_no,customer_id,bill_date,status,currency,exchange_rate,fx_status,red_source_bill_id)
                        select 'HX-RED',customer_id,bill_date,'AUDITED',currency,exchange_rate,fx_status,id from sales_out where bill_no='HX-1'
                        """);
                } finally { TenantContext.clear(); }
                mvc.perform(get(context).session(session).header(HEADER,id).param("documentType","salesOrder")
                    .param("partnerId",customer).param("productCode","CP-001")).andExpect(status().isOk())
                    .andExpect(jsonPath("$.recentPrices").isEmpty());
            }
            for (var key:List.of("master.customerMaterialPrice.manage","master.supplierMaterialPrice.read","master.supplierMaterialPrice.manage"))
                if (platform.update(access+" and enabled",false,key)>0) disabled.add(key);
            mvc.perform(post(route).session(session).header(HEADER,id).contentType("application/json").content(body.replace("BOTH","PARTNER")))
                .andExpect(status().isForbidden());
            for (var type:List.of("salesOrder","purchaseOrder"))
                mvc.perform(get(line).session(session).header(HEADER,id).param("documentType",type)
                    .param("partnerId",type.equals("salesOrder")?customer:supplier).param("productCode","CP-001"))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.recentPrices").doesNotExist());
            mvc.perform(get(line).session(session).header(HEADER,id).param("documentType","purchaseOrder")
                .param("partnerCode","GYS-001").param("productCode","CP-001"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.recentPrices").doesNotExist());
            for (var key:List.copyOf(disabled)) if (key.contains("MaterialPrice") || key.equals("inventory.stock.view")) {
                platform.update(access,true,key);
                disabled.remove(key);
            }
            for (var key:List.of("sales.out.read","purchase.in.read","master.data.manage"))
                if (platform.update(access+" and enabled",false,key)>0) disabled.add(key);
            mvc.perform(post(route).session(session).header(HEADER,id).contentType("application/json").content(body)).andExpect(status().isForbidden());
            mvc.perform(get(line).session(session).header(HEADER,id).param("documentType","salesOut")
                .param("productCode","CP-001")).andExpect(status().isForbidden());
            mvc.perform(get(line).session(session).header(HEADER,id).param("documentType","salesOrder")
                .param("productCode","CP-001").param("billNo","XSDD-HX001")).andExpect(status().isOk())
                .andExpect(jsonPath("$.documentChain").doesNotExist());
            mvc.perform(get(quick).session(session).header(HEADER,id).param("q","OLD001")).andExpect(jsonPath("$.items").isEmpty());
            for (var type:List.of("salesOrder","purchaseOrder"))
                mvc.perform(get(context).session(session).header(HEADER,id).param("documentType",type)
                    .param("partnerId",customer).param("productCode","CP-001")).andExpect(status().isOk())
                    .andExpect(jsonPath("$.recentPrices").doesNotExist());
            if (platform.update(access+" and enabled",false,"sales.order.read")>0) disabled.add("sales.order.read");
            for (String q:List.of("XSDD-HX","XSDD-HX001"))
                mvc.perform(get(quick).session(session).header(HEADER,id).param("q",q))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());
        } finally {
            for (String key:disabled) platform.update(access,true,key);
            try {
                TenantContext.setTenant(platform.queryForMap(AccountSetView.SELECT+" FROM sys_account_set a WHERE code='FIRST'"));
                if (oldPrefix==null) tenant.update("delete from document_number_sequence where document_type='salesOut'");
                else tenant.update("update document_number_sequence set prefix=? where document_type='salesOut'",oldPrefix);
                tenant.update("update md_warehouse set name=? where code='CK-003'",oldWarehouseName);
                tenant.update("delete from sales_out where bill_no in ('HX-RED','OLD001','OLD002')");
                tenant.update("delete from sales_order where bill_no='XSDD-HX001'");
                tenant.update("delete from purchase_in_line where bill_id=(select id from purchase_in where bill_no='CGRK-HX001')");
                tenant.update("delete from purchase_in where bill_no='CGRK-HX001'");
                tenant.update("update sales_out set status='AUDITED' where bill_no='HX-1'");
            } finally { TenantContext.clear(); }
        }
    }

    @Test void preciseHistory() throws Exception {
        try {
            TenantContext.setTenant(platform.queryForMap(AccountSetView.SELECT+" FROM sys_account_set a WHERE code='FIRST'"));
            tenant.update("INSERT INTO md_customer(code,name,audit_status) VALUES('HX-C','历史精度','AUDITED')");
            tenant.update("UPDATE md_product SET enabled=true,audit_status='AUDITED' WHERE code='CP-001'");
            tenant.update("""
                INSERT INTO sales_out(bill_no,customer_id,bill_date,status,currency,exchange_rate,fx_status)
                SELECT 'HX-1',id,current_date,'AUDITED','CNY',1,'KNOWN' FROM md_customer WHERE code='HX-C'
                """);
            tenant.update("""
                INSERT INTO sales_out_line(bill_id,line_no,product_id,warehouse_id,qty,unit_price,amount,price_tax_total,
                    product_unit_snapshot,currency_code,exchange_rate,fx_status)
                SELECT h.id,1,p.id,w.id,1,999999999999.123456,999999999999.12,999999999999.12,p.unit,'CNY',1,'KNOWN'
                FROM sales_out h,md_product p,md_warehouse w WHERE h.bill_no='HX-1' AND p.code='CP-001' LIMIT 1
                """);
        } finally { TenantContext.clear(); }
        for (var route : List.of("sales-outs", "stock-transfers", "cash-transfers", "outsourcing/returns")) {
            for (var value : Arrays.asList(null, "", "  ", UUID.randomUUID().toString())) {
                var request = get("/api/" + route + "/HX-1").session(session);
                if (value != null) request.header(HEADER, value);
                mvc.perform(request).andExpect(status().isConflict()).andExpect(header().string("X-Account-Conflict","true"));
            }
        }
        for (var body : List.of("{}", "{\"expectedVersion\":42}")) {
            mvc.perform(post("/api/sales-outs/HX-1/reverse").session(session).header(HEADER,id)
                .contentType("application/json").content(body)).andExpect(status().isConflict());
        }
        try {
            TenantContext.setTenant(platform.queryForMap(AccountSetView.SELECT+" FROM sys_account_set a WHERE code='FIRST'"));
            assertThat(tenant.queryForObject("SELECT status FROM sales_out WHERE bill_no='HX-1'",String.class)).isEqualTo("AUDITED");
            assertThat(tenant.queryForObject("SELECT count(*) FROM inv_stock_txn WHERE source_bill_no='HX-1'",Long.class)).isZero();
        } finally { TenantContext.clear(); }
        mvc.perform(post("/api/workspace/paste-resolve").session(session).header(HEADER,id)
            .contentType("application/json").content("""
                {"documentType":"salesOut","codeMode":"BOTH","items":[{"rowIndex":0,"rawCode":" CP-001 "}]}
                """)).andExpect(status().isOk()).andExpect(jsonPath("$.items[0].status").value("UNIQUE"));
        mvc.perform(get("/api/workspace/line-context").session(session).header(HEADER,id)
            .param("documentType","salesOut").param("productCode","CP-001").param("billNo","HX-1"))
            .andExpect(status().isOk()).andExpect(jsonPath("$.stocks").isArray()).andExpect(jsonPath("$.documentChain").doesNotExist());
        mvc.perform(get("/api/workspace/quick-search").session(session).header(HEADER,id).param("q","CP-"))
            .andExpect(status().isOk()).andExpect(jsonPath("$.items[0].kind").value("product"));
        workspaceAccess();
        for (var currency:List.of("CNY","USD")) {
            var filters=new com.fasterxml.jackson.databind.ObjectMapper().writeValueAsString(
                Map.of("currency",Map.of("operator","等于","value",currency)));
            var result=mvc.perform(get("/api/lists/sales-out-list").session(session).header(HEADER,id)
                .param("view","detail").param("keyword","HX-1").param("columnFilters",filters))
                .andExpect(status().isOk());
            if (currency.equals("CNY")) result.andExpect(jsonPath("$.rows[0].currency").value(currency));
            else result.andExpect(jsonPath("$.rows").isEmpty());
        }
        var path="/api/sales-prices/unit-price-sources";
        mvc.perform(get(path+"?customerCode=HX-C&productCodes=CP-001").session(session).header(HEADER,id))
            .andExpect(status().isOk()).andExpect(jsonPath("$.products.CP-001.recentPrice.value").value("999999999999.123456"));
        mvc.perform(post(path).session(session).header(HEADER,id).contentType("application/json").content("""
            {"customerCode":"HX-C","currencyCode":"CNY","lines":[{"productCode":"CP-001"}]}
            """)).andExpect(status().isOk()).andExpect(jsonPath("$.buckets.*.recentPrice.value").value(org.hamcrest.Matchers.contains("999999999999.123456")));
    }

    private com.fasterxml.jackson.databind.JsonNode concurrentReplay(String path,String body,String field) throws Exception {
        var gate=new java.util.concurrent.CyclicBarrier(2);
        try(var pool=java.util.concurrent.Executors.newFixedThreadPool(2)) {
            java.util.concurrent.Callable<com.fasterxml.jackson.databind.JsonNode> call=()->{
                gate.await(10,java.util.concurrent.TimeUnit.SECONDS);
                return purchasePost(path,body,200);
            };
            var one=pool.submit(call);
            var two=pool.submit(call);
            var result=one.get();
            assertThat(result.required(field)).isEqualTo(two.get().required(field));
            return result;
        }
    }

    private Map<String,Object> conversionState() {
        try {
            TenantContext.setTenant(platform.queryForMap(AccountSetView.SELECT+" FROM sys_account_set a WHERE code='FIRST'"));
            return tenant.queryForMap("""
                SELECT (select count(*) from purchase_order) as headers,
                  (select count(*) from sys_operation_log where target_type='purchase_order') as children,
                  (select row_to_json(s)::text from document_number_sequence s where document_type='purchaseOrder') as sequence
                """);
        } finally { TenantContext.clear(); }
    }

    @Test void requisitionConversion() throws Exception {
        try {
            TenantContext.setTenant(platform.queryForMap(AccountSetView.SELECT+" FROM sys_account_set a WHERE code='FIRST'"));
            tenant.update("INSERT INTO md_supplier(code,name,audit_status) VALUES('S2-A','甲','AUDITED'),('S2-B','乙','AUDITED')");
            tenant.update("UPDATE md_product SET enabled=true,audit_status='AUDITED',is_purchase=true WHERE code='CP-001'");
        } finally { TenantContext.clear(); }
        var base="/api/purchase-requisitions/";
        var manual=base+"manual";
        var body="""
            {"requestId":"%s","currency":"CNY","exchangeRate":"1","lines":[
             {"productCode":"CP-001","qty":"1","supplierCode":"S2-A","unitPrice":"0"},
             {"productCode":"CP-001","qty":"2","supplierCode":"S2-B","unitPrice":"5"},
             {"productCode":"CP-001","qty":"3"}]}
            """.formatted(UUID.randomUUID());
        mvc.perform(post(manual).session(session).contentType("application/json").content(body)).andExpect(status().isConflict());
        mvc.perform(post(manual).session(session).header(HEADER,UUID.randomUUID()).contentType("application/json")
            .content(body)).andExpect(status().isConflict());
        purchasePost(manual,body.replace("CNY","CNY\" , \"currency\":\"USD"),400);
        String access="UPDATE sys_permission SET enabled=? WHERE role_id=(SELECT id FROM sys_role WHERE code='ADMIN') AND permission_code LIKE 'master.supplierMaterialPrice.%'";
        try {
            platform.update(access,false);
            var probe=new com.fasterxml.jackson.databind.ObjectMapper().readTree(body);
            ((com.fasterxml.jackson.databind.node.ObjectNode)probe.at("/lines/0")).put("partnerMappingId",UUID.randomUUID().toString()).put("mappingVersion",0);
            purchasePost(manual,probe.toString(),403);
        } finally { platform.update(access,true); }
        var created=concurrentReplay(manual,body,"document");
        var doc=created.path("document");
        assertThat(doc.path("sourceType").asText()).isEqualTo("MANUAL");
        assertThat(doc.path("unpricedLineCount").asInt()).isOne();
        assertThat(purchasePost(manual,body,200).path("document").path("id")).isEqualTo(doc.path("id"));
        purchasePost(manual,body.replace("S2-A","S2-B"),409);
        var path=base+doc.path("billNo").asText();
        mvc.perform(get(path).session(session)).andExpect(status().isConflict())
            .andExpect(header().string("X-Account-Conflict", "true"));
        mvc.perform(get(path).session(session).header(HEADER,UUID.randomUUID())).andExpect(status().isConflict())
            .andExpect(header().string("X-Account-Conflict", "true"));
        mvc.perform(get(path).session(session).header(HEADER,id)).andExpect(status().isOk());
        var identity=Map.of("id",doc.path("id").asText(),"expectedVersion",doc.path("version").asLong());
        var mapper=new com.fasterxml.jackson.databind.ObjectMapper();
        assertThat(doc.path("ownerName").asText()).isNotBlank();
        assertThat(purchasePost(manual,body,200)).isEqualTo(created);
        var another=mapper.readTree(body);
        ((com.fasterxml.jackson.databind.node.ObjectNode)another).put("requestId",UUID.randomUUID().toString());
        var foreign=purchasePost(manual,another.toString(),200);
        var edit=mapper.valueToTree(identity);
        var changes=((com.fasterxml.jackson.databind.node.ObjectNode)edit).put("billNo",doc.path("billNo").asText()).putArray("lines");
        changes.addObject().put("id",foreign.at("/lines/0/id").asText()).put("qty",1);
        purchasePost(base+"draft",edit.toString(),400);
        changes.removeAll();
        changes.addObject().put("id",created.at("/lines/0/id").asText()).put("qty",1);
        changes.add(changes.get(0));
        purchasePost(base+"draft",edit.toString(),400);
        var audited=purchasePost(path+"/audit",mapper.writeValueAsString(identity),200);
        var request=mapper.createObjectNode().put("id",doc.path("id").asText())
            .put("expectedVersion",audited.path("document").path("version").asLong()).put("allRemaining",true);
        mvc.perform(get(path).session(session)).andExpect(status().isConflict());
        mvc.perform(get(path).session(session).header(HEADER,UUID.randomUUID())).andExpect(status().isConflict());
        assertThat(purchasePost(path+"/reverse",mapper.writeValueAsString(identity),409).path("code").asText())
            .isEqualTo("PURCHASE_VERSION_CONFLICT");
        var preview=purchasePost(path+"/orders/preview",request.toString(),200);
        assertThat(preview.path("groups").size()).isEqualTo(2);
        assertThat(preview.path("blockers").get(0).path("reasons").size()).isEqualTo(2);
        request.put("requestId",UUID.randomUUID().toString());
        purchasePost(path+"/orders",request.toString(),409);
        request.remove("allRemaining");
        var picks=request.putArray("lines");
        for(int i=0;i<2;i++) picks.addObject().put("lineId",created.path("lines").get(i).path("id").asText()).put("qty",1);
        var orderPath=path+"/orders";
        for(String literal:List.of("1e1","+1","1e999999","0","1.00001")) {
            var bad=request.deepCopy();
            ((com.fasterxml.jackson.databind.node.ObjectNode)bad.at("/lines/0")).put("qty",literal);
            purchasePost(orderPath,bad.toString(),400);
        }
        var duplicate=request.deepCopy();
        ((com.fasterxml.jackson.databind.node.ArrayNode)duplicate.get("lines")).add(picks.get(0));
        purchasePost(orderPath,duplicate.toString(),400);
        for(String endpoint:List.of(orderPath,orderPath+"/preview")) {
            mvc.perform(post(endpoint).session(session).contentType("application/json").content(request.toString())).andExpect(status().isConflict());
            mvc.perform(post(endpoint).session(session).header(HEADER,UUID.randomUUID()).contentType("application/json")
                .content(request.toString())).andExpect(status().isConflict());
        }
        String grant="UPDATE sys_permission SET enabled=? WHERE role_id=(SELECT id FROM sys_role WHERE code='ADMIN') AND permission_code=?";
        try {
            platform.update(grant,false,"purchase.order.create");
            purchasePost(orderPath,request.toString(),403);
            purchasePost(orderPath+"/preview",request.toString(),403);
            purchasePost(manual,body,403);
        } finally { platform.update(grant,true,"purchase.order.create"); }
        try {
            platform.update(grant,false,"purchase.order.read");
            purchasePost(orderPath,request.toString(),403);
            purchasePost(orderPath+"/preview",request.toString(),403);
            mvc.perform(get(path).session(session).header(HEADER,id)).andExpect(status().isForbidden());
        } finally { platform.update(grant,true,"purchase.order.read"); }
        var count=new java.util.concurrent.atomic.AtomicInteger();
        org.mockito.Mockito.doAnswer(invocation->{
            com.bld.erp.shared.application.OperationLogCommand cmd=invocation.getArgument(0);
            if ("purchase_order".equals(cmd.targetType()) && count.incrementAndGet()==2)
                throw new org.springframework.web.server.ResponseStatusException(org.springframework.http.HttpStatus.CONFLICT,"第二组失败");
            return invocation.callRealMethod();
        }).when(audit).logCurrent(org.mockito.ArgumentMatchers.any());
        var before=conversionState();
        try {
            purchasePost(orderPath,request.toString(),409);
            assertThat(count.get()).isEqualTo(2);
        } finally { org.mockito.Mockito.reset(audit); }
        assertThat(conversionState()).isEqualTo(before);
        try {
            TenantContext.setTenant(platform.queryForMap(AccountSetView.SELECT+" FROM sys_account_set a WHERE code='FIRST'"));
            assertThat(tenant.queryForObject("SELECT count(*) FROM purchase_order_line WHERE source_requisition_no=?",
                Integer.class,doc.path("billNo").asText())).isZero();
            assertThat(tenant.queryForObject("SELECT count(*) FROM sys_operation_log WHERE after_state->>'requestId'=?",
                Integer.class,request.path("requestId").asText())).isZero();
        } finally { TenantContext.clear(); }
        var result=concurrentReplay(orderPath,request.toString(),"orders");
        assertThat(result.path("orders").size()).isEqualTo(2);
        try {
            TenantContext.setTenant(platform.queryForMap(AccountSetView.SELECT+" FROM sys_account_set a WHERE code='FIRST'"));
            assertThat(tenant.queryForObject("""
                SELECT count(*) FROM sys_operation_log a JOIN sys_operation_log c
                    ON c.after_state->>'correlationId'=a.after_state->>'correlationId'
                WHERE a.after_state->>'requestId'=? AND a.action_code='ORDERS' AND c.target_type='purchase_order'
                    AND jsonb_array_length(a.after_state::jsonb->'resultIds')=2
                """,Integer.class,request.path("requestId").asText())).isEqualTo(2);
        } finally { TenantContext.clear(); }
        assertThat(purchasePost(orderPath,request.toString(),200).path("orders")).isEqualTo(result.path("orders"));
        purchasePost(orderPath,request.deepCopy().put("confirmDrafts",true).toString(),409);
        request.put("requestId",UUID.randomUUID().toString());
        purchasePost(orderPath,request.toString(),409);
        var second=purchasePost(orderPath,request.put("confirmDrafts",true).toString(),200);
        try {
            TenantContext.setTenant(platform.queryForMap(AccountSetView.SELECT+" FROM sys_account_set a WHERE code='FIRST'"));
            assertThat(tenant.queryForObject("""
                SELECT jsonb_array_length(after_state::jsonb->'draftNos') FROM sys_operation_log
                WHERE after_state->>'requestId'=? AND after_state->>'confirmDrafts'='true'
                """,Integer.class,request.path("requestId").asText())).isEqualTo(2);
        } finally { TenantContext.clear(); }
        purchasePost(path+"/reverse",mapper.writeValueAsString(Map.of("id",doc.path("id").asText(),
            "expectedVersion",request.path("expectedVersion").asLong())),409);
        var barrier=new java.util.concurrent.CyclicBarrier(2);
        try(var pool=java.util.concurrent.Executors.newFixedThreadPool(2)) {
            var futures=new java.util.ArrayList<java.util.concurrent.Future<Integer>>();
            for(var batch:List.of(result,second)) {
                var po=batch.path("orders").get(0);
                if (!po.path("lines").get(0).path("lineId").equals(picks.get(0).path("lineId"))) po=batch.path("orders").get(1);
                var selected=po;
                futures.add(pool.submit(()->{
                    barrier.await(10,java.util.concurrent.TimeUnit.SECONDS);
                    return mvc.perform(post("/api/purchase-orders/"+selected.path("billNo").asText()+"/audit")
                        .session(session).header(HEADER,id).contentType("application/json").content(mapper.writeValueAsString(
                        Map.of("id",selected.path("id").asText(),"expectedVersion",selected.path("version").asLong()))))
                        .andReturn().getResponse().getStatus();
                }));
            }
            assertThat(List.of(futures.get(0).get(),futures.get(1).get())).containsExactlyInAnyOrder(200,409);
        }
    }

    @Test void tradeInputAndPriceIsolation() throws Exception {
        String orderId;
        try {
            TenantContext.setTenant(platform.queryForMap(AccountSetView.SELECT+" FROM sys_account_set a WHERE code='FIRST'"));
            tenant.update("INSERT INTO md_customer(code,name,audit_status) VALUES('FX-C','测试客户','AUDITED')");
            tenant.update("INSERT INTO md_supplier(code,name,audit_status,default_currency_code) VALUES('FX-S','测试供应商','AUDITED','JPY')");
            tenant.update("UPDATE md_product SET enabled=true,audit_status='AUDITED' WHERE code='CP-001'");
            tenant.update("UPDATE md_product SET is_purchase=true WHERE code='CP-001'");
            tenant.update("""
                INSERT INTO purchase_requisition(source_type,bill_no,supplier_id,status,currency_code,exchange_rate,fx_status)
                SELECT 'MANUAL','FX-REQ',id,'AUDITED','CNY',1,'KNOWN' FROM md_supplier WHERE code='FX-S'
                """);
            tenant.update("""
                INSERT INTO purchase_requisition_line(requisition_id,line_no,product_id,warehouse_id,qty,unit_price,tax_rate,currency_code,exchange_rate,fx_status)
                SELECT r.id,1,p.id,w.id,3,1.234567,13,'CNY',1,'KNOWN' FROM purchase_requisition r,md_product p,md_warehouse w
                WHERE r.bill_no='FX-REQ' AND p.code='CP-001' AND w.code='CK-001' LIMIT 1
                """);
            orderId=tenant.queryForObject("INSERT INTO purchase_order(bill_no,supplier_id,bill_date) SELECT 'FX-PO',id,current_date FROM md_supplier WHERE code='FX-S' RETURNING id",String.class);
        } finally { TenantContext.clear(); }
        var prices="/api/sales-prices/unit-price?customerCode=FX-C&productCode=CP-001";
        mvc.perform(get(prices).session(session)).andExpect(status().isConflict());
        mvc.perform(get(prices).session(session).header(HEADER,UUID.randomUUID())).andExpect(status().isConflict());
        mvc.perform(get(prices).session(session).header(HEADER,id)).andExpect(status().isOk());
        var grant="UPDATE sys_permission SET enabled=? WHERE role_id=(SELECT id FROM sys_role WHERE code='ADMIN') AND permission_code LIKE ?";
        try {
            platform.update(grant,false,"sales.order.read");
            mvc.perform(get(prices).session(session).header(HEADER,id)).andExpect(status().isForbidden());
            platform.update(grant,true,"sales.order.read");
            platform.update(grant,false,"master.customerMaterialPrice.%");
            for (var extra:List.of("&partnerMappingId="+UUID.randomUUID(),"&partnerCodeNorm=X"))
                mvc.perform(get(prices+extra).session(session).header(HEADER,id)).andExpect(status().isForbidden());
        } finally {
            platform.update(grant,true,"sales.order.read");
            platform.update(grant,true,"master.customerMaterialPrice.%");
        }
        mvc.perform(post("/api/sales-prices/unit-price-sources").session(session).header(HEADER,id)
            .contentType("application/json").content("""
                {"customerCode":"FX-C","currencyCode":"JPY","lines":[{"productCode":"CP-001","partnerCodeNorm":null,"unit":""},
                 {"productCode":"CP-001","partnerCodeNorm":"K"},{"productCode":"CP-001","taxIncluded":true}]}
                """)).andExpect(status().isOk()).andExpect(jsonPath("$.buckets.length()").value(3));
        for (var extra:List.of("&partnerMappingId=wrong","&currencyCode=ABC"))
            mvc.perform(get(prices+extra).session(session).header(HEADER,id)).andExpect(status().isBadRequest());
        mvc.perform(get("/api/documents/purchase-order/FX-PO/export.csv?displayMode=BAD").session(session).header(HEADER,id))
            .andExpect(status().isBadRequest());
        for (var price:List.of("1e2","-1","1.0000001","NaN","1.2.3")) {
            mvc.perform(post("/api/purchase-orders/draft").session(session).header(HEADER,id).contentType("application/json")
                .content("""
                    {"supplierCode":"FX-S","billDate":"2026-12-23","lines":[{"productCode":"CP-001","qty":1,"unitPrice":%s}]}
                    """.formatted(price))).andExpect(status().isBadRequest());
        }
        mvc.perform(post("/api/purchase-orders/{no}/audit"," FX-PO ").session(session).header(HEADER,id)).andExpect(status().isBadRequest());
        mvc.perform(post("/api/purchase-orders/{no}/audit"," FX-PO ").session(session).header(HEADER,id)
            .contentType("application/json").content("{\"documentId\":\""+orderId+"\",\"expectedVersion\":0}"))
            .andExpect(status().isConflict());
        mvc.perform(post("/api/purchase-requisitions/{no}/push-down"," FX-REQ ").session(session).header(HEADER,id)).andExpect(status().isGone());
        mvc.perform(get("/api/lists/purchase-requisition-source-selector").session(session).header(HEADER,id))
            .andExpect(status().isOk()).andExpect(jsonPath("$.rows[0].taxInclusiveUnitPrice").exists());
        mvc.perform(get("/api/lists/supplier-master-selector").param("keyword","FX-S").session(session).header(HEADER,id))
            .andExpect(status().isOk()).andExpect(jsonPath("$.rows[0].defaultCurrencyCode").value("JPY"));
    }

    @Test void redCreator() throws Exception {
        try {
            TenantContext.setTenant(platform.queryForMap(AccountSetView.SELECT+" FROM sys_account_set a WHERE code='FIRST'"));
            tenant.update("INSERT INTO md_customer(code,name) VALUES ('XREV','XREV')");
            tenant.update("INSERT INTO sales_out(bill_no,customer_id,bill_date,status) SELECT 'XREV',id,current_date,'AUDITED' FROM md_customer WHERE code='XREV'");
        } finally { TenantContext.clear(); }
        mvc.perform(post("/api/sales-outs/XREV/red-reverse").session(session).header(HEADER,id)
            .contentType("application/json").content("{\"billDate\":\"2026-06-01\"}")).andExpect(status().isConflict());
        try {
            TenantContext.setTenant(platform.queryForMap(AccountSetView.SELECT+" FROM sys_account_set a WHERE code='FIRST'"));
            tenant.update("UPDATE sales_out SET exchange_rate=1,fx_status='KNOWN',base_amount=0,base_net_amount=0,base_tax_amount=0 WHERE bill_no='XREV'");
        } finally { TenantContext.clear(); }
        mvc.perform(post("/api/sales-outs/XREV/red-reverse").session(session).header(HEADER,id)
            .contentType("application/json").content("{\"billDate\":\"2026-06-01\"}")).andExpect(status().is2xxSuccessful());
        try {
            TenantContext.setTenant(platform.queryForMap(AccountSetView.SELECT+" FROM sys_account_set a WHERE code='FIRST'"));
            assertThat(tenant.queryForObject("SELECT created_by_name FROM sales_out WHERE red_source_bill_id IS NOT NULL",String.class)).isEqualTo(owner);
        } finally { TenantContext.clear(); }
    }

    @Test void missingCredentialsStopStartup() {
        new org.springframework.boot.test.context.runner.ApplicationContextRunner()
            .withBean(com.zaxxer.hikari.HikariDataSource.class, () -> new com.zaxxer.hikari.HikariDataSource())
            .withPropertyValues("BLD_MAINTENANCE_DB_USERNAME=","BLD_MAINTENANCE_DB_PASSWORD=")
            .withUserConfiguration(MaintenanceChannel.class)
            .run(app -> assertThat(app.getStartupFailure()).hasRootCauseMessage("缺少运维凭据"));
    }

    private static final String PRICE_BODY = """
        {"unitPrice":"1.123456","taxIncluded":true,"taxRate":"13","reason":"首价","requestId":"%s"}
        """;

    private void partnerChecks(org.springframework.jdbc.core.JdbcTemplate raw,MockHttpSession user,String account,
            String side,UUID partner,UUID product,UUID mapping,UUID shared) throws Exception {
        String api="/api/master-data/"+side+"-material-prices";
        String mappings=api+"/mappings";
        String item=mappings+"/"+mapping;
        String price=item+"/prices/CNY";
        String payload=PRICE_BODY.formatted(shared);
        String create="""
            {"partnerId":"%s","productId":"%s","partnerProductCode":"second","isDefault":true}
            """.formatted(partner,product);
        assertThat(raw.queryForObject("SELECT count(*) FROM md_product_partner_code WHERE partner_id=?",Integer.class,partner)).isOne();
        assertThat(raw.queryForObject("SELECT NOT enabled AND NOT is_default AND version=1 FROM md_product_partner_code WHERE id=?",Boolean.class,mapping)).isTrue();
        assertThat(raw.queryForObject("SELECT count(*) FROM sys_operation_log WHERE target_id=? AND action_code='UPDATE' AND success",Integer.class,mapping)).isOne();
        String enable="{\"enabled\":true,\"expectedVersion\":1,\"isDefault\":true}";
        partnerWrite(user,account,item,"{\"isDefault\":true,\"expectedVersion\":1}",409);
        partnerWrite(user,account,item,"{\"enabled\":true,\"expectedVersion\":0}",409);
        partnerWrite(user,account,price,payload,409);
        for (String table:List.of("md_"+side,"md_product")) {
            boolean products=table.equals("md_product");
            var id=products?product:partner;
            raw.update("UPDATE "+table+" SET audit_status='DRAFT' WHERE id=?",id);
            mvc.perform(get(api+"/options?products="+products).session(user).header(HEADER,account))
                .andExpect(status().isOk()).andExpect(content().string(org.hamcrest.Matchers.not(org.hamcrest.Matchers.containsString(id.toString()))));
            partnerWrite(user,account,mappings,create,409);
            partnerWrite(user,account,item,enable,409);
            raw.update("UPDATE "+table+" SET audit_status='AUDITED' WHERE id=?",id);
        }
        String resolve=api+"/resolve?currencyCode=CNY&partnerId="+partner+"&productId="+product;
        mvc.perform(get(resolve).session(user).header(HEADER,account)).andExpect(status().isOk()).andExpect(jsonPath("$.status").value("NONE"));
        partnerWrite(user,account,item,enable,200);
        mvc.perform(get(resolve).session(user).header(HEADER,account)).andExpect(status().isOk()).andExpect(jsonPath("$.status").value("UNIQUE"))
            .andExpect(jsonPath("$.candidates[0].priceMissing").value(true));
        for (String table:List.of("md_"+side,"md_product")) {
            var id=table.equals("md_product")?product:partner;
            raw.update("UPDATE "+table+" SET audit_status='DRAFT' WHERE id=?",id);
            partnerWrite(user,account,price,payload,409);
            raw.update("UPDATE "+table+" SET audit_status='AUDITED' WHERE id=?",id);
        }
        for(String literal:List.of("\"NaN\"","\"Infinity\"","1e2","1E-6","\"+10\"","\" 10\"","\"0.000000\"","null"))
            partnerWrite(user,account,price,payload.replace("\"1.123456\"",literal),400);
        for(String reason:List.of("\"\"","\"  \"","\" 　\"","null"))
            partnerWrite(user,account,price,payload.replace("\"首价\"",reason),400);
        for(String literal:List.of("null","1e2","\"+10\"","\"100.001\"","\"0000\""))
            partnerWrite(user,account,price,payload.replace("\"13\"",literal),400);
        if(side.equals("supplier")) {
            partnerWrite(user,account,price,payload,409);
            payload=PRICE_BODY.formatted(UUID.randomUUID());
        }
        partnerWrite(user,account,price,payload,200);
        partnerWrite(user,account,price,payload,200);
        mvc.perform(get(mappings+"?q=abc").session(user).header(HEADER,account)).andExpect(status().isOk())
            .andExpect(jsonPath("$.length()").value(1)).andExpect(jsonPath("$[0].prices[0].unit_price").value("1.123456"));
        partnerWrite(user,account,price,payload.replace("首价","修改"),409);
        partnerWrite(user,account,price,PRICE_BODY.formatted(UUID.randomUUID()),409);
        partnerWrite(user,account,item+"/prices/USD",payload,409);
        partnerWrite(user,account,mappings,create,200);
        assertThat(raw.queryForObject("SELECT NOT is_default AND version=3 FROM md_product_partner_code WHERE id=?",Boolean.class,mapping)).isTrue();
        UUID second=raw.queryForObject("SELECT id FROM md_product_partner_code WHERE partner_id=? AND is_default",UUID.class,partner);
        partnerWrite(user,account,mappings+"/"+second+"/prices/CNY",payload,409);
        var barrier=new java.util.concurrent.CyclicBarrier(2);
        String concurrent=PRICE_BODY.formatted(UUID.randomUUID());
        try(var pool=java.util.concurrent.Executors.newFixedThreadPool(2)) {
            var futures=List.of("USD","EUR").stream().map(c->pool.submit(()->{
                barrier.await(10,java.util.concurrent.TimeUnit.SECONDS);
                return mvc.perform(put(item+"/prices/"+c).session(user).header(HEADER,account)
                    .contentType("application/json").content(concurrent)).andReturn().getResponse().getStatus();
            })).toList();
            assertThat(List.of(futures.getFirst().get(),futures.getLast().get())).containsExactlyInAnyOrder(200,409);
        }
        String opposite=api.replace(side,side.equals("customer")?"supplier":"customer");
        partnerWrite(user,account,opposite+"/mappings/"+mapping,enable,404);
        partnerWrite(user,account,opposite+"/mappings/"+mapping+"/prices/CNY",payload,404);
        mvc.perform(get(opposite+"/audit?mappingId="+mapping).session(user).header(HEADER,account)).andExpect(status().isNotFound());
        mvc.perform(get(api+"/audit?mappingId="+mapping+"&currencyCode=").session(user).header(HEADER,account))
            .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(2));
        mvc.perform(get(mappings)).andExpect(status().isUnauthorized());
        mvc.perform(get(resolve).session(user).header(HEADER,account)).andExpect(status().isOk()).andExpect(jsonPath("$.status").value("MULTIPLE"))
            .andExpect(jsonPath("$.candidates.length()").value(2)).andExpect(jsonPath("$.candidates[0].isDefault").value(true));
        String rev=api+"/reverse?currencyCode=CNY&partnerId="+partner;
        mvc.perform(get(rev).param("partnerCode","　AbC ").session(user).header(HEADER,account)).andExpect(status().isOk()).andExpect(jsonPath("$.found").value(true));
        mvc.perform(get(rev).param("partnerCode","ab").session(user).header(HEADER,account)).andExpect(status().isOk()).andExpect(jsonPath("$.found").value(false));
        String compare="/compare?currencyCode=CNY&productId="+product;
        mvc.perform(get(api+compare+"&sortDir=DESC").session(user).header(HEADER,account)).andExpect(status().isOk())
            .andExpect(jsonPath("$[0].normalizedComparePrice").value("0.994209"))
            .andExpect(jsonPath("$[1].priceMissing").value(true));
        if(side.equals("customer")) mvc.perform(get(opposite+compare).session(user).header(HEADER,account))
            .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(0));
        mvc.perform(get(opposite+compare).session(user).header(HEADER,account)).andExpect(status().isOk())
            .andExpect(content().string(org.hamcrest.Matchers.not(org.hamcrest.Matchers.containsString(mapping.toString()))));
        String preview=api+"/adjustments/preview",confirm=api+"/adjustments/confirm";
        String params="""
            {"mappingIds":["%s"],"currencyCode":"CNY","expectedTaxIncluded":true,"mode":"PERCENT","delta":"-100","reason":"test"
            """.formatted(mapping).trim();
        partnerWrite(user,account,preview,params+"}",200);
        String approved=params+",\"confirmZeroPrice\":true";
        var result=mvc.perform(post(preview).session(user).header(HEADER,account).contentType("application/json").content(approved+"}"))
            .andExpect(status().isOk()).andReturn().getResponse();
        String digest=new com.fasterxml.jackson.databind.ObjectMapper().readTree(result.getContentAsByteArray()).get("previewDigest").asText();
        UUID key=UUID.randomUUID();
        String body=approved+"""
            ,"previewDigest":"%s","requestId":"%s","targets":[{"mappingId":"%s","expectedVersion":0}]}
            """.formatted(digest,key,mapping);
        partnerWrite(user,account,confirm,body.replace("Version\":0","Version\":1"),409);
        partnerWrite(user,account,confirm,body,200);
        partnerWrite(user,account,confirm,body,200);
        partnerWrite(user,account,confirm,body.replace("test","other"),409);
        assertDifferentOperatorConflict(account,confirm,body);
        partnerWrite(user,account,confirm,body.replace(key.toString(),UUID.randomUUID().toString()),409);
        UUID batch=raw.queryForObject("SELECT batch_id FROM md_partner_price_audit WHERE request_id=?",UUID.class,key);
        mvc.perform(get(api+"/audit?source=BATCH&fromDate=2000-01-01&toDate=2099-01-01&batchId="+batch).session(user).header(HEADER,account)).andExpect(status().isOk())
            .andExpect(jsonPath("$.length()").value(1)).andExpect(jsonPath("$[0].new_unit_price").value("0.000000"));
        exerciseBatchRace(raw,user,account,api,mapping,second,product);
        raw.update("UPDATE md_product_partner_code SET is_default=false,partner_product_code='00-A/1' WHERE id=?",second);
        mvc.perform(get(resolve).session(user).header(HEADER,account)).andExpect(status().isOk()).andExpect(jsonPath("$.status").value("MULTIPLE"));
        for(String code:List.of("00-A/1","　00-a/1 ","00A1","0-A/1"))
            mvc.perform(get(rev).param("partnerCode",code).session(user).header(HEADER,account)).andExpect(status().isOk())
                .andExpect(jsonPath("$.found").value(code.contains("00-")));
        for(String blank:List.of(" "," ","　"))
            mvc.perform(get(rev).param("partnerCode",blank).session(user).header(HEADER,account)).andExpect(status().isBadRequest());
        raw.update("UPDATE md_product_partner_code SET enabled=false WHERE id=?",second);
        mvc.perform(get(rev).param("partnerCode","00-A/1").session(user).header(HEADER,account)).andExpect(status().isOk())
            .andExpect(jsonPath("$.found").value(false));
        raw.update("UPDATE md_product_partner_code SET enabled=true,partner_product_code='second' WHERE id=?",second);
        for(String table:List.of("md_"+side,"md_product")) {
            UUID id=table.equals("md_product")?product:partner;
            for(String change:List.of("enabled=false","audit_status='DRAFT'")) {
                raw.update("UPDATE "+table+" SET "+change+" WHERE id=?",id);
                mvc.perform(get(resolve).session(user).header(HEADER,account)).andExpect(status().isBadRequest());
                raw.update("UPDATE "+table+" SET enabled=true,audit_status='AUDITED' WHERE id=?",id);
            }
        }
        new PartnerPriceScenarios(mvc,user,account,raw,api,mapping,second,partner,product).exercise(opposite);
        // Only one of these transactions may commit.
        var race=raw.queryForObject("INSERT INTO md_"+side+"(code,name,audit_status) VALUES('RACE','RACE','AUDITED') RETURNING id",UUID.class);
        try(var pool=java.util.concurrent.Executors.newFixedThreadPool(2)) {
            var start=new java.util.concurrent.CyclicBarrier(2);
            var reverse=pool.submit(()->{
                start.await(10,java.util.concurrent.TimeUnit.SECONDS);
                return mvc.perform(post("/api/master-data/"+side+"/RACE/reverse").session(user).header(HEADER,account))
                    .andReturn().getResponse().getStatus();
            });
            var add=pool.submit(()->{
                start.await(10,java.util.concurrent.TimeUnit.SECONDS);
                return mvc.perform(post(mappings).session(user).header(HEADER,account).contentType("application/json")
                    .content(create.replace(partner.toString(),race.toString()))).andReturn().getResponse().getStatus();
            });
            assertThat(List.of(reverse.get(),add.get())).containsExactlyInAnyOrder(200,409);
            assertThat(raw.queryForObject("SELECT count(*) FROM md_"+side+" p JOIN md_product_partner_code m ON p.id=m.partner_id WHERE p.audit_status='DRAFT'",Integer.class)).isZero();
        }
    }

    private void assertDifferentOperatorConflict(String account,String endpoint,String payload) throws Exception {
        String login="price_"+UUID.randomUUID();
        String password=UUID.randomUUID().toString();
        UUID actor=platform.queryForObject("""
            INSERT INTO sys_user(username,display_name,password_hash) VALUES (?,'价格复核',?) RETURNING id
            """,UUID.class,login,new com.bld.erp.system.security.PasswordHashService().encode(password));
        try {
            platform.update("INSERT INTO sys_user_role(user_id,role_id) SELECT ?,id FROM sys_role WHERE code='ADMIN'",actor);
            platform.update("""
                INSERT INTO sys_user_account_set(user_id,account_set_id,role_id,role_code)
                SELECT ?,?::uuid,id,code FROM sys_role WHERE code='ADMIN'
                """,actor,account);
            var credentials=new com.fasterxml.jackson.databind.ObjectMapper().writeValueAsBytes(Map.of(
                "username",login,"password",password,"accountSetCode","PRICE1"));
            var other=(MockHttpSession)mvc.perform(post("/api/system/login").contentType("application/json").content(credentials))
                .andExpect(status().isOk()).andReturn().getRequest().getSession(false);
            partnerWrite(other,account,endpoint,payload,409);
        } finally {
            platform.update("UPDATE sys_user SET enabled=false WHERE id=?",actor);
        }
    }

    private void exerciseBatchRace(org.springframework.jdbc.core.JdbcTemplate raw,MockHttpSession user,String account,
            String api,UUID mapping,UUID second,UUID product) throws Exception {
        String preview=api+"/adjustments/preview",confirm=api+"/adjustments/confirm";
        String item=api+"/mappings/"+second+"/prices/CNY";
        partnerWrite(user,account,item,PRICE_BODY.formatted(UUID.randomUUID()),200);
        String params="""
            {"mappingIds":["%s","%s"],"currencyCode":"CNY","expectedTaxIncluded":true,"mode":"FIXED","delta":"1","reason":"race"
            """.formatted(mapping,second).trim();
        partnerWrite(user,account,preview,params+",\"operatorId\":1}",400);
        var response=mvc.perform(post(preview).session(user).header(HEADER,account).contentType("application/json").content(params+"}"))
            .andExpect(status().isOk()).andReturn().getResponse();
        var digest=new com.fasterxml.jackson.databind.ObjectMapper().readTree(response.getContentAsByteArray()).get("previewDigest").asText();
        String body=params+"""
            ,"previewDigest":"%s","requestId":"%s","targets":[{"mappingId":"%s","expectedVersion":1},{"mappingId":"%s","expectedVersion":0}]}
            """.formatted(digest,UUID.randomUUID(),mapping,second);
        String manual=PRICE_BODY.formatted(UUID.randomUUID()).replace("1.123456","7").replace("{","{\"expectedVersion\":0,");
        var barrier=new java.util.concurrent.CyclicBarrier(2);
        try(var pool=java.util.concurrent.Executors.newFixedThreadPool(2)) {
            var batch=pool.submit(()->{
                barrier.await(10,java.util.concurrent.TimeUnit.SECONDS);
                return mvc.perform(post(confirm).session(user).header(HEADER,account).contentType("application/json").content(body))
                    .andReturn().getResponse().getStatus();
            });
            var direct=pool.submit(()->{
                barrier.await(10,java.util.concurrent.TimeUnit.SECONDS);
                return mvc.perform(put(item).session(user).header(HEADER,account).contentType("application/json").content(manual))
                    .andReturn().getResponse().getStatus();
            });
            assertThat(List.of(batch.get(),direct.get())).containsExactlyInAnyOrder(200,409);
            assertThat(raw.queryForObject("SELECT version FROM md_product_partner_price WHERE mapping_id=? AND currency_code='CNY'",
                Long.class,mapping)).isEqualTo(batch.get()==200?2L:1L);
            assertThat(raw.queryForObject("SELECT count(*) FROM md_partner_price_audit WHERE source='BATCH' AND reason='race' AND mapping_id IN (?,?)",
                Integer.class,mapping,second)).isEqualTo(batch.get()==200?2:0);
        }
        partnerWrite(user,account,api+"/mappings/"+second+"/prices/GBP",
            PRICE_BODY.formatted(UUID.randomUUID()).replace("true","false").replace("1.123456","10"),200);
        mvc.perform(get(api+"/compare?currencyCode=GBP&taxBasis=INCLUDED&productId="+product).session(user).header(HEADER,account)).andExpect(status().isOk())
            .andExpect(jsonPath("$[0].normalizedComparePrice").value("11.300000")).andExpect(jsonPath("$[1].priceMissing").value(true));
    }

    @Test void partnerPermissionsAndLocking() throws Exception {
        String firstApi="/api/master-data/customer-material-prices/mappings";
        UUID firstOwner, firstProduct;
        try {
            TenantContext.setTenant(platform.queryForMap(AccountSetView.SELECT+" FROM sys_account_set a WHERE code='FIRST'"));
            firstOwner=tenant.queryForObject("INSERT INTO md_customer(code,name,audit_status) VALUES('P-FIRST','第一','AUDITED') RETURNING id",UUID.class);
            firstProduct=tenant.queryForObject("UPDATE md_product SET enabled=true,audit_status='AUDITED' WHERE code='CP-001' RETURNING id",UUID.class);
        } finally { TenantContext.clear(); }
        partnerWrite(session,id,firstApi,"""
            {"partnerId":"%s","productId":"%s","partnerProductCode":"abc","prices":{"CNY":%s}}
            """.formatted(firstOwner,firstProduct,PRICE_BODY.formatted(UUID.randomUUID()).replace("1.123456","9.876543")),200);
        mvc.perform(get(firstApi).session(session).header(HEADER,id)).andExpect(status().isOk())
            .andExpect(jsonPath("$[0].prices[0].unit_price").value("9.876543"));
        var target=NativeFixture.create(lifecycle,platform,owner,"PRICE1");
        var raw=new org.springframework.jdbc.core.JdbcTemplate(new org.springframework.jdbc.datasource.DriverManagerDataSource(
            NativeFixture.tenantUrl(target.get("databaseName").toString()),
            System.getenv("BLD_MAINTENANCE_DB_USERNAME"),System.getenv("BLD_MAINTENANCE_DB_PASSWORD")));
        var account=target.get("id").toString();
        var body=new com.fasterxml.jackson.databind.ObjectMapper().writeValueAsString(Map.of(
            "username",owner,"password",System.getenv("BLD_BOOTSTRAP_PASSWORD"),"accountSetCode","PRICE1"));
        var user=(MockHttpSession)mvc.perform(post("/api/system/login").contentType("application/json").content(body))
            .andExpect(status().isOk()).andReturn().getRequest().getSession(false);
        String api="/api/master-data/customer-material-prices/mappings";
        var product=raw.queryForObject("SELECT id FROM md_product WHERE code='CP-001'",UUID.class);
        raw.update("UPDATE md_product SET enabled=true,audit_status='AUDITED' WHERE id=?",product);
        var shared=UUID.randomUUID();
        for (String side:List.of("customer","supplier")) {
            String table=side.equals("customer")?"md_customer":"md_supplier";
            var partner=raw.queryForObject("INSERT INTO "+table+"(code,name,audit_status) VALUES('S1','S1','AUDITED') RETURNING id",UUID.class);
            String endpoint=api.replace("customer",side);
            var start=new java.util.concurrent.CyclicBarrier(2);
            try (var pool=java.util.concurrent.Executors.newFixedThreadPool(2)) {
                java.util.concurrent.Callable<Integer> create=()->{
                    start.await(10,java.util.concurrent.TimeUnit.SECONDS);
                    return mvc.perform(post(endpoint).session(user).header(HEADER,account).contentType("application/json")
                        .content("""
                            {"partnerId":"%s","productId":"%s","partnerProductCode":"abc","isDefault":true}
                            """.formatted(partner,product))).andReturn().getResponse().getStatus();
                };
                var first=pool.submit(create);
                var second=pool.submit(create);
                assertThat(List.of(first.get(),second.get())).containsExactlyInAnyOrder(200,409);
            }
            mvc.perform(get(endpoint).session(user).header(HEADER,account)).andExpect(status().isOk())
                .andExpect(jsonPath("$[0].is_default").value(true));
            var mapping=raw.queryForObject("SELECT id FROM md_product_partner_code WHERE partner_id=?",UUID.class,partner);
            mvc.perform(patch(endpoint+"/"+mapping).session(user).header(HEADER,account).contentType("application/json")
                .content("{\"enabled\":false,\"expectedVersion\":0}")).andExpect(status().isOk());
            partnerChecks(raw,user,account,side,partner,product,mapping,shared);
            mvc.perform(post("/api/master-data/"+side+"/S1/reverse").session(user).header(HEADER,account))
                .andExpect(status().isConflict());
            String grant="UPDATE sys_permission SET enabled=? WHERE permission_code LIKE ? AND role_id=(SELECT id FROM sys_role WHERE code='ADMIN')";
            String prefix="master."+side+"MaterialPrice.";
            var imports=new PartnerImportScenarios(mvc,user,account,raw,side+"MaterialPrice");
            var imported=imports.run();
            var matrix=new PartnerPriceScenarios(mvc,user,account,raw,endpoint.replace("/mappings",""),mapping,null,partner,product);
            try {
                var reads=List.of(endpoint.replace("/mappings","/options?products=true"),endpoint.replace("/mappings","/audit?mappingId="+mapping));
                platform.update(grant,false,prefix+"read");
                matrix.permissions(200,400);
                for(String path:reads) mvc.perform(get(path).session(user).header(HEADER,account)).andExpect(status().isOk());
                partnerWrite(user,account,endpoint+"/"+mapping,"{\"expectedVersion\":3,\"remark\":\"修改\"}",200);
                partnerWrite(user,account,endpoint+"/"+mapping+"/prices/HKD",PRICE_BODY.formatted(UUID.randomUUID()),200);
                platform.update(grant,true,prefix+"read");
                platform.update(grant,false,prefix+"manage");
                matrix.permissions(200,403);
                imports.denied(imported);
                for(String path:reads) mvc.perform(get(path).session(user).header(HEADER,account)).andExpect(status().isOk());
                partnerWrite(user,account,endpoint+"/"+mapping,"{}",403);
                partnerWrite(user,account,endpoint+"/"+mapping+"/prices/HKD","{}",403);
                mvc.perform(get(endpoint).session(user).header(HEADER,account)).andExpect(status().isOk());
                mvc.perform(post(endpoint).session(user).header(HEADER,account).contentType("application/json").content("{}"))
                    .andExpect(status().isForbidden());
                platform.update(grant,false,prefix+"read");
                String opposite="master."+(side.equals("customer")?"supplier":"customer")+"MaterialPrice.%";
                try {
                    platform.update(grant,false,opposite);
                    matrix.permissions(403,403);
                    platform.update(grant,true,opposite);
                    platform.update(grant,false,"master.data.manage");
                    matrix.permissions(403,403);
                } finally {
                    platform.update(grant,true,opposite);
                    platform.update(grant,true,"master.data.manage");
                }
                for(String path:reads) mvc.perform(get(path).session(user).header(HEADER,account)).andExpect(status().isForbidden());
                partnerWrite(user,account,endpoint+"/"+mapping,"{}",403);
                partnerWrite(user,account,endpoint+"/"+mapping+"/prices/HKD","{}",403);
                mvc.perform(get(endpoint).session(user).header(HEADER,account)).andExpect(status().isForbidden());
            } finally {
                platform.update(grant,true,prefix+"%");
            }
        }
        mvc.perform(post("/api/master-data/product/CP-001/reverse").session(user).header(HEADER,account)).andExpect(status().isConflict());
        raw.update("UPDATE md_product SET audit_status='DRAFT' WHERE id=?",product);
        mvc.perform(delete("/api/master-data/product/CP-001?expectedVersion=0").param("expectedId",product.toString()).session(user).header(HEADER,account)).andExpect(status().isConflict());
        try (var connection=raw.getDataSource().getConnection();var statement=connection.createStatement()) {
            connection.setAutoCommit(false);
            statement.execute("SELECT pg_advisory_xact_lock(71010,1)");
            String malformed="""
                {"mappingIds":["%s"],"targets":[{"mappingId":"%s"}],"requestId":"%s","previewDigest":"test"}
                """.formatted(firstProduct,firstProduct,UUID.randomUUID());
            partnerWrite(user,account,api.replace("/mappings","/adjustments/confirm"),malformed,400);
            mvc.perform(post(api).session(user).header(HEADER,account).contentType("application/json").content("{}"))
                .andExpect(status().isConflict());
            connection.rollback();
        }
    }

    @Test void purchaseLegacyIsolationAndCleanup() throws Exception {
        var target=NativeFixture.create(lifecycle,platform,owner,"PURFIX");
        var raw=new org.springframework.jdbc.core.JdbcTemplate(new org.springframework.jdbc.datasource.DriverManagerDataSource(
            NativeFixture.tenantUrl(target.get("databaseName").toString()),
            System.getenv("BLD_MAINTENANCE_DB_USERNAME"),System.getenv("BLD_MAINTENANCE_DB_PASSWORD")));
        var account=target.get("id").toString();
        var json=new com.fasterxml.jackson.databind.ObjectMapper();
        var secret=System.getenv("BLD_BOOTSTRAP_PASSWORD");
        var login=json.writeValueAsString(Map.of("username",owner,"password",secret,"accountSetCode","PURFIX"));
        var user=(MockHttpSession)mvc.perform(post("/api/system/login").contentType("application/json").content(login))
            .andExpect(status().isOk()).andReturn().getRequest().getSession(false);
        String path="/api/purchase-legacy", command=path+"/cleanup";
        for (var url:List.of(path,"/api/purchase-plans/PLAN")) {
            mvc.perform(get(url).session(user)).andExpect(status().isConflict());
            mvc.perform(get(url).session(user).header(HEADER,id)).andExpect(status().isConflict());
        }
        mvc.perform(post(command).session(user).contentType("application/json").content("{}")).andExpect(status().isConflict());
        mvc.perform(post(command).session(user).header(HEADER,id).contentType("application/json").content("{}")).andExpect(status().isConflict());
        mvc.perform(post("/api/purchase-orders/X/audit").session(user).header(HEADER,account)
            .contentType("application/json").content("{\"expectedVersion\":0,\"expectedVersion\":1}"))
            .andExpect(status().isBadRequest()).andExpect(jsonPath("$.message").value("请求包含重复字段或格式错误"));
        raw.update("""
            insert into purchase_order(bill_no,supplier_id,bill_date,status)
            select n,id,current_date,case when n in ('CLOSE','AUD') then 'AUDITED' else 'DRAFT' end
            from md_supplier cross join unnest(array['CLOSE','AUD','LOST','POSTED','NORMAL','DOWN']) n where code='GYS-001'
            """);
        raw.update("""
            insert into purchase_order_line(order_id,line_no,product_id,warehouse_id,qty,unit_price,amount,source_purchase_plan_no)
            select o.id,1,p.id,w.id,1,1,1,case when bill_no not in ('NORMAL','CLOSE') then 'PLAN' end
            from purchase_order o,md_product p,md_warehouse w where p.code='CP-001' and w.code='CK-001'
            """);
        raw.update("""
            insert into purchase_in(bill_no,supplier_id,source_order_id,bill_date,status)
            select 'SECRET-'||bill_no,supplier_id,id,current_date,case when bill_no='NORMAL' then 'AUDITED' else 'DRAFT' end
            from purchase_order where bill_no in ('CLOSE','DOWN','NORMAL')
            """);
        raw.update("""
            insert into purchase_in_line(bill_id,line_no,product_id,warehouse_id,qty,unit_price,amount,source_order_no,source_line_no)
            select i.id,1,l.product_id,l.warehouse_id,1,1,1,o.bill_no,1 from purchase_in i join purchase_order o on i.source_order_id=o.id
            join purchase_order_line l on l.order_id=o.id
            """);
        raw.update("""
            insert into inv_stock_txn(txn_type,product_id,warehouse_id,qty_delta,source_bill_type,source_bill_id,source_bill_no,amount)
            select 'IN',l.product_id,l.warehouse_id,1,'PURCHASE_IN',o.id,o.bill_no,0 from purchase_order o
            join purchase_order_line l on l.order_id=o.id where o.bill_no='POSTED'
            """);
        raw.update("insert into purchase_requisition(source_type,bill_no,supplier_id,status) select 'MANUAL','REQ',id,'AUDITED' from md_supplier where code='GYS-001'");
        raw.update("""
            insert into purchase_requisition_line(requisition_id,line_no,product_id,qty)
            select r.id,1,p.id,2 from purchase_requisition r,md_product p where p.code='CP-001'
            """);
        raw.update("""
            insert into purchase_plan(bill_no,source_requisition_id,source_requisition_no,supplier_id,supplier_code_snapshot,supplier_name_snapshot,status)
            select 'PLAN',id,bill_no,supplier_id,'S','S','AUDITED' from purchase_requisition
            """);
        raw.update("""
            insert into purchase_plan_line(plan_id,line_no,source_requisition_line_id,source_requisition_no,source_requisition_line_no,
                product_id,product_code_snapshot,product_name_snapshot,qty,ordered_qty)
            select p.id,1,r.id,'REQ',1,r.product_id,'P','P',2,1 from purchase_plan p,purchase_requisition_line r
            """);
        String weight="9999999999999999.12345678";
        for (var table:List.of("purchase_plan_line","purchase_requisition_line"))
            raw.update("UPDATE "+table+" SET net_weight_snapshot=?::numeric,gross_weight_snapshot=?::numeric",weight,weight);
        for (var url:List.of("/api/purchase-plans/PLAN","/api/purchase-requisitions/REQ"))
            mvc.perform(get(url).session(user).header(HEADER,account)).andExpect(status().isOk())
                .andExpect(jsonPath("$.lines[0].netWeight").value(weight))
                .andExpect(jsonPath("$.lines[0].grossWeight").value(weight));
        raw.update("""
            update purchase_order_line set source_purchase_plan_id=p.plan_id,source_purchase_plan_line_id=p.id,
            source_purchase_plan_line_no=1 from purchase_plan_line p where order_id=(select id from purchase_order where bill_no='AUD')
            """);
        raw.update("""
            insert into purchase_return(bill_no,supplier_id,bill_date,status)
            select 'RETURN',supplier_id,current_date,'AUDITED' from purchase_in where bill_no='SECRET-NORMAL'
            """);
        raw.update("""
            insert into purchase_return_line(bill_id,line_no,source_in_no,source_line_no,product_id,warehouse_id,qty,unit_price,amount)
            select r.id,1,i.bill_no,l.line_no,l.product_id,l.warehouse_id,0.25,1,0.25
            from purchase_return r cross join purchase_in i join purchase_in_line l on l.bill_id=i.id
            where r.bill_no='RETURN' and i.bill_no='SECRET-NORMAL'
            """);
        raw.update("""
            insert into purchase_in(bill_no,supplier_id,bill_date,status)
            select 'BLUE',supplier_id,current_date,'AUDITED' from purchase_in where bill_no='SECRET-NORMAL'
            """);
        raw.update("""
            insert into purchase_in(bill_no,supplier_id,bill_date,status,red_source_bill_id)
            select 'RED',supplier_id,current_date,'AUDITED',id from purchase_in where bill_no='BLUE'
            """);
        assertThat(raw.update("""
            insert into purchase_in_line(bill_id,line_no,product_id,warehouse_id,qty,unit_price,amount)
            select i.id,1,l.product_id,l.warehouse_id,1,1,1 from purchase_in i cross join purchase_in_line l
            where i.bill_no in ('BLUE','RED') and l.bill_id=(select id from purchase_in where bill_no='SECRET-NORMAL')
            """)).isEqualTo(2);
        mvc.perform(get("/api/lists/purchase-in-source-selector").session(user).header(HEADER,account))
            .andExpect(status().isOk()).andExpect(jsonPath("$.rows.length()").value(1))
            .andExpect(jsonPath("$.rows[0].billNo").value("SECRET-NORMAL"))
            .andExpect(jsonPath("$.rows[0].returnedQty").value(0.25))
            .andExpect(jsonPath("$.rows[0].remainingQty").value(0.75));
        var grant="UPDATE sys_permission SET enabled=? WHERE role_id=(SELECT id FROM sys_role WHERE code='ADMIN') AND permission_code=?";
        try {
            platform.update(grant,false,"system.account_set.manage");
            mvc.perform(get(path).session(user).header(HEADER,account)).andExpect(status().isForbidden());
            mvc.perform(post(command).session(user).header(HEADER,account).contentType("application/json").content("{}"))
                .andExpect(status().isForbidden());
            platform.update(grant,false,"purchase.in.read");
            var payload=json.writeValueAsString(Map.of("documentId",raw.queryForObject("select id from purchase_order where bill_no='CLOSE'",String.class),
                "expectedVersion",0,"reason","核查"));
            var blocked=mvc.perform(post("/api/document-lifecycle/purchaseOrder/CLOSE/close").session(user).header(HEADER,account)
                .contentType("application/json").content(payload)).andExpect(status().isConflict()).andReturn().getResponse();
            assertThat(blocked.getContentAsString(java.nio.charset.StandardCharsets.UTF_8)).contains("草稿入库").doesNotContain("SECRET-CLOSE");
            var linePayload=(com.fasterxml.jackson.databind.node.ObjectNode)json.readTree(payload);
            linePayload.put("lineId",raw.queryForObject("select l.id from purchase_order_line l join purchase_order o on o.id=l.order_id where bill_no='CLOSE'",String.class));
            var batch=json.createObjectNode().put("reason","核查");
            batch.putArray("targets").add(linePayload.put("billNo","CLOSE"));
            for (var route:Map.of("CLOSE/lines/1/close",linePayload,"actions/batch/close",batch).entrySet()) {
                var denied=mvc.perform(post("/api/document-lifecycle/purchaseOrder/"+route.getKey()).session(user).header(HEADER,account)
                    .contentType("application/json").content(route.getValue().toString())).andExpect(status().isConflict()).andReturn().getResponse();
                assertThat(denied.getContentAsString(java.nio.charset.StandardCharsets.UTF_8)).contains("草稿入库").doesNotContain("SECRET-CLOSE");
            }
        } finally {
            platform.update(grant,true,"purchase.in.read");
            platform.update(grant,true,"system.account_set.manage");
        }
        var preview=json.readTree(mvc.perform(get(path).session(user).header(HEADER,account)).andExpect(status().isOk())
            .andReturn().getResponse().getContentAsByteArray());
        var requests=new HashMap<String,com.fasterxml.jackson.databind.node.ObjectNode>();
        for (var row:preview) if ("ORDER".equals(row.path("kind").asText())) {
            requests.put(row.path("billNo").asText(),json.createObjectNode().put("kind","ORDER").put("id",row.path("id").asText())
                .put("digest",row.path("digest").asText()).put("expectedVersion",0).put("reason","历史核查")
                .put("requestId",UUID.randomUUID().toString()).put("password",secret));
        }
        assertThat(requests.keySet()).containsExactlyInAnyOrder("LOST","POSTED","AUD","DOWN");
        var lost=requests.get("LOST");
        mvc.perform(post(command).session(user).header(HEADER,account).contentType("application/json")
            .content(lost.deepCopy().put("password",UUID.randomUUID().toString()).toString())).andExpect(status().is4xxClientError());
        for (var body:List.of(requests.get("POSTED"),requests.get("DOWN"),lost.deepCopy().put("digest","stale"),
                lost.deepCopy().put("id",raw.queryForObject("select id from purchase_order where bill_no='NORMAL'",String.class)))) {
            mvc.perform(post(command).session(user).header(HEADER,account).contentType("application/json").content(body.toString()))
                .andExpect(status().isConflict());
        }
        mvc.perform(post(command).session(user).header(HEADER,account).contentType("application/json").content(requests.get("AUD").toString()))
            .andExpect(status().isOk());
        assertThat(raw.queryForObject("select ordered_qty=0 from purchase_plan_line",Boolean.class)).isTrue();
        var barrier=new java.util.concurrent.CyclicBarrier(2);
        try (var pool=java.util.concurrent.Executors.newFixedThreadPool(2)) {
            java.util.concurrent.Callable<Boolean> cleanup=()->{
                barrier.await(10,java.util.concurrent.TimeUnit.SECONDS);
                var response=mvc.perform(post(command).session(user).header(HEADER,account).contentType("application/json").content(lost.toString()))
                    .andExpect(status().isOk()).andReturn().getResponse();
                return json.readTree(response.getContentAsByteArray()).path("replayed").asBoolean();
            };
            var a=pool.submit(cleanup);
            var b=pool.submit(cleanup);
            assertThat(List.of(a.get(),b.get())).containsExactlyInAnyOrder(true,false);
        }
        assertThat(raw.queryForObject("select count(*) from sys_operation_log where target_no='LOST' and success",Integer.class)).isOne();
        assertThat(raw.queryForObject("select count(*) from purchase_order where status='VOID'",Integer.class)).isEqualTo(2);
        mvc.perform(post("/api/system/account-sets/current").session(user).header(HEADER,account)
            .contentType("application/json").content("{\"accountSetCode\":\"FIRST\"}")).andExpect(status().isOk());
        mvc.perform(post(command).session(user).header(HEADER,id).contentType("application/json").content(lost.toString()))
            .andExpect(status().isConflict());
    }
}
