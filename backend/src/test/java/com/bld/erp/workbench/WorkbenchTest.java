package com.bld.erp.workbench;

import com.bld.erp.reports.application.ReportQuerySpec;
import com.bld.erp.shared.application.DocumentPermissionPolicy;
import com.bld.erp.system.security.CurrentPermissionService;
import com.bld.erp.system.security.CurrentSessionService;
import com.bld.erp.system.tenant.TenantJdbc;
import java.time.LocalDate;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class WorkbenchTest {
    private final CurrentPermissionService user = mock(CurrentPermissionService.class);
    private final TenantJdbc db = mock(TenantJdbc.class);

    @Test void unauthorizedSummaryNeverTouchesBusinessTables() {
        var sales = mock(ReportQuerySpec.class);
        when(sales.requiredPermission()).thenReturn("sales.order.read");
        when(user.hasPermission("inventory.transfer.receive")).thenReturn(true);
        when(user.hasPermission("inventory.transfer.variance.manage")).thenReturn(true);
        var summary = new WorkbenchService(db, user, new DocumentPermissionPolicy(user), sales).summary();
        assertTrue(summary.metrics().isEmpty());
        assertTrue(summary.deadlines().isEmpty());
        assertNull(summary.approvals());
        verifyNoInteractions(db);
    }

    @Test void pinnedEntriesRespectCurrentRoleAndWhitelist() {
        when(user.hasAccountMenuPermission("purchase.order.read")).thenReturn(true);
        assertEquals(List.of("purchase-order-form","purchase-requisition-list","purchase-order-tracking","purchase-summary-report"),
            WorkbenchEntries.defaults(user));
        var layout = new WorkbenchLayoutService(db, mock(CurrentSessionService.class), user);
        for (var pins : List.of(List.of("purchase-order-form","purchase-order-form"), List.of("sales-order-form"),
                List.of("unregistered"), Collections.nCopies(81,"purchase-order-form"))) {
            assertThrows(ResponseStatusException.class, () ->
                layout.save(new WorkbenchLayoutService.Change(pins, Map.of(), false, 0L, UUID.randomUUID())));
        }
        assertThrows(ResponseStatusException.class, () ->
            layout.save(new WorkbenchLayoutService.Change(List.of(), Map.of("unknown",true), false, 0L, UUID.randomUUID())));
        verify(db, never()).update(anyString(), any(Object[].class));
    }

    @Test void calendarDayDeltasCrossYearBoundary() {
        var today = LocalDate.of(2026,12,31);
        for (int days : List.of(-14,-1,0,1,3)) {
            assertEquals(days, WorkbenchService.deadline("X",today.plusDays(days),today).days());
        }
    }
}
