<script setup lang="ts">
import { computed, ref, watch, watchEffect } from "vue"
import { useField } from "./fieldState"

defineOptions({inheritAttrs:false})
const props=withDefaults(defineProps<{
  modelModifiers?: {number?: boolean}
  modelValue?:string|number|null; decimals?:number; min?:number|string; max?:number|string
  disabled?:boolean; readonly?:boolean; invalid?:boolean; required?:boolean; size?:"compact"|"regular"|"cell"
}>(),{size:"regular"})
const field=useField(props)
const draft=ref<string>()
const modelValue=computed(()=>draft.value ?? String(props.modelValue??""))
const state=computed(()=>({...field.value,onBlur:()=>{draft.value=undefined}}))
watch(()=>props.modelValue,value=>{
  if (draft.value!==undefined && !(props.modelModifiers?.number && draft.value!=="" &&
      Number(draft.value)===value)) draft.value=undefined
})
const emit=defineEmits<{"update:modelValue":[value:string|number]; input:[event:Event]}>()
const control=ref<HTMLInputElement>()
function valid(value:string) {
  if (!value) return true
  if (!/^-?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value) || !Number.isFinite(Number(value))) return false
  if (props.decimals !== undefined && value.includes(".") && (!props.decimals || value.split(".")[1].length>props.decimals)) return false
  return (props.min===undefined || Number(value)>=Number(props.min)) && (props.max===undefined || Number(value)<=Number(props.max))
}
function validate(value:string) {
  control.value?.setCustomValidity(valid(value)?"":"请检查数值范围和小数位数")
}
watchEffect(()=>validate(modelValue.value))
function input(event:Event) {
  const el=event.target as HTMLInputElement
  const value=el.value
  if (!/^-?\d*\.?\d*$/.test(value) || (props.decimals!==undefined && value.includes(".") &&
      (!props.decimals || value.split(".")[1].length>props.decimals))) {
    el.value=modelValue.value
    return
  }
  validate(value)
  if (props.modelModifiers?.number) {
    draft.value=value
    if (value && !Number.isFinite(Number(value))) return
    emit("update:modelValue",value===""?"":Number(value))
  } else emit("update:modelValue",value)
  emit("input",event)
}
</script>
<template>
  <input ref="control" v-bind="{...state,...$attrs}" class="app-number" :class="'app-'+size" type="text" inputmode="decimal"
    :aria-invalid="state['aria-invalid'] || !valid(String(modelValue??'')) || undefined"
    :value="modelValue" @input="input" />
</template>
<style scoped>
.app-number { text-align:right; font-variant-numeric:tabular-nums; }
</style>
