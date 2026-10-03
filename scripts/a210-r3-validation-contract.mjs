#!/usr/bin/env node
// Pure ownership/control-flow contract. No database, Redis, HTTP or browser I/O.
import assert from 'node:assert/strict';
import { createHash, pbkdf2Sync, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
const source = await readFile(new URL('./a62-user-unlock-regression.mjs', import.meta.url), 'utf8');
const start = source.indexOf('function assert(condition, message)');
const end = source.indexOf('function isThisUserLoginRequest(request)');
assert(start > 0 && end > start);
const id = '11111111-1111-4111-8111-111111111111';
const roleId = '22222222-2222-4222-8222-222222222222';
const accountSetId = '33333333-3333-4333-8333-333333333333';
const admin = { userId: '44444444-4444-4444-8444-444444444444', username: 'r_contract_admin' };
const username = 'a62_' + '1'.repeat(32), displayName = 'Owned contract user', password = 'Mock-only-not-a-runtime-password!1';
const salt = Buffer.alloc(16, 7);
const passwordHash = '{pbkdf2-sha256-v1}' + Buffer.concat([salt, pbkdf2Sync(password, salt, 600000, 32, 'sha256')]).toString('hex');
const time = '2026-10-03T15:00:01.000Z';
const clone = value => JSON.parse(JSON.stringify(value));
function fixture() {
  return {
    row: { id, username, display_name: displayName, enabled: true, password_hash: passwordHash,
      created_by: null, updated_by: null, created_at: time, default_account_set_id: accountSetId,
      active_session_token: null, active_session_started_at: null },
    roles: [{ user_id: id, role_id: roleId }],
    grants: [{ id: '55555555-5555-4555-8555-555555555555', user_id: id, account_set_id: accountSetId,
      role_code: 'MEMBER', enabled: true, is_default: true, employee_code: null, version: 0, created_at: time }],
    logs: [{ id: '66666666-6666-4666-8666-666666666666', action_code: 'CREATE_USER', target_type: 'sys_user',
      target_id: id, target_no: username, success: true, actor_type: 'USER', operated_by: admin.userId,
      actor_username: admin.username, operated_at: time, module_code: 'SYSTEM' }]
  };
}
const emptySession = { database: { activeSessionTokenDigest: null, activeSessionStartedAtDigest: null, scopeCount: 0 },
  redis: { primarySessions: [], relatedKeys: [], expirationMembers: [] } };
function harness(options = {}) {
  const owned = fixture(); options.mutate?.(owned);
  const transactions = [];
  const sandbox = { Buffer, pbkdf2Sync, timingSafeEqual, username, displayName, password,
    adminIdentity: admin, container: 'mock-postgres', database: 'jdy_erp', databaseUser: 'jdy',
    uuidPattern: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    creationAttempted: options.attempted ?? true, createStatus: options.status === undefined ? 200 : options.status,
    userId: options.unknownResponse ? '' : id, baseline: undefined,
    result: { startedAt: '2026-10-03T15:00:00.000Z' }, secrets: new Set([password]),
    userCookies: new Set(), captureUserSessionInvariant: () => clone(options.session ?? emptySession),
    execFileSync: (program, argv, opts) => {
      assert.equal(program, 'docker'); assert.equal(argv.filter(x => x === '-c').length, 1);
      assert(!Object.hasOwn(opts, 'input'), 'SQL must use the guarded -c command, never stdin');
      const sql = argv[argv.indexOf('-c') + 1];
      if (sql.startsWith('BEGIN;')) { transactions.push(sql); if (options.transactionFailure) throw new Error('mock transaction failure'); return ''; }
      if (sql.includes("'users',(SELECT count(*)")) return JSON.stringify(options.residue ?? { users: 0, roles: 0, grants: 0, scopes: 0, logs: 0 });
      if (sql.includes("'roleId'")) return JSON.stringify({ roleId, accountSetId });
      if (sql.includes('FROM public.sys_user u')) return JSON.stringify(options.rows ?? [owned.row]);
      if (sql.includes('FROM public.sys_user_role r')) return JSON.stringify(owned.roles);
      if (sql.includes('FROM public.sys_user_account_set g')) return JSON.stringify(owned.grants);
      if (sql.includes('FROM public.sys_operation_log l')) return JSON.stringify(owned.logs);
      throw new Error('unconfigured SQL mock');
    }
  };
  const context = vm.createContext(sandbox, { codeGeneration: { strings: false, wasm: false } });
  const methods = new vm.Script(source.slice(start, end) + '\n({resolveCleanupIdentity,cleanupManagedUser,safeError})').runInContext(context);
  if (options.baseline) {
    const frozen = fixture(); sandbox.baseline = { ...frozen, creationLog: frozen.logs[0] };
  }
  return { methods, transactions, sandbox };
}
const cases = [];
async function rejectCase(name, options, reason) {
  const h = harness(options);
  await assert.rejects(() => h.methods.cleanupManagedUser(), reason);
  assert.equal(h.transactions.length, 0, `${name}: refuse before any deletion transaction`);
  cases.push(name);
}
for (const [name, mutate, reason] of [
  ['foreign name', x => { x.row.username = 'foreign'; }, /identity provenance/],
  ['foreign UUID', x => { x.row.id = roleId; }, /identity provenance/],
  ['foreign creator', x => { x.row.created_by = admin.userId; }, /identity provenance/],
  ['older creation', x => { x.row.created_at = '2026-10-02T00:00:00Z'; }, /identity provenance/],
  ['foreign credential', x => { x.row.password_hash = '{pbkdf2-sha256-v1}' + '0'.repeat(96); }, /credential/],
  ['extra role', x => { x.roles.push({user_id: id, role_id: accountSetId}); }, /exact WAREHOUSE role/],
  ['foreign grant', x => { x.grants[0].account_set_id = roleId; }, /unchanged BLD-TEST grant/],
  ['edited grant', x => { x.grants[0].version = 1; }, /unchanged BLD-TEST grant/],
  ['missing creation audit', x => { x.logs = []; }, /CREATE_USER audit/],
  ['wrong creation actor', x => { x.logs[0].operated_by = roleId; }, /CREATE_USER audit/],
  ['extra unknown log', x => { x.logs.push({...x.logs[0], action_code: 'DELETE_USER'}); }, /outside the exact owned/]
]) await rejectCase(name, { mutate }, reason);
await rejectCase('ambiguous ownership', { rows: [fixture().row, fixture().row] }, /ambiguous/);
await rejectCase('known user disappeared', { rows: [] }, /disappearance/);
await rejectCase('snapshot drift', { baseline: true, mutate: x => { x.row.created_at = '2026-10-03T15:00:02Z'; } }, /changed identity/);
for (const field of ['activeSessionTokenDigest', 'activeSessionStartedAtDigest', 'scopeCount']) {
  const session = clone(emptySession); session.database[field] = field === 'scopeCount' ? 1 : 'present';
  await rejectCase(`database session ${field}`, { session }, /zero employee database\/Redis sessions/);
}
for (const field of ['primarySessions', 'relatedKeys', 'expirationMembers']) {
  const session = clone(emptySession); session.redis[field] = ['present'];
  await rejectCase(`Redis ${field}`, { session }, /zero employee database\/Redis sessions/);
}
for (const [name, options] of [['API 200', {}], ['frozen baseline unchanged', {baseline: true}],
  ['committed response lost', {status: null, unknownResponse: true}]]) {
  const h = harness(options); const result = await h.methods.cleanupManagedUser();
  assert.equal(result.cleaned, true); assert.equal(h.transactions.length, 1);
  assert(h.transactions[0].includes('FOR UPDATE') && h.transactions[0].includes('IS DISTINCT FROM'));
  assert(!h.methods.safeError(new Error(passwordHash + password)).includes(passwordHash));
  cases.push(name);
}
for (const [name, options] of [['never attempted', {attempted: false}], ['409 not adopted', {status: 409}],
  ['no committed create', {status: null, unknownResponse: true, rows: []}]]) {
  const h = harness(options); assert.equal((await h.methods.cleanupManagedUser()).created, false);
  assert.equal(h.transactions.length, 0); cases.push(name);
}
for (const [name, options, reason] of [['transaction error', {transactionFailure: true}, /transaction failure/],
  ['residue retained', {residue: {users: 1, roles: 0, grants: 0, scopes: 0, logs: 0}}, /zero residue/]]) {
  const h = harness(options); await assert.rejects(() => h.methods.cleanupManagedUser(), reason);
  assert.equal(h.transactions.length, 1); cases.push(name);
}

const a20Source = await readFile(new URL('./a20-entry-name-spec-paste-regression.mjs', import.meta.url), 'utf8');
const a20Start = a20Source.indexOf('async function cleanupOwnedName(record, row)');
const a20End = a20Source.indexOf('async function cleanupOrder()', a20Start);
assert(a20Start > 0 && a20End > a20Start);
async function nameCase(options = {}) {
  const calls = [], transactions = [];
  const record = {id, expectedVersion: options.initial ? 0 : 1, payload: {code: 'A20-unique-N', name: 'Own name'}, listKey: 'product-name-list'};
  const row = {id, code: record.payload.code, name: record.payload.name, remark: 'A20-unique',
    version: options.drift ? 9 : record.expectedVersion, auditStatus: options.initial ? '未审核' : '已审核'};
  const disabled = {...row, version: options.initial ? 1 : 3, status: '禁用', auditStatus: '未审核'};
  if (options.readDrift) disabled.version++;
  const context = vm.createContext({record, row, batch: 'A20-unique', apiBase: 'http://mock.invalid', process: {env:{}},
    assertDeepEqual: (label, actual, expected) => assert.deepEqual(actual, expected, label),
    assertOwnedMaster: (expected, actual) => assert.equal(actual.id, expected.id),
    exactRows: async () => [disabled],
    requireApi: async (pathname, config) => {
      calls.push(config.method);
      return {version: pathname.endsWith('/reverse') ? 2 : options.badResponse ? 8 : disabled.version - (options.readDrift ? 1 : 0)};
    },
    execFileSync: (program, args, opts) => {
      assert.equal(program,'docker'); assert.equal(args.filter(x => x === '-c').length,1);
      assert(!Object.hasOwn(opts,'input')); transactions.push(args.at(-1)); return '';
    }
  },{codeGeneration:{strings:false,wasm:false}});
  const action = new vm.Script(a20Source.slice(a20Start,a20End)+'\ncleanupOwnedName(record,row)').runInContext(context);
  if (options.drift || options.readDrift || options.badResponse) {
    await assert.rejects(() => action); assert.equal(transactions.length,0);
    if (options.drift) assert.equal(calls.length,0);
  } else {
    await action; assert.equal(transactions.length,1);
    const sql=transactions[0];
    assert(sql.indexOf('LOCK TABLE public.md_product_name') < sql.indexOf('FOR UPDATE'));
    assert(sql.indexOf('FOR UPDATE') < sql.indexOf('LOCK TABLE public.md_product IN SHARE MODE'));
  }
}
for (const [name,options] of [['audited owned name',{}],['lost create response at initial version',{initial:true}],
  ['name version drift',{drift:true}],['name lifecycle response drift',{badResponse:true}],['name final row drift',{readDrift:true}]]) {
  await nameCase(options); cases.push(name);
}

console.log(JSON.stringify({ok: true, kind: 'mock-ownership-control-flow', cases: cases.length, names: cases,
  sourceSha256: createHash('sha256').update(source).digest('hex'), a20SourceSha256: createHash('sha256').update(a20Source).digest('hex'),
  limitations: ['Mocks do not prove SQL parsing, locks, transaction rollback, Redis races, real browser behavior or cleanup integration; those require the standard targeted run.']}, null, 2));
