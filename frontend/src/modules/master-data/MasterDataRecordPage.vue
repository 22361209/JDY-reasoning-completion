<template>
  <section class="master-record-page" :class="pageClasses" data-testid="master-record-page">
    <CostCardEditor v-if="canCost && showCost" :key="identity+productId" :product="productId" :code="originalCode || form.code" :name="form.name" :spec="form.spec" @dirty="markDraft">
      <template #navigation>
        <nav class="record-tabs" aria-label="物料详情">
          <button type="button" @click="returnToRecord">物料资料</button>
          <span aria-current="page">{{ rights.prices ? '算重与核价' : '参数算重' }}</span>
        </nav>
      </template>
    </CostCardEditor>
    <template v-else>
    <DocumentCommandHeader
      :title="`${pageModeTitle}${title}`"
      :show-subtitle="false"
    >
      <template #actions>
        <div class="document-identity">
          <strong :title="recordLabel">{{ recordLabel }}</strong>
          <StatusStamp :status="statusLabel" data-testid="document-status" />
        </div>
        <ActionBar document-mode master-record :audited="readOnly && isMasterDataAudited(protectedAuditStatus)" :keep-visible="['copy']" :actions="recordActions" @action="handleAction" />
      </template>
    </DocumentCommandHeader>
    <RoutingGuide v-if="masterType==='product' && persisted && productId && readOnly" active compact
      :ids="[productId]" @open="emit('openRouting',$event)" />

    <p v-if="canCost && dirtyHint && dirty" class="form-message">请先保存或放弃主档修改。</p>
    <p v-if="isAuditedMaintenance" class="master-record-maintenance-hint" data-testid="master-record-maintenance-hint">
      可维护参考价格、默认仓库、供应商和附件。管理员可调整超收与超产比例。
    </p>
    <div class="master-record-body">
      <section
        v-for="section in fieldSections"
        :key="section.title"
        class="master-record-section"
        :class="sectionClasses(section)"
        >
          <h3>{{ section.title }}</h3>

          <p v-if="masterType === 'product' && section.title === '价格与附件备注'" class="form-message" data-testid="product-reference-price-hint">
            参考价最多 6 位小数
          </p>
          <template v-if="masterType === 'product' && section.title === '价格与附件备注'">
            <p class="form-message" data-testid="product-attachment-limits">PDF 1 份 · 图片最多 5 张 · 单件 ≤10 MB，合计 ≤11 MB</p>
            <p v-if="copiedWithoutAttachments" class="form-message" data-testid="copy-product-attachments-hint">复制物料不复制图纸和图片，请重新上传。</p>
            <p v-if="!canReadAttachments" class="form-message" data-testid="product-attachment-permission">没有附件查看权限，无法读取、预览或下载。</p>
            <p v-else-if="attachmentLoading" class="form-message" data-testid="product-attachment-loading">正在读取附件…</p>
            <p v-if="attachmentError" class="form-error" data-testid="product-attachment-error">{{ attachmentError }}
              <button v-if="canReadAttachments && !attachmentVersionConflict" type="button" :disabled="attachmentLoading || saving"
                data-testid="product-attachment-retry" @click="loadProductAttachments">重试读取</button>
            </p>
          </template>
          <div v-for="(fields, index) in fieldRows(section.fields)" :key="index" class="master-record-fields"
            :class="{ 'feature-row': fields[0]?.segmented || fields[0]?.type === 'checkbox' }">
            <template v-for="field in fields" :key="field.name">
            <div v-if="isProductAttachmentField(field)" class="master-product-attachment field-wide" :data-testid="`product-attachments-${attachmentGroupFor(field)}`">
              <label>
                <span>{{ field.label }}</span>
                <span class="file-trigger">选择文件
                <input type="file" :accept="field.accept" :multiple="field.multiple" :disabled="attachmentInputDisabled(field)"
                  :data-testid="`master-record-${field.name}`" @change="selectProductAttachments(field, $event)" /></span>
              </label>
              <small>{{ field.placeholder }}</small>
              <p v-if="attachmentReading[attachmentGroupFor(field)]" class="form-message">正在读取和校验文件，完成后才会替换原附件…</p>
              <ul class="product-attachment-list">
                <li v-for="(file, index) in attachmentFiles[attachmentGroupFor(field)]" :key="file.url">
                  <span class="product-attachment-name" :title="file.name">{{ file.name }} <small>{{ attachmentSize(file.size) }}</small></span>
                  <span class="product-attachment-actions">
                    <button type="button" :data-testid="`attachment-${attachmentGroupFor(field)}-preview-${index}`" @click="previewAttachment(file)">预览</button>
                    <AppButton variant="link" @click="downloadAttachment(file)" :data-testid="`attachment-${attachmentGroupFor(field)}-download-${index}`">下载</AppButton>
                    <button type="button" :disabled="attachmentInputDisabled(field) || attachmentReading[attachmentGroupFor(field)] || !attachmentLoaded"
                      :data-testid="`attachment-${attachmentGroupFor(field)}-remove-${index}`" @click="removeProductAttachment(field, index)">移除</button>
                  </span>
                </li>
                <li v-for="(unavailable, index) in unavailableFor(field)" :key="`unavailable-${index}`" class="product-attachment-unavailable">
                  <span>{{ unavailable.name || '原附件' }}：{{ unavailable.message }}</span>
                  <button type="button" :disabled="attachmentInputDisabled(field) || attachmentReading[attachmentGroupFor(field)] || !attachmentLoaded"
                    :data-testid="`attachment-${attachmentGroupFor(field)}-remove-invalid-${index}`" @click="clearUnavailableAttachments(field)">移除不可用附件</button>
                </li>
              </ul>
              <p v-if="attachmentLoaded && !attachmentFiles[attachmentGroupFor(field)].length && !unavailableFor(field).length" class="form-message">暂无附件</p>
            </div>
            <CategoryReferenceField v-else-if="masterType === 'productCategory' && field.name === 'parentCode'"
              :key="recordId" :field="fieldWithTestId(field)" :value="form.parentCode" :self="originalCode"
              :disabled="isFieldDisabled(field)" :selected-id="form.expectedParentId" @change="(code,id) => manualUpdate(field.name,code,id)" />
            <ProductPresetField
              v-else-if="masterType === 'product' && isProductPreset(field)"
              :key="recordId + field.name" :field="fieldWithTestId(field)" :value="form[field.name]"
              :category-id="form.categoryId" :disabled="isFieldDisabled(field)" @start="beginPresetLookup(field)"
              @input="updateField(field.name, $event)" @blur="closeLookupLater(field)"
              @select="selectLookupOption(field, rowToLookupOption(field, $event))"
            />
            <CategoryBindings v-else-if="masterType === 'productName' && field.name === 'categoryIds'"
              :value="form.categoryIds" :disabled="isFieldDisabled(field)" @change="manualUpdate(field.name, $event)" />
            <FieldRenderer
              v-else
              :class="{ 'record-address': field.name === 'address', 'record-system-no': field.name === 'systemNo' }"
              :field="fieldWithTestId(field)"
              :value="form[field.name]"
              :disabled="isFieldDisabled(field)"
              :show-lookup-button="!!field.lookup" :lookup-button-title="'选择'+field.label"
              @lookup-button-click="['product','productCategory'].includes(masterType) ? openPicker(field) : openLookup(field)"
              :lookup-open="isLookupOpen(field)"
              :lookup-loading="Boolean(lookupLoading[field.name])"
              :lookup-options="filteredLookupOptions(field)"
              :lookup-message="lookupMessage(field)"
              :lookup-highlight-index="lookupHighlightIndex"
              :file-text="fileFieldText(field)"
              id-prefix="master-record"
              @update-value="manualUpdate"
              @lookup-open="openLookup"
              @lookup-input="handleLookupInput"
              @lookup-blur="closeLookupLater"
              @lookup-move="moveLookupHighlight"
              @lookup-confirm="confirmLookupHighlight"
              @lookup-select="selectLookupOption"
              @file-input="handleFileInput"
            />
            </template>
        </div>
      </section>
    </div>

    <MasterLookupDialog v-if="picker" :field="picker" @select="pickRow" @close="picker = undefined" />
    <FeedbackToast :message="displayError" data-testid="master-record-error" />

    <div v-if="attachmentPreview" class="modal-mask" data-testid="product-attachment-preview" @click.self="attachmentPreview = null">
      <div ref="previewPanel" role="dialog" aria-modal="true" :aria-label="attachmentPreview.name" class="dialog product-attachment-preview-dialog">
        <header><h3>{{ attachmentPreview.name }}</h3><ModalClose inline data-testid="product-attachment-preview-close" @close="attachmentPreview = null" /></header>
        <ProductPdfPreview v-if="attachmentPreview.type === 'application/pdf'" :file="attachmentPreview" />
        <img v-else :src="attachmentPreview.url" :alt="attachmentPreview.name" />
        <AppButton variant="link" @click="downloadAttachment(attachmentPreview)">下载原文件</AppButton>
      </div>
    </div>

    </template>
  </section>
</template>

<script setup lang="ts">
import { downloadBlob, captureOutputSession } from "../../services/outputPipeline.ts"
import { permissionReason } from "../../shared/standards/permissions/permissionReason.ts"
import { PERMISSIONS } from "../../shared/standards/permissions/permissionCatalog.generated.ts"
import StatusStamp from "../../components/ui/StatusStamp.vue"
import AppLoading from "../../components/ui/AppLoading.vue"
import { formatDecimal } from "../../shared/ui-constitution/numberFormat"
import { appFeedback } from "../../components/ui/useAppFeedback.ts";
import RoutingGuide from "../production/routing/RoutingGuide.vue";
import FeedbackToast from "../../components/FeedbackToast.vue";
import { isAcceptedFile, readFileAsDataUrl } from "./fileInput";
import { computed, defineAsyncComponent, h, onBeforeUnmount, reactive, ref, watch } from "vue";
import ActionBar from "../../components/ActionBar.vue";
import { defineAction, type ActionBarItem } from "../../components/actions/actionRegistry";
import DocumentCommandHeader from "../../components/DocumentCommandHeader.vue";
import CategoryReferenceField from "./product-category/CategoryReferenceField.vue";
import CategoryBindings from "./product/CategoryBindings.vue";
import ProductPresetField from "./product/ProductPresetField.vue";
import { isProductPreset } from "./product/presets";
import { fieldRows } from "./fieldRows";
import FieldRenderer from "../../components/fields/FieldRenderer.vue";
import { fetchProductAttachments } from "../../services/listApi";
import { productAttachmentBlob, productAttachmentFields, productAttachmentGroup, readProductAttachmentFiles,
  validateProductAttachmentGroup, validateProductAttachmentTotal, type ProductAttachmentFile,
  type ProductAttachmentGroup, type ProductAttachmentUnavailable } from "./product/attachments";
import { useMasterLookups } from "./useMasterLookups";
import MasterLookupDialog from "./MasterLookupDialog.vue";
import { canAuditMasterDraft, type MasterAuditState, isMasterDataDraft, canEditMasterDataRecord, canToggleMasterDataStatus, isMasterDataAudited, isMasterDataFieldEditable } from "./auditedMaintenance";
import type { MasterDataField } from "./types";

const ProductPdfPreview = defineAsyncComponent({
  loader: () => import("./product/ProductPdfPreview.vue"),
  delay: 0,
  timeout: 20_000,
  loadingComponent: { render: () => h(AppLoading, { "data-testid": "product-pdf-loading", variant: "spinner", label: "正在加载图纸预览" }) },
  errorComponent: { render: () => h("p", { "data-testid": "product-pdf-error", role: "alert" }, "图纸预览加载失败，请下载原文件查看。") }
});

const props = defineProps<{
  auditState: MasterAuditState;
  productId: string;
  account: string;
  recordId: string;
  originalCode?: string;
  version?: number | null;
  saving?: boolean;
  attachmentEditedGroups?: ProductAttachmentGroup[];
  canReadAttachments?: boolean;
  copiedWithoutAttachments?: boolean;
  masterType: string;
  statusUpdating: boolean;
  versionValid: boolean;
  editing: boolean;
  readOnly: boolean;
  persisted: boolean;
  dirty: boolean;
  canMaintain: boolean;
  canViewStockAlert?: boolean;
  allowDelete: boolean;
  title: string;
  fields: MasterDataField[];
  form: Record<string, string>;
  originalForm: Record<string, string>;
  error: string;
}>();

import { modalLayer } from "../workspace/overlayStack";
import CostCardEditor from "./costing/CostCardEditor.vue"
import {useCost} from "./costing/costApi"
const {rights,identity}=useCost()
function openCost(){
  if(showCost.value)return
  dirtyHint.value=props.dirty
  if(!props.dirty && !props.saving && !props.statusUpdating){showCost.value=true}
}
const showCost=ref(false)
const dirtyHint = ref(false);
const draftDirty = ref(false);
function markDraft(value: boolean) {
  draftDirty.value = value;
  emit("costDirty", props.recordId, value);
}
async function returnToRecord() {
  if (draftDirty.value && !await appFeedback.confirm({ title: "确认操作", message: "放弃未保存的算重与核价修改？", danger: true })) return;
  if (draftDirty.value) markDraft(false);
  showCost.value=false;
}
watch(() => [props.recordId, props.account, identity.value] as const, (_, [oldId]) => {
  if (draftDirty.value) emit("costDirty", oldId, false);
  showCost.value=false; draftDirty.value = false;
  dirtyHint.value = false;
});
const emit = defineEmits<{
  openRouting: [id?:string];
  costDirty: [recordId: string, value: boolean];
  cancel: [];
  newRecord: [];
  copyRecord: [];
  save: [];
  toggleStatus: [];
  audit: [];
  reverseAudit: [];
  deleteRecord: [];
  editRecord: [];
  updateField: [name: string, value: string, categoryId?: string];
  updateAttachment: [payload: { recordId: string; version: number | null; group: ProductAttachmentGroup; name: string; data: string }];
  attachmentBlocked: [recordId: string, blocked: boolean];
  attachmentBusy: [recordId: string, busy: boolean];
  openStockAlert: [];
}>();

const {
  manualUpdate, localError, picker, openPicker, pickRow, beginPresetLookup, closeLookupLater, rowToLookupOption,
  selectLookupOption, isLookupOpen, lookupLoading, filteredLookupOptions, lookupMessage, lookupHighlightIndex,
  openLookup, handleLookupInput, moveLookupHighlight, confirmLookupHighlight, requestSave, invalidateSave
} = useMasterLookups(props, {
  updateField, isFieldDisabled, isFieldVisible, isFieldRequired, clearInactiveFields,
  canSave: () => canSave.value, save: () => emit("save")
});

interface AttachmentView extends ProductAttachmentFile { url: string }
const attachmentFiles = reactive<Record<ProductAttachmentGroup, AttachmentView[]>>({ drawing: [], image: [] });
const attachmentUnavailable = ref<ProductAttachmentUnavailable[]>([]);
const attachmentReading = reactive<Record<ProductAttachmentGroup, boolean>>({ drawing: false, image: false });
const attachmentLoading = ref(false);
const attachmentLoaded = ref(false);
const attachmentError = ref("");
const attachmentVersionConflict = ref(false);
const attachmentPreview = ref<AttachmentView | null>(null);
const previewPanel = ref<HTMLElement>();
watch(previewPanel, (element, _, cleanup) => {
  if (element) cleanup(modalLayer(element, () => { attachmentPreview.value = null; }));
}, {flush:"post"});

const attachmentRevision = { drawing: 0, image: 0 };
let attachmentEpoch = 0;
let attachmentLoadSequence = 0;
let attachmentAbort: AbortController | null = null;
let attachmentLoadPromise: Promise<void> | null = null;
let attachmentRecordId = props.recordId;

const auditBlocked = computed(() => attachmentReading.drawing || attachmentReading.image
  || attachmentLoading.value || attachmentVersionConflict.value);
watch(() => [props.recordId, auditBlocked.value] as const, ([id, blocked]) => {
  emit("attachmentBlocked", id, blocked);
}, { immediate: true, flush: "sync" });
const canAudit = computed(() => !auditBlocked.value && canAuditMasterDraft(props.auditState));
const recordLabel = computed(() => {
  if (!props.persisted) return `新增${props.title}`;
  const name = props.form.name?.trim();
  return name && name !== props.originalCode ? `${name} · ${props.originalCode}` : props.originalCode || props.title;
});
const statusText = computed(() => props.form.status || "启用");
const auditStatusText = computed(() => props.form.auditStatus || "状态未知");
const canCost=computed(()=>props.persisted && props.masterType==="product" && props.productId && props.account && rights.value.read && auditStatusText.value==="已审核" && statusText.value==="启用")
const statusLabel = computed(() => `${statusText.value} / ${auditStatusText.value}`);
const protectedAuditStatus = computed(() => props.persisted ? props.originalForm.auditStatus || props.form.auditStatus : "草稿");
const isAuditedMaintenance = computed(() => props.masterType === "product" && isMasterDataAudited(protectedAuditStatus.value));
const canEdit = computed(() => props.canMaintain && props.versionValid && canEditMasterDataRecord(props.masterType, protectedAuditStatus.value));
const canSave = computed(() => canEdit.value && !props.readOnly && !props.statusUpdating && !props.saving
  && !attachmentReading.drawing && !attachmentReading.image && !attachmentVersionConflict.value);
const canEditSavedDraft = computed(() => props.persisted && props.versionValid && !props.statusUpdating && !props.saving
  && !attachmentReading.drawing && !attachmentReading.image && props.allowDelete && !props.dirty && isMasterDataDraft(protectedAuditStatus.value));
const canToggleStatus = computed(() => props.versionValid && !props.statusUpdating && !props.saving
  && !attachmentReading.drawing && !attachmentReading.image && canToggleMasterDataStatus({ persisted: props.persisted, canMaintain: props.canMaintain, dirty: props.dirty }));
const statusActionLabel = computed(() => statusText.value === "禁用" ? "启用" : "停用");
const pageModeTitle = computed(() => props.readOnly ? "查看" : isAuditedMaintenance.value ? "维护" : props.editing ? "编辑" : "新增");
const displayError = computed(() => localError.value || props.error);
const pageClasses = computed(() => ({
  "master-record-page--category": props.masterType === "productCategory",
  "master-record-page--directory": ["customer", "supplier", "warehouse"].includes(props.masterType),
  "master-record-page--product": props.recordId.startsWith("product-master-list")
}));
const recordActions = computed<ActionBarItem[]>(() => [
  defineAction("create", { title: props.canMaintain ? undefined : permissionReason(props.masterType === "product" ? PERMISSIONS.MASTER_PRODUCT_WRITE : PERMISSIONS.MASTER_DATA_MANAGE), enabled: props.canMaintain, testId: "master-record-new" }),
  defineAction("copy", { label: "复制新增", order: 16, testId: "master-record-copy",
    visible: props.masterType === "product" && props.persisted && props.canMaintain,
    enabled: !props.dirty && props.versionValid }),
  defineAction("edit", {
    label: isAuditedMaintenance.value ? "维护" : "编辑",
    visible: props.readOnly && (!props.canMaintain || canEdit.value),
    enabled: canEdit.value,
    title: !props.canMaintain ? permissionReason(props.masterType === "product" ? PERMISSIONS.MASTER_PRODUCT_WRITE : PERMISSIONS.MASTER_DATA_MANAGE) : isMasterDataAudited(protectedAuditStatus.value) && !isAuditedMaintenance.value
      ? props.masterType === "productCategory" ? "已审核分类可直接改名或修改默认项，调整上级请先反审核" : "已审核资料请先反审核"
      : undefined,
    testId: "master-record-edit"
  }),
  defineAction("save", { visible: !props.readOnly, title: props.canMaintain ? undefined : permissionReason(props.masterType === "product" ? PERMISSIONS.MASTER_PRODUCT_WRITE : PERMISSIONS.MASTER_DATA_MANAGE), label: "保存", enabled: canSave.value, testId: "master-record-save" }),
  defineAction("audit", {
    visible: !props.readOnly || isMasterDataDraft(protectedAuditStatus.value),
    title: props.auditState.canMaintain ? undefined : permissionReason(props.masterType === "product" ? PERMISSIONS.MASTER_PRODUCT_AUDIT : PERMISSIONS.MASTER_DATA_MANAGE),
    enabled: canAudit.value, testId: "master-record-audit"
  }),
  defineAction("reverse", { title: props.auditState.canMaintain ? undefined : permissionReason(props.masterType === "product" ? PERMISSIONS.MASTER_PRODUCT_AUDIT : PERMISSIONS.MASTER_DATA_MANAGE), visible: props.auditState.canMaintain, enabled: props.versionValid && props.auditState.canMaintain && props.persisted && !props.dirty && auditStatusText.value === "已审核", testId: "master-record-reverse-audit" }),
  defineAction(statusText.value === "禁用" ? "enable" : "disable", { visible: props.canMaintain, enabled: canToggleStatus.value, label: statusActionLabel.value, testId: "master-record-toggle-status" }),
  defineAction("delete", { visible: props.allowDelete, enabled: canEditSavedDraft.value, testId: "master-record-delete" }),
  defineAction("cost", { visible: Boolean(canCost.value), label: rights.value.prices ? "算重与核价" : "参数算重", order: 175 }),
  defineAction("stockAlert", {
    label: "库存预警", order: 180,
    visible: props.masterType === "product" && props.persisted && props.canViewStockAlert === true,
    enabled: props.canViewStockAlert === true,
    testId: "master-record-stock-alert"
  }),
  defineAction("cancel", { visible: !props.readOnly || !isMasterDataAudited(protectedAuditStatus.value), enabled: true, testId: "master-record-cancel" })
].map((action) => ({ ...action, enabled: action.enabled !== false && !props.statusUpdating && !props.saving
  && (action.key === "cancel" || (!attachmentReading.drawing && !attachmentReading.image)) })));

const fieldSections = computed(() => {
  const groups: { title: string; fields: MasterDataField[] }[] = [];
  props.fields.forEach((field) => {
    if (field.name === "status" || field.hidden || !isFieldVisible(field)) {
      return;
    }
    const directory = ["warehouse", "supplier", "customer"].includes(props.masterType);
    const title = directory && (props.masterType === "warehouse" || field.name === "remark")
      ? (props.masterType === "warehouse" ? "基本信息" : "联系方式") : field.section || "基本信息";
    let group = groups.find((item) => item.title === title);
    if (!group) {
      group = { title, fields: [] };
      groups.push(group);
    }
    group.fields.push(field);
  });
  return groups.map(group => {
    const remarkOnly = group.fields.length === 1 && group.fields[0].name === "remark";
    return { ...group, remarkOnly, title: remarkOnly ? "备注" : group.title };
  });
});

function sectionClasses(section: { remarkOnly: boolean; fields: MasterDataField[] }) {
  return {
    "section-remark": section.remarkOnly,
    "section-checkboxes": section.fields.length > 0 && section.fields.every((field) => field.type === "checkbox")
  };
}

function fieldWithTestId(field: MasterDataField): MasterDataField {
  const fieldWithRequired = { ...field, required: isFieldRequired(field),
    placeholder: props.readOnly ? "" : field.placeholder };
  return field.testId ? fieldWithRequired : { ...fieldWithRequired, testId: `master-record-${field.name}` };
}

function conditionMatches(condition: MasterDataField["visibleWhen"] | MasterDataField["requiredWhen"]) {
  return !condition || condition.values.includes(String(props.form[condition.field] ?? ""));
}

function isFieldVisible(field: MasterDataField) {
  return conditionMatches(field.visibleWhen);
}

function isFieldRequired(field: MasterDataField) {
  return Boolean(field.required || (props.editing && field.requiredWhenEditing) || (field.requiredWhen && conditionMatches(field.requiredWhen)));
}

function clearInactiveFields() {
  props.fields.forEach((field) => {
    if (!isFieldDisabled(field) && field.clearWhenHidden && !isFieldVisible(field) && String(props.form[field.name] ?? "")) {
      updateField(field.name, "");
    }
  });
}

function handleAction(key: string) {
  const action = recordActions.value.find((item) => item.key === key);
  if (!action || action.enabled === false || action.visible === false) {
    return;
  }
  const handlers: Record<string, () => void> = {
    create: () => emit("newRecord"),
    copy: () => emit("copyRecord"),
    edit: () => emit("editRecord"),
    save: requestSave,
    audit: () => emit("audit"),
    reverse: () => emit("reverseAudit"),
    enable: () => emit("toggleStatus"),
    disable: () => emit("toggleStatus"),
    delete: () => emit("deleteRecord"),
    cancel: () => emit("cancel"),
    cost: openCost,
    stockAlert: () => emit("openStockAlert")
  };
  if (key !== "save") invalidateSave();
  handlers[key]?.();
}

function isFieldDisabled(field: MasterDataField) {
  return Boolean(!props.canMaintain || props.readOnly || props.statusUpdating || props.saving
    || !isMasterDataFieldEditable(props.masterType, protectedAuditStatus.value, field.name)
    || field.readonly || (props.editing && field.readonlyWhenEditing));
}

function updateField(name: string, value: string, categoryId?: string) {
  const field = props.fields.find((item) => item.name === name || item.fileDataName === name);
  if (!field || isFieldDisabled(field) || !isMasterDataFieldEditable(props.masterType, protectedAuditStatus.value, name)) {
    return;
  }
  emit("updateField", name, value, categoryId);
}

function isProductAttachmentField(field: MasterDataField) {
  return props.masterType === "product" && productAttachmentGroup(field.name) !== null;
}

function attachmentGroupFor(field: MasterDataField): ProductAttachmentGroup {
  return productAttachmentGroup(field.name) ?? "drawing";
}

function unavailableFor(field: MasterDataField) {
  return attachmentUnavailable.value.filter(file => file.field === field.name);
}

function attachmentSize(size: number) {
  return size < 1024 * 1024 ? `${Math.ceil(size / 1024)} KB` : `${formatDecimal(size / (1024 * 1024), "fileSize", 2)} MB`;
}

function attachmentInputDisabled(field: MasterDataField) {
  return isFieldDisabled(field) || !props.canReadAttachments || !props.versionValid || attachmentVersionConflict.value;
}

function clearAttachmentViews(group: ProductAttachmentGroup) {
  if (attachmentFiles[group].some(file => file.url === attachmentPreview.value?.url)) attachmentPreview.value = null;
  for (const file of attachmentFiles[group]) URL.revokeObjectURL(file.url);
  attachmentFiles[group] = [];
}

function downloadAttachment(file: AttachmentView) {
  const session = captureOutputSession();
  if (!session.current() || props.account !== session.account) {
    appFeedback.error(session.identity ? "当前账套已变更，请刷新后重试" : "登录已失效，请重新登录后重试", { position: "right" });
    return;
  }
  try { downloadBlob(productAttachmentBlob(file), file.name); }
  catch { appFeedback.error("附件读取失败，请重新打开资料后重试", { position: "right" }); }
}

function setAttachmentViews(group: ProductAttachmentGroup, files: ProductAttachmentFile[]) {
  const next: AttachmentView[] = [];
  try {
    for (const file of files) next.push({ ...file, url: /* image-preview */ URL.createObjectURL(productAttachmentBlob(file)) });
  } catch (error) {
    for (const file of next) URL.revokeObjectURL(file.url);
    throw error;
  }
  clearAttachmentViews(group);
  attachmentFiles[group] = next;
}

function groupHasLocalEdits(group: ProductAttachmentGroup) {
  const fields = productAttachmentFields[group];
  return Boolean(props.attachmentEditedGroups?.includes(group))
    || String(props.form[fields.name] ?? "") !== String(props.originalForm[fields.name] ?? "")
    || String(props.form[fields.data] ?? "") !== String(props.originalForm[fields.data] ?? "");
}

function resetProductAttachments() {
  emit("attachmentBusy", attachmentRecordId, false);
  attachmentRecordId = props.recordId;
  attachmentEpoch += 1;
  attachmentLoadSequence += 1;
  attachmentAbort?.abort();
  attachmentAbort = null;
  attachmentLoadPromise = null;
  attachmentPreview.value = null;
  attachmentUnavailable.value = [];
  attachmentError.value = "";
  attachmentVersionConflict.value = false;
  attachmentLoading.value = false;
  attachmentLoaded.value = !props.persisted;
  for (const group of ["drawing", "image"] as const) {
    attachmentRevision[group] += 1;
    attachmentReading[group] = false;
    clearAttachmentViews(group);
    if (props.masterType === "product" && props.canReadAttachments && groupHasLocalEdits(group)) {
      try {
        const raw = props.form[productAttachmentFields[group].data];
        setAttachmentViews(group, validateProductAttachmentGroup(raw ? JSON.parse(raw) : [], group));
      } catch { attachmentError.value = "未保存附件内容不可用，请重新上传。"; }
    }
  }
  if (props.masterType === "product" && props.persisted && props.canReadAttachments) void loadProductAttachments();
}

async function loadProductAttachments() {
  if (props.masterType !== "product" || !props.persisted || !props.canReadAttachments) return;
  const code = props.originalCode ?? "";
  const version = props.version;
  if (!code || version === null || version === undefined || !props.versionValid) {
    attachmentVersionConflict.value = true;
    attachmentError.value = "资料版本失效，请关闭此页并刷新列表后重新打开。";
    return;
  }
  const epoch = attachmentEpoch;
  const recordId = props.recordId;
  const sequence = ++attachmentLoadSequence;
  attachmentAbort?.abort();
  const controller = new AbortController();
  attachmentAbort = controller;
  attachmentLoading.value = true;
  attachmentError.value = "";
  const operation = (async () => {
    try {
      const result = await fetchProductAttachments(code, version, controller.signal);
      if (epoch !== attachmentEpoch || sequence !== attachmentLoadSequence || props.recordId !== recordId
        || props.originalCode !== code || props.version !== version) return;
      if (!result.ok || !result.data) {
        attachmentLoaded.value = false;
        attachmentVersionConflict.value = result.status === 409;
        throw new Error(result.status === 409 ? "资料已更新，请关闭此页并刷新列表后重新打开，避免混用附件版本。" : result.message);
      }
      if (result.data.code !== code || result.data.version !== version || !Array.isArray(result.data.unavailable)) {
        throw new Error("附件版本或返回内容不正确，请重新读取。");
      }
      const drawing = validateProductAttachmentGroup(result.data.drawingFiles, "drawing");
      const images = validateProductAttachmentGroup(result.data.imageFiles, "image");
      validateProductAttachmentTotal(drawing, images);
      if (result.data.unavailable.some(file => !file || !productAttachmentGroup(file.field)
        || typeof file.name !== "string" || typeof file.message !== "string")) {
        throw new Error("附件不可用信息格式不正确。");
      }
      for (const group of ["drawing", "image"] as const) {
        if (groupHasLocalEdits(group)) continue;
        setAttachmentViews(group, group === "drawing" ? drawing : images);
        const field = productAttachmentFields[group].name;
        attachmentUnavailable.value = [
          ...attachmentUnavailable.value.filter(file => file.field !== field),
          ...result.data.unavailable.filter(file => file.field === field)
        ];
      }
      attachmentLoaded.value = true;
    } catch (error) {
      if (epoch !== attachmentEpoch || sequence !== attachmentLoadSequence || props.recordId !== recordId
        || props.originalCode !== code || props.version !== version) return;
      attachmentLoaded.value = false;
      attachmentError.value = error instanceof Error ? error.message : "附件读取失败，请重试。";
    } finally {
      if (epoch === attachmentEpoch && sequence === attachmentLoadSequence) attachmentLoading.value = false;
    }
  })();
  attachmentLoadPromise = operation;
  await operation;
}

function commitProductAttachmentGroup(group: ProductAttachmentGroup, files: ProductAttachmentFile[]) {
  validateProductAttachmentTotal(group === "drawing" ? files : attachmentFiles.drawing, group === "image" ? files : attachmentFiles.image);
  setAttachmentViews(group, files);
  attachmentUnavailable.value = attachmentUnavailable.value.filter(file => file.field !== productAttachmentFields[group].name);
  emit("updateAttachment", { recordId: props.recordId, version: props.version ?? null, group,
    name: files.map(file => file.name).join("; "), data: files.length ? JSON.stringify(files) : "" });
  localError.value = "";
}

async function selectProductAttachments(field: MasterDataField, event: Event) {
  const input = event.target as HTMLInputElement;
  const files = Array.from(input.files ?? []);
  input.value = "";
  if (!files.length || attachmentInputDisabled(field)) return;
  const group = attachmentGroupFor(field);
  const epoch = attachmentEpoch;
  const revision = ++attachmentRevision[group];
  const recordId = props.recordId;
  const version = props.version;
  const loadPromise = attachmentLoadPromise;
  invalidateSave();
  attachmentReading[group] = true;
  emit("attachmentBusy", recordId, true);
  try {
    const contents = await readProductAttachmentFiles(files, group);
    if (loadPromise) await loadPromise;
    if (epoch !== attachmentEpoch || revision !== attachmentRevision[group] || props.recordId !== recordId
      || props.version !== version || attachmentInputDisabled(field)) return;
    if (!attachmentLoaded.value) throw new Error("请先成功读取当前附件，再替换文件；原附件未改变。");
    commitProductAttachmentGroup(group, contents);
  } catch (error) {
    if (epoch === attachmentEpoch && revision === attachmentRevision[group]) {
      localError.value = error instanceof Error ? error.message : "附件读取失败，原附件未改变。";
    }
  } finally {
    if (epoch === attachmentEpoch && revision === attachmentRevision[group]) {
      attachmentReading[group] = false;
      emit("attachmentBusy", recordId, attachmentReading.drawing || attachmentReading.image);
    }
  }
}

function removeProductAttachment(field: MasterDataField, index: number) {
  const group = attachmentGroupFor(field);
  if (attachmentInputDisabled(field) || attachmentReading[group] || !attachmentLoaded.value) return;
  attachmentRevision[group] += 1;
  invalidateSave();
  commitProductAttachmentGroup(group, attachmentFiles[group].filter((_, position) => position !== index)
    .map(({ name, type, size, data }) => ({ name, type, size, data })));
}

function clearUnavailableAttachments(field: MasterDataField) {
  const group = attachmentGroupFor(field);
  if (attachmentInputDisabled(field) || attachmentReading[group] || !attachmentLoaded.value) return;
  attachmentRevision[group] += 1;
  invalidateSave();
  commitProductAttachmentGroup(group, []);
}

function previewAttachment(file: AttachmentView) {
  attachmentPreview.value = file;
}

watch(() => [props.recordId, props.originalCode, props.version, props.canReadAttachments], resetProductAttachments, { immediate: true });

onBeforeUnmount(() => {
  attachmentEpoch += 1;
  attachmentAbort?.abort();
  emit("attachmentBusy", attachmentRecordId, false);
  clearAttachmentViews("drawing");
  clearAttachmentViews("image");
});

async function handleFileInput(field: MasterDataField, event: Event) {
  if (isFieldDisabled(field)) {
    return;
  }
  const input = event.target as HTMLInputElement;
  const files = Array.from(input.files ?? []);
  if (!files.length) {
    return;
  }
  const maxFiles = field.maxFiles ?? (field.multiple ? files.length : 1);
  if (files.length > maxFiles) {
    localError.value = `${field.label}最多上传 ${maxFiles} 个文件。`;
    input.value = "";
    return;
  }
  const rejectedFile = files.find((file) => !isAcceptedFile(field, file));
  if (rejectedFile) {
    localError.value = `${field.label}文件格式不符合要求：${rejectedFile.name}`;
    input.value = "";
    return;
  }

  localError.value = "";
  const recordId = props.recordId;
  updateField(field.name, files.map((file) => file.name).join("; "));
  if (field.fileDataName) {
    try {
      const encodedFiles = await Promise.all(files.map(async (file) => ({
        name: file.name,
        type: file.type,
        size: file.size,
        data: await readFileAsDataUrl(file)
      })));
      if (props.recordId === recordId) {
        updateField(field.fileDataName, JSON.stringify(encodedFiles));
      }
    } catch {
      localError.value = `${field.label}读取失败，请重新选择文件。`;
      input.value = "";
    }
  }
}

function fileFieldText(field: MasterDataField) {
  return String(props.form[field.name] ?? "").trim() || field.placeholder || "选择文件";
}

watch(
  () => props.fields
    .filter((field) => field.clearWhenHidden && field.visibleWhen)
    .map((field) => `${field.name}:${props.form[field.visibleWhen!.field] ?? ""}`)
    .join("|"),
  clearInactiveFields
);
</script>

<style scoped>
.master-record-page--directory .master-record-section:not(.section-checkboxes) .master-record-fields {
  grid-template-columns:repeat(4,minmax(0,1fr))
}
.master-record-page--directory .master-record-fields :is(.record-system-no,.record-address) { grid-column:auto }
.master-record-page--directory .master-record-fields .record-address:nth-child(2) { grid-column:2/-1 }
.master-record-page--directory .master-record-fields .record-address:nth-child(3) { grid-column:3/-1 }
@media (max-width:1150px) {
  .master-record-page--directory .master-record-section:not(.section-checkboxes) .master-record-fields { grid-template-columns:repeat(2,minmax(0,1fr)) }
  .master-record-page--directory .master-record-fields .record-address:nth-child(3) { grid-column:1/-1 }
}
.section-remark :deep(label > span:first-child) { position:absolute; width:1px; height:1px; clip-path:inset(50%) }
.record-dirty { color:var(--uc-pending); font-size:12px }
.master-record-page :deep(.master-record-fields :is(input:not([type=checkbox],[type=file],.reference-search),select,textarea)) {
  border:0; border-bottom:1px solid var(--doc-field-line, #718299); border-radius:0; background:transparent;
  padding-inline:2px; color:var(--uc-ink); opacity:1; font-size:13px; width:100%; max-width:100%
}
.master-record-page--category :deep(.master-record-fields :is(input:not([type=checkbox],[type=file],.reference-search),select,textarea,.preset-switch button[aria-pressed=false])) {
  border-color:#738294
}
.master-record-page.master-record-page--category :deep(.master-record-fields .master-lookup-control:has(> .master-selector__open):not(:focus-within)) {
  border-color:#738294
}
.master-record-page :deep(.master-record-fields :is(input:not(.reference-search),select,textarea):focus-visible) { border-color:var(--uc-primary); box-shadow:0 1px var(--uc-primary); outline:0 }
.master-record-page :deep(.master-record-fields .master-lookup-control:has(.master-selector__open) > input) { padding-right:30px }
.master-record-page :deep(.master-record-fields textarea) { resize:both }
.master-record-page .master-record-fields li button {
  background:transparent; border:0; color:#084f9e; padding:2px 4px; font-size:12px
}
.master-record-maintenance-hint {
  margin: 0;
  padding: 10px 14px;
  border: 1px solid #bed7ef;
  border-radius: 4px;
  background: #f2f8fe;
  color: #284b6c;
  line-height: 1.6;
}
.master-record-page { min-height:0; height:auto; align-self:stretch; flex:0 1 auto; overflow:auto }
.master-record-body { align-content:start }
.feature-row :deep(.preset-switch button) { padding-inline:3px; min-width:0 }
[data-testid="product-reference-price-hint"], [data-testid="product-attachment-limits"] { display:inline-block }
</style>

<style scoped>
.master-record-page:has(> .cost.editor) { display:flex; flex-direction:column; height:100%; min-height:0 }
.master-record-page > .cost.editor { flex:1 }
.record-tabs { display: flex; gap: 10px; align-items: center; white-space: nowrap; }
.record-tabs button { background: transparent; border: 1px solid var(--uc-border); border-radius: 4px; }
.record-tabs span { color: var(--uc-primary); font-weight: 600; }
</style>
