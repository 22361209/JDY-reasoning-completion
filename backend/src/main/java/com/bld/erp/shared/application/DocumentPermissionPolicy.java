package com.bld.erp.shared.application;

import java.util.Map;
import java.util.Set;

import com.bld.erp.system.security.CurrentPermissionService;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

@Component
public class DocumentPermissionPolicy {
    private static final Map<String, String> PERMISSIONS = Map.ofEntries(
        Map.entry("salesQuote", "sales.order"),
        Map.entry("salesOrder", "sales.order"),
        Map.entry("deliveryNotice", "sales.out"),
        Map.entry("salesOut", "sales.out"),
        Map.entry("salesReturn", "sales.out"),
        Map.entry("purchaseRequisition", "purchase.order"),
        Map.entry("purchasePlan", "purchase.order"),
        Map.entry("purchaseOrder", "purchase.order"),
        Map.entry("purchaseIn", "purchase.in"),
        Map.entry("purchaseReturn", "purchase.return"),
        Map.entry("productionPlan", "production.task"),
        Map.entry("productionTask", "production.task"),
        Map.entry("materialIssue", "production.document"),
        Map.entry("materialReturn", "production.document"),
        Map.entry("materialScrap", "production.document"),
        Map.entry("outsourcingWorkOrder", "production.document"),
        Map.entry("outsourcingIssue", "production.document"),
        Map.entry("outsourcingReturn", "production.document"),
        Map.entry("outsourcingIn", "production.document"),
        Map.entry("outsourcingScrap", "production.document"),
        Map.entry("productIn", "production.document"),
        Map.entry("otherStockIn", "inventory.other_stock_in"),
        Map.entry("otherStockOut", "inventory.other_stock_out"),
        Map.entry("cashTransfer", "finance.cash_transfer"),
        Map.entry("stockTransfer", "inventory.stock_transfer"),
        Map.entry("stockCount", "inventory.stock_count"),
        Map.entry("stockCountGain", "inventory.stock_count_gain"),
        Map.entry("stockCountLoss", "inventory.stock_count_loss")
    );
    private static final Set<DocumentAction> WRITE_ACTIONS = Set.of(
        DocumentAction.CREATE, DocumentAction.AUDIT, DocumentAction.REVERSE, DocumentAction.DELETE
    );

    private final CurrentPermissionService permissionService;

    public DocumentPermissionPolicy(CurrentPermissionService permissionService) {
        this.permissionService = permissionService;
    }

    public void requirePermission(String documentType, DocumentAction action) {
        var readPermission = permissionCode(documentType, DocumentAction.READ);
        requireAction(action);
        if ("stockTransfer".equals(documentType) && action!=DocumentAction.READ)
            throw new ResponseStatusException(HttpStatus.FORBIDDEN,"历史调拨单仅供查询，请使用调拨出库单和调拨入库单");
        if (!permissionService.hasPermission(readPermission)) {
            throw denied(readPermission);
        }
        if (action == DocumentAction.LOCK) {
            if (WRITE_ACTIONS.stream().noneMatch(write -> permissionService.hasPermission(permissionCode(documentType, write)))) {
                throw denied("此单据的录单、审核、反审核或删除权限");
            }
        } else if (action != DocumentAction.READ) {
            var actionPermission = permissionCode(documentType, action);
            if (!permissionService.hasPermission(actionPermission)) {
                throw denied(actionPermission);
            }
        }
    }

    public boolean hasPermission(String documentType, DocumentAction action) {
        var readPermission = permissionCode(documentType, DocumentAction.READ);
        requireAction(action);
        if (("stockTransfer".equals(documentType) && action!=DocumentAction.READ) || !permissionService.hasPermission(readPermission)) {
            return false;
        }
        return action == DocumentAction.READ || (action == DocumentAction.LOCK
            ? WRITE_ACTIONS.stream().anyMatch(write -> permissionService.hasPermission(permissionCode(documentType, write)))
            : permissionService.hasPermission(permissionCode(documentType, action)));
    }

    public String permissionCode(String documentType, DocumentAction action) {
        var permission = documentType == null ? null : PERMISSIONS.get(documentType);
        if (permission == null) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "不支持的单据类型");
        }
        requireAction(action);
        if (action == DocumentAction.LOCK) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "编辑锁需要读取及至少一个写动作权限");
        }
        // The transfer endpoints use a single permission for reading and posting.
        if ("cashTransfer".equals(documentType) && (action == DocumentAction.READ || action == DocumentAction.CREATE
                || action == DocumentAction.AUDIT || action == DocumentAction.REVERSE)) {
            return "finance.cash_transfer.audit";
        }
        return permission + switch (action) {
            case READ -> ".read";
            case CREATE -> ".create";
            case AUDIT -> ".audit";
            case REVERSE -> ".reverse";
            case DELETE -> ".delete";
            case LOCK -> throw new IllegalStateException("LOCK has no single permission code");
        };
    }

    public Set<String> supportedDocumentTypes() {
        return PERMISSIONS.keySet();
    }

    private void requireAction(DocumentAction action) {
        if (action == null) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "缺少单据权限动作");
        }
    }

    private ResponseStatusException denied(String permission) {
        return new ResponseStatusException(HttpStatus.FORBIDDEN, "当前角色无权执行该操作：" + permission);
    }
}
