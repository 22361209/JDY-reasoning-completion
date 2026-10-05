import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import vm from 'node:vm';

// Complete, unmodified TS modules run with real Vue and the real session store.
// Only the fetch transport and browser DOM/URL boundary are controlled here.
const root = path.resolve(import.meta.dirname, '..');
const require = createRequire(path.join(root, 'frontend/package.json'));
const vue = require('vue');
const ts = require('typescript');
const args = process.argv.slice(2);
assert(args.length === 0 || (args.length === 2 && args[0] === '--run-id'), 'usage: --run-id <fresh-id>');
const runId = args[1] ?? `document-download-${randomUUID()}`;
assert(/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(runId), 'invalid run-id');
const output = path.join(root, 'verification/a220-out01', runId, 'document-download-contract.json');
assert(!existsSync(output), 'result exists; choose a fresh run-id');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const eq = (actual, expected, message) => assert.deepEqual(actual, expected, message);
const pins = new Map(), compiled = new Map(), mounted = new Set(), pending = new Set();
const liveUrls = new Set(), attachedAnchors = new Set();
const checks = [], failures = [];
const startedAt = new Date().toISOString();
const started = performance.now();
const files = {
  api: 'frontend/src/services/documentApi.ts',
  shared: 'frontend/src/modules/documents/useDocumentModule.ts',
  salesOut: 'frontend/src/modules/sales/sales-out/useSalesOutDocument.ts',
  session: 'frontend/src/stores/session.ts',
  permission: 'frontend/src/app/documentPermissions.ts'
};
// Fixed business examples and permission codes, never derived from product maps.
const shared = { type: 'salesOrder', prefix: 'sales.order', route: 'sales-orders', output: 'sales-order', factory: 'shared' };
const independent = { type: 'salesOut', prefix: 'sales.out', route: 'sales-outs', output: 'sales-out', factory: 'salesOut' };
const consumers = [shared, independent];
const bill = 'OUT01-MEM-001';
const csv = '单据编号,备注,数量\r\nOUT01-MEM-001,"中文，含""引号""",1.000000\r\n';
const line = () => ({ lineId: 'MEM-LINE', lineNo: 1, productId: 'MEM-PRODUCT', productCode: 'MEM-SKU',
  productName: '内存商品', unit: '件', warehouseCode: 'MEM-WH', qty: 1, unitPrice: 5, taxRate: 13,
  lineRemark: '', lineCloseStatus: 'OPEN', lineFrozenStatus: 'NORMAL' });
const detail = (h, number = bill, status = 'DRAFT') => ({ document: { id: 'MEM-DOC', billNo: number,
  status, version: '9007199254740993', expectedAccountSetId: h.session.accountSetId.value,
  hasDownstream: false, billDate: '2026-10-06', customerCode: 'MEM-PARTY', supplierCode: 'MEM-PARTY',
  department: '内存部门', currency: 'CNY', closeStatus: 'OPEN', frozenStatus: 'NORMAL', remark: 'saved' }, lines: [line()] });
const csvUrl = (spec, number = bill) => `/api/documents/${spec.output}/${encodeURIComponent(number)}/export.csv`;
const response = (body = csv, disposition, status = 200) => new Response(body, {
  status, headers: disposition === undefined ? {} : { 'Content-Disposition': disposition }
});
function record(filename) {
  const relative = path.relative(root, filename), bytes = readFileSync(filename), digest = hash(bytes);
  if (pins.has(relative)) eq(digest, pins.get(relative), `input changed: ${relative}`);
  else pins.set(relative, digest);
  return bytes.toString('utf8');
}
function deferred() {
  let done, settled = false;
  const promise = new Promise(resolve => { done = resolve; });
  const item = { promise, resolve(value) { if (!settled) { settled = true; pending.delete(item); done(value); } } };
  pending.add(item);
  return item;
}
function node(type, text = '') { return { type, text, parent: null, children: [] }; }
const renderer = vue.createRenderer({
  createElement: type => node(type), createText: text => node('#text', text), createComment: text => node('#comment', text),
  setText: (target, text) => { target.text = text; },
  setElementText: (target, text) => { target.text = text; target.children = []; }, patchProp() {},
  insert(child, parent, anchor = null) {
    if (child.parent) child.parent.children.splice(child.parent.children.indexOf(child), 1);
    child.parent = parent;
    const index = anchor ? parent.children.indexOf(anchor) : -1;
    if (index < 0) parent.children.push(child); else parent.children.splice(index, 0, child);
  },
  remove(child) { if (child.parent) child.parent.children.splice(child.parent.children.indexOf(child), 1); child.parent = null; },
  parentNode: child => child.parent, nextSibling: child => child.parent?.children[child.parent.children.indexOf(child) + 1] ?? null
});
function browserBoundary() {
  const effects = { mode: '', created: [], revoked: [], anchors: [], clicks: [], events: [] };
  const objectUrls = new Map();
  class ControlledURL extends URL {
    static createObjectURL(blob) {
      effects.events.push('create-url');
      if (effects.mode === 'create-url') throw new Error('Controlled create URL failure');
      assert(blob instanceof Blob, 'actual native Blob required');
      const url = `blob:out01-memory/${randomUUID()}`;
      objectUrls.set(url, blob); liveUrls.add(url); effects.created.push({ url, blob });
      return url;
    }
    static revokeObjectURL(url) {
      effects.events.push('revoke-url');
      assert(objectUrls.has(url), 'revoke exact owned URL once');
      objectUrls.delete(url); liveUrls.delete(url); effects.revoked.push(url);
    }
  }
  const document = {
    querySelector: () => null, getElementById: () => null,
    body: { appendChild(anchor) {
      effects.events.push('append');
      if (effects.mode === 'append') throw new Error('Controlled append failure');
      assert(effects.anchors.includes(anchor), 'append owned anchor'); attachedAnchors.add(anchor); return anchor;
    } },
    createElement(tag) {
      effects.events.push('create-anchor');
      eq(tag, 'a', 'download uses anchor');
      if (effects.mode === 'create-anchor') throw new Error('Controlled anchor failure');
      const anchor = { href: '', download: '', dataset: {},
        click() {
          effects.events.push('click');
          assert(attachedAnchors.has(anchor), 'click while attached');
          if (effects.mode === 'click') throw new Error('Controlled click failure');
          assert(objectUrls.has(anchor.href), 'click owns a live Blob URL');
          effects.clicks.push({ filename: anchor.download, blob: objectUrls.get(anchor.href), url: anchor.href });
        },
        remove() {
          effects.events.push('remove'); attachedAnchors.delete(anchor);
          // This fault tests the nested finally URL release even when remove throws.
          if (effects.mode === 'remove') throw new Error('Controlled remove failure');
        }
      };
      effects.anchors.push(anchor); return anchor;
    }
  };
  return { effects, URL: ControlledURL, document, objectUrls };
}
function makeLoader(fetch, boundary) {
  const modules = new Map();
  const context = vm.createContext({ console, crypto: { randomUUID }, setTimeout, clearTimeout, AbortController,
    Blob, Response, Headers, URLSearchParams, TextEncoder, URL: boundary.URL, document: boundary.document, fetch,
    window: { setTimeout, clearTimeout, confirm: () => true, open: () => { throw new Error('Unexpected window.open'); } },
    WebSocket: class { constructor() { throw new Error('Network forbidden'); } },
    XMLHttpRequest: class { constructor() { throw new Error('Network forbidden'); } }
  });
  function load(filename) {
    filename = path.resolve(filename);
    assert(filename.startsWith(path.join(root, 'frontend/src') + path.sep), 'loader escaped frontend/src');
    if (modules.has(filename)) return modules.get(filename).exports;
    const source = record(filename);
    if (!compiled.has(filename)) {
      const result = ts.transpileModule(source, { fileName: filename,
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
        reportDiagnostics: true });
      eq((result.diagnostics || []).filter(item => item.category === ts.DiagnosticCategory.Error).length, 0, 'actual TS transpiles');
      compiled.set(filename, new vm.Script(`(function(require,module,exports){\n${result.outputText}\n})`, { filename }));
    }
    const module = { exports: {} }; modules.set(filename, module);
    const localRequire = request => {
      if (request === 'vue') return vue;
      assert(request.startsWith('.'), `unexpected dependency: ${request}`);
      const target = path.resolve(path.dirname(filename), request);
      return load(path.extname(target) ? target : `${target}.ts`);
    };
    compiled.get(filename).runInContext(context)(localRequire, module, module.exports);
    return module.exports;
  }
  return { load: relative => load(path.join(root, relative)) };
}
function harness(spec = shared, options = {}) {
  const queue = [], calls = [], unexpected = [], vueErrors = [];
  const boundary = browserBoundary();
  const transport = async (url, init = {}) => {
    const call = { url: String(url), method: init.method || 'GET' }; calls.push(call);
    const next = queue.shift();
    if (!next || call.method !== 'GET' || call.url !== next.url) {
      unexpected.push(call); throw new Error('Unexpected controlled transport call');
    }
    return await next.deliver();
  };
  const loader = makeLoader(transport, boundary);
  const session = loader.load(files.session).useSessionStore();
  session.accountSetId.value = options.codeOnly ? '' : 'MEM-ACCOUNT-A';
  session.accountSetCode.value = 'MEM-CODE-A';
  session.authenticatedUsername.value = 'memory-actor'; session.loginEpoch.value = 1;
  session.permissionCodes.value = [`${spec.prefix}.read`];
  // Both consumers import this same real helper/module instance.
  loader.load(files.permission);
  const api = loader.load(files.api);
  let doc, app;
  const dirty = vue.ref(false);
  const runtime = { userName: () => '内存用户', hasPermission: session.hasPermission,
    markDirty: () => { dirty.value = true; }, clearDirty: () => { dirty.value = false; },
    isDirty: () => dirty.value, requestOpenDocument: () => { throw new Error('Unexpected navigation'); } };
  if (!options.apiOnly) {
    const use = loader.load(files[spec.factory]);
    app = renderer.createApp(vue.defineComponent({ setup() {
      doc = spec.factory === 'salesOut' ? use.useSalesOutDocument(runtime) : use.useDocumentModule({
        documentType: spec.type, saveType: spec.type, outputType: spec.type,
        title: '内存单据', testPrefix: 'out01-memory', partyKind: 'customer', partyLabel: '往来',
        auditPermission: `${spec.prefix}.audit`, billPrefix: 'MEM', defaultDepartment: '内存部门',
        defaultPartyCode: 'MEM-PARTY', defaultUnitPrice: 5, reversible: true, allowDraftDelete: true,
        initialForm: { billNo: '', partyCode: 'MEM-PARTY', partyName: '内存往来', billDate: '2026-10-06',
          currency: 'CNY', department: '内存部门', ownerName: '内存用户', status: 'DRAFT', remark: '', lines: [line()] }
      }, runtime);
      return () => vue.h('actual-document-composable');
    } }));
    app.config.errorHandler = error => vueErrors.push(String(error));
    app.config.warnHandler = error => vueErrors.push(String(error));
    app.mount(node('root')); mounted.add(app);
  }
  const h = { spec, session, api, calls, boundary, get doc() { return doc; },
    grant(suffixes) { session.permissionCodes.value = suffixes.map(suffix => `${spec.prefix}.${suffix}`); },
    plan(url, value) { queue.push({ url, deliver: () => value }); },
    reject(url) { queue.push({ url, deliver: () => { throw new Error('Controlled offline'); } }); },
    async seed(status = 'DRAFT') {
      // Backend VOID is displayed as VOIDED by both real consumers.
      h.plan(`/api/${spec.route}/${bill}`, response(JSON.stringify(detail(h, bill, status === 'VOIDED' ? 'VOID' : status))));
      await doc.loadByBillNo(bill); await flush();
      eq(doc.form.billNo, bill, 'actual detail API seeded saved document'); eq(doc.form.status, status);
      eq(calls.splice(0), [{ url: `/api/${spec.route}/${bill}`, method: 'GET' }], 'only real detail read');
    },
    dispose() { if (app && mounted.delete(app)) app.unmount(); },
    clean() {
      eq(queue.length, 0, 'all controlled fetch plans consumed'); eq(unexpected, [], 'no unplanned fetch');
      eq(vueErrors, [], 'no Vue setup/lifecycle errors'); eq(boundary.objectUrls.size, 0, 'all created URLs released');
      for (const anchor of boundary.effects.anchors) assert(!attachedAnchors.has(anchor), 'anchor removed');
    }
  };
  return h;
}
async function flush() { await Promise.resolve(); await vue.nextTick(); await Promise.resolve(); await vue.nextTick(); }
async function test(name, fn, spec = shared, options = {}) {
  const check = { name, consumer: options.apiOnly ? 'documentApi' : spec.type, passed: false }; checks.push(check);
  let h;
  try { h = harness(spec, options); await fn(h); h.dispose(); h.clean(); check.passed = true; }
  catch (error) { check.error = String(error?.stack || error); failures.push({ name, error: check.error }); }
  finally {
    h?.dispose();
    for (const task of [...pending]) task.resolve(response('', undefined, 503));
    await flush();
  }
}
function noDownload(h) {
  eq(h.boundary.effects.created.length, 0, 'no object URL');
  eq(h.boundary.effects.anchors.length, 0, 'no download anchor');
  eq(h.boundary.effects.clicks.length, 0, 'no browser download');
}
async function downloaded(h, filename, text = csv) {
  const effects = h.boundary.effects;
  eq(effects.clicks.length, 1, 'exactly one anchor click'); eq(effects.created.length, 1, 'exactly one Blob URL');
  eq(effects.clicks[0].filename, filename, 'fixed expected filename');
  eq(effects.clicks[0].blob.type, 'text/csv;charset=utf-8', 'UTF-8 CSV MIME');
  eq(Buffer.from(await effects.clicks[0].blob.arrayBuffer()), Buffer.from(text, 'utf8'), 'original exact CSV bytes; no added BOM or newline');
  eq(effects.revoked, [effects.clicks[0].url], 'revoke exact clicked URL once');
  eq(effects.events, ['create-url', 'create-anchor', 'append', 'click', 'remove', 'revoke-url'], 'download precedes cleanup');
}

record(path.join(root, 'scripts/a220-out01-document-download-contract.mjs'));
// These expected filenames are fixed independently from the specified policy.
const filenameCases = [
  ['fallback', undefined, 'sales-order-OUT01-MEM-001.csv'],
  ['plain', 'attachment; filename="server.csv"', 'server.csv'],
  ['utf8-preferred', "attachment; filename=plain.csv; filename*=UTF-8''%E9%94%80%E5%94%AE%E5%8D%95.csv", '销售单.csv'],
  ['utf8-language', "attachment; filename*=UTF-8'zh-CN'%E5%AF%BC%E5%87%BA.csv", '导出.csv'],
  ['invalid-percent-to-plain', "attachment; filename=plain.csv; filename*=UTF-8''bad%ZZ.csv", 'plain.csv'],
  ['unsupported-charset-to-plain', "attachment; filename=plain.csv; filename*=ISO-8859-1''other.csv", 'plain.csv'],
  ['path-control-cleaned', "attachment; filename*=UTF-8''..%2F%E9%94%80%E5%94%AE%5C%E4%B8%80%01.csv", '_销售_一_.csv'],
  ['reserved-characters-cleaned', "attachment; filename*=UTF-8''a%3Ab%2Ac%3Fd%22e%3Cf%3Eg%7Ch%7F.csv", 'a_b_c_d_e_f_g_h_.csv'],
  ['trim-dots-and-spaces', 'attachment; filename=" ..report.CSV. "', 'report.CSV'],
  ['non-csv-to-fallback', 'attachment; filename="unsafe.html"', 'sales-order-OUT01-MEM-001.csv'],
  ['non-csv-extended-to-plain', "attachment; filename=plain.csv; filename*=UTF-8''other.html", 'plain.csv'],
  ['empty-to-fallback', 'attachment; filename=".. "', 'sales-order-OUT01-MEM-001.csv'],
  ['quoted-semicolon', 'attachment; filename="report;one.csv"', 'report;one.csv'],
  ['parameter-case', 'attachment; FILENAME="UPPER.CSV"', 'UPPER.CSV']
];
for (const [name, disposition, expected] of filenameCases) {
  await test(`service filename ${name}; fetching is inert`, async h => {
    h.plan(csvUrl(shared), response(csv, disposition));
    const result = await h.api.exportDocument('salesOrder', bill);
    eq(result.ok, true); eq(result.data, csv, 'CSV text unchanged'); eq(result.filename, expected);
    eq(result.message, ''); eq(h.calls, [{ url: csvUrl(shared), method: 'GET' }]); noDownload(h);
  }, shared, { apiOnly: true });
}
await test('service request encoding and safe fallback preserve requested bill', async h => {
  const number = 'A/B\\C:\u0001';
  h.plan('/api/documents/sales-order/A%2FB%5CC%3A%01/export.csv', response());
  const result = await h.api.exportDocument('salesOrder', number);
  eq(result.filename, 'sales-order-A_B_C__.csv'); eq(result.data, csv); noDownload(h);
}, shared, { apiOnly: true });
await test('download helper preserves existing BOM and has no fetch side effect', async h => {
  h.api.downloadDocumentCsv('\ufeff' + csv, '保留原文.csv');
  await downloaded(h, '保留原文.csv', '\ufeff' + csv); eq(h.calls, []);
}, shared, { apiOnly: true });
for (const mode of ['create-url', 'create-anchor', 'append', 'click', 'remove']) {
  await test(`helper ${mode} throws and releases any allocated URL`, async h => {
    h.boundary.effects.mode = mode;
    assert.throws(() => h.api.downloadDocumentCsv(csv, 'fixture.csv'), /Controlled/);
    eq(h.calls, []); eq(h.boundary.effects.created.length, mode === 'create-url' ? 0 : 1);
    eq(h.boundary.effects.revoked.length, mode === 'create-url' ? 0 : 1);
    if (mode !== 'create-url') eq(h.boundary.effects.revoked[0], h.boundary.effects.created[0].url);
  }, shared, { apiOnly: true });
}

for (const spec of consumers) {
  for (const status of ['DRAFT', 'AUDITED']) {
    await test(`R saved ${status} downloads with server filename`, async h => {
      await h.seed(status);
      eq(h.session.permissionCodes.value.join(','), `${spec.prefix}.read`, 'R alone; no write grant');
      h.plan(csvUrl(spec), response(csv, "attachment; filename*=UTF-8''%E6%95%B4%E5%8D%95.csv"));
      await h.doc.exportCurrent(); await downloaded(h, '整单.csv');
      eq(h.doc.message.value, '引出文件已生成'); eq(h.calls, [{ url: csvUrl(spec), method: 'GET' }]);
    }, spec);
  }
  await test('R saved download without disposition uses matching output type fallback', async h => {
    await h.seed(); h.plan(csvUrl(spec), response()); await h.doc.exportCurrent();
    await downloaded(h, `${spec.output}-${bill}.csv`);
  }, spec);
  for (const grants of [[], ['create', 'audit', 'reverse', 'delete']]) {
    await test(`no R (${grants.length ? 'writes only' : 'empty'}) direct export sends no request`, async h => {
      await h.seed(); h.grant(grants); await h.doc.exportCurrent(); eq(h.calls, []); noDownload(h);
    }, spec);
  }
  await test('R unsaved with locally supplied bill number cannot export', async h => {
    h.doc.form.billNo = bill; await h.doc.exportCurrent(); eq(h.calls, []); noDownload(h);
    assert.notEqual(h.doc.message.value, '引出文件已生成');
  }, spec);
  for (const status of ['REVERSED', 'VOIDED']) {
    await test(`${status} remains outside existing output state range`, async h => {
      await h.seed(status); await h.doc.exportCurrent(); eq(h.calls, []); noDownload(h);
    }, spec);
  }
  for (const status of [403, 404]) {
    await test(`HTTP ${status} remains a failure without download`, async h => {
      await h.seed(); h.plan(csvUrl(spec), response(JSON.stringify({ reason: `Controlled HTTP ${status}` }), undefined, status));
      await h.doc.exportCurrent(); noDownload(h); eq(h.doc.message.value, `Controlled HTTP ${status}`);
    }, spec);
  }
  await test('network failure does not download or claim success', async h => {
    await h.seed(); h.reject(csvUrl(spec)); await h.doc.exportCurrent(); noDownload(h);
    eq(h.doc.message.value, '网络异常，单据输出失败。');
  }, spec);
  for (const mode of ['create-url', 'create-anchor', 'append', 'click', 'remove']) {
    await test(`consumer reports ${mode} failure with URL cleanup`, async h => {
      await h.seed(); h.boundary.effects.mode = mode; h.plan(csvUrl(spec), response());
      await h.doc.exportCurrent(); eq(h.doc.message.value, '单据下载失败，请重试。');
      eq(h.boundary.effects.revoked.length, mode === 'create-url' ? 0 : 1);
    }, spec);
  }
}

async function invalidate(h, mode) {
  if (mode === 'revoke') h.grant([]);
  else if (mode === 'permission-ABA') { h.grant([]); h.grant(['read']); }
  else if (mode === 'session-change') h.session.loginEpoch.value = 2;
  else if (mode === 'session-ABA') { h.session.loginEpoch.value = 2; h.session.loginEpoch.value = 1; }
  else if (mode === 'username-ABA') { h.session.authenticatedUsername.value = 'memory-other'; h.session.authenticatedUsername.value = 'memory-actor'; }
  else if (mode === 'account-id-change') h.session.accountSetId.value = 'MEM-ACCOUNT-B';
  else if (mode === 'account-id-ABA') { h.session.accountSetId.value = 'MEM-ACCOUNT-B'; h.session.accountSetId.value = 'MEM-ACCOUNT-A'; }
  else if (mode === 'account-code-change') h.session.accountSetCode.value = 'MEM-CODE-B';
  else if (mode === 'account-code-ABA') { h.session.accountSetCode.value = 'MEM-CODE-B'; h.session.accountSetCode.value = 'MEM-CODE-A'; }
  else if (mode === 'change-document') h.doc.applyDetail(detail(h, 'OUT01-MEM-002'), 'second saved document');
  else if (mode === 'document-ABA') { h.doc.applyDetail(detail(h, 'OUT01-MEM-002')); h.doc.applyDetail(detail(h), 'reopened saved document'); }
  else if (mode === 'new-document') await h.doc.startNew();
  else if (mode === 'unsaved-projection') {
    const draft = { billNo: bill, sourceOrderNo: 'MEM-SOURCE', partyCode: 'MEM-PARTY', billDate: '2026-10-06',
      department: '内存部门', ownerName: '内存用户', lines: [line()] };
    if (h.spec.factory === 'salesOut') h.doc.applyPushDownDraft(draft); else h.doc.applyInboundPushDownDraft(draft);
  } else if (mode === 'unmount') h.dispose();
  else throw new Error(`Unrecognized fixed invalidation ${mode}`);
}
const invalidations = ['revoke', 'permission-ABA', 'session-change', 'session-ABA', 'username-ABA',
  'account-id-change', 'account-id-ABA', 'account-code-change', 'account-code-ABA',
  'change-document', 'document-ABA', 'new-document', 'unsaved-projection', 'unmount'];
for (const spec of consumers) {
  for (const phase of ['fetch', 'body']) {
    for (const mode of invalidations) {
      await test(`late ${phase} after ${mode} is discarded`, async h => {
        if (['new-document', 'unsaved-projection'].includes(mode)) h.grant(['read', 'create']);
        await h.seed();
        const delayed = deferred();
        if (phase === 'fetch') h.plan(csvUrl(spec), delayed.promise);
        else {
          // Real Response.text waits for this controlled native stream body.
          const stream = new ReadableStream({ start(controller) {
            delayed.promise.then(() => { controller.enqueue(new TextEncoder().encode(csv)); controller.close(); });
          } });
          h.plan(csvUrl(spec), new Response(stream, { headers: { 'Content-Disposition': 'attachment; filename="late.csv"' } }));
        }
        const operation = h.doc.exportCurrent(); await flush();
        eq(h.calls, [{ url: csvUrl(spec), method: 'GET' }], 'one output fetch has begun'); noDownload(h);
        await invalidate(h, mode);
        const messageAfterChange = h.doc.message.value;
        delayed.resolve(response(csv, 'attachment; filename="late.csv"'));
        await operation; await flush(); noDownload(h);
        eq(h.doc.message.value, messageAfterChange, 'late result does not overwrite current message');
      }, spec, { codeOnly: mode.startsWith('account-code-') });
    }
  }
}

// Shared factory reuses exactly the same code in the other three accepted domains.
for (const spec of [
  { type: 'purchaseOrder', prefix: 'purchase.order', route: 'purchase-orders', output: 'purchase-order', factory: 'shared' },
  { type: 'otherStockIn', prefix: 'inventory.other_stock_in', route: 'other-stock-ins', output: 'other-stock-in', factory: 'shared' },
  { type: 'materialIssue', prefix: 'production.document', route: 'production/material-issues', output: 'material-issue', factory: 'shared' }
]) {
  await test('shared domain R uses matching request and fallback', async h => {
    await h.seed(); h.plan(csvUrl(spec), response()); await h.doc.exportCurrent();
    await downloaded(h, `${spec.output}-${bill}.csv`); eq(h.calls, [{ url: csvUrl(spec), method: 'GET' }]);
  }, spec);
}

try {
  record(path.join(root, 'scripts/a220-out01-document-download-contract.mjs'));
  for (const relative of Object.values(files)) assert(pins.has(relative), `actual source missing: ${relative}`);
  for (const [relative, sha256] of pins) eq(hash(readFileSync(path.join(root, relative))), sha256, `source changed: ${relative}`);
  eq(mounted.size, 0); eq(pending.size, 0); eq(liveUrls.size, 0); eq(attachedAnchors.size, 0);
} catch (error) { failures.push({ name: 'source pins and final cleanup', error: String(error?.stack || error) }); }
const result = {
  schema: 'a220-out01-document-download-contract/v1', runId, startedAt, finishedAt: new Date().toISOString(),
  elapsedMs: Math.round(performance.now() - started), status: failures.length ? 'FAIL' : 'PASS',
  total: checks.length, passed: checks.filter(check => check.passed).length, failed: failures.length,
  checks, failures, sourceHashes: Object.fromEntries([...pins].sort(([a], [b]) => a.localeCompare(b))),
  cleanup: { mounted: mounted.size, pendingTransport: pending.size, liveObjectUrls: liveUrls.size, attachedAnchors: attachedAnchors.size },
  scope: {
    actualCode: 'Complete TS sources, real Vue renderer/reactivity, session, permission helper, documentApi and both consumers; no service function stubs.',
    controls: 'Only fetch responses and document/URL browser effects. Native Blob/Response preserve bytes. Fixed expected inputs and results.',
    accountCode: 'Code-change/ABA cases use an empty account ID, exercising the existing ID-or-code identity fallback.',
    removeFault: 'The controlled remove operation detaches then throws; this verifies URL cleanup after a remove exception.',
    limitations: ['No rendered application templates or actual browser download manager.', 'No real HTTP, API server, database, credentials, business writes, CSV formatter or PDF validation.', 'This targeted contract does not accept A220 or replace its remaining gates.']
  }
};
mkdirSync(path.dirname(output), { recursive: true });
writeFileSync(output, JSON.stringify(result, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
process.stdout.write(JSON.stringify({ status: result.status, total: result.total, passed: result.passed, failed: result.failed,
  cleanup: result.cleanup, result: path.relative(root, output) }) + '\n');
if (failures.length) process.exitCode = 1;
