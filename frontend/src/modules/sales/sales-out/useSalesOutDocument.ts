import { rememberForm } from "../../workspace/tabState";
import { confirmCurrency, sourceError, changeCurrency, checkTrade, lookup, sourceFx, snapshot, pricePayload, clearPrice, invalidate, sourceLocked } from "../../../app/trade";
import { tradeAmounts, sumMoney } from "../../../app/tradeMath";
import { useDraftReceipt } from "../../documents/useDraftReceipt";
import { watch, computed, nextTick, onBeforeUnmount, reactive, ref } from "vue";
import {
  initialSalesOutForm,
  normalizeDocumentCurrency,
  zeroReasonOptions,
  type DownstreamTraceState,
  type EntryPasteConflict,
  type EntryPasteRefs,
  type LifecycleDocumentAction,
  type MasterOption,
  type OrderForm,
  type OrderLineForm,
  type PendingEntryPaste,
  type PendingPushLine,
  type PendingZeroEntrySave,
  type RiskyDocumentAction,
  type ZeroEntryWarning
} from "../../../app/documentModel";
import {
  documentLifecycleStatusLabel,
  lifecyclePolicyFor
} from "../../../app/documentLifecyclePolicy";
import { isStructuredEntryClipboard } from "../../../app/entryPaste";
import { candidateLimitMessage, fetchMasterCandidates, fetchProductCandidates, loadEntryPasteCandidates } from "../../../services/masterCandidateApi";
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
  voidDocumentHardened,
  type DocumentDetail,
  type DownstreamDocumentRef,
  type OpenableDocumentType
} from "../../../services/documentApi";
import {
  fetchSalesOrderDetail,
  type SelectableDeliveryNoticeLine,
  type SalesOrderDetail
} from "../../../services/salesOrderApi";

import { hasDocumentPermission, type DocumentPermissionAction } from "../../../app/documentPermissions";
import type { EntryPasteTargets } from "../../../components/entry-table/entryPasteTargets";
import { focusAfterEntrySelector } from "../../../components/entry-table/entryFocus";
import { useSessionStore } from "../../../stores/session";

interface SalesOutDocumentOptions {
  userName: () => string;
  hasPermission: (permission: string) => boolean;
  markDirty: () => void;
  clearDirty: () => void;
  requestOpenDocument: (payload: { type: OpenableDocumentType; billNo: string; sourceLineNo?: number | null }) => void;
}

export interface SalesOutPushDownDraft {
  billNo: string;
  sourceOrderNo: string;
  partyCode: string;
  partyName?: string;
  billDate: string;
  currency?: import("../../../services/partnerMaterialPriceApi").CurrencyCode;
  department: string;
  ownerName: string;
  lines: PendingPushLine[];
}

type PreparedEntryLines = {
  formLines: OrderLineForm[];
  documentLines: {
    productId?: string;
    productCode: string;
    unit?: string;
    netWeight?: string | number;
    grossWeight?: string | number;
    warehouseCode: string;
    sourceOrderNo?: string;
    sourceLineNo?: number;
    sourceDeliveryNoticeNo?: string;
    sourceDeliveryLineNo?: number;
    qty: number | string;
    unitPrice: number | string | null;
    taxRate?: number | string;
    customerMaterialCode?: string;
    lineRemark: string;
    planDeliveryDate?: string;
  }[];
  removedBlankCount: number;
};

const formStatusByBackendStatus: Record<string, OrderForm["status"]> = {
  DRAFT: "DRAFT",
  AUDITED: "AUDITED",
  REVERSED: "REVERSED",
  VOID: "VOIDED",
  RED_REVERSED: "RED_REVERSED"
};

export function useSalesOutDocument(options: SalesOutDocumentOptions) {
  const session = useSessionStore();
  const active = ref(true);
  const canRead = computed(() => hasAction("read"));
  const canCreate = computed(() => hasAction("create"));
  const locallyDirty = ref(false);
  let accessEpoch = 0;
  function hasAction(action: DocumentPermissionAction) {
    return active.value && hasDocumentPermission(options.hasPermission, "salesOut", action);
  }
  function accessStillCurrent(epoch: number, action: DocumentPermissionAction = "read") {
    return epoch === accessEpoch && hasAction(action);
  }
  function markDocumentDirty() { locallyDirty.value = true; options.markDirty(); }
  function clearDocumentDirty() { locallyDirty.value = false; options.clearDirty(); }
  const form = reactive<OrderForm>({
    ...initialSalesOutForm,
    lines: initialSalesOutForm.lines.map((line) => ({ ...line }))
  });
  form.tradeType = "salesOut";
  if (form.tradeType) { form.currency ??= "CNY"; form.exchangeRate = "1"; }

  const message = ref("");
  const receipt = useDraftReceipt(message);
  const batchWarehouseCode = ref("");
  const batchPlanDeliveryDate = ref("");
  const activeSelector = ref("");
  const selectorOptions = ref<MasterOption[]>([]);
  const selectorMessage = ref("");
  const productSelection = "sale-inventory" as const;
  onBeforeUnmount(() => { active.value = false; accessEpoch += 1; invalidateLineTargets(); });
  const selectorCursorIndex = ref(0);
  const masterSelectorDialogOpen = ref(false);
  const masterSelectorDialogType = ref("");
  const masterSelectorDialogSelectorId = ref("");
  const masterSelectorDialogKeyword = ref("");
  const draggingLineIndex = ref<number | null>(null);
  const pendingZeroEntrySave = ref<PendingZeroEntrySave | null>(null);
  const downstreamTrace = ref<DownstreamTraceState | null>(null);
  const pendingRiskyDocumentAction = ref<RiskyDocumentAction | null>(null);
  const pendingEntryPaste = ref<(PendingEntryPaste & { resolveTargets: EntryPasteTargets }) | null>(null);
  const pendingLifecycleAction = ref<LifecycleDocumentAction | null>(null);
  const pendingLifecycleLineNo = ref<number | null>(null);
  const pendingDeleteDocument = ref(false);
  const hasPersistedDraft = ref(false);
  const lifecycleReason = ref("");
  const voidUsername = ref("");
  const voidPassword = ref("");
  const highlightedSourceBillNo = ref("");
  const highlightedSourceLineNo = ref<number | null>(null);
  let selectorRequestSeq = 0;
  rememberForm({form,message,hasPersistedDraft,locallyDirty,batchWarehouseCode,batchPlanDeliveryDate,highlightedSourceBillNo,highlightedSourceLineNo},()=>form.billNo, receipt.writing);
  let entryPasteRequestSeq = 0;

  watch(() => [session.masterDataSessionKey.value, session.accountSetId.value || session.accountSetCode.value, session.permissionCodes.value.join("\0"), canRead.value, canCreate.value, hasAction("audit"), hasAction("reverse"), hasAction("delete")], () => {
    receipt.retry.value = null;
    accessEpoch += 1;
    invalidateLineTargets();
    clearPendingDocumentActions();
  }, { flush: "sync" });

  const canOutput = computed(() => Boolean(canRead.value && hasPersistedDraft.value && form.billNo.trim()
    && (form.status === "DRAFT" || form.status === "AUDITED")));
  const isDraft = computed(() => form.status === "DRAFT");
  const canEdit = computed(() => !receipt.writing.value && isDraft.value && canCreate.value);
  const canSave = computed(() => canEdit.value);
  const lifecyclePolicy = computed(() => lifecyclePolicyFor("salesOut"));
  const showCloseFreezeActions = computed(() => Boolean(lifecyclePolicy.value?.closeFreezeAllowed));
  const canAudit = computed(() => form.fxStatus !== "LEGACY_UNKNOWN" && !receipt.writing.value && isDraft.value && hasPersistedDraft.value && Boolean(form.billNo) && !locallyDirty.value && hasAction("audit"));
  const canReverse = computed(() => !receipt.writing.value && hasAction("reverse") && !locallyDirty.value && form.status === "AUDITED" && !form.redReverseBillNo);
  const canRedReverse = computed(() => form.fxStatus !== "LEGACY_UNKNOWN" && !receipt.writing.value && Boolean(hasAction("reverse") && !locallyDirty.value && hasPersistedDraft.value && lifecyclePolicy.value?.redReverseAllowed && form.status === "AUDITED" && !form.redReverseBillNo && !form.redSourceBillNo));
  const canVoid = computed(() => !receipt.writing.value && Boolean(hasAction("delete") && !locallyDirty.value && hasPersistedDraft.value && lifecyclePolicy.value?.voidAllowed && form.status === "DRAFT"));
  const canClose = computed(() => !receipt.writing.value && Boolean(hasAction("audit") && !locallyDirty.value && hasPersistedDraft.value && lifecyclePolicy.value?.closeFreezeAllowed && form.status === "AUDITED" && form.closeStatus !== "CLOSED" && form.frozenStatus !== "FROZEN"));
  const canUnclose = computed(() => !receipt.writing.value && Boolean(hasAction("audit") && !locallyDirty.value && hasPersistedDraft.value && lifecyclePolicy.value?.closeFreezeAllowed && form.status === "AUDITED" && form.closeStatus === "CLOSED"));
  const canFreeze = computed(() => !receipt.writing.value && Boolean(hasAction("audit") && !locallyDirty.value && hasPersistedDraft.value && lifecyclePolicy.value?.closeFreezeAllowed && form.status === "AUDITED" && form.frozenStatus !== "FROZEN" && form.closeStatus !== "CLOSED"));
  const canUnfreeze = computed(() => !receipt.writing.value && Boolean(hasAction("audit") && !locallyDirty.value && hasPersistedDraft.value && lifecyclePolicy.value?.closeFreezeAllowed && form.status === "AUDITED" && form.frozenStatus === "FROZEN"));
  const showDelete = computed(() => true);
  const canDelete = computed(() => !receipt.writing.value && Boolean(hasAction("delete") && form.status === "DRAFT" && hasPersistedDraft.value && form.billNo));
  const canTraceSourceOrder = computed(() => canRead.value
    && hasDocumentPermission(options.hasPermission, "salesOrder", "read")
    && form.lines.some((line) => Boolean(line.sourceOrderNo?.trim())));
  const showDeliveryNoticeSource = computed(() => form.lines.some((line) => Boolean(line.sourceDeliveryNoticeNo?.trim())));
  const statusLabel = computed(() => documentLifecycleStatusLabel(form.status, form.closeStatus, form.frozenStatus));
  const totalAmount = computed(() => sumMoney(form.lines.map(line => tradeAmounts(line.qty,line.unitPrice,line.taxRate,line.taxIncluded).priceTaxTotal)));
  const masterSelectorDialogLabel = computed(() => masterSelectorLabel(masterSelectorDialogType.value));
  const masterSelectorDialogTitle = computed(() => `选择${masterSelectorDialogLabel.value}`);
  const showSourceLineColumn = computed(() => Boolean(form.lines.some((line) => line.sourceOrderNo?.trim())));
  const entryTableColspan = computed(() => 11 + (showSourceLineColumn.value ? 1 : 0));
  const entryTotalColspan = computed(() => entryTableColspan.value - 1);
  const redReverseBillNo = computed(() => "系统自动生成");
  const riskyActionVerb = computed(() => pendingRiskyDocumentAction.value === "redReverse" ? "红冲" : "反审核");
  const riskyActionTitle = computed(() => `${riskyActionVerb.value}确认`);
	  const riskyActionSummary = computed(() => `即将${riskyActionVerb.value}销售出库单 ${form.billNo}。`);
	  const riskyActionImpact = computed(() => pendingRiskyDocumentAction.value === "redReverse"
	    ? "红冲将生成负数销售出库草稿，在原单关联红字单；审核红字单后才回退销售订单已出库数量、重算出库状态。"
    : "反审核将冲销销售出库库存流水，回退销售订单已出库数量，并重算出库状态。");
  const entryPasteConflictsResolved = computed(() => Boolean(pendingEntryPaste.value?.conflicts.every((conflict) => conflict.selectedCode)));

  async function startNew() {
    if (!canCreate.value) return;
    receipt.retry.value = null;
    accessEpoch += 1;
    clearPendingDocumentActions();
    invalidateLineTargets();
    const today = new Date();
    form.billDate = [
      today.getFullYear(),
      String(today.getMonth() + 1).padStart(2, "0"),
      String(today.getDate()).padStart(2, "0")
    ].join("-");
    form.version = undefined;
    form.billNo = "";
    form.sourceOrderNo = "";
    form.partyId = undefined;
    form.fxStatus = undefined;
    form.exchangeRate = "1";
    form.currency = "CNY";
    form.redReverseBillNo = undefined;
    form.redSourceBillNo = undefined;
    form.partyCode = "";
    form.partyName = "";
    form.department = "销售部";
    form.ownerName = options.userName() || "本地管理员";
    form.remark = "";
    form.status = "DRAFT";
    form.closeStatus = "OPEN";
    form.frozenStatus = "NORMAL";
    form.lines = [blankLine()];
    hasPersistedDraft.value = false;
    message.value = "新单据将在首次保存时生成编号";
    markDocumentDirty();
  }

  function fillFromDetail(detail: DocumentDetail) {
    invalidateLineTargets();
    const document = detail.document;
    form.version = document.version == null ? undefined : String(document.version);
    form.billNo = document.billNo;
    form.sourceOrderNo = "";
    form.redReverseBillNo = document.redReverseBillNo || undefined;
    form.redSourceBillNo = document.redSourceBillNo || undefined;
    form.partyCode = document.customerCode || "";
    form.partyName = document.customer || "";
    form.billDate = document.billDate;
    form.partyId = undefined;
    if (form.tradeType) {
      Object.assign(form,sourceFx(document));
    }
    form.department = document.department || "销售部";
    form.ownerName = document.createdByName || document.ownerName || "本地管理员";
    form.remark = document.remark || "";
    form.status = formStatusByBackendStatus[document.status] ?? "DRAFT";
    form.closeStatus = document.closeStatus ?? "OPEN";
    form.frozenStatus = document.frozenStatus ?? "NORMAL";
    form.lines = detail.lines.length
      ? detail.lines.map((line) => ({
        productCode: String(line.productCode ?? ""),
        productId: String(line.productId ?? ""),
        productName: String(line.productName ?? ""),
        spec: String(line.spec ?? ""),
        unit: String(line.unit ?? ""),
        netWeight: String(line.netWeight ?? ""),
        grossWeight: String(line.grossWeight ?? ""),
        warehouseCode: String(line.warehouseCode ?? "CK-001"),
        lineNo: normalizedOptionalInt(line.lineNo),
        sourceOrderNo: String(line.sourceOrderNo ?? ""),
        sourceLineNo: normalizedOptionalInt(line.sourceLineNo),
        sourceDeliveryNoticeNo: String(line.sourceDeliveryNoticeNo ?? ""),
        sourceDeliveryLineNo: normalizedOptionalInt(line.sourceDeliveryLineNo),
        qty: form.tradeType ? line.qty ?? "" : Number(line.qty ?? 0),
        executedQty: line.shippedQty === undefined ? undefined : normalizedQty(line.shippedQty),
        remainingQty: line.remainingQty === undefined ? undefined : normalizedQty(line.remainingQty),
        lineCloseStatus: line.lineCloseStatus ?? "OPEN",
        lineFrozenStatus: line.lineFrozenStatus ?? "NORMAL",
        ...snapshot(line),
        amount: line.amount,
        taxInclusiveUnitPrice: line.taxInclusiveUnitPrice,
        taxRate: line.taxRate ?? 13,
        taxAmount: line.taxAmount,
        priceTaxTotal: line.priceTaxTotal,
        lineRemark: String(line.lineRemark ?? ""),
        planDeliveryDate: String(line.planDeliveryDate ?? ""),
        downstreamDocs: normalizeDownstreamDocs(line.downstreamDocs)
      }))
      : [defaultLine()];
    hasPersistedDraft.value = true;
  }

  async function loadByBillNo(billNo: string, loadedMessage = "") {
    if (!canRead.value) return;
    receipt.retry.value = null;
    const requestEpoch = ++accessEpoch;
    clearPendingDocumentActions();
    invalidateLineTargets();
    form.lines = [];
    const result = await fetchDocumentDetail("salesOut", billNo);
    if (!accessStillCurrent(requestEpoch)) return;
    if (!result.ok || !result.data) {
      message.value = result.message || "单据详情加载失败。";
      return;
    }
    fillFromDetail(result.data);
    message.value = loadedMessage || `已打开销售出库单 ${billNo}`;
    clearDocumentDirty();
  }

  function applyDetail(detail: DocumentDetail, loadedMessage = "", sourceLineNo: number | null = null) {
    if (!canRead.value) return;
    receipt.retry.value = null;
    accessEpoch += 1;
    clearPendingDocumentActions();
    fillFromDetail(detail);
    highlightedSourceBillNo.value = sourceLineNo ? form.billNo : "";
    highlightedSourceLineNo.value = sourceLineNo;
    message.value = loadedMessage;
    clearDocumentDirty();
    if (sourceLineNo) {
      void scrollHighlightedSourceLineIntoView(sourceLineNo);
    }
  }

  function applyPushDownDraft(draft: SalesOutPushDownDraft) {
    if (!canCreate.value) return;
    receipt.retry.value = null;
    accessEpoch += 1;
    clearPendingDocumentActions();
    invalidateLineTargets();
    form.version = undefined;
    form.billNo = draft.billNo;
    form.sourceOrderNo = "";
    form.redReverseBillNo = undefined;
    form.redSourceBillNo = undefined;
    form.partyCode = draft.partyCode;
    form.partyName = draft.partyName || "";
    form.billDate = draft.billDate;
    Object.assign(form,sourceFx(draft),{partyId:undefined});
    form.department = draft.department;
    form.ownerName = draft.ownerName;
    form.remark = "";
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
      sourceOrderNo: line.sourceOrderNo ?? "",
      sourceLineNo: line.sourceLineNo,
      sourceDeliveryNoticeNo: line.sourceDeliveryNoticeNo ?? draft.sourceOrderNo,
      sourceDeliveryLineNo: line.sourceDeliveryLineNo ?? line.sourceLineNo,
      qty: String(line.qty ?? ""),
      ...snapshot(line),
      amount: line.amount,
      taxInclusiveUnitPrice: line.taxInclusiveUnitPrice,
      taxAmount: line.taxAmount,
      priceTaxTotal: line.priceTaxTotal,
      taxRate: line.taxRate ?? 13,
      lineRemark: String(line.lineRemark ?? ""),
      planDeliveryDate: String(line.planDeliveryDate ?? "") || todayText()
    }));
    message.value = `已由${draft.sourceOrderNo}按剩余数量生成销售出库单草稿`;
    markDocumentDirty();
  }

  function applySalesOrderLines(order: SalesOrderDetail["order"], lines: PendingPushLine[], loadedMessage: string) {
    if (!canEdit.value) return;
    const issue=sourceError([order],form);
    if (issue) {message.value=issue;return;}
    invalidateLineTargets();
    const today = new Date();
    form.sourceOrderNo = "";
    form.partyCode = order.customerCode || "";
    form.partyName = order.customer || "";
    form.billDate = [
      today.getFullYear(),
      String(today.getMonth() + 1).padStart(2, "0"),
      String(today.getDate()).padStart(2, "0")
    ].join("-");
    form.department = order.department || "销售部";
    Object.assign(form,sourceFx(order));
    form.ownerName = options.userName() || order.ownerName || "本地管理员";
    form.lines = lines.map((line) => ({
      productCode: String(line.productCode ?? ""),
      productId: String(line.productId ?? ""),
      productName: String(line.productName ?? ""),
      spec: String(line.spec ?? ""),
      unit: String(line.unit ?? ""),
      netWeight: String(line.netWeight ?? ""),
      grossWeight: String(line.grossWeight ?? ""),
      warehouseCode: String(line.warehouseCode ?? "CK-001"),
      sourceOrderNo: order.billNo,
      sourceLineNo: line.sourceLineNo,
      qty: String(line.remainingQty ?? ""),
      ...snapshot(line),
      amount: line.amount,
      taxInclusiveUnitPrice: line.taxInclusiveUnitPrice,
      taxAmount: line.taxAmount,
      priceTaxTotal: line.priceTaxTotal,
      taxRate: line.taxRate ?? 13,
      lineRemark: String(line.lineRemark ?? ""),
      planDeliveryDate: String(line.planDeliveryDate ?? "") || todayText()
    }));
    message.value = loadedMessage;
    markDocumentDirty();
  }

  function appendSalesOrderLines(order: SalesOrderDetail["order"], lines: PendingPushLine[], loadedMessage: string) {
    if (!canEdit.value) return;
    const issue=sourceError([order],form);
    if (issue) {message.value=issue;return;}
    const today = new Date();
    if (!form.partyCode) {
      form.partyCode = order.customerCode || "";
      form.partyName = order.customer || "";
    }
    form.billDate = [
      today.getFullYear(),
      String(today.getMonth() + 1).padStart(2, "0"),
      String(today.getDate()).padStart(2, "0")
    ].join("-");
    form.department = order.department || form.department || "销售部";
    Object.assign(form,sourceFx(order));
    form.ownerName = options.userName() || order.ownerName || "本地管理员";
    appendFormLines(lines.map((line) => ({
      productCode: String(line.productCode ?? ""),
      productId: String(line.productId ?? ""),
      productName: String(line.productName ?? ""),
      spec: String(line.spec ?? ""),
      unit: String(line.unit ?? ""),
      netWeight: String(line.netWeight ?? ""),
      grossWeight: String(line.grossWeight ?? ""),
      warehouseCode: String(line.warehouseCode ?? "CK-001"),
      sourceOrderNo: order.billNo,
      sourceLineNo: line.sourceLineNo,
      qty: String(line.remainingQty ?? ""),
      ...snapshot(line),
      amount: line.amount,
      taxInclusiveUnitPrice: line.taxInclusiveUnitPrice,
      taxAmount: line.taxAmount,
      priceTaxTotal: line.priceTaxTotal,
      taxRate: line.taxRate ?? 13,
      customerMaterialCode: String(line.customerMaterialCode ?? ""),
      customerOrderNo: String(line.customerOrderNo ?? ""),
      lineRemark: String(line.lineRemark ?? ""),
      planDeliveryDate: String(line.planDeliveryDate ?? "") || todayText()
    })));
    form.sourceOrderNo = "";
    message.value = loadedMessage;
    markDocumentDirty();
  }

  function appendFormLines(lines: OrderLineForm[]) {
    if (!canEdit.value) return;
    invalidateLineTargets();
    if (form.lines.length === 1 && (isStarterLine(form.lines[0]) || isBlankEntryLine(form.lines[0]))) {
      form.lines = lines;
      return;
    }
    form.lines.push(...lines);
  }

  async function loadSourceOrderNo() {
    if (!hasDocumentPermission(options.hasPermission, "salesOrder", "read")) return;
    const requestEpoch = accessEpoch;
    if (!canEdit.value) {
      return;
    }
    const sourceOrderNo = form.sourceOrderNo?.trim();
    if (!sourceOrderNo) {
      message.value = "请先填写源订单号。";
      return;
    }
    const result = await fetchSalesOrderDetail(sourceOrderNo);
    if (!accessStillCurrent(requestEpoch, "create") || !hasDocumentPermission(options.hasPermission, "salesOrder", "read")) return;
    if (!result.ok || !result.data) {
      message.value = result.message || "销售订单详情加载失败。";
      return;
    }
    const lines = result.data.lines.map((line) => salesOrderLineToPendingPushLine(line)).filter((line) => line.remainingQty > 0);
    if (lines.length === 0) {
      message.value = `销售订单 ${sourceOrderNo} 已无剩余可出数量。`;
      return;
    }
    appendSalesOrderLines(result.data.order, lines, `已从源订单 ${sourceOrderNo} 追加 ${lines.length} 行剩余可出明细`);
  }

  function appendSourceSelectorLines(selectedLines: SelectableDeliveryNoticeLine[]) {
    if (!canEdit.value) return;
    const first = selectedLines[0];
    if (!first) {
      return;
    }
    const issue=sourceError(selectedLines,form);
    if (issue) { message.value=issue; return false; }
    form.sourceOrderNo = "";
    form.partyCode = first.customerCode;
    form.partyName = first.customer || form.partyName || "";
    form.department = first.department || form.department || "销售部";
    Object.assign(form,sourceFx(first));
    appendFormLines(selectedLines.map((line) => selectableLineToFormLine(line)));
    message.value = `已追加 ${selectedLines.length} 行发货通知剩余可出明细`;
    markDocumentDirty();
    return true;
  }

  async function save(allowZeroValues = false) {
    if (receipt.writing.value) return false;
    if (!canSave.value) return;
    const requestEpoch = accessEpoch;
    if (!allowZeroValues) {
      pendingZeroEntrySave.value = null;
    }
    message.value = "";
    const invalid = checkTrade(form);
    if (invalid) { message.value = invalid; return; }
    const preparedLines = prepareEntryLinesForSave(form.lines);
    if (!preparedLines.ok) {
      message.value = preparedLines.message;
      return;
    }
    if (preparedLines.formLines.some((line) => !String(line.sourceDeliveryNoticeNo ?? "").trim())) {
      message.value = "销售出库单必须从已审核发货通知单选源生成，不能保存无来源分录。";
      return;
    }
    const zeroWarnings = zeroEntryWarnings(preparedLines.formLines);
    if (!allowZeroValues && zeroWarnings.length > 0) {
      pendingZeroEntrySave.value = { target: "document", warnings: zeroWarnings };
      return;
    }
    invalidateLineTargets();
    form.lines = preparedLines.formLines;
    receipt.writing.value = true;
    try {
      const submitted = JSON.stringify(form);
      const result = await saveDocumentDraft("salesOut", {
        version: form.version,
        billNo: form.billNo,
        sourceOrderNo: form.sourceOrderNo,
        partyCode: form.partyCode,
        billDate: form.billDate,
        currency: form.currency, exchangeRate: form.tradeType ? form.exchangeRate : undefined,
        department: form.department,
        ownerName: form.ownerName,
        remark: form.remark,
        lines: preparedLines.documentLines
      });
      if (!accessStillCurrent(requestEpoch, "create")) return;
      if (!result.ok) {
        message.value = result.message;
        return false;
      }
      const saved = result.data as { billNo?: string; version?: unknown; status?: string; id?: string } | undefined;
      const billNo = saved?.billNo || form.billNo;
      if (!billNo) {
        message.value = "保存回执缺少单号，请先从列表核对。";
        return false;
      }
      const changed = submitted !== JSON.stringify(form);
      form.billNo = billNo;
      form.version = saved?.version == null ? form.version : String(saved.version);
      form.status = "DRAFT";
      hasPersistedDraft.value = true;
      receipt.retry.value = null;
      if (changed) {
        message.value = `单据已保存（单号 ${billNo}），后续修改请再次保存。`;
        return false;
      }
      const success = saveSuccessMessage(preparedLines.removedBlankCount, allowZeroValues ? zeroWarnings.length : 0);
      return await receipt.refresh(billNo, () => accessStillCurrent(requestEpoch), () => JSON.stringify(form),
        () => fetchDocumentDetail("salesOut", billNo),
        detail => { fillFromDetail(detail); clearDocumentDirty(); }, success);
    } finally {
      receipt.writing.value = false;
    }
  }

  async function audit() {
    if (receipt.writing.value) return;
    const requestEpoch = accessEpoch;
    if (!canAudit.value) {
      message.value = "当前角色无权审核该单据。";
      return;
    }
    return receipt.runLifecycle(async () => {
      const result = await auditDocument("salesOut", form.billNo, { expectedVersion: form.version ?? "" });
      if (!accessStillCurrent(requestEpoch, "audit")) return;
      message.value = result.ok ? "审核成功" : result.message;
      if (result.ok) {
        form.status = "AUDITED";
        const version = (result.data as {version?:unknown} | undefined)?.version;
        if (version != null) form.version = String(version);
        else await refreshVersion(requestEpoch);
        if (accessStillCurrent(requestEpoch)) clearDocumentDirty();
      }
    });
  }

  async function refreshVersion(epoch:number) {
    const bill = form.billNo;
    form.version = undefined;
    const detail = await fetchDocumentDetail("salesOut",bill);
    if (!accessStillCurrent(epoch) || form.billNo !== bill) return;
    const version = detail.data?.document.version;
    if (version != null) form.version = String(version);
    else message.value = "操作已完成，请重新打开单据核对版本。";
  }

  async function deleteCurrent() {
    if (receipt.writing.value) return;
    if (!canDelete.value) {
      message.value = "只有草稿销售出库单可以删除。";
      return;
    }
    pendingDeleteDocument.value = true;
  }

  function cancelDeleteDocument() {
    pendingDeleteDocument.value = false;
    message.value = "已取消删除。";
  }

  async function confirmDeleteDocument() {
    if (receipt.writing.value) return;
    const requestEpoch = accessEpoch;
    if (!canDelete.value) {
      pendingDeleteDocument.value = false;
      message.value = "只有草稿销售出库单可以删除。";
      return;
    }
    const deletedBillNo = form.billNo;
    pendingDeleteDocument.value = false;
    return receipt.runLifecycle(async () => {
      const result = await deleteDocument("salesOut", deletedBillNo);
      if (!accessStillCurrent(requestEpoch, "delete")) return;
      if (!result.ok) {
        message.value = result.message || "删除失败。";
        return;
      }
      clearDocumentDirty();
      const clearedEpoch = accessEpoch + 1;
      if (canCreate.value) {
        await startNew();
      } else {
        receipt.retry.value = null;
        accessEpoch += 1;
        invalidateLineTargets();
        Object.assign(form, initialSalesOutForm, { billNo: "", version: undefined, lines: [] });
        hasPersistedDraft.value = false;
      }
      if (!accessStillCurrent(clearedEpoch)) return;
      message.value = `已删除草稿销售出库单 ${deletedBillNo}。`;
    });
  }

  function openRiskyAction(action: RiskyDocumentAction) {
    if (action !== "redReverse" && action !== "reverse") return;
    if ((action === "redReverse" && !canRedReverse.value) || (action === "reverse" && !canReverse.value)) {
      return;
    }
    pendingRiskyDocumentAction.value = action;
  }

  function cancelRiskyAction() {
    const verb = riskyActionVerb.value;
    pendingRiskyDocumentAction.value = null;
    message.value = `已取消${verb}。`;
  }

  async function confirmRiskyAction() {
    if (receipt.writing.value) return;
    const action = pendingRiskyDocumentAction.value;
    if (action !== "redReverse" && action !== "reverse") {
      return;
    }
    pendingRiskyDocumentAction.value = null;
    if (action === "redReverse") {
      await redReverse();
      return;
    }
    await reverse();
  }

  async function reverse() {
    if (receipt.writing.value) return;
    if (!canReverse.value) return;
    const requestEpoch = accessEpoch;
    return receipt.runLifecycle(async () => {
      const result = await reverseDocument("salesOut", form.billNo, { expectedVersion: form.version ?? "" });
      if (!accessStillCurrent(requestEpoch, "reverse")) return;
      message.value = result.ok ? "反审核成功，状态回到草稿；库存流水已冲销" : result.message;
      if (result.ok) {
        const reversed = result.data as { version?: number; status?: string };
        form.version = reversed?.version == null ? undefined : String(reversed.version);
        form.status = formStatusByBackendStatus[reversed?.status ?? ""] ?? "DRAFT";
        await loadByBillNo(form.billNo, message.value);
      }
    });
  }

  function lifecycleActionAllowed(action: LifecycleDocumentAction, lineNo?: number | null) {
    if (receipt.writing.value) return false;
    if (action === "void") return lineNo == null && canVoid.value;
    if (!["close", "unclose", "freeze", "unfreeze"].includes(action)) return false;
    if (lineNo != null) return hasAction("audit") && !locallyDirty.value && form.status === "AUDITED"
      && Boolean(lifecyclePolicy.value?.closeFreezeAllowed)
      && form.lines.some((line, index) => lineLineNo(line, index) === lineNo);
    if (action === "close") return canClose.value;
    if (action === "unclose") return canUnclose.value;
    if (action === "freeze") return canFreeze.value;
    return canUnfreeze.value;
  }

  function openLifecycleAction(action: LifecycleDocumentAction, lineNo?: number) {
    if (!lifecycleActionAllowed(action, lineNo)) return;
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
    if (receipt.writing.value) return;
    const requestEpoch = accessEpoch;
    const action = pendingLifecycleAction.value;
    if (!action || !lifecycleActionAllowed(action, pendingLifecycleLineNo.value)) {
      cancelLifecycleAction();
      return;
    }
    const lineNo = pendingLifecycleLineNo.value;
    const reason = lifecycleReason.value.trim();
    return receipt.runLifecycle(async () => {
      let result;
      if (action === "void") {
        result = await voidDocumentHardened("salesOut", form.billNo, { reason, username: voidUsername.value.trim(), password: voidPassword.value });
      } else if (lineNo != null) {
        result = await lifecycleLine("salesOut", form.billNo, lineNo, action, reason);
      } else {
        result = await lifecycleDocument("salesOut", form.billNo, action, reason);
      }
      if (!accessStillCurrent(requestEpoch, action === "void" ? "delete" : "audit")) return;
      message.value = result.ok ? lifecycleSuccessMessage(action, lineNo) : result.message;
      if (result.ok) {
        applyLifecycleLocal(action, lineNo, form);
        const version = (result.data as {version?:unknown} | undefined)?.version;
        if (version != null) form.version = String(version);
        else await refreshVersion(requestEpoch);
        if (!accessStillCurrent(requestEpoch)) return;
        cancelLifecycleAction();
        clearDocumentDirty();
      }
    });
  }

  async function redReverse() {
    if (receipt.writing.value) return;
    if (!canRedReverse.value) return;
    const requestEpoch = accessEpoch;
    return receipt.runLifecycle(async () => {
      const result = await redReverseDocument("salesOut", form.billNo, {
        billDate: form.billDate,
        ownerName: form.ownerName
      });
      if (!accessStillCurrent(requestEpoch, "reverse")) return;
      const saved = result.data as { billNo?: unknown } | undefined;
      const generatedBillNo = String(saved?.billNo ?? "");
      message.value = result.ok && generatedBillNo ? `红字草稿已生成：${generatedBillNo}，审核后生效` : result.ok ? "红字草稿已生成，请刷新列表查看系统生成的红字单。" : result.message;
      if (result.ok) {
        if (generatedBillNo) options.requestOpenDocument({ type:"salesOut", billNo:generatedBillNo });
        clearDocumentDirty();
      }
    });
  }

  async function exportCurrent() {
    if (!canRead.value) return;
    if (!hasPersistedDraft.value || !form.billNo.trim() || (form.status !== "DRAFT" && form.status !== "AUDITED")) {
      message.value = "请先保存单据后再引出。";
      return;
    }
    const requestEpoch = accessEpoch;
    const billNo = form.billNo;
    const result = await exportDocument("salesOut", billNo, form.outputMode);
    if (!accessStillCurrent(requestEpoch) || !hasPersistedDraft.value || form.billNo !== billNo
      || (form.status !== "DRAFT" && form.status !== "AUDITED")) return;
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
    if (!canOutput.value) return;
    const requestEpoch = accessEpoch;
    const result = await printDocument("salesOut", form.billNo, form.outputMode);
    if (!accessStillCurrent(requestEpoch)) return;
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
      await loadByBillNo(billNo);
    }
  }

  async function openRedSourceBill() {
    const billNo = form.redSourceBillNo?.trim();
    if (billNo) {
      await loadByBillNo(billNo);
    }
  }

  function traceSourceOrder(sourceLineNo?: number, sourceOrderNo?: string) {
    if (!canRead.value || !hasDocumentPermission(options.hasPermission, "salesOrder", "read")) return;
    const billNo = sourceOrderNo?.trim() || form.lines.find((line) => line.sourceOrderNo?.trim())?.sourceOrderNo?.trim();
    if (!billNo) return;
    const sourceLine = form.lines.find((line) => line.sourceOrderNo?.trim() === billNo && (sourceLineNo == null || line.sourceLineNo === sourceLineNo));
    if (!sourceLine) return;
    options.requestOpenDocument({ type: "salesOrder", billNo, sourceLineNo: sourceLine.sourceLineNo ?? null });
  }

  function traceSourceDeliveryNotice(sourceLineNo?: number, sourceNoticeNo?: string) {
    if (!canRead.value || !hasDocumentPermission(options.hasPermission, "deliveryNotice", "read")) return;
    const billNo = sourceNoticeNo?.trim();
    if (!billNo) return;
    const sourceLine = form.lines.find((line) => line.sourceDeliveryNoticeNo?.trim() === billNo
      && (sourceLineNo == null || line.sourceDeliveryLineNo === sourceLineNo));
    if (!sourceLine) return;
    options.requestOpenDocument({ type: "deliveryNotice", billNo, sourceLineNo: sourceLineNo ?? null });
  }

  function openDownstreamTrace(line: OrderLineForm, index: number) {
    if (!canRead.value) return;
    if (!line.downstreamDocs?.length) {
      return;
    }
    downstreamTrace.value = {
      title: `${form.billNo} 第 ${lineLineNo(line, index)} 行执行单据`,
      lineNo: lineLineNo(line, index),
      executedQty: formatQty(line.executedQty),
      docs: line.downstreamDocs
    };
  }

  function openDownstreamDocument(doc: DownstreamDocumentRef) {
    if (canRead.value && doc.billNo && doc.type && hasDocumentPermission(options.hasPermission, doc.type, "read")) {
      downstreamTrace.value = null;
      options.requestOpenDocument({ type: doc.type, billNo: doc.billNo });
    }
  }

  function defaultLine(warehouseCode = "CK-001"): OrderLineForm {
    return { productId: "", productCode: "", unit: "", netWeight: "", grossWeight: "", warehouseCode, qty: 0, unitPrice: null, taxRate: 13, lineRemark: "", planDeliveryDate: todayText() };
  }

  function blankLine(): OrderLineForm {
    return { productId: "", productCode: "", unit: "", netWeight: "", grossWeight: "", warehouseCode: "", qty: 0, unitPrice: null, taxRate: 13, lineRemark: "", planDeliveryDate: todayText() };
  }

  function addLine() {
    if (!canEdit.value) {
      return;
    }
    invalidateLineTargets();
    form.lines.push(blankLine());
    markDocumentDirty();
  }

  function insertLineAfter(index: number) {
    if (!canEdit.value) {
      return;
    }
    invalidateLineTargets();
    form.lines.splice(index + 1, 0, blankLine());
    markDocumentDirty();
  }

  function copyLine(index: number) {
    if (!canEdit.value) {
      return;
    }
    const source = form.lines[index];
    if (!source) {
      return;
    }
    invalidateLineTargets();
    form.lines.splice(index + 1, 0, { ...source });
    markDocumentDirty();
    void focusLineCell(index + 1, "product");
  }

  function removeLine(index: number) {
    if (!canEdit.value || form.lines.length <= 1) {
      return;
    }
    invalidateLineTargets();
    form.lines.splice(index, 1);
    markDocumentDirty();
  }

  function handleLineDragStart(event: DragEvent, index: number) {
    if (!canEdit.value) {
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
    if (!canEdit.value || draggingLineIndex.value === null || draggingLineIndex.value === targetIndex) {
      draggingLineIndex.value = null;
      return;
    }
    const [line] = form.lines.splice(draggingLineIndex.value, 1);
    if (line) {
      invalidateLineTargets();
      form.lines.splice(targetIndex, 0, line);
    }
    draggingLineIndex.value = null;
    markDocumentDirty();
  }

  function applyBatchWarehouse(lineIndexes: number[]) {
    if (!canEdit.value || !lineIndexes.length) {
      return;
    }
    const warehouseCode = batchWarehouseCode.value.trim();
    if (!warehouseCode) {
      return;
    }
    lineIndexes.forEach((index) => {
      const line = form.lines[index];
      if (line) line.warehouseCode = warehouseCode;
    });
    activeSelector.value = "";
    markDocumentDirty();
  }

  function applyBatchPlanDeliveryDate(lineIndexes: number[]) {
    if (!canEdit.value || !lineIndexes.length) {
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
    if (!canEdit.value) {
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
    const candidates = await loadEntryPasteCandidates(text, productSelection);
    if (requestSeq !== entryPasteRequestSeq || !canEdit.value) {
      return;
    }
    if (!candidates.ok) {
      message.value = candidates.message;
      return;
    }
    let pasteResult;
    try { pasteResult = parseEntryClipboard(text, candidates.refs);
    } catch (e) { message.value = (e as Error).message; return; }
    if (pasteResult.lines.length === 0) {
      message.value = "未识别到可粘贴的分录。";
      return;
    }
    const targets = resolveTargets(form.lines, pasteResult.lines.length);
    if (!targets.ok) {
      message.value = targets.message;
      return;
    }
    if (pasteResult.conflicts.length > 0) {
      activeSelector.value = "";
      pendingEntryPaste.value = { startIndex, targetLine, lines: pasteResult.lines, conflicts: pasteResult.conflicts, resolveTargets };
      message.value = `有 ${pasteResult.conflicts.length} 行商品需要选择。`;
      return;
    }
    applyPastedEntryLines(targets.indexes, pasteResult.lines);
  }

  function applyPastedEntryLines(indexes: number[], pastedLines: OrderLineForm[]) {
    if (!canEdit.value) return;
    invalidateLineTargets();
    if (form.tradeType && indexes.some(i => form.lines[i] && sourceLocked(form.lines[i]))) {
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
    void focusLineCell(indexes[indexes.length - 1], "qty");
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
    pendingZeroEntrySave.value = null;
    pendingRiskyDocumentAction.value = null;
    pendingDeleteDocument.value = false;
    cancelLifecycleAction();
    downstreamTrace.value = null;
  }

  function invalidateLineTargets() {
    form.lines.forEach(invalidate);
    activeSelector.value = "";
    selectorOptions.value = [];
    selectorCursorIndex.value = 0;
    masterSelectorDialogOpen.value = false;
    pendingEntryPaste.value = null;
    selectorRequestSeq += 1;
    entryPasteRequestSeq += 1;
  }

  function invalidateSalesLinePrice(lineIndex: number) {
    const line = form.lines[lineIndex];
    if (!line) {
      return;
    }
    invalidate(line);
  }

  function markDirty() {
    if (!canEdit.value) return;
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

  function selectEntryPasteCandidate(lineIndex: number, code: string) {
    if (!canEdit.value) return;
    const pending = pendingEntryPaste.value;
    const conflict = pending?.conflicts.find((item) => item.lineIndex === lineIndex);
    const candidate = conflict?.candidates.find((item) => item.code === code);
    const line = pending?.lines[lineIndex];
    if (!conflict || !candidate || !line) {
      return;
    }
    conflict.selectedCode = code;
    conflict.activeIndex = Math.max(0, conflict.candidates.findIndex((item) => item.code === code));
    line.productCode = candidate.code;
    line.productId = candidate.id;
    line.productName = candidate.name;
    line.spec = candidate.spec ?? "";
    line.unit = candidate.unit ?? "";
    line.netWeight = candidate.netWeight ?? "";
    line.grossWeight = candidate.grossWeight ?? "";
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

  function moveEntryPasteCandidate(delta: number) {
    if (!canEdit.value) return;
    const conflict = activeEntryPasteConflict(pendingEntryPaste.value);
    if (!conflict || conflict.candidates.length === 0) {
      return;
    }
    moveEntryPasteCandidateForConflict(conflict, delta);
  }

  function chooseActiveEntryPasteCandidate() {
    if (!canEdit.value) return;
    const conflict = activeEntryPasteConflict(pendingEntryPaste.value);
    if (!conflict || conflict.candidates.length === 0) {
      return;
    }
    const candidate = conflict.candidates[Math.min(Math.max(conflict.activeIndex ?? 0, 0), conflict.candidates.length - 1)];
    if (!candidate) {
      return;
    }
    selectEntryPasteCandidate(conflict.lineIndex, candidate.code);
    if (entryPasteConflictsResolved.value) {
      confirmPendingEntryPaste();
    }
  }

  function handleLineCellKeydown(event: KeyboardEvent, lineIndex: number, cell: "product" | "warehouse" | "qty" | "price", selectorId = "") {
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
        void focusLineCell(lineIndex, "price");
      } else if (cell === "price") {
        insertLineAfter(lineIndex);
      } else {
        void focusLineCell(Math.min(lineIndex + 1, form.lines.length - 1), cell);
      }
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      void focusLineCell(Math.min(lineIndex + 1, form.lines.length - 1), cell);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      void focusLineCell(Math.max(lineIndex - 1, 0), cell);
    }
  }

  async function searchMasterOptions(type: string, keywordValue: string, selectorId: string) {
    if (!canEdit.value) return;
    activeSelector.value = selectorId;
    selectorOptions.value = [];
    selectorMessage.value = "正在查询可选资料…";
    selectorCursorIndex.value = 0;
    const requestSeq = selectorRequestSeq + 1;
    selectorRequestSeq = requestSeq;
    const query = { keyword: keywordValue, page: 1, pageSize: 20 };
    const result = type === "product" ? await fetchProductCandidates(query, productSelection)
      : await fetchMasterCandidates(masterSelectorListKey(type), query);
    if (requestSeq !== selectorRequestSeq || activeSelector.value !== selectorId) {
      return;
    }
    if (!result.ok || !result.data) {
      selectorOptions.value = [];
      selectorMessage.value = result.message || "资料查询失败，请重试。";
      return;
    }
    selectorOptions.value = result.data.rows.map(masterRowToOption);
    selectorMessage.value = candidateLimitMessage(result.data.total, selectorOptions.value.length)
      || (result.data.total ? "" : "没有符合条件的已审核启用资料。");
    selectorCursorIndex.value = selectorOptions.value.length > 0 ? 0 : -1;
  }

  async function openMasterSelectorDialog(type: string, selectorId: string, keywordValue: string) {
    if (!canEdit.value) return;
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
    } else if (selectorId.endsWith("-warehouse")) {
      selectWarehouseOption(option, lineIndexFromSelector(selectorId), selectorId);
    }
    closeMasterSelectorDialog();
  }

  function handleMasterInput(type: string, keywordValue: string, selectorId: string) {
    if (!canEdit.value) return;
    if (form.tradeType && (type==="customer" || type==="supplier")) {
      form.partyId=undefined;
      form.lines.forEach(line=>clearPrice(line,line.priceSource==="MANUAL"));
    }
    if (type==="product") {
      const line=form.lines[lineIndexFromSelector(selectorId)];
      if (line) { clearPrice(line); line.productId=""; }
    }

    markDirty();
    void searchMasterOptions(type, keywordValue, selectorId);
  }

  function handleSelectorKeydown(event: KeyboardEvent, selectorId: string) {
    if (!canEdit.value) return;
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
    } else if (selectorId.endsWith("-warehouse")) {
      selectWarehouseOption(option, lineIndexFromSelector(selectorId), selectorId);
    }
  }

  function selectPartyOption(option: MasterOption, selectorId = "sales-out-party") {
    if (!canEdit.value) return;
    const defaultCurrency = option.defaultCurrencyCode ?? "CNY";
    const prefill = form.tradeType && !form.billNo && !form.sourceOrderNo && !form.lines.some(sourceLocked);
    if (prefill && defaultCurrency !== form.currency && !confirmCurrency(form)) return;
    form.partyCode = option.code;
    form.partyName = option.name;
    activeSelector.value = "";
    markDirty();
    if (form.tradeType) {
      form.partyId = option.id;
      if (prefill) changeCurrency(form, defaultCurrency);
      form.lines.forEach(line => void lookup(form,line));
    }
    focusNextAfterSelector(selectorId);
  }

  function selectWarehouseOption(option: MasterOption, lineIndex = 0, selectorId = selectorIdForLine(lineIndex, "warehouse")) {
    if (!canEdit.value) return;
    const line = form.lines[lineIndex];
    if (!line) {
      return;
    }
    line.warehouseCode = option.code;
    activeSelector.value = "";
    markDirty();
    focusNextAfterSelector(selectorId);
  }

  function selectLineProduct(option: MasterOption, lineIndex = 0, selectorId = selectorIdForLine(lineIndex, "product")) {
    if (!canEdit.value) return;
    const line = form.lines[lineIndex];
    if (!line) {
      return;
    }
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
    const pending = pendingZeroEntrySave.value;
    if (!pending) {
      return;
    }
    pending.warnings.forEach((warning) => {
      const line = form.lines[warning.lineNo - 1];
      if (!line) {
        return;
      }
      const reasonText = `零值原因：${warning.reason}（${warning.reasons.join("、")}）`;
      line.lineRemark = mergeLineRemark(line.lineRemark, reasonText);
    });
    pendingZeroEntrySave.value = null;
    await save(true);
  }

  return {
    canRead, canOutput,
    canCreate,
    canEdit,
    canSave,
    form,
    message,
    batchWarehouseCode,
    batchPlanDeliveryDate,
    activeSelector,
    selectorOptions,
    selectorMessage,
    productSelection,
    selectorCursorIndex,
    masterSelectorDialogOpen,
    masterSelectorDialogType,
    masterSelectorDialogTitle,
    masterSelectorDialogLabel,
    masterSelectorDialogKeyword,
    draggingLineIndex,
    pendingZeroEntrySave,
    downstreamTrace,
    pendingRiskyDocumentAction,
    pendingEntryPaste,
    pendingLifecycleAction,
    pendingLifecycleLineNo,
    pendingDeleteDocument,
    lifecycleReason,
    voidUsername,
    voidPassword,
    highlightedSourceBillNo,
    highlightedSourceLineNo,
    isDraft,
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
    canTraceSourceOrder,
    statusLabel,
    totalAmount,
    showTaxColumns: computed(() => true),
    showSourceLineColumn,
    showDeliveryNoticeSource,
    entryTableColspan,
    entryTotalColspan,
    redReverseBillNo,
    riskyActionTitle,
    riskyActionSummary,
    riskyActionImpact,
    riskyActionVerb,
    entryPasteConflictsResolved,
    startNew,
    loadByBillNo,
    applyDetail,
    applyPushDownDraft,
    loadSourceOrderNo,
    appendSourceSelectorLines,
    sourceSelectorLineKey,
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
    traceSourceDeliveryNotice,
    openDownstreamTrace,
    openDownstreamDocument,
    addLine,
    insertLineAfter,
    copyLine,
    removeLine,
    handleLineDragStart,
    handleLineDragOver,
    handleLineDrop,
    applyBatchWarehouse,
    applyBatchPlanDeliveryDate,
    handleEntryPaste,
    cancelPendingEntryPaste,
    confirmPendingEntryPaste,
    selectEntryPasteCandidate,
    isEntryPasteCandidateActive,
    handleEntryPasteConflictKeydown,
    handleLineCellKeydown,
    searchMasterOptions,
    handleMasterInput,
    handleSelectorKeydown,
    openMasterSelectorDialog,
    closeMasterSelectorDialog,
    selectMasterSelectorDialogRow,
    selectPartyOption,
    selectWarehouseOption,
    selectLineProduct,
    cancelZeroEntrySave,
    confirmZeroEntrySave,
    zeroReasonOptions,
    formatQty,
    formatAmount,
    backendStatusLabel,
    downstreamTypeLabel,
    downstreamReverseImpact,
    downstreamRedReverseImpact,
    downstreamDocTestId,
    entryPasteCandidateTestId,
    zeroReasonTestId,
    markDirty,
    invalidateEntryPaste: invalidateEntryPasteForEdit,
    markDirtyPreservingPaste,
    invalidateSalesLinePrice
  };
}

function normalizeDownstreamDocs(docs: DownstreamDocumentRef[] | undefined) {
  if (!Array.isArray(docs)) {
    return [];
  }
  return docs.map((doc) => ({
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
  })).filter((doc) => doc.billNo && doc.type);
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

function lineLineNo(line: OrderLineForm, index: number) {
  return line.lineNo ?? index + 1;
}

function sourceSelectorLineKey(line: SelectableDeliveryNoticeLine) {
  return `${line.billNo}:${line.lineNo}`;
}

function salesOrderLineToPendingPushLine(line: SalesOrderDetail["lines"][number]): PendingPushLine {
  const sourceQty = normalizedQty(line.qty);
  const executedQty = normalizedQty(line.shippedQty);
  const remainingQty = normalizedQty(line.remainingQty ?? sourceQty - executedQty);
  return {
    productCode: String(line.productCode ?? ""),
    productId: String(line.productId ?? ""),
    productName: String(line.productName ?? ""),
    spec: String(line.spec ?? ""),
    unit: String(line.unit ?? ""),
    netWeight: String(line.netWeight ?? ""),
    grossWeight: String(line.grossWeight ?? ""),
    warehouseCode: String(line.warehouseCode ?? "CK-001"),
    sourceLineNo: normalizedOptionalInt(line.lineNo),
    sourceQty,
    executedQty,
    remainingQty,
    qty: String(line.remainingQty ?? remainingQty),
    ...snapshot(line),
    amount: line.amount,
    taxInclusiveUnitPrice: line.taxInclusiveUnitPrice,
    taxAmount: line.taxAmount,
    priceTaxTotal: line.priceTaxTotal,
    taxRate: line.taxRate ?? 13,
    customerMaterialCode: String(line.customerMaterialCode ?? ""),
    customerOrderNo: String(line.customerOrderNo ?? ""),
    lineRemark: String(line.lineRemark ?? ""),
    planDeliveryDate: String(line.planDeliveryDate ?? "")
  };
}

function selectableLineToFormLine(line: SelectableDeliveryNoticeLine): OrderLineForm {
  return {
    productCode: String(line.productCode ?? ""),
    productId: String(line.productId ?? ""),
    productName: String(line.productName ?? ""),
    spec: String(line.spec ?? ""),
    unit: String(line.unit ?? ""),
    netWeight: String(line.netWeight ?? ""),
    grossWeight: String(line.grossWeight ?? ""),
    warehouseCode: String(line.warehouseCode ?? "CK-001"),
    sourceOrderNo: String(line.sourceOrderNo ?? ""),
    sourceLineNo: normalizedOptionalInt(line.sourceLineNo),
    sourceDeliveryNoticeNo: String(line.billNo ?? ""),
    sourceDeliveryLineNo: normalizedOptionalInt(line.lineNo),
    qty: String(line.remainingQty ?? ""),
    ...snapshot(line), priceSource:"SOURCE",
    amount: line.amount,
    taxInclusiveUnitPrice: line.taxInclusiveUnitPrice,
    taxAmount: line.taxAmount,
    priceTaxTotal: line.priceTaxTotal,
    taxRate: line.taxRate ?? 13,
    customerMaterialCode: String(line.customerMaterialCode ?? ""),
    customerOrderNo: String(line.customerOrderNo ?? ""),
    lineRemark: String(line.lineRemark ?? ""),
    planDeliveryDate: String(line.planDeliveryDate ?? ""),
    stockOnHand: line.stockOnHand,
    stockReserved: line.stockReserved,
    stockAvailable: line.stockAvailable,
    stockInTransit: line.stockInTransit
  };
}

function normalizedQty(value: number | string | undefined) {
  const qty = Number(value ?? 0);
  return Number.isFinite(qty) ? qty : 0;
}

function normalizedOptionalInt(value: number | string | undefined) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
}

function toDocumentLines(lines: OrderLineForm[]) {
  return lines.map((line) => ({
    productCode: line.productCode,
    productId: line.productId,
    unit: line.unit,
    netWeight: line.netWeight,
    grossWeight: line.grossWeight,
    warehouseCode: line.warehouseCode,
    sourceOrderNo: line.sourceOrderNo,
    sourceLineNo: line.sourceLineNo,
    sourceDeliveryNoticeNo: line.sourceDeliveryNoticeNo,
    sourceDeliveryLineNo: line.sourceDeliveryLineNo,
    qty: String(line.qty),
    ...pricePayload(line),
    customerMaterialCode: String(line.customerMaterialCode ?? "").trim(),
    customerOrderNo: String(line.customerOrderNo ?? "").trim(),
    lineRemark: String(line.lineRemark ?? "").trim(),
    planDeliveryDate: String(line.planDeliveryDate ?? "").trim() || undefined
  }));
}

function prepareEntryLinesForSave(lines: OrderLineForm[]): ({ ok: true } & PreparedEntryLines) | { ok: false; message: string } {
  const nonBlankLines = lines.map((line, index) => ({ line, index })).filter(({ line }) => !isBlankEntryLine(line));
  if (nonBlankLines.length === 0) {
    return { ok: false, message: "至少保留一行有效分录。" };
  }
  const missingProduct = nonBlankLines.find(({ line }) => !entryLineProductCode(line));
  if (missingProduct) {
    return { ok: false, message: `第 ${missingProduct.index + 1} 行物料编码不能为空。` };
  }
  const formLines = nonBlankLines.map(({ line }) => line);
  return { ok: true, formLines, documentLines: toDocumentLines(formLines), removedBlankCount: lines.length - formLines.length };
}

function isBlankEntryLine(line: OrderLineForm) {
  return !entryLineProductCode(line)
    && !String(line.productName ?? "").trim()
    && !String(line.spec ?? "").trim()
    && !String(line.lineRemark ?? "").trim()
    && normalizedQty(line.qty) === 0
    && normalizedQty(line.unitPrice ?? 0) === 0;
}

function todayText() {
  const today = new Date();
  return [
    today.getFullYear(),
    String(today.getMonth() + 1).padStart(2, "0"),
    String(today.getDate()).padStart(2, "0")
  ].join("-");
}

function isStarterLine(line: OrderLineForm | undefined) {
  return Boolean(line)
    && !line?.sourceOrderNo
    && !line?.sourceLineNo
    && String(line?.productCode ?? "") === "CP-001"
    && String(line?.warehouseCode ?? "") === "CK-001"
    && [1, 5].includes(normalizedQty(line?.qty))
    && line?.unitPrice == null;
}

function entryLineProductCode(line: OrderLineForm) {
  return String(line.productCode ?? "").trim();
}

function entryLineWarehouseCode(line: OrderLineForm) {
  return String(line.warehouseCode ?? "").trim() || "CK-001";
}

function zeroEntryWarnings(lines: OrderLineForm[]): ZeroEntryWarning[] {
  return lines.map((line, index) => {
    const qty = normalizedQty(line.qty);
    const unitPrice = normalizedQty(line.unitPrice ?? 0);
    const reasons = [qty === 0 ? "数量为 0" : "", unitPrice === 0 ? "单价为 0" : ""].filter(Boolean);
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
  }).filter((warning) => warning.reasons.length > 0);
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

function masterRowToOption(row: Record<string, unknown>): MasterOption {
  return {
    id: row.id ? String(row.id) : undefined,
    defaultCurrencyCode: String(row.defaultCurrencyCode ?? "CNY"),
    code: String(row.code ?? ""),
    name: String(row.name ?? ""),
    spec: row.spec ? String(row.spec) : "",
    unit: row.unit ? String(row.unit) : "",
    category: row.category ? String(row.category) : "",
    netWeight: row.netWeight ? String(row.netWeight) : "",
    grossWeight: row.grossWeight ? String(row.grossWeight) : ""
  };
}

function parseEntryClipboard(text: string, refs: EntryPasteRefs): { lines: OrderLineForm[]; conflicts: EntryPasteConflict[] } {
  const rows = text.split(/\r?\n/).map((row) => row.trim()).filter(Boolean).map((row) => row.split(/\t|,|;/).map((cell) => cell.trim())).filter((cells) => cells.some(Boolean));
  if (rows.length === 0) {
    return { lines: [], conflicts: [] };
  }
  const header = detectEntryPasteHeader(rows[0]);
  const dataRows = header ? rows.slice(1) : rows;
  const lines: OrderLineForm[] = [];
  const conflicts: EntryPasteConflict[] = [];
  dataRows.forEach((cells) => {
    const parsed = parseEntryPasteRow(cells, refs, header, lines.length);
    if (parsed) {
      lines.push(parsed.line);
      if (parsed.conflict) {
        conflicts.push(parsed.conflict);
      }
    }
  });
  return { lines, conflicts };
}

function parseEntryPasteRow(cells: string[], refs: EntryPasteRefs, header: Record<string, number> | null, lineIndex: number): { line: OrderLineForm; conflict?: EntryPasteConflict } | null {
  const productToken = cellByHeader(cells, header, "productCode", header ? -1 : 0);
  const productName = cellByHeader(cells, header, "productName", header ? -1 : 0);
  const productSpec = cellByHeader(cells, header, "spec", -1);
  const warehouseToken = cellByHeader(cells, header, "warehouseCode", header ? -1 : 1);
  const warehouseName = cellByHeader(cells, header, "warehouseName", -1);
  const qtyText = cellByHeader(cells, header, "qty", header ? -1 : 2) ?? "";
  if (!/^\d{1,12}(?:\.\d{1,6})?$/.test(qtyText)) throw new Error("第"+(lineIndex+1)+"行数量无效，请输入非负数，最多六位小数");
  const priceText = cellByHeader(cells, header, "unitPrice", header ? -1 : 3);
  const productMatch = matchProduct(productToken, productName, productSpec, refs.products);
  if (!productMatch.product && !productToken && productMatch.candidates.length === 0) {
    return null;
  }
  if (priceText && !/^\d{1,12}(?:\.\d{1,6})?$/.test(priceText)) throw new Error(`第${lineIndex+1}行单价无效，请输入非负数，最多六位小数`);
  const matchedWarehouse = matchMasterOption(warehouseToken || warehouseName, refs.warehouses);
  const line: OrderLineForm = {
    productCode: productMatch.product?.code ?? productToken,
    productId: productMatch.product?.id ?? "",
    productName: productMatch.product?.name,
    spec: productMatch.product?.spec ?? productSpec,
    unit: productMatch.product?.unit ?? "",
    netWeight: productMatch.product?.netWeight ?? "",
    grossWeight: productMatch.product?.grossWeight ?? "",
    warehouseCode: matchedWarehouse?.code ?? (warehouseToken || "CK-001"),
    qty: qtyText,
    unitPrice: priceText || null,
    priceSource: priceText ? "MANUAL" : "UNPRICED",
    lineRemark: ""
  };
  if (productMatch.candidates.length > 0) {
    return { line, conflict: { lineIndex, productText: [productName || productToken, productSpec].filter(Boolean).join(" / "), candidates: productMatch.candidates, activeIndex: 0 } };
  }
  return { line };
}

function detectEntryPasteHeader(cells: string[]) {
  const header: Record<string, number> = {};
  cells.forEach((cell, index) => {
    const field = headerFieldName(cell);
    if (field && header[field] === undefined) {
      header[field] = index;
    }
  });
  return Object.keys(header).length >= 2 && (header.productCode !== undefined || header.productName !== undefined) ? header : null;
}

function headerFieldName(cell: string) {
  const key = normalizePasteText(cell);
  const aliases: Record<string, string> = {
    productcode: "productCode",
    productno: "productCode",
    product: "productCode",
    code: "productCode",
    商品编码: "productCode",
    商品代码: "productCode",
    商品编号: "productCode",
    物料编码: "productCode",
    编码: "productCode",
    商品名称: "productName",
    商品名: "productName",
    名称: "productName",
    物料名称: "productName",
    规格型号: "spec",
    规格: "spec",
    型号: "spec",
    spec: "spec",
    仓库编码: "warehouseCode",
    仓库代码: "warehouseCode",
    仓库编号: "warehouseCode",
    warehousecode: "warehouseCode",
    仓库: "warehouseName",
    仓库名称: "warehouseName",
    数量: "qty",
    qty: "qty",
    quantity: "qty",
    单价: "unitPrice",
    价格: "unitPrice",
    unitprice: "unitPrice",
    price: "unitPrice"
  };
  return aliases[key] ?? "";
}

function cellByHeader(cells: string[], header: Record<string, number> | null, field: string, fallbackIndex: number) {
  if (header && header[field] !== undefined) {
    return cells[header[field]]?.trim() ?? "";
  }
  return fallbackIndex >= 0 ? cells[fallbackIndex]?.trim() ?? "" : "";
}

function matchProduct(productToken: string, productName: string, productSpec: string, products: MasterOption[]): { product?: MasterOption; candidates: MasterOption[] } {
  const code = productToken.trim();
  const name = (productName || productToken).trim();
  const spec = productSpec.trim();
  const exactCodes = code ? products.filter(option => option.code.trim() === code) : [];
  const exactNames = name ? products.filter(option => option.name.trim() === name
    && (!spec || (option.spec ?? "").trim() === spec)) : [];
  const foldedCodes = code ? products.filter(option => option.code.trim().toLowerCase() === code.toLowerCase()) : [];
  const foldedNames = name ? products.filter(option => option.name.trim().toLowerCase() === name.toLowerCase()
    && (!spec || (option.spec ?? "").trim().toLowerCase() === spec.toLowerCase())) : [];
  for (const matches of [exactCodes, exactNames, foldedCodes, foldedNames]) {
    if (matches.length === 1) return { product: matches[0], candidates: [] };
    if (matches.length > 1) return { candidates: matches };
  }
  return { candidates: [] };
}

function matchMasterOption(token: string, options: MasterOption[]) {
  const value = token.trim();
  if (!value) return undefined;
  for (const matches of [
    options.filter(option => option.code.trim() === value),
    options.filter(option => option.name.trim() === value),
    options.filter(option => option.code.trim().toLowerCase() === value.toLowerCase()),
    options.filter(option => option.name.trim().toLowerCase() === value.toLowerCase())
  ]) {
    if (matches.length === 1) return matches[0];
    if (matches.length > 1) throw new Error(`仓库“${token}”不唯一，请使用准确大小写的唯一编码。`);
  }
  return undefined;
}

function normalizePasteText(value: string | undefined) {
  return String(value ?? "").replace(/原材料/g, "原料").replace(/\s+/g, "").replace(/[（）()【】[\]]/g, "").replace(/[/_.-]/g, "").toLowerCase();
}


function activeEntryPasteConflict(pending: PendingEntryPaste | null) {
  if (!pending) {
    return undefined;
  }
  return pending.conflicts.find((conflict) => !conflict.selectedCode) ?? pending.conflicts[0];
}

function moveEntryPasteCandidateForConflict(conflict: EntryPasteConflict, delta: number) {
  const maxIndex = conflict.candidates.length - 1;
  const currentIndex = Math.min(Math.max(conflict.activeIndex ?? 0, 0), maxIndex);
  conflict.activeIndex = Math.min(Math.max(currentIndex + delta, 0), maxIndex);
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

function selectorIdForLine(lineIndex: number, field: "product" | "warehouse") {
  return `sales-out-line-${lineIndex}-${field}`;
}

function masterSelectorListKey(type: string) {
  const listKeyByType: Record<string, string> = {
    customer: "customer-master-list",
    product: "product-master-list",
    warehouse: "warehouse-master-selector"
  };
  return listKeyByType[type] ?? "product-master-list";
}

function masterSelectorLabel(type: string) {
  const labelByType: Record<string, string> = {
    customer: "客户",
    product: "商品",
    warehouse: "仓库"
  };
  return labelByType[type] ?? "资料";
}

async function focusFormField(testId: string) {
  await nextTick();
  const input = document.querySelector<HTMLInputElement>(`[data-testid="${testId}"]`);
  input?.focus();
  input?.select();
}

async function focusLineCell(lineIndex: number, cell: "product" | "warehouse" | "qty" | "price") {
  await nextTick();
  const suffix = lineIndex === 0 ? "" : `-${lineIndex + 1}`;
  const testId = cell === "product"
    ? `sales-out-line-product${suffix}`
    : cell === "warehouse"
    ? `sales-out-line-warehouse${suffix}`
    : cell === "qty"
    ? `sales-out-line-qty${suffix}`
    : `sales-out-line-price${suffix}`;
  const input = document.querySelector<HTMLInputElement>(`[data-testid="${testId}"]`);
  input?.focus();
  input?.select();
}

function focusNextAfterSelector(selectorId: string) {
  if (selectorId.endsWith("-party")) {
    void focusFormField("sales-out-bill-date");
    return;
  }
  void focusAfterEntrySelector(selectorId);
}

function lineIndexFromSelector(selectorId: string) {
  const match = selectorId.match(/-line-(\d+)-/);
  return match ? Number(match[1]) : 0;
}

async function scrollHighlightedSourceLineIntoView(sourceLineNo: number) {
  await nextTick();
  const target = document.querySelector<HTMLElement>(`.entry-table tr[data-line-no="${sourceLineNo}"]`);
  target?.scrollIntoView({ block: "center", behavior: "smooth" });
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

function applyLifecycleLocal(action: LifecycleDocumentAction, lineNo: number | null, form?: OrderForm) {
  if (!form) {
    return;
  }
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
      }
      if (action === "freeze" || action === "unfreeze") {
        line.lineFrozenStatus = action === "freeze" ? "FROZEN" : "NORMAL";
      }
    }
    return;
  }
  if (action === "close" || action === "unclose") {
    form.closeStatus = action === "close" ? "CLOSED" : "OPEN";
    form.lines.forEach((line) => { line.lineCloseStatus = form.closeStatus; });
  }
  if (action === "freeze" || action === "unfreeze") {
    form.frozenStatus = action === "freeze" ? "FROZEN" : "NORMAL";
    form.lines.forEach((line) => { line.lineFrozenStatus = form.frozenStatus; });
  }
}

function zeroReasonTestId(lineNo: number) {
  return lineNo === 1 ? "entry-zero-reason" : `entry-zero-reason-${lineNo}`;
}
