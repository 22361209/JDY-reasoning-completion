import { computed, ref, watch } from "vue"
import { readWithin } from "../../../services/readWithin"
import { useSessionStore } from "../../../stores/session"
import { isDeliveryEntryAccessible } from "../../../app/deliveryEntryPolicy"
import type { Guidance } from "./routingModel"

export function routingAccess() {
  const session=useSessionStore()
  const read=computed(()=>isDeliveryEntryAccessible("production-routing") && session.hasPermission("production.routing.read"))
  const write=computed(()=>read.value && session.hasPermission("production.routing.write"))
  const scope=computed(()=>JSON.stringify([session.accountSetId.value,session.masterDataSessionKey.value,read.value,write.value]))
  function request<T>(path:string,signal:AbortSignal):Promise<T>
  function request(path:string,signal:AbortSignal,method:string,body?:unknown):Promise<unknown>
  async function request(path:string,signal:AbortSignal,method="GET",body?:unknown):Promise<unknown> {
    if(method==="GET") return readWithin(child=>send(path,child,method),signal)
    return send(path,signal,method,body)
  }
  async function send(path:string,signal:AbortSignal,method:string,body?:unknown):Promise<unknown> {
    const account=session.accountSetId.value
    const identity=scope.value
    if (!account || !(method==="GET"?read.value:write.value)) throw Error("没有工艺路线权限")
    const response=await fetch("/api/production/routings"+path,{
      method,signal,cache:"no-store",headers:{"X-Account-Set-Id":account,"Content-Type":"application/json"},
      body:body===undefined?undefined:JSON.stringify(body)
    })
    const text=await response.text()
    signal.throwIfAborted()
    if (identity!==scope.value || response.headers.get("X-Account-Conflict")==="true") throw Error("账套已切换，请重新进入")
    if (!response.ok) {
      let reason=""
      try { reason=JSON.parse(text).message } catch { /* Non-JSON transport error. */ }
      throw Error(response.status===403?"没有工艺路线权限":reason || "工艺路线请求失败，请刷新核对")
    }
    if (method==="GET" && !text) throw Error("工艺路线响应为空，请刷新核对")
    return text ? JSON.parse(text) : undefined
  }
  async function guidance(ids:string[],code:string,signal:AbortSignal,includeDisabled=false) {
    if (!read.value) return []
    if (code) return request<Guidance[]>("/guidance?productCode="+encodeURIComponent(code),signal)
    const rows:Guidance[]=[]
    const unique=[...new Set(ids.filter(Boolean))]
    for(let i=0;i<unique.length;i+=150) {
      rows.push(...await request<Guidance[]>("/guidance?productIds="+unique.slice(i,i+150).join(",")+(includeDisabled?"&includeDisabled=true":""),signal))
    }
    return rows
  }
  return {read,write,scope,request,guidance}
}

export function useGuidance(source:()=>{ids?:string[];code?:string;active?:boolean;compact?:boolean}) {
  const api=routingAccess()
  const rows=ref<Guidance[]>([]),error=ref(""),loading=ref(false)
  watch(()=>JSON.stringify([api.scope.value,source()]),(_,__,cleanup)=>{
    const {ids=[],code="",active=true,compact=false}=source()
    rows.value=[]
    error.value=""
    loading.value=false
    if (!api.read.value || !active || (!ids.length && !code)) return
    const controller=new AbortController()
    cleanup(()=>controller.abort())
    loading.value=true
    void api.guidance(ids,code,controller.signal,compact).then(value=>{
      if (!controller.signal.aborted) rows.value=value
    }).catch(()=>{
      if (!controller.signal.aborted) error.value="工艺指引暂不可用，请刷新核对"
    }).finally(()=>{ if (!controller.signal.aborted) loading.value=false })
  },{immediate:true,flush:"sync"})
  return {...api,rows,error,loading}
}
