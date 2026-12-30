<script setup lang="ts">
import { formatOutputFilename } from "../../services/outputPipeline.ts"
import { permissionReason } from "../../shared/standards/permissions/permissionReason.ts"
import { PERMISSIONS } from "../../shared/standards/permissions/permissionCatalog.generated.ts"
import StatusStamp from "../../components/ui/StatusStamp.vue"
import StatusBadge from "../../components/ui/StatusBadge.vue"
import AppEmpty from "../../components/ui/AppEmpty.vue"
import AppLoading from "../../components/ui/AppLoading.vue"
import { formatDate, formatDateTime } from "../../shared/ui-constitution/dateFormat"
import { appFeedback } from "../../components/ui/useAppFeedback.ts";
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue"
import ActionConfirm from "../../components/ActionConfirm.vue"
import FeedbackToast from "../../components/FeedbackToast.vue"
import SettingsDialog from "../../components/SettingsDialog.vue"
import { defineAction } from "../../components/actions/actionRegistry"
import ActionBar from "../../components/ActionBar.vue"
import SingleMaterialPicker from "../../shared/ui-constitution/SingleMaterialPicker.vue"
import { useSessionStore } from "../../stores/session"
import { clientUuid } from "../../services/clientUuid"
import { printSheets } from "../print/printBridge"
import "../print/printRenderer.css"
import "../print/printControls.css"
import DrawingBalloonCanvas from "./DrawingBalloonCanvas.vue"
import InspectionPaper from "./InspectionPaper.vue"
import { clearOperatorDrafts } from "./mobileDraftStore"
import { compressPhoto, photoLimit } from "./photoCompressor"
import { qualityApi, type Inspection, type Product, type Spec } from "./qualityApi"
import { collect, judgment, reportActions, sampleRows, standard, stateLabel, verdict, type Sample } from "./reportModel"
import "./inspectionReport.css"

const props=defineProps<{reportId?:string;active?:boolean;signal:AbortSignal;paused:boolean;summary?:string;publishedProduct?:{id:string}}>()
const emit=defineEmits<{bound:[doc:Inspection,changed:boolean];dirty:[value:boolean];writing:[value:boolean];removed:[id:string];create:[];completed:[]}>()
const session=useSessionStore()
const account=session.accountSetId.value,operator=session.authenticatedUsername.value
const record=computed(()=>session.hasPermission(PERMISSIONS.QUALITY_INSPECTION_RECORD))
const view=computed(()=>session.hasPermission(PERMISSIONS.QUALITY_INSPECTION_VIEW))
const drawing=computed(()=>session.hasPermission(PERMISSIONS.QUALITY_DRAWING_VIEW))
const scope=new AbortController()
const signal=AbortSignal.any([scope.signal,props.signal])
const api=qualityApi(account,signal)
const doc=ref<Inspection>(),product=ref<Product>(),spec=ref<Spec>()
const rows=ref<Sample[]>([]),checked=ref<string[]>([]),remark=ref("")
const page=ref(1),focus=ref(""),filter=ref("全部"),editingKey=ref("")
const attempt=ref(0)
const writing=ref(false),reading=ref(false),dirty=ref(false),stale=ref(false),message=ref("")
const confirm=ref<InstanceType<typeof ActionConfirm>>()
const voiding=ref(false),reason=ref(""),preview=ref(false),printing=ref(false),printed=ref("")
const paper=ref<HTMLElement>()
const keep=ref<string[]>([]),uploads=ref<{itemId:string;blob:Blob;url:string}[]>([])
const photoUrls=ref<Record<string,string>>({}),photoItem=ref(""),photoPreview=ref("")
const checkingPrint=ref(false),pendingOpen=ref(false)
let opening:{send:()=>Promise<Inspection>;key:string}|undefined
const locked=computed(()=>pendingOpen.value || checkingPrint.value || writing.value || reading.value || props.paused || stale.value || !!props.reportId && !doc.value)
const editable=computed(()=>!locked.value && record.value && (!doc.value || doc.value.status==="DRAFT"))
const actions=computed(()=>reportActions(doc.value,{record:record.value,view:view.value},locked.value,dirty.value,!!spec.value && !!checked.value.length))
const selected=computed(()=>new Set(checked.value))
const stats=computed(()=>spec.value?.items.filter(i=>selected.value.has(i.id)).map(i=>{
  const results=rows.value.filter(r=>r.item===i).map(judgment)
  return results.some(v=>v==="INVALID" || v==="PENDING")?"PENDING":results.includes("FAIL")?"FAIL":"PASS"
})??[])
const visible=computed(()=>rows.value.filter(row=>filter.value==="全部" || row.key===editingKey.value || selected.value.has(row.item.id) &&
  (filter.value==="超差"?judgment(row)==="FAIL":!["PASS","FAIL"].includes(judgment(row)))))
const markers=computed(()=>spec.value?.items.filter(i=>i.page===page.value).map(i=>({...i,nx:i.x,ny:i.y}))??[])
const imagePage=computed(()=>{
  const sheet=spec.value?.pages[page.value-1]
  return {naturalWidth:sheet?.width??1,naturalHeight:sheet?.height??1,rotation:markers.value[0]?.rotation??0}
})
const image=ref(""),grid=ref<HTMLElement>()
const sourceId=props.reportId
let requestId=clientUuid(),lastIntent="",disposePrint:(()=>void)|undefined
function changed(){if(!pendingOpen.value){dirty.value=true;requestId=clientUuid()}}
watch(dirty,value=>emit("dirty",value),{flush:"sync"})
watch(writing,value=>emit("writing",value),{flush:"sync"})
function failure(e:unknown){
  if(!signal.aborted && !(e instanceof Error && e.name==="AbortError"))message.value=e instanceof Error?e.message:"操作失败，请重试"
}
function clearPhotos(){
  uploads.value.forEach(p=>URL.revokeObjectURL(p.url))
  uploads.value=[];photoPreview.value=""
}
function bind(result:Inspection,updated:boolean){
  if(!result.snapshot || !view.value && (result.status!=="DRAFT" || !result.ownDraft)){
    // A submit receipt or a late response after loss of view permission cannot become a readable report.
    dirty.value=false
    emit("completed")
    return false
  }
  doc.value=result
  dirty.value=false;stale.value=false;requestId=clientUuid()
  clearPhotos()
  product.value=result.snapshot.product
  spec.value=result.snapshot
  checked.value=result.snapshot.items.map(i=>i.id)
  rows.value=sampleRows(result.snapshot.items,result.readings)
  remark.value=result.report?.remark??""
  keep.value=[...result.photos]
  filter.value="全部"
  emit("bound",result,updated)
  return true
}
let readToken=0
async function reload(){
  const id=doc.value?.id || sourceId
  if(!id || props.paused || signal.aborted)return
  const token=++readToken
  reading.value=true
  try{
    const fresh=await api.detail(id)
    if(token!==readToken || signal.aborted)return
    if(fresh.id!==id)throw Error("报告编号不一致，请重新打开")
    message.value=""
    if(!dirty.value)bind(fresh,false)
    else if(fresh.revision===doc.value?.revision && fresh.status===doc.value.status) {
      doc.value=fresh;stale.value=false;emit("bound",fresh,false)
    } else throw Error("报告已变化，已保留本页输入，请核对后重新打开")
  }catch(e){if(token===readToken){stale.value=true;failure(e)}}
  finally{if(token===readToken)reading.value=false}
}
async function choose(item:Product){
  if(!editable.value || doc.value)return
  if(product.value && (rows.value.some(r=>r.value) || uploads.value.length) && !await appFeedback.confirm({ title: "确认操作", message: "更换物料将清空当前读数和照片，确定更换？", danger: true })){
    product.value={...product.value};return
  }
  if (!editable.value || doc.value || signal.aborted) return
  clearPhotos()
  product.value=item;spec.value=undefined;checked.value=[];rows.value=[]
  page.value=1;focus.value="";filter.value="全部";message.value=""
  const token=++readToken
  reading.value=true
  try{
    const info=await api.versions(item.id)
    if(token!==readToken || signal.aborted)return
    if(!info.activeInspection)throw Error("该物料尚无生效规程，请先在图纸与气泡规程中发布")
    spec.value=info.activeInspection
    checked.value=spec.value.items.map(i=>i.id)
    rows.value=sampleRows(spec.value.items,[])
    changed()
  }catch(e){if(token===readToken)failure(e)}
  finally{if(token===readToken)reading.value=false}
}
let printEpoch=0
let printAbort:AbortController|undefined
const printDoc=ref<Inspection>()
function closePrint(){
  ++printEpoch
  printAbort?.abort();printAbort=undefined
  checkingPrint.value=false;printing.value=false;preview.value=false;printDoc.value=undefined
  disposePrint?.();disposePrint=undefined
}
watch(()=>props.active,active=>{if(active===false)closePrint()},{flush:"sync"})
async function verifyPrint(confirming:boolean){
  const current=doc.value
  if(!current || props.active===false || printing.value || !actions.value.some(a=>a.key==="print" && a.enabled && a.visible))return
  const epoch=++printEpoch
  const controller=printAbort=new AbortController()
  checkingPrint.value=true
  try{
    const fresh=await api.detail(current.id,controller.signal)
    if(signal.aborted || epoch!==printEpoch)return
    if(current!==doc.value || !fresh.reportNo || fresh.reportNo!==current.reportNo || fresh.id!==current.id ||
      fresh.status!==current.status || fresh.revision!==current.revision ||
      !view.value && !(record.value && fresh.status==="DRAFT" && fresh.ownDraft)){
      stale.value=true
      throw Error("报告已变化，已停止打印。请核对最新状态，本页输入已保留")
    }
    printDoc.value=fresh
    printed.value=formatDateTime(new Date())
    preview.value=true
    if(!confirming)return
    await nextTick()
    if(epoch!==printEpoch || !paper.value || !preview.value || signal.aborted)return
    printing.value=true
    disposePrint=printSheets(paper.value,(failed,reason)=>{
      if(epoch!==printEpoch)return
      printing.value=false
      if(failed && !signal.aborted){
        closePrint()
        message.value=reason || "打印未完成，请重试"
      }
    },{width:210,height:297,marginMm:12,title:formatOutputFilename({title:"检验报告",billNo:fresh.reportNo,ext:"pdf"})})
  }catch(e){
    if(epoch!==printEpoch || signal.aborted)return
    closePrint()
    if((e as {accountConflict?:boolean}).accountConflict){failure(e);return}
    const code=(e as {status?:number}).status
    if(code===403 || code===404 || code===409){
      stale.value=true
      message.value="报告已删除、发生变化或无权查看，已停止打印并保留本页输入"
    }else failure(e)
  }finally{if(epoch===printEpoch){checkingPrint.value=false;printAbort=undefined}}
}
onBeforeUnmount(()=>{scope.abort();closePrint();clearPhotos();emit("writing",false)})
watch(()=>props.publishedProduct,p=>{
  if(p && !doc.value && p.id===product.value?.id)message.value="规程已更新，请重新选择物料核对检验范围"
})
const refresh=ref(false)
watch([view,record,session.userRoleCode,session.platformRoleCode,session.isPlatformAdmin,()=>props.paused],()=>{
  confirm.value?.cancel();voiding.value=false;closePrint();photoPreview.value=""
  if(doc.value || sourceId){++readToken;reading.value=false;refresh.value=true}
},{flush:"sync"})
watch([refresh,writing,()=>props.paused],([pending,saving,paused])=>{
  if(pending && !saving && !paused){refresh.value=false;void reload()}
})
if(sourceId)void reload()
watch([spec,page,drawing,()=>props.paused],async ([s,n,allowed,paused],_,cleanup)=>{
  image.value=""
  const file=s?.pages[n-1]
  if(!file || !s || !allowed || paused)return
  let url=""
  const controller=new AbortController()
  cleanup(()=>{controller.abort();if(url)URL.revokeObjectURL(url)})
  try{
    const blob=await api.blob("drawings/"+s.drawingId+"/files/"+file.id,controller.signal)
    if(!controller.signal.aborted)image.value=url=/* image-preview */ URL.createObjectURL(blob)
  }catch(e){failure(e)}
},{immediate:true})
watch([doc,view,()=>props.paused],async ([d,allowed,paused],_,cleanup)=>{
  photoUrls.value={};photoPreview.value=""
  if(!d || !allowed || paused)return
  const controller=new AbortController(),urls:string[]=[]
  cleanup(()=>{controller.abort();urls.forEach(u=>URL.revokeObjectURL(u))})
  try{
    for(const id of d.photos){
      const blob=await api.blob("inspections/"+d.id+"/photos/"+id,controller.signal)
      if(controller.signal.aborted)return
      const url=/* image-preview */ URL.createObjectURL(blob)
      urls.push(url);photoUrls.value[id]=url
    }
  }catch(e){failure(e)}
},{flush:"sync"})
async function addPhoto(e:Event){
  const input=e.target as HTMLInputElement,file=input.files?.[0]
  input.value=""
  if(!file || !editable.value || uploads.value.length+keep.value.length>=photoLimit)return
  writing.value=true
  try{
    const blob=await compressPhoto(file)
    if(!signal.aborted){uploads.value.push({itemId:photoItem.value,blob,url:/* image-preview */ URL.createObjectURL(blob)});changed()}
  }catch(e){failure(e)}finally{writing.value=false}
}
const fileInput=ref<HTMLInputElement>()
function capture(row:Sample){
  photoItem.value=row.item.id;fileInput.value?.click()
}
function removePhoto(index:number){
  if(!editable.value)return
  if(index<keep.value.length)keep.value.splice(index,1)
  else URL.revokeObjectURL(uploads.value.splice(index-keep.value.length,1)[0].url)
  changed()
}
const canvas=ref<InstanceType<typeof DrawingBalloonCanvas>>()
function highlight(row:Sample){
  focus.value=row.item.id;page.value=row.item.page
  void nextTick(()=>canvas.value?.center(row.item.id,true))
}
async function locate(id:string){
  filter.value="全部";focus.value=id
  await nextTick()
  const index=visible.value.findIndex(row=>row.item.id===id)
  const tr=grid.value?.querySelectorAll(".ir-row")[index]
  tr?.scrollIntoView({block:"nearest"})
  tr?.querySelector<HTMLElement>(".ir-value:enabled")?.focus({preventScroll:true})
}
function step(event:KeyboardEvent){
  if(event.isComposing || event.keyCode===229 || event.ctrlKey || event.altKey)return
  const inputs=Array.from(grid.value?.querySelectorAll<HTMLElement>(".ir-value:enabled")??[])
  const next=inputs[inputs.indexOf(event.target as HTMLElement)+(event.shiftKey?-1:1)]
  if(next){event.preventDefault();next.focus()}
}
function toggle(id:string,event:Event){
  if(doc.value || !editable.value)return
  if(selected.value.has(id)){
    if(uploads.value.some(p=>p.itemId===id) || rows.value.some(r=>r.item.id===id && r.value)){
      ;(event.target as HTMLInputElement).checked=true
      message.value="请先清空该项的读数和照片，再取消勾选";return
    }
    checked.value=checked.value.filter(key=>key!==id)
  }else checked.value.push(id)
  changed()
}
async function persist(key:string,send:()=>Promise<Inspection>){
  let result:Inspection
  try{
    result=await send()
    signal.throwIfAborted()
  }catch(e){
    const {status,accountConflict}=e as {status?:number;accountConflict?:boolean}
    const terminal=accountConflict || status===403 || status===404 || status===409
    // A late error on replay cannot prove that the initial write was rejected.
    if(!doc.value && !signal.aborted && (pendingOpen.value || terminal || !status || status===408 || status>=500)){
      opening={key,send}
      pendingOpen.value=true
      if(terminal){failure(e);return}
      message.value="开单结果未确认，请核对原操作。系统将使用原请求重试，请勿重复开单"
      return
    }
    throw e
  }
  opening=undefined;pendingOpen.value=false
  if(!bind(result,true))return
  message.value=key==="audit"?"审核完成 · "+verdict(result):"草稿已保存"
  if(key==="saveNew")emit("create")
}
async function retryOpening(){
  if(!opening || writing.value || props.paused || !record.value || signal.aborted)return
  writing.value=true
  try{await persist(opening.key,opening.send)}
  catch(e){failure(e)}
  finally{writing.value=false}
}
async function act(key:string){
  if(!actions.value.some(a=>a.key===key && a.enabled && a.visible!==false))return
  const current=doc.value
  message.value=""
  if(key==="print")return verifyPrint(false)
  if(key==="saveNew" && !dirty.value){emit("create");return}
  if(key==="void" && !voiding.value){reason.value="";voiding.value=true;return}
  const version=readToken
  try{
    if(key==="delete" && current){
      const answer=await confirm.value?.ask(current.deleteRequiresReason?"删除后将无法查看这张报告，确定删除？":"确定删除检验草稿及本机未保存的读数和照片？",
        current.deleteRequiresReason?{label:"删除原因",min:2,max:200}:false, "danger")
      if(!answer || version!==readToken || locked.value || signal.aborted)return
      writing.value=true
      try{
        const receipt=await api.discard(current,current.deleteRequiresReason?answer:undefined)
        if(!receipt.deleted)throw Error("删除结果未确认")
        signal.throwIfAborted()
        clearOperatorDrafts(account,operator,current.id)
        emit("removed",current.id)
      }catch(e){
        if(signal.aborted)return
        const status=(e as {status?:number}).status
        if(status && status<500 && status!==404 && status!==408)throw e
        await reload()
        message.value="未收到删除回执，已保留本机输入，请刷新列表核对"
      }
      return
    }
    if((key==="void" || key==="unaudit") && current){
      if(key==="unaudit" && !await confirm.value?.ask("反审核后可重新录入，未处理的不合格待办将取消。确定反审核？"))return
      if(version!==readToken || locked.value || signal.aborted)return
      voiding.value=false;writing.value=true
      const result=await api.change(current,key,reason.value)
      signal.throwIfAborted()
      bind(result,true)
      return
    }
    if(!spec.value || !checked.value.length){
      attempt.value++
      message.value=!product.value ? "请先选择物料" : !spec.value ? "该物料暂无有效检验规程" : "请至少选择一项检验项目"
      return
    }
    const audit=key==="audit"
    const values=collect(rows.value.filter(r=>selected.value.has(r.item.id)),audit)
    writing.value=true
    if(lastIntent!==key){requestId=clientUuid();lastIntent=key}
    const send=await api.preparePersist(current,spec.value,checked.value,audit?"submit":"save",requestId,values,remark.value,keep.value,uploads.value)
    signal.throwIfAborted()
    await persist(key,send)
  }catch(e){failure(e)}
  finally{writing.value=false}
}
</script>

<template>
  <section class="inspection-report" data-testid="inspection-report">
    <ActionConfirm ref="confirm"/>
    <header class="ir-bar">
      <h2>检验报告</h2><span class="ir-no" :title="doc?.reportNo">{{ doc?.reportNo || (reportId?'读取中':'自动编号') }}</span>
      <StatusStamp :status="stateLabel(doc?.status)" />
      <StatusBadge domain="quality" :status="verdict(doc)" />
      <ActionBar desk :actions="actions" @action="act"/>
    </header>
    <div class="ir-fields">
      <div><span>物料编码</span>
        <SingleMaterialPicker v-if="!reportId && !doc" show-trigger :selected="product" :disabled="!editable" :maxlength="100"
          :search="(word,local)=>api.products(word,local)" @select="p=>choose({...p,spec:p.spec??''})"/>
        <output v-else>{{ product?.code }}</output>
      </div>
      <div><span>物料名称</span><output :title="product?.name">{{ product?.name }}</output></div>
      <div><span>规格型号</span><output :title="product?.spec">{{ product?.spec }}</output></div>
      <div><span>图版 / 规程</span><output><template v-if="spec">图版 V{{ spec.version }} · 规程 V{{ spec.specVersion }}</template></output></div>
      <div><span>检验员</span><output>{{ doc?doc.snapshot.inspector || '未记录':session.userName.value }}</output></div>
      <div><span>检验日期</span><output>{{ doc?.snapshot.openedAt?formatDate(doc.snapshot.openedAt, {timeZone:session.accountTimeZone.value}):session.accountToday.value }}</output></div>
      <label><span>单据备注</span><textarea rows="1" v-model="remark" :readonly="!editable" maxlength="500" @input="changed"></textarea></label>
    </div>
    <FeedbackToast v-if="!pendingOpen" :message="message" :attempt="attempt" :persistent="stale"/>
    <div v-if="pendingOpen" class="ir-notice" role="alert">
      {{ message || "开单结果未确认，核对后可继续操作。" }}
      <button type="button" class="uc-btn" :title="record ? undefined : permissionReason(PERMISSIONS.QUALITY_INSPECTION_RECORD)" :disabled="writing || paused || !record" @click="retryOpening">核对原操作</button>
    </div>
    <div v-if="stale && doc" class="ir-notice">
      当前报告需要重新核对，已保留本页输入。
      <button type="button" class="uc-btn" :disabled="reading || writing || paused" @click="reload">重新读取</button>
    </div>
    <div v-if="summary && view" class="ir-notice">协同待办　{{ summary }}</div>
    <div v-if="doc?.report?.voidReason" class="ir-notice">作废原因　{{ doc.report.voidReason }}</div>
    <AppLoading v-if="!spec && reading" variant="form-skeleton" label="正在读取" />
    <AppEmpty v-else-if="!spec" class="ir-empty">
      <svg aria-hidden="true" width="68" height="68" viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round">
        <path d="M11 8h29l10 10v13M40 8v11h10M11 8v47h20M19 22h13M19 29h17M19 36h8"/>
        <circle cx="42" cy="42" r="11"/><path d="m50 50 9 9m-22-17 4 4 6-8"/>
      </svg>
      <p>{{ reportId?'无法读取该报告，请核对权限或单据状态':product?'未加载规程，请核对物料或重新选择':'请先在上方选择物料编码，系统将自动加载工程图纸与气泡检验项' }}</p>
      <button type="button" v-if="reportId && !reading" class="uc-btn" @click="reload">重新读取</button>
    </AppEmpty>
    <div v-else class="ir-work">
      <div class="ir-drawing">
        <DrawingBalloonCanvas ref="canvas" v-if="image" :page="imagePage" :src="image" :markers="markers" :selected="focus" @select="locate">
          <button type="button" :disabled="page===1" @click="page--">上一页</button>
          <span>{{ page }} / {{ spec.pages.length }}</span>
          <button type="button" :disabled="page>=spec.pages.length" @click="page++">下一页</button>
        </DrawingBalloonCanvas>
        <AppLoading v-else-if="drawing" class="ir-empty" variant="spinner" label="正在读取图纸" />
        <AppEmpty v-else class="ir-empty" kind="no-permission" title="查看页图需要图纸查看权限" />
      </div>
      <section class="ir-items">
        <div class="ir-progress">
          <span>共 {{ spec.items.length }} 项 · 已选 {{ stats.length }} 项 · 已录 {{ stats.filter(v=>v!=='PENDING').length }}/{{ stats.length }}</span>
          <span>合格 {{ stats.filter(v=>v==='PASS').length }} / 不合格 {{ stats.filter(v=>v==='FAIL').length }}</span>
          <nav><button type="button" v-for="option in ['全部','未录','超差']" :key="option" :aria-pressed="filter===option" @click="filter=option">{{ option }}</button></nav>
        </div>
        <div class="ir-grid uc-grid" ref="grid" role="table" aria-label="检验明细">
          <div class="uc-row uc-head" role="row">
            <span v-for="label in ['选','气泡号','检验项目与公差','实测值','判定','照片']" :key="label" role="columnheader">{{ label }}</span>
          </div>
          <div class="uc-row ir-row" role="row" v-for="row in visible" :key="row.key" :class="{current:focus===row.item.id}" @click="highlight(row)" @focusin="highlight(row)">
                <div role="cell"><input type="checkbox" :checked="selected.has(row.item.id)" :aria-label="'抽检'+row.item.name" :disabled="!!doc || !editable" @change="toggle(row.item.id,$event)"/></div>
                <div role="cell">{{ row.item.bubble }}</div>
                <div role="cell"><strong>{{ row.item.name }}<template v-if="row.item.samples>1"> · 样件 {{ row.sample }}</template></strong><small v-for="line in standard(row.item)" :key="line">{{ line }}</small>
                  <small v-for="r in row.rounds.slice(0,-1)" :key="r.round">{{ r.round?'复测 '+r.round:'初测' }} · {{ row.item.kind==='QUALITATIVE'?'不合格':r.value }}</small>
                </div>
                <div role="cell" @focusin="editingKey=row.key" @focusout="editingKey=''">
                  <select v-if="row.item.kind==='QUALITATIVE'" class="ir-value" v-model="row.value" :disabled="!editable || !selected.has(row.item.id)" :aria-label="row.item.name+' 样件'+row.sample" @change="changed" @keydown.enter="step" @keydown.tab="step">
                    <option value="">请选择</option><option value="PASS">合格</option><option value="FAIL">不合格</option>
                  </select>
                  <input v-else class="ir-value" v-model.trim="row.value" :disabled="!editable || !selected.has(row.item.id)" maxlength="100" inputmode="decimal" :aria-label="row.item.name+' 样件'+row.sample" @input="changed" @keydown.enter="step" @keydown.tab="step"/>
                </div>
                <div role="cell"><StatusBadge domain="quality" appearance="text" :status="selected.has(row.item.id) ? judgment(row) : 'UNSELECTED'" /></div>
                <div role="cell">
                  <button type="button" class="ir-camera" :title="record ? undefined : permissionReason(PERMISSIONS.QUALITY_INSPECTION_RECORD)" :aria-label="'添加照片 '+row.item.name" :disabled="!editable || !selected.has(row.item.id) || keep.length+uploads.length>=photoLimit" @click="capture(row)">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M3 7h4l2-3h6l2 3h4v13H3Z"/><circle cx="12" cy="13" r="4"/></svg>
                  </button>
                </div>
          </div>
          <AppEmpty v-if="!visible.length" class="ir-empty" kind="filter-empty" title="当前筛选下没有检验项" />
        </div>
        <footer class="ir-photos">
          <input hidden type="file" ref="fileInput" accept="image/*" aria-label="选择现场照片" @change="addPhoto"/>
          <span>现场照片 {{ keep.length+uploads.length }} / {{ photoLimit }}</span>
          <span v-for="(url,i) in [...keep.map(id=>photoUrls[id]),...uploads.map(p=>p.url)]" :key="i">
            <button type="button" :disabled="!url" @click="photoPreview=url"><img v-if="url" :src="url" alt="预览现场照片"/><template v-else>照片 {{ i+1 }}</template></button>
            <button type="button" v-if="editable" @click="removePhoto(i)">移除</button>
          </span>
        </footer>
      </section>
    </div>
    <SettingsDialog v-if="voiding" class="ir-void" size="sm" label="作废检验报告" @close="voiding=false">
      <strong>确定作废这张检验报告？</strong>
      <p>作废后只能查看和打印，未保存的修改将丢弃。</p>
      <textarea maxlength="400" v-model="reason" placeholder="作废原因（选填）" aria-label="作废原因"/>
      <span v-if="Array.from(reason.trim()).length>200" role="alert">作废原因最多 200 字</span>
      <DialogFooter>
        <template #cancel><AppButton variant="secondary" @click="voiding=false">取消</AppButton></template>
        <template #confirm><AppButton variant="danger" :disabled="Array.from(reason.trim()).length>200" @click="act('void')">确认作废</AppButton></template>
      </DialogFooter>
    </SettingsDialog>
    <SettingsDialog v-if="photoPreview" size="full" label="现场照片" @close="photoPreview=''">
      <img :src="photoPreview" alt="现场照片大图" style="max-width:90vw;max-height:85vh"/>
    </SettingsDialog>
    <SettingsDialog v-if="preview && printDoc" class="pt-overlay" size="full" label="检验报告打印预览" :busy="printing" @close="closePrint">
      <header class="pt-bar erp-settings-toolbar">
        <strong>打印预览 · {{ printDoc.reportNo }} · A4</strong>
        <span v-if="dirty">仅打印上次保存的内容</span>
        <ActionBar desk :actions="[defineAction('print', { label: '确定并打印', enabled: !printing && !checkingPrint, run: () => verifyPrint(true) })]" />
      </header>
      <div class="print-renderer" ref="paper">
        <InspectionPaper :doc="printDoc" :company="session.tenantName.value" :zone="session.accountTimeZone.value" :printed="printed"/>
      </div>
    </SettingsDialog>
  </section>
</template>
