import { formatNumber, type NumberKind } from "../../shared/ui-constitution/numberFormat";

type Numeric = string | number | bigint | null | undefined;
export function formatQty(value: Numeric) {
  return formatNumber(String(value ?? ""));
}

export function formatAmount(value: Numeric) {
  return formatNumber(String(value ?? ""), "amount");
}

// Only semantic number fields are eligible. Never reformat numeric-looking codes, dates or versions.
function numberKind(field: string): NumberKind | undefined {
  if (/(?:amount|priceTaxTotal|totalCost)$/i.test(field)) return "amount";
  if (/(?:unitPrice|price|unitCost)$/i.test(field)) return "unitPrice";
  if (/taxRate$/i.test(field)) return "taxRate";
  if (/lossRate$/i.test(field)) return "lossRate";
  if (/(?:qty|quantity|weight|unitUsage|qtyOnHandAfter|stockOnHand|stockReserved|stockAvailable|stockInTransit)$/i.test(field)) return "quantity";
}

export function displayField(field: string, value: unknown) {
  const text = String(value ?? "");
  const kind = numberKind(field.replace(/Text$/, ""));
  return kind ? formatNumber(text, kind) : text;
}

export function backendStatusLabel(status: string | undefined) {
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
