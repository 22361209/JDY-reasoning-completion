import { readPreference, resetPreference } from "../../app/storageMigration";
import { computed, shallowRef, watch } from "vue";
import type { TableCoreColumn } from "./TableCore.vue";
import { columnScope } from "./columnScope";
import { useColumnReorder } from "./useColumnReorder";

type Setting = Pick<TableCoreColumn, "key" | "width" | "manualWidth" | "fixed" | "visible">;
export type LayoutColumn = TableCoreColumn & { visible: boolean };

function previousKey(scope: string) {
  return columnScope(scope.replace(/(^|\/)bld:/, "$1jdy:"));
}

function readSettings(key: string, previous: string): Setting[] {
  try {
    const value: unknown = JSON.parse(readPreference(key, previous) || "[]");
    return Array.isArray(value) ? value.filter(item => typeof item?.key === "string") : [];
  } catch { return []; }
}

export function isAuxiliary(column: TableCoreColumn) {
  return !!column.auxiliary || ["selection", "__selection", "actions", "operation"].includes(column.key)
    || ["序号", "行", "操作", "勾选"].includes(column.title);
}

/** Merge only safe layout fields with live definitions, never resurrect removed or restricted columns. */
export function useTableLayout(scope: () => string, source: () => TableCoreColumn[], legacyScope?: () => string, legacyHiddenKey?: () => string | undefined) {
  const storageKey = computed(() => columnScope(scope()));
  const defaults = computed<LayoutColumn[]>(() => source().map(c => {
    const auxiliary = isAuxiliary(c);
    const side = c.title === "操作" || c.key === "actions" || c.key === "operation" ? "right" : "left";
    return {
      ...c, auxiliary,
      minWidth: auxiliary ? c.minWidth : Math.max(c.headerMinWidth ?? 0, c.bulkFillable ? 96 : 72, Math.min(c.minWidth ?? 72, 96)),
      fixed: auxiliary ? side : c.fixed ?? "",
      visibilityLocked: c.visibilityLocked || c.configurable === false,
      configurable: !auxiliary, resizable: !auxiliary, filterable: !auxiliary,
      visible: auxiliary || c.visibilityLocked || c.configurable === false || c.visible !== false
    };
  }));
  const saved = shallowRef<Setting[]>([]);
  watch(storageKey, key => {
    const legacy = legacyScope?.();
    const previous = previousKey(scope());
    try {
      // Early tracking lists stored just the hidden keys, scoped by user and account.
      const hiddenKey = legacyHiddenKey?.();
      if (hiddenKey && readPreference(key, previous) === null) {
        const hidden = JSON.parse(localStorage.getItem(hiddenKey) || "null");
        if (Array.isArray(hidden)) {
          const initial = defaults.value.filter(c => !c.auxiliary)
            .map(({ key, fixed }) => ({ key, fixed, visible: !hidden.includes(key) }));
          localStorage.setItem(key, JSON.stringify(initial));
        }
      }
      if (legacy && readPreference(key, previous) === null) {
        const prior = readSettings(columnScope(legacy), previousKey(legacy));
        const mode = legacy.split(":").pop();
        if (mode === "PARTNER" || mode === "BOTH") {
          for (const field of ["productCode","productName","partnerMaterialCode","partnerMaterialName"]) {
            if (!prior.some(c => c.key === field)) prior.push({key:field, visible:mode === "BOTH" || field.startsWith("partner")});
          }
        }
        localStorage.setItem(key, JSON.stringify(prior));
      }
    } catch { /* layout remains session-local */ }
    saved.value = readSettings(key, previous);
  }, { immediate: true });
  const columns = computed<LayoutColumn[]>(() => {
    const available = new Map(defaults.value.map(c => [c.key, c]));
    const result: LayoutColumn[] = [];
    for (const item of saved.value) {
      const c = available.get(item.key);
      if (!c || c.auxiliary) continue;
      available.delete(item.key);
      result.push({
        ...c, visible: c.visibilityLocked || item.visible !== false,
        defaultWidth: c.width ?? c.minWidth ?? 120,
        manualWidth: Number.isFinite(item.width) && (item.manualWidth ?? item.width !== c.width),
        width: Number.isFinite(item.width) ? Math.min(9999, Math.max(c.minWidth ?? 64, item.width!)) : c.width,
        fixed: item.fixed === "left" || item.fixed === "right" ? item.fixed : ""
      });
    }
    const remaining = Array.from(available.values());
    result.push(...remaining.filter(c => !c.auxiliary));
    const own = result.find(c => c.key === "productCode");
    const partner = result.find(c => c.key === "partnerMaterialCode");
    if (own && partner && !own.visible && !partner.visible) result[result.indexOf(own)] = { ...own, visible: true };
    if (!result.some(c => c.visible) && result[0]) result[0] = { ...result[0], visible: true };
    return [
      ...remaining.filter(c => c.auxiliary && c.fixed === "left"),
      ...result.filter(c => c.fixed === "left"),
      ...result.filter(c => !c.fixed),
      ...result.filter(c => c.fixed === "right"),
      ...remaining.filter(c => c.auxiliary && c.fixed === "right")
    ];
  });
  function persist(next: LayoutColumn[]) {
    saved.value = next.filter(c => !c.auxiliary).map(({key, width, manualWidth, visible, fixed}) => ({key, width, manualWidth, visible, fixed}));
    try { localStorage.setItem(storageKey.value, JSON.stringify(saved.value)); } catch { /* session only */ }
  }
  function reset() {
    saved.value = [];
    try {
      resetPreference(storageKey.value, previousKey(scope()));
      const legacy = legacyScope?.();
      if (legacyHiddenKey?.()) localStorage.setItem(storageKey.value,"[]");
      if (legacy) {
        resetPreference(columnScope(legacy), previousKey(legacy));
        localStorage.setItem(storageKey.value,"[]");
      }
    } catch { /* session only */ }
  }
  const reorder = useColumnReorder<LayoutColumn>({
    getColumns: () => columns.value, getKey: c => c.key, canReorder: c => !c.auxiliary,
    setColumns(next) {
      // Moving over a pinned business column adopts its pin group. Utilities never move.
      const target = next.find(c => c.key === reorder.dragOverKey.value);
      persist(next.map(c => c.key === reorder.draggingKey.value ? { ...c, fixed: target?.fixed } : c));
    }
  });
  return { storageKey, defaults, columns, persist, reset, reorder };
}
