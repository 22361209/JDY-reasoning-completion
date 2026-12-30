import { resolveDocumentStatus } from "../shared/standards/status/statusRegistry.ts";
import type { DocumentType } from "../services/documentApi";

export interface DocumentLifecyclePolicy {
  type: DocumentType;
  closeFreezeAllowed: boolean;
  lineCloseFreezeAllowed: boolean;
  redReverseAllowed: boolean;
  voidAllowed: boolean;
}

const DEFAULT_FACT_POLICY: Omit<DocumentLifecyclePolicy, "type"> = {
  closeFreezeAllowed: false,
  lineCloseFreezeAllowed: false,
  redReverseAllowed: false,
  voidAllowed: true
};

const lifecyclePolicyByType: Record<DocumentType, Omit<DocumentLifecyclePolicy, "type">> = {
  salesQuote: DEFAULT_FACT_POLICY,
  salesOrder: { closeFreezeAllowed: true, lineCloseFreezeAllowed: true, redReverseAllowed: false, voidAllowed: true },
  deliveryNotice: { closeFreezeAllowed: true, lineCloseFreezeAllowed: true, redReverseAllowed: false, voidAllowed: true },
  salesOut: { closeFreezeAllowed: false, lineCloseFreezeAllowed: false, redReverseAllowed: true, voidAllowed: true },
  salesReturn: DEFAULT_FACT_POLICY,
  purchaseOrder: { closeFreezeAllowed: true, lineCloseFreezeAllowed: true, redReverseAllowed: false, voidAllowed: true },
  purchaseIn: { closeFreezeAllowed: false, lineCloseFreezeAllowed: false, redReverseAllowed: true, voidAllowed: true },
  purchaseReturn: DEFAULT_FACT_POLICY,
  productionTask: { closeFreezeAllowed: true, lineCloseFreezeAllowed: true, redReverseAllowed: false, voidAllowed: true },
  materialReturn: { closeFreezeAllowed: false, lineCloseFreezeAllowed: false, redReverseAllowed: false, voidAllowed: true },
  materialIssue: { closeFreezeAllowed: false, lineCloseFreezeAllowed: false, redReverseAllowed: true, voidAllowed: true },
  materialScrap: { closeFreezeAllowed: false, lineCloseFreezeAllowed: false, redReverseAllowed: false, voidAllowed: true },
  productIn: { closeFreezeAllowed: false, lineCloseFreezeAllowed: false, redReverseAllowed: true, voidAllowed: true },
  otherStockIn: DEFAULT_FACT_POLICY,
  otherStockOut: DEFAULT_FACT_POLICY,
  stockTransfer: DEFAULT_FACT_POLICY,
  stockCount: DEFAULT_FACT_POLICY,
  stockCountGain: DEFAULT_FACT_POLICY,
  stockCountLoss: DEFAULT_FACT_POLICY,
};

const normalizedStatusByText: Record<string, string> = {
  DRAFT: "DRAFT",
  AUDITED: "AUDITED",
  REVERSED: "REVERSED",
  VOID: "VOID",
  VOIDED: "VOID",
  RED_REVERSED: "RED_REVERSED",
  草稿: "DRAFT",
  未审核: "DRAFT",
  已审核: "AUDITED",
  已反审核: "REVERSED",
  已作废: "VOID",
  已红冲: "RED_REVERSED"
};

export function lifecyclePolicyFor(type?: DocumentType | null): DocumentLifecyclePolicy | null {
  if (!type) {
    return null;
  }
  return {
    type,
    ...lifecyclePolicyByType[type]
  };
}

export function normalizeBillStatus(value: unknown): string {
  const key = String(value ?? "").trim();
  return normalizedStatusByText[key] ?? key;
}

export function rowBillStatus(row: Record<string, unknown>): string {
  return normalizeBillStatus(row.statusCode ?? row.backendStatus ?? row.rawStatus ?? row.status);
}

export function isDraftBillStatus(row: Record<string, unknown>): boolean {
  return rowBillStatus(row) === "DRAFT";
}

export function isAuditedBillStatus(row: Record<string, unknown>): boolean {
  return rowBillStatus(row) === "AUDITED";
}

export function deliveryDetailHint(listKey: string, detail: boolean) {
  return detail && listKey === "delivery-notice-form-list"
    ? "明细行仅显示主审核状态，关闭/冻结限制请切换单据视图或打开详情查看" : undefined;
}

// Read the independent document flags without changing the row used by filters or exports.
export function documentLifecycleStatusLabelForRow(row: Record<string, unknown>, field: string, documentType?: string): string {
  if (field !== "status") return documentLifecycleStatusLabel(row[field]);
  // Execution summaries (e.g. production picking progress) are already complete.
  const main = normalizeBillStatus(row.status);
  if (!["DRAFT", "AUDITED", "REVERSED", "VOID", "RED_REVERSED"].includes(main))
    return documentLifecycleStatusLabel(row.status);
  const close = row.closeStatus ?? (row.closed === true ? "CLOSED" : undefined);
  const frozen = row.frozenStatus ?? (row.frozen === true ? "FROZEN" : undefined);
  return resolveDocumentStatus(documentLifecycleStatusLabel(main, close, frozen, row.closeMode, documentType)).label;
}

export function documentLifecycleStatusLabel(status: unknown, closeStatus?: unknown, frozenStatus?: unknown, closeMode?: unknown, documentType?: string): string {
  const main = normalizeBillStatus(status);
  const labels = [main ? resolveDocumentStatus(main).label : ""];
  if (closeStatus === "CLOSED") {
    if (closeMode === "AUTO") {
      labels.push("自动关闭");
    } else if (closeMode === "MANUAL") {
      labels.push("手动关闭");
    } else {
      labels.push(documentType === "salesOrder" ? "历史已关闭" : "已关闭");
    }
  }
  if (frozenStatus === "FROZEN") {
    labels.push("已冻结");
  }
  return labels.filter(Boolean).join(" / ");
}
