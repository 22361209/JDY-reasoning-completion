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
    test-prefix="sales-out"
    party-label="客户"
    party-type="customer"
    :is-document-form="true"
    :is-stock-document-form="true"
    :is-draft="document.isDraft.value"
    :can-create="document.canCreate.value"
    :can-edit="document.canEdit.value"
    :can-output="document.canRead.value && Boolean(document.form.billNo)"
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
    :show-delete="document.showDelete.value"
    :can-delete="document.canDelete.value"
    :show-source-select="true"
    :can-source-select="document.canEdit.value"
    source-select-label="选源单"
    source-select-test-id="sales-out-open-source-selector"
    :show-extra-action="canRequestSettlement"
    :can-extra-action="canRequestSettlement && hasPermission('finance.settle')"
    extra-action-label="收款"
    extra-action-test-id="sales-out-open-receipt"
    :can-trace-source-order="document.canTraceSourceOrder.value"
    :show-source-line-column="document.showSourceLineColumn.value"
    :show-delivery-notice-source="document.showDeliveryNoticeSource.value"
    :show-party-code-column="false"
    :show-customer-material-code-column="true"
    :show-customer-order-no-column="true"
    :show-execution-columns="false"
    :show-plan-delivery-date-column="true"
    :enable-sales-price-bulk="true"
    :entry-table-colspan="document.entryTableColspan.value"
    :entry-total-colspan="document.entryTotalColspan.value"
    :total-amount="document.totalAmount.value"
    :show-tax-columns="true"
    :batch-warehouse-code="document.batchWarehouseCode.value"
    :batch-plan-delivery-date="document.batchPlanDeliveryDate.value"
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
    :known-product-options="[]"
    :dragging-line-index="document.draggingLineIndex.value"
    :highlighted-source-bill-no="document.highlightedSourceBillNo.value"
    :highlighted-source-line-no="document.highlightedSourceLineNo.value"
    @update:batch-warehouse-code="document.batchWarehouseCode.value = $event"
    @update:batch-plan-delivery-date="document.batchPlanDeliveryDate.value = $event"
    @create="document.startNew"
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
    @extra-action="emit('requestSettlement', { sourceBillNo: document.form.billNo, currency: document.form.currency || 'CNY' })"
    @delete-document="document.deleteCurrent"
    @export-document="document.exportCurrent"
    @print-document="document.printCurrent"
    @show-existing="emit('showExisting')"
    @override-lock="emit('overrideLock')"
    @open-red-reverse-bill="document.openRedReverseBill"
    @open-red-source-bill="document.openRedSourceBill"
    @apply-batch-warehouse="document.applyBatchWarehouse"
    @apply-batch-plan-delivery-date="document.applyBatchPlanDeliveryDate"
    @mark-dirty="document.markDirty"
    @invalidate-entry-paste="document.invalidateEntryPaste"
    @mark-dirty-preserving-paste="document.markDirtyPreservingPaste"
    @manual-unit-price-input="document.invalidateSalesLinePrice"
    @search-master-options="document.searchMasterOptions"
    @handle-master-input="document.handleMasterInput"
    @handle-selector-keydown="document.handleSelectorKeydown"
    @open-master-selector-dialog="document.openMasterSelectorDialog"
    @close-master-selector-dialog="document.closeMasterSelectorDialog"
    @select-master-selector-dialog-row="document.selectMasterSelectorDialogRow"
    @select-party-option="selectPartyOption"
    @select-line-product="document.selectLineProduct"
    @select-warehouse-option="document.selectWarehouseOption"
    @entry-paste="document.handleEntryPaste"
    @trace-source-order="document.traceSourceOrder"
    @trace-source-delivery-notice="document.traceSourceDeliveryNotice"
    @open-downstream-trace="document.openDownstreamTrace"
    @line-drag-start="document.handleLineDragStart"
    @line-drag-over="document.handleLineDragOver"
    @line-drop="document.handleLineDrop"
    @line-drag-end="document.draggingLineIndex.value = null"
    @insert-line-after="document.insertLineAfter"
    @remove-line="document.removeLine"
    @copy-line="document.copyLine"
    @line-lifecycle="(lineNo, action) => document.openLifecycleAction(action, lineNo)"
    @add-line="document.addLine"
  >
    <template #sourceActions>
      <label class="currency-field">
        <span>币种（继承发货通知）</span>
        <select :value="document.form.currency || 'CNY'" disabled data-testid="sales-out-currency">
          <option value="CNY">人民币 / CNY</option>
          <option value="USD">美元 / USD</option>
        </select>
      </label>
    </template>
  </DocumentForm>

  <SourceSelectorDialog
    :open="sourceSelectorOpen"
    test-prefix="sales-out"
    title="选择发货通知单"
    :description="`${document.form.partyCode || '未限定客户'} ${document.form.partyName || ''} 已审核且有剩余可出数量的发货通知明细。`"
    v-model:keyword="sourceSelectorKeyword"
    search-placeholder="客户/商品/订单号"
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
    @query-change="sourceSelector.load"
    @select-all="sourceSelector.selectAll"
    @toggle="sourceSelector.toggleRow"
    @close="sourceSelector.close"
    @confirm="confirmSourceSelector"
    @reset-columns="resetSourceColumns"
  />

  <DocumentDialogs
    :pending-zero-entry-save="document.pendingZeroEntrySave.value"
    :zero-reason-options="document.zeroReasonOptions"
    :downstream-trace="document.downstreamTrace.value"
    :pending-risky-document-action="document.pendingRiskyDocumentAction.value"
    :pending-lifecycle-action="document.pendingLifecycleAction.value"
    :pending-lifecycle-line-no="document.pendingLifecycleLineNo.value"
    :pending-delete-document="document.pendingDeleteDocument.value"
    delete-document-title="销售出库单"
    :pending-entry-paste="document.pendingEntryPaste.value"
    :current-bill-no="document.form.billNo"
    :current-order-status-label="document.statusLabel.value"
    :red-reverse-bill-no="document.redReverseBillNo.value"
    :risky-action-title="document.riskyActionTitle.value"
    :risky-action-summary="document.riskyActionSummary.value"
    :risky-action-impact="document.riskyActionImpact.value"
    :risky-action-verb="document.riskyActionVerb.value"
    :lifecycle-reason="document.lifecycleReason.value"
    :void-username="document.voidUsername.value"
    :void-password="document.voidPassword.value"
    :entry-paste-conflicts-resolved="document.entryPasteConflictsResolved.value"
    :format-qty="document.formatQty"
    :format-amount="document.formatAmount"
    :zero-reason-test-id="document.zeroReasonTestId"
    :downstream-type-label="document.downstreamTypeLabel"
    :backend-status-label="document.backendStatusLabel"
    :downstream-reverse-impact="document.downstreamReverseImpact"
    :downstream-red-reverse-impact="document.downstreamRedReverseImpact"
    :downstream-doc-test-id="document.downstreamDocTestId"
    :entry-paste-candidate-test-id="document.entryPasteCandidateTestId"
    :is-entry-paste-candidate-active="document.isEntryPasteCandidateActive"
    @cancel-zero-entry-save="document.cancelZeroEntrySave"
    @confirm-zero-entry-save="document.confirmZeroEntrySave"
    @close-downstream-trace="document.downstreamTrace.value = null"
    @open-downstream-document="document.openDownstreamDocument"
    @cancel-risky-document-action="document.cancelRiskyAction"
    @confirm-risky-document-action="document.confirmRiskyAction"
    @cancel-lifecycle-action="document.cancelLifecycleAction"
    @confirm-lifecycle-action="document.confirmLifecycleAction"
    @cancel-delete-document="document.cancelDeleteDocument"
    @confirm-delete-document="document.confirmDeleteDocument"
    @update-lifecycle-reason="document.lifecycleReason.value = $event"
    @update-void-username="document.voidUsername.value = $event"
    @update-void-password="document.voidPassword.value = $event"
    @handle-entry-paste-conflict-keydown="document.handleEntryPasteConflictKeydown"
    @select-entry-paste-candidate="document.selectEntryPasteCandidate"
    @cancel-pending-entry-paste="document.cancelPendingEntryPaste"
    @confirm-pending-entry-paste="document.confirmPendingEntryPaste"
  />
</template>

<script setup lang="ts">
import DocumentForm from "../../../components/DocumentForm.vue";
import DocumentDialogs from "../../../components/DocumentDialogs.vue";
import SourceSelectorDialog, { type SourceSelectorColumn } from "../../../components/SourceSelectorDialog.vue";
import { normalizeDocumentCurrency, type MasterOption, type PendingPushLine } from "../../../app/documentModel";
import { useSourceSelectorLifecycle } from "../../../app/sourceSelectorLifecycle";
import type { DocumentDetail, OpenableDocumentType } from "../../../services/documentApi";
import { fetchSelectableDeliveryNoticeLines, type SelectableDeliveryNoticeLine } from "../../../services/salesOrderApi";
import { useSalesOutDocument, type SalesOutPushDownDraft } from "./useSalesOutDocument";
import { computed, ref } from "vue";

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
  requestSettlement: [payload: { sourceBillNo: string; currency: "CNY" | "USD" }];
}>();

const document = useSalesOutDocument({
  userName: () => props.userName,
  hasPermission: props.hasPermission,
  markDirty: () => emit("markDirty"),
  clearDirty: () => emit("clearDirty"),
  requestOpenDocument: (payload) => emit("requestOpenDocument", payload)
});

const canRequestSettlement = computed(() => (
  document.form.status === "AUDITED"
  && !document.form.redSourceBillNo
  && Number(document.totalAmount.value) > 0
));

const sourceSelectorColumns = ref<SourceSelectorColumn[]>([
  { key: "selection", title: "选", width: 42, visible: true, configurable: false },
  { key: "billNo", title: "发货通知单", width: 150, visible: true },
  { key: "lineNo", title: "行号", width: 70, visible: true },
  { key: "customer", title: "客户", width: 190, visible: true },
  { key: "billDate", title: "日期", width: 120, visible: true },
  { key: "currency", title: "币种", width: 80, visible: true },
  { key: "productCode", title: "物料编码", width: 130, visible: true },
  { key: "productName", title: "物料名称", width: 180, visible: true },
  { key: "unit", title: "单位", width: 80, visible: true },
  { key: "netWeight", title: "净重", width: 90, visible: true },
  { key: "grossWeight", title: "毛重", width: 90, visible: true },
  { key: "warehouseCode", title: "仓库", width: 110, visible: true },
  { key: "sourceQty", title: "通知数量", width: 100, visible: true },
  { key: "shippedQty", title: "已出库", width: 100, visible: true },
  { key: "remainingQty", title: "剩余可出", width: 110, visible: true },
  { key: "unitPrice", title: "单价", width: 112, visible: true },
  { key: "planDeliveryDate", title: "预计交期", width: 120, visible: true },
  { key: "lineRemark", title: "行备注", width: 160, visible: true }
]);
const sourceSelector = useSourceSelectorLifecycle<SelectableDeliveryNoticeLine>({
  canUse: () => document.canEdit.value && !props.locked,
  contextKey: () => JSON.stringify([document.form.billNo, document.form.partyCode, document.form.sourceOrderNo]),
  rowKey: sourceSelectorLineKey,
  fetchRows: (query) => fetchSelectableDeliveryNoticeLines(document.form.partyCode, query),
  quantityField: "remainingQty",
  quantityLabel: "剩余可出合计",
  selectedQuantityLabel: "已选数量",
  emptyMessage: "当前过滤条件下暂无可选发货通知明细。",
  loadErrorMessage: "发货通知单选单列表加载失败。",
  formatQty: document.formatQty,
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

function sourceSelectorRowKey(row: unknown) {
  return sourceSelectorLineKey(row as SelectableDeliveryNoticeLine);
}

function formatSourceSelectorCell(row: unknown, columnKey: string) {
  const line = row as SelectableDeliveryNoticeLine;
  const values: Record<string, string | number> = {
    billNo: String(line.billNo ?? ""),
    lineNo: `#${line.lineNo ?? ""}`,
    customer: `${line.customerCode ?? ""} ${line.customer || ""}`.trim(),
    billDate: String(line.billDate ?? ""),
    currency: normalizeDocumentCurrency(line),
    productCode: String(line.productCode ?? ""),
    productName: String(line.productName || line.spec || "-"),
    unit: String(line.unit || "-"),
    netWeight: formatOptionalAmount(line.netWeight),
    grossWeight: formatOptionalAmount(line.grossWeight),
    warehouseCode: String(line.warehouseCode ?? ""),
    sourceQty: document.formatQty(line.sourceQty),
    shippedQty: document.formatQty(line.shippedQty),
    remainingQty: document.formatQty(line.remainingQty),
    unitPrice: document.formatAmount(line.unitPrice),
    planDeliveryDate: String(line.planDeliveryDate || "-"),
    lineRemark: String(line.lineRemark || "")
  };
  return values[columnKey] ?? "";
}

function formatOptionalAmount(value: unknown) {
  return value === null || value === undefined || value === "" ? "-" : document.formatAmount(value as number | string | undefined);
}

async function openSourceSelector() {
  if (!document.canEdit.value || props.locked) return;
  if (!document.canEdit.value) {
    return;
  }
  const customerCode = document.form.partyCode.trim();
  if (!customerCode) {
    document.message.value = "请先在单头选择客户，再从该客户的已审核发货通知单中选源单。";
    return;
  }
  await sourceSelector.openAndLoad({ keyword: "", columnFilters: {} });
}

function confirmSourceSelector() {
  const current = sourceSelector.captureContext();
  if (!current() || !document.canEdit.value || props.locked) return;
  const selectedLines = sourceSelector.selectedRowList.value;
  if (selectedLines.length === 0) {
    sourceSelectorMessage.value = "请至少勾选一条发货通知明细。";
    return;
  }
  const currencies = new Set(selectedLines.map(normalizeDocumentCurrency));
  if (currencies.size > 1 || (document.form.lines.some((line) => Boolean(line.sourceDeliveryNoticeNo)) && !currencies.has(document.form.currency || "CNY"))) {
    sourceSelectorMessage.value = "一张销售出库单只能选择同一币种的发货通知单。";
    return;
  }
  document.appendSourceSelectorLines(selectedLines);
  sourceSelector.commitLocalAllocation();
  sourceSelector.close();
}

function resetSourceColumns() {
  sourceSelectorColumns.value.forEach((column) => {
    column.visible = true;
  });
}

function selectPartyOption(option: MasterOption) {
  document.selectPartyOption(option, "sales-out-party");
  void openSourceSelector();
}

function allocatedSourceQty(source: SelectableDeliveryNoticeLine) {
  const sourceKey = sourceSelectorLineKey(source);
  return document.form.lines.reduce((sum, line) => {
    const billNo = line.sourceDeliveryNoticeNo || line.sourceOrderNo;
    const lineNo = line.sourceDeliveryLineNo || line.sourceLineNo;
    if (sourceLineKey(billNo, lineNo) !== sourceKey) {
      return sum;
    }
    return sum + normalizedQty(line.qty);
  }, 0);
}

function sourceSelectorLineKey(line: SelectableDeliveryNoticeLine) {
  return sourceLineKey(line.billNo, line.lineNo);
}

function sourceLineKey(billNo: unknown, lineNo: unknown) {
  return `${String(billNo ?? "")}:${String(lineNo ?? "")}`;
}

function normalizedQty(value: number | string | undefined) {
  const qty = Number(value ?? 0);
  return Number.isFinite(qty) ? qty : 0;
}

async function loadByBillNo(billNo: string) {
  await document.loadByBillNo(billNo);
}

function startNew() {
  document.startNew();
}

function applyPushDownDraft(draft: Omit<SalesOutPushDownDraft, "lines"> & { lines: PendingPushLine[] }) {
  document.applyPushDownDraft(draft);
}

function applyDetail(detail: DocumentDetail, message = "", sourceLineNo: number | null = null) {
  document.applyDetail(detail, message, sourceLineNo);
}

defineExpose({
  loadByBillNo,
  startNew,
  applyPushDownDraft,
  applyDetail
});
</script>
