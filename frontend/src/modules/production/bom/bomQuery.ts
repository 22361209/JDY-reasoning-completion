import { runOutputTransfer } from "../../../services/outputPipeline.ts"
import { productionResponse } from "../../../services/productionResponse.ts";

export type QuerySeed = { bomId?: string; productCode: string };
export type CellRow = Record<string, string | number | boolean>;
type Diff = {
  headerDiffs: { field: string; before: string; after: string }[];
  lineDiffs: { type: string; before?: CellRow; after?: CellRow }[];
};
const labels: Record<string,string> = {
  baseQtyText:"母件数量", remark:"备注", code:"BOM 编码", productCode:"母件编码", bomCategory:"类别",
  qtyText:"材料用量", productQtyText:"产品产量", unitUsageText:"单位用量", fixedLossQtyText:"固定损耗",
  lossRateText:"损耗率%", childBomCode:"子件 BOM", childBomVersion:"子件版本", lineRemark:"行备注",
  issueMethod:"领料方式", issueWarehouseCode:"发料仓库"
};

export function summarizeDiff(data: Diff) {
  const rows = data.headerDiffs.map(h => ["表头", labels[h.field], h.before, h.after]);
  for (const {type, before, after} of data.lineDiffs) {
    if (type === "UNCHANGED") continue;
    const label = type === "ADDED" ? "新增" : type === "REMOVED" ? "删除" : "修改";
    const start = rows.length;
    for (const [key,title] of Object.entries(labels)) {
      const left = String(before?.[key] ?? "");
      const right = String(after?.[key] ?? "");
      if (left !== right) rows.push([label+" "+(after ?? before)?.materialCode, title, left, right]);
    }
    if (type === "MODIFIED" && rows.length === start) {
      rows.push([label+" "+(after ?? before)?.materialCode, "精确单位用量", "四位显示相同", "实际用量已变更"]);
    }
  }
  return rows;
}

const root = "/api/production/boms/";
export async function compareBom(base: string, saved: string, draft: unknown) {
  const path = saved ? encodeURIComponent(saved)+"/diff" : "diff-preview";
  const response = await fetch(root+path+"?baseId="+encodeURIComponent(base), saved ? {} : {
    method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(draft)
  });
  if (!response.ok) throw new Error((await productionResponse(response, root + path)).message);
  return summarizeDiff(await response.json());
}

export async function queryBom(seed: QuerySeed, reverse: boolean, demand: string, all: boolean, csv: boolean, signal: AbortSignal) {
  const params = new URLSearchParams();
  if (seed.bomId && !reverse) params.set("bomId",seed.bomId);
  else params.set("productCode",seed.productCode.trim());
  if (reverse) params.set("scope",all ? "all" : "current");
  else params.set("demandQty",demand);
  const url = root+(reverse ? "where-used" : "explosion");
  if (csv) {
    const result = await runOutputTransfer({
      url:url+"/export.csv?"+params, signal, title:(reverse?"BOM反查_":"BOM展开_")+seed.productCode,
      ext:"csv", mode:"blob"
    });
    return result;
  }
  const response = await fetch(url+"?"+params, {signal});
  if (!response.ok) throw new Error(response.status === 409 ? "引用循环、版本异常或超过 20 层、500 节点限制。" :
    response.status === 403 ? "没有查询权限。" : "请检查物料编码、可用版本和需求量。");
  return response.json();
}
