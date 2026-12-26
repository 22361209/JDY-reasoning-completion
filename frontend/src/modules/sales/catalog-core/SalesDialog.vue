<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref } from "vue"
defineProps<{title:string, busy?:boolean, error?:string, wide?:boolean}>()
const emit=defineEmits<{close:[]}>()
const box=ref<HTMLDialogElement>()
onMounted(()=>box.value?.showModal())
onBeforeUnmount(()=>box.value?.close())
</script>
<template>
  <dialog class="sales-dialog" :class="{wide}" ref="box" :aria-label="title" @cancel.prevent="!busy && emit('close')">
    <header class="uc-bar"><strong>{{ title }}</strong>
      <button class="uc-link" type="button" :disabled="busy" aria-label="关闭" @click="emit('close')">✕</button>
    </header>
    <div class="sales-body"><slot />
      <p v-if="error" role="alert">{{ error }}</p>
    </div>
    <footer v-if="$slots.actions" class="uc-bar"><slot name="actions" /></footer>
  </dialog>
</template>
