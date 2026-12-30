<template>
  <AppNoPermission v-if="!canManage" :code="PERMISSIONS.SYSTEM_ACCOUNT_SET_MANAGE" />
  <template v-else>
  <SettingsShell class="accounts" data-testid="account-set-settings-page">
    <StandardListPage title="账套管理" :detail="false" :switchable="false" :left-tree="false"
      :busy="busy" :page="page" :pages="pages" @page="page=$event" @page-size="size=$event;page=1"
      :pagination="{total:rows.length,size,sizes:[20,50,100],prefix:'account-sets'}">
      <template #filters>
        <div class="erp-settings-toolbar account-tools">
          <AppButton variant="secondary" :disabled="busy" @click="reload">刷新</AppButton>
          <span v-if="current" class="identity" :title="target">当前登录 · <strong>{{ current.name }}</strong> · {{ purposeLabel(current.environment) }} · {{ state(current) }}</span>
          <select aria-label="快捷切换账套" :disabled="busy || !canManage" @change="quickSwitch">
            <option value="">快捷切换</option>
            <option v-for="row in choices" :key="row.code" :value="row.code">{{ row.name }} · {{ purposeLabel(row.environment) }}</option>
          </select>
          <AppButton v-if="isAdmin" variant="create" data-testid="account-set-create" :disabled="busy" @click="openCreate">+ 新建账套</AppButton>
        </div>
      </template>
      <TableCore test-id="account-grid" table-label="账套列表" layout-key="settings:accounts" fill-width
        :columns="columns" :rows="rows.slice((page-1)*size,page*size)" :row-key="row=>row.code"
        :filter-value="cell" :cell-title="cell">
        <template #cell="{row,column}">
          <div v-if="column.key==='actions'" class="line actions">
            <small v-if="row === current">当前账套</small>
            <AppButton v-else size="xs" variant="link" :disabled="busy || row === current || row.status !== 'READY'"
              @click="switchTo(row.code)">切换进入</AppButton>
            <AppButton size="xs" variant="link" v-if="isAdmin && ['READY','DISABLED','ARCHIVED'].includes(row.status || '')">
              <template #menu>
                <AppButton v-if="isAdmin && canMaintain && (row.status === 'READY' || row.status === 'DISABLED')"
                size="xs" variant="link" :disabled="busy || row.version == null" @click="openRename(row)">修改名称</AppButton>
                <AppButton v-if="isAdmin && (row.status === 'READY' || row.status === 'DISABLED')" size="xs" variant="link" :disabled="busy || row === current"
                @click="toggle(row)">{{ row.status === 'DISABLED' ? "启用" : "停用" }}</AppButton>
                <hr v-if="row.status === 'READY' || row.status === 'ARCHIVED'">
                <AppButton v-if="isAdmin && (row.status === 'READY' || row.status === 'ARCHIVED')" size="xs" variant="link" tone="danger"
                :disabled="busy || row === current" @click="maintain(row)">
                {{ row.status === "ARCHIVED" ? "删除" : "归档" }}
                </AppButton>
                <small v-if="row === current">当前账套不能停用或归档</small>
              </template>
            </AppButton>
          </div>
          <StatusBadge v-else-if="column.key==='status' || column.key==='opening'" domain="account" appearance="text" :status="cell(row,column)" />
          <template v-else>{{ cell(row,column) }}</template>
        </template>
      </TableCore>
    </StandardListPage>
    <FeedbackToast v-if="!dialog && !approval" :message="message" />
    <div v-if="canMaintain && current" class="maintenance settings-scroll">
      <details class="erp-settings-section panel">
        <summary>运维与备份</summary>
        <h4>当前账套 · {{ target }}</h4>
        <div v-if="canRepair" class="line erp-settings-toolbar">
          <p class="warning">历史异常：未初始化但期初已锁定。补齐后可恢复正式过账。</p>
          <AppButton size="sm" :disabled="busy" @click="repair">补齐初始化状态（保留全部业务数据与期初锁）</AppButton>
        </div>
        <div class="line erp-settings-toolbar">
          <AppButton size="sm" :disabled="busy || !confirmed" @click="backup">备份当前账套</AppButton>
          <select v-model="backupName" aria-label="选择备份" :disabled="busy">
            <option value="">选择备份</option>
            <option v-for="item in backups" :key="item.backupName" :value="item.backupName">
              {{ formatDateTime(item.createdAt) }} · {{ formatDecimal(item.sizeBytes, "integer") }} 字节
            </option>
          </select>
          <AppButton size="sm" :disabled="busy || !backupName || !canRestore" @click="restore">恢复所选备份</AppButton>
        </div>
        <p>当前账套或备份已锁定期初、有正式库存时禁止覆盖恢复。恢复期间会退出登录，请重新登录后查看任务。</p>
        <div v-for="item in backups" :key="item.backupName" class="resource">
          {{ formatDateTime(item.createdAt) }} · {{ formatDecimal(item.sizeBytes, "integer") }} 字节
          · 平台备份目录 / {{ item.backupName }}.dump
          <p>SHA256 {{ item.sha256 ? "已记录，恢复前复核" : "缺失" }}　{{ item.sha256 }}</p>
        </div>
        <h4 v-if="isAdmin">全平台备份默认目录</h4>
        <div v-if="isAdmin" class="line erp-settings-toolbar">
          <input v-model.trim="directory" aria-label="全平台备份默认目录" :disabled="busy || !directoryLoaded" />
          <AppButton size="sm" :disabled="busy || !directory || !directoryLoaded" @click="locationAction(true)">保存默认位置</AppButton>
          <AppButton size="sm" :disabled="busy" @click="locationAction(false)">重新加载</AppButton>
        </div>
      </details>

      <details class="erp-settings-section danger">
        <summary>危险操作区 · 正式启用、重置与历史采购清理</summary>
        <LegacyPurchaseCleanup :key="currentAccountSetCode" :account="currentAccountSetCode" />
        <p v-if="!isAdmin">重置与正式启用账套仅平台超级管理员可操作。</p>
        <template v-else>
          <p>操作目标　<strong>{{ target }}</strong></p>
          <div class="line erp-settings-toolbar">
            <AppButton size="sm" variant="danger" :disabled="busy || !canActivate" disabled-reason="请先确认初始化完成且期初未锁定" data-testid="account-set-inventory-activate"
              @click="activate">正式启用当前账套</AppButton>
            <span>永久锁定库存期初，无法撤销。请先核对期初数量和成本。</span>
          </div>
          <p v-if="!current.initialized && open">账套尚未初始化，请先重置后再正式启用。</p>
          <hr />
          <h4>重置当前账套 · {{ target }}</h4>
          <p class="warning">{{ resetWarning }}。请先备份。</p>
          <p v-if="!canReset">{{ current.cannotInitializeReason || "期初已锁定或状态未确认，无法重置。" }}</p>
          <div class="line erp-settings-toolbar">
            <label><input v-model="clearBusinessData" type="checkbox" :disabled="!canReset || busy" /> 清空业务数据</label>
            <input v-model.trim="word" aria-label="重置确认词" placeholder="输入“重置”确认" :disabled="!canReset || busy" />
            <AppButton size="sm" variant="danger" :disabled-reason="current.cannotInitializeReason || '请确认期初未锁定并输入重置'" :disabled="busy || !canReset || word !== '重置'" @click="reset">重置当前账套</AppButton>
          </div>
        </template>
      </details>
    </div>

    <SettingsDialog v-if="approval" class="settings-modal" :label="approval.title" :busy="busy" @close="approval=undefined">
      <h3>{{ approval.title }}</h3>
      <p>{{ approval.warning }}</p>
      <form class="erp-settings-fields" @submit.prevent="approve">
        <label v-if="approval.code">输入账套编码 {{ approval.code }} 确认
          <input v-model="confirmCode" required autocomplete="off" :disabled="busy">
        </label>
        <DialogFooter class="settings-actions">
          <template #cancel><AppButton variant="secondary" type="button" :disabled="busy" @click="approval=undefined">取消</AppButton></template>
          <template #confirm><AppButton variant="danger" type="submit" :disabled="busy || (!!approval.code && confirmCode!==approval.code)">确认{{ approval.title }}</AppButton></template>
        </DialogFooter>
      </form>
    </SettingsDialog>
    <SettingsDialog v-if="dialog" class="settings-modal" :busy="busy" @close="dialog=false"
      :label="editing ? '修改账套名称' : created ? '账套已创建' : '新建账套'">
      <h3 id="create-title">{{ editing ? "修改账套名称" : created ? "账套已创建" : "新建账套" }}</h3>
      <form class="account-form" v-if="editing" @submit.prevent="saveName">
        <p>账套编码　{{ editing.code }}</p>
        <label class="erp-settings-toolbar">账套名称<input v-model="name" autofocus required :disabled="busy" /></label>
        <p v-if="!validName">请输入 1 至 200 字的账套名称。</p>
        <DialogFooter class="settings-actions">
          <template #cancel><AppButton variant="secondary" :disabled="busy" @click="dialog=false">取消</AppButton></template>
          <template #confirm><AppButton type="submit" variant="primary" :loading="busy" :disabled="busy || !validName">保存</AppButton></template>
        </DialogFooter>
      </form>
      <template v-else-if="created">
        <p><strong>{{ created.name }}</strong> {{ created.code }}</p>
        <p>留在当前账套不会撤销建账，稍后可从列表切换。</p>
        <DialogFooter class="settings-actions">
          <template #cancel><AppButton variant="secondary" :disabled="busy" @click="dialog=false">留在当前账套</AppButton></template>
          <template #confirm><AppButton variant="primary" :disabled="busy || !created.code" @click="switchTo(created.code)">立即切换进入</AppButton></template>
        </DialogFooter>
      </template>
      <form class="account-form" v-else @submit.prevent="create">
        <label class="erp-settings-toolbar">账套名称<input v-model.trim="name" autofocus required maxlength="200" :disabled="busy" /></label>
        <fieldset :disabled="busy">
          <legend>账套用途</legend>
          <label v-for="purpose in ['正式', '测试']" :key="purpose">
            <input v-model="environment" type="radio" name="environment" :value="purpose" /> {{ purpose }}
          </label>
        </fieldset>
        <DialogFooter class="settings-actions">
          <template #cancel><AppButton variant="secondary" :disabled="busy" @click="dialog=false">取消</AppButton></template>
          <template #confirm><AppButton type="submit" variant="primary" :loading="busy" :disabled="!name">创建账套</AppButton></template>
        </DialogFooter>
      </form>
      <p v-if="message" role="status">{{ message }}</p>
    </SettingsDialog>
  </SettingsShell>
  </template>
</template>

<script setup lang="ts">
import AppNoPermission from "../../../components/ui/AppNoPermission.vue"
import { usePermission } from "../../../shared/standards/permissions/usePermission"
import { PERMISSIONS } from "../../../shared/standards/permissions/permissionCatalog.generated.ts"
import { useSessionStore } from "../../../stores/session"

import StatusBadge from "../../../components/ui/StatusBadge.vue"
import { formatDateTime } from "../../../shared/ui-constitution/dateFormat"
import { formatDecimal } from "../../../shared/ui-constitution/numberFormat"
import { readWithin } from "../../../services/readWithin";
import { labelFor, purposeLabel } from "../../../components/list/displayLabels";
import FeedbackToast from "../../../components/FeedbackToast.vue";
import { clientUuid } from "../../../services/clientUuid.ts";
import LegacyPurchaseCleanup from "../../purchase/LegacyPurchaseCleanup.vue";
import { computed, onBeforeUnmount, ref, watch } from "vue";
import AppButton from "../../../components/ui/AppButton.vue";
import SettingsShell from "../../../components/SettingsShell.vue";
import SettingsDialog from "../../../components/SettingsDialog.vue";
import StandardListPage from "../../../components/StandardListPage.vue";
import TableCore, { type TableCoreColumn } from "../../../components/table/TableCore.vue";
import {
  renameAccountSet, fetchAccountSets, activateCurrentInventory, accountJob, fetchSystemSession, backupLocationSettings,
  fetchCurrentAccountSetBackups, fetchCurrentInventoryActivation, fetchManagedAccountSets,
  initializeCurrentAccountSet, repairLockedInitialization, setAccountSetEnabled,
  type AccountSetBackup, type SystemAccountSet, type SystemInventoryActivation
} from "../../../services/systemApi";

const props = defineProps<{ accountSets: SystemAccountSet[]; currentAccountSetCode: string; canManage: boolean; canMaintain: boolean; isAdmin: boolean; tenantAdmin: boolean }>();
const granted = usePermission().can(PERMISSIONS.SYSTEM_ACCOUNT_SET_MANAGE)
const canManage = computed(() => props.canManage && granted.value)
const session = useSessionStore()
const isAdmin = computed(() => props.isAdmin && session.isPlatformAdmin.value)
const tenantAdmin = computed(() => props.tenantAdmin && session.userRoleCode.value === "ADMIN")
const canMaintain = computed(() => props.canMaintain && canManage.value)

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
const canRestore = computed(() => open.value && current.value?.canInitialize === true);
const canReset = computed(() => isAdmin.value && canMaintain.value && canRestore.value);
const canActivate = computed(() => isAdmin.value && canMaintain.value && open.value && current.value?.initialized === true);
const resetWarning = "编号规则将保留。勾选清空业务数据会删除单据、库存和资金转账记录";
const canRepair = computed(() => canMaintain.value && tenantAdmin.value && confirmed.value && activation.value?.state === "LOCKED"
  && current.value?.openingState === "LOCKED" && current.value.initialized === false);
const busy = ref(false);
const message = ref("");
const word = ref("");
const clearBusinessData = ref(false);
const backups = ref<AccountSetBackup[]>([]);
const backupName = ref("");
const directory = ref("");
const directoryLoaded = ref(false);
const dialog = ref(false);
const confirmCode = ref("");
const approval = ref<{title:string;warning:string;code?:string;accept:(code:string)=>void}>();
function ask(title:string, warning:string, accept:(code:string)=>void, code?:string) {
  if (busy.value || !canManage.value || approval.value || code === "") return;
  confirmCode.value="";
  approval.value={title,warning,accept,code};
}
function approve() {
  const action=approval.value;
  if (busy.value || !action || (action.code && action.code!==confirmCode.value)) return;
  approval.value=undefined;
  action.accept(confirmCode.value);
}
const created = ref<{ name:string; code:string }>();
const name = ref("");
const environment = ref("正式");
let version = 0;

const labels: Record<string, string> = {
  PROVISIONING: "准备中", MIGRATING: "迁移中", READY: "运行中", DRAINING: "排空中",
  DISABLED: "已停用", MIGRATION_FAILED: "迁移异常", FAILED: "任务失败", ARCHIVED: "已归档", DELETED: "已删除",
  CREATE: "建账", BACKUP: "备份", RESTORE: "恢复", ARCHIVE: "归档", DELETE: "删除",
  PENDING: "等待执行", RUNNING: "执行中", RETRYING: "正在重试"
};
const page = ref(1);
const size = ref(20);
const pages = computed(() => Math.max(1, Math.ceil(rows.value.length / size.value)));
watch(pages, count => { page.value = Math.min(page.value, count); });
const columns: TableCoreColumn[] = [
  { key:"name", title:"账套名称", width:160, visibilityLocked:true },
  { key:"code", title:"账套编码", width:110 },
  { key:"environment", title:"用途", width:100 },
  { key:"status", title:"访问状态", width:100 },
  { key:"opening", title:"期初状态", width:105 },
  { key:"actions", title:"操作", width:165, minWidth:165, filterable:false, visibilityLocked:true }
];
function cell(row:SystemAccountSet, column:TableCoreColumn) {
  switch(column.key) {
    case "name": return row.name;
    case "code": return row.code;
    case "environment": return purposeLabel(row.environment);
    case "status": return labelFor(labels,row.status);
    case "opening": return state(row);
    default: return "";
  }
}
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
  if (!row.id || !row.code || row===current.value || !isAdmin.value) return;
  ask(remove ? "删除账套" : "归档账套", row.name + " · " + warning, confirmCode=>{
    void run(() => follow("/maintenance", { action: remove ? "DELETE" : "ARCHIVE", expectedAccountSetId: row.id, confirmCode }));
  },row.code);
}

function state(row: SystemAccountSet) {
  const value = row === current.value && confirmed.value ? activation.value?.state : row.openingState;
  return value === "LOCKED" ? "已正式启用" : value === "OPEN" ? "期初开放" : "待确认";
}

let refreshQuery: AbortController | undefined;
async function refresh(context: number, createdId?: string) {
  refreshQuery?.abort();
  const request = refreshQuery = new AbortController();
  try {
    const [list, status, copies, authorized] = await readWithin(signal => Promise.all([
      isAdmin.value ? fetchManagedAccountSets(signal) : null,
      canMaintain.value ? fetchCurrentInventoryActivation(signal) : { activation: null },
      canMaintain.value ? fetchCurrentAccountSetBackups(signal) : { backups: [] },
      fetchAccountSets(signal)
    ]), request.signal);
    if (context !== version || request !== refreshQuery) return;
    // A delegated administrator has only the authorized projection. Props still
    // describe the account before the write until the parent handles the event.
    managed.value = (list ?? authorized).accountSets;
    activation.value = status.activation;
    backups.value = copies.backups;
    if (!copies.backups.some(item => item.backupName === backupName.value)) backupName.value = "";
    if (authorized.accountSets.length) emit("accountSetsChanged", authorized.accountSets.filter(row => row.status === "READY"));
    if (!managed.value.length || (canMaintain.value && !confirmed.value)) {
      activation.value = null;
      message.value += " 无法确认当前账套，请刷新。";
    }
    if (createdId && created.value && dialog.value && !editing.value) {
      const ready = managed.value.find(row => row.id === createdId && row.status === "READY");
      if (ready) created.value = ready;
    }
  } catch {
    if (context === version && request === refreshQuery) message.value += " 账套刷新失败或超时，请手动刷新。";
  } finally {
    if (request === refreshQuery) refreshQuery = undefined;
  }
}

async function run(action: () => Promise<{ ok: boolean; message: string }>, refreshAfter = true) {
  if (busy.value || !canManage.value) return;
  const context = version;
  refreshQuery?.abort();
  refreshQuery = undefined;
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

watch(() => [props.currentAccountSetCode, canManage.value, isAdmin.value, canMaintain.value], async () => {
  const context = ++version;
  refreshQuery?.abort();
  retry = undefined;
  approval.value=undefined;
  dialog.value=false;
  managed.value = [];
  activation.value = null;
  backupName.value = word.value = directory.value = message.value = "";
  backups.value = [];
  busy.value = clearBusinessData.value = directoryLoaded.value = false;
  if (!canManage.value) return;
  const pending = sessionStorage.getItem(jobKey);
  await reload();
  if (context === version && pending) await run(() => follow("/jobs/" + encodeURIComponent(pending)));
  if (context === version && confirmed.value) {
    const notice = message.value;
    if (isAdmin.value) await locationAction(false);
    if (context === version && notice) message.value = notice;
  }
}, { immediate: true });

onBeforeUnmount(() => { version++; refreshQuery?.abort(); });

function switchTo(code: string) {
  if (!choices.value.some(row => row.code === code) || busy.value || !canManage.value || code === props.currentAccountSetCode) return;
  dialog.value=false;
  emit("accountSetSwitchRequested", code);
}

function quickSwitch(event: Event) {
  const input = event.target as HTMLSelectElement;
  switchTo(input.value);
  input.value = "";
}

function toggle(row: SystemAccountSet) {
  const enable = row.status === 'DISABLED';
  if (row !== current.value && isAdmin.value) {
    ask(enable ? "启用账套" : "停用账套",row.name+" / "+row.code,()=>{
      void run(() => setAccountSetEnabled(row.code, enable));
    });
  }
}

function backup() {
  const expectedAccountSetId = current.value?.id;
  if (confirmed.value && expectedAccountSetId) void run(() => follow("/current/backups", { expectedAccountSetId }));
}

function restore() {
  const id = current.value?.id;
  const copy=backupName.value;
  if (!id || !canRestore.value || !copy) return;
  ask("恢复备份","将用备份「"+copy+"」覆盖 "+target.value+" 的现有数据。期初已锁定时禁止恢复，恢复期间会退出登录。",()=>{
    if (canRestore.value && current.value?.id===id && copy===backupName.value)
      void run(() => follow("/current/backups/" + encodeURIComponent(copy) + "/restore", { expectedAccountSetId:id }));
  },props.currentAccountSetCode);
}

function activate() {
  const id=current.value?.id;
  if (!id || !canActivate.value) return;
  ask("正式启用","正式启用 "+target.value+" 将永久锁定库存期初，无法撤销。",()=>{
    if(canActivate.value && current.value?.id===id) void run(()=>activateCurrentInventory(id));
  });
}

function repair() {
  const id=current.value?.id;
  if (!id || !canRepair.value) return;
  ask("补齐初始化状态",target.value+" · 保留全部业务数据、编号规则与流水，期初仍锁定。",()=>{
    if(canRepair.value && current.value?.id===id) void run(()=>repairLockedInitialization(id));
  });
}

function reset() {
  const expectedAccountSetId=current.value?.id;
  if (!expectedAccountSetId || !canReset.value || word.value !== "重置") return;
  const clear=clearBusinessData.value;
  ask("重置账套",resetWarning+"。重置 "+target.value+(clear ? " 并清空业务数据。" : "（保留业务数据）。"),()=>{
    if (!canReset.value || current.value?.id!==expectedAccountSetId || word.value!=="重置") return;
    word.value="";
    clearBusinessData.value=false;
    void run(()=>initializeCurrentAccountSet({ expectedAccountSetId, clearBusinessData: clear }));
  });
}

const editing = ref<SystemAccountSet>();
const validName = computed(() => !!name.value.trim() && Array.from(name.value.trim()).length <= 200);

function openRename(row: SystemAccountSet) {
  editing.value = row;
  name.value = row.name;
  message.value = "";
  dialog.value=true;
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
      dialog.value=false;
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
  dialog.value=true;
}

function create() {
  if (!name.value || created.value) return;
  const context = version;
  void run(async () => {
    const result = await follow("", { name: name.value, environment: environment.value });
    if (context === version && result.ok) {
      created.value = {name: name.value, code: ""};
      void refresh(context, result.id);
    }
    return result;
  }, false);
}
</script>

<style scoped>
.accounts .standard-list { flex:1; min-height:170px; height:auto; }
.accounts :deep(.list-pagination) { justify-content:flex-start; border-radius:0; }
.account-tools { width:100%; flex-wrap:nowrap; }
.identity { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; margin-left:auto; }
.account-tools select { max-width:160px; }
.line { display:flex; gap:8px; align-items:center; flex-wrap:wrap; }
.actions { flex-wrap:nowrap; gap:4px; }
small { color:#174dbd; font-size:12px; }
.maintenance { flex:none; max-height:50%; padding-inline:12px; }
.panel input, .account-form input:not([type]) { flex:1; }
.resource { padding:6px 0; overflow-wrap:anywhere; }
.maintenance :is(h4,p) { margin:6px 0; overflow-wrap:anywhere; }
.maintenance select { max-width:100%; }
.danger summary,.warning { color:#a12821; }
fieldset { display:flex; gap:12px; border:0; margin:8px 0; padding:0; }
</style>
