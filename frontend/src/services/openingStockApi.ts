import type { SystemInventoryActivation } from "./systemApi";

export interface OpeningStockRow {
  id?: string;
  version?: string;
  originalProductCode?: string;
  originalWarehouseCode?: string;
  productCode: string;
  productName?: string;
  spec?: string;
  unit?: string;
  warehouseCode: string;
  warehouseName?: string;
  qty: string | number;
  unitCost: string | number;
  amount?: string | number;
  remark?: string;
  updatedAt?: string;
}

export function isOpeningStockLine(row: OpeningStockRow) {
  return Boolean(row.productCode.trim() && row.warehouseCode.trim());
}

// Number inputs can emit scientific notation. Keep decimal text all the way to BigDecimal.
export function openingDecimal(value: OpeningStockRow["qty"]) {
  const raw = String(value).trim();
  const match = /^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/.exec(raw);
  if (!match || !(match[2] || match[3])) return raw;
  const digits = match[2] + (match[3] ?? "");
  const exponent = parseInt(match[4] ?? "0", 10);
  if (Math.abs(exponent) > 1000) return raw;
  const point = match[2].length + exponent;
  const decimal = point <= 0 ? "0." + "0".repeat(-point) + digits
    : point >= digits.length ? digits.padEnd(point, "0") : digits.slice(0, point) + "." + digits.slice(point);
  return match[1] + decimal;
}

export interface OpeningStockResult {
  accountConflict?: boolean;
  ok: boolean;
  status: number;
  message: string;
  rows: OpeningStockRow[];
  activation: SystemInventoryActivation | null;
}

export async function fetchOpeningStockRows(expectedAccountSetId: string): Promise<OpeningStockResult> {
  try {
    const response = await fetch("/api/inventory/opening-stock", {headers: {"X-Account-Set-Id": expectedAccountSetId}});
    if (response.status === 409 && response.headers.get("X-Account-Conflict") === "true")
      return { ok:false, status:409, accountConflict:true, message:"账套已切换，请刷新整个页面后重试。", rows:[], activation:null };
    if (!response.ok) {
      const text = await response.text();
      return { ok: false, status: response.status, message: parseApiError(text, "库存期初数加载失败。"), rows: [], activation: null };
    }
    const payload = await response.json() as { rows?: OpeningStockRow[]; activation?: SystemInventoryActivation };
    return { ok: true, status: response.status, message: "", rows: payload.rows ?? [], activation: payload.activation ?? null };
  } catch {
    return { ok: false, status: 0, message: "库存期初数加载失败。", rows: [], activation: null };
  }
}

export async function saveOpeningStockRows(rows: OpeningStockRow[], expectedAccountSetId: string): Promise<OpeningStockResult> {
  if (!expectedAccountSetId.trim()) {
    return { ok: false, status: 0, message: "无法确认当前账套，请刷新页面后重试。", rows, activation: null };
  }
  try {
    const response = await fetch("/api/inventory/opening-stock", {
      method: "PUT",
      headers: { "Content-Type": "application/json", "X-Account-Set-Id": expectedAccountSetId },
      body: JSON.stringify({
        expectedAccountSetId,
        lines: rows
          .map((row) => ({
            id: row.id,
            originalProductCode: row.originalProductCode,
            originalWarehouseCode: row.originalWarehouseCode,
            expectedVersion: row.version,
            productCode: row.productCode,
            warehouseCode: row.warehouseCode,
            qty: openingDecimal(row.qty),
            unitCost: row.unitCost === "" || row.unitCost == null ? null : openingDecimal(row.unitCost),
            remark: row.remark || ""
          }))
      })
    });
    if (response.status === 409 && response.headers.get("X-Account-Conflict") === "true")
      return { ok:false, status:409, accountConflict:true, message:"账套已切换，请刷新整个页面后重试。", rows:[], activation:null };
    if (!response.ok) {
      const text = await response.text();
      return { ok: false, status: response.status, message: parseApiError(text, "库存期初数保存失败。"), rows, activation: null };
    }
    const payload = await response.json() as { rows?: OpeningStockRow[]; activation?: SystemInventoryActivation };
    return { ok: true, status: response.status, message: "库存期初数已保存，并已同步库存余额。", rows: payload.rows ?? [], activation: payload.activation ?? null };
  } catch {
    return { ok: false, status: 0, message: "库存期初数保存失败。", rows, activation: null };
  }
}

function parseApiError(text: string, fallback: string) {
  if (!text) {
    return fallback;
  }
  try {
    const payload = JSON.parse(text) as { message?: string; error?: string };
    return payload.message || payload.error || fallback;
  } catch {
    return text;
  }
}
