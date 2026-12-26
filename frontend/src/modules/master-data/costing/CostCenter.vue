<script setup lang="ts">
import { clientUuid } from "../../../services/clientUuid.ts";
import {computed,ref,provide,onMounted,onBeforeUnmount,watch} from "vue"
import {StaleMarket,useCost} from "./costApi"
import {type Grade,type Benchmark,type Card,type Quote,convert,kg,shapes,high,state} from "./model"
import CostDialog from "./CostDialog.vue"
import CostCardEditor from "./CostCardEditor.vue"
import GradeDialog from "./GradeDialog.vue"
type Rule={id:string;shape:string;stateCode:string;axis:string;lo:string|null;hi:string|null;extraKg:string;enabled:boolean}
type Market={revision:number;grade:Grade;rates:{baseKg:string|null;rules:Rule[]}}
type Preview={impactDigest:string;impacts:{productId:string;code:string;name:string;spec:string;locked:boolean;before:Quote;after:Quote;percent:string|null}[]}
type Audit={payload?:{rule?:Rule};revision:number;operator:string;operatedAt:string;reason:string;action:string;before?:{baseKg?:string};after?:{baseKg?:string}}
const axes:Record<string,string>={STATE:"状态",OD:"外径",WALL_THICKNESS:"壁厚",SHEET_THICKNESS:"板厚"}
const props=defineProps<{active:boolean}>()
provide("costVisible",computed(()=>props.active))
const emit=defineEmits<{dirty:[value:boolean]}>()
const {api,rights}=useCost()
const grades=ref<Grade[]>([]),gradeId=ref(""),market=ref<Market>(),rule=ref<Rule>(),gradeDialog=ref("")
const ton=ref(""),kilo=ref(""),reason=ref(""),error=ref(""),busy=ref(false),preview=ref<Preview>(),request=ref<object>()
const audit=ref<Audit[]>(),page=ref(1),selected=ref<Card>(),dirty=ref(false)
const all=ref<Benchmark[]>([]),shape=ref(""),filter=ref(""),status=ref(""),keyword=ref(""),bulk=ref(false)
const priceDirty=computed(()=>{
  const base=market.value?.rates.baseKg||""
  return kilo.value!==base || ton.value!==convert(base,false)
})
watch(()=>dirty.value || priceDirty.value || !!rule.value || !!reason.value,value=>emit("dirty",value))
const rows=computed(()=>all.value.flatMap(({card:c,quote:q,suppliers})=>{
  if(shape.value && shape.value!==c.geometry.shape || filter.value && filter.value!==c.geometry.gradeId ||
    ![c.name,c.code,c.spec].join(" ").toLowerCase().includes(keyword.value.toLowerCase()))return []
  return (suppliers.length?suppliers:[undefined]).map(o=>({c,q,o,label:c.needsRepair?"算重待修复":high(o?.difference)?"供应商超标":state(q)}))
}).filter(x=>!status.value || status.value===x.label))
function reset(){preview.value=undefined;request.value=undefined}
watch([gradeId,rule,kilo,ton],reset,{deep:true,flush:"sync"})
let pendingRefresh=false
async function run(fn:()=>Promise<void>){
  if(busy.value){
    if(fn===refresh)pendingRefresh=true
    return
  }
  busy.value=true;error.value=""
  try{await fn()}catch(e){
    if(!active || (e as Error).name==="AbortError")return
    const message=(e as Error).message
    if(e instanceof StaleMarket && (fn===plan || fn===confirmMarket)){
      reset()
      try{await refresh()}catch(err){
        if(active && (err as Error).name!=="AbortError")error.value=(err as Error).message
        return
      }
    }
    error.value=message
  }finally{
    busy.value=false
    if(active && pendingRefresh){
      pendingRefresh=false
      void run(refresh)
    }
  }
}
async function rates(){
  reset()
  const sameGrade=market.value?.grade.id===gradeId.value
  const preservePrice=sameGrade && priceDirty.value
  if(!sameGrade){
    rule.value=undefined;market.value=undefined;reason.value="";kilo.value="";ton.value=""
  }
  if(!gradeId.value)return
  const next=await api<Market>("market?gradeId="+gradeId.value)
  if(!active)return
  market.value=next
  if(!preservePrice){
    kilo.value=next.rates.baseKg||"";ton.value=convert(kilo.value,false)
  }
}
let active=true
onBeforeUnmount(()=>{active=false})
async function refresh(){
  const available=await api<Grade[]>("grades/basic")
  if(!active)return
  grades.value=available
  if(!gradeId.value)gradeId.value=grades.value[0]?.id||""
  await rates()
  if(!active)return
  const data:Benchmark[]=[]
  for(let i=1;active;i++){
    const part=await api<Benchmark[]>("benchmarks",{page:i})
    if(!active)return
    data.push(...part)
    if(part.length<100)break
  }
  all.value=data
}
onMounted(()=>run(refresh))
function edit(r?:Rule){
  rule.value=r?{...r}:{id:clientUuid(),shape:"ROUND_TUBE",stateCode:"",axis:"STATE",extraKg:"",lo:null,hi:null,enabled:true}
}
async function plan(){
  const r=rule.value
  const change={requestId:clientUuid(),gradeId:gradeId.value,expectedRevision:market.value!.revision,
    ...(r?{rule:{...r,lo:r.axis==="STATE"?null:r.lo,hi:r.axis==="STATE"?null:r.hi||null}}:{price:kilo.value,unit:"KG"})}
  const result=await api<Preview>("market/preview",{...change,reason:reason.value||"行情预览"})
  if(!active)return
  preview.value=result
  request.value=change
}
async function confirmMarket(){
  await api("market/confirm",{...request.value,expectedImpactDigest:preview.value!.impactDigest,reason:reason.value})
  if(!active)return
  reset();rule.value=undefined;reason.value="";market.value=undefined;all.value=[]
  return refresh()
}
function history(n:number){
  run(async()=>{
    const entries=await api<Audit[]>("audit?page="+n)
    if(!active)return
    audit.value=entries
    page.value=n
  })
}
function close(){if(!dirty.value || window.confirm("放弃未保存的修改？")){selected.value=undefined;dirty.value=false}}
function savedGrade(g:Grade){gradeDialog.value="";gradeId.value=g.id;run(refresh)}
</script>
<template>
<section class="cost center" v-if="rights.prices">
<div class="cost-bar">
<button :class="{active:!bulk}" @click="bulk=false">钢材行情</button>
<button :class="{active:bulk}" @click="bulk=true">全厂核价 · {{all.length}}</button>
<span class="error" role="status">{{error}}</span><span class="end">{{busy?'处理中…':''}}</span>
<button :disabled="busy" @click="run(refresh)">刷新</button>
<button v-if="rights.manage" @click="history(1)">调价审计</button>
<button v-if="rights.manage && !bulk && market" class="primary primary-action" :disabled="busy || (!rule && (!kilo || !ton))" @click="run(plan)">预览全厂调价影响</button></div>
<div v-if="!bulk" :inert="busy">
<div class="split">
<div class="cost-box">
<div class="cost-bar"><strong>牌号基价</strong>
<select v-model="gradeId" aria-label="牌号" @change="run(rates)"><option v-for="g in grades" :key="g.id" :value="g.id">{{g.code}} · {{g.name}}</option></select>
<small v-if="market">{{market.grade.density}} g/cm³</small>
<AppButton v-if="rights.geometry" menu-label="牌号管理">牌号管理
  <template #menu>
    <button class="uc-btn" data-kind="create" @click="gradeDialog='new'">+ 新增牌号</button>
    <button v-if="market" @click="gradeDialog='edit'">维护密度</button>
  </template>
</AppButton></div>
<div class="fields" v-if="market">
<label>含税元/吨<input v-model.trim="ton" :disabled="!rights.manage || !!rule" @input="kilo=convert(($event.target as HTMLInputElement).value.trim(),true)"></label>
<label>含税元/kg<input v-model.trim="kilo" :disabled="!rights.manage || !!rule" @input="ton=convert(($event.target as HTMLInputElement).value.trim(),false)"></label>
<label v-if="rights.manage">调价原因<input v-model.trim="reason" maxlength="500"></label></div>
</div>
<div class="cost-box scroll"><div class="cost-bar"><strong>工艺与阶梯加价</strong><small>元/kg</small>
<button class="end" v-if="rights.manage && market" @click="edit()">＋ 规则</button></div>
<div v-if="rule" class="cost-row">
<select v-model="rule.shape" @change="rule.axis='STATE'"><option v-for="s in Object.keys(shapes).slice(0,3)" :key="s" :value="s">{{shapes[s]}}</option></select>
<input v-model.trim="rule.stateCode" placeholder="工艺状态" size="9">
<select v-model="rule.axis"><option value="STATE">状态</option><option v-if="rule.shape==='ROUND_TUBE'" value="OD">外径</option><option v-if="rule.shape==='SHEET_STAMPING'" value="SHEET_THICKNESS">板厚</option><option v-else value="WALL_THICKNESS">壁厚</option></select>
<template v-if="rule.axis!=='STATE'"><input v-model.trim="rule.lo" placeholder="大于" size="6"><input v-model.trim="rule.hi" placeholder="不超过" size="6"></template>
<input v-model.trim="rule.extraKg" size="8" placeholder="加价"><span><input type="checkbox" v-model="rule.enabled"> 启用</span><button @click="rule=undefined">返回基价</button></div>
<table v-else><tbody><tr v-for="r in market?.rates.rules" :key="r.id"><td>{{shapes[r.shape]}}</td><td>{{r.stateCode}}</td><td>{{axes[r.axis]}} {{r.axis==='STATE'?'':'('+r.lo+', '+(r.hi??'∞')+']'}}</td><td>＋{{r.extraKg}}</td><td>{{r.enabled?'启用':'停用'}}</td><td v-if="rights.manage"><button @click="edit(r)">调整</button></td></tr></tbody></table>
</div></div>
<div v-if="preview" class="cost-box scroll impact">
<div class="cost-bar pinned"><strong>{{ market?.grade.code }} · {{ market?.grade.name }} · 调价影响 · {{preview.impacts.length}} 项</strong><button class="primary primary-action end" :disabled="!reason || busy" @click="run(confirmMarket)">确认生效</button></div>
<table><thead><tr><th>编码</th><th>物料</th><th>规格</th><th>原含税目标</th><th>新含税目标</th><th>涨跌率</th></tr></thead>
<tbody><tr v-for="i in preview.impacts" :key="i.productId"><td>{{i.code}}</td><td>{{i.name}}</td><td>{{i.spec}}</td><td>{{i.before.includedPrice??state(i.before)}}</td><td>{{i.after.includedPrice??state(i.after)}}</td><td :class="{over:high(i.percent)}">{{i.locked?'已锁价':i.percent==null?'—':i.percent+'%'}}</td></tr></tbody></table>
</div></div>
<div class="cost-box scroll">
<div class="cost-bar"><strong>全厂核价与供应商异常</strong><input type="search" v-model.trim="keyword" placeholder="编码 / 名称 / 规格">
<select v-model="shape"><option value="">全部形态</option><option v-for="(s,id) in shapes" :key="id" :value="id">{{s}}</option></select>
<select v-model="filter"><option value="">全部牌号</option><option v-for="g in grades" :key="g.id" :value="g.id">{{g.code}}</option></select>
<select v-model="status"><option value="">全部状态</option><option v-for="s in ['正常','待补行情','供应商超标','原核价异常','算重待修复']" :key="s">{{s}}</option></select><small class="end">人民币 · 元/件</small></div>
<table><thead><tr><th>物料编码</th><th>名称</th><th>规格</th><th>牌号</th><th>下料毛重 kg</th><th>目标含税单价</th><th>供应商</th><th>含税现价</th><th>价差</th><th>超标率</th><th>状态</th></tr></thead>
<tbody><tr v-for="{c,q,o,label} in rows" :key="c.productId+o?.mappingId" class="pick" @click="selected=c" tabindex="0" @keydown.enter="selected=c">
<td>{{c.code}}</td><td>{{c.name}}</td><td>{{c.spec}}</td><td>{{c.gradeName}}</td><td>{{kg(c.weights?.effectiveGrossWeightKg)}}</td><td>{{q.includedPrice??'—'}}</td>
<td>{{o?.partnerName??'—'}}</td><td>{{o?.includedPrice??'—'}}</td><td :class="{over:high(o?.difference)}">{{o?.difference??'—'}}</td><td :class="{over:high(o?.difference)}">{{o?.percent!=null?o.percent+'%':o?.status==='可比'?'—':o?.status??'—'}}</td><td :class="{over:label!=='正常'}">{{label}}</td></tr></tbody></table>
<p v-if="!rows.length && !busy" class="muted">暂无匹配的物料卡</p>
</div>
<GradeDialog v-if="gradeDialog" :grade="gradeDialog==='edit'?market?.grade:undefined" @close="gradeDialog=''" @saved="savedGrade"/>
<CostDialog v-if="selected" wide title="算重与核价" @close="close"><CostCardEditor :product="selected.productId" :code="selected.code" :name="selected.name" :spec="selected.spec" @dirty="dirty=$event" @saved="run(refresh)"/></CostDialog>
<CostDialog v-if="audit && rights.manage" title="调价审计" @close="audit=undefined">
<div v-for="e in audit" :key="e.revision" class="cost-box"><strong>{{e.reason}}</strong>　{{e.operator}} · {{new Date(e.operatedAt).toLocaleString()}}
<div v-if="e.payload?.rule">调整 {{e.payload.rule.stateCode}} · {{axes[e.payload.rule.axis]}}　{{e.payload.rule.enabled?e.payload.rule.extraKg+' 元/kg':'停用'}}</div>
<div v-else-if="e.action==='MARKET'">{{e.before?.baseKg??'—'}} → {{e.after?.baseKg??'—'}} 元/kg</div></div>
<div class="cost-row"><button :disabled="page===1 || busy" @click="history(page-1)">上一页</button>{{page}}<button :disabled="audit.length<25 || busy" @click="history(page+1)">下一页</button></div>
</CostDialog>
</section>
</template>
