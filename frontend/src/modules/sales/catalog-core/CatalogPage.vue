<script setup lang="ts">
import FeedbackToast from "../../../components/FeedbackToast.vue";
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue"
import TableCore from "../../../components/table/TableCore.vue"
import SalesDialog from "./SalesDialog.vue"
import { checkPrice, col, decimal, useSales } from "./salesApi"
import { packagingError, packagingLabels, type Packaging } from "./catalogModel"

const emit=defineEmits<{writing:[value:boolean]}>()
const props=defineProps<{revision?:number}>()
const { api, picture, run, can, busy, error, notice, requestsFor }=useSales()
const prices=can("sales.catalogPrice.read"), priceEdit=can("sales.catalogPrice.manage")
const manage=can("sales.catalog.manage"), packEdit=can("master.product.write") && can("sales.catalog.read")
const path="sales/catalog"
const search={q:"关键词",number:"物料编码 / OE / 品牌号",brand:"品牌系列",item:"物料名称",model:"适用车型",state:"产品状态"}
const languages={visibleZh:"中文",visibleEn:"英文"}
const fields={brandSeries:"品牌系列",brandSeriesEn:"品牌系列 · 英文",itemNameZh:"中文品名",itemNameEn:"英文品名",productState:"产品状态",productStateEn:"产品状态 · 英文"}
const packaging={netKg:"netWeightKg",grossKg:"grossWeightKg",unitsPerBox:"packQty",carton:"outerBoxSpec",bag:"innerBagSpec",volume:"unitVolumeCbm"} as const
const filters=reactive<Record<string,string>>({})
const page=ref(1), english=ref(false)
type Item = Partial<Record<keyof typeof fields | typeof packaging[keyof typeof packaging] |
  "standardCatalogPrice" | "modelsZh" | "modelsEn", string | null>> & {
  productId:string, bld:string, version:number, profileVersion:number, total:number,
  catalogVisibleZh:boolean, catalogVisibleEn:boolean, enabled:boolean, hasImage:boolean
}
const items=ref<Item[]>([])
const total=computed(()=>items.value[0]?.total || 0)
const pictures=reactive(new Map<string,string>())
const columns=computed(()=>{
  const en=english.value
  return [col("photo",en?"Photo":"首图",62,"center"),col("bld",en?"BLD NO.":"物料编码",104),
    col("brand",en?"Brand":"品牌系列",86),col("item",en?"Item":"物料名称",en?125:95),
    col("oeNo1","OE NO.1",116),col("oeNo2",en?"Brand NO.2":"品牌号 NO.2",103),
    col("models",en?"Application":"适用车型",140),col("state",en?"Status":"产品状态",80),
    ...(prices?[col("price",en?"Price (CNY)":"目录价（含税）",110,"right")]:[]),
    col("netWeightKg",en?"N.W. (kg)":"净重 kg",76,"right"),col("grossWeightKg",en?"G.W. (kg)":"毛重 kg",76,"right"),
    col("packQty",en?"Qty / box":"装箱数",72,"right"),col("outerBoxSpec",en?"Carton":"外箱 mm",112),
    col("innerBagSpec",en?"Bag":"内袋 mm",84),col("unitVolumeCbm",en?"Vol. (m³)":"体积 m³",95,"right"),
    col("visibility",en?"Visible":"可见",76),...(manage||packEdit||priceEdit?[col("actions","维护",120)]:[])]
})
const rows=computed(()=>items.value.map(r=>({
  ...r,brand:english.value && r.brandSeriesEn || r.brandSeries,item:english.value && r.itemNameEn || r.itemNameZh,
  models:english.value && r.modelsEn || r.modelsZh,state:r.enabled?(english.value && r.productStateEn || r.productState):"已停用",
  price:prices?decimal(r.standardCatalogPrice):"",visibility:[r.catalogVisibleZh?"中":"",r.catalogVisibleEn?"英":""].filter(Boolean).join(" / ")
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
        if (current===epoch) pictures.set(row.productId,URL.createObjectURL(blob))
      } catch { if (current===epoch) notice.value="部分首图不可用，请核对物料附件" }
    }
  }
  await Promise.all(Array.from({length:4},next))
}
let applied="", seq=0
async function load(n=page.value, query=applied) {
  const current=++seq
  const result=await api<Item[]>(path+"?"+query+"&page="+n+"&size=100")
  if (current!==seq) return
  release()
  applied=query
  items.value=result
  page.value=n
  void images(result,epoch)
}
function query() { void run(()=>load(1,new URLSearchParams(filters).toString())) }
onMounted(query)
let refreshPending=false
watch([()=>props.revision,busy], ([revision,pending],[previous])=>{
  if (revision!==previous) refreshPending=true
  if (!pending && refreshPending) {
    refreshPending=false
    void run(()=>load())
  }
})
const edit=ref<"profile"|"packaging"|"price"|"photo"|"export">()
const current=ref<Item>()
const titles={profile:"编辑目录信息",packaging:"修改物料包装",price:"编辑标准目录价",photo:"产品首图",export:"分批导出目录"}
const draft=ref<Record<string,string>>({})
const zh=ref(false),en=ref(false),amount=ref(""),batch=ref(1),batchSize=ref(100)
const pack=ref({} as Packaging)
function open(kind:Exclude<typeof edit.value,undefined>,row:Item) {
  current.value=row
  error.value=""
  edit.value=kind
  draft.value=Object.fromEntries(Object.keys(fields).map(k=>[k,row[k as keyof typeof fields] || ""]))
  zh.value=row.catalogVisibleZh
  en.value=row.catalogVisibleEn
  amount.value=prices?decimal(row.standardCatalogPrice):""
  for (const key of Object.keys(packaging) as (keyof Packaging)[]) {
    const v=row[packaging[key]]
    pack.value[key]=key==="carton" || key==="bag"?v || "":decimal(v)
  }
}
async function save() {
  const row=current.value!
  let url=path+"/"+row.productId
  let payload:object
  if (edit.value==="packaging" && packEdit) {
    const msg=packagingError(pack.value)
    if (msg) throw new Error(msg)
    payload={expectedVersion:row.version,...Object.fromEntries(Object.entries(packaging).map(([k,v])=>[v,pack.value[k as keyof Packaging] || null]))}
    url+="/packaging"
  } else if (edit.value==="price" && priceEdit) {
    checkPrice(amount.value)
    payload={expectedVersion:row.profileVersion,standardCatalogPrice:amount.value || null}
    url+="/price"
  } else if (edit.value==="profile" && manage) {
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
async function output(split=false) {
  const params=new URLSearchParams(applied)
  params.set("english",String(english.value))
  params.set(english.value?"visibleEn":"visibleZh","true")
  if (split) {
    params.set("size",String(batchSize.value))
    params.set("page",String(batch.value))
  }
  const request=new AbortController()
  exporting=request
  try {
    await requestsFor(request.signal).download(path+"/export?"+params,(english.value?"Catalog":"产品目录")+(split?"-"+batch.value:"")+".xlsx")
    edit.value=undefined
  } catch (cause) {
    if (!request.signal.aborted) throw cause
  } finally { exporting=undefined }
}
</script>
<template>
  <section class="sales-pane" aria-label="产品目录">
    <header class="uc-bar">
      <strong>产品目录</strong>
      <button class="uc-btn" :aria-pressed="!english" @click="english=false">中文版</button>
      <button class="uc-btn" :aria-pressed="english" @click="english=true">English</button>
      <small>共 {{ total }} 条 · 仅导出对应语言可见的产品</small>
      <button class="uc-btn" :disabled="busy || !total" @click="edit='export';batch=1;error=''">分批导出</button>
      <button class="uc-btn" :disabled="busy || !total" @click="total>500 ? (edit='export',batch=1) : run(()=>output())">导出{{ english?'英文':'中文' }}目录 Excel</button>
    </header>
    <form class="uc-bar sales-filters" @submit.prevent="query">
      <input v-for="(label,key) in search" :key="key" v-model.trim="filters[key]" :placeholder="label" :aria-label="label" type="search">
      <select v-for="(label,key) in languages" :key="key" :value="filters[key] || ''" :aria-label="label+'可见性'"
        @change="filters[key]=($event.target as HTMLSelectElement).value">
        <option value="">{{ label }} · 全部</option><option value="true">{{ label }}可见</option><option value="false">{{ label }}隐藏</option>
      </select>
      <button class="uc-btn" data-kind="primary" :disabled="busy">查询</button>
      <button type="button" class="uc-btn" :disabled="busy" @click="Object.keys(filters).forEach(k=>delete filters[k]);query()">重置</button>
      <span class="uc-pager"><button type="button" :disabled="busy||page<=1" @click="run(()=>load(page-1))">上一页</button>
        {{ page }} / {{ Math.max(1,Math.ceil(total/100)) }}
        <button type="button" :disabled="busy||page*100>=total" @click="run(()=>load(page+1))">下一页</button></span>
    </form>
    <FeedbackToast v-if="!edit" :message="error || notice" />
    <div v-if="!total && (!error || edit)" class="uc-bar">{{ busy?'正在查询…':'未找到符合条件的产品' }}</div>
    <TableCore :key="String(english)+prices" test-id="sales-catalog" :layout-key="'sales-catalog-'+english+prices+manage+packEdit+priceEdit"
      :columns="columns" :rows="rows" :row-key="r=>r.productId" :cell-title="(r,c)=>r[c.key] || ''">
      <template #cell="{row,column:{key}}">
        <template v-if="key==='photo'">
          <button v-if="pictures.has(row.productId)" class="uc-link" @click="open('photo',row)"><img :src="pictures.get(row.productId)" :alt="row.bld"></button>
          <span v-else>—</span>
        </template>
        <span v-else-if="key==='actions'">
          <button v-if="manage" class="uc-link" @click="open('profile',row)">目录</button>
          <button v-if="packEdit" class="uc-link" @click="open('packaging',row)">包装</button>
          <button v-if="priceEdit" class="uc-link" @click="open('price',row)">调价</button>
        </span>
        <span v-else-if="['netWeightKg','grossWeightKg','unitVolumeCbm','price'].includes(key)" :class="{'sales-result':key==='price'}">{{ decimal(row[key]) || '—' }}</span>
        <span v-else :class="{bad:key==='state' && !row.enabled}">{{ row[key] || '—' }}</span>
      </template>
    </TableCore>
    <SalesDialog v-if="edit" :title="titles[edit]+(edit==='export'?'':' · '+current?.bld)" :busy="writing" :error="error" @close="closeDialog">
      <img v-if="edit==='photo'" :src="pictures.get(current!.productId)" :alt="current?.bld">
      <div v-else-if="edit==='export'" class="sales-form">
        <span class="span">每批最多 500 条，仅含{{ english?'英文':'中文' }}可见产品。图片较多时请调小每批条数。</span>
        <label>每批条数<select v-model="batchSize" @change="batch=1"><option v-for="n in [10,50,100,200,500]" :key="n" :value="n">{{ n }}</option></select></label>
        <label>批次<select v-model="batch"><option v-for="n in Math.ceil(total/batchSize)" :key="n" :value="n">第 {{ n }} 批</option></select></label>
      </div>
      <div v-else-if="edit==='profile'" class="sales-form">
        <label v-for="(title,k) in fields" :key="k">{{ title }}<input v-model.trim="draft[k]" :maxlength="k.startsWith('product')?80:k.startsWith('brand')?120:200"></label>
        <label><input type="checkbox" v-model="zh">中文可见</label><label><input type="checkbox" v-model="en">英文可见</label>
      </div>
      <div v-else-if="edit==='packaging'" class="sales-form">
        <label v-for="(title,k) in packagingLabels" :key="k">{{ title }}<input v-model.trim="pack[k]" maxlength="60"></label>
        <small class="span">保存将同步更新物料主档。重量与体积最多 8 位小数。</small>
      </div>
      <div v-else class="sales-form"><label class="span">标准含税目录价（元）<input v-model.trim="amount" placeholder="最多 6 位小数，留空清除"></label></div>
      <template #actions>
        <button class="uc-btn" :disabled="writing" @click="closeDialog">关闭</button>
        <button v-if="edit==='export'" class="uc-btn" :disabled="busy" @click="run(()=>output(true))">导出本批</button>
        <button v-else-if="edit!=='photo'" class="uc-btn" data-kind="primary" :disabled="busy" @click="run(save)">保存</button>
      </template>
    </SalesDialog>
  </section>
</template>
