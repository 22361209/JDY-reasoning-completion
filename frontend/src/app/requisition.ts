import { sumMoney, tradeAmounts } from "./tradeMath";

type Entry = {
  qty:string|number; unitPrice?:string|number|null; taxRate?:string|number;
  taxIncluded?:boolean; sourceLimit?:string; id:string; productCode:string;
};

export function validEntry(line:Entry,manual:boolean) {
  return !!(manual?line.productCode:line.id) && Number(line.qty)>0
    && (!line.sourceLimit || Number(line.qty)<=Number(line.sourceLimit));
}

export function summary(lines:Entry[]) {
  const priced=lines.filter(l=>l.unitPrice!=null && l.unitPrice!=="");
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
  return { get:()=>key ||= crypto.randomUUID(), reset:()=>{key="";} };
}
