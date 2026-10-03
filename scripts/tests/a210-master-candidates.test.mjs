import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import vm from 'node:vm';

const root = path.resolve(import.meta.dirname, '../..');
const requireFrontend = createRequire(path.join(root, 'frontend/package.json'));
const ts = requireFrontend('typescript');
const source = readFileSync(path.join(root, 'frontend/src/services/masterCandidateApi.ts'), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const pasteSource = readFileSync(path.join(root, 'frontend/src/app/entryPaste.ts'), 'utf8');
const pasteCompiled = ts.transpileModule(pasteSource, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const pasteApi = {};
vm.runInNewContext(pasteCompiled, { exports: pasteApi }, { filename: 'entryPaste.ts' });
function fixture(rows = [], respond) {
  const calls = [];
  const exports = {};
  vm.runInNewContext(compiled, { exports, require(name) {
    if (name === './listApi') return { fetchListRows: async (key, query) => {
      calls.push({ key, query });
      if (respond) return respond(key, query, calls);
      return { ok: true, status: 200, forbidden: false, message: '', data: { rows, total: rows.length, page: query.page, pageSize: query.pageSize } };
    } };
    if (name === '../app/entryPaste') return pasteApi;
    throw new Error(`Unexpected candidate dependency: ${name}`);
  } }, { filename: 'masterCandidateApi.ts' });
  return { api: exports, calls };
}
const expected = {
  all: [], sale: ['isSale'], purchase: ['isPurchase'], inventory: ['isInventory'], produce: ['isProduce'],
  'sale-inventory': ['isSale', 'isInventory'], 'purchase-inventory': ['isPurchase', 'isInventory'],
  'produce-inventory': ['isProduce', 'isInventory']
};
for (const [selection, capabilities] of Object.entries(expected)) test(`required ${selection} predicates override conflicting user filters before fetch`, async () => {
  const { api, calls } = fixture();
  const user = {
    status: { operator: '等于', value: '禁用' }, auditStatus: { operator: '等于', value: '草稿' },
    ...Object.fromEntries(capabilities.map(field => [field, { operator: '不等于', value: '是' }])),
    spec: { operator: '包含', value: 'M6' }
  };
  const original = JSON.stringify(user);
  assert.equal((await api.fetchProductCandidates({ keyword: 'test', status: '禁用', page: 2, pageSize: 100, columnFilters: user }, selection)).ok, true);
  assert.equal(calls.length, 1);
  const query = calls[0].query;
  assert.equal(calls[0].key, 'product-master-list');
  assert.equal(query.status, '启用'); assert.equal(query.page, 2);
  assert.deepEqual(JSON.parse(JSON.stringify(query.columnFilters)), {
    status: { operator: '等于', value: '启用' }, auditStatus: { operator: '等于', value: '已审核' },
    ...Object.fromEntries(capabilities.map(field => [field, { operator: '等于', value: '是' }])),
    spec: { operator: '包含', value: 'M6' }
  });
  assert.equal(JSON.stringify(user), original, 'caller filters remain unchanged');
});
test('ineligible response is rejected instead of filtered after paging with a misleading total', async () => {
  const { api } = fixture([{ id: 'test', status: '启用', auditStatus: '已审核', isSale: '否' }]);
  const response = await api.fetchProductCandidates({ keyword: '', page: 1, pageSize: 100 }, 'sale');
  assert.equal(response.ok, false); assert.equal(response.data, null);
});
test('dictionary required state also overrides user filters', async () => {
  const { api, calls } = fixture();
  await api.fetchMasterCandidates('production-department-list', { keyword: '', page: 1, pageSize: 24,
    columnFilters: { auditStatus: { operator: '不等于', value: '已审核' } } });
  assert.equal(calls[0].query.columnFilters.auditStatus.operator, '等于');
  assert.equal(calls[0].query.columnFilters.auditStatus.value, '已审核');
  assert.equal(calls[0].query.columnFilters.status.value, '启用');
});

function candidate(index, overrides = {}) {
  return { id: `id-${index}`, code: `P-${String(index).padStart(4, '0')}`, name: `Material ${index}`, spec: 'M6',
    status: '启用', auditStatus: '已审核', isSale: '是', isInventory: '是', ...overrides };
}
function pageOf(rows, query) {
  const eligible = rows.filter(row => Object.entries(query.columnFilters ?? {}).every(([field, filter]) => {
    assert.equal(filter.operator, '等于');
    return String(row[field] ?? '') === filter.value;
  }));
  return { ok: true, status: 200, forbidden: false, message: '', data: { total: eligible.length,
    page: query.page, pageSize: query.pageSize, rows: eligible.slice((query.page - 1) * query.pageSize, query.page * query.pageSize) } };
}
function pagedFixture(rows, alter) {
  return fixture([], (key, query, calls) => {
    const result = pageOf(rows, query);
    return alter?.(result, key, query, calls) ?? result;
  });
}
test('casefold completes all eligible pages before choosing and revalidates the canonical server value', async () => {
  const rows = Array.from({ length: 230 }, (_, i) => candidate(i));
  rows[219] = candidate(219, { code: 'PART-Late', name: 'Valve', spec: 'M6-X' });
  rows.splice(30, 0, candidate('excluded', { code: 'part-late', isSale: '否' }));
  const { api, calls } = pagedFixture(rows);
  const found = await api.fetchCasefoldCandidateRows('product-master-list', [{ field: 'code', value: ' part-late ' }], 'sale-inventory');
  assert.equal(found.length, 1); assert.equal(found[0].id, 'id-219'); assert.equal(found[0].code, 'PART-Late');
  assert.deepEqual(calls.map(call => call.query.page), [1, 2, 3, 1]);
  for (const { query } of calls) {
    assert.equal(query.pageSize, 100); assert.equal(query.keyword, '');
    assert.equal(query.columnFilters.auditStatus.value, '已审核'); assert.equal(query.columnFilters.status.value, '启用');
    assert.equal(query.columnFilters.isSale.value, '是'); assert.equal(query.columnFilters.isInventory.value, '是');
  }
  assert(calls.slice(0, -1).every(call => !call.query.columnFilters.code && !call.query.columnFilters.name));
  assert.equal(calls.at(-1).query.columnFilters.code.value, 'PART-Late');
});
test('casefold checks the optional spec over the complete domain before canonical revalidation', async () => {
  const { api, calls } = pagedFixture([candidate(1, { name: 'Valve', spec: 'M6' }), candidate(2, { name: 'VALVE', spec: 'M8' })]);
  const found = await api.fetchCasefoldCandidateRows('product-master-list', [{ field: 'name', value: 'valve', spec: 'm8' }], 'sale');
  assert.equal(found[0].id, 'id-2');
  assert.equal(calls.at(-1).query.columnFilters.name.value, 'VALVE');
  assert.equal(calls.at(-1).query.columnFilters.spec.value, 'M8');
});
test('casefold ambiguity split across pages is rejected without selecting the first match', async () => {
  const rows = Array.from({ length: 120 }, (_, i) => candidate(i));
  rows[3] = candidate(3, { name: 'Pump' }); rows[110] = candidate(110, { name: 'PUMP' });
  const { api, calls } = pagedFixture(rows);
  await assert.rejects(api.fetchCasefoldCandidateRows('product-master-list', [{ field: 'name', value: 'pump' }], 'sale'), /同名或大小写冲突/);
  assert.equal(calls.length, 2); assert.equal(calls[1].query.page, 2);
});
test('over 500 candidates explicitly refuses casefold but the exact code beyond 301 still works', async () => {
  const rows = Array.from({ length: 620 }, (_, i) => candidate(i));
  const fallback = pagedFixture(rows);
  const refused = await fallback.api.loadEntryPasteCandidates('p-0601\t\t2\t10', 'sale');
  assert.equal(refused.ok, false); assert.match(refused.message, /500.*列表选择.*准确大小写/);
  assert.equal(fallback.calls.filter(call => !call.query.columnFilters.code && !call.query.columnFilters.name).length, 1);
  const exact = pagedFixture(rows);
  const found = await exact.api.loadEntryPasteCandidates('P-0601\t\t2\t10', 'sale');
  assert.equal(found.ok, true); assert.equal(found.refs.products[0].id, 'id-601');
  assert.equal(exact.calls.length, 1); assert.equal(exact.calls[0].query.columnFilters.code.value, 'P-0601');
});
for (const corruption of ['total', 'page', 'pageSize', 'duplicate', 'short']) test(`casefold fails closed for ${corruption} page drift`, async () => {
  const rows = Array.from({ length: 120 }, (_, i) => candidate(i));
  const { api } = pagedFixture(rows, (result, key, query) => {
    if (query.page !== 2) return result;
    if (corruption === 'total') result.data.total += 1;
    if (corruption === 'page') result.data.page = 1;
    if (corruption === 'pageSize') result.data.pageSize = 99;
    if (corruption === 'duplicate') result.data.rows[0] = rows[0];
    if (corruption === 'short') result.data.rows.pop();
    return result;
  });
  await assert.rejects(api.fetchCasefoldCandidateRows('product-master-list', [{ field: 'code', value: 'p-0119' }], 'sale'), /发生变化|分页不完整/);
});
test('a candidate changed before canonical exact revalidation cannot be returned', async () => {
  const { api } = pagedFixture([candidate(1)], (result, key, query) => {
    if (query.columnFilters.code) result.data.rows = [{ ...result.data.rows[0], id: 'replacement' }];
    return result;
  });
  await assert.rejects(api.fetchCasefoldCandidateRows('product-master-list', [{ field: 'code', value: 'p-0001' }], 'sale'), /发生变化/);
});
test('uncased missing values do not trigger an unnecessary domain scan', async () => {
  const { api, calls } = pagedFixture([]);
  assert.equal((await api.fetchCasefoldCandidateRows('production-department-list', [{ field: 'name', value: '不存在' }])).length, 0);
  assert.equal(calls.length, 0);
});
test('structured lowercase paste resolves canonical products and warehouses without aliases or arithmetic changes', async () => {
  const products = [candidate(1, { code: 'Part-A' }), candidate(2, { code: 'Part-B' })];
  const warehouses = [candidate('wh', { code: 'WH-A', name: 'Warehouse A' })];
  const { api, calls } = fixture([], (key, query) => pageOf(key === 'warehouse-master-selector' ? warehouses : products, query));
  const text = 'part-a\twh-a\t2\t10\npart-b\twh-a\t3\t11';
  const found = await api.loadEntryPasteCandidates(text, 'sale-inventory');
  assert.equal(found.ok, true);
  assert.deepEqual(Array.from(found.refs.products, option => option.code), ['Part-A', 'Part-B']);
  assert.deepEqual(Array.from(found.refs.warehouses, option => option.code), ['WH-A']);
  const parsed = pasteApi.parseEntryClipboard(text, found.refs, { fallbackWarehouseCode: '', defaultUnitPrice: 0 });
  assert.equal(parsed.conflicts.length, 0);
  assert.deepEqual(Array.from(parsed.lines, line => [line.productCode, line.warehouseCode, line.qty, line.unitPrice]),
    [['Part-A', 'WH-A', 2, 10], ['Part-B', 'WH-A', 3, 11]]);
  assert.equal(calls[0].query.columnFilters.code.value, 'part-a');
  assert.equal(calls[1].query.columnFilters.name.value, 'part-a');
});
test('parser preserves original-case name precedence and exposes casefold product conflicts', () => {
  const refs = { products: [candidate(1, { code: 'VALVE', name: 'Another' }), candidate(2, { code: 'CODE-2', name: 'valve' })], warehouses: [] };
  const options = { fallbackWarehouseCode: '', defaultUnitPrice: 0 };
  const exactName = pasteApi.parseEntryClipboard('valve\t\t1\t2', refs, options);
  assert.equal(exactName.lines[0].productCode, 'CODE-2');
  const ambiguous = pasteApi.parseEntryClipboard('pUmP\t\t1\t2', { products: [candidate(1, { name: 'Pump' }), candidate(2, { name: 'PUMP' })], warehouses: [] }, options);
  assert.equal(ambiguous.conflicts.length, 1); assert.equal(ambiguous.conflicts[0].candidates.length, 2);
});
