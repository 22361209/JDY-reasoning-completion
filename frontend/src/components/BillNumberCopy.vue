<template>
  <AppButton class="bill-number-copy" v-if="billNo.trim()" size="compact" type="button" aria-live="polite" @click.stop.prevent="copy">{{ hint || "复制单号" }}</AppButton>
</template>

<script setup lang="ts">
import { ref, watch } from "vue";
import AppButton from "./ui/AppButton.vue";

const props = defineProps<{ billNo: string }>();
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
  if (number === props.billNo.trim()) hint.value = copied ? "已复制单号" : "请手动复制";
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
