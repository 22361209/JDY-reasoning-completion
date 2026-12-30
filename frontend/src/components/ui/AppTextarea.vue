<script setup lang="ts">
import { useField } from "./fieldState"
const props=defineProps<{ disabled?:boolean; readonly?:boolean; invalid?:boolean; required?:boolean; size?:"compact"|"regular"|"cell" }>()
const state=useField(props)
const model=defineModel<string>()
</script>
<template>
  <textarea v-model="model" class="app-textarea" :class="'app-'+size" v-bind="state" />
</template>
