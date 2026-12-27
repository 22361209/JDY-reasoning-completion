import { clientUuid } from "../../../services/clientUuid.ts"
import { readWithin } from "../../../services/readWithin.ts"
import type { Shipment, Size, Container } from "./planning.ts"

export type Payment = { owner:string; title:string; name:string; number:string; swift:string }
export type Consignee = {
  id?:string; version?:string; customer:string; code:string; name:string; address:string
  consignee:string; notify:string; origin:string; destination:string
}
export type Origin = Omit<Shipment,"box"|"original"> & {
  orderId:string; orderNo:string; orderVersion:string; productVersion:string
  box?:Record<keyof Size,string>; customerTitle:string; bank?:Payment
}
export type Options = { lines:Origin[]; branches:Consignee[] }
export type Settings = {
  mode:string; mix:boolean; container:Container; maxBoxes:string; width:string
  measurements:Record<"count"|"gross"|keyof Size,string>[]
  lines:{ id:string; qty:string; orderVersion:string; productVersion:string }[]
}
export type Summary = {
  id:string; number:string; status:string; version:string; owner:string
  quantity:string; name:string; amount:string; container:Container
}
export type Snapshot = {
  id:string; number:string; status:string; version:string; lines:Origin[]; branch:Consignee
  data:Settings & { bank:Payment; branchId:string; branchVersion:string; id:string }
}
export function paymentConflict(lines:Origin[]) {
  const fixed = lines.find(line => line.bank)?.bank
  if (lines.some(line => line.customer !== lines[0].customer || line.currency !== "USD"))
    return "客户或币种不一致，禁止拼柜"
  if (fixed && lines.some(({bank}) => bank && (bank.owner !== fixed.owner || bank.title !== fixed.title ||
      bank.number !== fixed.number || bank.name !== fixed.name || bank.swift !== fixed.swift)))
    return "来源订单收款主体或银行账户不一致，禁止混开"
  return ""
}

export class AccountConflict extends Error {
  constructor(){ super("账套已切换，请关闭并重新打开外贸单证") }
}

export function exportDocApi(account:string) {
  const attempts=new Map<string,string>()
  async function send<T>(path:string, signal:AbortSignal, body?:object):Promise<T> {
    signal.throwIfAborted()
    const response=await fetch("/api/sales/export-docs"+path,{
      method:body?"POST":"GET", cache:"no-store", signal,
      headers:{"Content-Type":"application/json","X-Account-Set-Id":account},
      body:body?JSON.stringify(body):undefined
    })
    if(response.status===409 && response.headers.get("X-Account-Conflict")==="true") throw new AccountConflict()
    if(response.status===429) throw Error("导出繁忙，请稍后重试")
    if(response.status===503) throw Error("服务暂不可用，请稍后重试")
    if(response.status===404) throw Error("单证或来源不存在，请刷新核对")
    if(response.status===403) throw Error("权限已变化，请重新打开外贸单证")
    if(!response.ok) {
      const error=await response.json().catch(()=>null)
      throw Error([400,409].includes(response.status) && error?.message ? error.message : "操作未完成，请核对后重试")
    }
    return path.endsWith("/xlsx") ? (await response.blob()) as T : response.json()
  }
  return {
    read:<T>(path:string,signal:AbortSignal)=>readWithin(s=>send<T>(path,s),signal),
    async write<T>(path:string,expectedVersion:string,data:object,parent:AbortSignal):Promise<T> {
      const key=JSON.stringify([path,expectedVersion,data])
      if(!attempts.has(key)) attempts.set(key,clientUuid())
      const requestId=attempts.get(key)
      const signal=AbortSignal.any([parent,AbortSignal.timeout(15000)])
      const stopped = new Promise<never>((_,reject) => {
        signal.addEventListener("abort",() => reject(signal.reason),{once:true})
      })
      const result=await Promise.race([send<T>(path,signal,{requestId,expectedVersion,data}),stopped])
      signal.throwIfAborted()
      attempts.delete(key)
      return result
    }
  }
}
