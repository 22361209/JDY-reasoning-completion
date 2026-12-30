<script setup lang="ts">
import { appFeedback } from "../../../components/ui/useAppFeedback.ts"
import { PERMISSIONS } from "../../../shared/standards/permissions/permissionCatalog.generated.ts"
import StatusBadge from "../../../components/ui/StatusBadge.vue"
import { formatDateTime } from "../../../shared/ui-constitution/dateFormat"
import AppNumberInput from "../../../components/ui/AppNumberInput.vue";
import ActionBar from "../../../components/ActionBar.vue"
import { defineAction } from "../../../components/actions/actionRegistry"
import { useReadChannel } from "../../master-data/useReadChannel"
import ControlIcon from "../../../components/ui/ControlIcon.vue";
import FeedbackToast from "../../../components/FeedbackToast.vue";
import { computed, reactive, ref, shallowRef, watch } from "vue"
import TableCore from "../../../components/table/TableCore.vue"
import { clientUuid } from "../../../services/clientUuid"
import SalesDialog from "./SalesDialog.vue"
import ProspectPoolDrawer from "./ProspectPoolDrawer.vue"
import { col, decimal, modes, terms, useSales, type Party } from "./salesApi"
import { inquiryColumns, overrides, priceText, reference, states, verification, warning, type Line, type Preview } from "./inquiryModel"
import { numbers, numberKey, type Mode } from "./catalogModel"
import type { ManualPrice } from "./inquiryModel"
const emit=defineEmits<{dirty:[value:boolean]}>()
const poolBusy=ref(false)
let receiptId=""

const {can,busy,error,notice,api,run,outputTask,requestsFor}=useSales()
const candidates=useReadChannel(15_000)
const path="sales/inquiries"
const party=reactive<Party>({customerType:"TEMP",id:"",name:"",note:""})
const mode=ref<Mode>("UNPRICED"), exchange=ref(""), taxNote=ref("")
const file=shallowRef<File>(), text=ref(""), source=ref<"text"|"file">("text")
const sheets=ref<string[]>([]),sheet=ref(""),column=ref<number>()
const result=shallowRef<Preview>(),page=ref(1)
const rows=computed(()=>result.value?.rows || [])
const visible=computed(()=>rows.value.slice((page.value-1)*100,page.value*100))
const counts=computed(()=>{
  const totals={MATCHED:0,CONFLICT:0,UNMATCHED:0,DISABLED_BLOCKED:0,warning:0}
  for (const r of rows.value) {
    totals[r.status]++
    if (r.input.warnings.length) totals.warning++
  }
  return totals
})
const columns=computed(()=>inquiryColumns(can,party.customerType==="CUSTOMER",mode.value))
const layout=computed(()=>"sales-inquiry-"+columns.value.map(c=>c.key).join("-"))
const selections=ref<Record<number,string>>({}),prices=ref<Record<number,ManualPrice>>({})
watch(()=>!!file.value || !!text.value.trim() || !!Object.keys(selections.value).length || !!Object.keys(prices.value).length,
  value=>emit("dirty",value),{immediate:true,flush:"sync"})
const changed=ref(false), confirmed=ref(false)
const blocked=computed(()=>!result.value || !!counts.value.CONFLICT || !!counts.value.DISABLED_BLOCKED || !counts.value.MATCHED || changed.value)
const dialog=ref<"潜在客户池"|"选择正式客户"|"追加号码"|"新品评估"|"确认报价"|"询价历史"|"合同明细">()
const quick=ref(false)
function close() { candidates.cancel();dialog.value=undefined;error.value="";confirmed.value=false }
function clearPreview() {
  result.value=undefined
  prices.value={}
  selections.value={}
  changed.value=false
  page.value=1
  notice.value=error.value=""
  confirmed.value=false
}
watch([text,file,source],()=>{
  if (source.value==="text") file.value=undefined
  sheets.value=[]
  sheet.value=""
  column.value=undefined
  clearPreview()
},{flush:"sync"})
watch([()=>party.customerType,()=>party.id,()=>party.note,mode,exchange,taxNote],clearPreview,{flush:"sync"})
function choose(type:Party["customerType"],id="",name="") {
  Object.assign(party,{customerType:type,id,name,note:""})
  clearPreview()
  close()
}
function prospects(create=false) { quick.value=create;dialog.value="潜在客户池" }
function metadata() {
  if (source.value==="file" && !file.value) throw new Error("请上传 .xlsx 文件")
  if (source.value==="text" && !text.value.trim()) throw new Error("请粘贴询价号码，每行一个")
  return {
    ...terms(party,mode.value,exchange.value,taxNote.value),
    ...(source.value==="file"?{sheet:sheet.value||undefined,column:column.value || undefined}:{text:text.value}),
    selections:selections.value,...overrides(prices.value)
  }
}
function upload() { return source.value==="file"?file.value:undefined }
async function selectFile(selectedFile?:File) {
  file.value=selectedFile
  if (!selectedFile) return
  const listing=await api<{sheets:string[]}>(path+"/preview?sheetsOnly=true",{},"POST",selectedFile)
  sheets.value=listing.sheets
  sheet.value=listing.sheets[0]
}
async function preview() {
  changed.value=true
  const p=await api<Preview>(path+"/preview",metadata(),"POST",upload())
  receiptId=clientUuid()
  result.value=p
  sheets.value=p.sheets
  sheet.value=p.sheet
  column.value=p.column
  if (!p.rows.length) notice.value="当前列无询价号码，请切换工作表或号码列"
  changed.value=false
  confirmed.value=false
}
function match(r:Line,id:string) {
  if (id) selections.value[r.input.row]=id
  else delete selections.value[r.input.row]
  delete prices.value[r.input.row]
  void run(preview)
}
function revise(r:Line,v:string) {
  const value=v.trim()
  if (value && r.productId) prices.value[r.input.row]={value,productId:r.productId}
  else delete prices.value[r.input.row]
  changed.value=true
}
const rules:Record<string,string>={BLD:"物料编码",EXACT:"精准",PREFIX:"前缀",SUFFIX:"后缀",PSA:"PSA",ZERO_O:"零与 O"}
function basis(r:Line) {
  const hit=r.candidates.find(c=>c.productId===r.productId)
  return hit?(rules[hit.rule] || "其他")+" · "+hit.score:"—"
}
function material(r:Line) { return reference(r,result.value!.materialRefs) }
const current=ref<Line>()
function contracts(r:Line) {current.value=r;dialog.value="合同明细"}
const lookup=ref(""), selected=ref(""),number=ref(""),kind=ref("OE"),remark=ref("")
const choices=ref<{id:string,name:string,code:string,version?:number}[]>([])
const issued=reactive(new Set<string>())
watch([()=>party.customerType,()=>party.id,()=>party.note,source,file,text,sheet,column],()=>issued.clear(),{flush:"sync"})
let requestId=""
async function search() {
  if (busy.value) return
  selected.value=error.value=""
  choices.value=[]
  const qs="?q="+encodeURIComponent(lookup.value)
  const action=dialog.value
  await candidates.run(async signal=>{
    const read=requestsFor(signal).api
    if (action==="新品评估") {
      const people=await read<{userId:string,displayName:string,departmentName?:string}[]>("collaboration/recipients"+qs+"&size=100")
      return people.map(u=>({id:u.userId,name:u.displayName,code:u.departmentName || ""}))
    }
    return read<typeof choices.value>(path+(action==="追加号码"?"/products":"/customers")+qs)
  }, items=>{ choices.value=items }, reason=>{ error.value=reason instanceof Error ? reason.message : "查询失败，请重试" })
}
function pendingNumbers(line:Line) {
  return numbers(line.unmatchedNumbers.join("/"))
}
function allIssued(line:Line) {
  return pendingNumbers(line).every(n=>issued.has(numberKey(n)))
}
const originalChoice = ref("")
const choiceSnapshot = () => JSON.stringify([number.value, kind.value, remark.value, selected.value])
const choiceDirty = computed(() => (dialog.value === "新品评估" || dialog.value === "追加号码") &&
  originalChoice.value !== choiceSnapshot())
function pick(action:"选择正式客户"|"追加号码"|"新品评估",r?:Line) {
  dialog.value=action
  current.value=r
  lookup.value=remark.value=""
  choices.value=[]
  number.value=r ? pendingNumbers(r).find(n=>!issued.has(numberKey(n))) || pendingNumbers(r)[0] || "" : ""
  kind.value="OE"
  selected.value=""
  originalChoice.value=choiceSnapshot()
  requestId=clientUuid()
  void search()
}
async function confirmChoice() {
  const item=choices.value.find(c=>c.id===selected.value)
  if (!item) throw new Error("请从列表选择一项")
  if (dialog.value==="选择正式客户") return choose("CUSTOMER",item.id,item.name)
  if (!number.value) throw new Error("请输入一个号码")
  if (dialog.value==="新品评估") {
    const submitted=number.value.trim()
    if (numbers(submitted).length!==1 || issued.has(numberKey(submitted))) throw new Error("请选择一个未发送的号码")
    await api(path+"/tasks",{requestId,number:submitted,assigneeId:item.id,note:remark.value})
    issued.add(numberKey(submitted))
    close()
    notice.value="已发送新品评估任务给 "+item.name
  } else if (dialog.value==="追加号码" && can(PERMISSIONS.SALES_CATALOG_MANAGE)) {
    await api(path+"/feedback",{number:number.value,kind:kind.value,productId:item.id,expectedVersion:item.version})
    close()
    notice.value="已追加至 "+item.code
    await preview()
  }
}
const record=ref("")
async function receipt() {
  const p=result.value!
  const missing=p.rows.find(r=>r.productId && mode.value!=="UNPRICED" && r.quote?.amount==null)
  if (missing) throw new Error("第 "+missing.input.row+" 行缺少报价，请填写含税单价并重新预览")
  const data={...metadata(),requestId:receiptId,...verification(p,confirmed.value)}
  const transfer = await outputTask.run("receipt",async signal=>{
    const requests=requestsFor(signal)
    try {
      await requests.api(path+"/check_preview",data,"POST",upload())
    } catch (e) {
      if (!signal.aborted) appFeedback.error(e instanceof Error ? e.message : "回执核对失败，请重试")
      return
    }
    return requests.download(path+"/export-receipt",inquiryTitle("询价回执"),"xlsx",data,upload())
  })
  if (!transfer?.ok) return
  record.value=transfer.headers.get("X-Inquiry-Id") || ""
  close()
}
function inquiryTitle(title:string) {
  return title+"_"+(party.name || party.note || "临时客户")
}
async function drawings() {
  await outputTask.run("drawings",signal=>requestsFor(signal).download(
    path+"/export-drawings",inquiryTitle("产品图纸"),"zip",{...metadata(),previewToken:result.value!.previewToken},upload()
  ))
}
type History={id:string,customerType:Party["customerType"],mode:Mode,createdAt:string,matched:number,rows:number}
const history=ref<History[]>([])
const historyCols=[col("time","导出时间",190),col("type","客户类型",115),col("mode","报价模式",116),col("matched","匹配 / 行数",115),col("id","记录 ID",318)]
const parties={TEMP:"临时备注",CUSTOMER:"正式客户",PROSPECT:"潜在客户"}
async function records() {
  const query=party.id?"?"+(party.customerType==="CUSTOMER"?"customerId":"prospectId")+"="+party.id:""
  history.value=await api(path+query)
  dialog.value="询价历史"
}
</script>

<template>
  <section class="sales-pane" aria-label="询价处理">
    <header class="uc-bar">
      <strong>询价处理</strong>
      <select aria-label="客户类型" :disabled="busy" :value="party.customerType" @change="choose(($event.target as HTMLSelectElement).value as Party['customerType'])">
        <option v-for="(label,type) in parties" :key="type" :value="type">{{ label }}</option>
      </select>
      <input v-if="party.customerType==='TEMP'" v-model.trim="party.note" :disabled="busy" placeholder="客户临时备注" maxlength="500">
      <label>报价模式<select v-model="mode" :disabled="busy"><option v-for="(name,key) in modes" :key="key" :value="key">{{ name }}</option></select></label>
      <label v-if="mode==='USD'">汇率<input v-model.trim="exchange" :disabled="busy" placeholder="人民币 / 美元"></label>
      <input v-if="mode==='TAX_INCLUDED'" :disabled="busy" v-model.trim="taxNote" style="width:240px" placeholder="含税对外备注（选填）" maxlength="500">
      <ActionBar desk :actions="[
        defineAction('quickProspect', { label: '＋ 快速建档', visible: can(PERMISSIONS.SALES_PROSPECT_MANAGE), enabled: !busy, run: () => prospects(true) }),
        defineAction('pickCustomer', { visible: party.customerType!=='TEMP', label: party.name || '选择客户', title: party.name, enabled: !busy, run: () => party.customerType==='CUSTOMER' ? pick('选择正式客户') : prospects() }),
        defineAction('prospectPool', { enabled: !busy, run: () => prospects() }),
        defineAction('inquiryHistory', { enabled: !busy, run: () => run(records) })
      ]" />
    </header>
    <div class="uc-bar sales-filters">
      <textarea v-if="source==='text'" v-model="text" :disabled="busy" placeholder="粘贴物料编码、OE 或品牌号，每行一个" />
      <template v-else>
        <input type="file" :disabled="busy" accept=".xlsx" @change="run(() => selectFile(($event.target as HTMLInputElement).files?.[0]))">
        <small v-if="!sheets.length">.xlsx · 最大 256 MiB</small>
        <label v-else>工作表<select v-model="sheet" :disabled="busy" @change="column=undefined;clearPreview();run(preview)">
          <option v-for="s in sheets" :key="s">{{ s }}</option></select></label>
        <label>号码列<AppNumberInput :decimals="0" min="1" max="16384" placeholder="自动识别" v-model.number="column" :disabled="busy" @input="clearPreview" /></label>
      </template>
      <span v-if="changed" class="bad">有修改，请重新预览后确认</span>
      <ActionBar desk :actions="[
        defineAction('matchPreview', { label: busy ? '处理中…' : result ? '重新预览' : '匹配预览', enabled: !busy, run: () => run(preview) }),
        defineAction('pasteText', { pressed: source==='text', enabled: !busy, run: () => source='text' }),
        defineAction('uploadExcel', { pressed: source==='file', enabled: !busy, run: () => source='file' }),
        defineAction('drawingPackage', { visible: can(PERMISSIONS.QUALITY_DRAWING_VIEW), enabled: !blocked && !busy, run: () => run(drawings) }),
        defineAction('export', { label: '导出回执 Excel', enabled: !blocked && !busy, run: () => { dialog='确认报价'; error='' } })
      ]" />
    </div>
    <div class="uc-bar">
      <b>共 {{ rows.length }} 行</b>
      <span class="ok">匹配 {{ counts.MATCHED }}</span><span>多候选 {{ counts.CONFLICT }}</span>
      <span>未命中 {{ counts.UNMATCHED }}</span><span :class="{bad:counts.DISABLED_BLOCKED}">停用 {{ counts.DISABLED_BLOCKED }}</span>
      <mark v-if="counts.warning">安全提醒 {{ counts.warning }} 行 · 不加载外部图片</mark>
      <small v-else-if="!result">支持 20,000 行，自动跳过图片。多候选须手动指定。</small>
      <span class="uc-pager"><button :disabled="page<=1" @click="page--">上一页</button>
        {{ page }} / {{ Math.max(1,Math.ceil(rows.length/100)) }}<button :disabled="page*100>=rows.length" @click="page++">下一页</button></span>
    </div>
    <FeedbackToast v-if="!dialog" :message="error || notice" />
    <TableCore :loading="busy" fill-width :key="layout" test-id="inquiry-lines" :layout-key="layout" :columns="columns" :rows="visible" :row-key="r=>r.input.row">
      <template #cell="{row:r,column:{key}}">
        <span v-if="key==='row'">{{ r.input.row }}</span>
        <span v-else-if="key==='number'" :title="r.input.number">{{ r.input.number }}</span>
        <StatusBadge v-else-if="key==='status'" domain="inquiry" appearance="text" :status="r.status"
          :label="r.status==='CONFLICT' ? states.CONFLICT + ' · ' + r.candidates.length : undefined" />
        <template v-else-if="key==='product'">
          <select v-if="r.candidates.length>1 && r.status!=='DISABLED_BLOCKED'" aria-label="指定候选物料" :disabled="busy" :value="r.productId || ''"
            @change="match(r,($event.target as HTMLSelectElement).value)">
            <option value="">请选择候选物料</option>
            <option v-for="c in r.candidates" :key="c.productId" :value="c.productId">
              {{ result!.materialRefs[c.productId]?.code }} · {{ result!.materialRefs[c.productId]?.brand }} · {{ c.score }}分
            </option>
          </select>
          <b v-else>{{ r.bld || '—' }}</b>
        </template>
        <span v-else-if="key==='match'">{{ basis(r) }}</span>
        <span v-else-if="key==='brand'">{{ material(r)?.brand || '—' }}</span>
        <span v-else-if="key==='stock'">{{ decimal(material(r)?.available) || '—' }} {{ material(r)?.unit }}</span>
        <span v-else-if="key==='catalog'">{{ decimal(material(r)?.standardCatalogPrice) || '—' }}</span>
        <span v-else-if="key==='target'">{{ decimal(material(r)?.targetIncludedPrice) || '—' }}</span>
        <span v-else-if="key==='history'" :title="material(r)?.customerHistory?.date">{{ priceText(material(r)?.customerHistory) }}</span>
        <template v-else-if="key==='contract'">
          <AppButton size="xs" variant="link" v-if="material(r)?.customerContracts?.length" @click="contracts(r)">{{ priceText(material(r)?.customerContracts?.[0]) }} <ControlIcon name="down" /></AppButton>
          <span v-else>—</span>
        </template>
        <input v-else-if="key==='price'" aria-label="含税单价" :disabled="busy || r.status!=='MATCHED'" :value="prices[r.input.row]?.value ?? decimal(material(r)?.standardCatalogPrice)"
          @input="revise(r,($event.target as HTMLInputElement).value)" @keydown.enter="run(preview)">
        <span v-else-if="key==='quote'" class="sales-result">{{ changed?'待预览':decimal(r.quote?.amount) || '—' }}</span>
        <span v-else-if="key==='action'">
          <mark v-if="r.input.warnings.length" :title="warning(r.input.warnings)"><ControlIcon v-if="r.status==='UNMATCHED' && r.input.number" name="warning" /><template v-else>{{ warning(r.input.warnings) }}</template></mark>
          <template v-if="r.unmatchedNumbers.length">
            <AppButton size="xs" variant="link" v-if="can(PERMISSIONS.SALES_CATALOG_MANAGE)" :disabled="busy" @click="pick('追加号码',r)">追加号码</AppButton>
            <AppButton size="xs" variant="link" :disabled="busy||allIssued(r)" @click="pick('新品评估',r)">{{ allIssued(r)?'已发评估':'新品评估' }}</AppButton>
          </template>
        </span>
      </template>
    </TableCore>
    <SalesDialog v-if="dialog" :dirty="choiceDirty" :title="dialog" :busy="busy || poolBusy" :error="error" :wide="dialog==='潜在客户池'||dialog==='询价历史'" @close="close">
      <ProspectPoolDrawer v-if="dialog==='潜在客户池'" @busy="poolBusy=$event" picker :quick="quick" :selected="party.id" @choose="choose" @invalid="id=>{if(id===party.id) choose('PROSPECT')}" />
      <template v-else-if="dialog==='询价历史'">
        <p>{{ party.name || '全部客户' }} · 最近 100 条记录</p>
        <div class="sales-grid"><TableCore :loading="busy" test-id="sales-history" layout-key="sales-history" :columns="historyCols" :rows="history" :row-key="r=>r.id">
          <template #cell="{row:r,column:{key}}">
            <span :class="{ok:r.id===record}">{{ key==='time'?formatDateTime(r.createdAt):key==='mode'?modes[r.mode as Mode]:
              key==='type'?parties[r.customerType as Party['customerType']]:key==='matched'?r.matched+' / '+r.rows:r.id }}</span>
          </template>
        </TableCore></div>
      </template>
      <template v-else-if="dialog==='合同明细'">
        <p v-for="(p,i) in material(current!)?.customerContracts" :key="i">{{ p.code }} · {{ priceText(p) }}</p>
      </template>
      <template v-else-if="dialog==='确认报价'">
        <strong>{{ party.name || party.note || '临时客户' }} · {{ modes[mode] }} · 已匹配 {{ counts.MATCHED }} 行</strong>
        <p>确认后将核对当前价格与库存，保存询价历史并下载回执。未命中行保留原文，内部参考列不导出。</p>
        <p v-if="mode==='TAX_INCLUDED' && taxNote">对外备注 · {{ taxNote }}</p>
        <p v-if="mode==='USD'">汇率 · {{ exchange }}</p>
        <label v-if="result?.differentPrices"><input type="checkbox" v-model="confirmed"><mark>同品异价，已逐行核对并确认</mark></label>
      </template>
      <div v-else class="sales-form">
        <label v-if="current && dialog==='新品评估' && pendingNumbers(current).length>1">逐号评估
          <select v-model="number" :disabled="busy">
            <option v-for="n in pendingNumbers(current)" :key="n" :value="n" :disabled="issued.has(numberKey(n))">
              {{ n }} {{ issued.has(numberKey(n))?'已发评估':'' }}
            </option>
          </select>
        </label>
        <label v-if="current">客户料号<input :disabled="busy" v-model.trim="number" maxlength="120"></label>
        <label v-if="dialog==='追加号码'">号码类型<select v-model="kind"><option value="OE">OE 号</option><option value="BRAND">品牌号</option></select></label>
        <label v-if="dialog==='新品评估'">评估说明<input v-model.trim="remark" maxlength="300"></label>
        <form class="uc-bar span" @submit.prevent="search()">
          <input :disabled="busy" v-model.trim="lookup" @input="candidates.cancel();selected='';choices=[]" maxlength="100" :placeholder="dialog==='新品评估'?'搜索负责人':'搜索编码 / 名称'">
          <AppButton type="submit" variant="secondary" :disabled="busy || candidates.loading.value">{{ candidates.loading.value ? "查询中…" : "查询" }}</AppButton><small>最多显示 100 项</small>
        </form>
        <label class="span">{{ dialog==='新品评估'?'工程 / 核价负责人':dialog==='追加号码'?'目标物料':'正式客户' }}
          <select v-model="selected"><option value="">请选择</option><option v-for="c in choices" :key="c.id" :value="c.id">{{ c.code }} {{ c.name }}</option></select>
        </label>
      </div>
      <template #actions="{ close: dismiss }">
        <button class="uc-btn" :disabled="busy || poolBusy" @click="dismiss">关闭</button>
        <button v-if="dialog==='确认报价'" class="uc-btn" data-kind="primary" :disabled="busy || blocked || result?.differentPrices && !confirmed" @click="run(receipt)">确认报价</button>
        <button v-else-if="['选择正式客户','追加号码','新品评估'].includes(dialog)" class="uc-btn" data-kind="primary" :disabled="busy || !selected" @click="run(confirmChoice)">{{ dialog==='新品评估'?'发送协同任务':dialog==='追加号码'?'确认追加':'选择' }}</button>
      </template>
    </SalesDialog>
  </section>
</template>
