import { PERMISSIONS } from "../../../shared/standards/permissions/permissionCatalog.generated.ts";
import { searchParams } from "../../../components/ui/searchTerms.ts"
import { clientUuid } from "../../../services/clientUuid.ts"
import type { Part, Sop } from "./weldingSopModel"

export class AccountConflict extends Error {
  constructor() { super("账套已切换，请刷新后重新打开指导书") }
}

export function weldingIdentity(session:ReturnType<typeof import("../../../stores/session").useSessionStore>) {
  return JSON.stringify([session.accountSetId.value,session.masterDataSessionKey.value,
    session.hasPermission(PERMISSIONS.PRODUCTION_WELDING_SOP_VIEW),session.hasPermission(PERMISSIONS.PRODUCTION_WELDING_SOP_MANAGE),
    session.hasPermission(PERMISSIONS.PRODUCTION_WELDING_SOP_PUBLISH)])
}

export type Row = {
  productId:string; productCode:string; productName:string; spec:string; version:number
  status:string; updatedAt:string; fixtureCode:string; bomCode:string; hasCurrent:boolean
}
type Content = Omit<Sop,"productCode"|"productName"|"version"|"status"|"childPhotos">
export type Detail = Pick<Sop,"productCode"|"productName"|"version"|"status"> & {
  productId:string; parts:Part[]; revision:number; bomRevision:string; bomChanged:boolean
  document:{content:Content;childPhotos:Record<string,string>}|null
}
type Upload = {name:string;mime:string;data:string}
type Receipt = {version:number;revision:number;published:boolean}
export function photoIds(s:Sop) {
  const ids=[...Object.values(s.childPhotos ?? {}),...s.fixturePhotos.map(p=>p.photoId),
    ...s.steps.map(p=>p.photoId),s.finishedPhotoId]
  return [...new Set(ids.filter((id):id is string=>!!id))]
}

export function weldingApi(account:string, scope:AbortSignal) {
  const base="/api/production/welding-sops"
  async function request<T>(path:string,body?:object,photo=false):Promise<T> {
    scope.throwIfAborted()
    const response=await fetch(base+path,{signal:scope,cache:"no-store",method:body?"POST":"GET",
      headers:{"Content-Type":"application/json","X-Account-Set-Id":account},body:body?JSON.stringify(body):undefined})
    scope.throwIfAborted()
    if(response.status===409 && response.headers.get("X-Account-Conflict")==="true") throw new AccountConflict()
    if(!response.ok) {
      if(response.status===403) throw new Error("无权访问焊接指导书")
      if(response.status===409) throw new Error("当前版本或 BOM 已变化，请核对")
      if(response.status===413) throw new Error("照片或请求过大，请压缩后重试")
      if(response.status===503) throw new Error("私图服务暂时不可用，请稍后重试")
      if(response.status===400) {
        const result=await response.json().catch(()=>null)
        scope.throwIfAborted()
        throw new Error(result?.message || "请核对 SOP 参数与照片")
      }
      throw new Error("未能读取或提交指导书，请检查照片与网络")
    }
    const result=photo?await response.blob():await response.json()
    scope.throwIfAborted()
    return result
  }
  return {
    list:(q:string | string[],edit:boolean,newOnly:boolean)=>request<Row[]>((edit?"/editor":"")+"?"+searchParams(q)+"&candidates="+newOnly),
    current:(code:string)=>request<Detail>("/current?productCode="+encodeURIComponent(code)),
    detail:(id:string,edit:boolean)=>request<Detail>((edit?"/editor/":"/")+id),
    photo:(id:string,edit:boolean,photo:string,revision:number)=>request<Blob>(
      (edit?"/editor/":"/")+id+"/photos/"+photo+"?revision="+revision,undefined,true),
    discard:(id:string,expectedVersion:number)=>request<{deleted:boolean}>("/"+id+"/discard",{expectedVersion}),
    submit:(id:string,action:string,body:object)=>request<Receipt>("/"+id+"/"+action,body)
  }
}

export function documentSession(api:ReturnType<typeof weldingApi>, detail:Detail) {
  const {productId,productCode,productName,version,status,document,bomRevision}=detail
  const sop:Sop={productCode,productName,version,status,childPhotos:document?.childPhotos ?? {},
    ...(document?.content ?? {fixtureCode:"",fixturePhotos:[],steps:[],finishedPhotoId:null,
      surfaceRequirements:[],inspectionItems:[],changeReason:""})}
  const pending=new Map<string,Upload>()
  let revision=detail.revision, last="", requestId=""
  async function upload(blob:Blob,signal:AbortSignal) {
    signal.throwIfAborted()
    const bytes=new Uint8Array(await blob.arrayBuffer())
    signal.throwIfAborted()
    let binary=""
    for(let i=0;i<bytes.length;i+=8192) binary+=String.fromCharCode(...bytes.subarray(i,i+8192))
    const id=clientUuid()
    pending.set(id,{name:"photo.jpg",mime:blob.type,data:btoa(binary)})
    return id
  }
  async function commit(action:"save"|"publish",snapshot:Sop,signal:AbortSignal) {
    signal.throwIfAborted()
    const {productCode,productName,version,status,childPhotos,...content}=snapshot
    const uploads=Object.fromEntries(photoIds(snapshot).filter(id=>pending.has(id)).map(id=>[id,pending.get(id)]))
    const body={version,expectedVersion:revision,bomRevision,document:{content,childPhotos},uploads}
    const key=JSON.stringify([action,body])
    if(last!==key) { last=key; requestId=clientUuid() }
    signal.throwIfAborted()
    const result=await api.submit(productId,action,{...body,requestId})
    signal.throwIfAborted()
    if(result.version!==version || result.revision!==revision+1 || result.published!==(action==="publish"))
      throw new Error("版本回执不一致")
    persisted=!result.published
    revision=result.revision
    pending.clear()
    last=""
    return result
  }
  let persisted=!!document && status==="DRAFT"
  async function discard(signal:AbortSignal) {
    signal.throwIfAborted()
    const result=await api.discard(productId,revision)
    signal.throwIfAborted()
    if(!result.deleted) throw Error("删除未确认，请刷新核对")
    persisted=false
  }
  return {sop,upload,commit,discard,hasDraft:()=>persisted}
}
