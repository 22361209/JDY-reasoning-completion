import { PERMISSIONS } from "../../../shared/standards/permissions/permissionCatalog.generated.ts";
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import { initialPurchaseReturnForm } from "../../../app/documentModel";
import { fetchDocumentDetail, type DocumentDetail } from "../../../services/documentApi";
import {
  fetchPurchaseReturnReplenishment, reviewPurchaseReturnReplenishment,
  replenishmentStatusLabel, type PurchaseReturnReplenishmentPreview
} from "../../../services/purchaseReturnReplenishmentApi";
import { useSessionStore } from "../../../stores/session";
import { useDocumentModule } from "../../documents/useDocumentModule";

export function usePurchaseReturnDocument(options: Parameters<typeof useDocumentModule>[1] & { isLocked: () => boolean }) {
  const document = useDocumentModule({
    documentType: "purchaseReturn",
    saveType: "purchaseReturn",
    outputType: "purchaseReturn",
    title: "采购退货单",
    testPrefix: "purchase-return",
    partyKind: "supplier",
    partyLabel: "供应商",
    auditPermission: PERMISSIONS.PURCHASE_RETURN_AUDIT,
    billPrefix: "CGTH",
    defaultDepartment: "采购部",
    defaultPartyCode: "",
    defaultUnitPrice: null,
    showTaxColumns: true,
    sourceTraceType: "purchaseIn",
    reversible: true,
    reloadAfterLifecycle: true,
    allowDraftDelete: true,
    initialForm: initialPurchaseReturnForm,
    riskySummaryTitle: "采购退货单",
    reverseImpact: "反审核将冲销采购退货库存流水、补回库存，并撤回本单已恢复的原订单可入库额度。若额度已被补齐入库使用，须先反审核相应补齐入库单。",
    redReverseImpact: "采购退货单首版不启用红冲，请使用反审核或作废处理草稿。"
  }, options);

  const session = useSessionStore();
  const contextRevision = ref(0);
  const preview = shallowRef<PurchaseReturnReplenishmentPreview | null>(null);
  const previewBusy = ref(false);
  const reviewBusy = ref(false);
  const documentLoading = ref(false);
  const dialogOpen = ref(false);
  const error = ref("");
  const notice = ref("");
  const reason = ref("");
  const needsPreview = ref(false);
  let requestSeq = 0;
  let loadSeq = 0;
  let disposed = false;
  let previewController: AbortController | undefined;
  const sessionContext = computed(() => JSON.stringify([session.accountSetId.value, session.masterDataSessionKey.value]));
  const documentSession = ref(sessionContext.value);
  const requestContext = computed(() => JSON.stringify([
    sessionContext.value, contextRevision.value, document.form.billNo, document.form.version,
    document.form.status, document.form.closeStatus, document.form.frozenStatus
  ]));
  const busy = computed(() => document.writing.value || previewBusy.value || reviewBusy.value || documentLoading.value);
  const canOpen = computed(() => Boolean(document.form.billNo) && !busy.value
    && documentSession.value === sessionContext.value
    && options.hasPermission(PERMISSIONS.PURCHASE_RETURN_AUDIT) && !options.isLocked());
  const canConfirm = computed(() => Boolean(preview.value?.canConfirm && preview.value.snapshotToken)
    && preview.value?.status === "LEGACY_PENDING" && !busy.value && !needsPreview.value
    && document.form.status === "AUDITED" && !options.isDirty?.()
    && documentSession.value === sessionContext.value
    && options.hasPermission(PERMISSIONS.PURCHASE_RETURN_AUDIT) && !options.isLocked());
  const statusLabel = computed(() => replenishmentStatusLabel(preview.value?.status));

  function resetContext() {
    requestSeq += 1;
    previewController?.abort();
    preview.value = null;
    previewBusy.value = false;
    reviewBusy.value = false;
    dialogOpen.value = false;
    error.value = "";
    notice.value = "";
    reason.value = "";
    needsPreview.value = false;
  }

  async function refreshPreview() {
    if (reviewBusy.value || documentLoading.value || !document.form.billNo
      || documentSession.value !== sessionContext.value || !options.hasPermission(PERMISSIONS.PURCHASE_RETURN_AUDIT)) return;
    const context = requestContext.value;
    const seq = ++requestSeq;
    const billNo = document.form.billNo;
    previewController?.abort();
    previewController = new AbortController();
    previewBusy.value = true;
    needsPreview.value = true;
    error.value = "";
    const result = await fetchPurchaseReturnReplenishment(billNo, previewController.signal);
    if (disposed || seq !== requestSeq || context !== requestContext.value) return;
    previewBusy.value = false;
    if (!result.ok || !result.data) {
      preview.value = null;
      error.value = result.message;
      return;
    }
    preview.value = result.data;
    needsPreview.value = false;
  }

  async function openReplenishment() {
    if (!canOpen.value) return;
    dialogOpen.value = true;
    notice.value = "";
    if (options.isDirty?.()) {
      error.value = "请先保存当前修改，再复核原单补齐。";
      needsPreview.value = true;
      return;
    }
    await refreshPreview();
  }

  function closeReplenishment() {
    if (reviewBusy.value) return;
    requestSeq += 1;
    previewController?.abort();
    previewBusy.value = false;
    if (preview.value) preview.value = { ...preview.value, snapshotToken: null, canConfirm: false };
    dialogOpen.value = false;
  }

  async function confirmReplenishment() {
    const current = preview.value;
    if (!canConfirm.value || !current?.snapshotToken) return;
    if (!reason.value.replace(/[\s\u001c-\u001f\u200b-\u200d]/gu, "")) {
      error.value = "请填写复核说明，记录已核对的来源与恢复数量。";
      return;
    }
    const context = requestContext.value;
    const sessionKey = sessionContext.value;
    const seq = ++requestSeq;
    const snapshotToken = current.snapshotToken;
    return document.runLifecycle(async () => {
      reviewBusy.value = true;
      try {
        error.value = "";
        const result = await reviewPurchaseReturnReplenishment(current.billNo, {
          documentId: current.billId, expectedVersion: current.expectedVersion, snapshotToken, reason: reason.value.trim()
        });
        if (disposed || seq !== requestSeq || context !== requestContext.value) return;
        // Any uncertain or rejected submission requires a fresh server preview before another confirmation.
        needsPreview.value = true;
        preview.value = null;
        document.versionConflict.value = Boolean(result.versionConflict);
        if (!result.ok || !result.data) {
          error.value = `${result.message} 请重新预览并核对后再确认。`;
          return;
        }
        preview.value = result.data;
        const detail = await fetchDocumentDetail("purchaseReturn", current.billNo);
        if (disposed || seq !== requestSeq || context !== requestContext.value) return;
        if (!detail.ok || !detail.data) {
          notice.value = "复核已完成并记录。";
          error.value = `单据详情刷新失败：${detail.message || "请重新打开本单核对结果。"}`;
          return;
        }
        document.applyDetail(detail.data, "历史退货复核已完成，原订单可继续入库数量已更新。");
        dialogOpen.value = false;
        reason.value = "";
        reviewBusy.value = false;
        await nextTick();
        if (!disposed && sessionContext.value === sessionKey && document.form.billNo === current.billNo
          && requestContext.value === context) {
          await refreshPreview();
        }
      } finally {
        reviewBusy.value = false;
      }
    });
  }

  // Public document loads also reject late responses after a tab, account or document switch.
  async function loadByBillNo(billNo: string, loadedMessage = "") {
    document.invalidateDocumentRequest();
    const seq = ++loadSeq;
    const sessionKey = sessionContext.value;
    documentLoading.value = true;
    contextRevision.value += 1;
    resetContext();
    const detail = await fetchDocumentDetail("purchaseReturn", billNo);
    if (disposed || seq !== loadSeq || sessionKey !== sessionContext.value) return false;
    if (!detail.ok || !detail.data) {
      documentLoading.value = false;
      error.value = detail.message || "采购退货单读取失败。";
      return false;
    }
    documentSession.value = sessionKey;
    document.applyDetail(detail.data, loadedMessage);
    await nextTick();
    if (seq === loadSeq && sessionKey === sessionContext.value) {
      documentLoading.value = false;
      await refreshPreview();
    }
    return true;
  }

  function applyDetail(detail: DocumentDetail, loadedMessage = "", sourceLineNo: number | null = null) {
    loadSeq += 1;
    documentLoading.value = false;
    documentSession.value = sessionContext.value;
    contextRevision.value += 1;
    return document.applyDetail(detail, loadedMessage, sourceLineNo);
  }

  function startNew() {
    loadSeq += 1;
    documentLoading.value = false;
    documentSession.value = sessionContext.value;
    contextRevision.value += 1;
    return document.startNew();
  }

  watch(requestContext, () => {
    resetContext();
    void refreshPreview();
  }, { flush: "post", immediate: true });
  watch(() => JSON.stringify(session.permissionCodes.value), () => {
    loadSeq += 1;
    documentLoading.value = false;
    resetContext();
  }, { flush: "sync" });
  watch(sessionContext, () => { resetContext(); loadSeq += 1; documentLoading.value = false; documentSession.value = ""; }, { flush: "sync" });
  onBeforeUnmount(() => { disposed = true; loadSeq += 1; resetContext(); });

  return {
    ...document, loadByBillNo, applyDetail, startNew,
    replenishment: preview, replenishmentBusy: busy, replenishmentReviewBusy: reviewBusy,
    replenishmentDialogOpen: dialogOpen, replenishmentError: error, replenishmentNotice: notice,
    replenishmentReason: reason, replenishmentNeedsPreview: needsPreview,
    replenishmentStatusLabel: statusLabel, canOpenReplenishment: canOpen, canConfirmReplenishment: canConfirm,
    openReplenishment, closeReplenishment, refreshReplenishment: refreshPreview, confirmReplenishment
  };
}
