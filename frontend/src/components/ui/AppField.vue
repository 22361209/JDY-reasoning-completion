<script setup lang="ts">
import { provide } from "vue"
import { fieldKey } from "./fieldState"

const props = defineProps<{
  label:string; required?:boolean; error?:string; hint?:string; readonly?:boolean; disabled?:boolean
  span?:1|2|3|"full"; layout?:"stacked"|"inline"|"table-cell"
}>()
provide(fieldKey, props)
</script>
<template>
  <label class="app-field" :data-layout="layout || 'stacked'" :style="{ gridColumn: span==='full'?'1/-1':span?'span '+span:undefined }">
    <span v-if="layout!=='table-cell'" class="app-field-label" :class="{required}">{{ label }}</span>
    <slot />
    <small v-if="error" role="alert">{{ error }}</small>
    <small v-else-if="hint">{{ hint }}</small>
  </label>
</template>
<style scoped>
.app-field { display:grid; min-width:0; gap:4px; }
.app-field[data-layout="inline"] { grid-template-columns:auto minmax(0,1fr); align-items:center; gap:8px; }
.app-field[data-layout="inline"] small { grid-column:2; }
small[role="alert"] { color:var(--uc-danger); }
</style>
