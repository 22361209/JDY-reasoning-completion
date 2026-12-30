import { computed, inject, onActivated, onDeactivated, onScopeDispose, provide, ref, shallowRef, watch, type InjectionKey } from "vue";
import { useSessionStore } from "../../stores/session";
import { readWithin } from "../../services/readWithin";
import { formatNumber } from "../../shared/ui-constitution/numberFormat";

export const stockColumns = ([
  ["stockOnHand", "即时库存"], ["stockReserved", "锁定库存"],
  ["stockAvailable", "可用库存"], ["stockInTransit", "在途库存"]
] as const).map(([key, title]) => ({
  key, title, width: 104, visible: true, align: "right" as const,
  headerClass: "entry-number-cell", cellClass: "entry-number-cell"
}));

type Column = typeof stockColumns[number]["key"];
export function isStockColumn(key: string): key is Column {
  return stockColumns.some(column => column.key === key);
}

const requests = {
  purchaseOrder: (init: RequestInit) => fetch("/api/stock-preview/purchaseOrder", init),
  purchaseRequisition: (init: RequestInit) => fetch("/api/stock-preview/purchaseRequisition", init),
  productionPlan: (init: RequestInit) => fetch("/api/stock-preview/productionPlan", init),
  productionTask: (init: RequestInit) => fetch("/api/stock-preview/productionTask", init),
  materialIssue: (init: RequestInit) => fetch("/api/stock-preview/materialIssue", init),
  outsourcingWorkOrder: (init: RequestInit) => fetch("/api/stock-preview/outsourcingWorkOrder", init),
  outsourcingIssue: (init: RequestInit) => fetch("/api/stock-preview/outsourcingIssue", init)
};
type Kind = keyof typeof requests;
type Pair = { productId?: string; productCode: string; warehouseCode: string };
type Snapshot = Record<Column, string> & { position: number };
type Line = { productId?: string; productCode?: string; warehouseCode?: string };

export function stockTarget(row: Line, warehouse = row.warehouseCode) {
  return { row, productId: row.productId, productCode: row.productCode, warehouseCode: warehouse };
}

type Target = Line & { row: object };
const previewKey: InjectionKey<ReturnType<typeof useLineStockPreview>> = Symbol("lineStockPreview");
export function lineStockPreview() {
  return inject(previewKey, null);
}

// Keep live values outside editable rows, undo history, receipt comparisons and tab snapshots.
export function useLineStockPreview(kind: Kind, enabled: () => boolean, document: () => unknown,
                                    targets: () => Target[]) {
  const session = useSessionStore();
  const identity = () => JSON.stringify([session.accountSetId.value, session.masterDataSessionKey.value]);
  const owner = identity();
  const roles = computed(() => [session.platformRoleCode.value, session.userRoleCode.value] as const);
  const active = ref(true);
  const blocked = ref("");
  const message = ref("");
  const ready = computed(() => active.value && !blocked.value && !!session.accountSetId.value &&
    owner === identity() && enabled());
  const selection = computed(() => {
    const keys = new Map<object, string>();
    const pairs = new Map<string, Pair>();
    if (ready.value) {
      for (const target of targets()) {
        const productCode = target.productCode?.trim();
        if (!productCode) continue;
        const pair = { productCode, productId: target.productId?.trim() || undefined,
          warehouseCode: target.warehouseCode?.trim() || "" };
        const key = JSON.stringify(pair);
        keys.set(target.row, key);
        pairs.set(key, pair);
      }
    }
    return { keys, pairs, document: document() };
  });
  const results = shallowRef(new Map<string, Snapshot>());
  let seq = 0;
  let pending: AbortController | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function clear() {
    seq++;
    clearTimeout(timer);
    pending?.abort();
    pending = undefined;
    results.value = new Map();
    message.value = "";
  }

  async function refresh(manual = true) {
    clear();
    if (!ready.value) return;
    const current = selection.value;
    const entries = [...current.pairs];
    if (!entries.length) {
      if (manual) message.value = "请先选择物料";
      return;
    }
    const request = seq;
    const controller = pending = new AbortController();
    const account = session.accountSetId.value;
    const roleSnapshot = roles.value;
    const valid = () => request === seq && ready.value && roleSnapshot === roles.value && current === selection.value;
    const next = new Map<string, Snapshot>();
    message.value = "正在更新库存…";
    try {
      for (let start = 0; start < entries.length; start += 200) {
        const batch = entries.slice(start, start + 200);
        const rows: Snapshot[] = await readWithin(async signal => {
          const response = await requests[kind]({
            method: "POST", signal, cache: "no-store",
            headers: { "Content-Type": "application/json", "X-Account-Set-Id": account },
            body: JSON.stringify(batch.map(([, pair]) => pair))
          });
          // A conflict invalidates the entire form, even if a later selection superseded this request.
          if (response.status === 409 && response.headers.get("X-Account-Conflict") === "true") {
            blocked.value = "账套已切换，请重新打开单据";
            clear();
            throw Error();
          }
          signal.throwIfAborted();
          if (response.status === 403) {
            if (!window.__bldFetchWrapped) window.dispatchEvent(new Event("partner-permission-refresh"));
            throw Error();
          }
          if (!response.ok) throw Error();
          return response.json();
        }, controller.signal);
        if (!valid()) return;
        if (!Array.isArray(rows)) throw Error();
        for (const row of rows) {
          if (!Number.isInteger(row.position) || !batch[row.position] ||
              stockColumns.some(({key}) => typeof row[key] !== "string" || !/^-?\d+(?:\.\d+)?$/.test(row[key]))) throw Error();
          next.set(batch[row.position][0], row);
        }
      }
      results.value = next;
      message.value = next.size < entries.length ? "部分库存未查到，请核对物料和仓库" : manual ? "库存已更新" : "";
    } catch {
      if (valid()) message.value = "库存更新失败，请点击“更新库存”重试";
    }
  }

  watch([ready, roles], clear, { flush: "sync" });
  watch([selection, roles], () => {
    clear();
    if (selection.value.pairs.size) timer = setTimeout(() => void refresh(false), 120);
  }, { immediate: true });
  onDeactivated(() => { active.value = false; });
  onActivated(() => { active.value = true; });
  onScopeDispose(clear);

  function text(row: object, key: string) {
    const pair = selection.value.keys.get(row);
    if (!pair || !isStockColumn(key)) return "";
    const value = results.value.get(pair)?.[key];
    return value == null ? "—" : formatNumber(value, "quantity", false);
  }
  const preview = {
    refresh, text,
    notice: computed(() => blocked.value || [message.value,
      [...selection.value.pairs.values()].some(p => !p.warehouseCode) ? "未指定仓库的行显示全仓合计" : ""
    ].filter(Boolean).join("　"))
  };
  provide(previewKey, preview);
  return preview;
}
