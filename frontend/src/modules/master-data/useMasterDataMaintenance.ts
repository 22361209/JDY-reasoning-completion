import { formatDateTime } from "../../shared/ui-constitution/dateFormat.ts"
import { computed, onBeforeUnmount, reactive, ref, watch, type Ref } from "vue";
import { auditMasterData, deleteMasterData, fetchListRows, reverseAuditMasterData, setMasterDataStatus } from "../../services/listApi";
import { masterDataDefinitions } from "./registry";
import { canEditMasterDataRecord, isMasterDataAudited, isSavedMasterDraft, masterVersion as version } from "./auditedMaintenance";

export type MasterBatchAction = "audit" | "reverse" | "enable" | "disable" | "delete";
export type MasterBatchState = "pending" | "running" | "success" | "fail" | "unknown";
export interface MasterBatchItem {
  id: string;
  code: string;
  name: string;
  originalVersion: number | null;
  originalStatus: string;
  originalAuditStatus: string;
  beforeVersion: number | null;
  state: MasterBatchState;
  attempts: number;
  reason: string;
  verified: boolean;
}
export interface MasterBatchReceipt {
  contextKey: string;
  listKey: string;
  type: string;
  action: MasterBatchAction;
  actionLabel: string;
  createdAt: string;
  items: MasterBatchItem[];
  message: string;
}
export interface MasterDataMaintenanceResult {
  ok: boolean;
  attempted: number;
  succeeded: number;
  failed: number;
  message: string;
}

// Operation receipts and selection IDs only. Business rows are always fetched from the server.
const receipts = reactive(new Map<string, MasterBatchReceipt>());
const selections = new Map<string, Set<string>>();
const busy = ref(false);
export const masterDataBatchBusy = computed(() => busy.value);

export async function withProductBatch<T>(write: () => Promise<T>): Promise<T> {
  if (busy.value) throw new Error("正在批量维护资料，请稍后再试");
  busy.value = true;
  try { return await write(); }
  finally { busy.value = false; }
}
const labels: Record<MasterBatchAction, string> = { audit: "审核", reverse: "反审核", enable: "启用", disable: "禁用", delete: "删除" };
let receiptSession = "";

export function useMasterDataMaintenance(
  listKey: Ref<string>,
  rows: Ref<Record<string, unknown>[]>,
  selectedRows: Ref<Record<string, unknown>[]>,
  reload: () => Promise<void>,
  canMaintain: Readonly<Ref<boolean>>,
  sessionKey: Readonly<Ref<string>>,
  tenantKey: Readonly<Ref<string>>,
  contextSwitching: Readonly<Ref<boolean>>,
  allowed: (action: MasterBatchAction) => boolean = () => canMaintain.value
) {
  const contextKey = computed(() => JSON.stringify([sessionKey.value, tenantKey.value, listKey.value]));
  const definition = computed(() => masterDataDefinitions[listKey.value] ?? null);
  const receipt = computed(() => receipts.get(contextKey.value) ?? null);
  const isMasterList = computed(() => Boolean(definition.value));
  const usesSparsePatch = computed(() => Boolean(definition.value?.sparsePatch));
  const canDelete = computed(() => Boolean(definition.value) && definition.value?.allowDelete !== false);
  const canStart = computed(() => !busy.value && !contextSwitching.value && !receipt.value && (canMaintain.value || allowed("audit") || allowed("delete")) && Boolean(sessionKey.value && tenantKey.value));
  const canEditSelected = computed(() => !busy.value && !contextSwitching.value && Boolean(definition.value) && canMaintain.value
    && actionRows().length === 1 && canEditMasterDataRecord(definition.value!.type, actionRows()[0]?.auditStatus));
  const editLabel = computed(() => definition.value?.type === "product"
    && actionRows().length === 1 && isMasterDataAudited(actionRows()[0]?.auditStatus) ? "维护" : "编辑");
  const canToggleSelectedStatus = computed(() => canStart.value && actionRows().length > 0);
  let viewEpoch = 0;
  let mounted = true;
  watch([contextKey, contextSwitching], () => { viewEpoch += 1; }, { flush: "sync" });
  watch(sessionKey, (key) => {
    if (receiptSession !== key) {
      receipts.clear();
      selections.clear();
      receiptSession = key;
    }
  }, { immediate: true, flush: "sync" });
  onBeforeUnmount(() => { mounted = false; viewEpoch += 1; });

  function actionRows() {
    const selectedIds = new Set(selectedRows.value.map((row) => String(row.id ?? "")));
    return rows.value.filter((row) => Boolean(row.id && row.code) && selectedIds.has(String(row.id)));
  }
  function rememberSelection(row: Record<string, unknown>, selected: boolean) {
    const ids = selections.get(contextKey.value) ?? new Set<string>();
    const id = String(row.id ?? "");
    if (id) selected ? ids.add(id) : ids.delete(id);
    selections.set(contextKey.value, ids);
  }
  function clearSelection() {
    selections.delete(contextKey.value);
    selectedRows.value = [];
  }
  function restoreSelection(freshRows: Record<string, unknown>[]) {
    const ids = selections.get(contextKey.value);
    selectedRows.value = ids ? freshRows.filter((row) => ids.has(String(row.id ?? ""))) : [];
  }
  function validView(batch: MasterBatchReceipt, epoch: number) {
    return mounted && !contextSwitching.value && epoch === viewEpoch && contextKey.value === batch.contextKey && allowed(batch.action);
  }
  function result(batch: MasterBatchReceipt): MasterDataMaintenanceResult {
    const count = (state: MasterBatchState) => batch.items.filter((item) => item.state === state).length;
    const succeeded = count("success");
    const failed = count("fail");
    const unknown = count("unknown");
    const pending = count("pending");
    batch.message = `${batch.actionLabel}：成功 ${succeeded}，确定失败 ${failed}，结果未确认 ${unknown}，待执行 ${pending}。`;
    if (batch.type === "unit" && batch.action === "delete" && succeeded === batch.items.length)
      batch.message = `已删除单位：${batch.items.length === 1 ? batch.items[0]!.code : succeeded + " 项"}`;
    return { ok: succeeded === batch.items.length, attempted: batch.items.filter((item) => item.attempts > 0).length, succeeded, failed, message: batch.message };
  }
  function blocked(message: string): MasterDataMaintenanceResult {
    return { ok: false, attempted: 0, succeeded: 0, failed: 0, message };
  }
  async function start(action: MasterBatchAction): Promise<MasterDataMaintenanceResult> {
    if (!canStart.value || !allowed(action) || !definition.value) return blocked("请先处理或结束当前批次；执行期间不能重复提交。");
    if (action === "delete" && !canDelete.value) return blocked("当前资料不支持删除。");
    const targets = actionRows();
    if (action === "delete" && !targets.every(isSavedMasterDraft)) return blocked("请先反审核后再删除。");
    if (action === "audit" && !targets.every(isSavedMasterDraft)) return blocked("请只勾选版本有效的未审核记录。");
    if (!targets.length) return blocked(`请选择要${labels[action]}的资料。`);
    const batch = reactive<MasterBatchReceipt>({
      contextKey: contextKey.value, listKey: listKey.value, type: definition.value.type,
      action, actionLabel: labels[action], createdAt: formatDateTime(new Date()), message: "",
      items: targets.map((row) => ({
        id: String(row.id), code: String(row.code), name: String(row.name ?? ""),
        originalVersion: version(row.version), originalStatus: String(row.status ?? ""),
        originalAuditStatus: String(row.auditStatus ?? ""), beforeVersion: version(row.version),
        state: "pending", attempts: 0, reason: "等待执行", verified: false
      }))
    });
    receipts.set(batch.contextKey, batch);
    selections.set(batch.contextKey, new Set(batch.items.map((item) => item.id)));
    return execute(batch, "pending", false);
  }
  async function readCurrent(batch: MasterBatchReceipt, item: MasterBatchItem) {
    const response = await fetchListRows(batch.listKey, {
      keyword: "", status: "", page: 1, pageSize: 2,
      columnFilters: { code: { operator: "等于", value: item.code } }
    });
    if (!response.ok || !response.data || !Array.isArray(response.data.rows)) throw new Error("读取失败，请稍后重新核实。");
    const current = response.data.rows;
    if (current.length === 0 && response.data.total === 0) return null;
    if (current.length !== 1 || response.data.total !== 1 || String(current[0]?.code ?? "") !== item.code
      || String(current[0]?.id ?? "") !== item.id) throw new Error("编码对应的记录身份不一致，不能对其他资料继续操作。");
    const currentVersion = version(current[0]?.version);
    if (currentVersion === null || currentVersion < Math.max(item.originalVersion ?? 0, item.beforeVersion ?? 0)) {
      throw new Error("服务器版本信息不完整或发生倒退，不能确认操作结果。");
    }
    return current[0]!;
  }
  function targetReached(batch: MasterBatchReceipt, row: Record<string, unknown> | null) {
    if (batch.action === "delete") return row === null;
    if (!row) return false;
    if (batch.action === "audit") return isMasterDataAudited(row.auditStatus);
    if (batch.action === "reverse") return ["草稿", "未审核", "DRAFT"].includes(String(row.auditStatus ?? ""));
    return String(row.status ?? "") === (batch.action === "enable" ? "启用" : "禁用");
  }
  async function submit(batch: MasterBatchReceipt, item: MasterBatchItem) {
    switch (batch.action) {
      case "audit": return auditMasterData(batch.type, item.code, item.beforeVersion, item.id);
      case "reverse": return reverseAuditMasterData(batch.type, item.code, item.beforeVersion, item.id);
      case "delete": return deleteMasterData(batch.type, item.code, item.beforeVersion, item.id);
      default: return setMasterDataStatus(batch.type, item.code, batch.action === "enable", item.beforeVersion, item.id);
    }
  }
  async function execute(batch: MasterBatchReceipt, state: "pending" | "fail", resume: boolean) {
    if (busy.value || contextSwitching.value || !allowed(batch.action) || batch.contextKey !== contextKey.value || batch.items.some((item) => item.state === "unknown")) {
      return blocked("请先核实未确认结果；当前不能继续写入。");
    }
    busy.value = true; // Before the first await, shared across mounted list instances.
    const epoch = viewEpoch;
    try {
      for (const item of batch.items.filter((entry) => entry.state === state)) {
        if (!validView(batch, epoch)) break;
        item.state = "running";
        item.reason = "正在读取当前资料";
        let current: Record<string, unknown> | null;
        try {
          current = await readCurrent(batch, item);
        } catch (error) {
          // No write started, but an identity/read discrepancy must never authorize a replacement record.
          item.state = "fail";
          item.reason = error instanceof Error ? error.message : "读取失败，本项未提交。";
          if (!validView(batch, epoch)) break;
          continue;
        }
        if (!validView(batch, epoch)) { item.state = state; item.reason = "页面或账号已切换，本项未提交"; break; }
        const physicalDelete = batch.action === "delete";
        const statusAction = ["enable", "disable"].includes(batch.action);
        if ((resume || statusAction || physicalDelete) && targetReached(batch, current)) {
          item.state = "success"; item.verified = true; item.reason = "只读核实：目标已达成，未重复提交"; continue;
        }
        if (!current) { item.state = "fail"; item.reason = "原资料已不存在，本项未提交"; continue; }
        if (physicalDelete && !isSavedMasterDraft(current)) {
          item.state = "fail"; item.reason = "请先反审核后再删除。"; continue;
        }
        if (batch.action === "audit" && (!isSavedMasterDraft(current) || version(current.version) !== item.originalVersion)) {
          item.state = "fail"; item.reason = "待审资料已变化，请刷新后重新选择"; continue;
        }
        if ((statusAction || physicalDelete || batch.type === "productName" || batch.type === "productCategory" || batch.type === "unit") && version(current.version) !== item.originalVersion) {
          item.state = "fail";
          item.reason = "资料已变化，请刷新后重新选择";
          continue;
        }
        item.beforeVersion = version(current.version);
        item.attempts += 1;
        item.reason = "正在提交";
        try {
          const response = await submit(batch, item);
          if (!response.ok) {
            item.state = response.writeOutcome === "rejected" ? "fail" : "unknown";
            item.reason = response.message || "结果未确认，请先核实。";
          } else {
            const row = response.data?.rows[0];
            const afterVersion = version(row?.version);
            const minimumVersion = item.beforeVersion! + (physicalDelete ? 0 : 1);
            const confirmed = row && String(row.id ?? "") === item.id && String(row.code ?? "") === item.code
              && afterVersion !== null && afterVersion >= minimumVersion && (physicalDelete || targetReached(batch, row));
            item.state = confirmed ? "success" : "unknown";
            item.reason = confirmed ? "操作成功" : "响应缺少匹配的身份、版本或目标状态，请先核实。";
          }
        } catch {
          item.state = "unknown"; item.reason = "请求或响应未完成，请先核实，不要重复提交。";
        }
        if (item.state === "unknown") break;
      }
      return result(batch);
    } finally {
      try { if (validView(batch, epoch)) await reload(); } finally { busy.value = false; }
    }
  }
  async function verifyUnknown() {
    const batch = receipt.value;
    if (!batch || busy.value || contextSwitching.value || !allowed(batch.action)) return;
    busy.value = true;
    const epoch = viewEpoch;
    try {
      for (const item of batch.items.filter((entry) => entry.state === "unknown")) {
        if (!validView(batch, epoch)) break;
        try {
          const current = await readCurrent(batch, item);
          if (!validView(batch, epoch)) break;
          const newer = current === null || (item.beforeVersion !== null && version(current.version)! > item.beforeVersion);
          if (targetReached(batch, current) && newer) {
            item.state = "success"; item.verified = true; item.reason = "只读核实：目标已达成，不再提交；不据此归因原请求。";
          } else {
            item.reason = "尚不能确认原请求结果（状态或版本未达目标）。保持未确认，不能重试。";
          }
        } catch (error) {
          item.reason = error instanceof Error ? error.message : "读取失败，仍保持结果未确认。";
        }
      }
      result(batch);
    } finally {
      try { if (validView(batch, epoch)) await reload(); } finally { busy.value = false; }
    }
  }
  function dismiss() {
    if (!busy.value && receipt.value && !receipt.value.items.some((item) => item.state === "unknown")) receipts.delete(contextKey.value);
  }
  return {
    isMasterList, usesSparsePatch, canDelete, canEditSelected, editLabel, canToggleSelectedStatus,
    receipt, busy, canStart, rememberSelection, clearSelection, restoreSelection, verifyUnknown, dismiss,
    submitAudit: (audit: boolean) => start(audit ? "audit" : "reverse"),
    submitStatus: (enabled: boolean) => start(enabled ? "enable" : "disable"),
    submitDelete: () => start("delete"),
    retryFailed: () => receipt.value ? execute(receipt.value, "fail", true) : Promise.resolve(blocked("没有本次结果。")),
    continuePending: () => receipt.value ? execute(receipt.value, "pending", true) : Promise.resolve(blocked("没有待执行项。"))
  };
}
