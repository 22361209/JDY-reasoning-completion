package com.jdy.erp.system.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;
import com.jdy.erp.system.security.CurrentSessionService;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

/** Actual persisted role permissions and HTTP argument binding; only the session role is mocked. */
@SpringBootTest
class A218KitReadPermissionIntegrationTest {
    @Autowired ListStubController controller;
    @Autowired @Qualifier("platformJdbcTemplate") JdbcTemplate platform;
    @MockitoBean CurrentSessionService session;

    @Test void actualFinanceRoleCannotReadEitherModeSourcesOrCsv() throws Exception {
        assertThat(platform.queryForObject("SELECT count(*) FROM sys_role WHERE code='FINANCE' AND enabled=TRUE", Integer.class)).isEqualTo(1);
        assertThat(platform.queryForObject("SELECT count(*) FROM sys_permission p JOIN sys_role r ON r.id=p.role_id WHERE r.code='FINANCE' AND p.permission_code='production.task.audit' AND p.enabled=TRUE", Integer.class)).isZero();
        when(session.currentRoleCode()).thenReturn("FINANCE");
        var mvc=MockMvcBuilders.standaloneSetup(controller).build();
        for (var mode : java.util.List.of("PLAN", "TASK")) for (var view : java.util.List.of("header", "detail")) {
            mvc.perform(get("/api/lists/kit-analysis-list").param("analysisMode", mode).param("view", view)).andExpect(status().isForbidden());
            mvc.perform(get("/api/lists/kit-analysis-list/export.csv").param("analysisMode", mode).param("view", view)).andExpect(status().isForbidden());
        }
        mvc.perform(get("/api/lists/kit-analysis-list")).andExpect(status().isForbidden());
    }
}
