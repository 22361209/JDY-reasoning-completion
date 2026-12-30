<template>
  <StandardDocPage v-bind="$attrs" :dirty="dirty"
      :title="title"
      :bill-no="confirmationContext?.() || printTarget?.billNo"
      :subtitle="subtitle"
      :show-subtitle="showSubtitle"
      :status-label="statusLabel"
      :status-class="statusClass"
    >
      <template v-if="$slots['parent-lines']" #parent-lines><slot name="parent-lines" /></template>
      <template v-if="$slots['child-lines']" #child-lines><slot name="child-lines" /></template>
      <template #actions="{ audited }">
        <ActionBar document-mode :compact-extras="compactExtras" :audited="audited" :actions="documentActions" @action="handleAction">
          <template #joint><slot name="joint" /></template>
          <template v-if="stocks || $slots.collaboration" #collaboration>
            <slot name="collaboration">
              <button v-if="stocks" type="button" data-testid="refresh-entry-stock"
                title="按行查询库存，未指定仓库时合计全仓" @click="stocks.refresh()">更新库存</button>
            </slot>
          </template>
        </ActionBar>
        <TradeOutputMenu v-if="tradeForm" class="doc-output" :form="tradeForm" :allowed="canOutput"
          @preview="openPrint" @printed="emit('printed',$event)" />
      </template>


    <FeedbackToast :message="message" :attempt="validationAttempt" :persistent="persistent" data-testid="form-message" />
    <div class="doc-notices">
      <div v-if="stocks?.notice.value" role="status" class="line-stock-notice">{{ stocks.notice.value }}</div>
      <div v-if="locked" class="lock-banner" aria-live="polite" data-testid="lock-banner">
        {{ lockMessage || "单据已被他人打开，只读" }}
        <button v-if="canOverrideLock" type="button" data-testid="override-document-lock" @click="$emit('overrideLock')">踢走并编辑</button>
      </div>
      <div v-if="$slots.retry" class="doc-retry"><slot name="retry" /></div>
    </div>
    <slot />

  </StandardDocPage>
  <DocumentPrintPreviewDialog v-if="previewOpen && printTarget && canOutput && showPrint"
    :type="printTarget.type" :bill-no="printTarget.billNo" :version="printTarget.version"
    :initial-mode="printTarget.mode" @printed="emit('printed',$event)" @close="previewOpen=false" />
</template>

<script setup lang="ts">
import { lineStockPreview } from "../modules/documents/useLineStockPreview";
import FeedbackToast from "./FeedbackToast.vue";
import TradeOutputMenu from "./TradeOutputMenu.vue";
import type { OrderForm } from "../app/documentModel";
import DocumentPrintPreviewDialog from "../modules/print/DocumentPrintPreviewDialog.vue";
import type { DisplayMode } from "../app/displayMode";
import { inject, provide, computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import { useSessionStore } from "../stores/session";
import ActionBar from "./ActionBar.vue";
import { buildDocumentActions, isReadOnlyDocument } from "./actions/documentActionRules";
import StandardDocPage from "./StandardDocPage.vue";

const stocks = lineStockPreview();
defineOptions({ inheritAttrs: false });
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
  saveForNew?: (afterSave:()=>void) => Promise<boolean | void> | void;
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
  compactExtras?: boolean;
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
  printed:[count:number];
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
let disposed = false;
const creating=ref(false);
let context=0;
watch(()=>JSON.stringify([session.masterDataSessionKey.value,session.accountSetId.value,session.permissionCodes.value]),
  ()=>{context++;},{flush:"sync"});
onBeforeUnmount(()=>{disposed=true;});
const documentActions = computed(() => buildDocumentActions(props).map(action => {
  if (creating.value && ["save","create"].includes(action.key)) return {...action,enabled:false};
  if (props.settlement && action.key === "close") return { ...action, label: "手动结案" };
  if (props.settlement && action.key === "unclose") return { ...action, label: "反结案" };
  return action;
}));
const validate = inject<(message:string)=>void>("entry-validation", () => {});
const persistent = computed(() => /版本|冲突|已被|锁定|刷新后|不可逆|详情(?:加载|刷新|读取)失败|加载完整详情失败/.test(props.message || ""));
const validationAttempt = inject("document-validation", ref(0));
// A synchronous retry may end with exactly the same message after Vue batches updates.
watch([() => props.message, validationAttempt], ([message]) => {
  if (message) validate(message);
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
const validateDate=inject<()=>boolean>("entry-date-validation",()=>true);
const saveDraft=inject<typeof props.saveForNew>("document-save-for-new",undefined);
async function requestCreate() {
  const audited = isReadOnlyDocument(props.statusLabel);
  if (creating.value || disposed || props.locked || !props.canCreate || !props.showCreate) return;
  const scope=context;
  let completed=false;
  async function openBlank() {
    await nextTick();
    if (completed || disposed || scope!==context || props.locked || !props.canCreate || !props.showCreate || (!audited && props.dirty)) return;
    completed=true;
    if (newTab) newTab();
    else emit("create");
  }
  if (audited || !props.dirty) return openBlank();
  if (!validateDate()) return;
  const save=props.saveForNew ?? saveDraft;
  if (!save || !props.canSave) {
    validate("当前草稿无法保存，请核对单据状态和权限。");
    return;
  }
  creating.value=true;
  try {
    // Delayed confirmations retain this continuation only on the pending save.
    if (await save(openBlank)===true) await openBlank();
  } finally { creating.value=false; }
}
</script>

<style scoped>
.line-stock-notice { color: #214569; background: #eff6ff; padding: 3px 10px; font-size: 13px; }
</style>
