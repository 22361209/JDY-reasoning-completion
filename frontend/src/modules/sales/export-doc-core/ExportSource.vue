<script setup lang="ts">
import AppSearchTagInput from "../../../components/ui/AppSearchTagInput.vue"
import AppSearchEmpty from "../../../components/ui/AppSearchEmpty.vue"
import { computed, ref, watch } from "vue"
import TableCore from "../../../components/table/TableCore.vue"
import ExportDialog from "./ExportDialog.vue"
import { paymentConflict, type Consignee, type Options, type Origin, type Payment } from "./exportDocApi"

const searchBox = ref<InstanceType<typeof AppSearchTagInput>>()
const props = defineProps<{
  active:boolean; reading:boolean; writing:boolean; error:string; options:Options
  save:(form:Consignee) => Promise<Consignee|undefined>
}>()
const emit = defineEmits<{
  cancel:[]; clear:[]; search:[query:string[]]; create:[lines:Origin[], branch:Consignee, bank:Payment]
}>()
const busy = computed(() => props.reading || props.writing)
const fields = { code:"分店编码", name:"客户英文抬头", address:"收货地址", consignee:"收货人", notify:"通知方", origin:"起运港", destination:"目的港" }
const bankFields = { title:"卖方英文抬头", name:"开户银行", number:"银行账号", swift:"SWIFT" }
const columns = [
  {key:"selection",title:"选择",width:46}, {key:"orderNo",title:"订单编号",width:114},
  {key:"customerTitle",title:"客户名称",width:107}, {key:"code",title:"物料编码",width:98},
  {key:"name",title:"物料名称",width:98}, {key:"qty",title:"可出运数量",width:110, valueType: "quantity" as const },
  {key:"owner",title:"收款主体",width:104}
]
const pool = computed(() => props.options.lines.map(row => ({
  ...row, owner:!row.bank ? "未绑定" : row.bank.owner==="AGENT" ? "代理公司" : "自有美金账户"
})))
const poolHost = ref<HTMLElement>()
const selected = ref<Origin[]>([])
const total = computed(() => selected.value.reduce((n,l) => n + l.qty,0))
const documents = computed(() => new Set(selected.value.map(l => l.orderId)).size)
const query = ref<string[]>([])
const bank = ref<Payment>({ owner:"SELF_USD", title:"", name:"", number:"", swift:"" })
const bound = computed(() => selected.value.find(l => l.bank)?.bank)
const current = computed(() => bound.value || bank.value)
const complete = computed(() => Object.values(current.value).every(value => value.trim().length > 0))
const conflict = computed(() => paymentConflict(selected.value))
const customer = computed(() => selected.value[0]?.customer)
const branches = computed(() => props.options.branches.filter(b => b.customer === customer.value))
const branchId = ref("")
const branch = computed(() => branches.value.find(b => b.id === branchId.value))
watch(customer, () => { branchId.value = branches.value[0]?.id ?? "" })
const editing = ref<Consignee>()
function edit(from?:Consignee) {
  emit("clear")
  editing.value = from ? { ...from } : {
    customer:customer.value!, code:"", name:"", address:"", consignee:"", notify:"", origin:"", destination:""
  }
}
async function submit() {
  if (busy.value || !props.active) return
  if (editing.value) {
    const saved = await props.save(editing.value)
    if (saved) {
      branchId.value = saved.id!
      editing.value = undefined
    }
  } else if (selected.value.length && branch.value && complete.value && !conflict.value) {
    emit("create",selected.value,branch.value,current.value)
  }
}
function cancel() {
  if (props.writing) return
  emit("clear")
  if (editing.value) editing.value = undefined
  else emit("cancel")
}
function toggle(row:Origin) {
  if (busy.value) return
  const i=selected.value.findIndex(l => l.id === row.id)
  if (i < 0) selected.value.push(row)
  else selected.value.splice(i,1)
}
</script>
<template>
  <ExportDialog v-if="active" :title="editing ? '维护客户抬头与分店地址' : '新建外贸单证'" :busy="!!writing"
    :error="error" :class="{wide:!editing}" @close="cancel">
    <form v-if="!editing" class="doc-strip" @submit.prevent="searchBox?.submit()">
      <AppSearchTagInput ref="searchBox" v-model="query" :disabled="busy" aria-label="搜索销售订单" placeholder="订单编号、客户、物料编码或名称" @query="emit('search',query)" />
      <button class="uc-btn" :disabled="busy">查询</button>
      <span>已审核 · USD　已选 {{ documents }} 张 · {{ total }} 件</span>
      <AppButton size="xs" variant="link" type="button" :disabled="busy || !selected.length" @click="selected=[]">清空选择</AppButton>
    </form>
    <form @submit.prevent="submit">
      <fieldset :disabled="busy">
        <template v-if="editing">
          <h3>{{ selected[0].customerTitle }}</h3>
          <div class="details">
            <label v-for="(label,k) in fields" :key="k" :class="{full:k==='address'}">{{ label }}
              <input v-model.trim="editing[k]" required :disabled="k==='code' && !!editing.id" :maxlength="k==='code'?60:512">
            </label>
          </div>
        </template>
        <template v-else>
          <div ref="poolHost" class="pool">
            <TableCore :loading="reading" class="doc-list" test-id="export-order-source" :overlay-target="poolHost" layout-key="export-order-source" fill-column="name"
              :columns="columns" :rows="pool" :row-key="row=>row.id" :row-attrs="row=>({onClick:()=>toggle(row)})">
              <template #cell="{row,column:{key}}">
                <input v-if="key==='selection'" type="checkbox" :checked="selected.some(l=>l.id===row.id)"
                  :aria-label="row.orderNo+' '+row.code" @click.stop @change="toggle(row)">
                <b v-else-if="key==='qty'">{{ row.qty }}</b>
                <span v-else :title="row[key]">{{ row[key] }}</span>
              </template>
            </TableCore>
            <aside>
              <strong>已选明细 · {{ selected.length }} 行</strong>
              <div v-for="row in selected" :key="row.id">
                <AppButton size="xs" variant="link" tone="danger" type="button" @click="toggle(row)">移除</AppButton>
                {{ row.orderNo }}<br>{{ row.code }} × {{ row.qty }}
              </div>
              <p v-if="!options.lines.length"><AppSearchEmpty :terms="busy ? [] : query" @clear="searchBox?.clear()">未查到可出运的美元订单</AppSearchEmpty></p>
            </aside>
          </div>
          <p v-if="conflict" role="alert">{{ conflict }}</p>
          <div class="doc-strip buyer">
            <label>客户抬头与分店<select v-model="branchId" required :disabled="!customer">
              <option value="" disabled>{{ customer?'请选择或新增抬头':'请先选择订单' }}</option>
              <option v-for="b in branches" :key="b.id" :value="b.id">{{ b.code }} · {{ b.name }} · {{ b.address }}</option>
            </select></label>
            <AppButton size="xs" variant="link" type="button" :disabled="!customer || !!conflict" @click="edit()">+ 新增抬头</AppButton>
            <AppButton size="xs" variant="link" type="button" :disabled="!branch || !!conflict" @click="edit(branch)">编辑地址</AppButton>
          </div>
          <h3>收款信息 <small>{{ bound?'已绑定来源订单':'首次保存后，所选订单将绑定此收款主体及账户' }}</small></h3>
          <div class="details" :class="{alert:conflict}">
            <label class="full">收款主体<select v-model="current.owner" :disabled="!!bound">
              <option value="SELF_USD">自有美金账户</option><option value="AGENT">代理公司</option>
            </select></label>
            <label v-for="(label,k) in bankFields" :key="k">{{ label }}
              <input v-model.trim="current[k]" :disabled="!!bound" maxlength="512" required>
            </label>
          </div>
        </template>
      </fieldset>
      <footer class="doc-strip">
        <button type="button" class="uc-btn" :disabled="writing" @click="cancel">取消</button>
        <button class="uc-btn" data-kind="primary" :disabled="busy || (!editing && (!branch || !complete || !!conflict))">{{ editing?'保存地址':'进入拼托试算' }}</button>
      </footer>
    </form>
  </ExportDialog>
</template>
<style scoped>
.wide { width:min(96vw,1120px); }
fieldset { margin:0; padding:0 20px 22px; border:0; min-width:0; }
.doc-strip { padding:14px 20px; }
.buyer { padding:16px 0 0; }
.buyer label { flex:1; }
.details { display:grid; grid-template-columns:1fr 1fr; gap:16px 22px; }
.full { grid-column:1/-1; }
label { display:grid; grid-template-columns:90px minmax(0,1fr); align-items:center; min-width:0; }
label input, label select { width:100%; min-width:0; }
h3 { margin:18px 0 16px; font-size:13px; color:#143d75; }
small { font-size:12px; color:#475569; font-weight:400; margin-left:12px; }
.pool { display:flex; height:clamp(140px,28vh,305px); gap:10px; }
.pool .doc-list { min-width:0; }
.pool :deep(tbody tr) { cursor:pointer; }
.pool b { color:#134da5; }
aside { width:195px; flex:none; overflow:auto; padding:8px; background:#f1f5fb; }
aside div { padding:6px 0; overflow-wrap:anywhere; border-bottom:1px solid var(--uc-border); }
aside button { float:right; }
@media(max-width:1100px) { aside { width:158px; } }
p { color:#ad1c27; }
.alert { outline:2px solid #ad1c27; outline-offset:5px; }
</style>
