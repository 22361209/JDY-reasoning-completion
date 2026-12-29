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

export function clearOperatorDrafts(account: string, operator: string, inspectionId?: string) {
  if (!account || !operator) return
  try {
    for (const key of Object.keys(window.localStorage)) {
      if (!key.startsWith("quality:")) continue
      try {
        const [tenant, identity] = JSON.parse(key.slice(8))
        const [author, id] = JSON.parse(identity)
        if (tenant === account && author === operator && (inspectionId === undefined || id === inspectionId))
          window.localStorage.removeItem(key)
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

export function validateDraftInputs(data: { inputs: Record<string,string>; requestId: string },
  items: readonly {id:string;samples?:number}[], samples:number) {
  if (typeof data.requestId !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(data.requestId) ||
      !data.inputs || typeof data.inputs !== "object" || Array.isArray(data.inputs)) throw Error("损坏草稿")
  const slots = new Set<string>()
  for (const item of items)
    for (let n = 1; n <= (item.samples ?? samples); n++) slots.add(JSON.stringify([item.id,n]))
  for (const [key,value] of Object.entries(data.inputs))
    if (!slots.has(key) || typeof value !== "string" || value.length > 100) throw Error("损坏草稿")
}

export function draftStore<T>(accountSetId: string, inspectionKey: string, warn: (text: string) => void,
  storage?: StoragePort, signal?: AbortSignal) {
  if (!accountSetId.trim() || !inspectionKey.trim()) throw new Error("缺少草稿身份")
  const key = "quality:" + JSON.stringify([accountSetId,inspectionKey])
  let timer: ReturnType<typeof setTimeout> | undefined
  let pending: T | undefined
  let draftVersion = 0, writer = ""
  const tabId = Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-")
  const conflictKey = "quality:" + JSON.stringify([accountSetId,inspectionKey,"conflict",tabId])
  let state: "ready" | "conflict" | "storage_error" = "ready"
  let damaged: string | undefined
  let last: T | undefined
  const port = () => storage ?? window.localStorage
  // The warning, storage listener and write path must agree on the same capability.
  const { locks }: Partial<Navigator> = typeof window === "undefined" || window.isSecureContext === false ? {} : window.navigator
  const plain = typeof window !== "undefined" && !locks
  function notify(next: typeof state,text: string) {
    state = next
    warn(text)
  }
  function read() {
    const raw = port().getItem(key)
    if (raw === null) return { version: 0, writer: "", raw, data: undefined }
    try {
      const saved = JSON.parse(raw)
      if (saved?.version === 1 && saved.data) return { version: 1, writer: "", raw, data: saved.data as T }
      if (saved?.version !== 2 || !Number.isSafeInteger(saved.revision) || saved.revision < 1 ||
          (saved.draftVersion !== undefined && saved.draftVersion !== saved.revision) ||
          typeof saved.data !== "object") throw Error()
      return { version: saved.revision as number, writer: String(saved.tabId ?? ""), raw, data: (saved.data ?? undefined) as T | undefined }
    } catch {
      damaged = raw
      throw Error("损坏草稿")
    }
  }
  function storageError(clearing = false) {
    if (state === "conflict") return
    notify("storage_error",damaged !== undefined ? "本机草稿损坏，原记录已保留，可清理后重试" :
      clearing ? "已提交，本机草稿清理失败，请勿重复提交" : "本机保存失败，当前仅保存在内存，可直接提交。请勿关闭此页")
  }
  function conflict(clearing = false): undefined {
    clearTimeout(timer)
    const local = pending ?? last
    // A second tab may have read the same version before either write became visible.
    // Keep the losing input under its own key, never overwrite the shared draft to resolve it.
    if (plain && local !== undefined && typeof window.addEventListener === "function") {
      try { port().setItem(conflictKey, JSON.stringify({ tabId, draftVersion, data: local })) }
      catch { /* the in-memory copy remains available */ }
    }
    notify("conflict",clearing ? "已提交，另有新版草稿，已保留" : "草稿已在其他页面更新，请保留本页输入并核对新版")
  }
  function changed(event: StorageEvent) {
    if (signal?.aborted || event.key !== key || state === "conflict") return
    try {
      const incoming = event.newValue && JSON.parse(event.newValue)
      if (!incoming || incoming.revision > draftVersion ||
          (incoming.revision === draftVersion && incoming.tabId !== writer)) conflict()
    } catch { damaged = event.newValue ?? undefined; storageError() }
  }
  function dispose() {
    clearTimeout(timer)
    if (plain) window.removeEventListener?.("storage",changed)
    signal?.removeEventListener("abort",dispose)
  }
  if (plain) window.addEventListener?.("storage",changed)
  signal?.addEventListener("abort",dispose,{once:true})

  function requireIntact() {
    if (damaged !== undefined) throw Error("损坏草稿")
  }
  async function compareAndSet(submitted?: number, repair = false): Promise<number | undefined> {
    const clearing = submitted !== undefined
    if (!clearing) clearTimeout(timer)
    const commit = () => {
      if (signal?.aborted || state === "conflict") return
      if (!repair) requireIntact()
      const expected = submitted ?? draftVersion
      if (clearing && pending !== undefined) {
        warn("已提交，另有新版草稿，已保留")
        return
      }
      if (repair) {
        if (damaged === undefined || port().getItem(key) !== damaged) return conflict()
      } else {
        const current = read()
        if (current.version !== expected || current.writer !== writer || draftVersion !== expected)
          return conflict(clearing)
      }
      if (!repair && !clearing && pending === undefined) return draftVersion
      const next = expected + 1
      if (!Number.isSafeInteger(next)) throw Error()
      const data = clearing ? null : pending ?? null
      const raw = JSON.stringify({ version: 2, revision: next, draftVersion: next, tabId, data })
      port().setItem(key, raw)
      if (port().getItem(key) !== raw) return conflict(clearing)
      last = data ?? undefined
      pending = undefined
      damaged = undefined
      writer = tabId
      draftVersion = next
      notify("ready","")
      return next
    }
    try {
      if (!repair) requireIntact()
      if (typeof window === "undefined" && storage) return commit()
      if (locks) return await locks.request(key,commit)
      return await localQueue(key,commit)
    } catch { storageError(clearing) }
  }

  function flush() { return compareAndSet() }
  return {
    flush, dispose, localOnly: plain,
    get state() { return state },
    get corrupt() { return damaged !== undefined },
    repair() { return compareAndSet(undefined,true) },
    save(data: T) {
      if (signal?.aborted || state === "conflict") return
      pending = data
      clearTimeout(timer)
      // Retain fresh input in memory for explicit repair. Never schedule a write over damaged bytes.
      try { requireIntact() } catch { storageError(); return }
      timer = setTimeout(flush,250)
    },
    load(validate?: (data:T)=>void): T | undefined {
      try {
        const saved = read()
        if (saved.data !== undefined && validate) {
          try { validate(saved.data) }
          catch { damaged = saved.raw ?? undefined; throw Error("损坏草稿") }
        }
        if (pending === undefined) {
          draftVersion = saved.version
          writer = saved.writer
        }
        last = saved.data
        return saved.data
      } catch { storageError() }
    },
    clear(submitted: number) { return compareAndSet(submitted) }
  }
}
