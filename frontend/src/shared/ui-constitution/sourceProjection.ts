import { isPositive, sumDecimals } from "./numberFormat.ts";
import type { SourceLine } from "./sourcePickerModel";

export function projectSourceRow(row:Record<string,unknown>, type:string, lineId:string, quantityField="remainingQty"): SourceLine {
  const billNo = String(row.billNo ?? row.sourceSalesOrderNo ?? "");
  const remaining = String(row[quantityField] ?? "");
  const original = String(row.sourceQty ?? row.issueQty ?? row.requiredQty ?? row.taskQty ?? row.orderQty ?? "");
  const pushed = String(row.returnedQty ?? row.receivedQty ?? row.issuedQty ?? row.completedQty ?? row.shippedQty ??
    (isPositive(original) && isPositive(remaining) ? sumDecimals([original,"-"+remaining]) : ""));
  const due = String(row.planDeliveryDate ?? row.needDate ?? row.deliveryDate ?? "");
  // Production tasks have no trading party. Their lines share the source document boundary.
  const trade = /^(?:sales-|purchase(?:-|$)|delivery-notice)/.test(type);
  const partyId = String(row.customerCode ?? row.supplierCode ?? (trade ? "" : billNo)).trim();
  return { type, documentId:billNo, lineId, billNo, partyId,
    partyName:String(row.customer ?? row.supplier ?? row.supplierName ?? row.department ?? partyId),
    currency:String(row.currencyCode ?? row.currency ?? (trade ? "" : "本位币")).trim().toUpperCase(), remaining, original, pushed, due,
    material:[row.productCode,row.productName,row.spec].filter(Boolean).join(" "),
    urgent:row.urgent === true || (!!due && Date.parse(due+"T23:59:59") < Date.now()),
    version:JSON.stringify(Object.keys(row).sort().map(key => [key,row[key]])) };
}
