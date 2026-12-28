<template>
  <DocumentForm
    print-type="sales-order"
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
    test-prefix="sales"
    :party-label="partyLabel"
    party-type="customer"
    :is-document-form="true"
    :is-stock-document-form="false"
    :is-draft="document.isDraft.value"
    :can-create="document.canCreate.value && !document.stockCountBusy.value"
    :can-edit="document.canEdit.value"
    :can-output="document.canOutput.value"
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
    :show-source-select="showSourceSelect"
    :can-source-select="document.canEdit.value"
    :source-select-label="sourceSelectLabel"
    :source-select-test-id="sourceSelectTestId"
    :show-push-down="showPushDownSalesOut"
    :can-push-down="canPushDownSalesOut"
    :push-down-label="pushDownLabel"
    :push-down-test-id="pushDownTestId"
    :can-trace-source-order="document.canTraceSourceOrder.value"
    :show-source-line-column="document.showSourceLineColumn.value"
    :show-party-code-column="false"
    :show-customer-material-code-column="true"
    :show-customer-order-no-column="true"
    :show-execution-columns="document.showExecutionColumns.value"
    :show-executed-qty-column="document.showExecutedQtyColumn"
    :execution-qty-label="document.executionQtyLabel"
    :remaining-qty-label="document.remainingQtyLabel"
    :show-plan-delivery-date-column="document.showPlanDeliveryDateColumn.value"
    :show-stock-columns="document.showStockColumns.value"
    :show-line-close-status="false"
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
    @red-reverse="document.openRiskyAction('redReverse')"
    @void-document="document.openLifecycleAction('void')"
    @close-document="document.openLifecycleAction('close')"
    @unclose-document="document.openLifecycleAction('unclose')"
    @freeze-document="document.openLifecycleAction('freeze')"
    @unfreeze-document="document.openLifecycleAction('unfreeze')"
    @source-select="openSourceSelector"
    @push-down="emit('pushDownDeliveryNotice', { billNo: document.form.billNo })"
    @delete-document="document.deleteCurrent"
    @export-document="document.exportCurrent"
    @show-existing="emit('showExisting')"
    @override-lock="emit('overrideLock')"
    @open-red-reverse-bill="document.openRedReverseBill"
    @open-red-source-bill="document.openRedSourceBill"
    @update:batch-warehouse-code="document.batchWarehouseCode.value = $event"
    @update:batch-plan-delivery-date="document.batchPlanDeliveryDate.value = $event"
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
    @select-party-option="document.selectPartyOption($event, 'sales-party')"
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
      <FulfillmentRows v-if="document.form.status === 'AUDITED' || differences.some(v => v !== undefined)" :form="document.form">
        <template #default="{ line, index }">
          <span v-if="differences[index] !== undefined">最近成交价 − 目标核价（同单位同税口径，仅供参考） {{ differences[index] }}</span>
          <button v-if="!locked && line.lineNo && document.lifecycleActionAllowed(line.lineClosed ? 'unclose' : 'close', line.lineNo)"
            type="button" @click="document.openLifecycleAction(line.lineClosed ? 'unclose' : 'close', line.lineNo)">
            {{ line.lineClosed ? '反关闭' : '关闭余量' }}
          </button>
        </template>
      </FulfillmentRows>
    </template>
    <template #afterEntries>
      <SalesOrderAttachments v-if="document.canRead.value" :bill-no="document.form.billNo"
        :order-id="document.form.documentId" :expected-version="document.form.version"
        :editable="document.isDraft.value && document.canEdit.value && !locked && document.form.closeStatus!=='CLOSED'" />
    </template>
    <template #collaboration>
      <button v-if="document.isDraft.value && document.canEdit.value && !locked" type="button"
        class="po-fill" :disabled="!fillPo" data-testid="sales-fill-line-po"
        title="用第一个客户订单号填入已选物料的空白行，保留已有订单号"
        @click="applyPo">PO 填满空行</button>
    </template>
  </DocumentForm>
  <SourceSelectorDialog
    :picker="sourceSelector"
    :guard="{ partyId: document.form.partyCode || undefined }"
    :open="sourceSelectorOpen"
    test-prefix="sales-order"
    title="选择销售报价单"
    :description="`${document.form.partyCode || '未限定客户'} ${document.form.partyName || ''} 已审核、有效且未过期的销售报价明细。`"
    v-model:keyword="sourceSelectorKeyword"
    search-placeholder="客户/商品/报价单号"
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
import SalesOrderAttachments from "./SalesOrderAttachments.vue";
import FulfillmentRows from "../lean3doc-core/FulfillmentRows.vue";
import { watch } from "vue";
import { useSessionStore } from "../../../stores/session";
import { bucket, canReadHistory, historyPrices } from "../../../app/historyPrice";
import { priceDifference } from "../lean3doc-core/lean3docModel";
import { unitText, scaled } from "../../../app/tradeMath";
import { snapshot, sourceError, sourceFx } from "../../../app/trade";
import { hasDocumentPermission } from "../../../app/documentPermissions";
import { computed, ref } from "vue";
import DocumentDialogs from "../../../components/DocumentDialogs.vue";
import DocumentForm from "../../../components/DocumentForm.vue";
import SourceSelectorDialog, { type SourceSelectorColumn } from "../../../components/SourceSelectorDialog.vue";
import type { OrderLineForm } from "../../../app/documentModel";
import { addAllocation, useSourceSelectorLifecycle } from "../../../app/sourceSelectorLifecycle";
import { getBillDefinition, pushDownAction, sourceSelectAction } from "../../metadata/registry";
import type { DocumentDetail, OpenableDocumentType } from "../../../services/documentApi";
import { fetchSelectableSalesQuoteLines, type SelectableSalesQuoteLine } from "../../../services/salesQuoteApi";
import { customerPoFill } from "./linePo";
import { useSalesOrderDocument } from "./useSalesOrderDocument";

const billDefinition = getBillDefinition("salesOrder");
const sourceAction = billDefinition ? sourceSelectAction(billDefinition) : null;
const pushAction = billDefinition ? pushDownAction(billDefinition) : null;
const partyLabel = billDefinition?.party?.codeLabel.replace(/编码$/, "") ?? "客户";
const showSourceSelect = billDefinition ? billDefinition.sourcePolicy !== "none" : true;
const sourceSelectLabel = sourceAction?.label ?? "选源单";
const sourceSelectTestId = sourceAction?.testId ?? "sales-order-open-source-selector";
const pushDownLabel = pushAction?.label ?? "下推发货通知";
const pushDownTestId = pushAction?.testId ?? "push-delivery-notice-from-order-detail";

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
  pushDownDeliveryNotice: [row: Record<string, unknown>];
  requestOpenDocument: [payload: { type: OpenableDocumentType; billNo: string; sourceLineNo?: number | null }];
}>();

const document = useSalesOrderDocument({
  userName: () => props.userName,
  hasPermission: props.hasPermission,
  isDirty: () => props.dirty,
  markDirty: () => emit("markDirty"),
  clearDirty: () => emit("clearDirty"),
  requestOpenDocument: (payload) => emit("requestOpenDocument", payload)
});

const fillPo = computed(() => customerPoFill(document.form.lines));
function applyPo() {
  if (!document.canEdit.value || props.locked || !fillPo.value) return;
  fillPo.value();
  document.markDirty();
}

const showPushDownSalesOut = computed(() => (
  document.form.status === "AUDITED" &&
  document.form.closeStatus !== "CLOSED" &&
  document.form.frozenStatus !== "FROZEN" &&
  document.form.lines.some((line) => scaled(line.availableNoticeQty ?? line.remainingQty ?? line.qty, 4) > 0n && line.lineFrozenStatus !== "FROZEN")
));
const canPushDownSalesOut = computed(() => document.form.fxStatus !== "LEGACY_UNKNOWN" && !document.stockCountBusy.value && showPushDownSalesOut.value && document.canRead.value && hasDocumentPermission(props.hasPermission, "salesOut", "create"));
const sourceSelectorColumns: SourceSelectorColumn[] = [
  { key: "selection", title: "选", width: 42, visible: true, configurable: false },
  { key: "billNo", title: "报价单", width: 150, visible: true },
  { key: "lineNo", title: "行号", width: 70, visible: true },
  { key: "customer", title: "客户", width: 180, visible: true },
  { key: "billDate", title: "日期", width: 120, visible: true },
  { key: "validUntil", title: "有效期", width: 120, visible: true },
  { key: "productCode", title: "物料编码", width: 130, visible: true },
  { key: "productName", title: "物料名称", width: 180, visible: true },
  { key: "spec", title: "规格型号", width: 148, visible: true },
  { key: "unit", title: "单位", width: 80, visible: true },
  { key: "netWeight", title: "净重", width: 90, visible: true, align: "right" },
  { key: "grossWeight", title: "毛重", width: 90, visible: true, align: "right" },
  { key: "sourceQty", title: "报价数量", width: 100, visible: true, align: "right" },
  { key: "unitPrice", title: "单价", width: 190, visible: true, align: "right" },
  { key: "lineRemark", title: "行备注", width: 160, visible: true }
];
const sourceSelector = useSourceSelectorLifecycle<SelectableSalesQuoteLine>({
  canUse: () => document.canEdit.value && !props.locked,
  contextKey: () => JSON.stringify([document.form.billNo, document.form.partyCode, document.form.sourceOrderNo]),
  rowKey: sourceSelectorLineKey,
  fetchRows: (query) => fetchSelectableSalesQuoteLines(document.form.partyCode, query),
  quantityField: "sourceQty",
  quantityLabel: "报价数量合计",
  selectedQuantityLabel: "已选数量",
  emptyMessage: "当前过滤条件下暂无可选销售报价明细。",
  loadErrorMessage: "销售报价单选单列表加载失败。",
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
  deleteDocumentTitle: "销售订单",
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
  const customerCode = document.form.partyCode.trim();
  if (!customerCode) {
    document.message.value = "请先在单头选择客户，再从该客户的已审核销售报价单中选源单。";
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
    sourceSelectorMessage.value = "请至少勾选一条销售报价明细。";
    return;
  }
  const first = selectedLines[0];
  if (!first) {
    return;
  }
  Object.assign(document.form,sourceFx(first));
  document.form.partyId = first.customerId || (document.form.partyCode===first.customerCode ? document.form.partyId : undefined);
  document.form.partyCode = first.customerCode;
  document.form.partyName = first.customer || document.form.partyName || "";
  document.form.department = first.department || document.form.department || "销售部";
  appendSourceLines(selectedLines.map(selectableLineToFormLine));
  sourceSelector.commitLocalAllocation();
  sourceSelector.close();
  document.message.value = `已追加 ${selectedLines.length} 行销售报价明细`;
  document.markDirty();
}

function appendSourceLines(lines: OrderLineForm[]) {
  const currentLines = document.form.lines;
  const shouldReplaceStarter = currentLines.length === 1 && isBlankOrStarterLine(currentLines[0]);
  document.form.lines = shouldReplaceStarter ? lines : [...currentLines, ...lines];
}

function selectableLineToFormLine(line: SelectableSalesQuoteLine): OrderLineForm {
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
    sourceLineNo: normalizedOptionalInt(line.lineNo),
    qty: String(line.sourceQty ?? ""),
    ...snapshot(line), priceSource:"SOURCE",
    amount: line.amount,
    taxInclusiveUnitPrice: line.taxInclusiveUnitPrice,
    taxRate: Number(line.taxRate ?? 13),
    taxAmount: line.taxAmount,
	    priceTaxTotal: line.priceTaxTotal,
	    customerMaterialCode: String(line.customerMaterialCode ?? ""),
	    customerOrderNo: String(line.customerOrderNo ?? ""),
	    lineRemark: String(line.lineRemark ?? ""),
    planDeliveryDate: String(line.planDeliveryDate ?? "")
  };
}

function sourceSelectorLineKey(line: SelectableSalesQuoteLine) {
  return sourceLineKey(line.billNo, line.lineNo);
}

function sourceSelectorRowKey(row: unknown) {
  return sourceSelectorLineKey(row as SelectableSalesQuoteLine);
}

function formatSourceSelectorCell(row: unknown, columnKey: string) {
  const line = row as SelectableSalesQuoteLine;
  const values: Record<string, string | number> = {
    billNo: String(line.billNo ?? ""),
    lineNo: `#${line.lineNo ?? ""}`,
    customer: `${line.customerCode ?? ""} ${line.customer || ""}`.trim(),
    billDate: String(line.billDate ?? ""),
    validUntil: String(line.validUntil || "-"),
    productCode: String(line.productCode ?? ""),
    productName: String(line.productName || "-"),
    spec: String(line.spec || "-"),
    unit: String(line.unit || "-"),
    netWeight: formatOptionalAmount(line.netWeight),
    grossWeight: formatOptionalAmount(line.grossWeight),
    sourceQty: document.formatQty(line.sourceQty ?? 0),
    unitPrice: unitText(snapshot(line).unitPrice),
    lineRemark: String(line.lineRemark || "")
  };
  return values[columnKey] ?? "";
}

function formatOptionalAmount(value: unknown) {
  return value === null || value === undefined || value === "" ? "-" : document.formatAmount(value as number | string | undefined);
}

function allocatedSourceQty(source: SelectableSalesQuoteLine) {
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

const session = useSessionStore();
const differences = ref<(string | undefined)[]>([]);
watch(() => {
  const { partyCode, currency, lines } = document.form;
  const allowed = document.canRead.value && (props.hasPermission("master.supplierMaterialPrice.read")
    || props.hasPermission("master.supplierMaterialPrice.manage"));
  return JSON.stringify([session.masterDataSessionKey.value, session.accountSetId.value, partyCode, currency,
    allowed, lines.map(line => [line.productId, bucket(line), canReadHistory(line)])]);
}, (_, __, cleanup) => {
  differences.value = [];
  const { partyCode, currency, lines } = document.form;
  if (!partyCode || !currency || !document.canRead.value || !(props.hasPermission("master.supplierMaterialPrice.read")
    || props.hasPermission("master.supplierMaterialPrice.manage"))) return;
  const candidates = lines.filter(line => line.productCode && line.unit && canReadHistory(line));
  if (!candidates.length) return;
  const controller = new AbortController();
  const timer = setTimeout(async () => {
    const prices = await historyPrices(partyCode, currency, candidates, controller.signal).catch(() => undefined);
    if (!controller.signal.aborted && prices) differences.value = lines.map(line => priceDifference(prices.get(line)));
  }, 250);
  cleanup(() => { clearTimeout(timer); controller.abort(); });
}, { immediate: true, flush: "sync" });
</script>

<style scoped>
.po-fill {
  background: #fff;
  border: 1px solid #9cb8db;
  border-radius: 4px;
  padding: 0 10px;
  height: 28px;
  color: #154fa0;
  font-size: 13px;
  white-space: nowrap;
}
.po-fill:hover:enabled { background: #edf5ff; }
.po-fill:disabled { color: #52627a; border-color: #ccd5e1; cursor: default; }
</style>
