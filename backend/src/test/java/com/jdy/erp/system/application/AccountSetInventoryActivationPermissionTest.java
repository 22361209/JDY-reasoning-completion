package com.jdy.erp.system.application;

import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.jdy.erp.inventory.api.OpeningStockController;
import com.jdy.erp.inventory.application.OpeningStockService;
import com.jdy.erp.shared.application.DocumentPermissionPolicy;
import com.jdy.erp.system.api.AccountSetController;
import com.jdy.erp.system.security.CurrentPermissionService;
import com.jdy.erp.system.security.CurrentSessionService;
import com.jdy.erp.system.security.PermissionGuardInterceptor;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

class AccountSetInventoryActivationPermissionTest {
    @Test
    void systemReadAndActivateRequireManagementWhileOpeningReadUsesOpeningPermission() throws Exception {
        var permissions = mock(CurrentPermissionService.class);
        var activation = mock(AccountSetInventoryActivationService.class);
        var system = new AccountSetController(mock(CurrentSessionService.class), mock(AccountSetInitializationService.class),
            mock(AccountSetManagementService.class), mock(AccountSetMaintenanceService.class), activation);
        var opening = mock(OpeningStockService.class);
        var mvc = MockMvcBuilders.standaloneSetup(system, new OpeningStockController(opening, activation))
            .addInterceptors(new PermissionGuardInterceptor(permissions, mock(DocumentPermissionPolicy.class))).build();
        when(activation.currentActivation()).thenReturn(new AccountSetInventoryActivationService.Activation(
            "00000000-0000-4000-8000-000000000214", "A214", "OPEN", null, null));
        when(permissions.hasPermission("inventory.opening_stock.manage")).thenReturn(true);
        mvc.perform(get("/api/system/account-sets/current/inventory-activation")).andExpect(status().isForbidden());
        mvc.perform(post("/api/system/account-sets/current/inventory-activation")
            .contentType(MediaType.APPLICATION_JSON).content("{\"expectedAccountSetId\":\"00000000-0000-4000-8000-000000000214\"}")).andExpect(status().isForbidden());
        verify(activation, never()).activateCurrent(org.mockito.ArgumentMatchers.any());
        mvc.perform(get("/api/inventory/opening-stock")).andExpect(status().isOk())
            .andExpect(jsonPath("$.activation.state").value("OPEN"));
        when(permissions.hasPermission("system.account_set.manage")).thenReturn(true);
        when(activation.activateCurrent("00000000-0000-4000-8000-000000000214")).thenReturn(new AccountSetInventoryActivationService.Activation(
            "00000000-0000-4000-8000-000000000214", "A214", "LOCKED", java.time.Instant.parse("2026-10-04T00:00:00Z"), "MANUAL"));
        mvc.perform(get("/api/system/account-sets/current/inventory-activation")).andExpect(status().isOk())
            .andExpect(jsonPath("$.state").value("OPEN"));
        mvc.perform(post("/api/system/account-sets/current/inventory-activation")
            .contentType(MediaType.APPLICATION_JSON).content("{\"expectedAccountSetId\":\"00000000-0000-4000-8000-000000000214\"}")).andExpect(status().isOk())
            .andExpect(jsonPath("$.state").value("LOCKED"));
        verify(activation).activateCurrent("00000000-0000-4000-8000-000000000214");
    }
}
