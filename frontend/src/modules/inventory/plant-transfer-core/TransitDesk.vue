<script setup lang="ts">
import SingleMaterialPicker from "../../../shared/ui-constitution/SingleMaterialPicker.vue";
import FeedbackToast from "../../../components/FeedbackToast.vue";
import { computed, ref, watch } from "vue";
import TableCore from "../../../components/table/TableCore.vue";
import { clientUuid } from "../../../services/clientUuid";
import { qrMatrix } from "../../print/printQr";
import { receiptDifference } from "./plantTransferModel";
import { useTransfer, useTransferDialog, useTransferDirty } from "./useTransfer";
import { quantity, ScopeConflict, type Options, type Shipment, type Variance, type Leg } from "./transferApi";

const props=defineProps<{active:boolean}>();
const {attempt,api,run,current,can,error,blocked,busy}=useTransfer();
const send=can("inventory.stock_transfer.audit"), manage=can("inventory.transfer.variance.manage");
const records=ref<Shipment[]>([]), cases=ref<Variance[]>([]), manifest=ref<Shipment[]>([]);
const choices=ref<Options>({products:[],warehouses:[]});
const bill=ref(""),message=ref(""),dialog=ref<HTMLDialogElement>();
const action=ref(""), selected=ref<Shipment>(), resolution=ref<Variance>();
const kind=ref("RETURN"),amount=ref(""),reason=ref(""),returned=ref(false);
const blank=():Leg=>({productId:"",sourceId:"",targetId:"",qty:""});
const legs=ref<Leg[]>([blank()]);
const emit=defineEmits<{dirty:[value:boolean]}>();
const visible=useTransferDialog(dialog,()=>{if(!busy.value) close();});
useTransferDirty(()=>!blocked.value && (legs.value.some(line=>Object.values(line).some(Boolean)) ||
  (visible.value && action.value==="差异核销" && (kind.value!=="RETURN" || !!reason.value ||
    amount.value!==quantity(resolution.value?.variancePending??"")))),emit);
let draftKey="", draftId="";
const labels:Record<string,string>={DRAFT:"草稿",DISPATCHED_IN_TRANSIT:"在途",CANCELLED:"已撤销",RECEIVED:"已签收",RECEIVED_WITH_VARIANCE:"差异签收"};
// Leave room for the permanent collaboration sidebar. TableCore gives surplus space to the fill column.
const widths:Record<string,number>={billNo:150,dispatchQty:95,receivedQty:95};
const columns=(extra:Record<string,string>,toolsWidth:number)=>Object.entries({billNo:"发运单号",material:"物料编码",source:"源仓",destination:"目标仓",dispatchQty:"实发",receivedQty:"实收",...extra,tools:"操作"})
  .map(([key,title])=>({key,title,width:key==="tools"?toolsWidth:(widths[key]??126),visible:true,filterable:key!=="tools"}));
const shipmentCols=columns({name:"物料名称",stage:"流转状态"},278);
const caseCols=columns({shortage:"短少",variancePending:"待核数量",lost:"已核损"},155);
const shipments=computed(()=>records.value.map(r=>({...r,stage:r.expired?"票据过期":labels[r.state]})));
const actions=["审核发运","作废草稿","撤销发运","换发跟车票"];
const inFlight="DISPATCHED_IN_TRANSIT";
async function load() {
  const [a,b]=await Promise.all([send?api.dispatches(bill.value):[],manage?api.variances():[]]);
  if(current()){ records.value=a; cases.value=b; }
}
watch(()=>props.active,on=>{ if(on) void run(load); },{immediate:true});
const keys=new WeakMap<Leg,number>();
let serial=0;
function legKey(leg:Leg) {
  if (!keys.has(leg)) keys.set(leg,++serial);
  return keys.get(leg)!;
}
async function searchProducts(word:string,signal:AbortSignal) {
  try {
    const data=await api.options(word,signal);
    return current() && visible.value ? data.products : [];
  } catch (cause) {
    if (current() && cause instanceof ScopeConflict) {
      blocked.value=true;
      error.value=cause.message;
    }
    throw cause;
  }
}
async function lookup() {
  const data=await api.options();
  if(current()) {
    const existing=choices.value.products.filter(p=>legs.value.some(l=>l.productId===p.id)&&!data.products.some(x=>x.id===p.id));
    choices.value={...data,products:[...data.products,...existing]};
  }
}
function open(title:string,row?:Shipment) {
  void run(async()=>{
    message.value="";
    selected.value=row; action.value=title; returned.value=false;
    if(!row) { await lookup(); }
    if(row && (title==="跟车小票" || row.state==="DRAFT")) {
      const lines=await api.manifest(row.dispatchId);
      if(!current()) return;
      manifest.value=lines;
    }
    if(title==="差异核销" && row) {
      resolution.value=row as Variance; amount.value=quantity(resolution.value.variancePending);
      reason.value=""; kind.value="RETURN";
    }
    if(current()) visible.value=true;
  });
}
function close() {visible.value=false;action.value="";manifest.value=[];}
function submit() {
  void run(async()=>{
    const r=selected.value;
    let result=action.value+"成功";
    if(!r) {
      if(legs.value.some(l=>!l.productId || !l.sourceId || !l.targetId || l.sourceId===l.targetId || "error" in receiptDifference(l.qty,l.qty)))
        throw new Error("请逐行选择物料、不同的源仓与目标仓，发运量须为正数且最多四位小数");
      const key=JSON.stringify(legs.value);
      if(key!==draftKey){draftId=clientUuid();draftKey=key;}
      const draft=await api.draft(legs.value,draftId);
      if(!current()) return;
      result=draft.billNo+" 已保存，请核对单据后审核发运";
      draftKey=""; legs.value=[blank()];bill.value="";
    } else if(action.value==="差异核销" && resolution.value) {
      const check=receiptDifference(resolution.value.variancePending,amount.value);
      if("error" in check || (kind.value==="LOSS" && !reason.value.trim())) throw new Error("处理量须大于零且不超过待核数量，核损须填写原因");
      const saved=await api.resolve(resolution.value,kind.value,amount.value,reason.value.trim());
      result=saved.closed?"差异已全部核清，案件已关闭":"处理已入账，剩余差异待核";
    } else if(action.value===actions[0]) await api.dispatch(r.dispatchId);
    else if(action.value===actions[1]) await api.voidDraft(r.dispatchId);
    else if(action.value===actions[2] && returned.value) await api.cancel(r);
    else if(action.value===actions[3]) await api.reissue(r);
    else return;
    if(!current()) return;
    message.value=result; close(); await load();
  });
}
function printTickets(){window.print();}
const cells=(ticket:string)=>qrMatrix(ticket).flatMap((row,y)=>row.map((bit,x)=>bit?`M${x} ${y}h1v1h-1z`:"")).join("");
function display(row:Record<string,string>,key:string) {
  const value=row[key];
  return ["dispatchQty","receivedQty","shortage","variancePending","lost"].includes(key)?quantity(value):value;
}
</script>
<template>
  <section class="transit" aria-label="跨厂在途调拨与差异">
    <header>
      <button v-if="send" class="uc-btn" data-kind="create" :disabled="busy||blocked" @click="open('新建发运草稿')">+ 新建发运草稿</button>
      <button class="refresh" @click="run(load)" :disabled="busy||blocked">刷新</button>
    </header>
    <FeedbackToast v-if="!visible" :message="error || message" :attempt="attempt" :persistent="blocked" />
    <template v-if="!blocked">
      <section v-if="send" class="panel">
        <form @submit.prevent="run(load)"><h2>发运清单 <small>最近 {{records.length}} 行</small></h2>
          <input v-model.trim="bill" placeholder="完整发运单号" aria-label="发运单号" /><button :disabled="busy">查询</button>
        </form>
        <TableCore test-id="transfer-lines" fill-column="name" :columns="shipmentCols" :rows="shipments" :row-key="r=>r.lineId">
          <template #cell="{row,column}">
            <span v-if="column.key==='tools'" class="links">
              <button @click="open('跟车小票',row)" :disabled="busy">跟车小票</button>
              <template v-for="(name,i) in actions" :key="name">
                <button v-if="i<2?row.state==='DRAFT':row.state===inFlight && (i===2||row.expired)" :class="{destructive:i===1||i===2}" :disabled="busy" @click="open(name,row)">{{name}}</button>
              </template>
            </span>
            <strong v-else-if="column.key==='stage'" :class="[row.state,{warn:row.expired}]">{{row.stage}}</strong>
            <template v-else>{{display(row,column.key)}}</template>
          </template>
        </TableCore>
      </section>
      <section v-if="manage" class="panel variance">
        <h2>差异核销台 <small>待处理 {{cases.length}} 笔</small></h2>
        <TableCore test-id="transfer-cases" fill-column="tools" :columns="caseCols" :rows="cases" :row-key="r=>r.id">
          <template #cell="{row,column}">
            <span v-if="column.key==='tools'" class="links"><button :disabled="busy" @click="open('差异核销',row)">处理差异</button></span>
            <strong v-else-if="column.key==='variancePending'" class="warn">{{quantity(row.variancePending)}}</strong>
            <template v-else>{{display(row,column.key)}}</template>
          </template>
        </TableCore>
      </section>
    </template>
    <dialog ref="dialog" @cancel.prevent :aria-label="action">
      <ModalClose :disabled="busy" @close="close" />
      <h2>{{action}} {{selected?.billNo}}</h2>
      <FeedbackToast :message="error" :attempt="attempt" :persistent="blocked" />
      <fieldset v-if="!blocked" :disabled="busy">
        <template v-if="!selected">
          <h3>待保存明细 · {{ legs.length }} 行</h3>
          <div v-for="(l,i) in legs" :key="legKey(l)" class="leg">
            <b>{{ i+1 }}</b>
            <SingleMaterialPicker :selected="choices.products.find(p=>p.id===l.productId)" :disabled="busy || blocked || !visible || !props.active"
              :search="searchProducts" @clear="l.productId=''" @select="item=>{ l.productId=item.id; if(!choices.products.some(p=>p.id===item.id)) choices.products.push(item) }" />
            <label>源仓<select v-model="l.sourceId"><option value="">请选择</option><option v-for="o in choices.warehouses" :key="o.id" :value="o.id">{{o.name}}</option></select></label>
            <label>目标仓<select v-model="l.targetId"><option value="">请选择</option><option v-for="o in choices.warehouses" :key="o.id" :disabled="o.id===l.sourceId" :value="o.id">{{o.name}}</option></select></label>
            <label>发运量<input v-model="l.qty" inputmode="decimal"></label>
            <button v-if="legs.length>1" @click="legs.splice(i,1)">移除</button>
          </div>
          <button @click="legs.push(blank())">添加明细</button>
        </template>
        <template v-else-if="action==='差异核销' && resolution">
          <p>{{selected.material}} · {{selected.source}} → {{selected.destination}} · 待核 {{quantity(resolution.variancePending)}}</p>
          <div class="leg">
            <label>处理方式<select v-model="kind"><option value="RETURN">退回源仓</option><option v-if="can('inventory.transfer.receive')" value="SUPPLEMENT">补到目标仓</option><option value="LOSS">授权核损</option></select></label>
            <label>本次数量<input v-model="amount" inputmode="decimal"></label>
            <label>原因{{kind==='LOSS'?'（必填）':''}}<input v-model="reason"></label>
          </div>
          <p>全部核清后自动关案。核损将计入损失，不增加可用库存。</p>
        </template>
        <template v-else-if="action===actions[2]">
          <p>{{selected.material}} · {{selected.source}} ← {{selected.destination}} · {{quantity(selected.dispatchQty)}}</p>
          <label><input type="checkbox" v-model="returned"> 已核实实物全部归还源仓</label>
        </template>
        <p v-else-if="action===actions[3]">旧票将失效，请重新打印跟车小票。</p>
        <template v-else>
          <p v-if="selected.state==='DRAFT'">操作适用于整张调拨单，共 {{manifest.length}} 行。</p>
          <article v-for="line in manifest" :key="line.lineId">
            <b>{{line.billNo}} · {{line.material}}</b>
            <p>{{line.source}} → {{line.destination}} · {{quantity(line.dispatchQty)}} · {{labels[line.state]}}</p>
            <template v-if="line.ticket">
              <svg :viewBox="'-4 -4 '+(qrMatrix(line.ticket).length+8)+' '+(qrMatrix(line.ticket).length+8)" aria-label="跟车二维码" shape-rendering="crispEdges"><path :d="cells(line.ticket)"/></svg>
              <div>{{line.ticket}}</div>
            </template>
            <span v-else-if="line.state===inFlight">票据已过期，请换票</span>
          </article>
        </template>
      </fieldset>
      <footer><button :disabled="busy" @click="close">关闭</button>
        <button v-if="action==='跟车小票'" :disabled="!manifest.some(l=>l.ticket)||blocked" @click="printTickets">打印小票</button>
        <button v-else :class="action===actions[1] || action===actions[2] ? 'danger-action' : 'blue primary-action'" :disabled="busy||blocked||(action===actions[2]&&!returned)" @click="submit">{{selected?"确认"+action:"保存草稿"}}</button>
      </footer>
    </dialog>
  </section>
</template>
<style scoped>
.transit {height:100%;min-width:0;overflow:auto;background:#f2f6fc;padding:20px;color:#193452;font:15px/1.5 system-ui}
header,form,.leg,footer{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.transit header { justify-content:flex-end }
.transit > header > button.uc-btn[data-kind="create"] { margin-inline-start:0 }
.leg { padding:10px 0; border-bottom:1px solid #dce4ee }
h1,h2{margin:0 auto 0 0;font-size:22px}
h2{font-size:18px;padding:14px 0}
small{margin-left:14px;font-weight:400;color:#435b77;font-size:14px}
button,input,select{font:inherit;background:white;color:#144b86;border:1px solid #9eb7d5;border-radius:5px;padding:6px 12px;max-width:100%}
button{cursor:pointer;font-weight:600}
button:hover{background:#e7f2ff}
button.blue,button.blue:enabled:hover{background:#0855ae;color:white;border-color:#0855ae}
button:disabled{background:#e7edf4;color:#44546a;cursor:default}
.panel{margin:16px 0;background:white;border:1px solid #d7e2ef;border-radius:8px;padding:0 18px 18px;min-width:0}
.panel :deep(.table-core-frame){height:clamp(155px,30vh,430px)}
.panel :deep(td){padding:5px 10px;color:#193452;font-size:14px}
.links button{border:0;padding:3px 8px;color:#0756ab;font-size:14px}
.variance :deep(.table-core-frame){height:191px}
.panel :deep(.canvas-rows td){padding:0}
.links button.destructive,.links button.destructive:enabled:hover,strong.RECEIVED_WITH_VARIANCE{color:#a12412}
strong{color:#475569}
strong.DISPATCHED_IN_TRANSIT{color:#0756ab}
strong.RECEIVED{color:#11603b}
strong.warn,.warn{color:#a12412}
dialog{border:none;color:inherit;border-radius:10px;padding:16px 24px;max-width:94vw;max-height:85vh}
dialog::backdrop{background:#112c4859}
fieldset{border:0;padding:0;margin:0;min-width:0}
.leg{align-items:end;margin:16px 0}
.leg input,.leg select{display:block;width:170px}
.leg label:first-child select{width:255px}
footer{justify-content:flex-end;margin-top:18px}
article{border-top:1px dashed #94aac1;padding:14px 0;break-inside:avoid;overflow-wrap:anywhere}
svg{width:175px;display:block;fill:black;background:white}
@media print{
  :global(body:has(.transit dialog[open]) #app){visibility:hidden}
  dialog[open]{visibility:visible;position:absolute;inset:0;margin:0;max-height:none;overflow:visible}
  dialog::backdrop,footer{display:none}
}
input::placeholder { color:#4b5c70; opacity:1; }
</style>
