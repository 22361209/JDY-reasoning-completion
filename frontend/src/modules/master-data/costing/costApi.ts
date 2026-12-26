import {computed,ref,watch,onBeforeUnmount} from "vue"
import {useSessionStore} from "../../../stores/session"
import {access,type Card,type Benchmark} from "./model"
// Retained supplier tabs must refresh their projection after a card or market write.
const revision=ref(0)
export class StaleMarket extends Error {}
export function useCost(){
  const session=useSessionStore()
  const rights=computed(()=>access(session.hasPermission))
  const identity=computed(()=>JSON.stringify([session.accountSetId.value,session.masterDataSessionKey.value,rights.value]))
  // A consumer issues requests sequentially, including pagination.
  let current:AbortController|undefined
  function cancel(){current?.abort()}
  watch(identity,cancel,{flush:"sync"})
  onBeforeUnmount(cancel)
  async function api<T>(path:string,body?:unknown,method=body?"POST":"GET",signal?:AbortSignal):Promise<T>{
    cancel()
    current=new AbortController()
    const requestSignal=signal?AbortSignal.any([signal,current.signal]):current.signal;
    const account=session.accountSetId.value, key=identity.value
    if(!account) throw Error("请先选择账套")
    const response=await fetch("/api/master-data/tube-sheet-costing/"+path,{method,signal:requestSignal,headers:{"Content-Type":"application/json","X-Account-Set-Id":account},body:JSON.stringify(body)})
    const data=await response.json().catch(()=>null)
    requestSignal.throwIfAborted()
    if(key!==identity.value) throw Error("账套或权限已变更")
    if(response.status===409){
      if(response.headers?.get?.("X-Account-Conflict")==="true")throw Error("账套已切换，请刷新后重试")
      const message=data?.message || "数据或规则已变化，请刷新并重新预览"
      if(message==="内容已更新，请刷新后重试" || message==="影响物料已变化，请重新预览")throw new StaleMarket(message)
      throw Error(message)
    }
    if(!response.ok || !data) throw Error(data?.message || "读取失败，请刷新重试")
    if(method==="PUT" || path==="market/confirm")revision.value++
    return data as T
  }
  return {rights,identity,api,cancel}
}
export function useProjection<T extends Card|Benchmark>(path:"lookup"|"benchmarks",codes:()=>string[]){
  const {rights,identity,api}=useCost()
  const rows=ref<Record<string,T>>({})
  watch([identity,codes,revision],([,values],_,cleanup)=>{
    rows.value={}
    if(!rights.value.read || path==="benchmarks"&&!rights.value.prices || !values.length) return
    const controller=new AbortController()
    cleanup(()=>controller.abort())
    const unique=[...new Set(values.filter(Boolean))]
    async function load(){
      for(let i=0;!controller.signal.aborted && i<unique.length;i+=200){
        const batch=await api<T[]>(path,{codes:unique.slice(i,i+200),page:1},"POST",controller.signal)
        if(!controller.signal.aborted) rows.value={...rows.value,...Object.fromEntries(batch.map(x=>["card" in x?x.card.code:x.code,x]))}
      }
    }
    void load().catch(()=>{if(!controller.signal.aborted) rows.value={}})
  },{immediate:true})
  return rows
}
