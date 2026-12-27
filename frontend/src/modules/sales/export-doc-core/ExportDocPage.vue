<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from "vue"
import { formatNumber } from "../../../shared/ui-constitution/numberFormat"
import TableCore from "../../../components/table/TableCore.vue"
import ExportDialog from "./ExportDialog.vue"
import ExportSource from "./ExportSource.vue"
import ExportDocWorkbench from "./ExportDocWorkbench.vue"
import { AccountConflict, exportDocApi, type Consignee, type Options, type Origin, type Payment,
  type Snapshot, type Summary } from "./exportDocApi"
import type { Source } from "./planning"
import "./exportDocs.css"

const props = defineProps<{ account:string; active:boolean; manage:boolean; canExport:boolean }>()
const emit = defineEmits<{ dirty:[boolean]; writing:[boolean] }>()
const api = exportDocApi(props.account)
const query = ref(""), status = ref(""), error = ref("")
const rows = ref<Summary[]>([])
const options = ref<Options>()
type Draft = { lines:Origin[]; branch:Consignee; bank:Payment; saved?:Snapshot }
const draft = shallowRef<Draft>()
const locked = computed(() => draft.value?.saved?.status === "LOCKED")
const editor = ref<InstanceType<typeof ExportDocWorkbench>>()
const changed = ref(false), discard = ref(false), conflict = ref(false)
const reading = shallowRef<AbortController>(), writing = shallowRef<AbortController>()
const busy = computed(() => !props.active || !!reading.value || !!writing.value || conflict.value)
const dirty = computed(() => changed.value || !!options.value)
watch(dirty, value => emit("dirty",value), {flush:"sync"})
watch(writing, value => emit("writing",!!value), {flush:"sync"})

const surface = ref<HTMLElement>()
const compact = ref(false)
watch(surface, (element, _, cleanup) => {
  if (!element) return
  const resize = new ResizeObserver(() => {
    if (element.clientWidth) compact.value = element.clientWidth < 910
  })
  resize.observe(element)
  cleanup(() => resize.disconnect())
})
const columns = computed(() => [
  {key:"number",title:"单证编号",width:compact.value ? 148 : 204}, {key:"name",title:"客户英文抬头",width:compact.value ? 128 : 180},
  {key:"owner",title:"收款主体",width:compact.value ? 100 : 162}, {key:"container",title:"柜型",width:112,visible:!compact.value},
  {key:"quantity",title:"数量",width:112,visible:!compact.value}, {key:"amount",title:"金额 (USD)",width:compact.value ? 109 : 142},
  {key:"status",title:"状态",width:compact.value ? 78 : 108}
])
const owner = (code:string) => code==="AGENT" ? "代理公司" : "自有美金账户"
const visible = computed(() => rows.value.filter(r => !status.value || r.status===status.value)
  .map(r => ({...r,amount:formatNumber(r.amount,"amount"),owner:owner(r.owner),status:r.status==="DRAFT"?"草稿":"已锁定"})))

function stop() {
  reading.value?.abort()
  writing.value?.abort()
  reading.value = writing.value = undefined
}
async function run<T>(write:boolean, task:(signal:AbortSignal)=>Promise<T>):Promise<T|undefined> {
  if (busy.value) return
  const slot = write ? writing : reading
  const controller = new AbortController()
  slot.value = controller
  error.value = ""
  try {
    const data = await task(controller.signal)
    if (!controller.signal.aborted && props.active) return data
  } catch (e) {
    if (controller.signal.aborted || !props.active) return
    if (e instanceof AccountConflict) {
      conflict.value = true
      rows.value = []
      options.value = undefined
      draft.value = undefined
      changed.value = discard.value = false
    }
    error.value = e instanceof Error && /[\u4e00-\u9fff]/.test(e.message) ? e.message :
      write ? "网络异常或写入超时，请保持内容不变重试" : "网络异常，请稍后重试"
  } finally {
    if (slot.value === controller) slot.value = undefined
  }
}
async function list() {
  const data = await run(false, signal => api.read<Summary[]>("?q="+encodeURIComponent(query.value),signal))
  if (data) rows.value = data
}
watch(() => props.active, active => {
  if (!active) stop()
  else if (!draft.value && !options.value) void list()
}, {immediate:true,flush:"sync"})
onBeforeUnmount(() => { stop(); emit("dirty",false); emit("writing",false) })
async function search(q:string) {
  const data = await run(false, signal => api.read<Options>("/references?q="+encodeURIComponent(q),signal))
  if (data) options.value = data
}
async function saveBranch(form:Consignee) {
  const data = await run(true, signal => api.write<Consignee>("/consignees",form.version ?? "0",form,signal))
  if (data && options.value) options.value.branches = [data,...options.value.branches.filter(b => b.id!==data.id)]
  return data
}
function start(lines:Origin[], branch:Consignee, bank:Payment) {
  changed.value = true
  draft.value = { lines, branch, bank }
  options.value = undefined
}
function restore(saved:Snapshot) {
  draft.value = { lines:saved.lines, branch:saved.branch, bank:saved.data.bank, saved }
  changed.value = false
}
async function open(id:string) {
  const data = await run(false, signal => api.read<Snapshot>("/"+id,signal))
  if (data) restore(data)
}
const source = computed<Source|undefined>(() => {
  if (!draft.value) return
  const {lines,branch,bank,saved} = draft.value
  return {
    tenantId:props.account, documentId:saved?.id,
    deck:{length:110,width:100,height:15,maxBoxes:12,tare:12,limit:1500},
    sellers:[{id:bank.owner,title:bank.title,banks:[{...bank,id:bank.number,currency:"USD"}]}],
    branches:[{...branch,id:branch.id!,title:branch.name}],
    lines:lines.map(l => ({...l,original:{owner:bank.owner,id:bank.number},
      box:{length:Number(l.box?.length),width:Number(l.box?.width),height:Number(l.box?.height)}}))
  }
})
async function persist(lock:boolean) {
  if (!draft.value || locked.value || !props.manage || busy.value) return
  const {saved,lines,bank,branch} = draft.value
  const settings = editor.value?.settings()
  if (!settings) { error.value = "请核对数量、箱规、收款信息及装柜红警"; return }
  if (lock && (!saved || changed.value)) return
  const data = lock ? saved!.data : {
    ...settings,id:saved?.id,bank,branchId:branch.id,branchVersion:branch.version,
    lines:settings.lines.map((l,i) => ({...l,orderVersion:lines[i].orderVersion,productVersion:lines[i].productVersion}))
  }
  const result = await run(true, signal => api.write<Snapshot>(lock?"/lock":"/save",saved?.version ?? "0",data,signal))
  if (result) restore(result)
}
async function download() {
  const saved = draft.value?.saved
  if (!saved || !locked.value || !props.canExport) return
  const file = await run(false, signal => api.read<Blob>("/"+saved.id+"/xlsx",signal))
  if (!file) return
  const link = document.createElement("a")
  link.href = URL.createObjectURL(file)
  link.download = saved.number+"-CI-PL.xlsx"
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href),1000)
}
function back() {
  if (changed.value && !discard.value) { discard.value = true; return }
  discard.value = changed.value = false
  draft.value = undefined
  void list()
}
</script>
<template>
  <section ref="surface" class="export-doc-page" aria-label="外贸单证 CI+PL">
    <p v-if="conflict" role="alert">{{ error }}</p>
    <template v-else-if="!draft">
      <form class="doc-strip" @submit.prevent="list">
        <input v-model.trim="query" aria-label="搜索单证" placeholder="单证编号或客户英文抬头">
        <select v-model="status" aria-label="按状态筛选">
          <option value="">全部状态</option><option value="DRAFT">草稿</option><option value="LOCKED">已锁定</option>
        </select>
        <button class="uc-btn" :disabled="busy">{{ reading?'查询中…':'查询' }}</button>
        <span>{{ visible.length }} 条</span>
        <button v-if="manage && !options" type="button" class="uc-btn end" data-kind="primary" :disabled="busy"
          @click="search('')">+ 新建单证</button>
      </form>
      <TableCore class="doc-list" test-id="export-doc-list" :layout-key="compact ? 'sales-export-docs-small' : 'sales-export-docs'" fill-column="name"
        :min-width="0" :columns="columns" :rows="visible" :row-key="row=>row.id">
        <template #cell="{row,column:{key}}">
          <button v-if="key==='number'" class="doc-link" :title="row.number" :disabled="busy" @click="open(row.id)">{{ row.number }}</button>
          <span v-else-if="key==='status'" class="stamp" :class="{locked:row.status==='已锁定'}">{{ row.status }}</span>
          <span v-else :title="String(row[key])" :class="{numeric:key==='amount' || key==='quantity'}">{{ row[key] }}</span>
        </template>
      </TableCore>
      <ExportSource v-if="options" :options="options" :active="active" :busy="busy" :save="saveBranch" :error="error"
        @clear="error=''" @cancel="options=undefined" @search="search" @create="start" />
    </template>
    <ExportDocWorkbench v-else-if="source" :key="draft.saved?.version" ref="editor"
      :source="source" :compact="compact" :initial="draft.saved?.data" connected :frozen="busy || locked || !manage"
      @change="changed=true; error=''">
      <template #identity>
        <b>{{ draft.saved?.number || '新建单证' }}</b>
        <span class="stamp" :class="{locked}">{{ locked?'已锁定':'草稿' }}</span>
      </template>
      <template #actions>
        <button class="uc-btn end" :data-kind="locked?'primary':undefined" :disabled="busy" @click="back">返回列表</button>
        <button v-if="!locked && manage && changed" class="uc-btn" data-kind="primary" :disabled="busy" @click="persist(false)">保存</button>
        <button v-else-if="!locked && manage" class="uc-btn" data-kind="primary" :disabled="busy" @click="persist(true)">锁定单证</button>
        <button v-else-if="locked && canExport" class="uc-btn output" :disabled="busy" @click="download">导出 CI+PL Excel</button>
      </template>
      <template #address>
        <b class="doc-owner">{{ owner(draft.bank.owner) }} · {{ draft.saved?'收款已绑定':'待绑定' }}</b>
        <span>{{ draft.branch.origin }} → {{ draft.branch.destination }}</span>
        <span>收货人　{{ draft.branch.consignee }}</span><span>通知方　{{ draft.branch.notify }}</span>
        <span>收货地址　{{ draft.branch.address }}</span>
      </template>
    </ExportDocWorkbench>
    <ExportDialog v-if="discard && active" title="放弃未保存的更改？" :busy="busy" @close="discard=false">
      <footer class="doc-strip">
        <button class="uc-btn" @click="discard=false">取消</button><button class="uc-btn" data-kind="primary" @click="back">放弃并返回</button>
      </footer>
    </ExportDialog>
    <div v-if="error && !conflict && !options" class="doc-error" role="alert">
      {{ error }} <button class="doc-link" @click="error=''">关闭</button>
    </div>
  </section>
</template>
