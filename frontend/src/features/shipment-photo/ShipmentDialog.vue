<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from "vue"
import ModalClose from "../../components/ui/ModalClose.vue"
import { modalLayer } from "../../modules/workspace/overlayStack"

import { dialogDismiss } from './model'
const props = defineProps<{ title:string; busy:boolean; error?:string }>()
const emit = defineEmits<{ close:[] }>()
const dialog = ref<HTMLDialogElement>()
let release:(() => void) | undefined
function close() { if (!props.busy) emit("close") }
const backdrop = dialogDismiss(close, () => props.busy)
watch(dialog, element => {
  if (!element || release || element.open) return
  release = modalLayer(element, close)
  try { element.showModal() }
  catch { release(); release = undefined; emit("close") }
}, { flush:"post" })
onBeforeUnmount(() => {
  dialog.value?.close()
  release?.()
  release = undefined
})
</script>
<template>
  <dialog ref="dialog" :aria-label="title" @pointerdown="backdrop.pointerdown" @pointercancel="backdrop.pointercancel" @click="backdrop.click" @cancel.prevent>
    <header><b>{{ title }}</b><ModalClose inline :disabled="busy" @close="close" /></header>
    <slot />
    <div v-if="error" class="sp-alert sp-error" role="alert">{{ error }}</div>
  </dialog>
</template>
<style scoped>
dialog { margin:auto; padding:0; width:min(94vw,640px); max-height:90dvh; font:inherit; color:inherit;
  border:1px solid var(--uc-border); border-radius:8px; box-shadow:var(--erp-shadow-popover); }
dialog::backdrop { background:#172d4759; }
header { display:flex; justify-content:space-between; align-items:center; padding:7px 12px 7px 20px; font-size:15px; border-bottom:1px solid var(--uc-border); }
</style>
