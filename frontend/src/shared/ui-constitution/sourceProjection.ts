import { isPositive, sumDecimals } from "./numberFormat.ts";
import type { SourceLine } from "./sourcePickerModel";

export function projectSourceRow(row:Record<string,unknown>, type:string, lineId:string, quantityField="remainingQty"): SourceLine {
  const billNo = String(row.billNo ?? row.sourceSalesOrderNo ?? "");
  const remaining = String(row[quantityField] ?? "");
  const original = String((type === "product-in" ? row.taskQty : undefined) ??
    row.sourceQty ?? row.issueQty ?? row.requiredQty ?? row.taskQty ?? row.orderQty ?? "");
  const pushed = String(executedQuantity(row, type) ?? row.pushedQty ??
    (isPositive(original) && (isPositive(remaining) || /^0+(?:\.0+)?$/.test(remaining))
      ? sumDecimals([original, "-" + remaining]) : ""));
  const due = String(row.planDeliveryDate ?? row.needDate ?? row.deliveryDate ?? "");
  // Production tasks have no trading party. Their lines share the source document boundary.
  const trade = /^(?:sales-|purchase(?:-|$)|delivery-notice)/.test(type);
  const partyId = String(row.customerCode ?? row.supplierCode ?? (trade ? "" : billNo)).trim();
  return { type, documentId:billNo, lineId, billNo, partyId,
    lineNo: String(row.lineNo ?? row.parentLineNo ?? row.sourceLineNo ?? row.sourceSalesOrderLineNo ?? ""),
    warehouse: [row.warehouseCode ?? row.sourceWarehouseCode, row.warehouseName ?? row.warehouse].filter(Boolean).join(" "),
    pending: String(row.pickingQty ?? row.pendingQty ?? row.pending ?? ""),
    packed: String(row.packedQty ?? row.packed ?? ""),
    partyName:String(row.customer ?? row.supplier ?? row.supplierName ?? row.department ?? partyId),
    currency:String(row.currencyCode ?? row.currency ?? (trade ? "" : "本位币")).trim().toUpperCase(), remaining, original, pushed, due,
    material:[row.parentLineNo ? "母件行 #" + row.parentLineNo : "",row.productCode,row.productName,row.spec].filter(Boolean).join(" "),
    urgent:row.urgent === true || (!!due && Date.parse(due+"T23:59:59") < Date.now()),
    version:JSON.stringify(Object.keys(row).sort().map(key => [key,row[key]])) };
}

// The same source can expose several independent counters, including zero returns.
function executedQuantity(row: Record<string, unknown>, type: string) {
  switch (type) {
    case "purchase": return row.orderedQty ?? row.receivedQty;
    case "purchase-in":
    case "outsourcing-receipt": return row.receivedQty;
    case "purchase-return":
    case "sales-return":
    case "material-return":
    case "outsourcing-return": return row.returnedQty;
    case "sales-order": return row.orderedQty ?? row.convertedQty;
    case "delivery-notice": return row.noticedQty ?? row.shippedQty;
    case "sales-out": return row.shippedQty;
    case "material-issue":
    case "outsourcing-issue": return row.issuedQty;
    case "product-in": return row.completedQty;
    case "material-scrap":
    case "outsourcing-scrap": return row.scrappedQty;
    case "sales": return row.allocatedQty;
  }
}
