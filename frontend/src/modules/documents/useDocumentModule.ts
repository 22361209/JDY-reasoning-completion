import { requestPaste, validBatchQuantity } from "../entry/useEntryPaste";
import { cancelSearch, masterSearch } from "../entry/useMasterTypeahead";
import { tabSessions, useTabStore } from "../../stores/tabs";
import { resetProductionInteraction } from "../production/productionInteraction";
import { resetProductionDraft } from "../../services/productionRetry";
import { normalizeDocumentCurrency } from "../../app/documentModel";
import { confirmCurrency, sourceError, changeCurrency, checkTrade, lookup, sourceFx, snapshot, pricePayload, clearPrice, clearPartner, invalidate, sourceLocked } from "../../app/trade";
import { tradeAmounts, sumMoney, scaled } from "../../app/tradeMath";
import { useDraftReceipt } from "./useDraftReceipt";
import { stockTarget, useLineStockPreview } from "./useLineStockPreview";
import { readScope } from "../../services/readScope";
import { computed, provide, nextTick, onBeforeUnmount, onMounted, reactive, ref, toRaw, watch } from "vue";
import { isStructuredEntryClipboard, masterRowToOption } from "../../app/entryPaste";
import {
  documentLifecycleStatusLabel,
  lifecyclePolicyFor
} from "../../app/documentLifecyclePolicy";
import { hasDocumentPermission, type DocumentPermissionAction } from "../../app/documentPermissions";
import {
  zeroReasonOptions,
  type DownstreamTraceState,
  type EntryPasteConflict,
  type LifecycleDocumentAction,
  type MasterOption,
  type OrderForm,
  type OrderLineForm,
  type PendingEntryPaste,
  type PendingPushLine,
  type PendingZeroEntrySave,
  type RiskyDocumentAction,
  type ZeroEntryWarning
} from "../../app/documentModel";
import { candidateLimitMessage, fetchMasterCandidates, fetchProductCandidates, productSelectionForDocument } from "../../services/masterCandidateApi";
import type { EntryPasteTargets } from "../../components/entry-table/entryPasteTargets";
import { focusAfterEntrySelector } from "../../components/entry-table/entryFocus";
import { backdateMessage, dateAllowed } from "../../app/documentHeader";
import { useSessionStore } from "../../stores/session";
import {
  auditDocument,
  deleteDocument,
  downloadDocumentCsv,
  exportDocument,
  fetchDocumentDetail,
  lifecycleDocument,
  lifecycleLine,
  printDocument,
  redReverseDocument,
  reverseDocument,
  saveDocumentDraft,
  type PurchaseDraftRetry,
  voidDocumentHardened,
  type DocumentDetail,
  type DocumentType,
  type DownstreamDocumentRef,
  type OpenableDocumentType,
  type OutputDocumentType,
  type LifecycleMutation
} from "../../services/documentApi";

export interface DocumentModuleOptions {
  documentType: OpenableDocumentType;
  saveType?: DocumentType;
  outputType?: OutputDocumentType;
  title: string;
  testPrefix: string;
  partyKind: "customer" | "supplier" | "organization";
  partyLabel: string;
  partyOptions?: () => MasterOption[];
  auditPermission: string;
  billPrefix: string;
  defaultDepartment: string;
  defaultPartyCode: string;
  defaultUnitPrice: number | null;
  showTargetWarehouseColumn?: boolean;
  showSupplierMaterialCodeColumn?: boolean;
  executionQtyLabel?: string;
  remainingQtyLabel?: string;
  showTaxColumns?: boolean;
  showStockColumns?: boolean;
  stockColumnMode?: "all" | "availableOnly";
  defaultTargetWarehouseCode?: string;
  qtyLabel?: string;
  stockAvailableLabel?: string;
  showExecutedQtyColumn?: boolean;
  showPriceAmountColumns?: boolean;
  showProductInfoSection?: boolean;
  sourceTraceType?: OpenableDocumentType;
  reversible?: boolean;
  initialForm: OrderForm;
  riskySummaryTitle?: string;
  redReverseImpact?: string;
  reverseImpact?: string;
  allowDraftDelete?: boolean;
  allowZeroQty?: boolean;
  skipZeroEntryWarnings?: boolean;
  sourceLockedLines?: boolean;
  reloadAfterLifecycle?: boolean;
  newLineDefaults?: (form: OrderForm) => Partial<OrderLineForm>;
  validateSources?: (form: OrderForm, lines: OrderLineForm[]) => Promise<string>;
  saveDraft?: (form: OrderForm, lines: OrderLineForm[]) => Promise<{ ok: boolean; message: string; data?: unknown }>;
}

interface RuntimeOptions {
  userName: () => string;
  hasPermission: (permission: string) => boolean;
  markDirty: () => void;
  clearDirty: () => void;
  isDirty?: () => boolean;
  requestOpenDocument: (payload: { type: OpenableDocumentType; billNo: string; sourceLineNo?: number | null }) => void;
}

type PreparedEntryLines = {
  formLines: OrderLineForm[];
  documentLines: {
    lineId?: string;
    lineNo?: number;
    productId?: string;
    productCode: string;
    unit?: string;
    netWeight?: string | number;
    grossWeight?: string | number;
    warehouseCode: string;
    targetWarehouseCode?: string;
    materialLineId?: string;
    sourceIssueLineId?: string;
    sourceLineNo?: number;
    sourceOrderNo?: string;
    qty: number | string;
    unitPrice: number | string | null;
    taxRate?: number | string;
    lineRemark: string;
    planDeliveryDate?: string;
    sourceDeliveryNoticeNo?: string;
    sourceDeliveryLineNo?: number;
    customerMaterialCode?: string;
    supplierMaterialCode?: string;
    customerPoNo?: string;
    customerOrderNo?: string;
  }[];
  removedBlankCount: number;
};

type DocumentModuleSnapshot = {
  snapshotInfo: string;
  conflict: boolean;
  purchaseRetry?: PurchaseDraftRetry;
  form: OrderForm;
  hasPersistedDraft: boolean;
  dirty: boolean;
  message: string;
  batchWarehouseCode: string;
  batchPlanDeliveryDate: string;
  highlightedSourceBillNo: string;
  highlightedSourceLineNo: number | null;
};

// The receipt belongs to the order, not the component instance sending the POST.
type LifecycleResult = { versionConflict?: boolean; ok: boolean; message: string; data?: unknown };
type SalesRecovery = {
  pending?: Promise<LifecycleResult>;
  minVersion?: string;
  retryOnly: boolean;
};
const packingAttempts = new Map<string, string>();
const salesRecoveries = new Map<string, SalesRecovery>();

// Called by the shell even when no document component is mounted.
export function clearDocumentSessionState() {
  salesRecoveries.clear();
  packingAttempts.clear();
}

function plainClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(toRaw(value))) as T;
}

const formStatusByBackendStatus: Record<string, OrderForm["status"]> = {
  DRAFT: "DRAFT",
  AUDITED: "AUDITED",
  REVERSED: "REVERSED",
  VOID: "VOIDED",
  VOIDED: "VOIDED",
  RED_REVERSED: "RED_REVERSED"
};

export function useDocumentModule(config: DocumentModuleOptions, runtime: RuntimeOptions) {
  const usesStockCountProtocol = ["stockCount", "stockCountGain", "stockCountLoss"].includes(config.documentType);
  // Purchase return lifecycle reloads must reject stale responses as well as explicit review requests.
  const protectsResponseContext = usesStockCountProtocol || config.documentType === "purchaseReturn";
  const session = useSessionStore();
  const ownerTab=useTabStore().activeTab.value;
  const documentModuleSnapshots=tabSessions.slot(ownerTab.id) as Map<string,DocumentModuleSnapshot>;
  const stockCountSessionKey = computed(() => JSON.stringify([session.accountSetId.value || session.accountSetCode.value, session.masterDataSessionKey.value]));
  const documentSessionKey = ref(stockCountSessionKey.value);
  let stockCountFormSessionKey = stockCountSessionKey.value;
  const stockCountContextRevision = ref(0);
  const stockCountBusy = ref(false);
  const stockCountDisposed = ref(false);
  const activationRead=readScope();
  function invalidateStockCountContext() {
    activationRead.cancel();
    receipt.retry.value = null;
    stockCountContextRevision.value += 1;
    if (protectsResponseContext) {
      stockCountBusy.value = false;
    }
  }
  function captureStockCountRequest(action: DocumentPermissionAction = "read", protectFormContents = true) {
    const revision = stockCountContextRevision.value;
    const sessionKey = stockCountSessionKey.value;
    const contents = JSON.stringify(form);
    return () => {
      if (stockCountDisposed.value || revision !== stockCountContextRevision.value || sessionKey !== stockCountSessionKey.value) return false;
      if (!hasDocumentPermission(runtime.hasPermission, config.documentType, action)) return false;
      if (protectFormContents && protectsResponseContext && contents !== JSON.stringify(form)) {
        stockCountBusy.value = false;
        message.value = "操作期间表单已变化，已保留当前编辑。请重新打开已保存单据核对后继续。";
        return false;
      }
      return true;
    };
  }
  const purchase = config.saveType?.startsWith("purchase");
  let purchaseRetry: PurchaseDraftRetry | undefined = purchase ? {} : undefined;
  const manufacturing = ["materialIssue","materialReturn","productIn"].includes(config.saveType ?? "");
  const tracksFulfillment = ["salesOrder", "salesOut", "deliveryNotice"].includes(config.saveType ?? "");
  const needsIdentity = ["salesReturn", "otherStockIn", "otherStockOut"].includes(config.saveType ?? "");
  const stockDecimalText = ["otherStockIn", "otherStockOut", "stockTransfer", "stockCountGain", "stockCountLoss"].includes(config.saveType ?? "");
  const usesSalesVersion = ["otherStockIn", "otherStockOut", "salesOrder", "salesOut", "salesQuote", "deliveryNotice", "salesReturn", "stockTransfer"].includes(config.saveType ?? "");
  const versioned = purchase || manufacturing;
  const snapshotInfo = ref("");
  function syncPurchaseReceipt(data: unknown) {
    const receipt = data as { version?: unknown; id?: string; document?: { version?: unknown; id?: string } } | undefined;
    const saved = receipt?.document ?? receipt;
    form.version = normalizeDocumentVersion(saved?.version) ?? form.version;
    if (saved?.id) form.documentId = saved.id;
  }
  function lifecycleMutation(lineNo?: number, reason?: string): LifecycleMutation | undefined {
    if (versioned) return { ...(reason ? { reason } : {}), documentId: form.documentId, expectedVersion: form.version ?? "",
      lineId: lineNo == null ? undefined : form.lines.find(line => line.lineNo === lineNo)?.lineId };
    if (needsIdentity) return { documentId: form.documentId, expectedVersion: form.version ?? "" };
    if (usesStockCountProtocol && config.documentType !== "stockCount")
      return { documentId: form.documentId, expectedVersion: form.version ?? "", expectedAccountSetId: form.expectedAccountSetId };
    if (usesSalesVersion) return { expectedVersion: form.version ?? "" };
    if (!usesStockCountProtocol) return undefined;
    return {
      documentId: form.documentId ?? "",
      version: form.version ?? "",
      expectedAccountSetId: form.expectedAccountSetId ?? ""
    };
  }
  // 客户输入会覆盖 partyCode 并清空 partyId，通知来源客户随草稿单独保留。
  const makerDepartment = ["salesQuote","salesOrder","deliveryNotice","salesOut","purchaseOrder","purchaseIn",
    "purchaseReturn","otherStockIn","otherStockOut","stockCount","stockCountGain","stockCountLoss"].includes(config.documentType);
  const draftDepartment = () => makerDepartment ? session.userDepartment?.value ?? "" : manufacturing ? "" : config.defaultDepartment;
  const form = reactive<OrderForm & { confirmedCustomerCode?: string }>({
    ...config.initialForm,
    department: draftDepartment(),
    ...(usesStockCountProtocol ? { expectedAccountSetId: session.accountSetId.value } : {}),
    lines: config.initialForm.lines.map((line) => ({ ...line }))
  });
  if (/^(sales|purchase|deliveryNotice)/.test(config.documentType)) form.tradeType = config.documentType;
  if (form.tradeType) { form.currency ??= "CNY"; form.exchangeRate = "1"; }

  const message = ref("");
  const receipt = useDraftReceipt(message);
  provide("document-save-for-new", (afterSave:()=>void)=>save(false,afterSave));
  const batchWarehouseCode = ref("CK-001");
  const batchPlanDeliveryDate = ref(defaultPlanDeliveryDate());
  const activeSelector = ref("");
  const selectorOptions = ref<MasterOption[]>([]);
  const selectorMessage = ref("");
  const productSelection = productSelectionForDocument(config.documentType);
  const selectorCursorIndex = ref(0);
  const masterSelectorDialogOpen = ref(false);
  const masterSelectorDialogType = ref("");
  const masterSelectorDialogSelectorId = ref("");
  const masterSelectorDialogKeyword = ref("");
  const draggingLineIndex = ref<number | null>(null);
  const highlightedSourceBillNo = ref("");
  const highlightedSourceLineNo = ref<number | null>(null);
  const downstreamTrace = ref<DownstreamTraceState | null>(null);
  const pendingEntryPaste = ref<(PendingEntryPaste & { resolveTargets: EntryPasteTargets }) | null>(null);
  const pendingZeroEntrySave = ref<(PendingZeroEntrySave & {afterSave?:()=>void}) | null>(null);
  const pendingRiskyDocumentAction = ref<RiskyDocumentAction | null>(null);
  const pendingLifecycleAction = ref<LifecycleDocumentAction | null>(null);
  const pendingLifecycleLineNo = ref<number | null>(null);
  const pendingDeleteDocument = ref(false);
  const hasPersistedDraft = ref(false);
  const locallyDirty = ref(false);
  const hasUnsavedChanges = computed(() => locallyDirty.value || Boolean(runtime.isDirty?.()));
  function markDocumentDirty() {
    locallyDirty.value = true;
    runtime.markDirty();
  }
  function clearDocumentDirty() {
    locallyDirty.value = false;
    runtime.clearDirty();
  }
  const lifecycleReason = ref("");
  const voidUsername = ref("");
  const voidPassword = ref("");
  let selectorRequestSeq = 0;
  let entryPasteRequestSeq = 0;

  const isDraft = computed(() => form.status === "DRAFT");
  const canRead = computed(() => !stockCountDisposed.value && hasDocumentPermission(runtime.hasPermission, config.documentType, "read"));
  const preview = config.documentType === "purchaseOrder" || config.documentType === "materialIssue"
    ? useLineStockPreview(config.documentType, () => canRead.value && documentSessionKey.value === stockCountSessionKey.value,
        () => [form.billNo, form.status, form.version], () => form.lines.map(line => stockTarget(line)))
    : null;
  const canCreate = computed(() => !stockCountDisposed.value && hasDocumentPermission(runtime.hasPermission, config.documentType, "create"));
  const canEdit = computed(() => !(["purchaseIn", "salesOut"].includes(config.documentType) && form.redSourceBillNo) && !receipt.blocked && canCreate.value && isDraft.value && documentSessionKey.value === stockCountSessionKey.value);
  const canSave = computed(() => Boolean(config.saveType) && canEdit.value && !form.redSourceBillNo);
  const hasAction = (action: DocumentPermissionAction) => !stockCountDisposed.value && hasDocumentPermission(runtime.hasPermission, config.documentType, action)
    && (action === "read" || documentSessionKey.value === stockCountSessionKey.value);
  const isFixedStockCountSource = computed(() => (config.documentType === "stockCountGain" || config.documentType === "stockCountLoss")
    && Boolean(form.sourceOrderNo || form.lines.some((line) => line.sourceOrderNo)));
  const lifecyclePolicy = computed(() => lifecyclePolicyFor(config.saveType ?? null));
  const showCloseFreezeActions = computed(() => Boolean(lifecyclePolicy.value?.closeFreezeAllowed));
  const canAudit = computed(() => form.fxStatus !== "LEGACY_UNKNOWN" && !receipt.blocked && Boolean(config.saveType && hasPersistedDraft.value && form.billNo) && isDraft.value && !hasUnsavedChanges.value && hasAction("audit"));
  const canReverse = computed(() => !receipt.blocked && hasAction("reverse") && Boolean(config.reversible && config.saveType && form.status === "AUDITED" && !form.redReverseBillNo));
  const canRedReverse = computed(() => !(config.saveType === "productIn" && form.lines.some(line =>
    line.isFinalScrapOutput || /[1-9]/.test(line.scrapQty ?? ""))) && form.fxStatus !== "LEGACY_UNKNOWN" && !receipt.blocked && hasAction("reverse") && Boolean(config.saveType && lifecyclePolicy.value?.redReverseAllowed && form.status === "AUDITED" && !form.redReverseBillNo && !form.redSourceBillNo));
  const canVoid = computed(() => (config.saveType !== "salesOut" || !hasUnsavedChanges.value) && !receipt.blocked && hasAction("delete") && Boolean(config.saveType && hasPersistedDraft.value && lifecyclePolicy.value?.voidAllowed && form.status === "DRAFT"));
  const canClose = computed(() => !receipt.blocked && hasAction("audit") && Boolean(config.saveType && lifecyclePolicy.value?.closeFreezeAllowed && form.status === "AUDITED" && form.closeStatus !== "CLOSED" && form.frozenStatus !== "FROZEN"));
  const canUnclose = computed(() => !receipt.blocked && Boolean(
    hasAction("audit") &&
    config.saveType &&
    lifecyclePolicy.value?.closeFreezeAllowed &&
    form.status === "AUDITED" &&
    form.closeStatus === "CLOSED" &&
    (config.documentType !== "salesOrder" || form.closeMode === "MANUAL")
  ));
  const canFreeze = computed(() => !receipt.blocked && hasAction("audit") && Boolean(config.saveType && lifecyclePolicy.value?.closeFreezeAllowed && form.status === "AUDITED" && form.frozenStatus !== "FROZEN" && form.closeStatus !== "CLOSED"));
  const canUnfreeze = computed(() => !receipt.blocked && hasAction("audit") && Boolean(config.saveType && lifecyclePolicy.value?.closeFreezeAllowed && form.status === "AUDITED" && form.frozenStatus === "FROZEN"));
  const showDelete = computed(() => Boolean(config.allowDraftDelete));
  const canDelete = computed(() => !receipt.blocked && Boolean(
    config.allowDraftDelete &&
    config.saveType &&
    hasAction("delete") &&
    form.status === "DRAFT" &&
    hasPersistedDraft.value &&
    form.billNo
  ));
  const canOutput = computed(() => Boolean(
    config.outputType && canRead.value && !receipt.needsDetail.value && !receipt.writing.value &&
    documentSessionKey.value === stockCountSessionKey.value &&
    hasPersistedDraft.value &&
    form.billNo.trim() &&
    (form.status === "DRAFT" || form.status === "AUDITED")
  ));
  const canTraceSourceOrder = computed(() => Boolean(canRead.value
    && documentSessionKey.value === stockCountSessionKey.value
    && config.sourceTraceType && hasDocumentPermission(runtime.hasPermission, config.sourceTraceType, "read")
    && form.lines.some((line) => line.sourceOrderNo?.trim())));
  const showSourceLineColumn = computed(() => Boolean(config.sourceTraceType && form.lines.some((line) => line.sourceOrderNo?.trim())));
  const showExecutionColumns = computed(() => Boolean(config.executionQtyLabel || config.remainingQtyLabel) || form.lines.some((line) => line.executedQty !== undefined || line.remainingQty !== undefined));
  const showTargetWarehouseColumn = computed(() => Boolean(config.showTargetWarehouseColumn));
  const showTaxColumns = computed(() => Boolean(config.showTaxColumns));
  const showSupplierMaterialCodeColumn = computed(() => Boolean(config.showSupplierMaterialCodeColumn));
  const showPlanDeliveryDateColumn = computed(() => config.documentType === "salesOrder" || config.documentType === "salesOut" || config.documentType === "deliveryNotice" || config.documentType === "purchaseOrder");
  const executionColumnCount = computed(() => showExecutionColumns.value ? (config.showExecutedQtyColumn === false ? 1 : 2) : 0);
  const stockColumnCount = computed(() => config.showStockColumns ? (config.stockColumnMode === "availableOnly" ? 1 : 4) : 0);
  const priceAmountColumnCount = computed(() => config.showPriceAmountColumns === false ? 0 : 2);
  const entryTableColspan = computed(() => 7 + priceAmountColumnCount.value + (showSourceLineColumn.value ? 1 : 0) + executionColumnCount.value + stockColumnCount.value + (showTargetWarehouseColumn.value ? 1 : 0) + (showPlanDeliveryDateColumn.value ? 2 : 0));
  const entryTotalColspan = computed(() => entryTableColspan.value - 1);
  const totalAmount = computed(() => sumMoney(form.lines.map(line => tradeAmounts(line.qty,line.unitPrice,line.taxRate,line.taxIncluded).priceTaxTotal)));
  const masterSelectorDialogLabel = computed(() => masterSelectorLabel(masterSelectorDialogType.value));
  const masterSelectorDialogTitle = computed(() => `选择${masterSelectorDialogLabel.value}`);
  const masterSelectorDialogOptions = computed(() => masterOptionsForType(masterSelectorDialogType.value));
  const statusLabel = computed(() => documentLifecycleStatusLabel(form.status, form.closeStatus, form.frozenStatus, form.closeMode));
  const redReverseBillNo = computed(() => "系统自动生成");
  const riskyActionVerb = computed(() => pendingRiskyDocumentAction.value === "redReverse" ? "红冲" : "反审核");
  const riskyActionTitle = computed(() => `${riskyActionVerb.value}确认`);
  const riskyActionSummary = computed(() => `即将${riskyActionVerb.value}${config.riskySummaryTitle ?? config.title} ${form.billNo}。`);
	  const riskyActionImpact = computed(() => pendingRiskyDocumentAction.value === "redReverse"
	    ? config.redReverseImpact ?? `红冲将生成负数${config.title}草稿，并在原单关联红字单；审核红字单后才产生反向业务事实。`
    : config.reverseImpact ?? (["purchaseRequisition", "purchaseOrder", "productionPlan", "productionTask", "outsourcingWorkOrder"].includes(config.documentType)
      ? "反审核将退回草稿，已有下游引用时请先处理关联单据。"
      : `反审核将冲销${config.title}相关库存流水。`));
  const entryPasteConflictsResolved = computed(() => Boolean(pendingEntryPaste.value?.conflicts.every((conflict) => conflict.selectedCode)));

  onMounted(() => {
    if (!canRead.value) return;
    const snapshot = documentModuleSnapshots.get(`${config.documentType}:${stockCountSessionKey.value}`);
    if (!snapshot) {
      applyConfiguredParty();
      return;
    }
    restoreSnapshot(snapshot);
    applyConfiguredParty();
    if (snapshot.dirty && !canCreate.value) refreshReadOnlyDraft();
    if (["purchaseOrder", "salesOrder", "deliveryNotice", "salesOut", "purchaseIn", "productIn", "materialIssue"].includes(config.documentType)
        && config.saveType && config.saveType !== "productionTask" && form.billNo && !hasUnsavedChanges.value && !receipt.blocked && !versionConflict.value
        && !ownerTab.stale && !ownerTab.loadingDetail && !ownerTab.pendingWrites && !ownerTab.settling && !ownerTab.externallyDeleted) {
      const no = form.billNo, saved = JSON.stringify(form), current = captureStockCountRequest();
      const refreshType = config.saveType;
      void activationRead.run(signal => fetchDocumentDetail(refreshType, no, signal)).then(result => {
        if (!current() || ownerTab.pendingWrites || ownerTab.settling || hasUnsavedChanges.value
            || receipt.blocked || versionConflict.value || form.billNo !== no || JSON.stringify(form) !== saved) return;
        if (result?.ok && result.data?.document.billNo === no) applyDetail(result.data, `已刷新${config.title}`);
        else if (result) message.value = result.message || `${config.title}详情刷新失败`;
      });
    }
  });

  onBeforeUnmount(() => {
    cancelSearch(form);
    const snapshotKey = `${config.documentType}:${stockCountSessionKey.value}`;
    if (canRead.value && documentSessionKey.value === stockCountSessionKey.value
      && (!usesStockCountProtocol || (form.expectedAccountSetId === session.accountSetId.value && stockCountFormSessionKey === stockCountSessionKey.value))) {
      documentModuleSnapshots.set(snapshotKey, snapshotState());
    }
    stockCountDisposed.value = true;
    invalidateStockCountContext();
    invalidateLineTargets();
    clearPendingDocumentActions();
  });

  const versionConflict = ref(false);
  function clearConflict() {
    if (!versioned) return;
    versionConflict.value = false;
    message.value = "";
  }
  function mutationError(result: LifecycleResult) {
    versionConflict.value = Boolean(versioned && result.versionConflict);
    return (versionConflict.value ? "操作冲突，已保留当前内容。" : "") + result.message;
  }
  function cleanReason() {
    return lifecycleReason.value.replace(/^[\s\u001c-\u001f\u200b-\u200d]+|[\s\u001c-\u001f\u200b-\u200d]+$/gu, "");
  }
  function requireReason() {
    if (!versioned || (cleanReason() && cleanReason().length <= 1000)) return true;
    message.value = "请填写操作原因，最多1000字。";
    return false;
  }
  watch(() => form.billNo, clearConflict, { flush: "sync" });
  watch(()=>form.billNo,no=>{ if (no && !ownerTab.documentKey) tabSessions.promote(ownerTab,no); });
  watch(()=>ownerTab.sourceLineNo,line=>{
    if (line) { highlightedSourceBillNo.value=form.billNo; highlightedSourceLineNo.value=line; }
  });
  watch(receipt.writing, busy => { ownerTab.settling = busy; }, {flush:"sync"});
  watch(stockCountSessionKey, () => {
    if (purchase) purchaseRetry = {};
    invalidateStockCountContext();
    invalidateLineTargets();
    clearPendingDocumentActions();
    if (manufacturing && !canRead.value) { resetProductionInteraction(versionConflict,message,clearDocumentDirty); resetToEmptyDocument(); }
    if (versioned) clearConflict();
    else message.value = "登录或账套已变化，请重新打开单据或新增单据。";
  }, { flush: "sync" });

  watch(() => JSON.stringify([canRead.value,canCreate.value,hasAction("audit"),hasAction("reverse"),hasAction("delete")]), () => {
    if (stockCountDisposed.value) return;
    if (purchase && !canCreate.value) purchaseRetry = {};
    if (manufacturing && !canRead.value) { resetProductionInteraction(versionConflict,message,clearDocumentDirty); resetToEmptyDocument(); }
    clearConflict();
    invalidateStockCountContext();
    invalidateLineTargets();
    clearPendingDocumentActions();
    refreshReadOnlyDraft();
  }, { flush: "sync" });

  function refreshReadOnlyDraft() {
    const tabBusy = typeof ownerTab !== "undefined" && (ownerTab.pendingWrites || ownerTab.settling);
    if (canRead.value && !canCreate.value && hasUnsavedChanges.value && !receipt.writing.value && !tabBusy) {
      if (form.billNo && config.saveType && config.saveType !== "productionTask") {
        const no = form.billNo, saved = JSON.stringify(form), current = captureStockCountRequest();
        const refreshType = config.saveType;
        void activationRead.run(signal => fetchDocumentDetail(refreshType, no, signal)).then(result => {
          if (!current() || !canRead.value || canCreate.value || receipt.writing.value || (typeof ownerTab !== "undefined" && (ownerTab.pendingWrites || ownerTab.settling)) || form.billNo !== no || JSON.stringify(form) !== saved) return;
          if (result?.ok && result.data?.document.billNo === no) applyDetail(result.data, "录入权限已撤销，已恢复已保存内容。");
          else if (result) message.value = "录入权限已撤销，重新获取单据失败，未保存内容仍保留。";
        });
      } else if (!form.billNo) {
        message.value = "录入权限已撤销，未保存的内容仍保留。";
      }
    }
  }

  watch(
    () => config.partyOptions?.().map((option) => `${option.code}:${option.name}`).join("|") ?? "",
    () => applyConfiguredParty(),
    { immediate: true }
  );

  // Old push-down payloads can contain only a code. Never resolve it into a later document or account.
  watch([()=>form.partyCode,()=>form.partyId,()=>form.billNo,()=>form.documentId,()=>form.lines,
    documentSessionKey,stockCountSessionKey,canEdit],async (_,__,cleanup)=>{
    const code=form.partyCode?.trim();
    if (!form.tradeType || !code || form.partyId || !canEdit.value) return;
    const request=new AbortController();
    cleanup(()=>request.abort());
    const account=session.accountSetId.value, bill=form.billNo;
    const side=form.tradeType.startsWith("purchase")?"supplier":"customer";
    const result=await fetchMasterCandidates(side+"-master-selector",
      {keyword:"",columnFilters:{code:{operator:"等于",value:code}},page:1,pageSize:20},request.signal);
    if (request.signal.aborted || account!==session.accountSetId.value || bill!==form.billNo ||
        form.partyId || code!==form.partyCode?.trim() || !canEdit.value) return;
    const rows=result.data?.rows.filter(row=>row.code===code);
    if (rows?.length===1 && rows[0].id) form.partyId=String(rows[0].id);
  },{immediate:true});

  async function startNew() {
    if (!canCreate.value) {
      message.value = "当前角色无权录入该单据。";
      return;
    }
    resetToEmptyDocument();
    clearDocumentDirty();
  }

  function resetToEmptyDocument() {
    if (purchase) purchaseRetry = {};
    if (manufacturing) resetProductionDraft(config.saveType!);
    invalidateStockCountContext();
    invalidateLineTargets();
    clearPendingDocumentActions();
    documentSessionKey.value = stockCountSessionKey.value;
    form.billDate = session.accountToday.value;
    form.originalDate = undefined;
    form.printCount = 0;
    if (config.saveType==="salesOrder") form.documentId=undefined;
    form.createdByName = runtime.userName();
    snapshotInfo.value = "";
    form.billNo = "";
    form.version = undefined;
    if (versioned || needsIdentity) form.documentId = undefined;
    receipt.needsDetail.value = false;
    if (usesStockCountProtocol) {
      stockCountFormSessionKey = stockCountSessionKey.value;
      form.documentId = undefined;
      form.expectedAccountSetId = session.accountSetId.value;
      form.hasDownstream = false;
    }
    form.sourceOrderNo = config.sourceTraceType ? "" : undefined;
    form.partyId = undefined;
    form.fxStatus = undefined;
    form.exchangeRate = "1";
    form.currency = form.tradeType ? "CNY" : config.initialForm.currency;
    form.redReverseBillNo = undefined;
    form.redSourceBillNo = undefined;
    form.partyCode = "";
    if (config.saveType === "salesOut") form.confirmedCustomerCode = undefined;
    form.partyName = "";
    applyConfiguredParty();
    form.department = draftDepartment();
    form.ownerName = runtime.userName() || "本地管理员";
    form.remark = "";
    form.validUntil = config.documentType === "salesQuote" ? defaultSalesQuoteValidUntil() : undefined;
    form.status = "DRAFT";
    form.closeStatus = "OPEN";
    form.closeMode = null;
    form.frozenStatus = "NORMAL";
    form.parentLineId = form.parentLineNo = undefined;
    form.issueType = undefined;
    form.supplementReason = form.approvedSupplementLimit = form.moldNo = undefined;
    form.productInfo = undefined;
    form.totalAmount = undefined;
    form.lines = config.sourceLockedLines ? [] : [blankLine()];
    hasPersistedDraft.value = false;
    message.value = "新单据将在首次保存时生成编号";
  }

  function fillFromDetail(detail: DocumentDetail) {
    invalidateStockCountContext();
    invalidateLineTargets();
    clearPendingDocumentActions();
    documentSessionKey.value = stockCountSessionKey.value;
    const document = detail.document;
    const previousBillNo = form.billNo;
    form.billNo = document.billNo;
    form.version = normalizeDocumentVersion(document.version);
    if (config.saveType === "deliveryNotice") {
      form.packingStatus = document.packingStatus;
      form.totalCartons = document.totalCartons;
      form.pickingQty = document.pickingQty;
      form.packedQty = document.packedQty;
    }
    if (purchase && previousBillNo !== form.billNo) purchaseRetry = {};
    if (versioned || needsIdentity || config.saveType==="salesOrder") form.documentId = document.id;
    if (usesStockCountProtocol) {
      stockCountFormSessionKey = stockCountSessionKey.value;
      form.documentId = document.id;
      form.expectedAccountSetId = document.expectedAccountSetId;
      form.hasDownstream = document.hasDownstream;
    }
    form.sourceOrderNo = document.sourceOrderNo || undefined;
    form.redReverseBillNo = document.redReverseBillNo || undefined;
    form.redSourceBillNo = document.redSourceBillNo || undefined;
    if (config.partyKind === "organization") {
      applyConfiguredParty();
    } else {
      form.partyCode = document.sourceOrderNo && (document.customerCode === "SC" || document.supplierCode === "SC")
        ? document.sourceOrderNo
        : config.partyKind === "supplier"
          ? document.supplierCode || config.defaultPartyCode
          : document.customerCode || config.defaultPartyCode;
      form.partyName = config.partyKind === "supplier" ? document.supplier || "" : document.customer || "";
    }
    form.originalDate = form.billDate = document.billDate;
    form.printCount = Number(document.printCount ?? 0);
    form.createdByName = document.createdByName || "历史未留存";
    form.partyId = document.partyId || undefined;
    if (form.tradeType) {
      Object.assign(form,sourceFx(document));
    }
    if (manufacturing && document.billNo !== previousBillNo) resetProductionDraft(config.saveType!);
    form.department = document.department || (manufacturing ? "历史未留存" : makerDepartment ? "" : config.defaultDepartment);
    form.ownerName = manufacturing ? document.ownerName || "历史未留存" : document.ownerName || document.createdByName || "历史未留存";
    if (manufacturing) {
      const auditor = (document as { auditorName?: string }).auditorName;
      const names = detail.lines.map(row => {
        const line = row as Record<string, unknown>;
        const history = [line.productName, line.warehouseName, line.spec, line.unit].filter(Boolean).join(" · ");
        const current = [
          line.currentProductName !== line.productName && line.currentProductName,
          line.currentWarehouseName !== line.warehouseName && line.currentWarehouseName
        ].filter(Boolean).join(" · ");
        return current ? history + "　现名参考　" + current : "";
      }).filter(Boolean);
      snapshotInfo.value = ["经办 " + form.ownerName, "审核 " + (auditor ?? "历史未留存"), ...names].join("　");
    }
    form.remark = document.remark || "";
    form.enabled = document.enabled ?? true;
    form.validUntil = document.validUntil || (config.documentType === "salesQuote" ? defaultSalesQuoteValidUntil() : undefined);
    form.totalAmount = document.totalAmount;
    form.status = formStatusByBackendStatus[document.status] ?? "DRAFT";
    form.closeStatus = document.closeStatus ?? "OPEN";
    form.closeMode = document.closeMode ?? null;
    form.frozenStatus = document.frozenStatus ?? "NORMAL";
    form.parentLineId = document.parentLineId;
    form.parentLineNo = document.parentLineNo;
    form.issueType = document.issueType ?? undefined;
    form.supplementReason = document.supplementReason ?? undefined;
    form.approvedSupplementLimit = document.approvedSupplementLimit ?? undefined;
    form.moldNo = document.moldNo ?? undefined;
    form.productInfo = detail.productInfo ? { ...detail.productInfo } : undefined;
    form.lines = detail.lines.length
      ? detail.lines.map((line) => ({
        ...(usesStockCountProtocol ? {
          lineId: line.lineId,
          baselineStatus: line.baselineStatus,
          baselineCapturedAt: line.baselineCapturedAt
        } : {}),
        productCode: manufacturing && line.productCode === "历史未留存" ? "" : String(line.productCode ?? ""),
        productId: String(line.productId ?? ""),
        productName: String(line.productName ?? ""),
        spec: String(line.spec ?? ""),
        unit: String(line.unit ?? ""),
        netWeight: String(line.netWeight ?? ""),
        grossWeight: String(line.grossWeight ?? ""),
        warehouseCode: String(line.warehouseCode ?? (manufacturing || config.documentType === "purchaseOrder" || line.sourceRequisitionLineId ? "" : "CK-001")),
        targetWarehouseCode: String(line.targetWarehouseCode ?? config.defaultTargetWarehouseCode ?? "CK-002"),
        lineNo: normalizedOptionalInt(line.lineNo),
        sourceOrderNo: String(line.sourceOrderNo ?? ""),
        materialLineId: line.materialLineId,
        sourceIssueLineId: line.sourceIssueLineId,
        sourceLineId: line.sourceLineId,
        sourceDocNo: line.sourceDocNo,
        sourceOutNo: line.sourceOutNo,
        sourceLineNo: normalizedOptionalInt(line.sourceLineNo),
        ...(versioned ? { lineId: line.lineId } : {}),
        sourceRequisitionLineId: line.sourceRequisitionLineId,
        sourceVersion: line.sourceVersion,
        sourceFrozen: line.sourceFrozen,
        sourcePurchasePlanId: String(line.sourcePurchasePlanId ?? ""),
        sourcePurchasePlanLineId: String(line.sourcePurchasePlanLineId ?? ""),
        sourcePurchasePlanNo: String(line.sourcePurchasePlanNo ?? ""),
        sourcePurchasePlanLineNo: normalizedOptionalInt(line.sourcePurchasePlanLineNo),
        customerMaterialCode: String(line.customerMaterialCode ?? ""),
        supplierMaterialCode: String(line.supplierMaterialCode ?? ""),
        customerPoNo: String(line.customerPoNo ?? ""),
        customerOrderNo: String(line.customerOrderNo ?? ""),
        qty: String(line.qty ?? ""),
        executedQty: documentLineExecutedQty(line),
        remainingQty: config.documentType === "materialReturn" && line.remainingQty == null
          ? undefined : documentLineRemainingQty(line),
        ...(config.documentType === "purchaseOrder" ? {
          overReceivedQty: line.overReceivedQty,
          receivableWithTolerance: line.receivableWithTolerance,
          grossReceivedQty: line.grossReceivedQty,
          returnedQty: line.returnedQty,
          netReceivedQty: line.netReceivedQty,
          pendingReviewQty: line.pendingReviewQty
        } : {}),
        ...(config.documentType === "materialReturn" ? {
          taskQty: line.taskQty,
          completedQty: line.completedQty,
          taskNetIssuedQty: line.taskNetIssuedQty,
          minimumRetainedQty: line.minimumRetainedQty,
          sourceRemainingQty: line.sourceRemainingQty,
          taskReturnableQty: line.taskReturnableQty,
          returnedQty: line.returnedQty,
          issueQty: line.issueQty
        } : {}),
        availableNoticeQty: documentLineAvailableNoticeQty(line),
        lineClosed: line.lineClosed, closedShortQty: line.closedShortQty,
        noticeLineId: line.noticeLineId, pickingQty: line.pickingQty, packedQty: line.packedQty,
        releasedQty: line.releasedQty, cartonCount: line.cartonCount, shippingMark: line.shippingMark,
        shortCloseMode: line.shortCloseMode, manualReleasedQty: line.manualReleasedQty, urgentDirectQty: line.urgentDirectQty,
        reshipRequired: line.reshipRequired, ...salesBinding(line),
        lineCloseStatus: line.lineClosed ? "CLOSED" : line.lineCloseStatus ?? "OPEN",
        lineFrozenStatus: line.lineFrozenStatus ?? "NORMAL",
        ...snapshot(line),
        openSourcePrice: form.tradeType==="purchaseOrder" && Boolean(line.sourceOrderNo || line.sourcePurchasePlanId || line.sourceRequisitionLineId) && snapshot(line).priceSource!=="SOURCE",
        amount: stockDecimalText && line.amount != null ? String(line.amount) : line.amount,
        taxInclusiveUnitPrice: line.taxInclusiveUnitPrice,
        taxRate: line.taxRate ?? 13,
        taxAmount: line.taxAmount,
        priceTaxTotal: line.priceTaxTotal,
        ...(preview ? {} : {
          stockOnHand: line.stockOnHand, stockReserved: line.stockReserved,
          stockProduct: line.productCode, stockWarehouse: line.warehouseCode,
          stockAvailable: line.stockAvailable, stockInTransit: line.stockInTransit
        }),
        heatLotNo: line.heatLotNo ?? undefined,
        ...(config.saveType === "productIn" ? {
          lineId: line.lineId, replenishedQty: line.replenishedQty, remainingReplenishQty: line.remainingReplenishQty,
          scrapQty: String(line.scrapQty ?? "0"),
          scrapReason: line.scrapReason ?? "", isFinalScrapOutput: line.isFinalScrapOutput
        } : {}),
        lineRemark: String(line.lineRemark ?? ""),
        planDeliveryDate: String(line.planDeliveryDate ?? "") || defaultPlanDeliveryDateForDocument(),
        downstreamDocs: normalizeDownstreamDocs(line.downstreamDocs)
      }))
      : config.sourceLockedLines ? [] : [defaultLine()];
    if (config.saveType === "salesOut") syncNoticeCustomer(form.partyCode);
    hasPersistedDraft.value = true;
    receipt.needsDetail.value = false;
  }

  async function acceptDirectDispatch(billNo:string, version:string, status:"AUDITED") {
    if (config.saveType !== "productIn" || form.billNo !== billNo || receipt.blocked) return;
    invalidateStockCountContext();
    invalidateLineTargets();
    form.status = status;
    form.version = version;
    receipt.needsDetail.value = true;
    const success = "审核成功，已发运至在途";
    message.value = success;
    const current = captureStockCountRequest("read", false);
    await receipt.runLifecycle(async () => {
      await receipt.refresh(billNo, current, () => JSON.stringify(form), async () => {
        try {
          const result = await fetchDocumentDetail(config.documentType, billNo);
          const head = result.data?.document;
          const incoming = normalizeDocumentVersion(head?.version);
          if (!incoming || BigInt(incoming) < BigInt(version) || head?.status !== status || !result.data?.lines.length)
            return {ok:false, message:"详情不完整或版本已变化。"};
          return result;
        } catch { return {ok:false, message:"网络异常。"}; }
      }, detail => {
        fillFromDetail(detail);
        clearDocumentDirty();
        receipt.needsDetail.value = false;
      }, success, success + "，请重试加载详情。");
    });
  }

  async function loadByBillNo(billNo: string, loadedMessage = "") {
    clearConflict();
    if (!canRead.value) {
      message.value = "当前角色无权读取该单据。";
      return false;
    }
    invalidateStockCountContext();
    invalidateLineTargets();
    clearPendingDocumentActions();
    if (!protectsResponseContext && !tracksFulfillment && !receipt.needsDetail.value) form.lines = [];
    const isCurrent = captureStockCountRequest();
    if (tracksFulfillment && !hasUnsavedChanges.value && form.billNo === billNo && !salesRecoveries.has(recoveryKey(billNo))) {
      receipt.needsDetail.value = true;
      return receipt.refresh(billNo, isCurrent, () => JSON.stringify(form), async () => {
        const detail = await fetchDocumentDetail(config.documentType, billNo);
        if (detail.ok && (!detail.data || !validSalesDetail(detail.data, { retryOnly: false }))) {
          return { ok: false, message: "单据详情不完整或已过期。" };
        }
        return detail;
      }, detail => {
        fillFromDetail(detail);
        clearDocumentDirty();
        receipt.needsDetail.value = false;
      }, loadedMessage || "已重新加载单据");
    }
    const revision = stockCountContextRevision.value;
    if (usesStockCountProtocol) stockCountBusy.value = true;
    let result;
    try {
      result = await fetchDocumentDetail(config.documentType, billNo);
    } finally {
      if (usesStockCountProtocol && revision === stockCountContextRevision.value) stockCountBusy.value = false;
    }
    if (!isCurrent()) return false;
    if (!result.ok || !result.data) {
      if (receipt.needsDetail.value) resumeSalesOrder();
      message.value = config.documentType === "purchaseReturn" && loadedMessage
        ? `${loadedMessage}；单据详情刷新失败：${result.message || "请重新打开本单核对。"}`
        : result.message || "单据详情加载失败。";
      return false;
    }
    if (usesStockCountProtocol && result.data.document.expectedAccountSetId !== session.accountSetId.value) {
      message.value = "单据响应的账套与当前账套不一致，请重新打开单据。";
      return false;
    }
    if (!acceptOpenedDetail(result.data)) return false;
    message.value = loadedMessage;
    clearDocumentDirty();
    return true;
  }

  async function refreshStock() {
    if (preview) return preview.refresh();
    if (!canRead.value || documentSessionKey.value !== stockCountSessionKey.value) return;
    if (!form.billNo) {
      message.value = "请先保存或打开单据后再更新库存。";
      return;
    }
    const isCurrent = captureStockCountRequest();
    const result = await fetchDocumentDetail(config.documentType, form.billNo);
    if (!isCurrent()) return;
    if (!result.ok || !result.data) {
      message.value = result.message || "库存更新失败。";
      return;
    }
    const stockByLine = new Map(result.data.lines.map((line) => [Number(line.lineNo ?? 0), line]));
    form.lines.forEach((line, index) => {
      const stock = stockByLine.get(Number(line.lineNo ?? index + 1));
      if (!stock) {
        return;
      }
      line.stockOnHand = stock.stockOnHand;
      line.stockReserved = stock.stockReserved;
      line.stockProduct = stock.productCode;
      line.stockWarehouse = stock.warehouseCode;
      line.stockAvailable = stock.stockAvailable;
      line.stockInTransit = stock.stockInTransit;
    });
    message.value = "库存已更新";
  }

  function isOlderSalesDetail(detail: DocumentDetail) {
    if (!tracksFulfillment || !form.billNo || detail.document.billNo !== form.billNo ||
        documentSessionKey.value !== stockCountSessionKey.value) return false;
    const applied = normalizeDocumentVersion(form.version);
    const incoming = normalizeDocumentVersion(detail.document.version);
    return applied !== undefined && (incoming === undefined || BigInt(incoming) < BigInt(applied));
  }

  // List navigation can also deliver a GET started before the lifecycle POST settled.
  function acceptOpenedDetail(detail: DocumentDetail) {
    const key = recoveryKey(detail.document.billNo);
    const state = tracksFulfillment ? salesRecoveries.get(key) : undefined;
    if (state && !validSalesDetail(detail, state)) {
      if (form.billNo !== detail.document.billNo) {
        resetToEmptyDocument();
        form.billNo = detail.document.billNo;
      } else {
        invalidateStockCountContext();
      }
      resumeSalesOrder();
      return false;
    }
    // A successful recovery may already have removed its record when the lock arrives.
    if (!state && isOlderSalesDetail(detail)) return false;
    fillFromDetail(detail);
    if (state) salesRecoveries.delete(key);
    return true;
  }

  function applyDetail(detail: DocumentDetail, loadedMessage = "", sourceLineNo: number | null = null) {
    clearConflict();
    if (!canRead.value) return false;
    if (usesStockCountProtocol && detail.document.expectedAccountSetId !== session.accountSetId.value) {
      message.value = "单据响应的账套与当前账套不一致，请重新打开单据。";
      return false;
    }
    if (!acceptOpenedDetail(detail)) return false;
    highlightedSourceBillNo.value = sourceLineNo ? form.billNo : "";
    highlightedSourceLineNo.value = sourceLineNo;
    message.value = loadedMessage;
    clearDocumentDirty();
    if (sourceLineNo) {
      void scrollHighlightedSourceLineIntoView(sourceLineNo);
    }
  }

  function applyPushDownDraft(draft: Omit<PendingPushLine, "selected" | "sourceQty" | "executedQty" | "remainingQty">[] & never) {
    void draft;
  }

  function applyInboundPushDownDraft(draft: {
    billNo: string;
    sourceOrderNo: string;
    partyCode: string;
    partyId?: string;
    partyName?: string;
    billDate: string;
    currency?: import("../../services/partnerMaterialPriceApi").CurrencyCode;
    department: string;
    ownerName: string;
    lines: PendingPushLine[];
  }) {
    if (!canCreate.value) return;
    invalidateStockCountContext();
    clearPendingDocumentActions();
    documentSessionKey.value = stockCountSessionKey.value;
    invalidateLineTargets();
    if (purchase) purchaseRetry = {};
    form.version = undefined;
    form.billNo = draft.billNo;
    form.sourceOrderNo = "";
    form.redReverseBillNo = undefined;
    form.redSourceBillNo = undefined;
    form.partyCode = draft.partyCode;
    form.partyName = draft.partyName || "";
    form.billDate = session.accountToday.value;
    form.originalDate = undefined;
    form.createdByName = runtime.userName();
    form.printCount = 0;
    if (config.saveType==="salesOrder") form.documentId=undefined;
    Object.assign(form,sourceFx(draft),{partyId:draft.partyId});
    form.department = makerDepartment ? draftDepartment() : draft.department;
    form.ownerName = draft.ownerName;
    form.remark = "";
    form.validUntil = config.documentType === "salesQuote" ? defaultSalesQuoteValidUntil() : undefined;
    form.status = "DRAFT";
    hasPersistedDraft.value = false;
    form.lines = draft.lines.map((line) => ({
      productCode: String(line.productCode ?? ""),
      productId: String(line.productId ?? ""),
      productName: String(line.productName ?? ""),
      spec: String(line.spec ?? ""),
      unit: String(line.unit ?? ""),
      netWeight: String(line.netWeight ?? ""),
      grossWeight: String(line.grossWeight ?? ""),
      warehouseCode: String(line.warehouseCode ?? "CK-001"),
      sourceOrderNo: line.sourceOrderNo || draft.sourceOrderNo,
      ...salesBinding(line), pickingQty: line.pickingQty, packedQty: line.packedQty,
      materialLineId: line.materialLineId,
      sourceIssueLineId: line.sourceIssueLineId,
      sourceVersion: line.sourceVersion,
      sourceLineNo: line.sourceLineNo,
	      customerMaterialCode: String(line.customerMaterialCode ?? ""),
	      supplierMaterialCode: String(line.supplierMaterialCode ?? ""),
	      customerPoNo: String(line.customerPoNo ?? ""),
	      customerOrderNo: String(line.customerOrderNo ?? ""),
	      qty: String(line.qty ?? ""),
      ...snapshot(line),
      taxRate: line.taxRate ?? 13,
      lineRemark: String(line.lineRemark ?? ""),
      planDeliveryDate: String(line.planDeliveryDate ?? "") || defaultPlanDeliveryDateForDocument()
    }));
    if (config.saveType === "salesOut") syncNoticeCustomer(draft.partyCode);
    message.value = `已由${draft.sourceOrderNo}按确认数量生成${config.title}草稿`;
    markDocumentDirty();
  }

  async function save(allowZeroValues = false, afterSave?:()=>void) {
    if (receipt.blocked) return false;
    message.value = "";
    if (!canSave.value) {
      receipt.fail("当前角色无权保存，或单据不是可编辑草稿。");
      return false;
    }
    if (usesStockCountProtocol && stockCountBusy.value) return false;
    if (usesStockCountProtocol && (form.expectedAccountSetId !== session.accountSetId.value || stockCountFormSessionKey !== stockCountSessionKey.value)) {
      receipt.fail("账套已变化，请重新打开单据或新增单据。");
      return false;
    }
    if (config.documentType === "stockCount" && form.lines.some((line) => line.stockCountBookQuantityPending || line.stockCountBookQuantityError)) {
      receipt.fail("请等待账面数量查询完成；查询失败时点击“重试账面查询”后再保存。");
      return false;
    }
    if (!config.saveType) {
      receipt.fail("当前单据由生产任务生成，不能直接保存草稿。");
      return;
    }
    if (!allowZeroValues) {
      pendingZeroEntrySave.value = null;
    }
    if (config.documentType === "salesQuote" && !String(form.validUntil ?? "").trim()) {
      receipt.fail("报价有效期不能为空。");
      return;
    }
    if (!dateAllowed(form.billDate,form.originalDate,session.minimumDate.value)) {
      message.value=backdateMessage;
      return;
    }
    const invalid = checkTrade(form);
    if (invalid) { receipt.fail(invalid); return; }
    const preparedLines = prepareEntryLinesForSave(form.lines);
    if (!preparedLines.ok) {
      receipt.fail(preparedLines.message);
      return;
    }
    if (config.validateSources) {
      const current = captureStockCountRequest("create", false);
      const draft = JSON.stringify(form);
      receipt.writing.value = true;
      let sourceProblem: string;
      try {
        sourceProblem = await config.validateSources(form, preparedLines.formLines);
      } finally {
        receipt.writing.value = false;
      }
      if (!current() || !canSave.value) return false;
      if (draft !== JSON.stringify(form)) {
        receipt.fail("读取规则期间草稿已修改，请确认后再保存。");
        return false;
      }
      if (sourceProblem) { receipt.fail(sourceProblem); return false; }
    }
    if (config.saveType === "materialIssue" && form.issueType === "SUPPLEMENT") {
      if (!hasDocumentPermission(runtime.hasPermission, "materialIssue", "audit")) {
        receipt.fail("补料需要生产单据审核权限。");
        return false;
      }
      const warning = supplementWarning(preparedLines.formLines.length, form.supplementReason, form.approvedSupplementLimit);
      if (warning) { receipt.fail(warning); return false; }
    }
    const zeroWarnings = config.skipZeroEntryWarnings
      ? []
      : zeroEntryWarnings(preparedLines.formLines, config.saveType === "productIn" || Boolean(config.allowZeroQty));
    if (!allowZeroValues && zeroWarnings.length > 0) {
      pendingZeroEntrySave.value = { target: "document", warnings: zeroWarnings, afterSave };
      return;
    }
    invalidateLineTargets();
    form.lines = preparedLines.formLines;
    receipt.writing.value = true;
    try {
      const submitted = JSON.stringify(form);
      const isCurrent = captureStockCountRequest("create", false);
      const result = config.saveDraft
        ? await config.saveDraft(form, preparedLines.formLines)
        : await saveDocumentDraft(config.saveType, {
            billNo: form.billNo,
            ...((versioned || needsIdentity) && form.billNo ? { documentId: form.documentId, version: form.version } : {}),
            ...(usesSalesVersion && form.billNo ? { version: form.version } : {}),
            ...(usesStockCountProtocol ? {
              documentId: form.documentId,
              version: form.version,
              expectedAccountSetId: form.expectedAccountSetId
            } : {}),
            sourceOrderNo: form.sourceOrderNo,
            partyCode: form.partyCode,
            billDate: form.billDate,
            currency: form.currency, exchangeRate: form.tradeType ? form.exchangeRate : undefined,
            department: form.department,
            ownerName: form.ownerName,
            remark: form.remark,
            validUntil: form.validUntil,
            parentLineId: form.parentLineId,
            issueType: form.issueType,
            supplementReason: form.issueType === "SUPPLEMENT" ? form.supplementReason : undefined,
            approvedSupplementLimit: form.issueType === "SUPPLEMENT" ? form.approvedSupplementLimit : undefined,
            moldNo: form.moldNo,
            lines: preparedLines.documentLines
          }, purchaseRetry);
      if (!isCurrent()) return false;
      if (!result.ok) {
        message.value = versioned ? mutationError(result) : result.message;
        return false;
      }
      if (versioned) versionConflict.value = false;
      const saved = result.data as { billNo?: string; version?: unknown; status?: string; id?: string } | undefined;
      const billNo = saved?.billNo || form.billNo;
      if (!billNo) {
        receipt.fail("保存回执缺少单号，请先从列表核对。");
        return false;
      }
      const changed = submitted !== JSON.stringify(form);
      form.billNo = billNo;
      if (purchaseRetry) purchaseRetry.pending = undefined;
      form.version = normalizeDocumentVersion(saved?.version) ?? form.version;
      form.status = formStatusByBackendStatus[String(saved?.status)] ?? "DRAFT";
      if ((versioned || needsIdentity || usesStockCountProtocol || config.saveType==="salesOrder") && saved?.id) form.documentId = String(saved.id);
      hasPersistedDraft.value = true;
      receipt.retry.value = null;
      if (changed) {
        message.value = `单据已保存（单号 ${billNo}），后续修改请再次保存。`;
        return false;
      }
      const success = saveSuccessMessage(preparedLines.removedBlankCount, allowZeroValues ? zeroWarnings.length : 0);
      return await receipt.refresh(billNo, captureStockCountRequest("read", false), () => JSON.stringify(form),
        async () => {
          const result = await fetchDocumentDetail(config.documentType, billNo);
          if (result.data && isOlderSalesDetail(result.data)) {
            return { ok: false, message: "单据详情版本已过期。" };
          }
          if (usesStockCountProtocol && result.data && result.data.document.expectedAccountSetId !== session.accountSetId.value) {
            return { ok: false, message: "单据响应的账套与当前账套不一致。" };
          }
          return result;
        },
        detail => { fillFromDetail(detail); clearDocumentDirty(); }, success);
    } finally {
      receipt.writing.value = false;
    }
  }

  async function audit() {
    if (receipt.blocked) return;
    message.value = "";
    if (hasUnsavedChanges.value) {
      receipt.fail("请先保存当前修改，再审核单据。");
      return;
    }
    if (!canAudit.value) {
      receipt.fail("当前角色无权审核，或尚未保存草稿。");
      return;
    }
    if (usesStockCountProtocol && stockCountBusy.value) return;
    if (!config.saveType) {
      receipt.fail("当前单据由生产任务生成，不能在此直接审核。");
      return;
    }
    const isCurrent = captureStockCountRequest("audit");
    const saveType = config.saveType;
    return receipt.runLifecycle(async () => {
      const result = await trackLifecycle(auditDocument(saveType, form.billNo, lifecycleMutation()));
      if (!isCurrent()) return;
      if (hasUnsavedChanges.value) {
        receipt.fail("审核期间表单已变化，已保留当前编辑。请重新打开已保存单据核对后继续。");
        return;
      }
      message.value = result.ok ? "审核成功" : mutationError(result);
      if (result.ok) {
        if (tracksFulfillment) {
          await refreshSalesOrder(message.value);
          return;
        }
        if (versioned || usesSalesVersion) syncPurchaseReceipt(result.data);
        if ((config.reloadAfterLifecycle || usesStockCountProtocol) && form.billNo) {
          if (config.documentType === "purchaseReturn") {
            form.status = "AUDITED";
            clearDocumentDirty();
          }
          await loadByBillNo(form.billNo, "审核成功");
          return;
        }
        form.status = "AUDITED";
        clearDocumentDirty();
      }
    });
  }

  function recoveryKey(billNo = form.billNo) {
    return JSON.stringify([stockCountSessionKey.value, config.documentType, billNo]);
  }

  function trackLifecycle(request: Promise<LifecycleResult>) {
    if (!tracksFulfillment) return request;
    const key = recoveryKey();
    const current = captureStockCountRequest("read", false);
    const state: SalesRecovery = { retryOnly: false };
    salesRecoveries.set(key, state);
    // Settle against the captured key even after unmount or a switch to a different bill.
    state.pending = request.then(result => {
      state.pending = undefined;
      if (result.ok) {
        state.minVersion = normalizeDocumentVersion((result.data as { version?: unknown } | undefined)?.version);
      } else if (current() && salesRecoveries.get(key) === state) {
        salesRecoveries.delete(key);
      }
      return result;
    }, error => {
      state.pending = undefined;
      if (current() && salesRecoveries.get(key) === state) salesRecoveries.delete(key);
      throw error;
    });
    return state.pending;
  }

  function validSalesDetail(detail: DocumentDetail, state: SalesRecovery) {
    const version = normalizeDocumentVersion(detail.document.version);
    return !state.pending && !isOlderSalesDetail(detail) && version && (!state.minVersion || BigInt(version) >= BigInt(state.minVersion))
      && detail.document.status && detail.lines?.length;
  }

  async function refreshSalesOrder(success: string) {
    const billNo = form.billNo;
    const key = recoveryKey();
    const state = salesRecoveries.get(key);
    if (!state) return;
    const current = captureStockCountRequest("read", false);
    receipt.needsDetail.value = true;
    if (state.pending) {
      message.value = "正在等待单据操作完成。";
      // A lost response after unmount is not proof that the server rolled back.
      await state.pending.catch(() => undefined);
      if (!current()) return;
    }
    if (salesRecoveries.get(key) !== state) return;
    await receipt.refresh(billNo, () => current() && salesRecoveries.get(key) === state, () => JSON.stringify(form),
      async () => {
        const result = await fetchDocumentDetail(config.documentType, billNo);
        if (!result.ok || !result.data) return result;
        if (!validSalesDetail(result.data, state)) {
          return { ok: false, message: "单据详情不完整或版本已过期。" };
        }
        return result;
      },
      detail => {
        fillFromDetail(detail);
        clearDocumentDirty();
        receipt.needsDetail.value = false;
        salesRecoveries.delete(key);
      }, success);
    if (current() && salesRecoveries.get(key) === state) state.retryOnly = true;
  }

  function resumeSalesOrder() {
    if (!tracksFulfillment || !form.billNo) return;
    const state = salesRecoveries.get(recoveryKey());
    if (!state) return;
    receipt.needsDetail.value = true;
    const reload = () => refreshSalesOrder("已重新加载单据");
    if (!state.retryOnly) {
      void reload();
      return;
    }
    const current = captureStockCountRequest("read", false);
    message.value = "请重试加载详情后再操作。";
    receipt.retry.value = async () => {
      if (!current() || receipt.writing.value) return false;
      await receipt.runLifecycle(reload);
      return !receipt.needsDetail.value;
    };
  }

  function openRiskyAction(action: RiskyDocumentAction) {
    if ((action === "redReverse" && canRedReverse.value) || (action === "reverse" && canReverse.value)) {
      if (versioned) { lifecycleReason.value = ""; message.value = ""; }
      pendingRiskyDocumentAction.value = action;
    }
  }

  function cancelRiskyAction() {
    const verb = riskyActionVerb.value;
    pendingRiskyDocumentAction.value = null;
    message.value = `已取消${verb}。`;
  }

  async function confirmRiskyAction() {
    if (receipt.blocked) return;
    const action = pendingRiskyDocumentAction.value;
    if ((action !== "redReverse" && action !== "reverse") || !config.saveType) {
      pendingRiskyDocumentAction.value = null;
      return;
    }
    if (!requireReason()) return;
    if (!versioned) pendingRiskyDocumentAction.value = null;
    if (action === "redReverse") {
      await redReverse();
      return;
    }
    await reverse();
  }

  async function reverse() {
    if (receipt.blocked) return;
    if (!config.saveType || !canReverse.value) {
      return;
    }
    if (usesStockCountProtocol && stockCountBusy.value) return;
    const isCurrent = captureStockCountRequest("reverse");
    const saveType = config.saveType;
    return receipt.runLifecycle(async () => {
      const result = await trackLifecycle(reverseDocument(saveType, form.billNo, lifecycleMutation(undefined, versioned ? cleanReason() : undefined)));
      if (!isCurrent()) return;
      const successMessage = `反审核成功，${config.title}已退回草稿`;
      message.value = result.ok ? successMessage : mutationError(result);
      if (versioned && result.ok) pendingRiskyDocumentAction.value = null;
      if (result.ok) {
        if (tracksFulfillment) {
          await refreshSalesOrder(message.value);
          return;
        }
        if (versioned || usesSalesVersion) syncPurchaseReceipt(result.data);
        if ((config.reloadAfterLifecycle || usesStockCountProtocol) && form.billNo) {
          if (config.documentType === "purchaseReturn") {
            form.status = "DRAFT";
            clearDocumentDirty();
          }
          await loadByBillNo(form.billNo, successMessage);
          return;
        }
        const reversed = result.data as { status?: unknown } | undefined;
        form.status = typeof reversed?.status === "string" ? formStatusByBackendStatus[reversed.status] ?? "DRAFT" : "DRAFT";
        clearDocumentDirty();
      }
    });
  }

  async function deleteCurrent() {
    if (receipt.blocked) return;
    if (!config.saveType || !canDelete.value) {
      message.value = `只有草稿${config.title}可以删除。`;
      return;
    }
    if (versioned) { lifecycleReason.value = ""; message.value = ""; }
    pendingDeleteDocument.value = true;
  }

  function cancelDeleteDocument() {
    pendingDeleteDocument.value = false;
    message.value = "已取消删除。";
  }

  async function confirmDeleteDocument() {
    if (receipt.blocked) return;
    if (!pendingDeleteDocument.value) return;
    if (!config.saveType || !canDelete.value) {
      pendingDeleteDocument.value = false;
      message.value = `只有草稿${config.title}可以删除。`;
      return;
    }
    if (!requireReason()) return;
    const deletedBillNo = form.billNo;
    if (!versioned) pendingDeleteDocument.value = false;
    const isCurrent = captureStockCountRequest("delete");
    const saveType = config.saveType;
    return receipt.runLifecycle(async () => {
      const result = await deleteDocument(saveType, deletedBillNo, lifecycleMutation(undefined, versioned ? cleanReason() : undefined));
      if (!isCurrent()) return;
      if (!result.ok) {
        message.value = mutationError(result) || "删除失败。";
        return;
      }
      pendingDeleteDocument.value = false;
      if (saveType==="stockTransfer") useTabStore().closeNow(ownerTab.id);
      message.value = `已删除草稿${config.title} ${deletedBillNo}。`;
    });
  }

  function lifecycleActionAllowed(action: LifecycleDocumentAction, lineNo?: number) {
    if (receipt.blocked) return false;
    if (lineNo == null) {
      return ({ close: canClose.value, unclose: canUnclose.value, freeze: canFreeze.value,
        unfreeze: canUnfreeze.value, void: canVoid.value })[action] === true;
    }
    if (!hasAction("audit") || form.status !== "AUDITED" || !lifecyclePolicy.value?.lineCloseFreezeAllowed) return false;
    const line = form.lines.find((item, index) => Number(item.lineNo ?? index + 1) === lineNo);
    if (!line) return false;
    if (tracksFulfillment && form.frozenStatus === "FROZEN" && (action === "close" || action === "unclose")) return false;
    if (config.saveType === "salesOrder" && action === "close"
      && (scaled(line.availableNoticeQty, 4) <= 0n || scaled(line.remainingQty, 4) !== scaled(line.availableNoticeQty, 4))) return false;
    if (config.documentType === "purchaseOrder" && (!line.lineId || line.lineNo !== lineNo ||
        form.closeStatus === "CLOSED" || form.frozenStatus === "FROZEN")) return false;
    switch (action) {
      case "close": return line.lineCloseStatus !== "CLOSED" && line.lineFrozenStatus !== "FROZEN";
      case "unclose": return line.lineCloseStatus === "CLOSED";
      case "freeze": return line.lineFrozenStatus !== "FROZEN" && line.lineCloseStatus !== "CLOSED";
      case "unfreeze": return line.lineFrozenStatus === "FROZEN";
      default: return false;
    }
  }

  function openLifecycleAction(action: LifecycleDocumentAction, lineNo?: number) {
    if (!lifecycleActionAllowed(action, lineNo)) return;
    if (versioned) message.value = "";
    pendingLifecycleAction.value = action;
    pendingLifecycleLineNo.value = lineNo ?? null;
    lifecycleReason.value = defaultLifecycleReason(action, lineNo);
    voidUsername.value = "";
    voidPassword.value = "";
  }

  function cancelLifecycleAction() {
    pendingLifecycleAction.value = null;
    pendingLifecycleLineNo.value = null;
    lifecycleReason.value = "";
    voidUsername.value = "";
    voidPassword.value = "";
  }

  async function confirmLifecycleAction() {
    if (receipt.blocked) return;
    const action = pendingLifecycleAction.value;
    if (!action || !config.saveType || !lifecycleActionAllowed(action, pendingLifecycleLineNo.value ?? undefined)) {
      cancelLifecycleAction();
      return;
    }
    const lineNo = pendingLifecycleLineNo.value;
    if (!requireReason()) return;
    const reason = cleanReason();
    const isCurrent = captureStockCountRequest(action === "void" ? "delete" : "audit");
    const saveType = config.saveType;
    return receipt.runLifecycle(async () => {
      let request;
      if (action === "void") {
        request = voidDocumentHardened(saveType, form.billNo, {
          reason,
          username: voidUsername.value.trim(),
          password: voidPassword.value
        }, lifecycleMutation());
      } else if (lineNo != null) {
        request = lifecycleLine(saveType, form.billNo, lineNo, action, reason, lifecycleMutation(lineNo));
      } else {
        request = lifecycleDocument(saveType, form.billNo, action, reason, lifecycleMutation());
      }
      const result = await trackLifecycle(request);
      if (!isCurrent()) return;
      message.value = result.ok ? lifecycleSuccessMessage(action, lineNo) : mutationError(result);
      if (result.ok) {
        if (tracksFulfillment) {
          cancelLifecycleAction();
          await refreshSalesOrder(lifecycleSuccessMessage(action, lineNo));
          return;
        }
        if (versioned || usesSalesVersion) {
          syncPurchaseReceipt(result.data);
          cancelLifecycleAction();
          await loadByBillNo(form.billNo, lifecycleSuccessMessage(action, lineNo));
          return;
        }
        applyLifecycleLocal(action, lineNo);
        cancelLifecycleAction();
        clearDocumentDirty();
      }
    });
  }

  async function redReverse() {
    if (receipt.blocked) return;
    if (!config.saveType || !canRedReverse.value) {
      return;
    }
    const isCurrent = captureStockCountRequest("reverse");
    const saveType = config.saveType;
    return receipt.runLifecycle(async () => {
      const result = await redReverseDocument(saveType, form.billNo, {
        billDate: session.accountToday.value,
        ownerName: form.ownerName
      }, lifecycleMutation(undefined, versioned ? cleanReason() : undefined));
      if (!isCurrent()) return;
      const saved = result.data as { billNo?: unknown } | undefined;
      const generatedBillNo = String(saved?.billNo ?? "");
      message.value = result.ok && generatedBillNo ? `红字草稿已生成：${generatedBillNo}，审核后生效` : result.ok ? "红字草稿已生成，请刷新列表查看系统生成的红字单。" : mutationError(result);
      if (result.ok) {
        pendingRiskyDocumentAction.value = null;
        if (generatedBillNo) runtime.requestOpenDocument({ type:config.documentType as OpenableDocumentType, billNo:generatedBillNo });
      }
    });
  }

  async function exportCurrent() {
    if (!config.outputType || !canOutput.value) {
      message.value = "请先保存单据后再引出。";
      return;
    }
    const isCurrent = captureStockCountRequest("read", false);
    const billNo = form.billNo;
    const result = await exportDocument(config.outputType, billNo, form.outputMode);
    if (!isCurrent() || !canOutput.value || form.billNo !== billNo) return;
    if (!result.ok || result.data === undefined || !result.filename) {
      message.value = result.message || "单据引出失败，请重试。";
      return;
    }
    try {
      downloadDocumentCsv(result.data, result.filename);
      message.value = "引出文件已生成";
    } catch {
      message.value = "单据下载失败，请重试。";
    }
  }

  async function printCurrent() {
    if (!config.outputType || !canOutput.value) {
      message.value = "请先保存单据后再打印。";
      return;
    }
    const isCurrent = captureStockCountRequest("read", false);
    const result = await printDocument(config.outputType, form.billNo, form.outputMode);
    if (!isCurrent() || !canOutput.value) {
      if (result.ok && result.data?.startsWith("blob:")) URL.revokeObjectURL(result.data);
      return;
    }
    if (result.ok && result.data) {
      const link=document.createElement("a");
      link.href=result.data;
      link.download=form.billNo+".pdf";
      link.click();
      if (result.data.startsWith("blob:")) URL.revokeObjectURL(result.data);
    }
    message.value = result.ok ? "PDF 打印文件已生成" : result.message;
  }

  async function openRedReverseBill() {
    const billNo = form.redReverseBillNo?.trim();
    if (billNo) {
      runtime.requestOpenDocument({type:config.documentType,billNo});
    }
  }

  async function openRedSourceBill() {
    const billNo = form.redSourceBillNo?.trim();
    if (billNo) {
      runtime.requestOpenDocument({type:config.documentType,billNo});
    }
  }

  function traceSourceOrder(sourceLineNo?: number, sourceOrderNo?: string) {
    if (!canRead.value || documentSessionKey.value !== stockCountSessionKey.value
      || !config.sourceTraceType || !hasDocumentPermission(runtime.hasPermission, config.sourceTraceType, "read")) return;
    const billNo = sourceOrderNo?.trim() || form.lines.find((line) => line.sourceOrderNo?.trim())?.sourceOrderNo?.trim() || form.sourceOrderNo?.trim();
    if (!billNo || !config.sourceTraceType) {
      return;
    }
    const targetLineNo = sourceLineNo ?? form.lines.find((line) => line.sourceLineNo)?.sourceLineNo ?? null;
    runtime.requestOpenDocument({ type: config.sourceTraceType, billNo, sourceLineNo: targetLineNo });
  }

  function openDownstreamTrace(line: OrderLineForm, index: number) {
    if (!canRead.value || documentSessionKey.value !== stockCountSessionKey.value) return;
    if (!line.downstreamDocs?.length) {
      return;
    }
    downstreamTrace.value = {
      title: `${form.billNo} 第 ${lineLineNo(line, index)} 行执行单据`,
      lineNo: lineLineNo(line, index),
      executedQty: formatQty(line.executedQty ?? 0),
      docs: line.downstreamDocs
    };
  }

  function openDownstreamDocument(doc: DownstreamDocumentRef) {
    if (!canRead.value || documentSessionKey.value !== stockCountSessionKey.value
      || !doc.type || !hasDocumentPermission(runtime.hasPermission, doc.type, "read")) return;
    if (!doc.billNo || !doc.type) {
      return;
    }
    downstreamTrace.value = null;
    runtime.requestOpenDocument({ type: doc.type, billNo: doc.billNo });
  }

  function syncNoticeCustomer(code: string | undefined) {
    form.confirmedCustomerCode = form.lines.some((line) => line.sourceNoticeLineId) ? code || undefined : undefined;
  }

  function markDirty() {
    if (!canEdit.value) return;
    if (config.saveType === "salesOut") syncNoticeCustomer(form.confirmedCustomerCode ?? form.partyCode);
    invalidateEntryPasteForEdit();
    markDocumentDirty();
  }

  function invalidateEntryPasteForEdit() {
    if (pendingEntryPaste.value) {
      pendingEntryPaste.value = null;
      message.value = "已取消较早的粘贴，保留最新编辑。";
    }
    entryPasteRequestSeq += 1;
  }

  function markDirtyPreservingPaste() {
    if (!canEdit.value) return;
    markDocumentDirty();
  }

  function invalidateSalesLinePrice(lineIndex: number) {
    const line = form.lines[lineIndex];
    if (!line) {
      return;
    }
    invalidate(line);
  }

  function addLine() {
    if (!canEdit.value || config.sourceLockedLines || isFixedStockCountSource.value) {
      return;
    }
    invalidateLineTargets();
    form.lines.push(blankLine());
    markDocumentDirty();
  }

  function insertLineAfter(index: number) {
    if (!canEdit.value || config.sourceLockedLines || isFixedStockCountSource.value) {
      return;
    }
    invalidateLineTargets();
    form.lines.splice(index + 1, 0, blankLine());
    markDocumentDirty();
  }

  function removeLine(index: number) {
    if (!canEdit.value || isFixedStockCountSource.value) {
      return;
    }
    if (config.documentType === "materialReturn" && form.lines.length === 1
        && (form.billNo || form.documentId || ("id" in form && form.id))) {
      receipt.fail("已保存退料单至少保留一行来源明细。");
      return;
    }
    invalidateLineTargets();
    form.lines.splice(index, 1);
    if (config.saveType === "salesOut") syncNoticeCustomer(form.confirmedCustomerCode);
    if (!form.lines.length && !config.sourceLockedLines && config.initialForm.lines.length > 0) form.lines.push(blankLine());
    markDocumentDirty();
  }

  function handleLineDragStart(event: DragEvent, index: number) {
    if (!canEdit.value || isFixedStockCountSource.value) {
      event.preventDefault();
      return;
    }
    draggingLineIndex.value = index;
    event.dataTransfer?.setData("text/plain", String(index));
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = "move";
    }
  }

  function handleLineDragOver(event: DragEvent) {
    if (canEdit.value && event.dataTransfer) {
      event.dataTransfer.dropEffect = "move";
    }
  }

  function handleLineDrop(targetIndex: number) {
    if (!canEdit.value || isFixedStockCountSource.value || draggingLineIndex.value === null || draggingLineIndex.value === targetIndex) {
      draggingLineIndex.value = null;
      return;
    }
    const [line] = form.lines.splice(draggingLineIndex.value, 1);
    if (line) {
      invalidateLineTargets();
      form.lines.splice(targetIndex, 0, line);
      markDocumentDirty();
    }
    draggingLineIndex.value = null;
  }

  function applyBatchWarehouse(lineIndexes: number[]) {
    if (!canEdit.value || config.sourceLockedLines || isFixedStockCountSource.value || !lineIndexes.length) {
      return;
    }
    const warehouseCode = batchWarehouseCode.value.trim();
    if (!warehouseCode) {
      return;
    }
    lineIndexes.forEach((index) => {
      const line = form.lines[index];
      if (!line) return;
      line.warehouseCode = warehouseCode;
      if (showTargetWarehouseColumn.value && !line.targetWarehouseCode) {
        line.targetWarehouseCode = config.defaultTargetWarehouseCode ?? "CK-002";
      }
    });
    activeSelector.value = "";
    markDocumentDirty();
  }

  function applyBatchPlanDeliveryDate(lineIndexes: number[]) {
    if (!canEdit.value || config.sourceLockedLines || !showPlanDeliveryDateColumn.value || !lineIndexes.length) {
      return;
    }
    const planDate = batchPlanDeliveryDate.value.trim();
    if (!planDate) {
      return;
    }
    lineIndexes.forEach((index) => {
      const line = form.lines[index];
      if (line) {
        line.planDeliveryDate = planDate;
      }
    });
    markDocumentDirty();
  }

  async function handleEntryPaste(event: ClipboardEvent, startIndex: number, resolveTargets: EntryPasteTargets) {
    if (!canEdit.value || config.sourceLockedLines || isFixedStockCountSource.value) {
      return;
    }
    const text = event.clipboardData?.getData("text/plain") ?? "";
    if (!text.trim()) {
      return;
    }
    if (!isStructuredEntryClipboard(text)) {
      return;
    }
    event.preventDefault();
    const targetLine = form.lines[startIndex];
    if (!targetLine) {
      return;
    }
    pendingEntryPaste.value = null;
    const requestSeq = entryPasteRequestSeq + 1;
    entryPasteRequestSeq = requestSeq;
    const isCurrent = captureStockCountRequest("create", false);
    requestPaste(event, {
      documentType:config.documentType, partnerId:form.partyId, partyCode:form.tradeType ? form.partyCode : undefined,
      fallback:batchWarehouseCode.value.trim() || "CK-001",
      apply(lines) {
        if (!isCurrent() || requestSeq!==entryPasteRequestSeq || !canEdit.value || form.lines[startIndex]!==targetLine) return "分录已变化，请重新粘贴";
        const targets=resolveTargets(form.lines,lines.length);
        if (!targets.ok) return targets.message;
        if (targets.indexes.some(i=>form.lines[i] && sourceLocked(form.lines[i]))) return "来源行禁止覆盖";
        if (!form.tradeType) for (const line of lines) line.unitPrice ??= config.defaultUnitPrice;
        applyPastedEntryLines(targets.indexes,lines);
      }
    });
  }

  function applyPastedEntryLines(indexes: number[], pastedLines: OrderLineForm[]) {
    if (!canEdit.value) return;
    invalidateLineTargets();
    if (indexes.some(i => form.lines[i] && sourceLocked(form.lines[i]))) {
      message.value = "来源行请直接调整数量，禁止粘贴覆盖来源价";
      return;
    }
    pastedLines.forEach((line, offset) => {
      const targetIndex = indexes[offset];
      if (targetIndex < form.lines.length) {
        form.lines.splice(targetIndex, 1, line);
      } else {
        form.lines.push(line);
      }
      const inserted = form.lines[targetIndex];
      if (form.tradeType && inserted?.productCode && inserted.unitPrice == null && !sourceLocked(inserted)) void lookup(form,inserted);
    });
    activeSelector.value = "";
    message.value = `已粘贴 ${pastedLines.length} 行分录`;
    markDocumentDirty();
    void focusLineCell(indexes[indexes.length - 1], "qty", config.testPrefix);
  }

  function handleMasterInput(type: string, keywordValue: string, selectorId: string) {
    if (!canEdit.value) return;
    if (form.tradeType && (type==="customer" || type==="supplier")) {
      form.partyId=undefined;
      form.lines.forEach(line=>sourceLocked(line) ? clearPartner(line) : clearPrice(line,line.priceSource==="MANUAL"));
    }

    if (type === "organization" && config.partyKind === "organization") {
      applyConfiguredParty();
      void searchMasterOptions(type, "", selectorId);
      return;
    }
    if (type === "product") {
      const line = form.lines[lineIndexFromSelector(selectorId)];
      if (!line || config.sourceLockedLines || sourceLocked(line)) return;
      if (form.tradeType) clearPrice(line);
      line.productId = "";
    }
    markDirty();
    void searchMasterOptions(type, keywordValue, selectorId);
  }

  async function searchMasterOptions(type: string, keywordValue: string, selectorId: string) {
    if (!canEdit.value) return;
    const requestSeq = selectorRequestSeq + 1;
    selectorRequestSeq = requestSeq;
    activeSelector.value = selectorId;
    selectorOptions.value = [];
    selectorMessage.value = "正在查询可选资料…";
    selectorCursorIndex.value = 0;
    const configuredOptions = masterOptionsForType(type);
    if (configuredOptions !== undefined) {
      selectorMessage.value = "";
      const keyword = keywordValue.trim().toLowerCase();
      selectorOptions.value = configuredOptions.filter((option) => !keyword
        || `${option.code} ${option.name}`.toLowerCase().includes(keyword));
      selectorCursorIndex.value = selectorOptions.value.length > 0 ? 0 : -1;
      return;
    }
    const listKey = masterSelectorListKey(type);
    if (!listKey) {
      selectorMessage.value = "该资料选择器不可用。";
      selectorCursorIndex.value = -1;
      return;
    }
    const query = {
      keyword: keywordValue,
      page: 1,
      pageSize: 20
    };
    const isCurrent = captureStockCountRequest("create", false);
    const accountAtSearch=session.accountSetId.value;
    const result = await masterSearch(form, signal=>type==="product" ? fetchProductCandidates(query,productSelection,signal)
      : fetchMasterCandidates(masterSelectorListKey(type),query,signal));
    if(accountAtSearch!==session.accountSetId.value) return;
  if (!result) return;
    if (!isCurrent() || !canEdit.value) return;
    if (requestSeq !== selectorRequestSeq || activeSelector.value !== selectorId) {
      return;
    }
    selectorOptions.value = result.ok && result.data
      ? result.data.rows.map(masterRowToOption)
      : [];
    selectorMessage.value = result.ok && result.data
      ? candidateLimitMessage(result.data.total, selectorOptions.value.length) || (result.data.total ? "" : "没有符合条件的已审核启用资料。")
      : result.message || "资料查询失败，请重试。";
    selectorCursorIndex.value = selectorOptions.value.length > 0 ? 0 : -1;
  }

  async function openMasterSelectorDialog(type: string, selectorId: string, keywordValue: string) {
    if (!canEdit.value) return;
    if (type === "product") {
      const line = form.lines[lineIndexFromSelector(selectorId)];
      if (!line || config.sourceLockedLines || isFixedStockCountSource.value || sourceLocked(line)) return;
    }
    activeSelector.value = "";
    masterSelectorDialogOpen.value = true;
    masterSelectorDialogType.value = type;
    masterSelectorDialogSelectorId.value = selectorId;
    masterSelectorDialogKeyword.value = type === "warehouse" ? "" : keywordValue;
  }

  function closeMasterSelectorDialog() {
    masterSelectorDialogOpen.value = false;
  }

  function selectMasterSelectorDialogRow(option: MasterOption) {
    if (!canEdit.value) return;
    const selectorId = masterSelectorDialogSelectorId.value;
    if (!selectorId) {
      return;
    }
    if (selectorId.endsWith("-party")) {
      selectPartyOption(option, selectorId);
    } else if (selectorId.endsWith("-product")) {
      selectLineProduct(option, lineIndexFromSelector(selectorId), selectorId);
    } else if (selectorId.endsWith("-target-warehouse")) {
      selectTargetWarehouseOption(option, lineIndexFromSelector(selectorId), selectorId);
    } else if (selectorId.endsWith("-warehouse")) {
      selectWarehouseOption(option, lineIndexFromSelector(selectorId), selectorId);
    }
    closeMasterSelectorDialog();
  }

  function handleSelectorKeydown(event: KeyboardEvent, selectorId: string) {
    if (event.isComposing || event.keyCode===229 || !canEdit.value) return;
    if (event.key === "Escape") {
      activeSelector.value = "";
      return;
    }
    if (activeSelector.value !== selectorId || selectorOptions.value.length === 0) {
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      selectorCursorIndex.value = Math.min(selectorCursorIndex.value + 1, selectorOptions.value.length - 1);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      selectorCursorIndex.value = Math.max(selectorCursorIndex.value - 1, 0);
      return;
    }
    if (event.key === "Enter" || (event.key === "Tab" && !event.shiftKey)) {
      event.preventDefault();
      chooseSelectorOption(selectorId);
    }
  }

  function chooseSelectorOption(selectorId: string) {
    if (!canEdit.value) return;
    const option = selectorOptions.value[selectorCursorIndex.value] ?? selectorOptions.value[0];
    if (!option) {
      return;
    }
    if (selectorId.endsWith("-party")) {
      selectPartyOption(option, selectorId);
    } else if (selectorId.endsWith("-product")) {
      selectLineProduct(option, lineIndexFromSelector(selectorId), selectorId);
    } else if (selectorId.endsWith("-target-warehouse")) {
      selectTargetWarehouseOption(option, lineIndexFromSelector(selectorId), selectorId);
    } else if (selectorId.endsWith("-warehouse")) {
      selectWarehouseOption(option, lineIndexFromSelector(selectorId), selectorId);
    }
  }

  function selectPartyOption(option: MasterOption, selectorId = selectorIdForParty(config.testPrefix)) {
    if (!canEdit.value) return;
    const selectedOption = config.partyKind === "organization"
      ? config.partyOptions?.()[0] ?? option
      : option;
    const defaultCurrency = selectedOption.defaultCurrencyCode ?? "CNY";
    if (config.saveType === "salesOut") {
      if (form.confirmedCustomerCode !== selectedOption.code) {
        form.lines = [];
        form.sourceOrderNo = "";
        form.partyId = undefined;
      }
      syncNoticeCustomer(selectedOption.code);
    }
    const prefill = form.tradeType && !form.billNo && !form.sourceOrderNo && !form.lines.some(sourceLocked);
    if (prefill && defaultCurrency !== form.currency && !confirmCurrency(form)) return;
    if (form.tradeType && (form.partyId!==selectedOption.id || form.partyCode!==selectedOption.code))
      form.lines.forEach(line=>sourceLocked(line) ? clearPartner(line) : clearPrice(line,line.priceSource==="MANUAL"));
    form.partyCode = selectedOption.code;
    form.partyName = selectedOption.name;
    activeSelector.value = "";
    markDirty();
    if (form.tradeType) {
      form.partyId = selectedOption.id;
      if (prefill) changeCurrency(form, defaultCurrency);
      form.lines.forEach(line => void lookup(form,line));
    }
    focusNextAfterSelector(selectorId);
  }

  function masterOptionsForType(type: string): MasterOption[] | undefined {
    if (type !== config.partyKind || !config.partyOptions) {
      return undefined;
    }
    return config.partyOptions().map((option) => ({ ...option }));
  }

  function applyConfiguredParty() {
    if (config.partyKind !== "organization") {
      return;
    }
    const option = config.partyOptions?.()[0];
    form.partyCode = option?.code ?? config.defaultPartyCode;
    form.partyName = option?.name ?? "";
  }

  function selectWarehouseOption(option: MasterOption, lineIndex = 0, selectorId = selectorIdForLine(lineIndex, "warehouse", config.testPrefix)) {
    if (!canEdit.value) return;
    if (isFixedStockCountSource.value) return;
    const line = form.lines[lineIndex];
    if (!line) {
      return;
    }
    line.warehouseCode = option.code;
    activeSelector.value = "";
    markDirty();
    focusNextAfterSelector(selectorId);
  }

  function selectTargetWarehouseOption(option: MasterOption, lineIndex = 0, selectorId = selectorIdForLine(lineIndex, "target-warehouse", config.testPrefix)) {
    if (!canEdit.value) return;
    if (isFixedStockCountSource.value) return;
    const line = form.lines[lineIndex];
    if (!line) {
      return;
    }
    line.targetWarehouseCode = option.code;
    activeSelector.value = "";
    markDirty();
    focusNextAfterSelector(selectorId);
  }

  function selectLineProduct(option: MasterOption, lineIndex = 0, selectorId = selectorIdForLine(lineIndex, "product", config.testPrefix)) {
    if (!canEdit.value) return;
    if (isFixedStockCountSource.value) return;
    const line = form.lines[lineIndex];
    if (!line || config.sourceLockedLines || sourceLocked(line)) return;
    line.productCode = option.code;
    line.productId = option.id;
    line.productName = option.name;
    line.spec = option.spec ?? "";
    line.unit = option.unit ?? "";
    line.netWeight = option.netWeight ?? "";
    line.grossWeight = option.grossWeight ?? "";
    activeSelector.value = "";
    markDirty();
    void lookup(form,line);
    focusNextAfterSelector(selectorId);
  }

  function cancelZeroEntrySave() {
    pendingZeroEntrySave.value = null;
    message.value = "已取消保存，请检查零数量/零单价分录。";
  }

  async function confirmZeroEntrySave() {
    if (!canEdit.value) return;
    const pending = pendingZeroEntrySave.value;
    if (!pending) {
      return;
    }
    pending.warnings.forEach((warning) => {
      const line = form.lines[warning.lineNo - 1];
      if (line) {
        const reasonText = `零值原因：${warning.reason}（${warning.reasons.join("、")}）`;
        line.lineRemark = mergeLineRemark(line.lineRemark, reasonText);
      }
    });
    pendingZeroEntrySave.value = null;
    if (await save(true)) pending.afterSave?.();
  }

  function selectEntryPasteCandidate(lineIndex: number, code: string) {
    if (!canEdit.value) return;
    const pending = pendingEntryPaste.value;
    if (!pending) {
      return;
    }
    const conflict = pending.conflicts.find((item) => item.lineIndex === lineIndex);
    const candidate = conflict?.candidates.find((item) => item.code === code);
    const line = pending.lines[lineIndex];
    if (!conflict || !candidate || !line) {
      return;
    }
    conflict.selectedCode = code;
    conflict.activeIndex = Math.max(0, conflict.candidates.findIndex((item) => item.code === code));
    line.productCode = candidate.code;
    line.productId = candidate.id;
    line.productName = candidate.name;
    line.spec = candidate.spec ?? "";
  }

  function isEntryPasteCandidateActive(conflict: EntryPasteConflict, candidateIndex: number) {
    return (conflict.activeIndex ?? 0) === candidateIndex;
  }

  function handleEntryPasteConflictKeydown(event: KeyboardEvent) {
    if (!canEdit.value) return;
    if (!pendingEntryPaste.value) {
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      cancelPendingEntryPaste();
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      moveEntryPasteCandidate(event.key === "ArrowDown" ? 1 : -1);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      chooseActiveEntryPasteCandidate();
    }
  }

  function cancelPendingEntryPaste() {
    pendingEntryPaste.value = null;
    message.value = "已取消本次粘贴。";
  }

  function confirmPendingEntryPaste() {
    if (!canEdit.value) return;
    const pending = pendingEntryPaste.value;
    if (!pending || !entryPasteConflictsResolved.value) {
      return;
    }
    const targets = pending.resolveTargets(form.lines, pending.lines.length);
    if (!targets.ok) {
      pendingEntryPaste.value = null;
      message.value = targets.message;
      return;
    }
    applyPastedEntryLines(targets.indexes, pending.lines);
    pendingEntryPaste.value = null;
  }

  function clearPendingDocumentActions() {
    pendingDeleteDocument.value = false;
    pendingRiskyDocumentAction.value = null;
    pendingZeroEntrySave.value = null;
    downstreamTrace.value = null;
    cancelLifecycleAction();
  }

  function invalidateLineTargets() {
    form.lines.forEach(invalidate);
    draggingLineIndex.value = null;
    activeSelector.value = "";
    selectorOptions.value = [];
    selectorCursorIndex.value = 0;
    masterSelectorDialogOpen.value = false;
    pendingEntryPaste.value = null;
    selectorRequestSeq += 1;
    entryPasteRequestSeq += 1;
  }

  function moveEntryPasteCandidate(delta: number) {
    if (!canEdit.value) return;
    const conflict = activeEntryPasteConflict();
    if (!conflict || conflict.candidates.length === 0) {
      return;
    }
    const maxIndex = conflict.candidates.length - 1;
    const currentIndex = Math.min(Math.max(conflict.activeIndex ?? 0, 0), maxIndex);
    conflict.activeIndex = Math.min(Math.max(currentIndex + delta, 0), maxIndex);
  }

  function chooseActiveEntryPasteCandidate() {
    if (!canEdit.value) return;
    const conflict = activeEntryPasteConflict();
    if (!conflict || conflict.candidates.length === 0) {
      return;
    }
    const candidate = conflict.candidates[Math.min(Math.max(conflict.activeIndex ?? 0, 0), conflict.candidates.length - 1)];
    if (candidate) {
      selectEntryPasteCandidate(conflict.lineIndex, candidate.code);
    }
    if (entryPasteConflictsResolved.value) {
      confirmPendingEntryPaste();
    }
  }

  function activeEntryPasteConflict() {
    const pending = pendingEntryPaste.value;
    if (!pending) {
      return undefined;
    }
    return pending.conflicts.find((conflict) => !conflict.selectedCode) ?? pending.conflicts[0];
  }

  function handleLineCellKeydown(event: KeyboardEvent, lineIndex: number, cell: "product" | "warehouse" | "target-warehouse" | "qty" | "price", selectorId = "") {
    const selectorWasOpen = Boolean(selectorId && activeSelector.value === selectorId && selectorOptions.value.length > 0);
    if (selectorId) {
      handleSelectorKeydown(event, selectorId);
    }
    if (!canEdit.value || selectorWasOpen || event.defaultPrevented) {
      return;
    }
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      insertLineAfter(lineIndex);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      if (cell === "qty") {
        void focusLineCell(lineIndex, "price", config.testPrefix);
      } else if (cell === "price") {
        insertLineAfter(lineIndex);
      } else {
        void focusLineCell(Math.min(lineIndex + 1, form.lines.length - 1), cell, config.testPrefix);
      }
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      void focusLineCell(Math.min(lineIndex + 1, form.lines.length - 1), cell, config.testPrefix);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      void focusLineCell(Math.max(lineIndex - 1, 0), cell, config.testPrefix);
    }
  }

  function lineProductTestId(index: number) {
    return index === 0 ? `${config.testPrefix}-line-product` : `${config.testPrefix}-line-product-${index + 1}`;
  }

  function lineWarehouseTestId(index: number) {
    return index === 0 ? `${config.testPrefix}-line-warehouse` : `${config.testPrefix}-line-warehouse-${index + 1}`;
  }

  function lineTargetWarehouseTestId(index: number) {
    return index === 0 ? `${config.testPrefix}-line-target-warehouse` : `${config.testPrefix}-line-target-warehouse-${index + 1}`;
  }

  function lineQtyTestId(index: number) {
    return index === 0 ? `${config.testPrefix}-line-qty` : `${config.testPrefix}-line-qty-${index + 1}`;
  }

  function linePriceTestId(index: number) {
    return index === 0 ? `${config.testPrefix}-line-price` : `${config.testPrefix}-line-price-${index + 1}`;
  }

  function zeroReasonTestId(lineNo: number) {
    return lineNo === 1 ? "entry-zero-reason" : `entry-zero-reason-${lineNo}`;
  }

  function downstreamDocTestId(index: number) {
    return index === 0 ? "downstream-doc-open" : `downstream-doc-open-${index + 1}`;
  }

  function entryPasteCandidateTestId(lineIndex: number, code: string) {
    return `entry-paste-candidate-${lineIndex + 1}-${code}`;
  }

  function defaultLifecycleReason(action: LifecycleDocumentAction, lineNo?: number) {
    const target = lineNo == null ? "整单" : `第 ${lineNo} 行`;
    const labels: Record<LifecycleDocumentAction, string> = {
      close: "业务结束，剩余不再执行",
      unclose: "恢复继续执行",
      freeze: "临时暂停执行",
      unfreeze: "恢复执行",
      void: "录入错误，撤销无效业务事实"
    };
    return `${target}${labels[action]}`;
  }

  function lifecycleSuccessMessage(action: LifecycleDocumentAction, lineNo: number | null) {
    const target = lineNo == null ? "单据" : `第 ${lineNo} 行`;
    const labels: Record<LifecycleDocumentAction, string> = {
      close: "关闭成功",
      unclose: "反关闭成功",
      freeze: "冻结成功",
      unfreeze: "解冻成功",
      void: "作废成功"
    };
    return `${target}${labels[action]}`;
  }

  function applyLifecycleLocal(action: LifecycleDocumentAction, lineNo: number | null) {
    if (action === "void") {
      form.status = "VOIDED";
      return;
    }
    if (lineNo != null) {
      const line = form.lines.find((item, index) => Number(item.lineNo ?? index + 1) === lineNo);
      if (line) {
        if (action === "close" || action === "unclose") {
          line.lineCloseStatus = action === "close" ? "CLOSED" : "OPEN";
          form.closeStatus = form.lines.every((item) => item.lineCloseStatus === "CLOSED") ? "CLOSED" : "OPEN";
          form.closeMode = form.closeStatus === "CLOSED" && config.documentType === "salesOrder" ? null : form.closeMode;
        }
        if (action === "freeze" || action === "unfreeze") {
          line.lineFrozenStatus = action === "freeze" ? "FROZEN" : "NORMAL";
        }
      }
      return;
    }
    if (action === "close" || action === "unclose") {
      form.closeStatus = action === "close" ? "CLOSED" : "OPEN";
      form.closeMode = action === "close" && config.documentType === "salesOrder" ? "MANUAL" : null;
      if (config.documentType !== "salesOrder") {
        form.lines.forEach((line) => { line.lineCloseStatus = form.closeStatus; });
      }
    }
    if (action === "freeze" || action === "unfreeze") {
      form.frozenStatus = action === "freeze" ? "FROZEN" : "NORMAL";
      form.lines.forEach((line) => { line.lineFrozenStatus = form.frozenStatus; });
    }
  }

  return {
    form,
    lifecycleActionAllowed,
    packingAttempts,
    async submitPacking(send: () => Promise<LifecycleResult>): Promise<boolean> {
      if (config.saveType !== "deliveryNotice" || !canClose.value || hasUnsavedChanges.value) return false;
      const current = captureStockCountRequest("audit");
      let accepted = false;
      await receipt.runLifecycle(async () => {
        const result = await trackLifecycle(send());
        if (!current()) return;
        accepted = result.ok;
        if (accepted) await refreshSalesOrder("打包回报成功");
        else message.value = mutationError(result);
      });
      return accepted;
    },
    stockCountBusy: computed(() => stockCountBusy.value || receipt.blocked),
    stockCountContextRevision,
    message, versionConflict, snapshotInfo,
    batchWarehouseCode,
    batchPlanDeliveryDate,
    activeSelector,
    selectorOptions,
    selectorCursorIndex,
    masterSelectorDialogOpen,
    masterSelectorDialogType,
    masterSelectorDialogTitle,
    masterSelectorDialogLabel,
    masterSelectorDialogKeyword,
    masterSelectorDialogOptions,
    draggingLineIndex,
    highlightedSourceBillNo,
    highlightedSourceLineNo,
    downstreamTrace,
    pendingEntryPaste,
    pendingZeroEntrySave,
    pendingRiskyDocumentAction,
    pendingLifecycleAction,
    pendingLifecycleLineNo,
    pendingDeleteDocument,
    lifecycleReason,
    voidUsername,
    voidPassword,
    zeroReasonOptions,
    isDraft,
    canRead,
    canCreate,
    canEdit,
    canSave,
    canAudit,
    canReverse,
    canRedReverse,
    canVoid,
    canClose,
    canUnclose,
    canFreeze,
    canUnfreeze,
    showCloseFreezeActions,
    showDelete,
    canDelete,
    canOutput,
    canTraceSourceOrder,
    showSourceLineColumn,
    showExecutionColumns,
    showTargetWarehouseColumn,
    showSupplierMaterialCodeColumn,
    showTaxColumns,
    showPlanDeliveryDateColumn,
    showStockColumns: computed(() => Boolean(config.showStockColumns)),
    stockColumnMode: config.stockColumnMode ?? "all",
    showProductInfoSection: config.showProductInfoSection ?? false,
    executionQtyLabel: config.executionQtyLabel ?? "已执行",
    remainingQtyLabel: config.remainingQtyLabel ?? "剩余",
    qtyLabel: config.qtyLabel ?? "数量",
    stockAvailableLabel: config.stockAvailableLabel ?? "可用库存",
    showExecutedQtyColumn: config.showExecutedQtyColumn ?? true,
    showPriceAmountColumns: config.showPriceAmountColumns ?? true,
    sourceLockedLines: computed(() => Boolean(config.sourceLockedLines)),
    entryTableColspan,
    entryTotalColspan,
    totalAmount,
    statusLabel,
    redReverseBillNo,
    riskyActionTitle,
    riskyActionSummary,
    riskyActionImpact,
    riskyActionVerb,
    entryPasteConflictsResolved,
    knownProductOptions: [] as MasterOption[],
    productSelection,
    selectorMessage,
    startNew,
    retryDraft: receipt.retry,
    writing: receipt.writing,
    runLifecycle: receipt.runLifecycle,
    invalidateDocumentRequest: () => { clearConflict(); invalidateStockCountContext(); },
    acceptDirectDispatch,
    loadByBillNo,
    refreshStock,
    applyDetail,
    applyPushDownDraft,
    applyInboundPushDownDraft,
    save,
    audit,
    openRiskyAction,
    cancelRiskyAction,
    confirmRiskyAction,
    deleteCurrent,
    cancelDeleteDocument,
    confirmDeleteDocument,
    openLifecycleAction,
    cancelLifecycleAction,
    confirmLifecycleAction,
    exportCurrent,
    printCurrent,
    openRedReverseBill,
    openRedSourceBill,
    traceSourceOrder,
    openDownstreamTrace,
    openDownstreamDocument,
    markDirty,
    invalidateEntryPaste: invalidateEntryPasteForEdit,
    markDirtyPreservingPaste,
    invalidateSalesLinePrice,
    addLine,
    insertLineAfter,
    removeLine,
    handleLineDragStart,
    handleLineDragOver,
    handleLineDrop,
    applyBatchWarehouse,
    applyBatchPlanDeliveryDate,
    handleEntryPaste,
    handleMasterInput,
    searchMasterOptions,
    handleSelectorKeydown,
    openMasterSelectorDialog,
    closeMasterSelectorDialog,
    selectMasterSelectorDialogRow,
    selectPartyOption,
    selectWarehouseOption,
    selectTargetWarehouseOption,
    selectLineProduct,
    cancelZeroEntrySave,
    confirmZeroEntrySave,
    selectEntryPasteCandidate,
    isEntryPasteCandidateActive,
    handleEntryPasteConflictKeydown,
    cancelPendingEntryPaste,
    confirmPendingEntryPaste,
    handleLineCellKeydown,
    formatQty,
    formatAmount,
    backendStatusLabel,
    downstreamTypeLabel,
    downstreamReverseImpact,
    downstreamRedReverseImpact,
    zeroReasonTestId,
    downstreamDocTestId,
    entryPasteCandidateTestId
  };

  function defaultLine(warehouseCode = "CK-001"): OrderLineForm {
      return {
        productCode: "",
        productId: "",
        unit: "",
        netWeight: "",
        grossWeight: "",
        warehouseCode,
      targetWarehouseCode: config.showTargetWarehouseColumn ? config.defaultTargetWarehouseCode ?? "CK-002" : undefined,
      qty: 0,
      unitPrice: form.tradeType ? null : 0,
      taxRate: 13,
      lineRemark: "",
      customerMaterialCode: "",
      supplierMaterialCode: "",
      customerPoNo: "",
      customerOrderNo: "",
      planDeliveryDate: defaultPlanDeliveryDateForDocument()
    };
  }

  function blankLine(): OrderLineForm {
    return {
      productCode: "",
      productId: "",
      unit: "",
      netWeight: "",
      grossWeight: "",
      warehouseCode: "",
      targetWarehouseCode: config.showTargetWarehouseColumn ? "" : undefined,
      qty: 0,
      unitPrice: form.tradeType ? null : 0,
      taxRate: 13,
      lineRemark: "",
      customerMaterialCode: "",
      supplierMaterialCode: "",
      customerPoNo: "",
      customerOrderNo: "",
      planDeliveryDate: defaultPlanDeliveryDateForDocument(),
      ...(config.newLineDefaults?.(form) ?? {}),
      lineNo: undefined
    };
  }

  function defaultPlanDeliveryDateForDocument() {
    return supportsPlanDeliveryDate(config.documentType) ? defaultPlanDeliveryDate() : "";
  }

  function snapshotState(): DocumentModuleSnapshot {
    return {
      snapshotInfo: snapshotInfo.value,
      conflict: versionConflict.value,
      purchaseRetry: purchaseRetry?.pending ? { pending: { ...purchaseRetry.pending } } : undefined,
      form: plainClone(form),
      hasPersistedDraft: hasPersistedDraft.value,
      dirty: hasUnsavedChanges.value,
      message: message.value,
      batchWarehouseCode: batchWarehouseCode.value,
      batchPlanDeliveryDate: batchPlanDeliveryDate.value,
      highlightedSourceBillNo: highlightedSourceBillNo.value,
      highlightedSourceLineNo: highlightedSourceLineNo.value
    };
  }

  function restoreSnapshot(snapshot: DocumentModuleSnapshot) {
    if (!canRead.value) return;
    invalidateStockCountContext();
    invalidateLineTargets();
    clearPendingDocumentActions();
    if (config.documentType === "stockCount") {
      const { lines, ...header } = snapshot.form;
      // Restore identity first so synchronous context invalidation cannot cancel restored pending lookups.
      Object.assign(form, header);
      form.lines = lines.map((line) => ({ ...line }));
    } else {
      Object.assign(form, {
        ...snapshot.form,
        lines: snapshot.form.lines.map((line) => ({ ...line }))
      });
    }
    if (purchase) {
      const pending = snapshot.purchaseRetry?.pending;
      purchaseRetry = canCreate.value && pending ? { pending: { ...pending } } : {};
    }
    if (makerDepartment && !form.billNo) form.department = draftDepartment();
    hasPersistedDraft.value = snapshot.hasPersistedDraft ?? Boolean(snapshot.form.billNo?.trim());
    if (snapshot.dirty) markDocumentDirty(); else clearDocumentDirty();
    message.value = snapshot.message;
    snapshotInfo.value = snapshot.snapshotInfo;
    versionConflict.value = snapshot.conflict;
    receipt.needsDetail.value = false;
    resumeSalesOrder();
    batchWarehouseCode.value = snapshot.batchWarehouseCode;
    batchPlanDeliveryDate.value = snapshot.batchPlanDeliveryDate;
    highlightedSourceBillNo.value = snapshot.highlightedSourceBillNo;
    highlightedSourceLineNo.value = snapshot.highlightedSourceLineNo;
  }

  function salesBinding(line: DocumentDetail["lines"][number] | OrderLineForm) {
    if (config.saveType === "deliveryNotice") return {
      sourceOrderId: line.sourceOrderId, sourceOrderLineId: line.sourceOrderLineId
    };
    if (config.saveType === "salesOut") return {
      sourceDeliveryNoticeNo: line.sourceDeliveryNoticeNo, sourceDeliveryLineNo: normalizedOptionalInt(line.sourceDeliveryLineNo),
      sourceNoticeId: line.sourceNoticeId, sourceNoticeLineId: line.sourceNoticeLineId,
      urgentDirectShip: line.urgentDirectShip === true, shortResolution: line.shortResolution ?? undefined
    };
    return {};
  }

  function prepareEntryLinesForSave(lines: OrderLineForm[]): { ok: true } & PreparedEntryLines | { ok: false; message: string } {
    const nonBlankLines = lines
      .map((line, index) => ({ line, index }))
      .filter(({ line }) => !isBlankEntryLine(line));
    const sourceLabel = config.documentType === "salesOut" ? "发货通知单" : config.documentType === "materialReturn" ? "领料来源" : "销售出库源单";
    if (nonBlankLines.length === 0) {
      return { ok: false, message: config.sourceLockedLines ? `请先选择至少一行${sourceLabel}。` : "至少保留一行有效分录。" };
    }
    if (config.sourceLockedLines) {
      const missingSource = nonBlankLines.find(({ line }) => !String(line.sourceOrderNo ?? "").trim() || !normalizedOptionalInt(line.sourceLineNo));
      if (missingSource) {
        return { ok: false, message: `第 ${missingSource.index + 1} 行必须来自${sourceLabel}。` };
      }
      const invalidQty = nonBlankLines.find(({ line }) => !Number.isFinite(Number(line.qty)) || Number(line.qty) <= 0);
      if (invalidQty) {
        return { ok: false, message: `第 ${invalidQty.index + 1} 行${config.qtyLabel || "退货数量"}必须大于 0。` };
      }
    }
    const missingProduct = nonBlankLines.find(({ line }) => !entryLineProductCode(line));
    if (missingProduct) {
      return { ok: false, message: `第 ${missingProduct.index + 1} 行物料编码不能为空。` };
    }
    const missingTargetWarehouse = config.showTargetWarehouseColumn
      ? nonBlankLines.find(({ line }) => !String(line.targetWarehouseCode ?? "").trim())
      : undefined;
    if (missingTargetWarehouse) {
      return { ok: false, message: `第 ${missingTargetWarehouse.index + 1} 行目标仓库不能为空。` };
    }
    if (config.saveType === "productIn") {
      if (nonBlankLines.some(({line}) => !validWeldOutput(String(line.qty), line.scrapQty || "0", line.scrapReason ?? "")))
        return {ok:false, message:"良品数和报废数须为非负数，最多14位整数、4位小数，合计须为正。仅报废时填写报废原因。"};
    } else if (manufacturing && nonBlankLines.some(({line}) => !validProductionQty(String(line.qty)))) {
      return {ok:false, message:"数量须为正数，整数最多14位、小数最多4位。"};
    }
    if (/^(stock|otherStock)/.test(config.documentType)) {
      const invalid = nonBlankLines.find(({line}) => !validBatchQuantity(String(line.qty), config.documentType));
      if (invalid) return {ok:false, message:"第 "+(invalid.index+1)+" 行数量最多14位整数、4位小数。"};
    }
    const formLines = nonBlankLines.map(({ line }) => line);
    return {
      ok: true,
      formLines,
      documentLines: formLines.map((line) => ({
        ...(config.saveType === "productIn" ? { scrapQty: line.scrapQty || "0", scrapReason: line.scrapReason?.trim() } : {}),
        ...(config.saveType === "materialIssue" ? { heatLotNo: line.heatLotNo } : {}),
        ...(usesStockCountProtocol ? { lineId: line.lineId, candidate: line.stockCountCandidate } : {}),
        lineNo: line.lineNo,
        productCode: line.productCode,
        productId: line.productId,
        unit: line.unit,
        netWeight: line.netWeight,
        grossWeight: line.grossWeight,
        warehouseCode: line.warehouseCode,
        targetWarehouseCode: config.showTargetWarehouseColumn ? entryLineTargetWarehouseCode(line) : undefined,
        materialLineId: line.materialLineId,
        sourceIssueLineId: line.sourceIssueLineId,
        sourceLineId: line.sourceLineId,
        sourceDocNo: line.sourceDocNo,
        sourceOutNo: line.sourceOutNo,
        sourceLineNo: line.sourceLineNo,
        sourceRequisitionLineId: line.sourceRequisitionLineId,
        sourceVersion: line.sourceVersion,
        ...(config.saveType === "salesOut" || config.saveType === "deliveryNotice" ? salesBinding(line) : {}),
        sourceOrderNo: line.sourceOrderNo,
        customerMaterialCode: String(line.customerMaterialCode ?? "").trim(),
        supplierMaterialCode: String(line.supplierMaterialCode ?? "").trim(),
        ...(config.saveType === "salesOrder" ? { customerPoNo: line.customerPoNo?.trim() ?? "" } : {}),
        customerOrderNo: String(line.customerOrderNo ?? "").trim(),
        qty: String(line.qty ?? "").trim(),
        ...(form.tradeType ? pricePayload(line) : {unitPrice:stockDecimalText ? String(line.unitPrice ?? 0) : line.unitPrice ?? 0,taxRate:line.taxRate??13}),
        lineRemark: String(line.lineRemark ?? "").trim(),
        planDeliveryDate: supportsPlanDeliveryDate(config.documentType) ? String(line.planDeliveryDate ?? "").trim() || undefined : undefined
      })),
      removedBlankCount: lines.length - formLines.length
    };
  }
}

async function scrollHighlightedSourceLineIntoView(sourceLineNo: number) {
  await nextTick();
  const target = document.querySelector<HTMLElement>(`.entry-table tr[data-line-no="${sourceLineNo}"]`);
  target?.scrollIntoView({ block: "center", behavior: "smooth" });
}

function todayText() {
  return formatDateText(new Date());
}

function defaultPlanDeliveryDate() {
  return todayText();
}

function formatDateText(date: Date) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0")
  ].join("-");
}

function defaultSalesQuoteValidUntil() {
  const date = new Date();
  date.setDate(date.getDate() + 30);
  return formatDateText(date);
}

function supportsPlanDeliveryDate(documentType: string) {
  return documentType === "salesOrder" || documentType === "salesOut" || documentType === "deliveryNotice" || documentType === "purchaseOrder";
}

function normalizedQty(value: number | string | undefined) {
  const qty = Number(value ?? 0);
  return Number.isFinite(qty) ? qty : 0;
}

function normalizedOptionalInt(value: number | string | undefined) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
}

function normalizeDocumentVersion(value: unknown) {
  const normalized = String(value ?? "").trim();
  return /^(0|[1-9]\d*)$/.test(normalized) ? normalized : undefined;
}


function normalizeDownstreamDocs(docs: DownstreamDocumentRef[] | undefined) {
  if (!Array.isArray(docs)) {
    return [];
  }
  return docs
    .map((doc) => ({
      billNo: String(doc.billNo ?? ""),
      type: doc.type,
      typeLabel: doc.typeLabel ? String(doc.typeLabel) : undefined,
      status: doc.status ? String(doc.status) : undefined,
      billDate: doc.billDate ? String(doc.billDate) : undefined,
      sourceLineNo: doc.sourceLineNo,
      downstreamLineNo: doc.downstreamLineNo,
      qty: doc.qty,
      amount: doc.amount,
      riskLevel: doc.riskLevel ? String(doc.riskLevel) : undefined,
      reverseImpact: doc.reverseImpact ? String(doc.reverseImpact) : undefined,
      redReverseImpact: doc.redReverseImpact ? String(doc.redReverseImpact) : undefined
    }))
    .filter((doc) => doc.billNo && doc.type);
}

function documentLineExecutedQty(line: { shippedQty?: number | string; receivedQty?: number | string; systemQty?: number | string }) {
  if (line.systemQty !== undefined) {
    return normalizedQty(line.systemQty);
  }
  if (line.shippedQty !== undefined) {
    return line.shippedQty;
  }
  if (line.receivedQty !== undefined) {
    return normalizedQty(line.receivedQty);
  }
  return undefined;
}

function documentLineRemainingQty(line: { remainingQty?: number | string; diffQty?: number | string }) {
  if (line.diffQty !== undefined) {
    return normalizedQty(line.diffQty);
  }
  return line.remainingQty;
}

function documentLineAvailableNoticeQty(line: { availableNoticeQty?: number | string }) {
  return line.availableNoticeQty;
}

function lineLineNo(line: OrderLineForm, index: number) {
  return line.lineNo ?? index + 1;
}

function formatQty(value: number | string | undefined) {
  const qty = Number(value ?? 0);
  if (!Number.isFinite(qty)) {
    return "0";
  }
  return Number.isInteger(qty) ? String(qty) : qty.toFixed(2);
}

function formatAmount(value: number | string | undefined) {
  const amount = Number(value ?? 0);
  return Number.isFinite(amount) ? amount.toFixed(2) : "0.00";
}

function backendStatusLabel(status: string | undefined) {
  const labels: Record<string, string> = {
    DRAFT: "草稿",
    AUDITED: "已审核",
    REVERSED: "已反审核",
    VOID: "已作废",
    VOIDED: "已作废",
    RED_REVERSED: "已红冲"
  };
  return labels[status ?? ""] ?? status ?? "-";
}

function downstreamTypeLabel(type: OpenableDocumentType) {
  const labels: Record<OpenableDocumentType, string> = {
    salesQuote: "销售报价单",
    salesOrder: "销售订单",
    deliveryNotice: "发货通知单",
    salesOut: "销售出库单",
    salesReturn: "销售退货单",
    purchaseOrder: "采购订单",
    purchaseIn: "采购入库单",
    purchaseReturn: "采购退货单",
    materialIssue: "生产领料单",
    materialReturn: "生产退料单",
    productIn: "产品入库单",
    otherStockIn: "其他入库单",
    otherStockOut: "其他出库单",
    stockTransfer: "调拨单",
    stockCount: "盘点单",
    stockCountGain: "盘盈单",
    stockCountLoss: "盘亏单"
  };
  return labels[type];
}

function downstreamReverseImpact(doc: DownstreamDocumentRef) {
  const qty = formatQty(doc.qty);
  if (doc.type === "purchaseIn") {
    return `反审核将冲销采购入库库存流水，并回退源采购订单已入库数量 ${qty}。`;
  }
  return `反审核将冲销销售出库库存流水，并回退源销售订单已出库数量 ${qty}。`;
}

function downstreamRedReverseImpact(doc: DownstreamDocumentRef) {
  const qty = formatQty(doc.qty);
	  if (doc.type === "purchaseIn") {
	    return `红冲将生成负数采购入库草稿；审核红字单后回退源采购订单已入库数量 ${qty}。`;
	  }
	  return `红冲将生成负数销售出库草稿；审核红字单后回退源销售订单已出库数量 ${qty}。`;
	}

function isBlankEntryLine(line: OrderLineForm) {
  return !entryLineProductCode(line)
    && !/[1-9]/.test(line.scrapQty ?? "") && !line.scrapReason?.trim()
    && !String(line.productName ?? "").trim()
    && !String(line.spec ?? "").trim()
    && !line.customerPoNo?.trim()
    && !String(line.lineRemark ?? "").trim()
    && normalizedQty(line.qty) === 0
    && normalizedQty(line.unitPrice ?? 0) === 0;
}

function entryLineProductCode(line: OrderLineForm) {
  return String(line.productCode ?? "").trim();
}

function entryLineWarehouseCode(line: OrderLineForm) {
  return String(line.warehouseCode ?? "").trim() || "CK-001";
}

function entryLineTargetWarehouseCode(line: OrderLineForm) {
  return String(line.targetWarehouseCode ?? "").trim() || "CK-002";
}

function zeroEntryWarnings(lines: OrderLineForm[], allowZeroQty = false): ZeroEntryWarning[] {
  return lines
    .map((line, index) => {
      const qty = normalizedQty(line.qty);
      const unitPrice = normalizedQty(line.unitPrice ?? 0);
      const reasons = [
        qty === 0 && !allowZeroQty ? "数量为 0" : "",
        unitPrice === 0 ? "单价为 0" : ""
      ].filter(Boolean);
      return {
        lineNo: index + 1,
      productCode: entryLineProductCode(line),
      productId: String(line.productId ?? "").trim() || undefined,
        warehouseCode: entryLineWarehouseCode(line),
        qty,
        unitPrice,
        reasons,
        reason: zeroReasonOptions[0]
      };
    })
    .filter((warning) => warning.reasons.length > 0);
}

function saveSuccessMessage(removedBlankCount: number, confirmedZeroCount = 0) {
  const notes: string[] = [];
  if (removedBlankCount > 0) {
    notes.push(`已移除 ${removedBlankCount} 行空白分录`);
  }
  if (confirmedZeroCount > 0) {
    notes.push(`已确认 ${confirmedZeroCount} 行零值分录`);
  }
  return notes.length > 0 ? `草稿已保存，${notes.join("，")}` : "草稿已保存";
}

function mergeLineRemark(current: string | undefined, addition: string) {
  const trimmed = String(current ?? "").trim();
  if (!trimmed) {
    return addition;
  }
  if (trimmed.includes(addition)) {
    return trimmed;
  }
  return `${trimmed}；${addition}`;
}

async function focusFormField(testId: string) {
  await nextTick();
  const input = document.querySelector<HTMLInputElement>(`[data-testid="${testId}"]`);
  input?.focus();
  input?.select();
}

function lineIndexFromSelector(selectorId: string) {
  const match = selectorId.match(/-line-(\d+)-/);
  return match ? Number(match[1]) : 0;
}

function selectorIdForLine(lineIndex: number, field: "product" | "warehouse" | "target-warehouse", testPrefix = "") {
  return `${testPrefix}-line-${lineIndex}-${field}`;
}

function selectorIdForParty(testPrefix = "") {
  return `${testPrefix}-party`;
}

function masterSelectorListKey(type: string) {
  const listKeyByType: Record<string, string> = {
    customer: "customer-master-selector",
    supplier: "supplier-master-selector",
    product: "product-master-selector",
    warehouse: "warehouse-master-selector"
  };
  return listKeyByType[type] ?? "";
}

function masterSelectorLabel(type: string) {
  const labelByType: Record<string, string> = {
    customer: "客户",
    supplier: "供应商",
    product: "商品",
    warehouse: "仓库",
    organization: "调拨组织"
  };
  return labelByType[type] ?? "资料";
}

async function focusLineCell(lineIndex: number, cell: "product" | "warehouse" | "target-warehouse" | "qty" | "price", testPrefix = "") {
  await nextTick();
  const suffix = lineIndex === 0 ? "" : `-${lineIndex + 1}`;
  const field = cell === "product" ? "product" : cell === "warehouse" ? "warehouse" : cell === "target-warehouse" ? "target-warehouse" : cell;
  const input = document.querySelector<HTMLInputElement>(`[data-testid="${testPrefix}-line-${field}${suffix}"]`);
  input?.focus();
  input?.select();
}

function focusNextAfterSelector(selectorId: string) {
  if (selectorId.endsWith("-party")) {
    void focusFormField(`${selectorId.replace(/-party$/, "")}-bill-date`);
    return;
  }
  void focusAfterEntrySelector(selectorId);
}

function validWeldOutput(good: string, scrap: string, reason: string) {
  const decimal = /^\d{1,14}(?:\.\d{1,4})?$/;
  const cleaned = reason.replace(/^[\s\u001c-\u001f\u200b-\u200d]+|[\s\u001c-\u001f\u200b-\u200d]+$/gu, "");
  return cleaned.length <= 1000 && !/[\p{Cc}\p{Cf}]/u.test(cleaned) && decimal.test(good) && decimal.test(scrap) && /[1-9]/.test(good + scrap)
    && /[1-9]/.test(scrap) === Boolean(cleaned);
}

function validProductionQty(value: string) {
  return /^\d{1,14}(?:\.\d{1,4})?$/.test(value) && /[1-9]/.test(value);
}

function supplementWarning(count: number, reason = "", limit = "") {
  if (count !== 1) return "称重补料仅限一行物料，请移除其他分录。";
  const text = reason.replace(/^[\s\p{Z}\u001c-\u001f\ufeff\u200b-\u200d]+|[\s\p{Z}\u001c-\u001f\ufeff\u200b-\u200d]+$/gu, "");
  if (!text || text.length > 1000 || /[\p{Cc}\p{Cf}]/u.test(text)) return "请填写有效补料原因，最多1000字。";
  if (!/^\d{1,14}(?:\.\d{1,4})?$/.test(limit) || !/[1-9]/.test(limit)) return "核准补料上限须为正数，最多14位整数和4位小数。";
  return "";
}
