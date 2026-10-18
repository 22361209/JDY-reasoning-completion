import assert from 'node:assert/strict';
import test from 'node:test';
import { EventEmitter } from 'node:events';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { createA142SessionCloser } from '../../tools/a224-document-adapters/a142/candidate/scripts/helpers/a142-session-close.mjs';
import { createDocumentManualSessions } from '../../tools/a224-document-adapters/a142/scripts/document-manual-sessions.mjs';

// Real session-provider and close-helper code; every browser/HTTP/fence below is
// an in-memory boundary model. No business leaf is imported or evaluated.
async function fixture() {
  const events = [], rows = new Map(), actorRecords = new Map(), actorFixtures = {};
  const browserContexts = new Map(), logoutCalls = new Map();
  let observedLogins = 0, forbiddenLoginCalls = 0, browserCloseCalls = 0;
  const account = { id: '00000000-0000-4000-a000-000000000001', code: 'BLD-TEST', name: 'Test', schemaName: 'public', databaseName: 'jdy_erp' };
  const browser = new EventEmitter();
  browser.contexts = new Set(); browser.connected = true;
  browser.isConnected = () => browser.connected;
  browser.close = async () => {
    browserCloseCalls++; events.push('browser.close');
    for (const context of [...browser.contexts]) await context.close();
    browser.connected = false; browser.emit('disconnected');
  };
  const response = (status, body, context) => ({
    status: () => status, headers: () => ({ 'content-type': 'application/json' }),
    json: async () => body,
    text: async () => {
      events.push(`${context.key}:logout.body`);
      if (rows.get(context.key)?.failure === 'body') throw Error('MODEL_RESPONSE_BODY_LOST');
      return JSON.stringify(body);
    },
    dispose: async () => {}, finished: async () => null
  });
  browser.newContext = async () => {
    const context = new EventEmitter();
    context.key = null; context.token = null; context.closed = false; context.pageList = [];
    context.browser = () => browser; context.pages = () => context.pageList;
    context.close = async () => {
      if (context.closed) return;
      events.push(`${context.key}:context.close`); context.closed = true;
      browser.contexts.delete(context); context.emit('close');
    };
    context.newPage = async () => {
      const controls = { username: '', accountSetCode: '', remember: true };
      const page = {
        context: () => context, isClosed: () => context.closed, goto: async () => {},
        getByTestId: id => {
          if (id === 'login-username') return { fill: async value => { controls.username = value; } };
          if (id === 'login-account-set') return { selectOption: async value => { controls.accountSetCode = value; }, inputValue: async () => controls.accountSetCode };
          if (id === 'login-remember') return { uncheck: async () => { controls.remember = false; }, isChecked: async () => controls.remember };
          throw Error('MODEL_PASSWORD_OR_UNKNOWN_CONTROL_REFUSED');
        },
        waitForResponse: () => new Promise(resolve => { page.resolveLogin = resolve; })
      };
      context.pageList.push(page); return page;
    };
    context.request = {
      get: async () => {
        assert(!context.closed, 'MODEL_CONTEXT_ALREADY_CLOSED');
        const row = rows.get(context.key), actor = actorFixtures[context.key];
        const authenticated = Boolean(row?.live && row.token === context.token);
        events.push(`${context.key}:session.${authenticated}`);
        return response(200, authenticated ? {
          authenticated: true,
          user: { username: actor.username, roleCode: actor.roleCode, name: actor.displayName, role: actor.expectedRole, permissionCodes: [] },
          tenant: account
        } : { authenticated: false }, context);
      },
      fetch: async (url, options) => {
        assert(!context.closed, 'MODEL_CONTEXT_ALREADY_CLOSED');
        assert.equal(new URL(url).pathname, '/api/system/logout'); assert.equal(options.method, 'POST');
        const row = rows.get(context.key); assert(row);
        logoutCalls.set(context.key, (logoutCalls.get(context.key) ?? 0) + 1);
        events.push(`${context.key}:logout.request`);
        if (row.closed) return response(423, { error: 'FENCE_CLOSED' }, context);
        if (row.failure === 'http') return response(503, { error: 'MODEL_LOGOUT_FAILED' }, context);
        if (row.failure !== 'session' && row.token === context.token) row.live = false;
        return response(200, { ok: true }, context);
      }
    };
    browser.contexts.add(context); return context;
  };
  const manual = createDocumentManualSessions({
    task: 'A142', chromium: { launch: async () => browser },
    apiOrigin: 'http://127.0.0.1:18442', frontendOrigin: 'http://127.0.0.1:15442',
    actorRecords, assertScope: async () => {},
    onReceipt: async receipt => {
      if (receipt.kind !== 'HUMAN_LOGIN_REQUIRED') return;
      const actor = actorRecords.get(receipt.username), row = rows.get(actor.key);
      assert(!row.closed, 'MODEL_LOGIN_REFUSED_AFTER_FENCE');
      const context = [...browser.contexts].find(value => value.pageList.some(page => page.resolveLogin));
      assert(context); const page = context.pageList.find(value => value.resolveLogin);
      context.key = actor.key; context.token = ++row.token; row.live = true; observedLogins++;
      const complete = page.resolveLogin; delete page.resolveLogin; complete(response(200, {}, context));
    }
  });
  for (const key of ['warehouse', 'low', 'admin', 'replayAdmin']) {
    rows.set(key, { token: 0, live: false, closed: false, generation: 0, failure: null });
    const actor = { key, username: 'model_' + key, roleCode: 'ADMIN', expectedRole: '系统管理员', displayName: key, accountSets: [account], defaultAccountSetCode: account.code };
    actor.login = () => { forbiddenLoginCalls++; throw Error('MODEL_CLOSER_MUST_NOT_LOGIN'); };
    actor.logout = handle => manual.request({ sessionHandle: handle, baseUrl: 'http://127.0.0.1:18442', pathname: '/api/system/logout', options: { method: 'POST', timeoutMs: 10000 } });
    actorFixtures[key] = actor; actorRecords.set(actor.username, actor);
  }
  async function bindBrowserSession(context) {
    const actor = actorFixtures[browserContexts.get(context)]; assert(actor);
    return manual.bind({ actor: { username: actor.username }, context, accountSetCode: account.code });
  }
  const closer = createA142SessionCloser({ manual, actorFixtures, browserContexts, bindBrowserSession, settleBrowserWrites: async () => {}, trackLogout: operation => operation });
  async function login(key, ui = false) {
    const actor = actorFixtures[key], page = await manual.boundPage({ username: actor.username });
    await manual.login(page, actor.username, actor.expectedRole);
    const context = page.context();
    await manual.bind({ actor: { username: actor.username }, context, accountSetCode: account.code });
    if (ui) browserContexts.set(context, key);
    return context;
  }
  const closeFence = key => { rows.get(key).closed = true; events.push(`${key}:fence.closed`); };
  const openSameFence = key => {
    if (rows.get(key).closed) throw Object.assign(Error('回归测试身份请求门已终局关闭'), { status: 409 });
  };
  return { manual, closer, browser, rows, events, browserContexts, actorFixtures, login, closeFence, openSameFence, logoutCalls,
    counts: () => ({ observedLogins, forbiddenLoginCalls, browserCloseCalls }) };
}

test('completed logout and session=false precede each context and final browser close; no new login', async () => {
  const f = await fixture();
  const warehouse = await f.login('warehouse', true), low = await f.login('low', true);
  await f.login('admin'); await f.login('replayAdmin');
  const before = f.counts().observedLogins;
  await f.closer.closeContext(warehouse); await f.closer.closeContext(low);
  await f.closer.closeBrowser(f.browser);
  for (const [key, row] of f.rows) {
    assert.equal(row.live, false); assert.equal(f.logoutCalls.get(key), 1);
    const start = f.events.indexOf(`${key}:logout.request`);
    const body = f.events.indexOf(`${key}:logout.body`, start);
    const session = f.events.indexOf(`${key}:session.false`, body);
    const close = f.events.indexOf(`${key}:context.close`, session);
    assert(start >= 0 && body > start && session > body && close > session);
    assert(close < f.events.indexOf('browser.close'));
    f.closeFence(key); assert.throws(() => f.openSameFence(key), error => error.status === 409);
  }
  assert.equal(f.manual.actorHandles.size, 0); assert.equal(f.browserContexts.size, 0);
  assert.deepEqual(f.counts(), { observedLogins: before, forbiddenLoginCalls: 0, browserCloseCalls: 1 });
});

for (const failure of ['http', 'body', 'session']) {
  test(`logout ${failure} failure retains the context and does not close or reopen the browser`, async () => {
    const f = await fixture(), context = await f.login('warehouse', true);
    const before = f.counts().observedLogins; f.rows.get('warehouse').failure = failure;
    await assert.rejects(f.closer.closeContext(context));
    assert.equal(context.closed, false); assert.equal(f.browserContexts.has(context), true);
    await assert.rejects(f.closer.closeBrowser(f.browser), /A142_RETAIN_UNPROVEN_LOGOUT/);
    await assert.rejects(f.closer.logoutSessions(), /A142_RETAIN_UNPROVEN_LOGOUT/);
    assert.equal(f.logoutCalls.get('warehouse'), 1, 'an uncertain logout is not retried');
    assert.deepEqual(f.counts(), { observedLogins: before, forbiddenLoginCalls: 0, browserCloseCalls: 0 });
  });
}

test('context lost before logout remains unproven; CLOSED rejects the attempted old recovery strategy', async () => {
  const f = await fixture(), context = await f.login('low', true);
  await context.close();
  await assert.rejects(f.closer.closeContext(context), /DOCUMENT_HUMAN_LOGIN_REQUIRED/);
  await assert.rejects(f.closer.closeBrowser(f.browser), /A142_RETAIN_UNPROVEN_LOGOUT/);
  await assert.rejects(f.closer.logoutSessions(), /A142_RETAIN_UNPROVEN_LOGOUT/);
  assert.equal(f.rows.get('low').live, true); assert.equal(f.logoutCalls.size, 0);
  f.closeFence('low'); assert.throws(() => f.openSameFence('low'), error => error.status === 409);
  assert.deepEqual(f.counts(), { observedLogins: 1, forbiddenLoginCalls: 0, browserCloseCalls: 0 });
});

test('partial logout preserves the failed actor, completes independent observed sessions, and never closes the browser', async () => {
  const f = await fixture(); await f.login('warehouse', true); await f.login('low', true); await f.login('admin');
  f.rows.get('low').failure = 'http';
  await assert.rejects(f.closer.closeBrowser(f.browser), /A142_RETAIN_UNPROVEN_LOGOUT/);
  assert.equal(f.rows.get('warehouse').live, false); assert.equal(f.rows.get('admin').live, false);
  assert.equal(f.rows.get('low').live, true); assert.equal(f.browserContexts.size, 1);
  await assert.rejects(f.closer.logoutSessions(), /A142_RETAIN_UNPROVEN_LOGOUT/);
  assert.deepEqual([...f.logoutCalls], [['warehouse', 1], ['low', 1], ['admin', 1]]);
  assert.deepEqual(f.counts(), { observedLogins: 3, forbiddenLoginCalls: 0, browserCloseCalls: 0 });
});

test('fence model is source-bound to the current terminal-CLOSED product contract', async () => {
  const tracker = await readFile(new URL('../../backend/src/main/java/com/jdy/erp/system/security/RegressionActiveRequestTracker.java', import.meta.url), 'utf8');
  const controller = await readFile(new URL('../../backend/src/main/java/com/jdy/erp/system/api/RegressionFixtureController.java', import.meta.url), 'utf8');
  assert.match(tracker, /if \(generation == entry\.generation\)\s*\{\s*if \(entry\.closed\)\s*\{\s*throw new ResponseStatusException\(HttpStatus\.CONFLICT, "回归测试身份请求门已终局关闭"\)/);
  assert.match(controller, /if \(expectedGeneration != currentGeneration\)[\s\S]*?requestTracker\.open\(userId, expectedGeneration\)/);
});

async function leafCleanupFixture(failure = null) {
  const f = await fixture();
  await f.login('admin');
  f.rows.get('admin').failure = failure;
  const source = await readFile(new URL('../../tools/a224-document-adapters/a142/candidate/scripts/a142-sales-return-regression.mjs', import.meta.url), 'utf8');
  const extract = (start, end) => {
    const offset = source.indexOf(start), limit = source.indexOf(end, offset + start.length);
    assert(offset >= 0 && limit > offset && source.indexOf(start, offset + start.length) === -1);
    return source.slice(offset, limit);
  };
  const calls = { schema: [], identities: 0, role: 0, account: 0, drainClientsClosed: [] };
  const state = {
    assert, Error, AggregateError, manual: f.manual, browser: null, browserContexts: f.browserContexts,
    pendingRequests: new Set(), browserWrites: new Map(), requestOutcomeUncertain: false,
    fixtureWritesAttempted: true, controlledInventoryCapability: true,
    replayTenant: { schemaName: 'model_replay' }, creatorAdminFixture: null,
    evidence: { cleanup: {} },
    persistBusinessRecovery: stage => f.events.push(`persist.${stage}`),
    recoverFailureSafeState: async () => { f.events.push('business.recovery'); },
    cleanupSchema: schema => { calls.schema.push(schema); f.events.push(`schema.${schema}`); },
    cleanupLowRole: () => { calls.role++; f.events.push('role.cleanup'); },
    residueCounts: () => ({ public: { fixtures: failure ? 1 : 0 }, replay: {} }),
    ownedAccountSet: {
      drain: async ({ clientsClosed }) => {
        calls.drainClientsClosed.push(clientsClosed); f.events.push('drain'); f.closeFence('admin');
        assert(clientsClosed, 'MODEL_CLIENTS_NOT_CLOSED');
      },
      cleanupIdentities: async () => {
        calls.identities++; f.events.push('identity.cleanup');
        // The real owner calls raw actor.logout after CLOSED. This callback
        // would expose a second request if the leaf bypassed the close helper.
        const handle = f.manual.actorHandles.get(f.actorFixtures.admin.username);
        if (handle) await f.actorFixtures.admin.logout(handle);
      },
      cleanup: async ({ businessRestored }) => { calls.account++; assert(businessRestored); f.events.push('account.cleanup'); },
      evidence: () => ({})
    }
  };
  const context = vm.createContext(state);
  // Compile only the actual cleanup orchestration and its pure session wrappers.
  // Business recovery, SQL, ownership and browser boundaries remain in memory;
  // the side-effectful leaf module and run() are never imported or evaluated.
  vm.runInContext([
    extract('function trackLogoutRequest(operation) {', '\nfunction registerBrowserContext('),
    extract('async function closeBrowserClients() {', '\nfunction redactEvidence('),
    extract('async function logoutSessions() {', '\nfunction cleanupSchema('),
    extract('async function cleanup() {', '\nasync function run() {')
  ].join('\n'), context);
  state.sessionCloser = createA142SessionCloser({
    manual: f.manual, actorFixtures: f.actorFixtures, browserContexts: f.browserContexts,
    bindBrowserSession: async () => { throw Error('MODEL_NO_UI_CONTEXT'); },
    settleBrowserWrites: async () => {}, trackLogout: state.trackLogoutRequest
  });
  return { ...f, state, calls, cleanup: state.cleanup };
}

for (const failure of ['http', 'body', 'session']) {
  test(`real leaf cleanup blocks destructive work after final API logout ${failure} failure`, async () => {
    const f = await leafCleanupFixture(failure);
    await assert.rejects(f.cleanup(), /A142 cleanup/);
    assert.equal(f.state.browser, null, 'the UI browser was already closed before this API session');
    assert.equal(f.state.evidence.cleanup.sessionClosureProven, false);
    assert.equal(f.state.evidence.cleanup.identitiesClosed, false);
    assert.equal(f.state.evidence.cleanup.businessRestored, false);
    assert.deepEqual(f.calls, { schema: [], identities: 0, role: 0, account: 0, drainClientsClosed: [false] });
    assert.equal(f.manual.actorHandles.size, 1);
    assert.equal(f.logoutCalls.get('admin'), 1, 'neither helper nor owner may retry an uncertain logout');
    assert.equal(f.state.pendingRequests.size, 0);
    assert(f.events.includes('business.recovery'));
    assert(f.events.includes('persist.after-cleanup'));
    assert.throws(() => f.openSameFence('admin'), error => error.status === 409);
    assert.deepEqual(f.counts(), { observedLogins: 1, forbiddenLoginCalls: 0, browserCloseCalls: 0 });
  });
}

test('real leaf cleanup preserves recovery, logout, drain and destructive cleanup order after proof', async () => {
  const f = await leafCleanupFixture();
  await f.cleanup();
  assert.equal(f.state.evidence.cleanup.sessionClosureProven, true);
  assert.equal(f.state.evidence.cleanup.identitiesClosed, true);
  assert.equal(f.state.evidence.cleanup.businessRestored, true);
  assert.deepEqual(f.calls, { schema: ['model_replay', 'public'], identities: 1, role: 1, account: 1, drainClientsClosed: [true] });
  const order = ['business.recovery', 'admin:logout.request', 'admin:logout.body', 'admin:session.false',
    'admin:context.close', 'drain', 'schema.model_replay', 'schema.public', 'identity.cleanup', 'account.cleanup'];
  for (let i = 1; i < order.length; i++) assert(f.events.indexOf(order[i]) > f.events.indexOf(order[i - 1]), order.join(' -> '));
  assert.equal(f.manual.actorHandles.size, 0);
  assert.equal(f.logoutCalls.get('admin'), 1);
  assert.deepEqual(f.counts(), { observedLogins: 1, forbiddenLoginCalls: 0, browserCloseCalls: 0 });
});
