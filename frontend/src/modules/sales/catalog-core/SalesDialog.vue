<script setup lang="ts">
import { watch, onBeforeUnmount, ref } from "vue"
import { modalLayer } from "../../workspace/overlayStack"
const props=defineProps<{title:string, busy?:boolean, error?:string, wide?:boolean}>()
const emit=defineEmits<{close:[]}>()
const box=ref<HTMLDialogElement>()
function close() { if (!props.busy) emit("close") }
let release:(()=>void)|undefined
function dispose() {
  box.value?.close()
  release?.()
  release=undefined
}
watch(box,el=>{
  if (!el) return
  release=modalLayer(el,close)
  el.showModal()
},{flush:"post"})
onBeforeUnmount(dispose)
</script>
<template>
  <dialog class="sales-dialog" :class="{wide}" ref="box" :aria-label="title" @cancel.prevent>
    <header class="uc-bar"><strong>{{ title }}</strong>
      <button class="uc-link" type="button" :disabled="busy" aria-label="关闭" @click="close">✕</button>
    </header>
    <div class="sales-body"><slot />
      <p v-if="error" role="alert">{{ error }}</p>
    </div>
    <footer v-if="$slots.actions" class="uc-bar"><slot name="actions" /></footer>
  </dialog>
</template>
