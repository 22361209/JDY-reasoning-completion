<script setup lang="ts">
import { ref, watch } from "vue"
import { dialogDismiss, showLayer } from "../../modules/workspace/overlayStack"

defineOptions({ inheritAttrs: false })
const props = withDefaults(defineProps<{
  title: string
  size?: "sm" | "md" | "lg" | "xl" | "full"
  drawer?: boolean
  active?: boolean
  busy?: boolean
  dirty?: boolean
  closeOnBackdrop?: boolean
  headerClass?: string
  customHeader?: boolean
}>(), { size: "md", active: true, dirty: undefined, closeOnBackdrop: true })
const emit = defineEmits<{ close: [] }>()
const panel = ref<HTMLDialogElement>()
let generation = 0
let edited = false
function trackForm(event: Event) {
  const control = event.target
  if (!(control instanceof HTMLElement) || control.closest("dialog") !== panel.value) return
  if (control.closest("form") && !control.closest(".search-tags, [type=search], [role=search]")) edited = true
}
const dismiss = dialogDismiss(() => emit("close"), () => !!props.busy || !props.active, () => props.dirty ?? edited,
  () => generation)
function nativeClose() {
  const el = panel.value
  if (!el || el.open || !props.active) return
  // A platform close may bypass cancel. Restore the editing surface before
  // asking to discard, including when another confirmation is pending.
  if (props.busy || (props.dirty ?? edited)) el.showModal()
  void dismiss.close()
}
watch([panel, () => props.active], ([el, active], _, cleanup) => {
  if (!el || !active) return
  if (el.open) return
  let release: () => void
  try { release = showLayer(el, dismiss.close) }
  catch { emit("close"); return }
  cleanup(() => {
    generation++
    edited = false
    dismiss.pointercancel()
    release()
  })
}, { flush: "post" })
</script>
<template>
  <dialog ref="panel" class="app-dialog" :class="{ 'app-drawer': drawer }" :data-size="size"
    :aria-label="title" v-bind="$attrs" @cancel.prevent @close="nativeClose"
    @input.capture="trackForm" @change.capture="trackForm"
    @pointerdown.capture="closeOnBackdrop && dismiss.pointerdown($event)"
    @pointercancel="dismiss.pointercancel" @click="closeOnBackdrop && dismiss.click($event)">
    <ModalClose v-if="customHeader" :disabled="busy" @close="dismiss.close" />
    <header v-else :class="headerClass">
      <strong>{{ title }}</strong>
      <ModalClose inline :disabled="busy" @close="dismiss.close" />
    </header>
    <slot :close="dismiss.close" />
    <DialogFooter v-if="$slots.actions">
      <template #cancel><slot name="actions" :close="dismiss.close" /></template>
    </DialogFooter>
  </dialog>
</template>
<style>
:where(.app-dialog) { box-sizing:border-box; max-width:96vw; max-height:92dvh; padding:0; margin:auto;
  border:1px solid var(--uc-border); border-radius:8px; overflow:auto; background:white;
  box-shadow:var(--erp-shadow-popover); font:inherit; color:var(--uc-ink); }
:where(.app-dialog:not(:where([open]))) { display:none }
:where(.app-dialog.dialog) { padding:18px }
:where(.app-dialog.column-dialog[open]) { display:flex; flex-direction:column }
:where(.app-dialog)::backdrop { background:#15284466 }
:where(.app-dialog > header) { display:flex; gap:10px; align-items:center; padding:7px 12px; border-bottom:1px solid var(--uc-border) }
:where(.app-dialog[data-size=sm]) { width:440px }
:where(.app-dialog[data-size=md]) { width:640px }
:where(.app-dialog[data-size=lg]) { width:960px }
:where(.app-dialog[data-size=xl]) { width:1200px }
:where(.app-dialog[data-size=full]) { width:96vw; height:92dvh }
:where(.app-dialog.app-drawer) { margin:0 0 0 auto; height:100dvh; max-height:100dvh; border-radius:0 }
:where(.app-drawer[data-size=sm]) { width:420px }
:where(.app-drawer[data-size=md]) { width:560px }
:where(.app-drawer[data-size=lg]) { width:760px }
</style>
