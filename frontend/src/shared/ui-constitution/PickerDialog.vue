<script setup lang="ts">
import ControlIcon from "../../components/ui/ControlIcon.vue";
import { onBeforeUnmount, onMounted, ref } from 'vue'
import './constitution.css'

defineOptions({inheritAttrs:false})
defineProps<{ title: string }>()
const emit = defineEmits<{ dismiss: [] }>()
function escape(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode===229 || event.defaultPrevented) return
  // A populated search input otherwise consumes Escape to clear itself.
  event.preventDefault()
  event.stopPropagation()
  if (!event.repeat) emit('dismiss')
}
const dialog = ref<HTMLDialogElement>()
const full = ref(false)
let previous: HTMLElement | null
onMounted(() => {
  previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
  dialog.value?.showModal()
})
onBeforeUnmount(() => {
  dialog.value?.close()
  if (previous?.isConnected) previous.focus({ preventScroll: true })
})
</script>
<template>
  <Teleport to="body">
  <dialog v-bind="$attrs" ref="dialog" class="uc-modal" :class="{ 'uc-full': full }" :aria-label="title"
    @keydown.esc="escape" @cancel.prevent="$emit('dismiss')">
    <header>
      <strong>{{ title }}</strong>
      <slot name="tabs" />
      <button class="uc-link uc-end" type="button" :aria-label="full ? '退出全屏' : '全屏'" @click="full = !full"><ControlIcon name="fullscreen" /></button>
      <button class="uc-link" type="button" aria-label="关闭" @click="$emit('dismiss')">✕</button>
    </header>
    <slot />
  </dialog>
  </Teleport>
</template>
