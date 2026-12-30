<template>
  <ProductionConflict v-if="showProductionConflict(document.canRead.value, document.versionConflict.value, document.state.document.billNo)"
    type="materialScrap" :bill-no="document.state.document.billNo" :version="String(document.state.document.version ?? '')"
    @reload="document.loadByBillNo(document.state.document.billNo)" />
  <StandardDocument @printed="document.state.document.printCount=Math.max(document.state.document.printCount??0,$event)"
    :confirmation-context="() => document.state.document.billNo"
    :title="title"
    :subtitle="subtitle"
    :status-label="document.statusLabel.value"
    :status-class="statusClass"
    :locked="locked"
    :lock-message="lockMessage"
    :can-override-lock="canOverrideLock"
    :dirty="dirty"
    :message="document.message.value"
    :can-create="document.canCreate.value && !document.mutationInFlight.value && !document.retrying.value"
    :can-save="document.canSave.value"
    :can-audit="document.canAudit.value"
    :can-reverse="document.canReverse.value"
    :can-red-reverse="false"
    :can-void="document.canVoid.value"
    :can-delete="document.canDelete.value"
    :can-output="document.canRead.value && !!document.state.document.billNo && ['DRAFT','AUDITED'].includes(document.state.document.status)"
    :print-target="{type:'material-scrap',billNo:document.state.document.billNo,version:String(document.state.document.version ?? '')+':'+document.state.document.status}"
    :show-red-reverse="false"
    :show-close="false"
    :show-unclose="false"
    :show-freeze="false"
    :show-unfreeze="false"
    :show-export="false"
    :show-print="true"
    :show-source-select="true"
    :can-source-select="document.canSourceSelect.value"
    source-select-label="选源单"
    source-select-test-id="material-scrap-open-source-selector"
    :show-extra-action="document.showStockAction.value"
    :can-extra-action="document.canStockAction.value"
    :extra-action-label="document.stockActionLabel.value"
    extra-action-test-id="material-scrap-stock-action"
    @create="requestStartNew"
    :save-for-new="document.save"
    @save="document.save"
    @audit="document.audit"
    @reverse="document.requestAction('reverse')"
    @void-document="document.requestAction('void')"
    @source-select="openSourceSelector"
    @extra-action="document.requestStockAction"
    @delete-document="document.requestAction('delete')"
    @override-lock="emit('overrideLock')"
  >
    <section :aria-busy="document.retrying.value" class="form-layout material-scrap-form" data-testid="material-scrap-form">
      <div class="material-scrap-head-card">
        <button v-if="document.canRetryDetail.value" type="button" @click="document.retryDetail()">重试加载详情</button>
        <div class="form-head-fields ordered-doc-head material-scrap-head-grid">
          <label>
            单据编号
            <input
              :value="document.state.document.billNo"
              readonly
              data-testid="material-scrap-bill-no"
              placeholder="保存后自动生成"
            />
            <BillNumberCopy :bill-no="document.state.document.billNo" />
          </label>
          <label>
            单据日期
            <BillDate
              :minimum="session.minimumDate.value" :today="session.accountToday.value" :original="document.state.document.originalDate"
              v-model="document.state.document.billDate"
              :disabled="!document.editable.value"
              data-testid="material-scrap-bill-date"
              @input="document.markDirty"
            />
          </label>
          <DocumentFacts :bill-no="document.state.document.billNo" :maker="document.state.document.createdByName" :count="document.state.document.printCount">
            <template v-if="document.canRead.value && document.state.document.status === 'AUDITED'">
              <label>经办<input readonly :value="document.state.document.ownerName || '历史未留存'" /></label>
              <label>审核<input readonly :value="document.state.document.auditorName || '历史未留存'" /></label>
            </template>
          </DocumentFacts>
          <label>
            业务类型
            <select
              v-model="document.state.document.businessType"
              :disabled="!document.editable.value"
              data-testid="material-scrap-business-type"
              @change="document.markDirty"
            >
              <option value="PRODUCTION_SCRAP">生产材料报废</option>
            </select>
          </label>
          <label>
            来源生产领料单
            <input :value="document.state.document.sourceIssueNo" readonly data-testid="material-scrap-source-issue-no" />
          </label>
          <label>
            车间编码
            <input :value="document.state.document.workshopCode" readonly data-testid="material-scrap-workshop-code" />
          </label>
          <label>
            车间
            <input :value="document.state.document.workshopName" readonly data-testid="material-scrap-workshop-name" />
          </label>
          <label v-if="document.state.document.status === 'AUDITED'">
            报废入库状态
            <input :value="stockInStatusLabel(document.state.document.stockInStatus)" readonly data-testid="material-scrap-stock-in-status" />
          </label>
          <label v-if="document.state.document.parentLineNo"><span>来源母件行</span>
            <input readonly :value="document.state.document.parentLineNo" />
          </label>
          <label data-field="remark" :key="document.state.document.billNo + document.state.document.sourceIssueNo">
            单据备注（仅本页，不随单保存）
            <textarea rows="1" :disabled="!document.editable.value" placeholder="临时记录，切换单据后清空" />
          </label>
        </div>
      </div>

      <MaterialScrapEntryTable
        :lines="document.state.lines"
        :editable="document.editable.value"
        @mark-dirty="document.markDirty"
      />
    </section>
  </StandardDocument>

  <SourceSelectorDialog
    :picker="sourceSelector"
    :open="sourceSelectorOpen"
    test-prefix="material-scrap"
    title="选择生产领料单"
    description="只显示已审核、未关闭/冻结、非红字且仍有可报废数量的生产领料行。"
    v-model:keyword="sourceSelectorKeyword"
    search-placeholder="领料单号、车间、物料、仓库"
    :loading="sourceSelectorLoading || document.previewing.value"
    :rows="sourceSelectorRows"
    :columns="sourceSelectorColumns"
    :selected="sourceSelectorSelected"
    :count-label="sourceSelectorCountLabel"
    :summary-items="sourceSelectorSummaryItems"
    :message="sourceSelectorMessage"
    :row-key="sourceRowKey"
    :format-cell="formatSourceCell"
    :show-column-settings="true"
    :show-select-all="false"
    @query-change="sourceSelector.load"
    @toggle="sourceSelector.toggleRow"
    @close="closeSourceSelector"
    @confirm="confirmSourceSelector"
    @reset-columns="resetSourceColumns"
  />

  <ActionConfirm ref="reasonDialog" />
  <dialog v-if="document.pendingAction.value" ref="actionDialog" class="dialog risky-action-dialog"
    data-testid="material-scrap-action-dialog" :aria-label="document.pendingActionTitle.value" @cancel.prevent>
      <ModalClose :disabled="document.mutationInFlight.value" @close="document.cancelAction" />
      <h3>{{ document.pendingActionTitle.value }}</h3>
      <p>{{ document.pendingActionSummary.value }}</p>
      <template v-if="document.pendingAction.value === 'void'">
        <label>
          作废原因
          <textarea v-model="document.voidReason.value" maxlength="1000" rows="3" data-testid="material-scrap-void-reason"></textarea>
        </label>
        <label>
          当前账号
          <input v-model.trim="document.voidUsername.value" autocomplete="username" data-testid="material-scrap-void-username" />
        </label>
        <label>
          当前密码
          <input v-model="document.voidPassword.value" type="password" autocomplete="current-password" data-testid="material-scrap-void-password" />
        </label>
      </template>
      <p v-if="document.message.value" role="alert">{{ document.message.value }}</p>
      <div class="dialog-actions">
        <button type="button" :disabled="document.mutationInFlight.value" @click="document.cancelAction">取消</button>
        <button class="danger-action" type="button" :disabled="!document.canConfirmPendingAction.value" data-testid="material-scrap-action-confirm" @click="document.confirmAction">确认执行</button>
      </div>
  </dialog>
</template>

<script setup lang="ts">
import ActionConfirm from "../../../components/ActionConfirm.vue";
import DocumentFacts from "../../../components/DocumentFacts.vue";
import { modalLayer } from "../../workspace/overlayStack";
import { formatNumber } from "../../../shared/ui-constitution/numberFormat";
import { stockInStatusLabel } from "../../../components/list/displayLabels";
import BillDate from "../../../components/BillDate.vue";
import { productionWarehouseColumn, showProductionConflict } from "../productionInteraction";
import ProductionConflict from "../ProductionConflict.vue";
import BillNumberCopy from "../../../components/BillNumberCopy.vue";
import { provide, ref, watch, onBeforeUnmount } from "vue";
import { useSessionStore } from "../../../stores/session";
import { useSourceSelectorLifecycle } from "../../../app/sourceSelectorLifecycle";
import MaterialScrapEntryTable from "../../../components/MaterialScrapEntryTable.vue";
import SourceSelectorDialog, { type SourceSelectorColumn } from "../../../components/SourceSelectorDialog.vue";
import StandardDocument from "../../../components/StandardDocument.vue";
import type { DocumentDetail } from "../../../services/documentApi";
import {
  fetchMaterialScrapPreview,
  fetchSelectableMaterialScrapSources,
  type MaterialScrapDetail,
  type SelectableMaterialScrapSourceLine
} from "../../../services/productionApi";
import { useMaterialScrapDocument } from "./useMaterialScrapDocument";

const props = defineProps<{
  title: string;
  subtitle: string;
  statusClass: string;
  locked: boolean;
  lockMessage?: string;
  canOverrideLock?: boolean;
  dirty: boolean;
  accountSetKey: string;
  hasPermission: (permission: string) => boolean;
}>();

const emit = defineEmits<{
  overrideLock: [];
  requestStartNew: [payload: { dirtyAlreadyConfirmed: boolean }];
}>();

const session = useSessionStore();
const reasonDialog = ref<InstanceType<typeof ActionConfirm>>();
const document = useMaterialScrapDocument({
  reasonDialog: () => reasonDialog.value,
  hasPermission: props.hasPermission,
  isLocked: () => props.locked,
  accountSetKey: () => props.accountSetKey
});

provide("document-validation", document.validationAttempt);

const sourceSelectorColumns = ref<SourceSelectorColumn[]>([
  { key: "selection", title: "选", width: 42, visible: true, configurable: false },
  productionWarehouseColumn("sourceWarehouseName"),
  { key: "billNo", title: "生产领料单", width: 168, visible: true },
  { key: "parentLineNo", title: "母件行", width: 82, visible: true },
  { key: "billDate", title: "单据日期", width: 116, visible: true },
  { key: "workshopCode", title: "车间编码", width: 116, visible: true },
  { key: "workshopName", title: "生产车间", width: 150, visible: true },
  { key: "lineNo", title: "行号", width: 72, visible: true },
  { key: "productCode", title: "物料编码", width: 140, visible: true },
  { key: "productName", title: "物料名称", width: 180, visible: true },
  { key: "spec", title: "规格型号", width: 148, visible: true },
  { key: "unit", title: "单位", width: 76, visible: true },
  { key: "sourceWarehouseCode", title: "来源仓库", width: 116, visible: true },
  { key: "issueQty", title: "领料数量", width: 108, visible: true, align: "right" },
  { key: "availableScrapQty", title: "可报废数量", width: 118, visible: true, align: "right" }
]);

const sourceSelector = useSourceSelectorLifecycle<SelectableMaterialScrapSourceLine>({
  // Preview itself marks the parent busy; that must not revoke the active selection.
  canUse: () => document.canCreate.value && document.state.document.status === "DRAFT" && !document.state.document.billNo,
  contextKey: () => JSON.stringify([props.accountSetKey, session.masterDataSessionKey.value, document.state.document.billNo]),
  rowKey: sourceRowKey,
  fetchRows: fetchSelectableMaterialScrapSources,
  quantityField: "availableScrapQty",
  countLabel: (count) => `${count} 行已选`,
  quantityLabel: "可报废数量合计",
  selectedQuantityLabel: "已选可报废数量",
  emptyMessage: "当前条件下暂无可下推材料报废的生产领料单。",
  loadErrorMessage: "材料报废来源列表加载失败。",
  formatQty: formatQuantity,
  selectionMode: "single"
});
function closeSourceSelector() {
  document.cancelPreview();
  sourceSelector.close();
}
const sourceSelectorOpen = sourceSelector.open;
const sourceSelectorLoading = sourceSelector.loading;
const sourceSelectorMessage = sourceSelector.message;
const sourceSelectorKeyword = sourceSelector.keyword;
const sourceSelectorRows = sourceSelector.rows;
const sourceSelectorSelected = sourceSelector.selected;
const sourceSelectorCountLabel = sourceSelector.countLabel;
const sourceSelectorSummaryItems = sourceSelector.summaryItems;

async function openSourceSelector() {
  if (!document.canSourceSelect.value) return;
  await sourceSelector.openAndLoad({
    keyword: document.state.document.sourceIssueNo || "",
    columnFilters: {}
  });
}

async function confirmSourceSelector() {
  if (!document.canSourceSelect.value || props.locked || !sourceSelectorOpen.value) {
    sourceSelector.setMessage("单据状态、编辑锁或账套状态已变化，当前选源已被阻止。 ");
    return;
  }
  const source = sourceSelector.selectedRowList.value[0];
  const billNo = String(source?.billNo ?? "");
  if (!billNo) {
    sourceSelector.setMessage("请先选择一张生产领料单。 ");
    return;
  }
  const current = sourceSelector.captureContext();
  const previewSeq = document.beginPreviewOperation();
  if (!previewSeq) return;
  const requestAccountSetKey = props.accountSetKey;
  try {
    const result = await sourceSelector.previewRead.run(signal => fetchMaterialScrapPreview(billNo,signal));
    const selectedBillNo = String(sourceSelector.selectedRowList.value[0]?.billNo ?? "");
    if (
      !current() || !document.previewStillCurrent(previewSeq)
      || props.accountSetKey !== requestAccountSetKey
      || selectedBillNo !== billNo
      || !sourceSelectorOpen.value
    ) {
      return;
    }
    if (!result?.ok || !result.data) {
      sourceSelector.setMessage(result?.message || "材料报废预览加载失败。 ");
      return;
    }
    const preview = result.data as MaterialScrapDetail;
    if (preview.document?.sourceIssueNo !== billNo || source.parentLineNo && source.parentLineNo !== preview.document.parentLineNo) {
      sourceSelector.setMessage("请重新核对来源母件行"); return;
    }
    document.applyPreview(preview);
    sourceSelector.close();
  } finally {
    document.finishPreviewOperation(previewSeq);
  }
}

const actionDialog = ref<HTMLDialogElement>();
let releaseAction: (()=>void) | undefined;
watch(actionDialog, el => {
  releaseAction?.();
  releaseAction = undefined;
  if (!el) return;
  const release = modalLayer(el,() => {
    if (!document.mutationInFlight.value) document.cancelAction();
  });
  releaseAction = () => { el.close(); release(); };
  el.showModal();
}, {flush:"post"});
onBeforeUnmount(() => releaseAction?.());

function resetSourceColumns() {
  sourceSelectorColumns.value = sourceSelectorColumns.value.map((column) => ({ ...column, visible: true }));
}

function sourceRowKey(row: SelectableMaterialScrapSourceLine | unknown) {
  const typed = row as SelectableMaterialScrapSourceLine;
  return String(typed.id ?? `${typed.billNo ?? ""}-${typed.sourceIssueLineId ?? typed.lineNo ?? ""}`);
}

watch(document.previewing, pending => {
  if (!pending) sourceSelector.previewRead.cancel();
}, { flush: "sync" });

function formatSourceCell(row: unknown, key: string) {
  const value = (row as Record<string, unknown>)[key];
  return ["issueQty", "availableScrapQty"].includes(key) ? formatQuantity(value) : String(value ?? "");
}

function formatQuantity(value: unknown) {
  return formatNumber(String(value ?? "0"),"quantity",false);
}

function loadByBillNo(billNo: string) {
  return document.loadByBillNo(billNo);
}

function startNew() {
  closeSourceSelector();
  document.startNew();
}

function requestStartNew() {
  emit("requestStartNew", { dirtyAlreadyConfirmed: props.dirty });
}

function applyDetail(detail: DocumentDetail, message = "", sourceLineNo: number | null = null) {
  return document.applyDetail(detail, message, sourceLineNo);
}

defineExpose({ loadByBillNo, startNew, applyDetail, operationInFlight: document.mutationInFlight });

import { useEntryGrid } from "../../entry/useEntryPaste";
useEntryGrid({emptyPaste:()=>false,rows:()=>document.state.lines,editable:()=>document.editable.value,dirty:document.markDirty,
  paste:index=>({documentType:"materialScrap",apply(items){
    if(items.some((item,i)=>document.state.lines[index+i]?.productCode!==item.productCode)) return "物料必须逐行匹配来源";
    items.forEach((item,i)=>document.state.lines[index+i].scrapQty=String(item.qty));
    document.markDirty();
  }})});
</script>

<style scoped>
.risky-action-dialog::backdrop { background:#0c223c59; }
.material-scrap-form {
  min-width: 0;
  overflow: hidden;
}

.material-scrap-head-grid {
  display: grid;
  border:0;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px 16px;
}

.material-scrap-head-grid label,
.risky-action-dialog label {
  display: grid;
  gap: 6px;
  color: #475569;
  font-size: 12px;
}

.material-scrap-head-grid input,
.material-scrap-head-grid select,
.risky-action-dialog input,
.risky-action-dialog textarea {
  width: 100%;
  box-sizing: border-box;
}

</style>
