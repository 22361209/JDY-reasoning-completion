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
    :show-delete="document.showDelete.value"
    :can-delete="document.canDelete.value"
    :show-source-select="true"
    :can-source-select="document.canEdit.value"
    source-select-label="选源单"
    source-select-test-id="sales-out-open-source-selector"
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
    :save-for-new="saveDispatch"
    @save="saveDispatch()"
    :source-locked-lines="true"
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
    @print-document="previewOpen = document.canOutput.value"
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
    @line-lifecycle="(lineNo, action) => document.openLifecycleAction(action, lineNo)"
    @add-line="document.addLine"
  >
    <template #productionFields>
      <FulfillmentRows v-if="document.showDeliveryNoticeSource.value" :form="document.form">
        <template #default="{ line }">
          <span>实发 {{ line.qty }}</span>
          <span v-if="line.urgentDirectShip">急单直发 {{ line.urgentDirectQty || '' }}</span>
          <span v-if="line.shortResolution">{{ line.shortResolution === 'EXPORT_HOLD_CONTAINER' ? '外贸留柜' : '缺货释占' }}</span>
          <button v-if="!locked && document.canEdit.value" type="button" @click="decide(line)">短发 / 急单直发</button>
        </template>
      </FulfillmentRows>
    </template>
    <template #sourceActions>
    </template>
  </DocumentForm>
  <ShortShipForkDialog :open="!!pending" :notice-line-id="pending?.sourceNoticeLineId ?? ''"
    :preview="pending ? preview(pending) : { picking: '0', packed: '0', actual: '0' }"
    @close="pending = undefined" @confirm="confirmDecision" />

  <SourceSelectorDialog
    :picker="sourceSelector"
    :guard="{ partyId: document.form.partyCode || undefined }"
    :open="sourceSelectorOpen"
    test-prefix="sales-out"
    title="选择发货通知单"
    :description="`${document.form.partyCode || '未限定客户'} ${document.form.partyName || ''} 已审核且有剩余可出数量的发货通知明细。`"
    v-model:keyword="sourceSelectorKeyword"
    search-placeholder="客户/商品/订单号/客户订单号"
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
    :busy="document.stockCountBusy.value"
    :pending-lifecycle-action="document.pendingLifecycleAction.value"
    :pending-lifecycle-line-no="document.pendingLifecycleLineNo.value"
    :pending-delete-document="document.pendingDeleteDocument.value"
    delete-document-title="销售出库单"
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
    :format-qty="document.formatQty"
    :format-amount="document.formatAmount"
    :zero-reason-test-id="document.zeroReasonTestId"
    :downstream-type-label="document.downstreamTypeLabel"
    :backend-status-label="document.backendStatusLabel"
    :downstream-reverse-impact="document.downstreamReverseImpact"
    :downstream-red-reverse-impact="document.downstreamRedReverseImpact"
    :downstream-doc-test-id="document.downstreamDocTestId"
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
  />
  <DocumentPrintPreviewDialog v-if="previewOpen && document.canOutput.value"
    type="sales-out" :bill-no="document.form.billNo" :version="`${document.form.version ?? ''}:${document.form.status}`"
    :initial-mode="document.form.outputMode" @printed="document.form.printCount=Math.max(document.form.printCount??0,$event)" @close="previewOpen=false" />
</template>

<script setup lang="ts">
import FulfillmentRows from "../lean3doc-core/FulfillmentRows.vue";
import { watch } from "vue";
import type { OrderLineForm } from "../../../app/documentModel";
import ShortShipForkDialog from "../lean3doc-core/ShortShipForkDialog.vue";
import { shortShipView, type ShortShipFork } from "../lean3doc-core/lean3docModel";
import DocumentPrintPreviewDialog from "../../print/DocumentPrintPreviewDialog.vue";
import { sourceFx, snapshot } from "../../../app/trade";
import { unitText } from "../../../app/tradeMath";
import DocumentForm from "../../../components/DocumentForm.vue";
import DocumentDialogs from "../../../components/DocumentDialogs.vue";
import SourceSelectorDialog, { type SourceSelectorColumn } from "../../../components/SourceSelectorDialog.vue";
import { type MasterOption, type PendingPushLine } from "../../../app/documentModel";
import { addAllocation, useSourceSelectorLifecycle } from "../../../app/sourceSelectorLifecycle";
import type { DocumentDetail, OpenableDocumentType } from "../../../services/documentApi";
import { fetchSelectableDeliveryNoticeLines, type SelectableDeliveryNoticeLine } from "../../../services/salesOrderApi";
import { useSalesOutDocument, type SalesOutPushDownDraft } from "./useSalesOutDocument";
import { computed, watchEffect, provide, ref } from "vue";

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
  requestOpenDocument: [payload: { type: OpenableDocumentType; billNo: string; sourceLineNo?: number | null }];
}>();

const document = useSalesOutDocument({
  userName: () => props.userName,
  hasPermission: props.hasPermission,
  isDirty: () => props.dirty,
  markDirty: () => emit("markDirty"),
  clearDirty: () => emit("clearDirty"),
  requestOpenDocument: (payload) => emit("requestOpenDocument", payload)
});


const sourceSelectorColumns = ref<SourceSelectorColumn[]>([
  { key: "selection", title: "选", width: 42, visible: true, configurable: false },
  { key: "billNo", title: "发货通知单", width: 150, visible: true },
  { key: "customerPoNo", title: "客户订单号", width: 158, visible: true },
  { key: "lineNo", title: "行号", width: 70, visible: true },
  { key: "customer", title: "客户", width: 190, visible: true },
  { key: "billDate", title: "日期", width: 120, visible: true },
  { key: "currency", title: "币种", width: 80, visible: true },
  { key: "productCode", title: "物料编码", width: 130, visible: true },
  { key: "productName", title: "物料名称", width: 180, visible: true },
  { key: "spec", title: "规格型号", width: 148, visible: true },
  { key: "unit", title: "单位", width: 80, visible: true },
  { key: "netWeight", title: "净重", width: 90, visible: true },
  { key: "grossWeight", title: "毛重", width: 90, visible: true },
  { key: "warehouseCode", title: "仓库", width: 110, visible: true },
  { key: "pickingQty", title: "待拣", width: 90, visible: true, align: "right" },
  { key: "packedQty", title: "已包待发", width: 100, visible: true, align: "right" },
  { key: "sourceQty", title: "通知数量", width: 100, visible: true, align: "right" },
  { key: "shippedQty", title: "已出库", width: 100, visible: true, align: "right" },
  { key: "remainingQty", title: "剩余可出", width: 110, visible: true, align: "right" },
  { key: "unitPrice", title: "单价", width: 190, visible: true, align: "right" },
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
    customerPoNo: String(line.customerPoNo ?? ""),
    lineNo: `#${line.lineNo ?? ""}`,
    customer: `${line.customerCode ?? ""} ${line.customer || ""}`.trim(),
    billDate: String(line.billDate ?? ""),
    currency: sourceFx(line).currency ?? "未标明",
    productCode: String(line.productCode ?? ""),
    productName: String(line.productName || "-"),
    spec: String(line.spec || "-"),
    unit: String(line.unit || "-"),
    netWeight: formatOptionalAmount(line.netWeight),
    grossWeight: formatOptionalAmount(line.grossWeight),
    warehouseCode: String(line.warehouseCode ?? ""),
    pickingQty: document.formatQty(line.pickingQty), packedQty: document.formatQty(line.packedQty),
    sourceQty: document.formatQty(line.sourceQty),
    shippedQty: document.formatQty(line.shippedQty),
    remainingQty: document.formatQty(line.remainingQty),
    unitPrice: unitText(snapshot(line).unitPrice),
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
  if (!document.appendSourceSelectorLines(selectedLines)) {
    sourceSelectorMessage.value = document.message.value;
    return;
  }
  sourceSelector.commitLocalAllocation();
  sourceSelector.close();
}

function resetSourceColumns() {
  sourceSelectorColumns.value.forEach((column) => {
    column.visible = true;
  });
}

async function selectPartyOption(option: MasterOption) {
  const { id, code } = option;
  if (!await document.selectPartyOption(option, "sales-out-party")) return;
  if (document.form.partyCode === code && (!document.form.tradeType || document.form.partyId === id)) await openSourceSelector();
}

function allocatedSourceQty(source: SelectableDeliveryNoticeLine) {
  const sourceKey = sourceSelectorLineKey(source);
  return document.form.lines.reduce((sum, line) => {
    const billNo = line.sourceDeliveryNoticeNo || line.sourceOrderNo;
    const lineNo = line.sourceDeliveryLineNo || line.sourceLineNo;
    if (sourceLineKey(billNo, lineNo) !== sourceKey) {
      return sum;
    }
    return addAllocation(sum,line.qty);
  }, "0");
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
  return document.applyDetail(detail, message, sourceLineNo);
}

defineExpose({
  loadByBillNo,
  startNew,
  applyPushDownDraft,
  applyDetail
});
provide("openTradePrintPreview", () => { if (document.canOutput.value) previewOpen.value = true; });
watchEffect(() => { if (!document.canOutput.value) previewOpen.value = false; });

const pending = ref<OrderLineForm>();
let continueSave = false;
let afterDispatch:(()=>void)|undefined;
function preview(line: OrderLineForm) {
  return { picking: String(line.pickingQty ?? ""), packed: String(line.packedQty ?? ""),
    actual: String(line.qty).trim(), urgent: line.urgentDirectShip };
}
watch(() => [document.canEdit.value, props.locked, document.form.lines], () => { pending.value = undefined; });
// A decision applies only to the quantity reviewed by the operator.
watch(() => document.form.lines.map(line => ({ line, qty: line.qty })), (rows, previous) => {
  const quantities = new Map(previous.map(row => [row.line, row.qty]));
  for (const { line, qty } of rows) {
    if (quantities.has(line) && quantities.get(line) !== qty) {
      line.shortResolution = undefined;
      line.urgentDirectShip = false;
    }
  }
}, { flush: "sync" });

function decide(line: OrderLineForm, save = false) {
  if (props.locked || !document.canEdit.value || !line.sourceNoticeLineId) return;
  if (!shortShipView(preview(line)).quantityValid) {
    document.message.value = "实发量须大于零且不超过待拣与已打包之和，最多四位小数。";
    return;
  }
  continueSave = save;
  pending.value = line;
}
function saveDispatch(afterSave?:()=>void) {
  if (props.locked || !document.canSave.value || pending.value) return;
  for (const line of document.form.lines) {
    if (!line.sourceNoticeLineId || !line.sourceNoticeId || line.sourceVersion == null) {
      document.message.value = "请重新选择有效发货通知行。";
      return;
    }
    if (!shortShipView(preview(line), line.shortResolution).canConfirm) { afterDispatch=afterSave; return decide(line, true); }
  }
  return document.save(false,afterSave);
}
function confirmDecision(decision: { noticeLineId: string; urgent: boolean; fork?: ShortShipFork }) {
  const line = pending.value;
  if (!line || props.locked || !document.canEdit.value || line.sourceNoticeLineId !== decision.noticeLineId
    || !document.form.lines.includes(line) || !shortShipView({ ...preview(line), urgent: decision.urgent }, decision.fork).canConfirm) return;
  line.urgentDirectShip = decision.urgent;
  line.shortResolution = decision.fork;
  document.markDirty();
  pending.value = undefined;
  if (continueSave) {
    const next=afterDispatch;
    afterDispatch=undefined;
    void Promise.resolve(saveDispatch(next)).then(saved=>{ if(saved) next?.(); });
  }
}
</script>
