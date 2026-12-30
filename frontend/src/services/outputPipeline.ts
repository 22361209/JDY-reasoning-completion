import { watch } from "vue"
import { useAppFeedback } from "../components/ui/useAppFeedback.ts"
import { formatDateTime } from "../shared/ui-constitution/dateFormat.ts"
import { useSessionStore } from "../stores/session.ts"
import { clientUuid } from "./clientUuid.ts"

const feedback = useAppFeedback()
const outputError = (message:string) => feedback.error(message, {position:"right"})

const SAFE_PREVIEW_MIMES = new Set(["application/pdf", "image/png", "image/jpeg", "image/webp"])
const encoder = new TextEncoder()
function clipUtf8(text:string, bytes:number) {
  if (encoder.encode(text).length <= bytes) return text
  let result = ""
  for (const char of text) {
    bytes -= encoder.encode(char).length
    if (bytes < 0) break
    result += char
  }
  return result
}

function clean(text:string) {
  return text.replace(/[\\/:*?"<>|\p{Cc}\p{Cf}\p{Cs}]/gu, "_")
    .replace(/\.{2,}/g, ".").replace(/^[.\s]+|[.\s]+$/g, "")
}

function fitFilename(base:string, suffix:string) {
  const reserved = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])\s*(\.|$)/i
  const budget = 200 - encoder.encode(suffix).length
  const fit = (text:string) => clipUtf8(text,budget).replace(/[.\s]+$/g, "")
  const clipped = fit(base)
  return (reserved.test(clipped) ? fit("_" + clipped) : clipped) + suffix
}

export function sanitizeOutputFilename(name: string) {
  const safe = clean(name)
  const dot = safe.lastIndexOf(".")
  if (dot <= 0) return fitFilename(safe, "")
  const ext = safe.slice(dot)
  if (encoder.encode(ext).length >= 200) return fitFilename(safe, "")
  const base = clean(safe.slice(0,dot))
  const tail = base.match(/(?:_[^_]+)?_\d{8}(?:-\d{4})?$/)?.[0]
  if (tail && encoder.encode(tail + ext).length < 200)
    return fitFilename(base.slice(0,-tail.length), tail + ext)
  return fitFilename(base, ext)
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
  const stamp = "_" + (billNo ? day : day + "-" + time.replace(":", "")) + "." + clipUtf8(clean(ext.toLowerCase()), 180)
  const number = billNo ? "_" + clipUtf8(clean(billNo), 199 - encoder.encode(stamp).length) : ""
  return fitFilename(clean(title), number + stamp)
}

type Cleanup = { schedule?: (fn: () => void, ms: number) => void, revoke?: (url: string) => void }
function releaseLater(url: string, options: Cleanup = {}) {
  const release = () => options.revoke ? options.revoke(url) : URL.revokeObjectURL(url)
  if (options.schedule) options.schedule(release, 60_000)
  else setTimeout(release, 60_000)
}

export function downloadBlob(blob: Blob, filename: string, options: Cleanup & { silent?: boolean, testId?: string } = {}) {
  if (useSessionStore().workspaceSwitching.value) return false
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
  const switching = session.workspaceSwitching
  const current = () => !switching.value && !!account && !!identity && account === session.accountSetId.value && identity === session.masterDataSessionKey.value
  const onSwitch = (cancel:()=>void) => watch(switching, cancel, { flush:"sync" })
  return { account, identity, current, switching, onSwitch }
}

const expired = "登录已失效，请重新登录后重试"
const conflict = "当前账套或单据状态已变更，请刷新后重试"
async function failureMessage(response: Response, rowLimit?:number) {
  switch (response.status) {
    case 401: return expired
    case 403: return "无权执行此打印或导出操作"
    case 429: {
      const delay = response.headers.get("Retry-After") ?? ""
      return /^\d+$/.test(delay) && Number.isSafeInteger(+delay) && +delay > 0
        ? "导出或打印任务繁忙，请在 " + Number(delay) + " 秒后重试" : "导出或打印任务繁忙，请稍后再试"
    }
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

export function refreshOutputPermissions(status:number) {
  if (status !== 403 || typeof window === "undefined") return
  // The shell intercepts private API responses, including stale or cancelled requests.
  // Standalone output still needs its own refresh event.
  if (!(window as Window & { __bldFetchWrapped?: boolean }).__bldFetchWrapped)
    window.dispatchEvent(new Event("partner-permission-refresh"))
}

export async function runOutputTransfer(options: TransferOptions) {
  const { mode = "download", current, account, requestId, init } = options
  const parent = options.signal ?? init?.signal
  const scope = new AbortController()
  const signal = parent ? AbortSignal.any([parent, scope.signal]) : scope.signal
  let printCount: number | undefined
  const session = captureOutputSession()
  let tab: Window | null = null
  let navigated = false
  const closePreview = () => {
    if (!navigated && tab && !tab.closed) tab.close()
    tab = null
  }
  const stale = () => signal.aborted && signal.reason?.name !== "TimeoutError" || !session.current() || current?.() === false
  function fail(message = "", status = 0, accountConflict = false) {
    if (message) {
      outputError(message)
      refreshOutputPermissions(status)
      options.onFailure?.(status, accountConflict)
    }
    return { ok:false as const, printCount: printCount !== undefined && !stale() ? printCount : undefined, blob:null, filename:"", message, status, accountConflict }
  }
  if (signal.aborted || session.switching.value || current?.() === false) return fail()
  if (!session.identity) return fail(expired, 401)
  if (!session.current() || account !== undefined && account !== session.account) return fail(conflict, 409, true)
  const stop = session.onSwitch(() => scope.abort())
  try {
    // Reserve the preview during the user gesture, before any network await.
    if (mode === "openInTab") {
      tab = window.open("about:blank", "_blank")
      if (!tab) return fail("预览窗口被浏览器拦截，请允许弹出窗口后重试")
      tab.opener = null
      signal.addEventListener("abort", closePreview, {once:true})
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
    // The server may already have recorded the print even if delivery fails.
    const count = response.headers?.get("X-Print-Count")
    if (count && /^\d+$/.test(count) && Number.isSafeInteger(Number(count))) printCount = Number(count)
    let blob = await response.blob()
    if (stale()) return fail()
    const mime = mode === "openInTab" ? blob.type : blob.type.split(";")[0].trim()
    if ((mode === "openInTab" && !SAFE_PREVIEW_MIMES.has(mime)) || (options.expectedMime && mime !== options.expectedMime))
      return fail("下载内容与文件类型不一致，请刷新后重试")
    if (mode !== "openInTab" && options.csvBom) {
      const data = await blob.text()
      blob = new Blob(["\ufeff", data.replace(/^\ufeff/, "")], {type:"text/csv;charset=utf-8"})
    }
    if (stale() || tab?.closed) return fail()
    signal.throwIfAborted()
    const filename = formatOutputFilename({ ...options, disposition:response.headers.get("Content-Disposition") })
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
    return fail(signal.reason?.name === "TimeoutError" ? "打印或导出超时，请稍后重试" : "网络异常，打印或导出失败，请检查连接后重试")
  } finally {
    stop()
    signal.removeEventListener("abort", closePreview)
    closePreview()
  }
}

let printing = false
export async function triggerBrowserPrint(options: { title:string, current:()=>boolean, target?:Window, signal?:AbortSignal }) {
  const { target = window, title, current, signal } = options
  if (printing || signal?.aborted || !current()) return false
  const session = captureOutputSession()
  if (session.switching.value) return false
  if (!session.current()) {
    outputError(session.identity ? conflict : expired)
    return false
  }
  const previous = document.title
  const targetDocument = target.document
  const original = targetDocument.title
  const name = sanitizeOutputFilename(title) || "打印单据"
  printing = true
  return new Promise<boolean>(resolve => {
    let settled = false
    const finish = () => restore(session.current() && current())
    const cancel = () => restore(false)
    const stop = session.onSwitch(cancel)
    const timer = setTimeout(cancel, 120_000)
    function restore(success:boolean) {
      if (settled) return
      settled = true
      clearTimeout(timer)
      stop()
      target.removeEventListener("afterprint", finish)
      target.removeEventListener("pagehide", cancel)
      window.removeEventListener("pagehide", cancel)
      signal?.removeEventListener("abort", cancel)
      if (document.title === name) document.title = previous
      if (targetDocument.title === name) targetDocument.title = original
      printing = false
      resolve(success)
    }
    try {
      target.addEventListener("afterprint", finish, { once:true })
      target.addEventListener("pagehide", cancel, { once:true })
      window.addEventListener("pagehide", cancel, { once:true })
      signal?.addEventListener("abort", cancel, { once:true })
      document.title = targetDocument.title = name
      target.print()
    } catch {
      restore(false)
      outputError("浏览器打印失败，请检查打印设置后重试")
    }
  })
}
