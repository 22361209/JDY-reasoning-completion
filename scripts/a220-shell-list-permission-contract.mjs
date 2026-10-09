import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import vm from 'node:vm';

// Complete, mounted SFC setup and genuine services/session/helpers. Only the
// fetch transport and visual host are controlled; no permission/action body is
// extracted, rewritten, or replaced. Template/browser behavior is a separate gate.
const root = path.resolve(import.meta.dirname, '..');
const require = createRequire(path.join(root, 'frontend/package.json'));
const ts = require('typescript'), vue = require('vue'), sfc = require('@vue/compiler-sfc');
const argv = process.argv.slice(2);
let requestedRunId;
const requestedOnlyIds = [];
for (let index = 0; index < argv.length; index += 2) {
  const option = argv[index], value = argv[index + 1];
  assert(option === '--run-id' || option === '--only', 'only --run-id and repeatable --only are accepted');
  assert(typeof value === 'string' && value.length > 0 && !value.startsWith('--'), `missing value for ${option}`);
  if (option === '--run-id') {
    assert(requestedRunId === undefined, '--run-id may appear only once');
    requestedRunId = value;
  } else {
    assert(!requestedOnlyIds.includes(value), `duplicate --only id: ${value}`);
    requestedOnlyIds.push(value);
  }
}
const runId = requestedRunId || `shell-list-${randomUUID()}`;
assert(/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(runId), 'invalid run id');
const output = path.join(root, 'verification/a220', runId, 'shell-list-permission-contract.json');
assert(!existsSync(output), 'result exists; use a fresh run id');
const hash = value => createHash('sha256').update(value).digest('hex');
const clone = value => JSON.parse(JSON.stringify(value));
const eq = (actual, expected, message) => assert.deepEqual(clone(actual), clone(expected), message);
const sourcePins = new Map(), compiled = new Map(), activeHarnesses = new Set();
const checks = [], tests = [];
const startedAt = new Date().toISOString();
const files = {
  app: 'frontend/src/app/App.vue', list: 'frontend/src/components/DataListPage.vue',
  matrix: 'frontend/src/modules/system/permission/PermissionMatrixPage.vue'
};
// Independent contract fixtures: never derive expectations from the product map.
const businesses = [
  { type: 'salesOrder', group: 'sales.order', tab: 'sales-order-form', list: 'sales-order-form-list', endpoint: '/api/sales-orders', deleteSupported: true },
  { type: 'purchaseOrder', group: 'purchase.order', tab: 'purchase-order-form', list: 'purchase-order-form-list', endpoint: '/api/purchase-orders', deleteSupported: false },
  { type: 'otherStockIn', group: 'inventory.other_stock_in', tab: 'other-in-form', list: 'other-in-form-list', endpoint: '/api/other-stock-ins', deleteSupported: false },
  { type: 'materialIssue', group: 'production.document', tab: 'material-issue-form', list: 'material-issue-form-list', endpoint: '/api/production/material-issues', deleteSupported: false }
];
// Existing business capability is independent of the new grant. These fixed
// expectations deliberately do not import the product's supported-delete set.
const roles = [
  { name: 'R', suffixes: ['read'], read: true, create: false, audit: false, reverse: false, delete: false, lock: false },
  { name: 'RC', suffixes: ['read', 'create'], read: true, create: true, audit: false, reverse: false, delete: false, lock: true },
  { name: 'RA', suffixes: ['read', 'audit'], read: true, create: false, audit: true, reverse: false, delete: false, lock: true },
  { name: 'RV', suffixes: ['read', 'reverse'], read: true, create: false, audit: false, reverse: true, delete: false, lock: true },
  { name: 'RD', suffixes: ['read', 'delete'], read: true, create: false, audit: false, reverse: false, delete: true, lock: true },
  { name: 'noR', suffixes: ['create', 'audit', 'reverse', 'delete'], read: false, create: false, audit: false, reverse: false, delete: false, lock: false },
  { name: 'empty', suffixes: [], read: false, create: false, audit: false, reverse: false, delete: false, lock: false },
  { name: 'ADMIN-empty', suffixes: [], read: false, create: false, audit: false, reverse: false, delete: false, lock: false }
];
const matrixGroups = ['sales.order', 'sales.out', 'purchase.order', 'purchase.in', 'purchase.return',
  'production.task', 'production.document', 'inventory.other_stock_in', 'inventory.other_stock_out',
  'inventory.stock_transfer', 'inventory.stock_count', 'inventory.stock_count_gain', 'inventory.stock_count_loss'];
const grants = (spec, name) => roles.find(role => role.name === name).suffixes.map(action => `${spec.group}.${action}`);
const row = (status = 'DRAFT', billNo = 'MEM-1') => ({ id: billNo, billNo, status, statusCode: status, legacy: false, closeStatus: 'OPEN', frozenStatus: 'NORMAL' });
const rows = (items = [row()]) => ({ rows: items, total: items.length });
const detail = (billNo = 'MEM-1') => ({ document: { billNo, status: 'DRAFT', billDate: '2026-10-06' }, lines: [] });
const lock = (overrides = {}) => ({ readOnly: false, canOverride: false, holderName: '', ...overrides });
const lockPath = (type, billNo = 'MEM-1') => `/api/document-locks/${type}/${billNo}`;
const listPath = key => `/api/lists/${key}`;
const roleMatrix = (permissionCodes = [], roleCode = 'MEM_ROLE') => ({
  roles: [{ code: roleCode, name: '内存角色', enabled: true, permissionCodes }],
  permissions: matrixGroups.flatMap(group => ['read', 'create', 'audit', 'reverse', 'delete'].map(action => ({
    permissionCode: `${group}.${action}`, permissionName: `${group} ${action}`, moduleName: group, enabled: true
  })))
});
function source(filename) {
  const bytes = readFileSync(filename), relative = path.relative(root, filename), sha256 = hash(bytes);
  if (sourcePins.has(relative)) assert.equal(sourcePins.get(relative), sha256, `source changed: ${relative}`);
  else sourcePins.set(relative, sha256);
  return bytes.toString('utf8');
}
source(path.join(root, 'scripts/a220-shell-list-permission-contract.mjs'));
function node(type, text = '') { return { type, text, props: {}, children: [], parent: null }; }
const renderer = vue.createRenderer({
  createElement: type => node(type), createText: text => node('#text', text), createComment: text => node('#comment', text),
  setText: (target, text) => { target.text = text; }, setElementText: (target, text) => { target.text = text; target.children = []; },
  patchProp: (target, key, _old, value) => { target.props[key] = value; },
  insert(child, parent, anchor = null) {
    if (child.parent) child.parent.children.splice(child.parent.children.indexOf(child), 1);
    child.parent = parent; const at = anchor ? parent.children.indexOf(anchor) : -1;
    if (at < 0) parent.children.push(child); else parent.children.splice(at, 0, child);
  },
  remove(child) { if (child.parent) child.parent.children.splice(child.parent.children.indexOf(child), 1); child.parent = null; },
  parentNode: child => child.parent,
  nextSibling: child => child.parent?.children[child.parent.children.indexOf(child) + 1] ?? null
});
async function flush() { for (let i = 0; i < 18; i += 1) { await Promise.resolve(); await vue.nextTick(); } }
function test(id, run) { assert(!tests.some(item => item.id === id), 'duplicate case'); tests.push({ id, run }); }

async function harness(kind, options = {}) {
  const queue = [], calls = [], transportErrors = [], vueErrors = [], warnings = [], emitted = [];
  const pending = new Set(), listeners = new Map(), timers = new Set(), downloads = [], opened = [];
  const storage = new Map(), modules = new Map();
  const h = { kind, calls, transportErrors, vueErrors, warnings, emitted, pending, queue, downloads, opened,
    plan(method, pathname, payload = {}, extra = {}) { queue.push({ method, pathname, payload, ...extra }); },
    defer() {
      let resolve; const promise = new Promise(done => { resolve = done; });
      const wait = { promise, resolve(value) { if (!pending.delete(wait)) return; resolve(value); } };
      pending.add(wait); return wait;
    },
    keys() { return calls.map(call => `${call.method} ${call.pathname}`); },
    mark() { return calls.length; },
    since(mark) { return calls.slice(mark).map(call => `${call.method} ${call.pathname}`); }
  };
  const fetchTransport = async (input, init = {}) => {
    const parsed = new URL(typeof input === 'string' ? input : input.url, 'http://memory.invalid');
    const method = (init.method || 'GET').toUpperCase();
    const call = { method, pathname: parsed.pathname, query: Object.fromEntries(parsed.searchParams), body: init.body ? JSON.parse(init.body) : null,
      owner: { sessionKey: h.session?.masterDataSessionKey.value, accountSetKey: h.session?.accountSetId.value || h.session?.accountSetCode.value } };
    calls.push(call);
    const planned = queue.shift();
    if (!planned || planned.method !== method || planned.pathname !== parsed.pathname) {
      transportErrors.push({ expected: planned ? `${planned.method} ${planned.pathname}` : null, actual: `${method} ${parsed.pathname}` });
      return response({ message: 'Unplanned memory transport' }, 403);
    }
    if (planned.body !== undefined) {
      try { eq(call.body, planned.body, 'exact request body'); } catch (error) { transportErrors.push({ body: String(error) }); }
    }
    if (planned.query !== undefined) for (const [key, value] of Object.entries(planned.query)) {
      if (call.query[key] !== value) transportErrors.push({ query: key, actual: call.query[key], expected: value });
    }
    const payload = await planned.payload;
    return response(payload, planned.status || 200, planned.csv === true);
  };
  function response(payload, status, csv = false) {
    const text = csv ? String(payload) : JSON.stringify(payload);
    return { ok: status >= 200 && status < 300, status,
      headers: new Headers(csv ? { 'content-disposition': 'attachment; filename="memory.csv"' } : {}),
      json: async () => clone(payload), text: async () => text,
      blob: async () => new Blob([text], { type: csv ? 'text/csv' : 'application/json' }) };
  }
  const localStorage = { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, String(value)), removeItem: key => storage.delete(key) };
  function addEventListener(name, fn) { const list = listeners.get(name) || new Set(); list.add(fn); listeners.set(name, list); }
  function removeEventListener(name, fn) { listeners.get(name)?.delete(fn); }
  function schedule(fn, milliseconds = 0) { const timer = setTimeout(() => { timers.delete(timer); fn(); }, milliseconds); timers.add(timer); return timer; }
  function cancel(timer) { clearTimeout(timer); timers.delete(timer); }
  class MemoryURL extends URL {
    static createObjectURL(blob) { const value = `blob:memory-${downloads.length}`; downloads.push({ value, size: blob.size }); return value; }
    static revokeObjectURL(value) { const item = downloads.find(item => item.value === value); if (item) item.revoked = true; }
  }
  const document = { querySelector: () => null, querySelectorAll: () => [], getElementById: () => null,
    createElement: () => ({ href: '', download: '', dataset: {}, click() { opened.push({ href: this.href, download: this.download }); }, remove() {} }),
    body: { appendChild() {} } };
  const window = { fetch: fetchTransport, localStorage, location: { origin: 'http://memory.invalid', reload() { throw new Error('Unexpected reload'); } },
    addEventListener, removeEventListener, dispatchEvent(event) { for (const fn of listeners.get(event.type) || []) fn(event); },
    confirm: () => true, setTimeout: schedule, clearTimeout: cancel,
    open() { throw new Error('Unexpected window.open'); }, innerWidth: 1280, innerHeight: 900 };
  const sandbox = { console, crypto: { randomUUID }, URL: MemoryURL, URLSearchParams, Blob, Headers, Request,
    window, document, localStorage, setTimeout: schedule, clearTimeout: cancel,
    requestAnimationFrame: callback => { Promise.resolve().then(() => callback(0)); return 1; }, cancelAnimationFrame() {},
    CustomEvent: class { constructor(type, init = {}) { this.type = type; this.detail = init.detail; } },
    WebSocket: class { constructor() { throw new Error('Native WebSocket forbidden'); } },
    XMLHttpRequest: class { constructor() { throw new Error('Native XHR forbidden'); } }
  };
  // A browser's unqualified fetch is window.fetch, including the real shell's interceptor.
  Object.defineProperty(sandbox, 'fetch', { get: () => window.fetch, set: value => { window.fetch = value; }, configurable: true });
  const context = vm.createContext(sandbox);
  const inertVisual = { __esModule: true, default: vue.defineComponent({ render: () => null }) };
  function load(filename) {
    filename = path.resolve(filename);
    assert(filename.startsWith(path.join(root, 'frontend/src') + path.sep), 'source loader escaped frontend');
    if (modules.has(filename)) return modules.get(filename).exports;
    const text = source(filename);
    let script = compiled.get(filename);
    if (!script) {
      let input = text;
      if (filename.endsWith('.vue')) {
        const parsed = sfc.parse(text, { filename }); eq(parsed.errors, [], 'SFC parse');
        assert(parsed.descriptor.scriptSetup, 'complete script setup required');
        input = sfc.compileScript(parsed.descriptor, { id: hash(text).slice(0, 12), isProd: false }).content;
      }
      const result = ts.transpileModule(input, { fileName: filename.endsWith('.vue') ? filename + '.ts' : filename,
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true }, reportDiagnostics: true });
      eq((result.diagnostics || []).filter(item => item.category === ts.DiagnosticCategory.Error), [], 'transpile diagnostics');
      script = new vm.Script('(function(require,module,exports){\n' + result.outputText + '\n})', { filename }); compiled.set(filename, script);
    }
    const module = { exports: {} }; modules.set(filename, module);
    script.runInContext(context)(request => {
      if (request === 'vue') return vue;
      assert(request.startsWith('.'), `unexpected import ${request}`);
      const target = path.resolve(path.dirname(filename), request);
      if (target.endsWith('.vue')) { source(target); return inertVisual; }
      return load(target.endsWith('.ts') ? target : target + '.ts');
    }, module, module.exports);
    return module.exports;
  }
  h.load = relative => load(path.join(root, relative));
  h.session = h.load('frontend/src/stores/session.ts').useSessionStore();
  h.tabs = h.load('frontend/src/stores/tabs.ts').useTabStore();
  h.session.authenticatedUsername.value = 'memory-actor-a'; h.session.loginEpoch.value = 1;
  h.session.accountSetId.value = options.codeOnly ? '' : 'MEM-TENANT-A'; h.session.accountSetCode.value = 'MEM-CODE-A';
  h.session.userRoleCode.value = options.roleCode || 'MEM_ROLE';
  h.session.permissionCodes.value = [...(options.grants || (kind === 'matrix' ? ['system.role_permission.manage'] : []))];
  h.props = vue.reactive(kind === 'list' ? { listKey: options.listKey || businesses[0].list } : {});
  if (kind === 'app') {
    h.plan('GET', '/api/system/session', { authenticated: false });
    h.plan('GET', '/api/system/account-sets', { accountSets: [] });
  } else if (kind === 'list' && options.read !== false) h.plan('GET', listPath(h.props.listKey), options.initial ?? rows());
  else if (kind === 'matrix') h.plan('GET', '/api/system/role-permissions', roleMatrix());
  const original = h.load(files[kind]).default;
  const component = { ...original, render: () => vue.h('complete-real-setup') };
  const parent = vue.defineComponent({ setup() { return () => vue.h(component, {
    ...h.props, ...(kind === 'matrix' ? { canManage: h.session.hasPermission('system.role_permission.manage') } : {}),
    onCreateDocument: payload => emitted.push(['createDocument', clone(payload)]),
    onCreateListRecord: payload => emitted.push(['createListRecord', clone(payload)]),
    onOpenDocument: payload => emitted.push(['openDocument', clone(payload)])
  }); } });
  h.app = renderer.createApp(parent);
  h.app.config.errorHandler = error => vueErrors.push(String(error)); h.app.config.warnHandler = warning => warnings.push(String(warning));
  h.unmount = () => { if (!h.unmounted) { h.unmounted = true; h.app.unmount(); } };
  h.finish = async () => {
    const pendingBeforeDrain = pending.size;
    h.unmount(); for (const wait of [...pending]) wait.resolve({}); await flush();
    const leftovers = { pendingBeforeDrain, queue: queue.length, pending: pending.size, listeners: [...listeners.values()].reduce((sum, set) => sum + set.size, 0), timers: timers.size };
    for (const timer of [...timers]) cancel(timer);
    activeHarnesses.delete(h);
    h.cleanup = leftovers;
    eq(transportErrors, [], 'no unexpected fetch, body or query'); eq(vueErrors, [], 'no Vue errors'); eq(warnings, [], 'no Vue warnings');
    eq(leftovers, { pendingBeforeDrain: 0, queue: 0, pending: 0, listeners: 0, timers: 0 }, 'all controlled resources drained without forced responses');
    return leftovers;
  };
  activeHarnesses.add(h); h.app.mount(node('root'));
  h.instance = h.app._instance?.subTree.component; assert(h.instance, 'actual SFC mounted'); h.b = h.instance.setupState;
  await flush(); return h;
}

async function withHarness(kind, options, run) {
  const h = await harness(kind, options);
  let primary, cleanupFailure, deadline;
  try {
    await Promise.race([run(h), new Promise((_resolve, reject) => {
      deadline = setTimeout(() => reject(new Error('Contract case exceeded its 5 second observation deadline')), 5000);
    })]);
    await flush();
  } catch (error) { primary = error; }
  finally {
    clearTimeout(deadline);
    try { await h.finish(); } catch (error) { cleanupFailure = error; }
  }
  const evidence = { cleanup: h.cleanup, http: h.calls };
  if (primary || cleanupFailure) {
    const error = new Error(String((primary || cleanupFailure)?.stack || primary || cleanupFailure));
    error.evidence = evidence;
    if (primary && cleanupFailure) error.cleanupError = String(cleanupFailure);
    throw error;
  }
  return evidence;
}
function tab(h, spec = businesses[0], billNo = 'MEM-1') {
  h.tabs.openTab({ id: spec.tab, title: '内存单据', module: '内存模块', kind: 'form', lockedObjectId: billNo, dirty: false });
  return h.tabs.tabs.value.find(item => item.id === spec.tab);
}
function select(h, status = 'DRAFT') { h.b.selectedRows = [row(status)]; }
const contextVariants = ['action-revoked', 'read-revoked', 'permission-ABA', 'session-ABA', 'tenant-id-ABA', 'tenant-code-ABA'];
function mutateContext(h, variant, original, spec = businesses[0], withReload = false) {
  const reload = () => { if (withReload) h.plan('GET', listPath(h.props.listKey), rows([row('DRAFT', 'MEM-NEW')])); };
  if (variant === 'action-revoked') { reload(); h.session.permissionCodes.value = [`${spec.group}.read`]; }
  else if (variant === 'read-revoked') h.session.permissionCodes.value = [];
  else if (variant === 'permission-ABA') {
    reload(); h.session.permissionCodes.value = [`${spec.group}.read`]; reload(); h.session.permissionCodes.value = [...original];
  } else if (variant === 'session-ABA') {
    reload(); h.session.authenticatedUsername.value = 'memory-actor-b'; reload(); h.session.authenticatedUsername.value = 'memory-actor-a';
  } else if (variant === 'tenant-id-ABA') {
    reload(); h.session.accountSetId.value = 'MEM-TENANT-B'; reload(); h.session.accountSetId.value = 'MEM-TENANT-A';
  } else if (variant === 'tenant-code-ABA') {
    assert.equal(h.session.accountSetId.value, '', 'code-only tenant required');
    reload(); h.session.accountSetCode.value = 'MEM-CODE-B'; reload(); h.session.accountSetCode.value = 'MEM-CODE-A';
  } else throw new Error('Unknown mutation');
}

for (const spec of businesses) for (const role of roles) test(`app/${spec.type}/${role.name}/entry-and-lock`, () => withHarness('app', {
  grants: grants(spec, role.name), roleCode: role.name === 'ADMIN-empty' ? 'ADMIN' : 'MEM_ROLE'
}, async h => {
  const mark = h.mark();
  const catalog = h.load('frontend/src/modules/catalog.ts').moduleCatalog;
  const entry = catalog.flatMap(module => module.groups.flatMap(group => group.entries)).find(entry => entry.id === spec.tab);
  assert(entry, 'real catalog entry');
  await h.b.openEntry(entry); await flush();
  assert.equal(h.tabs.tabs.value.length, role.read ? 2 : 1, 'R required to open catalog entry');
  if (role.read) assert.equal(h.tabs.activeTab.value.kind, role.create ? 'form' : 'list', 'only RC opens a blank form');
  if (role.read) {
    h.plan('GET', `${spec.endpoint}/MEM-1`, detail());
    h.plan(role.lock ? 'POST' : 'GET', lockPath(spec.type) + (role.lock ? '/acquire' : ''), lock());
  }
  await h.b.openDocumentFromList({ type: spec.type, row: row() });
  eq(h.since(mark), role.read ? [`GET ${spec.endpoint}/MEM-1`, `${role.lock ? 'POST' : 'GET'} ${lockPath(spec.type)}${role.lock ? '/acquire' : ''}`] : [], 'actual detail precedes status/acquire; no R means no fetch');
}));

for (const variant of contextVariants) test(`app/stale-status/${variant}`, () => withHarness('app', {
  grants: grants(businesses[0], 'R'), codeOnly: variant === 'tenant-code-ABA'
}, async h => {
  const target = tab(h); target.lockMessage = 'unchanged';
  const late = h.defer(), mark = h.mark(); h.plan('GET', lockPath('salesOrder'), late.promise);
  const pending = h.b.applyDocumentLock(businesses[0].tab, 'salesOrder', 'MEM-1');
  // For R-only, action-revoked still changes the actual permission array to [];
  // assigning an identical array is intentionally not an invalidation event.
  if (variant === 'action-revoked') h.session.permissionCodes.value = [];
  else if (variant === 'permission-ABA') {
    h.session.permissionCodes.value = []; h.session.permissionCodes.value = grants(businesses[0], 'R');
  } else mutateContext(h, variant, grants(businesses[0], 'R'));
  late.resolve(lock({ readOnly: true, holderName: 'late holder' }));
  assert.equal(await pending, false); assert.equal(target.lockMessage, 'unchanged');
  eq(h.since(mark), [`GET ${lockPath('salesOrder')}`], 'obsolete read never releases or acquires a lock');
}));

for (const outcome of ['owned', 'foreign', 'failure']) test(`app/stale-acquire/${outcome}`, () => withHarness('app', { grants: grants(businesses[0], 'RA') }, async h => {
  tab(h); const late = h.defer(), mark = h.mark();
  h.plan('POST', lockPath('salesOrder') + '/acquire', late.promise, outcome === 'failure' ? { status: 403 } : {});
  const pending = h.b.applyDocumentLock(businesses[0].tab, 'salesOrder', 'MEM-1');
  h.session.permissionCodes.value = grants(businesses[0], 'R');
  if (outcome === 'owned') h.plan('DELETE', lockPath('salesOrder'), lock());
  late.resolve(outcome === 'failure' ? { message: 'controlled denied' } : lock({ readOnly: outcome === 'foreign' }));
  assert.equal(await pending, false);
  eq(h.since(mark), [`POST ${lockPath('salesOrder')}/acquire`, ...(outcome === 'owned' ? [`DELETE ${lockPath('salesOrder')}`] : [])]);
}));

for (const change of ['session', 'tenant']) test(`app/stale-acquire/new-${change}-no-release`, () => withHarness('app', { grants: grants(businesses[0], 'RA') }, async h => {
  tab(h); const late = h.defer(), mark = h.mark(); h.plan('POST', lockPath('salesOrder') + '/acquire', late.promise);
  const pending = h.b.applyDocumentLock(businesses[0].tab, 'salesOrder', 'MEM-1');
  if (change === 'session') h.session.authenticatedUsername.value = 'memory-actor-b'; else h.session.accountSetId.value = 'MEM-TENANT-B';
  late.resolve(lock()); assert.equal(await pending, false);
  eq(h.since(mark), [`POST ${lockPath('salesOrder')}/acquire`], 'old acquire cannot release under new owner');
}));

test('app/newer-acquire-protects-same-bill', () => withHarness('app', { grants: grants(businesses[0], 'RA') }, async h => {
  tab(h); const one = h.defer(), two = h.defer(), mark = h.mark();
  h.plan('POST', lockPath('salesOrder') + '/acquire', one.promise);
  const first = h.b.applyDocumentLock(businesses[0].tab, 'salesOrder', 'MEM-1', h.b.captureDocumentAccess('salesOrder', 'read', 'salesOrder'));
  h.plan('POST', lockPath('salesOrder') + '/acquire', two.promise);
  const second = h.b.applyDocumentLock(businesses[0].tab, 'salesOrder', 'MEM-1', h.b.captureDocumentAccess('salesOrder', 'read', 'salesOrder'));
  two.resolve(lock()); assert.equal(await second, true); one.resolve(lock()); assert.equal(await first, false);
  eq(h.since(mark), [`POST ${lockPath('salesOrder')}/acquire`, `POST ${lockPath('salesOrder')}/acquire`], 'obsolete response cannot release newer acquisition');
}));

test('app/revoked-owner-can-close-and-release', () => withHarness('app', { grants: grants(businesses[0], 'RA') }, async h => {
  tab(h); h.session.permissionCodes.value = []; const mark = h.mark(); h.plan('DELETE', lockPath('salesOrder'), lock());
  h.tabs.closeNow(businesses[0].tab); await flush(); eq(h.since(mark), [`DELETE ${lockPath('salesOrder')}`]);
}));

for (const choice of ['R+override', 'RA', 'RA+override']) test(`app/override/${choice}`, () => withHarness('app', {
  grants: [...grants(businesses[0], choice.startsWith('RA') ? 'RA' : 'R'), ...(choice.includes('+override') ? ['document.lock.override'] : [])]
}, async h => {
  const target = tab(h); target.lockReadOnly = true; target.lockCanOverride = true;
  const allowed = choice === 'RA+override', mark = h.mark(); assert.equal(h.b.activeLockCanOverride, allowed);
  if (allowed) h.plan('POST', lockPath('salesOrder') + '/override', lock());
  await h.b.overrideActiveDocumentLock();
  eq(h.since(mark), allowed ? [`POST ${lockPath('salesOrder')}/override`] : [], 'override code never grants a business write');
}));

for (const change of ['session', 'permission-ABA', 'same-owner-page-change']) test(`app/material-scrap-release-restoration/${change}`, () => withHarness('app', {
  grants: ['production.document.read', 'production.document.create']
}, async h => {
  const spec = { tab: 'material-scrap-form' }; const target = tab(h, spec, 'MEM-OLD');
  const released = h.defer(), mark = h.mark();
  h.plan('DELETE', lockPath('materialScrap', 'MEM-OLD'), released.promise);
  let applied = 0;
  // Invoke the real replacement entry with its documented callback boundary;
  // no callback is reached when the pending release invalidates the context.
  const pending = h.b.replaceMaterialScrapTab({ nextAction: 'memory replacement', nextBillNo: 'MEM-NEXT', apply() { applied += 1; } });
  await flush(); eq(h.since(mark), [`DELETE ${lockPath('materialScrap', 'MEM-OLD')}`]);
  if (change === 'session') h.session.authenticatedUsername.value = 'memory-actor-b';
  else if (change === 'permission-ABA') {
    h.session.permissionCodes.value = []; h.session.permissionCodes.value = ['production.document.read', 'production.document.create'];
  } else { target.dirty = true; h.plan('POST', lockPath('materialScrap', 'MEM-OLD') + '/acquire', lock()); }
  released.resolve(lock()); const result = await pending;
  assert.equal(result.ok, false); assert.equal(applied, 0);
  eq(h.since(mark), [`DELETE ${lockPath('materialScrap', 'MEM-OLD')}`, ...(change === 'same-owner-page-change' ? [`POST ${lockPath('materialScrap', 'MEM-OLD')}/acquire`] : [])], 'restore only the unchanged authorized owner; never reacquire for the next identity');
}));

for (const spec of businesses) for (const role of roles) test(`list/${spec.type}/${role.name}/actions`, () => withHarness('list', {
  listKey: spec.list, grants: grants(spec, role.name), read: role.read, roleCode: role.name === 'ADMIN-empty' ? 'ADMIN' : 'MEM_ROLE'
}, async h => {
  const canDelete = role.delete && spec.deleteSupported;
  const mark = h.mark(); select(h); assert.equal(h.b.canReadCurrentList, role.read);
  assert.equal(h.b.canMaintainCurrentList, role.create); assert.equal(h.b.canBatchAudit, role.audit); assert.equal(h.b.canBatchDelete, canDelete);
  h.b.openCreateDialog(); assert.equal(h.emitted.length, role.create ? 1 : 0, 'only RC emits create');
  if (!role.audit) await h.b.submitBatchAudit(); if (!canDelete) await h.b.submitBatchDelete();
  select(h, 'AUDITED'); assert.equal(h.b.canBatchReverse, role.reverse); if (!role.reverse) await h.b.submitBatchReverse();
  eq(h.since(mark), [], 'denied direct handlers send no request');
  const action = role.audit ? '审核' : role.reverse ? '反审核' : canDelete ? '删除' : null;
  if (action) {
    select(h, role.reverse ? 'AUDITED' : 'DRAFT'); h.b.confirmAction(action); assert.equal(h.b.pendingAction, action);
    const suffix = role.audit ? '/audit' : role.reverse ? '/reverse' : '';
    const method = canDelete ? 'DELETE' : 'POST'; h.plan(method, `${spec.endpoint}/MEM-1${suffix}`, {});
    h.plan('GET', listPath(spec.list), rows([])); await h.b.submitPendingAction();
    eq(h.since(mark), [`${method} ${spec.endpoint}/MEM-1${suffix}`, `GET ${listPath(spec.list)}`], 'actual authorized batch uses exact action route then reloads');
  }
}));

for (const [role, action, status] of [['RA', '审核', 'DRAFT'], ['RV', '反审核', 'AUDITED'], ['RD', '删除', 'DRAFT']]) {
  for (const variant of contextVariants) test(`list/confirmation/${role}/${variant}`, () => withHarness('list', {
    grants: grants(businesses[0], role), codeOnly: variant === 'tenant-code-ABA'
  }, async h => {
    select(h, status); h.b.confirmAction(action); assert.equal(h.b.pendingAction, action);
    const mark = h.mark(); mutateContext(h, variant, grants(businesses[0], role), businesses[0], true);
    // Deliberately no nextTick between ABA/revocation and direct confirmation.
    await h.b.submitPendingAction(); await flush();
    assert.equal(h.b.pendingAction, ''); assert(h.calls.slice(mark).every(call => call.method === 'GET'), 'stale confirmation never writes');
  }));
}

for (const variant of ['permission-ABA', 'session-ABA', 'tenant-id-ABA', 'tenant-code-ABA']) {
  for (const operation of ['reload', 'export']) test(`list/inflight-${operation}/${variant}`, () => withHarness('list', {
    grants: grants(businesses[0], 'RA'), codeOnly: variant === 'tenant-code-ABA'
  }, async h => {
    const late = h.defer();
    h.plan('GET', listPath(businesses[0].list) + (operation === 'export' ? '/export.csv' : ''), late.promise, operation === 'export' ? { csv: true } : {});
    const pending = operation === 'reload' ? h.b.reload() : h.b.exportCurrentList();
    mutateContext(h, variant, grants(businesses[0], 'RA'), businesses[0], true); await flush();
    late.resolve(operation === 'export' ? 'billNo\nMEM-OLD\n' : rows([row('DRAFT', 'MEM-OLD')]));
    await pending; await flush(); assert(h.b.rows.every(item => item.billNo !== 'MEM-OLD'), 'old rows cannot return after ABA');
    eq(h.downloads, [], 'obsolete CSV cannot create an object URL'); eq(h.opened, [], 'obsolete CSV cannot download');
  }));
}

for (const [key, permission] of [['purchase-summary-report', 'purchase.order.read'], ['kit-analysis-list', 'production.task.read'], ['task-track-report', 'production.task.read']]) {
  for (const allow of [false, true]) test(`list/read-only-report/${key}/${allow ? 'R' : 'audit-only'}`, () => withHarness('list', {
    listKey: key, grants: [allow ? permission : permission.replace(/\.read$/, '.audit')], read: allow
  }, async h => {
    assert.equal(h.b.canReadCurrentList, allow); select(h); const mark = h.mark();
    h.b.openCreateDialog(); await h.b.submitBatchAudit(); await h.b.submitBatchReverse(); await h.b.submitBatchDelete();
    eq(h.emitted, []); eq(h.since(mark), [], 'report registration grants no actions');
  }));
}

for (const key of ['ar-receipt-form-list', 'ap-payment-form-list']) test(`list/finance-report-only/${key}`, () => withHarness('list', {
  listKey: key, grants: ['finance.report.view']
}, async h => {
  assert.equal(h.b.canReadCurrentList, true); select(h); assert.equal(h.b.canMaintainCurrentList, false);
  const mark = h.mark(); h.b.openCreateDialog(); await h.b.submitBatchAudit(); await h.b.submitBatchReverse(); await h.b.submitBatchDelete();
  eq(h.emitted, []); eq(h.since(mark), [], 'finance report reader receives no settlement writes');
}));

for (const group of matrixGroups) test(`matrix/${group}/exact-R+A`, () => withHarness('matrix', {}, async h => {
  const page = h.b.page; page.toggleRolePermission(`${group}.read`, true); page.toggleRolePermission(`${group}.audit`, true);
  const expected = [`${group}.read`, `${group}.audit`]; eq(page.rolePermissionDraft.value, expected);
  assert.equal(page.missingReadPermissions.value.length, 0);
  for (const action of ['create', 'reverse', 'delete']) assert.equal(page.rolePermissionChecked(`${group}.${action}`), false);
  const mark = h.mark(); h.plan('PUT', '/api/system/roles/MEM_ROLE/permissions', roleMatrix(expected), { body: { permissionCodes: expected } });
  await page.saveSelectedRolePermissions(); eq(h.since(mark), ['PUT /api/system/roles/MEM_ROLE/permissions']);
  eq(page.rolePermissionDraft.value, expected, 'server response does not clone C/V/D');
}));

for (const action of ['create', 'audit', 'reverse', 'delete']) test(`matrix/missing-R/${action}`, () => withHarness('matrix', {}, async h => {
  const page = h.b.page; page.toggleRolePermission(`sales.order.${action}`, true); const mark = h.mark();
  eq(page.missingReadPermissions.value, ['sales.order.read']); await page.saveSelectedRolePermissions();
  eq(h.since(mark), []); eq(page.rolePermissionDraft.value, [`sales.order.${action}`], 'read dependency blocks saving, not implicit granting');
}));

test('matrix/new-role-empty', () => withHarness('matrix', {}, async h => {
  const page = h.b.page; page.toggleRolePermission('sales.order.read', true); page.startCreateRole();
  eq(page.rolePermissionDraft.value, []); page.newRoleCode.value = 'mem_new'; page.newRoleName.value = '内存空角色';
  const mark = h.mark(); h.plan('POST', '/api/system/roles', roleMatrix([], 'MEM_NEW'), {
    body: { code: 'MEM_NEW', name: '内存空角色', permissionCodes: [] }
  });
  await page.saveSelectedRolePermissions(); eq(h.since(mark), ['POST /api/system/roles']); eq(page.rolePermissionDraft.value, []);
}));

test('matrix/revoked-management-direct-save', () => withHarness('matrix', {}, async h => {
  h.b.page.toggleRolePermission('sales.order.read', true); h.session.permissionCodes.value = []; await vue.nextTick();
  assert.equal(h.b.permissionActions.find(action => action.key === 'save').enabled, false);
  const mark = h.mark(); await h.b.page.saveSelectedRolePermissions(); eq(h.since(mark), []);
}));

// A222 additions exercise the complete current setup and real service transport
// adapters without changing any historical A220 scenario or its expectation.
for (const [name, codes] of [['empty', []], ['production-only', ['production.task.read']]]) {
  test(`a222/bom/denied/${name}`, () => withHarness('list', { listKey: 'bom-list', grants: codes, read: false }, async h => {
    assert.equal(h.b.canReadCurrentList, false); assert.equal(h.b.canMaintainCurrentList, false);
    const mark = h.mark(); await h.b.reload(); await h.b.exportCurrentList();
    h.b.openCreateDialog(); h.b.openMasterRecord({ code: 'MEM-BOM' });
    eq(h.since(mark), []); eq(h.emitted, []); eq(h.downloads, []);
  }));
}
test('a222/bom/allowed-list-and-export', () => withHarness('list', {
  listKey: 'bom-list', grants: ['master.data.manage'], initial: rows([{ code: 'MEM-BOM', status: 'DRAFT' }])
}, async h => {
  assert.equal(h.b.canReadCurrentList, true); assert.equal(h.b.canMaintainCurrentList, true);
  assert.equal(h.b.rows[0].code, 'MEM-BOM'); h.b.openMasterRecord(h.b.rows[0]);
  eq(h.emitted, [['createListRecord', { listKey: 'bom-list', row: { code: 'MEM-BOM', status: 'DRAFT' } }]]);
  h.plan('GET', listPath('bom-list') + '/export.csv', 'code\nMEM-BOM\n', { csv: true }); await h.b.exportCurrentList();
  assert.equal(h.downloads.length, 1); assert.equal(h.downloads[0].revoked, true); assert.equal(h.opened.length, 1);
}));
test('a222/bom/revoke-clears-current-data-and-handlers', () => withHarness('list', {
  listKey: 'bom-list', grants: ['master.data.manage'], initial: rows([{ code: 'MEM-BOM', status: 'DRAFT' }])
}, async h => {
  h.b.selectedRows = [h.b.rows[0]]; const mark = h.mark(); h.session.permissionCodes.value = [];
  eq(h.b.rows, []); eq(h.b.selectedRows, []); assert.equal(h.b.total, 0);
  assert.equal(h.b.canReadCurrentList, false); h.b.openMasterRecord({ code: 'MEM-BOM' }); h.b.openCreateDialog();
  await h.b.exportCurrentList(); await h.b.reload(); eq(h.since(mark), []); eq(h.emitted, []); eq(h.downloads, []);
}));
for (const operation of ['reload', 'export']) test(`a222/bom/inflight-${operation}/permission-ABA`, () => withHarness('list', {
  listKey: 'bom-list', grants: ['master.data.manage'], initial: rows([{ code: 'MEM-BOM', status: 'DRAFT' }])
}, async h => {
  const late = h.defer(); h.plan('GET', listPath('bom-list') + (operation === 'export' ? '/export.csv' : ''), late.promise, operation === 'export' ? { csv: true } : {});
  const pending = operation === 'reload' ? h.b.reload() : h.b.exportCurrentList();
  h.session.permissionCodes.value = []; eq(h.b.rows, []); eq(h.b.selectedRows, []);
  h.plan('GET', listPath('bom-list'), rows([{ code: 'MEM-NEW', status: 'DRAFT' }])); h.session.permissionCodes.value = ['master.data.manage'];
  await flush(); assert.equal(h.b.rows[0].code, 'MEM-NEW');
  late.resolve(operation === 'export' ? 'code\nMEM-OLD\n' : rows([{ code: 'MEM-OLD', status: 'DRAFT' }]));
  await pending; await flush(); assert.equal(h.b.rows[0].code, 'MEM-NEW');
  eq(h.downloads, [], 'revoked then restored grant cannot resurrect an old CSV'); eq(h.opened, []);
}));
test('a222/app/hidden-sales-quote-source-trace-no-transport', () => withHarness('app', {
  grants: ['sales.order.read', 'sales.order.create', 'sales.order.audit']
}, async h => {
  const mark = h.mark(); assert.equal(h.b.documentDeliveryPolicy('salesQuote').accessible, false);
  assert.equal(h.b.captureDocumentAccess('salesQuote')(), false);
  await h.b.openDocumentFromList({ type: 'salesQuote', row: row('DRAFT', 'MEM-QUOTE') });
  await h.b.openDocumentFromModule({ type: 'salesQuote', billNo: 'MEM-QUOTE', sourceLineNo: 1 });
  h.b.openSourceTraceWindow('salesQuote', detail('MEM-QUOTE'), 1);
  eq(h.since(mark), [], 'hidden trace sends no detail fetch or lock request'); assert.equal(h.tabs.tabs.value.length, 1);
  eq(h.downloads, [], 'hidden trace creates no HTML object URL'); eq(h.opened, []);
}));

const expectedCount = tests.length;
assert.equal(expectedCount, 143, '136 unchanged A220 scenarios plus 7 A222 boundary scenarios');
const testIds = new Set(tests.map(item => item.id));
for (const id of requestedOnlyIds) assert(testIds.has(id), `unknown exact --only id: ${id}`);
const runScope = requestedOnlyIds.length ? 'selected' : 'full';
const selectedTests = requestedOnlyIds.length ? tests.filter(item => requestedOnlyIds.includes(item.id)) : tests;
const selectedIds = selectedTests.map(item => item.id);
const selectedCount = selectedTests.length;
const cleanupErrors = [];
try {
  for (const item of selectedTests) {
    try { const evidence = await item.run(); checks.push({ id: item.id, passed: true, ...evidence }); }
    catch (error) { checks.push({ id: item.id, passed: false, error: String(error?.stack || error), cleanupError: error?.cleanupError, ...error?.evidence }); }
  }
} finally {
  for (const h of [...activeHarnesses]) {
    try { if (h.finish) await h.finish(); else { h.app?.unmount(); activeHarnesses.delete(h); } }
    catch (error) { cleanupErrors.push(String(error)); }
  }
  for (const [relative, before] of sourcePins) {
    const after = hash(readFileSync(path.join(root, relative)));
    if (after !== before) cleanupErrors.push(`Source changed during contract: ${relative}`);
  }
  const passedCount = checks.filter(check => check.passed).length;
  const passed = checks.length === selectedCount && passedCount === selectedCount && cleanupErrors.length === 0 && activeHarnesses.size === 0;
  const result = { runId, startedAt, finishedAt: new Date().toISOString(),
    runScope, expectedCount, fullExpectedCount: expectedCount, requestedOnlyIds, selectedIds, selectedCount,
    executedCount: checks.length, passedCount, passed, fullSuitePassed: runScope === 'full' && passed,
    evidenceBoundary: {
      source: 'Full actual SFC setup, real Vue watches/hooks, actual singleton session/tabs, actual permission helpers and actual documentApi/listApi/systemApi; fetch boundary only.',
      visual: 'Nested visual SFC imports and template rendering are inert. UI claims cover actual computed action state and direct handlers, not DOM, browser or backend authorization.',
      network: 'Memory-only controlled HTTP method/path/body queue. No actual network/API/database/service.',
      matrix: 'Management revocation is asserted after actual reactive parent prop propagation; same-tick session/tenant/permission ABA cases target App and DataList.'
    },
    sourcePins: [...sourcePins].map(([file, sha256]) => ({ file, sha256 })), checks,
    cleanup: { remainingHarnesses: activeHarnesses.size, errors: cleanupErrors } };
  mkdirSync(path.dirname(output), { recursive: true }); writeFileSync(output, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify({ runId, runScope, passed: result.passed, fullSuitePassed: result.fullSuitePassed,
    expectedCount, selectedCount, executedCount: checks.length, passedCount,
    selectedIds: runScope === 'selected' ? selectedIds : undefined, resultPath: output }));
  if (!result.passed) process.exitCode = 1;
}
