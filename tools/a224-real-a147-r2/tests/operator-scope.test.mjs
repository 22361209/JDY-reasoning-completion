import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {createOwnedAgentLogin} from '../stage/scripts/helpers/agent-ui-login.mjs';
import {caseScope} from '../stage/scripts/migration-case-support.mjs';

// Scope-only contracts against the real helper. No credential contents, real FS
// credential access, browser, API or database; unchanged safety contracts are inherited.
const runId = 'a14710190038';
const grant = {operator:'codex', normalUiPassword:true, userGrant:'user_authorized_20261018_codex_normal_ui_login'};
function planFor(task = 'A147') {
  const runDir = `/private/tmp/${task.toLowerCase()}-${runId}`, database = `jdy_${task.toLowerCase()}_mig_${runId}`;
  const tenantId = task === 'A147' ? caseScope(task, runId).tenantId : '01234567-1234-1234-1234-0123456789ab';
  return {task, runId, mode:'restore_only', runDir, databases:[database],
    authorization:{ready:true, ...grant}, operatorScope:{...grant}, budget:{agentLogins:1, adminCredentialInitializations:1}, ports:{frontend:15280}, frontend:{origin:'http://127.0.0.1:15280'},
    manualScope:{task, tenantCode:`${task}-MIG-${runId.toUpperCase()}`, tenantId},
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

test('only four A147 scope lines differ; complete private-file and UI safety body is frozen', async () => {
  const old = await readFile(new URL('../../a224-real-a141/stage/scripts/helpers/agent-ui-login.mjs', import.meta.url), 'utf8');
  const current = await readFile(new URL('../stage/scripts/helpers/agent-ui-login.mjs', import.meta.url), 'utf8');
  const sha = value => createHash('sha256').update(value).digest('hex');
  assert.equal(sha(old), '2414f0859df535578e0401fabcb74654e313443e6ab58dc6c247dce3bcbcb97e');
  let expected = old;
  for (const [from, to] of [
    ["plan?.task === 'A141'", "plan?.task === 'A147'"],
    ['`/private/tmp/a141-${plan.runId}`', '`/private/tmp/a147-${plan.runId}`'],
    ['`jdy_a141_mig_${plan.runId}`', '`jdy_a147_mig_${plan.runId}`'],
    ["s?.task === 'A141'", "s?.task === 'A147'"],
    ['`A141-MIG-${plan.runId.toUpperCase()}`', '`A147-MIG-${plan.runId.toUpperCase()}`'],
    ['owned A141 seed admin.', 'owned A147 seed admin.']
  ]) { assert.equal(expected.split(from).length, 2); expected = expected.replace(from, to); }
  assert.equal(current, expected);
  assert.equal(sha(current), '17e1f32f2ce81e712ce96c0f2ca5c6b233d26225293d9c44842a610285b8d2ee');
  const marker = 'export function createOwnedAgentLogin', body = current.slice(current.indexOf(marker));
  assert.equal(body, old.slice(old.indexOf(marker)));
  assert.equal(Buffer.byteLength(body), 9904);
  assert.equal(sha(body), '7b19646f20371a08fe439f3f9f8424d37ef82f558d0558296d8770c95550c39e');
});

test('authorized A147 restore-only plan uses the current run identity without resources', () => {
  const plan = planFor(), scope = caseScope('A147', runId);
  assert.equal(plan.runDir, '/private/tmp/a147-a14710190038');
  assert.deepEqual(plan.databases, ['jdy_a147_mig_a14710190038']);
  assert.equal(plan.manualScope.tenantCode, 'A147-MIG-A14710190038');
  assert.equal(plan.manualScope.tenantId, scope.tenantId);
  assert.equal(create(plan).constructor.name, 'AsyncFunction');
});
test('complete prior A141 plan, adjacent A151 plan and current-tenant mode are refused', () => {
  for (const task of ['A141', 'A151']) assert.throws(() => create(planFor(task)), error => error.code === 'AGENT_LOGIN_SCOPE');
  rejects([p => { p.mode = 'current_tenant_only'; }], 'AGENT_LOGIN_SCOPE');
});
test('A147 run directory is exact and cannot alias A141 or a different run', () => {
  rejects([p => { p.runDir = `/private/tmp/a141-${runId}`; }, p => { p.runDir += '-other'; }], 'AGENT_LOGIN_RUN_BINDING');
});
test('A147 owns exactly its migration database', () => {
  rejects([p => { p.databases = [`jdy_a141_mig_${runId}`]; }, p => { p.databases = [`jdy_a147_current_${runId}`]; }, p => { p.databases.push('other'); }], 'AGENT_LOGIN_RUN_BINDING');
});
test('A147 manual scope and tenant code stay bound to the selected run', () => {
  rejects([p => { p.manualScope.task = 'A141'; }, p => { p.manualScope.tenantCode = `A141-MIG-${runId.toUpperCase()}`; }, p => { p.manualScope.tenantCode = 'A147-MIG-000000000000'; }, p => { p.manualScope.tenantId = 'invalid'; }], 'AGENT_LOGIN_TENANT');
});
test('the original explicit Codex user grant and readiness remain required', () => {
  rejects([p => { p.authorization.userGrant = 'other'; }, p => { p.authorization.operator = 'human'; }, p => { p.authorization.normalUiPassword = false; }, p => { p.authorization.ready = false; }], 'AGENT_LOGIN_AUTHORIZATION');
  rejects([p => { p.operatorScope.userGrant = 'other'; }, p => { p.operatorScope.extra = true; }], 'AGENT_LOGIN_OPERATOR_SCOPE');
});
test('one login budget and exact seed-admin credential binding remain required', () => {
  rejects([p => { p.budget.agentLogins = 2; }], 'AGENT_LOGIN_BUDGET_OR_ORIGIN');
  rejects([p => { p.manualAdminBootstrap.credentialPath = `/private/tmp/a141-${runId}/manual-admin.txt`; }, p => { p.manualAdminBootstrap.database = `jdy_a141_mig_${runId}`; }, p => { p.manualAdminBootstrap.username = 'other'; }, p => { p.manualAdminBootstrap.algorithm = 'other'; }], 'AGENT_LOGIN_CREDENTIAL_BINDING');
});

for (const failurePoint of ['directory', 'file']) test(`A147 identity reaches inherited private ${failurePoint} guard without reading any credential`, async () => {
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
