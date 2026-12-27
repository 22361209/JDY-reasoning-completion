export type Side = "customer" | "supplier";
export type Choice = { id: string; code: string; name: string };
export type Price = { currency_code: string; unit_price: string; tax_rate: number; tax_included: boolean; version: number };
export type Mapping = {
  id: string; spec: string | null; partner_name: string; product_code: string; product_name: string;
  partner_product_code: string; partner_product_name: string | null; remark: string | null; enabled: boolean;
  is_default: boolean; version: number; prices: Price[];
};
export type Audit = {
  batch_id: string | null; batch_no: string | null; partner_product_code: string; cursor: string; operated_at: string; operator_name: string; reason: string; source: string; currency_code: string;
  old_unit_price: string | null; new_unit_price: string; old_tax_rate: number | null; new_tax_rate: number;
  old_tax_included: boolean | null; new_tax_included: boolean;
};

const emptyReason = "调价原因不能为空";
const longReason = "原因不能超过1000字";
const boundary = /[\s\u001c-\u001f\u0085\u200b-\u200d]/;
export function priceReason(raw: string) {
  let start = 0, end = raw.length;
  while (start < end && boundary.test(raw[start])) start++;
  while (end > start && boundary.test(raw[end - 1])) end--;
  if (start === end) throw new Error(emptyReason);
  if (end - start > 1000) throw new Error(longReason);
  return raw.slice(start, end);
}

// maxlength silently truncates pasted text. Reject the whole paste and keep the draft.
export function reasonPasteError(event: ClipboardEvent) {
  const input = event.target as HTMLInputElement;
  const selected = (input.selectionEnd ?? 0) - (input.selectionStart ?? 0);
  if (input.value.length - selected + (event.clipboardData?.getData("text/plain").length ?? 0) > input.maxLength) {
    event.preventDefault();
    return longReason;
  }
  return "";
}

export function partnerMaterialPriceApi(side: Side, account: string, signal: AbortSignal) {
  return async function request<T>(path: string, method = "GET", data?: unknown): Promise<T> {
    let response: Response;
    let text: string;
    try {
      response = await fetch("/api/master-data/" + side + "-material-prices/" + path, {
        method, signal, headers: { "Content-Type": "application/json", "X-Account-Set-Id": account },
        body: data ? JSON.stringify(data) : undefined
      });
      text = await response.text();
    } catch {
      throw new Error("网络连接异常，请检查网络后重试");
    }
    if (response.status === 403 && !signal.aborted) window.dispatchEvent(new Event("partner-permission-refresh"));
    const messages: Record<number, string> = {
      400: path.startsWith("audit?") ? "请检查审计日期范围、来源与币种" :
        path.startsWith("adjustments/") ? "请核对调价目标、幅度、零价确认和调价原因（必填，最多 1000 字）" : "请检查编码、单价、税率和调价原因（必填，最多 1000 字）",
      401: "登录已失效，请重新登录",
      403: "当前账号无权执行此操作，正在刷新权限",
      404: "对照不存在或已不可见，请刷新列表",
      409: "资料已变化或存在冲突，请刷新后重试"
    };
    let result;
    try { result = JSON.parse(text); }
    catch { throw Object.assign(new Error(messages[response.status] || "服务响应异常，请稍后重试"), {status: response.status}); }
    if (!response.ok) {
      if (response.status === 400 && (result?.message === emptyReason || result?.message === longReason)) {
        throw Object.assign(new Error(result.message), { status: 400 });
      }
      const safeConflicts = [side === "customer" ? "重复客户料号" : "重复供应商料号", "重复默认映射", "停用对照不能设为默认", "对照已停用",
        "往来方或物料不存在、未审核或已停用", "资料被占用，请重试", "价格已变更，请刷新", "对照已变更，请刷新"];
      if (response.status === 409 && safeConflicts.includes(result?.message)) throw Object.assign(new Error(result.message), { status: response.status });
      throw Object.assign(new Error(messages[response.status] || "服务暂时不可用，请稍后重试"), {status: response.status});
    }
    return result;
  };
}

const codes = ["CNY", "USD", "EUR", "HKD", "JPY", "GBP"] as const;
export type CurrencyCode = typeof codes[number];
export const currencies: string[] = [...codes];
export type CompareRow = {
  mappingId: string; partnerName: string; partnerProductCode: string; unit: string;
  unitPrice: string | null; taxRate: number | null; taxIncluded: boolean | null; priceMissing: boolean; normalizedComparePrice?: string | null;
};
export type PriceCandidate = CompareRow & {
  mappingVersion: number; priceVersion: number | null; productId: string; productCode: string; productName: string;
  partnerId: string; partnerProductName: string | null; spec: string | null; isDefault: boolean;
  excludedPrice?: string; includedPrice?: string; currencyCode: string;
};
export type ResolveResult = { status: "NONE" | "UNIQUE" | "MULTIPLE"; candidates: PriceCandidate[] };
export type ReverseResult = { found: false } | { found: true; candidate: PriceCandidate };
export type Preview = {
  previewDigest: string; hasZeroPriceTarget: boolean; blockedCount: number; changedCount: number;
  unchangedCount: number; canConfirm: boolean;
  details: { mappingId: string; expectedVersion: number | null; code: string; partner: string;
    currencyCode: string; taxRate: number | null; taxIncluded: boolean | null;
    oldPrice: string | null; newPrice: string | null; difference: string | null; percent: string | null;
    oldZero: boolean; unchanged: boolean; status: "BLOCKED" | "UNCHANGED" | "CHANGED"; blockReason: string | null }[];
};
