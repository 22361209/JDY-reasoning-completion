import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFile, readdir, realpath } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { createDocumentManualSessions } from '../scripts/document-manual-sessions.mjs';
import { createA220AdminContextReuse } from '../candidate/scripts/helpers/a220-admin-context-reuse.mjs';
import { createDocumentNativeDriver } from '../scripts/document-native-driver.mjs';

const apiBase = 'http://127.0.0.1:18443', frontend = 'http://127.0.0.1:15443/';
const account = { id: '00000000-0000-4000-a000-000000000999', code: 'OWNED', schemaName: 'owned_schema', databaseName: 'offline' };
const packageRoot = fileURLToPath(new URL('..', import.meta.url));
const leaf = await readFile(new URL('../candidate/scripts/a220-document-role-regression.mjs', import.meta.url), 'utf8');
const extract = (start, end) => {
  const first = leaf.indexOf(start), last = leaf.indexOf(end, first + start.length);
  assert(first >= 0 && last > first && leaf.indexOf(start, first + start.length) === -1);
  return leaf.slice(first, last);
};

function model() {
  const events = [], actorRecords = new Map(), contexts = new Set(), requests = [];
  const browser = new EventEmitter(); browser.connected = true;
  browser.isConnected = () => browser.connected;
  browser.close = async () => { for (const context of [...contexts]) await context.close(); browser.connected = false; browser.emit('disconnected'); events.push('browser.close'); };
  const response = (status, data, context, logout = false) => ({ status: () => status, headers: () => ({ 'content-type': 'application/json' }),
    json: async () => structuredClone(data), text: async () => { if (logout && context?.logoutFault === 'body') throw Error('MODEL_BODY_UNKNOWN'); return JSON.stringify(data); },
    finished: async () => null, dispose: async () => {} });
  const state = context => context.live ? {
    authenticated: true,
    user: { username: context.actor.username, roleCode: context.actor.roleCode, name: context.actor.displayName, role: context.actor.expectedRole, permissionCodes: [...context.actor.permissions], ...context.userDrift },
    tenant: { ...account, ...context.tenantDrift }
  } : { authenticated: false };
  browser.newContext = async () => {
    const context = new EventEmitter(); context.closed = false; context.pagesList = []; context.live = false;
    context.browser = () => browser; context.pages = () => context.pagesList.filter(page => !page.closed);
    context.close = async () => { if (context.closed) return; events.push(`${context.actor?.username}:context.close`); context.closed = true; context.pagesList.forEach(page => { page.closed = true; }); contexts.delete(context); context.emit('close'); };
    context.newPage = async () => {
      const controls = { remember: true }, page = { closed: false, currentUrl: 'about:blank', callbacks: new Set(),
        context: () => context, isClosed: () => page.closed, url: () => page.currentUrl,
        goto: async url => { events.push(`${context.actor?.username}:goto:${url}`); page.currentUrl = url; page.callbacks.clear(); if (url !== 'about:blank') page.callbacks.add({ version: events.length }); },
        setDefaultTimeout: () => {}, setDefaultNavigationTimeout: () => {},
        getByTestId: id => {
          assert(!/password/i.test(id), 'MODEL_SECRET_ACCESS_REFUSED');
          return { fill: async value => { assert.equal(id, 'login-username'); controls.username = value; },
            selectOption: async value => { assert.equal(id, 'login-account-set'); controls.accountSetCode = value; },
            inputValue: async () => controls.accountSetCode, uncheck: async () => { controls.remember = false; }, isChecked: async () => controls.remember,
            waitFor: async () => {}, count: async () => 0 };
        },
        waitForResponse: () => new Promise(resolve => { page.pendingLogin = resolve; })
      }; context.pagesList.push(page); return page;
    };
    context.request = {
      get: async url => { assert(!context.closed); assert.equal(new URL(url).pathname, '/api/system/session'); events.push(`${context.actor?.username}:session:${context.live}`); return response(200, state(context), context); },
      fetch: async (url, options) => {
        assert(!context.closed); const pathname = new URL(url).pathname;
        requests.push({ actor: context.actor?.username, pathname, method: options.method });
        if (!context.actor) return response(401, { error: 'UNAUTHENTICATED' }, context);
        if (pathname === '/api/system/session') return response(200, state(context), context);
        assert.equal(pathname, '/api/system/logout'); assert.equal(options.method, 'POST'); events.push(`${context.actor.username}:logout`);
        if (context.logoutFault === 'http') return response(503, {}, context);
        if (context.logoutFault !== 'session') context.live = false;
        return response(200, { ok: true }, context, true);
      }
    }; contexts.add(context); return context;
  };
  const manual = createDocumentManualSessions({ task: 'A220', chromium: { launch: async () => browser }, apiOrigin: apiBase,
    frontendOrigin: new URL(frontend).origin, actorRecords, assertScope: async () => {}, onReceipt: async receipt => {
      if (receipt.kind !== 'HUMAN_LOGIN_REQUIRED') return;
      const context = [...contexts].find(value => value.pagesList.some(page => page.pendingLogin)); assert(context);
      context.actor = actorRecords.get(receipt.username); context.live = true;
      const page = context.pagesList.find(value => value.pendingLogin), complete = page.pendingLogin; delete page.pendingLogin;
      events.push(`${receipt.username}:login`); complete(response(200, {}, context));
    } });
  const actor = (username, roleCode = 'ADMIN', permissions = ['*']) => {
    if (actorRecords.has(username)) return actorRecords.get(username);
    const value = { userId: username, username, roleCode, expectedRole: roleCode === 'ADMIN' ? '系统管理员' : roleCode,
      displayName: username, permissions, accountSets: [account], defaultAccountSetCode: account.code };
    actorRecords.set(username, value); return value;
  };
  let unsafe = false, releases = 0;
  const reuse = createA220AdminContextReuse({ manual, apiBase, frontend, drain: async () => { events.push('drain'); },
    releaseLocks: async (_fixture, owner) => { events.push(`${owner.username}:release-locks`); releases++; if (modelState.lockFault) throw Error('MODEL_LOCK_OWNERSHIP_DRIFT'); },
    isUnsafe: () => unsafe, onFailure: () => { unsafe = true; } });
  async function bind(owner) {
    const page = await manual.boundPage({ username: owner.username, accountSetCode: account.code });
    await manual.login(page, owner.username, owner.expectedRole);
    const handle = await manual.opaqueOwnership('bind-browser-session', { actor: { username: owner.username, roleCode: owner.roleCode }, context: page.context(), accountSetCode: account.code });
    return { page, handle, context: page.context() };
  }
  const modelState = { manual, reuse, bind, actor, actorRecords, browser, contexts, requests, events, releases: () => releases, unsafe: () => unsafe, setUnsafe: () => { unsafe = true; } };
  return modelState;
}

test('same ADMIN page, handle and context survive nine stages with no stale page callbacks; logout is final and normal', async () => {
  const f = model(), admin = f.actor('admin'), binding = await f.bind(admin);
  await f.reuse.remember(admin, binding.page, binding.handle);
  for (let stage = 0; stage < 9; stage++) {
    const resumed = await f.reuse.resume(admin); assert.equal(resumed.page, binding.page); assert.equal(resumed.handle, binding.handle);
    const callback = [...binding.page.callbacks][0]; assert(callback);
    await f.reuse.park({ account }, admin);
    assert.equal(binding.page.url(), 'about:blank'); assert.equal(binding.page.callbacks.size, 0);
    assert.equal(binding.page.context(), binding.context); assert.equal(f.manual.coverage().manualLoginCount, 1);
  }
  assert.equal(f.releases(), 9); assert.equal(f.requests.filter(row => row.pathname.endsWith('/logout')).length, 0);
  await f.reuse.logout(admin, { cleanup: true });
  assert(binding.page.isClosed()); assert.equal(binding.context.live, false);
  assert.equal(f.requests.filter(row => row.pathname.endsWith('/logout')).length, 1);
  assert.equal(f.manual.actorHandles.size, 0);
  const logout = f.events.indexOf('admin:logout'), loggedOut = f.events.indexOf('admin:session:false', logout), closed = f.events.indexOf('admin:context.close', loggedOut);
  assert(logout >= 0 && loggedOut > logout && closed > loggedOut);
});

for (const [fault, change] of Object.entries({
  role: (_f, b) => { b.context.userDrift = { roleCode: 'OTHER' }; },
  roleName: (_f, b) => { b.context.userDrift = { role: 'OTHER' }; },
  username: (_f, b) => { b.context.userDrift = { username: 'OTHER' }; },
  displayName: (_f, b) => { b.context.userDrift = { name: 'OTHER' }; },
  permissions: (_f, b) => { b.context.userDrift = { permissionCodes: ['DIFFERENT'] }; },
  accountId: (_f, b) => { b.context.tenantDrift = { id: 'OTHER' }; },
  accountCode: (_f, b) => { b.context.tenantDrift = { code: 'OTHER' }; },
  schema: (_f, b) => { b.context.tenantDrift = { schemaName: 'OTHER' }; },
  database: (_f, b) => { b.context.tenantDrift = { databaseName: 'OTHER' }; },
  expired: (_f, b) => { b.context.live = false; },
  disconnected: (f) => { f.browser.connected = false; f.browser.emit('disconnected'); },
  closed: async (_f, b) => b.context.close(),
  popup: async (_f, b) => b.context.newPage(),
  actorRole: (_f, _b, actor) => { actor.roleCode = 'OTHER'; },
  actorAccount: (_f, _b, actor) => { actor.defaultAccountSetCode = 'OTHER'; }
})) test(`ADMIN ${fault} drift fails permanently without replacement login or context`, async () => {
  const f = model(), admin = f.actor('admin'), binding = await f.bind(admin);
  await f.reuse.remember(admin, binding.page, binding.handle); await f.reuse.park({ account }, admin);
  await change(f, binding, admin);
  await assert.rejects(f.reuse.resume(admin));
  await assert.rejects(f.reuse.verify(admin), /HANDOFF_REQUIRED/);
  await assert.rejects(f.reuse.logout(admin, { cleanup: true }), /HANDOFF_REQUIRED/);
  assert.equal(f.manual.coverage().manualLoginCount, 1); assert.equal(f.manual.coverage().contextsStarted, 1);
  assert.equal(f.requests.filter(row => row.pathname.endsWith('/logout')).length, 0); assert(f.unsafe());
});

test('stage drain and page shutdown precede precise actor lock release; lock failure stops reuse', async () => {
  const f = model(), admin = f.actor('admin'), binding = await f.bind(admin);
  await f.reuse.remember(admin, binding.page, binding.handle); f.lockFault = true;
  await assert.rejects(f.reuse.park({ account }, admin), /MODEL_LOCK_OWNERSHIP_DRIFT/);
  const blank = f.events.indexOf('admin:goto:about:blank'), release = f.events.indexOf('admin:release-locks');
  assert(f.events.lastIndexOf('drain', blank) < blank && f.events.lastIndexOf('drain', release) > blank && release > blank);
  await assert.rejects(f.reuse.resume(admin), /HANDOFF_REQUIRED/); assert(f.unsafe()); assert.equal(f.manual.coverage().manualLoginCount, 1);
});

for (const fault of ['http', 'body', 'session']) test(`unknown logout ${fault} is never retried or reported closed`, async () => {
  const f = model(), admin = f.actor('admin'), binding = await f.bind(admin);
  await f.reuse.remember(admin, binding.page, binding.handle); binding.context.logoutFault = fault;
  await assert.rejects(f.reuse.logout(admin, { cleanup: true }));
  await assert.rejects(f.reuse.logout(admin, { cleanup: true }), /HANDOFF_REQUIRED/);
  assert.equal(f.requests.filter(row => row.pathname.endsWith('/logout')).length, 1);
  assert.equal(binding.page.isClosed(), false); assert.equal(f.manual.actorHandles.size, 1); assert(f.unsafe());
});

test('unknown writes forbid further ADMIN reuse or logout', async () => {
  const f = model(), admin = f.actor('admin'), binding = await f.bind(admin);
  await f.reuse.remember(admin, binding.page, binding.handle); f.setUnsafe();
  await assert.rejects(f.reuse.park({ account }, admin), /HANDOFF_REQUIRED/);
  await assert.rejects(f.reuse.logout(admin), /HANDOFF_REQUIRED/);
  assert.equal(f.releases(), 0); assert.equal(f.requests.filter(row => row.pathname.endsWith('/logout')).length, 0);
});

async function leafModel() {
  const f = model(), admin = f.actor('admin'), creator = f.actor('creator');
  const roles = { R: ['read'], RC: ['read', 'create'], RA: ['read', 'audit'], RV: ['read', 'reverse'], RD: ['read', 'delete'], EMPTY: [] };
  const ownedRoles = Object.keys(roles).map(key => ({ key, code: key, name: key }));
  const types = Object.fromEntries(['sales', 'purchase', 'inventory', 'production'].map((name, i) => [name, { documentType: ['salesOrder', 'purchaseOrder', 'otherStockIn', 'materialIssue'][i], group: name, api: '/api/' + name, test: name }]));
  const fixture = { admin, creator, account, actors: ['admin', 'creator'], expected: { inv_stock_txn: [] }, controller: { registerActor: async () => {} } };
  const tracks = new Map(), lockEvents = [], releases = [], locks = new Map(); let draftNo = 0;
  const state = { assert, createA220AdminContextReuse, manual: f.manual, apiBase, frontend, fixtures: [fixture], actors: [admin, creator], types, roles, ownedRoles,
    sessionHandles: new Map(), browser: f.browser, context: null, page: null, unknown: false, recoveryFailed: false,
    phase: 'prepare', result: { matrix: [], assertions: [] }, receipts: [], token: 'offline',
    persist: async () => {}, track: promise => promise,
    drainClients: async () => { f.events.push('leaf.drain'); },
    trackBrowser: async context => { tracks.set(context, (tracks.get(context) || 0) + 1); },
    releaseLocks: async (_fixture, actor) => { releases.push(actor.username); lockEvents.push([actor.username, state.page?.url()]); locks.delete(actor.username); },
    snapshot: () => fixture.expected, draftBody: () => ({}),
    makeDraft: async () => ({ id: String(++draftNo), billNo: 'B' + draftNo }), apiPost: async () => {},
    matrixRA: async (_fixture, config) => { const actor = fixture.roleActors?.RA; if (actor) actor.permissions = roles.RA.map(action => config.group + '.' + action); },
    setRole: async (_fixture, role, permissionCodes) => { role.permissions = permissionCodes; const actor = fixture.roleActors?.[role.key]; if (actor) actor.permissions = permissionCodes; },
    exactRole: (_role, permissionCodes) => { if (_role.key === 'RA') _role.permissions = permissionCodes; },
    createIsolatedRoleSessionFixture: (_base, options) => f.actor(options.roleCode, options.roleCode, [...ownedRoles.find(role => role.code === options.roleCode).permissions]),
    deniedWrites: async () => {}, readMatrix: async () => {}, rowByBill: () => ({ status: 'DRAFT' }),
    directAppEntry: async () => {}, browserRequests: new Map(), capture: async () => {}, buttons: async () => ({}), blockedHandlers: async () => {}, outputUi: async () => {}, positiveUI: async () => {},
    openDocument: async () => { locks.set(state.page.context().actor.username, 'exact-owned-document'); }, assertProtected: async () => {}
  };
  const context = vm.createContext(state);
  vm.runInContext([
    extract('async function api(actor, pathname,', '\nasync function trackBrowser('),
    extract('const actorPages=new Map(),trackedContexts=new WeakSet();', '\nasync function openAdminPermissionPage('),
    extract('async function anonymous401(', '\nconst locksSql =')
  ].join('\n'), context);
  return { ...f, state, fixture, admin, creator, roles, types, tracks, releases, lockEvents, locks };
}

test('real leaf four-domain orchestration proves 26 logins, six roles x four logins, one ADMIN context and context cap <= 4', async () => {
  const f = await leafModel();
  await f.state.openActorSession(f.creator); await f.state.openActorSession(f.admin);
  const original = f.state.sessionHandles.get(f.admin);
  await f.state.browserSetup(f.admin); const originalPage = f.state.page;
  await f.state.closeContext(f.fixture, f.admin);
  for (const [name, config] of Object.entries(f.types)) await f.state.exerciseDomain(f.fixture, name, config);
  assert.equal(f.state.result.matrix.length, 28); assert.equal(f.state.sessionHandles.get(f.admin), original);
  assert.equal(f.manual.coverage().manualLoginCount, 26); assert.equal(f.manual.coverage().contextLimit, 4); assert(f.manual.coverage().peakContexts <= 4);
  for (const role of Object.keys(f.roles)) assert.equal(f.events.filter(event => event === `${role}:login`).length, 4);
  assert.equal(f.events.filter(event => event === 'admin:login').length, 1); assert.equal(f.events.filter(event => event === 'creator:login').length, 1);
  assert.equal(f.tracks.get(originalPage.context()), 1); assert([...f.tracks.values()].every(count => count === 1));
  assert.equal(f.releases.filter(name => name === 'admin').length, 9);
  assert(f.lockEvents.filter(([actor]) => actor === 'admin').every(([, url]) => url === 'about:blank'));
  assert.equal(f.locks.size, 0); assert.equal(originalPage.url(), 'about:blank'); assert.equal(originalPage.callbacks.size, 0);
  await f.state.logoutActor(f.admin, { cleanup: true }); await f.state.logoutActor(f.creator, { cleanup: true });
  assert.equal(f.state.sessionHandles.size, 0); assert.equal(f.manual.actorHandles.size, 0); assert.equal(f.contexts.size, 0);
});

test('real leaf cannot reopen an expired ADMIN from api, browser setup or direct open', async () => {
  const f = await leafModel(); await f.state.openActorSession(f.admin);
  await f.state.browserSetup(f.admin); const context = f.state.page.context();
  await f.state.closeContext(f.fixture, f.admin); context.live = false;
  await assert.rejects(f.state.api(f.admin, '/api/system/session'));
  await assert.rejects(f.state.browserSetup(f.admin), /HANDOFF_REQUIRED/);
  await assert.rejects(f.state.openActorSession(f.admin), /HANDOFF_REQUIRED/);
  assert.equal(f.manual.coverage().manualLoginCount, 1); assert.equal(f.manual.coverage().contextsStarted, 1); assert.equal(f.state.unknown, true);
  assert.equal(f.state.result.adminReuse.status, 'HANDOFF_REQUIRED'); assert.equal(f.state.result.adminReuse.automaticRelogin, false);
});

test('real leaf cleanup keeps unknown logout unproven and blocks destructive fixture deletion', async () => {
  const f = await leafModel(); await f.state.openActorSession(f.admin);
  [...f.contexts][0].logoutFault = 'http';
  await assert.rejects(f.state.logoutActor(f.admin, { cleanup: true }));
  const calls = { delete: 0, roles: 0, schema: 0, drain: [] };
  f.state.fixture = f.fixture; f.state.clientsClosed = false; f.state.result.cleanup = [];
  f.state.rememberFailure = () => {}; f.state.deleteOwnedBusiness = async () => { calls.delete++; };
  f.state.deleteOwnedRoles = async () => { calls.roles++; }; f.fixture.cleanup = {}; f.fixture.businessRegistry = {};
  f.fixture.controller = { drain: async value => { calls.drain.push(value.clientsClosed); assert.equal(value.clientsClosed, true); },
    cleanupIdentities: async () => { throw Error('MODEL_LIVE_SESSION_RETAINED'); }, cleanup: async () => { calls.schema++; }, evidence: () => ({}) };
  vm.runInContext(extract('async function cleanupFixture(fixture) {', '\nconst sourcePaths ='), vm.createContext(f.state));
  await assert.rejects(f.state.cleanupFixture(f.fixture), /cleanup incomplete/);
  assert.equal(f.state.unknown, true); assert.equal(f.state.sessionHandles.size, 1); assert.equal(f.fixture.cleanup.loggedOut, undefined);
  assert.equal(f.state.result.adminReuse.status, 'HANDOFF_REQUIRED');
  assert.deepEqual(calls, { delete: 0, roles: 0, schema: 0, drain: [false] });
  assert.equal(f.requests.filter(row => row.pathname.endsWith('/logout')).length, 1);
});

test('real native linker loads the pinned helper without evaluating leaf or starting native resources', async () => {
  const sourceRoot = path.join(packageRoot, 'candidate'), leafPins = [];
  async function walk(directory) { for (const entry of await readdir(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name); if (entry.isDirectory()) await walk(file);
    else leafPins.push({ path: file, realpath: await realpath(file), sha256: createHash('sha256').update(await readFile(file)).digest('hex') });
  } }
  await walk(path.join(sourceRoot, 'scripts'));
  const driver = createDocumentNativeDriver({ task: 'A220', sourceRoot, leafPath: path.join(sourceRoot, 'scripts/a220-document-role-regression.mjs'), leafPins,
    runId: 'offline', apiOrigin: apiBase, frontendOrigin: new URL(frontend).origin, pg: { user: 'offline', database: 'offline' } });
  const result = await driver.linkOnly(); assert.equal(result.status, 'linked');
  assert(result.modules.includes(path.join(sourceRoot, 'scripts/helpers/a220-admin-context-reuse.mjs')));
  assert.equal(driver.evidence().started, false); assert.equal(driver.evidence().bodyEntered, false);
});

test('actual SourceTextModule helper accepts native host pages across VM realms and still checks identity', async () => {
  const f = model(), admin = f.actor('admin'), binding = await f.bind(admin), realm = vm.createContext({ URL });
  const source = await readFile(new URL('../candidate/scripts/helpers/a220-admin-context-reuse.mjs', import.meta.url), 'utf8');
  const module = new vm.SourceTextModule(source, { context: realm });
  await module.link(async spec => {
    assert.equal(spec, 'node:assert/strict');
    return new vm.SyntheticModule(['default'], function () { this.setExport('default', assert); }, { context: realm });
  });
  await module.evaluate();
  const vmReuse = module.namespace.createA220AdminContextReuse({ manual: f.manual, apiBase, frontend,
    drain: async () => {}, releaseLocks: async () => {}, isUnsafe: () => false, onFailure: () => {} });
  assert.notEqual(Object.getPrototypeOf(binding.context.pages()), vm.runInContext('Array.prototype', realm));
  await vmReuse.remember(admin, binding.page, binding.handle);
  await vmReuse.park({ account }, admin); const resumed = await vmReuse.resume(admin);
  assert.equal(resumed.page, binding.page); assert.equal(resumed.handle, binding.handle);
  binding.context.userDrift = { permissionCodes: ['changed'] };
  await assert.rejects(vmReuse.verify(admin), /PERMISSION_DRIFT/);
  await assert.rejects(vmReuse.resume(admin), /HANDOFF_REQUIRED/);
  assert.equal(f.manual.coverage().manualLoginCount, 1);
});

test('existing three VOID password boundaries and six-role lifecycle remain intact', () => {
  assert.match(leaf, /const roles = \{ R: \['read'\], RC: \['read', 'create'\], RA: \['read', 'audit'\], RV: \['read', 'reverse'\], RD: \['read', 'delete'\], EMPTY: \[\] \}/);
  assert.equal((leaf.match(/deletion: 'void'/g) || []).length, 3);
  assert.match(leaf, /await manual\.voidDocument\(/);
  assert.match(leaf, /if \(roleKey !== 'ADMIN'\) await logoutActor\(actor\)/);
  assert.match(leaf, /assert\(!unknown && !recoveryFailed\); await drainClients\(\); const initial/);
  assert.match(leaf, /if \(onlyActor && lock\.holder_user_id !== onlyActor\.userId\) continue/);
});
