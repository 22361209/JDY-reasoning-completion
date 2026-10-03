#!/usr/bin/env node
import assert from 'node:assert/strict';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import path from 'node:path';
import vm from 'node:vm';

// Only source is loaded. No import of A135, auth, the child guard, or a live driver.
const source = await readFile(new URL('./a135-public-security-boundary-regression.mjs', import.meta.url), 'utf8');
const archived = await readFile(new URL('../docs/验收报告/assets/A210-R7-checkpoint/stage2/source/a135-public-security-boundary-regression.mjs.txt', import.meta.url), 'utf8');
const authSource = await readFile(new URL('./helpers/regression-auth.mjs', import.meta.url), 'utf8');
const output = new URL('../verification/a210-r12/isolation-order-contract.json', import.meta.url);
const digest = value => createHash('sha256').update(value).digest('hex');
const plain = value => JSON.parse(JSON.stringify(value));
const cases = [];
const limits = [
  'Actual A135 orchestration, response assertions, lifecycle, health polling and capped-request functions execute in VM; all external I/O uses an explicit in-memory model.',
  'The model does not prove PostgreSQL transactions, Redis atomicity, live HTTP, JVM startup, operating-system process exit or the cause of the R7 failures.',
  'Failure cleanup means every applicable cleanup is attempted and failures remain FAIL; injected cleanup failures are not described as restored resources.',
  'Baseline rejection happens before owned resources exist. Signal cancellation and uncatchable SIGKILL cleanup are not claimed.',
  'Uniform responses total 167. Only the existing proved capped global request may make a second transport attempt; no accepted business write is retried.'
];
const report = { ok: false, count: 0, cases, sourceSha256: digest(source),
  archivedSourceSha256: digest(archived), authSourceSha256: digest(authSource), limits };

function extract(text, name) {
  // A destructured multiline parameter ends in `}) {`; only a whole `}` line
  // terminates these top-level declarations.
  const matches = [...text.matchAll(new RegExp(`^(?:export )?(?:async )?function ${name}\\([\\s\\S]*?^\\}$`, 'gm'))];
  assert.equal(matches.length, 1, `actual function must be unique: ${name}`);
  const declaration = matches[0][0].replace(/^export /, '');
  // Compile each extracted declaration independently; do not invoke it here.
  new vm.Script(declaration, { filename: `actual-${name}.vm` });
  return declaration;
}
function uniqueIndex(text, marker) {
  const index = text.indexOf(marker);
  assert(index >= 0 && text.indexOf(marker, index + marker.length) === -1, `unique marker: ${marker.trim()}`);
  return index;
}
async function check(name, action) {
  await action();
  cases.push(name);
}
function deferred() {
  let resolve;
  const promise = new Promise(yes => { resolve = yes; });
  return { promise, resolve };
}

const functionNames = [
  'assert', 'sorted', 'assertExactKeys', 'canonicalJson', 'sha256', 'redisRateKeys',
  'assertTtl', 'assertRedisKeysContainNoPlaintext', 'assertUniformPasswordResetResponse',
  'registerRedisPrefixContracts', 'validateRedisKeys', 'redisCommand', 'redisKeys',
  'redisInteger', 'redisSnapshot', 'clearRedisPrefix', 'postPasswordReset',
  'proveCappedRequest', 'postAlreadyRateLimitedPasswordReset',
  'errorText', 'safeTransportDiagnostic', 'transportFailure',
  'tailFile', 'waitForBackend', 'spawnIsolatedBackend', 'startIsolatedBackend',
  'waitForProfileGuardFailure', 'expectProfileGuardStartupFailure',
  'processGroupIsAlive', 'waitForProcessGroupExit', 'stopIsolatedBackend',
  'startDisconnectingTcpServer', 'waitForLogLines', 'runPasswordResetIsolation'
];
const constants = source.slice(uniqueIndex(source, 'const expectedPasswordResetResponse = '),
  uniqueIndex(source, 'const publicLoginScreenshot = '));
const fixed = new vm.Script(constants + '\n({expectedPasswordResetResponse,passwordResetProfileGuardMessage,passwordResetRedisUnavailableWarning})')
  .runInNewContext({ Object });
const selectedSource = constants + '\n' + functionNames.map(name => extract(source, name)).join('\n') + '\n'
  + extract(authSource, 'postPublicPasswordResetRequest');
const compiled = new vm.Script(selectedSource + '\n({' + functionNames.join(',') + '})', { filename: 'actual-a135-r12-contract.vm' });
const token = '012345abcdef';
const userPrefix = `a135pr${token}`;
const sourceUsernamePrefix = `a135src${token}`;
const globalUsernamePrefix = `a135global${token}`;
const suffixes = ['source', 'main', 'bad', 'guard-default', 'guard-production', 'guard-local-production'];
const prefixes = suffixes.map(suffix => `jdy:a135:{${token}-${suffix}}`);
const labels = ['profile-guard-default', 'profile-guard-production', 'profile-guard-local-production', 'source', 'bad-redis', 'main'];

function fixture(options = {}) {
  const events = [], processes = [], rows = new Map(), buckets = new Map(), snapshots = [], requests = [],
    cleanupPrefixes = [], registered = [], spawnConfigs = [], healthCalls = [], businessDeadlines = [], proofReads = [];
  const fakeProcess = new EventEmitter();
  fakeProcess.env = { JDY_PASSWORD_RESET_UNRELATED: 'must-be-cleared', SPRING_PROFILES_ACTIVE: 'must-be-cleared',
    SPRING_PROFILES_DEFAULT: 'must-be-cleared', SPRING_PROFILES_INCLUDE: 'must-be-cleared', SPRING_APPLICATION_JSON: 'must-be-cleared' };
  let context, methods, now = 0, nextPort = 31000, users = 0, requestLogs = 0, maximumActive = 0,
    uniformCalls = 0, knownCalls = 0, cleanupEntered = false, databaseCleanupAttempts = 0,
    injected = false, injectionEvent = -1, dummyServer = null, dummyCloseAttempts = 0;
  const reached = deferred(), released = deferred();
  let holdUsed = false;
  const event = (kind, detail = {}) => { events.push({ kind, atMs: now, ...detail }); };
  function fail(point) {
    if (options.fail === point && !injected) {
      injected = true; injectionEvent = events.length; event('injected-failure', { point });
      throw new Error(`model failure: ${point}`);
    }
  }
  async function hold(point) {
    if (options.hold === point && !holdUsed) {
      holdUsed = true; event('held', { point }); reached.resolve(); await released.promise; event('released', { point });
    }
  }
  const active = () => processes.filter(processInfo => processInfo.alive).length;
  const processLabel = name => name.slice(0, -(token.length + 1));
  function endProcess(processInfo, exitCode = 0) {
    if (!processInfo.alive) return;
    processInfo.alive = false; processInfo.child.exitCode = exitCode;
    event('process-exited', { label: processInfo.label });
  }
  function bucket(prefix) {
    if (!buckets.has(prefix)) buckets.set(prefix, new Map());
    return buckets.get(prefix);
  }
  function state() {
    return { users, roles: users, grants: users, requests: rows.size,
      pending: [...rows.values()].filter(row => row.status === 'PENDING').length,
      done: [...rows.values()].filter(row => row.status === 'DONE').length, requestLogs, outbox: 0 };
  }
  function fingerprint() {
    if (!cleanupEntered) fail('baseline:fingerprint');
    if (cleanupEntered) fail('cleanup:fingerprint');
    return { requests: JSON.stringify([...rows.entries()]), requestLogs: String(requestLogs), resetOutbox: '0' };
  }
  function rawRedis(command, keyOrPattern) {
    const prefix = prefixes.find(value => keyOrPattern.startsWith(value));
    assert(prefix, 'model Redis I/O must stay in one of the six registered prefixes');
    const values = bucket(prefix);
    if (command === '--scan') return [...values.keys()].sort().join('\n');
    assert(['GET', 'PTTL'].includes(command), 'model read command is bounded');
    assert(context.redisPrefixContracts.get(prefix)?.has(keyOrPattern), 'model read key must be registered');
    if (command === 'GET') return String(values.get(keyOrPattern) ?? '');
    return String(prefix === prefixes[0] && keyOrPattern.endsWith(':global') ? 59999
      : keyOrPattern.includes(':account:') ? 899999 : 599999);
  }
  async function nativeFetch(url, request) {
    assert.equal(request.method, 'POST');
    assert.equal(new URL(url).pathname, '/api/system/password-reset-requests');
    assert.equal(request.signal.ms, 5000, 'actual auth helper must keep the 5s business deadline');
    businessDeadlines.push(request.signal.ms);
    const processInfo = processes.find(item => String(item.port) === new URL(url).port);
    assert(processInfo?.alive, 'business request needs its active modeled backend');
    const { username, contactNote } = JSON.parse(request.body);
    let phase;
    if (processInfo.label === 'source') phase = `source:${Number(username.slice(-3))}`;
    else if (processInfo.label === 'bad-redis') phase = 'bad:1';
    else if (username.startsWith(globalUsernamePrefix)) phase = `global:${Number(username.slice(-3))}`;
    else phase = `known:${++knownCalls}`;
    const requestRecord = { phase, username, contactNote, forwardedFor: request.headers.get('x-forwarded-for') ?? '',
      backend: processInfo.label, proofReadCount: proofReads.length };
    requests.push(requestRecord); event('post', { phase });
    fail(`post:${phase}`);
    if (phase === 'global:101' && (options.cappedTransportFailures ?? 0) > 0
      && requests.filter(item => item.phase === phase).length <= options.cappedTransportFailures) {
      throw Object.assign(new Error('model capped transport reset'), { code: 'ECONNRESET' });
    }
    if (processInfo.label === 'bad-redis') {
      assert(dummyServer?.listening, 'bad Redis requires its live modeled disconnecting server');
      const socket = new EventEmitter(); socket.destroy = () => socket.emit('close');
      dummyServer.connection(socket);
    } else {
      const prefix = processInfo.env.JDY_PASSWORD_RESET_REDIS_KEY_PREFIX;
      const values = bucket(prefix);
      const keys = methods.redisRateKeys(prefix, '127.0.0.1', username);
      const capped = (values.get(keys.global) ?? 0) >= 100
        || (processInfo.label === 'source' && (values.get(keys.source) ?? 0) >= 10)
        || (values.get(keys.account) ?? 0) >= 1;
      if (!capped) {
        for (const key of [keys.global, keys.source, keys.account]) values.set(key, (values.get(key) ?? 0) + 1);
        if (username.startsWith(userPrefix) && users === 52 && !rows.has(username) && state().pending < 50) {
          rows.set(username, { username, contact_note: contactNote, status: 'PENDING', version: 0 });
          requestLogs += 1; event('model-write', { phase });
        }
      }
    }
    const malformed = options.fail === `response:${phase}`;
    if (malformed && !injected) { injected = true; injectionEvent = events.length; event('injected-failure', { point: options.fail }); }
    return { status: malformed ? 503 : 200, headers: new Headers(), text: async () => {
      fail(`receipt:${phase}`);
      return JSON.stringify(fixed.expectedPasswordResetResponse);
    } };
  }
  const fakeNet = { createServer(connection) {
    fail('dummy:create');
    const server = new EventEmitter();
    server.connection = connection; server.listening = false;
    server.listen = (_port, host, callback) => {
      assert.equal(host, '127.0.0.1'); server.listening = true; event('dummy-started'); callback();
    };
    server.address = () => ({ port: 32000 });
    server.close = callback => {
      dummyCloseAttempts += 1; event('dummy-close');
      void (async () => {
        await hold('dummy:close');
        try { fail('dummy:close'); server.listening = false; event('dummy-closed'); callback(); }
        catch (error) { callback(error); }
      })();
    };
    dummyServer = server; return server;
  } };
  class ClockDate extends Date { static now() { return now; } }
  context = vm.createContext({
    Buffer, Map, Set, WeakMap, Error, AggregateError, Object, JSON, Number, String, Array,
    createHash, path, Headers, URL, Date: ClockDate, process: fakeProcess, net: fakeNet,
    rootDir: '/contract', passwordResetIsolationDir: '/contract/isolation', batch: 'contract-only',
    randomBytes: count => { assert.equal(count, 6); return Buffer.from(token, 'hex'); },
    result: { intentionalSideEffects: {} }, redisPrefixContracts: new Map(), transportDiagnostics: [],
    transportFailureDiagnostics: new WeakMap(), passwordResetCheckpoint: 'not-started',
    performance: { now: () => now }, AbortSignal: { timeout: ms => ({ ms }) },
    canonicalOrigin: url => new URL(url).origin, nativeFetch,
    reserveHttpPort: async () => nextPort++,
    open: async () => ({ fd: 9, close: async () => { event('log-descriptor-closed'); } }),
    readFile: async logPath => {
      const label = processLabel(path.basename(logPath).replace('-contract-only.log', ''));
      if (label.startsWith('profile-guard-')) return fixed.passwordResetProfileGuardMessage;
      if (label === 'bad-redis') {
        if (options.fail === 'bad:warning') {
          if (!injected) { injected = true; injectionEvent = events.length; event('injected-failure', { point: options.fail }); }
          return 'model log without the required warning';
        }
        return ` WARN ${fixed.passwordResetRedisUnavailableWarning}`;
      }
      return 'model backend log';
    },
    spawn: (command, args, spawnOptions) => {
      assert.equal(command, './mvnw'); assert.deepEqual(plain(args), ['spring-boot:run']);
      assert.equal(spawnOptions.detached, false); assert.deepEqual(plain(spawnOptions.stdio), ['ignore', 9, 9]);
      const prefix = spawnOptions.env.JDY_PASSWORD_RESET_REDIS_KEY_PREFIX;
      const suffix = suffixes[prefixes.indexOf(prefix)];
      const label = suffix.startsWith('guard-') ? `profile-${suffix}` : suffix === 'bad' ? 'bad-redis' : suffix;
      assert(label, 'spawn prefix is one of the six registered prefixes');
      fail(`spawn:${label}`);
      assert.equal(active(), 0, 'next backend must never start while an earlier backend remains active');
      if (label === 'main') assert.equal(dummyServer?.listening, false, 'main must wait for dummy close');
      const child = new EventEmitter(); child.pid = 10000 + processes.length; child.exitCode = null; child.signalCode = null;
      const processInfo = { label, child, env: plain(spawnOptions.env), port: Number(spawnOptions.env.JDY_SERVER_PORT), alive: true };
      processes.push(processInfo); spawnConfigs.push({ label, env: processInfo.env });
      maximumActive = Math.max(maximumActive, active()); event('spawn', { label });
      if (label.startsWith('profile-guard-')) {
        const invalid = options.fail === `profile:${label.slice('profile-guard-'.length)}`;
        if (invalid) { injected = true; injectionEvent = events.length; event('injected-failure', { point: options.fail }); }
        endProcess(processInfo, invalid ? 0 : 1);
      }
      return child;
    },
    registerRegressionProcessTree: processInfo => {
      const model = processes.find(item => item.child === processInfo.child);
      assert(model); registered.push(model.label); event('registered', { label: model.label });
      fail(`register:${model.label}`);
    },
    regressionProcessTreeIsAlive: processInfo => processes.find(item => item.child === processInfo.child)?.alive ?? false,
    signalRegressionProcessTree: (processInfo, signal) => {
      const model = processes.find(item => item.child === processInfo.child);
      assert(model); event('signal', { label: model.label, signal });
      if (signal === 'SIGTERM') {
        fail(`stop:${model.label}`);
        model.pendingStop = options.forceKill !== model.label;
      } else { assert.equal(signal, 'SIGKILL'); endProcess(model); }
    },
    sleep: async ms => {
      for (const model of processes.filter(item => item.alive && item.pendingStop)) {
        await hold(`stop:${model.label}`); endProcess(model);
      }
      now += ms;
    },
    fetch: async (url, optionsForFetch) => {
      assert.equal(new URL(url).pathname, '/api/system/health');
      assert.equal(optionsForFetch.signal.ms, 1000, 'actual health request keeps 1s deadline');
      const model = processes.find(item => String(item.port) === new URL(url).port);
      assert(model && registered.includes(model.label), 'health may only run after process registration');
      healthCalls.push({ label: model.label, deadline: optionsForFetch.signal.ms });
      if (options.fail === `health:${model.label}`) {
        if (!injected) { injected = true; injectionEvent = events.length; event('injected-failure', { point: options.fail }); }
        return { ok: false };
      }
      return { ok: true };
    },
    passwordResetFingerprint: fingerprint,
    sqlScalar: statement => {
      if (statement.includes("WHERE status = 'PENDING'")) return options.baselinePending ? 1 : 0;
      assert(cleanupEntered && statement.includes('sys_password_reset_request'), 'only final fixture residue read is modeled');
      return rows.size;
    },
    sqlLikeAny: (_column, values) => { assert.deepEqual(plain(values), [userPrefix, sourceUsernamePrefix, globalUsernamePrefix]); return 'model-owned-prefixes'; },
    fixtureState: prefix => { assert.equal(prefix, userPrefix); return state(); },
    fixtureRequestRow: username => rows.has(username) ? plain(rows.get(username)) : null,
    createPasswordResetUsers: (prefix, count) => {
      event('fixture-create'); assert.equal(prefix, userPrefix); assert.equal(count, 52); assert.equal(users, 0);
      fail('fixture:create'); users = count; fail('fixture:receipt'); return state();
    },
    markFixtureRequestDone: username => {
      fail('known:mark-done'); const row = rows.get(username); assert.equal(row?.status, 'PENDING'); row.status = 'DONE'; row.version += 1;
    },
    cleanupPasswordResetFixtures: values => {
      cleanupEntered = true; databaseCleanupAttempts += 1; event('database-cleanup');
      assert.deepEqual(plain(values), [userPrefix, sourceUsernamePrefix, globalUsernamePrefix]);
      fail('cleanup:database'); users = 0; rows.clear(); requestLogs = 0;
    },
    execFileSync: (command, args) => {
      assert.equal(command, 'docker'); assert.deepEqual(plain(args.slice(0, 6)), ['exec', 'jdy-erp-redis', 'redis-cli', '-n', '0', '--raw']);
      if (args[6] === '--scan') return rawRedis('--scan', args[8]) + '\n';
      assert.equal(args[6], 'DEL');
      for (const key of args.slice(7)) {
        const prefix = prefixes.find(value => key.startsWith(value));
        assert(context.redisPrefixContracts.get(prefix)?.has(key)); bucket(prefix).delete(key);
      }
      return String(args.length - 7) + '\n';
    },
    redisReadCommand: async (prefix, command, key = null) => {
      assert(context.redisPrefixContracts.has(prefix)); proofReads.push({ prefix, command, key });
      return rawRedis(command, key ?? `${prefix}:*`);
    }
  });
  methods = compiled.runInContext(context);
  // Wrappers observe the actual functions; they do not replace their assertions or implementation.
  const actualStop = methods.stopIsolatedBackend;
  context.stopIsolatedBackend = async processInfo => {
    const label = processInfo ? processLabel(processInfo.name) : null;
    event('stop-enter', { label });
    await actualStop(processInfo); event('stop-returned', { label });
  };
  const actualClear = methods.clearRedisPrefix;
  context.clearRedisPrefix = prefix => {
    event('prefix-clear', { prefix, cleanup: cleanupEntered });
    if (cleanupEntered) { cleanupPrefixes.push(prefix); fail(`cleanup:redis:${suffixes[prefixes.indexOf(prefix)]}`); }
    else if (prefix === prefixes[0] && context.passwordResetCheckpoint === 'source-assertions') fail('clear:source');
    return actualClear(prefix);
  };
  const actualSnapshot = methods.redisSnapshot;
  context.redisSnapshot = async (prefix, maximum) => {
    const checkpoint = context.passwordResetCheckpoint;
    snapshots.push({ prefix, maximum, checkpoint }); fail(`snapshot:${checkpoint}`);
    return actualSnapshot(prefix, maximum);
  };
  const actualUniform = methods.assertUniformPasswordResetResponse;
  context.assertUniformPasswordResetResponse = (response, label) => {
    uniformCalls += 1; return actualUniform(response, label);
  };
  return { context, methods, events, processes, snapshots, requests, cleanupPrefixes, registered, spawnConfigs,
    healthCalls, businessDeadlines, proofReads, reached: reached.promise, release: released.resolve,
    run: () => methods.runPasswordResetIsolation(), state, active, get maximumActive() { return maximumActive; },
    get uniformCalls() { return uniformCalls; }, get injected() { return injected; }, get injectionEvent() { return injectionEvent; },
    get databaseCleanupAttempts() { return databaseCleanupAttempts; }, get dummyCloseAttempts() { return dummyCloseAttempts; },
    get dummyListening() { return dummyServer?.listening ?? false; }, get listeners() { return fakeProcess.eventNames(); } };
}

function assertNoOrdinaryRetry(harness) {
  const seen = new Map();
  for (const request of harness.requests) {
    const key = JSON.stringify([request.backend, request.username, request.contactNote, request.forwardedFor]);
    seen.set(key, (seen.get(key) ?? 0) + 1);
    assert(seen.get(key) <= (request.phase === 'global:101' ? 2 : 1), `ordinary business request repeated: ${request.phase}`);
  }
}
function assertCleanupAttempts(harness) {
  assert.equal(harness.databaseCleanupAttempts, 1, 'outer cleanup must attempt database cleanup exactly once');
  assert.deepEqual(harness.cleanupPrefixes, prefixes, 'all six cleanup prefixes must be attempted in order');
  for (const label of harness.registered) {
    assert(harness.events.some(event => event.kind === 'stop-enter' && event.label === label), `registered process cleanup attempted: ${label}`);
  }
  assert.equal(harness.listeners.length, 0, 'all modeled lifecycle listeners must be removed');
  assertNoOrdinaryRetry(harness);
}
function assertRestored(harness) {
  assertCleanupAttempts(harness);
  assert.equal(harness.active(), 0);
  assert.equal(harness.dummyListening, false);
  assert(Object.values(harness.state()).every(value => value === 0));
  assert.equal(harness.context.result.passwordReset.cleanup.fingerprintRestored, true);
}
function eventIndex(harness, kind, filter = () => true) {
  const index = harness.events.findIndex(event => event.kind === kind && filter(event));
  assert(index >= 0, `expected observed event: ${kind}`); return index;
}

try {
  await check('sealed R7 source differs only by relocation of the complete badRedis block', async () => {
    assert.equal(digest(archived), '99b910ced7736fb5e6c0f51e5eb694a8a42e0ac4e05791cee9a8cb7e0fe8ed32');
    const startMarker = '    passwordResetCheckpoint = "bad-redis";\n';
    const oldStart = uniqueIndex(archived, startMarker);
    const oldEnd = uniqueIndex(archived, '    passwordResetCheckpoint = "known-accounts";\n');
    const block = archived.slice(oldStart, oldEnd);
    const newStart = uniqueIndex(source, startMarker);
    assert.equal(source.slice(newStart, newStart + block.length), block, 'moved block must be byte-identical');
    assert.equal(source.slice(0, newStart) + source.slice(newStart + block.length), archived.slice(0, oldStart) + archived.slice(oldEnd),
      'all code outside the moved block must be byte-identical');
    assert(newStart > uniqueIndex(source, '    isolation.cleanup.redisKeysDeleted.source = clearRedisPrefix(sourcePrefix);'));
    assert(newStart + block.length === uniqueIndex(source, '    const mainBackend = await startIsolatedBackend({'));
    report.movedBlock = { bytes: Buffer.byteLength(block), sha256: digest(block) };
    report.actualFunctionDigests = Object.fromEntries(functionNames.map(name => [name, digest(extract(source, name))]));
  });
  await check('actual complete success validates 167 responses, unchanged snapshots and final state, with at most one active backend', async () => {
    const h = fixture(); const result = await h.run();
    assert.equal(result.ok, true); assert.equal(h.maximumActive, 1);
    assert.deepEqual(h.processes.map(item => item.label), labels);
    assert.equal(h.requests.length, 167); assert.equal(h.uniformCalls, 167); assert.equal(result.responseContract.responsesCompared, 167);
    assert.deepEqual(h.snapshots.map(item => item.maximum), [12, 12, 102, 102, 53]);
    assert.deepEqual(plain(result.knownAccounts.finalState), { users: 52, roles: 52, grants: 52, requests: 51, pending: 50, done: 1, requestLogs: 51, outbox: 0 });
    assert.equal(h.requests.filter(item => item.phase.startsWith('source:')).length, 11);
    assert.equal(h.requests.filter(item => item.phase.startsWith('bad:')).length, 1);
    assert.equal(h.requests.filter(item => item.phase.startsWith('global:')).length, 101);
    assert.equal(h.requests.filter(item => item.phase.startsWith('known:')).length, 54);
    assert.deepEqual(h.requests.filter(item => item.phase.startsWith('source:')).map(item => item.forwardedFor),
      [...Array.from({ length: 10 }, (_, i) => `198.51.100.${i + 1}`), '203.0.113.11']);
    assert.deepEqual(plain(result.profileGuard.probes).map(item => [item.profiles, item.exitCode, item.healthReached, item.guardMessageFound]),
      [['<default>', 1, false, true], ['production', 1, false, true], ['local,production', 1, false, true]]);
    assert.equal(h.context.redisPrefixContracts.size, 6); assertRestored(h);
    const sourceClosed = eventIndex(h, 'stop-returned', event => event.label === 'source');
    const sourceClear = h.events.findIndex((event, index) => index > sourceClosed && event.kind === 'prefix-clear' && event.prefix === prefixes[0]);
    assert(sourceClosed < sourceClear && sourceClear < eventIndex(h, 'fixture-create'));
    assert(eventIndex(h, 'fixture-create') < eventIndex(h, 'spawn', event => event.label === 'bad-redis'));
    assert(eventIndex(h, 'stop-returned', event => event.label === 'bad-redis') < eventIndex(h, 'dummy-closed'));
    assert(eventIndex(h, 'dummy-closed') < eventIndex(h, 'spawn', event => event.label === 'main'));
    report.success = { responsesCompared: h.uniformCalls, requestGroups: [11, 1, 101, 54], snapshots: h.snapshots.map(item => item.maximum),
      maximumActiveBackends: h.maximumActive, backendOrder: h.processes.map(item => item.label), cleanupPrefixes: 6 };
  });
  await check('actual spawn and HTTP helpers retain profiles, limits, Redis overrides, 1s health and 5s business deadlines', async () => {
    const h = fixture(); await h.run();
    for (const { label, env } of h.spawnConfigs) {
      assert.equal(env.JDY_PASSWORD_RESET_UNRELATED, undefined);
      assert.equal(env.SPRING_PROFILES_DEFAULT, undefined); assert.equal(env.SPRING_PROFILES_INCLUDE, undefined);
      assert.equal(env.JDY_PASSWORD_RESET_REDIS_CONNECT_TIMEOUT, '200ms'); assert.equal(env.JDY_PASSWORD_RESET_REDIS_READ_TIMEOUT, '200ms');
      assert.equal(env.JDY_PASSWORD_RESET_CLEANUP_FIXED_DELAY_MS, '3600000'); assert.equal(env.JDY_PASSWORD_RESET_CLEANUP_INITIAL_DELAY_MS, '3600000');
      if (label === 'source') {
        for (const key of ['GLOBAL_WINDOW', 'GLOBAL_MAX_ATTEMPTS', 'SOURCE_WINDOW', 'SOURCE_MAX_ATTEMPTS', 'ACCOUNT_COOLDOWN', 'ACCOUNT_MAX_ATTEMPTS', 'MAX_PENDING'])
          assert.equal(env[`JDY_PASSWORD_RESET_${key}`], undefined, `source default preserved: ${key}`);
      } else {
        for (const [key, value] of Object.entries({ GLOBAL_WINDOW: '10m', GLOBAL_MAX_ATTEMPTS: '100', SOURCE_WINDOW: '10m', SOURCE_MAX_ATTEMPTS: '1000',
          ACCOUNT_COOLDOWN: '15m', ACCOUNT_MAX_ATTEMPTS: '1', MAX_PENDING: '50', PENDING_EXPIRY: '72h', HISTORY_RETENTION: '90d', CLEANUP_BATCH_SIZE: '500' }))
          assert.equal(env[`JDY_PASSWORD_RESET_${key}`], value, `explicit limit preserved: ${label}/${key}`);
      }
      const expectedProfile = label === 'profile-guard-production' ? 'production' : label === 'profile-guard-local-production' ? 'local,production'
        : ['main', 'bad-redis'].includes(label) ? 'local' : undefined;
      assert.equal(env.SPRING_PROFILES_ACTIVE, expectedProfile);
      assert.equal(env.JDY_REDIS_PORT, '6379');
      if (label === 'bad-redis') assert.deepEqual(JSON.parse(env.SPRING_APPLICATION_JSON), { jdy: { security: { 'password-reset': { 'redis-host': '127.0.0.1', 'redis-port': 32000 } } } });
      else assert.equal(env.SPRING_APPLICATION_JSON, undefined);
    }
    assert.equal(h.businessDeadlines.length, 167); assert(h.businessDeadlines.every(ms => ms === 5000));
    assert.equal(h.healthCalls.length, 3); assert(h.healthCalls.every(item => item.deadline === 1000)); assertRestored(h);
  });
  for (const point of ['stop:source', 'stop:bad-redis', 'dummy:close']) {
    await check(`actual await boundary blocks later backend until ${point} completes`, async () => {
      const h = fixture({ hold: point }); let settled = false;
      const completion = h.run().then(value => { settled = true; return value; }, error => { settled = true; throw error; });
      // A model-only timeout prevents a broken extraction from hanging this offline contract.
      let timer;
      try {
        await Promise.race([h.reached, completion.then(() => { throw new Error(`boundary not reached: ${point}`); }),
          new Promise((_resolve, reject) => { timer = setTimeout(() => reject(new Error(`model boundary timeout: ${point}`)), 3000); })]);
        assert.equal(settled, false);
        assert.equal(h.processes.some(item => item.label === 'main'), false);
        if (point === 'stop:source') assert.equal(h.processes.some(item => item.label === 'bad-redis'), false);
        if (point === 'dummy:close') assert.equal(h.active(), 0);
        else assert.equal(h.active(), 1);
      } finally { clearTimeout(timer); h.release(); }
      assert.equal((await completion).ok, true); assertRestored(h);
    });
  }
  for (const fault of ['baseline:fingerprint', 'baseline:pending']) {
    await check(`${fault} rejects before any owned resource is created`, async () => {
      const h = fixture(fault === 'baseline:pending' ? { baselinePending: true } : { fail: fault });
      await assert.rejects(h.run()); assert.equal(h.processes.length, 0); assert.equal(h.requests.length, 0);
      assert.equal(h.databaseCleanupAttempts, 0); assert.equal(h.events.some(event => event.kind === 'fixture-create' || event.kind === 'dummy-started' || event.kind === 'prefix-clear'), false);
      assert.equal(h.listeners.length, 0); assert(Object.values(h.state()).every(value => value === 0));
    });
  }
  const failures = [
    'profile:default', 'profile:production', 'profile:local-production',
    'spawn:source', 'register:source', 'health:source', 'post:source:1', 'post:source:11',
    'snapshot:source-before-snapshot', 'snapshot:source-after-snapshot', 'stop:source', 'clear:source',
    'fixture:create', 'fixture:receipt', 'dummy:create', 'spawn:bad-redis', 'register:bad-redis', 'health:bad-redis',
    'post:bad:1', 'response:bad:1', 'bad:warning', 'stop:bad-redis', 'dummy:close',
    'spawn:main', 'register:main', 'health:main', 'post:global:1', 'post:global:100',
    'snapshot:global-before-snapshot', 'response:global:101', 'snapshot:global-after-snapshot',
    'post:known:1', 'post:known:2', 'known:mark-done', 'post:known:3', 'post:known:53', 'post:known:54',
    'snapshot:known-final-snapshot'
  ];
  for (const fault of failures) {
    await check(`actual failure path stops later scenarios and attempts complete cleanup: ${fault}`, async () => {
      const h = fixture({ fail: fault }); await assert.rejects(h.run()); assert.equal(h.injected, true, 'selected fault must be reached');
      assert.equal(h.context.result.passwordReset.ok, false); assertCleanupAttempts(h);
      assert.equal(h.events.slice(h.injectionEvent + 1).some(event => event.kind === 'spawn'), false, 'no later backend starts after failure');
      assert.equal(h.events.slice(h.injectionEvent + 1).some(event => event.kind === 'post'), false, 'no later business request follows failure');
      assert.equal(h.maximumActive <= 1, true); assert.equal(h.active(), 0);
      if (fault !== 'dummy:close') assertRestored(h);
      else { assert.equal(h.dummyListening, true); assert(h.context.result.passwordReset.cleanup.errors.length > 0); assert.equal(h.dummyCloseAttempts, 1); }
      if (fault.startsWith('health:')) assert.equal(h.healthCalls.filter(item => item.label === fault.slice(7)).length, 180, 'actual health bound stays 180');
      if (['stop:source', 'stop:bad-redis'].includes(fault)) {
        assert(h.context.result.passwordReset.cleanup.errors.length > 0, 'failed stop remains a cleanup error');
        assert(h.events.some(event => event.kind === 'signal' && event.signal === 'SIGKILL'), 'existing last-resort cleanup is exercised');
      }
    });
  }
  await check('a committed modeled known-user write followed by lost response body is cleaned without resubmission', async () => {
    const h = fixture({ fail: 'receipt:known:1' }); await assert.rejects(h.run());
    assert.equal(h.injected, true); assert.equal(h.requests.filter(item => item.phase.startsWith('known:')).length, 1);
    assert.equal(h.events.filter(event => event.kind === 'model-write').length, 1);
    assert.equal(h.context.result.passwordReset.ok, false); assertRestored(h);
  });
  for (const fault of ['cleanup:database', 'cleanup:redis:source', 'cleanup:fingerprint']) {
    await check(`cleanup failure remains FAIL without skipping other cleanup: ${fault}`, async () => {
      const h = fixture({ fail: fault }); await assert.rejects(h.run()); assert.equal(h.injected, true);
      assert.equal(h.uniformCalls, 167); assertCleanupAttempts(h); assert.equal(h.active(), 0); assert.equal(h.dummyListening, false);
      assert.equal(h.context.result.passwordReset.ok, false); assert(h.context.result.passwordReset.cleanup.errors.length > 0);
      if (fault === 'cleanup:database') assert.equal(h.state().requests, 51, 'failed database cleanup must not be reported as restored');
      else assert(Object.values(h.state()).every(value => value === 0));
    });
  }
  await check('actual stop escalation retains 8s TERM wait, KILL fallback, and complete cleanup', async () => {
    const h = fixture({ forceKill: 'source' }); const result = await h.run();
    assert.equal(result.ok, true); assertRestored(h);
    const signals = h.events.filter(event => event.kind === 'signal' && event.label === 'source');
    assert.deepEqual(signals.map(event => event.signal), ['SIGTERM', 'SIGKILL']);
    assert.equal(signals[1].atMs - signals[0].atMs, 8000);
    assert(plain(result.cleanup.forcedProcessKills).includes(`source-${token}`));
  });
  for (const count of [1, 2]) {
    await check(`existing proved global101 transport path permits at most two sends (${count} resets)`, async () => {
      const h = fixture({ cappedTransportFailures: count });
      if (count === 1) { const result = await h.run(); assert.equal(result.ok, true); assert.equal(h.uniformCalls, 167); assert.equal(h.requests.length, 168); }
      else { await assert.rejects(h.run()); assert.equal(h.requests.some(item => item.phase.startsWith('known:')), false); }
      const sends = h.requests.filter(item => item.phase === 'global:101');
      assert.equal(sends.length, 2); assert.equal(sends[1].proofReadCount - sends[0].proofReadCount, 4);
      assert.deepEqual(h.proofReads.slice(sends[0].proofReadCount, sends[1].proofReadCount).map(item => item.command), ['GET', 'PTTL', 'GET', 'PTTL']);
      assertRestored(h);
      assert.equal(h.context.transportDiagnostics.filter(item => item.stage === 'capped-request').length >= 1, true);
    });
  }
  report.ok = true;
} catch (error) {
  report.failure = { name: error?.name ?? 'Error', message: String(error?.message ?? 'offline contract failed') };
  process.exitCode = 1;
} finally {
  report.count = cases.length;
  await mkdir(new URL('../verification/a210-r12/', import.meta.url), { recursive: true });
  await writeFile(output, JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 2));
}
