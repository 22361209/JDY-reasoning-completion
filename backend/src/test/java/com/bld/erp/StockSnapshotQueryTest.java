package com.bld.erp;

import com.bld.erp.purchase.application.PurchaseOrderAppService;
import com.bld.erp.shared.api.StockPreviewController;
import com.bld.erp.shared.application.DocumentPermissionPolicy;
import com.bld.erp.shared.application.StockSnapshotQueryService;
import com.bld.erp.shared.application.StockSnapshotQueryService.Line;
import com.bld.erp.shared.application.TradeSnapshots;
import com.bld.erp.system.security.CurrentPermissionService;
import com.bld.erp.system.security.CurrentSessionService;
import com.bld.erp.system.security.PermissionGuardInterceptor;
import com.bld.erp.system.tenant.TenantContext;
import com.bld.erp.system.tenant.TenantContextInterceptor;
import com.bld.erp.system.tenant.TenantJdbc;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.method.HandlerMethod;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.web.servlet.HandlerMapping;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.Mockito.*;

class StockSnapshotQueryTest {
    private static final UUID ID = UUID.randomUUID();
    private final TenantJdbc jdbc = mock(TenantJdbc.class);
    private final StockSnapshotQueryService service = new StockSnapshotQueryService(jdbc);
    private final StockPreviewController controller = new StockPreviewController(service);
    private final Map<String, Object> quantities = Map.of("stockOnHand", "14.001", "stockReserved", "4",
        "stockAvailable", "10.001", "stockInTransit", "7.5");

    @BeforeEach
    void bind() {
        TenantContext.setTenant(Map.of("enabled", true, "status", "READY", "id", ID, "databaseId", ID, "routeVersion", 1));
    }

    @AfterEach
    void release() {
        TenantContext.clear();
    }

    @Test
    void boundBatchUsesIndependentBalanceAndAuditedRemainderAggregates() throws Exception {
        String code = "P'01";
        when(jdbc.queryForList(anyString(), anyString())).thenAnswer(call -> {
            String sql = call.getArgument(0);
            assertThat(sql).contains("jsonb_to_recordset(?::jsonb)", "SELECT DISTINCT product_id, warehouse_id",
                "SUM(b.qty_on_hand)", "SUM(b.qty_reserved)", "SUM(b.qty_available)",
                "po.status = 'AUDITED' AND pol.qty > pol.received_qty", "SUM(GREATEST(0, pol.qty - pol.received_qty))",
                "k.warehouse_id IS NULL OR b.warehouse_id = k.warehouse_id",
                "k.warehouse_id IS NULL OR pol.warehouse_id = k.warehouse_id",
                "OR w.id IS NOT NULL").doesNotContain(code, "WH'1", ID.toString());
            assertThat((String) call.getArgument(1)).contains(code, "WH'1", ID.toString());
            return List.of(quantities);
        });
        var byCode = new com.fasterxml.jackson.databind.ObjectMapper().readValue("""
            {"materialCode":"P'01","warehouseCode":""}
            """, Line.class);
        assertThat(byCode.productCode()).isEqualTo(code);
        var rows = List.of(new Line(ID, null, "WH'1"), byCode);
        assertThat(controller.purchaseOrder(rows)).containsExactly(quantities);
        assertThat(controller.purchaseRequisition(rows)).containsExactly(quantities);
        assertThat(controller.tasks(rows)).containsExactly(quantities);
        assertThat(controller.materials(rows)).containsExactly(quantities);
        verify(jdbc, times(4)).queryForList(anyString(), anyString());
    }

    @Test
    void purchaseOrderDetailIncludesSameLiveColumns() {
        var snapshots = mock(TradeSnapshots.class);
        when(snapshots.detail(any(), eq("PO"), anyMap())).thenAnswer(call -> call.getArgument(2));
        when(jdbc.queryForList(anyString(), eq("PO"))).thenReturn(List.of(Map.of("id", ID)));
        var line = new java.util.HashMap<String, Object>(Map.of("productId", ID.toString(), "warehouseCode", "A"));
        when(jdbc.queryForList(contains("FROM purchase_order_line l"), eq("PO"))).thenReturn(List.of(line));
        var snapshot = new java.util.HashMap<>(quantities);
        snapshot.put("position", 0L);
        when(jdbc.queryForList(contains("jsonb_to_recordset"), contains(ID.toString()))).thenReturn(List.of(snapshot));
        var app = new PurchaseOrderAppService(service, null, null, snapshots, jdbc, null, null, null, null, null, null);
        var result = app.detail("PO");
        var expected = new java.util.HashMap<>(quantities);
        expected.put("productId", ID.toString());
        expected.put("warehouseCode", "A");
        expected.put("downstreamDocs", List.of());
        assertThat(result.get("lines")).isEqualTo(List.of(expected));
    }

    @Test
    void rejectInvalidAndOversizeBeforeQuery() {
        var line = new Line(null, "P", "");
        for (var invalid : List.of(List.<Line>of(), Collections.nCopies(201, line),
            List.of(new Line(null, " ", "")), List.of(new Line(ID, null, "W".repeat(257))),
            Collections.<Line>singletonList(null))) {
            var error = assertThrows(ResponseStatusException.class, () -> service.preview(invalid));
            assertThat(error.getStatusCode().value()).isEqualTo(400);
        }
        verifyNoInteractions(jdbc);
        service.preview(Collections.nCopies(200, line));
        verify(jdbc).queryForList(anyString(), anyString());
    }

    @Test
    void everyRouteRequiresItsDocumentReadEvenForInventoryViewer() throws Exception {
        var expected = Map.of("/purchaseOrder", "purchase.order.read", "/purchaseRequisition", "purchase.order.read",
            "/productionPlan", "production.task.read", "/productionTask", "production.task.read",
            "/materialIssue", "production.document.read", "/outsourcingIssue", "production.document.read",
            "/outsourcingWorkOrder", "production.document.read");
        var seen = new java.util.HashSet<String>();
        for (var method : StockPreviewController.class.getDeclaredMethods()) {
            var mapping = method.getAnnotation(PostMapping.class);
            if (mapping == null) continue;
            for (var path : mapping.value()) {
                var access = mock(CurrentPermissionService.class);
                var guard = new PermissionGuardInterceptor(access, new DocumentPermissionPolicy(access));
                var request = new MockHttpServletRequest("POST", "/api/stock-preview" + path);
                var response = new MockHttpServletResponse();
                var handler = new HandlerMethod(controller, method);
                when(access.hasPermission("inventory.stock.view")).thenReturn(true);
                var denied = assertThrows(ResponseStatusException.class, () -> guard.preHandle(request, response, handler));
                assertThat(denied.getStatusCode().value()).isEqualTo(403);
                when(access.hasPermission(expected.get(path))).thenReturn(true);
                assertThat(guard.preHandle(request, response, handler)).isTrue();
                seen.add(path);
            }
        }
        assertThat(seen).containsExactlyInAnyOrderElementsOf(expected.keySet());
    }

    @Test
    void missingOrWrongAccountStopsBeforeTenantQuery() throws Exception {
        var handler = new HandlerMethod(controller, StockPreviewController.class.getMethod("purchaseOrder", List.class));
        var sessions = mock(CurrentSessionService.class);
        when(sessions.isAuthenticated()).thenReturn(true);
        when(sessions.currentAccountSet()).thenReturn(Map.of("id", ID.toString()));
        var guard = new TenantContextInterceptor(sessions, null, jdbc);
        for (String account : List.of("", UUID.randomUUID().toString())) {
            var request = new MockHttpServletRequest("POST", "/api/stock-preview/purchaseOrder");
            request.setAttribute(HandlerMapping.BEST_MATCHING_PATTERN_ATTRIBUTE, request.getRequestURI());
            if (!account.isEmpty()) request.addHeader("X-Account-Set-Id", account);
            var response = new MockHttpServletResponse();
            var conflict = assertThrows(ResponseStatusException.class, () -> guard.preHandle(request, response, handler));
            assertThat(conflict.getStatusCode().value()).isEqualTo(409);
            assertThat(response.getHeader("X-Account-Conflict")).isEqualTo("true");
        }
        verifyNoInteractions(jdbc);
    }
}
