<script setup lang="ts">
import { computed } from "vue"
import type { MasterOption } from "../../app/documentModel"
import type { ProductSelection } from "../../services/masterCandidateApi"
import { useSessionStore } from "../../stores/session"
import ReferencePicker from "../fields/ReferencePicker.vue"
import type { ReferenceChoice, ReferenceSearch } from "../fields/referenceChoices"
import { referenceSearch, type ReferenceKind } from "./referenceSearch"
import { useField } from "./fieldState"

const props=withDefaults(defineProps<{
  kind:ReferenceKind; label:string; modelValue?:string; disabled?:boolean; readonly?:boolean; invalid?:boolean
  required?:boolean; allowClear?:boolean; size?:"compact"|"regular"|"cell"; search?:ReferenceSearch
  productSelection?:ProductSelection; productCode?:string
}>(),{allowClear:true})
const emit=defineEmits<{"update:modelValue":[value:string,code:string]; select:[option:MasterOption]; clear:[]}>()
const state=useField(props)
const session=useSessionStore()
const context=computed(()=>JSON.stringify([props.productSelection,props.productCode]))
const search:ReferenceSearch=(q,signal)=>referenceSearch(props.kind,q,signal,session.accountSetId.value,props.productSelection,props.productCode)
function selected(row?:ReferenceChoice) {
  if (row) emit("select",row.option ?? {code:row.code,name:row.name})
  else emit("clear")
}
</script>
<template>
  <ReferencePicker :kind="kind" :label="label" :model-value="modelValue || ''" :search="props.search || search"
    :size="size" :required="state.required" :readonly="state.readonly" :disabled="state.disabled"
    :aria-invalid="state['aria-invalid']" :prevent-clear="!allowClear" :context="context" :on-choice="selected"
    @update:model-value="(value,code)=>emit('update:modelValue',value,code)" />
</template>
