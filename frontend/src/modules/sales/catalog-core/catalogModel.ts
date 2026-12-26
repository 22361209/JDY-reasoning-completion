export type Language = "zh" | "en"
export type Label = Record<Language, string>
export const packagingLabels = {
  netKg: "净重 (kg)", grossKg: "毛重 (kg)", unitsPerBox: "装箱数",
  carton: "外箱尺寸 (mm)", bag: "内袋尺寸 (mm)", volume: "单件体积 (m³)"
}
export type Packaging = Record<keyof typeof packagingLabels, string>
export interface Product {
  productId: string
  version: number
  bld: string
  brand: Label
  name: Label
  status: Label
  models: Label
  packaging: Packaging
  oeNo1: string
  oeNo2: string
  image?: string
  hasDrawing?: boolean
  includedPrice?: string
  visible?: Partial<Record<Language, boolean>>
}
export type SavePackaging = (id: string, expectedVersion: number, fields: Packaging) => Promise<void>
export const facets = ["brand", "name", "status"] as const
export type Facet = typeof facets[number]
export type Selection = Record<Facet, string[]>
export const label = (text: Label, lang: Language) => text[lang] || text.zh || text.en || "—"
const fold = (value: string) => value.normalize("NFKC").trim().toUpperCase()
const key = (value: string) => fold(value).replace(/[\s.-]/g, "")
export function numbers(raw: string) {
  const unique = new Map<string, string>()
  for (const value of raw.split(/[\r\n,，;；/／]+/)) {
    const id = key(value)
    if (id && !unique.has(id)) unique.set(id, value.trim())
  }
  return [...unique.values()]
}

// Facet selections stay on the same dictionary value across language changes.
export function filterCatalog(products: Product[], code: string, keyword: string, selected: Selection, lang: Language) {
  const counts = { brand: new Map<string, number>(), name: new Map<string, number>(), status: new Map<string, number>() }
  const options = { brand: new Map<string, string>(), name: new Map<string, string>(), status: new Map<string, string>() }
  const rows: Product[] = []
  const needle = key(code)
  const word = fold(keyword)
  for (const p of products) {
    if (p.visible?.[lang] === false) continue
    for (const f of facets) options[f].set(label(p[f], "zh"), label(p[f], lang))
    if (needle && ![p.bld, p.oeNo1, p.oeNo2].some(text => key(text).includes(needle))) continue
    if (word && ![p.brand, p.name, p.status, p.models].some(pair =>
      Object.values(pair).some(value => fold(value).includes(word)))) continue
    const excluded = facets.filter(f => selected[f].length && !selected[f].includes(label(p[f], "zh")))
    if (!excluded.length) rows.push(p)
    for (const f of facets) {
      if (excluded.some(other => other !== f)) continue
      const id = label(p[f], "zh")
      counts[f].set(id, (counts[f].get(id) ?? 0) + 1)
    }
  }
  return { rows, counts, options }
}

export function related(products: Product[], bld: string) {
  const code = fold(bld)
  const match = /^(.+?[\d-])([LR])([A-E]?(?:-?\d+)*)$/.exec(code)
  const opposite = match && match[1] + (match[2] === "L" ? "R" : "L") + match[3]
  const variant = (other: string) => /[A-E]$/.test(code) && /[A-E]$/.test(other)
    && code !== other && code.slice(0,-1) === other.slice(0,-1)
  return {
    opposite: products.filter(p => fold(p.bld) === opposite),
    variants: products.filter(p => variant(fold(p.bld)))
  }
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

export async function savePackaging(canEdit: boolean, save: SavePackaging | undefined, product: Product, fields: Packaging) {
  if (!canEdit || !save) throw new Error("没有物料维护权限")
  const error = packagingError(fields)
  if (error) throw new Error(error)
  await save(product.productId, product.version, { ...fields })
}

export interface Customer { id: string, name: string, code?: string }
export interface Prospect { name: string, region: string, contact: string, owner: string }
export type CustomerRef = { kind: "formal" | "prospect", id: string } | { kind: "temporary", note: string }
export function prospectError(input: Prospect, existing: Customer[]) {
  if ([input.name, input.region, input.contact, input.owner].some(v => !v.trim())) return "请填写全部四项"
  if (existing.some(c => fold(c.name) === fold(input.name))) return "该客户已存在，请从列表选择"
  return ""
}

export type Mode = "UNPRICED" | "TAX_INCLUDED" | "TAX_EXCLUDED" | "USD"
export interface InquiryRow {
  id: string
  input: string
  status: "MATCHED" | "UNMATCHED" | "CONFLICT" | "DISABLED_BLOCKED"
  candidates?: { productId: string, bld: string, name: string }[]
  warnings?: ("EXTERNAL_IMAGE_LINK" | "ERROR_VALUE" | "UNCACHED_FORMULA")[]
  bld?: string
  available?: string
  formalCustomerId?: string
  historyPrice?: string
  shouldCost?: string
  includedPrice?: string
}
export function canPrice(row: InquiryRow) {
  return row.status === "MATCHED" && !!row.bld
}
export function priceChange(row: InquiryRow, value: string) {
  if (!canPrice(row) || !/^\d{1,8}(\.\d{1,2})?$/.test(value)) return null
  return { rowId: row.id, includedPrice: value }
}
export function warningText(row: InquiryRow) {
  const messages = { EXTERNAL_IMAGE_LINK: "外链图片，离线可能不可见", ERROR_VALUE: "错误值，已跳过",
    UNCACHED_FORMULA: "公式无缓存，已跳过" }
  return [...new Set(row.warnings)].map(w => messages[w]).join(" · ")
}
