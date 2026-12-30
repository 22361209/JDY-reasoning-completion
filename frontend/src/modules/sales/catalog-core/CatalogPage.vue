<script setup lang="ts">
import AppNoPermission from "../../../components/ui/AppNoPermission.vue"
import { PERMISSIONS } from "../../../shared/standards/permissions/permissionCatalog.generated.ts"
import { usePermission } from "../../../shared/standards/permissions/usePermission"
import StatusBadge from "../../../components/ui/StatusBadge.vue"
import AppEmpty from "../../../components/ui/AppEmpty.vue"
import { appFeedback } from "../../../components/ui/useAppFeedback.ts";
import AppInput from "../../../components/ui/AppInput.vue"
import AppNumberInput from "../../../components/ui/AppNumberInput.vue";
import AppSearchTagInput from "../../../components/ui/AppSearchTagInput.vue"
import AppSearchEmpty from "../../../components/ui/AppSearchEmpty.vue"
import { searchParams } from "../../../components/ui/searchTerms.ts"
import ActionBar from "../../../components/ActionBar.vue"
import { defineAction } from "../../../components/actions/actionRegistry"
import FeedbackToast from "../../../components/FeedbackToast.vue";
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue"
import TableCore from "../../../components/table/TableCore.vue"
import SalesDialog from "./SalesDialog.vue"
import { checkPrice, col, decimal, englishText, useSales } from "./salesApi"
import { packagingError, packagingLabels, type Packaging } from "./catalogModel"

import MasterDialog from "../../master-data/MasterDialog.vue"
import FitmentEditor from "../../master-data/fitment/FitmentEditor.vue"

const searchBox = ref<InstanceType<typeof AppSearchTagInput>>()
const emit=defineEmits<{writing:[value:boolean],dirty:[value:boolean]}>()
const props=defineProps<{revision?:number,account?:string,active?:boolean,inCatalog?:boolean,fitmentManage?:boolean}>()
const fitment=ref<Item>()
const editor=ref<InstanceType<typeof FitmentEditor>>()
const dirty=ref(false)
function change(value:boolean) { dirty.value=value;emit("dirty",value) }
async function closeFitment() {
  if (editor.value?.busy || (dirty.value && !await appFeedback.confirm({ title: "确认操作", message: "放弃未保存的适配修改？", danger: true }))) return
  fitment.value=undefined
  change(false)
}
watch(()=>props.inCatalog,active=>{
  if (active===false) {
    fitment.value=undefined
    change(false)
    closeDialog()
  }
})
const { api, picture, run, busy, error, notice, requestsFor, outputTask }=useSales()
const { can, canAll }=usePermission()
const prices=can(PERMISSIONS.SALES_CATALOG_PRICE_READ), priceEdit=can(PERMISSIONS.SALES_CATALOG_PRICE_MANAGE)
const manage=can(PERMISSIONS.SALES_CATALOG_MANAGE)
const packEdit=canAll([PERMISSIONS.MASTER_PRODUCT_WRITE, PERMISSIONS.SALES_CATALOG_READ])
const catalogRead=can(PERMISSIONS.SALES_CATALOG_READ)
const path="sales/catalog"
const keyword = ref<string[]>([])
const pageSize=ref(50),jump=ref(1)
const fields={brandSeries:"品牌系列",brandSeriesEn:"品牌系列 · 英文",itemNameZh:"中文品名",itemNameEn:"英文品名",productState:"产品状态",productStateEn:"产品状态 · 英文"}
const packaging={netKg:"netWeightKg",grossKg:"grossWeightKg",unitsPerBox:"packQty",carton:"outerBoxSpec",bag:"innerBagSpec",volume:"unitVolumeCbm"} as const
const page=ref(1), english=ref(false)
type Item = Partial<Record<keyof typeof fields | typeof packaging[keyof typeof packaging] |
  "standardCatalogPrice" | "modelsZh" | "modelsEn", string | null>> & {
  productId:string, bld:string, spec?:string, version:number, profileVersion:number, total:number,
  catalogVisibleZh:boolean, catalogVisibleEn:boolean, enabled:boolean, hasImage:boolean
}
const items=ref<Item[]>([])
const total=computed(()=>items.value[0]?.total || 0)
const pictures=reactive(new Map<string,string>())
const pageCount=computed(()=>Math.max(1,Math.ceil(total.value/pageSize.value)))
const pages=computed(()=>{
  const start=Math.max(1,Math.min(page.value-3,pageCount.value-6))
  return Array.from({length:Math.min(7,pageCount.value)},(_,i)=>i+start)
})
const columns=computed(()=>[
  col("photo","首图",62,"center"),col("bld","物料编码",104),col("brand","品牌系列",98),
  col("item","物料名称",126),col("spec","规格型号",110),col("oeNo1","OE 号",116),col("oeNo2","品牌号",104),
  col("models","适用车型",148),col("state","产品状态",88),
  ...(prices.value?[col("price","目录价（含税）",110,"right")]:[]),
  col("netWeightKg","净重 kg",76,"right"),col("grossWeightKg","毛重 kg",76,"right"),
  col("packQty","装箱数",72,"right"),col("outerBoxSpec","外箱 mm",112),
  col("innerBagSpec","内袋 mm",84),col("unitVolumeCbm","体积 m³",95,"right"),col("visibility","可见",76),
  ...(manage.value||packEdit.value||priceEdit.value||props.fitmentManage?[{...col("actions","维护",props.fitmentManage?174:136),fixed:"right" as const}]:[])
])
const rows=computed(()=>items.value.map(r=>({
  ...r,brand:english.value?englishText(r.brandSeriesEn):r.brandSeries,item:english.value?englishText(r.itemNameEn):r.itemNameZh,
  models:english.value?englishText(r.modelsEn):r.modelsZh,
  spec:english.value?englishText(r.spec):r.spec,
  outerBoxSpec:english.value?englishText(r.outerBoxSpec):r.outerBoxSpec,
  innerBagSpec:english.value?englishText(r.innerBagSpec):r.innerBagSpec,
  state:r.enabled?(english.value?englishText(r.productStateEn):r.productState):(english.value?"Discontinued":"已停用"),
  price:prices.value?decimal(r.standardCatalogPrice):"",visibility:[r.catalogVisibleZh?"中":"",r.catalogVisibleEn?"英":""].filter(Boolean).join(" / ")
})))
let epoch=0
function release() {
  ++epoch
  pictures.forEach(url=>URL.revokeObjectURL(url))
  pictures.clear()
}
onBeforeUnmount(()=>{ ++seq; release() })
async function images(list:Item[], current:number) {
  const queue=list.filter(r=>r.hasImage)
  async function next() {
    while (current===epoch && queue.length) {
      const row=queue.shift()!
      try {
        const blob=await picture(path+"/"+row.productId+"/image")
        if (current===epoch) pictures.set(row.productId,/* image-preview */ URL.createObjectURL(blob))
      } catch { if (current===epoch) notice.value="部分首图不可用，请核对物料附件" }
    }
  }
  await Promise.all(Array.from({length:4},next))
}
let applied="", seq=0
async function load(n=page.value, query=applied,size=pageSize.value):Promise<void> {
  if (!catalogRead.value) return
  const current=++seq
  const result=await api<Item[]>(path+"?"+query+"&page="+n+"&size="+size)
  if (!catalogRead.value || current!==seq) return
  if (!result.length && n>1) return load(1,query,size)
  release()
  applied=query
  pageSize.value=size
  jump.value=n
  items.value=result
  page.value=n
  void images(result,epoch)
}
function query() { void run(()=>load(1,searchParams(keyword.value))) }
onMounted(()=>{ if(catalogRead.value) query() })
let refreshPending=false
watch(catalogRead,allowed=>{
  refreshPending=allowed
  if (allowed) return
  ++seq
  release()
  items.value=[]
  current.value=undefined
  edit.value=undefined
  exporting?.abort()
  fitment.value=undefined
  change(false)
},{flush:"sync"})
watch([()=>props.revision,busy,catalogRead], ([revision,pending,allowed],[previous])=>{
  if (!allowed) return
  if (revision!==previous) refreshPending=true
  if (!pending && refreshPending) {
    refreshPending=false
    void run(()=>load())
  }
})
const edit=ref<"profile"|"packaging"|"price"|"photo"|"export">()
const current=ref<Item>()
const titles={profile:"编辑目录信息",packaging:"修改物料包装",price:"编辑标准目录价",photo:"产品首图",export:"导出目录"}
const draft=ref<Record<string,string>>({})
const zh=ref(false),en=ref(false),amount=ref("")
const pack=ref({} as Packaging)
const originalEdit = ref("")
function editSnapshot() {
  if (edit.value === "profile") return JSON.stringify([draft.value, zh.value, en.value])
  if (edit.value === "packaging") return JSON.stringify(pack.value)
  return edit.value === "price" ? amount.value : ""
}
const editDirty = computed(() => (edit.value === "profile" || edit.value === "packaging" || edit.value === "price") && editSnapshot() !== originalEdit.value)
function open(kind:Exclude<typeof edit.value,undefined>,row:Item) {
  cancelChoices()
  row=items.value.find(item=>item.productId===row.productId) ?? row
  current.value=row
  error.value=""
  edit.value=kind
  draft.value=Object.fromEntries(Object.keys(fields).map(k=>[k,row[k as keyof typeof fields] || ""]))
  zh.value=row.catalogVisibleZh
  en.value=row.catalogVisibleEn
  amount.value=prices.value?decimal(row.standardCatalogPrice):""
  for (const key of Object.keys(packaging) as (keyof Packaging)[]) {
    const v=row[packaging[key]]
    pack.value[key]=key==="carton" || key==="bag"?v || "":decimal(v)
  }
  originalEdit.value = editSnapshot()
}
watch([manage,packEdit,priceEdit,catalogRead],()=>{
  if (!catalogRead.value || (edit.value==="profile" && !manage.value) || (edit.value==="packaging" && !packEdit.value)
      || (edit.value==="price" && !priceEdit.value)) closeDialog()
})
async function save() {
  if (!catalogRead.value) return
  const row=current.value!
  let url=path+"/"+row.productId
  let payload:object
  if (edit.value==="packaging" && packEdit.value) {
    const msg=packagingError(pack.value)
    if (msg) throw new Error(msg)
    payload={expectedVersion:row.version,...Object.fromEntries(Object.entries(packaging).map(([k,v])=>[v,pack.value[k as keyof Packaging] || null]))}
    url+="/packaging"
  } else if (edit.value==="price" && priceEdit.value) {
    checkPrice(amount.value)
    payload={expectedVersion:row.profileVersion,standardCatalogPrice:amount.value || null}
    url+="/price"
  } else if (edit.value==="profile" && manage.value) {
    payload={...draft.value,expectedVersion:row.profileVersion,catalogVisibleZh:zh.value,catalogVisibleEn:en.value}
  } else return
  writing.value=true
  try { await api(url,payload,"PUT") } finally { writing.value=false }
  edit.value=undefined
  notice.value=row.bld+" 已保存"
  await load()
}
let exporting: AbortController | undefined
onBeforeUnmount(()=>exporting?.abort())
const writing=ref(false)
watch(writing,value=>emit("writing",value),{flush:"sync"})
function closeDialog() {
  if (writing.value) return
  exporting?.abort()
  edit.value=undefined
  error.value=""
}
type Choice={id:string,name:string,language:string,primary:boolean}
const templates=ref<Choice[]>([]),templateId=ref(""),language=ref("zh")
const choices=computed(()=>templates.value.filter(t=>t.language===language.value))
function selectDefault() {
  templateId.value=(choices.value.find(t=>t.primary)||choices.value[0])?.id||""
}
let choiceEpoch=0
let choiceRequest:AbortController | undefined
const choosing=ref(false)
function cancelChoices() {
  ++choiceEpoch
  choiceRequest?.abort()
  choiceRequest=undefined
  choosing.value=false
}
defineExpose({cancelChoices})
onBeforeUnmount(cancelChoices)
const inCatalog=computed(()=>props.active!==false && props.inCatalog!==false && catalogRead.value)
watch([inCatalog,()=>props.account],()=>{
  cancelChoices()
  if (edit.value==="export") closeDialog()
},{flush:"sync"})
function openFitment(row:Item) {
  cancelChoices()
  fitment.value=row
}
async function chooseTemplate() {
  if (!inCatalog.value || edit.value || fitment.value || dirty.value || busy.value) return
  cancelChoices()
  const epoch=choiceEpoch
  const request=choiceRequest=new AbortController()
  choosing.value=true
  error.value=""
  const timer=setTimeout(()=>{
    if (choiceEpoch!==epoch) return
    cancelChoices()
    error.value="读取导出模板超时，请重试"
  },15000)
  request.signal.addEventListener("abort",()=>clearTimeout(timer),{once:true})
  try {
    const result=await requestsFor(request.signal).api<Choice[]>(path+"/templates")
    if (request.signal.aborted || epoch!==choiceEpoch || !inCatalog.value || !catalogRead.value
        || edit.value || fitment.value || dirty.value || busy.value) return
    templates.value=result
    language.value=english.value?"en":"zh"
    selectDefault()
    edit.value="export"
  } catch (cause) {
    if (epoch===choiceEpoch && !request.signal.aborted)
      error.value=cause instanceof Error ? cause.message : "读取导出模板失败"
  } finally {
    clearTimeout(timer)
    if (choiceEpoch===epoch) { choosing.value=false; choiceRequest=undefined }
  }
}
async function output() {
  const params=new URLSearchParams(applied)
  params.set("english",String(language.value==="en"))
  params.set("templateId",templateId.value)
  const request=new AbortController()
  exporting=request
  try {
    const result = await outputTask.run("catalog",signal=>requestsFor(signal).download(
      path+"/export?"+params,language.value==="en"?"Catalog":"产品目录","xlsx"
    ),request.signal)
    if (result?.ok) edit.value=undefined
  } catch (cause) {
    if (!request.signal.aborted) throw cause
  } finally { exporting=undefined }
}
</script>
<template>
  <AppNoPermission v-if="!catalogRead" :code="PERMISSIONS.SALES_CATALOG_READ" />
  <template v-else>
  <section class="sales-pane" aria-label="产品目录">
    <form class="uc-bar tools" @submit.prevent="searchBox?.submit()">
      <AppSearchTagInput ref="searchBox" v-model="keyword" :disabled="busy" aria-label="统一搜索" placeholder="编码、OE、品牌号、品名、规格、品牌系列、车型" @query="query()" />
      <ActionBar desk :actions="[
        defineAction('query', { enabled: !busy, run: () => searchBox?.submit() }),
        defineAction('chinese', { pressed: !english, run: () => english=false }),
        defineAction('english', { pressed: english, run: () => english=true }),
        defineAction('export', { label: '导出目录', enabled: !busy && !choosing && !!total, run: () => chooseTemplate() })
      ]" />
    </form>
    <FeedbackToast v-if="!edit" :message="error || notice" />
    <TableCore :loading="busy" test-id="sales-catalog" :layout-key="'sales-catalog-'+prices+manage+packEdit+priceEdit+fitmentManage"
      :columns="columns" :rows="rows" :row-key="r=>r.productId" :cell-title="(r,c)=>r[c.key] || ''">
      <template #cell="{row,column:{key}}">
        <template v-if="key==='photo'">
          <AppButton size="xs" variant="link" v-if="pictures.has(row.productId)" @click="open('photo',row)"><img :src="pictures.get(row.productId)" :alt="row.bld"></AppButton>
          <span v-else>—</span>
        </template>
        <span v-else-if="key==='actions'">
          <AppButton size="xs" variant="link" v-if="fitmentManage" @click="openFitment(row)">适配/OE</AppButton>
          <AppButton size="xs" variant="link" v-if="manage" @click="open('profile',row)">目录</AppButton>
          <AppButton size="xs" variant="link" v-if="packEdit" @click="open('packaging',row)">包装</AppButton>
          <AppButton size="xs" variant="link" v-if="priceEdit" @click="open('price',row)">调价</AppButton>
        </span>
        <span v-else-if="['netWeightKg','grossWeightKg','unitVolumeCbm','price'].includes(key)" :class="{'sales-result':key==='price'}">{{ decimal(row[key]) || '—' }}</span>
        <StatusBadge v-else-if="key==='state' && !english && !row.enabled" domain="master" appearance="text" status="DISABLED" />
        <span v-else>{{ row[key] || '—' }}</span>
      </template>
      <template #empty><AppEmpty v-if="!error || edit" variant="table" class="query-empty"><AppSearchEmpty :terms="keyword" @clear="searchBox?.clear()">未找到符合条件的产品</AppSearchEmpty></AppEmpty></template>
    </TableCore>
    <form class="uc-bar pager" @submit.prevent="Number.isInteger(jump)&&jump>=1&&jump<=pageCount&&run(()=>load(jump))">
      <span>共 {{ total }} 条</span>
      <select aria-label="每页条数" :disabled="busy" :value="pageSize" @change="run(()=>load(1,applied,Number(($event.target as HTMLSelectElement).value)))">
        <option v-for="n in [20,50,100]" :key="n" :value="n">每页 {{ n }} 条</option>
      </select>
      <PaginationBar mode="list" :current="page" :pages="pageCount" :busy="busy" @change="n => run(() => load(n))">
        <template v-if="pages[0]>1"><AppButton size="sm" type="button" :disabled="busy" @click="run(()=>load(1))">1</AppButton><span v-if="pages[0]>2">…</span></template>
        <AppButton size="sm" type="button" v-for="n in pages" :key="n" :aria-pressed="page===n" :disabled="busy" @click="run(()=>load(n))">{{ n }}</AppButton>
        <template v-if="pages[pages.length-1]<pageCount"><span v-if="pages[pages.length-1]<pageCount-1">…</span>
          <AppButton size="sm" type="button" :disabled="busy" @click="run(()=>load(pageCount))">{{pageCount}}</AppButton></template>
      </PaginationBar>
      <label>跳至第 <AppNumberInput :decimals="0" required min="1" :max="pageCount" v-model.number="jump" /> 页</label>
      <AppButton size="sm" type="submit" :disabled="busy">确定</AppButton>
    </form>
    <MasterDialog v-if="fitment && account && fitmentManage" :active="active" :busy="!!editor?.busy"
      :title="'适配/OE · '+fitment.bld" @close="closeFitment">
      <FitmentEditor ref="editor" :account="account" :product="fitment.productId" :manage="fitmentManage"
        @dirty="change" @writing="emit('writing',$event)" @saved="run(()=>load())" />
    </MasterDialog>
    <SalesDialog v-if="edit" :dirty="editDirty" :title="titles[edit]+(edit==='export'?'':' · '+current?.bld)" :busy="writing" :error="error" @close="closeDialog">
      <img v-if="edit==='photo'" :src="pictures.get(current!.productId)" :alt="current?.bld">
      <div v-else-if="edit==='export'" class="sales-form">
        <label>目录语言<select v-model="language" :disabled="busy" @change="selectDefault">
          <option value="zh">中文目录</option><option value="en">英文目录</option>
        </select></label>
        <label>导出模板<select v-model="templateId" :disabled="busy"><option v-for="t in choices" :value="t.id" :key="t.id">{{ t.name }}</option></select></label>
        <small class="span">{{ templateId?'导出全部搜索结果中该语言可见的产品，缺失的译文将留空。':'没有可用模板，请联系管理员。' }}</small>
      </div>
      <div v-else-if="edit==='profile'" class="sales-form">
        <label v-for="(title,k) in fields" :key="k">{{ title }}<AppInput v-model.trim="draft[k]" :maxlength="k.startsWith('product')?80:k.startsWith('brand')?120:200" /></label>
        <label><input type="checkbox" v-model="zh">中文可见</label><label><input type="checkbox" v-model="en">英文可见</label>
      </div>
      <div v-else-if="edit==='packaging'" class="sales-form">
        <label v-for="(title,k) in packagingLabels" :key="k">{{ title }}<input v-model.trim="pack[k]" maxlength="60"></label>
        <small class="span">保存将同步更新物料主档。重量与体积最多 8 位小数。</small>
      </div>
      <div v-else class="sales-form"><label class="span">标准含税目录价（元）<input v-model.trim="amount" placeholder="最多 6 位小数，留空清除"></label></div>
      <template #actions="{ close }">
        <button class="uc-btn" :disabled="writing" @click="close">关闭</button>
        <button v-if="edit==='export'" class="uc-btn" :disabled="busy||!templateId" @click="run(output)">确认导出</button>
        <button v-else-if="edit!=='photo'" class="uc-btn" data-kind="primary" :disabled="busy" @click="run(save)">保存</button>
      </template>
    </SalesDialog>
  </section>
  </template>
</template>

<style scoped>
.tools input {flex:1;max-width:540px}
.tools button:last-child {margin-left:auto}
.pager {justify-content:flex-end;flex-wrap:wrap}
.pager input {width:68px}
.pager .app-button[aria-pressed="true"]:enabled { color: var(--uc-primary); background: var(--uc-selected); }
</style>
