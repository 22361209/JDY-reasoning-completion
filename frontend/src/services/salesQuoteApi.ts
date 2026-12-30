import { exactSourceFilter, fetchSourceSelectorRows, type SourceSelectorColumnFilters } from "./sourceSelectorListApi";

export interface SelectableSalesQuoteLine {
  billNo: string;
  customerId?: string;
  customerCode: string;
  customer?: string;
  billDate: string;
  validUntil?: string;
  department?: string;
  ownerName?: string;
  lineNo: number | string;
  productId?: string;
  productCode: string;
  productName?: string;
  spec?: string;
  unit?: string;
  netWeight?: number | string;
  grossWeight?: number | string;
  warehouseCode: string;
  sourceQty?: number | string;
  unitPrice: number | string;
  amount?: number | string;
  taxInclusiveUnitPrice?: number | string;
  taxRate?: number | string;
  taxAmount?: number | string;
	  priceTaxTotal?: number | string;
	  customerMaterialCode?: string;
	  customerOrderNo?: string;
	  lineRemark?: string;
  planDeliveryDate?: string;
}

export async function fetchSelectableSalesQuoteLines(
  customerCode: string,
  query: { keyword?: string; terms?: string[]; columnFilters?: SourceSelectorColumnFilters } = {}
): Promise<{ ok: boolean; message: string; data: SelectableSalesQuoteLine[] }> {
  const result = await fetchSourceSelectorRows({
    listKey: "sales-quote-source-selector",
    keyword: query.keyword, terms: query.terms,
    columnFilters: query.columnFilters,
    fixedFilters: exactSourceFilter("customerCode", customerCode)
  });
  return { ok: result.ok, message: result.message || "销售报价单选单列表加载失败。", data: result.rows as unknown as SelectableSalesQuoteLine[] };
}

export async function setSalesQuoteValid(billNo: string, valid: boolean) {
  const result = await callSalesQuote(`/api/sales-quotes/${encodeURIComponent(billNo)}/valid`, "POST", { valid });
  const doc = (result.data as { document?: { version?: number; enabled?: boolean } } | undefined)?.document;
  if (!result.ok) return { ok: false as const, message: result.message };
  if (!doc || !Number.isSafeInteger(doc.version) || doc.enabled !== valid) {
    return { ok: false as const, message: "报价单回执异常，请刷新后核对。" };
  }
  return { ok: true as const, message: "", version: String(doc.version), enabled: doc.enabled };
}

async function callSalesQuote(url: string, method: string, body?: unknown): Promise<{ ok: boolean; message: string; data?: unknown }> {
  try {
    const response = await fetch(url, {
      method,
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined
    });
    if (!response.ok) {
      return { ok: false, message: await readErrorMessage(response) };
    }
    return { ok: true, message: "", data: await response.json() };
  } catch {
    return { ok: false, message: "网络异常，销售报价单操作失败。" };
  }
}

async function readErrorMessage(response: Response) {
  try {
    const text = await response.text();
    if (!text.trim()) {
      return `销售报价单操作失败（HTTP ${response.status}）。`;
    }
    try {
      const payload = JSON.parse(text) as { reason?: string; message?: string; detail?: string; error?: string };
      return payload.reason || payload.message || payload.detail || payload.error || text;
    } catch {
      return text;
    }
  } catch {
    return `销售报价单操作失败（HTTP ${response.status}）。`;
  }
}
