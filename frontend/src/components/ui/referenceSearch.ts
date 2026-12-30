import type { MasterOption } from "../../app/documentModel"
import { fetchMasterCandidates, fetchProductCandidates, type ProductSelection } from "../../services/masterCandidateApi"
import { fetchCurrentBom } from "../../services/productionApi"
import type { ReferenceChoice } from "../fields/referenceChoices"

const lists = {
  warehouse:"warehouse-master-selector", supplier:"supplier-master-selector", customer:"customer-master-selector",
  productCategory:"product-category-list", unit:"unit-master-list", workshop:"production-department-list"
}
export type ReferenceKind = keyof typeof lists | "product" | "bom" | "sourceBill" | "employee" | "department"

function option(row:Record<string,unknown>):MasterOption {
  const values=Object.fromEntries(Object.entries(row).map(([key,value])=>[key,String(value??"")]))
  return {...values,code:values.code,name:values.name}
}

async function sources(q:string, signal:AbortSignal, account:string, productCode="") {
  const params=new URLSearchParams({q,productCode})
  const response=await fetch("/api/outsourcing/completion-sources?"+params,{
    signal,cache:"no-store",headers:{"X-Account-Set-Id":account}
  })
  if (response.status===409 && response.headers.get("X-Account-Conflict")==="true")
    throw Error("账套已切换，请刷新后重试")
  if (response.status===403) {
    if (!signal.aborted && !window.__bldFetchWrapped) window.dispatchEvent(new Event("partner-permission-refresh"))
    throw Error("无权选择来源单据")
  }
  if (!response.ok) throw Error("读取来源入库单失败")
  const rows:Record<string,string>[] = await response.json()
  return rows.map(row=>({
    code:row.code,snapshot:row.code,
    name:[row.taskNo && "任务 "+row.taskNo,row.saleNo && "销售 "+row.saleNo,row.productCode,row.productName].filter(Boolean).join(" · ")
  }))
}

export async function referenceSearch(kind:ReferenceKind, keyword:string, signal:AbortSignal, account:string,
    selection:ProductSelection="all", productCode?:string):Promise<ReferenceChoice[]> {
  if (!account) throw Error("请先选择账套")
  if (kind==="employee" || kind==="department") throw Error("请选择员工或部门")
  if (kind==="sourceBill") return sources(keyword,signal,account,productCode)
  if (kind==="bom") {
    if (!productCode) throw Error("请先选择子件物料")
    const result=await fetchCurrentBom(productCode,signal,account)
    if (!result.ok) throw Error(result.message || "无法查找当前 BOM")
    const row=result.data
    if (!row?.bomId || !row.versionNo || !row.code) return []
    const code=String(row.code), name=String(row.productName || productCode)+" V"+row.versionNo
    return (code+" "+name).toLowerCase().includes(keyword.toLowerCase())
      ? [{code,name,snapshot:code,option:option(row)}] : []
  }
  const query={keyword,page:1,pageSize:50}
  const result=kind==="product" ? await fetchProductCandidates(query,selection,signal)
    : await fetchMasterCandidates(lists[kind],query,signal)
  if (!result.ok || !result.data) throw Error(result.message || "无法读取候选资料")
  return result.data.rows.map(option).filter(item=>item.code).map(item=>({
    code:item.code,name:[item.name,item.spec].filter(Boolean).join(" · "),
    snapshot:kind==="unit"?item.name:item.code, option:item
  }))
}
