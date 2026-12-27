<template>
  <StandardDocPage :dirty="dirty"
      :title="title"
      :subtitle="subtitle"
      :show-subtitle="showSubtitle"
      :status-label="statusLabel"
      :status-class="statusClass"
    >
      <template v-if="$slots['parent-lines']" #parent-lines><slot name="parent-lines" /></template>
      <template v-if="$slots['child-lines']" #child-lines><slot name="child-lines" /></template>
      <template #tools><slot name="tools" /></template>
      <template #actions>
        <span v-if="dirty" class="dirty-tip">未保存</span>
        <TradeOutputMenu v-if="tradeForm" :form="tradeForm" :allowed="canOutput" />
        <ActionBar document-mode :actions="documentActions" @action="handleAction">
          <template #joint><slot name="joint" /></template>
          <template v-if="$slots.collaboration" #collaboration><slot name="collaboration" /></template>
        </ActionBar>
      </template>


    <div v-if="persistent" data-testid="form-message" class="form-message document-message" role="alert">{{ message }} <slot name="retry" /></div>
    <Transition name="feedback">
      <div v-if="visible && message && !persistent" class="doc-toast" data-testid="form-message" role="status">
        {{ message }} <button type="button" aria-label="关闭提示" @click="visible=false">×</button>
      </div>
    </Transition>
    <div v-if="locked" class="lock-banner" data-testid="lock-banner">
      {{ lockMessage || "单据已被他人打开，只读" }}
      <button v-if="canOverrideLock" type="button" data-testid="override-document-lock" @click="$emit('overrideLock')">踢走并编辑</button>
    </div>

    <slot v-if="!persistent" name="retry" />
    <slot />

    <div v-if="pendingCreateConfirm" class="modal-mask" data-testid="new-document-unsaved-dialog">
      <div class="dialog risky-action-dialog">
        <h3>未保存提示</h3>
        <p>当前单据有未保存内容。继续新增会放弃当前未保存内容。</p>
        <div class="dialog-actions">
          <button type="button" data-testid="new-document-unsaved-cancel" @click="pendingCreateConfirm = false">取消</button>
          <button class="primary-action" type="button" data-testid="new-document-unsaved-confirm" @click="confirmCreate">继续新增</button>
        </div>
      </div>
    </div>
  </StandardDocPage>
  <DocumentPrintPreviewDialog v-if="previewOpen && printTarget && canOutput && showPrint"
    :type="printTarget.type" :bill-no="printTarget.billNo" :version="printTarget.version"
    :initial-mode="printTarget.mode" @close="previewOpen=false" />
</template>

<script setup lang="ts">
import TradeOutputMenu from "./TradeOutputMenu.vue";
import type { OrderForm } from "../app/documentModel";
import DocumentPrintPreviewDialog from "../modules/print/DocumentPrintPreviewDialog.vue";
import type { DisplayMode } from "../app/displayMode";
import { inject, provide, computed, onBeforeUnmount, ref, watch } from "vue";
import { useSessionStore } from "../stores/session";
import ActionBar from "./ActionBar.vue";
import { buildDocumentActions } from "./actions/documentActionRules";
import StandardDocPage from "./StandardDocPage.vue";

const props = withDefaults(defineProps<{
  title: string;
  subtitle: string;
  showSubtitle?: boolean;
  statusLabel: string;
  statusClass: string;
  locked: boolean;
  lockMessage?: string;
  canOverrideLock?: boolean;
  dirty: boolean;
  message: string;
  canCreate?: boolean;
  confirmationContext?: () => string;
  canSave: boolean;
  canAudit: boolean;
  canReverse: boolean;
  canRedReverse?: boolean;
  canVoid: boolean;
  canClose?: boolean;
  canUnclose?: boolean;
  canFreeze?: boolean;
  canUnfreeze?: boolean;
  canDelete: boolean;
  canOutput: boolean;
  tradeForm?: OrderForm;
  printTarget?: {type:string; billNo:string; version:string; mode?:DisplayMode};
  showCreate?: boolean;
  showSave?: boolean;
  showAudit?: boolean;
  showReverse?: boolean;
  showRedReverse?: boolean;
  showVoid?: boolean;
  settlement?: boolean;
  showClose?: boolean;
  showUnclose?: boolean;
  showFreeze?: boolean;
  showUnfreeze?: boolean;
  showDelete?: boolean;
  showExport?: boolean;
  showPrint?: boolean;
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
}>(), {
  showSubtitle: false,
  lockMessage: "",
  canOverrideLock: false,
  canCreate: true,
  canRedReverse: undefined,
  canClose: false,
  canUnclose: false,
  canFreeze: false,
  canUnfreeze: false,
  showCreate: true,
  showSave: true,
  showAudit: true,
  showReverse: true,
  showRedReverse: true,
  showVoid: true,
  showClose: true,
  showUnclose: true,
  showFreeze: true,
  showUnfreeze: true,
  showDelete: true,
  showExport: true,
  showPrint: true,
  showPushDown: false,
  canPushDown: false,
  pushDownLabel: "下推",
  pushDownTestId: "push-down-document",
  showSourceSelect: false,
  canSourceSelect: false,
  sourceSelectLabel: "选源单",
  sourceSelectTestId: "select-source-document",
  showExtraAction: false,
  canExtraAction: false,
  extraActionLabel: "执行",
  extraActionTestId: "extra-document-action"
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
}>();

const session = useSessionStore();
const previewOpen = ref(false);
function openPrint() {
  if (!props.printTarget) return emit("printDocument");
  if (props.showPrint && props.canOutput && props.printTarget.billNo.trim()) previewOpen.value = true;
}
if (props.printTarget) provide("openTradePrintPreview",openPrint);
watch(() => props.canOutput && props.showPrint, allowed => {
  if (!allowed) previewOpen.value = false;
}, {flush:"sync"});
const pendingCreateConfirm = ref(false);
let disposed = false;
function clearCreateConfirmation() { pendingCreateConfirm.value = false; }
// Observe the source values directly: parent renders may batch a revoke/restore or bill ABA.
watch(() => JSON.stringify([
  session.masterDataSessionKey.value,
  session.accountSetId.value || session.accountSetCode.value,
  session.permissionCodes.value,
  props.confirmationContext?.()
]), clearCreateConfirmation, { flush: "sync" });
onBeforeUnmount(() => { disposed = true; clearCreateConfirmation(); });
const documentActions = computed(() => buildDocumentActions(props).map(action => {
  if (props.settlement && action.key === "close") return { ...action, label: "手动结案" };
  if (props.settlement && action.key === "unclose") return { ...action, label: "反结案" };
  return action;
}));
watch(() => [props.locked, props.canCreate, props.showCreate], () => {
  if (props.locked || !props.canCreate || !props.showCreate) pendingCreateConfirm.value = false;
}, { flush: "sync" });

const validate = inject<(message:string)=>void>("entry-validation", () => {});
const persistent = computed(() => /版本|冲突|已被|锁定|刷新后|不可逆|详情(?:加载|刷新|读取)失败|加载完整详情失败/.test(props.message || ""));
const visible = ref(false);
const validationAttempt = inject("document-validation", ref(0));
// A synchronous retry may end with exactly the same message after Vue batches updates.
watch([() => props.message, validationAttempt], ([message], _, cleanup) => {
  visible.value = Boolean(message) && !persistent.value;
  if (!message) return;
  validate(message);
  if (persistent.value) return;
  const timer = window.setTimeout(() => visible.value = false, 3800);
  cleanup(() => window.clearTimeout(timer));
}, { flush: "post" });

function handleAction(key: string) {
  if (disposed) return;
  const action = documentActions.value.find(item => item.key === key);
  if (!action?.visible || !action.enabled) return;
  const handlers: Record<string, () => void> = {
    create: requestCreate,
    save: () => emit("save"),
    audit: () => emit("audit"),
    reverse: () => emit("reverse"),
    redReverse: () => emit("redReverse"),
    close: () => emit("closeDocument"),
    unclose: () => emit("uncloseDocument"),
    freeze: () => emit("freezeDocument"),
    unfreeze: () => emit("unfreezeDocument"),
    void: () => emit("voidDocument"),
    sourceSelect: () => emit("sourceSelect"),
    pushDown: () => emit("pushDown"),
    extra: () => emit("extraAction"),
    delete: () => emit("deleteDocument"),
    export: () => emit("exportDocument"),
    print: openPrint
  };
  handlers[key]?.();
}

const newTab=inject<(()=>void)|undefined>("workspace-new",undefined);
function requestCreate() {
  if (disposed || props.locked || !props.canCreate || !props.showCreate) return;
  if (newTab) return newTab();
  if (props.dirty) {
    pendingCreateConfirm.value = true;
    return;
  }
  emit("create");
}

function confirmCreate() {
  if (!pendingCreateConfirm.value) return;
  pendingCreateConfirm.value = false;
  if (disposed || props.locked || !props.canCreate || !props.showCreate) return;
  emit("create");
}
</script>
