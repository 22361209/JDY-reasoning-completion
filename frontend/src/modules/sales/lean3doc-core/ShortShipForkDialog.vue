<script setup lang="ts">
import { computed, ref, watch, watchPostEffect } from "vue";
import { shortShipView, type DispatchPreview, type ShortShipFork } from "./lean3docModel";

const props = defineProps<{
  open: boolean;
  noticeLineId: string;
  preview: DispatchPreview;
  busy?: boolean;
}>();
const emit = defineEmits<{
  close: [];
  confirm: [decision: { noticeLineId: string; fork: ShortShipFork }];
}>();
const modal = ref<HTMLDialogElement>();
const choice = ref<ShortShipFork>();
watch(() => [props.open, props.noticeLineId, props.preview.picking, props.preview.packed,
  props.preview.actual, props.preview.urgent], () => { choice.value = undefined; });
watchPostEffect(() => {
  if (!props.open) modal.value?.close();
  else if (!modal.value?.open) modal.value?.showModal();
});
const view = computed(() => shortShipView(props.preview, choice.value));
const disabled = computed(() => props.busy || !props.open || !props.noticeLineId.trim()
  || !view.value.required || !view.value.canConfirm);
function confirm() {
  if (!disabled.value && choice.value) emit("confirm", { noticeLineId: props.noticeLineId, fork: choice.value });
}
</script>

<template>
  <dialog ref="modal" class="dialog short-ship" aria-label="确认短发余量处理" @cancel.prevent="!busy && emit('close')">
    <h3>确认短发余量处理</h3>
    <p v-if="view.required">本次实发 {{ preview.actual }}，请确认余下 <strong>{{ view.remaining }}</strong> 如何处理。</p>
    <p v-else role="alert">当前数量不适用短发，请返回核对实发数量和打包情况。</p>
    <fieldset :disabled="busy || !view.required" aria-label="余量处理方式">
      <label>
        <input v-model="choice" type="radio" name="fork" value="SHORT_RELEASE_TO_ORDER" />
        <span><strong>缺货短发</strong>关闭本通知行，释放剩余预占，退回原订单待发。</span>
      </label>
      <label>
        <input v-model="choice" type="radio" name="fork" value="EXPORT_HOLD_CONTAINER" :disabled="!view.canHold" />
        <span><strong>外贸留柜</strong>已打包余量继续预占，等下个柜子出库。
          <small v-if="view.required && !view.canHold">余量尚未全部打包，不能留柜。</small>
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
.short-ship { width: 460px; color: var(--erp-color-text, #173252); }
.short-ship::backdrop { background: #0c223c59; }
fieldset { display: grid; gap: 10px; margin: 14px 0 0; padding: 0; border: 0; min-width: 0; }
label { display: flex; align-items: center; gap: 10px; padding: 12px; border: 1px solid #c5d3e2; border-radius: 8px; cursor: pointer; }
label:has(:checked) { border-color: #1767ba; background: #eef6ff; }
label:has(:disabled) { color: #596a7c; background: #f4f6f8; cursor: default; }
span { line-height: 1.6; }
span strong, small { display: block; }
</style>
