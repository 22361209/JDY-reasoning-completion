<template>
  <UnifiedSourcePickerModal v-if="open && picker" :types="[{ key:testPrefix, label:title.replace(/^选择/,'') }]"
    :test-prefix="testPrefix" :keyword="keyword" :rows="picker.pickerRows().map(projectSource)" :guard="guard" :single="picker.single"
    :loading="loading || verifying" :message="verificationError || message" :description="description"
    @edit="picker.clearSelection(); verificationError=''" @search="searchSource" @close="emit('close')" @confirm="confirmFresh" />
  <Teleport v-else-if="open" to="body">
  <div class="modal-mask source-mask" :data-testid="`${testPrefix}-source-selector-dialog`">
    <div ref="sourceDialog" class="dialog source-selector-dialog" role="dialog" aria-modal="true" :aria-label="title">
      <ModalClose @close="emit('close')" />
      <h3>{{ title }}</h3>
      <p>{{ description }}<span v-if="!pagination" class="picker-filter-note">列筛选仅作用于已加载的明细。</span></p>
      <div class="source-selector-toolbar">
        <AppSearchTagInput ref="searchBox" v-model="terms" :disabled="loading" :aria-label="searchPlaceholder"
          :data-testid="`${testPrefix}-source-selector-search`" :placeholder="searchPlaceholder" @query="submitTerms" />
        <AppButton size="sm" variant="secondary" type="button" :data-testid="`${testPrefix}-source-selector-query`" @click="applyKeyword">查询</AppButton>
        <AppButton size="sm" variant="secondary" v-if="Object.keys(columnFilters).length" type="button" @click="resetFilters">清除筛选（{{ Object.keys(columnFilters).length }}）</AppButton>
        <strong :data-testid="`${testPrefix}-source-selector-count`"><AppLoading v-if="loading" label="数量加载中" /><template v-else>{{ countLabel }}</template></strong>
      </div>
      <div class="source-selector-content" :class="{ 'has-sidebar': Boolean($slots.sidebar) }">
        <aside v-if="$slots.sidebar" class="source-selector-sidebar">
          <slot name="sidebar" />
        </aside>
        <div class="source-selector-table">
          <TableCore :loading="loading" fill-width :external-settings="showColumnSettings ? openSettings : undefined" :settings-id="`${testPrefix}-source-selector-column-settings`"
            kind="list"
            :test-id="`${testPrefix}-source-selector-table-core`"
            frame-class="vxe-wrap source-selector-table-core"
            inner-class="table-core-vxe-inner"
            table-class="vxe-table data-list-native-table"
            header-wrapper-class="vxe-table--header-wrapper body--wrapper"
            body-wrapper-class="vxe-table--body-wrapper body--wrapper"
            header-row-class="vxe-header--row"
            row-class="vxe-body--row"
            :columns="tableColumns"
            :rows="displayedRows"
            :min-width="sourceSelectorMinWidth"
            :row-key="rowKey"
            :row-attrs="sourceRowAttrs"
            :cell-title="sourceSelectorCellTitle"
            @column-resize-end="finishResize"
          >
            <template #header-cell="{ column, startResize }">
              <label v-if="column.key === selectionKey && showSelectAll" class="source-selector-select-all">
                <input
                  type="checkbox"
                  :checked="visibleSelectionChecked"
                  :indeterminate.prop="visibleSelectionIndeterminate"
                  :data-testid="`${testPrefix}-source-selector-select-all`"
                  @change="toggleVisibleSelection(($event.target as HTMLInputElement).checked)"
                />
              </label>
              <TableCoreHeaderCell
                v-else-if="column.key !== selectionKey"
                :title="column.title"
                :column-key="column.key"
                :filter-test-id="column.filterTestId"
                :resize-test-id="column.resizeTestId"
                :filterable="column.filterable !== false"
                :resizable="column.resizable !== false"
                :filter-active="Boolean(column.filterActive)"
                :dragging="reorder.draggingKey.value === column.key"
                :drag-over="reorder.dragOverKey.value === column.key"
                @drag-start="startDrag(column, $event)"
                @filter="openColumnFilter(column, $event)"
                @resize-start="startResize(column, $event)"
              />
            </template>
            <template #cell="{ row, column }">
              <input
                v-if="column.key === selectionKey"
                type="checkbox"
                :checked="Boolean(selected[rowKey(row)])"
                :data-testid="`${testPrefix}-source-line-${rowKey(row)}`"
                @change="emit('toggle', row, ($event.target as HTMLInputElement).checked)"
              />
              <div v-else class="vxe-cell">
                <span>{{ formatCell(row, column.key) }}</span>
              </div>
            </template>
            <template #overlay>
              <AppEmpty variant="table" v-if="displayedRows.length === 0" class="list-state-panel"><AppSearchEmpty :terms="terms" @clear="searchBox?.clear()">{{ emptyText }}</AppSearchEmpty></AppEmpty>
            </template>
          </TableCore>
        </div>
      </div>
      <FeedbackToast :message="message" tone="error" />
      <div class="source-selector-footer">
        <div v-if="!singleLookup" class="source-selector-summary" :data-testid="`${testPrefix}-source-selector-summary`">
          <AppLoading v-if="loading" class="strong" label="明细加载中" />
          <template v-else>
            <span v-for="item in effectiveSummaryItems" :key="item.key" :class="{ strong: item.strong }">
              {{ item.label }}：{{ item.value }}
            </span>
          </template>
        </div>
        <div class="source-selector-pagination" :data-testid="`${testPrefix}-source-selector-pagination`">
          <span><AppLoading v-if="loading" label="总数加载中" /><template v-else>{{ `共 ${effectivePagination.total} 条` }}</template></span>
          <select
            v-model.number="localPageSize"
            :data-testid="`${testPrefix}-source-selector-page-size`"
            :disabled="loading"
            @change="changePageSize"
          >
            <option v-for="option in pageSizeOptions" :key="option" :value="option">{{ option }}条/页</option>
          </select>
          <PaginationBar mode="list" :current="effectivePagination.page" :pages="effectivePageCount" :busy="loading" @change="goPage">
            <span><AppLoading v-if="loading" label="分页加载中" /><template v-else>{{ `第 ${effectivePagination.page} / ${effectivePageCount} 页` }}</template></span>
          </PaginationBar>
        </div>
        <DialogFooter>
          <template #cancel><AppButton variant="secondary" :data-testid="`${testPrefix}-source-selector-cancel`" @click="emit('close')">取消</AppButton></template>
          <template #confirm><AppButton variant="primary" :disabled="singleLookup && (loading || !selectedCount)" :data-testid="`${testPrefix}-source-selector-ok`" @click="emit('confirm')">确定</AppButton></template>
        </DialogFooter>
      </div>
    </div>
  </div>
  </Teleport>

  <Teleport to="body">
    <div v-if="reorder.draggingKey.value" class="column-drag-ghost"
      :style="{left: reorder.dragGhostLeft.value+'px', top: reorder.dragGhostTop.value+'px'}">{{ reorder.draggingTitle.value }}</div>
    <ColumnSettingsDialog
      v-if="showColumnSettings"
      :open="columnDialogOpen"
      title="列设置"
      :columns="columnDraft"
      :dialog-test-id="`${testPrefix}-source-selector-column-settings-dialog`"
      :ok-test-id="`${testPrefix}-source-selector-column-settings-ok`"
      @reset="resetColumns"
      @confirm="confirmColumns"
      @cancel="columnDialogOpen = false"
    />

    <ColumnFilterPopover
      :open="filterDialogOpen && Boolean(activeFilterColumn)"
      :operators="tableFilterOperators"
      :operator="activeFilterOperator"
      :value="activeFilterValue"
      :left="filterPopoverLeft"
      :top="filterPopoverTop"
      :test-id="`${testPrefix}-source-selector-column-filter-dialog`"
      @update:operator="activeFilterOperator = $event"
      @update:value="activeFilterValue = $event"
      :title="activeFilterColumn?.title"
      @close="filterDialogOpen = false"
      @apply="applySourceColumnFilter"
      @clear="clearSourceColumnFilter"
    />
  </Teleport>
</template>

<script setup lang="ts">
import AppLoading from "./ui/AppLoading.vue"
import AppEmpty from "./ui/AppEmpty.vue"
import FeedbackToast from "./FeedbackToast.vue"
import AppSearchTagInput from "./ui/AppSearchTagInput.vue"
import AppSearchEmpty from "./ui/AppSearchEmpty.vue"
import UnifiedSourcePickerModal from "../shared/ui-constitution/UnifiedSourcePickerModal.vue";
import { modalLayer } from "../modules/workspace/overlayStack";
import { projectSourceRow } from "../shared/ui-constitution/sourceProjection";
import { validateBasket, sourceKey, type SourceLine, type Guard } from "../shared/ui-constitution/sourcePickerModel";
import { readScope } from "../services/readScope";
import { computed, inject, ref, watch, onBeforeUnmount, type Ref } from "vue";
import { useTableLayout, type LayoutColumn } from "./table/useTableLayout";
import ColumnSettingsDialog from "./table/ColumnSettingsDialog.vue";
import ColumnFilterPopover from "./table/ColumnFilterPopover.vue";
import TableCore, { type TableCoreColumn } from "./table/TableCore.vue";
import TableCoreHeaderCell from "./table/TableCoreHeaderCell.vue";
import { matchesColumnFilter, tableFilterOperators, useColumnFilters } from "./table/useColumnFilters";

export interface SourceSelectorColumn {
  valueType?: TableCoreColumn["valueType"];
  key: string;
  title: string;
  width?: number;
  visible: boolean;
  fixed?: "" | "left" | "right";
  configurable?: boolean;
  align?: "left" | "center" | "right";
  filterable?: boolean;
  resizable?: boolean;
}

export interface SourceSelectorSummaryItem {
  key: string;
  label: string;
  value: string | number;
  strong?: boolean;
}

export interface SourceSelectorPagination {
  total: number;
  page: number;
  pageSize: number;
}

export interface SourceSelectorQueryChange {
  signal?: AbortSignal;
  keyword: string;
  terms?: string[];
  // Local source lists expose calculated values (e.g. remaining after allocations).
  displayedRowFilter?: (row: unknown, index: number) => boolean;
  filterOnly?: boolean;
  columnFilters: Record<string, { operator: string; value: string }>;
}

const searchBox = ref<InstanceType<typeof AppSearchTagInput>>()
const props = withDefaults(defineProps<{
  picker?: { pickerRows:()=>object[]; single: boolean; quantityField?: string; clearSelection: () => void;
    refreshSelected: (bills:string[],signal?:AbortSignal)=>Promise<object[]|undefined>; captureContext:()=>()=>boolean };
  guard?: Guard;
  open: boolean;
  testPrefix: string;
  title: string;
  description: string;
  keyword: string;
  searchPlaceholder: string;
  loading: boolean;
  rows: unknown[];
  columns: SourceSelectorColumn[];
  selected: Record<string, boolean>;
  countLabel: string;
  message: string;
  rowKey: (row: unknown) => string;
  formatCell: (row: unknown, columnKey: string) => string | number;
  emptyText?: string;
  selectionKey?: string;
  summaryItems?: SourceSelectorSummaryItem[];
  pagination?: SourceSelectorPagination | null;
  pageSizeOptions?: number[];
  showColumnSettings?: boolean;
  showSelectAll?: boolean;
  rowClickable?: boolean;
  layoutKey?: string;
}>(), {
  emptyText: "暂无可选明细",
  selectionKey: "selection",
  summaryItems: () => [],
  pagination: null,
  pageSizeOptions: () => [200, 500, 1000],
  showColumnSettings: true,
  showSelectAll: true,
  rowClickable: false
});

const emit = defineEmits<{
  "update:keyword": [value: string];
  search: [value: string];
  queryChange: [query: SourceSelectorQueryChange];
  selectAll: [checked: boolean, rows: unknown[]];
  pageChange: [page: number];
  pageSizeChange: [pageSize: number];
  toggle: [row: unknown, checked: boolean];
  rowClick: [row: unknown];
  close: [];
  confirm: [];
  resetColumns: [];
}>();

const verifying = ref(false);
const verification = readScope();
let verificationSeq = 0;
function abortVerification() {
  ++verificationSeq;
  verification.cancel();
  verifying.value = false;
}
onBeforeUnmount(abortVerification);
const verificationError = ref("");
function projectSource(raw:unknown) {
  return projectSourceRow(raw as Record<string,unknown>, props.testPrefix, props.rowKey(raw), props.picker?.quantityField);
}
function searchSource(values:string[]) {
  const keyword = values.join(" ");
  verificationError.value = "";
  emit("update:keyword",keyword);
  emit("queryChange",{keyword, terms: values, columnFilters:{}});
}
async function confirmFresh(selection: SourceLine[]) {
  const picker = props.picker;
  if (!picker || verifying.value || props.loading) return;
  const current = picker.captureContext();
  const seq = ++verificationSeq;
  verifying.value = true;
  try {
    const raw = await verification.run(signal => picker.refreshSelected(selection.map(row => row.billNo),signal));
    if (seq !== verificationSeq || !current()) return;
    if (!raw) { verificationError.value = "来源核对超时，请重试"; return; }
    const pool = raw.map(projectSource);
    verificationError.value = validateBasket(selection,pool,props.guard);
    if (verificationError.value) return;
    const live = new Map(pool.map((row,index) => [sourceKey(row),raw[index]]));
    picker.clearSelection();
    for (const row of selection) emit("toggle",live.get(sourceKey(row)),true);
    emit("confirm");
  } catch {
    if (seq === verificationSeq && current()) verificationError.value = "无法核对来源，请重新查询";
  } finally {
    if (seq === verificationSeq) verifying.value = false;
  }
}

const columnDialogOpen = ref(false);
const draftKeyword = ref(props.keyword);
const terms = ref(props.keyword.trim() ? [props.keyword.trim()] : []);
const localPage = ref(1);
const localPageSize = ref(props.pagination?.pageSize ?? props.pageSizeOptions[0] ?? 200);
const moduleKey = inject<Ref<string> | null>("erp-table-layout-page", null);
const layout = useTableLayout(
  () => [moduleKey?.value, "picker", props.testPrefix, props.layoutKey || props.columns.map(c => c.key).join(",")].join("/"),
  () => props.columns.map(c => ({ ...c, auxiliary: c.key === props.selectionKey }))
);
const { reorder } = layout;
const columnDraft = ref<LayoutColumn[]>([]);
const singleLookup = computed(() => props.rowClickable && !props.showSelectAll);
const visibleColumns = computed(() => layout.columns.value.filter(c => c.visible && (!singleLookup.value || c.key !== props.selectionKey)));
const selectedCount = computed(() => Object.values(props.selected).filter(Boolean).length);
const {
  columnFilters,
  activeFilterColumn,
  filterDialogOpen,
  activeFilterOperator,
  activeFilterValue,
  filterPopoverLeft,
  filterPopoverTop,
  openColumnFilter,
  applyColumnFilter,
  clearColumnFilter,
  isFilterActive
} = useColumnFilters<TableCoreColumn>(() => "");
const internalPageCount = computed(() => Math.max(1, Math.ceil(props.rows.length / Math.max(localPageSize.value, 1))));
const effectivePagination = computed<SourceSelectorPagination>(() => props.pagination ?? {
  total: props.rows.length,
  page: Math.min(localPage.value, internalPageCount.value),
  pageSize: localPageSize.value
});
const effectivePageCount = computed(() => Math.max(1, Math.ceil(effectivePagination.value.total / Math.max(effectivePagination.value.pageSize, 1))));
const displayedRows = computed(() => {
  if (props.pagination) return props.rows;
  const start = (effectivePagination.value.page - 1) * effectivePagination.value.pageSize;
  return props.rows.slice(start, start + effectivePagination.value.pageSize);
});
const filteredSelectedCount = computed(() => props.rows.filter(row => Boolean(props.selected[props.rowKey(row)])).length);
const visibleSelectionChecked = computed(() => props.rows.length > 0 && filteredSelectedCount.value === props.rows.length);
const visibleSelectionIndeterminate = computed(() => filteredSelectedCount.value > 0 && !visibleSelectionChecked.value);
const effectiveSummaryItems = computed<SourceSelectorSummaryItem[]>(() => {
  if (props.summaryItems.length > 0) {
    return props.summaryItems;
  }
  return [
    { key: "visibleRows", label: "当前明细", value: `${props.rows.length} 行`, strong: true },
    { key: "selectedRows", label: "已选", value: `${selectedCount.value} 行` }
  ];
});
const tableColumns = computed<TableCoreColumn[]>(() => visibleColumns.value.map((column) => ({
  key: column.key,
  title: column.title,
  width: column.width,
  defaultWidth: column.defaultWidth,
  manualWidth: column.manualWidth,
  minWidth: column.key === props.selectionKey ? 48 : 84,
  align: column.align,
  valueType: column.valueType,
  fixed: column.fixed,
  filterable: column.key !== props.selectionKey && column.filterable !== false,
  resizable: column.key !== props.selectionKey && column.resizable !== false,
  filterActive: isFilterActive(column.key),
  filterTestId: `${props.testPrefix}-source-selector-column-filter-${column.key}`,
  resizeTestId: `${props.testPrefix}-source-selector-column-resize-${column.key}`,
  headerClass: ["vxe-header--column", column.align === "right" ? "entry-number-cell" : ""],
  cellClass: ["vxe-body--column", column.align === "right" ? "entry-number-cell" : ""]
})));
const sourceSelectorMinWidth = computed(() => tableColumns.value.reduce((sum, column) => sum + Number(column.width ?? column.minWidth ?? 100), 0));

function sourceSelectorCellTitle(row: unknown, column: TableCoreColumn) {
  if (column.key === props.selectionKey) {
    return undefined;
  }
  return String(props.formatCell(row, column.key));
}

function sourceRowAttrs(row: unknown) {
  if (!props.rowClickable) {
    return {};
  }
  return {
    tabindex: 0,
    onClick: () => emit("rowClick", row),
    onKeydown: (event: KeyboardEvent) => {
      if (event.key === "Enter") {
        event.preventDefault();
        emit("rowClick", row);
      }
    }
  };
}

function openSettings() {
  columnDraft.value = layout.columns.value.map(c => ({ ...c }));
  columnDialogOpen.value = true;
}
function confirmColumns() {
  layout.persist(columnDraft.value);
  columnDialogOpen.value = false;
  const hidden = columnDraft.value.filter(c => !c.visible && isFilterActive(c.key));
  if (hidden.length) {
    for (const c of hidden) delete columnFilters[c.key];
    emitQueryChange(draftKeyword.value.trim(), true);
  }
}
function resetColumns() {
  layout.reset();
  columnDialogOpen.value = false;
  emit("resetColumns");
}
function resetFilters() {
  clearAllColumnFilters();
  localPage.value = 1;
  emitQueryChange(draftKeyword.value.trim(), true);
}

function applyKeyword() { searchBox.value?.submit(); }
function submitTerms(values: string[]) {
  const keyword = draftKeyword.value = values.join(" ");
  emit("update:keyword", keyword);
  emit("search", keyword);
  emitQueryChange(keyword);
  localPage.value = 1;
}

function applySourceColumnFilter() {
  applyColumnFilter();
  localPage.value = 1;
  emitQueryChange(draftKeyword.value.trim(), true);
}

function clearSourceColumnFilter() {
  clearColumnFilter();
  localPage.value = 1;
  emitQueryChange(draftKeyword.value.trim(), true);
}

function toggleVisibleSelection(checked: boolean) {
  emit("selectAll", checked, checked ? props.rows : []);
}

function goPage(page: number) {
  const normalizedPage = Math.min(Math.max(1, page), effectivePageCount.value);
  if (props.pagination) {
    emit("pageChange", normalizedPage);
    return;
  }
  localPage.value = normalizedPage;
}

function changePageSize() {
  localPage.value = 1;
  emit("pageSizeChange", localPageSize.value);
}

const sourceDialog = ref<HTMLElement>();
watch(() => [props.open,props.loading], () => { verificationError.value = ""; abortVerification(); }, {flush:"sync"});
watch(sourceDialog,(el,_,cleanup) => {
  if (el) cleanup(modalLayer(el, () => { if (!columnDialogOpen.value) emit("close"); }));
},{flush:"post"});
watch(() => props.keyword, (value) => {
  draftKeyword.value = value;
  if (value !== terms.value.join(" ")) terms.value = value.trim() ? [value.trim()] : [];
});

watch(() => props.open, (open) => {
  columnDialogOpen.value = false;
  clearAllColumnFilters();
  if (open) {
    draftKeyword.value = props.keyword;
    terms.value = props.keyword.trim() ? [props.keyword.trim()] : [];
    localPage.value = 1;
  }
});

watch(() => props.pagination?.pageSize, (pageSize) => {
  if (pageSize) {
    localPageSize.value = pageSize;
  }
});

watch(() => props.rows.length, () => {
  localPage.value = Math.min(localPage.value, internalPageCount.value);
});

watch(() => Object.keys(columnFilters).join("|"), () => {
  localPage.value = 1;
});

watch(layout.storageKey, () => {
  columnDialogOpen.value = false;
  reorder.reset();
  clearAllColumnFilters();
});

function finishResize({ column, width }: { column: TableCoreColumn; width: number }) {
  layout.persist(layout.columns.value.map(c => c.key === column.key ? { ...c, width, manualWidth: true } : c));
}

function clearAllColumnFilters() {
  Object.keys(columnFilters).forEach((key) => delete columnFilters[key]);
  activeFilterColumn.value = null;
  filterDialogOpen.value = false;
  activeFilterOperator.value = "包含";
  activeFilterValue.value = "";
}

function startDrag(column: TableCoreColumn, event: MouseEvent) {
  const item = visibleColumns.value.find(c => c.key === column.key);
  if (item) reorder.start(item, event);
}

function emitQueryChange(keyword: string, filterOnly = false) {
  // Snapshot the requested conditions. The parent must not depend on reactive child props.
  const filters = Object.entries(columnFilters).map(([key, filter]) => [key, { ...filter }] as const);
  if (props.pagination) {
    emit("queryChange", { keyword, terms: terms.value, columnFilters: Object.fromEntries(filters) });
    return;
  }
  const format = props.formatCell;
  const displayedRowFilter = filters.length ? (row: unknown) => filters.every(([key, filter]) =>
    matchesColumnFilter(String(format(row, key) ?? "").replace(/^[-—]$/, ""), filter)) : undefined;
  emit("queryChange", { keyword, terms: terms.value, columnFilters: {}, displayedRowFilter, filterOnly });
}
</script>
