<script setup lang="ts">
import {ref} from "vue"
defineProps<{ home:boolean; title:string; expanded:boolean }>()
defineEmits<{ back:[]; menu:[] }>()
const toggle=ref<HTMLButtonElement>()
defineExpose({toggle})
</script>
<template>
  <header class="mw-bar">
    <button v-if="!home" aria-label="返回" @click="$emit('back')">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12H4m7-7-7 7 7 7"/></svg>
    </button>
    <h1 :title="title">{{ title }}</h1>
    <div id="mw-actions"><slot /></div>
    <button ref="toggle" aria-label="页面导航" :aria-expanded="expanded" @click="$emit('menu')">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 5h18M3 12h18M3 19h18"/></svg>
    </button>
  </header>
</template>
