import { fetchListRows, type ListFetchResult, type ListQuery } from "./listApi";
import { entryClipboardLookupTerms, masterRowToOption } from "../app/entryPaste";
import type { EntryPasteRefs, MasterOption } from "../app/documentModel";

export type ProductSelection = "all" | "sale" | "purchase" | "inventory" | "produce"
  | "sale-inventory" | "purchase-inventory" | "produce-inventory";

type ColumnFilters = NonNullable<ListQuery["columnFilters"]>;
const capabilityFields: Record<ProductSelection, readonly string[]> = {
  all: [], sale: ["isSale"], purchase: ["isPurchase"], inventory: ["isInventory"], produce: ["isProduce"],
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
    productIn: "produce-inventory", productionPlan: "produce", productionTask: "produce",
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

export async function fetchProductCandidates(query: ListQuery, selection: ProductSelection = "all"): Promise<ListFetchResult> {
  if (!Object.prototype.hasOwnProperty.call(capabilityFields, selection)) return candidateFailure("未定义物料选择用途，请关闭后重试。");
  const result = await fetchListRows("product-master-list", {
    ...query, status: "启用", columnFilters: buildProductCandidateFilters(selection, query.columnFilters)
  });
  if (result.ok && result.data && result.data.rows.some(row => row.status !== "启用" || row.auditStatus !== "已审核"
    || capabilityFields[selection].some(field => row[field] !== "是"))) {
    return candidateFailure("物料候选状态与当前用途不一致，请重新查询。");
  }
  return result;
}

export async function fetchMasterCandidates(listKey: string, query: ListQuery): Promise<ListFetchResult> {
  if (listKey === "product-master-list") return fetchProductCandidates(query);
  const result = await fetchListRows(listKey, { ...query, status: "启用", columnFilters: buildApprovedEnabledFilters(query.columnFilters) });
  if (result.ok && result.data && result.data.rows.some(row => row.status !== "启用" || row.auditStatus !== "已审核")) {
    return candidateFailure("可选资料状态已变化，请重新查询。");
  }
  return result;
}

export function candidateLimitMessage(total: number, shown: number): string {
  return total > shown ? `当前显示 ${shown} 条，共 ${total} 条；请缩小关键词范围或打开完整选择器。` : "";
}

/** Exact lookups page real results and never resolve a pasted code against a static fixture. */
async function exactCandidates(listKey: string, field: "code" | "name", value: string, selection: ProductSelection, spec = "") {
  const rows: MasterOption[] = [];
  const seen = new Set<string>();
  let expectedTotal: number | null = null;
  for (let page = 1; ; page += 1) {
    const columnFilters: ColumnFilters = { [field]: { operator: "等于", value } };
    if (spec && listKey === "product-master-list") columnFilters.spec = { operator: "等于", value: spec };
    const query: ListQuery = { keyword: "", page, pageSize: 100, sortField: "code", sortOrder: "asc", columnFilters };
    const result = listKey === "product-master-list"
      ? await fetchProductCandidates(query, selection) : await fetchMasterCandidates(listKey, query);
    if (!result.ok || !result.data) throw new Error(result.message || "粘贴引用资料查询失败。");
    const data = result.data;
    if (!Number.isSafeInteger(data.total) || data.total < 0 || data.page !== page || data.pageSize !== 100
      || (expectedTotal !== null && expectedTotal !== data.total)) throw new Error("候选资料在查询期间发生变化，请重新粘贴。");
    if (data.total > 500) throw new Error(`“${value}”匹配 ${data.total} 条资料，请改用唯一编码或补全规格后再粘贴。`);
    expectedTotal = data.total;
    for (const row of data.rows) {
      const id = String(row.id ?? row.code ?? "");
      if (!id || seen.has(id)) throw new Error("候选资料在查询期间发生变化，请重新粘贴。");
      seen.add(id);
      rows.push(masterRowToOption(row));
    }
    if (rows.length === data.total) return rows;
    if (!data.rows.length || rows.length > data.total) throw new Error("候选资料分页不完整，请重新粘贴。");
  }
}

export async function loadEntryPasteCandidates(text: string, selection: ProductSelection): Promise<{ ok: true; refs: EntryPasteRefs } | { ok: false; message: string }> {
  const products = new Map<string, MasterOption>();
  const warehouses = new Map<string, MasterOption>();
  const pending = new Map<string, Promise<MasterOption[]>>();
  const exact = (listKey: string, field: "code" | "name", value: string, spec = "") => {
    const key = JSON.stringify([listKey, field, value, spec]);
    if (!pending.has(key)) pending.set(key, exactCandidates(listKey, field, value, selection, spec));
    return pending.get(key)!;
  };
  try {
    for (const [index, lookup] of entryClipboardLookupTerms(text).entries()) {
      let matchedProducts = lookup.productCode ? await exact("product-master-list", "code", lookup.productCode) : [];
      const name = lookup.productName || lookup.productCode;
      if (!matchedProducts.length && name) matchedProducts = await exact("product-master-list", "name", name, lookup.spec);
      if (!matchedProducts.length) return { ok: false, message: `第 ${index + 1} 行物料“${lookup.productCode || lookup.productName}”不存在、未审核、已禁用或不适用于当前业务，请重新选择。` };
      for (const option of matchedProducts) products.set(option.code, option);
      const warehouse = lookup.warehouseCode || lookup.warehouseName;
      if (warehouse) {
        let matchedWarehouses = await exact("warehouse-master-selector", "code", warehouse);
        if (!matchedWarehouses.length) matchedWarehouses = await exact("warehouse-master-selector", "name", warehouse);
        if (matchedWarehouses.length !== 1) return { ok: false, message: `第 ${index + 1} 行仓库“${warehouse}”不可用或不唯一，请使用已审核启用的仓库编码。` };
        warehouses.set(matchedWarehouses[0].code, matchedWarehouses[0]);
      }
    }
    return { ok: true, refs: { products: [...products.values()], warehouses: [...warehouses.values()] } };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "粘贴引用资料查询失败，请重试。" };
  }
}
