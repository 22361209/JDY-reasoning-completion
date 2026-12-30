<script setup lang="ts">
import AppLoading from "../../../components/ui/AppLoading.vue"
import { formatDateTime } from "../../../shared/ui-constitution/dateFormat"
import { normalizeDateInput } from "../../../components/billCalendar";
import BillDate from "../../../components/BillDate.vue";
import { ref, watch } from "vue";
import { currencies, type Audit } from "../../../services/partnerMaterialPriceApi";
const props = defineProps<{ history: Audit[]; batch: string; loading: boolean; more: boolean; error: string }>();
const emit = defineEmits<{ query: [params: string] }>();
const source = ref(props.batch ? "BATCH" : ""), currencyCode = ref(""), batchId = ref(props.batch), fromDate = ref(""), toDate = ref("");
const labels: Record<string,string> = { MANUAL: "手工", BATCH: "批量调价", IMPORT: "Excel 导入" };
function load(cursor = "") {
  if ([fromDate.value, toDate.value].some(date => date && date !== normalizeDateInput(date))) return;
  const params = { source: source.value, currencyCode: currencyCode.value, batchId: batchId.value, fromDate: fromDate.value, toDate: toDate.value, cursor };
  emit("query", new URLSearchParams(Object.entries(params).filter(([,v]) => v)).toString());
}
watch([source,currencyCode,batchId,fromDate,toDate], () => load(), { immediate: true });
</script>
<template>
  <fieldset :disabled="loading">
    <label>从 <BillDate v-model="fromDate" /></label><label>至 <BillDate v-model="toDate" /></label>
    <select v-model="source"><option value="">全部来源</option><option v-for="(label,key) in labels" :key="key" :value="key">{{ label }}</option></select>
    <select v-model="currencyCode"><option value="">全部币种</option><option v-for="c in currencies" :key="c">{{ c }}</option></select>
    <button class="uc-btn" type="button" v-if="batchId" @click="batchId=''">清除批次筛选</button>
    <button class="uc-btn" type="button" @click="load()">查询</button>
  </fieldset>
  <AppLoading v-if="loading" label="加载中" /><p v-else-if="!history.length && !error">暂无调价记录</p>
  <article v-for="a in history" :key="a.cursor">
    {{ formatDateTime(a.operated_at) }} · {{ a.operator_name }} · {{ Object.hasOwn(labels,a.source) ? labels[a.source] : "其他" }} · {{ a.partner_product_code }}
    <button class="uc-btn" type="button" v-if="a.batch_id" @click="batchId=a.batch_id">{{ a.batch_no }}</button><br>
    {{ a.currency_code }} {{ a.old_unit_price === null ? "未定价" : a.old_unit_price + (a.old_tax_included ? " 含税 " : " 未税 ") + a.old_tax_rate + "%" }}
    → {{ a.new_unit_price }} {{ a.new_tax_included ? "含税" : "未税" }} {{ a.new_tax_rate }}%<br>{{ a.reason }}
  </article>
  <button class="uc-btn" v-if="more" :disabled="loading" type="button" @click="load(history[history.length-1].cursor)">更早记录</button>
</template>
