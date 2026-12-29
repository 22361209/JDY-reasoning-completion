package com.bld.erp.workbench;

import com.bld.erp.reports.application.ReportQuerySpec;
import com.bld.erp.shared.application.DocumentPermissionPolicy;
import com.bld.erp.system.security.CurrentPermissionService;
import com.bld.erp.system.security.CurrentSessionService;
import com.bld.erp.system.tenant.TenantJdbc;
import java.sql.ResultSet;
import java.time.LocalDate;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.RowMapper;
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
        assertNull(summary.productionTaskDeadlines());
        verifyNoInteractions(db);
    }

    @Test void pinnedEntriesRespectCurrentRoleAndWhitelist() {
        when(user.hasAccountMenuPermission("purchase.order.read")).thenReturn(true);
        assertEquals(List.of("purchase-order-form","purchase-requisition-list","purchase-order-tracking","purchase-summary-report"),
            WorkbenchEntries.defaults(user));
        for (var pins : List.of(List.of("purchase-order-form","purchase-order-form"), List.of("sales-order-form"),
                List.of("unregistered"), Collections.nCopies(81,"purchase-order-form"))) {
            assertThrows(ResponseStatusException.class, () ->
                layout.save(new WorkbenchLayoutService.Change(pins, Map.of(), false, 0L, UUID.randomUUID())));
        }
        assertThrows(ResponseStatusException.class, () ->
            layout.save(new WorkbenchLayoutService.Change(List.of(), Map.of("unknown",true), false, 0L, UUID.randomUUID())));
        verify(db, never()).update(anyString(), any(Object[].class));
    }

    private final CurrentSessionService session = mock(CurrentSessionService.class);
    private final WorkbenchLayoutService layout = new WorkbenchLayoutService(db, session, user);
    private final String uid = UUID.randomUUID().toString();

    private WorkbenchLayoutService.Change change(long version, Map<String, Boolean> flags) {
        return new WorkbenchLayoutService.Change(List.of(), flags, false, version, UUID.randomUUID());
    }

    private void stored(String sections) throws Exception {
        var rs = mock(ResultSet.class);
        when(rs.getString(1)).thenReturn("""
            {"version":1,"visibleSections":%s,"pinnedEntries":[]}
            """.formatted(sections));
        doAnswer(call -> List.of(call.<RowMapper<?>>getArgument(1).mapRow(rs, 0)))
            .when(db).query(contains("FROM sys_user_workbench_pref WHERE"),
                org.mockito.ArgumentMatchers.<RowMapper<WorkbenchLayoutService.Preferences>>any(), eq(uid));
    }

    @Test void workshopFlagsPersistWithVersionAndDefaultVisibleForOldLayouts() throws Exception {
        when(session.currentUserId()).thenReturn(uid);
        when(user.hasPermission("production.task.read")).thenReturn(true);
        stored("{}");
        assertTrue(layout.load().visibleSections().getOrDefault("productionTask:CY", true));
        var command = change(1, Map.of("productionTask:HJ", false));
        when(db.update(anyString(), any(Object[].class))).thenReturn(1);
        var prefs = layout.save(command);
        assertEquals(2L, prefs.version());
        assertEquals(command.visibleSections(), prefs.visibleSections());
        assertTrue(prefs.visibleSections().getOrDefault("productionTask:CY", true));
        String sections = "{\"productionTask:HJ\":false}";
        verify(db).update(contains("INSERT INTO sys_user_workbench_pref_request"), eq(uid), eq(command.requestId()),
            any(byte[].class), eq(2L), eq("[]"), eq(sections));
        verify(db).update(contains("UPDATE sys_user_workbench_pref"), eq("[]"), eq(sections), eq(uid), eq(1L));
        stored(sections);
        assertEquals(command.visibleSections(), layout.load().visibleSections());
    }

    @Test void revokedRoleCannotReadOrOverwriteWorkshopChoices() throws Exception {
        when(session.currentUserId()).thenReturn(uid);
        stored("{\"productionTask:CY\":false}");
        assertTrue(layout.load().visibleSections().isEmpty());
        for (String key : List.of("productionTask", "productionTask:HJ", "productionTask:")) {
            assertEquals(400, assertThrows(ResponseStatusException.class,
                () -> layout.save(change(1, Map.of(key, false)))).getStatusCode().value());
        }
        verify(db, never()).update(anyString(), any(Object[].class));
        when(db.update(anyString(), any(Object[].class))).thenReturn(1);
        assertTrue(layout.save(change(1, Map.of())).visibleSections().isEmpty());
        verify(db).update(contains("UPDATE sys_user_workbench_pref"), eq("[]"), eq("{\"productionTask:CY\":false}"),
            eq(uid), eq(1L));
    }

    @Test void editingRedactedLayoutAfterRegrantPreservesHiddenWorkshopsUntilExplicitlyShown() throws Exception {
        when(session.currentUserId()).thenReturn(uid);
        stored("{\"productionTask:CY\":false}");
        when(user.hasPermission("production.task.read")).thenReturn(true, false, true);
        var original = layout.load();
        assertTrue(original.productionReadable());
        assertFalse(original.visibleSections().get("productionTask:CY"));
        var redacted = layout.load();
        assertEquals(original.version(), redacted.version());
        assertFalse(redacted.productionReadable());
        assertTrue(redacted.visibleSections().isEmpty());
        when(db.update(anyString(), any(Object[].class))).thenReturn(1);
        var result = layout.save(change(redacted.version(), Map.of("recent", false)));
        assertTrue(result.productionReadable());
        assertEquals(Map.of("recent", false, "productionTask:CY", false), result.visibleSections());
        verify(db).update(contains("UPDATE sys_user_workbench_pref"), eq("[]"), contains("productionTask:CY"), eq(uid), eq(1L));
        var all = layout.save(change(result.version(), Map.of("recent", false, "productionTask", true)));
        assertEquals(Map.of("recent", false, "productionTask", true), all.visibleSections());
    }

    @Test void staleWorkshopChangeConflictsAfterReceiptReservation() {
        when(session.currentUserId()).thenReturn(uid);
        when(user.hasPermission("production.task.read")).thenReturn(true);
        when(db.update(contains("INSERT INTO sys_user_workbench_pref_request"), any(Object[].class))).thenReturn(1);
        var stale = change(1, Map.of("productionTask:", false));
        assertEquals(409, assertThrows(ResponseStatusException.class, () -> layout.save(stale)).getStatusCode().value());
        verify(db).update(contains("AND version=?"), anyString(), anyString(), eq(uid), eq(1L));
    }

    @Test void malformedOrUnboundedWorkshopChoicesAreRejectedBeforeStorage() {
        when(user.hasPermission("production.task.read")).thenReturn(true);
        var many = new HashMap<String,Boolean>();
        for (int i = 0; i <= 512; i++) many.put("productionTask:" + i, false);
        for (var flags : List.of(many, Map.of("productionTask:HJ",true), Map.of("productionTask: HJ", false),
                Map.of("productionTask:CY\u200B", false), Map.of("productionTask:CY\n", false),
                Map.of("productionTask:" + "焊".repeat(81), false))) {
            assertEquals(400, assertThrows(ResponseStatusException.class,
                () -> layout.save(change(1, flags))).getStatusCode().value());
        }
        assertEquals(400, assertThrows(ResponseStatusException.class, () -> layout.save(
            new WorkbenchLayoutService.Change(null, Map.of(), true, 0L, UUID.randomUUID()))).getStatusCode().value());
        verifyNoInteractions(db);
        many.remove("productionTask:512");
        many.remove("productionTask:511");
        many.put("productionTask:<>" + "焊".repeat(78), false);
        when(session.currentUserId()).thenReturn(uid);
        when(db.update(anyString(), any(Object[].class))).thenReturn(1);
        assertEquals(512, many.size());
        assertEquals(many, layout.save(change(0, many)).visibleSections());
    }

    private WorkbenchLayoutService.Change order(List<String> sections, List<String> cards) {
        return new WorkbenchLayoutService.Change(List.of(), Map.of(), false, 1L, UUID.randomUUID(), sections, cards);
    }

    @Test void ordersRoundTripInBothV30ObjectsAndRespectRegrantAndReset() throws Exception {
        when(session.currentUserId()).thenReturn(uid);
        when(db.update(anyString(), any(Object[].class))).thenReturn(1);
        when(user.hasPermission("production.task.read")).thenReturn(true);
        stored("{}");
        var defaults = layout.load();
        assertEquals(List.of("pins","deadlines","approvals","recent"), defaults.sectionOrder());
        assertTrue(defaults.deadlineCardOrder().isEmpty());
        var sections = List.of("recent","approvals","deadlines","pins");
        var cards = List.of("productionTask:HJ","salesOrder","productionTask:CY","purchaseOrder");
        var result = layout.save(order(sections, cards));
        assertEquals(cards, result.deadlineCardOrder());
        assertEquals(sections, result.sectionOrder());
        var encoded = org.mockito.ArgumentCaptor.forClass(String.class);
        verify(db).update(contains("UPDATE sys_user_workbench_pref"), eq("[]"), encoded.capture(), eq(uid), eq(1L));
        verify(db).update(contains("INSERT INTO sys_user_workbench_pref_request"), eq(uid), any(UUID.class),
            any(byte[].class), eq(2L), eq("[]"), eq(encoded.getValue()));
        stored(encoded.getValue());
        assertEquals(cards, layout.load().deadlineCardOrder());
        assertTrue(layout.load().visibleSections().isEmpty());
        when(user.hasPermission("production.task.read")).thenReturn(false);
        assertEquals(List.of("salesOrder","purchaseOrder"), layout.load().deadlineCardOrder());
        assertEquals(400, assertThrows(ResponseStatusException.class,
            () -> layout.save(order(null, cards))).getStatusCode().value());
        var publicOrder = List.of("purchaseOrder","salesOrder");
        assertEquals(publicOrder, layout.save(order(null, publicOrder)).deadlineCardOrder());
        verify(db).update(contains("UPDATE sys_user_workbench_pref"), eq("[]"),
            contains("[\"productionTask:HJ\",\"purchaseOrder\",\"productionTask:CY\",\"salesOrder\"]"), eq(uid), eq(1L));
        var reset = new WorkbenchLayoutService.Change(null,null,true,1L,UUID.randomUUID());
        assertEquals(defaults.sectionOrder(), layout.save(reset).sectionOrder());
        when(user.hasPermission("production.task.read")).thenReturn(true);
        assertEquals(cards, layout.save(change(1, Map.of("recent",false))).deadlineCardOrder());
        assertEquals(List.of("productionTask:HJ","purchaseOrder","productionTask:CY","salesOrder"),
            layout.save(order(null, publicOrder)).deadlineCardOrder());
        var restored = layout.save(new WorkbenchLayoutService.Change(null,null,true,1L,UUID.randomUUID()));
        assertEquals(defaults.sectionOrder(), restored.sectionOrder());
        assertTrue(restored.deadlineCardOrder().isEmpty());
    }

    @Test void orderValidationBoundsBothListsAndSupportsUnicodeWorkshopCodes() throws Exception {
        var many = new ArrayList<String>();
        for (int i=0; i<=512; i++) many.add("productionTask:" + i);
        for (var cards : List.of(many, List.of("salesOrder","salesOrder"), List.of("pins"), List.of("productionTask"),
                List.of("productionTask:\u200b"), List.of("productionTask:X\n"), List.of("productionTask:X\u200D"),
                List.of("productionTask:\ud800"), List.of("productionTask:" + "𠀀".repeat(81)), Arrays.asList("salesOrder",null))) {
            assertEquals(400, assertThrows(ResponseStatusException.class, () ->
                layout.save(order(null,cards))).getStatusCode().value());
        }
        for (var sections : List.of(List.of("pins"), List.of("pins","pins","approvals","recent"),
                List.of("pins","metrics","approvals","recent"))) {
            assertEquals(400, assertThrows(ResponseStatusException.class, () ->
                layout.save(order(sections,null))).getStatusCode().value());
        }
        assertThrows(ResponseStatusException.class, () -> layout.save(
            new WorkbenchLayoutService.Change(null,null,true,0L,UUID.randomUUID(),null,List.of())));
        verifyNoInteractions(db);
        when(session.currentUserId()).thenReturn(uid);
        when(user.hasPermission("production.task.read")).thenReturn(true);
        when(db.update(anyString(), any(Object[].class))).thenReturn(1);
        stored("{}");
        many.removeLast();
        many.set(0,"productionTask:" + "𠀀".repeat(80));
        many.set(1,"productionTask:");
        many.addAll(List.of("salesOrder","purchaseOrder"));
        assertEquals(many, layout.save(order(null,many)).deadlineCardOrder());
    }

    @Test void legacyDigestSurvivesNewFieldsAndReplaysRedactProductionOrder() throws Exception {
        when(session.currentUserId()).thenReturn(uid);
        var request = change(0,Map.of());
        var legacy = "{\"pinnedEntries\":[],\"visibleSections\":{},\"reset\":false,\"expectedVersion\":0,\"requestId\":\""
            + request.requestId() + "\"}";
        var hash = java.security.MessageDigest.getInstance("SHA-256").digest(legacy.getBytes(java.nio.charset.StandardCharsets.UTF_8));
        var rs = mock(ResultSet.class);
        when(rs.getBytes(1)).thenReturn(hash);
        when(rs.getString(2)).thenReturn("""
            {"version":1,"visibleSections":{"deadlineCardOrder":["productionTask:CY","purchaseOrder"]},"pinnedEntries":[]}
            """);
        doAnswer(call -> List.of(call.<RowMapper<?>>getArgument(1).mapRow(rs, 0)))
            .when(db).query(contains("FROM sys_user_workbench_pref_request"),
                org.mockito.ArgumentMatchers.<RowMapper<WorkbenchLayoutService.Preferences>>any(), eq(uid), eq(request.requestId()));
        assertEquals(List.of("purchaseOrder"), layout.save(request).deadlineCardOrder());
        assertEquals(409, assertThrows(ResponseStatusException.class, () -> layout.save(
            new WorkbenchLayoutService.Change(List.of(),Map.of(),false,0L,request.requestId(),null,List.of("salesOrder"))))
            .getStatusCode().value());
        verify(db, never()).update(anyString(), any(Object[].class));
    }

    @Test void calendarDayDeltasCrossYearBoundary() {
        var today = LocalDate.of(2026,12,31);
        for (int days : List.of(-14,-1,0,1,3)) {
            assertEquals(days, WorkbenchService.deadline("X",today.plusDays(days),today).days());
        }
    }
}
