<template>
  <TableCoreFrame :footer-height="footerHeight" :class="frameClass" :kind="kind" :test-id="testId"
    :settings="externalSettings ?? (managed && showTools ? openSettings : undefined)" :settings-id="settingsId || testId + '-settings'">
    <template v-if="managed && ((showTools && $slots.tools) || activeCount)" #tools>
        <slot name="tools" />
        <span v-if="activeCount && !serverFilters" role="status">{{ filterScope }}显示 {{ matchingCount }} / {{ rows.length }} 行</span>
        <button v-if="activeCount" type="button" @click="clearFilters">清除筛选（{{ activeCount }}）</button>
    </template>
    <div ref="viewport" class="table-core-inner" :aria-busy="loading || undefined" :class="innerClass" @scroll="syncTotals">
      <div class="table-core-native-table" :data-filler="sizing.filler || undefined" :class="tableClass" :style="tableStyle">
        <div class="table-core-header-wrapper" :class="headerWrapperClass">
          <table :aria-label="tableLabel" :style="tableStyle">
            <colgroup>
              <col v-for="column in rendered" :key="column.key" :style="{ width: `${columnWidth(column)}px` }" />
              <col v-if="sizing.filler" :style="{ width: sizing.filler + 'px' }" />
            </colgroup>
            <thead>
              <tr :class="headerRowClass">
                <th
                  v-for="column in rendered"
                  :key="column.key"
                  :class="headerCellClass(column)"
                  :style="cellStyle(column)"
                  @mousedown.left="beginDrag(column, $event)"
                >
                  <slot name="header-cell" :column="column" :start-resize="startColumnResize">
                    <TableCoreHeaderCell
                      :title="column.title"
                      :column-key="column.key"
                      :test-id="column.dragTestId"
                      :filter-test-id="column.filterTestId"
                      :resize-test-id="column.resizeTestId"
                      :bulk-fill-test-id="column.bulkFillTestId"
                      :filterable="column.filterable !== false"
                      :resizable="column.resizable !== false"
                      :filter-active="isFilterActive(column.key) || Boolean(column.filterActive)"
                      :bulk-fillable="Boolean(column.bulkFillable)"
                      :bulk-fill-active="Boolean(column.bulkFillActive)"
                      :dragging="reorder.draggingKey.value === column.key || Boolean(column.dragging)"
                      :drag-over="reorder.dragOverKey.value === column.key || Boolean(column.dragOver)"
                      @drag-start="beginDrag(column, $event)"
                      @filter="openFilter(column, $event)"
                      @bulk-fill="emit('columnBulkFill', column, $event)"
                      @resize-start="startColumnResize(column, $event)"
                    >
                      <template #extra><slot name="header-extra" :column="column" /></template>
                    </TableCoreHeaderCell>
                  </slot>
                </th>
              </tr>
            </thead>
          </table>
        </div>
        <div class="table-core-body-wrapper" :class="bodyWrapperClass">
          <table :aria-label="tableLabel" :style="tableStyle">
            <colgroup>
              <col v-for="column in rendered" :key="column.key" :style="{ width: `${columnWidth(column)}px` }" />
              <col v-if="sizing.filler" :style="{ width: sizing.filler + 'px' }" />
            </colgroup>
            <tbody ref="dataBody">
              <tr
                v-for="(row, rowIndex) in rows"
                :data-grid-index="rowIndex"
                :tabindex="kind === 'entry' ? -1 : undefined"
                :key="rowKey(row, rowIndex)"
                v-show="rowDisplayed(row, rowIndex)"
                @focusin="editingRow = row"
                @focusout="editingRow = null"
                v-bind="rowAttrs(row, rowIndex)"
                :class="rowClass(row, rowIndex)"
                :draggable="rowDraggable(row, rowIndex)"
                @contextmenu="emit('rowContextmenu', row, rowIndex, $event)"
                @dragstart="emit('rowDragstart', row, rowIndex, $event)"
                @dragover="emit('rowDragover', row, rowIndex, $event)"
                @drop="emit('rowDrop', row, rowIndex, $event)"
                @dragend="emit('rowDragend', row, rowIndex, $event)"
              >
                <td
                  v-for="column in rendered"
                  :key="column.key"
                  :class="bodyCellClass(column)"
                  :style="cellStyle(column)"
                  :title="cellTitle(row, column, rowIndex)"
                  v-bind="cellAttrs(row, column, rowIndex)"
                >
                  <slot name="cell" :row="row" :column="column" :row-index="rowIndex" :value="column.valueType ? displayCell(row, column) : row?.[column.key]">
                    {{ displayCell(row, column) }}
                  </slot>
                </td>
              </tr>
              <tr v-if="managed && rows.length && activeCount && !matchingCount" class="filter-empty">
                <td :colspan="rendered.length">
                  <AppEmpty variant="inline" kind="filter-empty" title="没有匹配的行。" action-label="清除筛选" @action="clearFilters" />
                </td>
              </tr>
              <slot name="body-extra" :columns="rendered" />
            </tbody>
            <tbody v-if="blankRows && (kind === 'entry' || rows.length)" class="canvas-rows" aria-hidden="true" inert>
              <tr v-for="n in blankRows" :key="n"
                :style="n === blankRows ? { '--table-core-row-height': lastBlankHeight + 'px' } : undefined">
                <td v-for="column in rendered" :key="column.key" :class="bodyCellClass(column)" :style="cellStyle(column)" />
              </tr>
            </tbody>
          </table>
        </div>
        <div v-if="$slots.footer" ref="footer" class="table-core-footer-wrapper" :style="totalsStyle" v-bind="footerWrapperAttrs">
          <table :style="tableStyle">
            <colgroup>
              <col v-for="column in rendered" :key="column.key" :style="{ width: `${columnWidth(column)}px` }" />
              <col v-if="sizing.filler" :style="{ width: sizing.filler + 'px' }" />
            </colgroup>
            <tfoot>
              <slot name="footer" :matching-count="matchingCount" :columns="rendered" :cell-style="totalCellStyle" />
            </tfoot>
          </table>
        </div>
      </div>
    </div>
    <slot v-if="loading && !rows.length" name="loading">
      <AppLoading class="table-loading" variant="table-skeleton" />
    </slot>
    <slot v-else name="overlay">
      <slot v-if="kind === 'list' && !rows.length" name="empty">
        <AppEmpty variant="table" class="query-empty" />
      </slot>
    </slot>
    <Teleport v-if="managed" :to="overlayTarget ?? hostDocument.body">
      <div v-if="reorder.draggingKey.value" class="column-drag-ghost"
        :style="{ left: reorder.dragGhostLeft.value+'px', top: reorder.dragGhostTop.value+'px' }">
        {{ reorder.draggingTitle.value }}
      </div>
      <ColumnSettingsDialog :open="settingsOpen" :columns="draft" title="列设置"
        :dialog-test-id="`${testId}-settings-dialog`" :ok-test-id="`${testId}-settings-ok`"
        @reset="resetSettings" @cancel="settingsOpen = false" @confirm="confirmSettings" />
      <ColumnFilterPopover :open="filterDialogOpen" :operators="tableFilterOperators"
        :title="activeFilterColumn?.title" :left="filterPopoverLeft" :top="filterPopoverTop"
        :test-id="`${testId}-filter`" v-model:operator="activeFilterOperator" v-model:value="activeFilterValue"
        @apply="applyColumnFilter" @clear="clearColumnFilter" @close="filterDialogOpen = false" />
    </Teleport>
  </TableCoreFrame>
</template>

<script setup lang="ts">
import { computed, inject, onBeforeUnmount, ref, shallowRef, useSlots, watch, type CSSProperties, type Ref } from "vue";
import AppEmpty from "../ui/AppEmpty.vue";
import AppLoading from "../ui/AppLoading.vue";
import { columnText, columnType, numericType, type ColumnValueType } from "./columnValue";
import TableCoreFrame from "./TableCoreFrame.vue";
import TableCoreHeaderCell from "./TableCoreHeaderCell.vue";

import ColumnFilterPopover from "./ColumnFilterPopover.vue";
import ColumnSettingsDialog from "./ColumnSettingsDialog.vue";
import { useColumnFilters, tableFilterOperators } from "./useColumnFilters";
import { columnWidths, type ColumnWidth } from "./columnWidths";
import { useTableLayout, type LayoutColumn } from "./useTableLayout";

type ClassValue = string | string[] | Record<string, boolean> | Array<string | Record<string, boolean>>;

export interface TableCoreColumn extends ColumnWidth {
  key: string;
  title: string;
  minWidth?: number;
  /** Space reserved for the header label and its controls even in a restored layout. */
  headerMinWidth?: number;
  valueType?: ColumnValueType;
  align?: "left" | "center" | "right";
  fixed?: "" | "left" | "right";
  auxiliary?: boolean;
  visible?: boolean;
  visibilityLocked?: boolean;
  configurable?: boolean;
  filterable?: boolean;
  resizable?: boolean;
  filterActive?: boolean;
  bulkFillable?: boolean;
  bulkFillActive?: boolean;
  dragging?: boolean;
  dragOver?: boolean;
  dragTestId?: string;
  filterTestId?: string;
  bulkFillTestId?: string;
  resizeTestId?: string;
  headerClass?: ClassValue;
  cellClass?: ClassValue;
}

type Row = any;

const props = withDefaults(defineProps<{
  kind?: "list" | "entry";
  testId: string;
  loading?: boolean;
  tableLabel?: string;
  fillWidth?: boolean;
  fillLast?: boolean;
  fillColumn?: string;
  showTools?: boolean;
  padRows?: boolean;
  externalSettings?: () => void;
  settingsId?: string;
  wholeBlankRows?: boolean;
  overlayTarget?: HTMLElement;
  layoutKey?: string;
  legacyLayoutKey?: string;
  legacyHiddenKey?: string;
  filterScope?: string;
  serverFilters?: boolean;
  filterSnapshot?: string;
  filterValue?: (row: Row, column: TableCoreColumn, index: number) => unknown;
  frameClass?: string;
  innerClass?: string;
  tableClass?: string;
  headerWrapperClass?: string;
  bodyWrapperClass?: string;
  footerWrapperAttrs?: Record<string, unknown>;
  headerRowClass?: string;
  rowClass?: ClassValue | ((row: Row, rowIndex: number) => ClassValue);
  rowKey?: (row: Row, rowIndex: number) => string | number;
  rowVisible?: (row: Row, rowIndex: number) => boolean;
  rowAttrs?: (row: Row, rowIndex: number) => Record<string, unknown>;
  rowDraggable?: boolean | ((row: Row, rowIndex: number) => boolean);
  cellAttrs?: (row: Row, column: TableCoreColumn, rowIndex: number) => Record<string, unknown>;
  cellTitle?: (row: Row, column: TableCoreColumn, rowIndex: number) => string | undefined;
  columns: TableCoreColumn[];
  rows: Row[];
  minWidth?: number;
  maxResizeWidth?: number;
}>(), {
  showTools: true,
  padRows: true,
  kind: "list",
  minWidth: 960,
  maxResizeWidth: 9999
});

const emit = defineEmits<{
  filtersChanged: [snapshot: string];
  columnDragStart: [column: TableCoreColumn, event: MouseEvent];
  columnFilter: [column: TableCoreColumn, event: MouseEvent];
  columnBulkFill: [column: TableCoreColumn, event: MouseEvent];
  columnResizeEnd: [payload: { column: TableCoreColumn; width: number }];
  rowContextmenu: [row: Row, rowIndex: number, event: MouseEvent];
  rowDragstart: [row: Row, rowIndex: number, event: DragEvent];
  rowDragover: [row: Row, rowIndex: number, event: DragEvent];
  rowDrop: [row: Row, rowIndex: number, event: DragEvent];
  rowDragend: [row: Row, rowIndex: number, event: DragEvent];
}>();

// Mirror the actual footer height, including grouped totals and wrapped rows.
const viewport = ref<HTMLElement>();
const footer = ref<HTMLElement>();
const footerHeight = ref(0);
watch(footer, (element, _, cleanup) => {
  footerHeight.value = element?.offsetHeight ?? 0;
  if (!element || typeof ResizeObserver === "undefined") return;
  const observer = new ResizeObserver(() => { footerHeight.value = element.offsetHeight; });
  observer.observe(element);
  cleanup(() => observer.disconnect());
});

// Use the body colgroup for the empty canvas too. Measure real content only,
// so extra rows never feed back into the next measurement.
const dataBody = ref<HTMLTableSectionElement>();
const blankRows = ref(0);
const lastBlankHeight = ref(0);
watch([viewport, dataBody, footer], ([root, body, totals], _, cleanup) => {
  if (!root || !body || typeof ResizeObserver === "undefined") return;
  const head = root.querySelector(".table-core-header-wrapper");
  const observer = new ResizeObserver(() => {
    const rowHeight = parseFloat(getComputedStyle(body).getPropertyValue("--table-core-row-height"));
    const free = root.clientHeight - (head?.getBoundingClientRect().height ?? 0)
      - body.getBoundingClientRect().height - (totals?.offsetHeight ?? 0);
    blankRows.value = props.padRows && rowHeight > 0 ? Math.max(0, (props.wholeBlankRows ? Math.floor : Math.ceil)(Math.floor(free) / rowHeight)) : 0;
    lastBlankHeight.value = props.wholeBlankRows ? rowHeight : blankRows.value ? Math.floor(free) - (blankRows.value - 1) * rowHeight : 0;
  });
  for (const element of [root, head, body, totals]) if (element) observer.observe(element);
  cleanup(() => observer.disconnect());
});

// Never present a truncated total as a different number at the scrolling edge.
// Keep the cell's grid and accessible text intact, including across column changes.
watch([footer, viewport], ([element, root], _, cleanup) => {
  if (!element || !root || typeof IntersectionObserver === "undefined") return;
  const visibility = new IntersectionObserver(entries => {
    for (const entry of entries) {
      const partial = entry.isIntersecting && entry.intersectionRect.width + 0.5 < entry.boundingClientRect.width;
      entry.target.toggleAttribute("data-clipped-total", partial);
    }
  }, { root, threshold: [0, 1] });
  const observeCells = () => {
    visibility.disconnect();
    element.querySelectorAll("tfoot td:not([colspan])").forEach(cell => visibility.observe(cell));
  };
  observeCells();
  const changes = new MutationObserver(observeCells);
  changes.observe(element, { childList: true, subtree: true });
  cleanup(() => { changes.disconnect(); visibility.disconnect(); });
}, { flush: "post" });

const resizingColumn = ref<TableCoreColumn | null>(null);
const hostDocument = inject<Document>("erp-table-document", document);
const hostWindow = hostDocument.defaultView ?? window;
const managed = !useSlots()["header-cell"];
const moduleKey = inject<Ref<string> | null>("erp-table-layout-page", null);
const layout = useTableLayout(
  () => managed ? [moduleKey?.value, props.layoutKey || props.testId].join("/") : "external",
  () => managed ? props.columns : [],
  () => props.legacyLayoutKey ? [moduleKey?.value, props.legacyLayoutKey].join("/") : "",
  () => props.legacyHiddenKey
);
const { reorder } = layout;
const rendered = computed(() => managed ? layout.columns.value.filter(c => c.visible) : props.columns);
const {
  columnFilters, filterDialogOpen, activeFilterOperator, activeFilterColumn, activeFilterValue,
  filterPopoverLeft, filterPopoverTop, openColumnFilter, applyColumnFilter, clearColumnFilter,
  rowMatchesFilters, isFilterActive
} = useColumnFilters<TableCoreColumn>((row, index, key) => {
  const column = props.columns.find(c => c.key === key);
  if (!column) return "";
  const data = row as Row;
  const value = props.filterValue ? props.filterValue(data, column, index)
    : numericType(columnType(column)) ? data[key] ?? props.cellTitle?.(data, column, index)
    : cellTitle(data, column, index) ?? data[key];
  return value === "-" || value === "—" ? "" : String(value ?? "");
});
watch(() => props.filterSnapshot, snapshot => {
  if (!props.serverFilters) return;
  const next = JSON.parse(snapshot || "{}");
  for (const key of Object.keys(columnFilters)) delete columnFilters[key];
  Object.assign(columnFilters, next);
}, { immediate: true });
watch(columnFilters, () => {
  if (!props.serverFilters) return;
  const snapshot = JSON.stringify(columnFilters);
  if (snapshot !== (props.filterSnapshot || "{}")) emit("filtersChanged", snapshot);
}, { deep: true });
const activeCount = computed(() => Object.keys(columnFilters).length);
// A live filter must allow finishing a value, including Chinese IME composition.
const editingRow = shallowRef<Row>(null);
function rowDisplayed(row: Row, index: number) {
  return rowVisible(row, index) || (managed && row === editingRow.value);
}
const matchingCount = computed(() => props.rows.filter(rowDisplayed).length);
const settingsOpen = ref(false);
const draft = ref<LayoutColumn[]>([]);
function openSettings() {
  draft.value = layout.columns.value.map(c => ({ ...c }));
  settingsOpen.value = true;
}
function resetSettings() {
  layout.reset();
  clearFilters();
  settingsOpen.value = false;
}
function confirmSettings() {
  layout.persist(draft.value);
  settingsOpen.value = false;
}
function clearFilters() {
  for (const key of Object.keys(columnFilters)) delete columnFilters[key];
  filterDialogOpen.value = false;
}
watch(layout.storageKey, () => {
  clearFilters();
  editingRow.value = null;
  settingsOpen.value = false;
  reorder.reset();
  cancelResize();
});
watch(() => rendered.value.map(c => c.key), keys => {
  for (const key of Object.keys(columnFilters)) if (!keys.includes(key)) delete columnFilters[key];
});
function beginDrag(column: TableCoreColumn, event: MouseEvent) {
  if (managed) {
    const item = layout.columns.value.find(c => c.key === column.key);
    if (item) reorder.start(item, event);
  } else emit("columnDragStart", column, event);
}
function openFilter(column: TableCoreColumn, event: MouseEvent) {
  if (managed) openColumnFilter(column, event);
  else emit("columnFilter", column, event);
}
defineExpose({ openSettings, clearFilters, rowVisible, rendered, activeCount, storageKey: layout.storageKey });
const resizeStartX = ref(0);
const resizeStartWidth = ref(0);
const latestResizeWidth = ref(0);

// The gear is outside the measured viewport.
const availableWidth = ref(0);
const fillsViewport = computed(() => props.fillLast || !!props.fillColumn || props.fillWidth);
watch([viewport, fillsViewport], ([element, enabled], _, cleanup) => {
  if (!element || !enabled || typeof ResizeObserver === "undefined") return;
  const sync = () => {
    if (element.clientWidth > 0) availableWidth.value = element.clientWidth;
  };
  sync();
  const observer = new ResizeObserver(sync);
  observer.observe(element);
  cleanup(() => observer.disconnect());
});
// A vertically scrollable totals region establishes its own sticky containing block.
// Match its scrollport to the body so pinned group labels stay under the same columns.
const totalsStyle = computed<CSSProperties | undefined>(() => props.fillLast && availableWidth.value
  ? { left: 0, width: availableWidth.value + "px", overflowX: "hidden" } : undefined);
function syncTotals() {
  if (totalsStyle.value && footer.value && viewport.value) footer.value.scrollLeft = viewport.value.scrollLeft;
}
watch([availableWidth, footer], syncTotals, { flush: "post" });

const sizing = computed(() => columnWidths(
  rendered.value,
  fillsViewport.value ? availableWidth.value : managed ? 0 : props.minWidth,
  props.fillColumn, Boolean(props.fillLast || props.fillWidth),
  resizingColumn.value ? { key: resizingColumn.value.key, width: latestResizeWidth.value } : undefined
));
const tableStyle = computed(() => ({ width: sizing.value.total + "px", minWidth: "0" }));

onBeforeUnmount(cancelResize);

function columnWidth(column: TableCoreColumn) {
  return sizing.value.widths.get(column.key)!;
}

function displayCell(row: Row, column: TableCoreColumn) {
  return columnText(row?.[column.key], columnType(column));
}

function valueClass(column: TableCoreColumn) {
  const type = columnType(column);
  return numericType(type) ? "col--align-right col--numeric" :
    ["col--align-" + (column.align || "left"), { "col--date": type === "date" || type === "datetime" }];
}

function headerCellClass(column: TableCoreColumn) {
  return [
    column.headerClass,
    valueClass(column),
    { "col--fixed": column.fixed, "col--left": column.fixed === "left", "col--right": column.fixed === "right" }
  ];
}

function bodyCellClass(column: TableCoreColumn) {
  return [
    column.cellClass,
    valueClass(column),
    { "col--fixed": column.fixed, "col--left": column.fixed === "left", "col--right": column.fixed === "right" }
  ];
}

function cellStyle(column: TableCoreColumn) {
  const width = `${columnWidth(column)}px`;
  const fixedStyle = fixedCellStyle(column);
  return { width, minWidth: width, maxWidth: width, ...fixedStyle };
}

// Totals are provided by the caller and share our width and fixed offsets.
function totalCellStyle(column: TableCoreColumn): CSSProperties {
  const style = cellStyle(column);
  return numericType(columnType(column))
    ? { ...style, textAlign: "right", fontVariantNumeric: "tabular-nums", paddingRight: "9px" }
    : style;
}

function fixedCellStyle(column: TableCoreColumn): CSSProperties {
  if (column.fixed === "left") {
    return {
      position: "sticky",
      left: `${fixedOffsetLeft(column)}px`,
      zIndex: 3
    };
  }
  if (column.fixed === "right") {
    return {
      position: "sticky",
      right: `${fixedOffsetRight(column)}px`,
      zIndex: 3
    };
  }
  return {};
}

function fixedOffsetLeft(column: TableCoreColumn) {
  let offset = 0;
  for (const current of rendered.value) {
    if (current.key === column.key) {
      return offset;
    }
    if (current.fixed === "left") {
      offset += columnWidth(current);
    }
  }
  return offset;
}

function fixedOffsetRight(column: TableCoreColumn) {
  let offset = 0;
  for (let index = rendered.value.length - 1; index >= 0; index -= 1) {
    const current = rendered.value[index];
    if (!current) {
      continue;
    }
    if (current.key === column.key) {
      return offset;
    }
    if (current.fixed === "right") {
      offset += columnWidth(current);
    }
  }
  return offset;
}

function rowKey(row: Row, rowIndex: number) {
  return props.rowKey?.(row, rowIndex) ?? rowIndex;
}

function rowVisible(row: Row, rowIndex: number) {
  return (props.rowVisible?.(row, rowIndex) ?? true) && (props.serverFilters || !managed || !activeCount.value || rowMatchesFilters(row, rowIndex));
}

function rowAttrs(row: Row, rowIndex: number) {
  return props.rowAttrs?.(row, rowIndex) ?? {};
}

function rowClass(row: Row, rowIndex: number) {
  return typeof props.rowClass === "function" ? props.rowClass(row, rowIndex) : props.rowClass;
}

function rowDraggable(row: Row, rowIndex: number) {
  return typeof props.rowDraggable === "function" ? props.rowDraggable(row, rowIndex) : Boolean(props.rowDraggable);
}

function cellAttrs(row: Row, column: TableCoreColumn, rowIndex: number) {
  return props.cellAttrs?.(row, column, rowIndex) ?? {};
}

function cellTitle(row: Row, column: TableCoreColumn, rowIndex: number) {
  return props.cellTitle?.(row, column, rowIndex) ?? (column.valueType ? displayCell(row, column) : undefined);
}

function startColumnResize(column: TableCoreColumn, event: MouseEvent) {
  if (column.resizable === false) {
    return;
  }
  resizeStartX.value = event.clientX;
  resizeStartWidth.value = columnWidth(column);
  latestResizeWidth.value = resizeStartWidth.value;
  resizingColumn.value = column;
  hostWindow.addEventListener("mousemove", trackColumnResize);
  hostWindow.addEventListener("blur", cancelResize);
  hostWindow.addEventListener("mouseup", finishColumnResize, { once: true });
}

function trackColumnResize(event: MouseEvent) {
  const column = resizingColumn.value;
  if (!column) {
    return;
  }
  const width = Math.max(
    column.minWidth ?? 64,
    Math.min(props.maxResizeWidth, Math.round(resizeStartWidth.value + event.clientX - resizeStartX.value))
  );
  if (width === latestResizeWidth.value) return;
  latestResizeWidth.value = width;
}

function finishColumnResize() {
  const column = resizingColumn.value;
  cancelResize();
  if (column && latestResizeWidth.value !== resizeStartWidth.value) {
    if (managed) {
      layout.persist(layout.columns.value.map(c => c.key === column.key ? { ...c, width: latestResizeWidth.value, manualWidth: true } : c));
    } else emit("columnResizeEnd", { column, width: latestResizeWidth.value });
  }
}

function cancelResize() {
  hostWindow.removeEventListener("mousemove", trackColumnResize);
  hostWindow.removeEventListener("mouseup", finishColumnResize);
  hostWindow.removeEventListener("blur", cancelResize);
  resizingColumn.value = null;
}
</script>
