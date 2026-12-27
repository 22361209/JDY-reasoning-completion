<script setup lang="ts">
import { formatAmount, formatQty } from "../../shell/formatters";
import { computed, ref } from "vue";
import type { Mapping } from "../../../services/partnerMaterialPriceApi";
import {useProjection} from "../costing/costApi"
import {high,type Benchmark} from "../costing/model"
const props = defineProps<{ supplier:boolean; rows: Mapping[]; manage: boolean; loading: boolean }>();
const owner = computed(() => props.supplier ? "供应商" : "客户");
const data=useProjection<Benchmark>("benchmarks",()=>props.supplier?props.rows.map(r=>r.product_code):[])
const selected = defineModel<string[]>({ required: true });
const eligible = computed(() => props.rows.filter(r => r.enabled && r.prices.length).map(r => r.id));
const all = computed(() => eligible.value.length > 0 && eligible.value.every(id => selected.value.includes(id)));
function toggleAll() {
  if (!props.loading) selected.value = all.value ? [] : eligible.value;
}
const notice = ref("");
async function copy(value: string) {
  try { await navigator.clipboard.writeText(value); notice.value = "已复制 " + value; }
  catch { notice.value = "复制失败，请手动复制"; }
}
</script>
<template>
  <small role="status">{{ notice }}</small>
  <div class="grid price-grid">
    <table :class="{ managing: manage }">
      <thead><tr><th v-if="manage"><input aria-label="全选当前页可调行" type="checkbox"
        :checked="all" :indeterminate="!!selected.length && !all" :disabled="loading || !eligible.length" @change="toggleAll"></th><th>物料编码</th><th>币种</th><th>单价</th><th>{{ owner }}</th><th>物料名称</th><th>{{ owner }}料号</th><th>{{ owner }}品名</th>
        <th>规格</th><th>税口径</th><th>税率</th><th>状态</th><th>操作</th></tr></thead>
      <tbody>
        <tr v-for="row in rows" :key="row.id">
          <td v-if="manage"><input type="checkbox" v-model="selected" :value="row.id" :disabled="!row.enabled || !row.prices.length || loading" :aria-label="'选择'+row.partner_product_code"></td>
          <td style="min-width:110px">{{ row.product_code }}</td>
          <td style="min-width:65px"><div v-for="p in row.prices" :key="p.currency_code">{{ p.currency_code }}</div></td>
          <td style="min-width:120px;text-align:right"><div v-for="p in row.prices" :key="p.currency_code">
            <button title="复制单价" @click="copy(p.unit_price)">{{ formatAmount(p.unit_price) }}</button></div>{{ row.prices.length ? "" : "未定价" }}</td>
          <td>{{ row.partner_name }}</td>
          <td style="min-width:165px">{{ row.product_name }}
            <div class="benchmark" v-if="data[row.product_code]?.quote.includedPrice">目标含税 {{formatAmount(data[row.product_code].quote.includedPrice)}}
              <span v-for="o in data[row.product_code].suppliers.filter(o=>o.mappingId===row.id && o.percent!=null)" :key="o.mappingId" :class="{'over-cost':high(o.difference)}">超标率 {{o.percent}}%</span>
            </div></td><td style="min-width:120px">{{ row.is_default ? "★ " : "" }}{{ row.partner_product_code }}</td>
          <td style="min-width:135px">{{ row.partner_product_name }}</td><td style="min-width:110px">{{ row.spec }}</td>
          <td style="min-width:66px"><div v-for="p in row.prices" :key="p.currency_code">{{ p.tax_included ? "含税" : "未税" }}</div></td>
          <td style="min-width:66px"><div v-for="p in row.prices" :key="p.currency_code">{{ formatQty(p.tax_rate) }}%</div></td>
          <td>{{ row.enabled ? "启用" : "停用" }}</td><td class="price-actions"><slot :row="row" /></td>
        </tr>
        <tr v-if="!rows.length"><td :colspan="manage ? 13 : 12">{{ loading ? "加载中…" : "暂无对照" }}</td></tr>
      </tbody>
    </table>
  </div>
</template>
<style scoped>
.price-grid table { table-layout:auto; min-width:max-content }
.price-grid td .benchmark { height:auto; display:grid; line-height:18px; color:#325488; font-size:12px }

td div { height:var(--uc-row); line-height:var(--uc-row); font-variant-numeric:tabular-nums }
.price-grid .managing :is(th,td):first-child:not([colspan]) { width:40px; min-width:40px; max-width:44px; padding-inline:4px; text-align:center }
.price-grid input[type=checkbox] { display:block; width:15px; min-width:0; height:15px; margin:auto; padding:0 }
.price-grid td button[title="复制单价"] { line-height:18px; vertical-align:middle }
.price-grid .price-actions { width:80px; min-width:80px; white-space:nowrap; padding-inline:6px }
.price-grid .managing .price-actions { width:160px; min-width:160px }
td:last-child,th:last-child { position:sticky; right:0; background:white; box-shadow:-3px 0 6px #1231 }
.price-grid th:last-child { background:#eaf1fa; box-shadow:-3px 0 5px #24365424; z-index:2; }
</style>
