<template>
  <StandardDocument
    :confirmation-context="() => form.billNo"
    v-if="canRead"
    :can-create="canCreate"
    :title="title"
    subtitle=""
    :show-subtitle="false"
    :status-label="statusLabel"
    status-class="form"
    :locked="false"
    :dirty="dirty"
    :message="message"
    :can-save="canSave"
    :can-audit="canAudit"
    :can-reverse="canReverse"
    :can-void="false"
    :can-delete="false"
    :can-output="canOutput"
    @print-document="tradeOutput(tradeForm,'print.pdf',canOutput)"
    @export-document="tradeOutput(tradeForm,'export.csv',canOutput)"
    :show-create="false"
    :show-audit="true"
    :show-reverse="true"
    :show-red-reverse="false"
    :show-void="false"
    :show-close="false"
    :show-unclose="false"
    :show-freeze="false"
    :show-unfreeze="false"
    :show-delete="false"
    :show-export="true"
    :show-print="true"
    data-testid="purchase-requisition-form"
    @save="save"
    @audit="audit"
    @reverse="reverse"
  >
    <div class="form-layout purchase-requisition-form">
      <section class="form-head-fields purchase-requisition-fields">
        <label>
          申请单号
          <input v-model="form.billNo" data-testid="purchase-requisition-bill-no" readonly placeholder="保存后自动生成" />
          <BillNumberCopy :bill-no="form.billNo" />
        </label>
        <label>
          来源生产计划
          <input v-model="form.sourcePlanNo" data-testid="purchase-requisition-source-plan-no" readonly />
        </label>
        <label>
          单据日期
          <input v-model="form.billDate" data-testid="purchase-requisition-bill-date" readonly />
        </label>
        <label>
          部门
          <input v-model="form.department" data-testid="purchase-requisition-department" readonly />
        </label>
        <label>
          单据状态
          <input :value="statusLabel" data-testid="purchase-requisition-status" readonly />
        </label>
      </section>

      <div>
        <button v-if="manual && canEdit" @click="selectReplacement(-1)">添加物料</button>
        <label>备注 <input v-model="form.remark" :disabled="!canEdit" @input="markDirty" /></label>
        已定价小计 {{ amounts.subtotal }} · 待定价 {{ amounts.missing }} 行
        <button v-if="canConvert" @click="converting=true">生成采购订单</button>
        <button v-if="canRetire" @click="retire(true)">作废</button>
        <button v-if="canRetire && manual" @click="retire(false)">删除</button>
      </div>
      <PurchasePlanningEntryTable
        mode="requisition" :manual-entry="manual" @replace-product="selectReplacement"
        :lines="entryLines" :can-output="canOutput" :trade-form="tradeForm"
        :is-draft="canEdit"
        :supplier-options="supplierLookupOptions"
        :active-supplier-lookup-index="activeSupplierLookupIndex"
        :supplier-lookup-cursor="supplierLookupCursor"
        @mark-dirty="markDirty"
        @remove-line="removeLine"
        @open-supplier-selector="openSupplierSelector"
        @search-supplier-options="searchSupplierOptions"
        @handle-supplier-input="handleSupplierInput"
        @handle-supplier-keydown="handleSupplierKeydown"
        @close-supplier-lookup-later="closeSupplierLookupLater"
        @select-supplier-option="selectInlineSupplier"
      />
    </div>
  </StandardDocument>

  <RequisitionConversion v-if="converting && canConvert" :no="form.billNo" :id="form.documentId"
    :version="form.version" :lines="entryLines" @close="converting=false" @open="emit('openOrder',$event)" />
  <MasterSelectorDialog :open="productOpen" type="product" product-selection="purchase" title="选择采购物料"
    label="物料 / 车型 / OE" keyword="" @close="productOpen=false" @select="addProduct" />
  <MasterSelectorDialog
    :open="supplierSelectorOpen"
    type="supplier"
    title="选择供应商"
    label="供应商"
    :keyword="supplierSelectorKeyword"
    @close="closeSupplierSelector"
    @select="selectSupplier"
  />
  <PurchaseConflict v-if="message.startsWith('操作冲突') && form.billNo"
    type="purchaseRequisition" :bill-no="form.billNo" :version="form.version"
    @reload="loadDocument(form.billNo)" />
</template>

<script setup lang="ts">
import RequisitionConversion from "./RequisitionConversion.vue";
import { retireRequest } from "../../../services/purchasePlanningApi";
import { validEntry, summary, canGenerate, retryKey } from "../../../app/requisition";
import PurchaseConflict from "../PurchaseConflict.vue";
import BillNumberCopy from "../../../components/BillNumberCopy.vue";
import { onBeforeUnmount, watch, computed, reactive, ref } from "vue";
import type { MasterOption } from "../../../components/entry-table/types";
import MasterSelectorDialog from "../../../components/MasterSelectorDialog.vue";
import StandardDocument from "../../../components/StandardDocument.vue";
import { fetchListRows } from "../../../services/listApi";
import {
  auditPurchaseRequisition,
  fetchPurchaseRequisitionDetail,
  reversePurchaseRequisition,
  savePurchaseRequisitionDraft,
  type PurchaseRequisitionDetail,
  type PurchaseRequisitionLine
} from "../../../services/purchasePlanningApi";
import PurchasePlanningEntryTable, { type PurchasePlanningEntryLine } from "./PurchasePlanningEntryTable.vue";

import { hasDocumentPermission, type DocumentPermissionAction } from "../../../app/documentPermissions";
import { useSessionStore } from "../../../stores/session";

const props = defineProps<{
  title: string;
  dirty: boolean;
}>();

const emit = defineEmits<{
  openOrder:[billNo:string];
  markDirty: [];
  clearDirty: [];
  showExisting: [];
}>();

const session = useSessionStore();
const active = ref(true);
const productOpen=ref(false);
const converting=ref(false);
const manual=ref(false);
const busy=ref(false);
const requestKey=retryKey();
const canRead = computed(() => hasAction("read"));
const canCreate = computed(() => hasAction("create"));
let accessEpoch = 0;
function hasAction(action: DocumentPermissionAction) {
  return active.value && hasDocumentPermission(session.hasPermission, "purchaseRequisition", action);
}
function accessStillCurrent(epoch: number, action: DocumentPermissionAction = "read") {
  return epoch === accessEpoch && hasAction(action);
}
watch(() => [session.masterDataSessionKey.value, session.accountSetId.value || session.accountSetCode.value, session.permissionCodes.value.join("\0")], () => {
  entryLines.value.forEach(invalidate);
  converting.value=productOpen.value=false;
  accessEpoch += 1;
  closeSupplierLookup(); closeSupplierSelector();
}, { flush: "sync" });
onBeforeUnmount(() => { entryLines.value.forEach(invalidate); active.value = false; accessEpoch += 1; closeSupplierLookup(); closeSupplierSelector(); });

const message = ref("");
const status = ref("DRAFT");
const legacyUnknown = ref(false);
const supplierSelectorOpen = ref(false);
const supplierSelectorLineIndex = ref<number | null>(null);
const supplierSelectorKeyword = ref("");
const supplierLookupOptions = ref<MasterOption[]>([]);
const activeSupplierLookupIndex = ref<number | null>(null);
const supplierLookupCursor = ref(0);
let detailRequestSeq = 0;
let supplierLookupRequestSeq = 0;
let supplierLookupCloseTimer: number | undefined;

const form = reactive({
  billNo: "",
  sourcePlanNo: "",
  billDate: "",
  department: "",
  documentId: "", version: "", remark:""
});
import { tradeOutput } from "../../../services/tradeOutput";
import { invalidate, sourceFx, snapshot, pricePayload, lookup, clearPrice, checkTrade } from "../../../app/trade";
import type { OrderForm, OrderLineForm } from "../../../app/documentModel";
const canOutput=computed(()=>canRead.value && !!form.billNo && !props.dirty);
const entryLines = ref<PurchasePlanningEntryLine[]>([]);
const tradeForm=reactive({tradeType:"purchaseRequisition", billNo:"",currency:"CNY",exchangeRate:"1",lines:entryLines}) as unknown as OrderForm;

const statusLabel = computed(() => backendStatusLabel(status.value));
const isDraft = computed(() => !legacyUnknown.value && status.value === "DRAFT");
const canEdit = computed(() => isDraft.value && canCreate.value && !busy.value);
const canConvert=computed(()=>canGenerate(canRead.value,canCreate.value,
  manual.value?"MANUAL":legacyUnknown.value?"LEGACY_UNKNOWN":"PRODUCTION_PLAN",status.value,props.dirty));
const canRetire=computed(()=>hasAction("delete") && isDraft.value && !!form.billNo && !props.dirty && !busy.value);
const amounts=computed(()=>summary(entryLines.value));
const hasValidLines = computed(() => entryLines.value.length > 0
  && entryLines.value.every(line=>validEntry(line,manual.value)));
const canSave = computed(() => (manual.value || Boolean(form.billNo)) && canEdit.value && hasValidLines.value);
const canAudit = computed(() => tradeForm.fxStatus !== "LEGACY_UNKNOWN" && hasAction("audit") && Boolean(form.billNo) && !props.dirty && isDraft.value);
const canReverse = computed(() => !legacyUnknown.value && hasAction("reverse") && Boolean(form.billNo) && !props.dirty && status.value === "AUDITED");

function startNew() {
  closeSupplierLookup();
  closeSupplierSelector();
  if(!canCreate.value) return;
  ++accessEpoch;
  entryLines.value.forEach(invalidate);
  entryLines.value=[];
  Object.assign(form,{billNo:"",documentId:"",version:"",sourcePlanNo:"",department:"",billDate:"",remark:""});
  Object.assign(tradeForm,{billNo:"",currency:"CNY",exchangeRate:"1",fxStatus:"KNOWN"});
  manual.value=true;
  status.value="DRAFT";
  legacyUnknown.value=false;
  converting.value=productOpen.value=false;
  markDirty();
}

let replacement=-1;
function selectReplacement(index:number) {
  replacement=index;
  productOpen.value=true;
}
function addProduct(option:MasterOption) {
  if (!canEdit.value || !manual.value) return;
  productOpen.value=false;
  const current=entryLines.value[replacement];
  if (current) {
    Object.assign(current,{productId:option.id,productCode:option.code,productName:option.name,
      spec:option.spec||"",unit:option.unit||""});
    clearPrice(current as unknown as OrderLineForm);
    if(current.supplierId) void lookup(tradeForm,current as unknown as OrderLineForm);
  } else entryLines.value.push({localId:crypto.randomUUID(),id:"",lineNo:entryLines.value.length+1,
    productId:option.id,productCode:option.code,productName:option.name,spec:option.spec||"",unit:option.unit||"",
    qty:"1",warehouseCode:"",planDeliveryDate:"",supplierCode:"",supplierName:"",unitPrice:null,taxRate:"13"});
  markDirty();
}

async function retire(voided:boolean) {
  if(!canRetire.value) return;
  const reason=voided?window.prompt("请输入作废原因")?.trim():undefined;
  if(voided?!reason:!window.confirm("确认删除此手工草稿？")) return;
  const epoch=accessEpoch;
  busy.value=true;
  const res=await retireRequest(form.billNo,form.documentId,form.version,reason);
  busy.value=false;
  if(!accessStillCurrent(epoch,"delete")) return;
  if(!res.ok) message.value=res.message;
  else if(voided) await loadDocument(form.billNo);
  else { status.value="DELETED"; emit("showExisting"); }
}

async function loadDocument(billNo: string) {
  if (!canRead.value) return false;
  const requestEpoch = ++accessEpoch;
  closeSupplierLookup();
  closeSupplierSelector();
  const requestSeq = detailRequestSeq + 1;
  detailRequestSeq = requestSeq;
  const result = await fetchPurchaseRequisitionDetail(billNo);
  if (!accessStillCurrent(requestEpoch) || requestSeq !== detailRequestSeq) {
    return false;
  }
  if (!result.ok || !result.data) {
    message.value = result.message || "采购申请加载失败。";
    return false;
  }
  applyDetail(result.data);
  message.value = "";
  emit("clearDirty");
  return true;
}

function markDirty() {
  if (!canEdit.value) return;
  requestKey.reset();
  emit("markDirty");
  message.value = "";
}

function removeLine(index: number) {
  if (!canEdit.value) return;
  if (!isDraft.value || !entryLines.value[index]) {
    return;
  }
  closeSupplierLookup();
  closeSupplierSelector();
  invalidate(entryLines.value[index]);
  entryLines.value.splice(index, 1);
  markDirty();
}

function openSupplierSelector(index: number) {
  if (!canEdit.value) return;
  if (!isDraft.value || !entryLines.value[index]) {
    return;
  }
  closeSupplierLookup();
  supplierSelectorLineIndex.value = index;
  supplierSelectorKeyword.value = entryLines.value[index]?.supplierCode ?? "";
  supplierSelectorOpen.value = true;
}

function closeSupplierSelector() {
  supplierSelectorOpen.value = false;
  supplierSelectorLineIndex.value = null;
  supplierSelectorKeyword.value = "";
}

function selectSupplier(option: MasterOption) {
  if (!canEdit.value) return;
  const index = supplierSelectorLineIndex.value;
  if (index == null || !entryLines.value[index]) {
    closeSupplierSelector();
    return;
  }
  if (applySupplierOption(option, index)) {
    closeSupplierSelector();
  }
}

function applySupplierOption(option: MasterOption, index: number) {
  if (!canEdit.value) return;
  if (!isEligibleSupplierOption(option)) {
    message.value = `供应商 ${text(option.code)} 未审核或已禁用，不能用于采购申请`;
    return false;
  }
  const line = entryLines.value[index];
  if (!line) {
    return false;
  }
  closeSupplierLookup();
  line.supplierCode = text(option.code);
  line.supplierName = text(option.name);
  line.supplierId = option.id;
  void lookup(tradeForm,line as unknown as OrderLineForm);
  markDirty();
  return true;
}

function handleSupplierInput(keyword: string, index: number) {
  if (!canEdit.value) return;
  const line = entryLines.value[index];
  if (!line || !isDraft.value) {
    return;
  }
  clearPrice(line as unknown as OrderLineForm);
  line.supplierId=undefined;
  line.supplierName = "";
  markDirty();
  void searchSupplierOptions(keyword, index);
}

async function searchSupplierOptions(keyword: string, index: number) {
  if (!canEdit.value) return;
  const requestEpoch = accessEpoch;
  if (!isDraft.value || !entryLines.value[index]) {
    return;
  }
  if (supplierLookupCloseTimer != null) {
    window.clearTimeout(supplierLookupCloseTimer);
    supplierLookupCloseTimer = undefined;
  }
  activeSupplierLookupIndex.value = index;
  supplierLookupOptions.value = [];
  supplierLookupCursor.value = 0;
  const requestSeq = supplierLookupRequestSeq + 1;
  supplierLookupRequestSeq = requestSeq;
  const result = await fetchListRows("supplier-master-selector", {
    keyword,
    status: "启用",
    page: 1,
    pageSize: 20,
    columnFilters: {
      auditStatus: { operator: "等于", value: "已审核" }
    }
  });
  if (!accessStillCurrent(requestEpoch, "create") || requestSeq !== supplierLookupRequestSeq || activeSupplierLookupIndex.value !== index) {
    return;
  }
  supplierLookupOptions.value = result.ok && result.data
    ? result.data.rows.map(masterRowToSupplierOption).filter(isEligibleSupplierOption)
    : [];
  supplierLookupCursor.value = supplierLookupOptions.value.length ? 0 : -1;
}

function handleSupplierKeydown(event: KeyboardEvent, index: number) {
  if (!canEdit.value) return;
  if (event.isComposing) {
    return;
  }
  if (event.key === "Escape") {
    closeSupplierLookup();
    return;
  }
  if (activeSupplierLookupIndex.value !== index || !supplierLookupOptions.value.length) {
    return;
  }
  if (event.key === "ArrowDown") {
    event.preventDefault();
    supplierLookupCursor.value = Math.min(supplierLookupCursor.value + 1, supplierLookupOptions.value.length - 1);
    return;
  }
  if (event.key === "ArrowUp") {
    event.preventDefault();
    supplierLookupCursor.value = Math.max(supplierLookupCursor.value - 1, 0);
    return;
  }
  if (event.key === "Enter" || (event.key === "Tab" && !event.shiftKey)) {
    event.preventDefault();
    const option = supplierLookupOptions.value[supplierLookupCursor.value] ?? supplierLookupOptions.value[0];
    if (option) {
      selectInlineSupplier(option, index);
    }
  }
}

function selectInlineSupplier(option: MasterOption, index: number) {
  if (!canEdit.value) return;
  applySupplierOption(option, index);
}

function closeSupplierLookupLater() {
  if (supplierLookupCloseTimer != null) {
    window.clearTimeout(supplierLookupCloseTimer);
  }
  supplierLookupCloseTimer = window.setTimeout(() => closeSupplierLookup(), 120);
}

function closeSupplierLookup() {
  supplierLookupRequestSeq += 1;
  activeSupplierLookupIndex.value = null;
  supplierLookupOptions.value = [];
  supplierLookupCursor.value = 0;
  if (supplierLookupCloseTimer != null) {
    window.clearTimeout(supplierLookupCloseTimer);
    supplierLookupCloseTimer = undefined;
  }
}

function masterRowToSupplierOption(row: Record<string, unknown>): MasterOption {
  const option: MasterOption = { code: "", name: "" };
  Object.entries(row).forEach(([key, value]) => {
    option[key] = value == null ? "" : String(value);
  });
  option.id = row.id == null ? undefined : String(row.id);
  option.code = text(row.code);
  option.name = text(row.name);
  return option;
}

function isEligibleSupplierOption(option: MasterOption) {
  return Boolean(option.code)
    && text(option.auditStatus) === "已审核"
    && text(option.status) === "启用";
}

async function save() {
  if (!canSave.value) return;
  const requestEpoch = accessEpoch;
  if (!isDraft.value) {
    return;
  }
  if (!hasValidLines.value) {
    message.value = "采购申请必须保留至少一行，且申请数量必须大于 0。";
    return;
  }
  const invalid=checkTrade(tradeForm);
  if (invalid) { message.value=invalid; return; }
  busy.value=true;
  const result = await savePurchaseRequisitionDraft({
    requestId:form.billNo?undefined:requestKey.get(),remark:form.remark,
    billNo: form.billNo,
    currency:tradeForm.currency, exchangeRate:tradeForm.exchangeRate,
    documentId: form.documentId, expectedVersion: optionalNumber(form.version),
    lines: entryLines.value.map((line) => ({
      ...pricePayload(line as unknown as OrderLineForm),
      ...(!form.billNo?{priceSource:undefined}:{}),
      id: line.id||undefined,
      productId:manual.value?line.productId:undefined,productCode:manual.value?line.productCode:undefined,
      warehouseCode:line.warehouseCode,needDate:line.needDate||null,planDeliveryDate:line.planDeliveryDate||null,
      lineRemark:line.lineRemark,supplierId:line.supplierId||undefined,
      qty: String(line.qty),
      supplierCode: line.supplierCode.trim()
    }))
  });
  busy.value=false;
  if (!accessStillCurrent(requestEpoch, "create")) return;
  if (!result.ok || !result.data) {
    message.value = result.message || "采购申请保存失败。";
    return;
  }
  applyDetail(result.data);
  message.value = `采购申请已保存：${form.billNo}`;
  emit("clearDirty");
}

async function audit() {
  if (!canAudit.value) return;
  const requestEpoch = accessEpoch;
  if (!form.billNo || props.dirty || !isDraft.value) {
    return;
  }
  const result = await auditPurchaseRequisition(form.billNo, form.documentId, form.version);
  if (!accessStillCurrent(requestEpoch, "audit")) return;
  applyLifecycleResult(result, "采购申请已审核");
}

async function reverse() {
  if (!canReverse.value) return;
  const requestEpoch = accessEpoch;
  if (!form.billNo || props.dirty || status.value !== "AUDITED") {
    return;
  }
  const result = await reversePurchaseRequisition(form.billNo, form.documentId, form.version);
  if (!accessStillCurrent(requestEpoch, "reverse")) return;
  applyLifecycleResult(result, "采购申请已反审核，状态回到草稿");
}

function applyLifecycleResult(
  result: { ok: boolean; message: string; data?: PurchaseRequisitionDetail },
  successMessage: string
) {
  if (!result.ok || !result.data) {
    message.value = result.message || "采购申请状态处理失败。";
    return;
  }
  applyDetail(result.data);
  message.value = successMessage;
  emit("clearDirty");
}

function applyDetail(detail: PurchaseRequisitionDetail) {
  const document = detail.document;
  converting.value=productOpen.value=false;
  manual.value=document.sourceType==="MANUAL";
  form.remark=document.remark||"";
  legacyUnknown.value = !manual.value && document.sourceType!=="PRODUCTION_PLAN";
  form.billNo = text(document.billNo);
  Object.assign(tradeForm,sourceFx(document),{billNo:form.billNo});
  form.sourcePlanNo = text(document.sourcePlanNo);
  form.billDate = text(document.billDate);
  form.department = text(document.department);
  form.documentId = text(document.id);
  form.version = text(document.version);
  status.value = text(document.status) || "DRAFT";
  const lines = Array.isArray(detail.lines) ? detail.lines.map(lineFromData) : [];
  entryLines.value.forEach(invalidate);
  entryLines.value.splice(0, entryLines.value.length, ...lines);
}

function lineFromData(line: PurchaseRequisitionLine): PurchasePlanningEntryLine {
  return {
    ...line, ...snapshot(line),
    localId: text(line.id) || crypto.randomUUID(),
    id: text(line.id),
    lineNo: line.lineNo,
    sourceLevel: line.sourceLevel,
    sourceBomCode: text(line.sourceBomCode),
    sourceBomLineNo: line.sourceBomLineNo,
    productCode: text(line.productCode),
    productName: text(line.productName),
    spec: text(line.spec),
    unit: text(line.unit),
    qty: String(line.qty ?? ""),
    orderedQty: line.orderedQty,
    plannedQty: line.plannedQty,
    remainingQty: line.remainingQty,
    warehouseCode: text(line.warehouseCode),
    planDeliveryDate: text(line.planDeliveryDate),
    supplierCode: text(line.supplierCode),
    supplierName: text(line.supplierName)
  };
}

function backendStatusLabel(value: string) {
  if (value==="VOID") return "已作废";
  if (value === "AUDITED") {
    return "已审核";
  }
  if (value === "REVERSED") {
    return "已反审核";
  }
  return "草稿";
}

function numberValue(value: unknown) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function optionalNumber(value: unknown) {
  if (value == null || value === "") {
    return undefined;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function text(value: unknown) {
  return value == null ? "" : String(value);
}



defineExpose({ startNew, loadDocument });
</script>

<style scoped>
.purchase-requisition-form {
  min-width: 1180px;
}

.purchase-requisition-fields {
  grid-template-columns: repeat(4, minmax(190px, 1fr));
}
</style>
