<script setup lang="ts">
import { permissionReason } from "../../shared/standards/permissions/permissionReason.ts"
import { PERMISSIONS } from "../../shared/standards/permissions/permissionCatalog.generated.ts"
import StatusBadge from "../../components/ui/StatusBadge.vue"
import AppLoading from "../../components/ui/AppLoading.vue"
import AppEmpty from "../../components/ui/AppEmpty.vue"
import { formatDateTime } from "../../shared/ui-constitution/dateFormat"
import { appFeedback } from "../../components/ui/useAppFeedback.ts";
import AppNumberInput from "../../components/ui/AppNumberInput.vue";
import AppSearchTagInput from "../../components/ui/AppSearchTagInput.vue"
import AppSearchEmpty from "../../components/ui/AppSearchEmpty.vue"
import ActionBar from "../../components/ActionBar.vue"
import { defineAction } from "../../components/actions/actionRegistry"
import ActionConfirm from "../../components/ActionConfirm.vue"
import { clearOperatorDrafts } from "./mobileDraftStore"
import SingleMaterialPicker from "../../shared/ui-constitution/SingleMaterialPicker.vue"
import TableCore, { type TableCoreColumn } from "../../components/table/TableCore.vue"
import StandardListPage from "../../components/StandardListPage.vue"
import FeedbackToast from "../../components/FeedbackToast.vue";
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue"
import { useSessionStore } from "../../stores/session"
import { clientUuid } from "../../services/clientUuid"
import { qualityApi, type Baseline, type Inspection, type InspectionTarget, type PointItem, type Product, type Row, type Spec } from "./qualityApi"
import { interval, signedDeviation } from "./tolerance"
import type { Balloon, Point, Rotation } from "./drawingCanvas"
import DrawingBalloonCanvas from "./DrawingBalloonCanvas.vue"
import MobileInspectionSheet, { type InspectionRepository } from "./MobileInspectionSheet.vue"
import { modalLayer } from "../workspace/overlayStack"
import "./workbench.css"

const searchBox = ref<InstanceType<typeof AppSearchTagInput>>()
const props=defineProps<{ historyRevision?:number; reserve?:(id:string)=>boolean; paused?:boolean; engineering?:boolean; mobile?:boolean; embedded?:boolean; publishedProduct?:{id:string}; target?:{id:string;summary:string};signal:AbortSignal }>()
const emit=defineEmits<{ inspect:[id?:string];removed:[id:string];release:[];desktop:[];mobile:[];published:[productId:string];logout:[];consumed:[];dirty:[value:boolean];writing:[value:boolean] }>()
const session=useSessionStore()
const account=session.accountSetId.value,operator=session.authenticatedUsername.value
const can=session.hasPermission
const canRead=computed(()=>can(PERMISSIONS.QUALITY_DRAWING_VIEW)), canSpec=computed(()=>can(PERMISSIONS.QUALITY_SPEC_MANAGE))
const canView=computed(()=>can(PERMISSIONS.QUALITY_INSPECTION_VIEW)), canRecord=computed(()=>can(PERMISSIONS.QUALITY_INSPECTION_RECORD))
let scope=new AbortController()
let writes=qualityApi(account,scope.signal)
let readScope=new AbortController()
let api=qualityApi(account,readScope.signal)
let readSeq=0
const latestRead=new Map<string,number>()
const accessKey=()=>JSON.stringify([session.accountSetId.value,session.authenticatedUsername.value,session.loginEpoch?.value,
  session.userRoleCode?.value,session.platformRoleCode?.value,session.isPlatformAdmin?.value,canView.value,canRecord.value,canRead.value,canSpec.value])
// Media, materials and the inspection list/detail may load independently.
function readGuard(channel="inspection"){
  const seq=++readSeq,key=accessKey(),signal=readScope.signal
  latestRead.set(channel,seq)
  return ()=>{
    signal.throwIfAborted()
    if(seq!==latestRead.get(channel) || key!==accessKey() || account!==session.accountSetId.value)
      throw new DOMException("读取已失效","AbortError")
  }
}
const deleteConfirm=ref<InstanceType<typeof ActionConfirm>>()
const stop=()=>{deleteConfirm.value?.cancel();readScope.abort();scope.abort()}
props.signal.addEventListener("abort",stop,{once:true})
onBeforeUnmount(()=>{stop();props.signal.removeEventListener("abort",stop);emit("writing",false)})
let refreshHistory=false
function renew(){
  stop()
  scope=new AbortController()
  writes=qualityApi(account,scope.signal)
  readScope=new AbortController()
  api=qualityApi(account,readScope.signal)
  reading.value=writing.value=false
}
const sheetDirty=ref(false)
function dirty(value:boolean){sheetDirty.value=value;emit("dirty",value)}
async function leave(){return !sheetDirty.value || await appFeedback.confirm({ title: "确认操作", message: "有未提交读数或照片，离开后照片需要补拍。确认离开？" })}
const searchingProduct=ref(false)
const productSearch = ref<InstanceType<typeof AppSearchTagInput>>()
const search=ref<string[]>([]),products=ref<Product[]>([]),product=ref<Product>(),baseline=ref<Baseline>()
const active=computed(()=>baseline.value?.activeInspection)
const latest=computed(()=>baseline.value?.latestDrawing)
const archive=ref<Spec[]>([]),archived=ref<Spec>(),editing=ref(false)
const mode=ref<"start"|"list"|"sheet"|"detail">(props.engineering || (props.mobile && canRecord.value)?"start":"list")
const rows=ref<Row[]>([]),historyPage=ref(0),doc=ref<Inspection>(),source=ref("")
const checked=ref<string[]>([]),items=ref<PointItem[]>([]),selected=ref("")
const selectedItem=computed(()=>items.value.find(i=>i.id===selected.value))
const pageNumber=ref(1),message=ref(""),failure=ref("")
const reading=ref(false),writing=ref(false)
const sheetBusy=ref(false)
// The initiating sheet already holds its lock when calling submit/discard.
const requestBusy=computed(()=>reading.value || writing.value)
const busy=computed(()=>requestBusy.value || sheetBusy.value)
const writeBusy=computed(()=>writing.value || sheetBusy.value)
watch(writeBusy,value=>emit("writing",value),{flush:"sync"})
const accessPending=ref(false)
const mediaEpoch=ref(0)
function goBack(){
  if(busy.value) return true
  if(mode.value!=="sheet" && mode.value!=="detail") return false
  void run(()=>list())
  return true
}
defineExpose({busy,writing:writeBusy,leave,goBack})
const status={DRAFT:"草稿",SUBMITTED:"已提交",PASSED:"合格",FAILED:"不合格",VOIDED:"已作废"}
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
  const pop=modalLayer(dialog,closePhoto)
  const app=document.getElementById("app")
  const inert=app?.inert??false
  if(app)app.inert=true
  cleanup(()=>{if(app)app.inert=inert;pop()})
},{flush:"post"})
const historySearch = ref<string[]>([]),historyStatus=ref("")
const historyDirty=ref(false)
watch(()=>props.historyRevision,()=>{historyDirty.value=true})
watch([historyDirty,busy,accessPending,()=>props.paused],([pending,locked,access,paused])=>{
  if(pending && !locked && !access && !paused && mode.value==="list"){
    historyDirty.value=false
    void run(()=>list(historyPage.value),reading,true)
  }
})
function openRow(row:Row){
  if(props.mobile)void run(()=>detail(row.id))
  else emit("inspect",row.id)
}
const historyColumns:TableCoreColumn[]=[
  {key:"reportNo",title:"报告编号",width:112}, {key:"code",title:"物料编码",width:118}, {key:"name",title:"物料名称",width:142},
  {key:"status",title:"状态",width:128},
  {key:"version",title:"规程",width:80}, {key:"openedAt",title:"开单时间",width:168},
  {key:"actions",title:"操作",width:146,align:"center"}
]
function historyCell(row:Row,{key}:TableCoreColumn){
  if(key==="status")return row.status==="DRAFT"?"草稿":row.status==="PASSED"||row.status==="FAILED"?"已审核 · "+status[row.status]:status[row.status]
  if(key==="version")return "V"+row.version
  if(key==="openedAt")return formatDate(row.openedAt)
  if(key==="actions")return ""
  return String(row[key as keyof Row] || "—")
}
function historyAttrs(row:Row){
  return {onClick:()=>openRow(row)}
}
function closePhoto(){if(!busy.value)photoPreview.value=""}
const title=computed(()=>props.engineering?"图纸与气泡规程":mode.value==="list"?"检验记录":mode.value==="detail"?"检验单详情":"检验报告")
const formatDate=(value?:string)=>value?formatDateTime(value):"历史记录"
const error=(e:unknown)=>{ if(!scope.signal.aborted && !(e instanceof Error && e.name==="AbortError")) failure.value=e instanceof Error?e.message:"操作失败，请刷新后重试" }
// Mobile navigation keeps the inspection sheet mounted. The draft uses props.signal,
// while these transient requests belong only to the visible workbench.
watch(()=>props.paused,paused=>{
  if(paused){
    stop()
    reading.value=false
    return
  }
  if(props.signal.aborted)return
  renew()
  if(accessPending.value)return
  if(refreshHistory || (props.embedded && mode.value==="list"))reloadHistory()
  else if(props.embedded && mode.value==="start")void run(start)
},{flush:"sync",immediate:props.paused})
watch([shown,pageNumber,canRead,()=>props.paused,mediaEpoch],async([drawing,n],_,cleanup)=>{
  const local=new AbortController()
  let stale=false,url=""
  src.value=""
  cleanup(()=>{local.abort();stale=true;if(url)URL.revokeObjectURL(url)})
  const file=drawing?.pages[n-1]
  if(props.paused || !canRead.value || !drawing || !file)return
  try{
    const check=readGuard("drawing")
    const blob=await api.blob("drawings/"+drawing.drawingId+"/files/"+file.id,local.signal)
    check()
    if(!stale)src.value=url=/* image-preview */ URL.createObjectURL(blob)
  }catch(e){if(!stale)error(e)}
},{flush:"sync"})
watch([doc,canView,()=>props.paused,mediaEpoch],async([d],_,cleanup)=>{
  const local=new AbortController()
  let stale=false
  const urls:string[]=[]
  photos.value=[];photoPreview.value=""
  cleanup(()=>{local.abort();stale=true;urls.forEach(url=>URL.revokeObjectURL(url))})
  if(props.paused || !canView.value || !d)return
  try{
    for(const id of d.photos){
      const check=readGuard("photos")
      const blob=await api.blob("inspections/"+d.id+"/photos/"+id,local.signal)
      check()
      if(stale)return
      urls.push(/* image-preview */ URL.createObjectURL(blob))
      photos.value=[...urls]
    }
  }catch(e){if(!stale)error(e)}
},{flush:"sync"})
async function run(work:()=>Promise<void>,lock=reading,preserveFailure=false){
  if(props.paused || busy.value)return
  const owner=scope
  lock.value=true;message.value=""
  if(!preserveFailure)failure.value=""
  try{await work()}catch(e){if(owner===scope)error(e)}finally{if(owner===scope)lock.value=false}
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
async function chooseArchive(id:string){
  if(editing.value && !await discard())return
  message.value=""
  loadSpec(archive.value.find(s=>s.specId===id))
}
async function discard(){
  if (!editing.value) return true
  const owner=scope, key=accessKey(), source=product.value
  const accepted=await appFeedback.confirm({ title: "确认操作", message: "放弃未发布的规程修改？", danger: true })
  return accepted && owner===scope && !owner.signal.aborted && !props.paused &&
    key===accessKey() && source===product.value && editing.value
}
async function loadProduct(p?:Product){
  checked.value=[];openPayload=""
  baseline.value=undefined;archive.value=[];product.value=p;loadSpec()
  if(!p)return
  const check=readGuard("product")
  const info=await api.versions(p.id)
  check()
  baseline.value=info
  checked.value=info.activeInspection?.items.map(i=>i.id)??[]
  if(props.engineering && (canSpec.value||canRead.value)){
    const archivedSpecs=await api.archive(p.id)
    check()
    archive.value=archivedSpecs
    loadSpec(info.activeInspection?.drawingId===info.latestDrawing?.drawingId?info.activeInspection??undefined:undefined)
  }
}
async function find(){
  if(editing.value && !await discard())return
  const check=readGuard("product")
  const results=await api.products(search.value)
  check()
  products.value=results
  await loadProduct()
  if(!results.length)message.value="没有匹配的物料"
}
async function changeProduct(event:Event){
  const el=event.target as HTMLSelectElement
  const id=el.value, owner=scope, from=product.value, key=accessKey()
  const target=products.value.find(p=>p.id===id)
  if ((editing.value && !await discard()) || owner!==scope || owner.signal.aborted || props.paused ||
      key!==accessKey() || busy.value || product.value!==from || (target && !products.value.includes(target))) {
    el.value=product.value?.id??""
    return
  }
  void run(()=>loadProduct(target))
}
async function upload(event:Event){
  const input=event.target as HTMLInputElement,file=input.files?.[0]
  input.value=""
  const target=product.value, version=latest.value?.version??0, owner=scope, key=accessKey()
  if(!file || !target || !canSpec.value || (editing.value && !await discard()))return
  const current=()=>scope===owner && !owner.signal.aborted && !props.paused && canSpec.value &&
    key===accessKey() && product.value?.id===target.id && (latest.value?.version??0)===version
  if(!current())return
  void run(async()=>{
    const drawing=await writes.upload(target.id,version,file)
    if(!current())return
    await loadProduct(target)
    if(canSpec.value&&canRead.value)edit()
    message.value="图版 V"+drawing.version+" 已发布"
  },writing)
}
function edit(){
  if(!canSpec.value)return
  message.value=""
  const copy=active.value?.drawingId===latest.value?.drawingId?active.value:undefined
  loadSpec(copy??undefined)
  archived.value=undefined
  editing.value=true;emit("dirty",true)
  if(items.value.length)focus(items.value[0])
}
watch(canSpec, allowed => {
  if (!allowed && editing.value && !writing.value) {
    const published = active.value?.drawingId === latest.value?.drawingId ? active.value ?? undefined : undefined
    loadSpec(published)
    message.value = "规程编制权限已撤销，已恢复已发布规程"
  }
}, { flush: "sync" })
const pointList=ref<HTMLElement>()
function locate(id:string){
  selected.value=id
  void nextTick(()=>pointList.value?.querySelector(".qw-item.selected")?.scrollIntoView({block:"nearest"}))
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
    const spec=await writes.publish(latest.value!,active.value?.specVersion??0,items.value)
    emit("published",spec.productId)
    await loadProduct(product.value)
    message.value="规程 V"+spec.specVersion+" 已发布，后续开单自动使用"
  },writing)
}
function show(d:Inspection,summary=""){
  dirty(false)
  pageNumber.value=1;selected.value="";rotations.value={}
  doc.value=d;source.value=summary
  mode.value=d.status==="DRAFT"&&canRecord.value?"sheet":"detail"
}
let openKey="",openPayload=""
function openSheet(){
  if(!canRecord.value || !product.value || !active.value || !checked.value.length)return
  const payload=JSON.stringify([active.value.specId,checked.value])
  if(openPayload!==payload){openPayload=payload;openKey=clientUuid()}
  void run(async()=>{
    const signal=scope.signal
    const opened=await writes.open(active.value!,checked.value,openKey)
    signal.throwIfAborted()
    show(opened)
    openPayload=""
  },writing)
}
const draftKey=computed(()=>JSON.stringify([operator,doc.value?.id,doc.value?.snapshot.specId,doc.value?.revision]))
function canRemove(target:InspectionTarget){
  return !props.signal.aborted && !accessPending.value && canRecord.value && target.canDelete===true && target.deleteRequiresReason===(target.status!=="DRAFT")
}
function httpStatus(e:unknown){
  return e instanceof Error && "status" in e ? Number(e.status) : 0
}
const deletionUnconfirmed="删除结果未确认，请刷新检验记录核对"
async function recheckRemoval(target:InspectionTarget){
  // A missing row can also mean lost access. Only a positive receipt may clear local drafts.
  const check=readGuard()
  target.canDelete=false
  const current=await api.detail(target.id).catch(e=>{
    if(httpStatus(e)===409)throw e
    check()
    if(httpStatus(e)!==404)throw Error(deletionUnconfirmed)
  })
  check()
  if(current && current.id===target.id && current.revision===target.revision && current.status===target.status)
    Object.assign(target,{canDelete:current.canDelete,deleteRequiresReason:current.deleteRequiresReason})
  if(mode.value==="list" || !current){
    const records=await historyRows(historyPage.value).catch(e=>{
      if(httpStatus(e)===409)throw e
      check()
      throw Error(deletionUnconfirmed)
    })
    check()
    rows.value=records
    if(!current && !records.some(row=>row.id===target.id)){
      if(!sheetDirty.value){mode.value="list";resetView()}
      failure.value="未收到删除回执，当前查不到该记录，请核对"
      throw Error(failure.value)
    }
  }
  throw Error("未收到删除回执，记录仍可见，请刷新后核对")
}
async function deleteInspection(target:InspectionTarget,reason?:string){
  const owner=scope,signal=owner.signal,fromSheet=mode.value==="sheet"
  let deleted=false
  writing.value=true
  try{
    const result=await writes.discard(target,reason)
    signal.throwIfAborted()
    deleted=result.deleted===true
  }catch(e){
    signal.throwIfAborted()
    const code=httpStatus(e)
    if(code>=400 && code<500 && code!==408 && code!==404)throw e
  }finally{if(owner===scope)writing.value=false}
  if(deleted){
    // The sheet first clears its saved draft and then emits discarded.
    if(!fromSheet)await afterRemoval(target.id)
    return
  }
  if(accessPending.value){
    // The queued access refresh can replace the scope before run catches this rejection.
    if(!fromSheet)failure.value=deletionUnconfirmed
    throw Error(deletionUnconfirmed)
  }
  sheetBusy.value=false
  try {
    await recheckRemoval(target)
  } catch(e) {
    if(props.signal.aborted || !(e instanceof Error) || e.name!=="AbortError")throw e
    if(!fromSheet)failure.value=deletionUnconfirmed
    throw new Error(deletionUnconfirmed)
  }
}
async function afterRemoval(id:string){
  clearOperatorDrafts(account,operator,id)
  rows.value=rows.value.filter(row=>row.id!==id)
  mode.value="list"
  resetView()
  message.value="检验记录已删除"
  const page=rows.value.length?historyPage.value:Math.max(0,historyPage.value-1)
  if(props.historyRevision!==undefined){historyPage.value=page;emit("removed",id)}
  else if(accessPending.value)historyPage.value=page
  else await list(page)
}
function confirmRemoval(target:Row|Inspection){
  if(!canRemove(target))return
  void run(async()=>{
    const owner=scope
    const name="snapshot" in target?target.snapshot.product?.code:target.code
    const reason=target.deleteRequiresReason
    const answer=await deleteConfirm.value?.ask(
      reason?`确认删除 ${name??""} ${status[target.status]}的检验记录？`:`确认删除 ${name??""} 的检验草稿和本机未提交的读数及照片？`,
      reason?{label:"删除原因",min:2,max:200}:false, "danger")
    if(!answer || owner!==scope || owner.signal.aborted || !canRemove(target))return
    if(props.reserve && !props.reserve(target.id))throw Error("该报告正在写入，请稍后删除")
    try{await deleteInspection(target,reason?answer:undefined)}
    finally{if(props.reserve)emit("release")}
  })
}
function sheetRemoved(key:string){
  const id=doc.value?.id
  if(!id || key!==draftKey.value || scope.signal.aborted)return
  sheetBusy.value=false
  void run(()=>afterRemoval(id))
}
const repository:InspectionRepository={
  async discard(tenant,key) {
    if (props.paused || tenant!==account || key!==draftKey.value || !doc.value || requestBusy.value || !canRemove(doc.value) || doc.value.status!=="DRAFT")
      throw Error("请重新打开可删除的检验草稿")
    failure.value=""
    const owner=scope
    reading.value=true
    try {
      await deleteInspection(doc.value)
    } catch(e) {
      if(!props.signal.aborted && e instanceof Error && e.name==="AbortError")throw new Error(deletionUnconfirmed)
      throw e
    } finally { if(owner===scope)reading.value=false }
  },
  async save(tenant,key,data,files){
    if(props.paused || tenant!==account || key!==draftKey.value || !doc.value || requestBusy.value || !canRecord.value)
      throw Error("请重新打开检验单")
    const owner=scope,d=doc.value
    writing.value=true
    try {
      const saved=await writes.save(d,data.requestId,data.readings.slice(d.readings.length),files)
      owner.signal.throwIfAborted()
      if(doc.value===d){show(saved);message.value="草稿已保存"}
    } finally { if(owner===scope)writing.value=false }
  },
  async submit(tenant,key,data,files){
    if(props.paused || tenant!==account || key!==draftKey.value || !doc.value || requestBusy.value)throw Error("请重新打开检验单")
    failure.value=""
    const owner=scope
    writing.value=true
    try{
      const d=doc.value
      const submitted=await writes.submit(d,data.requestId,data.readings.slice(d.readings.length),files)
      owner.signal.throwIfAborted()
      if(doc.value===d){
        if(canView.value)show(submitted)
        else {
          dirty(false)
          await start()
          message.value="检验单已提交 · "+status[submitted.status]
        }
      }
    }finally{if(owner===scope)writing.value=false}
  }
}
async function detail(id:string,summary=""){
  const check=readGuard()
  const record=await api.detail(id)
  check()
  show(record,summary)
}
function historyRows(n:number){
  return api.history(n,"",historySearch.value,historyStatus.value)
}
async function list(n=0){
  if(sheetDirty.value && !await leave())return
  const check=readGuard()
  let records=await historyRows(n)
  check()
  if(n && !records.length){records=await historyRows(--n);check()}
  mode.value="list";resetView();rows.value=records;historyPage.value=n
}
async function start(){
  if(sheetDirty.value && !await leave())return
  search.value=[];products.value=[]
  const signal=scope.signal
  await loadProduct()
  signal.throwIfAborted()
  mode.value="start"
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
// Role changes can alter delete access even when both permission codes stay the same.
function invalidateAccess(){
  accessPending.value=true
  deleteConfirm.value?.cancel()
  for(const row of rows.value)row.canDelete=false
  if(doc.value)doc.value.canDelete=false
  readScope.abort()
}
watch([()=>session.userRoleCode?.value,()=>session.platformRoleCode?.value,()=>session.isPlatformAdmin?.value,
  session.accountSetId,session.authenticatedUsername,()=>session.loginEpoch?.value,canRecord,canRead],()=>{
  if(!props.engineering)invalidateAccess()
},{flush:"sync"})
watch([accessPending,writeBusy,()=>props.paused],([pending,writingNow,paused])=>{
  if(!pending || writingNow || paused || props.signal.aborted || session.accountSetId.value!==account || session.authenticatedUsername.value!==operator)return
  renew()
  accessPending.value=false
  mediaEpoch.value++
  if(mode.value==="list"){
    void run(()=>list(historyPage.value),reading,true)
    return
  }
  const current=doc.value
  if(!current)return
  current.canDelete=false
  void run(async()=>{
    const check=readGuard()
    const fresh=await api.detail(current.id)
    check()
    if(current!==doc.value)return
    if(current.revision!==fresh.revision || current.status!==fresh.status)
      throw Error("版本或状态已变化，请刷新后核对")
    current.deleteRequiresReason=fresh.deleteRequiresReason
    current.canDelete=fresh.canDelete
  },reading,true)
})
watch(canView,allowed=>{
  if(props.engineering)return
  if(allowed && mode.value!=="list")return invalidateAccess()
  if(mode.value==="sheet" && canRecord.value && doc.value?.ownDraft){
    rows.value=[];source.value=""
    invalidateAccess()
    return
  }
  // A view grant controls the lifetime of reads, independently of the local draft lifetime.
  if(writeBusy.value)invalidateAccess()
  else {accessPending.value=false;renew()}
  historyStatus.value="";rows.value=[];historyPage.value=0
  message.value="";failure.value="";mode.value="list"
  resetView()
  if(!accessPending.value)reloadHistory()
},{flush:"sync"})
watch([()=>props.target,busy,()=>props.paused],async ([target,pending])=>{
  if(!target||pending||props.paused)return
  const owner=scope,key=accessKey(),sourceDoc=doc.value
  const accepted=canView.value && (!sheetDirty.value || await leave())
  if(props.target!==target)return
  emit("consumed")
  if(!accepted || owner!==scope || owner.signal.aborted || key!==accessKey() || props.paused ||
      !canView.value || busy.value || doc.value!==sourceDoc)return
  void run(()=>detail(target.id,target.summary))
},{immediate:true})
if(!props.target && mode.value==="list")reloadHistory()
</script>

<template>
  <section class="qw" :inert="paused" :class="{hand:mobile}" :data-mode="mode">
    <ActionConfirm ref="deleteConfirm" />
    <h2 v-if="!mobile && mode!=='list'" class="semantic-title">{{ title }}</h2>
    <div v-if="mobile || doc || source" class="qw-top">
      <h2 v-if="mobile && !embedded">现场检验</h2>
      <div v-if="doc && shown" class="qw-summary">
        <strong>{{ doc.snapshot.product?.code }} {{ doc.snapshot.product?.name }}<b v-if="embedded"><StatusBadge domain="quality" :status="doc.status" /></b></strong>
        <span>规程 V{{ doc.snapshot.specVersion }} · 图版 V{{ doc.snapshot.version }}</span>
        <span v-if="!mobile">{{ formatDate(doc.snapshot.openedAt) }}</span>
        <b v-if="!embedded"><StatusBadge domain="quality" :status="doc.status" /></b>
      </div>
      <span v-if="mobile" class="qw-muted">{{ session.tenantName.value }}</span>
      <span v-if="source" class="qw-source">协同待办　/　{{ source }}</span>
      <ActionBar desk v-if="!embedded || mode!=='sheet'" :actions="[
        defineAction('create', { label: '+ 新建检验单', visible: !engineering && mode!=='start' && (mobile || mode!=='list'), enabled: canRecord && !busy, title: canRecord ? undefined : permissionReason(PERMISSIONS.QUALITY_INSPECTION_RECORD), run: () => run(start) }),
        defineAction('showList', { visible: !engineering && mode!=='list' && (canView || canRecord), label: canView ? '检验记录' : '我的草稿', enabled: !busy, run: () => run(()=>list()) }),
        defineAction('delete', { visible: !!(mode==='detail' && doc && canRemove(doc)), enabled: !busy, run: () => doc && confirmRemoval(doc) }),
        defineAction('desktop', { visible: mobile && !embedded, enabled: !writing, run: async () => await leave() && emit('desktop') }),
        defineAction('logout', { visible: mobile && !embedded, enabled: !writing, run: async () => await leave() && emit('logout') })
      ]" />
    </div>
    <FeedbackToast :message="failure || (busy ? '处理中…' : message)" />
    <fieldset v-if="mode==='start'" :disabled="busy" class="qw-tools">
      <SingleMaterialPicker v-if="engineering" :key="product?.id || 'search'" :selected="product"
        :disabled="busy || paused" :maxlength="100" :search="(word,signal)=>api.products(word,signal)" @searching="searchingProduct=$event"
        @select="async item=>{if(await discard()) run(()=>loadProduct({...item,spec:item.spec??''}))}" />
      <form v-else @submit.prevent="productSearch?.submit()">
        <AppSearchTagInput ref="productSearch" v-model="search" aria-label="物料搜索" placeholder="物料编码、名称或规格"
          :disabled="busy" @input="products=[];loadProduct()" @query="run(find)" />
        <AppSearchEmpty v-if="!busy && !products.length && message==='没有匹配的物料'" :terms="search" @clear="productSearch?.clear()" />
        <ActionBar desk :actions="[defineAction('query', { enabled: !busy, run: () => productSearch?.submit() })]" />
      </form>
      <select v-if="!engineering && products.length" aria-label="选择物料" :value="product?.id ?? ''" @change="changeProduct">
        <option disabled value="">请选择物料（{{ products.length }} 项）</option>
        <option v-for="p in products" :key="p.id" :value="p.id">{{ p.code }}　{{ p.name }}　{{ p.spec }}</option>
      </select>
      <template v-if="engineering && product && !searchingProduct">
        <select v-if="archive.length" aria-label="规程归档" :value="archived?.specId??''" @change="chooseArchive(($event.target as HTMLSelectElement).value)">
          <option value="">最新图版 V{{ latest?.version }}</option>
          <option v-for="spec in archive" :key="spec.specId" :value="spec.specId">规程 V{{ spec.specVersion }} · 图版 V{{ spec.version }} {{ spec.specId===active?.specId?'（生效中）':'（归档）' }}</option>
        </select>
        <label v-if="can(PERMISSIONS.QUALITY_DRAWING_MANAGE)" class="qw-upload">上传新图版
          <input type="file" accept="application/pdf,image/png,image/jpeg" aria-label="上传图纸" @change="upload"/>
        </label>
        <ActionBar desk :actions="[
          defineAction('editSpec', { visible: !!latest && canSpec && canRead && !editing, label: '编制规程 V'+((active?.specVersion??0)+1), run: () => edit() }),
          defineAction('publishSpec', { visible: editing, enabled: valid, label: '发布规程 V'+((active?.specVersion??0)+1), run: () => publish() }),
          defineAction('clearSpec', { visible: editing, run: () => chooseArchive(active?.drawingId===latest?.drawingId?active?.specId??'':'') })
        ]" />
      </template>
    </fieldset>
    <section v-if="embedded && mode==='list'" class="mw-history">
      <div class="mw-row"><strong>{{ canView?'检验记录':'我的草稿' }}</strong>
        <button type="button" class="mw-link" :disabled="busy" @click="run(()=>list())">刷新</button>
      </div>
      <div v-for="row in rows.slice(0,30)" :key="row.id" class="mw-card">
        <button type="button" class="qw-open" :disabled="busy" @click="run(()=>detail(row.id))">
          <strong>{{ row.code }}　{{ row.name }}</strong>
          <small>{{ formatDate(row.openedAt) }} · <StatusBadge domain="quality" appearance="text" :status="row.status" /></small>
          <small>{{ row.status==='DRAFT' && canRecord?'继续录入':'查看详情' }}</small>
        </button>
        <button type="button" v-if="canRemove(row)" class="qw-delete" :disabled="busy" @click="confirmRemoval(row)">删除</button>
      </div>
      <p v-if="!rows.length && !busy">暂无检验单</p>
      <div class="mw-row">
        <button type="button" :disabled="busy || !historyPage" @click="run(()=>list(historyPage-1))">上一页</button>
        第 {{ historyPage+1 }} 页
        <button type="button" :disabled="busy || rows.length<=30" @click="run(()=>list(historyPage+1))">下一页</button>
      </div>
    </section>
    <StandardListPage v-else-if="mode==='list'" class="query-page qw-history" :title="canView?'检验报告列表':'检验报告列表 · 我的草稿'"
      :busy="busy" :switchable="false" :left-tree="false" :detail="false" :page="historyPage+1" :pages="historyPage+(rows.length>30?2:1)">
      <template #filters>
        <div class="query-tools">
          <AppSearchTagInput ref="searchBox" v-model="historySearch" :disabled="busy" aria-label="搜索检验报告" placeholder="报告编号、物料编码、名称或规格" @query="run(()=>list())" />
          <select v-if="canView" v-model="historyStatus" :disabled="busy" aria-label="检验报告状态" @change="run(()=>list())">
            <option value="">全部状态</option><option value="DRAFT">草稿</option>
            <option value="PASSED">已审核 · 合格</option><option value="FAILED">已审核 · 不合格</option><option value="VOIDED">已作废</option>
          </select>
          <ActionBar desk :actions="[
            defineAction('create', { visible: !mobile, enabled: canRecord, title: canRecord ? undefined : permissionReason(PERMISSIONS.QUALITY_INSPECTION_RECORD), label: '+ 新建检验单', run: () => emit('inspect') }),
            defineAction('query', { enabled: !busy, run: () => searchBox?.submit() })
          ]" />
        </div>
      </template>
      <TableCore :loading="busy" fill-last test-id="quality-history" :columns="historyColumns" :table-label="canView?'检验记录':'我的草稿'"
        :rows="rows.slice(0,30)" :row-key="row=>row.id" :row-attrs="historyAttrs" filter-scope="本页"
        :cell-title="historyCell" :filter-value="historyCell">
        <template #cell="{row,column}">
          <template v-if="column.key==='actions'">
            <AppButton size="xs" variant="link" type="button" :disabled="busy" @click.stop="openRow(row)">
              {{ row.status==='DRAFT' && canRecord?'继续录入':'查看详情' }}
            </AppButton>
            <AppButton size="xs" variant="link" tone="danger" type="button" v-if="canRemove(row)" :disabled="busy" @click.stop="confirmRemoval(row)">删除</AppButton>
          </template>
          <template v-else-if="column.key==='status'">
            <StatusBadge v-if="row.status==='PASSED' || row.status==='FAILED'" appearance="text" status="doc.AUDITED" />
            <StatusBadge appearance="text" domain="quality" :status="row.status" />
          </template>
          <template v-else>{{ historyCell(row,column) }}</template>
        </template>
        <template #overlay><AppEmpty variant="table" v-if="!rows.length && !busy" class="query-empty"><AppSearchEmpty :terms="historySearch" @clear="searchBox?.clear()">暂无检验单</AppSearchEmpty></AppEmpty></template>
      </TableCore>
      <!-- 记录接口以第 31 条表示还有下一页，不返回总数。 -->
      <footer class="list-pagination">
        <span>30条/页</span>
        <button type="button" :disabled="busy || historyPage===0" @click="run(()=>list(historyPage-1))">上一页</button>
        <span>第 {{ historyPage+1 }} 页</span>
        <button type="button" :disabled="busy || rows.length<=30" @click="run(()=>list(historyPage+1))">下一页</button>
      </footer>
    </StandardListPage>
    <AppLoading v-else-if="!shown && busy" variant="form-skeleton" label="正在读取物料" />
    <AppEmpty v-else-if="!shown" class="qw-empty">
      <strong>{{ !product?(engineering?'请查询物料':products.length?'请从查询结果中选择物料':'请先查询物料，再选择要检验的物料'):engineering?'该物料尚未发布图纸':'该物料尚无生效的日常检验规程' }}</strong>
      <p v-if="product">{{ engineering?'支持 PDF、PNG、JPEG 原件，每份不超过 10 MiB。':'请先在「图纸与气泡规程」中发布规程。' }}</p>
    </AppEmpty>
    <template v-else>
      <MobileInspectionSheet @busy="sheetBusy=$event" :embedded="embedded" :paused="paused" @discarded="sheetRemoved" :can-delete="canRemove(doc)" v-if="mode==='sheet' && doc" :key="draftKey"
        :account-set-id="account" :inspection-key="draftKey" :items="markers" :samples="1"
        :page="page" :page-number="pageNumber" :page-count="shown.pages.length" :src="src"
        @dirty="dirty" :repository="repository" :signal="signal" :initial="doc.readings" :photo-count="doc.photos.length" @page="pageNumber=$event" />
      <div v-else class="qw-columns">
        <section class="qw-card qw-image">
          <div class="qw-line">
            <strong>图版 V{{ shown.version }}</strong>
            <span v-if="editing" title="点击图纸添加气泡，拖动调整位置">标注中</span>
            <span v-else-if="engineering">{{ archived?.specId===active?.specId && archived?'当前规程':'图纸存档' }}</span>
            <span v-else>日常规程 V{{ doc?.snapshot.specVersion || active?.specVersion }}</span>
            <select v-if="shown.pages.length>1" v-model.number="pageNumber" aria-label="图纸页">
              <option v-for="n in shown.pages.length" :value="n" :key="n">第 {{ n }} 页</option>
            </select>
            <span v-else>第 1 / 1 页</span>
          </div>
          <DrawingBalloonCanvas v-if="src" :page="page" :src="src" :markers="currentMarkers"
            :selected="selected" :editable="editing && !busy" @add="add" @move="move" @select="locate" @rotate="rotate"/>
          <AppLoading v-else-if="canRead" class="qw-empty" variant="spinner" label="正在载入受控页图" />
          <AppEmpty v-else class="qw-empty" kind="no-permission" title="查看页图需要图纸查看权限" />
        </section>
        <fieldset class="qw-card qw-side" :disabled="busy">
          <div class="qw-line">
            <strong>{{ engineering?'气泡规程':doc?'检验结果':'检验范围' }}　{{ points.length }} 项</strong>
            <span v-if="editing">编制中</span>
            <span v-else-if="engineering && archived">规程 V{{ archived.specVersion }} · 只读</span>
            <span v-else-if="!doc && !engineering">已选 {{ checked.length }} 项</span>
            <StatusBadge v-else-if="doc" domain="quality" :status="doc.status" />
          </div>
          <div ref="pointList" class="qw-items">
            <AppEmpty v-if="!points.length" class="qw-empty">{{ editing?'在左侧图纸上点选第一个检验位置':'当前图版尚未编制规程' }}</AppEmpty>
            <div v-for="item in points" :key="item.id" class="qw-item" :class="{selected:item.id===selected}" @click="focus(item)">
              <div class="qw-line">
                <label v-if="!engineering && !doc" class="qw-check" @click.stop>
                  <input type="checkbox" :value="item.id" v-model="checked" :aria-label="'抽检'+item.name"/>
                </label>
                <b class="qw-number">{{ item.bubble }}</b>
                <strong>{{ item.name || "未命名检验项" }}</strong>
                <span>{{ range(item)||'请填写有效公差' }}</span>
                <span>{{ item.samples }} 件</span>
                <button type="button" v-if="editing" @click.stop="remove(item)">移除</button>
              </div>
              <div v-if="engineering && !editing && item.kind === 'QUANTITATIVE' && 'nominal' in item" class="qw-nominal">
                名义值 {{ item.nominal }}　上偏差 {{ signedDeviation(item.upper) }}　下偏差 {{ signedDeviation(item.lower) }}
              </div>
              <template v-if="doc">
                <div v-for="r in doc.readings.filter(v=>v.id===item.id)" :key="r.sample+'-'+r.round" class="qw-reading">
                  <span>样件 {{ r.sample }}　{{ r.round?'复测 '+r.round:'初测' }}</span>
                  <strong>{{ item.kind==='QUALITATIVE'?'定性判定':r.value }}</strong>
                  <StatusBadge domain="quality" :status="r.passed ? 'PASS' : 'FAIL'" />
                </div>
              </template>
              <div v-if="editing && selectedItem===item" class="qw-fields">
                <label>检验项<input v-model.trim="item.name" aria-label="检验项名称" maxlength="100" placeholder="如 孔径"/></label>
                <label>判定方式<select aria-label="判定方式" :value="rule(item)" @change="changeRule(item,($event.target as HTMLSelectElement).value)">
                  <option>双向偏差</option><option>仅上限</option><option>仅下限</option><option>定性</option>
                </select></label>
                <label>抽样件数<AppNumberInput v-model.number="item.samples" aria-label="抽样件数" :decimals="0" min="1" max="10" /></label>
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
              <strong>现场照片</strong><button type="button" v-for="url in photos" :key="url" @click="photoPreview=url"><img :src="url" alt="现场照片"/></button>
            </div>
          </div>
          <div v-if="mobile && !engineering && !doc" class="qw-bottom">
            <button type="button" class="qw-primary" data-kind="primary"  :title="canRecord ? '开单后锁定抽检范围' : permissionReason(PERMISSIONS.QUALITY_INSPECTION_RECORD)" :disabled="!canRecord || !checked.length" @click="openSheet">{{ canRecord?'开立检验单':'需要记录检验权限' }}</button>
          </div>
          <div v-if="doc" class="qw-bottom"><span>已保存 {{ doc.readings.length }} 条读数 · 现场照片 {{ doc.photos.length }} 张</span><span>只读</span></div>
        </fieldset>
      </div>
    </template>
    <Teleport to="body">
      <div v-if="photoPreview" ref="preview" class="qw-preview" role="dialog" aria-modal="true"
        aria-label="现场照片预览" @click.self="closePhoto">
        <img :src="photoPreview" alt="现场照片大图"/>
        <ModalClose :disabled="busy" @close="closePhoto" />
      </div>
    </Teleport>
  </section>
</template>
