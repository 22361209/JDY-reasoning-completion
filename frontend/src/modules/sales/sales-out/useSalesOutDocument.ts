import { PERMISSIONS } from "../../../shared/standards/permissions/permissionCatalog.generated.ts"
import { computed } from "vue";
import { initialSalesOutForm, type OrderLineForm, type PendingPushLine } from "../../../app/documentModel";
import { hasDocumentPermission } from "../../../app/documentPermissions";
import { sourceError, sourceFx, snapshot } from "../../../app/trade";
import type { SelectableDeliveryNoticeLine } from "../../../services/salesOrderApi";
import { useDocumentModule } from "../../documents/useDocumentModule";

export interface SalesOutPushDownDraft {
  billNo: string;
  sourceOrderNo: string;
  partyCode: string;
  partyId?: string;
  partyName?: string;
  billDate: string;
  currency?: import("../../../services/partnerMaterialPriceApi").CurrencyCode;
  department: string;
  ownerName: string;
  lines: PendingPushLine[];
}

export function useSalesOutDocument(options: Parameters<typeof useDocumentModule>[1]) {
  const document = useDocumentModule({
    documentType: "salesOut", saveType: "salesOut", outputType: "salesOut",
    title: "销售出库单", testPrefix: "sales-out", partyKind: "customer", partyLabel: "客户",
    auditPermission: PERMISSIONS.SALES_OUT_AUDIT, billPrefix: "XSCK", defaultDepartment: "销售部",
    defaultPartyCode: "", defaultUnitPrice: null, showTaxColumns: true, showStockColumns: true,
    sourceTraceType: "salesOrder", sourceLockedLines: true, qtyLabel: "出库数量",
    reversible: true, allowDraftDelete: true, reloadAfterLifecycle: true,
    reverseImpact: "反审核将回补库存并恢复原通知预占，已退货或余量被占用时不能反审核。",
    redReverseImpact: "生成红字出库草稿，审核后回补库存及原通知预占。",
    initialForm: initialSalesOutForm
  }, options);
  const { form, message, canRead, canEdit } = document;
  const showDeliveryNoticeSource = computed(() => form.lines.some(line => line.sourceDeliveryNoticeNo));

  function appendSourceSelectorLines(selectedLines: SelectableDeliveryNoticeLine[]) {
    if (!canEdit.value) return;
    const first = selectedLines[0];
    if (!first) {
      return;
    }
    if (selectedLines.some(source => form.lines.some(line => line.sourceNoticeLineId === source.noticeLineId))) {
      message.value = "本单已选该通知行，请在原行调整出库数量。";
      return false;
    }
    const issue = sourceError(selectedLines, form);
    if (issue) { message.value = issue; return false; }
    form.sourceOrderNo = "";
    form.partyCode = first.customerCode;
    form.partyName = first.customer || form.partyName || "";
    Object.assign(form, sourceFx(first));
    const lines = selectedLines.map(selectableLineToFormLine);
    const starter = form.lines[0];
    if (form.lines.length === 1 && !starter.sourceDeliveryNoticeNo && (!starter.productCode || starter.productCode === "CP-001" && starter.unitPrice == null)) form.lines = lines;
    else form.lines.push(...lines);
    message.value = `已追加 ${selectedLines.length} 行发货通知剩余可出明细`;
    document.markDirty();
    return true;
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

  return { ...document, showDeliveryNoticeSource, traceSourceDeliveryNotice, appendSourceSelectorLines,
    applyPushDownDraft: document.applyInboundPushDownDraft };
}

function stockHint(line: {productCode?:string; warehouseCode?:string; stockAvailable?:string|number}) {
  return {stockProduct:line.productCode, stockWarehouse:line.warehouseCode, stockAvailable:line.stockAvailable};
}

function selectableLineToFormLine(line: SelectableDeliveryNoticeLine): OrderLineForm {
  return {
    sourceNoticeId: line.sourceNoticeId, sourceNoticeLineId: line.noticeLineId, sourceVersion: line.sourceVersion,
    pickingQty: line.pickingQty, packedQty: line.packedQty,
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
    ...snapshot(line), ...stockHint(line), priceSource:"SOURCE",
    amount: line.amount,
    taxInclusiveUnitPrice: line.taxInclusiveUnitPrice,
    taxAmount: line.taxAmount,
    priceTaxTotal: line.priceTaxTotal,
    taxRate: line.taxRate ?? 13,
    customerMaterialCode: String(line.customerMaterialCode ?? ""),
    customerPoNo: String(line.customerPoNo ?? ""), customerOrderNo: String(line.customerOrderNo ?? ""),
    lineRemark: String(line.lineRemark ?? ""),
    planDeliveryDate: String(line.planDeliveryDate ?? ""),
    stockOnHand: line.stockOnHand,
    stockReserved: line.stockReserved,
    stockInTransit: line.stockInTransit
  };
}

function normalizedOptionalInt(value: number | string | undefined) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
}
