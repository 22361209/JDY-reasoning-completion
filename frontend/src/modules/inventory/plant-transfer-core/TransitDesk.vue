<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import { useSessionStore } from "../../../stores/session";
import { clientUuid } from "../../../services/clientUuid";
import type { Material } from "../../../shared/ui-constitution/materialPickerModel";
import SingleMaterialPicker from "../../../shared/ui-constitution/SingleMaterialPicker.vue";
import TableCore, {type TableCoreColumn} from "../../../components/table/TableCore.vue";
import TransitLedger from "./TransitLedger.vue";
import TransitTicket from "./TransitTicket.vue";
import { quantity, type Option, type Shipment } from "./transferApi";
import { useTransfer, useTransferDialog, useTransferDirty } from "./useTransfer";
import { blank, groupSources, saveFields, validate, type Kind, type Source, type Bill, type Line } from "./transferBillModel";
import { receiptDifference } from "./plantTransferModel";

const props=defineProps<{active:boolean;entryId?:string}>();
const emit=defineEmits<{dirty:[value:boolean]}>();
const account=useSessionStore().accountSetId.value;
onBeforeUnmount(()=>{
  if(lease.value && current() && bill.value?.id && !busy.value) {
    // The normal request signal is aborted at unmount. Release on a separate account-bound request.
    const b=bill.value;
    void fetch(base+"bills/"+kind.value+"/RELEASE",{
      method:"POST",keepalive:true,headers:{"Content-Type":"application/json","X-Account-Set-Id":account},
      body:JSON.stringify({requestId:clientUuid(),id:b.id,expectedVersion:b.version,lease:lease.value,
        dispatchId:b.dispatchId,targetId:b.targetId})
    }).catch(()=>{ /* The server expires a disconnected lease. */ });
  }
});
const {api,can,current,busy,error,blocked,run}=useTransfer();
const base="/api/inventory/in-transit/";
const home:Kind=props.entryId?.startsWith("transfer-in")?"IN":"OUT";
const kind=ref<Kind>(home);
const incoming=computed(()=>kind.value==="IN");
const title=computed(()=>incoming.value?"调拨入库单":"调拨出库单");
const permitted=(action:string)=>can("inventory.stock_transfer."+action);
const writable=computed(()=>incoming.value?can("inventory.transfer.receive"):permitted("create"));
const bill=ref<Bill>();
const list=ref<Bill[]>([]);
const search=ref("");
const options=ref<Option[]>([]);
const lease=ref<string>();
const editing=ref(false),changed=ref(false);
const tickets=ref<Shipment[]>([]);
const printing=ref(false);
const sourceDialog=ref<HTMLDialogElement>();
const picking=useTransferDialog(sourceDialog,()=>{ picking.value=false; });
const groups=ref<Source[][]>([]);
const filter=ref("");
const choices=computed(()=>groups.value.filter(rows=>rows.some(r=>
  [r.sourceNo,r.source,r.destination,r.code,r.name].join(" ").toLowerCase().includes(filter.value.trim().toLowerCase()))));
const stage=(row:Bill)=>row.status==="DRAFT"?"草稿":row.progress||"已审核";
useTransferDirty(()=>!blocked.value && (busy.value || changed.value),emit);
const visible=computed(()=>editing.value && !picking.value);
const dateFloor=ref("");
function columns(labels:Record<string,string>,filterable=false):TableCoreColumn[] {
  const widths:Record<string,number>={index:66,code:235,name:144,unit:84,remark:190,tools:91,available:170};
  return Object.entries(labels).map(([key,title])=>({key,title,width:widths[key]??145,visible:true,
    filterable:filterable && key!=="tools",align:["available","due","qty","difference"].includes(key)?"right":"left"}));
}
const lineColumns=computed(()=>columns({
  index:"序号",code:"物料编码",name:"物料名称",spec:"规格型号",unit:"单位",
  ...(incoming.value?{due:"应到数量",qty:"本次实收数量",difference:"差异数量",remark:"差异处理说明 / 备注"}:
    {available:"调出仓当前可用量",qty:"调拨数量",remark:"备注",...(editing.value?{tools:"操作"}:{})})
}));
const listColumns=computed(()=>columns({
  billNo:"单据编号",billDate:"单据日期",...(incoming.value?{sourceNo:"源调拨出库单号"}:{}),
  source:"调出仓库",destination:"调入仓库",maker:"制单人员",printCount:"打印次数",remark:"备注",stage:"状态"
},true));
const listRows=computed(()=>list.value.map(row=>({...row,stage:stage(row)})));
const sourceColumns=columns({sourceNo:"源单号",source:"调出仓库",destination:"调入仓库",name:"未收齐物料",tools:"操作"});
const sourceRows=computed(()=>choices.value.map(rows=>({...rows[0],rows})));
const lineKeys=new WeakMap<Line,string>();
function rowKey(row:Line) {
  if(!lineKeys.has(row)) lineKeys.set(row,clientUuid());
  return lineKeys.get(row)!;
}
let initialized=false;
let saveKey="",saveId="";
function difference(row:Line) {
  if(/^0+(\.0+)?$/.test(row.qty)) return "-"+quantity(row.due??"0");
  return receiptDifference(row.due??"",row.qty).difference??"—";
}
function reset() {
  editing.value=changed.value=false;
  lease.value=undefined;
  saveId=saveKey="";
  tickets.value=[];
}
async function defaults(mode:Kind) {
  const data=await api.request<{today:string;maker:string}>(base+"defaults/"+mode);
  dateFloor.value=can("document.date.backdate")?"":data.today;
  return data;
}
async function create(mode:Kind,rows?:Source[]) {
  const {today,maker}=await defaults(mode);
  if(mode==="OUT") options.value=(await api.options()).warehouses;
  const first=rows?.[0];
  reset();
  kind.value=mode;
  editing.value=true;
  bill.value={sourceId:first?.sourceId??"",targetId:first?.targetId??"",source:first?.source??"",
    destination:first?.destination??"",sourceNo:first?.sourceNo,dispatchId:first?.dispatchId,
    status:"DRAFT",maker,billDate:today,remark:"",printCount:0,
    lines:rows?.map(r=>({...r,qty:quantity(r.due),remark:""}))??(mode==="IN"?[]:[blank()])};
  changed.value=!!rows;
}
async function showList() {
  const rows=await api.request<Bill[]>(base+"bills/"+home+"?keyword="+encodeURIComponent(search.value));
  reset();
  kind.value=home;
  bill.value=undefined;
  list.value=rows;
}
async function open(id:string) {
  const data=await api.request<Bill>(base+"bills/"+kind.value+"?id="+id);
  reset();
  data.lines.forEach(row=>row.qty=quantity(row.qty));
  bill.value=data;
}
watch(()=>props.active,on=>{
  if(!props.entryId) return;
  if(!on) { picking.value=false; return; }
  if(editing.value || busy.value) return;
  void run(async()=>{
    if(!initialized && !props.entryId?.endsWith("-list") && writable.value) await create(home);
    else if(bill.value?.id) await open(bill.value.id);
    else await showList();
    initialized=true;
  });
},{immediate:true});

function command(action:string,extra:object={},requestId=clientUuid()) {
  const b=bill.value!;
  return api.request<{id:string;billNo:string}>(base+"bills/"+kind.value+"/"+action,{
    requestId,id:b.id,expectedVersion:b.version,targetId:b.targetId,dispatchId:b.dispatchId,lease:lease.value,...extra
  });
}
function mark() { if(editing.value) changed.value=true; }
function abandon() { return !changed.value || window.confirm("放弃尚未保存的调拨明细？"); }
function exit() {
  if(!abandon()) return;
  void run(async()=>{
    if(lease.value) await command("RELEASE");
    reset();
    bill.value=undefined;
    await showList();
  });
}
async function edit() {
  await defaults(kind.value);
  if(!incoming.value) options.value=(await api.options()).warehouses;
  const key=clientUuid();
  await command("LOCK",{lease:key});
  lease.value=key;
  editing.value=true;
  await availability();
}
async function save() {
  const b=bill.value!;
  if(!incoming.value) await availability();
  const invalid=validate(b,kind.value);
  if(invalid) throw new Error(invalid);
  const fields=saveFields(b);
  const key=JSON.stringify([fields,b.targetId,b.dispatchId]);
  if(key!==saveKey){saveId=clientUuid();saveKey=key;}
  const result=await command("SAVE",fields,saveId);
  reset();
  bill.value=undefined;
  await open(result.id);
}
async function mutate(action:string) {
  const description=action==="DELETE_DRAFT"?"删除草稿":action==="AUDIT"?"审核并记账":"反审核并冲回库存";
  if(!window.confirm("确认"+description+"（"+bill.value!.billNo+"）？")) return;
  const result=await command(action);
  if(action==="DELETE_DRAFT") { bill.value=undefined; await showList(); }
  else await open(result.id);
}
async function selectSource(push=false) {
  if(!abandon()) return;
  const rows=await api.request<Source[]>(base+"sources"+(push?"?dispatch="+bill.value!.id:""));
  groups.value=groupSources(rows);
  if(!groups.value.length) throw new Error("当前没有可接收的在途明细");
  if(push) await create("IN",groups.value[0]);
  else {filter.value="";picking.value=true;}
}
async function choose(rows:Source[]) {
  await create("IN",rows);
  picking.value=false;
}
const lookup=(word:string,signal:AbortSignal)=>api.options(word,signal).then(data=>data.products);
function material(line:Line,item?:Material & {unit?:string}) {
  Object.assign(line,{productId:item?.id??"",code:item?.code??"",name:item?.name??"",spec:item?.spec,unit:item?.unit});
  mark();
  void refreshAvailability();
}
let serial=0;
async function availability() {
  const sequence=++serial;
  const b=bill.value;
  if(incoming.value || !b) return;
  b.lines.forEach(l=>l.available=undefined);
  const ids=Array.from(new Set(b.lines.map(l=>l.productId).filter(Boolean)));
  if(!b.sourceId || !ids.length) return;
  const data=await api.request<{id:string;available:string}[]>(base+"available/"+b.sourceId,ids);
  if(sequence!==serial || b!==bill.value) return;
  const byProduct=new Map(data.map(x=>[x.id,x.available]));
  b.lines.forEach(l=>l.available=l.productId?(byProduct.get(l.productId)??"0"):undefined);
}
async function refreshAvailability() {
  try { await availability(); }
  catch { if(current()) error.value="未读取到当前可用量，请刷新"; }
}
function sourceChanged() {
  const b=bill.value!;
  if(b.targetId===b.sourceId) b.targetId="";
  void refreshAvailability();
}
async function print() {
  const b=bill.value!;
  if(!incoming.value && permitted("audit")) {
    const manifest=await api.manifest(b.id!);
    if(manifest.some(r=>r.state==="DISPATCHED_IN_TRANSIT" && !r.ticket))
      throw new Error("存在已失效跟车码，请在跨厂在途调拨与差异中换票");
    tickets.value=manifest.filter(r=>r.ticket);
  }
  await command("PRINT");
  if(!current() || !props.active) return;
  const updated=await api.request<Bill>(base+"bills/"+kind.value+"?id="+b.id);
  if(updated.version!==b.version) throw new Error("单据状态已变化，请刷新");
  b.printCount=updated.printCount;
  printing.value=true;
  await nextTick();
  try { if(current() && props.active) window.print(); }
  finally { printing.value=false; tickets.value=[]; }
}
</script>

<template>
  <TransitLedger v-if="!entryId" :active="active" @dirty="value=>emit('dirty',value)" />
  <section v-else class="transfer-desk">
    <p v-if="error" role="alert">{{ error }}</p>
    <fieldset v-if="!blocked" :disabled="busy">
      <header>
        <h2>{{ title }}{{ bill ? "" : "列表" }}</h2>
        <b v-if="bill">{{ bill.id ? stage(bill) : "新增" }}</b>
        <template v-if="!bill">
          <button v-if="writable" class="primary" @click="run(()=>create(home))">新增</button>
          <form @submit.prevent="run(showList)">
            <input v-model="search" placeholder="单号、仓库、制单人员或备注" aria-label="查询条件">
            <button>查询</button>
          </form>
        </template>
        <template v-else>
          <button v-if="incoming && !bill.id" class="primary" @click="run(()=>selectSource())">选源单</button>
          <button v-if="editing" class="primary-action" @click="run(save)">保存</button>
          <template v-else-if="bill.status==='DRAFT'">
            <button v-if="writable" @click="run(edit)">编辑</button>
            <button v-if="incoming || permitted('audit')" class="primary" @click="run(()=>mutate('AUDIT'))">审核</button>
            <button v-if="permitted('delete')" class="danger" @click="run(()=>mutate('DELETE_DRAFT'))">删除</button>
          </template>
          <template v-else>
            <button v-if="!incoming && can('inventory.transfer.receive') && bill.progress!=='已收齐 / 已关闭'"
              class="primary" @click="run(()=>selectSource(true))">下推调拨入库单</button>
            <button v-if="permitted('reverse')" @click="run(()=>mutate('REVERSE_AUDIT'))">反审核</button>
            <button @click="run(print)">打印{{ !incoming && permitted("audit") ? " / 跟车联" : "" }}</button>
          </template>
          <button v-if="!editing" @click="run(()=>open(bill!.id!))">刷新</button>
          <button v-if="editing && !incoming" @click="run(availability)">刷新可用量</button>
          <button @click="exit">{{ editing && bill.id ? "取消编辑" : "返回列表" }}</button>
        </template>
      </header>
      <template v-if="bill">
        <div class="fields" @input="mark" @change="mark">
          <label>单据编号<input readonly :value="bill.billNo || '保存后自动生成'"></label>
          <label>单据日期<input v-model="bill.billDate" type="date" :min="dateFloor" :disabled="!editing"></label>
          <label v-if="incoming">源调拨出库单号<input readonly :value="bill.sourceNo" placeholder="请选源单"></label>
          <label>调出仓库
            <select v-if="editing && !incoming" v-model="bill.sourceId" @change="sourceChanged">
              <option value="">请选择</option><option v-for="w in options" :key="w.id" :value="w.id">{{ w.name }}</option>
            </select>
            <input v-else readonly :value="bill.source">
          </label>
          <label>调入仓库
            <select v-if="editing && !incoming" v-model="bill.targetId">
              <option value="">请选择</option><option v-for="w in options" :key="w.id" :disabled="w.id===bill.sourceId" :value="w.id">{{ w.name }}</option>
            </select>
            <input v-else readonly :value="bill.destination">
          </label>
          <label>制单人员<input readonly :value="bill.maker"></label>
          <label>打印次数<input readonly :value="bill.printCount"></label>
          <label>备注<input v-model="bill.remark" maxlength="1000" :readonly="!editing"></label>
        </div>
        <p v-if="editing && incoming && bill.lines.length">本次未到的行可填 0，剩余数量可分批收货或办理差异核销。</p>
        <div class="grid">
          <TableCore kind="entry" :key="kind+String(editing)" :test-id="'transfer-lines-'+kind" :columns="lineColumns"
            :rows="bill.lines" :row-key="rowKey" fill-column="remark" :show-tools="false">
            <template #cell="{row:l,column:{key},rowIndex:index}">
              <template v-if="key==='index'">{{ index+1 }}</template>
              <SingleMaterialPicker v-else-if="key==='code' && editing && !incoming" :search="lookup"
                :disabled="busy || blocked || !visible || !props.active"
                :selected="l.productId?{...l,id:l.productId}:undefined" @select="item=>material(l,item)" @clear="material(l)" />
              <template v-else-if="key==='available' || key==='due'">{{ quantity(l[key]??"—") }}</template>
              <input v-else-if="key==='qty' && editing" v-model.trim="l.qty" class="numeric" @input="mark" inputmode="decimal" aria-label="数量">
              <template v-else-if="key==='difference'">{{ difference(l) }}</template>
              <input v-else-if="key==='remark' && editing" v-model="l.remark" @input="mark" maxlength="1000" aria-label="分录备注">
              <button v-else-if="key==='tools'" class="danger" @click="bill.lines.splice(index,1);mark()">移除</button>
              <template v-else>{{ l[key] }}</template>
            </template>
          </TableCore>
          <p v-if="!bill.lines.length">{{ incoming?"请选择在途的调拨出库单":"请添加调拨明细" }}</p>
        </div>
        <button v-if="editing && !incoming" :disabled="bill.lines.length>=500" @click="bill.lines.push(blank());mark()">添加明细</button>
      </template>
      <div v-else class="grid">
        <TableCore :test-id="'transfer-bills-'+kind" :columns="listColumns" :rows="listRows" :row-key="row=>row.id" fill-column="remark">
          <template #cell="{row,column}">
            <button v-if="column.key==='billNo'" class="link" @click="run(()=>open(row.id))">{{ row.billNo }}</button>
            <template v-else>{{ row[column.key] }}</template>
          </template>
        </TableCore>
      </div>
    </fieldset>
    <dialog ref="sourceDialog" aria-label="选源单" @cancel.prevent>
      <ModalClose :disabled="busy" @close="picking=false" />
      <header><h2>选择调拨出库单</h2><input v-model="filter" placeholder="单号、仓库、物料"></header>
      <p v-if="error" role="alert">{{error}}</p>
      <TableCore test-id="transfer-source" :columns="sourceColumns" :min-width="690" :show-tools="false"
        :rows="sourceRows" :row-key="row=>row.lineId" fill-column="name">
        <template #cell="{row,column}">
          <button v-if="column.key==='tools'" class="primary" :disabled="busy" @click="run(()=>choose(row.rows))">选入</button>
          <template v-else-if="column.key==='name'">{{row.name}} 等 {{row.rows.length}} 行</template>
          <template v-else>{{row[column.key]}}</template>
        </template>
      </TableCore>
    </dialog>
    <Teleport to="body">
      <article v-if="printing && bill" class="transfer-print">
        <h1>{{ title }}</h1>
        <p>单据编号　{{ bill.billNo }}　　单据日期　{{ bill.billDate }}　　打印次数　{{ bill.printCount }}</p>
        <p v-if="incoming">源调拨出库单号　{{ bill.sourceNo }}</p>
        <p>调出仓库　{{ bill.source }}　　调入仓库　{{ bill.destination }}　　制单人员　{{ bill.maker }}</p>
        <p>备注　{{ bill.remark }}</p>
        <div class="paper" :class="{receipt:incoming}">
          <b v-for="col in lineColumns.filter(c=>c.key!=='available')" :key="col.key">{{col.title}}</b>
        </div>
        <div v-for="(l,index) in bill.lines" :key="index" class="paper" :class="{receipt:incoming}">
          <span>{{index+1}}</span><span>{{l.code}}</span><span>{{l.name}}</span><span>{{l.spec}}</span><span>{{l.unit}}</span>
          <span v-if="incoming">{{quantity(l.due!)}}</span><span>{{l.qty}}</span><span v-if="incoming">{{difference(l)}}</span><span>{{l.remark}}</span>
        </div>
        <p>发货人　____________　　收货人　____________　　日期　____________</p>
        <TransitTicket v-for="ticket in tickets" :key="ticket.lineId" :line="ticket" status="在途" />
      </article>
    </Teleport>
  </section>
</template>

<style scoped>
.transfer-desk {height:100%;overflow:auto;padding:16px;background:#f4f7fb;color:#203751;font:14px/1.5 system-ui}
fieldset,dialog {border:1px solid #cedbea;background:white;color:#203751;min-width:0;margin:0;padding:18px;border-radius:8px}
dialog {margin:auto;width:min(820px,90vw);max-height:80vh;overflow:auto}
dialog::backdrop {background:#15284466}
header,form {display:flex;align-items:center;gap:9px;flex-wrap:wrap}
header {padding-bottom:14px;border-bottom:1px solid #dbe4ee}
h2 {margin:0 10px 0 0;font-size:19px}
header b {margin-right:auto;color:#184e8a}
button:not(.modal-close),input,select {font:inherit;border:1px solid #aabdd0;color:#153654;background:white;border-radius:4px;min-height:34px;padding:5px 10px}
button {cursor:pointer;white-space:nowrap}
.primary-action,.primary-action:enabled:hover {background:#0855ae;color:white;border-color:#0855ae}
button:hover,.primary {background:#e0efff;color:#114e89;border-color:#86b9ee}
.danger,[role=alert] {color:#962a22}
.link {color:#154e96;border:0;background:transparent;text-decoration:underline}
input,select {width:100%;min-width:0;box-sizing:border-box}
input:read-only,select:disabled,input:disabled {background:#f5f8fb;color:#324a64;opacity:1}
input::placeholder {color:#52667e}
form input,header>input {width:248px}
.fields {display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:12px 20px;padding-top:16px}
label {display:grid;grid-template-columns:max-content 1fr;align-items:center;gap:10px}
.grid {overflow:auto;margin:16px 0;min-height:270px}
.transfer-desk :deep(.table-core-frame) {height:clamp(290px,48vh,620px)}
.grid :deep(td) {padding:4px 6px}
.grid :deep(.single-material small) {display:none}
.numeric {text-align:right;font-variant-numeric:tabular-nums}
.transfer-print {display:none}
@media print {
  @page {size:A4 portrait;margin:13mm}
  :global(body:has(.transfer-print)>:not(.transfer-print)) {display:none!important}
  :global(body:has(.transfer-print)) {overflow:visible!important;height:auto!important}
  .transfer-print {display:block;color:black;font:10pt/1.5 sans-serif;overflow-wrap:anywhere}
  h1 {text-align:center;font-size:18pt}
  .paper {display:grid;grid-template-columns:6% 17% 18% 18% 8% 13% 20%;break-inside:avoid}
  .paper.receipt {grid-template-columns:6% 13% 13% 12% 7% 11% 11% 11% 16%}
  .paper>* {border:1px solid #333;padding:4px}
}
</style>
