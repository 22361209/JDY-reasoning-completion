<template>
  <section class="accounts" data-testid="account-set-settings-page">
    <DocumentCommandHeader title="账套管理">
      <template #actions>
        <LegacyPurchaseCleanup v-if="canMaintain" :key="currentAccountSetCode" :account="currentAccountSetCode" />
        <select aria-label="快捷切换账套" :disabled="busy || !canManage" @change="quickSwitch">
          <option value="">快捷切换</option>
          <option v-for="row in choices" :key="row.code" :value="row.code">{{ row.name }} · {{ row.environment }}</option>
        </select>
        <AppButton v-if="isAdmin" variant="create" data-testid="account-set-create" :disabled="busy || !canManage" @click="openCreate">+ 新建账套</AppButton>
      </template>
    </DocumentCommandHeader>
    <div v-if="current" class="line identity">
      当前登录 <strong>{{ current.name }}</strong><span>{{ current.environment }}</span> · {{ state(current) }}
    </div>
    <FeedbackToast v-if="!dialog?.open" :message="message" />
    <article>
      <div class="line"><h3>账套列表</h3><AppButton size="compact" :disabled="busy || !canManage" @click="reload">刷新</AppButton></div>
      <div class="scroll">
        <table>
          <thead><tr><th>账套名称</th><th>用途</th><th>访问状态</th><th>期初状态</th><th>操作</th></tr></thead>
          <tbody>
            <tr v-for="row in rows" :key="row.code" :class="{ active: row === current }">
              <td><strong>{{ row.name }}</strong> · {{ row.code }}</td>
              <td>{{ row.environment }}</td>
              <td>{{ labels[row.status || ""] || "待确认" }}</td>
              <td>{{ state(row) }}</td>
              <td><div class="line">
                <small v-if="row === current">当前账套</small>
                <AppButton v-else size="compact" :disabled="busy || !canManage || row === current || row.status !== 'READY'"
                  @click="switchTo(row.code)">切换进入</AppButton>
                <AppButton v-if="isAdmin && ['READY','DISABLED','ARCHIVED'].includes(row.status || '')">
                  <template #menu>
                    <AppButton v-if="isAdmin && canMaintain && (row.status === 'READY' || row.status === 'DISABLED')"
                    size="compact" :disabled="busy || row.version == null" @click="openRename(row)">修改名称</AppButton>
                    <AppButton v-if="isAdmin && (row.status === 'READY' || row.status === 'DISABLED')" size="compact" :disabled="busy || !canManage || row === current"
                    @click="toggle(row)">{{ row.status === 'DISABLED' ? "启用" : "停用" }}</AppButton>
                    <hr v-if="row.status === 'READY' || row.status === 'ARCHIVED'">
                    <AppButton v-if="isAdmin && (row.status === 'READY' || row.status === 'ARCHIVED')" size="compact"
                    :disabled="busy || !canManage || row === current" @click="maintain(row)">
                    {{ row.status === "ARCHIVED" ? "删除" : "归档" }}
                    </AppButton>
                    <small v-if="row === current">当前账套不能停用或归档</small>
                  </template>
                </AppButton>
              </div></td>
            </tr>
          </tbody>
        </table>
      </div>
    </article>

    <template v-if="canMaintain && current">
      <details class="panel">
        <summary>运维与备份</summary>
        <h4>当前账套 · {{ target }}</h4>
        <div v-if="canRepair" class="line">
          <p class="warning">历史异常：未初始化但期初已锁定。补齐后可恢复正式过账。</p>
          <AppButton :disabled="busy" @click="repair">补齐初始化状态（保留全部业务数据与期初锁）</AppButton>
        </div>
        <div class="line">
          <AppButton :disabled="busy || !confirmed" @click="backup">备份当前账套</AppButton>
          <select v-model="backupName" aria-label="选择备份" :disabled="busy">
            <option value="">选择备份</option>
            <option v-for="item in backups" :key="item.backupName" :value="item.backupName">
              {{ new Date(item.createdAt).toLocaleString() }} · {{ item.sizeBytes.toLocaleString() }} 字节
            </option>
          </select>
          <AppButton :disabled="busy || !backupName || !open || !current.canInitialize" @click="restore">恢复所选备份</AppButton>
        </div>
        <p>当前账套或备份已锁定期初、有正式库存时禁止覆盖恢复。恢复期间会退出登录，请重新登录后查看任务。</p>
        <div v-for="item in backups" :key="item.backupName" class="resource">
          {{ new Date(item.createdAt).toLocaleString() }} · {{ item.sizeBytes.toLocaleString() }} 字节
          · 平台备份目录 / {{ item.backupName }}.dump
          <p>SHA256 {{ item.sha256 ? "已记录，恢复前复核" : "缺失" }}　{{ item.sha256 }}</p>
        </div>
        <h4 v-if="isAdmin">全平台备份默认目录</h4>
        <div v-if="isAdmin" class="line">
          <input v-model.trim="directory" aria-label="全平台备份默认目录" :disabled="busy || !directoryLoaded" />
          <AppButton :disabled="busy || !directory || !directoryLoaded" @click="locationAction(true)">保存默认位置</AppButton>
          <AppButton :disabled="busy" @click="locationAction(false)">重新加载</AppButton>
        </div>
      </details>

      <article class="danger">
        <h3>危险操作区</h3>
        <p>操作目标　<strong>{{ target }}</strong></p>
        <div class="line">
          <AppButton variant="danger" :disabled="busy || !open || !current.initialized" data-testid="account-set-inventory-activate"
            @click="activate">正式启用当前账套</AppButton>
          <span>永久锁定库存期初，无法撤销。请先核对期初数量和成本。</span>
        </div>
        <p v-if="!current.initialized && open">账套尚未初始化，请先重置后再正式启用。</p>
        <hr />
        <h4>重置当前账套 · {{ target }}</h4>
        <p class="warning">{{ resetWarning }}。请先备份。</p>
        <p v-if="!canReset">{{ current.cannotInitializeReason || "期初已锁定或状态未确认，无法重置。" }}</p>
        <div class="line">
          <label><input v-model="clearBusinessData" type="checkbox" :disabled="!canReset || busy" /> 清空业务数据</label>
          <input v-model.trim="word" aria-label="重置确认词" placeholder="输入“重置”确认" :disabled="!canReset || busy" />
          <AppButton variant="danger" :disabled="busy || !canReset || word !== '重置'" @click="reset">重置当前账套</AppButton>
        </div>
      </article>
    </template>

    <dialog ref="dialog" aria-labelledby="create-title" @cancel="cancelDialog">
      <h3 id="create-title">{{ editing ? "修改账套名称" : created ? "账套已创建" : "新建账套" }}</h3>
      <form v-if="editing" @submit.prevent="saveName">
        <p>账套编码　{{ editing.code }}</p>
        <label>账套名称<input v-model="name" autofocus required :disabled="busy" /></label>
        <p v-if="!validName">请输入 1 至 200 字的账套名称。</p>
        <div class="line">
          <AppButton :disabled="busy" @click="dialog?.close()">取消</AppButton>
          <AppButton type="submit" variant="primary" :loading="busy" :disabled="busy || !validName">保存</AppButton>
        </div>
      </form>
      <template v-else-if="created">
        <p><strong>{{ created.name }}</strong> / {{ created.code }}</p>
        <p>留在当前账套不会撤销建账，稍后可从列表切换。</p>
        <div class="line">
          <AppButton :disabled="busy" @click="dialog?.close()">留在当前账套</AppButton>
          <AppButton variant="primary" :disabled="busy" @click="switchTo(created.code)">立即切换进入</AppButton>
        </div>
      </template>
      <form v-else @submit.prevent="create">
        <label>账套名称<input v-model.trim="name" autofocus required maxlength="200" :disabled="busy" /></label>
        <fieldset :disabled="busy">
          <legend>账套用途</legend>
          <label v-for="purpose in ['正式', '测试']" :key="purpose">
            <input v-model="environment" type="radio" name="environment" :value="purpose" /> {{ purpose }}
          </label>
        </fieldset>
        <div class="line">
          <AppButton :disabled="busy" @click="dialog?.close()">取消</AppButton>
          <AppButton type="submit" variant="primary" :loading="busy" :disabled="!name">创建账套</AppButton>
        </div>
      </form>
      <p v-if="message" role="status">{{ message }}</p>
    </dialog>
  </section>
</template>

<script setup lang="ts">
import FeedbackToast from "../../../components/FeedbackToast.vue";
import { clientUuid } from "../../../services/clientUuid.ts";
import LegacyPurchaseCleanup from "../../purchase/LegacyPurchaseCleanup.vue";
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import AppButton from "../../../components/ui/AppButton.vue";
import DocumentCommandHeader from "../../../components/DocumentCommandHeader.vue";
import {
  renameAccountSet, fetchAccountSets, activateCurrentInventory, accountJob, fetchSystemSession, backupLocationSettings,
  fetchCurrentAccountSetBackups, fetchCurrentInventoryActivation, fetchManagedAccountSets,
  initializeCurrentAccountSet, repairLockedInitialization, setAccountSetEnabled,
  type AccountSetBackup, type SystemAccountSet, type SystemInventoryActivation
} from "../../../services/systemApi";

const props = defineProps<{ accountSets: SystemAccountSet[]; currentAccountSetCode: string; canManage: boolean; canMaintain: boolean; isAdmin: boolean; tenantAdmin: boolean }>();
const emit = defineEmits<{
  accountSetsChanged: [accountSets: SystemAccountSet[]];
  accountSetSwitchRequested: [accountSetCode: string];
}>();
const managed = ref<SystemAccountSet[]>([]);
const rows = computed(() => managed.value.length ? managed.value : props.accountSets);
const current = computed(() => rows.value.find(row => row.code === props.currentAccountSetCode));
const choices = computed(() => props.accountSets.filter(row => row.code !== props.currentAccountSetCode && row.status === "READY"));
const target = computed(() => current.value?.name + " / " + props.currentAccountSetCode);
const activation = ref<SystemInventoryActivation | null>(null);
const confirmed = computed(() => !!current.value?.id && current.value.id === activation.value?.accountSetId
  && activation.value.accountSetCode === props.currentAccountSetCode);
const open = computed(() => confirmed.value && activation.value?.state === "OPEN" && current.value?.openingState === "OPEN");
const resetWarning = "编号规则将保留。勾选清空业务数据会删除单据、库存和资金转账记录";
const canRepair = computed(() => props.canMaintain && props.tenantAdmin && confirmed.value && activation.value?.state === "LOCKED"
  && current.value?.openingState === "LOCKED" && current.value.initialized === false);
const canReset = computed(() => open.value && current.value?.canInitialize === true);
const busy = ref(false);
const message = ref("");
const word = ref("");
const clearBusinessData = ref(false);
const backups = ref<AccountSetBackup[]>([]);
const backupName = ref("");
const directory = ref("");
const directoryLoaded = ref(false);
const dialog = ref<HTMLDialogElement>();
const created = ref<SystemAccountSet>();
const name = ref("");
const environment = ref("正式");
let version = 0;

const labels: Record<string, string> = {
  PROVISIONING: "准备中", MIGRATING: "迁移中", READY: "运行中", DRAINING: "排空中",
  DISABLED: "已停用", MIGRATION_FAILED: "迁移异常", FAILED: "任务失败", ARCHIVED: "已归档", DELETED: "已删除",
  CREATE: "建账", BACKUP: "备份", RESTORE: "恢复", ARCHIVE: "归档", DELETE: "删除",
  PENDING: "等待执行", RUNNING: "执行中", RETRYING: "正在重试"
};
const jobKey = "erp.account.job";

let retry: { key: string; requestId: string } | undefined;
async function follow(path: string, payload?: object) {
  const context = version;
  try {
    const key = JSON.stringify([path, payload]);
    if (payload && retry?.key !== key) retry = { key, requestId: clientUuid() };
    const deadline = Date.now() + 600000;
    let job = await accountJob(path, payload && { ...payload, requestId: retry?.requestId });
    if (context !== version) return { ok: false, message: "" };
    sessionStorage.setItem(jobKey, job.jobId);
    while (context === version && ["PENDING", "RUNNING", "RETRYING"].includes(job.status)) {
      if (Date.now() >= deadline) throw new Error("任务等待超时，请刷新核对。");
      message.value = (labels[job.jobType] || "账套任务") + " · " + (labels[job.phase] || labels[job.status]);
      await new Promise(resolve => window.setTimeout(resolve, 1500));
      if (context !== version) break;
      if (job.jobType === "RESTORE" && (await fetchSystemSession())?.authenticated === false) {
        busy.value = false;
        version++;
        window.location.reload();
        return { ok: false, message: "恢复中，请重新登录查看任务。" };
      }
      job = await accountJob("/jobs/" + encodeURIComponent(job.jobId));
    }
    if (context !== version) return { ok: false, message: "" };
    sessionStorage.removeItem(jobKey);
    retry = undefined;
    const ok = job.status === "SUCCEEDED";
    const reason = job.phase === "NEEDS_MANUAL_REVIEW" ? "需人工核查，请勿重复操作" : job.errorSummary || "任务未完成";
    return { ok, id: job.accountSetId, message: (labels[job.jobType] || "账套任务") + (ok ? "成功" : "失败，" + reason) };
  } catch (error) {
    return { ok: false, message: error instanceof Error && /^[请账任]/.test(error.message) ? error.message : "连接中断，请刷新核对任务结果。" };
  }
}

function maintain(row: SystemAccountSet) {
  const remove = row.status === "ARCHIVED";
  const warning = remove ? "删除后无法撤销，保留备份和审计记录。" : "归档前将备份，归档后无法登录。";
  if (!row.id || !window.confirm(row.name + " · " + warning)) return;
  const confirmCode = window.prompt("请输入账套编码 " + row.code + " 确认操作");
  if (confirmCode !== row.code) return;
  void run(() => follow("/maintenance", { action: remove ? "DELETE" : "ARCHIVE", expectedAccountSetId: row.id, confirmCode }));
}

function state(row: SystemAccountSet) {
  const value = row === current.value && confirmed.value ? activation.value?.state : row.openingState;
  return value === "LOCKED" ? "已正式启用" : value === "OPEN" ? "期初开放" : "待确认";
}

async function refresh(context: number) {
  const [list, status, copies, authorized] = await Promise.all([
    props.isAdmin ? fetchManagedAccountSets() : { accountSets: props.accountSets },
    props.canMaintain ? fetchCurrentInventoryActivation() : { activation: null },
    props.canMaintain ? fetchCurrentAccountSetBackups() : { backups: [] },
    fetchAccountSets()
  ]);
  if (context !== version) return;
  managed.value = list.accountSets;
  activation.value = status.activation;
  backups.value = copies.backups;
  if (!copies.backups.some(item => item.backupName === backupName.value)) backupName.value = "";
  if (authorized.accountSets.length) emit("accountSetsChanged", authorized.accountSets.filter(row => row.status === "READY"));
  if (!list.accountSets.length || (props.canMaintain && !confirmed.value)) {
    message.value += " 无法确认当前账套，请刷新。";
  }
}

async function run(action: () => Promise<{ ok: boolean; message: string }>, refreshAfter = true) {
  if (busy.value || !props.canManage) return;
  const context = version;
  busy.value = true;
  message.value = "";
  try {
    const result = await action();
    if (context !== version) return;
    message.value = result.message;
    if (refreshAfter && result.ok) await refresh(context);
  } finally {
    if (context === version) busy.value = false;
  }
}

function reload() {
  return run(async () => ({ ok: true, message: "" }));
}

function locationAction(save: boolean) {
  const context = version;
  return run(async () => {
    const result = await backupLocationSettings(save ? directory.value : undefined);
    if (context === version && result.ok) {
      directory.value = result.directory;
      directoryLoaded.value = true;
    }
    return result;
  }, false);
}

// Focus refreshes the authorized projection. Keep open forms pinned to their original version.
watch(() => props.accountSets, authorized => {
  const byId = new Map(authorized.map(row => [row.id, row]));
  managed.value = managed.value.map(row => {
    const fresh = byId.get(row.id);
    return fresh && fresh.version != null && fresh.version >= (row.version ?? 0)
      ? { ...row, name: fresh.name, version: fresh.version } : row;
  });
});

watch(() => [props.currentAccountSetCode, props.canManage, props.isAdmin, props.canMaintain], async () => {
  const context = ++version;
  retry = undefined;
  dialog.value?.close();
  managed.value = [];
  activation.value = null;
  backupName.value = word.value = directory.value = message.value = "";
  backups.value = [];
  busy.value = clearBusinessData.value = directoryLoaded.value = false;
  if (!props.canManage) return;
  const pending = sessionStorage.getItem(jobKey);
  await reload();
  if (context === version && pending) await run(() => follow("/jobs/" + encodeURIComponent(pending)));
  if (context === version && confirmed.value) {
    const notice = message.value;
    if (props.isAdmin) await locationAction(false);
    if (context === version && notice) message.value = notice;
  }
}, { immediate: true });

onBeforeUnmount(() => { version++; });

function switchTo(code: string) {
  if (!choices.value.some(row => row.code === code) || busy.value || !props.canManage || code === props.currentAccountSetCode) return;
  dialog.value?.close();
  emit("accountSetSwitchRequested", code);
}

function quickSwitch(event: Event) {
  const input = event.target as HTMLSelectElement;
  switchTo(input.value);
  input.value = "";
}

function toggle(row: SystemAccountSet) {
  const enable = row.status === 'DISABLED';
  if (row !== current.value && window.confirm("确定" + (enable ? "启用" : "停用") + "账套「" + row.name + " / " + row.code + "」？")) {
    void run(() => setAccountSetEnabled(row.code, enable));
  }
}

function backup() {
  const expectedAccountSetId = current.value?.id;
  if (confirmed.value && expectedAccountSetId) void run(() => follow("/current/backups", { expectedAccountSetId }));
}

function restore() {
  const id = current.value?.id;
  if (id && open.value && backupName.value && window.confirm("将覆盖 " + target.value + " 的现有数据。确定恢复备份「" + backupName.value + "」？")) {
    if (window.prompt("输入当前账套编码确认覆盖，期初已锁定时禁止恢复") === props.currentAccountSetCode) {
      void run(() => follow("/current/backups/" + encodeURIComponent(backupName.value) + "/restore", { expectedAccountSetId: id }));
    }
  }
}

function activate() {
  const id = current.value?.id;
  if (id && open.value && current.value?.initialized && window.confirm("正式启用 " + target.value + " 将永久锁定库存期初，无法撤销。确定继续？")) {
    void run(() => activateCurrentInventory(id));
  }
}

function repair() {
  const id = current.value?.id;
  if (!id || !canRepair.value) return;
  if (!window.confirm("确定为 " + target.value + " 补齐初始化状态？保留全部业务数据、编号规则与流水，期初仍锁定。")) return;
  void run(() => repairLockedInitialization(id));
}

function reset() {
  const expectedAccountSetId = current.value?.id;
  if (!expectedAccountSetId || !canReset.value || word.value !== "重置") return;
  const clear = clearBusinessData.value;
  if (!window.confirm(resetWarning + "。\n确定重置 " + target.value + (clear ? " 并清空业务数据" : "（保留业务数据）") + "？")) return;
  word.value = "";
  clearBusinessData.value = false;
  void run(() => initializeCurrentAccountSet({ expectedAccountSetId, clearBusinessData: clear }));
}

function cancelDialog(event: Event) {
  if (busy.value) event.preventDefault();
}

const editing = ref<SystemAccountSet>();
const validName = computed(() => !!name.value.trim() && Array.from(name.value.trim()).length <= 200);

function openRename(row: SystemAccountSet) {
  editing.value = row;
  name.value = row.name;
  message.value = "";
  void nextTick(() => {
    dialog.value?.showModal();
    dialog.value?.querySelector("input")?.select();
  });
}

function saveName() {
  const row = editing.value;
  if (!row || !validName.value) return;
  const context = version;
  return run(async () => {
    const result = await renameAccountSet(row, name.value.trim());
    if (context === version && result.account) {
      const updated = result.account;
      managed.value = rows.value.map(item => item.id === updated.id ? updated : item);
      emit("accountSetsChanged", props.accountSets.map(item => item.id === updated.id ? updated : item));
      dialog.value?.close();
    }
    return result;
  });
}

function openCreate() {
  editing.value = undefined;
  retry = undefined;
  name.value = message.value = "";
  environment.value = "正式";
  created.value = undefined;
  dialog.value?.showModal();
}

function create() {
  if (!name.value || created.value) return;
  const context = version;
  void run(async () => {
    const result = await follow("", { name: name.value, environment: environment.value });
    if (context === version && result.ok) {
      await refresh(context);
      if (context === version) created.value = managed.value.find(row => row.id === result.id && row.status === "READY");
    }
    return result;
  }, false);
}
</script>

<style scoped>
.accounts { display: grid; gap: 14px; padding: 16px; color: var(--erp-color-text); font-size: var(--erp-font-size-md); grid-template-columns: minmax(0, 1fr); }
.line { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
article, .panel, dialog { border: 1px solid var(--erp-color-border); border-radius: var(--erp-radius-md); padding: 18px; background: var(--erp-color-surface); }
.identity, small { color: var(--erp-color-primary); background: var(--erp-color-surface-subtle); padding: 8px 12px; border-radius: 6px; width: fit-content; }
small { padding: 3px 6px; border: 1px solid currentColor; white-space: nowrap; }
h3, summary { font-weight: 600; font-size: var(--erp-font-size-lg); margin: 0 auto 0 0; }
summary { cursor: pointer; }
details details { margin-top: 20px; }
details details summary { font-size: inherit; }
.scroll { overflow: auto; }
.accounts table { table-layout: auto; min-width: 840px; width: 100%; border-collapse: collapse; margin-top: 12px; }
.accounts th, .accounts td, .resource { text-align: left; border-bottom: 1px solid var(--erp-color-border-subtle); padding: 12px; overflow-wrap: anywhere; }
th, .active { background: var(--erp-color-surface-subtle); }
th, p { color: var(--erp-color-text-secondary); }
th { white-space: nowrap; }
.accounts td:first-child { min-width: 160px; max-width: 340px; white-space: normal; }
.accounts td:last-child { min-width: 360px; width: 36%; }
select[aria-label="快捷切换账套"] { max-width: 240px; }
.identity, .accounts strong { overflow-wrap: anywhere; max-width: 100%; }
dialog input:not([type]) { width: 100%; box-sizing: border-box; margin-block: 8px 16px; }
select, input:not([type]) { min-height: 34px; border: 1px solid var(--erp-color-border); padding: 0 10px; border-radius: 6px; max-width: 100%; }
.panel input { flex: 1; }
.danger { border-left: 4px solid var(--erp-color-danger); }
.danger h3, .warning { color: var(--erp-color-danger); }
hr { border: 0; border-top: 1px solid var(--erp-color-border-subtle); margin: 18px 0; }
.notice { position: sticky; top: 8px; z-index: 2; background: var(--erp-color-surface); padding: 12px; margin: 0; box-shadow: var(--erp-shadow-popover); }
dialog { width: min(420px, 90vw); color: inherit; box-shadow: var(--erp-shadow-popover); overflow-wrap: anywhere; }
dialog::backdrop { background: rgb(24 42 60 / 36%); }
dialog .line { justify-content: flex-end; }
form > label { display: grid; gap: 8px; margin-top: 20px; }
fieldset { border: 0; padding: 8px 0; margin: 16px 0; }
fieldset label { margin-right: 18px; }
</style>
