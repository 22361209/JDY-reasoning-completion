<script setup lang="ts">
import { computed, ref, watch } from "vue"
import ProspectQuickDialog from "./ProspectQuickDialog.vue"
import { canPrice, priceChange, warningText, type Mode, type InquiryRow,
  type Customer, type CustomerRef, type Prospect } from "./catalogModel"

// Data and decisions belong to the host. A manual choice must come back as MATCHED
// with refreshed references before a row is editable. Never send reference costs back.
const props = defineProps<{
  rows: InquiryRow[]
  customers: Customer[]
  prospects: Customer[]
  owner?: string
  busy?: boolean
  createProspect?: (fields: Prospect) => Promise<Customer>
  canViewShouldCost?: boolean
  canViewHistoryPrice?: boolean
  canFeedOe?: boolean
  canCreateTask?: boolean
  canDownloadDrawing?: boolean
}>()
type Source = { kind: "quick" | "paste", text: string } | { kind: "excel", file: File }
const emit = defineEmits<{
  customer: [customer: CustomerRef | null]
  lookup: [source: Source, customer: CustomerRef]
  choose: [rowId: string, productId: string]
  price: [rowId: string, includedPrice: string]
  feedback: [rowId: string]
  task: [rowId: string]
  exportQuote: [mode: Mode, customer: CustomerRef, exchangeRate?: string]
  drawings: [rowIds: string[]]
}>()
const names = { MATCHED: "已匹配", CONFLICT: "待确认", UNMATCHED: "未命中", DISABLED_BLOCKED: "已停用" }
const modes: Record<Mode,string> = { UNPRICED: "无价", TAX_INCLUDED: "含税", TAX_EXCLUDED: "未税", USD: "美元 USD" }
const track = ref<CustomerRef["kind"]>("temporary")
const id = ref("")
const note = ref("")
const quick = ref("")
const paste = ref("")
const showQuick = ref(false)
const newProspect = ref<Customer>()
const error = ref("")
const rate = ref("")
const options = computed(() => {
  if (track.value === "formal") return props.customers
  const saved = newProspect.value
  return saved && !props.prospects.some(p => p.id === saved.id) ? [saved,...props.prospects] : props.prospects
})
const customer = computed<CustomerRef | null>(() => {
  if (track.value === "temporary") return { kind: "temporary", note: note.value }
  return options.value.some(c => c.id === id.value) ? { kind: track.value, id: id.value } : null
})
watch(track, () => { id.value = ""; showQuick.value = false }, { flush: "sync" })
watch(customer, value => emit("customer",value))
const history = computed(() => customer.value?.kind === "formal" && props.canViewHistoryPrice)
const matched = computed(() => props.rows.filter(canPrice))
const locked = computed(() => !!props.busy || !customer.value)
const pending = computed(() => props.rows.some(r => r.status === "CONFLICT"))
function lookup(source: Source) {
  if (!customer.value || locked.value) return
  if (source.kind !== "excel" && !source.text.trim()) return
  emit("lookup",source,customer.value)
}
function upload(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ""
  if (!file) return
  error.value = /\.xlsx$/i.test(file.name) ? "" : "请选择 .xlsx 工作簿"
  if (!error.value) lookup({ kind: "excel",file })
}
function choose(row: InquiryRow, event: Event) {
  const select = event.target as HTMLSelectElement
  const chosen = select.value
  select.value = ""
  if (!locked.value && row.status === "CONFLICT" && row.candidates?.some(c => c.productId === chosen))
    emit("choose",row.id,chosen)
}
function change(row: InquiryRow, event: Event) {
  const field = event.target as HTMLInputElement
  const edit = priceChange(row,field.value.trim())
  field.value = row.includedPrice ?? ""
  if (locked.value) return
  error.value = edit ? "" : "仅已匹配行可改价，请输入非负单价，最多两位小数"
  if (edit) emit("price",edit.rowId,edit.includedPrice)
}
function exportQuote(mode: Mode) {
  if (locked.value || !customer.value || pending.value || !props.rows.length) return
  if (mode === "USD" && (!/^\d{1,8}(\.\d{1,8})?$/.test(rate.value) || Number(rate.value) <= 0)) {
    error.value = "请输入有效的美元汇率"
    return
  }
  error.value = ""
  emit("exportQuote",mode,customer.value,mode === "USD" ? rate.value : undefined)
}
</script>
<template>
  <section class="inquiry" aria-label="询价处理" :aria-busy="busy">
    <header>
      <strong>询价处理</strong>
      <select aria-label="客户类型" v-model="track" :disabled="busy">
        <option value="formal">正式客户</option><option value="prospect">潜在客户</option>
        <option value="temporary">临时询价</option>
      </select>
      <input v-if="track === 'temporary'" v-model="note" aria-label="临时询价备注" placeholder="询价备注（选填）" :disabled="busy">
      <select v-else v-model="id" aria-label="选择客户" :disabled="busy">
        <option value="">请选择客户</option>
        <option v-for="c in options" :key="c.id" :value="c.id">{{ c.code }} {{ c.name }}</option>
      </select>
      <button v-if="track === 'prospect' && createProspect" :disabled="busy" @click="showQuick = true">新建潜在客户</button>
      <ProspectQuickDialog v-if="showQuick && createProspect" :create="createProspect" :owner="owner"
        :existing="[...customers,...prospects]" @created="c => { newProspect = c; id = c.id }" @close="showQuick = false"/>
    </header>
    <div class="inputs">
      <form @submit.prevent="lookup({ kind: 'quick', text: quick.trim() })">
        <input v-model="quick" placeholder="OE / BLD / 品牌号" aria-label="单号快查">
        <button class="primary" :disabled="locked || !quick.trim()">单号快查</button>
      </form>
      <form @submit.prevent="lookup({ kind: 'paste', text: paste })">
        <textarea v-model="paste" rows="2" placeholder="粘贴多行询价，保留原始号码" aria-label="粘贴文本"></textarea>
        <button :disabled="locked || !paste.trim()">批量匹配</button>
      </form>
      <label>上传 Excel <input type="file" accept=".xlsx" :disabled="locked" @change="upload"></label>
    </div>
    <p role="alert" v-if="error">{{ error }}</p>
    <div class="scroll">
      <table>
        <thead><tr>
          <th>原始号码</th><th>复核状态</th><th>匹配物料</th><th>实时可用库存</th>
          <th v-if="history">客户历史价</th><th v-if="canViewShouldCost">目标核价参考</th>
          <th>含税单价</th><th>处理</th>
        </tr></thead>
        <tbody>
          <tr v-for="row in rows" :key="row.id">
            <td>{{ row.input }}<mark v-if="warningText(row)">{{ warningText(row) }}</mark></td>
            <td>{{ names[row.status] }}</td>
            <td>
              <select v-if="row.status === 'CONFLICT'" aria-label="手选匹配物料" :disabled="locked" @change="choose(row,$event)">
                <option value="">请选择候选物料</option>
                <option v-for="c in row.candidates" :key="c.productId" :value="c.productId">{{ c.bld }} · {{ c.name }}</option>
              </select>
              <template v-else>{{ canPrice(row) ? row.bld : "—" }}</template>
            </td>
            <td>{{ canPrice(row) ? row.available ?? "—" : "—" }}</td>
            <td v-if="history">{{ canPrice(row) && customer?.kind === 'formal' && row.formalCustomerId === customer.id
              ? row.historyPrice ?? "—" : "—" }}</td>
            <td v-if="canViewShouldCost">{{ canPrice(row) ? row.shouldCost ?? "—" : "—" }}</td>
            <td><input class="amount" inputmode="decimal" :aria-label="row.input+' 含税单价'"
              :value="canPrice(row) ? row.includedPrice : ''" :disabled="locked || !canPrice(row)" @change="change(row,$event)"></td>
            <td>
              <template v-if="row.status === 'UNMATCHED'">
                <button v-if="canFeedOe" :disabled="locked" @click="emit('feedback',row.id)">反哺 OE / 品牌号</button>
                <button v-if="canCreateTask" :disabled="locked" @click="emit('task',row.id)">发新品协同待办</button>
              </template>
            </td>
          </tr>
        </tbody>
      </table>
      <p v-if="!rows.length">输入号码或上传客户原表，匹配结果将在这里显示。</p>
    </div>
    <footer>
      <span>已匹配 {{ matched.length }} / {{ rows.length }}</span>
      <mark v-if="pending">请先确认冲突行</mark>
      <input class="amount" aria-label="美元汇率" v-model.trim="rate" inputmode="decimal" placeholder="美元汇率">
      <button v-for="(text,mode) in modes" :key="mode" :disabled="locked || pending || !rows.length"
        @click="exportQuote(mode)">导出{{ text }}</button>
      <button v-if="canDownloadDrawing" :disabled="locked || !matched.length"
        @click="emit('drawings',matched.map(r => r.id))">下载图纸包</button>
    </footer>
  </section>
</template>
<style scoped>
.inquiry { font-size:14px; color:#173252; background:white }
header,footer,.inputs,form { display:flex; align-items:center; gap:8px; flex-wrap:wrap }
header,footer,.inputs { padding:12px }
strong { font-size:17px; margin-right:14px }
.inputs { background:#f0f6fc; justify-content:space-between }
input,textarea,button,select { color:inherit; padding:7px; border:1px solid #bccdde; border-radius:5px; background:#fff }
button:enabled { cursor:pointer }
button:disabled,input:disabled { opacity:.6; background:#eef2f6 }
button.primary:enabled { color:white; background:#1565af }
textarea { min-width:210px; resize:vertical; font:inherit }
.scroll { overflow:auto; max-height:60vh; min-height:180px }
table { min-width:100%; border-collapse:collapse; white-space:nowrap }
td,th { text-align:left; padding:9px; border-bottom:1px solid #dce6f0 }
th { position:sticky; top:0; background:#edf3fa }
tr:hover { background:#f3f9ff }
mark { display:block; width:fit-content; padding:4px 6px; border-radius:4px; color:#744400; background:#ffedac }
.amount { width:94px; text-align:right }
footer { border-top:1px solid #dce6f0 }
footer span { margin-right:auto }
p { padding:12px }
p[role=alert] { color:#a5220f }
</style>
