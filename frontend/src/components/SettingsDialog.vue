<script setup lang="ts">
import { ref, watch, onBeforeUnmount } from "vue";
import { modalLayer } from "../modules/workspace/overlayStack";
import "./settings.css";

defineOptions({ inheritAttrs: false });
const props = defineProps<{ label: string; busy?: boolean }>();
const emit = defineEmits<{ close: [] }>();
const dialog = ref<HTMLDialogElement>();
let release: (() => void) | undefined;
watch(dialog, el => {
  if (!el) return;
  release = modalLayer(el, () => {
    if (!props.busy) emit("close");
  });
  el.showModal();
}, { flush: "post" });
onBeforeUnmount(() => {
  dialog.value?.close();
  release?.();
});
</script>

<template>
  <Teleport to="body">
    <dialog v-bind="$attrs" ref="dialog" class="erp-settings-dialog" :aria-label="label" aria-modal="true"
      @cancel.prevent @click.self="!props.busy && emit('close')">
      <slot />
    </dialog>
  </Teleport>
</template>
