import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {createOwnedAgentLogin} from '../scripts/helpers/agent-ui-login.mjs';

// Scope-only contracts against the real helper. No credential contents, real FS
// credential access, browser, API or database; unchanged safety contracts are inherited.
const runId = 'a14310190022';
const grant = {operator:'codex', normalUiPassword:true, userGrant:'user_authorized_20261018_codex_normal_ui_login'};
function planFor(task = 'A143') {
  const runDir = `/private/tmp/${task.toLowerCase()}-${runId}`, database = `jdy_${task.toLowerCase()}_current_${runId}`;
  return {task, runId, mode:'current_tenant_only', runDir, databases:[database],
    authorization:{ready:true, ...grant}, operatorScope:{...grant}, budget:{agentLogins:1}, ports:{frontend:15280}, frontend:{origin:'http://127.0.0.1:15280'},
    manualScope:{task, tenantCode:`${task}-MIG-${runId.toUpperCase()}`, tenantId:'01234567-1234-1234-1234-0123456789ab'},
    manualAdminBootstrap:{kind:'initialize-existing-seed-admin-once', username:'admin', database, credentialPath:`${runDir}/manual-admin.txt`, algorithm:'pbkdf2-sha256-v1'}};
}
const noSideEffects = () => { throw new Error('OFFLINE_SCOPE_MUST_NOT_USE_RESOURCE'); };
const create = plan => createOwnedAgentLogin({plan, nativeOwner:{assertManualAdminReady:noSideEffects}, beforeLogin:noSideEffects, fsIO:new Proxy({}, {get:noSideEffects})});
function rejects(changes, code) {
  for (const change of changes) {
    const plan = planFor(); change(plan);
    assert.throws(() => create(plan), error => error.code === code && error.message === code);
  }
}

test('only four A143 scope lines differ; complete private-file and UI safety body is frozen', async () => {
  const old = await readFile(new URL('../../a224-real-a142-r2/scripts/helpers/agent-ui-login.mjs', import.meta.url), 'utf8');
  const current = await readFile(new URL('../scripts/helpers/agent-ui-login.mjs', import.meta.url), 'utf8');
  const sha = value => createHash('sha256').update(value).digest('hex');
  assert.equal(sha(old), 'e41c0a7b384a695bc9419630d2f6beb55375333a38e4d3cd4914209cb30c5196');
  let expected = old;
  for (const [from, to] of [
    ["plan?.task === 'A142'", "plan?.task === 'A143'"],
    ['`/private/tmp/a142-${plan.runId}`', '`/private/tmp/a143-${plan.runId}`'],
    ['`jdy_a142_current_${plan.runId}`', '`jdy_a143_current_${plan.runId}`'],
    ["s?.task === 'A142'", "s?.task === 'A143'"],
    ['`A142-MIG-${plan.runId.toUpperCase()}`', '`A143-MIG-${plan.runId.toUpperCase()}`'],
    ['owned A142 seed admin.', 'owned A143 seed admin.']
  ]) { assert.equal(expected.split(from).length, 2); expected = expected.replace(from, to); }
  assert.equal(current, expected);
  assert.equal(sha(current), 'b2bc5471f009d29c8188cfd8a07e09970874b7a6961cc25d9b9e72067f6d741c');
  const marker = 'export function createOwnedAgentLogin', body = current.slice(current.indexOf(marker));
  assert.equal(body, old.slice(old.indexOf(marker)));
  assert.equal(Buffer.byteLength(body), 9904);
  assert.equal(sha(body), '7b19646f20371a08fe439f3f9f8424d37ef82f558d0558296d8770c95550c39e');
});

test('authorized A143 current-tenant plan is admitted without accessing resources', () => {
  assert.equal(create(planFor()).constructor.name, 'AsyncFunction');
});
test('complete prior A142 plan and non-current mode are refused', () => {
  assert.throws(() => create(planFor('A142')), error => error.code === 'AGENT_LOGIN_SCOPE');
  rejects([p => { p.mode = 'restore_only'; }], 'AGENT_LOGIN_SCOPE');
});
test('A143 run directory is exact and cannot alias A142 or a different run', () => {
  rejects([p => { p.runDir = `/private/tmp/a142-${runId}`; }, p => { p.runDir += '-other'; }], 'AGENT_LOGIN_RUN_BINDING');
});
test('A143 owns exactly its current database', () => {
  rejects([p => { p.databases = [`jdy_a142_current_${runId}`]; }, p => { p.databases = [`jdy_a143_mig_${runId}`]; }, p => { p.databases.push('other'); }], 'AGENT_LOGIN_RUN_BINDING');
});
test('A143 manual scope and tenant code stay bound to the selected run', () => {
  rejects([p => { p.manualScope.task = 'A142'; }, p => { p.manualScope.tenantCode = `A142-MIG-${runId.toUpperCase()}`; }, p => { p.manualScope.tenantCode = 'A143-MIG-000000000000'; }, p => { p.manualScope.tenantId = 'invalid'; }], 'AGENT_LOGIN_TENANT');
});
test('the original explicit Codex user grant and readiness remain required', () => {
  rejects([p => { p.authorization.userGrant = 'other'; }, p => { p.authorization.operator = 'human'; }, p => { p.authorization.normalUiPassword = false; }, p => { p.authorization.ready = false; }], 'AGENT_LOGIN_AUTHORIZATION');
  rejects([p => { p.operatorScope.userGrant = 'other'; }, p => { p.operatorScope.extra = true; }], 'AGENT_LOGIN_OPERATOR_SCOPE');
});
test('one login budget and exact seed-admin credential binding remain required', () => {
  rejects([p => { p.budget.agentLogins = 2; }], 'AGENT_LOGIN_BUDGET_OR_ORIGIN');
  rejects([p => { p.manualAdminBootstrap.credentialPath = `/private/tmp/a142-${runId}/manual-admin.txt`; }, p => { p.manualAdminBootstrap.database = `jdy_a142_current_${runId}`; }, p => { p.manualAdminBootstrap.username = 'other'; }, p => { p.manualAdminBootstrap.algorithm = 'other'; }], 'AGENT_LOGIN_CREDENTIAL_BINDING');
});

for (const failurePoint of ['directory', 'file']) test(`A143 identity reaches inherited private ${failurePoint} guard without reading any credential`, async () => {
  const plan = planFor(), events = [];
  const directory = {dev:1, ino:2, uid:process.getuid(), gid:20, mode:failurePoint === 'directory' ? 0o40755 : 0o40700,
    isDirectory:() => true, isSymbolicLink:() => false};
  const invalidFile = {uid:process.getuid(), mode:0o100644, nlink:1, size:48, isFile:() => true, isSymbolicLink:() => false};
  const fsIO = {
    async lstat(path) { events.push(['lstat', path]); assert.ok([plan.runDir, plan.manualAdminBootstrap.credentialPath].includes(path)); return path === plan.runDir ? directory : invalidFile; },
    async realpath(path) { assert.equal(path, plan.runDir); return path; },
    async open(path) { assert.equal(path, plan.runDir); events.push(['open-directory', path]); return {async stat() { return directory; }, async close() { events.push(['close-directory', path]); }}; }
  };
  const page = {url:() => 'http://127.0.0.1:15280/', async evaluate(_fn, args) { assert.equal(args.accountSetCode, plan.manualScope.tenantCode); return true; },
    getByTestId(id) { return {async uncheck() { assert.equal(id, 'login-remember'); }, async fill(value) { assert.equal(id, 'login-username'); assert.equal(value, 'admin'); }, async selectOption(value) { assert.equal(value, plan.manualScope.tenantCode); }, click:noSideEffects}; }};
  const nativeOwner = {async assertManualAdminReady() { return {userId:'01234567-1234-1234-1234-0123456789ac', username:'admin', initializations:1,
    database:plan.databases[0], credentialFile:plan.manualAdminBootstrap.credentialPath, algorithm:'pbkdf2-sha256-v1', mode:0o600}; }};
  const login = createOwnedAgentLogin({plan, nativeOwner, beforeLogin:async () => {}, fsIO}), now = Date.now();
  await assert.rejects(() => login({page, username:'admin', expectedRole:'ADMIN', accountSetCode:plan.manualScope.tenantCode, waitMs:10000, waitStartedAt:now, waitDeadlineAt:now+10000}),
    error => error.code === (failurePoint === 'directory' ? 'AGENT_LOGIN_PRIVATE_DIRECTORY' : 'AGENT_LOGIN_PRIVATE_FILE'));
  assert.deepEqual(events.filter(([operation]) => operation === 'lstat').map(([,path]) => path), failurePoint === 'directory' ? [plan.runDir] : [plan.runDir, plan.manualAdminBootstrap.credentialPath]);
  if (failurePoint === 'file') assert.equal(events.at(-1)[0], 'close-directory');
});
