<template>
  <ActionConfirm ref="actionConfirm" />
  <ProductionConflict v-if="showProductionConflict(canRead, versionConflict, form.billNo)" type="productionTask" :bill-no="form.billNo"
    :version="expectedVersion" @reload="reloadConflict" />
  <StandardDocument @printed="taskHead.printCount=Math.max(taskHead.printCount??0,$event)"
    :confirmation-context="() => form.billNo"
    v-if="canRead"
    :can-create="canCreate && !saving && !pushing && !reading"
    :title="title"
    subtitle=""
    :show-subtitle="false"
    :status-label="statusLabel"
    :status-class="statusClass"
    :locked="false"
    :dirty="dirty"
    :message="message"
    :can-save="canSave"
    :can-audit="canAudit"
    :can-reverse="canReverse"
    :can-void="canVoid"
    :can-close="canClose"
    :can-unclose="canUnclose"
    :can-freeze="canFreeze"
    :can-unfreeze="canUnfreeze"
    :can-delete="canDeleteDraft" @delete-document="deleteDraft"
    :can-output="canRead && !!form.billNo && ['DRAFT','AUDITED'].includes(form.status)"
    :print-target="{type:'production-task',billNo:form.billNo,version:String(expectedVersion ?? '')+':'+form.status}"
    :show-audit="true"
    :show-reverse="true"
    :show-red-reverse="false"
    :show-void="true"
    :show-close="true"
    :show-unclose="true"
    :show-freeze="true"
    :show-unfreeze="true"
    :show-delete="hasAction('delete')"
    :show-export="false"
    :show-print="true"
    :show-push-down="true"
    :can-push-down="canPushDown"
    push-down-label="下推生产领料单"
    push-down-test-id="production-task-push-material-issue"
    data-testid="production-task-form"
    @create="emit('newTask')"
    :save-for-new="save"
    @save="save"
    @audit="audit"
    @reverse="reverse"
    @void-document="openLifecycleAction('void')"
    @close-document="openLifecycleAction('close')"
    @unclose-document="openLifecycleAction('unclose')"
    @freeze-document="openLifecycleAction('freeze')"
    @unfreeze-document="openLifecycleAction('unfreeze')"
    @push-down="pushDownMaterialIssue"
  >
    <template #retry>
      <button class="detail-retry" v-if="retryPreview && !saving" type="button" @click="retrySavedPreview">重试加载详情</button>
    </template>
    <p v-if="!form.parentGrid && form.billNo && productInfo.currentProductName && productInfo.currentProductName !== productInfo.productName">
      产品现名参考　{{ productInfo.currentProductName }}
    </p>
    <p v-if="!form.parentGrid && form.billNo && productInfo.currentWarehouseName && productInfo.currentWarehouseName !== productInfo.warehouseName">
      完工仓现名参考　{{ productInfo.currentWarehouseName }}
    </p>
    <RoutingGuide active :ids="routingProductId ? [routingProductId] : []"
      :code="routingProductId ? undefined : form.parentGrid ? selected?.code : productInfo.productCode"
      :place="form.parentGrid ? selected?.departmentName || selected?.departmentCode : taskHead.department" />
    <WeldingLink v-if="form.billNo && !dirty" :code="form.parentGrid ? selected?.code : productInfo.productCode" />
    <div class="form-layout production-task-form">
      <section class="form-head-fields ordered-doc-head production-task-head-fields" :class="{ 'compact-fields': fieldsCollapsed }">
        <FieldCollapse v-model="fieldsCollapsed" />
        <label>
          <span>单据编号</span>
          <input v-model.trim="form.billNo" data-testid="production-task-bill-no" readonly placeholder="保存后自动生成" />
          <BillNumberCopy :bill-no="form.billNo" />
        </label>
        <DocumentFacts :bill-no="taskHead.billNo" :maker="taskHead.createdByName" :count="taskHead.printCount" :date="taskHead.billDate || ''" />
        <div v-if="form.billNo && !form.parentGrid" class="task-stats">
          <span>良品 {{ taskHead.goodQty }}</span><span>终废 {{ taskHead.scrapQty }}</span>
          <span>已处理 {{ taskHead.processedQty }}</span><span>可报剩余 {{ taskHead.reportableRemaining }}</span>
          <span>终废待补 {{ taskHead.pendingReplenishQty }}</span>
          <template v-if="form.status === 'AUDITED'">
            <span>经办 {{ taskHead.ownerName || "历史未留存" }}</span><span>审核 {{ taskHead.auditorName ?? "历史未留存" }}</span>
          </template>
          <button v-if="taskHead.sourceScrapCompletionBillNo && session.hasPermission('production.document.read')" type="button"
            @click="emit('requestOpenDocument',{type:'productIn',billNo:taskHead.sourceScrapCompletionBillNo})">来源完工单 {{ taskHead.sourceScrapCompletionBillNo }}</button>
        </div>
        <template v-if="!form.parentGrid">
        <label>
          <span>来源生产计划</span>
          <input v-model.trim="form.planNo" data-testid="production-task-plan-no" @change="selectPlan" :disabled="!canEditTaskSource" @input="markDirty" />
        </label>
        <label>
          <span>任务来源</span>
          <input :value="sourceKindLabel" data-testid="production-task-source-kind" disabled />
        </label>
        <label>
          <span>BOM 层级</span>
          <input :value="taskHead.sourceLevel ?? 0" data-testid="production-task-source-level" disabled />
        </label>
        <label>
          <span>上级任务</span>
          <input :value="taskHead.parentTaskNo || ''" data-testid="production-task-parent-task-no" disabled />
        </label>
        <label>
          <span>生产车间</span>
          <input :value="taskHead.department || ''" data-testid="production-task-department" disabled />
        </label>
        </template>
        <template v-else-if="selected">
          <label><span>任务来源</span><input :value="sourceKindLabel" readonly /></label>
          <label><span>母件行数</span><input :value="form.parentGrid.rows.length" readonly /></label>
          <label v-if="form.parentGrid.rows.length === 1"><span>生产车间</span>
            <WorkshopInput v-if="canSave" data-testid="production-task-department"
              :code="selected.departmentCode" :name="selected.departmentName"
              @change="Object.assign(selected!, $event); markDirty()" />
            <input v-else :value="selected.departmentName || selected.departmentCode" readonly />
          </label>
          <label v-if="selected.progress"><span>当前母件进度</span><input :value="selected.progress === 'COMPLETED' ? '已完结' : selected.progress === 'PARTIAL' ? '部分完工' : '进行中'" readonly /></label>
          <label data-field="remark" class="task-remark">
            <span>当前母件行备注</span>
            <textarea rows="1" v-model="selected.remark" :disabled="!canSave" maxlength="500"
              placeholder="填写当前母件行备注" @input="markDirty" />
          </label>
        </template>
      </section>
      <MultiParentTaskGrid v-if="form.parentGrid" :key="JSON.stringify([session.masterDataSessionKey.value,session.accountSetId.value,form.billNo])" v-model="form.parentGrid" :editable="canSave" @change="markDirty" />
      <template v-else>
      <section class="master-record-section production-info" :class="{ expanded: productExpanded }">
        <h3>母件信息
          <button type="button" :aria-expanded="productExpanded" @click="productExpanded = !productExpanded">
            <span>{{ productInfo.productCode }} {{ productInfo.productName }} · 任务 {{ form.qty }} · 剩余 {{ productInfo.remainingQty ?? '—' }}</span>
            {{ productExpanded ? '收起 ⌃' : '展开 ⌄' }}
          </button>
        </h3>
        <div class="form-head-fields production-task-product-fields">
          <label>
            <span>BOM 编码</span>
            <input v-model.trim="form.bomCode" data-testid="production-task-bom-code" :disabled="!canEditTaskSource" @input="markDirty" />
          </label>
          <label>
            <span>物料编码</span>
            <input :value="productInfo.productCode || ''" data-testid="production-task-product-code" disabled />
          </label>
          <label>
            <span>物料名称</span>
            <input :value="productInfo.productName || ''" data-testid="production-task-product-name" disabled />
          </label>
          <label>
            <span>规格型号</span>
            <input :value="productInfo.spec || ''" data-testid="production-task-product-spec" disabled />
          </label>
          <label>
            <span>单位</span>
            <input :value="productInfo.unit || ''" data-testid="production-task-product-unit" disabled />
          </label>
          <label>
            <span>BOM 版本</span>
            <input :value="productInfo.bomVersionNo ?? ''" data-testid="production-task-bom-version-no" disabled />
          </label>
          <label>
            <span>完工仓库</span>
            <input v-model.trim="form.warehouseCode" data-testid="production-task-warehouse-code" placeholder="留空取母件默认仓库" :disabled="!canEditTaskSource" @input="markDirty" />
          </label>
          <label class="required">
            <span>任务数量</span>
            <input
              v-model="form.qty"
              data-testid="production-task-qty"
              type="text" inputmode="decimal"
              :disabled="!canEditTaskQty"
              :aria-describedby="taskHead.quantityChangeBlocked ? 'production-task-quantity-guard' : undefined"
              @input="markDirty"
            />
          </label>
          <label v-for="column in stockColumns" :key="column.key">
            <span>{{ column.title }}</span>
            <input :value="stocks.text(productInfo, column.key)" readonly />
          </label>
          <label>
            <span>生产剩余数量</span>
            <input :value="productInfo.remainingQty ?? ''" data-testid="production-task-remaining-qty" disabled />
          </label>
          <label data-field="remark">
            <span>行备注</span>
            <textarea rows="1"
              v-model.trim="productInfo.productLineRemark"
              data-testid="production-task-product-line-remark"
              :disabled="!canEditProductLineRemark"
              @input="markDirty"
            />
          </label>
        </div>
        <div
          v-if="taskHead.quantityChangeBlocked"
          id="production-task-quantity-guard"
          class="downstream-impact-note production-task-quantity-note"
          data-testid="production-task-quantity-guard"
          role="note"
        >
          <strong>任务数量不可单独修改</strong>
          <ul v-if="taskHead.quantityChangeBlockers?.length" class="production-task-quantity-blockers">
            <li
              v-for="(blocker, index) in taskHead.quantityChangeBlockers"
              :key="`${blocker.documentType}-${blocker.billNo}-${blocker.sourceLineNo ?? index}`"
              :data-testid="`production-task-quantity-blocker-${index + 1}`"
            >
              <template v-if="!blocker.documentType || !blocker.billNo">{{ blocker.reason }}</template>
              <template v-else>
              {{ blocker.documentType === 'PRODUCTION_TASK' ? '生产任务单' : '采购申请单' }}
              {{ blocker.billNo }}<template v-if="blocker.sourceLineNo != null"> 第 {{ blocker.sourceLineNo }} 行</template>（{{ backendStatusLabel(normalizeStatus(blocker.status)) }}）：{{ blocker.reason }}
              </template>
            </li>
          </ul>
          <span v-else>已有下游关联，请先复核。</span>
        </div>
      </section>

      <TableCore fill-last
        :key="form.billNo"
        kind="entry"
        test-id="production-task-material-table-core"
        frame-class="entry-table production-task-material-table"
        table-label="子件/材料信息"
        table-class="entry-native-table"
        :columns="materialColumns"
        :rows="materialLines"
        :filter-value="materialCellText"
        :row-attrs="materialRowAttrs"
      >
        <template #cell="{ row: line, column, rowIndex }">
          <span v-if="column.key === 'rowNo'" class="entry-row-no">{{ rowIndex + 1 }}</span>
          <span
            v-else
            class="entry-cell-value"
            :class="{ 'number-text': isNumberColumn(column.key) }"
            :data-testid="column.key === 'lineRemark' ? `production-task-material-line-remark-${rowIndex + 1}` : undefined"
          >
            {{ materialCellText(line, column) }}
          </span>
        </template>
        <template v-if="materialLines.length === 0" #body-extra="{ columns }">
          <tr>
            <td class="production-task-empty" :colspan="columns.length">保存生产任务单后显示 BOM 子件/材料快照。</td>
          </tr>
        </template>
        <template #footer="{ columns, cellStyle, matchingCount }">
          <tr class="list-total-row">
            <td v-for="column in columns" :key="column.key" :style="cellStyle(column)">
              {{ column.key === 'rowNo' ? '合计' : column.key === columns[1]?.key ? matchingCount + ' 行' : '' }}
            </td>
          </tr>
        </template>
      </TableCore>
      </template>
    </div>
  </StandardDocument>
  <DocumentDialogs
    :correction-message="hasError ? message : ''"
    :pending-zero-entry-save="null"
    :zero-reason-options="[]"
    :downstream-trace="null"
    :pending-risky-document-action="null"
    :pending-lifecycle-action="pendingLifecycleAction"
    :pending-lifecycle-line-no="null"
    :pending-entry-paste="null"
    :current-bill-no="form.billNo"
    :current-order-status-label="statusLabel"
    red-reverse-bill-no=""
    risky-action-title=""
    risky-action-summary=""
    risky-action-impact=""
    risky-action-verb=""
    :lifecycle-reason="lifecycleReason"
    :void-username="voidUsername"
    :void-password="voidPassword"
    :entry-paste-conflicts-resolved="true"
    :format-qty="formatQty"
    :format-amount="formatQty"
    :zero-reason-test-id="zeroReasonTestId"
    :downstream-type-label="downstreamTypeLabel"
    :backend-status-label="backendStatusLabel"
    :downstream-reverse-impact="emptyImpact"
    :downstream-red-reverse-impact="emptyImpact"
    :downstream-doc-test-id="downstreamDocTestId"
    :entry-paste-candidate-test-id="entryPasteCandidateTestId"
    :is-entry-paste-candidate-active="isEntryPasteCandidateActive"
    @cancel-zero-entry-save="noop"
    @confirm-zero-entry-save="noop"
    @close-downstream-trace="noop"
    @open-downstream-document="noop"
    @cancel-risky-document-action="noop"
    @confirm-risky-document-action="noop"
    @cancel-lifecycle-action="cancelLifecycleAction"
    @confirm-lifecycle-action="confirmLifecycleAction"
    @update-lifecycle-reason="lifecycleReason = $event"
    @update-void-username="voidUsername = $event"
    @update-void-password="voidPassword = $event"
    @handle-entry-paste-conflict-keydown="noop"
    @select-entry-paste-candidate="noop"
    @cancel-pending-entry-paste="noop"
    @confirm-pending-entry-paste="noop"
  />
</template>

<script setup lang="ts">
import { stockColumns, isStockColumn, stockTarget, useLineStockPreview } from "../../documents/useLineStockPreview";
import DocumentFacts from "../../../components/DocumentFacts.vue";
import FieldCollapse from "../../../components/FieldCollapse.vue";
import ActionConfirm from "../../../components/ActionConfirm.vue";
import RoutingGuide from "../routing/RoutingGuide.vue";
import WeldingLink from "../welding-sop-core/WeldingLink.vue";
import {useEntryGrid} from "../../entry/useEntryPaste";
import MultiParentTaskGrid from "../multiparent/MultiParentTaskGrid.vue";
import WorkshopInput from "../WorkshopInput.vue";
import { createGrid, type Grid } from "../multiparent/masterDetailModel";
import { frozenGrid, parentPayload } from "../multiparent/taskBinding";
import { formatNumber } from "../../../shared/ui-constitution/numberFormat";
import { deleteProductionDraft } from "../../../services/productionApi";
import { rememberForm } from "../../workspace/tabState";

import { cleanProductionReason } from "../productionReason";
import { resetProductionInteraction } from "../productionInteraction";
import { productionDraftId, resetProductionDraft } from "../../../services/productionRetry";
import { showProductionConflict } from "../productionInteraction";
import ProductionConflict from "../ProductionConflict.vue";
import BillNumberCopy from "../../../components/BillNumberCopy.vue";
import { useTabStore } from "../../../stores/tabs";
import { provide, onMounted, onBeforeUnmount, watch, computed, reactive, ref } from "vue";
import type { DownstreamDocumentRef, OpenableDocumentType } from "../../../services/documentApi";
import type { EntryPasteConflict, LifecycleDocumentAction } from "../../../app/documentModel";
import DocumentDialogs from "../../../components/DocumentDialogs.vue";
import StandardDocument from "../../../components/StandardDocument.vue";
import TableCore, { type TableCoreColumn } from "../../../components/table/TableCore.vue";
import {
  auditProductionTask,
  resolveIssuePolicy, createProductionTask, fetchProductionPlanDetail,
  fetchProductionTaskDetail,
  lifecycleProductionTask,
  pushDownProductionTaskMaterialIssue,
  reverseProductionTask,
  voidProductionTask,
  type MaterialIssuePreview,
  type MaterialIssuePreviewLine,
  type ProductionTaskQuantityChangeBlocker
} from "../../../services/productionApi";

import { hasDocumentPermission, type DocumentPermissionAction } from "../../../app/documentPermissions";
import { readScope } from "../../../services/readScope";
import { useSessionStore } from "../../../stores/session";
const versionConflict = ref(false);
const pushing = ref(false);

const actionConfirm = ref<InstanceType<typeof ActionConfirm>>();
const props = defineProps<{
  title: string;
  dirty: boolean;
}>();

const emit = defineEmits<{
  newTask: [];
  markDirty: [];
  clearDirty: [];
  requestOpenDocument: [payload: { type: OpenableDocumentType; billNo: string; sourceLineNo?: number | null; createdDraft?: boolean }];
}>();

interface TaskProductInfo {
  productId?: string;
  bomId?: string;
  bomRevision?: string;
  currentProductName?: string;
  currentWarehouseName?: string;
  warehouseName?: string;
  productCode?: string;
  productName?: string;
  spec?: string;
  unit?: string;
  warehouseCode?: string;
  taskQty?: number | string;
  remainingQty?: number | string;
  bomCode?: string;
  bomVersionNo?: number | string;
  productLineRemark?: string;
}

interface TaskHeadInfo {
  goodQty?: string; scrapQty?: string; processedQty?: string; reportableRemaining?: string;
  pendingReplenishQty?: string; sourceScrapCompletionBillNo?: string;
  ownerName?: string; auditorName?: string;
  id?: string;
  billNo?: string;
  sourceOrderNo?: string;
  planNo?: string;
  planLineNo?: number | string;
  createdByName?:string; printCount?:number;
  billDate?: string;
  department?: string;
  status?: string;
  closeStatus?: string;
  frozenStatus?: string;
  sourceKind?: string;
  shortOutput?: boolean;
  sourceLevel?: number | string;
  parentTaskNo?: string;
  rootTaskNo?: string;
  bomPath?: string;
  quantityChangeBlocked?: boolean;
  quantityChangeBlockers?: ProductionTaskQuantityChangeBlocker[];
}

const session = useSessionStore();
const fieldsCollapsed = ref(false);
const active = ref(true);
const canRead = computed(() => hasAction("read"));
const canCreate = computed(() => hasAction("create"));
let accessEpoch = 0;
function hasAction(action: DocumentPermissionAction) {
  return active.value && hasDocumentPermission(session.hasPermission, "productionTask", action);
}
function accessStillCurrent(epoch: number, action: DocumentPermissionAction = "read") {
  return epoch === accessEpoch && hasAction(action);
}
onBeforeUnmount(() => { actionConfirm.value?.cancel(); cancelReads(); active.value = false; accessEpoch += 1; cancelLifecycleAction(); });

const message = ref("");
const validationAttempt = ref(0);
provide("document-validation", validationAttempt);
const hasError = ref(false);
const productInfo = reactive<TaskProductInfo>({});
const taskHead = reactive<TaskHeadInfo>({});
const productExpanded = ref(false);
const materialLines = ref<MaterialIssuePreviewLine[]>([]);
useEntryGrid({rows:()=>materialLines.value,editable:()=>false,dirty:()=>{}});
const pendingLifecycleAction = ref<LifecycleDocumentAction | null>(null);
const draftId = ref<string>(productionDraftId());
const saving = ref(false);
const detailRead = readScope();
const planRead = readScope();
const reading = ref(false);
let detailSeq = 0;
let editSeq = 0;
function cancelReads() {
  ++detailSeq;
  reading.value = false;
  detailRead.cancel();
  planRead.cancel();
}
const retryPreview = ref(false);
const lifecycleReason = ref("");
const voidUsername = ref("");
const voidPassword = ref("");
const expectedVersion = ref<string>();
const form = reactive({
  parentGrid: createGrid() as Grid | null,
  billNo: "",
  planNo: "",
  planLineNo: undefined as number | undefined,
  bomCode: "",
  warehouseCode: "",
  qty: "1",
  status: "DRAFT",
  closeStatus: "OPEN",
  frozenStatus: "NORMAL"
});
const selected = computed(() => form.parentGrid?.rows.find(r => r.id === form.parentGrid?.selectedId));
const stocks = useLineStockPreview("productionTask", () => canRead.value,
  () => [form.billNo, form.status, expectedVersion.value], () => {
    if (!form.parentGrid) return [
      stockTarget(productInfo, form.warehouseCode),
      ...materialLines.value.map(line => stockTarget(line))
    ];
    return [
      ...form.parentGrid.rows.map(row => ({ row, productId: row.productId, productCode: row.code, warehouseCode: row.warehouse })),
      ...(selected.value?.details ?? []).map(row => ({ row, productCode: row.code, warehouseCode: row.warehouse }))
    ];
  });
const routingProductId=computed(()=>form.parentGrid ? selected.value?.productId : productInfo.productId);
function selectParent(lineNo:number) {
  const grid = form.parentGrid;
  if (grid?.rows[lineNo-1]) grid.selectedId = grid.rows[lineNo-1].id;
}
const materialColumns: TableCoreColumn[] = [
  { key: "rowNo", title: "序号", width: 48, minWidth: 48, auxiliary: true, align: "center", headerClass: "entry-row-no-cell entry-frozen-cell", cellClass: "entry-row-no-cell entry-frozen-cell" },
  { key: "productCode", title: "物料编码", width: 140, minWidth: 96 },
  { key: "productName", title: "物料名称", width: 180, minWidth: 96 },
  { key: "issueStrategy", title: "领料方式", width: 112, minWidth: 96 },
  { key: "currentProductName", title: "子件现名参考", width: 150, minWidth: 96 },
  { key: "warehouseName", title: "发料仓名称", width: 150, minWidth: 96 },
  { key: "currentWarehouseName", title: "发料仓现名参考", width: 150, minWidth: 96 },
  { key: "spec", title: "规格型号", width: 150, minWidth: 96 },
  { key: "unit", title: "单位", width: 80, minWidth: 64 },
  { key: "warehouseCode", title: "发料仓库", width: 110, minWidth: 88 },
  { key: "qty", title: "应领数量", width: 110, minWidth: 88, align: "right", headerClass: "entry-number-cell", cellClass: "entry-number-cell" },
  { key: "netUnissued", title: "净未领", width: 124, minWidth: 94, align: "right", headerClass: "entry-number-cell", cellClass: "entry-number-cell" },
  { key: "loss", title: "独立损耗", width: 124, minWidth: 94, align: "right", headerClass: "entry-number-cell", cellClass: "entry-number-cell" },
  { key: "lossShortage", title: "损耗后缺料", width: 124, minWidth: 94, align: "right", headerClass: "entry-number-cell", cellClass: "entry-number-cell" },
  { key: "unreconciled", title: "未核销余料", width: 124, minWidth: 94, align: "right", headerClass: "entry-number-cell", cellClass: "entry-number-cell" },
  ...stockColumns,
  { key: "netWeight", title: "净重", width: 90, minWidth: 76, align: "right", headerClass: "entry-number-cell", cellClass: "entry-number-cell" },
  { key: "grossWeight", title: "毛重", width: 90, minWidth: 76, align: "right", headerClass: "entry-number-cell", cellClass: "entry-number-cell" },
  { key: "lineRemark", title: "行备注", width: 180, minWidth: 120 }
];

const statusLabel = computed(() => backendStatusLabel(form.status, form.closeStatus, form.frozenStatus));
const statusClass = computed(() => form.status === "AUDITED" ? "audited" : "form");
const issueLines = computed(() => selected.value
  ? selected.value.details.map(m => ({issueStrategy:m.issueStrategy,issueMethod:undefined}))
  : materialLines.value);
const isEditableTask = computed(() => canCreate.value && !saving.value && !reading.value && form.status === "DRAFT"
  && form.closeStatus !== "CLOSED" && form.frozenStatus !== "FROZEN");
const canEditTaskQty = computed(() => false);
const canEditTaskSource = computed(() => false);
const canEditProductLineRemark = computed(() => (
  isEditableTask.value && Boolean(form.billNo)
));
const sourceKindLabel = computed(() => taskHead.sourceKind === "SCRAP_REPLENISH" ? "终废关联补产单"
  : taskHead.sourceKind === "BOM_CHILD" ? "多层 BOM 子任务" : taskHead.sourceKind === "PLAN_ROOT" ? "计划根任务" : "手工任务");
const canSave = computed(() => isEditableTask.value && !retryPreview.value && Boolean(form.parentGrid || form.billNo));
const canAudit = computed(() => !saving.value && !reading.value && Boolean(form.billNo.trim()) && !props.dirty && form.status === "DRAFT" && hasAction("audit"));
const ownerTab=useTabStore().activeTab.value;
const canDeleteDraft=computed(()=>hasAction("delete") && !props.dirty && !saving.value && !pushing.value
  && Boolean(form.billNo) && expectedVersion.value!=null && !reading.value && form.status==="DRAFT");
async function deleteDraft() {
  if (!canDeleteDraft.value) return;
  const epoch=accessEpoch, no=form.billNo, version=expectedVersion.value;
  const reason=await actionConfirm.value?.ask("确认删除草稿 "+no+"？删除后无法恢复。", true);
  if (!reason || !accessStillCurrent(epoch,"delete") || !canDeleteDraft.value || form.billNo!==no || expectedVersion.value!==version) return;
  saving.value=true;
  try {
    const result=await deleteProductionDraft("tasks",no,version,reason);
    if (!accessStillCurrent(epoch,"delete")) return;
    if (!result.ok) { hasError.value=true; message.value=result.message; return; }
    useTabStore().closeNow(ownerTab.id);
  } finally { saving.value=false; }
}
const canReverse = computed(() => !saving.value && !reading.value && Boolean(form.billNo.trim()) && !props.dirty && form.status === "AUDITED" && hasAction("reverse"));
const canVoid = computed(() => !saving.value && !reading.value && Boolean(form.billNo.trim()) && !props.dirty && form.status === "DRAFT" && hasAction("delete"));
const canClose = computed(() => !saving.value && !reading.value && Boolean(form.billNo.trim()) && !props.dirty && form.status === "AUDITED" && form.closeStatus !== "CLOSED" && form.frozenStatus !== "FROZEN" && hasAction("audit"));
const canUnclose = computed(() => !saving.value && !reading.value && Boolean(form.billNo.trim()) && !props.dirty && form.status === "AUDITED" && form.closeStatus === "CLOSED" && hasAction("audit"));
const canFreeze = computed(() => !saving.value && !reading.value && Boolean(form.billNo.trim()) && !props.dirty && form.status === "AUDITED" && form.closeStatus !== "CLOSED" && form.frozenStatus !== "FROZEN" && hasAction("audit"));
const canUnfreeze = computed(() => !saving.value && !reading.value && Boolean(form.billNo.trim()) && !props.dirty && form.status === "AUDITED" && form.frozenStatus === "FROZEN" && hasAction("audit"));
const canPushDown = computed(() => (
  !saving.value && !reading.value &&
  Boolean(form.billNo.trim()) &&
  !props.dirty &&
  form.status === "AUDITED" &&
  form.closeStatus === "OPEN" &&
  form.frozenStatus === "NORMAL" &&
  selected.value?.closeStatus !== "CLOSED" && selected.value?.frozenStatus !== "FROZEN" &&
  issueLines.value.every(line => resolveIssuePolicy(line.issueStrategy, line.issueMethod)) &&
  issueLines.value.some(line => resolveIssuePolicy(line.issueStrategy, line.issueMethod) === "ISSUE") &&
  canRead.value && hasDocumentPermission(session.hasPermission, "materialIssue", "create")
));

function markDirty() {
  ++editSeq;
  if (!isEditableTask.value) return;
  retryPreview.value = false;
  emit("markDirty");
  message.value = "";
  hasError.value = false;
}

const selectedPlan = ref("");
const restored=rememberForm({form,message,materialLines,expectedVersion,hasError,versionConflict,productInfo,taskHead,draftId,selectedPlan,retryPreview},()=>form.billNo, computed(() => saving.value || pushing.value));

onMounted(() => {
  if (restored && form.billNo && !props.dirty && !saving.value && !pushing.value && !reading.value
      && !ownerTab.stale && !ownerTab.loadingDetail && !ownerTab.pendingWrites && !ownerTab.settling && !ownerTab.externallyDeleted)
    void loadByBillNo(form.billNo);
});
watch(() => JSON.stringify([session.masterDataSessionKey.value, session.accountSetId.value, session.accountSetCode.value,
  [...new Set(session.permissionCodes.value.filter(code => code.startsWith("production.task.")))].sort()]),
  () => actionConfirm.value?.cancel(), { flush: "sync" });
watch(() => [session.masterDataSessionKey.value, session.accountSetId.value || session.accountSetCode.value, canRead.value,canCreate.value], (next, previous) => {
  // Unmount cancels reads, but the tab still needs its form snapshot.
  if (!active.value) return;
  // Returning from the print frame refreshes the session even when access is unchanged.
  if (previous && next.every((value,index) => value === previous[index])) return;
  if (previous && canRead.value && next.slice(0,2).every((value,index) => value === previous[index])) {
    if (!canCreate.value && !saving.value && !pushing.value && props.dirty) {
      emit("clearDirty");
      if (form.billNo) {
        void loadByBillNo(form.billNo);
      } else {
        Object.assign(form, {parentGrid:createGrid(),billNo:"",planNo:"",planLineNo:undefined,bomCode:"",warehouseCode:"",qty:"1",status:"DRAFT"});
        clearPreview();
        message.value = "录入权限已撤销，已退出编辑状态。";
      }
    }
    return;
  }
  cancelReads();
  resetProductionInteraction(versionConflict,message,() => emit("clearDirty"));
  selectedPlan.value="";
  retryPreview.value = false;
  accessEpoch += 1;
  expectedVersion.value = undefined;
  message.value = "";
  draftId.value = productionDraftId();
  Object.assign(form, {parentGrid:createGrid(),billNo:"",planNo:"",planLineNo:undefined,bomCode:"",warehouseCode:"",qty:"1",status:"DRAFT"});
  clearPreview();
  cancelLifecycleAction();
}, { flush: "sync" });

async function selectPlan() {
  const planNo=form.planNo.trim();
  if (form.billNo) return;
  selectedPlan.value="";
  expectedVersion.value=undefined;
  if (!planNo) return;
  const epoch=accessEpoch;
  const result=await planRead.run(signal => fetchProductionPlanDetail(planNo,signal));
  if (!result) return;
  if (!accessStillCurrent(epoch) || planNo!==form.planNo.trim()) return;
  const rows=(result.data?.lines ?? []) as Record<string,unknown>[];
  const line=rows.find(row => Number(row.lineNo)===Number(form.planLineNo || 1));
  if (!result.ok || !line || result.data?.version==null) { applyError(result.message || "请选择有效计划行"); return; }
  form.parentGrid = null;
  selectedPlan.value=planNo;
  expectedVersion.value=String(result.data.version);
  form.bomCode=String(line.bomCode ?? "");
  Object.assign(productInfo,{productCode:line.productCode,productId:line.productId,bomCode:form.bomCode,bomId:line.bomId,bomVersionNo:line.bomVersionNo,bomRevision:line.bomRevision});
}

function startNew() {
  if (canCreate.value && !saving.value && !reading.value && !form.billNo) form.parentGrid = createGrid();
}

async function save() {
  message.value = "";
  if (!canSave.value) return;
  let savedOk = false;
  const requestEpoch = accessEpoch;
  if (saving.value) {
    return;
  }
  saving.value = true;
  try {
    if (!form.billNo && form.planNo && selectedPlan.value!==form.planNo.trim()) {
      validationAttempt.value++;
      applyError("请先核对计划行");
      return;
    }
    const result = await createProductionTask(form.parentGrid ? {
      draftId: draftId.value, billNo: form.billNo, expectedVersion: expectedVersion.value,
      parentLines: parentPayload(form.parentGrid)
    } : {
      expectedVersion: expectedVersion.value,
      ...(form.bomCode === productInfo.bomCode ? { expectedBomId: productInfo.bomId,
        expectedBomRevision: productInfo.bomRevision, expectedBomVersion: productInfo.bomVersionNo } : {}),
      draftId: draftId.value,
      billNo: form.billNo.trim(),
      planNo: form.planNo.trim(),
      planLineNo: form.planLineNo,
      bomCode: form.bomCode.trim(),
      warehouseCode: form.warehouseCode.trim(),
      qty: form.qty,
      productLineRemark: String(productInfo.productLineRemark ?? "").trim()
    });
    if (!accessStillCurrent(requestEpoch, "create")) return;
    versionConflict.value = Boolean(result.versionConflict);
    if (!result.ok) {
      applyError(result.message);
      return;
    }
    const saved=(result.data?.document ?? result.data) as Record<string,unknown> | undefined;
    draftId.value=String(saved?.id ?? draftId.value);
    form.billNo=String(saved?.billNo ?? form.billNo);
    applyLifecycleResult(saved);
    if (result.data?.document) applyPreview(result.data as MaterialIssuePreview);
    retryPreview.value = !result.data?.document;
    hasError.value = false;
    message.value = `生产任务草稿已保存：${form.billNo}`;
    emit("clearDirty");
    savedOk = true;
  } catch (error) {
    if (!accessStillCurrent(requestEpoch)) return;
    validationAttempt.value++;
    applyError(error instanceof Error ? error.message : "请核对母件行");
    return;
  } finally {
    saving.value = false;
  }
  if (savedOk && accessStillCurrent(requestEpoch)) return loadPreview(form.billNo);
}

async function audit() {
  message.value = "";
  const requestEpoch = accessEpoch;
  if (!canAudit.value) {
    return;
  }
  saving.value = true;
  try {
    const result = await auditProductionTask(form.billNo, expectedVersion.value);
    if (!accessStillCurrent(requestEpoch, "audit")) return;
    applyActionResult(result, "生产任务单已审核");
  } finally {
    saving.value = false;
  }
}

async function reverse() {
  const requestEpoch = accessEpoch;
  if (!canReverse.value) {
    return;
  }
  const no=form.billNo, version=expectedVersion.value;
  const reason = await actionConfirm.value?.ask("反审核将退回草稿，已有下游引用时请先处理关联单据。", true);
  if (!reason || reason.length > 1000 || !accessStillCurrent(requestEpoch,"reverse") || !canReverse.value
      || no!==form.billNo || version!==expectedVersion.value) return;
  saving.value = true;
  try {
    const result = await reverseProductionTask(form.billNo, expectedVersion.value, reason);
    if (!accessStillCurrent(requestEpoch, "reverse")) return;
    applyActionResult(result, "生产任务单已反审核，状态回到草稿");
  } finally {
    saving.value = false;
  }
}

async function retrySavedPreview() {
  if (saving.value || reading.value || !retryPreview.value) return;
  if (!await loadPreview(form.billNo)) return;
  hasError.value = false;
  message.value = "";
}

async function loadPreview(billNo: string, mode: "saved" | "refresh" | "discard" = "saved") {
  const saved = mode === "saved";
  const edits = editSeq;
  if (!canRead.value || !billNo) return false;
  const requestEpoch = accessEpoch;
  const seq = ++detailSeq;
  reading.value = true;
  try {
    const result = await detailRead.run(signal => fetchProductionTaskDetail(billNo,signal));
    if (seq !== detailSeq || !accessStillCurrent(requestEpoch) || edits !== editSeq) return false;
    if (mode === "refresh" && props.dirty) return false;
    if (mode === "discard" && (!versionConflict.value || form.billNo !== billNo)) return false;
    if (!result?.ok || !result.data || (result.data as MaterialIssuePreview).document?.billNo !== billNo) {
      const reason = result?.message || "详情查询超时，请重试。";
      if (saved) retryPreview.value = true;
      applyError(saved ? `单据已保存（单号 ${billNo}），但加载完整详情失败。${reason}` : reason);
      return false;
    }
    applyPreview(result.data as MaterialIssuePreview);
    retryPreview.value = false;
    return true;
  } finally {
    if (seq === detailSeq) reading.value = false;
  }
}

function applyPreview(preview: MaterialIssuePreview | undefined) {
  const previous = form.billNo && form.billNo === preview?.document?.billNo ? form.parentGrid : null;
  resetProductionDraft("productionTask");
  clearPreview();
  Object.assign(taskHead, {
    goodQty: "", scrapQty: "", processedQty: "", reportableRemaining: "",
    pendingReplenishQty: "", sourceScrapCompletionBillNo: undefined,
  }, preview?.document ?? {});
  Object.assign(productInfo, {productId:""}, preview?.productInfo ?? {});
  draftId.value = String(taskHead.id || draftId.value);
  form.billNo = String(taskHead.billNo || taskHead.sourceOrderNo || form.billNo);
  form.planNo = String(taskHead.planNo ?? form.planNo);
  form.planLineNo = normalizedOptionalInt(taskHead.planLineNo) ?? form.planLineNo;
  applyLifecycleResult(preview?.document as Record<string, unknown> | undefined);
  form.bomCode = String(productInfo.bomCode ?? form.bomCode);
  form.warehouseCode = String(productInfo.warehouseCode ?? form.warehouseCode);
  form.qty = String(productInfo.taskQty ?? form.qty);
  const parents = preview?.parentLines;
  if (parents?.length===1 && typeof parents[0].productId==="string") productInfo.productId=parents[0].productId;
  const index = previous?.rows.findIndex(row => row.id === previous.selectedId) ?? -1;
  form.parentGrid = parents?.length && (parents.length > 1 || parents[0].managed && taskHead.sourceKind === "MANUAL")
    ? frozenGrid(parents,previous?.rows[index]?.parentLineId) : null;
  const previewLines = preview?.lines ?? [];
  materialLines.value = previewLines.map(({ stockOnHand, stockReserved, stockAvailable, stockInTransit, ...line }) => line);
}

async function loadByBillNo(billNo: string) {
  return reloadTask(billNo,"refresh");
}

async function reloadTask(billNo: string, mode: "refresh" | "discard") {
  if (!canRead.value) return false;
  const edits = editSeq;
  retryPreview.value = false;
  const epoch = ++accessEpoch;
  cancelLifecycleAction();
  if (!await loadPreview(billNo,mode) || edits !== editSeq || !accessStillCurrent(epoch)) return false;
  hasError.value = false;
  message.value = "";
  versionConflict.value = false;
  emit("clearDirty");
  return form.billNo===billNo;
}

function reloadConflict() {
  if (!versionConflict.value || saving.value || pushing.value || reading.value) return false;
  return reloadTask(form.billNo,"discard");
}

async function pushDownMaterialIssue() {
  const requestEpoch = accessEpoch;
  if (!canPushDown.value) {
    return;
  }
  if (pushing.value) return;
  pushing.value = true;
  const result = await pushDownProductionTaskMaterialIssue(form.billNo, {expectedVersion: expectedVersion.value, parentLineId:selected.value?.parentLineId}).finally(() => { pushing.value = false; });
  if (!accessStillCurrent(requestEpoch, "read")) return;
  versionConflict.value = Boolean(result.versionConflict);
  if (!result.ok) {
    applyError(result.message || "生产任务单下推生产领料单失败。");
    return;
  }
  if (result.data?.sourceVersion!=null) expectedVersion.value=String(result.data.sourceVersion);
  const billNo = String(result.data?.billNo ?? "");
  hasError.value = false;
  message.value = billNo ? `已下推生成生产领料单草稿 ${billNo}` : "已下推生成生产领料单草稿。";
  if (billNo && hasDocumentPermission(session.hasPermission, "materialIssue", "read")) {
    emit("requestOpenDocument", { type: "materialIssue", billNo, createdDraft: true });
  }
}

function lifecycleActionAllowed(action: LifecycleDocumentAction) {
  if (action === "void") return canVoid.value;
  if (action === "close") return canClose.value;
  if (action === "unclose") return canUnclose.value;
  if (action === "freeze") return canFreeze.value;
  if (action === "unfreeze") return canUnfreeze.value;
  return false;
}

function openLifecycleAction(action: LifecycleDocumentAction) {
  if (!lifecycleActionAllowed(action)) return;
  hasError.value = false;
  pendingLifecycleAction.value = action;
  if (action === "close" && taskHead.shortOutput) {
    message.value = "良品数不足任务数量，请填写短关原因。";
    lifecycleReason.value = "";
  } else lifecycleReason.value = defaultLifecycleReason(action);
  voidUsername.value = "";
  voidPassword.value = "";
}

function cancelLifecycleAction() {
  pendingLifecycleAction.value = null;
  lifecycleReason.value = "";
  voidUsername.value = "";
  voidPassword.value = "";
}

async function confirmLifecycleAction() {
  if (saving.value) return;
  const action = pendingLifecycleAction.value;
  if (!action || !lifecycleActionAllowed(action)) {
    cancelLifecycleAction();
    return;
  }
  const requestEpoch = accessEpoch;
  const reason = cleanProductionReason(lifecycleReason.value);
  if (!reason || reason.length > 1000) { applyError("请填写操作原因，最多1000字。"); return; }
  saving.value = true;
  try {
    const result = action === "void"
      ? await voidProductionTask(form.billNo, { reason, username: voidUsername.value.trim(), password: voidPassword.value }, expectedVersion.value)
      : await lifecycleProductionTask(form.billNo, action, reason, expectedVersion.value);
    if (!accessStillCurrent(requestEpoch, action === "void" ? "delete" : "audit")) return;
    versionConflict.value = Boolean(result.versionConflict);
      if (!result.ok) {
      applyError(result.message);
      return;
    }
    applyLifecycleResult(result.data);
    hasError.value = false;
    message.value = lifecycleSuccessMessage(action);
    cancelLifecycleAction();
    versionConflict.value = false;
    emit("clearDirty");
  } finally {
    saving.value = false;
  }
}

function applyActionResult(result: { ok: boolean; versionConflict?: boolean; message: string; data?: Record<string, unknown> }, okMessage: string) {
  versionConflict.value = Boolean(result.versionConflict);
  if (!result.ok) {
    applyError(result.message);
    return;
  }
  applyLifecycleResult(result.data);
  hasError.value = false;
  message.value = okMessage;
  versionConflict.value = false;
  emit("clearDirty");
}

function clearPreview() {
  Object.assign(productInfo, {
    bomId: "", bomRevision: "", currentProductName: "", currentWarehouseName: "", warehouseName: "",
    productCode: "", productId: "",
    productName: "",
    spec: "",
    unit: "",
    warehouseCode: "",
    taskQty: "",
    remainingQty: "",
    bomCode: "",
    bomVersionNo: "",
    productLineRemark: ""
  });
  Object.assign(taskHead, {
    goodQty: "", scrapQty: "", processedQty: "", reportableRemaining: "",
    pendingReplenishQty: "", sourceScrapCompletionBillNo: undefined,
    ownerName: "", auditorName: "",
    id: "",
    billNo: "",
    sourceOrderNo: "",
    planNo: "",
    planLineNo: "",
    billDate: "",
    department: "",
    status: "",
    closeStatus: "",
    frozenStatus: "",
    sourceKind: "",
    shortOutput: false,
    sourceLevel: 0,
    parentTaskNo: "",
    rootTaskNo: "",
    bomPath: "",
    quantityChangeBlocked: false,
    quantityChangeBlockers: []
  });
  materialLines.value = [];
}

function applyLifecycleResult(data: Record<string, unknown> | undefined) {
  if (data?.version != null) expectedVersion.value = String(data.version);
  form.status = normalizeStatus(data?.status ?? taskHead.status ?? form.status);
  form.closeStatus = String(data?.closeStatus ?? taskHead.closeStatus ?? form.closeStatus ?? "OPEN");
  form.frozenStatus = String(data?.frozenStatus ?? taskHead.frozenStatus ?? form.frozenStatus ?? "NORMAL");
}

function applyError(text: string) {
  hasError.value = true;
  message.value = text;
}

function materialCellText(line: MaterialIssuePreviewLine, { key }: TableCoreColumn) {
  if ((key === "netUnissued" || key === "lossShortage") && line.issueStrategy === "COMMON") return "—";
  if (key === "issueStrategy") {
    const policy = resolveIssuePolicy(line.issueStrategy, line.issueMethod);
    return policy === "COMMON" ? "公用辅料" : policy === "ISSUE" ? "实领" : "历史领料方式待确认";
  }
  if (isStockColumn(key)) return stocks.text(line, key);
  const value = (line as Record<string, unknown>)[key];
  if (isNumberColumn(key)) {
    return formatQty(value);
  }
  return String(value ?? "");
}

function isNumberColumn(key: string) {
  return isStockColumn(key) || ["qty", "remainingQty", "netWeight", "grossWeight"].includes(key);
}

function formatQty(value: unknown) {
  return formatNumber(String(value ?? "0"), "quantity", false);
}

function defaultLifecycleReason(action: LifecycleDocumentAction) {
  const labels: Record<LifecycleDocumentAction, string> = {
    close: "整单业务结束，剩余不再执行",
    unclose: "恢复生产任务继续执行",
    freeze: "临时暂停生产任务执行",
    unfreeze: "恢复生产任务执行",
    void: "录入错误，撤销无效生产任务草稿"
  };
  return labels[action];
}

function lifecycleSuccessMessage(action: LifecycleDocumentAction) {
  const labels: Record<LifecycleDocumentAction, string> = {
    close: "生产任务单已关闭",
    unclose: "生产任务单已反关闭",
    freeze: "生产任务单已冻结",
    unfreeze: "生产任务单已解冻",
    void: "生产任务单已作废"
  };
  return labels[action];
}

function backendStatusLabel(status: string | undefined, closeStatus = "OPEN", frozenStatus = "NORMAL") {
  if (status === "VOID") return "已作废";
  if (status === "AUDITED") {
    if (closeStatus === "CLOSED") return "已关闭";
    if (frozenStatus === "FROZEN") return "已冻结";
    return "已审核";
  }
  return "草稿";
}

function normalizeStatus(value: unknown) {
  const status = String(value ?? "DRAFT");
  return status === "VOIDED" ? "VOID" : status;
}

function normalizedOptionalInt(value: unknown) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
}

function zeroReasonTestId(lineNo: number) {
  return `production-task-zero-reason-${lineNo}`;
}

function downstreamTypeLabel(type: OpenableDocumentType) {
  return type;
}

function emptyImpact(_doc: DownstreamDocumentRef) {
  return "";
}

function downstreamDocTestId(index: number) {
  return `production-task-downstream-doc-${index + 1}`;
}

function entryPasteCandidateTestId(lineIndex: number, code: string) {
  return `production-task-entry-paste-candidate-${lineIndex + 1}-${code}`;
}

function isEntryPasteCandidateActive(_conflict: EntryPasteConflict, _candidateIndex: number) {
  return false;
}

function noop() {}

function materialRowAttrs(_line: MaterialIssuePreviewLine, index: number) {
  return { "data-testid": `production-task-material-row-${index + 1}` };
}


defineExpose({ startNew, loadByBillNo, selectParent });
</script>

<style scoped>
.task-remark { grid-column:1 / -1; }
.task-remark textarea { resize:both; max-width:100%; min-height:28px; }
.task-stats {
  display: flex;
  gap: 6px;
  grid-column: 1 / -1;
  min-width: 0;
  align-items: center;
  overflow-x: auto;
  white-space: nowrap;
  font-size: 12px;
}
.task-stats span { padding: 3px 6px; background: #eff5fc; border-radius: 4px; }
.production-task-form {
  min-width: 0;
  overflow: auto;
}

.production-task-material-heading {
  margin: 0 auto 0 0;
  font-size: var(--erp-font-size-md);
}

:deep(.production-task-material-table) {
  min-height: 156px;
}

.production-task-head-fields,
.production-task-product-fields {
  grid-template-columns: repeat(4, minmax(160px, 1fr));
}

.production-task-empty {
  color: #687385;
  font-size: 12px;
  height: 42px;
  padding: 0 12px;
  text-align: center;
}

.production-task-quantity-note {
  overflow-wrap: anywhere;
}

.production-task-quantity-blockers {
  margin: 0;
  padding-left: 18px;
}
</style>
