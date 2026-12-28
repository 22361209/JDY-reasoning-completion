import { parseTradeJson } from "./tradeJson";
export interface PurchasePlanningResult<T> {
  ok: boolean;
  status: number;
  message: string;
  data?: T;
  versionConflict?: boolean;
}

export interface PurchaseRequisitionDocument {
  printCount?: number;
  createdByName?: string;
  remark?:string;
  sourceType?: "PRODUCTION_PLAN" | "MANUAL" | "LEGACY_UNKNOWN";
  id?: string;
  billNo: string;
  sourcePlanId?: string;
  sourcePlanNo: string;
  billDate: string;
  department: string;
  status: string;
  totalAmount?: number | string;
  ownerName?: string;
  version?: number | string;
}

export interface PurchaseRequisitionLine {
  sourceLimit?:string; needDate?:string; lineRemark?:string;
  id: string;
  lineNo: number | string;
  sourcePlanId?: string;
  sourcePlanLineId?: string;
  sourcePlanNo?: string;
  sourceTaskId?: string;
  sourceLevel: number | string;
  sourceBomLineId?: string;
  sourceBomCode: string;
  sourceBomVersionNo?: number | string;
  sourceBomLineNo: number | string;
  sourceBomPath?: string;
  productId?: string;
  productCode: string;
  productName: string;
  spec: string;
  unit: string;
  netWeight?: string | null;
  grossWeight?: string | null;
  warehouseId?: string;
  warehouseCode: string;
  supplierId?: string;
  supplierCode: string;
  supplierName: string;
  qty: number | string;
  orderedQty: number | string;
  plannedQty: number | string;
  remainingQty: number | string;
  planDeliveryDate: string;
}

export interface PurchaseRequisitionDetail {
  action?: string;
  document: PurchaseRequisitionDocument;
  lines: PurchaseRequisitionLine[];
}

export interface PurchaseRequisitionDraftPayload {
  currency?:string; exchangeRate?:string; remark?:string; requestId?:string;
  billNo: string;
  expectedVersion?: number;
  documentId: string;
  lines: Array<{
    id?: string;
    qty: number | string;
    supplierCode: string;
  }>;
}

export interface PurchasePlanDocument {
  printCount?: number;
  createdByName?: string;
  id?: string;
  billNo: string;
  sourceRequisitionId?: string;
  sourceRequisitionNo: string;
  supplierId?: string;
  supplierCode: string;
  supplierName: string;
  billDate: string;
  department: string;
  status: string;
  ownerName?: string;
  createdAt?: string;
  updatedAt?: string;
  version?: number | string;
  totalQty?: number | string;
  lineCount?: number | string;
}

export interface PurchasePlanLine {
  id: string;
  lineNo: number | string;
  sourceRequisitionLineId?: string;
  sourceRequisitionNo?: string;
  sourceRequisitionLineNo: number | string;
  productId?: string;
  productCode: string;
  productName: string;
  spec: string;
  unit: string;
  netWeight?: string | null;
  grossWeight?: string | null;
  warehouseId?: string;
  warehouseCode: string;
  qty: number | string;
  orderedQty?: number | string;
  remainingOrderQty?: number | string;
  unitPrice?: number | string;
  taxRate?: number | string;
  planDeliveryDate: string;
}

export interface PurchasePlanDetail {
  action?: string;
  document: PurchasePlanDocument;
  lines: PurchasePlanLine[];
}

export function fetchPurchaseRequisitionDetail(billNo: string, signal?: AbortSignal) {
  return requestJson<PurchaseRequisitionDetail>(
    `/api/purchase-requisitions/${encodeURIComponent(billNo)}`,
    "GET", undefined, signal
  );
}

const manualFields = new Set([
  "qty","productId","productCode","supplierId","supplierCode","warehouseCode","unitPrice",
  "taxRate","taxIncluded","originalUnitPrice","partnerMappingId","mappingVersion","priceVersion",
  "partnerMaterialCode","partnerMaterialName","needDate","planDeliveryDate","lineRemark","currencyCode","exchangeRate","fxStatus"
]);

export function manualRequisitionBody(payload: PurchaseRequisitionDraftPayload) {
  const {currency,exchangeRate,remark,requestId,lines}=payload;
  return {currency,exchangeRate,remark,requestId,lines:lines.map(line=>
    Object.fromEntries(Object.entries(line).filter(([key])=>manualFields.has(key))))};
}

export function savePurchaseRequisitionDraft(payload: PurchaseRequisitionDraftPayload) {
  if (payload.billNo) return requestJson<PurchaseRequisitionDetail>("/api/purchase-requisitions/draft", "POST", payload);
  return requestJson<PurchaseRequisitionDetail>("/api/purchase-requisitions/manual","POST",manualRequisitionBody(payload));
}

export interface Conversion {
  groups?: Array<{key:{currencyCode:string;exchangeRate:string};supplierName:string;supplierCode:string;
    lines:Array<{sourceLineNo:number;qty:string}>;total:string}>;
  blockers?: Array<{lineNo:number;reasons:string[]}>;
  drafts?: Array<{lineNo:number;billNo:string;qty:string}>;
  orders?: Array<{billNo:string;id:string}>;
}
export function convertOrders(no:string,payload:object,preview:boolean,signal:AbortSignal) {
  return requestJson<Conversion>(`/api/purchase-requisitions/${encodeURIComponent(no)}/orders${preview?"/preview":""}`,
    "POST",payload,signal);
}

export function retireRequest(no:string,id:string,expectedVersion:string,reason?:string) {
  return requestJson<object>(`/api/purchase-requisitions/${encodeURIComponent(no)}${reason?"/void":""}`,
    reason?"POST":"DELETE",{id,expectedVersion,reason});
}

export function auditPurchaseRequisition(billNo: string, documentId: string, expectedVersion: string) {
  return requestJson<PurchaseRequisitionDetail>(
    `/api/purchase-requisitions/${encodeURIComponent(billNo)}/audit`,
    "POST",
    { documentId, expectedVersion }
  );
}

export function reversePurchaseRequisition(billNo: string, documentId: string, expectedVersion: string) {
  return requestJson<PurchaseRequisitionDetail>(
    `/api/purchase-requisitions/${encodeURIComponent(billNo)}/reverse`,
    "POST",
    { documentId, expectedVersion }
  );
}

export function fetchPurchasePlanDetail(billNo: string, signal?: AbortSignal) {
  return requestJson<PurchasePlanDetail>(
    `/api/purchase-plans/${encodeURIComponent(billNo)}`,
    "GET", undefined, signal
  );
}

async function requestJson<T>(path: string, method: "GET" | "POST" | "DELETE", payload?: object, signal?: AbortSignal): Promise<PurchasePlanningResult<T>> {
  try {
    const response = await fetch(path, {
      method, signal,
      headers: { "Content-Type": "application/json" },
      body: payload == null ? undefined : JSON.stringify(payload)
    });
    const raw = await response.text();
    const data = parseResponse<T>(raw);
    if (!response.ok || !data || typeof data!=="object") {
      const versionConflict=response.status===409 && (data as {code?:string})?.code==="PURCHASE_VERSION_CONFLICT";
      return {
        ok: false,
        status: response.status,
        versionConflict,
        message: versionConflict ? "操作冲突，已保留当前内容，请核对最新版本。" : readErrorMessage(data,response.status)
      };
    }
    return {
      ok: true,
      status: response.status,
      message: "",
      data: data as T
    };
  } catch {
    return {
      ok: false,
      status: 0,
      message: "网络异常，采购规划单据处理失败。"
    };
  }
}

function parseResponse<T>(raw: string): T | Record<string, unknown> | undefined {
  if (!raw.trim()) {
    return undefined;
  }
  try {
    return parseTradeJson(raw) as T;
  } catch {
    return undefined;
  }
}

function readErrorMessage(data: unknown, status: number) {
  if (status===401) return "登录已失效，请重新登录。";
  if (status===403) return "当前账号无权执行此操作。";
  if (status>=500) return "服务暂时不可用，请稍后重试。";
  if (data && typeof data === "object") {
    const payload = data as Record<string, unknown>;
    for (const key of ["reason", "message", "detail", "error"]) {
      const value = payload[key];
      if (typeof value === "string" && value.trim()) {
        return value;
      }
    }
  }
  return "采购单据处理失败，请稍后重试。";
}
