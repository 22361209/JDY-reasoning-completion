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
  return !status || status==="DRAFT"?"草稿":status==="VOIDED"?"已作废":status==="SUBMITTED"?"已提交":"已审核"
}
export function verdict(doc?:Inspection){
  const status=doc?.report?.verdict || doc?.status
  return status==="PASSED"?"合格":status==="FAILED"?"不合格":"待判定"
}
export function reportActions(doc:Inspection|undefined,rights:{record:boolean;view:boolean},busy:boolean,dirty:boolean,ready:boolean){
  const draft=!doc || doc.status==="DRAFT"
  const edit=rights.record && draft && ready
  const manage=rights.view && rights.record && !!doc?.canManageReport
  const print=!!doc && (rights.view || rights.record && draft && !!doc.ownDraft)
  return [
    {key:"save",label:"保存",enabled:edit},
    {key:"saveNew",label:"保存并新增",enabled:rights.record && (!dirty || edit)},
    {key:"audit",label:"审核",enabled:edit},
    {key:"unaudit",label:"反审",enabled:manage && (doc?.status==="PASSED" || doc?.status==="FAILED")},
    {key:"void",label:"作废",enabled:manage && doc?.status!=="VOIDED"},
    {key:"delete",label:"删除",enabled:rights.record && !!doc?.canDelete && doc.deleteRequiresReason===!draft},
    {key:"print",label:"打印",enabled:print,visible:print || !doc && rights.record,title:dirty?"打印上次保存的报告":"打印预览"}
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
