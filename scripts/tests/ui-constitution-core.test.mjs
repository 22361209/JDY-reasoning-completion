import { maySetOverrides, serializeCreateOverrides } from "../../frontend/src/modules/master-data/product/overrides.ts";
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire, stripTypeScriptTypes } from 'node:module'
import { runInNewContext } from 'node:vm'
import { readdirSync, readFileSync } from 'node:fs'
import { checkConstitution } from '../ui-constitution-check.mjs'
import { formatNumber, isPositive, sumDecimals } from '../../frontend/src/shared/ui-constitution/numberFormat.ts'
import { sourcePool, toggleSource, validateBasket, summarize, sourceKey } from '../../frontend/src/shared/ui-constitution/sourcePickerModel.ts'
import * as pickerModel from '../../frontend/src/shared/ui-constitution/materialPickerModel.ts'
import { compareCategoryCode } from '../../frontend/src/modules/master-data/product/categoryTree.ts'
import { columns, matrix, selectPermissions } from '../../frontend/src/shared/ui-constitution/permissionMatrixModel.ts'

const { matches, categoryTree, filterMaterials, lookupKey, toggleMaterial, resolveMaterials } = pickerModel

test('display preserves exact units, monetary floors and rates without implicit scaling', () => {
  assert.equal(formatNumber('120.0000'), '120')
  assert.equal(formatNumber('23.000000', 'unitPrice'), '23.00')
  assert.equal(formatNumber('23.15000001', 'amount'), '23.15000001')
  assert.equal(formatNumber('0.2100', 'taxRate'), '0.21')
  assert.equal(formatNumber('-.0200', 'lossRate'), '-0.02')
  assert.equal(formatNumber('-0.0000', 'amount'), '0.00')
  assert.equal(formatNumber('+00012345.6000', 'amount'), '12,345.60')
  assert.equal(formatNumber('1,200,345.00'), '1,200,345')
  assert.equal(formatNumber(-12345678901234567890000n), '-12,345,678,901,234,567,890,000')
  for (const value of [undefined, null, '', '  ']) assert.equal(formatNumber(value, 'amount'), '')
  for (const value of ['1.2.3', '1,23', '1e10', '--1', 'NaN']) {
    assert.equal(formatNumber(value), value)
    assert.equal(isPositive(value), false)
  }
})
test('long decimals, signs, carries and mixed precision sums', () => {
  const tiny = '0.' + '0'.repeat(10000) + '1'
  assert.equal(formatNumber(tiny + '0'.repeat(20000)), tiny)
  assert.equal(sumDecimals([tiny, '1.00', '-1']), tiny)
  assert.equal(sumDecimals(['9,007,199,254,740,993.999', '.001', '-.20']), '9007199254740993.8')
  assert.equal(sumDecimals([]), '0')
  assert.throws(() => sumDecimals(['1.2', '']), TypeError)
})

const pool = Array.from({length: 44}, (_, i) => ({
  type: 'order', documentId: String(i >> 1), lineId: String(i % 2), billNo: '单' + (i >> 1),
  material: '料' + i, partyName: '甲', partyId: 'p', currency: 'CNY', version: 'v1',
  remaining: '0.100', original: '1', pushed: '0.9'
}))
test('source basket survives pagination, search, changing types, same line numbers and deselection', () => {
  const first = sourcePool(pool, 'order', '', true).slice(0, 20)
  const second = sourcePool(pool, 'order', '', true).slice(20, 40)
  const another = { ...first[0], type: 'plan' }
  const selected = [first[0], first[1], second[0], another].reduce((rows, x) => toggleSource(rows, x).rows, [])
  assert.equal(new Set(selected.map(sourceKey)).size, 4)
  assert.equal(sourcePool(pool, 'order', '料42', true).length, 1)
  assert.deepEqual(summarize(selected), { documents: 3, total: '0.4' })
  assert.deepEqual(toggleSource(selected, first[1]).rows, [first[0], second[0], another])
  assert.equal(validateBasket(selected, [...pool, another]), '')
  assert.equal(selected.length, 4)
})
test('source rejects unavailable, mixed party/currency and stale or duplicate data', () => {
  for (const patch of [{ partyId: '' }, { partyId: 'q' }, { currency: 'USD' }, { remaining: '0' },
    { remaining: '-1' }, { remaining: 'NaN' }, { lineId: '' }]) {
    const outcome = toggleSource([pool[0]], { ...pool[1], ...patch })
    assert.ok(outcome.error)
    assert.deepEqual(outcome.rows, [pool[0]])
  }
  assert.ok(toggleSource([], pool[0], { currency: 'USD' }).error)
  assert.ok(validateBasket([pool[0]], pool, { partyId: 'q' }))
  for (const changed of [[], [pool[0], pool[0]], [{ ...pool[0], version: 'v2' }], [{ ...pool[0], remaining: '0' }]])
    assert.ok(validateBasket([pool[0]], changed))
  assert.equal(sourcePool([{ ...pool[0], remaining: '0' }], 'order', '', false).length, 1)
})

const material = { id: 'a', categoryId: 'child', category: '配件', name: '管', code: 'KG', barcode: '0123', spec: 'M8', unit: '支', stock: '.01' }
const other = { ...material, id: 'b', categoryId: 'root', stock: '0' }
const blocked = { ...material, id: 'c', disabled: true }
test('five visible fields plus barcode lookup, keyboard navigation and empty results', () => {
  for (const term of ['kg', '管', '012', ' m8 ', '支', '配件']) {
    assert.ok(matches(material, term))
    assert.deepEqual(filterMaterials([material], [], { query: term }), [material])
  }
  assert.equal(matches(material, 'child'), false)
  assert.equal(matches(material, 'missing'), false)
  assert.equal(lookupKey('Enter', 0, 0), undefined)
  assert.equal(lookupKey('Enter', 0, 1), 'choose')
  assert.equal(lookupKey('ArrowUp', 0, 2), 0)
  assert.equal(lookupKey('ArrowDown', 0, 2), 1)
  assert.equal(lookupKey('ArrowDown', 1, 2), 1)
  assert.equal(lookupKey('Escape', 0, 0), 'close')
  assert.equal(lookupKey('F7', 0, 0), 'more')
})
test('category, availability and drawer selection use stable identities', () => {
  const tree = categoryTree([{ id: 'child', parentId: 'root' }, { id: 'root' }])
  assert.deepEqual(tree.map(x => x.id), ['root', 'child'])
  const items = [material, other, blocked]
  const filter = { category: 'root', descendants: true, query: '', inStock: true, showDisabled: false }
  assert.deepEqual(filterMaterials(items, tree, filter), [material])
  assert.deepEqual(filterMaterials(items, tree, { ...filter, descendants: false, inStock: false }), [other])
  assert.deepEqual(filterMaterials(items, tree, { ...filter, showDisabled: true }), [material, blocked])
  const ids = items.reduce(toggleMaterial, [])
  assert.deepEqual(ids, ['a', 'b'])
  assert.deepEqual(resolveMaterials(ids, [other, material]), [material, other])
  assert.deepEqual(toggleMaterial(ids, material), ['b'])
  assert.equal(resolveMaterials(ids, [other]), undefined)
  assert.equal(resolveMaterials(ids, [...items, material]), undefined)
  assert.equal(resolveMaterials(ids, [{ ...material, disabled: true }, other]), undefined)
})

const catalog = ['order.read','order.create','order.audit','order.reverse','order.redReverse','order.delete','stock.view','stock.special','other.read']
  .map((permissionCode, i) => ({ permissionCode, moduleName: i < 8 ? '甲' : '乙', permissionName: '功能' + i }))
const allowed = catalog.map(p => p.permissionCode).filter(code => code !== 'order.audit')
test('matrix preserves multiple actions in one column and scopes bulk changes', () => {
  const groups = matrix(catalog, allowed)
  assert.deepEqual(groups.map(g => g.rows.length), [2, 1])
  assert.equal(groups[0].rows[0].standard, false)
  assert.deepEqual(groups[0].rows[0].cells.map(x => x.column), ['读取','录单','审核','反审红冲','反审红冲','删除'])
  assert.deepEqual(selectPermissions(catalog, allowed, [], 'all'), allowed)
  assert.deepEqual(selectPermissions(catalog, allowed, allowed, 'read'), ['order.read','stock.view','other.read'])
  assert.deepEqual(selectPermissions(catalog, allowed, allowed, 'none', { module: '甲' }), ['other.read'])
  assert.deepEqual(selectPermissions(catalog, allowed, allowed, 'none', { module: '甲', object: 'order' }),
    ['stock.view','stock.special','other.read'])
})
test('五个标准动作各占一列，缺项、额外动作、重复码和非标准对象改为独立卡', () => {
  assert.deepEqual(columns, ['读取','录单','审核','反审红冲','删除'])
  const base=['sales.order.audit','sales.order.delete','sales.order.create','sales.order.read','sales.order.reverse']
  const row=codes=>matrix(codes.map(permissionCode=>({moduleName:'销售',permissionCode,permissionName:permissionCode})),codes)[0].rows[0]
  assert.equal(row(base).standard,true)
  assert.deepEqual(row(base).fields.map(field=>field.map(x=>x.column)),columns.map(c=>[c]))
  for (const codes of [base.slice(1),[...base,'sales.order.export'],[...base,base[0]],['finance.cash_transfer.audit'],
    ['sales.kit.view','sales.kit.manage','sales.kit.pack'],['quality.drawing.view','quality.drawing.manage']]) {
    assert.equal(row(codes).standard,false)
    assert.deepEqual(row(codes).fields.map(field=>field.map(x=>x.permissionName)),[codes])
  }
})

test('专项卡只读批选仅保留 read 和 view，行与模块不互相覆盖', () => {
  const codes=['sales.shipment_photo.view','sales.shipment_photo.capture','sales.shipment_photo.review',
    'sales.shipment_photo.export','sales.export_doc.manage','sales.export_doc.export','production.welding_sop.view',
    'production.welding_sop.manage','production.welding_sop.publish','sales.catalog.read']
  const items=codes.map(permissionCode=>({moduleName:permissionCode.split('.')[0],permissionCode,permissionName:permissionCode}))
  assert.ok(matrix(items,codes).every(group=>group.rows.every(row=>!row.standard)))
  assert.deepEqual(selectPermissions(items,codes,codes,'read'),[codes[0],codes[6],codes[9]])
  assert.deepEqual(selectPermissions(items,codes,codes,'read',{module:'sales',object:'sales.shipment_photo'}),[codes[0],...codes.slice(4)])
  assert.deepEqual(selectPermissions(items,codes,codes,'read',{module:'sales'}),[codes[0],...codes.slice(6)])
  assert.deepEqual(selectPermissions(items,[],[],'all'),[])
})

test('no grants outside the allowlist or catalog, ambiguous codes locked, no implicit read escalation', () => {
  for (const code of ['order.audit','invented','__proto__']) {
    assert.deepEqual(selectPermissions(catalog, [...allowed, 'invented'], [], 'toggle', { code }), [])
  }
  assert.deepEqual(selectPermissions(catalog, [], [], 'all'), [])
  assert.deepEqual(selectPermissions(catalog, allowed, ['order.audit'], 'none'), ['order.audit'])
  assert.deepEqual(selectPermissions(catalog, allowed, [], 'toggle', { code: 'order.create' }), ['order.create'])
  assert.deepEqual(selectPermissions([...catalog, catalog[0]], allowed, [], 'toggle', { code: 'order.read' }), [])
})
test('incremental static guard catches regressions and honors multiline changes', () => {
  const fixture = '<table>\n<AppButton variant="primary">\n导出</AppButton>\n<button class="primary-action">打印</button>\n' +
    '.gear-anchor {position: absolute;}\nwindow.crypto.randomUUID(); crypto.subtle; navigator.locks.request();'
  const rules = checkConstitution('Page.vue', fixture).map(x => x.rule)
  assert.deepEqual(rules, ['native-table','primary-output','primary-output','floating-gear',
    'secure-context-api','secure-context-api','secure-context-api','raw-button-tag','legacy-button-class'])
  assert.deepEqual(checkConstitution('Page.vue', fixture, [3]).map(x => x.rule), ['primary-output'])
  assert.deepEqual(checkConstitution('frontend/src/components/table/TableCore.vue', '<table>'), [])
  assert.equal(checkConstitution('other/components/table/TableCore.vue', '<table>')[0].rule, 'native-table')
  assert.deepEqual(checkConstitution('Page.vue', '<!-- <table> --><TableCore/><AppButton variant="primary">查询</AppButton>'), [])
  assert.equal(checkConstitution('Page.vue', '<button style="position:fixed">⚙</button>')[0].rule, 'floating-gear')
})
test('all isolated components comply with the static guard', () => {
  const dir = new URL('../../frontend/src/shared/ui-constitution/', import.meta.url)
  for (const name of readdirSync(dir)) {
    assert.deepEqual(checkConstitution('shared/ui-constitution/'+name, readFileSync(new URL(name, dir), 'utf8')), [])
  }
})
test('static guard handles optional calls, comments, adjacent and self-closing buttons', () => {
  assert.deepEqual(checkConstitution('util.ts', '// crypto.randomUUID()\n/* navigator.locks */'), [])
  assert.equal(checkConstitution('util.ts', 'crypto?.randomUUID?.(); navigator["locks"]; crypto["subtle"]').length, 3)
  assert.deepEqual(checkConstitution('Page.vue', '<AppButton variant="primary"/><AppButton>打印</AppButton>'), [])
  assert.equal(checkConstitution('Page.vue', '<AppButton variant="primary" aria-label="导出"/>').length, 1)
})
test('template save is distinct from printing', () => {
  assert.deepEqual(checkConstitution('App.vue', '<AppButton variant="primary" data-testid="print-template-save">保存草稿</AppButton>'), [])
})

// Run the picker's actual setup and cell input handler without a DOM or installed frontend packages.
function pendingCreation() {
  const file = new URL('../../frontend/src/shared/ui-constitution/DualTrackMaterialPicker.vue', import.meta.url)
  const source = readFileSync(file, 'utf8')
  const setup = source.slice(source.indexOf('const props ='), source.indexOf('</script>'))
  assert.match(source, /<input ref="input"[^]*?@input="onInput"/)
  const props = { modelValue: 'OLD', canCreate: true, items: [material] }
  const events = []
  let accept, unmount, updateModel
  const context = {
    defineProps: () => props,
    defineEmits: () => (event, argument) => {
      if (event === 'create') accept = argument
      else events.push([event, argument])
    },
    useId: () => 'picker', ref: value => ({ value }), computed: get => ({ get value() { return get() } }),
    watch: (get, callback, options) => {
      if (typeof get === 'function' && get() === props.modelValue) {
        assert.equal(options?.flush, 'sync')
        updateModel = callback
      }
    },
    onBeforeUnmount: callback => { unmount = callback },
    nextTick: queueMicrotask, resolveMaterials,
    window: { addEventListener() {}, removeEventListener() {} }
  }
  const api = runInNewContext(stripTypeScriptTypes(setup + '\n;({ create, pick, text, onInput })'), context)
  api.create()
  return {
    api, events, accept, unmount,
    reset(value) { props.modelValue = value; updateModel(value) }
  }
}

test('late create cannot replace new typing, host reset, another selection or an unmounted cell', async t => {
  for (const [name, act, expected] of [
    ['typing', x => x.api.onInput({ target: { value: 'NEW' } }), 'NEW'],
    ['reset', x => x.reset(''), ''],
    ['selection', x => x.api.pick(material), material.code],
    ['unmount', x => x.unmount(), 'OLD']
  ]) await t.test(name, async () => {
    const picker = pendingCreation()
    act(picker)
    if (name === 'selection') await Promise.resolve() // allow the genuine selection's focus event
    const before = picker.events.slice()
    picker.accept({ ...other, code: 'LATE' })
    await Promise.resolve()
    assert.equal(picker.api.text.value, expected)
    assert.deepEqual(picker.events, before)
  })
})

test('a current create callback selects and requests focus only once', async () => {
  const picker = pendingCreation()
  picker.accept(material)
  picker.accept({ ...other, code: 'LATE' })
  await Promise.resolve()
  assert.equal(picker.api.text.value, material.code)
  assert.deepEqual(picker.events.map(([event]) => event), ['update:modelValue', 'choose', 'focusQuantity'])
})

import { createHash } from 'node:crypto'
import { normalizeActions } from '../../frontend/src/components/actions/actionRegistry.ts'

// Legacy native tables awaiting migration, print paper layouts and guarded HTTP fallbacks.
// Each entry pins the actual source line per occurrence. No whole-file or directory bypass.
const legacySites = new Map([
  ['modules/entry/EntryTools.vue', ['native-table:5ffbc78e91da5be9']],
  ['modules/print/PrintMillimeterRenderer.vue', ['native-table:db469e194e79abfb']],
  ['modules/print/PrintRenderer.vue', ['native-table:73cdbfefadebaaad']],
  ['modules/production/ProductionConflict.vue', ['native-table:be1fb329f5829b8f']],
  ['modules/production/production-plan/ProductionPreviewPanel.vue', ['native-table:92ad031534baf526']],
  ['modules/purchase/PurchaseConflict.vue', ['native-table:be1fb329f5829b8f']],
  ['modules/purchase/purchase-plan/PurchasePlanForm.vue', ['native-table:92ad031534baf526']],
  ['modules/workspace/ReviewDrawer.vue', ['native-table:92ad031534baf526']],
  ['services/productionRetry.ts', ['secure-context-api:1889315565548a07']],
])

test('all frontend sources reject new constitution violations, including in legacy files', () => {
  const root = new URL('../../frontend/src/', import.meta.url)
  const regressions = []
  for (const file of readdirSync(root, { recursive: true })) {
    if (!/\.(?:vue|css|[cm]?[jt]sx?|scss|less|html)$/i.test(file)) continue
    const source = readFileSync(new URL(file, root), 'utf8')
    const budget = [...(legacySites.get(file) ?? [])]
    const lines = source.split('\n')
    for (const hit of checkConstitution(file, source)) {
      const hash = createHash('sha256').update(lines[hit.line - 1].trim()).digest('hex').slice(0, 16)
      const index = budget.indexOf(hit.rule + ':' + hash)
      if (index < 0) regressions.push(hit)
      else budget.splice(index, 1)
    }
  }
  assert.deepEqual(regressions, [])
})

test('semantic variants take precedence over page overrides even when disabled', () => {
  const keys = ['save','query','confirm','submit','create','sourceSelect','print','export','audit','reverse','refresh','close']
  const actions = normalizeActions(keys.map((key, order) => ({ key, order, enabled:false, variant:'primary' })))
  assert.deepEqual(actions.map(a => a.variant), [
    'primary','primary','primary','primary','create','source','default','default','default','default','default','default'
  ])
  assert.ok(actions.every(a => !a.enabled))
})

test('solid action labels have at least 4.5:1 contrast', () => {
  const css = readFileSync(new URL('../../frontend/src/shared/ui-constitution/constitution.css', import.meta.url), 'utf8')
  function luminance(name) {
    const hex = css.match(new RegExp('--uc-' + name + ': #([a-f0-9]{6});', 'i'))[1]
    return hex.match(/../g).reduce((sum, pair, i) => {
      const c = parseInt(pair,16) / 255
      return sum + [0.2126,0.7152,0.0722][i] * (c <= .04045 ? c/12.92 : ((c+.055)/1.055)**2.4)
    },0)
  }
  assert.ok(css.includes('--uc-create: var(--uc-primary);'))
  assert.ok(css.includes('--uc-create-text: #fff;'))
  assert.ok(1.05/(luminance('primary')+.05) >= 4.5)
})

import { multiplyMoney, sumExact } from '../../frontend/src/app/tradeMath.ts'
import { isOpeningStockLine, openingDecimal, saveOpeningStockRows } from '../../frontend/src/services/openingStockApi.ts'

const frontendRoot = new URL('../../frontend/src/', import.meta.url)
const sourceText = path => readFileSync(new URL(path, frontendRoot), 'utf8')

test('row controls work in operation grids, legends and TableCore cells', () => {
  const css = sourceText('styles/base.css')
  assert.match(sourceText('components/EntryRowActions.vue'), /class="[^"]*entry-row-no entry-row-actions"/)
  for (const [file, host] of [
    ['costing/CostCardEditor', /<div [^>]*class="op">\s*<EntryRowActions/],
    ['partner-price/PartnerPricePage', /<legend>初始价格\s*<EntryRowActions/],
    ['fitment/FitmentEditor', /<TableCore[^]*?#cell[^]*?<EntryRowActions v-if="column.key==='sequence'"/]
  ]) assert.match(sourceText('modules/master-data/' + file + '.vue'), host)
  assert.match(css, /^\.entry-row-no__quick-actions\s*\{[^}]*opacity: 1;[^}]*pointer-events: auto;/m)
  assert.match(css, /^tr \.entry-row-no__quick-actions\s*\{[^}]*opacity: 0;[^}]*pointer-events: none;/m)
  // Only the focused row may reveal actions on touch, even if a previous hover sticks.
  const controls = css.split('tr .entry-row-no__quick-actions {')[1].split('.entry-cell-text,')[0]
  const [desktop, touch] = controls.split('@media (hover: hover) and (pointer: fine) {')[1]
    .split('@media (hover: none), (pointer: coarse) {')
  assert.match(desktop, /^\s*tr:hover \.entry-row-no:has\(button:enabled\),\s*tr \.entry-row-no:focus-within:has\(button:enabled\) \{/)
  assert.match(touch, /^\s*tr:focus-within \.entry-row-no:has\(button:enabled\) \{/)
  assert.doesNotMatch(touch, /:hover/)
  for (const rule of [desktop, touch]) {
    assert.match(rule, /\.entry-row-no__value \{ visibility: hidden; \}/)
    assert.match(rule, /\.entry-row-no__quick-actions \{ opacity: 1; pointer-events: auto; \}/)
  }
  assert.equal(css.match(/\.entry-row-no__value\s*\{[^}]*visibility:\s*hidden/g)?.length, 2)
  assert.match(sourceText('components/table/TableCore.vue'), /<tr\s+[^>]*:tabindex="kind === 'entry' \? -1 : undefined"/)
  assert.match(sourceText('components/EntryRowActions.vue'), /entry-row-actions" tabindex="-1"/)
  assert.match(css, /button\[data-action="add"\]::after \{\s*width: 2px;\s*height: 8px;/)
})

test('every entry row control explicitly identifies add and remove, without copy', () => {
  const found = new Set()
  for (const file of readdirSync(frontendRoot, { recursive: true })) {
    if (!file.endsWith('.vue')) continue
    const source = sourceText(file).replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>|<!--[\s\S]*?-->/g, '')
    const controls = [...source.matchAll(/<([\w-]+)\b[^>]*class\s*=\s*["'][^"']*entry-row-no__quick-actions[^"']*["'][^>]*>([\s\S]*?)<\/\1>/g)]
    // Fail closed if a new wrapper or binding escapes the scan.
    assert.equal(controls.length, source.match(/\bentry-row-no__quick-actions\b/g)?.length ?? 0, file)
    for (const [, , body] of controls) {
      found.add(file)
      const actions = []
      for (const [, attrs, label] of body.matchAll(/<button\b([\s\S]*?)>([^<]*)<\/button>/g)) {
        const key = label.trim() === '+' ? 'add' : 'remove'
        assert.match(label.trim(), /^[+−-]$/, file)
        assert.ok(attrs.includes('data-action="' + key + '"'), file + ' needs ' + key)
        actions.push(key)
      }
      assert.deepEqual(actions.sort(), ['add', 'remove'], file)
    }
  }
  assert.deepEqual([...found], ['components/EntryRowActions.vue'])
  for (const name of ['EntryTable', 'BomEntryTable', 'ProductionPlanEntryTable']) {
    const template = sourceText('components/' + name + '.vue')
    assert.match(template, /<EntryRowActions [^]*?column.key === 'rowNo'[^]*?:add-disabled="!isDraft"[^]*?:remove-disabled="!isDraft[^]*?@add="insertLineAfter\([^)]+\)" @remove=/)
    assert.equal((template.match(/<EntryRowActions\b/g) ?? []).length,1)
  }
})

const stock = sourceText('modules/inventory/opening-stock/OpeningStockPage.vue')
function stockFunction(start, end, scope) {
  const code = stock.slice(stock.indexOf(start), stock.indexOf(end, stock.indexOf(start)))
  return Function(...Object.keys(scope), stripTypeScriptTypes(code) + '\nreturn ' + start.split(' ').at(-1))(...Object.values(scope))
}
const updateAmount = stockFunction('function updateAmount', 'async function saveRows', { openingDecimal, multiplyMoney })
const totalsFor = stockFunction('function openingTotals', 'const totals =', {
  isOpeningStockLine, sumExact, formatQty: value => formatNumber(value), formatAmount: value => formatNumber(value, 'amount')
})

test('opening amounts round the exact product HALF_UP and preserve missing costs', () => {
  const row = { qty: '1' }
  for (const [cost, expected] of [['1.005', '1.01'], ['1.00499999', '1.00'], ['.005', '0.01'],
    ['1e-6', '0.00'], ['9007199254740993.005', '9007199254740993.01'], ['0', '0.00'], ['', '']]) {
    updateAmount(row, 'unitCost', cost)
    assert.equal(row.amount, expected)
  }
  updateAmount(row, 'unitCost', '2.01')
  updateAmount(row, 'qty', '0.5')
  assert.equal(row.amount, '1.01')
  updateAmount(row, 'qty', '0')
  assert.equal(row.amount, '')
  assert.equal(row.unitCost, '')
  assert.doesNotMatch(stock, /v-model="row\.(qty|unitCost)"|\.toFixed\(/)
})

test('opening totals group confirmed units and the API never silently discards incomplete lines', async t => {
  const row = { productCode: 'A', warehouseCode: 'W', qty: '1', unit: '件' }
  const input = [{ ...row }, { ...row, warehouseCode: 'W2' }, { ...row, productCode: 'B', unit: 'kg', qty: '2.5' },
    { ...row, productCode: '' }, { ...row, warehouseCode: ' ' }, { ...row, warehouseCode: '' }]
  for (const line of input) updateAmount(line, 'unitCost', '1.005')
  assert.deepEqual(totalsFor(input), [
    { unit: '件', qty: '2', amount: '2.02' }, { unit: 'kg', qty: '2.5', amount: '2.51' }
  ])
  assert.deepEqual(totalsFor([{ ...row, unit: '' }]), [])
  assert.equal(totalsFor([row])[0].amount, '—')
  let payload
  t.mock.method(globalThis, 'fetch', async (_, options) => {
    payload = JSON.parse(options.body)
    return { ok: true, status: 200, json: async () => ({ rows: [] }) }
  })
  assert.equal((await saveOpeningStockRows(input, 'book')).ok, true)
  assert.deepEqual(payload.lines.map(line => [line.productCode, line.warehouseCode, line.qty, line.unitCost]), [
    ['A', 'W', '1', '1.005'], ['A', 'W2', '1', '1.005'], ['B', 'W', '2.5', '1.005'],
    ['', 'W', '1', '1.005'], ['A', ' ', '1', '1.005'], ['A', '', '1', '1.005']
  ])
  assert.equal(payload.expectedAccountSetId, 'book')
  t.mock.method(globalThis, 'fetch', async (_url,init) => {
    assert.equal(init.headers['X-Account-Set-Id'], 'book')
    return new Response('无效响应', {status:409, headers:{'X-Account-Conflict':'true'}})
  })
  assert.equal((await saveOpeningStockRows(input, 'book')).accountConflict,true)
})

test('changing opening product clears stale metadata immediately and rejects late or cross-account units', async () => {
  assert.match(stock, /<AppReferenceInput kind="product"[^>]*v-model="row.productCode"\s+@update:model-value="resolveProduct\(row\)"/)
  const pending = []
  const row = { productCode: 'A', productName: '旧物料', unit: '件', spec: '旧规格', warehouseCode: 'W', qty: '1' }
  const rows = { value: [row] }
  const session = { accountSetId: { value: 'book' } }
  const resolveProduct = stockFunction('async function resolveProduct', 'async function loadRows', {
    rows, session, canEdit: { value: true }, rowsAccountSetId: { value: 'book' }, productRequests: new Map(),
    fetchProductCandidates(query, use, signal) {
      assert.equal(use, 'inventory')
      assert.deepEqual(query.columnFilters.code, { operator: '等于', value: row.productCode })
      return new Promise(resolve => pending.push({ signal, answer: (code, unit) =>
        resolve({ ok: true, data: { total: 1, rows: [{ code, unit, name: code, spec: code }] } }) }))
    }
  })
  const old = resolveProduct(row)
  assert.deepEqual([row.unit, row.productName, row.spec], ['', '', ''])
  row.productCode = 'B'
  const current = resolveProduct(row)
  assert.equal(pending[0].signal.aborted, true)
  pending[1].answer('B', 'kg')
  await current
  pending[0].answer('A', '件')
  await old
  assert.equal(totalsFor([row])[0].unit, 'kg')
  const mismatch = resolveProduct(row)
  pending[2].answer('OTHER', '箱')
  await mismatch
  assert.equal(row.unit, '')
  const deleted = resolveProduct(row)
  rows.value = []
  pending[3].answer('B', '米')
  await deleted
  assert.equal(row.unit, '')
  rows.value = [row]
  const switched = resolveProduct(row)
  session.accountSetId.value = 'other'
  pending[4].answer('B', '米')
  await switched
  assert.equal(row.unit, '')
})

import { projectBills } from '../../frontend/src/components/list/recordProjection.ts'
import { projectSourceRow } from '../../frontend/src/shared/ui-constitution/sourceProjection.ts'

test('whole-scope bill projection replays filters in server order and counts split bills once', async () => {
  const first = { total: '5', page: 2, pageSize: 2, rows: [{billNo:'B'}, {billNo:'C'}], snapshotToken:'v1' }
  const query = { page:2, keyword:'abc', view:'detail', columnFilters:{owner:{operator:'等于',value:'a'}} }
  const calls=[]
  const numbers=await projectBills(first,query,async req=>{
    calls.push(req)
    return {ok:true,data:{...first,total:5,page:req.page,rows:req.page===1?[{billNo:'A'},{billNo:'B'}]:[{billNo:'D'}]}}
  },()=>true)
  assert.deepEqual(numbers,['A','B','C','D'])
  assert.deepEqual(calls,[1,3].map(page=>({...query,page,pageSize:2,snapshotToken:'v1'})))
  assert.equal(await projectBills(first,query,()=>assert.fail('stale request'),()=>false),undefined)
  for (const drift of [{snapshotToken:'v2'},{total:3},{rows:[]},{rows:[{},{}]}]) {
    assert.equal(await projectBills(first,query,async()=>({ok:true,data:{...first,page:1,...drift}}),()=>true),undefined)
  }
})

test('source bridge rejects changed version, changed currencyCode, stale quantity and ambiguous lines', () => {
  const raw={billNo:'SO',customerCode:'C',productCode:'P',sourceVersion:4,currencyCode:'EUR',
    sourceQty:'1234567890123456789.0001',remainingQty:'1234567890123456789'}
  const project=changes=>projectSourceRow({...raw,...changes},'order','1')
  const line=project({})
  assert.equal(line.pushed,'0.0001')
  assert.equal(line.currency,'EUR')
  for (const field of ['customerCode','currencyCode']) {
    const incomplete=projectSourceRow({...raw,[field]:undefined},'sales-order','1')
    assert.ok(toggleSource([],incomplete).error)
  }
  assert.equal(validateBasket([line],[line]),'')
  for (const patch of [{sourceVersion:5},{currencyCode:'USD'},{remainingQty:'0'},{customerCode:'other'}])
    assert.ok(validateBasket([line],[project(patch)]))
  assert.ok(validateBasket([line],[line,line]))
  assert.ok(validateBasket([line],[]))
  assert.equal(projectSourceRow({billNo:'T',completableQty:'1.2345'},'task','1','completableQty').remaining,'1.2345')
})

test('remote revalidation merges selected bills, rejects late account replies and subtracts exact allocation', async () => {
  const src=sourceText('app/sourceSelectorLifecycle.ts')
  let valid=true
  const calls=[]
  const options={quantityField:'remainingQty',allocatedQty:()=> '0.0001',async fetchRows({keyword}) {
    calls.push(keyword)
    return {ok:true,data:[{billNo:'unrelated'},{billNo:keyword,remainingQty:'9007199254740993.0002'}]}
  }}
  const methods=src.slice(src.indexOf('  async function refreshSelected'),src.indexOf('  function close()'))+
    src.slice(src.indexOf('  function adjustRowAvailability'),src.indexOf('  return {\n    open,'))+
    src.slice(src.indexOf('export function addAllocation')).replaceAll('export ','')
  const api=runInNewContext(stripTypeScriptTypes(methods+'\n;({refreshSelected,addAllocation})'),
    {options,isPositive,sumDecimals,captureContext:()=>()=>valid})
  const result=await api.refreshSelected(['SO1','SO2','SO1'])
  assert.deepEqual(calls,['SO1','SO2'])
  assert.deepEqual(Array.from(result,x=>x.billNo),['SO1','SO2'])
  assert.equal(result[1].remainingQty,'9007199254740993.0001')
  const merge = sourceText('modules/sales/sales-return/SalesReturnForm.vue').match(/current\.qty = addAllocation\([^\n]+;/)[0]
  for (const [qty, next, expected] of [['0.1','0.2','0.3'],['','10','10'],[' ','10','10'],[0,'10','10']]) {
    const current = {qty}
    runInNewContext(merge, {current, line:{qty:next}, addAllocation:api.addAllocation})
    assert.equal(current.qty, expected)
  }
  const late=api.refreshSelected(['SO1','SO2'])
  valid=false
  assert.equal(await late,undefined)
  assert.deepEqual(calls,['SO1','SO2','SO1'])
})

test('shared shells cover 22 live form hosts and preserve the historical purchase plan boundary', () => {
  const files=readdirSync(frontendRoot,{recursive:true}).filter(f=>f.startsWith('modules/')&&f.endsWith('Form.vue'))
  const forms=files.filter(f=>/<(StandardDocument|DocumentForm)\b/.test(sourceText(f)))
  assert.equal(forms.length,22)
  assert.match(sourceText('components/DocumentForm.vue'),/<StandardDocument/)
  assert.match(sourceText('components/StandardDocument.vue'),/<StandardDocPage/)
  assert.match(sourceText('components/StandardDocPage.vue'),/props.dirty && !await appFeedback.confirm/)
  assert.match(sourceText('components/DataListPage.vue'),/<StandardListPage/)
  const plan=sourceText('modules/purchase/purchase-plan/PurchasePlanForm.vue')
  assert.match(plan,/历史只读/)
  assert.doesNotMatch(plan,/saveDraft|pushDown|@save|@create/)
  const hosts=forms.filter(f=>sourceText(f).includes('<SourceSelectorDialog'))
  assert.equal(hosts.length,12)
  for (const f of hosts) assert.match(sourceText(f),/:picker="sourceSelector"/,f)
  assert.match(sourceText('modules/production/production-plan/ProductionPlanForm.vue'),/validateBasket\(\[line\]/)
})

async function remoteCatalog(source) {
  const code = source.slice(source.indexOf('type Row')).replace('export function', 'function')
  const page = rows => ({ ok: true, data: { page: 1, rows, total: rows.length } })
  const ref = value => ({ value })
  const api = runInNewContext(stripTypeScriptTypes(code + '\nuseMaterialCatalog(() => "sale", () => "")'), {
    ref, shallowRef: ref, computed: get => ({ get value() { return get() } }),
    watch() {}, onBeforeUnmount() {}, AbortController, setTimeout, clearTimeout, compareCategoryCode,
    useSessionStore: () => ({ hasPermission: () => false }),
    buildProductCandidateFilters: () => ({}),
    fetchProductCandidates: async () => page([
      { ...material, category: '', barcode: undefined, barCode: '0123' },
      { ...other, category: '其他分类', categoryId: '' }
    ]),
    fetchListRows: async () => page([
      { id: 'child', name: '配件', code: '1000', status: '启用', auditStatus: '已审核' },
      { id: 'root', name: '原材料', code: '002', status: '启用', auditStatus: '已审核' }
    ])
  })
  await api.load()
  assert.equal(api.message.value, '')
  assert.deepEqual(Array.from(api.categories.value, row => row.code), ['002', '1000'])
  const [first, second] = api.items.value
  assert.equal(first.category, '配件')
  assert.equal(second.category, '其他分类')
  assert.ok(matches(first, '支') && matches(first, '配件') && matches(first, '012'))
  assert.ok(matches(second, '其他分类') && matches(second, '012'))
  return api.items.value
}

test('material lookup renders five catalog fields, single renders three and both preserve entry controls', async () => {
  const entry=sourceText('components/EntryTable.vue')
  for (const marker of ['<DualTrackMaterialPicker','@focus-quantity','@paste="handleEntryPaste','grid.rowVisible(line, index)','applyBulkTax','applyManualPrice','props.sourceFixedQuantities','emit("insertLineAfter"'])
    assert.ok(entry.includes(marker),marker)
  const catalog=sourceText('components/useMaterialCatalog.ts')
  assert.match(catalog,/fetchProductCandidates\(.+purpose,signal/)
  assert.match(catalog,/session.hasPermission\("master.product.write"\)/)
  assert.match(catalog,/session.hasPermission\("inventory.stock.view"\)/)
  assert.match(sourceText('components/MaterialCreate.vue'),/session.hasPermission\("master.product.write"\)/)
  assert.match(sourceText('components/MasterSelectorDialog.vue'),/type==='product'.*dialog-only/)
  assert.match(sourceText('shared/ui-constitution/DualTrackMaterialPicker.vue'),/e.isComposing \|\| e.keyCode === 229/)

  const frontend = createRequire(new URL('../../frontend/package.json', import.meta.url))
  const vue = frontend('vue')
  const { parse, compileScript } = frontend('vue/compiler-sfc')
  const { renderToString } = frontend('vue/server-renderer')
  const { transformSync } = createRequire(frontend.resolve('vite'))('esbuild')
  function compile(name, imports) {
    const { descriptor } = parse(sourceText('shared/ui-constitution/' + name + '.vue'))
    const { content } = compileScript(descriptor, { id: name, inlineTemplate: true })
    const module = { exports: {} }
    const js = transformSync(content, { loader: 'ts', format: 'cjs' }).code
    Function('module', 'exports', 'require', js)(module, module.exports, id => id === 'vue' ? vue : imports[id])
    return module.exports.default
  }
  const dual = compile('DualTrackMaterialPicker', {
    '../../components/ui/AppSearchTagInput.vue': () => null, '../../components/ui/AppSearchEmpty.vue': () => null,
    './materialPickerModel': pickerModel, './numberFormat': { formatNumber },
    './PickerDialog.vue': (_, { slots }) => slots.default(),
    './RecordPager.vue': () => null, '../../components/ProductCategorySidebar.vue': () => null
  })
  dual.components = { AppButton: (_, { slots }) => vue.h("button", slots.default()) }
  const single = compile('SingleMaterialPicker', { './DualTrackMaterialPicker.vue': dual })
  const labels = html => [...html.matchAll(/<span[^>]*>([^<]*)<\/span>/g)].map(m => m[1].trim())
  const headers = ['编码', '名称', '规格', '单位', '物料分类']
  const props = { items: await remoteCatalog(catalog), categories: [] }
  assert.deepEqual(labels(await renderToString(vue.h(dual, props))), headers)
  assert.deepEqual(labels(await renderToString(vue.h(single, { search: async () => [] }))), headers.slice(0, 3))
  const dialog = await renderToString(vue.h(dual, { ...props, dialogOnly: true, modelValue: '配件' }))
  assert.deepEqual(labels(dialog), ['选', ...headers, '可用量', 'KG', '管', 'M8', '支', '配件', ''])
  assert.doesNotMatch(dialog, /助记码|>0123<|>child</)
  assert.doesNotMatch(sourceText('shared/ui-constitution/DualTrackMaterialPicker.vue'), /:nth-child/)
})

test('sales lean dispatch keeps confirmed customer, unsaved void protection, packing attempts and exact fork', () => {
  const doc=sourceText('modules/documents/useDocumentModule.ts')
  assert.match(doc,/syncNoticeCustomer\(form.confirmedCustomerCode\)/)
  assert.match(doc,/config.saveType !== "salesOut" \|\| !hasUnsavedChanges.value/)
  assert.match(sourceText('modules/sales/delivery-notice/DeliveryNoticeForm.vue'),/packingRequests\(clientUuid, document.packingAttempts\)/)
  assert.match(sourceText('modules/sales/lean3doc-core/ShortShipForkDialog.vue'),/shortShipView\(/)
  assert.match(sourceText('modules/sales/lean3doc-core/lean3docModel.ts'),/shipped > 0n && remaining >= 0n/)
})

import { sequenceForOpen } from '../../frontend/src/components/list/recordProjection.ts'
import { encodeAttachments } from '../../frontend/src/modules/master-data/fileInput.ts'

test('opening during projection uses visible order and page filters discard earlier full scope', () => {
  const rows = [{billNo:'B'}, {bill_no:'A'}, {billNo:'B'}]
  assert.deepEqual(sequenceForOpen(undefined,rows,false,false),['B','A'])
  const all=['X','B','A','Y']
  assert.deepEqual(sequenceForOpen(all,rows,true,false),['B','A'])
  assert.deepEqual(sequenceForOpen(all,[],true,false),[])
  assert.deepEqual(sequenceForOpen(all,rows,false,false),all)
  assert.match(sourceText('components/DataListPage.vue'),/watch\(\[pageFilterLabels, displayedRows\][\s\S]*?projectionRequest\?\.abort\(\)[\s\S]*?setSequence\?\./)
})

test('BOM navigation projects IDs across pages and before page two returns', async () => {
  const first={page:1,pageSize:1,total:2,rows:[{id:'a',billNo:'wrong'}]}
  assert.deepEqual(sequenceForOpen(undefined,first.rows,false,true),['a'])
  assert.deepEqual(await projectBills(first,{},async()=>({ok:true,data:{...first,page:2,rows:[{id:'b'}]}}),()=>true,true),['a','b'])
  assert.match(sourceText('components/DataListPage.vue'),/isOpenableListRecord\.value \|\| isBomList\.value/)
})

test('source execution counters are scoped to the target operation including real zero and fallback', () => {
  const row={sourceQty:'10',remainingQty:'4',receivedQty:'6',returnedQty:'0',shippedQty:'2',issuedQty:'3',completedQty:'5',scrappedQty:'1'}
  for (const [type,qty] of Object.entries({'purchase-in':'6',purchase:'6','purchase-return':'0','sales-return':'0',
    'sales-out':'2','delivery-notice':'2','material-issue':'3','product-in':'5','material-scrap':'1','outsourcing-receipt':'6'}))
    assert.equal(projectSourceRow(row,type,'a').pushed,qty,type)
  assert.equal(projectSourceRow({...row,receivedQty:undefined,pushedQty:'7'},'purchase-in','a').pushed,'7')
  assert.equal(projectSourceRow({...row,receivedQty:undefined,remainingQty:'0'},'purchase-in','a').pushed,'10')
})

test('same product and quantity remain distinguishable by line, warehouse and packing in both panes', () => {
  const raw={billNo:'N',productCode:'P',remainingQty:'4',pickingQty:'3',packedQty:'1'}
  const lines=['A','B'].map((warehouseCode,i)=>projectSourceRow({...raw,warehouseCode,lineNo:i+1},'sales-out',String(i)))
  assert.deepEqual(lines.map(({lineNo,warehouse,pending,packed})=>[lineNo,warehouse,pending,packed]),[['1','A','3','1'],['2','B','3','1']])
  const [pool,basket]=sourceText('shared/ui-constitution/UnifiedSourcePickerModal.vue').split('<aside class="uc-basket">')
  for (const pane of [pool,basket]) for (const key of ['lineNo','warehouse','pending','packed']) assert.ok(pane.includes('row.'+key))
})

test('unpriced requisition locks material at typing, F7 and late writeback even with editable price', () => {
  const trade=sourceText('app/trade.ts'),entry=sourceText('components/EntryTable.vue'),doc=sourceText('modules/documents/useDocumentModule.ts')
  const methods=[trade.slice(trade.indexOf('const sourceIdentity'),trade.indexOf('export const bulkEligible')).replaceAll('export ', ''),
    entry.slice(entry.indexOf('function editProduct('),entry.indexOf('function focusQuantity(')),
    doc.slice(doc.indexOf('function selectLineProduct('),doc.indexOf('function cancelZeroEntrySave('))].join('\n')
  for (const key of ['sourceLineId','sourceDocNo','sourceRequisitionLineId','sourceOrderNo','sourceNoticeLineId']) {
    const line={[key]:'old',openSourcePrice:true,productCode:'original'}
    const api=runInNewContext(stripTypeScriptTypes(methods+'\n;({priceLocked,editProduct,chooseProducts,selectLineProduct})'),{
      props:{isDraft:true,lines:[line]},form:{lines:[line]},canEdit:{value:true},isFixedStockCountSource:{value:false},config:{}})
    assert.equal(api.priceLocked(line),false)
    api.editProduct(line,0,'foreign')
    api.chooseProducts(line,0,[{code:'foreign'}])
    api.selectLineProduct({code:'foreign'},0,'line-product')
    assert.equal(line.productCode,'original')
  }
  assert.match(entry,/<PartnerMaterialInput[^>]+!sourceLocked\(line\)/)
})

test('inline product attachments carry names and encoded payload, reject invalid type and excess files', async () => {
  const field={label:'图纸',accept:'.pdf',maxFiles:1}
  const file={name:'a.pdf',type:'application/pdf',size:4}
  await assert.rejects(encodeAttachments(field,[file,file]),/最多上传/)
  await assert.rejects(encodeAttachments(field,[{...file,name:'bad.exe'}]),/格式/)
  const old=globalThis.FileReader
  try {
    globalThis.FileReader=class { readAsDataURL(f){this.result='data:'+f.type+';base64,YWJjZA=='; this.onload()} }
    const result=await encodeAttachments(field,[file])
    assert.equal(result.names,file.name)
    assert.deepEqual(JSON.parse(result.data),[{...file,data:'data:application/pdf;base64,YWJjZA=='}])
    const create=sourceText('components/MaterialCreate.vue'),sent=[]
    const api=runInNewContext(stripTypeScriptTypes(create.slice(create.indexOf('async function fileInput('),
      create.indexOf('watch(dialog,'))+create.slice(create.indexOf('async function save()'),create.indexOf('</script>'))+
      '\n;({ fileInput, save })'),{active:true,reading:{value:false},saving:{value:false},error:{value:''},
      form:{code:'TEST',purchaseOverReceiptPctOverride:'',productionOverCompletionPctOverride:''},
      productAttachmentGroup: name=>name==='drawingFileName'?'drawing':'image',
      readProductAttachmentFiles: async files=>JSON.parse((await encodeAttachments({label:'附件',multiple:true},files)).data),
      validateProductAttachmentTotal: (drawing,images)=>assert.ok(drawing.length<=1 && images.length<=5),
      maySetOverrides,serializeCreateOverrides,openedAccount:"A",session:{accountSetId:{value:"A"},hasPermission:()=>true,isPlatformAdmin:{value:false},userRoleCode:{value:'MEMBER'}},
      productMasterFields:[],emit:()=>{},
      createMasterData:async(type,data)=>{ sent.push(data); return {ok:true} }})
    const pending=api.fileInput({...field,name:'drawingFileName',fileDataName:'drawingFileData'},{target:{files:[file]}})
    await api.save()
    assert.equal(sent.length,0)
    await pending
    await api.fileInput({label:'图片',name:'imageFileNames',fileDataName:'imageFileData',accept:'.png',multiple:true,maxFiles:5},
      {target:{files:[{...file,name:'one.png',type:'image/png'},{...file,name:'two.png',type:'image/png'}]}})
    await api.save()
    assert.ok(!('purchaseOverReceiptPctOverride' in sent[0]) && !('productionOverCompletionPctOverride' in sent[0]))
    assert.equal(sent[0].drawingFileData,result.data)
    assert.equal(sent[0].drawingFileName,'a.pdf')
    assert.equal(sent[0].imageFileNames,'one.png; two.png')
    assert.equal(JSON.parse(sent[0].imageFileData).length,2)
  } finally { if (old) globalThis.FileReader=old; else delete globalThis.FileReader }
  for (const path of ['modules/master-data/MasterDataFormDialog.vue','modules/master-data/product/ProductMasterForm.vue','components/MaterialCreate.vue'])
    assert.match(sourceText(path),/@file-input=/)
  assert.match(sourceText('components/MaterialCreate.vue'),/form\[field.fileDataName\] = data[\s\S]+reading.value \|\| saving.value/)
})

test('iPad settings use the shared 15px stroke gear in a separate 34px column', () => {
  const frame = sourceText('components/table/TableCoreFrame.vue')
  for (const attr of ['width="15"', 'height="15"', 'stroke-width="1.6"', 'stroke="currentColor"', 'fill="none"', 'stroke-linecap="round"', 'stroke-linejoin="round"'])
    assert.ok(frame.includes(attr))
  assert.match(sourceText('modules/purchase/OrderTracking.vue'), /<TableCore [^>]*test-id="tracking-grid"/)
  assert.match(sourceText('styles/workspace.css'), /\.table-viewport\.with-settings[^}]*34px/)
  assert.equal(checkConstitution('Page.vue','<button>⚙️</button>')[0].rule, 'native-gear')
})

test('document save keeps its rank, disabled save is muted and create paint is never green', () => {
  for (const enabled of [true,false]) {
    const actions = ['save','create','sourceSelect','print','export','audit','query','submit','confirm'].map((key,order)=>({key,order,enabled}))
    assert.deepEqual(normalizeActions(actions,true).map(a=>a.variant), ['primary','default','source',...Array(6).fill('default')])
    assert.equal(normalizeActions(actions)[1].variant,'create')
  }
  for (const color of ['#28b473','#36c281','#1f9d63','#16a34a','#10b981','rgb(0 173 80)','var(--uc-success)'])
    assert.equal(checkConstitution('buttons.css', '.btn-create { background: '+color+' }')[0]?.rule,'green-button',color)
  assert.deepEqual(checkConstitution('status.css','.ok { color: #16a34a }'),[])
  assert.match(sourceText('styles/workspace.css'), /button\.app-button--source:enabled \{/)
  assert.match(sourceText('styles/workspace.css'), /\[data-action="save"\]\):disabled[^{}]*\{[^}]*background: var\(--uc-disabled-bg\)/)
})

test('pinned home precedes a bounded business strip and active tab is revealed after resize', () => {
  const app = sourceText('app/App.vue')
  assert.match(app,/class="work-tab home-tab"[\s\S]*class="business-tabs"[\s\S]*class="tab-close"[\s\S]*<HomeFeatureSearch/)
  assert.match(app,/scrollIntoView\(\{ block: "nearest", inline: "nearest" \}\)[\s\S]*ResizeObserver\(revealActiveTab\)/)
  assert.match(sourceText('styles/shell.css'), /\.business-tabs \{[^}]*min-width: 0[^}]*overflow-x: auto[^}]*overflow-y: hidden[^}]*scrollbar-width: none/)
  assert.equal(checkConstitution('shell.css','.home-tab { flex-shrink: 1; }')[0].rule,'tab-collision')
})

test('list scope chips clear the parent context from the leading filter slot', () => {
  assert.match(sourceText('components/DataListPage.vue'), /#leading>[\s\S]*context-chip[\s\S]*clearPendingTodo[\s\S]*clearStockAlertProduct[\s\S]*#expanded-fields/)
  assert.match(sourceText('app/App.vue'), /@clear-pending-todo="delete pendingTodosByList\[tabs.activeTabId.value\]"/)
  assert.equal(checkConstitution('List.vue','<p v-if="activePendingTodo">说明</p>')[0].rule,'list-banner')
})

test('empty rows use the data colgroup and sticky offsets, never a synthetic fixed pitch', () => {
  assert.match(sourceText('components/table/TableCore.vue'), /<tbody ref="dataBody">[\s\S]*?<tbody v-if="blankRows && \(kind === 'entry' \|\| rows\.length\)" class="canvas-rows" aria-hidden="true" inert>\s*<tr v-for="n in blankRows"[^>]*>\s*<td v-for="column in rendered"[^>]*cellStyle\(column\)/)
  assert.equal(checkConstitution('grid.css','background:repeating-linear-gradient(90deg,white 0 109px,gray 110px)')[0].rule,'fake-columns')
})

test('row copy cannot reappear through labels, events or an action button', () => {
  for (const snippet of ['复制本行','@copy-line="copy"','data-action="duplicate"','class="row-copy"'])
    assert.equal(checkConstitution('Page.vue',snippet)[0].rule,'copy-row')
  assert.match(sourceText('components/entry-table/useEntryTableColumns.ts'),/key: "rowNo", title: "序号", width: 48/)
})

test('document remarks span their own row and allow two-axis resizing in every header', () => {
  const common = sourceText('components/DocumentForm.vue')
  assert.equal([...common.matchAll(/name:"remark",label:"单据备注",type:"textarea",[^}]*span:3/g)].length, 1)
  for (const file of ['finance/CashTransferForm', 'outsourcing/OutsourcingDocumentForm', 'outsourcing/VendorPool',
    'production/production-plan/ProductionPlanForm', 'production/production-task/ProductionTaskForm',
    'production/bom/BomForm', 'purchase/purchase-requisition/PurchaseRequisitionForm']) {
    assert.match(sourceText('modules/' + file + '.vue'), /<label [^>]*data-field="remark">[^]*?<(?:textarea|AppTextarea) rows="1"/, file)
  }
  const css = sourceText('styles/workspace.css')
  assert.match(css, /\[data-field="remark"\] \{\s+grid-column: 1 \/ -1;/)
  assert.match(css, /\[data-field="remark"\] > textarea \{[^}]*max-width: 100%;[^}]*min-height: 30px;[^}]*resize: both;/)
  assert.equal(checkConstitution('Form.vue', '<input v-model="form.remark">')[0].rule, 'single-line-document-remark')
  assert.equal(checkConstitution('layout.css', '[data-field="remark"] { grid-column: 4 / -1; }')[0].rule, 'restricted-document-remark')
})
