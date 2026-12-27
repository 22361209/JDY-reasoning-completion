<template>
  <section v-if="can('read')" class="pool">
    <header>
      <h2>{{ titles[view] }}</h2>
      <button v-if="view !== 'summary'" @click="open('summary')">在制台账</button>
      <button v-if="view !== 'returns'" @click="open('returns')">毛坯退料记录</button>
      <button v-if="view !== 'scraps'" @click="open('scraps')">历史核销记录</button>
      <button v-if="view === 'returns' && can('create')" class="primary" @click="open('summary')">选择在制毛坯退料</button>
    </header>
    <form @submit.prevent="refresh(1,true)">
      <input v-model.trim="supplier" placeholder="外协厂名称或编码" />
      <input v-model.trim="keyword" placeholder="毛坯编码、名称或规格" />
      <label v-if="view === 'summary'"><input type="checkbox" v-model="onlyBalance" /> 仅看有余额</label>
      <button :class="{primary: view !== 'returns' || !can('create')}">查询</button>
      <a v-if="view !== 'scraps' && appliedFilters" :href="base + paths[view] + '/export.csv?' + appliedFilters" download>导出 CSV</a>
    </form>
    <FeedbackToast :message="error" />
    <div class="pool-grid" :class="{ ledger: view === 'summary' }">
    <table>
      <thead><tr>
        <th v-if="view !== 'summary'">单号 / 日期</th>
        <th>外协厂</th><th>物料编码</th><th>物料名称</th><th>规格</th><th>单位</th>
        <template v-if="view === 'summary'">
          <th>期初</th><th>累计发料</th><th>累计退料</th><th>累计核销</th><th>累计报废</th><th>在制余额</th><th>更新时间</th>
        </template>
        <template v-else><th>数量</th><th>{{ view==='returns'?'仓库':'报废原因' }}</th><th>状态</th></template>
        <th>操作</th>
      </tr></thead>
      <tbody><tr v-for="(row,i) in rows" :key="i">
        <td v-if="view !== 'summary'">{{ row.billNo }}<br />{{ row.billDate }}</td>
        <td>{{ row.supplierName }}</td><td>{{ row.materialCode }}</td><td>{{ row.materialName }}</td><td>{{ row.spec }}</td><td>{{ row.unit }}</td>
        <template v-if="view === 'summary'">
          <td>{{ row.totalOpeningQty }}</td><td>{{ row.totalIssuedQty }}</td><td>{{ row.totalReturnedQty }}</td><td>{{ row.totalConsumedQty }}</td>
          <td>{{ row.totalScrapQty }}</td><td><b>{{ row.qtyBalance }}</b></td><td>{{ new Date(row.updatedAt).toLocaleString() }}</td>
          <td><button @click="drill(row)">明细流水</button>
            <template v-if="can('create') && row.qtyBalance > 0">
              <button @click="start(row,'scraps')">对账报废核销</button>
              <button @click="start(row,'returns')">毛坯退料回仓</button>
            </template>
          </td>
        </template>
        <template v-else>
          <td>{{ row.qty }}</td><td>{{ row.warehouse || row.reason }}</td><td>{{ row.statusLabel }}</td>
          <td>
            <button @click="detail(row)">详情</button>
            <button v-if="row.status==='DRAFT' && can('audit')" :disabled="busy" @click="act(row,'audit')">审核</button>
            <button v-if="row.status==='DRAFT' && can('delete')" :disabled="busy" @click="act(row,'void')">作废</button>
            <button v-if="row.status==='AUDITED' && can('reverse')" :disabled="busy" @click="act(row,'reverse')">反审核</button>
          </td>
        </template>
      </tr></tbody>
    </table>
    </div>
    <p v-if="!rows.length">未查到符合条件的记录</p>
    <footer><button :disabled="page===1" @click="refresh(page-1)">上一页</button>第 {{ page }} 页 · 共 {{ total }} 条
      <button :disabled="page*50>=total" @click="refresh(page+1)">下一页</button>
    </footer>
    <dialog v-if="selected" ref="flowDialog" aria-label="明细流水" @cancel.prevent="closeFlow">
      <p v-if="flowError" role="alert">{{ flowError }}</p>
      <header><h3>{{ selected.supplierName }} · {{ selected.materialName }} 流水</h3><button @click="closeFlow">关闭</button></header>
      <form @submit.prevent="drill(selected!,1)">
        <BillDate v-model="from" /> 至 <BillDate v-model="to" /><button>查询</button>
      </form>
      <table><thead><tr><th>业务日期</th><th>类型</th><th>来源单号</th><th>加工单号</th><th>增减</th><th>结余</th><th>备注</th></tr></thead>
        <tbody><tr v-for="(x,i) in flows" :key="i"><td>{{ x.bizDate }}</td><td>{{ flowLabel(x.txnType) }}</td><td>{{ x.sourceBillNo }}</td>
          <td>{{ x.workOrderBillNo }}</td><td>{{ x.deltaQty }}</td><td>{{ x.balanceAfter }}</td><td>{{ x.remark }}</td></tr></tbody>
      </table>
      <footer class="flow-pages">
        <button :disabled="flowPage<=1" @click="drill(selected,flowPage-1)">上一页</button>
        第 {{ flowPage }} 页 · 共 {{ flowTotal }} 条
        <button :disabled="flowPage*50>=flowTotal" @click="drill(selected,flowPage+1)">下一页</button>
      </footer>
    </dialog>
    <div v-if="doc" class="shade">
      <form class="sheet" @submit.prevent="save">
        <h3>{{ kind==='scraps'?'对账报废核销':'委外毛坯退料单' }} {{ doc.billNo }}</h3>
        <p>{{ doc.supplierName }} <b v-if="doc.qtyBalance!=null">当前结余 {{ doc.qtyBalance }}</b></p>
        <fieldset :disabled="!editable || busy">
          <label>日期 <BillDate required v-model="doc.billDate" /></label>
          <div v-for="(line,i) in doc.lines" :key="i">
            <p>{{ line.productCode }} {{ line.productName }}</p>
            <label v-if="kind==='returns'">行备注 <input v-model="line.remark" /></label>
            <label>数量 <input required type="text" inputmode="decimal" v-model="line.qty" /></label>
            <label v-if="kind==='returns'">回仓仓库 <select required v-model="line.warehouseId">
              <option v-if="line.warehouseId && !warehouses.some(w=>w.id===line.warehouseId)"
                      :value="line.warehouseId" disabled>{{ line.warehouseCode || line.warehouseId }}</option>
              <option v-for="w in warehouses" :key="w.id" :value="w.id">{{ w.name }}</option>
            </select></label>
            <label v-else>报废原因 <input required v-model.trim="line.reason" /></label>
          </div>
          <label data-field="remark">单据备注 <textarea rows="1" v-model="doc.remark" /></label>
        </fieldset>
        <p role="alert">{{ error }}</p>
        <button type="button" :disabled="busy" @click="closeDetail">关闭</button>
        <button v-if="editable" :disabled="busy" class="primary">保存草稿</button>
      </form>
    </div>
  </section>
</template>

<script setup lang="ts">
import FeedbackToast from "../../components/FeedbackToast.vue";
import BillDate from "../../components/BillDate.vue";
import { computed, ref, watch, onBeforeUnmount } from "vue";
import { useSessionStore } from "../../stores/session";
import { flowLabel, postJson, validQuantity } from "../../services/outsourcingApi";

const props=defineProps<{returns:boolean}>();
const session=useSessionStore();
const can=(action:string)=>session.hasPermission("production.document."+action);
const base="/api/outsourcing/";
const paths={ summary:"vendor-pool/summary",returns:"material-returns",scraps:"pool-scraps" };
const titles={ summary:"委外商在制物料台账",returns:"委外毛坯退料单",scraps:"对账报废核销记录" };
type View=keyof typeof paths;
type Row=Record<string,any>;
const view=ref<View>("summary"), kind=ref<"returns"|"scraps">("returns");
const flowDialog = ref<HTMLDialogElement>();
watch(flowDialog, dialog => dialog?.showModal(), { flush: "post" });
const selected=ref<Row|null>(null),doc=ref<Row|null>(null);
const rows=ref<Row[]>([]), flows=ref<Row[]>([]), warehouses=ref<Row[]>([]);
const supplier=ref(""),keyword=ref(""),onlyBalance=ref(false),error=ref(""),from=ref(""),to=ref("");
const flowError=ref("");
const busy=ref(false),page=ref(1),total=ref(0),flowPage=ref(1),flowTotal=ref(0);
const editable=computed(()=>can("create") && doc.value?.status==="DRAFT");
let epoch=0, query=0, detailRequestSeq=0, documentSeq=0, accountEpoch=0;
const appliedFilters=ref("");
// Retain the last successful query for page retries even when export is disabled.
let lastSuccessful="";
const filters=()=>new URLSearchParams({supplier:supplier.value,keyword:keyword.value,onlyBalance:String(onlyBalance.value)}).toString();

async function read(path:string, current:()=>boolean, failure=error) {
  try {
    const response=await fetch(base+path);
    const data=await response.json();
    if(!current()) return;
    if(response.ok) return data;
    failure.value=data.message || "查询失败";
  } catch { if(current()) failure.value="加载失败，请刷新"; }
}

async function refresh(n:number, explicit=false) {
  const seq=++query;
  const snapshot=explicit || !lastSuccessful ? filters() : lastSuccessful;
  error.value="";
  const data=await read(paths[view.value]+"?"+snapshot+"&page="+n,()=>seq===query);
  if(seq!==query) return;
  if(!data) { appliedFilters.value=""; return; }
  rows.value=data.rows; total.value=data.total; page.value=n;
  lastSuccessful=snapshot; appliedFilters.value=snapshot;
}

function closeFlow() {
  flowDialog.value?.close();
  from.value=""; to.value=""; flowError.value="";
  detailRequestSeq++;
  selected.value=null; flows.value=[]; flowTotal.value=0; flowPage.value=1;
}

function closeDetail() {
  error.value="";
  documentSeq++;
  doc.value=null;
}

let warehouseLoad:Promise<void>|undefined;
function ensureWarehouses() {
  if (!can("read") || warehouses.value.length || warehouseLoad) return;
  const token=accountEpoch;
  warehouseLoad=read("warehouses",()=>token===accountEpoch).then(data=>{
    if(token!==accountEpoch || !Array.isArray(data)) return;
    warehouses.value=data;
    if(kind.value==="returns" && doc.value && !doc.value.billNo)
      doc.value.lines[0].warehouseId ??= data[0]?.id;
  }).finally(()=>{ if(token===accountEpoch) warehouseLoad=undefined; });
}

function open(next:View) {
  epoch++; query++; closeFlow(); closeDetail();
  lastSuccessful=""; appliedFilters.value=""; rows.value=[]; total.value=0; page.value=1;
  view.value=next; busy.value=false;
  if(can("read")) { void refresh(1); ensureWarehouses(); }
}
watch(()=>[props.returns,session.masterDataSessionKey.value,session.accountSetId.value || session.accountSetCode.value,session.permissionCodes.value.join(",")],(next,previous)=>{
  if (!previous || previous[2]!==next[2]) onlyBalance.value=false;
  accountEpoch++; warehouseLoad=undefined; warehouses.value=[];
  supplier.value=""; keyword.value=""; error.value="";
  open(props.returns?"returns":"summary");
},{immediate:true,flush:"sync"});
onBeforeUnmount(()=>{ epoch++; accountEpoch++; query++; closeFlow(); closeDetail(); });

async function drill(row:Row,n=1) {
  const seq=++detailRequestSeq;
  selected.value=row; flows.value=[]; flowTotal.value=0; flowError.value="";
  const params=new URLSearchParams({supplierId:row.supplierId,materialId:row.materialId,dateFrom:from.value,dateTo:to.value,page:String(n)});
  const data=await read("vendor-pool/txns?"+params,()=>seq===detailRequestSeq,flowError);
  if(data && seq===detailRequestSeq) { flows.value=data.rows; flowPage.value=n; flowTotal.value=data.total; }
}
function start(row:Row,target:"returns"|"scraps") {
  closeDetail();
  if(target==="returns") ensureWarehouses();
  error.value=""; kind.value=target;
  doc.value={...row,status:"DRAFT",billDate:new Date().toLocaleDateString("sv-SE"),lines:[{
    productCode:row.materialCode,productName:row.materialName,materialId:row.materialId,warehouseId:warehouses.value[0]?.id
  }]};
}
async function detail(row:Row) {
  if(view.value==="summary") return;
  kind.value=view.value;
  const seq=++documentSeq;
  if(kind.value==="returns") ensureWarehouses();
  const data=await read(paths[view.value]+"/"+encodeURIComponent(row.billNo),()=>seq===documentSeq);
  if(seq===documentSeq && data) doc.value=data;
}
async function save() {
  if(!editable.value || busy.value || !doc.value) return;
  const x=doc.value,token=epoch;
  if (x.lines.some((line:Row)=>typeof line.qty!=="string" || !validQuantity(line.qty))) {
    error.value="数量必须大于零，整数最多十四位、小数最多四位";
    return;
  }
  busy.value=true;
  const result=await postJson(base+paths[kind.value]+(x.billNo?"/"+encodeURIComponent(x.billNo):"/draft"),
    {supplierId:x.supplierId,sourceWorkOrderId:x.sourceWorkOrderId,expectedVersion:x.version,billDate:x.billDate,remark:x.remark,lines:x.lines},x.billNo?"PUT":"POST");
  if(token!==epoch) return;
  busy.value=false;
  if(!result.ok) {error.value=result.message;return;}
  supplier.value=x.supplierName; keyword.value="";
  open(kind.value);
}
async function act(row:Row,action:string) {
  const label=action==="audit"?"审核":action==="reverse"?"反审核":"作废";
  if(busy.value || !window.confirm("确认"+label+"单据 "+row.billNo+"？")) return;
  busy.value=true;
  const token=epoch;
  const result=await postJson(base+paths[view.value]+"/"+encodeURIComponent(row.billNo)+"/"+action,{expectedVersion:row.version});
  if(token!==epoch) return;
  busy.value=false;
  if(result.ok) await refresh(page.value); else error.value=result.message;
}
defineExpose({async openReturn(billNo:string, scrap=false) {
  if (!can("read") || busy.value) return;
  open(scrap ? "scraps" : "returns");
  await detail({billNo});
}});
</script>

<style scoped>
.pool { overflow:auto; padding:18px; background:white; height:100%; color:#23364d; }
header,form,footer { display:flex; gap:12px; align-items:center; margin-bottom:16px; }
h2,h3 { margin:0 auto 0 0; font-size:17px; }
input,button,select { border:1px solid #d2dbe7; background:white; border-radius:5px; padding:6px 10px; }
button,a { color:#1666ae; cursor:pointer; }
button:disabled { opacity:1; color:#576778; background:#f5f7f9; cursor:not-allowed; }
.primary { color:white; background:#1166bc; }

table { width:100%; min-width:100%; table-layout:auto; white-space:nowrap; border-collapse:separate; border-spacing:0; margin-bottom:16px; }
td button { height:26px; min-height:0; padding:0 8px; }
td,th { height:var(--erp-table-row-entry); padding:0 9px; text-align:left; border-bottom:1px solid #edf0f5; }
th { background:#f3f7fc; }
.shade { position:fixed; inset:0; z-index:500; }
.pool-grid { overflow-x:auto; min-width:0; max-width:100%; }
.pool-grid :is(td,th):last-child {
  position:sticky; right:0; z-index:1; background:white;
  box-shadow:-1px 0 #d2dbe7, -5px 0 8px #172d490d;
}
.pool-grid th:last-child { background:#f3f7fc; }
.pool-grid td button + button { margin-left:4px; }
@media (max-width:1280px) {
  .pool { padding:12px; }
  .pool-grid :is(td,th) { padding:0 6px; }
  .pool-grid td button { padding:0 5px; }
  .pool-grid :is(td,th) { font-size:13px; }
  .pool-grid:not(.ledger) td:nth-last-child(3) { white-space:normal; overflow-wrap:anywhere; max-width:120px; }
  .pool-grid td:first-child { line-height:19px; }
  .ledger td { min-width:60px; }
}
.flow-pages { gap:8px; }
dialog::backdrop { background:rgba(15,23,42,.35); }
dialog { margin:0 0 0 auto; height:100dvh; max-height:none; border:0; color:inherit; width:min(900px,85vw); overflow:auto; padding:24px; background:white; box-shadow:-10px 0 30px #172d4926; }
.shade { display:grid; place-items:center; background:#102d4944; }
.sheet { display:block; max-width:95vw; padding:24px; max-height:85vh; overflow:auto; background:white; border-radius:10px; }
fieldset { display:grid; grid-template-columns:minmax(0,1fr); border:0; padding:0; min-width:0; }
.sheet [data-field="remark"] { display:grid; min-width:0; grid-column:1 / -1; margin-inline:0; }
label { display:inline-block; margin:6px; }
[role=alert] { color:#bc3127; }
</style>
