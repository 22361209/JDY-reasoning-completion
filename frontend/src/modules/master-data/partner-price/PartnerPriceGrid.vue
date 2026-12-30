<script setup lang="ts">
import StatusBadge from "../../../components/ui/StatusBadge.vue"
import AppEmpty from "../../../components/ui/AppEmpty.vue"
import ControlIcon from "../../../components/ui/ControlIcon.vue";
import TableCore from "../../../components/table/TableCore.vue";
import BillNumberCopy from "../../../components/BillNumberCopy.vue";
import { masterColumns } from "../masterGrid";
import { formatAmount, formatQty } from "../../shell/formatters";
import { computed, ref, watch } from "vue";
import type { Mapping } from "../../../services/partnerMaterialPriceApi";
import { useProjection } from "../costing/costApi";
import { high, type Benchmark } from "../costing/model";
const props = defineProps<{ supplier:boolean; rows: Mapping[]; manage: boolean; loading: boolean }>();
const owner = computed(() => props.supplier ? "供应商" : "客户");
const data = useProjection<Benchmark>("benchmarks", () => props.supplier ? props.rows.map(r => r.product_code) : []);
const selected = defineModel<string[]>({ required: true });
const grid = ref<InstanceType<typeof TableCore>>();
const eligible = computed(() => display.value.filter((r,i) =>
  r.enabled && r.prices.length && (grid.value?.rowVisible(r,i) ?? true)
).map(r => r.id));
const all = computed(() => eligible.value.length > 0 && eligible.value.every(id => selected.value.includes(id)));
function toggleAll() {
  if (!props.loading) selected.value = all.value ? [] : eligible.value;
}
const columns = computed(() => {
  const fields = masterColumns(
    ["product_code","物料编码",94], ["product_name","物料名称",102],
    ["partner_product_code",owner.value+"料号",104], ["partner_product_name",owner.value+"品名",106],
    ["currency","币种",72], ["amount","单价",94,"right"], ["partner_name",owner.value,120],
    ["basis","税口径",80], ["rate","税率",72,"right"], ["spec","规格",96],
    ["status","状态",72], ["actions","操作",props.manage ? 124 : 70,"center"]
  );
  if (props.manage) fields.unshift({key:"selection", title:"", width:40, minWidth:40, align:"center"});
  return fields;
});
const display = computed(() => props.rows.map(row => ({
  ...row, status: row.enabled ? "已启用" : "已停用",
  currency: row.prices.map(p => p.currency_code),
  amount: row.prices.map(p => formatAmount(p.unit_price)),
  basis: row.prices.map(p => p.tax_included ? "含税" : "未税"),
  rate: row.prices.map(p => formatQty(p.tax_rate) + "%"),
  benchmark: data.value[row.product_code]?.quote.includedPrice,
  offers: data.value[row.product_code]?.suppliers.filter(o => o.mappingId === row.id && o.percent != null)
})));
// A column filter must never leave invisible targets selected for a price change.
watch(eligible, ids => {
  const visible = selected.value.filter(id => ids.includes(id));
  if (visible.length !== selected.value.length) selected.value = visible;
});
</script>
<template>
  <TableCore :loading="loading" ref="grid" fill-last class="master-grid price-grid" :test-id="supplier ? 'supplier-prices' : 'customer-prices'"
    :columns="columns" :rows="display" :row-key="row => row.id" filter-scope="本页"
    :cell-title="(row,col) => String(row[col.key] ?? '')">
    <template #header-extra="{ column }">
      <input v-if="column.key==='selection'" aria-label="全选当前页可见可调行" type="checkbox"
        :checked="all" :indeterminate="!!selected.length && !all" :disabled="loading || !eligible.length" @change="toggleAll">
    </template>
    <template #cell="{row,column}">
      <input v-if="column.key==='selection'" type="checkbox" v-model="selected" :value="row.id"
        :disabled="!row.enabled || !row.prices.length || loading" :aria-label="'选择'+row.partner_product_code">
      <StatusBadge v-else-if="column.key==='status'" appearance="text" :status="row.status" />
      <template v-else-if="column.key==='amount'">
        <div class="price-line" v-for="(p,i) in row.prices" :key="p.currency_code">
          <BillNumberCopy :bill-no="String(p.unit_price)" label="单价" :compact="false">{{ row.amount[i] }}</BillNumberCopy>
        </div>{{ row.prices.length ? "" : "未定价" }}
      </template>
      <template v-else-if="Array.isArray(row[column.key])">
        <div class="price-line" v-for="(text,i) in row[column.key]" :key="i">{{ text }}</div>
      </template>
      <template v-else-if="column.key==='product_name'">{{ row.product_name }}
        <div class="benchmark" v-if="row.benchmark">目标含税 {{ formatAmount(row.benchmark) }}
          <div v-for="o in row.offers" :key="o.mappingId" :class="{'over-cost':high(o.difference)}">超标率 {{o.percent}}%</div>
        </div>
      </template>
      <div v-else-if="column.key==='actions'" class="grid-actions"><slot :row="row" /></div>
      <template v-else><template v-if="column.key==='partner_product_code' && row.is_default"><span class="sr-only">默认</span><ControlIcon name="star" /></template>{{ row[column.key] }}</template>
    </template>
    <template #overlay><AppEmpty variant="table" v-if="!rows.length" class="query-empty">暂无对照</AppEmpty></template>
  </TableCore>
</template>
<style scoped>
.price-line { height:30px; line-height:30px; font-variant-numeric:tabular-nums }
.price-line :deep(.bill-number-copy) { max-width:100% }
.price-line :deep(.app-button__label) { overflow:hidden; text-overflow:ellipsis }
.benchmark { color:#325488; line-height:18px; white-space:normal }
.price-grid :deep(input[type=checkbox]) { width:15px; height:15px; margin:auto; min-width:0 }
</style>
