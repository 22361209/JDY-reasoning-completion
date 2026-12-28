<template>
  <StandardDocument :trade-form="form.tradeType ? (form as OrderForm) : undefined"
    :print-target="printType ? {type:printType,billNo:form.billNo,version:String(form.version ?? '')+':'+form.status,mode:form.outputMode} : undefined"
    :confirmation-context="() => form.billNo"
    :title="title"
    :subtitle="subtitle"
    :status-label="statusLabel"
    :status-class="statusClass"
    :locked="locked"
    :lock-message="lockMessage"
    :can-override-lock="canOverrideLock"
    :dirty="dirty"
    :message="message"
    :can-create="canCreate"
    :can-save="canEdit && isDraft && !form.redSourceBillNo"
    :can-audit="canAudit"
    :can-reverse="canReverse"
    :can-red-reverse="canRedReverse"
    :can-void="canVoid"
    :show-red-reverse="showRedReverse"
    :show-void="showVoid"
    :can-close="canClose"
    :can-unclose="canUnclose"
    :can-freeze="canFreeze"
    :can-unfreeze="canUnfreeze"
    :show-close="showClose"
    :show-unclose="showUnclose"
    :show-freeze="showFreeze"
    :show-unfreeze="showUnfreeze"
    :show-delete="showDelete"
    :can-delete="canDelete"
    :show-export="showExport"
    :show-print="showPrint"
    :can-output="isDocumentForm && canOutput"
    :show-push-down="showPushDown"
    :can-push-down="canPushDown"
    :push-down-label="pushDownLabel"
    :push-down-test-id="pushDownTestId"
    :show-source-select="showSourceSelect"
    :can-source-select="canEdit && canSourceSelect && !form.redSourceBillNo"
    :source-select-label="sourceSelectLabel"
    :source-select-test-id="sourceSelectTestId"
    :show-extra-action="showExtraAction"
    :can-extra-action="canExtraAction"
    :extra-action-label="extraActionLabel"
    :compact-extras="testPrefix === 'material-issue'"
    :extra-action-test-id="extraActionTestId"
    @create="emit('create')"
    @save="emit('save')"
    @audit="emit('audit')"
    @reverse="emit('reverse')"
    @red-reverse="emit('redReverse')"
    @void-document="emit('voidDocument')"
    @close-document="emit('closeDocument')"
    @unclose-document="emit('uncloseDocument')"
    @freeze-document="emit('freezeDocument')"
    @unfreeze-document="emit('unfreezeDocument')"
    @source-select="emit('sourceSelect')"
    @push-down="emit('pushDown')"
    @extra-action="emit('extraAction')"
    @delete-document="emit('deleteDocument')"
    @export-document="emit('exportDocument')"
    @print-document="emit('printDocument')"
    @show-existing="emit('showExisting')"
    @override-lock="emit('overrideLock')"
  >
    <template v-if="retryDraft" #retry>
      <button type="button" @click="retryDraft()">重试加载详情</button>
    </template>
    <template #collaboration>
      <button v-if="showStockColumns" type="button" data-testid="refresh-entry-stock" @click="emit('refreshStock')">更新库存</button>
      <slot name="collaboration" />
    </template>
    <div v-if="isDocumentForm" class="form-layout">
      <section class="form-head-fields" :class="{ 'compact-fields': fieldsCollapsed, 'purchase-fields': ['purchase','purchase-in'].includes(testPrefix) }">
        <FieldCollapse v-model="fieldsCollapsed" />
        <div
          v-if="$slots.sourceActions || form.redReverseBillNo || form.redSourceBillNo"
          class="source-order-field"
          :class="{ multiple: sourceActionsWide }"
        >
          <slot name="sourceActions" />
          <button v-if="form.redReverseBillNo" class="red-reverse-link" type="button" data-testid="open-red-reverse-bill" @click="emit('openRedReverseBill')">红字单 {{ form.redReverseBillNo }}</button>
          <button v-if="form.redSourceBillNo" class="red-reverse-link" type="button" data-testid="open-red-source-bill" @click="emit('openRedSourceBill')">来源原单 {{ form.redSourceBillNo }}</button>
        </div>
        <FieldRenderer
          v-for="field in documentHeadFields"
          :key="field.name"
          :data-field="field.name"
          v-show="!fieldsCollapsed || ['billNo', 'partyName', 'billDate'].includes(field.name)"
          :field="field"
          :value="documentHeadFieldValue(field.name)"
          :disabled="locked || !canEdit || (headerDraftOnly && !isDraft)"
          variant="document"
          lookup-keyboard-mode="native"
          id-prefix="document-head"
          :lookup-open="field.name === 'partyCode' && !partyReadonly && activeSelector === partySelectorId"
          :lookup-options="partyLookupOptions"
          :lookup-message="activeSelector === partySelectorId ? selectorMessage : ''"
          :lookup-highlight-index="selectorCursorIndex"
          :show-lookup-button="field.name === 'partyCode' && !partyReadonly"
          :lookup-button-test-id="field.name === 'partyCode' ? `${testPrefix}-party-open-selector` : ''"
          @update-value="updateDocumentHeadField"
          @lookup-open="openDocumentHeadLookup"
          @lookup-input="inputDocumentHeadLookup"
          @lookup-keydown="keydownDocumentHeadLookup"
          @lookup-button-click="openDocumentHeadLookupDialog"
          @lookup-select="selectDocumentHeadLookupOption"
        >
          <BillNumberCopy v-if="field.name === 'billNo'" :bill-no="form.billNo" />
        </FieldRenderer>
        <slot v-if="!fieldsCollapsed" name="headFields" />
        <TradeBar v-if="form.tradeType && !fieldsCollapsed" :form="form as OrderForm" :editable="canEdit && isDraft && !locked && !sourceLockedLines && !form.redSourceBillNo" @dirty="emit('markDirty')" />
      </section>

      <slot name="productionFields" />
      <section v-if="showProductInfoSection && ['material-issue','product-in'].includes(testPrefix)" class="product-summary">
        <slot name="parentSummary" />
        <strong v-if="testPrefix === 'material-issue'">{{ form.productInfo?.productCode }} {{ form.productInfo?.productName }}</strong>
        <span>任务数 {{ form.productInfo?.taskQty ?? '—' }}</span>
        <span>剩余数 {{ form.productInfo?.remainingQty ?? '—' }}</span>
        <span>BOM {{ form.productInfo?.bomCode || '—' }} <template v-if="form.productInfo?.bomVersionNo">V{{ form.productInfo.bomVersionNo }}</template></span>
        <span v-if="form.productInfo?.currentProductName && form.productInfo.currentProductName !== form.productInfo.productName">现名 {{ form.productInfo.currentProductName }}</span>
        <span v-if="form.productInfo?.currentWarehouseName && form.productInfo.currentWarehouseName !== form.productInfo.warehouseName">现仓 {{ form.productInfo.currentWarehouseName }}</span>
      </section>
      <section v-else-if="showProductInfoSection" class="master-record-section production-info" :class="{ expanded: productExpanded }">
        <h3>产品信息
          <button type="button" :aria-expanded="productExpanded" @click="productExpanded = !productExpanded">
            <span>{{ form.productInfo?.productCode }} {{ form.productInfo?.productName || '未选择产品' }}
              · 任务 {{ form.productInfo?.taskQty ?? '—' }} · 剩余 {{ form.productInfo?.remainingQty ?? '—' }}</span>
            {{ productExpanded ? '收起 ⌃' : '展开 ⌄' }}
          </button>
        </h3>
        <p v-if="form.productInfo?.currentProductName && form.productInfo.currentProductName !== form.productInfo.productName">
          产品现名参考　{{ form.productInfo.currentProductName }}
        </p>
        <p v-if="form.productInfo?.currentWarehouseName && form.productInfo.currentWarehouseName !== form.productInfo.warehouseName">
          完工仓现名参考　{{ form.productInfo.currentWarehouseName }}
        </p>
        <div class="form-head-fields">
          <label>
            <span>物料编码</span>
            <input :value="form.productInfo?.productCode || ''" disabled />
          </label>
          <label>
            <span>物料名称</span>
            <input :value="form.productInfo?.productName || ''" disabled />
          </label>
          <label>
            <span>规格型号</span>
            <input :value="form.productInfo?.spec || ''" disabled />
          </label>
          <label>
            <span>单位</span>
            <input :value="form.productInfo?.unit || ''" disabled />
          </label>
          <label>
            <span>生产任务数量</span>
            <input :value="form.productInfo?.taskQty ?? ''" disabled />
          </label>
          <label>
            <span>生产剩余数量</span>
            <input :value="form.productInfo?.remainingQty ?? ''" disabled />
          </label>
          <label>
            <span>BOM</span>
            <input :value="form.productInfo?.bomCode || ''" disabled />
          </label>
          <label>
            <span>BOM 版本</span>
            <input :value="form.productInfo?.bomVersionNo ?? ''" disabled />
          </label>
        </div>
      </section>

      <slot name="entryActions" />
      <EntryTable
        :product-selection="productSelection"
        :can-output="canOutput"
        :trade-form="form.tradeType ? (form as OrderForm) : undefined"
        :lines="form.lines"
        :test-prefix="testPrefix"
        :is-draft="canEdit && isDraft && !locked && !form.redSourceBillNo"
        :batch-warehouse-code="batchWarehouseCode"
        :batch-plan-delivery-date="batchPlanDeliveryDate"
        :active-selector="activeSelector"
        :selector-options="selectorOptions"
        :selector-message="selectorMessage"
        :selector-cursor-index="selectorCursorIndex"
        :known-product-options="knownProductOptions"
        :dragging-line-index="draggingLineIndex"
        :dirty="dirty"
        :highlighted-source-bill-no="highlightedSourceBillNo"
        :highlighted-source-line-no="highlightedSourceLineNo"
        :current-bill-no="form.billNo"
        :party-code="form.partyCode"
        :party-code-label="`${partyLabel}编码`"
        :show-party-code-column="showPartyCodeColumn"
        :show-customer-material-code-column="showCustomerMaterialCodeColumn"
        :show-supplier-material-code-column="showSupplierMaterialCodeColumn"
        :show-customer-order-no-column="showCustomerOrderNoColumn"
        :show-source-line-column="showSourceLineColumn"
        :show-delivery-notice-source="showDeliveryNoticeSource"
        :show-execution-columns="showExecutionColumns && (!['purchaseOrder','salesOrder'].includes(form.tradeType || '') || form.status === 'AUDITED')"
        :show-target-warehouse-column="showTargetWarehouseColumn"
        :show-plan-delivery-date-column="showPlanDeliveryDateColumn"
        :show-stock-columns="showStockColumns"
        :stock-column-mode="stockColumnMode"
        :show-line-close-status="showLineCloseStatus"
        :enable-sales-price-bulk="enableSalesPriceBulk"
        :sales-price-customer-code="form.partyCode"
        :execution-qty-label="executionQtyLabel"
        :remaining-qty-label="remainingQtyLabel"
        :qty-label="qtyLabel"
        :stock-available-label="stockAvailableLabel"
        :show-executed-qty-column="showExecutedQtyColumn"
        :required-visible-column-keys="requiredVisibleColumnKeys"
        :show-price-amount-columns="showPriceAmountColumns"
        :entry-table-colspan="entryTableColspan"
        :entry-total-colspan="entryTotalColspan"
        :total-amount="totalAmount"
        :show-tax-columns="showTaxColumns"
        :source-locked-lines="sourceLockedLines"
        :source-fixed-quantities="sourceFixedQuantities"
        @update:batch-warehouse-code="emit('update:batchWarehouseCode', $event)"
        @update:batch-plan-delivery-date="emit('update:batchPlanDeliveryDate', $event)"
        @apply-batch-warehouse="emit('applyBatchWarehouse', $event)"
        @apply-batch-plan-delivery-date="emit('applyBatchPlanDeliveryDate', $event)"
        @mark-dirty="emit('markDirty')"
        @invalidate-entry-paste="emit('invalidateEntryPaste')"
        @mark-dirty-preserving-paste="emit('markDirtyPreservingPaste')"
        @manual-unit-price-input="emit('manualUnitPriceInput', $event)"
        @search-master-options="(type, keyword, selectorId) => emit('searchMasterOptions', type, keyword, selectorId)"
        @handle-master-input="(type, keyword, selectorId) => emit('handleMasterInput', type, keyword, selectorId)"
        @handle-selector-keydown="(event, selectorId) => emit('handleSelectorKeydown', event, selectorId)"
        @open-master-selector-dialog="(type, selectorId, keyword) => emit('openMasterSelectorDialog', type, selectorId, keyword)"
        @select-line-product="(option, lineIndex, selectorId) => emit('selectLineProduct', option, lineIndex, selectorId)"
        @select-warehouse-option="(option, lineIndex, selectorId) => emit('selectWarehouseOption', option, lineIndex, selectorId)"
        @select-target-warehouse-option="(option, lineIndex, selectorId) => emit('selectTargetWarehouseOption', option, lineIndex, selectorId)"
        @entry-paste="(event, lineIndex, targets) => emit('entryPaste', event, lineIndex, targets)"
        @trace-source-order="(sourceLineNo, sourceOrderNo) => emit('traceSourceOrder', sourceLineNo, sourceOrderNo)"
        @trace-source-delivery-notice="(sourceLineNo, sourceNoticeNo) => emit('traceSourceDeliveryNotice', sourceLineNo, sourceNoticeNo)"
        @open-downstream-trace="(line, lineIndex) => emit('openDownstreamTrace', line, lineIndex)"
        @line-drag-start="(event, lineIndex) => emit('lineDragStart', event, lineIndex)"
        @line-drag-over="emit('lineDragOver', $event)"
        @line-drop="emit('lineDrop', $event)"
        @line-drag-end="emit('lineDragEnd')"
        @insert-line-after="emit('insertLineAfter', $event)"
        @remove-line="emit('removeLine', $event)"
        @line-lifecycle="(lineNo, action) => emit('lineLifecycle', lineNo, action)"
        @add-line="emit('addLine')"
      >
        <template #heatLot="scope"><slot name="heatLot" v-bind="scope" /></template>
      </EntryTable>
      <MasterSelectorDialog
        :open="masterSelectorDialogOpen"
        :type="masterSelectorDialogType"
        :title="masterSelectorDialogTitle"
        :label="masterSelectorDialogLabel"
        :keyword="masterSelectorDialogKeyword"
        :options="masterSelectorDialogOptions"
        :product-selection="productSelection"
        @close="emit('closeMasterSelectorDialog')"
        @select="emit('selectMasterSelectorDialogRow', $event)"
      />
    </div>
    <div v-else class="empty-shell">该表单正在等待本批次接入，先保留统一工作区和页签行为。</div>
  </StandardDocument>
</template>

<script setup lang="ts">
import FieldCollapse from "./FieldCollapse.vue";
import type { EntryPasteTargets } from "./entry-table/entryPasteTargets";
import { computed, inject, ref } from "vue";
import EntryTable, { type EntryLine, type MasterOption } from "./EntryTable.vue";
import type { EntryColumnKey } from "./entry-table/types";
import { retryDraftKey } from "../modules/documents/useDraftReceipt";
import BillNumberCopy from "./BillNumberCopy.vue";
import TradeBar from "./TradeBar.vue";
import FieldRenderer from "./fields/FieldRenderer.vue";
import type { FieldDefinition, FieldLookupOption } from "./fields/types";
import MasterSelectorDialog from "./MasterSelectorDialog.vue";
import StandardDocument from "./StandardDocument.vue";
import type { ProductSelection } from "../services/masterCandidateApi";

const retryDraft = inject(retryDraftKey, null);

import type { OrderForm } from "../app/documentModel";
interface DocumentFormState {
  tradeType?: string;
  version?:string;
  outputMode?: OrderForm["outputMode"];
  billNo: string;
  sourceOrderNo?: string;
  redReverseBillNo?: string;
  redSourceBillNo?: string;
  partyCode: string;
  partyName?: string;
  billDate: string;
  department: string;
  ownerName: string;
  customerPoNo?: string;
  remark?: string;
  status: "DRAFT" | "AUDITED" | "REVERSED" | "VOIDED" | "RED_REVERSED";
  validUntil?: string;
  productInfo?: {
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
  };
  lines: EntryLine[];
}

const props = withDefaults(defineProps<{
  title: string;
  subtitle: string;
  statusLabel: string;
  statusClass: string;
  locked: boolean;
  lockMessage?: string;
  canOverrideLock?: boolean;
  dirty: boolean;
  message: string;
  form: DocumentFormState;
  printType?:string;
  testPrefix: string;
  partyLabel: string;
  partyType: string;
  isDocumentForm: boolean;
  isStockDocumentForm: boolean;
  isDraft: boolean;
  canCreate?: boolean;
  canEdit?: boolean;
  showExport?: boolean;
  showPrint?: boolean;
  canOutput?: boolean;
  canAudit: boolean;
  canReverse: boolean;
  canRedReverse?: boolean;
  canVoid: boolean;
  showRedReverse?: boolean;
  showVoid?: boolean;
  canClose?: boolean;
  canUnclose?: boolean;
  canFreeze?: boolean;
  canUnfreeze?: boolean;
  showClose?: boolean;
  showUnclose?: boolean;
  showFreeze?: boolean;
  showUnfreeze?: boolean;
  showDelete?: boolean;
  canDelete: boolean;
  showPushDown?: boolean;
  canPushDown?: boolean;
  pushDownLabel?: string;
  pushDownTestId?: string;
  showSourceSelect?: boolean;
  canSourceSelect?: boolean;
  sourceSelectLabel?: string;
  sourceSelectTestId?: string;
  showExtraAction?: boolean;
  canExtraAction?: boolean;
  extraActionLabel?: string;
  extraActionTestId?: string;
  canTraceSourceOrder: boolean;
  showSourceLineColumn: boolean;
  showDeliveryNoticeSource?: boolean;
  showPartyCodeColumn?: boolean;
  partyReadonly?: boolean;
  departmentReadonly?: boolean;
  headerDraftOnly?: boolean;
  sourceLockedLines?: boolean;
  sourceFixedQuantities?: boolean;
  sourceActionsWide?: boolean;
  showCustomerMaterialCodeColumn?: boolean;
  showSupplierMaterialCodeColumn?: boolean;
  showCustomerOrderNoColumn?: boolean;
  showExecutionColumns: boolean;
  showTargetWarehouseColumn?: boolean;
  showPlanDeliveryDateColumn?: boolean;
  showStockColumns?: boolean;
  stockColumnMode?: "all" | "availableOnly";
  showLineCloseStatus?: boolean;
  enableSalesPriceBulk?: boolean;
  executionQtyLabel?: string;
  remainingQtyLabel?: string;
  qtyLabel?: string;
  stockAvailableLabel?: string;
  showExecutedQtyColumn?: boolean;
  requiredVisibleColumnKeys?: EntryColumnKey[];
  showPriceAmountColumns?: boolean;
  showProductInfoSection?: boolean;
  showPartyHeadFields?: boolean;
  showSourceOrderNoHeadField?: boolean;
  sourceOrderNoHeadReadonly?: boolean;
  showOwnerNameHeadField?: boolean;
  billDateLabel?: string;
  departmentLabel?: string;
  sourceOrderNoLabel?: string;
  entryTableColspan: number;
  entryTotalColspan: number;
  totalAmount: string;
  showTaxColumns?: boolean;
  showValidUntil?: boolean;
  batchWarehouseCode: string;
  batchPlanDeliveryDate?: string;
  activeSelector: string;
  selectorOptions: MasterOption[];
  selectorMessage?: string;
  productSelection?: ProductSelection;
  selectorCursorIndex: number;
  masterSelectorDialogOpen: boolean;
  masterSelectorDialogType: string;
  masterSelectorDialogTitle: string;
  masterSelectorDialogLabel: string;
  masterSelectorDialogKeyword: string;
  masterSelectorDialogOptions?: MasterOption[];
  knownProductOptions: MasterOption[];
  draggingLineIndex: number | null;
  highlightedSourceBillNo: string;
  highlightedSourceLineNo: number | null;
}>(), {
  lockMessage: "",
  selectorMessage: "",
  productSelection: "all",
  canOverrideLock: false,
  canRedReverse: undefined,
  showRedReverse: true,
  showVoid: true,
  canClose: false,
  canUnclose: false,
  canFreeze: false,
  canUnfreeze: false,
  showClose: true,
  showUnclose: true,
  showFreeze: true,
  showUnfreeze: true,
  showDelete: true,
  showPushDown: false,
  canPushDown: false,
  pushDownLabel: "下推",
  pushDownTestId: "push-down-document",
  showDeliveryNoticeSource: false,
  showSourceSelect: false,
  canSourceSelect: false,
  sourceSelectLabel: "选源单",
  sourceSelectTestId: "select-source-document",
  showExtraAction: false,
  canExtraAction: false,
  extraActionLabel: "执行",
  extraActionTestId: "extra-document-action",
  showValidUntil: false,
  showLineCloseStatus: true,
  enableSalesPriceBulk: false,
  showProductInfoSection: false,
  showPartyHeadFields: true,
  showSourceOrderNoHeadField: false,
  sourceOrderNoHeadReadonly: false,
  showOwnerNameHeadField: true,
  showPriceAmountColumns: true,
  showExport: true,
  showPrint: true,
  canOutput: true,
  canCreate: true,
  canEdit: true,
  partyReadonly: false,
  departmentReadonly: false,
  headerDraftOnly: false,
  sourceLockedLines: false,
  sourceFixedQuantities: false,
  sourceActionsWide: false,
  billDateLabel: "业务日期",
  departmentLabel: "部门",
  sourceOrderNoLabel: "源单号"
});

const emit = defineEmits<{
  create: [];
  save: [];
  audit: [];
  reverse: [];
  redReverse: [];
  voidDocument: [];
  closeDocument: [];
  uncloseDocument: [];
  freezeDocument: [];
  unfreezeDocument: [];
  sourceSelect: [];
  pushDown: [];
  extraAction: [];
  deleteDocument: [];
  exportDocument: [];
  printDocument: [];
  showExisting: [];
  overrideLock: [];
  openRedReverseBill: [];
  openRedSourceBill: [];
  "update:batchWarehouseCode": [value: string];
  "update:batchPlanDeliveryDate": [value: string];
  applyBatchWarehouse: [lineIndexes: number[]];
  applyBatchPlanDeliveryDate: [lineIndexes: number[]];
  markDirty: [];
  invalidateEntryPaste: [];
  markDirtyPreservingPaste: [];
  manualUnitPriceInput: [lineIndex: number];
  searchMasterOptions: [type: string, keyword: string, selectorId: string];
  handleMasterInput: [type: string, keyword: string, selectorId: string];
  handleSelectorKeydown: [event: KeyboardEvent, selectorId: string];
  openMasterSelectorDialog: [type: string, selectorId: string, keyword: string];
  closeMasterSelectorDialog: [];
  selectMasterSelectorDialogRow: [option: MasterOption];
  selectPartyOption: [option: MasterOption];
  selectLineProduct: [option: MasterOption, lineIndex: number, selectorId: string];
  selectWarehouseOption: [option: MasterOption, lineIndex: number, selectorId: string];
  selectTargetWarehouseOption: [option: MasterOption, lineIndex: number, selectorId: string];
  entryPaste: [event: ClipboardEvent, lineIndex: number, targets: EntryPasteTargets];
  traceSourceOrder: [sourceLineNo?: number, sourceOrderNo?: string];
  traceSourceDeliveryNotice: [sourceLineNo?: number, sourceNoticeNo?: string];
  openDownstreamTrace: [line: EntryLine, lineIndex: number];
  lineDragStart: [event: DragEvent, lineIndex: number];
  lineDragOver: [event: DragEvent];
  lineDrop: [lineIndex: number];
  lineDragEnd: [];
  insertLineAfter: [lineIndex: number];
  removeLine: [lineIndex: number];
  lineLifecycle: [lineNo: number, action: "close" | "unclose" | "freeze" | "unfreeze"];
  addLine: [];
  refreshStock: [];
}>();

const partySelectorId = computed(() => `${props.testPrefix}-party`);

const partyLookupOptions = computed<FieldLookupOption[]>(() => props.selectorOptions.map((option) => ({
  value: option.code,
  label: option.name,
  secondary: option.spec ?? option.unit ?? "",
  searchText: `${option.code} ${option.name} ${option.spec ?? ""} ${option.unit ?? ""}`.toLowerCase()
})));

const fieldsCollapsed = ref(false);
const productExpanded = ref(false);
const documentHeadFields = computed<FieldDefinition[]>(() => {
  if (!props.showPartyHeadFields) {
    const sourceFields: FieldDefinition[] = [
      {
        name: "billNo",
        label: "单据编号", placeholder: "保存后自动生成",
        testId: `${props.testPrefix}-bill-no`,
        readonly: true
      },
      {
        name: "billDate", type: "date",
        label: props.billDateLabel,
        testId: `${props.testPrefix}-bill-date`
      }
    ];
    if (props.showSourceOrderNoHeadField) {
      sourceFields.push({
        name: "sourceOrderNo",
        label: props.sourceOrderNoLabel,
        testId: `${props.testPrefix}-source-order-no`,
        readonly: props.sourceOrderNoHeadReadonly
      });
    }
    sourceFields.push({
      name: "department",
      label: props.departmentLabel,
      testId: `${props.testPrefix}-department`,
      readonly: props.departmentReadonly
    });
    if (props.showOwnerNameHeadField) {
      sourceFields.push({
        name: "ownerName",
        label: "录入人",
        testId: `${props.testPrefix}-owner-name`,
        readonly: true
      });
    }
    sourceFields.push({
      name: "remark",
      label: "单据备注",
      type: "textarea",
      testId: `${props.testPrefix}-remark`,
      span: 3
    });
    return sourceFields;
  }
  const fields: FieldDefinition[] = [
    {
      name: "partyCode",
      label: `${props.partyLabel}编码`,
      testId: `${props.testPrefix}-party-code`,
      lookup: props.partyReadonly ? undefined : { listKey: props.partyType },
      readonly: props.partyReadonly
    },
    {
      name: "partyName",
      label: `${props.partyLabel}名称`,
      testId: `${props.testPrefix}-party-name`,
      readonly: true
    },
    {
      name: "billDate", type: "date",
      label: props.billDateLabel,
      testId: `${props.testPrefix}-bill-date`
    }
  ];
  if (props.showValidUntil) {
    fields.push({
      name: "validUntil", type: "date",
      label: "报价有效期",
      testId: `${props.testPrefix}-valid-until`
    });
  }
  fields.push(
    {
      name: "billNo",
      label: "单据编号", placeholder: "保存后自动生成",
      testId: `${props.testPrefix}-bill-no`,
      readonly: true
    },
    {
      name: "department",
      label: props.departmentLabel,
      testId: `${props.testPrefix}-department`,
      readonly: props.departmentReadonly
    }
  );
  if (props.showOwnerNameHeadField) {
    fields.push({
      name: "ownerName",
      label: "录入人",
      testId: `${props.testPrefix}-owner-name`,
      readonly: true
    });
  }
  if (props.printType === "sales-order") {
    fields.push({ name: "customerPoNo", label: "客户订单号", testId: "sales-customer-po-no" });
  }
  fields.push({
    name: "remark",
    label: "单据备注",
    type: "textarea",
    testId: `${props.testPrefix}-remark`,
    span: 3
  });
  if (["purchase", "purchase-in"].includes(props.testPrefix)) {
    const order = ["billNo","billDate","department","partyCode","partyName"];
    const rank = (name:string) => order.includes(name) ? order.indexOf(name) : order.length;
    fields.sort((a,b) => rank(a.name) - rank(b.name));
  }
  return fields;
});

function documentHeadFieldValue(name: string) {
  const values: Record<string, string> = {
    partyCode: props.form.partyCode ?? "",
    partyName: props.form.partyName ?? "",
    sourceOrderNo: props.form.sourceOrderNo ?? "",
    billDate: props.form.billDate ?? "",
    validUntil: props.form.validUntil ?? "",
    billNo: props.form.billNo ?? "",
    department: props.form.department ?? "",
    ownerName: props.form.ownerName ?? "",
    customerPoNo: props.form.customerPoNo ?? "",
    remark: props.form.remark ?? ""
  };
  return values[name] ?? "";
}

function canEditDocumentHead() {
  return props.canEdit && !props.locked && (!props.headerDraftOnly || props.isDraft);
}

function updateDocumentHeadField(name: string, value: string) {
  if (!canEditDocumentHead()) return;
  if (name === "billDate") {
    props.form.billDate = value;
  } else if (name === "sourceOrderNo") {
    props.form.sourceOrderNo = value;
  } else if (name === "validUntil") {
    props.form.validUntil = value;
  } else if (name === "department") {
    if (props.departmentReadonly) {
      return;
    }
    props.form.department = value;
  } else if (name === "customerPoNo" && props.printType === "sales-order") {
    props.form.customerPoNo = Array.from(value).slice(0, 100).join("");
  } else if (name === "remark") {
    props.form.remark = value;
  } else {
    return;
  }
  emit("markDirty");
}

function openDocumentHeadLookup(field: FieldDefinition) {
  if (!canEditDocumentHead()) return;
  if (field.name !== "partyCode" || props.partyReadonly) {
    return;
  }
  emit("searchMasterOptions", props.partyType, props.form.partyCode, partySelectorId.value);
}

function inputDocumentHeadLookup(field: FieldDefinition, value: string) {
  if (!canEditDocumentHead()) return;
  if (field.name !== "partyCode" || props.partyReadonly) {
    return;
  }
  props.form.partyCode = value;
  emit("handleMasterInput", props.partyType, value, partySelectorId.value);
}

function keydownDocumentHeadLookup(field: FieldDefinition, event: KeyboardEvent) {
  if (!canEditDocumentHead()) return;
  if (field.name !== "partyCode" || props.partyReadonly) {
    return;
  }
  emit("handleSelectorKeydown", event, partySelectorId.value);
}

function openDocumentHeadLookupDialog(field: FieldDefinition) {
  if (!canEditDocumentHead()) return;
  if (field.name !== "partyCode" || props.partyReadonly) {
    return;
  }
  emit("openMasterSelectorDialog", props.partyType, partySelectorId.value, props.form.partyCode);
}

function selectDocumentHeadLookupOption(field: FieldDefinition, option: FieldLookupOption) {
  if (!canEditDocumentHead()) return;
  if (field.name !== "partyCode" || props.partyReadonly) {
    return;
  }
  const selected = props.selectorOptions.find((item) => item.code === option.value) ?? {
    code: option.value,
    name: option.label
  };
  emit("selectPartyOption", selected);
}
</script>
