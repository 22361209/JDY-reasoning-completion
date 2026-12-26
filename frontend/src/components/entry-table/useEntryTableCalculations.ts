import { formatQty } from "../../modules/shell/formatters";
import { tradeAmounts, money, sumExact } from "../../app/tradeMath";
import type { EntryLine, MasterOption } from "./types";

export function entryLineAmount(line: EntryLine, preview = true) {
  return line.unitPrice==null || line.unitPrice==="" ? "—" : formatEntryPrice(entryLineAmountValue(line, preview));
}

export function entryLineTaxAmount(line: EntryLine, preview = true) {
  return line.unitPrice==null || line.unitPrice==="" ? "—" : formatEntryPrice(entryLineTaxAmountValue(line, preview));
}

export function entryLinePriceTaxTotal(line: EntryLine, preview = true) {
  return line.unitPrice==null || line.unitPrice==="" ? "—" : formatEntryPrice(entryLinePriceTaxTotalValue(line, preview));
}

export function entryLineTaxInclusiveUnitPrice(line: EntryLine, preview = true) {
  return line.unitPrice == null || line.unitPrice === "" ? "—" : String(entryLineTaxInclusiveUnitPriceValue(line, preview));
}

export function entryLineAmountValue(line: EntryLine, preview = true) {
  const persisted = preview ? undefined : numericOrUndefined(line.amount);
  return persisted ?? taxForEntryLine(line).amount;
}

export function entryLineTaxAmountValue(line: EntryLine, preview = true) {
  const persisted = preview ? undefined : numericOrUndefined(line.taxAmount);
  return persisted ?? taxForEntryLine(line).taxAmount;
}

export function entryLinePriceTaxTotalValue(line: EntryLine, preview = true) {
  const persisted = preview ? undefined : numericOrUndefined(line.priceTaxTotal);
  return persisted ?? taxForEntryLine(line).priceTaxTotal;
}

export function entryLineTaxInclusiveUnitPriceValue(line: EntryLine, preview = true) {
  const persisted = preview ? undefined : numericOrUndefined(line.taxInclusiveUnitPrice);
  if (persisted !== undefined) {
    return persisted;
  }
  return taxForEntryLine(line).taxInclusiveUnitPrice;
}

export function taxForEntryLine(line: EntryLine) {
  return tradeAmounts(line.qty, line.unitPrice, line.taxRate, line.taxIncluded);
}

function numericOrUndefined(value: number | string | undefined) {
  return value == null || value === "" ? undefined : String(value);
}

export function entryLineExecutedQty(line: EntryLine) {
  return formatEntryQty(line.executedQty ?? 0);
}

export function entryLineRemainingQty(line: EntryLine) {
  if (line.remainingQty != null) return formatEntryQty(line.remainingQty);
  const executed = String(line.executedQty || 0);
  const remaining = sumExact([line.qty, executed.startsWith("-") ? executed.slice(1) : "-" + executed], 6);
  return formatEntryQty(remaining.startsWith("-") ? "0" : remaining);
}

export function entrySourceLineNo(line: EntryLine) {
  return line.sourceLineNo ? `#${line.sourceLineNo}` : "-";
}

export function entryLineNo(line: EntryLine, index: number) {
  return line.lineNo ?? index + 1;
}

export function formatEntryQty(value: number | string | undefined) {
  return formatQty(value);
}

export function formatEntryPrice(value: number | string | undefined) {
  return money(value);
}

export function formatOptionalWeight(value: number | string | undefined) {
  return formatQty(value);
}

export function entryProductInfo(line: EntryLine, selectorOptions: MasterOption[]) {
  if (line.productName || line.spec || line.unit || line.netWeight || line.grossWeight) {
    return {
      name: line.productName ?? "",
      spec: line.spec ?? "",
      unit: line.unit ?? "",
      netWeight: line.netWeight,
      grossWeight: line.grossWeight
    };
  }
  const product = selectorOptions.find((option) => option.code === line.productCode);
  return product
    ? { name: product.name, spec: product.spec ?? "", unit: product.unit ?? "", netWeight: product.netWeight ?? "", grossWeight: product.grossWeight ?? "" }
    : { name: "", spec: "", unit: "", netWeight: "", grossWeight: "" };
}
