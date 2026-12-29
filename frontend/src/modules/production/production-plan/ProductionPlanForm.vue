<template>
  <ActionConfirm ref="actionConfirm" />
  <ProductionConflict v-if="showProductionConflict(canRead, versionConflict, form.billNo)" type="productionPlan" :bill-no="form.billNo"
    :version="expectedVersion" @reload="loadPlan(form.billNo)" />
  <StandardDocument @printed="form.printCount=Math.max(form.printCount??0,$event)"
    :confirmation-context="() => form.billNo"
    v-if="canRead"
    :can-create="canCreate && !saving && !pushing"
    :title="title"
    subtitle=""
    :show-subtitle="false"
    :status-label="statusLabel"
    status-class="form"
    :locked="false"
    :dirty="dirty"
    :message="displayMessage"
    :can-save="canSave"
    :can-audit="canAudit"
    :can-reverse="canReverse"
    :can-void="false"
    :can-delete="canDeleteDraft" @delete-document="deleteDraft"
    :can-output="canRead && !!form.billNo && ['DRAFT','AUDITED'].includes(status)"
    :print-target="{type:'production-plan',billNo:form.billNo,version:String(expectedVersion ?? '')+':'+status}"
    :show-audit="true"
    :show-reverse="true"
    :show-red-reverse="false"
    :show-void="false"
    :show-close="false"
    :show-unclose="false"
    :show-freeze="false"
    :show-unfreeze="false"
    :show-delete="hasAction('delete')"
    :show-export="false"
    :show-print="true"
    :show-push-down="canPushDown"
    :can-push-down="canPushDown"
    push-down-label="下推"
    push-down-test-id="production-plan-push-down"
    data-testid="production-plan-form"
    @create="startNew"
    :save-for-new="save"
    @save="save"
    @audit="audit"
    @reverse="reverse"

  >
    <div class="form-layout production-plan-form">
      <section class="form-head-fields ordered-doc-head production-plan-fields">
        <FieldCollapse v-model="collapsed" />
        <label>
          单据编号
          <input v-model.trim="form.billNo" data-testid="production-plan-bill-no" readonly placeholder="保存后自动生成" />
          <BillNumberCopy :bill-no="form.billNo" />
        </label>
        <DocumentFacts :bill-no="form.billNo" :maker="form.createdByName" :count="form.printCount" :date="form.billDate || ''" />
        <label>
          来源类型
          <select :value="form.sourceType" data-testid="production-plan-source-type" :disabled="!canEdit" @change="changeSource">
            <option value="SELF">自发计划</option>
            <option value="SALES" :disabled="!canSales">销售需求</option>
          </select>
        </label>
        <label>
          统一完工仓库
          <input v-model.trim="form.warehouseCode" data-testid="production-plan-default-warehouse-code" :disabled="!canEdit" placeholder="可空；优先取分录或母件默认仓库" @input="markDirty" />
        </label>
        <label>
          统一生产部门
          <WorkshopInput :code="form.departmentCode" data-testid="production-plan-default-department-code" :disabled="!canEdit"
            @change="form.departmentCode=$event.departmentCode; markDirty()" />
        </label>
        <label v-if="!collapsed && form.sourceType==='SELF'" data-field="remark">单据备注<textarea rows="1" v-model="form.planReason" maxlength="1000" :disabled="!canEdit" @input="markDirty"/></label>
        <span v-if="legacySales">历史销售计划未关联订单行</span>
        <div v-if="!collapsed && (historyReference || (status==='AUDITED' && signers))" class="signers">
          <p v-if="status === 'AUDITED' && signers">{{ signers }}</p>
          <p v-if="historyReference">现名参考　{{ historyReference }}</p>
        </div>
      </section>
      <ProductionPreviewPanel v-if="planId && status==='AUDITED' && !dirty && canRead" :key="planId" :plan-id="planId"
        ref="panel" :pending="pushing" :can-tasks="canTasks" :can-buy="canBuy" @generate="generate" />
      <ProductionPlanEntryTable ref="planGrid"
        :can-sales="canSales" :sales="form.sourceType==='SALES'" @pick-source="openSources"
        :lines="entryLines"
        :is-draft="canEdit"
        :product-options="productLookupOptions"
        :product-lookup-message="productLookupMessage"
        :active-product-lookup-index="activeProductLookupIndex"
        :product-lookup-cursor="productLookupCursor"
        @mark-dirty="markDirty"
        @append-line="appendLine"
        @insert-line-after="insertLineAfter"
        @remove-line="removeLine"
        @open-product-selector="openProductSelector"
        @search-product-options="searchProductOptions"
        @handle-product-input="handleProductInput"
        @handle-product-keydown="handleProductKeydown"
        @close-product-lookup-later="closeProductLookupLater"
        @select-product-option="selectInlineProduct"
      />
    </div>
  </StandardDocument>

  <UnifiedSourcePickerModal v-if="sourceIndex!==null && canSales && canEdit" single test-prefix="production-plan"
    :types="[{key:'sales',label:'销售订单'}]" :rows="sourceRows.map(planSource)" :message="sourceNotice"
    :loading="picking || sourceLoading" :remote-pages="{page:sourcePage,hasNext}"
    @page="searchSources" @search="sourceKeyword=$event; resetSearch(); searchSources(1)"
    @confirm="verifyPlanSource" @close="closeSources" />
  <MasterSelectorDialog
    :open="productSelectorOpen"
    type="product"
    product-selection="bomParent"
    title="选择生产计划母件"
    label="物料"
    :keyword="productSelectorKeyword"
    @close="closeProductSelector"
    @select="selectProduct"
  />
</template>

<script setup lang="ts">
import { useLineStockPreview, stockTarget } from "../../documents/useLineStockPreview";
import WorkshopInput from "../WorkshopInput.vue";
import DocumentFacts from "../../../components/DocumentFacts.vue";
import FieldCollapse from "../../../components/FieldCollapse.vue";
import ActionConfirm from "../../../components/ActionConfirm.vue";
import { cancelSearch, masterSearch } from "../../entry/useMasterTypeahead";
import { useTabStore } from "../../../stores/tabs";
import { deleteProductionDraft } from "../../../services/productionApi";
import { rememberForm } from "../../workspace/tabState";

import { resetProductionInteraction } from "../productionInteraction";
import { productionDraftId, resetProductionDraft } from "../../../services/productionRetry";
import { showProductionConflict } from "../productionInteraction";
import ProductionConflict from "../ProductionConflict.vue";
import BillNumberCopy from "../../../components/BillNumberCopy.vue";
import { provide, nextTick, onBeforeUnmount, watch, computed, onMounted, reactive, ref } from "vue";
import { focusAfterEntrySelector } from "../../../components/entry-table/entryFocus";
import type { MasterOption } from "../../../components/entry-table/types";
import MasterSelectorDialog from "../../../components/MasterSelectorDialog.vue";
import ProductionPreviewPanel from "./ProductionPreviewPanel.vue";
import ProductionPlanEntryTable, { type ProductionPlanEntryLine } from "../../../components/ProductionPlanEntryTable.vue";
import StandardDocument from "../../../components/StandardDocument.vue";

import { fetchProductCandidates, candidateLimitMessage } from "../../../services/masterCandidateApi";
import {
  fetchPlanSalesSources,
  fetchCurrentBom,
  auditProductionPlan,
  createProductionPlan,
  fetchProductionPlanDetail,
  confirmProductionPlan,
  reverseProductionPlan
} from "../../../services/productionApi";

import { hasDocumentPermission, type DocumentPermissionAction } from "../../../app/documentPermissions";
import { readScope } from "../../../services/readScope";
import { useSessionStore } from "../../../stores/session";
const planDetailRead = readScope();
let editRevision = 0;
function invalidateDetail() {
  ++editRevision;
  planDetailRead.cancel();
}
const planGrid = ref<InstanceType<typeof ProductionPlanEntryTable>>();
const versionConflict = ref(false);
const pushing = ref(false);

const actionConfirm = ref<InstanceType<typeof ActionConfirm>>();
const props = defineProps<{
  title: string;
  dirty: boolean;
}>();

const emit = defineEmits<{
  markDirty: [];
  clearDirty: [];
  showExisting: [];
}>();

const session = useSessionStore();
const active = ref(true);
const canRead = computed(() => hasAction("read"));
const canCreate = computed(() => hasAction("create"));
let accessEpoch = 0;
function hasAction(action: DocumentPermissionAction) {
  return active.value && hasDocumentPermission(session.hasPermission, "productionPlan", action);
}
function accessStillCurrent(epoch: number, action: DocumentPermissionAction = "read") {
  return epoch === accessEpoch && hasAction(action);
}
const message = ref("");
const validationAttempt = ref(0);
provide("document-validation", validationAttempt);
const hasError = ref(false);
const status = ref("DRAFT");
const productSelectorOpen = ref(false);
const productSelectorLineIndex = ref<number | null>(null);
const productSelectorKeyword = ref("");
const productLookupMessage = ref("");
const productLookupOptions = ref<MasterOption[]>([]);
const activeProductLookupIndex = ref<number | null>(null);
const productLookupCursor = ref(0);
let productLookupRequestSeq = 0;
const productApplyRequestSeq = new Map<string, number>();
let productLookupCloseTimer: number | undefined;
const expectedVersion = ref<string>();
const collapsed = ref(false);
const signers = ref("");
const historyReference = ref("");
const form = reactive({
  createdByName:"", printCount:0, billDate:"",
  billNo: "",
  warehouseCode: "",
  sourceType: "SELF",
  planReason: "",
  departmentCode: ""
});
const entryLines = ref<ProductionPlanEntryLine[]>([blankLine()]);
useLineStockPreview("productionPlan", () => canRead.value, () => [form.billNo, status.value, expectedVersion.value],
  () => entryLines.value.map(line => stockTarget(line, line.warehouseCode.trim() || form.warehouseCode)));

const displayMessage = computed(() => message.value);
const statusLabel = computed(() => backendStatusLabel(status.value));
const isDraft = computed(() => status.value === "DRAFT");
const saving = ref(false);
const canEdit = computed(() => !pushing.value && !saving.value && isDraft.value && canCreate.value);
const requestedLines = computed(() => entryLines.value.filter((line) => line.productCode.trim()));
const planId=ref("");
const legacySales=ref(false);
const canSales=computed(()=>canRead.value && session.hasPermission("sales.order.read"));
import UnifiedSourcePickerModal from "../../../shared/ui-constitution/UnifiedSourcePickerModal.vue";
import { projectSourceRow } from "../../../shared/ui-constitution/sourceProjection";
import { validateBasket, type SourceLine } from "../../../shared/ui-constitution/sourcePickerModel";
const sourceLoading = ref(false);
function planSource(row:SalesLine) {
  return projectSourceRow(row,"sales",row.sourceSalesOrderLineId,"allocatableQty");
}
async function verifyPlanSource([line]: SourceLine[]) {
  if (!line || picking.value || sourceLoading.value) return;
  const epoch=++sourceEpoch;
  sourceLoading.value=true;
  try {
    for (let page=1; ; page++) {
      const response=await fetchPlanSalesSources(page,line.billNo);
      if (epoch!==sourceEpoch || !canSales.value || !canEdit.value) return;
      const rows=(response.data?.rows as SalesLine[]) || [];
      if (!response.ok) { sourceNotice.value=response.message; return; }
      const match=rows.find(row => row.sourceSalesOrderLineId===line.lineId);
      if (match) {
        sourceNotice.value=validateBasket([line],rows.map(planSource));
        if (!sourceNotice.value) { sourceLoading.value=false; await pickSource(match); }
        return;
      }
      if (!response.data?.hasNext || !rows.length) { sourceNotice.value="来源已变化，请重新查询"; return; }
    }
  } finally { if (epoch===sourceEpoch) sourceLoading.value=false; }
}
const picking=ref(false);
const sourceLocalId=ref<string|null>(null);
const sourceIndex=computed(()=>{
  const index=entryLines.value.findIndex(line=>line.localId===sourceLocalId.value);
  return index<0 ? null : index;
});
const sourceKeyword=ref("");
const sourceNotice=ref("");
const sourcePage=ref(1);
const hasNext=ref(false);
type SalesLine=Record<string,string>;
const sourceRows=ref<SalesLine[]>([]);
const canAudit = computed(() => sourceIndex.value===null && !pushing.value && !saving.value && hasAction("audit") && Boolean(form.billNo) && !props.dirty && isDraft.value);
const ownerTab=useTabStore().activeTab.value;
const canDeleteDraft=computed(()=>hasAction("delete") && !props.dirty && !saving.value && !pushing.value
  && Boolean(form.billNo) && expectedVersion.value!=null && isDraft.value);
async function deleteDraft() {
  if (!canDeleteDraft.value) return;
  const epoch=accessEpoch, no=form.billNo, version=expectedVersion.value;
  const reason=await actionConfirm.value?.ask("确认删除草稿 "+no+"？删除后无法恢复。", true);
  if (!reason || !accessStillCurrent(epoch,"delete") || !canDeleteDraft.value || form.billNo!==no || expectedVersion.value!==version) return;
  invalidateDetail();
  saving.value=true;
  try {
    const result=await deleteProductionDraft("plans",no,version,reason);
    if (!accessStillCurrent(epoch,"delete")) return;
    if (!result.ok) { hasError.value=true; message.value=result.message; return; }
    useTabStore().closeNow(ownerTab.id);
  } finally { saving.value=false; }
}
const canReverse = computed(() => !pushing.value && !saving.value && hasAction("reverse") && Boolean(form.billNo) && !props.dirty && status.value === "AUDITED");
const canPushDown = computed(() => false);
const panel=ref<InstanceType<typeof ProductionPreviewPanel>>();
const canTasks=computed(()=>canRead.value && hasDocumentPermission(session.hasPermission,"productionTask","create"));
const canBuy=computed(()=>canRead.value && hasDocumentPermission(session.hasPermission,"purchaseRequisition","create"));
const canSave = computed(() => canEdit.value && sourceIndex.value === null &&
  (form.sourceType !== "SALES" || canSales.value));
let pushToken=0;
function invalidateCommand() {
  pushToken++;
  pushing.value=false;
  resetProductionDraft("productionPlan");
}
const restored=rememberForm({form,message,entryLines,expectedVersion,status,hasError,planId,legacySales,signers,historyReference,versionConflict},()=>form.billNo, computed(()=>saving.value || pushing.value));
let sourceEpoch=0;
function redactSources() {
  if (canSales.value) return;
  closeSources();
  for (const line of entryLines.value) {
    delete line.sourceSalesOrderId;
    delete line.sourceSalesOrderNo;
    delete line.sourceSalesOrderLineId;
    delete line.sourceLine;
    delete line.allocatableQty;
  }
}
watch(canSales,()=>{ if (active.value) redactSources(); },{immediate:true,flush:"sync"});
watch(() => JSON.stringify([session.masterDataSessionKey.value, session.accountSetId.value, session.accountSetCode.value,
  [...new Set(session.permissionCodes.value.filter(code => code.startsWith("production.task.")))].sort()]),
  () => actionConfirm.value?.cancel(), { flush: "sync" });
watch(() => [session.masterDataSessionKey.value, session.accountSetId.value, session.accountSetCode.value, canRead.value,canCreate.value], (next, previous) => {
  // Unmount cancels reads, but the tab still needs its form snapshot.
  if (!active.value) return;
  // Returning from the print frame refreshes the session even when access is unchanged.
  if (previous && next.every((value,index) => value === previous[index])) return;
  if (previous && canRead.value && next.slice(0,3).every((value,index) => value === previous[index])) {
    if (!canCreate.value && !saving.value && !pushing.value) {
      closeSources();
      closeProductLookup();
      closeProductSelector();
      if (props.dirty) {
        if (form.billNo) {
          void loadPlan(form.billNo);
        } else {
          emit("clearDirty");
          entryLines.value = [blankLine()];
          form.planReason = "";
          message.value = "录入权限已撤销，已退出编辑状态。";
        }
      }
    }
    return;
  }
  if (typeof planDetailRead !== "undefined") planDetailRead.cancel();
  resetProductionInteraction(versionConflict,message,() => emit("clearDirty"));
  invalidateCommand();
  accessEpoch += 1;
  closeSources(); planId.value=""; legacySales.value=false; form.planReason="";
  expectedVersion.value = undefined;
  message.value = "";
  Object.assign(form,{billNo:"",departmentCode:"",warehouseCode:"",sourceType:"SELF"});
  entryLines.value = [blankLine()];
  status.value = "DRAFT";
  signers.value = "";
  historyReference.value = "";
  closeProductLookup(); closeProductSelector(); productApplyRequestSeq.clear();
}, { flush: "sync" });
onBeforeUnmount(() => { planDetailRead.cancel(); actionConfirm.value?.cancel(); closeSources(); active.value = false; accessEpoch += 1; closeProductLookup(); closeProductSelector(); productApplyRequestSeq.clear(); });


function closeSources() {
  sourceEpoch++;
  sourceLoading.value=false;
  picking.value=false;
  sourceLocalId.value=null;
  sourceRows.value=[];
  sourceKeyword.value="";
  hasNext.value=false; sourcePage.value=1;
  sourceNotice.value="";
}
function changeSource(event:Event) {
  const input=event.target as HTMLSelectElement;
  if (!canEdit.value || (input.value==="SALES" && !canSales.value) ||
      ((requestedLines.value.length || form.planReason.trim() || entryLines.value.some(line=>line.lineRemark.trim())) && !window.confirm("切换来源会清除当前分录及销售关联，是否继续？"))) {
    input.value=form.sourceType;
    return;
  }
  closeSources();
  closeProductLookup();
  closeProductSelector();
  productApplyRequestSeq.clear();
  form.sourceType=input.value;
  form.planReason="";
  legacySales.value=false;
  entryLines.value=[blankLine()];
  markDirty();
  if (form.sourceType==="SALES") openSources(0);
}
function openSources(index:number) {
  if (!canSales.value || !canEdit.value || form.sourceType!=="SALES") return;
  sourceLocalId.value=entryLines.value[index]?.localId ?? null;
  if (sourceIndex.value===null) return;
  void searchSources(1);
}
function resetSearch() {
  sourceEpoch++;
  sourcePage.value=1;
  sourceRows.value=[];
  hasNext.value=false;
  sourceNotice.value="";
}
async function searchSources(page:number) {
  if (picking.value || sourceIndex.value===null) return;
  const epoch=++sourceEpoch;
  sourceLoading.value=true;
  sourceNotice.value="查询中…";
  const response=await fetchPlanSalesSources(page,sourceKeyword.value);
  if (epoch!==sourceEpoch || !canSales.value || !canEdit.value) return;
  sourceLoading.value=false;
  if (!response.ok) { sourceNotice.value=response.message; return; }
  sourcePage.value=page;
  hasNext.value=Boolean(response.data?.hasNext);
  sourceRows.value=(response.data?.rows as SalesLine[]) || [];
  sourceNotice.value=sourceRows.value.length?"":"暂无可分配销售行";
}
async function pickSource(row:SalesLine) {
  const index=sourceIndex.value;
  if (picking.value || index===null || !canSales.value || !canEdit.value) return;
  const original=entryLines.value[index];
  if (!original) { closeSources(); return; }
  if (original.sourceSalesOrderLineId && !window.confirm("替换原销售行和计划数量？")) return;
  const epoch=++sourceEpoch;
  picking.value=true;
  sourceNotice.value="正在核对当前 BOM…";
  const response=await resolveCurrentBom(row.productCode);
  if (epoch!==sourceEpoch) return;
  picking.value=false;
  if (!canSales.value || !canEdit.value || entryLines.value[index]!==original) return;
  if (!response.ok || !response.bom) {
    sourceNotice.value=response.message || "该物料暂无已审核的当前 BOM";
    return;
  }
  const bom=response.bom;
  entryLines.value[index]={...original,spec:row.spec || "",productId:row.productId,productCode:row.productCode,
    productName:row.productName,unit:row.unit,bomCode:text(bom.code),bomId:text(bom.bomId),
    bomVersionNo:text(bom.versionNo),bomRevision:text(bom.revision),
    sourceSalesOrderId:row.sourceSalesOrderId,sourceSalesOrderNo:row.sourceSalesOrderNo,
    sourceSalesOrderLineId:row.sourceSalesOrderLineId,sourceLine:Number(row.lineNo),qty:String(row.allocatableQty),
    allocatableQty:String(row.allocatableQty),planDeliveryDate:row.needDate || todayText()};
  closeSources();
  markDirty();
}

function blankLine(): ProductionPlanEntryLine {
  return {
    localId: productionDraftId(),
    productId: "",
    productCode: "",
    productName: "",
    spec: "",
    bomCode: "",
    bomVersionNo: "",
    bomId: "",
    bomRevision: "",
    unit: "",
    warehouseCode: "",
    departmentCode: "",
    qty: "1",
    planDeliveryDate: todayText(),
    inProgressQty: "0",
    assignedQty: "0",
    remainingQty: "1",
    expandMultilevelTasks: false,
    generatePurchaseRequisition: true,
    lineRemark: ""
  };
}

function markDirty() {
  if (!canEdit.value) return;
  invalidateDetail();
  emit("markDirty");
  message.value = "";
  hasError.value = false;
}

function startNew() {
  if (!canCreate.value || pushing.value || saving.value) return;
  invalidateDetail();
  versionConflict.value = false;
  invalidateCommand();
  accessEpoch += 1;
  closeProductLookup();
  closeProductSelector();
  productApplyRequestSeq.clear();
  expectedVersion.value = undefined;
  signers.value = "";
  historyReference.value = "";
  closeSources(); planId.value=""; legacySales.value=false; form.planReason="";
  form.billNo = "";
  form.warehouseCode = "";
  form.sourceType = "SELF";
  form.departmentCode = "";
  entryLines.value.splice(0, entryLines.value.length, blankLine());
  status.value = "DRAFT";
  message.value = "生产计划将在首次保存时生成编号";
  hasError.value = false;
  emit("clearDirty");
}

async function loadPlan(billNo: string, internal=false, background=false) {
  const revision = editRevision;
  const ownerTab = background ? useTabStore().activeTab.value : undefined;
  if (!internal) invalidateCommand();
  if (!canRead.value) return false;
  closeSources();
  const requestEpoch = ++accessEpoch;
  closeProductLookup();
  closeProductSelector();
  productApplyRequestSeq.clear();
  const result = typeof planDetailRead !== "undefined"
    ? await planDetailRead.run(signal => fetchProductionPlanDetail(billNo, signal))
    : await fetchProductionPlanDetail(billNo);
  if (!result || !accessStillCurrent(requestEpoch)) return false;
  if (ownerTab && !(revision === editRevision && !props.dirty && !saving.value && !pushing.value
      && !versionConflict.value && !ownerTab.pendingWrites && !ownerTab.settling && !ownerTab.stale
      && !ownerTab.loadingDetail && !ownerTab.externallyDeleted && form.billNo === billNo)) return false;
  if (!result.ok || !result.data || result.data.billNo !== billNo) {
    hasError.value = true;
    message.value = result.message || "生产计划加载失败。";
    return false;
  }
  versionConflict.value = false;
  applyPlanData(result.data);
  hasError.value = false;
  message.value = "";
  emit("clearDirty");
  return true;
}

function appendLine() {
  if (!canEdit.value) return;
  if (planGrid.value?.filtered()) return;
  entryLines.value.push(blankLine());
  markDirty();
}

function insertLineAfter(index: number) {
  closeSources();
  if (!canEdit.value) return;
  entryLines.value.splice(index + 1, 0, blankLine());
  markDirty();
}

function removeLine(index: number) {
  closeSources();
  if (!canEdit.value) return;
  if (entryLines.value.length === 1) planGrid.value?.revealBlank();
  productApplyRequestSeq.delete(entryLines.value[index]?.localId ?? "");
  entryLines.value.splice(index, 1);
  if (!entryLines.value.length) entryLines.value.push(blankLine());
  markDirty();
}

function openProductSelector(index: number) {
  if (!canEdit.value) return;
  if (!isDraft.value) {
    return;
  }
  closeProductLookup();
  productSelectorLineIndex.value = index;
  productSelectorKeyword.value = entryLines.value[index]?.productCode ?? "";
  productSelectorOpen.value = true;
}

function closeProductSelector() {
  const targetLine = productSelectorLineIndex.value == null ? undefined : entryLines.value[productSelectorLineIndex.value];
  if (targetLine) {
    productApplyRequestSeq.set(targetLine.localId, (productApplyRequestSeq.get(targetLine.localId) ?? 0) + 1);
  }
  productSelectorOpen.value = false;
  productSelectorLineIndex.value = null;
  productSelectorKeyword.value = "";
}

async function selectProduct(option: MasterOption) {
  if (!canEdit.value) return;
  const index = productSelectorLineIndex.value;
  if (index == null || !entryLines.value[index]) {
    closeProductSelector();
    return;
  }
  const line = entryLines.value[index];
  if (await applyProductOption(option, index)) {
    closeProductSelector();
    void focusAfterEntrySelector(`production-plan-${line.localId}`);
  }
}

async function applyProductOption(option: MasterOption, index: number) {
  if (!canEdit.value) return;
  if (!(isTruthy(option.isProduce) || isTruthy(option.isSubcontract))) {
    hasError.value = true;
    message.value = `物料 ${String(option.code ?? "")} 未启用“可自制”或“可委外”，不能作为生产计划母件`;
    return false;
  }
  if (String(option.auditStatus ?? "已审核") !== "已审核" || String(option.status ?? "启用") !== "启用") {
    hasError.value = true;
    message.value = `物料 ${String(option.code ?? "")} 未审核或已禁用，不能用于生产计划`;
    return false;
  }
  const line = entryLines.value[index];
  if (!line) {
    return false;
  }
  const targetLocalId = line.localId;
  const requestSeq = (productApplyRequestSeq.get(targetLocalId) ?? 0) + 1;
  productApplyRequestSeq.set(targetLocalId, requestSeq);
  closeProductLookup();
  const bomResult = await resolveCurrentBom(String(option.code ?? ""));
  const targetLine = entryLines.value[index];
  if (requestSeq !== productApplyRequestSeq.get(targetLocalId) || !targetLine || targetLine.localId !== targetLocalId) {
    return false;
  }
  if (!bomResult.ok) {
    hasError.value = true;
    message.value = bomResult.message || `物料 ${String(option.code ?? "")} 的当前 BOM 加载失败，请稍后重试`;
    return false;
  }
  const bom = bomResult.bom;
  if (!bom) {
    targetLine.productCode = String(option.code ?? "");
    targetLine.productId = "";
    targetLine.productName = "";
    targetLine.spec = "";
    targetLine.unit = "";
    targetLine.bomCode = "";
    targetLine.bomVersionNo = "";
    targetLine.bomId = "";
    targetLine.bomRevision = "";
    targetLine.warehouseCode = "";
    targetLine.departmentCode = "";
    markDirty();
    hasError.value = true;
    message.value = `物料 ${String(option.code ?? "")} 没有已审核、启用的当前 BOM，不能用于生产计划`;
    return false;
  }
  targetLine.productId = String(option.id ?? "");
  targetLine.productCode = String(option.code ?? "");
  targetLine.productName = String(option.name ?? "");
  targetLine.spec = String(option.spec ?? "");
  targetLine.unit = String(option.unit ?? "");
  targetLine.bomCode = String(bom.code ?? "");
  targetLine.bomVersionNo = String(bom.versionNo ?? "");
  targetLine.bomId = String(bom.bomId ?? "");
  targetLine.bomRevision = String(bom.revision ?? "");
  targetLine.warehouseCode = String(option.defaultWarehouseCode ?? targetLine.warehouseCode ?? "");
  targetLine.departmentCode = String(option.defaultWorkshopCode ?? "");
  markDirty();
  return true;
}

async function resolveCurrentBom(productCode: string) {
  const result = await fetchCurrentBom(productCode);
  if (!result.ok || !result.data) {
    return {
      ok: false as const,
      message: result.message
        ? `物料 ${productCode} 的当前 BOM 加载失败：${result.message}`
        : `物料 ${productCode} 的当前 BOM 加载失败，请稍后重试`,
      bom: null
    };
  }
  return {
    ok: true as const,
    message: "",
    bom: result.data.code ? result.data : null
  };
}

function handleProductInput(keyword: string, index: number) {
  if (!canEdit.value) return;
  const line = entryLines.value[index];
  if (!line || !isDraft.value) {
    return;
  }
  productApplyRequestSeq.set(line.localId, (productApplyRequestSeq.get(line.localId) ?? 0) + 1);
  line.productId = "";
  line.productName = "";
  line.spec = "";
  line.unit = "";
  line.bomCode = "";
  line.bomVersionNo = "";
  line.bomId = "";
  line.bomRevision = "";
  line.warehouseCode = "";
  line.departmentCode = "";
  markDirty();
  void searchProductOptions(keyword, index);
}

async function searchProductOptions(keyword: string, index: number) {
  if (!canEdit.value) return;
  const requestEpoch = accessEpoch;
  if (!isDraft.value || !entryLines.value[index]) {
    return;
  }
  if (productLookupCloseTimer != null) {
    window.clearTimeout(productLookupCloseTimer);
    productLookupCloseTimer = undefined;
  }
  activeProductLookupIndex.value = index;
  productLookupOptions.value = [];
  productLookupCursor.value = 0;
  const requestSeq = productLookupRequestSeq + 1;
  productLookupRequestSeq = requestSeq;
  const accountAtSearch=session.accountSetId.value;
    const result = await masterSearch(props,signal=>fetchProductCandidates({ keyword, page: 1, pageSize: 20 }, "bomParent",signal));
  if(accountAtSearch!==session.accountSetId.value) return;
  if(!result) return;
  if (!accessStillCurrent(requestEpoch, "create") || requestSeq !== productLookupRequestSeq || activeProductLookupIndex.value !== index) {
    return;
  }
  productLookupMessage.value = result.ok && result.data
    ? candidateLimitMessage(result.data.total, result.data.rows.length) : result.message;
  productLookupOptions.value = result.ok && result.data
    ? result.data.rows.map(masterRowToProductOption).filter(isEligibleProductOption)
    : [];
  productLookupCursor.value = productLookupOptions.value.length ? 0 : -1;
}

function handleProductKeydown(event: KeyboardEvent, index: number) {
  if (!canEdit.value) return;
  if ((event.isComposing || event.keyCode===229)) {
    return;
  }
  if (event.key === "Escape") {
    closeProductLookup();
    return;
  }
  if (activeProductLookupIndex.value !== index || !productLookupOptions.value.length) {
    return;
  }
  if (event.key === "ArrowDown") {
    event.preventDefault();
    productLookupCursor.value = Math.min(productLookupCursor.value + 1, productLookupOptions.value.length - 1);
    return;
  }
  if (event.key === "ArrowUp") {
    event.preventDefault();
    productLookupCursor.value = Math.max(productLookupCursor.value - 1, 0);
    return;
  }
  if (event.key === "Enter" || (event.key === "Tab" && !event.shiftKey)) {
    event.preventDefault();
    const option = productLookupOptions.value[productLookupCursor.value] ?? productLookupOptions.value[0];
    if (option) {
      void selectInlineProduct(option, index);
    }
  }
}

async function selectInlineProduct(option: MasterOption, index: number) {
  if (!canEdit.value) return;
  const line = entryLines.value[index];
  if (line && await applyProductOption(option, index)) {
    void focusAfterEntrySelector(`production-plan-${line.localId}`);
  }
}

onBeforeUnmount(()=>cancelSearch(props));
function closeProductLookupLater() {
  cancelSearch(props);
  if (productLookupCloseTimer != null) {
    window.clearTimeout(productLookupCloseTimer);
  }
  productLookupCloseTimer = window.setTimeout(() => closeProductLookup(), 120);
}

function closeProductLookup() {
  productLookupRequestSeq += 1;
  activeProductLookupIndex.value = null;
  productLookupOptions.value = [];
  productLookupCursor.value = 0;
  if (productLookupCloseTimer != null) {
    window.clearTimeout(productLookupCloseTimer);
    productLookupCloseTimer = undefined;
  }
}

function masterRowToProductOption(row: Record<string, unknown>): MasterOption {
  const option: MasterOption = { code: "", name: "" };
  Object.entries(row).forEach(([key, value]) => {
    option[key] = value == null ? "" : String(value);
  });
  option.id = row.id == null ? undefined : String(row.id);
  option.code = String(row.code ?? "");
  option.name = String(row.name ?? "");
  option.spec = String(row.spec ?? "");
  option.unit = String(row.unit ?? "");
  return option;
}

function isEligibleProductOption(option: MasterOption) {
  return Boolean(option.id && option.code)
    && (isTruthy(option.isProduce) || isTruthy(option.isSubcontract))
    && String(option.auditStatus ?? "") === "已审核"
    && String(option.status ?? "") === "启用";
}

async function save() {
  message.value = "";
  if (!canSave.value) return;
  const requestEpoch = accessEpoch;
  if (requestedLines.value.some((line) => !line.productId.trim())) {
    hasError.value = true;
    validationAttempt.value++;
    message.value = "请从输入联想或完整物料选择器中选择生产计划母件。";
    return;
  }
  const validQuantities = requestedLines.value.every(line => /^\d{1,14}(\.\d{1,4})?$/.test(line.qty) && /[1-9]/.test(line.qty));
  if (!requestedLines.value.length || !validQuantities || (form.sourceType === "SALES" && requestedLines.value.some(line => !line.sourceSalesOrderLineId))) {
    hasError.value = true;
    validationAttempt.value++;
    message.value = !requestedLines.value.length ? "第 1 行请选择生产计划母件。"
      : !validQuantities ? "计划数量须为正数，最多十四位整数、四位小数。" : "请为每一行选择来源销售订单行。";
    return;
  }
  const lines = requestedLines.value
    .map((line) => ({
      sourceSalesOrderId:line.sourceSalesOrderId || undefined,sourceSalesOrderNo:line.sourceSalesOrderNo || undefined,
      sourceSalesOrderLineId:line.sourceSalesOrderLineId || undefined,priority:line.priority || 0,
      productId: line.productId.trim(),
      productCode: line.productCode.trim(),
      bomCode: line.bomCode.trim(),
      expectedBomId: line.bomId || undefined,
      expectedBomRevision: line.bomRevision || undefined,
      expectedBomVersion: line.bomVersionNo ? Number(line.bomVersionNo) : undefined,
      warehouseCode: line.warehouseCode.trim(),
      departmentCode: line.departmentCode.trim(),
      qty: String(line.qty),
      planDeliveryDate: line.planDeliveryDate.trim(),
      expandMultilevelTasks: line.expandMultilevelTasks,
      generatePurchaseRequisition: line.generatePurchaseRequisition,
      lineRemark: line.lineRemark.trim()
    }));
  invalidateDetail();
  saving.value = true;
  try {
    const payload = {
      expectedVersion: expectedVersion.value,
      billNo: form.billNo.trim(),
      warehouseCode: form.warehouseCode.trim(),
      sourceType: form.sourceType,planReason:form.planReason,
      departmentCode: form.departmentCode.trim(),
      lines
    };
    const result=await createProductionPlan(payload);
    if (!accessStillCurrent(requestEpoch, "create")) return;
    versionConflict.value = Boolean(result.versionConflict);
    if (!result.ok || !result.data) {
      hasError.value = true;
      message.value = result.message || "生产计划保存失败。";
      return;
    }
    versionConflict.value = false;
    applyPlanData(result.data);
    hasError.value = false;
    message.value = `生产计划已保存：${form.billNo}（${entryLines.value.length} 个型号）`;
    emit("clearDirty");
    return true;
  } finally {
    saving.value = false;
  }
}

async function audit() {
  message.value = "";
  if (!canAudit.value) return;
  const requestEpoch = accessEpoch;
  if (!form.billNo || props.dirty || !isDraft.value) {
    return;
  }
  invalidateDetail();
  saving.value = true;
  try {
    const result = await auditProductionPlan(form.billNo, expectedVersion.value);
    if (!accessStillCurrent(requestEpoch, "audit")) return;
    applyLifecycleResult(result, "生产计划已审核");
  } finally {
    saving.value = false;
  }
}

async function reverse() {
  if (!canReverse.value) return;
  const requestEpoch = accessEpoch;
  if (!form.billNo || props.dirty || status.value !== "AUDITED") {
    return;
  }
  const no=form.billNo, version=expectedVersion.value;
  const reason = await actionConfirm.value?.ask("反审核将退回草稿，已有下游引用时请先处理关联单据。", true);
  if (!reason || reason.length > 1000 || !accessStillCurrent(requestEpoch,"reverse") || !canReverse.value
      || no!==form.billNo || version!==expectedVersion.value) return;
  invalidateDetail();
  saving.value = true;
  try {
    const result = await reverseProductionPlan(form.billNo, expectedVersion.value, reason);
    if (!accessStillCurrent(requestEpoch, "reverse")) return;
    applyLifecycleResult(result, "生产计划已反审核，状态回到草稿");
  } finally {
    saving.value = false;
  }
}

async function generate(kind:"tasks"|"requisition",payload:Record<string,unknown>) {
  if (pushing.value || saving.value || props.dirty || !canRead.value || status.value!=="AUDITED"
      || !(kind==="tasks"?canTasks.value:canBuy.value)) return;
  const epoch=accessEpoch;
  const no=form.billNo;
  const generation=++pushToken;
  invalidateDetail();
  pushing.value=true;
  try {
    const result=await confirmProductionPlan(no,kind,{...payload,expectedVersion:expectedVersion.value});
    if (!accessStillCurrent(epoch) || no!==form.billNo) return;
    if (!result.ok) {
      hasError.value=true;
      versionConflict.value=Boolean(result.versionConflict);
      message.value=result.message+(result.status===409?" 请核对并重新试算。":"");
      return;
    }
    panel.value?.clear();
    if (!await loadPlan(no,true) || generation!==pushToken) return;
    await nextTick();
    if (generation!==pushToken || no!==form.billNo || !canRead.value) return;
    message.value=kind==="tasks"?"任务草稿已生成":"净缺请购已生成";
    await panel.value?.run();
  } finally { if (generation===pushToken) pushing.value=false; }
}

function applyLifecycleResult(result: { ok: boolean; versionConflict?: boolean; message: string; data?: Record<string, unknown> }, okMessage: string) {
  closeSources();
  versionConflict.value = Boolean(result.versionConflict);
  if (!result.ok) {
    hasError.value = true;
    message.value = result.message;
    return;
  }
  hasError.value = false;
  message.value = okMessage;
  expectedVersion.value = String(result.data?.version ?? expectedVersion.value ?? "");
  status.value = String(result.data?.status ?? status.value);
  versionConflict.value = false;
  emit("clearDirty");
}

function applyPlanData(data: Record<string, unknown>) {
  resetProductionDraft("productionPlan");
  productApplyRequestSeq.clear();
  expectedVersion.value = String(data.version ?? "");
  planId.value=text(data.id); legacySales.value=Boolean(data.legacySales); form.planReason=text(data.planReason);
  form.printCount=Number(data.printCount ?? 0);
  form.createdByName=text(data.createdByName);
  form.billDate=text(data.createdDate);
  form.billNo = text(data.billNo);
  signers.value = `经办 ${data.ownerName || "历史未留存"}　审核 ${data.auditorName ?? "历史未留存"}`;
  form.sourceType = text(data.sourceType) || "SELF";
  form.warehouseCode = text(data.warehouseCode);
  form.departmentCode = text(data.departmentCode);
  status.value = text(data.status) || "DRAFT";
  const rows = Array.isArray(data.lines) ? data.lines as Record<string, unknown>[] : [];
  historyReference.value = rows.map(r => [
    r.currentProductName !== r.productName && r.currentProductName,
    r.currentWarehouseName !== r.warehouseName && r.currentWarehouseName
  ].filter(Boolean).join(" · ")).filter(Boolean).join("，");
  const lines = rows.map(lineFromData);
  entryLines.value.splice(0, entryLines.value.length, ...(lines.length ? lines : [blankLine()]));
  redactSources();
}

function lineFromData(data: Record<string, unknown>): ProductionPlanEntryLine {
  return {
    localId: productionDraftId(),
    sourceSalesOrderId:text(data.sourceSalesOrderId),sourceSalesOrderNo:text(data.sourceSalesOrderNo),
    sourceSalesOrderLineId:text(data.sourceSalesOrderLineId),priority:numberValue(data.priority,0),
    sourceLine:numberValue(data.sourceLine,0),allocatableQty:text(data.allocatableQty),
    id: text(data.id),
    lineNo: numberValue(data.lineNo, 0),
    productId: text(data.productId),
    productCode: text(data.productCode),
    productName: text(data.productName),
    spec: text(data.spec),
    bomCode: text(data.bomCode),
    bomVersionNo: text(data.bomVersionNo),
    bomId: text(data.bomId),
    bomRevision: text(data.bomRevision),
    unit: text(data.unit),
    warehouseCode: text(data.warehouseCode),
    departmentCode: text(data.departmentCode),
    qty: text(data.qty) || "1",
    planDeliveryDate: text(data.planDeliveryDate) || todayText(),
    inProgressQty: text(data.inProgressQty) || "0",
    assignedQty: text(data.assignedQty) || "0",
    remainingQty: text(data.remainingQty) || "0",
    expandMultilevelTasks: booleanValue(data.expandMultilevelTasks, false),
    generatePurchaseRequisition: booleanValue(data.generatePurchaseRequisition, true),
    lineRemark: text(data.lineRemark)
  };
}

function backendStatusLabel(value: string) {
  return value === "AUDITED" ? "已审核" : "草稿";
}

function isTruthy(value: unknown) {
  return ["true", "1", "yes", "是", "可自制"].includes(String(value ?? "").trim().toLowerCase());
}

function text(value: unknown) {
  return value == null ? "" : String(value);
}

function numberValue(value: unknown, fallback: number) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function booleanValue(value: unknown, fallback: boolean) {
  if (value == null || value === "") return fallback;
  return ["true", "1", "yes", "是"].includes(String(value).trim().toLowerCase());
}

function todayText() {
  const date = new Date();
  const year = date.getFullYear();
  const month = `${date.getMonth() + 1}`.padStart(2, "0");
  const day = `${date.getDate()}`.padStart(2, "0");
  return `${year}-${month}-${day}`;
}

onMounted(() => {
  const ownerTab = useTabStore().activeTab.value;
  if (restored && form.billNo && !props.dirty && !saving.value && !pushing.value && !versionConflict.value
      && !ownerTab.stale && !ownerTab.loadingDetail && !ownerTab.pendingWrites && !ownerTab.settling && !ownerTab.externallyDeleted && canRead.value) {
    void loadPlan(form.billNo, false, true);
    return;
  }
  if (!restored && !form.billNo && !ownerTab.billNo) {
    startNew();
  }
});

async function fromSalesOrder(billNo: string, lineId: string, backlog: string) {
  if (!canEdit.value || !canSales.value || form.billNo || requestedLines.value.length || form.planReason.trim()) return;
  form.sourceType = "SALES";
  sourceKeyword.value = billNo;
  sourceLocalId.value = entryLines.value[0]?.localId ?? null;
  if (sourceIndex.value === null) return;
  markDirty();
  await nextTick();
  await searchSources(1);
  while (sourceIndex.value !== null && canSales.value && canEdit.value && sourceKeyword.value === billNo) {
    const row = sourceRows.value.find(item => item.sourceSalesOrderLineId === lineId);
    if (row) {
      await pickSource(row);
      const line = entryLines.value[0];
      if (line?.sourceSalesOrderLineId === lineId && Number(backlog) > 0 && Number(backlog) < Number(line.qty)) line.qty = backlog;
      return;
    }
    if (!hasNext.value || !sourceRows.value.length || picking.value) break;
    const page = sourcePage.value;
    await searchSources(page + 1);
    if (sourcePage.value === page) return;
  }
  if (sourceIndex.value !== null) sourceNotice.value = "该订单行暂无可分配数量，请重新核对。";
}

defineExpose({ startNew, loadPlan, fromSalesOrder });

import { useEntryGrid } from "../../entry/useEntryPaste";
useEntryGrid({rows:()=>entryLines.value,editable:()=>canEdit.value,dirty:markDirty,add:appendLine,
  paste:index=>({documentType:"productionPlan",async apply(items,signal){
    if(form.sourceType==="SALES") return "销售来源行请通过选单调整";
    const epoch=accessEpoch;
    const pending=[];
    for(const item of items){
      const result=await resolveCurrentBom(item.productCode);
      if(signal.aborted || !accessStillCurrent(epoch,"create") || !canEdit.value) return "单据已变化";
      if(!result.ok || !result.bom) return item.productCode+" 没有可用的当前 BOM";
      const b=result.bom;
      pending.push({...blankLine(),productCode:item.productCode,productName:item.productName??"",productId:item.productId??"",
        spec:item.spec??"",unit:item.unit??"",warehouseCode:item.warehouseCode,qty:String(item.qty),
        bomCode:String(b.code??""),bomId:String(b.bomId??""),bomVersionNo:String(b.versionNo??""),bomRevision:String(b.revision??"")});
    }
    entryLines.value.splice(index,pending.length,...pending);
    markDirty();
  }})});
</script>

<style scoped>
.sources{position:fixed;top:18%;z-index:2000;width:min(680px,90vw);max-height:65vh;overflow:auto;border:1px solid #ccd5df;box-shadow:0 8px 32px #17375a33}
.source-row{display:block;padding:10px;width:100%;text-align:left}
.production-plan-form {
  min-width: 0;
}

.production-plan-fields {
  grid-template-columns: repeat(4, minmax(0, 1fr));
}
.signers { grid-column:1/-1; color:#425970 }
.signers p { margin:0 }
</style>
