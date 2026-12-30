package com.bld.erp;

import com.bld.erp.shared.application.DocumentAction;
import com.bld.erp.shared.application.DocumentPermissionPolicy;
import com.bld.erp.system.security.CurrentPermissionService;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

class DocumentPermissionPolicyTest {
    private final Set<String> granted = new HashSet<>();
    private final CurrentPermissionService service = mock(CurrentPermissionService.class);
    private final DocumentPermissionPolicy policy = new DocumentPermissionPolicy(service);

    @Test
    void allGroupsAndActions() {
        var groups = Map.ofEntries(
            Map.entry("sales.order", "salesQuote salesOrder"),
            Map.entry("sales.out", "deliveryNotice salesOut salesReturn"),
            Map.entry("purchase.order", "purchasePlan purchaseRequisition purchaseOrder"),
            Map.entry("purchase.in", "purchaseIn"),
            Map.entry("purchase.return", "purchaseReturn"),
            Map.entry("production.task", "productionPlan productionTask"),
            Map.entry("production.document", "materialIssue materialReturn materialScrap productIn "
                + "outsourcingWorkOrder outsourcingIssue outsourcingReturn outsourcingIn outsourcingScrap"),
            Map.entry("inventory.other_stock_in", "otherStockIn"),
            Map.entry("inventory.other_stock_out", "otherStockOut"),
            Map.entry("inventory.stock_count", "stockCount"),
            Map.entry("inventory.stock_count_gain", "stockCountGain"),
            Map.entry("inventory.stock_count_loss", "stockCountLoss"),
            Map.entry("inventory.stock_transfer", "stockTransfer"),
            Map.entry("finance.cash_transfer", "cashTransfer")
        );
        var expected = new HashSet<String>();
        groups.forEach((group, types) -> {
            for (String type : types.split(" ")) {
                expected.add(type);
                for (var action : DocumentAction.values()) {
                    if (action == DocumentAction.LOCK) continue;
                    var suffix = type.equals("cashTransfer") && action != DocumentAction.DELETE
                        ? "audit" : action.name().toLowerCase(java.util.Locale.ROOT);
                    assertThat(policy.permissionCode(type, action)).isEqualTo(group + "." + suffix);
                }
            }
        });
        assertThat(policy.supportedDocumentTypes()).isEqualTo(expected);
        assertThatThrownBy(() -> policy.permissionCode("unknown", DocumentAction.READ))
            .isInstanceOf(ResponseStatusException.class);
    }

    @Test
    void readAndWriteAreBothRequiredForLocksAndActions() {
        when(service.hasPermission(anyString())).thenAnswer(call -> granted.contains(call.getArgument(0)));
        for (String type : policy.supportedDocumentTypes()) {
            for (var action : DocumentAction.values()) {
                granted.clear();
                check(type, action, false);
                granted.add(policy.permissionCode(type, DocumentAction.READ));
                boolean cash = type.equals("cashTransfer") && action != DocumentAction.DELETE;
                check(type, action, action == DocumentAction.READ || cash);
                granted.add(policy.permissionCode(type, action == DocumentAction.LOCK ? DocumentAction.CREATE : action));
                check(type, action, !type.equals("stockTransfer") || action == DocumentAction.READ);
            }
        }
    }

    private void check(String type, DocumentAction action, boolean allowed) {
        assertThat(policy.hasPermission(type, action)).as("%s %s", type, action).isEqualTo(allowed);
        if (allowed) policy.requirePermission(type, action);
        else assertThatThrownBy(() -> policy.requirePermission(type, action)).isInstanceOf(ResponseStatusException.class);
    }
}
