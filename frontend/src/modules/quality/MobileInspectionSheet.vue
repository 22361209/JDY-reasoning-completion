<script lang="ts">
import type { Item, Reading } from "./tolerance"
import type { Balloon, Page } from "./drawingCanvas"

export interface InspectionDraft {
  selected: string[]
  readings: readonly Reading[]
  inputs: Record<string,string>
  requestId: string
  photos: { name: string; bytes: number }[]
}
export interface InspectionRepository {
  save?(tenant:string,key:string,data:InspectionDraft,photos:Blob[]):Promise<void>
  discard?(tenant:string,key:string):Promise<void>
  submit(accountSetId: string, inspectionKey: string, data: InspectionDraft, photos: Blob[]): Promise<void>
}
</script>

<script setup lang="ts">
import ActionConfirm from "../../components/ActionConfirm.vue";
import FeedbackToast from "../../components/FeedbackToast.vue"
import { computed, onMounted, onBeforeUnmount, watch, ref, nextTick } from "vue"
import { appendReading, judge, summarize, interval, limits, signedDeviation } from "./tolerance"
import { draftStore, recoverPhotos, validateDraftInputs } from "./mobileDraftStore"
import { sha256 } from "@noble/hashes/sha2.js"
import { clientUuid } from "../../services/clientUuid"
import { byteLimit, compressPhoto, photoLimit } from "./photoCompressor"
import DrawingBalloonCanvas from "./DrawingBalloonCanvas.vue"
import "./quality.css"

// Parent mounts a fresh instance per immutable inspection snapshot and operator.
const actionConfirm = ref<InstanceType<typeof ActionConfirm>>();
const props = defineProps<{
  embedded?:boolean; paused?:boolean; canDelete?:boolean
  accountSetId: string; inspectionKey: string; items: (Item & Balloon & { page: number })[]
  samples: number; page: Page; src: string; repository: InspectionRepository
  pageNumber: number; pageCount: number; signal: AbortSignal; initial: Reading[]; photoCount: number
}>()
const emit = defineEmits<{ discarded: [key:string]; submitted: []; dirty: [value:boolean]; busy: [value:boolean]; page: [index:number] }>()
const { accountSetId, inspectionKey } = props
const warning = ref("")
const message = ref("")
const blocked = ref(false)
const conflict = ref(false)
const corrupt = ref(false)
const busy = ref(false)
watch(busy, value => emit("busy", value), { flush: "sync" })
const done = ref(false)
const expanded = ref(true)
const visible = computed(() => props.items.filter(i => i.page === props.pageNumber))
const selected = ref<string>()
const canvas = ref<InstanceType<typeof DrawingBalloonCanvas>>()
const cards = new Map<string, HTMLElement>()
function bindCard(id: string, el: unknown) {
  if (el instanceof HTMLElement) cards.set(id,el)
  else cards.delete(id)
}
const files: (Blob | undefined)[] = []
const previews = ref<string[]>([])
const draft = ref<InspectionDraft>({
  selected: props.items.map(i => i.id), readings: [...props.initial], inputs: {}, photos: [], requestId: clientUuid()
})

const statuses = { PASS: "合格", FAIL: "不合格", INCOMPLETE: "未测完", PENDING: "待测", SKIPPED: "跳过", INVALID: "格式错误" }
const store = draftStore<InspectionDraft>(accountSetId, inspectionKey, text => {
  warning.value = text
  conflict.value = store.state === "conflict"
  corrupt.value = store.corrupt
},undefined,props.signal)
function summary(data: InspectionDraft) {
  return summarize(props.items,data.selected,props.samples,data.readings)
}
const result = computed(() => summary(draft.value))
const openInputs = computed(() => Object.keys(draft.value.inputs).length)
const missing = computed(() => draft.value.photos.length > 0 && draft.value.photos.some((_,i) => !files[i]))
const canSubmit = computed(() => !blocked.value && !corrupt.value && !conflict.value && !busy.value && !done.value && !missing.value &&
  !result.value.incomplete && !openInputs.value)
const cancelDiscard=()=>actionConfirm.value?.cancel()
props.signal.addEventListener("abort",cancelDiscard,{once:true})
watch(() => [props.accountSetId,props.inspectionKey], () => {
  cancelDiscard()
  store.flush()
  blocked.value = true
  message.value = "检验单已切换，请重新打开"
}, { flush: "sync" })
let restoring = true
watch(draft, data => {
  if (!done.value && !blocked.value) {
    emit("dirty",data.readings.length > props.initial.length || !!Object.keys(data.inputs).length || !!data.photos.length)
    if (!restoring) store.save(data)
  }
}, { deep: true, flush: "sync" })
function onVisibility() {
  if (document.hidden) store.flush()
}
onMounted(() => {
  const saved = store.load(data => {
    summary(data)
    validateDraftInputs(data,props.items,props.samples)
    if (data.selected.length !== props.items.length ||
        props.items.some(i => !data.selected.includes(i.id))) throw Error()
  })
  if (saved) {
    const { photos, discarded } = recoverPhotos(saved.photos, photoLimit, byteLimit)
    saved.photos = photos
    files.length = photos.length
    previews.value = photos.map(() => '')
    draft.value = saved
    message.value = discarded ? "已恢复测量记录，部分照片信息损坏，请核对并补拍" : "已恢复本机草稿，请核对后提交"
  }
  restoring = false
  window.addEventListener("pagehide",store.flush)
  document.addEventListener("visibilitychange",onVisibility)
})
onBeforeUnmount(() => {
  emit("busy", false)
  cancelDiscard()
  props.signal.removeEventListener("abort",cancelDiscard)
  window.removeEventListener("pagehide",store.flush)
  document.removeEventListener("visibilitychange",onVisibility)
  void store.flush().finally(store.dispose)
  blocked.value = true
  files.length = 0
  previews.value.forEach(url => { if (url) URL.revokeObjectURL(url) })
})
function locate(id: string) {
  selected.value = id
  cards.get(id)?.scrollIntoView({ block: "start", behavior: "smooth" })
}
async function focusMarker(id: string) {
  if (selected.value === id) return
  selected.value = id
  const page = props.items.find(i => i.id===id)?.page
  if (page && page !== props.pageNumber) emit("page",page)
  if (expanded.value) {
    await nextTick()
    canvas.value?.center(id,true)
  }
}
function describe(item: Item) {
  if (item.kind === "QUALITATIVE") return "定性检验"
  const { minVal, maxVal } = interval(item)
  if (minVal === null) return "≤ " + maxVal
  if (maxVal === null) return "≥ " + minVal
  const prefix = "nominal" in item ? item.nominal+" "+signedDeviation(item.upper)+" / "+signedDeviation(item.lower)+" → " : ""
  return prefix+"["+minVal+", "+maxVal+"]"
}
function key(id: string, sample: number) {
  return JSON.stringify([id,sample])
}
const rows = computed(() => {
  const grouped = new Map<string, Reading[]>()
  for (const entry of draft.value.readings) {
    const k = key(entry.id,entry.sample)
    if (!grouped.has(k)) grouped.set(k,[])
    grouped.get(k)!.push(entry)
  }
  return props.items.map(item => Array.from({ length: item.samples ?? props.samples }, (_,i) => {
    const sample = i+1
    const k = key(item.id,sample)
    const history = grouped.get(k) ?? []
    const last = history.at(-1)
    const input = draft.value.inputs[k]
    let preview: ReturnType<typeof judge> | "INVALID"
    try { preview = judge(item,input) } catch { preview = "INVALID" }
    return { sample, k, history, preview, editing: !last || input !== undefined,
      retry: last && last.round < limits.retests && judge(item,last.value) === "FAIL" }
  }))
})
function toggleSign(k: string) {
  const value = draft.value.inputs[k] ?? ""
  draft.value.inputs[k] = value.startsWith("-") ? value.slice(1) : "-" + value.replace(/^\+/, "")
}
function record(item: Item, sample: number, round: number, value: string) {
  draft.value.readings = appendReading(draft.value.readings,item,{ id:item.id, sample, round, value })
  delete draft.value.inputs[key(item.id,sample)]
}
async function takePhoto(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ""
  if (!file || busy.value || files.length + props.photoCount >= photoLimit) return
  busy.value = true
  try {
    const blob = await compressPhoto(file)
    if (blocked.value || props.signal.aborted) return
    previews.value.push(URL.createObjectURL(blob))
    files.push(blob)
    draft.value.photos.push({ name: file.name, bytes: blob.size })
    message.value = "照片已压缩，提交前请勿关闭页面"
  } catch (error) {
    if (error instanceof Error && error.name==="AbortError") return
    message.value = error instanceof Error ? error.message : "请重拍照片"
  } finally { busy.value = false }
}
function removePhoto(index: number) {
  const [url] = previews.value.splice(index,1)
  if (url) URL.revokeObjectURL(url)
  files.splice(index,1)
  draft.value.photos.splice(index,1)
}
// The submit key belongs to the local draft. A save has a separate retry window.
let saveRequestId="",saveFingerprint=""
async function saveDraft() {
  if (busy.value || conflict.value || blocked.value || corrupt.value) return
  busy.value = true
  try {
    const saved=await store.flush()
    if (saved===undefined || conflict.value || blocked.value || props.signal.aborted)return
    message.value="草稿已保存至本机"
    if(!props.repository.save || props.paused)return
    if(openInputs.value || missing.value){message.value+="，请确认输入或补拍照片后再同步";return}
    const data:InspectionDraft=JSON.parse(JSON.stringify(draft.value))
    const photos=files.slice() as Blob[]
    const fingerprints=await Promise.all(photos.map(async photo=>
      [photo.type,Array.from(sha256(new Uint8Array(await photo.arrayBuffer())))]))
    if(conflict.value || blocked.value || props.paused || props.signal.aborted)return
    const fingerprint=JSON.stringify([data.readings,fingerprints])
    if(!saveRequestId || fingerprint!==saveFingerprint){
      saveRequestId=clientUuid()
      saveFingerprint=fingerprint
    }
    data.requestId=saveRequestId
    await props.repository.save(accountSetId,inspectionKey,data,photos)
    saveRequestId=saveFingerprint=""
    done.value=true
    await store.clear(saved)
  } catch(e) {
    if(!props.signal.aborted)message.value=e instanceof Error?e.message:"请核对草稿保存结果"
  } finally { busy.value = false }
}
async function discard() {
  if (!props.canDelete || props.paused || busy.value || blocked.value || !props.repository.discard || conflict.value || props.signal.aborted ||
      !await actionConfirm.value?.ask("确认删除未提交检验草稿及本机未提交读数和照片？", false, "danger") || busy.value || blocked.value || props.signal.aborted) return
  busy.value=true
  try {
    const saved=await store.flush()
    if (!props.canDelete || props.paused || conflict.value || blocked.value || props.signal.aborted) return
    await props.repository.discard(accountSetId,inspectionKey)
    done.value=true
    if (saved!==undefined) await store.clear(saved)
    emit("dirty",false)
    emit("discarded",inspectionKey)
  } catch (e) { if (!props.signal.aborted) message.value=e instanceof Error?e.message:"删除未确认，请核对记录" }
  finally { busy.value=false }
}
async function submit() {
  if (!canSubmit.value) return
  busy.value = true
  try {
    const snapshot: InspectionDraft = JSON.parse(JSON.stringify(draft.value))
    const photos = files.slice() as Blob[]
    const submitted = await store.flush()
    if ((submitted === undefined && store.state !== "storage_error") || conflict.value || blocked.value || props.signal.aborted) return
    await props.repository.submit(accountSetId,inspectionKey,snapshot,photos)
    done.value = true
    emit("dirty",false)
    if (submitted !== undefined) await store.clear(submitted)
    message.value = "检验单已提交"
    emit("submitted")
  } catch (e) { if (!(e instanceof Error && e.name==="AbortError")) message.value = e instanceof Error ? e.message : "提交未确认，请核对单据状态" }
  finally { busy.value = false }
}
const more = ref(false)
watch([()=>props.paused,()=>props.canDelete],()=>{
  more.value=false
  cancelDiscard()
},{flush:"sync"})
</script>

<template>
  <ActionConfirm ref="actionConfirm" />
  <section class="quality-sheet" :class="{ collapsed: !expanded }">
    <header v-if="!blocked">
      <div class="q-line">
        <strong>已测 {{ result.results.filter(r => !r.pending).length }} / {{ items.length }} 项</strong>
        <select v-if="pageCount>1" :value="pageNumber" aria-label="图纸页" @change="emit('page',Number(($event.target as HTMLSelectElement).value))">
          <option v-for="n in pageCount" :key="n" :value="n">第 {{ n }} 页</option>
        </select>
        <button v-if="src" type="button" @click="expanded = !expanded">{{ expanded ? '收起' : '展开' }}图纸</button>
      </div>
      <DrawingBalloonCanvas v-if="src" v-show="expanded" ref="canvas" :page="page" :src="src" :markers="visible"
        :selected="selected" @select="locate" />
      <FeedbackToast :message="warning || message" :persistent="!!warning" />
      <button v-if="corrupt && !conflict" type="button" @click="store.repair()">清理损坏草稿重试</button>
    </header>
    <p v-else role="alert">{{ message }}</p>
    <fieldset v-if="!blocked && !done" :disabled="busy || conflict">
      <div class="q-readings">
      <Teleport v-if="embedded && !paused && canDelete && repository.discard" to="#mw-actions">
        <div @keydown.esc="more=false" @focusout="!($event.currentTarget as HTMLElement).contains($event.relatedTarget as Node | null) && (more=false)">
          <button type="button" aria-label="更多" :aria-expanded="more" @click="more=!more">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h.3M12 12h.3M20 12h.3" stroke-width="3"/></svg>
          </button>
          <div v-if="more" class="q-more"><button class="mw-danger" :disabled="busy || blocked || conflict" @mousedown.prevent @click="more=false;discard()">删除草稿</button></div>
        </div>
      </Teleport>
      <p v-if="store.localOnly" class="q-sync">本机草稿，请在一个页面内录入。</p>
      <article v-for="(item,i) in items" :key="item.id"
        :ref="el => bindCard(item.id,el)"
        :class="{ active: selected === item.id }" @click="focusMarker(item.id)" @focusin="focusMarker(item.id)">
        <div class="q-line">
          <span><b>{{ item.bubble ?? i+1 }}</b> {{ item.name }}</span>
          <strong :class="result.results[i].status">{{ statuses[result.results[i].status] }}</strong>
        </div>
        <div class="q-range">{{ describe(item) }}</div>
        <template v-if="draft.selected.includes(item.id)">
          <div v-for="row in rows[i]" :key="row.k" class="q-sample">
            <small>样件 {{ row.sample }}</small>
            <p v-for="r in row.history" :key="r.round" :class="judge(item,r.value)">
              {{ r.round ? '复测 '+r.round : '初测' }} · {{ item.kind === 'QUALITATIVE' ? statuses[r.value as 'PASS'|'FAIL'] : r.value }}
              {{ item.kind === 'QUANTITATIVE' ? statuses[judge(item,r.value)] : '' }}
            </p>
            <template v-if="row.editing">
              <div v-if="item.kind === 'QUANTITATIVE'" class="q-line">
                <button type="button" aria-label="切换正负号" @click="toggleSign(row.k)">±</button>
                <input v-model="draft.inputs[row.k]" maxlength="100" inputmode="decimal" :aria-label="item.name+' 样件'+row.sample"
                  placeholder="实测值" :class="row.preview" />
                <strong :class="row.preview">{{ statuses[row.preview] }}</strong>
                <button type="button" :disabled="!['PASS','FAIL'].includes(row.preview)"
                  @click="record(item,row.sample,row.history.length,draft.inputs[row.k])">确认</button>
              </div>
              <div v-else class="q-line">
                <button type="button" class="PASS" @click="record(item,row.sample,row.history.length,'PASS')">合格</button>
                <button type="button" class="FAIL" @click="record(item,row.sample,row.history.length,'FAIL')">不合格</button>
              </div>
              <button v-if="row.k in draft.inputs" type="button" @click="delete draft.inputs[row.k]">
                {{ row.history.length ? '取消复测' : '清空输入' }}
              </button>
            </template>
            <button v-else-if="row.retry" type="button" @click="draft.inputs[row.k] = ''">＋ 新增复测读数</button>
          </div>
        </template>
      </article>
      <article class="q-camera">
        <div class="q-line">
          <strong>现场照片 {{ draft.photos.length + photoCount }} / {{ photoLimit }}</strong>
          <label v-if="draft.photos.length + photoCount < photoLimit">＋ 拍照
            <input type="file" accept="image/*" capture="environment" aria-label="添加现场照片" @change="takePhoto" />
          </label>
        </div>
        <div v-for="(photo,i) in draft.photos" :key="i" class="q-line">
          <img v-if="previews[i]" :src="previews[i]" alt="待提交照片" />
          <span>{{ photo.name }} · {{ Math.ceil(photo.bytes/1000) }} KB</span>
          <strong v-if="!files[i]" class="FAIL">请移除后补拍</strong>
          <button type="button" @click="removePhoto(i)">移除</button>
        </div>
      </article>
      </div>
      <Teleport v-if="!embedded || !paused" to="#mw-bottom" :disabled="!embedded">
      <component :is="embedded ? 'div' : 'footer'" class="q-tools">
        <div class="q-hint"><strong :class="result.status">{{ statuses[result.status] }}</strong><span v-if="openInputs"> · 有未确认输入</span></div>
        <div :class="embedded ? 'q-actions' : 'q-line'">
        <button type="button" :disabled="busy || conflict || blocked || corrupt" @click="saveDraft">保存草稿</button>
        <button v-if="!embedded && canDelete && repository.discard" type="button" :disabled="busy || blocked || conflict" @click="discard">删除草稿</button>
        <button type="button" data-kind="primary" :disabled="!canSubmit" @click="submit">提交检验</button>
        </div>
      </component>
      </Teleport>
    </fieldset>
  </section>
</template>
