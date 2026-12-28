package com.bld.erp.workbench;

import com.bld.erp.system.security.CurrentPermissionService;
import java.util.*;

// Keep the menu keys and any-of grants aligned with modules/catalog.ts (workbench.test.mjs).
final class WorkbenchEntries {
    private static final Map<String, List<String>> MENU = new LinkedHashMap<>();
    static {
        MENU.put("sales-catalog", List.of("sales.catalog.read", "master.fitment.read", "master.fitment.manage"));
        MENU.put("sales-inquiries", List.of("sales.inquiry.use"));
        MENU.put("sales-prospects", List.of("sales.prospect.manage"));
        MENU.put("sales-shipment-photos", List.of("sales.shipment_photo.view"));
        MENU.put("sales-export-docs", List.of("sales.export_doc.view"));
        MENU.put("sales-kits", List.of("sales.kit.view"));
        MENU.put("sales-order-form", List.of("sales.order.read"));
        MENU.put("delivery-notice-form", List.of("sales.out.read"));
        MENU.put("sales-out-form", List.of("sales.out.read"));
        MENU.put("sales-return-form", List.of("sales.out.read"));
        MENU.put("sales-detail", List.of("sales.order.read"));
        MENU.put("sales-summary", List.of("sales.order.read"));
        MENU.put("sales-order-tracking", List.of("sales.order.read"));
        MENU.put("purchase-requisition-list", List.of("purchase.order.read"));
        MENU.put("purchase-order-form", List.of("purchase.order.read"));
        MENU.put("purchase-order-tracking", List.of("purchase.order.read"));
        MENU.put("purchase-in-form", List.of("purchase.in.read"));
        MENU.put("purchase-return-form", List.of("purchase.return.read"));
        MENU.put("purchase-summary-report", List.of("purchase.order.read"));
        MENU.put("inventory-query-list", List.of("inventory.stock.view"));
        MENU.put("opening-stock-settings", List.of("inventory.opening_stock.manage"));
        MENU.put("transfer-out", List.of("inventory.stock_transfer.read"));
        MENU.put("transfer-out-list", List.of("inventory.stock_transfer.read"));
        MENU.put("transfer-in", List.of("inventory.transfer.receive"));
        MENU.put("transfer-in-list", List.of("inventory.transfer.receive"));
        MENU.put("stock-transfer-form", List.of("inventory.stock_transfer.read"));
        MENU.put("stock-count-form", List.of("inventory.stock_count.read"));
        MENU.put("stock-count-gain-form", List.of("inventory.stock_count_gain.read"));
        MENU.put("stock-count-loss-form", List.of("inventory.stock_count_loss.read"));
        MENU.put("other-in-form", List.of("inventory.other_stock_in.read"));
        MENU.put("other-out-form", List.of("inventory.other_stock_out.read"));
        MENU.put("in-transit-receive", List.of("inventory.transfer.receive"));
        MENU.put("in-transit", List.of("inventory.stock_transfer.audit", "inventory.transfer.variance.manage"));
        MENU.put("inventory-movement-detail", List.of("inventory.stock.view"));
        MENU.put("cash-transfer-form", List.of("finance.cash_transfer.audit"));
        MENU.put("production-plan-list", List.of("production.task.read"));
        MENU.put("production-task-form", List.of("production.task.read"));
        MENU.put("material-issue-form", List.of("production.document.read"));
        MENU.put("material-return-form", List.of("production.document.read"));
        MENU.put("material-scrap-form", List.of("production.document.read"));
        MENU.put("product-in-form", List.of("production.document.read"));
        MENU.put("bom-query", List.of("master.data.manage", "production.task.read", "production.task.create", "inventory.stock.view"));
        MENU.put("production-routing", List.of("production.routing.read"));
        MENU.put("bom-list", List.of("master.data.manage"));
        MENU.put("kit-analysis-list", List.of("production.task.read"));
        MENU.put("task-track-report", List.of("production.task.read"));
        MENU.put("material-scrap-summary", List.of("production.document.read"));
        MENU.put("welding-sop", List.of("production.welding_sop.view", "production.welding_sop.manage"));
        MENU.put("relay-kanban", List.of("production.relayKanban.read"));
        MENU.put("quality-drawing", List.of("quality.drawing.view", "quality.drawing.manage", "quality.spec.manage"));
        MENU.put("quality-daily", List.of("quality.inspection.view", "quality.inspection.record"));
        MENU.put("outsourcing-work-order-list", List.of("production.document.read"));
        MENU.put("outsourcing-vendor-pool", List.of("production.document.read"));
        MENU.put("outsourcing-material-return-list", List.of("production.document.read"));
        MENU.put("outsourcing-issue-list", List.of("production.document.read"));
        MENU.put("outsourcing-receipt-list", List.of("production.document.read"));
        MENU.put("outsourcing-return-list", List.of("production.document.read"));
        MENU.put("outsourcing-scrap-list", List.of("production.document.read"));
        MENU.put("product-master-list", List.of("master.product.read"));
        MENU.put("customer-material-price", List.of("master.customerMaterialPrice.read", "master.customerMaterialPrice.manage"));
        MENU.put("supplier-material-price", List.of("master.supplierMaterialPrice.read", "master.supplierMaterialPrice.manage"));
        MENU.put("steel-costing", List.of("master.supplierMaterialPrice.read", "master.supplierMaterialPrice.manage"));
        MENU.put("unit-master-list", List.of("master.data.manage"));
        MENU.put("customer-master-list", List.of("master.data.manage"));
        MENU.put("supplier-master-list", List.of("master.data.manage"));
        MENU.put("warehouse-master-list", List.of("master.data.manage"));
        MENU.put("production-department-list", List.of("master.data.manage"));
        MENU.put("employee-master-list", List.of("master.data.manage", "system.role_permission.manage"));
        MENU.put("financial-account-master-list", List.of("master.data.manage"));
        MENU.put("account-set-settings", List.of("system.account_set.manage"));
        MENU.put("numbering-rule-settings", List.of("system.numbering_rule.manage"));
        MENU.put("security-settings", List.of("system.security.manage"));
        MENU.put("notification-provider-settings", List.of("system.notification_provider.manage"));
        MENU.put("user-role-list", List.of("system.role_permission.manage"));
        MENU.put("operation-log-list", List.of("system.audit_log.view"));
        MENU.put("export-template-settings", List.of("system.print_template.manage"));
        MENU.put("print-template-settings", List.of("system.print_template.manage"));
        MENU.put("business-params", List.of("system.businessParams.read"));
        MENU.put("stock-alert-list", List.of("inventory.stock.view"));
    }

    static boolean allowed(String key, CurrentPermissionService user) {
        if (key == null || !MENU.containsKey(key)) return false;
        if ("account-set-settings".equals(key) && user.platformAdmin()) return true;
        return MENU.get(key).stream().anyMatch(user::hasAccountMenuPermission);
    }

    static List<String> defaults(CurrentPermissionService user) {
        // Prefer a cross-section of daily operations, then fill from this role's other menus.
        var keys = new LinkedHashSet<>(List.of("sales-order-form", "purchase-order-form", "production-task-form",
            "inventory-query-list", "sales-out-form", "purchase-in-form", "quality-daily", "product-master-list"));
        keys.addAll(MENU.keySet());
        return keys.stream().filter(key -> allowed(key, user)).limit(8).toList();
    }

    private WorkbenchEntries() {}
}
