import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import vm from 'node:vm';
import { buildDeliveryEntryPolicies, renderDeliveryEntryPolicies } from './helpers/delivery-entry-policy.mjs';

// Offline A222 contract. Full notice/search SFCs use their actual compiled templates.
// App navigation functions/computed values and its notice template fragment execute
// unchanged; the surrounding business pages are deliberately not claimed as mounted.
const root = path.resolve(import.meta.dirname, '..');
const require = createRequire(path.join(root, 'frontend/package.json'));
const ts = require('typescript'), vue = require('vue'), sfc = require('@vue/compiler-sfc');
const frontend = file => path.join(root, 'frontend/src', file);
const checks = [], sources = new Map(), mounted = new Set();
const hash = value => createHash('sha256').update(value).digest('hex');
const clone = value => JSON.parse(JSON.stringify(value));
const eq = (actual, expected, label) => assert.deepEqual(clone(actual), clone(expected), label);
function source(file) {
  const bytes = readFileSync(file), key = path.relative(root, file), sha = hash(bytes);
  if (sources.has(key)) assert.equal(sha, sources.get(key), `source changed during contract: ${key}`);
  else sources.set(key, sha);
  return bytes.toString('utf8');
}
const json = file => JSON.parse(source(path.join(root, file)));
async function test(name, run) { await run(); checks.push(name); }
const tick = async () => { await Promise.resolve(); await vue.nextTick(); await Promise.resolve(); };
const deniedNetwork = () => { throw new Error('This contract forbids network access'); };
function loader() {
  const cache = new Map();
  const context = vm.createContext({ console, fetch: deniedNetwork,
    WebSocket: class { constructor() { deniedNetwork(); } }, XMLHttpRequest: class { constructor() { deniedNetwork(); } } });
  function load(file) {
    file = path.resolve(file);
    assert(file.startsWith(frontend('') + path.sep), 'loader is frontend-source scoped');
    assert(!file.startsWith(frontend('services') + path.sep), 'no service transport may be loaded');
    if (cache.has(file)) return cache.get(file).exports;
    const original = source(file);
    let input = original;
    if (file.endsWith('.vue')) {
      const parsed = sfc.parse(original, { filename: file });
      eq(parsed.errors, [], 'SFC parse');
      input = sfc.compileScript(parsed.descriptor, { id: hash(original).slice(0, 12), inlineTemplate: true }).content;
    }
    const result = ts.transpileModule(input, { fileName: file + '.ts', reportDiagnostics: true,
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true } });
    eq((result.diagnostics || []).filter(item => item.category === ts.DiagnosticCategory.Error), [], 'TS transpile');
    const module = { exports: {} }; cache.set(file, module);
    const localRequire = id => {
      if (id === 'vue') return vue;
      assert(id.startsWith('.'), `unexpected dependency: ${id}`);
      const target = path.resolve(path.dirname(file), id);
      if (id.endsWith('.vue')) return { default: { render: () => null } }; // Registry handles only; never mounted.
      return load(target.endsWith('.ts') ? target : target + '.ts');
    };
    new vm.Script('(function(require,module,exports){\n' + result.outputText + '\n})', { filename: file })
      .runInContext(context)(localRequire, module, module.exports);
    return module.exports;
  }
  return load;
}
function node(type, text = '') { return { type, text, props: {}, children: [], parent: null }; }
const renderer = vue.createRenderer({
  createElement: type => node(type), createText: text => node('#text', text), createComment: text => node('#comment', text),
  setText: (target, text) => { target.text = text; },
  setElementText: (target, text) => { target.text = text; target.children = []; },
  patchProp: (target, key, _previous, next) => { target.props[key] = next; },
  insert(child, parent, anchor = null) {
    if (child.parent) { const at = child.parent.children.indexOf(child); if (at >= 0) child.parent.children.splice(at, 1); }
    child.parent = parent; const at = anchor ? parent.children.indexOf(anchor) : -1;
    if (at < 0) parent.children.push(child); else parent.children.splice(at, 0, child);
  },
  remove(child) { if (child.parent) { const at = child.parent.children.indexOf(child); if (at >= 0) child.parent.children.splice(at, 1); } child.parent = null; },
  parentNode: child => child.parent,
  nextSibling: child => child.parent?.children[child.parent.children.indexOf(child) + 1] ?? null
});
function mount(component) {
  const container = node('root'), errors = [], warnings = [], app = renderer.createApp(component);
  app.config.errorHandler = error => errors.push(String(error)); app.config.warnHandler = warning => warnings.push(String(warning));
  app.mount(container); mounted.add(app);
  return { container, check() { eq(errors, [], 'mounted errors'); eq(warnings, [], 'mounted warnings'); },
    stop() { app.unmount(); mounted.delete(app); } };
}
function descendants(target) { return [target, ...target.children.flatMap(descendants)]; }
function textOf(target) { return target.type === '#comment' ? '' : target.text + target.children.map(textOf).join(''); }
function byId(target, id) { return descendants(target).find(item => item.props['data-testid'] === id); }
function elements(target, type) { return descendants(target).filter(item => item.type === type); }
const load = loader();
const policy = load(frontend('app/deliveryEntryPolicy.ts'));
const generated = load(frontend('app/deliveryEntryPolicy.generated.ts')).deliveryEntryPolicies;
const catalog = load(frontend('modules/catalog.ts')).moduleCatalog;
const entries = catalog.flatMap(module => module.groups.flatMap(group => group.entries));
const navigation = load(frontend('modules/shell/homeNavigation.ts'));
const permissions = load(frontend('app/documentPermissions.ts'));
const noticeComponent = load(frontend('components/CapabilityBoundaryNotice.vue')).default;
const searchComponent = load(frontend('modules/shell/HomeFeatureSearch.vue')).default;
const status = json('config/feature-delivery-status.json'), scope = json('config/effective-feature-scope.json');
source(path.join(root, 'scripts/helpers/delivery-entry-policy.mjs'));
source(path.join(root, 'scripts/generate-delivery-entry-policy.mjs'));
const projected = buildDeliveryEntryPolicies(status, scope);

await test('Generated TS is byte-exact to the actual status/effective-scope projection', () => {
  assert.equal(source(frontend('app/deliveryEntryPolicy.generated.ts')), renderDeliveryEntryPolicies(projected));
  eq(generated, projected);
  for (const value of Object.values(projected)) eq(Object.keys(value).sort(), ['accessible', 'decision', 'exposure', 'featureId', 'label', 'notice']);
});
await test('Every actual catalog entry has exactly one scope owner or explicit exception', () => {
  for (const entry of entries) {
    const owners = status.features.filter(feature => feature.catalogEntryIds.includes(entry.id));
    const exceptions = status.catalogExceptions.filter(item => item.catalogEntryId === entry.id);
    assert.equal(owners.length + exceptions.length, 1, entry.id);
    assert(Object.hasOwn(projected, entry.id), entry.id);
  }
});
function projectionFixture({ decision = 'build', exposure = 'hold', runtime, exception } = {}) {
  return buildDeliveryEntryPolicies({ features: exception ? [] : [{ id: 'FIXED', catalogEntryIds: ['fixed-entry'], exposure, ...(runtime ? { runtime } : {}) }],
    catalogExceptions: exception ? [{ catalogEntryId: 'fixed-entry', disposition: exception.disposition, runtime: exception.runtime }] : [] },
  { features: [{ id: 'FIXED', decision }] })['fixed-entry'];
}
await test('Hold is closed unless approved scope explicitly grants a visible limited trial', () => {
  assert.equal(projectionFixture().accessible, false);
  for (const access of ['support', 'legacy_trial', 'unknown', 'hidden']) assert.equal(projectionFixture({ runtime: { access, label: 'L', notice: 'N' } }).accessible, false);
  const runtime = { access: 'limited_trial', label: '有限试用', notice: '固定能力边界' };
  for (const decision of ['build', 'simple']) assert.equal(projectionFixture({ decision, runtime }).accessible, true);
  for (const runtime of [{ access: 'limited_trial' }, { access: 'limited_trial', label: 'L' }, { access: 'limited_trial', notice: 'N' }]) {
    assert.throws(() => projectionFixture({ runtime }), /visible boundary/);
  }
});
await test('Deferred/excluded/unknown decisions and hidden/deferred/unknown exposure fail closed', () => {
  for (const decision of ['defer', 'deferred', 'exclude', 'unknown', '']) {
    assert.equal(projectionFixture({ decision, exposure: 'published' }).accessible, false);
    assert.equal(projectionFixture({ decision, runtime: { access: 'limited_trial', label: 'L', notice: 'N' } }).accessible, false);
  }
  for (const exposure of ['hidden', 'deferred', 'unknown', '']) assert.equal(projectionFixture({ exposure, runtime: { access: 'limited_trial', label: 'L', notice: 'N' } }).accessible, false);
  assert.equal(projectionFixture({ exposure: 'published' }).accessible, true);
});
await test('Support/legacy exceptions need explicit visible metadata; hidden exceptions stay closed', () => {
  for (const access of ['support', 'legacy_trial']) {
    assert.equal(projectionFixture({ exception: { disposition: 'fixed-exception', runtime: { access, label: '固定标签', notice: '固定说明' } } }).accessible, true);
    assert.throws(() => projectionFixture({ exception: { disposition: 'fixed-exception', runtime: { access } } }), /visible boundary/);
  }
  assert.equal(projectionFixture({ exception: { disposition: 'fixed-exception', runtime: { access: 'hidden' } } }).accessible, false);
  for (const runtime of [undefined, { access: 'unknown' }, { access: 'limited_trial', label: 'L', notice: 'N' }]) {
    assert.throws(() => projectionFixture({ exception: { disposition: 'fixed-exception', runtime } }), /explicit runtime disposition/);
  }
});
await test('Missing effective scope and duplicate owners cannot produce runtime policy', () => {
  const input = { features: [{ id: 'FIXED', catalogEntryIds: ['same'], exposure: 'published' }], catalogExceptions: [] };
  assert.throws(() => buildDeliveryEntryPolicies(input, { features: [] }), /Missing effective scope/);
  input.features[0].catalogEntryIds.push('same');
  assert.throws(() => buildDeliveryEntryPolicies(input, { features: [{ id: 'FIXED', decision: 'build' }] }), /Duplicate delivery owner/);
});
await test('Actual BOM/return/kit hold and actual support/legacy dispositions remain explicit', () => {
  for (const [id, feature] of [['bom-list', 'F011'], ['material-return-form', 'F058'], ['kit-analysis-list', 'F066']]) {
    assert.equal(policy.deliveryPolicyForEntry(id).featureId, feature); assert.equal(policy.deliveryPolicyForEntry(id).exposure, 'hold');
    assert.equal(policy.isDeliveryEntryAccessible(id), true); assert.equal(policy.deliveryEntryLabel(id), '有限试用');
  }
  assert.equal(policy.deliveryPolicyForEntry('sales-quote-form').exposure, 'hold');
  assert.equal(policy.isDeliveryEntryAccessible('sales-quote-form'), false);
  for (const id of ['account-set-settings', 'opening-stock-settings', 'notification-provider-settings']) assert.equal(policy.deliveryEntryLabel(id), '支撑功能');
  for (const id of ['delivery-notice-form', 'outsourcing-scrap-list']) assert.equal(policy.deliveryEntryLabel(id), '范围待确认');
  for (const id of ['quick-sales-shell', 'quick-purchase-shell', 'unknown-entry', 'unknown-form', 'unknown-form-list']) assert.equal(policy.isDeliveryEntryAccessible(id), false);
});
const aliases = [
  ['bom-form', 'bom-list'], ['material-return-form-list', 'material-return-form'],
  ['purchase-order-form-list', 'purchase-order-form'], ['sales-order-form-list', 'sales-order-form'],
  ['production-task-form-list', 'production-task-form'], ['delivery-notice-form-list', 'delivery-notice-form'],
  ['production-plan-form', 'production-plan-list'], ['purchase-plan-form', 'purchase-plan-list'],
  ['purchase-requisition-form', 'purchase-requisition-list'], ['outsourcing-scrap-form', 'outsourcing-scrap-list']
];
await test('Actual form/query aliases retain exactly the owner policy and trial label', () => {
  for (const [alias, owner] of aliases) {
    assert.equal(policy.deliveryCatalogEntryId(alias), owner, alias);
    eq(policy.deliveryPolicyForEntry(alias), policy.deliveryPolicyForEntry(owner), alias);
    assert.equal(policy.deliveryEntryLabel(alias), policy.deliveryEntryLabel(owner));
  }
});

const appFile = frontend('app/App.vue'), appSource = source(appFile);
const parsedApp = sfc.parse(appSource, { filename: appFile });
assert.equal(parsedApp.errors.length, 0);
const ast = ts.createSourceFile(appFile, parsedApp.descriptor.scriptSetup.content, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
const functionNames = new Set(['canOpenEntry', 'openEntry', 'openHomeSearchEntry', 'openQueryEntry', 'openCreateListRecord',
  'documentPermissionTypeByTabId', 'documentTypeByListTabId', 'documentTypeByFormTabId']);
const variableNames = new Set(['activeDocumentReadAllowed', 'activeEntryGroups', 'activeModule', 'homeQuickGroups', 'homeSearchGroups', 'pendingTodosByList']);
const actual = [], foundFunctions = new Set(), foundVariables = new Set();
for (const statement of ast.statements) {
  if (ts.isFunctionDeclaration(statement) && functionNames.has(statement.name?.text)) { actual.push(statement.getText(ast)); foundFunctions.add(statement.name.text); }
  if (ts.isVariableStatement(statement)) for (const declaration of statement.declarationList.declarations) {
    const name = declaration.name.getText(ast);
    if (variableNames.has(name) || name.endsWith('TabId') && declaration.initializer && ts.isStringLiteral(declaration.initializer)) {
      actual.push(`const ${declaration.getText(ast)};`); foundVariables.add(name);
    }
  }
}
for (const name of functionNames) assert(foundFunctions.has(name), `actual App function missing: ${name}`);
for (const name of variableNames) assert(foundVariables.has(name), `actual App computed missing: ${name}`);
actual.push(`globalThis.result = { ${[...functionNames, ...variableNames].join(', ')} };`);
const appJs = ts.transpileModule(actual.join('\n'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText;
function appHarness(codes = []) {
  const isolated = loader(), tabs = isolated(frontend('stores/tabs.ts')).useTabStore(), session = isolated(frontend('stores/session.ts')).useSessionStore();
  session.authenticatedUsername.value = 'MEM-A222'; session.accountSetId.value = 'MEM-TENANT'; session.permissionCodes.value = codes;
  const callbacks = [], activeModuleName = vue.ref(catalog[0].name), keyword = vue.ref(''), isAuthenticated = vue.ref(true), accountSetSwitching = vue.ref(false);
  const context = vm.createContext({ ...vue, ...policy, ...navigation, ...permissions, tabs, session,
    typedModuleCatalog: catalog, visibleModules: catalog, activeModuleName, keyword, isAuthenticated, accountSetSwitching,
    stockAlertListEntry: { id: 'stock-alert-list' }, stockAlertProductContext: vue.ref(null), modulePanelOpen: vue.ref(false), suppressNavigationUntil: vue.ref(0),
    isSettlementFormTabId: id => ['ar-receipt-form', 'ap-payment-form'].includes(id), confirmDirtyTabReplacement: () => true,
    startNewModuleDocument: id => callbacks.push(['new', id]), loadPrintTemplates: () => {},
    documentAppUnmounted: false, documentPermissionRevision: 0,
    createListRecordTarget: key => key === 'bom-list' ? { tabId: 'bom-form', title: 'BOM', module: '生产管理', open: (row, mode) => callbacks.push(['bom-open', row, mode]) } : null,
    captureDocumentAccess: () => { throw new Error('Only BOM list-create is exercised here'); }, markActiveDirty: () => callbacks.push(['dirty']),
    openNewMaterialScrapDocument: async () => ({ ok: true })
  });
  const scope = vue.effectScope(); scope.run(() => vm.runInContext(appJs, context));
  return { ...context.result, session, tabs, callbacks, keyword, isAuthenticated, accountSetSwitching, activeModuleName, stop: () => scope.stop() };
}
async function appTest(name, codes, run) { await test(name, async () => { const h = appHarness(codes); try { await run(h); } finally { h.stop(); } }); }
const bomEntry = entries.find(entry => entry.id === 'bom-list');
await appTest('Actual App BOM menu/search/direct-list guard requires master.data.manage', ['production.task.read'], async h => {
  assert.equal(bomEntry.permission, 'master.data.manage'); h.keyword.value = 'BOM'; assert.equal(h.homeSearchGroups.value.length, 0);
  for (const input of [bomEntry, { ...bomEntry, permission: undefined }, { ...bomEntry, permission: 'production.task.read', permissions: ['production.task.read'] }, { ...bomEntry, id: 'bom-form', mode: 'form' }]) {
    assert.equal(h.canOpenEntry(input), false); await h.openEntry(input); assert.equal(h.tabs.activeTabId.value, 'home');
  }
  for (const id of ['bom-list', 'bom-form']) { h.tabs.openTab({ id, title: 'BOM', module: '生产管理', kind: id.endsWith('form') ? 'form' : 'list' }); assert.equal(h.activeDocumentReadAllowed.value, false); }
});
await appTest('Actual BOM allowed navigation and permission revocation update the rendered read guard', ['master.data.manage'], async h => {
  assert.equal(h.canOpenEntry(bomEntry), true); await h.openEntry(bomEntry); assert.equal(h.tabs.activeTabId.value, 'bom-list'); assert.equal(h.activeDocumentReadAllowed.value, true);
  h.keyword.value = 'BOM'; assert.equal(h.homeSearchGroups.value[0].entries[0].id, 'bom-list');
  h.session.permissionCodes.value = []; assert.equal(h.activeDocumentReadAllowed.value, false); assert.equal(h.homeSearchGroups.value.length, 0);
});
await appTest('Actual BOM list new/existing/copy paths recheck permission before opening the form', [], async h => {
  for (const payload of [{ listKey: 'bom-list' }, { listKey: 'bom-list', row: { code: 'MEM-BOM' } }, { listKey: 'bom-list', row: { code: 'MEM-BOM' }, mode: 'copy' }]) {
    await h.openCreateListRecord(payload); assert.equal(h.tabs.activeTabId.value, 'home'); eq(h.callbacks, []);
  }
  h.session.permissionCodes.value = ['master.data.manage'];
  await h.openCreateListRecord({ listKey: 'bom-list', row: { code: 'MEM-BOM' } }); assert.equal(h.tabs.activeTabId.value, 'bom-form'); assert.equal(h.callbacks.filter(item => item[0] === 'bom-open').length, 1);
  h.callbacks.length = 0; const pendingOpen = h.openCreateListRecord({ listKey: 'bom-list' }); h.session.permissionCodes.value = []; await pendingOpen;
  eq(h.callbacks, []); assert.equal(h.activeDocumentReadAllowed.value, false);
});
await appTest('Actual form/list alias navigation retains canonical owner permissions', ['purchase.order.read'], async h => {
  const owner = entries.find(entry => entry.id === 'purchase-order-form');
  await h.openEntry({ ...owner, id: 'purchase-order-form-list', mode: 'list', permission: undefined });
  assert.equal(h.tabs.activeTabId.value, 'purchase-order-form-list');
  h.tabs.closeBusinessTabsForAccountSwitch(); h.session.permissionCodes.value = [];
  await h.openEntry({ ...owner, id: 'purchase-order-form-list', mode: 'list', permission: undefined }); assert.equal(h.tabs.activeTabId.value, 'home');
});
const allCodes = [...new Set(entries.flatMap(entry => entry.permissions || (entry.permission ? [entry.permission] : [])))];
await appTest('Actual module menu/search/direct guard have identical availability for every catalog entry', allCodes, async h => {
  for (const module of catalog) {
    h.activeModuleName.value = module.name;
    const menuIds = h.activeEntryGroups.value.flatMap(group => group.entries.map(entry => entry.id));
    for (const entry of module.groups.flatMap(group => group.entries)) {
      h.keyword.value = entry.id;
      const searchable = h.homeSearchGroups.value.some(group => group.entries.some(item => item.id === entry.id));
      const expected = policy.isDeliveryEntryAccessible(entry.id) && navigation.isImplementedHomeEntry(entry);
      assert.equal(h.canOpenEntry(entry), expected, entry.id); assert.equal(menuIds.includes(entry.id), expected, entry.id); assert.equal(searchable, expected, entry.id);
    }
  }
  const unavailable = ['quick-sales-shell', 'quick-purchase-shell', 'sales-quote-form', 'unknown-route'];
  for (const id of unavailable) { await h.openEntry({ id, label: id, module: '测试', mode: id.includes('shell') ? 'shell' : 'form' }); assert.equal(h.tabs.activeTabId.value, 'home'); }
  const quickIds = h.homeQuickGroups.value.flatMap(group => group.entries.map(entry => entry.id));
  for (const id of unavailable) assert(!quickIds.includes(id), id);
});
await appTest('A stale trial search result cannot open after permission removal/logout/account switch', ['master.data.manage'], async h => {
  for (const mutate of [() => { h.session.permissionCodes.value = []; }, () => { h.isAuthenticated.value = false; }, () => { h.accountSetSwitching.value = true; }]) {
    h.session.permissionCodes.value = ['master.data.manage']; h.isAuthenticated.value = true; h.accountSetSwitching.value = false; h.keyword.value = 'BOM';
    const entry = h.homeSearchGroups.value[0].entries[0]; mutate(); h.openHomeSearchEntry(entry); await tick(); assert.equal(h.tabs.activeTabId.value, 'home');
  }
});

function templateNodes(ast) { return [ast, ...(ast.children || []).flatMap(templateNodes)]; }
const noticeNodes = templateNodes(parsedApp.descriptor.template.ast).filter(item => item.tag === 'CapabilityBoundaryNotice');
assert.equal(noticeNodes.length, 1, 'exactly one shared App capability boundary');
const noticeFragment = noticeNodes[0].loc.source;
const fragmentRenderCode = require('@vue/compiler-dom').compile(noticeFragment, { mode: 'function', prefixIdentifiers: true }).code;
const fragmentRender = new vm.Script('(function(Vue){' + fragmentRenderCode + '})').runInNewContext()(vue);
function mountAppBoundary(h) { return mount({ components: { CapabilityBoundaryNotice: noticeComponent }, setup: () => ({ tabs: h.tabs, activeDocumentReadAllowed: h.activeDocumentReadAllowed }), render: fragmentRender }); }
await test('Mounted actual App notice fragment renders BOM list/form and return blank/existing routes', async () => {
  const h = appHarness(['master.data.manage', 'production.document.read']), mountedBoundary = mountAppBoundary(h);
  try {
    for (const route of [
      { id: 'bom-list', kind: 'list' }, { id: 'bom-form', kind: 'form', dirty: true }, { id: 'bom-form', kind: 'form', dirty: false },
      { id: 'material-return-form', kind: 'form', dirty: true }, { id: 'material-return-form', kind: 'form', dirty: false },
      { id: 'material-return-form-list', kind: 'list' }
    ]) {
      h.tabs.closeBusinessTabsForAccountSwitch(); h.tabs.openTab({ ...route, title: '内存路由', module: '生产管理' }); await tick();
      const notice = byId(mountedBoundary.container, `capability-boundary-${route.id}`); assert(notice, JSON.stringify(route));
      assert.equal(notice.props.role, 'note'); assert.match(textOf(notice), /有限试用/); assert.match(textOf(notice), /不代表正式发布/);
      if (route.id.startsWith('bom')) { assert.match(textOf(notice), /正向查询\/反查尚未验收/); assert.match(textOf(notice), /当前版本/); }
      else { assert.match(textOf(notice), /理论用料/); assert.match(textOf(notice), /原仓/); assert.match(textOf(notice), /全部完工节料/); }
      mountedBoundary.check();
    }
    h.session.permissionCodes.value = []; await tick(); assert.equal(elements(mountedBoundary.container, 'section').length, 0);
  } finally { mountedBoundary.stop(); h.stop(); }
});
await test('Mounted actual notice stays visible beside both real kit-mode scope template branches', async () => {
  const dataFile = frontend('components/DataListPage.vue'), dataSource = source(dataFile), parsed = sfc.parse(dataSource, { filename: dataFile });
  const scopeNode = templateNodes(parsed.descriptor.template.ast).find(item => item.tag === 'p' && item.props?.some(prop => prop.name === 'data-testid' && prop.value?.content === 'kit-analysis-scope'));
  assert(scopeNode, 'actual kit scope paragraph');
  const render = new vm.Script('(function(Vue){' + require('@vue/compiler-dom').compile(scopeNode.loc.source, { mode: 'function', prefixIdentifiers: true }).code + '})').runInNewContext()(vue);
  const mode = vue.ref('TASK'), h = appHarness(['production.task.read']); h.tabs.openTab({ id: 'kit-analysis-list', kind: 'list', title: '齐套', module: '生产管理' });
  const boundary = mountAppBoundary(h), scopeView = mount({ setup: () => ({ kitAnalysisMode: mode }), render });
  try {
    for (const value of ['TASK', 'PLAN', 'TASK']) {
      mode.value = value; await tick();
      const notice = byId(boundary.container, 'capability-boundary-kit-analysis-list'); assert(notice); assert.match(textOf(notice), /不包含完整MRP/);
      assert.match(textOf(notice), /跨计划供料承诺/); assert.match(textOf(scopeView.container), value === 'TASK' ? /不预留或分配库存/ : /不同计划分别估算/);
      boundary.check(); scopeView.check();
    }
  } finally { boundary.stop(); scopeView.stop(); h.stop(); }
});
await test('Full notice SFC reacts to owner aliases, hidden/unavailable entries and exception labels', async () => {
  const entryId = vue.ref('bom-list'), view = mount({ setup: () => () => vue.h(noticeComponent, { entryId: entryId.value }) });
  try {
    for (const id of ['bom-list', 'bom-form', 'delivery-notice-form', 'account-set-settings']) {
      entryId.value = id; await tick(); assert(byId(view.container, `capability-boundary-${id}`)); assert.match(textOf(view.container), new RegExp(policy.deliveryEntryLabel(id))); view.check();
    }
    for (const id of ['quick-sales-shell', 'quick-purchase-shell', 'sales-quote-form', 'unknown-entry', 'sales-order-form']) {
      entryId.value = id; await tick(); assert.equal(elements(view.container, 'section').length, 0, id); view.check();
    }
  } finally { view.stop(); }
});
await test('Full search SFC visibly renders the real trial badge and emits the same catalog entry', async () => {
  const emitted = [], props = vue.reactive({ modelValue: 'BOM', groups: [{ module: '生产管理', entries: [bomEntry] }] });
  const view = mount({ setup: () => () => vue.h(searchComponent, { ...props, onOpen: entry => emitted.push(entry) }) });
  try {
    const searchRoot = elements(view.container, 'div')[0]; searchRoot.props.onFocusin(); await tick();
    const button = byId(view.container, 'home-search-entry-bom-list'); assert(button); assert.match(textOf(button), /BOM维护/); assert.match(textOf(button), /有限试用/);
    button.props.onClick(); await tick(); assert.equal(emitted[0].id, 'bom-list'); assert(!byId(view.container, 'home-feature-search-results')); view.check();
  } finally { view.stop(); }
});
await test('App source wiring uses the same policy label for both menus and an unconditional route notice', () => {
  // Static integration assertions are deliberately separated from mounted coverage.
  assert.match(noticeFragment, /v-if="activeDocumentReadAllowed"/); assert.match(noticeFragment, /:entry-id="tabs\.activeTab\.value\.id"/);
  assert.equal((appSource.match(/<small v-if="deliveryEntryLabel\(entry\.id\)"/g) || []).length, 2);
  assert.match(appSource, /<HomeFeatureSearch v-model="keyword" :groups="homeSearchGroups" @open="openHomeSearchEntry"/);
});
assert.equal(mounted.size, 0, 'all mounted apps unmounted');
for (const [file, sha] of sources) assert.equal(hash(readFileSync(path.join(root, file))), sha, `source changed during contract: ${file}`);
console.log(JSON.stringify({ ok: true, count: checks.length, checks, sourceSha256: Object.fromEntries(sources),
  coverage: { actualModules: ['deliveryEntryPolicy', 'generated policy', 'homeNavigation', 'catalog', 'session', 'tabs', 'documentPermissions'],
    mountedFullTemplates: ['CapabilityBoundaryNotice.vue', 'HomeFeatureSearch.vue'],
    mountedActualFragments: ['App.vue shared capability notice', 'DataListPage.vue kit-analysis-scope paragraph'],
    extractedActualApp: [...functionNames, ...variableNames] },
  limits: ['Offline contract only: no browser, network, database, service startup or full regression.',
    'BOM/return blank-existing cases are route/dirty-state fixtures around the actual shared notice, not mounted business form bodies or loaded document records.',
    'Kit PLAN/TASK executes the actual scope template branches and shared notice; it does not exercise API data or the list mode-switch action.',
    'Menu markup integration is checked statically; actual menu/search eligibility computations and navigation guards execute dynamically.',
    'BOM form-open callback is controlled; HTTP list/CSV authorization, business lifecycle and visible-browser layout require separate gates.'] }, null, 2));
