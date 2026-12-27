<script setup lang="ts">
import { onBeforeUnmount, onMounted, provide, ref } from "vue";
import { modalLayer } from "../../workspace/overlayStack";
const props = defineProps<{ title: string; busy?: boolean; wide?: boolean }>();
const emit = defineEmits<{ close: [] }>();
const dialog = ref<HTMLDialogElement>();
provide("kit-dialog", true);
let release: (() => void) | undefined;
onMounted(() => {
  release = modalLayer(dialog.value!, () => { if (!props.busy) emit("close"); });
  dialog.value!.showModal();
});
onBeforeUnmount(() => { dialog.value?.close(); release?.(); });
</script>
<template>
  <dialog ref="dialog" class="kit-dialog" :class="{ wide }" :aria-label="title" @cancel.prevent>
    <header class="kit-bar">
      <b>{{ title }}</b>
      <button type="button" class="kit-link kit-end" aria-label="关闭" :disabled="busy" @click="emit('close')">
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true">
          <path d="M3 3l10 10M13 3L3 13" />
        </svg>
      </button>
    </header>
    <slot />
  </dialog>
</template>
