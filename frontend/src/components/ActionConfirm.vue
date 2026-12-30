<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref } from "vue";
import { dialogDismiss, showLayer } from "../modules/workspace/overlayStack";
import { cleanProductionReason } from "../modules/production/productionReason";

const panel = ref<HTMLDialogElement>();
const message = ref("");
const danger = ref(false);
type ReasonRule = { label: string; min: number; max: number }
const withReason = ref<boolean | ReasonRule>(false);
const reason = ref("");
const error = ref("");
let pending: ((answer: string) => void) | undefined;
let release: (() => void) | undefined;
function finish(answer = "") {
  const resolve = pending;
  pending = undefined;
  release?.();
  release = undefined;
  resolve?.(answer);
}
const dismiss = dialogDismiss(() => finish());
onBeforeUnmount(() => finish());
function ask(text: string, requireReason: boolean | ReasonRule = false, variant: "primary" | "danger" = "primary"): Promise<string> {
  if (!panel.value || pending) return Promise.resolve("");
  message.value = text;
  danger.value = variant === "danger";
  reason.value = error.value = "";
  withReason.value = requireReason;
  return new Promise<string>(resolve => {
    pending = resolve;
    void open(resolve);
  });
}
async function open(owner: (answer: string) => void) {
  await nextTick();
  if (pending !== owner) return;
  if (!panel.value) return finish();
  try {
    release = showLayer(panel.value, dismiss.close);
  } catch {
    finish();
  }
}
function confirm() {
  const value = withReason.value ? cleanProductionReason(reason.value) : "确认";
  const rule = withReason.value;
  if (typeof rule === "object") {
    const size = Array.from(value).length;
    if (size < rule.min || size > rule.max) {
      error.value = `请填写${rule.label}（${rule.min} 至 ${rule.max} 字）`;
      return;
    }
  } else if (!value || value.length > 1000) {
    error.value = "请填写操作原因，最多1000字。";
    return;
  }
  finish(value);
}
defineExpose({ ask, cancel: () => finish() });
</script>

<template>
  <Teleport to="body">
    <dialog ref="panel" aria-label="确认操作" class="action-confirm" @cancel.prevent
      @pointerdown.capture="dismiss.pointerdown" @pointercancel="dismiss.pointercancel" @click="dismiss.click">
      <header><strong>确认操作</strong><ModalClose inline @close="dismiss.close" /></header>
      <p>{{ message }}</p>
      <label v-if="typeof withReason === 'object'">{{ withReason.label }}（必填，{{ withReason.min }} 至 {{ withReason.max }} 字）
        <textarea v-model="reason" rows="4" required />
      </label>
      <label v-else-if="withReason">操作原因<textarea v-model="reason" rows="4" maxlength="1000" /></label>
      <p v-if="error" role="alert">{{ error }}</p>
      <DialogFooter>
        <template #cancel><AppButton variant="secondary" autofocus @click="dismiss.close">取消</AppButton></template>
        <template #confirm><AppButton :variant="danger ? 'danger' : 'primary'" @click="confirm">确认</AppButton></template>
      </DialogFooter>
    </dialog>
  </Teleport>
</template>

<style scoped>
.action-confirm { width:min(400px,90vw); box-sizing:border-box; padding:16px; border:1px solid #a2afbf; border-radius:6px; background:white; color:#1b324a; overflow-wrap:anywhere; }
.action-confirm header,.action-confirm footer { display:flex; align-items:center; justify-content:space-between; gap:10px; }
.action-confirm footer { justify-content:flex-end; margin-top:14px; }
.action-confirm textarea { display:block; width:100%; box-sizing:border-box; font:inherit; resize:vertical; }
.action-confirm [role=alert] { color:#942417; }
</style>
