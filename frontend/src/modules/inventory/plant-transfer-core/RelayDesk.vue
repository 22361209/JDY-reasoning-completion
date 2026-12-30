<script setup lang="ts">
import AppInput from "../../../components/ui/AppInput.vue"
import { permissionReason } from "../../../shared/standards/permissions/permissionReason.ts"
import { PERMISSIONS } from "../../../shared/standards/permissions/permissionCatalog.generated.ts"
import { appFeedback } from "../../../components/ui/useAppFeedback.ts";
import ActionBar from "../../../components/ActionBar.vue"
import { defineAction } from "../../../components/actions/actionRegistry"
import FeedbackToast from "../../../components/FeedbackToast.vue";
import { computed, ref, watch } from "vue";
import PlantRelayKanbanView from "./PlantRelayKanbanView.vue";
import { useTransfer, useTransferDirty } from "./useTransfer";
import { type Station, TransferError, ScopeConflict } from "./transferApi";

const props=defineProps<{active:boolean}>();
const {attempt,api,run,current,error,can,busy,blocked}=useTransfer();
const stations=ref<Station[]>([]),key=ref(""),limit=ref(""),notice=ref("");
const id=(s:Station)=>s.taskId+"/"+s.warehouseId;
const selected=computed(()=>stations.value.find(s=>id(s)===key.value));
const board=computed(()=>{
  const b=selected.value?.board;
  return b && {...b,rows:b.rows.map(({component,...row})=>({...row,...component,material:component.productId,
    sourceWarehouseQty:component.sourceWarehouseQty??"—"}))};
});
const emit=defineEmits<{dirty:[value:boolean]}>();
const edited=computed(()=>!!selected.value && limit.value!==String(selected.value.threshold));
useTransferDirty(()=>!blocked.value && edited.value,emit);
async function refresh() {
  const rows=await api.stations();
  if(!current()) return;
  stations.value=rows.sort((a,b)=>a.taskNo.localeCompare(b.taskNo)||a.warehouse.localeCompare(b.warehouse));
  if(!selected.value) key.value=rows.length?id(rows[0]):"";
  limit.value=String(selected.value?.threshold??"");
}
watch(()=>props.active,on=>{if(on&&!edited.value)void run(refresh);},{immediate:true});
async function discardLimit(){
  return !edited.value || await appFeedback.confirm({ title: "确认操作", message: "开工阈值尚未保存，放弃修改？", danger: true });
}
async function changeStation(event:Event) {
  const select=event.target as HTMLSelectElement;
  if(await discardLimit()) key.value=select.value;
  else select.value=key.value;
}
watch(key,()=>{notice.value="";});
watch(selected,s=>{limit.value=String(s?.threshold??"");});
function save() {
  if (!can(PERMISSIONS.PRODUCTION_TASK_AUDIT)) return
  void run(async()=>{
    const station=selected.value;
    if(!station) return;
    notice.value="";
    if(limit.value && (!/^[1-9]\d*$/.test(limit.value) || BigInt(limit.value)>BigInt(station.board.targetSets)))
      throw new Error("开工阈值须为目标套数以内的正整数");
    try {
      await api.threshold(station,limit.value||null);
      if(current()) notice.value="开工阈值已保存";
    } catch(e) {
      if(e instanceof ScopeConflict || !(e instanceof TransferError && e.status===409)) throw e;
      if(current()) notice.value="工位版本冲突，已重新读取，请确认后再保存";
    }
    if(current()) await refresh();
  });
}
</script>
<template>
  <section class="desk">
    <header>
      <h2>齐套接力看板</h2>
      <select :value="key" @change="changeStation" :disabled="busy||blocked" aria-label="任务与收料工位">
        <option v-for="s in stations" :key="id(s)" :value="id(s)">{{s.taskNo}} · {{s.operation}} · {{s.warehouse}}</option>
      </select>
      <form v-if="selected && !blocked" @submit.prevent="save">
        <label>开工阈值 <AppInput v-model.trim="limit" :placeholder="String(selected.board.targetSets)" inputmode="numeric" :disabled="busy||!can(PERMISSIONS.PRODUCTION_TASK_AUDIT)" /> 套</label>
      </form>
      <ActionBar desk :actions="[
        defineAction('save', { label: '保存阈值', visible: !!selected && !blocked, enabled: !busy && can(PERMISSIONS.PRODUCTION_TASK_AUDIT), title: can(PERMISSIONS.PRODUCTION_TASK_AUDIT) ? undefined : permissionReason(PERMISSIONS.PRODUCTION_TASK_AUDIT), run: () => save() }),
        defineAction('refresh', { enabled: !busy && !blocked, run: async () => await discardLimit() && run(refresh) })
      ]" />
    </header>
    <FeedbackToast :message="error || notice" :attempt="attempt" :persistent="blocked" />
    <nav v-if="!blocked && stations.length>1 && stations.length<=6" aria-label="工位可开工套数与目标套数">
      <button v-for="s in stations" :key="id(s)" :disabled="busy" :aria-pressed="id(s)===key" @click="async () => id(s)!==key && await discardLimit() && (key=id(s))">
        {{s.warehouse}} · {{s.taskNo}}　{{s.board.readySets}} / {{s.board.targetSets}} 套
      </button>
    </nav>
    <PlantRelayKanbanView v-if="board && selected && !blocked" :key="key" :board="board" :warehouse="selected.warehouse"/>
    <p v-else-if="!busy&&!error">暂无可执行任务的冻结用料</p>
  </section>
</template>
<style scoped>
.desk{height:100%;overflow:auto;background:#f1f5f7;color:#182e40}
header,form,nav{display:flex;flex-wrap:wrap;align-items:center;gap:12px}
header{background:white;border-bottom:1px solid #d2deed;padding:18px 28px}
h2{margin:0 16px 0 0;font-size:21px}
form{flex:none}
header select{min-width:0;max-width:36%}
select,button,input{padding:8px 12px;border:1px solid #94aaca;border-radius:5px;background:white;color:#134a82;font:inherit;max-width:100%}
input{width:95px}
button{cursor:pointer}
nav{padding:12px 28px 0}
.blue:enabled,button.blue:enabled:hover,button[aria-pressed=true]:enabled,button[aria-pressed=true]:enabled:hover{background:var(--uc-primary);color:white}
p{padding:0 28px}
input::placeholder { color:#4b5c70; opacity:1; }
</style>
