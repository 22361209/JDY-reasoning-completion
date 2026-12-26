<script lang="ts">
import type { Item, Reading } from "./tolerance"
import type { Balloon, Page } from "./drawingCanvas"

export interface InspectionDraft {
  selected: string[]
  readings: readonly Reading[]
  inputs: Record<string,string>
  fields: { mold: string; heat: string; location: string; task: string }
  photos: { name: string; bytes: number }[]
}
export interface InspectionRepository {
  submit(accountSetId: string, inspectionKey: string, data: InspectionDraft, photos: Blob[]): Promise<void>
}
</script>

<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, watch, ref, nextTick } from "vue"
import { appendReading, judge, summarize, interval, limits } from "./tolerance"
import { draftStore, recoverPhotos } from "./mobileDraftStore"
import { byteLimit, compressPhoto, photoLimit } from "./photoCompressor"
import DrawingBalloonCanvas from "./DrawingBalloonCanvas.vue"
import "./quality.css"

// Parent mounts a fresh instance per immutable inspection snapshot and operator.
const props = defineProps<{
  accountSetId: string; inspectionKey: string; items: (Item & Balloon)[]
  samples: number; page: Page; src: string; repository: InspectionRepository
}>()
const emit = defineEmits<{ submitted: [] }>()
const { accountSetId, inspectionKey } = props
const warning = ref("")
const message = ref("")
const blocked = ref(false)
const busy = ref(false)
const done = ref(false)
const expanded = ref(true)
const selected = ref<string>()
const canvas = ref<InstanceType<typeof DrawingBalloonCanvas>>()
const cards = new Map<string, HTMLElement>()
function bindCard(id: string, el: unknown) {
  if (el instanceof HTMLElement) cards.set(id,el)
  else cards.delete(id)
}
const files: (Blob | undefined)[] = []
const draft = ref<InspectionDraft>({
  selected: props.items.map(i => i.id), readings: [], inputs: {}, photos: [],
  fields: { mold: "", heat: "", location: "", task: "" }
})
const labels = { mold: "模具号", heat: "炉批号", location: "机台 / 仓库", task: "生产任务单" }
const statuses = { PASS: "合格", FAIL: "不合格", INCOMPLETE: "未测完", PENDING: "待测", SKIPPED: "跳过", INVALID: "格式错误" }
const store = draftStore<InspectionDraft>(accountSetId, inspectionKey, text => warning.value = text)
function summary(data: InspectionDraft) {
  return summarize(props.items,data.selected,props.samples,data.readings)
}
const result = computed(() => summary(draft.value))
const openInputs = computed(() => Object.keys(draft.value.inputs).length)
const missing = computed(() => draft.value.photos.length > 0 && draft.value.photos.some((_,i) => !files[i]))
const canSubmit = computed(() => !blocked.value && !busy.value && !done.value && !missing.value &&
  !result.value.incomplete && !openInputs.value)
watch(() => [props.accountSetId,props.inspectionKey], () => {
  store.flush()
  blocked.value = true
  message.value = "检验单已切换，请重新打开"
}, { flush: "sync" })
watch(draft, data => {
  if (!done.value && !blocked.value) store.save(data)
}, { deep: true, flush: "sync" })
function onVisibility() {
  if (document.hidden) store.flush()
}
onMounted(() => {
  try {
    const saved = store.load()
    if (saved) {
      summary(saved)
      if (!saved.fields || !saved.inputs) throw new Error()
      const { photos, discarded } = recoverPhotos(saved.photos, photoLimit, byteLimit)
      saved.photos = photos
      files.length = saved.photos.length
      draft.value = saved
      void store.flush()
      message.value = discarded ? "已恢复测量记录，部分照片信息损坏，请核对并补拍" : "已恢复本机草稿，请核对后提交"
    }
  } catch {
    blocked.value = true
    message.value = "本机草稿不可读，请检查存储权限或联系管理员，原记录已保留"
  }
  window.addEventListener("pagehide",store.flush)
  document.addEventListener("visibilitychange",onVisibility)
})
onBeforeUnmount(() => {
  window.removeEventListener("pagehide",store.flush)
  document.removeEventListener("visibilitychange",onVisibility)
  store.flush()
})
function locate(id: string) {
  selected.value = id
  cards.get(id)?.scrollIntoView({ block: "start", behavior: "smooth" })
}
async function focusMarker(id: string) {
  selected.value = id
  if (expanded.value) {
    await nextTick()
    canvas.value?.center(id)
  }
}
function describe(item: Item) {
  if (item.kind === "QUALITATIVE") return "定性检验"
  const { minVal, maxVal } = interval(item)
  if (minVal === null) return "≤ " + maxVal
  if (maxVal === null) return "≥ " + minVal
  const prefix = "nominal" in item ? item.nominal+" "+item.upper+" / "+item.lower+" → " : ""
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
  return props.items.map(item => Array.from({ length: props.samples }, (_,i) => {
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
  if (!file || busy.value || files.length >= photoLimit) return
  busy.value = true
  try {
    const blob = await compressPhoto(file)
    files.push(blob)
    draft.value.photos.push({ name: file.name, bytes: blob.size })
    message.value = "照片已压缩，提交前请勿关闭页面"
  } catch (error) {
    message.value = error instanceof Error ? error.message : "请重拍照片"
  } finally { busy.value = false }
}
function removePhoto(index: number) {
  files.splice(index,1)
  draft.value.photos.splice(index,1)
}
async function submit() {
  if (!canSubmit.value) return
  busy.value = true
  try {
    const snapshot: InspectionDraft = JSON.parse(JSON.stringify(draft.value))
    const photos = files.slice() as Blob[]
    const submitted = await store.flush()
    if (submitted === undefined || blocked.value) return
    await props.repository.submit(accountSetId,inspectionKey,snapshot,photos)
    done.value = true
    await store.clear(submitted)
    message.value = "检验单已提交"
    emit("submitted")
  } catch { message.value = "提交未确认，请核对网络和单据状态后重试" }
  finally { busy.value = false }
}
</script>

<template>
  <section class="quality-sheet" :class="{ collapsed: !expanded }">
    <header v-if="!blocked">
      <div class="q-line">
        <strong>现场检验 · {{ samples }} 件</strong>
        <button type="button" @click="expanded = !expanded">{{ expanded ? '收起' : '展开' }}图纸</button>
      </div>
      <DrawingBalloonCanvas v-show="expanded" ref="canvas" :page="page" :src="src" :markers="items"
        :selected="selected" @select="locate" />
      <div v-if="message" role="status">{{ message }}</div>
      <div v-if="warning" role="alert">{{ warning }}</div>
    </header>
    <p v-else role="alert">{{ message }}</p>
    <fieldset v-if="!blocked && !done" :disabled="busy">
      <details>
        <summary>现场信息（选填）</summary>
        <label v-for="(label,field) in labels" :key="field">{{ label }}
          <input v-model="draft.fields[field]" />
        </label>
      </details>
      <p>勾选本次抽检项目，确认读数后不可修改。</p>
      <article v-for="(item,i) in items" :key="item.id"
        :ref="el => bindCard(item.id,el)"
        :class="{ active: selected === item.id }" @click="focusMarker(item.id)" @focusin="focusMarker(item.id)">
        <div class="q-line">
          <label><input v-model="draft.selected" type="checkbox" :value="item.id"
            :disabled="rows[i].some(row => row.history.length || row.k in draft.inputs)" />
            <b>{{ i+1 }}</b> {{ item.name }}</label>
          <strong :class="result.results[i].status">{{ statuses[result.results[i].status] }}</strong>
        </div>
        <div>{{ describe(item) }}</div>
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
                <input v-model="draft.inputs[row.k]" inputmode="decimal" :aria-label="item.name+' 样件'+row.sample"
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
      <article>
        <label>现场照片 {{ draft.photos.length }} / {{ photoLimit }}
          <input type="file" accept="image/*" capture="environment" :disabled="draft.photos.length >= photoLimit" @change="takePhoto" />
        </label>
        <div v-for="(photo,i) in draft.photos" :key="i" class="q-line">
          {{ photo.name }} · {{ Math.ceil(photo.bytes/1000) }} KB
          <strong v-if="!files[i]" class="FAIL">请移除后补拍</strong>
          <button type="button" @click="removePhoto(i)">移除</button>
        </div>
      </article>
      <footer class="q-line">
        <strong :class="result.status">{{ statuses[result.status] }}</strong>
        <small v-if="openInputs">有未确认输入</small>
        <button type="button" :disabled="!canSubmit" @click="submit">提交检验</button>
      </footer>
    </fieldset>
  </section>
</template>
