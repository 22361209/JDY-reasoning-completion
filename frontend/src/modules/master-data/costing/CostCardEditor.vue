<script setup lang="ts">
import StatusBadge from "../../../components/ui/StatusBadge.vue"
import AppEmpty from "../../../components/ui/AppEmpty.vue"
import { appFeedback } from "../../../components/ui/useAppFeedback.ts";
import ActionBar from "../../../components/ActionBar.vue"
import { defineAction } from "../../../components/actions/actionRegistry"
import FeedbackToast from "../../../components/FeedbackToast.vue"
import TableCore from "../../../components/table/TableCore.vue"
import { masterColumns } from "../masterGrid"
import "../masterGrid.css"
import EntryRowActions from "../../../components/EntryRowActions.vue";
import {computed,onMounted,reactive,toRefs,ref,watch,onBeforeUnmount} from "vue"
import {useCost} from "./costApi"
import GradeDialog from "./GradeDialog.vue"
import {emptyCard,resetNewCard,fields,geometry,shapes,kg,state,high,type Card,type Grade,type Quote,type Weights,type Pricing,type Offer} from "./model"
const props=defineProps<{product:string;code:string;name:string;spec?:string}>()
const emit=defineEmits<{dirty:[value:boolean];saved:[]}>()
const {rights,api,cancel}=useCost()
const grades=ref<Grade[]>([]),adding=ref(false)
const draft=reactive(emptyCard())
const {version,g,inner,p,w,q,offers,repair}=toRefs(draft)
const canEditPricing=computed(()=>rights.value.manage && (rights.value.geometry || version.value>=0))
const unchangedAttempt=ref(0)
const ready=ref(false),busy=ref(false),dirty=ref(false),error=ref("")
const grade=computed(()=>grades.value.find(x=>x.id===g.value.gradeId))
const labels:Record<string,string>={od:"外径",innerMm:"内径",t:"厚度",widthMm:"宽度",heightMm:"高度",lengthMm:"长度",pitchMm:"步距",pieces:"出件数",kerfMm:"锯口",lossPct:"损耗 %",lockedKg:"锁定毛重 kg",netKg:"净重 kg"}
function title(k:string){
  const key=k.replace(/Plus|Minus/,"")
  return (labels[key]||labels[key+"Mm"])+(k.endsWith("Plus")?" +":k.endsWith("Minus")?" −":"")
}
const form=computed(()=>geometry(g.value,inner.value))
const pricing=computed(()=>({...p.value,lockedPriceKg:p.value.lockedPriceKg||null,scrapPriceKg:p.value.scrapPriceKg||null}))
let generation=0
onBeforeUnmount(()=>generation++)
async function load(){
  const seq=++generation
  ready.value=false;error.value=""
  try{
    const available=await api<Grade[]>("grades/basic")
    if(seq!==generation)return
    grades.value=available
    const [card]=await api<Card[]>("lookup",{codes:[props.code],page:1})
    if(seq!==generation)return
    if(card){
      if(card.productId!==props.product)throw Error("物料已变更，请刷新")
      version.value=card.version
      g.value={...card.geometry,sheetMode:card.geometry.sheetMode||"A"}
      inner.value=!!g.value.innerMm
      w.value=card.weights;repair.value=card.needsRepair;p.value.basis=card.basis
      if(rights.value.prices){
        const list:Offer[]=[]
        for(let page=1;seq===generation;page++){
          const {target,suppliers}=await api<{target:{card:Card;pricing:Pricing;quote:Quote};suppliers:Offer[]}>("cards/"+props.product+"/comparison?page="+page)
          if(seq!==generation)return
          if(target.card.version!==card.version)throw Error("物料卡已变更，请刷新")
          p.value=target.pricing;q.value=target.quote;list.push(...suppliers)
          if(suppliers.length<50)break
        }
        offers.value=list
      }
    }else{
      resetNewCard(draft)
    }
    dirty.value=false;emit("dirty",false);ready.value=true
  }catch(e){
    if(seq!==generation || (e as Error).name==="AbortError")return
    error.value=(e as Error).message
  }
}
onMounted(load)
watch([form,pricing],(_,__,cleanup)=>{
  if(!ready.value || !(rights.value.geometry || canEditPricing.value))return
  cancel()
  unchangedAttempt.value=0
  dirty.value=true;emit("dirty",true);error.value="";w.value=null;q.value=null
  const seq=++generation
  const timer=setTimeout(async()=>{
    if(seq!==generation || !ready.value || busy.value)return
    try{
      const data={geometry:form.value}
      const incomplete=fields(g.value,inner.value).filter(k=>["od","innerMm","t","widthMm","heightMm","lengthMm","pitchMm","pieces"].includes(k)).some(k=>!g.value[k])
      if(g.value.shape==="MANUAL_FALLBACK"?!g.value.lockedKg:!g.value.gradeId || incomplete)return
      const result=await api<Weights>("weights/preview",{...data,basis:p.value.basis})
      if(seq!==generation)return
      w.value=result
      if(rights.value.prices && !p.value.operations.some(o=>!o.name || !o.rate)){
        const price=await api<Quote>("quotes/preview",{...data,pricing:pricing.value})
        if(seq===generation)q.value=price
      }
    }catch(e){if(seq===generation && (e as Error).name!=="AbortError")error.value=(e as Error).message}
  },420)
  cleanup(()=>clearTimeout(timer))
},{flush:"sync",deep:true})
async function save(){
  if(!ready.value || busy.value || !(rights.value.geometry || canEditPricing.value))return
  if(!dirty.value){unchangedAttempt.value++;return}
  const {geometry:edit,manage}=rights.value
  busy.value=true;generation++
  try{
    await api("cards/"+props.product+(edit&&manage?"":edit?"/geometry":"/pricing"),
      {expectedVersion:version.value,...(edit?{geometry:form.value}:{}),...(manage?{pricing:pricing.value}:{})},"PUT")
    dirty.value=false;emit("dirty",false);emit("saved")
    void load()
  }catch(e){if((e as Error).name!=="AbortError")error.value=(e as Error).message}
  finally{busy.value=false}
}
async function windowConfirm(){return await appFeedback.confirm({ title: "确认操作", message: "放弃未保存的修改？", danger: true })}
function added(x:Grade){grades.value.push(x);g.value.gradeId=x.id;adding.value=false}
function addOperation(index: number) {
  if (!canEditPricing.value || p.value.operations.length >= 100) return;
  p.value.operations.splice(index + 1, 0, {name:"", mode:"PIECE", rate:""});
}
const offerColumns = masterColumns(["partnerName","供应商",192], ["includedPrice","含税现价",122,"right"],
  ["excludedPrice","未税现价",122,"right"], ["difference","含税价差",122,"right"], ["rate","超标率",100,"right"], ["status","状态",108])
const offerRows = computed(() => offers.value.map(o => ({...o, rate:o.percent==null ? "—" : o.percent+"%"})))
defineExpose({busy})
</script>
<template>
<div class="cost editor query-page">
<FeedbackToast v-if="unchangedAttempt" message="当前没有需要保存的修改" :attempt="unchangedAttempt"/>
<div class="cost-bar pinned">
<slot name="navigation" />
<details class="cost-identity"><summary>{{code}} · {{name}} · {{spec}}</summary><strong>{{name}}</strong> {{spec}}</details>
<span class="end">{{dirty?"未保存":version<0?"未建卡":"已保存"}}</span>
  <ActionBar desk :actions="[
    defineAction('save', { label: rights.manage ? '保存核价卡' : '保存算重', visible: rights.geometry || canEditPricing, enabled: ready && !busy, run: () => save() }),
    defineAction('refresh', { enabled: !busy, run: async () => (!dirty || await windowConfirm()) && load() })
  ]" />
</div>
<div v-if="repair || error" role="alert"><span v-if="repair" class="error">算重参数异常，请修复</span><span v-if="error" class="error">{{error}}</span></div>
<div v-if="ready" class="card-body" :inert="busy">
<div class="cost-box">
  <div class="cost-bar"><strong>参数算重</strong><small>mm · kg/件</small>
    <select v-model="g.shape" aria-label="形态" :disabled="!rights.geometry"><option v-for="(text,id) in shapes" :key="id" :value="id">{{text}}</option></select>
    <select v-model="g.gradeId" aria-label="牌号" :disabled="!rights.geometry"><option value="">选择牌号</option><option v-for="x in grades" :key="x.id" :value="x.id">{{x.code}} · {{x.name}}</option></select>
    <button v-if="rights.geometry" @click="adding=true">＋ 牌号</button><span v-if="grade">密度 {{grade.density}} g/cm³</span>
    <input v-model.trim="g.stateCode" aria-label="工艺状态" placeholder="工艺状态" :disabled="!rights.geometry">
    <select v-if="g.shape==='ROUND_TUBE'" v-model="inner" :disabled="!rights.geometry" aria-label="尺寸口径"><option :value="false">按壁厚</option><option :value="true">按内径</option></select>
    <select v-if="g.shape==='SHEET_STAMPING'" v-model="g.sheetMode" :disabled="!rights.geometry" aria-label="下料方式"><option value="A">A · 整板 ÷ 支数</option><option value="B">B · 料带步距</option></select>
  </div>
  <div class="fields"><label v-for="k in fields(g,inner)" :key="k">{{title(k)}}<input v-model.trim="g[k]" inputmode="decimal" :disabled="!rights.geometry"></label></div>
  <div class="metrics"><div v-for="(label,key) in {netWeightKg:'单件净重',upperToleranceWeightKg:'公差上限重',nominalGrossWeightKg:'标称下料毛重',upperGrossWeightKg:'上限下料毛重',effectiveGrossWeightKg:'下料毛重'}" :key="key"><small>{{label}}</small><b :class="{key:key==='effectiveGrossWeightKg'}">{{kg(w?.[key])}}</b></div>
  <template v-if="w?.utilizationPct"><div><small>材料利用率</small><b>{{w.utilizationPct}}%</b></div><div><small>边角料 kg</small><b>{{kg(w.scrapKg)}}</b></div></template></div>
</div>
<template v-if="rights.prices">
<p v-if="!rights.geometry && version<0" class="muted">待工程维护算重卡后可核价</p>
<div class="split">
<div class="cost-box"><div class="cost-bar"><strong>目标核价</strong><small>人民币 · 元/件</small><StatusBadge :status="state(q)" /></div>
<div class="fields"><label>计价基准<select v-model="p.basis" :disabled="!canEditPricing"><option value="NOMINAL">标称毛重</option><option value="UPPER">上限毛重</option></select></label>
<label>税率 %<input v-model.trim="p.targetTax" :disabled="!canEditPricing"></label><label>锁定原料价 元/kg<input v-model.trim="p.lockedPriceKg" placeholder="随行情" :disabled="!canEditPricing"></label>
<label>回收价 元/kg<input v-model.trim="p.scrapPriceKg" :disabled="!canEditPricing"></label></div>
<div class="metrics"><div v-for="(label,key) in {rawPriceKg:'原料价 / kg',materialCost:'净原料成本',processingCost:'加工费',includedPrice:'目标含税单价',excludedPrice:'目标未税单价'}" :key="key"><small>{{label}}</small><b :class="{key:key==='includedPrice'}">{{q?.[key]??'—'}}</b></div></div></div>
<div class="cost-box">
  <div class="cost-bar"><strong>工序与委外加工费</strong><small>含税</small>
    <button v-if="canEditPricing && !p.operations.length" type="button" class="end" @click="addOperation(-1)">新增一行</button>
  </div>
  <div v-for="(op,i) in p.operations" :key="i" tabindex="-1" class="op">
    <EntryRowActions :index="i" :can-add="canEditPricing && p.operations.length < 100" :can-remove="canEditPricing"
      @add="addOperation(i)" @remove="p.operations.splice(i,1)" />
    <input v-model.trim="op.name" aria-label="工序" :disabled="!canEditPricing">
    <select v-model="op.mode" aria-label="方式" :disabled="!canEditPricing"><option value="KG">元/kg</option><option value="PIECE">元/件</option></select>
    <input v-model.trim="op.rate" aria-label="加工费" :disabled="!canEditPricing">
  </div>
<small v-if="!p.operations.length">暂无工序</small></div></div>
<div class="cost-grid"><div class="cost-bar"><strong>供应商现价对照</strong><small>人民币 · 已保存核价</small></div>
<TableCore :loading="busy" class="master-grid" test-id="cost-offers" fill-column="partnerName" :columns="offerColumns" :rows="offerRows"
  :row-key="row=>row.mappingId" :cell-title="(row,col)=>String(row[col.key]??'—')">
  <template #cell="{row,column}">
    <span :class="{over:['difference','rate'].includes(column.key) && high(row.difference)}">{{row[column.key]??'—'}}</span>
  </template>
  <template #overlay><AppEmpty variant="table" v-if="!offers.length" class="query-empty">暂无供应商现价</AppEmpty></template>
</TableCore>
</div>
</template>
</div>
<GradeDialog v-if="adding" @saved="added" @close="adding=false"/>
</div>
</template>
