import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import {constants} from 'node:fs';
import {createOwnedAgentLogin} from '../stage/scripts/helpers/agent-ui-login.mjs';
import {inspectLoginDom, publicDomDiagnostic} from '../stage/scripts/helpers/login-dom-contract.mjs';

const origin = 'http://127.0.0.1:15280', runId = 'a14710190057';
const grant = {operator:'codex', normalUiPassword:true, userGrant:'user_authorized_20261018_codex_normal_ui_login'};
function planFor() {
  const runDir = `/private/tmp/a147-${runId}`, database = `jdy_a147_mig_${runId}`;
  return {task:'A147', runId, mode:'restore_only', runDir, databases:[database], authorization:{ready:true, ...grant}, operatorScope:{...grant},
    budget:{agentLogins:1}, ports:{frontend:15280}, frontend:{origin},
    manualScope:{task:'A147', tenantCode:`A147-MIG-${runId.toUpperCase()}`, tenantId:'01234567-1234-1234-1234-0123456789ab'},
    manualAdminBootstrap:{kind:'initialize-existing-seed-admin-once', username:'admin', database, credentialPath:`${runDir}/manual-admin.txt`, algorithm:'pbkdf2-sha256-v1'}};
}

function fakeDom(code) {
  const attrs = new Set(), form = {hasAttribute:name => attrs.has(name)};
  const element = (tagName, type) => ({tagName, type, form, disabled:false, hidden:false, readOnly:false, getClientRects:() => [{}]});
  const user = {...element('INPUT', 'text'), value:'admin'};
  const password = element('INPUT', 'password');
  let forbiddenReads = 0;
  const forbidden = () => { forbiddenReads++; throw new Error('FORBIDDEN_SENSITIVE_READ'); };
  Object.defineProperty(password, 'value', {get:forbidden});
  const account = {...element('SELECT', 'select-one'), multiple:false, options:[{value:code, disabled:false}], value:'BLD-TEST'};
  const remember = {...element('INPUT', 'checkbox'), checked:true};
  const submit = element('BUTTON', 'submit');
  const nodes = [user, password, account, remember, submit];
  const root = {querySelectorAll:() => state.forms, contains:node => nodes.includes(node)};
  const ids = {'login-page':[root], 'login-username':[user], 'login-password':[password], 'login-account-set':[account], 'login-remember':[remember], 'login-submit':[submit]};
  const document = {querySelectorAll:selector => ids[selector.slice(14, -2)] ?? []};
  Object.defineProperty(document, 'cookie', {get:forbidden});
  const state = {user, password, account, remember, submit, root, form, forms:[form], ids, attrs, forbiddenReads:() => forbiddenReads};
  state.evaluate = (fn, args) => {
    const sandbox = {document, args};
    for (const name of ['window', 'localStorage', 'sessionStorage']) Object.defineProperty(sandbox, name, {get:forbidden});
    return vm.runInNewContext(`(${fn.toString()})(args)`, sandbox);
  };
  return state;
}

function harness(options = {}) {
  const plan = planFor(), dom = fakeDom(plan.manualScope.tenantCode), controller = new AbortController();
  const events = [], receipts = [], stats = {evaluations:0, fsCalls:0, reads:0, passwordFills:0, clicks:0, ownerChecks:0, closes:0, buffers:[]};
  const synthetic = 'Aa9!' + 'K'.repeat(43) + '\n'; // Synthetic only; never a real credential.
  const directory = {dev:1, ino:2, uid:process.getuid(), gid:20, mode:0o40700, isDirectory:() => true, isSymbolicLink:() => false};
  const file = {dev:1, ino:3, uid:process.getuid(), gid:20, mode:0o100600, nlink:1, size:48, mtimeMs:1, ctimeMs:1, isFile:() => true, isSymbolicLink:() => false};
  const fsIO = {
    async lstat(path) { stats.fsCalls++; assert.ok([plan.runDir, plan.manualAdminBootstrap.credentialPath].includes(path)); return path === plan.runDir ? directory : file; },
    async realpath(path) { stats.fsCalls++; return path; },
    async open(path, flags) {
      stats.fsCalls++; assert.ok(flags & constants.O_NOFOLLOW);
      const isDir = path === plan.runDir;
      return {async stat() { return isDir ? directory : file; }, async read(buffer) { assert.equal(isDir, false); stats.reads++; events.push('secret-read'); stats.buffers.push(buffer); buffer.write(synthetic); return {bytesRead:48}; },
        async close() { stats.closes++; options.afterClose?.({stats, dom}); }};
    }
  };
  const page = {url:() => origin + '/',
    async evaluate(fn, args) { stats.evaluations++; options.beforeEvaluate?.({stats, dom, args, controller}); return dom.evaluate(fn, args); },
    getByTestId(id) { return {
      async uncheck() { assert.equal(id, 'login-remember'); dom.remember.checked = false; },
      async fill(value) { if (id === 'login-username') dom.user.value = value; else { assert.equal(id, 'login-password'); assert.equal(value.length, 47); stats.passwordFills++; options.afterPasswordFill?.({stats, dom}); } },
      async selectOption(value) { assert.equal(id, 'login-account-set'); dom.account.value = value; options.afterSelect?.({stats, dom}); },
      async click() { assert.equal(id, 'login-submit'); stats.clicks++; }
    }; }
  };
  const nativeOwner = {async assertManualAdminReady() { return {userId:'01234567-1234-1234-1234-0123456789ac', username:'admin', initializations:1, database:plan.databases[0], credentialFile:plan.manualAdminBootstrap.credentialPath, algorithm:'pbkdf2-sha256-v1', mode:0o600}; }};
  const login = createOwnedAgentLogin({plan, nativeOwner, signal:controller.signal, fsIO, timeoutMs:options.timeoutMs ?? 3000,
    beforeLogin:async () => { stats.ownerChecks++; options.beforeOwner?.({stats, dom, plan}); },
    onPublicReceipt:async row => { receipts.push(structuredClone(row)); events.push(`receipt:${row.phase}:${row.status}`); await options.onReceipt?.(row); }});
  const run = () => { const now = Date.now(), waitMs = options.waitMs ?? 3000; return login({page, username:'admin', expectedRole:'ADMIN', accountSetCode:plan.manualScope.tenantCode, waitMs, waitStartedAt:now, waitDeadlineAt:now+waitMs}); };
  return {run, stats, dom, receipts, events, controller, file};
}
const refused = async (h, code) => assert.rejects(h.run(), error => error.code === code && error.message === code);
const noSecretActions = h => { assert.equal(h.stats.reads, 0); assert.equal(h.stats.passwordFills, 0); assert.equal(h.stats.clicks, 0); };
const last = h => h.receipts.at(-1);

test('initial exact option becomes ready before any private-file access, then submits once', async () => {
  const h = harness({beforeEvaluate:({stats, dom, args}) => { if (stats.evaluations === 1) dom.account.options = []; else if (stats.evaluations === 2) dom.account.options = [{value:args.accountSetCode, disabled:false}]; }});
  const result = await h.run();
  assert.equal(result.submitted, true); assert.equal(result.authenticationVerified, false);
  assert.equal(h.stats.evaluations, 6); assert.equal(h.stats.passwordFills, 1); assert.equal(h.stats.clicks, 1);
  assert.ok(h.events.indexOf('receipt:INITIAL_READY:ready') < h.events.indexOf('secret-read'));
  assert.deepEqual(h.receipts.map(row => row.phase), ['INITIAL_READY', 'AFTER_BINDING', 'BEFORE_PASSWORD_FILL', 'AFTER_PASSWORD_FILL', 'BEFORE_SUBMIT']);
});

test('permanently absent option reaches bounded refusal with zero credential reads', async () => {
  const h = harness({timeoutMs:80, beforeEvaluate:({dom}) => { dom.account.options = []; }});
  await refused(h, 'AGENT_LOGIN_TIMEOUT'); noSecretActions(h); assert.equal(h.stats.fsCalls, 0);
  assert.equal(last(h).phase, 'INITIAL_READY'); assert.equal(last(h).status, 'refused'); assert.equal(last(h).diagnostic.reason, 'TENANT_OPTION');
});

test('abort while awaiting initial readiness records refusal before returning', async () => {
  const h = harness({beforeEvaluate:({dom, controller}) => { dom.account.options = []; queueMicrotask(() => controller.abort()); }});
  await refused(h, 'AGENT_LOGIN_CANCELLED'); noSecretActions(h);
  assert.equal(last(h).phase, 'INITIAL_READY'); assert.equal(last(h).status, 'refused');
});

test('the runtime absolute deadline bounds initial wait independently of helper timeout', async () => {
  const h = harness({waitMs:25, timeoutMs:3000, beforeEvaluate:({dom}) => { dom.ids['login-page'] = []; }});
  await refused(h, 'AGENT_LOGIN_TIMEOUT'); noSecretActions(h);
  assert.equal(last(h).diagnostic.reason, 'CONTROL_UNIQUE');
});

test('binding drift immediately after selection refuses without private-file access', async () => {
  const h = harness({afterSelect:({dom}) => { dom.account.value = 'OTHER'; }});
  await refused(h, 'AGENT_LOGIN_DOM_BINDING'); noSecretActions(h);
  assert.equal(last(h).phase, 'AFTER_BINDING'); assert.equal(last(h).diagnostic.reason, 'BOUND_VALUES');
  assert.equal(last(h).diagnostic.detail, 'account:match');
});

test('DOM change after credential read is refused before password fill and buffer is wiped', async () => {
  const h = harness({afterClose:({stats, dom}) => { if (stats.closes === 2) dom.submit.disabled = true; }});
  await refused(h, 'AGENT_LOGIN_DOM_BINDING'); assert.equal(h.stats.reads, 1); assert.equal(h.stats.passwordFills, 0); assert.equal(h.stats.clicks, 0);
  assert.equal(last(h).phase, 'BEFORE_PASSWORD_FILL'); assert.equal(last(h).diagnostic.reason, 'CONTROL_OWNERSHIP_OR_VISIBILITY');
  assert.equal(last(h).diagnostic.detail, 'submit:enabled');
  assert.ok(h.stats.buffers.every(buffer => buffer.every(byte => byte === 0)));
});

test('DOM change after the single password fill refuses before submit', async () => {
  const h = harness({afterPasswordFill:({dom}) => { dom.remember.checked = true; }});
  await refused(h, 'AGENT_LOGIN_DOM_BINDING'); assert.equal(h.stats.passwordFills, 1); assert.equal(h.stats.clicks, 0);
  assert.equal(last(h).phase, 'AFTER_PASSWORD_FILL'); assert.equal(last(h).diagnostic.reason, 'BOUND_VALUES'); assert.equal(h.dom.forbiddenReads(), 0);
});

test('final owner check cannot hide a subsequent unsafe form target', async () => {
  const h = harness({beforeOwner:({stats, dom}) => { if (stats.ownerChecks === 3) dom.attrs.add('target'); }});
  await refused(h, 'AGENT_LOGIN_DOM_BINDING'); assert.equal(h.stats.passwordFills, 1); assert.equal(h.stats.clicks, 0);
  assert.equal(last(h).phase, 'BEFORE_SUBMIT'); assert.equal(last(h).diagnostic.reason, 'FORM_OR_CONTROL_TYPE');
});

test('new browser diagnostic preserves every original strict predicate without sensitive reads', async () => {
  const old = await readFile(new URL('../../a224-real-a147/stage/scripts/helpers/agent-ui-login.mjs', import.meta.url), 'utf8');
  const original = old.match(/page\.evaluate\(([\s\S]*?)\}, \{username:'admin'/)[1] + '}';
  const oldCheck = vm.runInNewContext(`(${original})`);
  const mutations = [
    d => {}, d => { d.ids['login-page'] = []; }, d => { d.ids['login-username'].push(d.user); }, d => { d.forms.push(d.form); },
    d => { d.root.contains = () => false; }, d => { d.user.form = {}; }, d => { d.user.disabled = true; }, d => { d.user.hidden = true; }, d => { d.user.getClientRects = () => []; },
    d => { d.attrs.add('action'); }, d => { d.attrs.add('target'); }, d => { d.user.tagName = 'TEXTAREA'; }, d => { d.user.type = 'email'; }, d => { d.user.readOnly = true; },
    d => { d.password.tagName = 'TEXTAREA'; }, d => { d.password.type = 'text'; }, d => { d.password.readOnly = true; }, d => { d.account.tagName = 'INPUT'; }, d => { d.account.multiple = true; },
    d => { d.remember.tagName = 'BUTTON'; }, d => { d.remember.type = 'text'; }, d => { d.submit.tagName = 'INPUT'; }, d => { d.submit.type = 'button'; },
    d => { d.account.options = []; }, d => { d.account.options.push({...d.account.options[0]}); }, d => { d.account.options[0].disabled = true; },
    d => { d.user.value = 'OTHER'; }, d => { d.account.value = 'OTHER'; }, d => { d.remember.checked = true; }
  ];
  for (const [index, mutate] of mutations.entries()) for (const expectedBound of [false, true]) {
    const d = fakeDom('A147-MIG-A14710190057'); d.account.value = 'A147-MIG-A14710190057'; d.remember.checked = false; mutate(d);
    const args = {username:'admin', accountSetCode:'A147-MIG-A14710190057', expectedBound};
    const before = d.evaluate(oldCheck, args), after = d.evaluate(inspectLoginDom, args);
    assert.equal(after.reason === 'READY', before, `predicate ${index}, bound=${expectedBound}`);
    assert.equal(d.forbiddenReads(), 0);
    assert.ok(Object.values(after).every(value => typeof value === 'boolean' || typeof value === 'string'));
    assert.ok(publicDomDiagnostic(after));
    assert.equal(publicDomDiagnostic({...after, detail:'SENSITIVE_ACTUAL_VALUE'}), null);
    assert.equal(publicDomDiagnostic({...after, password:'SENSITIVE_ACTUAL_VALUE'}), null);
  }
});

test('receipt rejection is a safe failure for both readiness and terminal refusal', async () => {
  for (const terminal of [false, true]) {
    const h = harness({timeoutMs:25, beforeEvaluate:({dom}) => { if (terminal) dom.account.options = []; }, onReceipt:async () => { throw new Error('SENSITIVE_CALLBACK_MARKER'); }});
    await refused(h, 'AGENT_LOGIN_RECEIPT_FAILED'); noSecretActions(h);
    assert.equal(JSON.stringify(h.receipts).includes('SENSITIVE_CALLBACK_MARKER'), false);
  }
});

test('pending receipt sink is bounded even when the login deadline has elapsed', {timeout:2500}, async () => {
  const h = harness({timeoutMs:20, onReceipt:() => new Promise(() => {})});
  await refused(h, 'AGENT_LOGIN_RECEIPT_FAILED'); noSecretActions(h);
  assert.ok(h.receipts.some(row => row.status === 'refused' && row.code === 'AGENT_LOGIN_TIMEOUT'));
});

test('safe receipts never read secrets, original private-file refusal remains and no second login is allowed', async () => {
  const h = harness(); await h.run();
  assert.equal(h.dom.forbiddenReads(), 0); assert.ok(h.stats.buffers.every(buffer => buffer.every(byte => byte === 0)));
  for (const row of h.receipts) {
    assert.deepEqual(Object.keys(row).sort(), ['code', 'diagnostic', 'kind', 'phase', 'status']);
    assert.equal(row.diagnostic.reason, 'READY'); assert.equal(row.diagnostic.detail, 'none'); assert.ok(Object.entries(row.diagnostic).every(([key, value]) => ['reason', 'detail'].includes(key) || typeof value === 'boolean'));
  }
  await refused(h, 'AGENT_LOGIN_SINGLE_ATTEMPT'); assert.equal(h.stats.reads, 1); assert.equal(h.stats.passwordFills, 1); assert.equal(h.stats.clicks, 1);
  const invalid = harness(); invalid.file.mode = 0o100644;
  await refused(invalid, 'AGENT_LOGIN_PRIVATE_FILE'); noSecretActions(invalid);
});
