<script setup lang="ts">
import { computed } from "vue"
import BillDate from "../BillDate.vue"
import AppInput from "./AppInput.vue"
import { useSessionStore } from "../../stores/session"
import { useField } from "./fieldState"
import { accountInstant } from "./accountDateTime"

defineOptions({inheritAttrs:false})
const props=defineProps<{mode?:"date"|"datetime"; disabled?:boolean; readonly?:boolean; invalid?:boolean; required?:boolean}>()
const state=useField(props)
const model=defineModel<string>({default:""})
const session=useSessionStore()
const datetime=computed(()=>props.mode==="datetime")
const date=computed({
  get:()=>datetime.value?model.value.split("T")[0]:model.value,
  set:value=>model.value=value && datetime.value?value+"T"+(time.value || "00:00"):value
})
const time=computed({
  get:()=>model.value.split("T")[1]??"",
  set:value=>model.value=value || date.value?date.value+"T"+value:""
})
const bad=computed(()=>datetime.value && !!model.value && !Number.isFinite(accountInstant(model.value,session.accountTimeZone.value)))
</script>
<template>
  <span :class="datetime?'app-datetime':'app-date'">
    <BillDate v-model="date" :today="session.accountToday.value" v-bind="$attrs" :readonly="state.readonly" :disabled="state.disabled" :required="state.required"
      :invalid="state['aria-invalid'] || bad" />
    <AppInput v-if="datetime" v-model="time" aria-label="时间（时:分）" placeholder="时:分" maxlength="5"
      pattern="([01][0-9]|2[0-3]):[0-5][0-9]" :invalid="bad" :required="!!date"
      :disabled="state.disabled" :readonly="state.readonly" />
  </span>
</template>
<style scoped>
.app-date { display:contents }
.app-datetime { display:grid; grid-template-columns:minmax(110px,1fr) 76px; gap:4px; margin-left:auto; }
.app-datetime :deep(.bill-date input) { height:var(--erp-control-height-regular); border:1px solid var(--doc-field-line, #718299); border-radius:4px; }
</style>
