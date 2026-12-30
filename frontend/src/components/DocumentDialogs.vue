<template>
  <div v-if="pendingZeroEntrySave" class="modal-mask" data-testid="entry-zero-confirm-dialog">
    <div class="dialog entry-zero-confirm-dialog">
      <ModalClose layer :disabled="busy" @close="emit('cancelZeroEntrySave')" />
      <h3>零值分录确认</h3>
      <p>以下分录数量或单价为 0。若用于赠品、样品、补录等真实业务，可以确认后继续保存。确认将保存整单，包含筛选隐藏的分录。</p>
      <TableCore
        test-id="entry-zero-warning-table"
        class="document-dialog-grid"
        :columns="zeroWarningColumns"
        :rows="pendingZeroEntrySave.warnings"
        :row-key="warning => warning.lineNo"
        :filter-value="zeroWarningText"
        :cell-title="zeroWarningText"
      >
        <template #cell="{ row: warning, column }">
          <select
            v-if="column.key === 'reason'"
            v-model="warning.reason"
            :aria-label="`第 ${warning.lineNo} 行业务说明`"
            :data-testid="zeroReasonTestId(warning.lineNo)"
          >
            <option v-for="option in zeroReasonOptions" :key="option" :value="option">{{ option }}</option>
          </select>
          <template v-else>{{ zeroWarningText(warning, column) }}</template>
        </template>
      </TableCore>
      <DialogFooter>
        <template #cancel><AppButton variant="secondary" :disabled="busy" data-testid="entry-zero-cancel" @click="emit('cancelZeroEntrySave')">取消</AppButton></template>
        <template #confirm><AppButton variant="primary" :disabled="busy" data-testid="entry-zero-confirm" @click="emit('confirmZeroEntrySave')">确认保存</AppButton></template>
      </DialogFooter>
    </div>
  </div>

  <div v-if="downstreamTrace" class="modal-mask" data-testid="downstream-trace-dialog">
    <div class="dialog downstream-trace-dialog">
      <ModalClose layer @close="emit('closeDownstreamTrace')" />
      <h3>{{ downstreamTrace.title }}</h3>
      <p>源单第 {{ downstreamTrace.lineNo }} 行已执行 {{ downstreamTrace.executedQty }}，以下单据参与了该行执行。</p>
      <div class="downstream-impact-note" data-testid="downstream-impact-note">
        <strong>影响提示</strong>
        <span>反审核或红冲下游执行单据会回退源单行已执行数量，并重新计算源单执行状态；操作前请确认库存与后续单据链。</span>
      </div>
      <TableCore
        test-id="downstream-trace-table"
        class="document-dialog-grid"
        :columns="downstreamColumns"
        :rows="downstreamTrace.docs"
        :row-key="(doc, index) => `${doc.type}-${doc.billNo}-${index}`"
        :filter-value="downstreamText"
        :cell-title="downstreamText"
      >
        <template #cell="{ row: doc, column, rowIndex }">
          <button
            v-if="column.key === 'billNo'"
            class="downstream-doc-link"
            type="button"
            :data-testid="downstreamDocTestId(rowIndex)"
            @click="emit('openDownstreamDocument', doc)"
          >
            {{ doc.billNo }}
          </button>
          <template v-else>{{ downstreamText(doc, column) }}</template>
        </template>
      </TableCore>
      <DialogFooter>
        <template #cancel><AppButton variant="secondary" data-testid="downstream-trace-close" @click="emit('closeDownstreamTrace')">关闭</AppButton></template>
      </DialogFooter>
    </div>
  </div>

  <div v-if="pendingRiskyDocumentAction" class="modal-mask" data-testid="risky-action-dialog">
    <div class="dialog risky-action-dialog">
      <ModalClose layer :disabled="busy" @close="emit('cancelRiskyDocumentAction')" />
      <h3>{{ riskyActionTitle }}</h3>
      <p>{{ riskyActionSummary }}</p>
      <div class="downstream-impact-note">
        <strong>影响提示</strong>
        <span>{{ riskyActionImpact }}</span>
      </div>
      <dl class="risky-action-fields">
        <div>
          <dt>单据编号</dt>
          <dd>{{ currentBillNo }}</dd>
        </div>
        <div>
          <dt>当前状态</dt>
          <dd>{{ currentOrderStatusLabel }}</dd>
	        </div>
	        <div v-if="pendingRiskyDocumentAction === 'redReverse'">
	          <dt>红字草稿单号</dt>
	          <dd>{{ redReverseBillNo }}</dd>
	        </div>
      </dl>
      <label v-if="correctionRequired">操作原因
        <input data-testid="purchase-correction-reason" :value="lifecycleReason" maxlength="1000"
          @input="emit('updateLifecycleReason', ($event.target as HTMLInputElement).value)" />
      </label>
      <p v-if="correctionMessage" role="alert">{{ correctionMessage }}</p>
      <DialogFooter>
        <template #cancel><AppButton variant="secondary" :disabled="busy" data-testid="risky-action-cancel" @click="emit('cancelRiskyDocumentAction')">取消</AppButton></template>
        <template #confirm><AppButton variant="primary" data-testid="risky-action-confirm" :disabled="busy || (correctionRequired && !hasReason(lifecycleReason))" @click="emit('confirmRiskyDocumentAction')">确认{{ riskyActionVerb }}</AppButton></template>
      </DialogFooter>
    </div>
  </div>

  <div v-if="pendingLifecycleAction" class="modal-mask" data-testid="lifecycle-action-dialog" ref="lifecycleDialog" role="dialog" aria-modal="true" :aria-label="lifecycleActionTitle">
    <div class="dialog risky-action-dialog" :class="{ 'void-danger-dialog': pendingLifecycleAction === 'void' }">
      <ModalClose :disabled="busy" @close="emit('cancelLifecycleAction')" />
      <h3>{{ lifecycleActionTitle }}</h3>
      <p>{{ lifecycleActionSummary }}</p>
      <div v-if="pendingLifecycleAction === 'void'" class="downstream-impact-note danger-note">
        <strong>危险操作</strong>
        <span>作废后单据将不再作为有效业务事实。已有下游影响时系统会禁止作废，请改用关闭、反审核、冲销、红字或退货等可审计逆向流程。</span>
      </div>
      <label class="dialog-field">
        原因
        <textarea :value="lifecycleReason" maxlength="1000" data-testid="lifecycle-reason" :disabled="busy" @input="emit('updateLifecycleReason', ($event.target as HTMLTextAreaElement).value)" />
      </label>
      <template v-if="pendingLifecycleAction === 'void'">
        <label class="dialog-field">
          验证账号
          <input :value="voidUsername" data-testid="void-username" @input="emit('updateVoidUsername', ($event.target as HTMLInputElement).value)" />
        </label>
        <label class="dialog-field">
          验证密码
          <input :value="voidPassword" type="password" data-testid="void-password" @input="emit('updateVoidPassword', ($event.target as HTMLInputElement).value)" />
        </label>
      </template>
      <p v-if="correctionMessage" role="alert">{{ correctionMessage }}</p>
      <DialogFooter>
        <template #cancel><AppButton variant="secondary" data-testid="lifecycle-action-cancel" :disabled="busy" @click="emit('cancelLifecycleAction')">取消</AppButton></template>
        <template #confirm><AppButton :variant="pendingLifecycleAction === 'void' ? 'danger' : 'primary'" data-testid="lifecycle-action-confirm" :disabled="busy || !hasReason(lifecycleReason)" @click="emit('confirmLifecycleAction')">确认{{ lifecycleActionVerb }}</AppButton></template>
      </DialogFooter>
    </div>
  </div>

  <div v-if="pendingDeleteDocument" class="modal-mask" data-testid="delete-document-dialog">
    <div class="dialog risky-action-dialog">
      <ModalClose layer :disabled="busy" @close="emit('cancelDeleteDocument')" />
      <h3>删除确认</h3>
      <p>即将删除草稿{{ deleteDocumentTitle }} {{ currentBillNo }}。</p>
      <div class="downstream-impact-note danger-note">
        <strong>影响提示</strong>
        <span>删除后该草稿单据不会出现在普通业务列表中；删除操作会写入操作日志供管理员审计。</span>
      </div>
      <label v-if="correctionRequired">操作原因
        <input data-testid="purchase-correction-reason" :value="lifecycleReason" maxlength="1000"
          @input="emit('updateLifecycleReason', ($event.target as HTMLInputElement).value)" />
      </label>
      <p v-if="correctionMessage" role="alert">{{ correctionMessage }}</p>
      <DialogFooter>
        <template #cancel><AppButton variant="secondary" :disabled="busy" data-testid="delete-document-cancel" @click="emit('cancelDeleteDocument')">取消</AppButton></template>
        <template #confirm><AppButton variant="danger" data-testid="delete-document-confirm" :disabled="busy || (correctionRequired && !hasReason(lifecycleReason))" @click="emit('confirmDeleteDocument')">确认删除</AppButton></template>
      </DialogFooter>
    </div>
  </div>

  <div v-if="pendingEntryPaste" class="modal-mask" data-testid="entry-paste-conflict-dialog">
    <div ref="entryPasteDialogRef" class="dialog entry-paste-conflict-dialog" tabindex="-1" @keydown="handleCandidateKey">
      <ModalClose layer @close="emit('cancelPendingEntryPaste')" />
      <h3>选择商品</h3>
      <p>粘贴内容里有物料名称对应多个资料，请选定后再写入分录。</p>
      <div v-for="conflict in pendingEntryPaste.conflicts" :key="conflict.lineIndex" class="entry-paste-conflict">
        <div class="entry-paste-conflict-title">粘贴内容第 {{ conflict.lineIndex + 1 }} 行 · {{ conflict.productText }}</div>
        <TableCore
          :ref="el => setCandidateGrid(conflict.lineIndex, el)"
          :test-id="`paste-candidates-${conflict.lineIndex}`" layout-key="paste-candidates"
          frame-class="entry-paste-candidates" :columns="candidateColumns" :rows="conflict.candidates"
          :row-key="row => row.code"
          :row-class="(row, index) => ({ selected: conflict.selectedCode === row.code, active: !!isEntryPasteCandidateActive?.(conflict, index) })"
          :row-attrs="candidate => ({
            'data-testid': entryPasteCandidateTestId?.(conflict.lineIndex, candidate.code),
            tabindex: 0, onClick: () => emit('selectEntryPasteCandidate', conflict.lineIndex, candidate.code)
          })">
          <template #cell="{ row, column }">{{ row[column.key] || "—" }}</template>
        </TableCore>
      </div>
      <DialogFooter>
        <template #cancel><AppButton variant="secondary" data-testid="entry-paste-cancel" @click="emit('cancelPendingEntryPaste')">取消</AppButton></template>
        <template #confirm><AppButton variant="primary" data-testid="entry-paste-confirm" :disabled="!entryPasteConflictsResolved" @click="emit('confirmPendingEntryPaste')">确定</AppButton></template>
      </DialogFooter>
    </div>
  </div>

</template>

<script setup lang="ts">
function hasReason(value: string) {
  return Boolean(value.replace(/[\s\u001c-\u001f\u200b-\u200d]/gu, ""));
}
import { computed, nextTick, ref, watch } from "vue";
import { modalLayer } from "../modules/workspace/overlayStack";
import type { DownstreamDocumentRef, OpenableDocumentType } from "../services/documentApi";
import type { DownstreamTraceState, EntryPasteConflict, LifecycleDocumentAction, PendingEntryPaste, PendingZeroEntrySave, RiskyDocumentAction, ZeroEntryWarning } from "../app/documentModel";
import TableCore, { type TableCoreColumn } from "./table/TableCore.vue";

const props = defineProps<{
  busy?: boolean;
  pendingZeroEntrySave: PendingZeroEntrySave | null;
  zeroReasonOptions: string[];
  downstreamTrace: DownstreamTraceState | null;
  pendingRiskyDocumentAction: RiskyDocumentAction | null;
  pendingLifecycleAction: LifecycleDocumentAction | null;
  pendingLifecycleLineNo: number | null;
  correctionRequired?: boolean;
  correctionMessage?: string;
  pendingDeleteDocument?: boolean;
  deleteDocumentTitle?: string;
  pendingEntryPaste?: PendingEntryPaste | null;
  currentBillNo: string;
  currentOrderStatusLabel: string;
  redReverseBillNo: string;
  riskyActionTitle: string;
  riskyActionSummary: string;
  riskyActionImpact: string;
  riskyActionVerb: string;
  lifecycleReason: string;
  voidUsername: string;
  voidPassword: string;
  entryPasteConflictsResolved?: boolean;
  formatQty: (value: number | string | undefined) => string;
  formatAmount: (value: number | string | undefined) => string;
  zeroReasonTestId: (lineNo: number) => string;
  downstreamTypeLabel: (type: OpenableDocumentType) => string;
  backendStatusLabel: (status: string | undefined) => string;
  downstreamReverseImpact: (doc: DownstreamDocumentRef) => string;
  downstreamRedReverseImpact: (doc: DownstreamDocumentRef) => string;
  downstreamDocTestId: (index: number) => string;
  entryPasteCandidateTestId?: (lineIndex: number, code: string) => string;
  isEntryPasteCandidateActive?: (conflict: EntryPasteConflict, candidateIndex: number) => boolean;
}>();

const lifecycleDialog = ref<HTMLElement>();
watch(lifecycleDialog, (element, _, cleanup) => {
  if (!element) return;
  const background: HTMLElement[] = [];
  for (let node: HTMLElement | null = element; node?.parentElement; node = node.parentElement) {
    for (const sibling of node.parentElement.children) {
      if (sibling !== node && sibling instanceof HTMLElement && !sibling.inert) background.push(sibling);
    }
  }
  const release = modalLayer(element, () => { if (!props.busy) emit("cancelLifecycleAction"); });
  background.forEach(item => { item.inert = true; });
  cleanup(() => {
    background.forEach(item => { item.inert = false; });
    release();
  });
  element.querySelector("textarea")?.focus();
}, { flush: "post" });

const emit = defineEmits<{
  cancelZeroEntrySave: [];
  confirmZeroEntrySave: [];
  closeDownstreamTrace: [];
  openDownstreamDocument: [doc: DownstreamDocumentRef];
  cancelRiskyDocumentAction: [];
  confirmRiskyDocumentAction: [];
  cancelLifecycleAction: [];
  confirmLifecycleAction: [];
  cancelDeleteDocument: [];
  confirmDeleteDocument: [];
  updateLifecycleReason: [value: string];
  updateVoidUsername: [value: string];
  updateVoidPassword: [value: string];
  handleEntryPasteConflictKeydown: [event: KeyboardEvent];
  selectEntryPasteCandidate: [lineIndex: number, code: string];
  cancelPendingEntryPaste: [];
  confirmPendingEntryPaste: [];
}>();

const entryPasteDialogRef = ref<HTMLElement | null>(null);

const candidateColumns: TableCoreColumn[] = [
  { key: "code", title: "物料编码", width: 138 },
  { key: "name", title: "物料名称", width: 190 },
  { key: "spec", title: "规格型号", width: 172 },
  { key: "unit", title: "单位", width: 88 }
];
const candidateGrids = new Map<number, InstanceType<typeof TableCore>>();
function setCandidateGrid(index: number, element: unknown) {
  if (element) candidateGrids.set(index, element as InstanceType<typeof TableCore>);
  else candidateGrids.delete(index);
}

function handleCandidateKey(event: KeyboardEvent) {
  if (event.isComposing || (event.target as Element).closest("button, input, select")) return;
  const conflicts = props.pendingEntryPaste?.conflicts;
  const conflict = conflicts?.find(c => !c.selectedCode) ?? conflicts?.[0];
  if (conflict && ["ArrowUp", "ArrowDown", "Enter"].includes(event.key)) {
    const grid = candidateGrids.get(conflict.lineIndex);
    const indexes = conflict.candidates.flatMap((row, index) => grid?.rowVisible(row, index) ? [index] : []);
    event.preventDefault();
    if (!indexes.length) return;
    const current = indexes.indexOf(conflict.activeIndex ?? 0);
    if (event.key !== "Enter") {
      const delta = event.key === "ArrowUp" ? -1 : 1;
      const index = indexes[Math.max(0, Math.min(indexes.length - 1, current + delta))];
      conflict.activeIndex = index;
      grid?.$el.querySelectorAll("tbody tr")[index]?.scrollIntoView({ block: "nearest" });
      return;
    }
    if (current < 0) conflict.activeIndex = indexes[0];
  }
  emit("handleEntryPasteConflictKeydown", event);
}

const zeroWarningColumns: TableCoreColumn[] = [
  { key: "lineNo", title: "行号", width: 72, fixed: "left", align: "center", auxiliary: true },
  { key: "productCode", title: "物料编码", width: 128 },
  { key: "warehouseCode", title: "仓库编码", width: 112 },
  { key: "qty", title: "数量", width: 96, align: "right" },
  { key: "unitPrice", title: "单价", width: 96, align: "right" },
  { key: "reasons", title: "原因", width: 160 },
  { key: "reason", title: "业务说明", width: 144, minWidth: 112, visibilityLocked: true }
];

function zeroWarningText(warning: ZeroEntryWarning, column: TableCoreColumn) {
  switch (column.key) {
    case "lineNo": return `第 ${warning.lineNo} 行`;
    case "qty": return props.formatQty(warning.qty);
    case "unitPrice": return props.formatAmount(warning.unitPrice);
    case "reasons": return warning.reasons.join("、");
    default: return String(warning[column.key as keyof ZeroEntryWarning] ?? "");
  }
}

const downstreamColumns: TableCoreColumn[] = [
  { key: "type", title: "单据类型", width: 128 },
  { key: "billNo", title: "单据编号", width: 188 },
  { key: "billDate", title: "日期", width: 118 },
  { key: "status", title: "状态", width: 106 },
  { key: "sourceLineNo", title: "源行", width: 84 },
  { key: "downstreamLineNo", title: "下游行", width: 92 },
  { key: "qty", title: "数量", width: 112, align: "right" },
  { key: "amount", title: "金额", width: 128, align: "right" },
  { key: "reverseImpact", title: "反审核影响", width: 238, cellClass: "impact-cell" },
  { key: "redReverseImpact", title: "红冲影响", width: 238, cellClass: "impact-cell" }
];

function downstreamText(doc: DownstreamDocumentRef, column: TableCoreColumn) {
  switch (column.key) {
    case "type": return doc.typeLabel || props.downstreamTypeLabel(doc.type);
    case "billNo": return doc.billNo;
    case "billDate": return doc.billDate || "-";
    case "status": return props.backendStatusLabel(doc.status);
    case "sourceLineNo":
    case "downstreamLineNo": return doc[column.key] == null ? "—" : `#${doc[column.key]}`;
    case "qty": return props.formatQty(doc.qty);
    case "amount": return props.formatAmount(doc.amount);
    case "reverseImpact": return doc.reverseImpact || props.downstreamReverseImpact(doc);
    case "redReverseImpact": return doc.redReverseImpact || props.downstreamRedReverseImpact(doc);
    default: return "";
  }
}

const lifecycleActionVerb = computed(() => {
  const labels: Record<LifecycleDocumentAction, string> = {
    close: "关闭",
    unclose: "反关闭",
    freeze: "冻结",
    unfreeze: "解冻",
    void: "作废"
  };
  return props.pendingLifecycleAction ? labels[props.pendingLifecycleAction] : "";
});

const lifecycleActionTitle = computed(() => `${lifecycleActionVerb.value}确认`);
const lifecycleActionSummary = computed(() => {
  const target = props.pendingLifecycleLineNo == null ? `单据 ${props.currentBillNo}` : `单据 ${props.currentBillNo} 第 ${props.pendingLifecycleLineNo} 行`;
  return `即将${lifecycleActionVerb.value}${target}。`;
});

watch(
  () => props.pendingEntryPaste,
  async (pending) => {
    if (!pending) {
      return;
    }
    await nextTick();
    entryPasteDialogRef.value?.focus();
  }
);
</script>

<style scoped>
.entry-zero-confirm-dialog { width: min(864px, calc(100vw - 48px)); }
.downstream-trace-dialog { width: min(1480px, calc(100vw - 48px)); }
.document-dialog-grid { max-height: 46vh; margin: 8px 0 10px; }
.document-dialog-grid :deep(.impact-cell) { white-space: normal; overflow-wrap: anywhere; line-height: 1.5; }
.document-dialog-grid select { width: 100%; min-width: 0; height: 28px; }
</style>
