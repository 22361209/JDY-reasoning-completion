<template>
  <span class="app-input-wrap" :class="{ decorated: prefix || suffix || clearable }">
    <span v-if="prefix">{{ prefix }}</span>
    <input v-bind="{...state, ...$attrs}" class="app-input" :class="`app-input--${size}`"
      v-model="text" :type="type" :placeholder="placeholder"
      @change="normalize" @blur="normalize" />
    <AppButton v-if="clearable && modelValue !== '' && !state.disabled && !state.readonly" type="button"
      size="xs" variant="link" @mousedown.prevent @click="emit('update:modelValue','')">清空</AppButton>
    <span v-if="suffix">{{ suffix }}</span>
  </span>
</template>
<script setup lang="ts">
import AppButton from "./AppButton.vue"
import { useField, useTextModel } from "./fieldState"
defineOptions({inheritAttrs:false})
const props=withDefaults(defineProps<{
  modelModifiers?: { trim?: boolean }
  modelValue?: string | number; type?:string; size?: "compact" | "regular" | "cell"
  placeholder?:string; disabled?:boolean; readonly?:boolean; required?:boolean; invalid?:boolean
  prefix?:string; suffix?:string; clearable?:boolean
}>(), {type:"text",size:"regular"})
const state=useField(props)
const emit=defineEmits<{"update:modelValue":[value:string]}>()
const { text, normalize } = useTextModel(props, value => emit("update:modelValue", value))
</script>

<style scoped>
.app-input-wrap { display:contents; }
.decorated { display:inline-flex; align-items:center; gap:4px; min-width:0; }
.app-input {
  width: 100%;
  min-width: 0;
  border: 1px solid var(--doc-field-line, #718299);
  border-radius: var(--erp-radius-sm);
  background: var(--erp-color-surface);
  color: var(--erp-color-text);
  font-family: inherit;
  font-size: var(--erp-font-size-sm);
  transition: border-color var(--erp-transition-fast), box-shadow var(--erp-transition-fast), background var(--erp-transition-fast);
}

.app-input--regular {
  height: var(--erp-control-height-regular);
  padding: 0 var(--erp-space-4);
}

.app-input--compact {
  height: var(--erp-control-height-compact);
  padding: 0 var(--erp-space-3);
}

.app-input--cell {
  height: 100%;
  padding: 0 4px;
  border: 0;
  border-radius: 0;
  background: transparent;
  box-sizing: border-box;
}

.app-input::placeholder {
  opacity: 1;
  color: var(--erp-color-text-muted);
}

.app-input:hover:not(:disabled):not(:focus) {
  border-color: var(--erp-color-primary-hover);
}

.app-input:focus-visible {
  border-color: var(--erp-color-primary);
  outline: 2px solid var(--erp-color-primary);
  outline-offset: 1px;
  box-shadow: 0 0 0 3px var(--erp-color-focus-ring);
}

.app-input:disabled {
  background: var(--erp-color-disabled);
  color: var(--erp-color-text);
  cursor: not-allowed;
}

.app-input:read-only:not(:disabled) {
  background: var(--erp-color-surface-subtle);
}

@media (prefers-reduced-motion: reduce) {
  .app-input {
    transition: none;
  }
}
</style>
