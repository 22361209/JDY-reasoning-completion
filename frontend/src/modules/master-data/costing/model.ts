import { PERMISSIONS } from "../../../shared/standards/permissions/permissionCatalog.generated.ts"
export const shapes: Record<string,string> = {ROUND_TUBE:"圆管",RECT_TUBE:"方矩管",SHEET_STAMPING:"板材冲压",MANUAL_FALLBACK:"锻打 / 异形"}
export function access(has:(key:string)=>boolean) {
  const manage=has(PERMISSIONS.MASTER_SUPPLIER_MATERIAL_PRICE_MANAGE)
  const prices=manage || has(PERMISSIONS.MASTER_SUPPLIER_MATERIAL_PRICE_READ)
  const geometry=has(PERMISSIONS.MASTER_DATA_MANAGE)
  return {manage,prices,geometry,read:geometry || prices}
}
export function convert(value:string, fromTon:boolean) {
  if (value.length>24 || !/^\d+(\.\d*)?$/.test(value)) return ""
  const [whole,frac=""]=value.split(".")
  if(frac.length>(fromTon?6:9))return ""
  const digits="000"+whole+frac+"000"
  const pos=whole.length+(fromTon?0:6)
  const tail=digits.slice(pos).replace(/0+$/,"").padEnd(fromTon?4:2,"0")
  return BigInt(digits.slice(0,pos))+"."+tail
}
export function kg(raw?:string|null) {
  if (!raw) return "—"
  const [a,b=""]=raw.split(".")
  const micro=(BigInt(a+b.padEnd(9,"0"))+500n)/1000n
  return String(micro/1000000n)+"."+String(micro%1000000n).padStart(6,"0")
}
export function suggested(gross:string,line?:{unit:string;productQty:string|number;fixedLossQty:string|number;lossRate:string|number}) {
  if (!line || !/^(kg|千克|公斤)$/i.test(line.unit) || ![line.fixedLossQty,line.lossRate].every(x=>/^0+(\.0+)?$/.test(String(x)))) return ""
  const qty=String(line.productQty)
  if (!/^\d{1,14}(\.\d{1,4})?$/.test(qty) || !/^\d+(\.\d{1,9})?$/.test(gross)) return ""
  const scaled=(s:string,n:number)=>BigInt(s.split(".")[0]+(s.split(".")[1]||"").padEnd(n,"0"))
  const amount=(scaled(qty,4)*scaled(gross,9)+500000000n)/1000000000n
  return !amount || amount>=10n**18n ? "" : amount/10000n+"."+String(amount%10000n).padStart(4,"0")
}
export type Geometry=Record<string,string>
export function fields(g:Geometry,inner:boolean) {
  const tube=g.shape==="ROUND_TUBE"
  const dim=(key:string)=>[key,key.replace("Mm","")+"Plus",key.replace("Mm","")+"Minus"]
  if(g.shape==="MANUAL_FALLBACK") return ["lockedKg","netKg"]
  if(g.shape==="SHEET_STAMPING") return ["widthMm",...(g.sheetMode==="B"?["pitchMm","lossPct"]:["lengthMm"]),"pieces","t","tPlus","netKg","lockedKg"]
  return [...(tube?dim("od"):[...dim("widthMm"),...dim("heightMm")]),...dim(tube&&inner?"innerMm":"t"),...dim("lengthMm"),"kerfMm","lossPct","lockedKg"]
}
export function geometry(g:Geometry,inner:boolean) {
  const keys=["shape","gradeId","stateCode",...fields(g,inner)]
  if(g.shape==="SHEET_STAMPING") keys.push("sheetMode")
  return Object.fromEntries(keys.filter(k=>g[k]!=null && g[k]!=="").map(k=>[k,g[k]]))
}
export type Grade={id:string;name:string;code:string;density:string;version:number}
export type Weights=Record<string,string|null>
export type Card={productId:string;code:string;name:string;spec:string;unit:string;geometry:Geometry;weights:Weights|null;gradeName:string;basis:string;version:number;needsRepair:boolean}
export type Pricing={basis:string;lockedPriceKg:string|null;targetTax:string;scrapPriceKg:string|null;operations:{name:string;mode:string;rate:string}[]}
export type Quote={status:string;weights:Weights|null;rawPriceKg:string;materialCost:string;processingCost:string;includedPrice:string|null;excludedPrice:string|null;scrapCredit:string}
export type Offer={partnerName:string;partnerCode:string;partnerId:string;mappingId:string;includedPrice:string|null;excludedPrice:string|null;status:string;difference:string|null;percent:string|null}
export type Benchmark={card:Card;quote:Quote;suppliers:Offer[]}
export const high=(x?:string|null)=>!!x && !x.startsWith("-") && /[1-9]/.test(x)
export const state=(q?:Quote|null)=>q?.status==="INVALID_EXISTING"?"原核价异常":q?.status==="INCOMPLETE_PRICING"?"待补行情":q?.status==="OK"?"正常":"待核价"

export function emptyCard(){
  return {
    version:-1, g:{shape:"ROUND_TUBE",sheetMode:"A"} as Geometry, inner:false,
    p:{basis:"NOMINAL",targetTax:"13",lockedPriceKg:null,scrapPriceKg:null,operations:[]} as Pricing,
    w:null as Weights|null, q:null as Quote|null, offers:[] as Offer[], repair:false
  }
}
export function resetNewCard(draft:ReturnType<typeof emptyCard>){
  Object.assign(draft,emptyCard())
}
