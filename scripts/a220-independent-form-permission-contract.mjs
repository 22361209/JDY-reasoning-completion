import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import vm from 'node:vm';

// The loader follows A219's TypeScript/real-Vue harness and memory-renderer pattern.
// It compiles the complete current setup/module, without rewriting business bodies.
// Child visual components and API transport are the only replaced dependencies.
const root = path.resolve(import.meta.dirname, '..');
const require = createRequire(path.join(root, 'frontend/package.json'));
const ts = require('typescript');
const vue = require('vue');
const sfc = require('@vue/compiler-sfc');
const runArg = process.argv.indexOf('--run-id');
const runId = runArg < 0 ? `independent-${randomUUID()}` : process.argv[runArg + 1];
assert(/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(runId || ''), 'valid --run-id required');
assert(process.argv.slice(2).every((arg, index, args) => arg === '--run-id' || args[index - 1] === '--run-id'), 'unknown argument');
const output = path.join(root, 'verification/a220', runId, 'independent-form-permission-contract.json');
assert(!existsSync(output), 'result already exists; choose a new --run-id');
const sourceRecords = new Map();
const compiledCache = new Map();
const checks = [];
const failures = [];
const mounted = new Set();
const observedApiFunctions = new Set();
const groups = {
  outsourcing: 'production.document',
  requisition: 'purchase.order',
  purchasePlan: 'purchase.order',
  productionPlan: 'production.task',
  productionTask: 'production.task',
  salesOut: 'sales.out',
  materialScrap: 'production.document'
};
// These expectations are explicit contract inputs, never computed from production policy.
const roles = [
  { name: 'empty', suffixes: [], read: false, create: false, audit: false, reverse: false, delete: false },
  { name: 'R', suffixes: ['read'], read: true, create: false, audit: false, reverse: false, delete: false },
  { name: 'RC', suffixes: ['read', 'create'], read: true, create: true, audit: false, reverse: false, delete: false },
  { name: 'RA', suffixes: ['read', 'audit'], read: true, create: false, audit: true, reverse: false, delete: false },
  { name: 'RV', suffixes: ['read', 'reverse'], read: true, create: false, audit: false, reverse: true, delete: false },
  { name: 'RD', suffixes: ['read', 'delete'], read: true, create: false, audit: false, reverse: false, delete: true }
];
const specs = [
  { id: 'outsourcing', file: 'frontend/src/modules/outsourcing/OutsourcingDocumentForm.vue',
    load: 'loadDocument', readApi: 'fetchOutsourcingWorkOrder', saveApi: 'saveOutsourcingWorkOrder',
    auditApi: 'auditOutsourcingWorkOrder', reverseApi: 'reverseOutsourcingWorkOrder' },
  { id: 'requisition', file: 'frontend/src/modules/purchase/purchase-requisition/PurchaseRequisitionForm.vue',
    load: 'loadDocument', readApi: 'fetchPurchaseRequisitionDetail', saveApi: 'savePurchaseRequisitionDraft',
    auditApi: 'auditPurchaseRequisition', reverseApi: 'reversePurchaseRequisition' },
  { id: 'purchasePlan', file: 'frontend/src/modules/purchase/purchase-plan/PurchasePlanForm.vue',
    load: 'loadDocument', readApi: 'fetchPurchasePlanDetail',
    auditApi: 'auditPurchasePlan', reverseApi: 'reversePurchasePlan', deleteApi: 'deletePurchasePlanDraft' },
  { id: 'productionPlan', file: 'frontend/src/modules/production/production-plan/ProductionPlanForm.vue',
    load: 'loadPlan', readApi: 'fetchProductionPlanDetail', saveApi: 'createProductionPlan',
    auditApi: 'auditProductionPlan', reverseApi: 'reverseProductionPlan' },
  { id: 'productionTask', file: 'frontend/src/modules/production/production-task/ProductionTaskForm.vue',
    load: 'loadByBillNo', readApi: 'fetchProductionTaskDetail', saveApi: 'createProductionTask',
    auditApi: 'auditProductionTask', reverseApi: 'reverseProductionTask', voidApi: 'voidProductionTask' },
  { id: 'salesOut', file: 'frontend/src/modules/sales/sales-out/useSalesOutDocument.ts',
    factory: 'useSalesOutDocument', load: 'loadByBillNo', readApi: 'fetchDocumentDetail',
    saveApi: 'saveDocumentDraft', auditApi: 'auditDocument', reverseApi: 'reverseDocument',
    deleteApi: 'deleteDocument', voidApi: 'voidDocumentHardened' },
  { id: 'materialScrap', file: 'frontend/src/modules/production/material-scrap/useMaterialScrapDocument.ts',
    factory: 'useMaterialScrapDocument', load: 'loadByBillNo', readApi: 'fetchMaterialScrapDetail',
    saveApi: 'saveMaterialScrapDraft', auditApi: 'auditMaterialScrap', reverseApi: 'reverseMaterialScrap',
    deleteApi: 'deleteMaterialScrap', voidApi: 'voidDocumentHardened' }
];
const byId = Object.fromEntries(specs.map(spec => [spec.id, spec]));
const startedAt = new Date().toISOString();
const result = {
  task: 'A220', runId, startedAt, status: 'RUNNING',
  mode: 'actual-setup-and-composable-permission-contract',
  provenance: {
    setup: 'Complete current SFC setup compiled with @vue/compiler-sfc; ordinary compiler return bindings inspected through the mounted Vue instance.',
    composables: 'Actual exported composables called inside a real mounted Vue setup.',
    session: 'Actual stores/session.ts refs and hasPermission; actual app/documentPermissions.ts; neither is mocked.',
    renderer: 'Real Vue custom in-memory renderer with mounted, watch, nextTick and beforeUnmount.',
    replaced: ['Child visual components and template rendering', 'API transport functions with call-recording controlled responses'],
    expectations: 'Fixed role codes and expected capabilities written independently of production permission mapping.',
    rawCredentials: false, realNetworkCalls: 0
  },
  limits: [
    'This is a deterministic frontend contract, not browser, HTTP authorization, database, lock-transport, migration or full-regression acceptance.',
    'It executes setup and action handlers; it does not render or click StandardDocument or EntryTable templates.',
    'Service transport is replaced. Source-projection payload minimization, backend scope and dedicated BOM permissions require separate gates.',
    'Controlled late detail responses cover each of the seven entries; this does not enumerate every asynchronous candidate/output helper.'
  ],
  checks, failures
};
const clone = value => JSON.parse(JSON.stringify(value));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const allCodes = group => ['read', 'create', 'audit', 'reverse', 'delete'].map(action => group + '.' + action);
function codesFor(spec, roleName) {
  const role = roles.find(item => item.name === roleName);
  assert(role, 'known fixed role');
  return role.suffixes.map(suffix => groups[spec.id] + '.' + suffix);
}
function eq(actual, expected, label) { assert.deepEqual(actual, expected, label); }
function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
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
  const previous = sourceRecords.get(relative);
  if (previous) eq(sha256, previous.sha256, 'tracked input changed during this run: ' + relative);
  else sourceRecords.set(relative, { file: relative, sha256 });
  return bytes.toString('utf8');
}

function createLoader(api) {
  const modules = new Map();
  const inertComponent = { __esModule: true, default: vue.defineComponent({ render: () => null }) };
  const context = vm.createContext({
    console, crypto: { randomUUID }, setTimeout, clearTimeout, URL,
    window: { confirm: () => true, setTimeout, clearTimeout, open: () => { throw new Error('Unexpected window.open'); } },
    document: { querySelector: () => null, getElementById: () => null },
    fetch: () => { throw new Error('Native network is forbidden in this contract'); },
    WebSocket: class { constructor() { throw new Error('WebSocket is forbidden'); } },
    XMLHttpRequest: class { constructor() { throw new Error('XHR is forbidden'); } }
  });
  function load(filename) {
    filename = path.resolve(filename);
    if (modules.has(filename)) return modules.get(filename).exports;
    assert(filename.startsWith(path.join(root, 'frontend/src') + path.sep), 'loader escaped frontend source');
    const source = recordSource(filename);
    let compiled = compiledCache.get(filename);
    if (!compiled) {
      let input = source;
      if (filename.endsWith('.vue')) {
        const parsed = sfc.parse(source, { filename });
        assert.equal(parsed.errors.length, 0, 'SFC parse error: ' + filename);
        assert(parsed.descriptor.scriptSetup, 'actual setup is required');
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
      assert(request.startsWith('.'), 'unexpected package import: ' + request);
      const target = path.resolve(path.dirname(filename), request);
      if (target.endsWith('.vue')) return inertComponent;
      if (target.startsWith(path.join(root, 'frontend/src/services') + path.sep)) {
        // No service module, API client, fetch implementation or credentials are loaded.
        return new Proxy({}, { get: (_object, name) => name === '__esModule' ? true
          : (...args) => {
            assert(/^(fetch|audit|save|create|reverse|delete|push|lifecycle|void|redReverse|export|print|stockIn)/.test(String(name)),
              'non-transport service helper is outside this contract: ' + String(name));
            return api.call(String(name), args);
          } });
      }
      return load(path.extname(target) ? target : target + '.ts');
    };
    compiled.runInContext(context)(localRequire, module, module.exports);
    return module.exports;
  }
  return { load };
}

function fixture(spec, billNo = 'MEM-A220-ORIGINAL', status = 'DRAFT') {
  const document = {
    id: 'memory-document', billNo, status, version: 1, billDate: '2026-10-06', currency: 'CNY',
    sourcePlanNo: 'MEM-PLAN', sourceRequisitionNo: 'MEM-REQ', sourceBillNo: 'MEM-SOURCE',
    sourceIssueNo: 'MEM-ISSUE', sourceType: 'SELF', sourceKind: 'MANUAL',
    supplierCode: 'MEM-SUP', supplierName: '内存供应商', customerCode: 'MEM-CUSTOMER', customer: '内存客户',
    warehouseCode: 'MEM-WH', bomCode: 'MEM-BOM', qty: 2, departmentCode: 'MEM-DEP',
    closeStatus: 'OPEN', frozenStatus: 'NORMAL', stockInStatus: 'PENDING', remark: 'synthetic ' + billNo
  };
  const line = {
    id: 'memory-line', lineNo: 1, productId: 'MEM-PRODUCT-ID', productCode: 'MEM-SKU', productName: '内存物料',
    bomCode: 'MEM-BOM', qty: 2, unit: '件', unitPrice: 5, taxRate: 13, warehouseCode: 'MEM-WH',
    supplierCode: 'MEM-SUP', supplierName: '内存供应商', planDeliveryDate: '2026-10-07',
    sourceOrderNo: 'FHTZD-MEM', sourceLineNo: 1, sourceDeliveryNoticeNo: 'FHTZD-MEM', sourceDeliveryLineNo: 1,
    remainingQty: 2, remainingOrderQty: 2, sourceIssueLineId: 'MEM-ISSUE-LINE',
    scrapQty: 2, scrapReason: '内存合同样例', reissueQty: 0, isStockIn: true, targetWarehouseCode: 'MEM-SCRAP-WH',
    stockInStatus: 'PENDING', lineCloseStatus: 'OPEN', lineFrozenStatus: 'NORMAL'
  };
  if (spec.id === 'outsourcing' || spec.id === 'productionPlan') return { ...document, lines: [line], components: [] };
  if (spec.id === 'productionTask') return {
    document, productInfo: { productCode: 'MEM-SKU', bomCode: 'MEM-BOM', taskQty: 2, warehouseCode: 'MEM-WH' },
    lines: [line]
  };
  return { document, lines: [line] };
}

async function mount(spec, options = {}) {
  const calls = [], queue = [], errors = [], warnings = [], navigation = [];
  const dirty = { value: false, markCount: 0, clearCount: 0 };
  const locked = vue.ref(false);
  let app, instance, bindings;
  const api = {
    call(name, args) {
      observedApiFunctions.add(name);
      calls.push({ name, args });
      const planned = queue[0];
      if (planned) {
        assert.equal(name, planned.name, 'controlled API call order');
        queue.shift();
        return Promise.resolve(planned.result);
      }
      // A failure response prevents incidental second requests and state transitions.
      // Both permitted and forbidden calls are captured; tests assert the exact names.
      return Promise.resolve({ ok: false, message: 'Controlled API stub', data: undefined });
    }
  };
  const loader = createLoader(api);
  const session = loader.load(path.join(root, 'frontend/src/stores/session.ts')).useSessionStore();
  session.accountSetId.value = 'MEM-TENANT-A';
  session.accountSetCode.value = 'MEM-CODE-A';
  session.authenticatedUsername.value = 'memory-contract-actor';
  session.loginEpoch.value = 1;
  session.permissionCodes.value = allCodes(groups[spec.id]);
  function changed(dirtyValue) {
    dirty.value = dirtyValue;
    if (dirtyValue) dirty.markCount += 1; else dirty.clearCount += 1;
    if (instance?.props && 'dirty' in instance.props) instance.props.dirty = dirtyValue;
  }
  const exports = loader.load(path.join(root, spec.file));
  let component;
  if (spec.factory) {
    component = vue.defineComponent({
      setup() {
        const runtime = spec.id === 'salesOut'
          ? { userName: () => '内存用户', hasPermission: session.hasPermission,
            markDirty: () => changed(true), clearDirty: () => changed(false),
            requestOpenDocument: payload => navigation.push(clone(payload)) }
          : { hasPermission: session.hasPermission, isLocked: () => locked.value,
            accountSetKey: () => session.accountSetId.value || session.accountSetCode.value };
        bindings = exports[spec.factory](runtime);
        return () => vue.h('contract-root');
      }
    });
  } else {
    component = { ...exports.default, render: () => vue.h('contract-root') };
  }
  app = renderer.createApp(component, {
    title: '内存权限合同', dirty: false, kind: options.kind || 'workOrder',
    onMarkDirty: () => changed(true), onClearDirty: () => changed(false),
    onRequestOpenDocument: payload => navigation.push(clone(payload)),
    onPushDownPurchaseOrder: billNo => navigation.push({ type: 'purchaseOrder', billNo })
  });
  app.config.errorHandler = error => errors.push(String(error));
  app.config.warnHandler = warning => warnings.push(String(warning));
  app.mount(node('root'));
  mounted.add(app);
  instance = app._instance;
  assert(instance, 'actual Vue root instance');
  if (!spec.factory) {
    bindings = instance.setupState;
    assert.equal(typeof bindings[spec.load], 'function', 'actual setup return bindings available');
    if ('dirty' in instance.props) instance.props.dirty = dirty.value;
  }
  const h = {
    spec, session, exports, calls, queue, errors, warnings, navigation, dirty, locked, bindings, instance,
    get: name => vue.unref(bindings[name]),
    set(name, value) { const current = bindings[name]; if (vue.isRef(current)) current.value = value; else bindings[name] = value; },
    permissions(codes) { session.permissionCodes.value = [...codes]; },
    role(name) { h.permissions(codesFor(spec, name)); },
    plan(name, response) { queue.push({ name, result: response }); },
    names: () => calls.map(call => call.name),
    clearCalls() { calls.length = 0; },
    async invoke(name, ...args) {
      assert.equal(typeof bindings[name], 'function', 'actual handler exists: ' + name);
      await bindings[name](...args);
      await vue.nextTick();
    },
    status(status) {
      if (spec.id === 'outsourcing') h.set('statusLabel', status === 'AUDITED' ? '已审核' : '草稿');
      else if (['requisition', 'purchasePlan', 'productionPlan'].includes(spec.id)) h.set('status', status);
      else if (spec.id === 'materialScrap') h.get('state').document.status = status;
      else h.get('form').status = status;
    },
    header: () => spec.id === 'materialScrap' ? h.get('state').document : h.get('form'),
    snapshot() {
      return clone({
        form: h.get('form') ?? null, state: h.get('state') ?? null,
        entries: h.get('entryLines') ?? h.get('lines') ?? h.get('materialLines') ?? null,
        status: h.get('status') ?? h.get('statusLabel') ?? null,
        message: h.get('message'), markCount: dirty.markCount, clearCount: dirty.clearCount
      });
    },
    dispose() { if (mounted.delete(app)) app.unmount(); },
    checkClean() {
      eq(queue.length, 0, 'all controlled responses consumed');
      eq(errors, [], 'Vue errors');
      eq(warnings, [], 'Vue warnings');
    }
  };
  if (options.seed !== false) {
    h.plan(spec.readApi, { ok: true, message: '', data: fixture(spec) });
    await h.invoke(spec.load, 'MEM-A220-ORIGINAL');
    eq(h.header().billNo, 'MEM-A220-ORIGINAL', 'fixture loaded by actual detail handler');
    eq(h.names(), [spec.readApi], 'fixture reads exactly one detail');
    h.clearCalls();
  }
  return h;
}

async function test(name, spec, fn, options = {}) {
  let h;
  const row = { name, file: spec.file, passed: false };
  checks.push(row);
  try {
    h = await mount(spec, options);
    await fn(h);
    h.dispose();
    h.checkClean();
    row.passed = true;
  } catch (error) {
    row.error = String(error?.stack || error);
    failures.push({ name, error: row.error });
  } finally {
    if (h) h.dispose();
    // Also clean up if setup/fixture loading failed before mount returned.
    for (const app of [...mounted]) { mounted.delete(app); app.unmount(); }
  }
}

async function reverse(h) {
  if (h.spec.id === 'salesOut') {
    await h.invoke('openRiskyAction', 'reverse');
    await h.invoke('confirmRiskyAction');
  } else if (h.spec.id === 'materialScrap') {
    await h.invoke('requestAction', 'reverse');
    await h.invoke('confirmAction');
  } else await h.invoke('reverse');
}
async function remove(h) {
  if (h.spec.id === 'purchasePlan') await h.invoke('remove');
  else if (h.spec.id === 'salesOut') {
    await h.invoke('deleteCurrent');
    await h.invoke('confirmDeleteDocument');
  } else {
    await h.invoke('requestAction', 'delete');
    await h.invoke('confirmAction');
  }
}
async function voidDocument(h) {
  if (h.spec.id === 'materialScrap') {
    await h.invoke('requestAction', 'void');
    // Deliberately synthetic confirmation fields. Never persisted in result JSON.
    h.set('voidReason', '内存权限合同'); h.set('voidUsername', 'memory-only'); h.set('voidPassword', 'synthetic-not-a-real-secret');
    await h.invoke('confirmAction');
  } else {
    await h.invoke('openLifecycleAction', 'void');
    h.set('lifecycleReason', '内存权限合同');
    await h.invoke('confirmLifecycleAction');
  }
}
function expectedCalls(h, api, allowed) {
  eq(h.names(), allowed ? [api] : [], 'fixed permission expectation: ' + api);
  h.clearCalls();
}

try {
  for (const spec of specs) {
    for (const role of roles) {
      await test(spec.id + ' fixed ' + role.name + ' action matrix', spec, async h => {
        h.role(role.name);
        eq(h.get('canRead'), role.read, 'read capability');
        eq(h.get('canCreate'), role.create, 'create capability');
        if (spec.saveApi) {
          eq(h.get('canSave'), role.create, 'saved draft canSave');
          await h.invoke('save');
          expectedCalls(h, spec.saveApi, role.create);
        } else {
          eq(typeof h.bindings.save, 'undefined', 'generated purchase plan has no save entry');
        }
        eq(h.get('canAudit'), role.audit, 'audit is independent of create');
        await h.invoke('audit');
        expectedCalls(h, spec.auditApi, role.audit);
        h.status('AUDITED');
        eq(h.get('canReverse'), role.reverse, 'reverse capability');
        await reverse(h);
        expectedCalls(h, spec.reverseApi, role.reverse);
        h.status('DRAFT');
        if (spec.deleteApi) {
          eq(h.get('canDelete'), role.delete, 'delete capability');
          await remove(h);
          expectedCalls(h, spec.deleteApi, role.delete);
        }
        if (spec.voidApi) {
          eq(h.get('canVoid'), role.delete, 'void uses delete authority');
          await voidDocument(h);
          expectedCalls(h, spec.voidApi, role.delete);
        }
        await h.invoke(spec.load, 'MEM-READ-PROBE');
        expectedCalls(h, spec.readApi, role.read);
      });
    }
    for (const action of ['create', 'audit', 'reverse', 'delete']) {
      await test(spec.id + ' ' + action + ' without R fails closed', spec, async h => {
        h.permissions([groups[spec.id] + '.' + action]);
        eq(h.get('canRead'), false, 'missing R');
        eq(h.get('canCreate'), false, 'C without R');
        if (spec.saveApi) await h.invoke('save');
        await h.invoke('audit');
        h.status('AUDITED'); await reverse(h); h.status('DRAFT');
        if (spec.deleteApi) await remove(h);
        if (spec.voidApi) await voidDocument(h);
        await h.invoke(spec.load, 'MEM-NO-READ');
        eq(h.names(), [], 'no API without R');
      });
    }
  }

  for (const kind of ['workOrder', 'issue', 'receipt', 'return', 'scrap']) {
    const apiNames = {
      workOrder: ['fetchOutsourcingWorkOrder', 'auditOutsourcingWorkOrder'],
      issue: ['fetchOutsourcingIssue', 'auditOutsourcingIssue'],
      receipt: ['fetchOutsourcingReceipt', 'auditOutsourcingReceipt'],
      return: ['fetchOutsourcingReturn', 'auditOutsourcingReturn'],
      scrap: ['fetchOutsourcingScrap', 'auditOutsourcingScrap']
    };
    const spec = { ...byId.outsourcing, readApi: apiNames[kind][0], auditApi: apiNames[kind][1] };
    await test('outsourcing ' + kind + ' saved RA audit never saves', spec, async h => {
      h.role('RA'); await h.invoke('audit');
      eq(h.names(), [spec.auditApi], 'audit only, no save/push');
    }, { kind });
    await test('outsourcing ' + kind + ' unsaved or RC cannot audit', spec, async h => {
      h.role('RC'); await h.invoke('audit'); eq(h.names(), [], 'RC cannot audit saved document');
      h.role('RA'); h.header().billNo = '';
      await h.invoke('audit'); eq(h.names(), [], 'RA cannot create an implicit draft');
    }, { kind });
  }
  await test('unknown outsourcing kind fails closed', byId.outsourcing, async h => {
    eq(h.get('canRead'), false, 'unknown kind read');
    eq(h.get('canCreate'), false, 'unknown kind create');
    await h.invoke('save'); await h.invoke('audit'); await h.invoke('reverse');
    await h.invoke('loadDocument', 'MEM-UNKNOWN'); await h.invoke('primaryPush'); await h.invoke('secondaryPush');
    eq(h.names(), [], 'unknown kind has no API path');
  }, { kind: 'unknown-kind', seed: false });

  for (const spec of [byId.requisition, byId.purchasePlan]) {
    await test(spec.id + ' startNew preserves generated-only capability', spec, async h => {
      h.role('RC');
      const billNo = h.header().billNo;
      await h.invoke('startNew');
      eq(h.header().billNo, billNo, 'unsupported create cannot replace existing generated document');
      eq(h.names(), [], 'startNew never creates a generated-only document');
      if (spec.id === 'purchasePlan') eq(typeof h.bindings.save, 'undefined', 'no plan save endpoint invented');
    });
  }
  await test('production plan compound push uses only production R+C', byId.productionPlan, async h => {
    h.status('AUDITED'); h.role('RC');
    eq(h.session.permissionCodes.value.some(code => code.startsWith('purchase.')), false, 'no purchase grant in fixture');
    eq(h.get('canPushDown'), true, 'compound push permitted by production plan RC');
    await h.invoke('pushDown'); expectedCalls(h, 'pushDownProductionPlan', true);
    h.role('RA'); await h.invoke('pushDown'); eq(h.names(), [], 'audit does not imply compound create');
  });
  await test('production task push requires target create and retains source read', byId.productionTask, async h => {
    h.status('AUDITED'); h.permissions(['production.task.read', 'production.document.read', 'production.document.create']);
    eq(h.get('canPushDown'), true, 'source R plus target RC');
    await h.invoke('pushDownMaterialIssue'); expectedCalls(h, 'pushDownProductionTaskMaterialIssue', true);
    h.role('RC'); eq(h.get('canPushDown'), false, 'source create alone grants no target create');
    await h.invoke('pushDownMaterialIssue'); eq(h.names(), [], 'target creation remains denied');
  });

  for (const spec of [byId.productionTask, byId.salesOut, byId.materialScrap]) {
    await test(spec.id + ' void confirmation rechecks revoked D', spec, async h => {
      h.role('RD');
      if (spec.id === 'materialScrap') {
        await h.invoke('requestAction', 'void');
        h.set('voidReason', '内存权限合同'); h.set('voidUsername', 'memory-only'); h.set('voidPassword', 'synthetic-not-a-real-secret');
      } else await h.invoke('openLifecycleAction', 'void');
      h.role('R');
      await h.invoke(spec.id === 'materialScrap' ? 'confirmAction' : 'confirmLifecycleAction');
      eq(h.names(), [], 'revoked delete cannot pass confirmation');
    });
  }
  for (const spec of [byId.salesOut, byId.materialScrap]) {
    await test(spec.id + ' reverse confirmation rechecks revoked V', spec, async h => {
      h.status('AUDITED'); h.role('RV');
      await h.invoke(spec.id === 'salesOut' ? 'openRiskyAction' : 'requestAction', 'reverse');
      h.role('R');
      await h.invoke(spec.id === 'salesOut' ? 'confirmRiskyAction' : 'confirmAction');
      eq(h.names(), [], 'revoked reverse cannot pass confirmation');
    });
    await test(spec.id + ' delete confirmation rechecks revoked D', spec, async h => {
      h.role('RD');
      if (spec.id === 'salesOut') await h.invoke('deleteCurrent'); else await h.invoke('requestAction', 'delete');
      h.role('R');
      await h.invoke(spec.id === 'salesOut' ? 'confirmDeleteDocument' : 'confirmAction');
      eq(h.names(), [], 'revoked delete cannot pass confirmation');
    });
  }
  await test('sales unknown risky action cannot fall back to reverse', byId.salesOut, async h => {
    h.status('AUDITED'); h.role('RV');
    await h.invoke('openRiskyAction', 'not-an-action');
    await h.invoke('confirmRiskyAction');
    eq(h.names(), [], 'unknown risky action is closed');
  });
  await test('sales red reverse requires V and does not require C', byId.salesOut, async h => {
    h.status('AUDITED'); h.role('RV');
    eq(h.get('canRedReverse'), true, 'red reverse allowed by RV without C');
    await h.invoke('openRiskyAction', 'redReverse'); await h.invoke('confirmRiskyAction');
    expectedCalls(h, 'redReverseDocument', true);
    h.role('RA'); eq(h.get('canRedReverse'), false, 'A does not include red reverse');
    await h.invoke('openRiskyAction', 'redReverse'); await h.invoke('confirmRiskyAction');
    eq(h.names(), [], 'audit role cannot red reverse');
  });
  for (const action of ['close', 'freeze']) {
    await test('production task ' + action + ' uses A and rechecks confirmation', byId.productionTask, async h => {
      h.status('AUDITED'); h.role('RA');
      await h.invoke('openLifecycleAction', action); await h.invoke('confirmLifecycleAction');
      expectedCalls(h, 'lifecycleProductionTask', true);
      await h.invoke('cancelLifecycleAction');
      h.role('RV'); await h.invoke('openLifecycleAction', action); await h.invoke('confirmLifecycleAction');
      eq(h.names(), [], 'V does not include state maintenance');
      h.role('RA'); await h.invoke('openLifecycleAction', action); h.role('R');
      await h.invoke('confirmLifecycleAction');
      eq(h.names(), [], 'revoked A cannot pass state confirmation');
    });
  }
  for (const role of roles) {
    await test('material scrap stock actions fixed ' + role.name, byId.materialScrap, async h => {
      h.role(role.name); h.status('AUDITED'); h.header().stockInStatus = 'PENDING';
      eq(h.get('canStockAction'), role.audit, 'stock in requires A');
      await h.invoke('requestStockAction'); await h.invoke('confirmAction');
      expectedCalls(h, 'stockInMaterialScrap', role.audit);
      await h.invoke('cancelAction'); h.header().stockInStatus = 'STOCKED_IN';
      eq(h.get('canStockAction'), role.reverse, 'reverse stock in requires V');
      await h.invoke('requestStockAction'); await h.invoke('confirmAction');
      expectedCalls(h, 'reverseStockInMaterialScrap', role.reverse);
    });
  }
  await test('material scrap shared entry uses real R/C and current tenant', byId.materialScrap, async h => {
    const tenant = h.session.accountSetId.value;
    h.role('R');
    eq(h.exports.startNewMaterialScrapSharedRuntime(tenant), false, 'shared startNew requires C');
    eq(h.exports.applyMaterialScrapSharedDetail('MEM-OTHER-TENANT', fixture(h.spec), 'MEM-A220-ORIGINAL'), false, 'shared apply rejects stale tenant key');
    h.role('empty');
    eq(h.exports.applyMaterialScrapSharedDetail(tenant, fixture(h.spec), 'MEM-A220-ORIGINAL'), false, 'shared apply requires actual R');
    h.role('RC');
    eq(h.exports.startNewMaterialScrapSharedRuntime(tenant), true, 'shared startNew accepts actual RC');
  });

  // Each load starts with real seeded state; after invalidation we snapshot and resolve
  // a visibly different synthetic response. Equal snapshots prove no stale write.
  for (const spec of specs) {
    for (const mode of ['read-revoked', 'permission-ABA', 'tenant-ABA', 'session-ABA', 'unmount']) {
      await test(spec.id + ' late detail discarded after ' + mode, spec, async h => {
        h.role('R');
        const late = deferred();
        h.plan(spec.readApi, late.promise);
        const pending = h.invoke(spec.load, 'MEM-LATE');
        eq(h.names(), [spec.readApi], 'actual async read dispatched');
        if (mode === 'read-revoked') h.role('empty');
        if (mode === 'permission-ABA') { h.role('empty'); h.role('R'); }
        if (mode === 'tenant-ABA') { h.session.accountSetId.value = 'MEM-TENANT-B'; h.session.accountSetId.value = 'MEM-TENANT-A'; }
        if (mode === 'session-ABA') { h.session.loginEpoch.value = 2; h.session.loginEpoch.value = 1; }
        if (mode === 'unmount') h.dispose();
        await vue.nextTick();
        const before = h.snapshot();
        late.resolve({ ok: true, message: '', data: fixture(spec, 'MEM-LATE', 'AUDITED') });
        await pending;
        eq(h.snapshot(), before, 'late response must not write document, message or dirty state');
      });
    }
  }
  result.status = failures.length ? 'FAIL' : 'PASS';
} catch (error) {
  result.status = 'FAIL';
  failures.push({ name: 'harness execution', error: String(error?.stack || error) });
} finally {
  for (const app of [...mounted]) { mounted.delete(app); app.unmount(); }
  result.finishedAt = new Date().toISOString();
  result.sources = [...sourceRecords.values()].sort((a, b) => a.file.localeCompare(b.file));
  result.sourceFileCount = result.sources.length;
  result.requiredProductFiles = specs.map(spec => spec.file);
  result.count = checks.length;
  result.passed = checks.filter(check => check.passed).length;
  result.failed = checks.filter(check => !check.passed).length;
  result.toolVersions = { node: process.version, vue: vue.version, typescript: ts.version, compilerSfc: sfc.version };
  result.script = { file: path.relative(root, import.meta.filename), sha256: hash(readFileSync(import.meta.filename)) };
  result.observedApiFunctions = [...observedApiFunctions].sort();
  result.cleanup = { mountedAppsRemaining: mounted.size };
  mkdirSync(path.dirname(output), { recursive: true });
  writeFileSync(output, JSON.stringify(result, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  console.log(JSON.stringify({ status: result.status, count: result.count, passed: result.passed, failed: result.failed, output }));
  if (result.status !== 'PASS') process.exitCode = 1;
}
