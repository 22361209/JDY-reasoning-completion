import { onBeforeUnmount, ref } from "vue"
import { formatNumber } from "../../../shared/ui-constitution/numberFormat"
import { useSessionStore } from "../../../stores/session"
import type { TableCoreColumn } from "../../../components/table/TableCore.vue"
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
  if (file.size<=10*1024*1024) {
    const form = new FormData()
    form.append("request", new Blob([json],{type:"application/json"}), "request.json")
    form.append("file",file)
    return {body:form}
  }
  if (bytes.length>4096) throw new Error("大文件的指定候选或改价过多，请分批处理")
  const header = btoa(String.fromCharCode(...bytes)).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"")
  return {headers:{"Content-Type":"application/octet-stream","X-Inquiry-Request":header},body:file}
}

export function useSales() {
  const session=useSessionStore()
  const account=session.accountSetId.value
  const controller=new AbortController()
  const busy=ref(false), error=ref(""), notice=ref("")
  onBeforeUnmount(()=>controller.abort())
  async function run(action:()=>Promise<void>) {
    if (busy.value) return
    busy.value=true
    notice.value=error.value=""
    try { await action() }
    catch(e) { if (!controller.signal.aborted) error.value=e instanceof Error ? e.message : "请求失败，请重试" }
    finally { busy.value=false }
  }
  async function send(path:string, data?:object, method=data?"POST":"GET", file?:File) {
    if (!account || account!==session.accountSetId.value) throw new Error("账套已切换，请重新打开")
    const init=data?requestBody(data,file):{}
    const headers=new Headers(init.headers)
    headers.set("X-Account-Set-Id",account)
    const response=await fetch("/api/"+path,{...init,headers,method,signal:controller.signal,cache:"no-store"})
    if (!response.ok) {
      const detail=await response.json().catch(()=>null)
      const duplicate=path.startsWith("sales/prospects") && response.status===409
      throw new Error(duplicate ? "请核对正式客户、潜客是否重名或记录已变更（409）。"+(detail?.message || "") :
        detail?.message || (response.status===409 ? "资料或账套已变化，请重新查询确认" : "请求失败（"+response.status+"）"))
    }
    return response
  }
  async function api<T>(path:string, data?:object, method?:string,file?:File) {
    return parseSales<T>(await (await send(path,data,method,file)).text())
  }
  async function download(path:string,name:string,data?:object,file?:File) {
    const res=await send(path,data,undefined,file)
    const url=URL.createObjectURL(await res.blob())
    const link=document.createElement("a")
    link.download=name
    link.href=url
    link.click()
    setTimeout(()=>URL.revokeObjectURL(url),30000)
    return res.headers.get("X-Inquiry-Id")
  }
  return {can:session.hasPermission, busy, error, notice, run, send, api, download}
}
