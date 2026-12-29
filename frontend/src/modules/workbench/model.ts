export type Preferences = {
  version: number; productionReadable: boolean; pinnedEntries: string[]; visibleSections: Record<string, boolean>;
  sectionOrder?: string[]; deadlineCardOrder?: string[];
};
export const defaultSections = ["pins", "deadlines", "approvals", "recent"];

// Only return authorized items, in summary order for newly enabled workshops.
export function orderedKeys(keys: string[], saved: string[] = []) {
  const remaining = new Set(keys);
  return [...saved.filter(key => remaining.delete(key)), ...remaining];
}
export type Deadline = { billNo: string; date: string; days: number };
export type DeadlineCounts = { overdueCount: number; dueSoonCount: number; totalCount: number };
export type Workshop = DeadlineCounts & { workshopCode: string; workshopName: string; items: Deadline[] };
export type Summary = {
  today: string;
  timeZone: string;
  metrics: Record<string, string>;
  deadlines: Record<string, Deadline[]>;
  productionTaskDeadlines?: DeadlineCounts & { workshops: Workshop[] };
  approvals: { type: string; label: string; total: number; bills: string[] }[] | null;
};
export type Recent = { id: string; entryId: string; title: string; list: boolean; type?: string; billNo?: string };

export const metrics = [
  { key: "sales", label: "本月已审销售额", entry: "sales-summary", hint: "截至今日，出库减退货，本位币不含税" },
  { key: "pending", label: "欠发销售订单", entry: "sales-order-form" },
  { key: "stock", label: "低于安全库存物料", entry: "stock-alert-list" },
  { key: "photos", label: "待放行或驳回货照", entry: "sales-shipment-photos" },
  { key: "transit", label: "跨厂在途待签收", entry: "in-transit" }
];
export const warnings = [
  { key: "salesOrder", label: "销售订单", entry: "sales-order-form" },
  { key: "productionTask", label: "生产任务", entry: "production-task-form" },
  { key: "purchaseOrder", label: "采购订单", entry: "purchase-order-form" }
];

export function moveItem(keys: string[], id: string, target: string) {
  const from = keys.indexOf(id), to = keys.indexOf(target);
  if (from < 0 || to < 0 || from === to) return keys;
  const next = [...keys];
  next.splice(from, 1);
  next.splice(to, 0, id);
  return next;
}

export const movePin = moveItem;

export function remember(history: Recent[], item: Recent) {
  return [item, ...history.filter(other => other.id !== item.id &&
    !(item.type && item.billNo && item.type === other.type && item.billNo === other.billNo))].slice(0, 8);
}

export function displayMetric(value: string) {
  return value.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

export function countdown(days: number) {
  return days < 0 ? "超期 " + Math.abs(days) + " 天" : "剩 " + days + " 天";
}
