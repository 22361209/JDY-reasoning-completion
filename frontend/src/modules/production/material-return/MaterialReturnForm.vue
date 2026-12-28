<template>
  <DocumentForm
    print-type="material-return"
    :show-product-info-section="Boolean(document.form.productInfo)"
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
    test-prefix="material-return"
    party-label="来源"
    party-type="customer"
    :show-party-head-fields="false"
    :show-source-order-no-head-field="true"
    :source-order-no-head-readonly="true"
    :show-owner-name-head-field="false"
    bill-date-label="单据日期"
    department-label="生产车间"
    source-order-no-label="来源领料单"
    :is-document-form="true"
    :is-stock-document-form="false"
    :is-draft="document.isDraft.value"
    :can-create="document.canCreate.value && !document.stockCountBusy.value"
    :can-edit="document.canEdit.value"
    :can-output="document.canOutput.value"
    :source-locked-lines="true"
    :department-readonly="true"
    remaining-qty-label="可退数量"
    qty-label="退料数量"
    :show-executed-qty-column="false"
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
    :show-delete="document.showDelete.value"
    :show-source-select="true"
    :can-source-select="document.canEdit.value && !document.form.billNo && !document.form.documentId"
    source-select-label="选择领料来源"
    source-select-test-id="material-return-open-source-selector"
    :can-trace-source-order="document.canTraceSourceOrder.value"
    :show-source-line-column="document.showSourceLineColumn.value"
    :show-party-code-column="false"
    :show-execution-columns="document.showExecutionColumns.value"
    :show-price-amount-columns="document.showPriceAmountColumns"
    :show-material-returnfo-section="document.showProductInfoSection"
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
    :source-actions-wide="true"
    @create="startNew"
    @save="document.save"
    @audit="document.audit"
    @reverse="document.openRiskyAction('reverse')"
    @red-reverse="document.openRiskyAction('redReverse')"
    @void-document="document.openLifecycleAction('void')"
    @close-document="document.openLifecycleAction('close')"
    @unclose-document="document.openLifecycleAction('unclose')"
    @freeze-document="document.openLifecycleAction('freeze')"
    @unfreeze-document="document.openLifecycleAction('unfreeze')"
    @source-select="openSourceSelector"
    @delete-document="document.deleteCurrent"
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
    @select-party-option="document.selectPartyOption($event, 'material-return-party')"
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
    <template v-if="document.form.lines.length" #sourceActions>
      <div class="material-return-source-actions">
        <span v-if="document.form.parentLineNo">母件行 #{{ document.form.parentLineNo }} · {{ document.form.productInfo?.productCode }} {{ document.form.productInfo?.productName }}</span>
        <button
          type="button"
          data-testid="material-return-open-availability-basis"
          @click="openAvailabilityBasis"
        >查看可退依据</button>
        <span>部分完工可退余料，已关闭任务须先反关闭。</span>
      </div>
    </template>
  </DocumentForm>
  <SourceSelectorDialog
    :picker="sourceSelector"
    :open="sourceSelectorOpen"
    test-prefix="material-return"
    title="选择可退领料行"
    description="选择同一领料单的材料行。部分完工后按冻结用料保留已审核完工所需材料，余量退回原仓；已关闭任务须先反关闭，报废或领料红字关联仍不可退。成品数量与材料数量分别展示，同一任务用料的可退额度共享，不按行相加。"
    v-model:keyword="sourceSelectorKeyword"
    search-placeholder="领料单号/任务单号/物料/仓库"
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
  <dialog v-if="availabilityBasisOpen" ref="basisDialog" class="dialog material-return-basis-dialog"
    data-testid="material-return-availability-basis-dialog" aria-labelledby="material-return-basis-title"
    @cancel.prevent>
      <ModalClose @close="closeAvailabilityBasis" />
      <h3 id="material-return-basis-title">可退依据</h3>
      <p>最低保留按任务冻结用料和已审核完工量确定。以下是最近一次查询的数量，保存和审核时会重新核对。</p>
      <p class="material-return-basis-note" data-testid="material-return-quantity-warning">
        本次退料不得超过当前可退数量；同一任务用料的额度由各来源行共享，不能逐行相加。历史依据缺失时显示“无法计算”，不能据此退料。
      </p>
      <div class="material-return-basis-lines">
        <section
          v-for="(line, index) in document.form.lines"
          :key="line.sourceIssueLineId || index"
          class="material-return-basis-line"
          :data-testid="`material-return-availability-basis-row-${index + 1}`"
        >
          <h4>
            <span>{{ line.productCode }}</span>
            <span>{{ line.productName || '材料' }}</span>
            <span>规格型号 {{ line.spec || '—' }}</span>
          </h4>
          <p class="material-return-basis-source">来源：{{ line.sourceOrderNo || document.form.sourceOrderNo }} 第 {{ line.sourceLineNo ?? '—' }} 行 · 原仓 {{ line.warehouseCode }}</p>
          <div class="material-return-basis-group">
            <h5>成品数量（按任务成品单位）</h5>
            <dl class="material-return-basis-facts material-return-basis-product">
              <div v-for="field in productQuantityFields" :key="field.key">
                <dt>{{ field.label }}</dt>
                <dd :data-testid="`material-return-availability-basis-${field.key}-${index + 1}`">{{ formatQty(quantityFact(line, field.key)) }}</dd>
              </div>
            </dl>
          </div>
          <div class="material-return-basis-group">
            <h5>材料数量{{ line.unit ? `（${line.unit}）` : '' }}</h5>
            <dl class="material-return-basis-facts">
              <div v-for="field in materialQuantityFields" :key="field.key" :class="{ 'material-return-basis-limit': field.key === 'remainingQty' }">
                <dt>{{ field.label }}</dt>
                <dd :data-testid="`material-return-availability-basis-${field.key}-${index + 1}`">{{ formatQty(quantityFact(line, field.key)) }}</dd>
              </div>
            </dl>
          </div>
        </section>
      </div>
      <div class="dialog-actions">
        <button ref="basisCloseButton" class="uc-btn" type="button" data-testid="material-return-close-availability-basis" @click="closeAvailabilityBasis">关闭</button>
      </div>
  </dialog>
  <p v-if="document.canRead.value && document.form.status === 'AUDITED' && document.snapshotInfo.value">{{ document.snapshotInfo.value }}</p>
  <ProductionConflict v-if="showProductionConflict(document.canRead.value, document.versionConflict.value, document.form.billNo)"
    type="materialReturn" :bill-no="document.form.billNo" :version="document.form.version" @reload="loadByBillNo(document.form.billNo)" />
  <DocumentDialogs correction-required :correction-message="document.message.value" v-bind="dialogBindings" v-on="dialogHandlers" />
</template>

<script setup lang="ts">
import { modalLayer } from "../../workspace/overlayStack";
import { formatNumber } from "../../../shared/ui-constitution/numberFormat";
import { productionReferenceColumns, showProductionConflict } from "../productionInteraction";
import ProductionConflict from "../ProductionConflict.vue";
import { computed, nextTick, ref, watch, onBeforeUnmount } from "vue";
import { useSourceSelectorLifecycle } from "../../../app/sourceSelectorLifecycle";
import DocumentDialogs from "../../../components/DocumentDialogs.vue";
import DocumentForm from "../../../components/DocumentForm.vue";
import SourceSelectorDialog, { type SourceSelectorColumn } from "../../../components/SourceSelectorDialog.vue";
import type { DocumentDetail, OpenableDocumentType } from "../../../services/documentApi";
import { fetchMaterialReturnPreview, fetchSelectableMaterialReturnSources, type MaterialReturnQuantityFacts, type SelectableMaterialReturnLine } from "../../../services/productionApi";
import { useMaterialReturnDocument } from "./useMaterialReturnDocument";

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

const document = useMaterialReturnDocument({
  userName: () => props.userName,
  hasPermission: props.hasPermission,
  markDirty: () => emit("markDirty"),
  clearDirty: () => emit("clearDirty"),
  requestOpenDocument: (payload) => emit("requestOpenDocument", payload)
});

const availabilityBasisOpen = ref(false);
const basisDialog = ref<HTMLDialogElement>();
let releaseBasis: (()=>void) | undefined;
const basisCloseButton = ref<HTMLButtonElement | null>(null);
let basisTrigger: HTMLButtonElement | null = null;
type QuantityField = { key: keyof MaterialReturnQuantityFacts; label: string };
const productQuantityFields: QuantityField[] = [
  { key: "taskQty", label: "任务数量" },
  { key: "completedQty", label: "已审核完工" }
];
const materialQuantityFields: QuantityField[] = [
  { key: "issueQty", label: "来源领料数量" },
  { key: "returnedQty", label: "来源已退数量" },
  { key: "sourceRemainingQty", label: "来源未退数量" },
  { key: "taskNetIssuedQty", label: "任务净已领" },
  { key: "minimumRetainedQty", label: "完工最低保留" },
  { key: "taskReturnableQty", label: "任务用料可退额度" },
  { key: "remainingQty", label: "当前可退数量" }
];
const quantityFields = [...productQuantityFields, ...materialQuantityFields];

const sourceSelectorColumns = ref<SourceSelectorColumn[]>([
  { key: "selection", title: "选", width: 42, visible: true, configurable: false },
  ...productionReferenceColumns(),
  ...[
    ["billNo", "领料单号", 170], ["taskNo", "任务单号", 170], ["parentLineNo", "母件行", 80], ["lineNo", "来源行", 80],
    ["productCode", "物料编码", 140], ["productName", "物料名称", 180], ["spec", "规格型号", 130],
    ["taskQty", "成品任务数量", 125], ["completedQty", "成品已审核完工", 145],
    ["taskNetIssuedQty", "任务材料净已领", 145], ["minimumRetainedQty", "材料最低保留", 135],
    ["remainingQty", "当前材料可退", 135], ["unit", "材料单位", 90], ["warehouseCode", "原仓库", 110],
    ["issueQty", "来源领料数量", 125], ["returnedQty", "来源已退数量", 125],
    ["sourceRemainingQty", "来源材料未退", 130], ["taskReturnableQty", "任务材料可退额度", 155]
  ].map(([key, title, width]) => ({ key: String(key), title: String(title), width: Number(width), visible: true }))
]);
const sourceSelector = useSourceSelectorLifecycle<SelectableMaterialReturnLine>({
  canUse: () => document.canEdit.value && !props.locked,
  contextKey: () => JSON.stringify([document.form.billNo, document.form.partyCode, document.form.sourceOrderNo]),
  rowKey: sourceSelectorRowKey, fetchRows: fetchSelectableMaterialReturnSources,
  countLabel: (count) => `${count} 行已选`,
  emptyMessage: "没有可退的原仓领料行；已关闭任务须先反关闭。", loadErrorMessage: "领料来源加载失败。", formatQty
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
  pendingDeleteDocument: document.pendingDeleteDocument.value,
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
  confirmDeleteDocument: document.confirmDeleteDocument,
  cancelDeleteDocument: document.cancelDeleteDocument,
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
  const rows = sourceSelector.selectedRowList.value;
  const source = rows[0];
  if (!source?.billNo || rows.some(row => row.billNo !== source.billNo)) {
    sourceSelector.setMessage("请选择同一领料单的一个或多个来源行。"); return;
  }
  if (rows.some(row => !/^\d{1,14}(?:\.\d{1,4})?$/.test(String(row.remainingQty)))) {
    sourceSelector.setMessage("来源行可退依据无法计算，请重新查询并核对来源记录。"); return;
  }
  if (rows.some(row => !/[1-9]/.test(String(row.remainingQty)))) {
    sourceSelector.setMessage("来源行已无可退数量，请重新查询。"); return;
  }
  const preview = await sourceSelector.previewRead.run(signal => fetchMaterialReturnPreview(source.billNo!,signal));
  if (!current() || !document.canEdit.value || props.locked) return;
  if (!preview?.ok) {
    sourceSelector.setMessage(preview?.message || "退料预览超时，请重试");
    return;
  }
  const parentLineId = String(preview.data?.parentLineId || source.parentLineId || "") || undefined;
  if (rows.some(row => row.parentLineId && row.parentLineId !== parentLineId)) {
    sourceSelector.setMessage("来源母件行不一致，请重新选择。"); return;
  }
  document.form.parentLineId = parentLineId;
  document.form.parentLineNo = source.parentLineNo;
  document.form.productInfo = preview.data?.productInfo as DocumentDetail["productInfo"];
  document.form.sourceOrderNo = source.billNo;
  document.form.department = source.department || "历史未留存";
  document.form.lines = rows.map(row => ({
    sourceIssueLineId: row.sourceIssueLineId, sourceOrderNo: row.billNo,
    sourceLineNo: Number(row.lineNo), productId: row.productId || "", productCode: row.productCode || "",
    productName: row.productName || "", spec: row.spec || "", unit: row.unit || "",
    warehouseCode: row.warehouseCode || "", qty: String(row.remainingQty),
    taskQty: row.taskQty, completedQty: row.completedQty, taskNetIssuedQty: row.taskNetIssuedQty,
    minimumRetainedQty: row.minimumRetainedQty, sourceRemainingQty: row.sourceRemainingQty,
    taskReturnableQty: row.taskReturnableQty, remainingQty: String(row.remainingQty),
    returnedQty: row.returnedQty, issueQty: row.issueQty, unitPrice: 0, lineRemark: ""
  }));
  document.message.value = `已选择领料单 ${source.billNo}，请填写本次退料数量`;
  sourceSelector.close(); document.markDirty();
}

function resetSourceColumns() {
  sourceSelectorColumns.value = sourceSelectorColumns.value.map((column) => ({ ...column, visible: true }));
}

function sourceSelectorRowKey(row: SelectableMaterialReturnLine | unknown) {
  return String((row as SelectableMaterialReturnLine).sourceIssueLineId ?? "");
}

function formatSourceSelectorCell(row: unknown, columnKey: string) {
  const value = (row as Record<string, unknown>)[columnKey];
  if (quantityFields.some(field => field.key === columnKey)) {
    return formatQty(value as number | string | null | undefined);
  }
  return String(value ?? "");
}

function formatQty(value: number | string | null | undefined) {
  if (value == null || !String(value).trim()) return "无法计算";
  return formatNumber(String(value ?? "0"),"quantity",false);
}

function quantityFact(line: MaterialReturnQuantityFacts, key: keyof MaterialReturnQuantityFacts) {
  return line[key];
}

async function openAvailabilityBasis(event: MouseEvent) {
  basisTrigger = event.currentTarget as HTMLButtonElement;
  availabilityBasisOpen.value = true;
  await nextTick();
  basisCloseButton.value?.focus();
}

function closeAvailabilityBasis() {
  availabilityBasisOpen.value = false;
  basisTrigger?.focus();
}

async function loadByBillNo(billNo: string) {
  availabilityBasisOpen.value = false;
  await document.loadByBillNo(billNo);
}

function startNew() {
  availabilityBasisOpen.value = false;
  document.startNew();
}

function applyDetail(detail: DocumentDetail, message = "", sourceLineNo: number | null = null) {
  availabilityBasisOpen.value = false;
  return document.applyDetail(detail, message, sourceLineNo);
}

watch(basisDialog, el => {
  releaseBasis?.();
  releaseBasis = undefined;
  if (!el) return;
  const release = modalLayer(el,closeAvailabilityBasis);
  releaseBasis = () => { el.close(); release(); };
  el.showModal();
}, {flush:"post"});
onBeforeUnmount(() => releaseBasis?.());
defineExpose({ loadByBillNo, startNew, applyDetail });
</script>

<style scoped>
.material-return-basis-dialog::backdrop { background:#0c223c59; }
.material-return-source-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
  min-width: 0;
}

.material-return-source-actions > span {
  color: #475569;
  font-size: 12px;
}

.material-return-source-actions > p {
  flex-basis: 100%;
  margin: 0;
  white-space: normal;
  overflow-wrap: anywhere;
}

.dialog.material-return-basis-dialog {
  width: min(1040px, calc(100vw - 48px));
  max-height: calc(100vh - 48px);
  display: flex;
  flex-direction: column;
}

.material-return-basis-note {
  padding: 10px 12px;
  background: #f4f7fb;
  border-left: 3px solid #a6b7cf;
}

.material-return-basis-lines {
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
}

.material-return-basis-line {
  padding: 16px 0;
  border-bottom: 1px solid #e2e8f0;
}

.material-return-basis-line:first-child {
  padding-top: 4px;
}

.material-return-basis-line h4,
.material-return-basis-line h5 {
  margin: 0 0 8px;
  overflow-wrap: anywhere;
}

.material-return-basis-line h4 {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(180px, 100%), 1fr));
  gap: 4px 12px;
  font-size: 14px;
}

.material-return-basis-line h5 {
  color: #475569;
  font-size: 12px;
  font-weight: 500;
}

.material-return-basis-line .material-return-basis-source {
  margin: 0 0 14px;
  overflow-wrap: anywhere;
}

.material-return-basis-group + .material-return-basis-group {
  margin-top: 14px;
}

.material-return-basis-facts {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
  margin: 0;
}

.material-return-basis-product {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

.material-return-basis-facts > div {
  padding: 10px 12px;
  background: #f8fafc;
}

.material-return-basis-facts dt {
  color: #475569;
  font-size: 12px;
}

.material-return-basis-facts dd {
  margin: 6px 0 0;
  font-size: 16px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}

.material-return-basis-facts > .material-return-basis-limit {
  background: #edf4fb;
}

@media (max-width: 640px) {
  .material-return-basis-facts {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
