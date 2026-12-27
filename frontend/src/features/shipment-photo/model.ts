export type Status = 'MISSING' | 'PENDING_REVIEW' | 'REJECTED' | 'APPROVED'
export type Layer = 'ITEM' | 'LOAD'
export type Stage = 'ORDER' | 'PICKING' | 'PACKING' | 'BEFORE_SHIPMENT'
export type Format = 'ZIP' | 'PDF'
export interface Slot {
  id: string
  enabled: boolean
  layer: Layer
  target: string
  label: string
  status: Status
  revision: number
  reason?: string
  imageUrl?: string
  photographer?: string
  takenAt?: string
  reviewer?: string
  reviewedAt?: string
}
export interface Shipment {
  id: string
  version: number
  shipmentNo: string
  orderNo: string
  customer: string
  isNewCustomer: boolean
  required: boolean
  status: TaskStatus
  stage: Stage
  requirements: { label: string; text: string }[]
  slots: Slot[]
}
export type TaskStatus = 'PENDING' | 'BLOCKED' | 'RELEASED'
export const statuses = { PENDING:'待拍摄', BLOCKED:'待放行', RELEASED:'已放行' }
export type Action =
  | { kind: 'release' }
  | { kind: 'upload'; slotId: string; file: File }
  | { kind: 'review'; slotId: string; approve: boolean; reason: string }
  | { kind: 'switch'; slotId: string; enabled: boolean; stage: Stage; reason: string }
export interface PhotoApi {
  read(id: string, signal: AbortSignal): Promise<Shipment>
  write(id: string, command: Action & { requestId: string; expectedVersion: number }): Promise<{ id: string; version: number }>
  image(path: string, signal: AbortSignal): Promise<Blob>
  download(id: string, version: number, format: Format, signal: AbortSignal): Promise<void>
}
export interface PhotoProps {
  shipmentId: string
  accountSetId: string
  active: boolean
  manage: boolean
  capture: boolean
  canExport: boolean
  role: string
  tab: string
  api: PhotoApi
}
export function contextKey(props: PhotoProps) {
  return JSON.stringify([props.accountSetId, props.role, props.tab])
}
export const labels = {
  MISSING: '未拍', PENDING_REVIEW: '待审', REJECTED: '驳回重拍', APPROVED: '已通过'
}
export const layers = { ITEM: '单品 / 包装必拍', LOAD: '整批 / 装柜必拍' }
export const stages = { ORDER: '下单', PICKING: '备货', PACKING: '包装', BEFORE_SHIPMENT: '出货前' }
export const required = (doc: Shipment) => doc.isNewCustomer || doc.required
export const canUpload = (status: Status) => status === 'MISSING' || status === 'REJECTED'
export const canReview = (status: Status) => status === 'PENDING_REVIEW'
export function nextStatus(status: Status, action: 'upload' | 'approve' | 'reject'): Status {
  if (canUpload(status) && action === 'upload') return 'PENDING_REVIEW'
  if (canReview(status) && action !== 'upload') return action === 'approve' ? 'APPROVED' : 'REJECTED'
  throw new Error('货照状态已变化，请刷新')
}
export function gate(doc: Shipment) {
  const outstanding = doc.slots.filter(s => (s.enabled !== false || doc.isNewCustomer) && s.status !== 'APPROVED')
  const complete = doc.slots.some(s => s.layer === 'ITEM') && doc.slots.some(s => s.layer === 'LOAD')
  const enabled = doc.slots.some(s => s.enabled !== false)
  const exportable = complete && enabled && !outstanding.length
  const allowed = enabled && (!required(doc) || exportable)
  const message = allowed ? '已放行' : !complete ? '已拦截 · 清单不完整'
    : !enabled ? '已拦截 · 全部关闭' : '已拦截 · 缺 ' + outstanding.length + ' 项'
  return { allowed, exportable, outstanding, message }
}
export function groups(doc: Shipment) {
  return (Object.keys(layers) as Layer[]).map(layer => {
    const slots = doc.slots.filter(slot => slot.layer === layer && slot.enabled !== false)
    const count = (state: Status) => slots.filter(s => s.status === state).length
    return { layer, title: layers[layer], slots, count }
  })
}
export function draftKey(doc: Shipment, slot: Slot) {
  return JSON.stringify([doc.id, slot.id, slot.revision])
}

// One independent read lane per resource. A non-cooperative adapter cannot
// publish a late value or leave the spinner active after the deadline.
export function readLane(timeout = 15_000) {
  let current: AbortController | undefined
  function cancel() {
    current?.abort()
    current = undefined
  }
  async function run<T>(fetch: (signal: AbortSignal) => Promise<T>): Promise<T | undefined> {
    cancel()
    const controller = new AbortController()
    const { signal } = controller
    current = controller
    const timer = setTimeout(() => controller.abort(new Error('读取超时，请重试')), timeout)
    try {
      const result = await Promise.race([
        new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true })),
        fetch(signal)
      ])
      if (current === controller) return result
    } catch (error) {
      if (current === controller) throw error
    } finally {
      clearTimeout(timer)
      if (current === controller) current = undefined
    }
  }
  return { run, cancel, get busy() { return !!current } }
}

export function writeKey(props: Pick<PhotoProps, 'accountSetId' | 'shipmentId'>) {
  return JSON.stringify([props.accountSetId, props.shipmentId])
}

export function writeLock(pending = new Set<string>()) {
  return {
    busy: (key: string) => pending.has(key),
    async run<T>(key: string, save: () => Promise<T>) {
      if (pending.has(key)) return
      pending.add(key)
      try { return await save() } finally { pending.delete(key) }
    }
  }
}

// Native dialog backdrop events target the dialog itself, as do clicks on its padding.
export function dialogDismiss(close: () => void, busy: () => boolean = () => false) {
  let pressed: EventTarget | null = null
  function outside(event: MouseEvent) {
    if (!event.currentTarget || event.target !== event.currentTarget || event.button !== 0) return false
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
    return event.clientX < rect.left || event.clientX > rect.right
      || event.clientY < rect.top || event.clientY > rect.bottom
  }
  function dismiss() {
    pressed = null
    if (!busy()) close()
  }
  return {
    close: dismiss,
    pointerdown(event: PointerEvent) {
      pressed = !busy() && outside(event) ? event.currentTarget : null
    },
    pointercancel() { pressed = null },
    click(event: MouseEvent) {
      const startedOutside = pressed && pressed === event.currentTarget
      pressed = null
      if (startedOutside && outside(event)) dismiss()
    }
  }
}
