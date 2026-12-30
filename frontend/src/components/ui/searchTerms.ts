export const MAX_TERMS = 8
export const MAX_LENGTH = 100

export function addTerm(terms: readonly string[], draft: string) {
  const term = draft.trim()
  if (!term || terms.some(value => value.toLowerCase() === term.toLowerCase())) return { terms: [...terms] }
  if (term.length > MAX_LENGTH) return { warning: "每项搜索条件最多 100 个字符" }
  if (terms.length >= MAX_TERMS) return { warning: "最多叠加 8 个条件，请先删除一个方框" }
  return { terms: [...terms, term] }
}

export function searchKey(event: Pick<KeyboardEvent, "key" | "isComposing" | "keyCode">, composing: boolean, draft: string) {
  if (composing || event.isComposing || event.keyCode === 229) return
  if (event.key === "Enter") return "submit"
  if (event.key === "Backspace" && !draft) return "remove"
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
