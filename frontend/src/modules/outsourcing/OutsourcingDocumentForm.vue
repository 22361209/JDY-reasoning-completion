<template>
  <ActionConfirm ref="actionConfirm" />
  <StandardDocument @printed="form.printCount=Math.max(form.printCount??0,$event)"
    :confirmation-context="() => form.billNo"
    v-if="canRead"
    :can-create="canCreate && !submitting"
    :title="title"
    subtitle=""
    :show-subtitle="false"
    :status-label="statusLabel"
    status-class="form"
    :locked="false"
    :dirty="dirty"
    :message="message"
    :can-save="canSave"
    :can-audit="canAudit && !submitting"
    :can-reverse="canReverse && !submitting"
    :can-void="canVoid && !submitting"
    :can-delete="canVoid && !submitting && kind==='workOrder'" @delete-document="removeDraft"
    :can-output="canRead && !!form.billNo && ['DRAFT','AUDITED'].includes(rawStatus)"
    :print-target="{type:printTypes[kind],billNo:form.billNo,version:String(version ?? '')+':'+rawStatus}"
    :show-reverse="hasAction('reverse')"
    :show-audit="hasAction('audit')"
    :show-save="canCreate"
    :show-create="canCreate"
    :show-red-reverse="false"
    :show-void="canVoid"
    settlement
    :show-close="kind === 'workOrder' && hasAction('audit') && rawStatus === 'AUDITED' && !form.closed"
    :show-unclose="kind === 'workOrder' && hasAction('audit') && rawStatus === 'AUDITED' && form.closed"
    :can-close="!submitting" :can-unclose="!submitting"
    @close-document="orderAction('close')" @unclose-document="orderAction('reopen')"
    :show-freeze="false"
    :show-unfreeze="false"
    :show-delete="kind==='workOrder' && hasAction('delete')"
    :show-export="false"
    :show-print="true"
    :show-source-select="canCreate && kind !== 'workOrder'"
    :can-source-select="canSourceSelect && !submitting"
    source-select-label="选源单"
    :source-select-test-id="`${testPrefix}-source-select`"
    :show-push-down="canCreate && showPrimaryPush"
    :can-push-down="canPrimaryPush && !submitting"
    :push-down-label="primaryPushLabel"
    :push-down-test-id="`${testPrefix}-primary-push`"
    :show-extra-action="canCreate && showSecondaryPush"
    :can-extra-action="canSecondaryPush && !submitting"
    :extra-action-label="secondaryPushLabel"
    :extra-action-test-id="`${testPrefix}-secondary-push`"
    :data-testid="`${testPrefix}-form`"
    @create="startNew"
    :save-for-new="save"
    @save="save"
    @audit="audit"
    @reverse="reverse"
    @void-document="voidDraft"
    @source-select="openSourcePicker"
    @push-down="primaryPush"
    @extra-action="secondaryPush"
  >
    <template #retry>
      <button class="detail-retry" v-if="intent?.billNo" :disabled="submitting" @click="retryDetail">重试加载详情 {{ intent.billNo }}</button>
    </template>
    <template v-if="kind === 'workOrder'" #joint>
        <button class="joint-issue" type="button" :disabled="submitting" v-if="canAudit && canCreate && form.mode === 'VENDOR_POOL'" @click="orderAction('audit-and-issue')">审核并一键发料</button>
    </template>
    <div class="form-layout outsourcing-document-form" :inert="submitting" :aria-busy="submitting">
      <section class="form-head-fields outsourcing-head-fields ordered-doc-head" :class="{ 'compact-fields': fieldsCollapsed }">
        <FieldCollapse v-model="fieldsCollapsed" />
        <label>
          单据编号
          <input v-model.trim="form.billNo" :data-testid="`${testPrefix}-bill-no`" readonly placeholder="保存后自动生成" />
          <BillNumberCopy :bill-no="form.billNo" />
        </label>
        <label>
          单据日期
          <BillDate :minimum="session.minimumDate.value" :original="form.originalDate" :today="session.accountToday.value" v-model="form.billDate"  :disabled="kind==='workOrder' ? !canEdit : !batchEditable" @input="markDirty" :data-testid="`${testPrefix}-bill-date`" />
        </label>
        <label>
          供应商编码
          <span class="master-selector">
            <input v-model.trim="form.supplierCode" :disabled="!canEdit || kind !== 'workOrder'" :data-testid="`${testPrefix}-supplier-code`"
              :placeholder="kind === 'workOrder' ? '选择供应商' : '随源单带入'" @input="supplierRead.cancel();form.supplierName='';markDirty()" @change="resolveSupplier" @keydown.f7.prevent="openLookup('supplier')" />
            <button v-if="canSourceSelect || (kind === 'workOrder' && canEdit)" type="button" class="master-selector__open"
              :aria-label="canSourceSelect ? '从源单选择供应商' : '选择供应商'" @click="openLookup('supplier')">…</button>
          </span>
        </label>
        <label>供应商名称<output class="supplier-full-name" :data-testid="`${testPrefix}-supplier-name`" :title="form.supplierName">{{ form.supplierName }}</output></label>
        <DocumentFacts :bill-no="form.billNo" :maker="form.createdByName" :count="form.printCount" />
        <label>
          {{ sourceLabel }}
          <input :disabled="!canEdit || kind !== 'workOrder'" v-model.trim="form.sourceBillNo" :data-testid="`${testPrefix}-source-bill-no`" :placeholder="sourcePlaceholder" @input="markDirty" />
        </label>
        <label v-if="kind === 'workOrder' || (kind === 'receipt' && form.billNo)" class="supply-method">供料方式
          <select v-model="form.mode" :disabled="!canEdit" @change="recalculate">
            <option value="VENDOR_POOL">核销外协已发毛坯</option>
            <option value="BACKFLUSH_WAREHOUSE">入库直扣本厂毛坯</option>
            <option value="VENDOR_SUPPLIED">外协自带料</option>
          </select>
        </label>
        <label data-field="remark">
          单据备注
          <textarea rows="1" v-model.trim="form.remark" :disabled="!canEdit || (kind !== 'workOrder' && !batchEditable)" :data-testid="`${testPrefix}-remark`" @input="markDirty" />
        </label>
      </section>
      <div v-if="kind === 'workOrder' && (form.closed || rawStatus === 'AUDITED')" class="pool-actions">
        <strong v-if="form.closed">已结案</strong>
        <span v-if="rawStatus === 'AUDITED'">计划量 {{ lines[0]?.qty }}　累计已入 {{ form.received }}　未入余量 {{ remainingQty }}</span>
        <strong v-if="rawStatus === 'AUDITED' && pushState.hint" :title="pushState.hint">已足额入库</strong>
      </div>
      <strong v-if="form.over" style="background:#fff2bf;color:#865300;padding:6px">超计划补发，请核对实发数量</strong>

      <section v-if="kind === 'receipt' && (rawStatus === 'AUDITED' || (rawStatus === 'DRAFT' && form.mode !== 'VENDOR_SUPPLIED' && form.consumptions.length))">
        <b v-if="form.mode === 'VENDOR_SUPPLIED'">本单不扣减自有毛坯库存</b>
        <template v-else>
          <b>{{ rawStatus === 'AUDITED' ? '毛坯核销 / 倒冲明细' : '实际耗用录入' }}</b>
          <span v-if="form.recalc">　保存后按本次数量重算明细</span>
          <div class="pool-actions" v-for="item in form.consumptions" :key="item.lineNo">
            {{ item.productCode }} {{ item.productName }}　理论耗用 {{ item.theoreticalQty }}
            <label>实际耗用 <input type="text" inputmode="decimal" :disabled="!canEdit" v-model="item.actualQty" @input="item.manualActual=true; markDirty()" /></label>
            <select v-if="form.mode === 'BACKFLUSH_WAREHOUSE'" :disabled="!canEdit" v-model="item.warehouseId" @focus="ensureWarehouses" @change="markDirty">
              <option disabled v-if="item.warehouseId && !warehouses.some(w=>w.id===item.warehouseId)" :value="item.warehouseId">{{ item.warehouseCode || '原仓库不可用' }}</option>
              <option v-for="w in warehouses" :key="w.id" :value="w.id">{{ w.name }}</option>
            </select>
          </div>
        </template>
      </section>

      <span v-if="kind !== 'workOrder' && rawStatus === 'AUDITED' && pushState.hint" role="status" :title="pushState.hint">已全部处置</span>
      <TableCore fill-column="productName" kind="entry" fill-last :test-id="`${testPrefix}-lines`" frame-class="entry-table"
        :filter-value="(row, column) => isStockColumn(column.key) ? stocks?.text(row, column.key) : row[column.key]"
        :row-attrs="() => ({'data-entry-kind':kind, 'data-testid':testPrefix+'-entry-row'})" table-class="entry-native-table" :columns="lineColumns" :rows="lines">
        <template #cell="{ row: line, column, rowIndex }">
          <template v-if="column.key === 'rowNo'">
            <EntryRowActions v-if="kind === 'workOrder' && canEdit" :index="rowIndex"
              can-add can-remove add-label="选入母件（加工单仅一个母件）" remove-label="清空本行母件"
              @add="productInput?.focus()" @remove="clearParentLine" />
            <EntryRowActions v-else :index="rowIndex"
              :can-remove="kind === 'issue' && batchEditable && lines.length > 1"
              @remove="removeIssueLine(rowIndex)" />
          </template>
          <span v-else-if="isStockColumn(column.key)" class="entry-cell-value number-text">{{ stocks?.text(line, column.key) }}</span>
          <span v-else-if="column.key === 'productCode' && kind === 'workOrder' && canEdit" class="master-selector in-cell">
            <input ref="productInput" v-model.trim="line.productCode" data-testid="outsourcing-product-code" aria-label="母件物料编码" placeholder="输入编码或名称"
              @focus="searchMasterOptions('product', line.productCode, 'parent-product')"
              @input="handleMasterInput('product', line.productCode, 'parent-product')"
              @blur="closeSuggestions" @keydown="handleSelectorKeydown($event, 'parent-product')" />
            <button type="button" class="master-selector__open" aria-label="选择母件物料" @click="openLookup('product')">…</button>
            <span v-if="activeSelector && selectorOptions.length" class="master-selector__menu master-selector__menu--product">
              <button v-for="(option, index) in selectorOptions" :key="option.code" type="button"
                :class="{ active: index === selectorCursorIndex }" @mousedown.prevent="selectLineProduct(option)">
                {{ option.code }} {{ option.name }} {{ option.spec }}
              </button>
            </span>
          </span>
          <span v-else-if="canSourceSelect && ['productCode', 'warehouseCode'].includes(column.key)" class="master-selector in-cell">
            <span class="source-value">{{ column.key === 'productCode' ? line.productCode : line.warehouseCode }}</span>
            <button class="master-selector__open" type="button" :aria-label="column.key === 'productCode' ? '从源单选择物料' : '从源单选择仓库'"
              @click="openSourcePicker">…</button>
          </span>
          <span v-else-if="column.key === 'warehouseCode' && batchEditable" class="master-selector in-cell">
            <select :data-testid="testPrefix+'-warehouse-' + line.lineNo" v-model="line.warehouseId" @focus="ensureWarehouses" @change="changeLineWarehouse(line)" aria-label="仓库">
              <option disabled v-if="line.warehouseId && !warehouses.some(w=>w.id===line.warehouseId)" :value="line.warehouseId">{{ line.warehouseCode || '原仓库不可用' }}</option>
              <option v-for="w in warehouses" :key="w.id" :value="w.id">{{ w.name }}</option>
            </select>
            <button class="master-selector__open" type="button" aria-label="选择仓库" @click="openLookup('warehouse', line)">…</button>
          </span>
          <input v-else-if="column.key === 'qty' && canEdit && (kind !== 'issue' || batchEditable)" v-model="line.qty"
            type="text" inputmode="decimal" :data-testid="testPrefix+'-qty-' + line.lineNo" aria-label="数量" @input="recalculate" />
          <BillDate v-else-if="column.key === 'planDeliveryDate' && canEdit" v-model="line.planDeliveryDate"
            :data-testid="testPrefix+'-date-' + (line.lineNo ?? rowIndex + 1)" aria-label="计划交货日期" @input="markDirty" />
          <span v-else class="entry-cell-value">
            <span v-if="column.key === 'productName' && flag(urgentLine(line.lineNo))" class="urgent-flag">
              <ControlIcon v-if="urgentLine(line.lineNo)?.urgentPriority" name="urgent" />{{ flag(urgentLine(line.lineNo)) }}
            </span>
            {{ line[column.key as keyof EntryLine] }}
          </span>
        </template>
        <template #footer="{ columns, cellStyle }">
        <EntryQuantityTotals :columns="columns" :cell-style="cellStyle" :rows="lines" :fields="['qty']" />
      </template>
    </TableCore>

      <span v-if="kind==='workOrder' && form.recalc">子件需求保存后重算</span>
      <section v-if="kind === 'workOrder' && !form.recalc && form.mode!=='VENDOR_SUPPLIED' && componentLines.length" class="component-demand-panel" data-testid="outsourcing-component-demand">
        <div class="component-demand-title">
          <strong>子件需求明细</strong>
        </div>
        <TableCore fill-last
          kind="entry"
          test-id="outsourcing-component-demand-table"
          :row-attrs="()=>({ 'data-entry-kind': 'outsourcing-component', 'data-testid': 'outsourcing-component-entry-row' })"
          frame-class="entry-table component-demand-table"
          table-class="entry-native-table"
          :columns="componentDemandColumns"
          :rows="componentLines"
          :cell-title="componentDemandCellTitle"
          :filter-value="componentDemandCellTitle"
        >
          <template #cell="{ row: component, column }">
            <span class="entry-cell-value" :class="{ 'entry-cell-value--number': isComponentDemandNumberColumn(column.key) }">
              {{ componentDemandValue(component, column.key) }}
            </span>
          </template>
        </TableCore>
      </section>

      <MasterSelectorDialog v-if="lookup" open product-selection="subcontract" :type="lookup.type" :label="lookup.label"
        :title="'选择' + lookup.label" keyword="" :options="lookup.type === 'batchWarehouse' ? warehouses : undefined"
        :options-loading="lookup.type === 'batchWarehouse' && warehouseLoading"
        :options-message="lookup.type === 'batchWarehouse' ? warehouseMessage : ''"
        @close="closeLookup" @select="applyLookup" />
      <SourceSelectorDialog
        :picker="sourceSelector"
        :open="sourcePickerOpen"
        :test-prefix="testPrefix"
        title="选择源单"
        :description="kind==='issue' ? '已审核未结案加工单，零余量仍可补发。' : '仅显示已审核且有剩余可下推数量的单据。'"
        v-model:keyword="sourceSelectorKeyword"
        search-placeholder="搜索单据编号、供应商、物料"
        :loading="sourceSelectorLoading"
        :rows="sourceSelectorRows"
        :columns="sourceSelectorColumns"
        :selected="sourceSelectorSelected"
        :count-label="selectedSourceCountLabel"
        :summary-items="sourceSelectorSummaryItems"
        :message="sourceSelectorMessage"
        :row-key="sourceSelectorRowKey"
        :format-cell="formatSourceSelectorCell"
        :show-select-all="false"
        :show-column-settings="true"
        empty-text="暂无可选源单"
        @query-change="sourceSelector.load"
        @toggle="sourceSelector.toggleRow"
        @close="closeSourcePicker"
        @confirm="confirmSourcePicker"
      />
    </div>
  </StandardDocument>
</template>

<script setup lang="ts">
import { stockColumns, isStockColumn, stockTarget, useLineStockPreview } from "../documents/useLineStockPreview";
import DocumentFacts from "../../components/DocumentFacts.vue";
import { backdateMessage, dateAllowed } from "../../app/documentHeader";
import FieldCollapse from "../../components/FieldCollapse.vue";
import ActionConfirm from "../../components/ActionConfirm.vue";
import ControlIcon from "../../components/ui/ControlIcon.vue";
import MasterSelectorDialog from "../../components/MasterSelectorDialog.vue";
import BillDate from "../../components/BillDate.vue";
import EntryRowActions from "../../components/EntryRowActions.vue";
import { clientUuid } from "../../services/clientUuid.ts";
import {inject as injectCo} from "vue";
import {collaborationKey,flag} from "../collaboration/collaboration";
const co=injectCo(collaborationKey,null);
import { pendingIssue } from "../workspace/lineHints";
import { fetchMasterCandidates, fetchProductCandidates } from "../../services/masterCandidateApi";
import { cancelSearch, createCandidateRead, masterSearch } from "../entry/useMasterTypeahead";
import { readScope } from "../../services/readScope";
import { useTabStore } from "../../stores/tabs";
import { rememberForm } from "../workspace/tabState";

import BillNumberCopy from "../../components/BillNumberCopy.vue";
import { provide, onMounted, onBeforeUnmount, watch, computed, reactive, ref } from "vue";
type EntryLine = Omit<BaseEntryLine,"qty"> & {qty:string|number; sourceBalance?:string};
import type { EntryLine as BaseEntryLine, MasterOption } from "../../components/EntryTable.vue";
import SourceSelectorDialog, { type SourceSelectorColumn } from "../../components/SourceSelectorDialog.vue";
import StandardDocument from "../../components/StandardDocument.vue";
import EntryQuantityTotals from "../../components/EntryQuantityTotals.vue";
import TableCore, { type TableCoreColumn } from "../../components/table/TableCore.vue";
import { pushAvailability, quantityTotal } from "./outsourcingQuantities";
import { addAllocation, useSourceSelectorLifecycle } from "../../app/sourceSelectorLifecycle";
import { fetchListRows } from "../../services/listApi";
import {
  postJson, auditOutsourcingIssue,
  auditOutsourcingReceipt,
  auditOutsourcingReturn,
  auditOutsourcingScrap,
  auditOutsourcingWorkOrder,
  fetchOutsourcingIssue,
  fetchOutsourcingReceipt,
  fetchOutsourcingReturn,
  fetchOutsourcingScrap,
  fetchOutsourcingWorkOrder,
  pushOutsourcingIssue,
  pushOutsourcingReceipt,
  pushOutsourcingReturn,
  pushOutsourcingScrap,
  reverseOutsourcingIssue,
  reverseOutsourcingReceipt,
  reverseOutsourcingReturn,
  reverseOutsourcingScrap,
  reverseOutsourcingWorkOrder,
  canVoidDraft, validQuantity, voidOutsourcingDraft, deleteWorkOrder,
  saveOutsourcingWorkOrder
} from "../../services/outsourcingApi";
import { fetchSourceSelectorRows } from "../../services/sourceSelectorListApi";

import { hasDocumentPermission, type DocumentPermissionAction } from "../../app/documentPermissions";
import { useSessionStore } from "../../stores/session";

type OutsourcingKind = "workOrder" | "issue" | "receipt" | "return" | "scrap";
interface ComponentDemandLine {
  lineNo: number;
  productCode: string;
  productName: string;
  spec: string;
  unit: string;
  warehouseCode: string;
  unitQty: string;
  qty: string;
  issuedQty: string;
}

interface SourceOption {
  version?: string;
  sourceQty?: string;
  currencyCode?: string;
  billNo: string;
  sourceBillNo?: string;
  sourceLineNo?: number;
  supplierCode: string;
  supplierName: string;
  productCode: string;
  productName: string;
  spec: string;
  unit: string;
  warehouseCode: string;
  remainingQty: string;
  lineRemark: string;
}

const actionConfirm = ref<InstanceType<typeof ActionConfirm>>();
const props = defineProps<{
  title: string;
  dirty: boolean;
  kind: OutsourcingKind;
}>();

const emit = defineEmits<{
  markDirty: [];
  clearDirty: [];
}>();

const session = useSessionStore();
const fieldsCollapsed = ref(false);
const active = ref(true);
const documentType = computed(() => {
  switch (props.kind) {
    case "workOrder": return "outsourcingWorkOrder";
    case "issue": return "outsourcingIssue";
    case "receipt": return "outsourcingIn";
    case "return": return "outsourcingReturn";
    case "scrap": return "outsourcingScrap";
    default: return "";
  }
});
const canRead = computed(() => hasAction("read"));
const canCreate = computed(() => hasAction("create"));
const intent=ref<{key:ReturnType<typeof clientUuid>;source:string;kind:string;billNo?:string}>();
let accessEpoch = 0;
const warehouseLoading = ref(false);
const warehouseMessage = ref("");
const warehouseRead = createCandidateRead(warehouseLoading);
const detailRead = readScope();
const sourceRead = readScope();
const supplierRead = readScope();
// Only the follow-up GET uses this signal. A dispatched write must still settle.
let receiptReads = new AbortController();
function advanceAccessEpoch() {
  actionConfirm.value?.cancel();
  receiptReads.abort();
  receiptReads = new AbortController();
  detailRead.cancel();
  sourceRead.cancel();
  warehouseRead.cancel();
  warehouseMessage.value = "";
  return ++accessEpoch;
}
let editRevision = 0;
const submitting = ref(false);

async function submitOnce(action: () => Promise<void>) {
  if (submitting.value) return;
  detailRead.cancel();
  sourceRead.cancel();
  submitting.value = true;
  editRevision++; // Invalidate any pending source preview before committing.
  try {
    await action();
  } finally {
    submitting.value = false;
  }
}
function hasAction(action: DocumentPermissionAction) {
  return active.value && hasDocumentPermission(session.hasPermission, documentType.value, action);
}
function accessStillCurrent(epoch: number, action: DocumentPermissionAction = "read") {
  return epoch === accessEpoch && hasAction(action);
}
watch(() => JSON.stringify([session.masterDataSessionKey.value, session.accountSetId.value || session.accountSetCode.value, [...new Set(session.permissionCodes.value.filter(code=>code.startsWith("production.document.")))].sort(), props.kind]), () => {
  intent.value=undefined;
  advanceAccessEpoch();
  editRevision++;
  invalidateLineTargets();
  warehouses.value = [];
  if (batch.value && canRead.value) void loadWarehouses();
  closeSourcePicker();
  if (canRead.value && !canCreate.value && props.dirty && !submitting.value && !ownerTab.pendingWrites && !ownerTab.settling) {
    emit("clearDirty");
    if (form.billNo) {
      void loadDocument(form.billNo);
    } else {
      lines.splice(0, lines.length, emptyLine());
      componentLines.splice(0, componentLines.length);
      message.value = "录入权限已撤销，已退出编辑状态。";
    }
  }
}, { flush: "sync" });
onBeforeUnmount(() => { active.value = false; advanceAccessEpoch(); invalidateLineTargets(); closeSourcePicker(); });

const printTypes = { workOrder:"outsourcing-work-order", issue:"outsourcing-material-issue",
  receipt:"outsourcing-receipt", return:"outsourcing-return", scrap:"outsourcing-scrap" };
const rawStatus = ref("DRAFT");
const statusLabel = computed(()=>backendStatusLabel(rawStatus.value));
function safeVersion(value:unknown) {
  if (typeof value!=="number" && (typeof value!=="string" || !/^\d+$/.test(value))) return undefined;
  return Number.isSafeInteger(Number(value)) && Number(value)>=0 ? Number(value) : undefined;
}
const message = ref("");
const validationAttempt = ref(0);
provide("document-validation", validationAttempt);
type Consumption = {
  lineNo:number; materialId:string; warehouseId:string|null; warehouseCode?:string;
  manualActual?:boolean; actualQty:string; theoreticalQty:string; productName:string; productCode:string;
};
const warehouses = ref<{id:string;code:string;name:string}[]>([]);
const form = reactive({
  mode: "VENDOR_POOL", closed: false, received: 0, over: false, recalc: false, consumptions: [] as Consumption[],
  billNo: "",
  sourceBillNo: "",
  createdByName:"",printCount:0,originalDate:"",supplierName:"",
  supplierCode: "",
  billDate: session.accountToday.value,
  remark: ""
});
const lines = reactive<(EntryLine & {warehouseId?: string})[]>([emptyLine()]);
const activeSelector = ref("");
const selectorOptions = ref<MasterOption[]>([]);
const selectorCursorIndex = ref(0);
let selectorRequestSeq = 0;
const version = ref<number>();
const remainingQty = ref<number|string>(0);
const canVoid = computed(() => canVoidDraft(hasAction("delete"), rawStatus.value, form.billNo, props.dirty, version.value));
const componentLines = reactive<ComponentDemandLine[]>([]);
const stocks = props.kind === "workOrder" || props.kind === "issue"
  ? useLineStockPreview(props.kind === "workOrder" ? "outsourcingWorkOrder" : "outsourcingIssue",
      () => canRead.value, () => [form.billNo, rawStatus.value, version.value],
      () => [
        ...lines.map(line => stockTarget(line)),
        ...(props.kind === "workOrder" && !form.recalc && form.mode !== "VENDOR_SUPPLIED"
          ? componentLines.map(line => stockTarget(line)) : [])
      ])
  : null;
const testPrefix = computed(() => `outsourcing-${props.kind}`);
const batch = computed(() => props.kind === "issue" || props.kind === "receipt");
const batchEditable = computed(() => batch.value && !!form.billNo && canEdit.value);
const canEdit = computed(() => !intent.value?.billNo && canCreate.value && rawStatus.value === "DRAFT" && (props.kind === "workOrder" || batch.value || !form.billNo));
const canSave = computed(() => canEdit.value && !submitting.value);
const canAudit = computed(() => hasAction("audit") && Boolean(form.billNo) && !props.dirty && rawStatus.value === "DRAFT");
const canReverse = computed(() => !form.closed && hasAction("reverse") && Boolean(form.billNo) && !props.dirty && rawStatus.value === "AUDITED");
const canSourceSelect = computed(() => !submitting.value && canEdit.value && props.kind !== "workOrder" && !form.billNo);
const showPrimaryPush = computed(() => props.kind === "workOrder" || props.kind === "receipt");
const pushState = computed(() => pushAvailability(props.kind, Number(remainingQty.value)));
const canPrimaryPush = computed(() => !intent.value?.billNo && !form.closed && (props.kind !== "workOrder" || form.mode === "VENDOR_POOL") && pushState.value.primary && canCreate.value && !props.dirty && rawStatus.value === "AUDITED" && Boolean(form.billNo.trim()));
const showSecondaryPush = computed(() => props.kind === "workOrder" || props.kind === "receipt");
const canSecondaryPush = computed(() => !intent.value?.billNo && !form.closed && pushState.value.secondary && canCreate.value && !props.dirty && rawStatus.value === "AUDITED" && Boolean(form.billNo.trim()));
const primaryPushLabel = computed(() => props.kind === "receipt" ? "下推退货" : "下推发料（支持分批）");
const secondaryPushLabel = computed(() => props.kind === "receipt" ? "下推报废" : "下推入库");
const sourceLabel = computed(() => {
  if (props.kind === "workOrder") {
    return "来源产品入库单";
  }
  return props.kind === "return" || props.kind === "scrap" ? "来源委外入库单" : "来源委外加工单";
});
const sourcePlaceholder = computed(() => {
  if (props.kind === "workOrder") {
    return "如 CPRK000001，可空";
  }
  return props.kind === "return" || props.kind === "scrap" ? "如 WWRK000001" : "如 WWJG000001";
});
// 保存和粘贴共用单母件约束。加号选入母件，移除后保留一行编辑位。
const productInput = ref<HTMLInputElement>();
function clearParentLine() {
  if (props.kind !== "workOrder" || !canEdit.value || submitting.value) return;
  invalidateLineTargets();
  lines.splice(0, lines.length, emptyLine());
  componentLines.splice(0);
  recalculate();
}
function removeIssueLine(index: number) {
  if (props.kind !== "issue" || !batchEditable.value || lines.length <= 1 || !lines[index]) return;
  lines.splice(index, 1);
  markDirty();
}
type LookupLine = typeof lines[number];
const lookup = ref<{ type: "supplier" | "product" | "batchWarehouse"; label: string; line: LookupLine }>();
function changeLineWarehouse(line: LookupLine) {
  line.warehouseCode = warehouses.value.find(w => w.id === line.warehouseId)?.code ?? "";
  markDirty();
}
function openLookup(field: "product" | "supplier" | "warehouse", line = lines[0]) {
  if (!canEdit.value || submitting.value || !line) return;
  if (canSourceSelect.value) return openSourcePicker();
  if (field === "warehouse" ? !batchEditable.value : props.kind !== "workOrder") return;
  invalidateLineTargets();
  if (field === "warehouse" && !warehouses.value.length) ensureWarehouses();
  const label = { product: "物料", supplier: "供应商", warehouse: "仓库" }[field];
  lookup.value = { type: field === "warehouse" ? "batchWarehouse" : field, label, line };
}
async function resolveSupplier() {
  const code=form.supplierCode.trim();
  if (!code || !canEdit.value || props.kind!=="workOrder") return;
  const epoch=accessEpoch;
  const result=await supplierRead.run(signal=>fetchMasterCandidates("supplier-master-selector", {
    keyword:"",page:1,pageSize:20,columnFilters:{code:{operator:"等于",value:code}}
  },signal));
  if (!result || !accessStillCurrent(epoch,"create") || code!==form.supplierCode || form.supplierName) return;
  const row=result.ok && result.data?.total===1 ? result.data.rows[0] : undefined;
  if (row && String(row.code).toUpperCase()===code.toUpperCase()) {
    form.supplierName=textValue(row.name);
  } else message.value="未匹配到有效供应商，请按 F7 选择。";
}
function applyLookup(option: MasterOption) {
  const target = lookup.value;
  lookup.value = undefined;
  if (!target || !lines.includes(target.line) || !canEdit.value || submitting.value) return;
  if (target.type === "batchWarehouse") {
    if (!batchEditable.value || !warehouses.value.some(w => w.id === option.id)) return;
    target.line.warehouseId = option.id;
    return changeLineWarehouse(target.line);
  } else {
    if (props.kind !== "workOrder" || !option.code) return;
    if (target.type === "product") return selectLineProduct(option);
    form.supplierCode = option.code;
    form.supplierName=option.name;
  }
  markDirty();
}
const lineColumns = computed<TableCoreColumn[]>(() => [
  { key: "rowNo", title: "序号", width: 48, minWidth: 48, fixed: "left", auxiliary: true, align: "center", resizable: false, configurable: false, headerClass: "entry-row-no-cell", cellClass: "entry-row-no-cell" },
  { key: "productCode", title: "物料编码", width: 126, configurable: props.kind !== "workOrder" },
  { key: "productName", title: "物料名称", width: 150 },
  { key: "spec", title: "规格型号", width: 146 },
  { key: "unit", title: "单位", width: 66 },
  { key: "warehouseCode", title: "仓库", width: 144 },
  ...(stocks ? stockColumns : []),
  ...(rawStatus.value!=="VOID" && lines.some(line=>line.sourceBalance) ? [{ key:"sourceBalance", title:props.kind==="issue" ? "来源待发" : props.kind==="receipt" && rawStatus.value==="DRAFT" ? "来源待入" : props.kind==="return" ? "来源可退" : props.kind==="scrap" ? "来源可核销" : "可退 / 可核销",width:118, align:"right" as const, cellClass:"entry-number-cell" }] : []),
  { key: "qty", title: props.kind === "issue" ? "本次实发" : "数量", width: 112, align: "right", headerClass: "entry-number-cell", cellClass: "entry-number-cell" },
  ...(props.kind === "workOrder" ? [{ key: "planDeliveryDate", title: "计划交货日期", width: 156 }] : [])
]);
const sourceSelectorColumns: SourceSelectorColumn[] = [
  { key: "selection", title: "", width: 48, visible: true, align: "center", configurable: false },
  { key: "billNo", title: "源单编号", width: 150, visible: true },
  { key: "supplierName", title: "供应商", width: 150, visible: true },
  { key: "productCode", title: "物料编码", width: 140, visible: true },
  { key: "productName", title: "物料名称", width: 160, visible: true },
  { key: "spec", title: "规格型号", width: 148, visible: true },
  { key: "remainingQty", title: "剩余数量", width: 100, visible: true, align: "right" },
  { key: "unit", title: "单位", width: 70, visible: true },
  { key: "lineRemark", title: "行备注", width: 160, visible: true }
];
const sourceSelector = useSourceSelectorLifecycle<SourceOption>({
  contextKey: () => JSON.stringify([props.kind, form.billNo, form.supplierCode, form.sourceBillNo]),
  rowKey: (row) => sourceSelectorRowKey(row),
  fetchRows: async (query) => {
    if (!canSourceSelect.value) return { ok: false, message: "当前角色无权选择来源。", data: [] };
    const requestEpoch = accessEpoch;
    const result = await fetchSourceSelectorRows({
      listKey: sourceSelectorListKey(),
      keyword: query.keyword, terms: query.terms,
      columnFilters: query.columnFilters
    });
    if (!accessStillCurrent(requestEpoch, "create")) return { ok: false, message: "权限或上下文已变化。", data: [] };
    return {
      ok: result.ok,
      message: result.message || "可选源单加载失败。",
      data: result.rows.map(sourceFromRow)
    };
  },
  quantityField: "remainingQty",
  quantityLabel: "剩余数量合计",
  selectedQuantityLabel: "已选数量",
  emptyMessage: "当前过滤条件下暂无可选源单。",
  loadErrorMessage: "可选源单加载失败。",
  formatQty: String,
  formatQuantityTotal: quantityTotal,
  allocatedQty: allocatedSourceQty,
  selectionMode: "single",
  countLabel: (count) => `已选中 ${count} 条`
});
const sourcePickerOpen = sourceSelector.open;
const sourceSelectorKeyword = sourceSelector.keyword;
const sourceSelectorLoading = sourceSelector.loading;
const sourceSelectorMessage = sourceSelector.message;
const sourceSelectorRows = sourceSelector.rows;
const sourceSelectorSelected = sourceSelector.selected;
const selectedSourceCountLabel = sourceSelector.countLabel;
const sourceSelectorSummaryItems = sourceSelector.summaryItems;
const componentDemandColumns: TableCoreColumn[] = [
  { key: "lineNo", title: "序号", width: 48, minWidth: 48, align: "center", fixed: "left", auxiliary: true, headerClass: "entry-row-no-cell entry-frozen-cell", cellClass: "entry-row-no-cell entry-frozen-cell" },
  { key: "productCode", title: "子件物料编码", width: 150, minWidth: 96 },
  { key: "productName", title: "子件物料名称", width: 160, minWidth: 96 },
  { key: "spec", title: "规格型号", width: 140, minWidth: 96 },
  { key: "warehouseCode", title: "发料仓库", width: 112, minWidth: 84 },
  ...stockColumns,
  { key: "unit", title: "单位", width: 80, minWidth: 64 },
  { key: "unitQty", title: "单位用量", width: 112, minWidth: 84, align: "right", headerClass: "entry-number-cell", cellClass: "entry-number-cell" },
  { key: "qty", title: "需求数量", width: 112, minWidth: 84, align: "right", headerClass: "entry-number-cell", cellClass: "entry-number-cell" },
  { key: "issuedQty", title: "已发料数量", width: 124, minWidth: 84, align: "right", headerClass: "entry-number-cell", cellClass: "entry-number-cell" }
];

function componentDemandCellTitle(component: ComponentDemandLine, column: TableCoreColumn) {
  return componentDemandValue(component, column.key);
}

function componentDemandValue(component: ComponentDemandLine, key: string) {
  if (isStockColumn(key)) return stocks?.text(component, key) ?? "";
  return String(component[key as keyof ComponentDemandLine] ?? "");
}

function isComponentDemandNumberColumn(key: string) {
  return isStockColumn(key) || ["unitQty", "qty", "issuedQty"].includes(key);
}

function markDirty() {
  if (!canEdit.value) return;
  editRevision++;
  message.value = "";
  emit("markDirty");
}

function startNew() {
  if (!canCreate.value) return;
  intent.value=undefined;
  advanceAccessEpoch();
  editRevision++;
  invalidateLineTargets();
  Object.assign(form,{mode:"VENDOR_POOL",closed:false,received:0,over:false,recalc:false,consumptions:[]});
  version.value = undefined;
  remainingQty.value = 0;
  form.billNo = "";
  form.sourceBillNo = "";
  form.supplierCode = "";
  form.billDate = session.accountToday.value;
  form.originalDate=""; form.supplierName="";
  form.remark = "";
  lines.splice(0, lines.length, emptyLine());
  componentLines.splice(0, componentLines.length);
  rawStatus.value = "DRAFT";
  message.value = "";
  closeSourcePicker();
  emit("clearDirty");
}

async function loadDocument(billNo: string) {
  if (!canRead.value) return false;
  const revision = ++editRevision;
  intent.value=undefined;
  const requestEpoch = advanceAccessEpoch();
  invalidateLineTargets(); closeSourcePicker();
  const result = await detailRead.run(signal => fetchDetailByKind(billNo,signal));
  if (revision !== editRevision || !accessStillCurrent(requestEpoch)) return false;
  if (!result) { message.value = "详情读取超时，请重新打开单据"; return false; }
  if (result.data && result.data.billNo !== billNo) return false;
  if (!result.ok || !result.data || !Array.isArray(result.data.lines) || !result.data.lines.length) {
    message.value = result.message || "委外单据详情加载失败。";
    return false;
  }
  applyDetail(result.data);
  message.value = "";
  emit("clearDirty");
  return form.billNo===billNo;
}

function applyDetail(data: Record<string, unknown>) {
  invalidateLineTargets();
  version.value = safeVersion(data.version);
  form.billNo = textValue(data.billNo);
  form.sourceBillNo = textValue(data.sourceBillNo);
  form.supplierCode = textValue(data.supplierCode);
  form.originalDate=form.billDate=textValue(data.billDate) || session.accountToday.value;
  form.printCount=Number(data.printCount ?? 0);
  form.createdByName=textValue(data.createdByName);
  form.supplierName=textValue(data.supplierName);
  form.remark = textValue(data.remark);
  rawStatus.value = textValue(data.status) || "DRAFT";
  const detailLines = Array.isArray(data.lines) ? data.lines : [];
  form.mode = String(data.supplyMode || "VENDOR_POOL");
  form.closed = data.closeStatus === "CLOSED";
  form.over = !!data.overIssued;
  form.received = Number(detailLines[0]?.receivedQty || 0);
  form.recalc = false;
  form.consumptions = Array.isArray(data.consumptions) ? data.consumptions.map(c=>({
    lineNo:c.lineNo, materialId:c.materialId, warehouseId:c.warehouseId, warehouseCode:c.warehouseCode,
    productName:c.productName, productCode:c.productCode, manualActual:c.manualActual,
    actualQty:textValue(c.actualQty), theoreticalQty:textValue(c.theoreticalQty)
  })) : [];
  if (props.kind === "issue" || props.kind === "receipt") void loadWarehouses();
  remainingQty.value = detailLines[0]?.remainingQty ?? 0;
  lines.splice(0, lines.length, ...detailLines.map(lineFromDetail));
  const detailComponents = Array.isArray(data.components) ? data.components : [];
  componentLines.splice(0, componentLines.length, ...detailComponents.map(componentFromDetail));
  void refreshSourceBalance();
}

async function refreshSourceBalance() {
  const {sourceBillNo,supplierCode,billNo}=form;
  if (!batch.value || !sourceBillNo || !billNo || rawStatus.value!=="DRAFT" || !canRead.value) return;
  const epoch=accessEpoch, target=lines[0], revision=editRevision;
  const result=await sourceRead.run(signal=>fetchOutsourcingWorkOrder(sourceBillNo,signal));
  if (!result || revision!==editRevision || !accessStillCurrent(epoch) || rawStatus.value!=="DRAFT" || target!==lines[0] || form.sourceBillNo!==sourceBillNo || form.billNo!==billNo ||
      !result.ok || result.data?.billNo!==sourceBillNo || result.data.supplierCode!==supplierCode) return;
  const rows=props.kind==="issue" ? result.data.components : result.data.lines;
  if (!Array.isArray(rows)) return;
  for (const line of lines) {
    const matches=rows.filter(r=>r.productCode===line.productCode && (props.kind!=="issue" || Number(r.lineNo)===line.lineNo));
    if (matches.length!==1) continue;
    const row=matches[0];
    line.sourceBalance=props.kind==="issue" ? pendingIssue(row.qty,row.issuedQty) : textValue(row.remainingQty);
  }
}

function ensureWarehouses() {
  if (canRead.value && !warehouseLoading.value && !warehouses.value.length) void loadWarehouses();
}

async function loadWarehouses() {
  const epoch = accessEpoch;
  warehouses.value = [];
  if (message.value === warehouseMessage.value) message.value = "";
  warehouseMessage.value = "";
  await warehouseRead.run(async signal => {
    const response = await fetch("/api/outsourcing/warehouses", { signal });
    if (!response.ok) throw Error("仓库加载失败");
    const data = await response.json();
    if (!Array.isArray(data)) throw Error("仓库数据无效");
    return data;
  }, data => {
    if (accessStillCurrent(epoch)) warehouses.value = data;
  }, timedOut => {
    if (!accessStillCurrent(epoch)) return;
    warehouseMessage.value = timedOut ? "仓库查询超时，请重新选择仓库。" : "仓库加载失败，请重新选择仓库。";
    message.value = warehouseMessage.value;
  });
}

function recalculate() {
  if (props.kind === "receipt" || props.kind === "workOrder") form.recalc = true;
  markDirty();
}

async function orderAction(action: string) {
  await submitOnce(async () => {
    const epoch = accessEpoch;
    const closeReason = action === "close" ? window.prompt("结案后将不能继续发料或入库。可填写结案原因", "") : undefined;
    if (closeReason === null) return;
    if (action === "audit-and-issue" && !window.confirm("确认按全部子件需求从默认发料仓扣减库存？")) return;
    const result = await postJson(`/api/outsourcing/work-orders/${encodeURIComponent(form.billNo)}/${action}`, { expectedVersion: version.value, closeReason });
    if (!accessStillCurrent(epoch,"audit")) return;
    if (result.ok && result.data) applyDetail(result.data);
    message.value = result.data?.issueBillNo ? "已审核并发料 " + result.data.issueBillNo : result.ok ? (action==="close"?"加工单已结案":"加工单已反结案") : result.message;
  });
}

async function save() {
  if((props.kind==="workOrder" || batchEditable.value) && !dateAllowed(form.billDate,form.originalDate,session.minimumDate.value)){message.value=backdateMessage;return;}
  let saved=false;
  message.value = "";
  await submitOnce(async () => {
    if (!canEdit.value) return;
    if (props.kind !== "workOrder" && !form.sourceBillNo.trim()) {
      validationAttempt.value++;
      message.value = "请先选择来源单据。";
      return;
    }
    if (props.kind === "workOrder" && !form.billNo && !form.supplierCode.trim() && !lines[0]?.productCode.trim()) {
      validationAttempt.value++;
      message.value = "请先填写供应商编码和加工产品编码。";
      return;
    }
    const requestEpoch = accessEpoch;
    if (props.kind === "issue" && batchEditable.value && lines.some(line => !validQuantity(line.qty))) {
      validationAttempt.value++;
      message.value = "实发量须大于零且最多四位小数，不发的行请移除。";
      return;
    }
    if (props.kind !== "issue" && !validQuantity(lines[0]?.qty)) {
      validationAttempt.value++;
      message.value = "数量必须大于 0 且最多四位小数。";
      return;
    }
    if (props.kind==="receipt" && form.mode!=="VENDOR_SUPPLIED" && form.consumptions?.some(c=>
        c.manualActual && !validQuantity(c.actualQty) && !(/^0(?:\.0{1,4})?$/.test(c.theoreticalQty) && /^0(?:\.0{1,4})?$/.test(String(c.actualQty))))) {
      validationAttempt.value++;
      message.value="请核对实际耗用量，整数最多十四位、小数最多四位。";
      return;
    }
    // A queued input event can still arrive after the controls become inert.
    // Only a context change invalidates the commit, never an edit to this draft.
    const revision = editRevision;
    const source = form.sourceBillNo;
    const originalQty = lines[0]?.qty;
    const generating = !form.billNo && props.kind !== "workOrder";
    const result = props.kind === "workOrder"
      ? await saveOutsourcingWorkOrder({
        billDate: form.billDate,
        supplyMode: form.mode,
        billNo: form.billNo.trim(),
        expectedVersion: version.value,
        sourceBillNo: form.sourceBillNo.trim(),
        supplierCode: form.supplierCode.trim(),
        productCode: lines[0]?.productCode.trim(),
        qty: lines[0]?.qty,
        planDeliveryDate: String(lines[0]?.planDeliveryDate || "").trim(),
        remark: form.remark.trim()
      })
      : batchEditable.value ? await postJson(`/api/outsourcing/${props.kind === "issue" ? "issues" : "receipts"}/${encodeURIComponent(form.billNo)}`, {
          expectedVersion: version.value, billDate: form.billDate, remark: form.remark, supplyMode: form.mode,
          qty: lines[0].qty, warehouseId: lines[0].warehouseId, lines:lines.map(({sourceBalance,...line})=>line),
          consumptions: form.mode==="VENDOR_SUPPLIED" ? [] : form.consumptions?.map(c=>({
            lineNo:c.lineNo, materialId:c.materialId, warehouseId:c.warehouseId,
            actualQty:c.manualActual===false ? undefined : textValue(c.actualQty)
          }))
        }, "PUT") : await generateFromSource();
    if (!accessStillCurrent(requestEpoch, "create") || (generating && source !== form.sourceBillNo)) return;
    if (!result.ok) {
      message.value = result.message;
      return;
    }
    if (!result.data || !Array.isArray(result.data.lines) || !result.data.lines.length) {
      message.value = "未取得完整明细，请从列表重新打开核对。";
      return;
    }
    if (revision !== editRevision) {
      if (generating) {
        const remark = form.remark;
        const qty = lines[0]?.qty;
        applyDetail(result.data);
        form.remark = remark;
        if (qty !== originalQty && props.kind === "receipt") {
          lines[0].qty = qty;
          recalculate();
        }
      } else {
        form.billNo = textValue(result.data.billNo);
        version.value = safeVersion(result.data.version);
        rawStatus.value = textValue(result.data.status) || "DRAFT";
      }
      message.value = `单据 ${form.billNo} 已保存，后续修改请再次保存。`;
      emit("markDirty");
      return;
    }
    applyDetail(result.data);
    message.value = result.message || `${props.title}已${generating ? "生成" : "保存"}：${form.billNo}`;
    emit("clearDirty");
    saved=true;
  });
  return saved;
}

const ownerTab=useTabStore().activeTab.value;
async function removeDraft() {
  const current=accessEpoch, no=form.billNo, expected=version.value;
  if (props.kind!=="workOrder" || !canVoid.value || submitting.value ||
      !await actionConfirm.value?.ask("确认删除委外加工单草稿 "+no+"？删除后无法恢复。", false, "danger")) return;
  if (!accessStillCurrent(current,"delete") || no!==form.billNo || expected!==version.value) return;
  await submitOnce(async () => {
    if (!canVoid.value || version.value==null) return;
    const epoch=accessEpoch;
    const result=await deleteWorkOrder(form.billNo,version.value);
    if (!accessStillCurrent(epoch,"delete")) return;
    if (!result.ok) { message.value=result.message; return; }
    useTabStore().closeNow(ownerTab.id);
  });
}

async function voidDraft() {
  await submitOnce(async () => {
    if (!canVoid.value || version.value == null || !window.confirm(`确认作废草稿 ${form.billNo}？作废后保留单号且无法恢复。`)) return;
    const epoch = accessEpoch;
    const path = { workOrder: "work-orders", issue: "issues", receipt: "receipts", return: "returns", scrap: "scraps" }[props.kind];
    const result = await voidOutsourcingDraft(path, form.billNo, version.value);
    if (!accessStillCurrent(epoch, "delete")) return;
    if (result.ok) {
      advanceAccessEpoch();
      for (const line of lines) line.sourceBalance=undefined;
      rawStatus.value = "VOID";
      if (result.data?.version != null) version.value = safeVersion(result.data.version);
    }
    message.value = result.ok ? `草稿 ${form.billNo} 已作废。` : result.message;
  });
}

async function audit() {
  message.value = "";
  await submitOnce(async () => {
    if (!canAudit.value) return;
    const requestEpoch = accessEpoch;
    const result = await auditByKind();
    if (!accessStillCurrent(requestEpoch, "audit")) return;
    if (!result.ok) {
      message.value = result.message;
      return;
    }
    if (["workOrder","issue","receipt"].includes(props.kind)) {
      if (!result.data) return;
      applyDetail(result.data);
    } else {
      version.value = safeVersion(result.data?.version);
      rawStatus.value = "AUDITED";
    }
    message.value = `${props.title}已审核：${form.billNo}`;
    emit("clearDirty");
  });
}

async function reverse() {
  if (!canReverse.value) return;
  const requestEpoch = accessEpoch, no=form.billNo, expected=version.value;
  if (!await actionConfirm.value?.ask(props.kind==="workOrder" ? "反审核将退回草稿，已有下游引用时请先处理关联单据。确认反审核？"
    : "反审核将冲销相关库存流水并回退源单数量。确认反审核？")) return;
  if (!accessStillCurrent(requestEpoch,"reverse") || !canReverse.value || no!==form.billNo || version.value!==expected) return;
  await submitOnce(async () => {
    const result = await reverseByKind();
    if (!accessStillCurrent(requestEpoch, "reverse")) return;
    if (!result.ok) {
      message.value = result.message;
      return;
    }
    if (["workOrder","issue","receipt"].includes(props.kind)) {
      if (!result.data) return;
      applyDetail(result.data);
    } else {
      rawStatus.value = String(result.data?.status ?? "DRAFT");
      version.value = safeVersion(result.data?.version);
    }
    message.value = `${props.title}已反审核，状态回到草稿：${form.billNo}`;
    emit("clearDirty");
  });
}

async function openSourcePicker() {
  if (!canSourceSelect.value) return;
  const requestEpoch = accessEpoch;
  const ok = await sourceSelector.openAndLoad({ keyword: "", columnFilters: {} });
  if (!accessStillCurrent(requestEpoch, "create")) return;
  if (!ok) {
    message.value = sourceSelectorMessage.value || "可选源单加载失败。";
    sourceSelector.close();
    return;
  }
}

function closeSourcePicker() {
  selectorRequestSeq += 1;
  sourceSelector.close();
}

async function confirmSourcePicker() {
  if (!canSourceSelect.value) return;
  const source = sourceSelector.selectedRowList.value[0];
  if (!source) {
    sourceSelectorMessage.value = "请先选择一条源单。";
    return;
  }
  await selectSource(source);
}

async function selectSource(source: SourceOption) {
  const current = sourceSelector.captureContext();
  if (!current() || !canSourceSelect.value) return;
  intent.value=undefined;
  const requestEpoch = advanceAccessEpoch();
  const revision = ++editRevision;
  const requestSeq = selectorRequestSeq + 1;
  selectorRequestSeq = requestSeq;
  let componentSourceLines: EntryLine[] = [];
  if (props.kind === "issue") {
    const detail = await sourceRead.run(signal=>fetchOutsourcingWorkOrder(source.billNo,signal));
    if (!detail || !current() || !accessStillCurrent(requestEpoch, "create") || revision !== editRevision || requestSeq !== selectorRequestSeq) {
      return;
    }
    const components = detail.ok && detail.data && Array.isArray(detail.data.components)
      ? detail.data.components
      : [];
    componentSourceLines = components.map((component) => lineFromComponentSource(source.billNo, component));
    if (!componentSourceLines.length) {
      sourceSelectorMessage.value = detail.message || "未取得可发料的子件明细，请刷新后重选。";
      return;
    }
  }
  if (!current() || !accessStillCurrent(requestEpoch, "create") || revision !== editRevision || requestSeq !== selectorRequestSeq) {
    return;
  }
  invalidateLineTargets();
  form.sourceBillNo = source.billNo;
  form.supplierCode = source.supplierCode;
  form.supplierName=source.supplierName;
  if (componentSourceLines.length) {
    lines.splice(0, lines.length, ...componentSourceLines);
    sourceSelector.commitLocalAllocation();
    closeSourcePicker();
    markDirty();
    return;
  }
  lines.splice(0, lines.length, {
    ...emptyLine(),
    productCode: source.productCode,
    productName: source.productName,
    spec: source.spec,
    unit: source.unit,
    warehouseCode: source.warehouseCode,
    sourceOrderNo: source.billNo,
    sourceLineNo: source.sourceLineNo,
    sourceBalance: ["receipt","return","scrap"].includes(props.kind) ? source.remainingQty : undefined,
    qty: source.remainingQty || 0
  });
  sourceSelector.commitLocalAllocation();
  closeSourcePicker();
  markDirty();
}

async function retryDetail() {
  await submitOnce(async()=>{
    const current=intent.value;
    if (!current?.billNo) return;
    const result=await (current.kind==="issue"?fetchOutsourcingIssue:fetchOutsourcingReceipt)(current.billNo,receiptReads.signal);
    if (intent.value!==current) return;
    if (!result.ok || result.data?.billNo!==current.billNo || !Array.isArray(result.data.lines) || !result.data.lines.length) { message.value="详情读取失败，请重试"; return; }
    if (props.kind!=="workOrder") { applyDetail(result.data); emit("clearDirty"); }
    message.value="已加载单据 "+current.billNo;
    intent.value=undefined;
  });
}

async function pushBatch(kind:string,source:string,qty:number|string=0) {
  if (!intent.value || (!intent.value.billNo && (intent.value.source!==source || intent.value.kind!==kind)))
    intent.value={key:clientUuid(),source,kind};
  const current=intent.value;
  if (current.billNo) return {ok:false,message:"请重试加载详情 "+current.billNo,data:undefined};
  const result=kind==="issue"?await pushOutsourcingIssue(source,current.key,receiptReads.signal):await pushOutsourcingReceipt(source,qty,current.key,receiptReads.signal);
  if (intent.value===current) {
    if (result.pendingBillNo) current.billNo=result.pendingBillNo;
    else if (result.ok || (result.status>0 && result.status<500)) intent.value=undefined;
  }
  return result;
}

async function primaryPush() {
  await submitOnce(async () => {
    if (!canPrimaryPush.value) return;
    const requestEpoch = accessEpoch;
    if (props.kind === "workOrder") {
      const result = await pushBatch("issue",form.billNo);
      if (!accessStillCurrent(requestEpoch, "create")) return;
      handlePushResult(result, "已下推生成委外发料单");
      return;
    }
    if (props.kind === "receipt") {
      const result = await pushOutsourcingReturn(form.billNo, remainingQty.value,receiptReads.signal);
      if (!accessStillCurrent(requestEpoch, "create")) return;
      handlePushResult(result, "已下推生成委外产品退货单");
    }
  });
}

async function secondaryPush() {
  await submitOnce(async () => {
    if (!canSecondaryPush.value) return;
    const requestEpoch = accessEpoch;
    if (props.kind === "workOrder") {
      const result = await pushBatch("receipt",form.billNo, remainingQty.value);
      if (!accessStillCurrent(requestEpoch, "create")) return;
      handlePushResult(result, "已下推生成委外产品入库单");
      return;
    }
    if (props.kind === "receipt") {
      const result = await pushOutsourcingScrap(form.billNo, remainingQty.value,receiptReads.signal);
      if (!accessStillCurrent(requestEpoch, "create")) return;
      handlePushResult(result, "已下推生成委外产品报废单");
    }
  });
}

async function generateFromSource() {
  if (!canEdit.value) return { ok: false, message: "当前角色无权生成草稿。", data: undefined };
  if (!form.sourceBillNo.trim()) return { ok: false, message: "请先选择来源单据。", data: undefined };
  if (props.kind === "issue") {
    return pushBatch("issue",form.sourceBillNo.trim());
  }
  if (props.kind === "receipt") {
    return pushBatch("receipt",form.sourceBillNo.trim(), lines[0]?.qty);
  }
  if (props.kind === "return") {
    return pushOutsourcingReturn(form.sourceBillNo.trim(), lines[0]?.qty,receiptReads.signal);
  }
  return pushOutsourcingScrap(form.sourceBillNo.trim(), lines[0]?.qty,receiptReads.signal);
}

async function auditByKind() {
  if (props.kind === "workOrder") {
    return auditOutsourcingWorkOrder(form.billNo, version.value,receiptReads.signal);
  }
  if (props.kind === "issue") {
    return auditOutsourcingIssue(form.billNo,version.value,receiptReads.signal);
  }
  if (props.kind === "receipt") {
    return auditOutsourcingReceipt(form.billNo,version.value,receiptReads.signal);
  }
  if (props.kind === "return") {
    return auditOutsourcingReturn(form.billNo, version.value);
  }
  return auditOutsourcingScrap(form.billNo, version.value);
}

async function reverseByKind() {
  if (props.kind === "workOrder") {
    return reverseOutsourcingWorkOrder(form.billNo, version.value,receiptReads.signal);
  }
  if (props.kind === "issue") {
    return reverseOutsourcingIssue(form.billNo,version.value,receiptReads.signal);
  }
  if (props.kind === "receipt") {
    return reverseOutsourcingReceipt(form.billNo,version.value,receiptReads.signal);
  }
  if (props.kind === "return") {
    return reverseOutsourcingReturn(form.billNo, version.value);
  }
  return reverseOutsourcingScrap(form.billNo, version.value);
}

async function fetchDetailByKind(billNo: string, signal: AbortSignal) {
  if (props.kind === "workOrder") {
    return fetchOutsourcingWorkOrder(billNo,signal);
  }
  if (props.kind === "issue") {
    return fetchOutsourcingIssue(billNo,signal);
  }
  if (props.kind === "receipt") {
    return fetchOutsourcingReceipt(billNo,signal);
  }
  if (props.kind === "return") {
    return fetchOutsourcingReturn(billNo,signal);
  }
  return fetchOutsourcingScrap(billNo,signal);
}

function sourceSelectorListKey() {
  if (props.kind === "issue") {
    return "outsourcing-work-order-issue-source-selector";
  }
  if (props.kind === "receipt") {
    return "outsourcing-work-order-receipt-source-selector";
  }
  if (props.kind === "return") {
    return "outsourcing-receipt-return-source-selector";
  }
  return "outsourcing-receipt-scrap-source-selector";
}

function handlePushResult(result: { ok: boolean; message: string; data?: Record<string, unknown> }, prefix: string) {
  if (!result.ok) {
    message.value = result.message;
    return;
  }
  message.value = result.message || `${prefix} ${String(result.data?.billNo ?? "")}`;
}

onBeforeUnmount(()=>cancelSearch(form));
function invalidateLineTargets() {
  supplierRead.cancel();
  closeLookup();
  closeSuggestions();
}

function closeLookup() {
  if (lookup.value?.type === "batchWarehouse") warehouseRead.cancel();
  lookup.value = undefined;
}

// F7 moves focus into the picker. Blur only ends inline search.
function closeSuggestions() {
  cancelSearch(form);
  activeSelector.value = "";
  selectorOptions.value = [];
  selectorCursorIndex.value = 0;
  selectorRequestSeq += 1;
}

function handleMasterInput(type: string, keyword: string, selectorId: string) {
  if (!canEdit.value) return;
  Object.assign(lines[0], { productName: "", spec: "", unit: "", warehouseCode: "" });
  componentLines.splice(0);
  markDirty();
  void searchMasterOptions(type, keyword, selectorId);
}

async function searchMasterOptions(type: string, keyword: string, selectorId: string) {
  if (!canEdit.value) return;
  activeSelector.value = selectorId;
  selectorOptions.value = [];
  selectorCursorIndex.value = 0;
  const requestSeq = selectorRequestSeq + 1;
  selectorRequestSeq = requestSeq;
  const accountAtSearch=session.accountSetId.value;
    const query = { keyword, page: 1, pageSize: 20 };
    const result = await masterSearch(form, signal => type === "warehouse"
      ? fetchMasterCandidates("warehouse-master-selector", query, signal)
      : fetchProductCandidates(query, "subcontract", signal));
  if(accountAtSearch!==session.accountSetId.value) return;
  if(!result) return;
  if (requestSeq !== selectorRequestSeq || activeSelector.value !== selectorId) {
    return;
  }
  selectorOptions.value = result.ok && result.data ? result.data.rows.map(masterRowToOption) : [];
  selectorCursorIndex.value = selectorOptions.value.length > 0 ? 0 : -1;
}

function handleSelectorKeydown(event: KeyboardEvent, selectorId: string) {
  if (event.isComposing || event.keyCode===229 || !canEdit.value) return;
  if (event.key === "F7") {
    event.preventDefault();
    openLookup("product");
    return;
  }
  if (event.key === "Escape") {
    activeSelector.value = "";
    return;
  }
  if (activeSelector.value !== selectorId || !selectorOptions.value.length) {
    return;
  }
  if (event.key === "ArrowDown") {
    event.preventDefault();
    selectorCursorIndex.value = Math.min(selectorCursorIndex.value + 1, selectorOptions.value.length - 1);
  } else if (event.key === "ArrowUp") {
    event.preventDefault();
    selectorCursorIndex.value = Math.max(selectorCursorIndex.value - 1, 0);
  } else if (event.key === "Enter") {
    event.preventDefault();
    const option = selectorOptions.value[selectorCursorIndex.value] ?? selectorOptions.value[0];
    if (option && selectorId.includes("-product")) {
      selectLineProduct(option);
    }
  }
}

function selectLineProduct(option: MasterOption, lineIndex = 0) {
  if (!canEdit.value) return;
  const line = lines[lineIndex];
  if (!line) {
    return;
  }
  componentLines.splice(0);
  line.warehouseCode = "";
  line.productCode = option.code;
  line.productName = option.name;
  line.spec = option.spec ?? "";
  line.unit = option.unit ?? "";
  line.netWeight = option.netWeight ?? "";
  line.grossWeight = option.grossWeight ?? "";
  activeSelector.value = "";
  markDirty();
}

function masterRowToOption(row: Record<string, unknown>): MasterOption {
  return {
    code: String(row.code ?? row.productCode ?? row.billNo ?? ""),
    name: String(row.name ?? row.productName ?? row.warehouse ?? ""),
    spec: row.spec == null ? "" : String(row.spec),
    unit: row.unit == null ? "" : String(row.unit),
    netWeight: row.netWeight == null ? "" : String(row.netWeight),
    grossWeight: row.grossWeight == null ? "" : String(row.grossWeight)
  };
}

function emptyLine(): EntryLine {
  return {
    productCode: "",
    productName: "",
    spec: "",
    unit: "",
    warehouseCode: "",
    qty: 1,
    unitPrice: 0,
    taxRate: 13,
    planDeliveryDate: todayText()
  };
}

function lineFromDetail(raw: unknown): EntryLine & {warehouseId?: string} {
  const row = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
  return {
    ...emptyLine(),
    warehouseId: textValue(row.warehouseId),
    lineNo: numberValue(row.lineNo) || undefined,
    productCode: textValue(row.productCode),
    productName: textValue(row.productName),
    spec: textValue(row.spec),
    unit: textValue(row.unit),
    warehouseCode: textValue(row.warehouseCode),
    sourceBalance: props.kind==="receipt" && rawStatus.value==="AUDITED" ? textValue(row.remainingQty) : undefined,
    qty: typeof row.qty==="string" ? row.qty : numberValue(row.qty),
    planDeliveryDate: textValue(row.planDeliveryDate)
  };
}

function componentFromDetail(raw: unknown): ComponentDemandLine {
  const row = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
  return {
    lineNo: numberValue(row.lineNo),
    productCode: textValue(row.productCode),
    productName: textValue(row.productName),
    spec: textValue(row.spec),
    unit: textValue(row.unit),
    warehouseCode: textValue(row.warehouseCode),
    unitQty: textValue(row.unitQty),
    qty: textValue(row.qty),
    issuedQty: textValue(row.issuedQty)
  };
}

function lineFromComponentSource(sourceBillNo: string, raw: unknown): EntryLine {
  const row = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
  const balance=pendingIssue(row.qty,row.issuedQty);
  return {
    ...emptyLine(),
    lineNo: numberValue(row.lineNo) || undefined,
    productCode: textValue(row.productCode),
    productName: textValue(row.productName),
    spec: textValue(row.spec),
    unit: textValue(row.unit),
    warehouseCode: textValue(row.warehouseCode),
    sourceOrderNo: sourceBillNo,
    sourceLineNo: numberValue(row.lineNo) || undefined,
    sourceBalance: balance,
    qty: balance
  };
}

function sourceFromRow(raw: unknown): SourceOption {
  const row = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
  return {
    version: textValue(row.sourceVersion ?? row.version),
    sourceQty: textValue(row.sourceQty ?? row.orderQty ?? row.qty),
    currencyCode: textValue(row.currencyCode ?? row.currency) || undefined,
    billNo: textValue(row.billNo),
    sourceBillNo: textValue(row.sourceBillNo),
    sourceLineNo: numberValue(row.sourceLineNo) || undefined,
    supplierCode: textValue(row.supplierCode),
    supplierName: textValue(row.supplierName),
    productCode: textValue(row.productCode),
    productName: textValue(row.productName),
    spec: textValue(row.spec),
    unit: textValue(row.unit),
    warehouseCode: textValue(row.warehouseCode),
    remainingQty: textValue(row.remainingQty),
    lineRemark: textValue(row.lineRemark || row.remark)
  };
}

function sourceSelectorRowKey(row: unknown) {
  const source = row as SourceOption;
  return `${source.billNo}-${source.sourceLineNo ?? 0}-${source.productCode}`;
}

function formatSourceSelectorCell(row: unknown, columnKey: string) {
  const source = row as SourceOption;
  const values: Record<string, string> = {
    billNo: source.billNo,
    supplierName: source.supplierName,
    productCode: source.productCode,
    productName: source.productName,
    spec: source.spec,
    remainingQty: source.remainingQty,
    unit: source.unit,
    lineRemark: source.lineRemark
  };
  return values[columnKey] ?? "";
}

function allocatedSourceQty(source: SourceOption) {
  const sourceKey = sourceSelectorRowKey(source);
  return lines.reduce((sum, line) => {
    const lineKey = `${String(line.sourceOrderNo ?? "")}-${String(line.sourceLineNo ?? 0)}-${String(line.productCode ?? "")}`;
    if (lineKey !== sourceKey) {
      return sum;
    }
    return addAllocation(sum,line.qty);
  }, "0");
}

function textValue(value: unknown) {
  return value == null ? "" : String(value);
}

function numberValue(value: unknown) {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function todayText() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function backendStatusLabel(status: string) {
  if (status === "VOID") return "已作废";
  if (status === "AUDITED") {
    return "已审核";
  }
  if (status === "REVERSED") {
    return "已反审核";
  }
  return "草稿";
}


onMounted(()=>{ if (batch.value) ensureWarehouses(); void refreshSourceBalance(); });
const restored = rememberForm({form,message,lines,componentLines,version,remainingQty,rawStatus,warehouses,intent},()=>form.billNo, submitting);
function refreshExecution() {
  if (form.billNo && !props.dirty && !submitting.value && !intent.value
      && !ownerTab.loadingDetail && !ownerTab.stale && !ownerTab.pendingWrites && !ownerTab.settling && !ownerTab.externallyDeleted)
    return loadDocument(form.billNo);
}
onMounted(() => { if (restored) void refreshExecution(); });
defineExpose({ startNew, loadDocument, refreshExecution });

import { useEntryGrid } from "../entry/useEntryPaste";
useEntryGrid({rows:()=>lines,editable:()=>canEdit.value && !submitting.value && (props.kind!=="issue" || batchEditable.value),dirty:markDirty,
  snapshot:()=>({lines,componentLines,recalc:form.recalc}),
  restore:data=>{
    lines.splice(0,lines.length,...data.lines);
    componentLines.splice(0,componentLines.length,...data.componentLines);
    form.recalc=data.recalc;
  },
  paste:index=>({documentType:props.kind==="receipt"?"outsourcingReceipt":documentType.value,apply(items){
    if(props.kind==="workOrder"){
      if(!lines[0] || index!==0 || items.length!==1) return "加工单只允许一个母件";
      const item=items[0];
      selectLineProduct({code:item.productCode,name:item.productName??"",unit:item.unit,spec:item.spec});
    } else if(items.some((item,i)=>lines[index+i]?.productCode!==item.productCode)) return "物料必须逐行匹配来源";
    items.forEach((item,i)=>lines[index+i].qty=String(item.qty));
    recalculate();
  }})});
function urgentLine(no:number){return co?.urgent.value?.lines.find(item=>item.lineNo===no);}
</script>

<style scoped>
.outsourcing-document-form {
  min-width: 0;
  overflow: auto;
}

.outsourcing-head-fields:not(.compact-fields) {
  grid-template-columns: repeat(4, minmax(0, 1fr));
}
.supplier-full-name {
  display:block; min-height:28px; padding:5px 7px; line-height:18px;
  font-size:13px; font-weight:400; color:#354961; overflow-wrap:anywhere;
  white-space:normal; border-bottom:1px solid #bccada;
}

.outsourcing-document-form :deep(.entry-table tbody tr[data-entry-kind] td) {
  padding-block: 0;
}
.outsourcing-document-form :deep(.entry-table tbody tr[data-entry-kind] :is(input, select)) {
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  height: 28px;
  min-height: 0;
}
.outsourcing-document-form :deep(.entry-table .master-selector.in-cell) {
  display: flex;
  align-items: center;
  min-height: 28px;
}
.master-selector.in-cell select { appearance: none; padding-right: 28px; }
.master-selector .source-value { padding-right: 28px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.outsourcing-document-form input[inputmode="decimal"] { text-align: right; }
.component-demand-panel {
  display: flex;
  flex-direction: column;
  flex: 1 0 198px;
  min-width: 0;
  border-top: 1px solid #d9e3ec;
  background: #fff;
}

.component-demand-title {
  display: flex;
  align-items: center;
  gap: 12px;
  flex: none;
  height: 32px;
  padding: 0 10px;
  border-bottom: 1px solid #d9e3ec;
  color: #1f3347;
  font-size: 13px;
}

.component-demand-title span {
  color: var(--uc-muted);
  font-size: 12px;
}

.pool-actions { display:flex; align-items:center; gap:16px; padding:8px 12px; background:#f0f7ff; }
.pool-actions button { color:white; background:#1266bf; padding:6px 12px; border:0; border-radius:4px; }
.pool-actions input { border:0; border-bottom:1px solid #8b9eb3; background:transparent; width:120px; padding:4px }
.outsourcing-document-form:has(.component-demand-panel) > .entry-table { flex:0 0 184px; min-height:130px }
</style>
