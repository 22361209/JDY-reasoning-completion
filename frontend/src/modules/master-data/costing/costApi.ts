import {computed,ref,watch} from "vue"
import {useSessionStore} from "../../../stores/session"
import {access,type Card,type Benchmark} from "./model"
// Retained supplier tabs must refresh their projection after a card or market write.
const revision=ref(0)
export function useCost(){
  const session=useSessionStore()
  const rights=computed(()=>access(session.hasPermission))
  const identity=computed(()=>JSON.stringify([session.accountSetId.value,session.masterDataSessionKey.value,rights.value]))
  async function api<T>(path:string,body?:unknown,method=body?"POST":"GET"):Promise<T>{
    const account=session.accountSetId.value, key=identity.value
    if(!account) throw Error("请先选择账套")
    const response=await fetch("/api/master-data/tube-sheet-costing/"+path,{method,headers:{"Content-Type":"application/json","X-Account-Set-Id":account},body:JSON.stringify(body)})
    const data=await response.json().catch(()=>null)
    if(key!==identity.value) throw Error("账套或权限已变更")
    if(response.status===409) throw Error("数据或规则已变化，请刷新并重新预览")
    if(!response.ok || !data) throw Error(data?.message || "读取失败，请刷新重试")
    if(method==="PUT" || path==="market/confirm")revision.value++
    return data as T
  }
  return {rights,identity,api}
}
export function useProjection<T extends Card|Benchmark>(path:"lookup"|"benchmarks",codes:()=>string[]){
  const {rights,identity,api}=useCost()
  const rows=ref<Record<string,T>>({})
  watch([identity,codes,revision],([,values],_,cleanup)=>{
    rows.value={}
    if(!rights.value.read || path==="benchmarks"&&!rights.value.prices || !values.length) return
    let live=true
    cleanup(()=>{live=false})
    const unique=[...new Set(values.filter(Boolean))]
    async function load(){
      for(let i=0;live && i<unique.length;i+=200){
        const batch=await api<T[]>(path,{codes:unique.slice(i,i+200),page:1})
        if(live) rows.value={...rows.value,...Object.fromEntries(batch.map(x=>["card" in x?x.card.code:x.code,x]))}
      }
    }
    void load().catch(()=>{if(live) rows.value={}})
  },{immediate:true})
  return rows
}
