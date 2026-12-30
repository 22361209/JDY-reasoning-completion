import { PERMISSIONS } from "../../shared/standards/permissions/permissionCatalog.generated.ts"
import { permissionReason } from "../../shared/standards/permissions/permissionReason.ts"
import { resolveStatus } from "../../shared/standards/status/statusRegistry.ts"
import { defineAction } from "../../components/actions/actionRegistry.ts"
import { interval, judge, signedDeviation, type Reading } from "./tolerance.ts"
import type { Inspection, PointItem } from "./qualityApi"

export function standard(item:PointItem){
  if(item.kind==="QUALITATIVE")return ["定性检验","合格 / 不合格"]
  const {minVal,maxVal}=interval(item)
  if(minVal===null)return ["≤ "+maxVal]
  if(maxVal===null)return ["≥ "+minVal]
  const range=minVal+" ～ "+maxVal
  if(!("nominal" in item))return [range]
  return [item.nominal+" ("+signedDeviation(item.upper)+" / "+signedDeviation(item.lower)+")",range]
}
export function stateLabel(status?:Inspection["status"]){
  return resolveStatus(status === "PASSED" || status === "FAILED" ? "doc.AUDITED" : status || "doc.DRAFT").label
}
export function verdict(doc?:Inspection){
  const status=doc?.report?.verdict || doc?.status
  return resolveStatus(status==="PASSED" || status==="FAILED" ? status : "UNDECIDED", "quality").label
}
export function reportActions(doc:Inspection|undefined,rights:{record:boolean;view:boolean},busy:boolean,dirty:boolean,ready:boolean){
  const draft=!doc || doc.status==="DRAFT"
  const edit=rights.record && draft && ready
  const recordReason=rights.record ? undefined : permissionReason(PERMISSIONS.QUALITY_INSPECTION_RECORD)
  const manageReason=recordReason ?? (!rights.view ? permissionReason(PERMISSIONS.QUALITY_INSPECTION_VIEW) : !doc?.canManageReport ? "当前角色无权管理检验报告" : undefined)
  const manage=rights.view && rights.record && !!doc?.canManageReport
  const print=!!doc && (rights.view || rights.record && draft && !!doc.ownDraft)
  return [
    defineAction("save",{title:recordReason,enabled:rights.record && draft}),
    defineAction("saveNew",{label:draft?"保存并新增":"新增",title:recordReason,enabled:rights.record && (!dirty || edit)}),
    defineAction("audit",{title:recordReason,enabled:edit}),
    defineAction("unaudit",{title:manageReason,enabled:manage && (doc?.status==="PASSED" || doc?.status==="FAILED")}),
    defineAction("void",{title:manageReason,enabled:manage && doc?.status!=="VOIDED"}),
    defineAction("delete",{title:recordReason,enabled:rights.record && !!doc?.canDelete && doc.deleteRequiresReason===!draft}),
    defineAction("print",{enabled:print,visible:print || !doc && rights.record,title:dirty?"打印上次保存的报告":"打印预览"})
  ].map(a=>({...a,enabled:a.enabled && !busy}))
}

export function sampleRows(items:PointItem[],history:readonly Reading[]){
  const groups=new Map<string,Reading[]>()
  const key=(id:string,sample:number)=>JSON.stringify([id,sample])
  for(const r of history){
    const k=key(r.id,r.sample)
    if(!groups.has(k))groups.set(k,[])
    groups.get(k)!.push(r)
  }
  return items.flatMap(item=>Array.from({length:item.samples},(_,index)=>{
    const sample=index+1,k=key(item.id,sample)
    const rounds=groups.get(k)??[]
    return {item,sample,key:k,rounds,value:rounds.at(-1)?.value??"",passed:(rounds.at(-1) as Inspection["readings"][number]|undefined)?.passed}
  }))
}
export type Sample=ReturnType<typeof sampleRows>[number]
export function judgment(row:Sample){
  try{return judge(row.item,row.value)}catch{return "INVALID"}
}
export function collect(rows:Sample[],audit:boolean):Reading[]{
  return rows.flatMap(row=>{
    const result=judgment(row)
    if(result==="INVALID" || result==="PENDING" && audit)
      throw Error("请核对气泡 "+row.item.bubble+" 的样件 "+row.sample+" 读数")
    if(result==="PENDING")return []
    const previous=row.rounds.slice(0,-1)
    return [...previous,{id:row.item.id,sample:row.sample,round:previous.length,value:row.value}]
  })
}
