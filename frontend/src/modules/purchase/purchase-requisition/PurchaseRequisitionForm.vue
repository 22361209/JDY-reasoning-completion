<template>
  <ActionConfirm ref="actionConfirm" />
  <StandardDocument @printed="form.printCount=Math.max(form.printCount??0,$event)" :trade-form="tradeForm"
    :confirmation-context="() => form.billNo"
    v-if="canRead"
    :can-create="canCreate && !busy"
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
    :can-void="canRetire"
    :can-delete="canRetire && manual"
    :can-output="canOutput"
    :print-target="{type:'purchase-requisition',billNo:form.billNo,version:form.version+':'+status,mode:tradeForm.outputMode}"
    @export-document="runOutput('export.csv')"
    :show-create="canCreate" @create="startNew"
    :show-audit="true"
    :show-reverse="true"
    :show-red-reverse="false"
    :show-void="canRetire" @void-document="retire(true)"
    :show-close="false"
    :show-unclose="false"
    :show-freeze="false"
    :show-unfreeze="false"
    :show-delete="canRetire && manual" @delete-document="retire(false)"
    :show-push-down="canConvert" :can-push-down="canConvert" push-down-label="生成采购订单" @push-down="converting=true"
    :show-export="true"
    :show-print="true"
    data-testid="purchase-requisition-form"
    :save-for-new="save"
    @save="save"
    @audit="audit"
    @reverse="reverse"
  >
    <div class="form-layout purchase-requisition-form">
      <section class="form-head-fields ordered-doc-head purchase-requisition-fields purchase-fields" :class="{ 'compact-fields': fieldsCollapsed }">
        <FieldCollapse v-model="fieldsCollapsed" />
        <label>
          单据编号
          <input v-model="form.billNo" data-testid="purchase-requisition-bill-no" readonly placeholder="保存后自动生成" />
          <BillNumberCopy :bill-no="form.billNo" />
        </label>
        <label>
          单据日期
          <input v-model="form.billDate" data-testid="purchase-requisition-bill-date" readonly />
        </label>
        <DocumentFacts :bill-no="form.billNo" :maker="form.createdByName" :count="form.printCount">
          <TradeBar v-if="!fieldsCollapsed" :form="tradeForm" :editable="canEdit" @dirty="markDirty" />
        </DocumentFacts>
        <label>
          部门
          <input v-model="form.department" data-testid="purchase-requisition-department" readonly />
        </label>
        <label v-show="!fieldsCollapsed">
          来源生产计划
          <input v-model="form.sourcePlanNo" data-testid="purchase-requisition-source-plan-no" readonly />
        </label>
        <label v-show="!fieldsCollapsed" data-field="remark">单据备注 <textarea rows="1" v-model="form.remark" :disabled="!canEdit" @input="markDirty" /></label>
      </section>

      <div v-if="generated.length">
        <details><summary>本次生成 {{ generated.length }} 张订单</summary>
          <button v-for="order in generated" :key="order.id" @click="emit('openOrder',order.billNo)">{{ order.billNo }}</button>
        </details>
      </div>
      <div v-if="manual && canEdit && !entryLines.length" class="requisition-tools">
        <AppButton size="xs" variant="link" type="button" @click="selectReplacement(-1, true)">添加物料</AppButton>
        <input data-testid="paste-start" placeholder="在此粘贴编码和数量" aria-label="在此粘贴编码和数量" />
      </div>
      <PurchasePlanningEntryTable
        mode="requisition" :manual-entry="manual" @replace-product="selectReplacement"
        :lines="entryLines" :can-output="canOutput" :trade-form="tradeForm"
        :is-draft="canEdit" :show-execution="status === 'AUDITED'"
        :supplier-options="supplierLookupOptions"
        :active-supplier-lookup-index="activeSupplierLookupIndex"
        :supplier-lookup-cursor="supplierLookupCursor"
        @mark-dirty="markDirty"
        @insert-line="selectReplacement($event, true)"
        @remove-line="removeLine"
        @open-supplier-selector="openSupplierSelector"
        @search-supplier-options="searchSupplierOptions"
        @handle-supplier-input="handleSupplierInput"
        @handle-supplier-keydown="handleSupplierKeydown"
        @close-supplier-lookup-later="closeSupplierLookupLater"
        @select-supplier-option="selectInlineSupplier"
      >
        <template #pricing>已定价小计 {{ amounts.subtotal }} · 待定价 {{ amounts.missing }} 行</template>
      </PurchasePlanningEntryTable>
    </div>
  </StandardDocument>

  <RequisitionConversion v-if="converting && canRead" @converted="converted" :no="form.billNo" :id="form.documentId"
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
  <PurchaseConflict v-if="canRead && versionConflict && form.billNo"
    type="purchaseRequisition" :bill-no="form.billNo" :version="form.version"
    @reload="loadDocument(form.billNo)" />
</template>

<script setup lang="ts">
import { useLineStockPreview, stockTarget } from "../../documents/useLineStockPreview";
import DocumentFacts from "../../../components/DocumentFacts.vue";
import FieldCollapse from "../../../components/FieldCollapse.vue";
import ActionConfirm from "../../../components/ActionConfirm.vue";
import { clientUuid } from "../../../services/clientUuid.ts";
import TradeBar from "../../../components/TradeBar.vue";
import RequisitionConversion from "./RequisitionConversion.vue";
import { retireRequest } from "../../../services/purchasePlanningApi";
import { validEntry, summary, canGenerate, retryKey } from "../../../app/requisition";
import PurchaseConflict from "../PurchaseConflict.vue";
import BillNumberCopy from "../../../components/BillNumberCopy.vue";
import { provide, onMounted, onBeforeUnmount, watch, computed, reactive, ref } from "vue";
import type { MasterOption } from "../../../components/entry-table/types";
import MasterSelectorDialog from "../../../components/MasterSelectorDialog.vue";
import StandardDocument from "../../../components/StandardDocument.vue";
import { fetchListRows } from "../../../services/listApi";
import {
  auditPurchaseRequisition,
  fetchPurchaseRequisitionDetail,
  reversePurchaseRequisition,
  savePurchaseRequisitionDraft,
  type PurchasePlanningResult,
  type PurchaseRequisitionDetail,
  type PurchaseRequisitionLine
} from "../../../services/purchasePlanningApi";
import PurchasePlanningEntryTable, { type PurchasePlanningEntryLine } from "./PurchasePlanningEntryTable.vue";

import { hasDocumentPermission, type DocumentPermissionAction } from "../../../app/documentPermissions";
import { useTabStore } from "../../../stores/tabs";
import { useSessionStore } from "../../../stores/session";

const actionConfirm = ref<InstanceType<typeof ActionConfirm>>();
const props = defineProps<{
  cache:{value:string;available:()=>boolean;settling:(busy:boolean)=>void};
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
const ownerTab=useTabStore().activeTab.value;
const active = ref(true);
const productOpen=ref(false);
const converting=ref(false);
const manual=ref(false);
const busy=ref(false);
let busyOwner: symbol | undefined;
function beginRequest() {
  const owner=busyOwner=Symbol();
  busy.value=true;
  return () => {
    if (busyOwner!==owner) return;
    busyOwner=undefined;
    busy.value=false;
  };
}
watch(busy, value=>{ props.cache.settling(value); },{flush:"sync"});
const versionConflict=ref(false);
const requestKey=retryKey();
const canRead = computed(() => hasAction("read"));
const canCreate = computed(() => hasAction("create"));
import { readScope } from "../../../services/readScope";
const detailRead=readScope();
let accessEpoch = 0;
let keepPendingDraft=false;
function hasAction(action: DocumentPermissionAction) {
  return active.value && hasDocumentPermission(session.hasPermission, "purchaseRequisition", action);
}
function accessStillCurrent(epoch: number, action: DocumentPermissionAction = "read") {
  return epoch === accessEpoch && hasAction(action);
}
watch(() => JSON.stringify([session.masterDataSessionKey.value, session.accountSetId.value || session.accountSetCode.value, canRead.value, canCreate.value, [...new Set(session.permissionCodes.value.filter(code=>code.startsWith("purchase.order.")))].sort()]), () => {
  entryLines.value.forEach(invalidate);
  converting.value=productOpen.value=false;
  actionConfirm.value?.cancel();
  detailRead.cancel();
  accessEpoch += 1;
  versionConflict.value=false;
  generated.value=[];
  if (!busy.value && !props.dirty) requestKey.reset();
  closeSupplierLookup(); closeSupplierSelector();
  if (canCreate.value) keepPendingDraft=false;
  else if (busy.value && props.dirty) keepPendingDraft=true;
  if (canRead.value && !canCreate.value && props.dirty && !busy.value && !keepPendingDraft) {
    emit("clearDirty");
    if (form.billNo) {
      void loadDocument(form.billNo);
    } else {
      entryLines.value = [];
      message.value = "录入权限已撤销，已退出编辑状态。";
    }
  }
}, { flush: "sync" });
const sessionKey=()=>JSON.stringify([session.masterDataSessionKey.value,session.accountSetId.value]);
const mountedKey=sessionKey();
const generated=ref<Array<{id:string;billNo:string}>>([]);
onBeforeUnmount(()=>{
  actionConfirm.value?.cancel();
  detailRead.cancel();
  if (props.cache.available() && canRead.value && sessionKey()===mountedKey) {
    const {billNo,currency,exchangeRate,fxStatus}=tradeForm;
    props.cache.value=JSON.stringify({key:mountedKey,form,trade:{billNo,currency,exchangeRate,fxStatus},
      lines:entryLines.value,status:status.value,manual:manual.value,legacy:legacyUnknown.value,
      message:message.value,versionConflict:versionConflict.value,orders:generated.value,request:requestKey.peek(),refresh:busy.value && !props.dirty});
  }
  entryLines.value.forEach(invalidate);
  active.value=false;
  accessEpoch++;
  closeSupplierLookup();
  closeSupplierSelector();
});
onMounted(()=>{
  if (!props.cache.value || !canRead.value) return;
  const saved=JSON.parse(props.cache.value);
  props.cache.value="";
  if (saved.key!==mountedKey) return;
  Object.assign(form,saved.form);
  Object.assign(tradeForm,saved.trade);
  entryLines.value=saved.lines;
  status.value=saved.status;
  manual.value=saved.manual;
  legacyUnknown.value=saved.legacy;
  message.value=saved.message;
  versionConflict.value=saved.versionConflict;
  generated.value=saved.orders;
  requestKey.restore(saved.request);
  if (!props.dirty && !busy.value && form.billNo
      && !ownerTab.stale && !ownerTab.loadingDetail && !ownerTab.pendingWrites && !ownerTab.settling && !ownerTab.externallyDeleted) void loadDocument(form.billNo);
});
function converted(orders:typeof generated.value) {
  generated.value=orders;
  void loadDocument(form.billNo);
}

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

const fieldsCollapsed = ref(false);
const form = reactive({
  billNo: "",
  sourcePlanNo: "",
  createdByName:"",printCount:0,
  billDate: session.accountToday.value,
  department: "",
  documentId: "", version: "", remark:""
});
import { useTradeOutput } from "../../../services/tradeOutput";
import { invalidate, sourceFx, snapshot, pricePayload, lookup, canLookup, clearPrice, checkTrade } from "../../../app/trade";
import type { OrderForm, OrderLineForm } from "../../../app/documentModel";
const canOutput=computed(()=>canRead.value && !!form.billNo && !props.dirty && ["DRAFT","AUDITED"].includes(status.value));
const entryLines = ref<PurchasePlanningEntryLine[]>([]);
useLineStockPreview("purchaseRequisition", () => canRead.value, () => [form.billNo, status.value, form.version],
  () => entryLines.value.map(line => stockTarget(line)));
const tradeForm=reactive({tradeType:"purchaseRequisition", billNo:"",currency:"CNY",exchangeRate:"1",lines:entryLines}) as unknown as OrderForm;
const runOutput=useTradeOutput(()=>tradeForm,()=>canOutput.value);

const statusLabel = computed(() => backendStatusLabel(status.value));
const isDraft = computed(() => !legacyUnknown.value && status.value === "DRAFT");
const canEdit = computed(() => isDraft.value && canCreate.value && !busy.value);
const canConvert=computed(()=>!busy.value && canRead.value && canCreate.value &&
  canGenerate(hasDocumentPermission(session.hasPermission,"purchaseOrder","read"),
  hasDocumentPermission(session.hasPermission,"purchaseOrder","create"),
  manual.value?"MANUAL":legacyUnknown.value?"LEGACY_UNKNOWN":"PRODUCTION_PLAN",status.value,props.dirty));
const canRetire=computed(()=>hasAction("delete") && isDraft.value && !!form.billNo && !props.dirty && !busy.value);
const amounts=computed(()=>summary(entryLines.value));
const quantityError=computed(()=>{
  if (!canEdit.value) return "";
  if (!entryLines.value.length) return manual.value ? "" : "生产请购必须至少保留一行。";
  const row=entryLines.value.find(l=>!validEntry(l,manual.value));
  if (!row) return "";
  const cap=row.sourceLimit==null?"":`，不能超过来源上限 ${row.sourceLimit}`;
  return `第 ${entryLines.value.indexOf(row) + 1} 行数量须为正数，最多十二位整数、四位小数${cap}。`;
});
const canSave = computed(() => (manual.value || Boolean(form.billNo)) && canEdit.value);
const canAudit = computed(() => !busy.value && tradeForm.fxStatus !== "LEGACY_UNKNOWN" && hasAction("audit") && Boolean(form.billNo) && !props.dirty && isDraft.value);
const canReverse = computed(() => !busy.value && !legacyUnknown.value && hasAction("reverse") && Boolean(form.billNo) && !props.dirty && status.value === "AUDITED");

function startNew() {
  closeSupplierLookup();
  closeSupplierSelector();
  if(!canCreate.value) return;
  ++accessEpoch;
  busyOwner=undefined;
  busy.value=false;
  requestKey.reset();
  generated.value=[];
  entryLines.value.forEach(invalidate);
  entryLines.value=[];
  Object.assign(form,{billNo:"",documentId:"",version:"",sourcePlanNo:"",department:"",billDate:session.accountToday.value,remark:""});
  Object.assign(tradeForm,{billNo:"",currency:"CNY",exchangeRate:"1",fxStatus:"KNOWN"});
  manual.value=true;
  status.value="DRAFT";
  legacyUnknown.value=false;
  converting.value=productOpen.value=false;
  emit("clearDirty");
}

let replacement: (typeof entryLines.value)[number] | undefined;
let inserting = false;
function selectReplacement(index:number, insert = false) {
  if (!manual.value || !canEdit.value) return;
  replacement = entryLines.value[index];
  inserting = insert;
  productOpen.value=true;
}
function addProduct(option:MasterOption) {
  if (!canEdit.value || !manual.value) return;
  productOpen.value=false;
  const index = replacement ? entryLines.value.indexOf(replacement) : -1;
  if (replacement && index < 0) return;
  const current = inserting ? undefined : replacement;
  if (current) {
    Object.assign(current,{productId:option.id,productCode:option.code,productName:option.name,
      spec:option.spec||"",unit:option.unit||""});
    clearPrice(current as unknown as OrderLineForm);
    if(current.supplierId) void lookup(tradeForm,current as unknown as OrderLineForm);
  } else entryLines.value.splice(index + 1, 0, {localId:clientUuid(),id:"",lineNo:index+2,
    productId:option.id,productCode:option.code,productName:option.name,spec:option.spec||"",unit:option.unit||"",
    qty:"1",warehouseCode:"",planDeliveryDate:"",supplierCode:"",supplierName:"",unitPrice:null,taxRate:"13"});
  markDirty();
}

async function retire(voided:boolean) {
  if(!canRetire.value) return;
  const reason=voided?window.prompt("请输入作废原因")?.trim():undefined;
  if(voided?!reason:!window.confirm("确认删除此手工草稿？")) return;
  const epoch=++accessEpoch;
  const release=beginRequest();
  try {
    const res=await retireRequest(form.billNo,form.documentId,form.version,reason);
    if(!accessStillCurrent(epoch,"delete")) return;
    versionConflict.value=res.versionConflict===true;
    if(!res.ok) message.value=res.message;
    else if(voided) await loadDocument(form.billNo);
    else { status.value="DELETED"; emit("showExisting"); }
  } finally { release(); }
}

async function loadDocument(billNo: string) {
  if (!canRead.value) return false;
  const requestEpoch = ++accessEpoch;
  closeSupplierLookup();
  closeSupplierSelector();
  const requestSeq = detailRequestSeq + 1;
  detailRequestSeq = requestSeq;
  const release=beginRequest();
  try {
    const result = await detailRead.run(signal=>fetchPurchaseRequisitionDetail(billNo,signal));
    if (!accessStillCurrent(requestEpoch) || requestSeq !== detailRequestSeq) {
      return false;
    }
    if (!result) { message.value="详情读取超时，请重试"; return false; }
    versionConflict.value=result.versionConflict===true;
    if (!result.ok || !result.data) {
      message.value = result.message || "采购申请加载失败。";
      return false;
    }
    applyDetail(result.data);
    message.value = "";
    emit("clearDirty");
    return form.billNo===billNo;
  } finally { release(); }
}

function markDirty() {
  if (!canEdit.value) return;
  requestKey.reset();
  emit("markDirty");
  versionConflict.value=false;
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
  clearPrice(line as unknown as OrderLineForm,!canLookup(tradeForm) && line.priceSource==="MANUAL");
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
  const accountAtSearch=session.accountSetId.value;
    const result = await masterSearch(entryLines,signal=>fetchListRows("supplier-master-selector", {
    keyword,
    status: "启用",
    page: 1,
    pageSize: 20,
    columnFilters: {
      auditStatus: { operator: "等于", value: "已审核" }
    }
  },{signal}));
  if(accountAtSearch!==session.accountSetId.value) return;
  if (!result || !accessStillCurrent(requestEpoch, "create") || requestSeq !== supplierLookupRequestSeq || activeSupplierLookupIndex.value !== index) {
    return;
  }
  supplierLookupOptions.value = result.ok && result.data
    ? result.data.rows.map(masterRowToSupplierOption).filter(isEligibleSupplierOption)
    : [];
  supplierLookupCursor.value = supplierLookupOptions.value.length ? 0 : -1;
}

function handleSupplierKeydown(event: KeyboardEvent, index: number) {
  if (!canEdit.value) return;
  if ((event.isComposing || event.keyCode===229)) {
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

onBeforeUnmount(()=>cancelSearch(entryLines));
function closeSupplierLookupLater() {
  cancelSearch(entryLines);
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

const validation = ref(0);
provide("document-validation", validation);
async function save() {
  message.value = "";
  if (!canSave.value) return;
  const requestEpoch = ++accessEpoch;
  const invalid = quantityError.value || (!entryLines.value.length ? "请至少添加一行请购物料。" : checkTrade(tradeForm));
  if (invalid) { validation.value++; message.value=invalid; return; }
  const release=beginRequest();
  try {
    const result = await savePurchaseRequisitionDraft({
      requestId:form.billNo?undefined:requestKey.get(),remark:form.remark,
      billNo: form.billNo,
      currency:tradeForm.currency, exchangeRate:tradeForm.exchangeRate,
      documentId: form.documentId, expectedVersion: optionalNumber(form.version),
      lines: entryLines.value.map((line) => ({
        ...pricePayload(line as unknown as OrderLineForm),
        id: line.id||undefined,
        productId:manual.value?line.productId:undefined,productCode:manual.value?line.productCode:undefined,
        warehouseCode:line.warehouseCode,needDate:line.needDate||null,planDeliveryDate:line.planDeliveryDate||null,
        lineRemark:line.lineRemark,supplierId:line.supplierId||undefined,
        qty: String(line.qty),
        supplierCode: line.supplierCode.trim()
      }))
    });
    if (!accessStillCurrent(requestEpoch, "create")) {
      if (busy.value && active.value && canRead.value && sessionKey()===mountedKey)
        message.value="保存期间权限已变化，草稿已保留，请核对保存结果。";
      return false;
    }
    if (!result) { message.value="详情读取超时，请重试"; return false; }
    versionConflict.value=result.versionConflict===true;
    if (!result.ok || !result.data) {
      message.value = result.message || "采购申请保存失败。";
      return;
    }
    applyDetail(result.data);
    message.value = `采购申请已保存：${form.billNo}`;
    emit("clearDirty");
    return true;
  } catch {
    if (accessStillCurrent(requestEpoch,"create")) message.value="保存响应异常，草稿已保留，请重试。";
    return false;
  } finally { release(); }
}

async function audit() {
  message.value = "";
  if (!canAudit.value) return;
  const requestEpoch = ++accessEpoch;
  const release=beginRequest();
  try {
    const result = await auditPurchaseRequisition(form.billNo, form.documentId, form.version);
    if (!accessStillCurrent(requestEpoch, "audit")) return;
    applyLifecycleResult(result, "采购申请已审核");
  } finally { release(); }
}

async function reverse() {
  const current=accessEpoch, no=form.billNo, version=form.version;
  if (!canReverse.value || !await actionConfirm.value?.ask("反审核将退回草稿，已有下游引用时请先处理关联单据。确认反审核？")) return;
  if (!accessStillCurrent(current,"reverse") || !canReverse.value || no!==form.billNo || version!==form.version) return;
  const requestEpoch = ++accessEpoch;
  const release=beginRequest();
  try {
    const result = await reversePurchaseRequisition(form.billNo, form.documentId, form.version);
    if (!accessStillCurrent(requestEpoch, "reverse")) return;
    applyLifecycleResult(result, "采购申请已反审核，状态回到草稿");
  } finally { release(); }
}

function applyLifecycleResult(
  result: PurchasePlanningResult<PurchaseRequisitionDetail>,
  successMessage: string
) {
  if (!result) { message.value="详情读取超时，请重试"; return false; }
  versionConflict.value=result.versionConflict===true;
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
  if (form.billNo!==document.billNo) {
    generated.value=[];
    converting.value=false;
    requestKey.reset();
  }
  productOpen.value=false;
  manual.value=document.sourceType==="MANUAL";
  form.remark=document.remark||"";
  legacyUnknown.value = !manual.value && document.sourceType!=="PRODUCTION_PLAN";
  form.billNo = text(document.billNo);
  Object.assign(tradeForm,sourceFx(document),{billNo:form.billNo});
  form.sourcePlanNo = text(document.sourcePlanNo);
  form.printCount=Number(document.printCount ?? 0);
  form.createdByName=text(document.createdByName);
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
    localId: text(line.id) || clientUuid(),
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

import { cancelSearch, masterSearch } from "../../entry/useMasterTypeahead";
import { useEntryGrid } from "../../entry/useEntryPaste";
useEntryGrid({mode:()=>"BOTH",emptyPaste:()=>manual.value,rows:()=>entryLines.value,editable:()=>canEdit.value,dirty:markDirty,
  paste:index=>({documentType:"purchaseRequisition",
    validate:(_code,_qty,price)=>!manual.value && price ? "生产来源请购不能粘贴单价" : "",
    apply(items){
    if(!manual.value){
      if(items.some(item=>item.unitPrice!=null)) return "生产来源请购不能粘贴单价";
      if(items.some((item,i)=>entryLines.value[index+i]?.productCode!==item.productCode)) return "物料必须逐行匹配来源";
      items.forEach((item,i)=>entryLines.value[index+i].qty=String(item.qty));
    } else {
      entryLines.value.splice(index,items.length,...items.map((item,i)=>({localId:clientUuid(),id:"",lineNo:index+i+1,
        productId:item.productId??"",productCode:item.productCode,productName:item.productName??"",spec:item.spec??"",unit:item.unit??"",
        qty:String(item.qty),warehouseCode:item.warehouseCode,planDeliveryDate:"",supplierCode:entryLines.value[index+i]?.supplierCode??"",supplierName:entryLines.value[index+i]?.supplierName??"",supplierId:entryLines.value[index+i]?.supplierId,
        priceSource:item.unitPrice==null?"UNPRICED" as const:"MANUAL" as const,
        unitPrice:item.unitPrice==null?null:String(item.unitPrice),taxRate:"13"})));
    }
    markDirty();
  }})});
</script>

<style scoped>
.purchase-requisition-form {
  min-width: 0;
}

.requisition-tools { display:flex; align-items:center; gap:12px; padding-inline:12px; background:white; }
.requisition-tools input { padding:3px 8px; border:1px solid var(--uc-border); border-radius:4px; }
</style>
