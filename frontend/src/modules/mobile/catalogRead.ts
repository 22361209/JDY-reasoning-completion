import type { Mapping } from "../../services/partnerMaterialPriceApi"
import type { Fitment } from "../../services/productFitmentApi"
import type { MobileRights } from "./mobileModel"

export type Product = {
  customerHit?:string; productId:string; bld:string; name:string; itemNameZh?:string; spec?:string; unit:string
  hasImage:boolean; total:number; oeNo1?:string; oeNo2?:string; modelsZh?:string; modelsEn?:string
  netWeightKg?:string; grossWeightKg?:string; packQty?:number; outerBoxSpec?:string
  innerBagSpec?:string; unitVolumeCbm?:string
}

export class AccountConflict extends Error {}
export function readMessage(reason:unknown) {
  return reason instanceof TypeError ? "网络连接异常，请重试" :
    reason instanceof SyntaxError ? "响应格式异常，请重试" :
    reason instanceof Error ? reason.message : "读取失败，请稍后重试"
}
export function numberKey(text:string) {
  return text.normalize("NFKC").replace(/[\s./_\\‐‑‒–—―−-]+/gu,"").toUpperCase()
}
export function lines(text?:string) { return text?.split(/\r?\n/).filter(Boolean) ?? [] }
export function packaging(row:Product) {
  return [row.spec, row.packQty && row.packQty + (row.unit || "件") + "/箱",row.outerBoxSpec && row.outerBoxSpec+" mm"]
    .filter(Boolean).join(" · ") || "—"
}

const catalog="/api/sales/catalog"
const mapping="/api/master-data/customer-material-prices/mappings"
const fitments="/api/master-data/fitment/products/"
const size=8
export function catalogRead(account:string, rights:MobileRights, signal:AbortSignal) {
  async function request(path:string) {
    signal.throwIfAborted()
    if (!account || !rights.catalog) throw Error("无权查看目录")
    const response=await fetch(path,{signal,cache:"no-store",headers:{"X-Account-Set-Id":account}})
    signal.throwIfAborted()
    if (response.status===409 && response.headers.get("X-Account-Conflict")==="true")
      throw new AccountConflict("账套已切换，请刷新后重试")
    if (response.status===403) {
      window.dispatchEvent(new Event("partner-permission-refresh"))
      throw Error("无权读取该资料，请核对权限")
    }
    if (response.status===404) throw Error("资料不存在或已移除，请重新查询")
    if (response.status===503) throw Error("服务繁忙，请稍后重试")
    if (!response.ok) throw Error("读取失败，请稍后重试")
    return response
  }
  async function json<T>(path:string):Promise<T> {
    const result=await (await request(path)).json()
    signal.throwIfAborted()
    return result
  }
  function products(filter:{q:string}|{number:string}, page:number, count=size) {
    return json<Product[]>(catalog+"?"+new URLSearchParams({...filter,page:String(page),size:String(count)}))
  }
  async function mappings(filter:{q:string}|{productId:string},page:number) {
    if (!rights.customer) return []
    return json<(Mapping & {product_id:string})[]>(mapping+"?"+new URLSearchParams({...filter,page:String(page)}))
  }
  async function customerCodes(productId:string, complete:boolean) {
    const codes=new Set<string>()
    for (let page=1;;page++) {
      const rows=await mappings({productId},page)
      for (const row of rows) codes.add(row.partner_product_code)
      if (!complete || rows.length<50) return [...codes]
    }
  }
  async function search(q:string,page:number) {
    const [text,numbers,customers]=await Promise.all([
      products({q},page), numberKey(q) ? products({number:q},page) : [],
      q ? mappings({q},page) : []
    ])
    const rows=new Map([...text,...numbers].map(row=>[row.productId,row]))
    // The mappings endpoint also matches partner names. Only a material number
    // is a hit. Resolve against the catalog by both code and stable product ID.
    const matches=new Map<string,string>()
    const hits=new Map<string,string>()
    for (const row of customers) {
      if (row.partner_product_code.toLowerCase().includes(q.toLowerCase())) {
        hits.set(row.product_id,row.partner_product_code)
        if (!rows.has(row.product_id)) matches.set(row.product_id,row.product_code)
      }
    }
    const pending=[...matches]
    async function resolve() {
      while (pending.length) {
        const [id,code]=pending.shift()!
        for (let n=1;;n++) {
          const batch=await products({q:code},n,100)
          const row=batch.find(r=>r.productId===id && r.bld===code)
          if (row) rows.set(id,row)
          if (row || !(batch[0]?.total>n*100)) break
        }
      }
    }
    await Promise.all(Array.from({length:3},resolve))
    return {rows:[...rows.values()].map(row=>({...row,customerHit:hits.get(row.productId)})), more:customers.length===50 ||
      [text,numbers].some(list=>list[0]?.total>size*page)}
  }
  return {
    search, customerCodes,
    fitment:(id:string)=> rights.fitment ? json<Fitment>(fitments+encodeURIComponent(id)) : undefined,
    image:async(id:string)=>(await request(catalog+"/"+encodeURIComponent(id)+"/image")).blob()
  }
}
