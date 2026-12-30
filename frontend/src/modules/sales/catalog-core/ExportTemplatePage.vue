<script setup lang="ts">
import AppNoPermission from "../../../components/ui/AppNoPermission.vue"
import { usePermission } from "../../../shared/standards/permissions/usePermission"
import { PERMISSIONS } from "../../../shared/standards/permissions/permissionCatalog.generated.ts"
import StatusBadge from "../../../components/ui/StatusBadge.vue"
import ActionBar from "../../../components/ActionBar.vue"
import { defineAction } from "../../../components/actions/actionRegistry"
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue"
import TableCore from "../../../components/table/TableCore.vue"
import { col, useSales, writeRequest, englishText } from "./salesApi"
import FeedbackToast from "../../../components/FeedbackToast.vue"
import SalesDialog from "./SalesDialog.vue"

const pageAllowed = usePermission().can(PERMISSIONS.SYSTEM_PRINT_TEMPLATE_MANAGE)
defineProps<{active:boolean}>()
const emit=defineEmits<{dirty:[value:boolean],writing:[value:boolean]}>()
const logoInput=ref<HTMLInputElement>()
const logoName=ref("")
const titles={bld:"物料编码",photo:"产品图",brand:"品牌",name:"物料名称",models:"适用车型",oe1:"OE 号",oe2:"品牌号",
  spec:"规格型号",state:"产品状态",price:"含税目录价",packQty:"装箱数",net:"净重",gross:"毛重",box:"外箱",bag:"内袋",volume:"体积"}
type Key=keyof typeof titles
type Template={id?:string,version?:number,name:string,language:"zh"|"en",heading:string,contact:string,logo:string,
  primary:boolean,enabled:boolean,includePrice:boolean,includePackaging:boolean,columns:Key[]}
const keys=Object.keys(titles) as Key[]
const pack=keys.slice(keys.indexOf("packQty"))
const {api,run,busy,notice,error}=useSales()
const path="sales/catalog/templates/manage"
type Summary=Omit<Template,"contact"|"columns"|"logo">
const rows=ref<Summary[]>([])
const request=writeRequest()
const page=ref(1), size=20, more=ref(false)
const heading={zh:"BLD   |   产品目录",en:"BLD   |   PRODUCT CATALOG"}
const columns=[col("name","模板名称",180),col("language","目录语言",90),col("heading","公司抬头",210),
  col("includePrice","目录价",86),col("includePackaging","装箱包装",92),
  {...col("status","状态",104),minWidth:88},col("actions","操作",174,"center")]
const draft=ref<Template>()
const order=ref<Key[]>([])
function allowed(value:Template,key:Key) {
  return key==="price"?value.includePrice:!pack.includes(key)||value.includePackaging
}
const selected=computed(()=>order.value.filter(key=>draft.value && allowed(draft.value,key) && draft.value.columns.includes(key)))
const initial=ref("")
const savedDefault=ref(false)
const snapshot=()=>JSON.stringify([draft.value,order.value])
watch(()=>!!draft.value && snapshot()!==initial.value,dirty=>emit("dirty",dirty),{flush:"sync"})
async function load(n=page.value) {
  if (!pageAllowed.value) return
  const items=await api<Summary[]>(path+"?size="+size+"&page="+n)
  if (!items.length && n>1) { more.value=false; return }
  page.value=n
  rows.value=items
  more.value=items.length===size
}
async function detail(row:Summary) {
  const value=await api<Template>(path+"/"+row.id)
  if (value.version!==row.version) throw Error("模板已变化，请刷新后重试")
  return value
}
function changeLanguage() {
  const value=draft.value!
  if (Object.values(heading).includes(value.heading)) value.heading=heading[value.language]
  if (value.language==="en") {
    value.heading=englishText(value.heading)||heading.en
    value.contact=englishText(value.contact)
  }
}
onMounted(()=>run(load))
onBeforeUnmount(()=>{
  emit("dirty",false)
  emit("writing",false)
})
function edit(source?:Template,copy=false) {
  error.value=notice.value=""
  const value:Template=source?{...source,columns:[...source.columns]}:{
    name:"",heading:heading.zh,contact:"",logo:"",language:"zh",primary:false,enabled:true,
    includePrice:false,includePackaging:false,columns:keys.slice(0,7)
  }
  if (copy) Object.assign(value,{id:undefined,version:undefined,name:value.name+" 副本",primary:false,enabled:true})
  savedDefault.value=!!value.id && value.primary
  logoName.value=value.logo?"当前 Logo":"未上传"
  value.columns=value.columns.filter(key=>allowed(value,key))
  order.value=[...value.columns,...keys.filter(k=>!value.columns.includes(k))]
  initial.value=JSON.stringify([value,order.value])
  draft.value=value
}
function move(i:number,offset:number) {
  const next=order.value.slice()
  next.splice(i+offset,0,...next.splice(i,1))
  order.value=next
}
function toggle(key:"includePrice"|"includePackaging") {
  const value=draft.value!
  const group=key==="includePrice"?["price" as Key]:pack
  if (!value[key]) value.columns=value.columns.filter(k=>!group.includes(k))
  else if (!group.some(k=>value.columns.includes(k))) value.columns.push(...group)
}
function upload(event:Event) {
  const file=(event.target as HTMLInputElement).files?.[0]
  const current=draft.value
  if (!file || !current) return
  if (logoInput.value) logoInput.value.value=""
  if (!["image/png","image/jpeg"].includes(file.type)||file.size>250*1024) { error.value="请选用 250 KB 以内的 PNG 或 JPEG"; return }
  void run(()=>new Promise<void>((resolve,reject)=>{
    const reader=new FileReader()
    reader.onload=()=>{current.logo=String(reader.result);logoName.value=file.name;resolve()}
    reader.onerror=()=>reject(Error("Logo 读取失败"))
    reader.readAsDataURL(file)
  }))
}
async function persist(value:Template) {
  if (!pageAllowed.value) return
  if (value.language==="en" && (!englishText(value.heading) || value.contact!==englishText(value.contact)))
    throw Error("英文模板的抬头和联系方式请使用英文")
  emit("writing",true)
  try { await api(path,request.body(value)) }
  finally { emit("writing",false) }
  request.done()
  draft.value=undefined
  notice.value="模板已保存"
  await load()
}
function save() {
  if (!draft.value) return
  const value={...draft.value,columns:selected.value}
  void run(()=>persist(value))
}
</script>

<template>
  <AppNoPermission v-if="!pageAllowed" :code="PERMISSIONS.SYSTEM_PRINT_TEMPLATE_MANAGE" />
  <template v-else>
  <section class="sales-pane templates">
    <header class="uc-bar"><strong>导出模板管理</strong><span>产品目录</span>
      <ActionBar desk :actions="[
        defineAction('create', { label: '+ 新建模板', enabled: !busy, run: () => edit() }),
        defineAction('refresh', { enabled: !busy, run: () => run(load) })
      ]" />
    </header>
    <FeedbackToast v-if="!draft" :message="error||notice" />
    <TableCore :columns="columns" :rows="rows" :row-key="row=>row.id" test-id="export-templates" layout-key="catalog-templates">
      <template #cell="{row,column:{key}}">
        <template v-if="key==='language'">{{ row.language==='zh'?'中文':'英文' }}</template>
        <StatusBadge v-else-if="key==='status'" appearance="text" domain="master" :status="row.primary ? 'DEFAULT' : row.enabled ? 'ENABLED' : 'DISABLED'" />
        <template v-else-if="key==='includePrice'||key==='includePackaging'">{{ row[key]?'包含':'不含' }}</template>
        <div v-else-if="key==='actions'">
          <AppButton size="xs" variant="link" :disabled="busy" @click="run(async()=>edit(await detail(row)))">编辑</AppButton>
          <AppButton size="xs" variant="link" :disabled="busy" @click="run(async()=>edit(await detail(row),true))">复制</AppButton>
          <AppButton size="xs" variant="link" v-if="!row.primary && row.enabled" :disabled="busy" @click="run(async()=>persist({...await detail(row),primary:true}))">设为默认</AppButton>
          <AppButton size="xs" variant="link" v-if="!row.primary" :disabled="busy" @click="run(async()=>persist({...await detail(row),enabled:!row.enabled}))">{{ row.enabled?'停用':'启用' }}</AppButton>
        </div>
        <template v-else>{{ row[key] }}</template>
      </template>
    </TableCore>
    <footer class="uc-bar">
      <button class="uc-btn" :disabled="busy || page===1" @click="run(()=>load(page-1))">上一页</button>
      <span>第 {{page}} 页</span>
      <button class="uc-btn" :disabled="busy || !more" @click="run(()=>load(page+1))">下一页</button>
    </footer>
    <SalesDialog v-if="draft && active" :dirty="snapshot() !== initial" :title="draft.id?'编辑导出模板':'新建导出模板'" :error="error" :busy="busy" wide @close="draft=undefined;error=''">
      <fieldset class="sales-form editor export-layout" :disabled="busy">
        <label>模板名称<input v-model.trim="draft.name" maxlength="80"></label>
        <label>目录语言<select v-model="draft.language" @change="changeLanguage" :disabled="savedDefault"><option value="zh">中文</option><option value="en">英文</option></select></label>
        <label class="span">公司抬头<input v-model.trim="draft.heading" maxlength="160"></label>
        <label class="span">底部联系方式<input v-model.trim="draft.contact" maxlength="240"></label>
        <div class="span logo">
          <input ref="logoInput" hidden type="file" accept="image/png,image/jpeg" @change="upload">
          <button type="button" class="uc-btn" @click="logoInput?.click()">上传 Logo</button>
          <span>{{ logoName }}</span>
          <img v-if="draft.logo" :src="draft.logo" alt="Logo">
          <AppButton size="xs" variant="link" tone="danger" type="button" v-if="draft.logo" @click="draft.logo='';logoName='未上传'">移除</AppButton>
        </div>
        <div class="span uc-bar">
          <label><input type="checkbox" v-model="draft.includePrice" @change="toggle('includePrice')">包含目录价</label>
          <label><input type="checkbox" v-model="draft.includePackaging" @change="toggle('includePackaging')">包含装箱包装</label>
          <label><input type="checkbox" v-model="draft.primary" :disabled="!draft.enabled||savedDefault">设为该语言默认</label>
        </div>
        <strong class="span">导出列与顺序</strong>
        <div v-for="(key,index) in order" :key="key" class="column">
          <span class="sequence">{{ index+1 }}</span>
          <label><input type="checkbox" v-model="draft.columns" :value="key"
            :disabled="!allowed(draft,key)">{{ titles[key] }}</label>
          <AppButton size="xs" variant="link" :disabled="!index" @click="move(index,-1)">上移</AppButton>
          <AppButton size="xs" variant="link" :disabled="index===order.length-1" @click="move(index,1)">下移</AppButton>
        </div>
      </fieldset>
      <template #actions>
        <button class="uc-btn" :disabled="busy" @click="draft=undefined;error=''">取消</button>
        <button class="uc-btn" data-kind="primary" :disabled="busy||!draft.name||!draft.heading||!selected.length" @click="save">保存</button>
      </template>
    </SalesDialog>
  </section>
  </template>
</template>

<style scoped>
:global(dialog.sales-dialog.wide[open]:has(.export-layout)) {
  box-sizing:border-box; inset:0; margin:auto; width:min(830px,94vw,calc(100vw - 2 * var(--collab-width,0px) - 24px));
  max-height:94dvh; display:flex; flex-direction:column; overflow:hidden
}
:global(dialog.sales-dialog:has(.export-layout) > .sales-body) {overflow:auto; min-height:0}
.templates :deep(.col--align-center) {text-align:center}
.logo {display:flex;align-items:center;gap:10px}
.logo span {overflow-wrap:anywhere}
.logo .uc-btn {background:white;border:1px solid #79899d;flex:none}
.sales-dialog .editor :is(input:not([type=checkbox]),select) {border-color:#79899d}
.column {display:flex;align-items:center;gap:14px;flex-wrap:wrap;border-bottom:1px solid var(--uc-border);padding:3px 0}
.column label {flex:1;overflow-wrap:anywhere}
.sales-dialog .editor {border:0;padding:0;margin:0;min-width:0;gap:6px 28px}
.sequence {min-width:20px;color:#425a77;font-variant-numeric:tabular-nums;text-align:right}
.editor :disabled {color:#495e74;opacity:1;-webkit-text-fill-color:#495e74}
.editor img {width:54px;height:36px;object-fit:contain}
</style>