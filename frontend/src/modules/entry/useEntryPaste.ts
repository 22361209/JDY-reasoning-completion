import { inject, onBeforeUnmount } from "vue";
import type { OrderLineForm } from "../../app/documentModel";
import { pasteDecimal } from "../../app/entryPaste";
import type { PasteCandidate, PasteRow, PasteRequest } from "../../services/workspaceApi";

export type PasteOptions={
  local?:boolean; documentType:string; partnerId?:string; fallback?:string;
  apply:(lines:OrderLineForm[])=>string|void|Promise<string|void>;
};
export type Grid={
  rows:()=>unknown[];
  editable:()=>boolean;
  dirty:()=>void;
  mode?:()=>PasteRequest["codeMode"];
  paste?:(index:number)=>PasteOptions|undefined;
  add?:()=>void;
};
export type GridScope={grid?:Grid; capture?:()=>undefined|(()=>void)};
export function useEntryGrid(grid:Grid) {
  const scope=inject<GridScope>("entry-grid",{});
  scope.grid=grid;
  onBeforeUnmount(()=>{if(scope.grid===grid) scope.grid=undefined;});
  return ()=>scope.capture?.();
}
export function requestPaste(event:ClipboardEvent,options:PasteOptions) {
  event.target?.dispatchEvent(new CustomEvent("entry-preview",{bubbles:true,detail:{text:event.clipboardData?.getData("text/plain"),options}}));
}
export function previewRow(input:{quantity:string;price:string;rawCode:string;rawWarehouse:string},row:PasteRow,choice?:PasteCandidate) {
  const item=row.status==="UNIQUE"?row.candidates[0]:row.candidates.find(c=>c.productId===choice?.productId);
  const qty=pasteDecimal(input.quantity,item?.unit);
  const price=pasteDecimal(input.price);
  const error=!input.rawCode?"缺少编码":row.status==="NOT_FOUND"?"未找到物料":
    row.warehouseStatus || input.rawWarehouse && !row.warehouseCode?"仓库未匹配":
    !item?"请选择物料":!qty || !/[1-9]/.test(qty)?"数量无效":input.price && !price?"单价无效":"";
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
