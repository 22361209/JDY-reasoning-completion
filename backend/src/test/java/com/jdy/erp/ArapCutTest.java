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

class ArapCutTest {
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
        var permissions = new CurrentPermissionService(null, null);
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

    @Test
    void historicalChainBlocksWrites() {
        var jdbc = new JdbcTemplate() {
            @Override
            public <T> T queryForObject(String sql, Class<T> type, Object... args) {
                assertTrue(sql.contains("WITH RECURSIVE"));
                assertTrue(sql.contains("red_source_bill_id"));
                assertTrue(sql.contains("ap_payable") || (sql.contains("ar_receivable")
                    && sql.contains("sales_return_finance_allocation")));
                return type.cast("linked".equals(args[0]));
            }
        };
        var lifecycle = new BillLifecycleService(jdbc, null, null, null, null);
        for (var table : List.of("sales_return", "sales_out", "purchase_in", "purchase_return",
                "sales_order", "purchase_order", "delivery_notice")) {
            assertEquals(HttpStatus.CONFLICT, assertThrows(ResponseStatusException.class,
                () -> lifecycle.guardHistory(table, "linked")).getStatusCode());
            lifecycle.guardHistory(table, "free");
        }
        lifecycle.guardHistory("stock_transfer", "linked");
    }
}
