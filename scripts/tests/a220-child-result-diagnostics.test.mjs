import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

const source = readFileSync(new URL('../run-regression-tier.mjs', import.meta.url), 'utf8');
const helperStart = source.indexOf('function emitChildResultDiagnostic(');
assert(helperStart > 0 && source.indexOf('function emitChildResultDiagnostic(', helperStart + 1) < 0);
const helpers = source.slice(helperStart);
const runEnd = source.indexOf('    assertSuiteExecutionIntegrity();\n    for (const secret of result.sensitiveValues');
const pushEnd = source.indexOf('    results.push(entry);', runEnd) + '    results.push(entry);'.length;
assert(runEnd > 0 && pushEnd > runEnd);
const childClosure = source.slice(runEnd, pushEnd);

function harness(extra = {}) {
  const events = [];
  const context = vm.createContext({ Buffer, console: { error: line => events.push(JSON.parse(line)) }, ...extra });
  vm.runInContext(helpers, context);
  return { context, events, emit: input => context.emitChildResultDiagnostic(input) };
}
function input(overrides = {}) {
  return {
    runId: '1'.repeat(32), tier: 'area:security', script: 'scripts/a200-material-return-regression.mjs',
    credentialsPassword: 'suite-password-synthetic', childReportedSecrets: new Set(['old-child-synthetic-secret']),
    suiteFixture: { sensitiveArtifactValues: () => ['parent-session-synthetic-secret'] },
    result: { status: 1, secretReportComplete: true, stdout: 'ordinary output', stderr: 'original child failure', sensitiveValues: [] },
    ...overrides
  };
}

for (const status of [0, 1, 137]) {
  test(`status ${status} is diagnostic only, pending closure`, () => {
    const h = harness(), arg = input(); arg.result.status = status; h.emit(arg);
    assert.equal(h.events.length, 1);
    assert.deepEqual(h.events[0], {
      event: 'regression-child-result-observed', diagnosticOnly: true, acceptance: 'pending-closure',
      runId: arg.runId, tier: arg.tier, script: arg.script, childStatus: status,
      secretReportComplete: true, outputPolicy: 'redacted-tail', outputReason: null,
      stdoutTail: 'ordinary output', stderrTail: 'original child failure'
    });
    assert(!('ok' in h.events[0]) && !('exitCode' in h.events[0]) && !('signal' in h.events[0]));
  });
}

for (const complete of [false, undefined, null, 'true']) {
  test(`incomplete secret report ${String(complete)} never reads streams or derived secrets`, () => {
    const h = harness();
    const unavailable = () => { throw Error('must not read unknown-secret-sentinel'); };
    h.emit(input({
      result: { status: 1, secretReportComplete: complete, get stdout() { return unavailable(); }, get stderr() { return unavailable(); }, get sensitiveValues() { return unavailable(); } },
      suiteFixture: { sensitiveArtifactValues: unavailable },
      get childReportedSecrets() { return new Set(); }
    }));
    assert.equal(h.events.length, 1);
    assert.equal(h.events[0].outputReason, 'SECRET_REPORT_INCOMPLETE');
    assert.equal(h.events[0].outputPolicy, 'withheld');
    assert.equal(h.events[0].stdoutTail + h.events[0].stderrTail, '');
  });
}

test('all current and earlier run secret sources and encodings are removed from both streams', () => {
  const h = harness();
  const secrets = ['suite password/synthetic', 'parent-control-synthetic', 'parent-signing-synthetic', 'child-signing-synthetic', 'current-guard-synthetic', 'previous-guard-synthetic', 'previous-session-synthetic', 'current-session-synthetic', 'parent-password-hash-synthetic', 'parent-cookie-synthetic'];
  const variants = s => [s, Buffer.from(s).toString('base64'), Buffer.from(s).toString('base64url'), encodeURIComponent(s), JSON.stringify(s).slice(1, -1)];
  const raw = secrets.flatMap(variants).join('\n');
  h.emit(input({ credentialsPassword: secrets[0], childReportedSecrets: new Set(secrets.slice(1, 7)), suiteFixture: { sensitiveArtifactValues: () => secrets.slice(8) }, result: { status: 1, secretReportComplete: true, sensitiveValues: [secrets[7]], stdout: raw, stderr: raw } }));
  const e = h.events[0]; assert.equal(e.outputPolicy, 'redacted-tail');
  for (const variant of secrets.flatMap(variants)) {
    assert(!e.stdoutTail.includes(variant)); assert(!e.stderrTail.includes(variant));
  }
});

test('JSON escaped multiline, quotes and slash secrets cannot survive', () => {
  const h = harness(), secrets = ['-----BEGIN PRIVATE KEY-----\nsynthetic-material-key-abcdef012345\n-----END PRIVATE KEY-----', 'quote"slash\\synthetic-secret'];
  const raw = JSON.stringify({ key: secrets[0], value: secrets[1] });
  const arg = input({ childReportedSecrets: new Set(secrets) }); arg.result.stdout = raw; arg.result.stderr = raw; h.emit(arg);
  const e = h.events[0];
  for (const text of [e.stdoutTail, e.stderrTail]) {
    assert(!text.includes('synthetic-material')); assert(!text.includes('quote')); assert(!text.includes('PRIVATE KEY'));
    assert(text.includes('[REDACTED_RUN_SECRET]'));
  }
});

test('longer overlapping secrets are removed first without revealing their suffix', () => {
  const h = harness(), short = 'prefix-secret', long = `${short}-secret-long-suffix`;
  const arg = input({ credentialsPassword: short, childReportedSecrets: new Set([long]) });
  arg.result.stdout = `${long}\n${short}`; arg.result.stderr = JSON.stringify(long); h.emit(arg);
  const e = h.events[0]; assert(!JSON.stringify(e).includes('secret-long-suffix'));
  assert.equal(e.stdoutTail, '[REDACTED_RUN_SECRET]\n[REDACTED_RUN_SECRET]');
});

test('redaction happens before tail truncation in both streams', () => {
  const h = harness(), secret = 'boundary-private-synthetic-' + 'Z'.repeat(50);
  const arg = input({ childReportedSecrets: new Set([secret]) });
  arg.result.stdout = 'a'.repeat(100) + secret + 'b'.repeat(3970);
  arg.result.stderr = 'a'.repeat(100) + secret + 'c'.repeat(3970); h.emit(arg);
  const e = h.events[0]; assert.equal(e.stdoutTail.length, 4000); assert.equal(e.stderrTail.length, 4000);
  assert(!e.stdoutTail.includes('Z')); assert(!e.stderrTail.includes('Z'));
});

test('existing SESSION and Redis key shapes remain redacted', () => {
  const h = harness(), raw = 'SESSION=opaque-cookie-0123456789; scopeToken="0123456789abcdefSECRET" jdy:sessions:0123456789abcdefSECRET jdy:expirations:123456789';
  const arg = input(); arg.result.stdout = raw; arg.result.stderr = raw; h.emit(arg);
  const e = h.events[0];
  assert(!e.stdoutTail.includes('opaque-cookie')); assert(!e.stderrTail.includes('abcdefSECRET'));
  assert(!e.stdoutTail.includes('123456789')); assert(e.stdoutTail.includes('[REDACTED]'));
});

test('extra result fields never serialize; successive children use their own result and all prior secrets', () => {
  const h = harness(), a = input();
  a.result.ackPayload = 'never-serialize-ack'; a.result.unknownCredential = 'never-serialize-credential'; h.emit(a);
  const b = input({ script: 'scripts/a202-test.mjs' }); b.result.status = 0; b.result.stderr = 'next error old-child-synthetic-secret'; h.emit(b);
  assert.equal(h.events.length, 2); assert.equal(h.events[1].script, b.script); assert.equal(h.events[1].childStatus, 0);
  assert(!JSON.stringify(h.events).includes('never-serialize')); assert(!h.events[1].stderrTail.includes('old-child-synthetic-secret'));
  assert(h.events[1].stderrTail.startsWith('next error')); assert(h.events[0].stderrTail.startsWith('original child'));
});

for (const failure of ['derived-secret', 'stream-conversion', 'writer-once', 'writer-always']) {
  test(`diagnostic ${failure} failure withholds original error and never throws`, () => {
    const writes = [], h = harness(); let attempts = 0;
    if (failure.startsWith('writer')) h.context.console.error = line => { attempts++; if (attempts === 1 || failure === 'writer-always') throw Error('sensitive-writer-error'); writes.push(JSON.parse(line)); };
    const arg = input();
    if (failure === 'derived-secret') arg.suiteFixture.sensitiveArtifactValues = () => { throw Error('sensitive-source-error'); };
    if (failure === 'stream-conversion') arg.result.stdout = { toString() { throw Error('sensitive-conversion-error'); } };
    assert.doesNotThrow(() => h.emit(arg));
    const outputs = failure.startsWith('writer') ? writes : h.events;
    if (failure !== 'writer-always') {
      assert.equal(outputs.length, 1); assert.equal(outputs[0].outputReason, 'DIAGNOSTIC_UNAVAILABLE');
      assert.equal(outputs[0].stdoutTail + outputs[0].stderrTail, '');
      assert(!JSON.stringify(outputs).includes('sensitive-'));
    } else assert.equal(outputs.length, 0);
  });
}

function closureHarness(status, { fixtureFailure = true, writerFailure = false, derivedFailure = false } = {}) {
  const timeline = [], results = [], updates = [], credentials = { password: 'closure-password-synthetic' };
  const arg = input(); arg.result.status = status; arg.result.stdout = credentials.password; arg.result.sensitiveValues = ['current-extra-synthetic'];
  if (derivedFailure) arg.suiteFixture.sensitiveArtifactValues = () => { throw Error('sensitive-derivation-error'); };
  const h = harness({
    ...arg, credentials, results, setupError: '', started: Date.now(), preflight: { apiBase: 'http://synthetic', sharedStateMutationScripts: [] },
    secretDir: '/synthetic/private', childFixtureLedger: { reference: {}, writer: {} }, requestFenceControlToken: 'control-synthetic-token',
    childProcessGuardToken: 'guard-synthetic-token', suiteDockerOwnership: {}, parentFixtureLedger: null,
    activeChild: { childProcessLedger: [], child: { pid: 4242 }, dockerLeaseClosureVerified: true, invocationEvidence: {}, stopProcessLedgerMonitor: async () => timeline.push('monitor') },
    processOwnershipComplete: true, dockerLeaseClosureComplete: true, auxiliaryFixturesClosed: true,
    childProcessGroupClosed: false, secretChannelComplete: true, secretChannelErrors: [],
    assertSuiteExecutionIntegrity: () => timeline.push('integrity'),
    closeCompletedChildGroup: async () => { timeline.push('process'); return ''; },
    captureChildInvocationEvidence: () => {}, processGroupIsAlive: () => false,
    suiteLock: { update: async value => updates.push(value) },
    closeChildDockerLeaseWatchdog: () => timeline.push('docker'), closeChildDetachedSpawnLedger: () => true,
    closeAndRecoverRegressionFixtureLedger: async () => { timeline.push('fixture'); if (fixtureFailure) throw Error('synthetic fixture closure failed'); },
    sealRegressionFixtureLedger: () => timeline.push('sealed'), removeRegressionFixtureLedger: () => {},
    scavengeRegressionDockerClosedReceipts: async () => {}, removeRegressionDetachedSpawnLedger: () => {},
    clearTerminationTimers: () => {}, assertSharedAdminSessionInvariant: async () => timeline.push('shared-state'),
    activeChildFixtureLedger: {}, activeChildDetachedSpawnLedger: {}
  });
  h.context.console.error = line => { timeline.push('diagnostic'); if (writerFailure) throw Error('sink-closed'); h.events.push(JSON.parse(line)); };
  return { ...h, timeline, results, updates, run: () => vm.runInContext(`(async()=>{${childClosure}\n})()`, h.context) };
}

for (const status of [0, 1]) {
  test(`real parent closure fragment retains child status ${status} before auxiliary failure without result acceptance`, async () => {
    const h = closureHarness(status); await assert.rejects(h.run(), /synthetic fixture closure failed/);
    assert.equal(h.events.length, 1); assert.equal(h.events[0].childStatus, status); assert.equal(h.events[0].acceptance, 'pending-closure');
    assert(h.timeline.indexOf('integrity') < h.timeline.indexOf('diagnostic'));
    assert(h.timeline.indexOf('diagnostic') < h.timeline.indexOf('monitor'));
    assert.equal(h.results.length, 0); assert.equal(h.context.auxiliaryFixturesClosed, false);
    assert(!h.updates.some(x => x.latestPublication || x.state === 'release-ready'));
    assert(h.context.childReportedSecrets.has('current-extra-synthetic'));
    assert(h.events[0].stdoutTail.includes('[REDACTED_RUN_SECRET]'));
  });
}

test('real closure fragment reaches cleanup even when diagnostic writer or secret derivation fails', async () => {
  for (const option of [{ writerFailure: true }, { derivedFailure: true }]) {
    const h = closureHarness(1, option); await assert.rejects(h.run(), /synthetic fixture closure failed/);
    assert(h.timeline.includes('fixture')); assert.equal(h.results.length, 0);
  }
});

test('real closure fragment adds the formal result only after all existing cleanup and shared checks', async () => {
  const h = closureHarness(0, { fixtureFailure: false }); await h.run();
  assert.equal(h.events.length, 1); assert.equal(h.events[0].acceptance, 'pending-closure');
  assert.equal(h.results.length, 1); assert.equal(h.results[0].ok, true);
  assert(h.timeline.indexOf('diagnostic') < h.timeline.indexOf('fixture'));
  assert(h.timeline.indexOf('fixture') < h.timeline.indexOf('shared-state'));
  assert(!h.updates.some(x => x.latestPublication || x.state === 'release-ready'));
});

test('only one observation is wired into the normal child path and outer failure copy is phase neutral', () => {
  assert.equal(source.match(/    emitChildResultDiagnostic\(\{/g)?.length, 1);
  assert(source.includes('Regression suite execution or cleanup failed:'));
  assert(!source.includes('Regression suite setup failed before script execution:'));
  assert(source.indexOf('results.push(entry)', runEnd) > source.indexOf('await assertSharedAdminSessionInvariant', runEnd));
});
