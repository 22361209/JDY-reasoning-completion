<script setup lang="ts">
import AppNoPermission from "../../../components/ui/AppNoPermission.vue"
import { PERMISSIONS } from "../../../shared/standards/permissions/permissionCatalog.generated.ts"
import { usePermission } from "../../../shared/standards/permissions/usePermission"
import StatusBadge from "../../../components/ui/StatusBadge.vue"
import AppReferenceInput from "../../../components/ui/AppReferenceInput.vue";
import AppNumberInput from "../../../components/ui/AppNumberInput.vue";
import AppSearchTagInput from "../../../components/ui/AppSearchTagInput.vue"
import AppSearchEmpty from "../../../components/ui/AppSearchEmpty.vue"
import { searchParams } from "../../../components/ui/searchTerms.ts"
import ActionBar from "../../../components/ActionBar.vue"
import { defineAction } from "../../../components/actions/actionRegistry"
import { computed,onBeforeUnmount,ref,watch } from "vue"
import { useSessionStore } from "../../../stores/session"
import { clientUuid } from "../../../services/clientUuid"
import FeedbackToast from "../../../components/FeedbackToast.vue"
import TableCore from "../../../components/table/TableCore.vue"
import SortButton from "../../../components/table/SortButton.vue"
import KitDialog from "./KitDialog.vue"
import KitGrid from "./KitGrid.vue"
import KitRecipe from "./KitRecipe.vue"
import KitSupplyPanel from "./KitSupplyPanel.vue"
import KitPackingCard from "./KitPackingCard.vue"
import { leadDays,piecesPerKit,summarize } from "./kitModel"
import { AccountConflict,kitApi,recipe,type Summary,type References,type Detail } from "./kitApi"
import "./kit.css"

const pageAllowed = usePermission().can(PERMISSIONS.SALES_KIT_VIEW)
const searchBox = ref<InstanceType<typeof AppSearchTagInput>>()
const props=defineProps<{active:boolean}>()
const emit=defineEmits<{dirty:[boolean];writing:[boolean]}>()
const session=useSessionStore()
const { can, guardAction } = usePermission()
const manage=can(PERMISSIONS.SALES_KIT_MANAGE), pack=can(PERMISSIONS.SALES_KIT_PACK)
const editGuard=guardAction(PERMISSIONS.SALES_KIT_MANAGE,()=>!locked.value,"请等待当前操作完成")
const quick=computed(()=>({product:manage.value && session.hasPermission(PERMISSIONS.MASTER_PRODUCT_WRITE),supplier:manage.value && session.hasPermission(PERMISSIONS.MASTER_DATA_MANAGE)}))
const scope=new AbortController(),api=kitApi(session.accountSetId.value,scope.signal)
const reading=ref(false),writing=ref(false),notice=ref(""),error=ref(""),attempt=ref(0)
const search = ref<string[]>([]),rows=ref<Summary[]>([]),kit=ref<Detail>(),refs=ref<References>()
const editor=ref<InstanceType<typeof KitRecipe>>()
const mode=ref<"recipe"|"supply"|"packing">("recipe")
type SplitLine={id:string;code:string;supplierCode:string;supplierName:string;qty:string;amount:string;boxes:string}
const previous=ref<SplitLine[]>([])
const dialog=ref<"history"|"supplier"|"product"|"split"|"pack"|"discard">()
const accountConflict=ref(false)
const active=()=>pageAllowed.value && props.active && !scope.signal.aborted && !accountConflict.value
const locked=computed(()=>writing.value || accountConflict.value)
function checkConflict(e:unknown) {
  if(!(e instanceof AccountConflict)) return false
  accountConflict.value=true
  dialog.value=undefined
  return true
}
const master=ref({code:"",name:"",unit:"",categoryId:""})
const warehouse=ref(""),boxes=ref(1),standalone=ref("0"),saved=ref("")
const checked=ref<Record<string,string>[]>([]),choices=ref(new Map<string,string>())
const incomplete=ref(false)
const dirty=computed(()=>!!kit.value && (
  (mode.value==="recipe" && JSON.stringify(kit.value)!==saved.value)
  || incomplete.value || checked.value.length>0 || !!choices.value.size
))
watch(dirty,value=>{if(value) stopRead();emit("dirty",value)},{flush:"sync"})
watch(writing,value=>emit("writing",value),{flush:"sync"})
const columns=[
  {key:"actions",title:"操作",width:200,filterable:false},{key:"code",title:"物料编码",width:142},
  {key:"name",title:"物料名称",width:202},{key:"customerCode",title:"客户料号",width:136},
  {key:"pieces",title:"每套折只",valueType:"quantity" as const,width:106},{key:"purchases",title:"外购件种数",valueType:"quantity" as const,width:116},
  {key:"shipped",title:"已发套数",width:100},{key:"state",title:"状态",width:90}
]
const sort=ref({sortField:"",sortOrder:""})
const visible=computed(()=>{
  const list=rows.value.map(row=>({...row,pieces:row.piecesWithoutPackaging.replace(/(\.\d*?)0+$/,"$1").replace(/\.$/,""),
    shipped:row.shipped??0,state:row.published?"已发布":"草稿"}))
  const field=sort.value.sortField as keyof typeof list[number]
  return !field?list:list.sort((a,b)=>String(a[field]).localeCompare(String(b[field]),"zh-CN",{numeric:true})*(sort.value.sortOrder==="asc"?1:-1))
})
function order(field:string) {
  const old=sort.value.sortField===field?sort.value.sortOrder:""
  sort.value=old==="desc"?{sortField:"",sortOrder:""}:{sortField:field,sortOrder:old?"desc":"asc"}
}
const key=computed(()=>[kit.value?.id,kit.value?.version,warehouse.value,boxes.value].join("/"))
const stock=computed(()=>new Map(Object.entries(kit.value?.stock ?? {})))
const totals=computed(()=>{
  if(!kit.value || !Number.isInteger(boxes.value) || boxes.value<1 || boxes.value>1000000) return
  try {return summarize([{id:kit.value.id,kit:kit.value,boxes:boxes.value}],mode.value==="supply"?standalone.value:"0")}
  catch {return}
})
let request:AbortController|undefined
function stopRead() {request?.abort();reading.value=false}
async function read(work:(signal:AbortSignal)=>Promise<void>) {
  if(writing.value || !active()) return
  stopRead()
  const current=request=new AbortController()
  reading.value=true
  try {await work(current.signal)}
  catch(e) {
    if(current.signal.aborted || !active() || checkConflict(e)) return
    notify(e instanceof TypeError?"网络异常，请检查连接后重试":(e as Error).message)
  }
  finally {if(request===current) reading.value=false}
}
function notify(message:string) {notice.value=message;attempt.value++}
function list() {
  void read(async signal=>{
    const result=await api.read<Summary[]>("?"+searchParams(search.value),signal)
    if(active() && !signal.aborted) rows.value=result
  })
}
function reset() {incomplete.value=false;checked.value=[];choices.value.clear();dialog.value=undefined;error.value=""}
function back(force=false) {
  if(writing.value || !active()) return
  stopRead()
  if(dirty.value && !force) {dialog.value="discard";return}
  reset()
  kit.value=undefined
  list()
}
function open(target:typeof mode.value,row?:{id:string},wh?:string) {
  void read(async signal=>{
    const options=await api.read<References>("/references",signal)
    if(!active() || signal.aborted || dirty.value || writing.value) return
    const selected=wh || options.warehouses[0]?.id
    if(!selected) throw new Error("请先启用并审核仓库")
    const detail=row?await api.read<Detail>("/"+row.id+"?warehouse="+selected,signal):
      {id:clientUuid(),code:"",name:"",customerCode:"",published:false,parts:[],stock:{},version:0}
    if(!active() || signal.aborted || dirty.value || writing.value) return
    if(target!=="recipe" && (!detail.published || detail.parts.some(p=>!p.enabled || p.audited!==true))) throw new Error("套装未发布或物料不可用")
    refs.value=options
    warehouse.value=selected
    notice.value=""
    mode.value=target
    reset()
    boxes.value=wh?boxes.value:1
    standalone.value=wh?standalone.value:"0"
    saved.value=JSON.stringify(detail)
    kit.value=detail
  })
}
function history() {
  const id=kit.value?.id
  if(!id) return
  void read(async signal=>{
    const result=await api.read<SplitLine[]>("/"+id+"/last-split?warehouse="+warehouse.value,signal)
    if(!active() || signal.aborted) return
    previous.value=result.map((line,i)=>({...line,id:String(i)}))
    dialog.value="history"
  })
}
function copy() {
  if(!kit.value) return
  Object.assign(kit.value,{id:clientUuid(),code:"",customerCode:"",published:false,version:0})
}
function start(type:"product"|"supplier") {
  master.value={code:"",name:"",unit:"",categoryId:""}
  error.value=""
  dialog.value=type
}
async function write(work:(current:Detail)=>Promise<void>) {
  if(writing.value || !kit.value || !active()) return
  stopRead()
  writing.value=true
  error.value=""
  try {await work(kit.value)}
  catch(e) {
    if(scope.signal.aborted || checkConflict(e)) return
    const message=e instanceof TypeError || e instanceof DOMException?"结果待核对，请保留原参数重试":(e as Error).message
    if(dialog.value) error.value=message
    else notify(message)
  } finally {writing.value=false}
}
// 快建物料只能引用已审核的名称字典，不能用另一物料的编码代替名称。
async function searchNames(q:string) {
  return (refs.value?.names ?? []).filter(item=>(item.code+" "+item.name).toLowerCase().includes(q.toLowerCase())).slice(0,50)
}
function create() {
  const type=dialog.value
  void write(async ()=>{
    if(type==="product" && !refs.value?.names.some(option=>option.name===master.value.name))
      throw new Error("请选择已审核且启用的物料名称")
    const result=await api.write("/create",0,{...master.value,type})
    const item={id:result.id,name:result.name,code:result.code}
    if(type==="product") editor.value?.add(result.id,{...item,unit:master.value.unit},false)
    else editor.value?.offer(result.id,item)
    dialog.value=undefined
    notify("已回填主档草稿，发布前请完成审核")
  })
}
function save(publish:boolean) {
  if (!manage.value) return
  void write(async current=>{
    for(const p of current.parts) for(const o of p.offers) o.days=leadDays(o.days)
    piecesPerKit(current)
    if(!current.code || !current.name) throw new Error("请填写物料编码和物料名称")
    for(const p of current.parts) {
      if(publish && p.audited!==true) throw new Error("请先完成物料审核，再重新打开套装发布")
      if(p.offers.some(o=>!o.price)) throw new Error("请填写含税单价")
      if(publish && p.source==="purchased" && !p.offers.some(o=>o.preferred)) throw new Error("每种外购件需选定一家首选供应商")
    }
    const result=await api.write("/save",current.version,recipe(current,publish))
    current.version=result.version
    current.published=publish
    saved.value=JSON.stringify(current)
    notify(publish?"套装已发布":"已保存为草稿")
  })
}
function confirm() {
  const packing=dialog.value==="pack"
  if (packing ? !pack.value : !manage.value) return
  void write(async current=>{
    const data={id:current.id,warehouse:warehouse.value,boxes:boxes.value,
      standalonePieces:packing?"0":standalone.value,...(packing?{checked:checked.value}:{choices:Object.fromEntries(choices.value),stock:current.stock})}
    const receipt=await api.write(packing?"/pack":"/split",current.version,data)
    notify(packing?"已审核出库　"+receipt.billNo:"拆供已保存　已报价合计 ¥"+receipt.pricedSubtotal+"　待补报价 "+receipt.pending+" 项")
    reset()
    kit.value=undefined
  }).then(()=>{if(!kit.value && active()) list()})
}
function closeDialog(){if(!writing.value){dialog.value=undefined;error.value=""}}
watch([manage,pack,quick],()=>{
  if ((mode.value==="packing" ? !pack.value : !manage.value) || (dialog.value==="product" && !quick.value.product) || (dialog.value==="supplier" && !quick.value.supplier)) {
    dialog.value=undefined
    if (mode.value!=="recipe") back(true)
  }
},{flush:"sync"})
watch(()=>props.active,active=>{
  if(!active) { stopRead(); if(!writing.value) closeDialog() }
  else if(accountConflict.value || writing.value) return
  else if(!kit.value) list()
  else if(!dirty.value && (mode.value!=="recipe" || kit.value.version>0)) open(mode.value, kit.value, warehouse.value || undefined)
},{immediate:true})
onBeforeUnmount(()=>{stopRead();scope.abort();emit("writing",false);emit("dirty",false)})
</script>
<template>
  <AppNoPermission v-if="!pageAllowed" :code="PERMISSIONS.SALES_KIT_VIEW" />
  <template v-else>
  <section class="kit-surface desk" aria-label="控制臂套装">
    <p v-if="accountConflict" role="alert">账套已切换，请关闭并重新打开套装</p>
    <template v-if="!kit && !accountConflict">
      <form class="kit-bar tools" @submit.prevent="searchBox?.submit()">
        <AppSearchTagInput ref="searchBox" v-model="search" :disabled="writing" aria-label="搜索套装" placeholder="物料编码、物料名称或客户料号" @query="list()" />
        <span>{{ rows.length }} 条</span>
        <ActionBar desk :actions="[
          defineAction('create', { label: '+ 新建套装', enabled: editGuard.allowed, title: editGuard.reason, run: () => open('recipe') }),
          defineAction('query', { label: reading ? '查询中…' : '查询', run: () => searchBox?.submit() })
        ]" />
      </form>
      <AppSearchEmpty v-if="!reading && !error && !rows.length" :terms="search" @clear="searchBox?.clear()" />
      <TableCore test-id="kit-list" layout-key="sales-kits" class="kit-grid list" fill-width :columns="columns" :rows="visible" :row-key="r=>r.id">
        <template #header-extra="{column}">
          <SortButton v-if="column.key!=='actions'" :title="column.title" :sort="sort" :field="column.key" @sort="order(column.key)"/>
        </template>
        <template #cell="{row,column:{key:field}}">
          <template v-if="field==='actions'">
            <AppButton size="xs" variant="link" @click="open('recipe',row)">{{ manage?"编辑":"查看" }}</AppButton>
            <AppButton size="xs" variant="link" v-if="manage && row.published" @click="open('supply',row)">比价拆供</AppButton>
            <AppButton size="xs" variant="link" v-if="pack && row.published" @click="open('packing',row)">现配装箱</AppButton>
          </template>
          <StatusBadge v-else-if="field==='state'" appearance="text" domain="kit" :status="row.state" />
          <span v-else>{{ row[field] }}</span>
        </template>
      </TableCore>
    </template>
    <template v-else-if="kit && refs">
      <header class="kit-bar tools">
        <strong>{{ kit.name || '新建套装' }}</strong>
        <small v-if="mode==='recipe' && !manage">只读（无编辑权限）</small>
        <StatusBadge :status="kit.published ? 'kit.PUBLISHED' : 'kit.DRAFT'" />
        <ActionBar desk :actions="[
          defineAction('save', { visible: mode==='recipe', enabled: editGuard.allowed, title: editGuard.reason, run: () => save(false) }),
          defineAction('publish', { visible: mode==='recipe' && manage, enabled: !locked, run: () => save(true) }),
          defineAction('lastSplit', { visible: mode==='supply' && manage, enabled: !locked && !reading, run: () => history() }),
          defineAction('splitSupply', { visible: mode==='supply' && manage, enabled: !locked && !reading && !!totals, run: () => dialog='split' }),
          defineAction('auditShipment', { visible: mode==='packing' && pack, enabled: !!totals && checked.length===boxes && !locked && !reading, run: () => dialog='pack' }),
          defineAction('showList', { label: '返回列表', enabled: !locked, run: () => back() })
        ]" />
      </header>
      <fieldset :disabled="locked || (mode==='packing' ? !pack : !manage)" class="scroll">
        <KitRecipe v-if="mode==='recipe'" ref="editor" :kit="kit" :refs="refs" :editable="manage" :quick="quick" @create="start" @copy="copy"/>
        <template v-else>
          <div class="kit-bar">
            <label>仓库 <select :value="warehouse" :disabled="incomplete || !!checked.length || reading || !!choices.size" @change="open(mode,kit,($event.target as HTMLSelectElement).value);($event.target as HTMLSelectElement).value=warehouse">
              <option v-for="w in refs.warehouses" :key="w.id" :value="w.id">{{ w.name }}</option>
            </select></label>
            <label>套数 <AppNumberInput v-model.number="boxes" :decimals="0" min="1" max="1000000" :disabled="incomplete || !!checked.length" @input="choices.clear()" /></label>
            <label v-if="mode==='supply'">零卖只数 <input v-model="standalone" inputmode="decimal"></label>
            <b v-if="totals" class="kit-end">共 {{ boxes }} 套　折合产品 {{ totals.totalProductPieces }} 只（不含包材）</b>
            <span v-else>请核对套数及零卖只数</span>
          </div>
          <KitSupplyPanel v-if="mode==='supply' && totals" :kit="kit" :boxes="boxes" :stock="stock" :order-line-key="key" embedded
            :choices="choices" :submitting="locked" @change="choices=$event"/>
          <KitPackingCard v-if="mode==='packing' && totals" :kit="kit" :boxes="boxes" :shipment-key="key" embedded
            @partial="incomplete=$event" @checked="(_,counts)=>checked.push(Object.fromEntries(counts))" @reset="checked=[]"/>
        </template>
      </fieldset>
    </template>
    <KitDialog v-if="dialog" :wide="dialog==='history'" :busy="writing" :title="({history:'上次拆供 · 本仓已报价明细',product:'快建物料',supplier:'快建供应商',split:'确认拆供',pack:'确认审核出库',discard:'放弃本次修改？'})[dialog]" @close="closeDialog">
      <template v-if="dialog==='history'">
        <KitGrid v-if="previous.length" scope="history" :rows="previous" label="上次拆供"
          :columns="[['boxes','套数',80],['supplierCode','供应商编码',132],['supplierName','供应商名称',170],['code','物料编码',125],['qty','净缺口',100],['amount','含税金额',130]]"/>
        <p v-else class="kit-bar">暂无已报价拆供明细</p>
      </template>
      <form v-else-if="dialog==='product' || dialog==='supplier'" class="master" @submit.prevent="create">
        <fieldset :disabled="locked">
          <label>{{ dialog==='product'?'物料编码':'供应商编码' }}<input v-model.trim="master.code" required maxlength="80"></label>
          <template v-if="dialog==='product'">
            <label>物料名称<AppReferenceInput kind="product" v-model="master.name" label="物料名称" :search="searchNames" :disabled="locked" required /></label>
            <label>物料分类<select v-model="master.categoryId" required><option v-for="c in refs?.categories" :key="c.id" :value="c.id">{{ c.name }}</option></select></label>
            <label>单位<select v-model="master.unit" required><option v-for="u in refs?.units" :key="u.code" :value="u.name">{{ u.name }}</option></select></label>
          </template>
          <label v-else>供应商名称<input v-model.trim="master.name" required maxlength="200"></label>
        </fieldset>
        <footer class="kit-bar"><button type="button" class="uc-btn kit-end" :disabled="locked" @click="closeDialog">取消</button>
          <button class="uc-btn primary" data-kind="primary" :disabled="locked">保存并回填</button></footer>
      </form>
      <div v-else class="kit-bar">
        <span v-if="dialog==='pack'">已核齐 {{ boxes }} 箱，审核后扣减各子件及包材库存。</span>
        <span v-if="dialog==='split'">{{ boxes }} 套 · 保存当前仓库的净缺口与供应商分组</span>
        <button class="uc-btn kit-end" :disabled="locked" @click="closeDialog">取消</button>
        <button v-if="dialog==='discard'" class="uc-btn" @click="back(true)">放弃</button>
        <button v-else class="uc-btn primary" data-kind="primary" :disabled="locked" @click="confirm">确认</button>
      </div>
      <p v-if="error" role="alert">{{ error }}</p>
    </KitDialog>
    <FeedbackToast v-if="notice" :key="attempt" :message="notice"/>
  </section>
  </template>
</template>
<style scoped>
.desk { display:flex; flex-direction:column; min-width:0; min-height:0; height:100%; font-size:12px; }
.list { flex:1; min-height:0; --table-core-row-height:31px; }
.tools { flex:none; padding:7px 12px; flex-wrap:nowrap; }
.tools strong { overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
.tools input { width:255px; }
fieldset { border:none; padding:0; margin:0; min-width:0; }
.scroll { overflow:auto; flex:1; }
.desk :deep(.kit-bar input),.desk :deep(.kit-bar select),.master :is(select,input) {
  height:27px; font:inherit; padding:0 7px; border:1px solid #8395aa; border-radius:3px; background:white; color:#24364d;
}
.scroll :deep(.kit-bar input) { width:135px; }
.scroll :deep(.kit-bar input:is([type=number],.app-number)) { width:88px; }
.master fieldset { display:grid; gap:13px; padding:18px; }
.master label { display:grid; grid-template-columns:85px 1fr; align-items:center; }
.master footer { padding:10px 18px; }
.tools input::placeholder,.master input::placeholder { color:var(--erp-color-text-muted); opacity:1; }
[role=alert] { color:#a12323; padding:0 16px; }
.desk :deep(.uc-btn:disabled) { background:var(--uc-disabled-bg); color:var(--uc-disabled-text); border-color:var(--uc-disabled-border); cursor:not-allowed; }
.desk :deep(.primary[data-kind=primary]:enabled) { background:var(--uc-primary); color:white; border-color:var(--uc-primary); }
.desk :deep(.primary[data-kind=primary]:hover:enabled) { background:var(--erp-color-primary-hover); color:white; border-color:var(--erp-color-primary-hover); }
</style>
