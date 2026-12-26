// Web Locks coordinate tabs. Plain HTTP can only serialize this JS realm, so keep the
// generation check inside each queued operation and surface conflicts instead of overwriting.
const queues = new Map<string,Promise<void>>()
async function localQueue<T>(key: string, operation: () => T) {
  const result = (queues.get(key) ?? Promise.resolve()).then(operation)
  const tail = result.then(() => {}, () => {})
  queues.set(key,tail)
  try { return await result }
  finally { if (queues.get(key) === tail) queues.delete(key) }
}

export function clearOperatorDrafts(account: string, operator: string) {
  if (!account || !operator) return
  try {
    for (const key of Object.keys(window.localStorage)) {
      if (!key.startsWith("quality:")) continue
      try {
        const [tenant, identity] = JSON.parse(key.slice(8))
        if (tenant === account && JSON.parse(identity)[0] === operator) window.localStorage.removeItem(key)
      } catch { /* unrelated legacy draft */ }
    }
  } catch { /* storage unavailable */ }
}

type StoragePort = Pick<Storage, "getItem" | "setItem">
type Photo = { name: string; bytes: number }

export function recoverPhotos(raw: unknown, maxCount: number, maxBytes: number) {
  const photos: Photo[] = []
  if (Array.isArray(raw)) {
    for (const entry of raw) {
      if (photos.length === maxCount) break
      if (typeof entry?.name === "string" && entry.name.trim() &&
          Number.isSafeInteger(entry.bytes) && entry.bytes > 0 && entry.bytes <= maxBytes)
        photos.push({ name: entry.name, bytes: entry.bytes })
    }
  }
  return { photos, discarded: !Array.isArray(raw) || raw.length !== photos.length }
}

export function draftStore<T>(accountSetId: string, inspectionKey: string, warn: (text: string) => void,
  storage?: StoragePort, signal?: AbortSignal) {
  if (!accountSetId.trim() || !inspectionKey.trim()) throw new Error("缺少草稿身份")
  const key = "quality:" + JSON.stringify([accountSetId,inspectionKey])
  let timer: ReturnType<typeof setTimeout> | undefined
  let pending: T | undefined
  let revision = 0
  signal?.addEventListener("abort", () => { clearTimeout(timer); pending = undefined }, { once:true })
  const port = () => storage ?? window.localStorage

  function read(): { revision: number; data?: T } {
    const raw = port().getItem(key)
    if (raw === null) return { revision: 0 }
    const saved = JSON.parse(raw)
    // Original schema had no revision. Its first successful write upgrades it.
    if (saved?.version === 1 && saved.data) return { revision: 1, data: saved.data }
    if (saved?.version !== 2 || !Number.isSafeInteger(saved.revision) || saved.revision < 1 ||
        !(saved.data === null || typeof saved.data === "object")) throw new Error("草稿版本不兼容")
    return { revision: saved.revision, data: saved.data ?? undefined }
  }

  // localStorage alone cannot serialize read/compare/write across browser tabs.
  async function compareAndSet(submitted?: number): Promise<number | undefined> {
    const clearing = submitted !== undefined
    if (!clearing) clearTimeout(timer)
    const commit = () => {
      if (signal?.aborted) return
      const expected = submitted ?? revision
      if (read().revision !== expected || revision !== expected || (clearing && pending !== undefined)) {
        warn(clearing ? "已提交，另有新版草稿，已保留" : "草稿已在其他页面更新，请保留本页输入并核对新版")
        return
      }
      if (!clearing && pending === undefined) return revision
      const next = expected + 1
      if (!Number.isSafeInteger(next)) throw new Error("草稿版本超限")
      // Retain only the generation after deleting the payload to prevent ABA on reopen.
      port().setItem(key, JSON.stringify({ version: 2, revision: next, data: clearing ? null : pending }))
      pending = undefined
      revision = next
      warn("")
      return revision
    }
    try {
      if (typeof window === "undefined" && storage) return commit() // synchronous Node memory port
      if (window.navigator.locks) return await window.navigator.locks.request(key, commit)
      return await localQueue(key,commit)
    } catch {
      warn(clearing ? "已提交，本机草稿清理失败，请勿重复提交" : "本机保存失败，请检查可用空间并保持页面打开")
    }
  }

  function flush() { return compareAndSet() }
  return {
    flush,
    save(data: T) {
      if (signal?.aborted) return
      pending = data
      clearTimeout(timer)
      timer = setTimeout(flush, 250)
    },
    load(): T | undefined {
      const saved = read()
      if (pending === undefined) revision = saved.revision
      return saved.data
    },
    clear(submitted: number) { return compareAndSet(submitted) }
  }
}
