<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref } from "vue";
import { modalLayer } from "../../modules/workspace/overlayStack";

const props = defineProps<{ disabled?: boolean; layer?: boolean; inline?: boolean }>();
const emit = defineEmits<{ close: [] }>();
const button = ref<HTMLButtonElement>();
const close = () => { if (!props.disabled) emit("close"); };
let release: (() => void) | undefined;
// Custom masks mounted with v-if own a layer for the lifetime of the panel.
// Native dialogs and panels managed by a parent register before showModal.
onMounted(() => {
  const panel = button.value?.parentElement;
  if (props.layer && panel) release = modalLayer(panel, close);
});
onBeforeUnmount(() => release?.());
</script>

<template>
  <button ref="button" type="button" class="modal-close" :class="{ 'modal-close-inline': inline }"
    aria-label="关闭" :disabled="disabled" @click.stop="close">
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M5 5l14 14M19 5L5 19"/></svg>
  </button>
</template>

<style>
body button.modal-close.modal-close {
  display: inline-grid; place-items: center; position: absolute; inset: 8px 10px auto auto;
  width: 30px; min-width: 30px; height: 30px; min-height: 30px; padding: 0; z-index: 3;
  color: #243b58; background: transparent; border: 0; box-shadow: none; cursor: pointer;
}
body button.modal-close.modal-close-inline { position: static; margin-inline-start: auto; flex: none; }
body button.modal-close.modal-close:hover { color: #0749a3; background: transparent; border: 0; }
body button.modal-close.modal-close:disabled { color: #53657a; cursor: default; opacity: 1; }
body button.modal-close:focus-visible { outline: 2px solid #0757ba; outline-offset: -2px; }
.modal-mask .dialog:has(> .modal-close:not(.modal-close-inline)), .kit-source-dialog { position: relative; }
:where(dialog,.dialog,.kit-source-dialog):has(> .modal-close:not(.modal-close-inline)) > :is(h2,h3,header,.pt-bar,.settings-actions:first-child) { padding-right: 36px; }
</style>
