<script setup lang="ts">
import { appFeedback } from "../../components/ui/useAppFeedback.ts";
import AppFeedbackHost from "../../components/ui/AppFeedbackHost.vue"
import AppConfirmHost from "../../components/ui/AppConfirmHost.vue"

import { asyncPage } from "../../app/asyncPage"
import { computed, onBeforeUnmount, provide, ref, watch } from "vue"
import { isDeliveryEntryAccessible } from "../../app/deliveryEntryPolicy"
import { useSessionStore } from "../../stores/session"
import { mobileRights, mobileScope, safePage, type MobilePage } from "./mobileModel"
import ModalClose from "../../components/ui/ModalClose.vue"
import { modalLayer } from "../workspace/overlayStack"
import { weldingIdentity } from "../production/welding-sop-core/weldingApi"
import MobileScanButton from "./MobileScanButton.vue"
import Bell from "../collaboration/Bell.vue"
import { collaborationKey, createCollaboration, qualityTarget, type Task } from "../collaboration/collaboration"
import MobileShell from "./MobileShell.vue"
import { ReleaseNotesEntry, ReleaseNotesPage } from "../changelog"
import "./mobile.css"

const QualityWorkbench = asyncPage(() => import("../quality/QualityWorkbench.vue"))
const MobileRouting = asyncPage(() => import("../production/routing/MobileRouting.vue"))
const routingCode=ref("")
const WeldingDesk = asyncPage(() => import("../production/welding-sop-core/WeldingDesk.vue"))
const ReceiveDesk = asyncPage(() => import("../inventory/plant-transfer-core/ReceiveDesk.vue"))
const ShipmentPhotoPage = asyncPage(() => import("../../features/shipment-photo/ShipmentPhotoPage.vue"))
const MobileCatalogView = asyncPage(() => import("./MobileCatalogView.vue"))

const props = defineProps<{signal:AbortSignal; initial:MobilePage}>()
const emit = defineEmits<{desktop:[]; logout:[]}>()
const session = useSessionStore()
const rights = computed(()=>mobileRights(session.hasPermission,isDeliveryEntryAccessible))
const scope = computed(()=>mobileScope(session.masterDataSessionKey.value, session.accountSetId.value, rights.value))
const page = ref(safePage(props.initial,rights.value))
const visited = ref(page.value === "quality")
const photoWriting = ref(false)
const weldingWriting = ref(false)
const dirty = ref(false)
const locked = ref(false)
const collab=createCollaboration(()=>false,()=>locked.value,()=>{locked.value=true})
provide(collaborationKey,collab)
const inspectionTarget=ref<{id:string;summary:string}>()
watch(collab.scope,()=>{inspectionTarget.value=undefined},{flush:"sync"})
async function jumpTask(task:Task){
  const id=qualityTarget(task)
  if(!id)return showScanNotice("请在电脑端处理该单据")
  if(!rights.value.quality || !rights.value.view)return showScanNotice("没有检验单查看权限，请联系管理员")
  const owner=collab.scope.value
  await navigate("quality")
  if (!canNavigate() || owner!==collab.scope.value || !rights.value.quality || !rights.value.view) return
  if(page.value==="quality")inspectionTarget.value={id,summary:task.summary}
}
const quality = ref<InstanceType<typeof QualityWorkbench>>()
const receive = ref<InstanceType<typeof ReceiveDesk>>()
const weldingCode = ref(props.initial === "welding" ? new URLSearchParams(location.hash.split("?")[1]).get("code") || "" : "")
const keyword = ref("")
const scanNotice = ref("")
let noticeTimer: number | undefined
function scheduleDismiss() {
  window.clearTimeout(noticeTimer)
  if (scanNotice.value && !document.hidden) {
    noticeTimer = window.setTimeout(() => scanNotice.value = "", 6500)
  }
}
function showScanNotice(message:string) {
  scanNotice.value = message
  scheduleDismiss()
}
document.addEventListener("visibilitychange", scheduleDismiss)
onBeforeUnmount(()=>{
  window.clearTimeout(noticeTimer)
  document.removeEventListener("visibilitychange", scheduleDismiss)
})
const initialTicket = ref("")
function receiveScan(ticket:string) {
  if (!rights.value.receive || page.value !== "home" || locked.value) return
  navigate("receive", false, ticket)
}
watch([page,scope,locked],()=>{
  initialTicket.value = ""
},{flush:"sync"})
watch([page,locked],()=>showScanNotice(""),{flush:"sync"})
const entries = computed(()=>[
  {id:"home", label:"工作台", title:"工作台", hint:""},
  {id:"catalog", label:"产品目录", title:"产品目录", hint:"查号码、车型与包装规格"},
  {id:"quality", label:"日常检验", title:"日常检验", hint: rights.value.record ? "录实测值、拍照并提交" : "查看检验记录"},
  {id:"routing", label:"工艺指引", title:"工艺指引", hint:"查配件工序、责任车间和下一步去向"},
  {id:"welding", label:"焊接作业指导书", title:"焊接作业指导书", hint:"按物料查看现行作业指导书"},
  {id:"photos", label:"出货货照", title:"出货货照", hint:rights.value.capture ? "按环节拍照、查驳回原因并重拍" : "查看拍照进度与审核结果"},
  {id:"receive", label:"跨厂扫码签收", title:"跨厂扫码签收", hint:"扫跟车码、核对实收数量"}
] as const)
const allowed = computed(()=>entries.value.filter(item=>rights.value[item.id]))
const menu = ref<HTMLElement>()
const shell = ref<InstanceType<typeof MobileShell>>()
const toggle = computed(()=>shell.value?.toggle)
const routing = ref<InstanceType<typeof MobileRouting>>()
const welding = ref<InstanceType<typeof WeldingDesk>>()
const photos = ref<InstanceType<typeof ShipmentPhotoPage>>()
const backDisabled = computed(() => locked.value || collab.writing.value || photoWriting.value || weldingWriting.value ||
  (page.value === "quality" && !!quality.value?.busy) ||
  (page.value === "receive" && !!(receive.value?.busy || receive.value?.writing || receive.value?.uncertain)))
function back(){
  if (backDisabled.value) return
  if (page.value==="routing" && routing.value?.goBack()) return
  if (page.value==="welding" && welding.value?.goBack()) return
  if (page.value==="photos" && photos.value?.goBack()) return
  if (page.value==="quality" && quality.value?.goBack()) return
  if (page.value==="receive" && receive.value?.goBack()) return
  navigate("home")
}
const expanded = ref(false)
function reload() { window.location.reload() }
let pressedOutside = false
function shadeDown(event: PointerEvent) {
  pressedOutside=event.button===0 && event.target===event.currentTarget
}
function closeMenu() { pressedOutside=false; expanded.value=false }
function shadeClick(event: MouseEvent) {
  if (pressedOutside && event.target===event.currentTarget && event.button===0) closeMenu()
  pressedOutside=false
}
watch(menu,(el,_,cleanup)=>{
  if (!el) return
  toggle.value?.focus()
  cleanup(modalLayer(el, closeMenu))
  el.querySelector<HTMLElement>('[aria-current="page"]')?.focus()
},{flush:"post"})
function cycle(event:KeyboardEvent) {
  const buttons=menu.value?.querySelectorAll("button")
  if (!buttons?.length || event.isComposing) return
  const end=buttons[buttons.length-1]
  if (event.target === (event.shiftKey ? buttons[0] : end)) {
    event.preventDefault()
    const next=event.shiftKey ? end : buttons[0]
    next.focus()
  }
}
watch(scope,()=>{
  routingCode.value=""
  closeMenu()
  if (!rights.value.photos) photoWriting.value=false
  if (!rights.value.catalog) keyword.value=""
  if (!rights.value.quality || !rights.value.record) dirty.value=false
  if (!rights.value.quality) visited.value=false
  page.value=safePage(page.value,rights.value)
},{flush:"sync"})
function protect(event:BeforeUnloadEvent) {
  if (collab.writing.value || photoWriting.value || weldingWriting.value || dirty.value || quality.value?.writing || receive.value?.writing || receive.value?.edited || receive.value?.uncertain) { event.preventDefault(); event.returnValue="" }
}
window.addEventListener("beforeunload",protect)
let unmounted=false
onBeforeUnmount(()=>{unmounted=true;window.removeEventListener("beforeunload",protect)})
function canNavigate() {
  if (locked.value || unmounted) return false
  const reason=collab.writing.value ? "请等待协同操作完成。"
    : weldingWriting.value ? "请等待焊接操作完成。"
    : photoWriting.value ? "请等待货照上传完成。"
    : receive.value?.writing || receive.value?.uncertain ? "请先完成签收核对。"
    : quality.value?.writing ? "请等待检验操作完成。" : ""
  if (reason) appFeedback.warn(reason)
  return !reason
}
async function navigate(target:MobilePage|"desktop"|"logout",confirmed=false, ticket="") {
  closeMenu()
  if (page.value===target || !canNavigate()) return
  const from=page.value, owner=scope.value
  const current=()=>owner===scope.value && from===page.value
  if (!confirmed && receive.value?.edited) {
    const ok=await appFeedback.confirm({ title: "确认操作", message: "实收数量尚未提交，放弃修改并返回？", danger: true })
    if (!canNavigate() || !current() || !ok) return
  }
  if (target==="logout") {
    const ok=await appFeedback.confirm({ title: "确认操作", message: "确认退出登录？", danger: true })
    if (!canNavigate() || !current() || !ok) return
  }
  if (target==="desktop" || target==="logout") {
    if (quality.value) {
      const ok=await quality.value.leave()
      if (!canNavigate() || !current() || !ok) return
    }
    if (target==="desktop") emit("desktop")
    else emit("logout")
    return
  }
  routingCode.value=target==="routing"?ticket:""
  weldingCode.value=""
  if (props.initial!=="home") history.replaceState(history.state,"","/")
  page.value=safePage(target,rights.value)
  if (page.value==="receive") initialTicket.value=ticket
  if (page.value==="quality") visited.value=true
}
</script>

<template>
  <AppFeedbackHost />
  <AppConfirmHost />
  <main class="mw" :data-page="page">
    <section v-if="locked" role="alert" class="mw-home">账套已切换，请刷新后再操作。<button @click="reload">刷新</button></section>
    <template v-else>
      <MobileShell ref="shell" :back-disabled="backDisabled" :home="page==='home'" :expanded="expanded" @menu="expanded=true" @back="back"
        :title="page==='home' ? session.tenantName.value || session.accountSetCode.value : page==='changelog' ? '更新日志' : allowed.find(item=>item.id===page)?.title || ''">
        <MobileScanButton v-if="page==='home'" products @routing="navigate('routing',false,$event)" @receive="receiveScan" @notice="showScanNotice" />
      </MobileShell>
      <div v-if="scanNotice" class="mw-scan-notice">
        <span role="status">{{ scanNotice }}</span>
        <ModalClose inline @close="showScanNotice('')" />
      </div>
      <Bell mobile :key="collab.scope.value" :user="session.authenticatedUsername.value" :account="collab.available.value ? session.accountSetId.value : ''" @jump="jumpTask" />
      <div v-if="page==='home'" class="mw-home" v-show="!collab.drawer.value">
        <button class="mw-card mw-tasks" type="button" :disabled="!collab.available.value" @click="collab.drawer.value=true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true">
            <path d="M6 10a6 6 0 0 1 12 0c0 5 2 6 2 7H4c0-1 2-2 2-7ZM10 20q2 3 4 0M12 2v2"/>
          </svg>
          <span><strong>协同待办</strong><small>{{collab.available.value?"收发任务和知会":"权限已变更，请刷新后再操作"}}</small></span>
          <b v-if="collab.count.value" class="co-count" :aria-label="collab.count.value+'条待处理'">{{collab.count.value>99?'99+':collab.count.value}}</b>
          <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="m7 4 6 6-6 6"/></svg>
        </button>
        <button v-for="item in allowed.slice(1)" :key="item.id" class="mw-card" @click="navigate(item.id)">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">
            <path v-if="item.id==='catalog'" d="M3 5q5-2 9 1 4-3 9-1v15q-5-2-9 1-4-3-9-1zM12 6v15M6 9l3 .5M6 13l3 .5"/>
            <path v-else-if="item.id==='photos'" d="M3 6h5l2-3h4l2 3h5v14H3zM16 13a4 4 0 1 1-8 0 4 4 0 1 1 8 0"/>
            <path v-else-if="item.id==='quality'" d="M9 4H5v17h14V4h-4M9 2h6v4H9zM8 13l3 3 5-6"/>
            <path v-else-if="item.id==='routing'" d="M3 4h5v5H3zM16 15h5v5h-5zM8 6h10v6m-3-3 3 3 3-3M3 14h8m-8 5h8"/>
            <path v-else-if="item.id==='welding'" d="M3 18l7-7 3 3-7 7zM11.5 12.5l4-4M15 3v2M19 9h2M18 6l2-2M11 20h10"/>
            <path v-else d="M3 8V3h5M16 3h5v5M3 16v5h5M16 21h5v-5M3 12h18M8 8v8M12 8v8M16 8v8"/>
          </svg>
          <span><strong>{{ item.title }}</strong><small>{{ item.hint }}</small></span>
          <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="m7 4 6 6-6 6"/></svg>
        </button>
      </div>
      <MobileRouting ref="routing" @conflict="locked=true" v-if="page==='routing' && rights.routing" :key="scope" :initial-code="routingCode" />
      <ReleaseNotesPage v-if="page==='changelog'" />
      <ShipmentPhotoPage ref="photos" v-if="page==='photos' && rights.photos" mobile active :account="session.accountSetId.value"
        :capture="rights.capture" @writing="photoWriting=$event" @conflict="locked=true" />
      <MobileCatalogView v-if="page==='catalog' && rights.catalog" :key="scope"
        v-model="keyword" :rights="rights" @conflict="locked=true" />
      <QualityWorkbench v-if="visited && rights.quality" v-show="page==='quality'" ref="quality"
        :key="String(rights.record)" :signal="signal" :paused="page!=='quality'" mobile embedded :target="inspectionTarget" @consumed="inspectionTarget=undefined" @dirty="dirty=$event" />
      <div v-if="page==='welding' || page==='receive'" class="mw-shop">
        <WeldingDesk ref="welding" v-if="page==='welding' && rights.welding" :key="weldingIdentity(session)" active mobile
          :initial-code="weldingCode" @writing="weldingWriting=$event" @leave="navigate('home')" />
        <ReceiveDesk v-if="page==='receive' && rights.receive" ref="receive" :key="String(rights.audit)"
          active embedded @conflict="locked=true" :initial-ticket="initialTicket" @scan-notice="showScanNotice" @consumed="initialTicket=''" @leave="navigate('home',true)" />
      </div>
      <div v-if="expanded" class="mw-shade" @pointerdown.capture="shadeDown"
        @pointercancel="pressedOutside=false" @click="shadeClick">
        <nav ref="menu" class="mw-drawer" role="dialog" aria-modal="true" aria-label="手机导航" @keydown.tab="cycle">
          <header>页面导航<ModalClose @close="closeMenu" /></header>
          <button v-for="entry in allowed" :key="entry.id" :aria-current="entry.id===page?'page':undefined"
            @click="navigate(entry.id)">{{ entry.label }}</button>
          <ReleaseNotesEntry :aria-current="page==='changelog'?'page':undefined" @click="navigate('changelog')" />
          <button @click="navigate('desktop')">切回电脑版</button>
          <button class="mw-danger" @click="navigate('logout')">退出登录</button>
        </nav>
      </div>
    </template>
  </main>
</template>
