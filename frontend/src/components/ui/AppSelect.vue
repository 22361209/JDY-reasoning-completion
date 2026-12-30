<script setup lang="ts">
import { useField } from "./fieldState"
const props=withDefaults(defineProps<{ disabled?:boolean; readonly?:boolean; invalid?:boolean; required?:boolean; size?:"compact"|"regular"|"cell" }>(),{size:"regular"})
const state=useField(props)
const model=defineModel<string>()
</script>
<template>
  <select v-model="model" class="app-select" :class="'app-'+size" :disabled="state.disabled || state.readonly"
    :aria-readonly="state.readonly" :required="state.required" :aria-invalid="state['aria-invalid']" :aria-label="state['aria-label']">
    <slot />
  </select>
</template>
