export type MaterialDictionary = "product-category-list" | "product-name-list";

export function isMaterialDictionary(id: string): id is MaterialDictionary {
  return id === "product-category-list" || id === "product-name-list";
}

export function showInNavigation(id: string) {
  return !isMaterialDictionary(id.split(":", 1)[0]);
}

export function hasEntryPermission(
  entry: { permission?: string; permissions?: string[] },
  hasPermission: (permission?: string) => boolean
) {
  return entry.permissions?.length
    ? entry.permissions.some(permission => hasPermission(permission))
    : hasPermission(entry.permission);
}

export function categoryControls(productList: boolean, maintain: boolean, collapsed: boolean) {
  return { collapsible: productList, manage: productList && maintain, collapsed: productList && collapsed };
}

export function createRequestGuard() {
  let revision = 0;
  return {
    begin() {
      const current = ++revision;
      return () => current === revision;
    },
    invalidate() { revision++; }
  };
}

export async function categoryStillAvailable(
  selected: string, names: string[], total: number, exact: () => Promise<boolean | undefined>
) {
  if (!selected || names.includes(selected)) return true;
  // A failed lookup cannot establish that the selection has disappeared.
  return total > names.length ? await exact() : false;
}

export function nameCreationRequest(value: string) {
  return { listKey: "product-name-list", fieldName: "name", label: "物料名称", value: value.trim() };
}

export function applyAuditedName(
  target: { form: Record<string, string>; recentlyAuditedLookupValues: Record<string, string> },
  originalName: string, name: string, audited: boolean
) {
  if (!audited || !name.trim() || target.form.name !== originalName) return false;
  target.form.name = name.trim();
  target.recentlyAuditedLookupValues.name = name.trim();
  return true;
}

export interface ProductFilters {
  context: string;
  category: string;
  keyword: string;
  status: string;
  columns: Record<string, { operator: string; value: string }>;
}
