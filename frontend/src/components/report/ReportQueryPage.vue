<template>
  <section class="report-query-page" :data-testid="`report-page-${definition.entryId}`">
    <header class="report-query-header">
      <div>
        <span class="panel-kicker">{{ definition.module }} / 报表</span>
        <h2 :title="definition.description">{{ definition.title }}</h2>
      </div>
      <div class="report-query-tools">
        <button type="button" :aria-expanded="filtersExpanded" class="link-button" data-testid="report-filter-toggle" @click="filtersExpanded = !filtersExpanded">
          {{ filtersExpanded ? "收起" : "展开" }}筛选（已生效 {{ summaryItems.length }}）
        </button>
        <button type="button" :disabled="loading" data-testid="report-refresh" @click="refresh">刷新</button>
        <button type="button" :disabled="loading || exporting || !hasLoaded" data-testid="report-export" @click="exportCsv">
          {{ exporting ? "正在引出…" : "引出 CSV" }}
        </button>
      </div>
    </header>

    <form class="report-filter-card" data-testid="report-filter-form" @submit.prevent="query">
      <div v-if="filtersExpanded" class="report-filter-grid">
        <label>
          <span>开始日期</span>
          <input v-model="dateFrom" type="date" required data-testid="report-date-from" />
        </label>
        <label>
          <span>结束日期</span>
          <input v-model="dateTo" type="date" required data-testid="report-date-to" />
        </label>
        <label>
          <span>关键词</span>
          <input v-model="keyword" type="search" placeholder="多个词以空格分隔，词间为并且" data-testid="report-keyword" />
        </label>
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
        <div class="report-filter-actions">
          <button type="button" :disabled="loading" data-testid="report-reset" @click="reportGrid?.clearFilters(); reset()">重置</button>
          <button class="primary-action" type="submit" :disabled="loading" data-testid="report-query">
            {{ loading ? "查询中…" : "查询" }}
          </button>
        </div>
      </div>
      <div v-else class="report-query-summary" data-testid="report-query-summary">
        <span v-for="item in summaryItems" :key="item">{{ item }}</span>
        <span v-if="summaryItems.length === 0">尚未应用筛选</span>
      </div>
    </form>

    <p v-if="dimensionNotice" role="status" class="report-export-message">{{ dimensionNotice }}</p>
    <p v-if="exportMessage" class="report-export-message" data-testid="report-export-message">{{ exportMessage }}</p>

    <section v-if="errorMessage" class="report-state-card report-state-card--error" :data-kind="errorKind" data-testid="report-error">
      <strong>{{ errorTitle }}</strong>
      <p>{{ errorMessage }}</p>
      <button v-if="errorKind !== 'forbidden'" type="button" data-testid="report-retry" @click="refresh">重试</button>
    </section>

    <section v-else class="report-result-card">
      <div class="report-result-meta">
        <span>查询结果 <strong>{{ total }}</strong> 行</span>
        <span v-if="generatedAt">生成于 {{ formatTimestamp(generatedAt) }}</span>
        <span v-if="!definition.serverColumnFilters">列筛选仅限本页，合计和引出仍按查询条件计算</span>
      </div>

      <div v-if="totals[0]?.filteredMissingFxCount != null">
        筛选后本位币 · 已知金额 {{ totals[0].filteredKnownBaseNetAmount ?? '—' }}　税额 {{ totals[0].filteredKnownBaseTaxAmount ?? '—' }}
        已知含税金额 {{ totals[0].filteredKnownBaseAmount ?? '—' }}　含税合计 {{ totals[0].filteredBaseAmount ?? "—" }}　<strong v-if="Number(totals[0].filteredMissingFxCount)" style="color:#a44606">缺汇率 {{ totals[0].filteredMissingFxCount }} 行，无法给出完整合计</strong><template v-else>缺汇率 0 行</template>
      </div>
      <div v-if="loading && !hasLoaded" class="report-state-card" data-testid="report-loading">正在按当前账套查询…</div>
      <div v-else-if="hasLoaded" ref="reportTableWrap" class="report-table-wrap">
        <TableCore settings-id="report-column-settings"
          kind="list"
          test-id="report-result-table"
          table-class="report-result-table"
          :class="{ 'tracking-grid': tracking }"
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
          <template #overlay>
            <div v-if="!rows.length" class="list-state-panel" data-testid="report-empty">
              <strong>暂无匹配记录</strong>
              <span>调整日期或筛选条件后重新查询。</span>
            </div>
          </template>
          <template #header-extra="{ column }">
            <button v-if="columnSortField(column.key)" class="report-sort-button" type="button"
              :title="column.title + '排序'" :data-testid="`report-sort-${column.key}`"
              @mousedown.stop @click.stop="changeSort(columnSortField(column.key))">
              {{ sortIndicator(columnSortField(column.key)) }}
            </button>
          </template>
          <template #cell="{ row, column }">
            <div v-if="tracking && column.key === 'actions' && trustedSource(row)" class="tracking-links">
              <button v-if="canNotify" :disabled="!canSchedule(row)" @click="emit('notifyOrder', row)">发货通知</button>
              <button v-if="canPlan" :disabled="!canSchedule(row)" @click="emit('planOrder', row)">生产计划</button>
              <button v-if="canClose" :disabled="!closable(row)" @click="openClose(row)">关闭余量</button>
            </div>
            <button
              v-else-if="isSourceBillColumn(column.key) && trustedSource(row)"
              type="button"
              class="report-source-link"
              :data-testid="`report-source-${reportRowIdentity(row)}`"
              @click="openSource(row)"
            >
              {{ displayText(row[column.key]) }}
            </button>
            <span v-else-if="column.key === 'businessDate'" class="report-date-cell">
              <span>{{ displayText(row.businessDate) }}</span>
              <small v-if="row.dateBasis === 'POSTING_FALLBACK'">历史记账日期（业务日期缺失）</small>
            </span>
            <span v-else-if="isSourceBillColumn(column.key)" class="report-source-readonly" :title="sourceTraceNote(row)">
              <span>{{ displayText(row[column.key]) }}</span>
              <small v-if="sourceTraceNote(row)" :aria-label="sourceTraceNote(row)">ⓘ</small>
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
          <button type="button" :aria-controls="totalFooterId" :disabled="totalsPage <= 1" data-testid="report-total-prev" @click="goToTotalsPage(totalsPage - 1)">上一组</button>
          <button type="button" :aria-controls="totalFooterId" :disabled="totalsPage >= totalGroupPages" data-testid="report-total-next" @click="goToTotalsPage(totalsPage + 1)">下一组</button>
        </div>
      </div>

      <footer v-if="hasLoaded" class="report-pagination" data-testid="report-pagination">
        <span>第 {{ page }} / {{ totalPages }} 页</span>
        <label>
          每页
          <select :value="pageSize" data-testid="report-page-size" @change="changePageSize(Number(($event.target as HTMLSelectElement).value))">
            <option v-for="size in pageSizes" :key="size" :value="size">{{ size }}</option>
          </select>
        </label>
        <button type="button" :disabled="loading || page <= 1" data-testid="report-prev-page" @click="goToPage(page - 1)">上一页</button>
        <button type="button" :disabled="loading || page >= totalPages" data-testid="report-next-page" @click="goToPage(page + 1)">下一页</button>
      </footer>
    </section>
    <dialog ref="closeDialog" class="dialog tracking-close" aria-label="关闭订单行余量" @cancel.prevent="cancelClose">
      <h3>关闭订单行余量</h3>
      <p>{{ closing?.sourceBillNo }} · 第 {{ closing?.lineNo }} 行　待排欠发 {{ closing?.backlogQty }}</p>
      <form @submit.prevent="confirmClose">
        <label>关闭原因<input v-model.trim="reason" required autofocus maxlength="500" :disabled="posting" /></label>
        <p v-if="closeError" role="alert">{{ closeError }}</p>
        <div class="dialog-actions">
          <button type="button" :disabled="posting" @click="cancelClose">取消</button>
          <button class="primary-action" :disabled="posting || !reason || !canClose">确认关闭</button>
        </div>
      </form>
    </dialog>
  </section>
</template>

<script setup lang="ts">
import { modalLayer } from "../../modules/workspace/overlayStack";
import { scaled } from "../../app/tradeMath";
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
  keyword,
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
const filtersExpanded = ref(true);
watch([loading, errorKind], () => {
  if (errorKind.value) filtersExpanded.value = true;
  else if (!loading.value && hasLoaded.value) filtersExpanded.value = false;
});
const reportGrid = ref<InstanceType<typeof TableCore>>();
const totalsPage = ref(1);
const reportTableWrap = ref<HTMLElement | null>(null);
const session = useSessionStore();
const tracking = computed(() => props.definition.reportKey === "sales-order-tracking" && session.hasPermission("sales.order.read"));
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
  const items = [`日期：${displayText(query.dateFrom)} 至 ${displayText(query.dateTo)}`];
  if (query.keyword) items.push(`关键词：${displayText(query.keyword)}`);
  for (const filter of props.definition.filters) {
    if (query[filter.parameter]) items.push(`${filter.label}：${filterSummaryValue(filter.parameter, query[filter.parameter])}`);
  }
  return items;
});
const errorTitle = computed(() => (errorTitles[errorKind.value] || "报表加载失败"));
const errorTitles: Record<string, string> = {
  "bad-request": "筛选条件不合法",
  forbidden: "当前账号无权访问",
  "too-large": "引出范围过大",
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

function sortIndicator(field: string) {
  if (appliedQuery.value.sortField !== field) return "↕";
  return appliedQuery.value.sortOrder === "asc" ? "↑" : "↓";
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
  // 记账时间由服务端按上海时区统一到秒，保留原串供复制筛选。
  if (key === "occurredAt") return displayText(value);
  if (key === "qtyOnHandAfter" && (value === null || value === "")) return "历史结存不可精确还原";
  if (key === "postingAction") return postingActionLabel(value);
  if (key === "traceQuality") return traceQualityLabel(value);
  if (key === "eventType" || (props.definition.serverColumnFilters && value != null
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
  return columnIndex === 0 ? "服务端合计" : "";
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
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleString("zh-CN", { hour12: false });
}

function filterSummaryValue(parameter: string, value: ReportScalar) {
  const filter = props.definition.filters.find((item) => item.parameter === parameter);
  const option = filter?.options?.find((item) => item.value === String(value));
  return option?.label ?? displayText(value);
}
</script>

<style scoped>
.tracking-grid :deep(.column-header-cell) { font-size: 12px; padding-inline: 4px; gap: 2px; }
.tracking-grid :deep(.column-header-actions) { gap: 0; }
:deep(tr.overdue td) { background: #fff5e7 !important; }
:deep(tr.overdue td:first-child) { box-shadow: inset 3px 0 #cf6013; }
.tracking-links { display: flex; justify-content: space-evenly; gap: 5px; }
.tracking-links button { border: none; background: none; color: #095eaf; font-size: 12px; cursor: pointer; padding: 0; }
.tracking-links button:disabled { color: #576778; opacity: 1; cursor: default; }
.tracking-close { margin: auto; width: 420px; padding: 20px; border: 0; border-radius: 8px; }
.tracking-close input { width: 100%; margin: 8px 0; }
</style>
