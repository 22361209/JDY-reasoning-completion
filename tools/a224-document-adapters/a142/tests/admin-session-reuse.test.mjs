import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile, readdir, realpath } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createA142AdminSessionReuse } from '../candidate/scripts/helpers/a142-admin-session-reuse.mjs';
import { createA142SessionCloser } from '../candidate/scripts/helpers/a142-session-close.mjs';
import { createDocumentNativeDriver } from '../scripts/document-native-driver.mjs';

const packageRoot = fileURLToPath(new URL('../', import.meta.url));
const leafPath = path.join(packageRoot, 'candidate/scripts/a142-sales-return-regression.mjs');
const leaf = await readFile(leafPath, 'utf8');
const extract = (start, end) => {
  const from = leaf.indexOf(start), to = leaf.indexOf(end, from + start.length);
  assert(from >= 0 && to > from && leaf.indexOf(start, from + start.length) === -1);
  return leaf.slice(from, to);
};

function fixture() {
  const handle = Object.freeze({});
  const account = { id: 'owned-account', code: 'BLD-TEST', schemaName: 'public', databaseName: 'offline' };
  const calls = { reads: 0, logins: 0, logouts: 0 };
  const actor = { username: 'owned-admin', roleCode: 'ADMIN', displayName: 'Owned admin', expectedRole: '系统管理员', accountSets: [account] };
  const manual = { actorHandles: new Map([[actor.username, handle]]) };
  const state = { status: 200, bodyFinished: true, failure: null, afterRead: null, session: {
    authenticated: true,
    user: { username: actor.username, roleCode: actor.roleCode, name: actor.displayName, role: actor.expectedRole, permissionCodes: ['sales.out.audit', 'sales.order.audit'] },
    tenant: { ...account }
  } };
  actor.request = async (received, pathname, options) => {
    calls.reads++;
    assert.equal(received, handle);
    assert.equal(pathname, '/api/system/session');
    assert.deepEqual(options, { method: 'GET', timeoutMs: 10000 });
    if (state.failure) throw Error('MODEL_DISCONNECTED');
    state.afterRead?.();
    return { status: state.status, bodyFinished: state.bodyFinished, text: state.text ?? JSON.stringify(state.session) };
  };
  actor.login = () => { calls.logins++; throw Error('MODEL_RELOGIN_FORBIDDEN'); };
  actor.logout = async received => {
    assert.equal(received, handle); calls.logouts++;
    manual.actorHandles.delete(actor.username);
    return { status: 200, bodyFinished: true };
  };
  const helper = createA142AdminSessionReuse({ manual });
  const input = { actor, handle, accountSetCode: account.code };
  return { helper, input, actor, manual, handle, state, calls };
}

test('normal recovery reuses the same opaque handle after a fresh public session read', async () => {
  const f = fixture();
  assert.equal(await f.helper.remember(f.input), f.handle);
  f.state.session.user.permissionCodes.reverse();
  assert.equal(await f.helper.reuse(f.input), f.handle);
  assert.deepEqual(f.calls, { reads: 2, logins: 0, logouts: 0 });
  assert.deepEqual(Reflect.ownKeys(f.handle), []);
});

const faults = {
  expired: f => { f.state.session = { authenticated: false }; },
  disconnected: f => { f.state.failure = true; },
  http: f => { f.state.status = 401; },
  unfinished: f => { f.state.bodyFinished = false; },
  malformed: f => { f.state.text = '{'; },
  identity: f => { f.state.session.user.username = 'other-admin'; },
  role: f => { f.state.session.user.roleCode = 'WAREHOUSE'; },
  displayName: f => { f.state.session.user.name = 'changed'; },
  roleName: f => { f.state.session.user.role = 'changed'; },
  tenantId: f => { f.state.session.tenant.id = 'other-id'; },
  tenantCode: f => { f.state.session.tenant.code = 'OTHER'; },
  tenantSchema: f => { f.state.session.tenant.schemaName = 'other_schema'; },
  tenantDatabase: f => { f.state.session.tenant.databaseName = 'other_database'; },
  permissionRemoved: f => { f.state.session.user.permissionCodes.pop(); },
  permissionAdded: f => { f.state.session.user.permissionCodes.push('new.permission'); },
  permissionsMalformed: f => { f.state.session.user.permissionCodes = null; },
  handleLost: f => { f.manual.actorHandles.clear(); },
  handleReplaced: f => { f.manual.actorHandles.set(f.actor.username, Object.freeze({})); },
  handleLostDuringRead: f => { f.state.afterRead = () => f.manual.actorHandles.clear(); }
};
for (const [name, fault] of Object.entries(faults)) {
  test(`${name} requires explicit handoff and never logs in`, async () => {
    const f = fixture(); await f.helper.remember(f.input); fault(f);
    await assert.rejects(f.helper.reuse(f.input), error => /^A142_ADMIN_REUSE_[A-Z_]+_HANDOFF_REQUIRED$/.test(error.code));
    assert.equal(f.calls.logins, 0); assert.equal(f.calls.logouts, 0);
  });
}

test('no baseline or a different opaque input is refused before a session read', async () => {
  const f = fixture();
  await assert.rejects(f.helper.reuse(f.input), /BASELINE_LOST_HANDOFF_REQUIRED/);
  assert.equal(f.calls.reads, 0);
  await f.helper.remember(f.input);
  await assert.rejects(f.helper.reuse({ ...f.input, handle: Object.freeze({}) }), /BASELINE_LOST_HANDOFF_REQUIRED/);
  assert.equal(f.calls.reads, 1);
});

test('the real session closer logs out the reused handle once and invalidates further reuse', async () => {
  const f = fixture(); await f.helper.remember(f.input); await f.helper.reuse(f.input);
  const closer = createA142SessionCloser({ manual: f.manual, actorFixtures: { admin: f.actor }, browserContexts: new Map(),
    bindBrowserSession: () => { throw Error('MODEL_NO_BROWSER'); }, settleBrowserWrites: async () => {}, trackLogout: operation => operation });
  await closer.logoutSessions();
  await assert.rejects(f.helper.reuse(f.input), /HANDLE_LOST_HANDOFF_REQUIRED/);
  await closer.logoutSessions();
  assert.deepEqual(f.calls, { reads: 2, logins: 0, logouts: 1 });
  assert.equal(f.manual.actorHandles.size, 0);
});

async function recoveryFixture(fault) {
  const f = fixture(); await f.helper.remember(f.input);
  const actions = [];
  const replayHandle = Object.freeze({});
  const state = {
    cookies: { admin: f.handle, replayAdmin: replayHandle },
    actorFixtures: { admin: f.actor, replayAdmin: { login: async code => { assert.equal(code, 'REPLAY'); actions.push('replay.login'); return replayHandle; } } },
    adminSessionReuse: f.helper, requestOutcomeUncertain: false, sharedStockCleanupAuthorized: true,
    pendingRequests: new Set(), evidence: { cleanup: { recovery: { actions: [], errors: [] } } },
    replayTenant: { code: 'REPLAY', schemaName: 'replay' }, users: { admin: f.actor },
    fixturePrefix: 'OFFLINE', codes: { isolatedWarehouse: 'OFFLINE-WH' }, artifacts: { returns: { public: [], replay: [] } },
    inValues: () => "'owned-admin'", sqlLiteral: value => `'${value}'`,
    dbJson: () => { actions.push('locks'); return []; }, dbScalar: () => { actions.push('fixture.sql'); },
    recoverReturns: async schema => { actions.push(`returns.${schema}`); },
    recoverReceipts: async () => { actions.push('receipts'); },
    restoreSharedStockBaseline: () => { actions.push('restore.stock'); },
    controlledError: error => error.code ?? 'A142_CONTROLLED_OPERATION_FAILED'
  };
  vm.runInContext([
    extract('function trackRequest(operation) {', '\nfunction registerBrowserContext('),
    extract('async function recoverFailureSafeState() {', '\nfunction inValues(')
  ].join('\n'), vm.createContext(state));
  fault?.(f);
  return { ...f, state, actions };
}

test('real leaf recovery reuses admin and retains the replay login required after browser closure', async () => {
  const f = await recoveryFixture();
  await f.state.recoverFailureSafeState();
  assert.equal(f.state.cookies.admin, f.handle);
  assert.deepEqual(f.actions, ['replay.login', 'locks', 'fixture.sql', 'returns.public', 'returns.replay', 'receipts', 'restore.stock']);
  assert.equal(f.state.requestOutcomeUncertain, false);
  assert.equal(f.calls.logins, 0); assert.equal(f.calls.reads, 2);
});

for (const name of ['expired', 'disconnected', 'role', 'tenantSchema', 'permissionRemoved', 'handleLost']) {
  test(`real leaf ${name} failure preserves business rows and stock for handoff`, async () => {
    const f = await recoveryFixture(faults[name]);
    await assert.rejects(f.state.recoverFailureSafeState(), /A142 API 恢复存在未闭环动作/);
    assert.deepEqual(f.actions, []);
    assert.equal(f.state.requestOutcomeUncertain, true);
    assert.equal(f.state.sharedStockCleanupAuthorized, false);
    assert.equal(f.state.pendingRequests.size, 0);
    assert.equal(f.state.evidence.cleanup.recovery.errors.length, 2);
    assert.match(f.state.evidence.cleanup.recovery.errors[0].error, /_HANDOFF_REQUIRED$/);
    assert.equal(f.calls.logins, 0);
  });
}

test('real initial and post-browser admin login sites both establish the reuse baseline', async () => {
  assert.equal((leaf.match(/actorFixtures\.admin\.login\("BLD-TEST"\)/g) ?? []).length, 2);
  const calls = [], handles = [Object.freeze({}), Object.freeze({})];
  const state = {
    cookies: {}, actorFixtures: Object.fromEntries(['admin', 'warehouse', 'low', 'replayAdmin'].map(key => [key, {
      login: async code => { calls.push(`${key}.login.${code}`); return key === 'admin' ? handles.shift() : Object.freeze({}); }
    }])), replayTenant: { code: 'REPLAY' }, trackRequest: promise => promise,
    adminSessionReuse: { remember: async input => { assert.equal(input.handle, state.cookies.admin); assert.equal(input.actor, state.actorFixtures.admin); assert.equal(input.accountSetCode, 'BLD-TEST'); calls.push('admin.remember'); } }
  };
  const context = vm.createContext(state);
  vm.runInContext(extract('async function loginFixtures() {', '\nfunction sourceAmount('), context);
  await state.loginFixtures();
  const start = leaf.indexOf('  // The UI browser and its sessions were closed.');
  const end = leaf.indexOf('  evidence.browser = [', start);
  assert(start > 0 && end > start);
  assert.match(leaf.slice(start - 40, start), /await closeBrowserClients\(\);/);
  await vm.runInContext(`(async () => {${leaf.slice(start, end)}})()`, context);
  assert.deepEqual(calls, ['admin.login.BLD-TEST', 'admin.remember', 'warehouse.login.BLD-TEST', 'low.login.BLD-TEST', 'replayAdmin.login.REPLAY', 'admin.login.BLD-TEST', 'admin.remember']);
});

test('actual candidate linker includes the pinned reuse helper and preparation copies it', async () => {
  const sourceRoot = path.join(packageRoot, 'candidate'), leafPins = [];
  async function walk(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name); assert(!entry.isSymbolicLink());
      if (entry.isDirectory()) await walk(file);
      else leafPins.push({ path: file, realpath: await realpath(file), sha256: createHash('sha256').update(await readFile(file)).digest('hex') });
    }
  }
  await walk(path.join(sourceRoot, 'scripts'));
  const plan = { task: 'A142', sourceRoot, leafPath, leafPins, runId: 'offline-admin-reuse',
    apiOrigin: 'http://127.0.0.1:18442', frontendOrigin: 'http://127.0.0.1:15442', pg: { user: 'offline', database: 'offline' } };
  const driver = createDocumentNativeDriver(plan), result = await driver.linkOnly();
  assert.equal(result.status, 'linked');
  assert(result.modules.includes(path.join(sourceRoot, 'scripts/helpers/a142-admin-session-reuse.mjs')));
  assert.equal(driver.evidence().started, false);
  assert.equal(driver.evidence().bodyEntered, false);
  assert.equal(driver.evidence().actualAcceptance, false);
  const prepare = await readFile(path.join(packageRoot, 'scripts/prepare-document-inputs.mjs'), 'utf8');
  assert.match(prepare, /'a142-session-close\.mjs','a142-admin-session-reuse\.mjs'/);
});
