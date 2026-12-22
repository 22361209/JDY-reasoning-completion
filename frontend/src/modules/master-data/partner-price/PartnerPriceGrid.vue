<script setup lang="ts">
import { computed, ref } from "vue";
import type { Mapping } from "../../../services/partnerMaterialPriceApi";
const props = defineProps<{ rows: Mapping[]; manage: boolean; loading: boolean }>();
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
  <div class="grid">
    <table>
      <thead><tr><th v-if="manage"><input aria-label="全选当前页可调行" type="checkbox"
        :checked="all" :indeterminate="!!selected.length && !all" :disabled="loading || !eligible.length" @change="toggleAll"></th><th>往来方</th><th>我方码</th><th>我方名称</th><th>对方码</th><th>对方名称</th>
        <th>规格</th><th>币种</th><th>税口径</th><th>税率</th><th>单价</th><th>状态</th><th>操作</th></tr></thead>
      <tbody>
        <tr v-for="row in rows" :key="row.id">
          <td v-if="manage"><input type="checkbox" v-model="selected" :value="row.id" :disabled="!row.enabled || !row.prices.length || loading" :aria-label="'选择'+row.partner_product_code"></td>
          <td>{{ row.partner_name }}</td><td style="min-width:160px">{{ row.product_code }}</td>
          <td style="min-width:220px">{{ row.product_name }}</td><td style="min-width:180px">{{ row.is_default ? "★ " : "" }}{{ row.partner_product_code }}</td>
          <td style="min-width:240px">{{ row.partner_product_name }}</td><td style="min-width:160px">{{ row.spec }}</td>
          <td style="min-width:90px"><div v-for="p in row.prices" :key="p.currency_code">{{ p.currency_code }}</div></td>
          <td style="min-width:110px"><div v-for="p in row.prices" :key="p.currency_code">{{ p.tax_included ? "含税" : "未税" }}</div></td>
          <td style="min-width:96px"><div v-for="p in row.prices" :key="p.currency_code">{{ p.tax_rate }}%</div></td>
          <td style="min-width:150px;text-align:right"><div v-for="p in row.prices" :key="p.currency_code">
            <button title="复制单价" @click="copy(p.unit_price)">{{ p.unit_price }}</button></div>{{ row.prices.length ? "" : "未定价" }}</td>
          <td>{{ row.enabled ? "启用" : "停用" }}</td><td><slot :row="row" /></td>
        </tr>
        <tr v-if="!rows.length"><td :colspan="manage ? 13 : 12">{{ loading ? "加载中…" : "暂无对照" }}</td></tr>
      </tbody>
    </table>
  </div>
</template>
<style scoped>
td div { height:36px; line-height:36px; font-variant-numeric:tabular-nums }
td:last-child,th:last-child { position:sticky; right:0; background:white; box-shadow:-3px 0 6px #1231 }
</style>
