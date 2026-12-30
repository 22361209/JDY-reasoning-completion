<template>
  <template v-if="can('read')">
    <StandardListPage class="query-page vendor-page" :title="titles[view]" :left-tree="false" :switchable="false"
      :detail="false" :busy="busy" :page="page" :pages="pages(total)" :pagination="pagination(total,view)" @page="refresh($event)">
      <template #filters>
        <form class="query-tools vendor-tools" @submit.prevent="searchBox?.submit()">
          <AppButton v-if="creatingReturn" size="compact" variant="create" :disabled="busy" @click="open('summary')">选择在制毛坯退料</AppButton>
          <strong v-if="view!==(props.returns?'returns':'summary')" class="vendor-context">{{ titles[view] }}</strong>
          <input v-model.trim="supplier" aria-label="外协厂" placeholder="外协厂名称或编码" />
          <AppSearchTagInput ref="searchBox" v-model="keyword" :disabled="busy" aria-label="物料" placeholder="物料编码、名称或规格" @query="refresh(1,true)" />
          <label v-if="view === 'summary'"><input type="checkbox" v-model="onlyBalance" />仅看有余额</label>
          <AppButton type="submit" size="compact" :variant="creatingReturn ? 'default' : 'primary'" :disabled="busy">查询</AppButton>
          <AppButton v-if="view !== 'scraps'" size="compact" :disabled="!appliedFilters || busy || downloading" @click="download">导出 CSV</AppButton>
          <span class="vendor-views">
            <AppButton v-if="view !== 'summary'" size="compact" :disabled="busy" @click="open('summary')">在制台账</AppButton>
            <AppButton v-if="view !== 'returns'" size="compact" :disabled="busy" @click="open('returns')">毛坯退料记录</AppButton>
            <AppButton v-if="view !== 'scraps'" size="compact" :disabled="busy" @click="open('scraps')">历史核销记录</AppButton>
          </span>
        </form>
      </template>
      <FeedbackToast v-if="!doc" :message="error" />
      <TableCore :loading="busy" :key="view" fill-last :test-id="'vendor-'+view" :table-label="titles[view]" :columns="columns"
        :rows="rows" :cell-title="display" :filter-value="display" :filter-scope="view==='scraps'?'本页':'本页（导出不变）'">
        <template #cell="{row,column}">
          <span v-if="column.key==='actions'" class="vendor-actions">
            <template v-if="view==='summary'">
              <AppButton size="xs" variant="link" @click="drill(row)">明细流水</AppButton>
              <template v-if="can('create') && row.qtyBalance > 0">
                <AppButton size="xs" variant="link" @click="start(row,'scraps')">对账报废核销</AppButton>
                <AppButton size="xs" variant="link" @click="start(row,'returns')">毛坯退料回仓</AppButton>
              </template>
            </template>
            <template v-else>
              <AppButton size="xs" variant="link" :disabled="busy" @click="detail(row)">详情</AppButton>
              <AppButton size="xs" variant="link" v-if="row.status==='DRAFT' && can('audit')" :disabled="busy" @click="act(row,'audit')">审核</AppButton>
              <AppButton size="xs" variant="link" tone="danger" v-if="row.status==='DRAFT' && can('delete')" :disabled="busy" @click="act(row,'void')">作废</AppButton>
              <AppButton size="xs" variant="link" v-if="row.status==='AUDITED' && can('reverse')" :disabled="busy" @click="act(row,'reverse')">反审核</AppButton>
            </template>
          </span>
          <span v-else-if="column.key==='statusLabel'" class="uc-status"
            :data-tone="row.status==='DRAFT'?'pending':row.status==='AUDITED'?'success':'danger'">{{ row.statusLabel }}</span>
          <strong v-else-if="column.key==='qtyBalance'">{{ display(row,column) }}</strong>
          <template v-else>{{ display(row,column) }}</template>
        </template>
        <template #overlay><AppEmpty variant="table" v-if="!rows.length" class="query-empty"><AppSearchEmpty :terms="busy || error ? [] : keyword" @clear="searchBox?.clear()">未查到符合条件的记录</AppSearchEmpty></AppEmpty></template>
      </TableCore>
    </StandardListPage>
    <Teleport to="body">
      <div v-if="selected || doc" class="modal-mask vendor-mask" v-backdrop="guard.close">
        <aside v-if="selected" ref="panel" role="dialog" aria-modal="true" aria-label="明细流水" class="dialog vendor-flow">
          <StandardListPage class="query-page vendor-page" title="明细流水" :left-tree="false" :switchable="false" :detail="false"
            :busy="flowBusy" :page="flowPage" :pages="pages(flowTotal)" :pagination="pagination(flowTotal,'flow')" @page="drill(selected!,$event)">
            <template #before>
              <header>明细流水 · {{ selected.supplierName }} · {{ selected.materialCode }} {{ selected.materialName }}
                <ModalClose inline @close="dismiss" />
              </header>
            </template>
            <template #filters>
              <form class="query-tools" @submit.prevent="drill(selected!,1)">
                <label>业务日期 <BillDate v-model="from" aria-label="开始日期" placeholder="开始日期" /></label>
                <label>至 <BillDate v-model="to" aria-label="结束日期" placeholder="结束日期" /></label>
                <AppButton type="submit" size="compact" variant="primary" :disabled="flowBusy">查询</AppButton>
              </form>
            </template>
            <FeedbackToast :message="flowError" />
            <TableCore :loading="flowBusy" fill-last test-id="vendor-flow" table-label="明细流水" :columns="flowColumns" :rows="flows"
              :filter-value="display" :cell-title="display" filter-scope="本页">
              <template #cell="{row,column}">{{ display(row,column) }}</template>
              <template #overlay><AppEmpty variant="table" v-if="!flows.length && !flowBusy" class="query-empty">未查到符合条件的流水</AppEmpty></template>
            </TableCore>
          </StandardListPage>
        </aside>
        <form v-else-if="doc" ref="panel" class="dialog vendor-sheet" role="dialog" aria-modal="true" aria-labelledby="vendor-title" @submit.prevent="save">
          <ModalClose :disabled="busy" @close="dismiss" />
          <header id="vendor-title">{{ kind==='scraps'?'对账报废核销':'委外毛坯退料单' }} {{ doc.billNo }}</header>
          <p v-if="doc.qtyBalance!=null">当前结余 {{ formatNumber(doc.qtyBalance) }}</p>
          <fieldset :disabled="!editable || busy">
            <div class="vendor-head">
              <label>单据编号<input readonly :value="doc.billNo" placeholder="保存后自动生成" /></label>
              <label>单据日期<BillDate required v-model="doc.billDate" :minimum="session.minimumDate.value"
                :original="doc.originalDate" :today="session.accountToday.value" /></label>
              <label>供应商编码<input readonly :value="doc.supplierCode" /></label>
              <label>供应商名称<output :title="doc.supplierName">{{ doc.supplierName }}</output></label>
              <DocumentFacts :bill-no="doc.billNo" :maker="doc.createdByName" :count="doc.printCount" />
            </div>
            <div v-for="(line,i) in doc.lines" :key="i" class="vendor-line">
              <strong>{{ line.productCode }}　{{ line.productName }}</strong>
              <label>数量 <input required type="text" inputmode="decimal" v-model="line.qty" /></label>
              <label v-if="kind==='returns'">回仓仓库 <select required v-model="line.warehouseId">
                <option v-if="line.warehouseId && !warehouses.some(w=>w.id===line.warehouseId)"
                  :value="line.warehouseId" disabled>原仓库（已停用或不可选）</option>
                <option v-for="w in warehouses" :key="w.id" :value="w.id">{{ w.name }}</option>
              </select></label>
              <label v-else>报废原因 <input required v-model.trim="line.reason" /></label>
              <label v-if="kind==='returns'">行备注 <input v-model="line.remark" /></label>
            </div>
            <label data-field="remark">单据备注 <textarea rows="1" v-model="doc.remark" /></label>
          </fieldset>
          <FeedbackToast :message="error" :attempt="attempt" />
          <div class="dialog-actions">
            <AppButton :disabled="busy" @click="dismiss">关闭</AppButton>
            <AppButton v-if="editable" type="submit" :disabled="busy" variant="primary">保存草稿</AppButton>
          </div>
        </form>
      </div>
    </Teleport>
  </template>
</template>

<script setup lang="ts">
import AppEmpty from "../../components/ui/AppEmpty.vue"
import { formatDateTime } from "../../shared/ui-constitution/dateFormat"
import { appFeedback } from "../../components/ui/useAppFeedback.ts";
import AppSearchTagInput from "../../components/ui/AppSearchTagInput.vue"
import AppSearchEmpty from "../../components/ui/AppSearchEmpty.vue"
import StandardListPage from "../../components/StandardListPage.vue";
import TableCore, { type TableCoreColumn } from "../../components/table/TableCore.vue";
import AppButton from "../../components/ui/AppButton.vue";
import { formatNumber } from "../../shared/ui-constitution/numberFormat";
import { modalLayer, dialogDismiss, vBackdrop } from "../workspace/overlayStack";
import FeedbackToast from "../../components/FeedbackToast.vue";
import BillDate from "../../components/BillDate.vue";
import { computed, ref, watch, onBeforeUnmount } from "vue";
import { dateAllowed, backdateMessage } from "../../app/documentHeader";
import DocumentFacts from "../../components/DocumentFacts.vue";
import { useSessionStore } from "../../stores/session";
import { flowLabel, postJson, validQuantity } from "../../services/outsourcingApi";

const searchBox = ref<InstanceType<typeof AppSearchTagInput>>()
const props=defineProps<{returns:boolean}>();
const session=useSessionStore();
const can=(action:string)=>session.hasPermission("production.document."+action);
const base="/api/outsourcing/";
const paths={ summary:"vendor-pool/summary",returns:"material-returns",scraps:"pool-scraps" };
const titles={ summary:"委外商在制物料台账",returns:"委外毛坯退料单",scraps:"对账报废核销记录" };
type View=keyof typeof paths;
type Row=Record<string,any>;
const view=ref<View>("summary"), kind=ref<"returns"|"scraps">("returns");
const panel=ref<HTMLElement>();
const flowBusy=ref(false),attempt=ref(0);
const creatingReturn=computed(()=>view.value==="returns" && can("create"));
let initialDoc = ""
const guard = dialogDismiss(() => {
  if (selected.value) closeFlow()
  else closeDetail()
}, () => busy.value, () => !!doc.value && editable.value && JSON.stringify(doc.value) !== initialDoc, () => documentSeq)
function dismiss() {
  void guard.close()
}
watch(panel,(element,_,cleanup)=>{
  if(!element) return;
  initialDoc = JSON.stringify(doc.value);
  const app=document.getElementById("app");
  const inert=app?.inert ?? false;
  const release=modalLayer(element,dismiss);
  if(app) app.inert=true;
  cleanup(()=>{ if(app) app.inert=inert; release(); });
},{flush:"post"});

const pages=(count:number)=>Math.max(1,Math.ceil(count/50));
const pagination=(total:number,key:string)=>({total,size:50,sizes:[50],prefix:"vendor-"+key});
const downloading = ref(false);
let downloadRequest: AbortController | undefined;
function cancelDownload() {
  downloadRequest?.abort();
  downloadRequest = undefined;
  downloading.value = false;
}
onBeforeUnmount(cancelDownload);
async function download() {
  if(downloading.value || busy.value || !appliedFilters.value || view.value==="scraps") return;
  const current = downloadRequest = new AbortController();
  downloading.value = true;
  error.value = "";
  const exportName = view.value === "summary" ? "委外商在制物料台账.csv" : "委外毛坯退料单.csv";
  try {
    const response = await fetch(base+paths[view.value]+"/export.csv?"+appliedFilters.value, {
      credentials: "same-origin",
      signal: AbortSignal.any([current.signal, AbortSignal.timeout(15000)])
    });
    if (current.signal.aborted) return;
    if (!response.ok) {
      let msg = response.status === 403 ? "当前账号无权导出该委外台账。" : "导出失败，请稍后重试。";
      try {
        const body = await response.json() as { message?: string };
        if (body?.message) msg = body.message;
      } catch { /* non-json error */ }
      if (current.signal.aborted) return;
      error.value = msg;
      attempt.value++;
      return;
    }
    const blob = await response.blob();
    if (current.signal.aborted) return;
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    try {
      link.href = url;
      link.download = exportName;
      document.body.appendChild(link);
      link.click();
    } finally {
      link.remove();
      URL.revokeObjectURL(url);
    }
  } catch {
    if (current.signal.aborted) return;
    error.value = "网络异常或导出超时，请稍后重试。";
    attempt.value++;
  } finally {
    if (current === downloadRequest) {
      downloading.value = false;
      downloadRequest = undefined;
    }
  }
}
const col=(key:string,title:string,width:number,align:TableCoreColumn["align"]="left"):TableCoreColumn=>
  ({key,title,width,align,headerMinWidth:title.length*12+38});
const material=[col("supplierName","外协厂",136),col("materialCode","物料编码",110),
  col("materialName","物料名称",124),col("spec","规格",96),col("unit","单位",72)];
const columns=computed<TableCoreColumn[]>(()=>view.value==="summary" ? [
  ...material,col("qtyBalance","在制余额",94,"right"),col("totalOpeningQty","期初",76,"right"),
  col("totalIssuedQty","累计发料",90,"right"),col("totalReturnedQty","累计退料",90,"right"),
  col("totalConsumedQty","累计核销",90,"right"),col("totalScrapQty","累计报废",90,"right"),
  col("updatedAt","更新时间",158),col("actions","操作",can("create")?238:84,"center")
] : [
  col("billNo","单号",148),col("billDate","日期",108),col("statusLabel","状态",84),...material,
  col("qty","数量",96,"right"),view.value==="returns"?col("warehouse","仓库",150):col("reason","报废原因",150),
  col("actions","操作",134,"center")
]);
const flowColumns=[col("bizDate","业务日期",106),col("txnType","类型",120),col("sourceBillNo","来源单号",140),
  col("workOrderBillNo","加工单号",140),col("deltaQty","增减",96,"right"),col("balanceAfter","结余",96,"right"),col("remark","备注",140)];
function display(row:Row,{key,align}:TableCoreColumn):string {
  const value=row[key];
  if(key==="txnType") return flowLabel(value);
  if(key==="updatedAt" && value) return formatDateTime(value);
  if(key==="warehouse" && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value)) return "原仓库（已停用或不可选）";
  return align==="right" ? formatNumber(value) : String(value??"");
}
const selected=ref<Row|null>(null),doc=ref<Row|null>(null);
const rows=ref<Row[]>([]), flows=ref<Row[]>([]), warehouses=ref<Row[]>([]);
const supplier=ref(""),keyword=ref<string[]>([]),onlyBalance=ref(false),error=ref(""),from=ref(""),to=ref("");
const flowError=ref("");
const busy=ref(false),page=ref(1),total=ref(0),flowPage=ref(1),flowTotal=ref(0);
const editable=computed(()=>can("create") && doc.value?.status==="DRAFT");
let epoch=0, query=0, documentSeq=0, accountEpoch=0;
let flowRequest:AbortController | undefined;
const appliedFilters=ref("");
watch([page, appliedFilters], cancelDownload, {flush:"sync"});
// Retain the last successful query for page retries even when export is disabled.
let lastSuccessful="";
const filters=()=>{
  const params=new URLSearchParams({supplier:supplier.value,onlyBalance:String(onlyBalance.value)});
  for (const term of keyword.value) params.append("terms", term);
  return params.toString();
};

async function read(path:string, current:()=>boolean, failure=error, options?:RequestInit) {
  try {
    const response=await fetch(base+path,options);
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
  flowRequest?.abort();
  flowRequest=undefined;
  flowBusy.value=false;
  from.value=""; to.value=""; flowError.value="";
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
  cancelDownload();
  epoch++; query++; closeFlow(); closeDetail();
  lastSuccessful=""; appliedFilters.value=""; rows.value=[]; total.value=0; page.value=1;
  view.value=next; busy.value=false;
  if(can("read")) { void refresh(1); ensureWarehouses(); }
}
watch(()=>[props.returns,session.masterDataSessionKey.value,session.accountSetId.value || session.accountSetCode.value,session.permissionCodes.value.join(",")],(next,previous)=>{
  if (!previous || previous[2]!==next[2]) onlyBalance.value=false;
  accountEpoch++; warehouseLoad=undefined; warehouses.value=[];
  supplier.value=""; keyword.value=[]; error.value="";
  open(props.returns?"returns":"summary");
},{immediate:true,flush:"sync"});
onBeforeUnmount(()=>{ epoch++; accountEpoch++; query++; closeFlow(); closeDetail(); });

async function drill(row:Row,n=1) {
  flowRequest?.abort();
  const request=new AbortController();
  flowRequest=request;
  const current=()=>flowRequest===request && !request.signal.aborted;
  selected.value=row; flows.value=[]; flowTotal.value=0; flowBusy.value=true; flowError.value="";
  const timer=setTimeout(()=>{
    if(!current()) return;
    request.abort();
    flowError.value="流水查询超时，请重试";
  },15000);
  try {
    const params=new URLSearchParams({supplierId:row.supplierId,materialId:row.materialId,dateFrom:from.value,dateTo:to.value,page:String(n)});
    const data=await read("vendor-pool/txns?"+params,current,flowError,{signal:request.signal});
    if(current() && data) { flows.value=data.rows; flowPage.value=n; flowTotal.value=data.total; }
  } finally {
    clearTimeout(timer);
    if(flowRequest===request) {
      flowRequest=undefined;
      flowBusy.value=false;
    }
  }
}
function start(row:Row,target:"returns"|"scraps") {
  closeDetail();
  if(target==="returns") ensureWarehouses();
  error.value=""; kind.value=target;
  doc.value={...row,status:"DRAFT",billDate:session.accountToday.value,lines:[{
    productCode:row.materialCode,productName:row.materialName,materialId:row.materialId,warehouseId:warehouses.value[0]?.id
  }]};
}
async function detail(row:Row) {
  if(view.value==="summary") return;
  kind.value=view.value;
  const seq=++documentSeq;
  if(kind.value==="returns") ensureWarehouses();
  const data=await read(paths[view.value]+"/"+encodeURIComponent(row.billNo),()=>seq===documentSeq);
  if(seq===documentSeq && data) doc.value={...data,originalDate:data.billDate};
}
async function save() {
  if(!editable.value || busy.value || !doc.value) return;
  attempt.value++;
  const x=doc.value,token=epoch;
  if(!dateAllowed(x.billDate,x.originalDate,session.minimumDate.value)) { error.value=backdateMessage; return; }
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
  supplier.value=x.supplierName; keyword.value=[];
  open(kind.value);
}
async function act(row:Row,action:string) {
  const label=action==="audit"?"审核":action==="reverse"?"反审核":"作废";
  const owner=epoch;
  if(busy.value || !await appFeedback.confirm({ title: "确认操作", message: "确认"+label+"单据 "+row.billNo+"？" })) return;
  if (owner!==epoch || busy.value || !can(action==="void"?"delete":action)) return;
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
.vendor-head { display:grid; gap:8px; grid-template-columns:repeat(2,minmax(0,1fr)); }
.vendor-head :deep(input) { width:100%; min-width:0; }
.vendor-head output {
  color:var(--erp-color-text); background:white; min-height:30px; padding:4px 7px;
  border:1px solid var(--erp-color-border); border-radius:4px; overflow-wrap:anywhere; white-space:normal;
}
.vendor-page { min-width:0; font-size:var(--uc-font); }
.vendor-page .vendor-tools { flex-wrap:nowrap; }
.vendor-tools input:not([type=checkbox]) { flex:0 1 168px; width:0; }
.vendor-tools input::placeholder { color:var(--uc-muted); }
.vendor-context { flex:none; color:var(--uc-ink); }
.vendor-views { display:flex; gap:4px; margin-left:auto; }
.vendor-actions { display:inline-flex; gap:2px; }
.vendor-mask { font:13px/1.5 var(--erp-font-family); color:var(--uc-ink); }
.vendor-mask :deep(.bill-date button.bill-date-icon) { color:var(--erp-color-text-secondary); opacity:1; }
.vendor-mask :deep(.entry-date-popover) { font-family:var(--erp-font-family); }
.vendor-mask :deep(.entry-date-popover__grid button.muted:not(.selected)),
.vendor-mask :deep(.entry-date-popover__week span),
.vendor-mask :deep(.bill-date input::placeholder) { color:var(--erp-color-text-secondary); }
.vendor-mask :deep(.entry-date-popover__grid button.selected:enabled:hover) { color:white; background:var(--erp-color-primary-hover); }
.vendor-mask header { display:flex; align-items:center; gap:10px; font-weight:600; font-size:14px; overflow-wrap:anywhere; }
.vendor-flow header { padding:10px; border-bottom:1px solid var(--uc-border); }
.vendor-flow header :deep(button) { margin-left:auto; }
.dialog.vendor-flow { justify-self:end; width:min(1100px,calc(100vw - 88px)); max-height:none; height:100dvh; padding:0; border-radius:0; overflow:hidden; }
.dialog.vendor-sheet { width:560px; border-radius:6px; }
.vendor-sheet fieldset { min-width:0; margin:0; border:none; padding:0; }
.vendor-sheet label { display:grid; gap:4px; min-width:0; color:var(--erp-color-text-secondary); }
.vendor-line { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:8px; margin:12px 0; padding-top:10px; border-top:1px solid var(--uc-border); }
.vendor-line strong,.vendor-line label:nth-child(4) { grid-column:1/-1; overflow-wrap:anywhere; }
.vendor-sheet :is(input,select,textarea),.vendor-sheet :deep(.bill-date > input) { font:inherit; color:var(--erp-color-text); min-width:0; min-height:30px; border:1px solid var(--erp-color-border); padding:4px 7px; border-radius:4px; }
.vendor-sheet [data-field="remark"] { margin:0; }
.vendor-page :deep(.doc-toast),.vendor-sheet :deep(.doc-toast) { font-family:var(--erp-font-family); }
</style>
