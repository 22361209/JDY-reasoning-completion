<template>
  <section class="preview">
    <button type="button" :disabled="busy || pending" @click="run">{{ busy ? '试算中…' : '净缺口试算' }}</button>
    <span v-if="error" role="alert">{{ error }}</span>
    <div v-if="result">
      <span class="preview-date">试算日期 {{ result.businessDate }}</span>
      <p v-for="item in result.outsourced" :key="item">{{ item }}</p>
      <strong v-if="result.blockers.length" role="alert">试算受阻，请处理以下异常并重新试算</strong>
      <p v-for="item in result.anomalies" :key="item" class="warn">{{ item }}</p>
      <button type="button" v-if="canTasks" :disabled="busy || pending || result.blockers.length > 0 || !previewToken" @click="send('tasks')">生成任务草稿</button>
      <button type="button" v-if="canBuy" :disabled="busy || pending || result.blockers.length > 0 || !previewToken || result.requisitionStatus!=='NONE'" @click="send('requisition')">生成净缺请购</button>
      <div class="preview-grid" tabindex="0" aria-label="净缺口明细">
        <TableCore test-id="production-netting" table-label="净缺口明细" fill-last
          :columns="columns" :rows="result.rows" :row-key="row => row.path" :pad-rows="false">
          <template #header-cell="{ column }">{{ column.title }}</template>
          <template #cell="{ row, column, value }">
            <template v-if="column.key === 'releaseQty'">
              <template v-if="row.adjustable"><input :disabled="pending" aria-label="凑模释放量" inputmode="decimal"
                :value="releaseValue(row)" @input="edit(row.path,$event)" />
                最少 {{ row.minReleaseQty }}
                <AppButton size="xs" variant="link" type="button" :disabled="pending" @click="restore(row.path)">恢复净缺口</AppButton></template>
              <span v-else>—</span>
            </template>
            <span v-else :class="{warn:column.key==='late' && Number(row.late)>0}">{{ value || '—' }}</span>
          </template>
        </TableCore>
      </div>
      <p v-if="!previewToken">释放量已改变，以上为上次结果，请重新试算。</p>
    </div>
  </section>
</template>
<script setup lang="ts">
import TableCore, { type TableCoreColumn } from "../../../components/table/TableCore.vue"
import { onBeforeUnmount, ref, watch } from "vue";
import { readScope } from "../../../services/readScope";
import { useSessionStore } from "../../../stores/session";
import { previewPlanNetting } from "../../../services/productionApi";
const props=defineProps<{planId:string;canTasks:boolean;canBuy:boolean;pending:boolean}>();
const emit=defineEmits<{generate:[kind:"tasks"|"requisition",payload:Record<string,unknown>]}>();
function send(kind:"tasks"|"requisition") {
  if (busy.value || props.pending || !previewToken.value || result.value?.blockers?.length) return;
  const releaseOverrides=Object.fromEntries(Object.entries(overrides.value).filter(([,v])=>v!==""));
  if (kind==="tasks"?!props.canTasks:!props.canBuy || result.value?.requisitionStatus!=="NONE") return;
  const token=kind==="tasks"?previewToken.value:result.value?.requisitionToken;
  if (!token) return;
  emit("generate",kind,{previewToken:token,preview:{targetPlanId:props.planId,releaseOverrides}});
}
defineExpose({run,clear});
const labels={depth:"层级",productCode:"物料",warehouse:"仓库",unit:"单位",needDate:"交期",requiredQty:"需求",pendingDraftOccupation:"前序草稿实占",
  stock:"现货分配",outsourcingDraft:"委外草稿占用",purchase:"在途分配",wip:"在制分配",late:"晚到未计",
  soft:"请购软覆盖",draftRequisition:"待审请购",decoupled:"已覆盖",netGap:"净缺口"};
const columns: TableCoreColumn[] = [
  ...Object.entries(labels).map(([key, title]): TableCoreColumn => ({
    key, title, width: 132,
    valueType: key === "needDate" ? "date" : ["productCode", "warehouse", "unit"].includes(key) ? "text" : "quantity"
  })),
  { key: "releaseQty", title: "凑模释放量", width: 344, valueType: "quantity" },
  { key: "projectedSurplus", title: "预计剩余", width: 124, valueType: "quantity" }
];
type PreviewRow=Partial<Record<keyof typeof labels,string|number>> & {
  path:string; adjustable:boolean; releaseQty:string; minReleaseQty:string; projectedSurplus:string;
};
type Preview={requisitionToken?:string;rows:PreviewRow[], businessDate:string,affectedCount:number,
  requisitionStatus:string,anomalies:string[];blockers:string[];outsourced:string[]};
const result=ref<Preview>();
const previewToken=ref("");
const busy=ref(false);
const error=ref("");
const overrides=ref<Record<string,string>>({});
const session=useSessionStore();
const previewRead=readScope();
let generation=0;
function invalidate() {
  generation++;
  previewRead.cancel();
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
  overrides.value[path]=value;
}
function releaseValue(row:PreviewRow) {
  return Object.prototype.hasOwnProperty.call(overrides.value,row.path) ? overrides.value[row.path] : row.minReleaseQty;
}
function restore(path:string) {
  invalidate();
  delete overrides.value[path];
}
async function run() {
  if (busy.value) return;
  invalidate();
  const epoch=generation;
  busy.value=true;
  const releases=Object.fromEntries(Object.entries(overrides.value).filter(([,v])=>v!==""));
  const response=await previewRead.run(signal=>previewPlanNetting(props.planId,releases,signal));
  if (epoch!==generation) return;
  busy.value=false;
  if (!response?.ok || !response.data) {
    clear();
    error.value=response?.message || "试算超时，请重试";
    return;
  }
  const {previewToken:token,...payload}=response.data;
  previewToken.value=String(token ?? "");
  result.value=payload as Preview;
}
watch(()=>props.planId,clear,{flush:"sync"});
watch(()=>[session.accountSetId.value,session.masterDataSessionKey.value,session.permissionCodes.value.join("|")],clear,{flush:"sync"});
onBeforeUnmount(clear);
</script>
<style scoped>
.preview { min-width:0; flex:none; padding:10px 12px; background:white; border:1px solid #dde5ee; border-radius:6px; max-height:38vh; overflow:auto }
.preview > div { display:inline; color:#334960 }
.preview-date { margin-right:10px }
.preview button { margin-right:8px; padding:5px 10px; background:white; color:#0958ad; border:1px solid #9bb5ce; border-radius:6px }
.preview button:disabled { background:#eef2f6; color:#485d73 }
.preview-grid { margin-top:8px; min-width:0 }
.preview-grid .table-core-frame { height:28vh }
.warn,[role=alert]{color:#b42318;font-weight:600}
input{width:90px}
</style>
