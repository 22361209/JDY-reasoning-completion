import { clientUuid } from "../services/clientUuid.ts";
import { sumMoney, tradeAmounts, validPrice, scaled } from "./tradeMath";

type Entry = {
  qty:string|number; unitPrice?:string|number|null; taxRate?:string|number;
  taxIncluded?:boolean; sourceLimit?:string; id:string; productCode:string;
};

export function validQuantity(qty:unknown,limit?:string) {
  const value=String(qty);
  return /^\d{1,12}(?:\.\d{1,4})?$/.test(value) && scaled(value,4)>0n
    && (limit==null || scaled(value,4)<=scaled(limit,4));
}

export function validEntry(line:Entry,manual:boolean) {
  return !!(manual?line.productCode:line.id) && validQuantity(line.qty,line.sourceLimit);
}

export function summary(lines:Entry[]) {
  const priced=lines.filter(l=>validPrice(l.unitPrice));
  return {
    missing:lines.length-priced.length,
    subtotal:sumMoney(priced.map(l=>tradeAmounts(l.qty,l.unitPrice,l.taxRate,l.taxIncluded).priceTaxTotal))
  };
}

export function canGenerate(read:boolean,create:boolean,source:string,status:string,dirty:boolean) {
  return read && create && ["PRODUCTION_PLAN","MANUAL"].includes(source) && status==="AUDITED" && !dirty;
}

export function canConfirm(preview?:{groups?:unknown[];blockers?:unknown[];drafts?:unknown[]},confirmed=false) {
  return !!preview?.groups?.length && !preview.blockers?.length && (!preview.drafts?.length || confirmed);
}

export function retryKey() {
  let key="";
  return { peek:()=>key, restore:(value:string)=>{key=value;}, get:()=>key ||= clientUuid(), reset:()=>{key="";} };
}
