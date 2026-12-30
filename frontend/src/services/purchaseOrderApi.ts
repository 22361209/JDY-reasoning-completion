import { exactSourceFilter, fetchSourceSelectorRows, type SourceSelectorColumnFilters } from "./sourceSelectorListApi";

export interface SelectablePurchaseOrderLine {
  inFlightDraftQty?: number|string;
  requisitionVersion?: string|number;
  sourceRequisitionLineId?: string;
  version?: number;
  billNo: string;
  supplierId?: string;
  supplierCode: string;
  supplier?: string;
  billDate: string;
  department?: string;
  ownerName?: string;
  lineNo: number | string;
  productId?: string;
  productCode: string;
  productName?: string;
  supplierMaterialCode?: string;
  spec?: string;
  unit?: string;
  netWeight?: number | string;
  grossWeight?: number | string;
  warehouseCode: string;
  planDeliveryDate?: string;
  sourceQty: number | string;
  receivedQty?: number | string;
  overReceivedQty?: number | string;
  receivableWithTolerance?: number | string;
  grossReceivedQty?: number | string;
  returnedQty?: number | string;
  netReceivedQty?: number | string;
  pendingReviewQty?: number | string;
  remainingQty: number | string;
  unitPrice: number | string;
  amount?: number | string;
  taxInclusiveUnitPrice?: number | string;
  priceTaxTotal?: number | string;
  taxRate?: number | string;
  taxAmount?: number | string;
  lineRemark?: string;
}

export async function fetchSelectablePurchaseOrderLines(
  supplierCode: string,
  query: { keyword?: string; terms?: string[]; columnFilters?: SourceSelectorColumnFilters } = {}
): Promise<{ ok: boolean; message: string; data: SelectablePurchaseOrderLine[] }> {
  const result = await fetchSourceSelectorRows({
    listKey: "purchase-order-source-selector",
    keyword: query.keyword, terms: query.terms,
    columnFilters: query.columnFilters,
    fixedFilters: exactSourceFilter("supplierCode", supplierCode)
  });
  return { ok: result.ok, message: result.message || "采购订单选单列表加载失败。", data: result.rows as unknown as SelectablePurchaseOrderLine[] };
}

export async function fetchSelectablePurchaseRequisitionLines(
  supplierCode: string,
  query: { keyword?: string; terms?: string[]; columnFilters?: SourceSelectorColumnFilters } = {},
  editingBillNo?: string
): Promise<{ ok: boolean; message: string; data: SelectablePurchaseOrderLine[] }> {
  const result = await fetchSourceSelectorRows({
    listKey: "purchase-requisition-source-selector", editingBillNo,
    keyword: query.keyword, terms: query.terms,
    columnFilters: query.columnFilters,
    fixedFilters: exactSourceFilter("supplierCode", supplierCode)
  });
  return { ok: result.ok, message: result.message || "采购申请选单列表加载失败。", data: result.rows as unknown as SelectablePurchaseOrderLine[] };
}

async function callPurchaseOrder(url: string, method: string): Promise<{ ok: boolean; message: string; data?: unknown }> {
  try {
    const response = await fetch(url, { method });
    if (!response.ok) {
      return { ok: false, message: await readErrorMessage(response) };
    }
    return { ok: true, message: "", data: await response.json() };
  } catch {
    return { ok: false, message: "网络异常，采购订单操作失败。" };
  }
}

async function readErrorMessage(response: Response) {
  try {
    const text = await response.text();
    if (!text.trim()) {
      return `采购订单操作失败（HTTP ${response.status}）。`;
    }
    try {
      const payload = JSON.parse(text) as { reason?: string; message?: string; detail?: string; error?: string };
      return payload.reason || payload.message || payload.detail || payload.error || text;
    } catch {
      return text;
    }
  } catch {
    return `采购订单操作失败（HTTP ${response.status}）。`;
  }
}
