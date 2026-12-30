import { searchParams } from "../../components/ui/searchTerms.ts"
import { clientUuid } from "../../services/clientUuid.ts"
import { readWithin } from "../../services/readWithin.ts"
import type { Rotation } from "./drawingCanvas"
import type { Item, Reading } from "./tolerance"

export type Product={id:string;code:string;name:string;spec:string}
export type Drawing={drawingId:string;productId:string;version:number;original:string;pages:{id:string;width:number;height:number}[]}
export type PointItem=Item & {bubble:number;samples:number;page:number;rotation:Rotation;x:number;y:number}
export type Spec=Drawing & {specId:string;specVersion:number;items:PointItem[]}
export type Baseline={activeInspection:Spec|null;latestDrawing:Drawing|null}
export type InspectionTarget={id:string;revision:number;status:"DRAFT"|"SUBMITTED"|"PASSED"|"FAILED"|"VOIDED";reportNo:string;canDelete:boolean;deleteRequiresReason:boolean}
export type Inspection=InspectionTarget & {ownDraft?:boolean;canManageReport?:boolean
  report?:{remark?:string;auditor?:string;auditedAt?:string;verdict?:"PASSED"|"FAILED";voidReason?:string;photoItems?:Record<string,string>}
  snapshot:Spec & {product?:Product;openedAt?:string;inspector?:string};readings:(Reading & {passed:boolean})[];photos:string[]}
export type Row= InspectionTarget & {code:string;name:string;version:number;openedAt:string}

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
    try{
      const active=local?AbortSignal.any([signal,local]):signal
      active.throwIfAborted()
      const response=await fetch("/api/quality/"+path,{signal:active,cache:"no-store",method:body?"POST":"GET",
        headers:{"Content-Type":"application/json","X-Account-Set-Id":account},body:JSON.stringify(body)})
      active.throwIfAborted()
      if(response.status===409 && response.headers.get("X-Account-Conflict")==="true")
        throw Object.assign(Error("账套已切换，请刷新后再操作"),{status:409,accountConflict:true})
      if(!response.ok) throw Object.assign(Error(response.status===409?
        "版本或状态已变化，请刷新后核对":response.status===403?"权限不足，请联系管理员":
        (await response.json().catch(()=>null))?.message || (response.status===404?"记录不存在或已删除":"请求未确认，请核对记录后重试")),{status:response.status})
      return response
    }catch(e){
      signal.throwIfAborted()
      local?.throwIfAborted()
      if(e instanceof Error && "status" in e)throw e
      throw Error("网络连接中断，请核对操作结果后重试")
    }
  }
  async function decoded(response:Response,active:AbortSignal){
    try{return await response.json()}
    catch{
      active.throwIfAborted()
      throw Error("无法读取服务器回执，请核对操作结果后重试")
    }
  }
  const deletions=new Map<string,string>()
  async function json<T>(path:string,body?:unknown,local?:AbortSignal):Promise<T> {
    if(body===undefined) return readWithin(async active=>{
      const result=await decoded(await request(path,undefined,active),active)
      active.throwIfAborted()
      return result
    },local ? AbortSignal.any([signal,local]) : signal)
    const result=await decoded(await request(path,body),signal)
    signal.throwIfAborted()
    return result
  }
  return {
    products:(q:string | string[],local?:AbortSignal)=>json<Product[]>("products?"+searchParams(q),undefined,local),
    versions:(id:string)=>json<Baseline>("products/"+id),
    archive:(id:string)=>json<Spec[]>("products/"+id+"/archive"),
    history:(page:number,id:string,q:string | string[]="",status="")=>json<Row[]>("inspections?page="+page+(id?"&product="+id:"")+
      (q.length?"&"+searchParams(q):"")+(status?"&status="+encodeURIComponent(status):"")),
    discard:async(doc:Pick<InspectionTarget,"id"|"revision">,reason?:string)=>{
      const key=JSON.stringify([doc.id,doc.revision,reason])
      const requestId=deletions.get(key)??clientUuid()
      deletions.set(key,requestId)
      const result=await json<{deleted:boolean}>("inspections/"+doc.id+"/discard",{requestId,expectedVersion:doc.revision,reason})
      if(result?.deleted===true)deletions.delete(key)
      return result
    },
    detail:(id:string,local?:AbortSignal)=>json<Inspection>("inspections/"+id,undefined,local),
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
    open:(spec:Spec,selected:string[],requestId:string)=>json<Inspection>("inspections",{
      requestId,stage:"DAILY",productId:spec.productId,specId:spec.specId,drawingId:spec.drawingId,
      expectedRevision:spec.specVersion,selected}),
    change:(doc:Inspection,action:"unaudit"|"void",reason:string)=>json<Inspection>("inspections/"+doc.id+"/"+action,
      {requestId:clientUuid(),expectedVersion:doc.revision,...(action==="void"?{reason}:{})}),
    preparePersist:async(doc:Inspection|undefined,spec:Spec,selected:string[],intent:"save"|"submit",requestId:string,
      readings:readonly Reading[],remark:string,keepPhotos:string[],uploads:{itemId:string;blob:Blob}[])=>{
      const photos=await Promise.all(uploads.map(async ({itemId,blob},i)=>({itemId,...await uploadData(blob,"scene-"+i+".jpg")})))
      // Capture the wire data once. Later changes to the editor must not alter a retry.
      const path=doc?"inspections/"+doc.id+"/"+intent:"inspections"
      const payload={
        requestId,expectedVersion:doc?.revision??spec.specVersion,
        ...(!doc?{intent,stage:"DAILY",productId:spec.productId,specId:spec.specId,drawingId:spec.drawingId}:{}),
        selected:[...selected],remark,replaceReadings:true,readings:readings.map(r=>({...r})),keepPhotos:[...keepPhotos],photos}
      return async()=>{
        const result=await json<Inspection>(path,payload)
        if(!result?.id || !Number.isInteger(result.revision) || (doc && doc.id!==result.id) ||
          (intent==="save"?result.status!=="DRAFT" || !result.snapshot:!["PASSED","FAILED"].includes(result.status)))
          throw Error("未收到完整检验报告回执，请核对操作结果")
        return result
      }
    },
    save:async(doc:Inspection,requestId:string,readings:readonly Reading[],photos:Blob[])=>{
      const files=await Promise.all(photos.map((photo,i)=>uploadData(photo,"scene-"+i+".jpg")))
      return json<Inspection>("inspections/"+doc.id+"/save",{expectedVersion:doc.revision,requestId,readings,photos:files})
    },
    submit:async(doc:Inspection,requestId:string,readings:readonly Reading[],photos:Blob[])=>{
      const files=await Promise.all(photos.map((photo,i)=>uploadData(photo,"scene-"+i+".jpg")))
      return json<Inspection>("inspections/"+doc.id+"/submit",{expectedRevision:doc.revision,requestId,readings,photos:files})
    }
  }
}
