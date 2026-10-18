import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import * as support from '../stage/scripts/migration-case-support.mjs';
import {A147_STAGES, createA147Progress, validateA147Progress, sanitizeA147Assertion} from '../stage/scripts/helpers/a147-public-diagnostics.mjs';

const leafUrl = new URL('../stage/scripts/a147-native-case.mjs', import.meta.url), leafPath = fileURLToPath(leafUrl);
const source = await readFile(leafUrl, 'utf8'), sha = value => createHash('sha256').update(value).digest('hex');
const pins = [{path:leafPath, realpath:leafPath, sha256:sha(source)}];
const runId = 'a14710190116', scope = support.caseScope('A147', runId), userId = '01234567-1234-1234-1234-0123456789ab';
const backup = {id:scope.backupId, backupName:'BK-A147-OFFLINE', backupSchemaName:scope.backupSchema, tableCount:92};
const {restoreFixture:r, fixture:f} = scope;
const projection = [
  `${r.firstAuditTxnId}|OTHER_STOCK_IN|${r.headerId}|${r.lineId}|${r.billNo}|2026-07-14|AUDIT|7.0000|7.0000|NULL|EXACT`,
  `${r.reverseTxnId}|OTHER_STOCK_IN|${r.headerId}|${r.lineId}|${r.billNo}|2026-07-14|REVERSE|-7.0000|0.0000|${r.firstAuditTxnId}|EXACT`,
  `${r.secondAuditTxnId}|OTHER_STOCK_IN|${r.headerId}|${r.lineId}|${r.billNo}|2026-07-14|AUDIT|7.0000|7.0000|NULL|EXACT`
];
const originalRows = {
  trace:[
    [r.firstAuditTxnId, 'AUDIT', 7, 7, null], [r.reverseTxnId, 'REVERSE', -7, 0, r.firstAuditTxnId], [r.secondAuditTxnId, 'AUDIT', 7, 7, null]
  ].map(([id, posting_action, qty_delta, qty_on_hand_after, reversal_of_txn_id], index) => JSON.stringify({id, posting_action, qty_delta, qty_on_hand_after, reversal_of_txn_id,
    trace_quality:'EXACT', account_set_id:scope.tenantId, source_bill_id:r.headerId, source_bill_line_id:r.lineId, source_bill_no:r.billNo, source_bill_date:'2026-07-14',
    product_id:f.productId, warehouse_id:f.warehouseId, occurred_at:`2026-07-14T01:00:0${index}+00:00`, amount:0})),
  header:[JSON.stringify({id:r.headerId, status:'AUDITED', created_at:'2026-07-14T00:00:00+00:00'})],
  lines:[JSON.stringify({id:r.lineId, bill_id:r.headerId, qty:7})],
  balance:[JSON.stringify({account_set_id:scope.tenantId, product_id:f.productId, warehouse_id:f.warehouseId, qty_on_hand:7, qty_available:7, qty_reserved:0})]
};

function harness(options = {}) {
  const rows = structuredClone(originalRows), progress = [], events = [], indexQueries = [];
  let state = 'before', restoreCalls = 0, mutations = 0;
  const actor = {userId, username:'admin', enabled:true, roleId:'01234567-1234-1234-1234-0123456789ac', roleCode:'ADMIN', roleEnabled:true,
    accountSetId:scope.tenantId, accountSetCode:scope.tenantCode, accountSetSchema:scope.tenantSchema, accountSetEnabled:true, grantRole:'ADMIN', grantEnabled:true};
  const sql = statement => {
    if (statement.includes('BEGIN;DELETE FROM')) { mutations++; events.push('MUTATION'); if (!options.mutationFailed) state = 'mutated'; return ''; }
    if (statement.includes('FROM pg_indexes')) {
      indexQueries.push(statement);
      if (statement.includes('OR indexdef LIKE')) return String(options.indexCount ?? 4);
      if (statement.includes('SELECT bool_or')) return options.exactUnique ? 't' : 'f';
      if (statement.includes("indexname = 'uq_inv_stock_txn_exact_posting_fact'")) return options.oldUnique ? '1' : '0';
      return String(options.exactCount ?? 1);
    }
    if (statement.includes('FROM information_schema.columns')) return '6';
    if (statement.includes('manual-actor-pin')) return JSON.stringify([{...actor, ...(options.actorDrift && state === 'restored' ? {grantEnabled:false} : {})}]);
    if (statement.includes('SELECT to_jsonb(b)::text')) return JSON.stringify({backup_name:backup.backupName, backup_schema_name:backup.backupSchemaName});
    if (statement.includes("jsonb_build_object('backupId'")) return JSON.stringify({backupId:backup.id, tenantId:scope.tenantId, actor:userId, at:'2026-10-19T01:16:01+08:00', withinWindow:!options.timeWrong});
    if (statement.includes('restored_at IS NOT NULL')) return options.metadataMissing ? '0' : '1';
    if (statement === 'SELECT clock_timestamp()::text') return '2026-10-19 01:16:00+08';
    if (statement.includes('SELECT concat_ws')) {
      if (state === 'mutated') return '';
      return (state === 'restored' && options.traceDrift ? [...projection.slice(0, 2), 'DIFFERENT_PUBLIC_FIXTURE'] : projection).join('\n');
    }
    if (statement.includes('SELECT to_jsonb(t)::text')) {
      const table = statement.includes('.inv_stock_txn ') ? 'trace' : statement.includes('.other_stock_in_line ') ? 'lines' : statement.includes('.other_stock_in ') ? 'header' : 'balance';
      const isBackup = statement.includes('"' + scope.backupSchema + '"');
      if (state === 'mutated' && !isBackup) return '';
      if (state === 'restored' && options.fullDrift && table === 'header') return JSON.stringify({...JSON.parse(rows.header[0]), created_at:'CHANGED_PUBLIC_TIME'});
      return rows[table].join('\n');
    }
    if (statement.includes('INSERT INTO')) return '';
    throw new Error('UNMATCHED_OFFLINE_SQL');
  };
  const owner = {runId, plan:{task:'A147', runId, databases:[scope.database], privateOwnerCapability:'OFFLINE_ONLY'}, active() {}, registerFrozenStatement() {},
    sqlSync(database, statement) { assert.equal(database, scope.database); return sql(statement); },
    async createDatabase() { events.push('CREATE_DATABASE_CALL'); }, async startBackend() { return {}; }, async stopBackend() {}, async assertRedisEmpty() {},
    async initializeManualAdmin() { return {username:'admin', userId, initializations:1}; },
    manualProvider:{async acquire() { return {}; }, async allowOwnedRestore() {}, async request(_handle, pathname) {
      if (pathname === '/api/system/session') return {status:200, bodyFinished:true, data:{authenticated:true, user:{username:'admin', roleCode:'ADMIN'}, tenant:{code:scope.tenantCode, id:scope.tenantId}}};
      if (pathname.endsWith('/restore')) { restoreCalls++; events.push('RESTORE_CALL'); state = 'restored'; return {status:200, bodyFinished:true, data:{ok:true}}; }
      return {status:200, bodyFinished:true, data:{ok:true, backup}};
    }}
  };
  // Execute the production leaf with only its existing history dependency mocked.
  // SQL is an in-memory string router; there is no process, DB, browser or API.
  const code = source.replace(/^import[^\n]*$/gm, '').replace(/^export /gm, '') + '\n({runA147NativeRestore})';
  const leaf = vm.runInNewContext(code, {assert, ...support, literal:support.sqlLiteral, identifier:support.sqlIdentifier, createA147Progress,
    assertCompleteCurrentHistory:async () => { events.push('HISTORY_CHECK'); }}, {filename:leafPath});
  const onProgress = async row => {
    const safe = validateA147Progress(row, runId); progress.push(safe); events.push(safe.stage);
    if (options.rejectStage === row.stage) throw new Error('SENSITIVE_CALLBACK_TEXT');
    if (options.pendingStage === row.stage) return new Promise(() => {});
  };
  return {progress, events, indexQueries, run:() => options.noProgress ? leaf.runA147NativeRestore(owner) : leaf.runA147NativeRestore(owner, {onProgress}), restoreCalls:() => restoreCalls, mutations:() => mutations};
}

async function assertion(h, stage) {
  let captured;
  await assert.rejects(h.run(), error => { captured = error; return error.code === 'ERR_ASSERTION'; });
  assert.equal(h.progress.at(-1).stage, stage);
  const publicError = sanitizeA147Assertion(captured, pins);
  assert.equal(publicError.location?.file, 'scripts/a147-native-case.mjs');
  assert.equal(publicError.location?.sourceSha256, sha(source));
  assert.ok(publicError.location.line > 0 && publicError.location.column > 0);
  return publicError;
}

test('original fixture, snapshot and index assertion implementations remain byte-identical', async () => {
  const old = await readFile(new URL('../../a224-real-a147-r2/stage/scripts/a147-native-case.mjs', import.meta.url), 'utf8');
  for (const [start, end] of [['export function fullA147Snapshot', 'export async function runA147NativeRestore'], ['function assertColumns', '\n\n\n  await owner.createDatabase']]) {
    const oldBlock = old.slice(old.indexOf(start), old.indexOf(end, old.indexOf(start)));
    const newEnd = end.startsWith('\n') ? '\n\n\n  await progress' : end;
    const newBlock = source.slice(source.indexOf(start), source.indexOf(newEnd, source.indexOf(start)));
    assert.equal(newBlock, oldBlock);
  }
  assert.match(source, /assertIndexes\(tenantSchema,false\)/);
  assert.doesNotMatch(source, /assertIndexes\(tenantSchema\);/);
});

test('current-head new tenant uses all four semantic definitions and retains 27 public stages', async () => {
  const h = harness(), result = await h.run();
  assert.equal(result.ok, true); assert.deepEqual(h.progress.map(row => row.stage), [...A147_STAGES]);
  assert.equal(h.indexQueries.length, 4); assert.doesNotMatch(h.indexQueries[0], /indexname IN/);
  for (const fragment of ['source_bill_date DESC, occurred_at DESC, id DESC', 'source_bill_id, source_bill_line_id)', 'reversal_of_txn_id IS NOT NULL', 'posting_action, txn_type']) assert.ok(h.indexQueries[0].includes(fragment));
  assert.ok(h.events.indexOf('DELETE_OWNED_FIXTURE') < h.events.indexOf('MUTATION'));
  assert.ok(h.events.indexOf('RESTORE_BACKUP') < h.events.indexOf('RESTORE_CALL'));
  const summaries = h.progress.filter(row => ['CHECK_FULL_BEFORE', 'CHECK_BACKUP_FULL', 'DELETE_OWNED_FIXTURE', 'CHECK_RESTORED_FULL'].includes(row.stage));
  for (const row of summaries) { assert.deepEqual(row.fixture, summaries[0].fixture); assert.deepEqual(Object.fromEntries(Object.entries(row.fixture).map(([key, value]) => [key, value.count])), {trace:3, header:1, lines:1, balance:1}); }
  assert.equal(h.progress.find(row => row.stage === 'CHECK_MUTATED_FULL').fixture.trace.count, 0);
});

test('missing semantic index still rejects and retains exact source location', async () => {
  const h = harness({indexCount:3}); const error = await assertion(h, 'CHECK_RESTORED_INDEXES');
  assert.equal(error.operator, 'strictEqual'); assert.equal(h.indexQueries.length, 1);
});

test('exact-fact multiplicity, uniqueness and published old unique index remain hard failures', async () => {
  for (const options of [{exactCount:0}, {exactUnique:true}, {oldUnique:true}]) await assertion(harness(options), 'CHECK_RESTORED_INDEXES');
});

test('restored trace digest is preserved before its unchanged equality assertion fails', async () => {
  const h = harness({traceDrift:true}); await assertion(h, 'CHECK_RESTORED_TRACE');
  const before = h.progress.find(row => row.stage === 'CHECK_BACKUP_TRACE').fixture.traceProjection;
  assert.notEqual(h.progress.at(-1).fixture.traceProjection.sha256, before.sha256); assert.equal(h.indexQueries.length, 0);
});

test('restored full-row digest locates drift without leaking the changed cell', async () => {
  const h = harness({fullDrift:true}); await assertion(h, 'CHECK_RESTORED_FULL');
  const before = h.progress.find(row => row.stage === 'CHECK_BACKUP_FULL').fixture;
  assert.notEqual(h.progress.at(-1).fixture.header.sha256, before.header.sha256);
  assert.equal(JSON.stringify(h.progress).includes('CHANGED_PUBLIC_TIME'), false); assert.equal(h.indexQueries.length, 0);
});

test('mutation failure retains its observed trace digest and does not call restore', async () => {
  const h = harness({mutationFailed:true}); await assertion(h, 'CHECK_MUTATED_TRACE');
  assert.equal(h.progress.at(-1).fixture.traceProjection.count, 3); assert.equal(h.restoreCalls(), 0);
});

test('restored metadata, exact actor grant and database-clock time assertions are preserved', async () => {
  for (const [options, stage] of [[{metadataMissing:true}, 'CHECK_RESTORE_METADATA'], [{actorDrift:true}, 'CHECK_ACTOR_AFTER'], [{timeWrong:true}, 'CHECK_ACTOR_TIME']]) {
    const h = harness(options);
    let captured; await assert.rejects(h.run(), error => { captured = error; return error.code === 'ERR_ASSERTION'; });
    assert.equal(h.progress.at(-1).stage, stage);
    assert.equal(sanitizeA147Assertion(captured, pins).operator, 'strictEqual');
  }
});

test('assertion sanitizer uses exact pinned paths and fixed fields, never sensitive getters', () => {
  let forbidden = 0;
  const error = {code:'ERR_ASSERTION', operator:'deepStrictEqual', stack:`SENSITIVE_MESSAGE\n    at foreign (/wrong${leafPath}:1:2)\n    at restore (file://${leafPath}:224:7)`};
  for (const name of ['message', 'actual', 'expected']) Object.defineProperty(error, name, {get() { forbidden++; throw new Error('FORBIDDEN'); }});
  assert.deepEqual(sanitizeA147Assertion(error, pins), {operator:'deepStrictEqual', location:{file:'scripts/a147-native-case.mjs', line:224, column:7, sourceSha256:sha(source)}});
  assert.deepEqual(sanitizeA147Assertion({...error, stack:`Failure\n    at foreign (/wrong${leafPath}:1:2)`}, pins), {operator:'deepStrictEqual', location:null});
  assert.deepEqual(sanitizeA147Assertion({...error, code:'OTHER'}, pins), {operator:null, location:null});
  assert.deepEqual(sanitizeA147Assertion({...error, operator:'SENSITIVE_OPERATOR'}, []), {operator:null, location:null});
  assert.equal(forbidden, 0); assert.equal(JSON.stringify(sanitizeA147Assertion(error, pins)).includes('SENSITIVE'), false);
});

test('progress validator returns a fresh whitelist-only bounded row and refuses added data', () => {
  const row = {kind:'A147_BUSINESS_STAGE', task:'A147', runId, sequence:1, stage:'CREATE_DATABASE', fixture:{}};
  const copy = validateA147Progress(row, runId); assert.notEqual(copy, row); assert.notEqual(copy.fixture, row.fixture);
  for (const invalid of [{...row, token:'SENSITIVE'}, {...row, sequence:2}, {...row, runId:'a14710190057'}, {...row, fixture:{password:'SENSITIVE'}}]) assert.throws(() => validateA147Progress(invalid, runId), {code:'A147_PUBLIC_DIAGNOSTIC_INVALID'});
  const fixture = {traceProjection:{count:3, sha256:'0'.repeat(64)}};
  for (const value of [{count:65, sha256:'0'.repeat(64)}, {count:3, sha256:'NOT_A_HASH'}, {...fixture.traceProjection, rows:['SECRET']}]) assert.throws(() => validateA147Progress({...row, sequence:5, stage:'CHECK_TRACE_BEFORE', fixture:{traceProjection:value}}, runId), {code:'A147_PUBLIC_DIAGNOSTIC_INVALID'});
});

test('failed or pending progress persistence prevents the destructive fixture mutation', {timeout:2500}, async () => {
  for (const options of [{rejectStage:'DELETE_OWNED_FIXTURE'}, {pendingStage:'DELETE_OWNED_FIXTURE'}]) {
    const h = harness(options); await assert.rejects(h.run(), error => error.code === 'A147_PROGRESS_RECEIPT_FAILED' && error.message === 'A147_PROGRESS_RECEIPT_FAILED');
    assert.equal(h.mutations(), 0); assert.equal(h.restoreCalls(), 0);
  }
});

test('absent optional progress callback keeps existing leaf invocation compatible', async () => {
  const h = harness({noProgress:true}); assert.equal((await h.run()).ok, true); assert.equal(h.progress.length, 0);
});
