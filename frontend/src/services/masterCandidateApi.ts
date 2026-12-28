import { fetchListRows, type ListFetchResult, type ListQuery } from "./listApi";

export type ProductSelection = "all" | "sale" | "purchase" | "inventory" | "produce" | "subcontract" | "bomParent"
  | "sale-inventory" | "purchase-inventory" | "produce-inventory";

type ColumnFilters = NonNullable<ListQuery["columnFilters"]>;
const capabilityFields: Record<ProductSelection, readonly string[]> = {
  all: [], bomParent: ["bomParent"], subcontract: ["isSubcontract"], sale: ["isSale"], purchase: ["isPurchase"], inventory: ["isInventory"], produce: ["isProduce"],
  "sale-inventory": ["isSale", "isInventory"],
  "purchase-inventory": ["isPurchase", "isInventory"],
  "produce-inventory": ["isProduce", "isInventory"]
};

/** Required predicates are applied last, before the server counts or pages rows. */
export function buildApprovedEnabledFilters(userFilters: ColumnFilters = {}): ColumnFilters {
  return { ...userFilters, status: { operator: "等于", value: "启用" }, auditStatus: { operator: "等于", value: "已审核" } };
}

export function buildProductCandidateFilters(selection: ProductSelection = "all", userFilters: ColumnFilters = {}): ColumnFilters {
  if (!Object.prototype.hasOwnProperty.call(capabilityFields, selection)) throw new Error("未定义物料选择用途。");
  const filters = buildApprovedEnabledFilters(userFilters);
  for (const field of capabilityFields[selection]) filters[field] = { operator: "等于", value: "是" };
  return filters;
}

export function productSelectionForDocument(documentType: string): ProductSelection {
  const selections: Record<string, ProductSelection> = {
    salesQuote: "sale", salesOrder: "sale", salesOut: "sale-inventory", deliveryNotice: "sale-inventory",
    purchaseOrder: "purchase", purchaseIn: "purchase-inventory",
    otherStockIn: "inventory", otherStockOut: "inventory", stockTransfer: "inventory",
    stockCount: "inventory", stockCountGain: "inventory", stockCountLoss: "inventory", materialIssue: "inventory",
    productIn: "produce-inventory", productionPlan: "bomParent", productionTask: "produce",
    // Source-line APIs own reverse eligibility; current capabilities do not filter their snapshots.
    salesReturn: "all", purchaseReturn: "all", materialReturn: "all"
  };
  const selection = selections[documentType];
  if (!selection) throw new Error(`未定义单据物料选择用途：${documentType}`);
  return selection;
}

function candidateFailure(message: string): ListFetchResult {
  return { ok: false, status: 409, forbidden: false, message, data: null };
}

export async function fetchProductCandidates(query: ListQuery, selection: ProductSelection = "all", signal?:AbortSignal): Promise<ListFetchResult> {
  if (!Object.prototype.hasOwnProperty.call(capabilityFields, selection)) return candidateFailure("未定义物料选择用途，请关闭后重试。");
  const result = await fetchListRows("product-master-selector", {
    ...query, status: "启用", columnFilters: buildProductCandidateFilters(selection, query.columnFilters)
  },{signal});
  if (result.ok && result.data && result.data.rows.some(row => row.status !== "启用" || row.auditStatus !== "已审核"
    || capabilityFields[selection].some(field => field === "bomParent"
      ? row.isProduce !== "是" && row.isSubcontract !== "是"
      : row[field] !== "是"))) {
    return candidateFailure("物料候选状态与当前用途不一致，请重新查询。");
  }
  return result;
}

function isProductLookup(key: string) {
  return key === "product-master-list" || key === "product-master-selector";
}

export async function fetchMasterCandidates(listKey: string, query: ListQuery, signal?:AbortSignal): Promise<ListFetchResult> {
  if (isProductLookup(listKey)) return fetchProductCandidates(query,"all",signal);
  const selectors: Record<string, string> = {
    "customer-master-list": "customer-master-selector",
    "warehouse-master-list": "warehouse-master-selector",
    "unit-master-list": "unit-master-selector",
    "production-department-list": "production-department-selector",
    "product-name-list": "product-name-selector",
    "product-category-list": "product-category-selector",
  };
  const result = await fetchListRows(selectors[listKey] ?? listKey, { ...query, status: "启用", columnFilters: buildApprovedEnabledFilters(query.columnFilters) },{signal});
  if (result.ok && result.data && result.data.rows.some(row => row.status !== "启用" || row.auditStatus !== "已审核")) {
    return candidateFailure("可选资料状态已变化，请重新查询。");
  }
  return result;
}

export function candidateLimitMessage(total: number, shown: number): string {
  return total > shown ? `当前显示 ${shown} 条，共 ${total} 条；请缩小关键词范围或打开完整选择器。` : "";
}

export interface CandidateLookup {
  field: string;
  value: string;
  spec?: string;
}

function exactLookupFilters(listKey: string, lookup: CandidateLookup): ColumnFilters {
  const filters: ColumnFilters = { [lookup.field]: { operator: "等于", value: lookup.value } };
  if (lookup.spec && isProductLookup(listKey)) filters.spec = { operator: "等于", value: lookup.spec };
  return filters;
}

/** Every page is fetched with the same mandatory server-side eligibility predicates. */
async function collectCandidateRows(listKey: string, columnFilters: ColumnFilters, selection: ProductSelection, signal?: AbortSignal) {
  const rows: Record<string, unknown>[] = [];
  const seen = new Set<string>();
  let expectedTotal: number | null = null;
  for (let page = 1; ; page += 1) {
    const query: ListQuery = { keyword: "", page, pageSize: 100, sortField: "code", sortOrder: "asc", columnFilters };
    const result = isProductLookup(listKey)
      ? await fetchProductCandidates(query, selection, signal) : await fetchMasterCandidates(listKey, query, signal);
    if (!result.ok || !result.data) throw new Error(result.message || "引用资料查询失败。");
    const data = result.data;
    if (!Number.isSafeInteger(data.total) || data.total < 0 || data.page !== page || data.pageSize !== 100
      || (expectedTotal !== null && expectedTotal !== data.total)) throw new Error("候选资料在查询期间发生变化，请重新查询。");
    if (data.total > 500) throw new Error(`候选资料共 ${data.total} 条，超过大小写兼容查询上限 500 条；请从列表选择，或输入准确大小写的唯一编码。`);
    expectedTotal = data.total;
    if (data.rows.length !== Math.min(100, data.total - rows.length)) throw new Error("候选资料分页不完整，请重新查询。");
    for (const row of data.rows) {
      const id = String(row.id ?? "").trim();
      if (!id || seen.has(id)) throw new Error("候选资料在查询期间发生变化，请重新查询。");
      seen.add(id);
      rows.push(row);
    }
    if (rows.length === data.total) return rows;
  }
}

/** Exact lookup remains the fast path, even when the eligible domain exceeds 500 rows. */
export async function fetchCasefoldCandidateRows(listKey: string, lookups: CandidateLookup[], selection: ProductSelection = "all", signal?: AbortSignal) {
  const terms = lookups.filter(lookup => lookup.value.trim());
  const hasCase = (value: string) => value.toLowerCase() !== value.toUpperCase();
  if (!terms.some(lookup => hasCase(lookup.value) || hasCase(lookup.spec ?? ""))) return [];
  const fold = (value: unknown) => String(value ?? "").trim().toLowerCase();
  // Do not narrow this scan by a case-sensitive keyword, field or spec predicate.
  const rows = await collectCandidateRows(listKey, {}, selection, signal);
  for (const lookup of terms) {
    const matches = rows.filter(row => fold(row[lookup.field]) === fold(lookup.value)
      && (!lookup.spec || !isProductLookup(listKey) || fold(row.spec) === fold(lookup.spec)));
    if (matches.length > 1) throw new Error(`“${lookup.value}”存在同名或大小写冲突资料，请从列表选择，或输入准确大小写的唯一编码。`);
    const match = matches[0];
    if (!match) continue;
    const canonical = { field: lookup.field, value: String(match[lookup.field] ?? ""),
      spec: lookup.spec ? String(match.spec ?? "") : "" };
    const verified = await collectCandidateRows(listKey, exactLookupFilters(listKey, canonical), selection, signal);
    if (verified.length !== 1 || String(verified[0]?.id ?? "") !== String(match.id)
      || fold(verified[0]?.[lookup.field]) !== fold(lookup.value)
      || (lookup.spec && isProductLookup(listKey) && fold(verified[0]?.spec) !== fold(lookup.spec))) {
      throw new Error("候选资料在查询期间发生变化，请重新查询。");
    }
    return verified;
  }
  return [];
}
