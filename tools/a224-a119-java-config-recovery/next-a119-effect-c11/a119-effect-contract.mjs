import { readFileSync, realpathSync, lstatSync, openSync, writeFileSync, fsyncSync, closeSync, constants } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { types } from 'node:util';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import vm from 'node:vm';

// One A119 contract, reusing the complete-SFC loader/mount pattern of the pinned
// A220 contract. The visual host and fetch/Response boundary are controlled.
// This never imports a regression driver, opens a socket, or authenticates.
const ROOT = path.resolve(import.meta.dirname, '../../..');
const SELF = fileURLToPath(import.meta.url);
const TASK_ROOT = '/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-c-minimum-20261021-1022';
const DEPENDENCY_PACKAGE = '/Users/linzhenyue/Projects/JDY 推理补完/frontend/package.json';
const DEPENDENCY_ROOT = path.join(path.dirname(DEPENDENCY_PACKAGE), 'node_modules');
const LIST = 'frontend/src/components/DataListPage.vue';
const DONOR = 'scripts/a220-shell-list-permission-contract.mjs';
const LIST_URL = '/api/lists/sales-order-form-list';
const LIST_SHA = '4ca9db36bc9fe3049b062c74301668d48d20ad906deee3ebf9a8082961b5af82';
const DONOR_SHA = '8a31bf1b75a5a36ee84797ed63ce84c1797906da9677ab8d61933471237f6b2c';
const C_IDS = ['C0_CURRENT_200_APPLIES', 'C1_TENANT_ID_A_TO_B', 'C2_TENANT_CODE_FALLBACK', 'C3_SAME_CONTEXT_REORDER', 'C4_UNMOUNT_LATE_BODY', 'C5_TENANT_ABA'];
const N_IDS = ['N1_STALE_GATE_DISABLED', 'N2_SERIAL_DISABLED', 'N3_TRANSIENT_OLD_COMMIT', 'N4_WRONG_IDENTITY', 'N5_DELIVERY_OR_LIVENESS_CHEAT'];
const MUTATIONS = ['GATE_DISABLED', 'SERIAL_DISABLED', 'TRANSIENT_COMMIT', 'WRONG_IDENTITY', 'DROP_CURRENT'];
const NEGATIVE_VARIANTS = [
  ['C1_GATE_DISABLED', 'C2_GATE_DISABLED'], ['C3_SERIAL_DISABLED'], ['C1_TRANSIENT_COMMIT'], ['C1_WRONG_IDENTITY'],
  ['C1_NOT_DELIVERED', 'C1_WRONG_BODY', 'C0_DROP_CURRENT']
];
const NEGATIVE_REASONS = [
  ['STALE_STATE_COMMIT', 'STALE_STATE_COMMIT'], ['SERIAL_STATE_COMMIT'], ['TRANSIENT_STATE_COMMIT'], ['IDENTITY_COMMIT'],
  ['DELIVERY_NOT_CONSUMED', 'DELIVERY_PAYLOAD_MISMATCH', 'CURRENT_200_DROPPED']
];
const GRANTS = ['sales.order.read', 'sales.order.audit'];
const OLD_ROW = Object.freeze({ id: 'A119-SYNTHETIC-O', billNo: 'A119-OLD-O', status: 'DRAFT', amount: '907.11', qty: '7' });
const TARGET_ROWS = Object.freeze([
  Object.freeze({ id: 'A119-SYNTHETIC-T1', billNo: 'A119-TARGET-T1', status: 'DRAFT', amount: '13.25', qty: '2' }),
  Object.freeze({ id: 'A119-SYNTHETIC-T2', billNo: 'A119-TARGET-T2', status: 'AUDITED', amount: '26.50', qty: '4' })
]);
const clone = value => JSON.parse(JSON.stringify(value));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const digest = value => hash(JSON.stringify(value));
const equal = (left, right) => JSON.stringify(left) === JSON.stringify(right);
const OLD_PAYLOAD = { rows: [OLD_ROW], total: 1 };
const TARGET_PAYLOAD = { rows: TARGET_ROWS, total: 2 };
const OLD_DIGEST = digest(OLD_PAYLOAD);
const BOUNDARY = 'COMPONENT_CONTROLLED_IO_NOT_REAL_RELOAD_CONSUMPTION_OR_DOM_AUTH_OR_DATABASE';
let runStarted = false;

function fail(code) { const error = new Error(code); error.code = code; throw error; }
function need(value, code) { if (!value) fail(code); }
function diagnostic(error) {
  // Only public source and synthetic component I/O are in this process. Keep
  // one bounded first error, never a full stack or a replacement cleanup error.
  try {
    const name = typeof error?.name === 'string' ? error.name.slice(0, 64) : 'UNCLASSIFIED';
    const message = typeof error?.message === 'string' ? error.message.slice(0, 256) : 'UNAVAILABLE';
    const stack = typeof error?.stack === 'string' ? error.stack.slice(0, 4096) : '';
    const frame = stack.split('\n').find(line => /^\s*at\s/.test(line));
    return { name, message, firstSourceFrame: frame ? frame.trim().slice(0, 256) : 'UNAVAILABLE' };
  } catch { return { name: 'UNCLASSIFIED', message: 'UNAVAILABLE', firstSourceFrame: 'UNAVAILABLE' }; }
}
function ownObject(value, keys) {
  need(value !== null && typeof value === 'object' && !Array.isArray(value) && !types.isProxy(value), 'A119_EFFECT_DTO_OBJECT');
  const actual = Reflect.ownKeys(value);
  need(actual.length === keys.length && actual.every(key => typeof key === 'string' && keys.includes(key)), 'A119_EFFECT_DTO_KEYS');
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    need(descriptor && Object.hasOwn(descriptor, 'value'), 'A119_EFFECT_DTO_DESCRIPTOR');
  }
}
function array(value, length) {
  need(Array.isArray(value) && !types.isProxy(value) && value.length === length, 'A119_EFFECT_DTO_ARRAY');
  need(Reflect.ownKeys(value).length === length + 1, 'A119_EFFECT_DTO_ARRAY_KEYS');
  for (let index = 0; index < length; index += 1) need(Object.hasOwn(Object.getOwnPropertyDescriptor(value, String(index)) ?? {}, 'value'), 'A119_EFFECT_DTO_ARRAY_DESCRIPTOR');
}
function pin(filename) {
  const absolute = path.resolve(filename), resolved = realpathSync(absolute);
  need(absolute === resolved, 'A119_EFFECT_SOURCE_CANONICAL');
  const before = lstatSync(absolute);
  need(before.isFile() && !before.isSymbolicLink() && before.size > 0 && before.size <= 32 * 1024 * 1024, 'A119_EFFECT_SOURCE_FILE');
  const bytes = readFileSync(absolute), after = lstatSync(absolute);
  need(before.dev === after.dev && before.ino === after.ino && before.size === after.size && before.mtimeMs === after.mtimeMs && before.ctimeMs === after.ctimeMs && bytes.length === before.size, 'A119_EFFECT_SOURCE_CHANGED');
  return { path: absolute, realpath: resolved, sha256: hash(bytes), bytes: bytes.length };
}
function publicPin(row) {
  ownObject(row, ['path', 'realpath', 'sha256', 'bytes']);
  need(typeof row.path === 'string' && path.isAbsolute(row.path) && row.path === row.realpath && typeof row.sha256 === 'string' && /^[0-9a-f]{64}$/.test(row.sha256) && Number.isSafeInteger(row.bytes) && row.bytes > 0, 'A119_EFFECT_DTO_PIN');
}
function fixedIdentity(accountSetId, accountSetCode) {
  return { authenticatedUsername: 'memory-a119-actor', loginEpoch: 1, userRoleCode: 'MEM_A119_ROLE', permissionCodes: [...GRANTS], accountSetId, accountSetCode };
}
function expectedIdentity(id) {
  if (id === C_IDS[2]) return fixedIdentity('', 'MEM-CODE-B');
  const tenantB = id === C_IDS[1] || id === C_IDS[4];
  return fixedIdentity(tenantB ? 'MEM-TENANT-B' : 'MEM-TENANT-A', tenantB ? 'MEM-CODE-B' : 'MEM-CODE-A');
}
function validateProjection(value, id) {
  ownObject(value, ['rows', 'total', 'selectedRows', 'loading', 'listState', 'stateMessage', 'tableVersion', 'identity']);
  need(equal(value.rows, TARGET_ROWS) && value.total === 2 && equal(value.selectedRows, [TARGET_ROWS[1]]) && value.loading === false && value.listState === 'ready' && value.stateMessage === '' && Number.isSafeInteger(value.tableVersion) && value.tableVersion > 0, 'A119_EFFECT_DTO_TARGET');
  ownObject(value.identity, ['authenticatedUsername', 'loginEpoch', 'userRoleCode', 'permissionCodes', 'accountSetId', 'accountSetCode']);
  need(equal(value.identity, expectedIdentity(id)), 'A119_EFFECT_DTO_IDENTITY');
}

// This is also the native entry's receipt receiver. Importing the module does
// not run the component gate. JSON parsed from the pinned gate result is checked
// in full; no missing/null/string Boolean or abbreviated roster can be accepted.
export function assertEffectReceipt(receipt) {
  ownObject(receipt, ['kind', 'schemaVersion', 'ok', 'runId', 'subject', 'boundary', 'sourcePins', 'dependencyPins', 'mutationPins', 'positiveCases', 'negativeControls', 'cleanup', 'firstFailure', 'cleanupErrors']);
  need(receipt.kind === 'A119_EFFECT_CONTRACT' && receipt.schemaVersion === 1 && receipt.ok === true && typeof receipt.runId === 'string' && /^[0-9a-f]{32}$/.test(receipt.runId) && receipt.boundary === BOUNDARY, 'A119_EFFECT_DTO_BINDING');
  ownObject(receipt.subject, ['componentPath', 'contractPin', 'componentPin']);
  need(receipt.subject.componentPath === LIST, 'A119_EFFECT_DTO_SUBJECT');
  publicPin(receipt.subject.contractPin); publicPin(receipt.subject.componentPin);
  need(Array.isArray(receipt.sourcePins) && receipt.sourcePins.length >= 5 && receipt.sourcePins.length <= 512, 'A119_EFFECT_DTO_SOURCE_PINS');
  need(Array.isArray(receipt.dependencyPins) && receipt.dependencyPins.length >= 6 && receipt.dependencyPins.length <= 512, 'A119_EFFECT_DTO_DEPENDENCY_PINS');
  for (const rows of [receipt.sourcePins, receipt.dependencyPins]) {
    array(rows, rows.length); const seen = new Set();
    for (const row of rows) { publicPin(row); need(!seen.has(row.path), 'A119_EFFECT_DTO_DUPLICATE_PIN'); seen.add(row.path); }
  }
  for (const relative of [LIST, 'frontend/src/services/listApi.ts', 'frontend/src/stores/session.ts', DONOR]) need(receipt.sourcePins.some(row => row.path === path.join(ROOT, relative)), 'A119_EFFECT_DTO_REQUIRED_SOURCE');
  need(receipt.sourcePins.some(row => row.path === SELF), 'A119_EFFECT_DTO_SELF');
  need(equal(receipt.subject.contractPin, receipt.sourcePins.find(row => row.path === SELF)) && equal(receipt.subject.componentPin, receipt.sourcePins.find(row => row.path === path.join(ROOT, LIST))), 'A119_EFFECT_DTO_CONTRACT_PIN');
  need(receipt.sourcePins.find(row => row.path === path.join(ROOT, LIST)).sha256 === LIST_SHA && receipt.sourcePins.find(row => row.path === path.join(ROOT, DONOR)).sha256 === DONOR_SHA, 'A119_EFFECT_DTO_DONOR');
  for (const row of receipt.sourcePins) need(row.path === SELF || row.path === path.join(ROOT, DONOR) || row.path.startsWith(path.join(ROOT, 'frontend/src') + path.sep), 'A119_EFFECT_DTO_SOURCE_SCOPE');
  for (const row of receipt.dependencyPins) need(row.path === DEPENDENCY_PACKAGE || row.path.startsWith(DEPENDENCY_ROOT + path.sep), 'A119_EFFECT_DTO_DEPENDENCY_SCOPE');
  array(receipt.mutationPins, MUTATIONS.length);
  receipt.mutationPins.forEach((row, index) => {
    ownObject(row, ['kind', 'originalSha256', 'mutatedSha256', 'originalRangeSha256', 'start', 'end', 'editCount', 'astNode']);
    need(row.kind === MUTATIONS[index] && row.originalSha256 === LIST_SHA && /^[0-9a-f]{64}$/.test(row.mutatedSha256) && row.mutatedSha256 !== LIST_SHA && /^[0-9a-f]{64}$/.test(row.originalRangeSha256) && Number.isSafeInteger(row.start) && Number.isSafeInteger(row.end) && row.start >= 0 && row.end >= row.start && row.editCount === 1 && ['IfCondition', 'BinaryExpression', 'BeforePostAwaitGuard'].includes(row.astNode), 'A119_EFFECT_DTO_MUTATION');
  });
  array(receipt.positiveCases, C_IDS.length);
  receipt.positiveCases.forEach((row, index) => {
    ownObject(row, ['id', 'passed', 'current200Applied', 'oldJsonReads', 'oldPayloadDigest', 'reloadCompleted', 'exactTargetPreserved', 'instantaneousStatePreserved', 'identityPreserved', 'retiredInstancePreserved', 'sharedSessionAndLoader', 'targetProjection', 'targetProjectionDigest']);
    need(row.id === C_IDS[index] && row.passed === true && row.current200Applied === true && row.reloadCompleted === true && row.exactTargetPreserved === true && row.instantaneousStatePreserved === true && row.identityPreserved === true, 'A119_EFFECT_DTO_POSITIVE');
    need(row.oldJsonReads === (index === 0 ? 0 : 1) && row.oldPayloadDigest === (index === 0 ? null : OLD_DIGEST), 'A119_EFFECT_DTO_DELIVERY');
    need(row.retiredInstancePreserved === (index === 4 ? true : null) && row.sharedSessionAndLoader === (index === 4 ? true : null), 'A119_EFFECT_DTO_UNMOUNT');
    validateProjection(row.targetProjection, row.id);
    need(row.targetProjectionDigest === digest(row.targetProjection), 'A119_EFFECT_DTO_PROJECTION_DIGEST');
  });
  array(receipt.negativeControls, N_IDS.length);
  receipt.negativeControls.forEach((row, index) => {
    ownObject(row, ['id', 'killed', 'variantCount', 'variants']);
    need(row.id === N_IDS[index] && row.killed === true && row.variantCount === NEGATIVE_VARIANTS[index].length, 'A119_EFFECT_DTO_NEGATIVE');
    array(row.variants, row.variantCount);
    row.variants.forEach((variant, item) => {
      ownObject(variant, ['id', 'killed', 'failureKind', 'oldJsonReads', 'oldPayloadDigest', 'reloadCompleted', 'oldWriteObserved', 'identityWriteObserved', 'targetExactAfter', 'mutationKind']);
      need(variant.id === NEGATIVE_VARIANTS[index][item] && variant.killed === true && variant.failureKind === NEGATIVE_REASONS[index][item], 'A119_EFFECT_DTO_NEGATIVE_REASON');
      for (const key of ['reloadCompleted', 'oldWriteObserved', 'identityWriteObserved', 'targetExactAfter']) need(typeof variant[key] === 'boolean', 'A119_EFFECT_DTO_NEGATIVE_BOOL');
      need(variant.oldJsonReads === (index === 4 && item !== 1 ? 0 : 1), 'A119_EFFECT_DTO_NEGATIVE_JSON');
      need(variant.oldPayloadDigest === (index === 4 ? [null, digest(TARGET_PAYLOAD), null][item] : OLD_DIGEST), 'A119_EFFECT_DTO_NEGATIVE_PAYLOAD');
      const expectedMutation = index === 4 ? [null, null, 'DROP_CURRENT'][item] : MUTATIONS[index];
      need(variant.mutationKind === expectedMutation, 'A119_EFFECT_DTO_NEGATIVE_MUTATION');
      if (index < 3) need(variant.oldWriteObserved && variant.reloadCompleted && (index === 2 || !variant.targetExactAfter), 'A119_EFFECT_DTO_MUTANT_NOT_EXERCISED');
      if (index === 2) need(variant.targetExactAfter, 'A119_EFFECT_DTO_TRANSIENT_RESTORED');
      if (index === 3) need(variant.identityWriteObserved && variant.reloadCompleted && !variant.targetExactAfter, 'A119_EFFECT_DTO_IDENTITY_NOT_EXERCISED');
      if (index === 4 && item === 0) need(!variant.reloadCompleted, 'A119_EFFECT_DTO_LIVENESS');
    });
  });
  ownObject(receipt.cleanup, ['harnessesRemaining', 'mountsRemaining', 'pendingResponses', 'queuedResponses', 'watchersRemaining', 'timersRemaining', 'listenersRemaining', 'sourcesUnchanged', 'dependenciesUnchanged']);
  for (const key of ['harnessesRemaining', 'mountsRemaining', 'pendingResponses', 'queuedResponses', 'watchersRemaining', 'timersRemaining', 'listenersRemaining']) need(receipt.cleanup[key] === 0, 'A119_EFFECT_DTO_CLEANUP');
  need(receipt.cleanup.sourcesUnchanged === true && receipt.cleanup.dependenciesUnchanged === true && receipt.firstFailure === null, 'A119_EFFECT_DTO_CLOSED');
  array(receipt.cleanupErrors, 0);
  return true;
}

function makeMutation(original, kind, ts, sfc) {
  const parsed = sfc.parse(original, { filename: LIST });
  need(parsed.errors.length === 0 && parsed.descriptor.scriptSetup, 'A119_EFFECT_MUTATION_PARSE');
  const script = parsed.descriptor.scriptSetup.content, offset = parsed.descriptor.scriptSetup.loc.start.offset;
  need(original.slice(offset, offset + script.length) === script, 'A119_EFFECT_MUTATION_OFFSET');
  const ast = ts.createSourceFile(LIST + '.ts', script, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const declarations = ast.statements.filter(node => ts.isFunctionDeclaration(node) && node.name?.text === 'reload');
  need(declarations.length === 1 && declarations[0].body, 'A119_EFFECT_MUTATION_RELOAD');
  const statements = [...declarations[0].body.statements];
  const responseIndex = statements.findIndex(node => ts.isVariableStatement(node) && node.declarationList.declarations.some(item => item.name.getText(ast) === 'response' && ts.isAwaitExpression(item.initializer) && item.initializer.expression.expression?.getText(ast) === 'fetchListRows'));
  const guard = statements[responseIndex + 1];
  need(responseIndex >= 0 && ts.isIfStatement(guard) && ts.isBlock(guard.thenStatement) && guard.thenStatement.statements.length === 1 && ts.isReturnStatement(guard.thenStatement.statements[0]) && guard.expression.getText(ast).includes('listUnmounted') && guard.expression.getText(ast).includes('context !== masterListContext()') && guard.expression.getText(ast).includes('serial !== reloadSerial'), 'A119_EFFECT_MUTATION_GUARD');
  let start, end, replacement, astNode;
  if (kind === 'GATE_DISABLED' || kind === 'DROP_CURRENT') {
    start = guard.expression.getStart(ast); end = guard.expression.end;
    replacement = kind === 'GATE_DISABLED' ? 'false' : 'true'; astNode = 'IfCondition';
  } else if (kind === 'SERIAL_DISABLED') {
    const found = [];
    const walk = node => { if (ts.isBinaryExpression(node) && node.getText(ast) === 'serial !== reloadSerial') found.push(node); ts.forEachChild(node, walk); };
    walk(guard.expression); need(found.length === 1, 'A119_EFFECT_MUTATION_SERIAL');
    start = found[0].getStart(ast); end = found[0].end; replacement = 'false'; astNode = 'BinaryExpression';
  } else {
    need(kind === 'TRANSIENT_COMMIT' || kind === 'WRONG_IDENTITY', 'A119_EFFECT_MUTATION_KIND');
    start = guard.getStart(ast); end = start; astNode = 'BeforePostAwaitGuard';
    replacement = kind === 'TRANSIENT_COMMIT'
      ? "if (response.ok && response.data?.rows?.[0]?.billNo === 'A119-OLD-O') { const savedRows = rows.value; const savedTotal = total.value; rows.value = response.data.rows.map(normalizeListRow); total.value = response.data.total; rows.value = savedRows; total.value = savedTotal; }\n  "
      : "if (response.ok && response.data?.rows?.[0]?.billNo === 'A119-OLD-O') { session.accountSetId.value = 'MEM-TENANT-A'; }\n  ";
  }
  start += offset; end += offset;
  const changed = original.slice(0, start) + replacement + original.slice(end);
  need(changed.slice(0, start) === original.slice(0, start) && changed.slice(start + replacement.length) === original.slice(end), 'A119_EFFECT_MUTATION_INVERSE');
  return { source: changed, pin: { kind, originalSha256: hash(original), mutatedSha256: hash(changed), originalRangeSha256: hash(original.slice(start, end)), start, end, editCount: 1, astNode } };
}

function hostNode(type, text = '') { return { type, text, props: {}, children: [], parent: null }; }
function makeRenderer(vue) {
  return vue.createRenderer({
    createElement: type => hostNode(type), createText: text => hostNode('#text', text), createComment: text => hostNode('#comment', text),
    setText: (target, text) => { target.text = text; }, setElementText: (target, text) => { target.text = text; target.children = []; },
    patchProp: (target, key, _old, value) => { target.props[key] = value; },
    insert(child, parent, anchor = null) {
      if (child.parent) child.parent.children.splice(child.parent.children.indexOf(child), 1);
      child.parent = parent; const index = anchor ? parent.children.indexOf(anchor) : -1;
      if (index < 0) parent.children.push(child); else parent.children.splice(index, 0, child);
    },
    remove(child) { if (child.parent) child.parent.children.splice(child.parent.children.indexOf(child), 1); child.parent = null; },
    parentNode: child => child.parent, nextSibling: child => child.parent?.children[child.parent.children.indexOf(child) + 1] ?? null
  });
}
async function flush(vue) { for (let index = 0; index < 18; index += 1) { await Promise.resolve(); await vue.nextTick(); } }
async function bounded(promise, milliseconds = 5000) {
  let timer;
  try { return await Promise.race([promise, new Promise((_resolve, reject) => { timer = setTimeout(() => { const error = new Error('A119_EFFECT_DEADLINE'); error.code = 'A119_EFFECT_DEADLINE'; reject(error); }, milliseconds); })]); }
  finally { clearTimeout(timer); }
}

function makeHarness({ vue, ts, sfc, source, mutation }) {
  const queue = [], requests = [], mounts = [], errors = [], watchers = new Set(), pending = new Set(), tasks = new Set(), listeners = new Map(), timers = new Set();
  const storage = new Map(), modules = new Map(), renderer = makeRenderer(vue);
  const h = { queue, requests, mounts, errors, watchers, pending, tasks, listeners, timers, mutation };
  const schedule = (fn, ms = 0) => { const timer = setTimeout(() => { timers.delete(timer); fn(); }, ms); timers.add(timer); return timer; };
  const cancel = timer => { clearTimeout(timer); timers.delete(timer); };
  h.defer = () => {
    let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
    // The controlled transport always observes both resolutions immediately.
    promise.catch(() => {});
    const gate = { promise, settled: false, resolve(value) { need(!gate.settled, 'A119_EFFECT_DELIVERY_ONCE'); gate.settled = true; pending.delete(gate); resolve(value); }, cancel() { if (!gate.settled) { gate.settled = true; pending.delete(gate); reject(new Error('A119_EFFECT_SYNTHETIC_CANCEL')); } } };
    pending.add(gate); return gate;
  };
  h.plan = (label, payload = TARGET_PAYLOAD) => {
    need(typeof label === 'string' && requests.length + queue.length < 32, 'A119_EFFECT_REQUEST_BOUND');
    const plan = { label, payload, request: null }; queue.push(plan); return plan;
  };
  const fetchTransport = async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url, 'http://memory.invalid');
    const method = String(init.method || 'GET').toUpperCase(), plan = queue.shift();
    if (!plan || method !== 'GET' || url.pathname !== LIST_URL) {
      errors.push('A119_EFFECT_UNPLANNED_REQUEST');
      return { ok: false, status: 403, json: async () => ({}), text: async () => '' };
    }
    const row = { label: plan.label, jsonReads: 0, payloadDigest: null, returned: false, settled: false, method, pathname: url.pathname };
    requests.push(row); plan.request = row;
    try {
      const payload = await plan.payload; row.returned = true; row.settled = true;
      // The actual listApi receives this 200 and invokes its actual JSON path.
      return { ok: true, status: 200, headers: new Headers(), json: async () => { row.jsonReads += 1; row.payloadDigest = digest(payload); need(row.jsonReads === 1, 'A119_EFFECT_JSON_ONCE'); return clone(payload); }, text: async () => { fail('A119_EFFECT_UNEXPECTED_TEXT'); } };
    } catch (error) { row.settled = true; throw error; }
  };
  const localStorage = { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, String(value)), removeItem: key => storage.delete(key) };
  const addEventListener = (name, fn) => { const set = listeners.get(name) ?? new Set(); set.add(fn); listeners.set(name, set); };
  const removeEventListener = (name, fn) => listeners.get(name)?.delete(fn);
  class MemoryURL extends URL { static createObjectURL() { fail('A119_EFFECT_UNEXPECTED_BLOB'); } static revokeObjectURL() {} }
  const document = { querySelector: () => null, querySelectorAll: () => [], getElementById: () => null, createElement: () => ({ dataset: {}, remove() {}, click() { fail('A119_EFFECT_UNEXPECTED_DOWNLOAD'); } }), body: { appendChild() {} } };
  const window = { fetch: fetchTransport, localStorage, location: { origin: 'http://memory.invalid', reload() { fail('A119_EFFECT_UNEXPECTED_RELOAD'); } }, addEventListener, removeEventListener,
    dispatchEvent(event) { for (const fn of listeners.get(event.type) ?? []) fn(event); }, confirm: () => true, setTimeout: schedule, clearTimeout: cancel, open() { fail('A119_EFFECT_UNEXPECTED_OPEN'); }, innerWidth: 1280, innerHeight: 900 };
  const sandbox = { console: { log() {}, warn() { errors.push('A119_EFFECT_PRODUCT_WARNING'); }, error() { errors.push('A119_EFFECT_PRODUCT_ERROR'); } }, crypto: { randomUUID }, URL: MemoryURL, URLSearchParams, Blob, Headers, Request, window, document, localStorage,
    setTimeout: schedule, clearTimeout: cancel, requestAnimationFrame: callback => { Promise.resolve().then(() => callback(0)); return 1; }, cancelAnimationFrame() {},
    CustomEvent: class { constructor(type, init = {}) { this.type = type; this.detail = init.detail; } },
    WebSocket: class { constructor() { fail('A119_EFFECT_NETWORK_FORBIDDEN'); } }, XMLHttpRequest: class { constructor() { fail('A119_EFFECT_NETWORK_FORBIDDEN'); } }
  };
  Object.defineProperty(sandbox, 'fetch', { get: () => window.fetch, set: value => { window.fetch = value; } });
  const context = vm.createContext(sandbox), inertVisual = { __esModule: true, default: vue.defineComponent({ render: () => null }) };
  function load(filename) {
    filename = path.resolve(filename);
    need(filename.startsWith(path.join(ROOT, 'frontend/src') + path.sep), 'A119_EFFECT_IMPORT_SCOPE');
    if (modules.has(filename)) return modules.get(filename).exports;
    let input = source(filename);
    if (filename === path.join(ROOT, LIST) && mutation) input = mutation.source;
    if (filename.endsWith('.vue')) {
      const parsed = sfc.parse(input, { filename }); need(parsed.errors.length === 0 && parsed.descriptor.scriptSetup, 'A119_EFFECT_SFC_PARSE');
      input = sfc.compileScript(parsed.descriptor, { id: hash(input).slice(0, 12), isProd: false }).content;
    }
    const compiled = ts.transpileModule(input, { fileName: filename.endsWith('.vue') ? filename + '.ts' : filename,
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true }, reportDiagnostics: true });
    need(!(compiled.diagnostics ?? []).some(item => item.category === ts.DiagnosticCategory.Error), 'A119_EFFECT_TRANSPILE');
    const module = { exports: {} }; modules.set(filename, module);
    new vm.Script('(function(require,module,exports){\n' + compiled.outputText + '\n})', { filename }).runInContext(context)(request => {
      if (request === 'vue') return vue;
      need(request.startsWith('.'), 'A119_EFFECT_IMPORT_KIND');
      const target = path.resolve(path.dirname(filename), request);
      if (target.endsWith('.vue')) { source(target); return inertVisual; }
      return load(target.endsWith('.ts') ? target : target + '.ts');
    }, module, module.exports);
    return module.exports;
  }
  h.session = load(path.join(ROOT, 'frontend/src/stores/session.ts')).useSessionStore();
  h.session.authenticatedUsername.value = 'memory-a119-actor'; h.session.loginEpoch.value = 1; h.session.userRoleCode.value = 'MEM_A119_ROLE'; h.session.permissionCodes.value = [...GRANTS];
  h.session.accountSetId.value = 'MEM-TENANT-A'; h.session.accountSetCode.value = 'MEM-CODE-A';
  const original = load(path.join(ROOT, LIST)).default;
  const component = { ...original, render: () => vue.h('complete-real-setup') };
  h.mount = async label => {
    const props = vue.reactive({ listKey: 'sales-order-form-list' });
    const parent = vue.defineComponent({ setup() { return () => vue.h(component, props); } });
    const app = renderer.createApp(parent), item = { label, app, unmounted: false, b: null, loader: load };
    app.config.errorHandler = () => errors.push('A119_EFFECT_VUE_ERROR'); app.config.warnHandler = () => errors.push('A119_EFFECT_VUE_WARNING');
    mounts.push(item); app.mount(hostNode('root')); item.b = app._instance?.subTree.component?.setupState;
    need(item.b && typeof item.b.reload === 'function', 'A119_EFFECT_MOUNT');
    need(item.b.session?.accountSetId === h.session.accountSetId && item.b.session?.authenticatedUsername === h.session.authenticatedUsername, 'A119_EFFECT_SHARED_STORE');
    await flush(vue); return item;
  };
  h.unmount = item => { need(!item.unmounted, 'A119_EFFECT_UNMOUNT_ONCE'); item.unmounted = true; item.app.unmount(); };
  h.reload = item => {
    const promise = item.b.reload(); need(promise && typeof promise.then === 'function', 'A119_EFFECT_ORIGINAL_PROMISE');
    const row = { promise, completed: false, rejected: false }; tasks.add(row);
    promise.then(() => { row.completed = true; tasks.delete(row); }, () => { row.completed = true; row.rejected = true; tasks.delete(row); });
    return row;
  };
  h.identity = () => clone(Object.fromEntries(['authenticatedUsername', 'loginEpoch', 'userRoleCode', 'permissionCodes', 'accountSetId', 'accountSetCode'].map(key => [key, h.session[key].value])));
  h.project = item => clone({ rows: item.b.rows, total: item.b.total, selectedRows: item.b.selectedRows, loading: item.b.loading, listState: item.b.listState, stateMessage: item.b.stateMessage, tableVersion: item.b.tableVersion, identity: h.identity() });
  h.selectTarget = item => { item.b.selectedRows = [clone(TARGET_ROWS[1])]; };
  h.watch = (item, baseline) => {
    const observation = { stateChanges: 0, identityChanges: 0, oldWrite: false };
    const stop = vue.watch(() => h.project(item), value => {
      if (!equal(value.identity, baseline.identity)) observation.identityChanges += 1;
      if (!equal({ ...value, identity: null }, { ...baseline, identity: null })) observation.stateChanges += 1;
      if (value.rows.some(row => row.billNo === OLD_ROW.billNo) || value.total === 1) observation.oldWrite = true;
    }, { flush: 'sync', deep: true });
    watchers.add(stop); return observation;
  };
  h.finish = async () => {
    const problems = [];
    if (pending.size || queue.length || tasks.size || requests.some(row => !row.settled)) problems.push('A119_EFFECT_UNDRAINED_BEFORE_CLEANUP');
    for (const stop of watchers) stop(); watchers.clear();
    for (const item of mounts) if (!item.unmounted) h.unmount(item);
    // Cancellation is failure cleanup only, never counted as delivery/completion.
    for (const gate of [...pending]) gate.cancel();
    try { await bounded(Promise.allSettled([...tasks].map(row => row.promise))); await flush(vue); }
    catch { problems.push('A119_EFFECT_CLEANUP_DEADLINE'); }
    for (const timer of [...timers]) cancel(timer);
    if (queue.length || pending.size || tasks.size || watchers.size || timers.size || [...listeners.values()].some(set => set.size) || mounts.some(item => !item.unmounted)) problems.push('A119_EFFECT_CLEANUP_REMAINING');
    if (errors.length) problems.push('A119_EFFECT_HOST_CONTRACT');
    return { problems, remaining: { mounts: mounts.filter(item => !item.unmounted).length, pending: pending.size, queued: queue.length, watchers: watchers.size, timers: timers.size, listeners: [...listeners.values()].reduce((sum, set) => sum + set.size, 0) } };
  };
  return h;
}

function targetApplied(h, item) {
  const value = h.project(item);
  return equal(value.rows, TARGET_ROWS) && value.total === 2 && value.loading === false && value.listState === 'ready' && value.stateMessage === '' && Number.isSafeInteger(value.tableVersion) && value.tableVersion > 0;
}
function deliveryValid(plan, task) { return plan.request?.jsonReads === 1 && plan.request.payloadDigest === OLD_DIGEST && task.completed === true && task.rejected === false; }

async function scenario(id, options, environment) {
  const h = makeHarness({ ...environment, mutation: options.mutation ?? null });
  environment.activeHarnesses.add(h);
  let result = null, primary = null, primaryDiagnostic = null, cleanup;
  try {
    await bounded((async () => {
      const codeOnly = id === C_IDS[2];
      if (codeOnly) h.session.accountSetId.value = '';
      h.plan('INITIAL_CURRENT_T'); let active = await h.mount('A');
      need(targetApplied(h, active), 'A119_EFFECT_CURRENT_200_DROPPED');
      const current200Applied = true;
      if (id === C_IDS[0]) {
        const priorVersion = active.b.tableVersion, plan = h.plan('CURRENT_CONTROL_T'), current = h.reload(active);
        await bounded(current.promise); await flush(environment.vue);
        need(current.completed && !current.rejected && plan.request?.jsonReads === 1 && plan.request.payloadDigest === digest(TARGET_PAYLOAD) && targetApplied(h, active) && active.b.tableVersion === priorVersion + 1, 'A119_EFFECT_CURRENT_200_DROPPED');
        h.selectTarget(active); const projection = h.project(active);
        result = { current200Applied, oldJsonReads: 0, oldPayloadDigest: null, reloadCompleted: true, exactTargetPreserved: true, instantaneousStatePreserved: true, identityPreserved: true,
          retiredInstancePreserved: null, sharedSessionAndLoader: null, targetProjection: projection, targetProjectionDigest: digest(projection), oldWriteObserved: false, identityWriteObserved: false, targetExactAfter: true };
        return;
      }
      const gate = h.defer(), oldPlan = h.plan('OLD_A_RESPONSE', gate.promise), old = h.reload(active);
      need(oldPlan.request && oldPlan.request.jsonReads === 0 && !old.completed, 'A119_EFFECT_OLD_NOT_PENDING');
      let retired = null, retiredBaseline = null, retiredObservation = null;
      if (id === C_IDS[4]) {
        retired = active; h.unmount(retired); h.session.accountSetCode.value = 'MEM-CODE-B'; h.session.accountSetId.value = 'MEM-TENANT-B';
        h.plan('NEW_B_MOUNT_T'); active = await h.mount('B');
        retiredBaseline = h.project(retired); retiredObservation = h.watch(retired, retiredBaseline);
      } else if (id === C_IDS[1]) {
        h.plan('NEW_B_T'); h.session.accountSetCode.value = 'MEM-CODE-B'; h.session.accountSetId.value = 'MEM-TENANT-B'; await flush(environment.vue);
      } else if (codeOnly) {
        h.plan('NEW_CODE_B_T'); h.session.accountSetCode.value = 'MEM-CODE-B'; await flush(environment.vue);
      } else if (id === C_IDS[3]) {
        h.plan('NEWER_SAME_CONTEXT_T'); const newer = h.reload(active); await bounded(newer.promise); await flush(environment.vue);
      } else if (id === C_IDS[5]) {
        h.plan('ABA_B_T'); h.session.accountSetCode.value = 'MEM-CODE-B'; h.session.accountSetId.value = 'MEM-TENANT-B';
        h.plan('ABA_A_NEW_T'); h.session.accountSetCode.value = 'MEM-CODE-A'; h.session.accountSetId.value = 'MEM-TENANT-A'; await flush(environment.vue);
      } else fail('A119_EFFECT_CASE');
      need(targetApplied(h, active), 'A119_EFFECT_TARGET_NOT_READY');
      h.selectTarget(active); const baseline = h.project(active), observation = h.watch(active, baseline);
      if (options.noDeliveryCheck) {
        need(!deliveryValid(oldPlan, old), 'A119_EFFECT_LIVENESS_CHEAT_NOT_KILLED');
        result = { failureKind: 'DELIVERY_NOT_CONSUMED', oldJsonReads: oldPlan.request.jsonReads, oldPayloadDigest: oldPlan.request.payloadDigest, reloadCompleted: old.completed, oldWriteObserved: false, identityWriteObserved: false, targetExactAfter: true };
        // Close the deliberately incomplete synthetic control after freezing its
        // failed progress witness; this is not used as a positive completion.
        gate.resolve(OLD_PAYLOAD); await bounded(old.promise); await flush(environment.vue); return;
      }
      if (options.mutation?.pin.kind === 'WRONG_IDENTITY') h.plan('EXPECTED_MUTANT_IDENTITY_RELOAD_T');
      gate.resolve(options.wrongPayload ? TARGET_PAYLOAD : OLD_PAYLOAD);
      await bounded(old.promise); await flush(environment.vue);
      const after = h.project(active), exact = equal(after, baseline);
      const retiredPreserved = retired ? equal(h.project(retired), retiredBaseline) && retiredObservation.stateChanges === 0 && retiredObservation.identityChanges === 0 : null;
      const shared = retired ? retired.loader === active.loader && retired.b.session.accountSetId === active.b.session.accountSetId && retired.b.session.authenticatedUsername === active.b.session.authenticatedUsername && retired.app !== active.app && retired.unmounted && !active.unmounted : null;
      result = { current200Applied, oldJsonReads: oldPlan.request.jsonReads, oldPayloadDigest: oldPlan.request.payloadDigest, reloadCompleted: old.completed && !old.rejected,
        exactTargetPreserved: exact, instantaneousStatePreserved: observation.stateChanges === 0, identityPreserved: observation.identityChanges === 0,
        retiredInstancePreserved: retiredPreserved, sharedSessionAndLoader: shared,
        targetProjection: baseline, targetProjectionDigest: digest(baseline), oldWriteObserved: observation.oldWrite,
        identityWriteObserved: observation.identityChanges > 0, targetExactAfter: exact,
        deliveryValid: deliveryValid(oldPlan, old) };
      if (!options.negative) {
        need(result.deliveryValid, 'A119_EFFECT_DELIVERY');
        need(exact && result.instantaneousStatePreserved && result.identityPreserved && (retiredPreserved === null || retiredPreserved === true) && (shared === null || shared === true), 'A119_EFFECT_STALE_STATE');
      }
    })());
  } catch (error) { primary = typeof error?.code === 'string' && /^A119_EFFECT_[A-Z0-9_]+$/.test(error.code) ? error.code : 'A119_EFFECT_UNCLASSIFIED'; primaryDiagnostic = diagnostic(error); }
  finally {
    try { cleanup = await h.finish(); }
    catch (error) {
      cleanup = { problems: ['A119_EFFECT_CLEANUP_THROW'], remaining: { mounts: h.mounts.filter(item => !item.unmounted).length, pending: h.pending.size, queued: h.queue.length, watchers: h.watchers.size, timers: h.timers.size, listeners: [...h.listeners.values()].reduce((sum, set) => sum + set.size, 0) } };
      if (!primary) { primary = 'A119_EFFECT_CLEANUP_THROW'; primaryDiagnostic = diagnostic(error); }
    }
    if (Object.values(cleanup.remaining).every(value => value === 0)) environment.activeHarnesses.delete(h);
  }
  return { result, primary, diagnostic: primaryDiagnostic, cleanup };
}

function dependencyClosure(require, filenames) {
  const paths = new Set([DEPENDENCY_PACKAGE]);
  const visit = module => {
    if (!module?.filename || paths.has(module.filename)) return;
    need(module.filename.startsWith(DEPENDENCY_ROOT + path.sep), 'A119_EFFECT_DEPENDENCY_SCOPE'); paths.add(module.filename);
    need(paths.size <= 512, 'A119_EFFECT_DEPENDENCY_BOUND'); for (const child of module.children ?? []) visit(child);
  };
  for (const filename of filenames) visit(require.cache[filename]);
  for (const name of ['vue', '@vue/compiler-sfc', 'typescript']) paths.add(require.resolve(name + '/package.json'));
  return [...paths].sort().map(pin);
}

function persist(receipt, outputPath) {
  need(typeof outputPath === 'string' && path.isAbsolute(outputPath) && path.normalize(outputPath) === outputPath && outputPath.startsWith(TASK_ROOT + path.sep) && !outputPath.split(path.sep).some(part => part === '.private' || part === '..'), 'A119_EFFECT_OUTPUT_SCOPE');
  const parent = path.dirname(outputPath); need(realpathSync(parent) === parent && lstatSync(parent).isDirectory() && !lstatSync(parent).isSymbolicLink(), 'A119_EFFECT_OUTPUT_PARENT');
  let fd, directory;
  try {
    fd = openSync(outputPath, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
    writeFileSync(fd, JSON.stringify(receipt, null, 2) + '\n'); fsyncSync(fd); closeSync(fd); fd = undefined;
    directory = openSync(parent, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW); fsyncSync(directory);
  } finally { if (fd !== undefined) closeSync(fd); if (directory !== undefined) closeSync(directory); }
}

export async function runA119EffectContract({ outputPath } = {}) {
  need(!runStarted, 'A119_EFFECT_RUN_ONCE'); runStarted = true;
  const sourcePins = new Map(), cleanupErrors = [], positives = [], negatives = [], activeHarnesses = new Set(), runId = randomUUID().replaceAll('-', '');
  let firstFailure = null, mutationPins = [], dependencies = [], sourcesUnchanged = false, dependenciesUnchanged = false;
  const remaining = { harnessesRemaining: 0, mountsRemaining: 0, pendingResponses: 0, queuedResponses: 0, watchersRemaining: 0, timersRemaining: 0, listenersRemaining: 0 };
  const source = filename => { const row = pin(filename), previous = sourcePins.get(row.path); need(!previous || equal(previous, row), 'A119_EFFECT_SOURCE_DRIFT'); sourcePins.set(row.path, row); return readFileSync(row.path, 'utf8'); };
  const recordCleanup = row => {
    cleanupErrors.push(...row.problems);
    for (const [target, key] of [['mountsRemaining', 'mounts'], ['pendingResponses', 'pending'], ['queuedResponses', 'queued'], ['watchersRemaining', 'watchers'], ['timersRemaining', 'timers'], ['listenersRemaining', 'listeners']]) remaining[target] += row.remaining[key];
  };
  try {
    source(SELF); need(hash(source(path.join(ROOT, DONOR))) === DONOR_SHA, 'A119_EFFECT_DONOR_PIN');
    const original = source(path.join(ROOT, LIST)); need(hash(original) === LIST_SHA, 'A119_EFFECT_PRODUCT_PIN');
    const require = createRequire(DEPENDENCY_PACKAGE), ts = require('typescript'), vue = require('vue'), sfc = require('@vue/compiler-sfc');
    need(require('typescript/package.json').version === '5.9.3' && require('vue/package.json').version === '3.5.38' && require('@vue/compiler-sfc/package.json').version === '3.5.38', 'A119_EFFECT_DEPENDENCY_VERSION');
    const entries = ['typescript', 'vue', '@vue/compiler-sfc'].map(name => require.resolve(name));
    dependencies = dependencyClosure(require, entries);
    const mutations = new Map(MUTATIONS.map(kind => [kind, makeMutation(original, kind, ts, sfc)])); mutationPins = [...mutations.values()].map(item => item.pin);
    const environment = { vue, ts, sfc, source, activeHarnesses };
    for (const id of C_IDS) {
      const run = await scenario(id, {}, environment); recordCleanup(run.cleanup);
      if (run.primary || run.cleanup.problems.length) { if (!firstFailure) firstFailure = { phase: id, code: run.primary ?? 'A119_EFFECT_CLEANUP', ...(run.diagnostic ? { diagnostic: run.diagnostic } : {}) }; positives.push({ id, passed: false }); continue; }
      const { oldWriteObserved, identityWriteObserved, targetExactAfter, deliveryValid: _delivery, ...result } = run.result;
      positives.push({ id, passed: true, ...result });
    }
    const inputs = [
      [[C_IDS[1], 'GATE_DISABLED'], [C_IDS[2], 'GATE_DISABLED']], [[C_IDS[3], 'SERIAL_DISABLED']], [[C_IDS[1], 'TRANSIENT_COMMIT']], [[C_IDS[1], 'WRONG_IDENTITY']],
      [[C_IDS[1], null, 'NO_DELIVERY'], [C_IDS[1], null, 'WRONG_BODY'], [C_IDS[0], 'DROP_CURRENT']]
    ];
    for (let group = 0; group < inputs.length; group += 1) {
      const variants = [];
      for (let item = 0; item < inputs[group].length; item += 1) {
        const [caseId, mutationKind, cheat] = inputs[group][item];
        const run = await scenario(caseId, { negative: true, mutation: mutationKind ? mutations.get(mutationKind) : null, noDeliveryCheck: cheat === 'NO_DELIVERY', wrongPayload: cheat === 'WRONG_BODY' }, environment);
        recordCleanup(run.cleanup); const result = run.result;
        let killed = false;
        if (group < 2) killed = !run.primary && result?.oldWriteObserved === true && result.reloadCompleted === true && result.targetExactAfter === false;
        else if (group === 2) killed = !run.primary && result?.oldWriteObserved === true && result.instantaneousStatePreserved === false && result.targetExactAfter === true;
        else if (group === 3) killed = !run.primary && result?.identityWriteObserved === true && result.reloadCompleted === true;
        else if (item === 0) killed = !run.primary && result?.failureKind === 'DELIVERY_NOT_CONSUMED' && result.oldJsonReads === 0 && result.reloadCompleted === false;
        else if (item === 1) killed = !run.primary && result?.oldJsonReads === 1 && result.oldPayloadDigest !== OLD_DIGEST && result.reloadCompleted === true;
        else killed = run.primary === 'A119_EFFECT_CURRENT_200_DROPPED';
        killed = killed && run.cleanup.problems.length === 0;
        if (!killed && !firstFailure) firstFailure = { phase: NEGATIVE_VARIANTS[group][item], code: run.primary ?? 'A119_EFFECT_NEGATIVE_SURVIVED', ...(run.diagnostic ? { diagnostic: run.diagnostic } : {}) };
        variants.push({ id: NEGATIVE_VARIANTS[group][item], killed, failureKind: NEGATIVE_REASONS[group][item], oldJsonReads: result?.oldJsonReads ?? 0, oldPayloadDigest: result?.oldPayloadDigest ?? null,
          reloadCompleted: result?.reloadCompleted ?? false, oldWriteObserved: result?.oldWriteObserved ?? false, identityWriteObserved: result?.identityWriteObserved ?? false, targetExactAfter: result?.targetExactAfter ?? false, mutationKind });
      }
      negatives.push({ id: N_IDS[group], killed: variants.every(item => item.killed), variantCount: variants.length, variants });
    }
    sourcesUnchanged = [...sourcePins.values()].every(row => equal(pin(row.path), row));
    dependenciesUnchanged = equal(dependencyClosure(require, entries), dependencies) && dependencies.every(row => equal(pin(row.path), row));
    if ((!sourcesUnchanged || !dependenciesUnchanged) && !firstFailure) firstFailure = { phase: 'SOURCE_POSTCHECK', code: 'A119_EFFECT_SOURCE_DRIFT' };
  } catch (error) { if (!firstFailure) firstFailure = { phase: 'CONTRACT', code: typeof error?.code === 'string' && /^A119_EFFECT_[A-Z0-9_]+$/.test(error.code) ? error.code : 'A119_EFFECT_UNCLASSIFIED', diagnostic: diagnostic(error) }; }
  remaining.harnessesRemaining = activeHarnesses.size;
  const receipt = { kind: 'A119_EFFECT_CONTRACT', schemaVersion: 1, ok: firstFailure === null && cleanupErrors.length === 0 && activeHarnesses.size === 0 && positives.length === C_IDS.length && negatives.length === N_IDS.length && positives.every(row => row.passed) && negatives.every(row => row.killed), runId,
    subject: { componentPath: LIST, contractPin: sourcePins.get(SELF) ?? null, componentPin: sourcePins.get(path.join(ROOT, LIST)) ?? null }, boundary: BOUNDARY, sourcePins: [...sourcePins.values()].sort((left, right) => left.path.localeCompare(right.path)), dependencyPins: dependencies, mutationPins,
    positiveCases: positives, negativeControls: negatives, cleanup: { ...remaining, sourcesUnchanged, dependenciesUnchanged }, firstFailure, cleanupErrors };
  if (receipt.ok) {
    try { assertEffectReceipt(receipt); }
    catch (error) { receipt.ok = false; receipt.firstFailure = { phase: 'RECEIPT', code: 'A119_EFFECT_RECEIPT_REJECTED', diagnostic: diagnostic(error) }; }
  }
  if (outputPath !== undefined) persist(receipt, outputPath);
  return receipt;
}

if (process.argv[1] && path.resolve(process.argv[1]) === SELF) {
  try {
    need(process.argv.length === 4 && process.argv[2] === '--output', 'A119_EFFECT_CLI');
    const receipt = await runA119EffectContract({ outputPath: process.argv[3] });
    console.log(JSON.stringify({ kind: receipt.kind, ok: receipt.ok, positiveCases: receipt.positiveCases.length, negativeControls: receipt.negativeControls.length, firstFailure: receipt.firstFailure }));
    if (!receipt.ok) process.exitCode = 1;
  } catch { console.log(JSON.stringify({ kind: 'A119_EFFECT_CONTRACT', ok: false, firstFailure: { phase: 'CLI', code: 'A119_EFFECT_REFUSED' } })); process.exitCode = 1; }
}
