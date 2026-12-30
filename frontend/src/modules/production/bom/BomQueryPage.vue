<template>
  <StandardListPage class="query-page bom-query" title="BOM 正向/反查" :detail="false" :switchable="false"
    :left-tree="false" :busy="busy" :page="1" :pages="1">
    <template #filters>
      <form class="query-tools" @submit.prevent="run(false)">
        <div class="view-pair" role="group" aria-label="查询方向">
          <button v-for="direction in [false,true]" :key="String(direction)" type="button"
            :aria-pressed="reverse === direction" @click="reverse = direction">{{ direction ? '反向查询' : '正向展开' }}</button>
        </div>
        <span class="material-input">
          <SingleMaterialPicker strict :key="JSON.stringify([session.accountSetId.value,session.masterDataSessionKey.value,reverse])"
            :selected="selected" :search="searchMaterials" :disabled="busy" @select="selectMaterial"
            @rollback="message='未选中物料，已恢复原值'" @keydown.f7.capture.prevent.stop="picker = true" />
          <button type="button" class="selector-trigger" aria-label="选择物料" title="选择物料 (F7)" @click="picker = true">…</button>
        </span>
        <template v-if="!reverse">
          <span v-if="bomId">所选版本</span>
          <label>需求量 <input class="demand" v-model="demand" required inputmode="decimal" pattern="[0-9]+([.][0-9]{1,4})?" /></label>
        </template>
        <label v-else-if="manage"><input type="checkbox" v-model="all" /> 包含草稿、停用和历史版本</label>
        <AppButton size="compact" variant="primary" type="submit" :loading="busy">查询</AppButton>
        <AppButton size="compact" title="查询后可导出完整明细，筛选和折叠不影响汇总与导出"
          :disabled="busy || !applied || !data.nodes.length" @click="run(true)">导出{{ reverse ? '反查路径' : '展开明细' }} CSV</AppButton>
        <nav v-if="!reverse" class="view-pair summaries" aria-label="汇总方式">
          <button type="button" v-for="(label,key) in views" :key="key" :aria-pressed="view === key" @click="view = key">{{ label }}</button>
        </nav>
      </form>
    </template>
    <MasterSelectorDialog :open="picker" type="product" :product-selection="reverse ? 'inventory' : 'bomParent'"
      title="选择物料" label="物料" :keyword="code" @close="picker = false" @select="selectMaterial" />
    <FeedbackToast :message="busy ? '查询中…' : message" />
    <TableCore :loading="busy" fill-last :key="tableKey" :test-id="tableKey" :columns="tableColumns" :rows="rows"
      :cell-title="(row,column) => displayField(column.key,display(column.key,row[column.key]))"
      :row-visible="(_,index) => !hidden.has(index)" filter-scope="本次查询">
      <template #overlay>
        <AppEmpty variant="table" v-if="!rows.length && !busy" class="query-empty">{{ applied ? '没有符合条件的记录' : '输入物料编码或按 F7 选料后查询' }}</AppEmpty>
      </template>
      <template #cell="{ row,column,rowIndex }">
        <span v-if="column.key === 'childProductCode' && !reverse" :style="{paddingLeft: (row.level-1)*14+'px'}">
          <AppButton size="xs" variant="link" v-if="row.hasChildBom" type="button" class="toggle" :aria-expanded="!collapsed.has(rowIndex)"
            :aria-label="'切换子件 '+row.childProductCode" @click="toggle(rowIndex)"><ControlIcon :name="collapsed.has(rowIndex) ? 'right' : 'down'" /></AppButton>
          <span v-else>· </span>
        </span>
        <StatusBadge v-if="column.key === 'status'" :status="row.status" appearance="text" />
        <StatusBadge v-else-if="column.key === 'enabled'" :status="row.enabled ? 'master.ENABLED' : 'master.DISABLED'" appearance="text" />
        <template v-else>{{ displayField(column.key, display(column.key,row[column.key])) }}</template>
        <span v-if="['productName','childProductName','name'].includes(column.key)"
          :title="fitment(row,column.key).details">{{ fitment(row,column.key).label }}</span>
      </template>
    </TableCore>
  </StandardListPage>
</template>
<script setup lang="ts">
import { useOutputTask } from "../../../composables/useOutputTask.ts"
import { downloadBlob } from "../../../services/outputPipeline.ts"
import StatusBadge from "../../../components/ui/StatusBadge.vue"
import AppEmpty from "../../../components/ui/AppEmpty.vue"
import ControlIcon from "../../../components/ui/ControlIcon.vue";
import StandardListPage from "../../../components/StandardListPage.vue";
import MasterSelectorDialog from "../../../components/MasterSelectorDialog.vue";
import FeedbackToast from "../../../components/FeedbackToast.vue";
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { displayField } from "../../shell/formatters";
import TableCore, { type TableCoreColumn } from "../../../components/table/TableCore.vue";
import AppButton from "../../../components/ui/AppButton.vue";
import { queryBom, type QuerySeed, type CellRow } from "./bomQuery";

import SingleMaterialPicker from "../../../shared/ui-constitution/SingleMaterialPicker.vue"
import { useSessionStore } from "../../../stores/session"
import { fetchProductCandidates } from "../../../services/masterCandidateApi"
const session=useSessionStore()
const props = defineProps<{seed: QuerySeed; manage: boolean}>();
const output = useOutputTask();
const views = { nodes:"多层明细", leafSummary:"末级汇总", allSummary:"全部物料汇总" };
const view = ref<keyof typeof views>("nodes");
const empty = () => ({nodes:[] as CellRow[], leafSummary:[] as CellRow[], allSummary:[] as CellRow[]});
const data = ref(empty());
const code = ref(props.seed.productCode);
const bomId = ref(props.seed.bomId);
const reverse = ref(false);
const demand = ref("1");
const all = ref(false);
const busy = ref(false);
const message = ref("");
const picker = ref(false);
const selected=computed(()=>code.value?{code:code.value,id:code.value,name:""}:undefined)
async function searchMaterials(keyword:string,signal:AbortSignal) {
  const result=await fetchProductCandidates({keyword,page:1,pageSize:50},reverse.value?"inventory":"bomParent",signal)
  if (!result.ok || !result.data) throw Error(result.message || "物料查询失败")
  return result.data.rows.map(row=>({id:String(row.id),code:String(row.code),name:String(row.name),spec:String(row.spec??"")}))
}
function selectMaterial(item: {code: string}) {
  bomId.value = "";
  code.value = item.code;
  picker.value = false;
}
const rows = computed(() => data.value[reverse.value ? "nodes" : view.value]);
const amounts = {productQtyText:"产品产量",qtyText:"材料用量",unitUsageText:"单位用量",lossRateText:"损耗率%",fixedLossQtyText:"固定损耗"};
const links = {linkType:"引用方式",childBomCode:"子件 BOM",childBomVersion:"子件版本",lineRemark:"行备注",path:"路径"};
const columns = computed<Record<string,string>>(() => {
  if (reverse.value) return {depth:"深度",productCode:"母件编码",productName:"物料名称",spec:"规格型号",parentUnit:"母件单位",
    bomCode:"BOM 编码",bomVersion:"版本",status:"审核状态",enabled:"启用",isCurrent:"当前版本",childProductCode:"子件编码",
    childProductName:"子件名称",childProductSpec:"子件规格型号",unit:"子件单位",...amounts,...links} as Record<string,string>;
  if (view.value !== "nodes") return {code:"物料编码",name:"物料名称",spec:"规格型号",unit:"单位",totalQtyText:"总用量",appearCount:"出现次数"} as Record<string,string>;
  return {level:"层级",childProductCode:"物料编码",childProductName:"物料名称",childProductSpec:"规格型号",unit:"单位",
    extendedQtyText:"需求用量",bomCode:"BOM 编码",bomVersion:"版本",...amounts,...links} as Record<string,string>;
});
const tableKey = computed(() => "bom-query-"+(reverse.value ? "reverse" : view.value));
const tableColumns = computed<TableCoreColumn[]>(() => Object.entries(columns.value).map(([key,title]) => ({
  key, title, visible:true, headerMinWidth:title.length * 12 + 44,
  width: key === "path" ? 360 : key === "childProductCode" ? 220 :
    ["level","depth","unit"].includes(key) ? 80 : ["bomVersion","productQtyText","qtyText","unitUsageText"].includes(key) ? 114 : 130,
  align:key.endsWith("Text") ? "right" : "left"
})));
const collapsed = ref(new Set<number>());
function toggle(index:number) {
  if (!collapsed.value.delete(index)) collapsed.value.add(index);
}
const hidden = computed(() => {
  const result = new Set<number>();
  if (!reverse.value && view.value === "nodes") {
    let foldedLevel = Infinity;
    rows.value.forEach((row,i) => {
      const level = Number(row.level);
      if (level > foldedLevel) result.add(i);
      else foldedLevel = collapsed.value.has(i) ? level : Infinity;
    });
  }
  return result;
});
function fitment(row: CellRow,key: string) {
  const item = (key === "childProductName" ? row.childFitment : row) as CellRow | undefined;
  return {
    label: [item?.vehicleSummary,item?.oeSummary].filter(Boolean).join(" · "),
    details: [item?.vehicleDetails,item?.oeDetails].filter(Boolean).join("\n")
  };
}
function display(key:string, value:CellRow[string]) {
  if (key === "enabled") return value ? "已启用" : "已停用";
  if (typeof value === "boolean") return value ? "是" : "否";
  if (key === "status") return value === "AUDITED" ? "已审核" : "草稿";
  if (key === "linkType") return value === "EXPLICIT" ? "指定版本" : value === "IMPLICIT" ? "默认版本" : "末级";
  return value;
}
let request: AbortController | undefined;
function criteria() {
  return [{bomId:bomId.value,productCode:code.value},reverse.value,demand.value,props.manage && all.value] as const;
}
const applied = ref<ReturnType<typeof criteria>>();
function clearResults() {
  applied.value = undefined;
  data.value = empty();
  collapsed.value.clear();
}
function resetQuery() {
  request?.abort();
  busy.value = false;
  clearResults();
  message.value = "";
}
watch([code,bomId,demand,reverse,all,() => props.manage], resetQuery, {flush:"sync"});
onBeforeUnmount(resetQuery);

async function run(csv:boolean) {
  if (csv && busy.value) return;
  if (!csv && !code.value) { message.value="请先选择物料"; return }
  const snapshot = csv ? applied.value : criteria();
  if (!snapshot) return;
  request?.abort();
  if (!csv) clearResults();
  const {signal} = request = new AbortController();
  busy.value = true;
  message.value = "";
  try {
    if (csv) {
      const result = await output.run("bom", s=>queryBom(...snapshot,true,s),signal);
      if (result?.ok && !signal.aborted) downloadBlob(result.blob,result.filename);
    } else {
      const result = await queryBom(...snapshot,false,signal);
      if (signal.aborted) return;
      data.value = result;
      applied.value = snapshot;
    }
  } catch (e) {
    if (signal.aborted) return;
    clearResults();
    message.value = e instanceof Error ? e.message : "查询失败";
  } finally {
    if (!signal.aborted) busy.value = false;
  }
}
if (code.value) void run(false);
</script>
<style scoped>
.material-input { position: relative; }
.material-input :deep(input) { padding-right: 30px; }
.material-input :deep(small) { display:none; }
.material-input .selector-trigger { position: absolute; right: 3px; top: 50%; transform: translateY(-50%); }
.toggle { color: var(--uc-primary); background: transparent; border: 0; cursor: pointer; }
.query-tools .demand { width: 86px; }
.summaries { margin-left: auto; }
@container (max-width: 1000px) {
  .material-input .single-material { width: 122px; }
  .query-tools .demand { width: 58px; }
}
</style>
