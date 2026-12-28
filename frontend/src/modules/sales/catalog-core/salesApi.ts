import { computed, inject, onBeforeUnmount, ref, watch } from "vue"
import { formatNumber } from "../../../shared/ui-constitution/numberFormat"
import { useSessionStore } from "../../../stores/session"
import type { TableCoreColumn } from "../../../components/table/TableCore.vue"
import { clientUuid } from "../../../services/clientUuid"
import type { Mode } from "./catalogModel"

export function col(key:string, title:string, width:number, align:TableCoreColumn["align"]="left"): TableCoreColumn {
  return { key, title, width, align, filterable:false }
}

export function decimal(value?:string | number | null) {
  return formatNumber(String(value ?? ""), "quantity", false)
}
export function checkPrice(value:string) {
  if (value && !/^\d{1,12}(\.\d{1,6})?$/.test(value)) throw new Error("含税单价须为非负数，最多 12 位整数、6 位小数")
}

// Keep JSON decimal literals exact even in browsers without JSON.parse context.source.
export function parseSales<T>(json:string):T {
  return JSON.parse(json.replace(/"(?:[^"\\]|\\.)*"|-?\d+\.\d+(?:[eE][+-]?\d+)?/g,
    token => token.startsWith('"') ? token : '"'+token+'"'))
}

export const modes = { UNPRICED:"无价核对", TAX_INCLUDED:"含税", TAX_EXCLUDED:"不含税", USD:"美金" }
export type Party = { customerType:"TEMP"|"CUSTOMER"|"PROSPECT", id:string, name:string, note:string }
export function terms(party:Party,mode:Mode,rate:string,note:string) {
  if (party.customerType !== "TEMP" && !party.id) throw new Error("请先选择客户")
  if (mode === "USD" && (!/^\d{1,10}(\.\d{1,8})?$/.test(rate) || !/[1-9]/.test(rate))) throw new Error("请填写有效正汇率")
  return {
    customerType:party.customerType, mode,
    ...(party.customerType === "TEMP" ? {tempCustomerNote:party.note} :
      party.customerType === "CUSTOMER" ? {customerId:party.id} : {prospectId:party.id}),
    ...(mode === "USD" ? {exchangeRate:rate} : mode === "TAX_INCLUDED" ? {publicTaxNote:note} : {})
  }
}

export function requestBody(data:object, file?:File):RequestInit {
  const json = JSON.stringify(data)
  const bytes = new TextEncoder().encode(json)
  if (bytes.length>2000000) throw new Error("询价参数过长，请分批处理")
  if (!file) return {headers:{"Content-Type":"application/json"}, body:json}
  if (!/\.xlsx$/i.test(file.name) || !file.size || file.size>256*1024*1024) throw new Error("请选择不超过 256 MiB 的 .xlsx 文件")
  if (file.size+bytes.length<=9.5*1024*1024) {
    const form = new FormData()
    form.append("request", new Blob([json],{type:"application/json"}), "request.json")
    form.append("file",file)
    return {body:form}
  }
  if (bytes.length>4096) throw new Error("大文件的指定候选或改价过多，请分批处理")
  const header = btoa(String.fromCharCode(...bytes)).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"")
  return {headers:{"Content-Type":"application/octet-stream","X-Inquiry-Request":header},body:file}
}

export function downloadUrls() {
  const timers=new Map<string,ReturnType<typeof setTimeout>>()
  function release(url:string) {
    clearTimeout(timers.get(url))
    timers.delete(url)
    URL.revokeObjectURL(url)
  }
  return {
    create(blob:Blob) {
      const url=URL.createObjectURL(blob)
      timers.set(url,setTimeout(()=>release(url),30000))
      return url
    },
    clear() { for (const url of timers.keys()) release(url) }
  }
}

export function transport(account:string, current:()=>string, signal:AbortSignal, paused:()=>boolean, urls=downloadUrls()) {
  function guard() {
    if (signal.aborted) throw new Error("页面已关闭")
    if (!account || account!==current()) throw new Error("账套已切换，请重新打开")
    if (paused()) throw new Error("正在切换账套，请稍后重试")
  }
  async function receive<T>(pending:Promise<T>) {
    try {
      const value=await pending
      guard()
      return value
    } catch (e) {
      guard()
      if (e instanceof TypeError) throw new Error("网络连接中断，请检查网络并重试")
      throw e
    }
  }
  async function send(path:string, data?:object, method=data?"POST":"GET", file?:File) {
    guard()
    const init=data?requestBody(data,file):{}
    const headers=new Headers(init.headers)
    headers.set("X-Account-Set-Id",account)
    const response=await receive(fetch("/api/"+path,{...init,headers,method,signal,cache:"no-store"}))
    if (!response.ok) {
      if (response.status===409 && response.headers.get("X-Account-Conflict")==="true")
        throw new Error("账套已切换，请刷新页面后重新打开")
      if (response.status===503) throw new Error("服务繁忙，请稍后重试")
      if (response.status===413) throw new Error("文件或请求过大，请分批处理")
      if (response.status===403) throw new Error("没有操作权限或请求来源不符，请刷新后重试")
      const text=await receive(response.text())
      let message=""
      try { message=JSON.parse(text)?.message } catch { /* proxy HTML */ }
      if (response.status===429 && (typeof message!=="string" || !message.trim()))
        throw new Error("目录导出繁忙，请稍后重试")
      throw new Error(message || (response.status===409 ? "资料已变化，请重新查询确认" : "请求失败（"+response.status+"）"))
    }
    return response
  }
  async function api<T>(path:string, data?:object, method?:string,file?:File) {
    const res=await send(path,data,method,file)
    return parseSales<T>(await receive(res.text()))
  }
  async function picture(path:string) {
    return receive((await send(path)).blob())
  }
  async function download(path:string,name:string,data?:object,file?:File) {
    const res=await send(path,data,undefined,file)
    const blob=await receive(res.blob())
    guard()
    const url=urls.create(blob)
    const link=document.createElement("a")
    link.download=name
    link.href=url
    link.click()
    return res.headers.get("X-Inquiry-Id")
  }
  return {api,picture,download}
}

// Keep the same identity for an uncertain retry, never reuse it for edited input.
export function writeRequest() {
  let previous="", id=""
  return {
    body<T extends object>(value:T) {
      const payload=JSON.stringify(value)
      if (!id || payload!==previous) { previous=payload; id=clientUuid() }
      return {...value,requestId:id}
    },
    done() { previous=id="" }
  }
}

export function englishText(value?:string|null) {
  return value && !/\p{Script=Han}/u.test(value) ? value : ""
}

export function useSales() {
  const session=useSessionStore()
  const switching=inject("workspaceSwitching",ref(false))
  const controller=new AbortController()
  const pending=ref(false), error=ref(""), notice=ref("")
  const busy=computed(()=>pending.value || switching.value)
  const account=session.accountSetId.value
  const urls=downloadUrls()
  const requestsFor=(signal:AbortSignal)=>transport(account,()=>session.accountSetId.value,signal,()=>switching.value,urls)
  const requests=requestsFor(controller.signal)
  watch(session.accountSetId,urls.clear,{flush:"sync"})
  onBeforeUnmount(()=>{controller.abort(); urls.clear()})
  async function run(action:()=>Promise<void>) {
    if (busy.value) return
    pending.value=true
    notice.value=error.value=""
    try { await action() }
    catch(e) { if (!controller.signal.aborted) error.value=e instanceof Error ? e.message : "请求失败，请重试" }
    finally { pending.value=false }
  }
  return {can:session.hasPermission, busy, error, notice, run, requestsFor, ...requests}
}
