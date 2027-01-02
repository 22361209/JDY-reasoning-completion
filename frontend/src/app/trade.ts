import { PERMISSIONS } from "../shared/standards/permissions/permissionCatalog.generated.ts";
import { appFeedback } from "../components/ui/useAppFeedback.ts";
import { toRaw } from "vue";
import { partnerLabels } from "./displayMode";
import { chooseMapping } from "./partnerCandidates";
import { historyPrices } from "./historyPrice";
import { fetchMasterCandidates } from "../services/masterCandidateApi";
import { partnerMaterialPriceApi, type PriceCandidate, type ResolveResult, type ReverseResult } from "../services/partnerMaterialPriceApi";
import { useSessionStore } from "../stores/session";
import { normalizeDocumentCurrency, type OrderForm, type OrderLineForm } from "./documentModel";
import { validPrice, validRate, sameRate } from "./tradeMath";

export const labels: Record<string,string> = { MAPPING:"对照价", MANUAL:"手工", HISTORY:"历史成交", SOURCE:"来源单", UNPRICED:"未取价" };
// A supplier may quote a previously unpriced source. That never changes its material identity.
const sourceIdentity = ["sourceDocNo", "sourceLineId", "sourceOutNo", "sourceOrderNo", "sourceOrderId", "sourceOrderLineId",
  "sourceDeliveryNoticeNo", "sourceNoticeId", "sourceNoticeLineId", "sourceIssueLineId", "sourceRequisitionLineId",
  "sourcePurchasePlanId", "sourcePurchasePlanLineId", "sourcePurchasePlanNo"] as const;
export const sourceLocked = (line: OrderLineForm) => line.priceSource === "SOURCE" ||
  sourceIdentity.some(key => String(line[key] ?? "").trim() !== "");
// Source selection can replace a single untouched row, never partial manual input.
export function appendTradeSources(current: OrderLineForm[], selected: OrderLineForm[]) {
  const line = current[0];
  if (current.length === 1 && line && !sourceLocked(line) && !line.sourceLineNo && !line.sourceDeliveryLineNo
      && !line.sourcePurchasePlanLineNo && !line.taxIncluded && Number(line.qty) === 0
      && (line.planDeliveryDate ?? "") === (line.initialPlanDeliveryDate ?? "")
      && (line.unitPrice == null || line.unitPrice === "") && Number(line.taxRate ?? 13) === 13
      && ![line.productId, line.productCode, line.productName, line.spec, line.unit, line.warehouseCode,
        line.targetWarehouseCode, line.lineRemark, line.customerMaterialCode, line.supplierMaterialCode,
        line.customerPoNo, line.customerOrderNo, line.pendingPartnerCode, line.partnerMappingId,
        line.partnerMaterialCode, line.partnerMaterialName, line.lineId].some(value => String(value ?? "").trim()))
    return selected;
  return [...current, ...selected];
}
export const priceLocked=(line:OrderLineForm)=>sourceLocked(line) && !line.openSourcePrice;
export const bulkEligible=(line:OrderLineForm)=>!sourceLocked(line) && !line.mappingRequired && !["MAPPING","MANUAL"].includes(line.priceSource??"");
const controllers=new WeakMap<object,AbortController>();
const serials = new WeakMap<object,number>();
export function lineEditVersion(line: object) {
  return serials.get(toRaw(line)) ?? 0;
}
export function invalidate(line: object) {
  controllers.get(toRaw(line))?.abort();
  controllers.delete(toRaw(line));
  serials.set(toRaw(line),lineEditVersion(line)+1);
}
export function manual(line: OrderLineForm) {
  invalidate(line);
  line.mappingRequired=false;
  line.priceVersion = undefined;
  line.priceHint = "";
  line.priceSource = line.unitPrice == null || line.unitPrice === "" ? "UNPRICED" : "MANUAL";
}
export function clearPartner(line:OrderLineForm) {
  if (priceLocked(line) && !line.partnerMaterialCode && !line.partnerMappingId &&
      !line.partnerMaterialName && !line.customerMaterialCode && !line.supplierMaterialCode) return;
  delete line.pendingPartnerCode;
  Object.assign(line,{partnerMappingId:null,partnerMaterialCode:"",partnerMaterialName:"",mappingVersion:undefined,
    customerMaterialCode:"",supplierMaterialCode:""});
}
export function clearPrice(line: OrderLineForm, keep = false) {
  if (priceLocked(line)) return;
  if (!keep) Object.assign(line,{mappingRequired:false,unitPrice:null,taxIncluded:false,taxRate:13});
  manual(line);
  clearPartner(line);
}
export function changeCurrency(form: OrderForm, code: string) {
  const currency = normalizeDocumentCurrency(code);
  if (currency !== form.currency || form.fxStatus==="LEGACY_UNKNOWN") {
    form.currency = currency;
    form.exchangeRate = currency === "CNY" ? "1" : "";
    form.fxStatus = undefined;
  }
}
export function checkTrade(form: OrderForm) {
  if (!form.tradeType) return;
  if (!form.currency) return "请选择币种";
  if (!validRate(form.exchangeRate)) return "请输入正汇率，最多六位小数";
  for (const [i,l] of form.lines.entries()) {
    if (l.pendingPartnerCode!==undefined) return "第"+(i+1)+"行往来料号尚未确认，请等待匹配、选择候选或按 Esc 撤销输入";
    if (!l.productCode) continue;
    if (!validPrice(l.qty)) return "第"+(i+1)+"行数量无效，最多六位小数";
    if (priceLocked(l)) continue;
    if (l.mappingRequired) return "第"+(i+1)+"行请选择"+partnerLabels(form.tradeType).code;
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
    line.productId,line.productCode,form.currency,lineEditVersion(line),s.permissionCodes.value]);
}
export function canLookup(form:OrderForm) {
  const session=useSessionStore();
  const side=form.tradeType?.startsWith("purchase")?"supplier":"customer";
  const rights = side === "supplier"
    ? [PERMISSIONS.MASTER_SUPPLIER_MATERIAL_PRICE_READ, PERMISSIONS.MASTER_SUPPLIER_MATERIAL_PRICE_MANAGE]
    : [PERMISSIONS.MASTER_CUSTOMER_MATERIAL_PRICE_READ, PERMISSIONS.MASTER_CUSTOMER_MATERIAL_PRICE_MANAGE];
  return rights.some(code => session.hasPermission(code));
}
export async function lookup(form: OrderForm, line: OrderLineForm, reverse?: string, history=false) {
  if (!form.tradeType || priceLocked(line) || (reverse !== undefined && sourceLocked(line))) return;
  if (reverse?.trim()==="") { clearPrice(line); return; }
  if (!history && reverse===undefined) clearPrice(line, form.tradeType==="purchaseRequisition" && !canLookup(form) && line.priceSource==="MANUAL");
  if (history && line.mappingRequired) return;
  if (!history && reverse===undefined && !line.productCode) return;
  invalidate(line);
  const session = useSessionStore();
  const side = form.tradeType.startsWith("purchase") ? "supplier" : "customer";
  if (!history && !canLookup(form)) return;

  const key = identity(form,line);
  const current = () => form.lines.includes(line) && key===identity(form,line) && (reverse === undefined || !sourceLocked(line));
  const currencyCode = form.currency;
  if (!currencyCode) {line.priceHint="请先选择币种";return;}
  const account = session.accountSetId.value;
  const controller=new AbortController();
  controllers.set(toRaw(line),controller);
  const api = partnerMaterialPriceApi(side,account,controller.signal);
  try {
    if (history) {
      if (side!=="customer" || !session.hasPermission(PERMISSIONS.SALES_ORDER_READ) || !line.productCode) return;
      const result = await historyPrices(form.partyCode,currencyCode,[line],controller.signal);
      if (!current()) return;
      const value = result?.get(line)?.recentPrice?.value;
      if (value==null) line.priceHint="暂无历史成交";
      else if (await appFeedback.confirm({ title: "确认操作", message: "使用历史成交单价 "+value+" 覆盖当前单价？", danger: true })) {
        if (!current() || controller.signal.aborted || session.accountSetId.value !== account) return;
        manual(line);
        line.priceSource="HISTORY";
        line.unitPrice=String(value);
        return true;
      }
      return;
    }
    let partnerId=line.supplierId || form.partyId;
    if (!partnerId && form.partyCode) {
      const candidates=await fetchMasterCandidates(side==="customer"?"customer-master-selector":"supplier-master-selector",
        {keyword:"",columnFilters:{code:{operator:"等于",value:form.partyCode}},page:1,pageSize:20});
      if (!current()) return;
      const matches=candidates.data?.rows.filter(r=>r.code===form.partyCode);
      const match=matches?.length===1?matches[0]:undefined;
      if (match?.id) partnerId=String(match.id);
    }
    if (!partnerId) { line.priceHint="请先选择往来方"; return; }
    const params = new URLSearchParams({partnerId,currencyCode});
    let selected: PriceCandidate | undefined;
    if (reverse !== undefined) {
      params.set("partnerCode",reverse.trim());
      const result = await api<ReverseResult>("reverse?"+params);
      if (!current()) return;
      if (!result.found) { line.priceHint="未找到该"+partnerLabels(form.tradeType).code; return; }
      selected=result.candidate;
    } else {
      if (!line.productId) return;
      params.set("productId",line.productId);
      const result=await api<ResolveResult>("resolve?"+params);
      if (!current() || result.status==="NONE") return;
      if (result.status==="MULTIPLE") {
        const list=result.candidates.sort((a,b)=>Number(b.isDefault)-Number(a.isDefault));
        line.mappingRequired=true;
        selected=await chooseMapping(line,list,controller.signal);
        if (!current()) return;
        if (!selected) {line.priceHint="请选择"+partnerLabels(form.tradeType).code;return;}
      } else selected=result.candidates[0];
    }
    if (!selected || !current()) return;
    const c=selected;
    if ((form.tradeType==="purchaseRequisition" || sourceLocked(line)) && line.productId!==c.productId) {
      line.priceHint=partnerLabels(form.tradeType).code+"与申请物料不符";
      return;
    }
    applyMapping(line,c,reverse!==undefined);
  } catch { if (current()) line.priceHint="查价失败，请重试"; }
}

export function applyMapping(line: OrderLineForm, c: PriceCandidate, reverse: boolean) {
  invalidate(line);
  delete line.pendingPartnerCode;
  if (reverse) Object.assign(line,{productId:c.productId,productCode:c.productCode,productName:c.productName,spec:c.spec??"",unit:c.unit,netWeight:"",grossWeight:""});
  Object.assign(line,{mappingRequired:false,partnerMappingId:c.mappingId,mappingVersion:c.mappingVersion,partnerMaterialCode:c.partnerProductCode,
    partnerMaterialName:c.partnerProductName??"",unitPrice:c.unitPrice,priceVersion:c.priceVersion,taxIncluded:c.taxIncluded??false,
    taxRate:c.taxRate??13, priceSource:c.unitPrice==null?"UNPRICED":"MAPPING",priceHint:""});
}

export function sourceFx(input: object) {
  const row = input as {currency?:string; currencyCode?:string; exchangeRate?:string; fxStatus?:string};
  if (!row.currencyCode && !row.currency)
    return {currency:undefined,exchangeRate:"",fxStatus:"LEGACY_UNKNOWN"};
  const currency = normalizeDocumentCurrency(row.currencyCode ?? row.currency);
  return { currency, exchangeRate:String(row.exchangeRate ?? (currency==="CNY" ? "1" : "")), fxStatus:row.fxStatus };
}

export async function confirmCurrency(form:OrderForm) {
  const affected=form.lines.flatMap((l,i)=>l.productCode || l.unitPrice!=null ? [i+1] : []);
  return !affected.length || await appFeedback.confirm({ title: "确认操作", message: "换币将重新查价并清除手工价，请重新录入。受影响行 "+affected.join("、")+"。确认换币？", danger: true });
}
export function sourceError(rows:object[],form:OrderForm) {
  const first=sourceFx(rows[0]);
  if (rows.some(row=>sourceFx(row).fxStatus==="LEGACY_UNKNOWN" || !validRate(sourceFx(row).exchangeRate)))
    return "来源单汇率缺失，请先补齐汇率";
  if (rows.some(row=>sourceFx(row).currency!==first.currency || !sameRate(sourceFx(row).exchangeRate,first.exchangeRate))
    || (form.lines.some(l=>sourceLocked(l) || l.productCode?.trim() || l.productId || l.unitPrice!=null && l.priceSource==="MANUAL") && (form.currency!==first.currency || !sameRate(form.exchangeRate,first.exchangeRate))))
    return "来源币种或汇率不同，请分单处理";
  return "";
}
