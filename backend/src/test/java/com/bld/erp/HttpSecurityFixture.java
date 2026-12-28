package com.bld.erp;

import com.bld.erp.system.tenant.*;
import com.bld.erp.reports.application.PrintRegistry;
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
@Import(HttpSecurityFixture.FailureEndpoint.class)
abstract class HttpSecurityFixture {
    @org.springframework.test.context.DynamicPropertySource
    static void isolatedDatabase(org.springframework.test.context.DynamicPropertyRegistry registry) {
        NativeFixture.requirePlatform();
        registry.add("spring.datasource.url", () -> System.getenv("BLD_DB_URL"));
    }

    @TestComponent @RestController
    static class FailureEndpoint {
        @Autowired TenantJdbc db;

        @PostMapping("/api/test-partner-fx/{operation}")
        @com.bld.erp.system.security.RequirePermission("master.data.manage")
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

        @GetMapping("/api/test-time-zone")
        @com.bld.erp.system.security.RequirePermission("master.data.manage")
        public Map<String,String> clock() {
            var instant=java.time.Instant.parse("2026-07-01T03:04:05Z");
            var field=new PrintRegistry.PrintFieldDef("updatedAt","更新时间","header","text",null,"",true,"");
            Map<String,String> printed=org.springframework.test.util.ReflectionTestUtils.invokeMethod(
                PrintRegistry.class,"values",Map.of("updatedAt",java.sql.Timestamp.from(instant)),
                List.of(field),PrintRegistry.DisplayMode.OWN);
            return Map.of("instant",com.bld.erp.shared.application.AccountTimeZone.formatDateTime(instant),
                "print",printed.get("updatedAt"),
                "iso",com.bld.erp.shared.application.AccountTimeZone.formatIfInstant(instant.toString()));
        }

        @GetMapping("/api/test-failure")
        @com.bld.erp.system.security.RequirePermission("master.data.manage")
        String fail() { throw new IllegalStateException("erp_t_example_rt"); }
    }

    @Autowired WebApplicationContext context;

    @Autowired PlatformJdbc platform;

    @Autowired TenantJdbc tenant;

    @Autowired AccountLifecycle lifecycle;

    @org.springframework.test.context.bean.override.mockito.MockitoSpyBean
    com.bld.erp.shared.application.OperationLogService audit;

    MockMvc mvc;

    MockHttpSession session;

    String id;

    final String owner=System.getenv("BLD_BOOTSTRAP_ADMIN");

    static final String HEADER="X-Account-Set-Id";

    @BeforeEach void setup() throws Exception {
        NativeFixture.requirePlatform();
        mvc=MockMvcBuilders.webAppContextSetup(context).build();
        id=platform.queryForObject("SELECT id::text FROM sys_account_set WHERE code='FIRST'",String.class);
        session=loginAccount("FIRST");
    }

    MockHttpSession loginAccount(String accountCode) throws Exception {
        var body=new com.fasterxml.jackson.databind.ObjectMapper().writeValueAsString(Map.of(
            "username",owner,"password",System.getenv("BLD_BOOTSTRAP_PASSWORD"),"accountSetCode",accountCode));
        return (MockHttpSession)mvc.perform(post("/api/system/login").contentType("application/json").content(body))
            .andExpect(status().isOk()).andReturn().getRequest().getSession(false);
    }

    com.fasterxml.jackson.databind.JsonNode purchasePost(String path,String body,int expected) throws Exception {
        var response=mvc.perform(post(path).session(session).header(HEADER,id).contentType("application/json")
            .content(body)).andReturn().getResponse();
        assertThat(response.getStatus()).as("%s %s",path,new com.fasterxml.jackson.databind.ObjectMapper().readTree(response.getContentAsByteArray()).path("message").asText()).isEqualTo(expected);
        return new com.fasterxml.jackson.databind.ObjectMapper().readTree(response.getContentAsByteArray());
    }

    void partnerWrite(MockHttpSession user,String account,String path,String body,int expected) throws Exception {
        var req=path.endsWith("/mappings")||path.contains("/adjustments/")?post(path):path.contains("/prices/")?put(path):patch(path);
        mvc.perform(req.session(user).header(HEADER,account).contentType("application/json").content(body))
            .andExpect(status().is(expected));
    }
}
