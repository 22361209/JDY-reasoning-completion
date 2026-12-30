<template>
  <DocumentForm
    print-type="purchase-return"
    :title="title"
    :subtitle="subtitle"
    :status-label="document.statusLabel.value"
    :status-class="statusClass"
    :locked="locked || document.replenishmentReviewBusy.value"
    :lock-message="lockMessage"
    :can-override-lock="canOverrideLock"
    :dirty="dirty"
    :message="document.message.value"
    :form="document.form"
    test-prefix="purchase-return"
    party-label="供应商"
    party-type="supplier"
    :is-document-form="true"
    :is-stock-document-form="true"
    :is-draft="document.isDraft.value"
    :can-create="document.canCreate.value && !document.stockCountBusy.value"
    :can-edit="document.canEdit.value"
    :can-output="document.canOutput.value"
    :can-audit="document.canAudit.value"
    :can-reverse="document.canReverse.value"
    :can-red-reverse="false"
    :show-red-reverse="false"
    :can-void="document.canVoid.value"
    :can-close="document.canClose.value"
    :can-unclose="document.canUnclose.value"
    :can-freeze="document.canFreeze.value"
    :can-unfreeze="document.canUnfreeze.value"
    :show-close="document.showCloseFreezeActions.value"
    :show-unclose="document.showCloseFreezeActions.value"
    :show-freeze="document.showCloseFreezeActions.value"
    :show-unfreeze="document.showCloseFreezeActions.value"
    :show-delete="document.showDelete.value"
    :can-delete="document.canDelete.value"
    :show-source-select="true"
    :can-source-select="document.canEdit.value"
    source-select-label="选源单"
    source-select-test-id="purchase-return-open-source-selector"
    :show-extra-action="Boolean(document.form.billNo)"
    :can-extra-action="document.canOpenReplenishment.value"
    :extra-action-label="document.replenishment.value?.status === 'LEGACY_PENDING' ? '复核原单补齐' : '查看原单补齐'"
    extra-action-test-id="purchase-return-replenishment-open"
    :source-actions-wide="true"
    :can-trace-source-order="document.canTraceSourceOrder.value"
    :show-source-line-column="document.showSourceLineColumn.value"
    :show-execution-columns="document.showExecutionColumns.value"
    :entry-table-colspan="document.entryTableColspan.value"
    :entry-total-colspan="document.entryTotalColspan.value"
    :total-amount="document.totalAmount.value"
    :show-tax-columns="document.showTaxColumns.value"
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
    @save="document.save()"
    @audit="document.audit"
    @reverse="document.openRiskyAction('reverse')"
    @void-document="document.openLifecycleAction('void')"
    @close-document="document.openLifecycleAction('close')"
    @unclose-document="document.openLifecycleAction('unclose')"
    @freeze-document="document.openLifecycleAction('freeze')"
    @unfreeze-document="document.openLifecycleAction('unfreeze')"
    @source-select="openSourceSelector"
    @extra-action="document.openReplenishment"
    @delete-document="document.deleteCurrent"
    @export-document="document.exportCurrent"
    @show-existing="emit('showExisting')"
    @override-lock="emit('overrideLock')"
    @update:batch-warehouse-code="document.batchWarehouseCode.value = $event"
    @apply-batch-warehouse="document.applyBatchWarehouse"
    @mark-dirty="document.markDirty"
    @search-master-options="document.searchMasterOptions"
    @handle-master-input="document.handleMasterInput"
    @handle-selector-keydown="document.handleSelectorKeydown"
    @open-master-selector-dialog="document.openMasterSelectorDialog"
    @close-master-selector-dialog="document.closeMasterSelectorDialog"
    @select-master-selector-dialog-row="document.selectMasterSelectorDialogRow"
    @select-party-option="document.selectPartyOption($event, 'purchase-return-party')"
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
    <template #sourceActions>
      <section v-if="document.form.billNo || document.replenishmentError.value" class="purchase-return-replenishment-note" data-testid="purchase-return-replenishment-note">
        <strong data-testid="purchase-return-replenishment-status">{{ document.replenishmentStatusLabel.value }}</strong>
        <p v-if="document.replenishment.value?.message" data-testid="purchase-return-replenishment-message">{{ document.replenishment.value.message }}</p>
        <p v-if="document.replenishment.value?.reviewedAt" data-testid="purchase-return-replenishment-record-summary">复核人：{{ document.replenishment.value.reviewedBy || '—' }} · {{ formatDateTime(document.replenishment.value.reviewedAt) }}</p>
        <p v-if="document.replenishmentError.value && !document.replenishmentDialogOpen.value" class="purchase-return-replenishment-error" role="alert" data-testid="purchase-return-replenishment-panel-error">{{ document.replenishmentError.value }}</p>
        <button v-if="document.replenishmentError.value && !document.replenishmentDialogOpen.value" type="button" :disabled="document.replenishmentBusy.value" data-testid="purchase-return-replenishment-panel-retry" @click="document.refreshReplenishment">重新读取补齐状态</button>
      </section>
    </template>
  </DocumentForm>
  <SourceSelectorDialog
    :picker="sourceSelector"
    :guard="{ partyId: document.form.partyCode || undefined }"
    :open="sourceSelectorOpen"
    test-prefix="purchase-return"
    title="选择采购入库单"
    :description="`${document.form.partyCode || '未限定供应商'} ${document.form.partyName || ''} 已审核且有剩余可退数量的采购入库明细。`"
    v-model:keyword="sourceSelectorKeyword"
    search-placeholder="供应商/物料/入库单号"
    :loading="sourceSelectorLoading"
    :rows="sourceSelectorRows"
    :columns="sourceSelectorColumns"
    :selected="sourceSelectorSelected"
    :count-label="selectedSourceLineCount"
    :summary-items="sourceSelectorSummaryItems"
    :message="sourceSelectorMessage"
    :row-key="sourceSelectorRowKey"
    :format-cell="formatSourceSelectorCell"
    @query-change="sourceSelector.load"
    @select-all="sourceSelector.selectAll"
    @toggle="sourceSelector.toggleRow"
    @close="closeSourceSelector"
    @confirm="confirmSourceSelector"
  />
  <DocumentDialogs correction-required :correction-message="document.message.value" v-bind="dialogBindings" v-on="dialogHandlers" />
  <PurchaseReturnReplenishmentDialog
    :open="document.replenishmentDialogOpen.value"
    :preview="document.replenishment.value"
    :document-lines="!dirty && document.form.billNo === document.replenishment.value?.billNo ? document.form.lines : []"
    :busy="document.replenishmentBusy.value"
    :submitting="document.replenishmentReviewBusy.value"
    :can-confirm="document.canConfirmReplenishment.value"
    :needs-preview="document.replenishmentNeedsPreview.value"
    :error="document.replenishmentError.value"
    :notice="document.replenishmentNotice.value"
    :reason="document.replenishmentReason.value"
    @update:reason="document.replenishmentReason.value = $event"
    @close="document.closeReplenishment"
    @refresh="document.refreshReplenishment"
    @confirm="document.confirmReplenishment"
    @open-document="openReplenishmentSource"
  />
  <PurchaseConflict v-if="document.canRead.value && document.versionConflict.value && document.form.billNo"
    type="purchaseReturn" :bill-no="document.form.billNo" :version="document.form.version"
    @reload="loadByBillNo(document.form.billNo)" />
</template>

<script setup lang="ts">
import { formatDateTime } from "../../../shared/ui-constitution/dateFormat"
import PurchaseConflict from "../PurchaseConflict.vue";
import { unitText } from "../../../app/tradeMath";
import { snapshot, sourceError, sourceFx } from "../../../app/trade";
import { computed } from "vue";
import DocumentDialogs from "../../../components/DocumentDialogs.vue";
import DocumentForm from "../../../components/DocumentForm.vue";
import SourceSelectorDialog, { type SourceSelectorColumn } from "../../../components/SourceSelectorDialog.vue";
import type { DocumentDetail, OpenableDocumentType } from "../../../services/documentApi";
import type { OrderLineForm } from "../../../app/documentModel";
import { addAllocation, useSourceSelectorLifecycle } from "../../../app/sourceSelectorLifecycle";
import { fetchSelectablePurchaseInLines, type SelectablePurchaseInLine } from "../../../services/purchaseInApi";
import { usePurchaseReturnDocument } from "./usePurchaseReturnDocument";
import PurchaseReturnReplenishmentDialog from "./PurchaseReturnReplenishmentDialog.vue";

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

const document = usePurchaseReturnDocument({
  userName: () => props.userName,
  hasPermission: props.hasPermission,
  markDirty: () => emit("markDirty"),
  clearDirty: () => emit("clearDirty"),
  isDirty: () => props.dirty,
  isLocked: () => props.locked,
  requestOpenDocument: (payload) => emit("requestOpenDocument", payload)
});

function openReplenishmentSource(payload: { type: "purchaseIn" | "purchaseOrder"; billNo: string; sourceLineNo?: number | null }) {
  document.closeReplenishment();
  emit("requestOpenDocument", payload);
}

const sourceSelectorColumns: SourceSelectorColumn[] = [
  { key: "selection", title: "选", width: 42, visible: true, configurable: false },
  { key: "billNo", title: "采购入库单", width: 150, visible: true },
  { key: "lineNo", title: "行号", width: 70, visible: true },
  { key: "supplier", title: "供应商", width: 190, visible: true },
  { key: "billDate", title: "日期", width: 120, visible: true },
  { key: "productCode", title: "物料编码", width: 130, visible: true },
  { key: "productName", title: "物料名称", width: 180, visible: true },
  { key: "spec", title: "规格型号", width: 148, visible: true },
  { key: "unit", title: "单位", width: 80, visible: true },
  { key: "netWeight", title: "净重", width: 90, visible: true, align: "right" },
  { key: "grossWeight", title: "毛重", width: 90, visible: true, align: "right" },
  { key: "warehouseCode", title: "仓库", width: 110, visible: true },
  { key: "sourceQty", title: "入库数量", width: 100, visible: true, align: "right" },
  { key: "returnedQty", title: "已退货", width: 100, visible: true, align: "right" },
  { key: "remainingQty", title: "剩余可退", width: 110, visible: true, align: "right" },
  { key: "unitPrice", title: "单价", width: 190, visible: true, align: "right" },
  { key: "lineRemark", title: "行备注", width: 160, visible: true }
];

const sourceSelector = useSourceSelectorLifecycle<SelectablePurchaseInLine>({
  canUse: () => document.canEdit.value && !props.locked,
  contextKey: () => JSON.stringify([document.form.billNo, document.form.partyCode, document.form.sourceOrderNo]),
  rowKey: sourceSelectorLineKey,
  fetchRows: (query) => fetchSelectablePurchaseInLines(document.form.partyCode, query),
  quantityField: "remainingQty",
  quantityLabel: "剩余可退合计",
  selectedQuantityLabel: "已选数量",
  emptyMessage: "当前过滤条件下暂无可选采购入库明细。",
  loadErrorMessage: "采购入库选单列表加载失败。",
  formatQty,
  allocatedQty: allocatedSourceQty
});
const sourceSelectorOpen = sourceSelector.open;
const sourceSelectorLoading = sourceSelector.loading;
const sourceSelectorMessage = sourceSelector.message;
const sourceSelectorKeyword = sourceSelector.keyword;
const sourceSelectorRows = sourceSelector.rows;
const sourceSelectorSelected = sourceSelector.selected;
const selectedSourceLineCount = sourceSelector.countLabel;
const sourceSelectorSummaryItems = sourceSelector.summaryItems;

const dialogBindings = computed(() => ({
  pendingZeroEntrySave: document.pendingZeroEntrySave.value,
  zeroReasonOptions: document.zeroReasonOptions,
  downstreamTrace: document.downstreamTrace.value,
  pendingRiskyDocumentAction: document.pendingRiskyDocumentAction.value,
  pendingLifecycleAction: document.pendingLifecycleAction.value,
  pendingDeleteDocument: document.pendingDeleteDocument.value,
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
  cancelDeleteDocument: document.cancelDeleteDocument,
  confirmDeleteDocument: document.confirmDeleteDocument,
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
  const supplierCode = document.form.partyCode.trim();
  if (!supplierCode) {
    document.message.value = "请先在单头选择供应商，再从该供应商的已审核采购入库单中选源单。";
    return;
  }
  await sourceSelector.openAndLoad({ keyword: "", columnFilters: {} });
}

function closeSourceSelector() {
  sourceSelector.close();
}

function confirmSourceSelector() {
  const current = sourceSelector.captureContext();
  if (!current() || !document.canEdit.value || props.locked) return;
  const selectedLines = sourceSelector.selectedRowList.value;
  const issue = selectedLines.length ? sourceError(selectedLines,document.form) : "";
  if (issue) { sourceSelectorMessage.value=issue; return; }
  if (selectedLines.length === 0) {
    sourceSelectorMessage.value = "请至少勾选一条采购入库明细。";
    return;
  }
  const first = selectedLines[0];
  if (!first) {
    return;
  }
  Object.assign(document.form,sourceFx(first));
  document.form.sourceOrderNo = "";
  document.form.partyCode = first.supplierCode;
  document.form.partyName = first.supplier || document.form.partyName || "";
  appendSourceLines(selectedLines.map(selectableLineToFormLine));
  sourceSelector.commitLocalAllocation();
  sourceSelector.close();
  document.message.value = `已追加 ${selectedLines.length} 行采购入库剩余可退明细`;
  document.markDirty();
}

function appendSourceLines(lines: OrderLineForm[]) {
  const currentLines = document.form.lines;
  const shouldReplaceStarter = currentLines.length === 1 && isBlankOrStarterLine(currentLines[0]);
  document.form.lines = shouldReplaceStarter ? lines : [...currentLines, ...lines];
}

function selectableLineToFormLine(line: SelectablePurchaseInLine): OrderLineForm {
  return {
    productId: String(line.productId ?? ""),
    productCode: String(line.productCode ?? ""),
    productName: String(line.productName ?? ""),
    spec: String(line.spec ?? ""),
    unit: String(line.unit ?? ""),
    netWeight: line.netWeight ?? "",
    grossWeight: line.grossWeight ?? "",
    warehouseCode: String(line.warehouseCode ?? "CK-001"),
    sourceOrderNo: String(line.billNo ?? ""),
    sourceVersion: line.version,
    sourceLineNo: normalizedOptionalInt(line.lineNo),
    qty: String(line.remainingQty ?? ""),
    ...snapshot(line), priceSource:"SOURCE",
    amount: line.amount,
    taxInclusiveUnitPrice: line.taxInclusiveUnitPrice,
    taxRate: Number(line.taxRate ?? 13),
    taxAmount: line.taxAmount,
    priceTaxTotal: line.priceTaxTotal,
    lineRemark: String(line.lineRemark ?? "")
  };
}

function sourceSelectorLineKey(line: SelectablePurchaseInLine) {
  return sourceLineKey(line.billNo, line.lineNo);
}

function sourceSelectorRowKey(row: unknown) {
  return sourceSelectorLineKey(row as SelectablePurchaseInLine);
}

function formatSourceSelectorCell(row: unknown, columnKey: string) {
  const line = row as SelectablePurchaseInLine;
  const values: Record<string, string | number> = {
    billNo: String(line.billNo ?? ""),
    lineNo: `#${line.lineNo ?? ""}`,
    supplier: `${line.supplierCode ?? ""} ${line.supplier || ""}`.trim(),
    billDate: String(line.billDate ?? ""),
    productCode: String(line.productCode ?? ""),
    productName: String(line.productName || "-"),
    spec: String(line.spec || "-"),
    unit: String(line.unit || "-"),
    netWeight: formatOptionalAmount(line.netWeight),
    grossWeight: formatOptionalAmount(line.grossWeight),
    warehouseCode: String(line.warehouseCode ?? ""),
    sourceQty: formatQty(line.sourceQty),
    returnedQty: formatQty(line.returnedQty),
    remainingQty: formatQty(line.remainingQty),
    unitPrice: unitText(snapshot(line).unitPrice),
    lineRemark: String(line.lineRemark || "")
  };
  return values[columnKey] ?? "";
}

function formatOptionalAmount(value: unknown) {
  return value === null || value === undefined || value === "" ? "-" : formatAmount(value as number | string | undefined);
}

function allocatedSourceQty(source: SelectablePurchaseInLine) {
  const sourceKey = sourceSelectorLineKey(source);
  return document.form.lines.reduce((sum, line) => {
    if (sourceLineKey(line.sourceOrderNo, line.sourceLineNo) !== sourceKey) {
      return sum;
    }
    return addAllocation(sum,line.qty);
  }, "0");
}

function sourceLineKey(billNo: unknown, lineNo: unknown) {
  return `${String(billNo ?? "")}:${String(lineNo ?? "")}`;
}

function formatQty(value: number | string | undefined) {
  return document.formatQty(value ?? 0);
}

function formatAmount(value: number | string | undefined) {
  return document.formatAmount(value ?? 0);
}

function normalizedQty(value: number | string | undefined) {
  const qty = Number(value ?? 0);
  return Number.isFinite(qty) ? qty : 0;
}

function normalizedOptionalInt(value: number | string | undefined) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
}

function isBlankOrStarterLine(line: OrderLineForm | undefined) {
  if (!line) {
    return true;
  }
  const hasSource = Boolean(line.sourceOrderNo || line.sourceLineNo);
  const hasText = [line.productName, line.spec, line.lineRemark].some((value) => String(value ?? "").trim());
  return !hasSource && !String(line.productCode ?? "").trim() && !String(line.warehouseCode ?? "").trim() && !hasText && normalizedQty(line.qty) === 0 && normalizedQty(line.unitPrice ?? 0) === 0;
}

async function loadByBillNo(billNo: string) {
  await document.loadByBillNo(billNo);
}

function startNew() {
  document.startNew();
}

function applyDetail(detail: DocumentDetail, message = "", sourceLineNo: number | null = null) {
  return document.applyDetail(detail, message, sourceLineNo);
}

defineExpose({ loadByBillNo, startNew, applyDetail });
</script>

<style scoped>
.purchase-return-replenishment-note { grid-column: 1 / -1; width: 100%; min-width: 0; color: #435468; font-size: 13px; line-height: 1.5; }
.purchase-return-replenishment-note p { margin: 5px 0 0; }
.purchase-return-replenishment-error { color: #b42318; white-space: pre-wrap; }
</style>
