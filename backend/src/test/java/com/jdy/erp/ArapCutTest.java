package com.jdy.erp;

import java.util.List;
import java.util.HashSet;
import org.junit.jupiter.api.Test;
import org.springframework.context.annotation.ClassPathScanningCandidateComponentProvider;
import org.springframework.core.type.filter.AnnotationTypeFilter;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

import com.jdy.erp.reports.api.ReportQueryController;
import com.jdy.erp.shared.application.BillLifecycleService;
import com.jdy.erp.shared.application.DocumentAction;
import com.jdy.erp.shared.application.DocumentPermissionPolicy;
import com.jdy.erp.system.application.list.ListQueryContractRegistry;
import com.jdy.erp.system.security.CurrentPermissionService;

import static org.junit.jupiter.api.Assertions.*;

@org.springframework.boot.test.context.SpringBootTest
class ArapCutTest {
    @org.springframework.beans.factory.annotation.Autowired com.jdy.erp.system.tenant.PlatformJdbc platform;

    @Test void noRetiredPermissionsOrTables() {
        assertEquals(0,platform.queryForObject("select count(*) from sys_permission_catalog where permission_code in ('finance.settle','finance.report.view')",Integer.class));
        var actor="arap_"+java.util.UUID.randomUUID();
        platform.update("insert into sys_user(username,display_name,password_hash) values (?,?,'{disabled}')",actor,actor);
        var info=NativeFixture.create(lifecycle,platform,actor,actor);
        com.jdy.erp.system.tenant.TenantContext.setTenant(info);
        try {
            assertEquals(0,tenant.queryForObject("select count(*) from pg_tables where schemaname='public' and tablename ~ '^(ar|ap)_'",Integer.class));
            assertNotNull(tenant.queryForObject("select to_regclass('cash_transfer')::text",String.class));
        } finally { com.jdy.erp.system.tenant.TenantContext.clear(); }
    }

    @org.springframework.beans.factory.annotation.Autowired com.jdy.erp.system.tenant.AccountLifecycle lifecycle;
    @org.springframework.beans.factory.annotation.Autowired com.jdy.erp.system.tenant.TenantJdbc tenant;
    @Test
    void controllerRoutes() throws Exception {
        var scanner = new ClassPathScanningCandidateComponentProvider(false);
        scanner.addIncludeFilter(new AnnotationTypeFilter(RestController.class));
        var paths = new HashSet<String>();
        for (var bean : scanner.findCandidateComponents("com.jdy.erp")) {
            var mapping = Class.forName(bean.getBeanClassName(), false, getClass().getClassLoader())
                .getAnnotation(RequestMapping.class);
            if (mapping != null) paths.addAll(List.of(mapping.value()));
        }
        assertTrue(paths.containsAll(List.of("/api/sales-outs", "/api/purchase-ins",
            "/api/stock-transfers", "/api/cash-transfers")));
        assertFalse(paths.stream().anyMatch(path -> path.startsWith("/api/finance")));
    }

    @Test
    void reportAndExportGoneBeforeServiceAccess() {
        var controller = new ReportQueryController(null);
        for (var key : List.of("receivable-detail", "receivable-summary", "payable-detail", "payable-summary")) {
            assertEquals(HttpStatus.GONE, assertThrows(ResponseStatusException.class,
                () -> controller.query(key, null)).getStatusCode());
            assertEquals(HttpStatus.GONE, assertThrows(ResponseStatusException.class,
                () -> controller.export(key, null, null, null)).getStatusCode());
        }
    }

    @Test
    void permissionsAndLists() {
        var permissions = new CurrentPermissionService(platform, org.mockito.Mockito.mock(com.jdy.erp.system.security.CurrentSessionService.class));
        assertFalse(permissions.hasPermission("finance.settle"));
        assertFalse(permissions.hasPermission("finance.report.view"));
        var policy = new DocumentPermissionPolicy(permissions);
        for (var type : List.of("receipt", "payment")) {
            for (var action : DocumentAction.values()) {
                assertThrows(ResponseStatusException.class, () -> policy.permissionCode(type, action));
            }
        }
        var registry = new ListQueryContractRegistry();
        for (var key : List.of("receivable-list", "ar-receivable-list", "payable-list", "ap-payable-list",
                "ar-receipt-form-list", "ap-payment-form-list", "receipt-form-list", "payment-form-list",
                "ar-receivable-settlement-source-selector", "ap-payable-settlement-source-selector")) {
            assertEquals(HttpStatus.NOT_FOUND, assertThrows(ResponseStatusException.class,
                () -> registry.contractFor(key, "header")).getStatusCode());
        }
        for (var key : List.of("financial-account-settlement-selector", "sales-out-form-list",
                "purchase-in-form-list", "inventory-query-list")) {
            assertNotNull(registry.contractFor(key, "header"));
        }
    }


}
