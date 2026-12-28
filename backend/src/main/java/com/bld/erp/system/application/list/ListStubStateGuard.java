package com.bld.erp.system.application.list;

import java.util.List;
import java.util.Map;

import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;
import com.bld.erp.system.security.CurrentPermissionService;
import com.bld.erp.shared.application.DocumentAction;
import com.bld.erp.shared.application.DocumentPermissionPolicy;

@Component
public class ListStubStateGuard {
    private static final Map<String, String> DOCUMENT_LISTS = Map.ofEntries(
        Map.entry("sales-quote-form-list", "salesQuote"),
        Map.entry("sales-order-form-list", "salesOrder"),
        Map.entry("delivery-notice-form-list", "deliveryNotice"),
        Map.entry("sales-out-list", "salesOut"), Map.entry("sales-out-form-list", "salesOut"),
        Map.entry("sales-return-form-list", "salesReturn"),
        Map.entry("purchase-requisition-list", "purchaseRequisition"),
        Map.entry("purchase-order-form-list", "purchaseOrder"),
        Map.entry("purchase-in-list", "purchaseIn"), Map.entry("purchase-in-form-list", "purchaseIn"),
        Map.entry("purchase-return-list", "purchaseReturn"), Map.entry("purchase-return-form-list", "purchaseReturn"),
        Map.entry("production-plan-list", "productionPlan"),
        Map.entry("production-task-list", "productionTask"), Map.entry("production-task-form-list", "productionTask"),
        Map.entry("material-issue-list", "materialIssue"), Map.entry("material-issue-form-list", "materialIssue"),
        Map.entry("material-return-form-list", "materialReturn"),
        Map.entry("material-scrap-form-list", "materialScrap"),
        Map.entry("product-in-list", "productIn"), Map.entry("product-in-form-list", "productIn"),
        Map.entry("other-in-list", "otherStockIn"), Map.entry("other-in-form-list", "otherStockIn"),
        Map.entry("other-out-list", "otherStockOut"), Map.entry("other-out-form-list", "otherStockOut"),
        Map.entry("stock-transfer-list", "stockTransfer"), Map.entry("stock-transfer-form-list", "stockTransfer"),
        Map.entry("stock-count-list", "stockCount"), Map.entry("stock-count-form-list", "stockCount"),
        Map.entry("stock-count-gain-list", "stockCountGain"), Map.entry("stock-count-gain-form-list", "stockCountGain"),
        Map.entry("stock-count-loss-list", "stockCountLoss"), Map.entry("stock-count-loss-form-list", "stockCountLoss")
    );
    private static final Map<String, String> SOURCE_TARGETS = Map.ofEntries(
        Map.entry("sales-quote-source-selector", "salesOrder"),
        Map.entry("sales-order-source-selector", "deliveryNotice"),
        Map.entry("delivery-notice-source-selector", "salesOut"),
        Map.entry("sales-out-return-source-selector", "salesReturn"),
        Map.entry("purchase-requisition-source-selector", "purchaseOrder"),
        Map.entry("purchase-order-source-selector", "purchaseIn"),
        Map.entry("purchase-in-source-selector", "purchaseReturn"),
        Map.entry("production-task-source-selector", "materialIssue"),
        Map.entry("product-in-task-source-selector", "productIn"),
        Map.entry("material-return-source-selector", "materialReturn"),
        Map.entry("material-scrap-source-selector", "materialScrap")
    );
    private static final java.util.Set<String> OUTSOURCING_LISTS = java.util.Set.of(
        "outsourcing-work-order-list", "outsourcing-issue-list", "outsourcing-receipt-list",
        "outsourcing-return-list", "outsourcing-scrap-list"
    );
    private static final java.util.Set<String> OUTSOURCING_SOURCES = java.util.Set.of(
        "outsourcing-work-order-issue-source-selector", "outsourcing-work-order-receipt-source-selector",
        "outsourcing-receipt-return-source-selector", "outsourcing-receipt-scrap-source-selector"
    );
    private static final Map<String, String> READ_PERMISSIONS = Map.ofEntries(
        Map.entry("inventory-query-list", "inventory.stock.view"),
        Map.entry("stock-alert-list", "inventory.stock.view"),
        Map.entry("purchase-order-tracking", "purchase.order.read"),
        Map.entry("purchase-summary-report", "purchase.order.read"),
        Map.entry("task-track-report", "production.task.read"),
        Map.entry("kit-analysis-list", "production.task.read"),
        Map.entry("bom-list", "master.data.manage"),
        Map.entry("customer-master-list", "master.data.manage"),
        Map.entry("warehouse-master-list", "master.data.manage"),
        Map.entry("unit-master-list", "master.data.manage"),
        Map.entry("production-department-list", "master.data.manage"),
        Map.entry("product-name-list", "master.data.manage"),
        Map.entry("product-category-list", "master.data.manage"),
        Map.entry("supplier-master-list", "master.data.manage")
    );
    private static final Map<String, List<String>> READ_PERMISSION_ALTERNATIVES = Map.of(
        "product-master-list", List.of("master.product.read"),
        "employee-master-list", List.of("master.data.manage", "system.role_permission.manage"),
        "employee-master-selector", List.of("master.data.manage", "system.role_permission.manage"),
        "financial-account-master-list", List.of("master.data.manage"),
        "financial-account-master-selector", List.of("master.data.manage"),
        "financial-account-settlement-selector", List.of("finance.cash_transfer.audit")
    );

    private static final List<String> PRODUCT_SELECT = List.of(
        "master.product.read", "master.product.write", "master.product.audit", "master.product.delete",
        "master.data.manage", "inventory.stock.view", "inventory.opening_stock.manage", "master.fitment.read", "master.fitment.manage",
        "master.customerMaterialPrice.read", "master.customerMaterialPrice.manage",
        "master.supplierMaterialPrice.read", "master.supplierMaterialPrice.manage");

    private final ListQueryContractRegistry contractRegistry;
    private final CurrentPermissionService currentPermissionService;
    private final DocumentPermissionPolicy documentPermissions;

    public ListStubStateGuard(
        ListQueryContractRegistry contractRegistry,
        CurrentPermissionService currentPermissionService
    ) {
        this.contractRegistry = contractRegistry;
        this.currentPermissionService = currentPermissionService;
        this.documentPermissions = new DocumentPermissionPolicy(currentPermissionService);
    }

    public void assertReadable(String listKey) {
        assertReadable(listKey, "current");
    }

    public void assertReadable(String listKey, String scope) {
        if ("outsourcing-surface-list".equals(listKey)) throw new ResponseStatusException(HttpStatus.GONE, "旧委外表面处理列表已退役");
        boolean dictionary = java.util.Set.of("warehouse-master-selector", "unit-master-selector",
            "production-department-selector", "product-name-selector", "product-category-selector").contains(listKey);
        boolean customer = "customer-master-selector".equals(listKey);
        if (!dictionary && !customer && !DOCUMENT_LISTS.containsKey(listKey) && !SOURCE_TARGETS.containsKey(listKey)
            && !OUTSOURCING_LISTS.contains(listKey) && !OUTSOURCING_SOURCES.contains(listKey)
            && !READ_PERMISSIONS.containsKey(listKey) && !READ_PERMISSION_ALTERNATIVES.containsKey(listKey)
            && !List.of("role-list", "user-role-list", "product-master-selector", "supplier-master-selector",
                        "operation-log-list").contains(listKey))
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "未授权的列表");
        contractRegistry.contractFor(listKey, "header");
        if (customer && List.of("master.data.manage", "master.customerMaterialPrice.read",
                "master.customerMaterialPrice.manage").stream().noneMatch(currentPermissionService::hasPermission)
            && List.of("salesQuote", "salesOrder", "deliveryNotice", "salesOut", "salesReturn", "otherStockOut")
                .stream().noneMatch(type -> documentPermissions.hasPermission(type, DocumentAction.READ)
                    || documentPermissions.hasPermission(type, DocumentAction.CREATE)))
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "无客户选择权限");

        if ("role-list".equals(listKey) || "user-role-list".equals(listKey)) {
            currentPermissionService.requirePlatformPermission("system.role_permission.manage");
        }
        var documentType = DOCUMENT_LISTS.get(listKey);
        if (documentType != null) {
            documentPermissions.requirePermission(documentType, DocumentAction.READ);
        }
        var targetType = SOURCE_TARGETS.get(listKey);
        if (targetType != null) {
            documentPermissions.requirePermission(targetType, DocumentAction.CREATE);
        }
        if (OUTSOURCING_LISTS.contains(listKey) || OUTSOURCING_SOURCES.contains(listKey)) {
            currentPermissionService.requirePermission("production.document.read");
            if (OUTSOURCING_SOURCES.contains(listKey)) {
                currentPermissionService.requirePermission("production.document.create");
            }
        }
        if ((dictionary || "product-master-selector".equals(listKey))
            && PRODUCT_SELECT.stream().noneMatch(currentPermissionService::hasPermission)
            && DOCUMENT_LISTS.values().stream().distinct()
                .noneMatch(type -> documentPermissions.hasPermission(type, DocumentAction.READ)
                    || currentPermissionService.hasPermission(documentPermissions.permissionCode(type, DocumentAction.CREATE)))) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "无物料候选权限");
        }
        if ("supplier-master-selector".equals(listKey)
            && !currentPermissionService.hasPermission("master.data.manage")
            && List.of("master.product.write", "production.document.create", "master.supplierMaterialPrice.read",
                "master.supplierMaterialPrice.manage").stream().noneMatch(currentPermissionService::hasPermission)
            && List.of("purchaseOrder", "purchaseIn", "purchaseReturn", "otherStockIn").stream()
                .noneMatch(type -> documentPermissions.hasPermission(type, DocumentAction.CREATE))) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "供应商候选需要基础资料维护或相应单据录单权限");
        }

        var permissionAlternatives = READ_PERMISSION_ALTERNATIVES.get(listKey);
        if (permissionAlternatives != null && permissionAlternatives.stream().noneMatch(currentPermissionService::hasPermission)) {
            throw new ResponseStatusException(
                HttpStatus.FORBIDDEN,
                "Missing any permission: " + String.join(" or ", permissionAlternatives)
            );
        }
        var requiredPermission = READ_PERMISSIONS.get(listKey);
        if (requiredPermission != null) {
            currentPermissionService.requirePermission(requiredPermission);
        }
        if (!"operation-log-list".equals(listKey)) {
            return;
        }
        var normalizedScope = scope == null || scope.isBlank() ? "current" : scope.toLowerCase(java.util.Locale.ROOT);
        if (!java.util.Set.of("current", "platform", "historical").contains(normalizedScope)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unsupported operation-log scope");
        }
        currentPermissionService.requirePermission("system.audit_log.view");
        if (!"current".equals(normalizedScope)) {
            if (!currentPermissionService.platformAdmin()) {
                throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Operation-log platform scopes require ADMIN");
            }
            currentPermissionService.requirePermission("system.account_set.manage");
        }
    }

    public void assertExportable(String listKey, String scope) {
        assertReadable(listKey, scope);
        if (listKey.endsWith("-selector")) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "录单来源候选不支持整表导出，请从有读取权限的源单列表导出");
        }
    }
}
