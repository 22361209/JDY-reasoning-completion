<script setup lang="ts">
import { PERMISSIONS } from "../../../shared/standards/permissions/permissionCatalog.generated.ts"
import StatusBadge from "../../../components/ui/StatusBadge.vue"
import AppSearchTagInput from "../../../components/ui/AppSearchTagInput.vue"
import AppSearchEmpty from "../../../components/ui/AppSearchEmpty.vue"
import { searchParams } from "../../../components/ui/searchTerms.ts"
import { computed, onMounted, onBeforeUnmount, ref, watch } from "vue"
import TableCore from "../../../components/table/TableCore.vue"
import SalesDialog from "./SalesDialog.vue"
import { col, useSales } from "./salesApi"

const searchBox = ref<InstanceType<typeof AppSearchTagInput>>()
const props=defineProps<{picker?:boolean, quick?:boolean, selected?:string}>()
const emit=defineEmits<{choose:[type:"CUSTOMER"|"PROSPECT",id:string,name:string], invalid:[id:string], busy:[value:boolean]}>()
const {can,busy,error,notice,api,run}=useSales()
watch(busy,value=>emit("busy",value),{flush:"sync"})
onBeforeUnmount(()=>emit("busy",false))
const manage=computed(()=>can(PERMISSIONS.SALES_PROSPECT_MANAGE))
const path="sales/prospects"
type Row={id:string,code:string,shortName:string,countryRegion:string,contactInfo?:string,ownerUserId?:string,status:"ACTIVE"|"DISABLED"|"PROMOTED",version:number}
const rows=ref<Row[]>([]), q=ref<string[]>([]),page=ref(1)
const owners=ref<{userId:string,displayName:string}[]>([])
const columns=computed(()=>[col("code","潜客编码",125),col("shortName","客户简称",195),col("countryRegion","国家 / 地区",128),
  ...(manage.value?[col("contactInfo","联系方式",180),col("owner","负责人",110)]:[]),col("state","状态",90),col("actions","操作",202)])
const dialog=ref<"快速建档"|"编辑潜在客户"|"一键转正为正式客户">()
const current=ref<Row>()
const edit=ref({shortName:"",countryRegion:"",contactInfo:"",ownerUserId:""})
let query:string[]=[]
async function load(n=1,term=query) {
  const result=await api<Row[]>(path+"?page="+n+"&"+searchParams(term))
  rows.value=manage.value?result:result.filter(r=>r.status==="ACTIVE")
  page.value=n
  query=term
}
function open(row?:Row, promote=false) {
  error.value=""
  current.value=row
  edit.value={shortName:row?.shortName || "",countryRegion:row?.countryRegion || "",contactInfo:row?.contactInfo || "",ownerUserId:row?.ownerUserId || ""}
  dialog.value=promote?"一键转正为正式客户":row?"编辑潜在客户":"快速建档"
}
onMounted(()=>run(async()=>{
  await load()
  if (manage.value) {
    for (let i=1;i<=200;i++) {
      const users=await api<typeof owners.value>("collaboration/recipients?size=100&page="+i)
      owners.value.push(...users)
      if (users.length<100) break
    }
    if (props.quick) open()
  }
}))
async function save() {
  if (!manage.value) return
  const row=current.value
  if (dialog.value==="一键转正为正式客户" && row) {
    const result=await api<{customerId:string}>(path+"/"+row.id+"/promote",{expectedVersion:row.version})
    notice.value=row.shortName+" 已转正，历史询价已关联"
    dialog.value=undefined
    if (props.picker) return emit("choose","CUSTOMER",result.customerId,row.shortName)
  } else {
    const {shortName,countryRegion,contactInfo,ownerUserId}=edit.value
    if (!shortName || !countryRegion || !contactInfo) throw new Error("请填写客户简称、国家或地区和联系方式")
    const result=await api<{id:string}>(path+(row?"/"+row.id:""),{
      shortName,countryRegion,contactInfo,ownerUserId:ownerUserId||undefined,expectedVersion:row?.version
    },row?"PUT":"POST")
    notice.value=shortName+" 已保存"
    dialog.value=undefined
    if (props.picker && (!row || row.id===props.selected)) return emit("choose","PROSPECT",row?.id || result.id,shortName)
  }
  q.value=[]
  await load(1,[])
}
async function toggle(row:Row) {
  await api(path+"/"+row.id+"/status",{expectedVersion:row.version,enabled:row.status==="DISABLED"})
  if (row.status==="ACTIVE") emit("invalid",row.id)
  await load(page.value)
}
</script>
<template>
  <section class="sales-pane" aria-label="潜在客户池">
    <form class="uc-bar sales-filters" @submit.prevent="searchBox?.submit()">
      <button v-if="manage" type="button" class="uc-btn" data-kind="create" :disabled="busy" @click="open()">＋ 快速建档</button>
      <AppSearchTagInput ref="searchBox" v-model="q" placeholder="编码 / 简称 / 地区" aria-label="搜索潜客" :disabled="busy" @query="run(()=>load(1,q))" />
      <button class="uc-btn" :disabled="busy">查询</button>
      <span v-if="notice" class="ok" role="status">{{ notice }}</span>
      <span v-if="error&&!dialog" role="alert">{{ error }}</span>
      <AppSearchEmpty v-else-if="!rows.length&&!busy" :terms="q" @clear="searchBox?.clear()">暂无潜在客户</AppSearchEmpty>
      <span class="uc-pager"><button type="button" :disabled="busy||page<=1" @click="run(()=>load(page-1))">上一页</button>
        第 {{ page }} 页<button type="button" :disabled="busy||rows.length<100" @click="run(()=>load(page+1))">下一页</button></span>
    </form>
    <TableCore fill-width test-id="prospect-pool" :layout-key="'sales-prospects-'+manage+!!picker" :columns="columns" :rows="rows" :row-key="r=>r.id">
      <template #cell="{row,column:{key}}">
        <span v-if="key==='actions'">
          <AppButton size="xs" variant="link" v-if="picker && row.status==='ACTIVE'" :disabled="busy" @click="emit('choose','PROSPECT',row.id,row.shortName)">选择</AppButton>
          <template v-if="manage && row.status!=='PROMOTED'">
            <AppButton size="xs" variant="link" :disabled="busy" @click="open(row)">编辑</AppButton>
            <AppButton size="xs" variant="link" :disabled="busy" @click="run(()=>toggle(row))">{{ row.status==='ACTIVE'?'停用':'启用' }}</AppButton>
            <AppButton size="xs" variant="link" v-if="row.status==='ACTIVE'" :disabled="busy" @click="open(row,true)">一键转正</AppButton>
          </template>
        </span>
        <StatusBadge v-else-if="key==='state'" domain="master" appearance="text" :status="row.status" />
        <span v-else-if="key==='owner'">{{ owners.find(u=>u.userId===row.ownerUserId)?.displayName || '—' }}</span>
        <span v-else>{{ row[key] }}</span>
      </template>
    </TableCore>
    <SalesDialog v-if="dialog && manage" :title="dialog" :busy="busy" :error="error" @close="dialog=undefined;error=''">
      <template v-if="dialog==='一键转正为正式客户'">
        <strong>{{ current?.shortName }} · {{ current?.countryRegion }}</strong>
        <p>将创建正式客户并关联此潜客的全部历史询价。转正后，原潜客资料将锁定。</p>
        <small>如已有同名正式客户，请先核对客户资料。</small>
      </template>
      <form v-else class="sales-form" @submit.prevent="run(save)">
        <label>客户简称<input autofocus v-model.trim="edit.shortName" maxlength="120" placeholder="必填"></label>
        <label>国家 / 地区<input v-model.trim="edit.countryRegion" maxlength="160" placeholder="必填"></label>
        <label>联系方式<input v-model.trim="edit.contactInfo" maxlength="120" placeholder="联系人、电话或邮箱"></label>
        <label>负责人<select v-model="edit.ownerUserId"><option value="">当前用户</option>
          <option v-for="u in owners" :key="u.userId" :value="u.userId">{{ u.displayName }}</option></select></label>
      </form>
      <template #actions>
        <button class="uc-btn" :disabled="busy" @click="dialog=undefined;error=''">取消</button>
        <button class="uc-btn" data-kind="primary" :disabled="busy" @click="run(save)">{{ dialog==='一键转正为正式客户'?'确认转正':'保存' }}</button>
      </template>
    </SalesDialog>
  </section>
</template>
