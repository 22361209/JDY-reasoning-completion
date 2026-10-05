package com.jdy.erp.reports.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;

import java.time.Clock;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Stream;

import com.jdy.erp.production.application.MaterialScrapReportQuerySpec;
import com.jdy.erp.sales.application.SalesReportQuerySpec;
import com.jdy.erp.shared.application.OperationLogService;
import com.jdy.erp.system.security.CurrentPermissionService;
import com.jdy.erp.system.tenant.TenantContext;
import com.jdy.erp.system.tenant.TenantDataScopeService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.web.server.ResponseStatusException;

/** The actual four registered specifications must authorize reads, including CSV, before touching a tenant. */
class DocumentReportReadPermissionTest {
    static Stream<Arguments> cases() {
        return Map.of(
            "sales-detail", "sales.order",
            "sales-summary", "sales.order",
            "sales-order-tracking", "sales.order",
            "material-scrap-summary", "production.document"
        ).entrySet().stream().flatMap(entry -> Stream.of(false, true).flatMap(export ->
            Stream.of("empty", "audit-only", "read-only").map(role -> Arguments.of(entry.getKey(), entry.getValue(), export, role))
        ));
    }

    @AfterEach
    void clearTenant() { TenantContext.clear(); }

    @ParameterizedTest(name = "{0} export={2} role={3}")
    @MethodSource("cases")
    void realSpecificationsUseReadPermissionBeforeTenantAccess(String key, String group, boolean export, String role) {
        TenantContext.clear();
        var sales = new SalesReportQuerySpec();
        var registry = new ReportQuerySpecRegistry(List.of(
            sales.salesDetailReportQuerySpec(), sales.salesSummaryReportQuerySpec(),
            sales.salesOrderTrackingReportQuerySpec(), new MaterialScrapReportQuerySpec().materialScrapSummaryReportQuerySpec()
        ));
        var permissions = mock(CurrentPermissionService.class);
        var executor = mock(SqlReportQueryExecutor.class);
        var transaction = mock(PlatformTransactionManager.class);
        var audit = mock(OperationLogService.class);
        var scopes = mock(TenantDataScopeService.class);
        var platform = mock(JdbcTemplate.class);
        Set<String> grants = switch (role) {
            case "read-only" -> Set.of(group + ".read");
            case "audit-only" -> Set.of(group + ".audit");
            default -> Set.of();
        };
        doAnswer(call -> {
            if (!grants.contains(call.getArgument(0, String.class))) throw new ResponseStatusException(HttpStatus.FORBIDDEN, "denied");
            return null;
        }).when(permissions).requirePermission(anyString());
        var service = new ReportQueryService(registry, new ReportQueryParser(), new ReportQueryPlanner(), executor,
            permissions, audit, transaction, Clock.systemUTC(), scopes, platform);
        var query = Map.of("dateFrom", List.of("2026-10-01"), "dateTo", List.of("2026-10-06"));
        // Read-only reaches the missing-tenant guard. Neither role may access business data without tenant context.
        var expected = role.equals("read-only") ? HttpStatus.INTERNAL_SERVER_ERROR : HttpStatus.FORBIDDEN;
        assertThatThrownBy(() -> {
            if (export) service.prepareExport(key, query); else service.query(key, query);
        }).isInstanceOf(ResponseStatusException.class).satisfies(error ->
            assertThat(((ResponseStatusException) error).getStatusCode()).isEqualTo(expected));
        verify(permissions).requirePermission(group + ".read");
        verifyNoInteractions(executor, transaction, audit, scopes, platform);
    }
}
