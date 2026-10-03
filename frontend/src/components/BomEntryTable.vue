<template>
  <div class="entry-tools">
    <button type="button" data-testid="bom-entry-column-settings" @click="columnDialogOpen = true">列设置</button>
  </div>
  <TableCore
    kind="entry"
    test-id="bom-entry-table-core"
    frame-class="entry-table bom-entry-table"
    table-class="entry-native-table"
    :columns="bomEntryCoreColumns"
    :rows="lines"
    :min-width="1280"
    :max-resize-width="420"
    :row-visible="rowMatchesFilters"
    :row-attrs="bomRowAttrs"
    :cell-attrs="bomCellAttrs"
    :row-draggable="false"
    @column-drag-start="startBomColumnMouseDrag"
    @column-resize="resizeBomColumn"
    @column-resize-end="finishBomColumnResize"
  >
    <template #header-cell="{ column, startResize }">
      <TableCoreHeaderCell
        :title="column.title"
        :column-key="column.key"
        :test-id="`bom-column-drag-${column.key}`"
        :filter-test-id="`bom-column-filter-${column.key}`"
        :resize-test-id="`bom-column-resize-${column.key}`"
        :filterable="column.key !== 'rowNo'"
        :filter-active="isFilterActive(column.key)"
        :resizable="column.resizable !== false"
        :dragging="Boolean(column.dragging)"
        :drag-over="Boolean(column.dragOver)"
        @drag-start="startBomColumnMouseDrag(column, $event)"
        @filter="openBomColumnFilter(column, $event)"
        @resize-start="startResize(column, $event)"
      />
    </template>
    <template #cell="{ row: line, column, rowIndex }">
      <span v-if="column.key === 'rowNo'" class="entry-row-no">
        <span class="entry-row-no__value">{{ rowIndex + 1 }}</span>
        <span class="entry-row-no__quick-actions">
          <button
            type="button"
            :disabled="!isDraft"
            :data-testid="`bom-line-insert-${rowIndex + 1}`"
            title="在下方新增子件"
            @click.stop="emit('insertLineAfter', rowIndex)"
          >+</button>
          <button
            type="button"
            :disabled="!isDraft || lines.length <= 1"
            :data-testid="`bom-line-delete-${rowIndex + 1}`"
            title="删除本行"
            @click.stop="emit('removeLine', rowIndex)"
          >-</button>
        </span>
      </span>
      <span v-else-if="column.key === 'materialCode'" class="master-selector in-cell">
        <input
          v-model.trim="line.materialCode"
          :disabled="!isDraft"
          :data-testid="`bom-line-material-${rowIndex + 1}`"
          @focus="openMaterialLookup(rowIndex)"
          @input="handleMaterialInput(line, rowIndex)"
          @keydown.down.prevent="moveMaterialLookup(1)"
          @keydown.up.prevent="moveMaterialLookup(-1)"
          @keydown.enter.prevent="confirmMaterialLookup(line, rowIndex)"
          @blur="closeMaterialLookupLater"
        />
        <button
          class="master-selector__open"
          type="button"
          :disabled="!isDraft"
          :data-testid="`bom-line-material-${rowIndex + 1}-open-selector`"
          title="整列表选择"
          aria-label="整列表选择"
          @mousedown.prevent
          @click="emit('openMaterialSelector', rowIndex, line.materialCode)"
        >...</button>
        <span v-if="activeMaterialLookupIndex === rowIndex" class="master-selector__menu">
          <button
            v-for="(option, optionIndex) in filteredMaterialOptions(line.materialCode)"
            :key="option.code"
            type="button"
            :class="{ selected: optionIndex === materialLookupCursor }"
            @mousedown.prevent="selectLineMaterial(line, option)"
          >
            <strong>{{ option.code }}</strong>
            <span>{{ option.name }}</span>
          </button>
          <em v-if="materialLookupMessage">{{ materialLookupMessage }}</em>
          <em v-if="filteredMaterialOptions(line.materialCode).length === 0">没有匹配物料</em>
        </span>
      </span>
      <span v-else-if="column.key === 'materialName'" class="entry-cell-value">{{ line.materialName }}</span>
      <span v-else-if="column.key === 'spec'" class="entry-cell-value">{{ line.spec }}</span>
      <span v-else-if="column.key === 'unit'" class="entry-cell-value">{{ line.unit }}</span>
      <input v-else-if="column.key === 'productQty'" v-model.number="line.productQty" :disabled="!isDraft" type="number" min="0" step="0.01" @input="updateUnitQty(line)" />
      <input v-else-if="column.key === 'materialQty'" v-model.number="line.materialQty" :disabled="!isDraft" :data-testid="`bom-line-qty-${rowIndex + 1}`" type="number" min="0" step="0.01" @input="updateUnitQty(line)" />
      <input v-else-if="column.key === 'unitQty'" :value="formatUnitQty(line.unitQty)" disabled type="number" min="0" step="0.0001" />
      <select v-else-if="column.key === 'issueMethod'" v-model="line.issueMethod" :disabled="!isDraft" @change="emit('markDirty')">
        <option>按单领料</option>
        <option>倒冲领料</option>
        <option>不领料</option>
      </select>
      <input v-else-if="column.key === 'issueWarehouseCode'" v-model.trim="line.issueWarehouseCode" :disabled="!isDraft" placeholder="默认取物料仓库" @input="emit('markDirty')" />
      <input v-else-if="column.key === 'fixedLossQty'" v-model.number="line.fixedLossQty" :disabled="!isDraft" type="number" min="0" step="0.01" @input="emit('markDirty')" />
      <input v-else-if="column.key === 'lossRate'" v-model.number="line.lossRate" :disabled="!isDraft" type="number" min="0" step="0.01" @input="emit('markDirty')" />
      <input v-else-if="column.key === 'childBomCode'" v-model.trim="line.childBomCode" :disabled="!isDraft" placeholder="可空" @input="emit('markDirty')" />
      <input
        v-else-if="column.key === 'lineRemark'"
        v-model="line.lineRemark"
        :disabled="!isDraft"
        :data-testid="`bom-line-remark-${rowIndex + 1}`"
        @input="emit('markDirty')"
      />
    </template>
  </TableCore>

  <ColumnSettingsDialog
    :open="columnDialogOpen"
    title="列设置"
    :columns="configurableBomEntryColumns"
    dialog-test-id="bom-entry-column-settings-dialog"
    ok-test-id="bom-entry-column-settings-ok"
    @reset="resetBomColumns"
    @confirm="closeColumnSettings"
  />

  <ColumnFilterPopover
    :open="filterDialogOpen && Boolean(activeFilterColumn)"
    :operators="tableFilterOperators"
    :operator="activeFilterOperator"
    :value="activeFilterValue"
    :left="filterPopoverLeft"
    :top="filterPopoverTop"
    test-id="bom-entry-column-filter-dialog"
    @update:operator="activeFilterOperator = $event"
    @update:value="activeFilterValue = $event"
    @apply="applyColumnFilter"
    @clear="clearColumnFilter"
  />

  <div
    v-if="columnReorder.draggingKey.value"
    class="column-drag-ghost"
    :style="{ left: `${columnReorder.dragGhostLeft.value}px`, top: `${columnReorder.dragGhostTop.value}px` }"
    data-testid="bom-entry-column-drag-ghost"
  >
    {{ draggingColumnTitle }}
  </div>
</template>

<script setup lang="ts">
import { fetchProductCandidates, candidateLimitMessage } from "../services/masterCandidateApi";
import { computed, ref } from "vue";
import ColumnFilterPopover from "./table/ColumnFilterPopover.vue";
import ColumnSettingsDialog from "./table/ColumnSettingsDialog.vue";
import TableCore, { type TableCoreColumn } from "./table/TableCore.vue";
import TableCoreHeaderCell from "./table/TableCoreHeaderCell.vue";
import { tableFilterOperators, useColumnFilters } from "./table/useColumnFilters";
import { canReorderColumn, useColumnReorder } from "./table/useColumnReorder";

export interface BomEntryLine {
  localId: string;
  materialCode: string;
  materialName: string;
  spec: string;
  unit: string;
  productQty: number;
  materialQty: number;
  unitQty: number;
  issueMethod: string;
  issueWarehouseCode: string;
  fixedLossQty: number;
  lossRate: number;
  childBomCode: string;
  childBomVersionNo: string;
  lineRemark: string;
}

export interface BomMaterialOption {
  code: string;
  name: string;
  spec: string;
  unit: string;
  defaultWarehouseCode: string;
  isProduce: boolean;
  searchText: string;
}

interface BomEntryColumn extends TableCoreColumn {
  visible: boolean;
  configurable?: boolean;
}

const props = defineProps<{
  lines: BomEntryLine[];
  isDraft: boolean;
}>();

const emit = defineEmits<{
  markDirty: [];
  insertLineAfter: [index: number];
  removeLine: [index: number];
  openMaterialSelector: [index: number, keyword: string];
}>();

const activeMaterialLookupIndex = ref<number | null>(null);
const materialLookupCursor = ref(0);
const materialLookupOptions = ref<BomMaterialOption[]>([]);
const materialLookupMessage = ref("");
let materialLookupSeq = 0;
const columnDialogOpen = ref(false);
const lines = computed(() => props.lines);
const isDraft = computed(() => props.isDraft);
const bomEntryColumnPreferenceKey = "jdy:bom-entry-columns:v1";
const defaultBomEntryColumns: BomEntryColumn[] = [
  { key: "rowNo", title: "序号", width: 48, minWidth: 48, fixed: "left", align: "center", resizable: false, visible: true, configurable: false, headerClass: "entry-row-no-cell entry-frozen-cell", cellClass: "entry-row-no-cell entry-frozen-cell" },
  { key: "materialCode", title: "子件物料编码", width: 150, minWidth: 96, visible: true },
  { key: "materialName", title: "物料名称", width: 170, minWidth: 96, visible: true },
  { key: "spec", title: "规格型号", width: 150, minWidth: 96, visible: true },
  { key: "unit", title: "单位", width: 76, minWidth: 64, visible: true },
  { key: "productQty", title: "产品产量", width: 104, minWidth: 84, align: "right", visible: true, headerClass: "entry-number-cell", cellClass: "entry-number-cell" },
  { key: "materialQty", title: "材料用量", width: 104, minWidth: 84, align: "right", visible: true, headerClass: "entry-number-cell", cellClass: "entry-number-cell" },
  { key: "unitQty", title: "单位用量", width: 104, minWidth: 84, align: "right", visible: true, headerClass: "entry-number-cell", cellClass: "entry-number-cell" },
  { key: "issueMethod", title: "领料方式", width: 118, minWidth: 96, visible: true },
  { key: "issueWarehouseCode", title: "发料仓库", width: 130, minWidth: 96, visible: true },
  { key: "fixedLossQty", title: "固定损耗", width: 104, minWidth: 84, align: "right", visible: true, headerClass: "entry-number-cell", cellClass: "entry-number-cell" },
  { key: "lossRate", title: "损耗率%", width: 98, minWidth: 80, align: "right", visible: true, headerClass: "entry-number-cell", cellClass: "entry-number-cell" },
  { key: "childBomCode", title: "子件BOM", width: 136, minWidth: 96, visible: true },
  { key: "lineRemark", title: "行备注", width: 180, minWidth: 120, visible: true }
];
const bomEntryColumns = ref<BomEntryColumn[]>(loadBomColumnPreferences());
const visibleBomEntryColumns = computed(() => bomEntryColumns.value.filter((column) => column.visible));
const configurableBomEntryColumns = computed(() => bomEntryColumns.value.filter((column) => column.configurable !== false));
const columnReorder = useColumnReorder<BomEntryColumn>({
  getColumns: () => bomEntryColumns.value,
  setColumns: (nextColumns) => { bomEntryColumns.value = nextColumns; },
  getKey: (column) => column.key,
  getTitle: (column) => column.title,
  normalize: normalizeBomEntryColumns,
  canReorder: (column) => column.configurable !== false && canReorderColumn(column),
  onReorder: persistBomColumnPreferences
});
const bomEntryCoreColumns = computed<TableCoreColumn[]>(() => visibleBomEntryColumns.value.map((column) => ({
  key: column.key,
  title: column.title,
  width: column.width,
  minWidth: column.minWidth,
  align: column.align,
  fixed: column.fixed,
  filterable: column.key !== "rowNo",
  resizable: column.resizable !== false,
  filterActive: isFilterActive(column.key),
  dragging: columnReorder.draggingKey.value === column.key,
  dragOver: columnReorder.dragOverKey.value === column.key,
  dragTestId: `bom-column-drag-${column.key}`,
  filterTestId: `bom-column-filter-${column.key}`,
  resizeTestId: `bom-column-resize-${column.key}`,
  headerClass: column.headerClass,
  cellClass: column.cellClass
})));
const draggingColumnTitle = columnReorder.draggingTitle;
const {
  activeFilterColumn,
  filterDialogOpen,
  activeFilterOperator,
  activeFilterValue,
  filterPopoverLeft,
  filterPopoverTop,
  openColumnFilter,
  applyColumnFilter,
  clearColumnFilter,
  rowMatchesFilters,
  isFilterActive
} = useColumnFilters<BomEntryColumn>(bomEntryColumnValue);

function resizeBomColumn(payload: { column: TableCoreColumn; width: number }) {
  const target = bomEntryColumnByKey(payload.column.key);
  if (target) {
    target.width = Math.max(target.minWidth ?? 64, Math.min(420, payload.width));
  }
}

function finishBomColumnResize(payload: { column: TableCoreColumn; width: number }) {
  resizeBomColumn(payload);
  if (bomEntryColumnByKey(payload.column.key)) {
    persistBomColumnPreferences();
  }
}

function resetBomColumns() {
  localStorage.removeItem(bomEntryColumnPreferenceKey);
  bomEntryColumns.value = normalizeBomEntryColumns(defaultBomEntryColumns.map((column) => ({ ...column })));
}

function closeColumnSettings() {
  persistBomColumnPreferences();
  columnDialogOpen.value = false;
}

function startBomColumnMouseDrag(column: TableCoreColumn, event: MouseEvent) {
  const target = bomEntryColumnByKey(column.key);
  if (target) {
    columnReorder.start(target, event);
  }
}

function openBomColumnFilter(column: TableCoreColumn, event: MouseEvent) {
  const targetColumn = bomEntryColumns.value.find((item) => item.key === column.key);
  if (targetColumn && targetColumn.key !== "rowNo") {
    openColumnFilter(targetColumn, event);
  }
}

function bomRowAttrs(_line: BomEntryLine, index: number) {
  return {
    "data-entry-kind": "bom",
    "data-testid": `bom-entry-row-${index + 1}`
  };
}

function bomCellAttrs(_line: BomEntryLine, column: TableCoreColumn) {
  return {
    class: {
      "entry-row-no-cell": column.key === "rowNo",
      "entry-frozen-cell": column.key === "rowNo"
    }
  };
}

function bomEntryColumnValue(row: unknown, rowIndex: number, key: string) {
  const line = row as BomEntryLine;
  const values: Record<string, string> = {
    rowNo: String(rowIndex + 1),
    materialCode: line.materialCode,
    materialName: line.materialName,
    spec: line.spec,
    unit: line.unit,
    productQty: String(line.productQty ?? ""),
    materialQty: String(line.materialQty ?? ""),
    unitQty: String(line.unitQty ?? ""),
    issueMethod: line.issueMethod,
    issueWarehouseCode: line.issueWarehouseCode,
    fixedLossQty: String(line.fixedLossQty ?? ""),
    lossRate: String(line.lossRate ?? ""),
    childBomCode: line.childBomCode,
    lineRemark: line.lineRemark
  };
  return values[key] ?? "";
}

function bomEntryColumnByKey(key: string) {
  return bomEntryColumns.value.find((column) => column.key === key);
}

function normalizeBomEntryColumns(nextColumns: BomEntryColumn[]) {
  const frozen = nextColumns
    .filter((column) => column.key === "rowNo")
    .map((column) => ({ ...column, fixed: "left" as const, visible: true, configurable: false }));
  const regular = nextColumns
    .filter((column) => column.key !== "rowNo")
    .map((column) => ({ ...column, fixed: "" as const }));
  return [...frozen, ...regular];
}

function loadBomColumnPreferences() {
  const defaults = defaultBomEntryColumns.map((column) => ({ ...column }));
  try {
    const saved = JSON.parse(localStorage.getItem(bomEntryColumnPreferenceKey) || "[]") as Partial<BomEntryColumn>[];
    if (!Array.isArray(saved) || !saved.length) {
      return normalizeBomEntryColumns(defaults);
    }
    const defaultsByKey = new Map(defaults.map((column) => [column.key, column]));
    const restored: BomEntryColumn[] = [];
    saved.forEach((savedColumn) => {
      const key = typeof savedColumn.key === "string" ? savedColumn.key : "";
      const current = defaultsByKey.get(key);
      if (!current || restored.some((column) => column.key === key)) {
        return;
      }
      restored.push({
        ...current,
        width: Number.isFinite(savedColumn.width) ? Number(savedColumn.width) : current.width,
        visible: current.configurable === false ? true : savedColumn.visible !== false
      });
    });
    const restoredKeys = new Set(restored.map((column) => column.key));
    return normalizeBomEntryColumns([
      ...restored,
      ...defaults.filter((column) => !restoredKeys.has(column.key))
    ]);
  } catch {
    return normalizeBomEntryColumns(defaults);
  }
}

function persistBomColumnPreferences() {
  localStorage.setItem(bomEntryColumnPreferenceKey, JSON.stringify(bomEntryColumns.value.map((column) => ({
    key: column.key,
    width: column.width,
    visible: column.configurable === false ? true : column.visible
  }))));
}

function openMaterialLookup(index: number) {
  activeMaterialLookupIndex.value = index;
  materialLookupCursor.value = 0;
  void searchMaterialOptions(index);
}

async function searchMaterialOptions(index: number) {
  const keyword = props.lines[index]?.materialCode ?? "";
  const seq = ++materialLookupSeq;
  materialLookupOptions.value = [];
  materialLookupMessage.value = "正在查询物料…";
  const result = await fetchProductCandidates({ keyword, page: 1, pageSize: 24 }, "inventory");
  if (seq !== materialLookupSeq || activeMaterialLookupIndex.value !== index
    || keyword !== props.lines[index]?.materialCode) return;
  materialLookupMessage.value = result.ok && result.data
    ? candidateLimitMessage(result.data.total, result.data.rows.length) : result.message;
  materialLookupOptions.value = result.ok && result.data ? result.data.rows.map((row) => ({
    code: String(row.code ?? ""), name: String(row.name ?? ""), spec: String(row.spec ?? ""),
    unit: String(row.unit ?? ""), defaultWarehouseCode: String(row.defaultWarehouseCode ?? ""),
    isProduce: row.isProduce === "是", searchText: ""
  })) : [];
  applyExactMaterialMatch(props.lines[index]!, result.ok && result.data?.total === 1);
}

function closeMaterialLookupLater() {
  window.setTimeout(() => {
    activeMaterialLookupIndex.value = null;
  }, 120);
}

function handleMaterialInput(line: BomEntryLine, index: number) {
  openMaterialLookup(index);
  line.materialName = "";
  line.spec = "";
  line.unit = "";
  emit("markDirty");
}

function filteredMaterialOptions(_keyword: string) {
  return materialLookupOptions.value;
}

function moveMaterialLookup(delta: number) {
  const activeIndex = activeMaterialLookupIndex.value;
  if (activeIndex == null) {
    return;
  }
  const options = filteredMaterialOptions(props.lines[activeIndex]?.materialCode ?? "");
  if (!options.length) {
    materialLookupCursor.value = 0;
    return;
  }
  materialLookupCursor.value = (materialLookupCursor.value + delta + options.length) % options.length;
}

function confirmMaterialLookup(line: BomEntryLine, _index: number) {
  const options = filteredMaterialOptions(line.materialCode);
  const selected = options[materialLookupCursor.value] ?? options[0];
  if (selected) {
    selectLineMaterial(line, selected);
  }
}

function selectLineMaterial(line: BomEntryLine, option: BomMaterialOption) {
  line.materialCode = option.code;
  line.materialName = option.name;
  line.spec = option.spec;
  line.unit = option.unit;
  if (!line.issueWarehouseCode && option.defaultWarehouseCode) {
    line.issueWarehouseCode = option.defaultWarehouseCode;
  }
  activeMaterialLookupIndex.value = null;
  emit("markDirty");
}

function applyExactMaterialMatch(line: BomEntryLine, uniqueCandidate: boolean) {
  const normalized = normalizeLookupText(line.materialCode);
  const matches = materialLookupOptions.value.filter((item) => normalizeLookupText(item.name) === normalized);
  const option = materialLookupOptions.value.find((item) => normalizeLookupText(item.code) === normalized)
    ?? (uniqueCandidate && matches.length === 1 ? matches[0] : undefined);
  if (option) {
    line.materialName = option.name;
    line.spec = option.spec;
    line.unit = option.unit;
    if (!line.issueWarehouseCode && option.defaultWarehouseCode) {
      line.issueWarehouseCode = option.defaultWarehouseCode;
    }
  }
}

function normalizeLookupText(value: string) {
  return value.trim().toLowerCase();
}

function updateUnitQty(line: BomEntryLine) {
  const productQty = Number(line.productQty) || 0;
  const materialQty = Number(line.materialQty) || 0;
  line.unitQty = productQty > 0 && materialQty > 0
    ? Number((materialQty / productQty).toFixed(6))
    : 0;
  emit("markDirty");
}

function formatUnitQty(value: number) {
  return Number.isFinite(Number(value)) ? String(value) : "0";
}

</script>
