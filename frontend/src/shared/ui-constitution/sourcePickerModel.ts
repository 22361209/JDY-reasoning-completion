import { matchesTerms } from '../../components/ui/searchTerms.ts'
import { isPositive, sumDecimals } from './numberFormat.ts'

export interface SourceLine {
  type: string
  documentId: string
  lineId: string
  billNo: string
  lineNo?: string
  warehouse?: string
  pending?: string
  packed?: string
  material: string
  partyId: string
  partyName: string
  currency: string
  original: string
  pushed: string
  remaining: string
  due?: string
  urgent?: boolean
  version?: string
}
export type Guard = Partial<Pick<SourceLine, 'partyId' | 'currency'>>
export const sourceKey = (row: SourceLine) => JSON.stringify([row.type, row.documentId, row.lineId])

export function guardSource(rows: readonly SourceLine[], row: SourceLine, guard: Guard = {}) {
  if (![row.type, row.documentId, row.lineId, row.partyId, row.currency].every(x => x?.trim()))
    return '来源或往来单位、币别信息不全'
  if (!isPositive(row.remaining)) return '无可引余量'
  if ((guard.partyId != null && guard.partyId !== row.partyId) || rows.some(x => x.partyId !== row.partyId))
    return '请选择同一往来单位'
  if ((guard.currency != null && guard.currency !== row.currency) || rows.some(x => x.currency !== row.currency))
    return '请选择相同币别'
  return ''
}

export function toggleSource(rows: readonly SourceLine[], row: SourceLine, guard?: Guard) {
  const rest = rows.filter(x => sourceKey(x) !== sourceKey(row))
  if (rest.length !== rows.length) return { rows: rest, error: '' }
  const error = guardSource(rows, row, guard)
  return { rows: error ? rest : [...rows, { ...row }], error }
}

// Recheck the current authoritative projection before emitting. Never trust a stale basket.
export function validateBasket(rows: readonly SourceLine[], pool: readonly SourceLine[], guard?: Guard) {
  const live = new Map<string, SourceLine | null>()
  for (const row of pool) {
    const key = sourceKey(row)
    live.set(key, live.has(key) ? null : row)
  }
  const checked: SourceLine[] = []
  for (const snapshot of rows) {
    const key = sourceKey(snapshot)
    const row = live.get(key)
    if (!row || row.version !== snapshot.version || row.partyId !== snapshot.partyId ||
        row.currency !== snapshot.currency || row.remaining !== snapshot.remaining)
      return '来源已变更，请移除后重新选择'
    const error = guardSource(checked, row, guard)
    if (error) return error
    checked.push(row)
    live.delete(key)
  }
  return ''
}

export function summarize(rows: readonly SourceLine[]) {
  return {
    documents: new Set(rows.map(x => JSON.stringify([x.type, x.documentId]))).size,
    total: sumDecimals(rows.map(x => x.remaining))
  }
}

export function sourcePool(rows: readonly SourceLine[], type: string, query: string | readonly string[], onlyRemaining: boolean) {
  const terms = typeof query === "string" ? [query.trim()] : query
  return rows.filter(x => x.type === type && (!onlyRemaining || isPositive(x.remaining)) &&
    matchesTerms(terms, [x.billNo, x.material, x.partyName]))
}
