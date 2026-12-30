<script setup lang="ts">
import AppNoPermission from "../../../components/ui/AppNoPermission.vue"
import { PERMISSIONS } from "../../../shared/standards/permissions/permissionCatalog.generated.ts"
import { usePermission } from "../../../shared/standards/permissions/usePermission"
import { resolveStatus } from "../../../shared/standards/status/statusRegistry"
import StatusBadge from "../../../components/ui/StatusBadge.vue"
import AppEmpty from "../../../components/ui/AppEmpty.vue"
import { formatDateTime } from "../../../shared/ui-constitution/dateFormat"
import AppSearchTagInput from "../../../components/ui/AppSearchTagInput.vue"
import AppSearchEmpty from "../../../components/ui/AppSearchEmpty.vue"
import ActionBar from "../../../components/ActionBar.vue"
import { defineAction } from "../../../components/actions/actionRegistry"
import { computed, onBeforeUnmount, ref, shallowRef, watch } from "vue"
import { readWithin } from "../../../services/readWithin"
import FeedbackToast from "../../../components/FeedbackToast.vue"
import TableCore from "../../../components/table/TableCore.vue"
import SortButton from "../../../components/table/SortButton.vue"
import { useSessionStore } from "../../../stores/session"
import { modalLayer } from "../../workspace/overlayStack"
import WeldingSopEditor from "./WeldingSopEditor.vue"
import WeldingSopViewer from "./WeldingSopViewer.vue"
import { documentSession, photoIds, weldingApi, weldingIdentity, type Row } from "./weldingApi"
import type { Part } from "./weldingSopModel"

const searchBox = ref<InstanceType<typeof AppSearchTagInput>>()
const props=defineProps<{active:boolean;mobile?:boolean;initialCode?:string}>()
const emit=defineEmits<{dirty:[value:boolean];writing:[value:boolean];leave:[]}>()
const session=useSessionStore()
const {can,guardAction}=usePermission()
const author=can(PERMISSIONS.PRODUCTION_WELDING_SOP_MANAGE)
const manage=computed(()=>!props.mobile && author.value)
const view=can(PERMISSIONS.PRODUCTION_WELDING_SOP_VIEW)
const pageAllowed = computed(()=>view.value || manage.value)

const canPublish=can(PERMISSIONS.PRODUCTION_WELDING_SOP_PUBLISH)
const createGuard=guardAction(PERMISSIONS.PRODUCTION_WELDING_SOP_MANAGE,()=>!writeBusy.value,"请等待当前操作完成")
const identity=()=>weldingIdentity(session)
const scope=identity(), controller=new AbortController()
const api=weldingApi(session.accountSetId.value,controller.signal)
const search=ref<string[]>(props.initialCode ? [props.initialCode] : []), rows=ref<Row[]>([]), error=ref("")
const reading=ref(false), writing=ref(false), dirty=ref(false), choosing=ref(false)
const images=ref<Record<string,string>>({}), parts=ref<Part[]>([]), editing=ref(false), stale=ref(false)
const opened=shallowRef<ReturnType<typeof documentSession>>()
const editorBusy=ref(false)
const discard=ref<HTMLDialogElement>()
const writeBusy=computed(()=>writing.value || editorBusy.value)
const sort=ref({sortField:"",sortOrder:""})
const columns=[
  {key:"actions",title:"操作",width:154,filterable:false},
  {key:"productCode",title:"物料编码",width:155},{key:"productName",title:"物料名称",width:185},
  {key:"spec",title:"规格",width:160},{key:"bomCode",title:"BOM 编码",width:160},
  {key:"fixtureCode",title:"焊具编号",width:130},{key:"version",title:"版本",width:95},
  {key:"state",title:"状态",width:115},{key:"date",title:"更新时间",width:175}
]
const visible=computed(()=>{
  const list=rows.value.map(r=>({...r,state:resolveStatus(r.status || "UNWRITTEN", "welding").label,
    date:r.updatedAt?formatDateTime(r.updatedAt, {seconds:false}):""}))
  const field=sort.value.sortField as keyof typeof list[number]
  return !field?list:list.sort((a,b)=>String(a[field]).localeCompare(String(b[field]),"zh-CN",{numeric:true})*
    (sort.value.sortOrder==="asc"?1:-1))
})
function order(field:string) {
  const current=sort.value.sortField===field?sort.value.sortOrder:""
  sort.value=current==="desc"?{sortField:"",sortOrder:""}:{sortField:field,sortOrder:current?"desc":"asc"}
}
let release:(()=>void)|undefined
const discardVisible=ref(false)
function cancel() {
  discardVisible.value=false
  if(discard.value?.open) discard.value.close()
  release?.()
  release=undefined
}
watch([discardVisible,discard],([show,dialog])=>{
  if(!show || !dialog || release) return
  release=modalLayer(dialog,cancel)
  try { dialog.showModal() }
  catch { cancel(); error.value="无法打开确认窗口，请重试" }
},{flush:"post"})

let readSeq=0, readController:AbortController|undefined
let currentCode=props.initialCode || ""
const bomCode=ref("")
function stopReading() {
  ++readSeq
  readController?.abort()
  readController=undefined
  reading.value=false
}
function clear() {
  cancel()
  for(const url of Object.values(images.value)) URL.revokeObjectURL(url)
  images.value={}
  parts.value=[]
  opened.value=undefined
  dirty.value=false
  editing.value=false
}
function dispose() {
  controller.abort()
  stopReading()
  clear()
  writing.value=editorBusy.value=false
  rows.value=[]
}
watch(identity,next=>{ if(next!==scope) dispose() },{flush:"sync"})
watch(writeBusy,value=>emit("writing",value),{flush:"sync"})
watch(()=>dirty.value || writeBusy.value,value=>emit("dirty",value),{flush:"sync"})
onBeforeUnmount(()=>{
  dispose()
  emit("dirty",false)
  emit("writing",false)
})
async function read(work:(signal:AbortSignal)=>Promise<void>) {
  if(writeBusy.value || controller.signal.aborted || !props.active) return
  stopReading()
  const seq=readSeq, request=readController=new AbortController()
  reading.value=true
  error.value=""
  try { await readWithin(work,request.signal) }
  catch(e) {
    if(seq===readSeq && !request.signal.aborted) {
      clear()
      error.value=e instanceof Error && !(e instanceof TypeError || e instanceof DOMException)
        ? e.message : "读取超时或网络异常，请重试"
    }
  } finally {
    if(seq===readSeq) { reading.value=false; readController=undefined }
  }
}
async function open(signal:AbortSignal,row?:Row,edit=false) {
  const reader=weldingApi(session.accountSetId.value,signal)
  const detail=row ? await reader.detail(row.productId,edit) : await reader.current(currentCode)
  signal.throwIfAborted()
  const doc=documentSession(api,detail)
  const loaded:Record<string,Blob>={}
  for(const id of photoIds(doc.sop)) {
    loaded[id]=await reader.photo(detail.productId,edit,id,detail.revision)
    signal.throwIfAborted()
  }
  clear()
  for(const [id,blob] of Object.entries(loaded)) images.value[id]=/* image-preview */ URL.createObjectURL(blob)
  parts.value=detail.parts.map(part=>{
    const id=doc.sop.childPhotos?.[part.childProductCode]
    return {...part,thumbnail:id?images.value[id]:undefined}
  })
  stale.value=detail.bomChanged
  editing.value=edit
  bomCode.value=row?.bomCode || ""
  opened.value=doc
}
function choose(row:Row,edit:boolean) {
  currentCode=edit?"":row.productCode
  return read(signal=>open(signal,row,edit))
}
function list(newOnly=false) {
  currentCode=""
  choosing.value=newOnly
  rows.value=[]
  return read(async signal=>{
    const result=await weldingApi(session.accountSetId.value,signal).list(search.value,manage.value,newOnly)
    signal.throwIfAborted()
    rows.value=result
  })
}
function refreshCurrent() {
  if(!pageAllowed.value || !props.active || document.hidden) {
    stopReading()
    cancel()
    if(!editing.value) clear()
    return
  }
  if(editing.value || writeBusy.value) return
  if(currentCode) void read(signal=>open(signal))
  else void list(choosing.value)
}
document.addEventListener("visibilitychange",refreshCurrent)
onBeforeUnmount(()=>document.removeEventListener("visibilitychange",refreshCurrent))
watch(()=>props.active,refreshCurrent,{immediate:true,flush:"sync"})
async function upload(blob:Blob,signal:AbortSignal) {
  controller.signal.throwIfAborted()
  signal.throwIfAborted()
  const id=await opened.value!.upload(blob,signal)
  controller.signal.throwIfAborted()
  signal.throwIfAborted()
  images.value[id]=/* image-preview */ URL.createObjectURL(blob)
  return id
}
async function commit(...args:Parameters<NonNullable<typeof opened.value>["commit"]>) {
  controller.signal.throwIfAborted()
  args[2].throwIfAborted()
  writing.value=true
  try {
    const receipt=await opened.value!.commit(...args)
    controller.signal.throwIfAborted()
    args[2].throwIfAborted()
    stale.value=false
    return receipt
  } finally { writing.value=false }
}
function back(force=false) {
  if(writeBusy.value) return
  stopReading()
  if(dirty.value && !force) {
    error.value=""
    discardVisible.value=true
    return
  }
  clear()
  search.value=[]
  void list()
}
function goBack(){
  if (!opened.value && !currentCode && !choosing.value) return false
  back()
  return true
}
defineExpose({goBack})
</script>

<template>
  <AppNoPermission v-if="!pageAllowed" :code="PERMISSIONS.PRODUCTION_WELDING_SOP_VIEW" />
  <template v-else>
  <section class="welding-desk" :class="{mobile}" aria-label="焊接图解 SOP">
    <template v-if="opened">
      <div class="scroll">
        <WeldingSopEditor v-if="editing" :sop="opened.sop" :context-key="scope" :parts="parts"
          :bom-code="bomCode" :stale="stale" @back="back()" :images="images" :upload="upload" :commit="commit" :discard="opened.discard" :has-draft="opened.hasDraft" :can-publish="canPublish" @busy="editorBusy=$event" @dirty="dirty=$event"/>
        <WeldingSopViewer v-else :back="!mobile ? () => back() : undefined" :busy="writeBusy" :mobile="mobile" :sop="opened.sop" :context-key="scope" :parts="parts" :images="images"/>
      </div>
      <FeedbackToast v-if="error" :message="error" />
      <dialog v-if="discardVisible" ref="discard" aria-labelledby="welding-discard" @cancel.prevent>
        <header><h3 id="welding-discard">放弃未保存的修改？</h3>
          <ModalClose inline aria-label="关闭确认窗口" @close="cancel" />
        </header>
        <button class="uc-btn" @click="cancel">继续编辑</button>
        <button class="uc-btn danger-action" @click="back(true)">放弃修改</button>
      </dialog>
    </template>
    <template v-else>
      <form class="uc-bar" @submit.prevent="searchBox?.submit()">

        <strong v-if="choosing">选择待编制物料</strong>
        <AppSearchTagInput ref="searchBox" v-model="search" :disabled="writeBusy" aria-label="搜索物料" placeholder="物料编码、物料名称或 BOM 编码" @query="list(choosing)" />
        <span v-if="!mobile" class="uc-pager">{{ rows.length===500?"前 500":rows.length }} 条</span>
        <ActionBar desk :actions="[
          defineAction('create', { label: '+ 新建 SOP', visible: !mobile && !choosing, enabled: createGuard.allowed, title: createGuard.reason, run: () => { search=[]; list(true) } }),
          defineAction('query', { label: reading ? '查询中…' : '查询', enabled: !writeBusy, run: () => searchBox?.submit() }),
          defineAction('showList', { visible: choosing || !!(!mobile && reading && currentCode), label: '返回列表', enabled: !choosing || !writeBusy, run: () => { if (choosing) { search=[]; list() } else back() } })
        ]" />
      </form>
      <div v-if="error || (mobile && !reading && !rows.length)" role="status"><AppSearchEmpty :terms="error ? [] : search" @clear="searchBox?.clear()">{{ error || "未找到符合条件的物料" }}</AppSearchEmpty></div>
      <div v-if="mobile" class="scroll">
        <button v-for="row in visible" :key="row.productId" class="pick" :disabled="writeBusy" @click="choose(row,false)">
          <b>{{ row.productCode }} · {{ row.productName }}</b><br>{{ row.fixtureCode }}　<StatusBadge domain="welding" :status="row.state" /> V{{ row.version }}
        </button>
      </div>
      <TableCore :loading="reading" v-else test-id="welding-list" layout-key="welding-sop" fill-width :columns="columns" :rows="visible" :row-key="r=>r.productId">
        <template #overlay>
          <AppEmpty variant="table" v-if="!error && !rows.length" class="query-empty"><AppSearchEmpty :terms="reading ? [] : search" @clear="searchBox?.clear()">未找到符合条件的物料</AppSearchEmpty></AppEmpty>
        </template>
        <template #header-extra="{column}">
          <SortButton v-if="column.key!=='actions'" :title="column.title" :sort="sort" :field="column.key" @sort="order(column.key)"/>
        </template>
        <template #cell="{row,column:{key}}">
          <template v-if="key==='actions'">
            <AppButton size="xs" variant="link" v-if="manage" :disabled="writeBusy" @click="choose(row,true)">{{ choosing?"编制":row.status==="PUBLISHED"?"升版":"编辑" }}</AppButton>
            <AppButton size="xs" variant="link" v-if="view && row.hasCurrent" :disabled="writeBusy" @click="choose(row,false)">车间看图</AppButton>
          </template>
          <StatusBadge v-else-if="key==='state'" domain="welding" :status="row.state" appearance="text" />
          <span v-else-if="key==='version'">{{ row.version?'V'+row.version:'—' }}</span>
          <span v-else>{{ row[key] || "—" }}</span>
        </template>
      </TableCore>
    </template>
  </section>
  </template>
</template>

<style scoped>
.welding-desk { height:100%; min-height:0; min-width:0; display:flex; flex-direction:column; color:#24364d; background:white; font-size:12px; }
.welding-desk :deep(.table-core-frame) { flex:1; min-height:0; --table-core-row-height:31px; }
.welding-desk :deep(.report-sort-button svg) { color:#526579; }
.welding-desk :deep(.table-core-body-wrapper td) { padding-block:0; font-size:12px; }
.uc-bar { flex:none; padding:8px 12px; border-bottom:1px solid #dce4ee; }
.uc-bar > .uc-pager { margin-left:0; }
.welding-desk:not(.mobile) > .uc-bar { padding-right:0; }
.welding-desk:not(.mobile) > .uc-bar :deep(.desk-commands > [data-action="create"]) { order:1; }
input { font:inherit; width:248px; min-width:0; height:28px; padding:0 8px; border:1px solid #637388; border-radius:4px; }
input::placeholder { color:#526579; }
.scroll { flex:1; min-height:0; overflow:auto; }
.welding-desk:not(.mobile):has(> .scroll) { height:auto; max-height:100%; }
.welding-desk:not(.mobile) > .scroll { flex:0 1 auto; }
[role=status] { padding:12px; }
dialog header { display:flex; align-items:center; justify-content:space-between; gap:44px; margin-bottom:16px; }
dialog header button { display:grid; place-items:center; padding:4px; color:#24364d; border:none; }
dialog h3 { margin:0; font-size:15px; }
dialog { border:1px solid #526579; color:#24364d; border-radius:6px; }
.mobile { position:fixed; inset:0; font-size:16px; }
.mobile .uc-bar { font-size:14px; }
.mobile :is(input,button) { min-height:44px; }
.pick { display:block; width:100%; padding:14px; font:inherit; text-align:left; background:white; color:#24364d; border:none; border-bottom:1px solid #dce4ee; }
</style>
