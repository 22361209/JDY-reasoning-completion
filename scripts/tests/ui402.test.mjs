import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { columnWidths } from '../../frontend/src/components/table/columnWidths.ts'
import { fieldRows } from '../../frontend/src/modules/master-data/fieldRows.ts'
import { batchModes, matrix, selectPermissions, specialActionLabel } from '../../frontend/src/shared/ui-constitution/permissionMatrixModel.ts'
import { orderedRoles, rankBadge } from '../../frontend/src/modules/system/permission/roleDisplay.ts'
import { pushOverlay } from '../../frontend/src/modules/workspace/overlayStack.ts'

const source = path => readFileSync(new URL('../../frontend/src/' + path, import.meta.url), 'utf8')

test('five defaults stay together, even when the following fields are permission filtered', () => {
  for (const option of [{type:'checkbox'}, {segmented:true}]) {
    const flags = Array.from({length:5}, (_,i) => ({name:String(i), ...option}))
    assert.deepEqual(fieldRows([...flags, {name:'unit'}]), [flags, [{name:'unit'}]])
    assert.deepEqual(fieldRows(flags), [flags])
  }
  for (const file of ['MasterDataRecordPage.vue', 'MasterDataFormDialog.vue'])
    assert.match(source('modules/master-data/'+file), /fieldRows\(section.fields\)/)
  const weights = ['unitVolumeCbm','netWeight','grossWeight'].map(name => ({name}))
  assert.deepEqual(fieldRows([{name:'spec'}, ...weights]), [[{name:'spec'}], weights])
})

test('module selection respects the visible section, assignability and existing grants', () => {
  const all = ['read','create','audit','reverse','delete'].map(key => 'purchase.order.'+key)
  const special = 'purchase.price.view'
  const catalog = [...all,special].map(permissionCode => ({moduleName:'采购', permissionName:permissionCode, permissionCode}))
  const allowed = [...all.slice(0,4),special]
  assert.deepEqual(matrix(catalog, allowed)[0].rows.map(r=>r.standard), [true,false])
  const selected = selectPermissions(catalog,allowed,[special],'all',{module:'采购',standard:true})
  assert.deepEqual(new Set(selected), new Set(allowed))
  assert.deepEqual(new Set(selectPermissions(catalog,allowed,selected,'none',{module:'采购',standard:false})),new Set(all.slice(0,4)))
})

test('rank ordering and administrator identity survive role display changes', () => {
  const names = ['傲世宗师','超凡大师','璀璨钻石','流光翡翠','英勇黄铜','坚韧黑铁','QA391']
  const rows = names.map((name,i) => ({name,code:i ? name : 'ADMIN'}))
  assert.deepEqual(orderedRoles([...rows].reverse()).map(row=>row.name),names)
  assert.equal(rankBadge(rows[0]),'SSS')
  assert.equal(rankBadge({code:'ADMIN', name:'系统管理员'}),'SSS')
  assert.match(source('shared/ui-constitution/PermissionMatrixTable.vue'), /<div role="cell" class="row-actions">[\s\S]*row\.batchModes/)
  assert.match(source('shared/ui-constitution/PermissionMatrixTable.vue'), /cell\.actionLabel/)
  const page = source('modules/system/permission/PermissionMatrixPage.vue')
  assert.match(page, /g\.builtIn \|\| g\.name !== g\.code/)
  assert.doesNotMatch(page, /<small[^>]*>系统核心组不可删除或停用<\/small>/)
  assert.match(page, /:title="enabledTip"/)
  assert.match(page, /:title="deleteTip"/)
  assert.equal(rankBadge({code:'OTHER', name:'傲世宗师'}),'')
})

test('special pills remove duplicated phrases and hide meaningless batch controls', () => {
  assert.equal(specialActionLabel('扫码签收跨厂扫码签收', '跨厂扫码签收'), '扫码签收')
  assert.equal(specialActionLabel('查看库存查询', '库存查询'), '库存查询')
  assert.equal(specialActionLabel('库存查询库存查询', '库存查询'), '库存查询')
  assert.equal(specialActionLabel('维护维护用户组', '用户组'), '维护')
  assert.equal(specialActionLabel('查看焊接图解', '焊接图解'), '查看')
  assert.equal(specialActionLabel('维护焊接图解', '焊接图解'), '维护')
  assert.equal(specialActionLabel('发布焊接图解', '焊接图解'), '发布')
  assert.equal(specialActionLabel('查看现行焊接图解 SOP', '焊接图解 SOP'), '查看现行')
  assert.equal(specialActionLabel('维护产品目录及反哺号码', '产品目录'), '维护及反哺号码')
  assert.equal(specialActionLabel('维护车型与 OE 适配与车型字典', '车型与 OE 适配'), '维护与车型字典')
  assert.equal(specialActionLabel('操作日志查看', '操作日志'), '查看')
  assert.equal(specialActionLabel('在途差异处理与核损', '在途差异处理'), '在途差异处理与核损')

  const catalog = [
    { moduleName: '生产管理', permissionCode: 'production.welding_sop.view', permissionName: '查看现行焊接图解 SOP' },
    { moduleName: '生产管理', permissionCode: 'production.welding_sop.manage', permissionName: '编制焊接图解 SOP' },
    { moduleName: '生产管理', permissionCode: 'production.welding_sop.publish', permissionName: '发布焊接图解 SOP' },
    { moduleName: '库存管理', permissionCode: 'inventory.transfer.receive', permissionName: '在途调拨签收' },
    { moduleName: '库存管理', permissionCode: 'inventory.stock.view', permissionName: '库存查询' },
    { moduleName: '系统设置', permissionCode: 'system.role_permission.manage', permissionName: '角色权限维护' },
    { moduleName: '资金管理', permissionCode: 'finance.cash_transfer.audit', permissionName: '资金转账审核' }
  ]
  const assignable = catalog.map(p => p.permissionCode).filter(c => c !== 'system.role_permission.manage')
  const groups = Object.fromEntries(matrix(catalog, assignable).map(g => [g.name, g.rows]))
  assert.deepEqual(groups['生产管理'][0].cells.map(c => c.actionLabel), ['查看现行', '编制', '发布'])
  assert.deepEqual(batchModes(groups['生产管理']), ['all', 'read', 'none'])
  assert.deepEqual(batchModes(groups['库存管理']), ['all', 'none'])
  assert.deepEqual(batchModes([groups['库存管理'][0]]), [])
  assert.deepEqual(batchModes([groups['库存管理'][1]]), [])
  assert.equal(groups['系统设置'][0].label, '角色权限')
  assert.equal(groups['系统设置'][0].cells[0].actionLabel, '维护')
  assert.deepEqual(batchModes(groups['系统设置']), [])
  assert.deepEqual(batchModes(groups['资金管理']), [])
})

test('published welding editor uses the validated viewer and renders the process sections', () => {
  const path='modules/production/welding-sop-core/'
  assert.match(source(path+'WeldingSopEditor.vue'), /<WeldingSopViewer v-if="draft.status === 'PUBLISHED'"/)
  const viewer=source(path+'WeldingSopViewer.vue')
  for (const section of ['fixturePhotos','steps','inspectionItems','surfaceRequirements']) assert.ok(viewer.includes('in sop.'+section))
  assert.match(viewer,/!sop.steps.length/)
})

test('shipping and engineering share a single searchable selector with scoped reads', () => {
  for (const path of ['modules/inventory/plant-transfer-core/TransitDesk.vue','modules/quality/QualityWorkbench.vue'])
    assert.match(source(path), /<SingleMaterialPicker/)
  assert.match(source('shared/ui-constitution/SingleMaterialPicker.vue'), /controller.abort\(\)/)
  assert.match(source('modules/inventory/plant-transfer-core/transferApi.ts'), /options:.*read<Options>/)
})

test('plan identity columns precede workflow metadata and use business fields', () => {
  const table=source('components/ProductionPlanEntryTable.vue')
  const columns=table.slice(table.indexOf('const defaultPlanEntryColumns'))
  assert.match(columns,/key: "rowNo"[^\n]*\n\s*\{ key: "productCode", title: "物料编码"[^\n]*\n\s*\{ key: "productName"/)
  assert.doesNotMatch(table.slice(0,table.indexOf('<script setup')), /line\.productId/)
  const preview=source('modules/production/production-plan/ProductionPreviewPanel.vue')
  assert.match(preview, /<TableCore test-id="production-netting"[^>]*fill-last/)
  assert.match(preview, /key: "releaseQty", title: "凑模释放量", width: 344/)
  assert.match(source("styles/workspace.css"), /\.table-core-frame \.table-core-inner \{[^}]*overflow: auto/)
  assert.match(source("styles/base.css"), /th,\s*td \{[^}]*white-space: nowrap/)
})

test('a preferred fill column still allows complete headers beside the settings rail', () => {
  const columns = [{key:'name',width:150},{key:'warehouse',width:144},{key:'qty',width:112}]
  const wide=columnWidths(columns,600,'name',true)
  assert.deepEqual([...wide.widths.values()],[344,144,112])
  const narrow=columnWidths(columns,350,'name',true)
  assert.deepEqual([...narrow.widths.values()],[150,200,112])
  assert.equal(narrow.filler,0)
  assert.equal(columnWidths(columns,350,'name',false).widths.get('warehouse'),144)
  assert.equal(columnWidths(columns,350,'name',true,{key:'warehouse',width:134}).widths.get('warehouse'),134)
})

test('overlayStack yields Escape to an open popover inside the top modal', () => {
  const prevWin = globalThis.window
  const prevDoc = globalThis.document
  const prevInput = globalThis.HTMLInputElement
  let listener
  let popoverOpen = true
  let closed = 0
  globalThis.HTMLInputElement = class {}
  globalThis.window = {
    addEventListener(type, fn) { if (type === 'keydown') listener = fn },
    removeEventListener(type, fn) { if (type === 'keydown' && listener === fn) listener = undefined }
  }
  globalThis.document = { querySelector: () => null }
  const modal = { classList: { contains: () => false }, contains: () => false, querySelector: sel => sel === ':popover-open:not([role="status"])' && popoverOpen ? {} : null }
  const pop = pushOverlay(() => { closed++ }, modal)
  try {
    const fire = () => {
      let prevented = false, stopped = false
      listener({ key: 'Escape', defaultPrevented: false, isComposing: false, keyCode: 27, repeat: false, target: {},
        preventDefault() { prevented = true }, stopImmediatePropagation() { stopped = true } })
      return { prevented, stopped }
    }
    assert.deepEqual(fire(), { prevented: false, stopped: false })
    assert.equal(closed, 0)
    popoverOpen = false
    assert.deepEqual(fire(), { prevented: true, stopped: true })
    assert.equal(closed, 1)
  } finally {
    pop()
    if (prevWin === undefined) delete globalThis.window; else globalThis.window = prevWin
    if (prevDoc === undefined) delete globalThis.document; else globalThis.document = prevDoc
    if (prevInput === undefined) delete globalThis.HTMLInputElement; else globalThis.HTMLInputElement = prevInput
  }
})

test('single material picker guards IME Escape, resets on disable/unmount and keeps server candidates', () => {
  const picker = source('shared/ui-constitution/SingleMaterialPicker.vue')
  assert.match(picker, /@keydown\.esc\.capture="escape"/)
  assert.match(picker, /function escape\(event:KeyboardEvent\) \{\s*if \(event\.isComposing \|\| event\.keyCode === 229 \|\| event\.repeat\) return\s*reset\(\)/)
  assert.match(picker, /watch\(\(\) => props\.disabled,[\s\S]*?if \(d && editing\.value\) reset\(\)[\s\S]*?flush: "sync"/)
  assert.match(picker, /onBeforeUnmount\(\(\) => \{\s*if \(editing\.value\) emit\("searching", false\)/)
  assert.match(picker, /:maxlength="maxlength"/)
  assert.match(source('modules/inventory/plant-transfer-core/TransitDesk.vue'), /:disabled="busy \|\| blocked \|\| !visible \|\| !props\.active"/)
  assert.match(source('modules/quality/QualityWorkbench.vue'), /<SingleMaterialPicker[\s\S]*?:maxlength="100"/)
  const dual = source('shared/ui-constitution/DualTrackMaterialPicker.vue')
  assert.match(dual, /!x\.disabled && \(props\.single \|\| matches\(x, text\.value\)\)/)
  assert.match(dual, /:maxlength="maxlength"/)
})

test('terminal documents hide collaboration action, danger confirm keeps white text, and P2 details hold', () => {
  const page = source('components/StandardDocPage.vue')
  assert.match(page, /:audited="isReadOnlyDocument\(statusLabel\)"/)
  const bar = source('components/ActionBar.vue')
  assert.equal(bar.match(/co\?\.doc\.value\?\.draft && !audited/g)?.length, 2)
  assert.match(bar, /!props\.audited && co\?\.doc\.value\?\.draft/)
  assert.doesNotMatch(bar, /co\?\.doc\.value && !audited/)
  const matrixPage = source('modules/system/permission/PermissionMatrixPage.vue')
  assert.match(matrixPage, /\.group-dialog \[role=alert\] \{ color:#a12821; \}/)
  assert.doesNotMatch(matrixPage, /button\[data-kind=danger\]:enabled\s*\{[^}]*color:\s*#a12821/)
  assert.match(source('modules/production/product-in/ProductInForm.vue'), /<template #parentSummary>\s*<span v-if="document\.form\.parentLineNo">来源母件行 #\{\{ document\.form\.parentLineNo \}\}<\/span>/)
  assert.match(source('components/ProductionPlanEntryTable.vue'), /\.master-selector__menu em\)\s*\{[^}]*color: #526579;/)
})
