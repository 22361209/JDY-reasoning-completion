<script setup lang="ts">
import StatusBadge from "../../../components/ui/StatusBadge.vue"
import { appFeedback } from "../../../components/ui/useAppFeedback.ts";
import AppSearchTagInput from "../../../components/ui/AppSearchTagInput.vue"
import AppSearchEmpty from "../../../components/ui/AppSearchEmpty.vue"
import ActionBar from "../../../components/ActionBar.vue"
import { defineAction } from "../../../components/actions/actionRegistry"
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue"
import { useSessionStore } from "../../../stores/session"
import ReferencePicker from "../../../components/fields/ReferencePicker.vue"
import type { ReferenceChoice } from "../../../components/fields/referenceChoices"
import { compareCategoryCode } from "../../master-data/product/categoryTree"
import TableCore from "../../../components/table/TableCore.vue"
import ModalClose from "../../../components/ui/ModalClose.vue"
import { dialogDismiss, showLayer } from "../../workspace/overlayStack"
import { routingAccess } from "./routingApi"
import { resequence, responsible, type Product, type RouteRow, type Step } from "./routingModel"

const searchBox = ref<InstanceType<typeof AppSearchTagInput>>()
const props=defineProps<{active:boolean;target?:{id?:string;code:string}}>()
const emit=defineEmits<{dirty:[value:boolean];writing:[value:boolean];consumed:[]}>()
const {write,locked,revoked,request}=routingAccess()
const session=useSessionStore()
type Choice={id:string;code:string;name:string}
type Detail=RouteRow & {steps:Step[]}
const options=ref<{categories:Choice[];vendors:Choice[];sops:Choice[]}>({categories:[],vendors:[],sops:[]})
const productBox = ref<InstanceType<typeof AppSearchTagInput>>()
const keyword=ref<string[]>([]),status=ref(""),page=ref(1),routes=ref<RouteRow[]>([])
const productQuery=ref<string[]>([]),category=ref(""),productPage=ref(1),products=ref<Product[]>([])
const origin=ref("")
const selected=ref<Product[]>([]),unbinding=ref(false)
const dialog=ref<HTMLDialogElement>(),mode=ref<"view"|"edit"|"bind">("view")
const optionCode=ref("")
const writing=ref(false),reading=ref(false),opened=ref(false)
const blocked=computed(()=>locked.value || revoked.value)
const busy=computed(()=>reading.value || writing.value || blocked.value)
const optionNotice=ref("")
const error=ref(""),changed=ref(false)
const columns=Object.entries({
  code:["路线编码",86],name:["路线名称",116],kind:["适用范围",84],state:["状态",72],
  stepSummary:["工序流转",176],boundCount:["绑定物料",84],remark:["备注",168],tools:["操作",244]
} as const).map(([key,[title,width]])=>({key,title,width,visible:key!=="remark",filterable:false}))
const list=computed(()=>routes.value.slice(0,30).map(row=>({...row,kind:row.isTemplate?"标准模板":"单品专用",state:row.status==="ENABLED"?"已启用":"已停用"})))
const step=():Step=>({seq:10,stepName:"",execMode:"IN_HOUSE",workshop:"",vendorId:null,nextDestination:"",workInstruction:"",sopId:null})
const blank=():Detail=>({id:"",code:"",name:"",isTemplate:true,status:"ENABLED",version:0,boundCount:0,remark:"",steps:[step()]})
const draft=ref(blank())
let readController:AbortController|undefined
let readSeq=0
const writeController=new AbortController()
let release:(()=>void)|undefined
function dirty(value=true) { changed.value=value; emit("dirty",value) }
function setWriting(value:boolean) { writing.value=value; emit("writing",value) }
function cancelRead() {
  readSeq++
  readController?.abort()
  readController=undefined
  reading.value=false
}
function hide() {
  release?.()
  release=undefined
}
function reset() {
  cancelRead()
  hide()
  opened.value=false
  draft.value=blank()
  optionCode.value=""
  optionNotice.value=""
  selected.value=[]
  products.value=[]
  dirty(false)
  error.value=""
}
const dismiss=dialogDismiss(reset,()=>writing.value,()=>changed.value)
function close() { void dismiss.close() }
onBeforeUnmount(()=>{
  writeController.abort()
  reset()
  setWriting(false)
})
// A switch can occur while the picker is idle, with no outstanding request to flag it.
watch([session.accountSetId,session.masterDataSessionKey],()=>{locked.value=true},{flush:"sync"})
watch(blocked,on=>{
  if (!on) return
  reset()
  routes.value=[]
  origin.value=""
  options.value={categories:[],vendors:[],sops:[]}
  error.value=locked.value?"账套已切换，请刷新后再操作":"工艺路线权限已变更，请刷新后重新进入"
},{flush:"sync"})

type Action=(signal:AbortSignal)=>Promise<void>
function failure(e:unknown) {
  if (!blocked.value) error.value=e instanceof Error?e.message:"操作失败，请刷新核对"
}
async function read(action:Action) {
  if (!props.active || busy.value) return
  const seq=++readSeq
  readController=new AbortController()
  const signal=readController.signal
  reading.value=true
  error.value=""
  try { await action(signal) }
  catch(e) { if(seq===readSeq) failure(e) }
  finally { if(seq===readSeq) reading.value=false }
}
async function mutate(action:Action,n=page.value) {
  if (!props.active || busy.value || !write.value) return
  setWriting(true)
  error.value=""
  const signal=writeController.signal
  try {
    await action(signal)
    signal.throwIfAborted()
    reset()
    page.value=n
    refresh.value=true
  } catch(e) { if(!signal.aborted) failure(e) }
  finally { if(!signal.aborted) setWriting(false) }
}
async function load(signal:AbortSignal,n=page.value) {
  const params=new URLSearchParams({status:status.value,page:String(n)})
  for (const term of keyword.value) params.append("terms", term)
  routes.value=await request<RouteRow[]>("?"+params,signal)
  page.value=n
}
function search(n=1) { void read(signal=>load(signal,n)) }
async function open(action:typeof mode.value|"copy",id?:string,code="") {
  await read(async signal=>{
    if (!props.active || (action!=="view" && !write.value)) return
    const data=id?await request<Detail>("/"+id,signal):blank()
    if (action!=="view") options.value=await request<typeof options.value>("/options",signal)
    draft.value=action==="copy"?{...data,id:"",code:"",version:0,boundCount:0}:data
    mode.value=action==="copy"?"edit":action
    if (action==="bind") {
      category.value=""
      productQuery.value=[code || origin.value].filter(Boolean)
      selected.value=[]
      unbinding.value=data.status==="DISABLED"
      await lookup(signal,1)
    }
    signal.throwIfAborted()
    opened.value=true
  })
}

const refresh=ref(true),activation=ref(0)
watch(()=>props.active,active=>{
  if (active) activation.value++
  else {
    cancelRead()
    hide()
    refresh.value=true
  }
},{flush:"sync"})
watch([()=>props.active,opened,activation],async ()=>{
  if (!props.active || !opened.value) return
  await nextTick()
  if (props.active && opened.value && !release) release=showLayer(dialog.value!,close)
},{flush:"post"})
watch([()=>props.active,()=>props.target,busy,opened,refresh,activation],()=>{
  if (!props.active || busy.value) return
  const target=props.target
  if (opened.value) {
    if (target && mode.value!=="view") {
      error.value="已保留当前修改，请保存或关闭后查看新物料"
      return
    }
    if (!target) return
    reset()
  }
  if (refresh.value) {
    refresh.value=false
    search(page.value)
    return
  }
  if (!target) return
  origin.value=target.code
  emit("consumed")
  if (target.id) void open("view",target.id)
},{immediate:true})

function lookupCode() {
  const code=optionCode.value.trim()
  if (!code) return
  void read(async signal=>{
    const result=await request<typeof options.value>("/options?code="+encodeURIComponent(code),signal)
    function promote<T extends {code:string}>(key:string,choices:T[],rows:T[]) {
      const item=rows.find(v=>v.code===code)
      if (!item) return ""
      const current=choices.findIndex(v=>v.code===code)
      if (current>=0) choices.splice(current,1)
      choices.unshift(item)
      return key
    }
    const choices=options.value
    const found=[
      promote("物料分类",choices.categories,result.categories),
      promote("外协厂",choices.vendors,result.vendors),
      promote("焊接 SOP",choices.sops,result.sops)
    ].filter(Boolean)
    choices.categories.sort(compareCategoryCode)
    optionNotice.value=found.length?"已找到："+found.join("、"):"未找到该编码对应的可用选项"
  })
}

function workshops(q:string,signal:AbortSignal) {
  return request<ReferenceChoice[]>("/workshops?q="+encodeURIComponent(q),signal)
}
function selectWorkshop(s:Step,name:string,code:string) {
  s.workshop=name
  s.workshopCode=code
  dirty()
}
function change(index:number,move:number) {
  const steps=draft.value.steps
  const removed=steps.splice(index,1)
  if (move) steps.splice(index+move,0,...removed)
  resequence(steps)
  dirty()
}
function add() {
  draft.value.steps.push(step())
  resequence(draft.value.steps)
  dirty()
}
function save() {
  if (busy.value || !write.value) return
  void mutate(async signal=>{
    const d=draft.value
    const steps=d.steps.map(({seq,stepName,execMode,workshop,workshopCode,vendorId,nextDestination,workInstruction,sopId})=>
      ({seq,stepName,execMode,workshop,workshopCode:workshopCode??"",vendorId,nextDestination,workInstruction,sopId}))
    await request(d.id?"/"+d.id:"",signal,d.id?"PUT":"POST",{
      code:d.code,name:d.name,isTemplate:d.isTemplate,status:d.status,version:d.version,remark:d.remark,steps
    })
  },draft.value.id?page.value:1)
}
async function toggleStatus(row:RouteRow) {
  if (busy.value || !write.value) return
  const status=row.status==="ENABLED"?"DISABLED":"ENABLED"
  if(!await appFeedback.confirm({ title: "确认操作", message: (status==="ENABLED"?"启用":"停用")+"「"+row.name+"」？关联物料 "+row.boundCount+" 个。", danger: true })) return
  void mutate(async signal=>{
    await request("/"+row.id+"/status",signal,"PUT",{status,version:row.version})
  })
}
async function remove(row:RouteRow) {
  if (busy.value) return
  if (row.boundCount) {error.value="已有绑定物料，请先解绑再删除";return}
  if (!write.value || !await appFeedback.confirm({ title: "确认操作", message: "确定删除工艺路线「"+row.name+"」？", danger: true })) return
  void mutate(async signal=>{
    await request("/"+row.id+"?version="+row.version,signal,"DELETE")
  },1)
}
async function lookup(signal:AbortSignal,n:number) {
  const p=new URLSearchParams({page:String(n)})
  for (const term of productQuery.value) p.append("terms", term)
  if (category.value) p.set("category",category.value)
  if (unbinding.value) p.set("bound",draft.value.id)
  products.value=await request<Product[]>("/products?"+p,signal)
  productPage.value=n
}
function filter(n=1) { void read(signal=>lookup(signal,n)) }
function toggle(p:Product) {
  const i=selected.value.findIndex(s=>s.productId===p.productId)
  if (i>=0) selected.value.splice(i,1)
  else selected.value.push(p)
  dirty(!!selected.value.length)
}
async function bind() {
  const d=draft.value
  if (busy.value || !write.value || !selected.value.length || selected.value.length>500) return
  if (!unbinding.value && selected.value.some(p=>p.routingId) && !await appFeedback.confirm({ title: "确认操作", message: "选中物料已有其他路线，确认改绑到「"+d.name+"」？", danger: true })) return
  if (busy.value || !write.value || d!==draft.value || !selected.value.length) return
  void mutate(async signal=>{
    const items=selected.value.map(({productId,routingId,routingVersion})=>({productId,routingId,routingVersion}))
    await request("/"+d.id+"/bindings",signal,"PUT",{version:d.version,unbind:unbinding.value,products:items})
  })
}
</script>

<template>
  <section class="routing-desk">
    <form class="bar" @submit.prevent="searchBox?.submit()">
      <AppSearchTagInput ref="searchBox" :disabled="busy" v-model="keyword" placeholder="路线编码 / 名称" aria-label="搜索路线" @query="search()" />
      <select :disabled="busy" v-model="status" aria-label="路线状态" @change="search()">
        <option value="">全部状态</option><option value="ENABLED">已启用</option><option value="DISABLED">已停用</option>
      </select>
      <ActionBar desk :actions="[
        defineAction('create', { label: '+ 新建工艺路线', visible: write, enabled: !busy, run: () => open('edit') }),
        defineAction('query', { enabled: !busy, run: () => searchBox?.submit() })
      ]" />
    </form>
    <AppSearchEmpty v-if="!busy && !error && !routes.length" :terms="keyword" @clear="searchBox?.clear()" />
    <div v-if="origin" class="bar">当前物料 · {{ origin }}　选择路线后可在绑定物料中查看
      <AppButton size="xs" variant="link" :disabled="busy" @click="origin=''">清除</AppButton></div>
    <p v-if="error && !opened" role="alert">{{ error }}</p>
    <div class="grid">
      <TableCore test-id="production-routing" :columns="columns" :rows="list" :row-key="row=>row.id" fill-column="stepSummary">
        <template #cell="{row,column}">
          <AppButton size="xs" variant="link" v-if="column.key==='code'" :disabled="busy" @click="open('view',row.id)">{{ row.code }}</AppButton>
          <StatusBadge v-else-if="column.key==='state'" domain="master" appearance="text" :status="row.status" />
          <div v-else-if="column.key==='tools'" class="tools">
            <AppButton size="xs" variant="link" :disabled="busy" @click="open('view',row.id)">查看</AppButton>
            <template v-if="write">
              <AppButton size="xs" variant="link" :disabled="busy" @click="open('edit',row.id)">编辑</AppButton>
              <AppButton size="xs" variant="link" :disabled="busy" @click="open('copy',row.id)">复制</AppButton>
              <AppButton size="xs" variant="link" :disabled="busy" @click="open('bind',row.id)">绑定物料</AppButton>
              <AppButton size="xs" variant="link" :disabled="busy" @click="toggleStatus(row)">{{ row.status==='ENABLED'?'停用':'启用' }}</AppButton>
              <AppButton size="xs" variant="link" tone="danger" :disabled="busy" @click="remove(row)">删除</AppButton>
            </template>
          </div>
          <span v-else-if="column.key==='name'" :title="row.remark">{{ row.name }}</span>
          <template v-else>{{ row[column.key] }}</template>
        </template>
      </TableCore>
    </div>
    <footer class="bar"><span>第 {{ page }} 页</span><button :disabled="page===1 || busy" @click="search(page-1)">上一页</button>
      <button :disabled="routes.length<=30 || busy" @click="search(page+1)">下一页</button></footer>
    <dialog ref="dialog" aria-labelledby="routing-heading" @cancel.prevent @pointerdown.capture="dismiss.pointerdown"
      @pointercancel="dismiss.pointercancel" @click="dismiss.click">
      <header><b id="routing-heading">{{ mode==='bind'?'绑定物料 · '+draft.name:mode==='view'?'工艺路线详情':draft.id?'编辑工艺路线':'新建工艺路线' }}</b>
        <ModalClose :disabled="writing" @close="close" /></header>
      <p v-if="error" role="alert">{{ error }}</p>
      <fieldset :disabled="busy">
        <div class="chain">
          <template v-for="(s,i) in draft.steps" :key="i">
            <span v-if="i">→</span>
            <b>{{ i<20?String.fromCharCode(9312+i):i+1 }} {{ s.stepName || '工序' }}（{{ s.execMode==='IN_HOUSE'?s.workshop || '待选车间':options.vendors.find(v=>v.id===s.vendorId)?.name || responsible(s) }}）</b>
          </template>
        </div>
        <form v-if="mode!=='view' && write" class="bar" @submit.prevent="lookupCode">
          <input v-model.trim="optionCode" maxlength="80" class="option-code" placeholder="分类 / 外协厂 / SOP 编码" aria-label="按编码查找选项">
          <button>按码补充选项</button><span role="status">{{ optionNotice }}</span>
        </form>
        <template v-if="mode==='bind' && write">
          <form class="bar" @submit.prevent="productBox?.submit()">
            <select v-model="unbinding" aria-label="绑定操作" @change="selected=[];dirty(false);products=[];filter()">
              <option :value="false" :disabled="draft.status==='DISABLED'">绑定 / 改绑</option><option :value="true">解绑</option>
            </select>
            <select v-model="category" aria-label="物料分类" @change="filter()"><option value="">全部分类</option>
              <option v-for="c in options.categories" :key="c.id" :value="c.id">{{ c.name }}（{{ c.code }}）</option></select>
            <AppSearchTagInput ref="productBox" v-model="productQuery" aria-label="搜索物料" placeholder="物料编码 / 名称" @query="filter()" /><button>查询</button>
          </form>
          <div class="picks">
            <label v-for="p in products.slice(0,30)" :key="p.productId">
              <input type="checkbox" :checked="selected.some(s=>s.productId===p.productId)"
                :disabled="!unbinding && p.routingId===draft.id" @change="toggle(p)">
              <span>{{ p.code }}　{{ p.name }}　{{ p.spec }}　{{ p.category }}</span><span>现用 · {{ p.routingName || '未绑定' }}</span>
            </label>
            <AppSearchEmpty v-if="!products.length && !busy" :terms="productQuery" @clear="productBox?.clear()">未找到符合条件的物料</AppSearchEmpty>
          </div>
          <p v-if="selected.length>500" role="alert">一次最多选择 500 个物料，请减少选择后再提交。</p>
          <footer class="bar">
            <button :disabled="productPage===1" @click="filter(productPage-1)">上一页</button>第 {{ productPage }} 页
            <button :disabled="products.length<=30" @click="filter(productPage+1)">下一页</button>
            <button class="primary-action right" :disabled="!selected.length || selected.length>500" @click="bind">{{ unbinding?'解绑':'绑定' }}已选 {{ selected.length }} 项</button>
          </footer>
        </template>
        <form v-else-if="mode==='edit' && write" @submit.prevent="save" @input="dirty()" @change="dirty()">
          <div class="bar">
            <label>编码<input v-model.trim="draft.code" required maxlength="80" placeholder="GY-001"></label>
            <label>名称<input v-model.trim="draft.name" required maxlength="160"></label>
            <select v-model="draft.isTemplate" aria-label="适用范围"><option :value="true">标准模板</option><option :value="false">单品专用</option></select>
            <select v-model="draft.status" aria-label="路线状态"><option value="ENABLED">已启用</option><option value="DISABLED">已停用</option></select>
          </div>
          <section v-for="(s,i) in draft.steps" :key="i" class="step">
            <div class="bar">
              <b>{{ s.seq }}</b><input v-model="s.stepName" required maxlength="120" placeholder="工序名称">
              <select v-model="s.execMode" aria-label="执行方式" @change="s.workshop='';s.workshopCode=undefined;s.vendorId=null;s.vendorName=''">
                <option value="IN_HOUSE">本厂自制</option><option value="OUTSOURCE">委外加工</option>
              </select>
              <ReferencePicker v-if="s.execMode==='IN_HOUSE'" :model-value="s.workshop" required kind="workshop" label="责任车间"
                :disabled="busy || !active" :search="workshops" @update:model-value="(name,code)=>selectWorkshop(s,name,code)" />
              <select v-else v-model="s.vendorId" aria-label="默认外协厂" @change="s.vendorName=''"><option :value="null">外协厂待定</option>
                <option v-for="v in options.vendors" :key="v.id" :value="v.id">{{ v.name }}（{{ v.code }}）</option></select>
              <AppButton size="xs" variant="link" type="button" class="right" :disabled="!i" @click="change(i,-1)">上移</AppButton>
              <AppButton size="xs" variant="link" type="button" :disabled="i===draft.steps.length-1" @click="change(i,1)">下移</AppButton>
              <AppButton size="xs" variant="link" tone="danger" type="button" :disabled="draft.steps.length===1" @click="change(i,0)">删除</AppButton>
            </div>
            <div class="bar">
              <label>下步去向<input v-model="s.nextDestination" required maxlength="200" placeholder="做完送哪里"></label>
              <label class="wide">工艺要点<input v-model="s.workInstruction" maxlength="500" placeholder="工艺要点 / 检验注意"></label>
              <select v-model="s.sopId" aria-label="焊接 SOP"><option :value="null">不关联焊接 SOP</option>
                <option v-for="v in options.sops" :key="v.id" :value="v.id">{{ v.name }}（{{ v.code }}）</option></select>
            </div>
          </section>
          <button type="button" :disabled="draft.steps.length>=100" @click="add">+ 新增工序</button>
          <label class="remark">备注<textarea v-model="draft.remark" maxlength="1000" rows="2" /></label>
          <footer class="bar"><span>已绑 {{ draft.boundCount }} 个物料，保存后同步生效</span>
            <button type="button" class="right" @click="close">取消</button><button class="primary-action">保存</button></footer>
        </form>
        <template v-else>
          <b>{{ draft.code }}　{{ draft.name }} · {{ draft.isTemplate?'标准模板':'单品专用' }} · <StatusBadge domain="master" :status="draft.status" /> · 绑定 {{ draft.boundCount }} 个物料</b>
          <section v-for="s in draft.steps" :key="s.seq" class="step">{{ s.seq }}　{{ s.stepName }} · {{ responsible(s) }} → {{ s.nextDestination }}　{{ s.workInstruction }}</section>
          <p>备注　{{ draft.remark || '无' }}</p>
        </template>
      </fieldset>
    </dialog>
  </section>
</template>

<style scoped>
.routing-desk { display:flex; flex-direction:column; gap:12px; height:100%; min-height:0; padding:16px; box-sizing:border-box; background:white; color:#213955; font-size:14px }
.grid { flex:1; min-height:0; overflow:auto }
.bar,.chain,.tools,.picks label { display:flex; align-items:center; flex-wrap:wrap; gap:8px }
.bar+.bar { margin-top:8px }
.option-code { width:250px }
fieldset > form.bar { margin-bottom:10px }
.bar label input { margin-left:6px }
.tools { gap:2px; flex-wrap:nowrap; justify-content:center }
.right { margin-left:auto }
button:not(.modal-close,.app-button),input,select,textarea { font:inherit; color:#213955; background:white; box-sizing:border-box; border:1px solid #65778d; border-radius:4px; min-height:32px; padding:4px 9px; max-width:100% }
input::placeholder { color:#52657c }
button { cursor:pointer }
button:not(.modal-close,.app-button):disabled { background:var(--uc-disabled-bg); color:var(--uc-disabled-text); border-color:var(--uc-disabled-border); cursor:not-allowed; }
button:not(.modal-close,.app-button):enabled:hover { border-color:var(--uc-primary); background:#eff6ff; color:var(--erp-color-primary-hover) }
button.primary-action:enabled { background:var(--uc-primary); color:white; border-color:var(--uc-primary) }
button.primary-action:enabled:hover { background:var(--erp-color-primary-hover); color:white }
[role=alert] { color:var(--uc-danger) }
dialog { position:fixed; inset:0; margin:auto; width:min(960px,94vw); max-height:90dvh; padding:0; border:1px solid #65778d; border-radius:8px; color:#213955; overflow:auto; overflow-wrap:anywhere }
dialog::backdrop { background:rgb(10 25 45 / 40%) }
header { position:sticky; top:0; z-index:1; background:white; padding:12px 48px 12px 16px; border-bottom:1px solid #bccbde }
fieldset { min-width:0; border:0; margin:0; padding:14px }
dialog [role=alert] { position:sticky; top:44px; background:white; margin:0; padding:8px 16px }
.chain { color:var(--erp-color-primary-hover); margin-bottom:12px }
.chain b { background:#eaf3ff; padding:6px 10px; border-radius:4px }
.step,.picks label { background:#f5f8fc; margin:10px 0; padding:10px; border-radius:5px }
.step select { max-width:220px }
.wide { display:flex; align-items:center; flex:1; min-width:min(240px,100%) }
.wide input { flex:1; min-width:0 }
.remark { display:block; margin:12px 0 }
textarea { display:block; width:100%; margin-top:4px; resize:both }
.picks { max-height:46vh; overflow:auto }
.picks label { justify-content:space-between; cursor:pointer }
.picks label span:first-of-type { flex:1 }
.picks input { min-height:0; width:18px; height:18px; accent-color:var(--uc-primary) }
</style>
