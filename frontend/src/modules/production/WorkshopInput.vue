<script setup lang="ts">
import { onBeforeUnmount, ref, useId, watch } from "vue";
import { fetchMasterCandidates } from "../../services/masterCandidateApi";
import { readScope } from "../../services/readScope";
import { useSessionStore } from "../../stores/session";

defineOptions({ inheritAttrs:false });
defineProps<{ code?:string; name?:string }>();
const emit=defineEmits<{ change:[value:{departmentCode:string;departmentName:string}] }>();
const list=useId();
const session=useSessionStore();
const search=readScope();
const options=ref<{code:string;name:string}[]>([]);
const failed=ref(false);
function reset() {
  search.cancel();
  options.value=[];
  failed.value=false;
}
watch([session.accountSetId,session.masterDataSessionKey],reset,{flush:"sync"});
onBeforeUnmount(reset);
async function suggest(keyword:string) {
  const result=await search.run(signal=>fetchMasterCandidates("production-department-list",
    {keyword:keyword.trim(),page:1,pageSize:50},signal));
  if (!result) return;
  failed.value=!result.ok;
  options.value=(result.data?.rows ?? []).map(row=>({code:String(row.code),name:String(row.name)}));
}
function input(event:Event) {
  const value=(event.target as HTMLInputElement).value;
  const match=options.value.find(option=>option.code===value);
  emit("change",{departmentCode:value,departmentName:match?.name ?? ""});
  if (!match) void suggest(value);
}
</script>

<template>
  <input v-bind="$attrs" :list="list" :value="code" autocomplete="off" placeholder="编码或名称"
    :title="failed ? '车间候选读取失败，可直接输入编码或完整名称' : name ? code+' · '+name : '输入车间编码或完整名称，重名请选编码'"
    @focus="suggest('')" @input="input" />
  <datalist :id="list">
    <option v-for="option in options" :key="option.code" :value="option.code" :label="option.code+' · '+option.name" />
  </datalist>
</template>
