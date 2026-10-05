import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import vm from 'node:vm';

// Same complete-source compiler and real Vue renderer approach as the two
// A220 independent contracts. No production action body is extracted/replaced.
const root = path.resolve(import.meta.dirname, '..');
const require = createRequire(path.join(root, 'frontend/package.json'));
const vue = require('vue');
const ts = require('typescript');
const sfc = require('@vue/compiler-sfc');
const runArg = process.argv.indexOf('--run-id');
const runId = runArg < 0 ? `shared-document-${randomUUID()}` : process.argv[runArg + 1];
assert(/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(runId || ''), 'valid --run-id required');
assert(process.argv.slice(2).every((arg, index, args) => arg === '--run-id' || args[index - 1] === '--run-id'), 'unknown argument');
const output = path.join(root, 'verification/a220', runId, 'shared-document-permission-contract.json');
assert(!existsSync(output), 'result exists; use a fresh run-id');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const clone = value => JSON.parse(JSON.stringify(value));
const eq = (actual, expected, message) => assert.deepEqual(actual, expected, message);
const pins = new Map();
const compiledCache = new Map();
const mounted = new Set();
const pendingResponses = new Set();
const checks = [];
const failures = [];
const observedApiFunctions = new Set();
const moduleFile = 'frontend/src/modules/documents/useDocumentModule.ts';
const standardFile = 'frontend/src/components/StandardDocument.vue';
const formFile = 'frontend/src/components/DocumentForm.vue';
// Fixed contract inputs, not enumerated from the implementation under test.
const groups = [
  ['salesOrder', 'sales.order', true, false], ['deliveryNotice', 'sales.out', true, false],
  ['purchaseOrder', 'purchase.order', true, false], ['purchaseIn', 'purchase.in', false, true],
  ['purchaseReturn', 'purchase.return', false, false], ['productionTask', 'production.task', true, false],
  ['materialIssue', 'production.document', false, true], ['otherStockIn', 'inventory.other_stock_in', false, false],
  ['otherStockOut', 'inventory.other_stock_out', false, false], ['stockTransfer', 'inventory.stock_transfer', false, false],
  ['stockCount', 'inventory.stock_count', false, false], ['stockCountGain', 'inventory.stock_count_gain', false, false],
  ['stockCountLoss', 'inventory.stock_count_loss', false, false]
].map(([type, group, close, red]) => ({ type, group, close, red }));
const byType = Object.fromEntries(groups.map(spec => [spec.type, spec]));
const roles = [
  { name: 'empty', suffixes: [], read: false, create: false, audit: false, reverse: false, delete: false },
  { name: 'R', suffixes: ['read'], read: true, create: false, audit: false, reverse: false, delete: false },
  { name: 'RC', suffixes: ['read', 'create'], read: true, create: true, audit: false, reverse: false, delete: false },
  { name: 'RA', suffixes: ['read', 'audit'], read: true, create: false, audit: true, reverse: false, delete: false },
  { name: 'RV', suffixes: ['read', 'reverse'], read: true, create: false, audit: false, reverse: true, delete: false },
  { name: 'RD', suffixes: ['read', 'delete'], read: true, create: false, audit: false, reverse: false, delete: true },
  { name: 'writes-without-R', suffixes: ['create', 'audit', 'reverse', 'delete'], read: false, create: false, audit: false, reverse: false, delete: false }
];
const codes = (spec, role) => roles.find(item => item.name === role).suffixes.map(action => spec.group + '.' + action);
const allCodes = spec => ['read', 'create', 'audit', 'reverse', 'delete'].map(action => spec.group + '.' + action);
const fixedOption = { id: 'MEM-P2', code: 'MEM-SKU-2', name: '第二内存物料', unit: '件', spec: '内存规格' };
const clipboardText = '商品编码\t数量\t单价\nMEM-PASTE\t3\t9';
const sourceDraft = {
  billNo: '', sourceOrderNo: 'MEM-SOURCE', partyCode: 'MEM-PARTY', billDate: '2026-10-06',
  department: '内存部门', ownerName: '内存用户', lines: [{ productCode: 'MEM-SOURCE-SKU', warehouseCode: 'MEM-WH', qty: 2, unitPrice: 4, sourceLineNo: 1 }]
};
function line() { return { lineId: 'MEM-LINE-ID', lineNo: 1, productId: 'MEM-PRODUCT', productCode: 'MEM-SKU',
  productName: '内存物料', unit: '件', warehouseCode: 'MEM-WH', targetWarehouseCode: 'MEM-WH-2', qty: 2,
  unitPrice: 5, taxRate: 13, sourceOrderNo: 'MEM-SOURCE', sourceLineNo: 1, lineRemark: '',
  lineCloseStatus: 'OPEN', lineFrozenStatus: 'NORMAL', baselineStatus: 'CURRENT' }; }
function initialForm() { return { billNo: '', partyCode: 'MEM-PARTY', partyName: '内存往来',
  billDate: '2026-10-06', currency: 'CNY', department: '内存部门', ownerName: '内存用户',
  status: 'DRAFT', remark: '', lines: [line()] }; }
function detail(h, billNo = 'MEM-DOC-1', status = 'DRAFT') {
  return { document: { id: 'MEM-DOC-ID', billNo, status, version: '9007199254740993',
    expectedAccountSetId: h.session.accountSetId.value, hasDownstream: false, billDate: '2026-10-06',
    customerCode: 'MEM-PARTY', supplierCode: 'MEM-PARTY', department: '内存部门', currency: 'CNY',
    closeStatus: 'OPEN', frozenStatus: 'NORMAL', remark: 'saved ' + billNo }, lines: [line()] };
}
function listResult(code = 'MEM-PASTE', pageSize = 100) {
  return { ok: true, message: '', data: { page: 1, pageSize, total: 1,
    rows: [{ id: 'MEM-MASTER-ID', code, name: '内存资料', unit: '件', status: '启用', auditStatus: '已审核',
      isSale: '是', isInventory: '是', isPurchase: '是', isProduce: '是' }] } };
}
function deferred() {
  let settle;
  const promise = new Promise(done => { settle = done; });
  const response = { promise, resolve(value) { pendingResponses.delete(response); settle(value); } };
  pendingResponses.add(response);
  return response;
}
function event(overrides = {}) {
  return { key: '', defaultPrevented: false, preventDefault() { this.defaultPrevented = true; },
    stopPropagation() {}, clipboardData: { getData: () => clipboardText },
    dataTransfer: { setData() {}, effectAllowed: '', dropEffect: '' }, ...overrides };
}
function node(type, text = '') { return { type, text, props: {}, children: [], parent: null }; }
const renderer = vue.createRenderer({
  createElement: type => node(type), createText: text => node('#text', text), createComment: text => node('#comment', text),
  setText: (target, text) => { target.text = text; },
  setElementText: (target, text) => { target.text = text; target.children = []; },
  patchProp: (target, key, _previous, next) => { target.props[key] = next; },
  insert(child, parent, anchor = null) {
    if (child.parent) { const old = child.parent.children.indexOf(child); if (old >= 0) child.parent.children.splice(old, 1); }
    child.parent = parent;
    const at = anchor ? parent.children.indexOf(anchor) : -1;
    if (at < 0) parent.children.push(child); else parent.children.splice(at, 0, child);
  },
  remove(child) { if (child.parent) { const at = child.parent.children.indexOf(child); if (at >= 0) child.parent.children.splice(at, 1); } child.parent = null; },
  parentNode: child => child.parent,
  nextSibling: child => child.parent?.children[child.parent.children.indexOf(child) + 1] ?? null
});
function recordSource(filename) {
  const relative = path.relative(root, filename), bytes = readFileSync(filename), sha256 = hash(bytes);
  if (pins.has(relative)) eq(sha256, pins.get(relative), 'input changed during run: ' + relative);
  else pins.set(relative, sha256);
  return bytes.toString('utf8');
}
function createLoader(api, effects) {
  const modules = new Map();
  const inertComponent = { __esModule: true, default: vue.defineComponent({ render: () => null }) };
  const context = vm.createContext({
    console, crypto: { randomUUID }, setTimeout, clearTimeout, AbortController,
    URL: { revokeObjectURL: url => effects.revoked.push(url) },
    window: { setTimeout, clearTimeout, confirm: () => true, open: (...args) => effects.opened.push(args) },
    document: { querySelector: () => null, getElementById: () => null },
    fetch: () => { throw new Error('Network forbidden'); },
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
        eq(parsed.errors.length, 0, 'SFC parse errors');
        assert(parsed.descriptor.scriptSetup, 'actual complete setup required');
        input = sfc.compileScript(parsed.descriptor, { id: hash(source).slice(0, 12), isProd: false }).content;
      }
      const transpiled = ts.transpileModule(input, {
        fileName: filename.endsWith('.vue') ? filename + '.ts' : filename,
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true }, reportDiagnostics: true
      });
      eq((transpiled.diagnostics || []).filter(item => item.category === ts.DiagnosticCategory.Error).length, 0, 'transpile diagnostics');
      compiled = new vm.Script('(function(require,module,exports){\n' + transpiled.outputText + '\n})', { filename });
      compiledCache.set(filename, compiled);
    }
    const module = { exports: {} }; modules.set(filename, module);
    const localRequire = request => {
      if (request === 'vue') return vue;
      assert(request.startsWith('.'), 'unexpected package: ' + request);
      const target = path.resolve(path.dirname(filename), request);
      if (target.endsWith('.vue')) return inertComponent;
      if (['documentApi', 'listApi'].some(name => target === path.join(root, 'frontend/src/services', name))) {
        return new Proxy({}, { get: (_object, name) => name === '__esModule' ? true : (...args) => api.call(String(name), args) });
      }
      // masterCandidateApi and entryPaste remain real, including their filtering/parser helpers.
      return load(path.extname(target) ? target : target + '.ts');
    };
    compiled.runInContext(context)(localRequire, module, module.exports);
    return module.exports;
  }
  return { load };
}

function createHarness(spec = byType.salesOrder, options = {}) {
  const calls = [], queue = [], errors = [], warnings = [], navigation = [];
  const effects = { opened: [], revoked: [] };
  const parentDirty = vue.ref(false), locked = vue.ref(false), showCreate = vue.ref(true);
  let dirtyMarks = 0, doc, app, standard, head;
  const emitted = [];
  const api = { call(name, args) {
    observedApiFunctions.add(name); calls.push({ name, args });
    assert(/^(fetch|save|audit|reverse|delete|lifecycle|void|redReverse|export|print)/.test(name), 'unexpected API helper: ' + name);
    if (queue.length) { const planned = queue.shift(); eq(name, planned.name, 'controlled API order'); return Promise.resolve(planned.result); }
    return Promise.resolve({ ok: false, message: 'Controlled transport denied', data: undefined });
  } };
  const loader = createLoader(api, effects);
  const session = loader.load(path.join(root, 'frontend/src/stores/session.ts')).useSessionStore();
  session.accountSetId.value = options.codeOnly ? '' : 'MEM-TENANT-A'; session.accountSetCode.value = 'MEM-CODE-A';
  session.authenticatedUsername.value = 'memory-shared-actor'; session.loginEpoch.value = 1;
  session.permissionCodes.value = allCodes(spec);
  const helper = loader.load(path.join(root, 'frontend/src/app/documentPermissions.ts')).hasDocumentPermission;
  const useModule = loader.load(path.join(root, moduleFile)).useDocumentModule;
  const config = {
    documentType: spec.type, saveType: spec.type, outputType: spec.type, title: '内存单据', testPrefix: 'memory-shared',
    partyKind: 'customer', partyLabel: '往来', auditPermission: spec.group + '.audit', billPrefix: 'MEM',
    defaultDepartment: '内存部门', defaultPartyCode: 'MEM-PARTY', defaultUnitPrice: 5,
    reversible: true, allowDraftDelete: true, sourceTraceType: 'purchaseIn',
    reloadAfterLifecycle: spec.type === 'purchaseReturn', initialForm: initialForm(), ...options.config
  };
  const runtime = { userName: () => '内存用户', hasPermission: session.hasPermission,
    markDirty: () => { dirtyMarks += 1; }, clearDirty: () => { parentDirty.value = false; },
    isDirty: () => parentDirty.value, requestOpenDocument: payload => navigation.push(clone(payload)) };
  function mount() {
    let standardComponent, headComponent;
    if (options.components) {
      standardComponent = { ...loader.load(path.join(root, standardFile)).default, render: () => vue.h('standard-setup') };
      headComponent = { ...loader.load(path.join(root, formFile)).default, render: () => vue.h('head-setup') };
    }
    const parent = vue.defineComponent({ setup() {
      doc = useModule(config, runtime);
      return () => options.components ? vue.h('contract-components', [
        vue.h(standardComponent, {
          title: '内存单据', subtitle: '', statusLabel: doc.statusLabel.value, statusClass: '',
          locked: locked.value, dirty: parentDirty.value, message: doc.message.value,
          confirmationContext: () => doc.form.billNo,
          canCreate: doc.canCreate.value, canSave: doc.canSave.value, canAudit: doc.canAudit.value,
          canReverse: doc.canReverse.value, canRedReverse: doc.canRedReverse.value, canVoid: doc.canVoid.value,
          canClose: doc.canClose.value, canUnclose: doc.canUnclose.value, canFreeze: doc.canFreeze.value,
          canUnfreeze: doc.canUnfreeze.value, canDelete: doc.canDelete.value, canOutput: doc.canOutput.value,
          showCreate: showCreate.value, showSourceSelect: true, canSourceSelect: doc.canEdit.value,
          showPushDown: true, canPushDown: doc.canCreate.value,
          ...Object.fromEntries(['Create', 'Save', 'Audit', 'Reverse', 'RedReverse', 'VoidDocument', 'CloseDocument',
            'UncloseDocument', 'FreezeDocument', 'UnfreezeDocument', 'SourceSelect', 'PushDown', 'DeleteDocument',
            'ExportDocument', 'PrintDocument'].map(name => ['on' + name, () => emitted.push(name)]))
        }),
        vue.h(headComponent, {
          title: '内存单据', subtitle: '', statusLabel: doc.statusLabel.value, statusClass: '',
          locked: locked.value, dirty: parentDirty.value, message: doc.message.value, form: doc.form,
          testPrefix: 'memory-shared', partyLabel: '往来', partyType: 'customer', isDocumentForm: true,
          isStockDocumentForm: false, isDraft: doc.isDraft.value, canCreate: doc.canCreate.value, canEdit: doc.canEdit.value,
          canAudit: doc.canAudit.value, canReverse: doc.canReverse.value, canVoid: doc.canVoid.value,
          canDelete: doc.canDelete.value, canTraceSourceOrder: doc.canTraceSourceOrder.value, showSourceLineColumn: true,
          showExecutionColumns: false, entryTableColspan: 8, entryTotalColspan: 7, totalAmount: '10.00',
          batchWarehouseCode: '', activeSelector: doc.activeSelector.value, selectorOptions: doc.selectorOptions.value,
          selectorCursorIndex: 0, masterSelectorDialogOpen: false, masterSelectorDialogType: '',
          masterSelectorDialogTitle: '', masterSelectorDialogLabel: '', masterSelectorDialogKeyword: '',
          knownProductOptions: [], draggingLineIndex: null, highlightedSourceBillNo: '', highlightedSourceLineNo: null,
          onMarkDirty: doc.markDirty,
          ...Object.fromEntries(['SearchMasterOptions', 'HandleMasterInput', 'HandleSelectorKeydown',
            'OpenMasterSelectorDialog', 'SelectPartyOption'].map(name => ['on' + name, (...args) => emitted.push([name, ...args])]))
        })
      ]) : vue.h('actual-document-module');
    } });
    app = renderer.createApp(parent);
    app.config.errorHandler = error => errors.push(String(error)); app.config.warnHandler = warning => warnings.push(String(warning));
    app.mount(node('root')); mounted.add(app);
    if (options.components) {
      standard = app._instance.subTree.children[0].component.setupState;
      head = app._instance.subTree.children[1].component.setupState;
    }
  }
  const h = {
    spec, options, session, helper, loader, calls, queue, errors, warnings, navigation, effects, parentDirty, locked, showCreate, emitted,
    get doc() { return doc; }, get standard() { return standard; }, get head() { return head; },
    get dirtyMarks() { return dirtyMarks; },
    role(name) { session.permissionCodes.value = codes(spec, name); },
    grants(value) { session.permissionCodes.value = [...value]; },
    plan(name, result) { queue.push({ name, result }); },
    clearCalls() { calls.length = 0; }, names: () => calls.map(call => call.name),
    snapshot: () => clone({ form: doc.form, message: doc.message.value, options: doc.selectorOptions.value,
      selectorMessage: doc.selectorMessage.value, pendingPaste: doc.pendingEntryPaste.value, marks: dirtyMarks }),
    async seed(status = 'DRAFT', billNo = 'MEM-DOC-1') {
      h.plan('fetchDocumentDetail', { ok: true, message: '', data: detail(h, billNo, status) });
      eq(await doc.loadByBillNo(billNo), true, 'seed through actual load'); await flush();
      eq(doc.form.billNo, billNo); h.clearCalls();
    },
    dispose() { if (mounted.delete(app)) app.unmount(); },
    remount() { h.dispose(); parentDirty.value = false; mount(); },
    clean() { eq(queue.length, 0, 'all responses consumed'); eq(errors, [], 'Vue errors'); eq(warnings, [], 'Vue warnings'); }
  };
  mount();
  return h;
}
async function flush() { await Promise.resolve(); await vue.nextTick(); await Promise.resolve(); await vue.nextTick(); }
async function test(name, fn, options = {}, spec = byType.salesOrder) {
  const check = { name, type: spec.type, passed: false }; checks.push(check);
  let h;
  try { h = createHarness(spec, options); await fn(h); h.dispose(); h.clean(); check.passed = true; }
  catch (error) { check.error = String(error?.stack || error); failures.push({ name, error: check.error }); }
  finally {
    if (h) h.dispose(); for (const app of [...mounted]) { mounted.delete(app); app.unmount(); }
    for (const response of [...pendingResponses]) response.resolve({ ok: false, message: 'Contract teardown', data: undefined });
    await flush();
  }
}
function invalidate(h, mode, role = 'RC') {
  if (mode === 'revoke') h.role('empty');
  else if (mode === 'write-revoked') h.role('R');
  else if (mode === 'permission-ABA') { h.role('empty'); h.role(role); }
  else if (mode === 'session-ABA') { h.session.loginEpoch.value = 2; h.session.loginEpoch.value = 1; }
  else if (mode === 'tenant-ABA') { h.session.accountSetId.value = 'MEM-TENANT-B'; h.session.accountSetId.value = 'MEM-TENANT-A'; }
  else if (mode === 'code-ABA') { eq(h.session.accountSetId.value, '', 'empty Id set before request'); h.session.accountSetCode.value = 'MEM-CODE-B'; h.session.accountSetCode.value = 'MEM-CODE-A'; }
  else if (mode === 'replace-document') h.doc.applyDetail(detail(h, 'MEM-DOC-2'));
  else if (mode === 'document-ABA') { h.doc.applyDetail(detail(h, 'MEM-DOC-2')); h.doc.applyDetail(detail(h, 'MEM-DOC-1')); }
  else if (mode === 'unmount') h.dispose();
  else throw new Error('unknown mode: ' + mode);
}
const invalidations = ['revoke', 'write-revoked', 'permission-ABA', 'session-ABA', 'tenant-ABA', 'code-ABA', 'replace-document', 'unmount'];
const result = {
  task: 'A220', runId, startedAt: new Date().toISOString(), status: 'RUNNING', checks, failures,
  provenance: {
    code: 'Actual complete useDocumentModule, session, documentPermissions, masterCandidateApi and entryPaste sources; real DocumentForm and StandardDocument complete setup when marked.',
    renderer: 'Real Vue memory renderer with mounted/unmounted hooks, reactive parent props, watches and ordinary SFC setup bindings.',
    transport: 'documentApi and listApi exports are controlled call-recording transport; master candidate eligibility and clipboard parsing stay real.',
    expectations: 'Thirteen fixed permission groups and fixed R/RC/RA/RV/RD/missing-R expectations are literal test inputs, not read from implementation mapping.',
    rawCredentials: false, realNetworkCalls: 0
  },
  limits: [
    'No templates, browser clicks, HTTP authorization, DB, actual lock transport, migration or full-regression acceptance.',
    'The 13-group matrix exercises the real shared module with explicit unit configuration, not every business wrapper and its additional capability restrictions.',
    'A215/A219 cases exercise the shared stockCount/purchaseReturn request/lifecycle branches, not stock-count book-quantity/recount or purchase-return replenishment workflows.',
    'Output checks cover dispatch, stale message rejection, real module window.open calls and stale blob revocation; generated CSV/PDF contents and backend scope are outside this transport contract.'
  ]
};

// Test cases follow below; a single fresh JSON result records all input hashes.
try {
  for (const spec of groups) {
    for (const role of roles) {
      await test(spec.group + ' / ' + role.name + ' fixed permission and action intersection', async h => {
        await h.seed(); h.role(role.name);
        for (const action of ['read', 'create', 'audit', 'reverse', 'delete']) {
          eq(h.helper(h.session.hasPermission, spec.type, action), role[action], 'real permission helper ' + action);
        }
        eq(h.helper(h.session.hasPermission, spec.type, 'lock'), role.read && (role.create || role.audit || role.reverse || role.delete), 'lock is R plus a write');
        eq(h.doc.canRead.value, role.read); eq(h.doc.canCreate.value, role.create);
        eq(h.doc.canEdit.value, role.create); eq(h.doc.canSave.value, role.create);
        eq(h.doc.canAudit.value, role.audit, 'clean saved RA can audit without C');
        eq(h.doc.canDelete.value, role.delete);
        await h.doc.save(); eq(h.names(), role.create ? ['saveDocumentDraft'] : []); h.clearCalls();
        await h.doc.audit(); eq(h.names(), role.audit ? ['auditDocument'] : []); h.clearCalls();
        await h.doc.deleteCurrent(); await h.doc.confirmDeleteDocument();
        eq(h.names(), role.delete ? ['deleteDocument'] : []); h.clearCalls();
        h.doc.openLifecycleAction('void'); await h.doc.confirmLifecycleAction();
        eq(h.names(), role.delete ? ['voidDocumentHardened'] : []); h.clearCalls();
        h.doc.form.status = 'AUDITED';
        eq(h.doc.canReverse.value, role.reverse);
        h.doc.openRiskyAction('reverse'); await h.doc.confirmRiskyAction();
        eq(h.names(), role.reverse ? ['reverseDocument'] : []); h.clearCalls();
        h.doc.openRiskyAction('redReverse'); await h.doc.confirmRiskyAction();
        eq(h.names(), role.reverse && spec.red ? ['redReverseDocument'] : []); h.clearCalls();
        h.doc.openLifecycleAction('close'); await h.doc.confirmLifecycleAction();
        eq(h.names(), role.audit && spec.close ? ['lifecycleDocument'] : []); h.clearCalls();
        h.doc.openLifecycleAction('freeze', 1); await h.doc.confirmLifecycleAction();
        eq(h.names(), role.audit && spec.close ? ['lifecycleLine'] : []); h.clearCalls();
        await h.doc.exportCurrent(); await h.doc.printCurrent();
        eq(h.names(), role.read ? ['exportDocument', 'printDocument'] : []); h.clearCalls();
        if (!role.read) { await h.doc.loadByBillNo('MEM-DENIED'); eq(h.names(), [], 'read gate blocks direct load'); }
      }, {}, spec);
    }
  }

  await test('Unknown types/actions fail closed and foreign group C cannot grant local C', async h => {
    h.grants([...allCodes(h.spec), 'purchase.order.create']);
    for (const type of ['missing-type', '__proto__', 'constructor']) {
      for (const action of ['read', 'create', 'audit', 'reverse', 'delete', 'lock']) eq(h.helper(h.session.hasPermission, type, action), false);
    }
    eq(h.helper(h.session.hasPermission, 'salesOrder', 'unknown-action'), false);
    h.grants(['sales.order.read', 'purchase.order.create']);
    eq(h.doc.canCreate.value, false); eq(h.doc.canAudit.value, false);
  });

  for (const dirty of ['local', 'parent']) {
    await test('RA cannot audit a ' + dirty + ' dirty saved draft', async h => {
      await h.seed();
      if (dirty === 'local') { h.doc.form.remark = 'unsaved local'; h.doc.markDirty(); }
      else h.parentDirty.value = true;
      h.role('RA'); eq(h.doc.canCreate.value, false); eq(h.doc.canAudit.value, false);
      await h.doc.audit(); eq(h.names(), [], 'RA never saves or audits unsaved content');
    });
  }
  await test('RA cannot audit unsaved new document', async h => {
    h.role('RA'); eq(h.doc.canAudit.value, false); await h.doc.audit(); eq(h.names(), []);
  });
  await test('Clean persisted RA audit succeeds without dispatching save', async h => {
    await h.seed(); h.role('RA'); h.plan('auditDocument', { ok: true, message: '' });
    await h.doc.audit(); eq(h.names(), ['auditDocument']); eq(h.doc.form.status, 'AUDITED'); eq(h.doc.canCreate.value, false);
  });
  await test('Generic audit response preserves content dirtied while request is pending', async h => {
    await h.seed(); const late = deferred(); h.plan('auditDocument', late.promise);
    const pending = h.doc.audit(); h.doc.form.remark = 'changed during audit'; h.doc.markDirty();
    late.resolve({ ok: true, message: '' }); await pending;
    eq(h.doc.form.status, 'DRAFT'); eq(h.doc.form.remark, 'changed during audit'); eq(h.names(), ['auditDocument']);
  });
  for (const dirty of [false, true]) {
    await test('Real cached ' + (dirty ? 'dirty' : 'clean') + ' persisted draft restores RA audit state', async h => {
      await h.seed();
      if (dirty) { h.doc.form.remark = 'cached local change'; h.doc.markDirty(); }
      h.role('RA'); h.remount(); await flush();
      eq(h.doc.form.billNo, 'MEM-DOC-1', 'real module snapshot restored');
      eq(h.doc.canCreate.value, false); eq(h.doc.canAudit.value, !dirty, 'cache preserves unsaved state');
      await h.doc.audit(); eq(h.names(), dirty ? [] : ['auditDocument']);
    });
  }
  await test('Cache is not restored after read revocation', async h => {
    await h.seed(); h.dispose(); h.role('empty'); h.remount(); await flush();
    eq(h.doc.form.billNo, ''); eq(h.doc.canRead.value, false); eq(h.doc.canAudit.value, false);
  });
  await test('Cache is isolated by actual session and tenant', async h => {
    await h.seed(); h.dispose(); h.session.loginEpoch.value = 2; h.remount(); await flush();
    eq(h.doc.form.billNo, '', 'new session does not restore prior document');
    h.dispose(); h.session.loginEpoch.value = 1; h.session.accountSetId.value = 'MEM-TENANT-B'; h.remount(); await flush();
    eq(h.doc.form.billNo, '', 'new tenant does not restore prior document');
  });

  await test('All exposed edit/master/paste/source handlers are inert without C', async h => {
    await h.seed(); h.doc.form.lines.push({ ...line(), productCode: 'MEM-SECOND' }); h.role('RA');
    const unchanged = () => clone({ form: h.doc.form, marks: h.dirtyMarks,
      options: h.doc.selectorOptions.value, masterOpen: h.doc.masterSelectorDialogOpen.value, paste: h.doc.pendingEntryPaste.value });
    const handlers = [
      () => h.doc.startNew(), () => h.doc.addLine(), () => h.doc.insertLineAfter(0), () => h.doc.copyLine(0),
      () => h.doc.removeLine(0), () => h.doc.handleLineDragStart(event(), 0), () => h.doc.handleLineDrop(1),
      () => h.doc.applyBatchWarehouse(), () => h.doc.applyBatchPlanDeliveryDate([0]), () => h.doc.markDirty(),
      () => h.doc.markDirtyPreservingPaste(), () => h.doc.handleEntryPaste(event(), 0),
      () => h.doc.handleMasterInput('product', 'MEM', 'memory-shared-line-0-product'),
      () => h.doc.searchMasterOptions('product', 'MEM', 'memory-shared-line-0-product'),
      () => h.doc.openMasterSelectorDialog('product', 'memory-shared-line-0-product', ''),
      () => h.doc.selectMasterSelectorDialogRow(fixedOption), () => h.doc.selectPartyOption(fixedOption),
      () => h.doc.selectWarehouseOption(fixedOption, 0), () => h.doc.selectTargetWarehouseOption(fixedOption, 0),
      () => h.doc.selectLineProduct(fixedOption, 0), () => h.doc.confirmZeroEntrySave(),
      () => h.doc.selectEntryPasteCandidate(0, fixedOption.code), () => h.doc.confirmPendingEntryPaste(),
      () => h.doc.handleEntryPasteConflictKeydown(event({ key: 'Enter' })),
      () => h.doc.handleLineCellKeydown(event({ key: 'Enter', ctrlKey: true }), 0, 'product'),
      () => h.doc.applyInboundPushDownDraft(clone(sourceDraft))
    ];
    for (const [index, handler] of handlers.entries()) {
      const before = unchanged(); await handler(); await flush();
      eq(unchanged(), before, 'handler ' + index + ' cannot mutate without C');
      eq(h.names(), [], 'handler ' + index + ' cannot dispatch without C');
    }
  });
  await test('Authorized RC copy and inbound draft handlers really mutate', async h => {
    await h.seed(); h.role('RC'); h.doc.copyLine(0); await flush();
    eq(h.doc.form.lines.length, 2); assert(h.dirtyMarks > 0);
    h.doc.applyInboundPushDownDraft(clone(sourceDraft));
    eq(h.doc.form.lines.length, 1); eq(h.doc.form.lines[0].productCode, 'MEM-SOURCE-SKU');
    eq(h.doc.canAudit.value, false, 'new inbound draft remains unsaved'); eq(h.names(), []);
  });
  await test('Target read permission gates source and downstream full-document navigation', async h => {
    await h.seed(); h.role('R');
    const downstream = { type: 'purchaseIn', billNo: 'MEM-DOWNSTREAM' };
    h.doc.traceSourceOrder(); h.doc.openDownstreamDocument(downstream);
    eq(h.navigation, [], 'source R does not imply target R'); eq(h.doc.canTraceSourceOrder.value, false);
    h.grants([...codes(h.spec, 'R'), 'purchase.in.read']);
    eq(h.doc.canTraceSourceOrder.value, true); h.doc.traceSourceOrder(); h.doc.openDownstreamDocument(downstream);
    eq(h.navigation.map(item => item.billNo), ['MEM-SOURCE', 'MEM-DOWNSTREAM']);
    h.role('R'); h.doc.openDownstreamDocument(downstream);
    h.doc.openDownstreamDocument({ type: 'unknown-type', billNo: 'MEM-UNKNOWN' });
    eq(h.navigation.length, 2, 'revocation and unknown type do not navigate');
  });

  // Positive controls prove that the exact result payloads used in stale tests
  // can actually change real state/output when context remains valid.
  for (const kind of ['detail', 'master', 'product', 'paste', 'price', 'print', 'export']) {
    await test('Authorized positive control: ' + kind, async h => {
      await h.seed(); h.role('RC');
      const operation = startAsync(h, kind); operation.late.resolve(operation.response);
      await operation.pending; await flush();
      if (kind === 'detail') eq(h.doc.form.billNo, 'MEM-LATE');
      if (kind === 'master' || kind === 'product') eq(h.doc.selectorOptions.value[0]?.code, 'MEM-CANDIDATE');
      if (kind === 'paste') { eq(h.doc.form.lines[0].productCode, 'MEM-PASTE'); eq(h.doc.form.lines[0].qty, 3); }
      if (kind === 'price') eq(h.doc.form.lines[0].unitPrice, 99);
      if (kind === 'print') eq(h.effects.opened.map(item => item[0]), ['blob:memory-contract']);
      if (kind === 'export') eq(h.doc.message.value, '引出文件已生成');
    });
    for (const mode of invalidations) {
      await test(kind + ' ignores late response after ' + mode, async h => {
        await h.seed(); h.role('RC');
        const operation = startAsync(h, kind);
        invalidate(h, mode); await flush(); const before = h.snapshot();
        operation.late.resolve(operation.response); await operation.pending; await flush();
        eq(h.snapshot(), before, 'no stale document/candidate/paste/price/message/dirty mutation');
        eq(h.effects.opened, [], 'no stale print window');
        if (kind === 'print') eq(h.effects.revoked, ['blob:memory-contract'], 'stale blob is revoked');
      }, { codeOnly: mode === 'code-ABA' });
    }
  }

  for (const action of ['delete', 'reverse', 'close']) {
    for (const mode of invalidations) {
      await test(action + ' confirmation discarded after ' + mode, async h => {
        await h.seed(action === 'delete' ? 'DRAFT' : 'AUDITED');
        const role = action === 'delete' ? 'RD' : action === 'reverse' ? 'RV' : 'RA'; h.role(role);
        if (action === 'delete') { await h.doc.deleteCurrent(); eq(h.doc.pendingDeleteDocument.value, true); }
        if (action === 'reverse') { h.doc.openRiskyAction('reverse'); eq(h.doc.pendingRiskyDocumentAction.value, 'reverse'); }
        if (action === 'close') { h.doc.openLifecycleAction('close'); eq(h.doc.pendingLifecycleAction.value, 'close'); }
        invalidate(h, mode, role); await flush();
        if (action === 'delete') await h.doc.confirmDeleteDocument();
        if (action === 'reverse') await h.doc.confirmRiskyAction();
        if (action === 'close') await h.doc.confirmLifecycleAction();
        eq(h.names(), [], 'old confirmation sends no mutation');
      }, { codeOnly: mode === 'code-ABA' });
    }
  }
  await test('Zero-value save confirmation is cleared on permission ABA and document change', async h => {
    await h.seed(); h.role('RC'); h.doc.form.lines[0].qty = 0;
    await h.doc.save(); assert(h.doc.pendingZeroEntrySave.value); eq(h.names(), []);
    invalidate(h, 'permission-ABA'); await h.doc.confirmZeroEntrySave(); eq(h.names(), []);
    h.doc.form.lines[0].qty = 0; await h.doc.save(); assert(h.doc.pendingZeroEntrySave.value);
    h.doc.applyDetail(detail(h, 'MEM-DOC-2')); await h.doc.confirmZeroEntrySave(); eq(h.names(), []);
  });

  for (const spec of [byType.stockCount, byType.purchaseReturn]) {
    await test(spec.type + ' clean RA audit follows real special reload branch', async h => {
      await h.seed(); h.role('RA');
      h.plan('auditDocument', { ok: true, message: '' });
      h.plan('fetchDocumentDetail', { ok: true, message: '', data: detail(h, 'MEM-DOC-1', 'AUDITED') });
      await h.doc.audit(); eq(h.names(), ['auditDocument', 'fetchDocumentDetail']);
      eq(h.doc.form.status, 'AUDITED'); eq(h.doc.canCreate.value, false);
      if (spec.type === 'stockCount') {
        eq(clone(h.calls[0].args[2]), { documentId: 'MEM-DOC-ID', version: '9007199254740993', expectedAccountSetId: 'MEM-TENANT-A' });
        eq(h.doc.stockCountBusy.value, false);
      }
    }, {}, spec);
    await test(spec.type + ' revoke A during audit prevents stale transition/reload', async h => {
      await h.seed(); h.role('RA'); const late = deferred(); h.plan('auditDocument', late.promise);
      const pending = h.doc.audit(); h.role('R'); const before = h.snapshot();
      late.resolve({ ok: true, message: '' }); await pending; await flush();
      eq(h.snapshot(), before); eq(h.names(), ['auditDocument']);
    }, {}, spec);
    await test(spec.type + ' content changes during detail keep the edited form', async h => {
      await h.seed(); h.role('RC'); const late = deferred(); h.plan('fetchDocumentDetail', late.promise);
      const pending = h.doc.loadByBillNo('MEM-LATE'); h.doc.form.remark = 'preserve mid-request edit';
      const before = clone(h.doc.form); late.resolve({ ok: true, message: '', data: detail(h, 'MEM-LATE') });
      eq(await pending, false); eq(clone(h.doc.form), before);
    }, {}, spec);
  }
  await test('stockCount rejects wrong-account response and retains exact saved version', async h => {
    await h.seed(); const payload = detail(h, 'MEM-FOREIGN'); payload.document.expectedAccountSetId = 'MEM-TENANT-B';
    h.plan('fetchDocumentDetail', { ok: true, message: '', data: payload });
    eq(await h.doc.loadByBillNo('MEM-FOREIGN'), false); eq(h.doc.form.billNo, 'MEM-DOC-1');
    eq(h.doc.form.version, '9007199254740993');
  }, {}, byType.stockCount);

  for (const role of ['R', 'RA', 'RV', 'RD', 'writes-without-R']) {
    await test('Actual DocumentForm head handlers refuse ' + role + ' writes', async h => {
      await h.seed(); h.role(role); await flush(); const before = clone(h.doc.form), marks = h.dirtyMarks;
      callHeadHandlers(h); await flush();
      eq(clone(h.doc.form), before); eq(h.dirtyMarks, marks); eq(h.emitted, []); eq(h.names(), []);
    }, { components: true });
  }
  await test('Actual DocumentForm RC head edits and lock guard', async h => {
    await h.seed(); h.role('RC'); await flush();
    h.head.updateDocumentHeadField('remark', 'editable remark'); eq(h.doc.form.remark, 'editable remark'); assert(h.dirtyMarks > 0);
    h.head.openDocumentHeadLookup({ name: 'partyCode' }); eq(h.emitted.length, 1);
    h.locked.value = true; await flush(); const before = clone(h.doc.form), emissions = h.emitted.length;
    callHeadHandlers(h); eq(clone(h.doc.form), before); eq(h.emitted.length, emissions);
  }, { components: true });

  for (const role of roles) {
    await test('Actual StandardDocument draft actions use current ' + role.name + ' booleans', async h => {
      await h.seed(); h.role(role.name); await flush();
      for (const key of ['create', 'save', 'audit', 'sourceSelect', 'pushDown', 'delete', 'export', 'print']) h.standard.handleAction(key);
      const expected = [];
      if (role.create) expected.push('Create', 'Save');
      if (role.audit) expected.push('Audit');
      if (role.create) expected.push('SourceSelect', 'PushDown');
      if (role.delete) expected.push('DeleteDocument');
      if (role.read) expected.push('ExportDocument', 'PrintDocument');
      eq(h.emitted, expected); eq(h.names(), [], 'component action contract only emits');
    }, { components: true });
  }
  for (const mode of ['revoke', 'permission-ABA', 'lock', 'hide']) {
    await test('Actual StandardDocument pending create clears on ' + mode, async h => {
      await h.seed(); h.role('RC'); h.parentDirty.value = true; await flush();
      h.standard.requestCreate(); eq(h.standard.pendingCreateConfirm, true);
      if (mode === 'revoke' || mode === 'permission-ABA') { h.role('R'); await flush(); }
      if (mode === 'permission-ABA') { h.role('RC'); await flush(); }
      if (mode === 'lock') { h.locked.value = true; await flush(); }
      if (mode === 'hide') { h.showCreate.value = false; await flush(); }
      h.standard.confirmCreate(); eq(h.emitted, []); eq(h.standard.pendingCreateConfirm, false);
    }, { components: true });
  }
  for (const mode of ['permission-ABA', 'session-ABA', 'tenant-ABA', 'code-ABA', 'replace-document', 'document-ABA', 'unmount']) {
    await test('Actual StandardDocument create confirmation discards same-tick ' + mode, async h => {
      await h.seed(); h.role('RC'); h.parentDirty.value = true; await flush();
      h.standard.requestCreate(); eq(h.standard.pendingCreateConfirm, true);
      // No nextTick between A→B→A: a parent prop's final boolean alone cannot
      // certify that a pending confirmation still belongs to its old context.
      invalidate(h, mode); await flush(); h.standard.confirmCreate();
      eq(h.emitted, [], 'old create confirmation must not emit in changed context');
      eq(h.standard.pendingCreateConfirm, false);
    }, { components: true, codeOnly: mode === 'code-ABA' });
  }
  await test('Actual StandardDocument clean RC confirm emits only once', async h => {
    await h.seed(); h.role('RC'); h.parentDirty.value = true; await flush();
    h.standard.requestCreate(); eq(h.standard.pendingCreateConfirm, true);
    h.standard.confirmCreate(); h.standard.confirmCreate(); eq(h.emitted, ['Create']);
  }, { components: true });
  result.status = failures.length ? 'FAIL' : 'PASS';
} catch (error) {
  result.status = 'FAIL'; failures.push({ name: 'harness execution', error: String(error?.stack || error) });
} finally {
  for (const app of [...mounted]) { mounted.delete(app); app.unmount(); }
  result.inputChanges = [...pins].filter(([file, before]) => hash(readFileSync(path.join(root, file))) !== before).map(([file]) => file);
  if (result.inputChanges.length) result.status = 'FAIL';
  result.finishedAt = new Date().toISOString();
  result.sources = [...pins].map(([file, sha256]) => ({ file, sha256 })).sort((a, b) => a.file.localeCompare(b.file));
  result.requiredProductFiles = [moduleFile, formFile, standardFile, 'frontend/src/components/actions/documentActionRules.ts',
    'frontend/src/app/documentPermissions.ts', 'frontend/src/stores/session.ts', 'frontend/src/services/masterCandidateApi.ts', 'frontend/src/app/entryPaste.ts'];
  for (const file of result.requiredProductFiles) if (!pins.has(file)) {
    result.status = 'FAIL'; failures.push({ name: 'required real source not loaded', file });
  }
  result.count = checks.length; result.passed = checks.filter(check => check.passed).length; result.failed = checks.filter(check => !check.passed).length;
  result.expectedCount = 224;
  if (result.count !== result.expectedCount) { result.status = 'FAIL'; failures.push({ name: 'incomplete scenario enumeration', expected: result.expectedCount, actual: result.count }); }
  result.script = { file: path.relative(root, import.meta.filename), sha256: hash(readFileSync(import.meta.filename)) };
  result.toolVersions = { node: process.version, vue: vue.version, typescript: ts.version, compilerSfc: sfc.version };
  result.observedApiFunctions = [...observedApiFunctions].sort();
  result.cleanup = { mountedAppsRemaining: mounted.size, pendingTransportResponses: pendingResponses.size };
  mkdirSync(path.dirname(output), { recursive: true });
  writeFileSync(output, JSON.stringify(result, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  console.log(JSON.stringify({ status: result.status, count: result.count, passed: result.passed, failed: result.failed, output }));
  if (result.status !== 'PASS') process.exitCode = 1;
}

function startAsync(h, kind) {
  const late = deferred(); let pending, response;
  if (kind === 'detail') {
    h.plan('fetchDocumentDetail', late.promise); pending = h.doc.loadByBillNo('MEM-LATE');
    response = { ok: true, message: '', data: detail(h, 'MEM-LATE', 'AUDITED') };
  } else if (kind === 'master' || kind === 'product') {
    h.plan('fetchListRows', late.promise);
    pending = h.doc.searchMasterOptions(kind === 'product' ? 'product' : 'warehouse', 'MEM', 'memory-shared-line-0-' + (kind === 'product' ? 'product' : 'warehouse'));
    response = listResult('MEM-CANDIDATE', 20);
  } else if (kind === 'paste') {
    h.plan('fetchListRows', late.promise); pending = h.doc.handleEntryPaste(event(), 0); response = listResult();
  } else if (kind === 'price') {
    h.plan('fetchSalesUnitPriceQuote', late.promise); h.doc.selectLineProduct(fixedOption, 0);
    pending = late.promise.then(flush); response = { ok: true, message: '', data: { unitPrice: 99 } };
  } else if (kind === 'print') {
    h.plan('printDocument', late.promise); pending = h.doc.printCurrent(); response = { ok: true, message: '', data: 'blob:memory-contract' };
  } else if (kind === 'export') {
    h.plan('exportDocument', late.promise); pending = h.doc.exportCurrent(); response = { ok: true, message: '', data: 'memory,csv' };
  } else throw new Error('unknown async kind');
  eq(h.queue.length, 0, 'real handler dispatched expected request');
  eq(h.calls.length, 1, 'one controlled request before invalidation');
  return { late, pending, response };
}
function callHeadHandlers(h) {
  const party = { name: 'partyCode' };
  h.head.updateDocumentHeadField('remark', 'denied remark');
  h.head.updateDocumentHeadField('billDate', '2027-01-01');
  h.head.updateDocumentHeadField('department', 'denied department');
  h.head.openDocumentHeadLookup(party);
  h.head.inputDocumentHeadLookup(party, 'MEM-DENIED-PARTY');
  h.head.keydownDocumentHeadLookup(party, event({ key: 'Enter' }));
  h.head.openDocumentHeadLookupDialog(party);
  h.head.selectDocumentHeadLookupOption(party, { value: 'MEM-DENIED', label: '拒绝的往来' });
}
