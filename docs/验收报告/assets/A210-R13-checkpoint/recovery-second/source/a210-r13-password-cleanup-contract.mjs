#!/usr/bin/env node
// Actual-source VM contract. Reading source text does not import or execute the
// live regression, its credential helper, Playwright, Redis or a SQL driver.
import nativeAssert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const sourceUrl = new URL('./a196-password-security-regression.mjs', import.meta.url);
const source = await readFile(sourceUrl, 'utf8');
const passwordSource = await readFile(new URL('./helpers/password-hash.mjs', import.meta.url), 'utf8');
const migrationPath = 'backend/src/main/java/db/migration/V124__secure_user_passwords.java';
const migrationSource = await readFile(new URL('../' + migrationPath, import.meta.url), 'utf8');
const sourceDirectory = path.dirname(fileURLToPath(sourceUrl));
let activeModel;
// Record model assertions even when an actual source catch intentionally
// converts a native I/O failure to final FAIL. Such assertions cannot count as
// successful fault coverage.
const assertionCall = (method, args) => {
  try { return Reflect.apply(method, nativeAssert, args); }
  catch (error) { if (activeModel) activeModel.modelInvariantError = error.message; throw error; }
};
const assert = new Proxy(nativeAssert, {
  apply(target, _receiver, args) { return assertionCall(target, args); },
  get(target, property) {
    const value = target[property];
    return typeof value === 'function' ? (...args) => assertionCall(value, args) : value;
  }
});
const sha256 = value => createHash('sha256').update(value).digest('hex');
const clone = value => JSON.parse(JSON.stringify(value));
const cases = [], observations = [];
let activeCase = '';

function uniqueIndex(text, marker) {
  const offset = text.indexOf(marker);
  assert(offset >= 0 && text.indexOf(marker, offset + marker.length) === -1, `unique source boundary: ${marker.trim()}`);
  return offset;
}

function extract(text, name) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const matches = [...text.matchAll(new RegExp(`^(?:export )?(?:async )?function ${escaped}\\(`, 'gm'))];
  assert.equal(matches.length, 1, `unique actual declaration: ${name}`);
  const tail = text.slice(matches[0].index).replace(/^export /, '');
  let declaration = tail.split('\n', 1)[0];
  try { new vm.Script(declaration); }
  catch {
    const closing = /^\}$/m.exec(tail);
    assert(closing, `whole-line function boundary: ${name}`);
    declaration = tail.slice(0, closing.index + 1);
  }
  new vm.Script(declaration, { filename: `actual-a196-${name}.vm` });
  return declaration;
}

async function check(name, action) {
  activeCase = name; await action(); cases.push(name);
}

function stable(value) {
  if (Array.isArray(value)) return '[' + value.map(stable).join(',') + ']';
  if (value && typeof value === 'object') return '{' + Object.keys(value).sort()
    .map(key => JSON.stringify(key) + ':' + stable(value[key])).join(',') + '}';
  return JSON.stringify(value);
}

function same(left, right) { return stable(left) === stable(right); }
function unquoteSql(value) { return value.replaceAll("''", "'"); }
function jsonGuards(statement) {
  return [...statement.matchAll(/IS DISTINCT FROM\s+'((?:[^']|'')*)'::jsonb/g)]
    .map(match => JSON.parse(unquoteSql(match[1])));
}
function uuid(index) { return `${index.toString(16).padStart(8, '0')}-0000-4000-8000-${String(index).padStart(12, '0')}`; }
function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function before(events, earlier, later) {
  const left = events.findIndex(event => event.name === earlier), right = events.findIndex(event => event.name === later);
  assert(left >= 0 && right > left, `expected ${earlier} before ${later}`);
}
function recorder(options) {
  const events = [], counts = new Map();
  let injectionHit = false;
  return {
    events,
    get injectionHit() { return injectionHit; },
    event(name, details = {}) {
      const occurrence = (counts.get(name) || 0) + 1;
      counts.set(name, occurrence); events.push({ name, occurrence, ...details });
      if (!injectionHit && options.fail === name && occurrence === (options.occurrence || 1)) {
        injectionHit = true;
        const error = new Error(`modeled ${name} failure: exec docker private-sql-argv`);
        error.stdout = 'private-model-stdout'; error.stderr = 'private-model-stderr';
        error.status = 1; error.code = 'ECONNRESET'; throw error;
      }
    }
  };
}

const limits = [
  'The actual A196 lifecycle, request, ownership and cleanup functions and its top-level catch/finally execute in a VM. External I/O is modeled; no live regression/helper module, browser, SQL, Redis or server is invoked.',
  'The ordinary API-created a196 account remains distinct from the isolated helper admin. Only the admin fence is modeled; ordinary-user caller/session closure is not represented as a server fence.',
  'Emitted SQL, complete snapshot operands, exact deletion predicates and refusal propagation are inspected. The memory model does not prove PostgreSQL transactions, locking, triggers, concurrent writes or actual Redis release.',
  'Any modeled cryptography/benchmark and browser pixels are explicitly synthetic. Real password derivation performance and the two masked screenshots belong to the standard targeted runner.',
  'Inspect cases replace only the unique inspectionIncident trusted configuration declaration with synthetic private-file pins. Actual functions, mode dispatch, SHA-256 calculations and comparisons are unchanged; the original incident constants are independently checked. This does not validate real private incident bytes.',
  'Inspect models prove child-level absence of authentication, browser and Redis operations or SQL mutation. Parent runner bootstrap is outside this model. Database snapshots and activity counts do not prove ordinary request completion, current Redis release or authorization to delete.',
  'Recovery models replace exactly the inspectionIncident and recoveryIncident trusted configuration declarations with two separate synthetic corpora. Both actual incident configurations are independently pinned; all actual functions, dispatch, digest checks and SQL builders remain unchanged. Real private receipts and credentials are not read.',
  'The current real inspection and recovery pins both select the second failed incident. Actual-configuration cases reject the old selector and reject the current selector when fixed private evidence is absent from the virtual filesystem. A separate mismatched synthetic run-id case proves the authority guard. Model success does not verify real private receipts or authorize deletion.',
  'Recovery models exercise the fixed reviewed transition, retained original failure, old-process-exit receipt checks, read-only Redis proofs and one exact SQL cleanup attempt. They do not prove real process death, PostgreSQL commit/rollback or locking, actual Redis state, production quiescence or ordinary-user server fencing. Post-delete Redis validation covers the original saved session proof, not a new username-wide Redis scan.',
  'Normal browser timing cases independently schedule modeled headers, terminal events and response bodies while executing the actual tracker and normal driver. Synthetic close/timeouts do not prove Chromium transport behavior, backend completion or the cause of the original failed normal run; that historical FAIL remains unchanged.',
  'Every named lifecycle fault must be reached and produce an actual failed final result; isolated SQL, header-observer and diagnostic function cases assert the actual controlled error or retained state instead. Unknown state and retained evidence do not count as successful cleanup.'
];

const preservedAssertions = [
  'ADMIN creates a normal account through the public API',
  'API-created identity remains the exact owned user',
  'API stores only the versioned random-salt hash',
  'credential change replaces the stored hash',
  'Unicode and surrounding spaces retain their exact password meaning',
  'real password dialog rejects weak new passwords',
  'own password change advances exactly one session generation',
  'own password change invalidates the previous browser session',
  'the old password cannot log in after a successful change',
  'ADMIN resets the account through the same hashed credential path',
  'ADMIN reset advances exactly one session generation',
  'ADMIN reset invalidates the existing browser session',
  'real browser logs in with the reset password and correct role/account set',
  'password changes preserve exact role and account-set grants',
  'operation logs contain neither passwords nor hashes'
];

function inspectBusinessSource() {
  for (const label of preservedAssertions) assert(source.includes(label), `retained business assertion: ${label}`);
  for (const pattern of [/index\s*<\s*33/, /index\s*>=\s*3/, /values\[14\]/, /values\[28\]/,
    /width:\s*1440,\s*height:\s*900/, /600_000/, /mask:\s*\[page\.locator\('input\[type="password"\]'\)\]/]) {
    assert.match(source, pattern);
  }
  assert(source.includes("saveMaskedScreenshot(page, 'password-change')")
    && source.includes("saveMaskedScreenshot(page, 'password-relogin')")
    && source.includes('`${name}.png`'));
  assert.match(source, /const username\s*=\s*`a196_\$\{token\}`/);
  assert(source.includes('oldPassword') && source.includes('changedPassword') && source.includes('resetPassword'));
}

async function sqlTransportContracts() {
  for (const [label, statement, allowed] of [
    ['ASCII below boundary', 'x'.repeat(120 * 1024 - 1), true],
    ['Chinese UTF8 below boundary', '汉'.repeat(40959) + 'xx', true],
    ['ASCII at boundary', 'x'.repeat(120 * 1024), false],
    ['Chinese UTF8 at boundary', '汉'.repeat(40960), false]
  ]) {
    await check(`actual single-c SQL transport enforces ${label}`, () => {
      const h = fixture({ rawSql: true });
      if (allowed) assert.equal(h.methods.sql(statement), 'modeled-value');
      else assert.throws(() => h.methods.sql(statement));
      assert.equal(h.statements.length, allowed ? 1 : 0);
    });
  }
  await check('actual SQL error projection excludes SQL argv, output and unapproved native fields', () => {
    const h = fixture({ rawSql: true, fail: 'sql:raw' });
    let failure;
    try { h.methods.sql('SELECT private-sql-argv'); } catch (error) { failure = error; }
    assert(failure); assert.equal(h.injectionHit, true);
    const publicText = JSON.stringify(h.methods.safeError(failure));
    for (const value of ['private-sql-argv', 'private-model-stdout', 'private-model-stderr', 'exec docker']) {
      assert(!publicText.includes(value));
    }
  });
}

async function refusalClassifierContracts() {
  const marker = 'A196_R13_EXPECTED_OWNERSHIP_REFUSAL';
  const correct = { status: 1, stderr: `ERROR:  ${marker}\nCONTEXT:  PL/pgSQL function inline_code_block line 9 at RAISE\n` };
  await check('actual SQL wrapper recognizes the explicit primary PostgreSQL ownership refusal only when requested', () => {
    const h = fixture({ rawSql: true, rawFailure: correct });
    let failure; try { h.methods.sql('SELECT modeled_probe', { expectedRefusal: true }); } catch (error) { failure = error; }
    assert(failure); assert.equal(h.rawFailureHit, true);
    assert.equal(failure.code, 'A196_OWNERSHIP_REFUSED');
    assert(!JSON.stringify(h.methods.safeError(failure)).includes('inline_code_block'));
  });
  for (const [name, raw, enabled] of [
    ['classification not requested', correct, false],
    ['wrong exit status', { ...correct, status: 2 }, true],
    ['permission primary error with CONTEXT marker', { status: 1, stderr: `ERROR: permission denied for table sys_user\nCONTEXT: ${marker}\n` }, true],
    ['syntax primary error with LINE echo', { status: 1, stderr: `ERROR: syntax error at or near SELECT\nLINE 1: SELECT '${marker}';\n` }, true],
    ['marker in stdout only', { status: 1, stderr: 'ERROR: permission denied\n', stdout: `ERROR: ${marker}\n` }, true],
    ['marker in native message/argv only', { status: 1, stderr: 'ERROR: syntax error\n', message: `exec docker -c ERROR: ${marker}` }, true],
    ['marker line quoted inside later CONTEXT', { status: 1, stderr: `ERROR: syntax error\nCONTEXT: SQL statement "SELECT 1;\nERROR: ${marker}\n"\n` }, true],
    ['marker suffix is not exact diagnostic', { status: 1, stderr: `ERROR: ${marker}_NOT_THE_EXPECTED_PROBE\n` }, true],
    ['transport error without PG primary diagnostic', { code: 'ECONNRESET', status: 1, stderr: `connection reset; ${marker}` }, true],
    ['forged reserved native code', { code: 'A196_OWNERSHIP_REFUSED', status: 1, stderr: 'ERROR: permission denied\n' }, true],
    ['reserved code with invalid exit status', { code: 'A196_OWNERSHIP_REFUSED', ...correct, status: 2 }, true]
  ]) {
    await check(`actual SQL wrapper does not accept ${name} as ownership rejection`, () => {
      const h = fixture({ rawSql: true, rawFailure: raw });
      let failure; try { h.methods.sql(`SELECT '${marker}'`, { expectedRefusal: enabled }); } catch (error) { failure = error; }
      assert(failure); assert.equal(h.rawFailureHit, true);
      assert.notEqual(failure.code, 'A196_OWNERSHIP_REFUSED');
    });
  }
}

const passwordCompiled = new vm.Script(extract(passwordSource, 'encodePassword') + '\n({encodePassword})',
  { filename: 'actual-password-helper-with-modeled-crypto.vm' });

function modeledPbkdf2(password, salt, iterations, length, digest) {
  assert.equal(iterations, 600_000); assert.equal(length, 32); assert.equal(digest, 'sha256');
  assert.equal(salt.length, 16);
  // Deliberately not PBKDF2: cheap, deterministic memory-model bytes. The real
  // helper function's format/parameters execute, but no timing claim is made.
  return createHash('sha256').update(Buffer.from(password, 'utf8')).update(salt).digest();
}

const functionNames = [...source.matchAll(/^(?:async )?function ([A-Za-z0-9_]+)\(/gm)].map(match => match[1]);
assert.equal(new Set(functionNames).size, functionNames.length, 'unique actual top-level function names');
for (const name of ['initializeFixtures', 'runBusiness', 'cleanup', 'run', 'request', 'sql', 'safeError',
  'identitySnapshotSql', 'validateIdentityOwnership', 'cleanupUserSql', 'performanceProbe']) {
  assert(functionNames.includes(name), `required actual implementation function: ${name}`);
}
const firstFunction = /^(?:async )?function /m.exec(source);
assert(firstFunction, 'actual state/function boundary');
const stateSource = source.slice(uniqueIndex(source, 'const root = '), firstFunction.index)
  .replaceAll('import.meta.dirname', JSON.stringify(sourceDirectory));
const stateNames = ['username', 'displayName', 'oldPassword', 'changedPassword', 'resetPassword', 'token', 'startedAt', 'tables',
  'result', 'admin', 'adminCookie', 'browser', 'context', 'userId', 'cookies', 'hashes', 'secrets',
  'pendingRequests', 'browserRequests', 'creationAttempted', 'creationResponseSettled', 'createOutcomeUncertain',
  'requestOutcomeUncertain', 'clientClosureFailed', 'recoveryFailed', 'cleanupSqlUncertain',
  'creationSnapshot', 'latestSnapshot', 'finalSnapshot', 'metadata', 'catalog', 'dependencies', 'intent',
  'createTransportSettled', 'knownLogs', 'expectedLogs', 'knownScopeTokens', 'expectedVersion',
  'expectedGeneration', 'expectedFailedLogins', 'expectedPassword', 'expectedActive', 'pendingMutations', 'observedSnapshot',
  'browserObservedRequests', 'credentialRequests', 'credentialCursor', 'browserSequence', 'browserDiagnostics', 'normalPrivateFailures'];
const stateGetter = `function contractState() { return {${stateNames.map(name =>
  `${name}:typeof ${name}==='undefined'?undefined:${name}`).join(',')}}; }`;
const compiled = new vm.Script(stateSource + '\n' + functionNames.map(name => extract(source, name)).join('\n')
  + '\n' + stateGetter + '\n({' + [...functionNames, 'contractState'].join(',') + '})',
{ filename: 'actual-a196-r13-contract.vm' });
const incidentDeclarations = [...stateSource.matchAll(/^const inspectionIncident = \{[\s\S]*?^\};$/gm)];
assert.equal(incidentDeclarations.length, 1, 'one precise trusted configuration replacement boundary');
const incidentDeclaration = incidentDeclarations[0][0];
const originalIncident = new vm.Script(incidentDeclaration + '\ninspectionIncident').runInNewContext({});
const expectedIncident = {
  captureDirectory: '/tmp/a210-r13-preserved-53b8a22b34fe4dc4b4ce9ec04dcc9b49',
  runId: '1109736264e249ec8bea51c6cf5a8bbe', token: '922450c2f473d5c2', userId: '2ba52fa4-df6f-4e91-afbb-4baa9aab8595',
  rootDigest: '40d9fcf8664abc451dd9b978a94a66d8b842fb7379834b6238bf8a7901942d92',
  sourceSha256: '75eaa04dae847ce0f719b1b65c4b1db35ed09986a0230978e20673e24934193e',
  files: {
    'runner.json': '5e6fafb1fb32b6639ace2d9a3a8353be48abcced2195475fd4f6a21a9f7517a9',
    'current-child-result.json': '962256e07baa68b0267aa6664142b0652c35e77b03a6ee88783ed216cffd262e',
    'execution-baseline.json': 'd23a94cc792111d50dda23feeebe0000c08f30969c8bd51b8c88b44293e6e0b6',
    'recovery-inventory.json': 'e8c473a39ead6c1a820da961024c4a160a43fee1ef2ad1b96de4752bd1168314'
  },
  recoveryStages: ['intent-before-actor', 'admin-created', 'creation-intent', 'creation-attempt',
    'creation-readback-observed', 'creation-source-confirmed', 'first-login-observed', 'first-login',
    'first-session-proof', 'failure-before-cleanup', 'before-cleanup', 'final-state']
};
assert(same(originalIncident, expectedIncident), 'actual incident configuration must match the independently frozen pins');
const modeledStateSource = stateSource.replace(incidentDeclaration, 'const inspectionIncident = contractIncident;');
assert.equal(modeledStateSource.split('const inspectionIncident = contractIncident;').length, 2);
assert.equal(modeledStateSource.replace('const inspectionIncident = contractIncident;', incidentDeclaration), stateSource);
const inspectionCompiled = new vm.Script(modeledStateSource + '\n' + functionNames.map(name => extract(source, name)).join('\n')
  + '\n' + stateGetter + '\n({' + [...functionNames, 'contractState'].join(',') + '})',
{ filename: 'actual-a196-r13-inspection-with-modeled-trusted-pins.vm' });
const recoveryDeclarations = [...stateSource.matchAll(/^const recoveryIncident = \{[\s\S]*?^\};$/gm)];
assert.equal(recoveryDeclarations.length, 1, 'one precise recovery trusted configuration declaration');
const recoveryDeclaration = recoveryDeclarations[0][0];
const originalRecoveryIncident = new vm.Script(recoveryDeclaration + '\nrecoveryIncident').runInNewContext({});
const expectedRecoveryIncident = {
  runId: '1109736264e249ec8bea51c6cf5a8bbe', inspectionRunId: '18a1f9e84202490d9d67f5614b1abba2', inspectionToken: '6dc46615b3c1f79a',
  inspectionSourceSha256: '4ba7ead647753c65f57252b9ea59d203d3d7185ee8ad038280d086560dabcd17',
  changeLogId: '34e4a379-93af-4fb2-9d05-2f8527c679bc',
  files: {
    inspectionRunner: { path: '/tmp/a210-r13-inspection-preserved-4e9f9a2b953b4d10a348dcaf8a568295/runner.json', sha256: 'df1087d1713337cf4e9e36b4276cbee9e5fe11c02cd8cf22a964a302508aec1e', bytes: 18817 },
    inspectionChild: { path: '/tmp/a210-r13-inspection-preserved-4e9f9a2b953b4d10a348dcaf8a568295/current-child-result.json', sha256: 'f29c7ba1df34873644def6e76192d5bfa59f141fab6ecc9ddeb6870d2489473a', bytes: 5879 },
    inspectionSnapshot: { path: '/tmp/jdy-a210-r13-inspect-6dc46615b3c1f79a/snapshot.json', sha256: 'c39864f148165caf36e02322f36609f3b380cf8af7e744135fbcdbc8641d4843', bytes: 26200 },
    inspectionBinding: { path: '/tmp/a210-r13-inspection-preserved-4e9f9a2b953b4d10a348dcaf8a568295/review-binding.json', sha256: 'f9739a89b85742b506d933f9b4535fc9e28dc72877a8a0ecb8c9ef06986249db', bytes: 3679 },
    quiescence: { path: '/tmp/a210-r13-quiescence-6ec79d6b677445b0ad126aa1f3a03aef/receipt.json', sha256: 'f7f5d7194ab859eb0fe0de15cca42d1469698bd5b17eb71c4801c228d40d9179', bytes: 5415 },
    newApplicationState: { path: '/tmp/a210-r13-quiescence-6ec79d6b677445b0ad126aa1f3a03aef/new-application-state.json', sha256: '66d449a1ef32c5f6eab77ce6f32813a36e477a66fdd269f094a303a9a40a4dc0', bytes: 1066 },
    runtimeState: { path: '/tmp/a210-r13-quiescence-6ec79d6b677445b0ad126aa1f3a03aef/runtime-state.json', sha256: '38e9612503d5141378f4864e18819d5d246ec62621ef80a80704c15ef0ed0d3d', bytes: 21621 }
  }
};
assert(same(originalRecoveryIncident, expectedRecoveryIncident), 'actual recovery constants match independent seven-receipt pins');
const recoveryStateSource = modeledStateSource.replace(recoveryDeclaration, 'const recoveryIncident = contractRecoveryIncident;');
assert.equal(recoveryStateSource.split('const recoveryIncident = contractRecoveryIncident;').length, 2);
assert.equal(recoveryStateSource.replace('const recoveryIncident = contractRecoveryIncident;', recoveryDeclaration)
  .replace('const inspectionIncident = contractIncident;', incidentDeclaration), stateSource,
'recovery substitutes exactly the two trusted configuration declarations and no executable function');
const recoveryCompiled = new vm.Script(recoveryStateSource + '\n' + functionNames.map(name => extract(source, name)).join('\n')
  + '\n' + stateGetter + '\n({' + [...functionNames, 'contractState'].join(',') + '})',
{ filename: 'actual-a196-r13-recovery-with-two-modeled-trusted-pins.vm' });
const dispatchMarker = '\n// A196 mode dispatch';
const driverOffset = source.includes(dispatchMarker) ? uniqueIndex(source, dispatchMarker) : source.lastIndexOf('\ntry {');
assert(driverOffset > firstFunction.index, 'actual top-level try/catch/finally');
const driverSource = source.slice(driverOffset);
assert(driverSource.includes('await run()') && driverSource.includes('finally'));
const driver = new vm.Script(`(async()=>{${driverSource}\n})()`, { filename: 'actual-a196-r13-driver.vm' });

function browserModel(h) {
  const handlers = new Map(), waiters = [];
  const on = (name, action) => { if (!handlers.has(name)) handlers.set(name, []); handlers.get(name).push(action); };
  function emit(name, value) {
    for (const action of handlers.get(name) || []) action(value);
    if (name === 'response') for (const waiter of [...waiters]) {
      if (waiter.predicate(value)) { waiters.splice(waiters.indexOf(waiter), 1); waiter.resolve(value); }
    }
  }
  function locator(label) {
    return {
      contractLabel: label,
      async fill(value) { h.event(`ui:fill:${label}`); h.fields[label] = value; },
      async click() { h.event(`ui:click:${label}`); if (h.onClick) await h.onClick(label); },
      async uncheck() { h.event('ui:remember-uncheck'); },
      filter() { return this; }, first() { return this; },
      async waitFor() {
        h.event(`ui:wait:${label}`);
        if (h.options.uiMessageError && label === 'login-message') {
          h.uiMessageFaultHit = true; throw new Error(h.options.privateDiagnosticSecret || 'modeled UI message timeout');
        }
      },
      async innerText() { return 'modeled UI'; },
      async isVisible() { return true; }
    };
  }
  const page = {
    on,
    getByTestId: label => locator(label),
    getByRole: (role, options) => locator(`${role}:${options.name}`),
    locator,
    async goto() { h.event('browser:goto'); if (h.onGoto) await h.onGoto(); },
    async reload() { h.event('browser:reload'); },
    async waitForResponse(predicate) {
      h.event('ui:arm-response');
      return new Promise((resolve, reject) => waiters.push({ predicate, resolve, reject }));
    },
    async screenshot(options) {
      h.event('browser:screenshot');
      assert.equal(options.fullPage, true);
      assert.equal(options.mask.length, 1);
      assert.equal(options.mask[0].contractLabel, 'input[type="password"]');
      h.screenshots.push({ path: options.path, maskedInputs: true });
      h.files.set(options.path, Buffer.from('modeled masked PNG; no pixels verified'));
    },
    setDefaultTimeout() {}
  };
  const context = {
    on, emit,
    async newPage() { h.event('browser:page'); return page; },
    async cookies() { h.event('browser:cookies'); return h.currentCookie ? [{ name: 'SESSION', value: h.currentCookie.slice('SESSION='.length) }] : []; },
    async close() { h.event('browser:context-close'); }
  };
  const browser = {
    async newContext(options) {
      h.event('browser:context'); assert.deepEqual(clone(options.viewport), { width: 1440, height: 900 }); return context;
    },
    async close() {
      h.event('browser:close');
      if (h.options.releaseBodyOnClose) {
        for (const wire of h.wires.filter(value => value.bodyGate && !value.bodyReleased)) {
          h.closeBodyReleaseHit = true; wire.bodyReleased = true;
          if (h.options.rejectBodyOnClose) wire.bodyGate.reject(new Error(h.options.privateDiagnosticSecret || 'modeled closed response body'));
          else wire.bodyGate.resolve();
        }
        await Promise.resolve(); await Promise.resolve();
      }
    }
  };
  h.browserContext = context; h.page = page;
  h.emitBrowser = emit; h.responseWaiters = waiters;
  return { launch: async () => { h.event('browser:launch'); return browser; } };
}

function modelMetadata() {
  // Java text-block indentation is stripped by the migration compiler. Derive
  // prosrc independently from that frozen migration, not from the validator's
  // own expected constant.
  const guard = /^([ ]+)LANGUAGE plpgsql SET search_path = pg_catalog AS \$guard\$([\s\S]*?)\$guard\$/m.exec(migrationSource);
  assert(guard, 'unique V124 function body source');
  const body = guard[2].replace(new RegExp(`^ {${guard[1].length}}`, 'gm'), '');
  const secureTrigger = { oid: '94000', name: 'trg_sys_user_secure_password',
    definition: 'CREATE TRIGGER trg_sys_user_secure_password BEFORE INSERT OR UPDATE OF password_hash ON public.sys_user FOR EACH ROW EXECUTE FUNCTION public.jdy_require_secure_user_password()',
    type: 23, enabled: 'O', columns: ['password_hash'], args: '', when: null, oldTable: null, newTable: null,
    constraintOid: '0', deferrable: false, initiallyDeferred: false,
    function: { oid: '94001', schema: 'public', name: 'jdy_require_secure_user_password', owner: 'jdy', language: 'plpgsql',
      kind: 'f', returns: 'trigger', securityDefiner: false, leakproof: false, strict: false, returnsSet: false,
      volatility: 'v', parallel: 'u', argumentCount: 0, argumentDefaults: 0, argumentTypes: '', defaultExpression: null,
      variadic: '0', support: '0', config: ['search_path=pg_catalog'], source: body, binary: null, sqlBody: null,
      allArgTypes: null, argModes: null, argNames: null,
      definition: `CREATE OR REPLACE FUNCTION public.jdy_require_secure_user_password() RETURNS trigger LANGUAGE plpgsql SET search_path TO 'pg_catalog' AS $function$${body}$function$` }
  };
  const columns = {
    sys_user: ['id', 'username', 'display_name', 'password_hash', 'enabled', 'created_at', 'created_by', 'updated_at',
      'updated_by', 'version', 'failed_login_count', 'locked_until', 'last_login_at', 'active_session_token',
      'active_session_started_at', 'last_session_replaced_at', 'session_generation', 'default_account_set_id'],
    sys_user_role: ['user_id', 'role_id'],
    sys_user_account_set: ['id', 'user_id', 'account_set_id', 'role_code', 'is_default', 'enabled', 'created_at', 'updated_at', 'version', 'employee_code'],
    sys_session_account_scope: ['session_token', 'user_id', 'account_set_id', 'scope_token', 'version', 'created_at', 'updated_at'],
    sys_operation_log: ['id', 'module_code', 'action_code', 'target_type', 'target_id', 'before_state', 'after_state',
      'success', 'failure_reason', 'operated_by', 'operated_at', 'actor_type', 'actor_username', 'actor_display_name', 'target_no']
  };
  return {
    databaseOid: '91001', schemaOid: '2200',
    tables: Object.entries(columns).map(([name, names], index) => ({ name, oid: String(92000 + index), unsafe: false,
      triggers: name === 'sys_user' ? [clone(secureTrigger)] : [],
      columns: names.map(column => ({ name: column, type: 'text', notNull: false, default: null })) })),
    foreignKeys: [
      { oid: '93001', definition: 'FOREIGN KEY (user_id) REFERENCES sys_user(id)', schema: 'public', table: 'sys_user_role', column: 'user_id', targetColumn: 'id', width: 1, targetWidth: 1, unsafe: false },
      { oid: '93002', definition: 'FOREIGN KEY (created_by) REFERENCES sys_user(id)', schema: 'public', table: 'modeled_business', column: 'created_by', targetColumn: 'id', width: 1, targetWidth: 1, unsafe: false }
    ], logSchemas: ['public', 'tenant_contract']
  };
}

function emptyIdentity(h) {
  return { users: [], roles: [], grants: [], scopes: [], logs: [], references: Object.fromEntries([
    ...new Set([...h.metadata.foreignKeys.filter(row => !(row.schema === 'public'
      && ['sys_user', 'sys_user_role', 'sys_user_account_set', 'sys_session_account_scope', 'sys_operation_log'].includes(row.table)))
      .map(row => `${row.schema}.${row.table}`), ...h.metadata.logSchemas.filter(schema => schema !== 'public').map(schema => `${schema}.sys_operation_log`)])
  ].sort().map(key => [key, []])) };
}

function timestamp(h) {
  h.clock += 1;
  return new Date(Date.parse(h.state().startedAt) + h.clock).toISOString();
}

function addLog(h, action, actor, success = true) {
  const user = h.database.users[0];
  assert(user, 'modeled target user exists before its operation log');
  h.database.logs.push({
    id: uuid(3000 + h.database.logs.length), module_code: 'SYSTEM', action_code: action, target_type: 'sys_user',
    target_id: user.id, target_no: h.state().username, before_state: null, after_state: null, success, failure_reason: null,
    operated_by: actor === 'admin' ? h.actor.userId : actor === 'self' ? user.id : null,
    operated_at: timestamp(h), actor_type: actor === 'anonymous' ? 'ANONYMOUS' : 'USER',
    actor_username: actor === 'admin' ? h.actor.username : actor === 'self' ? h.state().username : null,
    actor_display_name: actor === 'admin' ? 'modeled helper admin' : actor === 'self' ? h.state().displayName : null
  });
}

function createOrdinaryUser(h, body) {
  const state = h.state(), created = timestamp(h);
  assert.equal(body.username, state.username); assert.match(body.username, /^a196_[0-9a-f]{16}$/);
  assert(!body.username.startsWith('r_'));
  assert.equal(body.displayName, state.displayName); assert.equal(body.password, state.oldPassword);
  assert.equal(body.roleCode, 'WAREHOUSE'); assert.equal(body.defaultAccountSetCode, 'BLD-TEST');
  assert.deepEqual(body.accountSetCodes, ['BLD-TEST']);
  assert.equal(h.database.users.length, 0);
  h.database.users = [{ id: uuid(1000), username: state.username, display_name: state.displayName,
    password_hash: h.encode(state.oldPassword), enabled: true, created_at: created, created_by: null,
    updated_at: created, updated_by: null, version: 1, failed_login_count: 0, locked_until: null, last_login_at: null,
    active_session_token: null, active_session_started_at: null, last_session_replaced_at: null,
    session_generation: 0, default_account_set_id: h.dependencies.accountSet.id }];
  h.database.roles = [{ user_id: uuid(1000), role_id: h.dependencies.role.id }];
  h.database.grants = [{ id: uuid(1001), user_id: uuid(1000), account_set_id: h.dependencies.accountSet.id,
    role_code: 'MEMBER', is_default: true, enabled: true, created_at: created, updated_at: created, version: 0, employee_code: null }];
  addLog(h, 'CREATE_USER', 'admin');
}

function loginOrdinary(h, password) {
  const row = h.database.users[0], when = timestamp(h);
  assert(row);
  const success = h.methods.passwordMatches(password, row.password_hash);
  row.version += 1; row.updated_at = when;
  if (!success) {
    row.failed_login_count += 1; addLog(h, 'LOGIN', 'anonymous', false); return { status: 401, text: '{"error":"invalid credentials"}' };
  }
  row.failed_login_count = 0; row.last_login_at = when;
  row.active_session_token = uuid(2000 + h.sessionNumber); row.active_session_started_at = when;
  const cookie = `SESSION=modeled-user-session-${++h.sessionNumber}`;
  h.sessions.set(cookie, { primary: true, related: true, member: true, token: row.active_session_token,
    generation: row.session_generation, cookie });
  h.database.scopes = [{ session_token: row.active_session_token, user_id: row.id, account_set_id: h.dependencies.accountSet.id,
    scope_token: uuid(2100 + h.sessionNumber), version: 0, created_at: when, updated_at: when }];
  h.currentCookie = cookie; addLog(h, 'LOGIN', 'self');
  return { status: 200, text: '{"authenticated":true}' };
}

function changeCredential(h, kind, password) {
  const row = h.database.users[0]; assert(row);
  row.password_hash = h.encode(password); row.version += 1; row.session_generation += 1;
  row.updated_at = timestamp(h); row.active_session_token = null; row.active_session_started_at = null;
  if (kind === 'reset') row.failed_login_count = 0;
  h.database.scopes = [];
  addLog(h, kind === 'reset' ? 'RESET_PASSWORD' : 'CHANGE_OWN_PASSWORD', kind === 'reset' ? 'admin' : 'self');
  return { status: 200, text: '{"ok":true}' };
}

function fixture(options = {}) {
  const record = recorder(options);
  const h = { options, caseName: activeCase, event: record.event, events: record.events,
    get injectionHit() { return record.injectionHit; },
    metadata: modelMetadata(), dependencies: {
      role: { id: uuid(900), code: 'WAREHOUSE', name: '仓库员', enabled: true, version: 0 },
      accountSet: { id: uuid(901), code: 'BLD-TEST', schema_name: 'public', enabled: true, version: 0 }
    },
    clock: 0, cryptoCounter: 0, performanceTick: 0, encodingCalls: 0, sessionNumber: 0,
    sessions: new Map(), fields: {}, files: new Map(), screenshots: [], recovery: [], statements: [],
    createCalls: 0, deleteCalls: 0, probeCalls: 0, lockedReads: 0, activeLogouts: 0, maxLogouts: 0,
    mutationHit: false, modelRefusalHit: false, report: null, wires: [], timers: []
  };
  if (options.metadata) { options.metadata(h.metadata); h.mutationHit = true; }
  const random = length => Buffer.alloc(length, (++h.cryptoCounter) % 255 || 1);
  const passwordContext = vm.createContext({ Buffer, Error, pbkdf2Sync: modeledPbkdf2, randomBytes: random });
  const actualPassword = passwordCompiled.runInContext(passwordContext);
  h.encode = password => {
    h.encodingCalls += 1; const encoded = actualPassword.encodePassword(password);
    if (password === 'A196!wrong-ownership-only') h.wrongHash = encoded;
    return encoded;
  };
  const fakeProcess = { env: {}, argv: ['node', 'a196-password-security-regression.mjs', ...(options.afterCreate ? ['--test-fault-after-create'] : [])],
    version: 'modeled-contract-runtime', exitCode: 0 };
  function adminFactory(_base, configuration) {
    h.event('admin:create'); assert.equal(configuration.label, 'a196_password');
    const actor = { userId: uuid(999), username: 'r_a196_contract_admin', requestFenceGeneration: 1,
      secrets: ['modeled-admin-password'], opened: false, cleanupCalls: 0,
      sensitiveArtifactValues() { return [...actor.secrets]; },
      async login() { h.event('admin:login'); actor.secrets.push('SESSION=modeled-admin-cookie'); return 'SESSION=modeled-admin-cookie'; },
      async openRequestFence() { h.event('admin:open'); actor.opened = true; return { state: 'OPEN', activeCount: 0 }; },
      async logout() {
        h.activeLogouts += 1; h.maxLogouts = Math.max(h.maxLogouts, h.activeLogouts);
        try { h.event('admin:logout'); await Promise.resolve(); } finally { h.activeLogouts -= 1; }
      },
      async closeAndDrainRequestFence() {
        h.event('admin:drain'); return { state: options.fenceState || (actor.opened ? 'CLOSED' : 'UNMANAGED'), activeCount: options.fenceActive || 0 };
      },
      async cleanup() { actor.cleanupCalls += 1; h.event('admin:cleanup'); assert.equal(actor.cleanupCalls, 1); return { closed: options.adminClosed !== false }; }
    };
    h.actor = actor; return actor;
  }
  async function uiRequest(endpoint, method, body, operation) {
    const request = { url: () => `${options.browserOrigin || 'http://127.0.0.1:5173'}${endpoint}`,
      method: () => method, postDataJSON: () => body };
    h.emitBrowser('request', request);
    const responseData = operation();
    if (options.browserEventFault === 'failed') { h.browserFaultHit = true; h.emitBrowser('requestfailed', request); return; }
    if (options.browserEventFault === 'missing-response') { h.browserFaultHit = true; h.emitBrowser('requestfinished', request); return; }
    const wire = { request, endpoint, method, responseData, bodyRead: false, bodyCompleted: false,
      bodyGate: options.holdBrowserBody === endpoint ? deferred() : null, bodyReleased: false };
    h.wires.push(wire);
    const response = { request: () => request, url: request.url, status: () => options.browserApi500 ? 503 : responseData.status,
      async text() {
        h.event('browser:body'); wire.bodyRead = true;
        if (wire.bodyGate) await wire.bodyGate.promise;
        if (options.browserBodyFailure) throw new Error(options.privateDiagnosticSecret || 'modeled browser body loss');
        wire.bodyCompleted = true; return responseData.text;
      } };
    wire.response = response;
    h.emitBrowser('response', response); h.emitBrowser('requestfinished', request); wire.terminalSent = true;
    await Promise.resolve(); await Promise.resolve();
    return wire;
  }
  h.uiRequest = uiRequest;
  h.onClick = async label => {
    if (label !== 'password-submit') return;
    if (h.fields['password-new'] === 'weak') { h.weakRejected = true; return; }
    assert.equal(h.fields['password-current'], h.state().oldPassword);
    assert.equal(h.fields['password-new'], h.state().changedPassword);
    assert.equal(h.fields['password-confirm'], h.state().changedPassword);
    await uiRequest('/api/system/password', 'PUT', { currentPassword: h.fields['password-current'], newPassword: h.fields['password-new'] },
      () => changeCredential(h, 'change', h.fields['password-new']));
    // The real shell logs out after a successful change. The credential change
    // has already cleared the active token, so this request adds no version/log.
    await uiRequest('/api/system/logout', 'POST', null, () => {
      h.event('ui:post-change-logout');
      const session = h.sessions.get(h.currentCookie); assert(session);
      session.primary = false; session.related = false; session.member = false; h.currentCookie = '';
      return { status: 200, text: '{"ok":true}' };
    });
    if (options.afterAutomaticLogout) await options.afterAutomaticLogout(h);
    h.passwordChanged = true;
  };
  const context = vm.createContext({ Error, AggregateError, Date, URL, Buffer, Object, Array, String, Number, Boolean,
    JSON, Map, Set, Promise, path, createHash, randomBytes: random, pbkdf2Sync: modeledPbkdf2,
    timingSafeEqual: (left, right) => Buffer.compare(left, right) === 0,
    encodePassword: h.encode, performance: { now: () => ++h.performanceTick },
    AbortSignal: { timeout: milliseconds => ({ milliseconds }) }, process: fakeProcess,
    setTimeout: (action, milliseconds) => {
      assert(Number.isSafeInteger(milliseconds) && milliseconds > 0 && milliseconds <= 30000,
        'each shared-deadline wait remains within the original thirty-second bound');
      const handle = { cancelled: false, action, milliseconds };
      h.timers.push(handle);
      const heldBodies = h.wires.filter(wire => wire.bodyGate && !wire.bodyReleased);
      const bodyTimeout = options.timeoutWhileBodyHeld && h.state().browserDiagnostics.phase === 'body-drain' && heldBodies.length > 0;
      if (bodyTimeout) {
        assert([...h.state().browserRequests.values()].every(row => row.terminalSeen), 'body timeout requires completed network terminals');
        for (const wire of heldBodies) {
          const row = h.state().browserRequests.get(wire.request);
          assert(row && row.terminalSeen && row.bodyState === 'reading', 'held body must be tracked after its terminal');
        }
      }
      if (options.forceTimeout || bodyTimeout)
        queueMicrotask(() => { if (!handle.cancelled) { h.timeoutHit = true; if (bodyTimeout) h.bodyTimeoutHit = true; action(); } });
      return handle;
    },
    clearTimeout: handle => { if (handle) handle.cancelled = true; },
    console: { log: output => { h.event('console:result'); h.report = JSON.parse(output); } },
    mkdir: async (filename, configuration) => {
      h.event(filename.startsWith('/tmp/jdy-a210-r13-') ? 'mkdir:private' : 'mkdir:artifacts'); assert.equal(configuration.mode, 0o700);
    },
    writeFile: async (filename, content, configuration) => {
      assert.equal(configuration.mode, 0o600);
      if (filename.startsWith('/tmp/jdy-a210-r13-')) {
        assert.equal(configuration.flag, 'wx'); const data = JSON.parse(content);
        h.event(`persist:${data.stage}`); h.recovery.push({ filename, data });
      } else { h.event(filename.endsWith('/result.json') ? 'write:unique-result' : 'write:fixed-result'); JSON.parse(content); }
      h.files.set(filename, Buffer.from(content));
    },
    readFile: async filename => { h.event('read:screenshot'); assert(h.files.has(filename)); return h.files.get(filename); },
    execFileSync: (program, argv, configuration) => {
      assert.equal(program, 'docker'); assert.equal(argv.filter(value => value === '-c').length, 1);
      assert.equal(argv.at(-2), '-c'); assert.equal(configuration.input, undefined);
      assert.deepEqual(clone(configuration.stdio), ['ignore', 'pipe', 'pipe']);
      assert.equal(configuration.encoding, 'utf8');
      const statement = argv.at(-1); assert(Buffer.byteLength(statement, 'utf8') < 120 * 1024); h.statements.push(statement);
      if (options.rawSql) {
        h.event('sql:raw');
        if (options.rawFailure) { h.rawFailureHit = true; throw Object.assign(new Error(options.rawFailure.message || 'modeled subprocess failure'), options.rawFailure); }
        return ' modeled-value \n';
      }
      try { return executeSql(h, statement); }
      catch (error) { if (error?.code === 'ERR_ASSERTION' || String(error?.message).startsWith('unexpected SQL')) h.modelInvariantError = error.message; throw error; }
    },
    fetch: async (url, configuration) => {
      const endpoint = new URL(url).pathname, body = configuration.body ? JSON.parse(configuration.body) : null;
      let kind, response;
      if (endpoint === '/api/system/managed-users' && configuration.method === 'POST') {
        kind = 'create'; h.createCalls += 1; h.event('api:create-before');
        assert(h.recovery.some(item => item.data.stage === 'creation-intent'));
        createOrdinaryUser(h, body);
        if (options.afterCreateCommit) { options.afterCreateCommit(h); h.mutationHit = true; }
        h.event('api:create-committed'); response = { status: 200, text: JSON.stringify({ id: h.database.users[0].id, username: h.state().username }) };
      } else if (endpoint === '/api/system/login') {
        kind = 'login'; h.event('api:login'); assert.equal(body.username, h.state().username); response = loginOrdinary(h, body.password);
      } else if (endpoint === `/api/system/managed-users/${h.state().username}/password`) {
        kind = 'reset'; h.event('api:reset'); assert.equal(configuration.headers.Cookie, 'SESSION=modeled-admin-cookie');
        assert.equal(body.password, h.state().resetPassword); response = changeCredential(h, 'reset', body.password);
      } else if (endpoint === '/api/system/managed-users' && configuration.method === 'GET') {
        kind = 'old-session'; h.event('api:old-session');
        const session = h.sessions.get(configuration.headers.Cookie); assert(session);
        assert.notEqual(session.generation, h.database.users[0].session_generation);
        response = { status: 401, text: '{"error":"session invalid"}' };
      } else throw new Error('unexpected API outside the explicit A196 model');
      return { status: options.api500 === kind ? 500 : response.status,
        async text() {
          h.event(`api:${kind}-body`);
          if (options.bodyDeferred === kind) await h.bodyDeferred.promise;
          return options.responseLeak === kind ? h.state().oldPassword : response.text;
        }
      };
    },
    chromium: browserModel(h), createIsolatedAdminSessionFixture: adminFactory,
    loginAs: async (_page, name, password, role) => {
      h.event('ui:login'); assert.equal(name, h.state().username); assert.equal(role, '仓库员');
      await uiRequest('/api/system/login', 'POST', { username: name, password, accountSetCode: 'BLD-TEST' }, () => loginOrdinary(h, password));
    },
    openPasswordChange: async () => h.event('ui:open-password'),
    captureRedisSessionForCookie: (cookie, name) => {
      h.event('redis:capture'); assert.equal(name, h.state().username);
      const session = h.sessions.get(cookie); assert(session);
      if (options.redisCaptureAbsent) throw Object.assign(new Error('modeled absent primary'), { code: 'REGRESSION_REDIS_SESSION_NOT_FOUND' });
      return { cookieName: 'SESSION', keys: [`primary:${cookie}`, `related:${cookie}`], members: [{ key: 'expiration-bucket', member: `member:${cookie}` }] };
    },
    verifyRedisSessionReleased: snapshot => {
      h.event('redis:verify');
      const remainingKeys = snapshot.keys.filter(key => {
        const split = key.indexOf(':'); const session = h.sessions.get(key.slice(split + 1));
        return key.startsWith('primary:') ? session?.primary : session?.related;
      });
      const remainingMembers = snapshot.members.filter(row => h.sessions.get(row.member.slice('member:'.length))?.member);
      return { remainingKeys, remainingMembers, total: remainingKeys.length + remainingMembers.length };
    },
    logoutApiSession: async (_api, cookie) => {
      h.activeLogouts += 1; h.maxLogouts = Math.max(h.maxLogouts, h.activeLogouts);
      try {
        h.event('ordinary:logout'); const session = h.sessions.get(cookie); assert(session);
        session.primary = false; session.related = Boolean(options.redisResidue); session.member = Boolean(options.redisResidue);
        const row = h.database.users[0];
        if (row?.active_session_token === session.token) {
          row.active_session_token = null; row.active_session_started_at = null; row.version += 1; row.updated_at = timestamp(h);
          h.database.scopes = [];
        }
        await Promise.resolve(); h.event('ordinary:logout-completed');
      } finally { h.activeLogouts -= 1; }
    },
    captureUserSessionInvariant: name => {
      h.event('redis:invariant'); assert.equal(name, h.state().username); assert.equal(h.database.users.length, 1);
      const sessions = [...h.sessions.values()];
      return { database: { scopeCount: h.database.scopes.length, activeSessionTokenDigest: h.database.users[0].active_session_token ? 'modeled-digest' : null },
        redis: { primarySessions: sessions.filter(row => row.primary), relatedKeys: sessions.filter(row => row.related), expirationMembers: sessions.filter(row => row.member) } };
    }
  });
  h.context = context; h.process = fakeProcess; h.methods = compiled.runInContext(context);
  h.state = () => h.methods.contractState(); h.database = emptyIdentity(h);
  if (options.bodyDeferred) h.bodyDeferred = deferred();
  observations.push(h); activeModel = h; return h;
}

function executeSql(h, statement) {
  const state = h.state();
  const guards = jsonGuards(statement);
  const assertTransaction = () => {
    assert(statement.startsWith('BEGIN;') && /COMMIT;\s*$/.test(statement));
    assert(statement.includes(h.methods.lockTablesSql()));
    assert(statement.includes("SET LOCAL lock_timeout='5s'") && statement.includes("SET LOCAL statement_timeout='30s'"));
    assert(guards.some(value => same(value, state.metadata)), 'actual SQL carries the full frozen catalog');
  };
  const refuse = (message = 'modeled CAS refusal') => {
    h.modelRefusalHit = true;
    throw Object.assign(new Error(message), { status: 3, stderr: `ERROR: ${message}\n` });
  };
  if (statement.includes('DO $a196_read$')) {
    h.lockedReads += 1; h.event('sql:locked-read', { read: h.lockedReads }); assertTransaction();
    if (h.options.beforeRead) h.options.beforeRead(h, h.lockedReads);
    if (!same(h.metadata, state.metadata)) refuse('modeled catalog drift');
    return JSON.stringify(h.database);
  }
  if (statement.includes('DO $a196_cleanup$')) {
    assertTransaction();
    const userGuard = guards.find(value => value.username !== undefined);
    const snapshotGuard = guards.find(value => value.users !== undefined);
    assert(userGuard && snapshotGuard, 'actual cleanup carries whole user and all relation/fact rows');
    assert(same(userGuard, snapshotGuard.users[0]));
    const probe = userGuard.password_hash === h.wrongHash;
    if (probe) {
      h.probeCalls += 1; h.event('sql:probe');
      assert.equal(h.database.users.length, 1);
      assert(same({ ...userGuard, password_hash: h.database.users[0].password_hash }, h.database.users[0]),
        'the actual negative probe differs only by its password hash');
      if (h.options.probeMutation) { h.options.probeMutation(h); h.mutationHit = true; }
      const stderr = h.options.probeStderr || 'ERROR:  A196_R13_EXPECTED_OWNERSHIP_REFUSAL\nCONTEXT: PL/pgSQL function inline_code_block at RAISE\n';
      h.probeRefusalHit = true;
      throw Object.assign(new Error('modeled exact PostgreSQL ownership rejection'), { status: 3, stderr });
    }
    h.deleteCalls += 1; h.event('sql:delete-before');
    if (h.options.beforeDelete) { h.options.beforeDelete(h); h.mutationHit = true; }
    if (!same(h.database.users[0], userGuard)) refuse('A196_R13_EXPECTED_OWNERSHIP_REFUSAL');
    if (!same(h.metadata, state.metadata) || !same(h.database, snapshotGuard)) refuse('modeled complete catalog or identity set drift');
    const idsFor = (table, column) => {
      const match = new RegExp(`DELETE FROM public\\.${table} WHERE ${column} IN \\(([^)]+)\\);`).exec(statement);
      assert(match, `exact ${table}.${column} deletion predicate`);
      return [...match[1].matchAll(/'([0-9a-f-]+)'::uuid/g)].map(item => item[1]);
    };
    assert.deepEqual(idsFor('sys_operation_log', 'id').sort(), snapshotGuard.logs.map(row => row.id).sort());
    assert.deepEqual(idsFor('sys_session_account_scope', 'session_token').sort(), snapshotGuard.scopes.map(row => row.session_token).sort());
    assert.deepEqual(idsFor('sys_user_account_set', 'id').sort(), snapshotGuard.grants.map(row => row.id).sort());
    const roleDeletes = [...statement.matchAll(/DELETE FROM public\.sys_user_role WHERE user_id='([0-9a-f-]+)'::uuid AND role_id='([0-9a-f-]+)'::uuid;/g)];
    assert.deepEqual(roleDeletes.map(row => [row[1], row[2]]).sort(), snapshotGuard.roles.map(row => [row.user_id, row.role_id]).sort());
    assert(statement.includes(`DELETE FROM public.sys_user WHERE id='${userGuard.id}'::uuid;`));
    assert.equal((statement.match(/DELETE FROM/g) || []).length, 4 + snapshotGuard.roles.length);
    assert.equal((statement.match(/GET DIAGNOSTICS deleted_count=ROW_COUNT/g) || []).length, 4 + snapshotGuard.roles.length);
    for (const count of [snapshotGuard.logs.length, snapshotGuard.scopes.length, snapshotGuard.grants.length, 1]) {
      assert(statement.includes(`IF deleted_count<>${count} THEN`));
    }
    const previous = clone(h.database); h.database = emptyIdentity(h);
    if (h.options.afterDelete) { h.options.afterDelete(h, previous); h.mutationHit = true; }
    h.event('sql:delete-committed'); return '';
  }
  if (statement.startsWith('/* A196 metadata */')) { h.event('sql:metadata'); return JSON.stringify(h.metadata); }
  if (statement.startsWith('/* A196 dependencies */')) { h.event('sql:dependencies'); return JSON.stringify(h.dependencies); }
  throw new Error('unexpected SQL outside the explicit A196 memory model');
}

async function runTop(h) {
  let timer;
  try {
    await Promise.race([driver.runInContext(h.context), new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`VM contract stalled: ${h.caseName}`)), 3000);
    })]);
  } finally { clearTimeout(timer); }
  assert.equal(h.modelInvariantError, undefined, `I/O model assertion must not be hidden by source catch: ${h.modelInvariantError}`);
  assert(h.report, 'actual final report must be published'); return h.report;
}
function failed(h) {
  assert.equal(h.report.ok, false); assert.equal(h.process.exitCode, 1);
  assert(h.report.failure || h.report.outputFailure || h.report.cleanupFailure || h.report.cleanupFailures?.length);
}
function retained(h) {
  failed(h); assert.equal(h.deleteCalls, 0); assert.notEqual(h.report.cleanupEvidence.identityRemoved, true);
  assert.equal(h.report.recoveryRequired, true);
}

function inspectionFilesystem(h) {
  let inode = 40000;
  h.fileNodes = new Map(); h.fileWrites = []; h.openHandles = 0;
  const node = (filename, contents, directory = false) => {
    const value = { filename, bytes: directory ? Buffer.alloc(0) : Buffer.from(contents), directory,
      uid: 501, mode: (directory ? 0o040000 : 0o100000) | (directory ? 0o700 : 0o600),
      nlink: 1, dev: 1, ino: ++inode, mtimeMs: 1234567890000, symlink: false };
    h.fileNodes.set(filename, value); return value;
  };
  const stat = value => ({ uid: value.uid, mode: value.mode, nlink: value.nlink, dev: value.dev,
    ino: value.ino, size: value.bytes.length, mtimeMs: value.mtimeMs,
    isFile: () => !value.directory && !value.symlink,
    isDirectory: () => value.directory && !value.symlink, isSymbolicLink: () => value.symlink });
  const lookup = filename => {
    const value = h.fileNodes.get(String(filename));
    if (!value) throw Object.assign(new Error('modeled inspect input absent'), { code: 'ENOENT' });
    return value;
  };
  const file = (filename, value) => node(filename, typeof value === 'string' || Buffer.isBuffer(value)
    ? value : JSON.stringify(value, null, 2) + '\n');
  const fs = {
    async lstat(filename) { h.event('inspect:lstat', { path: String(filename) }); return stat(lookup(filename)); },
    async realpath(filename) { h.event('inspect:realpath', { path: String(filename) }); lookup(filename); return String(filename); },
    async open(filename, flags) {
      h.event('inspect:open', { path: String(filename) });
      assert.equal(flags, 0x100, 'read-only + modeled O_NOFOLLOW flags');
      const value = lookup(filename); assert(!value.directory && !value.symlink);
      h.openHandles += 1; let closed = false, stats = 0;
      return {
        async stat() {
          h.event('inspect:fstat', { path: String(filename) }); stats += 1;
          if (h.options.fstatDrift && !h.fstatDriftHit && String(filename).endsWith(h.options.fstatDrift) && stats === 2) {
            value.ino += 1; h.fstatDriftHit = true;
          }
          return stat(value);
        },
        async readFile(encoding) {
          h.event('inspect:read', { path: String(filename) });
          return encoding === 'utf8' || encoding?.encoding === 'utf8' ? value.bytes.toString('utf8') : Buffer.from(value.bytes);
        },
        async close() { assert.equal(closed, false); closed = true; h.openHandles -= 1; h.event('inspect:file-close'); }
      };
    },
    async readFile(filename, encoding) {
      h.event('inspect:readFile', { path: String(filename) }); const value = lookup(filename);
      return encoding === 'utf8' ? value.bytes.toString('utf8') : Buffer.from(value.bytes);
    },
    async mkdir(filename, configuration) {
      h.event('inspect:mkdir', { path: String(filename) }); assert.equal(configuration.mode, 0o700);
      assert(String(filename).startsWith('/tmp/jdy-a210-r13-inspect-')
        || String(filename).startsWith(path.resolve(sourceDirectory, '../verification/a196-inspection') + '/')
        || (h.recoveryMode && (String(filename).startsWith('/tmp/jdy-a210-r13-recover-')
          || String(filename).startsWith(path.resolve(sourceDirectory, '../verification/a196-recovery') + '/'))),
      'inspect may only create its diagnostic output directories');
      if (h.fileNodes.has(String(filename)) && !configuration.recursive) throw Object.assign(new Error('modeled output exists'), { code: 'EEXIST' });
      node(String(filename), '', true);
    },
    async writeFile(filename, bytes, configuration) {
      h.event('inspect:write', { path: String(filename) }); assert.equal(configuration.mode, 0o600);
      if (h.recoveryMode) {
        const stage = /^\d{4}-(intent|before-delete|final-state)\.json$/.exec(path.basename(String(filename)));
        if (stage) h.event(`recovery:write:${stage[1]}`);
        else h.event('recovery:write:public');
      }
      assert(String(filename).startsWith('/tmp/jdy-a210-r13-inspect-')
        || String(filename).startsWith(path.resolve(sourceDirectory, '../verification/a196-inspection') + '/')
        || String(filename) === path.resolve(sourceDirectory, '../verification/a196-password-inspection.json')
        || (h.recoveryMode && (String(filename).startsWith('/tmp/jdy-a210-r13-recover-')
          || String(filename).startsWith(path.resolve(sourceDirectory, '../verification/a196-recovery') + '/')
          || String(filename) === path.resolve(sourceDirectory, '../verification/a196-password-recovery.json'))),
      'inspect may not overwrite input or normal-result artifacts');
      if (configuration.flag === 'wx') assert.equal(h.fileNodes.has(String(filename)), false);
      file(String(filename), bytes); h.fileWrites.push({ path: String(filename), bytes: Buffer.from(bytes), configuration: clone(configuration) });
    }
  };
  h.addFile = file; h.addDirectory = filename => node(filename, '', true); h.fs = fs;
  return fs;
}

function populateInspectionCapture(h, historicalModel) {
  const stages = [...expectedIncident.recoveryStages];
  const first = clone(historicalModel.recovery.find(row => row.data.stage === 'first-session-proof').data);
  const epoch = Date.parse(first.startedAt);
  const stamp = offset => new Date(epoch + offset).toISOString();
  const finalEvidence = { ...clone(historicalModel.report.cleanupEvidence), identityRemoved: false,
    requestOutcomeUncertain: true, creationAttempted: true, creationResponseSettled: true,
    createTransportSettled: true, createOutcomeUncertain: false, clientClosureFailed: false,
    cleanupSqlUncertain: false, recoveryFailed: false, ordinaryUsesServerFence: false };
  h.captureDirectory = '/tmp/a210-r13-preserved-' + 'ab'.repeat(16);
  h.sourceRunId = 'cd'.repeat(16);
  h.addDirectory(h.captureDirectory); h.addDirectory(h.captureDirectory + '/recovery');
  h.recoveryRecords = stages.map((stage, index) => {
    const data = clone(index >= 9 ? first : historicalModel.recovery.find(row => row.data.stage === stage).data);
    data.stage = stage; data.capturedAt = stamp(index * 100 + 100);
    if (index >= 9) {
      data.requestOutcomeUncertain = true; data.cleanupEvidence = clone(finalEvidence);
      data.sessions.forEach(session => { session.released = true; });
    }
    const filename = `${String(index).padStart(4, '0')}-${stage}.json`;
    const original = `/tmp/jdy-a210-r13-${first.token}/${filename}`;
    const privateCopy = `${h.captureDirectory}/recovery/${filename}`;
    const value = h.addFile(privateCopy, data);
    return { data, entry: { source: original, privateCopy, sha256: sha256(value.bytes), bytes: value.bytes.length,
      stage, capturedAt: data.capturedAt } };
  });
  const final = h.recoveryRecords.at(-1);
  h.oldToken = first.token; h.oldUsername = first.username; h.firstHistory = first;
  h.historicalChild = { ...clone(historicalModel.report), ok: false, cleanup: false, businessComplete: false,
    diagnosticPadding: 'synthetic-safe-long-child-'.repeat(220),
    generatedAt: stamp(2000), assertions: historicalModel.report.assertions.slice(0, 7),
    failure: { kind: 'Error', message: 'Modeled prior normal run retained an unknown request' },
    cleanupEvidence: finalEvidence, recoveryRequired: true,
    recovery: { privateDirectory: `/tmp/jdy-a210-r13-${first.token}`, path: final.entry.source, sha256: final.entry.sha256 },
    artifacts: { 'password-change': clone(historicalModel.report.artifacts['password-change']) },
    screenshots: [historicalModel.report.artifacts['password-change'].path] };
  h.historicalChild.cleanupFailures = [{ phase: 'ordinary exact identity cleanup', kind: 'Error', message: 'Unknown caller retained' }];
  const entry = { path: 'scripts/a196-password-security-regression.mjs', size: 50000,
    sha256: expectedIncident.sourceSha256 };
  const baseline = { head: '12'.repeat(20), rosterSha256: '34'.repeat(32), entries: [entry], totalBytes: entry.size };
  baseline.rootDigest = sha256(JSON.stringify({ head: baseline.head, rosterSha256: baseline.rosterSha256, entries: baseline.entries }));
  h.historicalBaseline = { runId: h.sourceRunId, baseline };
  h.historicalRunner = { runId: h.sourceRunId, ok: false, total: 1, expectedTotal: 1,
    startedAt: stamp(-2000), finishedAt: stamp(6000),
    results: [{ script: entry.path, ok: false, status: 1, startedAt: stamp(-1000), finishedAt: stamp(5000),
      stdoutTail: (JSON.stringify(h.historicalChild, null, 2) + '\n').slice(-4000) }],
    preflight: { ok: true, workspaceRoot: path.resolve(sourceDirectory, '..'), apiBase: 'http://127.0.0.1:8080',
      frontendBase: 'http://127.0.0.1:5173', tenant: { code: 'BLD-TEST', schemaName: 'public' } },
    postflight: { ok: true }, auxiliaryFixtures: { closed: true }, processOwnership: { complete: true },
    dockerLeaseClosure: { complete: true }, executionIntegrity: { complete: true, rootDigest: baseline.rootDigest }, secretScan: { ok: true, residueFree: true },
    suiteLock: { releasePrepared: true, releaseCommitted: true }, suiteIdentity: { cleanup: { closed: true, runtimeAccessCleaned: true } } };
  h.inventory = h.recoveryRecords.map(row => row.entry);
  h.writeCapture = () => {
    h.addFile(h.captureDirectory + '/runner.json', h.historicalRunner);
    h.addFile(h.captureDirectory + '/current-child-result.json', h.historicalChild);
    h.addFile(h.captureDirectory + '/execution-baseline.json', h.historicalBaseline);
    h.addFile(h.captureDirectory + '/recovery-inventory.json', h.inventory);
  };
  h.writeCapture();
  h.currentIdentity = clone(first.latestSnapshot); h.currentMetadata = clone(first.metadata);
  return h;
}

function makeModeledInspectionIncident(h) {
  return Object.freeze({ captureDirectory: h.captureDirectory, runId: h.sourceRunId, token: h.oldToken,
    userId: h.firstHistory.userId, rootDigest: h.historicalBaseline.baseline.rootDigest,
    sourceSha256: expectedIncident.sourceSha256, recoveryStages: Object.freeze([...expectedIncident.recoveryStages]),
    files: Object.freeze(Object.fromEntries(['runner.json', 'current-child-result.json', 'execution-baseline.json', 'recovery-inventory.json']
      .map(name => [name, sha256(h.fileNodes.get(h.captureDirectory + '/' + name).bytes)]))) });
}

function inspectionFixture(historicalModel, options = {}) {
  const record = recorder(options);
  const h = { options, caseName: activeCase, event: record.event, events: record.events,
    get injectionHit() { return record.injectionHit; }, report: null, forbiddenCalls: [], statements: [],
    createCalls: 0, deleteCalls: 0, probeCalls: 0, maxLogouts: 0, mutationHit: false,
    modelRefusalHit: false, snapshotReads: 0, activityReads: 0, inspection: true };
  activeModel = h; const fs = inspectionFilesystem(h); populateInspectionCapture(h, historicalModel);
  let cryptoCounter = 70;
  const random = length => Buffer.alloc(length, ++cryptoCounter % 255 || 1);
  const passwordContext = vm.createContext({ Buffer, Error, pbkdf2Sync: modeledPbkdf2, randomBytes: random });
  const password = passwordCompiled.runInContext(passwordContext);
  h.encode = value => password.encodePassword(value);
  h.activity = { sampledAt: new Date().toISOString(), otherActiveConnections: 1, otherWaitingConnections: 0, otherOpenTransactions: 1 };
  const env = { JDY_A196_INSPECT_CAPTURE_DIR: h.captureDirectory, JDY_A196_INSPECT_RUN_ID: h.sourceRunId };
  h.process = { env, argv: ['node', 'a196-password-security-regression.mjs'], getuid: () => 501,
    version: 'modeled-inspection-runtime', exitCode: 0 };
  const forbidden = name => (..._args) => { h.forbiddenCalls.push(name); throw new Error(`Forbidden inspect I/O: ${name}`); };
  h.forbidden = forbidden;
  // Freeze the model's independently generated trusted corpus before applying
  // any adversarial change. Source digest comparisons still use real SHA-256.
  if (options.beforeTrust) { options.beforeTrust(h); h.mutationHit = true; }
  h.trustedIncident = makeModeledInspectionIncident(h);
  if (options.mutate) { options.mutate(h); h.mutationHit = true; }
  h.inputDigests = new Map([...h.fileNodes].filter(([filename, node]) => filename.startsWith(h.captureDirectory + '/') && !node.directory)
    .map(([filename, node]) => [filename, sha256(node.bytes)]));
  const context = vm.createContext({ Error, AggregateError, Date, URL, Buffer, Object, Array, String, Number, Boolean,
    JSON, Map, Set, Promise, path, createHash, randomBytes: random, pbkdf2Sync: modeledPbkdf2,
    timingSafeEqual: (left, right) => Buffer.compare(left, right) === 0,
    encodePassword: forbidden('encodePassword'), process: h.process, contractIncident: h.trustedIncident,
    fsConstants: { O_RDONLY: 0, O_NOFOLLOW: 0x100 }, ...fs,
    fetch: forbidden('fetch'), chromium: { launch: forbidden('browser launch') },
    createIsolatedAdminSessionFixture: forbidden('admin/create/fence'), loginAs: forbidden('loginAs'),
    openPasswordChange: forbidden('openPasswordChange'), logoutApiSession: forbidden('logout'),
    captureRedisSessionForCookie: forbidden('Redis capture'), verifyRedisSessionReleased: forbidden('Redis verify'),
    captureUserSessionInvariant: forbidden('Redis invariant'),
    setTimeout: forbidden('normal caller wait'), clearTimeout: forbidden('normal timer cleanup'),
    performance: { now: forbidden('normal performance probe') },
    console: { log: value => { h.report = JSON.parse(value); h.consoleBytes = value; } },
    execFileSync: (program, argv, configuration) => {
      assert.equal(program, 'docker'); assert.equal(argv.filter(value => value === '-c').length, 1);
      assert.equal(argv.at(-2), '-c'); assert.equal(configuration.input, undefined);
      assert.deepEqual(clone(configuration.stdio), ['ignore', 'pipe', 'pipe']);
      assert(!argv.includes('redis-cli'));
      const statement = argv.at(-1); assert(Buffer.byteLength(statement) < 120 * 1024);
      h.statements.push(statement); h.event('inspect:sql');
      const executable = statement.replace(/'(?:[^']|'')*'/g, "''");
      assert(!/\b(?:INSERT|UPDATE|DELETE|DROP|ALTER|TRUNCATE|CREATE|GRANT|REVOKE)\b/i.test(executable),
        'inspect may not issue business or identity SQL mutations');
      const readPaths = new Set(h.events.filter(event => event.name === 'inspect:read').map(event => event.path));
      for (const suffix of ['runner.json', 'current-child-result.json', 'execution-baseline.json', 'recovery-inventory.json',
        ...h.recoveryRecords.map(row => 'recovery/' + path.basename(row.entry.privateCopy))]) {
        assert(readPaths.has(h.captureDirectory + '/' + suffix), 'all captured source files must be read before the first SQL');
      }
      if (statement.includes('DO $a196_read$')) {
        h.snapshotReads += 1;
        assert(statement.startsWith('BEGIN;') && /COMMIT;\s*$/.test(statement));
        assert(statement.includes(h.methods.lockTablesSql(h.firstHistory.metadata)));
        assert(jsonGuards(statement).some(value => same(value, h.firstHistory.metadata)));
        for (const id of [h.oldUsername, h.firstHistory.userId, ...h.firstHistory.creationSnapshot.grants.map(row => row.id),
          ...h.firstHistory.latestSnapshot.logs.map(row => row.id), ...h.firstHistory.knownScopeTokens]) {
          assert(statement.includes(id), 'frozen incident target anchors must be present in inspect SQL');
        }
        assert(!statement.includes(h.state().username), 'fresh inspection username is never used as the retained SQL target');
        if (!same(h.currentMetadata, h.firstHistory.metadata)) {
          h.modelRefusalHit = true;
          throw Object.assign(new Error('modeled frozen catalog mismatch'), { status: 3, stderr: 'ERROR: A196 identity metadata changed\n' });
        }
        return JSON.stringify(h.currentIdentity);
      }
      if (statement.startsWith('/* A196 inspection activity diagnostic, not a fence */')) {
        h.activityReads += 1; return JSON.stringify(h.activity);
      }
      assert.fail('unexpected inspect SQL outside two explicit read-only statements');
    }
  });
  h.context = context; h.methods = inspectionCompiled.runInContext(context);
  h.state = () => h.methods.contractState(); observations.push(h); return h;
}

function sourceFailureText(h) {
  return JSON.stringify([h.report.failure, h.report.cleanupFailure, h.report.cleanupFailures]);
}

function recoveryHistoricalModel(historicalModel) {
  const value = { report: clone(historicalModel.report), recovery: clone(historicalModel.recovery) };
  // Recovery models carry all 18 actual log columns. The original normal and
  // inspection cases retain their existing corpus, independently unchanged.
  for (const record of value.recovery) {
    const data = record.data;
    if (data.metadata) {
      const table = data.metadata.tables.find(row => row.name === 'sys_operation_log');
      for (const name of ['account_set_id', 'account_set_code', 'account_set_name']) {
        if (!table.columns.some(column => column.name === name)) table.columns.push({ name, type: 'text', notNull: false, default: null });
      }
    }
    for (const name of ['creationSnapshot', 'latestSnapshot', 'finalSnapshot', 'observedSnapshot']) {
      for (const log of data[name]?.logs || []) Object.assign(log, { account_set_id: null, account_set_code: 'platform', account_set_name: '平台' });
    }
  }
  return value;
}

function populateRecoveryReceipts(h) {
  const epoch = Date.parse(h.firstHistory.startedAt), stamp = value => new Date(epoch + value).toISOString();
  h.inspectionRunId = 'de'.repeat(16); h.inspectionToken = 'ef'.repeat(8); h.changeLogId = uuid(8500);
  const base = '/tmp/a210-r13-modeled-inspection-' + h.inspectionToken;
  const quiet = '/tmp/a210-r13-modeled-quiescence-' + '67'.repeat(16);
  const snapshotDirectory = '/tmp/jdy-a210-r13-inspect-' + h.inspectionToken;
  for (const directory of [base, quiet, snapshotDirectory]) h.addDirectory(directory);
  h.receiptPaths = { inspectionRunner: base + '/runner.json', inspectionChild: base + '/current-child-result.json',
    inspectionSnapshot: snapshotDirectory + '/snapshot.json', inspectionBinding: base + '/review-binding.json',
    quiescence: quiet + '/receipt.json', newApplicationState: quiet + '/new-application-state.json', runtimeState: quiet + '/runtime-state.json' };
  const first = h.firstHistory, prior = first.latestSnapshot, expected = clone(prior);
  Object.assign(expected.users[0], { version: 3, updated_at: stamp(950), password_hash: h.encode(first.suppliedCredentials.changedPassword),
    session_generation: 1, active_session_token: null, active_session_started_at: null, last_session_replaced_at: stamp(950) });
  expected.scopes = [];
  const login = clone(prior.logs.find(row => row.action_code === 'LOGIN'));
  const change = { ...clone(login), id: h.changeLogId, action_code: 'CHANGE_OWN_PASSWORD', target_no: first.username,
    before_state: { sessionGeneration: 0 }, after_state: { sessionGeneration: 1 }, operated_at: stamp(950) };
  assert.equal(Object.keys(change).length, 18);
  assert.deepEqual([change.account_set_id, change.account_set_code, change.account_set_name], [null, 'platform', '平台']);
  expected.logs = [login, change]; h.currentIdentity = clone(expected); h.expectedIdentity = clone(expected);
  const provenance = { sourceSha256: h.historicalBaseline.baseline.entries[0].sha256,
    baselineRootDigest: h.historicalBaseline.baseline.rootDigest,
    files: Object.fromEntries(['runner.json', 'current-child-result.json', 'execution-baseline.json', 'recovery-inventory.json'].map(name => {
      const bytes = h.fileNodes.get(h.captureDirectory + '/' + name).bytes;
      return [name, { sha256: sha256(bytes), bytes: bytes.length }];
    })), recovery: h.inventory.map(({ stage, sha256: digest, bytes, capturedAt }) => ({ stage, sha256: digest, bytes, capturedAt })) };
  const target = { username: first.username, userId: first.userId, metadata: clone(first.metadata),
    grantIds: first.creationSnapshot.grants.map(row => row.id), logIds: prior.logs.map(row => row.id), scopeTokens: clone(first.knownScopeTokens) };
  h.recoveryTarget = { ...clone(target), logIds: [...target.logIds, h.changeLogId] };
  const summary = { metadataMatchesFrozenSource: true, exactTargetPresent: true, userCount: 1, version: 3, generation: 1,
    enabled: true, activeSession: false,
    passwordOrigin: { old: false, changed: true, reset: false, multiple: false, unknown: false, classification: 'changed', exactOriginalHash: false },
    roles: { count: 1, unchanged: true }, grants: { count: 1, unchanged: true }, scopes: { count: 0, originalRowsStillExact: false },
    logs: { count: 2, originalIdsPresent: false, originalRowsUnchanged: false,
      newFacts: [{ id: change.id, action: 'CHANGE_OWN_PASSWORD', success: true, actor: 'target', targetMatches: true,
        usernameMatches: true, operatedAt: stamp(950) }] },
    referenceCounts: Object.fromEntries(Object.keys(expected.references).map(name => [name, 0])),
    currentRedisStateVerified: false, ordinaryServerFenceProven: false, deletionAuthorized: false };
  const raw = { mode: 'retained-identity-inspection', inspectionToken: h.inspectionToken, sourceRunId: h.sourceRunId,
    sourceToken: h.oldToken, capturedAt: stamp(2700), target, provenance, snapshot: expected,
    activity: { sampledAt: stamp(2700), otherActiveConnections: 0, otherWaitingConnections: 2, otherOpenTransactions: 0 } };
  const child = { mode: raw.mode, inspectionToken: h.inspectionToken, sourceRunId: h.sourceRunId, sourceToken: h.oldToken,
    username: first.username, ok: true, identityRemoved: false, recoveryRequired: true,
    startedAt: stamp(2600), generatedAt: stamp(2800), provenance: clone(provenance), summary,
    privateEvidence: { privateDirectory: snapshotDirectory, path: h.receiptPaths.inspectionSnapshot, sha256: '', bytes: 0 } };
  const parent = clone(h.historicalRunner);
  Object.assign(parent, { runId: h.inspectionRunId, ok: true, startedAt: stamp(2400), finishedAt: stamp(3000) });
  parent.results = [{ script: 'scripts/a196-password-security-regression.mjs', ok: true, status: 0,
    startedAt: stamp(2500), finishedAt: stamp(2900), stdoutTail: '' }];
  parent.preflight.directBuildFingerprint = 'ab'.repeat(32);
  parent.executionIntegrity.rootDigest = '89'.repeat(32);
  const application = { phase: 'active', workspace: path.resolve(sourceDirectory, '..'), runId: '78'.repeat(16), applications: {} };
  const runtime = { phase: 'ready', workspace: application.workspace, runId: application.runId, preservedContainer: 'synthetic-original' };
  const quiescence = { task: 'A210-R13', operation: 'isolated-application-quiescence', ok: true,
    startedAt: stamp(2100), finishedAt: stamp(2300), oldProducerExit: { allRegisteredGroupsAbsent: true, allOriginalPidsAbsent: true,
      ports8080And5173Free: true, oldMarkerAbsent: true, verifiedAt: stamp(2200) }, runtimeStateBytesUnchanged: true,
    runtimeStateSha256: '', steps: Array.from({ length: 5 }, () => ({ exitCode: 0 })),
    health: { backend: 'UP', frontendStatus: 200, fingerprint: parent.preflight.directBuildFingerprint },
    oldApplications: {}, newApplications: application.applications };
  for (const [index, role] of ['backend', 'frontend'].entries()) {
    application.applications[role] = { nonce: `new-${role}`, identity: { pid: 51000 + index, pgid: 51000 + index,
      cwd: path.join(application.workspace, role) } };
    quiescence.oldApplications[role] = { pid: 41000 + index, pgid: 41000 + index, nonce: `old-${role}`, members: [41000 + index] };
  }
  const binding = { ok: true, runId: h.inspectionRunId, script: parent.results[0].script,
    scriptSha256: expectedRecoveryIncident.inspectionSourceSha256, rootDigest: parent.executionIntegrity.rootDigest,
    childOriginalSha256: '', childToken: h.inspectionToken, childUsername: first.username, uniqueResultBytesMatch: true,
    childOk: true, mode: child.mode, identityRemoved: false, recoveryRequired: true, summary: clone(summary), inspectionPrivate: {},
    ledger: { signatureChainVerified: true, ownerReferenceAndCaptureIdentityMatched: true, sealed: true,
      dockerIntentCount: 2, dockerCompletedCount: 2, dockerAbortedCount: 0, tools: { psql: 2 } } };
  h.receipts = { inspectionRunner: parent, inspectionChild: child, inspectionSnapshot: raw, inspectionBinding: binding,
    quiescence, newApplicationState: application, runtimeState: runtime };
  h.currentApplicationPath = path.join(application.workspace, 'verification/a207/application-state.json');
  h.currentRuntimePath = path.join(application.workspace, 'verification/a207/isolated-runtime-state.json');
  h.writeReceiptCorpus = () => {
    const snapshot = h.addFile(h.receiptPaths.inspectionSnapshot, raw);
    Object.assign(child.privateEvidence, { sha256: sha256(snapshot.bytes), bytes: snapshot.bytes.length });
    const childFile = h.addFile(h.receiptPaths.inspectionChild, child);
    parent.results[0].stdoutTail = childFile.bytes.toString().slice(-4000);
    binding.childOriginalSha256 = sha256(childFile.bytes); binding.inspectionPrivate = clone(child.privateEvidence);
    const runtimeFile = h.addFile(h.receiptPaths.runtimeState, runtime);
    quiescence.runtimeStateSha256 = sha256(runtimeFile.bytes);
    for (const [name, value] of Object.entries(h.receipts)) h.addFile(h.receiptPaths[name], value);
    h.addFile(h.currentApplicationPath, application); h.addFile(h.currentRuntimePath, runtime);
  };
  h.writeReceiptCorpus();
}

function recoveryFixture(historicalModel, options = {}) {
  const record = recorder(options);
  const h = { options, caseName: activeCase, event: record.event, events: record.events,
    get injectionHit() { return record.injectionHit; }, report: null, forbiddenCalls: [], statements: [],
    createCalls: 0, deleteCalls: 0, probeCalls: 0, maxLogouts: 0, mutationHit: false, modelRefusalHit: false,
    snapshotReads: 0, redisProofReads: 0, redisInvariantReads: 0, commits: 0, recoveryMode: true };
  activeModel = h; const fs = inspectionFilesystem(h); populateInspectionCapture(h, recoveryHistoricalModel(historicalModel));
  let cryptoCounter = 110;
  const random = length => Buffer.alloc(length, ++cryptoCounter % 255 || 1);
  const password = passwordCompiled.runInContext(vm.createContext({ Buffer, Error, pbkdf2Sync: modeledPbkdf2, randomBytes: random }));
  h.encode = value => password.encodePassword(value);
  if (options.originalBeforeTrust) { options.originalBeforeTrust(h); h.mutationHit = true; }
  populateRecoveryReceipts(h);
  h.process = { env: { JDY_A196_RECOVER_RUN_ID: h.sourceRunId }, argv: ['node', 'a196-password-security-regression.mjs'],
    getuid: () => 501, version: 'modeled-recovery-runtime', exitCode: 0 };
  if (options.beforeTrust) { options.beforeTrust(h); h.mutationHit = true; }
  h.trustedIncident = makeModeledInspectionIncident(h);
  h.trustedRecoveryIncident = { runId: h.sourceRunId, inspectionRunId: h.inspectionRunId, inspectionToken: h.inspectionToken,
    inspectionSourceSha256: expectedRecoveryIncident.inspectionSourceSha256, changeLogId: h.changeLogId,
    files: Object.fromEntries(Object.entries(h.receiptPaths).map(([name, filename]) => {
      const bytes = h.fileNodes.get(filename).bytes; return [name, { path: filename, sha256: sha256(bytes), bytes: bytes.length }];
    })) };
  if (options.mutate) { options.mutate(h); h.mutationHit = true; }
  h.inputDigests = new Map([...h.fileNodes].filter(([, node]) => !node.directory).map(([filename, node]) => [filename, sha256(node.bytes)]));
  const forbidden = name => (..._args) => { h.forbiddenCalls.push(name); throw new Error(`Forbidden recovery I/O: ${name}`); };
  const refuse = message => { h.modelRefusalHit = true; throw Object.assign(new Error(message), { status: 3, stderr: `ERROR: ${message}\n` }); };
  const context = vm.createContext({ Error, AggregateError, Date, URL, Buffer, Object, Array, String, Number, Boolean,
    JSON, Map, Set, Promise, path, createHash, randomBytes: random, pbkdf2Sync: modeledPbkdf2,
    timingSafeEqual: (left, right) => Buffer.compare(left, right) === 0,
    encodePassword: forbidden('encodePassword'), process: h.process,
    contractIncident: h.trustedIncident, contractRecoveryIncident: h.trustedRecoveryIncident,
    fsConstants: { O_RDONLY: 0, O_NOFOLLOW: 0x100 }, ...fs,
    fetch: forbidden('fetch'), chromium: { launch: forbidden('browser launch') },
    createIsolatedAdminSessionFixture: forbidden('admin/create/fence'), loginAs: forbidden('loginAs'),
    openPasswordChange: forbidden('openPasswordChange'), logoutApiSession: forbidden('logout'),
    captureRedisSessionForCookie: forbidden('Redis new capture'),
    verifyRedisSessionReleased: proof => {
      h.redisProofReads += 1; h.event('recovery:redis-proof');
      assert(same(proof, h.firstHistory.sessions[0].redis), 'only the original retained session proof may be checked');
      return { total: options.redisProofResidue === h.redisProofReads ? 1 : 0, remainingKeys: [], remainingMembers: [] };
    },
    captureUserSessionInvariant: name => {
      h.redisInvariantReads += 1; h.event('recovery:redis-current'); assert.equal(name, h.oldUsername);
      assert.equal(h.currentIdentity.users.length, 1, 'current invariant is read before deletion only');
      return { database: { scopeCount: options.redisScope ? 1 : 0, activeSessionTokenDigest: options.redisActive ? 'digest' : null },
        redis: { primarySessions: options.redisPrimary ? [{}] : [], relatedKeys: options.redisRelated ? [{}] : [], expirationMembers: options.redisMembers ? [{}] : [] } };
    },
    setTimeout: forbidden('normal caller wait'), clearTimeout: forbidden('normal timer cleanup'),
    performance: { now: forbidden('normal performance probe') },
    console: { log: value => { h.report = JSON.parse(value); h.consoleBytes = value; } },
    execFileSync: (program, argv, configuration) => {
      assert.equal(program, 'docker'); assert.equal(argv.filter(value => value === '-c').length, 1);
      assert.equal(argv.at(-2), '-c'); assert.equal(configuration.input, undefined);
      assert.deepEqual(clone(configuration.stdio), ['ignore', 'pipe', 'pipe']); assert(!argv.includes('redis-cli'));
      const statement = argv.at(-1); assert(Buffer.byteLength(statement) < 120 * 1024); h.statements.push(statement);
      const readPaths = new Set(h.events.filter(event => event.name === 'inspect:read').map(event => event.path));
      for (const filename of h.inputDigests.keys()) assert(readPaths.has(filename), 'all fixed sources and current runtime bytes precede recovery SQL');
      assert(statement.startsWith('BEGIN;') && /COMMIT;\s*$/.test(statement));
      assert(statement.includes(h.methods.lockTablesSql(h.firstHistory.metadata)));
      assert(statement.includes("SET LOCAL lock_timeout='5s'") && statement.includes("SET LOCAL statement_timeout='30s'"));
      const guards = jsonGuards(statement); assert(guards.some(value => same(value, h.firstHistory.metadata)));
      for (const id of [h.oldUsername, h.firstHistory.userId, ...h.recoveryTarget.grantIds,
        ...h.recoveryTarget.logIds, ...h.recoveryTarget.scopeTokens]) assert(statement.includes(id), 'all original and new anchors survive deletion');
      assert(!statement.includes(h.state().username), 'no fresh recovery-generated user may become a SQL target');
      if (statement.includes('DO $a196_read$')) {
        h.snapshotReads += 1; h.event('recovery:locked-read');
        if (!same(h.currentMetadata, h.firstHistory.metadata)) refuse('modeled frozen metadata drift');
        return JSON.stringify(h.currentIdentity);
      }
      assert(statement.includes('DO $a196_cleanup$'), 'only the actual fixed cleanup builder may mutate');
      h.deleteCalls += 1; h.event('recovery:delete-before');
      const userGuard = guards.find(value => value.username !== undefined), snapshotGuard = guards.find(value => value.users !== undefined);
      assert(userGuard && snapshotGuard && same(userGuard, snapshotGuard.users[0]));
      assert(same(snapshotGuard, h.expectedIdentity), 'SQL must compare the originally pinned complete fact set');
      if (options.beforeDelete) { options.beforeDelete(h); h.mutationHit = true; }
      if (!same(h.currentMetadata, h.firstHistory.metadata) || !same(h.currentIdentity, snapshotGuard)) refuse('modeled complete recovery CAS drift');
      const idsFor = (table, column) => {
        const match = new RegExp(`DELETE FROM public\\.${table} WHERE ${column} IN \\(([^)]+)\\);`).exec(statement);
        assert(match, 'exact ID predicate'); return [...match[1].matchAll(/'([0-9a-f-]+)'::uuid/g)].map(item => item[1]);
      };
      assert.deepEqual(idsFor('sys_operation_log', 'id').sort(), snapshotGuard.logs.map(row => row.id).sort());
      assert.deepEqual(idsFor('sys_user_account_set', 'id'), snapshotGuard.grants.map(row => row.id));
      assert.deepEqual(idsFor('sys_session_account_scope', 'session_token'), []);
      const role = snapshotGuard.roles[0];
      assert(statement.includes(`DELETE FROM public.sys_user_role WHERE user_id='${role.user_id}'::uuid AND role_id='${role.role_id}'::uuid;`));
      assert(statement.includes(`DELETE FROM public.sys_user WHERE id='${h.firstHistory.userId}'::uuid;`));
      assert.equal((statement.match(/DELETE FROM /g) || []).length, 5);
      for (const [label, count] of [['log', 2], ['scope', 0], ['grant', 1], ['role', 1], ['user', 1]])
        assert(statement.includes(`IF deleted_count<>${count} THEN RAISE EXCEPTION 'A196 exact ${label} delete mismatch'`));
      assert(h.fileWrites.some(row => /0000-intent\.json$/.test(row.path)));
      assert(h.fileWrites.some(row => /0001-before-delete\.json$/.test(row.path)));
      before(h.events, 'recovery:redis-current', 'recovery:delete-before');
      h.commits += 1; h.currentIdentity = { users: [], roles: [], grants: [], scopes: [], logs: [],
        references: Object.fromEntries(Object.keys(snapshotGuard.references).map(key => [key, []])) };
      if (options.afterDelete) { options.afterDelete(h); h.mutationHit = true; }
      h.event('recovery:delete-committed'); return '';
    }
  });
  h.context = context; h.methods = (options.actualConfiguration ? compiled : recoveryCompiled).runInContext(context); h.state = () => h.methods.contractState();
  observations.push(h); return h;
}

function noPublishedSecret(h) {
  const publicText = JSON.stringify(h.report);
  const state = h.state();
  for (const value of [state.oldPassword, state.changedPassword, state.resetPassword,
    ...state.secrets, ...state.hashes, ...state.cookies.keys(), ...(h.actor?.secrets || [])]) {
    assert(!publicText.includes(value), 'public final result contains a modeled private credential');
  }
  assert(!publicText.includes('private-sql-argv'));
}

await check('source retains the original business assertions, two masked images and 33/3/30 helper performance definition', inspectBusinessSource);
await sqlTransportContracts();
await refusalClassifierContracts();

for (const [name, mutate] of [
  ['unknown user trigger', metadata => { metadata.tables[0].triggers.push({ ...clone(metadata.tables[0].triggers[0]), name: 'unknown_delete_hook' }); }],
  ['trigger on another identity table', metadata => { metadata.tables[1].triggers.push(clone(metadata.tables[0].triggers[0])); }],
  ['missing V124 trigger', metadata => { metadata.tables[0].triggers = []; }],
  ['changed trigger event', metadata => { metadata.tables[0].triggers[0].type = 11; }],
  ['changed function body', metadata => { metadata.tables[0].triggers[0].function.source += '-- changed'; }],
  ['changed function search path', metadata => { metadata.tables[0].triggers[0].function.config = ['search_path=public']; }],
  ['security-definer function substitution', metadata => { metadata.tables[0].triggers[0].function.securityDefiner = true; }],
  ['unsafe external reference table', metadata => { metadata.foreignKeys[1].unsafe = true; }]
]) {
  await check(`actual initial catalog validation rejects ${name} before ordinary creation`, async () => {
    const h = fixture({ metadata: mutate }); await runTop(h); failed(h);
    assert.equal(h.mutationHit, true); assert.equal(h.createCalls, 0); assert.equal(h.deleteCalls, 0);
    assert.equal(h.actor.cleanupCalls, 1);
  });
}

let successfulModel;
for (const origin of ['http://127.0.0.1:5173', 'http://127.0.0.1:8080']) {
  await check(`actual top-level normal password lifecycle and exact cleanup through browser origin ${origin}`, async () => {
    const h = fixture({ browserOrigin: origin }); await runTop(h);
    assert.equal(h.report.ok, true); assert.equal(h.report.cleanup, true); assert.equal(h.process.exitCode, 0);
    assert.equal(h.createCalls, 1); assert.equal(h.deleteCalls, 1); assert.equal(h.probeCalls, 1);
    assert.equal(h.probeRefusalHit, true); assert.equal(h.report.businessComplete, true);
    assert.equal(h.report.cleanupEvidence.ordinaryUsesServerFence, false);
    for (const flag of ['clientsClosed', 'ordinarySessionsReleased', 'adminSessionsReleased', 'adminDrained',
      'ordinaryRedisEmpty', 'negativeOwnershipProbe', 'identityRemoved', 'completeFactSetsCompared', 'adminClosed']) {
      assert.equal(h.report.cleanupEvidence[flag], true, flag);
    }
    assert.equal(h.actor.cleanupCalls, 1); assert.equal(h.maxLogouts, 1);
    assert.equal(h.events.filter(event => event.name === 'ordinary:logout').length, 3);
    assert.equal(h.events.filter(event => event.name === 'ui:post-change-logout').length, 1);
    assert.equal(h.report.cleanupEvidence.exactLogIds.length, 7);
    assert.equal(new Set(h.report.cleanupEvidence.exactLogIds).size, 7);
    assert.equal(h.state().finalSnapshot.users[0].session_generation, 2);
    assert.equal(h.state().finalSnapshot.users[0].version, 8);
    assert.equal(h.state().finalSnapshot.users[0].created_by, null);
    assert.equal(h.state().finalSnapshot.grants[0].role_code, 'MEMBER');
    assert.equal(h.state().expectedLogs.length, 7);
    assert.equal(h.state().pendingMutations.length, 0);
    assert(same(h.database, emptyIdentity(h)));
    assert.equal(h.screenshots.length, 2);
    assert(h.screenshots.every(row => row.maskedInputs));
    assert.equal(h.report.performance.encode.count, 30); assert.equal(h.report.performance.verify.count, 30);
    assert.equal(h.encodingCalls, 37, '3 business encodes, 33 modeled performance encodes, 1 wrong-hash probe');
    before(h.events, 'browser:close', 'ordinary:logout');
    before(h.events, 'ordinary:logout-completed', 'admin:logout');
    before(h.events, 'admin:logout', 'admin:drain');
    before(h.events, 'admin:drain', 'sql:probe');
    before(h.events, 'sql:probe', 'sql:delete-before');
    before(h.events, 'sql:delete-committed', 'admin:cleanup');
    noPublishedSecret(h);
    const originalReport = clone(h.report), originalEvents = h.events.length;
    await h.methods.cleanup(); assert.equal(h.events.length, originalEvents, 'cleanup is idempotent');
    assert(same(h.report, originalReport));
    successfulModel ||= h;
  });
}

// Each injected native failure is one-shot, named, and must actually be reached
// by the unmodified source driver. Cleanup may safely succeed after an early
// failure, but the original failure must never become an overall PASS.
const faultMatrix = [
  ['mkdir:private'], ['persist:intent-before-actor'], ['mkdir:artifacts'], ['admin:create'],
  ['persist:admin-created'], ['admin:login'], ['admin:open'], ['sql:metadata'], ['sql:dependencies'],
  ['sql:locked-read'], ['persist:creation-intent'], ['persist:creation-attempt'],
  ['api:create-before'], ['api:create-committed'], ['api:create-body'],
  ['persist:creation-readback-observed'], ['persist:creation-source-confirmed'],
  ['browser:launch'], ['browser:context'], ['browser:page'], ['browser:goto'], ['ui:login'],
  ['browser:body'], ['redis:capture'], ['persist:first-session-proof'],
  ['ui:open-password'], ['browser:screenshot'], ['read:screenshot'],
  ['api:old-session-body'], ['api:login-body'], ['api:reset-body'], ['browser:reload'],
  ['browser:close'], ['ordinary:logout'], ['ordinary:logout-completed'], ['redis:verify'],
  ['admin:logout'], ['admin:drain'], ['redis:invariant'],
  ['persist:before-negative-probe-and-removal'], ['sql:probe'], ['sql:delete-before'], ['sql:delete-committed'],
  ['persist:ordinary-identity-removed'], ['admin:cleanup'], ['persist:final-state'],
  ['write:unique-result'], ['write:fixed-result']
];
for (const [name, occurrence = 1] of faultMatrix) {
  await check(`actual driver retains FAIL for reached native fault ${name} #${occurrence}`, async () => {
    const h = fixture({ fail: name, occurrence }); await runTop(h);
    assert.equal(h.injectionHit, true, `fault not reached: ${name}`); failed(h); noPublishedSecret(h);
    if (h.actor) assert.equal(h.actor.cleanupCalls, 1, 'existing admin cleanup still attempted exactly once');
    assert(h.createCalls <= 1, 'creation must never retry');
    if (name === 'persist:final-state') {
      assert.equal(h.report.cleanup, false); assert.equal(h.report.recoveryRequired, true);
      assert.equal(h.report.cleanupEvidence.recoveryFailed, true);
    }
    if (name === 'sql:delete-committed') {
      assert.equal(h.deleteCalls, 1); assert.equal(h.report.cleanupEvidence.cleanupSqlUncertain, true);
      assert.notEqual(h.report.cleanupEvidence.identityRemoved, true);
      assert.equal(h.report.recoveryRequired, true);
    }
  });
}

for (const fault of ['api:create-before', 'api:create-committed', 'api:create-body']) {
  await check(`lost creation receipt ${fault} resolves exact initial full row or locked empty set without retry`, async () => {
    const h = fixture({ fail: fault }); await runTop(h); failed(h);
    assert.equal(h.injectionHit, true); assert.equal(h.createCalls, 1);
    assert.equal(h.report.cleanup, true); assert.equal(h.report.cleanupEvidence.createOutcomeUncertain, false);
    assert.equal(h.report.cleanupEvidence.identityRemoved, true);
    assert.equal(h.deleteCalls, fault === 'api:create-before' ? 0 : 1);
    assert.equal(h.events.filter(event => event.name === 'browser:launch').length, 0);
    before(h.events, 'admin:drain', 'persist:creation-readback-observed');
    assert(same(h.database, emptyIdentity(h)));
  });
}
await check('explicit after-commit client fault keeps original FAIL but recovers only API-created ordinary source', async () => {
  const h = fixture({ afterCreate: true }); await runTop(h); failed(h);
  assert.equal(h.report.cleanup, true); assert.equal(h.createCalls, 1); assert.equal(h.deleteCalls, 1);
  assert.match(h.report.failure.message, /injected client failure after committed create/);
  assert.equal(h.report.cleanupEvidence.creationResponseSettled, true);
});
await check('creation readback exception never clears an unrelated unknown request', async () => {
  const h = fixture({ fail: 'api:create-committed', afterCreateCommit(value) {
    value.methods.trackOperation(Promise.reject(new Error('independent modeled caller failure'))).catch(() => {});
  } });
  await runTop(h); retained(h); assert.equal(h.injectionHit, true); assert.equal(h.mutationHit, true);
  assert.equal(h.report.cleanupEvidence.requestOutcomeUncertain, true);
  assert.equal(h.report.cleanupEvidence.createOutcomeUncertain, true); assert.equal(h.createCalls, 1);
});

const creationDrifts = [
  ['wrong initial hash', h => { h.database.users[0].password_hash = h.encode('unowned-password'); }],
  ['changed password appears before any change', h => { h.database.users[0].password_hash = h.encode(h.state().changedPassword); }],
  ['self-owned helper identity substituted', h => { h.database.users[0].created_by = h.database.users[0].id; }],
  ['same-size role replacement', h => { h.database.roles[0].role_id = uuid(8001); }],
  ['same-size grant mapping replacement', h => { h.database.grants[0].account_set_id = uuid(8002); }],
  ['grant role changed to WAREHOUSE', h => { h.database.grants[0].role_code = 'WAREHOUSE'; }],
  ['unknown initial scope', h => { h.database.scopes.push({ session_token: uuid(8003) }); }],
  ['create log actor replaced', h => { h.database.logs[0].operated_by = uuid(8004); }],
  ['unknown log added', h => { h.database.logs.push({ ...h.database.logs[0], id: uuid(8005) }); }],
  ['initial external dependency', h => { h.database.references['public.modeled_business'].push({ id: uuid(8006) }); }]
];
for (const [name, mutate] of creationDrifts) {
  await check(`lost create response cannot adopt ${name}`, async () => {
    const h = fixture({ fail: 'api:create-committed', afterCreateCommit: mutate }); await runTop(h); retained(h);
    assert.equal(h.injectionHit, true); assert.equal(h.mutationHit, true); assert.equal(h.createCalls, 1);
    assert.equal(h.state().creationSnapshot, null);
    assert(h.state().observedSnapshot, 'abnormal readback retained privately without confirmation');
  });
}

for (const configuration of [
  { browserEventFault: 'failed' }, { browserEventFault: 'missing-response' },
  { browserBodyFailure: true }, { browserApi500: true },
  { api500: 'reset' }, { responseLeak: 'reset' }, { fail: 'browser:close' },
  { fail: 'ordinary:logout' }, { fail: 'admin:logout' }, { fail: 'admin:drain' }
]) {
  await check(`unknown caller/session state forbids identity DELETE ${JSON.stringify(configuration)}`, async () => {
    const h = fixture(configuration); await runTop(h); retained(h);
    if (configuration.fail) assert.equal(h.injectionHit, true);
    if (configuration.browserEventFault) assert.equal(h.browserFaultHit, true);
    assert.equal(h.actor.cleanupCalls, 1); assert.equal(h.createCalls, 1);
  });
}
for (const configuration of [
  { redisCaptureAbsent: true }, { redisResidue: true },
  { fenceState: 'OPEN' }, { fenceState: 'UNMANAGED' }, { fenceState: 'CLOSED', fenceActive: 1 }
]) {
  await check(`actual closure preconditions reject ${JSON.stringify(configuration)}`, async () => {
    const h = fixture(configuration); await runTop(h); retained(h);
    assert.equal(h.actor.cleanupCalls, 1);
    if (configuration.fenceState) assert.notEqual(h.report.cleanupEvidence.adminDrained, true);
    if (configuration.redisCaptureAbsent) {
      // The source deliberately projects AggregateError to a safe generic
      // message. Prove the missing original proof and its effect directly;
      // do not require a private nested diagnostic to become public.
      assert.equal(h.report.failure.code, 'REGRESSION_REDIS_SESSION_NOT_FOUND');
      assert.equal(h.events.filter(event => event.name === 'redis:capture').length, 1);
      assert.equal(h.state().cookies.size, 1);
      const proof = [...h.state().cookies.values()][0];
      assert.equal(proof.redis, null); assert.equal(proof.token, null); assert.equal(proof.released, false);
      assert.equal(h.events.filter(event => event.name === 'ordinary:logout').length, 0);
      assert.equal(h.events.filter(event => event.name === 'redis:verify').length, 0);
      assert.notEqual(h.report.cleanupEvidence.ordinarySessionsReleased, true);
      assert.equal(h.database.users.length, 1); assert.equal(h.database.scopes.length, 1);
      assert([...h.sessions.values()].every(session => session.primary && session.related && session.member));
      assert(h.report.cleanupFailures.some(error => error.phase === 'ordinary sequential logout'));
      assert(h.report.cleanupFailures.some(error => error.phase === 'ordinary exact identity cleanup'));
      noPublishedSecret(h);
    }
    if (configuration.redisResidue) assert.notEqual(h.report.cleanupEvidence.ordinarySessionsReleased, true);
  });
}

// Mutable rows below are independently changed in the I/O model. The actual
// JavaScript ownership validator must reject the observed complete snapshot;
// it is not replaced with a model implementation of the validator.
const ownershipDrifts = [
  ['immutable display name', 9, h => { h.database.users[0].display_name += ' changed'; }, /immutable identity fields/],
  ['same-size confirmed grant UUID replacement', 9, h => { h.database.grants[0].id = uuid(8100); }, /role or grant rows/],
  ['same-size confirmed role replacement', 9, h => { h.database.roles[0].role_id = uuid(8101); }, /role or grant rows/],
  ['confirmed CREATE_USER log UUID replacement', 4, h => { h.database.logs[0].id = uuid(8102); }, /log identity disappeared or was replaced/],
  ['confirmed LOGIN log UUID replacement', 4, h => { h.database.logs[1].id = uuid(8103); }, /log identity disappeared or was replaced/],
  ['confirmed log full-row mutation', 4, h => { h.database.logs[0].failure_reason = 'foreign fact'; }, /full log row changed/],
  ['additional matching log', 9, h => { h.database.logs.push({ ...h.database.logs[0], id: uuid(8104) }); }, /complete operation log fact set/],
  ['same-token scope UUID replacement', 9, h => { h.database.scopes[0].scope_token = uuid(8105); }, /full session scope changed/],
  ['additional active scope', 9, h => { h.database.scopes.push({ ...h.database.scopes[0], session_token: uuid(8106) }); }, /exactly one scope/],
  ['unrelated field drift during legitimate login', 6, h => { h.database.users[0].last_session_replaced_at = timestamp(h); }, /outside the completed mutation/],
  ['extra version increment', 6, h => { h.database.users[0].version += 1; }, /mutation count changed/],
  ['unknown incoming FK row', 9, h => { h.database.references['public.modeled_business'].push({ id: uuid(8107) }); }, /dependenc|reference/i],
  ['cross-tenant log row', 9, h => { h.database.references['tenant_contract.sys_operation_log'].push({ id: uuid(8108) }); }, /dependenc|reference/i],
  ['missing reference table key', 9, h => { delete h.database.references['public.modeled_business']; }, /dependenc/i]
];
for (const [name, read, mutate, reason] of ownershipDrifts) {
  await check(`actual full identity validator rejects ${name}`, async () => {
    const h = fixture({ beforeRead(value, index) {
      if (index === read) { mutate(value); value.mutationHit = true; }
    } });
    await runTop(h); failed(h); assert.equal(h.mutationHit, true); assert.match(sourceFailureText(h), reason);
    // A later legitimate logout can remove an unconfirmed active scope, but an
    // earlier ownership failure still keeps the final result FAIL. Persistent
    // identity/log/reference drift must continue to prevent deletion.
    if (!name.includes('scope')) assert.equal(h.deleteCalls, 0);
  });
}

for (const [name, mutate] of [
  ['user full row', h => { h.database.users[0].display_name += ' race'; }],
  ['same-size role UUID', h => { h.database.roles[0].role_id = uuid(8200); }],
  ['same-size grant UUID', h => { h.database.grants[0].id = uuid(8201); }],
  ['new incoming reference', h => { h.database.references['public.modeled_business'].push({ id: uuid(8202) }); }],
  ['same-size log UUID', h => { h.database.logs[0].id = uuid(8203); }],
  ['catalog topology', h => { h.metadata.foreignKeys[0].definition += ' changed'; }],
  ['frozen trigger function definition', h => { h.metadata.tables[0].triggers[0].function.definition += ' changed'; }]
]) {
  await check(`emitted complete SQL CAS operands propagate modeled ${name} race refusal`, async () => {
    const h = fixture({ beforeDelete: mutate }); await runTop(h); failed(h);
    assert.equal(h.mutationHit, true); assert.equal(h.modelRefusalHit, true); assert.equal(h.deleteCalls, 1);
    assert.equal(h.database.users.length, 1); assert.equal(h.report.cleanupEvidence.cleanupSqlUncertain, true);
    assert.notEqual(h.report.cleanupEvidence.identityRemoved, true);
  });
}
await check('post-delete reference readback remains anchored to confirmed UUIDs and rejects a residual foreign row', async () => {
  const h = fixture({ afterDelete(value, previous) {
    value.database.references['public.modeled_business'].push({ id: uuid(8204), created_by: previous.users[0].id });
  } });
  await runTop(h); failed(h); assert.equal(h.mutationHit, true); assert.equal(h.deleteCalls, 1);
  assert.notEqual(h.report.cleanupEvidence.identityRemoved, true);
  const readback = h.statements.at(-1);
  for (const id of [h.state().userId, h.state().creationSnapshot.grants[0].id, ...h.state().knownLogs.keys(), ...h.state().knownScopeTokens]) {
    assert(readback.includes(id), 'post-delete references retain previously confirmed identity anchors');
  }
});
for (const [name, stderr] of [
  ['permission error', 'ERROR: permission denied for table sys_user\nCONTEXT: A196_R13_EXPECTED_OWNERSHIP_REFUSAL\n'],
  ['syntax error echoed in LINE', "ERROR: syntax error\nLINE 1: RAISE EXCEPTION 'A196_R13_EXPECTED_OWNERSHIP_REFUSAL';\n"],
  ['transport diagnostic', 'connection reset before SQL completion\n']
]) {
  await check(`actual wrong-hash negative probe cannot PASS on ${name}`, async () => {
    const h = fixture({ probeStderr: stderr }); await runTop(h); retained(h);
    assert.equal(h.probeCalls, 1); assert.equal(h.probeRefusalHit, true);
    assert.notEqual(h.report.cleanupEvidence.negativeOwnershipProbe, true);
    assert(same(h.database, h.state().finalSnapshot), 'user and all relations unchanged in refused model');
  });
}
await check('actual negative probe independently rejects changed full grants after the expected refusal', async () => {
  const h = fixture({ probeMutation(value) { value.database.grants[0].id = uuid(8205); } });
  await runTop(h); retained(h); assert.equal(h.mutationHit, true); assert.equal(h.probeRefusalHit, true);
  assert.match(sourceFailureText(h), /negative ownership probe changed original user or grants/);
});

await check('actual pending body remains tracked until completion and cannot falsely mark create transport settled', async () => {
  const h = fixture({ bodyDeferred: 'create' }); await h.methods.initializeFixtures();
  const pending = h.methods.createUser();
  for (let index = 0; index < 30 && !h.events.some(event => event.name === 'api:create-body'); index += 1) await Promise.resolve();
  assert(h.events.some(event => event.name === 'api:create-body'));
  assert.equal(h.state().createTransportSettled, false); assert.equal(h.state().pendingRequests.size, 1);
  h.bodyDeferred.resolve(); await pending;
  assert.equal(h.state().createTransportSettled, true); assert.equal(h.state().pendingRequests.size, 0);
  await h.methods.cleanup(); assert.equal(h.state().result.cleanup, true);
});
await check('actual timeout of an unsettled caller is sticky and blocks identity cleanup', async () => {
  const h = fixture({ forceTimeout: true }), unfinished = deferred();
  h.methods.trackOperation(unfinished.promise);
  await assert.rejects(h.methods.settlePendingRequests());
  assert.equal(h.timeoutHit, true); assert.equal(h.state().requestOutcomeUncertain, true);
  unfinished.resolve(); await Promise.resolve();
  assert.equal(h.state().requestOutcomeUncertain, true);
  assert.throws(() => h.methods.requireCleanupPrerequisites());
});
await check('actual browser tracker excludes foreign origins while tracking both ERP API origins', async () => {
  const h = fixture(); h.methods.trackBrowserContext(h.browserContext);
  for (const origin of ['http://example.invalid', 'http://127.0.0.1:9999']) {
    const foreign = { url: () => `${origin}/api/system/login`, method: () => 'POST' };
    h.emitBrowser('request', foreign); h.emitBrowser('requestfailed', foreign);
  }
  assert.equal(h.state().browserRequests.size, 0); assert.equal(h.state().requestOutcomeUncertain, false);
  for (const origin of ['http://127.0.0.1:5173', 'http://127.0.0.1:8080']) {
    const request = { url: () => `${origin}/api/system/managed-users`, method: () => 'GET' };
    h.emitBrowser('request', request); assert.equal(h.state().browserRequests.size, 1);
    h.emitBrowser('requestfailed', request); assert.equal(h.state().browserRequests.size, 0);
  }
  assert.equal(h.state().requestOutcomeUncertain, true);
});
await check('actual safe error refreshes late actor secrets and removes longest overlapping secrets first', async () => {
  const h = fixture(); await h.methods.initializeFixtures();
  const shorter = 'late-secret-value', longer = `${shorter}-longer-private-suffix`;
  h.actor.secrets.push(shorter, longer, 'secret"with\\escapes');
  const failure = Object.assign(new Error(`${longer} ${shorter} secret"with\\escapes`), { a196Safe: true, stdout: 'private-stdout' });
  const output = JSON.stringify(h.methods.safeError(failure));
  for (const value of [shorter, 'longer-private-suffix', 'with', 'private-stdout']) assert(!output.includes(value));
  assert(!h.methods.sanitized(JSON.stringify({ value: 'secret"with\\escapes' })).includes('escapes'));
  await h.methods.cleanup();
});

function assertInspectionIsolation(h) {
  assert.equal(h.report.mode, 'retained-identity-inspection');
  assert.equal(h.report.identityRemoved, false); assert.equal(h.report.recoveryRequired, true);
  assert.equal(h.report.businessComplete, undefined); assert.equal(h.report.cleanup, undefined);
  assert.deepEqual(h.forbiddenCalls, []); assert.equal(h.createCalls, 0); assert.equal(h.deleteCalls, 0);
  assert.equal(h.openHandles, 0, 'every successfully opened input/output read handle must close');
  for (const secret of [...Object.values(h.firstHistory.suppliedCredentials),
    ...h.firstHistory.latestSnapshot.users.map(row => row.password_hash),
    ...h.currentIdentity.users.map(row => row.password_hash),
    ...h.firstHistory.sessions.map(row => row.cookie)]) {
    assert(!JSON.stringify(h.report).includes(secret), 'inspection public output must exclude retained private credentials');
  }
  assert.equal(h.historicalChild.ok, false); assert.equal(h.historicalChild.cleanup, false);
  for (const [filename, digest] of h.inputDigests) assert.equal(sha256(h.fileNodes.get(filename).bytes), digest,
    'inspect cannot rewrite the captured original input');
}
function syncInspectionHeaders(h) {
  h.historicalRunner.results[0].stdoutTail = (JSON.stringify(h.historicalChild, null, 2) + '\n').slice(-4000);
  h.writeCapture();
}
function rehashInspectionBaseline(h) {
  const baseline = h.historicalBaseline.baseline;
  baseline.rootDigest = sha256(JSON.stringify({ head: baseline.head, rosterSha256: baseline.rosterSha256, entries: baseline.entries }));
  h.historicalRunner.executionIntegrity.rootDigest = baseline.rootDigest;
  syncInspectionHeaders(h);
}
function rewriteRecoveryRecord(h, index, mutate) {
  const record = h.recoveryRecords[index]; mutate(record.data);
  const file = h.addFile(record.entry.privateCopy, record.data);
  record.entry.sha256 = sha256(file.bytes); record.entry.bytes = file.bytes.length;
  if (record.entry.stage === 'final-state') h.historicalChild.recovery.sha256 = record.entry.sha256;
  syncInspectionHeaders(h);
}

await check('inspect original incident constants exactly match independent frozen pins and replacement stays within one declaration', () => {
  assert(same(originalIncident, expectedIncident));
  assert.equal(modeledStateSource.replace('const inspectionIncident = contractIncident;', incidentDeclaration), stateSource);
  assert(driverSource.includes('await runRetainedIdentityInspection()'));
  assert(driverSource.includes('else try {') && driverSource.includes('await run()'));
});
for (const origin of ['old', 'changed', 'unknown']) {
  await check(`actual inspect reads ${origin} password state without authentication cleanup or ordinary PASS`, async () => {
    const h = inspectionFixture(successfulModel, { mutate(value) {
      if (origin !== 'old') {
        value.currentIdentity.users[0].password_hash = value.encode(origin === 'changed'
          ? value.firstHistory.suppliedCredentials.changedPassword : 'unattributed-modeled-password');
        value.currentIdentity.users[0].version = 3; value.currentIdentity.users[0].session_generation = 1;
        value.currentIdentity.users[0].active_session_token = null; value.currentIdentity.users[0].active_session_started_at = null;
        value.currentIdentity.scopes = [];
      }
    } });
    const before = clone(h.currentIdentity); await runTop(h); assertInspectionIsolation(h);
    assert.equal(h.report.ok, true); assert.equal(h.process.exitCode, 0);
    assert.equal(h.historicalChild.cleanupEvidence.requestOutcomeUncertain, true);
    assert.equal(h.snapshotReads, 1); assert.equal(h.activityReads, 1); assert(same(h.currentIdentity, before));
    assert.equal(h.report.summary.passwordOrigin.classification, origin);
    assert.equal(h.report.summary.ordinaryServerFenceProven, false); assert.equal(h.report.summary.deletionAuthorized, false);
    assert.equal(h.report.activityDiagnostic.provesRequestCompletion, false);
    const raw = h.fileNodes.get(h.report.privateEvidence.path);
    assert(raw && h.report.privateEvidence.path.startsWith('/tmp/jdy-a210-r13-inspect-'));
    assert.equal(raw.mode & 0o7777, 0o600); assert.equal(sha256(raw.bytes), h.report.privateEvidence.sha256);
    assert(same(JSON.parse(raw.bytes).snapshot, before), 'complete raw rows belong only to private artifact');
    const publicWrites = h.fileWrites.filter(row => row.path.includes('/verification/'));
    assert.equal(publicWrites.length, 2); assert.equal(publicWrites[0].bytes.toString(), publicWrites[1].bytes.toString());
    assert.equal(publicWrites[0].bytes.toString().trimEnd(), h.consoleBytes);
  });
}


const inspectionRefusals = [
  ['capture selector missing', { mutate(h) { delete h.process.env.JDY_A196_INSPECT_CAPTURE_DIR; } }, /explicit frozen inspection/],
  ['run selector missing', { mutate(h) { delete h.process.env.JDY_A196_INSPECT_RUN_ID; } }, /explicit frozen inspection/],
  ['capture traversal', { mutate(h) { h.process.env.JDY_A196_INSPECT_CAPTURE_DIR += '/../other'; } }, /explicit frozen inspection/],
  ['another run id', { mutate(h) { h.process.env.JDY_A196_INSPECT_RUN_ID = 'ef'.repeat(16); } }, /explicit frozen inspection/],
  ['wrong capture owner', { mutate(h) { h.fileNodes.get(h.captureDirectory).uid = 502; } }, /directory owner/],
  ['publicly readable directory', { mutate(h) { h.fileNodes.get(h.captureDirectory).mode = 0o040755; } }, /directory owner/],
  ['symlink recovery directory', { mutate(h) { h.fileNodes.get(h.captureDirectory + '/recovery').symlink = true; } }, /directory owner/],
  ['wrong input owner', { mutate(h) { h.fileNodes.get(h.captureDirectory + '/runner.json').uid = 502; } }, /file owner/],
  ['publicly readable input', { mutate(h) { h.fileNodes.get(h.captureDirectory + '/runner.json').mode = 0o100644; } }, /file owner/],
  ['hardlinked input', { mutate(h) { h.fileNodes.get(h.captureDirectory + '/runner.json').nlink = 2; } }, /file owner/],
  ['symlink input', { mutate(h) { h.fileNodes.get(h.captureDirectory + '/runner.json').symlink = true; } }, /file owner/],
  ['input changes during descriptor read', { fstatDrift: 'runner.json' }, /changed during read/],
  ['pinned parent bytes modified', { mutate(h) { h.historicalRunner.results[0].status = 0; h.writeCapture(); } }, /original capture digest/],
  ['recovery bytes modified', { mutate(h) { h.fileNodes.get(h.inventory[5].privateCopy).bytes = Buffer.from('{}\n'); } }, /recovery source binding/],
  ['trusted parent run mismatch', { beforeTrust(h) { h.historicalRunner.runId = 'ef'.repeat(16); h.writeCapture(); } }, /parent run identity/],
  ['trusted stdout mismatch', { beforeTrust(h) { h.historicalRunner.results[0].stdoutTail += ' '; h.writeCapture(); } }, /child receipt/],
  ['trusted tenant mismatch', { beforeTrust(h) { h.historicalRunner.preflight.tenant.code = 'OTHER'; h.writeCapture(); } }, /runtime provenance/],
  ['trusted source SHA mismatch', { beforeTrust(h) { h.historicalBaseline.baseline.entries[0].sha256 = '56'.repeat(32); rehashInspectionBaseline(h); } }, /frozen source/],
  ['trusted baseline root digest mismatch', { beforeTrust(h) { h.historicalBaseline.baseline.rootDigest = '56'.repeat(32); h.writeCapture(); } }, /baseline digest/],
  ['trusted child token mismatch', { beforeTrust(h) { h.historicalChild.token = 'ef'.repeat(8); syncInspectionHeaders(h); } }, /retained child identity/],
  ['trusted child no longer unknown', { beforeTrust(h) { h.historicalChild.cleanupEvidence.requestOutcomeUncertain = false; syncInspectionHeaders(h); } }, /retained child identity/],
  ['trusted child completion out of entry bounds', { beforeTrust(h) { h.historicalChild.generatedAt = '2099-01-01T00:00:00.000Z'; syncInspectionHeaders(h); } }, /timestamps inconsistent/],
  ['trusted inventory missing record', { beforeTrust(h) { h.inventory.pop(); h.writeCapture(); } }, /inventory incomplete/],
  ['trusted recovery path escapes capture', { beforeTrust(h) { h.inventory[5].privateCopy = '/tmp/other.json'; h.writeCapture(); } }, /recovery path/],
  ['trusted record belongs to another token', { beforeTrust(h) { rewriteRecoveryRecord(h, 5, record => { record.token = 'ef'.repeat(8); }); } }, /recovery source binding/],
  ['trusted confirmed user source drifts', { beforeTrust(h) { rewriteRecoveryRecord(h, h.recoveryRecords.length - 1, record => { record.userId = uuid(8401); }); } }, /confirmed source facts/],
  ['trusted final snapshot claims known state', { beforeTrust(h) { rewriteRecoveryRecord(h, h.recoveryRecords.length - 1, record => { record.requestOutcomeUncertain = false; }); } }, /execution prefix/]
];
for (const [name, options, reason] of inspectionRefusals) {
  await check(`actual inspect refuses ${name} before any SQL`, async () => {
    const h = inspectionFixture(successfulModel, options); await runTop(h); failed(h); assertInspectionIsolation(h);
    assert.equal(h.statements.length, 0); assert.match(h.report.failure.message, reason);
    assert(h.mutationHit || h.fstatDriftHit, 'each negative input mutation must be reached');
  });
}
for (const [name, mutate] of [
  ['postflight', parent => { parent.postflight.ok = false; }],
  ['auxiliary fixture', parent => { parent.auxiliaryFixtures.closed = false; }],
  ['process', parent => { parent.processOwnership.complete = false; }],
  ['Docker lease', parent => { parent.dockerLeaseClosure.complete = false; }],
  ['source integrity', parent => { parent.executionIntegrity.complete = false; }],
  ['secret residue', parent => { parent.secretScan.residueFree = false; }],
  ['lock release', parent => { parent.suiteLock.releaseCommitted = false; }],
  ['suite identity', parent => { parent.suiteIdentity.cleanup.closed = false; }],
  ['suite runtime access', parent => { parent.suiteIdentity.cleanup.runtimeAccessCleaned = false; }]
]) {
  await check(`actual inspect requires historical ${name} closure before SQL`, async () => {
    const h = inspectionFixture(successfulModel, { beforeTrust(value) { mutate(value.historicalRunner); value.writeCapture(); } });
    await runTop(h); failed(h); assertInspectionIsolation(h); assert.equal(h.statements.length, 0);
    assert.equal(h.mutationHit, true); assert.match(h.report.failure.message, /framework closure missing/);
  });
}
await check('actual inspect metadata CAS refuses current catalog drift without returning a successful snapshot', async () => {
  const h = inspectionFixture(successfulModel, { mutate(value) { value.currentMetadata.schemaOid = '99999'; } });
  await runTop(h); failed(h); assertInspectionIsolation(h);
  assert.equal(h.modelRefusalHit, true); assert.equal(h.snapshotReads, 1); assert.equal(h.activityReads, 0);
  assert.equal(h.report.privateEvidence, undefined); assert.equal(h.report.summary, undefined);
});
for (const name of ['inspect:read', 'inspect:sql', 'inspect:write']) {
  await check(`actual inspect reached ${name} failure never publishes a successful diagnostic`, async () => {
    const h = inspectionFixture(successfulModel, { fail: name }); await runTop(h); failed(h); assertInspectionIsolation(h);
    assert.equal(h.injectionHit, true);
  });
}

function assertRecoveryIsolation(h) {
  assert.equal(h.report.mode, 'retained-identity-recovery');
  assert.equal(h.report.originalRunRemainsFailed, true); assert.equal(h.report.originalUnknownRetained, true);
  assert.equal(h.report.businessComplete, undefined); assert.equal(h.report.cleanup, undefined);
  assert.deepEqual(h.forbiddenCalls, []); assert.equal(h.createCalls, 0); assert.equal(h.probeCalls, 0);
  assert.equal(h.openHandles, 0); assert.equal(h.historicalChild.ok, false); assert.equal(h.historicalChild.cleanup, false);
  assert.equal(h.historicalChild.cleanupEvidence.requestOutcomeUncertain, true);
  assert(h.deleteCalls <= 1, 'unknown SQL outcomes must never be retried');
  for (const [filename, digest] of h.inputDigests) assert.equal(sha256(h.fileNodes.get(filename).bytes), digest,
    'recovery must not rewrite or delete historical source or current runtime evidence');
  for (const secret of [...Object.values(h.firstHistory.suppliedCredentials),
    h.firstHistory.creationSnapshot.users[0].password_hash, h.expectedIdentity.users[0].password_hash,
    ...h.firstHistory.sessions.map(row => row.cookie)]) assert(!JSON.stringify(h.report).includes(secret));
  assert(!JSON.stringify(h.report).includes('private-sql-argv'));
}
function assertRecoveryFailed(h, { deleted = false, postWrite = false } = {}) {
  assertRecoveryIsolation(h); assert.equal(h.report.ok, false); assert.equal(h.process.exitCode, 1);
  assert(h.report.failure || h.report.persistenceFailure || h.report.outputFailure, 'actual safe failed phase is retained');
  if (!postWrite) assert.equal(h.report.recoveryRequired, true);
  if (!deleted) { assert.equal(h.deleteCalls, 0); assert.equal(h.commits, 0); assert.equal(h.report.identityRemoved, false); }
}

await check('recovery pins independently match the real seven receipts and only two trusted declarations are replaced', () => {
  assert(same(originalRecoveryIncident, expectedRecoveryIncident));
  assert.equal(recoveryStateSource.replace('const recoveryIncident = contractRecoveryIncident;', recoveryDeclaration)
    .replace('const inspectionIncident = contractIncident;', incidentDeclaration), stateSource);
  assert(driverSource.includes('await runRetainedIdentityRecovery()'));
  assert(driverSource.indexOf('await runRetainedIdentityRecovery()') < driverSource.indexOf('await runRetainedIdentityInspection()'));
  for (const name of ['loadRecoveryEvidence', 'validateRecoverySnapshot', 'verifyRecoveryRedis', 'persistIncidentRecovery',
    'requireEmptyRecoverySnapshot', 'runRetainedIdentityRecovery']) assert(functionNames.includes(name));
});
await check('actual recovery deletes exactly the reviewed 2 logs 1 grant 1 role 1 user and zero scopes after all provenance and Redis proofs', async () => {
  const h = recoveryFixture(successfulModel); await runTop(h); assertRecoveryIsolation(h);
  assert.equal(h.report.ok, true); assert.equal(h.process.exitCode, 0); assert.equal(h.report.recoveryRequired, false);
  assert.equal(h.report.identityRemoved, true); assert.equal(h.report.deleteAttempted, true); assert.equal(h.report.commitOutcome, 'acknowledged');
  assert.equal(h.snapshotReads, 2); assert.equal(h.deleteCalls, 1); assert.equal(h.commits, 1);
  assert.equal(h.redisProofReads, 2); assert.equal(h.redisInvariantReads, 1);
  assert.deepEqual(h.report.deletedFacts, { userIds: [h.firstHistory.userId], grantIds: h.expectedIdentity.grants.map(row => row.id),
    roles: h.expectedIdentity.roles, logIds: h.expectedIdentity.logs.map(row => row.id), scopeCount: 0 });
  assert(Object.values(h.currentIdentity).every(value => Array.isArray(value) ? value.length === 0 : Object.values(value).every(rows => rows.length === 0)));
  before(h.events, 'recovery:write:intent', 'recovery:locked-read');
  before(h.events, 'recovery:redis-proof', 'recovery:redis-current');
  before(h.events, 'recovery:redis-current', 'recovery:write:before-delete');
  before(h.events, 'recovery:write:before-delete', 'recovery:delete-before');
  before(h.events, 'recovery:delete-committed', 'recovery:write:final-state');
  assert.equal(h.report.privateEvidence.stages.length, 3);
  for (const receipt of h.report.privateEvidence.stages) {
    const node = h.fileNodes.get(receipt.path); assert(node); assert.equal(node.mode & 0o7777, 0o600);
    assert.equal(sha256(node.bytes), receipt.sha256); assert.equal(node.bytes.length, receipt.bytes);
  }
  const publicWrites = h.fileWrites.filter(row => row.path.includes('/verification/'));
  assert.equal(publicWrites.length, 2); assert.equal(publicWrites[0].bytes.toString(), publicWrites[1].bytes.toString());
  assert.equal(publicWrites[0].bytes.toString().trimEnd(), h.consoleBytes);
});

for (const [name, mutate] of [
  ['empty recovery selector', h => { h.process.env.JDY_A196_RECOVER_RUN_ID = ''; }],
  ['wrong recovery selector', h => { h.process.env.JDY_A196_RECOVER_RUN_ID = 'ff'.repeat(16); }],
  ['simultaneous inspect selector', h => { h.process.env.JDY_A196_INSPECT_RUN_ID = h.sourceRunId; }],
  ['simultaneous inspect directory', h => { h.process.env.JDY_A196_INSPECT_CAPTURE_DIR = h.captureDirectory; }]
]) {
  await check(`actual recovery rejects ${name} without falling through to normal or inspect`, async () => {
    const h = recoveryFixture(successfulModel, { mutate }); await runTop(h); assertRecoveryFailed(h);
    assert.equal(h.mutationHit, true); assert.equal(h.statements.length, 0); assert.equal(h.redisProofReads, 0);
    assert.match(h.report.failure.message, /single exact incident selector/);
  });
}
for (const name of Object.keys(expectedRecoveryIncident.files)) {
  await check(`actual recovery rejects modified pinned ${name} bytes before SQL`, async () => {
    const h = recoveryFixture(successfulModel, { mutate(value) { value.fileNodes.get(value.receiptPaths[name]).bytes = Buffer.from('{}\n'); } });
    await runTop(h); assertRecoveryFailed(h); assert.equal(h.mutationHit, true); assert.equal(h.statements.length, 0);
    assert.match(h.report.failure.message, /pinned evidence changed/);
  });
}
for (const [name, mutate, expectedMessage] of [
  ['receipt owner', h => { h.fileNodes.get(h.receiptPaths.inspectionSnapshot).uid = 502; }, 'A196 inspection file owner permissions or size invalid'],
  ['receipt permissions', h => { h.fileNodes.get(h.receiptPaths.inspectionSnapshot).mode = 0o100644; }, 'A196 inspection file owner permissions or size invalid'],
  ['receipt symlink', h => { h.fileNodes.get(h.receiptPaths.inspectionSnapshot).symlink = true; }, 'A196 inspection file owner permissions or size invalid'],
  ['receipt hardlink', h => { h.fileNodes.get(h.receiptPaths.inspectionSnapshot).nlink = 2; }, 'A196 inspection file owner permissions or size invalid'],
  ['receipt directory owner', h => { h.fileNodes.get(path.dirname(h.receiptPaths.quiescence)).uid = 502; }, 'A196 inspection directory owner or permissions invalid'],
  ['current application bytes', h => { h.fileNodes.get(h.currentApplicationPath).bytes = Buffer.from('{}\n'); }, 'A196 recovery current application or runtime identity changed'],
  ['current runtime bytes', h => { h.fileNodes.get(h.currentRuntimePath).bytes = Buffer.from('{}\n'); }, 'A196 recovery current application or runtime identity changed']
]) {
  await check(`actual recovery refuses ${name} drift before SQL`, async () => {
    const h = recoveryFixture(successfulModel, { mutate }); await runTop(h); assertRecoveryFailed(h);
    assert.equal(h.mutationHit, true); assert.equal(h.statements.length, 0);
    assert.equal(h.report.failure.message, expectedMessage);
  });
}
for (const [name, mutate] of [
  ['inspection postflight', row => { row.postflight.ok = false; }],
  ['inspection auxiliary fixtures', row => { row.auxiliaryFixtures.closed = false; }],
  ['inspection process ownership', row => { row.processOwnership.complete = false; }],
  ['inspection Docker lease', row => { row.dockerLeaseClosure.complete = false; }],
  ['inspection source integrity', row => { row.executionIntegrity.complete = false; }],
  ['inspection secret scan', row => { row.secretScan.ok = false; }],
  ['inspection secret residue', row => { row.secretScan.residueFree = false; }],
  ['inspection lock preparation', row => { row.suiteLock.releasePrepared = false; }],
  ['inspection lock release', row => { row.suiteLock.releaseCommitted = false; }],
  ['inspection suite closure', row => { row.suiteIdentity.cleanup.closed = false; }],
  ['inspection runtime cleanup', row => { row.suiteIdentity.cleanup.runtimeAccessCleaned = false; }]
]) {
  await check(`actual recovery requires ${name} from the pinned parent`, async () => {
    const h = recoveryFixture(successfulModel, { beforeTrust(value) { mutate(value.receipts.inspectionRunner); value.writeReceiptCorpus(); } });
    await runTop(h); assertRecoveryFailed(h); assert.equal(h.mutationHit, true); assert.equal(h.statements.length, 0);
    assert.match(h.report.failure.message, /inspection parent identity or closure/);
  });
}
for (const [name, mutate, reason] of [
  ['wrong inspection run', h => { h.receipts.inspectionRunner.runId = 'fe'.repeat(16); }, /parent identity/],
  ['wrong child token', h => { h.receipts.inspectionChild.inspectionToken = 'fe'.repeat(8); }, /child binding/],
  ['wrong reviewed source SHA', h => { h.receipts.inspectionBinding.scriptSha256 = 'fe'.repeat(32); }, /execution binding/],
  ['unverified signed ledger', h => { h.receipts.inspectionBinding.ledger.signatureChainVerified = false; }, /execution binding/],
  ['unexpected ledger tool', h => { h.receipts.inspectionBinding.ledger.tools.redis = 1; }, /execution binding/],
  ['snapshot target changed', h => { h.receipts.inspectionSnapshot.target.userId = uuid(9000); }, /snapshot binding/],
  ['invalid inspection chronology', h => { h.receipts.inspectionChild.generatedAt = '2099-01-01T00:00:00.000Z'; }, /chronology/],
  ['quiescence unsuccessful step', h => { h.receipts.quiescence.steps[0].exitCode = 1; }, /quiescence or runtime/],
  ['quiescence health fingerprint', h => { h.receipts.quiescence.health.fingerprint = 'fe'.repeat(32); }, /quiescence or runtime/],
  ['quiescence runtime not unchanged', h => { h.receipts.quiescence.runtimeStateBytesUnchanged = false; }, /quiescence or runtime/],
  ['old backend PID reused', h => { h.receipts.quiescence.oldApplications.backend.pid = h.receipts.newApplicationState.applications.backend.identity.pid; }, /producer identity/],
  ['old frontend PGID reused', h => { h.receipts.quiescence.oldApplications.frontend.pgid = h.receipts.newApplicationState.applications.frontend.identity.pgid; }, /producer identity/],
  ['old backend nonce reused', h => { h.receipts.quiescence.oldApplications.backend.nonce = h.receipts.newApplicationState.applications.backend.nonce; }, /producer identity/],
  ['reviewed summary changed', h => { h.receipts.inspectionChild.summary.version = 9; }, /reviewed summary/]
]) {
  await check(`actual recovery refuses trusted malformed ${name} evidence before SQL`, async () => {
    const h = recoveryFixture(successfulModel, { beforeTrust(value) { mutate(value); value.writeReceiptCorpus(); } });
    await runTop(h); assertRecoveryFailed(h); assert.equal(h.mutationHit, true); assert.equal(h.statements.length, 0);
    assert.match(h.report.failure.message, reason);
  });
}
for (const field of ['allRegisteredGroupsAbsent', 'allOriginalPidsAbsent', 'ports8080And5173Free', 'oldMarkerAbsent']) {
  await check(`actual recovery requires quiescence ${field} evidence before any SQL`, async () => {
    const h = recoveryFixture(successfulModel, { beforeTrust(value) { value.receipts.quiescence.oldProducerExit[field] = false; value.writeReceiptCorpus(); } });
    await runTop(h); assertRecoveryFailed(h); assert.equal(h.mutationHit, true); assert.equal(h.statements.length, 0);
    assert.match(h.report.failure.message, /quiescence or runtime/);
  });
}
await check('actual recovery checks the exact last 4000 stdout characters rather than trusting the child SHA alone', async () => {
  const h = recoveryFixture(successfulModel, { beforeTrust(value) {
    value.receipts.inspectionRunner.results[0].stdoutTail += ' ';
    value.addFile(value.receiptPaths.inspectionRunner, value.receipts.inspectionRunner);
  } });
  await runTop(h); assertRecoveryFailed(h); assert.equal(h.statements.length, 0); assert.match(h.report.failure.message, /child binding/);
});
await check('actual recovery rechecks the original failed-run framework closure before inspecting new recovery receipts', async () => {
  const h = recoveryFixture(successfulModel, { originalBeforeTrust(value) { value.historicalRunner.processOwnership.complete = false; value.writeCapture(); } });
  await runTop(h); assertRecoveryFailed(h); assert.equal(h.statements.length, 0); assert.match(h.report.failure.message, /framework closure missing/);
});

for (const [name, mutate, reason] of [
  ['immutable user field changed', (snapshot) => { snapshot.users[0].display_name += '-other'; }, /outside the reviewed password/],
  ['user whole-row field omitted', snapshot => { delete snapshot.users[0].enabled; }, /outside the reviewed password/],
  ['wrong generation', snapshot => { snapshot.users[0].session_generation = 2; }, /outside the reviewed password/],
  ['wrong hash source', (snapshot, h) => { snapshot.users[0].password_hash = h.encode(h.firstHistory.suppliedCredentials.resetPassword); }, /credential source/],
  ['same-count role replacement', snapshot => { snapshot.roles[0].role_id = uuid(9300); }, /role grant or scope/],
  ['same-count grant replacement', snapshot => { snapshot.grants[0].id = uuid(9300); }, /role grant or scope/],
  ['new scope', (snapshot, h) => { snapshot.scopes.push(clone(h.firstHistory.latestSnapshot.scopes[0])); }, /role grant or scope/],
  ['known LOGIN full row changed', snapshot => { snapshot.logs[0].failure_reason = 'unexpected'; }, /exact login change/],
  ['known LOGIN UUID replaced', snapshot => { snapshot.logs[0].id = uuid(9300); }, /exact login change/],
  ['CHANGE log platform data changed', snapshot => { snapshot.logs[1].account_set_code = null; }, /exact login change/],
  ['CHANGE log omitted', snapshot => { snapshot.logs.pop(); }, /exact login change/],
  ['extra log', snapshot => { snapshot.logs.push({ ...snapshot.logs[1], id: uuid(9300) }); }, /exact login change/],
  ['original admin CREATE remains', (snapshot, h) => { snapshot.logs.push(clone(h.firstHistory.creationSnapshot.logs[0])); }, /exact login change/],
  ['unknown external reference', snapshot => { Object.values(snapshot.references)[0].push({ id: uuid(9300) }); }, /unknown identity fact set/],
  ['external reference category omitted', snapshot => { delete snapshot.references[Object.keys(snapshot.references)[0]]; }, /unknown identity fact set/]
]) {
  await check(`actual recovery refuses pinned snapshot with ${name}`, async () => {
    const h = recoveryFixture(successfulModel, { beforeTrust(value) {
      mutate(value.receipts.inspectionSnapshot.snapshot, value); value.writeReceiptCorpus();
    } });
    await runTop(h); assertRecoveryFailed(h); assert.equal(h.mutationHit, true); assert.equal(h.statements.length, 0);
    assert.match(h.report.failure.message, reason);
  });
}
await check('actual recovery requires original adminClosed to account for the sole absent CREATE_USER log', async () => {
  const h = recoveryFixture(successfulModel, { originalBeforeTrust(value) {
    value.historicalChild.cleanupEvidence.adminClosed = false; syncInspectionHeaders(value);
  } });
  await runTop(h); assertRecoveryFailed(h); assert.equal(h.statements.length, 0);
  assert.match(h.report.failure.message, /missing creation log/);
});
await check('actual recovery requires the original session Redis snapshot and final released proof', async () => {
  const h = recoveryFixture(successfulModel, { originalBeforeTrust(value) {
    rewriteRecoveryRecord(value, value.recoveryRecords.length - 1, record => { record.sessions[0].released = false; });
  } });
  await runTop(h); assertRecoveryFailed(h); assert.equal(h.snapshotReads, 1); assert.equal(h.redisProofReads, 0);
  assert.match(h.report.failure.message, /release proof incomplete/);
});

for (const [name, mutate] of [
  ['whole current user row', h => { h.currentIdentity.users[0].failed_login_count = 1; }],
  ['same-count current grant row', h => { h.currentIdentity.grants[0].id = uuid(9300); }],
  ['current additional fact', h => { h.currentIdentity.logs.push({ ...h.currentIdentity.logs[0], id: uuid(9300) }); }]
]) {
  await check(`actual recovery refuses ${name} drift instead of adopting readback`, async () => {
    const h = recoveryFixture(successfulModel, { mutate }); await runTop(h); assertRecoveryFailed(h);
    assert.equal(h.mutationHit, true); assert.equal(h.snapshotReads, 1); assert.equal(h.redisProofReads, 0);
    assert.match(h.report.failure.message, /current full snapshot differs/);
  });
}
await check('actual recovery frozen catalog CAS refuses a new metadata identity before deletion', async () => {
  const h = recoveryFixture(successfulModel, { mutate(value) { value.currentMetadata.databaseOid = '99999'; } });
  await runTop(h); assertRecoveryFailed(h); assert.equal(h.modelRefusalHit, true); assert.equal(h.snapshotReads, 1);
});
for (const [name, options] of [
  ['original proof key or member residue', { redisProofResidue: 1 }],
  ['current primary session', { redisPrimary: true }], ['current related key', { redisRelated: true }],
  ['current expiration membership', { redisMembers: true }], ['current scope', { redisScope: true }],
  ['current active token', { redisActive: true }]
]) {
  await check(`actual recovery refuses ${name} before delete`, async () => {
    const h = recoveryFixture(successfulModel, options); await runTop(h); assertRecoveryFailed(h);
    assert.equal(h.snapshotReads, 1); assert.equal(h.redisProofReads, 1);
    assert.equal(h.redisInvariantReads, options.redisProofResidue ? 0 : 1);
    assert.match(h.report.failure.message, /Redis|scope/);
  });
}
for (const [name, mutate] of [
  ['whole-row CAS', h => { h.currentIdentity.users[0].display_name += ' raced'; }],
  ['same-count collection CAS', h => { h.currentIdentity.grants[0].id = uuid(9500); }],
  ['external collection CAS', h => { Object.values(h.currentIdentity.references)[0].push({ id: uuid(9500) }); }],
  ['catalog CAS', h => { h.currentMetadata.tables[0].oid = '99999'; }]
]) {
  await check(`actual cleanup builder carries ${name} and propagates its modeled SQL refusal`, async () => {
    const h = recoveryFixture(successfulModel, { beforeDelete: mutate }); await runTop(h); assertRecoveryFailed(h, { deleted: true });
    assert.equal(h.deleteCalls, 1); assert.equal(h.commits, 0); assert.equal(h.modelRefusalHit, true); assert.equal(h.mutationHit, true);
    assert.equal(h.report.identityRemoved, false); assert.equal(h.report.commitOutcome, 'unknown'); assert.equal(h.snapshotReads, 1);
  });
}
for (const [name, options, deletes, commits] of [
  ['source receipt read fails', { fail: 'inspect:read' }, 0, 0],
  ['private directory creation fails', { fail: 'inspect:mkdir' }, 0, 0],
  ['private intent cannot be saved', { fail: 'recovery:write:intent' }, 0, 0],
  ['private before-delete cannot be saved', { fail: 'recovery:write:before-delete' }, 0, 0],
  ['locked pre-read fails', { fail: 'recovery:locked-read' }, 0, 0],
  ['original proof read fails', { fail: 'recovery:redis-proof' }, 0, 0],
  ['current Redis read fails', { fail: 'recovery:redis-current' }, 0, 0],
  ['SQL fails before commit', { fail: 'recovery:delete-before' }, 1, 0],
  ['SQL acknowledgement lost after commit', { fail: 'recovery:delete-committed' }, 1, 1],
  ['post-delete read fails', { fail: 'recovery:locked-read', occurrence: 2 }, 1, 1],
  ['post-delete proof read fails', { fail: 'recovery:redis-proof', occurrence: 2 }, 1, 1],
  ['final private receipt cannot be saved', { fail: 'recovery:write:final-state' }, 1, 1],
  ['public output fails', { fail: 'recovery:write:public' }, 1, 1]
]) {
  await check(`actual recovery ${name} preserves failed outcome without a second deletion`, async () => {
    const h = recoveryFixture(successfulModel, options); await runTop(h);
    assertRecoveryFailed(h, { deleted: deletes > 0, postWrite: options.fail === 'recovery:write:public' });
    assert.equal(h.injectionHit, true); assert.equal(h.deleteCalls, deletes); assert.equal(h.commits, commits);
    if (options.fail === 'recovery:delete-committed') {
      assert.equal(h.report.commitOutcome, 'unknown'); assert.equal(h.report.identityRemoved, false);
      assert.equal(h.snapshotReads, 1); assert.equal(h.currentIdentity.users.length, 0);
      const final = h.fileWrites.find(row => /final-state\.json$/.test(row.path));
      assert(final && JSON.parse(final.bytes).recovery.commitOutcome === 'unknown');
    }
    if (options.fail === 'recovery:write:final-state') assert(h.report.persistenceFailure);
  });
}
for (const [name, afterDelete] of [
  ['new grant anchor', h => { h.currentIdentity.grants.push(clone(h.expectedIdentity.grants[0])); }],
  ['retired CREATE log anchor', h => { h.currentIdentity.logs.push(clone(h.firstHistory.creationSnapshot.logs[0])); }],
  ['external reference anchor', h => { Object.values(h.currentIdentity.references)[0].push({ id: uuid(9600) }); }]
]) {
  await check(`actual post-delete proof rejects remaining ${name}`, async () => {
    const h = recoveryFixture(successfulModel, { afterDelete }); await runTop(h); assertRecoveryFailed(h, { deleted: true });
    assert.equal(h.mutationHit, true); assert.equal(h.commits, 1); assert.equal(h.snapshotReads, 2);
    assert.equal(h.report.identityRemoved, false); assert.match(h.report.failure.message, /anchored identity facts remain/);
  });
}
await check('actual post-delete Redis proof residue prevents recovery closure', async () => {
  const h = recoveryFixture(successfulModel, { redisProofResidue: 2 }); await runTop(h); assertRecoveryFailed(h, { deleted: true });
  assert.equal(h.commits, 1); assert.equal(h.redisProofReads, 2); assert.equal(h.redisInvariantReads, 1);
  assert.equal(h.report.identityRemoved, false); assert.match(h.report.failure.message, /original Redis session residue/);
});

// The previous normal/inspection/recovery matrix remains an independent prefix.
assert.equal(cases.length, 279, 'all 279 previously accepted cases remain present before new normal ordering cases');
async function flushBrowserModel() {
  for (let index = 0; index < 24; index += 1) await Promise.resolve();
}
function assertBrowserDiagnosticProjection(h) {
  const diagnostic = h.state().browserDiagnostics;
  if (h.report) assert(same(h.report.browserDiagnostics, diagnostic), 'the public report contains the checked safe projection');
  assert.deepEqual(Object.keys(diagnostic).sort(), ['phase', 'phases', 'requests', 'observers', 'failures', 'truncated', 'drainFailed'].sort());
  assert(diagnostic.phases.length <= 128 && diagnostic.failures.length <= 128 && diagnostic.requests.length <= 256);
  const rowKeys = new Set(['id', 'origin', 'route', 'method', 'requestedAt', 'responseSeen', 'terminalSeen', 'bodyState', 'applied', 'failed',
    'status', 'headersAt', 'terminalFailed', 'terminalAt', 'bodyStartedAt', 'bodyCompletedAt', 'appliedAt', 'failureCode']);
  for (const row of diagnostic.requests) {
    assert(Object.keys(row).every(key => rowKeys.has(key)), 'diagnostic row publishes only explicitly allowed transport metadata');
    assert(['api', 'frontend'].includes(row.origin));
    assert(['login', 'password', 'logout', 'session', 'account-sets', 'managed-users', 'other-api'].includes(row.route));
    assert(['GET', 'HEAD', 'OPTIONS', 'POST', 'PUT', 'PATCH', 'DELETE', 'OTHER'].includes(row.method));
  }
  for (const row of diagnostic.failures) {
    assert.deepEqual(Object.keys(row).sort(), ['capturedAt', 'phase', 'requestId', 'code'].sort());
    assert.match(row.code, /^A196_[A-Z_]+$/);
  }
  for (const row of diagnostic.observers) {
    assert(Object.keys(row).every(key => ['event', 'afterRequestId', 'registeredAt', 'state', 'requestId', 'status', 'headersAt'].includes(key)));
    assert(['change', 'logout'].includes(row.event)); assert(['waiting', 'headers', 'failed'].includes(row.state));
  }
  for (const row of diagnostic.phases) assert.deepEqual(Object.keys(row).sort(), ['at', 'phase']);
}
function releaseWireBody(wire) {
  assert(wire.bodyGate && !wire.bodyReleased); wire.bodyReleased = true; wire.bodyGate.resolve();
}
for (const origin of ['http://127.0.0.1:5173', 'http://127.0.0.1:8080']) {
  await check(`actual ordered browser tracker defers completed automatic logout behind held password body at ${origin}`, async () => {
    const h = fixture({ browserOrigin: origin, holdBrowserBody: '/api/system/password', async afterAutomaticLogout(value) {
      const change = value.wires.find(wire => wire.endpoint === '/api/system/password');
      const logout = value.wires.find(wire => wire.endpoint === '/api/system/logout');
      await flushBrowserModel(); value.orderingProbeHit = true;
      assert(change && logout); assert.equal(change.terminalSent, true); assert.equal(change.bodyRead, true);
      assert.equal(change.bodyCompleted, false); assert.equal(logout.bodyCompleted, true);
      assert.equal(value.state().expectedVersion, 2); assert.equal(value.state().expectedGeneration, 0);
      assert.equal(value.state().expectedActive, true); assert.equal(value.state().requestOutcomeUncertain, false);
      assert(value.state().browserRequests.has(change.request), 'network terminal must not discard a pending body record');
      assert.equal(value.deleteCalls, 0);
      let drained = false; const drain = value.methods.settleBrowserRequests().then(() => { drained = true; });
      await flushBrowserModel(); assert.equal(drained, false, 'drain cannot finish from headers or terminal alone');
      releaseWireBody(change); await drain;
      assert.equal(value.state().expectedVersion, 3); assert.equal(value.state().expectedGeneration, 1);
      assert.equal(value.state().expectedActive, false); assert.equal(value.state().requestOutcomeUncertain, false);
      assert.equal(value.state().expectedLogs.filter(row => row.action === 'CHANGE_OWN_PASSWORD').length, 1);
      assert.equal(value.state().pendingMutations.filter(row => row === 'change').length, 1);
    } });
    await runTop(h); assertBrowserDiagnosticProjection(h); assert.equal(h.orderingProbeHit, true); assert.equal(h.report.ok, true); assert.equal(h.report.cleanup, true);
    assert.equal(h.report.businessComplete, true); assert.equal(h.deleteCalls, 1); assert.equal(h.createCalls, 1);
    assert.equal(h.report.cleanupEvidence.exactLogIds.length, 7); assert.equal(h.screenshots.length, 2); noPublishedSecret(h);
    assert.equal(h.wires.filter(wire => wire.endpoint === '/api/system/password').length, 1);
    assert.equal(h.wires.filter(wire => wire.endpoint === '/api/system/logout').length, 1);
    assert.equal(h.events.filter(event => event.name === 'ui:arm-response').length, 2, 'both exact response observers must be armed');
  });
}
await check('actual credential queue is independent of a late GET while caller drain still waits for its body', async () => {
  const options = { holdBrowserBody: '/api/system/password', async afterAutomaticLogout(h) {
    const change = h.wires.find(wire => wire.endpoint === '/api/system/password');
    options.holdBrowserBody = '/api/system/account-sets/public';
    const read = await h.uiRequest('/api/system/account-sets/public', 'GET', null, () => ({ status: 200, text: '[]' }));
    releaseWireBody(change); await flushBrowserModel(); h.getOrderingProbeHit = true;
    assert.equal(read.bodyCompleted, false); assert(h.state().browserRequests.has(read.request));
    assert.equal(h.state().expectedVersion, 3); assert.equal(h.state().expectedGeneration, 1);
    assert.equal(h.state().requestOutcomeUncertain, false);
    let drained = false; const drain = h.methods.settleBrowserRequests().then(() => { drained = true; });
    await flushBrowserModel(); assert.equal(drained, false);
    releaseWireBody(read); await drain; assert.equal(h.state().expectedVersion, 3);
  } };
  const h = fixture(options); await runTop(h);
  assert.equal(h.getOrderingProbeHit, true); assert.equal(h.report.ok, true); assert.equal(h.report.cleanup, true);
  assert.equal(h.report.cleanupEvidence.exactLogIds.length, 7); assert.equal(h.deleteCalls, 1); noPublishedSecret(h);
});
for (const rejectBodyOnClose of [false, true]) {
  await check(`actual password body ${rejectBodyOnClose ? 'rejects' : 'completes'} only after browser close yet remains unknown and undeleted`, async () => {
    const secret = 'private-delayed-body-cause-do-not-publish';
    const h = fixture({ holdBrowserBody: '/api/system/password', timeoutWhileBodyHeld: true,
      releaseBodyOnClose: true, rejectBodyOnClose, privateDiagnosticSecret: secret });
    await runTop(h); retained(h); assertBrowserDiagnosticProjection(h); assert.equal(h.timeoutHit, true); assert.equal(h.bodyTimeoutHit, true); assert.equal(h.closeBodyReleaseHit, true);
    assert.equal(h.state().requestOutcomeUncertain, true); assert.equal(h.actor.cleanupCalls, 1);
    assert.equal(h.wires.filter(wire => wire.endpoint === '/api/system/password').length, 1);
    const change = h.wires.find(wire => wire.endpoint === '/api/system/password');
    assert.equal(change.bodyReleased, true); assert.equal(change.bodyCompleted, !rejectBodyOnClose);
    assert(h.state().browserDiagnostics.failures.some(row => row.code === 'A196_BODY_DRAIN_TIMEOUT'));
    assert(!JSON.stringify(h.report).includes(secret)); noPublishedSecret(h);
  });
}
for (const [name, configuration, code] of [
  ['requestfailed', { browserEventFault: 'failed' }, 'A196_BROWSER_REQUEST_FAILED'],
  ['terminal without response', { browserEventFault: 'missing-response' }, 'A196_BROWSER_RESPONSE_MISSING'],
  ['body native failure', { browserBodyFailure: true, privateDiagnosticSecret: 'private-body-cause' }, 'A196_BROWSER_BODY_FAILED'],
  ['5xx body', { browserApi500: true }, 'A196_BROWSER_BODY_FAILED'],
  ['browser close failure', { fail: 'browser:close' }, 'A196_BROWSER_CLOSE_FAILED']
]) {
  await check(`actual normal diagnostic distinguishes ${name} while preserving retained FAIL`, async () => {
    const h = fixture(configuration); await runTop(h); retained(h); assertBrowserDiagnosticProjection(h);
    assert(h.state().browserDiagnostics.failures.some(row => row.code === code));
    if (configuration.fail) assert.equal(h.injectionHit, true);
    if (configuration.browserEventFault) assert.equal(h.browserFaultHit, true);
    assert.equal(h.actor.cleanupCalls, 1); noPublishedSecret(h);
    if (configuration.privateDiagnosticSecret) {
      assert(!JSON.stringify(h.report).includes(configuration.privateDiagnosticSecret));
      assert(h.recovery.some(row => JSON.stringify(row.data.normalPrivateFailures).includes(configuration.privateDiagnosticSecret)));
    }
  });
}
await check('actual network terminal timeout is distinct from body timeout and stays unknown after eventual terminal completion', async () => {
  const h = fixture({ forceTimeout: true }); h.methods.trackBrowserContext(h.browserContext);
  const request = { url: () => 'http://127.0.0.1:5173/api/system/session?private-query=never-public', method: () => 'GET' };
  const response = { request: () => request, url: request.url, status: () => 200, async text() { return '{}'; } };
  h.emitBrowser('request', request); h.emitBrowser('response', response);
  await assert.rejects(h.methods.settleBrowserRequests(), error => error.code === 'A196_NETWORK_TERMINAL_TIMEOUT');
  assert.equal(h.timeoutHit, true); assert.equal(h.state().requestOutcomeUncertain, true);
  assert(h.state().browserRequests.has(request));
  h.emitBrowser('requestfinished', request); await flushBrowserModel();
  assert.equal(h.state().requestOutcomeUncertain, true); assert.equal(h.createCalls, 0); assert.equal(h.deleteCalls, 0);
  assert(!JSON.stringify(h.state().browserDiagnostics).includes('private-query'));
  assert(h.state().browserDiagnostics.failures.some(row => row.code === 'A196_NETWORK_TERMINAL_TIMEOUT'));
});
await check('actual exact header observers reject wrong origin method and path without claiming body completion', async () => {
  const h = fixture(); h.methods.trackBrowserContext(h.browserContext);
  const expected = h.methods.observeBrowserResponse(h.page, 'change');
  let completed = false; expected.then(() => { completed = true; }, () => {});
  const emit = async (url, method, finish = true) => {
    const request = { url: () => url, method: () => method, postDataJSON: () => ({ username: h.state().username }) };
    const response = { request: () => request, url: request.url, status: () => 200, async text() { return '{}'; } };
    h.emitBrowser('request', request); h.emitBrowser('response', response);
    if (finish) h.emitBrowser('requestfinished', request);
    await flushBrowserModel(); return request;
  };
  await emit('http://example.invalid/api/system/password', 'PUT');
  await emit('http://127.0.0.1:5173/api/system/password', 'GET');
  await emit('http://127.0.0.1:5173/api/system/not-password', 'GET');
  assert.equal(completed, false);
  const request = await emit('http://127.0.0.1:8080/api/system/password', 'PUT', false);
  const id = await expected; assert.equal(id, h.state().browserObservedRequests.get(request).id);
  assert.equal(h.state().browserObservedRequests.get(request).bodyState, 'pending', 'header observer does not claim terminal/body completion');
  h.emitBrowser('requestfailed', request); await flushBrowserModel();
  assert.equal(h.state().requestOutcomeUncertain, true); assert.equal(h.deleteCalls, 0);
});
for (const [event, code] of [['change', 'A196_PASSWORD_HEADERS_FAILED'], ['logout', 'A196_LOGOUT_HEADERS_FAILED']]) {
  await check(`actual ${event} header observer projects its native failure to the exact safe phase code`, async () => {
    const h = fixture(); h.methods.trackBrowserContext(h.browserContext);
    const pending = h.methods.observeBrowserResponse(h.page, event), secret = `private-${event}-header-native-cause`;
    assert.equal(h.responseWaiters.length, 1); h.responseWaiters[0].reject(new Error(secret));
    await assert.rejects(pending, error => {
      assert.equal(error.code, code); assert(!JSON.stringify(h.methods.safeError(error)).includes(secret)); return true;
    });
    await flushBrowserModel(); assert.equal(h.state().requestOutcomeUncertain, true);
    assert.equal(h.state().browserDiagnostics.observers[0].state, 'failed');
    assert(h.state().browserDiagnostics.failures.some(row => row.code === code));
    assert(JSON.stringify(h.state().normalPrivateFailures).includes(secret)); assertBrowserDiagnosticProjection(h);
    assert.equal(h.createCalls, 0); assert.equal(h.deleteCalls, 0);
  });
}
await check('actual phase diagnostics keep nested native causes private and publish only controlled code and phase', async () => {
  const h = fixture(); await h.methods.initializeFixtures();
  const secret = 'nested-native-diagnostic-secret', nested = new Error(secret);
  const raw = new AggregateError([nested], `${secret}-aggregate`, { cause: new Error(`${secret}-cause`) });
  h.methods.setNormalPhase('password-ui-message');
  const error = h.methods.recordNormalFailure(raw, 'A196_UI_PASSWORD_MESSAGE_FAILED', 12);
  assert.equal(error.code, 'A196_UI_PASSWORD_MESSAGE_FAILED');
  const publicProjection = JSON.stringify({ error: h.methods.safeError(error), diagnostics: h.state().browserDiagnostics });
  assert(!publicProjection.includes(secret));
  assert.equal(h.state().normalPrivateFailures.length, 1);
  assert(JSON.stringify(h.state().normalPrivateFailures).includes(`${secret}-cause`));
  assert(JSON.stringify(h.state().normalPrivateFailures).includes(`${secret}-aggregate`));
  await h.methods.persistRecovery('contract-private-diagnostic');
  const saved = h.recovery.find(row => row.data.stage === 'contract-private-diagnostic');
  assert(saved && saved.filename.startsWith('/tmp/jdy-a210-r13-'));
  assert(JSON.stringify(saved.data.normalPrivateFailures).includes(secret));
  await h.methods.cleanup(); assert.equal(h.state().result.cleanup, true); assert.equal(h.actor.cleanupCalls, 1);
});
await check('actual private diagnostic persistence failure blocks deletion even after transport has completed', async () => {
  const secret = 'native-ui-diagnostic-not-public';
  const h = fixture({ uiMessageError: true, privateDiagnosticSecret: secret, fail: 'persist:failure-before-cleanup' });
  await runTop(h); retained(h); assert.equal(h.uiMessageFaultHit, true); assert.equal(h.injectionHit, true);
  assert.equal(h.state().recoveryFailed, true); assert.equal(h.report.cleanupEvidence.recoveryFailed, true);
  assert.equal(h.report.failure.code, 'A196_UI_PASSWORD_MESSAGE_FAILED'); assert(h.report.diagnosticPersistenceFailure);
  assert.equal(h.actor.cleanupCalls, 1); assert(!JSON.stringify(h.report).includes(secret)); noPublishedSecret(h);
});

assert.equal(cases.length, 295, 'all original 279 prefix and 16 normal timing cases remain before second-incident additions');

await check('actual second-incident inspect verifies the complete canonical long child and all twelve ordered stages including failure-before-cleanup', async () => {
  const h = inspectionFixture(successfulModel);
  const raw = h.fileNodes.get(h.captureDirectory + '/current-child-result.json').bytes.toString();
  assert(raw.length > 4000); assert.equal(raw, JSON.stringify(h.historicalChild, null, 2) + '\n');
  assert.equal(h.historicalRunner.results[0].stdoutTail, raw.slice(-4000));
  assert.equal(h.inventory.length, 12); assert.deepEqual(h.inventory.map(row => row.stage), expectedIncident.recoveryStages);
  assert.equal(h.inventory[9].stage, 'failure-before-cleanup');
  await runTop(h); assertInspectionIsolation(h); assert.equal(h.report.ok, true);
  assert.equal(h.report.provenance.recovery.length, 12);
  assert.deepEqual(h.report.provenance.recovery.map(row => row.stage), expectedIncident.recoveryStages);
  assert.equal(h.report.provenance.sourceSha256, expectedIncident.sourceSha256);
  assert.equal(h.snapshotReads, 1); assert.equal(h.activityReads, 1);
});

const secondInspectionRefusals = [
  ['modified full child prefix despite identical stdout tail', { mutate(h) {
    const node = h.fileNodes.get(h.captureDirectory + '/current-child-result.json'), raw = node.bytes.toString();
    const position = raw.indexOf('synthetic-safe-long-child-'); assert(position >= 0 && position < raw.length - 4000);
    node.bytes = Buffer.from(raw.slice(0, position) + 'S' + raw.slice(position + 1));
    assert.equal(node.bytes.toString().slice(-4000), h.historicalRunner.results[0].stdoutTail);
  } }, /original capture digest/],
  ['trusted noncanonical full child despite identical stdout tail', { beforeTrust(h) {
    const node = h.fileNodes.get(h.captureDirectory + '/current-child-result.json');
    node.bytes = Buffer.concat([Buffer.from(' '), node.bytes]);
    assert.equal(node.bytes.toString().slice(-4000), h.historicalRunner.results[0].stdoutTail);
    assert(same(JSON.parse(node.bytes), h.historicalChild));
  } }, /child receipt/],
  ['trusted whole child incorrectly substituted for bounded stdout tail', { beforeTrust(h) {
    h.historicalRunner.results[0].stdoutTail = JSON.stringify(h.historicalChild, null, 2) + '\n'; h.writeCapture();
  } }, /child receipt/],
  ['failure-before-cleanup stage omitted', { beforeTrust(h) {
    assert.equal(h.inventory[9].stage, 'failure-before-cleanup'); h.inventory.splice(9, 1); h.writeCapture();
  } }, /inventory incomplete/],
  ['failure and before-cleanup stages reordered', { beforeTrust(h) {
    [h.inventory[9], h.inventory[10]] = [h.inventory[10], h.inventory[9]]; h.writeCapture();
  } }, /recovery stage invalid/],
  ['duplicated recovery stage in the twelve-record inventory', { beforeTrust(h) {
    h.inventory[9] = clone(h.inventory[10]); h.writeCapture();
  } }, /recovery stage invalid/],
  ['failure-before-cleanup record belongs to another incident', { beforeTrust(h) {
    rewriteRecoveryRecord(h, 9, record => { record.token = 'fe'.repeat(8); });
  } }, /recovery source binding/]
];
for (const [name, options, reason] of secondInspectionRefusals) {
  await check(`actual second-incident inspect refuses ${name} before any SQL`, async () => {
    const h = inspectionFixture(successfulModel, options); await runTop(h); failed(h); assertInspectionIsolation(h);
    assert.equal(h.mutationHit, true); assert.equal(h.statements.length, 0); assert.match(h.report.failure.message, reason);
  });
}

for (const [label, selector] of [['old incident', '5336654d59ea4eb1a25a5997d6b522e2'], ['current inspection incident', expectedIncident.runId]]) {
  await check(`actual unmodified incident configurations deny ${label} recovery without complete fixed evidence or touching SQL Redis`, async () => {
    assert.equal(originalRecoveryIncident.runId, originalIncident.runId);
    const h = recoveryFixture(successfulModel, { actualConfiguration: true, mutate(value) {
      value.process.env.JDY_A196_RECOVER_RUN_ID = selector;
    } });
    await runTop(h); assertRecoveryFailed(h); assert.equal(h.mutationHit, true);
    if (label === 'old incident') {
      assert.equal(h.report.failure.message, 'A196 recovery requires the single exact incident selector without inspect selectors');
      assert.equal(h.events.some(row => row.name === 'inspect:lstat'), false);
    } else {
      assert.equal(h.report.failure.code, 'ENOENT');
      assert(h.events.some(row => row.name === 'inspect:lstat' && row.path === expectedIncident.captureDirectory),
        'the current selector must reach the modeled missing fixed private directory');
      assert.equal(h.fileNodes.has(expectedIncident.captureDirectory), false);
    }
    assert.equal(h.report.commitOutcome, 'not-attempted'); assert.equal(h.report.deleteAttempted, false);
    assert.equal(h.statements.length, 0); assert.equal(h.redisProofReads, 0); assert.equal(h.redisInvariantReads, 0);
    assert.equal(h.events.some(row => row.name === 'inspect:read'), false);
    assert.equal(h.report.privateEvidence.stages.length, 0);
  });
}

assert.equal(cases.length, 305, 'exactly ten second-incident inspection and recovery-denial cases were added');

await check('actual recovery authority guard rejects mismatched incident run ids before evidence reads even with a matching recovery selector', async () => {
  const h = recoveryFixture(successfulModel, { mutate(value) {
    value.trustedRecoveryIncident.runId = 'fa'.repeat(16);
    value.process.env.JDY_A196_RECOVER_RUN_ID = value.trustedRecoveryIncident.runId;
    assert.notEqual(value.trustedIncident.runId, value.trustedRecoveryIncident.runId);
  } });
  await runTop(h); assertRecoveryFailed(h); assert.equal(h.mutationHit, true);
  assert.equal(h.report.failure.message, 'A196 recovery authority does not match the current inspection incident');
  assert.equal(h.report.commitOutcome, 'not-attempted'); assert.equal(h.report.deleteAttempted, false);
  assert.equal(h.events.some(row => row.name === 'inspect:lstat' || row.name === 'inspect:read'), false);
  assert.equal(h.statements.length, 0); assert.equal(h.redisProofReads, 0); assert.equal(h.redisInvariantReads, 0);
  assert.equal(h.report.privateEvidence.stages.length, 0);
});
assert.equal(cases.length, 306, 'all 305 prior cases remain and one explicit mismatched-authority guard case is added');

const faults = observations.filter(h => h.options.fail).map(h => ({ name: h.options.fail, case: h.caseName, hit: h.injectionHit }));
assert(faults.every(row => row.hit), 'every configured named fault must have been reached');
console.log(JSON.stringify({
  ok: true, count: cases.length, cases, sourceSha256: sha256(source),
  sources: { regression: { path: 'scripts/a196-password-security-regression.mjs', sha256: sha256(source) },
    passwordHelper: { path: 'scripts/helpers/password-hash.mjs', sha256: sha256(passwordSource) },
    passwordMigration: { path: migrationPath, sha256: sha256(migrationSource) },
    contract: { path: 'scripts/a210-r13-password-cleanup-contract.mjs', sha256: sha256(await readFile(fileURLToPath(import.meta.url))) } },
  actualFunctions: functionNames, actualTopLevelFinally: true, actualRunBusinessExecuted: true,
  models: observations.length, faults, maximumModeledLogoutConcurrency: Math.max(...observations.map(h => h.maxLogouts)),
  observations: observations.map(h => ({ case: h.caseName, actualFinalReport: Boolean(h.report),
    ...(h.report ? { ok: h.report.ok, cleanup: h.report.cleanup, recoveryRequired: h.report.recoveryRequired ?? false } : {}),
    createCalls: h.createCalls, deleteCalls: h.deleteCalls, probeCalls: h.probeCalls,
    namedFaultHit: h.injectionHit, mutationHit: h.mutationHit, modeledCasRefusal: h.modelRefusalHit })),
  modeledNormalAssertions: successfulModel.report.assertions.length,
  modeledOrdinaryLogCount: successfulModel.report.cleanupEvidence.exactLogIds.length,
  inspectionConfigurationModel: { actualConfigurationSha256: sha256(JSON.stringify(originalIncident)),
    actualDeclarationSha256: sha256(incidentDeclaration), replacementDeclaration: 'const inspectionIncident = contractIncident;',
    replacementCount: 1, actualDeclarationStart: source.indexOf(incidentDeclaration), actualDeclarationBytes: Buffer.byteLength(incidentDeclaration),
    input: 'synthetic owner-restricted file corpus; no actual private incident credentials are read',
    models: observations.filter(h => h.inspection).length },
  recoveryConfigurationModel: { actualConfigurationSha256: sha256(JSON.stringify(originalRecoveryIncident)),
    actualDeclarationSha256: sha256(recoveryDeclaration), replacementCount: 2,
    replacementDeclarations: ['const inspectionIncident = contractIncident;', 'const recoveryIncident = contractRecoveryIncident;'],
    actualDeclarationStart: source.indexOf(recoveryDeclaration), actualDeclarationBytes: Buffer.byteLength(recoveryDeclaration),
    input: 'separate matching synthetic original-incident and recovery corpora preserve earlier algorithm cases; actual-configuration cases deny the old selector and current selector without virtual private files; a separate mismatched run-id case tests the authority guard; no real private credentials read',
    actualUnreplacedConfigurationCases: observations.filter(h => h.recoveryMode && h.options.actualConfiguration).length,
    models: observations.filter(h => h.recoveryMode).length },
  limits, generatedAt: new Date().toISOString()
}, null, 2));
