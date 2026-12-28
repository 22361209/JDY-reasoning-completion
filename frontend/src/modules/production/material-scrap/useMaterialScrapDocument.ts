import { backdateMessage, dateAllowed } from "../../../app/documentHeader";
import { rememberForm } from "../../workspace/tabState";
import { useTabStore } from "../../../stores/tabs";
import { resetProductionInteraction } from "../productionInteraction";
import { resetProductionDraft } from "../../../services/productionRetry";
import { askProductionReason, cleanProductionReason } from "../productionReason";
import { readScope } from "../../../services/readScope";
import { computed, onBeforeUnmount, watch, reactive, ref, type Ref } from "vue";
import { documentLifecycleStatusLabel } from "../../../app/documentLifecyclePolicy";
import { voidDocumentHardened, type DocumentDetail } from "../../../services/documentApi";
import {
  auditMaterialScrap,
  deleteMaterialScrap,
  fetchMaterialScrapDetail,
  reverseMaterialScrap,
  reverseStockInMaterialScrap,
  saveMaterialScrapDraft,
  stockInMaterialScrap,
  type MaterialScrapDetail,
  type MaterialScrapDocument,
  type MaterialScrapLine
} from "../../../services/productionApi";

import { hasDocumentPermission, type DocumentPermissionAction } from "../../../app/documentPermissions";
import { useSessionStore } from "../../../stores/session";

type PendingAction = "reverse" | "delete" | "void" | "stockIn" | "reverseStockIn" | "";

interface RuntimeOptions {
  hasPermission: (permission: string) => boolean;
  isLocked: () => boolean;
  accountSetKey: () => string;
}

interface MaterialScrapState {
  document: MaterialScrapDocument;
  lines: MaterialScrapLine[];
}

interface MaterialScrapRuntime {
  accountSetKey: string;
  state: MaterialScrapState;
  message: Ref<string>;
  pendingAction: Ref<PendingAction>;
  voidReason: Ref<string>;
  voidUsername: Ref<string>;
  voidPassword: Ref<string>;
  saving: Ref<boolean>;
  operationInFlight: Ref<boolean>;
  previewing: Ref<boolean>;
  retrying: Ref<boolean>;
  dirty: Ref<boolean>;
  dirtyRevision: Ref<number>;
  epoch: Ref<number>;
}

function setMaterialScrapDirty(target: MaterialScrapRuntime, dirty: boolean, touch = false) {
  target.dirty.value = dirty;
  if (touch) target.dirtyRevision.value += 1;
}

function clearMaterialScrapActionState(target: MaterialScrapRuntime) {
  target.pendingAction.value = "";
  target.voidReason.value = "";
  target.voidUsername.value = "";
  target.voidPassword.value = "";
}

function createRuntime(accountSetKey: string): MaterialScrapRuntime {
  return {
    accountSetKey,
    state: reactive<MaterialScrapState>(blankState()),
    message: ref(""),
    pendingAction: ref<PendingAction>(""),
    voidReason: ref(""),
    voidUsername: ref(""),
    voidPassword: ref(""),
    saving: ref(false),
    operationInFlight: ref(false),
    previewing: ref(false),
    retrying: ref(false),
    dirty: ref(false),
    dirtyRevision: ref(0),
    epoch: ref(0)
  };
}

export function useMaterialScrapDocument(runtime: RuntimeOptions) {
  const validationAttempt = ref(0);
  const versionConflict = ref(false);
  const ownerAccountSetKey = runtime.accountSetKey();
  const shared = createRuntime(ownerAccountSetKey);
  const { state, message, pendingAction, voidReason, voidUsername, voidPassword, saving, operationInFlight, previewing, retrying, dirty, dirtyRevision } = shared;

  const session = useSessionStore();
  const active = ref(true);
  const canRead = computed(() => hasAction("read"));
  const canCreate = computed(() => hasAction("create"));
  let accessEpoch = 0;
  let operationAccessEpoch = 0;
  let previewSeq = 0;
  function cancelPreview() {
    ++previewSeq;
    previewing.value = false;
  }
  let detailRequestSeq = 0;
  const detailRead = readScope();
  function cancelDetail() {
    detailRequestSeq++;
    detailRead.cancel();
    retrying.value = false;
  }
  const retryBillNo = ref("");
  const canRetryDetail = computed(() => Boolean(retryBillNo.value && retryBillNo.value === state.document.billNo
    && !dirty.value && !mutationInFlight.value && !retrying.value && canRead.value && accountSetStillCurrent()));
  const mutationInFlight = computed(() => saving.value || operationInFlight.value);
  const owner = useTabStore().activeTab.value;
  rememberForm({state,message,dirty,dirtyRevision,retryBillNo,versionConflict},()=>state.document.billNo,mutationInFlight);
  watch(dirty,value=>{ owner.dirty=value; },{flush:"sync"});
  function hasAction(action: DocumentPermissionAction) {
    return active.value && hasDocumentPermission(runtime.hasPermission, "materialScrap", action);
  }
  watch(() => [runtime.accountSetKey(), session.masterDataSessionKey.value, canRead.value, canCreate.value, hasAction("audit"), hasAction("reverse"), hasAction("delete")], (next, previous) => {
    // Unmount cancels reads, but the tab still needs its form snapshot.
    if (!active.value) return;
    // Returning from the print frame refreshes the session even when access is unchanged.
    if (previous && next.every((value,index) => value === previous[index])) return;
    if (previous && canRead.value && next.slice(0,2).every((value,index) => value === previous[index])) {
      if (pendingAction.value && !pendingActionAllowed(pendingAction.value)) {
        cancelAction();
      }
      if (!canCreate.value && dirty.value && !mutationInFlight.value) {
        setMaterialScrapDirty(shared, false);
        if (state.document.billNo) {
          void loadByBillNo(state.document.billNo);
        } else {
          Object.assign(state, blankState());
          message.value = "录入权限已撤销，已退出编辑状态。";
        }
      }
      return;
    }
    retryBillNo.value = "";
    resetProductionInteraction(versionConflict,message,() => setMaterialScrapDirty(shared,false));
    shared.epoch.value += 1;
    Object.assign(state,blankState());
    setMaterialScrapDirty(shared,false);
    message.value = "";
    cancelPreview();
    saving.value = operationInFlight.value = retrying.value = false;
    accessEpoch += 1;
    cancelDetail();
    clearMaterialScrapActionState(shared);
  }, { flush: "sync" });
  onBeforeUnmount(() => { active.value = false; accessEpoch += 1; cancelPreview(); cancelDetail(); });

  const draftActionable = computed(() => state.document.status === "DRAFT" && !runtime.isLocked() && !mutationInFlight.value && !retrying.value);
  const editable = computed(() => canCreate.value && draftActionable.value);
  const persisted = computed(() => Boolean(state.document.billNo));
  const canSave = computed(() => !saving.value && editable.value && canCreate.value);
  const canSourceSelect = computed(() => editable.value && !persisted.value);
  const canAudit = computed(() => draftActionable.value && persisted.value && hasAction("audit") && !dirty.value && !mutationInFlight.value);
  const canReverse = computed(() => (
    state.document.status === "AUDITED" &&
    state.document.stockInStatus !== "STOCKED_IN" &&
    hasAction("reverse") &&
    !runtime.isLocked() &&
    !mutationInFlight.value
  ));
  const canVoid = computed(() => draftActionable.value && persisted.value && hasAction("delete") && !mutationInFlight.value);
  const canDelete = computed(() => draftActionable.value && persisted.value && hasAction("delete") && !mutationInFlight.value);
  const hasStockInLines = computed(() => state.lines.some((line) => line.isStockIn));
  const showStockAction = computed(() => state.document.status === "AUDITED" && hasStockInLines.value);
  const stockActionLabel = computed(() => state.document.stockInStatus === "STOCKED_IN" ? "撤销报废入库" : "报废入库");
  const canStockAction = computed(() => showStockAction.value && hasAction(state.document.stockInStatus === "STOCKED_IN" ? "reverse" : "audit") && !runtime.isLocked() && !mutationInFlight.value && !retrying.value);
  const canConfirmPendingAction = computed(() => pendingActionAllowed(pendingAction.value));
  const statusLabel = computed(() => documentLifecycleStatusLabel(
    state.document.status,
    state.document.closeStatus,
    state.document.frozenStatus
  ));
  const pendingActionTitle = computed(() => ({
    reverse: "反审核确认",
    delete: "删除草稿确认",
    void: "作废确认",
    stockIn: "报废入库确认",
    reverseStockIn: "撤销报废入库确认"
  } as Record<string, string>)[pendingAction.value] ?? "操作确认");
  const pendingActionSummary = computed(() => ({
    reverse: "反审核后状态回到草稿，报废统计将剔除本单；有未撤销报废入库时后端会拒绝。",
    delete: "删除只允许无库存历史的草稿，单号不会复用。",
    void: "作废只允许草稿；成功后统计为 0，并释放来源领料的下游阻断。",
    stockIn: "将整单处理全部勾选“是否入库”的分录，任一行失败则整单回滚。",
    reverseStockIn: "将整单新增精确反向库存流水；完成后才能反审核材料报废单。"
  } as Record<string, string>)[pendingAction.value] ?? "");

  function startNew() {
    if (!canCreate.value || mutationInFlight.value) return;
    shared.epoch.value += 1;
    cancelPreview();
    cancelDetail();
    resetProductionDraft("materialScrap");
    replaceState(blankState());
    clearMaterialScrapActionState(shared);
    message.value = "请先选择已审核且仍有可报废数量的生产领料单。";
    setMaterialScrapDirty(shared, false, true);
  }

  async function retryDetail() {
    if (!canRetryDetail.value) return;
    await loadByBillNo(retryBillNo.value);
  }

  async function loadByBillNo(billNo: string, loadedMessage = "") {
    if (!canRead.value || !accountSetStillCurrent()) return;
    const requestAccessEpoch = accessEpoch;
    const requestOperation = shared.epoch.value;
    const revision = dirtyRevision.value;
    const requestSeq = ++detailRequestSeq;
    const normalized = billNo.trim();
    if (!normalized) return;
    cancelPreview();
    retrying.value = true;
    const result = await detailRead.run(signal => fetchMaterialScrapDetail(normalized,signal))
      .finally(() => { if (requestSeq === detailRequestSeq) retrying.value = false; });
    if (revision !== dirtyRevision.value || requestOperation !== shared.epoch.value || !canRead.value || requestAccessEpoch !== accessEpoch || requestSeq !== detailRequestSeq || !accountSetStillCurrent()) return;
    if (!result?.ok || !result.data) {
      message.value = result?.message || "材料报废单加载失败，请重试。";
      return;
    }
    applyDetail(result.data as MaterialScrapDetail, loadedMessage);
  }

  function applyDetail(detail: MaterialScrapDetail | DocumentDetail, loadedMessage = "", _sourceLineNo: number | null = null) {
    if (!canRead.value || !accountSetStillCurrent()) return false;
    cancelPreview();
    retryBillNo.value = "";
    const payload = detail as MaterialScrapDetail;
    const document = normalizeDocument(payload.document ?? {});
    const lines = Array.isArray(payload.lines) ? payload.lines.map(normalizeLine) : [];
    resetProductionDraft("materialScrap");
    versionConflict.value=false;
    state.document = document;
    state.lines = lines;
    clearMaterialScrapActionState(shared);
    message.value = loadedMessage;
    setMaterialScrapDirty(shared, false);
  }

  function applyPreview(detail: MaterialScrapDetail) {
    if (!canCreate.value || !accountSetStillCurrent()) return;
    const previewDocument = normalizeDocument(detail.document ?? {});
    previewDocument.billNo = "";
    previewDocument.status = "DRAFT";
    previewDocument.stockInStatus = "NOT_REQUIRED";
    state.document = previewDocument;
    state.lines = (detail.lines ?? []).map(normalizeLine);
    clearMaterialScrapActionState(shared);
    message.value = `已从生产领料单 ${state.document.sourceIssueNo} 带出 ${state.lines.length} 条可报废分录；首次保存时生成报废单号。`;
    setMaterialScrapDirty(shared, true, true);
  }

  async function save() {
    message.value = "";
    if (saving.value || !canSave.value) return;
    const validation = validateDraft();
    if (validation) {
      validationAttempt.value++;
      message.value = validation;
      return;
    }
    const requestEpoch = beginOperationEpoch();
    retryBillNo.value = "";
    const detailSeq = ++detailRequestSeq;
    saving.value = true;
    try {
      const result = await saveMaterialScrapDraft({
        expectedVersion: state.document.version,
        billNo: state.document.billNo || undefined,
        parentLineId: state.document.parentLineId,
        sourceIssueNo: state.document.sourceIssueNo,
        billDate: state.document.billDate,
        businessType: "PRODUCTION_SCRAP",
        lines: state.lines.map((line) => ({
          sourceIssueLineId: line.sourceIssueLineId,
          scrapQty: normalizedDecimalText(line.scrapQty),
          scrapReason: line.scrapReason.trim() || undefined,
          reissueQty: normalizedDecimalText(line.reissueQty),
          isStockIn: Boolean(line.isStockIn),
          targetWarehouseCode: line.isStockIn ? line.targetWarehouseCode.trim() : undefined
        }))
      });
      if (detailSeq !== detailRequestSeq || !operationStillCurrent(requestEpoch)) return;
      versionConflict.value = Boolean(result.versionConflict);
      if (!result.ok || !result.data) {
        message.value = result.message || "材料报废草稿保存失败。";
        return;
      }
      const savedHeader = result.data as Partial<MaterialScrapDocument>;
      const billNo = stringValue(savedHeader.billNo || state.document.billNo);
      state.document = normalizeDocument({ ...state.document, ...savedHeader, billNo });
      setMaterialScrapDirty(shared, false);
      message.value = "材料报废草稿已保存。草稿数量可为 0，审核前须补齐正数数量和原因。";

      const savedRevision = dirtyRevision.value;
      saving.value = false;
      retrying.value = true;
      const refreshed = await detailRead.run(signal => fetchMaterialScrapDetail(billNo,signal))
        .finally(() => { if (detailSeq === detailRequestSeq) retrying.value = false; });
      if (savedRevision !== dirtyRevision.value) return;
      if (detailSeq !== detailRequestSeq || !operationStillCurrent(requestEpoch)) return;
      if (!refreshed?.ok || !refreshed.data) {
        retryBillNo.value = billNo;
        message.value = `单据已保存（单号 ${billNo}），但加载完整详情失败。${refreshed?.message || "请稍后从列表重新打开。"}`;
        return;
      }
      applyDetail(
        refreshed.data as MaterialScrapDetail,
        "材料报废草稿已保存。草稿数量可为 0，审核前须补齐正数数量和原因。"
      );
      return true;
    } finally {
      if (shared.epoch.value === requestEpoch) saving.value = false;
    }
  }

  async function audit() {
    message.value = "";
    if (operationInFlight.value || !canAudit.value) return;
    const validation = validateAudit();
    if (validation) {
      validationAttempt.value++;
      message.value = validation;
      return;
    }
    const requestEpoch = beginOperationEpoch();
    operationInFlight.value = true;
    try {
      const result = await auditMaterialScrap(state.document.billNo, state.document.version);
      if (!operationStillCurrent(requestEpoch)) return;
      versionConflict.value = Boolean(result.versionConflict);
      if (!result.ok) {
        message.value = result.message || "材料报废审核失败。";
        return;
      }
      operationInFlight.value = false;
      await loadByBillNo(state.document.billNo, "审核成功；报废数量已进入统计，审核本身未重复扣减库存。");
    } finally {
      if (shared.epoch.value === requestEpoch) operationInFlight.value = false;
    }
  }

  function requestAction(action: PendingAction) {
    if (!action || mutationInFlight.value || !pendingActionAllowed(action)) return;
    message.value = "";
    pendingAction.value = action;
    voidReason.value = "";
    voidUsername.value = "";
    voidPassword.value = "";
  }

  function requestStockAction() {
    if (!canStockAction.value) return;
    requestAction(state.document.stockInStatus === "STOCKED_IN" ? "reverseStockIn" : "stockIn");
  }

  function cancelAction() {
    pendingAction.value = "";
    voidReason.value = "";
    voidUsername.value = "";
    voidPassword.value = "";
  }

  async function confirmAction() {
    const action = pendingAction.value;
    if (!action || !state.document.billNo || mutationInFlight.value) return;
    if (!pendingActionAllowed(action)) {
      message.value = "单据状态、编辑锁或账套状态已变化，当前操作已被阻止。";
      return;
    }
    if (action === "void" && (!cleanProductionReason(voidReason.value) || cleanProductionReason(voidReason.value).length>1000 || !voidUsername.value.trim() || !voidPassword.value)) {
      message.value = "作废必须填写原因，并使用当前账号和密码确认。";
      return;
    }
    const requestEpoch = beginOperationEpoch();
    operationInFlight.value = true;
    try {
      const billNo = state.document.billNo;
      const reason = ["reverse", "reverseStockIn", "delete"].includes(action) ? await askProductionReason() : "无需原因";
      if (!reason || reason.length > 1000 || !operationStillCurrent(requestEpoch)) return;
      const result = action === "reverse"
        ? await reverseMaterialScrap(billNo, state.document.version, reason)
        : action === "delete"
          ? await deleteMaterialScrap(billNo, state.document.version, reason)
          : action === "void"
            ? await voidDocumentHardened("materialScrap", billNo, {
                reason: cleanProductionReason(voidReason.value),
                username: voidUsername.value.trim(),
                password: voidPassword.value
              }, {expectedVersion:String(state.document.version ?? "")})
            : action === "reverseStockIn"
              ? await reverseStockInMaterialScrap(billNo, state.document.version, reason)
              : await stockInMaterialScrap(billNo, state.document.version, reason);
      if (!operationStillCurrent(requestEpoch)) return;
      versionConflict.value = Boolean(result.versionConflict);
      if (!result.ok) {
        message.value = result.message || "材料报废单操作失败。";
        return;
      }
      cancelAction();
      if (action === "delete") {
        message.value = `已删除材料报废草稿 ${billNo}。`;
        return;
      }
      const success = ({
        reverse: "反审核成功，状态已回到草稿；报废统计已剔除本单。",
        void: "作废成功；本单不再进入统计，并已释放来源领料阻断。",
        stockIn: "整单报废入库成功。",
        reverseStockIn: "整单撤销报废入库成功，现在可以反审核。"
      } as Record<string, string>)[action] ?? "操作成功。";
      operationInFlight.value = false;
      await loadByBillNo(billNo, success);
    } finally {
      if (shared.epoch.value === requestEpoch) operationInFlight.value = false;
    }
  }

  function validateDraft() {
    if (!state.document.sourceIssueNo.trim()) return "请选择来源生产领料单。";
    if (!dateAllowed(state.document.billDate,state.document.originalDate,session.minimumDate.value)) return backdateMessage;
    if (!state.document.billDate) return "单据日期不能为空。";
    if (!state.lines.length) return "材料报废单至少需要一条分录。";
    for (const [index, line] of state.lines.entries()) {
      const scrapQty = decimalValue(line.scrapQty);
      const reissueQty = decimalValue(line.reissueQty);
      if (scrapQty == null || scrapQty < 0) return `第 ${index + 1} 行报废数量必须不小于 0。`;
      if (reissueQty == null || reissueQty < 0 || reissueQty > scrapQty) return `第 ${index + 1} 行报废重发数量必须在 0 到报废数量之间。`;
      if (line.isStockIn && !line.targetWarehouseCode.trim()) return `第 ${index + 1} 行勾选入库后必须填写目标报废仓。`;
    }
    return "";
  }

  function validateAudit() {
    const draftError = validateDraft();
    if (draftError) return draftError;
    for (const [index, line] of state.lines.entries()) {
      if ((decimalValue(line.scrapQty) ?? 0) <= 0) return `第 ${index + 1} 行审核时报废数量必须大于 0。`;
      if (!line.scrapReason.trim()) return `第 ${index + 1} 行审核时必须填写报废原因。`;
    }
    return "";
  }

  function markDirty() {
    // A queued editor event can arrive after the controls have been disabled.
    if (editable.value || retrying.value) setMaterialScrapDirty(shared, true, true);
  }

  function pendingActionAllowed(action: PendingAction) {
    if (action === "reverse") return canReverse.value;
    if (action === "delete") return canDelete.value;
    if (action === "void") return canVoid.value;
    if (action === "stockIn") {
      return canStockAction.value && state.document.stockInStatus !== "STOCKED_IN";
    }
    if (action === "reverseStockIn") {
      return canStockAction.value && state.document.stockInStatus === "STOCKED_IN";
    }
    return false;
  }

  function replaceState(target: MaterialScrapState) {
    state.document = normalizeDocument(target.document);
    state.lines = target.lines.map(normalizeLine);
  }

  function accountSetStillCurrent() {
    return active.value && canRead.value && runtime.accountSetKey() === ownerAccountSetKey;
  }

  function beginOperationEpoch() {
    cancelPreview();
    operationAccessEpoch = accessEpoch;
    shared.epoch.value += 1;
    return shared.epoch.value;
  }

  function operationStillCurrent(epoch: number) {
    return accountSetStillCurrent() && operationAccessEpoch === accessEpoch && shared.epoch.value === epoch;
  }

  function beginPreviewOperation() {
    if (!canSourceSelect.value || mutationInFlight.value || previewing.value) return 0;
    previewing.value = true;
    return ++previewSeq;
  }

  function previewStillCurrent(seq: number) {
    return previewSeq === seq && previewing.value && accountSetStillCurrent() && canSourceSelect.value;
  }

  function finishPreviewOperation(seq: number) {
    if (previewSeq === seq) previewing.value = false;
  }

  return {
    canRead, versionConflict, dirty, dirtyRevision,
    canCreate,
    canRetryDetail,
    retryDetail,
    retrying,
    canEdit: editable,
    state,
    message,
    validationAttempt,
    pendingAction,
    voidReason,
    voidUsername,
    voidPassword,
    saving,
    operationInFlight,
    previewing,
    mutationInFlight,
    operationEpoch: shared.epoch,
    beginPreviewOperation,
    previewStillCurrent,
    cancelPreview,
    finishPreviewOperation,
    editable,
    canSave,
    canSourceSelect,
    canAudit,
    canReverse,
    canVoid,
    canDelete,
    showStockAction,
    stockActionLabel,
    canStockAction,
    canConfirmPendingAction,
    statusLabel,
    pendingActionTitle,
    pendingActionSummary,
    startNew,
    loadByBillNo,
    applyDetail,
    applyPreview,
    save,
    audit,
    requestAction,
    requestStockAction,
    cancelAction,
    confirmAction,
    markDirty
  };
}

function blankState(): MaterialScrapState {
  return {
    document: {
      billNo: "",
      billDate: todayText(),
      businessType: "PRODUCTION_SCRAP",
      sourceIssueNo: "",
      workshopCode: "",
      workshopName: "",
      status: "DRAFT",
      closeStatus: "OPEN",
      frozenStatus: "NORMAL",
      stockInStatus: "NOT_REQUIRED"
    },
    lines: []
  };
}

function normalizeDocument(document: Partial<MaterialScrapDocument>): MaterialScrapDocument {
  return {
    id: stringValue(document.id),
    billNo: stringValue(document.billNo),
    originalDate:document.billNo ? document.originalDate || document.billDate : undefined,
    createdByName:document.createdByName,
    printCount:Number(document.printCount ?? 0),
    billDate: stringValue(document.billDate) || todayText(),
    businessType: stringValue(document.businessType) || "PRODUCTION_SCRAP",
    sourceIssueId: stringValue(document.sourceIssueId),
    parentLineId: document.parentLineId || undefined,
    parentLineNo: document.parentLineNo,
    sourceIssueNo: stringValue(document.sourceIssueNo),
    workshopId: stringValue(document.workshopId),
    workshopCode: stringValue(document.workshopCode),
    workshopName: stringValue(document.workshopName),
    currentWorkshopName: stringValue(document.currentWorkshopName),
    ownerName: stringValue(document.ownerName), auditorName: stringValue(document.auditorName),
    status: stringValue(document.status) || "DRAFT",
    closeStatus: stringValue(document.closeStatus) || "OPEN",
    frozenStatus: stringValue(document.frozenStatus) || "NORMAL",
    stockInStatus: stringValue(document.stockInStatus) || "NOT_REQUIRED",
    version: document.version
  };
}

function normalizeLine(line: Partial<MaterialScrapLine>): MaterialScrapLine {
  return {
    id: stringValue(line.id),
    lineNo: line.lineNo,
    sourceIssueLineId: stringValue(line.sourceIssueLineId || line.id),
    productId: stringValue(line.productId),
    productCode: stringValue(line.productCode),
    productName: stringValue(line.productName),
    currentProductName: stringValue(line.currentProductName),
    currentWarehouseName: stringValue(line.currentWarehouseName),
    sourceWarehouseName: stringValue(line.sourceWarehouseName),
    targetWarehouseName: stringValue(line.targetWarehouseName),
    currentTargetWarehouseName: stringValue(line.currentTargetWarehouseName),
    spec: stringValue(line.spec),
    unit: stringValue(line.unit),
    sourceWarehouseId: stringValue(line.sourceWarehouseId),
    sourceWarehouseCode: stringValue(line.sourceWarehouseCode),
    issueQty: normalizedDecimalText(line.issueQty ?? 0),
    availableScrapQty: normalizedDecimalText(line.availableScrapQty ?? 0),
    scrapQty: normalizedDecimalText(line.scrapQty ?? 0),
    scrapReason: stringValue(line.scrapReason),
    reissueQty: normalizedDecimalText(line.reissueQty ?? 0),
    isStockIn: Boolean(line.isStockIn),
    targetWarehouseId: stringValue(line.targetWarehouseId),
    targetWarehouseCode: stringValue(line.targetWarehouseCode),
    stockInStatus: stringValue(line.stockInStatus) || (line.isStockIn ? "PENDING" : "NOT_REQUIRED")
  };
}

function todayText() {
  return useSessionStore().accountToday.value;
}

function stringValue(value: unknown) {
  return value == null ? "" : String(value);
}

function normalizedDecimalText(value: number | string) {
  const text = String(value ?? "0").trim();
  return text || "0";
}

function decimalValue(value: number | string) {
  const text = String(value ?? "").trim();
  if (!/^\d{1,14}(?:\.\d{1,4})?$/.test(text)) return null;
  const [whole,fraction=""] = text.split(".");
  return BigInt(whole+fraction.padEnd(4,"0"));
}
