<script setup lang="ts">
import { computed, ref, watch, watchPostEffect, onBeforeUnmount } from "vue";
import { modalLayer } from "../../workspace/overlayStack";
import { shortShipView, type DispatchPreview, type ShortShipFork } from "./lean3docModel";

const props = defineProps<{
  open: boolean;
  noticeLineId: string;
  preview: DispatchPreview;
  busy?: boolean;
}>();
const emit = defineEmits<{
  close: [];
  confirm: [decision: { noticeLineId: string; urgent: boolean; fork?: ShortShipFork }];
}>();
const modal = ref<HTMLDialogElement>();
const urgent = ref(false);
const choice = ref<ShortShipFork>();
watch(() => [props.open, props.noticeLineId, props.preview.picking, props.preview.packed,
  props.preview.actual, props.preview.urgent], () => { choice.value = undefined; urgent.value = false; });
let release: (() => void) | undefined;
function dismiss() {
  modal.value?.close();
  release?.();
  release = undefined;
}
onBeforeUnmount(dismiss);
watchPostEffect(() => {
  const el = modal.value;
  if (!props.open) dismiss();
  else if (el && !el.open) {
    release = modalLayer(el, () => { if (!props.busy) emit("close"); });
    el.showModal();
  }
});
const view = computed(() => shortShipView({ ...props.preview, urgent: urgent.value }, choice.value));
const disabled = computed(() => props.busy || !props.open || !props.noticeLineId.trim()
  || !view.value.canConfirm);
function confirm() {
  if (!disabled.value) emit("confirm", { noticeLineId: props.noticeLineId, urgent: urgent.value, fork: choice.value });
}
</script>

<template>
  <dialog ref="modal" class="dialog short-ship" aria-label="确认短发余量处理" @cancel.prevent>
    <ModalClose :disabled="busy" @close="emit('close')" />
    <h3>出库确认 · 短发与急单直发</h3>
    <p>待拣 {{ preview.picking }}　已打包 {{ preview.packed }}　实发 {{ preview.actual }}</p>
    <label><input v-model="urgent" type="checkbox" :disabled="busy || !view.needsUrgent" />
      <span><strong>急单直发</strong>先扣已打包量，差额直接从待拣扣减并留痕。</span>
    </label>
    <p v-if="view.required">本次实发 {{ preview.actual }}，请确认余下 <strong>{{ view.remaining }}</strong> 如何处理。</p>
    <p v-else-if="!view.valid" role="alert">请核对实发量，超出已打包量须勾选急单直发。</p>
    <p v-else>本次全部发出，无剩余预占。</p>
    <fieldset :disabled="busy || !view.required" aria-label="余量处理方式">
      <label>
        <input v-model="choice" type="radio" name="fork" value="SHORT_RELEASE_TO_ORDER" />
        <span><strong>缺货短发</strong>关闭本通知行，释放剩余预占，退回原订单待发。</span>
      </label>
      <label>
        <input v-model="choice" type="radio" name="fork" value="EXPORT_HOLD_CONTAINER" :disabled="!view.canHold" />
        <span><strong>外贸留柜</strong>已打包余量继续预占，等下个柜子出库。
          <small v-if="view.hasPicking">余量尚未全部打包，不能留柜。</small>
        </span>
      </label>
    </fieldset>
    <div class="dialog-actions">
      <button type="button" :disabled="busy" @click="emit('close')">取消</button>
      <button type="button" class="primary-action" :disabled="disabled" @click="confirm">确认处理</button>
    </div>
  </dialog>
</template>

<style scoped>
.short-ship { width: 480px; margin: auto; padding: 22px; border: none; border-radius: 10px; color: var(--erp-color-text, #173252); }
.short-ship::backdrop { background: #0c223c59; }
fieldset { display: grid; gap: 10px; margin: 14px 0 0; padding: 0; border: 0; min-width: 0; }
label { display: flex; align-items: center; gap: 10px; padding: 12px; border: 1px solid #c5d3e2; border-radius: 8px; cursor: pointer; }
label:has(:checked) { border-color: #1767ba; background: #eef6ff; }
label:has(:disabled) { background: #f4f6f8; cursor: default; }
span { line-height: 1.6; }
span strong, small { display: block; }
button:disabled, fieldset:disabled label, label:has(:disabled) { color: #576778; opacity: 1; }
</style>
