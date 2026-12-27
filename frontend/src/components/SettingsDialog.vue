<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount } from "vue";
import "./settings.css";

defineOptions({ inheritAttrs: false });
defineProps<{ label: string }>();
const emit = defineEmits<{ close: [] }>();
const dialog = ref<HTMLDialogElement>();
let trigger: HTMLElement | null;
onMounted(() => {
  trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  dialog.value?.showModal();
});
onBeforeUnmount(() => {
  dialog.value?.close();
  if (trigger?.isConnected) trigger.focus({ preventScroll: true });
});
</script>

<template>
  <Teleport to="body">
    <dialog v-bind="$attrs" ref="dialog" class="erp-settings-dialog" :aria-label="label" aria-modal="true"
      @cancel.prevent="emit('close')" @keydown.esc.stop.prevent="emit('close')">
      <slot />
    </dialog>
  </Teleport>
</template>
