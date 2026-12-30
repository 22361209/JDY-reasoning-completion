<script setup lang="ts">
import { useField, useTextModel } from "./fieldState"

const props = withDefaults(defineProps<{
  modelValue?: string
  modelModifiers?: { trim?: boolean }
  disabled?: boolean; readonly?: boolean; invalid?: boolean; required?: boolean
  size?: "compact" | "regular" | "cell"
}>(), { size: "regular" })
const state = useField(props)
const emit = defineEmits<{ "update:modelValue": [value: string] }>()
const { text, normalize } = useTextModel(props, value => emit("update:modelValue", value))
</script>
<template>
  <textarea v-model="text" class="app-textarea" :class="'app-'+size" v-bind="state"
    @change="normalize" @blur="normalize" />
</template>
