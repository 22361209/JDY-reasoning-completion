<script setup lang="ts">
import { PERMISSIONS } from "../../../shared/standards/permissions/permissionCatalog.generated.ts"
import { permissionReason } from "../../../shared/standards/permissions/permissionReason.ts"
import AppLoading from "../../../components/ui/AppLoading.vue"
import { appFeedback } from "../../../components/ui/useAppFeedback.ts";
import ActionBar from "../../../components/ActionBar.vue"
import { defineAction } from "../../../components/actions/actionRegistry"
import AppSearchTagInput from "../../../components/ui/AppSearchTagInput.vue"
import AppSearchEmpty from "../../../components/ui/AppSearchEmpty.vue"
import { useReadChannel } from "../useReadChannel";
import StandardListPage from "../../../components/StandardListPage.vue";
import MasterDialog from "../MasterDialog.vue";
import "../masterGrid.css";
import FeedbackToast from "../../../components/FeedbackToast.vue";
import EntryRowActions from "../../../components/EntryRowActions.vue";
import { clientUuid } from "../../../services/clientUuid.ts";
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { priceReason, reasonPasteError, currencies, partnerMaterialPriceApi, type Side, type Choice, type Mapping, type Audit } from "../../../services/partnerMaterialPriceApi";

import PartnerPriceGrid from "./PartnerPriceGrid.vue";
import PartnerPriceCompareTab from "./PartnerPriceCompareTab.vue";
import PartnerPriceAdjustmentDialog from "./PartnerPriceAdjustmentDialog.vue";
import PartnerPriceAuditDrawer from "./PartnerPriceAuditDrawer.vue";

const searchBox = ref<InstanceType<typeof AppSearchTagInput>>()
const writeReason = computed(() => props.manage ? undefined : permissionReason(props.side === "customer" ? PERMISSIONS.MASTER_CUSTOMER_MATERIAL_PRICE_MANAGE : PERMISSIONS.MASTER_SUPPLIER_MATERIAL_PRICE_MANAGE));
const props = defineProps<{ active?: boolean; side: Side; account: string; manage: boolean; revision?: number }>();
const emit = defineEmits<{ import: []; dirty: [value: boolean] }>();
const owner = props.side === "customer" ? "客户" : "供应商";
const rows = ref<Mapping[]>([]), partners = ref<Choice[]>([]), products = ref<Choice[]>([]), history = ref<Audit[]>([]);
const query = ref<string[]>([]), enabled = ref(""), page = ref(1), error = ref(""), saving = ref(false);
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
  void sidebar.get<Choice[]>("options?products=false&q=" + encodeURIComponent(search.value), list => {
    owners.value = Array.isArray(list) ? list.filter(item => item?.id && (item.code || item.name)) : [];
  });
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
const discard = async () => !saving.value && (!isDirty.value || await appFeedback.confirm({ title: "确认操作", message: "尚有未保存的修改，确定放弃吗？", danger: true }));
const message = (e: unknown) => e instanceof Error ? e.message : "操作失败，请重试";

function readChannel(failure = error) {
  const channel = useReadChannel();
  function get<T>(path: string, apply: (data: T) => void, failed = "") {
    return channel.run(signal => partnerMaterialPriceApi(props.side, props.account, signal)<T>(path),
      apply, e => { failure.value = failed || message(e); });
  }
  return { ...channel, get };
}
const listRead = readChannel(), partnerRead = readChannel(), productRead = readChannel(), auditRead = readChannel();
const loading = listRead.loading, auditLoading = auditRead.loading;
const choosing = computed(() => partnerRead.loading.value || productRead.loading.value);
const writes = new AbortController();
const request = partnerMaterialPriceApi(props.side, props.account, writes.signal);
onBeforeUnmount(() => { writes.abort(); emit("dirty", false); });

watch(() => props.revision, () => { void load(1); });
function load(n: number, saved = false) {
  if (saving.value && !saved) return;
  error.value = "";
  const params = new URLSearchParams({ page: String(n) });
  for (const term of query.value) params.append("terms", term);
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
async function close() {
  if (await discard()) clearDrawer();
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
async function create() {
  if (!props.manage || !await discard()) return;
  clearDrawer();
  initial.value = [];
  partner.value = product.value = code.value = name.value = remark.value = "";
  mode.value = "new";
  original.value = draft.value;
  void options(false);
  void options(true);
}
async function edit(row: Mapping) {
  if (!props.manage || !await discard()) return;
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
async function switchCurrency(event: Event) {
  const select = event.target as HTMLSelectElement;
  if (!props.manage || !await discard()) { select.value = currency.value; return; }
  currency.value = select.value;
  resetPrice();
}
async function price(row: Mapping) {
  if (!props.manage || !await discard()) return;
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
    if (mode.value === "new") { query.value = []; enabled.value = ""; filter.value = partner.value; }
    if (another) {
      code.value = name.value = remark.value = "";
      initial.value = [];
      original.value = draft.value;
    } else clearDrawer();
    void load(targetPage, true);
  } finally { saving.value = false; }
}
function save(another = false) {
  if (!props.manage || saving.value || choosing.value) return;
  if (mode.value === "new") {
    void write(async () => {
      if (!partner.value || !product.value) throw new Error("请选择"+owner+"和物料");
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
async function patch(row: Mapping, change: { enabled?: boolean; isDefault?: boolean; partnerProductName?: string; remark?: string }) {
  if (!props.manage || saving.value) return;
  if (change.enabled === false && !await appFeedback.confirm({ title: "确认操作", message: "确定停用此对照吗？停用将清除默认设置，仍不能解除主档反审核限制。", danger: true })) return;
  if (saving.value || !props.manage) return;
  void write(() => request("mappings/" + row.id, "PATCH", { expectedVersion: row.version, ...change }), false, page.value);
}
async function audit(row?: Mapping) {
  if (!await discard()) return;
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
  <section class="partner-page master-workspace">
    <nav class="master-tabs" :inert="adjusting || !!mode || saving">
      <button :aria-pressed="!compare" @click="compare=false">按{{ owner }}维护</button>
      <button :aria-pressed="compare" @click="compare=true">按物料比价</button>
    </nav>
    <PartnerPriceCompareTab v-if="compare" :side="side" :account="account" />
    <div v-else class="maintenance" :inert="adjusting || !!mode || saving">
    <aside>
      <input v-model="search" :placeholder="'搜索'+owner" @input="findOwners">
      <button :aria-pressed="!filter" @click="choose('')">全部{{ owner }}</button>
      <AppLoading v-if="sidebarLoading" role="status" label="加载中" />
      <p v-else-if="sidebarError" role="alert">{{ sidebarError }}</p>
      <p v-else-if="!owners.length">暂无{{ owner }}</p>
      <button v-for="o in owners" :key="o.id" :title="o.code+' · '+o.name" :aria-pressed="filter===o.id" @click="choose(o.id)">{{ [o.code,o.name].filter(Boolean).join(" · ") }}</button>
    </aside>
    <StandardListPage class="query-page" :title="owner+'物料与价格对照'" :detail="false" :switchable="false"
      :busy="loading || saving" :page="page" :pages="page + Number(rows.length === 50)" :left-tree="false"
      :pagination="{prefix:side+'-price', count:rows.length, size:50, sizes:[]}" @page="load($event)">
    <template #filters>
    <header class="query-tools" :aria-label="owner + '物料与价格'">
      <small v-if="!manage">只读（无编辑权限）</small>
      <AppButton variant="create" :disabled="saving || !manage" :disabled-reason="writeReason" @click="create">+ 新建对照</AppButton>
      <select v-model="enabled" :disabled="saving" aria-label="启用状态" @change="load(1)">
        <option value="">全部状态</option><option value="true">已启用</option><option value="false">已停用</option>
      </select>
      <AppSearchTagInput ref="searchBox" v-model="query" :disabled="saving" aria-label="物料与价格" :placeholder="owner + '、物料、' + owner + '料号'" @query="load(1)" />
      <ActionBar desk :actions="[defineAction('query', { enabled: !saving && !loading, run: () => searchBox?.submit() })]" />
      <AppButton size="sm" :disabled="saving || loading" @click="query=[];enabled=search='';findOwners();choose('')">重置</AppButton>
      <button class="uc-btn" v-if="manage" :disabled="saving || !!mode" @click="emit('import')">批量导入</button>
      <button class="uc-btn" v-if="manage && selected.length" :disabled="saving || loading" @click="adjusting=true">批量调价（{{ selected.length }}）</button>
      <AppButton size="xs" variant="link" v-if="batch" @click="audit()">批次审计</AppButton>
    </header></template>
    <FeedbackToast v-if="!mode" :message="error" />
    <AppSearchEmpty v-if="!loading && !error && !rows.length" :terms="query" @clear="searchBox?.clear()" />
    <PartnerPriceGrid :supplier="side==='supplier'" v-model="selected" :rows="rows" :manage="manage" :loading="loading || saving" v-slot="{ row }">
      <template v-if="manage">
        <AppButton size="xs" variant="link" :disabled="saving" @click="edit(row)">编辑</AppButton>
        <AppButton size="xs" variant="link" :disabled="saving || !row.enabled" @click="price(row)">调价</AppButton>
        <AppButton size="xs" variant="link">
          <template #menu>
            <AppButton size="xs" variant="link" :disabled="saving || !row.enabled || row.is_default" @click="patch(row, { isDefault: true })">设默认</AppButton>
            <AppButton size="xs" variant="link" :disabled="saving" @click="audit(row)">审计</AppButton>
            <hr>
            <AppButton size="xs" variant="link" :disabled="saving" @click="patch(row, { enabled: !row.enabled })">{{ row.enabled ? "停用" : "启用" }}</AppButton>
          </template>
        </AppButton>
      </template>
      <AppButton size="xs" variant="link" v-else :disabled="saving" @click="audit(row)">审计</AppButton>
    </PartnerPriceGrid>
    </StandardListPage></div>
    <PartnerPriceAdjustmentDialog :active="active" v-if="adjusting && manage" :ids="selected" :account="account" :side="side"
      @dirty="emit('dirty',$event)" @close="adjusting=false" @saved="saved" />
    <MasterDialog v-if="mode" :drawer="mode === 'audit'" :active="active" :busy="saving" :dirty="isDirty" @close="clearDrawer"
      :title="mode === 'new' ? '新建对照' : (mode === 'audit' ? '价格审计 · ' : mode === 'edit' ? '编辑 · ' : '调价 · ') + (mode === 'audit' && wholeBatch ? '整批' : current?.partner_product_code ?? '批次')">
      <form :class="mode==='audit' ? 'price-form' : 'price-edit'" novalidate @submit.prevent="save(($event.submitter as HTMLButtonElement)?.value === 'another')">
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
          <button class="uc-btn" type="button" :disabled="saving" @click="close">关闭</button>
          <button v-if="mode !== 'audit'" class="uc-btn" data-kind="primary" :disabled="saving || choosing || !manage" :title="writeReason">保存</button>
          <button v-if="mode === 'new'" class="uc-btn" value="another" :disabled="saving || choosing || !manage" :title="writeReason">保存并继续新增</button>
        </footer>
      </form>
    </MasterDialog>
  </section>
</template>

<style scoped>
/* Keep Save first in the form's implicit submission order. */
.price-edit footer [data-kind="primary"] { order:1; }
.maintenance { display:grid; grid-template-columns:clamp(148px,14vw,176px) minmax(0,1fr); flex:1; min-height:0 }
aside { display:flex; flex-direction:column; padding:8px 6px; overflow:auto; border-right:1px solid var(--uc-border); background:var(--uc-sidebar) }
aside input { border:1px solid var(--uc-border); padding:5px 8px; border-radius:14px; margin-bottom:6px; min-width:0; font:inherit }
aside button { text-align:left; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; flex:none; font:inherit; background:none; color:inherit; border:0; padding:7px }
aside button[aria-pressed=true] { color:#084f9e; background:var(--uc-selected); font-weight:600 }
.maintenance .query-tools { flex-wrap:wrap }
.maintenance .query-tools :is(input,select) { border-radius:14px; padding-inline:10px }
.maintenance .query-tools input { flex:1; max-width:320px }
.maintenance .query-tools select { width:92px }
.maintenance .query-tools button { padding-inline:7px }
</style>
