<script setup lang="ts">
import { ref, onBeforeUnmount } from "vue";
import { partnerMaterialPriceApi, type Side, type Choice, type Mapping, type Audit } from "../../../services/partnerMaterialPriceApi";

const props = defineProps<{ side: Side; account: string; manage: boolean }>();
const emit = defineEmits<{ dirty: [value: boolean] }>();
const owner = props.side === "customer" ? "客户" : "供应商";
const controller = new AbortController();
const request = partnerMaterialPriceApi(props.side, props.account, controller.signal);
const rows = ref<Mapping[]>([]), partners = ref<Choice[]>([]), products = ref<Choice[]>([]), history = ref<Audit[]>([]);
const query = ref(""), page = ref(1), error = ref(""), busy = ref(false);
const partner = ref(""), product = ref(""), code = ref(""), name = ref("");
const mode = ref<"new" | "price" | "audit" | "">("");
const current = ref<Mapping>();
const currencies = ["CNY", "USD", "EUR", "HKD", "JPY", "GBP"];
const initial = ref<ReturnType<typeof initialPrice>[]>([]);
function initialPrice() {
  const code: string = currencies.find(c => !initial.value.some(line => line.currency === c)) ?? "";
  return { currency: code, unitPrice: "", taxRate: "13", taxIncluded: false, reason: "",
    requestId: crypto.randomUUID(), confirmZeroPrice: false };
}
const currency = ref("CNY"), amount = ref(""), rate = ref("13"), included = ref(false), zero = ref(false), reason = ref("");
let revision = 0;
let requestId = crypto.randomUUID();
onBeforeUnmount(() => { revision++; controller.abort(); });

async function run(work: () => Promise<void>) {
  if (busy.value) return;
  busy.value = true;
  error.value = "";
  try { await work(); }
  catch (e) { if (!controller.signal.aborted) error.value = e instanceof Error ? e.message : "操作失败"; }
  finally { busy.value = false; }
}
async function load(n: number) {
  const stamp = ++revision;
  const data = await request<Mapping[]>("mappings?q=" + encodeURIComponent(query.value) + "&page=" + n);
  if (stamp === revision) { rows.value = data; page.value = n; }
}
function close() {
  mode.value = "";
  emit("dirty", false);
  error.value = "";
}
async function options(productsOnly: boolean, q = "") {
  const list = await request<Choice[]>("options?products=" + productsOnly + "&q=" + encodeURIComponent(q));
  if (productsOnly) { products.value = list; product.value = ""; }
  else { partners.value = list; partner.value = ""; }
}
function create() {
  void run(async () => {
    await Promise.all([options(false), options(true)]);
    initial.value = [];
    code.value = name.value = "";
    mode.value = "new";
    emit("dirty", true);
  });
}
function resetPrice() {
  const p = current.value?.prices.find(x => x.currency_code === currency.value);
  amount.value = p?.unit_price ?? "";
  rate.value = String(p?.tax_rate ?? 13);
  included.value = p?.tax_included ?? false;
  zero.value = false;
  reason.value = "";
  requestId = crypto.randomUUID();
}
function price(row: Mapping) {
  current.value = row;
  currency.value = "CNY";
  resetPrice();
  mode.value = "price";
  emit("dirty", true);
}
function save(another = false) {
  void run(async () => {
    if (mode.value === "new") {
      const prices = Object.fromEntries(initial.value.map(({ currency, ...price }) => [currency, price]));
      if (Object.keys(prices).length !== initial.value.length) throw new Error("同一编码不能重复录入同币种的价格");
      await request("mappings", "POST", { prices, partnerId: partner.value, productId: product.value,
        partnerProductCode: code.value, partnerProductName: name.value });
      query.value = "";
      if (another) {
        code.value = name.value = "";
        initial.value = [];
        await load(1);
        return;
      }
    } else if (mode.value === "price" && current.value) {
      const p = current.value.prices.find(x => x.currency_code === currency.value);
      await request("mappings/" + current.value.id + "/prices/" + currency.value, "PUT", {
        unitPrice: amount.value, taxRate: rate.value, taxIncluded: included.value, confirmZeroPrice: zero.value,
        expectedVersion: p?.version ?? null, requestId, reason: reason.value
      });
    }
    close();
    await load(1);
  });
}
function patch(row: Mapping, change: object) {
  void run(async () => {
    await request("mappings/" + row.id, "PATCH", { expectedVersion: row.version, ...change });
    await load(page.value);
  });
}
function audit(row: Mapping, cursor = "") {
  void run(async () => {
    const list = await request<Audit[]>("audit?mappingId=" + row.id + (cursor ? "&cursor=" + cursor : ""));
    history.value = list;
    current.value = row;
    mode.value = "audit";
  });
}
void run(() => load(1));
</script>

<template>
  <section class="partner-page">
    <header>
      <strong>{{ owner }}物料与价格</strong>
      <input v-model="query" placeholder="往来方、物料、对方编码" @keyup.enter="run(() => load(1))">
      <button :disabled="busy" @click="run(() => load(1))">查询</button>
      <button class="primary" :disabled="!manage || busy" @click="create">新建对照</button>
    </header>
    <p v-if="error && !mode" role="alert">{{ error }}</p>
    <div class="grid">
      <table>
        <thead><tr><th>{{ owner }}</th><th>我方物料</th><th>对方编码及名称</th><th>当前单价</th><th>状态</th><th>操作</th></tr></thead>
        <tbody>
          <tr v-for="row in rows" :key="row.id">
            <td>{{ row.partner_name }}</td><td>{{ row.product_code }} · {{ row.product_name }}</td>
            <td>{{ row.partner_product_code }} {{ row.partner_product_name }}</td>
            <td><div v-for="p in row.prices" :key="p.currency_code">{{ p.currency_code }} {{ p.unit_price }} · {{ p.tax_included ? "含税" : "未税" }} {{ p.tax_rate }}%</div>{{ row.prices.length ? "" : "未定价" }}</td>
            <td>{{ row.is_default ? "默认" : row.enabled ? "启用" : "停用" }}</td>
            <td>
              <button :disabled="!manage || busy || !row.enabled" @click="price(row)">调价</button>
              <button :disabled="!manage || busy || !row.enabled || row.is_default" @click="patch(row, { isDefault: true })">设默认</button>
              <button :disabled="!manage || busy" @click="patch(row, { enabled: !row.enabled })">{{ row.enabled ? "停用" : "启用" }}</button>
              <button :disabled="busy" @click="audit(row)">审计</button>
            </td>
          </tr>
          <tr v-if="!rows.length"><td colspan="6">{{ busy ? "加载中…" : "暂无对照" }}</td></tr>
        </tbody>
      </table>
    </div>
    <footer><button :disabled="busy || page === 1" @click="run(() => load(page - 1))">上一页</button> 第 {{ page }} 页
      <button :disabled="busy || rows.length < 50" @click="run(() => load(page + 1))">下一页</button></footer>
    <div v-if="mode" class="shade">
      <form @submit.prevent="save(($event.submitter as HTMLButtonElement)?.value === 'another')">
        <strong>{{ mode === "new" ? "新建对照" : (mode === "audit" ? "价格审计 · " : "调价 · ") + current?.partner_product_code }}</strong>
        <template v-if="mode === 'new'">
          <input :placeholder="'搜索' + owner + '后按回车'" @keydown.enter.prevent="run(() => options(false, ($event.target as HTMLInputElement).value))">
          <select v-model="partner" required><option value="">选择{{ owner }}</option><option v-for="x in partners" :key="x.id" :value="x.id">{{ x.code }} · {{ x.name }}</option></select>
          <input placeholder="搜索我方物料后按回车" @keydown.enter.prevent="run(() => options(true, ($event.target as HTMLInputElement).value))">
          <select v-model="product" required><option value="">选择我方物料</option><option v-for="x in products" :key="x.id" :value="x.id">{{ x.code }} · {{ x.name }}</option></select>
          <input v-model="code" required maxlength="120" placeholder="对方编码">
          <input v-model="name" maxlength="240" placeholder="对方名称">
          <fieldset v-for="(line, index) in initial" :key="line.requestId">
            <legend>初始价格 {{ index + 1 }}</legend>
            <label>币种 <select v-model="line.currency"><option v-for="c in currencies" :key="c">{{ c }}</option></select></label>
            <label><input v-model="line.taxIncluded" type="checkbox"> 含税</label>
            <input v-model="line.unitPrice" required :placeholder="line.taxIncluded ? '含税单价' : '单价'" pattern="[0-9]{1,12}(\.[0-9]{1,6})?">
            <label>税率（%） <input v-model="line.taxRate" required pattern="[0-9]{1,3}(\.[0-9]{1,4})?"></label>
            <label v-if="line.unitPrice && Number(line.unitPrice) === 0"><input v-model="line.confirmZeroPrice" type="checkbox" required> 确认零价</label>
            <input v-model="line.reason" required placeholder="调价原因">
            <button type="button" @click="initial.splice(index, 1)">移除</button>
          </fieldset>
          <button v-if="initial.length < currencies.length" type="button" @click="initial.push(initialPrice())">添加币种价格</button>
        </template>
        <template v-else-if="mode === 'price'">
          <label>币种 <select v-model="currency" @change="resetPrice"><option v-for="c in currencies" :key="c">{{ c }}</option></select></label>
          <label>{{ included ? "含税单价" : "单价" }} <input v-model="amount" required pattern="[0-9]{1,12}(\.[0-9]{1,6})?"></label>
          <label><input v-model="included" type="checkbox"> 含税</label>
          <label>税率（%） <input v-model="rate" required pattern="[0-9]{1,3}(\.[0-9]{1,4})?"></label>
          <label v-if="amount && Number(amount) === 0"><input v-model="zero" type="checkbox" required> 确认零价</label>
          <input v-model="reason" required placeholder="调价原因">
        </template>
        <template v-else>
          <p v-if="!history.length">暂无调价记录</p>
          <article v-for="a in history" :key="a.cursor">
            {{ new Date(a.operated_at).toLocaleString() }} · {{ a.operator_name }} · {{ a.source === "MANUAL" ? "手工" : a.source }}<br>
            {{ a.currency_code }} {{ a.old_unit_price === null ? "未定价" : a.old_unit_price + (a.old_tax_included ? " 含税 " : " 未税 ") + a.old_tax_rate + "%" }}
            → {{ a.new_unit_price }} {{ a.new_tax_included ? "含税" : "未税" }} {{ a.new_tax_rate }}%<br>{{ a.reason }}
          </article>
          <button v-if="history.length === 50 && current" type="button" @click="audit(current, history[49].cursor)">更早记录</button>
        </template>
        <p v-if="error" role="alert">{{ error }}</p>
        <footer>
          <button type="button" :disabled="busy" @click="close">关闭</button>
          <button v-if="mode !== 'audit'" class="primary" :disabled="busy || !manage">保存</button>
          <button v-if="mode === 'new'" value="another" :disabled="busy || !manage">保存并继续加码</button>
        </footer>
      </form>
    </div>
  </section>
</template>

<style scoped>
.partner-page { position:relative; padding:18px; background:white; min-width:0; height:100%; overflow:auto; font-size:14px; color:#23364b }
header,footer { display:flex; align-items:center; gap:10px; padding:12px 0 }
header strong { margin-right:18px }
button,input,select { font:inherit; padding:6px 10px; background:white; color:inherit; border:1px solid #d1dbe6; border-radius:4px; max-width:100% }
button { cursor:pointer; color:#1569b4 }
.primary { background:#166cbe; color:white; border-color:#166cbe }
button:disabled { opacity:.48; cursor:default }
.grid { overflow:auto }
table { table-layout:fixed; width:100%; border-collapse:collapse; text-align:left }
td,th,article { padding:12px 8px; border-bottom:1px solid #e3eaf0; overflow-wrap:anywhere }
th { background:#f2f6fa; white-space:nowrap }
th:nth-child(4) { width:23% }
th:nth-child(5) { width:7% }
th:last-child { width:26% }
td button { margin:2px; padding:5px 7px }
.shade { position:absolute; inset:0; display:flex; justify-content:flex-end; background:#10243a33; z-index:3 }
fieldset { display:flex; gap:10px; flex-wrap:wrap; border:1px solid #d1dbe6; border-radius:6px }
fieldset input:not([type=checkbox]) { width:130px }
form { width:min(460px,100%); overflow:auto; display:flex; flex-direction:column; gap:16px; padding:24px; background:white; box-shadow:-4px 0 20px #10243a15 }
[role=alert] { color:#ae2d23 }
</style>
