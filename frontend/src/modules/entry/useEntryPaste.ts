import { inject, onBeforeUnmount } from "vue";
import type { OrderLineForm } from "../../app/documentModel";
import { pasteDecimal, pasteQuantity } from "../../app/entryPaste";
import type { PasteCandidate, PasteRow, PasteRequest } from "../../services/workspaceApi";

export type PasteOptions={
  documentType:string; partnerId?:string; partyCode?:string;
  hint?:string;
  warehouse?:(code:string,signal:AbortSignal)=>Promise<boolean>;
  verify?:(code:string,signal:AbortSignal)=>Promise<(PasteCandidate & {defaultWarehouseCode?:string})|undefined>;
  validate?:(code:string,qty:string,price:string)=>string;
  current?:()=>boolean; fallback?:string;
  apply:(lines:OrderLineForm[],signal:AbortSignal)=>string|void|Promise<string|void>;
};
export type Grid={
  rows:()=>unknown[];
  party?:()=>{partyCode?:string;partyId?:string};
  emptyPaste?:()=>boolean;
  snapshot?:()=>unknown;
  restore?:(data:any)=>void;
  editable:()=>boolean;
  dirty:()=>void;
  mode?:()=>PasteRequest["codeMode"];
  paste?:(index:number)=>PasteOptions|undefined;
  add?:()=>void;
};
export type GridScope={grid?:Grid; clear?:()=>void; capture?:()=>undefined|(()=>void)};
export function useEntryChange() {
  const scope=inject<GridScope>("entry-grid",{});
  return () => scope.clear?.();
}
export function useUndoCapture(){
  const scope=inject<GridScope>("entry-grid",{});
  return ()=>scope.capture?.();
}
export function useEntryGrid(grid:Grid) {
  const scope=inject<GridScope>("entry-grid",{});
  scope.grid=grid;
  onBeforeUnmount(()=>{if(scope.grid===grid) scope.grid=undefined;});
  return ()=>scope.capture?.();
}
export function requestPaste(event:ClipboardEvent,options:PasteOptions) {
  event.target?.dispatchEvent(new CustomEvent("entry-preview",{bubbles:true,detail:{text:event.clipboardData?.getData("text/plain"),options}}));
}
export function entryQuantity(raw:string,type:string,unit="") {
  return pasteQuantity(raw,type,unit);
}

export function validBatchQuantity(raw:string,type:string){
  raw=raw.trim();
  return /^\d+(?:\.\d{1,4})?$/.test(raw) && !!entryQuantity(raw,type);
}

export async function verifyPasteCodes<T>(codes:string[],signal:AbortSignal,verify:(code:string,signal:AbortSignal)=>Promise<T>){
  const verified=new Map<string,T>();
  for(const code of new Set(codes.filter(Boolean))){
    if(signal.aborted) break;
    verified.set(code,await verify(code,signal));
  }
  return verified;
}

export function previewRow(input:{customerPoNo?:string;quantity:string;price:string;rawCode:string;rawWarehouse:string},row:PasteRow,choice?:PasteCandidate,options?:PasteOptions) {
  const item=row.status==="UNIQUE"?row.candidates[0]:row.candidates.find(c=>c.productId===choice?.productId);
  const qty=entryQuantity(input.quantity,options?.documentType??"",item?.unit);
  const price=pasteDecimal(input.price);
  const error=options?.documentType==="salesOrder" && Array.from(input.customerPoNo ?? "").length>100 ? "客户订单号不能超过100字" :
    !input.rawCode?"缺少编码":row.status==="NOT_FOUND"?"未找到物料":
    row.warehouseStatus || input.rawWarehouse && !row.warehouseCode?"仓库未匹配":
    !item?"请选择物料":!qty || !/[1-9]/.test(qty)?"数量无效":(qty.split(".")[1]?.length??0)>4?"数量最多四位小数":
    input.price && options && /^(bom|productionPlan|outsourcing|materialScrap)/.test(options.documentType)?"此单不支持粘贴单价":
    input.price && !price?"单价无效":options?.validate?.(item.code,qty,price)??"";
  return {item,qty,price,error};
}
export function exceptional(row:{error:string;result:PasteRow}){
  return Boolean(row.error || row.result.status==="CANDIDATES");
}
export function oneStep() {
  let restore:(()=>void)|undefined;
  return {
    record(fn:()=>void){restore=fn;},
    clear(){restore=undefined;},
    undo(){const fn=restore;restore=undefined;fn?.();}
  };
}

export function pasteRowsVisible(rows:ReadonlyArray<{style:{display:string}}>) {
  return rows.every(row=>row.style.display!=="none");
}
