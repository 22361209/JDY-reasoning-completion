<script setup lang="ts">
import { ref, watch, onBeforeUnmount } from "vue";
import { modalLayer } from "../modules/workspace/overlayStack";
import "./settings.css";

defineOptions({ inheritAttrs: false });
const props = defineProps<{ label: string; busy?: boolean }>();
const emit = defineEmits<{ close: [] }>();
const dialog = ref<HTMLDialogElement>();
let release: (() => void) | undefined;
// The native dialog is also the event target for its padding and backdrop.
let backdropPressed = false;
function onBackdrop(event: MouseEvent) {
  const el = dialog.value;
  if (!el || event.target !== el) return false;
  const rect = el.getBoundingClientRect();
  return event.clientX < rect.left || event.clientX > rect.right
    || event.clientY < rect.top || event.clientY > rect.bottom;
}
function startPress(event: PointerEvent) {
  backdropPressed = !props.busy && event.button === 0 && onBackdrop(event);
}
function finishPress(event: MouseEvent) {
  const startedOutside = backdropPressed;
  backdropPressed = false;
  if (startedOutside && !props.busy && onBackdrop(event)) emit("close");
}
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
      @cancel.prevent @pointerdown.capture="startPress" @pointercancel="backdropPressed = false" @click="finishPress">
        <ModalClose :disabled="busy" @close="emit('close')" />
      <slot />
    </dialog>
  </Teleport>
</template>
