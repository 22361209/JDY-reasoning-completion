import { useAppFeedback } from "../components/ui/useAppFeedback.ts"
import { formatDateTime } from "../shared/ui-constitution/dateFormat.ts"
import { useSessionStore } from "../stores/session.ts"
import { clientUuid } from "./clientUuid.ts"

const feedback = useAppFeedback()
const outputError = (message:string) => feedback.error(message, {position:"right"})

export function sanitizeOutputFilename(name: string) {
  let safe = name.replace(/[\\/:*?"<>|\p{Cc}\p{Cf}\p{Cs}]/gu, "_")
    .replace(/\.{2,}/g, "_").replace(/^[.\s]+|[.\s]+$/g, "")
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])\s*(\.|$)/i.test(safe)) safe = "_" + safe
  // Bound UTF-8 bytes while retaining the extension and business/date suffix.
  const encoder = new TextEncoder()
  if (encoder.encode(safe).length > 200) {
    const chars = Array.from(safe)
    safe = chars.slice(0, 25).join("") + "_" + chars.slice(-23).join("")
  }
  return safe
}

export function parseContentDispositionFilename(header: string | null) {
  let plain = ""
  const params = /(?:^|;)\s*([^;=\s]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^;]*))/g
  for (const [, key, quoted, raw] of (header ?? "").matchAll(params)) {
    const value = quoted === undefined ? raw.trim() : quoted.replace(/\\(["\\])/g, "$1")
    if (/^filename$/i.test(key)) plain = value
    if (/^filename\*$/i.test(key)) {
      const encoded = /^utf-8'[^']*'(.+)$/i.exec(value)
      if (encoded) try {
        const name = sanitizeOutputFilename(decodeURIComponent(encoded[1]))
        if (name) return name
      } catch { /* malformed extended parameter, retain plain fallback */ }
    }
  }
  return sanitizeOutputFilename(plain)
}

export interface OutputName {
  title: string
  ext: string
  billNo?: string
  disposition?: string | null
  now?: Date
  originalName?: string
  // Known system filenames for this endpoint (e.g. <documentType>-<billNo>).
  systemName?: string
  importFile?: boolean
}

export function formatOutputFilename(options: OutputName) {
  const { title, ext, billNo, disposition, originalName, systemName } = options
  if (originalName) return sanitizeOutputFilename(originalName) || "附件"
  const server = parseContentDispositionFilename(disposition ?? null)
  const suffix = "." + ext.toLowerCase()
  const stem = server.slice(0, -suffix.length)
  const mechanical = /^(?:.*-export|catalog|receipt|drawings|purchase-order-tracking|where-used|explosion|shipment-[0-9a-f]{8}|CI-PL-.*|master-data-import-.*|bom-[\da-f-]{36}|export|download|file)$/i
  if ((!options.importFile || /\d{8}/.test(stem)) && server.toLowerCase().endsWith(suffix) && /[\p{L}\d]/u.test(stem) &&
      !mechanical.test(stem) && stem !== sanitizeOutputFilename(systemName ?? "")) return server
  const [date, time] = formatDateTime(options.now ?? new Date(), { seconds:false }).split(" ")
  const day = date.replaceAll("-", "")
  return sanitizeOutputFilename(title + "_" + (billNo ? billNo + "_" + day : day + "-" + time.replace(":", "")) + suffix)
}

type Cleanup = { schedule?: (fn: () => void, ms: number) => void, revoke?: (url: string) => void }
function releaseLater(url: string, options: Cleanup = {}) {
  const release = () => options.revoke ? options.revoke(url) : URL.revokeObjectURL(url)
  if (options.schedule) options.schedule(release, 60_000)
  else setTimeout(release, 60_000)
}

export function downloadBlob(blob: Blob, filename: string, options: Cleanup & { silent?: boolean, testId?: string } = {}) {
  const name = sanitizeOutputFilename(filename) || "下载文件"
  try {
    const link = document.createElement("a")
    const url = URL.createObjectURL(blob)
    try {
      link.href = url
      link.download = name
      if (options.testId) link.dataset.testid = options.testId
      document.body.appendChild(link)
      link.click()
    } finally {
      releaseLater(url, options)
      link.remove()
    }
    if (!options.silent) feedback.success("已开始下载：" + name, { position:"right" })
    return true
  } catch {
    outputError("下载启动失败，请检查浏览器下载设置后重试")
    return false
  }
}

export function captureOutputSession() {
  const session = useSessionStore()
  const account = session.accountSetId.value
  const identity = session.masterDataSessionKey.value
  const current = () => !!account && !!identity && account === session.accountSetId.value && identity === session.masterDataSessionKey.value
  return { account, identity, current }
}

const expired = "登录已失效，请重新登录后重试"
const conflict = "当前账套或单据状态已变更，请刷新后重试"
async function failureMessage(response: Response, rowLimit?:number) {
  switch (response.status) {
    case 401: return expired
    case 403: return "无权执行此打印或导出操作"
    case 429: return "导出或打印任务繁忙，请稍后再试"
  }
  if (response.status >= 500) return "打印或导出服务暂时不可用，请稍后重试"
  if (response.status === 409 && response.headers.get("X-Account-Conflict") === "true") return conflict
  const text = await response.text()
  let message: unknown = text
  try { const body = JSON.parse(text); message = body?.message ?? body?.detail } catch { /* plain text */ }
  if (typeof message === "string" && /[\u3400-\u9fff]/.test(message) && !/[<>\r\n]|https?:|exception|password|token|sql|stack|secret/i.test(message)) return message.trim().slice(0, 300)
  if (response.status === 409) return conflict
  if (response.status === 404) return "未找到要打印或导出的资料，请刷新后重试"
  if (response.status === 413 && rowLimit) return "导出最多允许 "+rowLimit+" 行，请缩小筛选范围。"
  if (response.status === 413) return "文件或请求过大，请缩小范围后重试"
  return "打印或导出失败，请刷新后重试"
}

export interface TransferOptions extends OutputName {
  url: string
  mode?: "download" | "blob" | "openInTab"
  init?: RequestInit
  signal?: AbortSignal
  current?: () => boolean
  account?: string
  requestId?: string | true
  testId?: string
  rowLimit?: number
  csvBom?: boolean
  expectedMime?: string
  onFailure?: (status: number, accountConflict: boolean) => void
}

export async function runOutputTransfer(options: TransferOptions) {
  const { mode = "download", current, account, requestId, init } = options
  const signal = options.signal ?? init?.signal
  const session = captureOutputSession()
  let tab: Window | null = null
  let navigated = false
  const closePreview = () => {
    if (!navigated && tab && !tab.closed) tab.close()
    tab = null
  }
  const stale = () => signal?.aborted && signal.reason?.name !== "TimeoutError" || !session.current() || current?.() === false
  function fail(message = "", status = 0, accountConflict = false) {
    if (message) {
      outputError(message)
      if (status === 403 && typeof window !== "undefined") window.dispatchEvent(new Event("partner-permission-refresh"))
      options.onFailure?.(status, accountConflict)
    }
    return { ok:false as const, blob:null, filename:"", message, status, accountConflict }
  }
  if (signal?.aborted || current?.() === false) return fail()
  if (!session.identity) return fail(expired, 401)
  if (!session.current() || account !== undefined && account !== session.account) return fail(conflict, 409, true)
  try {
    // Reserve the preview during the user gesture, before any network await.
    if (mode === "openInTab") {
      tab = window.open("about:blank", "_blank")
      if (!tab) return fail("预览窗口被浏览器拦截，请允许弹出窗口后重试")
      tab.opener = null
      signal?.addEventListener("abort", closePreview, {once:true})
    }
    let url = options.url
    if (requestId) {
      const [path, query] = url.split("?")
      const params = new URLSearchParams(query)
      params.set("requestId", requestId === true ? clientUuid() : requestId)
      url = path + "?" + params
    }
    const headers = new Headers(init?.headers)
    headers.set("X-Account-Set-Id", session.account)
    const response = await fetch(url, { ...init, signal, headers, cache:"no-store", mode:"same-origin" })
    if (stale()) return fail()
    if (!response.ok) {
      const message = await failureMessage(response,options.rowLimit)
      return stale() ? fail() : fail(message, response.status, response.headers.get("X-Account-Conflict") === "true")
    }
    let blob = await response.blob()
    if (stale()) return fail()
    if (options.expectedMime && blob.type.split(";")[0] !== options.expectedMime)
      return fail("下载内容与文件类型不一致，请刷新后重试")
    if (options.csvBom) {
      const data = await blob.text()
      blob = new Blob(["\ufeff", data.replace(/^\ufeff/, "")], {type:"text/csv;charset=utf-8"})
    }
    if (stale() || tab?.closed) return fail()
    signal?.throwIfAborted()
    const filename = formatOutputFilename({ ...options, disposition:response.headers.get("Content-Disposition") })
    const count = response.headers.get("X-Print-Count")
    const printCount = count && /^\d+$/.test(count) && Number.isSafeInteger(Number(count)) ? Number(count) : undefined
    if (mode === "download" && !downloadBlob(blob, filename, {testId:options.testId})) return fail()
    if (tab) {
      const objectUrl = URL.createObjectURL(blob)
      try {
        tab.location.replace(objectUrl)
        navigated = true
      } finally { releaseLater(objectUrl) }
    }
    return { ok:true as const, status:response.status, blob, filename, printCount, headers:response.headers, message:"" }
  } catch (error) {
    if (stale() || (error as Error)?.name === "AbortError") return fail()
    return fail(signal?.reason?.name === "TimeoutError" ? "打印或导出超时，请稍后重试" : "网络异常，打印或导出失败，请检查连接后重试")
  } finally {
    signal?.removeEventListener("abort", closePreview)
    closePreview()
  }
}

let printing = false
export function triggerBrowserPrint(options: { title:string, current:()=>boolean, target?:Window }) {
  const { target = window, title, current } = options
  if (printing || !current()) return false
  const session = captureOutputSession()
  if (!session.current()) {
    outputError(session.identity ? conflict : expired)
    return false
  }
  const previous = document.title
  // The iframe can be detached by the bridge's own afterprint handler.
  const targetDocument = target.document
  const original = targetDocument.title
  const name = sanitizeOutputFilename(title) || "打印单据"
  const restore = () => {
    if (document.title === name) document.title = previous
    if (targetDocument.title === name) targetDocument.title = original
    printing = false
  }
  printing = true
  try {
    target.addEventListener("afterprint", restore, { once:true })
    document.title = targetDocument.title = name
    target.print()
    return true
  } catch {
    outputError("浏览器打印失败，请检查打印设置后重试")
    return false
  } finally {
    target.removeEventListener("afterprint", restore)
    restore()
  }
}
