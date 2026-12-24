package com.jdy.erp;

import com.jdy.erp.system.tenant.*;
import com.jdy.erp.system.application.list.PurchaseOrderTrackingQuery;
import com.jdy.erp.system.application.list.ListQueryRequest;
import java.util.*;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestComponent;
import org.springframework.context.annotation.Import;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.context.WebApplicationContext;
import static org.assertj.core.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@Import(DbPerTenantHttpSecurityTest.FailureEndpoint.class)
class DbPerTenantHttpSecurityTest {
    @org.springframework.test.context.DynamicPropertySource
    static void isolatedDatabase(org.springframework.test.context.DynamicPropertyRegistry registry) {
        NativeFixture.requirePlatform();
        registry.add("spring.datasource.url", () -> System.getenv("JDY_DB_URL"));
    }

    @TestComponent @RestController
    static class FailureEndpoint {
        @Autowired TenantJdbc db;

        @PostMapping("/api/test-partner-fx/{operation}")
        @com.jdy.erp.system.security.RequirePermission("master.data.manage")
        public int exerciseFx(@PathVariable int operation) {
            return db.update(List.of(
                "INSERT INTO sales_out(bill_no,customer_id,bill_date,red_source_bill_id) SELECT 'FXRED',customer_id,current_date,id FROM sales_out WHERE bill_no='FX'",
                "INSERT INTO purchase_in(bill_no,supplier_id,bill_date,red_source_bill_id) SELECT 'FXRED',supplier_id,current_date,id FROM purchase_in WHERE bill_no='FX'",
                "UPDATE sales_return_line SET source_out_line_id=source_out_line_id WHERE source_out_no='FX'",
                "UPDATE purchase_return_line SET source_in_no=source_in_no WHERE source_in_no='FX'",
                "UPDATE sales_return SET status='AUDITED' WHERE bill_no='FX'",
                "UPDATE purchase_return SET status='AUDITED' WHERE bill_no='FX'"
            ).get(operation));
        }

        @GetMapping("/api/test-failure")
        String fail() { throw new IllegalStateException("erp_t_example_rt"); }
    }

    @Autowired WebApplicationContext context;
    @Autowired PlatformJdbc platform;
    @Autowired TenantJdbc tenant;
    @Autowired AccountLifecycle lifecycle;
    @org.springframework.test.context.bean.override.mockito.MockitoSpyBean
    com.jdy.erp.shared.application.OperationLogService audit;
    MockMvc mvc;
    MockHttpSession session;
    String id;
    final String owner=System.getenv("JDY_BOOTSTRAP_ADMIN");
    static final String HEADER="X-Account-Set-Id";

    @BeforeEach void setup() throws Exception {
        NativeFixture.requirePlatform();
        mvc=MockMvcBuilders.webAppContextSetup(context).build();
        id=platform.queryForObject("SELECT id::text FROM sys_account_set WHERE code='FIRST'",String.class);
        session=loginAccount("FIRST");
    }

    private MockHttpSession loginAccount(String accountCode) throws Exception {
        var body=new com.fasterxml.jackson.databind.ObjectMapper().writeValueAsString(Map.of(
            "username",owner,"password",System.getenv("JDY_BOOTSTRAP_PASSWORD"),"accountSetCode",accountCode));
        return (MockHttpSession)mvc.perform(post("/api/system/login").contentType("application/json").content(body))
            .andExpect(status().isOk()).andReturn().getRequest().getSession(false);
    }

    private org.springframework.jdbc.core.JdbcTemplate openProbe(String prefix) throws Exception {
        String code=prefix+UUID.randomUUID().toString().substring(0,8);
        var target=NativeFixture.create(lifecycle,platform,owner,code);
        var raw=new org.springframework.jdbc.core.JdbcTemplate(new org.springframework.jdbc.datasource.DriverManagerDataSource(
            System.getenv("JDY_DB_URL").replace("erp_platform",target.get("databaseName").toString()),
            System.getenv("JDY_MAINTENANCE_DB_USERNAME"),System.getenv("JDY_MAINTENANCE_DB_PASSWORD")));
        id=target.get("id").toString();
        raw.update("update tenant_runtime_state set initialized=true");
        platform.update("update sys_account_set set initialized=true where id=?::uuid",id);
        var body=new com.fasterxml.jackson.databind.ObjectMapper().writeValueAsString(Map.of(
            "username",owner,"password",System.getenv("JDY_BOOTSTRAP_PASSWORD"),"accountSetCode",code));
        session=(MockHttpSession)mvc.perform(post("/api/system/login").contentType("application/json").content(body))
            .andExpect(status().isOk()).andReturn().getRequest().getSession(false);
        return raw;
    }

    @Test void transferEditLock() throws Exception {
        var raw=openProbe("CASHLOCK");
        raw.update("insert into md_financial_account(code,name,account_type,audit_status) values ('A','A','CASH','AUDITED'),('B','B','CASH','AUDITED')");
        var ids=raw.queryForList("select id::text from md_financial_account order by code",String.class);
        String draft="/api/cash-transfers/draft";
        String data="""
            {"sourceAccountId":"%s","targetAccountId":"%s","billDate":"%s","amount":1}
            """.formatted(ids.getFirst(),ids.getLast(),java.time.LocalDate.now()).trim();
        var receipt=purchasePost(draft,data,201);
        String bill=receipt.path("billNo").asText();
        String edit=data.substring(0,data.length()-1)+",\"billNo\":\""+bill+"\",\"expectedVersion\":0}";
        String lock="/api/document-locks/cashTransfer/"+bill+"/acquire";
        var holder=platform.queryForMap("insert into sys_user(username,display_name,password_hash) select ?,'锁测试',password_hash from sys_user where username=? returning id,session_generation","lock_"+UUID.randomUUID(),owner);
        var scope=UUID.randomUUID();
        try {
            platform.update("insert into sys_session_account_scope(session_token,user_id,account_set_id,scope_token) values(?,?,?::uuid,?)",scope,holder.get("id"),id,UUID.randomUUID());
            for (int v=0;v<3;v++) {
                String path=switch(v) {
                    case 0 -> draft;
                    case 1 -> "/api/cash-transfers/"+bill+"/audit";
                    default -> "/api/cash-transfers/"+bill+"/reverse";
                };
                String body=v==0?edit:"{\"expectedVersion\":"+v+"}";
                raw.update("""
                    insert into doc_edit_lock(document_type,bill_no,holder_user_id,holder_username,holder_display_name,expires_at,holder_generation)
                    values ('cashTransfer',?,?,'other','锁测试',now()+interval '1 hour',?)
                    """,bill,holder.get("id"),holder.get("session_generation"));
                var before=raw.queryForMap("select status,version,amount from cash_transfer");
                var facts=raw.queryForList("select * from cash_transfer_fact order by id");
                Runnable unchanged = () -> {
                    assertThat(raw.queryForMap("select status,version,amount from cash_transfer")).isEqualTo(before);
                    assertThat(raw.queryForList("select * from cash_transfer_fact order by id")).isEqualTo(facts);
                };
                purchasePost(path,body,423);
                unchanged.run();
                raw.update("delete from doc_edit_lock where holder_user_id=?",holder.get("id"));
                for (String invalid : List.of("null","99",v+".9",v+".0","\"1.0\"","\"01\"","\"0"+v+"\"",
                        "true","-1","\"9223372036854775808\"",String.valueOf(v-1))) {
                    purchasePost(path,body.replace(":"+v+"}",":"+invalid+"}"),409);
                    unchanged.run();
                }
                if (v>0) {
                    purchasePost(path,"{}",409);
                    unchanged.run();
                    purchasePost(path+"?expectedVersion="+v,body,409);
                    unchanged.run();
                }
                purchasePost(lock,"{}",200);
                assertThat(purchasePost(path,body,v==0?201:200).path("version").asInt()).isEqualTo(v+1);
                assertThat(raw.queryForObject("select count(*) from doc_edit_lock",Integer.class)).isZero();
            }
            concurrentTransfer(draft,edit.replace("\"expectedVersion\":0","\"expectedVersion\":3"),201);
            concurrentTransfer("/api/cash-transfers/"+bill+"/audit","{\"expectedVersion\":4}",200);
            assertThat(raw.queryForObject("select count(*) from cash_transfer_fact where posting_version=5",Integer.class)).isEqualTo(2);
        } finally {
            platform.update("delete from sys_session_account_scope where session_token=?",scope);
            platform.update("delete from sys_user where id=?",holder.get("id"));
        }
    }

    private void concurrentTransfer(String path,String body,int success) throws Exception {
        var gate=new java.util.concurrent.CyclicBarrier(2);
        try (var pool=java.util.concurrent.Executors.newFixedThreadPool(2)) {
            java.util.concurrent.Callable<Integer> call=()->{
                gate.await(10,java.util.concurrent.TimeUnit.SECONDS);
                return mvc.perform(post(path).session(session).header(HEADER,id).contentType("application/json")
                    .content(body)).andReturn().getResponse().getStatus();
            };
            var results=pool.invokeAll(List.of(call,call),30,java.util.concurrent.TimeUnit.SECONDS);
            assertThat(List.of(results.getFirst().get(),results.getLast().get())).containsExactlyInAnyOrder(success,409);
        }
    }

    @Test void printRoleScope() throws Exception {
        String list="/api/documents/print-templates";
        String config="/api/documents/sales-order/print-template";
        mvc.perform(get(list)).andExpect(status().isUnauthorized());
        String roles="/api/system/print-template-roles";
        mvc.perform(get(roles)).andExpect(status().isUnauthorized());
        openProbe("PRINTROLE");
        String account=id;
        String grant="update sys_user_account_set set role_id=(select id from sys_role where code=?) where account_set_id=?::uuid";
        String permission="system.print_template.manage";
        String toggle="update sys_permission set enabled=? where permission_code=? and role_id=(select id from sys_role where code='ADMIN')";
        var adminEnabled=platform.queryForObject("select enabled from sys_permission where permission_code=? and role_id=(select id from sys_role where code='ADMIN')",Boolean.class,permission);
        platform.update("insert into sys_role(code,name) values ('PRINT_QA','打印管理'),('SALES','销售')");
        try {
            platform.update("insert into sys_permission(role_id,permission_code,enabled) select id,?,true from sys_role where code='PRINT_QA'",permission);
            platform.update(grant,"PRINT_QA",id);
            platform.update("insert into sys_role(code,name,enabled) values ('PRINT_DISABLED','停用',false)");
            for (String endpoint:List.of(roles,list)) {
                mvc.perform(get(endpoint).session(session)).andExpect(status().isOk());
                mvc.perform(get(endpoint).session(session).header(HEADER,UUID.randomUUID())).andExpect(status().isConflict());
            }
            mvc.perform(get(roles).session(session).header(HEADER,id))
                .andExpect(jsonPath("$").value(org.hamcrest.Matchers.not(org.hamcrest.Matchers.hasItem("PRINT_DISABLED"))))
                .andExpect(status().isOk()).andExpect(jsonPath("$").value(org.hamcrest.Matchers.hasItem("SALES")));
            for (String role:List.of("ADMIN","SALES")) {
                var body="""
                    {"templateCode":"QA%s","templateName":"测试","roleCode":"%s","isDefault":true}
                    """.formatted(role,role);
                mvc.perform(put(config).session(session).header(HEADER,id).contentType("application/json").content(body))
                    .andExpect(status().isOk());
            }
            mvc.perform(get(list).session(session).header(HEADER,id)).andExpect(status().isOk())
                .andExpect(content().string(org.hamcrest.Matchers.containsString("QAADMIN")))
                .andExpect(content().string(org.hamcrest.Matchers.containsString("QASALES")));
            platform.update(grant,"SALES",id);
            mvc.perform(get(roles).session(session).header(HEADER,id)).andExpect(status().isForbidden());
            mvc.perform(get(list).session(session).header(HEADER,id)).andExpect(status().isOk())
                .andExpect(content().string(org.hamcrest.Matchers.not(org.hamcrest.Matchers.containsString("QAADMIN"))));
            mvc.perform(get(config).session(session).header(HEADER,id)).andExpect(jsonPath("$.templateCode").value("QASALES"));
            platform.update(grant,"ADMIN",id);
            platform.update(toggle,false,permission);
            mvc.perform(get(roles).session(session).header(HEADER,id)).andExpect(status().isForbidden());
            mvc.perform(get(list).session(session).header(HEADER,id)).andExpect(status().isOk())
                .andExpect(content().string(org.hamcrest.Matchers.not(org.hamcrest.Matchers.containsString("QASALES"))));
            platform.update("update sys_user_account_set set enabled=false where account_set_id=?::uuid",id);
            mvc.perform(get(list).session(session).header(HEADER,id)).andExpect(status().is4xxClientError());
        } finally {
            platform.update(toggle,adminEnabled,permission);
            platform.update(grant,"ADMIN",account);
            platform.update("update sys_user_account_set set enabled=true where account_set_id=?::uuid",account);
            platform.update("delete from sys_permission where role_id=(select id from sys_role where code='PRINT_QA')");
            platform.update("delete from sys_role where code in ('PRINT_QA','SALES','PRINT_DISABLED')");
        }
        openProbe("PRINTOTHER");
        mvc.perform(get(list).session(session).header(HEADER,id)).andExpect(status().isOk())
            .andExpect(content().string(org.hamcrest.Matchers.not(org.hamcrest.Matchers.containsString("QASALES"))));
    }

    private org.springframework.test.web.servlet.ResultActions rename(String code, String target, long version,
            String name, String header) throws Exception {
        var request = patch("/api/system/account-sets/"+code+"/name").session(session)
            .contentType("application/json").content(new com.fasterxml.jackson.databind.ObjectMapper()
                .writeValueAsString(Map.of("expectedAccountSetId",target,"expectedVersion",version,"name",name)));
        if (header != null) request.header(HEADER,header);
        return mvc.perform(request);
    }

    @Test void renameContract() throws Exception {
        String identity = """
            SELECT code,database_name,a.database_id,route_version,c.runtime_username
            FROM sys_account_set a JOIN sys_account_set_db_credential c ON c.account_set_id=a.id
            WHERE a.id=?::uuid
            """;
        var route = platform.queryForMap(identity,id);
        long v=platform.queryForObject("SELECT version FROM sys_account_set WHERE id=?::uuid",Long.class,id);
        String old=platform.queryForObject("SELECT name FROM sys_account_set WHERE id=?::uuid",String.class,id);
        String wrong=UUID.randomUUID().toString();
        rename("FIRST",id,v,"x",null).andExpect(status().isConflict());
        rename("FIRST",id,v,"x",wrong).andExpect(status().isConflict());
        rename("FIRST",wrong,v,"x",id).andExpect(status().isConflict());
        rename("FIRST",id,v,"   ",id).andExpect(status().isBadRequest());
        rename("FIRST",id,v,"名".repeat(201),id).andExpect(status().isBadRequest());
        mvc.perform(get("/api/system/navigation").session(session))
            .andExpect(status().isOk()).andExpect(content().string(org.hamcrest.Matchers.not(org.hamcrest.Matchers.containsString("快捷应用"))));
        String path="/api/system/account-sets";
        try {
            rename("FIRST",id,v,"  新名称 ",id).andExpect(status().isOk())
                .andExpect(jsonPath("$.version").value((int)v+1)).andExpect(jsonPath("$.name").value("新名称"));
            rename("FIRST",id,v,"x",id).andExpect(status().isConflict());
            rename("FIRST",id,v+1," 新名称 ",id).andExpect(status().isOk()).andExpect(jsonPath("$.version").value((int)v+1));
            mvc.perform(get(path+"/manage").session(session)).andExpect(status().isOk())
                .andExpect(jsonPath("$.accountSets[?(@.code=='FIRST')].version").value(org.hamcrest.Matchers.hasItem((int)v+1)));
            mvc.perform(get(path).session(session)).andExpect(jsonPath("$.current.name").value("新名称"))
                .andExpect(jsonPath("$.accountSets[?(@.code=='FIRST')].name").value(org.hamcrest.Matchers.hasItem("新名称")));
            mvc.perform(get("/api/system/session").session(session)).andExpect(jsonPath("$.tenant.name").value("新名称"));
            var choices=mvc.perform(get(path)).andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray();
            boolean seen=false;
            for (var item : new com.fasterxml.jackson.databind.ObjectMapper().readTree(choices).get("accountSets")) {
                assertThat(item.size()).isEqualTo(2);
                if (item.path("code").asText().equals("FIRST")) {
                    seen=true;
                    assertThat(item.path("name").asText()).isEqualTo("新名称");
                }
            }
            assertThat(seen).isTrue();
            assertThat(platform.queryForMap(identity,id)).isEqualTo(route);
            assertThat(platform.queryForList("""
                SELECT before_state->>'displayName' AS old,after_state->>'displayName' AS new
                FROM sys_platform_operation_log WHERE action_code='UPDATE_ACCOUNT_SET_NAME' AND target_id=?::uuid
                """,id)).containsExactly(Map.of("old",old,"new","新名称"));
            org.mockito.Mockito.doThrow(new IllegalStateException("audit unavailable"))
                .when(audit).logPlatform(org.mockito.ArgumentMatchers.any());
            rename("FIRST",id,v+1,"拒绝",id).andExpect(status().is5xxServerError());
            assertThat(platform.queryForMap("SELECT name,version FROM sys_account_set WHERE id=?::uuid",id))
                .containsEntry("name","新名称").containsEntry("version",v+1);
        } finally { platform.update("UPDATE sys_account_set SET name=? WHERE id=?::uuid",old,id); }
    }

    @Test void renameTargetGuards() throws Exception {
        var target=NativeFixture.create(lifecycle,platform,owner,"RNTEST");
        String other=target.get("id").toString();
        long v=((Number)target.get("version")).longValue();
        String grant="UPDATE sys_user_account_set SET enabled=? WHERE account_set_id=?::uuid";
        platform.update(grant,false,other);
        try { rename("RNTEST",other,v,"x",id).andExpect(status().isForbidden()); }
        finally { platform.update(grant,true,other); }
        var job=UUID.randomUUID();
        platform.update("INSERT INTO sys_account_set_job(id,request_id,account_set_id,job_type,phase) VALUES (?,?,?::uuid,'BACKUP','PENDING')",
            job,job.toString(),other);
        try {
            rename("RNTEST",other,v,"x",id).andExpect(status().isConflict());
            platform.update("UPDATE sys_account_set_job SET status='RUNNING' WHERE id=?",job);
            rename("RNTEST",other,v,"x",id).andExpect(status().isConflict());
        } finally { platform.update("DELETE FROM sys_account_set_job WHERE id=?",job); }
        platform.update("UPDATE sys_account_set SET status='FAILED',enabled=false WHERE id=?::uuid",other);
        rename("RNTEST",other,v,"x",id).andExpect(status().isConflict());
        platform.update("UPDATE sys_account_set SET status='DISABLED' WHERE id=?::uuid",other);
        rename("RNTEST",other,v,"x",id).andExpect(status().isOk());
        var roles="UPDATE sys_user_account_set SET role_id=(SELECT id FROM sys_role WHERE code=?) WHERE account_set_id=?::uuid AND user_id=(SELECT id FROM sys_user WHERE username=?)";
        platform.update(roles,"WAREHOUSE",id,owner);
        try {
            rename("RNTEST",other,v+1,"y",id).andExpect(status().isForbidden());
            mvc.perform(post("/api/system/account-sets/current/repair-locked-initialization").session(session)
                .header(HEADER,id).contentType("application/json").content("{}")).andExpect(status().isForbidden());
        } finally { platform.update(roles,"ADMIN",id,owner); }
    }

    @Test void wrongAndAbsentAccount() throws Exception {
        var path="/api/sales-outs/X/audit";
        mvc.perform(post(path).session(session).header(HEADER,UUID.randomUUID())).andExpect(status().isConflict())
            .andExpect(header().string("X-Account-Conflict","true"));
        mvc.perform(post(path).session(session)).andExpect(status().isConflict());
    }

    @Test void sanitizedErrors() throws Exception {
        mvc.perform(get("/api/missing-path").session(session)).andExpect(status().isNotFound())
            .andExpect(content().json("{\"status\":404,\"message\":\"资源不存在\"}",true));
        mvc.perform(get("/api/test-failure").session(session)).andExpect(status().isInternalServerError())
            .andExpect(content().json("{\"status\":500,\"message\":\"服务暂时不可用\"}",true));
    }

    @Test void backupRequiresExplicitTarget() throws Exception {
        mvc.perform(post("/api/system/account-sets/current/backups").session(session).header(HEADER,id)
            .contentType("application/json").content("{}")).andExpect(status().isBadRequest());
        mvc.perform(get("/api/system/session").session(session)).andExpect(status().isOk())
            .andExpect(jsonPath("$.platformRoleCode").value("ADMIN")).andExpect(jsonPath("$.isPlatformAdmin").value(true));
    }

    @Test void platformAuthorization() throws Exception {
        var sql="UPDATE sys_user_role SET role_id=(SELECT id FROM sys_role WHERE code=?) WHERE user_id=(SELECT id FROM sys_user WHERE username=?)";
        try {
            platform.update(sql,"WAREHOUSE",owner);
            rename("FIRST",id,0,"x",id).andExpect(status().isForbidden());
            mvc.perform(get("/api/system/backup-location").session(session)).andExpect(status().isForbidden());
        } finally { platform.update(sql,"ADMIN",owner); }
    }

    @Test void catalogAndLifecycleLogs() throws Exception {
        var catalog=mvc.perform(get("/api/system/role-permissions").session(session)).andExpect(status().isOk())
            .andReturn().getResponse().getContentAsString(java.nio.charset.StandardCharsets.UTF_8);
        assertThat(catalog).contains("finance.cash_transfer.audit").doesNotContain("应收应付");
        var logs=mvc.perform(get("/api/system/operation-logs?scope=platform").session(session)).andExpect(status().isOk())
            .andReturn().getResponse().getContentAsString(java.nio.charset.StandardCharsets.UTF_8);
        assertThat(logs).contains("CREATE_ACCOUNT_SET","FIRST",owner);
    }

    @Test void disableEnableClearsLocksAndConflicts() throws Exception {
        var row=NativeFixture.create(lifecycle,platform,owner,"XREV");
        try {
            TenantContext.setTenant(row);
            tenant.update("""
                INSERT INTO doc_edit_lock(document_type,bill_no,holder_user_id,holder_username,holder_display_name,expires_at)
                VALUES ('salesOut','X',gen_random_uuid(),'x','x',now()+interval '1 hour')
                """);
        } finally { TenantContext.clear(); }
        var path="/api/system/account-sets/XREV/enabled";
        var job=UUID.randomUUID();
        platform.update("""
            INSERT INTO sys_account_set_job(id,request_id,account_set_id,job_type,phase)
            VALUES (?,?,?::uuid,'BACKUP','PENDING')
            """,job,job.toString(),row.get("id"));
        try {
            mvc.perform(patch(path).session(session).contentType("application/json").content("{\"enabled\":false}"))
                .andExpect(status().isConflict());
        } finally { platform.update("DELETE FROM sys_account_set_job WHERE id=?",job); }
        mvc.perform(patch("/api/system/account-sets/MISSING/enabled").session(session)
            .contentType("application/json").content("{\"enabled\":true}")).andExpect(status().isNotFound());
        for (boolean enabled : new boolean[]{false,true}) {
            mvc.perform(patch(path).session(session).contentType("application/json").content("{\"enabled\":"+enabled+"}")).andExpect(status().isOk());
        }
        mvc.perform(patch(path).session(session).contentType("application/json").content("{\"enabled\":true}"))
            .andExpect(status().isConflict());
        try {
            TenantContext.setTenant(platform.queryForMap(AccountSetView.SELECT+" FROM sys_account_set a WHERE code='XREV'"));
            assertThat(tenant.queryForObject("SELECT count(*) FROM doc_edit_lock",Integer.class)).isZero();
        } finally { TenantContext.clear(); }
    }

    @Test void legacyFxHttpGuards() throws Exception {
        String receiptBody,returnBody;
        var fxAccount=NativeFixture.create(lifecycle,platform,owner,"FXTEST");
        var fxId=fxAccount.get("id").toString();
        var login=new com.fasterxml.jackson.databind.ObjectMapper().writeValueAsString(Map.of(
            "username",owner,"password",System.getenv("JDY_BOOTSTRAP_PASSWORD"),"accountSetCode","FXTEST"));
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

    private com.fasterxml.jackson.databind.JsonNode purchasePost(String path,String body,int expected) throws Exception {
        var response=mvc.perform(post(path).session(session).header(HEADER,id).contentType("application/json")
            .content(body)).andReturn().getResponse();
        assertThat(response.getStatus()).as("%s %s",path,new com.fasterxml.jackson.databind.ObjectMapper().readTree(response.getContentAsByteArray()).path("message").asText()).isEqualTo(expected);
        return new com.fasterxml.jackson.databind.ObjectMapper().readTree(response.getContentAsByteArray());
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
            com.jdy.erp.shared.application.OperationLogCommand cmd=invocation.getArgument(0);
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
            .withPropertyValues("JDY_MAINTENANCE_DB_USERNAME=","JDY_MAINTENANCE_DB_PASSWORD=")
            .withUserConfiguration(MaintenanceChannel.class)
            .run(app -> assertThat(app.getStartupFailure()).hasRootCauseMessage("缺少运维凭据"));
    }

    private static final String PRICE_BODY = """
        {"unitPrice":"1.123456","taxIncluded":true,"taxRate":"13","reason":"首价","requestId":"%s"}
        """;

    private void partnerWrite(MockHttpSession user,String account,String path,String body,int expected) throws Exception {
        var req=path.endsWith("/mappings")||path.contains("/adjustments/")?post(path):path.contains("/prices/")?put(path):patch(path);
        mvc.perform(req.session(user).header(HEADER,account).contentType("application/json").content(body))
            .andExpect(status().is(expected));
    }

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
            """,UUID.class,login,new com.jdy.erp.system.security.PasswordHashService().encode(password));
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
            System.getenv("JDY_DB_URL").replace("erp_platform",target.get("databaseName").toString()),
            System.getenv("JDY_MAINTENANCE_DB_USERNAME"),System.getenv("JDY_MAINTENANCE_DB_PASSWORD")));
        var account=target.get("id").toString();
        var body=new com.fasterxml.jackson.databind.ObjectMapper().writeValueAsString(Map.of(
            "username",owner,"password",System.getenv("JDY_BOOTSTRAP_PASSWORD"),"accountSetCode","PRICE1"));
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
        mvc.perform(delete("/api/master-data/product/CP-001").session(user).header(HEADER,account)).andExpect(status().isConflict());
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

    private void legacyPartnerData(org.springframework.jdbc.core.JdbcTemplate raw,String toggle) throws Exception {
        raw.update("""
            INSERT INTO sales_order(bill_no,customer_id,bill_date,currency,total_amount)
            SELECT c,id,current_date,c,12.34 FROM (SELECT id FROM md_customer LIMIT 1) p
            CROSS JOIN unnest(array['CNY','USD']) c
            """);
        raw.update("""
            INSERT INTO sales_quote(bill_no,customer_id,bill_date,valid_until,total_amount)
            SELECT 'QUOTE',id,current_date,current_date,12.34 FROM md_customer LIMIT 1
            """);
        raw.update("""
            INSERT INTO sales_out(bill_no,customer_id,bill_date,currency,total_amount)
            SELECT 'OLD-USD',id,current_date,'USD',12.34 FROM md_customer LIMIT 1
            """);
        var ownerId=raw.queryForObject("SELECT id FROM md_customer LIMIT 1",UUID.class);
        var items=raw.queryForList("SELECT id FROM md_product ORDER BY id LIMIT 2",UUID.class);
        String insert="INSERT INTO md_product_partner_code(partner_type,customer_id,product_id,partner_product_code,enabled) VALUES('CUSTOMER',?,?,?,?)";
        raw.update(insert,ownerId,items.getFirst(),"　a 0-1/ ",true);
        for (int i=0;i<3;i++) {
            String code=i==2?"　 ":"A 0-1/";
            raw.update(insert,ownerId,items.get(i%2),code,i!=2);
            mvc.perform(patch(toggle).session(session).contentType("application/json").content("{\"enabled\":true}"))
                .andExpect(status().isConflict());
            assertThat(platform.queryForObject("SELECT migration_version FROM sys_account_set WHERE code='BOMUP' AND status='DISABLED'",String.class)).isEqualTo("4");
            assertThat(raw.queryForObject("SELECT count(*) FROM flyway_schema_history WHERE version='5'",Integer.class)).isZero();
            raw.update("DELETE FROM md_product_partner_code WHERE partner_product_code=?",code);
        }
    }

    @Test void purchaseLegacyIsolationAndCleanup() throws Exception {
        var target=NativeFixture.create(lifecycle,platform,owner,"PURFIX");
        var raw=new org.springframework.jdbc.core.JdbcTemplate(new org.springframework.jdbc.datasource.DriverManagerDataSource(
            System.getenv("JDY_DB_URL").replace("erp_platform",target.get("databaseName").toString()),
            System.getenv("JDY_MAINTENANCE_DB_USERNAME"),System.getenv("JDY_MAINTENANCE_DB_PASSWORD")));
        var account=target.get("id").toString();
        var json=new com.fasterxml.jackson.databind.ObjectMapper();
        var secret=System.getenv("JDY_BOOTSTRAP_PASSWORD");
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

    @Test void importSecurityAndDisabledUpgrade() throws Exception {
        var target = NativeFixture.create(lifecycle,platform,owner,"BOMUP");
        var name = target.get("databaseName").toString();
        var targetId = target.get("id").toString();
        String toggle="/api/system/account-sets/BOMUP/enabled";
        mvc.perform(patch(toggle).session(session).contentType("application/json").content("{\"enabled\":false}"))
            .andExpect(status().isOk());
        var raw = new org.springframework.jdbc.core.JdbcTemplate(new org.springframework.jdbc.datasource.DriverManagerDataSource(
            System.getenv("JDY_DB_URL").replace("erp_platform",name),System.getenv("JDY_MAINTENANCE_DB_USERNAME"),
            System.getenv("JDY_MAINTENANCE_DB_PASSWORD")));
        var identity=raw.queryForMap("SELECT * FROM tenant_runtime_state");
        var runtime=name+"_rt";
        assertThat(name).matches("erp_t_[0-9a-f]{32}");
        var grants=new org.springframework.core.io.ClassPathResource("db/tenant-grants.sql")
            .getContentAsString(java.nio.charset.StandardCharsets.UTF_8)
            .replace(":\"runtime\"",runtime).replace(":\"db\"",name);
        for (String version:List.of("1","2","4","5","6","3")) {
            var old=org.flywaydb.core.Flyway.configure().dataSource(raw.getDataSource())
                .locations("classpath:db/tenant/migration").target(version.equals("3") ? "2" : version).cleanDisabled(false).load();
            old.clean();
            old.migrate();
            if (version.equals("3")) {
                raw.update("""
                    INSERT INTO md_product(code,name,unit,product_category_id,unit_id,audit_status,oe_no)
                    SELECT 'FIT-OLD',name,unit,product_category_id,unit_id,'AUDITED','OLD-1'
                    FROM md_product WHERE code='CP-001'
                    """);
                org.flywaydb.core.Flyway.configure().dataSource(raw.getDataSource())
                    .locations("classpath:db/tenant/migration").target("3").load().migrate();
            }
            raw.update("INSERT INTO tenant_runtime_state(account_set_id,database_id,account_set_code) VALUES (?,?,'BOMUP')",
                identity.get("account_set_id"),identity.get("database_id"));
            if (version.equals("3")) {
                raw.update("""
                    insert into inv_stock_txn(txn_type,product_id,warehouse_id,qty_delta,source_bill_type,source_bill_id,trace_quality,amount)
                    select 'S1',p.id,w.id,1,kind,gen_random_uuid(),'TEST',0
                    from (select id from md_product limit 1) p,(select id from md_warehouse limit 1) w,
                        unnest(array['PURCHASE_IN','PRODUCTION_COMPLETION']) kind
                    """);
            }
            // The historical tenant fixture predates the scoped V8 reset function.
            raw.execute(grants.lines().filter(line -> !line.contains("reset_opening_postings"))
                .collect(java.util.stream.Collectors.joining("\n")));
            raw.execute("ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM "+runtime);
            if (version.equals("3") || version.equals("4") || version.equals("5") || version.equals("6")) {
                raw.update("DELETE FROM md_product_oe WHERE product_id=(SELECT id FROM md_product WHERE code='CP-001')");
                raw.update("UPDATE md_product SET oe_no='００ab-12 / 3.4' WHERE code='CP-001'");
                raw.update("INSERT INTO md_product_oe(product_id,oe_no,is_primary) SELECT id,oe_no,true FROM md_product WHERE code='CP-001'");
            }
            else raw.update("UPDATE md_product SET oe_no='００ab-12 / 3.4' WHERE code='CP-001'");
            platform.update("UPDATE sys_account_set SET migration_version=? WHERE code='BOMUP'",version);
            lifecycle.afterSingletonsInstantiated();
            assertThat(raw.queryForObject("select count(*) from flyway_schema_history where version='7'",Integer.class)).isZero();
            if (version.equals("4")) legacyPartnerData(raw,toggle);
            if (version.equals("6")) {
                raw.update("insert into prod_bom(code,product_id) select 'PR-BOM',id from md_product where code='CP-001'");
                raw.update("""
                    insert into production_plan(bill_no,bom_id,product_id,warehouse_id,planned_qty)
                    select 'PP-UP',b.id,b.product_id,w.id,1 from prod_bom b,md_warehouse w
                    where b.code='PR-BOM' and w.code='CK-001'
                    """);
                raw.update("""
                    insert into purchase_requisition(bill_no,source_plan_id,source_plan_no)
                    select n,id,bill_no from production_plan cross join unnest(array['R1','R2']) n
                    """);
                raw.update("""
                    insert into purchase_requisition_line(requisition_id,line_no,source_plan_id,source_plan_no,product_id,qty)
                    select r.id,1,p.id,p.bill_no,p.product_id,1 from purchase_requisition r join production_plan p on p.id=r.source_plan_id
                    where r.bill_no='R1'
                    """);
                mvc.perform(patch(toggle).session(session).contentType("application/json").content("{\"enabled\":true}"))
                    .andExpect(status().isConflict());
                assertThat(raw.queryForObject("select count(*) from flyway_schema_history where version='7'",Integer.class)).isZero();
                assertThat(raw.queryForObject("select count(*) from information_schema.columns where table_name='purchase_requisition' and column_name='source_type'",Integer.class)).isZero();
                raw.update("delete from purchase_requisition where bill_no='R2'");
            }
            String collision=version.equals("6")?"purchase_requisition source_type":version.equals("5")?"md_import_batch partner_price_plan":version.equals("4")?"md_product_partner_code is_default":"md_import_batch fitment_plan";
            raw.execute("ALTER TABLE "+collision.replace(" "," ADD COLUMN ")+" int");
            mvc.perform(patch(toggle).session(session).contentType("application/json").content("{\"enabled\":true}"))
                .andExpect(status().isConflict());
            assertThat(platform.queryForObject("select status from sys_account_set where code='BOMUP'",String.class)).isEqualTo("DISABLED");
            raw.execute("ALTER TABLE "+collision.replace(" "," DROP COLUMN "));
            var barrier = new java.util.concurrent.CyclicBarrier(2);
            try (var executor = java.util.concurrent.Executors.newFixedThreadPool(2)) {
                java.util.concurrent.Callable<Integer> enable = () -> {
                    barrier.await(10,java.util.concurrent.TimeUnit.SECONDS);
                    return mvc.perform(patch(toggle).session(session).contentType("application/json").content("{\"enabled\":true}"))
                        .andReturn().getResponse().getStatus();
                };
                var a=executor.submit(enable);
                var b=executor.submit(enable);
                assertThat(List.of(a.get(),b.get())).containsExactlyInAnyOrder(200,409);
            }
            assertThat(platform.queryForObject("select migration_version from sys_account_set where code='BOMUP' and enabled and status='READY'",String.class)).isEqualTo("8");
            assertThat(raw.queryForObject("select count(*) from flyway_schema_history where version='2' and success",Integer.class)).isOne();
            assertThat(raw.queryForObject("SELECT oe_no FROM md_product_oe WHERE is_primary AND oe_no_norm='00AB1234'",String.class)).isEqualTo("００ab-12 / 3.4");
            if (version.equals("6")) {
                assertThat(raw.queryForObject("select source_type from purchase_requisition where bill_no='R1'",String.class)).isEqualTo("PRODUCTION_PLAN");
                assertThat(raw.queryForObject("select has_table_privilege(?, 'purchase_order_line','UPDATE') and not has_table_privilege(?,'sys_operation_log','TRUNCATE')",Boolean.class,runtime,runtime)).isTrue();
            }
            for (String table:List.of("md_import_batch","md_product_oe","md_vehicle_model","md_product_vehicle","md_product_partner_code","md_product_partner_price","md_partner_price_audit")) {
                for (String perm:List.of("SELECT","INSERT","UPDATE","DELETE","TRUNCATE","REFERENCES","TRIGGER")) {
                    assertThat(raw.queryForObject("SELECT has_table_privilege(?,?,?)",Boolean.class,runtime,table,perm))
                        .isEqualTo(List.of("SELECT","INSERT","UPDATE","DELETE").contains(perm) || table.equals("md_import_batch") && perm.equals("TRUNCATE"));
                }
            }
            if (version.equals("4")) {
                assertThatThrownBy(()->raw.update("""
                    INSERT INTO sales_out(bill_no,customer_id,bill_date,currency,red_source_bill_id)
                    SELECT 'RED',customer_id,current_date,currency,id FROM sales_out WHERE bill_no='OLD-USD'
                    """)).hasMessageContaining("来源单缺少历史汇率证据");
                assertThat(raw.queryForObject("SELECT partner_code_norm FROM md_product_partner_code WHERE enabled AND NOT is_default",String.class)).isEqualTo("A 0-1/");
                assertThat(raw.queryForObject("SELECT count(*) FROM sales_order WHERE currency='CNY' AND fx_status='KNOWN' AND base_amount=12.34 AND exchange_rate=1",Integer.class)).isOne();
                assertThat(raw.queryForObject("SELECT count(*) FROM sales_order WHERE currency='USD' AND fx_status='LEGACY_UNKNOWN' AND base_amount IS NULL AND exchange_rate IS NULL",Integer.class)).isOne();
                assertThat(raw.queryForObject("SELECT count(*) FROM sales_quote WHERE currency_code IS NULL AND fx_status='LEGACY_UNKNOWN' AND base_amount IS NULL",Integer.class)).isOne();
            }
            if (!version.equals("3")) mvc.perform(patch(toggle).session(session).contentType("application/json")
                .content("{\"enabled\":false}")).andExpect(status().isOk());
        }
        assertThat(raw.queryForObject("select pg_get_constraintdef(oid) from pg_constraint where conname='ck_md_import_batch_type'",String.class)).contains("productVehicle","productOe","bomUpgrade","'bom'");
        raw.update("update md_product set is_produce=true,default_warehouse_id=w.id,default_warehouse_code=w.code from md_warehouse w where w.code='CK-001'");
        var body=new com.fasterxml.jackson.databind.ObjectMapper().writeValueAsString(Map.of(
            "username",owner,"password",System.getenv("JDY_BOOTSTRAP_PASSWORD"),"accountSetCode","BOMUP"));
        var other=(MockHttpSession)mvc.perform(post("/api/system/login").contentType("application/json").content(body))
            .andExpect(status().isOk()).andReturn().getRequest().getSession(false);
        assertThat(raw.queryForObject("select count(*) from inv_stock_txn where trace_quality='TEST'",Integer.class)).isEqualTo(2);
        mvc.perform(post("/api/system/account-sets/current/initialize").session(other).header(HEADER,targetId)
            .contentType("application/json").content(new com.fasterxml.jackson.databind.ObjectMapper().writeValueAsString(
                Map.of("expectedAccountSetId",targetId,"clearBusinessData",true)))).andExpect(status().isOk());
        assertThat(raw.queryForObject("select count(*) from inv_stock_txn",Integer.class)).isZero();
        assertThat(raw.queryForList("""
            SELECT conrelid::regclass::text FROM pg_constraint
            WHERE confrelid='md_product'::regclass AND confdeltype='c'
            """,String.class)).containsExactlyInAnyOrder("md_product_vehicle","md_product_oe");
        assertThat(raw.queryForObject("SELECT count(*) FROM md_product_oe WHERE oe_no='OLD-1'",Integer.class)).isOne();
        String legacy="/api/master-data/product/FIT-OLD";
        mvc.perform(post(legacy+"/reverse").session(other).header(HEADER,targetId)).andExpect(status().isOk());
        mvc.perform(delete(legacy).session(other).header(HEADER,targetId)).andExpect(status().isOk());
        assertThat(raw.queryForObject("SELECT count(*) FROM md_product_oe WHERE oe_no='OLD-1'",Integer.class)).isZero();
        String fit="/api/master-data/fitment/products/"+raw.queryForObject("select id from md_product where code='CP-001'",UUID.class);
        mvc.perform(get(fit)).andExpect(status().isUnauthorized());
        mvc.perform(get(fit).session(other)).andExpect(status().isConflict()).andExpect(header().string("X-Account-Conflict","true"));
        mvc.perform(get(fit).session(other).header(HEADER,id)).andExpect(status().isConflict());
        mvc.perform(get(fit).session(other).header(HEADER,targetId)).andExpect(status().isOk())
            .andExpect(jsonPath("$.oes[0].oeNo").value("００ab-12 / 3.4"));
        assertThat(platform.queryForObject("select count(*) from sys_permission_catalog where permission_code like 'master.fitment.%' and enabled",Integer.class)).isEqualTo(2);
        raw.update("update md_product set enabled=true where code='CP-001'");
        {
            String api="/api/master-data/customer-material-prices";
            mvc.perform(get(api+"/mappings").session(other)).andExpect(status().isConflict());
            mvc.perform(get(api+"/mappings").session(other).header(HEADER,id)).andExpect(status().isConflict());
            var product=raw.queryForObject("select id from md_product where code='CP-001'",UUID.class);
            var customer=raw.queryForObject("select id from md_customer where enabled limit 1",UUID.class);
            raw.update("UPDATE md_customer SET audit_status='AUDITED' WHERE id=?",customer);
            raw.update("UPDATE md_product SET audit_status='AUDITED' WHERE id=?",product);
            var mapping=mvc.perform(post(api+"/mappings").session(other).header(HEADER,targetId).contentType("application/json")
                .content("""
                    {"partnerId":"%s","productId":"%s","partnerProductCode":"S1-01"}
                    """.formatted(customer,product))).andExpect(status().isOk()).andReturn().getResponse().getContentAsString().replace("\"","");
            String price="""
                {"unitPrice":"1.123456","taxRate":13,"taxIncluded":true,"reason":"首价","requestId":"%s"}
                """.formatted(UUID.randomUUID());
            String path=api+"/mappings/"+mapping+"/prices/USD";
            for(int i=0;i<2;i++) mvc.perform(put(path).session(other).header(HEADER,targetId).contentType("application/json").content(price))
                .andExpect(status().isOk());
            mvc.perform(put(path.replace("customer","supplier")).session(other).header(HEADER,targetId).contentType("application/json").content(price))
                .andExpect(status().isNotFound());
            mvc.perform(get(api+"/audit?mappingId="+mapping).session(other).header(HEADER,targetId))
                .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(1));
            mvc.perform(patch(api+"/mappings/"+mapping).session(other).header(HEADER,targetId).contentType("application/json")
                .content("{\"productId\":null,\"expectedVersion\":0}")).andExpect(status().isBadRequest());
            for(String sql:List.of("UPDATE md_partner_price_audit SET reason='x'","DELETE FROM md_partner_price_audit"))
                org.assertj.core.api.Assertions.assertThatThrownBy(()->raw.update(sql)).hasMessageContaining("只允许追加");
        }
        String data="""
            {"expectedVersion":0,"vehicles":[{"nameZh":"凯美瑞","nameEn":"Camry","createModel":true}],
             "oes":[{"oeNo":"00-A"},{"oeNo":"00-B","sortNo":1}]}
            """;
        mvc.perform(put(fit).session(other).header(HEADER,targetId).contentType("application/json").content(data))
            .andExpect(status().isOk()).andExpect(jsonPath("$.version").value(1))
            .andExpect(jsonPath("$.oes[0].primary").value(true));
        mvc.perform(put(fit).session(other).header(HEADER,targetId).contentType("application/json").content(data))
            .andExpect(status().isConflict());
        String patchUrl="/api/master-data/product/CP-001";
        String promote="{\"version\":1,\"changes\":{\"oeNo\":\"００Ｂ\"}}";
        String grant="UPDATE sys_permission SET enabled=? WHERE permission_code='master.fitment.manage' AND role_id=(SELECT id FROM sys_role WHERE code='ADMIN')";
        try {
            platform.update(grant,false);
            mvc.perform(put(fit).session(other).header(HEADER,targetId).contentType("application/json").content(data))
                .andExpect(status().isForbidden());
            mvc.perform(patch(patchUrl).session(other).header(HEADER,targetId).contentType("application/json").content(promote))
                .andExpect(status().isForbidden());
            mvc.perform(post("/api/master-data/product").session(other).header(HEADER,targetId).contentType("application/json")
                .content("{\"oeNo\":null}")).andExpect(status().isForbidden());
        } finally { platform.update(grant,true); }
        mvc.perform(patch(patchUrl).session(other).header(HEADER,targetId).contentType("application/json").content(promote))
            .andExpect(status().isOk());
        assertThat(raw.queryForObject("SELECT oe_no FROM md_product WHERE code='CP-001' AND version=2",String.class)).isEqualTo("００Ｂ");
        assertThat(raw.queryForObject("SELECT count(*) FROM sys_operation_log WHERE action_code='UPDATE_FITMENT' AND operated_by IS NOT NULL AND account_set_id=?::uuid",Integer.class,targetId)).isEqualTo(2);
        raw.update("UPDATE md_product SET enabled=false WHERE code='CP-001'");
        mvc.perform(put(fit).session(other).header(HEADER,targetId).contentType("application/json")
            .content("{\"expectedVersion\":2,\"oes\":[]}")).andExpect(status().isConflict());
        raw.update("UPDATE md_product SET enabled=true WHERE code='CP-001'");
        String models="/api/master-data/fitment/models";
        String targetModel=mvc.perform(post(models).session(other).header(HEADER,targetId).contentType("application/json")
            .content("{\"nameZh\":\"新车型\",\"nameEn\":\"New Car\",\"aliases\":[\"alias\"]}"))
            .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        var mapper=new com.fasterxml.jackson.databind.ObjectMapper();
        var merge=mapper.createObjectNode();
        merge.put("target",mapper.readTree(targetModel).get("id").asText());
        merge.put("source",raw.queryForObject("select id::text from md_vehicle_model where name_en='Camry'",String.class));
        merge.put("sourceVersion",0).put("targetVersion",0);
        raw.update("""
            INSERT INTO md_product_vehicle(product_id,model_id,name_zh,name_en)
            SELECT p.id,m.id,m.name_zh,m.name_en FROM md_product p,md_vehicle_model m
            WHERE p.code='CP-001' AND m.name_en='New Car'
            """);
        var plan=mvc.perform(post(models+"/merge-preview").session(other).header(HEADER,targetId).contentType("application/json")
            .content(merge.toString())).andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        assertThat(mapper.readTree(plan).path("duplicates").asInt()).isEqualTo(1);
        merge.put("confirmation",mapper.readTree(plan).get("confirmation").asText());
        raw.update("UPDATE md_product SET enabled=false WHERE code='CP-001'");
        mvc.perform(post(models+"/merge").session(other).header(HEADER,targetId).contentType("application/json")
            .content(merge.toString())).andExpect(status().isConflict());
        raw.update("UPDATE md_product SET enabled=true,version=version+1 WHERE code='CP-001'");
        mvc.perform(post(models+"/merge").session(other).header(HEADER,targetId).contentType("application/json")
            .content(merge.toString())).andExpect(status().isConflict());
        assertThat(raw.queryForObject("SELECT count(*) FROM md_product_vehicle",Integer.class)).isEqualTo(2);
        assertThat(raw.queryForObject("SELECT count(*) FROM md_vehicle_model WHERE enabled AND version=0",Integer.class)).isEqualTo(2);
        plan=mvc.perform(post(models+"/merge-preview").session(other).header(HEADER,targetId).contentType("application/json")
            .content(merge.toString())).andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        merge.put("confirmation",mapper.readTree(plan).get("confirmation").asText());
        mvc.perform(post(models+"/merge").session(other).header(HEADER,targetId).contentType("application/json")
            .content(merge.toString())).andExpect(status().isOk());
        assertThat(raw.queryForObject("SELECT name_en FROM md_product_vehicle WHERE is_primary",String.class)).isEqualTo("New Car");
        mvc.perform(get(models).param("q","camry").session(other).header(HEADER,targetId)).andExpect(status().isOk())
            .andExpect(jsonPath("$[0].nameEn").value("New Car"));
        assertThat(raw.queryForObject("SELECT count(*) FROM md_product_vehicle",Integer.class)).isEqualTo(1);
        assertThat(raw.queryForObject("SELECT version FROM md_product WHERE code='CP-001'",Long.class)).isEqualTo(4L);
        mvc.perform(get("/api/master-data/fitment/details").param("ids",fit.substring(fit.lastIndexOf('/')+1))
            .session(other).header(HEADER,targetId)).andExpect(status().isOk());
        mvc.perform(get("/api/master-data/fitment/products").param("q","alias").session(other).header(HEADER,targetId))
            .andExpect(status().isOk()).andExpect(jsonPath("$[0].code").value("CP-001"));
        String list="/api/lists/product-master-list";
        for (String term : java.util.List.of("新车型","new car","alias","00B","00 B","Camry")) {
            mvc.perform(get(list).param("keyword",term).session(other).header(HEADER,targetId))
                .andExpect(status().isOk()).andExpect(jsonPath("$.rows[?(@.code=='CP-001')].oeNo").value(
                    org.hamcrest.Matchers.hasItem("００Ｂ")));
        }
        mvc.perform(get(list).param("keyword","---///").session(other).header(HEADER,targetId))
            .andExpect(status().isOk()).andExpect(jsonPath("$.total").value(0));
        var csv=mvc.perform(get(list+"/export.csv").param("keyword","alias").session(other).header(HEADER,targetId))
            .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        assertThat(csv).contains("CP-001").doesNotContain("vehicleSummary","oeSummary","新车型");
        mvc.perform(get(list).param("keyword","CP-001").session(other).header(HEADER,targetId))
            .andExpect(status().isOk()).andExpect(jsonPath("$.rows[0].closeStatusLabel").value("未关闭"))
            .andExpect(jsonPath("$.rows[0].frozenStatusLabel").value("未冻结"))
            .andExpect(jsonPath("$.rows[0].voidStatus").value("未作废"))
            .andExpect(jsonPath("$.rows[0].vehicleSummary").value("新车型"));
        verifyFitmentSearch(other,targetId,grant,list);
        var permission=org.mockito.Mockito.mock(com.jdy.erp.system.security.CurrentPermissionService.class);
        org.mockito.Mockito.when(permission.hasPermission("master.fitment.read")).thenReturn(true);
        var fixtures=raw.queryForList("""
            INSERT INTO md_product(code,name,unit,product_category_id,unit_id)
            SELECT 'FIT-SQL-'||n,p.name,p.unit,p.product_category_id,p.unit_id
            FROM md_product p CROSS JOIN generate_series(1,199) n WHERE p.code='CP-001' RETURNING id::text
            """,String.class);
        raw.update("""
            INSERT INTO md_product_vehicle(product_id,name_zh,is_primary)
            SELECT unnest(?::uuid[]),'新车型',true
            """,(Object)fixtures.toArray(String[]::new));
        for (int size : new int[]{1,20,200}) {
            var jdbc=org.mockito.Mockito.spy(new com.jdy.erp.system.tenant.TenantJdbc(raw.getDataSource()));
            var ids=new java.util.ArrayList<String>();
            ids.add(fit.substring(fit.lastIndexOf('/')+1));
            ids.addAll(fixtures.subList(0,size-1));
            var dataSet=new com.jdy.erp.masterdata.application.FitmentReads(jdbc,permission).summaries(ids,false);
            assertThat(dataSet).hasSize(size);
            assertThat(dataSet.get(ids.getFirst())).containsEntry("vehicleSummary","新车型");
            org.mockito.Mockito.verify(jdbc,org.mockito.Mockito.times(2)).queryForList(
                org.mockito.ArgumentMatchers.contains("ANY(?::uuid[]) GROUP BY product_id"),org.mockito.ArgumentMatchers.any(Object[].class));
        }
        raw.update("UPDATE md_product SET enabled=true WHERE code LIKE 'FIT-SQL-%'");
        String api="/api/master-data/import/";
        class Harness {
            final Map<List<String>,org.springframework.mock.web.MockMultipartFile> files=new HashMap<>();
            org.springframework.mock.web.MockMultipartFile book(String type,String... lines) throws Exception {
                try (var stream=getClass().getResourceAsStream("/master-data-import/"+type+".xlsx");
                     var workbook=new org.apache.poi.xssf.usermodel.XSSFWorkbook(stream);
                     var out=new java.io.ByteArrayOutputStream()) {
                    var sheet=workbook.getSheet("导入数据");
                    int i=2;
                    for (var line:lines) {
                        var row=sheet.createRow(i++);
                        int j=0;
                        for (var value:line.split("\\|",-1)) {
                            var cell=row.createCell(j++);
                            if (value.equals("#formula")) cell.setCellFormula("1+1");
                            else if (value.equals("#number")) cell.setCellValue(123);
                            else cell.setCellValue(value);
                        }
                    }
                    workbook.write(out);
                    return new org.springframework.mock.web.MockMultipartFile("file","test.xlsx","application/octet-stream",out.toByteArray());
                }
            }
            String preview(String type,String mode,boolean ok,String... lines) throws Exception {
                var key=List.of(type,String.join("\n",lines));
                if (!files.containsKey(key)) files.put(key,book(type,lines));
                var response=mvc.perform(multipart(api+"jobs/"+type+"/preview").file(files.get(key))
                    .param("mode",mode).session(other).header(HEADER,targetId))
                    .andExpect(status().isCreated()).andExpect(jsonPath("$.canConfirm").value(ok)).andReturn().getResponse();
                return api+"jobs/"+new com.fasterxml.jackson.databind.ObjectMapper().readTree(response.getContentAsByteArray()).get("id").asText();
            }
        }
        var h=new Harness();
        String oe="productOe",car="productVehicle",a="FIT-SQL-1",b="FIT-SQL-2";
        raw.update("UPDATE md_product SET code=? WHERE code=?",a.toLowerCase(Locale.ROOT),b);
        h.preview(oe,"ADD",false,a+"|AMBIGUOUS");
        raw.update("UPDATE md_product SET code=? WHERE code=?",b,a.toLowerCase(Locale.ROOT));
        var add=h.preview(oe,"ADD",true," fit-Sql-1 |001-a|是","FIT-SQL-2|001A");
        assertThat(raw.queryForObject("SELECT count(*) FROM md_product_oe WHERE oe_no_norm='001A'",Integer.class)).isZero();
        mvc.perform(post(add+"/confirm").session(other).header(HEADER,targetId)).andExpect(status().isBadRequest());
        for (int n=0;n<2;n++) mvc.perform(post(add+"/confirm").param("collisionsConfirmed","true")
            .session(other).header(HEADER,targetId)).andExpect(status().isOk());
        assertThat(raw.queryForObject("SELECT oe_no FROM md_product WHERE code=?",String.class,a)).isEqualTo("001-a");
        var repeated=h.preview(oe,"ADD",false," fit-Sql-1 |001-a|是","FIT-SQL-2|001A");
        mvc.perform(get(repeated).session(other).header(HEADER,targetId)).andExpect(jsonPath("$.fitment.duplicate").value(true));
        h.preview(oe,"ADD",false,a+"|001A");
        h.preview(oe,"MERGE",false,a+"|002",a+"|00-2");
        h.preview(oe,"MERGE",false,b+"|003|是",b+"|004|是");
        raw.update("UPDATE md_product SET enabled=false WHERE code=?",b);
        h.preview(oe,"MERGE",false,b+"|003");
        raw.update("UPDATE md_product SET enabled=true WHERE code=?",b);
        var bad=h.preview(oe,"MERGE",false,a+"|#number","=TEST|009");
        var receipt=mvc.perform(get(bad+"/error-receipt").session(other).header(HEADER,targetId))
            .andExpect(status().isOk()).andReturn().getResponse();
        try (var book=new org.apache.poi.xssf.usermodel.XSSFWorkbook(new java.io.ByteArrayInputStream(receipt.getContentAsByteArray()))) {
            assertThat(book.getSheetAt(0).getRow(3).getCell(1).getCellType()).isEqualTo(org.apache.poi.ss.usermodel.CellType.STRING);
        }
        for (var lines:List.of(new String[0],new String[]{a+"|#formula"}))
            mvc.perform(multipart(api+"jobs/productOe/preview").file(h.book(oe,lines)).param("mode","REPLACE")
                .session(other).header(HEADER,targetId)).andExpect(status().isBadRequest());
        var replace=h.preview(oe,"REPLACE",true,a+"|000B");
        mvc.perform(post(replace+"/confirm").session(other).header(HEADER,targetId)).andExpect(status().isBadRequest());
        mvc.perform(post(replace+"/confirm").param("replaceConfirmed","true").session(other).header(HEADER,targetId)).andExpect(status().isOk());
        var oeMerge=h.preview(oe,"MERGE",true,a+"|000b|||补录",a+"|NEW");
        mvc.perform(post(oeMerge+"/confirm").session(other).header(HEADER,targetId)).andExpect(status().isOk());
        assertThat(raw.queryForObject("SELECT remark FROM md_product_oe WHERE oe_no='000B' AND is_primary",String.class)).isEqualTo("补录");
        assertThat(raw.queryForObject("SELECT oe_no FROM md_product WHERE code=?",String.class,a)).isEqualTo("000B");
        var stale=h.preview(oe,"MERGE",true,a+"|000C");
        raw.update("UPDATE md_product SET version=version+1 WHERE code=?",a);
        mvc.perform(post(stale+"/confirm").session(other).header(HEADER,targetId)).andExpect(status().isConflict());
        raw.update("INSERT INTO md_vehicle_model(name_zh,name_en) VALUES ('样车','Sample')");
        var model=h.preview(car,"MERGE",true,a+"|样车");
        raw.update("UPDATE md_vehicle_model SET version=version+1 WHERE name_en='Sample'");
        mvc.perform(post(model+"/confirm").session(other).header(HEADER,targetId)).andExpect(status().isConflict());
        for (var path:List.of(stale,model)) mvc.perform(get(path).session(other).header(HEADER,targetId))
            .andExpect(jsonPath("$.status").value("STALE"));
        var cars=h.preview(car,"MERGE",true,a+"|样车|Other",b+"|未知车",a+"||Sample");
        mvc.perform(get(cars).session(other).header(HEADER,targetId)).andExpect(jsonPath("$.fitment.warnings.length()").value(2));
        mvc.perform(post(cars+"/confirm").session(other).header(HEADER,targetId)).andExpect(status().isOk());
        assertThat(raw.queryForObject("SELECT count(*) FROM md_product_vehicle WHERE name_zh='未知车' AND model_id IS NULL",Integer.class)).isOne();
        try {
            platform.update(grant,false);
            for (var type:List.of(oe,car)) {
                var path=type.equals(car)?cars:add;
                for (var req:List.of(get(api+"templates/"+type),get(api+"jobs").param("type",type),get(path),
                    get(path+"/error-receipt"),post(path+"/confirm"),multipart(api+"jobs/"+type+"/preview").file(h.book(type))))
                    mvc.perform(req.session(other).header(HEADER,targetId)).andExpect(status().isForbidden());
            }
            for (String type:List.of("product","productCategory","unit","customer","supplier","warehouse","employee",
                "financialAccount","productName","bom","bomUpgrade"))
                mvc.perform(get(api+"templates/"+type).session(other).header(HEADER,targetId)).andExpect(status().isOk());
        } finally { platform.update(grant,true); }
        String general=grant.replace("master.fitment.manage","master.data.manage");
        try {
            platform.update(general,false);
            mvc.perform(get(api+"templates/productOe").session(other).header(HEADER,targetId)).andExpect(status().isOk());
            mvc.perform(get(api+"jobs").param("type",car).session(other).header(HEADER,targetId)).andExpect(status().isOk());
            mvc.perform(get(api+"templates/product").session(other).header(HEADER,targetId)).andExpect(status().isForbidden());
            var only=h.preview(car,"MERGE",true,b+"|另一车型");
            mvc.perform(post(only+"/confirm").session(other).header(HEADER,targetId)).andExpect(status().isOk());
        } finally { platform.update(general,true); }
        String single=h.preview(car,"ADD",true,"FIT-SQL-99|卡罗拉");
        mvc.perform(post(single+"/confirm").param("mode","MERGE").session(other).header(HEADER,targetId))
            .andExpect(status().isBadRequest());
        mvc.perform(get(single).session(other).header(HEADER,targetId)).andExpect(status().isOk())
            .andExpect(jsonPath("$.status").value("VALIDATED"));
        mvc.perform(post(single+"/confirm").param("mode","ADD").session(other).header(HEADER,targetId))
            .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("COMMITTED"));
        assertThat(raw.queryForObject("SELECT count(*) FROM md_product_vehicle WHERE name_zh='卡罗拉' AND name_en IS NULL AND remark IS NULL",Integer.class)).isOne();
        String retry=h.preview(oe,"ADD",true,"FIT-SQL-19|RETRY-19|是")+"/confirm";
        try (var gate=raw.getDataSource().getConnection(); var statement=gate.createStatement()) {
            gate.setAutoCommit(false);
            statement.execute("SELECT pg_advisory_xact_lock(71010,1)");
            mvc.perform(post(retry).session(other).header(HEADER,targetId)).andExpect(status().isConflict())
                .andExpect(jsonPath("$.message").value(org.hamcrest.Matchers.containsString("稍后重试")));
            gate.rollback();
        }
        mvc.perform(post(retry).session(other).header(HEADER,targetId)).andExpect(status().isOk());
        var pid=raw.queryForObject("SELECT id FROM md_product WHERE code='FIT-SQL-19'",UUID.class);
        raw.update("UPDATE md_product_vehicle SET name_en=' ',remark='  ' WHERE product_id=?",pid);
        mvc.perform(get("/api/master-data/fitment/details").param("ids",pid.toString()).session(other).header(HEADER,targetId))
            .andExpect(status().isOk()).andExpect(jsonPath("$['"+pid+"'].vehicleDetails").value("新车型"))
            .andExpect(jsonPath("$['"+pid+"'].oeDetails").value("RETRY-19"));
        String product="/api/master-data/product/FIT-SQL-19";
        raw.update("UPDATE md_product SET audit_status='AUDITED' WHERE id=?",pid);
        raw.update("INSERT INTO sales_order(bill_no,customer_id,bill_date) SELECT 'FIT-ORDER',id,current_date FROM md_customer LIMIT 1");
        raw.update("INSERT INTO sales_order_line(order_id,line_no,product_id,qty,unit_price,amount) SELECT id,1,?,1,1,1 FROM sales_order WHERE bill_no='FIT-ORDER'",pid);
        mvc.perform(post(product+"/reverse").session(other).header(HEADER,targetId)).andExpect(status().isConflict());
        raw.update("DELETE FROM sales_order WHERE bill_no='FIT-ORDER'");
        mvc.perform(post(product+"/reverse").session(other).header(HEADER,targetId)).andExpect(status().isOk());
        mvc.perform(delete(product).session(other).header(HEADER,targetId)).andExpect(status().isOk());
        for (String table:List.of("md_product_vehicle","md_product_oe"))
            assertThat(raw.queryForObject("SELECT count(*) FROM "+table+" WHERE product_id=?",Integer.class,pid)).isZero();
        for (var field:List.of("fitment","oeNo","brand")) {
            String code="FIT-SQL-"+(10+field.length());
            String job=h.preview(oe,"ADD",true,code+"|IMPORT-"+field+"|是");
            raceFitment(raw,other,targetId,code,field,job);
        }
        raw.update("DELETE FROM md_product WHERE id=ANY(?::uuid[])",(Object)fixtures.toArray(String[]::new));
        String root="/api/master-data/import", preview=root+"/jobs/bom/preview";
        var bytes=BomHardeningTest.workbook(sheet -> BomHardeningTest.importLine(sheet,2,"CP-001","PJ-014","1",""));
        var file=new org.springframework.mock.web.MockMultipartFile("file","test.xlsx","application/octet-stream",bytes);
        mvc.perform(multipart(preview).file(file)).andExpect(status().isUnauthorized());
        mvc.perform(post(root+"/jobs/"+UUID.randomUUID()+"/confirm")).andExpect(status().isUnauthorized());
        var result=mvc.perform(multipart(preview).file(file).session(other).header(HEADER,targetId))
            .andExpect(jsonPath("$.rows[0].payload.code_vehicleSummary").value("新车型"))
            .andExpect(status().isCreated()).andExpect(jsonPath("$.canConfirm").value(true)).andReturn();
        var batch=new com.fasterxml.jackson.databind.ObjectMapper().readTree(result.getResponse().getContentAsByteArray()).path("id").asText();
        String job=root+"/jobs/"+batch;
        mvc.perform(post("/api/system/account-sets/current").session(other).header(HEADER,targetId)
            .contentType("application/json").content("{\"accountSetCode\":\"FIRST\"}")).andExpect(status().isOk());
        mvc.perform(get(job).session(other).header(HEADER,id)).andExpect(status().isNotFound());
        mvc.perform(get(fit).session(other).header(HEADER,id)).andExpect(status().isOk()).andExpect(jsonPath("$.oes").isEmpty());
        mvc.perform(post("/api/system/account-sets/current").session(other).header(HEADER,id)
            .contentType("application/json").content("{\"accountSetCode\":\"BOMUP\"}")).andExpect(status().isOk());
        for (var path : List.of(root+"/templates",root+"/templates/bom",root+"/jobs",job,job+"/error-receipt")) {
            mvc.perform(get(path)).andExpect(status().isUnauthorized());
            mvc.perform(get(path).session(other)).andExpect(status().isConflict());
            mvc.perform(get(path).session(other).header(HEADER,id)).andExpect(status().isConflict());
        }
        var sql="UPDATE sys_user_account_set SET role_id=(SELECT id FROM sys_role WHERE code=?) WHERE account_set_id=(SELECT id FROM sys_account_set WHERE code='BOMUP') AND user_id=(SELECT id FROM sys_user WHERE username=?)";
        try {
            platform.update(sql,"WAREHOUSE",owner);
            mvc.perform(get(fit).session(other).header(HEADER,targetId)).andExpect(status().isForbidden());
            mvc.perform(multipart(preview).file(file).session(other).header(HEADER,targetId)).andExpect(status().isForbidden());
            mvc.perform(post(job+"/confirm").session(other).header(HEADER,targetId)).andExpect(status().isForbidden());
            mvc.perform(get(job+"/error-receipt").session(other).header(HEADER,targetId)).andExpect(status().isForbidden());
        } finally { platform.update(sql,"ADMIN",owner); }
        mvc.perform(post(job+"/confirm").session(other).header(HEADER,targetId)).andExpect(status().isOk());
        mvc.perform(post(patchUrl+"/reverse").session(other).header(HEADER,targetId)).andExpect(status().isConflict());
        String bomId=raw.queryForObject("SELECT id::text FROM prod_bom",String.class);
        mvc.perform(get("/api/production/boms/"+bomId).session(other).header(HEADER,targetId))
            .andExpect(status().isOk()).andExpect(jsonPath("$.vehicleSummary").value("新车型"))
            .andExpect(jsonPath("$.oeDetails").exists());
        assertThat(raw.queryForObject("select count(*) from md_import_batch where bom_summary is not null and status='COMMITTED'",Integer.class)).isOne();
    }

    private void verifyFitmentSearch(MockHttpSession session,String account,String grant,String list) throws Exception {
        String readGrant=grant.replace("fitment.manage","fitment.read");
        try {
            platform.update(grant,false);
            String products="/api/master-data/fitment/products";
            mvc.perform(get(products).session(session).header(HEADER,account)).andExpect(status().isOk());
            for (var request:List.of(get(products).param("grouped","true"),get(products).param("missing","collision")))
                mvc.perform(request.session(session).header(HEADER,account)).andExpect(status().isForbidden());
            for (boolean allowed:List.of(true,false)) {
                platform.update(readGrant,allowed);
                for (String term:List.of("新车型","New Car","alias","00A","00 A","CP-001")) {
                    boolean visible=allowed || term.equals("CP-001");
                    var result=mvc.perform(get(list).param("keyword",term).session(session).header(HEADER,account))
                        .andExpect(status().isOk()).andReturn().getResponse();
                    assertThat(result.getContentAsString().contains("CP-001")).as(term).isEqualTo(visible);
                    var export=mvc.perform(get(list+"/export.csv").param("keyword",term).session(session).header(HEADER,account))
                        .andExpect(status().isOk()).andReturn().getResponse();
                    assertThat(export.getContentAsString().contains("CP-001")).as(term).isEqualTo(visible);
                }
            }
        } finally {
            platform.update(readGrant,true);
            platform.update(grant,true);
        }
    }

    private void raceFitment(org.springframework.jdbc.core.JdbcTemplate raw,MockHttpSession session,String account,
                             String code,String field,String job) throws Exception {
        UUID product=raw.queryForObject("SELECT id FROM md_product WHERE code=?",UUID.class,code);
        long deadlocks=raw.queryForObject("SELECT deadlocks FROM pg_stat_database WHERE datname=current_database()",Long.class);
        var edit=field.equals("fitment")
            ? put("/api/master-data/fitment/products/"+product).content("{\"expectedVersion\":0,\"oes\":[{\"oeNo\":\"EDIT\"}]}")
            : patch("/api/master-data/product/"+code).content("{\"version\":0,\"changes\":{\""+field+"\":\"EDIT\"}}");
        try (var pool=java.util.concurrent.Executors.newFixedThreadPool(2);
             var gate=raw.getDataSource().getConnection(); var statement=gate.createStatement()) {
            gate.setAutoCommit(false);
            statement.execute("SELECT pg_advisory_xact_lock(71010,1)");
            var confirm=pool.submit(()->mvc.perform(post(job+"/confirm").session(session).header(HEADER,account))
                .andReturn().getResponse().getStatus());
            var save=pool.submit(()->mvc.perform(edit.contentType("application/json").session(session).header(HEADER,account))
                .andReturn().getResponse().getStatus());
            // Prove both independent backend connections reached the gate before releasing either.
            long end=System.nanoTime()+3_000_000_000L;
            int waiting;
            do {
                Thread.sleep(25);
                try (var r=statement.executeQuery("""
                    SELECT count(distinct pid) FROM pg_locks WHERE locktype='advisory' AND classid=71010
                    AND objid=1 AND database=(SELECT oid FROM pg_database WHERE datname=current_database()) AND NOT granted
                    """)) { r.next(); waiting=r.getInt(1); }
            } while (waiting<2 && System.nanoTime()<end);
            gate.commit();
            assertThat(waiting).as(field).isEqualTo(2);
            int imported=confirm.get();
            assertThat(List.of(imported,save.get())).as(field).containsExactlyInAnyOrder(200,409);
            String expected=imported==200 ? "IMPORT-"+field : field.equals("brand") ? null : "EDIT";
            assertThat(raw.queryForObject("SELECT oe_no FROM md_product WHERE id=?",String.class,product))
                .as(field).isEqualTo(expected);
            if (field.equals("brand") && imported!=200)
                assertThat(raw.queryForObject("SELECT brand FROM md_product WHERE id=?",String.class,product)).isEqualTo("EDIT");
        }
        assertThat(raw.queryForObject("SELECT deadlocks FROM pg_stat_database WHERE datname=current_database()",Long.class))
            .isEqualTo(deadlocks);
        assertThat(raw.queryForObject("""
            SELECT version=1 AND oe_no IS NOT DISTINCT FROM
                (SELECT oe_no FROM md_product_oe WHERE product_id=p.id AND is_primary)
            FROM md_product p WHERE id=?
            """,Boolean.class,product)).isTrue();
    }

    private PriceWorkbookChecks workbook(String code) throws Exception {
        var target=NativeFixture.create(lifecycle,platform,owner,code);
        var raw=new org.springframework.jdbc.core.JdbcTemplate(new org.springframework.jdbc.datasource.DriverManagerDataSource(
            System.getenv("JDY_DB_URL").replace("erp_platform",target.get("databaseName").toString()),
            System.getenv("JDY_MAINTENANCE_DB_USERNAME"),System.getenv("JDY_MAINTENANCE_DB_PASSWORD")));
        raw.update("UPDATE md_product SET enabled=true,audit_status='AUDITED' WHERE code IN ('CP-001','CP-002')");
        raw.update("INSERT INTO md_customer(code,name,audit_status) VALUES('WBC','工作簿','AUDITED')");
        return new PriceWorkbookChecks(mvc,loginAccount(code),target.get("id").toString(),raw,platform);
    }

    @Test void partnerCodeAndAuditContract() throws Exception {
        var w = workbook("U2PRICE");
        var db = w.db();
        var json = PriceWorkbookChecks.JSON;
        var user = w.user();
        String account = w.account(), api = "/api/master-data/customer-material-prices";
        for (String code : List.of("a","A","A-1","A1","Ａ１","001","1","\u00a0A","\u3000A","\u2003A","\u200bA")) {
            mvc.perform(post("/api/master-data/unit").session(user).header(HEADER,account).contentType("application/json")
                .content(json.writeValueAsString(Map.of("code","\t" + code + " ")))).andExpect(status().isCreated());
            assertThat(db.queryForObject("SELECT code FROM md_unit WHERE code=?",String.class,code)).isEqualTo(code);
        }
        partnerWrite(user,account,"/api/master-data/unit/a","{\"version\":0,\"changes\":{\"decimalPlaces\":3}}",200);
        assertThat(db.queryForList("SELECT decimal_places FROM md_unit WHERE code IN ('a','A') ORDER BY decimal_places",
            Integer.class)).containsExactly(0,3);
        assertThat(db.queryForObject("SELECT oe_key_v1('ａ-１')",String.class)).isEqualTo("A1");
        assertThat(db.queryForObject("SELECT vehicle_key_v1('ａ-１')",String.class)).isEqualTo("A-1");
        for (String code : List.of("A-1","A1","Ａ１","001","\u2003A","\u200bA")) {
            assertThat(db.queryForObject("SELECT partner_code_norm(?)",String.class,"\t\u00a0"+code+"\u3000")).isEqualTo(code);
        }

        String edge = "\u200b\u0085\ufeff";
        var job = w.preview(PriceWorkbookChecks.line("\u0085A-1\u0085","1",9,edge+"导入"+edge));
        w.save(job);
        var mapping = db.queryForObject("SELECT id FROM md_product_partner_code WHERE partner_product_code='A-1'",UUID.class);
        String price = api+"/mappings/"+mapping+"/prices/CNY";
        String before = w.snapshot();
        var invalid = w.preview(PriceWorkbookChecks.line("BAD1","1",9,""), PriceWorkbookChecks.line("BAD2","1",9,"\u200b"),
            PriceWorkbookChecks.line("BAD3","1",9,"x".repeat(1001)), PriceWorkbookChecks.line("OK","1"));
        assertThat(invalid.path("errorRows").asInt()).as(invalid.toString()).isEqualTo(3);
        for (int i=0;i<3;i++) assertThat(invalid.path("rows").get(i).path("errors").findValuesAsText("field")).containsOnlyOnce("reason");
        assertThat(w.confirm(invalid,true)).isEqualTo(400);
        var csv = mvc.perform(get(PriceWorkbookChecks.JOB+w.id(invalid)+"/error-receipt").session(user).header(HEADER,account))
            .andExpect(status().isOk()).andReturn().getResponse().getContentAsString(java.nio.charset.StandardCharsets.UTF_8);
        assertThat(csv).contains("\u200b","x".repeat(1001));

        var manualId = UUID.randomUUID();
        var manual = json.createObjectNode().put("expectedVersion",0).put("unitPrice","2").put("taxIncluded",true)
            .put("taxRate","13").put("requestId",manualId.toString());
        var batch = json.createObjectNode().put("currencyCode","CNY").put("expectedTaxIncluded",true)
            .put("mode","FIXED").put("delta","1");
        batch.putArray("mappingIds").add(mapping.toString());
        String preview = api+"/adjustments/preview", confirm = api+"/adjustments/confirm";
        for (String bad : List.of("", "\u200b", edge, "x".repeat(1001))) {
            partnerWrite(user,account,price,manual.put("reason",bad).toString(),400);
            partnerWrite(user,account,preview,batch.put("reason",bad).toString(),400);
        }
        String failures = "SELECT count(*) FROM sys_operation_log WHERE NOT success";
        var count = db.queryForObject(failures,Long.class);
        mvc.perform(put(price).session(user).header(HEADER,account).contentType("application/json")
            .content(manual.put("reason","x".repeat(1001)).toString())).andExpect(status().isBadRequest())
            .andExpect(jsonPath("$.message").value("原因不能超过1000字"));
        assertThat(db.queryForObject(failures,Long.class)).isEqualTo(count);
        var ids = db.queryForMap("SELECT partner_id,product_id FROM md_product_partner_code WHERE id=?",mapping);
        manual.remove("expectedVersion");
        partnerWrite(user,account,api+"/mappings",json.writeValueAsString(Map.of("partnerId",ids.get("partner_id"),
            "productId",ids.get("product_id"),"partnerProductCode","ROLLBACK","prices",Map.of("USD",manual))),400);
        assertThat(w.snapshot()).isEqualTo(before);
        manual.put("expectedVersion",0);
        partnerWrite(user,account,price,manual.put("reason",edge+"手工"+edge).toString(),200);
        partnerWrite(user,account,price,manual.put("reason","手工").toString(),200);
        manual.put("requestId",UUID.randomUUID().toString());
        partnerWrite(user,account,price,manual.toString(),409);
        before = w.snapshot();
        partnerWrite(user,account,price,manual.put("expectedVersion",1).toString(),200);
        assertThat(w.snapshot()).isEqualTo(before);

        var plan = json.readTree(mvc.perform(post(preview).session(user).header(HEADER,account).contentType("application/json")
            .content(batch.put("reason",edge+"批量"+edge).toString())).andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray());
        var batchRequest = UUID.randomUUID();
        batch.put("requestId",batchRequest.toString()).put("previewDigest",plan.get("previewDigest").asText());
        batch.putArray("targets").addObject().put("mappingId",mapping.toString()).put("expectedVersion",1);
        partnerWrite(user,account,confirm,batch.put("reason","\u200b").toString(),400);
        assertThat(w.snapshot()).isEqualTo(before);
        partnerWrite(user,account,confirm,batch.put("reason","批量").toString(),200);
        partnerWrite(user,account,confirm,batch.put("reason",edge+"批量").toString(),200);
        before = w.snapshot();
        partnerWrite(user,account,confirm,batch.put("requestId",manualId.toString()).toString(),409);
        partnerWrite(user,account,price,manual.put("requestId",batchRequest.toString()).put("expectedVersion",2).toString(),409);
        assertThat(w.snapshot()).isEqualTo(before);
        var actor = platform.queryForObject("SELECT id FROM sys_user WHERE username=?",UUID.class,owner);
        var rows = db.queryForList("SELECT * FROM md_partner_price_audit WHERE mapping_id=? ORDER BY new_version",mapping);
        assertThat(rows).hasSize(3);
        for (int i=0;i<3;i++) {
            var row = rows.get(i);
            assertThat(row).containsEntry("mapping_id",mapping).containsEntry("currency_code","CNY")
                .containsEntry("source",List.of("IMPORT","MANUAL","BATCH").get(i))
                .containsEntry("reason",List.of("导入","手工","批量").get(i))
                .containsEntry("operator_id",actor).containsEntry("operator_name",owner).containsEntry("confirm_zero_price",false)
                .containsEntry("old_version",i==0?null:i-1L).containsEntry("new_version",(long)i)
                .containsEntry("old_tax_included",i==0?null:true).containsEntry("new_tax_included",true)
                .containsEntry("old_unit_price",i==0?null:java.math.BigDecimal.valueOf(i).setScale(6))
                .containsEntry("new_unit_price",java.math.BigDecimal.valueOf(i+1).setScale(6))
                .containsEntry("old_tax_rate",i==0?null:new java.math.BigDecimal("13.0000"))
                .containsEntry("new_tax_rate",new java.math.BigDecimal("13.0000"));
            if (i==0) assertThat(row.get("request_id")).isInstanceOf(UUID.class);
            else assertThat(row.get("request_id")).isEqualTo(i==1?manualId:batchRequest);
            if (i==2) assertThat(row.get("batch_id")).isInstanceOf(UUID.class);
            else assertThat(row.get("batch_id")).isEqualTo(i==0?UUID.fromString(w.id(job)):null);
        }
        for (var currency : com.jdy.erp.shared.application.DocumentFxCalculator.Currency.values()) {
            mvc.perform(get(api+"/audit").param("currencyCode",currency.name()).session(user).header(HEADER,account))
                .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(currency.name().equals("CNY")?3:0));
        }
        // Logging into U2PRICE invalidated the original FIRST session. Check isolation with a live login.
        var first = loginAccount("FIRST");
        mvc.perform(get(api+"/audit?mappingId="+mapping).session(first).header(HEADER,id)).andExpect(status().isNotFound());
    }

    @Test void workbookTax() throws Exception { workbook("WBTAX").tax(); }
    @Test void workbookNumeric() throws Exception { workbook("WBNUMERIC").numeric(); }
    @Test void workbookGroups() throws Exception { workbook("WBGROUPS").groups(); }
    @Test void workbookChanges() throws Exception { workbook("WBCHANGES").changes(); }
    @Test void workbookDrift() throws Exception { workbook("WBDRIFT").drift(); }
    @Test void workbookConcurrency() throws Exception { workbook("WBCONCURRENCY").concurrency(); }
    @Test void workbookPermissions() throws Exception { workbook("WBPERMISSIONS").permissions(); }
    @Test void productionBoundaries() throws Exception {
        var target=NativeFixture.create(lifecycle,platform,owner,"S1FIX");
        var raw=new org.springframework.jdbc.core.JdbcTemplate(new org.springframework.jdbc.datasource.DriverManagerDataSource(
            System.getenv("JDY_DB_URL").replace("erp_platform",target.get("databaseName").toString()),
            System.getenv("JDY_MAINTENANCE_DB_USERNAME"),System.getenv("JDY_MAINTENANCE_DB_PASSWORD")));
        var json=new com.fasterxml.jackson.databind.ObjectMapper();
        var login=json.writeValueAsString(Map.of("username",owner,"password",System.getenv("JDY_BOOTSTRAP_PASSWORD"),"accountSetCode","S1FIX"));
        session=(MockHttpSession)mvc.perform(post("/api/system/login").contentType("application/json").content(login))
            .andExpect(status().isOk()).andReturn().getRequest().getSession(false);
        var other=id;
        id=target.get("id").toString();
        raw.update("update tenant_runtime_state set initialized=true");
        platform.update("update sys_account_set set initialized=true where id=?::uuid",id);
        raw.update("insert into prod_bom(code,product_id) select 'S1-B',id from md_product where code='CP-001'");
        var kit="/api/lists/kit-analysis-list";
        for (String suffix : List.of("","/export.csv")) {
            mvc.perform(get(kit+suffix).session(session).header(HEADER,id)).andExpect(status().isOk());
            for (String bad : List.of("{","[]","null","1","{\"bad\":{\"value\":\"X\"}}","{\"status\":null}",
                    "{\"status\":{\"operator\":null,\"value\":\"齐套\"}}"))
                mvc.perform(get(kit+suffix).session(session).header(HEADER,id).param("columnFilters",bad))
                    .andExpect(status().isBadRequest());
            mvc.perform(get(kit+suffix).session(session).header(HEADER,id).param("sortField","unknown"))
                .andExpect(status().isBadRequest());
        }
        raw.update("""
            insert into prod_bom_line(bom_id,line_no,material_id,qty,material_qty,product_qty)
            select b.id,n,p.id,0.3333,1,3 from prod_bom b,md_product p,generate_series(1,3) n
            where b.code='S1-B' and p.code='PJ-014'
            """);
        raw.update("""
            insert into production_plan(bill_no,bom_id,product_id,warehouse_id,planned_qty,status)
            select 'KIT-'||n,b.id,b.product_id,w.id,n,'AUDITED' from prod_bom b,md_warehouse w,
            unnest(array[10,2,1]) n where b.code='S1-B' and w.code='CK-001'
            """);
        raw.update("""
            insert into production_plan_line(plan_id,line_no,bom_id,product_id,warehouse_id,planned_qty,
                product_code_snapshot,product_name_snapshot,bom_code_snapshot,bom_version_no)
            select id,1,bom_id,product_id,warehouse_id,planned_qty,'P','P','S1-B',1 from production_plan where bill_no like 'KIT-%'
            """);
        int page=0;
        for (var expected : List.of("1.0000","2.0000","10.0000")) {
            mvc.perform(get(kit).session(session).header(HEADER,id).param("page",String.valueOf(++page))
                .param("pageSize","1").param("sortField","requiredQty"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.total").value(3))
                .andExpect(jsonPath("$.rows[0].requiredQty").value(expected))
                .andExpect(jsonPath("$.rows[0].ordinality").doesNotExist());
        }
        for (var suffix: List.of("","/export.csv")) {
            var filtered=mvc.perform(get(kit+suffix).session(session).header(HEADER,id)
                .param("columnFilters","{\"planNo\":{\"operator\":\"等于\",\"value\":\"KIT-2\"}}"))
                .andExpect(status().isOk()).andReturn().getResponse();
            assertThat(filtered.getContentAsString()).contains("KIT-2").doesNotContain("KIT-10");
        }
        raw.update("update prod_bom_line set qty_numerator=1,qty_denominator=2");
        mvc.perform(get(kit).session(session).header(HEADER,id)).andExpect(status().isConflict());
        raw.update("update prod_bom_line set qty_denominator=3 where bom_id=(select id from prod_bom where code='S1-B')");
        raw.update("""
            insert into production_task(bill_no,bom_id,product_id,warehouse_id,qty,status)
            select n,b.id,b.product_id,w.id,1,'AUDITED' from prod_bom b,md_warehouse w,
            unnest(array['S1-A','S1-B']) n where b.code='S1-B' and w.code='CK-001'
            """);
        raw.update("insert into md_production_department(code,name,audit_status) values ('S1','现车间','AUDITED')");
        raw.update("update production_task set department_code='S1',warehouse_name_snapshot='原仓',product_snapshot_origin='CAPTURED'");
        raw.update("""
            insert into production_task_material_snapshot(task_id,line_no,product_id,unit_qty,required_qty,issued_qty)
            select id,1,product_id,2,2,1 from production_task where bill_no='S1-A'
            """);
        for (String selector:List.of("production-task-source-selector","product-in-task-source-selector")) {
            var selected=mvc.perform(get("/api/lists/"+selector).session(session).header(HEADER,id))
                .andExpect(status().isOk()).andReturn().getResponse();
            var row=json.readTree(selected.getContentAsByteArray()).path("rows").path(0);
            assertThat(row.path("currentDepartmentName").asText()).isEqualTo("现车间");
            assertThat(row.path("warehouseName").asText()).isEqualTo("原仓");
            assertThat(row.path("currentProductName").asText()).isNotBlank();
            assertThat(row.path("currentWarehouseName").asText()).isNotBlank();
            assertThat(row.path("spec").asText()).isEmpty();
        }
        for (var field:List.of("sourceWarehouseName","targetWarehouseName","currentTargetWarehouseName",
                "ownerName","auditorName","currentProductName","currentWarehouseName","currentWorkshopName")) {
            mvc.perform(get("/api/lists/material-scrap-form-list").session(session).header(HEADER,id)
                .param("view","detail").param("sortField",field).param("sortOrder","asc")
                .param("columnFilters",json.writeValueAsString(Map.of(field,Map.of("operator","包含","value","现")))))
                .andExpect(status().isOk());
        }
        String path="/api/document-lifecycle/productionTask/actions/batch/freeze";
        String detail="/api/production/tasks/S1-A";
        mvc.perform(get(detail).session(session)).andExpect(status().isConflict());
        mvc.perform(get(detail).session(session).header(HEADER,other)).andExpect(status().isConflict());
        mvc.perform(get("/api/lists/bom-list").session(session)).andExpect(status().isConflict());
        mvc.perform(get("/api/list-presets/production-plan-list").session(session)).andExpect(status().isConflict());
        var command=json.createObjectNode().put("reason","复验");
        var targets=command.putArray("targets");
        targets.addObject().put("billNo","S1-A").put("expectedVersion",0);
        var second=targets.addObject().put("billNo","S1-B").put("expectedVersion",9);
        var response=mvc.perform(post(path).session(session).header(HEADER,id).contentType("application/json")
            .content(command.toString())).andExpect(status().isConflict()).andReturn().getResponse();
        assertThat(json.readTree(response.getContentAsByteArray()).path("code").asText()).isEqualTo("PRODUCTION_VERSION_CONFLICT");
        assertThat(raw.queryForObject("select count(*) from production_task where frozen_status='FROZEN' or version<>0",Integer.class)).isZero();
        second.put("expectedVersion",0);
        for (var invalid:List.of("123","true","[]","{}","\"　​\"","\""+"字".repeat(1001)+"\"")) {
            command.set("reason",json.readTree(invalid));
            mvc.perform(post(path).session(session).header(HEADER,id).contentType("application/json")
                .content(command.toString())).andExpect(status().isBadRequest());
        }
        command.put("reason","　复验　");
        platform.update("insert into sys_role(code,name) values ('S1LIMIT','生产只读和反审')");
        platform.update("""
            insert into sys_user(username,display_name,password_hash)
            select 's1limited','限权',password_hash from sys_user where username=?
            """,owner);
        platform.update("""
            insert into sys_permission(role_id,permission_code)
            select id,unnest(array['production.task.read','production.task.reverse']) from sys_role where code='S1LIMIT'
            """);
        platform.update("""
            insert into sys_user_role select u.id,r.id from sys_user u,sys_role r where u.username='s1limited' and r.code='S1LIMIT'
            """);
        platform.update("""
            insert into sys_user_account_set(user_id,account_set_id,role_id,is_default)
            select u.id,?::uuid,r.id,true from sys_user u,sys_role r where u.username='s1limited' and r.code='S1LIMIT'
            """,id);
        var reduced=((com.fasterxml.jackson.databind.node.ObjectNode)json.readTree(login)).put("username","s1limited");
        var limited=(MockHttpSession)mvc.perform(post("/api/system/login").contentType("application/json").content(reduced.toString()))
            .andExpect(status().isOk()).andReturn().getRequest().getSession(false);
        mvc.perform(post(path).session(limited).header(HEADER,id).contentType("application/json").content(command.toString()))
            .andExpect(status().isForbidden());
        String lock="/api/document-locks/productionTask/S1-B";
        mvc.perform(post(lock+"/acquire").session(session).header(HEADER,id)).andExpect(status().isOk());
        String correction=json.createObjectNode().put("expectedVersion",0).put("reason","复核").toString();
        mvc.perform(post("/api/production/tasks/S1-B/reverse").session(limited).header(HEADER,id)
            .contentType("application/json").content(correction)).andExpect(status().is(423));
        mvc.perform(delete(lock).session(session).header(HEADER,id)).andExpect(status().isOk());
        raw.update("""
            insert into production_plan(bill_no,bom_id,product_id,warehouse_id,planned_qty,status)
            select 'PLAN',bom_id,product_id,warehouse_id,1,'AUDITED' from production_task where bill_no='S1-B'
            """);
        String planLock="/api/document-locks/productionPlan/PLAN";
        mvc.perform(post(planLock+"/acquire").session(session).header(HEADER,id)).andExpect(status().isOk());
        mvc.perform(post("/api/production/plans/PLAN/reverse").session(limited).header(HEADER,id)
            .contentType("application/json").content(correction)).andExpect(status().is(423));
        mvc.perform(delete(planLock).session(session).header(HEADER,id)).andExpect(status().isOk());
        raw.update("insert into purchase_requisition(bill_no,source_type) values ('S1-PRIVATE','MANUAL')");
        raw.update("""
            insert into purchase_requisition_line(requisition_id,line_no,product_id,qty,source_task_id)
            select r.id,1,t.product_id,1,t.id from purchase_requisition r,production_task t
            where t.bill_no='S1-A' and r.bill_no='S1-PRIVATE'
            """);
        var blocked=mvc.perform(get(detail).session(limited).header(HEADER,id)).andExpect(status().isOk())
            .andReturn().getResponse().getContentAsString(java.nio.charset.StandardCharsets.UTF_8);
        assertThat(blocked).contains("无权查看").doesNotContain("S1-PRIVATE","采购申请单");
        var business=mvc.perform(post(detail+"/reverse").session(limited).header(HEADER,id).contentType("application/json").content(correction))
            .andExpect(status().isConflict()).andReturn().getResponse();
        assertThat(json.readTree(business.getContentAsByteArray()).path("code").asText("")).isEmpty();
        mvc.perform(post(path).session(session).header(HEADER,id).contentType("application/json")
            .content(command.toString())).andExpect(status().isOk());
        assertThat(raw.queryForObject("select count(*) from production_task where frozen_status='FROZEN'",Integer.class)).isEqualTo(2);
    }

    @Test void purchaseCorrections() throws Exception {
        var target=NativeFixture.create(lifecycle,platform,owner,"S3FIX");
        var raw=new org.springframework.jdbc.core.JdbcTemplate(new org.springframework.jdbc.datasource.DriverManagerDataSource(
            System.getenv("JDY_DB_URL").replace("erp_platform",target.get("databaseName").toString()),
            System.getenv("JDY_MAINTENANCE_DB_USERNAME"),System.getenv("JDY_MAINTENANCE_DB_PASSWORD")));
        var json=new com.fasterxml.jackson.databind.ObjectMapper();
        var login=json.writeValueAsString(Map.of("username",owner,"password",System.getenv("JDY_BOOTSTRAP_PASSWORD"),"accountSetCode","S3FIX"));
        session=(MockHttpSession)mvc.perform(post("/api/system/login").contentType("application/json").content(login))
            .andExpect(status().isOk()).andReturn().getRequest().getSession(false);
        var other=id;
        id=target.get("id").toString();
        raw.update("update tenant_runtime_state set initialized=true");
        platform.update("update sys_account_set set initialized=true where id=?::uuid",id);
        raw.update("update md_product set enabled=true,is_purchase=true,audit_status='AUDITED' where code='CP-001'");
        raw.update("update md_supplier set enabled=true,audit_status='AUDITED' where code='GYS-001'");
        raw.update("update md_warehouse set enabled=true,audit_status='AUDITED'");
        String po="/api/purchase-orders/",in="/api/purchase-ins/",ret="/api/purchase-returns/";
        String life="/api/document-lifecycle/purchaseOrder/";
        class Flow {
            String table(String api) { return api.equals(in)?"purchase_in":api.equals(ret)?"purchase_return":"purchase_order"; }
            com.fasterxml.jackson.databind.node.ObjectNode command(String api,String no) {
                var row=raw.queryForMap("select id,version from "+table(api)+" where bill_no=?",no);
                return json.createObjectNode().put("id",row.get("id").toString()).put("expectedVersion",(Long)row.get("version"))
                    .put("reason","核查收退").put("billDate","2026-12-23");
            }
            String line(String api,String no,int n,int qty,String warehouse) {
                var l=json.createObjectNode().put("productCode","CP-001").put("warehouseCode",warehouse)
                    .put("qty",qty).put("unitPrice",2).put("taxRate",13);
                if(no!=null) l.put("sourceOrderNo",no).put("sourceLineNo",n)
                    .set("sourceVersion",command(api,no).get("expectedVersion"));
                return l.toString();
            }
            String draft(String... lines) {
                return """
                    {"supplierCode":"GYS-001","billDate":"2026-12-23","currency":"CNY","exchangeRate":1,"lines":[%s]}
                    """.formatted(String.join(",",lines));
            }
            String save(String api,String body) throws Exception {
                return purchasePost(api+"draft",body,201).required("billNo").asText();
            }
            String act(String api,String no,String action,int code) throws Exception {
                var body=command(api,no);
                if(action.startsWith("lines/")) body.put("lineId",raw.queryForObject(
                    "select id from purchase_order_line where order_id=?::uuid and line_no=?",String.class,
                    body.path("id").asText(),Integer.parseInt(action.split("/")[1])));
                return purchasePost(api+no+"/"+action,body.toString(),code).path("billNo").asText();
            }
            String audited(String api,String body) throws Exception {
                var no=save(api,body);
                act(api,no,"audit",200);
                return no;
            }
            void race(String path,String first,String path2,String second,Integer... expected) throws Exception {
                var gate=new java.util.concurrent.CyclicBarrier(2);
                try(var pool=java.util.concurrent.Executors.newFixedThreadPool(2);
                    var blocker=raw.getDataSource().getConnection(); var sql=blocker.createStatement()) {
                    blocker.setAutoCommit(false);
                    sql.execute("select pg_advisory_xact_lock(71010,1)");
                    var futures=List.of(Map.entry(path,first),Map.entry(path2,second)).stream().map(e->pool.submit(()->{
                        gate.await(10,java.util.concurrent.TimeUnit.SECONDS);
                        return mvc.perform(post(e.getKey()).session(session).header(HEADER,id)
                            .contentType("application/json").content(e.getValue())).andReturn().getResponse().getStatus();
                    })).toList();
                    // pg_locks.pid identifies the actual waiting backend, not a probe connection.
                    var pids = new HashSet<Integer>();
                    long deadline=System.nanoTime()+3_000_000_000L;
                    do {
                        try(var waiting=sql.executeQuery("""
                            select pid from pg_locks where locktype='advisory' and classid=71010 and objid=1
                              and database=(select oid from pg_database where datname=current_database())
                              and pid<>pg_backend_pid() and not granted
                            """)) {
                            while(waiting.next()) pids.add(waiting.getInt(1));
                        }
                        if (pids.size()<2) Thread.sleep(10);
                    } while(pids.size()<2 && System.nanoTime()<deadline);
                    blocker.rollback();
                    assertThat(pids).as(path+" / "+path2).hasSize(2);
                    int firstCode=futures.getFirst().get(), secondCode=futures.getLast().get();
                    if (path.endsWith("/replenishment-review") && firstCode==409) {
                        var fresh=mvc.perform(get(path.replace("-review","-preview")).session(session).header(HEADER,id))
                            .andExpect(status().isOk()).andReturn().getResponse();
                        var retry=(com.fasterxml.jackson.databind.node.ObjectNode)json.readTree(first);
                        retry.set("snapshotToken",json.readTree(fresh.getContentAsByteArray()).required("snapshotToken"));
                        purchasePost(path,retry.toString(),200);
                        assertThat(secondCode).isEqualTo(200);
                    } else assertThat(List.of(firstCode,secondCode)).containsExactlyInAnyOrder(expected);
                }
            }
            String snapshot() {
                return List.of("purchase_order","purchase_order_line","purchase_in","purchase_in_line","purchase_return",
                        "purchase_return_line","inv_stock_txn","inv_stock_balance","sys_operation_log").stream()
                    .map(t->raw.queryForObject("select coalesce(jsonb_agg(to_jsonb(x) order by to_jsonb(x))::text,'[]') from "+t+
                        " x"+(t.equals("sys_operation_log")?" where success":""),String.class)).toList().toString();
            }
        }
        var f=new Flow();
        var w="CK-001";
        var plain=f.line(po,null,1,10,w);
        var order=f.audited(po,f.draft(plain,plain));
        var receipt=f.save(in,f.draft(f.line(po,order,1,6,w)));
        for (var url:List.of(po+order,in+receipt,ret+"test",po+"selectable-lines",po+"selectable-requisition-lines",
                ret+"selectable-lines",ret+"test/replenishment-preview"))
            for (var request:List.of(get(url),get(url).header(HEADER,other)))
                mvc.perform(request.session(session)).andExpect(status().isConflict());
        var cmd=f.command(in,receipt).toString();
        for(var req:List.of(post(in+receipt+"/audit"),post(in+receipt+"/audit").header(HEADER,other)))
            mvc.perform(req.session(session).contentType("application/json").content(cmd)).andExpect(status().isConflict());
        f.act(life,order,"close",409);
        f.act(life,order,"lines/1/close",409);
        raw.update("update purchase_in set source_order_id=(select id from purchase_order)");
        raw.update("update purchase_in_line set source_line_no=999");
        f.act(life,order,"lines/2/close",409);
        raw.update("update purchase_in_line set source_line_no=1");
        f.act(life,order,"freeze",200);
        f.act(in,receipt,"audit",409);
        purchasePost(in+"draft",f.draft(f.line(po,order,1,1,w)),409);
        for(int qty:List.of(7,5)) {
            var edit=f.command(in,receipt).put("billNo",receipt);
            edit.setAll((com.fasterxml.jackson.databind.node.ObjectNode)json.readTree(f.draft(f.line(po,order,1,qty,w))));
            purchasePost(in+"draft",edit.toString(),qty==7?409:200);
        }
        mvc.perform(delete(in+receipt).session(session).header(HEADER,id).contentType("application/json")
            .content(f.command(in,receipt).toString())).andExpect(status().is2xxSuccessful());
        f.act(life,order,"unfreeze",200);
        var move=f.save(in,f.draft(f.line(po,order,1,2,w)));
        f.act(life,order,"lines/1/freeze",200);
        var edited=f.command(in,move).put("billNo",move);
        var one=f.line(po,order,1,1,w);
        edited.setAll((com.fasterxml.jackson.databind.node.ObjectNode)json.readTree(f.draft(one,one)));
        purchasePost(in+"draft",edited.toString(),409);
        edited.setAll((com.fasterxml.jackson.databind.node.ObjectNode)json.readTree(f.draft(f.line(po,order,2,2,w))));
        purchasePost(in+"draft",edited.toString(),200);
        f.act(life,order,"freeze",200);
        purchasePost(in+move+"/void",f.command(in,move).put("username",owner)
            .put("password",System.getenv("JDY_BOOTSTRAP_PASSWORD")).toString(),200);
        f.act(life,order,"unfreeze",200);
        assertThat(raw.queryForObject("select line_frozen_status from purchase_order_line where line_no=1",String.class)).isEqualTo("FROZEN");
        f.act(life,order,"lines/1/unfreeze",200);
        purchasePost(life+order+"/lines/999/close",f.command(po,order).put("lineId",UUID.randomUUID().toString()).toString(),404);
        f.act(life,order,"lines/1/unfreeze",409);
        f.act(life,order,"lines/2/close",200);
        var lockedState=f.snapshot();
        f.act(life,order,"lines/2/close",409);
        f.act(life,order,"lines/2/freeze",409);
        assertThat(f.snapshot()).isEqualTo(lockedState);
        raw.update("update purchase_order_line set line_frozen_status='FROZEN' where line_no=2");
        f.act(life,order,"lines/2/unfreeze",200);
        raw.update("update purchase_order_line set line_frozen_status='FROZEN' where line_no=2");
        f.act(life,order,"lines/2/unclose",200);
        f.act(life,order,"lines/2/close",409);
        f.act(life,order,"lines/2/unfreeze",200);
        f.act(life,order,"lines/2/close",200);
        f.act(life,order,"close",200);
        mvc.perform(get("/api/lists/purchase-order-form-list").session(session).header(HEADER,id)
            .param("view","detail").param("keyword",order)).andExpect(status().isOk())
            .andExpect(jsonPath("$.rows[0].closeStatus").value("CLOSED"))
            .andExpect(jsonPath("$.rows[0].frozenStatus").value("NORMAL"));
        f.act(life,order,"unclose",200);
        assertThat(raw.queryForList("select line_close_status from purchase_order_line order by line_no",String.class))
            .containsExactly("OPEN","CLOSED");
        var blue=f.audited(in,f.draft(f.line(po,order,1,10,w)));
        var part=f.line(in,blue,1,6,w);
        purchasePost(ret+"draft",f.draft(part,part),409);
        var returned=f.audited(ret,f.draft(f.line(in,blue,1,3,w)));
        f.act(in,blue,"red-reverse",409);
        var more=f.audited(in,f.draft(f.line(po,order,1,3,w)));
        f.act(ret,returned,"reverse",409);
        f.act(life,order,"freeze",200);
        var red=f.act(in,more,"red-reverse",201);
        purchasePost(ret+"draft",f.draft(f.line(in,more,1,1,w)),409);
        f.act(in,red,"audit",200);
        f.act(in,red,"reverse",200);
        f.act(in,red,"audit",200);
        assertThat(raw.queryForObject("select frozen_status from purchase_order",String.class)).isEqualTo("FROZEN");
        f.act(life,order,"unfreeze",200);
        var extra=f.audited(in,f.draft(f.line(po,order,1,3,w)));
        f.act(in,red,"reverse",409);
        f.act(life,order,"close",200);
        var old=f.audited(ret,f.draft(f.line(in,blue,1,1,w)));
        raw.update("update purchase_return set replenishment_basis=null where bill_no=?",old);
        raw.update("update purchase_order_line set received_qty=10 where line_no=1");
        var preview=mvc.perform(get(ret+old+"/replenishment-preview").session(session).header(HEADER,id))
            .andExpect(status().isOk()).andExpect(jsonPath("$.canConfirm").value(true)).andReturn().getResponse();
        var review=f.command(ret,old).put("snapshotToken","stale");
        var invalidReview=review.deepCopy();
        invalidReview.set("snapshotToken",json.readTree(preview.getContentAsByteArray()).required("snapshotToken"));
        for (Object reason:List.of(" ","\u00a0","\u200b",123,true,Map.of(),"测".repeat(1001))) {
            invalidReview.set("reason",json.valueToTree(reason));
            purchasePost(ret+old+"/replenishment-review",invalidReview.toString(),400);
        }
        purchasePost(ret+old+"/replenishment-review",review.toString(),409);
        review.set("snapshotToken",json.readTree(preview.getContentAsByteArray()).required("snapshotToken"));
        raw.update("update purchase_order_line set received_qty=9 where line_no=1");
        purchasePost(ret+old+"/replenishment-review",review.toString(),409);
        raw.update("update purchase_order_line set received_qty=10 where line_no=1");
        var concurrent=f.save(ret,f.draft(f.line(in,blue,1,1,w)));
        f.race(ret+old+"/replenishment-review",review.toString(),ret+concurrent+"/audit",
            f.command(ret,concurrent).toString(),200,200);
        review.set("expectedVersion",f.command(ret,old).get("expectedVersion"));
        purchasePost(ret+old+"/replenishment-review",review.toString(),409);
        assertThat(raw.queryForObject("select received_qty from purchase_order_line where line_no=1",Integer.class)).isEqualTo(8);
        assertThat(raw.queryForObject("select close_status from purchase_order",String.class)).isEqualTo("CLOSED");
        f.act(life,order,"unclose",200);
        var head=f.command(po,order);
        var row=head.deepCopy().put("lineId",raw.queryForObject("select id from purchase_order_line where line_no=1",String.class));
        f.race(life+order+"/close",head.toString(),life+order+"/lines/1/freeze",row.toString(),200,409);
        assertThat(raw.queryForObject("select close_status||line_frozen_status from purchase_order o join purchase_order_line l on l.order_id=o.id where line_no=1",String.class))
            .isIn("CLOSEDNORMAL","OPENFROZEN");
        // Each contender starts from an audited blue receipt without a red or return reservation.
        for (var currency:List.of("CNY","USD")) {
            var seed=f.draft(plain).replace("CNY",currency);
            var fresh=f.audited(in,seed);
            var save=f.draft(f.line(in,fresh,1,1,w)).replace("CNY",currency);
            f.race(in+fresh+"/red-reverse",f.command(in,fresh).toString(),ret+"draft",save,201,409);
            assertThat(raw.queryForObject("""
                select (select count(*) from purchase_in where red_source_bill_id=(select id from purchase_in where bill_no=?))
                     + (select count(*) from purchase_return_line where source_in_no=?)
                """,Integer.class,fresh,fresh)).isOne();
        }
        // Force the second warehouse to fail after the first balance and ledger write.
        var warehouses=raw.queryForList("select code from md_warehouse where code in ('CK-002','CK-003') order by id",String.class);
        var w1=warehouses.getFirst();
        var w2=warehouses.getLast();
        var pair=f.audited(po,f.draft(f.line(po,null,1,10,w1),f.line(po,null,2,10,w2)));
        var a=f.line(po,pair,1,5,w1);
        var b=f.line(po,pair,2,5,w2);
        var left=f.save(in,f.draft(a,b));
        var right=f.save(in,f.draft(b,a));
        f.race(in+left+"/audit",f.command(in,left).toString(),in+right+"/audit",f.command(in,right).toString(),200,200);
        raw.update("update inv_stock_balance set qty_available=0,qty_on_hand=0 where warehouse_id=(select id from md_warehouse where code=?)",w2);
        // Sequence increments survive rollback. Verify the first debit ran in each transaction.
        assertThat(raw.queryForObject("select count(*) from purchase_in where bill_no in (?,?) and status='AUDITED'",Integer.class,left,right)).isEqualTo(2);
        String before, refund;
        try {
            raw.execute("create sequence s3_debits");
            raw.execute("""
                create function s3_count() returns trigger language plpgsql security definer set search_path=pg_catalog as $$
                begin perform nextval('public.s3_debits'); return new; end $$
                """);
            raw.execute("create trigger s3_count after insert on inv_stock_txn for each row execute function s3_count()");
            before=f.snapshot();
            f.act(in,left,"reverse",409);
            assertThat(f.snapshot()).isEqualTo(before);
            refund=f.save(ret,f.draft(f.line(in,left,1,1,w1),f.line(in,left,2,1,w2)));
            before=f.snapshot();
            f.act(ret,refund,"audit",409);
            assertThat(f.snapshot()).isEqualTo(before);
            var shortage=f.act(in,right,"red-reverse",201);
            before=f.snapshot();
            f.act(in,shortage,"audit",409);
            assertThat(f.snapshot()).isEqualTo(before);
            assertThat(raw.queryForObject("select last_value from s3_debits",Integer.class)).isEqualTo(3);
            var prior=f.command(in,right).path("expectedVersion").asLong();
            purchasePost(in+shortage+"/void",f.command(in,shortage).put("username",owner)
                .put("password",System.getenv("JDY_BOOTSTRAP_PASSWORD")).toString(),200);
            assertThat(f.command(in,right).path("expectedVersion").asLong()).isEqualTo(prior+1);
            raw.update("update inv_stock_balance set qty_available=10,qty_on_hand=10 where warehouse_id=(select id from md_warehouse where code=?)",w2);
        } finally {
            raw.execute("drop trigger if exists s3_count on inv_stock_txn");
            raw.execute("drop function if exists s3_count()");
            raw.execute("drop sequence if exists s3_debits");
        }
        f.act(ret,refund,"audit",200);
        f.act(ret,refund,"reverse",200);
        f.act(in,right,"reverse",200);
        var foreign=f.draft(plain).replace("CNY","USD").replace("\"exchangeRate\":1","\"exchangeRate\":7.123456");
        var usd=f.audited(in,foreign);
        var usdRed=f.act(in,usd,"red-reverse",201);
        f.act(in,usdRed,"audit",200);
        f.act(in,usdRed,"reverse",200);
        var usd2=f.audited(in,foreign);
        var usdReturn=f.audited(ret,f.draft(f.line(in,usd2,1,1,w)).replace("CNY","USD")
            .replace("\"exchangeRate\":1","\"exchangeRate\":7.123456"));
        f.act(ret,usdReturn,"reverse",200);
        assertThat(raw.queryForObject("""
            select count(*) from inv_stock_txn r join inv_stock_txn t on t.id=r.reversal_of_txn_id
            where r.source_bill_line_id=t.source_bill_line_id and r.qty_delta=-t.qty_delta
              and r.source_bill_id=t.source_bill_id and r.product_id=t.product_id and r.warehouse_id=t.warehouse_id
            """,Integer.class)).isEqualTo(7);
        // A prior reservation makes only its own audit eligible. Check both directions separately.
        var reserved=f.audited(in,f.draft(plain));
        var reservedReturn=f.save(ret,f.draft(f.line(in,reserved,1,1,w)));
        f.race(in+reserved+"/red-reverse",f.command(in,reserved).toString(),ret+reservedReturn+"/audit",
            f.command(ret,reservedReturn).toString(),200,409);
        assertThat(raw.queryForObject("select status from purchase_return where bill_no=?",String.class,reservedReturn)).isEqualTo("AUDITED");
        var reservedBlue=f.audited(in,f.draft(plain));
        var reservedRed=f.act(in,reservedBlue,"red-reverse",201);
        f.race(in+reservedRed+"/audit",f.command(in,reservedRed).toString(),ret+"draft",
            f.draft(f.line(in,reservedBlue,1,1,w)),200,409);
        assertThat(raw.queryForObject("select status from purchase_in where bill_no=?",String.class,reservedRed)).isEqualTo("AUDITED");
        assertThat(raw.queryForObject("select count(*) from purchase_return_line where source_in_no=?",Integer.class,reservedBlue)).isZero();
        var legacy=f.audited(in,f.draft(plain));
        raw.update("update purchase_in_line set original_unit_price=null,tax_included=null where bill_id=(select id from purchase_in where bill_no=?)",legacy);
        var legacyRed=f.act(in,legacy,"red-reverse",201);
        f.act(in,legacyRed,"audit",200);
        var coexist=f.save(ret,f.draft(f.line(in,blue,1,1,w)));
        raw.update("update purchase_return_line set source_in_no=? where bill_id=(select id from purchase_return where bill_no=?)",legacy,coexist);
        before=f.snapshot();
        f.act(in,legacyRed,"reverse",409);
        assertThat(f.snapshot()).isEqualTo(before);
        var released=f.audited(in,foreign);
        var obsolete=f.act(in,released,"red-reverse",201);
        var stale=f.command(in,released);
        mvc.perform(delete(in+obsolete).session(session).header(HEADER,id).contentType("application/json")
            .content(f.command(in,obsolete).toString())).andExpect(status().isOk());
        assertThat(purchasePost(in+released+"/red-reverse",stale.toString(),409).path("code").asText())
            .isEqualTo("PURCHASE_VERSION_CONFLICT");
        assertThat(raw.queryForObject("""
            select count(*) from sys_operation_log a join sys_operation_log b
              on a.after_state->>'correlationId'=b.after_state->>'correlationId'
            where a.target_no=? and a.action_code='DELETE' and b.target_no=? and b.action_code='RELEASE_RED'
              and b.after_state->'sourceNos'->>0=? and b.after_state->>'changeReason' is not null
            """,Integer.class,obsolete,released,obsolete)).isOne();
        var batchPath="/api/document-lifecycle/purchaseIn/actions/batch/";
        var batch=json.createObjectNode();
        var targets=batch.putArray("targets");
        for (int n=0;n<2;n++) {
            var no=f.save(in,f.draft(plain));
            var entry=f.command(in,no);
            targets.addObject().put("billNo",no).put("documentId",entry.path("id").asText()).put("expectedVersion",n);
        }
        for (var action:List.of("audit","reverse","delete")) {
            String url=batchPath+action;
            for (var request:List.of(post(url),post(url).header(HEADER,other)))
                mvc.perform(request.session(session).contentType("application/json").content(batch.toString())).andExpect(status().isConflict());
            var grant="update sys_permission set enabled=? where role_id=(select id from sys_role where code='ADMIN') and permission_code=?";
            try {
                platform.update(grant,false,"purchase.in."+action);
                purchasePost(url,batch.toString(),403);
            } finally { platform.update(grant,true,"purchase.in."+action); }
            purchasePost(url.replace("purchaseIn","salesOut"),batch.toString(),400);
            var invalid=batch.deepCopy();
            var list=invalid.putArray("targets");
            purchasePost(url,invalid.toString(),400);
            list.add(targets.get(0)).add(targets.get(0));
            purchasePost(url,invalid.toString(),400);
            list.removeAll();
            for(int n=0;n<=100;n++) list.addObject().put("billNo","N"+n).put("id",UUID.randomUUID().toString()).put("expectedVersion",0);
            purchasePost(url,invalid.toString(),400);
        }
        for(var doc:Map.of(po,order,in,blue,ret,returned).entrySet()) {
            var api=doc.getKey();
            String type=api.equals(po)?"purchaseOrder":api.equals(in)?"purchaseIn":"purchaseReturn";
            for (Object reason:List.of(" ","\u00a0","\u2007\u202f\u200b\u200c\u200d\ufeff",123,true,Map.of(),"后".repeat(1001))) {
                var single=f.command(api,doc.getValue()).put("billNo",doc.getValue());
                single.set("reason",json.valueToTree(reason));
                var group=json.createObjectNode();
                group.set("reason",single.get("reason"));
                group.putArray("targets").add(single);
                purchasePost(api+doc.getValue()+"/reverse",single.toString(),400);
                mvc.perform(delete(api+doc.getValue()).session(session).header(HEADER,id).contentType("application/json")
                    .content(single.toString())).andExpect(status().isBadRequest());
                if (api.equals(in)) purchasePost(in+blue+"/red-reverse",single.toString(),400);
                purchasePost((api.equals(po)?life:api)+doc.getValue()+"/void",single.toString(),400);
                if (api.equals(po)) for(var verb:List.of("close","freeze")) {
                    purchasePost(life+order+"/"+verb,single.toString(),400);
                    purchasePost(life+"actions/batch/"+verb,group.toString(),400);
                }
                for(var verb:List.of("reverse","delete","void"))
                    purchasePost(batchPath.replace("purchaseIn",type)+verb,group.toString(),400);
            }
        }
        var holder=platform.queryForMap("insert into sys_user(username,display_name,password_hash) select ?,'锁测试',password_hash from sys_user where username=? returning id,session_generation","lock_"+UUID.randomUUID(),owner);
        var scope=UUID.randomUUID();
        try {
            platform.update("insert into sys_session_account_scope(session_token,user_id,account_set_id,scope_token) values(?,?,?::uuid,?)",scope,holder.get("id"),id,UUID.randomUUID());
            raw.update("""
                insert into doc_edit_lock(document_type,bill_no,holder_user_id,holder_username,holder_display_name,expires_at,holder_generation)
                values ('purchaseIn',?,?,'other','锁测试',now()+interval '1 hour',?)
                """,targets.get(1).path("billNo").asText(),holder.get("id"),holder.get("session_generation"));
            before=f.snapshot();
            assertThat(purchasePost(batchPath+"audit",batch.toString(),423).path("error").asText()).contains("LOCKED");
            assertThat(f.snapshot()).isEqualTo(before);
            raw.update("update doc_edit_lock set bill_no='actions' where holder_user_id=?",holder.get("id"));
            purchasePost(batchPath+"audit",batch.toString(),409);
        } finally {
            raw.update("delete from doc_edit_lock where holder_user_id=?",holder.get("id"));
            platform.update("delete from sys_session_account_scope where session_token=?",scope);
            platform.update("delete from sys_user where id=?",holder.get("id"));
        }
        before=f.snapshot();
        purchasePost(batchPath+"audit",batch.toString(),409);
        assertThat(f.snapshot()).isEqualTo(before);
        ((com.fasterxml.jackson.databind.node.ObjectNode)targets.get(1)).put("expectedVersion",0);
        assertThat(purchasePost(batchPath+"audit",batch.toString(),200).path("count").asInt()).isEqualTo(2);
        var firstTarget=(com.fasterxml.jackson.databind.node.ObjectNode)targets.get(0);
        firstTarget.set("id",firstTarget.remove("documentId"));
        targets.forEach(targetRow->((com.fasterxml.jackson.databind.node.ObjectNode)targetRow).put("expectedVersion",1));
        purchasePost(batchPath+"reverse",batch.toString(),400);
        purchasePost(batchPath+"reverse",batch.put("reason","整批核查").toString(),200);
        targets.forEach(item->((com.fasterxml.jackson.databind.node.ObjectNode)item).put("expectedVersion",2));
        // Reversed receipts still have historical postings and cannot be voided.
        batch.put("username",owner).put("password",System.getenv("JDY_BOOTSTRAP_PASSWORD"));
        purchasePost(batchPath+"void",batch.toString(),409);
        targets.removeAll();
        for (int i=0;i<2;i++) {
            var fresh=f.save(in,f.draft(plain));
            targets.add(f.command(in,fresh).put("billNo",fresh));
        }
        purchasePost(batchPath+"void",batch.toString(),200);
        for(var item:targets) assertThat(raw.queryForObject("select status from purchase_in where bill_no=?",String.class,item.get("billNo").asText())).isEqualTo("VOID");
        var blocked=f.audited(in,foreign);
        raw.update("update purchase_in set fx_status='LEGACY_UNKNOWN',legacy_fx_source=true,exchange_rate=null,"
            +"base_amount=null,base_net_amount=null,base_tax_amount=null where bill_no=?",blocked);
        f.act(in,blocked,"red-reverse",409);
        purchasePost(ret+"draft",f.draft(f.line(in,blocked,1,1,w)),409);
        assertThat(raw.queryForObject("select count(*) from inv_stock_txn where unit_cost is not null or amount<>0",Integer.class)).isZero();
        assertThat(raw.queryForObject("select deadlocks from pg_stat_database where datname=current_database()",Integer.class)).isZero();

        String tracking="/api/lists/purchase-order-tracking";
        for (var path:List.of(tracking,tracking+"/export.csv","/api/lists/purchase-summary-report","/api/lists/purchase-summary-report/export.csv")) {
            mvc.perform(get(path).session(session)).andExpect(status().isConflict());
            mvc.perform(get(path).session(session).header(HEADER,other)).andExpect(status().isConflict());
        }
        for (var path:List.of(tracking,tracking+"/export.csv")) {
            for (var invalid:List.of(Map.of("displayMode","BAD"), Map.of("columnFilters","{"),
                    Map.of("columnFilters","{\"unknown\":\"x\"}"),Map.of("columnFilters","{\"billDateFrom\":\"2026-02-30\"}"),
                    Map.of("columnFilters","{\"planDeliveryDateTo\":\"+10000-01-01\"}"),
                    Map.of("columnFilters","{\"billDateFrom\":\"0000-01-01\"}"),Map.of("sortField","bad"),
                    Map.of("sortField","lineNo","sortOrder","invalid"))) {
                var invalidGet=get(path).session(session).header(HEADER,id);
                invalid.forEach(invalidGet::param);
                mvc.perform(invalidGet).andExpect(status().isBadRequest())
                    .andExpect(content().contentTypeCompatibleWith("application/json"))
                    .andExpect(header().doesNotExist("Content-Disposition")).andExpect(jsonPath("$.status").value(400));
            }
        }
        var tracked=f.audited(po,f.draft(plain,plain,plain));
        var six=f.audited(in,f.draft(f.line(po,tracked,1,6,w)));
        var four=f.audited(in,f.draft(f.line(po,tracked,1,4,w)));
        var correction=f.act(in,four,"red-reverse",201);
        f.act(in,correction,"audit",200);
        var two=f.audited(ret,f.draft(f.line(in,six,1,2,w)));
        raw.update("update purchase_return set replenishment_basis=null where bill_no=?",two);
        raw.update("update purchase_order_line set received_qty=6,plan_delivery_date=current_date-1 where order_id=(select id from purchase_order where bill_no=?) and line_no=1",tracked);
        class Tracking {
            void check(int pending,int remaining) throws Exception {
                mvc.perform(get(tracking).session(session).header(HEADER,id).param("keyword",tracked)
                    .param("pageSize","1").param("sortField","lineNo"))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.total").value(3))
                    .andExpect(jsonPath("$.rows[0].grossReceivedQty").value("6"))
                    .andExpect(jsonPath("$.rows[0].returnedQty").value("2"))
                    .andExpect(jsonPath("$.rows[0].netReceivedQty").value("4"))
                    .andExpect(jsonPath("$.rows[0].pendingReviewQty").value(""+pending))
                    .andExpect(jsonPath("$.rows[0].remainingQty").value(""+remaining))
                    .andExpect(jsonPath("$.rows[0].overdue").value(remaining==0?"否":"是"));
            }
        }
        var trackingCheck=new Tracking();
        trackingCheck.check(2,4);
        var confirm=mvc.perform(get(ret+two+"/replenishment-preview").session(session).header(HEADER,id))
            .andExpect(status().isOk()).andReturn().getResponse();
        var confirmBody=f.command(ret,two);
        confirmBody.set("snapshotToken",json.readTree(confirm.getContentAsByteArray()).required("snapshotToken"));
        purchasePost(ret+two+"/replenishment-review",confirmBody.toString(),200);
        trackingCheck.check(0,6);
        f.act(life,tracked,"freeze",200);
        trackingCheck.check(0,0);
        mvc.perform(get(tracking).session(session).header(HEADER,id).param("keyword",tracked)
            .param("page","5").param("pageSize","1")).andExpect(status().isOk())
            .andExpect(jsonPath("$.rows").isEmpty()).andExpect(jsonPath("$.totals[0].orders").value(1))
            .andExpect(jsonPath("$.totals[0].matched").value(3));
        var csv=mvc.perform(get(tracking+"/export.csv").session(session).header(HEADER,id)
            .param("keyword",tracked).param("pageSize","1")).andExpect(status().isOk())
            .andReturn().getResponse().getContentAsString(java.nio.charset.StandardCharsets.UTF_8);
        assertThat(csv.lines().filter(line->line.contains(tracked)).count()).isEqualTo(3);
        assertThat(csv).contains("全部合计","单位合计","币种合计","未约定");

        String readGrant="UPDATE sys_permission SET enabled=? WHERE role_id=(SELECT id FROM sys_role WHERE code='ADMIN') AND permission_code='purchase.order.read'";
        try {
            platform.update(readGrant,false);
            for (var path:List.of(tracking,tracking+"/export.csv","/api/lists/purchase-summary-report","/api/lists/purchase-summary-report/export.csv"))
                mvc.perform(get(path).session(session).header(HEADER,id)).andExpect(status().isForbidden());
        } finally { platform.update(readGrant,true); }

        var staleLine=f.command(po,tracked).put("lineId",raw.queryForObject(
            "select id from purchase_order_line where order_id=(select id from purchase_order where bill_no=?) and line_no=1",String.class,tracked));
        f.act(life,tracked,"unfreeze",200);
        purchasePost(life+tracked+"/lines/1/close",staleLine.toString(),409);
        var incoming=f.save(in,f.draft(f.line(po,tracked,1,1,w)));
        String updatePermission="UPDATE sys_permission SET enabled=? WHERE role_id=(SELECT id FROM sys_role WHERE code='ADMIN') AND permission_code=?";
        var closeLine=f.command(po,tracked);
        closeLine.set("lineId",staleLine.get("lineId"));
        for (String grantName:List.of("purchase.in.create","purchase.order.audit","purchase.in.read")) {
            try {
                platform.update(updatePermission,false,grantName);
                if (grantName.equals("purchase.in.create")) purchasePost(in+"draft",f.draft(plain),403);
                else if (grantName.equals("purchase.order.audit")) purchasePost(life+tracked+"/lines/1/close",closeLine.toString(),403);
                else assertThat(purchasePost(life+tracked+"/lines/1/close",closeLine.toString(),409).path("message").asText())
                    .contains("草稿入库单").doesNotContain(incoming);
            } finally { platform.update(updatePermission,true,grantName); }
        }
        var incoming2=f.save(in,f.draft(f.line(po,tracked,2,1,w)));
        var request=new ListQueryRequest("purchase-order-tracking",tracked,"",1,1,"header","lineNo","asc",
            "","","","","","","current","","",false);
        var manager=context.getBean("tenantTransactionManager",org.springframework.transaction.PlatformTransactionManager.class);
        var queue=new ArrayDeque<>(List.of(incoming,incoming2));
        var intercepted=org.mockito.Mockito.spy(tenant);
        org.mockito.Mockito.doAnswer(call->{
            Object result=call.callRealMethod();
            if (((String)call.getArgument(0)).contains("GROUP BY GROUPING SETS") && !queue.isEmpty()) {
                var nextReceipt=queue.remove();
                try(var executor=java.util.concurrent.Executors.newSingleThreadExecutor()) {
                    executor.submit(()->f.act(in,nextReceipt,"audit",200)).get(15,java.util.concurrent.TimeUnit.SECONDS);
                }
            }
            return result;
        }).when(intercepted).queryForList(org.mockito.ArgumentMatchers.anyString(),org.mockito.ArgumentMatchers.any(Object[].class));
        var trackingQuery=new PurchaseOrderTrackingQuery(intercepted,manager);
        try {
            TenantContext.setTenant(platform.queryForMap(AccountSetView.SELECT+" FROM sys_account_set a WHERE code='S3FIX'"));
            var stable=trackingQuery.query(request,null,null,null);
            assertThat(stable.rows().getFirst().get("remainingQty").toString()).isEqualTo("6");
            assertThat(stable.totals().stream().filter(g->"单位合计".equals(g.get("billNo"))).findFirst().orElseThrow()
                .get("remainingQty").toString()).isEqualTo("26");
            var output=new java.io.ByteArrayOutputStream();
            trackingQuery.export(request,"BOTH",output);
            assertThat(queue).isEmpty();
            var records=output.toString(java.nio.charset.StandardCharsets.UTF_8).lines().toList();
            assertThat(records.get(2).split(",")[3]).isEqualTo(com.jdy.erp.shared.application.CsvSafety.cell(10));
            assertThat(records.stream().filter(r0->r0.contains("单位合计")).findFirst().orElseThrow().split(",")[3]).isEqualTo(com.jdy.erp.shared.application.CsvSafety.cell(25));
            assertThatThrownBy(()->trackingQuery.export(request,"OWN",new java.io.OutputStream(){
                public void write(int value) throws java.io.IOException { throw new java.io.IOException("disconnect"); }
            })).isInstanceOf(java.io.UncheckedIOException.class);
            assertThat(org.springframework.transaction.support.TransactionSynchronizationManager.hasResource(tenant.getDataSource())).isFalse();
            TenantContext.setTenant(platform.queryForMap(AccountSetView.SELECT+" FROM sys_account_set a WHERE code='FIRST'"));
            assertThat(trackingQuery.query(request,null,null,null).rows().stream()
                .anyMatch(item->staleLine.path("id").asText().equals(item.get("orderId").toString()))).isFalse();
        } finally { TenantContext.clear(); }

        var fxOrder=f.audited(po,foreign);
        String historic=raw.queryForObject("select supplier_name_snapshot from purchase_order where bill_no=?",String.class,tracked);
        raw.update("update md_supplier set name='改名后的供应商' where code='GYS-001'");
        raw.update("update purchase_order set supplier_name_snapshot=null,fx_status='LEGACY_UNKNOWN',exchange_rate=null,"
            +"base_amount=null,base_net_amount=null,base_tax_amount=null where bill_no=?",fxOrder);
        raw.update("update purchase_order_line set product_unit_snapshot=case line_no when 1 then '箱' when 2 then ' ' else '只' end "
            +"where order_id=(select id from purchase_order where bill_no=?)",tracked);
        var groups=mvc.perform(get(tracking).session(session).header(HEADER,id).param("page","999").param("pageSize","1"))
            .andExpect(status().isOk()).andExpect(jsonPath("$.rows").isEmpty()).andReturn().getResponse();
        var summaryGroups=json.readTree(groups.getContentAsByteArray()).required("totals");
        assertThat(summaryGroups.get(0).path("matched").asInt()).isGreaterThan(3);
        assertThat(summaryGroups.get(0).path("missingFxOrders").asInt()).isPositive();
        mvc.perform(get(tracking).session(session).header(HEADER,id).param("keyword",fxOrder))
            .andExpect(status().isOk()).andExpect(jsonPath("$.rows[0].exchangeRate").value("缺汇率，未折算"))
            .andExpect(jsonPath("$.rows[0].supplier").value("历史未留存"))
            .andExpect(jsonPath("$.rows[0].overdue").value("否"))
            .andExpect(jsonPath("$.totals[0].baseAmount").doesNotExist());
        mvc.perform(get(tracking).session(session).header(HEADER,id).param("keyword",tracked))
            .andExpect(status().isOk()).andExpect(jsonPath("$.rows[0].supplier").value(historic))
            .andExpect(jsonPath("$.rows[0].currentSupplier").value("改名后的供应商"));
        var report=mvc.perform(get("/api/lists/purchase-summary-report").session(session).header(HEADER,id))
            .andExpect(status().isOk()).andReturn().getResponse();
        assertThat(json.readTree(report.getContentAsByteArray()).toString())
            .contains(historic,"改名后的供应商","历史未留存","缺汇率，未折算");

        class Pages {
            com.fasterxml.jackson.databind.JsonNode read(String keyword,int page) throws Exception {
                return json.readTree(mvc.perform(get(tracking).session(session).header(HEADER,id)
                    .param("keyword",keyword).param("page",""+page).param("pageSize","150")
                    .param("sortField","lineNo").param("sortOrder","ASC")).andExpect(status().isOk())
                    .andReturn().getResponse().getContentAsByteArray());
            }
        }
        var pages=new Pages();
        var none=pages.read("absent-fixture",1);
        assertThat(none.path("total").asInt()).isZero();
        assertThat(none.at("/totals/0/matched").asInt(-1)).isZero();
        assertThat(none.at("/totals/0/orders").asInt(-1)).isZero();
        assertThat(none.at("/totals/0/baseAmount").isNull()).isTrue();
        assertThat(pages.read(fxOrder,1).at("/rows/0/remainingQty").asText()).isEqualTo("0");
        raw.update("""
            INSERT INTO purchase_order_line
            SELECT (jsonb_populate_record(NULL::purchase_order_line,to_jsonb(l) ||
              jsonb_build_object('id',gen_random_uuid(),'line_no',1000+n,'received_qty',0,
                'product_name_snapshot','S4BULK'))).*
            FROM purchase_order_line l JOIN purchase_order o ON o.id=l.order_id
            CROSS JOIN generate_series(1,150) n WHERE o.bill_no IN (?,?) AND l.line_no=1
            """,tracked,fxOrder);
        raw.update("""
            UPDATE purchase_order_line l SET product_unit_snapshot=case when o.currency='USD' then ' ' else '箱' end
            FROM purchase_order o WHERE o.id=l.order_id AND l.product_name_snapshot='S4BULK'
            """);
        var first=pages.read("S4BULK",1);
        var second=pages.read("S4BULK",2);
        var beyond=pages.read("S4BULK",3);
        assertThat(first.path("rows").size()).isEqualTo(150);
        assertThat(second.path("rows").size()).isEqualTo(150);
        assertThat(beyond.path("rows").size()).isZero();
        var totals=first.required("totals");
        assertThat(second.required("totals")).isEqualTo(totals);
        assertThat(beyond.required("totals")).isEqualTo(totals);
        assertThat(totals.size()).isEqualTo(5);
        assertThat(totals.get(0).path("matched").asInt()).isEqualTo(300);
        assertThat(totals.get(0).path("orders").asInt()).isEqualTo(2);
        assertThat(totals.get(0).path("missingFxCount").asInt()).isEqualTo(150);
        assertThat(totals.get(0).path("missingFxOrders").asInt()).isOne();
        assertThat(totals.get(1).path("unit").asText()).isEqualTo("箱");
        assertThat(totals.get(2).path("unit").asText()).isEqualTo("未知单位");
        assertThat(totals.get(3).path("currency").asText()).isEqualTo("CNY");
        assertThat(totals.get(4).path("currency").asText()).isEqualTo("USD");
        for(int k=1;k<=2;k++) {
            assertThat(totals.get(k).path("orderQty").asText()).isEqualTo("1500");
            assertThat(totals.get(k).path("remainingQty").asText()).isEqualTo(k==1?"1500":"0");
            assertThat(totals.get(k+2).path("amount").asText()).isEqualTo("3000");
        }
        var reconciled=json.readTree(mvc.perform(get("/api/lists/purchase-summary-report").session(session).header(HEADER,id))
            .andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray());
        int matchedGroups=0;
        for (var group:reconciled.required("rows")) {
            if (!group.path("productName").asText().contains("S4BULK")) continue;
            matchedGroups++;
            boolean unknown=group.path("currency").asText().equals("USD");
            assertThat(group.path("unit").asText()).isEqualTo(unknown?"未知单位":"箱");
            assertThat(group.path("remainingQty").asInt()).isEqualTo(unknown?0:1505);
            if(unknown) {
                assertThat(group.path("missingFxCount").asInt()).isEqualTo(150);
                assertThat(group.path("knownBaseOrderAmount").isNull()).isTrue();
            }
        }
        assertThat(matchedGroups).isEqualTo(2);
        for (String mode:List.of("OWN","PARTNER","BOTH")) {
            var body=mvc.perform(get(tracking+"/export.csv").session(session).header(HEADER,id)
                .param("displayMode",mode).param("pageSize","1").param("keyword","S4BULK"))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString(java.nio.charset.StandardCharsets.UTF_8);
            var records=body.lines().toList();
            assertThat(records.size()).isEqualTo(306);
            assertThat(records.getFirst()).startsWith("\ufeff");
            assertThat(records.getFirst().contains("对方料号")).isEqualTo(!mode.equals("OWN"));
            assertThat(records.getFirst().contains("物料编码")).isEqualTo(!mode.equals("PARTNER"));
            for(int k=0;k<5;k++) assertThat(records.get(301+k)).contains(totals.get(k).path("billNo").asText());
        }
        var bulk=new ListQueryRequest("purchase-order-tracking","S4BULK","",1,1,"header","lineNo","asc",
            "","","","","","","current","","",true);
        try {
            TenantContext.setTenant(platform.queryForMap(AccountSetView.SELECT+" FROM sys_account_set a WHERE code='S3FIX'"));
            var sink=new java.io.OutputStream() {
                int count;
                boolean inCursor;
                public void write(int value) throws java.io.IOException {
                    if (++count==20000) {
                        inCursor=StackWalker.getInstance().walk(frames->frames.anyMatch(frame->
                            frame.getClassName().contains("JdbcTemplate") && frame.getMethodName().equals("query")));
                        throw new java.io.IOException("cursor disconnected");
                    }
                }
            };
            assertThatThrownBy(()->trackingQuery.export(bulk,"BOTH",sink)).isInstanceOf(java.io.UncheckedIOException.class);
            assertThat(sink.inCursor).isTrue();
            assertThat(org.springframework.transaction.support.TransactionSynchronizationManager.hasResource(tenant.getDataSource())).isFalse();
            assertThat(tenant.queryForObject("select 1",Integer.class)).isOne();
        } finally { TenantContext.clear(); }
    }

    @Test void trackingCsvSafety() {
        for (var prefix:List.of(" ","\uFEFF","\u0001","\t","\r\n"))
            for (var formula:List.of("=1","+2","-3","@a"))
                assertThat(com.jdy.erp.shared.application.CsvSafety.cell(prefix+formula)).startsWith("\"'");
        assertThat(com.jdy.erp.shared.application.CsvSafety.cell(-3)).isEqualTo("\"-3\"");
        assertThat(com.jdy.erp.shared.application.CsvSafety.cell("a\"\nb")).isEqualTo("\"a\"\"\nb\"");
    }
}
