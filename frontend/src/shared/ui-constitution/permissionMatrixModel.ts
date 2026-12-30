import { PERMISSIONS } from "../../shared/standards/permissions/permissionCatalog.generated.ts"
export interface Permission {
  moduleName: string
  permissionCode: string
  permissionName: string
  objectName?: string
}
export const columns = ['读取', '录单', '审核', '反审红冲', '删除'] as const
type Column = typeof columns[number]
const actions = new Map<string, Column>([
  ['read', '读取'], ['view', '读取'], ['create', '录单'], ['write', '录单'], ['update', '录单'],
  ['audit', '审核'], ['reverse', '反审红冲'], ['redReverse', '反审红冲'], ['red_reverse', '反审红冲'], ['delete', '删除']
])
export type Mode = 'all' | 'read' | 'none' | 'toggle'
export type BatchMode = Exclude<Mode, 'toggle'>
export interface Scope { standard?: boolean; module?: string; object?: string; code?: string }

export function specialActionLabel(permissionName: string, rowLabel: string) {
  let name = permissionName.trim()
  const label = rowLabel.trim()
  if (!name) return ''
  const dupVerb = name.match(/^([\u4e00-\u9fa5]{2,6})(.*\1)$/)
  if (dupVerb) name = dupVerb[1]
  else {
    const dupLead = name.match(/^([\u4e00-\u9fa5]{2,4})\1(.+)$/)
    if (dupLead) name = dupLead[1] + dupLead[2]
    else {
      const dupQuery = name.match(/^(?:查看|读取)(.+查询)$/)
      if (dupQuery) name = dupQuery[1]
    }
  }
  if (!label || name === label) return name
  if (name.endsWith(label)) {
    const prefix = name.slice(0, name.length - label.length).replace(/[\s·-]+$/, '')
    if (prefix) return prefix
  }
  if (name.startsWith(label)) {
    const suffix = name.slice(label.length).replace(/^[\s·-]+/, '')
    if (suffix && !/^[与及和并、的]/.test(suffix)) return suffix
  }
  const index = name.indexOf(label)
  if (index > 0 && index + label.length < name.length) {
    const combined = (name.slice(0, index).trim() + name.slice(index + label.length).trim()).replace(/\s+/g, ' ').trim()
    if (combined && !/^[与及和并、的]/.test(combined)) return combined
  }
  return name
}

export function batchModes(rows: readonly { cells: readonly { permissionCode: string; editable: boolean; column?: Column }[] }[]): readonly BatchMode[] {
  const editableCodes = new Set<string>()
  let hasReadWriteRow = false
  for (const row of rows) {
    const rowRead = new Set<string>()
    const rowWrite = new Set<string>()
    for (const cell of row.cells) {
      if (!cell.editable) continue
      editableCodes.add(cell.permissionCode)
      if (cell.column === '读取') rowRead.add(cell.permissionCode)
      else rowWrite.add(cell.permissionCode)
    }
    if (rowRead.size > 0 && rowWrite.size > 0) hasReadWriteRow = true
  }
  if (editableCodes.size <= 1) return []
  return hasReadWriteRow ? ['all', 'read', 'none'] : ['all', 'none']
}

const permissionObjects = new Map([
  ["document.date", "单据日期"],
  ["master.product", "物料资料"],
  ["inventory.transfer", "跨厂扫码签收"], ["inventory.transfer.variance", "在途差异处理"],
  ["sales.shipment_photo", "出货货照"],
  ["sales.export_doc", "外贸单证"],
  ["sales.kit", "控制臂套装"],
  ["production.routing", "工艺路线"],
  ["production.welding_sop", "焊接图解 SOP"],
  ["production.relayKanban", "齐套接力看板"],
  ["system.businessParams", "账套业务参数"],
  ["sales.catalog", "产品目录"], ["sales.catalogPrice", "标准目录价"],
  ["sales.inquiry", "询价处理"], ["sales.prospect", "潜在客户"]
])

export function matrix(catalog: readonly Permission[], assignable: readonly string[]) {
  const allowed = new Set(assignable)
  const seen = new Set<string>()
  const duplicates = new Set<string>()
  for (const { permissionCode: code } of catalog) {
    if (seen.has(code)) duplicates.add(code)
    seen.add(code)
  }
  type Cell = Permission & { editable: boolean; column: Column | undefined; actionLabel: string }
  type Row = { object: string; label: string; cells: Cell[] }
  const modules = new Map<string, Map<string, Row>>()
  for (const item of catalog) {
    const { moduleName, permissionCode: code, permissionName } = item
    const split = code.lastIndexOf('.')
    const object = split > 0 ? code.slice(0, split) : code
    const column = split > 0 ? actions.get(code.slice(split + 1)) : undefined
    const rows = modules.get(moduleName) ?? new Map<string, Row>()
    modules.set(moduleName, rows)
    const label = item.objectName || permissionObjects.get(object) || permissionName
      .replace(/^(读取|查看|录单|新增|审核|反审核|红冲|删除|修改|维护|管理|编制|发布)\s*/, '')
      .replace(/[\s·-]*(读取|查看|录单|新增|审核|反审核|红冲|删除|修改|维护|设置|强制解锁)$/, '') || permissionName
    const row = rows.get(object) ?? { object, label, cells: [] }
    const editable = !!code.trim() && !duplicates.has(code) && allowed.has(code)
    const actionLabel = specialActionLabel(permissionName, row.label)
    row.cells.push({ ...item, editable, column, actionLabel })
    // Both columns operate the same catalog grant. Set-based selection keeps one code.
    if (code === PERMISSIONS.MASTER_PRODUCT_AUDIT) row.cells.push({ ...item, editable, column: "反审红冲", actionLabel })
    rows.set(object, row)
  }
  return Array.from(modules, ([name, rows]) => ({
    name,
    rows: Array.from(rows.values(), row => {
      // Partial, extra or repeated actions need visible labels, even in a familiar column.
      const standard = row.cells.length === columns.length &&
        columns.every(column => row.cells.some(cell => cell.column === column))
      const fields = standard ? columns.map(column => row.cells.filter(cell => cell.column === column)) : [row.cells]
      return { ...row, standard, fields }
    })
  }))
}

// Only mutate the intersection of catalog, server-supplied grant scope and UI scope.
// Keep non-editable existing grants intact. Never infer or add a missing read permission.
export function selectPermissions(catalog: readonly Permission[], assignable: readonly string[],
  selected: readonly string[], mode: Mode, scope: Scope = {}) {
  const result = new Set(selected)
  if (mode === 'toggle' && !scope.code) return [...result]
  for (const group of matrix(catalog, assignable)) {
    if (scope.module !== undefined && scope.module !== group.name) continue
    for (const row of group.rows) {
      if (scope.standard !== undefined && scope.standard !== row.standard) continue
      if (scope.object !== undefined && scope.object !== row.object) continue
      for (const cell of row.cells) {
        const code = cell.permissionCode
        if (!cell.editable || (scope.code !== undefined && scope.code !== code)) continue
        const add = mode === 'all' || (mode === 'read' && cell.column === '读取') ||
          (mode === 'toggle' && !selected.includes(code))
        if (add) result.add(code)
        else result.delete(code)
      }
    }
  }
  return [...result]
}
