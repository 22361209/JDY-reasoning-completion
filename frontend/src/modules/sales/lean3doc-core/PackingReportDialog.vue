<script setup lang="ts">
import { computed, reactive, ref, watch, watchPostEffect, onBeforeUnmount } from "vue";
import { modalLayer } from "../../workspace/overlayStack";
import { isPartial, packingError, type PackInput, type PackingDraft, type Recipient } from "./lean3docModel";

const props = defineProps<{
  open: boolean;
  noticeLineId?: string;
  picking: string;
  recipients: readonly Recipient[];
  busy?: boolean;
  failure?: string;
}>();
const emit = defineEmits<{
  close: [];
  confirm: [report: PackInput];
}>();

const boxes = ref<HTMLInputElement>();
const modal = ref<HTMLDialogElement>();
const empty = (): PackingDraft => ({ quantity: props.picking, boxes: "", mark: "", notify: false, recipientId: "" });
const draft = reactive(empty());
const resolution = ref<PackInput["shortResolution"]>();
const partial = computed(() => !!props.noticeLineId && isPartial(draft.quantity, props.picking));
watch(() => [props.open, props.noticeLineId, draft.quantity], () => { resolution.value = undefined; });
watch(() => [props.open, props.noticeLineId, props.picking], () => Object.assign(draft, empty()));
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
    if (!props.noticeLineId) boxes.value?.focus();
  }
});
const error = computed(() => packingError(draft, props.picking, props.recipients));
const disabled = computed(() => props.busy || !props.open || (partial.value && !resolution.value) || !!error.value);
function confirm() {
  if (disabled.value) return;
  emit("confirm", {
    shortResolution: partial.value ? resolution.value : undefined,
    noticeLineId: props.noticeLineId, quantity: draft.quantity, boxes: Number(draft.boxes),
    mark: draft.mark.trim(), remindUserId: draft.notify ? draft.recipientId : undefined
  });
}
</script>

<template>
  <dialog ref="modal" class="dialog packing-report" aria-label="打包回报" @cancel.prevent>
    <ModalClose :disabled="busy" @close="emit('close')" />
    <h3>打包回报 · {{ noticeLineId ? "分批打包" : "全部按数包齐" }}</h3>
    <p>{{ noticeLineId ? "本行" : "整单" }}待拣 <strong>{{ picking }}</strong>，回报后转为已打包待发，出库审核时扣减现存量。</p>
    <form @submit.prevent="confirm">
      <fieldset :disabled="busy">
        <label v-if="noticeLineId">本次打包数量
          <input v-model.trim="draft.quantity" inputmode="decimal" maxlength="19" required autofocus />
        </label>
        <label>{{ noticeLineId ? "本次箱数" : "总箱数" }}
          <input ref="boxes" v-model.trim="draft.boxes" inputmode="numeric" maxlength="10" required placeholder="请输入箱数" />
        </label>
        <label v-if="partial" class="wide">短包余量
          <select v-model="resolution" required>
            <option :value="undefined" disabled>请选择处理方式</option>
            <option value="KEEP_PICKING">维持待拣，继续凑货</option>
            <option value="SHORT_RELEASE_TO_ORDER">缺货释占，退回订单</option>
          </select>
        </label>
        <label class="wide">唛头
          <input v-model="draft.mark" maxlength="500" placeholder="选填，如客户箱唛或柜号" />
        </label>
        <label class="wide reminder">
          <input v-model="draft.notify" type="checkbox" />发送约车协同提醒
        </label>
        <label v-if="draft.notify" class="wide">提醒接收人
          <select v-model="draft.recipientId" required>
            <option value="" disabled>请选择接收人</option>
            <option v-for="person in recipients" :key="person.id" :value="person.id">{{ person.name }}</option>
          </select>
        </label>
      </fieldset>
      <p v-if="error && (draft.boxes || !draft.quantity || draft.notify)" role="status" class="form-error">{{ error }}</p>
      <p v-if="failure" role="alert" class="form-error">{{ failure }}</p>
      <div class="dialog-actions">
        <button type="button" :disabled="busy" @click="emit('close')">取消</button>
        <button type="submit" class="primary-action" :disabled="disabled">确认回报</button>
      </div>
    </form>
  </dialog>
</template>

<style scoped>
.packing-report { width: 480px; margin: auto; padding: 22px; border: none; border-radius: 10px; color: var(--erp-color-text, #173252); }
.packing-report::backdrop { background: #0c223c59; }
fieldset { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; border: 0; margin: 16px 0 0; padding: 0; min-width: 0; }
label { display: grid; gap: 6px; min-width: 0; }
input:not([type="checkbox"]), select { width: 100%; min-width: 0; padding: 7px; border: 1px solid #bac9d8; border-radius: 5px; }
.wide { grid-column: 1 / -1; }
.reminder { display: flex; align-items: center; }
.form-error { color: #a13320; }
button:disabled, fieldset:disabled label, label:has(:disabled) { color: #576778; opacity: 1; }
</style>
