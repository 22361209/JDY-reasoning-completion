<script setup lang="ts">
import FeedbackToast from "../../../components/FeedbackToast.vue";
import EntryRowActions from "../../../components/EntryRowActions.vue";
import { clientUuid } from "../../../services/clientUuid.ts";
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { priceReason, reasonPasteError, currencies, partnerMaterialPriceApi, type Side, type Choice, type Mapping, type Audit } from "../../../services/partnerMaterialPriceApi";

import PartnerPriceGrid from "./PartnerPriceGrid.vue";
import PartnerPriceCompareTab from "./PartnerPriceCompareTab.vue";
import PartnerPriceAdjustmentDialog from "./PartnerPriceAdjustmentDialog.vue";
import PartnerPriceAuditDrawer from "./PartnerPriceAuditDrawer.vue";

const props = defineProps<{ side: Side; account: string; manage: boolean; revision?: number }>();
const emit = defineEmits<{ import: []; dirty: [value: boolean] }>();
const owner = props.side === "customer" ? "客户" : "供应商";
const rows = ref<Mapping[]>([]), partners = ref<Choice[]>([]), products = ref<Choice[]>([]), history = ref<Audit[]>([]);
const query = ref(""), enabled = ref(""), page = ref(1), error = ref(""), saving = ref(false);
const partner = ref(""), product = ref(""), code = ref(""), name = ref(""), remark = ref("");
const mode = ref<"new" | "price" | "edit" | "audit" | "">("");
const current = ref<Mapping>();
const currency = ref("CNY"), amount = ref(""), rate = ref("13"), included = ref(false), zero = ref(false), reason = ref("");
const more = ref(false);
const selected = ref<string[]>([]), compare = ref(false), adjusting = ref(false);
const owners = ref<Choice[]>([]), filter = ref(""), search = ref(""), batch = ref("");
const wholeBatch = ref(false);
const sidebarError = ref("");
const sidebar = readChannel(sidebarError);
const sidebarLoading = sidebar.loading;
watch(compare, active => {
  error.value = sidebarError.value = "";
  if (active) { listRead.cancel(); sidebar.cancel(); }
  else { findOwners(); void load(page.value); }
});
function findOwners() {
  sidebarError.value = "";
  owners.value = [];
  void sidebar.get<Choice[]>("options?products=false&q=" + encodeURIComponent(search.value), list => owners.value = list);
}
function choose(id: string) {
  filter.value = id;
  void load(1);
}
function saved(id: string) {
  adjusting.value = false;
  batch.value = id;
  void load(page.value,true);
}
const isZeroDecimal = (v: string) => /^0+(?:\.0+)?$/.test(v.trim());
type DraftPrice = { unitPrice: string; taxRate: string; taxIncluded: boolean; reason: string; confirmZeroPrice: boolean };
const initial = ref<(DraftPrice & { currency: string; key: string })[]>([]);
function initialPrice() {
  return { currency: currencies.find(c => !initial.value.some(line => line.currency === c)) ?? "",
    key: clientUuid(), unitPrice: "", taxRate: "13", taxIncluded: false, reason: "", confirmZeroPrice: false };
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

function readChannel(failure = error) {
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
      if (revision === serial) failure.value = failed || message(e);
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
  for (const channel of [sidebar, listRead, partnerRead, productRead, auditRead]) channel.cancel();
}
onBeforeUnmount(() => { cancelReads(); writes.abort(); emit("dirty", false); });

watch(() => props.revision, () => { void load(1); });
function load(n: number, saved = false) {
  if (saving.value && !saved) return;
  error.value = "";
  const params = new URLSearchParams({ q: query.value, page: String(n) });
  selected.value = [];
  rows.value = [];
  if (filter.value) params.set("partnerId",filter.value);
  if (enabled.value) params.set("enabled", enabled.value);
  return listRead.get<Mapping[]>("mappings?" + params, data => {
    rows.value = data;
    page.value = n;
  }, saved ? "保存已成功，列表刷新失败，请勿重复提交" : "");
}
function clearDrawer() {
  for (const channel of [partnerRead, productRead, auditRead]) channel.cancel();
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
  const confirmZeroPrice = isZeroDecimal(line.unitPrice) && line.confirmZeroPrice;
  if (isZeroDecimal(line.unitPrice) && !confirmZeroPrice) throw new Error("请确认零价");
  const body = { unitPrice: line.unitPrice, taxRate: line.taxRate, taxIncluded: line.taxIncluded,
    reason: priceReason(line.reason), confirmZeroPrice, expectedVersion };
  const signature = JSON.stringify([context, body]);
  const cached = requests.get(key);
  const requestId = cached?.signature === signature ? cached.id : clientUuid();
  requests.set(key, { signature, id: requestId });
  return { ...body, requestId };
}
async function write(action: () => Promise<unknown>, another = false, targetPage = 1) {
  if (!props.manage || saving.value) return;
  saving.value = true;
  error.value = "";
  for (const channel of [listRead,partnerRead,productRead,auditRead]) channel.cancel();
  try {
    try { await action(); }
    catch (e) { if (!writes.signal.aborted) error.value = message(e); return; }
    if (writes.signal.aborted) return;
    requests.clear();
    if (mode.value === "new") { query.value = enabled.value = ""; filter.value = partner.value; }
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
      if (!partner.value || !product.value) throw new Error("请选择往来方和物料");
      if (!code.value.trim() || code.value.length > 120) throw new Error("请填写不超过 120 个字符的"+owner+"料号");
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
function audit(row?: Mapping) {
  if (!discard()) return;
  clearDrawer();
  current.value = row;
  mode.value = "audit";
}
function queryAudit(params: string) {
  const q = new URLSearchParams(params);
  wholeBatch.value = q.has("batchId");
  if (current.value && !q.has("batchId")) q.set("mappingId", current.value.id);
  if (!q.has("cursor")) { history.value = []; more.value = false; }
  error.value = "";
  void auditRead.get<Audit[]>("audit?" + q, list => {
    history.value.push(...list);
    more.value = list.length === 50;
  });
}
findOwners();
void load(1);
</script>

<template>
  <section class="partner-page">
    <nav :inert="adjusting || !!mode || saving">
      <button :aria-pressed="!compare" @click="compare=false">按{{ owner }}维护</button>
      <button :aria-pressed="compare" @click="compare=true">按物料比价</button>
    </nav>
    <PartnerPriceCompareTab v-if="compare" :side="side" :account="account" />
    <div v-else class="maintenance" :inert="adjusting || !!mode || saving">
    <aside>
      <input v-model="search" :placeholder="'搜索'+owner" @input="findOwners">
      <button :aria-pressed="!filter" @click="choose('')">全部往来方</button>
      <p v-if="sidebarLoading" role="status">加载中…</p>
      <p v-else-if="sidebarError" role="alert">{{ sidebarError }}</p>
      <p v-else-if="!owners.length">暂无往来方</p>
      <button v-for="o in owners" :key="o.id" :aria-pressed="filter===o.id" @click="choose(o.id)">{{ o.code }} · {{ o.name }}</button>
    </aside>
    <div style="min-width:0">
    <header :aria-label="owner + '物料与价格'">
      <small v-if="!manage">只读，仅可查询和查看审计</small>
      <select v-model="enabled" :disabled="saving" aria-label="启用状态" @change="load(1)">
        <option value="">全部状态</option><option value="true">启用</option><option value="false">停用</option>
      </select>
      <input v-model="query" :disabled="saving" :placeholder="owner + '、物料、' + owner + '料号'" @keyup.enter="load(1)">
      <button :class="{primary: !manage}" :disabled="saving" @click="load(1)">查询</button>
      <button v-if="manage" class="uc-btn" data-kind="create" :disabled="saving" @click="create">+ 新建对照</button>
      <button v-if="manage" :disabled="saving || !!mode" @click="emit('import')">批量导入</button>
      <button v-if="manage" :disabled="saving || loading || !selected.length" @click="adjusting=true">批量调价（{{ selected.length }}）</button>
      <button v-if="batch" @click="audit()">调价成功 · 查看批次审计</button>
    </header>
    <FeedbackToast v-if="!mode" :message="error" />
    <PartnerPriceGrid :supplier="side==='supplier'" v-model="selected" :rows="rows" :manage="manage" :loading="loading || saving" v-slot="{ row }">
      <template v-if="manage">
        <button :disabled="saving" @click="edit(row)">编辑</button>
        <button :disabled="saving || !row.enabled" @click="price(row)">调价</button>
        <AppButton>
          <template #menu>
            <button :disabled="saving || !row.enabled || row.is_default" @click="patch(row, { isDefault: true })">设默认</button>
            <button :disabled="saving" @click="audit(row)">审计</button>
            <hr>
            <button :disabled="saving" @click="patch(row, { enabled: !row.enabled })">{{ row.enabled ? "停用" : "启用" }}</button>
          </template>
        </AppButton>
      </template>
      <button v-else :disabled="saving" @click="audit(row)">审计</button>
    </PartnerPriceGrid>
    <footer><button :disabled="saving || page === 1" @click="load(page - 1)">上一页</button> 第 {{ page }} 页
      <button :disabled="saving || rows.length < 50" @click="load(page + 1)">下一页</button></footer>
    </div></div>
    <PartnerPriceAdjustmentDialog v-if="adjusting && manage" :ids="selected" :account="account" :side="side"
      @dirty="emit('dirty',$event)" @close="adjusting=false" @saved="saved" />
    <div v-if="mode" class="shade" role="dialog" aria-modal="true">
      <form novalidate @submit.prevent="save(($event.submitter as HTMLButtonElement)?.value === 'another')">
        <strong>{{ mode === "new" ? "新建对照" : (mode === "audit" ? "价格审计 · " : mode === "edit" ? "编辑 · " : "调价 · ") + (mode === "audit" && wholeBatch ? "整批" : current?.partner_product_code ?? "批次") }}</strong>
        <fieldset v-if="mode !== 'audit'" class="body" :disabled="saving || !manage">
        <template v-if="mode === 'new'">
          <input :placeholder="'搜索' + owner + '后按回车'" @keydown.enter.prevent="options(false, ($event.target as HTMLInputElement).value)">
          <select v-model="partner" required><option value="">选择{{ owner }}</option><option v-for="x in partners" :key="x.id" :value="x.id">{{ x.code }} · {{ x.name }}</option></select>
          <input placeholder="搜索物料后按回车" @keydown.enter.prevent="options(true, ($event.target as HTMLInputElement).value)">
          <select v-model="product" required><option value="">选择物料</option><option v-for="x in products" :key="x.id" :value="x.id">{{ x.code }} · {{ x.name }}</option></select>
          <input v-model="code" required maxlength="120" :placeholder="owner + '料号'">
          <input v-model="name" maxlength="240" :placeholder="owner + '品名'">
          <textarea v-model="remark" placeholder="备注" />
          <fieldset v-for="(line, index) in initial" :key="line.key">
            <legend>初始价格
              <EntryRowActions :index="index" :can-add="initial.length < currencies.length" can-remove
                @add="initial.splice(index + 1, 0, initialPrice())" @remove="initial.splice(index, 1)" />
            </legend>
            <label>币种 <select v-model="line.currency"><option v-for="c in currencies" :key="c" :disabled="initial.some(other => other !== line && other.currency === c)">{{ c }}</option></select></label>
            <label><input v-model="line.taxIncluded" type="checkbox"> 含税</label>
            <input v-model="line.unitPrice" @input="line.confirmZeroPrice = false" required :placeholder="line.taxIncluded ? '含税单价' : '单价'" pattern="[0-9]{1,12}(\.[0-9]{1,6})?">
            <label>税率（%） <input v-model="line.taxRate" required pattern="[0-9]{1,3}(\.[0-9]{1,4})?"></label>
            <label v-if="isZeroDecimal(line.unitPrice)"><input v-model="line.confirmZeroPrice" type="checkbox" required> 确认零价</label>
            <input v-model="line.reason" required placeholder="调价原因" maxlength="1000" @paste="error = reasonPasteError($event)">
          </fieldset>
          <button v-if="!initial.length" type="button" @click="initial.push(initialPrice())">添加币种价格</button>
        </template>
        <template v-else-if="mode === 'price'">
          <label>币种 <select :value="currency" @change="switchCurrency"><option v-for="c in currencies" :key="c">{{ c }}</option></select></label>
          <label>{{ included ? "含税单价" : "单价" }} <input v-model="amount" @input="zero = false" required pattern="[0-9]{1,12}(\.[0-9]{1,6})?"></label>
          <label><input v-model="included" type="checkbox"> 含税</label>
          <label>税率（%） <input v-model="rate" required pattern="[0-9]{1,3}(\.[0-9]{1,4})?"></label>
          <label v-if="isZeroDecimal(amount)"><input v-model="zero" type="checkbox" required> 确认零价</label>
          <input v-model="reason" required placeholder="调价原因" maxlength="1000" @paste="error = reasonPasteError($event)">
        </template>
        <template v-else-if="mode === 'edit'">
          <input v-model="name" maxlength="240" :placeholder="owner + '品名'">
          <textarea v-model="remark" placeholder="备注" />
        </template>
        </fieldset>
        <PartnerPriceAuditDrawer v-else :history="history" :batch="current ? '' : batch" :loading="auditLoading" :more="more" :error="error" @query="queryAudit" />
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

<style>
.partner-page {
.maintenance { display:grid; grid-template-columns:260px minmax(0,1fr); gap:16px }
aside { display:flex; flex-direction:column; gap:6px; padding:12px; background:#f3f7fc; overflow:auto; max-height:70vh; box-sizing:border-box }
aside button { text-align:left; overflow-wrap:anywhere }
nav { display:flex; gap:8px; margin-bottom:12px }
header { flex-wrap:wrap }
input,select { box-sizing:border-box }

& { position:relative; padding:18px; background:white; min-width:0; height:100%; overflow:auto; font-size:14px; color:#23364b }
header,footer { display:flex; align-items:center; gap:10px; padding:12px 0 }
@media(max-width:1150px) {
  .maintenance header { gap:6px; }
  .maintenance header input { flex:1 1 135px; min-width:90px; }
  .maintenance header button { white-space:nowrap; padding-inline:8px; }
}
button,input,select { font:inherit; padding:6px 10px; background:white; color:inherit; border:1px solid #d1dbe6; border-radius:4px; max-width:100% }
button { cursor:pointer; color:#1569b4 }
.primary { background:#166cbe; color:white; border-color:#166cbe }
nav button { border: 0; border-radius: 0; background: transparent; }
nav button[aria-pressed=true] { box-shadow: inset 0 -2px var(--uc-primary); color: #084f9e; }
aside button[aria-pressed=true] { color: #084f9e; background: var(--uc-selected); border-color: transparent; }
button:disabled { background:#eff2f6; color:var(--uc-muted); cursor:default }
.grid :is(td,th) { font-size:var(--uc-font); height:var(--uc-row); padding:0 7px; border-right:1px solid var(--uc-border); }
.grid tbody tr:is(:hover,:focus-within,:has(input:checked)) { background:var(--uc-selected); }
.grid { overflow:auto }
table { white-space:nowrap; width:100%; border-collapse:collapse; text-align:left }
td,th,article { padding:12px 8px; border-bottom:1px solid #e3eaf0; overflow-wrap:anywhere }
th { background:#f2f6fa; white-space:nowrap }
td button { margin:2px; padding:5px 7px }
.shade { position:fixed; inset:0; display:flex; justify-content:flex-end; background:#10243a33; z-index:1000 }
fieldset { min-width:0; display:flex; gap:10px; flex-wrap:wrap; border:1px solid #d1dbe6; border-radius:6px }
fieldset:not(.body) input:not([type=checkbox]) { width:130px }
fieldset.body { border:0; padding:0; margin:0; flex-direction:column; flex-wrap:nowrap; min-width:0 }
textarea { font:inherit; min-height:72px; padding:8px; border:1px solid #d1dbe6; border-radius:4px }
form { box-sizing:border-box; width:min(460px,100%); overflow:auto; display:flex; flex-direction:column; gap:16px; padding:24px; background:white; box-shadow:-4px 0 20px #10243a15 }
[role=alert] { color:#ae2d23 }
}
@media(max-width:1150px) { .partner-page .maintenance { grid-template-columns:174px minmax(0,1fr); gap:8px; } }
</style>
