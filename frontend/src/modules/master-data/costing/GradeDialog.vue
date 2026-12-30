<script setup lang="ts">
import { clientUuid } from "../../../services/clientUuid.ts";
import {ref} from "vue"
import CostDialog from "./CostDialog.vue"
import {useCost} from "./costApi"
import type {Grade} from "./model"
const props=defineProps<{grade?:Grade}>()
const emit=defineEmits<{saved:[grade:Grade];close:[]}>()
const {api}=useCost()
const form=ref({...props.grade}),error=ref(""),busy=ref(false)
async function save(){
  error.value=""
  busy.value=true
  const {code,name,density,id,version}=form.value
  try{emit("saved",await api<Grade>("grades/"+(id||clientUuid()),{code,name,density,expectedVersion:version??-1},"PUT"))}
  catch(e){if((e as Error).name!=="AbortError")error.value=(e as Error).message}
  finally{busy.value=false}
}
</script>
<template>
<CostDialog :dirty="JSON.stringify(form) !== JSON.stringify(grade ?? {})" :busy="busy" :title="grade?'维护牌号':'新增牌号'" @close="!busy && emit('close')">
<div class="fields"><label>编码<input v-model.trim="form.code"></label><label>名称<input v-model.trim="form.name"></label><label>密度 g/cm³<input v-model.trim="form.density"></label></div>
<div class="cost-row" style="margin-top:16px"><span class="error">{{error}}</span><button type="button" class="uc-btn end" :disabled="busy" @click="emit('close')">取消</button><button class="uc-btn" data-kind="primary" :disabled="busy" @click="save">保存牌号</button></div>
</CostDialog>
</template>
