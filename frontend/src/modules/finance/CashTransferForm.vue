<template>
  <StandardDocument
    :confirmation-context="() => form.billNo"
    :title="title"
    :subtitle="subtitle"
    :status-label="statusLabel"
    :status-class="statusClass"
    :locked="false"
    :dirty="dirty"
    :message="message"
    :can-create="!busy && hasPermission('finance.cash_transfer.audit')"
    :can-save="canEdit"
    :can-audit="canAudit"
    :can-reverse="canReverse"
    :can-void="false"
    :can-delete="false"
    :can-output="false"
    :show-create="hasPermission('finance.cash_transfer.audit')"
    :show-save="hasPermission('finance.cash_transfer.audit')"
    :show-audit="hasPermission('finance.cash_transfer.audit')"
    :show-reverse="hasPermission('finance.cash_transfer.audit')"
    :show-red-reverse="false"
    :show-void="false"
    :show-close="false"
    :show-unclose="false"
    :show-freeze="false"
    :show-unfreeze="false"
    :show-delete="false"
    :show-export="false"
    :show-print="false"
    @create="startNew"
    :save-for-new="save"
    @save="save"
    @audit="audit"
    @reverse="reverse"
  >
    <template #retry>
      <button class="detail-retry" v-if="retryMessage" type="button" :disabled="busy" @click="loadByBillNo(form.billNo, retryMessage)">重试加载详情</button>
    </template>
    <section class="cash-transfer-form" data-testid="cash-transfer-form">
      <AppLoading v-if="accountsLoading" class="cash-transfer-account-state" data-testid="cash-transfer-account-loading" label="正在加载可用资金账户" />
      <p v-else-if="accountsLoadError" class="cash-transfer-account-state is-error" data-testid="cash-transfer-account-error">
        <span>{{ accountsLoadError }}</span>
        <button type="button" data-testid="cash-transfer-account-retry" @click="loadAccounts">重试加载账户</button>
      </p>
      <p v-else-if="accounts.length === 0" class="cash-transfer-account-state" data-testid="cash-transfer-account-empty">
        <span>没有可用的已审核、启用 CNY/USD 资金账户。</span>
        <button type="button" data-testid="cash-transfer-account-retry" @click="loadAccounts">重新加载</button>
      </p>
      <div class="cash-transfer-grid">
        <label>
          <span>单据编号</span>
          <input :value="form.billNo" disabled data-testid="cash-transfer-bill-no" placeholder="保存后自动生成" />
          <BillNumberCopy :bill-no="form.billNo" />
        </label>
        <label><span>单据日期</span><BillDate :minimum="session.minimumDate.value" :today="session.accountToday.value" :original="form.originalDate" v-model="form.billDate" :disabled="!canEdit" data-testid="cash-transfer-bill-date" @input="markDirty" /></label>
        <DocumentFacts :bill-no="form.billNo" :maker="form.createdByName" :count="form.printCount">
          <label><span>币种</span><input :value="form.currency || '随账户确定'" disabled data-testid="cash-transfer-currency" /></label>
        </DocumentFacts>
        <label><span>转出账户</span><select v-model="form.sourceAccountId" :disabled="!canEdit || accountsLoading" data-testid="cash-transfer-source-account" @change="accountChanged"><option value="">请选择</option><option v-for="account in accounts" :key="account.id" :value="account.id">{{ account.code }} · {{ account.name }} · {{ account.currency }}</option></select></label>
        <label><span>转入账户</span><select v-model="form.targetAccountId" :disabled="!canEdit || accountsLoading" data-testid="cash-transfer-target-account" @change="accountChanged"><option value="">请选择</option><option v-for="account in targetAccounts" :key="account.id" :value="account.id">{{ account.code }} · {{ account.name }} · {{ account.currency }}</option></select></label>
        <label><span>转账金额</span><input v-model="form.amount" type="text" inputmode="decimal" :disabled="!canEdit" data-testid="cash-transfer-amount" @input="markDirty" /></label>
        <label data-field="remark"><span>单据备注</span><textarea rows="1" v-model="form.remark" :disabled="!canEdit" data-testid="cash-transfer-remark" @input="markDirty" /></label>
        <details v-if="form.billNo"><summary>单据详情</summary><span data-testid="cash-transfer-status-version">{{ statusLabel }} / v{{ form.version }}</span></details>
      </div>
    </section>
  </StandardDocument>
</template>

<script setup lang="ts">
import AppLoading from "../../components/ui/AppLoading.vue"
import DocumentFacts from "../../components/DocumentFacts.vue";
import { backdateMessage, dateAllowed } from "../../app/documentHeader";
import BillDate from "../../components/BillDate.vue";
import { rememberForm } from "../workspace/tabState";

import BillNumberCopy from "../../components/BillNumberCopy.vue";
import { useSessionStore } from "../../stores/session";
import { provide, computed, watch, onBeforeUnmount, onMounted, reactive, ref } from "vue";
import StandardDocument from "../../components/StandardDocument.vue";
import { fetchSnapshotListRows } from "../../services/listApi";

const props = defineProps<{ title: string; subtitle: string; statusClass: string; dirty: boolean; hasPermission: (permission: string) => boolean }>();
const emit = defineEmits<{ markDirty: []; clearDirty: [] }>();
type Account = { id: string; code: string; name: string; currency: "CNY" | "USD" };
const accounts = ref<Account[]>([]);
const accountsLoading = ref(true);
const accountsLoadError = ref("");
const message = ref("");
const validationAttempt = ref(0);
provide("document-validation", validationAttempt);
const session = useSessionStore();
const form = reactive({ createdByName:"", printCount:0, originalDate:"",billNo: "", billDate: today(), sourceAccountId: "", targetAccountId: "", currency: "", amount: "0", remark: "", status: "DRAFT", version: 0 });
const busy = ref(false);
const retryMessage = ref("");
let epoch = 0;
let accountEpoch = 0;
function invalidate() {
  epoch++;
  retryMessage.value = "";
  busy.value = false;
}
watch(() => JSON.stringify([session.masterDataSessionKey.value, session.accountSetId.value || session.accountSetCode.value, props.hasPermission("finance.cash_transfer.audit")]), () => {
  accountEpoch++;
  accounts.value = [];
  accountsLoadPromise = null;
  startNew();
}, { flush: "sync" });
onBeforeUnmount(() => { accountEpoch++; invalidate(); });
const statusLabel = computed(() => form.status === "AUDITED" ? "已审核" : "草稿");
const canEdit = computed(() => !busy.value && props.hasPermission("finance.cash_transfer.audit") && form.status === "DRAFT");
const canAudit = computed(() => canEdit.value && Boolean(form.billNo) && !props.dirty);
const canReverse = computed(() => !busy.value && props.hasPermission("finance.cash_transfer.audit") && form.status === "AUDITED");
const targetAccounts = computed(() => accounts.value.filter((account) => !form.sourceAccountId || account.id === form.sourceAccountId || account.currency === form.currency));

let accountsLoadPromise: Promise<void> | null = null;
onMounted(() => { if (restored || !accountsLoadPromise) void loadAccounts(); });
function loadAccounts(): Promise<void> {
  if (accountsLoadPromise) return accountsLoadPromise;
  const pending = loadAccountsOnce().finally(() => {
    if (accountsLoadPromise === pending) accountsLoadPromise = null;
  });
  accountsLoadPromise = pending;
  return accountsLoadPromise;
}
async function loadAccountsOnce() {
  const key = accountEpoch;
  accountsLoading.value = true;
  accountsLoadError.value = "";
  accounts.value = [];
  try {
    const pageSize = 200;
    const result = await fetchSnapshotListRows("financial-account-settlement-selector", {
      keyword: "",
      pageSize,
      view: "header"
    });
    if (accountEpoch !== key) return;
    if (!result.ok || !result.data) {
      accountsLoadError.value = result.status === 409
        ? "资金账户数据已变化，请重试。"
        : result.message || "资金账户加载失败，请重试。";
      return;
    }
    const rows = result.data.rows;
    const expectedTotal = Number(result.data.total);
    const uniqueRows = new Map(rows.map((row) => [String(row.id ?? ""), row]));
    if (uniqueRows.size !== expectedTotal || uniqueRows.has("")) {
      accountsLoadError.value = "资金账户数据已变化，请重试。";
      return;
    }
    accounts.value = [...uniqueRows.values()]
      .map((row) => ({ id: String(row.id ?? ""), code: String(row.code ?? ""), name: String(row.name ?? ""), currency: String(row.currency ?? "") as "CNY" | "USD" }))
      .filter((row) => row.id && (row.currency === "CNY" || row.currency === "USD"));
  } catch {
    if (accountEpoch === key) accountsLoadError.value = "资金账户数据异常，请重试。";
  } finally {
    if (accountEpoch === key) accountsLoading.value = false;
  }
}
function accountChanged() {
  retryMessage.value = "";
  const source = accounts.value.find((account) => account.id === form.sourceAccountId);
  const target = accounts.value.find((account) => account.id === form.targetAccountId);
  form.currency = source?.currency ?? target?.currency ?? "";
  if (source && target && source.currency !== target.currency) { form.targetAccountId = ""; message.value = "资金转账只允许同币种账户。"; }
  emit("markDirty");
}
function markDirty() { retryMessage.value = ""; emit("markDirty"); }
function startNew() {
  invalidate();
  Object.assign(form, { originalDate:"", billNo: "", billDate: today(), sourceAccountId: "", targetAccountId: "", currency: "", amount: "0", remark: "", status: "DRAFT", version: 0 });
  message.value = "";
  emit("clearDirty");
  void loadAccounts();
}
function validation(auditing: boolean) {
  if (!form.sourceAccountId || !form.targetAccountId) return "请选择转出和转入账户。";
  if (form.sourceAccountId === form.targetAccountId) return "转出账户和转入账户不能相同。";
  const source = accounts.value.find((account) => account.id === form.sourceAccountId);
  const target = accounts.value.find((account) => account.id === form.targetAccountId);
  if (!source || !target || source.currency !== target.currency) return "转账双方必须为同币种的有效账户。";
  if (!/^\d{1,16}(?:\.\d{1,2})?$/.test(form.amount)) return "转账金额不能小于 0，最多 16 位整数和 2 位小数。";
  if (auditing && !/[1-9]/.test(form.amount)) return "审核时转账金额必须大于 0。";
  return "";
}
async function save() {
  message.value = "";
  if (!canEdit.value) return;
  const error = validation(false);
  if (error) { validationAttempt.value++; message.value = error; return; }
  return mutate("draft", "单据已保存");
}
async function audit() {
  message.value = "";
  if (!canAudit.value) return;
  const error = validation(true);
  if (error) { validationAttempt.value++; message.value = error; return; }
  await mutate("audit", "审核成功，已写入同币种双边资金事实。");
}
async function reverse() {
  if (canReverse.value) await mutate("reverse", "反审核成功，双边资金事实已完整回滚。");
}
async function mutate(action: "draft" | "audit" | "reverse", success: string) {
  if (busy.value) return;
  if(action==="draft" && !dateAllowed(form.billDate,form.originalDate,session.minimumDate.value)){message.value=backdateMessage;return;}
  const request = ++epoch;
  busy.value = true;
  try {
    const result = action === "draft"
      ? await call("/api/cash-transfers/draft", "POST", { billNo: form.billNo || null, expectedVersion: form.billNo ? form.version : null, billDate: form.billDate, sourceAccountId: form.sourceAccountId, targetAccountId: form.targetAccountId, amount: form.amount, remark: form.remark })
      : await call(`/api/cash-transfers/${encodeURIComponent(form.billNo)}/${action}`, "POST", { expectedVersion: form.version });
    if (request !== epoch) return;
    if (!result.ok) { message.value = result.message; return; }
    form.billNo = String(result.data?.billNo ?? form.billNo);
    form.version = Number(result.data?.version ?? form.version);
    form.status = String(result.data?.status ?? form.status);
    if (!form.billNo) { message.value = "保存回执缺少单号，请先从列表核对。"; return; }
    return loadByBillNo(form.billNo, success);
  } finally {
    if (request === epoch) busy.value = false;
  }
}
async function loadByBillNo(billNo: string, success = "") {
  const request = ++epoch;
  busy.value = true;
  try {
    retryMessage.value = "";
    const result = await call(`/api/cash-transfers/${encodeURIComponent(billNo)}`, "GET");
    if (request !== epoch) return false;
    if (!result.ok || result.data?.document?.billNo !== billNo) {
      retryMessage.value = success;
      message.value = success
        ? `${success}（单号 ${billNo}），但加载完整详情失败。${result.message}`
        : result.message || "资金转账单加载失败。";
      return false;
    }
    message.value = success;
    const document = result.data.document;
    Object.assign(form, {createdByName:String(document.createdByName ?? ""),printCount:Number(document.printCount ?? 0),originalDate:String(document.billDate), billNo: String(document.billNo), billDate: String(document.billDate), sourceAccountId: String(document.sourceAccountId), targetAccountId: String(document.targetAccountId), currency: String(document.currency), amount: String(document.amount), remark: String(document.remark ?? ""), status: String(document.status), version: Number(document.version ?? 0) });
    emit("clearDirty");
    return true;
  } finally {
    if (request === epoch) busy.value = false;
  }
}
async function call(url: string, method: string, body?: unknown): Promise<{ ok: boolean; data?: any; message: string }> {
  try {
    const response = await fetch(url, { method, headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
    if (response.status === 409 && response.headers?.get?.("X-Account-Conflict") === "true") {
      return { ok: false, message: "账套已切换，请刷新后重试。" };
    }
    const data = await response.json().catch(() => null);
    if (response.status === 401 || response.status === 403) {
      return { ok: false, message: response.status === 401 ? "登录已失效，请重新登录。" : "当前用户无权执行此操作。" };
    }
    const detail = [data?.message, data?.reason]
      .find(value => typeof value === "string" && value.trim() && !/<[^>]*>/.test(value))?.trim();
    if (response.status === 409 && (!detail || detail.includes("转账单版本"))) {
      return { ok: false, message: "转账单版本冲突，当前输入已保留，请先复制修改内容，再刷新核对。" };
    }
    const fallback = "资金转账处理失败，请刷新单据后重试。";
    const message = response.ok ? "" : response.status >= 500 ? fallback : detail || fallback;
    return { ok: response.ok, data, message };
  } catch {
    return { ok: false, message: "网络异常，请稍后重试。" };
  }
}
function today() { return session.accountToday.value; }
const restored = rememberForm({form,message,retryMessage},()=>form.billNo, busy);
defineExpose({ startNew, loadByBillNo });
</script>

<style scoped>
.cash-transfer-form { flex: 1; min-height: 0; overflow: auto; padding: 12px 18px; background: white; }
.cash-transfer-tip { margin: 0 0 16px; color: #5b6878; }
.cash-transfer-account-state {
  position:fixed; top:96px; top:calc(anchor(top,90px) + 6px); left:50%; position-anchor:--work-area; left:anchor(center,50%); transform:translateX(-50%); z-index:100; pointer-events:none;
  display:flex; align-items:center; gap:10px; margin:0; padding:4px 12px; max-width:90vw;
  background:white; color:#5b6878; box-shadow:0 4px 16px #10334230; border-radius:8px;
}
.cash-transfer-account-state.is-error { color: #b42318; }
.cash-transfer-account-state button { pointer-events:auto; min-height: 28px; border: 1px solid #aeb9c6; border-radius: 3px; padding: 3px 10px; background: #fff; color: #2f5f92; cursor: pointer; }
.cash-transfer-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 14px 18px; }
.cash-transfer-grid label { display: grid; gap: 6px; color: #425466; font-size: 13px; }
.cash-transfer-grid input, .cash-transfer-grid select { min-width: 0; min-height: 32px; border: 1px solid #ccd5df; border-radius: 3px; padding: 5px 8px; background: #fff; color: #1d2a38; }
@media (max-width: 760px) { .cash-transfer-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
</style>
