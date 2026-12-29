export type RouteRow = {
  id:string; code:string; name:string; isTemplate:boolean; status:"ENABLED"|"DISABLED"
  version:number; remark:string; boundCount:number; stepSummary?:string
}
export type Step = {
  seq:number; stepName:string; execMode:"IN_HOUSE"|"OUTSOURCE"; workshop:string; workshopCode?:string
  vendorId:string|null; vendorName?:string; nextDestination:string; workInstruction:string; sopId:string|null
}
export type Product = {
  productId:string; name:string; code:string; spec:string; category:string
  routingId:string|null; routingVersion:number|null; routingName:string|null; status:string|null
}
export type Guidance = Step & {productId:string; productCode:string; status:string; sopCode?:string; routingName:string; routingId:string}

export function responsible(s:Step) {
  return s.execMode==="OUTSOURCE" ? s.vendorName || "外协厂待定" : s.workshop
}

export function currentStep(steps:Step[],place:string) {
  if (!place.trim()) return -1
  const found=steps.flatMap((s,i)=>[s.workshop,s.vendorName,s.execMode==="OUTSOURCE"?"委外加工":""].includes(place.trim()) ? [i] : [])
  const arrivals=steps.flatMap((s,i)=>[place.trim(),"送"+place.trim(),"入"+place.trim()].includes(s.nextDestination) ? [i+1] : [])
  const candidates=[...new Set([...found,...arrivals])]
  return candidates.length===1 && candidates[0]<steps.length ? candidates[0] : -1
}

export function groupGuidance(rows:Guidance[]) {
  const groups = new Map<string,Guidance[]>()
  for (const row of rows) {
    if (!groups.has(row.productId)) groups.set(row.productId,[])
    groups.get(row.productId)!.push(row)
  }
  return [...groups.values()]
}

export function printChain(rows:Guidance[],place:string) {
  const current=currentStep(rows,place)
  return rows.map((s,i)=>(current===i?"【本步】":"")+s.stepName+"（"+responsible(s)+"）→ "+s.nextDestination).join("　/　")
}

export function resequence(steps:Step[]) {
  steps.forEach((step,i)=>step.seq=(i+1)*10)
}
