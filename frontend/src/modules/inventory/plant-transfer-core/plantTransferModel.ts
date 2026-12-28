import { scaled, sumExact } from "../../../app/tradeMath";

export interface PendingTransfer {
  productId?: string;
  lineId: string;
  version: string;
  ticket: string;
  billNo: string;
  source: string;
  destination: string;
  material: string;
  unit: string;
  dispatchQty: string;
}

export type Receipt = Pick<PendingTransfer, "lineId" | "version" | "ticket"> & { receivedQty: string; confirmShortage?:boolean };

export function sameReceiptLine(current: PendingTransfer | undefined, next: PendingTransfer) {
  return current?.ticket === next.ticket && current.lineId === next.lineId &&
    current.version === next.version && current.dispatchQty === next.dispatchQty;
}

// A scan and a list tap must both respect the clerk's unfinished entry, even after debounce expires.
export function selectReceipt(current: PendingTransfer | undefined, actual: string, next: PendingTransfer) {
  if (current && sameReceiptLine(current, next)) return { row: current, actual };
  if (current && actual !== current.dispatchQty) return { row: current, actual, confirmTarget: { ...next } };
  return { row: { ...next }, actual: next.dispatchQty };
}

// The server issues an opaque, single-line ticket. The scanner never interprets a URL or a quantity.
const prefix = "BLD-PT:1:";
const ticketPattern = /^[A-Za-z0-9_-]{43}$/;

export function encodeTransferQr(ticket: string) {
  if (typeof ticket !== "string" || !ticketPattern.test(ticket)) throw new Error("跟车票据无效");
  return prefix + ticket;
}

// Only a unique match in this session's authorized pending list may open the card.
// The receiving endpoint must recheck the ticket, tenant, warehouse, version and permission.
export function parseTransferQr(raw: string, pending: readonly PendingTransfer[]) {
  if (typeof raw !== "string" || !raw.startsWith(prefix)) return null;
  const ticket = raw.slice(prefix.length);
  if (!ticketPattern.test(ticket)) return null;
  const matches = pending.filter(row => row.ticket === ticket);
  return matches.length === 1 ? matches[0] : null;
}

export function createScanGuard(now = () => performance.now()) {
  const seen = new Map<string, number>();
  return (code: string) => {
    const time = now();
    for (const [ticket, at] of seen) if (time - at >= 2000) seen.delete(ticket);
    if (seen.has(code)) return false;
    seen.set(code, time);
    return true;
  };
}

function stock(value: string) {
  if (typeof value !== "string" || !/^\d{1,14}(?:\.\d{1,4})?$/.test(value)) return null;
  return scaled(value, 4);
}

export function receiptDifference(dispatched: string, received: string, confirmShortage=false) {
  const total = stock(dispatched);
  const actual = stock(received);
  if (total === null || total <= 0n) return { error: "实发数量异常，请刷新清单" } as const;
  if (confirmShortage && actual!==0n) return { error: "仅可确认整行未到的短少" } as const;
  if (actual === null || (actual <= 0n && !confirmShortage)) return { error: "实收须大于零，最多四位小数" } as const;
  if (actual > total) return { error: "实收不能超过实发" } as const;
  const difference = sumExact([received, "-" + dispatched], 4);
  return {
    receivedQty: sumExact([received], 4),
    difference,
    shortage: actual === total ? "0" : difference.slice(1)
  } as const;
}

export const lights = { SHORT: "仍缺料", IN_TRANSIT: "在途可补齐", READY: "已齐套" } as const;
export type Light = keyof typeof lights;
export type Filter = Light | "ALL";

export interface RelayRow {
  productId: string;
  material: string;
  sourceWarehouseQty: string;
  inTransitQty: string;
  targetWarehouseQty: string;
  requiredQty: string;
  gapQty: string;
  light: Light;
}

export interface RelayBoard {
  parentCode: string;
  targetSets: string;
  readySets: string;
  projectedSets: string;
  rows: readonly RelayRow[];
  bottlenecks: readonly string[];
}

export function groupRelayRows(rows: readonly RelayRow[], filter: Filter = "ALL") {
  const groups: Record<Light, RelayRow[]> = { SHORT: [], IN_TRANSIT: [], READY: [] };
  for (const row of rows) {
    if (filter === "ALL" || row.light === filter) groups[row.light].push(row);
  }
  return groups;
}

// Round down to a tenth of a percent. Never show 100% before the last fraction arrives.
export function arrivalPercent(arrived: string, required: string) {
  if (![arrived, required].every(value => /^\d{1,40}(?:\.\d{1,40})?$/.test(value))) return 0;
  const need = scaled(required, 40);
  const have = scaled(arrived, 40);
  if (!need) return 0;
  return have >= need ? 100 : Number(have * 1000n / need) / 10;
}
