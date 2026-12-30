import { PERMISSIONS } from "../../../shared/standards/permissions/permissionCatalog.generated.ts";
import { computed, ref, watch } from "vue"
import { readWithin } from "../../../services/readWithin"
import { useSessionStore } from "../../../stores/session"
import { isDeliveryEntryAccessible } from "../../../app/deliveryEntryPolicy"
import type { Guidance } from "./routingModel"

export class RoutingAccountConflict extends Error {
  constructor() { super("账套已切换，请刷新后再操作") }
}

export function routingAccess() {
  const locked=ref(false),revoked=ref(false)
  const session=useSessionStore()
  const read=computed(()=>isDeliveryEntryAccessible("production-routing") && session.hasPermission(PERMISSIONS.PRODUCTION_ROUTING_READ))
  const write=computed(()=>read.value && session.hasPermission(PERMISSIONS.PRODUCTION_ROUTING_WRITE))
  const scope=computed(()=>JSON.stringify([session.accountSetId.value,session.masterDataSessionKey.value,read.value,write.value]))
  function request<T>(path:string,signal:AbortSignal):Promise<T>
  function request(path:string,signal:AbortSignal,method:string,body?:unknown):Promise<unknown>
  async function request(path:string,signal:AbortSignal,method="GET",body?:unknown):Promise<unknown> {
    if(method==="GET") return readWithin(child=>send(path,child,method),signal)
    return send(path,signal,method,body)
  }
  async function send(path:string,signal:AbortSignal,method:string,body?:unknown):Promise<unknown> {
    if (locked.value) throw new RoutingAccountConflict()
    if (revoked.value) throw Error("没有工艺路线权限")
    const account=session.accountSetId.value
    const identity=scope.value
    if (!account || !(method==="GET"?read.value:write.value)) throw Error("没有工艺路线权限")
    const response=await fetch("/api/production/routings"+path,{
      method,signal,cache:"no-store",headers:{"X-Account-Set-Id":account,"Content-Type":"application/json"},
      body:body===undefined?undefined:JSON.stringify(body)
    })
    if (response.status===409 && response.headers?.get?.("X-Account-Conflict")==="true") {
      locked.value=true
      throw new RoutingAccountConflict()
    }
    signal.throwIfAborted()
    if (response.status===403) {
      revoked.value=true
      if (!window.__bldFetchWrapped) window.dispatchEvent(new Event("partner-permission-refresh"))
      throw Error("没有工艺路线权限")
    }
    const text=await response.text()
    signal.throwIfAborted()
    if (locked.value || identity!==scope.value) {
      locked.value=true
      throw new RoutingAccountConflict()
    }
    if (revoked.value) throw Error("没有工艺路线权限")
    let data
    try { data=text ? JSON.parse(text) : undefined }
    catch { /* Transport may return HTML even on success. */ }
    if (!response.ok) {
      const reason=typeof data?.message==="string" ? data.message.trim() : ""
      throw Error(reason || (response.status===429?"请求过于频繁，请稍后重试":"工艺路线请求失败，请刷新核对"))
    }
    if ((method==="GET" || text) && data==null) throw Error("工艺路线响应格式异常，请刷新核对")
    return data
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
  return {read,write,scope,request,guidance,locked,revoked}
}

export function useGuidance(source:()=>{ids?:string[];code?:string;active?:boolean;compact?:boolean}, conflict?:()=>void) {
  const api=routingAccess()
  const rows=ref<Guidance[]>([]),error=ref(""),loading=ref(false)
  watch(api.locked,on=>{ if (on) conflict?.() },{flush:"sync"})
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
    }).catch(e=>{
      if (e instanceof RoutingAccountConflict) api.locked.value=true
      if (!controller.signal.aborted) error.value=api.locked.value?e.message:"工艺指引暂不可用，请刷新核对"
    }).finally(()=>{ if (!controller.signal.aborted) loading.value=false })
  },{immediate:true,flush:"pre"})
  return {...api,rows,error,loading}
}
