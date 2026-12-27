import { clientUuid } from "../../../services/clientUuid.ts"
import { readWithin } from "../../../services/readWithin.ts"
import type { Kit, Part, Supplier } from "./kitModel"

export type Detail = Kit & { version:number; customerCode:string; published:boolean; stock:Record<string,string> }
export type Summary = Omit<Detail,"parts"|"stock"> & { piecesWithoutPackaging:string; purchases:number; shipped:number|null }
export type References = {
  warehouses:Supplier[]; suppliers:Supplier[]; products:Pick<Part,"id"|"name"|"code"|"unit">[]
  categories:Supplier[]; names:string[]; units:string[]
}
export type Receipt = { version:number; billNo?:string; pricedSubtotal?:string; pending?:number; id:string; name:string; code:string }

export function recipe(kit:Detail,published:boolean) {
  const {id,code,name,customerCode,parts}=kit
  return {id,code,name,customerCode,published,parts:parts.map(p=>({
    id:p.id,source:p.source,perKit:p.perKit,position:p.position,
    offers:p.offers.map(({id,price,preferred,days})=>({id,price,preferred,days:days===null||String(days)===""?null:Number(days)}))
  }))}
}

export function kitApi(account:string,scope:AbortSignal) {
  const attempts=new Map<string,string>()
  async function send<T>(path:string,signal:AbortSignal,body?:object):Promise<T> {
    signal.throwIfAborted()
    const response=await fetch("/api/sales/kits"+path,{
      method:body?"POST":"GET",cache:"no-store",signal,
      headers:{"Content-Type":"application/json","X-Account-Set-Id":account},
      body:body?JSON.stringify(body):undefined
    })
    if(!response.ok) {
      if(response.status===403) throw new Error("权限已变更，请重新打开套装")
      if(response.status===409) throw new Error("版本、主档或库存已变化，请刷新核对")
      if(response.status===400) throw new Error(body?"请检查必填项、报价、主档审核状态及可用库存":"请检查查询条件")
      throw new Error("请求未完成，请核对后重试")
    }
    const value=await response.json()
    signal.throwIfAborted()
    return value
  }
  return {
    read:<T>(path:string,signal:AbortSignal)=>readWithin(s=>send<T>(path,s),signal),
    async write(path:string,expectedVersion:number,data:object) {
      const key=JSON.stringify([path,expectedVersion,data])
      if(!attempts.has(key)) attempts.set(key,clientUuid())
      const signal=AbortSignal.any([scope,AbortSignal.timeout(15000)])
      const result=await send<Receipt>(path,signal,{requestId:attempts.get(key),expectedVersion,data})
      attempts.delete(key)
      return result
    }
  }
}
