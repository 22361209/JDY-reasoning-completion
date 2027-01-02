package com.bld.erp;

import com.bld.erp.system.tenant.*;
import com.bld.erp.production.application.*;
import com.fasterxml.jackson.databind.JsonNode;
import java.util.concurrent.*;
import java.util.*;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;


import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import org.springframework.web.context.WebApplicationContext;
import static org.assertj.core.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
class ProductionPreviewTest {
    @Autowired WebApplicationContext context;
    @Autowired PlatformJdbc platform;
    @Autowired AccountLifecycle lifecycle;
    MockMvc mvc;
    MockHttpSession session;
    String id;
    final String owner=System.getenv("BLD_BOOTSTRAP_ADMIN");
    static final String HEADER="X-Account-Set-Id";
    static final String PLANS="/api/production/plans";
    static final String PREVIEW=PLANS+"/netting-preview";
    final com.fasterxml.jackson.databind.ObjectMapper json=new com.fasterxml.jackson.databind.ObjectMapper();

    @org.springframework.test.context.DynamicPropertySource
    static void previewConfiguration(org.springframework.test.context.DynamicPropertyRegistry registry) {
        byte[] bytes=new byte[32];
        new java.security.SecureRandom().nextBytes(bytes);
        String configured=Base64.getEncoder().encodeToString(bytes);
        registry.add("bld.production-preview-key",()->configured);
    }

    @Test void deploymentKey() throws Exception {
        var factory=ProductionPreviewService.class.getDeclaredConstructor(ProductionDemandQuery.class,ProductionSupplyQuery.class,
            com.bld.erp.system.security.CurrentSessionService.class,com.fasterxml.jackson.databind.ObjectMapper.class,
            String.class,boolean.class);
        factory.setAccessible(true);
        var disabled=factory.newInstance(null,null,null,json,"",false);
        assertThatThrownBy(()->disabled.preview(json.createObjectNode()))
            .isInstanceOfSatisfying(org.springframework.web.server.ResponseStatusException.class,
                e->assertThat(e.getStatusCode().value()).isEqualTo(503));
        for (var invalid:List.of("!",Base64.getEncoder().encodeToString(new byte[31])))
            assertThatThrownBy(()->factory.newInstance(null,null,null,json,invalid,false))
                .hasRootCauseInstanceOf(IllegalArgumentException.class);
    }

    private String login;
    private org.springframework.jdbc.core.JdbcTemplate fixture(String code) throws Exception {
        mvc=MockMvcBuilders.webAppContextSetup(context).apply(org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity()).build();
        var target=NativeFixture.create(lifecycle,platform,owner,code);
        var raw=new org.springframework.jdbc.core.JdbcTemplate(new org.springframework.jdbc.datasource.DriverManagerDataSource(
            NativeFixture.tenantUrl(target.get("databaseName").toString()),
            System.getenv("BLD_MAINTENANCE_DB_USERNAME"),System.getenv("BLD_MAINTENANCE_DB_PASSWORD")));
        login=json.writeValueAsString(Map.of("username",owner,"password",System.getenv("BLD_BOOTSTRAP_PASSWORD"),"accountSetCode",code));
        session=(MockHttpSession)mvc.perform(post("/api/system/login").contentType("application/json").content(login))
            .andExpect(status().isOk()).andReturn().getRequest().getSession(false);
        id=target.get("id").toString();
        raw.update("update tenant_runtime_state set initialized=true");
        platform.update("update sys_account_set set initialized=true where id=?::uuid",id);
        raw.execute("""
            insert into md_product(code,name,unit,unit_id,product_category_id,audit_status,default_warehouse_id,default_warehouse_code,is_produce,is_sale,default_workshop_id)
            select x,x,'PCS',u.id,c.id,'AUDITED',w.id,w.code,x<>'MR-C',true,d.id
            from md_unit u,md_product_category c,md_warehouse w,md_production_department d,unnest(array['MR-A','MR-B','MR-C']) x
            where u.code='PCS' and c.code='002' and w.code='CK-001' and d.code=case when x='MR-B' then 'CY' else 'HJ' end;
            insert into prod_bom(code,product_id) select code,id from md_product where code in ('MR-A','MR-B');
            insert into prod_bom_line(bom_id,line_no,material_id,qty,material_qty,product_qty,unit_qty,issue_warehouse_id)
            select b.id,1,p.id,n,n,1,n,p.default_warehouse_id from prod_bom b,md_product p,
            (values('MR-A','MR-B',1),('MR-B','MR-C',0.3755)) v(parent,child,n)
            where b.code=parent and p.code=child;
            insert into inv_stock_balance(product_id,warehouse_id,qty_on_hand,qty_available,qty_reserved)
            select id,default_warehouse_id,1250,1200,50 from md_product where code='MR-B';
            insert into sales_order(bill_no,customer_id,status,bill_date) select 'MR-S',id,'AUDITED',current_date from md_customer limit 1;
            insert into sales_order_line(order_id,line_no,product_id,product_code_snapshot,product_name_snapshot,product_unit_snapshot,qty,unit_price,amount,shipped_qty,plan_delivery_date)
            select o.id,n,p.id,p.code,p.name,p.unit,2000,1,2000,500,current_date+3 from sales_order o,md_product p,generate_series(1,2) n where p.code='MR-A' and o.bill_no='MR-S';
            insert into purchase_order(bill_no,supplier_id,status,fx_status,exchange_rate,bill_date)
            select 'MR-PO',id,'AUDITED','KNOWN',1,current_date from md_supplier limit 1;
            insert into purchase_order_line(order_id,line_no,product_id,warehouse_id,product_unit_snapshot,qty,unit_price,amount,plan_delivery_date,fx_status,currency_code,exchange_rate,base_amount)
            select o.id,1,p.id,p.default_warehouse_id,p.unit,10,1,10,current_date+7,'KNOWN','CNY',1,10 from purchase_order o,md_product p where o.bill_no='MR-PO' and p.code='MR-C';
            """);
        return raw;
    }

    private void verifyTrackingRights(MockHttpSession limited,String permission) throws Exception {
        boolean tasks=permission.equals("production.task.read"), docs=permission.equals("production.document.read");
        for (var suffix:List.of("","/export.csv")) {
            mvc.perform(get("/api/lists/material-return-form-list"+suffix).session(limited).header(HEADER,id))
                .andExpect(status().is(docs?200:403));
            for (var key:List.of("task-track-report","kit-analysis-list")) {
                String url="/api/lists/"+key+suffix;
                var response=mvc.perform(get(url).session(limited).header(HEADER,id).param("analysisMode","TASK"))
                    .andExpect(status().is(tasks?200:403)).andReturn().getResponse();
                if (!tasks) continue;
                assertThat(response.getContentAsString(java.nio.charset.StandardCharsets.UTF_8))
                    .doesNotContain("completionBillNo","heatLotNo","moldNo","sourceScrapCompletionBillNo","CWT1",
                        "salesOrderBillNo","customerName","unitPrice","groupId")
                    .doesNotContainPattern("(?i)[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}");
                if (suffix.isEmpty()) {
                    mvc.perform(get(url).session(limited).header(HEADER,id).param("analysisMode","TASK").param("keyword","CWT1"))
                        .andExpect(status().isOk()).andExpect(jsonPath("$.total").value(0));
                    mvc.perform(get(url).session(limited).header(HEADER,UUID.randomUUID().toString()))
                        .andExpect(status().isConflict());
                }
            }
        }
        mvc.perform(get("/api/lists/kit-analysis-list").session(limited).header(HEADER,id).param("analysisMode","PLAN"))
            .andExpect(status().is(tasks?200:403));
        if (docs) {
            for (var req:List.of(post("/api/production/material-returns/draft"),
                post("/api/production/material-returns/NO/audit"),delete("/api/production/material-returns/NO")))
                mvc.perform(req.session(limited).header(HEADER,id).contentType("application/json").content("{}"))
                    .andExpect(status().isForbidden());
        }
    }

    @Test void weldHttp() throws Exception {
        var raw=fixture("MRWELD");
        raw.execute("""
            update prod_bom set enabled=true,is_current=true,audit_status='AUDITED' where code='MR-A';
            insert into production_plan(bill_no,bom_id,product_id,warehouse_id,planned_qty,status)
              select 'PL',b.id,b.product_id,w.id,30,'AUDITED' from prod_bom b,md_warehouse w where w.code='CK-001' and b.code='MR-A';
            insert into production_plan_line(plan_id,line_no,bom_id,product_id,warehouse_id,planned_qty,product_code_snapshot,product_name_snapshot,bom_code_snapshot,bom_version_no)
              select id,1,bom_id,product_id,warehouse_id,30,'MR-A','MR-A','MR-A',1 from production_plan where bill_no='PL';
            insert into production_task(bill_no,bom_id,product_id,warehouse_id,qty,status,product_code_snapshot,product_name_snapshot,plan_id,plan_line_id,source_kind,policy_version,bom_code_snapshot,bom_version_no,bom_revision,department_code)
              select 'WT'||n,b.id,b.product_id,l.warehouse_id,10,'AUDITED','MR-A','MR-A',l.plan_id,l.id,'PLAN_ROOT',2,'MR-A',1,%s,'HJ'
              from production_plan_line l join prod_bom b on b.id=l.bom_id cross join generate_series(1,3) n where b.code='MR-A';
            update production_task set root_task_id=id;
            insert into production_task_material_snapshot(task_id,line_no,product_id,unit_qty,required_qty,issued_qty,reconciled_qty,issue_warehouse_id)
              select t.id,1,p.id,1,10,10,2,t.warehouse_id from production_task t,md_product p where p.code='MR-B';
            insert into production_material_issue(bill_no,task_id,status) select 'I'||bill_no,id,'AUDITED' from production_task;
            insert into production_material_issue_line(issue_id,line_no,product_id,warehouse_id,qty)
              select i.id,1,m.product_id,t.warehouse_id,10 from production_material_issue i join production_task t on i.task_id=t.id join production_task_material_snapshot m on m.task_id=t.id;
            insert into production_material_scrap(bill_no,bill_date,source_issue_id,workshop_id,workshop_code_snapshot,workshop_name_snapshot,status)
              select 'S'||i.bill_no,current_date,i.id,d.id,d.code,d.name,'AUDITED' from production_material_issue i,md_production_department d where d.code='HJ';
            insert into production_material_scrap_line(scrap_id,line_no,source_issue_line_id,product_id,product_code_snapshot,product_name_snapshot,product_unit_snapshot,source_warehouse_id,source_warehouse_code_snapshot,issue_qty_snapshot,available_scrap_qty_snapshot,scrap_qty,scrap_reason)
              select h.id,1,l.id,l.product_id,'MR-B','MR-B','PCS',l.warehouse_id,'CK-001',10,10,1,'损失' from production_material_scrap h join production_material_issue_line l on l.issue_id=h.source_issue_id;
            insert into production_completion(bill_no,task_id,qty,status)
              select 'C'||bill_no,id,0,'AUDITED' from production_task;
            insert into production_completion_line(completion_id,line_no,product_id,warehouse_id,qty,scrap_qty,is_final_scrap_output,scrap_reason,product_code_snapshot,product_name_snapshot)
              select c.id,1,t.product_id,t.warehouse_id,0,2,true,'焊损','MR-A','MR-A' from production_completion c join production_task t on c.task_id=t.id;
            """.formatted(com.bld.erp.production.application.BomIntegrity.REVISION));
        raw.update("update production_task_material_snapshot set issue_strategy='COMMON' where task_id=(select id from production_task where bill_no='WT3')");
        for (String taskNo:List.of("WT1","WT3")) {
            var filters=json.createObjectNode();
            filters.putObject("taskBillNo").put("operator","等于").put("value",taskNo);
            var response=mvc.perform(get("/api/lists/kit-analysis-list").session(session).header(HEADER,id)
                .param("analysisMode","TASK").param("columnFilters",filters.toString()))
                .andExpect(status().is(taskNo.equals("WT1")?200:409)).andReturn().getResponse();
            var text=response.getContentAsString(java.nio.charset.StandardCharsets.UTF_8);
            assertThat(text).doesNotContain("WT3","WT2");
            if(taskNo.equals("WT3")) assertThat(text).contains("无主料");
            else assertThat(text).contains("WT1");
        }
        raw.update("update production_task_material_snapshot set issue_strategy='ISSUE' where task_id=(select id from production_task where bill_no='WT3')");
        var seen=new HashSet<String>();
        for(int page=1;page<=3;page++) {
            var response=mvc.perform(get("/api/lists/product-in-task-source-selector").session(session).header(HEADER,id)
                .param("pageSize","1").param("page",String.valueOf(page))).andExpect(status().isOk()).andReturn().getResponse();
            var result=json.readTree(response.getContentAsByteArray());
            assertThat(result.path("total").asInt()).isEqualTo(3);
            assertThat(result.path("rows").size()).isOne();
            var row=result.at("/rows/0");
            seen.add(row.path("billNo").asText());
            assertThat(new java.math.BigDecimal(row.path("completableQty").asText())).isEqualByComparingTo("7");
        }
        assertThat(seen).hasSize(3);
        raw.update("""
            update production_completion_line l set warehouse_code_snapshot='CK-001',
              consumption_detail=jsonb_build_object('schemaVersion',2,'materials',jsonb_build_array(
                jsonb_build_object('snapshotId',m.id,'consumedQty','2','goodConsumed','0','scrapConsumed','2')))
            from production_completion c join production_task_material_snapshot m on m.task_id=c.task_id
            where c.id=l.completion_id and c.bill_no='CWT2'
            """);
        call("/api/production/product-ins/CWT2/reverse",json.createObjectNode().put("expectedVersion",0).put("reason","复核"),200);
        var edit=json.createObjectNode().put("billNo","CWT2").put("sourceOrderNo","WT2").put("expectedVersion",1).put("remark","复核");
        var history=edit.putArray("lines").addObject().put("productCode","MR-A").put("warehouseCode","CK-001")
            .put("qty","0").put("scrapQty","2").put("scrapReason","改动");
        call("/api/production/product-ins/draft",edit,409);
        history.put("scrapReason","焊损");
        call("/api/production/product-ins/draft",edit,200);
        String path="/api/production/product-ins/CWT1/lines/"+raw.queryForObject(
            "select id::text from production_completion_line where completion_id=(select id from production_completion where bill_no='CWT1')",String.class)+"/replenish";
        var body=json.createObjectNode().put("expectedVersion",0).put("requestId",UUID.randomUUID().toString()).put("qty","1").put("reason","补产");
        for(var bad:List.of("\u2060","\u0007","焊损\u202e","字".repeat(1001))) call(path,body.deepCopy().put("reason",bad),400);
        for(var qty:List.of("0","1.00001","100000000000000","1e1")) call(path,body.deepCopy().put("qty",qty),400);
        call(path,body.deepCopy().put("sourceType","OTHER"),400);
        call(path,body.deepCopy().put("qty",1),400);
        raw.update("update production_completion set mold_no='MOLDONLY' where bill_no='CWT1'");
        raw.update("update production_material_issue_line set heat_lot_no='HEATONLY'");
        MockHttpSession dashboard=null;
        for(String perm:List.of("production.document.read","production.task.create","production.task.read")) {
            String name=perm.equals("production.task.read")?"welddash":perm.endsWith("read")?"weldread":"weldcreate";
            platform.update("insert into sys_role(code,name) values (?,?)",name,name);
            platform.update("insert into sys_user(username,display_name,password_hash) select ?,?,password_hash from sys_user where username=?",name,name,owner);
            platform.update("insert into sys_permission(role_id,permission_code) select id,? from sys_role where code=?",perm,name);
            platform.update("insert into sys_user_role select u.id,r.id from sys_user u,sys_role r where u.username=? and r.code=?",name,name);
            platform.update("insert into sys_user_account_set(user_id,account_set_id,role_id,is_default) select u.id,?::uuid,r.id,true from sys_user u,sys_role r where u.username=? and r.code=?",id,name,name);
            var reduced=((com.fasterxml.jackson.databind.node.ObjectNode)json.readTree(login)).put("username",name);
            var limited=(MockHttpSession)mvc.perform(post("/api/system/login").contentType("application/json").content(reduced.toString()))
                .andExpect(status().isOk()).andReturn().getRequest().getSession(false);
            mvc.perform(post(path).session(limited).header(HEADER,id).contentType("application/json").content(body.toString())).andExpect(status().isForbidden());
            verifyTrackingRights(limited,perm);
            if ("production.task.read".equals(perm)) dashboard=limited;
        }
        var success=call(path,body,201);
        var holder=platform.queryForMap("select id,session_generation from sys_user where username='weldread'");
        raw.update("""
            insert into doc_edit_lock(document_type,bill_no,holder_user_id,holder_generation,holder_username,holder_display_name,expires_at)
            values ('productIn','CWT1',?,?,'weldread','限权',now()+interval '1 hour'),
                   ('productIn','EXPIRED',gen_random_uuid(),0,'test','test',now()-interval '1 hour')
            """,holder.get("id"),holder.get("session_generation"));
        var replay=call(path,body,201);
        assertThat(replay.equals((a,b)->a.isNumber() && b.isNumber()
            ? a.decimalValue().compareTo(b.decimalValue()) : a.equals(b)?0:1,success)).isTrue();
        assertThat(raw.queryForObject("select count(*) from production_task where source_kind='SCRAP_REPLENISH'",Integer.class)).isOne();
        assertThat(raw.queryForObject("select count(*) from doc_edit_lock",Integer.class)).isEqualTo(2);
        call(path,body.deepCopy().put("requestId",UUID.randomUUID().toString()).put("expectedVersion",1),423);
        mvc.perform(post(path).session(session).header(HEADER,UUID.randomUUID().toString()).contentType("application/json")
            .content(body.toString())).andExpect(status().isConflict());
        verifyDashboard(raw, dashboard);
    }

    private void verifyDashboard(org.springframework.jdbc.core.JdbcTemplate raw, MockHttpSession dashboard) throws Exception {
        String track="/api/lists/task-track-report";
        String child=raw.queryForObject("select bill_no from production_task where source_kind='SCRAP_REPLENISH'",String.class);
        for (var actor:List.of(session,dashboard)) {
            boolean full=actor==session;
            var detail=mvc.perform(get("/api/production/tasks/"+child).session(actor).header(HEADER,id))
                .andExpect(status().isOk()).andReturn().getResponse();
            var head=json.readTree(detail.getContentAsByteArray()).path("document");
            assertThat(head.has("sourceScrapCompletionBillNo")).isEqualTo(full);
            if (full) assertThat(head.path("sourceScrapCompletionBillNo").asText()).isEqualTo("CWT1");
            var empty=mvc.perform(get(track+"/export.csv").session(actor).header(HEADER,id).param("keyword","NOT-PRESENT"))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString(java.nio.charset.StandardCharsets.UTF_8);
            assertThat(empty).contains("任务单号");
            assertThat(empty.contains("来源终废单号")).isEqualTo(full);
            var plan=mvc.perform(get("/api/lists/kit-analysis-list/export.csv").session(actor).header(HEADER,id).param("analysisMode","PLAN"))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString(java.nio.charset.StandardCharsets.UTF_8);
            assertThat(plan).doesNotContain("MR-S","客户","采购单价").doesNotContainPattern("(?i)[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}");
            for (String field:List.of("heatLotNo","moldNo","completionBillNo","sourceScrapCompletionBillNo")) {
                String value=field.equals("heatLotNo")?"HEATONLY":field.equals("moldNo")?"MOLDONLY":"CWT1";
                mvc.perform(get(track).session(actor).header(HEADER,id).param("keyword",value)).andExpect(status().isOk())
                    .andExpect(jsonPath("$.total").value(full?org.hamcrest.Matchers.greaterThan(0):org.hamcrest.Matchers.equalTo(0)));
                for (var request:List.of(get(track).param("sortField",field),get(track+"/export.csv").param("columnFilters",filter(field,value))))
                    mvc.perform(request.session(actor).header(HEADER,id)).andExpect(status().is(full?200:400));
            }
        }
        for (String bad:List.of("{","null","[]","{}{}","{\"id\":{\"value\":\"x\"}}"))
            mvc.perform(get(track).session(session).header(HEADER,id).param("columnFilters",bad)).andExpect(status().isBadRequest());
        raw.update("update production_task_material_snapshot set issued_qty=9 where line_no=1 and issued_qty=10");
        for (String state:List.of("status='VOID'","status='DRAFT'","close_status='CLOSED'","frozen_status='FROZEN'","status='AUDITED'")) {
            raw.update("update production_task set status='AUDITED',close_status='OPEN',frozen_status='NORMAL' where bill_no='WT1'");
            raw.update("update production_task set "+state+" where bill_no='WT1'");
            for (String field:List.of("awaitingIssue","lossMissing","awaitingReplenish"))
                mvc.perform(get(track).session(session).header(HEADER,id).param("keyword","WT1").param("columnFilters",filter(field,"是")))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.total").value(state.equals("status='AUDITED'")?1:0));
        }
        for (String state : List.of("line_close_status='CLOSED'", "line_frozen_status='FROZEN'")) {
            raw.update("update production_task_material_snapshot set "+state+" where task_id=(select id from production_task where bill_no='WT1')");
            for (String field : List.of("awaitingIssue","lossMissing"))
                mvc.perform(get(track).session(session).header(HEADER,id).param("keyword","WT1").param("columnFilters",filter(field,"是")))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.total").value(0));
            raw.update("update production_task_material_snapshot set line_close_status='OPEN',line_frozen_status='NORMAL' where task_id=(select id from production_task where bill_no='WT1')");
        }
        mvc.perform(get(track).session(session).header(HEADER,id).param("columnFilters",filter("sourceKind","SCRAP_REPLENISH")))
            .andExpect(status().isOk()).andExpect(jsonPath("$.total").value(1));
        raw.update("update production_task_material_snapshot set issued_qty=10 where issued_qty=9");
    }

    private String filter(String field,String value) throws Exception {
        return json.writeValueAsString(Map.of(field,Map.of("operator","等于","value",value)));
    }

    @Test void exactSingleTaskStock() throws Exception {
        var raw=fixture("MRSTOCK");
        raw.update("""
            insert into production_task(bill_no,bom_id,product_id,warehouse_id,qty,status)
              select 'EXACT',b.id,b.product_id,w.id,10.5,'AUDITED' from prod_bom b,md_warehouse w where b.code='MR-A' and w.code='CK-001';
            insert into production_task_material_snapshot(task_id,line_no,product_id,unit_qty,required_qty,issued_qty,issue_warehouse_id,product_unit_snapshot)
              select t.id,n,p.id,1,10.5,case when n=1 then 10.5 else 0 end,t.warehouse_id,p.unit
              from production_task t,md_product p,generate_series(1,2) n where p.code='MR-B' and t.bill_no='EXACT';
            """);
        for (String stock:List.of("0","0.5","1.2345","10.5","20")) {
            raw.update("update inv_stock_balance set qty_available=?::numeric,qty_on_hand=?::numeric,qty_reserved=0",stock,stock);
            String expected=stock.equals("20")?"10.5":stock;
            assertStock(expected);
        }
        raw.update("update production_task set qty=0.5 where bill_no='EXACT'");
        assertStock("0.5");
    }

    private void assertStock(String expected) throws Exception {
        mvc.perform(get("/api/lists/kit-analysis-list").session(session).header(HEADER,id).param("analysisMode","TASK")
            .param("columnFilters",filter("taskBillNo","EXACT")))
            .andExpect(status().isOk()).andExpect(jsonPath("$.total").value(1))
            .andExpect(jsonPath("$.rows[0].sourceCount").value(2))
            .andExpect(jsonPath("$.rows[0].supportedSets").value(expected))
            .andExpect(jsonPath("$.rows[0].materialSets").value(expected))
            .andExpect(jsonPath("$.rows[0].bottleneck").value("是"));
    }

    @Test void mixedRecipeReleasesAndConsumesOnlyMain() throws Exception {
        var raw=fixture("MRMIX");
        raw.update("""
            insert into prod_bom_line(bom_id,line_no,material_id,qty,material_qty,product_qty,unit_qty,issue_strategy,issue_method)
            select b.id,2,p.id,1,1,1,1,'COMMON','公用辅料' from prod_bom b,md_product p where b.code='MR-A' and p.code='MR-C'
            """);
        var bom=json.readTree(mvc.perform(get("/api/production/boms/current-lookup").param("productCode","MR-A")
            .session(session).header(HEADER,id)).andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray());
        var draft=json.createObjectNode().put("sourceType","SELF").put("planReason","日期验证").put("requestId",UUID.randomUUID().toString());
        var line=draft.putArray("lines").addObject().put("productId",raw.queryForObject("select id::text from md_product where code='MR-A'",String.class))
            .put("productCode","MR-A").put("qty",1).put("warehouseCode","CK-001").put("departmentCode","HJ")
            .put("bomCode","MR-A").put("expectedBomVersion",1).put("expectedBomId",bom.path("bomId").asText())
            .put("expectedBomRevision",bom.path("revision").asText()).put("dueDate",java.time.LocalDate.now().plusDays(1).toString());
        raw.update("update prod_bom_line set issue_strategy='COMMON',issue_method='公用辅料' where bom_id=(select id from prod_bom where code='MR-B')");
        assertThat(call(PLANS,draft,409).path("message").asText()).contains("无主料");
        raw.update("update prod_bom_line set issue_strategy='ISSUE',issue_method='按单领料' where bom_id=(select id from prod_bom where code='MR-B')");
        var saved=call(PLANS,draft,201);
        String plan=PLANS+"/"+saved.path("billNo").asText();
        var audited=call(plan+"/audit",json.createObjectNode().put("expectedVersion",saved.path("version").asLong()),200);
        var input=json.createObjectNode().put("targetPlanId",saved.path("id").asText());
        var preview=call(PREVIEW,input,200);
        assertThat(preview.path("rows").toString()).contains("MR-B").doesNotContain("MR-C");
        var cmd=json.createObjectNode().put("expectedVersion",audited.path("version").asLong())
            .put("requestId",UUID.randomUUID().toString()).put("previewToken",preview.path("previewToken").asText());
        cmd.set("preview",input);
        var route=plan+"/generate-tasks";
        var kit=mvc.perform(get("/api/lists/kit-analysis-list").session(session).header(HEADER,id))
            .andExpect(status().isOk()).andReturn().getResponse();
        assertThat(json.readTree(kit.getContentAsByteArray()).path("rows").toString()).contains("MR-B").doesNotContain("MR-C");
        var upgrade=json.createObjectNode().put("productCode","MR-A").put("qty",1);
        var replacement=upgrade.putArray("lines").addObject().put("materialCode","MR-B").put("qty",2);
        for (String strategy:List.of("BACKFLUSH","不领料","倒冲领料","OTHER")) {
            replacement.put("issueStrategy",strategy);
            call("/api/production/boms",upgrade,400);
        }
        replacement.put("issueStrategy","ISSUE").put("issueMethod","公用辅料");
        call("/api/production/boms",upgrade,400);
        replacement.put("issueMethod","按单领料");
        raw.update("update prod_bom_line set issue_method='不领料' where bom_id=(select id from prod_bom where code='MR-B')");
        assertThat(call(route,cmd,409).path("message").asText()).contains("升版确认");
        raw.update("update prod_bom_line set issue_method='按单领料' where bom_id=(select id from prod_bom where code='MR-B')");
        raw.execute("""
            create function deny_snapshot() returns trigger language plpgsql as $$
              begin raise exception 'snapshot test'; end $$;
            create trigger deny_snapshot before insert on production_task_material_snapshot
              for each row execute function deny_snapshot()
            """);
        try {
            var before=facts(raw);
            try {
                var failed=mvc.perform(post(route).session(session).header(HEADER,id).contentType("application/json")
                    .content(cmd.toString())).andReturn().getResponse();
                assertThat(failed.getStatus()).isGreaterThanOrEqualTo(400);
            } catch (jakarta.servlet.ServletException ex) {
                assertThat(ex).hasStackTraceContaining("snapshot test");
            }
            assertThat(facts(raw)).isEqualTo(before);
        } finally {
            raw.execute("drop trigger deny_snapshot on production_task_material_snapshot; drop function deny_snapshot()");
        }
        var result=serializeWriters(raw,()->call(route,cmd,200),()->call("/api/production/boms",upgrade,201));
        assertThat(call(route,cmd,200)).isEqualTo(result);
        String task="/api/production/tasks/"+raw.queryForObject("select bill_no from production_task",String.class);
        var action=json.createObjectNode();
        call(task+"/audit",action.put("expectedVersion",raw.queryForObject("select version from production_task",Long.class)),200);
        var info=mvc.perform(get(task).session(session).header(HEADER,id)).andExpect(status().isOk()).andReturn().getResponse();
        var commonLine=json.readTree(info.getContentAsByteArray()).at("/lines/1");
        assertThat(commonLine.path("netUnissued").isNull() && commonLine.path("lossShortage").isNull()).isTrue();
        for (String inactive:List.of("line_close_status='CLOSED'","line_frozen_status='FROZEN'")) {
            raw.update("update production_task_material_snapshot set "+inactive+" where issue_strategy='ISSUE'");
            assertThat(call(PREVIEW,input,200).path("anomalies").toString()).contains("任务全部主料行已关闭或冻结");
            raw.update("update production_task_material_snapshot set line_close_status='OPEN',line_frozen_status='NORMAL'");
        }
        var forged=json.createObjectNode().put("requestId",UUID.randomUUID().toString()).put("materialWarehouseCode","CK-001")
            .put("expectedVersion",raw.queryForObject("select version from production_task",Long.class));
        forged.putArray("lines").addObject().put("sourceLineNo",2).put("qty",1).put("productCode","MR-C");
        call(task+"/issue",forged,400);
        var surplus=json.createObjectNode();
        for (String op:List.of("issue","complete")) {
            var body=json.createObjectNode().put("expectedVersion",raw.queryForObject("select version from production_task",Long.class))
                .put("requestId",UUID.randomUUID().toString());
            if (op.equals("issue")) {
                body.put("materialWarehouseCode","CK-001").put("issueType","SUPPLEMENT")
                    .put("supplementReason","整包称重").put("approvedSupplementLimit","1");
                body.putArray("lines").addObject().put("sourceLineNo",1).put("productCode","MR-B").put("qty",2);
            }
            else body.put("qty","1");
            var child=call(task+"/"+op,body,201);
            String path=op.equals("issue")?"material-issues":"product-ins";
            var auditPath="/api/production/"+path+"/"+child.path("billNo").asText()+"/audit";
            action.put("expectedVersion",child.path("version").asLong());
            if (op.equals("issue")) {
                call(auditPath,action,200);
                checkSupplementAvailability(raw);
            }
            else {
                var back=json.createObjectNode().put("requestId",UUID.randomUUID().toString())
                    .put("sourceOrderNo",raw.queryForObject("select bill_no from production_material_issue",String.class));
                back.putArray("lines").addObject().put("sourceIssueLineId",raw.queryForObject(
                    "select id::text from production_material_issue_line",String.class))
                    .put("productCode","MR-B").put("warehouseCode","CK-001").put("qty",2);
                serializeWriters(raw,()->call(auditPath,action,200),()->call("/api/production/material-returns/draft",back,409));
                ((com.fasterxml.jackson.databind.node.ObjectNode)back.at("/lines/0")).put("qty",1);
                surplus.setAll(back.put("requestId",UUID.randomUUID().toString()));
            }
        }
        assertThat(raw.queryForObject("select count(*) from production_task_material_snapshot where issue_strategy='COMMON' and issued_qty=0 and reconciled_qty=0",Integer.class)).isOne();
        assertThat(raw.queryForObject("select count(*) from production_task_material_snapshot where issue_strategy='ISSUE' and issued_qty=2 and reconciled_qty=1",Integer.class)).isOne();
        assertThat(raw.queryForObject("select count(*) from inv_stock_txn",Integer.class)).isEqualTo(2);
        var returned=call("/api/production/material-returns/draft",surplus,201);
        call("/api/production/material-returns/"+returned.path("billNo").asText()+"/audit",
            action.put("expectedVersion",returned.path("version").asLong()),200);
        assertThat(raw.queryForObject("select count(*) from production_task_material_snapshot where issue_strategy='ISSUE' and issued_qty=1 and reconciled_qty=1",Integer.class)).isOne();
    }

    private void checkSupplementAvailability(org.springframework.jdbc.core.JdbcTemplate raw) throws Exception {
        // One more open main line is missing 1. The approved excess on line 1 may not cancel it.
        raw.update("""
            insert into production_task_material_snapshot(task_id,line_no,product_id,required_qty,unit_qty,
                    product_unit_snapshot,issue_warehouse_id,product_code_snapshot)
            select task_id,3,product_id,1,1,product_unit_snapshot,issue_warehouse_id,product_code_snapshot
            from production_task_material_snapshot where line_no=1
            """);
        var selector=mvc.perform(get("/api/lists/production-task-source-selector").session(session).header(HEADER,id))
            .andExpect(status().isOk()).andReturn().getResponse();
        var source=json.readTree(selector.getContentAsByteArray()).at("/rows/0");
        assertThat(source.path("remainingQty").asText()).isNotEmpty();
        assertThat(new java.math.BigDecimal(source.path("remainingQty").asText())).isEqualByComparingTo("1");
        assertThat(new java.math.BigDecimal(source.path("requiredQty").asText())).isEqualByComparingTo("2");
        var taskKit=mvc.perform(get("/api/lists/kit-analysis-list").param("analysisMode","TASK").session(session).header(HEADER,id))
            .andExpect(status().isOk()).andReturn().getResponse();
        assertThat(json.readTree(taskKit.getContentAsByteArray()).path("rows").toString()).contains("MR-B").doesNotContain("MR-C");
        assertThat(json.readTree(taskKit.getContentAsByteArray()).at("/rows/0/unissuedQty").asText()).isEqualTo("1");
        var row=json.readTree(taskKit.getContentAsByteArray()).at("/rows/0");
        String key=row.path("groupKey").asText(),task=row.path("taskNo").asText();
        assertThat(key).matches("[a-f0-9]{64}");
        assertThat(row.path("sourceCount").asInt()).isEqualTo(2);
        var filters=json.createObjectNode();
        filters.putObject("taskBillNo").put("operator","等于").put("value",task);
        String url="/api/lists/kit-analysis-list";
        for (String suffix:List.of("","/export.csv")) {
            var result=mvc.perform(get(url+suffix).session(session).header(HEADER,id).param("analysisMode","TASK")
                .param("columnFilters",filters.toString()).param("pageSize","1"))
                .andExpect(status().isOk()).andReturn().getResponse();
            if (suffix.isEmpty()) {
                var data=json.readTree(result.getContentAsByteArray());
                assertThat(data.path("total").asInt()).isOne();
                assertThat(data.at("/rows/0/bottleneck").asText()).isEqualTo("是");
                assertThat(data.at("/rows/0/groupKey").asText()).isEqualTo(key);
                assertThat(data.at("/rows/0/unissuedQty").asText()).isEqualTo("1");
            } else assertThat(result.getContentAsString(java.nio.charset.StandardCharsets.UTF_8)).contains("现货可支撑套数","是","MR-B");
        }
        filters.putObject("groupKey").put("operator","等于").put("value",key);
        mvc.perform(get(url).session(session).header(HEADER,id).param("analysisMode","TASK").param("view","detail")
            .param("columnFilters",filters.toString()).param("pageSize","1"))
            .andExpect(status().isOk()).andExpect(jsonPath("$.total").value(2)).andExpect(jsonPath("$.rows[0].taskNo").value(task));
        raw.update("delete from production_task_material_snapshot where line_no=3");
    }

    private JsonNode serializeWriters(org.springframework.jdbc.core.JdbcTemplate raw,
                                      Callable<JsonNode> first,Callable<JsonNode> second) throws Exception {
        String stats="select deadlocks from pg_stat_database where datname=current_database()";
        long before=raw.queryForObject(stats,Long.class);
        var pool=Executors.newFixedThreadPool(2);
        try (var gate=Objects.requireNonNull(raw.getDataSource()).getConnection(); var lock=gate.createStatement()) {
            gate.setAutoCommit(false);
            int holder;
            try (var rs=lock.executeQuery("select pg_backend_pid(),pg_advisory_xact_lock(71010,1)")) {
                rs.next();
                holder=rs.getInt(1);
            }
            var calls=new java.util.ArrayList<Future<JsonNode>>();
            try {
                for (var work:List.of(first,second)) {
                    calls.add(pool.submit(work));
                    for (int i=0;i<100;i++) {
                        var waiting=raw.queryForList("""
                            with recursive blocked(pid) as (
                                select ?::int union select a.pid from pg_stat_activity a join blocked b
                                  on b.pid=any(pg_blocking_pids(a.pid)) where a.datname=current_database()
                            ) select pid from blocked where pid<>?
                            """,Integer.class,holder,holder);
                        if (waiting.size()==calls.size()) {
                            assertThat(waiting).doesNotHaveDuplicates();
                            break;
                        }
                        if (i==99) throw new AssertionError("未观察到写锁等待");
                        Thread.sleep(15);
                    }
                }
            } finally { gate.rollback(); }
            var result=calls.getFirst().get(15,TimeUnit.SECONDS);
            calls.getLast().get(15,TimeUnit.SECONDS);
            assertThat(raw.queryForObject(stats,Long.class)).isEqualTo(before);
            return result;
        } finally { pool.shutdownNow(); }
    }

    @Test void onlyStandardPlansAndValidDatesAreAccepted() throws Exception {
        var raw=fixture("MRDATES");
        var bom=json.readTree(mvc.perform(get("/api/production/boms/current-lookup").param("productCode","MR-A")
            .session(session).header(HEADER,id)).andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray());
        var draft=json.createObjectNode().put("sourceType","SELF").put("planReason","日期验证").put("requestId",UUID.randomUUID().toString());
        var line=draft.putArray("lines").addObject().put("productId",raw.queryForObject("select id::text from md_product where code='MR-A'",String.class))
            .put("productCode","MR-A").put("qty",2000).put("warehouseCode","CK-001").put("departmentCode","HJ")
            .put("bomCode","MR-A").put("expectedBomVersion",1).put("expectedBomId",bom.path("bomId").asText())
            .put("expectedBomRevision",bom.path("revision").asText()).put("dueDate",java.time.LocalDate.now().plusDays(1).toString());
        for (String mode:List.of("URGENT","TRIAL","unknown","")) call(PLANS,draft.put("planMode",mode),400);
        call(PLANS,draft.putNull("planMode"),400);
        draft.put("planMode","STANDARD");
        line.put("dueDate","2026-02-30");
        call(PLANS,draft,400);
        assertThat(raw.queryForObject("select count(*) from production_plan",Integer.class)).isZero();
        line.put("dueDate",java.time.LocalDate.now().toString());
        raw.update("""
            INSERT INTO md_production_department(code,name,enabled,audit_status) VALUES
              ('ALT','HJ',true,'AUDITED'),('UNAPPROVED','未审',true,'DRAFT'),('ALT2','UNAPPROVED',true,'AUDITED')
            """);
        raw.update("UPDATE md_production_department SET enabled=false WHERE code='HJ'");
        assertThat(call(PLANS,draft,400).path("message").asText()).contains("未审核或已禁用");
        line.remove("departmentCode");
        assertThat(call(PLANS,draft.put("departmentCode","UNAPPROVED"),400).path("message").asText()).contains("未审核或已禁用");
        raw.update("UPDATE md_production_department SET enabled=true WHERE code='HJ'");
        call(PLANS,draft.put("departmentCode","HJ"),201);
        assertThat(raw.queryForObject("select department_code from production_plan_line",String.class)).isEqualTo("HJ");
        assertThat(raw.queryForObject("select plan_mode from production_plan",String.class)).isEqualTo("STANDARD");
    }

    @Test void salesQueueAndConfirmation() throws Exception {
        var raw=fixture("MRTEST");
        var sources=json.readTree(mvc.perform(get(PLANS+"/sales-sources").session(session).header(HEADER,id))
            .andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray()).get("rows");
        assertThat(sources.size()).isEqualTo(2);
        assertThat(sources.get(0).get("allocatableQty").asText()).isEqualTo("2000.0000");
        var bom=json.readTree(mvc.perform(get("/api/production/boms/current-lookup").param("productCode","MR-A")
            .session(session).header(HEADER,id)).andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray());
        var first=json.createObjectNode().put("sourceType","SALES").put("requestId",UUID.randomUUID().toString());
        var line=first.putArray("lines").addObject().put("productId",sources.get(0).get("productId").asText())
            .put("productCode","MR-A").put("qty",2000).put("warehouseCode","CK-001").put("departmentCode","HJ")
            .put("bomCode","MR-A").put("expectedBomVersion",1).put("expectedBomId",bom.path("bomId").asText())
            .put("expectedBomRevision",bom.path("revision").asText()).put("needDate",java.time.LocalDate.now().plusDays(3).toString());
        for (var key:List.of("sourceSalesOrderId","sourceSalesOrderNo","sourceSalesOrderLineId")) line.set(key,sources.get(0).get(key));
        var second=first.deepCopy().put("requestId",UUID.randomUUID().toString());
        var duplicate=first.deepCopy();
        duplicate.withArray("lines").add(line.deepCopy());
        call(PLANS,duplicate,409);
        for (String query:List.of("?page=0","?size=101"))
            mvc.perform(get(PLANS+"/sales-sources"+query).session(session).header(HEADER,id)).andExpect(status().isBadRequest());
        race(raw,first,second);
        var plan=raw.queryForMap("select id::text,bill_no,version from production_plan");
        var no=plan.get("bill_no").toString();
        var moved=first.deepCopy().put("billNo",no).put("expectedVersion",((Number)plan.get("version")).longValue());
        moved.remove("requestId");
        var rival=second.deepCopy().put("requestId",UUID.randomUUID().toString());
        for (var body:List.of(moved,rival)) ((com.fasterxml.jackson.databind.node.ObjectNode)body.get("lines").get(0))
            .set("sourceSalesOrderLineId",sources.get(1).get("sourceSalesOrderLineId"));
        race(raw,moved,rival);
        assertThat(raw.queryForObject("""
            select count(*) from (select s.id from sales_order_line s join production_plan_line l
            on s.id=l.source_sales_order_line_id join production_plan h on h.id=l.plan_id
            where h.status<>'VOID' group by s.id having sum(l.planned_qty)>s.qty) bad
            """,Integer.class)).isZero();
        assertThat(raw.queryForObject("select sum(planned_qty) from production_plan_line where source_sales_order_line_id=?::uuid",
            Integer.class,sources.get(1).get("sourceSalesOrderLineId").asText())).isEqualTo(2000);
        raw.update("update production_plan set status='AUDITED' where bill_no=?",no);
        plan=raw.queryForMap("select id::text,bill_no,version from production_plan where bill_no=?",no);
        var push=json.createObjectNode().put("expectedVersion",((Number)plan.get("version")).longValue()).put("requestId",UUID.randomUUID().toString());
        call(PLANS+"/"+no+"/push-down",push,409);
        call(PLANS+"/"+no+"/tasks",line.deepCopy().setAll(push),409);
        platform.update("insert into sys_role(code,name) values ('MRVIEW','生产只读和反审')");
        platform.update("""
            insert into sys_user(username,display_name,password_hash)
            select 'mrviewer','限权',password_hash from sys_user where username=?
            """,owner);
        platform.update("""
            insert into sys_permission(role_id,permission_code)
            select id,unnest(array['sales.order.read']) from sys_role where code='MRVIEW'
            """);
        platform.update("""
            insert into sys_user_role select u.id,r.id from sys_user u,sys_role r where u.username='mrviewer' and r.code='MRVIEW'
            """);
        platform.update("""
            insert into sys_user_account_set(user_id,account_set_id,role_id,is_default)
            select u.id,?::uuid,r.id,true from sys_user u,sys_role r where u.username='mrviewer' and r.code='MRVIEW'
            """,id);
        var reduced=((com.fasterxml.jackson.databind.node.ObjectNode)json.readTree(login)).put("username","mrviewer");
        var limited=(MockHttpSession)mvc.perform(post("/api/system/login").contentType("application/json").content(reduced.toString()))
            .andExpect(status().isOk()).andReturn().getRequest().getSession(false);
        raw.update("""
            insert into doc_edit_lock(document_type,bill_no,holder_user_id,holder_username,holder_display_name,expires_at)
            values ('productionPlan','TEST-EXPIRED',gen_random_uuid(),'fixture','fixture',now()-interval '1 hour')
            """);
        var request=json.createObjectNode().put("targetPlanId",plan.get("id").toString());
        var viewer=platform.queryForMap("""
            select u.id,u.session_generation from sys_user u join sys_session_account_scope s on s.user_id=u.id
            where u.username='mrviewer' and s.account_set_id=?::uuid
            """,id);
        raw.update("""
            insert into doc_edit_lock(document_type,bill_no,holder_user_id,holder_generation,holder_username,holder_display_name,expires_at)
            values ('productionPlan','netting-preview',?,?,'mrviewer','限权',now()+interval '1 hour')
            """,viewer.get("id"),viewer.get("session_generation"));
        var trailing=mvc.perform(post(PREVIEW+"/").session(session).header(HEADER,id).contentType("application/json")
            .content(request.toString())).andReturn().getResponse();
        assertThat(trailing.getStatus()).isIn(404,405);
        assertThat(raw.queryForObject("select count(*) from doc_edit_lock",Integer.class)).isEqualTo(2);
        for (String header:List.of("",UUID.randomUUID().toString())) {
            var attempt=post(PREVIEW).session(session).contentType("application/json").content(request.toString());
            if (!header.isEmpty()) attempt.header(HEADER,header);
            mvc.perform(attempt).andExpect(status().isConflict()).andExpect(header().string("X-Account-Conflict","true"));
        }
        String before=facts(raw);
        var initial=call(PREVIEW,request,200);
        call(PREVIEW,request.deepCopy().putNull("previewToken"),200);
        for (JsonNode invalid:List.of(json.getNodeFactory().numberNode(1),json.getNodeFactory().booleanNode(false),
                json.createObjectNode(),json.createArrayNode()))
            call(PREVIEW,request.deepCopy().set("previewToken",invalid),400);
        var rows=initial.path("rows");
        assertThat(rows.size()).isEqualTo(2);
        assertThat(rows.get(0).path("netGap").asText()).isEqualTo("800.0000");
        assertThat(rows.get(1).path("late").asText()).isEqualTo("10.0000");
        String token=initial.path("previewToken").asText();
        call(PREVIEW,request.deepCopy().put("previewToken",token),200);
        call(PREVIEW,request.deepCopy().put("previewToken",token.substring(0,11)+(token.charAt(11)=='0'?"1":"0")+token.substring(12)),409);
        call(PREVIEW,request.deepCopy().put("previewToken","1000000000"+token.substring(10)),409);
        call(PREVIEW,json.createObjectNode(),400);
        assertThat(facts(raw)).isEqualTo(before);
        assertThat(raw.queryForObject("select count(*) from doc_edit_lock",Integer.class)).isEqualTo(2);
        mvc.perform(post(PREVIEW).session(session).header(HEADER,UUID.randomUUID().toString())
            .contentType("application/json").content(request.toString())).andExpect(status().isConflict());
        request.putObject("releaseOverrides").put(rows.get(0).get("path").asText(),"2000");
        var changed=call(PREVIEW,request,200).get("rows");
        assertThat(changed.get(0).get("projectedSurplus").asText()).isEqualTo("1200.0000");
        assertThat(changed.get(1).get("requiredQty").asText()).isEqualTo("751.0000");
        // Same approved workshop identity with an arbitrary account-specific code.
        raw.update("UPDATE md_production_department SET code='STMP-01' WHERE code='CY'");
        assertThat(call(PREVIEW,request,200).get("rows")).isEqualTo(changed);
        raw.update("UPDATE md_production_department SET code='CY' WHERE code='STMP-01'");
        request.remove("releaseOverrides");
        raw.update("update inv_stock_balance set qty_available=1199");
        call(PREVIEW,request.deepCopy().put("previewToken",token),409);
        raw.execute("""
            update inv_stock_balance set qty_available=1200;
            insert into outsourcing_vendor_pool_balance(supplier_id,material_id,qty_balance,total_opening_qty)
              select s.id,p.id,900,900 from md_supplier s,md_product p where p.code='MR-B' limit 1;
            insert into production_plan(bill_no,bom_id,product_id,warehouse_id,planned_qty,status,source_type)
              select 'PRIVATE-LATER',bom_id,product_id,warehouse_id,2000,'AUDITED','SALES' from production_plan where status='AUDITED';
            insert into production_plan_line(plan_id,line_no,bom_id,product_id,warehouse_id,planned_qty,
              product_code_snapshot,product_name_snapshot,product_unit_snapshot,bom_code_snapshot,bom_version_no,plan_delivery_date)
              select id,1,bom_id,product_id,warehouse_id,planned_qty,'MR-A','MR-A','PCS','MR-A',1,current_date+12
              from production_plan where bill_no='PRIVATE-LATER';
            """);
        var later=json.createObjectNode().put("targetPlanId",raw.queryForObject(
            "select id::text from production_plan where bill_no='PRIVATE-LATER'",String.class));
        mvc.perform(get(PLANS+"/PRIVATE-LATER").session(session).header(HEADER,id))
            .andExpect(status().isOk()).andExpect(jsonPath("$.legacySales").value(true));
        var laterResult=call(PREVIEW,later,200);
        assertThat(laterResult.path("rows").get(0).get("netGap").asText()).isEqualTo("2000.0000");
        assertThat(laterResult.path("rows").get(1).get("purchase").asText()).isEqualTo("10.0000");
        assertThat(laterResult.path("affectedCount").asInt()).isPositive();
        assertThat(call(PREVIEW,request,200).toString()).doesNotContain("PRIVATE-LATER");
        raw.execute("""
            insert into outsourcing_work_order(bill_no,supplier_id) select 'MR-W',id from md_supplier limit 1;
            insert into outsourcing_material_issue(bill_no,source_work_order_id,supplier_id)
              select 'MR-I',id,supplier_id from outsourcing_work_order;
            insert into outsourcing_material_issue_line(issue_id,line_no,product_id,warehouse_id,qty)
              select i.id,1,p.id,p.default_warehouse_id,20 from outsourcing_material_issue i,md_product p where p.code='MR-B';
            insert into outsourcing_receipt(bill_no,source_work_order_id,supplier_id,supply_mode)
              select 'MR-R',id,supplier_id,'BACKFLUSH_WAREHOUSE' from outsourcing_work_order;
            insert into outsourcing_receipt_consumption(receipt_id,line_no,material_id,warehouse_id,theoretical_qty,actual_qty)
              select r.id,1,p.id,p.default_warehouse_id,10,15 from outsourcing_receipt r,md_product p where p.code='MR-B';
            """);
        assertThat(call(PREVIEW,request,200).get("rows").get(0).get("netGap").asText()).isEqualTo("835.0000");
        raw.update("update outsourcing_receipt set supply_mode='VENDOR_POOL'");
        raw.update("update outsourcing_material_issue set status='VOID'");
        raw.update("update purchase_order_line set plan_delivery_date=current_date-1");
        assertThat(call(PREVIEW,later,200).get("anomalies").toString()).contains("逾期");
        raw.update("update purchase_order_line set warehouse_id=null");
        assertThat(call(PREVIEW,later,200).get("anomalies").toString()).contains("仓库");
        raw.update("update purchase_order_line set base_amount=null");
        assertThat(call(PREVIEW,later,200).get("anomalies").toString()).contains("预警");
        raw.update("update purchase_order set status='DRAFT'");
        raw.update("update md_warehouse set warehouse_type='待判仓' where code='CK-001'");
        assertThat(call(PREVIEW,request,200).get("anomalies").toString()).contains("完工仓");
        raw.execute("""
            update md_warehouse set warehouse_type='原料仓' where code='CK-001';
            insert into production_task(bill_no,bom_id,product_id,warehouse_id,qty,status,product_unit_snapshot,
              due_date,department_code,completed_qty)
              select 'PRIVATE-WIP',b.id,p.id,p.default_warehouse_id,10,'AUDITED',p.unit,current_date+1,'CY',1
              from prod_bom b join md_product p on p.id=b.product_id where b.code='MR-B';
            """);
        raw.update("update production_task set department_code=null where bill_no='PRIVATE-WIP'");
        assertThat(call(PREVIEW,request,200).get("anomalies").toString()).contains("车间");
        raw.update("update production_task set department_code='CY' where bill_no='PRIVATE-WIP'");
        assertThat(call(PREVIEW,request,200).get("anomalies").toString()).contains("主料");
        raw.execute("""
            insert into production_task_material_snapshot(task_id,line_no,product_id,unit_qty,required_qty,issued_qty,
              issue_warehouse_id,product_unit_snapshot)
              select t.id,1,p.id,1,3,2,p.default_warehouse_id,p.unit from production_task t,md_product p where p.code='MR-C';
            """);
        assertThat(call(PREVIEW,request,200).get("rows").get(0).path("wip").asInt()).isZero();
        raw.update("UPDATE production_task SET due_date=current_date-1 WHERE bill_no='PRIVATE-WIP'");
        assertThat(call(PREVIEW,request,200).path("blockers").toString()).doesNotContain("PRIVATE-WIP");
        raw.update("UPDATE production_task SET due_date=current_date+1 WHERE bill_no='PRIVATE-WIP'");
        raw.update("update production_task_material_snapshot set product_id=(select id from md_product where code='MR-B')");
        assertThat(call(PREVIEW,request,200).get("anomalies").toString()).contains("循环");
        raw.update("update production_task_material_snapshot set product_id=(select id from md_product where code='MR-C')");
        raw.update("update production_task_material_snapshot set issued_qty=required_qty");
        raw.update("update production_task set department_code='HJ',completed_qty=qty where bill_no='PRIVATE-WIP'");
        assertThat(call(PREVIEW,request,200).path("anomalies").size()).isZero();
        raw.update("update production_task set status='VOID' where bill_no='PRIVATE-WIP'");
        raw.execute("""
            insert into production_task(bill_no,bom_id,product_id,warehouse_id,qty,status,product_unit_snapshot,due_date,department_code)
              select 'PRIVATE-DRAFT',b.id,p.id,p.default_warehouse_id,1,'DRAFT',p.unit,current_date+1,'HJ'
              from prod_bom b join md_product p on p.id=b.product_id where b.code='MR-A';
            insert into production_task_material_snapshot(task_id,line_no,product_id,unit_qty,required_qty,issued_qty,
              issue_warehouse_id,product_unit_snapshot)
              select t.id,1,p.id,1,1,0,p.default_warehouse_id,p.unit from production_task t,md_product p
              where p.code='MR-B' and t.bill_no='PRIVATE-DRAFT';
            """);
        assertThat(call(PREVIEW,request,200).get("rows").get(0).get("netGap").asText()).isEqualTo("801.0000");
        raw.update("""
            insert into purchase_requisition(bill_no,source_type,source_plan_id,source_plan_no,status,currency_code,fx_status,exchange_rate)
            select 'SOFT','PRODUCTION_PLAN',id,bill_no,'AUDITED','CNY','KNOWN',1 from production_plan where bill_no=?
            """,no);
        raw.update("""
            insert into purchase_requisition_line(requisition_id,line_no,product_id,product_unit_snapshot,warehouse_id,
              supplier_id,qty,ordered_qty,planned_qty,unit_price,fx_status,currency_code,exchange_rate,need_date)
            select r.id,1,p.id,p.unit,p.default_warehouse_id,s.id,500,30,40,1,'KNOWN','CNY',1,current_date+2
              from purchase_requisition r,md_product p,md_supplier s where r.bill_no='SOFT' and p.code='MR-B' and s.enabled
              and s.audit_status='AUDITED' limit 1
            """);
        var soft=call(PREVIEW,request,200);
        assertThat(soft.path("requisitionStatus").asText()).isEqualTo("AUDITED");
        assertThat(soft.get("rows").get(0).get("soft").asText()).isEqualTo("430.0000");
        assertThat(soft.get("rows").get(0).get("netGap").asText()).isEqualTo("801.0000");
        assertThat(soft.path("anomalies").toString()).contains("修订号");
        assertThat(call(PREVIEW,request,200).path("rows").get(0).path("pendingDraftOccupation").asText()).isEqualTo("1.0000");
        raw.update("""
            insert into production_task(bill_no,bom_id,product_id,warehouse_id,qty,status,product_unit_snapshot,due_date,department_code,plan_id)
            select 'SELECTED-DRAFT',bom_id,product_id,warehouse_id,2,'DRAFT',product_unit_snapshot,current_date+2,'HJ',?::uuid
            from production_task where bill_no='PRIVATE-DRAFT'
            """,plan.get("id"));
        raw.update("""
            insert into production_task_material_snapshot(task_id,line_no,product_id,unit_qty,required_qty,issue_warehouse_id,product_unit_snapshot)
            select t.id,n,p.id,1,1,p.default_warehouse_id,p.unit from production_task t,md_product p,generate_series(1,2) n
            where p.code='MR-B' and t.bill_no='SELECTED-DRAFT'
            """);
        var same=call(PREVIEW,request,200).path("rows");
        for (int i=0;i<3;i++) assertThat(same.get(i).path("pendingDraftOccupation").asText()).isEqualTo("1.0000");
        raw.update("update production_task_material_snapshot set issue_strategy='COMMON'");
        assertThat(call(PREVIEW,request,200).path("rows").get(0).path("netGap").asText()).isEqualTo("800.0000");
        mvc.perform(post(PREVIEW).session(limited).header(HEADER,id).contentType("application/json")
            .content(request.toString())).andExpect(status().isForbidden());
        assertThat(raw.queryForObject("select count(*) from sys_operation_log where action_code='WRITE_DENIED'",Integer.class)).isPositive();
        mvc.perform(get(PLANS+"/sales-sources").session(limited).header(HEADER,id)).andExpect(status().isForbidden());
        platform.update("delete from sys_permission where role_id=(select id from sys_role where code='MRVIEW')");
        platform.update("""
            insert into sys_permission(role_id,permission_code)
            select id,'production.task.read' from sys_role where code='MRVIEW'
            """);
        var reader=(MockHttpSession)mvc.perform(post("/api/system/login").contentType("application/json").content(reduced.toString()))
            .andExpect(status().isOk()).andReturn().getRequest().getSession(false);
        mvc.perform(get(PLANS+"/sales-sources").session(reader).header(HEADER,id)).andExpect(status().isForbidden());
        mvc.perform(get(PLANS+"/"+no).session(reader).header(HEADER,id)).andExpect(status().isOk())
            .andExpect(jsonPath("$.lines[0].sourceSalesOrderNo").doesNotExist())
            .andExpect(jsonPath("$.lines[0].sourceSalesOrderLineId").doesNotExist())
            .andExpect(jsonPath("$.lines[0].sourceSalesOrderId").doesNotExist());
        var current=call(PREVIEW,request,200);
        var other=NativeFixture.create(lifecycle,platform,owner,"MROTHER");
        platform.update("update sys_account_set set initialized=true where id=?::uuid",other.get("id"));
        var otherRaw=new org.springframework.jdbc.core.JdbcTemplate(new org.springframework.jdbc.datasource.DriverManagerDataSource(
            NativeFixture.tenantUrl(other.get("databaseName").toString()),
            System.getenv("BLD_MAINTENANCE_DB_USERNAME"),System.getenv("BLD_MAINTENANCE_DB_PASSWORD")));
        otherRaw.update("update tenant_runtime_state set initialized=true");
        var otherSession=(MockHttpSession)mvc.perform(post("/api/system/login").contentType("application/json")
            .content(login.replace("MRTEST","MROTHER"))).andExpect(status().isOk()).andReturn().getRequest().getSession(false);
        mvc.perform(post(PREVIEW).session(otherSession).header(HEADER,other.get("id")).contentType("application/json")
            .content(request.deepCopy().put("previewToken",current.path("previewToken").asText()).toString())).andExpect(status().isConflict());
        var restricted=mvc.perform(post(PREVIEW).session(reader).header(HEADER,id).contentType("application/json").content(request.toString()))
            .andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray();
        assertThat(json.readTree(restricted).toString()).doesNotContain("PRIVATE-",later.path("targetPlanId").asText(),"MR-S");
        var replay=request.deepCopy().put("previewToken",current.path("previewToken").asText());
        mvc.perform(post(PREVIEW).session(reader).header(HEADER,id).contentType("application/json").content(replay.toString()))
            .andExpect(status().isConflict());
        platform.update("""
            insert into sys_permission(role_id,permission_code)
            select id,'production.task.create' from sys_role where code='MRVIEW'
            """);
        var editor=(MockHttpSession)mvc.perform(post("/api/system/login").contentType("application/json").content(reduced.toString()))
            .andExpect(status().isOk()).andReturn().getRequest().getSession(false);
        mvc.perform(post(PLANS).session(editor).header(HEADER,id).contentType("application/json").content(first.toString()))
            .andExpect(status().isForbidden());

        // Switching the same account to MROTHER invalidates its earlier session.
        session=(MockHttpSession)mvc.perform(post("/api/system/login").contentType("application/json").content(login))
            .andExpect(status().isOk()).andReturn().getRequest().getSession(false);
        var self=first.deepCopy().put("sourceType","SELF").put("requestId",UUID.randomUUID().toString()).put("planReason","　试算　");
        var selfLine=(com.fasterxml.jackson.databind.node.ObjectNode)self.path("lines").get(0);
        selfLine.remove(List.of("sourceSalesOrderNo","sourceSalesOrderId","sourceSalesOrderLineId"));
        selfLine.put("needDate",java.time.LocalDate.now().plusDays(1).toString()).put("generatePurchaseRequisition",false);
        for (String invalid:List.of("1e3","1.00000","100000000000000")) {
            selfLine.put("qty",invalid);
            call(PLANS,self,400);
        }
        selfLine.put("qty","99999999999999.1234");
        var precise=call(PLANS,self,201);
        assertThat(precise.at("/lines/0/qty").asText()).isEqualTo("99999999999999.1234");
        self.put("requestId",UUID.randomUUID().toString());
        selfLine.put("qty","2000.0000");
        var saved=call(PLANS,self,201);
        assertThat(saved.path("planReason").asText()).isEqualTo("试算");
        String selfNo=saved.path("billNo").asText();
        var audited=call(PLANS+"/"+selfNo+"/audit",json.createObjectNode().put("expectedVersion",saved.path("version").asLong()),200);
        call(PLANS+"/"+selfNo+"/push-down",push.deepCopy().put("requestId",UUID.randomUUID().toString())
             .put("expectedVersion",audited.path("version").asLong()),409);
        call("/api/production/tasks",json.createObjectNode().put("requestId",UUID.randomUUID().toString()),409);
        raw.update("update md_product set is_purchase=true where code='MR-C'");
        var input=json.createObjectNode().put("targetPlanId",saved.path("id").asText());
        var preview=call(PREVIEW,input,200);
        var cmd=json.createObjectNode().put("expectedVersion",audited.path("version").asLong())
            .put("requestId",UUID.randomUUID().toString()).put("previewToken",preview.path("previewToken").asText());
        cmd.set("preview",input);
        var route=PLANS+"/"+selfNo+"/generate-tasks";
        call(PLANS+"/"+selfNo+"/tasks",cmd,409);
        call(route,cmd.deepCopy().put("previewToken","invalid"),409);
        call(route,cmd.deepCopy().put("expectedVersion",999),409);
        mvc.perform(post(PLANS+"/"+selfNo+"/generate-requisition").session(editor).header(HEADER,id)
            .contentType("application/json").content(cmd.toString())).andExpect(status().isForbidden());
        raw.update("""
            insert into doc_edit_lock(document_type,bill_no,holder_user_id,holder_generation,holder_username,holder_display_name,expires_at)
              values ('productionPlan',?,?,?,'mrviewer','限权',now()+interval '1 hour')
            """,selfNo,viewer.get("id"),viewer.get("session_generation"));
        call(route,cmd,423);
        for (var old:List.of("push-down","tasks","manual")) {
            boolean manual=old.equals("manual");
            String path=manual?"/api/production/tasks":PLANS+"/"+selfNo+"/"+old;
            String action=manual?"CMD_SAVE":old.equals("tasks")?"CMD_TASKS":"CMD_PUSH_DOWN";
            var historical=json.createObjectNode().put("requestId",UUID.randomUUID().toString()).put("planNo",selfNo);
            if (!manual) historical.put("expectedVersion",0);
            var user=platform.queryForObject("select id from sys_user where username=?",UUID.class,owner);
            raw.update("""
                insert into sys_operation_log(module_code,action_code,target_type,success,actor_type,actor_username,operated_by,account_set_id,after_state)
                values('PRODUCTION',?,?,true,'USER',?,?,?::uuid,jsonb_build_object('requestId',?::text,'receipt','{"billNo":"OLD"}',
                  'payloadHash',encode(sha256(convert_to(jsonb_build_array(?::text,?::jsonb)::text,'UTF8')),'hex')))
                """,action,manual?"production_task":"production_plan",owner,user,id,historical.path("requestId").asText(),
                manual?"":selfNo,historical.toString());
            var beforeReplay=facts(raw);
            assertThat(call(path,historical,201).path("billNo").asText()).isEqualTo("OLD");
            assertThat(facts(raw)).isEqualTo(beforeReplay);
            call(path,historical.put("requestId","invalid"),409);
        }
        raw.update("delete from doc_edit_lock where bill_no=?",selfNo);
        var receipt=checkQueueLocks(raw,route,cmd);
        editTask(raw,"BOM_CHILD");
        assertThat(call(route,cmd,200)).isEqualTo(receipt);
        call(route,cmd.deepCopy().put("previewToken","changed"),409);
        assertThat(receipt.path("productionTasks").size()).isEqualTo(2);
        var buy=cmd.deepCopy().put("requestId",UUID.randomUUID().toString())
            .put("expectedVersion",audited.path("version").asLong()+1)
            .put("previewToken",call(PREVIEW,input,200).path("requisitionToken").asText());
        var buyRoute=PLANS+"/"+selfNo+"/generate-requisition";
        call(buyRoute,buy.deepCopy().put("previewToken",call(PREVIEW,input,200).path("previewToken").asText()),409);
        auditFailure(raw,buyRoute,buy);
        var buyReceipt=call(buyRoute,buy,200);
        assertThat(buyReceipt.path("requisitionNo").asText()).isNotBlank();
        assertThat(call(buyRoute,buy,200)).isEqualTo(buyReceipt);
        raw.update("update purchase_requisition set status='VOID' where bill_no=?",buyReceipt.path("requisitionNo").asText());
        raw.update("update production_task set status='VOID' where source_kind='BOM_CHILD'");
        assertThat(raw.queryForObject("""
            select count(*) from production_task t join production_task_material_snapshot m on t.id=m.task_id
            where t.source_kind='PLAN_ROOT' and m.bom_revision is not null and not exists
              (select from production_task c where c.parent_task_id=t.id and c.status<>'VOID')
            """,Integer.class)).isOne();
        raw.update("update production_task set status='AUDITED' where source_kind='PLAN_ROOT'");
        raw.update("""
            insert into inv_stock_balance(product_id,warehouse_id,qty_on_hand,qty_available)
            select id,default_warehouse_id,400,400 from md_product where code='MR-C'
            """);
        var root=call(PREVIEW,json.createObjectNode().put("targetPlanId",saved.path("id").asText()),200);
        assertThat(root.at("/rows/1/requiredQty").asText()).isEqualTo("300.4000");
        assertThat(call(PREVIEW,request,200).at("/rows/1/stock").asText()).isEqualTo("99.6000");
        raw.update("update production_task_material_snapshot set bom_revision=null where task_id in (select id from production_task where source_kind='PLAN_ROOT')");
        assertThat(call(PREVIEW,request,200).at("/rows/1/stock").asText()).isEqualTo("99.6000");
        raw.update("update production_plan_line set generate_purchase_requisition=false,department_code='HJ' where plan_id=?::uuid",
            later.path("targetPlanId").asText());
        call(PLANS+"/PRIVATE-LATER/push-down",push.deepCopy().put("requestId",UUID.randomUUID().toString()).put("expectedVersion",0),409);
        raw.execute("""
            insert into sales_order(bill_no,customer_id,status,bill_date) select 'MR-RACE',id,'AUDITED',current_date from md_customer limit 1;
            insert into sales_order_line(order_id,line_no,product_id,product_code_snapshot,product_name_snapshot,
              product_unit_snapshot,qty,unit_price,amount,plan_delivery_date)
              select o.id,1,p.id,p.code,p.name,p.unit,2000,1,2000,current_date+3 from sales_order o,md_product p
              where p.code='MR-A' and o.bill_no='MR-RACE';
            """);
        var order=raw.queryForMap("select o.id,o.version,l.id as line from sales_order o join sales_order_line l on l.order_id=o.id where o.bill_no='MR-RACE'");
        first.put("requestId",UUID.randomUUID().toString());
        line.put("sourceSalesOrderNo","MR-RACE").put("sourceSalesOrderId",order.get("id").toString())
            .put("sourceSalesOrderLineId",order.get("line").toString());
        race(raw,first,json.createObjectNode().put("expectedVersion",((Number)order.get("version")).longValue()),true);
        assertThat(raw.queryForObject("""
            select count(*) from sales_order o join production_plan_line l on l.source_sales_order_id=o.id
            join production_plan h on h.id=l.plan_id where h.status<>'VOID' and (o.status<>'AUDITED' or o.close_status<>'OPEN')
            """,Integer.class)).isZero();

        closeRace(raw,first,true);
        closeRace(raw,first,false);
        var joined=call(PLANS,self.deepCopy().put("requestId",UUID.randomUUID().toString()),201);
        var queueAudit=call(PLANS+"/"+joined.path("billNo").asText()+"/audit",
            json.createObjectNode().put("expectedVersion",joined.path("version").asLong()),200);
        // Generate the purchase document before any task exists, then split one line into two independent roots.
        raw.update("update production_task set status='VOID'");
        raw.update("update inv_stock_balance set qty_available=0");
        var batchId=joined.path("id").asText();
        var batchLine=joined.at("/lines/0/id").asText();
        var batchRoute=PLANS+"/"+joined.path("billNo").asText()+"/generate-";
        var releaseInput=json.createObjectNode().put("targetPlanId",batchId);
        long next=queueAudit.path("version").asLong();
        for (String operation:List.of("requisition","duplicate","first","last")) {
            if (operation.equals("first")) releaseInput.putObject("options").putObject("rootQuantities").put(batchLine,"700");
            if (operation.equals("last")) releaseInput.remove("options");
            var fresh=call(PREVIEW,releaseInput,200);
            var command=json.createObjectNode().put("expectedVersion",next).put("requestId",UUID.randomUUID().toString())
                .put("previewToken",fresh.path(operation.equals("requisition") || operation.equals("duplicate")?"requisitionToken":"previewToken").asText());
            command.set("preview",releaseInput);
            if (operation.equals("duplicate")) {
                call(batchRoute+"requisition",command,409);
                continue;
            }
            var response=call(batchRoute+(operation.equals("requisition")?"requisition":"tasks"),command,200);
            assertThat(response.path("version").asLong()).isEqualTo(++next);
        }
        assertThat(raw.queryForObject("""
            select count(*) from purchase_requisition_line where source_plan_id=?::uuid and source_task_id is null
            """,Integer.class,batchId)).isOne();
        assertThat(raw.queryForList("""
            select qty::int from production_task where plan_id=?::uuid and source_kind='PLAN_ROOT' order by qty
            """,Integer.class,batchId)).containsExactly(700,1300);
        assertThat(raw.queryForObject("""
            select count(distinct r->>'releaseId') from production_plan_line l,
              jsonb_array_elements(l.release_plan_snapshot->'releases') r
              where l.id=?::uuid and r->>'event'='RELEASE' and r->>'bomPath'=l.id::text
            """,Integer.class,batchLine)).isEqualTo(2);
        // Only the 700 batch has issued material. Its WIP cannot cover the 1300 sibling.
        raw.update("update production_task set status='AUDITED' where plan_id=?::uuid",batchId);
        raw.update("""
            update production_task_material_snapshot m set issued_qty=m.required_qty
            from production_task t where t.id=m.task_id and t.plan_id=?::uuid and t.qty=700
            """,batchId);
        var independent=call(PREVIEW,releaseInput,200);
        assertThat(independent.path("rows")).anySatisfy(row->{
            assertThat(row.path("productCode").asText()).isEqualTo("MR-B");
            assertThat(row.path("netGap").asText()).isEqualTo("1300.0000");
            assertThat(row.path("wip").asInt()).isZero();
        });
        // Only 1300 still needs MR-B. Overdue WIP from the 700 root cannot block this sibling.
        var childNo=raw.queryForObject("""
            UPDATE production_task SET due_date=current_date-1
            WHERE plan_id=?::uuid AND qty=700 AND source_kind='BOM_CHILD' RETURNING bill_no
            """,String.class,batchId);
        assertThat(call(PREVIEW,releaseInput,200).path("blockers").toString()).doesNotContain(childNo);
        // Managed lines count audited issue documents, so the 700 root now has an actual gap.
        var parentNo=raw.queryForObject("SELECT bill_no FROM production_task WHERE plan_id=?::uuid AND qty=700 AND source_kind='PLAN_ROOT'",String.class,batchId);
        assertThat(raw.update("""
            UPDATE production_task_parent_line SET managed=true WHERE id=(SELECT id FROM production_task WHERE bill_no=?)
            """,parentNo)).isOne();
        assertThat(raw.update("""
            UPDATE production_task_parent_line l SET task_id=t.root_task_id,line_no=2,managed=true
              FROM production_task t WHERE l.id=t.id AND t.plan_id=?::uuid AND t.qty=700 AND t.source_kind='BOM_CHILD'
            """,batchId)).isOne();
        raw.update("UPDATE production_task SET bill_no=? WHERE plan_id=?::uuid AND qty=700 AND source_kind='BOM_CHILD'",parentNo+"~2",batchId);
        // Another plan must still ignore this overdue supply.
        assertThat(call(PREVIEW,request,200).path("blockers").toString()).doesNotContain(parentNo+" 第2行");
        assertThat(call(PREVIEW,releaseInput,200).path("blockers").toString()).contains(parentNo+" 第2行","MR-B","已逾期").doesNotContain(parentNo+"~2");
        // Same root and material, but invalid supply in a different unit or warehouse cannot block this need.
        var oldSupply=raw.queryForMap("SELECT warehouse_id,product_unit_snapshot FROM production_task WHERE bill_no=?",parentNo+"~2");
        raw.update("UPDATE production_task SET product_unit_snapshot='异单位' WHERE bill_no=?",parentNo+"~2");
        assertThat(call(PREVIEW,releaseInput,200).path("blockers").toString()).doesNotContain("物料、单位或仓库用途无效");
        var otherWarehouse=raw.queryForObject("INSERT INTO md_warehouse(code,name,enabled) VALUES ('R2-B','异仓',false) RETURNING id",UUID.class);
        raw.update("UPDATE production_task SET product_unit_snapshot=?,warehouse_id=? WHERE bill_no=?",
            oldSupply.get("product_unit_snapshot"),otherWarehouse,parentNo+"~2");
        assertThat(call(PREVIEW,releaseInput,200).path("blockers").toString()).doesNotContain("物料、单位或仓库用途无效");
        raw.update("UPDATE production_task SET warehouse_id=? WHERE bill_no=?",oldSupply.get("warehouse_id"),parentNo+"~2");
        raw.update("update production_task set status='VOID' where plan_id=?::uuid",batchId);
        raw.update("update purchase_requisition set status='VOID' where source_plan_id=?::uuid",batchId);
        raw.update("update production_plan set status='VOID' where id=?::uuid",batchId);
        raw.update("update production_plan set status='VOID' where bill_no=?",selfNo);
        raw.update("update production_plan_line set planned_qty=1,bom_revision=null where plan_id=?::uuid",plan.get("id"));
        raw.update("update inv_stock_balance set qty_available=0");
        raw.update("update prod_bom_line set material_qty=1,product_qty=3 where bom_id=(select id from prod_bom where code='MR-A')");
        var fraction=call(PREVIEW,request,200);
        assertThat(fraction.at("/rows/0/netGap").asText()).isEqualTo("0.3333");
        assertThat(fraction.at("/rows/0/minReleaseQty").asText()).isEqualTo("0.3334");
        raw.update("update prod_bom_line set issue_strategy='COMMON' where bom_id=(select id from prod_bom where code='MR-A')");
        var common=call(PREVIEW,request,200);
        assertThat(common.path("rows").size()).isZero();
        assertThat(common.path("anomalies").toString()).contains("无主料").doesNotContain("计划 BOM 缺失或已换版");
    }

    private void editTask(org.springframework.jdbc.core.JdbcTemplate raw,String kind) throws Exception {
        String base="/api/production/tasks";
        var no=raw.queryForObject("""
            select t.bill_no from production_task t join production_plan p on t.plan_id=p.id
            where t.source_kind=? and t.status='DRAFT' limit 1
            """,String.class,kind);
        var response=json.readTree(mvc.perform(get(base+"/"+no).session(session).header(HEADER,id))
            .andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray());
        var doc=response.path("document");
        var product=response.path("productInfo");
        var body=json.createObjectNode().put("billNo"," "+no+" ").put("draftId"," "+doc.path("id").asText().toUpperCase(Locale.ROOT)+" ")
            .put("expectedVersion",doc.path("version").asLong()).put("planNo",doc.path("planNo").asText())
            .put("planLineNo",doc.path("planLineNo").asInt()).put("productLineRemark","核对原料")
            .put("expectedBomId",product.path("bomId").asText()).put("expectedBomVersion",product.path("bomVersionNo").asInt())
            .put("expectedBomRevision",product.path("bomRevision").asText()).put("qty",product.path("taskQty").asText())
            .put("bomCode",product.path("bomCode").asText()).put("warehouseCode",product.path("warehouseCode").asText());
        var before=businessFacts(raw,false);
        if ("BOM_CHILD".equals(kind)) {
            var parent=raw.queryForObject("select parent_task_id::text from production_task where bill_no=?",String.class,no);
            call(base,body.deepCopy().put("draftId",parent),409);
            var copy=body.deepCopy().put("billNo","COPY-REJECT").put("requestId",UUID.randomUUID().toString());
            copy.remove("expectedVersion");
            call(base,copy,409);
            raw.update("update production_task set status='AUDITED' where id=?::uuid",parent);
            try {
                call(base,body.deepCopy().put("draftId",parent),409);
                call(base,copy.put("draftId",parent),409);
            } finally {
                raw.update("update production_task set status='DRAFT' where id=?::uuid",parent);
            }
        }
        for (var field:List.of("draftId","billNo","warehouseCode","expectedBomId","bomCode","qty"))
            call(base,body.deepCopy().put(field,field.equals("qty")?"12345":UUID.randomUUID().toString()),409);
        assertThat(businessFacts(raw,false)).isEqualTo(before);
        var result=call(base,body,201);
        assertThat(result.at("/document/version").asLong()).isEqualTo(doc.path("version").asLong()+1);
        assertThat(result.at("/productInfo/productLineRemark").asText()).isEqualTo("核对原料");
    }

    private JsonNode checkQueueLocks(org.springframework.jdbc.core.JdbcTemplate raw,String route,JsonNode cmd) throws Exception {
        var inserts=List.of(
            "insert into outsourcing_material_issue(bill_no,source_work_order_id,supplier_id) select 'RACE-I',id,supplier_id from outsourcing_work_order where bill_no='MR-W'",
            "insert into inv_stock_balance(product_id,warehouse_id,qty_available,qty_on_hand) select id,default_warehouse_id,1,1 from md_product where code='MR-C'",
            "insert into md_warehouse(code,name) values('RACE-W','并发仓')");
        var datasource=Objects.requireNonNull(raw.getDataSource());
        String stats="select deadlocks from pg_stat_database where datname=current_database()";
        long deadlocks=raw.queryForObject(stats,Long.class);
        var before=facts(raw);
        for (String insert:inserts) {
            try (var c=datasource.getConnection();var st=c.createStatement()) {
                c.setAutoCommit(false);
                try {
                    assertThat(st.executeUpdate(insert)).isOne();
                    var error=call(route,cmd,409);
                    assertThat(error.path("message").asText()).isEqualTo("供需正在更新，请重新试算");
                    assertThat(facts(raw)).isEqualTo(before);
                } finally { c.rollback(); }
            }
        }
        // Hold actual source rows. An invalid signature makes a successful lock acquisition roll back.
        var invalid=cmd.deepCopy();
        ((com.fasterxml.jackson.databind.node.ObjectNode)invalid).put("previewToken","stale");
        try (var contender=Executors.newSingleThreadExecutor()) {
            for (String table:List.of("sales_order","production_plan","production_task","purchase_requisition","inv_stock_balance")) {
                try (var c=datasource.getConnection();var st=c.createStatement()) {
                    c.setAutoCommit(false);
                    int holder;
                    try (var row=st.executeQuery("select pg_backend_pid() from "+table+" for update")) {
                        assertThat(row.next()).as(table).isTrue();
                        holder=row.getInt(1);
                    }
                    var waiting=contender.submit(()->call(route,invalid,409));
                    try {
                        assertThat(awaitPid(raw,"select pid from pg_stat_activity where "+holder+
                            "=any(pg_blocking_pids(pid))")).isNotEqualTo(holder);
                    } finally { c.rollback(); }
                    waiting.get(8,TimeUnit.SECONDS);
                }
            }
        }
        auditFailure(raw,route,cmd);
        // Pause after all seven SHARE locks have been taken. No application lock is used as a gate.
        raw.execute("""
            create function pause_confirmation() returns trigger language plpgsql as $$
            begin perform pg_advisory_xact_lock(80731,678); return new; end $$;
            create trigger pause_confirmation before insert on production_task for each statement
              execute function pause_confirmation();
            """);
        var pool=Executors.newFixedThreadPool(5);
        try (var gate=datasource.getConnection();var st=gate.createStatement()) {
            gate.setAutoCommit(false);
            st.execute("select pg_advisory_xact_lock(80731,678)");
            var first=pool.submit(()->call(route,cmd,200));
            try {
                int leader=awaitPid(raw,"select pid from pg_locks where locktype='advisory' and classid=80731 and objid=678 and not granted");
                assertThat(raw.queryForObject("""
                    select count(*) from pg_locks where pid=? and mode='ShareLock' and granted
                    and relation in ('md_warehouse'::regclass,'md_production_department'::regclass,
                      'inv_stock_balance'::regclass,'outsourcing_material_issue'::regclass,
                      'outsourcing_material_issue_line'::regclass,'outsourcing_receipt'::regclass,
                      'outsourcing_receipt_consumption'::regclass)
                    """,Integer.class,leader)).isEqualTo(7);
                assertThat(raw.queryForObject("""
                    select r.rolsuper from pg_stat_activity a join pg_roles r on r.oid=a.usesysid where a.pid=?
                    """,Boolean.class,leader)).isFalse();
                var other=pool.submit(()->call(route,cmd,200));
                var writers=new ArrayList<Future<Integer>>();
                var distinct=new HashSet<Integer>();
                for (String sql:inserts) {
                    writers.add(pool.submit(()->{
                        try (var c=datasource.getConnection();var writer=c.createStatement()) {
                            c.setAutoCommit(false);
                            try { return writer.executeUpdate(sql); } finally { c.rollback(); }
                        }
                    }));
                    var table=sql.split(" ")[2].split("[(]")[0];
                    int waiting=awaitPid(raw,"select pid from pg_locks where relation='"+table+
                        "'::regclass and not granted and "+leader+"=any(pg_blocking_pids(pid))");
                    assertThat(waiting).isNotEqualTo(leader);
                    assertThat(distinct.add(waiting)).isTrue();
                }
                gate.rollback();
                for (var writer:writers) assertThat(writer.get(10,TimeUnit.SECONDS)).isOne();
                var result=first.get(10,TimeUnit.SECONDS);
                assertThat(other.get(10,TimeUnit.SECONDS)).isEqualTo(result);
                assertThat(raw.queryForObject(stats,Long.class)-deadlocks).isZero();
                return result;
            } finally { gate.rollback(); }
        } finally {
            pool.shutdownNow();
            raw.execute("drop trigger pause_confirmation on production_task; drop function pause_confirmation()");
        }
    }

    private int awaitPid(org.springframework.jdbc.core.JdbcTemplate raw,String sql) throws Exception {
        for (int i=0;i<160;i++) {
            var rows=raw.queryForList(sql,Integer.class);
            if (!rows.isEmpty()) return rows.getFirst();
            Thread.sleep(20);
        }
        throw new AssertionError("未观察到锁等待");
    }

    private void closeRace(org.springframework.jdbc.core.JdbcTemplate raw,JsonNode template,boolean closeFirst) throws Exception {
        String no=closeFirst?"MR-CLOSE-FIRST":"MR-SAVE-FIRST";
        raw.update("insert into sales_order(bill_no,customer_id,status,bill_date) select ?,id,'AUDITED',current_date from md_customer limit 1",no);
        var source=raw.queryForMap("""
            insert into sales_order_line(order_id,line_no,product_id,product_code_snapshot,product_name_snapshot,
              product_unit_snapshot,qty,unit_price,amount,plan_delivery_date)
            select o.id,1,p.id,p.code,p.name,p.unit,2000,1,2000,current_date+3 from sales_order o,md_product p
            where p.code='MR-A' and o.bill_no=? returning order_id,id
            """,no);
        var body=(com.fasterxml.jackson.databind.node.ObjectNode)template.deepCopy();
        body.put("requestId",UUID.randomUUID().toString());
        ((com.fasterxml.jackson.databind.node.ObjectNode)body.at("/lines/0")).put("sourceSalesOrderNo",no)
            .put("sourceSalesOrderId",source.get("order_id").toString()).put("sourceSalesOrderLineId",source.get("id").toString());
        Callable<Integer> save=()->mvc.perform(post(PLANS).session(session).header(HEADER,id)
            .contentType("application/json").content(body.toString())).andReturn().getResponse().getStatus();
        Callable<Integer> close=()->mvc.perform(post("/api/document-lifecycle/salesOrder/"+no+"/close")
            .session(session).header(HEADER,id).contentType("application/json")
            .content(json.createObjectNode().put("reason","行锁并发").toString())).andReturn().getResponse().getStatus();
        String stats="select deadlocks from pg_stat_database where datname=current_database()";
        long before=raw.queryForObject(stats,Long.class);
        var pool=Executors.newFixedThreadPool(2);
        try (var gate=Objects.requireNonNull(raw.getDataSource()).getConnection();
             var lock=gate.prepareStatement("select id,pg_backend_pid() from sales_order where bill_no=? for update")) {
            gate.setAutoCommit(false);
            lock.setString(1,no);
            int holder;
            try (var rs=lock.executeQuery()) {
                assertThat(rs.next()).isTrue();
                holder=rs.getInt(2);
            }
            Future<Integer> first,second;
            try {
                first=pool.submit(closeFirst?close:save);
                int leader=waiters(raw,holder,1).getFirst();
                second=pool.submit(closeFirst?save:close);
                var both=waiters(raw,holder,2);
                assertThat(both).contains(leader).doesNotHaveDuplicates().doesNotContain(holder);
            } finally { gate.rollback(); }
            int a=first.get(10,TimeUnit.SECONDS),b=second.get(10,TimeUnit.SECONDS);
            assertThat(closeFirst?a:b).isEqualTo(200);
            assertThat(closeFirst?b:a).isEqualTo(closeFirst?409:201);
        } finally { pool.shutdownNow(); }
        assertThat(raw.queryForObject(stats,Long.class)-before).isZero();
        assertThat(raw.queryForMap("select status,close_status from sales_order where bill_no=?",no))
            .containsEntry("status","AUDITED").containsEntry("close_status","CLOSED");
        assertThat(raw.queryForObject("select count(*) from production_plan_line where source_sales_order_line_id=?",
            Integer.class,source.get("id"))).isEqualTo(closeFirst?0:1);
    }

    // Both writers take FitmentWriteLock before the tenant state and sales header.
    // Observe the entire chain again after submitting the second request.
    private List<Integer> waiters(org.springframework.jdbc.core.JdbcTemplate raw,int holder,int expected) throws Exception {
        for (int i=0;i<150;i++) {
            var ids=raw.queryForList("""
                with fitment as (
                    select pid,granted from pg_locks
                    where database=(select oid from pg_database where datname=current_database())
                      and locktype='advisory' and mode='ExclusiveLock'
                      and classid=71010 and objid=1 and objsubid=2
                ), leader as (
                    select f.pid from fitment f where f.granted and ?=any(pg_blocking_pids(f.pid))
                      and exists (select from pg_locks l where l.pid=f.pid and not l.granted
                          and (l.locktype='transactionid' or (l.locktype='tuple' and l.relation='sales_order'::regclass)))
                      and exists (select from pg_locks l where l.pid=f.pid and l.granted
                          and l.relation='sales_order'::regclass and l.mode in ('RowShareLock','RowExclusiveLock'))
                      and exists (select from pg_locks l where l.pid=f.pid and l.granted
                          and l.relation='tenant_runtime_state'::regclass and l.mode='RowShareLock')
                )
                select pid from leader
                union all
                select f.pid from fitment f join leader a on a.pid=any(pg_blocking_pids(f.pid))
                where not f.granted
                """,Integer.class,holder);
            if (ids.size()==expected) return ids;
            Thread.sleep(20);
        }
        throw new AssertionError("未观察到销售头与适配写锁的等待链，会话数 "+expected);
    }

    private void auditFailure(org.springframework.jdbc.core.JdbcTemplate raw,String route,JsonNode cmd) throws Exception {
        raw.execute("""
            create function deny_confirmation() returns trigger language plpgsql as $$
            begin if new.action_code in ('CMD_GENERATE_TASKS','CMD_GENERATE_REQUISITION') and new.success then raise exception 'confirmation test'; end if;
              return new; end $$;
            create trigger deny_confirmation before insert on sys_operation_log for each row execute function deny_confirmation()
            """);
        try {
            var snapshot=businessFacts(raw);
            try {
                var rejected=mvc.perform(post(route).session(session).header(HEADER,id).contentType("application/json")
                    .content(cmd.toString())).andReturn().getResponse();
                assertThat(rejected.getStatus()).isGreaterThanOrEqualTo(400);
            } catch (jakarta.servlet.ServletException ex) {
                assertThat(ex).hasStackTraceContaining("confirmation test");
            }
            assertThat(businessFacts(raw)).isEqualTo(snapshot);
        } finally {
            raw.execute("drop trigger deny_confirmation on sys_operation_log; drop function deny_confirmation()");
        }
    }

    private String businessFacts(org.springframework.jdbc.core.JdbcTemplate raw) {
        return businessFacts(raw,true);
    }

    private String businessFacts(org.springframework.jdbc.core.JdbcTemplate raw,boolean includeAudit) {
        var hashes=new ArrayList<String>();
        for (String table:List.of("production_plan","production_plan_line","production_task",
                "sys_operation_log","production_task_material_snapshot","document_number_sequence","purchase_requisition","purchase_requisition_line")) {
            if (!includeAudit && table.equals("sys_operation_log")) continue; // HTTP denial is separately audited.
            hashes.add(raw.queryForObject("select md5(string_agg(to_jsonb(t)::text,',' order by to_jsonb(t)::text)) from "+table+" t",String.class));
        }
        return hashes.toString();
    }

    private String facts(org.springframework.jdbc.core.JdbcTemplate raw) {
        var result=new StringBuilder();
        for (String table:raw.queryForList("""
            select tablename from pg_tables where schemaname='public' and
              (tablename like 'production_%' or tablename like 'purchase_%' or tablename like 'inv_%'
               or tablename in ('sys_operation_log','doc_edit_lock','document_number_sequence','sales_order','sales_order_line'))
            order by tablename
            """,String.class))
            result.append(raw.queryForObject("select md5(string_agg(to_jsonb(t)::text,',' order by to_jsonb(t)::text)) from "+table+" t",String.class));
        return result.toString();
    }

    private void race(org.springframework.jdbc.core.JdbcTemplate raw,JsonNode left,JsonNode right) throws Exception {
        race(raw,left,right,false);
    }

    private void race(org.springframework.jdbc.core.JdbcTemplate raw,JsonNode left,JsonNode right,boolean reverse) throws Exception {
        var pool=Executors.newFixedThreadPool(2);
        try (var gate=Objects.requireNonNull(raw.getDataSource()).getConnection()) {
            gate.setAutoCommit(false);
            var statement=gate.createStatement();
            statement.execute("select pg_advisory_xact_lock(71010,1)");
            var pending=List.of(left,right).stream().map(body->pool.submit(()->{var response=mvc.perform(post(reverse && body==right?"/api/sales-orders/MR-RACE/reverse":PLANS).session(session)
                .header(HEADER,id).contentType("application/json").content(body.toString())).andReturn().getResponse();
                return response.getStatus();})).toList();
            var pids=new HashSet<Integer>();
            try {
                for (int i=0;i<120 && pids.size()<2;i++) {
                    pids.addAll(raw.queryForList("""
                        select pid from pg_locks where database=(select oid from pg_database where datname=current_database()) and pid<>pg_backend_pid()
                         and locktype='advisory' and not granted
                        """,Integer.class));
                    Thread.sleep(30);
                }
            } finally { gate.rollback(); }
            var statuses=new ArrayList<Integer>();
            for (var future:pending) statuses.add(future.get(20,TimeUnit.SECONDS));
            if (reverse) assertThat(statuses).isIn(List.of(201,409),List.of(409,200));
            else assertThat(statuses).containsExactlyInAnyOrder(201,409);
            assertThat(pids).hasSize(2);
            assertThat(raw.queryForObject("select deadlocks from pg_stat_database where datname=current_database()",Long.class)).isZero();
        } finally { pool.shutdownNow(); }
    }

    private JsonNode productionRead(String path) throws Exception {
        var res=mvc.perform(get(path).session(session).header(HEADER,id)).andExpect(status().isOk()).andReturn().getResponse();
        return json.readTree(res.getContentAsByteArray());
    }

    private com.fasterxml.jackson.databind.node.ObjectNode command(long version) {
        return json.createObjectNode().put("requestId",UUID.randomUUID().toString()).put("expectedVersion",version);
    }

    @Test void multiParentLifecycle() throws Exception {
        var raw=fixture("MP296L");
        var draft=json.createObjectNode().put("requestId",UUID.randomUUID().toString());
        var lines=draft.putArray("parentLines");
        for (int i=1;i<=2;i++) lines.addObject().put("productCode","MR-A").put("bomCode","MR-A")
            .put("warehouseCode","CK-001").put("departmentCode","HJ").put("plannedQty","1");
        var saved=call("/api/production/tasks",draft,201);
        String no=saved.path("billNo").asText(), life="/api/document-lifecycle/productionTask/"+no;
        String first=saved.at("/parentLines/0/parentLineId").asText(),second=saved.at("/parentLines/1/parentLineId").asText();
        org.assertj.core.api.Assertions.assertThatThrownBy(()->raw.update(
            "UPDATE production_task_parent_line SET managed=false WHERE id=?::uuid",first))
            .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        assertThat(raw.queryForObject("""
            SELECT condeferrable AND condeferred AND confdeltype='a' FROM pg_constraint
            WHERE conrelid='production_task_parent_line'::regclass AND conname='production_task_parent_line_task_id_fkey'
            """,Boolean.class)).isTrue();
        org.assertj.core.api.Assertions.assertThatThrownBy(()->raw.update(
            "DELETE FROM production_task WHERE id=?::uuid",first))
            .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class)
            .hasStackTraceContaining("cannot delete production task with siblings");
        var reject=command(saved.get("version").asLong()).put("reason","拦截第二行引用")
            .put("username",owner).put("password",System.getenv("BLD_BOOTSTRAP_PASSWORD"));
        raw.update("UPDATE production_task_material_snapshot SET line_frozen_status='FROZEN' WHERE task_id=?::uuid",second);
        assertThat(call(life+"/void",reject,409).toString()).contains("已进执行流程");
        raw.update("UPDATE production_task_material_snapshot SET line_frozen_status='NORMAL' WHERE task_id=?::uuid",second);
        var audit=command(saved.get("version").asLong());
        var audited=call("/api/production/tasks/"+no+"/audit",audit,200);
        assertThat(call("/api/production/tasks/"+no+"/audit",audit,200).get("version")).isEqualTo(audited.get("version"));
        var close=call(life+"/lines/1/close",command(audited.get("version").asLong()).put("parentLineId",first).put("reason","关余"),200);
        call("/api/production/tasks/"+no+"/issue",command(close.get("version").asLong()).put("parentLineId",first),409);
        var closed=call(life+"/lines/2/close",command(close.get("version").asLong()).put("parentLineId",second).put("reason","关余"),200);
        assertThat(raw.queryForObject("SELECT close_status FROM production_task WHERE bill_no=?",String.class,no)).isEqualTo("CLOSED");
        call(life+"/lines/2/unclose",command(closed.get("version").asLong()).put("parentLineId",second).put("reason","续产"),200);
        assertThat(raw.queryForObject("SELECT close_status FROM production_task WHERE bill_no=?",String.class,no)).isEqualTo("OPEN");
        assertThat(raw.queryForObject("SELECT closed FROM production_task_parent_line WHERE id=?::uuid",Boolean.class,first)).isTrue();
    }

    @Test void multiParentPosting() throws Exception {
        var raw=fixture("MP296");
        String tasks="/api/production/tasks";
        var product=json.createObjectNode().put("productCode","MR-A").put("bomCode","MR-A")
            .put("warehouseCode","CK-001").put("departmentCode","HJ").put("plannedQty","5");
        var draft=json.createObjectNode().put("requestId",UUID.randomUUID().toString());
        var lines=draft.putArray("parentLines");
        for (int i=0;i<3;i++) lines.add(product.deepCopy().put("dueDate","2027-01-0"+(i+1)));
        raw.update("UPDATE md_production_department SET name='焊接车间' WHERE code='HJ'");
        raw.update("""
            INSERT INTO md_production_department(code,name,enabled,audit_status) VALUES
              ('HJ2','焊接车间',true,'AUDITED'),('HJ3','未审车间',true,'DRAFT'),('HJ4','停用车间',false,'AUDITED'),
              ('ALT3','HJ3',true,'AUDITED'),('ALT4','HJ4',true,'AUDITED'),('ALT','HJ',true,'AUDITED')
            """);
        var firstLine=(com.fasterxml.jackson.databind.node.ObjectNode)lines.get(0);
        for (String name:List.of("焊接","未审车间","停用车间","HJ3","HJ4","焊接车间")) {
            firstLine.put("departmentCode",name);
            var message=call(tasks,draft,400).path("message").asText();
            assertThat(message).contains(name.equals("焊接车间")?"重名":"未审核或已禁用");
        }
        raw.update("UPDATE md_production_department SET enabled=false WHERE code='HJ2'");
        call(tasks,draft.deepCopy().set("parentLines",json.createArrayNode().add(product.deepCopy().put("plannedQty","1e200000"))),400);
        var saved=call(tasks,draft,201);
        var no=saved.get("billNo").asText();
        var path=tasks+"/"+no;
        assertThat(saved.path("parentLines").size()).isEqualTo(3);
        assertThat(saved.at("/parentLines/0/departmentCode").asText()).isEqualTo("HJ");
        assertThat(saved.at("/parentLines/1/departmentCode").asText()).isEqualTo("HJ");
        assertThat(saved.at("/parentLines/0/departmentName").asText()).isEqualTo("焊接车间");
        assertThat(call(tasks,draft,201).get("billNo").asText()).isEqualTo(no);
        String firstId=saved.at("/parentLines/0/parentLineId").asText();
        String secondId=saved.at("/parentLines/1/parentLineId").asText();
        String thirdId=saved.at("/parentLines/2/parentLineId").asText();
        var edit=command(saved.get("version").asLong()).put("billNo",no);
        edit.putArray("parentLines").add(product.deepCopy().put("parentLineId",secondId))
            .add(product.deepCopy().put("parentLineId",thirdId).put("productCode","MR-B").put("bomCode","MR-B")
            .put("departmentCode","CY").put("plannedQty","3"));
        var reduced=call(tasks,edit,201);
        assertThat(reduced.path("parentLines").size()).isEqualTo(2);
        assertThat(reduced.at("/parentLines/1/materials/0/productCode").asText()).isEqualTo("MR-C");
        assertThat(new java.math.BigDecimal(reduced.at("/parentLines/1/materials/0/requiredQty").asText())).isEqualByComparingTo("1.1265");
        assertThat(reduced.at("/parentLines/0/parentLineId").asText()).isEqualTo(secondId);
        assertThat(reduced.at("/parentLines/1/parentLineId").asText()).isEqualTo(thirdId);
        assertThat(raw.queryForObject("SELECT count(*) FROM production_task WHERE id=?::uuid",Integer.class,firstId)).isZero();
        assertThat(call(tasks,edit,201).at("/version")).isEqualTo(reduced.at("/version"));
        call(tasks,edit.deepCopy().put("reason","改参"),409);
        var reorder=command(reduced.get("version").asLong()).put("billNo",no);
        reorder.putArray("parentLines").add(edit.at("/parentLines/1")).add(edit.at("/parentLines/0"));
        var swapped=call(tasks,reorder,201);
        assertThat(swapped.at("/parentLines/0/parentLineId").asText()).isEqualTo(thirdId);
        assertThat(swapped.at("/parentLines/1/parentLineId").asText()).isEqualTo(secondId);
        ((com.fasterxml.jackson.databind.node.ObjectNode)lines.get(0)).put("parentLineId",secondId);
        ((com.fasterxml.jackson.databind.node.ObjectNode)lines.get(1)).put("parentLineId",thirdId);
        draft.put("requestId",UUID.randomUUID().toString()).put("billNo",no).put("expectedVersion",swapped.get("version").asLong());
        var forged=draft.deepCopy();
        var forgedParent=(com.fasterxml.jackson.databind.node.ObjectNode)forged.at("/parentLines/0");
        forgedParent.put("parentLineId",reduced.at("/parentLines/0/parentLineId").asText());
        forgedParent.set("materials",reduced.at("/parentLines/1/materials"));
        call(tasks,forged,409);
        var updated=call(tasks,draft,201);
        var gate=new CyclicBarrier(2);
        Callable<Integer> contender=()->{
            gate.await(10,TimeUnit.SECONDS);
            return mvc.perform(post(path+"/audit").session(session).header(HEADER,id).contentType("application/json")
                .content(command(updated.get("version").asLong()).toString())).andReturn().getResponse().getStatus();
        };
        try (var pool=Executors.newFixedThreadPool(2)) {
            var left=pool.submit(contender);
            var right=pool.submit(contender);
            assertThat(List.of(left.get(20,TimeUnit.SECONDS),right.get(20,TimeUnit.SECONDS))).containsExactlyInAnyOrder(200,409);
        }
        var audited=productionRead(path).get("document");
        var reversed=call(path+"/reverse",command(audited.get("version").asLong()).put("reason","复核"),200);
        call(path+"/audit",command(reversed.get("version").asLong()),200);
        var parents=productionRead(path).get("parentLines");
        assertThat(parents.size()).isEqualTo(3);
        var list=productionRead("/api/lists/production-task-form-list");
        assertThat(list.path("total").asInt()).isEqualTo(1);
        assertThat(list.at("/rows/0/qty").asText()).isEqualTo("15");
        assertThat(list.at("/rows/0/parentLines/1/materials/0/unitWithLoss").asText()).isEqualTo("1.0000");
        assertThat(list.at("/rows/0/parentLines/1/materials/0/productCode").asText()).isEqualTo("MR-B");
        var choices=productionRead("/api/lists/production-task-source-selector");
        assertThat(choices.at("/rows/1/parentLineId").asText()).isEqualTo(parents.at("/1/parentLineId").asText());
        assertThat(choices.at("/rows/1/billNo").asText()).isEqualTo(no);
        var kit=productionRead("/api/lists/kit-analysis-list?analysisMode=TASK");
        assertThat(new java.math.BigDecimal(kit.at("/rows/0/requiredQty").asText())).isEqualByComparingTo("15");
        var stations=productionRead("/api/production/relay-kanban");
        assertThat(stations.size()).isEqualTo(3);
        var numbers=new HashSet<Integer>();
        for (var station:stations) {
            assertThat(station.path("taskNo").asText()).isEqualTo(no);
            numbers.add(station.path("parentLineNo").asInt());
        }
        assertThat(numbers).containsExactlyInAnyOrder(1,2,3);
        String a=parents.get(0).get("parentLineId").asText(), b=parents.get(1).get("parentLineId").asText();
        var part=parents.at("/0/materials/0/materialLineId").asText();
        assertThat(productionRead(path+"/material-issue-preview?parentLineId="+a).at("/lines/0/materialLineId").asText()).isEqualTo(part);
        java.util.function.LongSupplier version=()->raw.queryForObject("select version from production_task where bill_no=?",Long.class,no);
        var life="/api/document-lifecycle/productionTask/"+no;
        for (var action:List.of("close","unclose","freeze","unfreeze")) {
            var change=command(version.getAsLong()).put("reason","按行核对").put("parentLineId",b);
            String route=life+"/lines/2/"+action;
            var receipt=call(route,change,200);
            assertThat(call(route,change,200).get("version")).isEqualTo(receipt.get("version"));
            call(route,change.deepCopy().put("reason","改参"),409);
            assertThat(raw.queryForObject("""
                SELECT count(*) FROM production_task_material_snapshot WHERE line_close_status='CLOSED'
                    OR line_frozen_status='FROZEN'
                """,Integer.class)).isEqualTo(action.startsWith("un")?0:1);
            assertThat(raw.queryForObject("SELECT close_status FROM production_task WHERE bill_no=?",String.class,no)).isEqualTo("OPEN");
        }
        for (var action:List.of("close","unclose","freeze","unfreeze")) {
            call(life+"/"+action,command(version.getAsLong()).put("reason","整单核对"),200);
            assertThat(raw.queryForObject("""
                SELECT count(*) FROM production_task_material_snapshot WHERE line_close_status='CLOSED'
                    OR line_frozen_status='FROZEN'
                """,Integer.class)).isEqualTo(action.startsWith("un")?0:3);
        }
        var printed=productionRead("/api/documents/production-task/"+no+"/print-data");
        assertThat(printed.toString()).doesNotContain("~2","~3");
        assertThat(printed.path("lines").size()).isEqualTo(3);
        var csv=mvc.perform(get("/api/lists/production-task-list/export.csv").session(session).header(HEADER,id))
            .andExpect(status().isOk()).andReturn().getResponse().getContentAsString(java.nio.charset.StandardCharsets.UTF_8);
        assertThat(csv).doesNotContain("~2","~3");
        assertThat(csv.lines().filter(row->row.contains(no)).count()).isEqualTo(3);
        var issue=command(version.getAsLong());
        var batch=issue.putArray("parentLines");
        for (var parent:parents) batch.addObject().put("parentLineId",parent.path("parentLineId").asText());
        var material=json.createObjectNode().put("lineNo",1).put("productCode","MR-B").put("qty","1")
            .put("warehouseCode","CK-001").put("materialLineId",part);
        var wrong=command(version.getAsLong()).put("parentLineId",b);
        wrong.putArray("lines").add(material);
        call(path+"/issue",wrong,409);
        ((com.fasterxml.jackson.databind.node.ObjectNode)batch.get(0)).putArray("materials").add(material.deepCopy().put("qty","4"));
        var issued=call(path+"/issue",issue,201).get("parentLines");
        assertThat(issued.size()).isEqualTo(3);
        for (var row:issued) call("/api/production/material-issues/"+row.get("billNo").asText()+"/audit",command(0),200);
        var source=issued.at("/0/billNo").asText();
        String sourceSql="select l.id from production_material_issue_line l join production_material_issue h on h.id=l.issue_id where h.bill_no=?";
        var available=productionRead("/api/lists/product-in-task-source-selector");
        assertThat(available.at("/rows/2/billNo").asText()).isEqualTo(no);
        assertThat(available.at("/rows/2/parentLineId").asText()).isEqualTo(parents.at("/2/parentLineId").asText());
        var second=issued.at("/1/billNo").asText();
        assertThat(productionRead("/api/documents/material-issue/"+second+"/print-data").toString())
            .contains(no+" · 行2").doesNotContain("~2");
        var returns=json.createObjectNode().put("requestId",UUID.randomUUID().toString()).put("sourceOrderNo",second);
        var returnParent=returns.putArray("parentLines").addObject().put("parentLineId",a);
        returnParent.putArray("materials").addObject().put("sourceIssueLineId",raw.queryForObject(sourceSql,String.class,second))
            .put("productCode","MR-B").put("warehouseCode","CK-001").put("qty","1");
        call("/api/production/material-returns/draft",returns,409);
        returnParent.put("parentLineId",b);
        var multiple=json.createObjectNode().put("requestId",UUID.randomUUID().toString());
        var selected=multiple.putArray("parentLines");
        selected.add(returnParent.deepCopy().put("sourceOrderNo",second));
        String third=issued.at("/2/billNo").asText(), c=parents.at("/2/parentLineId").asText();
        var last=returnParent.deepCopy().put("sourceOrderNo",third).put("parentLineId",c);
        selected.add(last);
        call("/api/production/material-returns/draft",multiple,409);
        assertThat(raw.queryForObject("select count(*) from production_material_return",Integer.class)).isZero();
        ((com.fasterxml.jackson.databind.node.ObjectNode)last.at("/materials/0"))
            .put("sourceIssueLineId",raw.queryForObject(sourceSql,String.class,third));
        var inverse=multiple.deepCopy().put("requestId",UUID.randomUUID().toString());
        inverse.putArray("parentLines").add(selected.get(1)).add(selected.get(0));
        var sync=new CyclicBarrier(2);
        var endpoint="/api/production/material-returns/draft";
        JsonNode returned;
        try (var pool=Executors.newFixedThreadPool(2)) {
            var forward=pool.submit(()->{sync.await(10,TimeUnit.SECONDS);return call(endpoint,multiple,201);});
            var reverse=pool.submit(()->{sync.await(10,TimeUnit.SECONDS);return call(endpoint,inverse,201);});
            returned=forward.get(20,TimeUnit.SECONDS).path("parentLines");
            var other=reverse.get(20,TimeUnit.SECONDS).path("parentLines");
            assertThat(other.get(0).get("sourceOrderNo").asText()).isEqualTo(third);
            for (var row:other) mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders
                .delete("/api/production/material-returns/"+row.get("billNo").asText()).session(session).header(HEADER,id)
                .contentType("application/json").content(command(0).put("reason","并发测试清理").toString()))
                .andExpect(status().isOk());
        }
        assertThat(returned.toString()).doesNotContain("历史未留存");
        assertThat(raw.queryForObject("select deadlocks from pg_stat_database where datname=current_database()",Long.class)).isZero();
        assertThat(returned.size()).isEqualTo(2);
        for (var row:returned) call("/api/production/material-returns/"+row.get("billNo").asText()+"/audit",command(0),200);
        var balances=productionRead(path);
        assertThat(new java.math.BigDecimal(balances.at("/parentLines/0/materials/0/netIssuedQty").asText())).isEqualByComparingTo("4");
        assertThat(new java.math.BigDecimal(balances.at("/parentLines/1/materials/0/netIssuedQty").asText())).isEqualByComparingTo("4");
        for (var parent:List.of(b,c)) {
            var replenish=call(path+"/issue",command(version.getAsLong()).put("parentLineId",parent),201);
            call("/api/production/material-issues/"+replenish.get("billNo").asText()+"/audit",command(0),200);
        }
        var scrap=json.createObjectNode().put("requestId",UUID.randomUUID().toString()).put("sourceIssueNo",source)
            .put("billDate",java.time.LocalDate.now().toString()).put("businessType","PRODUCTION_SCRAP").put("parentLineId",b);
        scrap.putArray("lines").addObject().put("sourceIssueLineId",raw.queryForObject(sourceSql,String.class,source))
            .put("scrapQty","1").put("scrapReason","焊接损耗").put("reissueQty","0").put("isStockIn",false);
        call("/api/production/material-scraps/draft",scrap,409);
        var loss=call("/api/production/material-scraps/draft",scrap.put("parentLineId",a),201);
        call("/api/production/material-scraps/"+loss.get("billNo").asText()+"/audit",command(0),200);
        var supplement=command(version.getAsLong()).put("parentLineId",a).put("issueType","SUPPLEMENT")
            .put("supplementReason","焊接损耗").put("approvedSupplementLimit","2");
        supplement.putArray("lines").add(material.deepCopy().put("qty","2"));
        call(path+"/issue",supplement,409);
        supplement.putArray("lines").add(material);
        supplement.put("approvedSupplementLimit","1");
        var extra=call(path+"/issue",supplement,201);
        call("/api/production/material-issues/"+extra.get("billNo").asText()+"/audit",command(0),200);
        var remaining=productionRead(path+"/material-issue-preview?parentLineId="+a);
        // Four ordinary units plus one replacement still leave one ordinary unit to issue.
        assertThat(new java.math.BigDecimal(remaining.at("/lines/0/remainingQty").asText())).isEqualByComparingTo("1");
        assertThat(productionRead("/api/lists/production-task-source-selector").at("/rows/0/parentLineId").asText()).isEqualTo(a);
        var ordinary=call(path+"/issue",command(version.getAsLong()).put("parentLineId",a),201);
        call("/api/production/material-issues/"+ordinary.path("billNo").asText()+"/audit",command(0),200);
        remaining=productionRead(path+"/material-issue-preview?parentLineId="+a);
        assertThat(new java.math.BigDecimal(remaining.at("/lines/0/remainingQty").asText())).isEqualByComparingTo("0");
        call(path+"/issue",command(version.getAsLong()).put("parentLineId",a),409);
        var completion=command(version.getAsLong());
        var outputs=completion.putArray("parentLines");
        for (var parent:parents) outputs.addObject().put("parentLineId",parent.path("parentLineId").asText()).put("qty","5");
        var finalOutput=(com.fasterxml.jackson.databind.node.ObjectNode)outputs.get(2);
        finalOutput.remove("qty");
        finalOutput.putArray("lines").addObject().put("lineNo",1).put("productCode","MR-A").put("warehouseCode","CK-001")
            .put("qty","4").put("scrapQty","1").put("isFinalScrapOutput",true).put("scrapReason","终废");
        var receipts=call(path+"/complete",completion,201).get("parentLines");
        for (var row:receipts) call("/api/production/product-ins/"+row.get("billNo").asText()+"/audit",command(0),200);
        var finished=productionRead(path);
        assertThat(finished.at("/document/progress").asText()).isEqualTo("COMPLETED");
        assertThat(new java.math.BigDecimal(finished.at("/parentLines/2/finalScrapQty").asText())).isEqualByComparingTo("1");
        assertThat(new java.math.BigDecimal(finished.at("/parentLines/0/completedQty").asText())).isEqualByComparingTo("5");
        var thirdReceipt=receipts.at("/2/billNo").asText();
        var origin=raw.queryForMap("""
            SELECT h.version,l.id FROM production_completion h JOIN production_completion_line l ON l.completion_id=h.id
            WHERE h.bill_no=? AND l.is_final_scrap_output
            """,thirdReceipt);
        var route="/api/production/product-ins/"+thirdReceipt+"/lines/"+origin.get("id")+"/replenish";
        var replacement=command(((Number)origin.get("version")).longValue()).put("reason","终废补产");
        call(route,replacement.put("qty","2"),409);
        var makeup=call(route,replacement.put("qty","1"),201);
        var makeupPath=tasks+"/"+makeup.get("billNo").asText();
        call(makeupPath+"/audit",command(makeup.get("version").asLong()),200);
        returns.put("requestId",UUID.randomUUID().toString());
        call("/api/production/material-returns/draft",returns,409);
        call(path+"/reverse",command(version.getAsLong()).put("reason","已过账拦截"),409);
        call("/api/document-lifecycle/productionTask/"+no+"/close",command(version.getAsLong()).put("reason","全部完工"),200);
        assertThat(raw.queryForObject("select count(*) from production_task where close_status='CLOSED'",Integer.class)).isEqualTo(3);
        var legacy=product.deepCopy().put("requestId",UUID.randomUUID().toString()).put("qty","2");
        legacy.remove("plannedQty");
        assertThat(call(tasks,legacy,201).path("parentLines").size()).isEqualTo(1);
    }

    private JsonNode call(String path,JsonNode data,int expected) throws Exception {
        var response=mvc.perform(post(path).session(session).header(HEADER,id).contentType("application/json")
            .content(data.toString())).andReturn().getResponse();
        var result=json.readTree(response.getContentAsByteArray());
        assertThat(response.getStatus()).as("%s %s",path,result.path("message")).isEqualTo(expected);
        if (PREVIEW.equals(path) && (expected==400 || expected==409)) {
            assertThat(result.path("status").asInt()).isEqualTo(expected);
            assertThat(result.path("message").asText()).isEqualTo(result.path("reason").asText()).isNotBlank();
            assertThat(result.toString()).doesNotContain("PRIVATE-",id);
        }
        return result;
    }

    private void deleteDraft(String path,long version,int expected) throws Exception {
        mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete(path)
            .session(session).header(HEADER,id).contentType("application/json")
            .content(command(version).put("reason","删除未引用的草稿").toString()))
            .andExpect(status().is(expected));
    }

    @Test void multiRowNettingAndDraftDeletion() throws Exception {
        var raw=fixture("MR391");
        raw.execute("""
            INSERT INTO md_product(code,name,unit,unit_id,product_category_id,audit_status,default_warehouse_id,
                default_warehouse_code,is_produce,is_subcontract,default_workshop_id)
            SELECT 'MR-D','委外成品',unit,unit_id,product_category_id,'AUDITED',default_warehouse_id,
                default_warehouse_code,false,true,default_workshop_id FROM md_product WHERE code='MR-A';
            INSERT INTO prod_bom(code,product_id) SELECT code,id FROM md_product WHERE code='MR-D';
            INSERT INTO prod_bom_line(bom_id,line_no,material_id,qty,material_qty,product_qty,unit_qty,issue_warehouse_id)
            SELECT b.id,1,p.id,1,1,1,1,p.default_warehouse_id FROM prod_bom b,md_product p
            WHERE b.code='MR-D' AND p.code='MR-A';
            """);
        var task=json.createObjectNode().put("requestId",UUID.randomUUID().toString());
        var parents=task.putArray("parentLines");
        for(int i=0;i<2;i++) parents.addObject().put("productCode","MR-A").put("bomCode","MR-A")
            .put("warehouseCode","CK-001").put("departmentCode","HJ").put("plannedQty","1");
        var beforeTasks=raw.queryForObject("SELECT count(*) FROM production_task",Integer.class);
        var savedTask=call("/api/production/tasks",task,201);
        deleteDraft("/api/production/tasks/"+savedTask.path("billNo").asText(),savedTask.path("version").asLong(),200);
        // A delayed retry may receive the original receipt but cannot recreate either parent.
        assertThat(call("/api/production/tasks",task,201).path("billNo")).isEqualTo(savedTask.path("billNo"));
        assertThat(raw.queryForObject("SELECT count(*) FROM production_task",Integer.class)).isEqualTo(beforeTasks);
        raw.update("UPDATE purchase_order_line SET plan_delivery_date=null WHERE order_id=(SELECT id FROM purchase_order WHERE bill_no='MR-PO')");
        var draft=json.createObjectNode().put("sourceType","SELF").put("planReason","三行试算");
        var lines=draft.putArray("lines");
        for (String code:List.of("MR-B","MR-A","MR-D")) {
            var bom=productionRead("/api/production/boms/current-lookup?productCode="+code);
            lines.addObject().put("productId",raw.queryForObject("select id::text from md_product where code=?",String.class,code))
                .put("productCode",code).put("qty",40-lines.size()*10).put("warehouseCode","CK-001")
                .put("departmentCode",code.equals("MR-B")?"CY":"HJ").put("bomCode",code)
                .put("expectedBomVersion",1).put("expectedBomId",bom.path("bomId").asText())
                .put("expectedBomRevision",bom.path("revision").asText()).put("dueDate",java.time.LocalDate.now().plusDays(10).toString());
        }
        var spare=call(PLANS,draft.put("requestId",UUID.randomUUID().toString()),201);
        deleteDraft(PLANS+"/"+spare.path("billNo").asText(),spare.path("version").asLong(),200);
        var saved=call(PLANS,draft.put("requestId",UUID.randomUUID().toString()),201);
        String plan=PLANS+"/"+saved.path("billNo").asText();
        var audited=call(plan+"/audit",command(saved.path("version").asLong()),200);
        deleteDraft(plan,audited.path("version").asLong(),409);
        var input=json.createObjectNode().put("targetPlanId",saved.path("id").asText());
        var blocked=call(PREVIEW,input,200);
        assertThat(blocked.path("blockers").toString()).contains("MR-PO","MR-C","第1行","交期");
        var denied=command(audited.path("version").asLong()).put("previewToken",blocked.path("previewToken").asText());
        denied.set("preview",input);
        assertThat(call(plan+"/generate-tasks",denied,409).path("message").asText()).contains("MR-PO","MR-C","第1行");
        raw.update("INSERT INTO md_production_department(code,name,audit_status) VALUES('R2D','测试部门','AUDITED')");
        raw.update("UPDATE production_plan_line SET department_code='R2D' WHERE line_no=2");
        call("/api/master-data/productionDepartment/R2D/reverse",json.createObjectNode(),409);
        mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch("/api/master-data/productionDepartment/R2D/status").param("expectedVersion", raw.queryForObject("SELECT version FROM md_production_department WHERE code='R2D'",String.class))
            .session(session).header(HEADER,id).contentType("application/json").content(json.createObjectNode().put("status","禁用").toString()))
            .andExpect(status().isOk());
        assertThat(raw.queryForObject("SELECT enabled FROM md_production_department WHERE code='R2D'",Boolean.class)).isFalse();
        raw.update("UPDATE md_production_department SET audit_status='DRAFT' WHERE code='R2D'");
        mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete("/api/master-data/productionDepartment/R2D")
            .param("expectedId",raw.queryForObject("SELECT id::text FROM md_production_department WHERE code='R2D'",String.class))
            .param("expectedVersion","1").session(session).header(HEADER,id)).andExpect(status().isConflict());
        raw.update("UPDATE production_plan_line SET department_code='HJ' WHERE line_no=2");
        raw.update("""
            INSERT INTO inv_stock_balance(product_id,warehouse_id,qty_on_hand,qty_available,qty_reserved)
            SELECT id,default_warehouse_id,500,500,0 FROM md_product WHERE code='MR-C'
            """);
        var preview=call(PREVIEW,input,200);
        assertThat(preview.path("blockers").size()).isZero();
        var generate=command(audited.path("version").asLong()).put("previewToken",preview.path("previewToken").asText());
        generate.set("preview",input);
        assertThat(preview.path("outsourced").toString()).contains("MR-D");
        assertThat(call(plan+"/generate-tasks",generate,200).path("productionTasks").size()).isEqualTo(2);
    }
}
