<script setup lang="ts">
import { formatAmount, formatQty } from "../../shell/formatters";
import { ref, watch, onBeforeUnmount } from "vue";
import { currencies, partnerMaterialPriceApi, type Choice, type CompareRow, type Side } from "../../../services/partnerMaterialPriceApi";
const props = defineProps<{ side: Side; account: string }>();
const items = ref<Choice[]>([]), rows = ref<CompareRow[]>([]);
const q = ref(""), product = ref(""), currency = ref("CNY"), basis = ref("EXCLUDED"), sort = ref("ASC"), page = ref(1);
const error = ref(""), loading = ref(false);
let controller: AbortController | undefined, serial = 0;
async function load(search = false, n = 1) {
  controller?.abort();
  controller = new AbortController();
  const revision = ++serial, api = partnerMaterialPriceApi(props.side, props.account, controller.signal);
  error.value = "";
  rows.value = [];
  loading.value = true;
  try {
    if (search) {
      items.value = [];
      product.value = "";
      const options = await api<Choice[]>("options?products=true&q=" + encodeURIComponent(q.value));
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
</script>
<template>
  <header>
    <input v-model="q" placeholder="搜索物料后回车" @keyup.enter="load(true)">
    <select v-model="product"><option disabled value="">选择物料</option><option v-for="p in items" :key="p.id" :value="p.id">{{ p.code }} · {{ p.name }}</option></select>
    <select v-model="currency"><option v-for="c in currencies" :key="c">{{ c }}</option></select>
    <select v-model="basis"><option value="EXCLUDED">未税</option><option value="INCLUDED">含税</option></select>
    <select v-model="sort"><option value="ASC">升序</option><option value="DESC">降序</option></select>
  </header>
  <p v-if="loading" role="status">加载中…</p>
  <p v-else-if="error" role="alert">{{ error }}</p>
  <p v-else-if="!product">请选择物料进行比价</p>
  <div v-else-if="product" class="grid"><table>
    <thead><tr><th>{{ side === "customer" ? "客户" : "供应商" }}</th><th>{{ side === "customer" ? "客户料号" : "供应商料号" }}</th><th>单位</th><th>原始单价</th><th>税率</th><th>{{ basis === "INCLUDED" ? "统一含税单价" : "统一未税单价" }}（{{ currency }}）</th></tr></thead>
    <tbody><tr v-if="!rows.length"><td colspan="6">暂无比价对照</td></tr><tr v-for="r in rows" :key="r.mappingId"><td>{{ r.partnerName }}</td><td>{{ r.partnerProductCode }}</td><td>{{ r.unit }}</td>
      <td>{{ r.priceMissing ? "—" : formatAmount(r.unitPrice) + (r.taxIncluded ? " 含税" : " 未税") }}</td>
      <td>{{ r.priceMissing ? "—" : formatQty(r.taxRate) + "%" }}</td><td>{{ r.priceMissing ? "缺价" : formatAmount(r.normalizedComparePrice) }}</td></tr></tbody>
  </table>
  <footer><button :disabled="page===1" @click="load(false,page-1)">上一页</button>第 {{ page }} 页
    <button :disabled="rows.length<50" @click="load(false,page+1)">下一页</button></footer></div>
</template>
