import { computed, onBeforeUnmount, reactive, ref, watch } from "vue";
import { useSessionStore } from "../../stores/session";
import { exportReportRows, fetchReportRows } from "../../services/reportApi";
import type {
  ReportDefinition,
  ReportErrorKind,
  ReportQueryParameters,
  ReportQueryResponse,
  ReportScalar
} from "../../modules/reports/reportTypes";

export function summaryColumnFilters(snapshot: string | undefined, dimension: string) {
  const filters = JSON.parse(snapshot || "{}");
  const invalid = dimension === "PRODUCT_UNIT"
    ? ["dimension", "customerName"]
    : ["dimension", "productCode", "productName", "specification", "unit", "qty"];
  const removed = invalid.filter(key => Object.hasOwn(filters, key));
  for (const key of removed) delete filters[key];
  return { snapshot: Object.keys(filters).length ? JSON.stringify(filters) : undefined, removed };
}

export function useReportQuery(definition: ReportDefinition) {
  const session = useSessionStore();
  let unmounted = false;
  const canRead = () => !unmounted && session.hasPermission(definition.permission);
  const initialDates = currentMonthDates();
  const filters = reactive<Record<string, string>>(emptyFilters(definition));
  const dateFrom = ref(initialDates.dateFrom);
  const dateTo = ref(initialDates.dateTo);
  const keyword = ref("");
  const terms = ref<string[]>([]);
  const response = ref<ReportQueryResponse | null>(null);
  const loading = ref(false);
  const exporting = ref(false);
  const errorKind = ref<ReportErrorKind | "">("");
  const errorMessage = ref("");
  const dimensionNotice = ref("");
  const exportMessage = ref("");
  const appliedQuery = ref<ReportQueryParameters>({
    dateFrom: initialDates.dateFrom,
    dateTo: initialDates.dateTo,
    page: 1,
    pageSize: 100,
    sortField: definition.defaultSortField,
    sortOrder: definition.defaultSortOrder
  });
  let queryController: AbortController | null = null;
  let exportController: AbortController | null = null;
  let querySerial = 0;
  let exportSerial = 0;

  const rows = computed(() => response.value?.rows ?? []);
  const totals = computed(() => response.value?.totals ?? []);
  const normalizedQuery = computed(() => response.value?.query ?? {});
  const page = computed(() => response.value?.page ?? appliedQuery.value.page);
  const pageSize = computed(() => response.value?.pageSize ?? appliedQuery.value.pageSize);
  const total = computed(() => response.value?.total ?? 0);
  const generatedAt = computed(() => response.value?.generatedAt ?? "");
  const hasLoaded = computed(() => response.value !== null);

  watch(() => [session.masterDataSessionKey.value, session.accountSetId.value || session.accountSetCode.value, JSON.stringify(session.permissionCodes.value)], () => {
    invalidateRequests();
    response.value = null;
    exportMessage.value = "";
    errorKind.value = canRead() ? "" : "forbidden";
    errorMessage.value = canRead() ? "" : "当前账号没有此报表的读取权限。";
  }, { flush: "sync" });

  onBeforeUnmount(() => {
    unmounted = true;
    invalidateRequests();
  });

  async function loadInitial() {
    appliedQuery.value = queryFromDraft(1, 100);
    await loadAppliedQuery();
  }

  async function reportQueryColumns(snapshot: string) {
    if (!definition.serverColumnFilters || snapshot === (appliedQuery.value.columnFilters || "{}")) return;
    appliedQuery.value = { ...appliedQuery.value, page: 1, columnFilters: snapshot };
    await loadAppliedQuery();
  }

  async function query() {
    const next = queryFromDraft(1, pageSize.value, appliedQuery.value.columnFilters);
    dimensionNotice.value = "";
    const dimension = String(next.dimension || "CUSTOMER");
    if (definition.reportKey === "sales-summary" && dimension !== (appliedQuery.value.dimension || "CUSTOMER")) {
      const { snapshot, removed } = summaryColumnFilters(next.columnFilters, dimension);
      next.columnFilters = snapshot;
      if (removed.length) {
        const titles = removed.map(key => definition.columns.find(column => column.key === key)?.title ?? key);
        dimensionNotice.value = "汇总维度已切换，已清除不适用的列筛选（" + titles.join("、") + "）。";
      }
    }
    appliedQuery.value = next;
    await loadAppliedQuery();
  }

  async function reset() {
    dimensionNotice.value = "";
    const dates = currentMonthDates();
    dateFrom.value = dates.dateFrom;
    dateTo.value = dates.dateTo;
    keyword.value = "";
    terms.value = [];
    for (const filter of definition.filters) {
      filters[filter.parameter] = filter.defaultValue ?? "";
    }
    appliedQuery.value = queryFromDraft(1, pageSize.value);
    await loadAppliedQuery();
  }

  async function refresh() {
    await loadAppliedQuery();
  }

  async function goToPage(nextPage: number) {
    if (nextPage < 1 || nextPage === appliedQuery.value.page) return;
    appliedQuery.value = { ...appliedQuery.value, page: nextPage };
    await loadAppliedQuery();
  }

  async function changePageSize(nextPageSize: number) {
    if (![20, 50, 100, 200, 500].includes(nextPageSize)) return;
    appliedQuery.value = { ...appliedQuery.value, page: 1, pageSize: nextPageSize };
    await loadAppliedQuery();
  }

  async function changeSort(sortField: string) {
    const sortColumn = definition.columns.find((column) => column.sortField === sortField);
    if (!sortColumn) return;
    const sameField = appliedQuery.value.sortField === sortField;
    appliedQuery.value = {
      ...appliedQuery.value,
      page: 1,
      sortField,
      sortOrder: sameField && appliedQuery.value.sortOrder === "asc" ? "desc" : "asc"
    };
    await loadAppliedQuery();
  }

  async function exportCsv() {
    if (!canRead() || loading.value || !response.value) return;
    exportController?.abort();
    exportController = new AbortController();
    const serial = ++exportSerial;
    exporting.value = true;
    exportMessage.value = "";
    const exportQuery = response.value.query;
    try {
      const result = await exportReportRows(definition.reportKey, exportQuery, exportController.signal);
      if (!canRead() || serial !== exportSerial) return;
      if (!result.ok || !result.blob) {
        exportMessage.value = result.message;
        return;
      }
      const objectUrl = URL.createObjectURL(result.blob);
      try {
        const link = document.createElement("a");
        link.href = objectUrl;
        link.download = result.fileName;
        link.click();
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
      exportMessage.value = "已按生效筛选条件导出 CSV。";
    } catch (error) {
      if (canRead() && serial === exportSerial && !isAbort(error)) {
        exportMessage.value = "网络异常，报表导出失败。请检查连接后重试。";
      }
    } finally {
      if (serial === exportSerial) exporting.value = false;
    }
  }

  async function resetForAccountSet() {
    invalidateRequests();
    response.value = null;
    errorKind.value = "";
    errorMessage.value = "";
    exportMessage.value = "";
    const dates = currentMonthDates();
    dateFrom.value = dates.dateFrom;
    dateTo.value = dates.dateTo;
    keyword.value = "";
    terms.value = [];
    for (const filter of definition.filters) filters[filter.parameter] = filter.defaultValue ?? "";
    appliedQuery.value = {
      ...queryFromDraft(1, 100),
      sortField: definition.defaultSortField,
      sortOrder: definition.defaultSortOrder
    };
    await loadAppliedQuery();
  }

  async function loadAppliedQuery() {
    if (!canRead()) {
      response.value = null;
      errorKind.value = "forbidden";
      errorMessage.value = "当前账号没有此报表的读取权限。";
      return;
    }
    invalidateExportForQueryChange();
    queryController?.abort();
    queryController = new AbortController();
    const serial = ++querySerial;
    loading.value = true;
    errorKind.value = "";
    errorMessage.value = "";
    try {
      const result = await fetchReportRows(definition.reportKey, appliedQuery.value, queryController.signal);
      if (!canRead() || serial !== querySerial) return;
      if (!result.ok || !result.data) {
        response.value = null;
        errorKind.value = result.kind || "server";
        errorMessage.value = result.message;
        return;
      }
      response.value = result.data;
      appliedQuery.value = queryFromEcho(result.data.query);
    } catch (error) {
      if (!isAbort(error) && serial === querySerial) {
        response.value = null;
        errorKind.value = "network";
        errorMessage.value = "网络异常，报表数据加载失败。请检查连接后重试。";
      }
    } finally {
      if (serial === querySerial) loading.value = false;
    }
  }

  function queryFromDraft(nextPage: number, nextPageSize: number, columnFilters?: string): ReportQueryParameters {
    const query: ReportQueryParameters = {
      dateFrom: dateFrom.value,
      dateTo: dateTo.value,
      page: nextPage,
      pageSize: nextPageSize,
      sortField: appliedQuery.value?.sortField ?? definition.defaultSortField,
      sortOrder: appliedQuery.value?.sortOrder ?? definition.defaultSortOrder
    };
    if (columnFilters) query.columnFilters = columnFilters;
    if (terms.value.length) query.terms = [...terms.value];
    else if (keyword.value.trim()) query.keyword = keyword.value.trim();
    for (const filter of definition.filters) {
      const value = filters[filter.parameter]?.trim();
      if (value) query[filter.parameter] = value;
    }
    return query;
  }

  function queryFromEcho(echo: ReportQueryResponse["query"]): ReportQueryParameters {
    const normalized: ReportQueryParameters = {
      dateFrom: String(echo.dateFrom ?? appliedQuery.value.dateFrom),
      dateTo: String(echo.dateTo ?? appliedQuery.value.dateTo),
      page: safeInteger(echo.page, appliedQuery.value.page),
      pageSize: safeInteger(echo.pageSize, appliedQuery.value.pageSize),
      sortField: String(echo.sortField ?? appliedQuery.value.sortField),
      sortOrder: echo.sortOrder === "asc" ? "asc" : "desc"
    };
    for (const [key, value] of Object.entries(echo)) {
      if (value !== null && !["dateFrom", "dateTo", "page", "pageSize", "sortField", "sortOrder"].includes(key)) {
        normalized[key] = Array.isArray(value) || typeof value === "number" ? value : String(value);
      }
    }
    return normalized;
  }

  function invalidateRequests() {
    dimensionNotice.value = "";
    querySerial += 1;
    exportSerial += 1;
    queryController?.abort();
    exportController?.abort();
    queryController = null;
    exportController = null;
    loading.value = false;
    exporting.value = false;
  }

  function invalidateExportForQueryChange() {
    exportSerial += 1;
    exportController?.abort();
    exportController = null;
    exporting.value = false;
    exportMessage.value = "";
  }

  return {
    dateFrom,
    dateTo,
    keyword,
    terms,
    filters,
    response,
    rows,
    totals,
    normalizedQuery,
    page,
    pageSize,
    total,
    generatedAt,
    hasLoaded,
    loading,
    exporting,
    errorKind,
    errorMessage,
    exportMessage,
    dimensionNotice,
    appliedQuery,
    loadInitial,
    reportQueryColumns,
    query,
    reset,
    refresh,
    goToPage,
    changePageSize,
    changeSort,
    exportCsv,
    resetForAccountSet
  };
}

function emptyFilters(definition: ReportDefinition) {
  return Object.fromEntries(definition.filters.map((filter) => [filter.parameter, filter.defaultValue ?? ""]));
}

function currentMonthDates() {
  const now = new Date();
  return {
    dateFrom: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-01`,
    dateTo: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
  };
}

function pad(value: number) {
  return String(value).padStart(2, "0");
}

function safeInteger(value: ReportScalar | string[] | undefined, fallback: number) {
  return typeof value === "number" && Number.isSafeInteger(value) ? value : fallback;
}

function isAbort(error: unknown) {
  return error instanceof DOMException && error.name === "AbortError";
}
