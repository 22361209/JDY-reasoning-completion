import { readWithin } from "../../../services/readWithin.ts";
import { clientUuid } from "../../../services/clientUuid.ts";
import type { PendingTransfer, Receipt, Light } from "./plantTransferModel";

export interface Option { id:string; code:string; name:string; unit?:string; spec?:string }
export interface Options { warehouses:Option[]; products:Option[] }
export interface Leg { productId:string; sourceId:string; targetId:string; qty:string; completionLineId?:string }
export interface Shipment extends PendingTransfer { spec?:string; dispatchDate?:string; dispatchId:string; state:string; name:string; expired:boolean; receivedQty:string }
export interface Variance extends Shipment { id:string; shortage:string; variancePending:string; lost:string }
export interface Station {
  taskId:string; taskNo:string; warehouseId:string; warehouse:string; operation:string; version:string; threshold:string;
  board:{parentCode:string; targetSets:string; readySets:string; projectedSets:string; bottlenecks:string[];
    rows:{component:{productId:string; sourceWarehouseQty:string|null; inTransitQty:string; targetWarehouseQty:string};
      requiredQty:string; gapQty:string; projectedGapQty:string; light:Light}[]}
}
export class TransferError extends Error {
  status:number;
  constructor(status:number,message:string) { super(message); this.status=status; }
}
export class ScopeConflict extends TransferError {}
export const quantity=(s:string)=>String(s).replace(/(\.\d*?)0+$/,"$1").replace(/\.$/,"");
export function normalizeTicket(row:Shipment) {
  return {...row,dispatchQty:quantity(row.dispatchQty),ticket:row.expired?"":row.ticket.replace(/^BLD-PT:1:/,"")};
}

export function transferApi(account:string,signal:AbortSignal,current:()=>string,page=()=>signal) {
  let blocked=false;
  function check() {
    if(signal.aborted || !account || current()!==account) throw new DOMException("账套请求已失效","AbortError");
    if(blocked) throw new ScopeConflict(409,"账套已切换，请重新进入工作台");
  }
  async function request<T>(url:string,body?:object,active=page()):Promise<T> {
    active=AbortSignal.any([signal,active]);
    active.throwIfAborted();
    check();
    const response=await fetch(url,{method:body?"POST":"GET",signal:active,cache:"no-store",
      headers:{"X-Account-Set-Id":account,"Content-Type":"application/json"},
      body:body?JSON.stringify(body):undefined});
    active.throwIfAborted();
    check();
    if(response.status===409 && response.headers.get("X-Account-Conflict")==="true") {
      blocked=true;
      throw new ScopeConflict(409,"账套已切换，请重新进入工作台");
    }
    if(response.status===403) {
      const body=await response.json().catch(()=>null);
      active.throwIfAborted();
      check();
      const message=body?.code==="TRANSFER_KEEPER_REQUIRED" && typeof body.message==="string" && body.message.trim()
        ? body.message : "当前账号无权操作此仓库";
      throw new TransferError(403,message);
    }
    if(response.status===409) {
      const body=await response.json().catch(()=>null);
      active.throwIfAborted();
      check();
      throw new TransferError(409,typeof body?.message==="string" && body.message.trim()
        ? body.message : "版本、库存或票据已变化，请刷新重读");
    }
    if(!response.ok) throw new TransferError(response.status,response.status===404?"未找到回执":"操作未确认，请核对单据或数量");
    const text=await response.text();
    active.throwIfAborted();
    check();
    return text ? JSON.parse(text,(key:string,val:unknown,ctx?:{source?:string})=>
      /(?:Qty|Sets)$/.test(key) && (typeof val==="number" || typeof val==="string")?quantity(ctx?.source && typeof val==="number"?ctx.source:String(val)):val) : undefined as T;
  }
  // Ticket verification is a read-only POST. Receipt mutations never inherit this deadline.
  function read<T>(url:string,local?:AbortSignal,body?:object) {
    // Disconnect the completed transport before readWithin disposes its timeout signal.
    return readWithin(async active=>{
      const transport=new AbortController();
      const cancel=()=>transport.abort(active.reason);
      active.addEventListener("abort",cancel,{once:true});
      try { return await request<T>(url,body,transport.signal); }
      finally { active.removeEventListener("abort",cancel); }
    },AbortSignal.any([signal,page(),...(local?[local]:[])]));
  }
  return {
    request,read,
    pending:(local?:AbortSignal)=>read<Shipment[]>("/api/inventory/in-transit/pending",local),
    verify:(ticket:string,local?:AbortSignal)=>read<Shipment>("/api/inventory/in-transit/tickets/verify",local,{ticket}),
    receive:(row:Receipt,requestId:string)=>request<{receivedQty:string;billNo?:string}>(`/api/inventory/in-transit/${row.lineId}/receive`,
      {requestId,version:row.version,ticket:"BLD-PT:1:"+row.ticket,receivedQty:row.receivedQty,...(row.confirmShortage?{confirmShortage:true}:{})}),
    receipt:(id:string,local?:AbortSignal)=>read<{receivedQty:string;billNo?:string}>(`/api/inventory/in-transit/receipts/${id}`,local),
    cancel:(row:Shipment)=>request(`/api/inventory/in-transit/${row.lineId}/cancel`,{requestId:clientUuid(),version:row.version,returned:true}),
    reissue:(row:Shipment)=>request(`/api/inventory/in-transit/${row.lineId}/reissue-ticket`,{requestId:clientUuid(),expectedVersion:row.version}),
    dispatches:(no="",local?:AbortSignal)=>read<Shipment[]>(`/api/inventory/in-transit/dispatches?billNo=${encodeURIComponent(no)}`,local),
    options:(word="",local?:AbortSignal)=>read<Options>(`/api/inventory/in-transit/options?keyword=${encodeURIComponent(word)}`,local),
    dispatch:(id:string)=>request(`/api/inventory/in-transit/${id}/dispatch`,{requestId:clientUuid(),expectedVersion:0}),
    voidDraft:(id:string)=>request(`/api/inventory/in-transit/${id}/void`,{requestId:clientUuid(),expectedVersion:0}),
    manifest:(id:string,local?:AbortSignal)=>read<Shipment[]>(`/api/inventory/in-transit/${id}/manifest`,local),
    variances:(local?:AbortSignal)=>read<Variance[]>("/api/inventory/in-transit/variances",local),
    resolve:(row:Variance,kind:string,qty:string,reason:string)=>request<{closed:boolean}>(`/api/inventory/in-transit/variances/${row.id}/resolve`,
      {requestId:clientUuid(),version:row.version,kind,qty,reason}),
    stations:()=>request<Station[]>("/api/production/relay-kanban"),
    threshold:(station:Station,threshold:string|null)=>request("/api/production/relay-kanban/threshold",
      {taskId:station.taskId,warehouseId:station.warehouseId,expectedVersion:station.version,threshold}),
    direct:(bill:string,body:object)=>request<{status:"AUDITED";version:string|number;billNo:string}>(`/api/production/product-ins/${encodeURIComponent(bill)}/audit`,body)
  };
}
