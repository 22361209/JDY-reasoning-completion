<template>
  <TableCore
    ref="table"
    kind="entry"
    test-id="material-scrap-entry-table-core"
    frame-class="entry-table material-scrap-entry-table"
    table-class="entry-native-table"
    layout-key="bld:material-scrap-entry-columns:v1"
    :columns="coreColumns"
    :filter-value="columnValue"
    :rows="lines"
    :min-width="1760"
    :max-resize-width="420"
    :row-attrs="rowAttrs"
    :cell-attrs="cellAttrs"
    :row-draggable="false"
    @column-bulk-fill="openBulkFill"
  >
    <template #cell="{ row: line, column, rowIndex }">
      <span v-if="column.key === 'rowNo'" class="entry-row-no">{{ rowIndex + 1 }}</span>
      <span v-else-if="column.key === 'productCode'" class="entry-cell-value">{{ line.productCode }}</span>
      <span v-else-if="column.key === 'currentProductName'" class="entry-cell-value">{{ line.currentProductName }}</span>
      <span v-else-if="column.key === 'sourceWarehouseName'" class="entry-cell-value">{{ line.sourceWarehouseName }}</span>
      <span v-else-if="column.key === 'targetWarehouseName'" class="entry-cell-value">{{ line.targetWarehouseName }}</span>
      <span v-else-if="column.key === 'currentTargetWarehouseName'" class="entry-cell-value">{{ line.currentTargetWarehouseName }}</span>
      <span v-else-if="column.key === 'currentWarehouseName'" class="entry-cell-value">{{ line.currentWarehouseName }}</span>
      <span v-else-if="column.key === 'productName'" class="entry-cell-value">{{ line.productName }}</span>
      <span v-else-if="column.key === 'spec'" class="entry-cell-value">{{ line.spec }}</span>
      <span v-else-if="column.key === 'unit'" class="entry-cell-value">{{ line.unit }}</span>
      <span v-else-if="column.key === 'sourceWarehouseCode'" class="entry-cell-value">{{ line.sourceWarehouseCode }}</span>
      <span v-else-if="column.key === 'issueQty'" class="entry-cell-value number-text">{{ formatQuantity(line.issueQty) }}</span>
      <span v-else-if="column.key === 'availableScrapQty'" class="entry-cell-value number-text">{{ formatQuantity(line.availableScrapQty) }}</span>
      <input
        v-else-if="column.key === 'scrapQty'"
        v-model.trim="line.scrapQty"
        :disabled="!editable"
        inputmode="decimal"
        min="0"
        :data-testid="`material-scrap-line-qty-${rowIndex + 1}`"
        @input="markDirty"
      />
      <input
        v-else-if="column.key === 'scrapReason'"
        v-model.trim="line.scrapReason"
        :disabled="!editable"
        :data-testid="`material-scrap-line-reason-${rowIndex + 1}`"
        placeholder="审核时必填"
        @input="markDirty"
      />
      <input
        v-else-if="column.key === 'reissueQty'"
        v-model.trim="line.reissueQty"
        :disabled="!editable"
        inputmode="decimal"
        min="0"
        :data-testid="`material-scrap-line-reissue-${rowIndex + 1}`"
        @input="markDirty"
      />
      <label v-else-if="column.key === 'isStockIn'" class="material-scrap-checkbox">
        <input
          v-model="line.isStockIn"
          type="checkbox"
          :disabled="!editable"
          :data-testid="`material-scrap-line-stock-in-${rowIndex + 1}`"
          @change="toggleStockIn(line)"
        />
        <span>{{ line.isStockIn ? "是" : "否" }}</span>
      </label>
      <input
        v-else-if="column.key === 'targetWarehouseCode'"
        v-model.trim="line.targetWarehouseCode"
        :disabled="!editable || !line.isStockIn"
        :data-testid="`material-scrap-line-target-warehouse-${rowIndex + 1}`"
        :placeholder="line.isStockIn ? '目标报废仓' : '无需入库'"
        @input="clearTargetName(line); markDirty()"
      />
      <span v-else-if="column.key === 'stockInStatus'" class="entry-cell-value">{{ stockInStatusLabel(line.stockInStatus) }}</span>
    </template>
    <template #footer="{ columns, cellStyle }">
      <EntryQuantityTotals :columns="columns" :cell-style="cellStyle" :rows="lines" :fields="['scrapQty', 'reissueQty']" />
    </template>
  </TableCore>

  <div
    v-if="bulkFillColumnKey"
    class="material-scrap-bulk-fill"
    :style="{ left: `${bulkFillLeft}px`, top: `${bulkFillTop}px` }"
    data-testid="material-scrap-entry-bulk-fill"
    @click.stop
  >
    <strong>批量填充{{ activeBulkColumn?.title }}</strong>
    <select v-if="bulkFillColumnKey === 'isStockIn'" v-model="bulkFillValue" data-testid="material-scrap-bulk-value">
      <option value="false">否</option>
      <option value="true">是</option>
    </select>
    <input
      v-else
      v-model.trim="bulkFillValue"
      data-testid="material-scrap-bulk-value"
      :inputmode="bulkFillColumnKey === 'scrapQty' || bulkFillColumnKey === 'reissueQty' ? 'decimal' : 'text'"
    />
    <span v-if="!bulkTargets.length" role="status">
      {{ bulkFillColumnKey === 'targetWarehouseCode' ? '可见行中没有勾选入库的分录。' : '没有可填充的可见分录。' }}
    </span>
    <p v-if="bulkFillMessage" class="bulk-fill-message" role="status">{{ bulkFillMessage }}</p>
    <div class="dialog-actions">
      <button type="button" @click="closeBulkFill">取消</button>
      <button class="primary-action" type="button" :disabled="!bulkTargets.length" data-testid="material-scrap-bulk-apply" @click="applyBulkFill">应用到 {{ bulkTargets.length }} 条可见分录</button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import type { MaterialScrapLine } from "../services/productionApi";
import { useEntryGrid } from "./entry-table/useEntryTableColumns";
import { entryColumnTestIds } from "./entry-table/useEntryTableTestIds";
import EntryQuantityTotals from "./EntryQuantityTotals.vue";
import TableCore, { type TableCoreColumn } from "./table/TableCore.vue";

const props = defineProps<{
  lines: MaterialScrapLine[];
  editable: boolean;
}>();

const emit = defineEmits<{
  markDirty: [];
}>();

const defaultColumns: TableCoreColumn[] = [
  { key: "rowNo", title: "序号", width: 48, minWidth: 48, fixed: "left", align: "center", resizable: false, visible: true, configurable: false, headerClass: "entry-row-no-cell entry-frozen-cell", cellClass: "entry-row-no-cell entry-frozen-cell" },
  { key: "productCode", title: "物料编码", width: 140, minWidth: 104, visible: true },
  { key: "currentProductName", title: "物料现名参考", width: 150, minWidth: 100, visible: true },
  { key: "sourceWarehouseName", title: "来源仓名称", width: 150, minWidth: 100, visible: true },
  { key: "currentWarehouseName", title: "来源仓现名参考", width: 150, minWidth: 100, visible: true },
  { key: "productName", title: "物料名称", width: 180, minWidth: 120, visible: true },
  { key: "spec", title: "规格型号", width: 150, minWidth: 104, visible: true },
  { key: "unit", title: "单位", width: 76, minWidth: 64, align: "center", visible: true },
  { key: "sourceWarehouseCode", title: "来源仓库", width: 118, minWidth: 96, visible: true },
  { key: "issueQty", title: "领料数量", width: 108, minWidth: 88, align: "right", visible: true },
  { key: "availableScrapQty", title: "可报废数量", width: 118, minWidth: 96, align: "right", visible: true },
  { key: "scrapQty", title: "报废数量", width: 112, minWidth: 94, align: "right", bulkFillable: true, visible: true },
  { key: "scrapReason", title: "报废原因", width: 190, minWidth: 130, bulkFillable: true, visible: true },
  { key: "reissueQty", title: "报废重发数量", width: 132, minWidth: 110, align: "right", bulkFillable: true, visible: true },
  { key: "isStockIn", title: "是否入库", width: 112, minWidth: 108, headerMinWidth: 108, align: "center", bulkFillable: true, visible: true },
  { key: "targetWarehouseCode", title: "目标报废仓", width: 142, minWidth: 110, bulkFillable: true, visible: true },
  { key: "targetWarehouseName", title: "目标仓名称", width: 150, minWidth: 100, visible: true },
  { key: "currentTargetWarehouseName", title: "目标仓现名参考", width: 150, minWidth: 100, visible: true },
  { key: "stockInStatus", title: "入库状态", width: 118, minWidth: 96, align: "center", visible: true }
];

import { useUndoCapture } from "../modules/entry/useEntryPaste";
const beginUndo=useUndoCapture();
const table = useEntryGrid(() => props.lines);
const lines = computed(() => props.lines);
const editable = computed(() => props.editable);
const bulkFillColumnKey = ref("");
const bulkFillValue = ref("");
const bulkFillMessage = ref("");
const bulkFillLeft = ref(0);
const bulkFillTop = ref(0);

const coreColumns = computed<TableCoreColumn[]>(() => defaultColumns.map(column => ({
  ...column,
  ...entryColumnTestIds("material-scrap", column.key),
  bulkFillable: Boolean(column.bulkFillable) && editable.value,
  bulkFillActive: bulkFillColumnKey.value === column.key
})));

const activeBulkColumn = computed(() => table.value?.rendered.find(column =>
  column.key === bulkFillColumnKey.value && column.bulkFillable
));
const bulkTargets = computed(() => {
  const grid = table.value;
  const column = activeBulkColumn.value;
  if (!editable.value || !grid || !column) return [];
  return props.lines.filter((line, index) => grid.rowVisible(line, index)
    && (column.key !== "targetWarehouseCode" || line.isStockIn));
});

watch([() => table.value?.storageKey, () => props.lines.slice(), editable], closeBulkFill);
onBeforeUnmount(closeBulkFill);

function markDirty() {
  emit("markDirty");
}

function clearTargetName(line: MaterialScrapLine) {
  line.targetWarehouseName = "";
  line.currentTargetWarehouseName = "";
}

function toggleStockIn(line: MaterialScrapLine) {
  clearTargetName(line);
  if (!line.isStockIn) {
    line.targetWarehouseCode = "";
    line.stockInStatus = "NOT_REQUIRED";
  } else {
    line.stockInStatus = "PENDING";
  }
  markDirty();
}

function rowAttrs(_line: MaterialScrapLine, rowIndex: number) {
  return {
    "data-testid": "material-scrap-entry-row",
    "data-row-index": String(rowIndex + 1)
  };
}

function cellAttrs(_line: MaterialScrapLine, column: TableCoreColumn, rowIndex: number) {
  return { "data-testid": `material-scrap-cell-${column.key}-${rowIndex + 1}` };
}

function openBulkFill(column: TableCoreColumn, event: MouseEvent) {
  if (!editable.value || !column.bulkFillable) return;
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
  bulkFillColumnKey.value = column.key;
  bulkFillValue.value = column.key === "isStockIn" ? "false" : "";
  bulkFillMessage.value = "";
  bulkFillLeft.value = Math.max(8, Math.min(rect.left, window.innerWidth - 346));
  bulkFillTop.value = Math.max(8, Math.min(rect.bottom + 4, window.innerHeight - 220));
  document.addEventListener("click", closeBulkFill, { once: true });
}

function closeBulkFill() {
  bulkFillColumnKey.value = "";
  bulkFillMessage.value = "";
  document.removeEventListener("click", closeBulkFill);
}

function applyBulkFill() {
  if (!editable.value) {
    bulkFillMessage.value = "单据状态或编辑锁已变化，不能批量填充。";
    return;
  }
  const key = activeBulkColumn.value?.key;
  const targets = bulkTargets.value;
  if (!key || !targets.length) return;
  const finish=beginUndo();
  if (key === "scrapQty" || key === "reissueQty") {
    const value = decimalValue(bulkFillValue.value);
    if (value == null || value < 0) {
      bulkFillMessage.value = "请输入不小于 0 的数量。";
      return;
    }
    if (key === "scrapQty" && targets.some((line) => {
      const reissueQty = decimalValue(line.reissueQty);
      return reissueQty == null || reissueQty > value;
    })) {
      bulkFillMessage.value = "已有报废重发数量大于本次报废数量，不能批量覆盖。";
      return;
    }
    if (key === "reissueQty" && targets.some((line) => value > (decimalValue(line.scrapQty) ?? 0))) {
      bulkFillMessage.value = "报废重发数量不能超过任一可见行的报废数量。";
      return;
    }
    targets.forEach((line) => { line[key] = bulkFillValue.value; });
  } else if (key === "scrapReason") {
    targets.forEach((line) => { line.scrapReason = bulkFillValue.value; });
  } else if (key === "isStockIn") {
    const enabled = bulkFillValue.value === "true";
    targets.forEach((line) => {
      line.isStockIn = enabled;
      line.stockInStatus = enabled ? "PENDING" : "NOT_REQUIRED";
      if (!enabled) { line.targetWarehouseCode = ""; clearTargetName(line); }
    });
  } else if (key === "targetWarehouseCode") {
    const warehouse = bulkFillValue.value.trim();
    if (!warehouse) {
      bulkFillMessage.value = "目标报废仓不能为空。";
      return;
    }
    targets.forEach((line) => { if (line.targetWarehouseCode !== warehouse) clearTargetName(line); line.targetWarehouseCode = warehouse; });
  }
  markDirty();
  finish?.();
  closeBulkFill();
}

function columnValue(line: MaterialScrapLine, { key }: TableCoreColumn, rowIndex: number) {
  const values: Record<string, string> = {
    rowNo: String(rowIndex + 1),
    productCode: line.productCode,
    productName: line.productName,
    currentProductName: line.currentProductName ?? "",
    currentWarehouseName: line.currentWarehouseName ?? "",
    sourceWarehouseName: line.sourceWarehouseName ?? "",
    targetWarehouseName: line.targetWarehouseName ?? "",
    currentTargetWarehouseName: line.currentTargetWarehouseName ?? "",
    spec: line.spec,
    unit: line.unit,
    sourceWarehouseCode: line.sourceWarehouseCode,
    issueQty: formatQuantity(line.issueQty),
    availableScrapQty: formatQuantity(line.availableScrapQty),
    scrapQty: String(line.scrapQty ?? ""),
    scrapReason: line.scrapReason,
    reissueQty: String(line.reissueQty ?? ""),
    isStockIn: line.isStockIn ? "是" : "否",
    targetWarehouseCode: line.targetWarehouseCode,
    stockInStatus: stockInStatusLabel(line.stockInStatus)
  };
  return values[key] ?? "";
}

function formatQuantity(value: number | string) {
  const parsed = Number(value ?? 0);
  if (!Number.isFinite(parsed)) return String(value ?? "");
  return Number.isInteger(parsed) ? String(parsed) : parsed.toFixed(6).replace(/0+$/, "").replace(/\.$/, "");
}

function decimalValue(value: number | string) {
  if (String(value ?? "").trim() === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function stockInStatusLabel(value: string) {
  return ({
    NOT_REQUIRED: "无需入库",
    PENDING: "待报废入库",
    STOCKED_IN: "已报废入库",
    REVERSED: "已撤销入库"
  } as Record<string, string>)[value] ?? value;
}
</script>

<style scoped>


.material-scrap-checkbox {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  width: 100%;
}

.material-scrap-bulk-fill {
  position: fixed;
  z-index: 80;
  display: grid;
  width: 330px;
  gap: 12px;
  padding: 14px;
  border: 1px solid #cbd5e1;
  border-radius: 8px;
  background: #fff;
  box-shadow: 0 14px 34px rgb(15 23 42 / 18%);
}

.material-scrap-bulk-fill input,
.material-scrap-bulk-fill select {
  width: 100%;
}
</style>
