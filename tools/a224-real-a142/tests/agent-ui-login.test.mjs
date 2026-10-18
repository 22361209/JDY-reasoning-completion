import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createOwnedAgentLogin} from '../scripts/helpers/agent-ui-login.mjs';

// Only A142 scope and identity deltas are exercised here. The accepted A141 safety
// body is checked byte-for-byte below; its 66 existing contracts are not rerun.
const origin = 'http://127.0.0.1:15280';
const syntheticPassword = `Aa9!${'x'.repeat(43)}`;
function fixture({runId = '142142abcdef', seedOverride, mutateAfterSelection} = {}) {
  const operatorScope = {operator:'codex', normalUiPassword:true, userGrant:'user_authorized_20261018_codex_normal_ui_login'};
  const runDir = `/private/tmp/a142-${runId}`, database = `jdy_a142_current_${runId}`;
  const plan = {task:'A142', mode:'current_tenant_only', runId, runDir, databases:[database],
    authorization:{ready:true, ...operatorScope}, operatorScope, budget:{agentLogins:1}, ports:{frontend:15280}, frontend:{origin},
    manualScope:{task:'A142', tenantCode:`A142-MIG-${runId.toUpperCase()}`, tenantId:'01234567-1234-1234-1234-0123456789ab'},
    manualAdminBootstrap:{kind:'initialize-existing-seed-admin-once', username:'admin', database, credentialPath:`${runDir}/manual-admin.txt`, algorithm:'pbkdf2-sha256-v1'}};
  const events = [], state = {submits:0, passwordFills:0, ownerCalls:0, backendCalls:0};
  const seed = {userId:'01234567-1234-1234-1234-0123456789ac', username:'admin', initializations:1, database,
    credentialFile:plan.manualAdminBootstrap.credentialPath, algorithm:'pbkdf2-sha256-v1', mode:0o600, ...seedOverride};
  const page = {url:() => `${origin}/`,
    async evaluate(_fn, args) {
      // The unchanged DOM safety body is covered by the retained A141 contracts.
      assert.equal(args.username, 'admin'); assert.equal(args.accountSetCode, `A142-MIG-${runId.toUpperCase()}`);
      return true;
    },
    getByTestId(id) {
      return {
        async uncheck() { assert.equal(id, 'login-remember'); },
        async fill(value) {
          if (id === 'login-username') assert.equal(value, 'admin');
          else { assert.equal(id, 'login-password'); assert.equal(value, syntheticPassword); state.passwordFills++; }
        },
        async selectOption(value) {
          assert.equal(id, 'login-account-set'); assert.equal(value, `A142-MIG-${runId.toUpperCase()}`);
          events.push({kind:'select', accountSetCode:value}); mutateAfterSelection?.(plan);
        },
        async click() { assert.equal(id, 'login-submit'); state.submits++; }
      };
    }
  };
  const stat = directory => ({dev:1, ino:directory ? 2 : 3, uid:process.getuid(), gid:20,
    mode:directory ? 0o40700 : 0o100600, nlink:1, size:directory ? 0 : Buffer.byteLength(`${syntheticPassword}\n`),
    mtimeMs:10, ctimeMs:20, isDirectory:() => directory, isFile:() => !directory, isSymbolicLink:() => false});
  const directoryFor = target => {
    assert.ok([runDir, `${runDir}/manual-admin.txt`].includes(target), 'offline A142 file scope');
    return target === runDir;
  };
  const fsIO = {
    async lstat(target) { events.push({kind:'lstat', path:target}); return stat(directoryFor(target)); },
    async realpath(target) { directoryFor(target); return target; },
    async open(target) {
      const directory = directoryFor(target); events.push({kind:'open', path:target});
      return {async stat() { return stat(directory); },
        async read(buffer) { assert.equal(directory, false); return {bytesRead:buffer.write(`${syntheticPassword}\n`)}; },
        async close() { events.push({kind:'close', path:target}); }};
    }
  };
  const nativeOwner = {async assertManualAdminReady() { state.ownerCalls++; events.push({kind:'seed', database:seed.database, credentialFile:seed.credentialFile}); return seed; }};
  const beforeLogin = async () => { state.backendCalls++; };
  const input = () => { const now = Date.now(); return {page, username:'admin', expectedRole:'ADMIN', accountSetCode:plan.manualScope.tenantCode, waitMs:10000, waitStartedAt:now, waitDeadlineAt:now+10000}; };
  return {plan, seed, events, state, input, create:() => createOwnedAgentLogin({plan, nativeOwner, beforeLogin, fsIO})};
}

test('A142 helper differs from accepted A141 only in four explicit scope lines', async () => {
  const oldSource = await readFile(new URL('../../a224-real-a141/stage/scripts/helpers/agent-ui-login.mjs', import.meta.url), 'utf8');
  const newSource = await readFile(new URL('../scripts/helpers/agent-ui-login.mjs', import.meta.url), 'utf8');
  const substitutions = [
    ["plan?.task === 'A141' && plan.mode === 'restore_only'", "plan?.task === 'A142' && plan.mode === 'current_tenant_only'"],
    ['`/private/tmp/a141-${plan.runId}`', '`/private/tmp/a142-${plan.runId}`'],
    ['`jdy_a141_mig_${plan.runId}`', '`jdy_a142_current_${plan.runId}`'],
    ["s?.task === 'A141'", "s?.task === 'A142'"],
    ['`A141-MIG-${plan.runId.toUpperCase()}`', '`A142-MIG-${plan.runId.toUpperCase()}`'],
    ['owned A141 seed admin.', 'owned A142 seed admin.']
  ];
  let expected = oldSource;
  for (const [from, to] of substitutions) { assert.equal(expected.split(from).length, 2); expected = expected.replace(from, to); }
  assert.equal(newSource, expected);
  const bodyStart = 'export function createOwnedAgentLogin';
  assert.equal(newSource.slice(newSource.indexOf(bodyStart)), oldSource.slice(oldSource.indexOf(bodyStart)));
});

for (const runId of ['142142abcdef', 'fedcba654321']) test(`A142 run ${runId} binds its own seed, credential path and selected tenant`, async () => {
  const f = fixture({runId}), login = f.create(), receipt = await login(f.input());
  assert.deepEqual(receipt, {operator:'codex', method:'normal-ui-password', submitted:true, attempt:1, authenticationVerified:false});
  assert.equal(f.state.submits, 1); assert.equal(f.state.passwordFills, 1);
  assert.equal(f.state.ownerCalls, 3); assert.equal(f.state.backendCalls, 3);
  assert.deepEqual(f.events.filter(e => e.kind === 'open').map(e => e.path), [`/private/tmp/a142-${runId}`, `/private/tmp/a142-${runId}/manual-admin.txt`]);
  assert.deepEqual(f.events.filter(e => e.kind === 'select'), [{kind:'select', accountSetCode:`A142-MIG-${runId.toUpperCase()}`}]);
});

for (const [name, change, code] of [
  ['A141 task', p => p.task = 'A141', 'AGENT_LOGIN_SCOPE'],
  ['restore_only mode', p => p.mode = 'restore_only', 'AGENT_LOGIN_SCOPE'],
  ['data_only mode', p => p.mode = 'data_only', 'AGENT_LOGIN_SCOPE'],
  ['A141 run directory', p => p.runDir = `/private/tmp/a141-${p.runId}`, 'AGENT_LOGIN_RUN_BINDING'],
  ['another run directory', p => p.runDir = '/private/tmp/a142-fedcba654321', 'AGENT_LOGIN_RUN_BINDING'],
  ['A141 migration database', p => p.databases[0] = `jdy_a141_mig_${p.runId}`, 'AGENT_LOGIN_RUN_BINDING'],
  ['A142 historical database', p => p.databases[0] = `jdy_a142_mig_${p.runId}`, 'AGENT_LOGIN_RUN_BINDING'],
  ['another run database', p => p.databases[0] = 'jdy_a142_current_fedcba654321', 'AGENT_LOGIN_RUN_BINDING'],
  ['second database', p => p.databases.push('other'), 'AGENT_LOGIN_RUN_BINDING'],
  ['A141 manual scope', p => p.manualScope.task = 'A141', 'AGENT_LOGIN_TENANT'],
  ['A141 tenant code', p => p.manualScope.tenantCode = `A141-MIG-${p.runId.toUpperCase()}`, 'AGENT_LOGIN_TENANT'],
  ['another run tenant code', p => p.manualScope.tenantCode = 'A142-MIG-FEDCBA654321', 'AGENT_LOGIN_TENANT'],
  ['A141 bootstrap database', p => p.manualAdminBootstrap.database = `jdy_a141_mig_${p.runId}`, 'AGENT_LOGIN_CREDENTIAL_BINDING'],
  ['A141 credential path', p => p.manualAdminBootstrap.credentialPath = `/private/tmp/a141-${p.runId}/manual-admin.txt`, 'AGENT_LOGIN_CREDENTIAL_BINDING']
]) test(`A142 scope refuses ${name} before owner or file access`, () => {
  const f = fixture(); change(f.plan);
  assert.throws(() => f.create(), e => e.code === code);
  assert.equal(f.events.length, 0); assert.equal(f.state.backendCalls, 0);
});

for (const [name, seedOverride] of [
  ['A141 database', {database:'jdy_a141_mig_142142abcdef'}],
  ['A141 credential path', {credentialFile:'/private/tmp/a141-142142abcdef/manual-admin.txt'}],
  ['another run database', {database:'jdy_a142_current_fedcba654321'}],
  ['another run credential path', {credentialFile:'/private/tmp/a142-fedcba654321/manual-admin.txt'}]
]) test(`A142 owner refuses a seed from ${name}`, async () => {
  const f = fixture({seedOverride});
  await assert.rejects(() => f.create()(f.input()), e => e.code === 'AGENT_LOGIN_SEED_IDENTITY');
  assert.equal(f.events.some(e => e.kind === 'lstat'), false); assert.equal(f.state.submits, 0);
});

test('A142 callback refuses an A141 account set before owner or file access', async () => {
  const f = fixture(), input = f.input(); input.accountSetCode = `A141-MIG-${f.plan.runId.toUpperCase()}`;
  await assert.rejects(() => f.create()(input), e => e.code === 'AGENT_LOGIN_ACTOR');
  assert.equal(f.events.length, 0); assert.equal(f.state.backendCalls, 0);
});

test('A142 tenant identity drift after selection refuses before credential read', async () => {
  const f = fixture({mutateAfterSelection:p => { p.manualScope.tenantId = '01234567-1234-1234-1234-0123456789ad'; }});
  await assert.rejects(() => f.create()(f.input()), e => e.code === 'AGENT_LOGIN_PLAN_CHANGED');
  assert.equal(f.events.some(e => e.kind === 'lstat'), false); assert.equal(f.state.submits, 0);
});
