import test from 'node:test'
import assert from 'node:assert/strict'
import { stripTypeScriptTypes } from 'node:module'
import { runInNewContext } from 'node:vm'
import { readdirSync, readFileSync } from 'node:fs'
import { checkConstitution } from '../ui-constitution-check.mjs'
import { formatNumber, isPositive, sumDecimals } from '../../frontend/src/shared/ui-constitution/numberFormat.ts'
import { sourcePool, toggleSource, validateBasket, summarize, sourceKey } from '../../frontend/src/shared/ui-constitution/sourcePickerModel.ts'
import { matches, categoryTree, filterMaterials, lookupKey, toggleMaterial, resolveMaterials } from '../../frontend/src/shared/ui-constitution/materialPickerModel.ts'
import { matrix, selectPermissions } from '../../frontend/src/shared/ui-constitution/permissionMatrixModel.ts'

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

const material = { id: 'a', categoryId: 'child', name: '管', code: 'KG', barcode: '0123', spec: 'M8', mnemonic: 'GUAN', stock: '.01' }
const other = { ...material, id: 'b', categoryId: 'root', stock: '0' }
const blocked = { ...material, id: 'c', disabled: true }
test('five lookup fields, keyboard navigation and empty results', () => {
  for (const term of ['kg', '管', '012', 'M8', 'guan']) assert.ok(matches(material, term))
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
  assert.deepEqual(groups[0].rows[0].cells.map(x => x.column), ['读取','录单','审核','反审红冲','反审红冲','删除'])
  assert.deepEqual(selectPermissions(catalog, allowed, [], 'all'), allowed)
  assert.deepEqual(selectPermissions(catalog, allowed, allowed, 'read'), ['order.read','stock.view','other.read'])
  assert.deepEqual(selectPermissions(catalog, allowed, allowed, 'none', { module: '甲' }), ['other.read'])
  assert.deepEqual(selectPermissions(catalog, allowed, allowed, 'none', { module: '甲', object: 'order' }),
    ['stock.view','stock.special','other.read'])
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
    'secure-context-api','secure-context-api','secure-context-api'])
  assert.deepEqual(checkConstitution('Page.vue', fixture, [3]).map(x => x.rule), ['primary-output'])
  assert.deepEqual(checkConstitution('frontend/src/components/table/TableCore.vue', '<table>'), [])
  assert.equal(checkConstitution('other/components/table/TableCore.vue', '<table>')[0].rule, 'native-table')
  assert.deepEqual(checkConstitution('Page.vue', '<!-- <table> --><TableCore/><button class="primary">查询</button>'), [])
  assert.equal(checkConstitution('Page.vue', '<button style="position:fixed">⚙</button>')[0].rule, 'floating-gear')
})
test('all isolated components comply with the static guard', () => {
  const dir = new URL('../../frontend/src/shared/ui-constitution/', import.meta.url)
  for (const name of readdirSync(dir)) {
    assert.deepEqual(checkConstitution(name, readFileSync(new URL(name, dir), 'utf8')), [])
  }
})
test('static guard handles optional calls, comments, adjacent and self-closing buttons', () => {
  assert.deepEqual(checkConstitution('util.ts', '// crypto.randomUUID()\n/* navigator.locks */'), [])
  assert.equal(checkConstitution('util.ts', 'crypto?.randomUUID?.(); navigator["locks"]; crypto["subtle"]').length, 3)
  assert.deepEqual(checkConstitution('Page.vue', '<AppButton variant="primary"/><button>打印</button>'), [])
  assert.equal(checkConstitution('Page.vue', '<AppButton variant="primary" aria-label="导出"/>').length, 1)
})
test('template save is distinct from printing', () => {
  assert.deepEqual(checkConstitution('App.vue', '<button class="primary-action" data-testid="print-template-save">保存草稿</button>'), [])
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
  ['modules/master-data/costing/CostCardEditor.vue', ['native-table:48c61ce5e394711b']],
  ['modules/master-data/costing/CostCenter.vue', ['native-table:9e19dec3e279cbfa', 'native-table:a119d4079bd8e762', 'native-table:54d4dee8e1268749']],
  ['modules/master-data/fitment/FitmentEditor.vue', ['native-table:92ad031534baf526']],
  ['modules/master-data/partner-price/PartnerPriceAdjustmentDialog.vue', ['native-table:9f89a4e1fed7c779']],
  ['modules/master-data/partner-price/PartnerPriceCompareTab.vue', ['native-table:5eacd96132fd5aac']],
  ['modules/master-data/partner-price/PartnerPriceGrid.vue', ['native-table:3eab955478de1874']],
  ['modules/outsourcing/VendorPool.vue', ['native-table:92ad031534baf526', 'native-table:78c7cd9ad0e9b1de']],
  ['modules/print/PrintMillimeterRenderer.vue', ['native-table:db469e194e79abfb']],
  ['modules/print/PrintRenderer.vue', ['native-table:73cdbfefadebaaad']],
  ['modules/print/PrintTemplateList.vue', ['native-table:92ad031534baf526']],
  ['modules/production/ProductionConflict.vue', ['native-table:be1fb329f5829b8f']],
  ['modules/production/production-plan/ProductionPreviewPanel.vue', ['native-table:92ad031534baf526']],
  ['modules/purchase/LegacyPurchaseCleanup.vue', ['native-table:92ad031534baf526']],
  ['modules/purchase/OrderTracking.vue', ['native-table:01563fb1f1c93211']],
  ['modules/purchase/PurchaseConflict.vue', ['native-table:be1fb329f5829b8f']],
  ['modules/purchase/purchase-plan/PurchasePlanForm.vue', ['native-table:92ad031534baf526']],
  ['modules/quality/MobileInspectionSheet.vue', ['secure-context-api:89514fcdf4f83329']],
  ['modules/quality/mobileDraftStore.ts', ['secure-context-api:3a5bf53cb398c58a', 'secure-context-api:b9b2e2c5960a1b63', 'secure-context-api:b9b2e2c5960a1b63']],
  ['modules/system/account-set/AccountSetSettingsPage.vue', ['native-table:92ad031534baf526']],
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
  assert.ok((luminance('create')+.05)/(luminance('create-text')+.05) >= 4.5)
  assert.ok(1.05/(luminance('primary')+.05) >= 4.5)
})
