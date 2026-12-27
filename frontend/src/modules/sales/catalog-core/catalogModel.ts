import { measurementError } from "../../master-data/product/validation"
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

export function packagingError(fields: Packaging): string {
  const { netKg, grossKg, unitsPerBox, volume } = fields
  const error = measurementError(netKg, grossKg, volume)
  if (error) return error
  if (unitsPerBox && !/^[1-9]\d{0,8}$/.test(unitsPerBox)) return "装箱数须为正整数"
  if ([fields.carton, fields.bag].some(v => v && !/^\d+(\.\d+)?(\s*[xX×*]\s*\d+(\.\d+)?){1,2}$/.test(v)))
    return "尺寸请用 × 分隔，例如 300×200×150"
  return ""
}
