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
}
