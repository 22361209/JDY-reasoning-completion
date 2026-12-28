<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue"
import TableCore from "../../../components/table/TableCore.vue"
import ModalClose from "../../../components/ui/ModalClose.vue"
import { dialogDismiss, showLayer } from "../../workspace/overlayStack"
import { routingAccess } from "./routingApi"
import { resequence, responsible, type Product, type RouteRow, type Step } from "./routingModel"

const props=defineProps<{active:boolean;target?:{id?:string;code:string}}>()
const emit=defineEmits<{dirty:[value:boolean];consumed:[]}>()
const {write,scope,request}=routingAccess()
type Choice={id:string;name:string}
type Detail=RouteRow & {steps:Step[]}
const options=ref<{categories:Choice[];vendors:Choice[];sops:Choice[];workshops:{code:string;name:string}[]}>({categories:[],vendors:[],sops:[],workshops:[]})
const keyword=ref(""),status=ref(""),page=ref(1),routes=ref<RouteRow[]>([])
const productQuery=ref(""),category=ref(""),productPage=ref(1),products=ref<Product[]>([])
const origin=ref("")
const selected=ref<Product[]>([]),unbinding=ref(false)
const dialog=ref<HTMLDialogElement>(),mode=ref<"view"|"edit"|"bind">("view")
const busy=ref(false),error=ref(""),changed=ref(false)
const columns=Object.entries({code:"路线编码",name:"路线名称",kind:"适用范围",state:"状态",boundCount:"绑定物料",remark:"备注",tools:"操作"})
  .map(([key,title])=>({key,title,width:key==="tools"?300:key==="name"?200:130,visible:true,filterable:false}))
const list=computed(()=>routes.value.slice(0,30).map(row=>({...row,kind:row.isTemplate?"标准模板":"单品专用",state:row.status==="ENABLED"?"启用":"停用"})))
const step=():Step=>({seq:10,stepName:"",execMode:"IN_HOUSE",workshop:"",vendorId:null,nextDestination:"",workInstruction:"",sopId:null})
const blank=():Detail=>({id:"",code:"",name:"",isTemplate:true,status:"ENABLED",version:0,boundCount:0,remark:"",steps:[step()]})
const draft=ref(blank())
let controller=new AbortController()
let release:(()=>void)|undefined
function dirty(value=true) { changed.value=value; emit("dirty",value) }
function reset() {
  if (release && props.target) emit("consumed")
  release?.()
  release=undefined
  draft.value=blank()
  selected.value=[]
  products.value=[]
  dirty(false)
  error.value=""
}
function close() {
  if (!busy.value && (!changed.value || window.confirm("放弃本次修改？"))) reset()
}
const dismiss=dialogDismiss(close,()=>busy.value)
function dispose() {
  controller.abort()
  busy.value=false
  reset()
}
onBeforeUnmount(dispose)
async function run(action:(signal:AbortSignal)=>Promise<void>) {
  if (busy.value) return
  const signal=controller.signal
  busy.value=true
  error.value=""
  try { await action(signal) }
  catch(e) { if(!signal.aborted) error.value=e instanceof Error?e.message:"操作失败，请刷新核对" }
  finally { if(!signal.aborted) busy.value=false }
}
async function load(signal:AbortSignal,n=page.value) {
  const params=new URLSearchParams({q:keyword.value,status:status.value,page:String(n)})
  routes.value=await request<RouteRow[]>("?"+params,signal)
  page.value=n
}
function search(n=1) { void run(signal=>load(signal,n)) }
async function open(action:typeof mode.value|"copy",id?:string,code="") {
  await run(async signal=>{
    if (!props.active || (action!=="view" && !write.value)) return
    const data=id?await request<Detail>("/"+id,signal):blank()
    if (action!=="view") options.value=await request<typeof options.value>("/options",signal)
    draft.value=action==="copy"?{...data,id:"",code:"",version:0,boundCount:0}:data
    mode.value=action==="copy"?"edit":action
    if (action==="bind") {
      category.value=""
      productQuery.value=code || origin.value
      selected.value=[]
      unbinding.value=data.status==="DISABLED"
      await lookup(signal,1)
    }
    await nextTick()
    signal.throwIfAborted()
    if (props.active) release=showLayer(dialog.value!,close)
  })
}
watch([()=>props.active,scope,()=>props.target],async ([active],prior)=>{
  if (prior && prior[1]!==scope.value) {
    dispose()
    controller=new AbortController()
    routes.value=[]
    origin.value=""
  }
  if(!active || release || busy.value) return
  const target=props.target
  if (target) origin.value=target.code
  await run(signal=>load(signal))
  if (target?.id && props.active && target===props.target && !error.value) await open("view",target.id)
  if (target===props.target && target && !release) emit("consumed")
},{immediate:true})

const workshopName=(value:string)=>options.value.workshops.find(w=>w.code===value)?.name || value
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
  if (!write.value) return
  void run(async signal=>{
    const d=draft.value
    const steps=d.steps.map(({seq,stepName,execMode,workshop,vendorId,nextDestination,workInstruction,sopId})=>
      ({seq,stepName,execMode,workshop:workshopName(workshop),vendorId,nextDestination,workInstruction,sopId}))
    await request(d.id?"/"+d.id:"",signal,d.id?"PUT":"POST",{
      code:d.code,name:d.name,isTemplate:d.isTemplate,status:d.status,version:d.version,remark:d.remark,steps
    })
    reset()
    await load(signal,d.id?page.value:1)
  })
}
function toggleStatus(row:RouteRow) {
  const status=row.status==="ENABLED"?"DISABLED":"ENABLED"
  if(!write.value || !window.confirm((status==="ENABLED"?"启用":"停用")+"「"+row.name+"」？关联物料 "+row.boundCount+" 个。")) return
  void run(async signal=>{
    await request("/"+row.id+"/status",signal,"PUT",{status,version:row.version})
    await load(signal)
  })
}
function remove(row:RouteRow) {
  if (row.boundCount) {error.value="已有绑定物料，请先解绑再删除";return}
  if (!write.value || !window.confirm("确定删除工艺路线「"+row.name+"」？")) return
  void run(async signal=>{
    await request("/"+row.id+"?version="+row.version,signal,"DELETE")
    await load(signal,1)
  })
}
async function lookup(signal:AbortSignal,n:number) {
  const p=new URLSearchParams({q:productQuery.value,page:String(n)})
  if (category.value) p.set("category",category.value)
  if (unbinding.value) p.set("bound",draft.value.id)
  products.value=await request<Product[]>("/products?"+p,signal)
  productPage.value=n
}
function filter(n=1) { void run(signal=>lookup(signal,n)) }
function toggle(p:Product) {
  const i=selected.value.findIndex(s=>s.productId===p.productId)
  if (i>=0) selected.value.splice(i,1)
  else selected.value.push(p)
  dirty(!!selected.value.length)
}
function bind() {
  const d=draft.value
  if (!write.value || !selected.value.length || selected.value.length>500) return
  if (!unbinding.value && selected.value.some(p=>p.routingId) && !window.confirm("选中物料已有其他路线，确认改绑到「"+d.name+"」？")) return
  void run(async signal=>{
    const items=selected.value.map(({productId,routingId,routingVersion})=>({productId,routingId,routingVersion}))
    await request("/"+d.id+"/bindings",signal,"PUT",{version:d.version,unbind:unbinding.value,products:items})
    reset()
    await load(signal)
  })
}
</script>

<template>
  <section class="routing-desk">
    <form class="bar" @submit.prevent="search()">
      <input v-model="keyword" maxlength="200" placeholder="路线编码 / 名称" aria-label="搜索路线">
      <select v-model="status" aria-label="路线状态" @change="search()">
        <option value="">全部状态</option><option value="ENABLED">启用</option><option value="DISABLED">停用</option>
      </select>
      <button :disabled="busy">查询</button>
      <button v-if="write" type="button" class="primary-action right" :disabled="busy" @click="open('edit')">+ 新建工艺路线</button>
    </form>
    <div v-if="origin" class="bar">当前物料 · {{ origin }}　选择路线后可在绑定物料中查看
      <button class="link" @click="origin=''">清除</button></div>
    <p v-if="error && !dialog?.open" role="alert">{{ error }}</p>
    <div class="grid">
      <TableCore test-id="production-routing" :columns="columns" :rows="list" :row-key="row=>row.id" fill-column="name">
        <template #cell="{row,column}">
          <button v-if="column.key==='code'" class="link" @click="open('view',row.id)">{{ row.code }}</button>
          <div v-else-if="column.key==='tools'" class="tools">
            <button class="link" @click="open('view',row.id)">查看</button>
            <template v-if="write">
              <button class="link" @click="open('edit',row.id)">编辑</button>
              <button class="link" @click="open('copy',row.id)">复制</button>
              <button class="link" @click="open('bind',row.id)">绑定物料</button>
              <button class="link" @click="toggleStatus(row)">{{ row.status==='ENABLED'?'停用':'启用' }}</button>
              <button class="link danger" @click="remove(row)">删除</button>
            </template>
          </div>
          <template v-else>{{ row[column.key] }}</template>
        </template>
      </TableCore>
    </div>
    <footer class="bar"><span>第 {{ page }} 页</span><button :disabled="page===1 || busy" @click="search(page-1)">上一页</button>
      <button :disabled="routes.length<=30 || busy" @click="search(page+1)">下一页</button></footer>
    <dialog ref="dialog" aria-labelledby="routing-heading" @cancel.prevent @pointerdown.capture="dismiss.pointerdown"
      @pointercancel="dismiss.pointercancel" @click="dismiss.click">
      <header><b id="routing-heading">{{ mode==='bind'?'绑定物料 · '+draft.name:mode==='view'?'工艺路线详情':draft.id?'编辑工艺路线':'新建工艺路线' }}</b>
        <ModalClose :disabled="busy" @close="close" /></header>
      <p v-if="error" role="alert">{{ error }}</p>
      <fieldset :disabled="busy">
        <div class="chain">
          <template v-for="(s,i) in draft.steps" :key="i">
            <span v-if="i">→</span>
            <b>{{ i<20?String.fromCharCode(9312+i):i+1 }} {{ s.stepName || '工序' }}（{{ s.execMode==='IN_HOUSE'?s.workshop || '待选车间':options.vendors.find(v=>v.id===s.vendorId)?.name || responsible(s) }}）</b>
          </template>
        </div>
        <template v-if="mode==='bind' && write">
          <form class="bar" @submit.prevent="filter()">
            <select v-model="unbinding" aria-label="绑定操作" @change="selected=[];dirty(false);products=[];filter()">
              <option :value="false" :disabled="draft.status==='DISABLED'">绑定 / 改绑</option><option :value="true">解绑</option>
            </select>
            <select v-model="category" aria-label="物料类别" @change="filter()"><option value="">全部类别</option>
              <option v-for="c in options.categories" :key="c.id" :value="c.id">{{ c.name }}</option></select>
            <input v-model="productQuery" placeholder="物料编码 / 名称" maxlength="200"><button>查询</button>
          </form>
          <div class="picks">
            <label v-for="p in products.slice(0,30)" :key="p.productId">
              <input type="checkbox" :checked="selected.some(s=>s.productId===p.productId)"
                :disabled="!unbinding && p.routingId===draft.id" @change="toggle(p)">
              <span>{{ p.code }}　{{ p.name }}　{{ p.spec }}　{{ p.category }}</span><span>现用 · {{ p.routingName || '未绑定' }}</span>
            </label>
            <p v-if="!products.length">未找到符合条件的物料</p>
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
            <select v-model="draft.status" aria-label="路线状态"><option value="ENABLED">启用</option><option value="DISABLED">停用</option></select>
          </div>
          <datalist id="routing-workshops">
            <option v-for="w in options.workshops" :key="w.code" :value="w.name">{{ w.name }}（{{ w.code }}）</option>
          </datalist>
          <section v-for="(s,i) in draft.steps" :key="i" class="step">
            <div class="bar">
              <b>{{ s.seq }}</b><input v-model="s.stepName" required maxlength="120" placeholder="工序名称">
              <select v-model="s.execMode" aria-label="执行方式" @change="s.workshop='';s.vendorId=null;s.vendorName=''">
                <option value="IN_HOUSE">本厂自制</option><option value="OUTSOURCE">委外加工</option>
              </select>
              <input v-if="s.execMode==='IN_HOUSE'" v-model="s.workshop" list="routing-workshops" required maxlength="120" placeholder="责任车间">
              <select v-else v-model="s.vendorId" aria-label="默认外协厂" @change="s.vendorName=''"><option :value="null">外协厂待定</option>
                <option v-for="v in options.vendors" :key="v.id" :value="v.id">{{ v.name }}</option></select>
              <button type="button" class="right" :disabled="!i" @click="change(i,-1)">上移</button>
              <button type="button" :disabled="i===draft.steps.length-1" @click="change(i,1)">下移</button>
              <button type="button" :disabled="draft.steps.length===1" @click="change(i,0)">删除</button>
            </div>
            <div class="bar">
              <input v-model="s.nextDestination" required maxlength="200" placeholder="做完送哪里">
              <input v-model="s.workInstruction" class="wide" maxlength="500" placeholder="工艺要点 / 检验注意">
              <select v-model="s.sopId" aria-label="焊接 SOP"><option :value="null">不关联焊接 SOP</option>
                <option v-for="v in options.sops" :key="v.id" :value="v.id">{{ v.name }}</option></select>
            </div>
          </section>
          <button type="button" :disabled="draft.steps.length>=100" @click="add">+ 新增工序</button>
          <label class="remark">备注<textarea v-model="draft.remark" maxlength="1000" rows="2" /></label>
          <footer class="bar"><span>已绑 {{ draft.boundCount }} 个物料，保存后同步生效</span>
            <button type="button" class="right" @click="close">取消</button><button class="primary-action">保存</button></footer>
        </form>
        <template v-else>
          <b>{{ draft.code }}　{{ draft.name }} · {{ draft.isTemplate?'标准模板':'单品专用' }} · {{ draft.status==='ENABLED'?'启用':'停用' }} · 绑定 {{ draft.boundCount }} 个物料</b>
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
.right { margin-left:auto }
button:not(.modal-close),input,select,textarea { font:inherit; color:#213955; background:white; box-sizing:border-box; border:1px solid #65778d; border-radius:4px; min-height:32px; padding:4px 9px; max-width:100% }
input::placeholder { color:#52657c }
button { cursor:pointer }
button:not(.modal-close):disabled { background:#edf1f5; color:#475569; cursor:default }
button:not(.modal-close):enabled:hover { border-color:#1556b3; background:#eff6ff; color:#104796 }
button.primary-action:enabled { background:#1556b3; color:white; border-color:#1556b3 }
button.primary-action:enabled:hover { background:#104796; color:white }
button.link { min-height:26px; padding:2px; border:0; color:#104796; background:transparent }
button.danger,[role=alert] { color:#9c1731 }
dialog { position:fixed; inset:0; margin:auto; width:min(960px,94vw); max-height:90dvh; padding:0; border:1px solid #65778d; border-radius:8px; color:#213955; overflow:auto; overflow-wrap:anywhere }
dialog::backdrop { background:rgb(10 25 45 / 40%) }
header { position:sticky; top:0; z-index:1; background:white; padding:12px 48px 12px 16px; border-bottom:1px solid #bccbde }
fieldset { min-width:0; border:0; margin:0; padding:14px }
dialog [role=alert] { position:sticky; top:44px; background:white; margin:0; padding:8px 16px }
.chain { color:#104796; margin-bottom:12px }
.chain b { background:#eaf3ff; padding:6px 10px; border-radius:4px }
.step,.picks label { background:#f5f8fc; margin:10px 0; padding:10px; border-radius:5px }
.step select { max-width:220px }
.wide { flex:1 }
.remark { display:block; margin:12px 0 }
textarea { display:block; width:100%; margin-top:4px; resize:both }
.picks { max-height:46vh; overflow:auto }
.picks label { justify-content:space-between; cursor:pointer }
.picks label span:first-of-type { flex:1 }
.picks input { min-height:0; width:18px; height:18px; accent-color:#1556b3 }
</style>
