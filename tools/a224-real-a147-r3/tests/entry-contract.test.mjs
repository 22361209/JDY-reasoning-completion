import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {readFile} from 'node:fs/promises';
import {caseScope, canonical, sha256} from '../stage/scripts/migration-case-support.mjs';

// Execute the unmodified production entry in a VM. All allocation, entropy,
// native, browser, HTTP and leaf dependencies are synthetic. Disk reads below
// are only frozen source/manifest text; no runtime binary or credential is read.
const sourceFile = new URL('../stage/scripts/migration-run.mjs', import.meta.url);
const source = await readFile(sourceFile, 'utf8');
const scripts = path.dirname(fileURLToPath(sourceFile)), stage = path.dirname(scripts), packet = path.dirname(stage);
const outputRoot = '/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-real-a147-20261019-0038';
const fixtureFiles = new Map([[fileURLToPath(sourceFile), source]]);
for (const file of ['runtime-template.json', 'frontend-assets.json', 'browser-pins.json', 'external-runtime-pins.json', 'a147-native-case.mjs']) {
  fixtureFiles.set(path.join(scripts, file), await readFile(new URL('../stage/scripts/' + file, import.meta.url), 'utf8'));
}
fixtureFiles.set(path.join(packet, 'build-proposal.mjs'), '// synthetic proposal wrapper; never executed\n');
const runId = 'a14710190038', runDir = '/private/tmp/a147-' + runId;
const errorWithCode = code => Object.assign(new Error(code), {code});

async function world(options = {}) {
  const events = [], files = new Map(), dirs = new Map(); let ino = 1, receipt, admittedPlan, manual, context;
  const event = (kind, detail = {}) => events.push({kind, ...detail});
  const dir = name => { if (!dirs.has(name)) dirs.set(name, {ino:ino++, mode:0o700}); };
  const parents = name => { if (name === path.dirname(name)) { dir(name); return; } parents(path.dirname(name)); dir(name); };
  for (const name of [stage, packet, scripts, '/private/tmp', outputRoot + '/actual', outputRoot + '/claims', outputRoot + '/evidence']) parents(name);
  for (const [name, text] of fixtureFiles) files.set(name, {ino:ino++, mode:0o600, text});
  const memfs = {
    async lstat(name) {
      const row = files.get(name) ?? dirs.get(name);
      if (!row) throw errorWithCode('ENOENT');
      return {dev:1, ino:row.ino, mode:row.mode, isDirectory:() => dirs.has(name), isFile:() => files.has(name), isSymbolicLink:() => false};
    },
    async realpath(name) { assert(files.has(name) || dirs.has(name)); return name; },
    async readFile(name) { const row = files.get(name); assert(row, 'memory file required: ' + name); return row.text; },
    async readdir(name, opts = {}) {
      assert(dirs.has(name));
      const names = [...dirs.keys(), ...files.keys()].filter(p => p !== name && path.dirname(p) === name);
      const values = names.map(p => opts.withFileTypes ? {name:path.basename(p), isDirectory:() => dirs.has(p), isFile:() => files.has(p), isSymbolicLink:() => false} : path.basename(p));
      return vm.runInContext('Array', context).from(values);
    },
    async mkdir(name, opts) {
      assert(!files.has(name) && !dirs.has(name), 'fresh memory directory required');
      assert(dirs.has(path.dirname(name))); assert.equal(opts.mode, 0o700);
      event('mkdir', {path:name}); dirs.set(name, {ino:ino++, mode:opts.mode});
    },
    async writeFile(name, bytes, opts) {
      assert(dirs.has(path.dirname(name))); assert.equal(opts.mode, 0o600);
      if (opts.flag === 'wx') assert(!files.has(name), 'memory exclusive file required');
      const text = String(bytes); event('write', {path:name}); files.set(name, {ino:ino++, mode:opts.mode, text});
      if (name.endsWith('/result.json')) receipt = JSON.parse(text);
    },
    async rm(name) {
      event('remove', {path:name});
      for (const map of [files, dirs]) for (const key of [...map.keys()]) if (key === name || key.startsWith(name + '/')) map.delete(key);
    }
  };
  const httpOutcome = () => ({unknown:options.httpUnknown === true, pending:options.httpPending === true, reserved:options.httpReserved === true, backupAttempts:1, restoreAttempts:1});
  const closeOutcome = () => ({started:true, settled:options.unsettled !== true, clientsClosed:options.clientsOpen !== true,
    frontendClosed:options.frontendOpen !== true, drained:options.closeNotDrained !== true, cancelled:options.closeCancelled === true,
    normalLogoutVerified:options.logoutUnverified !== true && options.closeThrows !== true && options.closeErrors !== true,
    errors:options.closeErrors ? [{phase:'logout', code:'OFFLINE_LOGOUT_FAILED'}] : []});
  manual = {
    async close() { event('manual-close'); if (options.closeThrows) throw errorWithCode('OFFLINE_CLOSE_THROW'); return closeOutcome(); },
    closeOutcome, httpOutcome, drained:() => options.drainedFalse !== true,
    receipts:() => options.logoutUnverified ? [] : [{kind:'NORMAL_LOGOUT', operator:'codex', task:'A147', runId}]
  };
  const native = {
    cancel() { event('cancel-native'); },
    async provision() {
      assert(admittedPlan.clientOwners.includes(manual), 'manual owner must be registered before provisioning');
      event('provision', {manualRegistered:true});
    },
    async closeNative({retainData}) {
      event('cleanup', {retainData});
      if (options.cleanupThrows) throw errorWithCode('OFFLINE_NATIVE_CLEANUP_THROW');
      return {cleanupComplete:!retainData && !options.cleanupIncomplete, retainData, errors:options.cleanupErrors ? ['OFFLINE_NATIVE_CLEANUP_FAILED'] : []};
    }
  };
  context = vm.createContext({Buffer, JSON, AbortController, setTimeout, clearTimeout, structuredClone, process:{argv:[], stdout:{write() {}}, stderr:{write() {}}}});
  const synthetic = (key, values) => new vm.SyntheticModule(Object.keys(values), function () {
    for (const [name, value] of Object.entries(values)) this.setExport(name, value);
  }, {context, identifier:key});
  const mod = new vm.SourceTextModule(source, {context, identifier:sourceFile.href, initializeImportMeta(meta) { meta.url = sourceFile.href; }});
  await mod.link(async specifier => {
    if (specifier === 'node:fs/promises') return synthetic(specifier, memfs);
    if (specifier === 'node:crypto') return synthetic(specifier, {randomBytes:n => { event('random'); return Buffer.alloc(n, 7); }});
    if (specifier.startsWith('node:')) return synthetic(specifier, await import(specifier));
    if (specifier === './migration-case-support.mjs') return synthetic(specifier, {caseScope, canonical, sha256});
    if (specifier === './a141-native.mjs') return synthetic(specifier, {createA141Native:plan => { admittedPlan = plan; event('native-created'); return native; }});
    if (specifier === './a141-manual-provider.mjs') return synthetic(specifier, {createA141ManualProvider:() => { event('manual-created'); return manual; }});
    if (specifier === './a141-frontend.mjs') return synthetic(specifier, {verifyFrozenFrontend:async () => { event('frontend-verified'); return true; }});
    if (specifier === './a141-pinned-browser.mjs') return synthetic(specifier, {loadPinnedChromium:async () => { event('browser-loaded'); return {}; }});
    if (specifier === './local-runtime.mjs') return synthetic(specifier, {
      verifyInputPins:async () => { event('pins-verified'); return true; }, concreteNativeIO:() => ({}),
      nativePreflight:async () => { event('preflight'); if (options.preflightFailure) throw errorWithCode('OFFLINE_PREFLIGHT_REFUSED'); return {inputPinsVerified:true, imagesVerified:true}; }
    });
    if (specifier === './a147-native-case.mjs') return synthetic(specifier, {runA147NativeRestore:async owner => {
      event('leaf'); assert.equal(owner.manualProvider, manual); assert.equal(owner.plan, admittedPlan);
      if (options.sqlUnknown) owner.sqlOutcomeUnknown = true;
      return {task:'A147', ok:options.leafFalse !== true, actorTime:{verified:true}, fullBefore:{trace:['offline-owned-row']}};
    }});
    throw new Error('UNBOUND_ENTRY_DEPENDENCY: ' + specifier);
  });
  await mod.evaluate();
  const proposal = await mod.namespace.buildMigrationPlan({task:'A147', runId});
  const approval = {source:'A147', runId, mode:'restore_only', approved:true, ready:true, initializeSeedAdmin:true,
    planSha256:proposal.planSha256, budget:proposal.budget, operatorScope:proposal.operatorScope, futureApprovalId:'OFFLINE_ENTRY_ONLY'};
  return {execute:() => mod.namespace.executeMigration(proposal, approval), events, receipt:() => receipt,
    files, dirs, proposal, admittedPlan:() => admittedPlan, manual};
}

test('production entry accepts only successful leaf/logout/strict close/known HTTP/cleanup and registers manual owner', async () => {
  const w = await world(), result = await w.execute();
  assert.equal(result.ok, true); assert.equal(result.businessPass, true); assert.equal(result.result.ok, true);
  assert.equal(result.normalLogoutVerified, true); assert.equal(result.manualClosed, true);
  assert.equal(result.cleanup.cleanupComplete, true); assert.equal(result.cleanup.retainData, false);
  assert.equal(result.httpOutcomeUnknown, false); assert.equal(result.manualCloseReceipt.errors.length, 0);
  assert.equal(w.receipt().execution, 'ACTUAL_NATIVE_CODEX_NORMAL_UI'); assert.equal(w.receipt().ok, true);
  assert.equal(w.admittedPlan().clientOwners.length, 1); assert.equal(w.admittedPlan().clientOwners[0], w.manual);
  assert(w.events.find(e => e.kind === 'provision').manualRegistered);
  const preflight = w.events.findIndex(e => e.kind === 'preflight');
  for (const kind of ['mkdir', 'random', 'native-created', 'browser-loaded', 'provision']) assert(preflight < w.events.findIndex(e => e.kind === kind), 'preflight must precede ' + kind);
  assert(preflight < w.events.findIndex(e => e.kind === 'write'), 'preflight must precede any successful-run allocation');
  assert(w.events.findIndex(e => e.kind === 'manual-close') < w.events.findIndex(e => e.kind === 'cleanup'));
});

test('leaf ok=false cannot be accepted even when logout and physical cleanup succeed', async () => {
  const w = await world({leafFalse:true}), result = await w.execute();
  assert.equal(result.result.ok, false); assert.equal(result.normalLogoutVerified, true); assert.equal(result.cleanup.cleanupComplete, true);
  assert.equal(result.ok, false); assert.equal(result.businessPass, false); assert.equal(w.receipt().ok, false);
});

test('physical closure without a normal logout proof cannot be accepted', async () => {
  const w = await world({logoutUnverified:true}), result = await w.execute();
  assert.equal(result.manualClosed, true); assert.equal(result.cleanup.cleanupComplete, true); assert.equal(result.normalLogoutVerified, false);
  assert.equal(result.ok, false); assert.equal(w.receipt().businessPass, false);
});

for (const [name, options] of [
  ['close throws', {closeThrows:true}],
  ['close.errors despite clientsClosed=true', {closeErrors:true}],
  ['sticky HTTP unknown after a passing leaf', {httpUnknown:true}],
  ['HTTP pending', {httpPending:true}],
  ['HTTP reserved', {httpReserved:true}],
  ['owner.sqlOutcomeUnknown', {sqlUnknown:true}]
]) test('production entry retains data on ' + name, async () => {
  const w = await world(options), result = await w.execute();
  assert.equal(result.result.ok, true); assert.equal(result.ok, false); assert.equal(result.businessPass, false);
  assert.equal(result.cleanup.retainData, true); assert.equal(result.cleanup.cleanupComplete, false);
  assert.equal(w.events.find(e => e.kind === 'cleanup').retainData, true); assert.equal(w.receipt().ok, false);
  if (options.closeErrors) { assert.equal(result.manualCloseReceipt.clientsClosed, true); assert.equal(result.manualCloseReceipt.errors.length, 1); assert.equal(result.manualClosed, false); }
  if (options.sqlUnknown) { assert.equal(result.sqlOutcomeUnknown, true); assert.equal(w.admittedPlan().sqlOutcomeUnknown, undefined, 'owner flag must not be silently replaced by plan flag'); }
  if (options.httpUnknown) assert.equal(result.httpOutcomeUnknown, true);
  if (options.httpPending) assert.equal(result.httpOutcome.pending, true);
  if (options.httpReserved) assert.equal(result.httpOutcome.reserved, true);
});

test('native cleanup throw produces public failure with unknown retention rather than claiming completed retention', async () => {
  const w = await world({cleanupThrows:true}), result = await w.execute();
  assert.equal(result.ok, false); assert.equal(result.businessPass, false); assert.equal(result.failure.code, 'NATIVE_CLEANUP_UNKNOWN');
  assert.equal(result.cleanup.cleanupComplete, false); assert.equal(result.cleanup.retainData, null); assert.equal(result.cleanup.outcomeUnknown, true);
  assert.equal(result.cleanup.errors[0].code, 'OFFLINE_NATIVE_CLEANUP_THROW'); assert.equal(w.receipt().cleanup.retainData, null);
  assert.equal(w.events.filter(e => e.kind === 'cleanup').length, 1); assert.equal(w.receipt().ok, false);
});

test('failed production native preflight precedes private allocation, entropy, browser and native construction', async () => {
  const w = await world({preflightFailure:true});
  await assert.rejects(w.execute(), error => error.code === 'OFFLINE_PREFLIGHT_REFUSED');
  for (const kind of ['mkdir', 'random', 'browser-loaded', 'native-created', 'manual-created', 'provision', 'leaf', 'cleanup']) assert(!w.events.some(e => e.kind === kind), kind + ' must not run');
  assert(!w.dirs.has(runDir)); assert(!w.files.has(w.proposal.claimPath)); assert.equal(w.receipt(), undefined);
  const writes = w.events.filter(e => e.kind === 'write'); assert.equal(writes.length, 1);
  assert(writes[0].path.endsWith('-first-preflight-refusal.json'));
  const refusal = JSON.parse(w.files.get(writes[0].path).text);
  assert.equal(refusal.nativeStarted, false); assert.equal(refusal.credentialsGenerated, false);
  const entrySection = source.slice(source.indexOf('export async function executeMigration'));
  assert(entrySection.indexOf('preflight=await nativePreflight') < entrySection.indexOf('await fs.writeFile(plan.claimPath'));
  assert(entrySection.indexOf('preflight=await nativePreflight') < entrySection.indexOf('randomBytes(32)'));
});

test('each strict close and cleanup predicate independently prevents acceptance', async () => {
  for (const [field, retain] of [['unsettled', true], ['clientsOpen', true], ['frontendOpen', true], ['closeNotDrained', true], ['closeCancelled', true], ['drainedFalse', true], ['cleanupIncomplete', false], ['cleanupErrors', false]]) {
    const w = await world({[field]:true}), result = await w.execute();
    assert.equal(result.ok, false, field); assert.equal(w.receipt().businessPass, false, field);
    assert.equal(w.events.find(e => e.kind === 'cleanup').retainData, retain, field);
    if (retain) assert.equal(result.manualClosed, false, field);
  }
});
