import { PERMISSIONS } from "../../../shared/standards/permissions/permissionCatalog.generated.ts";
import { useReadChannel } from "../../master-data/useReadChannel";
import { validBatchQuantity } from "../../entry/useEntryPaste";
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { initialStockCountForm } from "../../../app/documentModel";
import type { OrderLineForm } from "../../../app/documentModel";
import { fetchStockCountBookQuantity, previewStockCountRecount, submitStockCountRecount, type StockCountRecountPreview } from "../../../services/documentApi";
import { useSessionStore } from "../../../stores/session";
import { useDocumentModule } from "../../documents/useDocumentModule";

export function useStockCountDocument(options: Parameters<typeof useDocumentModule>[1]) {
  const document = useDocumentModule({
    documentType: "stockCount",
    saveType: "stockCount",
    title: "盘点单",
    testPrefix: "stock-count",
    partyKind: "supplier",
    partyLabel: "盘点仓",
    auditPermission: PERMISSIONS.INVENTORY_STOCK_COUNT_AUDIT,
    billPrefix: "PD",
    defaultDepartment: "仓储部",
    defaultPartyCode: "",
    defaultUnitPrice: 0,
    executionQtyLabel: "账面基准",
    remainingQtyLabel: "差异",
    reversible: true,
    initialForm: initialStockCountForm,
    riskySummaryTitle: "盘点单",
    redReverseImpact: "盘点单第一版不做红冲，差异调整通过下推盘盈/盘亏草稿处理。",
    reverseImpact: "盘点单本身不动库存；存在任何历史盘盈或盘亏单时，不能反审核或原地重新盘点。"
  }, options);

  const activeRequestByLine = new WeakMap<OrderLineForm, number>();
  const lastReferenceByLine = new WeakMap<OrderLineForm, string>();
  const pendingTimerByLine = new WeakMap<OrderLineForm, number>();
  const pendingTimers = new Set<number>();
  let displayedBookQuantityMessage = "";
  let disposed = false;
  const session = useSessionStore();
  const requestContext = computed(() => JSON.stringify([
    session.accountSetId.value, session.masterDataSessionKey.value,
    document.stockCountContextRevision.value, document.form.documentId,
    document.form.billNo, document.form.version
  ]));
  const recountOpen = ref(false);
  const previewRead = useReadChannel(15_000);
  const recountBusy = ref(false);
  const recountStep = ref<"review" | "input">("review");
  const recountPreview = ref<StockCountRecountPreview | null>(null);
  const recountQuantities = ref<Record<string, string>>({});
  const recountError = ref("");
  const recountNeedsPreview = ref(false);
  let recountRequestSeq = 0;
  let previewFormContents = "";
  const canRecount = computed(() => document.isDraft.value && Boolean(document.form.documentId)
    && document.form.hasDownstream === false
    && document.form.expectedAccountSetId === session.accountSetId.value
    && options.hasPermission(PERMISSIONS.INVENTORY_STOCK_COUNT_AUDIT));
  const baselineWarnings = computed(() => document.form.lines.flatMap((line, index) => {
    if (line.baselineStatus === "CHANGED") return [`第 ${index + 1} 行 ${line.productCode} / ${line.warehouseCode} 的库存已变化，请重新盘点。`];
    if (line.baselineStatus === "UNKNOWN") return [`第 ${index + 1} 行 ${line.productCode} / ${line.warehouseCode} 缺少历史基准信息，请重新盘点。`];
    return [];
  }));
  const hasBookQuantityErrors = computed(() => document.form.lines.some((line) => Boolean(line.stockCountBookQuantityError)));

  function retryBookQuantities() {
    document.form.lines.filter((line) => line.stockCountBookQuantityError).forEach(scheduleBookQuantityRefresh);
  }

  function closeRecount() {
    previewRead.cancel();
    recountRequestSeq += 1;
    recountOpen.value = false;
    recountBusy.value = false;
    recountPreview.value = null;
    recountQuantities.value = {};
    recountError.value = "";
    recountNeedsPreview.value = false;
  }

  async function openRecount() {
    if (previewRead.loading.value || recountBusy.value || document.stockCountBusy.value) return;
    if (options.isDirty?.()) {
      document.message.value = "请先保存当前修改，再重新盘点；未保存的实盘、备注和行调整会保留。";
      return;
    }
    if (!canRecount.value) {
      document.message.value = document.form.hasDownstream
        ? "已有历史盘盈或盘亏单，不能原地重新盘点。请保留原单并新增盘点单。"
        : "请先保存并打开可编辑的盘点草稿，再重新盘点。";
      return;
    }
    const context = requestContext.value;
    const contents = JSON.stringify(document.form);
    const seq = ++recountRequestSeq;
    recountOpen.value = true;
    recountStep.value = "review";
    recountPreview.value = null;
    recountQuantities.value = {};
    recountError.value = "";
    recountNeedsPreview.value = false;
    await previewRead.run(signal => previewStockCountRecount(document.form.billNo, {
      documentId: document.form.documentId!,
      version: document.form.version ?? "",
      expectedAccountSetId: document.form.expectedAccountSetId ?? ""
    }, signal), result => {
      if (disposed || seq !== recountRequestSeq || context !== requestContext.value) return;
      if (contents !== JSON.stringify(document.form) || options.isDirty?.()) {
        recountError.value = "预览期间单据已修改，请关闭窗口、保存修改后重新预览。";
        recountNeedsPreview.value = true;
        return;
      }
      if (!result.ok || !result.data) {
        recountError.value = result.message || "重新盘点预览失败，请核对单据后重新预览。";
        recountNeedsPreview.value = true;
        return;
      }
      const preview = result.data;
      if (preview.documentId !== document.form.documentId || preview.version !== document.form.version
        || preview.expectedAccountSetId !== document.form.expectedAccountSetId) {
        recountError.value = "盘点单版本或账套已变化，请关闭窗口并重新打开单据。";
        recountNeedsPreview.value = true;
        return;
      }
      recountPreview.value = preview;
      previewFormContents = contents;
      recountQuantities.value = Object.fromEntries(preview.lines.map((line) => [line.lineId, ""]));
    }, error => {
      if (disposed || seq !== recountRequestSeq || context !== requestContext.value) return;
      recountError.value = error instanceof Error ? error.message : "读取失败，请重试。";
      recountNeedsPreview.value = true;
    });
  }

  function enterRecountQuantities() {
    if (!recountPreview.value || recountBusy.value || recountNeedsPreview.value) return;
    recountStep.value = "input";
  }

  async function confirmRecount() {
    const preview = recountPreview.value;
    if (!preview || recountBusy.value || recountNeedsPreview.value || recountStep.value !== "input") return;
    if (previewFormContents !== JSON.stringify(document.form) || options.isDirty?.()) {
      recountError.value = "单据已修改，请关闭窗口、保存修改后重新预览。";
      recountNeedsPreview.value = true;
      return;
    }
    const missing = preview.lines.find((line) => {
      const value = recountQuantities.value[line.lineId]?.trim() ?? "";
      return !validBatchQuantity(value,"stockCount");
    });
    if (missing) {
      recountError.value = `请重新输入 ${missing.productCode} / ${missing.warehouseCode} 的实盘数量（非负，最多14位整数、4位小数）。`;
      return;
    }
    const context = requestContext.value;
    const seq = ++recountRequestSeq;
    recountBusy.value = true;
    recountError.value = "";
    const result = await submitStockCountRecount(preview.billNo, {
      documentId: preview.documentId,
      version: preview.version,
      expectedAccountSetId: preview.expectedAccountSetId,
      lines: preview.lines.map((line) => ({
        lineId: line.lineId,
        candidate: line.candidate,
        countedQty: recountQuantities.value[line.lineId]!.trim()
      }))
    });
    if (disposed || seq !== recountRequestSeq || context !== requestContext.value) return;
    recountBusy.value = false;
    if (previewFormContents !== JSON.stringify(document.form) || options.isDirty?.()) {
      recountError.value = "提交期间单据已修改，已保留当前编辑。请关闭窗口并核对已保存单据。";
      recountNeedsPreview.value = true;
      return;
    }
    if (!result.ok) {
      recountError.value = `${result.message || "重新盘点提交失败。"} 请重新预览并再次核对实盘数量。`;
      recountNeedsPreview.value = true;
      return;
    }
    closeRecount();
    await document.loadByBillNo(preview.billNo, "重新盘点已保存，仍为草稿；审核时将再次核对库存。");
  }

  function reconcileBookQuantityErrors() {
    const errors = document.form.lines
      .map((line) => String(line.stockCountBookQuantityError ?? "").trim())
      .filter(Boolean);
    if (errors.length > 0) {
      const nextMessage = errors.length === 1
        ? errors[0]
        : `${errors[0]}（另有 ${errors.length - 1} 行账面数量查询失败）`;
      displayedBookQuantityMessage = nextMessage;
      document.message.value = nextMessage;
      return;
    }
    if (displayedBookQuantityMessage && document.message.value === displayedBookQuantityMessage) {
      document.message.value = "";
    }
    displayedBookQuantityMessage = "";
  }

  function clearBookQuantityError(line: OrderLineForm) {
    line.stockCountBookQuantityError = undefined;
    reconcileBookQuantityErrors();
  }

  function updateDifference(line: OrderLineForm) {
    line.remainingQty = numericQty(line.qty) - numericQty(line.executedQty);
  }

  async function refreshBookQuantity(line: OrderLineForm, expectedReference = lineReference(line)) {
    if (disposed || !document.isDraft.value || document.form.expectedAccountSetId !== session.accountSetId.value
      || !document.form.lines.includes(line) || lineReference(line) !== expectedReference) {
      return;
    }
    if (!line.productCode.trim() || !line.warehouseCode.trim()) {
      activeRequestByLine.set(line, (activeRequestByLine.get(line) ?? 0) + 1);
      line.stockCountBookQuantityPending = false;
      clearBookQuantityError(line);
      line.stockCountCandidate = undefined;
      line.executedQty = 0;
      updateDifference(line);
      return;
    }
    const requestSeq = (activeRequestByLine.get(line) ?? 0) + 1;
    activeRequestByLine.set(line, requestSeq);
    const requestedProductCode = line.productCode.trim();
    const requestedWarehouseCode = line.warehouseCode.trim();
    const context = requestContext.value;
    const result = await fetchStockCountBookQuantity(
      undefined,
      requestedProductCode,
      requestedWarehouseCode,
      document.form.documentId ? document.form.billNo : undefined
    );
    if (
      activeRequestByLine.get(line) !== requestSeq
      || context !== requestContext.value
      || disposed
      || !document.form.lines.includes(line)
      || line.productCode.trim() !== requestedProductCode
      || line.warehouseCode.trim() !== requestedWarehouseCode
    ) {
      return;
    }
    if (!result.ok || !result.data) {
      const message = result.message || "盘点账面数量查询失败。";
      line.stockCountBookQuantityPending = false;
      line.stockCountBookQuantityError = message;
      reconcileBookQuantityErrors();
      return;
    }
    line.stockCountBookQuantityPending = false;
    clearBookQuantityError(line);
    line.executedQty = numericQty(result.data.bookQuantity);
    line.stockCountCandidate = result.data.candidate;
    line.lineId = result.data.lineId;
    line.baselineStatus = result.data.baselineStatus;
    line.baselineCapturedAt = result.data.capturedAt;
    updateDifference(line);
  }

  function scheduleBookQuantityRefresh(line: OrderLineForm) {
    clearLineTimer(line);
    activeRequestByLine.set(line, (activeRequestByLine.get(line) ?? 0) + 1);
    line.lineId = undefined;
    line.baselineStatus = undefined;
    line.baselineCapturedAt = undefined;
    if (!document.isDraft.value || document.form.expectedAccountSetId !== session.accountSetId.value) {
      line.stockCountBookQuantityPending = false;
      return;
    }
    clearBookQuantityError(line);
    if (!line.productCode.trim() || !line.warehouseCode.trim()) {
      line.stockCountBookQuantityPending = false;
      line.stockCountCandidate = undefined;
      line.executedQty = 0;
      updateDifference(line);
      return;
    }
    line.stockCountBookQuantityPending = true;
    line.executedQty = 0;
    updateDifference(line);
    const expectedReference = lineReference(line);
    const timer = window.setTimeout(() => {
      pendingTimerByLine.delete(line);
      pendingTimers.delete(timer);
      void refreshBookQuantity(line, expectedReference);
    }, 120);
    pendingTimerByLine.set(line, timer);
    pendingTimers.add(timer);
  }

  function clearLineTimer(line: OrderLineForm) {
    const timer = pendingTimerByLine.get(line);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      pendingTimers.delete(timer);
      pendingTimerByLine.delete(line);
    }
  }

  watch(
    () => document.form.lines.map((line) => lineReference(line)),
    () => {
      document.form.lines.forEach((line) => {
        const reference = lineReference(line);
        const previousReference = lastReferenceByLine.get(line);
        if (previousReference === reference) {
          return;
        }
        lastReferenceByLine.set(line, reference);
        if (
          previousReference === undefined
          && line.lineNo !== undefined
          && line.stockCountBookQuantityPending !== true
        ) {
          return;
        }
        scheduleBookQuantityRefresh(line);
      });
      reconcileBookQuantityErrors();
    },
    { immediate: true }
  );

  watch(requestContext, () => {
    closeRecount();
    pendingTimers.forEach((timer) => window.clearTimeout(timer));
    pendingTimers.clear();
    document.form.lines.forEach((line) => {
      clearLineTimer(line);
      activeRequestByLine.set(line, (activeRequestByLine.get(line) ?? 0) + 1);
      if (line.stockCountBookQuantityPending) {
        line.stockCountBookQuantityPending = false;
        line.stockCountBookQuantityError = "盘点账面查询已过期，请重试账面查询。";
      }
    });
  }, { flush: "sync" });

  watch(
    () => document.form.lines.map((line) => [line.qty, line.executedQty]),
    () => document.form.lines.forEach(updateDifference),
    { deep: true }
  );

  onBeforeUnmount(() => {
    disposed = true;
    pendingTimers.forEach((timer) => window.clearTimeout(timer));
    pendingTimers.clear();
  });

  return {
    ...document,
    canReverse: computed(() => document.canReverse.value && !document.form.hasDownstream),
    refreshBookQuantity,
    canRecount,
    baselineWarnings,
    hasBookQuantityErrors,
    retryBookQuantities,
    recountOpen,
    recountBusy,
    recountReading: previewRead.loading,
    recountStep,
    recountPreview,
    recountQuantities,
    recountError,
    recountNeedsPreview,
    openRecount,
    closeRecount,
    enterRecountQuantities,
    confirmRecount
  };
}

function lineReference(line: OrderLineForm) {
  return `${line.productId ?? ""}|${line.productCode.trim()}|${line.warehouseCode.trim()}`;
}

function numericQty(value: unknown) {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}
