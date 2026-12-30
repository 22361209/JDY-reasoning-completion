<script setup lang="ts">
import AppEmpty from "../../../components/ui/AppEmpty.vue"
import ActionBar from "../../../components/ActionBar.vue"
import { defineAction } from "../../../components/actions/actionRegistry"
import AppSearchTagInput from "../../../components/ui/AppSearchTagInput.vue"
import AppSearchEmpty from "../../../components/ui/AppSearchEmpty.vue"
import { searchParams } from "../../../components/ui/searchTerms.ts"
import { formatAmount, formatQty } from "../../shell/formatters";
import StandardListPage from "../../../components/StandardListPage.vue";
import TableCore from "../../../components/table/TableCore.vue";
import { masterColumns } from "../masterGrid";
import { computed, ref, watch, onBeforeUnmount } from "vue";
import { currencies, partnerMaterialPriceApi, type Choice, type CompareRow, type Side } from "../../../services/partnerMaterialPriceApi";
const searchBox = ref<InstanceType<typeof AppSearchTagInput>>()
const props = defineProps<{ side: Side; account: string }>();
const items = ref<Choice[]>([]), rows = ref<CompareRow[]>([]);
const q = ref<string[]>([]), product = ref(""), currency = ref("CNY"), basis = ref("EXCLUDED"), sort = ref("ASC"), page = ref(1);
const error = ref(""), loading = ref(false);
let controller: AbortController | undefined, serial = 0;
async function load(search = false, n = 1) {
  controller?.abort();
  controller = new AbortController();
  const revision = ++serial, api = partnerMaterialPriceApi(props.side, props.account, controller.signal);
  error.value = "";
  rows.value = [];
  page.value = n;
  loading.value = true;
  try {
    if (search) {
      items.value = [];
      product.value = "";
      const options = await api<Choice[]>("options?products=true&" + searchParams(q.value));
      if (revision === serial) items.value = options;
    } else if (product.value) {
      const result = await api<CompareRow[]>("compare?" + new URLSearchParams({ productId: product.value, currencyCode: currency.value,
        taxBasis: basis.value, sortDir: sort.value, page: String(n), size: "50" }));
      if (revision === serial) { rows.value = result; page.value = n; }
    }
  } catch (e) { if (revision === serial) error.value = (e as Error).message; }
  finally { if (revision === serial) loading.value = false; }
}
watch([currency,basis,sort,product], () => { if (product.value) void load(); });
onBeforeUnmount(() => { serial++; controller?.abort(); });
void load(true);
const owner = props.side === "customer" ? "客户" : "供应商";
const columns = computed(() => masterColumns(
  ["partnerName",owner,190], ["partnerProductCode",owner+"料号",150], ["unit","单位",78],
  ["original","原始单价",136,"right"], ["rate","税率",86,"right"],
  ["price",(basis.value === "INCLUDED" ? "统一含税单价" : "统一未税单价")+"（"+currency.value+"）",184,"right"]
));
const display = computed(() => rows.value.map(r => ({
  ...r, original: r.priceMissing ? "—" : formatAmount(r.unitPrice) + (r.taxIncluded ? " 含税" : " 未税"),
  rate: r.priceMissing ? "—" : formatQty(r.taxRate) + "%",
  price: r.priceMissing ? "缺价" : formatAmount(r.normalizedComparePrice)
})));
</script>
<template>
  <StandardListPage class="query-page" title="按物料比价" :detail="false" :switchable="false"
    :busy="loading" :page="page" :pages="page + Number(rows.length === 50)" :left-tree="false"
    :pagination="{prefix:side+'-compare',count:rows.length,size:50,sizes:[]}" @page="load(false,$event)">
  <template #filters><header class="query-tools">
    <AppSearchTagInput ref="searchBox" v-model="q" aria-label="搜索物料" placeholder="搜索物料" @query="load(true)" />
    <ActionBar desk :actions="[defineAction('query', { enabled: !loading, run: () => searchBox?.submit() })]" />
    <select v-model="product"><option disabled value="">选择物料</option><option v-for="p in items" :key="p.id" :value="p.id">{{ p.code }} · {{ p.name }}</option></select>
    <select v-model="currency"><option v-for="c in currencies" :key="c">{{ c }}</option></select>
    <select v-model="basis"><option value="EXCLUDED">未税</option><option value="INCLUDED">含税</option></select>
    <select v-model="sort"><option value="ASC">升序</option><option value="DESC">降序</option></select>
  </header></template>
  <TableCore :loading="loading" fill-last class="master-grid" :test-id="side+'-compare'" :columns="columns" :rows="display"
    :row-key="r => r.mappingId" filter-scope="本页">
    <template #cell="{row,column}">{{ row[column.key] }}</template>
    <template #overlay><AppEmpty variant="table" v-if="!rows.length" class="query-empty">
      <AppSearchEmpty :terms="loading || error || items.length ? [] : q" @clear="searchBox?.clear()">
        {{ error || (!product ? "请选择物料进行比价" : "暂无比价对照") }}
      </AppSearchEmpty>
    </AppEmpty></template>
  </TableCore>
  </StandardListPage>
</template>
