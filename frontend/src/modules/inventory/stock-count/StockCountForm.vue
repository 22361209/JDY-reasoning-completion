<template>
  <DocumentForm
    :print-type="variant === 'loss' ? 'stock-count-loss' : undefined"
    :title="title"
    :subtitle="subtitle"
    :status-label="document.statusLabel.value"
    :status-class="statusClass"
    :locked="locked || document.stockCountBusy.value || Boolean(countDocument?.recountOpen.value)"
    :lock-message="locked ? lockMessage : countDocument?.recountOpen.value ? '正在重新盘点，请完成或关闭重盘窗口后继续编辑。' : '正在处理单据，请稍候。'"
    :can-override-lock="locked && canOverrideLock"
    :dirty="dirty"
    :message="document.message.value"
    :form="document.form"
    :test-prefix="config.testPrefix"
    :show-party-head-fields="false"
    party-label="盘点仓"
    party-type="warehouse"
    :is-document-form="true"
    :is-stock-document-form="variant !== 'count'"
    :is-draft="document.isDraft.value"
    :can-create="document.canCreate.value && !document.stockCountBusy.value"
    :can-edit="document.canEdit.value"
    :source-fixed-quantities="sourceAdjustment"
    :source-actions-wide="true"
    :source-order-no-head-readonly="sourceAdjustment"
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
    :can-delete="document.canDelete.value"
    :show-print="variant === 'loss'"
    :show-export="variant === 'loss'"
    :can-output="variant === 'loss' && document.canOutput.value"
    :can-trace-source-order="document.canTraceSourceOrder.value"
    :show-source-line-column="document.showSourceLineColumn.value"
    :show-execution-columns="variant === 'count' || document.showExecutionColumns.value"
    :show-executed-qty-column="document.showExecutedQtyColumn"
    :required-visible-column-keys="variant === 'count' ? countRequiredVisibleColumnKeys : undefined"
    :execution-qty-label="config.executionQtyLabel"
    :remaining-qty-label="config.remainingQtyLabel"
    :qty-label="config.qtyLabel"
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
    @save="document.save()"
    @audit="auditCurrent"
    @reverse="document.openRiskyAction('reverse')"
    @red-reverse="noop"
    @void-document="document.openLifecycleAction('void')"
    @close-document="document.openLifecycleAction('close')"
    @unclose-document="document.openLifecycleAction('unclose')"
    @freeze-document="document.openLifecycleAction('freeze')"
    @unfreeze-document="document.openLifecycleAction('unfreeze')"
    @delete-document="noop"
    @export-document="variant === 'loss' && document.exportCurrent()"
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
    @select-party-option="document.selectPartyOption($event, `${config.testPrefix}-party`)"
    @select-line-product="document.selectLineProduct"
    @select-warehouse-option="document.selectWarehouseOption"
    @select-target-warehouse-option="document.selectTargetWarehouseOption"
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
      <div v-if="countDocument" class="stock-count-baseline-note" data-testid="stock-count-baseline-note">
        <details class="baseline-chip">
          <summary>首次保存锁定账面基准</summary>
          <p>改备注、调顺序或删后加回同一物料和仓库，均沿用原基准。审核前会核对库存，库存变化或历史基准未知时须重新盘点。</p>
        </details>
        <p v-if="document.form.hasDownstream" class="stock-count-baseline-warning" data-testid="stock-count-downstream-note">已有历史盘盈或盘亏单（含已作废单据），不能原地重新盘点或反审核，请保留原单并新增盘点单。</p>
        <ul v-if="countDocument.baselineWarnings.value.length" class="stock-count-baseline-warning" data-testid="stock-count-baseline-warnings">
          <li v-for="warning in countDocument.baselineWarnings.value" :key="warning">{{ warning }}</li>
        </ul>
        <details v-if="document.form.documentId" class="stock-count-baseline-details">
          <summary>查看各行基准状态与采集时间</summary>
          <ul>
            <li v-for="(line, index) in document.form.lines" :key="line.lineId || index">
              第 {{ index + 1 }} 行 {{ line.productCode }} / {{ line.warehouseCode }}：{{ baselineLabel(line.baselineStatus) }}；采集时间 {{ baselineTime(line.baselineCapturedAt) }}
            </li>
          </ul>
        </details>
        <button type="button" data-testid="stock-count-recount-open" :disabled="locked || document.stockCountBusy.value || !countDocument.canRecount.value" @click="countDocument.openRecount()">重新盘点</button>
      </div>
      <div v-else-if="sourceAdjustment" class="stock-count-baseline-note" data-testid="stock-count-source-adjustment-note">
        <strong>来源盘点差异已固定</strong>
        <p>物料、仓库、数量和来源行不能修改；日期、部门、人员、备注及成本可维护。审核时将再次核对本单对应的盘点基准；库存已变化时请保留原单并新增盘点单。</p>
      </div>
    </template>
    <template #afterEntries>
      <div v-if="countDocument && (dirty || countDocument.hasBookQuantityErrors.value)" class="stock-count-baseline-note">
        <button v-if="countDocument.hasBookQuantityErrors.value" type="button" data-testid="stock-count-book-quantity-retry" :disabled="locked || document.stockCountBusy.value" @click="countDocument.retryBookQuantities()">重试账面查询</button>
        <span v-if="dirty" class="stock-count-baseline-help">请先保存当前修改，再重新盘点。</span>
      </div>
    </template>
  </DocumentForm>
  <DocumentDialogs v-bind="dialogBindings" v-on="dialogHandlers" />
  <AppDialog v-if="countDocument?.recountOpen.value" class="dialog stock-count-recount-dialog" size="xl" custom-header title="重新盘点"
    data-testid="stock-count-recount-dialog" :busy="countDocument.recountBusy.value" :dirty="Object.values(countDocument.recountQuantities.value).some(Boolean)" @close="countDocument.closeRecount" v-slot="{ close }">
      <h3 id="stock-count-recount-title">重新盘点 · {{ countDocument.recountStep.value === 'review' ? '1. 核对基准' : '2. 重新输入实盘' }}</h3>
      <p>本次确认会以服务端重新核对的库存建立新基准，单据仍为草稿。提交前库存或单据版本变化时，整单拒绝。</p>
      <p v-if="countDocument.recountReading.value || countDocument.recountBusy.value" role="status">{{ countDocument.recountPreview.value ? '正在提交重新盘点…' : '正在读取当前库存…' }}</p>
      <FeedbackToast :message="countDocument.recountError.value" tone="error" />
      <TableCore
        v-if="countDocument.recountPreview.value"
        test-id="stock-count-recount-table"
        class="recount-grid"
        :columns="recountColumns"
        :rows="countDocument.recountPreview.value.lines"
        :row-key="line => line.lineId"
        :cell-attrs="recountCellAttrs"
        :cell-title="recountText"
        :filter-value="recountFilterValue"
      >
        <template #cell="{ row: line, column, rowIndex }">
          <input
            v-if="column.key === 'countedQty' && countDocument"
            v-model="countDocument.recountQuantities.value[line.lineId]"
            inputmode="decimal"
            autocomplete="off"
            :aria-label="`${line.productCode} ${line.warehouseCode} 新实盘数量`"
            placeholder="重新输入"
            :disabled="countDocument.recountBusy.value || countDocument.recountNeedsPreview.value"
            :data-testid="`stock-count-recount-qty-${rowIndex + 1}`"
            @focus="editingQuantity = { line, initial: countDocument.recountQuantities.value[line.lineId] }"
            @blur="editingQuantity = null"
            @keydown.enter.prevent="countDocument.confirmRecount()"
          />
          <template v-else>{{ recountText(line, column) }}</template>
        </template>
      </TableCore>
      <p v-if="countDocument.recountStep.value === 'input'">请逐行输入新实盘数量，可与原数字相同。系统不会带入原实盘或差额。确认时将提交整单，包含筛选隐藏的行。</p>
      <div class="dialog-actions">
        <button type="button" data-testid="stock-count-recount-cancel" :disabled="countDocument.recountBusy.value" @click="close">关闭</button>
        <button v-if="countDocument.recountNeedsPreview.value" type="button" data-testid="stock-count-recount-preview-again" @click="countDocument.openRecount()">重新预览</button>
        <button v-else-if="countDocument.recountStep.value === 'review'" class="primary-action" type="button" data-testid="stock-count-recount-next" :disabled="countDocument.recountBusy.value || !countDocument.recountPreview.value" @click="countDocument.enterRecountQuantities()">已核对，输入新实盘</button>
        <button v-else class="primary-action" type="button" data-testid="stock-count-recount-confirm" :disabled="countDocument.recountBusy.value" @click="countDocument.confirmRecount()">确认重新盘点</button>
      </div>
  </AppDialog>
</template>

<script setup lang="ts">
import { formatDateTime } from "../../../shared/ui-constitution/dateFormat"
import AppDialog from "../../../components/ui/AppDialog.vue"
import FeedbackToast from "../../../components/FeedbackToast.vue"
import { computed, shallowRef } from "vue";
import DocumentDialogs from "../../../components/DocumentDialogs.vue";
import DocumentForm from "../../../components/DocumentForm.vue";
import type { EntryColumnKey } from "../../../components/entry-table/types";
import TableCore, { type TableCoreColumn } from "../../../components/table/TableCore.vue";
import type { DocumentDetail, OpenableDocumentType, StockCountRecountPreview } from "../../../services/documentApi";
import { useStockCountDocument } from "./useStockCountDocument";
import { useStockCountGainDocument } from "../stock-count-gain/useStockCountGainDocument";
import { useStockCountLossDocument } from "../stock-count-loss/useStockCountLossDocument";

const props = defineProps<{
  variant: "count" | "gain" | "loss";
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
const countRequiredVisibleColumnKeys: EntryColumnKey[] = ["qty", "executedQty", "remainingQty"];

const emit = defineEmits<{
  markDirty: [];
  clearDirty: [];
  showExisting: [];
  overrideLock: [];
  requestOpenDocument: [payload: { type: OpenableDocumentType; billNo: string; sourceLineNo?: number | null }];
}>();

const runtime = {
  userName: () => props.userName,
  hasPermission: props.hasPermission,
  markDirty: () => emit("markDirty"),
  clearDirty: () => emit("clearDirty"),
  isDirty: () => props.dirty,
  requestOpenDocument: (payload: { type: OpenableDocumentType; billNo: string; sourceLineNo?: number | null }) => emit("requestOpenDocument", payload)
};

const countDocument = props.variant === "count" ? useStockCountDocument(runtime) : null;
const document = props.variant === "gain"
  ? useStockCountGainDocument(runtime)
  : props.variant === "loss"
  ? useStockCountLossDocument(runtime)
  : countDocument!;

const sourceAdjustment = computed(() => props.variant !== "count" && Boolean(
  document.form.sourceOrderNo || document.form.lines.some((line) => line.sourceOrderNo)
));

const config = computed(() => {
  if (props.variant === "gain") {
    return { testPrefix: "stock-count-gain", executionQtyLabel: "已执行", remainingQtyLabel: "剩余", qtyLabel: "数量" };
  }
  if (props.variant === "loss") {
    return { testPrefix: "stock-count-loss", executionQtyLabel: "已执行", remainingQtyLabel: "剩余", qtyLabel: "数量" };
  }
  return { testPrefix: "stock-count", executionQtyLabel: "账面基准", remainingQtyLabel: "差异", qtyLabel: "实盘数量" };
});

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

function noop() {}

async function auditCurrent() {
  await document.audit();
}

function baselineLabel(status?: string) {
  return status === "CURRENT" ? "采集时库存仍有效" : status === "CHANGED" ? "库存已变化" : status === "UNKNOWN" ? "历史基准未知" : "待保存采集";
}

function baselineTime(value?: string | null) {
  if (!value) return "未知";
  return formatDateTime(value) || "—";
}

type RecountLine = StockCountRecountPreview["lines"][number];
const recountColumns = computed<TableCoreColumn[]>(() => {
  const columns: TableCoreColumn[] = [
    { key: "productCode", title: "物料编码", width: 136 },
    { key: "productName", title: "物料名称", width: 168 },
    { key: "spec", title: "规格型号", width: 136 },
    { key: "warehouseCode", title: "仓库编码", width: 116 },
    { key: "oldSystemQty", title: "原账面基准", width: 124, align: "right" },
    { key: "oldCountedQty", title: "原实盘数量", width: 124, align: "right" },
    { key: "oldDiffQty", title: "原差异", width: 104, align: "right" },
    { key: "oldBaselineStatus", title: "原基准状态", width: 144 },
    { key: "oldCapturedAt", title: "采集时间", width: 184 },
    { key: "systemQty", title: "当前库存", width: 112, align: "right" }
  ];
  if (countDocument?.recountStep.value === "input") {
    columns.push({ key: "countedQty", title: "新实盘数量", width: 148, minWidth: 108, align: "right", fixed: "right", visibilityLocked: true });
  }
  return columns;
});

const countLinesById = computed(() => new Map(document.form.lines.map(line => [line.lineId, line])));
function recountText(line: RecountLine, column: TableCoreColumn) {
  switch (column.key) {
    case "spec": {
      const source = countLinesById.value.get(line.lineId);
      return source && source.productId === line.productId && source.spec ? source.spec : "—";
    }
    case "oldBaselineStatus": return baselineLabel(line.oldBaselineStatus);
    case "oldCapturedAt": return baselineTime(line.oldCapturedAt);
    case "systemQty": return line.candidate.systemQty;
    case "countedQty": return countDocument?.recountQuantities.value[line.lineId] ?? "";
    default: return String(line[column.key as keyof RecountLine] ?? "");
  }
}

// Keep an edited row visible until blur even when the input is filtered for blank values.
const editingQuantity = shallowRef<{ line: RecountLine; initial: string } | null>(null);
function recountFilterValue(line: RecountLine, column: TableCoreColumn) {
  if (column.key === "countedQty" && editingQuantity.value?.line === line) return editingQuantity.value.initial;
  return recountText(line, column);
}

function recountCellAttrs(_line: RecountLine, column: TableCoreColumn, index: number) {
  if (column.key === "oldSystemQty") return { "data-testid": `stock-count-recount-old-${index + 1}` };
  if (column.key === "systemQty") return { "data-testid": `stock-count-recount-current-${index + 1}` };
  return {};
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
.stock-count-baseline-note { width: 100%; display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; font-size: 12px; line-height: 1.5; }
.baseline-chip summary { cursor: pointer; color: #214f83; background: var(--uc-source); padding: 4px 10px; border-radius: 14px; }
.stock-count-baseline-note button { height: 28px; padding-inline: 10px; border: 1px solid var(--uc-border); background: white; border-radius: 4px; color: var(--uc-primary); }
.stock-count-baseline-note button:disabled { color: var(--uc-muted); }
.stock-count-baseline-note p { margin: 4px 0 8px; }
.stock-count-baseline-warning { color: #a44c15; }
.stock-count-baseline-help { margin-left: 12px; color: #667085; }
.stock-count-baseline-details { margin: 0; }
.stock-count-baseline-details summary { cursor: pointer; }
.stock-count-recount-dialog { width: min(1080px, calc(100vw - 112px)); max-height: calc(100vh - 64px); overflow: auto; }
.recount-grid { max-height: 46vh; }
.recount-grid input { width: 100%; min-width: 0; height: 30px; padding: 4px 8px; text-align: right; font-variant-numeric: tabular-nums; }
</style>
