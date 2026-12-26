export const packagingLabels = {
  netKg: "净重 (kg)", grossKg: "毛重 (kg)", unitsPerBox: "装箱数",
  carton: "外箱尺寸 (mm)", bag: "内袋尺寸 (mm)", volume: "单件体积 (m³)"
}
export type Packaging = Record<keyof typeof packagingLabels, string>
export type Mode = "UNPRICED" | "TAX_INCLUDED" | "TAX_EXCLUDED" | "USD"

// Match CatalogMatchEngine.normalize, including PSA dotted references and numeric Excel cells.
export function numberKey(value: string) {
  const start = Math.max(value.lastIndexOf(":"), value.lastIndexOf("：")) + 1
  let text = value.slice(start).trim().toUpperCase()
  if (text.length > 256) return ""
  const dotted = /^352[01]\s*[.．]\s*[^\s.．]{2}$/.test(text)
  if (!dotted && /^\d+\.0+$/.test(text)) text = text.split(".")[0]
  const key = text.replace(/[АВЕКМНОРСТУХІ]/g, c => "ABEKMHOPCTYXI"["АВЕКМНОРСТУХІ".indexOf(c)])
    .replace(/[^A-Z0-9]/g, "")
  return dotted ? key.slice(0, 4) + "." + key.slice(4) : key
}
export function numbers(raw: string) {
  const unique = new Map<string, string>()
  for (const value of raw.split(/[\r\n,，;；/／]+/)) {
    const id = numberKey(value)
    if (id && !unique.has(id)) unique.set(id, value.trim())
  }
  return [...unique.values()]
}

// Input has already passed the 16 integer / 8 fractional digit constraint.
function fixedWeight(value: string) {
  const [whole, fraction = ""] = value.split(".")
  return BigInt(whole + fraction.padEnd(8, "0"))
}

export function packagingError(fields: Packaging): string {
  const { netKg, grossKg, unitsPerBox, volume } = fields
  if ([netKg, grossKg].some(v => v && !/^\d{1,16}(\.\d{1,8})?$/.test(v)) ||
    (volume && !/^\d{1,10}(\.\d{1,8})?$/.test(volume))) return "重量和体积须为非负数，最多 8 位小数"
  if (netKg && grossKg && fixedWeight(netKg) > fixedWeight(grossKg)) return "毛重不能小于净重"
  if (unitsPerBox && !/^[1-9]\d{0,8}$/.test(unitsPerBox)) return "装箱数须为正整数"
  if ([fields.carton, fields.bag].some(v => v && !/^\d+(\.\d+)?(\s*[xX×*]\s*\d+(\.\d+)?){1,2}$/.test(v)))
    return "尺寸请用 × 分隔，例如 300×200×150"
  return ""
}
