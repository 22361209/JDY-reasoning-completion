export type PurchaseReturnReplenishmentStatus =
  | "DRAFT_AUTO" | "LEGACY_PENDING" | "LEGACY_REVIEWED" | "AUTO_APPLIED"
  | "NOT_APPLICABLE" | "REVERSED" | "INVALID";

export interface PurchaseReturnReplenishmentLine {
  returnLineNo: number;
  productCode: string;
  productName: string;
  qty: string;
  sourceInNo?: string | null;
  sourceInLineNo?: number | null;
  sourceOrderNo?: string | null;
  sourceOrderLineNo?: number | null;
  status: PurchaseReturnReplenishmentStatus;
  creditQty: string;
  remainingBefore?: string | null;
  remainingAfter?: string | null;
}

export interface PurchaseReturnReplenishmentPreview {
  billNo: string;
  billId: string;
  expectedVersion: number;
  snapshotToken?: string | null;
  status: PurchaseReturnReplenishmentStatus;
  canConfirm: boolean;
  message?: string;
  reviewedAt?: string | null;
  reviewedBy?: string | null;
  reviewReason?: string | null;
  lines: PurchaseReturnReplenishmentLine[];
}

interface ReplenishmentResult {
  ok: boolean;
  message: string;
  status: number;
  versionConflict?: boolean;
  data?: PurchaseReturnReplenishmentPreview;
}

export function fetchPurchaseReturnReplenishment(billNo: string, signal?: AbortSignal) {
  return request(billNo, "replenishment-preview", "GET", undefined, signal);
}

export function reviewPurchaseReturnReplenishment(
  billNo: string,
  body: { documentId: string; expectedVersion: number; snapshotToken: string; reason: string },
  signal?: AbortSignal
) {
  return request(billNo, "replenishment-review", "POST", body, signal);
}

async function request(
  billNo: string, action: string, method: "GET" | "POST", body?: object, signal?: AbortSignal
): Promise<ReplenishmentResult> {
  try {
    const response = await fetch(`/api/purchase-returns/${encodeURIComponent(billNo)}/${action}`, {
      method, cache: "no-store", signal,
      ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {})
    });
    const text = await response.text();
    let payload: unknown;
    try { payload = text ? JSON.parse(text) : undefined; } catch { payload = undefined; }
    if (!response.ok) {
      const error = payload as { code?: string; reason?: string; message?: string; detail?: string } | undefined;
      const message = error?.reason || error?.message || error?.detail;
      return { ok: false, status: response.status, versionConflict: response.status === 409 && error?.code === "PURCHASE_VERSION_CONFLICT",
        message: response.status === 401 ? "登录已失效，请重新登录。"
        : response.status === 403 ? "无权复核采购退货。" : response.status >= 500 ? "服务暂时不可用，请稍后再试。"
        : typeof message === "string" && !/<[^>]*>/.test(message) ? message : "采购退货复核失败，请刷新后核对。" };
    }
    const data = payload as PurchaseReturnReplenishmentPreview | undefined;
    if (!data || data.billNo !== billNo || !data.billId || !Array.isArray(data.lines)
      || !Number.isSafeInteger(data.expectedVersion) || data.expectedVersion < 0) {
      return { ok: false, status: response.status, message: "采购退货复核信息不完整，请重新读取。" };
    }
    return { ok: true, status: response.status, message: "", data };
  } catch (error) {
    return { ok: false, status: 0, message: error instanceof DOMException && error.name === "AbortError"
      ? "读取已取消。" : "网络异常，采购退货复核未完成，请重新读取后核对。" };
  }
}

export function replenishmentStatusLabel(status?: string) {
  const labels: Record<string, string> = {
    DRAFT_AUTO: "审核后自动恢复额度", LEGACY_PENDING: "历史退货待复核",
    LEGACY_REVIEWED: "已复核并恢复额度", AUTO_APPLIED: "已自动恢复原单额度",
    NOT_APPLICABLE: "不适用原单补齐", REVERSED: "已撤回恢复额度", INVALID: "来源待核对"
  };
  return labels[status || ""] || "原单补齐状态待读取";
}

/** Display the server's decimal text without calculating or rounding business quantities. */
export function replenishmentQuantity(value: string | number | null | undefined) {
  if (value === null || value === undefined || value === "") return "—";
  return String(value).replace(/(\.\d*?[1-9])0+$/, "$1").replace(/\.0+$/, "");
}
