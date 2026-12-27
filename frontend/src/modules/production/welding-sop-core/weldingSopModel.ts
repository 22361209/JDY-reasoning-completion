import type { Item } from "../../quality/tolerance"

export const requirements = {
  NO_SPATTER: "禁飞溅", GRIND_FLUSH: "打磨齐平", FULL_WELD: "连续满焊",
  NO_SLAG_IN_BORE: "孔内禁焊渣", OTHER: "其他"
}
export const categories = {
  TUBE_NO_BEAD: "管内无熔珠", NO_MISSING_OR_COLD_WELD: "管轴不漏焊不虚焊",
  WELD_BEAD_SEQUENCE: "焊道顺序排查", SURFACE_CHECK: "表面检查"
}
export type Part = {
  lineNo: number; childProductCode: string; childProductName: string; childProductSpec: string
  unitUsageText: string; unit: string; thumbnail?: string
}
export type Point = { x: number; y: number }
export type Step = { order: number; title: string; keyPoints: string; hint: string; photoId: string | null }
export type Surface = Point & { bubble: number; location: string; type: keyof typeof requirements; detail: string }
export type Inspection = {
  order: number; name: string; category: keyof typeof categories; method: string; surfaceBubble: number | null
}
export type Sop = {
  productCode: string; productName: string; version: number; status: "DRAFT" | "PUBLISHED" | "OBSOLETE"
  childPhotos?: Record<string,string>
  fixtureCode: string; fixturePhotos: { photoId: string; markers: (Point & { childCode: string })[] }[]
  steps: Step[]; finishedPhotoId: string | null; surfaceRequirements: Surface[]
  inspectionItems: Inspection[]; changeReason: string
}

export function inspectionTemplate(): Inspection[] {
  const row = (order: number, category: Inspection["category"], method: string) =>
    ({ order, name: categories[category], category, method, surfaceBubble: null })
  return [row(1, "TUBE_NO_BEAD", "手电目视"), row(2, "NO_MISSING_OR_COLD_WELD", "逐处目视"),
    row(3, "WELD_BEAD_SEQUENCE", "按焊道编号逐道目视")]
}

export function clampPoint(x: number, y: number): Point {
  if (![x,y].every(Number.isFinite)) throw new Error("照片坐标无效")
  const clamp = (n: number) => Math.max(0, Math.min(1, n))
  return { x: clamp(x), y: clamp(y) }
}

function inBounds({ x, y }: Point) {
  return [x,y].every(n => Number.isFinite(n) && n >= 0 && n <= 1)
}

export function linkedParts(parts: Part[], code: string) {
  return parts.filter(p => p.childProductCode === code)
}

export function photoCount(sop: Sop) {
  return Object.keys(sop.childPhotos ?? {}).length + sop.fixturePhotos.length + Number(!!sop.finishedPhotoId) + sop.steps.filter(s => s.photoId).length
}

export function validate(s: Sop, parts: Part[], publishing = false): string {
  if (s.status !== "DRAFT") return "仅草稿可以编辑，请先从现行版升版"
  if (!Number.isSafeInteger(s.version) || s.version < 1) return "版本号无效"
  if (!s.fixtureCode.trim()) return "请填写焊具编号"
  if (photoCount(s) > 6) return "每版最多六张照片"
  if (Object.keys(s.childPhotos ?? {}).some(code => !linkedParts(parts,code).length)) return "请移除不在当前 BOM 中的子件图"
  for (const photo of s.fixturePhotos) {
    if (!photo.photoId.trim()) return "缺少装夹图"
    for (const m of photo.markers)
      if (!inBounds(m) || !linkedParts(parts, m.childCode).length) return "请核对装夹图坐标与子件编码"
  }
  if (s.steps.some((v,i) => v.order !== i+1 || !v.title.trim() || !v.keyPoints.trim()))
    return "请连续编号并填写步骤标题和焊接要点"
  if (s.surfaceRequirements.length && !s.finishedPhotoId) return "请上传成品图"
  if (s.surfaceRequirements.some((v,i) => v.bubble !== i+1 || !inBounds(v) || !v.location.trim()
      || !Object.hasOwn(requirements, v.type) || (v.type === "OTHER" && !v.detail.trim())))
    return "请核对表面气泡顺序、位置和要求说明"
  if (s.inspectionItems.length > 100 || s.inspectionItems.some((v,i) => v.order !== i+1 || !v.name.trim()
      || !v.method.trim() || !Object.hasOwn(categories, v.category) || (v.surfaceBubble !== null
        && !(Number.isInteger(v.surfaceBubble) && v.surfaceBubble >= 1 && v.surfaceBubble <= s.surfaceRequirements.length))))
    return "请核对检验顺序、项目、方法与关联气泡，最多一百项"
  if (publishing && (!s.steps.length || !s.inspectionItems.length)) return "发布至少需要一个焊接步骤和一个检验项"
  if (publishing && s.version > 1 && !s.changeReason.trim()) return "升版请填写变更原因"
  return ""
}

export function cloneDraft(sop: Sop): Sop {
  if (sop.status !== "PUBLISHED") throw new Error("只能从现行版升版")
  return { ...copy(sop), version: sop.version + 1, changeReason: "", status: "DRAFT" }
}

export function copy(sop: Sop): Sop {
  // Plain wire values only. Vue reactive proxies cannot be structured-cloned directly.
  return JSON.parse(JSON.stringify(sop))
}

export function dirty(original: Sop, draft: Sop) {
  return JSON.stringify(original) !== JSON.stringify(draft)
}

export function renumber<T extends { order: number }>(list: T[]): T[] {
  return list.map((v,i) => ({ ...v, order: i+1 }))
}

export function reorder(s: Sop, key: "steps" | "surfaceRequirements" | "inspectionItems", from: number, to: number | null) {
  if (s.status !== "DRAFT") throw new Error("仅草稿可以调序")
  const list = s[key]
  for (const index of to === null ? [from] : [from, to])
    if (!Number.isInteger(index) || index < 0 || index >= list.length) throw new Error("序号无效")
  const next = copy(s)
  const move = <T>(values: T[]) => {
    const [entry] = values.splice(from, 1)
    if (to !== null) values.splice(to, 0, entry)
    return values
  }
  if (key === "steps") next.steps = renumber(move(next.steps))
  if (key === "inspectionItems") next.inspectionItems = renumber(move(next.inspectionItems))
  if (key === "surfaceRequirements") {
    const rows = move(next.surfaceRequirements)
    for (const item of next.inspectionItems) {
      if (item.surfaceBubble === null) continue
      const index = rows.findIndex(r => r.bubble === item.surfaceBubble)
      if (index < 0) throw new Error("请先解除检验项与此气泡的关联")
      item.surfaceBubble = index + 1
    }
    next.surfaceRequirements = rows.map((row,i) => ({ ...row, bubble: i+1 }))
  }
  return next
}

export function toInspectionChecklist(s: Sop) {
  if (s.status !== "PUBLISHED") throw new Error("仅现行版可同步")
  return s.inspectionItems.map(item => ({
    ...item, id: `weld-${s.version}-${item.order}`, bubble: item.order,
    kind: "QUALITATIVE" as const, samples: 1
  } satisfies Item & Inspection & { bubble: number }))
}
