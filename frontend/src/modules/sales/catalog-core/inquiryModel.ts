import { PERMISSIONS } from "../../../shared/standards/permissions/permissionCatalog.generated.ts";
import type { Mode } from "./catalogModel"
import { checkPrice, col, decimal } from "./salesApi"

export interface Price { price:string, currency:string, date?:string, taxIncluded?:boolean, code?:string }
export interface Material {
  code:string, brand:string, unit:string, available:string, standardCatalogPrice?:string, targetIncludedPrice?:string,
  customerHistory?:Price, customerContracts?:Price[]
}
export interface Candidate { productId:string, score:number, rule:string }
export const states={MATCHED:"已匹配",CONFLICT:"多候选",UNMATCHED:"未命中",DISABLED_BLOCKED:"物料停用"}
export interface Line {
  input:{row:number,number:string,warnings:string[]}, status:keyof typeof states, productId?:string,
  unmatchedNumbers:string[], candidates:Candidate[], bld?:string, quote?:{amount:string}
}
export interface Preview {
  rows:Line[], materialRefs:Record<string,Material>, sheets:string[], sheet:string, column:number,
  previewToken:string, differentPrices:boolean
}
export function inquiryColumns(can:(name:string)=>boolean, formal:boolean, mode:Mode) {
  const history=formal && can(PERMISSIONS.MASTER_CUSTOMER_MATERIAL_PRICE_READ)
  const costing=can(PERMISSIONS.MASTER_SUPPLIER_MATERIAL_PRICE_READ) || can(PERMISSIONS.MASTER_SUPPLIER_MATERIAL_PRICE_MANAGE)
  return [col("row","行号",62,"right"),col("number","客户料号",135),col("status","匹配结果",94),
    col("product","物料编码 / 指定候选",195),col("match","依据",100),col("brand","品牌系列",96),
    col("stock","可发库存",90,"right"),
    ...(can(PERMISSIONS.SALES_CATALOG_PRICE_READ)?[col("catalog","含税目录价",98,"right")]:[]),
    ...(history?[col("contract","客户合同价",148,"right"),col("history","历史单价",114,"right")]:[]),
    ...(costing?[col("target","目标核价",90,"right")]:[]),
    ...(mode!=="UNPRICED"?[col("price","含税单价",104,"right"),col("quote",mode==="USD"?"报价 USD":"对外单价",96,"right")]:[]),
    col("action","提醒 / 操作",186)]
}
export function reference(line:Line, refs:Preview["materialRefs"]) {
  if (line.status!=="MATCHED" || !line.productId) return
  return refs[line.productId]
}
export function warning(tags:string[]) {
  return Array.from(new Set(tags.map(tag=>tag.split(":").pop()).map(key=>
    key==="EXTERNAL_IMAGE_LINK"?"外链图片，离线可能不可见":key==="UNCACHED_FORMULA"?"公式无缓存":"错误值，已跳过"))).join(" · ")
}
export function priceText(price?:Price) {
  return price ? [price.currency,decimal(price.price),price.taxIncluded==null?"":price.taxIncluded?"含税":"未税"].join(" ").trim() : "—"
}
export type ManualPrice={value:string,productId:string}
export function overrides(prices:Record<number,ManualPrice>) {
  const includedPrices:Record<string,string>={},priceProducts:Record<string,string>={}
  for(const [row,{productId,value}] of Object.entries(prices)) {
    if (!value) continue
    checkPrice(value)
    if (!productId) throw new Error("请选择物料后重新核价")
    includedPrices[row]=value
    priceProducts[row]=productId
  }
  return {includedPrices,priceProducts}
}
export function verification(p:Preview,confirmed:boolean) {
  if (p.rows.some(r=>r.status==="CONFLICT" || r.status==="DISABLED_BLOCKED")) throw new Error("请先处理冲突或停用行")
  if (p.differentPrices && !confirmed) throw new Error("请确认同品异价")
  return {previewToken:p.previewToken,confirmDifferentPrices:p.differentPrices && confirmed}
}
