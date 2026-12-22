package com.jdy.erp;

import com.jdy.erp.system.tenant.*;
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
    @TestComponent @RestController
    static class FailureEndpoint {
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
        assertThat(System.getenv("JDY_DB_URL")).isEqualTo("jdbc:postgresql://127.0.0.1:55441/erp_platform");
        mvc=MockMvcBuilders.webAppContextSetup(context).build();
        id=platform.queryForObject("SELECT id::text FROM sys_account_set WHERE code='FIRST'",String.class);
        var body=new com.fasterxml.jackson.databind.ObjectMapper().writeValueAsString(Map.of(
            "username",owner,"password",System.getenv("JDY_BOOTSTRAP_PASSWORD"),"accountSetCode","FIRST"));
        session=(MockHttpSession)mvc.perform(post("/api/system/login").contentType("application/json").content(body))
            .andExpect(status().isOk()).andReturn().getRequest().getSession(false);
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

    @Test void redCreator() throws Exception {
        try {
            TenantContext.setTenant(platform.queryForMap(AccountSetView.SELECT+" FROM sys_account_set a WHERE code='FIRST'"));
            tenant.update("INSERT INTO md_customer(code,name) VALUES ('XREV','XREV')");
            tenant.update("INSERT INTO sales_out(bill_no,customer_id,bill_date,status) SELECT 'XREV',id,current_date,'AUDITED' FROM md_customer WHERE code='XREV'");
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
        for (String version:List.of("1","2")) {
            var old=org.flywaydb.core.Flyway.configure().dataSource(raw.getDataSource())
                .locations("classpath:db/tenant/migration").target(version).cleanDisabled(false).load();
            old.clean();
            old.migrate();
            raw.update("INSERT INTO tenant_runtime_state(account_set_id,database_id,account_set_code) VALUES (?,?,'BOMUP')",
                identity.get("account_set_id"),identity.get("database_id"));
            raw.execute(grants);
            raw.execute("ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM "+runtime);
            raw.update("UPDATE md_product SET oe_no='００ab-12 / 3.4' WHERE code='CP-001'");
            platform.update("UPDATE sys_account_set SET migration_version=? WHERE code='BOMUP'",version);
            lifecycle.afterSingletonsInstantiated();
            assertThat(raw.queryForObject("select count(*) from flyway_schema_history where version='3'",Integer.class)).isZero();
            raw.execute("CREATE TABLE md_product_oe(blocker int)");
            mvc.perform(patch(toggle).session(session).contentType("application/json").content("{\"enabled\":true}"))
                .andExpect(status().isConflict());
            assertThat(platform.queryForObject("select status from sys_account_set where code='BOMUP'",String.class)).isEqualTo("DISABLED");
            raw.execute("DROP TABLE md_product_oe");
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
            assertThat(platform.queryForObject("select migration_version from sys_account_set where code='BOMUP' and enabled and status='READY'",String.class)).isEqualTo("3");
            assertThat(raw.queryForObject("select count(*) from flyway_schema_history where version='2' and success",Integer.class)).isOne();
            assertThat(raw.queryForObject("SELECT oe_no FROM md_product_oe WHERE is_primary AND oe_no_norm='00AB1234'",String.class)).isEqualTo("００ab-12 / 3.4");
            for (String table:List.of("md_product_oe","md_vehicle_model","md_product_vehicle")) {
                for (String perm:List.of("SELECT","INSERT","UPDATE","DELETE","TRUNCATE")) {
                    assertThat(raw.queryForObject("SELECT has_table_privilege(?,?,?)",Boolean.class,runtime,table,perm))
                        .isEqualTo(!perm.equals("TRUNCATE"));
                }
            }
            if (version.equals("1")) mvc.perform(patch(toggle).session(session).contentType("application/json")
                .content("{\"enabled\":false}")).andExpect(status().isOk());
        }
        assertThat(raw.queryForObject("select pg_get_constraintdef(oid) from pg_constraint where conname='ck_md_import_batch_type'",String.class)).contains("bomUpgrade","'bom'");
        raw.update("update md_product set is_produce=true,default_warehouse_id=w.id,default_warehouse_code=w.code from md_warehouse w where w.code='CK-001'");
        var body=new com.fasterxml.jackson.databind.ObjectMapper().writeValueAsString(Map.of(
            "username",owner,"password",System.getenv("JDY_BOOTSTRAP_PASSWORD"),"accountSetCode","BOMUP"));
        var other=(MockHttpSession)mvc.perform(post("/api/system/login").contentType("application/json").content(body))
            .andExpect(status().isOk()).andReturn().getRequest().getSession(false);
        String fit="/api/master-data/fitment/products/"+raw.queryForObject("select id from md_product where code='CP-001'",UUID.class);
        mvc.perform(get(fit)).andExpect(status().isUnauthorized());
        mvc.perform(get(fit).session(other)).andExpect(status().isConflict()).andExpect(header().string("X-Account-Conflict","true"));
        mvc.perform(get(fit).session(other).header(HEADER,id)).andExpect(status().isConflict());
        mvc.perform(get(fit).session(other).header(HEADER,targetId)).andExpect(status().isOk())
            .andExpect(jsonPath("$.oes[0].oeNo").value("００ab-12 / 3.4"));
        assertThat(platform.queryForObject("select count(*) from sys_permission_catalog where permission_code like 'master.fitment.%' and enabled",Integer.class)).isEqualTo(2);
        raw.update("update md_product set enabled=true where code='CP-001'");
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
        String bomId=raw.queryForObject("SELECT id::text FROM prod_bom",String.class);
        mvc.perform(get("/api/production/boms/"+bomId).session(other).header(HEADER,targetId))
            .andExpect(status().isOk()).andExpect(jsonPath("$.vehicleSummary").value("新车型"))
            .andExpect(jsonPath("$.oeDetails").exists());
        assertThat(raw.queryForObject("select count(*) from md_import_batch where bom_summary is not null and status='COMMITTED'",Integer.class)).isOne();
    }
}
