import type { OrderLineForm } from "./documentModel";
import type { SalesUnitPriceSourcesByProduct } from "../services/documentApi";
import { useSessionStore } from "../stores/session";

export function canReadHistory() {
  const {hasPermission}=useSessionStore();
  return hasPermission("sales.order.read") && (hasPermission("master.customerMaterialPrice.read") || hasPermission("master.customerMaterialPrice.manage"));
}
export function bucket(line:OrderLineForm) {
  return {productCode:line.productCode.trim(),partnerMappingId:line.partnerMappingId??null,
    partnerCodeNorm:(line.partnerMaterialCode??"").trim().toUpperCase(),unit:line.unit||undefined,taxIncluded:Boolean(line.taxIncluded)};
}
export async function historyPrices(customerCode:string,currencyCode:string,rows:OrderLineForm[]) {
  if (!canReadHistory()) return;
  const account=useSessionStore().accountSetId.value;
  const sources=new Map<OrderLineForm,SalesUnitPriceSourcesByProduct>();
  for (let i=0;i<rows.length;i+=100) {
    if (!canReadHistory() || account!==useSessionStore().accountSetId.value) return;
    const batch=rows.slice(i,i+100);
    const lines=batch.map(bucket);
    const response=await fetch("/api/sales-prices/unit-price-sources",{method:"POST",
      headers:{"Content-Type":"application/json","X-Account-Set-Id":account},
      body:JSON.stringify({customerCode,currencyCode,lines})});
    if (!response.ok) return;
    const result=await response.json();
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
