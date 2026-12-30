import { runOutputTransfer } from "../../services/outputPipeline.ts"
import { searchParams } from "../../components/ui/searchTerms.ts"
import { compressPhoto } from '../../modules/quality/photoCompressor.ts'
import type { PhotoApi, Shipment } from './model'

export type Summary = Pick<Shipment, 'id' | 'shipmentNo' | 'orderNo' | 'customer' | 'status' | 'isNewCustomer'> & { createdAt:string }
type Option = { id:string; code:string; name:string }
export interface Options {
  customers:(Option & { isNewCustomer:boolean })[]
  orders:(Option & { customerId:string; kind:string })[]
}
export class PhotoError extends Error { name = 'PhotoError' }
const base = '/api/sales/shipment-photos'
const messages:Record<number,string> = {
  401:'登录已失效，请重新登录', 403:'无货照操作权限，请联系管理员', 404:'当前账套未找到任务或来源单',
  413:'上传内容过大，请压缩照片后重试', 429:'导出繁忙，请稍后重试', 503:'私图读写失败，请稍后重试'
}
async function prepare(file:File) {
  try {
    const bytes = new Uint8Array(await (await compressPhoto(file)).arrayBuffer())
    let binary = ''
    for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192))
    return { name:'photo.jpg', mime:'image/jpeg', data:btoa(binary) }
  } catch (error) {
    const message = error instanceof Error && /\p{Script=Han}/u.test(error.message)
      ? error.message : '照片无法处理，请重新拍摄或选择 JPEG 图片'
    throw new PhotoError(message)
  }
}

export function shipmentPhotoApi(account:string, conflict:()=>void) {
  async function request(path:string, signal?:AbortSignal, body?:unknown) {
    let response:Response
    try {
      response = await fetch(path, {
        method: body ? 'POST' : 'GET', signal, mode:'same-origin', cache:'no-store', redirect:'error',
        headers:{ 'Content-Type':'application/json', 'X-Account-Set-Id':account },
        body:body ? JSON.stringify(body) : undefined
      })
    } catch {
      throw new PhotoError(body ? '网络异常，提交结果未知，请刷新核对' : '网络异常，请重试')
    }
    if (response.status === 409 && response.headers.get('X-Account-Conflict') === 'true') {
      conflict()
      throw new PhotoError('账套已切换，请刷新后再操作')
    }
    if (!response.ok) {
      const fallback = response.status === 409 ? '任务已变化，请刷新后重试' : '货照请求失败，请核对后重试'
      const detail = [400,409].includes(response.status) ? (await response.json().catch(() => null))?.message : ''
      throw new PhotoError(messages[response.status] || detail || fallback)
    }
    return response
  }
  const api:PhotoApi = {
    async read(id, signal) { return (await request(base+'/'+id, signal)).json() },
    async image(path, signal) { return (await request(path, signal)).blob() },
    async write(id, command) {
      const { requestId, expectedVersion } = command
      const common = { requestId, expectedVersion }
      const path = base+'/'+id+'/'
      if (command.kind === 'release') return (await request(path+'RELEASE', undefined, common)).json()
      const payload = { ...common, slotId:Number(command.slotId) }
      if (command.kind === 'upload') {
        const upload = await prepare(command.file)
        return (await request(path+'upload', undefined, { ...payload, upload })).json()
      }
      const action = command.kind === 'review' ? command.approve ? 'APPROVE' : 'REJECT' : command.enabled ? 'ENABLE' : 'DISABLE'
      const stage = command.kind === 'switch' ? command.stage : undefined
      return (await request(path+action, undefined, { ...payload, stage, reason:command.reason })).json()
    },
    async download(id, version, format, signal, shipment) {
      await runOutputTransfer({
        url:base+'/'+id+'/export/'+format+'?version='+version, signal, account,
        init:{ mode:"same-origin",redirect:"error" },
        title:["出货货照",shipment.customer,shipment.shipmentNo].filter(Boolean).join("_"),
        ext:format.toLowerCase(), onFailure:(_,changed)=>{ if (changed) conflict() }
      })
    }
  }
  return {
    ...api,
    async list(q:string | string[], signal:AbortSignal):Promise<Summary[]> {
      return (await request(base+'?'+searchParams(q), signal)).json()
    },
    async options(q:string | string[], signal:AbortSignal):Promise<Options> {
      return (await request(base+'/options?'+searchParams(q), signal)).json()
    },
    async create(input:object, requestId:string):Promise<{id:string}> {
      return (await request(base, undefined, { ...input, requestId, expectedVersion:0 })).json()
    }
  }
}
