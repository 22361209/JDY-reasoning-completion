import { historyPrices } from "./historyPrice";
import { fetchMasterCandidates } from "../services/masterCandidateApi";
import { partnerMaterialPriceApi, type PriceCandidate, type ResolveResult, type ReverseResult } from "../services/partnerMaterialPriceApi";
import { useSessionStore } from "../stores/session";
import { normalizeDocumentCurrency, type OrderForm, type OrderLineForm } from "./documentModel";
import { validPrice, validRate } from "./tradeMath";

export const labels: Record<string,string> = { MAPPING:"对照价", MANUAL:"手工", HISTORY:"历史成交", SOURCE:"来源单", UNPRICED:"未取价" };
export const sourceLocked = (line: OrderLineForm) => Boolean(line.sourceDeliveryNoticeNo || line.sourceOrderNo || line.sourcePurchasePlanId || line.priceSource === "SOURCE");
const serials = new WeakMap<object,number>();
export function invalidate(line: object) {
  serials.set(line,(serials.get(line) ?? 0)+1);
}
export function manual(line: OrderLineForm) {
  invalidate(line);
  line.priceVersion = undefined;
  line.priceHint = "";
  line.priceSource = line.unitPrice == null || line.unitPrice === "" ? "UNPRICED" : "MANUAL";
}
export function clearPrice(line: OrderLineForm, keep = false) {
  if (sourceLocked(line)) return;
  if (!keep) Object.assign(line,{mappingRequired:false,unitPrice:null,taxIncluded:false,taxRate:13});
  manual(line);
  Object.assign(line,{partnerMappingId:null, partnerMaterialCode:"",partnerMaterialName:"",mappingVersion:undefined,
    customerMaterialCode:"",supplierMaterialCode:""});
}
export function changeCurrency(form: OrderForm, code: string) {
  const currency = normalizeDocumentCurrency(code);
  if (currency !== form.currency) {
    form.currency = currency;
    form.exchangeRate = currency === "CNY" ? "1" : "";
    form.fxStatus = undefined;
  }
}
export function checkTrade(form: OrderForm) {
  if (!form.tradeType) return;
  if (form.currency !== "CNY" && !validRate(form.exchangeRate)) return "请输入正汇率，最多六位小数";
  for (const [i,l] of form.lines.entries()) {
    if (!l.productCode || sourceLocked(l)) continue;
    if (l.mappingRequired) return "第"+(i+1)+"行请选择对方编码";
    if (form.tradeType==="purchaseRequisition" && (l.unitPrice==null || l.unitPrice==="")) continue;
    if (!validPrice(l.unitPrice)) return "第"+(i+1)+"行未取价或单价无效，请填写非负单价，最多六位小数";
    if (!/^(?:100(?:\.0{1,4})?|\d{1,2}(?:\.\d{1,4})?)$/.test(String(l.taxRate ?? 13))) return "第"+(i+1)+"行税率无效";
  }
}
export function snapshot(input: object) {
  const l=input as Partial<Pick<OrderLineForm,"unitPrice"|"taxIncluded"|"partnerMappingId"|"partnerMaterialCode"|"partnerMaterialName"|"priceSource"|"mappingVersion"|"priceVersion">> & {originalUnitPrice?: string | number | null};
  return { unitPrice:l.originalUnitPrice ?? l.unitPrice ?? null, taxIncluded:l.taxIncluded,
    partnerMappingId:l.partnerMappingId, partnerMaterialCode:l.partnerMaterialCode, partnerMaterialName:l.partnerMaterialName,
    priceSource:l.priceSource, mappingVersion:l.mappingVersion, priceVersion:l.priceVersion };
}
export function pricePayload(l: OrderLineForm) {
  const price = l.unitPrice == null || l.unitPrice === "" ? null : String(l.unitPrice);
  return {...snapshot(l),unitPrice:price,originalUnitPrice:price,taxRate:String(l.taxRate ?? 13)};
}
function identity(form: OrderForm, line: OrderLineForm) {
  const s = useSessionStore();
  return JSON.stringify([line.lineId,s.accountSetId.value,s.masterDataSessionKey.value,form.partyId,line.supplierId,form.partyCode,
    line.productId,line.productCode,form.currency,serials.get(line),s.permissionCodes.value]);
}
export function canLookup(form:OrderForm) {
  const session=useSessionStore();
  const side=form.tradeType?.startsWith("purchase")?"supplier":"customer";
  return ["read","manage"].some(p=>session.hasPermission("master."+side+"MaterialPrice."+p));
}
export async function lookup(form: OrderForm, line: OrderLineForm, reverse?: string, history=false) {
  if (!form.tradeType || sourceLocked(line)) return;
  if (!history) clearPrice(line);
  if (history && line.mappingRequired) return;
  if (!history && reverse===undefined && !line.productCode) return;
  invalidate(line);
  const session = useSessionStore();
  const side = form.tradeType.startsWith("purchase") ? "supplier" : "customer";
  if (!canLookup(form)) return;

  const key = identity(form,line);
  const current = () => form.lines.includes(line) && key===identity(form,line);
  const currencyCode = form.currency ?? "CNY";
  const account = session.accountSetId.value;
  const api = partnerMaterialPriceApi(side,account,new AbortController().signal);
  try {
    if (history) {
      if (side!=="customer" || !session.hasPermission("sales.order.read") || !line.productCode) return;
      const result = await historyPrices(form.partyCode,currencyCode,[line]);
      if (!current()) return;
      const value = result?.get(line)?.recentPrice?.value;
      if (value==null) line.priceHint="暂无历史成交";
      else if (window.confirm("使用历史成交单价 "+value+" 覆盖当前单价？")) {
        manual(line);
        line.priceSource="HISTORY";
        line.unitPrice=String(value);
      }
      return;
    }
    let partnerId=line.supplierId || form.partyId;
    if (!partnerId && form.partyCode) {
      const candidates=await fetchMasterCandidates(side==="customer"?"customer-master-list":"supplier-master-selector",
        {keyword:form.partyCode,page:1,pageSize:20});
      if (!current()) return;
      const match=candidates.data?.rows.find(r=>r.code===form.partyCode);
      if (match?.id) partnerId=String(match.id);
    }
    if (!partnerId) { line.priceHint="请先选择往来方"; return; }
    const params = new URLSearchParams({partnerId,currencyCode});
    let selected: PriceCandidate | undefined;
    if (reverse !== undefined) {
      params.set("partnerCode",reverse.trim());
      const result = await api<ReverseResult>("reverse?"+params);
      if (!current()) return;
      if (!result.found) { line.priceHint="未找到该对方编码"; return; }
      selected=result.candidate;
    } else {
      if (!line.productId) return;
      params.set("productId",line.productId);
      const result=await api<ResolveResult>("resolve?"+params);
      if (!current() || result.status==="NONE") return;
      if (result.status==="MULTIPLE") {
        const list=result.candidates.sort((a,b)=>Number(b.isDefault)-Number(a.isDefault));
        const choice=window.prompt("请选择对方编码，输入序号\n"+list.map((v,i)=>(i+1)+" "+v.partnerProductCode+" "+(v.partnerProductName??"")+(v.isDefault?"（默认）":"")).join("\n"));
        if (!choice || !/^\d+$/.test(choice) || !list[Number(choice)-1]) { line.mappingRequired=true; line.priceHint="请选择对方编码"; return; }
        selected=list[Number(choice)-1];
      } else selected=result.candidates[0];
    }
    if (!selected || !current()) return;
    const c=selected;
    if (form.tradeType==="purchaseRequisition" && line.productId!==c.productId) {
      line.priceHint="对方编码与申请物料不符";
      return;
    }
    if (reverse!==undefined) Object.assign(line,{productId:c.productId,productCode:c.productCode,productName:c.productName,spec:c.spec??"",unit:c.unit,netWeight:"",grossWeight:""});
    Object.assign(line,{partnerMappingId:c.mappingId,mappingVersion:c.mappingVersion,partnerMaterialCode:c.partnerProductCode,
      partnerMaterialName:c.partnerProductName??"",unitPrice:c.unitPrice,priceVersion:c.priceVersion,taxIncluded:c.taxIncluded??false,
      taxRate:c.taxRate??13, priceSource:c.unitPrice==null?"UNPRICED":"MAPPING",priceHint:""});
  } catch { if (current()) line.priceHint="查价失败，请重试"; }
}

export function sourceFx(input: object) {
  const row = input as {currency?:string; currencyCode?:string; exchangeRate?:string; fxStatus?:string};
  const currency = normalizeDocumentCurrency(row.currencyCode ?? row.currency);
  return { currency, exchangeRate:String(row.exchangeRate ?? (currency==="CNY" ? "1" : "")), fxStatus:row.fxStatus };
}
