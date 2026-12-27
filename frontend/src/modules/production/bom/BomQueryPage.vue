<template>
  <section class="panel-page bom-query">
    <div class="business-head">
      <h2>BOM 正向/反查</h2>
      <small>筛选和折叠不影响汇总与导出</small>
      <AppButton size="compact" title="查询后可导出完整明细" :disabled="busy || !applied || !data.nodes.length" @click="run(true)">导出{{ reverse ? '反查路径' : '展开明细' }} CSV</AppButton>
    </div>
    <form v-if="expanded || !applied" @submit.prevent="run(false)">
      <select v-model="reverse" aria-label="查询方向">
        <option :value="false">正向展开</option><option :value="true">子件反查</option>
      </select>
      <label>物料编码 <input v-model.trim="code" required @input="bomId = ''" /></label>
      <template v-if="!reverse">
        <span>{{ bomId ? '所选版本' : '当前默认版本' }}</span>
        <label>需求量 <input v-model="demand" required inputmode="decimal" pattern="[0-9]+([.][0-9]{1,4})?" /></label>
      </template>
      <label v-else-if="manage"><input type="checkbox" v-model="all" /> 包含草稿、禁用和历史版本</label>
      <AppButton size="compact" variant="primary" type="submit" :loading="busy">查询</AppButton>
    </form>
    <div v-else class="bom-applied">
      <button type="button" class="uc-link" @click="expanded = true">展开筛选</button>
      {{ applied[1] ? "子件反查" : "正向展开" }} · {{ applied[0].productCode }}
      <span v-if="applied[1]">{{ applied[3] ? "包含草稿、禁用和历史版本" : "仅有效版本" }}</span>
      <span v-else>{{ applied[0].bomId ? "所选版本" : "默认版本" }} · 需求量 {{ displayField('qty', applied[2]) }}</span>
    </div>
    <nav v-if="!reverse" class="uc-tabs">
      <AppButton size="compact" class="view-tab" v-for="(label,key) in views" :key="key" :aria-pressed="view === key" @click="view = key">{{ label }}</AppButton>
    </nav>
    <FeedbackToast v-if="busy || message" :message="busy ? '查询中…' : message" />
    <TableCore v-else :key="tableKey" :test-id="tableKey" :columns="tableColumns" :rows="rows"
      :filter-value="(row,column) => display(column.key,row[column.key])" filter-scope="本次查询"
      :row-visible="(_,index) => !hidden.has(index)" frame-class="results">
      <template #cell="{ row,column,rowIndex }">
        <span v-if="column.key === 'childProductCode' && !reverse" :style="{paddingLeft: (row.level-1)*14+'px'}">
          <button v-if="row.hasChildBom" type="button" class="toggle" :aria-expanded="!collapsed.has(rowIndex)"
            :aria-label="'切换子件 '+row.childProductCode" @click="toggle(rowIndex)">{{ collapsed.has(rowIndex) ? '▸' : '▾' }}</button>
          <span v-else>· </span>
        </span>
        {{ displayField(column.key, display(column.key,row[column.key])) }}
        <span v-if="['productName','childProductName','name'].includes(column.key)"
          :title="fitment(row,column.key).details">{{ fitment(row,column.key).label }}</span>
      </template>
    </TableCore>
  </section>
</template>
<script setup lang="ts">
import FeedbackToast from "../../../components/FeedbackToast.vue";
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { displayField } from "../../shell/formatters";
import TableCore, { type TableCoreColumn } from "../../../components/table/TableCore.vue";
import AppButton from "../../../components/ui/AppButton.vue";
import { queryBom, type QuerySeed, type CellRow } from "./bomQuery";

const props = defineProps<{seed: QuerySeed; manage: boolean}>();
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
const message = ref("输入物料编码后查询");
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
  key, title, visible:true, width:key === "path" ? 400 : key === "childProductCode" ? 230 : 136,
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
  if (typeof value === "boolean") return value ? "是" : "否";
  if (key === "status") return value === "AUDITED" ? "已审核" : "草稿";
  if (key === "linkType") return value === "EXPLICIT" ? "指定版本" : value === "IMPLICIT" ? "默认版本" : "末级";
  return value;
}
let request: AbortController | undefined;
function criteria() {
  return [{bomId:bomId.value,productCode:code.value},reverse.value,demand.value,props.manage && all.value] as const;
}
const expanded = ref(true);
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
  message.value = "条件已更改，请查询";
}
watch([code,bomId,demand,reverse,all,() => props.manage], resetQuery, {flush:"sync"});
onBeforeUnmount(resetQuery);

async function run(csv:boolean) {
  const snapshot = csv ? applied.value : criteria();
  if (!snapshot) return;
  request?.abort();
  if (!csv) clearResults();
  const {signal} = request = new AbortController();
  busy.value = true;
  message.value = "";
  try {
    const result = await queryBom(...snapshot,csv,signal);
    if (signal.aborted) return;
    if (csv) {
      const link = document.createElement("a");
      link.href = URL.createObjectURL(result);
      link.download = reverse.value ? "BOM反查.csv" : "BOM展开.csv";
      link.click();
      URL.revokeObjectURL(link.href);
    } else {
      data.value = result;
      applied.value = snapshot;
      expanded.value = false;
      if (!result.nodes.length) message.value = "没有符合条件的记录";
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
.bom-applied { display:flex; align-items:center; gap:10px; white-space:nowrap; overflow:auto; }
.bom-query .view-tab { background:transparent; border:0; border-radius:0; }
.bom-query { display:flex; flex-direction:column; gap:10px; min-height:0; height:100%; padding:14px; }
form, nav { display:flex; align-items:center; gap:12px; flex-wrap:wrap; }
input:not([type=checkbox]), select { height:var(--erp-control-height-compact); border:1px solid var(--erp-color-border); border-radius:var(--erp-radius-sm); padding:0 8px; }
.results { flex:1; min-height:0; }
.toggle { background:transparent; border:0; color:var(--erp-color-primary); cursor:pointer; }
</style>
