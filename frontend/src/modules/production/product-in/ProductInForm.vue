<template>
  <DocumentForm
    print-type="product-in"
    :title="title"
    :subtitle="subtitle"
    :status-label="document.statusLabel.value"
    :status-class="statusClass"
    :locked="locked"
    :lock-message="lockMessage"
    :can-override-lock="canOverrideLock"
    :dirty="dirty"
    :message="document.message.value"
    :form="document.form"
    test-prefix="product-in"
    party-label="来源"
    party-type="customer"
    :show-party-head-fields="false"
    :show-source-order-no-head-field="true"
    :source-order-no-head-readonly="true"
    bill-date-label="单据日期"
    :department-readonly="true"
    department-label="生产车间"
    source-order-no-label="生产任务单"
    :is-document-form="true"
    :is-stock-document-form="false"
    :is-draft="document.isDraft.value"
    :can-create="document.canCreate.value && !document.stockCountBusy.value"
    :can-edit="document.canEdit.value"
    :can-output="document.canOutput.value"
    :can-audit="document.canAudit.value"
    :can-reverse="document.canReverse.value"
    :can-red-reverse="document.canRedReverse.value"
    :can-void="document.canVoid.value"
    :can-close="document.canClose.value"
    :can-unclose="document.canUnclose.value"
    :can-freeze="document.canFreeze.value"
    :can-unfreeze="document.canUnfreeze.value"
    :show-close="document.showCloseFreezeActions.value"
    :show-unclose="document.showCloseFreezeActions.value"
    :show-freeze="document.showCloseFreezeActions.value"
    :show-unfreeze="document.showCloseFreezeActions.value"
    :can-delete="document.canDelete.value"
    :show-source-select="true"
    :can-source-select="document.canEdit.value"
    source-select-label="选择生产任务"
    source-select-test-id="product-in-open-source-selector"
    :can-trace-source-order="document.canTraceSourceOrder.value"
    :show-source-line-column="document.showSourceLineColumn.value"
    :show-party-code-column="false"
    :show-execution-columns="document.showExecutionColumns.value"
    :show-price-amount-columns="document.showPriceAmountColumns"
    :show-product-info-section="document.showProductInfoSection"
    :entry-table-colspan="document.entryTableColspan.value"
    :entry-total-colspan="document.entryTotalColspan.value"
    :total-amount="document.totalAmount.value"
    :batch-warehouse-code="document.batchWarehouseCode.value"
    :active-selector="document.activeSelector.value"
    :selector-options="document.selectorOptions.value"
    :selector-message="document.selectorMessage.value"
    :product-selection="document.productSelection"
    :selector-cursor-index="document.selectorCursorIndex.value"
    :master-selector-dialog-open="document.masterSelectorDialogOpen.value"
    :master-selector-dialog-type="document.masterSelectorDialogType.value"
    :master-selector-dialog-title="document.masterSelectorDialogTitle.value"
    :master-selector-dialog-label="document.masterSelectorDialogLabel.value"
    :master-selector-dialog-keyword="document.masterSelectorDialogKeyword.value"
    :known-product-options="document.knownProductOptions"
    :dragging-line-index="document.draggingLineIndex.value"
    :highlighted-source-bill-no="document.highlightedSourceBillNo.value"
    :highlighted-source-line-no="document.highlightedSourceLineNo.value"
    @create="document.startNew"
    :save-for-new="saveProduct"
    @save="saveProduct()"
    @audit="document.audit"
    @reverse="document.openRiskyAction('reverse')"
    @red-reverse="document.openRiskyAction('redReverse')"
    @void-document="document.openLifecycleAction('void')"
    @close-document="document.openLifecycleAction('close')"
    @unclose-document="document.openLifecycleAction('unclose')"
    @freeze-document="document.openLifecycleAction('freeze')"
    @unfreeze-document="document.openLifecycleAction('unfreeze')"
    @source-select="openSourceSelector"
    @delete-document="noop"
    @export-document="document.exportCurrent"
    @show-existing="emit('showExisting')"
    @override-lock="emit('overrideLock')"
    @open-red-reverse-bill="document.openRedReverseBill"
    @open-red-source-bill="document.openRedSourceBill"
    @update:batch-warehouse-code="document.batchWarehouseCode.value = $event"
    @apply-batch-warehouse="document.applyBatchWarehouse"
    @mark-dirty="document.markDirty"
    @search-master-options="document.searchMasterOptions"
    @handle-master-input="document.handleMasterInput"
    @handle-selector-keydown="document.handleSelectorKeydown"
    @open-master-selector-dialog="document.openMasterSelectorDialog"
    @close-master-selector-dialog="document.closeMasterSelectorDialog"
    @select-master-selector-dialog-row="document.selectMasterSelectorDialogRow"
    @select-party-option="document.selectPartyOption($event, 'product-in-party')"
    @select-line-product="document.selectLineProduct"
    @select-warehouse-option="document.selectWarehouseOption"
    @entry-paste="document.handleEntryPaste"
    @trace-source-order="document.traceSourceOrder"
    @open-downstream-trace="document.openDownstreamTrace"
    @line-drag-start="document.handleLineDragStart"
    @line-drag-over="document.handleLineDragOver"
    @line-drop="document.handleLineDrop"
    @line-drag-end="document.draggingLineIndex.value = null"
    @insert-line-after="document.insertLineAfter"
    @remove-line="document.removeLine"
    @line-lifecycle="(lineNo, action) => document.openLifecycleAction(action, lineNo)"
    @add-line="document.addLine"
  >
    <template #headFields>
      <DirectDispatch v-if="document.canAudit.value && !locked && !dirty && !document.form.redSourceBillNo && hasPermission(PERMISSIONS.INVENTORY_STOCK_TRANSFER_AUDIT)"
        :key="JSON.stringify([session.accountSetId.value,session.masterDataSessionKey.value,session.permissionCodes.value,document.form.billNo,document.form.version])"
        :form="document.form" @posted="document.acceptDirectDispatch" />
      <button v-if="lastMold && !locked && document.canEdit.value && !document.form.redSourceBillNo"
        type="button" @click="document.form.moldNo=lastMold; document.markDirty()">沿用上次模具号 {{ lastMold }}</button>
      <label>模具号<input v-model="document.form.moldNo" type="text" placeholder="选填" data-testid="product-in-mold"
        :disabled="locked || !document.canEdit.value || !!document.form.redSourceBillNo" @input="document.markDirty()" /></label>
    </template>
    <template #parentSummary>
      <span v-if="document.form.parentLineNo">来源母件行 #{{ document.form.parentLineNo }}</span>
    </template>
    <template v-if="canReplenish" #productionFields>
      <div class="replenish-actions">
        <template v-for="(line,index) in document.form.lines" :key="line.lineId ?? index">
          <button v-if="line.isFinalScrapOutput && line.lineId && hasRemaining(line.remainingReplenishQty)" type="button" :disabled="replenishing"
            @click="openReplenishment(line.lineId,line.remainingReplenishQty)">第 {{ index + 1 }} 行关联补产单</button>
        </template>
      </div>
    </template>
  </DocumentForm>
  <dialog ref="replenishDialog" aria-label="关联补产单" @cancel.prevent>
    <ModalClose :disabled="replenishing" @close="resetReplenishment" />
    <form @submit.prevent="replenish">
      <h3>关联补产单</h3>
      <label>补产数量 <input :disabled="replenishing" v-model.trim="requestedQty" inputmode="decimal" required /></label>
      <label>补产原因 <input :disabled="replenishing" v-model="requestedReason" maxlength="1000" required /></label>
      <p v-if="replenishMessage" role="alert">{{ replenishMessage }}</p>
      <button type="button" :disabled="replenishing" @click="resetReplenishment">取消</button>
      <button type="submit" class="primary-action" :disabled="replenishing || !canReplenish" :title="replenishing ? '正在生成' : canReplenish ? undefined : !hasPermission(PERMISSIONS.PRODUCTION_TASK_CREATE) ? permissionReason(PERMISSIONS.PRODUCTION_TASK_CREATE) : '请先核实可补产数量和单据状态'">生成补产草稿</button>
    </form>
  </dialog>
  <SourceSelectorDialog
    :picker="sourceSelector"
    :open="sourceSelectorOpen"
    test-prefix="product-in"
    title="选择可完工生产任务"
    description="仅显示已审核、已领料且仍有可完工数量的生产任务。"
    v-model:keyword="sourceSelectorKeyword"
    search-placeholder="任务单号/计划单号/产品/车间"
    :loading="sourceSelectorLoading"
    :rows="sourceSelectorRows"
    :columns="sourceSelectorColumns"
    :selected="sourceSelectorSelected"
    :count-label="selectedSourceCount"
    :summary-items="sourceSelectorSummaryItems"
    :message="sourceSelectorMessage"
    :row-key="sourceSelectorRowKey"
    :format-cell="formatSourceSelectorCell"
    :show-column-settings="true"
    :show-select-all="false"
    @query-change="sourceSelector.load"
    @toggle="sourceSelector.toggleRow"
    @close="sourceSelector.close"
    @confirm="confirmSourceSelector"
    @reset-columns="resetSourceColumns"
  />
  <p v-if="document.canRead.value && document.form.status === 'AUDITED' && document.snapshotInfo.value">{{ document.snapshotInfo.value }}</p>
  <ProductionConflict v-if="showProductionConflict(document.canRead.value, document.versionConflict.value, document.form.billNo)"
    type="productIn" :bill-no="document.form.billNo" :version="document.form.version" @reload="loadByBillNo(document.form.billNo)" />
  <DocumentDialogs correction-required :correction-message="document.message.value" v-bind="dialogBindings" v-on="dialogHandlers" />
</template>

<script setup lang="ts">
import { permissionReason } from "../../../shared/standards/permissions/permissionReason.ts"
import { PERMISSIONS } from "../../../shared/standards/permissions/permissionCatalog.generated.ts"
import { modalLayer } from "../../workspace/overlayStack";
import { formatNumber } from "../../../shared/ui-constitution/numberFormat";
import { taskRowKey } from "../multiparent/taskBinding";
import DirectDispatch from "../../inventory/plant-transfer-core/DirectDispatch.vue";
import { defaultSourceQty } from "../../../shared/ui-constitution/numberFormat";
import { productionWarehouseColumn, showProductionConflict } from "../productionInteraction";
import ProductionConflict from "../ProductionConflict.vue";
import { cleanProductionReason } from "../productionReason";
import { useSessionStore } from "../../../stores/session";
import { computed, ref, watch, onBeforeUnmount, inject } from "vue";
import { useSourceSelectorLifecycle } from "../../../app/sourceSelectorLifecycle";
import DocumentDialogs from "../../../components/DocumentDialogs.vue";
import DocumentForm from "../../../components/DocumentForm.vue";
import SourceSelectorDialog, { type SourceSelectorColumn } from "../../../components/SourceSelectorDialog.vue";
import type { DocumentDetail, OpenableDocumentType } from "../../../services/documentApi";
import { hasDocumentPermission } from "../../../app/documentPermissions";
import { replenishProductIn, fetchSelectableProductInTasks, type SelectableProductionTaskLine } from "../../../services/productionApi";
import { useProductInDocument } from "./useProductInDocument";

const props = defineProps<{
  title: string;
  subtitle: string;
  statusClass: string;
  locked: boolean;
  lockMessage?: string;
  canOverrideLock?: boolean;
  dirty: boolean;
  userName: string;
  hasPermission: (permission: string) => boolean;
}>();

const emit = defineEmits<{
  markDirty: [];
  clearDirty: [];
  showExisting: [];
  overrideLock: [];
  requestOpenDocument: [payload: { type: OpenableDocumentType; billNo: string; sourceLineNo?: number | null }];
}>();

const document = useProductInDocument({
  userName: () => props.userName,
  hasPermission: props.hasPermission,
  markDirty: () => emit("markDirty"),
  clearDirty: () => emit("clearDirty"),
  requestOpenDocument: (payload) => emit("requestOpenDocument", payload)
});

const lastMold = inject("lastProductMold",ref(""));
const session=useSessionStore();
async function saveProduct(afterSave?:()=>void) {
  const account=session.accountSetId.value, scope=session.masterDataSessionKey.value;
  const mold=document.form.moldNo?.trim();
  const saved=await document.save(false,afterSave);
  if (saved && mold && account===session.accountSetId.value && scope===session.masterDataSessionKey.value)
    lastMold.value=mold;
  return saved;
}
const replenishing = ref(false);
const canReplenish = computed(() => !props.locked && !props.dirty && !!document.form.billNo?.trim()
  && document.form.closeStatus !== "CLOSED" && document.form.frozenStatus !== "FROZEN"
  && document.form.status === "AUDITED"
  && !document.form.redSourceBillNo && !document.form.redReverseBillNo && document.canRead.value
  && hasDocumentPermission(props.hasPermission, "productionTask", "create"));

const replenishDialog = ref<HTMLDialogElement>();
const requestedQty = ref("");
const requestedReason = ref("");
const replenishMessage = ref("");
const sourceLine = ref("");

let contextSeq = 0;
const replenishOpen = ref(false);
let releaseReplenishment: (()=>void) | undefined;
function closeReplenishment() {
  replenishOpen.value = false;
  replenishDialog.value?.close();
  releaseReplenishment?.();
  releaseReplenishment = undefined;
}
function resetReplenishment() {
  contextSeq++;
  closeReplenishment();
  sourceLine.value = requestedQty.value = requestedReason.value = replenishMessage.value = "";
  replenishing.value = false;
}

function hasRemaining(qty?: string) {
  return !!qty && /^\d{1,14}(?:\.\d{1,4})?$/.test(qty) && /[1-9]/.test(qty);
}

function openReplenishment(lineId: string, scrap?: string) {
  if (!canReplenish.value || replenishing.value || !hasRemaining(scrap)) return;
  sourceLine.value = lineId;
  requestedQty.value = scrap ?? "";
  requestedReason.value = replenishMessage.value = "";
  replenishOpen.value = true;
}

async function replenish() {
  if (replenishing.value || !canReplenish.value) return;
  const {billNo,version} = document.form;
  const qty = requestedQty.value;
  const lineId = sourceLine.value;
  const reason = cleanProductionReason(requestedReason.value);
  if (!/^\d{1,14}(?:\.\d{1,4})?$/.test(qty) || !/[1-9]/.test(qty) || !reason
      || reason.length > 1000 || /[\p{Cc}\p{Cf}]/u.test(reason)) {
    replenishMessage.value = "请输入补产原因和正数数量，最多14位整数、4位小数。";
    return;
  }
  const remaining=document.form.lines.find(line => line.lineId === lineId && line.isFinalScrapOutput)?.remainingReplenishQty;
  const units=(value:string)=>BigInt(value.split(".")[0]+(value.split(".")[1] ?? "").padEnd(4,"0"));
  if (version == null) {
    replenishMessage.value = "缺少单据版本，请重新加载当前单据。";
    return;
  }
  if (!remaining || !hasRemaining(remaining) || units(qty)>units(remaining)) {
    replenishMessage.value="补产数量超过剩余可补产数，请核对。";
    return;
  }
  const seq = contextSeq;
  replenishing.value = true;
  try {
    const result = await replenishProductIn(billNo,lineId,version,qty,reason);
    if (seq !== contextSeq || document.form.billNo !== billNo || document.form.version !== version || !canReplenish.value) return;
    if (!result.ok) {
      document.versionConflict.value = Boolean(result.versionConflict);
      replenishMessage.value = result.message;
      return;
    }
    // The shared loader invalidates the old context synchronously and only publishes
    // the supplied message after accepting fresh detail in its own request generation.
    const message = props.hasPermission(PERMISSIONS.PRODUCTION_TASK_READ) && result.data?.billNo
      ? `已生成补产草稿 ${result.data.billNo}，可在生产任务单列表查看。` : "已生成补产草稿。";
    closeReplenishment();
    replenishing.value = false;
    const refresh = document.loadByBillNo(billNo, message);
    const refreshSeq = contextSeq;
    const loaded = await refresh;
    if (refreshSeq !== contextSeq || document.form.billNo!==billNo) return;
    if (!loaded) {
      document.versionConflict.value=true;
      document.message.value="补产单已生成，请重新加载当前单据，切勿重复提交";
      return;
    }
    resetReplenishment();
  } finally {
    if (seq === contextSeq) replenishing.value = false;
  }
}

const sourceSelectorColumns = ref<SourceSelectorColumn[]>([
  { key: "selection", title: "选", width: 42, visible: true, configurable: false },
  productionWarehouseColumn(),
  { key: "billNo", title: "生产任务单", width: 150, visible: true },
  { key: "parentLineNo", title: "母件行", width: 78, visible: true },
  { key: "planNo", title: "生产计划单", width: 150, visible: true },
  { key: "billDate", title: "单据日期", width: 110, visible: true },
  { key: "department", title: "生产车间", width: 110, visible: true },
  { key: "productCode", title: "物料编码", width: 130, visible: true },
  { key: "productName", title: "物料名称", width: 180, visible: true },
  { key: "spec", title: "规格型号", width: 130, visible: true },
  { key: "unit", title: "单位", width: 70, visible: true },
  { key: "warehouseCode", title: "完工仓库", width: 110, visible: true },
  { key: "bomCode", title: "BOM", width: 120, visible: true },
  { key: "taskQty", title: "任务数量", width: 100, visible: true, align: "right" },
  { key: "issuedSets", title: "已领套数", width: 100, visible: true },
  { key: "completedQty", title: "已完工", width: 100, visible: true, align: "right" },
  { key: "completableQty", title: "可完工", width: 100, visible: true, align: "right" },
  { key: "productLineRemark", title: "行备注", width: 180, visible: true }
]);

const sourceSelector = useSourceSelectorLifecycle<SelectableProductionTaskLine>({
  canUse: () => document.canEdit.value && !props.locked,
  contextKey: () => JSON.stringify([document.form.billNo, document.form.partyCode, document.form.sourceOrderNo]),
  rowKey: sourceSelectorRowKey,
  fetchRows: fetchSelectableProductInTasks,
  quantityField: "completableQty",
  countLabel: (count) => `${count} 张已选`,
  quantityLabel: "可完工合计",
  selectedQuantityLabel: "本次可完工",
  emptyMessage: "当前没有已领料且可完工的生产任务。",
  loadErrorMessage: "可完工生产任务加载失败。",
  formatQty,
  selectionMode: "single"
});
const sourceSelectorOpen = sourceSelector.open;
const sourceSelectorLoading = sourceSelector.loading;
const sourceSelectorMessage = sourceSelector.message;
const sourceSelectorKeyword = sourceSelector.keyword;
const sourceSelectorRows = sourceSelector.rows;
const sourceSelectorSelected = sourceSelector.selected;
const selectedSourceCount = sourceSelector.countLabel;
const sourceSelectorSummaryItems = sourceSelector.summaryItems;

const dialogBindings = computed(() => ({
  pendingZeroEntrySave: document.pendingZeroEntrySave.value,
  zeroReasonOptions: document.zeroReasonOptions,
  downstreamTrace: document.downstreamTrace.value,
  pendingRiskyDocumentAction: document.pendingRiskyDocumentAction.value,
  pendingLifecycleAction: document.pendingLifecycleAction.value,
  pendingLifecycleLineNo: document.pendingLifecycleLineNo.value,
  pendingEntryPaste: document.pendingEntryPaste.value,
  currentBillNo: document.form.billNo,
  currentOrderStatusLabel: document.statusLabel.value,
  redReverseBillNo: document.redReverseBillNo.value,
  riskyActionTitle: document.riskyActionTitle.value,
  riskyActionSummary: document.riskyActionSummary.value,
  riskyActionImpact: document.riskyActionImpact.value,
  riskyActionVerb: document.riskyActionVerb.value,
  lifecycleReason: document.lifecycleReason.value,
  voidUsername: document.voidUsername.value,
  voidPassword: document.voidPassword.value,
  entryPasteConflictsResolved: document.entryPasteConflictsResolved.value,
  formatQty: document.formatQty,
  formatAmount: document.formatAmount,
  zeroReasonTestId: document.zeroReasonTestId,
  downstreamTypeLabel: document.downstreamTypeLabel,
  backendStatusLabel: document.backendStatusLabel,
  downstreamReverseImpact: document.downstreamReverseImpact,
  downstreamRedReverseImpact: document.downstreamRedReverseImpact,
  downstreamDocTestId: document.downstreamDocTestId,
  entryPasteCandidateTestId: document.entryPasteCandidateTestId,
  isEntryPasteCandidateActive: document.isEntryPasteCandidateActive,
}));

const dialogHandlers = {
  cancelZeroEntrySave: document.cancelZeroEntrySave,
  confirmZeroEntrySave: document.confirmZeroEntrySave,
  closeDownstreamTrace: () => { document.downstreamTrace.value = null; },
  openDownstreamDocument: document.openDownstreamDocument,
  cancelRiskyDocumentAction: document.cancelRiskyAction,
  confirmRiskyDocumentAction: document.confirmRiskyAction,
  cancelLifecycleAction: document.cancelLifecycleAction,
  confirmLifecycleAction: document.confirmLifecycleAction,
  updateLifecycleReason: (value: string) => { document.lifecycleReason.value = value; },
  updateVoidUsername: (value: string) => { document.voidUsername.value = value; },
  updateVoidPassword: (value: string) => { document.voidPassword.value = value; },
  handleEntryPasteConflictKeydown: document.handleEntryPasteConflictKeydown,
  selectEntryPasteCandidate: document.selectEntryPasteCandidate,
  cancelPendingEntryPaste: document.cancelPendingEntryPaste,
  confirmPendingEntryPaste: document.confirmPendingEntryPaste
};

async function openSourceSelector() {
  if (!document.canEdit.value || props.locked) return;
  if (!document.canEdit.value) {
    return;
  }
  await sourceSelector.openAndLoad({ keyword: document.form.sourceOrderNo || "", columnFilters: {} });
}

async function confirmSourceSelector() {
  const current = sourceSelector.captureContext();
  if (!current() || !document.canEdit.value || props.locked) return;
  const source = sourceSelector.selectedRowList.value[0];
  if (!source?.billNo) {
    sourceSelector.setMessage("请先选择一张生产任务单。");
    return;
  }
  const limit = String(source.completableQty ?? "");
  const qty = defaultSourceQty(source.remainingProductQty,limit);
  if (!/^\d{1,14}(?:\.\d{1,4})?$/.test(limit) || !/[1-9]/.test(limit)) {
    sourceSelector.setMessage("该生产任务当前没有可完工数量。");
    return;
  }
  document.form.parentLineId = source.parentLineId;
  document.form.parentLineNo = source.parentLineNo;
  document.form.sourceOrderNo = source.billNo;
  document.form.partyCode = "";
  document.form.partyName = "";
  document.form.department = source.department || "历史未留存";
  const productInfo = {
    productCode: source.productCode,
    productName: source.productName,
    spec: source.spec,
    unit: source.unit,
    warehouseCode: source.warehouseCode,
    warehouseName: source.warehouseName,
    taskQty: source.taskQty,
    remainingQty: source.remainingProductQty,
    bomCode: source.bomCode,
    bomVersionNo: source.bomVersionNo,
    productLineRemark: String(source.productLineRemark ?? "")
  };
  document.form.productInfo = productInfo;
  document.form.lines = [{
    sourceOrderNo: source.billNo,
    sourceLineNo: 1,
    productId: source.productId || "",
    productCode: source.productCode || "",
    productName: source.productName || "",
    spec: source.spec || "",
    unit: source.unit || "",
    warehouseCode: source.warehouseCode || "",
    qty,
    unitPrice: 1,
    lineRemark: String(source.productLineRemark ?? "")
  }];
  document.batchWarehouseCode.value = source.warehouseCode || "";
  document.message.value = `已由生产任务单 ${source.billNo} 回填可完工成品`;
  sourceSelector.close();
  document.markDirty();
}

function resetSourceColumns() {
  sourceSelectorColumns.value = sourceSelectorColumns.value.map((column) => ({ ...column, visible: true }));
}

function sourceSelectorRowKey(row: SelectableProductionTaskLine | unknown) {
  return taskRowKey(row as SelectableProductionTaskLine);
}

function formatSourceSelectorCell(row: unknown, columnKey: string) {
  const value = (row as Record<string, unknown>)[columnKey];
  if (["taskQty", "issuedSets", "completedQty", "completableQty"].includes(columnKey)) {
    return formatQty(value as number | string | undefined);
  }
  return String(value ?? "");
}

function formatQty(value: number | string | undefined) {
  return formatNumber(String(value ?? "0"),"quantity",false);
}

function noop() {}

async function loadByBillNo(billNo: string) {
  await document.loadByBillNo(billNo);
}

function startNew() {
  document.startNew();
}

function applyDetail(detail: DocumentDetail, message = "", sourceLineNo: number | null = null) {
  return document.applyDetail(detail, message, sourceLineNo);
}

watch(replenishOpen, open => {
  const dialog = replenishDialog.value;
  if (!open || !dialog) return;
  releaseReplenishment = modalLayer(dialog,() => { if (!replenishing.value) resetReplenishment(); });
  dialog.showModal();
}, {flush:"post"});

watch([() => document.form.billNo, document.stockCountContextRevision, canReplenish],
  resetReplenishment, { flush: "sync" });
onBeforeUnmount(resetReplenishment);

defineExpose({ loadByBillNo, startNew, applyDetail });
</script>
