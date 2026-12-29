<template>
  <TableCore fill-last
    ref="table"
    kind="entry"
    test-id="production-plan-entry-table-core"
    frame-class="entry-table production-plan-entry-table"
    table-class="entry-native-table"
    layout-key="bld:production-plan-entry-columns:v2"
    :columns="planEntryColumns"
    :filter-value="planEntryColumnValue"
    :rows="lines"
    :min-width="1700"
    :row-key="planRowKey"
    :row-attrs="planRowAttrs"
    :cell-attrs="planCellAttrs"
    :row-draggable="false"
  >
    <template #cell="{ row: line, column, rowIndex }">
      <span v-if="column.key === 'rowNo'" class="entry-row-no">
        <span class="entry-row-no__value">{{ rowIndex + 1 }}</span>
        <span class="entry-row-no__quick-actions">
          <button
            type="button"
            :disabled="!isDraft"
            :data-testid="`production-plan-insert-line-${rowIndex + 1}`"
            data-action="add" title="在下方新增型号"
            @click.stop="insertLineAfter(rowIndex)"
          >+</button>
          <button
            type="button"
            :disabled="!isDraft"
            :data-testid="`production-plan-remove-line-${rowIndex + 1}`"
            data-action="remove" title="删除本行"
            @click.stop="emit('removeLine', rowIndex)"
          >-</button>
        </span>
      </span>
      <span v-else-if="column.key === 'source'">
        <button v-if="sales && isDraft" :disabled="!canSales" :title="canSales ? undefined : '需要销售订单查看权限'" type="button" @click="emit('pickSource',rowIndex)">选销售行</button>
        <template v-if="canSales">{{ line.sourceSalesOrderNo }} {{ line.sourceLine ? '第'+line.sourceLine+'行' : '' }}
        {{ line.allocatableQty ? '可分配 '+line.allocatableQty : '' }}</template>
      </span>
      <template v-else-if="column.key === 'priority' && watchLines(line.lineNo??rowIndex+1).length">
        {{line.priority}}
        <button v-for="item in watchLines(line.lineNo??rowIndex+1)" :key="item.planLineId"
          class="watch-chip" data-testid="watch-line" type="button" :aria-pressed="item.watching"
          :disabled="co?.pending.value" @click.stop="co?.toggle(item)">{{stateName(item)}}</button>
      </template>
      <input v-else-if="column.key === 'priority'" v-model.number="line.priority" type="number" step="1"
        :disabled="!isDraft" @input="emit('markDirty')" />
      <span v-else-if="column.key === 'productCode' && !isDraft" class="entry-cell-value">{{ line.productCode || '—' }}</span>
      <span v-else-if="column.key === 'productCode'" class="master-selector in-cell">
        <input
          v-model.trim="line.productCode"
          :disabled="!isDraft || sales"
          :data-testid="`production-plan-product-code-${rowIndex + 1}`"
          :data-entry-selector="`production-plan-${line.localId}`"
          placeholder="输入编码或名称"
          autocomplete="off"
          @focus="emit('searchProductOptions', line.productCode, rowIndex)"
          @input="emit('handleProductInput', line.productCode, rowIndex)"
          @keydown="emit('handleProductKeydown', $event, rowIndex)"
          @blur="emit('closeProductLookupLater')"
        />
        <button
          class="master-selector__open"
          type="button"
          :disabled="!isDraft || sales"
          :data-testid="`production-plan-select-product-${rowIndex + 1}`"
          title="整列表选择"
          aria-label="整列表选择"
          @mousedown.prevent
          @click="emit('openProductSelector', rowIndex)"
        >…</button>
        <span
          v-if="activeProductLookupIndex === rowIndex"
          class="master-selector__menu master-selector__menu--product"
          :data-testid="`production-plan-product-suggestions-${rowIndex + 1}`"
        >
          <button
            v-for="(option, optionIndex) in productOptions"
            :key="option.id || option.code"
            type="button"
            :class="{ selected: productLookupCursor === optionIndex }"
            :data-testid="`production-plan-product-option-${rowIndex + 1}-${optionIndex + 1}`"
            @mousedown.prevent="emit('selectProductOption', option, rowIndex)"
          >
            <strong :title="option.code">{{ option.code }}</strong>
            <span :title="option.name">{{ option.name }}</span>
            <span :title="option.spec">{{ option.spec || "—" }}</span>
          </button>
          <em v-if="productLookupMessage">{{ productLookupMessage }}</em>
          <em v-if="productOptions.length === 0">没有匹配的自制或委外母件</em>
        </span>
      </span>
      <span v-else-if="isStockColumn(column.key)" class="entry-cell-value number-text">{{ stocks?.text(line, column.key) }}</span>
      <span v-else-if="column.key === 'productName'" class="entry-cell-value">{{ line.productName }}</span>
      <span v-else-if="column.key === 'spec'" class="entry-cell-value">{{ line.spec }}</span>
      <span v-else-if="column.key === 'bomCode'" class="entry-cell-value">{{ line.bomCode }}</span>
      <span v-else-if="column.key === 'bomVersionNo'" class="entry-cell-value">{{ line.bomVersionNo }}</span>
      <span v-else-if="column.key === 'unit'" class="entry-cell-value">{{ line.unit }}</span>
      <input
        v-else-if="column.key === 'warehouseCode'"
        v-model.trim="line.warehouseCode"
        :disabled="!isDraft"
        :data-testid="`production-plan-warehouse-code-${rowIndex + 1}`"
        placeholder="取母件默认仓库"
        @input="emit('markDirty')"
      />
      <input
        v-else-if="column.key === 'departmentCode'"
        v-model.trim="line.departmentCode"
        :disabled="!isDraft"
        :data-testid="`production-plan-department-code-${rowIndex + 1}`"
        placeholder="取默认生产车间"
        @input="emit('markDirty')"
      />
      <input
        v-else-if="column.key === 'qty'"
        v-model="line.qty"
        :disabled="!isDraft"
        :data-testid="`production-plan-qty-${rowIndex + 1}`"
        type="text" inputmode="decimal" maxlength="19"
        @input="emit('markDirty')"
      />
      <BillDate
        v-else-if="column.key === 'planDeliveryDate'"
        v-model="line.planDeliveryDate"
        :disabled="!isDraft"
        :data-testid="`production-plan-delivery-date-${rowIndex + 1}`"
        @input="emit('markDirty')"
      />
      <input
        v-else-if="column.key === 'lineRemark'"
        v-model="line.lineRemark"
        :disabled="!isDraft"
        :data-testid="`production-plan-line-remark-${rowIndex + 1}`"
        @input="emit('markDirty')"
      />
      <span v-else-if="column.key === 'inProgressQty'" class="entry-cell-value number-text">{{ line.inProgressQty }}</span>

    </template>
  </TableCore>
</template>

<script setup lang="ts">
import { stockColumns, isStockColumn, lineStockPreview } from "../modules/documents/useLineStockPreview";
import BillDate from "./BillDate.vue";
import {inject as injectCo} from "vue";
import {collaborationKey,stateName} from "../modules/collaboration/collaboration";
const co=injectCo(collaborationKey,null);
import { computed } from "vue";
import type { MasterOption } from "./entry-table/types";
import { insertAndFocusEntryRow } from "./entry-table/entryFocus";
import { nextTick } from "vue";
import { useEntryGrid } from "./entry-table/useEntryTableColumns";
import { entryColumnTestIds } from "./entry-table/useEntryTableTestIds";
import TableCore, { type TableCoreColumn } from "./table/TableCore.vue";

export interface ProductionPlanEntryLine {
  sourceSalesOrderId?: string;
  sourceSalesOrderLineId?: string;
  sourceSalesOrderNo?: string;
  sourceLine?: number;
  allocatableQty?: string;
  priority?: number;
  localId: string;
  id?: string;
  lineNo?: number;
  productId: string;
  productCode: string;
  productName: string;
  spec: string;
  bomCode: string;
  bomVersionNo: string;
  bomId: string;
  bomRevision: string;
  unit: string;
  warehouseCode: string;
  departmentCode: string;
  qty: string;
  planDeliveryDate: string;
  inProgressQty: string;
  assignedQty: string;
  remainingQty: string;
  expandMultilevelTasks: boolean;
  generatePurchaseRequisition: boolean;
  lineRemark: string;
}

const stocks = lineStockPreview();
const props = defineProps<{
  sales?: boolean;
  canSales?: boolean;
  lines: ProductionPlanEntryLine[];
  isDraft: boolean;
  productOptions: MasterOption[];
  activeProductLookupIndex: number | null;
  productLookupCursor: number;
  productLookupMessage?: string;
}>();

const emit = defineEmits<{
  pickSource: [index: number];
  markDirty: [];
  appendLine: [];
  insertLineAfter: [index: number];
  removeLine: [index: number];
  openProductSelector: [index: number];
  searchProductOptions: [keyword: string, index: number];
  handleProductInput: [keyword: string, index: number];
  handleProductKeydown: [event: KeyboardEvent, index: number];
  closeProductLookupLater: [];
  selectProductOption: [option: MasterOption, index: number];
}>();

const table = useEntryGrid(() => props.lines);
const lines = computed(() => props.lines);
const isDraft = computed(() => props.isDraft);


function revealBlank() {
  if (table.value?.activeCount) table.value.clearFilters();
  void nextTick(() => table.value?.$el.querySelector("tbody tr:last-child input:enabled")?.focus());
}
defineExpose({ revealBlank, filtered: () => Boolean(table.value?.activeCount) });
function insertLineAfter(index: number) {
  void insertAndFocusEntryRow(table.value, props.lines, index + 1, () => emit("insertLineAfter", index));
}

const defaultPlanEntryColumns: TableCoreColumn[] = [
  { key: "rowNo", title: "序号", width: 48, minWidth: 48, fixed: "left", align: "center", resizable: false, visible: true, configurable: false, headerClass: "entry-row-no-cell entry-frozen-cell", cellClass: "entry-row-no-cell entry-frozen-cell" },
  { key: "productCode", title: "物料编码", width: 220, minWidth: 180, visible: true },
  { key: "productName", title: "物料名称", width: 170, minWidth: 96, visible: true },
  { key: "spec", title: "规格型号", width: 150, minWidth: 96, visible: true },
  { key: "bomCode", title: "BOM", width: 136, minWidth: 96, visible: true },
  { key: "bomVersionNo", title: "BOM版本", width: 104, minWidth: 84, visible: true },
  { key: "unit", title: "单位", width: 80, minWidth: 64, visible: true },
  { key: "warehouseCode", title: "完工仓库", width: 140, minWidth: 110, visible: true },
  ...stockColumns,
  { key: "departmentCode", title: "生产车间", width: 140, minWidth: 110, visible: true },
  { key: "qty", title: "数量", width: 104, minWidth: 84, align: "right", visible: true, headerClass: "entry-number-cell", cellClass: "entry-number-cell" },
  { key: "planDeliveryDate", title: "预计交期", width: 124, minWidth: 96, visible: true },
  { key: "source", title: "销售来源", width: 260, minWidth: 160, visible: true },
  { key: "priority", title: "参考优先级（试算按交期排队）", width: 238, minWidth: 72, visible: true },
  { key: "lineRemark", title: "行备注", width: 180, minWidth: 120, visible: true },
  { key: "inProgressQty", title: "在制未完工", width: 120, minWidth: 96, align: "right", visible: true, headerClass: "entry-number-cell", cellClass: "entry-number-cell" },
];
const planEntryColumns = defaultPlanEntryColumns.map(column => ({
  ...column, ...entryColumnTestIds("production-plan", column.key)
}));

function planRowKey(line: ProductionPlanEntryLine) {
  return line.localId;
}

function planRowAttrs(_line: ProductionPlanEntryLine, index: number) {
  return {
    "data-testid": "production-plan-entry-row",
    "data-line-no": _line.lineNo??index + 1,
    "data-ready-focus": co?.focused.value===(_line.lineNo??index+1)
  };
}

function planCellAttrs(_line: ProductionPlanEntryLine, column: TableCoreColumn) {
  return {
    class: {
      "entry-row-no-cell": column.key === "rowNo",
      "entry-frozen-cell": column.key === "rowNo"
    }
  };
}

function planEntryColumnValue(line: ProductionPlanEntryLine, { key }: TableCoreColumn, rowIndex: number) {
  if (isStockColumn(key)) return stocks?.text(line, key) ?? "";
  const values: Record<string, string> = {
    rowNo: String(rowIndex + 1),
    source: props.canSales ? line.sourceSalesOrderNo ?? "" : "", priority: String(line.priority ?? 0),
    productCode: line.productCode,
    productName: line.productName,
    spec: line.spec,
    bomCode: line.bomCode,
    bomVersionNo: line.bomVersionNo,
    unit: line.unit,
    warehouseCode: line.warehouseCode,
    departmentCode: line.departmentCode,
    qty: String(line.qty ?? ""),
    planDeliveryDate: line.planDeliveryDate,
    lineRemark: line.lineRemark,
    inProgressQty: line.inProgressQty,
    expandMultilevelTasks: line.expandMultilevelTasks ? "是" : "否",
    generatePurchaseRequisition: line.generatePurchaseRequisition ? "是" : "否"
  };
  return values[key] ?? "";
}
function watchLines(no:number){
  return !props.isDraft && co?.canWatch.value ? co.lines.value.filter(l=>l.lineNo===no && (l.eligible||l.watching)):[];
}
</script>

<style scoped>
:deep(.production-plan-entry-table .master-selector__menu em) {
  display: block;
  padding: 7px;
  color: #526579;
  font-size: 12px;
  font-style: normal;
}

.entry-checkbox {
  display: grid;
  width: 100%;
  height: 100%;
  place-items: center;
}

.entry-checkbox input {
  width: 16px;
  height: 16px;
  margin: 0;
}
</style>
