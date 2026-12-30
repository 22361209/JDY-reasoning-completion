import { PERMISSIONS } from "../../shared/standards/permissions/permissionCatalog.generated.ts"
import type { WorkTabKind } from "../../stores/tabs";
import { hasDataListDefinition } from "../../components/list/useDataListDefinition";
import { isRegisteredReportEntry } from "../reports/reportRegistry";

export interface HomeNavigationEntry {
  id: string;
  label: string;
  module: string;
  mode: WorkTabKind;
  queryable?: boolean;
  dirty?: boolean;
  permission?: string;
  permissions?: string[];
}

export interface HomeNavigationModule {
  name: string;
  excluded?: boolean;
  groups: { title: string; entries: HomeNavigationEntry[] }[];
}

// These shell-mode entries have dedicated rendered pages in App.vue.
// The visible quick-application placeholders deliberately are not included.
export const implementedShellEntryIds = new Set([
  "bom-query", "production-routing", "steel-costing", "product-fitment", "customer-material-price", "supplier-material-price", "outsourcing-vendor-pool", "outsourcing-material-return-list",
  "master-data-import", "account-set-settings", "opening-stock-settings", "numbering-rule-settings",
  "export-template-settings", "print-template-settings", "role-permission-settings", "user-role-list", "security-settings", "business-params", "notification-provider-settings",
  "quality-drawing", "quality-daily",
  "sales-shipment-photos", "sales-export-docs", "sales-kits", "sales-catalog", "sales-inquiries", "sales-prospects",
  "transfer-out", "transfer-out-list", "transfer-in", "transfer-in-list",
  "in-transit-receive", "in-transit", "relay-kanban", "welding-sop"
]);

// purchase-order-tracking is discovered through the list definition only.
const implementedFormEntryIds = new Set([
  "sales-quote-form", "sales-order-form", "delivery-notice-form", "sales-out-form", "sales-return-form",
  "purchase-requisition-form", "purchase-order-form", "purchase-in-form", "purchase-return-form",
  "cash-transfer-form", "bom-form", "production-plan-form", "production-task-form",
  "material-issue-form", "material-return-form", "material-scrap-form", "product-in-form",
  "outsourcing-work-order-form", "outsourcing-issue-form", "outsourcing-receipt-form", "outsourcing-return-form", "outsourcing-scrap-form",
  "other-in-form", "other-out-form", "stock-transfer-form", "stock-count-form", "stock-count-gain-form", "stock-count-loss-form"
]);

export function isImplementedHomeEntry(entry: HomeNavigationEntry): boolean {
  if (entry.mode === "shell") return implementedShellEntryIds.has(entry.id);
  if (entry.mode === "form") return implementedFormEntryIds.has(entry.id);
  if (entry.mode === "report" && isRegisteredReportEntry(entry.id)) return true;
  if (entry.mode !== "list" && entry.mode !== "report") return false;
  const listKey = entry.mode === "list" && entry.id !== "purchase-order-tracking" && !entry.id.endsWith("-list") && !entry.id.endsWith("-report") ? `${entry.id}-list` : entry.id;
  return hasDataListDefinition(listKey);
}

// Search and saved links share this alias. It never enters the module menu.
export const fitmentShortcut: HomeNavigationEntry = {
  id: "product-fitment", label: "产品目录 · 车型与 OE 适配", module: "销售管理", mode: "shell",
  permissions: [PERMISSIONS.MASTER_FITMENT_READ, PERMISSIONS.MASTER_FITMENT_MANAGE]
};

export function searchHomeNavigation(modules: readonly HomeNavigationModule[], keyword: string, canOpen: (entry: HomeNavigationEntry) => boolean) {
  const terms = keyword.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  return modules.filter((module) => !module.excluded).map((module) => ({
    module: module.name,
    entries: module.groups.flatMap((group) => group.entries).flatMap((entry) => {
      if (entry.id !== "sales-catalog" || !canOpen(entry)) return [entry];
      const legacy = "车型与 适配 适配总表 适配查缺/撞码";
      return terms.some(term => term === fitmentShortcut.id || term === "oe" || legacy.includes(term)) ? [fitmentShortcut] : [entry];
    }).filter((entry) => {
      if (!isImplementedHomeEntry(entry) || !canOpen(entry)) return false;
      const text = [entry.label, entry.id==="steel-costing"?"算重":entry.id === fitmentShortcut.id ? "适配总表" : "", entry.id, entry.module].join(" ").toLocaleLowerCase();
      return terms.every((term) => text.includes(term));
    })
  })).filter((group) => group.entries.length > 0);
}
