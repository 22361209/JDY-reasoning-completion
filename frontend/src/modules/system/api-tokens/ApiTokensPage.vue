<script setup lang="ts">
import { runOutputTransfer } from "../../../services/outputPipeline.ts"
import { useOutputTask } from "../../../composables/useOutputTask.ts"
import StatusBadge from "../../../components/ui/StatusBadge.vue"
import { formatDateTime, supportsAccountZone } from "../../../shared/ui-constitution/dateFormat"
import AppNumberInput from "../../../components/ui/AppNumberInput.vue";
import AppDateInput from "../../../components/ui/AppDateInput.vue";
import AppSearchTagInput from "../../../components/ui/AppSearchTagInput.vue"
import AppSearchEmpty from "../../../components/ui/AppSearchEmpty.vue"
import { computed, nextTick, onBeforeUnmount, onMounted, ref, toRefs, watch } from "vue"
import SettingsShell from "../../../components/SettingsShell.vue"
import TableCore, {type TableCoreColumn} from "../../../components/table/TableCore.vue"
import { dialogDismiss, showLayer } from "../../workspace/overlayStack"
import { copyNumber } from "../../mobile/copyNumber"
import { instructions, matching, scopesFor, states, type ApiKeyRow } from "./tokenModel"

type Option = {id:string; code:string; name:string}
type Data = {items:ApiKeyRow[]; accounts:Option[]; roles:Option[]; labels:Record<string,string>}
const searchBox = ref<InstanceType<typeof AppSearchTagInput>>()
const props=defineProps<{accountSetId:string;isPlatformAdmin:boolean}>()
const {accountSetId,isPlatformAdmin}=toRefs(props)
const emit=defineEmits<{writing:[value:boolean]}>()
const loading=ref(false), writing=ref(false), needsCheck=ref(false)
const data=ref<Data>({items:[],accounts:[],roles:[],labels:{}})
const query = ref<string[]>([]), status=ref(""), error=ref(""), feedback=ref("")
const rows=computed(()=>matching(data.value.items,query.value,status.value))
const modal=ref<HTMLDialogElement>(), secret=ref(""), selected=ref<ApiKeyRow>()
const title=ref(""), docs=instructions(window.location.origin)
const output = useOutputTask()
function downloadDocs() {
  return output.run("openapi",signal=>runOutputTransfer({
    url:docs.address, title:"接口文档_OpenAPI", ext:"json", signal, account:accountSetId.value,
    current:()=>!!modal.value?.open && !!title.value
  }))
}
const blank=()=>({name:"",accountSetId:"",roleCode:"",expiresAt:"",rateLimitPerMin:60,allowWriteDraft:false,scopes:[] as string[]})
const form=ref(blank())
const columns:TableCoreColumn[]=[
  {key:"name",title:"名称 / 前缀",width:132,visibilityLocked:true},
  {key:"account",title:"账套 / 权限组",width:98},
  {key:"scopes",title:"授权范围",width:88},
  {key:"rate",title:"每分钟",width:68,align:"right"},
  {key:"expires",title:"有效期至",width:88},
  {key:"last",title:"最近调用",width:110},
  {key:"status",title:"状态",width:64},
  {key:"action",title:"操作",width:58,minWidth:58,filterable:false,visibilityLocked:true}
]
function cell(row:ApiKeyRow,column:TableCoreColumn) {
  switch(column.key) {
    case "name":return [row.name,row.tokenPrefix+"…"]
    case "account":return [row.accountName,row.roleName]
    case "scopes":return [row.allowWriteDraft?"可建草稿":"只读",row.scopes.map(s=>data.value.labels[s]).join("、")]
    case "rate":return [row.rateLimitPerMin+" 次"]
    case "expires":return row.expiresAt?stamp(row.expiresAt).split(" "):["长期"]
    case "last":return [row.lastUsedAt?stamp(row.lastUsedAt).slice(0,-3):"未调用",row.lastUsedIp || ""]
    case "status":return [states[row.status]]
    default:return [""]
  }
}
const label=(row:ApiKeyRow,column:TableCoreColumn)=>cell(row,column).join(" ")
let release:(()=>void)|undefined
function dismiss() { output.cancel(); release?.();release=undefined }
const backdrop=dialogDismiss(close, () => writing.value || !title.value,
  () => !!secret.value || (title.value==="新建 API 密钥" && JSON.stringify(form.value)!==JSON.stringify(blank())))
const life=new AbortController()
let readController:AbortController|undefined
let readSeq=0
import { accountInstant } from "../../../components/ui/accountDateTime"
import { useSessionStore } from "../../../stores/session"
const {accountTimeZone}=useSessionStore()
const stamp=(s:string)=>formatDateTime(s, {timeZone:accountTimeZone.value})
const headers=()=>({"X-Account-Set-Id":accountSetId.value})
function post(body:object) {
  return {signal:AbortSignal.any([life.signal,AbortSignal.timeout(20000)]),cache:"no-store" as const,
    method:"POST",headers:{...headers(),"Content-Type":"application/json"},body:JSON.stringify(body)}
}
class RequestError extends Error {}
function checked(response:Response,signal:AbortSignal) {
  signal.throwIfAborted()
  if (response.status===409 && response.headers.get("X-Account-Conflict")==="true") {
    reset()
    throw new RequestError("账套已切换，请刷新工作台后重试。")
  }
  if (response.status===403 || response.status===401) {
    reset()
    if (response.status === 403 && !life.signal.aborted && !window.__bldFetchWrapped) window.dispatchEvent(new Event("partner-permission-refresh"))
    throw new RequestError("请重新核对登录状态和系统管理员权限。")
  }
  if (!response.ok) throw new RequestError(response.status===409?"密钥状态有变化，请刷新列表。":
    response.status===400?"请核对名称、有效期、权限和限流。":"操作失败，请刷新列表。")
  return response
}
function stopRead() {
  readSeq++
  readController?.abort()
  loading.value=false
}
async function load() {
  if (life.signal.aborted || !isPlatformAdmin.value) return
  stopRead()
  const seq=readSeq
  readController=new AbortController()
  const signal=AbortSignal.any([readController.signal,life.signal,AbortSignal.timeout(20000)])
  loading.value=true
  error.value=""
  try {
    const result=await checked(await fetch("/api/system/api-tokens",{signal,headers:headers(),cache:"no-store"}),signal).json()
    signal.throwIfAborted()
    if (seq!==readSeq || !Array.isArray(result?.items)) throw new Error()
    data.value=result
    needsCheck.value=false
  } catch (e) {
    if (!life.signal.aborted && (seq===readSeq || e instanceof RequestError))
      error.value=e instanceof RequestError?e.message:"列表读取失败，请刷新后核实结果。"
  } finally { if (seq===readSeq) loading.value=false }
}
async function show(name:string,row?:ApiKeyRow) {
  if (writing.value || life.signal.aborted) return
  dismiss()
  form.value=blank()
  secret.value=error.value=feedback.value=""
  selected.value=row
  title.value=name
  await nextTick()
  if (modal.value && title.value===name && !release && !life.signal.aborted)
    release=showLayer(modal.value,backdrop.close)
}
function reset() {
  stopRead()
  data.value={items:[],accounts:[],roles:[],labels:{}}
  needsCheck.value=true
  clearModal()
}
function clearModal() {
  secret.value=title.value=feedback.value=error.value=""
  selected.value=undefined
  form.value=blank()
  dismiss()
}
function close() {
  if (!writing.value) clearModal()
}
async function write(job:()=>Promise<void>) {
  if (writing.value || life.signal.aborted || !isPlatformAdmin.value || needsCheck.value) return
  stopRead()
  writing.value=true
  emit("writing",true)
  error.value=""
  try { await job() }
  catch (e) {
    if (life.signal.aborted) return
    if (e instanceof RequestError) error.value=e.message
    else {
      needsCheck.value=true
      clearModal()
      await load()
      if (!life.signal.aborted && !error.value)
        error.value="结果未确认，请先核对下方最新列表。若已创建但未保存密钥，请吊销后重新创建。"
    }
  } finally {
    writing.value=false
    if (!life.signal.aborted) emit("writing",false)
  }
}
async function create() {
  const f=form.value
  const scopes=scopesFor(f.scopes,f.allowWriteDraft)
  if (!scopes.length || f.allowWriteDraft && !scopes.some(s=>s.endsWith(".create"))) throw new RequestError("请勾选相应的授权范围。")
  if (!supportsAccountZone(accountTimeZone.value)) throw new RequestError("当前浏览器无法识别账套时区，已停止创建密钥。请更新浏览器或联系管理员核对账套时区。")
  const ts=accountInstant(f.expiresAt, accountTimeZone.value)
  if (f.expiresAt && !(Number.isFinite(ts) && ts>Date.now())) throw new RequestError("有效期必须晚于当前时间。")
  const options=post({...f,scopes,expiresAt:f.expiresAt?new Date(ts).toISOString():null})
  const response=await fetch("/api/system/api-tokens",options)
  // A gateway failure can follow a successful commit. Reconcile before retrying.
  if (response.status===502 || response.status===504) throw new Error()
  const result=await checked(response,options.signal).json()
  options.signal.throwIfAborted()
  if (typeof result?.token!=="string" || !/^bld_live_[a-f0-9]{64}$/.test(result.token)) throw new Error()
  secret.value=result.token
  title.value="请立即保存密钥"
  void load()
}
async function revoke() {
  if (!selected.value) return
  const {id,version}=selected.value
  const options=post({id,expectedVersion:version})
  await checked(await fetch("/api/system/api-tokens/revoke",options),options.signal).text()
  options.signal.throwIfAborted()
  clearModal()
  void load()
}
async function copy(value:string) {
  const dialog=modal.value
  if (!dialog || !value) return
  const copied=await copyNumber(value,dialog)
  if (life.signal.aborted || !dialog.open) return
  feedback.value=copied?"已复制":"复制失败，请手动复制所选文字。"
  if (!copied) {
    const block=Array.from(dialog.querySelectorAll("pre")).find(node=>node.textContent===value)
    const selection=window.getSelection()
    if (block && selection) {
      const range=document.createRange()
      range.selectNodeContents(block)
      selection.removeAllRanges()
      selection.addRange(range)
    }
  }
}
function invalidate() {
  if (writing.value && !life.signal.aborted) emit("writing",false)
  life.abort()
  reset()
}
watch([accountSetId,isPlatformAdmin],invalidate,{flush:"sync"})
onMounted(load)
onBeforeUnmount(invalidate)
</script>

<template>
  <SettingsShell>
    <section class="keys">
      <div class="erp-settings-toolbar">
        <AppSearchTagInput ref="searchBox" v-model="query" aria-label="搜索密钥" placeholder="名称、前缀、账套或权限组" />
        <select v-model="status" aria-label="密钥状态"><option value="">全部状态</option>
          <option v-for="(text,key) in states" :key :value="key">{{ text }}</option>
        </select>
        <AppButton variant="secondary" :disabled="writing" @click="load">刷新</AppButton>
        <div class="actions">
          <AppButton variant="secondary" :disabled="writing" @click="show('接入文档与 MCP 配置')">接入文档与 MCP 配置</AppButton>
          <AppButton variant="primary" :disabled="writing || loading || needsCheck" @click="show('新建 API 密钥')">+ 新建 API 密钥</AppButton>
        </div>
      </div>
      <p v-if="error && !title" role="alert">{{ error }}</p>
      <TableCore test-id="api-token-grid" table-label="API 密钥" layout-key="settings:api-tokens" fill-width
        :columns="columns" :rows="rows" :row-key="row=>row.id" :cell-title="label" :filter-value="label">
        <template #cell="{row,column}">
          <template v-if="column.key==='action'">
            <AppButton size="xs" variant="link" tone="danger" v-if="row.status!=='REVOKED'" :disabled="writing || loading || needsCheck" @click="show('吊销密钥',row)">吊销</AppButton>
          </template>
          <StatusBadge v-else-if="column.key==='status'" domain="token" appearance="text" :status="row.status" />
          <div v-else class="value">{{ cell(row,column)[0] }}<small>{{ cell(row,column)[1] }}</small></div>
        </template>
      </TableCore>
      <AppSearchEmpty v-if="!rows.length" :terms="loading || error ? [] : query" @clear="searchBox?.clear()">{{ loading?"正在读取…":"暂无符合条件的密钥" }}</AppSearchEmpty>
      <dialog ref="modal" class="erp-settings-dialog settings-modal" aria-labelledby="token-title" @cancel.prevent @pointerdown="backdrop.pointerdown"
        @pointercancel="backdrop.pointercancel" @click="backdrop.click">
        <header><h3 id="token-title">{{ title }}</h3>
          <ModalClose inline :disabled="writing" @close="backdrop.close"/>
        </header>
        <p v-if="error" role="alert">{{ error }}</p>
        <form v-if="title==='新建 API 密钥'" @submit.prevent="write(create)">
          <fieldset :disabled="writing" class="erp-settings-fields">
            <label>密钥名称<input v-model.trim="form.name" required maxlength="80" placeholder="例如，仓库查询助手"></label>
            <label>绑定账套<select v-model="form.accountSetId" required><option value="">请选择</option>
              <option v-for="a in data.accounts" :key="a.id" :value="a.id">{{ a.name }}（{{ a.code }}）</option></select></label>
            <label>权限组<select v-model="form.roleCode" required><option value="">请选择</option>
              <option v-for="r in data.roles" :key="r.code" :value="r.code">{{ r.name }}</option></select></label>
            <label>每分钟次数<AppNumberInput v-model.number="form.rateLimitPerMin" required :decimals="0" min="1" max="600" /></label>
            <label>有效期至（{{ accountTimeZone }}）<AppDateInput v-model="form.expiresAt" mode="datetime" /></label>
            <p>有效期留空为长期。仅开放权限组已有且下方勾选的权限。采购订单、入库、退货和供应商价格可分别授权，草稿会同时申请订单读取。</p>
            <label><input v-model="form.allowWriteDraft" type="checkbox">允许建草稿，仍须真人审核</label>
            <div class="scopes">
              <template v-for="(label,code) in data.labels" :key="code">
                <label v-if="form.allowWriteDraft || !code.endsWith('.create')">
                  <input v-model="form.scopes" type="checkbox" :value="code">{{ label }}
                </label>
              </template>
            </div>
          </fieldset>
          <DialogFooter>
            <template #cancel><AppButton variant="secondary" :disabled="writing" @click="close">取消</AppButton></template>
            <template #confirm><AppButton type="submit" variant="primary" :disabled="writing">创建</AppButton></template>
          </DialogFooter>
        </form>
        <template v-else-if="secret">
          <p class="warning">完整密钥只显示这一次。关闭后无法找回，请妥善保存，不要发到聊天或邮件中。</p>
          <pre>{{ secret }}</pre>
          <DialogFooter>
            <template #cancel><AppButton variant="secondary" :disabled="writing" @click="close">我已保存</AppButton></template>
            <template #confirm><AppButton variant="primary" @click="copy(secret)">复制密钥</AppButton></template>
          </DialogFooter>
        </template>
        <template v-else-if="selected">
          <p>确认吊销「{{ selected.name }}」？所有使用这把密钥的工具会立即失去访问权限，无法恢复。</p>
          <DialogFooter>
            <template #cancel><AppButton variant="secondary" :disabled="writing" @click="close">取消</AppButton></template>
            <template #confirm><AppButton variant="danger" :disabled="writing" @click="write(revoke)">确认吊销</AppButton></template>
          </DialogFooter>
        </template>
        <template v-else-if="title">
          <p>21 个工具中有 19 个只读。经营晨报按各项读取权限展示，无需审核权限。库存估值和参考毛利另需供应商价格权限。按型号查供需缺口需同时开通库存和销售订单，采购在途和生产在制仅在分别取得读取权限时计入净缺口。</p>
          <p>销售订单权限可查分币种销量、同比和客户排名。按出库统计另需销售出库权限，查客户价格另需客户价格权限。采购订单可查供应商排名和逾期，准交率和价格波动需采购入库权限。生产任务可查产量，生产单据可查报废和委外，工艺路线和质检分别授权。</p>
          <p>请将 MCP 配置中的文件路径和密钥替换为实际值。跨设备接入请使用 HTTPS。</p>
          <div v-for="(text,key) in docs" :key>
            <strong>{{ {address:"OpenAPI 3.1",curl:"curl 示例",config:"MCP 配置"}[key] }}</strong>
            <pre>{{ text }}</pre>
            <AppButton variant="secondary" @click="copy(text)">复制</AppButton>
            <AppButton v-if="key==='address'" variant="secondary" :disabled="output.busy.value" @click="downloadDocs">下载文档</AppButton>
          </div>
        </template>
        <div role="status">{{ feedback }}</div>
      </dialog>
    </section>
  </SettingsShell>
</template>

<style scoped>
.keys{display:flex;flex-direction:column;min-height:0;padding:12px;gap:12px;color:#26364a}
.actions,footer,header{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.actions{margin-left:auto}header{justify-content:space-between}footer{justify-content:flex-end;margin-top:14px}
.keys input,.keys select{height:32px}.keys input[type=search]{width:min(220px,100%)}
.keys input::placeholder{color:#526579}
.keys :is(input,select,dialog,pre){border:1px solid #687b90}
.keys{flex:1;min-width:0}
.keys :deep(.table-core-body-wrapper td){height:var(--erp-table-row-list);padding:0 5px}
.keys .value,.keys small{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;line-height:14px}
.keys small{display:block;color:#46566b;font-size:12px}
.keys [role=alert]{color:var(--uc-danger)}.keys .warning{color:#804300}
.keys dialog{width:min(540px,90vw);max-height:85vh;box-sizing:border-box}
.keys h3{margin:0}.keys fieldset{min-width:0;border:0;padding:0}
.keys fieldset>label>:is(select,input:not([type=checkbox])){flex:1;margin-left:auto;max-width:75%}
.keys input[type=checkbox]{height:16px;width:16px}
.scopes{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,184px),1fr))}
.keys .scopes label{margin:4px 0;min-width:0;white-space:normal;overflow-wrap:anywhere}.keys pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#f3f6fa;padding:10px}
.keys a{margin-left:12px;color:#164d98}.keys dialog div+div{margin-top:10px}
</style>
