import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { columnWidths } from '../../frontend/src/components/table/columnWidths.ts'
import { fieldRows } from '../../frontend/src/modules/master-data/fieldRows.ts'
import { matrix, selectPermissions } from '../../frontend/src/shared/ui-constitution/permissionMatrixModel.ts'
import { orderedRoles, rankBadge } from '../../frontend/src/modules/system/permission/roleDisplay.ts'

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
  assert.match(source('shared/ui-constitution/PermissionMatrixTable.vue'), /v-if="row.cells.length > 1"/)
  assert.match(source('modules/system/permission/PermissionMatrixPage.vue'), /g\.builtIn \|\| g\.name !== g\.code/)
  assert.equal(rankBadge({code:'OTHER', name:'傲世宗师'}),'')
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
  assert.match(preview, /\.preview-grid \{[^}]*overflow-x:auto/)
  assert.match(preview, /white-space:nowrap; min-width:/)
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
