import { matchesTerms } from '../../components/ui/searchTerms.ts'
import { isPositive } from './numberFormat.ts'

export interface Category { id: string; name: string; parentId?: string; disabled?: boolean }
export interface Material {
  id: string
  code: string
  name: string
  barcode?: string
  spec?: string
  unit?: string
  category?: string
  categoryId?: string
  stock?: string
  disabled?: boolean
}
export const materialColumns = [
  { field: 'code', label: '编码' },
  { field: 'name', label: '名称' },
  { field: 'spec', label: '规格' },
  { field: 'unit', label: '单位' },
  { field: 'category', label: '物料分类' }
] as const

export function matches(item: Material, query: string) {
  const term = query.trim().toLowerCase()
  return !term || materialColumns.some(({ field }) => item[field]?.toLowerCase().includes(term))
    || !!item.barcode?.toLowerCase().includes(term)
}
export function lookupKey(key: string, index: number, length: number) {
  switch (key) {
    case 'F7': return 'more'
    case 'Escape': return 'close'
    case 'Enter': return index >= 0 && index < length ? 'choose' : undefined
    case 'ArrowUp': return length ? Math.max(0, index - 1) : undefined
    case 'ArrowDown': return length ? Math.min(index + 1, length - 1) : undefined
  }
}

// Build ancestry without assuming a sorted or complete catalog.
export function categoryTree(categories: readonly Category[]) {
  const byId = new Map(categories.map(c => [c.id, c]))
  const branches = categories.map(c => {
    const ancestors = new Set<string>()
    let parent = c.parentId
    while (parent && parent !== c.id && !ancestors.has(parent) && byId.has(parent)) {
      ancestors.add(parent)
      parent = byId.get(parent)?.parentId
    }
    return { ...c, ancestors: [...ancestors].reverse() }
  })
  const order = new Map(categories.map((c, i) => [c.id, i]))
  return branches.sort((a, b) => {
    const left = [...a.ancestors, a.id], right = [...b.ancestors, b.id]
    for (let i = 0; i < Math.min(left.length, right.length); i++) {
      if (left[i] !== right[i]) return order.get(left[i])! - order.get(right[i])!
    }
    return left.length - right.length
  })
}

export function filterMaterials(items: readonly Material[], tree: ReturnType<typeof categoryTree>,
  options: { category: string; descendants: boolean; inStock: boolean; showDisabled: boolean; query: string | readonly string[] }) {
  const included = new Set([options.category])
  if (options.descendants) {
    for (const node of tree) if (node.ancestors.includes(options.category)) included.add(node.id)
  }
  return items.filter(item => (!options.category || included.has(item.categoryId ?? '')) &&
    (options.showDisabled || !item.disabled) && (!options.inStock || isPositive(item.stock)) &&
    (typeof options.query === "string" ? matches(item, options.query) :
      matchesTerms(options.query, [...materialColumns.map(({ field }) => item[field]), item.barcode])))
}

export function toggleMaterial(ids: readonly string[], item: Material) {
  if (ids.includes(item.id)) return ids.filter(id => id !== item.id)
  return item.disabled || !item.id.trim() ? [...ids] : [...ids, item.id]
}

export function resolveMaterials(ids: readonly string[], items: readonly Material[]) {
  const live = new Map<string, Material | undefined>()
  for (const item of items) live.set(item.id, live.has(item.id) ? undefined : item)
  const rows: Material[] = []
  for (const id of ids) {
    const item = live.get(id)
    if (!id.trim() || !item || item.disabled) return undefined
    rows.push(item)
    live.delete(id)
  }
  return rows
}
