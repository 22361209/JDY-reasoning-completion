import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import vm from 'node:vm';

// Offline contract: complete production composable, session and permission logic;
// actual SalesOutForm/DocumentForm templates; EntryTable's three source branches
// with its complete setup and column helpers. Surrounding table layout is excluded.
const root = path.resolve(import.meta.dirname, '..');
const require = createRequire(path.join(root, 'frontend/package.json'));
const ts = require('typescript'), vue = require('vue'), sfc = require('@vue/compiler-sfc');
const frontend = file => path.join(root, 'frontend/src', file);
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const clone = value => JSON.parse(JSON.stringify(value));
const eq = (actual, expected, label) => assert.deepEqual(clone(actual), clone(expected), label);
const checks = [], pins = new Map(), compiled = new Map(), mounted = new Set();
const startedAt = new Date().toISOString();
const runIndex = process.argv.indexOf('--run-id');
const runId = runIndex < 0 ? `source-trace-${randomUUID()}` : process.argv[runIndex + 1];
assert(/^[a-zA-Z0-9_-]{1,100}$/.test(runId), 'valid --run-id required');
const output = path.join(root, 'verification/a222', runId, 'sales-out-source-trace-regression.json');
assert(!existsSync(output), 'Use a fresh run-id; historical evidence cannot be overwritten.');
const logicFile = frontend('modules/sales/sales-out/useSalesOutDocument.ts');
const salesFile = frontend('modules/sales/sales-out/SalesOutForm.vue');
const formFile = frontend('components/DocumentForm.vue');
const tableFile = frontend('components/EntryTable.vue');
const sourceColumns = ['sourceOrderNo', 'sourceLineNo', 'sourceDeliveryNoticeNo'];
const allGrants = ['sales.out.read', 'sales.out.create', 'sales.order.read'];
const sourceFields = line => Object.fromEntries(['sourceOrderNo', 'sourceLineNo', 'sourceDeliveryNoticeNo', 'sourceDeliveryLineNo']
  .map(key => [key, line[key]]));
function read(file) {
  const bytes = readFileSync(file), key = path.relative(root, file), sha = hash(bytes);
  if (pins.has(key)) assert.equal(sha, pins.get(key), `source changed during run: ${key}`);
  else pins.set(key, sha);
  return bytes.toString('utf8');
}
function astNodes(node) { return [node, ...(node.children || []).flatMap(astNodes)]; }
function sourceFragment(descriptor) {
  const nodes = astNodes(descriptor.template.ast);
  const branches = sourceColumns.map(key => {
    const branch = nodes.find(node => node.tag === 'template' && node.props?.some(prop =>
      prop.type === 7 && ['if', 'else-if'].includes(prop.name) && prop.exp?.content === `column.key === '${key}'`));
    assert(branch, `actual EntryTable branch missing: ${key}`);
    return branch.loc.source;
  });
  // Only the outer table/slots are replaced. Every source branch's body, event,
  // label, condition, test ID and the full EntryTable script remain actual source.
  return `<div><div v-for="(line, lineIndex) in lines" :key="lineIndex"><div
    v-for="column in visibleColumns.filter(item => ['sourceOrderNo', 'sourceLineNo', 'sourceDeliveryNoticeNo'].includes(item.key))"
    :key="column.key" :data-testid="columnCellTestId(column.key, lineIndex)" :data-source-column="column.key">
    ${branches[0].replace('v-else-if=', 'v-if=')}${branches.slice(1).join('')}
    </div></div></div>`;
}
function compile(file) {
  const source = read(file);
  if (compiled.has(file)) return compiled.get(file);
  let input = source;
  if (file.endsWith('.vue')) {
    const parsed = sfc.parse(source, { filename: file });
    eq(parsed.errors, [], 'SFC parses');
    const descriptor = { ...parsed.descriptor };
    if (file === tableFile) descriptor.template = sfc.parse(`<template>${sourceFragment(parsed.descriptor)}</template>`).descriptor.template;
    input = sfc.compileScript(descriptor, { id: hash(source).slice(0, 12), inlineTemplate: true }).content;
  }
  const result = ts.transpileModule(input, { fileName: file.endsWith('.vue') ? file + '.ts' : file,
    reportDiagnostics: true, compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true } });
  eq((result.diagnostics || []).filter(item => item.category === ts.DiagnosticCategory.Error)
    .map(item => ts.flattenDiagnosticMessageText(item.messageText, '\n')), [], 'TS compiles');
  const script = new vm.Script('(function(require,module,exports){\n' + result.outputText + '\n})', { filename: file });
  compiled.set(file, script);
  return script;
}
function createLoader(calls, queue) {
  const modules = new Map(), storage = new Map();
  const forbidden = () => { throw new Error('Network/browser/service access forbidden by offline contract'); };
  const context = vm.createContext({ console, setTimeout, clearTimeout, AbortController,
    localStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key) },
    document: { querySelector: () => null, removeEventListener() {}, addEventListener: forbidden },
    window: { removeEventListener() {}, addEventListener: forbidden, open: forbidden },
    fetch: forbidden, WebSocket: class { constructor() { forbidden(); } }, XMLHttpRequest: class { constructor() { forbidden(); } }
  });
  const inert = { __esModule: true, default: vue.defineComponent({ inheritAttrs: false, render: () => null }) };
  const standardShell = { __esModule: true, default: vue.defineComponent({ inheritAttrs: false,
    setup: (_props, { slots }) => () => vue.h('standard-document-test-shell', slots.default?.()) }) };
  function load(file) {
    file = path.resolve(file);
    assert(file.startsWith(frontend('') + path.sep), 'frontend-only loader');
    if (modules.has(file)) return modules.get(file).exports;
    const script = compile(file), module = { exports: {} };
    modules.set(file, module);
    const localRequire = name => {
      if (name === 'vue') return vue;
      assert(name.startsWith('.'), `unexpected dependency: ${name}`);
      const target = path.resolve(path.dirname(file), name);
      if (target.startsWith(frontend('services') + path.sep)) {
        assert(['documentApi', 'salesOrderApi', 'masterCandidateApi'].includes(path.basename(target)), `unexpected service: ${target}`);
        return new Proxy({}, { get: (_object, key) => key === '__esModule' ? true : (...args) => {
          calls.push({ name: String(key), args: clone(args) });
          const next = queue.shift(); assert(next, `unexpected service call: ${String(key)}`);
          assert.equal(String(key), next.name, 'exact controlled service order');
          return Promise.resolve(next.result);
        } });
      }
      if (target.endsWith('.vue')) {
        if ([tableFile, formFile, salesFile].includes(target)) return load(target);
        if (target === frontend('components/StandardDocument.vue')) return standardShell;
        return inert;
      }
      return load(path.extname(target) ? target : target + '.ts');
    };
    script.runInContext(context)(localRequire, module, module.exports);
    return module.exports;
  }
  return { load, storage };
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
  parentNode: child => child.parent, nextSibling: child => child.parent?.children[child.parent.children.indexOf(child) + 1] ?? null,
  setScopeId() {}, insertStaticContent() { throw new Error('Unexpected hoisted DOM content in source fragment'); }
});
function mount(component) {
  const container = node('root'), errors = [], warnings = [], app = renderer.createApp(component);
  app.config.errorHandler = error => errors.push(String(error.stack || error));
  app.config.warnHandler = warning => warnings.push(String(warning));
  app.mount(container); mounted.add(app);
  return { container, check() { eq(errors, [], 'mounted errors'); eq(warnings, [], 'mounted warnings'); },
    stop() { if (mounted.delete(app)) app.unmount(); } };
}
const tick = async () => { await Promise.resolve(); await vue.nextTick(); await Promise.resolve(); };
const descendants = target => [target, ...target.children.flatMap(descendants)];
const byId = (target, id) => descendants(target).find(item => item.props['data-testid'] === id);
const textOf = target => target.type === '#comment' ? '' : target.text + target.children.map(textOf).join('');
const compactText = target => textOf(target).replace(/\s+/g, ' ').trim();
const noticeId = index => `sales-out-line-source-order-no${index ? '-' + (index + 1) : ''}-delivery-notice-open`;
const orderId = index => `sales-out-line-source-order-no${index ? '-' + (index + 1) : ''}-open`;
const orderLineId = index => `sales-out-line-source-trace${index ? '-' + (index + 1) : ''}`;
function fixture(overrides = {}) {
  return { lineNo: 3, productCode: 'MEM-SKU', productId: 'MEM-ID', productName: '内存物料', warehouseCode: 'MEM-WH',
    unit: '件', qty: 2, unitPrice: 9, taxRate: 13, lineRemark: '',
    sourceOrderNo: 'XSDD-MEM-ORDER', sourceLineNo: 17,
    sourceDeliveryNoticeNo: 'FHTZD-MEM-NOTICE', sourceDeliveryLineNo: 4, ...overrides };
}
function detail(lines, status = 'DRAFT') {
  return { document: { billNo: 'XSCKD-MEM-OUT', customerCode: 'MEM-CUSTOMER', billDate: '2026-10-09',
    department: '销售部', ownerName: '内存测试', currency: 'CNY', status }, lines };
}
function pushDraft(lines) {
  return { billNo: '', sourceOrderNo: 'MEM-HEADER-NOT-A-TARGET', partyCode: 'MEM-CUSTOMER',
    billDate: '2026-10-09', department: '销售部', ownerName: '内存测试', lines };
}
function setup(grants = allGrants) {
  const calls = [], queue = [], navigation = [], loader = createLoader(calls, queue);
  const session = loader.load(frontend('stores/session.ts')).useSessionStore();
  session.authenticatedUsername.value = 'MEM-A222'; session.accountSetId.value = 'MEM-TENANT'; session.loginEpoch.value = 1;
  session.permissionCodes.value = grants;
  return { ...loader, session, calls, queue, navigation };
}
function logicHarness(grants = allGrants) {
  const h = setup(grants), useDocument = h.load(logicFile).useSalesOutDocument;
  h.view = mount({ setup() {
    h.doc = useDocument({ userName: () => '内存测试', hasPermission: h.session.hasPermission,
      markDirty() {}, clearDirty() {}, requestOpenDocument: payload => h.navigation.push(clone(payload)) });
    return () => vue.h('logic-test');
  } });
  return h;
}
function salesHarness(grants = allGrants) {
  const h = setup(grants), component = h.load(salesFile).default;
  h.view = mount({ setup: () => () => vue.h(component, { ref: exposed => { h.exposed = exposed; },
    title: '销售出库单', subtitle: '', statusClass: '', locked: false, dirty: false, userName: '内存测试',
    hasPermission: h.session.hasPermission, onRequestOpenDocument: payload => h.navigation.push(clone(payload)) }) });
  return h;
}
function defaultProps(component, extras) {
  const props = {};
  for (const [key, value] of Object.entries(component.props)) if (value.required) {
    const type = Array.isArray(value.type) ? value.type[0] : value.type;
    props[key] = type?.name === 'Boolean' ? false : type?.name === 'Number' ? 0 : type?.name === 'Array' ? [] : type?.name === 'String' ? '' : null;
  }
  return { ...props, ...extras };
}
function sharedHarness(kind, options = {}) {
  const h = setup(), component = h.load(kind === 'table' ? tableFile : formFile).default;
  h.props = vue.reactive(defaultProps(component, { lines: [fixture()], form: { ...detail([]).document, partyCode: 'MEM-CUSTOMER', lines: [fixture()] },
    testPrefix: 'sales-out', currentBillNo: '', isDraft: true, isDocumentForm: true,
    showSourceLineColumn: true, totalAmount: '18.00', selectorOptions: [], knownProductOptions: [],
    draggingLineIndex: null, highlightedSourceLineNo: null, ...options }));
  h.events = [];
  h.view = mount({ setup: () => () => vue.h(component, { ...h.props,
    onTraceSourceOrder: (...args) => h.events.push(['order', ...args]),
    onTraceSourceDeliveryNotice: (...args) => h.events.push(['notice', ...args]) }) });
  return h;
}
async function test(name, factory, run) {
  let h;
  try { h = factory(); await run(h); h?.view?.check(); assert.equal(h?.queue?.length ?? 0, 0, 'planned service calls consumed'); checks.push({ name, passed: true }); }
  catch (error) { checks.push({ name, passed: false, error: String(error.stack || error) }); }
  finally { h?.view?.stop(); }
}
const target = (type, billNo, sourceLineNo) => ({ type, billNo, sourceLineNo });
function traceBoth(h, line) {
  h.doc.traceSourceOrder(line.sourceLineNo, line.sourceOrderNo);
  h.doc.traceSourceDeliveryNotice(line.sourceDeliveryLineNo, line.sourceDeliveryNoticeNo);
}

await test('Complete composable preserves different order and notice identities after real detail mapping', logicHarness, h => {
  h.doc.applyDetail(detail([fixture({ sourceLineNo: '17', sourceDeliveryLineNo: '4' })], 'AUDITED'));
  eq(sourceFields(h.doc.form.lines[0]), sourceFields(fixture()));
  traceBoth(h, h.doc.form.lines[0]);
  eq(h.navigation, [target('salesOrder', 'XSDD-MEM-ORDER', 17), target('deliveryNotice', 'FHTZD-MEM-NOTICE', 4)]);
  eq(h.calls, []);
});
await test('Real source selector mapping keeps two layers in an unsaved multi-notice draft', logicHarness, h => {
  h.doc.startNew();
  const selected = [fixture(), fixture({ sourceOrderNo: 'XSDD-MEM-SECOND', sourceLineNo: 29, sourceDeliveryNoticeNo: 'FHTZD-MEM-SECOND', sourceDeliveryLineNo: 8 })];
  h.doc.appendSourceSelectorLines(selected.map(line => ({ ...line, billNo: line.sourceDeliveryNoticeNo, lineNo: line.sourceDeliveryLineNo,
    customerCode: 'MEM-CUSTOMER', remainingQty: 2 })));
  assert.equal(h.doc.form.billNo, ''); assert.equal(h.doc.form.sourceOrderNo, '');
  eq(h.doc.form.lines.map(sourceFields), selected.map(sourceFields));
  for (const line of h.doc.form.lines) traceBoth(h, line);
  eq(h.navigation, selected.flatMap(line => [target('salesOrder', line.sourceOrderNo, line.sourceLineNo), target('deliveryNotice', line.sourceDeliveryNoticeNo, line.sourceDeliveryLineNo)]));
});
await test('Real push-down mapping preserves explicitly distinct source fields without header inference in tracing', logicHarness, h => {
  h.doc.applyPushDownDraft(pushDraft([fixture()]));
  eq(sourceFields(h.doc.form.lines[0]), sourceFields(fixture()));
  traceBoth(h, h.doc.form.lines[0]);
  eq(h.navigation, [target('salesOrder', 'XSDD-MEM-ORDER', 17), target('deliveryNotice', 'FHTZD-MEM-NOTICE', 4)]);
});
await test('Real save payload and controlled reload retain both identities without navigation mutating them', logicHarness, async h => {
  const rows = [fixture(), fixture({ sourceLineNo: 28, sourceDeliveryLineNo: 5 })];
  h.doc.applyPushDownDraft(pushDraft(rows));
  const before = clone(h.doc.form);
  traceBoth(h, h.doc.form.lines[1]); eq(h.doc.form, before, 'navigation is read-only');
  h.queue.push({ name: 'saveDocumentDraft', result: { ok: true, message: '', data: { billNo: 'XSCKD-MEM-OUT' } } },
    { name: 'fetchDocumentDetail', result: { ok: true, message: '', data: detail(rows) } });
  await h.doc.save();
  assert.equal(h.calls[0].args[0], 'salesOut');
  eq(h.calls[0].args[1].lines.map(sourceFields), rows.map(sourceFields));
  eq(h.calls[1].args, ['salesOut', 'XSCKD-MEM-OUT']);
  eq(h.doc.form.lines.map(sourceFields), rows.map(sourceFields));
  h.navigation.length = 0; traceBoth(h, h.doc.form.lines[1]);
  eq(h.navigation, [target('salesOrder', 'XSDD-MEM-ORDER', 28), target('deliveryNotice', 'FHTZD-MEM-NOTICE', 5)]);
});
await test('Misleading document prefixes never choose the source document type', logicHarness, h => {
  const line = fixture({ sourceOrderNo: 'FHTZD-ACTUAL-ORDER', sourceDeliveryNoticeNo: 'XSDD-ACTUAL-NOTICE' });
  h.doc.applyDetail(detail([line])); traceBoth(h, line);
  eq(h.navigation, [target('salesOrder', line.sourceOrderNo, 17), target('deliveryNotice', line.sourceDeliveryNoticeNo, 4)]);
});
for (const [name, overrides, expected] of [
  ['order number without line', { sourceLineNo: undefined }, [target('salesOrder', 'XSDD-MEM-ORDER', null), target('deliveryNotice', 'FHTZD-MEM-NOTICE', 4)]],
  ['notice number without line', { sourceDeliveryLineNo: undefined }, [target('salesOrder', 'XSDD-MEM-ORDER', 17), target('deliveryNotice', 'FHTZD-MEM-NOTICE', null)]],
  ['historical order without notice', { sourceDeliveryNoticeNo: undefined, sourceDeliveryLineNo: undefined }, [target('salesOrder', 'XSDD-MEM-ORDER', 17)]],
  ['notice without order', { sourceOrderNo: undefined, sourceLineNo: undefined }, [target('deliveryNotice', 'FHTZD-MEM-NOTICE', 4)]],
  ['orphan notice line without number', { sourceDeliveryNoticeNo: undefined }, [target('salesOrder', 'XSDD-MEM-ORDER', 17)]]
]) await test(`Actual detail/trace handles ${name}`, logicHarness, h => {
  h.doc.applyDetail(detail([fixture(overrides)])); traceBoth(h, h.doc.form.lines[0]); eq(h.navigation, expected);
});
await test('Notice-only rows expose source visibility independently of order source fields', logicHarness, h => {
  h.doc.applyDetail(detail([fixture({ sourceOrderNo: undefined, sourceLineNo: undefined })]));
  assert.equal(h.doc.showSourceLineColumn.value, false);
  assert.equal(h.doc.showDeliveryNoticeSource.value, true);
});
await test('Unknown numbers, mismatched lines and cross-layer arguments cannot navigate', logicHarness, h => {
  h.doc.applyDetail(detail([fixture(), fixture({ sourceOrderNo: 'XSDD-OTHER', sourceLineNo: 19,
    sourceDeliveryNoticeNo: 'FHTZD-OTHER', sourceDeliveryLineNo: 6 })]));
  for (const [method, args] of [
    ['traceSourceOrder', [17, 'XSDD-UNKNOWN']], ['traceSourceOrder', [19, 'XSDD-MEM-ORDER']],
    ['traceSourceOrder', [4, 'FHTZD-MEM-NOTICE']], ['traceSourceDeliveryNotice', [4, 'FHTZD-UNKNOWN']],
    ['traceSourceDeliveryNotice', [6, 'FHTZD-MEM-NOTICE']], ['traceSourceDeliveryNotice', [17, 'XSDD-MEM-ORDER']]
  ]) h.doc[method](...args);
  eq(h.navigation, []); eq(h.calls, []);
});
await test('Notice line is never substituted from matching order line or current row number', logicHarness, h => {
  h.doc.applyDetail(detail([fixture({ sourceDeliveryLineNo: undefined })]));
  h.doc.traceSourceDeliveryNotice(17, 'FHTZD-MEM-NOTICE');
  h.doc.traceSourceDeliveryNotice(3, 'FHTZD-MEM-NOTICE');
  eq(h.navigation, []);
  h.doc.traceSourceDeliveryNotice(undefined, 'FHTZD-MEM-NOTICE');
  eq(h.navigation, [target('deliveryNotice', 'FHTZD-MEM-NOTICE', null)]);
});
await test('Same-notice rows with and without a line retain the exact clicked line identity', logicHarness, h => {
  h.doc.applyDetail(detail([fixture({ sourceDeliveryLineNo: 7 }), fixture({ sourceDeliveryLineNo: undefined })]));
  h.doc.traceSourceDeliveryNotice(undefined, 'FHTZD-MEM-NOTICE');
  h.doc.traceSourceDeliveryNotice(7, 'FHTZD-MEM-NOTICE');
  eq(h.navigation, [target('deliveryNotice', 'FHTZD-MEM-NOTICE', null), target('deliveryNotice', 'FHTZD-MEM-NOTICE', 7)]);
});
await test('Notice navigation requires an explicit nonblank number even when real notice rows exist', logicHarness, h => {
  h.doc.applyDetail(detail([fixture()]));
  for (const args of [[], [4], [undefined, ''], [4, '  ']]) h.doc.traceSourceDeliveryNotice(...args);
  eq(h.navigation, []);
});
await test('Empty sources and unrelated header values do not fabricate navigation', logicHarness, h => {
  h.doc.applyDetail(detail([fixture({ sourceOrderNo: undefined, sourceLineNo: undefined, sourceDeliveryNoticeNo: undefined, sourceDeliveryLineNo: undefined })]));
  h.doc.form.sourceOrderNo = 'FHTZD-HEADER-ONLY';
  h.doc.traceSourceOrder(); h.doc.traceSourceDeliveryNotice();
  eq(h.navigation, []);
  assert.equal(h.doc.canTraceSourceOrder.value, false);
  assert.equal(h.doc.showDeliveryNoticeSource.value, false);
});
for (const [name, grants, expected] of [
  ['no grants', [], []], ['sales-order read alone', ['sales.order.read'], []],
  ['write without read', ['sales.out.create', 'sales.order.create'], []],
  ['sales-out read without sales-order read', ['sales.out.read'], [target('deliveryNotice', 'FHTZD-MEM-NOTICE', 4)]],
  ['both actual read grants', ['sales.out.read', 'sales.order.read'], [target('salesOrder', 'XSDD-MEM-ORDER', 17), target('deliveryNotice', 'FHTZD-MEM-NOTICE', 4)]]
]) await test(`Live permission change: ${name}`, logicHarness, h => {
  h.doc.applyDetail(detail([fixture()])); h.session.permissionCodes.value = grants;
  traceBoth(h, h.doc.form.lines[0]); eq(h.navigation, expected); eq(h.calls, []);
  assert.equal(h.doc.canTraceSourceOrder.value, grants.includes('sales.out.read') && grants.includes('sales.order.read'));
});
await test('Unmount invalidates both navigation paths even with formerly readable source rows', logicHarness, h => {
  h.doc.applyDetail(detail([fixture()])); h.view.stop(); traceBoth(h, h.doc.form.lines[0]); eq(h.navigation, []);
});

for (const status of ['DRAFT', 'AUDITED']) await test(`Mounted ${status} SalesOutForm forwards all three real source controls through DocumentForm`, salesHarness, async h => {
  h.exposed.applyDetail(detail([fixture(), fixture({ sourceOrderNo: 'XSDD-SECOND', sourceLineNo: 31,
    sourceDeliveryNoticeNo: 'FHTZD-SECOND', sourceDeliveryLineNo: 9 })], status)); await tick(); h.view.check();
  for (const [index, line] of [fixture(), fixture({ sourceOrderNo: 'XSDD-SECOND', sourceLineNo: 31,
    sourceDeliveryNoticeNo: 'FHTZD-SECOND', sourceDeliveryLineNo: 9 })].entries()) {
    const order = byId(h.view.container, orderId(index)), orderLine = byId(h.view.container, orderLineId(index));
    const notice = byId(h.view.container, noticeId(index));
    assert(order && orderLine && notice, 'all separate controls render');
    assert.equal(compactText(order), line.sourceOrderNo, 'A98 order-number text unchanged');
    assert.equal(compactText(orderLine), `#${line.sourceLineNo}`, 'A98 order-line text unchanged');
    assert.equal(compactText(notice), `${line.sourceDeliveryNoticeNo} / #${line.sourceDeliveryLineNo}`);
    assert.equal(notice.props.title, `来源发货通知 ${line.sourceDeliveryNoticeNo} / #${line.sourceDeliveryLineNo}`, 'notice has an honest visible-label tooltip');
    for (const control of [order, orderLine, notice]) control.props.onClick();
    eq(h.navigation.slice(index * 3), [target('salesOrder', line.sourceOrderNo, line.sourceLineNo),
      target('salesOrder', line.sourceOrderNo, line.sourceLineNo), target('deliveryNotice', line.sourceDeliveryNoticeNo, line.sourceDeliveryLineNo)]);
  }
  eq(h.calls, []);
});
await test('Mounted unsaved push-down uses exact notice target while preserving A98 order controls', salesHarness, async h => {
  h.exposed.applyPushDownDraft(pushDraft([fixture()])); await tick(); h.view.check();
  byId(h.view.container, orderLineId(0)).props.onClick(); byId(h.view.container, noticeId(0)).props.onClick();
  eq(h.navigation, [target('salesOrder', 'XSDD-MEM-ORDER', 17), target('deliveryNotice', 'FHTZD-MEM-NOTICE', 4)]);
});
await test('Mounted notice-only row shows notice link when both order source columns are unavailable', salesHarness, async h => {
  h.exposed.applyDetail(detail([fixture({ sourceOrderNo: undefined, sourceLineNo: undefined })])); await tick(); h.view.check();
  assert.equal(byId(h.view.container, orderId(0)), undefined); assert.equal(byId(h.view.container, orderLineId(0)), undefined);
  const notice = byId(h.view.container, noticeId(0)); assert(notice); notice.props.onClick();
  eq(h.navigation, [target('deliveryNotice', 'FHTZD-MEM-NOTICE', 4)]);
});
await test('Mounted historical order does not fabricate a notice control', salesHarness, async h => {
  h.exposed.applyDetail(detail([fixture({ sourceDeliveryNoticeNo: undefined, sourceDeliveryLineNo: undefined })])); await tick(); h.view.check();
  assert(byId(h.view.container, orderId(0))); assert.equal(byId(h.view.container, noticeId(0)), undefined);
  assert(!descendants(h.view.container).some(item => item.props['data-source-column'] === 'sourceDeliveryNoticeNo'));
});
await test('Mounted mixed rows show notice only for actual rows and omit missing notice line rather than borrow order line', salesHarness, async h => {
  h.exposed.applyDetail(detail([fixture({ sourceDeliveryLineNo: undefined }), fixture({ sourceDeliveryNoticeNo: undefined })])); await tick(); h.view.check();
  const notice = byId(h.view.container, noticeId(0)); assert(notice);
  assert.equal(compactText(notice), 'FHTZD-MEM-NOTICE'); assert.equal(byId(h.view.container, noticeId(1)), undefined);
  notice.props.onClick(); eq(h.navigation, [target('deliveryNotice', 'FHTZD-MEM-NOTICE', null)]);
});
await test('Mounted same-notice rows keep the line-less second row unhighlighted rather than use first row line', salesHarness, async h => {
  h.exposed.applyDetail(detail([fixture({ sourceDeliveryLineNo: 7 }), fixture({ sourceDeliveryLineNo: undefined })])); await tick(); h.view.check();
  const notice = byId(h.view.container, noticeId(1)); assert(notice); assert.equal(compactText(notice), 'FHTZD-MEM-NOTICE');
  notice.props.onClick(); eq(h.navigation, [target('deliveryNotice', 'FHTZD-MEM-NOTICE', null)]);
});
await test('Mounted order-number-only source retains number navigation and has no fabricated order-line link', salesHarness, async h => {
  h.exposed.applyDetail(detail([fixture({ sourceLineNo: undefined })])); await tick(); h.view.check();
  const order = byId(h.view.container, orderId(0)); assert(order); assert.equal(byId(h.view.container, orderLineId(0)), undefined);
  order.props.onClick(); eq(h.navigation, [target('salesOrder', 'XSDD-MEM-ORDER', null)]);
});
await test('Captured old controls cannot open source targets removed by a later detail load', salesHarness, async h => {
  h.exposed.applyDetail(detail([fixture()])); await tick(); h.view.check();
  const oldOrderClick = byId(h.view.container, orderId(0)).props.onClick;
  const oldNoticeClick = byId(h.view.container, noticeId(0)).props.onClick;
  h.exposed.applyDetail(detail([fixture({ sourceOrderNo: 'XSDD-REPLACED', sourceDeliveryNoticeNo: 'FHTZD-REPLACED' })])); await tick();
  oldOrderClick(); oldNoticeClick(); eq(h.navigation, []);
});
await test('Mounted handlers recheck actual grants after visible controls were rendered', salesHarness, async h => {
  h.exposed.applyDetail(detail([fixture()])); await tick();
  const order = byId(h.view.container, orderId(0)), notice = byId(h.view.container, noticeId(0));
  h.session.permissionCodes.value = ['sales.order.read']; order.props.onClick(); notice.props.onClick(); eq(h.navigation, []);
  h.session.permissionCodes.value = ['sales.out.read']; order.props.onClick(); notice.props.onClick();
  eq(h.navigation, [target('deliveryNotice', 'FHTZD-MEM-NOTICE', 4)]);
});
for (const kind of ['table', 'form']) await test(`Shared ${kind} is default-off and explicitly enabled event preserves notice argument order`, () => sharedHarness(kind), async h => {
  h.view.check(); assert.equal(byId(h.view.container, noticeId(0)), undefined);
  assert(byId(h.view.container, orderId(0))); assert(byId(h.view.container, orderLineId(0)));
  h.props.showDeliveryNoticeSource = true; await tick(); h.view.check();
  const notice = byId(h.view.container, noticeId(0)); assert(notice); notice.props.onClick();
  byId(h.view.container, orderLineId(0)).props.onClick();
  eq(h.events, [['notice', 4, 'FHTZD-MEM-NOTICE'], ['order', 17, 'XSDD-MEM-ORDER']]);
  h.props.showDeliveryNoticeSource = false; await tick(); assert.equal(byId(h.view.container, noticeId(0)), undefined);
});
await test('Real column policy labels notice honestly and cannot activate it through saved preferences on unrelated forms', () => setup(), h => {
  const columns = h.load(frontend('components/entry-table/useEntryTableColumns.ts'));
  const options = { showSourceLineColumn: true, showExecutionColumns: false };
  const off = columns.buildDefaultEntryColumns(options).find(column => column.key === 'sourceDeliveryNoticeNo');
  assert(off); assert.equal(off.title, '来源发货通知'); assert.equal(off.visible, false);
  assert.equal(Boolean(columns.isColumnAvailable({ ...off, visible: true }, options)), false);
  const onOptions = { ...options, showDeliveryNoticeSource: true, showSourceLineColumn: false };
  const on = columns.buildDefaultEntryColumns(onOptions).find(column => column.key === 'sourceDeliveryNoticeNo');
  assert.equal(on.visible, true); assert.equal(Boolean(columns.isColumnAvailable(on, onOptions)), true);
});
await test('Only SalesOutForm opts into new shared visibility; static A98 contract still asserts order fields', () => setup(), () => {
  function vueFiles(dir) { return readdirSync(dir, { withFileTypes: true }).flatMap(item => item.isDirectory()
    ? vueFiles(path.join(dir, item.name)) : item.name.endsWith('.vue') ? [path.join(dir, item.name)] : []); }
  const optIns = vueFiles(frontend('modules')).filter(file => read(file).includes('show-delivery-notice-source'));
  eq(optIns.map(file => path.relative(root, file)), [path.relative(root, salesFile)]);
  const legacy = read(path.join(root, 'scripts/a98-line-level-source-regression.mjs'));
  assert.match(legacy, /draftSourceTexts\[0\] === `\$\{data.sourceA.orderNo\} \/ #1`/);
  assert.match(legacy, /sourceDeliveryNoticeNo: data.sourceA.noticeNo/);
});

const inputChanges = [...pins].filter(([file, sha]) => hash(readFileSync(path.join(root, file))) !== sha).map(([file]) => file);
const result = { task: 'A222', runId, startedAt, finishedAt: new Date().toISOString(),
  status: checks.every(check => check.passed) && inputChanges.length === 0 && mounted.size === 0 ? 'PASS' : 'FAIL',
  count: checks.length, passed: checks.filter(check => check.passed).length, checks, inputChanges,
  sourceSha256: Object.fromEntries(pins), scriptSha256: hash(readFileSync(import.meta.filename)), cleanup: { mountedAppsRemaining: mounted.size },
  coverage: { actualCompleteModules: ['useSalesOutDocument', 'session', 'documentPermissions', 'documentModel', 'documentLifecyclePolicy', 'taxAmounts', 'entryPaste', 'EntryTable setup and column/calculation/test-ID helpers'],
    mountedActualTemplates: ['SalesOutForm', 'DocumentForm'], mountedActualFragments: sourceColumns.map(key => `EntryTable ${key} source branch`) },
  limits: ['No browser, network, database, live services, lifecycle posting, standard smoke/area or full run.',
    'Service responses for save/reload are controlled in-memory fixtures. This verifies frontend payload and mapping only, not backend persistence.',
    'StandardDocument is a controlled default-slot shell; unrelated child dialogs/field components are inert. Actual EntryTable source branches and setup are mounted, not its full table layout.',
    'deliveryNotice and salesOut intentionally share the existing sales.out.read grant; no independent notice grant is invented.',
    'A98 compatibility assertions here are offline contracts, not a rerun of its browser/API/database scenario.'] };
mkdirSync(path.dirname(output), { recursive: true });
writeFileSync(output, JSON.stringify(result, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
console.log(JSON.stringify({ status: result.status, count: result.count, passed: result.passed, output,
  failed: checks.filter(check => !check.passed).map(check => ({ name: check.name, error: check.error })) }, null, 2));
if (result.status !== 'PASS') process.exitCode = 1;
