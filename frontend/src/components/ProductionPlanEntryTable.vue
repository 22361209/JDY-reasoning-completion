<template>
  <TableCore
    ref="table"
    kind="entry"
    test-id="production-plan-entry-table-core"
    frame-class="entry-table production-plan-entry-table"
    table-class="entry-native-table"
    layout-key="jdy:production-plan-entry-columns:v1"
    :columns="planEntryColumns"
    :filter-value="planEntryColumnValue"
    :rows="lines"
    :min-width="1700"
    :max-resize-width="420"
    :row-key="planRowKey"
    :row-attrs="planRowAttrs"
    :cell-attrs="planCellAttrs"
    :row-draggable="false"
  >
    <template #tools>
      <button
        v-if="isDraft"
        type="button"
        class="primary-action"
        data-testid="production-plan-add-line"
        @click="appendLine"
      >新增型号</button>
    </template>
    <template #cell="{ row: line, column, rowIndex }">
      <span v-if="column.key === 'rowNo'" class="entry-row-no">
        <span class="entry-row-no__value">{{ rowIndex + 1 }}</span>
        <span class="entry-row-no__quick-actions">
          <button
            type="button"
            :disabled="!isDraft"
            :data-testid="`production-plan-insert-line-${rowIndex + 1}`"
            title="在下方新增型号"
            @click.stop="insertLineAfter(rowIndex)"
          >+</button>
          <button
            type="button"
            :disabled="!isDraft || lines.length <= 1"
            :data-testid="`production-plan-remove-line-${rowIndex + 1}`"
            title="删除本行"
            @click.stop="emit('removeLine', rowIndex)"
          >-</button>
        </span>
      </span>
      <span v-else-if="column.key === 'source'">
        <button v-if="sales && isDraft" :disabled="!canSales" :title="canSales ? undefined : '需要销售订单查看权限'" type="button" @click="emit('pickSource',rowIndex)">选销售行</button>
        {{ line.sourceSalesOrderNo }} {{ line.sourceLine ? '第'+line.sourceLine+'行' : '' }}
        {{ line.allocatableQty ? '可分配 '+line.allocatableQty : '' }}
      </span>
      <input v-else-if="column.key === 'priority'" v-model.number="line.priority" type="number" step="1"
        :disabled="!isDraft" @input="emit('markDirty')" />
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
        >...</button>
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
          <em v-if="productOptions.length === 0">没有匹配的可自制母件</em>
        </span>
      </span>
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
      <input
        v-else-if="column.key === 'planDeliveryDate'"
        v-model.trim="line.planDeliveryDate"
        :disabled="!isDraft"
        :data-testid="`production-plan-delivery-date-${rowIndex + 1}`"
        placeholder="2026-08-31"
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
      <label v-else-if="column.key === 'expandMultilevelTasks'" class="entry-checkbox">
        <input
          v-model="line.expandMultilevelTasks"
          type="checkbox"
          :disabled="!isDraft"
          :data-testid="`production-plan-multilevel-task-${rowIndex + 1}`"
          @change="emit('markDirty')"
        />
      </label>
      <label v-else-if="column.key === 'generatePurchaseRequisition'" class="entry-checkbox">
        <input
          v-model="line.generatePurchaseRequisition"
          type="checkbox"
          :disabled="!isDraft"
          :data-testid="`production-plan-generate-requisition-${rowIndex + 1}`"
          @change="emit('markDirty')"
        />
      </label>
    </template>
  </TableCore>
</template>

<script setup lang="ts">
import { computed } from "vue";
import type { MasterOption } from "./entry-table/types";
import { insertAndFocusEntryRow } from "./entry-table/entryFocus";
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

function appendLine() {
  void insertAndFocusEntryRow(table.value, props.lines, props.lines.length, () => emit("appendLine"));
}

function insertLineAfter(index: number) {
  void insertAndFocusEntryRow(table.value, props.lines, index + 1, () => emit("insertLineAfter", index));
}

const defaultPlanEntryColumns: TableCoreColumn[] = [
  { key: "rowNo", title: "序号", width: 48, minWidth: 48, fixed: "left", align: "center", resizable: false, visible: true, configurable: false, headerClass: "entry-row-no-cell entry-frozen-cell", cellClass: "entry-row-no-cell entry-frozen-cell" },
  { key: "source", title: "销售来源", width: 260, minWidth: 160, visible: true },
  { key: "priority", title: "参考优先级（试算按交期排队）", width: 238, minWidth: 72, visible: true },
  { key: "productCode", title: "母件物料编码", width: 220, minWidth: 180, visible: true },
  { key: "productName", title: "物料名称", width: 170, minWidth: 96, visible: true },
  { key: "spec", title: "规格型号", width: 150, minWidth: 96, visible: true },
  { key: "bomCode", title: "BOM", width: 136, minWidth: 96, visible: true },
  { key: "bomVersionNo", title: "BOM版本", width: 104, minWidth: 84, visible: true },
  { key: "unit", title: "单位", width: 80, minWidth: 64, visible: true },
  { key: "warehouseCode", title: "完工仓库", width: 140, minWidth: 110, visible: true },
  { key: "departmentCode", title: "生产车间", width: 140, minWidth: 110, visible: true },
  { key: "qty", title: "数量", width: 104, minWidth: 84, align: "right", visible: true, headerClass: "entry-number-cell", cellClass: "entry-number-cell" },
  { key: "planDeliveryDate", title: "预计交期", width: 124, minWidth: 96, visible: true },
  { key: "lineRemark", title: "行备注", width: 180, minWidth: 120, visible: true },
  { key: "inProgressQty", title: "在制未完工", width: 120, minWidth: 96, align: "right", visible: true, headerClass: "entry-number-cell", cellClass: "entry-number-cell" },
  { key: "expandMultilevelTasks", title: "多层生产任务", width: 120, minWidth: 104, align: "center", visible: true },
  { key: "generatePurchaseRequisition", title: "生成采购申请", width: 120, minWidth: 104, align: "center", visible: true }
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
    "data-line-no": index + 1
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
  const values: Record<string, string> = {
    rowNo: String(rowIndex + 1),
    source: line.sourceSalesOrderNo ?? "", priority: String(line.priority ?? 0),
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
</script>

<style scoped>
:deep(.production-plan-entry-table .master-selector__menu em) {
  display: block;
  padding: 7px;
  color: #7b8da1;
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
