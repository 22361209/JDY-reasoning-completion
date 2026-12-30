<template>
  <TableCore fill-last
    ref="table"
    kind="entry"
    test-id="bom-entry-table-core"
    frame-class="entry-table bom-entry-table"
    table-class="entry-native-table"
    layout-key="bld:bom-entry-columns:v1"
    :columns="bomEntryCoreColumns"
    :filter-value="bomEntryColumnValue"
    :rows="lines"
    :min-width="1280"
    :row-key="line => line.localId"
    :row-attrs="bomRowAttrs"
    :cell-attrs="bomCellAttrs"
    :row-draggable="false"
  >
    <template #cell="{ row: line, column, rowIndex }">
      <EntryRowActions v-if="column.key === 'rowNo'" :index="rowIndex" can-add can-remove
        add-label="在下方新增子件" :add-disabled="!isDraft" :remove-disabled="!isDraft || lines.length <= 1"
        :add-test-id="`bom-line-insert-${rowIndex + 1}`" :remove-test-id="`bom-line-delete-${rowIndex + 1}`"
        @add="insertLineAfter(rowIndex)" @remove="emit('removeLine', rowIndex)" />
      <span v-else-if="column.key === 'materialCode'" class="master-selector in-cell">
        <AppReferenceInput kind="product" product-selection="inventory" label="子件物料" size="cell" :model-value="line.materialCode"
          :disabled="!isDraft" :data-testid="`bom-line-material-${rowIndex + 1}`"
          @keydown.f7.prevent="emit('openMaterialSelector',rowIndex,line.materialCode)"
          @select="selectLineMaterial(line,$event)" @clear="selectLineMaterial(line,{code:'',name:''})" />
        <button
          class="master-selector__open"
          type="button"
          :disabled="!isDraft"
          :data-testid="`bom-line-material-${rowIndex + 1}-open-selector`"
          title="整列表选择"
          aria-label="整列表选择"
          @mousedown.prevent
          @click="emit('openMaterialSelector', rowIndex, line.materialCode)"
        >…</button>
      </span>
      <span v-else-if="column.key === 'materialName'" :title="fitments?.[line.materialCode]?.details" class="entry-cell-value">
        {{ [line.materialName,fitments?.[line.materialCode]?.summary].filter(Boolean).join(' · ') }}
      </span>
      <span v-else-if="column.key === 'spec'" class="entry-cell-value">{{ line.spec }}</span>
      <span v-else-if="column.key === 'unit'" class="entry-cell-value">{{ line.unit }}</span>
      <template v-else-if="!line.materialCode && ['productQty','materialQty','lossUsage','unitQty','issueMethod','issueWarehouseCode','fixedLossQty','lossRate'].includes(column.key)"></template>
            <input v-else-if="column.key === 'productQty'" v-model.trim="line.productQty" :disabled="!isDraft" type="text" inputmode="decimal" @input="updateUnitQty(line)" />
      <input v-else-if="column.key === 'materialQty'" v-model.trim="line.materialQty" :disabled="!isDraft" :data-testid="`bom-line-qty-${rowIndex + 1}`" type="text" inputmode="decimal" @input="updateUnitQty(line)" />
      <span v-else-if="column.key === 'lossUsage'">{{ lossUsage(line) }}</span>
      <input v-else-if="column.key === 'unitQty'" :value="formatUnitQty(line.unitQty)" disabled type="text" inputmode="decimal" />
      <template v-else-if="column.key === 'issueMethod'">
        <span>{{ line.issueMethod === 'ISSUE' ? '实领' : line.issueMethod === 'COMMON' ? '历史免领' : '历史领料方式待确认' }}</span>
        <AppButton size="xs" variant="link" v-if="isDraft && line.issueMethod !== 'ISSUE'" type="button" @click="resetToIssue(line)">设为实领</AppButton>
      </template>
      <AppReferenceInput kind="warehouse" label="发料仓库" size="cell" v-else-if="column.key === 'issueWarehouseCode'" v-model="line.issueWarehouseCode" :disabled="!isDraft" placeholder="默认取物料仓库" @update:model-value="emit('markDirty')" />
      <input v-else-if="column.key === 'fixedLossQty'" v-model.trim="line.fixedLossQty" :disabled="!isDraft" type="text" inputmode="decimal" @input="emit('markDirty')" />
      <input v-else-if="column.key === 'lossRate'" v-model.trim="line.lossRate" :disabled="!isDraft" type="text" inputmode="decimal" @input="emit('markDirty')" />
      <span v-else-if="column.key === 'childBomCode'" class="bom-child-choice">
        <AppReferenceInput kind="bom" label="子件 BOM" size="cell" :product-code="line.materialCode"
          v-model="line.childBomCode" :disabled="!isDraft || !line.materialCode || line.issueMethod === 'COMMON'" placeholder="可空"
          @select="line.childBomId=$event.bomId; line.childBomVersionNo=$event.versionNo; emit('markDirty')" @clear="resetChildVersion(line)" />
        <AppButton size="xs" variant="link" v-if="isDraft && line.issueMethod !== 'COMMON' && line.childBomCode" type="button" title="选择当前子件 BOM 版本"
          @click.stop="emit('chooseChildVersion', line)">{{ line.childBomVersionNo ? 'V' + line.childBomVersionNo : '选版' }}</AppButton>
      </span>
      <input
        v-else-if="column.key === 'lineRemark'"
        v-model="line.lineRemark"
        :disabled="!isDraft"
        :data-testid="`bom-line-remark-${rowIndex + 1}`"
        @input="emit('markDirty')"
      />
    </template>
  </TableCore>
</template>

<script setup lang="ts">
import AppReferenceInput from "./ui/AppReferenceInput.vue";
import EntryRowActions from "./EntryRowActions.vue";
import { lossUsage, unitQuantity } from "../modules/production/bom/bomDecimal";
import type { MasterOption } from "../app/documentModel";
import { computed } from "vue";
import { insertAndFocusEntryRow } from "./entry-table/entryFocus";
import { useEntryGrid } from "./entry-table/useEntryTableColumns";
import { entryColumnTestIds } from "./entry-table/useEntryTableTestIds";
import TableCore, { type TableCoreColumn } from "./table/TableCore.vue";

export interface BomEntryLine {
  localId: string;
  materialCode: string;
  materialName: string;
  spec: string;
  unit: string;
  productQty: number | string;
  materialQty: number | string;
  unitQty: number | string;
  issueMethod: string;
  issueWarehouseCode: string;
  fixedLossQty: number | string;
  lossRate: number | string;
  childBomCode: string;
  childBomId: string;
  childBomVersionNo: string;
  lineRemark: string;
}

const props = defineProps<{
  fitments?: Record<string, { summary: string; details: string }>;
  lines: BomEntryLine[];
  isDraft: boolean;
}>();

const emit = defineEmits<{
  markDirty: [];
  chooseChildVersion: [line: BomEntryLine];
  insertLineAfter: [index: number];
  removeLine: [index: number];
  openMaterialSelector: [index: number, keyword: string];
}>();

const table = useEntryGrid(() => props.lines);
defineExpose({ filtered: () => Boolean(table.value?.activeCount) });
const lines = computed(() => props.lines);
const isDraft = computed(() => props.isDraft);

function insertLineAfter(index: number) {
  void insertAndFocusEntryRow(table.value, props.lines, index + 1, () => emit("insertLineAfter", index));
}

const defaultBomEntryColumns: TableCoreColumn[] = [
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
  { key: "lossUsage", title: "含损耗单耗", width: 122, minWidth: 80, align: "right", visible: true, headerClass: "entry-number-cell", cellClass: "entry-number-cell" },
  { key: "childBomCode", title: "子件BOM", width: 136, minWidth: 96, visible: true },
  { key: "lineRemark", title: "行备注", width: 180, minWidth: 120, visible: true }
];
const bomEntryCoreColumns = defaultBomEntryColumns.map(column => ({
  ...column, ...entryColumnTestIds("bom", column.key)
}));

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

function bomEntryColumnValue(line: BomEntryLine, { key }: TableCoreColumn, rowIndex: number) {
  const values: Record<string, string> = {
    rowNo: String(rowIndex + 1),
    materialCode: line.materialCode,
    materialName: line.materialName,
    spec: line.spec,
    unit: line.unit,
    productQty: String(line.productQty ?? ""),
    materialQty: String(line.materialQty ?? ""),
    lossUsage: lossUsage(line),
    unitQty: formatUnitQty(line.unitQty),
    issueMethod: line.issueMethod === "ISSUE" ? "实领" : line.issueMethod === "COMMON" ? "历史免领" : "历史领料方式待确认",
    issueWarehouseCode: line.issueWarehouseCode,
    fixedLossQty: String(line.fixedLossQty ?? ""),
    lossRate: String(line.lossRate ?? ""),
    childBomCode: line.childBomCode,
    lineRemark: line.lineRemark
  };
  return values[key] ?? "";
}

function selectLineMaterial(line: BomEntryLine, option: MasterOption) {
  if (line.materialCode !== option.code) line.childBomCode = line.childBomId = line.childBomVersionNo = "";
  line.materialCode = option.code;
  line.materialName = option.name;
  line.spec = option.spec ?? "";
  line.unit = option.unit ?? "";
  if (!line.issueWarehouseCode && option.defaultWarehouseCode) line.issueWarehouseCode = option.defaultWarehouseCode;
  emit("markDirty");
}

function resetToIssue(line: BomEntryLine) {
  line.issueMethod = "ISSUE";
  line.childBomCode = "";
  resetChildVersion(line);
}

function resetChildVersion(line: BomEntryLine) {
  line.childBomId = "";
  line.childBomVersionNo = "";
  emit("markDirty");
}

function updateUnitQty(line: BomEntryLine) {
  line.unitQty = unitQuantity(line.materialQty, line.productQty);
  emit("markDirty");
}

function formatUnitQty(value: number | string) {
  return String(value);
}

</script>

<style scoped>
.bom-child-choice { display: flex; width: 100%; align-items: center; }
.bom-child-choice input { flex: 1; min-width: 0; }
.bom-child-choice button { white-space: nowrap; }
</style>
