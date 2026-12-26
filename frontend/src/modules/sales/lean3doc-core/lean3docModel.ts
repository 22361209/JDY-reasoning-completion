import { scaled, sumExact } from "../../../app/tradeMath.ts";

// Keep decimal strings through the UI boundary. Validate before scaled() can round a malformed value.
function validQuantity(value: string) {
  return typeof value === "string" && /^\d{1,14}(?:\.\d{1,4})?$/.test(value);
}

function units(value: string) {
  if (!validQuantity(value)) {
    throw new Error("数量须为非负数，最多十四位整数、四位小数");
  }
  return scaled(value, 4);
}

export function allocationView(onHand: string, picking: string, packed: string) {
  if (units(onHand) < units(picking) + units(packed)) throw new Error("预占超过现存量");
  return { onHand, picking, packed, available: sumExact([onHand, "-" + picking, "-" + packed], 4) };
}

export interface OrderPick {
  sourceOrderId: string;
  sourceOrderLineId: string;
  customerId: string;
  currency: string;
  quantity: string;
  backlog: string;
}

export function summarizeConsolidation<T extends OrderPick>(rows: readonly T[]) {
  const first = rows[0];
  if (!first) throw new Error("请选择来源订单行");
  const orders = new Set<string>();
  const totals = new Map<string, { order: string; backlog: bigint; selected: bigint }>();
  for (const row of rows) {
    if (!row.customerId.trim() || row.customerId !== first.customerId) throw new Error("客户缺失或不同，不可拼发");
    if (!["CNY", "USD"].includes(row.currency) || row.currency !== first.currency) throw new Error("币种无效或不同，不可拼发");
    if (!row.sourceOrderId.trim() || !row.sourceOrderLineId.trim()) throw new Error("缺少来源订单或行");
    const backlog = units(row.backlog);
    const line = totals.get(row.sourceOrderLineId) ?? { order: row.sourceOrderId, backlog, selected: 0n };
    if (line.order !== row.sourceOrderId || line.backlog !== backlog) throw new Error("来源订单行不一致");
    const qty = units(row.quantity);
    if (qty === 0n || line.selected + qty > backlog) throw new Error("拼发量必须大于零且不超过订单行余量");
    line.selected += qty;
    totals.set(row.sourceOrderLineId, line);
    orders.add(row.sourceOrderId);
  }
  return {
    customerId: first.customerId, currency: first.currency, orderCount: orders.size,
    totalQuantity: sumExact(rows.map(row => row.quantity), 4), lines: rows.map(row => ({ ...row }))
  };
}

export type ShortShipFork = "SHORT_RELEASE_TO_ORDER" | "EXPORT_HOLD_CONTAINER";
export interface DispatchPreview {
  picking: string;
  packed: string;
  actual: string;
  urgent?: boolean;
}

export function shortShipView(input: DispatchPreview, fork?: ShortShipFork) {
  const { picking, packed, actual, urgent } = input;
  if (![picking, packed, actual].every(validQuantity)) {
    return { quantityValid: false, needsUrgent: false, hasPicking: false, valid: false, required: false, canHold: false, remaining: "", canConfirm: false };
  }
  const [toPick, ready, shipped] = [picking, packed, actual].map(units);
  const remaining = toPick + ready - shipped;
  const quantityValid = shipped > 0n && remaining >= 0n;
  const needsUrgent = shipped > ready;
  const valid = quantityValid && (urgent === true || !needsUrgent);
  const required = valid && remaining > 0n;
  const canHold = required && toPick === 0n;
  return {
    quantityValid, needsUrgent, hasPicking: toPick > 0n, valid, required, canHold,
    remaining: valid ? sumExact([picking, packed, "-" + actual], 4) : "",
    canConfirm: valid && (required
      ? fork === "SHORT_RELEASE_TO_ORDER" || (canHold && fork === "EXPORT_HOLD_CONTAINER")
      : fork === undefined)
  };
}

export function newReturnState() {
  return { replenishOrderBacklog: false };
}

export interface PackingDraft {
  quantity: string;
  boxes: string;
  mark: string;
  notify: boolean;
  recipientId: string;
}

export interface Recipient { id: string; name: string }

export function packingError(draft: PackingDraft, picking: string, recipients: readonly Recipient[]) {
  try {
    if (units(draft.quantity) <= 0n || units(draft.quantity) > units(picking)) return "本次打包数量须大于零且不超过待拣数量";
  } catch {
    return "请输入有效数量，最多四位小数";
  }
  if (!/^[1-9]\d{0,9}$/.test(draft.boxes) || Number(draft.boxes) > 2147483647) return "箱数须为正整数";
  if (draft.notify && (!draft.recipientId.trim() || !recipients.some(person => person.id === draft.recipientId))) {
    return "请选择约车提醒接收人";
  }
  return "";
}

export interface PackInput {
  noticeLineId?: string;
  quantity: string;
  boxes: number;
  mark: string;
  remindUserId?: string;
  shortResolution?: "KEEP_PICKING" | "SHORT_RELEASE_TO_ORDER";
}

export function packingRequests(uuid: () => string, attempts = new Map<string, string>()) {
  return (scope: string, billNo: string, expectedVersion: string, input: PackInput) => {
    const body = { expectedVersion, packAll: !input.noticeLineId, cartonCount: input.boxes,
      shippingMark: input.mark, remindUserId: input.remindUserId,
      ...(input.noticeLineId ? { noticeLineId: input.noticeLineId, packedQty: input.quantity,
        shortResolution: input.shortResolution } : {}) };
    const key = JSON.stringify([scope, billNo, body]);
    const requestId = attempts.get(key) ?? uuid();
    attempts.set(key, requestId);
    return { requestId, ...body };
  };
}

export function isPartial(quantity: string, picking: string) {
  return validQuantity(quantity) && validQuantity(picking) && units(quantity) < units(picking);
}

export function priceDifference(source?: { targetPriceDifference?: unknown }) {
  const value = source?.targetPriceDifference;
  return (typeof value === "number" || typeof value === "string") && /^-?\d+(?:\.\d+)?$/.test(String(value))
    ? String(value) : undefined;
}
