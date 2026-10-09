import assert from 'node:assert/strict';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import path from 'node:path';
import { createHash } from 'node:crypto';

const root = path.resolve(import.meta.dirname, '..');
const require = createRequire(path.join(root, 'frontend/package.json'));
const ts = require('typescript');
const vue = require('vue');
const file = 'frontend/src/components/list/useDataListSummary.ts';
const source = readFileSync(path.join(root, file), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const module = { exports: {} };
vm.runInNewContext(`(function(require,module,exports){${compiled}\n})`, {})(name => name === 'vue' ? vue : require(name), module, module.exports);
const { useDataListSummary } = module.exports;
const columns = vue.ref([{ field: 'billNo' }, { field: 'qty' }, { field: 'amount' }]);
const all = Array.from({ length: 201 }, (_, index) => ({ billNo: `A221-${index}`, qty: 1, amount: 1 }));
const page = vue.ref(all.slice(0, 200));
const summary = useDataListSummary(columns, page, vue.ref(false));
const checks = [];
function check(name, run) { run(); checks.push(name); }
check('201 result rows / first page 200 totals', () => {
  assert.equal(all.length, 201);
  assert.equal(summary.listSummaryFooterValue('billNo'), '本页合计');
  assert.equal(summary.listSummaryFooterValue('qty'), '200');
  assert.equal(summary.listSummaryFooterValue('amount'), '200.00');
});
check('second page totals update rather than accumulate', () => {
  page.value = all.slice(200);
  assert.equal(summary.listSummaryFooterValue('qty'), '1');
  assert.equal(summary.listSummaryFooterValue('amount'), '1.00');
});
check('empty page clears totals', () => {
  page.value = [];
  assert.equal(summary.listSummaryFooterValue('qty'), '0');
  assert.equal(summary.listSummaryFooterValue('amount'), '0.00');
});
check('fractional and negative rows retain existing precision', () => {
  page.value = [{ qty: 1.125, amount: 2.01 }, { qty: -0.125, amount: -1.01 }];
  assert.equal(summary.listSummaryFooterValue('qty'), '1');
  assert.equal(summary.listSummaryFooterValue('amount'), '1.00');
});
const list = readFileSync(path.join(root, 'frontend/src/components/DataListPage.vue'), 'utf8');
check('visible page scope and total row count are separately labeled', () => {
  assert.match(list, /筛选结果共 \{\{ total \}\} 条，本页 \{\{ displayedRows.length \}\} 条/);
  assert.match(list, /本页合计仅统计当前页/);
});
check('pending list applies shared filter to query and export and fixes header count', () => {
  assert.match(list, /return \{ \.\.\.filters, \.\.\.pendingTodoColumnFilters\(\) \}/);
  assert.match(list, /const filters = productCategoryColumnFilters\(snapshotColumnFilters\(\)\)/);
  assert.match(list, /exportListRows\([\s\S]*?columnFilters: productCategoryColumnFilters\(snapshotColumnFilters\(\)\)/);
  assert.match(list, /!activePendingTodo.value && supportsDetailView.value/);
  assert.match(list, /activePendingTodo.value\?\.revision, documentContextRevision/);
});
const css = readFileSync(path.join(root, 'frontend/src/styles/base.css'), 'utf8');
check('category items keep content height and wrap long names/codes', () => {
  const item = css.match(/\.product-category-sidebar__item \{([^}]+)\}/)[1];
  assert.match(item, /flex: 0 0 auto/);
  assert.match(item, /white-space: normal/);
  assert.match(item, /overflow-wrap: anywhere/);
});
const result = { task: 'A221', kind: 'executed summary helper + source wiring contract (not browser layout)', checkedAt: new Date().toISOString(), passed: checks.length, checks, sourceSha256: createHash('sha256').update(source).digest('hex') };
mkdirSync(path.join(root, 'verification/a221'), { recursive: true });
writeFileSync(path.join(root, 'verification/a221/list-summary-contract.json'), JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify(result, null, 2));
