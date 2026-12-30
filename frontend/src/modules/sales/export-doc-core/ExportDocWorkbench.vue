<script setup lang="ts">
import AppNumberInput from "../../../components/ui/AppNumberInput.vue";
import ActionBar from "../../../components/ActionBar.vue"
import { defineAction, type ActionBarItem } from "../../../components/actions/actionRegistry"
import { computed, ref, watch } from "vue"
import TableCore from "../../../components/table/TableCore.vue"
import { formatDecimal, formatNumber } from "../../../shared/ui-constitution/numberFormat"
import { containers, inspect, payment, plan, type Container, type Measurement, type Source } from "./planning"

import type { Settings } from "./exportDocApi"

const props = defineProps<{ source: Source; commands?: ActionBarItem[]; compact?:boolean; connected?: boolean; frozen?: boolean; initial?: Settings }>()
const emit = defineEmits<{ change: [] }>()
const draft = ref(props.source.lines.map(l => ({ ...l })))
const deck = ref({ ...props.source.deck })
const actual = ref(false), mix = ref(true), preview = ref<"CI"|"PL">("CI")
const type = ref<Container>("20GP")
const sellers = computed(() => props.source.sellers)
const branches = computed(() => props.source.branches)
const sellerId = ref(""), accountId = ref(""), branchId = ref("")
const seller = computed(() => sellers.value.find(s => s.id === sellerId.value))
const bank = computed(() => seller.value?.banks.find(b => b.id === accountId.value))
const branch = computed(() => branches.value.find(b => b.id === branchId.value))
const pay = computed(() => payment(draft.value,seller.value,bank.value,branch.value))
const confirmed = ref(false), reason = ref("")
const needsReview = computed(() => pay.value.changed && (!confirmed.value || !reason.value.trim()))
const counts = ref("")
const measurements = ref<Measurement[]>([])
const fields = { length:"长", width:"宽", height:"高", gross:"毛重" } as const
function calculate(split = '') {
  try { return { value:plan(draft.value,deck.value,mix.value,split), error:"" } }
  catch (e) { return { error:e instanceof Error ? e.message : "请核对发货信息" } }
}
const dynamicPlan = computed(() => calculate())
const actualPlan = computed(() => counts.value ? calculate(counts.value) : dynamicPlan.value)
const computedPlan = computed(() => actual.value ? actualPlan.value : dynamicPlan.value)
const result = computed(() => computedPlan.value.value)
const fit = computed(() => result.value && inspect(result.value,type.value,deck.value.limit,
  actual.value ? measurements.value : undefined))
const status = computed(() => pay.value.error || computedPlan.value.error || (needsReview.value ? "请复核收款信息" :
  fit.value?.over ? "整柜超限" : fit.value?.blocked ? "请核对托盘" : "试算预览"))
const meters = computed(() => [
  { label:"柜容", value:fit.value?.volume, amount:fit.value?.cbm, max:containers[type.value]?.cbm, unit:"m³" },
  { label:"载重", value:fit.value?.weight, amount:fit.value?.kg, max:containers[type.value]?.kg, unit:"kg" }
])
const fmt = (n:number | bigint) => {
  if (typeof n === "number") {
    if (n > 0 && n < 1e-8) {
      const [digits, exponent] = n.toExponential().split("e-")
      return "0."+"0".repeat(Number(exponent)-1)+digits.replace(".","")
    }
    return formatNumber(formatDecimal(n, "quantity", 8, false))
  }
  const units = n.toString().padStart(9,"0")
  return formatNumber(units.slice(0,-8)+"."+units.slice(-8))
}
function fill(key: keyof Measurement) {
  for (const row of measurements.value.slice(1)) row[key] = measurements.value[0][key]
}
// Legacy offline callers supply only stable source line IDs. Option lists never identify a draft.
const sourceKey = computed(() => JSON.stringify([
  props.source.tenantId, props.source.documentId || props.source.lines.map(l => l.id).sort()
]))
function reload() {
  const source = props.source
  counts.value = ""
  draft.value = source.lines.map(l => ({
    ...l, box:{ ...l.box }, original:{ ...l.original }, deposit:l.deposit && { ...l.deposit }
  }))
  deck.value = { ...source.deck }
  sellerId.value = source.lines[0]?.original.owner || ""
  accountId.value = source.lines[0]?.original.id || ""
  branchId.value = source.branches[0]?.id || ""
  confirmed.value = false
  reason.value = ""
}
watch(sourceKey, reload, { immediate:true })
watch(sellerId, () => { accountId.value = seller.value?.banks[0]?.id || "" }, { flush:"sync" })
watch([sellerId,accountId,reason], () => { confirmed.value = false }, { flush:"sync" })
// A changed beneficiary cannot inherit approval from an earlier account snapshot.
watch(() => JSON.stringify([seller.value?.title,bank.value?.owner,bank.value?.number,bank.value?.swift,
  bank.value?.name,bank.value?.currency]), () => { confirmed.value = false })
watch([sellerId,accountId], () => { reason.value = "" }, { flush:"sync" })
watch(() => actualPlan.value.value, next => {
  measurements.value = next?.pallets.map(() => ({ length:0,width:0,height:0,gross:0 })) ?? []
}, { immediate:true, flush:"sync" })
const saved = props.initial
if (saved) {
  actual.value = saved.mode === "actual"
  type.value = saved.container
  mix.value = saved.mix
  deck.value.width = Number(saved.width ?? 100)
  deck.value.maxBoxes = Number(saved.maxBoxes ?? 12)
  if (actual.value) {
    counts.value = saved.measurements.map(m => m.count).join(",")
    measurements.value = saved.measurements.map(m => ({
      length:Number(m.length), width:Number(m.width), height:Number(m.height), gross:Number(m.gross)
    }))
  }
}
function changeMode(value:boolean) {
  if (!props.frozen && actual.value !== value) {
    actual.value = value
    emit("change")
  }
}
function settings() {
  const planned = result.value
  if (!planned || !fit.value || fit.value.blocked || pay.value.error || pay.value.changed) return
  const literal = (n:number) => n < 1e-6 ? formatDecimal(n, "quantity", 8, false) : String(n)
  return {
    mode:actual.value ? "actual" : "dynamic", container:type.value, mix:mix.value,
    width:literal(deck.value.width), maxBoxes:String(deck.value.maxBoxes),
    measurements:actual.value ? measurements.value.map((m,i) => ({
      count:String(planned.pallets[i].count), length:literal(m.length), width:literal(m.width),
      height:literal(m.height), gross:literal(m.gross)
    })) : [],
    lines:draft.value.map(l => ({ id:l.id, qty:String(l.qty) }))
  }
}
const columns = (items:[string,string,number][]) => items.map(([key,title,width]) => ({
  key,title,width,visibilityLocked:["qty","pallet","gross","height","width","length"].includes(key)
}))
const lines = computed(() => props.compact ? columns([
  ["code","物料编码",92],["name","物料名称",80],["customerCode","客户料号",80],
  ["customerName","客户品名",80],["qty","数量",72],["pack","每箱",72],["tail","整 / 尾",80]
]) : columns([
  ["code","物料编码",120],["name","物料名称",115],["customerCode","客户料号",112],
  ["customerName","客户品名",144],["qty","发货数量",100],["pack","每箱数量",102],["tail","整箱 / 尾数",116]
]))
const loads = columns([["pallet","托盘 / 箱号",108],["length","长",72],["width","宽",72],
  ["height","高",72],["gross","毛重",72],["cbm","m³",72],["warning","装柜校核",96]])
const invoice = columns([["customerCode","客户料号",90],["qty","数量",72],["price","单价",72],["amount","USD",86]])
const packing = columns([["label","托盘",72],["range","箱号",72],["qty","数量",72],["gross","毛重 kg",88]])
const previewRows = computed(() => preview.value==="CI" ? draft.value.map((l,i) => ({
  id:l.id,customerCode:l.customerCode,qty:l.qty,price:formatNumber(l.price,"unitPrice"),amount:result.value?.amounts[i]
})) : (fit.value?.pallets ?? []).map((p,i) => ({
  id:i,label:"PLT #"+(i+1),range:p.range,qty:p.qty,gross:p.missing ? "—" : fmt(p.gross)
})))
const loadRows = computed(() => (fit.value?.pallets ?? []).map((p,i) => ({
  ...(actual.value ? measurements.value[i] : p.estimate), pallet:"PLT #"+(i+1)+" · "+p.range,
  cbm:p.missing ? "—" : fmt(p.cbm),orange:p.orange,red:p.red,warning:p.red.join(" / ") || (p.orange?"长宽超 115 cm":"正常")
})))
const gridHeight = (n:number) => ({height: (Math.min(n,6)+1)*31+2+"px"})
function field(key:string) { return key as keyof Measurement }
defineExpose({ settings })
</script>

<template>
  <section class="export-doc" aria-label="外贸单证" @input="emit('change')">
    <header>
      <slot name="identity"><h2>外贸单证</h2></slot>
      <ActionBar desk :actions="[
        defineAction('trialPallet', { pressed: !actual, enabled: !frozen, run: () => changeMode(false) }),
        defineAction('packedEntry', { pressed: actual, enabled: !frozen, run: () => changeMode(true) }),
        defineAction('reloadSource', { visible: !connected, title: '放弃本单手填内容，重新读取来源', run: () => reload() }),
        ...(commands ?? [])
      ]" />
      <strong v-if="!connected" role="status" :class="{ danger:status!=='试算预览' }">{{ status }}</strong>
    </header>

    <div class="fields">
      <label>卖方收款主体<select v-model="sellerId" :disabled="connected" :class="{ alert:pay.error || pay.changed }">
        <option v-for="s in sellers" :key="s.id" :value="s.id">{{ s.title }}</option>
      </select></label>
      <label>银行账户<select v-model="accountId" :title="bank?.name+' · '+bank?.number" :disabled="connected" :class="{ alert:pay.error || pay.changed }">
        <option v-for="b in seller?.banks" :key="b.id" :value="b.id">{{ b.name }} · {{ b.number }}</option>
      </select></label>
      <label>客户抬头与分店<select v-model="branchId" :disabled="connected">
        <option v-for="b in branches" :key="b.id" :value="b.id">{{ b.title }} · {{ b.address }}</option>
      </select></label>
      <label>集装箱型<select v-model="type" :disabled="frozen">
        <option v-for="(_,key) in containers" :key="key" :value="key">{{ key==='LCL'?'LCL 拼箱':key }}</option>
      </select></label>
    </div>
    <div class="review">
      <template v-if="pay.changed">
        <b role="alert" class="danger">收款主体或账户与原单、定金不符</b>
        <input v-model="reason" aria-label="变更原因" maxlength="512" placeholder="填写变更原因">
        <label><input v-model="confirmed" type="checkbox" :disabled="!reason.trim()">已复核并确认变更</label>
      </template>
      <span v-else-if="pay.error" class="danger" role="alert">{{ pay.error }}</span>
      <template v-else><slot name="address">收货地址　{{ branch?.address }}</slot></template>
    </div>
    <div class="meters">
      <div v-for="m in meters" :key="m.label" :class="{ danger:(m.value ?? 0)>100 }">
        <b>{{ m.label }}</b>
        <progress :aria-label="m.label" :value="m.value ?? 0" max="100"/>
        {{ fit && !fit.missing && m.amount!=null ? fmt(m.amount) : '—' }} {{ m.max ? '/ '+m.max : '' }} {{ m.unit }}
        <b>{{ m.value!=null ? formatDecimal(m.value, "rate", 2)+'%' : type==='LCL' ? '拼箱' : '—' }}</b>
      </div>
    </div>

    <div class="workspace">
      <main>
        <div class="toolbar">
          <h3>发货明细</h3>
          <label><input v-model="mix" type="checkbox" :disabled="actual || frozen">合并同箱型尾数</label>
          <label v-if="actual">各托箱数<input v-model="counts" :disabled="frozen" maxlength="1000" placeholder="如 8,7" class="counts"></label>
          <label v-else>每托箱数<AppNumberInput :disabled="frozen" v-model.number="deck.maxBoxes" :decimals="0" min="1" /></label>
          <label v-if="!actual">托宽 cm<AppNumberInput :disabled="frozen" v-model.number="deck.width" :decimals="8" min="1" /></label>
        </div>
        <TableCore test-id="export-lines" :layout-key="compact?'export-lines-small':'export-lines'" class="doc-list" table-label="发货明细" fill-column="name"
          :style="gridHeight(draft.length)" :columns="lines" :rows="draft" :row-key="row=>row.id"
          :cell-title="(row,c)=>c.key==='tail' ? (result ? Math.floor(row.qty/row.pack)+' / '+row.qty%row.pack : '—') : String(row[c.key])">
          <template #cell="{row,column:{key}}">
            <AppNumberInput v-if="key==='qty'" v-model.number="row.qty" :aria-label="row.code+' 发货数量'" :decimals="0" min="1" :disabled="actual || frozen" />
            <span v-else-if="key==='tail'" class="numeric">{{ result ? Math.floor(row.qty/row.pack)+' / '+row.qty%row.pack : '—' }}</span>
            <span v-else :class="{numeric:key==='pack'}">{{ row[key] }}</span>
          </template>
        </TableCore>
        <p v-if="computedPlan.error" class="danger" role="alert">{{ computedPlan.error }}</p>
        <template v-if="result && fit">
          <div class="toolbar"><h3>托盘与装箱</h3>
            <span>{{ actual ? '实测 cm · 实磅 kg（含托）' : '预计 cm · 毛重 kg（含托）' }}</span>
            <template v-if="actual && !frozen">
              <span>按首托批填</span>
              <AppButton size="xs" variant="link" v-for="(label,k) in fields" :key="k" type="button" :aria-label="'批填'+label"
                :disabled="!(measurements[0]?.[k]>0)" @click="fill(k); emit('change')">{{ label }}</AppButton>
            </template>
          </div>
          <TableCore test-id="export-loads" class="doc-list" table-label="托盘分组" fill-column="warning"
            :style="gridHeight(loadRows.length)" :columns="loads" :rows="loadRows" :row-key="row=>row.pallet">
            <template #cell="{row,column:{key},rowIndex}">
              <b v-if="key==='pallet'">{{ row.pallet }}</b>
              <span v-else-if="key==='warning'" :class="{orange:row.orange,danger:row.red.length}">{{ row.warning }}</span>
              <AppNumberInput v-else-if="actual && key in fields" v-model.number="measurements[rowIndex][field(key)]"
                :aria-label="'第'+(rowIndex+1)+'托'+fields[field(key)]" :disabled="frozen"
                 min="0"  @focus="($event.target as HTMLInputElement).select()" />
              <span v-else class="numeric">{{ row[key] }}</span>
            </template>
          </TableCore>
          <div class="contents" aria-label="装箱明细">
            <div v-for="(p,i) in fit.pallets" :key="i">
              <b>PLT #{{ i+1 }}</b>
              <span v-for="g in p.groups" :key="g.range">{{ g.type }} {{ g.range }}　{{ g.detail }}</span>
            </div>
          </div>
          <div class="total">{{ result.pallets.length }} 托　{{ result.boxes }} 箱　{{ result.qty }} 件　
            净重 {{ fmt(fit.netUnits) }} kg　毛重 {{ fit.missing ? '—' : fmt(fit.kg) }} kg</div>
        </template>
      </main>

      <aside aria-label="单证预览">
        <div class="toolbar">
          <h3>单证预览</h3>
          <div class="switch">
            <button type="button" :aria-pressed="preview==='CI'" @click="preview='CI'">CI 发票</button>
            <button type="button" :aria-pressed="preview==='PL'" @click="preview='PL'">PL 装箱单</button>
          </div>
        </div>
        <div class="paper">
          <h2>{{ preview==='CI' ? 'Commercial Invoice' : 'Packing List' }}</h2>
          <b>{{ seller?.title }}</b>
          <p>{{ bank?.name }} · {{ bank?.number }}<br>SWIFT　{{ bank?.swift }}</p>
          <b>{{ branch?.title }}</b>
          <p>{{ branch?.address }}</p>
          <p :class="{danger:status!=='试算预览'}">{{ status }} · 仅供核对</p>
        </div>
        <template v-if="result && fit">
          <TableCore :key="preview" class="doc-list" :test-id="'export-'+preview" fill-width
            :table-label="preview==='CI'?'商业发票':'装箱单'" :style="gridHeight(previewRows.length)"
            :columns="preview==='CI'?invoice:packing" :rows="previewRows" :row-key="row=>row.id">
            <template #cell="{row,column:{key}}">
              <span :class="{numeric:['price','amount','qty','gross'].includes(key)}">{{ row[key] }}</span>
            </template>
          </TableCore>
          <div class="total">合计　{{ result.qty }} 件　
            {{ preview==='CI'?result.amount+' USD':result.boxes+' 箱　'+(fit.missing?'—':fmt(fit.kg))+' kg' }}</div>
        </template>
      </aside>
    </div>
  </section>
</template>

<style scoped>
@import "./workbench.css";
</style>
