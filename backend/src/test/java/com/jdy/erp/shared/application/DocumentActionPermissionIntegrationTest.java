package com.jdy.erp.shared.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.util.HashSet;
import java.util.List;
import java.util.Set;

import com.jdy.erp.system.security.CurrentPermissionService;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

class DocumentActionPermissionIntegrationTest {
    // Independent role expectations: no production registry or permission annotation is read here.
    private static final List<RoleCase> ROLES = List.of(
        new RoleCase("empty", Set.of(), Set.of()),
        new RoleCase("reader", Set.of("read"), Set.of(DocumentAction.READ)),
        new RoleCase("entry", Set.of("read", "create"), Set.of(DocumentAction.READ, DocumentAction.CREATE, DocumentAction.LOCK)),
        new RoleCase("auditor", Set.of("read", "audit"), Set.of(DocumentAction.READ, DocumentAction.AUDIT, DocumentAction.LOCK)),
        new RoleCase("reverser", Set.of("read", "reverse"), Set.of(DocumentAction.READ, DocumentAction.REVERSE, DocumentAction.LOCK)),
        new RoleCase("deleter", Set.of("read", "delete"), Set.of(DocumentAction.READ, DocumentAction.DELETE, DocumentAction.LOCK)),
        new RoleCase("all", Set.of("read", "create", "audit", "reverse", "delete"), Set.of(DocumentAction.values())),
        new RoleCase("create-without-read", Set.of("create"), Set.of()),
        new RoleCase("legacy-audit-only", Set.of("audit"), Set.of()),
        new RoleCase("reverse-without-read", Set.of("reverse"), Set.of()),
        new RoleCase("delete-without-read", Set.of("delete"), Set.of()),
        new RoleCase("all-writes-without-read", Set.of("create", "audit", "reverse", "delete"), Set.of())
    );

    @ParameterizedTest
    @CsvSource({
        "salesOrder,sales.order", "salesOut,sales.out", "purchaseOrder,purchase.order",
        "purchaseIn,purchase.in", "purchaseReturn,purchase.return", "productionTask,production.task",
        "materialIssue,production.document", "otherStockIn,inventory.other_stock_in",
        "otherStockOut,inventory.other_stock_out", "stockTransfer,inventory.stock_transfer",
        "stockCount,inventory.stock_count", "stockCountGain,inventory.stock_count_gain",
        "stockCountLoss,inventory.stock_count_loss"
    })
    void eachGroupEnforcesTheIndependentRoleTruthTable(String type, String prefix) {
        var permissions = mock(CurrentPermissionService.class);
        var granted = new HashSet<String>();
        when(permissions.hasPermission(anyString())).thenAnswer(call -> granted.contains(call.getArgument(0, String.class)));
        var policy = new DocumentPermissionPolicy(permissions);
        for (var role : ROLES) {
            granted.clear();
            role.suffixes().forEach(suffix -> granted.add(prefix + "." + suffix));
            // Unrelated administrator powers must not bypass the document permission.
            granted.add("system.role_permission.manage");
            granted.add("document.lock.override");
            for (var action : DocumentAction.values()) {
                var allowed = role.allowed().contains(action);
                assertThat(policy.hasPermission(type, action)).as("%s/%s/%s", type, role.name(), action).isEqualTo(allowed);
                if (allowed) {
                    policy.requirePermission(type, action);
                } else {
                    assertThatThrownBy(() -> policy.requirePermission(type, action))
                        .as("%s/%s/%s", type, role.name(), action)
                        .isInstanceOfSatisfying(ResponseStatusException.class,
                            error -> assertThat(error.getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN));
                }
            }
        }
    }

    @ParameterizedTest
    @CsvSource({"purchaseRequisition,purchase.order", "purchasePlan,purchase.order", "productionPlan,production.task"})
    void authorizationOnlyTypesUseTheirOwnExactGroup(String type, String prefix) {
        var permissions = mock(CurrentPermissionService.class);
        when(permissions.hasPermission(prefix + ".read")).thenReturn(true);
        when(permissions.hasPermission(prefix + ".audit")).thenReturn(true);
        var policy = new DocumentPermissionPolicy(permissions);
        assertThat(policy.hasPermission(type, DocumentAction.READ)).isTrue();
        assertThat(policy.hasPermission(type, DocumentAction.AUDIT)).isTrue();
        assertThat(policy.hasPermission(type, DocumentAction.CREATE)).isFalse();
        assertThat(policy.hasPermission(type, DocumentAction.REVERSE)).isFalse();
        assertThat(policy.hasPermission(type, DocumentAction.DELETE)).isFalse();
    }

    @Test
    void revocationTakesEffectOnTheNextCallAndOtherGroupsDoNotGrantAccess() {
        var permissions = mock(CurrentPermissionService.class);
        var granted = new HashSet<>(Set.of("sales.order.read", "sales.order.audit", "purchase.order.create", "purchase.order.read"));
        when(permissions.hasPermission(anyString())).thenAnswer(call -> granted.contains(call.getArgument(0, String.class)));
        var policy = new DocumentPermissionPolicy(permissions);
        assertThat(policy.hasPermission("salesOrder", DocumentAction.AUDIT)).isTrue();
        assertThat(policy.hasPermission("salesOrder", DocumentAction.CREATE)).isFalse();
        granted.remove("sales.order.audit");
        assertThat(policy.hasPermission("salesOrder", DocumentAction.AUDIT)).isFalse();
        granted.add("sales.order.audit");
        granted.remove("sales.order.read");
        assertThat(policy.hasPermission("salesOrder", DocumentAction.AUDIT)).isFalse();
    }

    @Test
    void financeRetainsItsExistingDedicatedPermission() {
        var permissions = mock(CurrentPermissionService.class);
        var policy = new DocumentPermissionPolicy(permissions);
        for (var type : List.of("receipt", "payment")) {
            for (var action : DocumentAction.values()) assertThat(policy.hasPermission(type, action)).isFalse();
        }
        when(permissions.hasPermission("finance.settle")).thenReturn(true);
        for (var type : List.of("receipt", "payment")) {
            for (var action : DocumentAction.values()) policy.requirePermission(type, action);
        }
    }

    @Test
    void unknownTypesAndMissingActionsFailClosed() {
        var policy = new DocumentPermissionPolicy(mock(CurrentPermissionService.class));
        for (var type : List.of("unknown", "", "outsourcingWorkOrder", "sales.order", "SalesOrder")) {
            assertThatThrownBy(() -> policy.requirePermission(type, DocumentAction.READ))
                .isInstanceOfSatisfying(ResponseStatusException.class,
                    error -> assertThat(error.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND));
        }
        assertThatThrownBy(() -> policy.requirePermission(null, DocumentAction.READ))
            .isInstanceOfSatisfying(ResponseStatusException.class,
                error -> assertThat(error.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND));
        assertThatThrownBy(() -> policy.requirePermission("salesOrder", null))
            .isInstanceOfSatisfying(ResponseStatusException.class,
                error -> assertThat(error.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST));
    }

    private record RoleCase(String name, Set<String> suffixes, Set<DocumentAction> allowed) {}
}
