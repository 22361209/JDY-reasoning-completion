export type Rule =
  | { kind: "QUALITATIVE" }
  | { kind: "QUANTITATIVE"; nominal: string; upper: string; lower: string }
  | { kind: "QUANTITATIVE"; minVal?: string | null; maxVal?: string | null }

export type Item = Rule & { id: string; name: string; samples?: number }
export type Reading = Readonly<{ id: string; sample: number; round: number; value: string }>
export const limits = { items: 100, samples: 10, retests: 3 } as const

// Align only the operands involved, preserving all supplied fractional digits.
function align(...values: string[]) {
  const parts = values.map(value => {
    if (typeof value !== "string" || value.length > 100 || !/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(value))
      throw new Error("请输入有效十进制数")
    return value.split(".")
  })
  const scale = Math.max(...parts.map(([, fraction]) => fraction?.length ?? 0))
  const units = parts.map(([whole, fraction = ""]) => BigInt(whole + fraction.padEnd(scale, "0")))
  return { units, scale }
}

function decimal(units: bigint, scale: number) {
  const digits = (units < 0n ? -units : units).toString().padStart(scale + 1, "0")
  return (units < 0n ? "-" : "") + (scale ? digits.slice(0, -scale) + "." + digits.slice(-scale) : digits)
}

function below(a: string, b: string) {
  const { units: [x, y] } = align(a, b)
  return x < y
}

export function interval(rule: Rule) {
  if (rule.kind !== "QUANTITATIVE") throw new Error("定性项没有数值范围")
  if ("nominal" in rule) {
    const { units: [base, lo, hi], scale } = align(rule.nominal, rule.lower, rule.upper)
    if (lo > hi) throw new Error("下偏差大于上偏差")
    return { minVal: decimal(base + lo, scale), maxVal: decimal(base + hi, scale) }
  }
  const { minVal = null, maxVal = null } = rule
  if (minVal === null && maxVal === null) throw new Error("缺少界限")
  if (minVal !== null) align(minVal)
  if (maxVal !== null) align(maxVal)
  if (minVal !== null && maxVal !== null && below(maxVal, minVal)) throw new Error("上下限倒置")
  return { minVal, maxVal }
}

export function judge(rule: Rule, value?: string | null, selected = true): "PASS" | "FAIL" | "PENDING" | "SKIPPED" {
  if (!selected) return "SKIPPED"
  if (value == null || !value.trim()) return "PENDING"
  if (rule.kind === "QUALITATIVE") {
    if (value !== "PASS" && value !== "FAIL") throw new Error("请选择合格或不合格")
    return value
  }
  if ("nominal" in rule) {
    const { units: [base, lo, hi, actual] } = align(rule.nominal, rule.lower, rule.upper, value)
    if (lo > hi) throw new Error("下偏差大于上偏差")
    return actual < base + lo || actual > base + hi ? "FAIL" : "PASS"
  }
  const { minVal, maxVal } = interval(rule)
  return (minVal !== null && below(value, minVal)) || (maxVal !== null && below(maxVal, value)) ? "FAIL" : "PASS"
}

function validateReading(item: Item, next: Reading, previous?: Reading) {
  if (next.id !== item.id || !Number.isInteger(next.sample) || next.sample < 1 || next.sample > limits.samples ||
      next.round !== (previous?.round ?? -1) + 1 || next.round > limits.retests ||
      (previous && judge(item, previous.value) !== "FAIL") ||
      judge(item, next.value) === "PENDING") throw new Error("无效读数或重复轮次")
}

export function appendReading(history: readonly Reading[], item: Item, next: Reading) {
  const previous = history.filter(r => r.id === item.id && r.sample === next.sample)
  if (previous.length !== next.round) throw new Error("不可覆盖已记录的轮次")
  validateReading(item, next, previous.at(-1))
  return Object.freeze([...history, Object.freeze({ ...next })])
}

export function summarize(items: Item[], selected: string[], samples: number, history: readonly Reading[]) {
  const byId = new Map(items.map(item => [item.id, item]))
  if (!Number.isInteger(samples) || samples < 1 || samples > limits.samples || items.length > limits.items ||
    items.some(item => !Number.isInteger(item.samples ?? samples) || (item.samples ?? samples) < 1 || (item.samples ?? samples) > limits.samples) ||
    byId.size !== items.length || selected.some(id => !byId.has(id))) throw new Error("检验范围无效")
  const latest = new Map<string, Reading>()
  const key = (id: string, sample: number) => JSON.stringify([id, sample])
  for (const r of history) {
    const item = byId.get(r.id)
    const k = key(r.id, r.sample)
    if (!item || !selected.includes(r.id) || r.sample > (item.samples ?? samples)) throw new Error("读数历史无效")
    validateReading(item, r, latest.get(k))
    latest.set(k, r)
  }
  const results = items.map(item => {
    const values = Array.from({ length: item.samples ?? samples }, (_, i) =>
      judge(item, latest.get(key(item.id, i + 1))?.value, selected.includes(item.id)))
    return { id: item.id, pending: values.includes("PENDING"),
      status: values.includes("FAIL") ? "FAIL" : values.includes("PENDING") ? "PENDING" : values[0] }
  })
  const incomplete = !selected.length || results.some(r => r.pending)
  return { results, incomplete, status: results.some(r => r.status === "FAIL") ? "FAIL" : incomplete ? "INCOMPLETE" : "PASS" } as const
}

export function signedDeviation(value: string) {
  return /^(?:\d+\.?\d*|\.\d+)$/.test(value) && /[1-9]/.test(value) ? "+" + value : value
}
