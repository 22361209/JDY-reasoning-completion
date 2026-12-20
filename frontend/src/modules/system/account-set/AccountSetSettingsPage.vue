<template>
  <section class="accounts" data-testid="account-set-settings-page">
    <DocumentCommandHeader title="账套管理" subtitle="切换账套会刷新业务页签。备份、正式启用与重置仅针对当前登录账套。" show-subtitle>
      <template #actions>
        <select aria-label="快捷切换账套" :disabled="busy || !canManage" @change="quickSwitch">
          <option value="">快捷切换</option>
          <option v-for="row in choices" :key="row.code" :value="row.code">{{ row.name }} · {{ row.environment }}</option>
        </select>
        <AppButton variant="primary" data-testid="account-set-create" :disabled="busy || !canManage" @click="openCreate">新建账套</AppButton>
      </template>
    </DocumentCommandHeader>
    <div v-if="current" class="line identity">
      当前登录 <strong>{{ current.name }}</strong><span>{{ current.environment }}</span> · {{ state(current) }}
    </div>
    <p v-if="message && !dialog?.open" class="notice" role="status">{{ message }}</p>
    <article>
      <div class="line"><h3>账套列表</h3><AppButton size="compact" :disabled="busy || !canManage" @click="reload">刷新</AppButton></div>
      <div class="scroll">
        <table>
          <thead><tr><th>账套名称</th><th>用途</th><th>访问状态</th><th>期初状态</th><th>操作</th></tr></thead>
          <tbody>
            <tr v-for="row in rows" :key="row.code" :class="{ active: row === current }">
              <td><strong>{{ row.name }}</strong> <small v-if="row === current">当前</small></td>
              <td>{{ row.environment }}</td>
              <td>{{ row.enabled === false ? "已停用" : "已启用" }}</td>
              <td>{{ state(row) }}</td>
              <td><div class="line">
                <AppButton size="compact" :disabled="busy || !canManage || row === current || row.enabled === false"
                  @click="switchTo(row.code)">切换进入</AppButton>
                <AppButton size="compact" :disabled="busy || !canManage || row === current"
                  @click="toggle(row)">{{ row.enabled === false ? "启用" : "停用" }}</AppButton>
              </div></td>
            </tr>
          </tbody>
        </table>
      </div>
    </article>

    <template v-if="canManage && current">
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
            <option v-for="item in backups" :key="item.id" :value="item.backupName">
              {{ item.backupName }} · {{ item.createdAt }} · {{ item.rowCount }} 行
            </option>
          </select>
          <AppButton :disabled="busy || !backupName || !open || !current.canInitialize" @click="restore">恢复所选备份</AppButton>
        </div>
        <p v-if="!open || !current.canInitialize">仅期初开放且有独立数据空间的账套可覆盖恢复。</p>
        <h4>全平台备份默认目录</h4>
        <div class="line">
          <input v-model.trim="directory" aria-label="全平台备份默认目录" :disabled="busy || !directoryLoaded" />
          <AppButton :disabled="busy || !directory || !directoryLoaded" @click="locationAction(true)">保存默认位置</AppButton>
          <AppButton :disabled="busy" @click="locationAction(false)">重新加载</AppButton>
        </div>
        <details>
          <summary>技术与资源信息</summary>
          <div v-for="row in rows" :key="row.code" class="resource">
            <strong>{{ row.name }} / {{ row.code }}</strong>
            <p>tenant_schema　{{ row.schemaName || "—" }}　附件目录　{{ row.attachmentPrefix || "—" }}　Redis 前缀　{{ row.redisKeyPrefix || "—" }}</p>
            <p v-if="!row.initialized && row.openingState === 'LOCKED'" class="warning">{{ row.cannotInitializeReason }}</p>
          </div>
        </details>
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
      <h3 id="create-title">{{ created ? "账套已创建" : "新建账套" }}</h3>
      <template v-if="created">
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
          <label v-for="purpose in ['正式账套', '测试账套']" :key="purpose">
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
import { computed, onBeforeUnmount, ref, watch } from "vue";
import AppButton from "../../../components/ui/AppButton.vue";
import DocumentCommandHeader from "../../../components/DocumentCommandHeader.vue";
import {
  activateCurrentInventory, backupCurrentAccountSet, backupLocationSettings, createAccountSet,
  fetchCurrentAccountSetBackups, fetchCurrentInventoryActivation, fetchManagedAccountSets,
  initializeCurrentAccountSet, repairLockedInitialization, restoreCurrentAccountSetBackup, setAccountSetEnabled,
  type AccountSetBackup, type SystemAccountSet, type SystemInventoryActivation
} from "../../../services/systemApi";

const props = defineProps<{ accountSets: SystemAccountSet[]; currentAccountSetCode: string; canManage: boolean; isAdmin: boolean }>();
const emit = defineEmits<{
  accountSetsChanged: [accountSets: SystemAccountSet[]];
  accountSetSwitchRequested: [accountSetCode: string];
}>();
const managed = ref<SystemAccountSet[]>([]);
const rows = computed(() => managed.value.length ? managed.value : props.accountSets);
const current = computed(() => rows.value.find(row => row.code === props.currentAccountSetCode));
const choices = computed(() => rows.value.filter(row => row !== current.value && row.enabled !== false));
const target = computed(() => current.value?.name + " / " + props.currentAccountSetCode);
const activation = ref<SystemInventoryActivation | null>(null);
const confirmed = computed(() => !!current.value?.id && current.value.id === activation.value?.accountSetId
  && activation.value.accountSetCode === props.currentAccountSetCode);
const open = computed(() => confirmed.value && activation.value?.state === "OPEN" && current.value?.openingState === "OPEN");
const resetWarning = "即使不勾选清空业务数据，也会将所有单据编号规则与流水重置为系统默认（自定义前缀、位宽及启停配置将被清除）";
const canRepair = computed(() => props.isAdmin && confirmed.value && activation.value?.state === "LOCKED"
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
const environment = ref("正式账套");
let version = 0;

function state(row: SystemAccountSet) {
  const value = row === current.value && confirmed.value ? activation.value?.state : row.openingState;
  return value === "LOCKED" ? "已正式启用" : value === "OPEN" ? "期初开放" : "待确认";
}

async function refresh(context: number) {
  const [list, status, copies] = await Promise.all([
    fetchManagedAccountSets(), fetchCurrentInventoryActivation(), fetchCurrentAccountSetBackups()
  ]);
  if (context !== version) return;
  managed.value = list.accountSets;
  activation.value = status.activation;
  backups.value = copies.backups;
  if (!copies.backups.some(item => item.backupName === backupName.value)) backupName.value = "";
  if (list.accountSets.length) emit("accountSetsChanged", list.accountSets.filter(row => row.enabled !== false));
  if (!list.accountSets.length || !confirmed.value) {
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
    if (refreshAfter) await refresh(context);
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

watch(() => [props.currentAccountSetCode, props.canManage], async () => {
  const context = ++version;
  dialog.value?.close();
  managed.value = [];
  activation.value = null;
  backupName.value = word.value = directory.value = message.value = "";
  backups.value = [];
  busy.value = clearBusinessData.value = directoryLoaded.value = false;
  if (!props.canManage) return;
  await reload();
  if (context === version && confirmed.value) await locationAction(false);
}, { immediate: true });

onBeforeUnmount(() => { version++; });

function switchTo(code: string) {
  if (!code || busy.value || !props.canManage || code === props.currentAccountSetCode) return;
  dialog.value?.close();
  emit("accountSetSwitchRequested", code);
}

function quickSwitch(event: Event) {
  const input = event.target as HTMLSelectElement;
  switchTo(input.value);
  input.value = "";
}

function toggle(row: SystemAccountSet) {
  const enable = row.enabled === false;
  if (row !== current.value && window.confirm("确定" + (enable ? "启用" : "停用") + "账套「" + row.name + " / " + row.code + "」？")) {
    void run(() => setAccountSetEnabled(row.code, enable));
  }
}

function backup() {
  if (confirmed.value) void run(backupCurrentAccountSet);
}

function restore() {
  const id = current.value?.id;
  if (id && open.value && backupName.value && window.confirm("将覆盖 " + target.value + " 的现有数据。确定恢复备份「" + backupName.value + "」？")) {
    void run(() => restoreCurrentAccountSetBackup(backupName.value, id));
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

function openCreate() {
  name.value = message.value = "";
  environment.value = "正式账套";
  created.value = undefined;
  dialog.value?.showModal();
}

function create() {
  if (!name.value || created.value) return;
  const context = version;
  void run(async () => {
    const result = await createAccountSet({ name: name.value, environment: environment.value });
    if (context === version && result.ok && result.accountSet) created.value = result.accountSet;
    return result;
  });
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
table { width: 100%; border-collapse: collapse; margin-top: 12px; }
th, td, .resource { text-align: left; border-bottom: 1px solid var(--erp-color-border-subtle); padding: 12px; overflow-wrap: anywhere; }
th, .active { background: var(--erp-color-surface-subtle); }
th, p { color: var(--erp-color-text-secondary); }
td:last-child { min-width: 180px; }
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
