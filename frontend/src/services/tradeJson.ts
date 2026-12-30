// Preserve the original token before JSON.parse rounds large decimal amounts.
const decimals = new Set(["overReceivedQty","receivableWithTolerance","remainingProductQty","netWeight","grossWeight","availableNoticeQty","urgentDirectQty","reshipQty","manualReleasedQty","targetPriceDifference","pickingQty","packedQty","releasedQty","closedShortQty","stockAvailable","completableQty","sourceLimit","total","inFlightDraftQty","value","qty","sourceQty","remainingQty","shippedQty","receivedQty","orderQty","returnQty","inQty","totalAmount","orderAmount","inAmount","returnAmount","netPurchaseAmount","unitPrice","originalUnitPrice","taxInclusiveUnitPrice","taxRate",
  "exchangeRate","amount","taxAmount","priceTaxTotal","baseAmount","baseNetAmount","baseTaxAmount"]);
export function parseTradeJson(text:string) {
  return JSON.parse(text,(key:string,value:unknown,context?:{source?:string}) => {
    if (typeof value!=="number" || !decimals.has(key)) return value;
    return context?.source ?? String(value);
  });
}

// Only the page envelope uses total as a count. Row totals retain decimal precision.
export function parseTradeListJson(text:string) {
  const page = parseTradeJson(text);
  page.total = Number(page.total);
  return page;
}
