<template>
  <section class="role-permission-page account-set-page" data-testid="account-set-settings-page">
    <DocumentCommandHeader
      title="账套管理"
      subtitle="当前采用共用应用容器，切换账套会刷新业务页签并绑定新的账套上下文；正式多库隔离会在后续迁移。"
      show-subtitle
    >
      <template #actions>
        <ActionBar :actions="accountSetActions" @action="handleAction" />
      </template>
    </DocumentCommandHeader>
    <div class="settings-grid">
      <section class="settings-card">
        <h3>账套列表</h3>
        <div class="account-set-list">
          <label v-for="accountSet in visibleAccountSets" :key="accountSet.code" class="account-set-row" :class="{ active: accountSet.code === currentAccountSetCode, disabled: accountSet.enabled === false }">
            <input v-model="selectedCode" type="radio" :value="accountSet.code" :disabled="currentOperationBusy" />
            <span>
              <strong>{{ accountSet.name }}</strong>
              <em>{{ accountSet.code }} / {{ accountSet.environment }} / {{ accountSet.schemaName || "public" }}</em>
            </span>
            <b>{{ accountSet.enabled === false ? "已禁用" : accountSet.initialized ? "已初始化" : "未初始化" }}</b>
          </label>
        </div>
      </section>
      <section class="settings-card" data-testid="account-set-inventory-activation" :data-state="inventoryActivation?.state || 'UNKNOWN'">
        <h3>当前账套正式启用</h3>
        <p>当前账套：{{ currentAccountSet?.name || currentAccountSetCode }}（{{ currentAccountSetCode }}）</p>
        <p><strong data-testid="account-set-inventory-activation-state">{{ inventoryActivationStatus }}</strong></p>
        <template v-if="inventoryActivation?.state === 'LOCKED'">
          <p data-testid="account-set-inventory-lock-reason">{{ inventoryLockReason }}</p>
          <p v-if="inventoryActivation.lockedAt">锁定时间：{{ inventoryActivation.lockedAt }}</p>
          <p>期初库存已永久锁定，不能再保存任何期初修改（包括备注）或初始化本账套。后续请通过正常库存单据调整库存。</p>
        </template>
        <p v-else>请先核对并保存期初库存。正式启用后将永久锁定期初，不能撤销，也不能再初始化本账套。首次成功发生正式库存操作时，也会自动锁定期初。</p>
        <ActionBar bar-class="settings-inline-actions" :actions="inventoryActivationActions" @action="handleInventoryActivationAction" />
        <p v-if="inventoryActivationMessage" class="form-message" role="status" data-testid="account-set-inventory-activation-message">{{ inventoryActivationMessage }}</p>
      </section>
      <section class="settings-card">
        <h3>状态与资源</h3>
        <p>共用应用容器，数据按账套 schema 隔离；附件和 Redis 使用账套前缀。</p>
        <dl v-if="selectedAccountSet" class="account-set-status">
          <dt>账套</dt>
          <dd>{{ selectedAccountSet.name }}（{{ selectedAccountSet.code }}）</dd>
          <dt>状态</dt>
          <dd>{{ selectedAccountSet.enabled === false ? "禁用" : "启用" }} / {{ selectedAccountSet.initialized ? "已初始化" : "未初始化" }}</dd>
          <dt>数据 schema</dt>
          <dd>{{ selectedAccountSet.schemaName || "public" }}</dd>
          <dt>附件目录</dt>
          <dd>{{ selectedAccountSet.attachmentPrefix || "account-sets/" + selectedAccountSet.code }}</dd>
          <dt>Redis 前缀</dt>
          <dd>{{ selectedAccountSet.redisKeyPrefix || selectedAccountSet.code }}</dd>
        </dl>
        <ActionBar bar-class="settings-inline-actions" :actions="statusActions" @action="handleAction" />
        <input v-model.trim="statusReason" :disabled="!canManage" data-testid="account-set-status-reason" placeholder="状态变更原因，可空" />
      </section>
      <section class="settings-card">
        <h3>备份与恢复</h3>
        <p>这里的备份保存在当前数据库，用于当前账套回退。防范数据库或主机故障，还需由运维人员另存完整备份。</p>
        <ActionBar bar-class="settings-inline-actions" :actions="backupActions" @action="handleAction" />
        <select v-model="selectedBackupName" :disabled="backups.length === 0" data-testid="account-set-backup-select">
          <option value="">选择备份</option>
          <option v-for="backup in backups" :key="backup.id" :value="backup.backupName">
            {{ backup.backupName }} / {{ backup.tableCount }} 表 / {{ backup.rowCount }} 行
          </option>
        </select>
        <ul class="account-set-backup-list">
          <li v-for="backup in backups.slice(0, 5)" :key="backup.id">
            <strong>{{ backup.backupName }}</strong>
            <span>{{ backup.createdAt }} / {{ backup.backupSchemaName }}</span>
          </li>
        </ul>
      </section>
      <section class="settings-card">
        <h3>完整备份文件</h3>
        <p>设置完整备份文件在服务器上的默认保存位置，适用于全部账套。运维工具未指定目录时使用此位置。</p>
        <label class="backup-location-field">
          <span>默认保存位置</span>
          <input v-model.trim="backupDirectory" :disabled="!canManage || backupLocationBusy || !backupLocationLoaded" data-testid="backup-default-directory" placeholder="服务器上已创建的目录绝对路径" />
        </label>
        <p>目录须由服务用户所有、权限为0700。这是服务器目录；与项目同盘保存无法防范整台主机故障。</p>
        <ActionBar bar-class="settings-inline-actions" :actions="backupLocationActions" @action="handleBackupLocationAction" />
        <p v-if="backupLocationMessage" class="form-message" role="status" data-testid="backup-location-message">{{ backupLocationMessage }}</p>
      </section>
      <section class="settings-card">
        <h3>新建账套</h3>
        <p>新账套会创建独立 tenant schema；用户和权限仍由平台统一管理。</p>
        <label>
          <span>账套编码</span>
          <input v-model.trim="createForm.code" :disabled="!canManage" data-testid="account-set-create-code" placeholder="如 TEST2026" />
        </label>
        <label>
          <span>账套名称</span>
          <input v-model.trim="createForm.name" :disabled="!canManage" data-testid="account-set-create-name" placeholder="如 测试账套" />
        </label>
        <label>
          <span>环境说明</span>
          <input v-model.trim="createForm.environment" :disabled="!canManage" data-testid="account-set-create-environment" />
        </label>
        <div class="settings-inline-fields">
          <label>
            <span>会计期间</span>
            <input v-model.trim="createForm.accountingPeriod" :disabled="!canManage" data-testid="account-set-create-accounting-period" />
          </label>
          <label>
            <span>业务期间</span>
            <input v-model.trim="createForm.businessPeriod" :disabled="!canManage" data-testid="account-set-create-business-period" />
          </label>
        </div>
        <ActionBar :actions="createActions" @action="handleAction" />
      </section>
      <section class="settings-card">
        <h3>本账套初始化</h3>
        <p>当前账套：{{ currentAccountSet?.name || currentAccountSetCode }}（{{ currentAccountSetCode }}）</p>
        <p>仅未正式启用、没有正式库存记录的独立账套可初始化。勾选清空业务数据后，会清空当前账套的业务单据、库存余额、库存期初和编号流水，保留主数据、用户、权限、账套配置和 BOM。</p>
        <p>共享 public 或未配置独立数据空间的账套不支持初始化，取消勾选清空业务数据也不能绕过此限制。</p>
        <p v-if="initializationBlockReason" role="status" data-testid="account-set-initialization-limit">{{ initializationBlockReason }}</p>
        <label class="settings-check">
          <input v-model="clearBusinessData" type="checkbox" :disabled="!canInitialize" data-testid="account-set-clear-business-data" />
          <span>清空开发期业务数据</span>
        </label>
        <input v-model.trim="confirmText" :disabled="!canInitialize" data-testid="account-set-confirm-text" placeholder="输入 初始化 确认执行" />
        <p v-if="message" class="form-message" data-testid="account-set-message">{{ message }}</p>
      </section>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import ActionBar from "../../../components/ActionBar.vue";
import { defineAction, type ActionBarItem } from "../../../components/actions/actionRegistry";
import DocumentCommandHeader from "../../../components/DocumentCommandHeader.vue";
import {
  activateCurrentInventory,
  backupCurrentAccountSet,
  backupLocationSettings,
  createAccountSet,
  fetchCurrentAccountSetBackups,
  fetchCurrentInventoryActivation,
  fetchManagedAccountSets,
  initializeCurrentAccountSet,
  inventoryActivationReasonLabels,
  restoreCurrentAccountSetBackup,
  setAccountSetEnabled,
  type AccountSetBackup,
  type SystemAccountSet,
  type SystemInventoryActivation
} from "../../../services/systemApi";

const props = defineProps<{
  accountSets: SystemAccountSet[];
  currentAccountSetCode: string;
  canManage: boolean;
}>();

const emit = defineEmits<{
  accountSetsChanged: [accountSets: SystemAccountSet[]];
  accountSetSwitchRequested: [accountSetCode: string];
}>();

const selectedCode = ref(props.currentAccountSetCode);
const clearBusinessData = ref(true);
const confirmText = ref("");
const message = ref("");
const managedAccountSets = ref<SystemAccountSet[]>([]);
const backups = ref<AccountSetBackup[]>([]);
const selectedBackupName = ref("");
const statusReason = ref("");
const backingUp = ref(false);
const restoring = ref(false);
const initializing = ref(false);
const creatingAccountSet = ref(false);
const inventoryActivation = ref<SystemInventoryActivation | null>(null);
const inventoryActivationLoading = ref(false);
const inventoryActivating = ref(false);
const inventoryActivationMessage = ref("");
let inventoryActivationRequestVersion = 0;
let accountContextVersion = 0;
const backupDirectory = ref("");
const backupLocationBusy = ref(false);
const backupLocationLoaded = ref(false);
const backupLocationMessage = ref("");
const createForm = reactive({
  code: "",
  name: "",
  environment: "本地开发",
  accountingPeriod: "2026-06",
  businessPeriod: "2026-06"
});

const visibleAccountSets = computed(() => managedAccountSets.value.length > 0 ? managedAccountSets.value : props.accountSets);
const selectedAccountSet = computed(() => visibleAccountSets.value.find((accountSet) => accountSet.code === selectedCode.value) ?? null);
const currentAccountSet = computed(() => visibleAccountSets.value.find((accountSet) => accountSet.code === props.currentAccountSetCode) ?? null);
const currentOperationBusy = computed(() => inventoryActivating.value || initializing.value || creatingAccountSet.value || backingUp.value || restoring.value);
const inventoryActivationStatus = computed(() => inventoryActivationLoading.value ? "正在加载期初状态…" : inventoryActivating.value ? "正在正式启用…" : inventoryActivation.value?.state === "LOCKED" ? "已正式启用 · 期初已锁定" : inventoryActivation.value?.state === "OPEN" ? "期初开放" : "期初状态未确认");
const inventoryLockReason = computed(() => inventoryActivation.value?.lockReason ? inventoryActivationReasonLabels[inventoryActivation.value.lockReason] : "当前账套已正式启用，期初已锁定。");
const initializationBlockReason = computed(() => {
  if (!props.canManage) return "当前账号无账套管理权限。";
  const schema = currentAccountSet.value?.schemaName?.trim().toLowerCase();
  if (!schema || schema === "public") return "当前账套使用共享 public 或未配置独立数据空间，禁止初始化。";
  if (inventoryActivationLoading.value) return "正在确认当前账套的期初状态，暂不能初始化。";
  if (!isCurrentInventoryActivation(inventoryActivation.value)) return "期初状态或当前账套未确认，请先重新加载状态。";
  if (inventoryActivation.value.state === "LOCKED") return "当前账套已正式启用或已有正式库存记录，禁止初始化。";
  return "";
});
const canInitialize = computed(() => !initializationBlockReason.value && !currentOperationBusy.value);
const inventoryActivationActions = computed<ActionBarItem[]>(() => [
  defineAction("activateInventory", {
    label: inventoryActivating.value ? "正式启用中…" : "正式启用当前账套",
    order: 20,
    variant: "primary",
    enabled: props.canManage && isCurrentInventoryActivation(inventoryActivation.value) && inventoryActivation.value?.state === "OPEN" && !inventoryActivationLoading.value && !currentOperationBusy.value,
    testId: "account-set-inventory-activate"
  }),
  defineAction("refresh", {
    label: "重新加载状态",
    enabled: props.canManage && !inventoryActivationLoading.value && !currentOperationBusy.value,
    testId: "account-set-inventory-activation-refresh"
  })
]);
const accountSetActions = computed<ActionBarItem[]>(() => [
  defineAction("switchAccountSet", {
    label: "切换账套",
    order: 35,
    enabled: props.canManage && !currentOperationBusy.value && Boolean(selectedCode.value) && selectedCode.value !== props.currentAccountSetCode && selectedAccountSet.value?.enabled !== false,
    testId: "account-set-switch"
  }),
  defineAction("initializeAccountSet", {
    label: initializing.value ? "初始化中…" : "初始化本账套",
    order: 55,
    variant: "primary",
    enabled: canInitialize.value,
    testId: "account-set-initialize"
  })
]);
const statusActions = computed<ActionBarItem[]>(() => [
  defineAction("enable", {
    enabled: props.canManage && Boolean(selectedAccountSet.value) && selectedAccountSet.value?.enabled !== true,
    testId: "account-set-enable"
  }),
  defineAction("disable", {
    enabled: props.canManage && Boolean(selectedAccountSet.value) && selectedAccountSet.value?.enabled !== false && selectedCode.value !== props.currentAccountSetCode,
    testId: "account-set-disable"
  })
]);
const backupActions = computed<ActionBarItem[]>(() => [
  defineAction("backupAccountSet", {
    label: "备份当前账套",
    order: 40,
    enabled: props.canManage && !currentOperationBusy.value,
    testId: "account-set-backup"
  }),
  defineAction("restoreAccountSet", {
    label: "恢复所选备份",
    order: 45,
    enabled: props.canManage && Boolean(selectedBackupName.value) && !currentOperationBusy.value,
    testId: "account-set-restore"
  })
]);
const createActions = computed<ActionBarItem[]>(() => [
  defineAction("create", {
    label: "新建账套",
    enabled: props.canManage && !currentOperationBusy.value,
    testId: "account-set-create"
  })
]);
const backupLocationActions = computed<ActionBarItem[]>(() => [
  defineAction("save", { label: "保存默认位置", enabled: props.canManage && backupLocationLoaded.value && !backupLocationBusy.value && Boolean(backupDirectory.value), testId: "backup-location-save" }),
  defineAction("refresh", { label: "重新加载", enabled: props.canManage && !backupLocationBusy.value, testId: "backup-location-reload" })
]);

async function handleBackupLocationAction(action: string) {
  if (!props.canManage || backupLocationBusy.value) return;
  backupLocationBusy.value = true;
  backupLocationMessage.value = "";
  try {
    const result = await backupLocationSettings(action === "save" ? backupDirectory.value : undefined);
    backupLocationMessage.value = result.message;
    if (result.ok) {
      backupDirectory.value = result.directory;
      backupLocationLoaded.value = true;
    }
  } finally {
    backupLocationBusy.value = false;
  }
}

watch(() => [props.currentAccountSetCode, props.canManage] as const, ([code]) => {
  accountContextVersion += 1;
  selectedCode.value = code;
  confirmText.value = "";
  clearBusinessData.value = true;
  message.value = "";
  backups.value = [];
  selectedBackupName.value = "";
  backingUp.value = false;
  restoring.value = false;
  initializing.value = false;
  creatingAccountSet.value = false;
  inventoryActivating.value = false;
  void loadInventoryActivation();
  void loadBackups();
}, { immediate: true });

onMounted(async () => {
  await handleBackupLocationAction("refresh");
  await loadManagedAccountSets();
});

onBeforeUnmount(() => {
  accountContextVersion += 1;
  inventoryActivationRequestVersion += 1;
});

async function switchSelected() {
  message.value = "";
  if (!props.canManage || currentOperationBusy.value || !selectedCode.value || selectedCode.value === props.currentAccountSetCode) {
    return;
  }
  emit("accountSetSwitchRequested", selectedCode.value);
}

function handleAction(actionKey: string) {
  if (actionKey === "switchAccountSet") {
    void switchSelected();
    return;
  }
  if (actionKey === "initializeAccountSet") {
    void initializeCurrent();
    return;
  }
  if (actionKey === "enable") {
    void updateSelectedEnabled(true);
    return;
  }
  if (actionKey === "disable") {
    void updateSelectedEnabled(false);
    return;
  }
  if (actionKey === "backupAccountSet") {
    void backupCurrent();
    return;
  }
  if (actionKey === "restoreAccountSet") {
    void restoreSelectedBackup();
    return;
  }
  if (actionKey === "create") {
    void createNewAccountSet();
  }
}

function isCurrentInventoryActivation(activation: SystemInventoryActivation | null): activation is SystemInventoryActivation {
  return Boolean(activation?.accountSetId?.trim())
    && activation?.accountSetCode === props.currentAccountSetCode
    && (!currentAccountSet.value?.id || activation.accountSetId === currentAccountSet.value.id)
    && (activation.state === "OPEN" || activation.state === "LOCKED");
}

async function loadInventoryActivation(preserveMessage = false) {
  const version = ++inventoryActivationRequestVersion;
  const context = accountContextVersion;
  inventoryActivation.value = null;
  if (!preserveMessage) inventoryActivationMessage.value = "";
  if (!props.canManage) {
    inventoryActivationLoading.value = false;
    inventoryActivationMessage.value = "当前账号无账套管理权限。";
    return;
  }
  inventoryActivationLoading.value = true;
  try {
    const result = await fetchCurrentInventoryActivation();
    if (version !== inventoryActivationRequestVersion || context !== accountContextVersion) return;
    if (result.ok && isCurrentInventoryActivation(result.activation)) {
      inventoryActivation.value = result.activation;
    } else if (!preserveMessage || !inventoryActivationMessage.value) {
      inventoryActivationMessage.value = result.message || "无法确认当前账套的期初状态，请重新加载。";
    }
  } finally {
    if (version === inventoryActivationRequestVersion && context === accountContextVersion) inventoryActivationLoading.value = false;
  }
}

function handleInventoryActivationAction(actionKey: string) {
  if (!props.canManage || currentOperationBusy.value || inventoryActivationLoading.value) return;
  if (actionKey === "refresh") {
    void loadInventoryActivation();
  } else if (actionKey === "activateInventory") {
    void activateInventory();
  }
}

async function activateInventory() {
  if (!props.canManage || currentOperationBusy.value || inventoryActivationLoading.value || !isCurrentInventoryActivation(inventoryActivation.value) || inventoryActivation.value?.state !== "OPEN") return;
  const expectedAccountSetId = inventoryActivation.value.accountSetId;
  const context = accountContextVersion;
  const name = currentAccountSet.value?.name || props.currentAccountSetCode;
  if (!window.confirm(`确定正式启用当前账套「${name}（${props.currentAccountSetCode}）」吗？\n\n请确认期初库存已核对并保存。正式启用不可撤销，期初库存将永久锁定，不能再修改数量、成本或备注，也不能再初始化本账套。后续请通过正常库存单据调整库存。`)) return;
  inventoryActivating.value = true;
  inventoryActivationMessage.value = "";
  try {
    const result = await activateCurrentInventory(expectedAccountSetId);
    if (context !== accountContextVersion) return;
    inventoryActivationMessage.value = result.message;
    if (result.ok && isCurrentInventoryActivation(result.activation)) {
      inventoryActivation.value = result.activation;
      confirmText.value = "";
    } else {
      if (!inventoryActivationMessage.value) inventoryActivationMessage.value = "无法确认正式启用结果，请重新加载状态。";
      await loadInventoryActivation(true);
    }
  } finally {
    if (context === accountContextVersion) inventoryActivating.value = false;
  }
}

async function loadManagedAccountSets() {
  if (!props.canManage) {
    managedAccountSets.value = props.accountSets;
    return;
  }
  const result = await fetchManagedAccountSets();
  managedAccountSets.value = result.accountSets.length > 0 ? result.accountSets : props.accountSets;
  if (result.accountSets.length > 0) {
    emit("accountSetsChanged", result.accountSets.filter((accountSet) => accountSet.enabled !== false));
  }
}

async function loadBackups() {
  const context = accountContextVersion;
  if (!props.canManage) {
    backups.value = [];
    return;
  }
  const result = await fetchCurrentAccountSetBackups();
  if (context !== accountContextVersion) return;
  backups.value = result.backups;
  if (!backups.value.some((backup) => backup.backupName === selectedBackupName.value)) {
    selectedBackupName.value = backups.value[0]?.backupName ?? "";
  }
}

async function updateSelectedEnabled(enabled: boolean) {
  message.value = "";
  if (!selectedCode.value) {
    return;
  }
  const action = enabled ? "启用" : "禁用";
  if (!window.confirm(`确定${action}账套「${selectedAccountSet.value?.name || selectedCode.value}」吗？`)) {
    return;
  }
  const result = await setAccountSetEnabled(selectedCode.value, enabled, statusReason.value);
  message.value = result.message;
  if (result.ok) {
    managedAccountSets.value = result.accountSets;
    emit("accountSetsChanged", result.accountSets.filter((accountSet) => accountSet.enabled !== false));
    statusReason.value = "";
  }
}

async function backupCurrent() {
  if (!props.canManage || currentOperationBusy.value) return;
  const context = accountContextVersion;
  message.value = "";
  backingUp.value = true;
  const result = await backupCurrentAccountSet();
  if (context !== accountContextVersion) return;
  backingUp.value = false;
  message.value = result.message;
  if (result.ok) {
    backups.value = result.backups;
    selectedBackupName.value = result.backup?.backupName ?? backups.value[0]?.backupName ?? "";
  }
}

async function restoreSelectedBackup() {
  if (!props.canManage || currentOperationBusy.value) return;
  const context = accountContextVersion;
  message.value = "";
  if (!selectedBackupName.value) {
    message.value = "请选择备份。";
    return;
  }
  if (!window.confirm(`确定将当前账套恢复到备份「${selectedBackupName.value}」吗？当前账套数据会被覆盖。`)) {
    return;
  }
  restoring.value = true;
  const result = await restoreCurrentAccountSetBackup(selectedBackupName.value);
  if (context !== accountContextVersion) return;
  restoring.value = false;
  message.value = result.message;
  if (result.ok) {
    backups.value = result.backups;
  }
  await loadInventoryActivation();
}

async function initializeCurrent() {
  if (!canInitialize.value || !inventoryActivation.value?.accountSetId) return;
  const expectedAccountSetId = inventoryActivation.value.accountSetId;
  const context = accountContextVersion;
  message.value = "";
  if (confirmText.value !== "初始化") {
    message.value = "请输入“初始化”后再执行。";
    return;
  }
  initializing.value = true;
  try {
    const result = await initializeCurrentAccountSet({ clearBusinessData: clearBusinessData.value, expectedAccountSetId });
    if (context !== accountContextVersion) return;
    message.value = result.message || (result.ok ? "本账套已初始化。" : "本账套初始化失败。");
    if (result.ok) {
      confirmText.value = "";
      const updatedAccountSet = result.accountSet;
      if (updatedAccountSet) {
        managedAccountSets.value = visibleAccountSets.value.map((accountSet) => accountSet.code === updatedAccountSet.code ? updatedAccountSet : accountSet);
        emit("accountSetsChanged", managedAccountSets.value.filter((accountSet) => accountSet.enabled !== false));
      }
    }
    await loadInventoryActivation();
  } finally {
    if (context === accountContextVersion) initializing.value = false;
  }
}

async function createNewAccountSet() {
  if (!props.canManage || currentOperationBusy.value) return;
  const context = accountContextVersion;
  message.value = "";
  if (!createForm.code || !createForm.name) {
    message.value = "请填写账套编码和账套名称。";
    return;
  }
  creatingAccountSet.value = true;
  try {
    const result = await createAccountSet({ ...createForm });
    if (context !== accountContextVersion) return;
    message.value = result.message || (result.ok ? "账套已创建。" : "账套创建失败。");
    if (!result.ok) return;
    selectedCode.value = result.accountSet?.code || createForm.code.toUpperCase();
    if (result.accountSets.length > 0) {
      managedAccountSets.value = result.accountSets;
      emit("accountSetsChanged", result.accountSets.filter((accountSet) => accountSet.enabled !== false));
    }
    createForm.code = "";
    createForm.name = "";
    await loadManagedAccountSets();
    if (context === accountContextVersion) emit("accountSetSwitchRequested", selectedCode.value);
  } finally {
    if (context === accountContextVersion) creatingAccountSet.value = false;
  }
}
</script>

<style scoped>
.backup-location-field {
  display: grid;
  gap: 6px;
  margin-top: 12px;
}
.backup-location-field input {
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
}
</style>
