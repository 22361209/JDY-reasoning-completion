<template>
  <AppButton v-if="billNo.trim()" class="bill-number-copy" :class="{'copy-inline': compact, 'grid-link': !!$slots.default}"
    :title="hint || '复制'+(label || '单号')" :aria-label="'复制'+(label || '单号')" size="xs" variant="link"
    :icon="compact && !$slots.default ? 'copy' : undefined" :icon-only="compact && !$slots.default"
    type="button" aria-live="polite" @click.stop.prevent="copy">
    <slot>{{ hint || "复制单号" }}</slot>
  </AppButton>
  <Teleport to="body" v-if="(compact || $slots.default) && hint"><span class="copy-feedback" role="status">{{ hint }}</span></Teleport>
</template>

<script setup lang="ts">
import { ref, watch } from "vue";
import AppButton from "./ui/AppButton.vue";

const props = withDefaults(defineProps<{ billNo: string; compact?:boolean; label?:string }>(), { compact: true });
const hint = ref("");
watch(hint, (value, _, cleanup) => {
  if (!value) return;
  const timer = setTimeout(() => { hint.value = ""; }, 1800);
  cleanup(() => clearTimeout(timer));
});
watch(() => props.billNo, () => { hint.value = ""; });

async function copy() {
  const number = props.billNo.trim();
  if (!number) return;
  let copied = false;
  try {
    await navigator.clipboard.writeText(number);
    copied = true;
  } catch {
    const previous = document.activeElement;
    const field = document.createElement("textarea");
    field.value = number;
    field.style.cssText = "position:fixed;left:-9999px";
    document.body.append(field);
    try {
      field.select();
      copied = document.execCommand("copy");
    } catch {
      copied = false;
    } finally {
      field.remove();
      if (previous instanceof HTMLElement) previous.focus();
    }
  }
  if (number === props.billNo.trim()) hint.value = copied ? "已复制"+(props.label || "单号") : "请手动复制";
}
</script>

<style>
label:has(> .bill-number-copy) {
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
}
label:has(> .bill-number-copy) > input {
  grid-column: 1 / -1;
  grid-row: 2;
  min-width: 0;
}
label > .bill-number-copy {
  grid-column: 2;
  grid-row: 1;
}
</style>
