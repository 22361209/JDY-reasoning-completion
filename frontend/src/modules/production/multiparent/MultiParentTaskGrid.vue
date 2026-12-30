<template>
  <section class="task-grids" @scroll.capture="sync">
    <template v-for="table in tables" :key="table.id">
      <h3><span v-if="!table.parent && rowStatus(current)" class="parent-status">{{ rowStatus(current) }}</span>{{ table.title }}
        <span v-if="table.parent && current.pending">正在展开 BOM…</span>
        <span v-else-if="table.parent && current.error" role="alert">{{ current.error }}</span>
      </h3>
      <TableCore kind="entry" frame-class="entry-table task-lines" table-class="entry-native-table"
        :test-id="table.id" :table-label="table.title" :filter-value="(row,col) => display(row,col.key)" :columns="table.columns" :rows="table.rows" fill-last
        :row-key="row => row.id ?? row.materialLineId" :row-attrs="table.parent ? parentAttrs : undefined"
        :row-draggable="false">
        <template #cell="{ row, column: {key}, rowIndex }">
          <EntryRowActions v-if="key === 'rowNo' && table.parent && editable" :index="rowIndex"
            :can-add="grid.rows.length < maxParents" :can-remove="grid.rows.length > 1"
            @add="change(insertAfter(grid,row.id))" @remove="drop(row.id)" />
          <span v-else-if="key === 'rowNo'">{{ rowIndex + 1 }}</span>
          <span v-else-if="table.parent && editable && (key === 'code' || key === 'warehouse')" class="master-selector in-cell">
            <AppReferenceInput :kind="key === 'code' ? 'product' : 'warehouse'" size="cell" product-selection="produce"
              :label="columnLabel(key,rowIndex)" :model-value="row[key]" :placeholder="key === 'code' ? '选择物料' : '默认仓库'"
              @select="key === 'code' ? lookup(row.id,$event.code,$event.defaultWarehouseCode) : patch(row.id,key,$event.code)"
              @clear="key === 'code' ? lookup(row.id,'') : patch(row.id,key,'')"
              @keydown.f7.prevent="picker = { id:row.id, key }" />
            <button type="button" class="master-selector__open" :aria-label="columnLabel(key,rowIndex) + '选择'"
              @mousedown.prevent @click="picker = { id:row.id, key }">…</button>
          </span>
          <BillDate v-else-if="table.parent && editable && (key === 'start' || key === 'due')"
            :model-value="row[key]" @update:model-value="patch(row.id,key,$event)" />
          <WorkshopInput v-else-if="table.parent && editable && key === 'departmentCode'"
            :aria-label="columnLabel(key,rowIndex)" :code="row.departmentCode" :name="row.departmentName"
            @change="change(patchRow(grid,row.id,$event))" />
          <input v-else-if="table.parent && editable && key === 'qty'"
            :aria-label="columnLabel(key,rowIndex)" :value="row[key]" inputmode="decimal"
            @input="input(row,key,$event)" @blur="normalize(row)" />
          <span v-else-if="table.parent && key === 'name' && rowStatus(row)" class="entry-cell-value" :title="display(row,key)">
            <span class="parent-status">{{ rowStatus(row) }}</span>{{ display(row,key) }}
          </span>
          <span v-else class="entry-cell-value" :title="display(row,key)">{{ display(row,key) }}</span>
        </template>
        <template #footer="{ columns, cellStyle }">
          <tr class="list-total-row">
            <td v-for="col in columns" :key="col.key" :style="cellStyle(col)" :class="{ quantity: col.key === (table.parent ? 'qty' : 'requiredQty') }">
              {{ col.key === "rowNo" ? "合计" : col.key === "code" ? table.rows.length + " 行" : col.key === (table.parent ? "qty" : "requiredQty") ? table.total : "" }}
            </td>
          </tr>
        </template>
      </TableCore>
    </template>
    <MasterSelectorDialog :open="!!picker" :type="picker?.key === 'code' ? 'product' : 'warehouse'"
      :title="picker?.key === 'code' ? '选择物料' : '选择完工仓库'" :label="picker?.key === 'code' ? '物料' : '仓库'"
      keyword="" product-selection="produce" @select="picked" @close="picker = undefined" />
  </section>
</template>

<script setup lang="ts">
import { lineStockPreview, isStockColumn, stockColumns } from "../../documents/useLineStockPreview";
import { useSessionStore } from "../../../stores/session";
import { useTabStore } from "../../../stores/tabs";
import { readScope } from "../../../services/readScope";
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import AppReferenceInput from "../../../components/ui/AppReferenceInput.vue";
import WorkshopInput from "../WorkshopInput.vue";
import BillDate from "../../../components/BillDate.vue";
import EntryRowActions from "../../../components/EntryRowActions.vue";
import MasterSelectorDialog from "../../../components/MasterSelectorDialog.vue";
import TableCore, { type TableCoreColumn } from "../../../components/table/TableCore.vue";
import { fetchCurrentBom, fetchTaskBomLines } from "../../../services/productionApi";
import { edit, insertAfter, maxParents, remove, select, totals, trimQuantity, type Grid, type Parent } from "./masterDetailModel";
import { directBom, patchRow, resolveRow } from "./taskBinding";

const grid = defineModel<Grid>({required:true});
const stocks = lineStockPreview();
const props = defineProps<{editable:boolean}>();
const emit = defineEmits<{change:[]}>();
const picker = ref<{id:number; key:string}>();
const current = computed(() => grid.value.rows.find(p => p.id === grid.value.selectedId)!);
// Let TableCore fill the last fully visible column without resizing saved columns.
const widths = [48,142,164,100,76,120,132,132,114,110,110,110];
function columns(spec: string[]): TableCoreColumn[] {
  return spec.map((pair,i) => {
    const [key,title] = pair.split(" ");
    const cls = i === 0 ? "entry-row-no-cell entry-frozen-cell" : i === 3 ? "entry-number-cell" : "";
    return {key,title,width:widths[i],minWidth:i === 0 ? 48 : 72, auxiliary:i===0,
      headerMinWidth:i ? Math.max(76,title.length * 13 + 36) : 48,
      visibilityLocked:["code","qty","requiredQty"].includes(key),
      headerClass:cls,cellClass:cls,align:i===0 ? "center" : i===3 ? "right" : "left"};
  });
}
const common = ["rowNo 序号","code 物料编码","name 物料名称"];
const parents = columns([...common,"qty 计划数量","unit 单位","version BOM版本","start 计划开工","due 计划完工",
  "warehouse 完工仓库","departmentCode 生产车间","completedQty 良品入库","finalScrapQty 终废数量"]);
const children = columns([...common,"requiredQty 应领数量","unit 单位","unitWithLoss 含损用量","lossRate 损耗率(%)",
  "fixedLossQty 固定损耗","warehouse 发料仓库","netIssuedQty 净领数量","confirmedLossQty 已报废","shortageQty 缺料数量"]);
parents.push(...stockColumns);
children.push(...stockColumns);
const tables = computed(() => {
  const rows = [...grid.value.rows], selected = current.value, details = [...selected.details];
  return [
    {id:"task-parents",parent:true,title:"母件明细",columns:parents,rows,
      total:totals(rows.map(p => ({unit:p.bom?.unit || "",qty:p.qty})))},
    {id:"task-children",parent:false,
      title:["当前母件行 #" + (rows.indexOf(selected)+1),selected.code,selected.bom?.name,"子件明细"].filter(Boolean).join(" · "),
      columns:children,rows:details,total:totals(details.map(p => ({unit:p.unit,qty:p.requiredQty})))}
  ];
});
function rowStatus(row: Record<string,unknown> | Parent) {
  return [row.closeStatus === "CLOSED" && "已关闭", row.frozenStatus === "FROZEN" && "已冻结"].filter(Boolean).join(" · ");
}
function display(row: Record<string,unknown>, key:string) {
  if (isStockColumn(key)) return stocks?.text(row, key) ?? "";
  if (key === "warehouse" && row.warehouseName) return String(row.warehouseName);
  if (key === "departmentCode" && row.departmentName) return String(row.departmentName);
  const bom = row.bom as Parent["bom"];
  return String((key === "version" && bom ? "V"+bom.version : row[key] ?? bom?.[key as "name"|"unit"]) || "—");
}
function columnLabel(key:string,i:number) {
  return "第"+(i+1)+"行"+parents.find(c=>c.key===key)?.title;
}
const mirrored = new WeakMap<HTMLElement,number>();
function sync(event:Event) {
  const source = event.target as HTMLElement;
  if (!source.matches(".table-core-inner")) return;
  // Each grid has its own visible columns. A clamped mirror must not pull the wider grid back.
  if (mirrored.get(source) === source.scrollLeft) { mirrored.delete(source); return; }
  (event.currentTarget as HTMLElement).querySelectorAll<HTMLElement>(".table-core-inner").forEach(el => {
    const target = Math.min(source.scrollLeft, el.scrollWidth - el.clientWidth);
    if (el !== source && el.scrollLeft !== target) {
      el.scrollLeft = target;
      mirrored.set(el,el.scrollLeft);
    }
  });
}
function parentAttrs(row:Parent) {
  const activate = () => { if (grid.value.selectedId !== row.id) grid.value = select(grid.value,row.id); };
  return {class:row.id === grid.value.selectedId ? "selected-parent" : "", onClick:activate,onFocusin:activate};
}
function change(next:Grid) {
  grid.value = next;
  emit("change");
}
function patch(id:number,key:string,value:string) {
  const next = patchRow(grid.value,id,{[key]:value, ...(key === "warehouse" ? {warehouseName: ""} : {})});
  const row = next.rows.find(p => p.id === id)!;
  if (key === "start" || key === "due") {
    if (row.error === "完工日期早于开工日期") row.error = "";
  }
  change(next);
}
function normalize(row:Parent) {
  if (row.qty !== trimQuantity(row.qty)) patch(row.id,"qty",trimQuantity(row.qty));
}
function input(row:Parent,key:string,event:Event) {
  if (key !== "qty") return;
  const value = (event.target as HTMLInputElement).value;
  if (row.bom?.components.length) change(edit(grid.value,row.id,{qty:value},[row.bom]));
  else {
    change(patchRow(grid.value,row.id,{qty:value,details:[],pending:!!row.code}));
    if (row.code && !row.pending) expand(row.id,row.code.trim());
  }
}
function picked(option:{code:string;defaultWarehouseCode?:string}) {
  if (!picker.value || !props.editable) return;
  const {id,key} = picker.value;
  picker.value = undefined;
  if (key === "code") lookup(id,option.code,option.defaultWarehouseCode);
  else patch(id,key,option.code);
}
const session = useSessionStore();
const tabs = useTabStore();
const context = () => [session.accountSetId.value,session.accountSetCode.value,
  session.masterDataSessionKey.value,props.editable,tabs.activeTab.value.id] as const;
let sequence = 0;
const requests = new Map<number,{seq:number; cancel:()=>void}>();
function cancel(id:number) {
  requests.get(id)?.cancel();
  requests.delete(id);
}
function drop(id:number) {
  cancel(id);
  change(remove(grid.value,id));
}
function lookup(id:number,code:string,warehouse="") {
  cancel(id);
  const next = edit(grid.value,id,{code},[]);
  change(patchRow(next,id,{error:"",pending:!!code.trim(),warehouse}));
  if (code.trim()) expand(id,code.trim());
}
async function expand(id:number,code:string) {
  cancel(id);
  if (!props.editable) return;
  const snapshot = context();
  const account = snapshot[0];
  const seq = ++sequence;
  const scope = readScope();
  requests.set(id,{seq,cancel:scope.cancel});
  const currentRequest = () => requests.get(id)?.seq === seq && context().every((v,i) => v === snapshot[i])
    && grid.value.rows.some(row => row.id === id && row.code.trim() === code);
  try {
    const bom = await scope.run(async signal => {
      await new Promise<void>(resolve => {
        const timer = window.setTimeout(resolve,150);
        signal.addEventListener("abort",()=>{ window.clearTimeout(timer); resolve(); },{once:true});
      });
      if (signal.aborted || !currentRequest()) return;
      const ref = await fetchCurrentBom(code,signal,account);
      if (signal.aborted || !currentRequest()) return;
      if (!ref.ok || !ref.data?.bomId) throw new Error(ref.ok ? "未找到当前 BOM" : ref.message);
      const lines = await fetchTaskBomLines(String(ref.data.bomId),signal,account);
      if (signal.aborted || !currentRequest()) return;
      if (!lines.ok || !Array.isArray(lines.data?.nodes)) throw new Error(lines.message || "BOM 展开失败");
      return directBom(code,ref.data,lines.data.nodes);
    });
    if (!currentRequest()) return;
    if (!bom) throw new Error("BOM 查询超时，请重新选择物料");
    grid.value = resolveRow(grid.value,id,bom);
  } catch (error) {
    if (currentRequest()) grid.value = patchRow(grid.value,id,{pending:false,error:error instanceof Error ? error.message : "请重新选择物料"});
  } finally {
    if (requests.get(id)?.seq === seq) requests.delete(id);
  }
}
function cancelAll() {
  for (const id of requests.keys()) cancel(id);
  picker.value = undefined;
}
function resumePending() {
  if (props.editable) for (const p of grid.value.rows) if (p.pending) expand(p.id,p.code.trim());
}
watch(context, (next,previous) => {
  cancelAll();
  if (next[3] && next.every((value,i)=>i === 3 || value === previous[i])) resumePending();
}, {flush:"sync"});
onMounted(resumePending);
onBeforeUnmount(cancelAll);
</script>

<style scoped>
.task-grids { display:grid; min-width:0; min-height:330px; flex:1; grid-template-rows:28px minmax(128px, 2fr) 30px minmax(136px, 3fr); grid-template-columns:minmax(0,1fr); }
h3 { margin:0; font-size:13px; line-height:28px; color:#223950; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.parent-status { display:inline-block; padding:0 5px; margin:0 5px 0 0; color:#78350f; background:#fef3c7; border-radius:3px; font-size:12px; font-weight:500; line-height:18px; }
h3 span { color:#b44427; font-weight:400; margin-left:12px; }
.task-grids :deep(.task-lines) { height:100%; min-height:0; min-width:0; }
.task-grids :deep(.entry-native-table :is(th,td)) { height:31px; font-size:12px; }
.task-grids :deep(.selected-parent > td) { background:#e6f2ff !important; }
.task-grids :deep(.list-total-row td) { background:#fff4ce; }
.task-grids :deep(.entry-table tbody tr > td) { padding:0; height:31px; }
.task-grids :deep(.entry-table td input:not([type=checkbox])) {
  width:100%; font-size:12px; height:28px; background:transparent; border-color:transparent; box-shadow:none;
}
.task-grids :deep(.entry-table .master-selector) { width:100%; }
.task-grids :deep(.entry-table tfoot td.quantity) { text-align:right; padding-right:7px; }
</style>
