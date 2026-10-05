import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const require = createRequire(path.join(root, 'frontend/package.json'));
const ts = require('typescript');
const vue = require('vue');
const file = 'frontend/src/components/DataListPage.vue';
const baseline = process.argv.includes('--baseline');
const source = baseline ? execFileSync('git', ['show', `c4e688e3:${file}`], { cwd: root, encoding: 'utf8' }) : readFileSync(path.join(root, file), 'utf8');
const setup = source.match(/<script setup lang="ts">([\s\S]*?)<\/script>/)?.[1];
assert(setup, 'actual component setup must exist');
const ast = ts.createSourceFile(file, setup, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
const functions = new Set(['loadOperationLogPresets', 'applyOperationLogPreset', 'snapshotOperationLogQuery', 'migratePresetStatusFilter', 'normalizeOperationLogScope', 'persistOperationLogPresets', 'operationLogPresetKey', 'masterListContext', 'resetQuery', 'defaultListStatus', 'submitQuery', 'applyQueryBarDateRange']);
const functionText = ast.statements.filter(n => ts.isFunctionDeclaration(n) && functions.has(n.name?.text)).map(n => n.getText(ast));
assert.equal(functionText.length, functions.size, 'test must execute all actual named functions');
const protection = ast.statements.filter(n => !ts.isFunctionDeclaration(n) && /(?:watch\(\(\) => \[snapshotOperationLogQuery\(\)|watch\(masterListContext|onUnmounted\(\(\) =>)/.test(n.getText(ast))).map(n => n.getText(ast));
if (!baseline) assert.equal(protection.length, 3, 'actual query/context/unmount guards must be included');
const declarations = ast.statements.filter(n => ts.isVariableStatement(n) && n.declarationList.declarations.some(d => ['operationLogPresetLoadSerial', 'operationLogQueryRevision'].includes(d.name.getText(ast)))).map(n => n.getText(ast));
const filterDeclaration = ast.statements.find(n => ts.isVariableStatement(n) && n.declarationList.declarations.some(d => d.initializer && ts.isCallExpression(d.initializer) && d.initializer.expression.getText(ast) === 'useListColumnFilters'));
assert(filterDeclaration, 'actual column-filter submission callback must exist');
const filterCall = filterDeclaration.declarationList.declarations.find(d => d.initializer && ts.isCallExpression(d.initializer) && d.initializer.expression.getText(ast) === 'useListColumnFilters').initializer;
const columnSubmit = `globalThis.submitActualColumnFilter = ${filterCall.arguments[0].getText(ast)};`;
const compiled = ts.transpileModule([...declarations, ...functionText, ...protection, columnSubmit].join('\n'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText;
const keys = ['keyword', 'module', 'action', 'operator', 'targetType', 'actorType', 'scope', 'dateFrom', 'dateTo'];
const defaultPreset = { id: 'default', name: 'Default', isDefault: true, query: { keyword: 'DEFAULT', module: 'SALES', action: 'RED_REVERSE', scope: 'current' }, columnFilters: { status: { operator: '等于', value: '成功' } } };
function harness() {
  const deferred = [], hooks = [], storage = new Map();
  let reloadCount = 0;
  const props = vue.reactive({ listKey: 'operation-log-list' });
  const query = vue.reactive({ ...Object.fromEntries(keys.map(k => [k, k === 'scope' ? 'current' : ''])), status: '', page: 1, pageSize: 200 });
  const columnFilters = vue.reactive({});
  const replaceColumnFilters = next => { for (const k of Object.keys(columnFilters)) delete columnFilters[k]; Object.assign(columnFilters, next); };
  const ctx = vm.createContext({ props, query, columnFilters, replaceColumnFilters,
    snapshotColumnFilters: () => Object.fromEntries(Object.entries(columnFilters).map(([k,v]) => [k, { ...v }])),
    session: { masterDataSessionKey: vue.ref('actor-A'), accountSetId: vue.ref('tenant-A'), accountSetCode: vue.ref('') },
    isOperationLogList: vue.computed(() => props.listKey === 'operation-log-list'),
    isKitAnalysisList: vue.ref(false), canViewOperationLogPlatformScopes: vue.ref(true),
    operationLogPresets: vue.ref([]), selectedPresetId: vue.ref(''), presetName: vue.ref(''), presetMessage: vue.ref(''),
    selectedProductCategory: vue.ref(''), filtersExpanded: vue.ref(false),
    fetchListPresets: () => new Promise(resolve => deferred.push(resolve)),
    reload: () => { reloadCount += 1; },
    localStorage: { getItem: k => storage.get(k) ?? null, setItem: (k,v) => storage.set(k,v) },
    watch: vue.watch, onUnmounted: callback => hooks.push(callback)
  });
  const scope = vue.effectScope();scope.run(() => vm.runInContext(compiled, ctx));
  return { ctx, query, props, columnFilters, deferred, storage, hooks, scope,
    reloads: () => reloadCount,
    start: () => ctx.loadOperationLogPresets(true),
    respond: (i = 0, presets = [defaultPreset]) => deferred[i]({ ok: true, data: structuredClone(presets) }) };
}
const checks = [];
async function test(name, fn) { const h = harness();try { await fn(h);checks.push(name); } finally { h.scope.stop(); } }
if (baseline) {
  await test('Original default response overwrites a user keyword typed while it is pending', async h => { const p = h.start();h.query.keyword = 'USER';h.respond();await p;assert.equal(h.query.keyword, 'DEFAULT'); });
  await test('Original stale response applies after leaving and returning to the list', async h => { const p = h.start();h.props.listKey = 'sales-order-form-list';h.props.listKey = 'operation-log-list';h.respond();await p;assert.equal(h.query.keyword, 'DEFAULT'); });
} else {
  await test('Untouched query gets default and its exact column filters', async h => { const p=h.start();h.respond();await p;assert.equal(h.query.keyword,'DEFAULT');assert.equal(h.columnFilters.status.value,'成功');assert.equal(h.reloads(),1); });
  await test('Late default preserves user keyword while still loading the available presets', async h => { const p=h.start();h.query.keyword='USER';h.respond();await p;assert.equal(h.query.keyword,'USER');assert.equal(h.ctx.operationLogPresets.value.length,1);assert.equal(h.ctx.selectedPresetId.value,'');assert.equal(h.reloads(),0); });
  await test('Editing then restoring the same original value still counts as user intent', async h => { const p=h.start();h.query.keyword='USER';h.query.keyword='';h.respond();await p;assert.equal(h.query.keyword,''); });
  await test('Explicit reset protects even an otherwise untouched empty query', async h => { const p=h.start();h.ctx.resetQuery(false);h.respond();await p;assert.equal(h.query.keyword,'');assert.equal(h.reloads(),0); });
  await test('Date clear or confirmation with unchanged empty dates protects user submission', async h => { const p=h.start();h.ctx.applyQueryBarDateRange({from:'',to:''});h.respond();await p;assert.equal(h.query.keyword,'');assert.equal(h.columnFilters.status,undefined);assert.equal(h.reloads(),1); });
  await test('Column filter no-op clear or confirmation protects user submission', async h => { const p=h.start();h.ctx.submitActualColumnFilter();h.respond();await p;assert.equal(h.query.keyword,'');assert.equal(h.columnFilters.status,undefined);assert.equal(h.reloads(),1); });
  await test('Explicit query submit protects an unchanged empty filter', async h => { const p=h.start();h.ctx.submitQuery();h.respond();await p;assert.equal(h.query.keyword,'');assert.equal(h.reloads(),1); });
  await test('Manual application wins over a late default', async h => { const p=h.start();h.ctx.applyOperationLogPreset({ ...defaultPreset,id:'manual',query:{keyword:'MANUAL',scope:'current'},columnFilters:{} });h.respond();await p;assert.equal(h.query.keyword,'MANUAL');assert.equal(h.ctx.selectedPresetId.value,'manual'); });
  await test('Dates and scope typed while loading remain intact', async h => { const p=h.start();h.query.dateFrom='2026-10-05';h.query.dateTo='2026-10-06';h.query.scope='historical';h.respond();await p;assert.equal(h.query.dateFrom,'2026-10-05');assert.equal(h.query.scope,'historical');assert.equal(h.query.keyword,''); });
  await test('A column filter edit is protected', async h => { const p=h.start();h.columnFilters.targetType={operator:'等于',value:'sales_order'};h.respond();await p;assert.equal(h.columnFilters.targetType.value,'sales_order');assert.equal(h.columnFilters.status,undefined); });
  await test('Adding then removing a column filter is still protected', async h => { const p=h.start();h.columnFilters.status={operator:'等于',value:'失败'};delete h.columnFilters.status;h.respond();await p;assert.equal(h.columnFilters.status,undefined);assert.equal(h.query.keyword,''); });
  await test('The latest request wins over an earlier delayed response', async h => { const first=h.start(),second=h.start();h.respond(1,[{...defaultPreset,id:'new',query:{keyword:'NEW',scope:'current'},columnFilters:{}}]);await second;h.respond(0);await first;assert.equal(h.query.keyword,'NEW');assert.equal(h.ctx.operationLogPresets.value[0].id,'new'); });
  await test('Leaving then returning to the same list invalidates the older response', async h => { const p=h.start();h.props.listKey='sales-order-form-list';h.props.listKey='operation-log-list';h.respond();await p;assert.equal(h.query.keyword,'');assert.equal(h.ctx.operationLogPresets.value.length,0);assert.equal(h.storage.size,0); });
  await test('Account switch and return invalidates the older response', async h => { const p=h.start();h.ctx.session.accountSetId.value='tenant-B';h.ctx.session.accountSetId.value='tenant-A';h.respond();await p;assert.equal(h.query.keyword,'');assert.equal(h.storage.size,0); });
  await test('Session change invalidates the older response', async h => { const p=h.start();h.ctx.session.masterDataSessionKey.value='actor-B';h.respond();await p;assert.equal(h.ctx.operationLogPresets.value.length,0);assert.equal(h.storage.size,0); });
  await test('Unmount prevents a late response from mutating state or cache', async h => { const p=h.start();h.hooks.forEach(f=>f());h.respond();await p;assert.equal(h.ctx.operationLogPresets.value.length,0);assert.equal(h.storage.size,0); });
  await test('Failed load fallback preserves edited filters and does not submit them implicitly', async h => { const p=h.start();h.query.keyword='USER';h.deferred[0]({ok:false});await p;assert.equal(h.query.keyword,'USER');assert.equal(h.reloads(),0); });
  await test('Non-log context clears the preset UI without fetching', async h => { h.props.listKey='sales-order-form-list';h.ctx.operationLogPresets.value=[defaultPreset];await h.start();assert.equal(h.deferred.length,0);assert.equal(h.ctx.operationLogPresets.value.length,0); });
}
const result = { ok:true, mode:baseline?'baseline-reproduction':'candidate-contract', component:file, sourceSha256:createHash('sha256').update(source).digest('hex'), count:checks.length, checks, limits:['Executes extracted actual component functions and actual Vue reactivity watchers with a controlled async preset response; browser, HTTP, tenant authorization and cleanup remain separate real-gate obligations.'] };
const dir=path.join(root,'verification/a219-r3');mkdirSync(dir,{recursive:true});const out=path.join(dir,baseline?'baseline-reproduction.json':'preset-contract-02.json');writeFileSync(out,JSON.stringify(result,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify(result));
