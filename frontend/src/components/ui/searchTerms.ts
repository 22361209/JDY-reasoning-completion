export const MAX_TERMS = 8
export const MAX_LENGTH = 100

export function cleanTerm(raw: string) {
  return raw.replace(/[\u200B\uFEFF\0]/g, "").replace(/^[\s\u0085]+|[\s\u0085]+$/g, "")
}

export function presetSearch(saved: Record<string, string>) {
  const keyword = saved.keyword ?? ""
  let raw = keyword.split(/\s+/)
  try {
    const parsed = JSON.parse(saved.terms || "null")
    if (Array.isArray(parsed) && parsed.length && parsed.every(value => typeof value === "string")) raw = parsed
  } catch { /* Pre-tag presets contain only keyword. */ }
  const terms: string[] = []
  for (const part of raw) {
    const term = cleanTerm(part)
    if (!term || terms.some(value => value.toLowerCase() === term.toLowerCase())) continue
    if (term.length > MAX_LENGTH || terms.length >= MAX_TERMS) return { terms: [], keyword: keyword || raw.join(" ") }
    terms.push(term)
  }
  return { terms, keyword: "" }
}

export function addTerm(terms: readonly string[], draft: string) {
  const term = cleanTerm(draft)
  if (!term) return { terms: [...terms] }
  if (terms.some(value => value.toLowerCase() === term.toLowerCase())) return { warning: "已添加该搜索条件", duplicate: true }
  if (term.length > MAX_LENGTH) return { warning: "每项搜索条件最多 100 个字符" }
  if (terms.length >= MAX_TERMS) return { warning: "最多叠加 8 个条件，请先删除一个方框" }
  return { terms: [...terms, term] }
}

export function searchKey(event: Pick<KeyboardEvent, "key" | "isComposing" | "keyCode"> & { repeat?: boolean }, composing: boolean, draft: string) {
  if (composing || event.isComposing || event.keyCode === 229) return
  if (event.key === "Enter") return "submit"
  if (event.key === "Backspace" && !draft && !event.repeat) return "remove"
}

export function matchesTerms(terms: readonly string[], fields: readonly unknown[]) {
  const values = fields.map(value => String(value ?? "").toLowerCase())
  return terms.every(term => values.some(value => value.includes(term.toLowerCase())))
}

export function searchParams(terms: readonly string[] | string, legacy = "q") {
  const params = new URLSearchParams()
  if (typeof terms === "string") params.set(legacy, terms)
  else for (const term of terms) params.append("terms", term)
  return params.toString()
}
