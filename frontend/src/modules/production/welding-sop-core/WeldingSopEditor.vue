<script setup lang="ts">
import StatusBadge from "../../../components/ui/StatusBadge.vue"
import ActionBar from "../../../components/ActionBar.vue"
import { defineAction } from "../../../components/actions/actionRegistry"
import ActionConfirm from "../../../components/ActionConfirm.vue";
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue"
import { compressPhoto, photoLimit } from "../../quality/photoCompressor"
import FeedbackToast from "../../../components/FeedbackToast.vue"
import { AccountConflict } from "./weldingApi"
import SopPhoto from "./SopPhoto.vue"
import WeldingSopViewer from "./WeldingSopViewer.vue"
import SopOrder from "./SopOrder.vue"
import {
  categories, cloneDraft, copy, dirty, inspectionTemplate, photoCount, renumber, reorder, requirements,
  validate, type Part, type Point, type Sop
} from "./weldingSopModel"

type Action = "save" | "publish"
// The host owns authenticated image URLs and supplies a fresh key per session/account/document.
const actionConfirm = ref<InstanceType<typeof ActionConfirm>>();
const props = defineProps<{
  bomCode?: string; stale?: boolean; canPublish?: boolean; contextKey: string; sop: Sop; parts: Part[]; images: Record<string,string>
  upload: (photo: Blob, signal: AbortSignal) => Promise<string>
  discard?: (signal: AbortSignal) => Promise<void>
  hasDraft?: () => boolean
  commit: (action: Action, snapshot: Sop, signal: AbortSignal) => Promise<{ version: number }>
}>()
const emit = defineEmits<{ back: []; dirty: [value: boolean]; busy: [value:boolean] }>()
const draft = ref(copy(props.sop))
const baseline = ref(copy(props.sop))
const child = ref("")
const busy = ref(false)
const confirming = ref(false)
const message = ref("")
const attempt = ref(0)
const accountConflict = ref(false)
// A previous context must never become live again, even on an A → B → A switch.
const expired = ref(false)
const conflict = ref(false)
// run() holds busy during compression, upload, save and publish.
const disabled = computed(() => expired.value || accountConflict.value || conflict.value || busy.value || confirming.value || draft.value.status !== "DRAFT")
const changed = computed(() => dirty(baseline.value, draft.value))
const full = computed(() => photoCount(draft.value) >= photoLimit)
const session = new AbortController()
watch(busy, value => emit("busy",value), {flush:"sync"})
watch(changed, value => emit("dirty", value), {flush:"sync"})
watch(() => props.contextKey, () => {
  expired.value = true
  actionConfirm.value?.cancel()
  session.abort()
  busy.value = false
  draft.value = copy(baseline.value)
}, { flush: "sync" })
function reload() {
  if (expired.value || busy.value) return
  baseline.value = copy(props.sop)
  draft.value = copy(props.sop)
  child.value = message.value = ""
  conflict.value = confirming.value = false
}
watch(() => copy(props.sop), (incoming, previous) => {
  if (expired.value || !dirty(previous, incoming)) return
  if (changed.value || busy.value || confirming.value) {
    conflict.value = true
    confirming.value = false
    return
  }
  reload()
}, { flush: "sync" })
function warn(event: BeforeUnloadEvent) {
  if (changed.value || busy.value) event.preventDefault()
}
onMounted(() => window.addEventListener("beforeunload", warn))
onBeforeUnmount(() => {
  actionConfirm.value?.cancel()
  session.abort()
  window.removeEventListener("beforeunload", warn)
})
async function run(operation: (signal: AbortSignal) => Promise<void>) {
  if (disabled.value) return
  const { signal } = session
  busy.value = true
  message.value = ""
  try {
    await operation(signal)
  } catch (error) {
    if (signal.aborted) return
    accountConflict.value = error instanceof AccountConflict
    message.value = error instanceof Error && !(error instanceof TypeError || error instanceof DOMException)
      ? error.message : "操作未完成，请核对网络和版本后重试。已保留本页修改。"
  } finally {
    if (!signal.aborted) busy.value = false
  }
}
function choosePhoto(event: MouseEvent) {
  const input = (event.currentTarget as HTMLButtonElement).previousElementSibling
  if (input instanceof HTMLInputElement) input.click()
}
function upload(event: Event, target: "fixture" | "finished" | number | {code:string} | {fixture:number}) {
  if (disabled.value) return
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ""
  if (!file) return
  attempt.value++
  const replacing = typeof target === "object" && "fixture" in target
  if (replacing && draft.value.fixturePhotos[target.fixture].markers.length) {
    message.value = "更换装夹图前，请先移除原图标点"
    return
  }
  if ((!replacing && full.value) || file.size > 10 * 1024 * 1024) {
    message.value = "每版最多六张照片，原图每张不得超过 10 MiB"
    return
  }
  void run(async signal => {
    const blob = await compressPhoto(file)
    if (signal.aborted) return
    const id = await props.upload(blob, signal)
    if (signal.aborted) return
    if (!id.trim()) throw new Error()
    if (replacing) draft.value.fixturePhotos[target.fixture].photoId = id
    else if (typeof target === "object") draft.value.childPhotos = { ...draft.value.childPhotos, [target.code]:id }
    else if (target === "fixture") draft.value.fixturePhotos.push({ photoId: id, markers: [] })
    else if (target === "finished") draft.value.finishedPhotoId = id
    else draft.value.steps[target].photoId = id
  })
}
function markFixture(index: number, point: Point) {
  if (disabled.value) return
  if (!child.value) { message.value = "请先选择待标记的子件"; return }
  draft.value.fixturePhotos[index].markers.push({ ...point, childCode: child.value })
  message.value = ""
}
function markSurface(point: Point) {
  if (disabled.value) return
  const rows = draft.value.surfaceRequirements
  rows.push({ ...point, bubble: rows.length+1, location: "", type: "NO_SPATTER", detail: "" })
}
function move(key: Parameters<typeof reorder>[1], index: number, target: number | null) {
  try {
    draft.value = reorder(draft.value, key, index, target)
    message.value = ""
  } catch (error) {
    message.value = (error as Error).message
  }
}
async function discardDraft() {
  if (!props.discard || !props.hasDraft?.() || disabled.value || changed.value ||
      !await actionConfirm.value?.ask("删除未发布的焊接指导书草稿？现行版和历史版将保留。", false, "danger") || disabled.value || changed.value) return
  let removed=false
  await run(async signal => { await props.discard!(signal); removed=true })
  if (removed && !session.signal.aborted) emit("back")
}
function submit(action: Action) {
  if (busy.value || expired.value || accountConflict.value || conflict.value) return
  const submitted = copy(draft.value)
  const snapshot = copy(submitted)
  snapshot.fixtureCode = snapshot.fixtureCode.trim()
  message.value = validate(snapshot, props.parts, action === "publish")
  if (message.value) { confirming.value = false; return }
  if (action === "publish" && !confirming.value) { confirming.value = true; return }
  confirming.value = false
  void run(async signal => {
    const receipt = await props.commit(action, copy(snapshot), signal)
    if (signal.aborted) return
    if (action === "publish") snapshot.status = "PUBLISHED"
    if (receipt?.version !== snapshot.version || dirty(submitted, draft.value)
        || (conflict.value && dirty(props.sop, snapshot))) {
      message.value = "回执与当前草稿不一致，请核对版本。本页修改已保留。"
      return
    }
    conflict.value = false
    baseline.value = copy(snapshot)
    draft.value = snapshot
    message.value = action === "publish" ? "已发布新版" : "草稿已保存"
  })
}
</script>

<template>
  <ActionConfirm ref="actionConfirm" />
  <p v-if="expired" role="alert">工作环境已切换，请重新打开作业指导书。</p>
  <FeedbackToast :message="message" :attempt="attempt" :persistent="accountConflict" />
  <article v-if="!expired" class="welding">
    <div class="row actions">
      <strong class="product-code" :title="draft.productCode">{{ draft.productCode }}</strong>
      <StatusBadge domain="welding" :status="draft.status" /><strong>V{{ draft.version }}</strong>
      <span v-if="bomCode && draft.status === 'PUBLISHED'">BOM 编码　{{ bomCode }}</span>
      <span v-if="busy || changed">{{ busy ? "处理中…" : "有未保存修改" }}</span>
      <strong v-if="confirming">确认发布 V{{ draft.version }}？{{ draft.version > 1 ? "旧版将自动作废。" : "" }}</strong>
      <ActionBar desk :actions="[
        defineAction('save', { label: '保存草稿', visible: draft.status==='DRAFT' && !confirming, enabled: !disabled, run: () => submit('save') }),
        defineAction('cloneDraft', { visible: draft.status==='PUBLISHED', run: () => { draft = cloneDraft(draft); message = '' } }),
        defineAction('publish', { label: '发布新版', visible: draft.status==='DRAFT' && !confirming && !!canPublish, enabled: !disabled, run: () => submit('publish') }),
        defineAction('publishConfirm', { visible: confirming, enabled: !busy, run: () => submit('publish') }),
        defineAction('delete', { label: '删除草稿', visible: draft.status==='DRAFT' && !confirming && !!hasDraft?.(), enabled: !disabled && !changed, run: () => discardDraft() }),
        defineAction('cancel', { visible: confirming, enabled: !busy, run: () => confirming=false }),
        defineAction('showList', { label: '返回列表', enabled: !busy, run: () => emit('back') })
      ]" />
    </div>
    <h1 v-if="draft.status !== 'PUBLISHED'">{{ draft.productName }} <span v-if="bomCode">BOM 编码　{{ bomCode }}</span></h1>
    <WeldingSopViewer v-if="draft.status === 'PUBLISHED'" embedded :sop="draft" :parts="parts" :images="images" :context-key="contextKey" />
    <p v-if="stale" role="alert">BOM 已变化，请核对后重新发布</p>
    <div v-if="conflict" role="alert" class="row">
      外部内容已变化，已保留本页修改。
      <button type="button" :disabled="busy || accountConflict" @click="reload">放弃本页修改并重新载入</button>
    </div>
    <template v-if="draft.status === 'DRAFT'">
      <fieldset :disabled="disabled">
        <label>变更原因（升版必填）<input v-model="draft.changeReason"></label>
        <section>
          <h2>01　待焊子件</h2>
          <div class="components">
            <div v-for="p in parts" :key="p.lineNo" class="part panel">
              <img v-if="draft.childPhotos?.[p.childProductCode]" :src="images[draft.childPhotos[p.childProductCode]]" :alt="p.childProductName">
              <div><strong>{{ p.childProductCode }} · {{ p.childProductName }}</strong>
                <div>{{ p.childProductSpec }} · 单耗 {{ p.unitUsageText }} {{ p.unit }}</div>
                <button v-if="draft.childPhotos?.[p.childProductCode]" type="button" @click="delete draft.childPhotos[p.childProductCode]">移除实物图</button>
                <template v-else>
                  <input hidden type="file" accept="image/*" :disabled="full" @change="upload($event,{code:p.childProductCode})">
                  <button type="button" :disabled="full" @click="choosePhoto">上传实物图</button>
                </template>
              </div>
            </div>
          </div>
          <template v-for="(_,code) in draft.childPhotos" :key="code">
            <button v-if="!parts.some(p => p.childProductCode === code)" type="button" @click="delete draft.childPhotos![code]">移除失效子件图 · {{ code }}</button>
          </template>
        </section>
        <section>
          <h2>02　焊具装夹</h2>
          <label>焊具编号<input v-model="draft.fixtureCode" required></label>
          <div class="picker">全版照片　{{ photoCount(draft) }} / {{ photoLimit }} 张
            <input hidden type="file" accept="image/*" :disabled="full" @change="upload($event,'fixture')">
            <button type="button" :disabled="full" @click="choosePhoto">上传装夹图</button>
          </div>
          <label>选择子件后点图标记<select v-model="child">
            <option value="">请选择子件</option>
            <option v-for="p in parts" :key="p.lineNo" :value="p.childProductCode">{{ p.childProductCode }} · {{ p.childProductName }}</option>
          </select></label>
          <div v-for="(photo,i) in draft.fixturePhotos" :key="i" class="pair panel fixture-panel">
            <SopPhoto :src="images[photo.photoId]" alt="装夹图" :points="photo.markers" editable :disabled="disabled"
              @mark="markFixture(i,$event)" @select="!disabled && (child = photo.markers[$event].childCode)"/>
            <div class="row">
              <div class="marker" v-for="(m,n) in photo.markers" :key="n">
                <b>{{ n+1 }}</b>
                <span>{{ m.childCode }} · {{ parts.find(p=>p.childProductCode===m.childCode)?.childProductName }}</span>
                <button type="button" @click="photo.markers.splice(n,1)">移除标点</button>
              </div>
              <div class="row">
                <input hidden type="file" accept="image/*" @change="upload($event,{fixture:i})">
                <button type="button" @click="choosePhoto">替换装夹图</button>
                <button type="button" @click="draft.fixturePhotos.splice(i,1)">移除装夹图</button>
              </div>
            </div>
          </div>
        </section>
        <section>
          <h2>03　焊接顺序</h2>
          <div v-for="(step,i) in draft.steps" :key="i" class="panel">
            <SopOrder :index="i" :count="draft.steps.length" @move="move('steps',i,$event)"/>
            <div class="pair">
              <div>
                <label>步骤标题<input v-model="step.title"></label>
                <label>焊接要点<textarea v-model="step.keyPoints"/></label>
                <label>工艺提示（点焊、满焊或翻面）<input v-model="step.hint"></label>
              </div>
              <div v-if="step.photoId">
                <img :src="images[step.photoId]" alt="步骤照片">
                <button type="button" @click="step.photoId = null">移除步骤照片</button>
              </div>
              <div v-else class="picker">
              <input hidden type="file" accept="image/*" :disabled="full" @change="upload($event,i)">
              <button type="button" :disabled="full" @click="choosePhoto">上传步骤图</button>
            </div>
            </div>
          </div>
          <button type="button" @click="draft.steps.push({ order: draft.steps.length+1, title: '', keyPoints: '', hint: '', photoId: null })">添加焊接步骤</button>
        </section>
        <section>
          <h2>04　成品表面与焊缝</h2>
          <template v-if="draft.finishedPhotoId">
            <p>点按成品图标注要求。更换照片前，请先移除原图标点。</p>
            <div class="pair">
              <div>
                <SopPhoto :src="images[draft.finishedPhotoId]" alt="成品图" :points="draft.surfaceRequirements" editable
                  :disabled="disabled" @mark="markSurface"/>
                <button type="button" :disabled="!!draft.surfaceRequirements.length" @click="draft.finishedPhotoId = null">移除成品图</button>
              </div>
              <div>
                <div v-for="(s,i) in draft.surfaceRequirements" :key="i" class="panel">
                  <SopOrder :index="i" :count="draft.surfaceRequirements.length" @move="move('surfaceRequirements',i,$event)"/>
                  <label>位置名称<input v-model="s.location"></label>
                  <label>要求类型<select v-model="s.type"><option v-for="(name,key) in requirements" :key="key" :value="key">{{ name }}</option></select></label>
                  <label>具体说明<input v-model="s.detail"></label>
                </div>
              </div>
            </div>
          </template>
          <div v-else class="picker">
              <input hidden type="file" accept="image/*" :disabled="full" @change="upload($event,'finished')">
              <button type="button" :disabled="full" @click="choosePhoto">上传成品图</button>
            </div>
        </section>
        <section>
          <h2>05　焊后非尺寸检验</h2>
          <button type="button" @click="draft.inspectionItems = renumber([...draft.inspectionItems,...inspectionTemplate()])">追加汽配焊接常用检验模板</button>
          <div v-for="(item,i) in draft.inspectionItems" :key="i" class="panel">
            <SopOrder :index="i" :count="draft.inspectionItems.length" @move="move('inspectionItems',i,$event)"/>
            <div class="pair">
              <label>检验项目<input v-model="item.name"></label>
              <label>检验类别<select v-model="item.category"><option v-for="(name,key) in categories" :key="key" :value="key">{{ name }}</option></select></label>
              <label>检验方法<input v-model="item.method"></label>
              <label>关联成品图气泡<select v-model="item.surfaceBubble">
                <option :value="null">不关联</option>
                <option v-for="s in draft.surfaceRequirements" :key="s.bubble" :value="s.bubble">{{ s.bubble }} · {{ s.location }}</option>
              </select></label>
            </div>
          </div>
          <button type="button" @click="draft.inspectionItems.push({ order: draft.inspectionItems.length+1, name: '', method: '', category: 'SURFACE_CHECK', surfaceBubble: null })">添加检验项</button>
        </section>
      </fieldset>
    </template>
  </article>
</template>

<style scoped src="./welding.css"></style>
<style scoped>
.welding { font-size: 14px; padding: 0 16px 16px; }
.welding :is(button,input,select) { min-height: 32px; padding: 4px 9px; }
.welding :is(h1,h2) { font-size: 17px; }
.welding section { margin-top: 14px; }
.components { display: grid; grid-template-columns: repeat(auto-fit,minmax(min(100%,310px),1fr)); gap: 10px; }
.part { display:flex; align-items:center; gap:12px; min-width:0; }
.fixture-panel > .row { display:grid; align-content:start; }
.marker { display:flex; gap:8px; align-items:center; padding-block:6px; border-bottom:1px solid #cfdbe4; }
.marker b { flex:none; display:grid; place-items:center; color:white; background:#095dbd; width:26px; height:26px; border-radius:50%; }
.marker button { margin-left:auto; flex:none; }
.part > div { min-width:0; }
.part img { width:92px; height:78px; object-fit:contain; }
.welding .pair { grid-template-columns: minmax(0, 3fr) minmax(0, 2fr); }
@media(min-width:850px) {
  fieldset > section:nth-of-type(2) { display:grid; grid-template-columns: minmax(0,1fr) minmax(130px,0.72fr) minmax(0,1.4fr); gap: 8px; }
  fieldset > section:nth-of-type(2) :is(h2,.panel) { grid-column:1/-1; }
}
@media(max-width:700px) { .welding .pair { grid-template-columns: minmax(0,1fr); } }
fieldset { padding: 0; margin: 0; border: 0; min-width: 0; }
label { display: grid; gap: 4px; margin-block: 8px; }
textarea { font: inherit; width: 100%; min-width: 0; color: inherit; background: white; resize: vertical; }
.panel { margin-block: 10px; }
.action-gap { margin-inline-start:auto; }
.product-code { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.welding .actions { position: sticky; top: 0; z-index: 3; flex-wrap: nowrap; margin:0; padding: 6px 0; background: white; border-bottom:1px solid #dce4ee; }
.welding .actions :is(button,.tag) { flex:none; font-size:13px; }
.welding .actions > span { overflow:hidden; text-overflow:ellipsis; }
.welding h1 { display:flex; flex-wrap:wrap; align-items:center; gap:14px; margin:12px 0; }
.welding h1 span { font-weight:400; font-size:14px; color:#42576c; }
.picker { display:grid; justify-items:start; gap:4px; margin-block:8px; }
.welding input[hidden] { display:none; }
</style>
