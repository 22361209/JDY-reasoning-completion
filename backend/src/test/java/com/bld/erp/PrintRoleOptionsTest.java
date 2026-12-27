package com.bld.erp;

import com.bld.erp.system.api.RolePermissionController;
import com.bld.erp.system.security.CurrentPermissionService;
import com.bld.erp.system.security.PermissionGuardInterceptor;
import com.bld.erp.system.tenant.PlatformJdbc;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class PrintRoleOptionsTest {
    @Test
    void onlyPrintManagersReceiveEnabledCodesAndNames() throws Exception {
        var jdbc = mock(PlatformJdbc.class);
        var permissions = mock(CurrentPermissionService.class);
        var controller = new RolePermissionController(jdbc, null, null, null, null);
        var mvc = MockMvcBuilders.standaloneSetup(controller)
            .addInterceptors(new PermissionGuardInterceptor(permissions, null)).build();
        String path = "/api/system/print-template-role-options";
        mvc.perform(get(path)).andExpect(status().isForbidden());
        verifyNoInteractions(jdbc);

        when(permissions.hasPermission("system.print_template.manage")).thenReturn(true);
        // With no database, make a missing enabled predicate return a disabled sentinel.
        var active = Map.<String, Object>of("code", "AAA", "name", "仓库组");
        var disabled = Map.<String, Object>of("code", "OLD", "name", "停用组");
        String sql = "SELECT code, name FROM sys_role WHERE enabled ORDER BY code";
        when(jdbc.queryForList(anyString())).thenAnswer(invocation ->
            sql.equals(invocation.getArgument(0)) ? List.of(active) : List.of(active, disabled));
        mvc.perform(get(path)).andExpect(status().isOk())
            .andExpect(content().json("""
                [{"code":"AAA","name":"仓库组"}]
                """, org.springframework.test.json.JsonCompareMode.STRICT));
        verify(jdbc).queryForList(sql);
        String legacy = "SELECT code FROM sys_role WHERE enabled ORDER BY code";
        when(jdbc.queryForList(legacy, String.class)).thenReturn(List.of("AAA"));
        mvc.perform(get("/api/system/print-template-roles")).andExpect(status().isOk())
            .andExpect(content().json("[\"AAA\"]", org.springframework.test.json.JsonCompareMode.STRICT));
        verify(jdbc).queryForList(legacy, String.class);
        verifyNoMoreInteractions(jdbc);
    }
}
