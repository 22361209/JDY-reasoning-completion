<template>
  <DocumentForm
    print-type="delivery-notice"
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
    test-prefix="delivery-notice"
    party-label="客户"
    party-type="customer"
    :is-document-form="true"
    :is-stock-document-form="false"
    :is-draft="document.isDraft.value"
    :can-create="document.canCreate.value && !document.stockCountBusy.value"
    :can-edit="document.canEdit.value"
    :can-output="document.canOutput.value"
    @export-document="document.exportCurrent"
    :can-audit="document.canAudit.value"
    :can-reverse="document.canReverse.value"
    :can-red-reverse="false"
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
    source-select-test-id="delivery-notice-open-source-selector"
    :show-push-down="showPushDownSalesOut"
    :can-push-down="canPushDownSalesOut"
    push-down-label="下推销售出库"
    push-down-test-id="push-sales-out-from-delivery-notice"
    :can-trace-source-order="document.canTraceSourceOrder.value"
    :show-source-line-column="document.showSourceLineColumn.value"
    :show-party-code-column="false"
    :show-customer-material-code-column="true"
    :show-customer-order-no-column="true"
    :show-execution-columns="document.showExecutionColumns.value"
    :show-plan-delivery-date-column="document.showPlanDeliveryDateColumn.value"
    :show-stock-columns="document.showStockColumns.value"
    :enable-sales-price-bulk="true"
    :entry-table-colspan="document.entryTableColspan.value"
    :entry-total-colspan="document.entryTotalColspan.value"
    :total-amount="document.totalAmount.value"
    :show-tax-columns="document.showTaxColumns.value"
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
    @push-down="canPushDownSalesOut && emit('pushDownSalesOut', { billNo: document.form.billNo })"
    @delete-document="document.deleteCurrent"
    @show-existing="emit('showExisting')"
    @override-lock="emit('overrideLock')"
    @update:batch-warehouse-code="document.batchWarehouseCode.value = $event"
    @update:batch-plan-delivery-date="document.batchPlanDeliveryDate.value = $event"
    @apply-batch-warehouse="document.applyBatchWarehouse"
    @apply-batch-plan-delivery-date="document.applyBatchPlanDeliveryDate"
    @mark-dirty="document.markDirty"
    @invalidate-entry-paste="document.invalidateEntryPaste"
    @mark-dirty-preserving-paste="document.markDirtyPreservingPaste"
    @search-master-options="document.searchMasterOptions"
    @handle-master-input="document.handleMasterInput"
    @handle-selector-keydown="document.handleSelectorKeydown"
    @open-master-selector-dialog="document.openMasterSelectorDialog"
    @close-master-selector-dialog="document.closeMasterSelectorDialog"
    @select-master-selector-dialog-row="document.selectMasterSelectorDialogRow"
    @select-party-option="document.selectPartyOption($event, 'delivery-notice-party')"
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
    @refresh-stock="document.refreshStock"
  >
    <template #productionFields>
      <FulfillmentRows v-if="document.form.status === 'AUDITED'" :form="document.form">
        <template #header>
          <b>{{ document.form.packingStatus }}</b>　共 {{ document.form.totalCartons }} 箱
          <button v-if="canPack" type="button" @click="openPacking()">全部按数包齐</button>
        </template>
        <template #default="{ line }">
          <button v-if="canPack && scaled(line.pickingQty, 4) > 0n" type="button" @click="openPacking(line)">分批打包</button>
          <button v-if="!locked && line.lineNo && (line.lineClosed ? scaled(line.manualReleasedQty, 4) > 0n : scaled(line.remainingQty, 4) > 0n)
            && document.lifecycleActionAllowed(line.lineClosed ? 'unclose' : 'close', line.lineNo)"
            type="button" @click="document.openLifecycleAction(line.lineClosed ? 'unclose' : 'close', line.lineNo)">
            {{ line.lineClosed ? '反关闭' : '关闭余量' }}
          </button>
        </template>
      </FulfillmentRows>
    </template>
    <template #sourceActions>
    </template>
  </DocumentForm>
  <PackingReportDialog :open="!!packing" :notice-line-id="packing?.noticeLineId" :picking="packing?.picking ?? '0'"
    :recipients="recipients" :busy="sending" :failure="packingError" @close="closePacking" @confirm="sendPacking" />
  <SourceSelectorDialog
    :picker="sourceSelector"
    :guard="{ partyId: document.form.partyCode || undefined }"
    :open="sourceSelectorOpen"
    test-prefix="delivery-notice"
    title="选择销售订单"
    :description="`${document.form.partyCode || '未限定客户'} ${document.form.partyName || ''} 已审核且有剩余可通知数量的销售订单明细。`"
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
    @query-change="sourceSelector.load"
    @select-all="sourceSelector.selectAll"
    @toggle="sourceSelector.toggleRow"
    @close="closeSourceSelector"
    @confirm="confirmSourceSelector"
  />
  <DocumentDialogs v-bind="dialogBindings" v-on="dialogHandlers" />
</template>

<script setup lang="ts">
import FulfillmentRows from "../lean3doc-core/FulfillmentRows.vue";
import { ref, watch, onBeforeUnmount } from "vue";
import { useSessionStore } from "../../../stores/session";
import { clientUuid } from "../../../services/clientUuid";
import { packingRecipients, reportPacking } from "../../../services/documentApi";
import PackingReportDialog from "../lean3doc-core/PackingReportDialog.vue";
import { packingRequests, type PackInput, type Recipient } from "../lean3doc-core/lean3docModel";
import { unitText, scaled } from "../../../app/tradeMath";
import { snapshot, sourceError, sourceFx } from "../../../app/trade";
import { hasDocumentPermission } from "../../../app/documentPermissions";
import { computed } from "vue";
import DocumentDialogs from "../../../components/DocumentDialogs.vue";
import DocumentForm from "../../../components/DocumentForm.vue";
import SourceSelectorDialog, { type SourceSelectorColumn } from "../../../components/SourceSelectorDialog.vue";
import type { DocumentDetail, OpenableDocumentType } from "../../../services/documentApi";
import { type OrderLineForm, type PendingPushLine } from "../../../app/documentModel";
import { addAllocation, useSourceSelectorLifecycle } from "../../../app/sourceSelectorLifecycle";
import { fetchSelectableSalesOrderLines, type SelectableSalesOrderLine } from "../../../services/salesOrderApi";
import { useDeliveryNoticeDocument } from "./useDeliveryNoticeDocument";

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
  pushDownSalesOut: [row: Record<string, unknown>];
  requestOpenDocument: [payload: { type: OpenableDocumentType; billNo: string; sourceLineNo?: number | null }];
}>();

const document = useDeliveryNoticeDocument({
  userName: () => props.userName,
  hasPermission: props.hasPermission,
  isDirty: () => props.dirty,
  markDirty: () => emit("markDirty"),
  clearDirty: () => emit("clearDirty"),
  requestOpenDocument: (payload) => emit("requestOpenDocument", payload)
});

const showPushDownSalesOut = computed(() => document.form.status === "AUDITED" && document.form.closeStatus !== "CLOSED"
  && document.form.frozenStatus !== "FROZEN" && document.form.lines.some(line =>
    !line.lineClosed && line.lineFrozenStatus !== "FROZEN" && scaled(line.remainingQty, 4) > 0n));
const canPushDownSalesOut = computed(() => document.form.fxStatus !== "LEGACY_UNKNOWN" && showPushDownSalesOut.value && document.canRead.value && hasDocumentPermission(props.hasPermission, "salesOut", "create"));
const sourceSelectorColumns: SourceSelectorColumn[] = [
  { key: "selection", title: "选", width: 42, visible: true, configurable: false },
  { key: "billNo", title: "销售订单", width: 150, visible: true },
  { key: "customerPoNo", title: "客户订单号", width: 158, visible: true },
  { key: "lineNo", title: "行号", width: 70, visible: true },
  { key: "customer", title: "客户", width: 180, visible: true },
  { key: "billDate", title: "日期", width: 120, visible: true },
  { key: "currency", title: "币种", width: 80, visible: true },
  { key: "productCode", title: "物料编码", width: 130, visible: true },
  { key: "productName", title: "物料名称", width: 180, visible: true },
  { key: "spec", title: "规格型号", width: 148, visible: true },
  { key: "unit", title: "单位", width: 80, visible: true },
  { key: "netWeight", title: "净重", width: 90, visible: true, align: "right" },
  { key: "grossWeight", title: "毛重", width: 90, visible: true, align: "right" },
  { key: "remainingQty", title: "剩余可通知", width: 110, visible: true, align: "right" },
  { key: "unitPrice", title: "单价", width: 190, visible: true, align: "right" },
  { key: "planDeliveryDate", title: "预计交期", width: 120, visible: true },
  { key: "lineRemark", title: "行备注", width: 160, visible: true }
];
const sourceSelector = useSourceSelectorLifecycle<SelectableSalesOrderLine>({
  canUse: () => document.canEdit.value && !props.locked,
  contextKey: () => JSON.stringify([document.form.billNo, document.form.partyCode, document.form.sourceOrderNo]),
  rowKey: sourceSelectorLineKey,
  fetchRows: (query) => fetchSelectableSalesOrderLines(document.form.partyCode, query),
  quantityField: "remainingQty",
  quantityLabel: "剩余可通知合计",
  selectedQuantityLabel: "已选数量",
  emptyMessage: "当前过滤条件下暂无可选销售订单明细。",
  loadErrorMessage: "销售订单选单列表加载失败。",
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

const dialogBindings = computed(() => ({
  pendingZeroEntrySave: document.pendingZeroEntrySave.value,
  zeroReasonOptions: document.zeroReasonOptions,
  downstreamTrace: document.downstreamTrace.value,
  pendingRiskyDocumentAction: document.pendingRiskyDocumentAction.value,
  busy: document.stockCountBusy.value,
  pendingLifecycleAction: document.pendingLifecycleAction.value,
  pendingLifecycleLineNo: document.pendingLifecycleLineNo.value,
  pendingDeleteDocument: document.pendingDeleteDocument.value,
  deleteDocumentTitle: "发货通知单",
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
  isEntryPasteCandidateActive: document.isEntryPasteCandidateActive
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
  const customerCode = document.form.partyCode.trim();
  if (!customerCode) {
    document.message.value = "请先在单头选择客户，再从该客户的已审核销售订单中选源单。";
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
    sourceSelectorMessage.value = "请至少勾选一条销售订单明细。";
    return;
  }
  const first = selectedLines[0];
  if (!first) {
    return;
  }
  Object.assign(document.form,sourceFx(first));
  document.form.sourceOrderNo = "";
  document.form.partyCode = first.customerCode;
  document.form.partyName = first.customer || document.form.partyName || "";
  document.form.department = first.department || document.form.department || "销售部";

  appendSourceLines(selectedLines.map(selectableLineToFormLine));
  sourceSelector.commitLocalAllocation();
  sourceSelector.close();
  document.message.value = `已追加 ${selectedLines.length} 行销售订单剩余可通知明细`;
  document.markDirty();
}

function appendSourceLines(lines: OrderLineForm[]) {
  const currentLines = document.form.lines;
  const shouldReplaceStarter = currentLines.length === 1 && isBlankOrStarterLine(currentLines[0]);
  document.form.lines = shouldReplaceStarter ? lines : [...currentLines, ...lines];
}

function selectableLineToFormLine(line: SelectableSalesOrderLine): OrderLineForm {
  return {
    productId: String(line.productId ?? ""),
    productCode: String(line.productCode ?? ""),
    productName: String(line.productName ?? ""),
    spec: String(line.spec ?? ""),
    unit: String(line.unit ?? ""),
    netWeight: line.netWeight ?? "",
    grossWeight: line.grossWeight ?? "",
    warehouseCode: String(line.warehouseCode ?? "CK-001"),
    sourceOrderId: line.sourceOrderId, sourceOrderLineId: line.sourceOrderLineId, sourceVersion: line.sourceVersion,
    sourceOrderNo: String(line.billNo ?? ""),
    sourceLineNo: normalizedOptionalInt(line.lineNo),
    qty: String(line.remainingQty ?? ""),
    ...snapshot(line), priceSource:"SOURCE",
    amount: line.amount,
    taxInclusiveUnitPrice: line.taxInclusiveUnitPrice,
    taxRate: Number(line.taxRate ?? 13),
    taxAmount: line.taxAmount,
	    priceTaxTotal: line.priceTaxTotal,
	    customerMaterialCode: String(line.customerMaterialCode ?? ""),
	    customerPoNo: String(line.customerPoNo ?? ""), customerOrderNo: String(line.customerOrderNo ?? ""),
	    lineRemark: String(line.lineRemark ?? ""),
    planDeliveryDate: String(line.planDeliveryDate ?? "")
  };
}

function sourceSelectorLineKey(line: SelectableSalesOrderLine) {
  return sourceLineKey(line.billNo, line.lineNo);
}

function sourceSelectorRowKey(row: unknown) {
  return sourceSelectorLineKey(row as SelectableSalesOrderLine);
}

function formatSourceSelectorCell(row: unknown, columnKey: string) {
  const line = row as SelectableSalesOrderLine;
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

function allocatedSourceQty(source: SelectableSalesOrderLine) {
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
  const isStarter = !hasSource && String(line.productCode ?? "") === "CP-001" && String(line.warehouseCode ?? "") === "CK-001";
  const isBlank = !hasSource && !String(line.productCode ?? "").trim() && !String(line.warehouseCode ?? "").trim() && !hasText && normalizedQty(line.qty) === 0 && normalizedQty(line.unitPrice ?? 0) === 0;
  return isStarter || isBlank;
}

function loadByBillNo(billNo: string) {
  return document.loadByBillNo(billNo);
}

function startNew() {
  document.startNew();
}

function applyPushDownDraft(draft: {
  billNo: string;
  sourceOrderNo: string;
  partyCode: string;
  partyId?: string;
  partyName?: string;
  billDate: string;
  department: string;
  ownerName: string;
  currency?: import("../../../services/partnerMaterialPriceApi").CurrencyCode;
  lines: PendingPushLine[];
}) {
  document.applyInboundPushDownDraft(draft);
}

function applyDetail(detail: DocumentDetail, message = "", sourceLineNo: number | null = null) {
  return document.applyDetail(detail, message, sourceLineNo);
}

defineExpose({ loadByBillNo, startNew, applyPushDownDraft, applyDetail });

const session = useSessionStore();
const recipients = ref<Recipient[]>([]);
const packing = ref<{ noticeLineId?: string; picking: string }>();
const sending = ref(false);
const canPack = computed(() => !props.locked && !props.dirty && document.canClose.value
  && !!document.form.version && scaled(document.form.pickingQty, 4) > 0n);
const packingScope = computed(() => JSON.stringify([session.masterDataSessionKey.value, session.accountSetId.value,
  document.form.billNo, document.form.version, props.locked, document.canRead.value]));
const makeRequest = packingRequests(clientUuid, document.packingAttempts);
const packingError = ref("");
let opening = 0;
let recipientRead: AbortController | undefined;
function closePacking() {
  ++opening;
  recipientRead?.abort();
  recipientRead = undefined;
  recipients.value = [];
  packing.value = undefined;
  packingError.value = "";
  sending.value = false;
}
watch(packingScope, closePacking, { flush: "sync" });
onBeforeUnmount(closePacking);

async function openPacking(line?: OrderLineForm) {
  if (!canPack.value || sending.value || (line && !line.noticeLineId)) return;
  closePacking();
  const sequence = opening;
  recipientRead = new AbortController();
  packing.value = { noticeLineId: line?.noticeLineId, picking: String(line?.pickingQty ?? document.form.pickingQty) };
  const people = await packingRecipients(session.accountSetId.value, recipientRead.signal);
  if (sequence === opening) recipients.value = people;
}

async function sendPacking(input: PackInput) {
  const { billNo, version } = document.form;
  if (!version || !packing.value || !canPack.value || sending.value || input.noticeLineId !== packing.value.noticeLineId) return;
  const sequence = opening;
  const account = session.accountSetId.value;
  const request = makeRequest(session.masterDataSessionKey.value + "/" + account, billNo, version, input);
  packingError.value = "";
  sending.value = true;
  try {
    const ok = await document.submitPacking(() => reportPacking(billNo, request, account));
    if (sequence !== opening) return;
    if (ok) closePacking();
    else packingError.value = document.message.value || "回报未完成，请重试。";
  } catch {
    if (sequence === opening) packingError.value = "未收到回执，请原样重试。";
  } finally {
    if (sequence === opening) sending.value = false;
  }
}
</script>
