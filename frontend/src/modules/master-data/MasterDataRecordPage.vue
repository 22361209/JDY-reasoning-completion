<template>
  <section class="master-record-page" :class="pageClasses" data-testid="master-record-page">
    <nav v-if="canCost && showCost" class="record-tabs">
      <button type="button" :class="{selected: !showCost}" @click="returnToRecord">物料资料</button>
      <button v-if="canCost" type="button" :class="{selected:showCost}" @click="openCost">{{rights.prices?'算重与核价':'参数算重'}}</button>
      <span v-if="dirtyHint && dirty">{{showCost ? "请先保存或放弃算重卡修改。" : "请先保存或放弃主档修改。"}}</span>
    </nav>
    <CostCardEditor v-if="canCost && showCost" :key="identity+productId" :product="productId" :code="originalCode || form.code" :name="form.name" :spec="form.spec" @dirty="markDraft"/>
    <template v-else>
    <DocumentCommandHeader
      :title="`${pageModeTitle}${title}`"
      :show-subtitle="false"
    >
      <template #actions>
        <div class="document-identity">
          <strong :title="recordLabel">{{ recordLabel }}</strong>
          <DocStamp :label="statusLabel" :tone="stampTone" data-testid="document-status" />
          <span v-if="dirty" class="dirty-tip" data-testid="master-record-dirty-hint">未保存</span>
        </div>
        <ActionBar document-mode :actions="recordActions" @action="handleAction" />
      </template>
    </DocumentCommandHeader>

    <p v-if="canCost && dirtyHint && dirty" class="form-message">请先保存或放弃主档修改。</p>
    <p v-if="isAuditedMaintenance" class="master-record-maintenance-hint" data-testid="master-record-maintenance-hint">
      此物料已审核，可维护参考价格、默认仓库、供应商、库存预警和附件。管理员还可调整采购超收与生产超产比例。保存后仍为已审核，历史单据和已冻结 BOM 保持不变。
    </p>
    <div class="master-record-body">
      <section
        v-for="section in fieldSections"
        :key="section.title"
        class="master-record-section"
        :class="sectionClasses(section)"
        >
          <h3>{{ section.title }}</h3>
          <p v-if="masterType === 'product' && section.title === '价格设置'" class="form-message" data-testid="product-reference-price-hint">
            三项价格均为参考值，最多保留六位小数；参考成本不参与成本核算，最低销售价不触发审批。
          </p>
          <template v-if="masterType === 'product' && section.title === '附件'">
            <p class="form-message" data-testid="product-attachment-limits">图纸最多1份PDF，图片最多5张PNG/JPEG；单文件不超过 10 MB，全部附件合计不超过 11 MB。图片不超过2500万像素、单边16384像素。选择文件将替换当前组，保存后生效。</p>
            <p v-if="copiedWithoutAttachments" class="form-message" data-testid="copy-product-attachments-hint">复制物料不复制图纸和图片，请重新上传。</p>
            <p v-if="!canReadAttachments" class="form-message" data-testid="product-attachment-permission">没有附件查看权限，无法读取、预览或下载。</p>
            <p v-else-if="attachmentLoading" class="form-message" data-testid="product-attachment-loading">正在读取附件…</p>
            <p v-if="attachmentError" class="form-error" data-testid="product-attachment-error">{{ attachmentError }}
              <button v-if="canReadAttachments && !attachmentVersionConflict" type="button" :disabled="attachmentLoading || saving"
                data-testid="product-attachment-retry" @click="loadProductAttachments">重试读取</button>
            </p>
          </template>
          <div class="master-record-fields">
            <template v-for="field in section.fields" :key="field.name">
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
                    <a :href="file.url" :download="file.name" :data-testid="`attachment-${attachmentGroupFor(field)}-download-${index}`">下载</a>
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
            <ProductPresetField
              v-else-if="masterType === 'product' && isProductPreset(field)"
              :key="recordId + field.name" :field="fieldWithTestId(field)" :value="form[field.name]"
              :disabled="isFieldDisabled(field)" @start="beginPresetLookup(field)"
              @input="updateField(field.name, $event)" @blur="closeLookupLater(field)"
              @select="selectLookupOption(field, rowToLookupOption(field, $event))"
            />
            <FieldRenderer
              v-else
              :class="{ 'record-address': field.name === 'address', 'record-system-no': field.name === 'systemNo' }"
              :field="fieldWithTestId(field)"
              :value="form[field.name]"
              :disabled="isFieldDisabled(field)"
              :show-lookup-button="!!field.lookup" :lookup-button-title="'选择'+field.label"
              @lookup-button-click="openLookup"
              :lookup-open="isLookupOpen(field)"
              :lookup-loading="Boolean(lookupLoading[field.name])"
              :lookup-options="filteredLookupOptions(field)"
              :lookup-message="lookupMessage(field)"
              :lookup-highlight-index="lookupHighlightIndex"
              :file-text="fileFieldText(field)"
              id-prefix="master-record"
              @update-value="updateField"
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

    <FeedbackToast :message="displayError" data-testid="master-record-error" />

    <div v-if="attachmentPreview" class="modal-mask" data-testid="product-attachment-preview" @click.self="attachmentPreview = null">
      <div ref="previewPanel" role="dialog" aria-modal="true" :aria-label="attachmentPreview.name" class="dialog product-attachment-preview-dialog">
        <header><h3>{{ attachmentPreview.name }}</h3><ModalClose inline data-testid="product-attachment-preview-close" @close="attachmentPreview = null" /></header>
        <ProductPdfPreview v-if="attachmentPreview.type === 'application/pdf'" :file="attachmentPreview" />
        <img v-else :src="attachmentPreview.url" :alt="attachmentPreview.name" />
        <a :href="attachmentPreview.url" :download="attachmentPreview.name">下载原文件</a>
      </div>
    </div>

    </template>
  </section>
</template>

<script setup lang="ts">
import FeedbackToast from "../../components/FeedbackToast.vue";
import { isAcceptedFile, readFileAsDataUrl } from "./fileInput";
import { computed, defineAsyncComponent, h, onBeforeUnmount, reactive, ref, watch } from "vue";
import ActionBar from "../../components/ActionBar.vue";
import { defineAction, type ActionBarItem } from "../../components/actions/actionRegistry";
import DocStamp from "../../shared/ui-constitution/DocStamp.vue";
import DocumentCommandHeader from "../../components/DocumentCommandHeader.vue";
import ProductPresetField from "./product/ProductPresetField.vue";
import { isProductPreset } from "./product/presets";
import FieldRenderer from "../../components/fields/FieldRenderer.vue";
import { fetchProductAttachments } from "../../services/listApi";
import { productAttachmentBlob, productAttachmentFields, productAttachmentGroup, readProductAttachmentFiles,
  validateProductAttachmentGroup, validateProductAttachmentTotal, type ProductAttachmentFile,
  type ProductAttachmentGroup, type ProductAttachmentUnavailable } from "./product/attachments";
import { fetchCasefoldCandidateRows, fetchMasterCandidates } from "../../services/masterCandidateApi";
import { canAuditMasterDraft, type MasterAuditState, isMasterDataDraft, canEditMasterDataRecord, canToggleMasterDataStatus, isMasterDataAudited, isMasterDataFieldEditable } from "./auditedMaintenance";
import type { MasterDataField } from "./types";

const ProductPdfPreview = defineAsyncComponent({
  loader: () => import("./product/ProductPdfPreview.vue"),
  delay: 0,
  timeout: 20_000,
  loadingComponent: { render: () => h("p", { "data-testid": "product-pdf-loading", role: "status" }, "正在加载图纸预览…") },
  errorComponent: { render: () => h("p", { "data-testid": "product-pdf-error", role: "alert" }, "图纸预览加载失败，请下载原文件查看。") }
});

interface LookupOption {
  categoryId?: string;
  value: string;
  label: string;
  secondary: string;
  searchText: string;
}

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
function returnToRecord() {
  if (draftDirty.value && !window.confirm("放弃未保存的算重与核价修改？")) return;
  if (draftDirty.value) markDraft(false);
  showCost.value=false;
}
watch(() => [props.recordId, props.account, identity.value] as const, (_, [oldId]) => {
  if (draftDirty.value) emit("costDirty", oldId, false);
  showCost.value=false; draftDirty.value = false;
  dirtyHint.value = false;
});
const emit = defineEmits<{
  costDirty: [recordId: string, value: boolean];
  cancel: [];
  newRecord: [];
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

const lookupOptions = reactive<Record<string, LookupOption[]>>({});
const lookupTotals = reactive<Record<string, number>>({});
const lookupLoading = reactive<Record<string, boolean>>({});
const activeLookupField = ref("");
const lookupHighlightIndex = ref(0);
const localError = ref("");
const lookupRequestSeq: Record<string, number> = {};
const lookupLoadingRequestSeq: Record<string, number | undefined> = {};
const lookupValidationSeq: Record<string, number> = {};
const lookupQueryTimers: Record<string, number | undefined> = {};
let saveValidationSeq = 0;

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
  if (!props.persisted) return `新建${props.title}`;
  const name = props.form.name?.trim();
  return name && name !== props.originalCode ? `${name} · ${props.originalCode}` : props.originalCode || props.title;
});
const statusText = computed(() => props.form.status || "启用");
const auditStatusText = computed(() => props.form.auditStatus || "状态未知");
const canCost=computed(()=>props.persisted && props.masterType==="product" && props.productId && props.account && rights.value.read && auditStatusText.value==="已审核" && statusText.value==="启用")
const statusLabel = computed(() => `${statusText.value} / ${auditStatusText.value}`);
const stampTone = computed(() => statusText.value === "禁用" ? "danger" :
  isMasterDataAudited(auditStatusText.value) ? "success" : isMasterDataDraft(auditStatusText.value) ? "pending" : "muted");
const protectedAuditStatus = computed(() => props.persisted ? props.originalForm.auditStatus || props.form.auditStatus : "草稿");
const isAuditedMaintenance = computed(() => props.masterType === "product" && isMasterDataAudited(protectedAuditStatus.value));
const canEdit = computed(() => props.canMaintain && props.versionValid && canEditMasterDataRecord(props.masterType, protectedAuditStatus.value));
const canSave = computed(() => canEdit.value && !props.readOnly && !props.statusUpdating && !props.saving
  && !attachmentReading.drawing && !attachmentReading.image && !attachmentVersionConflict.value);
const canEditSavedDraft = computed(() => props.persisted && props.versionValid && !props.statusUpdating && !props.saving
  && !attachmentReading.drawing && !attachmentReading.image && props.canMaintain && !props.readOnly && !props.dirty && props.editing && !isMasterDataAudited(protectedAuditStatus.value));
const canToggleStatus = computed(() => props.versionValid && !props.statusUpdating && !props.saving
  && !attachmentReading.drawing && !attachmentReading.image && canToggleMasterDataStatus({ persisted: props.persisted, canMaintain: props.canMaintain, dirty: props.dirty }));
const statusActionLabel = computed(() => statusText.value === "禁用" ? "启用" : "禁用");
const pageModeTitle = computed(() => props.readOnly ? "查看" : isAuditedMaintenance.value ? "维护" : props.editing ? "编辑" : "新增");
const displayError = computed(() => localError.value || props.error);
const pageClasses = computed(() => ({
  "master-record-page--directory": ["customer", "supplier", "warehouse"].includes(props.masterType),
  "master-record-page--product": props.recordId.startsWith("product-master-list")
}));
const recordActions = computed<ActionBarItem[]>(() => [
  defineAction("create", { enabled: props.canMaintain, testId: "master-record-new" }),
  defineAction("edit", {
    label: isAuditedMaintenance.value ? "维护" : "编辑",
    visible: props.readOnly,
    enabled: canEdit.value,
    title: props.canMaintain && isMasterDataAudited(protectedAuditStatus.value) && !isAuditedMaintenance.value
      ? "已审核资料请先在更多中反审核" : undefined,
    testId: "master-record-edit"
  }),
  defineAction("save", { visible: !props.readOnly, label: "保存", enabled: canSave.value, testId: "master-record-save" }),
  defineAction("audit", {
    visible: props.canMaintain && (!props.readOnly || isMasterDataDraft(protectedAuditStatus.value)),
    enabled: canAudit.value, testId: "master-record-audit"
  }),
  defineAction("reverse", { enabled: props.versionValid && props.canMaintain && props.persisted && !props.dirty && auditStatusText.value === "已审核", testId: "master-record-reverse-audit" }),
  defineAction(statusText.value === "禁用" ? "enable" : "disable", { enabled: canToggleStatus.value, label: statusActionLabel.value, testId: "master-record-toggle-status" }),
  defineAction("delete", { visible: props.allowDelete, enabled: canEditSavedDraft.value, testId: "master-record-delete" }),
  defineAction("cost", { visible: Boolean(canCost.value), label: rights.value.prices ? "算重与核价" : "参数算重", order: 175 }),
  defineAction("stockAlert", {
    label: "库存预警", order: 180,
    visible: props.masterType === "product" && props.persisted,
    enabled: props.canViewStockAlert === true,
    testId: "master-record-stock-alert"
  }),
  defineAction("cancel", { enabled: true, testId: "master-record-cancel" })
].map((action) => ({ ...action, enabled: action.enabled !== false && !props.statusUpdating && !props.saving
  && (action.key === "cancel" || (!attachmentReading.drawing && !attachmentReading.image)) })));

const fieldSections = computed(() => {
  const groups: { title: string; fields: MasterDataField[] }[] = [];
  props.fields.forEach((field) => {
    if (field.name === "status" || field.hidden || !isFieldVisible(field)) {
      return;
    }
    const title = field.section || "基本信息";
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

watch(
  () => props.fields.map((field) => `${field.name}:${field.lookup?.listKey ?? ""}`).join("|"),
  () => {
    void loadLookupOptions();
  },
  { immediate: true }
);

watch(() => props.recordId, () => {
  cancelPendingLookupQueries();
  for (const name of Object.keys(lookupOptions)) delete lookupOptions[name];
  for (const name of Object.keys(lookupTotals)) delete lookupTotals[name];
  activeLookupField.value = "";
  lookupHighlightIndex.value = 0;
  localError.value = "";
  void loadLookupOptions();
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
  handlers[key]?.();
}

function isLookupField(field: MasterDataField) {
  return Boolean(field.lookup || field.suggestions?.length);
}

async function loadLookupOptions() {
  if (props.masterType === "product" && !props.canMaintain) return;
  const lookupFields = props.fields.filter((field) => field.lookup && !(props.masterType === "product" && isProductPreset(field)));
  await Promise.all(lookupFields.map((field) => queryLookupOptions(field, "", {
    showLoading: true,
    updateCache: true
  })));
}

async function queryLookupOptions(
  field: MasterDataField,
  keyword: string,
  options: { showLoading: boolean; updateCache: boolean; exactField?: string }
): Promise<{ options: LookupOption[]; total: number; error: string; stale: boolean }> {
  const lookup = field.lookup;
  if (!lookup) {
    return { options: [], total: 0, error: "", stale: false };
  }
  const requestSeq = (lookupRequestSeq[field.name] ?? 0) + 1;
  lookupRequestSeq[field.name] = requestSeq;
  lookupLoadingRequestSeq[field.name] = requestSeq;
  lookupLoading[field.name] = options.showLoading;
  try {
    const result = await fetchMasterCandidates(lookup.listKey, {
      keyword: options.exactField ? "" : keyword,
      page: 1,
      pageSize: options.exactField ? 2 : lookup.pageSize ?? 24,
      columnFilters: options.exactField ? { [options.exactField]: { operator: "等于", value: keyword } } : undefined
    });
    if (requestSeq !== lookupRequestSeq[field.name]) {
      return { options: [], total: 0, error: "", stale: true };
    }
    if (!result.ok || !result.data) {
      if (options.updateCache) {
        lookupOptions[field.name] = [];
        lookupTotals[field.name] = 0;
      }
      return { options: [], total: 0, error: result.message || `${field.label}资料加载失败。`, stale: false };
    }
    const fetchedOptions = result.data.rows.map((row) => rowToLookupOption(field, row));
    if (options.updateCache) {
      lookupOptions[field.name] = fetchedOptions;
      lookupTotals[field.name] = result.data.total;
    }
    return { options: fetchedOptions, total: result.data.total, error: "", stale: false };
  } finally {
    if (lookupLoadingRequestSeq[field.name] === requestSeq && lookupRequestSeq[field.name] === requestSeq) {
      lookupLoadingRequestSeq[field.name] = undefined;
      lookupLoading[field.name] = false;
    }
  }
}

function rowToLookupOption(field: MasterDataField, row: Record<string, unknown>): LookupOption {
  const lookup = field.lookup;
  const valueField = lookup?.valueField ?? "code";
  const displayFields = lookup?.displayFields ?? ["code", "name"];
  const searchFields = lookup?.searchFields ?? [];
  const value = String(row[valueField] ?? "").trim();
  const displayValues = displayFields
    .map((name) => String(row[name] ?? "").trim())
    .filter(Boolean);
  const uniqueDisplays = Array.from(new Set(displayValues));
  const label = uniqueDisplays.filter((item) => item !== value).join(" / ");
  const secondary = searchFields
    .map((name) => String(row[name] ?? "").trim())
    .filter(Boolean)
    .join(" / ");
  return {
    categoryId: lookup?.listKey === "product-category-list" ? String(row.id ?? "") : undefined,
    value,
    label,
    secondary,
    searchText: normalizeLookupText([value, ...uniqueDisplays, secondary].join(" "))
  };
}

function allLookupOptions(field: MasterDataField) {
  const dynamicOptions = lookupOptions[field.name] ?? [];
  if (field.lookup) return dynamicOptions;
  const staticOptions = (field.suggestions ?? []).map((suggestion) => ({
    value: suggestion,
    label: "",
    secondary: "",
    searchText: normalizeLookupText(suggestion)
  }));
  const deduped = new Map<string, LookupOption>();
  staticOptions.forEach((option) => {
    const key = normalizeLookupText(option.value);
    if (option.value && !deduped.has(key)) {
      deduped.set(key, option);
    }
  });
  return Array.from(deduped.values());
}

function filteredLookupOptions(field: MasterDataField) {
  const keyword = normalizeLookupText(props.form[field.name] ?? "");
  const options = allLookupOptions(field);
  if (field.lookup) return options.slice(0, 24);
  if (!keyword) {
    return options.slice(0, 24);
  }
  return options.filter((option) => option.searchText.includes(keyword)).slice(0, 24);
}

function lookupMessage(field: MasterDataField) {
  if (!field.lookup) return "";
  if (lookupLoading[field.name]) return "正在查询可选资料…";
  const total = lookupTotals[field.name] ?? 0;
  const shown = filteredLookupOptions(field).length;
  return total > shown ? `当前显示 ${shown} 条，共 ${total} 条；请输入更精确的编码或名称。` : "";
}

function normalizeLookupText(value: string) {
  return value.trim().toLowerCase();
}

function isLookupOpen(field: MasterDataField) {
  return activeLookupField.value === field.name && !isFieldDisabled(field);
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

function beginPresetLookup(field: MasterDataField) {
  activeLookupField.value = "";
  lookupValidationSeq[field.name] = (lookupValidationSeq[field.name] ?? 0) + 1;
  saveValidationSeq += 1;
  localError.value = "";
}

function openLookup(field: MasterDataField) {
  if (isFieldDisabled(field)) {
    return;
  }
  activeLookupField.value = field.name;
  lookupValidationSeq[field.name] = (lookupValidationSeq[field.name] ?? 0) + 1;
  lookupHighlightIndex.value = 0;
  localError.value = "";
  if (field.lookup) scheduleLookupQuery(field, String(props.form[field.name] ?? ""));
}

function handleLookupInput(field: MasterDataField, value: string) {
  if (isFieldDisabled(field)) {
    return;
  }
  updateField(field.name, value);
  saveValidationSeq += 1;
  openLookup(field);
  scheduleLookupQuery(field, value);
}

function scheduleLookupQuery(field: MasterDataField, keyword: string) {
  if (!field.lookup) {
    return;
  }
  const pendingTimer = lookupQueryTimers[field.name];
  if (pendingTimer !== undefined) {
    window.clearTimeout(pendingTimer);
  }
  lookupRequestSeq[field.name] = (lookupRequestSeq[field.name] ?? 0) + 1;
  lookupOptions[field.name] = [];
  lookupTotals[field.name] = 0;
  lookupLoading[field.name] = true;
  lookupQueryTimers[field.name] = window.setTimeout(async () => {
    lookupQueryTimers[field.name] = undefined;
    const result = await queryLookupOptions(field, keyword, {
      showLoading: true,
      updateCache: true
    });
    if (result.stale) {
      return;
    }
    if (activeLookupField.value === field.name) {
      lookupHighlightIndex.value = result.options.length > 0 ? 0 : -1;
      if (result.error) {
        localError.value = result.error;
      }
    }
  }, 180);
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
  return size < 1024 * 1024 ? `${Math.ceil(size / 1024)} KB` : `${(size / (1024 * 1024)).toFixed(2)} MB`;
}

function attachmentInputDisabled(field: MasterDataField) {
  return isFieldDisabled(field) || !props.canReadAttachments || !props.versionValid || attachmentVersionConflict.value;
}

function clearAttachmentViews(group: ProductAttachmentGroup) {
  if (attachmentFiles[group].some(file => file.url === attachmentPreview.value?.url)) attachmentPreview.value = null;
  for (const file of attachmentFiles[group]) URL.revokeObjectURL(file.url);
  attachmentFiles[group] = [];
}

function setAttachmentViews(group: ProductAttachmentGroup, files: ProductAttachmentFile[]) {
  const next: AttachmentView[] = [];
  try {
    for (const file of files) next.push({ ...file, url: URL.createObjectURL(productAttachmentBlob(file)) });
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
  saveValidationSeq += 1;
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
  saveValidationSeq += 1;
  commitProductAttachmentGroup(group, attachmentFiles[group].filter((_, position) => position !== index)
    .map(({ name, type, size, data }) => ({ name, type, size, data })));
}

function clearUnavailableAttachments(field: MasterDataField) {
  const group = attachmentGroupFor(field);
  if (attachmentInputDisabled(field) || attachmentReading[group] || !attachmentLoaded.value) return;
  attachmentRevision[group] += 1;
  saveValidationSeq += 1;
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

function closeLookupLater(field: MasterDataField) {
  if (isFieldDisabled(field)) {
    return;
  }
  cancelLookupQueryTimer(field.name);
  const rawValue = String(props.form[field.name] ?? "");
  const validationSeq = (lookupValidationSeq[field.name] ?? 0) + 1;
  lookupValidationSeq[field.name] = validationSeq;
  window.setTimeout(async () => {
    if (isFieldDisabled(field) || validationSeq !== lookupValidationSeq[field.name]
      || normalizeLookupText(props.form[field.name] ?? "") !== normalizeLookupText(rawValue)) {
      return;
    }
    // Older records may carry only a department name. Focusing and leaving an
    // unchanged value must not guess its identity or turn it into a new edit.
    if (props.persisted && props.masterType === "product" && field.name === "defaultWorkshop"
      && rawValue === String(props.originalForm[field.name] ?? "")) {
      if (activeLookupField.value === field.name) activeLookupField.value = "";
      return;
    }
    const result = await resolveLookupOptionExactly(field, rawValue);
    if (isFieldDisabled(field) || validationSeq !== lookupValidationSeq[field.name]
      || normalizeLookupText(props.form[field.name] ?? "") !== normalizeLookupText(rawValue)) {
      return;
    }
    if (result.stale) {
      return;
    }
    const resolved = result.option;
    if (resolved) {
      updateField(field.name, resolved.value, resolved.categoryId);
      localError.value = "";
    } else if (result.error) {
      localError.value = result.error;
    } else if (isStrictLookup(field) && String(props.form[field.name] ?? "").trim()) {
      localError.value = `${field.label}需要从已维护资料中选择。`;
    }
    if (activeLookupField.value === field.name) {
      activeLookupField.value = "";
    }
  }, 120);
}

function moveLookupHighlight(field: MasterDataField, offset: number) {
  const options = filteredLookupOptions(field);
  if (!options.length) {
    lookupHighlightIndex.value = 0;
    return;
  }
  lookupHighlightIndex.value = (lookupHighlightIndex.value + offset + options.length) % options.length;
}

function confirmLookupHighlight(field: MasterDataField) {
  const option = filteredLookupOptions(field)[lookupHighlightIndex.value];
  if (option) {
    selectLookupOption(field, option);
    return;
  }
  const resolved = resolveLookupOption(field, props.form[field.name] ?? "");
  if (resolved) {
    selectLookupOption(field, resolved);
  }
}

function selectLookupOption(field: MasterDataField, option: LookupOption) {
  if (isFieldDisabled(field)) {
    return;
  }
  lookupValidationSeq[field.name] = (lookupValidationSeq[field.name] ?? 0) + 1;
  saveValidationSeq += 1;
  updateField(field.name, option.value, option.categoryId);
  activeLookupField.value = "";
  lookupHighlightIndex.value = 0;
  localError.value = "";
}

function resolveLookupOption(field: MasterDataField, rawValue: string) {
  const value = normalizeLookupText(rawValue);
  if (!value) {
    return null;
  }
  return allLookupOptions(field).find((option) => lookupOptionMatchesExactly(option, value)) ?? null;
}

async function resolveLookupOptionExactly(field: MasterDataField, rawValue: string) {
  const value = normalizeLookupText(rawValue);
  if (!value) {
    return { option: null, error: "", stale: false };
  }
  if (!field.lookup) {
    return { option: resolveLookupOption(field, rawValue), error: "", stale: false };
  }
  if (field.lookup.listKey === "product-category-list" && props.masterType === "product") {
    const id = props.form.categoryId;
    const matches = new Map<string, LookupOption>();
    for (const exactField of id ? ["id"] : ["name", "code"]) {
      const result = await queryLookupOptions(field, id || rawValue.trim(), { showLoading: false, updateCache: false, exactField });
      if (result.stale || result.error) return { option: null, error: result.error, stale: result.stale };
      for (const option of result.options) {
        if (option.categoryId) matches.set(option.categoryId, option);
      }
    }
    const option = matches.values().next().value;
    if (matches.size > 1 || (id && (option?.categoryId !== id || option.value !== rawValue.trim()))) {
      return { option: null, error: "物料类别有歧义或已变更，请从列表重新选择。", stale: false };
    }
    return { option: option ?? null, error: "", stale: false };
  }
  const exactFields = [...new Set([field.lookup.valueField ?? "code",
    ...[...(field.lookup.displayFields ?? ["code", "name"]), ...(field.lookup.searchFields ?? [])]
      .filter(name => name === "code" || name === "name")])];
  for (const exactField of exactFields) {
    const result = await queryLookupOptions(field, rawValue.trim(), { showLoading: false, updateCache: false, exactField });
    if (result.stale) return { option: null, error: "", stale: true };
    if (result.error) return { option: null, error: result.error, stale: false };
    if (result.total > 1) return { option: null, error: `${field.label}存在同名资料，请使用唯一编码。`, stale: false };
    const option = result.options.find((candidate) => lookupOptionMatchesExactly(candidate, value)) ?? null;
    if (option) return { option, error: "", stale: false };
  }
  const requestSeq = (lookupRequestSeq[field.name] ?? 0) + 1;
  lookupRequestSeq[field.name] = requestSeq;
  lookupLoadingRequestSeq[field.name] = requestSeq;
  lookupLoading[field.name] = true;
  try {
    const rows = await fetchCasefoldCandidateRows(field.lookup.listKey,
      exactFields.map(exactField => ({ field: exactField, value: rawValue.trim() })));
    if (requestSeq !== lookupRequestSeq[field.name]) return { option: null, error: "", stale: true };
    const option = rows[0] ? rowToLookupOption(field, rows[0]) : null;
    return { option, error: "", stale: false };
  } catch (error) {
    if (requestSeq !== lookupRequestSeq[field.name]) return { option: null, error: "", stale: true };
    return { option: null, error: error instanceof Error ? error.message : `${field.label}资料查询失败。`, stale: false };
  } finally {
    if (lookupLoadingRequestSeq[field.name] === requestSeq && lookupRequestSeq[field.name] === requestSeq) {
      lookupLoadingRequestSeq[field.name] = undefined;
      lookupLoading[field.name] = false;
    }
  }
}

function lookupOptionMatchesExactly(option: LookupOption, normalizedValue: string) {
  const labelParts = option.label.split(" / ").map(normalizeLookupText);
  return normalizeLookupText(option.value) === normalizedValue
    || labelParts.includes(normalizedValue)
    || normalizeLookupText(option.secondary) === normalizedValue;
}

function isStrictLookup(field: MasterDataField) {
  if (field.lookup) {
    return field.lookup.strict !== false;
  }
  return Boolean(field.strictSuggestions);
}

async function requestSave() {
  if (!canSave.value) {
    return;
  }
  localError.value = "";
  clearInactiveFields();
  const missingField = props.fields.find((field) => isFieldVisible(field)
    && isMasterDataFieldEditable(props.masterType, protectedAuditStatus.value, field.name)
    && isFieldRequired(field)
    && !String(props.form[field.name] ?? "").trim());
  if (missingField) {
    localError.value = `${missingField.label}不能为空。`;
    return;
  }
  for (const field of props.fields) {
    if (!field.nonNegativeInteger || !isFieldVisible(field) || isFieldDisabled(field)) continue;
    const value = String(props.form[field.name] ?? "").trim();
    if (value && (!/^\d+$/.test(value) || Number(value) > 2147483647)) {
      localError.value = `${field.label}必须为非负整数。`;
      return;
    }
  }
  const validationSeq = saveValidationSeq + 1;
  saveValidationSeq = validationSeq;
  const strictFields = props.fields.filter((field) => {
    if (field.name === "status" || !isFieldVisible(field) || !isStrictLookup(field)
      || !isMasterDataFieldEditable(props.masterType, protectedAuditStatus.value, field.name)) {
      return false;
    }
    const value = String(props.form[field.name] ?? "").trim();
    if (!value) {
      return false;
    }
    if (props.masterType === "product" && (field.name === "name" || field.name === "category")) return true;
    if (String(props.originalForm[field.name] ?? "") === String(props.form[field.name] ?? "")) {
      return false;
    }
    return true;
  });
  for (const field of strictFields) {
    cancelLookupQueryTimer(field.name);
    lookupValidationSeq[field.name] = (lookupValidationSeq[field.name] ?? 0) + 1;
    const value = String(props.form[field.name] ?? "").trim();
    const result = await resolveLookupOptionExactly(field, value);
    if (validationSeq !== saveValidationSeq) {
      return;
    }
    if (result.stale) {
      return;
    }
    if (result.error) {
      localError.value = result.error;
      activeLookupField.value = field.name;
      return;
    }
    if (!result.option) {
      localError.value = `${field.label}需要从已维护资料中选择。`;
      activeLookupField.value = field.name;
      return;
    }
    updateField(field.name, result.option.value, result.option.categoryId);
  }
  if (canSave.value && validationSeq === saveValidationSeq) {
    activeLookupField.value = "";
    emit("save");
  }
}

function cancelPendingLookupQueries() {
  const fieldNames = new Set([
    ...Object.keys(lookupQueryTimers),
    ...Object.keys(lookupRequestSeq),
    ...Object.keys(lookupValidationSeq)
  ]);
  fieldNames.forEach((fieldName) => {
    const timer = lookupQueryTimers[fieldName];
    if (timer !== undefined) {
      window.clearTimeout(timer);
      lookupQueryTimers[fieldName] = undefined;
    }
    lookupRequestSeq[fieldName] = (lookupRequestSeq[fieldName] ?? 0) + 1;
    lookupLoadingRequestSeq[fieldName] = undefined;
    lookupValidationSeq[fieldName] = (lookupValidationSeq[fieldName] ?? 0) + 1;
    lookupLoading[fieldName] = false;
  });
  saveValidationSeq += 1;
}

function cancelLookupQueryTimer(fieldName: string) {
  const timer = lookupQueryTimers[fieldName];
  if (timer !== undefined) {
    window.clearTimeout(timer);
    lookupQueryTimers[fieldName] = undefined;
    lookupLoading[fieldName] = false;
  }
}

onBeforeUnmount(cancelPendingLookupQueries);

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
.master-record-page :deep(.master-record-fields :is(input:not([type=checkbox],[type=file]),select,textarea)) {
  border:0; border-bottom:1px solid var(--erp-color-border); border-radius:0; background:transparent;
  padding-inline:2px; color:var(--uc-ink); opacity:1; font-size:13px; width:100%; max-width:100%
}
.master-record-page :deep(.master-record-fields :is(input,select,textarea):focus-visible) { border-color:var(--uc-primary); box-shadow:0 1px var(--uc-primary); outline:0 }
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
</style>

<style scoped>
.master-record-page--product .master-record-section:first-child .master-record-fields {
  grid-template-columns: repeat(auto-fill, minmax(min(110px, 100%), 1fr));
}
.master-record-page:has(> .cost.editor) { display:flex; flex-direction:column; height:100%; min-height:0 }
.master-record-page > .cost.editor { flex:1 }
.record-tabs { display: flex; gap: 14px; align-items: center; padding: 0 16px; border-bottom: 1px solid #dae4ef; }
.record-tabs button { background: transparent; padding: 6px; border: 0; border-bottom: 2px solid transparent; }
.record-tabs .selected { color: #1762ba; border-color: currentColor; font-weight: 600; }
.record-tabs span { color: #99510b; }
</style>
