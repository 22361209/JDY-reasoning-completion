<script setup lang="ts">
import { triggerBrowserPrint, formatOutputFilename } from "../../../services/outputPipeline.ts"
import { permissionReason } from "../../../shared/standards/permissions/permissionReason.ts"
import { PERMISSIONS } from "../../../shared/standards/permissions/permissionCatalog.generated.ts"
import StatusBadge from "../../../components/ui/StatusBadge.vue"
import StatusStamp from "../../../components/ui/StatusStamp.vue"
import { appFeedback } from "../../../components/ui/useAppFeedback.ts";
import FeedbackToast from "../../../components/FeedbackToast.vue"
import AppSearchTagInput from "../../../components/ui/AppSearchTagInput.vue"
import AppSearchEmpty from "../../../components/ui/AppSearchEmpty.vue"
import { matchesTerms, searchParams } from "../../../components/ui/searchTerms.ts"
import ActionBar from "../../../components/ActionBar.vue"
import { defineAction } from "../../../components/actions/actionRegistry"
import { printGuidance } from "./printGuidance";
import { routingAccess } from "../../production/routing/routingApi";
import { printChain,groupGuidance,type Guidance } from "../../production/routing/routingModel";
import RoutingGuide from "../../production/routing/RoutingGuide.vue";
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import { useSessionStore } from "../../../stores/session";
import { clientUuid } from "../../../services/clientUuid";
import type { Material } from "../../../shared/ui-constitution/materialPickerModel";
import SingleMaterialPicker from "../../../shared/ui-constitution/SingleMaterialPicker.vue";
import BillDate from "../../../components/BillDate.vue";
import { normalizeDateInput } from "../../../components/billCalendar";
import { backdateMessage, dateAllowed } from "../../../app/documentHeader";
import TableCore, {type TableCoreColumn} from "../../../components/table/TableCore.vue";
import TransitLedger from "./TransitLedger.vue";
import TransitTicket from "./TransitTicket.vue";
import { ScopeConflict, TransferError, quantity, type Option, type Shipment } from "./transferApi";
import { useTransfer, useTransferDialog, useTransferDirty } from "./useTransfer";
import { blank, groupSources, saveFields, validate, type Kind, type Source, type Bill, type Line } from "./transferBillModel";
import { receiptDifference } from "./plantTransferModel";

const searchBox = ref<InstanceType<typeof AppSearchTagInput>>()
const props=defineProps<{active:boolean;entryId?:string}>();
const emit=defineEmits<{dirty:[value:boolean];tabTitle:[value:string]}>();
const account=useSessionStore().accountSetId.value;
onBeforeUnmount(()=>{
  if(lease.value && sameSession() && bill.value?.id && !writing.value) {
    // The normal request signal is aborted at unmount. Release on a separate account-bound request.
    const b=bill.value;
    void fetch(base+"bills/"+kind.value+"/RELEASE",{
      method:"POST",keepalive:true,headers:{"Content-Type":"application/json","X-Account-Set-Id":account},
      body:JSON.stringify({requestId:clientUuid(),id:b.id,expectedVersion:b.version,lease:lease.value,
        dispatchId:b.dispatchId,targetId:b.targetId})
    }).catch(()=>{ /* The server expires a disconnected lease. */ });
  }
});
const {api,can,current,sameSession,busy,error,blocked,run,read,writing,cancelRead}=useTransfer(false,()=>props.active);
const base="/api/inventory/in-transit/";
const home:Kind=props.entryId?.startsWith("transfer-in")?"IN":"OUT";
const kind=ref<Kind>(home);
const incoming=computed(()=>kind.value==="IN");
const title=computed(()=>incoming.value?"调拨入库单":"调拨出库单");
const transferRights = { create:PERMISSIONS.INVENTORY_STOCK_TRANSFER_CREATE, audit:PERMISSIONS.INVENTORY_STOCK_TRANSFER_AUDIT,
  reverse:PERMISSIONS.INVENTORY_STOCK_TRANSFER_REVERSE, delete:PERMISSIONS.INVENTORY_STOCK_TRANSFER_DELETE };
const permitted=(action:keyof typeof transferRights)=>can(transferRights[action]);
const writable=computed(()=>incoming.value?can(PERMISSIONS.INVENTORY_TRANSFER_RECEIVE):permitted("create"));
const bill=ref<Bill>();
watch(()=>[props.active,bill.value?.billNo,kind.value,!!bill.value,blocked.value],()=>{
  if(!props.active || !props.entryId) return;
  const fallback=(home==="IN"?"调拨入库单":"调拨出库单")+(props.entryId.endsWith("-list")?"列表":"");
  emit("tabTitle",!bill.value || blocked.value?fallback:title.value+(bill.value.billNo?" · "+bill.value.billNo:""));
},{immediate:true});
const list=ref<Bill[]>([]);
const search=ref<string[]>([]);
const options=ref<Option[]>([]);
const lease=ref<string>();
const editing=ref(false),changed=ref(false);
const tickets=ref<Shipment[]>([]);
const printing=ref(false);
const sourceDialog=ref<HTMLDialogElement>();
const picking=useTransferDialog(sourceDialog,closeSource);
function closeSource() { cancelRead(); picking.value=false; }
const groups=ref<Source[][]>([]);
const sourceSearch = ref<InstanceType<typeof AppSearchTagInput>>()
const sourceTerms = ref<string[]>([])
const choices = computed(() => groups.value.filter(rows => matchesTerms(sourceTerms.value,
  rows.flatMap(r => [r.sourceNo, r.source, r.destination, r.code, r.name]))))
const stage=(row:Bill)=>row.status==="DRAFT"?"草稿":"已审核";
const progress=(row:Bill)=>row.archived?"已反审留痕":!row.dispatchId && row.status==="AUDITED"?row.progress:"";
useTransferDirty(()=>!blocked.value && (writing.value || changed.value),emit);
const visible=computed(()=>editing.value && !picking.value);
const accountToday=ref("");
const originalDate=ref("");
const dateFloor=computed(()=>can(PERMISSIONS.DOCUMENT_DATE_BACKDATE)?"":accountToday.value);
function columns(labels:Record<string,string>,filterable=false):TableCoreColumn[] {
  const widths:Record<string,number>={index:48,code:editing.value&&!incoming.value?145:96,name:104,spec:108,
    unit:72,remark:incoming.value?150:128,tools:72,available:128,due:80,qty:incoming.value?105:88,difference:108,printCount:100,stage:105,maker:102};
  return Object.entries(labels).map(([key,title])=>({key,title,width:widths[key]??145,visible:true,
    filterable:filterable && key!=="tools",align:["available","due","qty","difference"].includes(key)?"right":"left"}));
}
// TableCore manages live dragging and saves each kind's manual widths in its scoped layout.
const lineColumns=computed(()=>columns({
  index:"序号",code:"物料编码",name:"物料名称",spec:"规格型号",unit:"单位",
  ...(incoming.value?{due:"应到数量",qty:"本次实收数量",difference:"差异数量",remark:"差异处理说明 / 备注"}:
    {available:"调出仓当前可用量",qty:"调拨数量",remark:"备注",...(editing.value?{tools:"操作"}:{})})
}).map(column=>({...column,resizeTestId:"transfer-"+kind.value+"-resize-"+column.key})));
const listColumns=computed(()=>columns({
  billNo:"单据编号",billDate:"单据日期",...(incoming.value?{sourceNo:"源调拨出库单号"}:{}),
  source:"调出仓库",destination:"调入仓库",maker:"制单人员",printCount:"打印次数",remark:"备注",stage:"状态"
},true));
const listRows=computed(()=>list.value.map(row=>({...row,stage:[stage(row),progress(row)].filter(Boolean).join(" · ")})));
const sourceColumns=columns({sourceNo:"源单号",source:"调出仓库",destination:"调入仓库",name:"未收齐物料",tools:"操作"});
const sourceRows=computed(()=>choices.value.map(rows=>({...rows[0],rows})));
const lineKeys=new WeakMap<Line,string>();
function rowKey(row:Line) {
  if(!lineKeys.has(row)) lineKeys.set(row,clientUuid());
  return lineKeys.get(row)!;
}
let initialized=false;
let stockReader:AbortController|undefined;
let saveKey="",saveId="";
function difference(row:Line) {
  if(/^0+(\.0+)?$/.test(row.qty)) return "-"+quantity(row.due??"0");
  return receiptDifference(row.due??"",row.qty).difference??"—";
}
function reset() {
  stockReader?.abort();
  editing.value=changed.value=false;
  originalDate.value="";
  lease.value=undefined;
  saveId=saveKey="";
  tickets.value=[];
}
function checkPage(signal?:AbortSignal) {
  signal?.throwIfAborted();
  if(!current()) throw new DOMException("已离开调拨页面","AbortError");
}
async function defaults(mode:Kind,signal?:AbortSignal) {
  const data=await api.read<{today:string;maker:string}>(base+"defaults/"+mode,signal);
  checkPage(signal);
  accountToday.value=data.today;
  return data;
}
async function create(mode:Kind,signal:AbortSignal,rows?:Source[]) {
  const {today,maker}=await defaults(mode,signal);
  const warehouses=mode==="OUT"?(await api.options("",signal)).warehouses:[];
  checkPage(signal);
  options.value=warehouses;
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
async function showList(signal?:AbortSignal) {
  const rows=await api.read<Bill[]>(base+"bills/"+home+"?"+searchParams(search.value,"keyword"),signal);
  checkPage(signal);
  reset();
  kind.value=home;
  bill.value=undefined;
  list.value=rows;
}
async function open(id:string,signal?:AbortSignal) {
  const data=await api.read<Bill>(base+"bills/"+kind.value+"?id="+id,signal);
  checkPage(signal);
  reset();
  data.lines.forEach(row=>row.qty=quantity(row.qty));
  originalDate.value=data.billDate;
  bill.value=data;
}
watch(()=>props.active,on=>{
  if(!props.entryId) return;
  if(!on) { closeSource(); stockReader?.abort(); printing.value=false; tickets.value=[]; return; }
  if(editing.value) { if(!incoming.value) void refreshAvailability(); return; }
  void read(async signal=>{
    if(!initialized && !props.entryId?.endsWith("-list") && writable.value) await create(home,signal);
    else if(bill.value?.id) await open(bill.value.id,signal);
    else await showList(signal);
    checkPage(signal);
    initialized=true;
  });
},{immediate:true,flush:"sync"});

function command(action:string,extra:object={},requestId=clientUuid()) {
  const b=bill.value!;
  return api.request<{id:string;billNo:string}>(base+"bills/"+kind.value+"/"+action,{
    requestId,id:b.id,expectedVersion:b.version,targetId:b.targetId,dispatchId:b.dispatchId,lease:lease.value,...extra
  });
}
function mark() { if(editing.value) changed.value=true; }
async function abandon() { return !changed.value || await appFeedback.confirm({ title: "确认操作", message: "放弃尚未保存的调拨明细？", danger: true }); }
async function exit() {
  if(changed.value && !await abandon()) return;
  if(lease.value && !await run(async()=>{
    try { await command("RELEASE"); }
    catch(e) {
      if(!(e instanceof TransferError) || e instanceof ScopeConflict || e.status!==409) throw e;
    }
  })) return;
  if(!current()) return;
  reset();
  bill.value=undefined;
  await read(showList);
}
async function edit() {
  if(!await read(async signal=>{
    await defaults(kind.value,signal);
    if(!incoming.value) {
      const data=await api.options("",signal);
      checkPage(signal);
      options.value=data.warehouses;
    }
  })) return;
  const key=clientUuid();
  if(!await run(()=>command("LOCK",{lease:key})) || !current()) return;
  lease.value=key;
  editing.value=true;
  await read(availability);
}
async function save(addAnother=false) {
  const b=bill.value!;
  const date=normalizeDateInput(b.billDate);
  if(!date) { error.value="请输入有效的单据日期，例如 2026-01-01"; return; }
  if(!dateAllowed(date,originalDate.value,dateFloor.value)) { error.value=backdateMessage; return; }
  b.billDate=date;
  if(!incoming.value && !await read(availability)) return;
  if(!current() || b!==bill.value) return;
  const invalid=validate(b,kind.value);
  if(invalid) { error.value=invalid; return; }
  const fields=saveFields(b);
  const key=JSON.stringify([fields,b.targetId,b.dispatchId]);
  if(key!==saveKey){saveId=clientUuid();saveKey=key;}
  let id="";
  if(!await run(async signal=>{
    const result=await command("SAVE",fields,saveId);
    checkPage(signal);
    id=result.id;
    reset();
    bill.value=undefined;
  })) return;
  await read(signal=>addAnother?create(kind.value,signal):open(id,signal));
}
async function mutate(action:string) {
  const description=action==="DELETE_DRAFT"?"删除草稿":action==="AUDIT"?"审核并记账":"反审核并冲回库存";
  const b=bill.value!;
  if(!await appFeedback.confirm({ title: "确认操作", danger: action!=="AUDIT", message: "确认"+description+"（"+b.billNo+"）？" })) return;
  if(!current() || b !== bill.value || busy.value) return;
  if(!await run(()=>command(action)) || !current() || b!==bill.value) return;
  if(action==="DELETE_DRAFT") { bill.value=undefined; await read(showList); }
  else await read(signal=>open(b.id!,signal));
}
async function selectSource(signal:AbortSignal,push=false) {
  if(changed.value && !await abandon()) return;
  const rows=await api.read<Source[]>(base+"sources"+(push?"?dispatch="+bill.value!.id:""),signal);
  checkPage(signal);
  groups.value=groupSources(rows);
  if(!groups.value.length) throw new Error("当前没有可接收的在途明细");
  if(push) await create("IN",signal,groups.value[0]);
  else {sourceTerms.value=[];picking.value=true;}
}
async function choose(rows:Source[],signal:AbortSignal) {
  await create("IN",signal,rows);
  checkPage(signal);
  picking.value=false;
}
async function lookup(word:string,signal:AbortSignal) {
  try { return (await api.options(word,signal)).products; }
  catch(e) {
    if(e instanceof ScopeConflict) { blocked.value=true; error.value=e.message; }
    throw e;
  }
}
function material(line:Line,item?:Material & {unit?:string}) {
  Object.assign(line,{productId:item?.id??"",code:item?.code??"",name:item?.name??"",spec:item?.spec,unit:item?.unit});
  mark();
  void refreshAvailability();
}
let serial=0;
async function availability(signal?:AbortSignal) {
  stockReader?.abort();
  const owner=stockReader=new AbortController();
  const sequence=++serial;
  const b=bill.value;
  if(incoming.value || !b) return;
  b.lines.forEach(l=>l.available=undefined);
  const ids=Array.from(new Set(b.lines.map(l=>l.productId).filter(Boolean)));
  if(!b.sourceId || !ids.length) return;
  const local=signal?AbortSignal.any([signal,owner.signal]):owner.signal;
  const data=await api.read<{id:string;available:string}[]>(base+"available/"+b.sourceId,local,ids);
  checkPage(local);
  if(sequence!==serial || b!==bill.value) return;
  const byProduct=new Map(data.map(x=>[x.id,x.available]));
  b.lines.forEach(l=>l.available=l.productId?(byProduct.get(l.productId)??"0"):undefined);
}
async function refreshAvailability() {
  try { await availability(); }
  catch(e) {
    if(e instanceof ScopeConflict) { blocked.value=true; error.value=e.message; return; }
    if(current() && !(e instanceof DOMException && e.name==="AbortError")) error.value="未读取到当前可用量，请刷新";
  }
}
function sourceChanged() {
  const b=bill.value!;
  if(b.targetId===b.sourceId) b.targetId="";
  void refreshAvailability();
}
const routing=routingAccess();
const printedSteps=ref<Guidance[][]>([]);
async function printBill() {
  const b=bill.value!;
  let printable:Shipment[]=[];
  printedSteps.value=[];
  if(routing.read.value && !await read(async signal=>{
    const steps=await printGuidance(routing,b.lines.map(l=>l.productId),signal);
    checkPage(signal);
    printedSteps.value=groupGuidance(steps);
  })) return;
  if(!incoming.value && permitted("audit") && !await read(async signal=>{
    const manifest=await api.manifest(b.id!,signal);
    checkPage(signal);
    if(manifest.some(r=>r.state==="DISPATCHED_IN_TRANSIT" && !r.ticket))
      throw new Error("存在已失效跟车码，请在跨厂在途调拨与差异中换票");
    printable=manifest.filter(r=>r.ticket);
  })) return;
  if(!current() || b!==bill.value || !await run(()=>command("PRINT"))) return;
  await read(async signal=>{
    const updated=await api.read<Bill>(base+"bills/"+kind.value+"?id="+b.id,signal);
    checkPage(signal);
    if(bill.value!==b || updated.version!==b.version) throw new Error("单据状态已变化，请刷新");
    b.printCount=updated.printCount;
    tickets.value=printable;
    printing.value=true;
    await nextTick();
    try { await triggerBrowserPrint({signal,
      current:()=>current() && !signal.aborted && b===bill.value,
      title:formatOutputFilename({title:title.value,billNo:b.billNo,ext:"pdf"})
    }); }
    finally { printing.value=false; tickets.value=[]; }
  });
}
</script>

<template>
  <TransitLedger v-if="!entryId" :active="active" @dirty="value=>emit('dirty',value)" />
  <section v-else class="transfer-desk">
    <FeedbackToast :message="error" tone="error" />
    <fieldset v-if="!blocked" :disabled="busy">
      <header>
        <h2>{{ title }}{{ bill ? "" : "列表" }}</h2>
        <div v-if="bill" class="status-group">
          <StatusStamp variant="dot" :status="bill.status" data-testid="document-status" />
          <StatusBadge v-if="progress(bill)" domain="inventory" :status="progress(bill)!" />
        </div>
        <template v-if="!bill">
          <form @submit.prevent="searchBox?.submit()">
            <AppSearchTagInput ref="searchBox" :disabled="busy" v-model="search" placeholder="单号、仓库、制单人员或备注" aria-label="查询条件" @query="read(showList)" />
          </form>
          <ActionBar desk :actions="[
            defineAction('create', { enabled: writable, title: writable ? undefined : permissionReason(incoming ? PERMISSIONS.INVENTORY_TRANSFER_RECEIVE : PERMISSIONS.INVENTORY_STOCK_TRANSFER_CREATE), run: () => read(signal=>create(home,signal)) }),
            defineAction('query', { run: () => searchBox?.submit() })
          ]" />
        </template>
        <template v-else>
          <span v-if="!editing && bill.archived">如需再次收货，请另建调拨入库单</span>
          <ActionBar desk :actions="[
            defineAction('save', { visible: editing, run: () => save() }),
            defineAction('saveNew', { visible: editing, run: () => save(true) }),
            defineAction('sourceSelect', { visible: incoming && !bill.id, run: () => read(selectSource) }),
            defineAction('edit', { visible: !editing && !bill.archived && bill.status==='DRAFT', enabled: writable, title: writable ? undefined : permissionReason(incoming ? PERMISSIONS.INVENTORY_TRANSFER_RECEIVE : PERMISSIONS.INVENTORY_STOCK_TRANSFER_CREATE), run: () => edit() }),
            defineAction('audit', { visible: !editing && !bill.archived && bill.status==='DRAFT', enabled: incoming || permitted('audit'), title: incoming || permitted('audit') ? undefined : permissionReason(PERMISSIONS.INVENTORY_STOCK_TRANSFER_AUDIT), run: () => mutate('AUDIT') }),
            defineAction('delete', { visible: !editing && !bill.archived && bill.status==='DRAFT' && permitted('delete'), run: () => mutate('DELETE_DRAFT') }),
            defineAction('reverse', { visible: !editing && !bill.archived && bill.status!=='DRAFT' && permitted('reverse'), run: () => mutate('REVERSE_AUDIT') }),
            defineAction('pushDown', { label: '下推调拨入库单', visible: !editing && !bill.archived && bill.status!=='DRAFT' && !incoming && can(PERMISSIONS.INVENTORY_TRANSFER_RECEIVE) && !bill.progress?.endsWith('已关闭') && bill.progress!=='差异待处理', run: () => read(signal=>selectSource(signal,true)) }),
            defineAction('print', { label: !incoming && permitted('audit') ? '打印 / 跟车联' : '打印', visible: !editing && !bill.archived && bill.status!=='DRAFT', run: () => printBill() }),
            defineAction('refresh', { visible: !editing, order: 130, run: () => read(signal=>open(bill!.id!,signal)) }),
            defineAction('refreshStock', { visible: editing && !incoming, run: () => read(availability) }),
            defineAction('renewLease', { visible: editing && !!lease, run: () => run(()=>command('LOCK')) }),
            defineAction('showList', { label: editing && bill.id ? '取消编辑' : '返回列表', run: () => exit() })
          ]" />
        </template>
      </header>
      <template v-if="bill">
        <div class="fields" @input="mark" @change="mark">
          <label>单据编号<input readonly :value="bill.billNo || '保存后自动生成'"></label>
          <label>单据日期
            <BillDate v-model="bill.billDate" :readonly="!editing" :disabled="!props.active"
              :minimum="dateFloor" :original="originalDate" :today="accountToday" />
          </label>
          <label v-if="incoming" class="source-no">源调拨出库单号<input readonly :value="bill.sourceNo" placeholder="请选源单"></label>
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
          <label class="remark">备注<textarea v-model="bill.remark" rows="2" maxlength="1000" :readonly="!editing"></textarea></label>
        </div>
        <RoutingGuide @conflict="blocked=true;error='账套已切换，请刷新后再操作'" :active="active" :ids="bill.lines.map(l=>l.productId).filter(Boolean)"
          :place="options.find(w=>w.id===bill?.targetId)?.name || bill.destination" />
        <p v-if="editing && incoming && bill.lines.length">暂未到货填 0，保留在途。确认整行短少时勾选结案，剩余全部转差异处理。</p>
        <div class="grid">
          <TableCore kind="entry" :key="kind+String(editing)" :test-id="'transfer-lines-'+kind" :columns="lineColumns"
            :rows="bill.lines" :row-key="rowKey" fill-column="remark" :show-tools="false">
            <template #cell="{row:l,column:{key},rowIndex:index}">
              <template v-if="key==='index'">{{ index+1 }}</template>
              <SingleMaterialPicker v-else-if="key==='code' && editing && !incoming" show-trigger :search="lookup"
                :disabled="busy || blocked || !visible || !props.active"
                :selected="l.productId?{...l,id:l.productId}:undefined" @select="item=>material(l,item)" @clear="material(l)" />
              <template v-else-if="key==='available' || key==='due'">{{ quantity(l[key]??"—") }}</template>
              <input v-else-if="key==='qty' && editing" v-model.trim="l.qty" class="numeric" @input="l.confirmShortage=false;mark()" inputmode="decimal" aria-label="数量">
              <template v-else-if="key==='difference'">
                <label v-if="editing && /^0+(\.0{1,4})?$/.test(l.qty)">
                  <input type="checkbox" v-model="l.confirmShortage" @change="mark">确认短少结案
                </label>
                <template v-else>{{ difference(l) }}{{l.confirmShortage?"（已转差异）":""}}</template>
              </template>
              <input v-else-if="key==='remark' && editing" v-model="l.remark" @input="mark" maxlength="1000" aria-label="分录备注">
              <AppButton size="xs" variant="link" tone="danger" v-else-if="key==='tools'" @click="bill.lines.splice(index,1);mark()">移除</AppButton>
              <template v-else>{{ l[key] }}</template>
            </template>
          </TableCore>
          <p v-if="!bill.lines.length">{{ incoming?"请选择在途的调拨出库单":"请添加调拨明细" }}</p>
        </div>
        <button v-if="editing && !incoming" :disabled="bill.lines.length>=500" @click="bill.lines.push(blank());mark()">添加明细</button>
      </template>
      <div v-else class="grid">
        <AppSearchEmpty v-if="!busy && !error && !list.length" :terms="search" @clear="searchBox?.clear()" />
        <p v-if="list.length===500">当前显示最近 500 张匹配单据，请输入关键词缩小范围。</p>
        <TableCore :test-id="'transfer-bills-'+kind" :columns="listColumns" :rows="listRows" :row-key="row=>row.id" fill-column="remark">
          <template #cell="{row,column}">
            <AppButton size="xs" variant="link" v-if="column.key==='billNo'" @click="read(signal=>open(row.id,signal))">{{ row.billNo }}</AppButton>
            <template v-else-if="column.key==='stage'">
              <StatusBadge appearance="text" :status="row.status" />
              <StatusBadge v-if="progress(row)" appearance="text" domain="inventory" :status="progress(row)!" />
            </template>
            <template v-else>{{ row[column.key] }}</template>
          </template>
        </TableCore>
      </div>
    </fieldset>
    <dialog ref="sourceDialog" aria-label="选源单" @cancel.prevent>
      <ModalClose :disabled="writing" @close="closeSource" />
      <header><h2>选择调拨出库单</h2>
        <AppSearchTagInput ref="sourceSearch" v-model="sourceTerms" aria-label="搜索调拨出库单" placeholder="单号、仓库、物料" />
        <ActionBar desk :actions="[defineAction('query', { run: () => sourceSearch?.submit() })]" />
      </header>
      <AppSearchEmpty v-if="!busy && !error && !choices.length" :terms="sourceTerms" @clear="sourceSearch?.clear()">未找到可选出库单</AppSearchEmpty>

      <TableCore test-id="transfer-source" :columns="sourceColumns" :min-width="690" :show-tools="false"
        :rows="sourceRows" :row-key="row=>row.lineId" fill-column="name">
        <template #cell="{row,column}">
          <AppButton size="xs" variant="link" v-if="column.key==='tools'" :disabled="busy" @click="read(signal=>choose(row.rows,signal))">选入</AppButton>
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
          <span v-if="incoming">{{quantity(l.due!)}}</span><span>{{l.qty}}</span><span v-if="incoming">{{difference(l)}}</span><span>{{l.confirmShortage?"确认短少结案 ":""}}{{l.remark}}</span>
        </div>
        <p v-for="steps in routing.read.value ? printedSteps : []" :key="steps[0].productId">
          {{ steps[0].productCode }} · 收货后去向　{{ printChain(steps,bill.destination) }}
        </p>
        <p>发货人　____________　　收货人　____________　　日期　____________</p>
        <TransitTicket v-for="ticket in tickets" :key="ticket.lineId" :line="ticket" status="在途"
          :guidance="routing.read.value ? printChain(printedSteps.find(g=>g[0].productId===ticket.productId) || [],ticket.destination) : ''" />
      </article>
    </Teleport>
  </section>
</template>

<style scoped>
.transfer-desk {height:100%;overflow:auto;padding:16px;background:#f4f7fb;color:#203751;font:14px/1.5 system-ui}
fieldset,dialog {border:1px solid #cedbea;background:white;color:#203751;min-width:0;margin:0;padding:18px;border-radius:8px}
dialog {margin:auto;padding:12px 16px 16px;width:min(800px,90vw);max-height:80vh;overflow:auto}
dialog header {padding-bottom:9px}
dialog::backdrop {background:#15284466}
header,form {display:flex;align-items:center;gap:9px;flex-wrap:wrap}
header {padding-bottom:14px;border-bottom:1px solid #dbe4ee}
h2 {margin:0 10px 0 0;font-size:19px}
.status-group {display:flex;align-items:center;gap:8px;margin-right:auto}
button:where(:not(.modal-close,.app-button)),input,select,textarea {font:inherit;border:1px solid #657f9b;color:#153654;background:white;border-radius:4px;min-height:34px;padding:5px 10px}
button {cursor:pointer;white-space:nowrap}
button:not(.app-button):enabled:hover {background:#e0efff;color:#114e89;border-color:#51759c}
[role=alert] {color:var(--uc-danger)}
input,select,textarea {width:100%;min-width:0;box-sizing:border-box}
input[type=checkbox] {width:16px;min-height:16px}
input::placeholder {color:#52667e}
form input,header>input {width:248px}
.fields {display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px 14px;padding-top:16px}
.fields .bill-date {width:100%}
.fields :deep(.bill-date > input) {box-sizing:border-box;min-height:34px;padding:5px 10px;font:inherit;border:1px solid #657f9b;border-radius:4px;background:white;color:#153654}
.fields :deep(.bill-date-icon:disabled) {color:#51667b}
.source-no {grid-column:span 2}
.remark {grid-column:1 / -1}
.remark textarea {height:54px;min-height:54px;max-width:100%;resize:both;overflow:auto}
.transfer-desk {container-type:inline-size}
@container (max-width:840px) {
  .fields {grid-template-columns:repeat(2,minmax(0,1fr))}
}
label {display:grid;grid-template-columns:max-content 1fr;align-items:center;gap:10px}
.grid {overflow:auto;margin:16px 0;min-height:270px}
.transfer-desk :deep(.table-core-frame) {height:clamp(290px,48vh,620px)}
.transfer-desk dialog :deep(.table-core-frame) {height:240px}
.grid :deep(td) {padding:4px 6px}
.grid :deep(:is(th,td)) {box-sizing:border-box}
.grid :deep(.table-core-column-resizer) {cursor:col-resize;z-index:2;pointer-events:auto}
.grid :deep(.table-core-column-resizer::after) {width:1px}
.grid :deep(.single-material .uc-lookup),.grid :deep(.single-material input) {border-color:#657f9b}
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
