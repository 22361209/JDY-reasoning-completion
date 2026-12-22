<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { partnerMaterialPriceApi, type Side, type Choice, type Mapping, type Audit } from "../../../services/partnerMaterialPriceApi";

const props = defineProps<{ side: Side; account: string; manage: boolean }>();
const emit = defineEmits<{ dirty: [value: boolean] }>();
const owner = props.side === "customer" ? "客户" : "供应商";
const rows = ref<Mapping[]>([]), partners = ref<Choice[]>([]), products = ref<Choice[]>([]), history = ref<Audit[]>([]);
const query = ref(""), enabled = ref(""), page = ref(1), error = ref(""), saving = ref(false);
const partner = ref(""), product = ref(""), code = ref(""), name = ref(""), remark = ref("");
const mode = ref<"new" | "price" | "edit" | "audit" | "">("");
const current = ref<Mapping>();
const currencies = ["CNY", "USD", "EUR", "HKD", "JPY", "GBP"];
const currency = ref("CNY"), amount = ref(""), rate = ref("13"), included = ref(false), zero = ref(false), reason = ref("");
const more = ref(false);
const sourceLabels: Record<string, string> = { MANUAL: "手工", BATCH: "批量调价", IMPORT: "Excel 导入" };
const isZeroDecimal = (v: string) => /^0+(?:\.0+)?$/.test(v.trim());
type DraftPrice = { unitPrice: string; taxRate: string; taxIncluded: boolean; reason: string; confirmZeroPrice: boolean };
const initial = ref<(DraftPrice & { currency: string; key: string })[]>([]);
function initialPrice() {
  return { currency: currencies.find(c => !initial.value.some(line => line.currency === c)) ?? "",
    key: crypto.randomUUID(), unitPrice: "", taxRate: "13", taxIncluded: false, reason: "", confirmZeroPrice: false };
}

const draft = computed(() => {
  switch (mode.value) {
    case "new": return JSON.stringify([partner.value, product.value, code.value, name.value, remark.value, initial.value]);
    case "price": return JSON.stringify([amount.value, rate.value, included.value, zero.value, reason.value]);
    case "edit": return JSON.stringify([name.value, remark.value]);
    default: return "";
  }
});
const original = ref("");
const isDirty = computed(() => draft.value !== original.value);
watch(isDirty, value => emit("dirty", value));
const discard = () => !saving.value && (!isDirty.value || window.confirm("尚有未保存的修改，确定放弃吗？"));
const message = (e: unknown) => e instanceof Error ? e.message : "操作失败，请重试";

function readChannel() {
  let serial = 0;
  let controller: AbortController | undefined;
  const loading = ref(false);
  function cancel() {
    serial++;
    controller?.abort();
    loading.value = false;
  }
  async function get<T>(path: string, apply: (data: T) => void, failed: string = "") {
    cancel();
    const revision = serial;
    controller = new AbortController();
    loading.value = true;
    try {
      const data = await partnerMaterialPriceApi(props.side, props.account, controller.signal)<T>(path);
      if (revision === serial) apply(data);
    } catch (e) {
      if (revision === serial) error.value = failed || message(e);
    } finally {
      if (revision === serial) loading.value = false;
    }
  }
  return { cancel, get, loading };
}
const listRead = readChannel(), partnerRead = readChannel(), productRead = readChannel(), auditRead = readChannel();
const loading = listRead.loading, auditLoading = auditRead.loading;
const choosing = computed(() => partnerRead.loading.value || productRead.loading.value);
const writes = new AbortController();
const request = partnerMaterialPriceApi(props.side, props.account, writes.signal);
function cancelReads() {
  for (const channel of [listRead, partnerRead, productRead, auditRead]) channel.cancel();
}
onBeforeUnmount(() => { cancelReads(); writes.abort(); emit("dirty", false); });

function load(n: number, saved = false) {
  if (saving.value && !saved) return;
  error.value = "";
  const params = new URLSearchParams({ q: query.value, page: String(n) });
  if (enabled.value) params.set("enabled", enabled.value);
  return listRead.get<Mapping[]>("mappings?" + params, data => {
    rows.value = data;
    page.value = n;
  }, saved ? "保存已成功，列表刷新失败，请勿重复提交" : "");
}
function clearDrawer() {
  cancelReads();
  mode.value = "";
  original.value = "";
  error.value = "";
  current.value = undefined;
}
function close() {
  if (discard()) clearDrawer();
}
function options(productsOnly: boolean, q = "") {
  if (!props.manage || saving.value) return;
  error.value = "";
  const read = productsOnly ? productRead : partnerRead;
  return read.get<Choice[]>("options?products=" + productsOnly + "&q=" + encodeURIComponent(q), list => {
    if (productsOnly) { products.value = list; product.value = ""; }
    else { partners.value = list; partner.value = ""; }
  });
}
function create() {
  if (!props.manage || !discard()) return;
  clearDrawer();
  initial.value = [];
  partner.value = product.value = code.value = name.value = remark.value = "";
  mode.value = "new";
  original.value = draft.value;
  void options(false);
  void options(true);
}
function edit(row: Mapping) {
  if (!props.manage || !discard()) return;
  clearDrawer();
  current.value = row;
  mode.value = "edit";
  name.value = row.partner_product_name ?? "";
  remark.value = row.remark ?? "";
  original.value = draft.value;
}
function resetPrice() {
  error.value = "";
  const p = current.value?.prices.find(x => x.currency_code === currency.value);
  amount.value = p?.unit_price ?? "";
  rate.value = String(p?.tax_rate ?? 13);
  included.value = p?.tax_included ?? false;
  zero.value = false;
  reason.value = "";
  original.value = draft.value;
}
function switchCurrency(event: Event) {
  const select = event.target as HTMLSelectElement;
  if (!props.manage || !discard()) { select.value = currency.value; return; }
  currency.value = select.value;
  resetPrice();
}
function price(row: Mapping) {
  if (!props.manage || !discard()) return;
  clearDrawer();
  current.value = row;
  currency.value = "CNY";
  mode.value = "price";
  resetPrice();
}
const requests = new Map<string, { signature: string; id: string }>();
function priceBody(key: string, line: DraftPrice, expectedVersion: number | null, context: string) {
  if (!/^\d{1,12}(?:\.\d{1,6})?$/.test(line.unitPrice)) throw new Error("单价最多 12 位整数、6 位小数");
  if (!/^(?:100(?:\.0{1,4})?|\d{1,2}(?:\.\d{1,4})?)$/.test(line.taxRate)) throw new Error("税率须在 0 到 100 之间，最多 4 位小数");
  if (!line.reason.trim()) throw new Error("请填写调价原因");
  const confirmZeroPrice = isZeroDecimal(line.unitPrice) && line.confirmZeroPrice;
  if (isZeroDecimal(line.unitPrice) && !confirmZeroPrice) throw new Error("请确认零价");
  const body = { unitPrice: line.unitPrice, taxRate: line.taxRate, taxIncluded: line.taxIncluded,
    reason: line.reason.trim(), confirmZeroPrice, expectedVersion };
  const signature = JSON.stringify([context, body]);
  const cached = requests.get(key);
  const requestId = cached?.signature === signature ? cached.id : crypto.randomUUID();
  requests.set(key, { signature, id: requestId });
  return { ...body, requestId };
}
async function write(action: () => Promise<unknown>, another = false, targetPage = 1) {
  if (!props.manage || saving.value) return;
  saving.value = true;
  error.value = "";
  cancelReads();
  try {
    try { await action(); }
    catch (e) { if (!writes.signal.aborted) error.value = message(e); return; }
    if (writes.signal.aborted) return;
    requests.clear();
    if (mode.value === "new") query.value = enabled.value = "";
    if (another) {
      code.value = name.value = remark.value = "";
      initial.value = [];
      original.value = draft.value;
    } else clearDrawer();
    await load(targetPage, true);
  } finally { saving.value = false; }
}
function save(another = false) {
  if (!props.manage || saving.value || choosing.value) return;
  if (mode.value === "new") {
    void write(async () => {
      if (!partner.value || !product.value) throw new Error("请选择往来方和我方物料");
      if (!code.value.trim() || code.value.length > 120) throw new Error("请填写不超过 120 个字符的对方编码");
      const prices = Object.fromEntries(initial.value.map(line => [line.currency,
        priceBody(line.key, line, null, JSON.stringify([partner.value, product.value, code.value, line.currency]))]));
      if (Object.keys(prices).length !== initial.value.length) throw new Error("同一编码不能重复录入同币种的价格");
      return request("mappings", "POST", { prices, partnerId: partner.value, productId: product.value,
        partnerProductCode: code.value, partnerProductName: name.value, remark: remark.value });
    }, another);
  } else if (current.value && mode.value === "edit") {
    patch(current.value, { partnerProductName: name.value, remark: remark.value });
  } else if (current.value && mode.value === "price") {
    const path = "mappings/" + current.value.id + "/prices/" + currency.value;
    const p = current.value.prices.find(x => x.currency_code === currency.value);
    void write(() => request(path, "PUT", priceBody("price", { unitPrice: amount.value, taxRate: rate.value,
      taxIncluded: included.value, confirmZeroPrice: zero.value, reason: reason.value }, p?.version ?? null, path)), false, page.value);
  }
}
function patch(row: Mapping, change: { enabled?: boolean; isDefault?: boolean; partnerProductName?: string; remark?: string }) {
  if (!props.manage || saving.value) return;
  if (change.enabled === false && !window.confirm("确定停用此对照吗？停用将清除默认设置，仍不能解除主档反审核限制。")) return;
  void write(() => request("mappings/" + row.id, "PATCH", { expectedVersion: row.version, ...change }), false, page.value);
}
function audit(row: Mapping, cursor = "") {
  if (!discard()) return;
  if (!cursor) { clearDrawer(); history.value = []; more.value = false; }
  error.value = "";
  current.value = row;
  mode.value = "audit";
  void auditRead.get<Audit[]>("audit?mappingId=" + row.id + (cursor ? "&cursor=" + cursor : ""), list => {
    history.value.push(...list);
    more.value = list.length === 50;
  });
}
void load(1);
</script>

<template>
  <section class="partner-page">
    <header>
      <strong>{{ owner }}物料与价格</strong>
      <small v-if="!manage">只读，仅可查询和查看审计</small>
      <select v-model="enabled" :disabled="saving" aria-label="启用状态" @change="load(1)">
        <option value="">全部状态</option><option value="true">启用</option><option value="false">停用</option>
      </select>
      <input v-model="query" :disabled="saving" placeholder="往来方、物料、对方编码" @keyup.enter="load(1)">
      <button :disabled="saving" @click="load(1)">查询</button>
      <button class="primary" :disabled="!manage || saving" @click="create">新建对照</button>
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
              <button v-if="manage" :disabled="saving" @click="edit(row)">编辑</button>
              <button :disabled="!manage || saving || !row.enabled" @click="price(row)">调价</button>
              <button :disabled="!manage || saving || !row.enabled || row.is_default" @click="patch(row, { isDefault: true })">设默认</button>
              <button :disabled="!manage || saving" @click="patch(row, { enabled: !row.enabled })">{{ row.enabled ? "停用" : "启用" }}</button>
              <button :disabled="saving" @click="audit(row)">审计</button>
            </td>
          </tr>
          <tr v-if="!rows.length"><td colspan="6">{{ loading ? "加载中…" : "暂无对照" }}</td></tr>
        </tbody>
      </table>
    </div>
    <footer><button :disabled="saving || page === 1" @click="load(page - 1)">上一页</button> 第 {{ page }} 页
      <button :disabled="saving || rows.length < 50" @click="load(page + 1)">下一页</button></footer>
    <div v-if="mode" class="shade">
      <form novalidate @submit.prevent="save(($event.submitter as HTMLButtonElement)?.value === 'another')">
        <strong>{{ mode === "new" ? "新建对照" : (mode === "audit" ? "价格审计 · " : mode === "edit" ? "编辑 · " : "调价 · ") + current?.partner_product_code }}</strong>
        <fieldset v-if="mode !== 'audit'" class="body" :disabled="saving || !manage">
        <template v-if="mode === 'new'">
          <input :placeholder="'搜索' + owner + '后按回车'" @keydown.enter.prevent="options(false, ($event.target as HTMLInputElement).value)">
          <select v-model="partner" required><option value="">选择{{ owner }}</option><option v-for="x in partners" :key="x.id" :value="x.id">{{ x.code }} · {{ x.name }}</option></select>
          <input placeholder="搜索我方物料后按回车" @keydown.enter.prevent="options(true, ($event.target as HTMLInputElement).value)">
          <select v-model="product" required><option value="">选择我方物料</option><option v-for="x in products" :key="x.id" :value="x.id">{{ x.code }} · {{ x.name }}</option></select>
          <input v-model="code" required maxlength="120" placeholder="对方编码">
          <input v-model="name" maxlength="240" placeholder="对方名称">
          <textarea v-model="remark" placeholder="备注" />
          <fieldset v-for="(line, index) in initial" :key="line.key">
            <legend>初始价格 {{ index + 1 }}</legend>
            <label>币种 <select v-model="line.currency"><option v-for="c in currencies" :key="c">{{ c }}</option></select></label>
            <label><input v-model="line.taxIncluded" type="checkbox"> 含税</label>
            <input v-model="line.unitPrice" @input="line.confirmZeroPrice = false" required :placeholder="line.taxIncluded ? '含税单价' : '单价'" pattern="[0-9]{1,12}(\.[0-9]{1,6})?">
            <label>税率（%） <input v-model="line.taxRate" required pattern="[0-9]{1,3}(\.[0-9]{1,4})?"></label>
            <label v-if="isZeroDecimal(line.unitPrice)"><input v-model="line.confirmZeroPrice" type="checkbox" required> 确认零价</label>
            <input v-model="line.reason" required placeholder="调价原因">
            <button type="button" @click="initial.splice(index, 1)">移除</button>
          </fieldset>
          <button v-if="initial.length < currencies.length" type="button" @click="initial.push(initialPrice())">添加币种价格</button>
        </template>
        <template v-else-if="mode === 'price'">
          <label>币种 <select :value="currency" @change="switchCurrency"><option v-for="c in currencies" :key="c">{{ c }}</option></select></label>
          <label>{{ included ? "含税单价" : "单价" }} <input v-model="amount" @input="zero = false" required pattern="[0-9]{1,12}(\.[0-9]{1,6})?"></label>
          <label><input v-model="included" type="checkbox"> 含税</label>
          <label>税率（%） <input v-model="rate" required pattern="[0-9]{1,3}(\.[0-9]{1,4})?"></label>
          <label v-if="isZeroDecimal(amount)"><input v-model="zero" type="checkbox" required> 确认零价</label>
          <input v-model="reason" required placeholder="调价原因">
        </template>
        <template v-else-if="mode === 'edit'">
          <input v-model="name" maxlength="240" placeholder="对方名称">
          <textarea v-model="remark" placeholder="备注" />
        </template>
        </fieldset>
        <template v-else>
          <p v-if="auditLoading" role="status">加载中…</p>
          <p v-if="!auditLoading && !history.length && !error">暂无调价记录</p>
          <article v-for="a in history" :key="a.cursor">
            {{ new Date(a.operated_at).toLocaleString() }} · {{ a.operator_name }} · {{ Object.hasOwn(sourceLabels, a.source) ? sourceLabels[a.source] : "其他" }}<br>
            {{ a.currency_code }} {{ a.old_unit_price === null ? "未定价" : a.old_unit_price + (a.old_tax_included ? " 含税 " : " 未税 ") + a.old_tax_rate + "%" }}
            → {{ a.new_unit_price }} {{ a.new_tax_included ? "含税" : "未税" }} {{ a.new_tax_rate }}%<br>{{ a.reason }}
          </article>
          <button v-if="more && current" :disabled="auditLoading" type="button" @click="audit(current, history[history.length - 1].cursor)">更早记录</button>
        </template>
        <p v-if="error" role="alert">{{ error }}</p>
        <footer>
          <button type="button" :disabled="saving" @click="close">关闭</button>
          <button v-if="mode !== 'audit'" class="primary" :disabled="saving || choosing || !manage">保存</button>
          <button v-if="mode === 'new'" value="another" :disabled="saving || choosing || !manage">保存并继续加码</button>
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
table { table-layout:fixed; min-width:1100px; width:100%; border-collapse:collapse; text-align:left }
td,th,article { padding:12px 8px; border-bottom:1px solid #e3eaf0; overflow-wrap:anywhere }
th { background:#f2f6fa; white-space:nowrap }
th:nth-child(4) { width:25% }
td:nth-child(4) { white-space:nowrap; font-variant-numeric:tabular-nums }
th:nth-child(5) { width:7% }
th:last-child { width:29% }
td button { margin:2px; padding:5px 7px }
.shade { position:absolute; inset:0; display:flex; justify-content:flex-end; background:#10243a33; z-index:3 }
fieldset { display:flex; gap:10px; flex-wrap:wrap; border:1px solid #d1dbe6; border-radius:6px }
fieldset:not(.body) input:not([type=checkbox]) { width:130px }
fieldset.body { border:0; padding:0; margin:0; flex-direction:column; flex-wrap:nowrap; min-width:0 }
textarea { font:inherit; min-height:72px; padding:8px; border:1px solid #d1dbe6; border-radius:4px }
form { width:min(460px,100%); overflow:auto; display:flex; flex-direction:column; gap:16px; padding:24px; background:white; box-shadow:-4px 0 20px #10243a15 }
[role=alert] { color:#ae2d23 }
</style>
