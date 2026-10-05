import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import vm from 'node:vm';

// Reuse the A220 independent-form contract's real-SFC / real-Vue loader approach.
// Compile the complete wrapper setup; do not extract or replace action bodies.
const root = path.resolve(import.meta.dirname, '..');
const require = createRequire(path.join(root, 'frontend/package.json'));
const ts = require('typescript');
const vue = require('vue');
const sfc = require('@vue/compiler-sfc');
const runArg = process.argv.indexOf('--run-id');
const runId = runArg < 0 ? `scrap-wrapper-${randomUUID()}` : process.argv[runArg + 1];
assert(/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(runId || ''), 'valid --run-id required');
assert(process.argv.slice(2).every((arg, index, args) => arg === '--run-id' || args[index - 1] === '--run-id'), 'unknown argument');
const output = path.join(root, 'verification/a220', runId, 'material-scrap-source-wrapper-contract.json');
assert(!existsSync(output), 'result already exists; choose a fresh --run-id');
const wrapperFile = 'frontend/src/modules/production/material-scrap/MaterialScrapForm.vue';
const composableFile = 'frontend/src/modules/production/material-scrap/useMaterialScrapDocument.ts';
const hash = value => createHash('sha256').update(value).digest('hex');
const clone = value => JSON.parse(JSON.stringify(value));
const pins = new Map();
const compiledCache = new Map();
const mounted = new Set();
const pendingResponses = new Set();
const checks = [];
const failures = [];
const observedApiFunctions = new Set();
const rc = ['production.document.read', 'production.document.create'];
const sourceRows = [
  { id: 'MEM-SOURCE-1', billNo: 'MEM-ISSUE-1', sourceIssueLineId: 'MEM-ISSUE-LINE-1', lineNo: 1,
    productCode: 'MEM-SKU', productName: '内存材料', unit: '件', issueQty: 3, availableScrapQty: 2 },
  { id: 'MEM-SOURCE-2', billNo: 'MEM-ISSUE-2', sourceIssueLineId: 'MEM-ISSUE-LINE-2', lineNo: 1,
    productCode: 'MEM-SKU-2', productName: '另一内存材料', unit: '件', issueQty: 4, availableScrapQty: 3 }
];
function previewResult() {
  return { ok: true, message: '', data: {
    document: { billNo: '', status: 'DRAFT', sourceIssueNo: 'MEM-ISSUE-1', billDate: '2026-10-06',
      stockInStatus: 'NOT_REQUIRED', workshopCode: 'MEM-WORKSHOP', workshopName: '内存车间' },
    lines: [{ id: 'MEM-PREVIEW-LINE', sourceIssueLineId: 'MEM-ISSUE-LINE-1', lineNo: 1,
      productCode: 'MEM-SKU', productName: '内存材料', unit: '件', scrapQty: 2,
      scrapReason: '内存预览', reissueQty: 0, isStockIn: false, sourceWarehouseCode: 'MEM-WH' }]
  } };
}
function deferred() {
  let settle;
  const promise = new Promise(done => { settle = done; });
  const response = { promise, resolve(value) { pendingResponses.delete(response); settle(value); } };
  pendingResponses.add(response);
  return response;
}
function node(type, text = '') { return { type, text, props: {}, children: [], parent: null }; }
const renderer = vue.createRenderer({
  createElement: type => node(type), createText: text => node('#text', text), createComment: text => node('#comment', text),
  setText: (target, text) => { target.text = text; },
  setElementText: (target, text) => { target.text = text; target.children = []; },
  patchProp: (target, key, _previous, next) => { target.props[key] = next; },
  insert(child, parent, anchor = null) {
    if (child.parent) {
      const old = child.parent.children.indexOf(child);
      if (old >= 0) child.parent.children.splice(old, 1);
    }
    child.parent = parent;
    const at = anchor ? parent.children.indexOf(anchor) : -1;
    if (at < 0) parent.children.push(child); else parent.children.splice(at, 0, child);
  },
  remove(child) {
    if (child.parent) {
      const at = child.parent.children.indexOf(child);
      if (at >= 0) child.parent.children.splice(at, 1);
    }
    child.parent = null;
  },
  parentNode: child => child.parent,
  nextSibling: child => child.parent?.children[child.parent.children.indexOf(child) + 1] ?? null
});

function recordSource(filename) {
  const relative = path.relative(root, filename);
  const bytes = readFileSync(filename);
  const sha256 = hash(bytes);
  if (pins.has(relative)) assert.equal(sha256, pins.get(relative), 'input changed during run: ' + relative);
  else pins.set(relative, sha256);
  return bytes.toString('utf8');
}
function createLoader(api) {
  const modules = new Map();
  const inertComponent = { __esModule: true, default: vue.defineComponent({ render: () => null }) };
  const context = vm.createContext({
    console, crypto: { randomUUID }, setTimeout, clearTimeout, URL,
    window: { confirm: () => true, setTimeout, clearTimeout, open: () => { throw new Error('Unexpected window.open'); } },
    document: { querySelector: () => null, getElementById: () => null },
    fetch: () => { throw new Error('Native network forbidden'); },
    WebSocket: class { constructor() { throw new Error('WebSocket forbidden'); } },
    XMLHttpRequest: class { constructor() { throw new Error('XHR forbidden'); } }
  });
  function load(filename) {
    filename = path.resolve(filename);
    if (modules.has(filename)) return modules.get(filename).exports;
    assert(filename.startsWith(path.join(root, 'frontend/src') + path.sep), 'loader escaped source');
    const source = recordSource(filename);
    let compiled = compiledCache.get(filename);
    if (!compiled) {
      let input = source;
      if (filename.endsWith('.vue')) {
        const parsed = sfc.parse(source, { filename });
        assert.equal(parsed.errors.length, 0, 'SFC parse errors');
        assert(parsed.descriptor.scriptSetup, 'complete real setup required');
        input = sfc.compileScript(parsed.descriptor, { id: hash(source).slice(0, 12), isProd: false }).content;
      }
      const transpiled = ts.transpileModule(input, {
        fileName: filename.endsWith('.vue') ? filename + '.ts' : filename,
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
        reportDiagnostics: true
      });
      assert.equal((transpiled.diagnostics || []).filter(item => item.category === ts.DiagnosticCategory.Error).length, 0, 'transpile diagnostics');
      compiled = new vm.Script('(function(require,module,exports){\n' + transpiled.outputText + '\n})', { filename });
      compiledCache.set(filename, compiled);
    }
    const module = { exports: {} };
    modules.set(filename, module);
    const localRequire = request => {
      if (request === 'vue') return vue;
      assert(request.startsWith('.'), 'unexpected package: ' + request);
      const target = path.resolve(path.dirname(filename), request);
      if (target.endsWith('.vue')) return inertComponent;
      if (target.startsWith(path.join(root, 'frontend/src/services') + path.sep)) {
        return new Proxy({}, { get: (_object, name) => name === '__esModule' ? true
          : (...args) => api.call(String(name), args) });
      }
      return load(path.extname(target) ? target : target + '.ts');
    };
    compiled.runInContext(context)(localRequire, module, module.exports);
    return module.exports;
  }
  return { load };
}

function mount(options = {}) {
  const calls = [], queue = [], errors = [], warnings = [];
  const loader = createLoader({ call(name, args) {
    observedApiFunctions.add(name);
    calls.push({ name, args });
    assert(['fetchSelectableMaterialScrapSources', 'fetchMaterialScrapPreview'].includes(name), 'unexpected API: ' + name);
    const planned = queue.shift();
    assert(planned, 'unplanned API: ' + name);
    assert.equal(name, planned.name, 'controlled API call order');
    return Promise.resolve(planned.result);
  } });
  const session = loader.load(path.join(root, 'frontend/src/stores/session.ts')).useSessionStore();
  session.accountSetId.value = options.codeOnly ? '' : 'MEM-TENANT-A';
  session.accountSetCode.value = 'MEM-CODE-A';
  session.authenticatedUsername.value = 'memory-wrapper-actor';
  session.loginEpoch.value = 1;
  session.permissionCodes.value = [...(options.grants ?? rc)];
  const shared = loader.load(path.join(root, composableFile));
  const wrapper = loader.load(path.join(root, wrapperFile)).default;
  const externalLocked = vue.ref(false);
  const component = { ...wrapper, render: () => vue.h('actual-wrapper-setup') };
  // This parent renders reactive props exactly as a caller would. Its busy lock is
  // derived from the actual composable's sharedBusy ref, never manually toggled.
  const parent = vue.defineComponent({ setup() {
    return () => vue.h(component, {
      title: '内存材料报废', subtitle: '完整选源合同', statusClass: '',
      locked: externalLocked.value || shared.materialScrapSharedBusy.value,
      dirty: shared.materialScrapSharedDirty.value,
      accountSetKey: session.accountSetId.value || session.accountSetCode.value,
      hasPermission: session.hasPermission
    });
  } });
  const app = renderer.createApp(parent);
  app.config.errorHandler = error => errors.push(String(error));
  app.config.warnHandler = warning => warnings.push(String(warning));
  app.mount(node('root'));
  mounted.add(app);
  const instance = app._instance?.subTree.component;
  assert(instance, 'real wrapper child instance');
  const bindings = instance.setupState;
  assert.equal(typeof bindings.confirmSourceSelector, 'function', 'ordinary SFC setup handler available');
  const document = bindings.document;
  const selector = bindings.sourceSelector;
  assert(document && selector, 'actual composed instances');
  const h = {
    session, shared, bindings, document, selector, instance, externalLocked, calls, errors, warnings,
    role(grants) { session.permissionCodes.value = [...grants]; },
    plan(name, result) { queue.push({ name, result }); },
    names: () => calls.map(call => call.name),
    snapshot: () => clone({ state: document.state, dirty: shared.materialScrapSharedDirty.value }),
    async open() {
      h.plan('fetchSelectableMaterialScrapSources', { ok: true, message: '', data: clone(sourceRows) });
      await bindings.openSourceSelector(); await vue.nextTick();
      assert.equal(selector.open.value, true, 'authorized source dialog opened');
      assert.equal(selector.rows.value.length, 2, 'actual fetched source rows');
      selector.toggleRow(selector.rows.value[0], true);
      assert.equal(selector.selectedRowList.value[0]?.billNo, 'MEM-ISSUE-1', 'actual selected source');
    },
    async beginPreview() {
      const late = deferred();
      h.plan('fetchMaterialScrapPreview', late.promise);
      const pending = bindings.confirmSourceSelector();
      assert.equal(calls.at(-1)?.name, 'fetchMaterialScrapPreview', 'actual wrapper sent preview');
      assert.equal(calls.at(-1)?.args[0], 'MEM-ISSUE-1', 'only selected source requested');
      await vue.nextTick();
      assert.equal(shared.materialScrapSharedBusy.value, true, 'actual preview marks shared busy');
      assert.equal(instance.props.locked, true, 'parent rendered busy-derived locked=true');
      return { late, pending };
    },
    dispose() { if (mounted.delete(app)) app.unmount(); },
    checkClean() {
      assert.equal(queue.length, 0, 'controlled responses consumed');
      assert.deepEqual(errors, [], 'Vue errors');
      assert.deepEqual(warnings, [], 'Vue warnings');
    }
  };
  return h;
}
async function test(name, fn, options = {}) {
  const check = { name, passed: false };
  checks.push(check);
  let h;
  try {
    h = mount(options);
    await fn(h);
    h.dispose(); h.checkClean();
    check.passed = true;
  } catch (error) {
    check.error = String(error?.stack || error);
    failures.push({ name, error: check.error });
  } finally {
    if (h) h.dispose();
    for (const app of [...mounted]) { mounted.delete(app); app.unmount(); }
    // Failed assertions must not leave their controlled previews unresolved.
    for (const response of [...pendingResponses]) response.resolve({ ok: false, message: 'Contract teardown', data: [] });
    await vue.nextTick();
  }
}
function invalidate(h, mode) {
  if (mode === 'read-revoked') h.role(['production.document.create']);
  else if (mode === 'create-revoked') h.role(['production.document.read']);
  else if (mode === 'permission-ABA') { h.role(['production.document.read']); h.role(rc); }
  else if (mode === 'tenant-change') h.session.accountSetId.value = 'MEM-TENANT-B';
  else if (mode === 'tenant-ABA') { h.session.accountSetId.value = 'MEM-TENANT-B'; h.session.accountSetId.value = 'MEM-TENANT-A'; }
  else if (mode === 'session-ABA') { h.session.loginEpoch.value = 2; h.session.loginEpoch.value = 1; }
  else if (mode === 'account-code-ABA') {
    assert.equal(h.session.accountSetId.value, '', 'code-only context established before dispatch');
    h.session.accountSetCode.value = 'MEM-CODE-B'; h.session.accountSetCode.value = 'MEM-CODE-A';
  } else if (mode === 'selection-changed') h.selector.toggleRow(h.selector.rows.value[1], true);
  else if (mode === 'selection-ABA') {
    const selected = h.selector.selectedRowList.value[0];
    h.selector.toggleRow(selected, false); h.selector.toggleRow(selected, true);
  } else if (mode === 'close') h.selector.close();
  else if (mode === 'unmount') h.dispose();
  else throw new Error('unknown invalidation: ' + mode);
}

const result = {
  task: 'A220', runId, startedAt: new Date().toISOString(), status: 'RUNNING', checks, failures,
  mode: 'actual-material-scrap-wrapper-source-contract',
  provenance: {
    code: 'Complete current MaterialScrapForm setup compiled by compiler-sfc, real useMaterialScrapDocument, sourceSelectorLifecycle, session refs and documentPermissions.',
    vue: 'Actual mounted wrapper inside a reactive parent in the real Vue memory renderer; parent locked follows actual materialScrapSharedBusy.',
    replacements: ['Child visual components and template rendering', 'Two source/preview API transports with fixed controlled responses'],
    expectations: 'Fixed permission codes and source/preview fixtures, independent of production permission mapping.',
    rawCredentials: false, realNetworkCalls: 0
  },
  limits: [
    'No browser, actual template click, HTTP authorization, DB, services, backend source projection or full regression.',
    'Parent busy-lock coupling is rendered reactively; the full App component and actual lock transport are not mounted.',
    'This supplements the earlier 138 form and 13/16 lifecycle contracts, and does not replace or rewrite them.'
  ]
};
try {
  await test('RC source confirmation applies actual preview despite parent busy lock', async h => {
    await h.open();
    const { late, pending } = await h.beginPreview();
    assert.equal(h.selector.open.value, true, 'self-busy must not close current selector');
    assert.equal(h.selector.selectedRowList.value[0]?.billNo, 'MEM-ISSUE-1', 'self-busy must retain selection');
    late.resolve(previewResult()); await pending; await vue.nextTick();
    assert.equal(h.document.state.document.sourceIssueNo, 'MEM-ISSUE-1', 'actual preview applied');
    assert.equal(h.document.state.lines.length, 1, 'actual preview line installed');
    assert.equal(h.document.state.lines[0].sourceIssueLineId, 'MEM-ISSUE-LINE-1');
    assert.equal(h.shared.materialScrapSharedDirty.value, true, 'preview marks actual document dirty');
    assert.equal(h.selector.open.value, false, 'successful confirmation closes selector');
    assert.equal(h.shared.materialScrapSharedBusy.value, false, 'preview busy cleared');
    assert.equal(h.instance.props.locked, false, 'parent busy lock released');
    assert.deepEqual(h.names(), ['fetchSelectableMaterialScrapSources', 'fetchMaterialScrapPreview']);
  });

  for (const [name, grants] of [
    ['empty', []], ['R', ['production.document.read']],
    ['RA', ['production.document.read', 'production.document.audit']],
    ['RV', ['production.document.read', 'production.document.reverse']],
    ['RD', ['production.document.read', 'production.document.delete']],
    ['C-without-R', ['production.document.create']]
  ]) {
    await test(name + ' cannot dispatch source or preview', async h => {
      const before = h.snapshot();
      await h.bindings.openSourceSelector();
      await h.bindings.confirmSourceSelector(); await vue.nextTick();
      assert.deepEqual(h.names(), [], 'denied role sends neither API');
      assert.deepEqual(h.snapshot(), before, 'denied role cannot fill document');
      assert.equal(h.selector.open.value, false);
    }, { grants });
  }

  await test('C revoked after selection blocks direct confirm handler', async h => {
    await h.open(); h.role(['production.document.read']);
    const before = h.snapshot();
    await h.bindings.confirmSourceSelector(); await vue.nextTick();
    assert.deepEqual(h.names(), ['fetchSelectableMaterialScrapSources']);
    assert.deepEqual(h.snapshot(), before);
  });
  await test('external lock before confirm blocks preview dispatch', async h => {
    await h.open(); h.externalLocked.value = true; await vue.nextTick();
    await h.bindings.confirmSourceSelector();
    assert.deepEqual(h.names(), ['fetchSelectableMaterialScrapSources']);
  });

  for (const mode of ['read-revoked', 'create-revoked', 'permission-ABA', 'tenant-change', 'tenant-ABA',
    'session-ABA', 'account-code-ABA', 'selection-changed', 'selection-ABA', 'close', 'unmount']) {
    await test('Actual preview discarded after ' + mode, async h => {
      await h.open();
      const { late, pending } = await h.beginPreview();
      invalidate(h, mode); await vue.nextTick();
      const before = h.snapshot();
      late.resolve(previewResult()); await pending; await vue.nextTick();
      assert.deepEqual(h.snapshot(), before, 'late preview cannot fill document or mark dirty');
      assert.equal(h.document.state.document.sourceIssueNo, '', 'old source not applied');
      assert.equal(h.shared.materialScrapSharedBusy.value, false, 'finally releases preview busy');
      assert.deepEqual(h.names(), ['fetchSelectableMaterialScrapSources', 'fetchMaterialScrapPreview']);
    }, { codeOnly: mode === 'account-code-ABA' });
  }

  for (const mode of ['read-revoked', 'create-revoked', 'permission-ABA', 'tenant-ABA', 'session-ABA', 'account-code-ABA', 'unmount']) {
    await test('Actual wrapper source list discarded after ' + mode, async h => {
      const late = deferred();
      h.plan('fetchSelectableMaterialScrapSources', late.promise);
      const pending = h.bindings.openSourceSelector();
      assert.deepEqual(h.names(), ['fetchSelectableMaterialScrapSources']);
      invalidate(h, mode); await vue.nextTick();
      late.resolve({ ok: true, message: '', data: clone(sourceRows) });
      await pending; await vue.nextTick();
      assert.equal(h.selector.rows.value.length, 0, 'stale source list discarded');
      assert.equal(h.selector.selectedRowList.value.length, 0);
      assert.equal(h.selector.open.value, false);
      assert.equal(h.selector.loading.value, false);
    }, { codeOnly: mode === 'account-code-ABA' });
  }
  result.status = failures.length ? 'FAIL' : 'PASS';
} catch (error) {
  result.status = 'FAIL';
  failures.push({ name: 'harness execution', error: String(error?.stack || error) });
} finally {
  for (const app of [...mounted]) { mounted.delete(app); app.unmount(); }
  result.inputChanges = [...pins].filter(([file, before]) => hash(readFileSync(path.join(root, file))) !== before).map(([file]) => file);
  if (result.inputChanges.length) result.status = 'FAIL';
  result.finishedAt = new Date().toISOString();
  result.sources = [...pins].map(([file, sha256]) => ({ file, sha256 })).sort((a, b) => a.file.localeCompare(b.file));
  result.requiredProductFiles = [wrapperFile, composableFile, 'frontend/src/app/sourceSelectorLifecycle.ts', 'frontend/src/stores/session.ts', 'frontend/src/app/documentPermissions.ts'];
  for (const file of result.requiredProductFiles) {
    if (!pins.has(file)) { result.status = 'FAIL'; failures.push({ name: 'required real dependency not loaded', file }); }
  }
  result.count = checks.length;
  result.passed = checks.filter(check => check.passed).length;
  result.failed = checks.filter(check => !check.passed).length;
  result.script = { file: path.relative(root, import.meta.filename), sha256: hash(readFileSync(import.meta.filename)) };
  result.toolVersions = { node: process.version, vue: vue.version, typescript: ts.version, compilerSfc: sfc.version };
  result.observedApiFunctions = [...observedApiFunctions].sort();
  result.cleanup = { mountedAppsRemaining: mounted.size, pendingTransportResponses: pendingResponses.size };
  mkdirSync(path.dirname(output), { recursive: true });
  writeFileSync(output, JSON.stringify(result, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  console.log(JSON.stringify({ status: result.status, count: result.count, passed: result.passed, failed: result.failed, output }));
  if (result.status !== 'PASS') process.exitCode = 1;
}
