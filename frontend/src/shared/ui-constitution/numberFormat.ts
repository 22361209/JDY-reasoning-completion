export type Decimal = string | bigint | null | undefined
export type NumberKind = 'quantity' | 'unitPrice' | 'amount' | 'taxRate' | 'lossRate'

// Display only. Preserve malformed source text for diagnosis, never silently coerce it to zero.
function parse(value: Decimal) {
  const raw = String(value ?? '').trim()
  if (!/^[+-]?(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d*)?|\.\d+)$/.test(raw)) return
  const [integer, fraction = ''] = raw.replace(/^[+-]|,/g, '').split('.')
  let end = fraction.length
  while (end && fraction[end - 1] === '0') end--
  const whole = integer.replace(/^0+/, '') || '0'
  return { whole, fraction: fraction.slice(0, end), negative: raw.startsWith('-') && (whole !== '0' || end > 0) }
}

export function formatNumber(value: Decimal, kind: NumberKind = 'quantity', group = true): string {
  const parts = parse(value)
  if (!parts) return String(value ?? '').trim()
  let { whole, fraction, negative } = parts
  if (kind === 'amount' || kind === 'unitPrice') fraction = fraction.padEnd(2, '0')
  if (group && whole.length > 3) {
    const start = whole.length % 3 || 3
    whole = whole.slice(0, start) + whole.slice(start).replace(/\d{3}/g, ',$&')
  }
  return (negative ? '-' : '') + whole + (fraction ? '.' + fraction : '')
}

export function isPositive(value: Decimal) {
  const parts = parse(value)
  return !!parts && !parts.negative && (parts.whole !== '0' || !!parts.fraction)
}

export function sumDecimals(values: readonly Decimal[]): string {
  const parts = values.map(parse)
  const scale = parts.reduce((max, part) => Math.max(max, part?.fraction.length ?? 0), 0)
  let total = 0n
  for (const part of parts) {
    if (!part) throw new TypeError('合计含无效数值')
    const units = BigInt(part.whole + part.fraction.padEnd(scale, '0'))
    total += part.negative ? -units : units
  }
  const digits = (total < 0n ? -total : total).toString().padStart(scale + 1, '0')
  const result = scale ? digits.slice(0, -scale) + '.' + digits.slice(-scale) : digits
  return formatNumber((total < 0n ? '-' : '') + result, 'quantity', false)
}

// Quantities already on this draft also consume the ordinary, non-tolerance balance.
export function defaultSourceQty(remaining: unknown, capacity: unknown, allocated = "0") {
  const ordinary = sumDecimals([String(remaining ?? "0"), "-" + allocated]);
  const limit = String(capacity ?? ordinary);
  if (!isPositive(ordinary) || !isPositive(limit)) return "";
  return isPositive(sumDecimals([ordinary, "-" + limit])) ? limit : ordinary;
}

export function hasReceivableQuantity(row: { receivableWithTolerance?: unknown; remainingQty?: unknown }) {
  // The order list aggregates quantities per unit, e.g. "0 件、10 箱".
  return String(row.receivableWithTolerance ?? row.remainingQty ?? "").split("、")
    .some(part => isPositive(part.trim().split(/\s+/, 1)[0]));
}

export function overReceiptLabel(value: unknown) {
  return String(value ?? "").split("、").map(item =>
    item.replace(/^(\d+(?:\.\d+)?)(?=\s|$)/, qty => (isPositive(qty) ? "+" : "") + formatNumber(qty,"quantity",false))
  ).join("、");
}

// Fixed precision is opt-in for legacy fixed-scale fields and wire literals.
// Keep decimal strings out of Number, including when a carry crosses a group.
type DecimalKind = NumberKind | 'rate' | 'integer' | 'fileSize'
export function formatDecimal(value: Decimal | number, kind: DecimalKind, scale?: number, group = scale === undefined): string {
  let raw = String(value ?? '').trim()
  if ((typeof value === 'number' && !Number.isFinite(value)) || /^(?:[+-]?Infinity|NaN)$/i.test(raw)) return ''
  const scientific = /^([+-]?)(\d+\.?\d*|\.\d+)[eE]([+-]?\d+)$/.exec(raw)
  if (scientific) {
    const [, sign, coefficient, exponent] = scientific
    const shift = Number(exponent)
    if (Math.abs(shift) > 400) return raw
    const digits = coefficient.replace('.', '')
    const point = coefficient.split('.')[0].length + shift
    raw = sign + (point <= 0 ? '0.' + '0'.repeat(-point) + digits
      : point >= digits.length ? digits.padEnd(point, '0') : digits.slice(0, point) + '.' + digits.slice(point))
  }
  if (scale === undefined && kind === 'integer') scale = 0
  if (scale === undefined) return formatNumber(raw, kind === 'rate' || kind === 'fileSize' || kind === 'integer' ? 'quantity' : kind, group)
  const parts = parse(raw)
  if (!parts) return raw
  if (!Number.isInteger(scale) || scale < 0 || scale > 100) throw new RangeError('小数位数无效')
  const fraction = parts.fraction.padEnd(scale, '0')
  const units = BigInt(parts.whole + fraction.slice(0, scale)) + (fraction[scale] >= '5' ? 1n : 0n)
  const digits = units.toString().padStart(scale + 1, '0')
  const whole = scale ? digits.slice(0, -scale) : digits
  return (parts.negative && units ? '-' : '') + formatNumber(whole, 'quantity', group)
    + (scale ? '.' + digits.slice(-scale) : '')
}
