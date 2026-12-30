<template>
  <StandardListPage class="query-page report-query-page" :title="definition.title" :data-testid="`report-page-${definition.entryId}`"
    :detail="false" :switchable="false" :left-tree="false" :busy="loading" :page="page" :pages="totalPages"
    :pagination="hasLoaded ? { total, size: pageSize, sizes: pageSizes, prefix: 'report' } : undefined"
    @page="goToPage" @page-size="changePageSize">
    <template #filters>
      <form class="query-tools" data-testid="report-filter-form" @submit.prevent="search?.submit()">
        <BillDate v-model="dateFrom" required aria-label="开始日期" data-testid="report-date-from" />
        至
        <BillDate v-model="dateTo" required aria-label="结束日期" data-testid="report-date-to" />
        <AppSearchTagInput ref="search" v-model="terms" class="report-keyword" aria-label="关键词"
          data-testid="report-keyword" @query="query()" />
        <AppButton size="sm" variant="primary" type="submit" :loading="loading" data-testid="report-query">查询</AppButton>
        <AppButton size="sm" :aria-expanded="filtersExpanded" data-testid="report-filter-toggle"
          :title="appliedSummary" @click="filtersExpanded = !filtersExpanded">
          {{ filtersExpanded ? "收起" : "展开" }}筛选{{ summaryItems.length ? ' (' + summaryItems.length + ')' : '' }}
        </AppButton>
        <AppButton size="sm" :disabled="loading" data-testid="report-refresh" @click="refresh">刷新</AppButton>
        <AppButton size="sm" :disabled="loading || exporting || !hasLoaded" data-testid="report-export" @click="exportCsv">
          {{ exporting ? "正在导出…" : "导出 CSV" }}
        </AppButton>
        <span class="query-meta" data-testid="report-query-summary" :title="appliedSummary">
          <span class="generated" v-if="generatedAt">生成于 {{ formatTimestamp(generatedAt) }}　</span>共 {{ total }} 行
        </span>
        <div v-if="filtersExpanded" class="query-options">
          <label v-for="filter in definition.filters" :key="filter.parameter">
            <span>{{ filter.label }}</span>
            <select
              v-if="filter.kind === 'select'"
              v-model="filters[filter.parameter]"
              :data-testid="`report-filter-${filter.parameter}`"
            >
              <option value="">全部</option>
              <option v-for="option in filter.options || []" :key="option.value" :value="option.value">{{ option.label }}</option>
            </select>
            <input
              v-else
              v-model="filters[filter.parameter]"
              :placeholder="filter.placeholder"
              :data-testid="`report-filter-${filter.parameter}`"
            />
          </label>
          <AppButton size="sm" :disabled="loading" data-testid="report-reset" @click="reportGrid?.clearFilters(); reset()">重置</AppButton>
        </div>
      </form>
    </template>
    <template #page-note>
      <span v-if="!definition.serverColumnFilters">列筛选仅限本页，合计和导出按查询条件计算</span>
      <div v-if="!errorMessage && totals[0]?.filteredMissingFxCount != null" class="report-fx">
        本位币 · 已知金额 {{ displayField('amount', totals[0].filteredKnownBaseNetAmount ?? '—') }} 税额 {{ displayField('amount', totals[0].filteredKnownBaseTaxAmount ?? '—') }}
        已知含税金额 {{ displayField('amount', totals[0].filteredKnownBaseAmount ?? '—') }} 含税合计 {{ displayField('amount', totals[0].filteredBaseAmount ?? '—') }} <strong v-if="Number(totals[0].filteredMissingFxCount)" style="color:#a44606">缺汇率 {{ totals[0].filteredMissingFxCount }} 行，无法给出完整合计</strong><template v-else>缺汇率 0 行</template>
      </div>
    </template>

    <FeedbackToast :message="dimensionNotice" />
    <FeedbackToast :message="exportMessage" data-testid="report-export-message" />

    <FeedbackToast v-if="errorMessage" :message="errorTitle + ' · ' + errorMessage" persistent :data-kind="errorKind" data-testid="report-error" />
    <div ref="reportTableWrap" class="report-table-wrap">
      <TableCore :loading="loading && !hasLoaded && !errorMessage" fill-last :table-label="definition.title" settings-id="report-column-settings"
        kind="list"
        test-id="report-result-table"
        table-class="report-result-table"
        body-wrapper-class="report-result-table__body"
        :footer-wrapper-attrs="totalFooterAttrs"
        ref="reportGrid"
        :columns="tableColumns"
        :layout-key="'report-'+definition.entryId"
        :server-filters="definition.serverColumnFilters"
        :filter-snapshot="appliedQuery.columnFilters"
        @filters-changed="reportQueryColumns"
        filter-scope="本页 · "
        :rows="rows"
        :row-key="reportRowKey"
        :row-class="trackingClass"
        :cell-title="cellTitle"
      >
        <template #loading><AppLoading class="table-loading" variant="table-skeleton" data-testid="report-loading" label="正在查询" /></template>
        <template #overlay>
          <AppEmpty variant="table" v-if="errorMessage" class="query-empty" :kind="errorKind === 'forbidden' ? 'no-permission' : 'error'">
            {{ errorTitle }}
            <AppButton v-if="errorKind !== 'forbidden'" size="sm" data-testid="report-retry" @click="refresh">重试</AppButton>
          </AppEmpty>
          <AppEmpty variant="table" v-else-if="!errorMessage && !rows.length" class="query-empty" data-testid="report-empty">
            <AppSearchEmpty :terms="loading || total ? [] : terms" @clear="search?.clear()">
            <strong>暂无匹配记录</strong>
            <span>调整日期或筛选条件后重新查询。</span>
            </AppSearchEmpty>
          </AppEmpty>
        </template>
        <template #header-extra="{ column }">
          <SortButton v-if="columnSortField(column.key)" :title="column.title" :field="columnSortField(column.key)"
            :sort="appliedQuery" :data-testid="`report-sort-${column.key}`" @sort="changeSort(columnSortField(column.key))" />
        </template>
        <template #cell="{ row, column }">
          <div v-if="tracking && column.key === 'actions' && trustedSource(row)" class="tracking-links">
            <AppButton size="xs" variant="link" v-if="canNotify" :disabled="!canSchedule(row)" @click="emit('notifyOrder', row)">发货通知</AppButton>
            <AppButton size="xs" variant="link" v-if="canPlan" :disabled="!canSchedule(row)" @click="emit('planOrder', row)">生产计划</AppButton>
            <AppButton size="xs" variant="link" v-if="canClose" :disabled="!closable(row)" @click="openClose(row)">关闭余量</AppButton>
          </div>
          <AppButton size="xs" variant="link"
            v-else-if="isSourceBillColumn(column.key) && trustedSource(row)"
            type="button"
            :data-testid="`report-source-${reportRowIdentity(row)}`"
            @click="openSource(row)"
          >
            {{ displayText(row[column.key]) }}
          </AppButton>
          <span v-else-if="column.key === 'businessDate'" class="report-date-cell">
            <span>{{ displayText(row.businessDate) }}</span>
            <small v-if="row.dateBasis === 'POSTING_FALLBACK'" title="历史记账日期（业务日期缺失）" aria-label="历史记账日期（业务日期缺失）"><ControlIcon name="info" /></small>
          </span>
          <span v-else-if="isSourceBillColumn(column.key)" class="report-source-readonly" :title="sourceTraceNote(row)">
            <span>{{ displayText(row[column.key]) }}</span>
            <small v-if="sourceTraceNote(row)" :aria-label="sourceTraceNote(row)"><ControlIcon name="info" /></small>
          </span>
          <span v-else :class="cellValueClass(column.key, row[column.key])">{{ displayField(column.key, formatCell(row, column.key)) }}</span>
        </template>
        <template #footer="{ columns: displayed, cellStyle }">
          <tr v-for="(totalRow, index) in visibleTotals" :key="totalRowKey(totalRow, totalsOffset + index)" class="report-total-row">
            <td
              v-for="(column, columnIndex) in displayed"
              :style="cellStyle(column)"
              :key="column.key"
              :class="`col--align-${column.align || 'left'}`"
              :title="totalCell(totalRow, column.key, columnIndex)"
            >
              {{ totalCell(totalRow, column.key, columnIndex) }}
            </td>
          </tr>
        </template>
      </TableCore>
      <div
        v-if="totals.length > TOTALS_PAGE_SIZE"
        class="report-total-pagination"
        data-testid="report-total-pagination"
        role="navigation"
        aria-label="服务端合计分页"
      >
        <span aria-live="polite">服务端合计第 {{ totalsPage }} / {{ totalGroupPages }} 页，共 {{ totals.length }} 组</span>
        <AppButton size="sm" variant="secondary" type="button" :aria-controls="totalFooterId" :disabled="totalsPage <= 1" data-testid="report-total-prev" @click="goToTotalsPage(totalsPage - 1)">上一组</AppButton>
        <AppButton size="sm" variant="secondary" type="button" :aria-controls="totalFooterId" :disabled="totalsPage >= totalGroupPages" data-testid="report-total-next" @click="goToTotalsPage(totalsPage + 1)">下一组</AppButton>
      </div>
    </div>
    <dialog ref="closeDialog" class="dialog tracking-close" aria-label="关闭订单行余量" @cancel.prevent>
      <ModalClose :disabled="posting" @close="cancelClose" />
      <h3>关闭订单行余量</h3>
      <p>{{ closing?.sourceBillNo }} · 第 {{ closing?.lineNo }} 行　待排欠发 {{ closing?.backlogQty }}</p>
      <form @submit.prevent="confirmClose">
        <label>关闭原因<input v-model.trim="reason" required autofocus maxlength="500" :disabled="posting" /></label>
        <p v-if="closeError" role="alert">{{ closeError }}</p>
        <div class="dialog-actions">
          <button type="button" :disabled="posting" @click="cancelClose">取消</button>
          <button class="danger-action" :disabled="posting || !reason || !canClose" :title="!canClose ? permissionReason(PERMISSIONS.SALES_ORDER_AUDIT) : posting ? '正在关闭' : !reason ? '请填写关闭原因' : undefined">确认关闭</button>
        </div>
      </form>
    </dialog>
  </StandardListPage>
</template>

<script setup lang="ts">
import { permissionReason } from "../../shared/standards/permissions/permissionReason.ts"
import { PERMISSIONS } from "../../shared/standards/permissions/permissionCatalog.generated.ts"
import AppLoading from "../ui/AppLoading.vue"
import AppEmpty from "../ui/AppEmpty.vue"
import { formatDate, formatDateTime } from "../../shared/ui-constitution/dateFormat"
import ControlIcon from "../ui/ControlIcon.vue";
import SortButton from "../table/SortButton.vue";
import StandardListPage from "../StandardListPage.vue";
import AppButton from "../ui/AppButton.vue";
import FeedbackToast from "../FeedbackToast.vue";
import BillDate from "../BillDate.vue";
import { modalLayer } from "../../modules/workspace/overlayStack";
import { scaled } from "../../app/tradeMath";
import AppSearchTagInput from "../ui/AppSearchTagInput.vue";
import AppSearchEmpty from "../ui/AppSearchEmpty.vue";
const search = ref<InstanceType<typeof AppSearchTagInput>>();
import { computed, nextTick, onMounted, onBeforeUnmount, ref, watch } from "vue";
import TableCore, { type TableCoreColumn } from "../table/TableCore.vue";
import { hasDocumentPermission } from "../../app/documentPermissions";
import { useSessionStore } from "../../stores/session";
import { lifecycleLine } from "../../services/documentApi";
import { useReportQuery } from "./useReportQuery";
import type {
  ReportDefinition,
  ReportRow,
  ReportScalar,
  ReportSourceDrillDefinition,
  ReportSourceOpenRequest
} from "../../modules/reports/reportTypes";

const props = defineProps<{
  definition: ReportDefinition;
  accountSetKey: string;
}>();

const emit = defineEmits<{
  notifyOrder: [row: ReportRow];
  planOrder: [row: ReportRow];
  openDocument: [payload: ReportSourceOpenRequest];
}>();

import { displayField } from "../../modules/shell/formatters";
const queryState = useReportQuery(props.definition);
const {
  dateFrom,
  dateTo,
  terms,
  filters,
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
  reportQueryColumns,
  loadInitial,
  query,
  reset,
  refresh,
  goToPage,
  changePageSize,
  changeSort,
  exportCsv,
  resetForAccountSet
} = queryState;

const pageSizes = [20, 50, 100, 200, 500];
const TOTALS_PAGE_SIZE = 20;
const TOTALS_SCROLL_ROWS = 3;
const totalFooterId = `report-total-footer-${props.definition.entryId}`;
const filtersExpanded = ref(false);
watch([loading, errorKind], () => {
  if (errorKind.value) filtersExpanded.value = true;
  else if (!loading.value && hasLoaded.value) filtersExpanded.value = false;
});
const reportGrid = ref<InstanceType<typeof TableCore>>();
const totalsPage = ref(1);
const reportTableWrap = ref<HTMLElement | null>(null);
const session = useSessionStore();
const tracking = computed(() => props.definition.reportKey === "sales-order-tracking" && session.hasPermission(PERMISSIONS.SALES_ORDER_READ));
const canNotify = computed(() => tracking.value && hasDocumentPermission(session.hasPermission, "deliveryNotice", "create"));
const canPlan = computed(() => tracking.value && hasDocumentPermission(session.hasPermission, "productionPlan", "create"));
const canClose = computed(() => tracking.value && hasDocumentPermission(session.hasPermission, "salesOrder", "audit"));
const trackingClass = (row: ReportRow) => tracking.value && Number(row.overdue) === 1 ? "overdue" : "";
const canSchedule = (row: ReportRow) => !!row.sourceOrderLineId && !row.lineClosed && scaled(String(row.backlogQty), 4) > 0n;
const closable = (row: ReportRow) => canSchedule(row) && scaled(String(row.pickingQty), 4) === 0n && scaled(String(row.packedQty), 4) === 0n;
const closing = ref<ReportRow>();
const closeDialog = ref<HTMLDialogElement>();
const posting = ref(false);
const reason = ref("");
const closeError = ref("");
let release: (() => void) | undefined;
let closeRequest: AbortController | undefined;
let sequence = 0;
function openClose(row: ReportRow) {
  const el = closeDialog.value;
  if (!el || el.open || !canClose.value || !closable(row) || !trustedSource(row)) return;
  closing.value = row;
  reason.value = closeError.value = "";
  release = modalLayer(el, cancelClose);
  el.showModal();
}
function cancelClose() {
  if (!posting.value) resetClose();
}
function resetClose() {
  ++sequence;
  closeRequest?.abort();
  closeRequest = undefined;
  posting.value = false;
  closeDialog.value?.close();
  release?.();
  release = undefined;
  closing.value = undefined;
}
watch([canClose, () => props.accountSetKey, session.accountSetId, session.masterDataSessionKey], resetClose, { flush: "sync" });
onBeforeUnmount(resetClose);
async function confirmClose() {
  const row = closing.value;
  if (!row || posting.value || !reason.value || !canClose.value || !closable(row) || !trustedSource(row)) return;
  const request = ++sequence;
  closeRequest = new AbortController();
  posting.value = true;
  try {
    const result = await lifecycleLine("salesOrder", String(row.sourceBillNo), Number(row.lineNo), "close",
      reason.value, { expectedVersion: String(row.version) }, closeRequest.signal, session.accountSetId.value);
    if (request !== sequence || row !== closing.value || !canClose.value) return;
    if (!result.ok) { closeError.value = result.message; return; }
  } catch {
    if (request === sequence) closeError.value = "未收到关闭回执，请刷新后核对。";
    return;
  } finally {
    if (request === sequence) {
      posting.value = false;
      closeRequest = undefined;
    }
  }
  cancelClose();
  await refresh();
}

const tableColumns = computed<TableCoreColumn[]>(() => props.definition.columns
  .filter(column => column.key !== "actions" || canNotify.value || canPlan.value || canClose.value)
  .map(column => ({
    ...column,
    valueType: column.format === "date" ? "date" :
      ["quantity", "integer", "decimal"].includes(column.format ?? "") ? "quantity" : undefined,
    headerMinWidth: Math.max(column.headerMinWidth ?? 0, column.title.length * 12 + (column.sortField ? 54 : 34)),
    visibilityLocked: column.configurable === false || props.definition.totals.groupKeys.includes(column.key),
    resizeTestId: `report-resize-${column.key}`
  })));
const totalPages = computed(() => Math.max(1, Math.ceil(total.value / pageSize.value)));
const totalGroupPages = computed(() => Math.max(1, Math.ceil(totals.value.length / TOTALS_PAGE_SIZE)));
const totalsOffset = computed(() => (totalsPage.value - 1) * TOTALS_PAGE_SIZE);
const visibleTotals = computed(() => totals.value.slice(totalsOffset.value, totalsOffset.value + TOTALS_PAGE_SIZE));
const totalFooterAttrs = computed(() => {
  if (totals.value.length === 0) return { "aria-hidden": "true" };
  const currentPageScrollable = visibleTotals.value.length > TOTALS_SCROLL_ROWS;
  return {
    id: totalFooterId,
    role: "region",
    "aria-label": currentPageScrollable
      ? `服务端合计，共 ${totals.value.length} 组，当前组页可滚动`
      : `服务端合计，共 ${totals.value.length} 组`,
    tabindex: currentPageScrollable ? 0 : -1
  };
});
const summaryItems = computed(() => {
  const query = normalizedQuery.value;
  if (Object.keys(query).length === 0) return [];
  const items: string[] = [];
  if (Array.isArray(query.terms)) items.push(...query.terms);
  else if (query.keyword) items.push(`关键词：${displayText(String(query.keyword))}`);
  for (const filter of props.definition.filters) {
    if (query[filter.parameter]) items.push(`${filter.label}：${filterSummaryValue(filter.parameter, String(query[filter.parameter]))}`);
  }
  return items;
});
const appliedSummary = computed(() => hasLoaded.value
  ? [`已应用：${appliedQuery.value.dateFrom} 至 ${appliedQuery.value.dateTo}`, ...summaryItems.value].join(" · ")
  : props.definition.description);
const errorTitle = computed(() => (errorTitles[errorKind.value] || "报表加载失败"));
const errorTitles: Record<string, string> = {
  "bad-request": "筛选条件不合法",
  forbidden: "当前账号无权访问",
  "too-large": "导出范围过大",
  "not-found": "报表未登记",
  network: "网络连接失败",
  server: "报表服务异常"
};
onMounted(loadInitial);
watch(totals, () => {
  totalsPage.value = 1;
  void resetTotalsViewport();
});
watch(() => props.accountSetKey, (next, previous) => {
  if (previous !== undefined && next !== previous) void resetForAccountSet();
});

function columnSortField(key: string) {
  return props.definition.columns.find((column) => column.key === key)?.sortField ?? "";
}

function reportRowKey(row: ReportRow, index: number) {
  return String(row.id ?? row.rowKey ?? index);
}

function reportRowIdentity(row: ReportRow) {
  const drill = props.definition.sourceDrill;
  return String(row.id ?? row.rowKey ?? (drill ? row[drill.billNoField] : "unknown"));
}

function cellTitle(row: ReportRow, column: TableCoreColumn) {
  return formatCell(row, column.key);
}

function formatCell(row: ReportRow, key: string) {
  const value = row[key];
  if (/At$/.test(key)) return formatTimestamp(String(value ?? ""));
  if (props.definition.columns.find(column => column.key === key)?.format === "date") return formatDate(String(value ?? "")) || "—";
  if (key === "qtyOnHandAfter" && (value === null || value === "")) return "历史结存不可精确还原";
  if (key === "postingAction") return postingActionLabel(value);
  if (key === "traceQuality") return traceQualityLabel(value);
  if (key === "eventType" || (value != null
    && props.definition.filters.some(filter => filter.parameter === key && filter.kind === "select"))) {
    return filterSummaryValue(key, value ?? null);
  }
  return displayText(value);
}

function displayText(value: ReportScalar | undefined) {
  if (value === null || value === undefined || value === "") return "—";
  return String(value);
}

function postingActionLabel(value: ReportScalar | undefined) {
  return ({ AUDIT: "审核过账", REVERSE: "反审核", RED_AUDIT: "红字审核", RED_REVERSE: "红字反审核", RESERVE: "预留", RELEASE: "释放" } as Record<string, string>)[String(value)] ?? displayText(value);
}

function traceQualityLabel(value: ReportScalar | undefined) {
  return ({ EXACT: "精确到行", CONTROLLED: "受控来源", HEADER_ONLY: "仅源单头", LEGACY: "历史流水" } as Record<string, string>)[String(value)] ?? displayText(value);
}

function cellValueClass(key: string, value: ReportScalar | undefined) {
  return {
    "report-quantity": ["inboundQty", "outboundQty", "qtyOnHandAfter"].includes(key),
    "report-value-muted": value === null || value === undefined || value === "",
    "report-trace-exact": key === "traceQuality" && value === "EXACT",
    "report-trace-degraded": key === "traceQuality" && value !== "EXACT"
  };
}

function isSourceBillColumn(key: string) {
  return props.definition.sourceDrill?.billNoField === key;
}

function sourceTarget(row: ReportRow, drill: ReportSourceDrillDefinition) {
  const value = row[drill.targetField];
  return typeof value === "string" && drill.targets.some((target) => target === value)
    ? value as ReportSourceOpenRequest["type"]
    : null;
}

function trustedSource(row: ReportRow) {
  const drill = props.definition.sourceDrill;
  if (!drill || !sourceTarget(row, drill)) return false;
  const billNo = row[drill.billNoField];
  if (typeof billNo !== "string" || billNo === "") return false;
  if (!drill.trust) return true;
  const trustValue = row[drill.trust.field];
  return typeof trustValue === "string" && drill.trust.acceptedValues.includes(trustValue);
}

function sourceTraceNote(row: ReportRow) {
  if (trustedSource(row)) return "";
  const drill = props.definition.sourceDrill;
  if (!drill) return "";
  if (drill.trust) {
    const trustValue = row[drill.trust.field];
    if (typeof trustValue === "string" && !drill.trust.acceptedValues.includes(trustValue)) {
      return drill.trust.rejectedValueMessages[trustValue] ?? drill.trust.defaultRejectedMessage;
    }
  }
  return drill.unsupportedTargetMessage;
}

function openSource(row: ReportRow) {
  if (!trustedSource(row)) return;
  const drill = props.definition.sourceDrill;
  if (!drill) return;
  const target = sourceTarget(row, drill);
  const billNo = row[drill.billNoField];
  if (!target || typeof billNo !== "string") return;
  const sourceLineNo = drill.lineNoField ? row[drill.lineNoField] : null;
  emit("openDocument", {
    type: target,
    billNo,
    sourceLineNo: typeof sourceLineNo === "number" ? sourceLineNo : null
  });
}

function totalRowKey(row: ReportRow, index: number) {
  return [index, ...props.definition.totals.groupKeys.map((key) => displayText(row[key]))].join("|");
}

function totalCell(row: ReportRow, key: string, columnIndex: number) {
  if (props.definition.totals.valueKeys.includes(key)) return displayField(key, displayText(row[key]));
  if (props.definition.totals.groupKeys.includes(key)) return formatCell(row, key);
  if (columnIndex !== 0) return "";
  return ["合计", row.currency, row.unit].filter(Boolean).join(" ");
}

async function goToTotalsPage(nextPage: number) {
  if (nextPage < 1 || nextPage > totalGroupPages.value || nextPage === totalsPage.value) return;
  totalsPage.value = nextPage;
  await resetTotalsViewport();
}

async function resetTotalsViewport() {
  await nextTick();
  const footer = reportTableWrap.value?.querySelector<HTMLElement>(".table-core-footer-wrapper");
  if (footer) footer.scrollTop = 0;
}

function formatTimestamp(value: string) {
  return formatDateTime(value) || "—";
}

function filterSummaryValue(parameter: string, value: ReportScalar) {
  const filter = props.definition.filters.find((item) => item.parameter === parameter);
  const option = filter?.options?.find((item) => item.value === String(value));
  return option?.label ?? displayText(value);
}
</script>

<style scoped>
.query-empty button { pointer-events: auto; }
.report-fx { margin-left: auto; color: var(--uc-muted); }
.query-tools .report-keyword { flex: 0 1 220px; min-width: 105px; }
@container (max-width: 1020px) {
  .generated { display: none; }
  .query-tools .report-keyword { flex-basis: 130px; }
}
:deep(tr.overdue td) { background: #fff5e7 !important; }
:deep(tr.overdue td:first-child) { box-shadow: inset 3px 0 #cf6013; }
.tracking-links { display: flex; justify-content: space-evenly; gap: 5px; }
.tracking-close { margin: auto; width: 420px; padding: 20px; border: 0; border-radius: 8px; }
.tracking-close input { width: 100%; margin: 8px 0; }
</style>
