import { computed, onBeforeUnmount, reactive, ref, shallowRef, watch } from "vue";
import { readScope } from "../services/readScope";
import { isPositive, sumDecimals } from "../shared/ui-constitution/numberFormat";
import { useSessionStore } from "../stores/session";
import type { SourceSelectorQueryChange, SourceSelectorSummaryItem } from "../components/SourceSelectorDialog.vue";

export interface SourceSelectorFetchResult<T> {
  ok: boolean;
  message: string;
  data: T[];
}

export interface SourceSelectorLifecycleOptions<T extends object> {
  rowKey: (row: T) => string;
  canUse?: () => boolean;
  contextKey?: () => string;
  fetchRows: (query: SourceSelectorQueryChange) => Promise<SourceSelectorFetchResult<T>>;
  quantityField?: keyof T & string;
  countLabel?: (count: number) => string;
  quantityLabel?: string;
  selectedQuantityLabel?: string;
  emptyMessage: string;
  loadErrorMessage: string;
  formatQty: (value: number | string | undefined) => string;
  formatQuantityTotal?: (rows: T[]) => string;
  allocatedQty?: (row: T) => string;
  extraSummaryItems?: (visibleRows: T[], selectedRows: T[]) => SourceSelectorSummaryItem[];
  selectionMode?: "multiple" | "single";
}

export function useSourceSelectorLifecycle<T extends object>(options: SourceSelectorLifecycleOptions<T>) {
  const session = useSessionStore();
  const open = ref(false);
  const loading = ref(false);
  const message = ref("");
  const keyword = ref("");
  const displayedRowFilter = shallowRef<SourceSelectorQueryChange["displayedRowFilter"]>();
  const rawRows = shallowRef<T[]>([]);
  const selected = reactive<Record<string, boolean>>({});
  const selectedRows = reactive<Record<string, T>>({});
  let requestSeq = 0;
  const queryRead = readScope();
  const previewRead = readScope();
  let selectionRevision = 0;
  let unmounted = false;
  const allowed = () => !unmounted && (options.canUse?.() ?? true);
  watch(() => [options.canUse?.() ?? true, options.contextKey?.() ?? "", session.masterDataSessionKey.value, session.accountSetId.value || session.accountSetCode.value], () => {
    close();
    rawRows.value = [];
    clearSelection();
  }, { flush: "sync" });
  onBeforeUnmount(() => { unmounted = true; close(); rawRows.value = []; clearSelection(); });
  function captureContext() {
    const seq = requestSeq;
    const selection = selectionRevision;
    const context = options.contextKey?.() ?? "";
    return () => allowed() && open.value && seq === requestSeq && selection === selectionRevision
      && context === (options.contextKey?.() ?? "");
  }

  const rows = computed<T[]>(() => rawRows.value.map(adjustRowAvailability).filter((row) => {
    if (!options.quantityField) {
      return true;
    }
    const key = options.rowKey(row);
    return Boolean(selected[key]) || isPositive(String(fieldValue(row, options.quantityField) ?? ""));
  }).filter((row, i) => displayedRowFilter.value?.(row, i) ?? true));

  const selectedRowList = computed<T[]>(() => Object.values(selectedRows));
  const countLabel = computed(() => {
    const count = selectedRowList.value.length;
    return options.countLabel ? options.countLabel(count) : `${count} 行已选`;
  });
  const summaryItems = computed<SourceSelectorSummaryItem[]>(() => {
    const visibleRows = rows.value;
    const selectedItems = selectedRowList.value;
    const items: SourceSelectorSummaryItem[] = [
      { key: "visibleRows", label: "当前明细", value: `${visibleRows.length} 行`, strong: true },
      { key: "selectedRows", label: "已选", value: `${selectedItems.length} 行`, strong: true }
    ];
    if (options.quantityField) {
      items.push(
        { key: "quantity", label: options.quantityLabel ?? "剩余数量合计", value: options.formatQuantityTotal?.(visibleRows) ?? options.formatQty(sumField(visibleRows, options.quantityField)) },
        { key: "selectedQty", label: options.selectedQuantityLabel ?? "已选数量", value: options.formatQuantityTotal?.(selectedItems) ?? options.formatQty(sumField(selectedItems, options.quantityField)) }
      );
    }
    return [...items, ...(options.extraSummaryItems?.(visibleRows, selectedItems) ?? [])];
  });

  async function openAndLoad(query: SourceSelectorQueryChange = { keyword: "", columnFilters: {} }) {
    if (!allowed()) return false;
    keyword.value = query.keyword;
    message.value = "";
    clearSelection();
    open.value = true;
    return load(query);
  }

  async function load(query: SourceSelectorQueryChange) {
    if (!allowed() || !open.value) return false;
    displayedRowFilter.value = query.displayedRowFilter;
    if (query.filterOnly && query.keyword === keyword.value) return true;
    const currentRequestSeq = requestSeq + 1;
    requestSeq = currentRequestSeq;
    keyword.value = query.keyword;
    loading.value = true;
    previewRead.cancel();
    const result = await queryRead.run(signal => options.fetchRows({ keyword: query.keyword, terms: query.terms, columnFilters: query.columnFilters, signal }))
      .catch(() => undefined);
    if (!allowed() || !open.value || currentRequestSeq !== requestSeq) {
      return false;
    }
    loading.value = false;
    if (!result?.ok) {
      rawRows.value = [];
      message.value = result?.message || options.loadErrorMessage;
      return false;
    }
    rawRows.value = result.data;
    message.value = rows.value.length || (result.data.length && displayedRowFilter.value) ? "" : options.emptyMessage;
    return true;
  }

  // The list adapter drains server pages. Reload each selected bill independently of the last search.
  async function refreshSelected(bills: string[], signal?: AbortSignal) {
    const current = captureContext();
    const result: T[] = [];
    for (const bill of new Set(bills)) {
      if (!current() || signal?.aborted) return;
      const response = await options.fetchRows({keyword: bill, columnFilters: {}, signal});
      if (!current() || signal?.aborted) return;
      if (!response.ok) throw new Error(options.loadErrorMessage);
      result.push(...response.data.filter(row => (row as { billNo?:string }).billNo === bill).map(adjustRowAvailability));
    }
    return result;
  }

  function close() {
    queryRead.cancel();
    previewRead.cancel();
    requestSeq += 1;
    loading.value = false;
    displayedRowFilter.value = undefined;
    open.value = false;
    message.value = "";
  }

  function clearSelection() {
    selectionRevision += 1;
    Object.keys(selected).forEach((key) => delete selected[key]);
    Object.keys(selectedRows).forEach((key) => delete selectedRows[key]);
  }

  function toggleRow(row: unknown, checked: boolean) {
    if (!allowed() || !open.value) return;
    selectionRevision += 1;
    const typedRow = row as T;
    const key = options.rowKey(typedRow);
    if (checked) {
      if (options.selectionMode === "single") {
        clearSelection();
      }
      selected[key] = true;
      selectedRows[key] = typedRow;
      return;
    }
    delete selected[key];
    delete selectedRows[key];
  }

  function selectAll(checked: boolean, candidateRows: unknown[]) {
    if (!checked) {
      clearSelection();
      return;
    }
    candidateRows.forEach((row) => toggleRow(row, true));
  }

  function setMessage(nextMessage: string) {
    message.value = nextMessage;
  }

  function commitLocalAllocation() {
    clearSelection();
    rawRows.value = rawRows.value.map((row) => ({ ...row } as T));
    message.value = rows.value.length ? "" : options.emptyMessage;
  }

  function adjustRowAvailability(row: T) {
    if (!options.quantityField) {
      return row;
    }
    const official = String(fieldValue(row, options.quantityField) ?? "");
    const allocated = options.allocatedQty?.(row) ?? "0";
    if (allocated === "0" || !isPositive(official)) return row;
    const available = isPositive(allocated) ? sumDecimals([official,"-"+allocated]) : "0";
    return { ...row, [options.quantityField]: isPositive(available) ? available : "0" } as T;
  }

  return {
    open,
    loading,
    message,
    keyword,
    rows,
    selected,
    selectedRows,
    selectedRowList,
    countLabel,
    summaryItems,
    pickerRows: () => rawRows.value.map(adjustRowAvailability),
    single: options.selectionMode === "single",
    quantityField: options.quantityField,
    refreshSelected,
    previewRead,
    captureContext,
    openAndLoad,
    load,
    close,
    clearSelection,
    toggleRow,
    selectAll,
    setMessage,
    commitLocalAllocation
  };
}

export function addAllocation(total:string | number,value:unknown) {
  const qty=String(value ?? "").trim() || "0";
  if (total === "" || !/^\+?\d+(?:\.\d*)?$/.test(qty)) return "";
  return sumDecimals([String(total),qty]);
}

export function numberValue(value: unknown) {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function sumField<T extends object>(rows: T[], field: keyof T & string) {
  return sumDecimals(rows.map(row => String(fieldValue(row, field) ?? "").trim() || "0"));
}

function fieldValue<T extends object>(row: T, field: keyof T & string) {
  return (row as Record<string, unknown>)[field];
}
