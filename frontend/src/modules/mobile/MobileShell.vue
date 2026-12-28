<script setup lang="ts">
import {ref} from "vue"
defineProps<{ home:boolean; title:string; expanded:boolean; backDisabled:boolean }>()
defineEmits<{ back:[]; menu:[] }>()
const toggle=ref<HTMLButtonElement>()
defineExpose({toggle})
</script>
<template>
  <header class="mw-bar">
    <button ref="toggle" aria-label="页面导航" :aria-expanded="expanded" @click="$emit('menu')">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 5h18M3 12h18M3 19h18"/></svg>
    </button>
    <h1 :title="title">{{ home ? title.replace(/(?:股份有限公司|有限责任公司|有限公司)$/, "") || title : title }}</h1>
    <div id="mw-actions"><slot /></div>
  </header>
  <footer v-if="!home" id="mw-bottom">
    <button type="button" class="mw-back" :disabled="backDisabled" @click="$emit('back')">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12H4m7-7-7 7 7 7"/></svg>返回
    </button>
  </footer>
</template>
