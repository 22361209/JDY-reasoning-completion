import { PERMISSIONS } from "../shared/standards/permissions/permissionCatalog.generated.ts";
import { parseTradeJson } from "../services/tradeJson";
import type { OrderLineForm } from "./documentModel";
import type { SalesUnitPriceSourcesByProduct } from "../services/documentApi";
import { useSessionStore } from "../stores/session";

export function canReadHistory(line?:OrderLineForm) {
  const {hasPermission}=useSessionStore();
  return hasPermission(PERMISSIONS.SALES_ORDER_READ) && ((!line?.partnerMappingId && !line?.partnerMaterialCode?.trim()) || hasPermission(PERMISSIONS.MASTER_CUSTOMER_MATERIAL_PRICE_READ) || hasPermission(PERMISSIONS.MASTER_CUSTOMER_MATERIAL_PRICE_MANAGE));
}
export function bucket(line:OrderLineForm) {
  return {productCode:line.productCode.trim(),partnerMappingId:line.partnerMappingId??null,
    partnerCodeNorm:(line.partnerMaterialCode??"").trim().toUpperCase(),unit:line.unit||undefined,taxIncluded:Boolean(line.taxIncluded)};
}
export async function historyPrices(customerCode:string,currencyCode:string,rows:OrderLineForm[],signal?:AbortSignal) {
  if (!canReadHistory()) return;
  rows=rows.filter(canReadHistory);
  const account=useSessionStore().accountSetId.value;
  const sources=new Map<OrderLineForm,SalesUnitPriceSourcesByProduct>();
  for (let i=0;i<rows.length;i+=100) {
    if (!canReadHistory() || account!==useSessionStore().accountSetId.value) return;
    const batch=rows.slice(i,i+100);
    const lines=batch.map(bucket);
    const response=await fetch("/api/sales-prices/unit-price-sources",{method:"POST",signal,
      headers:{"Content-Type":"application/json","X-Account-Set-Id":account},
      body:JSON.stringify({customerCode,currencyCode,lines:lines.map(l=>l.partnerMappingId||l.partnerCodeNorm?l:{productCode:l.productCode,unit:l.unit,taxIncluded:l.taxIncluded})})});
    if (!response.ok) return;
    const result=parseTradeJson(await response.text());
    for (const [key,source] of Object.entries(result.buckets) as [string,SalesUnitPriceSourcesByProduct][]) {
      const [,product,currency,mapping,code,unit,included]=JSON.parse(key);
      lines.forEach((line,j)=>{
        if (line.productCode===source.productCode && (!batch[j].productId || batch[j].productId===product) &&
          currency===currencyCode && mapping===line.partnerMappingId && code===line.partnerCodeNorm &&
          (!line.unit || unit===line.unit) && included===line.taxIncluded) sources.set(batch[j],source);
      });
    }
  }
  return sources;
}
