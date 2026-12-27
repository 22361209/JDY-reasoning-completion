<script setup lang="ts">
import { computed, ref, watch } from "vue"
import { formatNumber } from "../../../shared/ui-constitution/numberFormat"
import { containers, inspect, payment, plan, type Container, type Measurement, type Source } from "./planning"

const props = defineProps<{ source: Source }>()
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
const fmt = (n: number) => formatNumber(String(Number(n.toFixed(8))))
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
</script>

<template>
  <section class="export-doc" aria-label="外贸单证">
    <header>
      <h2>外贸单证</h2>
      <div class="switch">
        <button type="button" :aria-pressed="!actual" @click="actual=false">动态拼托试算</button>
        <button type="button" :aria-pressed="actual" @click="actual=true">已打包实货速录</button>
      </div>
      <button type="button" class="uc-btn" title="放弃本单手填内容，重新读取来源" @click="reload">重载来源</button>
      <strong role="status" :class="{ danger:status!=='试算预览' }">{{ status }}</strong>
    </header>

    <div class="fields">
      <label>卖方收款主体<select v-model="sellerId" :class="{ alert:pay.error || pay.changed }">
        <option v-for="s in sellers" :key="s.id" :value="s.id">{{ s.title }}</option>
      </select></label>
      <label>银行账户<select v-model="accountId" :class="{ alert:pay.error || pay.changed }">
        <option v-for="b in seller?.banks" :key="b.id" :value="b.id">{{ b.name }} · {{ b.number }}</option>
      </select></label>
      <label>客户抬头与分店<select v-model="branchId">
        <option v-for="b in branches" :key="b.id" :value="b.id">{{ b.title }} · {{ b.address }}</option>
      </select></label>
      <label>集装箱型<select v-model="type">
        <option v-for="(_,key) in containers" :key="key">{{ key }}</option>
      </select></label>
    </div>
    <div class="review">
      <template v-if="pay.changed">
        <b role="alert" class="danger">收款主体或账户与原单、定金不符</b>
        <input v-model="reason" aria-label="变更原因" maxlength="512" placeholder="填写变更原因">
        <label><input v-model="confirmed" type="checkbox" :disabled="!reason.trim()">已复核并确认变更</label>
      </template>
      <span v-else-if="pay.error" class="danger" role="alert">{{ pay.error }}</span>
      <template v-else>收货地址　{{ branch?.address }}</template>
    </div>
    <div class="meters">
      <div v-for="m in meters" :key="m.label" :class="{ danger:(m.value ?? 0)>100 }">
        <b>{{ m.label }}</b>
        <progress :aria-label="m.label" :value="m.value ?? 0" max="100"/>
        {{ fit && !fit.missing && m.amount!=null ? fmt(m.amount) : '—' }} {{ m.max ? '/ '+m.max : '' }} {{ m.unit }}
        <b>{{ m.value!=null ? m.value.toFixed(2)+'%' : type==='LCL' ? '拼箱' : '—' }}</b>
      </div>
    </div>

    <div class="workspace">
      <main>
        <div class="toolbar">
          <h3>发货明细</h3>
          <label><input v-model="mix" type="checkbox" :disabled="actual">合并同箱型尾数</label>
          <label v-if="actual">各托箱数<input v-model="counts" maxlength="1000" placeholder="如 8,7" class="counts"></label>
          <label v-else>每托箱数<input v-model.number="deck.maxBoxes" type="number" min="1"></label>
          <label v-if="!actual">托宽 cm<input v-model.number="deck.width" type="number" min="1"></label>
        </div>
        <div class="grid">
          <table aria-label="发货明细">
            <thead><tr><th>物料编码</th><th>物料名称</th><th>客户料号</th><th>客户品名</th>
              <th class="num">发货数量</th><th class="num">每箱数量</th><th class="num">整箱 / 尾数</th></tr></thead>
            <tbody><tr v-for="l in draft" :key="l.id">
              <td :title="l.code">{{ l.code }}</td><td :title="l.name">{{ l.name }}</td>
              <td :title="l.customerCode">{{ l.customerCode }}</td><td :title="l.customerName">{{ l.customerName }}</td>
              <td><input v-model.number="l.qty" :aria-label="l.code+' 发货数量'" type="number" min="1" :disabled="actual"></td>
              <td class="num">{{ l.pack }}</td><td class="num">{{ result ? Math.floor(l.qty/l.pack)+' / '+l.qty%l.pack : '—' }}</td>
            </tr></tbody>
          </table>
        </div>
        <p v-if="computedPlan.error" class="danger" role="alert">{{ computedPlan.error }}</p>
        <template v-if="result && fit">
          <div class="toolbar"><h3>托盘与装箱</h3>
            <span>{{ actual ? '实测 cm · 实磅 kg（含托）' : '预计 cm · 毛重 kg（含托）' }}</span>
            <span v-if="actual">首托数值可按列批填</span>
          </div>
          <div class="grid tall">
            <table aria-label="托盘分组">
              <colgroup><col style="width:11%"><col style="width:11%"><col v-for="k in fields" :key="k" style="width:11%">
                <col style="width:12%"><col></colgroup>
              <thead><tr><th>托盘</th><th>箱号</th>
                <th v-for="(label,k) in fields" :key="k" class="num">{{ label }}
                  <button v-if="actual" type="button" class="fill" :aria-label="'批填'+label" :title="'按首托批填'+label"
                    :disabled="!(measurements[0]?.[k]>0)" @click="fill(k)">
                    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
                      <path d="M3 2h10v3H3zM8 7v7m-3-3 3 3 3-3"/>
                    </svg>
                  </button>
                </th><th class="num">体积 m³</th><th>装柜校核</th>
              </tr></thead>
              <tbody v-for="(p,i) in fit.pallets" :key="i">
                <tr><td><b>PLT #{{ i+1 }}</b></td><td>{{ p.range }}</td>
                  <td v-for="(label,k) in fields" :key="k" class="num">
                    <input v-if="actual" v-model.number="measurements[i][k]" :aria-label="'第'+(i+1)+'托'+label"
                      type="number" min="0" step="any" @focus="($event.target as HTMLInputElement).select()">
                    <template v-else>{{ fmt(p.estimate[k]) }}</template>
                  </td><td class="num">{{ p.missing ? '—' : fmt(p.cbm) }}</td>
                  <td class="warnings"><b v-if="p.orange" class="orange">长宽超 115 cm</b>
                    <b v-for="warning in p.red" :key="warning" class="danger">{{ warning }}</b>
                    <span v-if="!p.orange && !p.red.length">正常</span>
                  </td>
                </tr>
                <tr v-for="g in p.groups" :key="g.range" class="detail">
                  <td>{{ g.type }}</td><td>{{ g.range }}</td><td colspan="6" :title="g.detail">{{ g.detail }}</td>
                </tr>
              </tbody>
              <tfoot><tr><td colspan="8">{{ result.pallets.length }} 托　{{ result.boxes }} 箱　{{ result.qty }} 件　
                净重 {{ fmt(fit.net) }} kg　毛重 {{ fit.missing ? '—' : fmt(fit.kg) }} kg</td></tr></tfoot>
            </table>
          </div>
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
          <table v-if="preview==='CI'" aria-label="商业发票">
            <thead><tr><th>客户料号</th><th class="num">数量</th><th class="num">单价</th><th class="num">{{ bank?.currency }}</th></tr></thead>
            <tbody><tr v-for="(l,i) in draft" :key="l.id">
              <td :title="l.customerCode">{{ l.customerCode }}</td><td class="num">{{ l.qty }}</td>
              <td class="num">{{ l.price }}</td><td class="num">{{ result.amounts[i] }}</td>
            </tr></tbody>
            <tfoot><tr><td>合计</td><td class="num">{{ result.qty }}</td><td colspan="2" class="num">{{ result.amount }}</td></tr></tfoot>
          </table>
          <table v-else aria-label="装箱单">
            <thead><tr><th>托盘</th><th>箱号</th><th class="num">数量</th><th class="num">毛重 kg</th></tr></thead>
            <tbody><tr v-for="(p,i) in fit.pallets" :key="i">
              <td>PLT #{{ i+1 }}</td><td>{{ p.range }}</td><td class="num">{{ p.qty }}</td><td class="num">{{ p.missing ? '—' : fmt(p.gross) }}</td>
            </tr></tbody>
            <tfoot><tr><td>合计</td><td>{{ result.boxes }} 箱</td><td class="num">{{ result.qty }}</td><td class="num">{{ fit.missing ? '—' : fmt(fit.kg) }}</td></tr></tfoot>
          </table>
        </template>
      </aside>
    </div>
  </section>
</template>

<style scoped>
@import "./workbench.css";
</style>
