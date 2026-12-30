<script setup lang="ts">
import { useField } from "./fieldState"
const props=withDefaults(defineProps<{ disabled?:boolean; readonly?:boolean; invalid?:boolean; required?:boolean; size?:"compact"|"regular"|"cell" }>(),{size:"regular"})
const state=useField(props)
const [model, modifiers]=defineModel<string,"trim">({
  set: value => modifiers.trim ? value.trim() : value
})
</script>
<template>
  <textarea v-model="model" class="app-textarea" :class="'app-'+size" v-bind="state" />
</template>
