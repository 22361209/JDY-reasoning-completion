<template>
  <TableCore fill-last number-blank-rows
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
    :max-resize-width="420"
    :row-key="line => line.localId"
    :row-attrs="bomRowAttrs"
    :cell-attrs="bomCellAttrs"
    :row-draggable="false"
  >
    <template #cell="{ row: line, column, rowIndex }">
      <span v-if="column.key === 'rowNo'" class="entry-row-no">
        <span class="entry-row-no__value">{{ rowIndex + 1 }}</span>
        <span class="entry-row-no__quick-actions">
          <button
            type="button"
            :disabled="!isDraft"
            :data-testid="`bom-line-insert-${rowIndex + 1}`"
            data-action="add" title="在下方新增子件"
            @click.stop="insertLineAfter(rowIndex)"
          >+</button>
          <button
            type="button"
            :disabled="!isDraft || lines.length <= 1"
            :data-testid="`bom-line-delete-${rowIndex + 1}`"
            data-action="remove" title="删除本行"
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
          @keydown="materialKey($event,line,rowIndex)"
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
        >…</button>
        <span v-if="activeMaterialLookupIndex === rowIndex" class="master-selector__menu master-selector__menu--product">
          <button
            v-for="(option, optionIndex) in filteredMaterialOptions(line.materialCode)"
            :key="option.code"
            type="button"
            :class="{ selected: optionIndex === materialLookupCursor }"
            @mousedown.prevent="selectLineMaterial(line, option)"
          >
            <strong :title="option.code">{{ option.code }}</strong>
            <span :title="option.name">{{ option.name }}</span>
            <span :title="option.spec">{{ option.spec || "—" }}</span>
          </button>
          <em v-if="materialLookupMessage">{{ materialLookupMessage }}</em>
          <em v-if="filteredMaterialOptions(line.materialCode).length === 0">没有匹配物料</em>
        </span>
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
        <button v-if="isDraft && line.issueMethod !== 'ISSUE'" type="button" @click="resetToIssue(line)">设为实领</button>
      </template>
      <input v-else-if="column.key === 'issueWarehouseCode'" v-model.trim="line.issueWarehouseCode" :disabled="!isDraft" placeholder="默认取物料仓库" @input="emit('markDirty')" />
      <input v-else-if="column.key === 'fixedLossQty'" v-model.trim="line.fixedLossQty" :disabled="!isDraft" type="text" inputmode="decimal" @input="emit('markDirty')" />
      <input v-else-if="column.key === 'lossRate'" v-model.trim="line.lossRate" :disabled="!isDraft" type="text" inputmode="decimal" @input="emit('markDirty')" />
      <span v-else-if="column.key === 'childBomCode'" class="bom-child-choice">
        <input v-model.trim="line.childBomCode" :disabled="!isDraft || line.issueMethod === 'COMMON'" placeholder="可空" @input="resetChildVersion(line)" />
        <button v-if="isDraft && line.issueMethod !== 'COMMON' && line.childBomCode" type="button" title="选择当前子件 BOM 版本"
          @click.stop="emit('chooseChildVersion', line)">{{ line.childBomVersionNo ? 'V' + line.childBomVersionNo : '选版' }}</button>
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
import { cancelSearch, masterSearch } from "../modules/entry/useMasterTypeahead";
import { lossUsage, unitQuantity } from "../modules/production/bom/bomDecimal";
import { fetchProductCandidates, candidateLimitMessage } from "../services/masterCandidateApi";
import {useSessionStore} from "../stores/session";
import { computed, ref, onBeforeUnmount } from "vue";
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

export interface BomMaterialOption {
  code: string;
  name: string;
  spec: string;
  unit: string;
  defaultWarehouseCode: string;
  isProduce: boolean;
  searchText: string;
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

const activeMaterialLookupIndex = ref<number | null>(null);
const materialLookupCursor = ref(0);
const materialLookupOptions = ref<BomMaterialOption[]>([]);
const materialLookupMessage = ref("");
let materialLookupSeq = 0;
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
  const accountAtSearch=session.accountSetId.value;
    const result = await masterSearch(props,signal=>fetchProductCandidates({ keyword, page: 1, pageSize: 24 }, "inventory",signal));
  if(accountAtSearch!==session.accountSetId.value) return;
  if(!result) return;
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

const session=useSessionStore();
onBeforeUnmount(()=>cancelSearch(props));
function closeMaterialLookupLater() {
  cancelSearch(props);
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

function materialKey(event:KeyboardEvent,line:BomEntryLine,index:number) {
  if((event.isComposing || event.keyCode===229) || activeMaterialLookupIndex.value!==index) return;
  if(event.key==="Escape") {activeMaterialLookupIndex.value=null;return;}
  if(!materialLookupOptions.value.length || !["ArrowDown","ArrowUp","Enter"].includes(event.key)) return;
  event.preventDefault();
  if(event.key==="Enter") confirmMaterialLookup(line,index);
  else moveMaterialLookup(event.key==="ArrowDown"?1:-1);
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
