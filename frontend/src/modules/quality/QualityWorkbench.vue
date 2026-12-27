<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue"
import { useSessionStore } from "../../stores/session"
import { clientUuid } from "../../services/clientUuid"
import { qualityApi, type Baseline, type Fields, type Inspection, type PointItem, type Product, type Row, type Spec } from "./qualityApi"
import { interval, signedDeviation } from "./tolerance"
import type { Balloon, Point, Rotation } from "./drawingCanvas"
import DrawingBalloonCanvas from "./DrawingBalloonCanvas.vue"
import MobileInspectionSheet, { type InspectionRepository } from "./MobileInspectionSheet.vue"
import { modalLayer } from "../workspace/overlayStack"
import "./workbench.css"

const props=defineProps<{ paused?:boolean; engineering?:boolean; mobile?:boolean; publishedProduct?:{id:string}; target?:{id:string;summary:string};signal:AbortSignal }>()
const emit=defineEmits<{ desktop:[];mobile:[];published:[productId:string];logout:[];consumed:[];dirty:[value:boolean] }>()
const session=useSessionStore()
const account=session.accountSetId.value,operator=session.authenticatedUsername.value
const can=(right:string)=>session.hasPermission("quality."+right)
const canRead=computed(()=>can("drawing.view")), canSpec=computed(()=>can("spec.manage"))
const canView=computed(()=>can("inspection.view")), canRecord=computed(()=>can("inspection.record"))
let scope=new AbortController()
let api=qualityApi(account,scope.signal)
const stop=()=>scope.abort()
props.signal.addEventListener("abort",stop,{once:true})
onBeforeUnmount(()=>{stop();props.signal.removeEventListener("abort",stop)})
let refreshHistory=false
function renew(){
  stop()
  scope=new AbortController()
  api=qualityApi(account,scope.signal)
  busy.value=false
}
watch(()=>props.paused,paused=>{
  if(paused)stop()
  else if(!props.signal.aborted){
    renew()
    if(refreshHistory)reloadHistory()
  }
},{flush:"sync",immediate:props.paused})
const sheetDirty=ref(false)
function dirty(value:boolean){sheetDirty.value=value;emit("dirty",value)}
function leave(){return !sheetDirty.value || window.confirm("有未提交读数或照片，离开后照片需要补拍。确认离开？")}
const search=ref(""),products=ref<Product[]>([]),product=ref<Product>(),baseline=ref<Baseline>()
const active=computed(()=>baseline.value?.activeInspection)
const latest=computed(()=>baseline.value?.latestDrawing)
const archive=ref<Spec[]>([]),archived=ref<Spec>(),editing=ref(false)
const mode=ref<"start"|"list"|"sheet"|"detail">(!props.engineering && !canRecord.value?"list":"start")
const rows=ref<Row[]>([]),historyPage=ref(0),doc=ref<Inspection>(),source=ref("")
const checked=ref<string[]>([]),items=ref<PointItem[]>([]),selected=ref("")
const selectedItem=computed(()=>items.value.find(i=>i.id===selected.value))
const pageNumber=ref(1),message=ref(""),busy=ref(false),failure=ref("")
const status={DRAFT:"录入中",PASSED:"合格",FAILED:"不合格"}
const emptyFields=():Fields=>({purpose:"首件",mold:"",heat:"",location:"",task:""})
const fields=ref(emptyFields())
const labels={mold:"模具号",heat:"炉批号",location:"机台 / 仓库",task:"生产任务单"}
const purposes=["首件","巡检","换模","复检","专项排查"]
const shown=computed(()=>props.engineering ? archived.value || latest.value :
  mode.value==="list" ? undefined : doc.value?.snapshot || active.value)
const points=computed(()=>props.engineering ? items.value : doc.value?.snapshot.items || active.value?.items || [])
const markers=computed(()=>points.value.map(i=>({...i,nx:i.x,ny:i.y})))
const currentMarkers=computed(()=>markers.value.filter(i=>i.page===pageNumber.value))
const page=computed(()=>{
  const p=shown.value?.pages[pageNumber.value-1]
  return {naturalWidth:p?.width||1,naturalHeight:p?.height||1,rotation:currentMarkers.value[0]?.rotation??rotations.value[pageNumber.value]??0}
})
const rotations=ref<Record<number,Rotation>>({})
const src=ref(""),photos=ref<string[]>([])
const photoPreview=ref("")
const preview=ref<HTMLElement>()
watch(preview,(dialog,_,cleanup)=>{
  if(!dialog)return
  const pop=modalLayer(dialog,()=>{photoPreview.value=""})
  const app=document.getElementById("app")
  const inert=app?.inert??false
  if(app)app.inert=true
  cleanup(()=>{if(app)app.inert=inert;pop()})
},{flush:"post"})
const filterProduct=ref(false)
const title=computed(()=>props.engineering?"图纸与气泡规程":mode.value==="list"?"检验履历":mode.value==="detail"?"检验单详情":"日常检验工作台")
const formatDate=(value?:string)=>value?new Date(value).toLocaleString("zh-CN",{hour12:false}):"历史记录"
const error=(e:unknown)=>{ if(!scope.signal.aborted && !(e instanceof Error && e.name==="AbortError")) failure.value=e instanceof Error?e.message:"操作失败，请刷新后重试" }
watch([shown,pageNumber,canRead,()=>props.paused],async([drawing,n],_,cleanup)=>{
  const local=new AbortController()
  let stale=false,url=""
  src.value=""
  cleanup(()=>{local.abort();stale=true;if(url)URL.revokeObjectURL(url)})
  const file=drawing?.pages[n-1]
  if(props.paused || !canRead.value || !drawing || !file)return
  try{
    const blob=await api.blob("drawings/"+drawing.drawingId+"/files/"+file.id,local.signal)
    if(!stale)src.value=url=URL.createObjectURL(blob)
  }catch(e){if(!stale)error(e)}
},{flush:"sync"})
watch([doc,canView,()=>props.paused],async([d],_,cleanup)=>{
  const local=new AbortController()
  let stale=false
  const urls:string[]=[]
  photos.value=[];photoPreview.value=""
  cleanup(()=>{local.abort();stale=true;urls.forEach(url=>URL.revokeObjectURL(url))})
  if(props.paused || !canView.value || !d)return
  try{
    for(const id of d.photos){
      const blob=await api.blob("inspections/"+d.id+"/photos/"+id,local.signal)
      if(stale)return
      urls.push(URL.createObjectURL(blob))
      photos.value=[...urls]
    }
  }catch(e){if(!stale)error(e)}
},{flush:"sync"})
async function run(work:()=>Promise<void>){
  if(props.paused || busy.value)return
  const owner=scope
  busy.value=true;message.value="";failure.value=""
  try{await work()}catch(e){if(owner===scope)error(e)}finally{if(owner===scope)busy.value=false}
}
function resetView(){
  dirty(false)
  pageNumber.value=1;selected.value="";rotations.value={}
  doc.value=undefined;source.value=""
}
function loadSpec(spec?:Spec){
  resetView()
  archived.value=spec
  items.value=spec?JSON.parse(JSON.stringify(spec.items)):[]
  editing.value=false
  emit("dirty",false)
}
function chooseArchive(id:string){
  if(!discard())return
  message.value=""
  loadSpec(archive.value.find(s=>s.specId===id))
}
function discard(){return !editing.value || window.confirm("放弃未发布的规程修改？")}
async function loadProduct(p?:Product){
  fields.value=emptyFields();checked.value=[];openPayload=""
  baseline.value=undefined;archive.value=[];product.value=p;loadSpec()
  if(!p)return
  const info=await api.versions(p.id)
  baseline.value=info
  checked.value=info.activeInspection?.items.map(i=>i.id)??[]
  if(props.engineering && (canSpec.value||canRead.value)){
    archive.value=await api.archive(p.id)
    loadSpec(info.activeInspection?.drawingId===info.latestDrawing?.drawingId?info.activeInspection??undefined:undefined)
  }
}
async function find(){
  if(!discard())return
  products.value=await api.products(search.value)
  await loadProduct(products.value[0])
  if(!product.value)message.value="没有匹配的物料"
}
function changeProduct(event:Event){
  const el=event.target as HTMLSelectElement
  if(!discard()){el.value=product.value?.id??"";return}
  void run(()=>loadProduct(products.value.find(p=>p.id===el.value)))
}
function upload(event:Event){
  const input=event.target as HTMLInputElement,file=input.files?.[0]
  input.value=""
  if(!file||!product.value||!discard())return
  void run(async()=>{
    const drawing=await api.upload(product.value!.id,latest.value?.version??0,file)
    await loadProduct(product.value)
    if(canSpec.value&&canRead.value)edit()
    message.value="图版 V"+drawing.version+" 已发布"
  })
}
function edit(){
  message.value=""
  const copy=active.value?.drawingId===latest.value?.drawingId?active.value:undefined
  loadSpec(copy??undefined)
  archived.value=undefined
  editing.value=true;emit("dirty",true)
  if(items.value.length)focus(items.value[0])
}
function focus(item:PointItem){selected.value=item.id;pageNumber.value=item.page}
function add(p:Point){
  if(!editing.value||items.value.length>=100)return
  const item:PointItem={id:clientUuid(),bubble:items.value.length+1,page:pageNumber.value,rotation:page.value.rotation,
    x:p.nx,y:p.ny,name:"",samples:1,kind:"QUANTITATIVE",nominal:"",lower:"",upper:""}
  items.value.push(item);focus(item)
}
function move(p:Balloon){
  const item=items.value.find(i=>i.id===p.id)
  if(item&&editing.value){item.x=p.nx;item.y=p.ny;focus(item)}
}
function rotate(angle:Rotation){
  rotations.value[pageNumber.value]=angle
  for(const item of items.value)if(item.page===pageNumber.value)item.rotation=angle
}
function remove(item:PointItem){
  items.value=items.value.filter(i=>i.id!==item.id)
  items.value.forEach((i,n)=>i.bubble=n+1)
  selected.value=""
}
function rule(i:PointItem){return i.kind==="QUALITATIVE"?"定性":"nominal" in i?"双向偏差":i.minVal==null?"仅上限":"仅下限"}
function changeRule(i:PointItem,type:string){
  const {id,bubble,page,rotation,x,y,name,samples}=i
  const base={id,bubble,page,rotation,x,y,name,samples}
  items.value[items.value.indexOf(i)]=type==="定性"?{...base,kind:"QUALITATIVE"}:
    type==="双向偏差"?{...base,kind:"QUANTITATIVE",nominal:"",lower:"",upper:""}:
    {...base,kind:"QUANTITATIVE",minVal:type==="仅下限"?"":null,maxVal:type==="仅上限"?"":null}
}
function range(i:PointItem){
  if(i.kind==="QUALITATIVE")return "合格 / 不合格"
  try{
    const {minVal:a,maxVal:b}=interval(i)
    return a===null?"≤ "+b:b===null?"≥ "+a:a+" – "+b
  }catch{return ""}
}
const valid=computed(()=>items.value.length>0&&items.value.every(i=>i.name.trim()&&range(i)&&Number.isInteger(i.samples)&&i.samples>=1&&i.samples<=10))
function publish(){
  if(!valid.value||!latest.value)return
  void run(async()=>{
    const spec=await api.publish(latest.value!,active.value?.specVersion??0,items.value)
    emit("published",spec.productId)
    await loadProduct(product.value)
    message.value="规程 V"+spec.specVersion+" 已发布，后续开单自动使用"
  })
}
function show(d:Inspection,summary=""){
  dirty(false)
  pageNumber.value=1;selected.value="";rotations.value={}
  doc.value=d;source.value=summary
  mode.value=d.status==="DRAFT"&&canRecord.value?"sheet":"detail"
}
let openKey="",openPayload=""
function openSheet(){
  if(!active.value||!checked.value.length)return
  const payload=JSON.stringify([active.value.specId,checked.value,fields.value])
  if(openPayload!==payload){openPayload=payload;openKey=clientUuid()}
  void run(async()=>{
    const signal=scope.signal
    const opened=await api.open(active.value!,checked.value,fields.value,openKey)
    signal.throwIfAborted()
    show(opened)
    openPayload=""
  })
}
const draftKey=computed(()=>JSON.stringify([operator,doc.value?.id,doc.value?.snapshot.specId,doc.value?.revision]))
const repository:InspectionRepository={
  async submit(tenant,key,data,files){
    if(props.paused || tenant!==account || key!==draftKey.value || !doc.value || busy.value)throw Error("请重新打开检验单")
    const owner=scope
    busy.value=true
    try{
      const d=doc.value
      const submitted=await api.submit(d,data.requestId,data.readings.slice(d.readings.length),files)
      owner.signal.throwIfAborted()
      if(doc.value===d){
        if(canView.value)show(submitted)
        else {
          resetView();mode.value="start";fields.value=emptyFields()
          message.value="检验单已提交 · "+status[submitted.status]
        }
      }
    }finally{if(owner===scope)busy.value=false}
  }
}
async function detail(id:string,summary=""){
  const signal=scope.signal
  const record=await api.detail(id)
  signal.throwIfAborted()
  show(record,summary)
}
async function list(n=0){
  if(!leave())return
  const signal=scope.signal
  const records=await api.history(n,filterProduct.value ? product.value?.id??"" : "")
  signal.throwIfAborted()
  mode.value="list";resetView();rows.value=records;historyPage.value=n
}
async function start(){
  if(!leave())return
  fields.value=emptyFields();openPayload=""
  resetView();mode.value="start"
  if(product.value)await loadProduct(product.value)
  else await find()
}
// A newly published spec can invalidate the adjacent desktop tab. Never replace an open snapshot.
watch(()=>props.publishedProduct,changed=>{
  if(changed && !props.engineering && mode.value==="start" && product.value?.id===changed.id)
    void run(()=>loadProduct(product.value))
})
function reloadHistory(){
  refreshHistory=!!props.paused
  if(!refreshHistory && !props.signal.aborted && (canView.value || canRecord.value))void run(()=>list())
}
watch(canView,allowed=>{
  if(props.engineering)return
  if(allowed && mode.value!=="list")return
  // A view grant controls the lifetime of reads, independently of the local draft lifetime.
  renew()
  rows.value=[];historyPage.value=0;filterProduct.value=false
  message.value="";failure.value="";mode.value="list"
  resetView()
  reloadHistory()
},{flush:"sync"})
watch([()=>props.target,busy,()=>props.paused],([target,pending])=>{
  if(!target||pending||props.paused)return
  emit("consumed")
  if(!canView.value||!leave())return
  void run(()=>detail(target.id,target.summary))
},{immediate:true})
if(!props.target)void run(()=>mode.value==="list"?list():find())
</script>

<template>
  <section class="qw" :inert="paused" :class="{hand:mobile}" :data-mode="mode">
    <h2 v-if="!mobile" class="semantic-title">{{ title }}</h2>
    <div v-if="mobile || !engineering || source || message || busy" class="qw-top">
      <h2 v-if="mobile">现场检验</h2>
      <div v-if="doc && shown" class="qw-summary">
        <strong>{{ doc.snapshot.product?.code }} {{ doc.snapshot.product?.name }} · {{ doc.snapshot.purpose || "日常" }}</strong>
        <span>规程 V{{ doc.snapshot.specVersion }} · 图版 V{{ doc.snapshot.version }}</span>
        <span v-for="(label,k) in labels" :key="k" v-show="doc.snapshot[k]">{{ label }}　{{ doc.snapshot[k] }}</span>
        <span v-if="!mobile">{{ formatDate(doc.snapshot.openedAt) }}</span>
        <b :class="doc.status">{{ status[doc.status] }}</b>
      </div>
      <span v-if="mobile" class="qw-muted">{{ session.tenantName.value }}</span>
      <span v-if="source" class="qw-source">协同待办　/　{{ source }}</span>
      <span v-if="message" class="qw-ok" role="status">{{ message }}</span>
      <span v-if="busy" class="qw-muted">处理中…</span>
      <div class="qw-actions">
        <button v-if="!engineering && canRecord && mode!=='start'" :disabled="busy" class="uc-btn" data-kind="create" @click="run(start)">+ 新建检验</button>
        <button v-if="!engineering && (canView || canRecord)" :disabled="busy" @click="run(()=>list())">{{ canView ? "检验履历" : "我的草稿" }}</button>
        <button v-if="!engineering && !mobile && mode==='start'" :disabled="busy" @click="emit('mobile')">手机模式</button>
        <template v-if="mobile">
          <button :disabled="busy" @click="leave() && emit('desktop')">桌面</button>
          <button :disabled="busy" @click="leave() && emit('logout')">退出</button>
        </template>
      </div>
    </div>
    <div v-if="failure" role="alert" class="qw-error">{{ failure }}</div>
    <fieldset v-if="mode==='start'" :disabled="busy" class="qw-tools">
      <form @submit.prevent="run(find)">
        <input aria-label="物料搜索" v-model.trim="search" placeholder="物料编码、名称或规格" maxlength="100"/>
        <button>查询</button>
      </form>
      <select v-if="products.length" aria-label="选择物料" :value="product?.id" @change="changeProduct">
        <option v-for="p in products" :key="p.id" :value="p.id">{{ p.code }}　{{ p.name }}　{{ p.spec }}</option>
      </select>
      <template v-if="engineering && product">
        <select v-if="archive.length" aria-label="规程归档" :value="archived?.specId??''" @change="chooseArchive(($event.target as HTMLSelectElement).value)">
          <option value="">最新图版 V{{ latest?.version }}</option>
          <option v-for="spec in archive" :key="spec.specId" :value="spec.specId">规程 V{{ spec.specVersion }} · 图版 V{{ spec.version }} {{ spec.specId===active?.specId?'（生效中）':'（归档）' }}</option>
        </select>
        <label v-if="can('drawing.manage')" class="qw-upload">上传新图版
          <input type="file" accept="application/pdf,image/png,image/jpeg" aria-label="上传图纸" @change="upload"/>
        </label>
        <button v-if="latest && canSpec && canRead && !editing" class="qw-primary" @click="edit">编制规程 V{{ (active?.specVersion??0)+1 }}</button>
        <template v-if="editing">
          <button @click="chooseArchive(active?.drawingId===latest?.drawingId?active?.specId??'':'')">取消编制</button>
          <button class="qw-primary" :disabled="!valid" @click="publish">发布规程 V{{ (active?.specVersion??0)+1 }}</button>
        </template>
      </template>
    </fieldset>
    <div v-if="mode==='list'" class="qw-history">
      <label v-if="product" class="qw-filter"><input v-model="filterProduct" type="checkbox" :disabled="busy" @change="run(()=>list())"/>只看 {{ product.code }}　{{ product.name }}</label>
      <div class="qw-row qw-head"><span>物料</span><span>检验类型</span><span>模具号 / 炉批号</span><span>规程</span><span>开单时间</span><span>状态</span><span>操作</span></div>
      <button v-for="r in rows.slice(0,30)" :key="r.id" class="qw-row" :disabled="busy" @click="run(()=>detail(r.id))">
        <strong>{{ r.code }}　{{ r.name }}</strong><span>{{ r.purpose || '日常' }}</span>
        <span>{{ r.mold || '—' }} / {{ r.heat || '—' }}</span><span>V{{ r.version }}</span>
        <span>{{ formatDate(r.openedAt) }}</span><b :class="r.status">{{ status[r.status] }}</b>
        <span>{{ r.status==='DRAFT' && canRecord?'继续录入':'查看详情' }} →</span>
      </button>
      <p v-if="!rows.length">暂无检验单</p>
      <div class="qw-actions"><button :disabled="busy || historyPage===0" @click="run(()=>list(historyPage-1))">上一页</button>
        第 {{ historyPage+1 }} 页<button :disabled="busy || rows.length<=30" @click="run(()=>list(historyPage+1))">下一页</button></div>
    </div>
    <div v-else-if="!shown" class="qw-empty">
      <strong>{{ busy?'正在读取物料…':!product?'请查询物料':engineering?'该物料尚未发布图纸':'该物料尚无生效的日常检验规程' }}</strong>
      <p v-if="product">{{ engineering?'支持 PDF、PNG、JPEG 原件，每份不超过 10 MiB。':'请先在「图纸与气泡规程」中发布规程。' }}</p>
    </div>
    <template v-else>
      <MobileInspectionSheet v-if="mode==='sheet' && doc" :key="draftKey"
        :account-set-id="account" :inspection-key="draftKey" :items="markers" :samples="1"
        :page="page" :page-number="pageNumber" :page-count="shown.pages.length" :src="src"
        @dirty="dirty" :repository="repository" :signal="signal" :initial="doc.readings" :photo-count="doc.photos.length" @page="pageNumber=$event" />
      <div v-else class="qw-columns">
        <section class="qw-card qw-image">
          <div class="qw-line">
            <strong>图版 V{{ shown.version }}</strong>
            <span v-if="editing">点击图纸添加气泡，拖动调整位置</span>
            <span v-else-if="engineering">只读 · {{ archived?.specId===active?.specId && archived?'当前规程':'图纸存档' }}</span>
            <span v-else>日常规程 V{{ doc?.snapshot.specVersion || active?.specVersion }}</span>
            <select v-if="shown.pages.length>1" v-model.number="pageNumber" aria-label="图纸页">
              <option v-for="n in shown.pages.length" :value="n" :key="n">第 {{ n }} 页</option>
            </select>
            <span v-else>第 1 / 1 页</span>
          </div>
          <DrawingBalloonCanvas v-if="src" :page="page" :src="src" :markers="currentMarkers"
            :selected="selected" :editable="editing && !busy" @add="add" @move="move" @select="selected=$event" @rotate="rotate"/>
          <div v-else class="qw-empty">{{ canRead?'正在载入受控页图…':'查看页图需要图纸查看权限' }}</div>
        </section>
        <fieldset class="qw-card qw-side" :disabled="busy">
          <div class="qw-line">
            <strong>{{ engineering?'气泡规程':doc?'检验结果':'检验范围' }}　{{ points.length }} 项</strong>
            <span v-if="editing">编制中</span>
            <span v-else-if="engineering && archived">规程 V{{ archived.specVersion }} · 只读</span>
            <span v-else-if="!doc && !engineering">已选 {{ checked.length }} 项</span>
            <b v-else-if="doc" :class="doc.status">{{ status[doc.status] }}</b>
          </div>
          <div v-if="!engineering && !doc" class="qw-fields">
            <label>检验类型<select v-model="fields.purpose"><option v-for="k in purposes" :key="k">{{ k }}</option></select></label>
            <label v-for="(label,k) in labels" :key="k">{{ label }}<input v-model.trim="fields[k]" maxlength="100" :aria-label="label" placeholder="选填"/></label>
          </div>
          <div class="qw-items">
            <div v-if="!points.length" class="qw-empty">{{ editing?'在左侧图纸上点选第一个检验位置':'当前图版尚未编制规程' }}</div>
            <div v-for="item in points" :key="item.id" class="qw-item" :class="{selected:item.id===selected}" @click="focus(item)">
              <div class="qw-line">
                <label v-if="!engineering && !doc" class="qw-check" @click.stop>
                  <input type="checkbox" :value="item.id" v-model="checked" :aria-label="'抽检'+item.name"/>
                </label>
                <b class="qw-number">{{ item.bubble }}</b>
                <strong>{{ item.name || "未命名检验项" }}</strong>
                <span>{{ range(item)||'请填写有效公差' }}</span>
                <span>{{ item.samples }} 件</span>
                <button v-if="editing" @click.stop="remove(item)">移除</button>
              </div>
              <div v-if="engineering && !editing && item.kind === 'QUANTITATIVE' && 'nominal' in item" class="qw-nominal">
                名义值 {{ item.nominal }}　上偏差 {{ signedDeviation(item.upper) }}　下偏差 {{ signedDeviation(item.lower) }}
              </div>
              <template v-if="doc">
                <div v-for="r in doc.readings.filter(v=>v.id===item.id)" :key="r.sample+'-'+r.round" class="qw-reading">
                  <span>样件 {{ r.sample }}　{{ r.round?'复测 '+r.round:'初测' }}</span>
                  <strong>{{ item.kind==='QUALITATIVE'?'定性判定':r.value }}</strong>
                  <b :class="r.passed?'PASSED':'FAILED'">{{ r.passed?'合格':'不合格' }}</b>
                </div>
              </template>
              <div v-if="editing && selectedItem===item" class="qw-fields">
                <label>检验项<input v-model.trim="item.name" aria-label="检验项名称" maxlength="100" placeholder="如 孔径"/></label>
                <label>判定方式<select aria-label="判定方式" :value="rule(item)" @change="changeRule(item,($event.target as HTMLSelectElement).value)">
                  <option>双向偏差</option><option>仅上限</option><option>仅下限</option><option>定性</option>
                </select></label>
                <label>抽样件数<input v-model.number="item.samples" aria-label="抽样件数" type="number" min="1" max="10"/></label>
                <template v-if="item.kind==='QUANTITATIVE'">
                  <template v-if="'nominal' in item">
                    <label>名义值<input v-model.trim="item.nominal" maxlength="100"/></label>
                    <label>上偏差<input v-model.trim="item.upper" maxlength="100"/></label>
                    <label>下偏差<input v-model.trim="item.lower" maxlength="100"/></label>
                  </template>
                  <label v-else-if="item.minVal!=null">下限<input v-model.trim="item.minVal" maxlength="100"/></label>
                  <label v-else>上限<input v-model.trim="item.maxVal" maxlength="100"/></label>
                </template>
              </div>
            </div>
            <div class="qw-photos" v-if="photos.length">
              <strong>现场照片</strong><button v-for="url in photos" :key="url" @click="photoPreview=url"><img :src="url" alt="现场照片"/></button>
            </div>
          </div>
          <div v-if="!engineering && !doc" class="qw-bottom">
            <span>开单后锁定抽检范围和现场信息</span>
            <button class="qw-primary" :disabled="!canRecord || !checked.length" @click="openSheet">{{ canRecord?'开立检验单':'需要记录检验权限' }}</button>
          </div>
          <div v-if="doc" class="qw-bottom"><span>已保存 {{ doc.readings.length }} 条读数 · 现场照片 {{ doc.photos.length }} 张</span><span>只读</span></div>
        </fieldset>
      </div>
    </template>
    <Teleport to="body">
      <div v-if="photoPreview" ref="preview" class="qw-preview" role="dialog" aria-modal="true"
        aria-label="现场照片预览" @click.self="photoPreview=''">
        <img :src="photoPreview" alt="现场照片大图"/>
        <button type="button" @click="photoPreview=''">关闭</button>
      </div>
    </Teleport>
  </section>
</template>
