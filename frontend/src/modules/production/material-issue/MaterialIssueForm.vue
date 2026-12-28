<template>
  <DocumentForm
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
    test-prefix="material-issue"
    party-label="来源"
    party-type="customer"
    :show-party-head-fields="false"
    :show-source-order-no-head-field="true"
    :source-order-no-head-readonly="true"
    :show-owner-name-head-field="false"
    bill-date-label="单据日期"
    department-label="领料车间"
    source-order-no-label="选源单"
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
    source-select-label="选源单"
    source-select-test-id="material-issue-open-source-selector"
    :show-push-down="true"
    :can-push-down="canPushDownProductIn"
    push-down-label="下推产品入库"
    push-down-test-id="push-product-in-from-material-issue"
    :show-extra-action="canPushDownMaterialScrap"
    :can-extra-action="canPushDownMaterialScrap"
    extra-action-label="材料报废"
    extra-action-test-id="push-material-scrap-from-material-issue"
    :can-trace-source-order="document.canTraceSourceOrder.value"
    :show-source-line-column="document.showSourceLineColumn.value"
    :show-party-code-column="false"
    :show-execution-columns="document.showExecutionColumns.value"
    :show-executed-qty-column="document.showExecutedQtyColumn"
    :execution-qty-label="document.executionQtyLabel"
    :remaining-qty-label="document.remainingQtyLabel"
    :qty-label="document.qtyLabel"
    :show-stock-columns="document.showStockColumns.value"
    :stock-column-mode="document.stockColumnMode"
    :stock-available-label="document.stockAvailableLabel"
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
    @create="startNew"
    @save="document.save()"
    @audit="document.audit"
    @reverse="document.openRiskyAction('reverse')"
    @red-reverse="document.openRiskyAction('redReverse')"
    @void-document="document.openLifecycleAction('void')"
    @close-document="document.openLifecycleAction('close')"
    @unclose-document="document.openLifecycleAction('unclose')"
    @freeze-document="document.openLifecycleAction('freeze')"
    @unfreeze-document="document.openLifecycleAction('unfreeze')"
    @source-select="openSourceSelector"
    @push-down="pushDownProductIn"
    @extra-action="pushDownMaterialScrap"
    @delete-document="noop"
    @export-document="document.exportCurrent"
    @print-document="previewOpen = document.canOutput.value"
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
    @select-party-option="document.selectPartyOption($event, 'material-issue-party')"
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
        <label>领料方式
          <select :disabled="locked || !document.canEdit.value || !!document.form.redSourceBillNo || !canSupplement" :value="document.form.issueType || 'MANUAL'" @change="changeIssueType">
            <option value="MANUAL">普通实领</option>
            <option value="SUPPLEMENT">超额称重补料</option>
          </select>
        </label>
    </template>
    <template #heatLot="{ index }">
      <div class="lot-cell" v-if="document.form.lines[index]">
        <input v-model="document.form.lines[index].heatLotNo" type="text" aria-label="炉批号" :data-testid="'issue-heat-'+index"
          :disabled="locked || !document.canEdit.value || !!document.form.redSourceBillNo" @input="document.markDirty()" />
        <button type="button" v-if="index>0 && !locked && document.canEdit.value && !document.form.redSourceBillNo"
          :disabled="!document.form.lines[index].productCode.trim() || !previousHeat(document.form.lines,index)"
          @click="document.form.lines[index].heatLotNo=previousHeat(document.form.lines,index); document.markDirty()">沿用上行</button>
      </div>
    </template>
    <template #parentSummary>
      <span v-if="document.form.parentLineNo">来源母件行 #{{ document.form.parentLineNo }}</span>
    </template>
    <template #productionFields>
      <fieldset v-if="!document.form.billNo || document.form.issueType === 'SUPPLEMENT' || (document.canEdit.value && document.form.lines.some(line => line.netWeight))" class="weighing-fields" :disabled="locked || !document.canEdit.value || !!document.form.redSourceBillNo">
        <template v-if="document.form.issueType === 'SUPPLEMENT'">
          <label>补料原因<input v-model="document.form.supplementReason" :disabled="!canSupplement" maxlength="1000" @input="document.markDirty()" /></label>
          <label>核准补料上限<input v-model.trim="document.form.approvedSupplementLimit" :disabled="!canSupplement" inputmode="decimal" @input="document.markDirty()" /></label>
          <span>仅限一行，按已确认报废量补领，核准额度须与本次补领量相同。</span>
        </template>
        <template v-if="!document.form.billNo">
          <input v-model.trim="taskNumber" placeholder="输入任务单号" title="足额后再领，输入任务单号" aria-label="按任务单号领料" />
          <input v-model.trim="taskRowNumber" aria-label="母件行号" placeholder="母件行号（多行必填）" inputmode="numeric" maxlength="3" />
          <button type="button" :disabled="!taskNumber || (fetchingTask && loadingNumber === taskNumber)" @click="loadTask(taskRowNumber)">加载任务</button>
        </template>
        <div v-show="!!line.netWeight && document.canEdit.value" class="weighing-row" v-for="(line,index) in document.form.lines" :key="index">
          <template v-if="line.netWeight && ['件','只','个','片','套','支','PCS'].includes(String(line.unit).toUpperCase())">
            <label>{{ line.productCode }} 实称总重<input :value="weights.get(line)" inputmode="decimal" placeholder="仅核对，不保存"
              @input="weights.set(line,($event.target as HTMLInputElement).value.trim())" /></label>
            <span role="status">{{ weightWarning(weights.get(line),line.qty,line.netWeight) }}</span>
          </template>
        </div>
      </fieldset>
    </template>
  </DocumentForm>
  <SourceSelectorDialog
    :picker="sourceSelector"
    :open="sourceSelectorOpen"
    test-prefix="material-issue"
    title="选择生产任务单"
    description="已审核或已下达，且存在剩余可领子件的生产任务单。"
    v-model:keyword="sourceSelectorKeyword"
    search-placeholder="任务单号/计划单号/产品/车间"
    :loading="sourceSelectorLoading"
    :rows="sourceSelectorRows"
    :columns="sourceSelectorColumns"
    :selected="sourceSelectorSelected"
    :count-label="selectedSourceLineCount"
    :summary-items="sourceSelectorSummaryItems"
    :message="sourceSelectorMessage"
    :row-key="sourceSelectorRowKey"
    :format-cell="formatSourceSelectorCell"
    :show-column-settings="true"
    :show-select-all="false"
    @query-change="sourceSelector.load"
    @toggle="sourceSelector.toggleRow"
    @close="closeSourceSelector"
    @confirm="confirmSourceSelector"
    @reset-columns="resetSourceColumns"
  />
  <p v-if="document.canRead.value && document.form.status === 'AUDITED' && document.snapshotInfo.value">{{ document.snapshotInfo.value }}</p>
  <ProductionConflict v-if="showProductionConflict(document.canRead.value, document.versionConflict.value, document.form.billNo)"
    type="materialIssue" :bill-no="document.form.billNo" :version="document.form.version" @reload="loadByBillNo(document.form.billNo)" />
  <DocumentDialogs correction-required :correction-message="document.message.value" v-bind="dialogBindings" v-on="dialogHandlers" />
  <DocumentPrintPreviewDialog v-if="previewOpen && document.canOutput.value"
    type="material-issue" :bill-no="document.form.billNo" :version="`${document.form.version ?? ''}:${document.form.status}`"
    @printed="document.form.printCount=Math.max(document.form.printCount??0,$event)" @close="previewOpen=false" />
</template>

<script setup lang="ts">
import { formatNumber } from "../../../shared/ui-constitution/numberFormat";
import { taskRowKey } from "../multiparent/taskBinding";
import { previousHeat, weightWarning } from "../../workspace/lineHints";
import DocumentPrintPreviewDialog from "../../print/DocumentPrintPreviewDialog.vue";
import { productionReferenceColumns, showProductionConflict } from "../productionInteraction";
import ProductionConflict from "../ProductionConflict.vue";
import { hasDocumentPermission } from "../../../app/documentPermissions";
import { readScope } from "../../../services/readScope";
import { computed, watchEffect, onBeforeUnmount, ref, watch } from "vue";
import { useSessionStore } from "../../../stores/session";
import { useSourceSelectorLifecycle } from "../../../app/sourceSelectorLifecycle";
import DocumentDialogs from "../../../components/DocumentDialogs.vue";
import DocumentForm from "../../../components/DocumentForm.vue";
import SourceSelectorDialog, { type SourceSelectorColumn } from "../../../components/SourceSelectorDialog.vue";
import type { DocumentDetail, RoutableDocumentType } from "../../../services/documentApi";
import {
  fetchMaterialIssuePreviewFromTask, fetchProductionTaskDetail,
  checkMaterialScrapPushEligibility,
  fetchSelectableProductionTasks,
  pushDownMaterialIssueProductIn,
  type MaterialIssuePreview,
  type MaterialIssuePreviewLine,
  type SelectableProductionTaskLine
} from "../../../services/productionApi";
import { useMaterialIssueDocument } from "./useMaterialIssueDocument";

const previewOpen = ref(false);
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
  requestOpenDocument: [payload: { type: RoutableDocumentType; billNo: string; sourceLineNo?: number | null; createdDraft?: boolean }];
  requestPushMaterialScrap: [payload: { issueBillNo: string; expectedVersion?: string; parentLineId?: string }];
}>();

const document = useMaterialIssueDocument({
  userName: () => props.userName,
  hasPermission: props.hasPermission,
  markDirty: () => emit("markDirty"),
  clearDirty: () => emit("clearDirty"),
  requestOpenDocument: (payload) => emit("requestOpenDocument", payload)
});

const sourceSelectorColumns = ref<SourceSelectorColumn[]>([
  { key: "selection", title: "选", width: 42, visible: true, configurable: false },
  ...productionReferenceColumns(),
  { key: "billNo", title: "生产任务单", width: 150, visible: true },
  { key: "parentLineNo", title: "母件行", width: 78, visible: true },
  { key: "planNo", title: "生产计划单", width: 150, visible: true },
  { key: "billDate", title: "单据日期", width: 120, visible: true },
  { key: "department", title: "生产车间", width: 120, visible: true },
  { key: "productCode", title: "物料编码", width: 130, visible: true },
  { key: "productName", title: "物料名称", width: 180, visible: true },
  { key: "spec", title: "规格型号", width: 140, visible: true },
  { key: "unit", title: "单位", width: 80, visible: true },
  { key: "warehouseCode", title: "入库仓库", width: 110, visible: true },
  { key: "bomCode", title: "BOM", width: 120, visible: true },
  { key: "bomVersionNo", title: "BOM 版本", width: 90, visible: true },
  { key: "taskQty", title: "生产任务数量", width: 120, visible: true },
  { key: "completedQty", title: "已完工数量", width: 110, visible: true },
  { key: "remainingProductQty", title: "生产剩余数量", width: 120, visible: true },
  { key: "requiredQty", title: "应领数量", width: 110, visible: true },
  { key: "issuedQty", title: "已领数量", width: 110, visible: true },
  { key: "remainingQty", title: "剩余可领", width: 110, visible: true }
]);
const sourceSelector = useSourceSelectorLifecycle<SelectableProductionTaskLine>({
  canUse: () => document.canEdit.value && !props.locked,
  contextKey: () => JSON.stringify([document.form.billNo, document.form.partyCode, document.form.sourceOrderNo]),
  rowKey: sourceSelectorRowKey,
  fetchRows: fetchSelectableProductionTasks,
  quantityField: "remainingQty",
  countLabel: (count) => `${count} 张已选`,
  quantityLabel: "剩余可领合计",
  selectedQuantityLabel: "已选可领",
  emptyMessage: "当前过滤条件下暂无可选生产任务单。",
  loadErrorMessage: "生产任务选单列表加载失败。",
  formatQty,
  selectionMode: "single"
});
const sourceSelectorOpen = sourceSelector.open;
const sourceSelectorLoading = sourceSelector.loading;
const sourceSelectorMessage = sourceSelector.message;
const sourceSelectorKeyword = sourceSelector.keyword;
const sourceSelectorRows = sourceSelector.rows;
const sourceSelectorSelected = sourceSelector.selected;
const selectedSourceLineCount = sourceSelector.countLabel;
const sourceSelectorSummaryItems = sourceSelector.summaryItems;

const canPushDownProductIn = computed(() => (
  document.form.status === "AUDITED" &&
  Boolean(document.form.billNo) &&
  document.canRead.value && hasDocumentPermission(props.hasPermission, "productIn", "create")
));
const materialScrapPushEligible = ref(false);
const hasMaterialScrapPushHeader = computed(() => (
  document.form.status === "AUDITED" &&
  document.form.closeStatus !== "CLOSED" &&
  document.form.frozenStatus !== "FROZEN" &&
  !document.form.redSourceBillNo &&
  !document.form.redReverseBillNo &&
  Boolean(document.form.billNo) &&
  document.canRead.value && hasDocumentPermission(props.hasPermission, "materialScrap", "create")
));
const canPushDownMaterialScrap = computed(() => (
  hasMaterialScrapPushHeader.value && materialScrapPushEligible.value
));
let materialScrapEligibilityRequest = 0;
const weights=ref(new Map<object,string>());
const session = useSessionStore();
const sourceContextRevision = ref(0);
let wrapperActive = true;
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

const taskNumber = ref("");
const taskRowNumber = ref("");
const fetchingTask = ref(false);
const canSupplement = computed(() => hasDocumentPermission(props.hasPermission, "materialIssue", "audit"));
const loadingNumber = ref("");
let loadTaskSeq = 0;
const taskRead = readScope();
const eligibilityRead = readScope();
let pushingProduct = false;
watch(taskNumber, () => { taskRowNumber.value = ""; });
watch([taskNumber,taskRowNumber,()=>props.locked,()=>document.canEdit.value], () => {
  taskRead.cancel();
  loadTaskSeq++;
  fetchingTask.value = false;
}, {flush:"sync"});

watch(()=>document.form.lines.map(line=>[line,line.productCode] as const), (rows,previous)=>{
  const current=new Map(rows);
  for (const [line,code] of previous) if (current.get(line)!==code) weights.value.delete(line);
});
watch(() => [session.masterDataSessionKey.value, session.accountSetId.value, session.accountSetCode.value,
  JSON.stringify(session.permissionCodes.value), document.form.billNo, document.stockCountContextRevision.value], () => {
  resetTaskLoad();
  sourceContextRevision.value += 1;
}, { flush: "sync" });
onBeforeUnmount(() => { taskRead.cancel(); eligibilityRead.cancel(); wrapperActive = false; sourceContextRevision.value += 1; materialScrapEligibilityRequest += 1; });

watch(
  () => [
    document.form.billNo,
    document.form.status,
    document.form.closeStatus,
    document.form.frozenStatus,
    document.form.redSourceBillNo,
    document.form.redReverseBillNo,
    sourceContextRevision.value
  ] as const,
  async () => {
    eligibilityRead.cancel();
    const currentRequest = materialScrapEligibilityRequest + 1;
    materialScrapEligibilityRequest = currentRequest;
    materialScrapPushEligible.value = false;
    if (!wrapperActive || !hasMaterialScrapPushHeader.value) {
      return;
    }
    const checkedBillNo = document.form.billNo;
    const result = await eligibilityRead.run(signal => checkMaterialScrapPushEligibility(checkedBillNo,signal));
    if (
      wrapperActive && currentRequest === materialScrapEligibilityRequest
      && checkedBillNo === document.form.billNo
      && hasMaterialScrapPushHeader.value
    ) {
      materialScrapPushEligible.value = !!result?.ok && result.eligible;
    }
  },
  { immediate: true, flush: "sync" }
);

function resetTaskLoad() {
  taskRead.cancel();
  loadTaskSeq++;
  taskNumber.value = loadingNumber.value = "";
  fetchingTask.value = false;
}

function startNew() {
  resetTaskLoad();
  return document.startNew();
}

function changeIssueType(event: Event) {
  if (!canSupplement.value) return;
  document.form.issueType = (event.target as HTMLSelectElement).value === "SUPPLEMENT" ? "SUPPLEMENT" : "MANUAL";
  document.form.supplementReason = document.form.approvedSupplementLimit = undefined;
  document.markDirty();
}

async function loadTask(rowNumber = "") {
  const billNo = taskNumber.value;
  if (!billNo || (fetchingTask.value && loadingNumber.value === billNo) || !document.canEdit.value || props.locked) return;
  const context = sourceContextRevision.value;
  const before = JSON.stringify(document.form);
  const seq = ++loadTaskSeq;
  loadingNumber.value = billNo;
  fetchingTask.value = true;
  try {
    const parentLineNo = rowNumber ? Number(rowNumber) : undefined;
    let parentLineId: string | undefined;
    if (parentLineNo !== undefined) {
      if (!props.hasPermission("production.task.read")) { document.message.value = "按行号加载需要生产任务查看权限，请从来源单据选择。"; return; }
      const info = await taskRead.run(signal => fetchProductionTaskDetail(billNo,signal));
      if (!wrapperActive || seq !== loadTaskSeq || context !== sourceContextRevision.value || props.locked || !document.canEdit.value) return;
      if (!info) { document.message.value = "任务查询超时，请重试"; return; }
      parentLineId = (info.data as MaterialIssuePreview)?.parentLines?.[parentLineNo-1]?.parentLineId;
      if (!parentLineId) { document.message.value = info.ok ? "请核对母件行号" : info.message; return; }
    }
    const result = await taskRead.run(signal => fetchMaterialIssuePreviewFromTask(billNo,parentLineId,signal));
    if (!wrapperActive || context !== sourceContextRevision.value || !document.canEdit.value || props.locked
        || seq !== loadTaskSeq || taskNumber.value !== billNo || JSON.stringify(document.form) !== before) return;
    if (!result?.ok) { document.message.value = result?.message || "领料预览超时，请重试"; return; }
    if (parentLineId && result.data?.parentLineId !== parentLineId) { document.message.value = "请重新核对来源母件行"; return; }
    applyMaterialIssuePreview(result.data as MaterialIssuePreview, { billNo, parentLineId, parentLineNo });
  } finally {
    if (seq === loadTaskSeq) fetchingTask.value = false;
  }
}

function noop() {}

async function openSourceSelector() {
  if (!document.canEdit.value || props.locked) return;
  if (!document.canEdit.value) {
    return;
  }
  await sourceSelector.openAndLoad({ keyword: document.form.sourceOrderNo || "", columnFilters: {} });
}

function closeSourceSelector() {
  sourceSelector.close();
}

function resetSourceColumns() {
  sourceSelectorColumns.value = sourceSelectorColumns.value.map((column) => ({ ...column, visible: true }));
}

async function confirmSourceSelector() {
  const current = sourceSelector.captureContext();
  if (!current() || !document.canEdit.value || props.locked) return;
  const source = sourceSelector.selectedRowList.value[0];
  if (!source?.billNo) {
    sourceSelector.setMessage("请先选择一张生产任务单。");
    return;
  }
  const result = await sourceSelector.previewRead.run(signal => fetchMaterialIssuePreviewFromTask(source.billNo!,source.parentLineId,signal));
  if (!current() || !document.canEdit.value || props.locked || sourceSelector.selectedRowList.value[0]?.parentLineId !== source.parentLineId) return;
  if (!result?.ok) {
    sourceSelector.setMessage(result?.message || "生产任务领料预览加载失败。");
    return;
  }
  if (source.parentLineId && result.data?.parentLineId !== source.parentLineId) {
    sourceSelector.setMessage("来源母件行已变化，请重选。"); return;
  }
  applyMaterialIssuePreview(result.data as MaterialIssuePreview | undefined, source);
  sourceSelector.close();
}

function applyMaterialIssuePreview(preview: MaterialIssuePreview | undefined, source: SelectableProductionTaskLine) {
  const previewDocument = preview?.document ?? {};
  document.form.parentLineId = preview?.parentLineId || source.parentLineId;
  document.form.parentLineNo = source.parentLineNo;
  document.form.sourceOrderNo = previewDocument.sourceOrderNo || source.billNo || "";
  document.form.partyCode = "";
  document.form.partyName = "";
  document.form.billDate = previewDocument.billDate || document.form.billDate;
  document.form.department = previewDocument.department || source.department || "历史未留存";
  document.form.productInfo = preview?.productInfo ? { ...preview.productInfo } : {
    productCode: source.productCode,
    productName: source.productName,
    spec: source.spec,
    unit: source.unit,
    warehouseCode: source.warehouseCode,
    warehouseName: source.warehouseName,
    currentProductName: source.currentProductName,
    currentWarehouseName: source.currentWarehouseName,
    taskQty: source.taskQty,
    remainingQty: source.remainingProductQty,
    bomCode: source.bomCode,
    bomVersionNo: source.bomVersionNo
  };
  const lines = preview?.lines ?? [];
  document.form.lines = lines.length ? lines.map(previewLineToFormLine) : [];
  document.batchWarehouseCode.value = document.form.lines[0]?.warehouseCode || document.batchWarehouseCode.value;
  document.message.value = `已由生产任务单 ${document.form.sourceOrderNo} 回填领料分录`;
  document.markDirty();
}

function previewLineToFormLine(line: MaterialIssuePreviewLine) {
  const sourceLineNo = normalizedOptionalInt(line.sourceLineNo ?? line.lineNo);
  return {
    materialLineId: line.materialLineId,
    lineNo: sourceLineNo,
    sourceOrderNo: document.form.sourceOrderNo,
    sourceLineNo,
    productId: String(line.productId ?? ""),
    productCode: String(line.productCode ?? ""),
    productName: String(line.productName ?? ""),
    spec: String(line.spec ?? ""),
    unit: String(line.unit ?? ""),
    netWeight: String(line.netWeight ?? ""),
    grossWeight: String(line.grossWeight ?? ""),
    warehouseCode: String(line.warehouseCode ?? "") || "CK-001",
    qty: String(line.qty ?? line.remainingQty ?? ""),
    remainingQty: String(line.remainingQty ?? "0"),
    stockOnHand: line.stockOnHand,
    stockReserved: line.stockReserved,
    stockProduct: line.productCode, stockWarehouse: line.warehouseCode,
    stockAvailable: line.stockAvailable,
    stockInTransit: line.stockInTransit,
    unitPrice: 0,
    lineRemark: String(line.lineRemark ?? "")
  };
}

async function pushDownProductIn() {
  if (pushingProduct) return;
  pushingProduct = true;
  try { await createProductIn(); } finally { pushingProduct=false; }
}
async function createProductIn() {
  if (!canPushDownProductIn.value) {
    return;
  }
  const revision = sourceContextRevision.value;
  const billNoAtDispatch = document.form.billNo;
  const result = await pushDownMaterialIssueProductIn(billNoAtDispatch, document.form.version, undefined, undefined, document.form.parentLineId);
  if (!wrapperActive || revision !== sourceContextRevision.value || !canPushDownProductIn.value) return;
  if (!result.ok) {
    document.versionConflict.value = Boolean(result.versionConflict);
    document.message.value = result.message || "生产领料单下推产品入库失败。";
    return;
  }
  const billNo = String(result.data?.billNo ?? "");
  if (!billNo) {
    document.message.value = "产品入库单已生成，但返回单号为空。";
    return;
  }
  document.message.value = `已下推生成产品入库单草稿 ${billNo}`;
  emit("requestOpenDocument", { type: "productIn", billNo, createdDraft: true });
}

function pushDownMaterialScrap() {
  if (!canPushDownMaterialScrap.value) {
    return;
  }
  emit("requestPushMaterialScrap", { issueBillNo: document.form.billNo, parentLineId: document.form.parentLineId, expectedVersion: document.form.version });
}

function sourceSelectorRowKey(row: SelectableProductionTaskLine | unknown) {
  return taskRowKey(row as SelectableProductionTaskLine);
}

function formatSourceSelectorCell(row: unknown, columnKey: string) {
  const value = (row as Record<string, unknown>)[columnKey];
  if (["taskQty", "completedQty", "remainingProductQty", "requiredQty", "issuedQty", "remainingQty"].includes(columnKey)) {
    return formatQty(value);
  }
  return String(value ?? "");
}

function formatQty(value: unknown) {
  return formatNumber(String(value ?? "0"),"quantity",false);
}

function normalizedOptionalInt(value: unknown) {
  const parsed = Number(value);
  return Number.isInteger(parsed) ? parsed : undefined;
}

async function loadByBillNo(billNo: string) {
  await document.loadByBillNo(billNo);
}


function applyDetail(detail: DocumentDetail, message = "", sourceLineNo: number | null = null) {
  return document.applyDetail(detail, message, sourceLineNo);
}

function setMessage(message: string, conflict = false) {
  document.versionConflict.value = conflict;
  document.message.value = message;
}

defineExpose({ loadByBillNo, startNew, applyDetail, setMessage });
watchEffect(() => { if (!document.canOutput.value) previewOpen.value = false; });
</script>

<style scoped>
.weighing-fields { min-width: 0; display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; background: white; border: 0; padding: 3px 12px; margin: 0; }
.weighing-fields label, .weighing-row { display: inline-flex; gap: 6px; align-items: center; }
.weighing-fields input, .weighing-fields select { width: 155px; height: 26px; border: 0; border-bottom: 1px solid #bbc8d7; border-radius: 0; padding: 0 4px; background: transparent; color: var(--uc-ink); }
.weighing-fields :is(input,select):focus { outline: 2px solid var(--uc-primary); }
.weighing-fields button { border: 1px solid var(--uc-border); border-radius: 4px; background: white; color: var(--uc-primary); }
.weighing-fields button:disabled { color: var(--uc-muted); }
.weighing-fields span { color: #885010; }
@media (max-width:1280px) {
  .weighing-fields { max-height:82px; overflow:auto; flex:none; }
}
</style>
