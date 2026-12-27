<script setup lang="ts">
import { onBeforeUnmount, watch, provide, ref } from "vue";
import ModalClose from "../../../components/ui/ModalClose.vue";
import { modalLayer } from "../../workspace/overlayStack";
const props = defineProps<{ title: string; busy?: boolean; wide?: boolean }>();
const emit = defineEmits<{ close: [] }>();
const dialog = ref<HTMLDialogElement>();
provide("kit-dialog", true);
let release: (() => void) | undefined;
watch(dialog, element => {
  if (!element || release) return;
  release = modalLayer(element, () => { if (!props.busy) emit("close"); });
  try { element.showModal(); }
  catch { release?.(); release = undefined; emit("close"); }
}, { flush: "post" });
onBeforeUnmount(() => { dialog.value?.close(); release?.(); release = undefined; });
</script>
<template>
  <dialog ref="dialog" class="kit-dialog" :class="{ wide }" :aria-label="title" @cancel.prevent>
    <header class="kit-bar">
      <b>{{ title }}</b>
      <ModalClose inline :disabled="busy" @close="emit('close')" />
    </header>
    <slot />
  </dialog>
</template>
