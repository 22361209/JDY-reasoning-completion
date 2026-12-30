<template>
  <StandardDocument
    :confirmation-context="() => form.code"
    :title="title"
    subtitle=""
    :show-subtitle="false"
    :status-label="statusText"
    :status-class="statusClass"
    :locked="false"
    :can-create="!writing"
    :dirty="dirty"
    :message="message"
    :can-save="!writing && !isAudited"
    :can-audit="!writing && Boolean(form.id) && !isAudited"
    :can-reverse="!writing && Boolean(form.id) && isAudited"
    :can-red-reverse="false"
    :can-void="false"
    :can-close="false"
    :can-unclose="false"
    :can-freeze="false"
    :can-unfreeze="false"
    :can-delete="!writing && Boolean(form.id) && !isAudited"
    :can-output="false"
    :show-red-reverse="false"
    :show-void="false"
    :show-close="false"
    :show-unclose="false"
    :show-freeze="false"
    :show-unfreeze="false"
    :show-export="false"
    :show-print="false"
    :show-extra-action="true"
    :can-extra-action="!writing && Boolean(form.id) && isAudited"
    :extra-action-label="form.enabled ? '禁用' : '启用'"
    extra-action-test-id="bom-toggle-status"
    @create="startNew"
    :save-for-new="save"
    @save="save"
    @audit="audit"
    @reverse="reverseAudit"
    @extra-action="toggleStatus"
    @delete-document="remove"
  >
    <div class="master-record-body bom-form" data-testid="bom-form" :inert="writing" :aria-busy="writing">
      <section class="master-record-section">
        <div class="form-head-fields bom-fields">
          <FieldCollapse v-model="collapsed" />
          <label>
            <span>BOM 编码</span>
            <input :value="form.code" data-testid="bom-code" placeholder="保存后自动生成" readonly />
            <BillNumberCopy v-if="form.id" :bill-no="form.code" />
          </label>
          <label>
            <span>BOM 分类</span>
            <input v-model.trim="form.bomCategory" data-testid="bom-category" placeholder="如 总成 / 焊接件 / 包装" :readonly="isAudited || writing" @input="markDirty" />
          </label>
          <label>
            <span>版本号</span>
            <input :value="form.versionNo || '保存后生成'" disabled />
          </label>
          <label>
            <span>默认仓库</span>
            <input v-model="form.warehouseCode" disabled />
          </label>
        </div>
      </section>

      <section v-show="!collapsed" class="master-record-section bom-product-section">
        <div class="form-head-fields bom-product-fields">
          <label class="required">
            <span>母件物料编码</span>
            <span class="master-selector bom-parent-selector">
              <input
                v-model.trim="form.productCode"
                data-testid="bom-product-code"
                placeholder="输入编码或名称"
                :disabled="Boolean(form.id) || writing"
                @focus="openParentMaterialLookup"
                @input="handleParentMaterialInput"
                @keydown="parentLookupKey"
                @blur="closeParentMaterialLookupLater"
              />
              <button
                class="master-selector__open"
                type="button"
                data-testid="bom-product-selector"
                title="整列表选择"
                aria-label="整列表选择"
                :disabled="Boolean(form.id) || writing"
                @mousedown.prevent
                @click="openParentMaterialSelector"
              >…</button>
              <span v-if="parentMaterialLookupOpen" class="master-selector__menu">
                <button
                  v-for="(option, optionIndex) in filteredParentMaterialOptions"
                  :key="option.code"
                  type="button"
                  :class="{ selected: optionIndex === parentMaterialLookupCursor }"
                  @mousedown.prevent="selectParentMaterialOption(option)"
                >
                  <strong>{{ option.code }}</strong>
                  <span>{{ option.name }}</span>
                </button>
                <span v-if="parentMaterialLookupLoading" class="master-selector__loading">正在查询自制或委外母件…</span>
                <em v-if="parentMaterialLookupMessage">{{ parentMaterialLookupMessage }}</em>
                <em v-if="!parentMaterialLookupLoading && filteredParentMaterialOptions.length === 0">没有匹配的自制或委外母件</em>
              </span>
            </span>
          </label>
          <label>
            <span>母件名称</span>
            <input v-model="form.productName" disabled />
          </label>
          <label>
            <span>规格型号</span>
            <input v-model="form.spec" disabled />
          </label>
          <label>
            <span>单位</span>
            <input v-model="form.unit" disabled />
          </label>
          <label class="required">
            <span>母件数量</span>
            <input v-model.trim="form.qty" data-testid="bom-qty" type="text" inputmode="decimal" :readonly="isAudited || writing" @input="markDirty" />
          </label>
          <label data-field="remark">
            <span>BOM 备注</span>
            <textarea rows="1" v-model.trim="form.remark" data-testid="bom-remark" :readonly="isAudited || writing" @input="markDirty" />
          </label>
        </div>
      </section>

      <section v-if="showDiff && form.baseBomId" class="master-record-section bom-diff">
        <h3>版本差异对比</h3>
        <p v-if="diffMessage" role="status">{{ diffMessage }}</p>
        <TableCore v-else fill-last :show-tools="false" :pad-rows="false" test-id="bom-version-diff"
          :columns="diffColumns" :rows="differences" class="diff-grid" :style="{ '--rows': Math.min(4, differences.length) }">
          <template #cell="{row,column}">{{ row[column.key] || '—' }}</template>
        </TableCore>
      </section>
      <section class="master-record-section bom-entry-section">
        <div class="section-title-row">
          <h3>子件明细</h3>
          <span v-if="duplicates">重复子件 {{ duplicates }}，请核对用量</span>
          <AppButton size="compact" v-if="form.baseBomId || issuePolicyWarning()" type="button" :disabled="writing" @click="toggleDiff">版本差异对比</AppButton>
          <BomWeightReference v-if="!isAudited && !writing && form.productCode && form.enabled" :key="form.productCode"
            :code="form.productCode" :lines="form.lines" @apply="applyReference" />
          <WeldingLink v-if="form.id && !dirty" :code="form.productCode" />
          <AppButton size="compact" title="保存后可查询当前版本" type="button" :disabled="writing || dirty || !form.productCode" @click="emit('queryBom', {id:form.id, productCode:form.productCode})">BOM 正向/反查</AppButton>
        </div>
        <div v-if="fitments[form.productCode]?.summary" :title="fitments[form.productCode]?.details" tabindex="0">
          母件适配 · {{ fitments[form.productCode]?.summary }}
        </div>
        <BomEntryTable ref="bomGrid"
          :fitments="fitments"
          :lines="form.lines"
          :is-draft="!isAudited && !writing"
          @mark-dirty="markDirty"
          @choose-child-version="chooseChildVersion"
          @insert-line-after="insertLineAfter"
          @remove-line="removeLine"
          @open-material-selector="openMaterialSelector"
        />
      </section>
    </div>
  </StandardDocument>

  <MasterSelectorDialog
    :open="!writing && materialSelectorDialogOpen"
    type="product"
    product-selection="inventory"
    title="选择子件物料"
    label="物料"
    :keyword="materialSelectorKeyword"
    @close="closeMaterialSelector"
    @select="selectMaterialSelectorRow"
  />

  <MasterSelectorDialog
    :open="!writing && parentMaterialSelectorOpen"
    type="product"
    product-selection="bomParent"
    title="选择自制或委外母件物料"
    label="母件物料"
    :keyword="form.productCode"
    @close="closeParentMaterialSelector"
    @select="selectParentMaterialRow"
  />

  <div v-if="pendingCopiedAuditConfirm" class="modal-mask" data-testid="bom-copy-audit-confirm-dialog">
    <div class="dialog risky-action-dialog">
      <ModalClose layer @close="cancelAuditConfirm" />
      <h3>BOM 版本确认</h3>
      <p>{{ pendingAuditPreviewMessage || "该母件已有已审核 BOM，当前草稿的子件物料编码与当前版本不同。审核后会新增该母件的新版本，并禁用旧版本。" }}</p>
      <div class="dialog-actions">
        <button type="button" data-testid="bom-copy-audit-cancel" @click="cancelAuditConfirm">取消</button>
        <button class="primary-action" type="button" data-testid="bom-copy-audit-confirm" @click="confirmCopiedAudit">继续审核</button>
      </div>
    </div>
  </div>

  <div v-if="pendingAuditBlocked" class="modal-mask" data-testid="bom-audit-block-dialog">
    <div class="dialog risky-action-dialog">
      <ModalClose layer @close="closeAuditBlock" />
      <h3>BOM 审核提示</h3>
      <p>{{ pendingAuditBlockMessage || "当前草稿的子件物料与当前版本 BOM 完全一致，请核对后重新提交或关闭。" }}</p>
      <div class="dialog-actions">
        <button class="primary-action" type="button" data-testid="bom-audit-block-ok" @click="closeAuditBlock">确定</button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import FieldCollapse from "../../../components/FieldCollapse.vue";
import WeldingLink from "../welding-sop-core/WeldingLink.vue";
import { clientUuid } from "../../../services/clientUuid.ts";
import BomWeightReference from "./BomWeightReference.vue"
import {suggested} from "../../master-data/costing/model"
import { rememberForm } from "../../workspace/tabState";

import BillNumberCopy from "../../../components/BillNumberCopy.vue";
import TableCore from "../../../components/table/TableCore.vue";
import AppButton from "../../../components/ui/AppButton.vue";
import { compareBom } from "./bomQuery";
import { bomPasteError, duplicateCodes, scaled, unitQuantity } from "./bomDecimal";
import { provide, watch, computed, reactive, ref, onBeforeUnmount } from "vue";
import BomEntryTable, { type BomEntryLine, type BomMaterialOption } from "../../../components/BomEntryTable.vue";
import type { MasterOption } from "../../../components/entry-table/types";
import MasterSelectorDialog from "../../../components/MasterSelectorDialog.vue";
import StandardDocument from "../../../components/StandardDocument.vue";
import { readScope } from "../../../services/readScope";
import { useSessionStore } from "../../../stores/session";
import { fetchMasterCandidates, fetchProductCandidates, candidateLimitMessage } from "../../../services/masterCandidateApi";
import { resolveIssuePolicy, auditBom, deleteBom, fetchBomAuditPreview, fetchBomDetail, fetchCurrentBom, reverseBom, saveBom, setBomEnabled, type BomAuditConfirmation } from "../../../services/productionApi";

const props = defineProps<{
  title: string;
  dirty: boolean;
}>();

const emit = defineEmits<{
  markDirty: [];
  clearDirty: [];
  showExisting: [];
  queryBom: [row: {id:string; productCode:string}];
}>();

const bomGrid = ref<InstanceType<typeof BomEntryTable>>();
const message = ref("");
const validationAttempt = ref(0);
provide("document-validation", validationAttempt);
let formGeneration = 0;
let editSeq = 0;
const writing = ref(false);
type WriteGuard = (result?: { ok: boolean; data?: Record<string, unknown> }) => boolean;
let disposed=false;
onBeforeUnmount(() => { disposed=true; formGeneration++; resetParentMaterialLookup(); });

async function guardedWrite(action: (current: WriteGuard) => Promise<void>) {
  if (writing.value) return;
  writing.value = true;
  const generation = formGeneration;
  const edit = editSeq;
  try {
    await action(result => {
      if (generation !== formGeneration) return false;
      if (edit === editSeq) return true;
      if (result?.ok && result.data?.id && result.data.revision) {
        applyIdentity(result.data);
        emit("markDirty");
        message.value = "已接收保存版本，后续编辑尚未保存。";
      }
      return false;
    });
  } finally {
    writing.value = false;
  }
}
const hasError = ref(false);
const parentMaterialLookupMessage = ref("");
const pendingCopiedAuditConfirm = ref(false);
const pendingAuditPreviewMessage = ref("");
const pendingAuditLatestBomCode = ref("");
const pendingAuditLatestVersionNo = ref("");
const pendingAuditBlocked = ref(false);
const pendingAuditBlockMessage = ref("");
const materialSelectorDialogOpen = ref(false);
const materialSelectorLineIndex = ref<number | null>(null);
const materialSelectorKeyword = ref("");
const parentMaterialSelectorOpen = ref(false);
const parentMaterialLookupOpen = ref(false);
const parentMaterialLookupCursor = ref(0);
const parentMaterialLookupOptions = ref<BomMaterialOption[]>([]);
const parentMaterialLookupLoading = ref(false);
let parentMaterialLookupRequestSeq = 0;
const parentRead=readScope();
const session=useSessionStore();
let parentMaterialLookupTimer: number | undefined;
const form = reactive({
  baseBomId: "",
  id: "",
  revision: "",
  code: "",
  bomCategory: "",
  productCode: "",
  productName: "",
  spec: "",
  unit: "",
  warehouseCode: "",
  qty: 1 as number | string,
  remark: "",
  versionNo: "",
  auditStatus: "DRAFT",
  enabled: true,
  isCurrent: false,
  lines: [blankLine()]
});

const isAudited = computed(() => form.auditStatus === "AUDITED");
function applyReference(line:BomEntryLine,gross:string){
  const amount=suggested(gross,line)
  if(writing.value || isAudited.value || !form.enabled || !form.lines.includes(line) || !amount)return
  line.materialQty=amount
  line.unitQty=calculatedUnitQty(line)
  markDirty()
}
const filteredParentMaterialOptions = computed(() => parentMaterialLookupOptions.value);
const statusClass = computed(() => isAudited.value ? "audited" : "draft");
const statusText = computed(() => {
  const audit = isAudited.value ? "已审核" : "草稿";
  const status = form.enabled ? "启用" : "禁用";
  return `${status} / ${audit}`;
});


function blankLine(): BomEntryLine {
  return {
    localId: clientUuid(),
    materialCode: "",
    materialName: "",
    spec: "",
    unit: "",
    productQty: 1,
    materialQty: 1,
    unitQty: 1,
    issueMethod: "ISSUE",
    issueWarehouseCode: "",
    fixedLossQty: 0,
    lossRate: 0,
    childBomCode: "",
    childBomId: "",
    childBomVersionNo: "",
    lineRemark: ""
  };
}

const duplicates = computed(() => duplicateCodes(form.lines));
const fitments = ref<Record<string, { summary: string; details: string }>>({});
const collapsed = ref(false);
const showDiff = ref(false);
const diffMessage = ref("");
const diffColumns = ["变动 / 物料编码","字段","来源版本","当前内容"].map((title,index) => ({
  key:String(index), title, width:170, filterable:false
}));
const differences = ref<string[][]>([]);
function toggleDiff() {
  if (!form.baseBomId) {
    hasError.value = true;
    message.value = issuePolicyWarning();
    return;
  }
  showDiff.value = !showDiff.value;
}

function issuePolicyWarning() {
  const index = form.lines.findIndex(line => !line.issueMethod);
  return index < 0 ? "" : `第 ${index + 1} 行历史领料方式待确认，请确认为「实领」。`;
}

watch(() => form.baseBomId, () => { showDiff.value = false; });
watch([showDiff, form, writing, () => props.dirty], (_, __, cleanup) => {
  if (!showDiff.value || !form.baseBomId || writing.value) return;
  differences.value = [];
  diffMessage.value = issuePolicyWarning();
  if (diffMessage.value) return;
  diffMessage.value = "正在对比…";
  let active = true;
  const timer = window.setTimeout(async () => {
    try {
      const result = await compareBom(form.baseBomId, props.dirty ? "" : form.id, {
        code: form.code, productCode: form.productCode, qty: form.qty, remark: form.remark, bomCategory: form.bomCategory,
        lines: form.lines.map(line => ({
          materialCode: line.materialCode, materialQty: line.materialQty, productQty: line.productQty,
          fixedLossQty: line.fixedLossQty, lossRate: line.lossRate, lineRemark: line.lineRemark,
          childBomCode: line.childBomCode, childBomVersionNo: line.childBomVersionNo || undefined,
          issueStrategy: line.issueMethod, issueWarehouseCode: line.issueWarehouseCode
        }))
      });
      if (!active) return;
      differences.value = result;
      diffMessage.value = result.length ? "" : "与来源版本一致";
    } catch (error) {
      if (active) diffMessage.value = error instanceof Error && /[一-龥]/.test(error.message)
        ? error.message : "无法对比，请稍后重试。";
    }
  }, 250);
  cleanup(() => { active = false; window.clearTimeout(timer); });
}, {deep:true});

function markDirty() {
  editSeq++;
  emit("markDirty");
  message.value = "";
  hasError.value = false;
}

function startNew() {
  formGeneration++;
  pendingCopiedAuditConfirm.value = false;
  pendingAuditPreviewMessage.value = "";
  pendingAuditLatestBomCode.value = "";
  pendingAuditLatestVersionNo.value = "";
  pendingAuditBlocked.value = false;
  pendingAuditBlockMessage.value = "";
  closeMaterialSelector();
  closeParentMaterialSelector();
  resetParentMaterialLookup();
  form.baseBomId = "";
  form.id = "";
  form.revision = "";
  form.code = "";
  form.bomCategory = "";
  form.productCode = "";
  form.productName = "";
  form.spec = "";
  form.unit = "";
  form.warehouseCode = "";
  form.qty = 1;
  form.remark = "";
  form.versionNo = "";
  form.auditStatus = "DRAFT";
  form.enabled = true;
  form.isCurrent = false;
  form.lines.splice(0, form.lines.length, blankLine());
  message.value = "";
  hasError.value = false;
  emit("clearDirty");
}

async function loadBom(id: string) {
  pendingCopiedAuditConfirm.value = false;
  pendingAuditPreviewMessage.value = "";
  pendingAuditLatestBomCode.value = "";
  pendingAuditLatestVersionNo.value = "";
  pendingAuditBlocked.value = false;
  pendingAuditBlockMessage.value = "";
  closeMaterialSelector();
  closeParentMaterialSelector();
  resetParentMaterialLookup();
  const sequence = ++formGeneration;
  const edit = editSeq;
  const result = await fetchBomDetail(id);
  if (sequence !== formGeneration || edit !== editSeq) return false;
  if (!result.ok || !result.data || result.data.id !== id) {
    hasError.value = true;
    message.value = result.message || "BOM 加载失败。";
    return false;
  }
  form.baseBomId = "";
  applyBomData(result.data);
  hasError.value = false;
  message.value = "";
  emit("clearDirty");
  return true;
}

async function copyFromBom(id: string) {
  if (writing.value) return;
  formGeneration++;
  await guardedWrite(async current => {
    pendingCopiedAuditConfirm.value = false;
    pendingAuditPreviewMessage.value = "";
    pendingAuditLatestBomCode.value = "";
    pendingAuditLatestVersionNo.value = "";
    pendingAuditBlocked.value = false;
    pendingAuditBlockMessage.value = "";
    closeMaterialSelector();
    closeParentMaterialSelector();
    resetParentMaterialLookup();
    const result = await fetchBomDetail(id);
    if (!current()) return;
    if (!result.ok || !result.data) {
      hasError.value = true;
      message.value = result.message || "BOM 复制失败。";
      return;
    }
    applyBomData(result.data);
    form.id = "";
    form.revision = "";
    form.code = "";
    form.baseBomId = id;
    form.auditStatus = "DRAFT";
    form.enabled = true;
    form.isCurrent = false;
    form.versionNo = "";
    hasError.value = false;
    message.value = "已复制 BOM 信息，请修改后保存。";
    emit("markDirty");
  });
}

async function chooseChildVersion(line: BomEntryLine) {
  if (isAudited.value || !line.materialCode || line.issueMethod === "COMMON") return;
  await guardedWrite(async current => {
    const result = await fetchCurrentBom(line.materialCode);
    if (!current() || !form.lines.includes(line) || line.issueMethod === "COMMON") return;
    const child = result.data;
    if (!result.ok || !child?.bomId || !child.versionNo) {
      hasError.value = true;
      message.value = result.message || "该子件没有当前可用 BOM。";
      return;
    }
    if (!window.confirm(`将子件 ${line.materialCode} 绑定到 ${child.code} V${child.versionNo}？`)) return;
    line.childBomCode = text(child.code);
    line.childBomId = text(child.bomId);
    line.childBomVersionNo = text(child.versionNo);
    markDirty();
  });
}

function insertLineAfter(index: number) {
  form.lines.splice(index + 1, 0, blankLine());
  markDirty();
}

function removeLine(index: number) {
  if (form.lines.length <= 1) {
    return;
  }
  form.lines.splice(index, 1);
  markDirty();
}

function normalizeLookupText(value: string) {
  return value.trim().toLowerCase();
}

async function save() {
  let saved=false;
  message.value = "";
  await guardedWrite(async current => {
    const missing = form.lines.findIndex(line => !line.materialCode.trim());
    if (!form.lines.length || missing >= 0) {
      hasError.value = true;
      validationAttempt.value++;
      message.value = `第 ${Math.max(1, missing + 1)} 行缺少子件编码，请补齐或删除空行。`;
      return;
    }
    const warning = issuePolicyWarning();
    if (warning) {
      hasError.value = true;
      validationAttempt.value++;
      message.value = warning;
      return;
    }
    const invalid = form.lines.findIndex(line =>
      !scaled(line.productQty) || !scaled(line.materialQty) ||
      !scaled(calculatedUnitQty(line)) || scaled(line.fixedLossQty ?? 0) === null ||
      scaled(line.lossRate ?? 0, 5) === null);
    if (!scaled(form.qty) || invalid >= 0) {
      hasError.value = true;
      validationAttempt.value++;
      message.value = (invalid >= 0 ? `第 ${invalid + 1} 行` : "母件") +
        "用量须为正，损耗不得为负，最多四位小数，单位用量四舍五入后须大于零且不能超出范围。";
      return;
    }
    const lines = form.lines
      .map((line) => ({
        materialCode: line.materialCode.trim(),
        qty: calculatedUnitQty(line),
        productQty: line.productQty,
        materialQty: line.materialQty,
        issueStrategy: line.issueMethod,
        issueWarehouseCode: line.issueWarehouseCode.trim(),
        fixedLossQty: line.fixedLossQty,
        lossRate: line.lossRate,
        childBomCode: line.childBomCode.trim(),
        childBomId: line.childBomId || undefined,
        childBomVersionNo: line.childBomVersionNo ? Number(line.childBomVersionNo) : undefined,
        lineRemark: line.lineRemark.trim()
      }));
    const result = await saveBom({
      id: form.id || undefined,
      expectedRevision: form.revision || undefined,
      productCode: form.productCode.trim(),
      qty: form.qty,
      bomCategory: form.bomCategory.trim(),
      remark: form.remark.trim(),
      lines
    });
    if (!current(result)) return;
    handleWriteResult(result, "BOM 已保存。");
    saved=!!(result.ok && result.data);
  });
  return saved;
}

function canAuditSaved() {
  if (form.id && !props.dirty) return true;
  hasError.value = true;
  validationAttempt.value++;
  message.value = "请先保存修改，再审核 BOM。";
  return false;
}

async function audit() {
  message.value = "";
  await guardedWrite(async current => {
    if (!canAuditSaved()) return;
    const { id, revision } = form;
    const preview = await fetchBomAuditPreview(id);
    if (!current() || id !== form.id || revision !== form.revision || !canAuditSaved()) return;
    if (!preview.ok) {
      hasError.value = true;
      message.value = preview.message || "BOM 审核预检失败。";
      return;
    }
    if (Boolean(preview.data?.blocked)) {
      pendingAuditBlockMessage.value = text(preview.data?.message) || "当前草稿的子件物料与当前版本 BOM 完全一致，请核对后重新提交或关闭。";
      pendingAuditLatestBomCode.value = "";
      pendingAuditLatestVersionNo.value = "";
      pendingAuditBlocked.value = true;
      return;
    }
    if (Boolean(preview.data?.requiresConfirmation)) {
      pendingAuditPreviewMessage.value = text(preview.data?.message) || "该母件已有已审核 BOM，当前草稿的子件物料编码与当前版本不同。审核后会新增该母件的新版本，并禁用旧版本。";
      pendingAuditLatestBomCode.value = text(preview.data?.latestBomCode);
      pendingAuditLatestVersionNo.value = text(preview.data?.latestVersionNo);
      pendingCopiedAuditConfirm.value = true;
      return;
    }
    await performAudit(current);
  });
}

function cancelAuditConfirm() {
  pendingCopiedAuditConfirm.value = false;
  pendingAuditPreviewMessage.value = "";
  pendingAuditLatestBomCode.value = "";
  pendingAuditLatestVersionNo.value = "";
}

function closeAuditBlock() {
  pendingAuditBlocked.value = false;
  pendingAuditBlockMessage.value = "";
}

async function confirmCopiedAudit() {
  await guardedWrite(async current => {
    const confirmation: BomAuditConfirmation = {
      confirmNewVersion: true,
      latestBomCode: pendingAuditLatestBomCode.value,
      latestVersionNo: pendingAuditLatestVersionNo.value
    };
    pendingCopiedAuditConfirm.value = false;
    pendingAuditPreviewMessage.value = "";
    pendingAuditLatestBomCode.value = "";
    pendingAuditLatestVersionNo.value = "";
    await performAudit(current, confirmation);
  });
}

async function performAudit(current: WriteGuard, confirmation?: BomAuditConfirmation) {
  if (!canAuditSaved()) return;
  const result = await auditBom(form.id, form.revision, confirmation);
  if (!current(result)) return;
  handleWriteResult(result, "BOM 已审核并设为当前可用版本。");
}

async function reverseAudit() {
  await guardedWrite(async current => {
    if (!window.confirm("反审核后该 BOM 将不再作为当前可用版本，确认继续？")) {
      return;
    }
    const result = await reverseBom(form.id, form.revision);
    if (!current(result)) return;
    handleWriteResult(result, "BOM 已反审核，状态回到草稿。");
  });
}

async function toggleStatus() {
  await guardedWrite(async current => {
    const result = await setBomEnabled(form.id, form.revision, !form.enabled);
    if (!current(result)) return;
    handleWriteResult(result, form.enabled ? "BOM 已禁用。" : "BOM 已启用。");
  });
}

async function remove() {
  await guardedWrite(async current => {
    if (!window.confirm("确定删除当前未审核 BOM 吗？")) {
      return;
    }
    const result = await deleteBom(form.id, form.revision);
    if (!current()) return;
    if (!result.ok) {
      hasError.value = true;
      message.value = result.message || "BOM 删除失败。";
      return;
    }
    message.value = "BOM 已删除。";
  });
}

function handleWriteResult(result: { ok: boolean; message: string; data?: Record<string, unknown> }, successMessage: string) {
  if (!result.ok || !result.data) {
    hasError.value = true;
    message.value = result.message || "BOM 处理失败。";
    return;
  }
  applyBomData(result.data);
  hasError.value = false;
  message.value = successMessage + text(result.data.warning);
  pendingCopiedAuditConfirm.value = false;
  pendingAuditPreviewMessage.value = "";
  pendingAuditLatestBomCode.value = "";
  pendingAuditLatestVersionNo.value = "";
  pendingAuditBlocked.value = false;
  pendingAuditBlockMessage.value = "";
  emit("clearDirty");
}

function applyIdentity(data: Record<string, unknown>) {
  form.id = text(data.id);
  form.code = text(data.code);
  form.revision = text(data.revision);
  form.versionNo = text(data.versionNo);
  form.auditStatus = text(data.auditStatus) || "DRAFT";
  form.enabled = Boolean(data.enabled);
  form.isCurrent = Boolean(data.isCurrent);
}

function applyBomData(data: Record<string, unknown>) {
  applyIdentity(data);
  form.bomCategory = text(data.bomCategory);
  form.productCode = text(data.productCode);
  form.productName = text(data.productName);
  form.spec = text(data.spec);
  form.unit = text(data.unit);
  form.warehouseCode = text(data.warehouseCode);
  form.qty = decimalText(data, "qty", "1");
  form.remark = text(data.remark);
  const lines = Array.isArray(data.lines) ? data.lines as Record<string, unknown>[] : [];
  fitments.value = Object.fromEntries([data,...lines].map(row => [text(row.materialCode || row.productCode), {
    summary: [row.vehicleSummary,row.oeSummary].filter(Boolean).join(" · "),
    details: [row.vehicleDetails,row.oeDetails].filter(Boolean).join("\n")
  }]));
  form.lines.splice(0, form.lines.length, ...(lines.length ? lines.map(lineFromData) : [blankLine()]));
}

function lineFromData(data: Record<string, unknown>): BomEntryLine {
  const productQty = decimalText(data, "productQty", "1");
  const materialQty = decimalText(data, "materialQty", "1");
  return {
    localId: clientUuid(),
    materialCode: text(data.materialCode),
    materialName: text(data.materialName),
    spec: text(data.spec),
    unit: text(data.unit),
    productQty,
    materialQty,
    unitQty: decimalText(data, "unitQty", calculatedUnitQty({ productQty, materialQty })),
    issueMethod: resolveIssuePolicy(data.issueStrategy, data.issueMethod),
    issueWarehouseCode: text(data.issueWarehouseCode),
    fixedLossQty: decimalText(data, "fixedLossQty", "0"),
    lossRate: decimalText(data, "lossRate", "0"),
    childBomCode: text(data.childBomCode),
    childBomId: text(data.childBomId),
    childBomVersionNo: text(data.childBomVersionNo),
    lineRemark: text(data.lineRemark)
  };
}

function text(value: unknown) {
  return value == null ? "" : String(value);
}

function decimalText(data: Record<string, unknown>, key: string, fallback: string) {
  return String(data[key + "Text"] ?? data[key] ?? fallback);
}

function calculatedUnitQty(line: Pick<BomEntryLine, "productQty" | "materialQty">) {
  return unitQuantity(line.materialQty, line.productQty);
}

function openMaterialSelector(index: number, keyword: string) {
  if (isAudited.value) {
    return;
  }
  materialSelectorLineIndex.value = index;
  materialSelectorKeyword.value = keyword;
  materialSelectorDialogOpen.value = true;
}

function openParentMaterialSelector() {
  if (isAudited.value) {
    return;
  }
  parentMaterialLookupOpen.value = false;
  parentMaterialSelectorOpen.value = true;
}

function closeParentMaterialSelector() {
  parentMaterialSelectorOpen.value = false;
  parentMaterialLookupOpen.value = false;
}

function selectParentMaterialRow(option: MasterOption) {
  selectParentMaterialOption(option);
  closeParentMaterialSelector();
}

function openParentMaterialLookup() {
  if (isAudited.value) {
    return;
  }
  parentMaterialLookupOpen.value = true;
  parentMaterialLookupCursor.value = 0;
  scheduleParentMaterialLookup(form.productCode);
}

function closeParentMaterialLookupLater() {
  window.setTimeout(() => {
    parentMaterialLookupOpen.value = false;
  }, 120);
}

function handleParentMaterialInput(event: Event) {
  const keyword = (event.target as HTMLInputElement).value.trim();
  form.productCode = keyword;
  openParentMaterialLookup();
  form.productName = "";
  form.spec = "";
  form.unit = "";
  form.warehouseCode = "";
  markDirty();
  scheduleParentMaterialLookup(keyword);
}

watch(() => [session.masterDataSessionKey.value,session.accountSetId.value,session.permissionCodes.value.join("|")],
  resetParentMaterialLookup,{flush:"sync"});

function scheduleParentMaterialLookup(keywordSource: string) {
  if (disposed) return;
  if (parentMaterialLookupTimer != null) {
    window.clearTimeout(parentMaterialLookupTimer);
    parentMaterialLookupTimer = undefined;
  }
  const keyword = keywordSource.trim();
  parentRead.cancel();
  const requestSeq = ++parentMaterialLookupRequestSeq;
  parentMaterialLookupOptions.value = [];
  parentMaterialLookupCursor.value = 0;
  parentMaterialLookupLoading.value = true;
  parentMaterialLookupTimer = window.setTimeout(() => {
    parentMaterialLookupTimer = undefined;
    void loadParentMaterialLookupOptions(keyword, requestSeq);
  }, 180);
}

function resetParentMaterialLookup() {
  parentRead.cancel();
  if (parentMaterialLookupTimer != null) {
    window.clearTimeout(parentMaterialLookupTimer);
    parentMaterialLookupTimer = undefined;
  }
  parentMaterialLookupRequestSeq += 1;
  parentMaterialLookupOptions.value = [];
  parentMaterialLookupMessage.value = "";
  parentMaterialLookupLoading.value = false;
}

async function loadParentMaterialLookupOptions(keywordSource: string, requestSeq: number) {
  const keyword = keywordSource.trim();
  const generation=formGeneration, revision=editSeq;
  const result = await parentRead.run(signal=>fetchProductCandidates({ keyword, page: 1, pageSize: 24 }, "bomParent",signal));
  if (disposed || requestSeq !== parentMaterialLookupRequestSeq) {
    return;
  }
  parentMaterialLookupLoading.value = false;
  if (keyword !== form.productCode.trim() || writing.value || generation!==formGeneration || revision!==editSeq) return;
  if (!result) { parentMaterialLookupMessage.value="物料查询超时，请重试"; return; }
  parentMaterialLookupMessage.value = result.ok && result.data
    ? candidateLimitMessage(result.data.total, result.data.rows.length) : result.message;
  if (!result.ok || !result.data) {
    parentMaterialLookupOptions.value = [];
    return;
  }
  parentMaterialLookupOptions.value = result.data.rows
    .filter((row) => String(row.auditStatus ?? "") === "已审核" && (String(row.isProduce ?? "") === "是" || String(row.isSubcontract ?? "") === "是") && String(row.status ?? "") === "启用")
    .map(materialOptionFromRow)
    .filter((option) => option.code);
  const value = normalizeLookupText(form.productCode);
  const nameMatches = parentMaterialLookupOptions.value.filter((option) => normalizeLookupText(option.name) === value);
  const exact = parentMaterialLookupOptions.value.find((option) => normalizeLookupText(option.code) === value)
    ?? (result.data.total === 1 && nameMatches.length === 1 ? nameMatches[0] : undefined);
  if (exact) {
    selectParentMaterialOption(exact);
  }
}

function parentLookupKey(event:KeyboardEvent) {
  if(event.isComposing || event.keyCode===229 || !parentMaterialLookupOpen.value) return;
  if(event.key==="Escape"){parentMaterialLookupOpen.value=false;resetParentMaterialLookup();return;}
  if(!filteredParentMaterialOptions.value.length || !["ArrowUp","ArrowDown","Enter"].includes(event.key)) return;
  event.preventDefault();
  if(event.key==="Enter") confirmParentMaterialLookup();
  else moveParentMaterialLookup(event.key==="ArrowDown"?1:-1);
}

function moveParentMaterialLookup(delta: number) {
  const options = filteredParentMaterialOptions.value;
  if (!options.length) {
    parentMaterialLookupCursor.value = 0;
    return;
  }
  parentMaterialLookupCursor.value = (parentMaterialLookupCursor.value + delta + options.length) % options.length;
}

function confirmParentMaterialLookup() {
  const option = filteredParentMaterialOptions.value[parentMaterialLookupCursor.value]
    ?? filteredParentMaterialOptions.value[0];
  if (option) {
    selectParentMaterialOption(option);
  }
}

function selectParentMaterialOption(option: Pick<BomMaterialOption, "code" | "name" | "spec" | "unit" | "defaultWarehouseCode"> | MasterOption) {
  form.productCode = text(option.code);
  form.productName = text(option.name);
  form.spec = text(option.spec);
  form.unit = text(option.unit);
  form.warehouseCode = text(option.defaultWarehouseCode);
  parentMaterialLookupOpen.value = false;
  resetParentMaterialLookup();
  markDirty();
}

function materialOptionFromRow(row: Record<string, unknown>): BomMaterialOption {
  const code = text(row.code);
  const name = text(row.name);
  const spec = text(row.spec);
  const unit = text(row.unit);
  return {
    code,
    name,
    spec,
    unit,
    defaultWarehouseCode: text(row.defaultWarehouseCode),
    isProduce: (String(row.isProduce ?? "") === "是" || String(row.isSubcontract ?? "") === "是"),
    searchText: normalizeLookupText(`${code} ${name} ${spec} ${unit}`)
  };
}

function closeMaterialSelector() {
  materialSelectorDialogOpen.value = false;
  materialSelectorLineIndex.value = null;
  materialSelectorKeyword.value = "";
}

function selectMaterialSelectorRow(option: MasterOption) {
  const index = materialSelectorLineIndex.value;
  const line = index == null ? null : form.lines[index];
  if (!line) {
    closeMaterialSelector();
    return;
  }
  line.materialCode = text(option.code);
  line.materialName = text(option.name);
  line.spec = text(option.spec);
  line.unit = text(option.unit);
  if (!line.issueWarehouseCode && option.defaultWarehouseCode) {
    line.issueWarehouseCode = text(option.defaultWarehouseCode);
  }
  closeMaterialSelector();
  markDirty();
}

rememberForm({form,message,hasError,parentMaterialLookupMessage,fitments},()=>form.id, writing);
defineExpose({ startNew, loadBom, copyFromBom });

import { useEntryGrid } from "../../entry/useEntryPaste";
useEntryGrid({rows:()=>form.lines,editable:()=>form.enabled && !isAudited.value && !writing.value,dirty:markDirty,
  add:()=>{ if (!bomGrid.value?.filtered()) insertLineAfter(form.lines.length-1); },paste:index=>({documentType:"bom",
    async verify(code,signal){
      const result=await fetchProductCandidates({keyword:"",page:1,pageSize:2,columnFilters:{code:{operator:"等于",value:code}}},"inventory",signal);
      if(!result.ok && !signal.aborted) throw new Error("子件查询失败，请稍后重试");
      const row=result.data?.rows[0];
      if(!result.ok || result.data?.total!==1 || !row || row.code!==code) return;
      return {code,defaultWarehouseCode:String(row.defaultWarehouseCode??""),productId:String(row.id),name:String(row.name),spec:String(row.spec??""),unit:String(row.unit??""),matchKind:"OWN"};
    },
    async warehouse(code,signal){
      const result=await fetchMasterCandidates("warehouse-master-selector",{keyword:"",page:1,pageSize:2,columnFilters:{code:{operator:"等于",value:code}}},signal);
      if(!result.ok && !signal.aborted) throw new Error("仓库查询失败，请稍后重试");
      return result.data?.total===1 && result.data.rows[0]?.code===code;
    },
    validate:(code,qty)=>bomPasteError(code,form.productCode,qty),
    apply(items){
    if(!form.enabled || items.some(item=>bomPasteError(item.productCode,form.productCode,String(item.qty)))) return "请检查母件和用量";
    form.lines.splice(index,items.length,...items.map(item=>({...blankLine(),materialCode:item.productCode,materialName:item.productName??"",spec:item.spec??"",unit:item.unit??"",
      materialQty:String(item.qty),unitQty:String(item.qty),issueWarehouseCode:item.warehouseCode})));
    markDirty();
  }})});
</script>

<style scoped>
.bom-form.master-record-body {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  overflow: auto;
  gap: 0;
  padding: 0;
  background: white;
}

.bom-form .master-record-section {
  flex: 0 0 auto;
}

.bom-form .bom-entry-section {
  min-height: 126px;
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  overflow: hidden;
}

.bom-entry-section :deep(.bom-entry-table) {
  min-height: 0;
  flex: 1 1 auto;
}

.bom-fields {
  display: grid;
  grid-template-columns: repeat(4, minmax(150px, 1fr));
  gap: 10px 14px;
  border: 0;
  padding: 10px;
}

.bom-product-fields {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 10px 14px;
  border: 0;
  padding: 10px;
}

.bom-fields label,
.bom-product-fields label {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 4px;
  color: #5d7188;
  font-size: 12px;
}

.bom-fields label.required > span:first-child::before,
.bom-product-fields label.required > span:first-child::before {
  content: "*";
  margin-right: 2px;
  color: #d1412f;
}


.bom-product-section {
  border-top: 1px solid #e6edf5;
}

.section-title-row {
  display: flex;
  align-items: center;
  gap:8px;
}
.section-title-row h3 { margin-right:auto }
.section-title-row a[target="_blank"] { padding:5px 10px; border:1px solid #bacada; border-radius:6px; text-decoration:none; color:#12569c }
.bom-fields label > span:first-child { text-align:left; align-self:flex-start }
.bom-product-fields [data-field=remark] { grid-column:1/-1 }
.diff-grid { height:calc(38px + var(--rows) * var(--table-core-row-height)); min-height:0 }
</style>
