export type StatusTone = "pending" | "success" | "info" | "warning" | "danger" | "neutral"

function status(label: string, tone: StatusTone, stampable = false) {
  return { label, tone, stampable } as const
}

export const STATUS_REGISTRY = {
  "doc.DRAFT": status("草稿", "pending", true),
  "doc.AUDITED": status("已审核", "success", true),
  "doc.SUBMITTED": status("已提交", "info", true),
  "doc.REVERSED": status("已反审核", "warning", true),
  "doc.FROZEN": status("已冻结", "warning", true),
  "doc.CLOSED": status("已关闭", "neutral", true),
  "doc.VOIDED": status("已作废", "danger", true),
  "doc.RED_REVERSED": status("已红冲", "danger", true),
  "doc.AUTO_CLOSED": status("已关闭（自动）", "neutral", true),
  "doc.MANUAL_CLOSED": status("已关闭（手动）", "neutral", true),
  "doc.LEGACY_CLOSED": status("已关闭（历史）", "neutral", true),
  "doc.OPEN": status("未关闭", "neutral", true),
  "doc.UNFROZEN": status("未冻结", "neutral", true),
  "doc.NOT_VOIDED": status("未作废", "neutral", true),
  "doc.ISSUED": status("已下达", "success", true),
  "doc.HISTORY": status("历史只读", "neutral", true),
  "doc.PENDING_REVIEW": status("待复核", "pending", true),
  "review.DRAFT": status("待审核", "pending", true),
  "master.ENABLED": status("已启用", "success", true),
  "master.DISABLED": status("已停用", "neutral", true),
  "master.ARCHIVED": status("已归档", "neutral", true),
  "master.DEFAULT": status("默认模板", "success"),
  "master.PROMOTED": status("已转正", "success"),
  "print.DRAFT": status("草稿预览", "pending"),
  "print.BUILTIN": status("系统内置", "neutral"),
  "print.PUBLISHED": status("已发布", "success"),
  "print.READONLY": status("只读", "neutral"),
  "print.INACTIVE": status("未启用", "neutral"),
  "welding.UNWRITTEN": status("待编制", "pending"),
  "welding.DRAFT": status("草稿", "pending", true),
  "welding.ACTIVE": status("现行版", "success", true),
  "welding.VOIDED": status("已作废", "danger", true),
  "shipment.REQUIRED": status("新客户 · 必拍锁定", "info"),
  "shipment.NOT_CAPTURED": status("待拍摄", "pending"),
  "shipment.PENDING_REVIEW": status("待审核", "pending"),
  "shipment.REJECTED": status("已驳回", "danger"),
  "shipment.APPROVED": status("已通过", "success"),
  "shipment.READY": status("待放行", "pending"),
  "shipment.RELEASED": status("已放行", "success"),
  "shipment.BLOCKED": status("已拦截", "danger"),
  "export.DRAFT": status("草稿", "pending"),
  "export.LOCKED": status("已锁定", "info"),
  "kit.DRAFT": status("草稿", "pending"),
  "kit.PUBLISHED": status("已发布", "success"),
  "quality.PASS": status("合格", "success"),
  "quality.FAIL": status("不合格", "danger"),
  "quality.INVALID": status("格式错误", "danger"),
  "quality.PENDING": status("待测", "pending"),
  "quality.INCOMPLETE": status("未测完", "pending"),
  "quality.UNDECIDED": status("待判定", "pending"),
  "quality.SKIPPED": status("跳过", "neutral"),
  "quality.UNSELECTED": status("未选", "neutral"),
  "collab.OPEN": status("待处理", "pending"),
  "collab.DONE": status("已完成", "success"),
  "collab.CANCELLED": status("已撤销", "neutral"),
  "collab.READ": status("已读", "neutral"),
  "collab.UNREAD": status("未读", "info"),
  "token.ACTIVE": status("有效", "success"),
  "token.REVOKED": status("已吊销", "danger"),
  "token.EXPIRED": status("已过期", "danger"),
  "release.FEATURE": status("新功能", "info"),
  "release.IMPROVE": status("体验优化", "success"),
  "release.FIX": status("问题修复", "warning"),
  "release.LATEST": status("最新", "info"),
  "inventory.PARTIAL_RECEIPT": status("部分收货", "info"),
  "inventory.PENDING_VARIANCE": status("差异待处理", "warning"),
  "inventory.SETTLED": status("差异已结", "success"),
  "inventory.HISTORY": status("已反审留痕", "warning"),
  "inventory.HIGH_STOCK": status("高库存", "warning"),
  "inventory.NORMAL": status("正常", "success"),
  "inventory.LOW": status("低库存", "warning"),
  "inventory.HIGH": status("高于库存上限", "warning"),
  "inventory.UNSAFE": status("低于安全库存", "danger"),
  "inventory.READY": status("齐套", "success"),
  "inventory.SHORT": status("缺料", "danger"),
  "inventory.NOT_REQUIRED": status("无需入库", "neutral"),
  "inventory.PENDING": status("待报废入库", "pending"),
  "inventory.STOCKED_IN": status("已报废入库", "success"),
  "inventory.REVERSED": status("已撤销入库", "neutral"),
  "inventory.DISPATCHED_IN_TRANSIT": status("在途", "info"),
  "inventory.RECEIVED": status("已签收", "success"),
  "inventory.RECEIVED_WITH_VARIANCE": status("差异签收", "warning"),
  "inventory.EXPIRED": status("票据过期", "danger"),
  "order.NOT_IN": status("未入库", "pending"),
  "order.PART_IN": status("部分入库", "info"),
  "order.ALL_IN": status("全部入库", "success"),
  "order.NOT_OUT": status("未出库", "pending"),
  "order.PART_OUT": status("部分出库", "info"),
  "order.ALL_OUT": status("全部出库", "success"),
  "order.PART_CLOSED": status("部分关闭", "warning"),
  "order.SETTLED_CASE": status("已结案", "neutral"),
  "order.INACTIVE": status("未生效", "pending"),
  "order.INVALID": status("已失效", "danger"),
  "order.NOT_STARTED": status("未开始", "neutral"),
  "order.IN_PROGRESS": status("进行中", "info"),
  "order.COMPLETED": status("已完工", "success"),
  "order.NOT_PICKED": status("未领料", "pending"),
  "order.PARTIAL_PICK": status("部分领料", "info"),
  "order.PICKED": status("完全领料", "success"),
  "order.NOT_SETTLED": status("未核销", "pending"),
  "order.PARTIAL_SETTLED": status("部分核销", "info"),
  "order.SETTLED": status("已核销", "success"),
  "order.OPEN": status("开放", "info"),
  "order.NORMAL": status("正常", "success"),
  "order.CLOSED": status("订单关闭", "neutral"),
  "order.LINE_CLOSED": status("行关闭", "neutral"),
  "order.ABNORMAL": status("异常", "warning"),
  "order.NOT_RECEIVED": status("未收", "pending"),
  "order.PARTIAL": status("部分收", "info"),
  "order.RECEIVED": status("已收齐", "success"),
  "order.FULL": status("已足额入库", "success"),
  "order.DISPOSED": status("已全部处置", "success"),
  "order.PARTIAL_EXCEPTION": status("部分异常", "warning"),
  "order.WARNING": status("预警", "warning"),
  "import.EMPTY": status("等待选择文件", "pending"),
  "import.FILE_REJECTED": status("文件不符合基础要求", "danger"),
  "import.FILE_READY": status("等待服务端预检", "pending"),
  "import.DRY_RUNNING": status("正在上传预检", "info"),
  "import.COMMITTING": status("正在原子导入", "info"),
  "import.VALIDATED": status("预检通过", "success"),
  "import.UNCONFIRMABLE": status("预检不可确认", "danger"),
  "import.INVALID": status("预检不通过", "danger"),
  "import.COMMITTED": status("已导入", "success"),
  "import.STALE": status("资料已变化", "warning"),
  "import.FAILED": status("导入失败", "danger"),
  "import.EXPIRED": status("预检已过期", "danger"),
  "import.VALID": status("可导入", "success"),
  "import.ERROR": status("错误", "danger"),
  "import.AUTH_REQUIRED": status("登录状态已失效", "danger"),
  "import.PERMISSION_DENIED": status("无导入权限", "danger"),
  "import.NOT_FOUND": status("任务或导入类型不存在", "danger"),
  "import.FILE_OR_TEMPLATE_INVALID": status("文件或模板不符合合同", "danger"),
  "import.FILE_TOO_LARGE": status("文件超出导入上限", "danger"),
  "import.CONFIRM_CONFLICT": status("确认时资料已变化", "danger"),
  "import.JOB_EXPIRED": status("预检任务已过期", "danger"),
  "import.NETWORK_ERROR": status("网络请求失败", "danger"),
  "import.SERVER_ERROR": status("服务端处理失败", "danger"),
  "account.INVENTORY_LOCKED": status("已正式启用 · 期初已锁定", "info"),
  "account.UNVERIFIED": status("期初状态未确认", "pending"),
  "account.PROVISIONING": status("准备中", "info"),
  "account.MIGRATING": status("迁移中", "info"),
  "account.READY": status("运行中", "success"),
  "account.DRAINING": status("排空中", "info"),
  "account.MIGRATION_FAILED": status("迁移异常", "danger"),
  "account.FAILED": status("任务失败", "danger"),
  "account.DELETED": status("已删除", "neutral"),
  "account.RETRYING": status("正在重试", "info"),
  "account.LOCKED": status("已正式启用", "success"),
  "account.OPEN": status("期初开放", "info"),
  "account.UNCONFIRMED": status("待确认", "pending"),
  "inquiry.MATCHED": status("已匹配", "success"),
  "inquiry.CONFLICT": status("多候选", "warning"),
  "inquiry.UNMATCHED": status("未命中", "pending"),
  "inquiry.DISABLED_BLOCKED": status("物料停用", "danger"),
  "cost.INVALID_EXISTING": status("原核价异常", "warning"),
  "cost.INCOMPLETE_PRICING": status("待补行情", "pending"),
  "cost.UNPRICED": status("待核价", "pending"),
  "cost.OVER": status("供应商超标", "warning"),
  "cost.REPAIR": status("算重待修复", "warning"),
  "job.PENDING": status("待执行", "pending"),
  "job.RUNNING": status("执行中", "info"),
  "job.SUCCESS": status("成功", "success"),
  "job.FAILED": status("失败", "danger"),
  "job.FAIL": status("确定失败", "danger"),
  "job.VERIFIED": status("核实达成", "success"),
  "job.UNKNOWN": status("结果未确认", "warning"),
  "doc.UNKNOWN": status("未知状态待核对", "neutral", true)
} as const

export type StatusKey = keyof typeof STATUS_REGISTRY
type DomainOf<K> = K extends `${infer Domain}.${string}` ? Domain : never
export type StatusDomain = DomainOf<StatusKey>
export interface ResolvedStatus {
  key: StatusKey
  label: string
  tone: StatusTone
  stampable: boolean
}

export function isRegisteredStatusKey(key: unknown): key is StatusKey {
  return typeof key === "string" && Object.hasOwn(STATUS_REGISTRY, key)
}

// Input aliases are wire values only. Never rewrite a filter, permission or lifecycle state.
const aliases = new Map<string, StatusKey>([
  ["review.未审核", "review.DRAFT"], ["review.草稿", "review.DRAFT"], ["review.PENDING", "review.DRAFT"],
  ["order.已完成", "order.COMPLETED"], ["order.FINISHED", "order.COMPLETED"],
  ["doc.NORMAL", "doc.UNFROZEN"], ["master.INACTIVE", "master.DISABLED"],
  ["doc.APPROVED", "doc.AUDITED"], ["doc.VOID", "doc.VOIDED"], ["作废", "doc.VOIDED"], ["冻结", "doc.FROZEN"], ["关闭", "doc.CLOSED"],
  ["未审核", "doc.DRAFT"], ["待审", "review.DRAFT"], ["启用", "master.ENABLED"],
  ["已禁用", "master.DISABLED"], ["禁用", "master.DISABLED"], ["停用", "master.DISABLED"],
  ["取消", "collab.CANCELLED"], ["已取消", "collab.CANCELLED"], ["撤销", "collab.CANCELLED"],
  ["自动关闭", "doc.AUTO_CLOSED"], ["手动关闭", "doc.MANUAL_CLOSED"], ["历史已关闭", "doc.LEGACY_CLOSED"],
  ["master.ACTIVE", "master.ENABLED"], ["welding.PUBLISHED", "welding.ACTIVE"], ["welding.OBSOLETE", "welding.VOIDED"],
  ["shipment.MISSING", "shipment.NOT_CAPTURED"], ["shipment.PENDING", "shipment.NOT_CAPTURED"],
  ["quality.PASSED", "quality.PASS"], ["quality.FAILED", "quality.FAIL"],
  ["import.PREVIEW_INVALID", "import.INVALID"], ["import.READY_TO_COMMIT", "import.VALIDATED"],
  ["collab.COMPLETED", "collab.DONE"], ["order.DONE", "order.COMPLETED"],
  ["account.PENDING", "job.PENDING"], ["account.DISABLED", "master.DISABLED"],
  ["account.ARCHIVED", "master.ARCHIVED"], ["inventory.CANCELLED", "collab.CANCELLED"]
])
const byLabel = new Map<string, StatusKey>()
for (const key of Object.keys(STATUS_REGISTRY) as StatusKey[]) {
  const label = STATUS_REGISTRY[key].label
  byLabel.set(key.split(".")[0] + "." + label, key)
  if (!byLabel.has(label)) byLabel.set(label, key)
}

export function statusKey(value: string, domain: StatusDomain = "doc"): StatusKey | undefined {
  const dot = value.indexOf(".")
  const code = value.slice(dot + 1).toUpperCase()
  const qualified = (dot < 0 ? domain : value.slice(0, dot)).toLowerCase() + "." + code
  if (isRegisteredStatusKey(qualified)) return qualified
  const mapped = aliases.get(qualified) ?? byLabel.get(qualified)
  if (mapped || dot >= 0) return mapped
  const doc = "doc." + code
  return aliases.get(code) ?? byLabel.get(code) ?? aliases.get(doc) ?? (isRegisteredStatusKey(doc) ? doc : undefined)
}

function single(value: string, domain: StatusDomain): ResolvedStatus {
  const key = statusKey(value, domain)
  if (key) return { key, ...STATUS_REGISTRY[key] }
  // Preserve descriptive business text, never surface an unknown internal enum.
  const label = !value || value === "—" ? "—" : /[\u3400-\u9fff]/.test(value) ? value : STATUS_REGISTRY["doc.UNKNOWN"].label
  return { key: "doc.UNKNOWN", ...STATUS_REGISTRY["doc.UNKNOWN"], label }
}

export function resolveStatus(input: unknown, domain: StatusDomain = "doc"): ResolvedStatus {
  const raw = typeof input === "string" ? input.trim() : ""
  if (!raw.includes("/")) return single(raw, domain)
  // A freeze or closure takes precedence over the audit underneath it.
  const parts = raw.split(/\s*\/\s*/).map(part => single(part, domain))
  const priority: StatusTone[] = ["success", "info", "pending", "neutral", "warning", "danger"]
  const primary = parts.reduce((a,b) => priority.indexOf(a.tone) > priority.indexOf(b.tone) ? a : b)
  return { ...primary, label: parts.map(part => part.label).join(" / ") }
}

export function resolveDocumentStatus(raw: unknown) {
  return resolveStatus(raw, "doc")
}

export function statusColors(tone: StatusTone) {
  return {
    "--status-fg": `var(--erp-status-${tone}-fg)`,
    "--status-bg": `var(--erp-status-${tone}-bg)`,
    "--status-border": `var(--erp-status-${tone}-border)`
  }
}
