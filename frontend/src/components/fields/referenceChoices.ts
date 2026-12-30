export type ReferenceChoice = { code:string; name:string; snapshot?:string; option?:import("../../app/documentModel").MasterOption }
export type ReferenceSearch = (q:string, signal:AbortSignal)=>Promise<ReferenceChoice[]>

export async function staffChoices(kind:"department"|"employee",account:string,q:string,signal:AbortSignal):Promise<ReferenceChoice[]> {
  const path=kind==="department"?"/api/master-data/company-departments":"/api/master-data/active-employees?q="+encodeURIComponent(q.slice(0,200))
  const response=await fetch(path,{
    cache:"no-store",signal,headers:{"X-Account-Set-Id":account}
  })
  if (response.status===409 && response.headers?.get?.("X-Account-Conflict")==="true")
    throw Error("账套已切换，请刷新后重试")
  if (response.status===403) {
    if (!signal.aborted && !window.__bldFetchWrapped) window.dispatchEvent(new Event("partner-permission-refresh"))
    throw Error("无权查看员工或公司部门，请联系管理员")
  }
  if (!response.ok) throw Error("资料读取失败，请刷新后重试")
  const rows=await response.json()
  if(kind==="employee") return rows
  const departments=rows as {code:string;path:string;snapshot:string}[]
  const term=q.slice(0,200).toLowerCase()
  return departments.filter(d=>(d.code+" "+d.path).toLowerCase().includes(term))
    .slice(0,50).map(d=>({code:d.code,name:d.path,snapshot:d.snapshot}))
}
