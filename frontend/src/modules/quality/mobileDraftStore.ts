type StoragePort = Pick<Storage, "getItem" | "setItem" | "removeItem">

export function draftStore<T>(accountSetId: string, inspectionKey: string, warn: (text: string) => void,
  storage?: StoragePort) {
  if (!accountSetId.trim() || !inspectionKey.trim()) throw new Error("缺少草稿身份")
  const key = "quality:" + JSON.stringify([accountSetId,inspectionKey])
  let timer: ReturnType<typeof setTimeout> | undefined
  let pending: T | undefined
  const port = () => storage ?? window.localStorage
  function flush() {
    clearTimeout(timer)
    if (pending === undefined) return
    try {
      port().setItem(key, JSON.stringify({ version: 1, data: pending }))
      pending = undefined
      warn("")
    } catch { warn("本机保存失败，请检查可用空间并保持页面打开") }
  }
  return {
    flush,
    save(data: T) {
      pending = data
      clearTimeout(timer)
      timer = setTimeout(flush, 250)
    },
    load(): T | undefined {
      const raw = port().getItem(key)
      if (raw === null) return
      const saved = JSON.parse(raw)
      if (saved?.version !== 1 || !saved.data) throw new Error("草稿版本不兼容")
      return saved.data
    },
    clear() {
      clearTimeout(timer)
      pending = undefined
      try { port().removeItem(key) }
      catch { warn("已提交，本机草稿清理失败，请勿重复提交") }
    }
  }
}
