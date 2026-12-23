<template>
  <section class="preview">
    <button type="button" :disabled="busy" @click="run">{{ busy ? '试算中…' : '净缺口试算' }}</button>
    <span v-if="error" role="alert">{{ error }}</span>
    <div v-if="result">
      <p>只读估算 · {{ result.businessDate }}　同队列其他批次 {{ result.affectedCount }}　
        请购占位 {{ slot }}　软覆盖不扣减缺口，预计剩余完工前不可分配。</p>
      <p v-for="item in result.anomalies" :key="item" class="warn">{{ item }}</p>
      <table>
        <thead><tr><th v-for="label in labels" :key="label">{{ label }}</th><th>凑模释放量</th><th>预计剩余</th></tr></thead>
        <tbody><tr v-for="row in result.rows" :key="row.path">
          <td v-for="(_,key) in labels" :key="key" :class="{warn:key==='late' && Number(row.late)>0}">
            {{ row[key] ?? '—' }}
          </td>
          <td><input v-if="row.adjustable" aria-label="凑模释放量" inputmode="decimal"
            :value="overrides[row.path] ?? row.releaseQty" @input="edit(row.path,$event)" />
            <span v-else>—</span></td><td>{{ row.projectedSurplus }}</td>
        </tr></tbody>
      </table>
      <p v-if="!previewToken">释放量已改变，以上为上次结果，请重新试算。</p>
    </div>
  </section>
</template>
<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { previewPlanNetting } from "../../../services/productionApi";
const props=defineProps<{planId:string}>();
const labels={depth:"层级",productCode:"物料",warehouse:"仓库",unit:"单位",needDate:"交期",requiredQty:"需求",pendingDraftOccupation:"待审任务",
  stock:"现货分配",outsourcingDraft:"委外草稿占用",purchase:"在途分配",wip:"在制分配",late:"晚到未计",
  soft:"请购软覆盖",draftRequisition:"待审请购",decoupled:"已覆盖",netGap:"净缺口"};
type Preview={rows:Array<Record<string,string>&{path:string}>, businessDate:string,affectedCount:number,
  requisitionStatus:string,anomalies:string[]};
const result=ref<Preview>();
const previewToken=ref("");
const busy=ref(false);
const error=ref("");
const overrides=ref<Record<string,string>>({});
const slot=computed(()=>result.value?.requisitionStatus==="NONE"?"未占用":result.value?.requisitionStatus==="DRAFT"?"草稿占用":"已审占用");
let generation=0;
function invalidate() {
  generation++;
  previewToken.value="";
  busy.value=false;
  error.value="";
}
function clear() {
  invalidate();
  result.value=undefined;
  overrides.value={};
}
function edit(path:string,event:Event) {
  invalidate();
  const value=(event.target as HTMLInputElement).value.trim();
  if (value) overrides.value[path]=value;
  else delete overrides.value[path];
}
async function run() {
  if (busy.value) return;
  invalidate();
  const epoch=generation;
  busy.value=true;
  const response=await previewPlanNetting(props.planId,{...overrides.value});
  if (epoch!==generation) return;
  busy.value=false;
  if (!response.ok || !response.data) {
    clear();
    error.value=response.message;
    return;
  }
  const {previewToken:token,...payload}=response.data;
  previewToken.value=String(token ?? "");
  result.value=payload as Preview;
}
watch(()=>props.planId,clear,{flush:"sync"});
onBeforeUnmount(clear);
</script>
<style scoped>
.preview{overflow:auto;max-height:38vh;flex:none;padding:8px;background:#f5f9fc}
.preview table{white-space:nowrap;border-collapse:collapse}
td,th{padding:6px 9px;border-bottom:1px solid #dae4ed}
.warn,[role=alert]{color:#b42318;font-weight:600}
input{width:90px}
</style>
