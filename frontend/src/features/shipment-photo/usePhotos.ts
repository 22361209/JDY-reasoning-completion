import { useOutputTask } from "../../composables/useOutputTask.ts"
import { computed, onBeforeUnmount, reactive, ref, shallowRef, watch } from 'vue'
import { clientUuid } from '../../services/clientUuid'
import { contextKey, gate, groups, nextStatus, readLane, required, writeKey, writeLock } from './model'
import type { Action, Format, PhotoProps, Shipment } from './model'

export function usePhotos(props: PhotoProps) {
  const doc = shallowRef<Shipment>()
  const reading = ref(false)
  const downloading = ref(false)
  const error = ref('')
  const list = readLane()
  const downloads = readLane()
  const output = useOutputTask()
  const lock = writeLock(reactive(new Set<string>()))
  const writing = computed(() => lock.busy(writeKey(props)))
  const sections = computed(() => doc.value ? groups(doc.value) : [])
  const policy = computed(() => doc.value && gate(doc.value))
  let generation = 0
  let readId = 0
  let downloadId = 0
  function showError(e: unknown) {
    error.value = e instanceof Error && (e.name === 'PhotoError' || /^(读取超时，请重试|返回单据不匹配|新客户必须拍货照，不可关闭|请填写关闭原因|拍照已关闭或槽位不存在|请填写驳回原因|货照状态已变化，请刷新)$/.test(e.message))
      ? e.message : '操作未完成，请刷新后核对'
  }
  function accept(response: Shipment, id: string) {
    if (!Number.isSafeInteger(response.version) || response.version < 0) throw new Error('版本异常')
    if (response.id !== id) throw new Error('返回单据不匹配')
    if (!doc.value || doc.value.version <= response.version) doc.value = response
  }

  async function refresh() {
    if (!props.active) return
    const id = props.shipmentId
    const ticket = ++readId
    reading.value = true
    error.value = ''
    try {
      const value = await list.run(signal => props.api.read(id, signal))
      if (ticket === readId && value) accept(value, id)
    } catch (e) {
      if (ticket === readId) showError(e)
    } finally {
      if (ticket === readId) reading.value = false
    }
  }
  function cancelDownload() {
    downloadId++
    output.cancel()
    downloads.cancel()
    downloading.value = false
  }
  function pause() {
    reading.value = false
    readId++
    list.cancel()
    cancelDownload()
  }
  watch(() => props.canExport, allowed => { if (!allowed) cancelDownload() }, { flush:'sync' })
  watch(() => props.active, active => active ? void refresh() : pause())
  function dispose() {
    generation++
    pause()
    doc.value = undefined
  }
  watch([() => props.shipmentId, () => contextKey(props)], () => { dispose(); void refresh() }, { immediate: true, flush: 'sync' })
  onBeforeUnmount(dispose)

  async function save(action: Action) {
    const snapshot = doc.value
    const key = writeKey(props)
    if (!snapshot || lock.busy(key)) return false
    const ticket = generation
    error.value = ''
    try {
      if (action.kind === 'switch') {
        if (snapshot.isNewCustomer && !action.enabled) throw new Error('新客户必须拍货照，不可关闭')
        if (!action.enabled && !action.reason.trim()) throw new Error('请填写关闭原因')
      } else if (action.kind !== 'release') {
        const slot = snapshot.slots.find(s => s.id === action.slotId)
        if (!required(snapshot) || !slot?.enabled) throw new Error('拍照已关闭或槽位不存在')
        nextStatus(slot.status, action.kind === 'upload' ? 'upload' : action.approve ? 'approve' : 'reject')
        if (action.kind === 'review' && !action.approve && !action.reason.trim()) throw new Error('请填写驳回原因')
      }
      const value = await lock.run(key, () => props.api.write(snapshot.id, {
        ...action, requestId: clientUuid(), expectedVersion: snapshot.version
      }))
      if (ticket !== generation || key !== writeKey(props) || !value) return false
      if (value.id !== snapshot.id) throw new Error('返回单据不匹配')
      await refresh()
      return true
    } catch (e) {
      if (ticket === generation && key === writeKey(props)) showError(e)
      return false
    }
  }

  async function download(format: Format) {
    const snapshot = doc.value
    if (!props.canExport || !props.active || !snapshot || snapshot.status !== 'RELEASED' || !policy.value?.exportable || downloads.busy) return
    const ticket = ++downloadId
    downloading.value = true
    error.value = ''
    try {
      await downloads.run(parent => output.run("photos", signal => props.api.download(snapshot.id, snapshot.version, format, signal, snapshot),parent))
    } catch (e) {
      if (ticket === downloadId) showError(e)
    } finally {
      if (ticket === downloadId) downloading.value = false
    }
  }
  return { doc, reading, writing, downloading, error, sections, policy, refresh, save, download }
}
