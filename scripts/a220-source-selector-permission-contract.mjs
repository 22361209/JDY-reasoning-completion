import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import vm from 'node:vm';

const root = path.resolve(import.meta.dirname, '..');
const require = createRequire(path.join(root, 'frontend/package.json'));
const vue = require('vue');
const ts = require('typescript');
const pins = new Map();
const hash = data => createHash('sha256').update(data).digest('hex');
const runIndex = process.argv.indexOf('--run-id');
const runId = runIndex >= 0 ? process.argv[runIndex + 1] : `source-selector-${randomUUID()}`;
assert(/^[a-zA-Z0-9_-]{1,80}$/.test(runId));
const output = path.join(root, 'verification/a220', runId, 'source-selector-permission-contract.json');
assert(!existsSync(output), 'Choose a fresh run-id; historical evidence may not be overwritten.');
const cache = new Map();
function load(relative) {
  const file = path.resolve(root, relative);
  if (cache.has(file)) return cache.get(file).exports;
  const source = readFileSync(file, 'utf8');
  pins.set(file, hash(source));
  const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
  const module = { exports: {} };
  cache.set(file, module);
  const localRequire = name => {
    if (name === 'vue') return vue;
    if (name.startsWith('.')) return load(path.resolve(path.dirname(file), name + '.ts'));
    throw new Error('Unexpected runtime dependency: ' + name);
  };
  vm.runInNewContext(`(function(require,module,exports){${compiled}\n})`, {}, { filename: file })(localRequire, module, module.exports);
  return module.exports;
}
const { useSessionStore } = load('frontend/src/stores/session.ts');
const { hasDocumentPermission } = load('frontend/src/app/documentPermissions.ts');
const { useSourceSelectorLifecycle } = load('frontend/src/app/sourceSelectorLifecycle.ts');
const renderer = vue.createRenderer({
  createElement: tag => ({ tag, children: [] }), createText: text => ({ text }), createComment: text => ({ text }),
  insert: (child, parent) => { child.parent = parent; parent.children.push(child); }, remove: child => {
    if (child.parent) child.parent.children = child.parent.children.filter(item => item !== child);
  }, setText: (node, text) => { node.text = text; }, setElementText: (node, text) => { node.text = text; },
  parentNode: node => node.parent, nextSibling: () => null, patchProp: () => {}, querySelector: () => null,
  setScopeId: () => {}, insertStaticContent: () => { throw new Error('Unexpected template/static content'); }
});
const session = useSessionStore();
const startedAt = new Date().toISOString();
const checks = [];
const mounted = new Set();
const rows = [{ id: 'source-1', qty: '10.000000000001', unitPrice: '12.50' }];
function harness(grants) {
  session.authenticatedUsername.value = "MEM-A220";
  session.loginEpoch.value = 1;
  session.accountSetId.value = "MEM-TENANT-A";
  session.accountSetCode.value = "MEM-A";
  session.permissionCodes.value = grants;
  const context = vue.ref('tenant-A/document-1/customer-1');
  let calls = 0;
  let response = Promise.resolve({ ok: true, message: '', data: rows });
  let selector;
  const app = renderer.createApp({ setup() {
    selector = useSourceSelectorLifecycle({
      rowKey: row => row.id, canUse: () => hasDocumentPermission(session.hasPermission, 'salesOrder', 'create'),
      contextKey: () => context.value, fetchRows: () => { calls += 1; return response; },
      emptyMessage: 'empty', loadErrorMessage: 'error', formatQty: String
    });
    return () => vue.h('div');
  } });
  app.mount({ children: [] }); mounted.add(app);
  return { selector, context, get calls() { return calls; }, respond: next => { response = next; },
    dispose: () => { if (mounted.delete(app)) app.unmount(); } };
}
const query = { keyword: '', columnFilters: {} };
const rc = ['sales.order.read', 'sales.order.create'];
async function test(name, grants, fn) {
  const h = harness(grants);
  try { await fn(h); checks.push({ name, passed: true }); }
  catch (error) { checks.push({ name, passed: false, error: String(error.stack || error) }); }
  finally { h.dispose(); }
}
for (const [name, grants] of [ ['empty', []], ['read', ['sales.order.read']], ['audit', ['sales.order.read', 'sales.order.audit']], ['create-without-read', ['sales.order.create']] ]) {
  await test(name + ' cannot read fixed source or select', grants, async h => {
    await h.selector.openAndLoad(query); await h.selector.load(query); h.selector.toggleRow(rows[0], true);
    assert.equal(h.calls, 0); assert.equal(h.selector.open.value, false); assert.equal(h.selector.selectedRowList.value.length, 0);
  });
}
await test('RC loads exact source values and selection', rc, async h => {
  assert.equal(await h.selector.openAndLoad(query), true); assert.equal(h.calls, 1);
  assert.equal(h.selector.rows.value[0].qty, '10.000000000001');
  h.selector.toggleRow(rows[0], true); assert.equal(h.selector.selectedRowList.value.length, 1);
  assert.equal(h.selector.captureContext()(), true);
});
for (const mode of ['revoke', 'permission-ABA', 'tenant-ABA', 'session-ABA', 'account-id-ABA', 'account-code-ABA', 'unmount', 'close']) {
  await test('Late source response discarded after ' + mode, rc, async h => {
    if (mode === 'account-code-ABA') session.accountSetId.value = '';
    let resolve;
    h.respond(new Promise(done => { resolve = done; }));
    const pending = h.selector.openAndLoad(query); assert.equal(h.calls, 1);
    if (mode === 'revoke' || mode === 'permission-ABA') session.permissionCodes.value = ['sales.order.read'];
    if (mode === 'permission-ABA') session.permissionCodes.value = rc;
    if (mode === 'tenant-ABA') { h.context.value = 'tenant-B/document-1/customer-1'; h.context.value = 'tenant-A/document-1/customer-1'; }
    if (mode === 'session-ABA') { session.loginEpoch.value = 2; session.loginEpoch.value = 1; }
    if (mode === 'account-id-ABA') { session.accountSetId.value = 'MEM-TENANT-B'; session.accountSetId.value = 'MEM-TENANT-A'; }
    if (mode === 'account-code-ABA') { session.accountSetCode.value = 'MEM-B'; session.accountSetCode.value = 'MEM-A'; }
    if (mode === 'unmount') h.dispose();
    if (mode === 'close') h.selector.close();
    resolve({ ok: true, message: '', data: rows });
    assert.equal(await pending, false); assert.equal(h.selector.rows.value.length, 0);
    assert.equal(h.selector.open.value, false); assert.equal(h.selector.loading.value, false);
  });
}
for (const mode of ['revoke', 'selection-changed', 'context-ABA']) {
  await test('Preview confirmation invalid after ' + mode, rc, async h => {
    await h.selector.openAndLoad(query); h.selector.toggleRow(rows[0], true);
    const current = h.selector.captureContext(); assert.equal(current(), true);
    if (mode === 'revoke') session.permissionCodes.value = ['sales.order.read'];
    if (mode === 'selection-changed') h.selector.toggleRow(rows[0], false);
    if (mode === 'context-ABA') { h.context.value = 'tenant-A/document-2/customer-1'; h.context.value = 'tenant-A/document-1/customer-1'; }
    assert.equal(current(), false);
  });
}
const inputChanges = [...pins].filter(([file, before]) => hash(readFileSync(file)) !== before).map(([file]) => path.relative(root, file));
const result = { task: 'A220', runId, startedAt, finishedAt: new Date().toISOString(),
  status: checks.every(item => item.passed) && inputChanges.length === 0 ? 'PASS' : 'FAIL',
  count: checks.length, passed: checks.filter(item => item.passed).length, checks, inputChanges,
  sources: [...pins].map(([file, sha256]) => ({ file: path.relative(root, file), sha256 })),
  scriptSha256: hash(readFileSync(import.meta.filename)), cleanup: { mountedAppsRemaining: mounted.size },
  boundary: 'Actual Vue, session, permission helper and source lifecycle; synthetic source transport only. No browser/HTTP/DB or wrapper-template coverage.' };
mkdirSync(path.dirname(output), { recursive: true });
writeFileSync(output, JSON.stringify(result, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
console.log(JSON.stringify({ status: result.status, count: result.count, passed: result.passed, output }));
if (result.status !== 'PASS') process.exitCode = 1;
