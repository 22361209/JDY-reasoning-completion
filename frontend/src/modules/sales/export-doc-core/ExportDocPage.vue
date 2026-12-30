<script setup lang="ts">
import { runOutputTransfer } from "../../../services/outputPipeline.ts"
import { useOutputTask } from "../../../composables/useOutputTask.ts"
import { permissionReason } from "../../../shared/standards/permissions/permissionReason.ts"
import { PERMISSIONS } from "../../../shared/standards/permissions/permissionCatalog.generated.ts"
import StatusBadge from "../../../components/ui/StatusBadge.vue"
import AppSearchTagInput from "../../../components/ui/AppSearchTagInput.vue"
import AppSearchEmpty from "../../../components/ui/AppSearchEmpty.vue"
import { searchParams } from "../../../components/ui/searchTerms.ts"
import ActionBar from "../../../components/ActionBar.vue"
import { defineAction } from "../../../components/actions/actionRegistry"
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

const searchBox = ref<InstanceType<typeof AppSearchTagInput>>()
const props = defineProps<{ account:string; active:boolean; manage:boolean; canExport:boolean }>()
const emit = defineEmits<{ dirty:[boolean]; writing:[boolean] }>()
const api = exportDocApi(props.account)
const query = ref<string[]>([]), status = ref(""), error = ref("")
const rows = ref<Summary[]>([])
const options = ref<Options>()
type Draft = { lines:Origin[]; branch:Consignee; bank:Payment; saved?:Snapshot }
const draft = shallowRef<Draft>()
const locked = computed(() => draft.value?.saved?.status === "LOCKED")
const editor = ref<InstanceType<typeof ExportDocWorkbench>>()
const changed = ref(false), discard = ref(false), conflict = ref(false)
const scope = new AbortController()
const reading = shallowRef<AbortController>()
const writing = ref(false)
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
  {key:"quantity",title:"数量",width:112,visible:!compact.value, valueType: "quantity" as const }, {key:"amount",title:"金额 (USD)",width:compact.value ? 109 : 142, valueType: "amount" as const },
  {key:"status",title:"状态",width:compact.value ? 78 : 108}
])
const owner = (code:string) => code==="AGENT" ? "代理公司" : "自有美金账户"
const visible = computed(() => rows.value.filter(r => !status.value || r.status===status.value)
  .map(r => ({...r,amount:formatNumber(r.amount,"amount"),owner:owner(r.owner),status:r.status==="DRAFT"?"草稿":"已锁定"})))

function stopRead() {
  reading.value?.abort()
  reading.value = undefined
}
function cancelSource() {
  if (writing.value) return
  stopRead()
  options.value = undefined
}
function failed(e:unknown, write:boolean) {
  if (e instanceof AccountConflict) {
    conflict.value = true
    rows.value = []
    options.value = undefined
    draft.value = undefined
    changed.value = discard.value = false
  }
  error.value = e instanceof Error && /[一-鿿]/.test(e.message) ? e.message :
    write ? "网络异常或写入超时，请保持内容不变重试" : "网络异常，请稍后重试"
}
async function read<T>(path:string, apply:(data:T)=>void) {
  if (!props.active || conflict.value || writing.value || scope.signal.aborted) return
  stopRead()
  const request = new AbortController()
  reading.value = request
  error.value = ""
  const current = () => props.active && !request.signal.aborted && !conflict.value && reading.value === request
  try {
    const data = await api.read<T>(path,request.signal)
    if (current()) apply(data)
  } catch (e) {
    if (current()) failed(e,false)
  } finally {
    if (reading.value === request) reading.value = undefined
  }
}
// A hidden tab still owns its write and must receive the committed version.
async function write<T>(path:string, version:string, data:object, apply:(value:T)=>void) {
  if (busy.value || scope.signal.aborted || !props.manage) return
  writing.value = true
  error.value = ""
  try {
    const result = await api.write<T>(path,version,data,scope.signal)
    if (!scope.signal.aborted) {
      if (!props.active) refreshedWhileAway = true
      apply(result)
      return result
    }
  } catch (e) {
    if (!scope.signal.aborted) failed(e,true)
  } finally {
    writing.value = false
  }
}
function list() {
  return read<Summary[]>("?"+searchParams(query.value),data => { rows.value = data })
}
let lastSourceQuery: string[] = []
let refreshedWhileAway = false
watch(() => props.active, active => {
  if (!active) stopRead()
  else if (writing.value || conflict.value) return
  else if (refreshedWhileAway) { refreshedWhileAway = false; return }
  else if (!draft.value && !options.value) void list()
  else if (options.value) void search(lastSourceQuery)
  else if (draft.value?.saved && !locked.value && !changed.value) void open(draft.value.saved.id)
}, {immediate:true,flush:"sync"})
onBeforeUnmount(() => {
  stopRead()
  scope.abort()
  emit("dirty",false)
  emit("writing",false)
})
function search(q:string[]) {
  lastSourceQuery = q
  return read<Options>("/references?"+searchParams(q),data => { options.value = data })
}
function saveBranch(form:Consignee) {
  return write<Consignee>("/consignees",form.version ?? "0",form,data => {
    if (options.value) options.value.branches = [data,...options.value.branches.filter(b => b.id!==data.id)]
  })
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
function open(id:string) {
  return read<Snapshot>("/"+id,restore)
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
  await write<Snapshot>(lock?"/lock":"/save",saved?.version ?? "0",data,restore)
}
const output = useOutputTask()
async function download() {
  const saved = draft.value?.saved
  if (busy.value || !saved || !locked.value || !props.canExport || scope.signal.aborted) return
  const request = new AbortController()
  reading.value = request
  error.value = ""
  try {
    await output.run("xlsx",signal=>runOutputTransfer({
      url:"/api/sales/export-docs/"+saved.id+"/xlsx", title:"外贸单证_CI-PL", billNo:saved.number,
      account:props.account, ext:"xlsx", signal:AbortSignal.any([signal,AbortSignal.timeout(15000)]),
      current:()=>props.active && props.canExport && !conflict.value && saved===draft.value?.saved,
      onFailure:(_,changed)=>{ if (changed) failed(new AccountConflict(),false) }
    }),request.signal)
  } finally {
    if (reading.value===request) reading.value=undefined
  }
}
function back() {
  if (writing.value) return
  stopRead()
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
      <form class="doc-strip" @submit.prevent="searchBox?.submit()">
        <AppSearchTagInput ref="searchBox" v-model="query" :disabled="busy" aria-label="搜索单证" placeholder="单证编号或客户英文抬头" @query="list()" />
        <select v-model="status" aria-label="按状态筛选">
          <option value="">全部状态</option><option value="DRAFT">草稿</option><option value="LOCKED">已锁定</option>
        </select>
        <span>{{ visible.length }} 条</span>
        <ActionBar desk :actions="[
          defineAction('create', { label: '+ 新建单证', visible: !options, enabled: manage && !busy, title: manage ? undefined : permissionReason(PERMISSIONS.SALES_EXPORT_DOC_MANAGE), run: () => search([]) }),
          defineAction('query', { label: reading ? '查询中…' : '查询', enabled: !busy, run: () => searchBox?.submit() })
        ]" />
      </form>
      <AppSearchEmpty v-if="!busy && !error && !visible.length" :terms="query" @clear="searchBox?.clear()" />
      <TableCore :loading="!!reading" class="doc-list" test-id="export-doc-list" :layout-key="compact ? 'sales-export-docs-small' : 'sales-export-docs'" fill-column="name"
        :min-width="0" :columns="columns" :rows="visible" :row-key="row=>row.id">
        <template #cell="{row,column:{key}}">
          <AppButton size="xs" variant="link" v-if="key==='number'" :title="row.number" :disabled="busy" @click="open(row.id)">{{ row.number }}</AppButton>
          <StatusBadge v-else-if="key==='status'" appearance="text" domain="export" :status="row.status" />
          <span v-else :title="String(row[key])" :class="{numeric:key==='amount' || key==='quantity'}">{{ row[key] }}</span>
        </template>
      </TableCore>
      <ExportSource v-if="options" :options="options" :active="active" :writing="writing" :reading="!!reading" :save="saveBranch" :error="error"
        @clear="error=''" @cancel="cancelSource" @search="search" @create="start" />
    </template>
    <ExportDocWorkbench v-else-if="source" :key="draft.saved?.version" ref="editor"
      :source="source" :compact="compact" :initial="draft.saved?.data" connected :frozen="busy || locked || !manage"
      :commands="[
        defineAction('save', { visible: !locked && changed, enabled: manage && !busy, title: manage ? undefined : permissionReason(PERMISSIONS.SALES_EXPORT_DOC_MANAGE), run: () => persist(false) }),
        defineAction('lockDocument', { visible: !locked && manage && !changed, enabled: !busy, run: () => persist(true) }),
        defineAction('export', { label: '导出 CI+PL Excel', visible: locked && canExport, enabled: !busy, run: () => download() }),
        defineAction('showList', { label: '返回列表', enabled: !writing, run: () => back() })
      ]"
      @change="changed=true; error=''">
      <template #identity>
        <b>{{ draft.saved?.number || '新建单证' }}</b>
        <StatusBadge :status="locked ? 'export.LOCKED' : 'export.DRAFT'" />
      </template>
      <template #address>
        <b class="doc-owner">{{ owner(draft.bank.owner) }} · {{ draft.saved?'收款已绑定':'待绑定' }}</b>
        <span>{{ draft.branch.origin }} → {{ draft.branch.destination }}</span>
        <span>收货人　{{ draft.branch.consignee }}</span><span>通知方　{{ draft.branch.notify }}</span>
        <span>收货地址　{{ draft.branch.address }}</span>
      </template>
    </ExportDocWorkbench>
    <ExportDialog v-if="discard && active" title="放弃未保存的更改？" :busy="!!writing" @close="discard=false">
      <footer class="doc-strip">
        <AppButton variant="secondary" type="button" :disabled="!!writing" @click="discard=false">取消</AppButton>
        <AppButton variant="danger" type="button" :disabled="!!writing" @click="back">放弃并返回</AppButton>
      </footer>
    </ExportDialog>
    <div v-if="error && !conflict && !options" class="doc-error" role="alert">
      {{ error }} <AppButton size="xs" variant="link" @click="error=''">关闭</AppButton>
    </div>
  </section>
</template>
