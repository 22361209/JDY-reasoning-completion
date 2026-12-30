<template>
  <TableCore
    ref="table"
    kind="entry"
    :test-id="`${testPrefix}-entry-table-core`"
    :frame-class="`entry-table purchase-planning-entry-table ${testPrefix}-entry-table`"
    table-class="entry-native-table"
    :layout-key="`bld:${testPrefix}-entry-columns:v3`"
    :legacy-layout-key="`bld:${testPrefix}-entry-columns:v2:${legacyMode}`"
    :columns="planningColumns"
    :filter-value="columnValue"
    :rows="lines"
    :min-width="mode === 'requisition' ? 1900 : 1180"
    :max-resize-width="420"
    :row-key="rowKey"
    :row-attrs="rowAttrs"
    :cell-attrs="cellAttrs"
    :row-draggable="false"
  >
    <template #cell="{ row: line, column, rowIndex }">
      <EntryRowActions v-if="column.key === 'rowNo'" :index="rowIndex"
        :can-add="mode === 'requisition' && manualEntry && isDraft"
        :can-remove="mode === 'requisition' && isDraft"
        @add="emit('insertLine', rowIndex)" @remove="emit('removeLine', rowIndex)" />
      <span v-else-if="column.key === 'sourceRequisitionLineNo'" class="entry-cell-value">
        {{ displayValue(line.sourceRequisitionLineNo) }}
      </span>
      <span v-else-if="column.key === 'sourceLevel'" class="entry-cell-value number-text">
        {{ displayValue(line.sourceLevel) }}
      </span>
      <span v-else-if="column.key === 'sourceBomCode'" class="entry-cell-value">
        {{ displayValue(line.sourceBomCode) }}
      </span>
      <span v-else-if="column.key === 'sourceBomLineNo'" class="entry-cell-value number-text">
        {{ displayValue(line.sourceBomLineNo) }}
      </span>
      <template v-else-if="!line.productCode && !(column.key==='priceSource' && (line.priceHint || line.mappingRequired)) && (['priceSource','partnerMaterialName','taxRate','taxIncluded'].includes(column.key) || column.key in amounts(line))"></template>
            <template v-else-if="column.key==='partnerMaterialCode'">
        <PartnerMaterialInput v-if="mode==='requisition' && isDraft && canLookup(tradeForm)" :form="tradeForm"
          :line="line" :fixed="!manualEntry" @changed="emit('markDirty')" />
        <span v-else>{{ line.partnerMaterialCode || (line.productCode ? '未维护' : '') }}</span>
      </template>
      <span v-else-if="column.key==='partnerMaterialName'">{{ line.partnerMaterialName || '未维护' }}</span>
      <input v-else-if="column.key==='unitPrice'" :placeholder="line.productCode ? '待定价' : ''" class="entry-number-input" style="text-align:right" :value="!line.productCode && Number(line.unitPrice) === 0 ? '' : line.unitPrice" @input.capture="line.unitPrice=($event.target as HTMLInputElement).value" :disabled="!isDraft || mode==='plan'" @input="manual(line); emit('markDirty')" />
      <AppButton size="xs" variant="link" v-else-if="column.key==='taxIncluded'" :disabled="!isDraft || mode==='plan'" @click="line.taxIncluded=!line.taxIncluded;manual(line);emit('markDirty')">{{ line.taxIncluded ? "含税" : "未税" }}</AppButton>
      <input v-else-if="column.key==='taxRate'" class="entry-number-input" :disabled="!isDraft || mode==='plan'" :value="line.taxRate ?? 13" @input="line.taxRate=($event.target as HTMLInputElement).value;manual(line);emit('markDirty')" />
      <span v-else-if="column.key in amounts(line)">{{ columnValue(line,column,rowIndex) }}</span>
      <span v-else-if="column.key==='priceSource'">{{ line.priceHint || labels[line.priceSource || 'UNPRICED'] }}
        <AppButton size="xs" variant="link" v-if="line.mappingRequired && isDraft && mode==='requisition'" @click="lookup(tradeForm,line);emit('markDirty')">选择供应商料号</AppButton>
        <AppButton size="xs" variant="link" tone="danger" v-if="mode==='requisition' && isDraft && line.partnerMappingId" type="button" @click="clearPrice(line,true);emit('markDirty')">解绑</AppButton>
      </span>
      <AppButton size="xs" variant="link" v-else-if="column.key === 'productCode' && manualEntry && isDraft" title="更换物料"
        @click="emit('replaceProduct',rowIndex)">{{ line.productCode }}</AppButton>
      <span v-else-if="column.key === 'productCode'" class="entry-cell-value">{{ line.productCode }}</span>
      <span v-else-if="isStockColumn(column.key)" class="entry-cell-value number-text">{{ stocks?.text(line, column.key) }}</span>
      <span v-else-if="column.key === 'productName'" class="entry-cell-value">{{ line.productName }}</span>
      <span v-else-if="column.key === 'spec'" class="entry-cell-value">{{ line.spec }}</span>
      <span v-else-if="column.key === 'unit'" class="entry-cell-value">{{ line.unit }}</span>
      <input
        v-else-if="column.key === 'qty' && mode === 'requisition'"
        v-model="line.qty" :aria-invalid="!validQuantity(line.qty,line.sourceLimit)" :max="line.sourceLimit" :title="line.sourceLimit ? '来源上限 '+line.sourceLimit : ''"
        :disabled="!isDraft"
        :data-testid="`purchase-requisition-qty-${rowIndex + 1}`"
        inputmode="decimal"
        @input="emit('markDirty')"
      />
      <span
        v-else-if="column.key === 'qty'"
        class="entry-cell-value number-text"
        :data-testid="`purchase-requisition-readonly-qty-${rowIndex + 1}`"
      >{{ displayValue(line.qty) }}</span>
      <span v-else-if="column.key === 'orderedQty'" class="entry-cell-value number-text">
        {{ displayValue(line.orderedQty) }}
      </span>
      <span v-else-if="column.key === 'plannedQty'" class="entry-cell-value number-text">
        {{ displayValue(line.plannedQty) }}
      </span>
      <span v-else-if="column.key === 'remainingQty'" class="entry-cell-value number-text">
        {{ displayValue(line.remainingQty) }}
      </span>
      <input v-else-if="isDraft && mode==='requisition' && column.key==='warehouseCode'" v-model="line.warehouseCode" @input="emit('markDirty')" />
      <BillDate v-else-if="mode==='requisition' && column.key==='planDeliveryDate'" v-model="line.planDeliveryDate" :disabled="!isDraft" @input="emit('markDirty')" />
      <BillDate v-else-if="column.key==='needDate'" v-model="line.needDate" :disabled="!isDraft" @input="emit('markDirty')" />
      <input v-else-if="column.key==='lineRemark'" v-model="line.lineRemark" maxlength="200" :disabled="!isDraft" @input="emit('markDirty')" />
      <span v-else-if="column.key==='sourceLimit'">{{ line.sourceLimit }}</span>
      <span v-else-if="column.key === 'warehouseCode'" class="entry-cell-value">{{ line.warehouseCode }}</span>
      <span v-else-if="column.key === 'planDeliveryDate'" class="entry-cell-value">{{ line.planDeliveryDate }}</span>
      <span v-else-if="column.key === 'supplierCode'" class="master-selector in-cell">
        <input
          v-model.trim="line.supplierCode"
          :disabled="mode !== 'requisition' || !isDraft"
          :data-testid="`purchase-requisition-supplier-code-${rowIndex + 1}`"
          placeholder="输入编码或名称"
          autocomplete="off"
          @focus="emit('searchSupplierOptions', line.supplierCode, rowIndex)"
          @input="emit('handleSupplierInput', line.supplierCode, rowIndex)"
          @keydown="emit('handleSupplierKeydown', $event, rowIndex)"
          @blur="emit('closeSupplierLookupLater')"
        />
        <button
          class="master-selector__open"
          type="button"
          :disabled="mode !== 'requisition' || !isDraft"
          :data-testid="`purchase-requisition-supplier-open-selector-${rowIndex + 1}`"
          title="整列表选择"
          aria-label="整列表选择"
          @mousedown.prevent
          @click="emit('openSupplierSelector', rowIndex)"
        >…</button>
        <span
          v-if="activeSupplierLookupIndex === rowIndex"
          class="master-selector__menu"
          :data-testid="`purchase-requisition-supplier-suggestions-${rowIndex + 1}`"
        >
          <button
            v-for="(option, optionIndex) in supplierOptions"
            :key="option.id || option.code"
            type="button"
            :class="{ selected: supplierLookupCursor === optionIndex }"
            :data-testid="`purchase-requisition-supplier-option-${rowIndex + 1}-${optionIndex + 1}`"
            @mousedown.prevent="emit('selectSupplierOption', option, rowIndex)"
          >
            <strong>{{ option.code }}</strong>
            <span>{{ option.name }}</span>
          </button>
          <em v-if="supplierOptions.length === 0">没有匹配的已审核启用供应商</em>
        </span>
      </span>
      <span
        v-else-if="column.key === 'supplierName'"
        class="entry-cell-value"
        :data-testid="`purchase-requisition-supplier-name-${rowIndex + 1}`"
      >{{ line.supplierName }}</span>
      <BillNumberCopy v-if="tradeForm && column.key==='productCode' && line.productCode" :bill-no="line.productCode" label="物料编码" compact />
      <BillNumberCopy v-if="tradeForm && column.key==='partnerMaterialCode' && line.partnerMaterialCode" :bill-no="line.partnerMaterialCode" label="供应商料号" compact />
    </template>
    <template #footer="{columns,cellStyle}">
      <tr class="entry-total-row"><td v-for="column in columns" :key="column.key" :style="cellStyle(column)" :class="column.cellClass">{{ totals[column.key] }}</td></tr>
      <tr v-if="tradeForm && (lines.some(line => line.productCode) || tradeForm.fxStatus === 'LEGACY_UNKNOWN')" class="fx-total"><td :colspan="columns.length"><span><slot name="pricing" />　<TradeBar summary :form="tradeForm" :editable="isDraft && mode==='requisition'" /></span></td></tr>
    </template>
  </TableCore>
</template>

<script setup lang="ts">
import { stockColumns, isStockColumn, lineStockPreview } from "../../documents/useLineStockPreview";
import BillDate from "../../../components/BillDate.vue";
import EntryRowActions from "../../../components/EntryRowActions.vue";
import { validQuantity } from "../../../app/requisition";
import { validPrice, sumMoney, tradeAmounts } from "../../../app/tradeMath";
import PartnerMaterialInput from "../../../components/PartnerMaterialInput.vue";
import { computed, watch } from "vue";
import type { MasterOption } from "../../../components/entry-table/types";
import { useEntryGrid } from "../../../components/entry-table/useEntryTableColumns";
import { entryColumnTestIds } from "../../../components/entry-table/useEntryTableTestIds";
import TableCore, { type TableCoreColumn } from "../../../components/table/TableCore.vue";

export interface PurchasePlanningEntryLine {
  sourceLimit?:string; needDate?:string; lineRemark?:string;
  localId: string;
  productId?: string;
  supplierId?: string;
  partnerMaterialCode?:string;
  partnerMaterialName?:string;
  unitPrice?:string|number|null;
  taxRate?:string|number;
  priceSource?:string;
  id: string;
  lineNo: number | string;
  sourceRequisitionLineNo?: number | string;
  sourceLevel?: number | string;
  sourceBomCode?: string;
  sourceBomLineNo?: number | string;
  productCode: string;
  productName: string;
  spec: string;
  unit: string;
  qty: number|string;
  taxIncluded?: boolean;
  mappingRequired?: boolean;
  priceHint?: string;
  orderedQty?: number | string;
  plannedQty?: number | string;
  remainingQty?: number | string;
  warehouseCode: string;
  planDeliveryDate: string;
  supplierCode: string;
  supplierName: string;
}

const stocks = lineStockPreview();
const props = defineProps<{
  manualEntry?:boolean;
  canOutput:boolean;
  tradeForm: OrderForm;
  mode: "requisition" | "plan";
  lines: PurchasePlanningEntryLine[];
  isDraft: boolean;
  showExecution: boolean;
  supplierOptions: MasterOption[];
  activeSupplierLookupIndex: number | null;
  supplierLookupCursor: number;
}>();

const emit = defineEmits<{
  markDirty: [];
  replaceProduct:[index:number];
  insertLine: [index: number];
  removeLine: [index: number];
  openSupplierSelector: [index: number];
  searchSupplierOptions: [keyword: string, index: number];
  handleSupplierInput: [keyword: string, index: number];
  handleSupplierKeydown: [event: KeyboardEvent, index: number];
  closeSupplierLookupLater: [];
  selectSupplierOption: [option: MasterOption, index: number];
}>();

const table = useEntryGrid(() => props.lines);
const lines = computed(() => props.lines);
watch(() => props.lines.slice(), (next, previous) => {
  const grid = table.value;
  if (!props.manualEntry || !grid?.activeCount || next.length <= previous.length) return;
  const original = new Set(previous);
  if (next.some((line, index) => !original.has(line) && !grid.rowVisible(line, index))) grid.clearFilters();
});
const isDraft = computed(() => props.isDraft);
const mode = computed(() => props.mode);
const testPrefix = computed(() => "purchase-requisition");
import BillNumberCopy from "../../../components/BillNumberCopy.vue";
import TradeBar from "../../../components/TradeBar.vue";
import type { OrderForm } from "../../../app/documentModel";
import { labels, manual, canLookup, lookup, clearPrice } from "../../../app/trade";
import { useSessionStore } from "../../../stores/session";
import { preferenceKey, readMode } from "../../../app/displayMode";
const layoutSession=useSessionStore();
const legacyMode=computed(()=>readMode(preferenceKey(layoutSession.authenticatedUsername.value,layoutSession.accountSetId.value,props.tradeForm.tradeType!)));
const planningColumns = computed(() => defaultColumns(props.mode).filter(c => props.showExecution || !["plannedQty","remainingQty","orderedQty"].includes(c.key)).map(column => ({
  ...column, ...entryColumnTestIds(testPrefix.value, column.key)
})));

function defaultColumns(currentMode: "requisition" | "plan"): TableCoreColumn[] {
  const common: TableCoreColumn[] = [
    { key: "rowNo", title: "序号", width: 48, minWidth: 48, fixed: "left", align: "center", resizable: false, visible: true, configurable: false, headerClass: "entry-row-no-cell entry-frozen-cell", cellClass: "entry-row-no-cell entry-frozen-cell" },
    ...(currentMode === "plan"
      ? [{ key: "sourceRequisitionLineNo", title: "来源申请行", width: 112, minWidth: 96, align: "right" as const, visible: true }]
      : [
          { key: "sourceLevel", title: "来源层级", width: 92, minWidth: 82, align: "right" as const, visible: true },
          { key: "sourceBomCode", title: "来源 BOM", width: 140, minWidth: 110, visible: true },
          { key: "sourceBomLineNo", title: "BOM 行号", width: 96, minWidth: 82, align: "right" as const, visible: true }
        ]),
    { key: "productCode", title: "物料编码", width: 150, minWidth: 120, visible: true },
    { key: "productName", title: "物料名称", width: 180, minWidth: 120, visible: true },
    { key: "spec", title: "规格型号", width: 150, minWidth: 96, visible: true },
    { key: "unit", title: "单位", width: 72, minWidth: 60, visible: true },
    { key: "qty", title: currentMode === "requisition" ? "申请数量" : "历史数量", width: 108, minWidth: 88, align: "right", visible: true, headerClass: "entry-number-cell", cellClass: "entry-number-cell" },
    ...(currentMode === "requisition"
      ? [
          { key: "sourceLimit", title: "来源上限", width: 98, visible: true },
          { key: "needDate", title: "需求日期", width: 148, visible: true },
          { key: "lineRemark", title: "行备注", width: 150, visible: true },
          { key: "plannedQty", title: "历史占用数量", width: 112, minWidth: 96, align: "right" as const, visible: true, headerClass: "entry-number-cell", cellClass: "entry-number-cell" },
          { key: "remainingQty", title: "剩余可订", width: 118, minWidth: 100, align: "right" as const, visible: true, headerClass: "entry-number-cell", cellClass: "entry-number-cell" },
          { key: "orderedQty", title: "已转订数量", width: 112, minWidth: 96, align: "right" as const, visible: true, headerClass: "entry-number-cell", cellClass: "entry-number-cell" }
        ]
      : []),
    { key: "warehouseCode", title: "仓库编码", width: 128, minWidth: 100, visible: true },
    ...(currentMode === "requisition" ? stockColumns : []),
    { key: "planDeliveryDate", title: "计划交期", width: 120, minWidth: 96, visible: true },
    ...(currentMode === "requisition"
      ? [
          { key: "supplierCode", title: "供应商编码", width: 170, minWidth: 140, visible: true },
          { key: "supplierName", title: "供应商名称", width: 200, minWidth: 140, visible: true }
        ]
      : [])
  ];
  const index=common.findIndex(c=>c.key==="productCode");
  common.splice(index+2,0,
    {key:"partnerMaterialCode",title:"供应商料号",width:170,visible:props.mode==="requisition"},
    {key:"partnerMaterialName",title:"供应商品名",width:170,visible:false});
  common.push({key:"unitPrice",title:"单价",width:190,visible:true},
    {key:"taxIncluded",title:"税口径",width:114,headerMinWidth:108,visible:true,cellClass:"entry-number-cell"},
    {key:"taxRate",title:"税率(%)",width:94,visible:true,cellClass:"entry-number-cell"},
    {key:"taxInclusiveUnitPrice",title:"含税单价",width:190,visible:true,cellClass:"entry-number-cell"},
    {key:"amount",title:"金额",width:158,visible:true,cellClass:"entry-number-cell"},
    {key:"taxAmount",title:"税额",width:150,visible:true,cellClass:"entry-number-cell"},
    {key:"priceTaxTotal",title:"含税金额",width:165,visible:true,cellClass:"entry-number-cell"},
    {key:"priceSource",title:"价格来源",width:210,visible:true});
  return common;
}

function rowKey(line: PurchasePlanningEntryLine) {
  return line.localId;
}

function rowAttrs(_line: PurchasePlanningEntryLine, index: number) {
  return {
    "data-testid": `${testPrefix.value}-entry-row`,
    "data-line-no": index + 1
  };
}

function cellAttrs(_line: PurchasePlanningEntryLine, column: TableCoreColumn) {
  return {
    class: {
      "entry-row-no-cell": column.key === "rowNo",
      "entry-frozen-cell": column.key === "rowNo"
    }
  };
}

function amounts(line:PurchasePlanningEntryLine) {
  return tradeAmounts(line.qty,line.unitPrice,line.taxRate,line.taxIncluded);
}
const totals=computed<Record<string,string>>(()=>{
  const rows=props.lines.filter(line=>validPrice(line.unitPrice)).map(amounts);
  return {rowNo:"合计",amount:sumMoney(rows.map(r=>r.amount)),taxAmount:sumMoney(rows.map(r=>r.taxAmount)),priceTaxTotal:sumMoney(rows.map(r=>r.priceTaxTotal))};
});

function columnValue(line: PurchasePlanningEntryLine, { key }: TableCoreColumn, rowIndex: number) {
  if (isStockColumn(key)) return stocks?.text(line, key) ?? "";
  if (!line.productCode && key !== "rowNo") return key === "priceSource" ? line.priceHint || "" : "";
  const values: Record<string, unknown> = {
    rowNo: rowIndex + 1,
    sourceRequisitionLineNo: line.sourceRequisitionLineNo,
    sourceLevel: line.sourceLevel,
    sourceBomCode: line.sourceBomCode,
    sourceBomLineNo: line.sourceBomLineNo,
    ...(!validPrice(line.unitPrice) ? {amount:"—",taxAmount:"—",priceTaxTotal:"—",taxInclusiveUnitPrice:"—"} : amounts(line)),
    taxRate:line.taxRate??13,taxIncluded:line.taxIncluded?"含税":"未税",
    partnerMaterialCode:line.partnerMaterialCode||"未维护",partnerMaterialName:line.partnerMaterialName||"未维护",unitPrice:line.unitPrice??"",priceSource:labels[line.priceSource??"UNPRICED"],
    productCode: line.productCode,
    productName: line.productName,
    spec: line.spec,
    unit: line.unit,
    sourceLimit:line.sourceLimit, needDate:line.needDate, lineRemark:line.lineRemark,
    qty: line.qty,
    orderedQty: line.orderedQty,
    plannedQty: line.plannedQty,
    remainingQty: line.remainingQty,
    warehouseCode: line.warehouseCode,
    planDeliveryDate: line.planDeliveryDate,
    supplierCode: line.supplierCode,
    supplierName: line.supplierName
  };
  return text(values[key]);
}

function displayValue(value: unknown) {
  return value == null || value === "" ? "-" : String(value);
}

function text(value: unknown) {
  return value == null ? "" : String(value);
}
</script>

<style scoped>
:deep(.purchase-planning-entry-table .master-selector__menu em) {
  display: block;
  padding: 7px;
  color: #7b8da1;
  font-size: 12px;
  font-style: normal;
}
</style>
