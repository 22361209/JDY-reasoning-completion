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
function fixture(rows = []) {
  const calls = [];
  const exports = {};
  vm.runInNewContext(compiled, { exports, require(name) {
    if (name === './listApi') return { fetchListRows: async (key, query) => {
      calls.push({ key, query });
      return { ok: true, status: 200, forbidden: false, message: '', data: { rows, total: rows.length, page: query.page, pageSize: query.pageSize } };
    } };
    if (name === '../app/entryPaste') return {};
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
