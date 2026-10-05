package com.jdy.erp.system.application.list;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.util.HashSet;
import java.util.Set;

import com.jdy.erp.system.security.CurrentPermissionService;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

class DocumentListActionPermissionTest {
    @ParameterizedTest
    @CsvSource({
        "sales-order-form-list,sales.order", "sales-out-list,sales.out", "purchase-requisition-list,purchase.order",
        "purchase-in-list,purchase.in", "purchase-return-list,purchase.return", "production-plan-list,production.task",
        "material-issue-list,production.document", "other-in-list,inventory.other_stock_in",
        "other-out-list,inventory.other_stock_out", "stock-transfer-list,inventory.stock_transfer",
        "stock-count-list,inventory.stock_count", "stock-count-gain-list,inventory.stock_count_gain",
        "stock-count-loss-list,inventory.stock_count_loss", "outsourcing-work-order-list,production.document"
    })
    void listAndExportRequireExactReadWithoutGrantingWrites(String key, String prefix) {
        var granted = new HashSet<String>();
        var guard = guard(granted);
        forbidden(() -> guard.assertReadable(key));
        granted.add(prefix + ".audit");
        forbidden(() -> guard.assertReadable(key));
        granted.clear();
        granted.add(prefix + ".read");
        guard.assertReadable(key);
        guard.assertExportable(key, "current");
        granted.clear();
        forbidden(() -> guard.assertExportable(key, "current"));
    }

    @ParameterizedTest
    @CsvSource({
        "sales-quote-source-selector,sales.order", "sales-order-source-selector,sales.out",
        "delivery-notice-source-selector,sales.out", "sales-out-return-source-selector,sales.out",
        "purchase-requisition-source-selector,purchase.order", "purchase-order-source-selector,purchase.in",
        "purchase-in-source-selector,purchase.return", "production-task-source-selector,production.document",
        "product-in-task-source-selector,production.document", "material-return-source-selector,production.document",
        "material-scrap-source-selector,production.document", "outsourcing-work-order-issue-source-selector,production.document",
        "outsourcing-work-order-receipt-source-selector,production.document", "outsourcing-receipt-return-source-selector,production.document",
        "outsourcing-receipt-scrap-source-selector,production.document"
    })
    void everyFixedEntryPurposeRequiresTargetReadAndCreateAndNeverExports(String key, String prefix) {
        var granted = new HashSet<>(Set.of(prefix + ".read"));
        var guard = guard(granted);
        forbidden(() -> guard.assertReadable(key));
        granted.add(prefix + ".audit");
        forbidden(() -> guard.assertReadable(key));
        granted.add(prefix + ".create");
        guard.assertReadable(key);
        forbidden(() -> guard.assertExportable(key, "current"));
        granted.remove(prefix + ".read");
        forbidden(() -> guard.assertReadable(key));
    }

    @ParameterizedTest
    @CsvSource({
        "purchase-order-source-selector,purchase.in,purchase-order-form-list",
        "purchase-in-source-selector,purchase.return,purchase-in-form-list",
        "sales-order-source-selector,sales.out,sales-order-form-list",
        "production-task-source-selector,production.document,production-task-form-list"
    })
    void targetEntryPermissionDoesNotGrantFullSourceRead(String selector, String target, String source) {
        var guard = guard(new HashSet<>(Set.of(target + ".read", target + ".create")));
        guard.assertReadable(selector);
        forbidden(() -> guard.assertReadable(source));
        forbidden(() -> guard.assertExportable(source, "current"));
    }

    private ListStubStateGuard guard(Set<String> granted) {
        var permissions = mock(CurrentPermissionService.class);
        when(permissions.hasPermission(anyString())).thenAnswer(call -> granted.contains(call.getArgument(0, String.class)));
        doAnswer(call -> {
            if (!granted.contains(call.getArgument(0, String.class))) throw new ResponseStatusException(HttpStatus.FORBIDDEN);
            return null;
        }).when(permissions).requirePermission(anyString());
        return new ListStubStateGuard(new ListQueryContractRegistry(), permissions);
    }

    private void forbidden(Runnable call) {
        assertThatThrownBy(call::run).isInstanceOfSatisfying(ResponseStatusException.class,
            error -> assertThat(error.getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN));
    }
}
