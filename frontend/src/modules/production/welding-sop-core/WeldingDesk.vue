<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from "vue"
import { readWithin } from "../../../services/readWithin"
import TableCore from "../../../components/table/TableCore.vue"
import SortButton from "../../../components/table/SortButton.vue"
import { useSessionStore } from "../../../stores/session"
import { modalLayer } from "../../workspace/overlayStack"
import WeldingSopEditor from "./WeldingSopEditor.vue"
import WeldingSopViewer from "./WeldingSopViewer.vue"
import { documentSession, photoIds, weldingApi, type Row } from "./weldingApi"
import type { Part } from "./weldingSopModel"

const props=defineProps<{active:boolean;mobile?:boolean;initialCode?:string}>()
const emit=defineEmits<{dirty:[value:boolean];leave:[]}>()
const session=useSessionStore()
const manage=!props.mobile && session.hasPermission("production.welding_sop.manage")
const view=session.hasPermission("production.welding_sop.view")
const canPublish=session.hasPermission("production.welding_sop.publish")
const identity=()=>JSON.stringify([session.accountSetId.value,session.masterDataSessionKey.value,session.permissionCodes.value])
const scope=identity(), controller=new AbortController()
const api=weldingApi(session.accountSetId.value,controller.signal)
const search=ref(props.initialCode ?? ""), rows=ref<Row[]>([]), error=ref("")
const reading=ref(false), writing=ref(false), dirty=ref(false), choosing=ref(false)
const images=ref<Record<string,string>>({}), parts=ref<Part[]>([]), editing=ref(false), stale=ref(false)
const opened=shallowRef<ReturnType<typeof documentSession>>()
const editorBusy=ref(false)
const discard=ref<HTMLDialogElement>()
const busy=computed(()=>reading.value || writing.value || editorBusy.value)
const sort=ref({sortField:"",sortOrder:""})
const columns=[
  {key:"actions",title:"操作",width:154,filterable:false},
  {key:"productCode",title:"物料编码",width:155},{key:"productName",title:"物料名称",width:185},
  {key:"spec",title:"规格",width:160},{key:"bomCode",title:"BOM 编码",width:160},
  {key:"fixtureCode",title:"焊具编号",width:130},{key:"version",title:"版本",width:95},
  {key:"state",title:"状态",width:115},{key:"date",title:"更新时间",width:175}
]
const visible=computed(()=>{
  const list=rows.value.map(r=>({...r,state:r.status==="DRAFT"?"草稿":r.status==="PUBLISHED"?"现行版":"待编制",
    date:r.updatedAt?new Date(r.updatedAt).toLocaleString("sv-SE",{dateStyle:"short",timeStyle:"short"}):""}))
  const field=sort.value.sortField as keyof typeof list[number]
  return !field?list:list.sort((a,b)=>String(a[field]).localeCompare(String(b[field]),"zh-CN",{numeric:true})*
    (sort.value.sortOrder==="asc"?1:-1))
})
function order(field:string) {
  const current=sort.value.sortField===field?sort.value.sortOrder:""
  sort.value=current==="desc"?{sortField:"",sortOrder:""}:{sortField:field,sortOrder:current?"desc":"asc"}
}
function clear() {
  for(const url of Object.values(images.value)) URL.revokeObjectURL(url)
  images.value={}
  opened.value=undefined
  dirty.value=false
}
function dispose() { controller.abort(); clear() }
watch(identity,dispose,{flush:"sync"})
onBeforeUnmount(dispose)
watch(()=>dirty.value || writing.value || editorBusy.value,value=>emit("dirty",value),{flush:"sync"})
async function read(work:(signal:AbortSignal)=>Promise<void>) {
  if(busy.value || controller.signal.aborted) return
  reading.value=true
  error.value=""
  try { await readWithin(work,controller.signal) }
  catch(e) {
    if(!controller.signal.aborted) {
      clear()
      error.value=e instanceof Error && !(e instanceof TypeError || e instanceof DOMException)
        ? e.message : "读取超时或网络异常，请重试"
    }
  } finally { reading.value=false }
}
async function open(row:Row,edit:boolean,signal:AbortSignal) {
  const reader=weldingApi(session.accountSetId.value,signal)
  const detail=await reader.detail(row.productId,edit)
  const doc=documentSession(api,detail)
  for(const id of photoIds(doc.sop)) {
    const blob=await reader.photo(row.productId,edit,id,detail.revision)
    signal.throwIfAborted()
    images.value[id]=URL.createObjectURL(blob)
  }
  signal.throwIfAborted()
  parts.value=detail.parts.map(part=>{
    const id=doc.sop.childPhotos?.[part.childProductCode]
    return {...part,thumbnail:id?images.value[id]:undefined}
  })
  stale.value=detail.bomChanged
  editing.value=edit
  opened.value=doc
}
function list(newOnly=false,direct=false) {
  return read(async signal=>{
    const result=await weldingApi(session.accountSetId.value,signal).list(search.value,manage,newOnly)
    signal.throwIfAborted()
    rows.value=result
    choosing.value=newOnly
    if(direct && props.initialCode) {
      const row=result.find(r=>r.productCode===props.initialCode)
      if(!row) throw new Error("此物料暂无现行焊接 SOP")
      await open(row,false,signal)
    }
  })
}
function refreshCurrent() {
  if(!props.active || !opened.value || editing.value || busy.value || document.hidden) return
  const row=rows.value.find(row=>row.productCode===opened.value?.sop.productCode)
  clear()
  if(row) void read(signal=>open(row,false,signal))
}
document.addEventListener("visibilitychange",refreshCurrent)
onBeforeUnmount(()=>document.removeEventListener("visibilitychange",refreshCurrent))
let initial=true
watch(()=>props.active,on=>{
  if(on && opened.value) refreshCurrent()
  else if(on && !opened.value) { void list(choosing.value,initial); initial=false }
},{immediate:true})
async function upload(blob:Blob,signal:AbortSignal) {
  const id=await opened.value!.upload(blob,signal)
  signal.throwIfAborted()
  images.value[id]=URL.createObjectURL(blob)
  return id
}
async function commit(...args:Parameters<NonNullable<typeof opened.value>["commit"]>) {
  writing.value=true
  try {
    const receipt=await opened.value!.commit(...args)
    stale.value=false
    return receipt
  } finally { writing.value=false }
}
let release:(()=>void)|undefined
function cancel() { discard.value?.close();release?.();release=undefined }
onBeforeUnmount(cancel)
function back(force=false) {
  if(busy.value) return
  if(dirty.value && !force && discard.value) {
    discard.value.showModal()
    release=modalLayer(discard.value,cancel)
    return
  }
  cancel()
  clear()
  search.value=""
  void list()
}
</script>

<template>
  <section class="welding-desk" :class="{mobile}" aria-label="焊接图解 SOP">
    <template v-if="opened">
      <div class="uc-bar">
        <button class="uc-btn" :disabled="busy" @click="back()">返回列表</button>
        <strong>{{ editing ? "焊接图解 SOP" : "车间作业指导书" }}</strong>
        <span v-if="stale" role="alert">BOM 已变化，请核对后重新发布</span>
      </div>
      <div class="scroll">
        <WeldingSopEditor v-if="editing" :sop="opened.sop" :context-key="scope" :parts="parts"
          :images="images" :upload="upload" :commit="commit" :can-publish="canPublish" @busy="editorBusy=$event" @dirty="dirty=$event"/>
        <WeldingSopViewer v-else :sop="opened.sop" :context-key="scope" :parts="parts" :images="images"/>
      </div>
      <dialog ref="discard" @cancel.prevent="cancel">
        <h3>放弃未保存的修改？</h3>
        <button class="uc-btn" @click="cancel">继续编辑</button>
        <button class="uc-btn" @click="back(true)">放弃修改</button>
      </dialog>
    </template>
    <template v-else>
      <form class="uc-bar" @submit.prevent="list(choosing)">
        <button v-if="mobile" type="button" class="uc-btn" @click="emit('leave')">退出看图</button>
        <button v-if="manage && !choosing" type="button" class="uc-btn" data-kind="create" :disabled="busy" @click="search='';list(true)">+ 新建 SOP</button>
        <template v-if="choosing">
          <button type="button" class="uc-btn" :disabled="busy" @click="search='';list()">返回列表</button>
          <strong>选择待编制物料</strong>
        </template>
        <input v-model="search" aria-label="搜索物料" placeholder="物料编码、物料名称或 BOM 编码">
        <button class="uc-btn" :disabled="busy">{{ reading?"查询中…":"查询" }}</button>
        <span v-if="!mobile" class="uc-pager">{{ rows.length===500?"前 500":rows.length }} 条</span>
      </form>
      <div v-if="error || (!reading && !rows.length)" role="status">{{ error || "未找到符合条件的物料" }}</div>
      <div v-if="mobile" class="scroll">
        <button v-for="row in visible" :key="row.productId" class="pick" :disabled="busy" @click="read(signal=>open(row,false,signal))">
          <b>{{ row.productCode }} · {{ row.productName }}</b><br>{{ row.fixtureCode }}　现行版 V{{ row.version }}
        </button>
      </div>
      <TableCore v-else test-id="welding-list" layout-key="welding-sop" fill-width :columns="columns" :rows="visible" :row-key="r=>r.productId">
        <template #header-extra="{column}">
          <SortButton v-if="column.key!=='actions'" :title="column.title" :sort="sort" :field="column.key" @sort="order(column.key)"/>
        </template>
        <template #cell="{row,column:{key}}">
          <template v-if="key==='actions'">
            <button v-if="manage" class="uc-link" :disabled="busy" @click="read(signal=>open(row,true,signal))">{{ choosing?"编制":row.status==="PUBLISHED"?"升版":"编辑" }}</button>
            <button v-if="view && row.hasCurrent" class="uc-link" :disabled="busy" @click="read(signal=>open(row,false,signal))">车间看图</button>
          </template>
          <span v-else-if="key==='version'">{{ row.version?'V'+row.version:'—' }}</span>
          <span v-else>{{ row[key] || "—" }}</span>
        </template>
      </TableCore>
    </template>
  </section>
</template>

<style scoped>
.welding-desk { height:100%; min-height:0; min-width:0; display:flex; flex-direction:column; color:#24364d; background:white; font-size:12px; }
.welding-desk :deep(.table-core-frame) { flex:1; min-height:0; --table-core-row-height:31px; }
.welding-desk :deep(.report-sort-button svg) { color:#526579; }
.welding-desk :deep(.table-core-body-wrapper .uc-link) {
  font:inherit; padding:0 6px; height:24px; min-height:24px; background:transparent; color:#095dbd; border:none;
}
.welding-desk :deep(.table-core-body-wrapper td) { padding-block:0; font-size:12px; }
.uc-bar { flex:none; padding:8px 12px; border-bottom:1px solid #dce4ee; }
input { font:inherit; width:248px; min-width:0; height:28px; padding:0 8px; border:1px solid #637388; border-radius:4px; }
input::placeholder { color:#526579; }
.scroll { flex:1; min-height:0; overflow:auto; }
[role=status] { padding:12px; }
dialog { border:1px solid #526579; color:#24364d; border-radius:6px; }
.mobile { position:fixed; inset:0; font-size:16px; }
.mobile .uc-bar { font-size:14px; }
.mobile :is(input,button) { min-height:44px; }
.pick { display:block; width:100%; padding:14px; font:inherit; text-align:left; background:white; color:#24364d; border:none; border-bottom:1px solid #dce4ee; }
</style>
