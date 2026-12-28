import { clientUuid } from "./clientUuid.ts";
export interface OutsourcingWriteResult {
  ok: boolean;
  status: number;
  pendingBillNo?: string;
  accountConflict?: boolean;
  message: string;
  data?: Record<string, unknown>;
}

export interface OutsourcingWorkOrderPayload {
  billDate?: string;
  billNo?: string;
  expectedVersion?: number;
  sourceBillNo?: string;
  supplyMode?: string;
  supplierCode?: string;
  productCode?: string;
  qty?: number|string;
  planDeliveryDate?: string;
  remark?: string;
}

export async function postJson(path: string, payload: Record<string, unknown>, method = "POST", key?:string): Promise<OutsourcingWriteResult> {
  try {
    const response = await fetch(path, {
      method,
      headers: { "Content-Type": "application/json", ...(key ? {"Idempotency-Key":key} : {}) },
      body: JSON.stringify(compactPayload(payload))
    });
    if (response.status === 409 && response.headers?.get?.("X-Account-Conflict") === "true") {
      return { ok: false, status: 409, accountConflict: true, message: "账套已切换，请刷新后重试。" };
    }
    const data = await parseJson(response);
    if (!response.ok) {
      return {
        ok: false,
        status: response.status,
        message: errorMessage(data) || (response.status === 409 ? "单据版本、状态、库存或余量已变化，请重新打开核对后再操作。" : "委外单据提交失败。"),
        data
      };
    }
    return {
      ok: true,
      status: response.status,
      message: "",
      data
    };
  } catch {
    return {
      ok: false,
      status: 0,
      message: "网络异常，委外单据提交失败。"
    };
  }
}

async function getJson(path: string, signal?: AbortSignal): Promise<OutsourcingWriteResult> {
  try {
    const response = await fetch(path, {signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15_000)]) : AbortSignal.timeout(15_000)});
    if (response.status === 409 && response.headers?.get?.("X-Account-Conflict") === "true") {
      return { ok: false, status: 409, accountConflict: true, message: "账套已切换，请刷新后重试。" };
    }
    const data = await parseJson(response);
    if (!response.ok) {
      return {
        ok: false,
        status: response.status,
        message: errorMessage(data) || "委外单据读取失败。",
        data
      };
    }
    return {
      ok: true,
      status: response.status,
      message: "",
      data
    };
  } catch {
    return {
      ok: false,
      status: 0,
      message: "网络异常，委外单据读取失败。"
    };
  }
}

async function parseJson(response: Response): Promise<Record<string, unknown> | undefined> {
  try {
    return await response.json() as Record<string, unknown>;
  } catch {
    return undefined;
  }
}

function errorMessage(data: Record<string, unknown> | undefined) {
  const message = data?.message ?? data?.error;
  return typeof message === "string" && /[一-龥]/.test(message) ? message : "";
}

function compactPayload(payload: Record<string, unknown>) {
  return Object.fromEntries(
    Object.entries(payload).filter(([, value]) => value !== "" && value !== undefined && value !== null)
  );
}

export function saveOutsourcingWorkOrder(payload: OutsourcingWorkOrderPayload) {
  return postJson("/api/outsourcing/work-orders/draft", payload as unknown as Record<string, unknown>);
}

async function transitionWorkOrder(billNo: string, expectedVersion: number | undefined, action: "audit" | "reverse", signal?:AbortSignal): Promise<OutsourcingWriteResult> {
  const result = await postJson(`/api/outsourcing/work-orders/${encodeURIComponent(billNo)}/${action}`, { expectedVersion });
  if (!result.ok) {
    if (result.status === 409 && !result.accountConflict) result.message = "加工单版本、状态或下游单据已变化，请刷新后重新核对。";
    return result;
  }
  const detail = await fetchOutsourcingWorkOrder(billNo,signal);
  const data = detail.data;
  if (detail.accountConflict) return detail;
  if (!detail.ok || !data || data.billNo !== billNo || !Number.isSafeInteger(data.version)
      || data.version !== result.data?.version || data.status !== result.data?.status
      || !Array.isArray(data.lines) || !data.lines.length || !Array.isArray(data.components) || (!data.components.length && data.supplyMode !== "VENDOR_SUPPLIED")) {
    return { ok: false, status: detail.status, message: "操作已成功，但详情读取失败或单据再次变化。已保留原表，请手动刷新。" };
  }
  return detail;
}

export function auditOutsourcingWorkOrder(billNo: string, expectedVersion: number | undefined, signal?:AbortSignal) {
  return transitionWorkOrder(billNo, expectedVersion, "audit",signal);
}

export function reverseOutsourcingWorkOrder(billNo: string, expectedVersion: number | undefined, signal?:AbortSignal) {
  return transitionWorkOrder(billNo, expectedVersion, "reverse",signal);
}

export function fetchOutsourcingWorkOrder(billNo: string, signal?: AbortSignal) {
  return getJson(`/api/outsourcing/work-orders/${encodeURIComponent(billNo)}`,signal);
}

export function fetchOutsourcingWorkOrderSources(target: "issue" | "receipt") {
  return getJson(`/api/outsourcing/work-orders/sources?target=${encodeURIComponent(target)}`);
}

export function validQuantity(value: unknown) {
  if (typeof value !== "string" && typeof value !== "number") return false;
  const text = String(value);
  return /^\d{1,14}(?:\.\d{1,4})?$/.test(text) && /[1-9]/.test(text);
}

export function canVoidDraft(permitted: boolean, status: string, billNo: string, dirty: boolean, version?: number) {
  return permitted && status === "DRAFT" && !!billNo && !dirty && Number.isSafeInteger(version);
}

export function deleteWorkOrder(billNo: string, expectedVersion: number) {
  return postJson("/api/outsourcing/work-orders/"+encodeURIComponent(billNo), { expectedVersion }, "DELETE");
}

export function voidOutsourcingDraft(kind: string, billNo: string, expectedVersion: number) {
  return postJson(`/api/outsourcing/${kind}/${encodeURIComponent(billNo)}/void`, { expectedVersion });
}

async function pushDetail(path: string, payload: Record<string, unknown>,
                          fetchDetail: (no: string,signal?:AbortSignal) => Promise<OutsourcingWriteResult>, key?:string,signal?:AbortSignal): Promise<OutsourcingWriteResult> {
  if ("qty" in payload && !validQuantity(payload.qty)) {
    return { ok: false, status: 400, message: "数量必须大于 0 且最多四位小数。" };
  }
  const pushed = await postJson(path, payload, "POST", key);
  if (!pushed.ok) return pushed;
  const no = String(pushed.data?.billNo || "");
  if (!no) return { ok: false, status: 0, message: "下推未返回单号，请查列表核对。" };
  const detail = await fetchDetail(no,signal);
  if (detail.accountConflict) return detail;
  if (!detail.ok || !detail.data || detail.data.billNo !== no || !Array.isArray(detail.data.lines) || !detail.data.lines.length) {
    return { ok: false, status: detail.status, pendingBillNo:no, message: `单据 ${no} 已存在，详情读取失败，请重试加载详情或从列表重新打开。` };
  }
  return { ...detail, message: pushed.data?.reused ? `已复用同一来源的有效单据 ${no}，未重复生成。` : "" };
}

export function pushOutsourcingIssue(billNo: string,key=clientUuid(),signal?:AbortSignal) {
  return pushDetail(`/api/outsourcing/work-orders/${encodeURIComponent(billNo)}/push-issue`, {}, fetchOutsourcingIssue,key,signal);
}

export function pushOutsourcingReceipt(billNo: string, qty: number|string,key=clientUuid(),signal?:AbortSignal) {
  return pushDetail(`/api/outsourcing/work-orders/${encodeURIComponent(billNo)}/push-receipt`, { qty }, fetchOutsourcingReceipt,key,signal);
}

export async function auditOutsourcingIssue(billNo: string, expectedVersion: number | undefined, signal?:AbortSignal) {
  const result = await postJson(`/api/outsourcing/issues/${encodeURIComponent(billNo)}/audit`, { expectedVersion });
  if (!result.ok) return result;
  const detail = await fetchOutsourcingIssue(billNo,signal);
  if (detail.accountConflict) return detail;
  if (!detail.ok || detail.data?.version !== result.data?.version || !Array.isArray(detail.data?.lines))
    return { ok: false, status: 409, data: undefined, message: "操作已成功，请重新打开单据核对最新明细。" };
  return detail;
}

export async function reverseOutsourcingIssue(billNo: string, expectedVersion: number | undefined, signal?:AbortSignal) {
  const result = await postJson(`/api/outsourcing/issues/${encodeURIComponent(billNo)}/reverse`, { expectedVersion });
  if (!result.ok) return result;
  const detail = await fetchOutsourcingIssue(billNo,signal);
  if (detail.accountConflict) return detail;
  if (!detail.ok || detail.data?.version !== result.data?.version || !Array.isArray(detail.data?.lines))
    return { ok: false, status: 409, data: undefined, message: "操作已成功，请重新打开单据核对最新明细。" };
  return detail;
}

export function fetchOutsourcingIssue(billNo: string, signal?: AbortSignal) {
  return getJson(`/api/outsourcing/issues/${encodeURIComponent(billNo)}`,signal);
}

export async function auditOutsourcingReceipt(billNo: string, expectedVersion: number | undefined, signal?:AbortSignal) {
  const result = await postJson(`/api/outsourcing/receipts/${encodeURIComponent(billNo)}/audit`, { expectedVersion });
  if (!result.ok) return result;
  const detail = await fetchOutsourcingReceipt(billNo,signal);
  if (detail.accountConflict) return detail;
  if (!detail.ok || detail.data?.version !== result.data?.version || !Array.isArray(detail.data?.lines))
    return { ok: false, status: 409, data: undefined, message: "操作已成功，请重新打开单据核对最新明细。" };
  return detail;
}

export async function reverseOutsourcingReceipt(billNo: string, expectedVersion: number | undefined, signal?:AbortSignal) {
  const result = await postJson(`/api/outsourcing/receipts/${encodeURIComponent(billNo)}/reverse`, { expectedVersion });
  if (!result.ok) return result;
  const detail = await fetchOutsourcingReceipt(billNo,signal);
  if (detail.accountConflict) return detail;
  if (!detail.ok || detail.data?.version !== result.data?.version || !Array.isArray(detail.data?.lines))
    return { ok: false, status: 409, data: undefined, message: "操作已成功，请重新打开单据核对最新明细。" };
  return detail;
}

export function fetchOutsourcingReceipt(billNo: string, signal?: AbortSignal) {
  return getJson(`/api/outsourcing/receipts/${encodeURIComponent(billNo)}`,signal);
}

export function fetchOutsourcingReceiptSources(target: "return" | "scrap") {
  return getJson(`/api/outsourcing/receipts/sources?target=${encodeURIComponent(target)}`);
}

export function pushOutsourcingReturn(billNo: string, qty: number|string,signal?:AbortSignal) {
  return pushDetail(`/api/outsourcing/receipts/${encodeURIComponent(billNo)}/push-return`, { qty }, fetchOutsourcingReturn,undefined,signal);
}

export function pushOutsourcingScrap(billNo: string, qty: number|string,signal?:AbortSignal) {
  return pushDetail(`/api/outsourcing/receipts/${encodeURIComponent(billNo)}/push-scrap`, { qty }, fetchOutsourcingScrap,undefined,signal);
}

export function auditOutsourcingReturn(billNo: string, expectedVersion: number | undefined) {
  return postJson(`/api/outsourcing/returns/${encodeURIComponent(billNo)}/audit`, { expectedVersion });
}

export function reverseOutsourcingReturn(billNo: string, expectedVersion: number | undefined) {
  return postJson(`/api/outsourcing/returns/${encodeURIComponent(billNo)}/reverse`, { expectedVersion });
}

export function fetchOutsourcingReturn(billNo: string, signal?: AbortSignal) {
  return getJson(`/api/outsourcing/returns/${encodeURIComponent(billNo)}`,signal);
}

export function auditOutsourcingScrap(billNo: string, expectedVersion: number | undefined) {
  return postJson(`/api/outsourcing/scraps/${encodeURIComponent(billNo)}/audit`, { expectedVersion });
}

export function reverseOutsourcingScrap(billNo: string, expectedVersion: number | undefined) {
  return postJson(`/api/outsourcing/scraps/${encodeURIComponent(billNo)}/reverse`, { expectedVersion });
}

export function fetchOutsourcingScrap(billNo: string, signal?: AbortSignal) {
  return getJson(`/api/outsourcing/scraps/${encodeURIComponent(billNo)}`,signal);
}

export function flowLabel(type:string) {
  const labels:Record<string,string> = {OPENING_INIT:"期初入池",ISSUE:"发料",MATERIAL_RETURN:"毛坯退料",RECEIPT_CONSUME:"入库核销",POOL_SCRAP:"对账报废"};
  return (labels[type.replace(/_REVERSE$/, "")] || "在制变动") + (type.endsWith("_REVERSE") ? "反审核" : "");
}
