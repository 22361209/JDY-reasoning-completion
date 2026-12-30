<script setup lang="ts">
import AppNoPermission from "../../../components/ui/AppNoPermission.vue"
import { permissionReason } from "../../../shared/standards/permissions/permissionReason.ts"
import { PERMISSIONS } from "../../../shared/standards/permissions/permissionCatalog.generated.ts"
import StatusBadge from "../../../components/ui/StatusBadge.vue"
import AppLoading from "../../../components/ui/AppLoading.vue"
import AppEmpty from "../../../components/ui/AppEmpty.vue"
import { formatDateTime } from "../../../shared/ui-constitution/dateFormat"
import AppSearchTagInput from "../../../components/ui/AppSearchTagInput.vue"
import AppSearchEmpty from "../../../components/ui/AppSearchEmpty.vue"
import { matchesTerms } from "../../../components/ui/searchTerms.ts"
import ActionBar from "../../../components/ActionBar.vue"
import { defineAction } from "../../../components/actions/actionRegistry"
import { useReadChannel } from "../useReadChannel";
import TableCore from "../../../components/table/TableCore.vue"
import { masterColumns } from "../masterGrid"
import "../masterGrid.css"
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
const searchBox = ref<InstanceType<typeof AppSearchTagInput>>()
const axes:Record<string,string>={STATE:"状态",OD:"外径",WALL_THICKNESS:"壁厚",SHEET_THICKNESS:"板厚"}
const props=defineProps<{active:boolean}>()
provide("costVisible",computed(()=>props.active))
const emit=defineEmits<{dirty:[value:boolean]}>()
const {api,rights}=useCost()
const grades=ref<Grade[]>([]),gradeId=ref(""),market=ref<Market>(),rule=ref<Rule>(),gradeDialog=ref("")
const ton=ref(""),kilo=ref(""),reason=ref(""),error=ref(""),busy=ref(false),preview=ref<Preview>(),request=ref<object>()
const audit=ref<Audit[]>(),page=ref(1),selected=ref<Card>(),dirty=ref(false)
const all=ref<Benchmark[]>([]),shape=ref(""),filter=ref(""),status=ref(""),keyword = ref<string[]>([]),bulk=ref(false)
const priceDirty=computed(()=>{
  const base=market.value?.rates.baseKg||""
  return kilo.value!==base || ton.value!==convert(base,false)
})
watch(()=>dirty.value || priceDirty.value || !!rule.value || !!reason.value,value=>emit("dirty",value))
const rows=computed(()=>all.value.flatMap(({card:c,quote:q,suppliers})=>{
  if(shape.value && shape.value!==c.geometry.shape || filter.value && filter.value!==c.geometry.gradeId ||
    !matchesTerms(keyword.value,[c.name,c.code,c.spec]))return []
  return (suppliers.length?suppliers:[undefined]).map(o=>({c,q,o,label:c.needsRepair?"算重待修复":high(o?.difference)?"供应商超标":state(q)}))
}).filter(x=>!status.value || status.value===x.label))
const ruleColumns = computed(() => {
  const columns = masterColumns(["shape","形态",100], ["state","工艺状态",128], ["range","适用范围",150],
    ["price","加价（元/kg）",136,"right"], ["status","状态",76])
  if (rights.value.manage) columns.push({key:"actions",title:"操作",width:76})
  return columns
})
const ruleRows = computed(() => market.value?.rates.rules.map(r => ({
  rule:r, shape:shapes[r.shape], state:r.stateCode, price:r.extraKg, status:r.enabled ? "已启用" : "已停用",
  range:axes[r.axis] + (r.axis === "STATE" ? "" : " (" + r.lo + ", " + (r.hi ?? "∞") + "]")
})) ?? [])
const impactColumns = masterColumns(["code","物料编码",130], ["name","物料名称",170], ["spec","规格",124],
  ["original","原含税目标",132,"right"], ["target","新含税目标",132,"right"], ["change","涨跌率",102,"right"])
const impacts = computed(() => preview.value?.impacts.map(i => ({
  ...i, original:i.before.includedPrice ?? state(i.before), target:i.after.includedPrice ?? state(i.after),
  change:i.locked ? "已锁价" : i.percent == null ? "—" : i.percent + "%"
})) ?? [])
const bulkColumns = masterColumns(["code","物料编码",110], ["name","物料名称",150], ["spec","规格",120], ["grade","牌号",86],
  ["weight","下料毛重 kg",126,"right"], ["price","目标含税单价",130,"right"], ["supplier","供应商",158],
  ["offer","含税现价",114,"right"], ["difference","价差",90,"right"], ["rate","超标率",96,"right"], ["label","状态",126])
const bulkRows = computed(() => rows.value.map(({c,q,o,label}) => ({
  c, label, id:JSON.stringify([c.productId,o?.mappingId]), code:c.code, name:c.name, spec:c.spec, grade:c.gradeName,
  weight:kg(c.weights?.effectiveGrossWeightKg), price:q.includedPrice ?? "—", supplier:o?.partnerName ?? "—",
  offer:o?.includedPrice ?? "—", difference:o?.difference ?? "—", over:high(o?.difference),
  rate:o?.percent != null ? o.percent+"%" : o?.status === "可比" ? "—" : o?.status ?? "—"
})))
function openCard(row:{c:Card}) {
  const open = () => { selected.value = row.c }
  return { tabindex:0, onClick:open, onKeydown:(event:KeyboardEvent) => { if(event.key==="Enter" && !event.isComposing) open() } }
}
const editor = ref<InstanceType<typeof CostCardEditor>>()
function reset(){preview.value=undefined;request.value=undefined}
watch([gradeId,rule,kilo,ton],reset,{deep:true,flush:"sync"})
let pendingRefresh=false
async function run(fn:()=>Promise<void>){
  if (!rights.value.prices) return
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
  if (!rights.value.manage) return
  const r=rule.value
  const change={requestId:clientUuid(),gradeId:gradeId.value,expectedRevision:market.value!.revision,
    ...(r?{rule:{...r,lo:r.axis==="STATE"?null:r.lo,hi:r.axis==="STATE"?null:r.hi||null}}:{price:kilo.value,unit:"KG"})}
  const result=await api<Preview>("market/preview",{...change,reason:reason.value||"行情预览"})
  if(!active)return
  preview.value=result
  request.value=change
}
async function confirmMarket(){
  if (!rights.value.manage) return
  await api("market/confirm",{...request.value,expectedImpactDigest:preview.value!.impactDigest,reason:reason.value})
  if(!active)return
  reset();rule.value=undefined;reason.value="";market.value=undefined;all.value=[]
  return refresh()
}
const auditApi=useCost().api
const auditRead=useReadChannel()
const auditLoading=auditRead.loading, auditError=ref("")
function closeAudit(){
  auditRead.cancel()
  audit.value=undefined
  auditError.value=""
}
function history(n:number){
  if(!audit.value){audit.value=[];page.value=1}
  auditError.value=""
  void auditRead.run(signal=>auditApi<Audit[]>("audit?page="+n,undefined,"GET",signal), entries=>{
    audit.value=entries
    page.value=n
  }, e=>{if((e as Error).name!=="AbortError")auditError.value=(e as Error).message})
}
function close(){selected.value=undefined;dirty.value=false}
function savedGrade(g:Grade){gradeDialog.value="";gradeId.value=g.id;run(refresh)}
</script>
<template>
  <AppNoPermission v-if="!rights.prices" :code="PERMISSIONS.MASTER_SUPPLIER_MATERIAL_PRICE_READ" />
  <template v-else>
<section class="cost center master-workspace query-page" v-if="rights.prices">
<div class="cost-bar cost-switch">
  <span class="error" role="status">{{error}}</span><span v-if="busy">处理中…</span>
  <ActionBar desk :actions="[
    defineAction('previewPrice', { visible: !!(!bulk && market && !preview), title: rights.manage ? undefined : permissionReason(PERMISSIONS.MASTER_SUPPLIER_MATERIAL_PRICE_MANAGE), enabled: rights.manage && !busy && !!(rule || (kilo && ton)), run: () => run(plan) }),
    defineAction('steelMarket', { pressed: !bulk, run: () => bulk=false }),
    defineAction('factoryPrices', { pressed: bulk, label: '全厂核价 · '+all.length, run: () => bulk=true }),
    defineAction('priceAudit', { visible: rights.manage, enabled: !busy, run: () => history(1) }),
    defineAction('refresh', { enabled: !busy, order: 140, run: () => run(refresh) })
  ]" />
</div>
<div v-if="!bulk" class="market" :inert="busy">
<div class="cost-box">
<div class="cost-bar">
<strong>牌号基价</strong>
<select v-model="gradeId" aria-label="牌号" @change="run(rates)"><option v-for="g in grades" :key="g.id" :value="g.id">{{g.code}} · {{g.name}}</option></select>
<small v-if="market">{{market.grade.density}} g/cm³</small>
<AppButton size="sm" variant="secondary" v-if="rights.geometry && market" @click="gradeDialog='edit'">维护密度</AppButton>
<AppButton size="sm" variant="secondary" class="end" v-if="rights.geometry" @click="gradeDialog='new'">+ 新增牌号</AppButton></div>
<small v-if="!rights.manage">只读（无编辑权限）</small>
<fieldset class="fields" v-if="market" :disabled="!rights.manage">
<label>含税元/吨<input v-model.trim="ton" :disabled="!rights.manage || !!rule" @input="kilo=convert(($event.target as HTMLInputElement).value.trim(),true)"></label>
<label>含税元/kg<input v-model.trim="kilo" :disabled="!rights.manage || !!rule" @input="ton=convert(($event.target as HTMLInputElement).value.trim(),false)"></label>
<label v-if="rights.manage">调价原因<input v-model.trim="reason" maxlength="500"></label></fieldset>
</div>
<div class="cost-grid"><div class="cost-bar"><strong>工艺与阶梯加价</strong><small>元/kg</small>
<AppButton size="sm" variant="secondary" class="end" v-if="market" :disabled="!rights.manage || !!rule || busy" :disabled-reason="rights.manage ? undefined : permissionReason(PERMISSIONS.MASTER_SUPPLIER_MATERIAL_PRICE_MANAGE)" @click="edit()">＋ 规则</AppButton></div>
<div v-if="rule && rights.manage" class="cost-row">
<select v-model="rule.shape" @change="rule.axis='STATE'"><option v-for="s in Object.keys(shapes).slice(0,3)" :key="s" :value="s">{{shapes[s]}}</option></select>
<input v-model.trim="rule.stateCode" placeholder="工艺状态" size="9">
<select v-model="rule.axis"><option value="STATE">状态</option><option v-if="rule.shape==='ROUND_TUBE'" value="OD">外径</option><option v-if="rule.shape==='SHEET_STAMPING'" value="SHEET_THICKNESS">板厚</option><option v-else value="WALL_THICKNESS">壁厚</option></select>
<template v-if="rule.axis!=='STATE'"><input v-model.trim="rule.lo" placeholder="大于" size="6"><input v-model.trim="rule.hi" placeholder="不超过" size="6"></template>
<input v-model.trim="rule.extraKg" size="8" placeholder="加价"><span><input type="checkbox" v-model="rule.enabled"> 启用</span><button @click="rule=undefined">返回基价</button></div>
<TableCore :loading="busy" class="master-grid" test-id="steel-rules" fill-column="range" :columns="ruleColumns" :rows="ruleRows"
  :row-key="row=>row.rule.id" :cell-title="(row,col)=>row[col.key]">
  <template #cell="{row,column}">
    <AppButton size="xs" variant="link" v-if="column.key==='actions'" :disabled="!!rule || busy" @click="edit(row.rule)">调整</AppButton>
    <StatusBadge v-else-if="column.key==='status'" appearance="text" :status="row.status" />
    <template v-else>{{row[column.key]}}</template>
  </template>
  <template #overlay><AppEmpty variant="table" v-if="!ruleRows.length" class="query-empty">暂无加价规则</AppEmpty></template>
</TableCore>
</div>
<div v-if="rights.manage && preview" class="cost-grid impact">
<div class="cost-bar pinned"><strong>{{ market?.grade.code }} · {{ market?.grade.name }} · 调价影响 · {{preview.impacts.length}} 项</strong><ActionBar desk :actions="[defineAction('confirm', { label: '确认生效', enabled: !!reason && !busy, run: () => run(confirmMarket) })]" /></div>
<TableCore :loading="busy" class="master-grid" test-id="market-impact" fill-column="name" :columns="impactColumns" :rows="impacts"
  :row-key="row=>row.productId" :cell-title="(row,col)=>row[col.key]">
  <template #cell="{row,column}"><span :class="{over:column.key==='change' && high(row.percent)}">{{row[column.key]}}</span></template>
  <template #overlay><AppEmpty variant="table" v-if="!impacts.length" class="query-empty">无受影响物料</AppEmpty></template>
</TableCore>
</div></div>
<div v-else class="cost-grid">
<div class="cost-bar"><strong>全厂核价与供应商异常</strong><AppSearchTagInput ref="searchBox" v-model="keyword" :disabled="busy" aria-label="搜索物料卡" placeholder="物料编码 / 物料名称 / 规格" />
<ActionBar desk :actions="[defineAction('query', { enabled: !busy, run: () => searchBox?.submit() })]" />
<select v-model="shape"><option value="">全部形态</option><option v-for="(s,id) in shapes" :key="id" :value="id">{{s}}</option></select>
<select v-model="filter"><option value="">全部牌号</option><option v-for="g in grades" :key="g.id" :value="g.id">{{g.code}}</option></select>
<select v-model="status"><option value="">全部状态</option><option v-for="s in ['正常','待补行情','供应商超标','原核价异常','算重待修复']" :key="s">{{s}}</option></select><small class="end">人民币 · 元/件</small></div>
<TableCore :loading="busy" class="master-grid" test-id="bulk-cost" fill-column="name" :columns="bulkColumns" :rows="bulkRows"
  :row-key="row=>row.id" :row-attrs="openCard" row-class="pick" :cell-title="(row,col)=>String(row[col.key]??'')">
  <template #cell="{row,column}">
    <StatusBadge v-if="column.key==='label'" appearance="text" :status="row.label" />
    <span v-else :class="{over:row.over && ['difference','rate'].includes(column.key)}">{{ row[column.key] }}</span>
  </template>
  <template #overlay><AppEmpty variant="table" v-if="!bulkRows.length" class="query-empty"><AppSearchEmpty :terms="busy ? [] : keyword" @clear="searchBox?.clear()">暂无匹配的物料卡</AppSearchEmpty></AppEmpty></template>
</TableCore>
</div>
<GradeDialog v-if="gradeDialog" :grade="gradeDialog==='edit'?market?.grade:undefined" @close="gradeDialog=''" @saved="savedGrade"/>
<CostDialog v-if="selected" :dirty="dirty" :busy="editor?.busy" wide title="算重与核价" @close="close"><CostCardEditor ref="editor" :product="selected.productId" :code="selected.code" :name="selected.name" :spec="selected.spec" @dirty="dirty=$event" @saved="run(refresh)"/></CostDialog>
<CostDialog v-if="audit && rights.manage" title="调价审计" @close="closeAudit">
<AppLoading v-if="auditLoading" variant="spinner" />
<div v-else-if="auditError" role="alert" class="error">{{auditError}}</div>
<div v-for="e in audit" :key="e.revision" class="cost-box"><strong>{{e.reason}}</strong>　{{e.operator}} · {{formatDateTime(e.operatedAt)}}
<div v-if="e.payload?.rule">调整 {{e.payload.rule.stateCode}} · {{axes[e.payload.rule.axis]}}　{{e.payload.rule.enabled?e.payload.rule.extraKg+' 元/kg':'停用'}}</div>
<div v-else-if="e.action==='MARKET'">{{e.before?.baseKg??'—'}} → {{e.after?.baseKg??'—'}} 元/kg</div></div>
<div class="cost-row"><button :disabled="page===1 || auditLoading" @click="history(page-1)">上一页</button>{{page}}<button :disabled="audit.length<25 || auditLoading" @click="history(page+1)">下一页</button></div>
</CostDialog>
</section>
  </template>
</template>
