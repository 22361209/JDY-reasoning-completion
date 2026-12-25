package com.bld.erp.system.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

import com.bld.erp.inventory.application.InventoryTestAdjustmentAccessPolicy;
import com.bld.erp.system.security.RegressionSharedAdminLoginGuard;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;

class SystemHealthControllerTest {

    @Test
    void reportsTheInjectedDevelopmentBuildFingerprint() {
        var adjustmentPolicy = mock(InventoryTestAdjustmentAccessPolicy.class);
        var loginGuard = mock(RegressionSharedAdminLoginGuard.class);
        var request = new MockHttpServletRequest();

        var health = new SystemHealthController(adjustmentPolicy, loginGuard, " 012345abcdef ").health(request);

        assertThat(health)
            .containsEntry("status", "UP")
            .containsEntry("service", "bld-erp")
            .containsEntry("devBuildFingerprint", "012345abcdef");
    }

    @Test
    void leavesTheFingerprintEmptyForExternalOrDefaultStarts() {
        var adjustmentPolicy = mock(InventoryTestAdjustmentAccessPolicy.class);
        var loginGuard = mock(RegressionSharedAdminLoginGuard.class);
        var request = new MockHttpServletRequest();

        var health = new SystemHealthController(adjustmentPolicy, loginGuard, null).health(request);

        assertThat(health).containsEntry("devBuildFingerprint", "");
    }
}
