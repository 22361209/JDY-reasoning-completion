export type Tone = "success" | "info" | "warn" | "error"
export interface Notice {
  message: string
  tone: Tone
  persistent?: boolean
  position?: "right"
  action?: { label: string; run: () => void }
}
export interface Confirmation {
  title: string
  message: string
  danger?: boolean
  confirmLabel?: string
  cancelLabel?: string
  requireReason?: boolean
  reasonLabel?: string
  reasonPlaceholder?: string
}
type Answer = boolean | string | null
type Ask = (options: Confirmation) => Promise<Answer>
let ask: Ask | undefined
let notify: ((item: Notice) => () => void) | undefined

export function connectConfirmation(handler: Ask) {
  ask = handler
  return () => { if (ask === handler) ask = undefined }
}
export function connectNotices(handler: NonNullable<typeof notify>) {
  notify = handler
  return () => { if (notify === handler) notify = undefined }
}
function send(tone: Tone) {
  return (message: string, options?: Pick<Notice, "persistent" | "action" | "position">) =>
    message ? notify?.({ message, tone, ...options }) : undefined
}
function request(options: Confirmation & { requireReason: true } | Confirmation & { reasonLabel: string }): Promise<string | null>
function request(options: Confirmation): Promise<boolean>
function request(options: Confirmation): Promise<Answer> {
  return ask?.(options) ?? Promise.resolve(options.requireReason || options.reasonLabel ? null : false)
}
const feedback = {
  success: send("success"), info: send("info"), warn: send("warn"), error: send("error"),
  confirm: request,
  discard: () => request({
    title: "放弃未保存更改？", message: "当前表单有未保存内容，确定放弃并关闭吗？",
    danger: true, confirmLabel: "放弃并关闭", cancelLabel: "继续编辑"
  })
}
export function useAppFeedback() { return feedback }
export const appFeedback = useAppFeedback()
