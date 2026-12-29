import { clientUuid } from "../../services/clientUuid.ts"
import { readWithin } from "../../services/readWithin.ts"
import type { Rotation } from "./drawingCanvas"
import type { Item, Reading } from "./tolerance"

export type Product={id:string;code:string;name:string;spec:string}
export type Drawing={drawingId:string;productId:string;version:number;original:string;pages:{id:string;width:number;height:number}[]}
export type PointItem=Item & {bubble:number;samples:number;page:number;rotation:Rotation;x:number;y:number}
export type Spec=Drawing & {specId:string;specVersion:number;items:PointItem[]}
export type Baseline={activeInspection:Spec|null;latestDrawing:Drawing|null}
export type Fields={heat:string}
export type InspectionTarget={id:string;revision:number;status:"DRAFT"|"SUBMITTED"|"PASSED"|"FAILED";canDelete:boolean;deleteRequiresReason:boolean}
export type Inspection=InspectionTarget & {ownDraft?:boolean;snapshot:Spec & Fields & {product?:Product;openedAt?:string};readings:(Reading & {passed:boolean})[];photos:string[]}
export type Row=Fields & InspectionTarget & {code:string;name:string;version:number;openedAt:string}

export function uploadData(blob:Blob,name:string):Promise<{name:string;mime:string;data:string}> {
  return new Promise((resolve,reject)=>{
    const reader=new FileReader()
    reader.onload=()=>resolve({name,mime:blob.type,data:String(reader.result).split(",")[1]})
    reader.onerror=()=>reject(Error("文件读取失败"))
    reader.readAsDataURL(blob)
  })
}

export function qualityApi(account:string,signal:AbortSignal) {
  async function request(path:string,body?:unknown,local?:AbortSignal) {
    const active=local?AbortSignal.any([signal,local]):signal
    active.throwIfAborted()
    const response=await fetch("/api/quality/"+path,{signal:active,cache:"no-store",method:body?"POST":"GET",
      headers:{"Content-Type":"application/json","X-Account-Set-Id":account},body:JSON.stringify(body)})
    active.throwIfAborted()
    if(response.status===409 && response.headers.get("X-Account-Conflict")==="true")
      throw Object.assign(Error("账套已切换，请刷新后再操作"),{status:response.status})
    if(!response.ok) throw Object.assign(Error(response.status===409?
      "版本或状态已变化，请刷新后核对":response.status===403?"权限不足，请联系管理员":
      (await response.json().catch(()=>null))?.message || "请求未确认，请核对记录后重试"),{status:response.status})
    return response
  }
  async function json<T>(path:string,body?:unknown,local?:AbortSignal):Promise<T> {
    if(body===undefined) return readWithin(async active=>{
      const result=await (await request(path,undefined,active)).json()
      active.throwIfAborted()
      return result
    },local ? AbortSignal.any([signal,local]) : signal)
    const result=await (await request(path,body)).json()
    signal.throwIfAborted()
    return result
  }
  return {
    products:(q:string,local?:AbortSignal)=>json<Product[]>("products?q="+encodeURIComponent(q),undefined,local),
    versions:(id:string)=>json<Baseline>("products/"+id),
    archive:(id:string)=>json<Spec[]>("products/"+id+"/archive"),
    history:(page:number,id:string)=>json<Row[]>("inspections?page="+page+(id?"&product="+id:"")),
    discard:(doc:Pick<InspectionTarget,"id"|"revision">,reason?:string)=>
      json<{deleted:boolean}>("inspections/"+doc.id+"/discard",{expectedVersion:doc.revision,reason}),
    detail:(id:string)=>json<Inspection>("inspections/"+id),
    blob:(path:string,local?:AbortSignal)=>readWithin(async active=>{
      const file=await (await request(path,undefined,active)).blob()
      active.throwIfAborted()
      return file
    },local ? AbortSignal.any([signal,local]) : signal),
    upload:async(productId:string,expectedRevision:number,file:File)=>{
      if(file.size>10485760 || !/\.(pdf|jpe?g|png)$/i.test(file.name)) throw Error("请选择 10 MiB 以内的 PDF、PNG 或 JPEG")
      const ext=file.name.split(".").at(-1)!
      return json<Drawing>("drawings",{productId,requestId:clientUuid(),expectedRevision,...await uploadData(file,"drawing."+ext)})
    },
    publish:(drawing:Drawing,expectedRevision:number,items:PointItem[])=>json<Spec>("specs",{
      requestId:clientUuid(),stage:"DAILY",expectedRevision,productId:drawing.productId,drawingId:drawing.drawingId,items}),
    open:(spec:Spec,selected:string[],fields:Fields,requestId:string)=>json<Inspection>("inspections",{
      requestId,stage:"DAILY",productId:spec.productId,specId:spec.specId,drawingId:spec.drawingId,
      expectedRevision:spec.specVersion,selected,heat:fields.heat}),
    submit:async(doc:Inspection,requestId:string,readings:readonly Reading[],photos:Blob[])=>{
      const files=await Promise.all(photos.map((photo,i)=>uploadData(photo,"scene-"+i+".jpg")))
      return json<Inspection>("inspections/"+doc.id+"/submit",{expectedRevision:doc.revision,requestId,readings,photos:files})
    }
  }
}
