#!/usr/bin/env node
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { createIsolatedAdminSessionFixture, createIsolatedRoleSessionFixture } from './helpers/regression-auth.mjs';
import { createOwnedAccountSetFixture } from './helpers/regression-owned-account-set-fixture.mjs';

// Run only through run-regression-tier: it supplies the controlled SQL capability,
// run-owned identity ledger, request fences and parent environment invariants.
const root = path.resolve(import.meta.dirname, '..');
const apiBase = 'http://127.0.0.1:8080', frontend = 'http://127.0.0.1:5173/';
const token = randomBytes(8).toString('hex'), run = `A215-${token}`;
const artifactDir = path.join(root, 'verification/a215', token);
const privateDirectory = path.join(tmpdir(), `jdy-a215-${token}`);
const resultPath = path.join(root, 'verification/a215-stock-count-baseline-regression.json');
const durableResultPath = path.join(artifactDir, 'result.json');
const businessTables = ['inv_stock_txn', 'inv_stock_opening', 'inv_stock_balance', 'stock_count_gain_line', 'stock_count_loss_line', 'stock_count_gain', 'stock_count_loss', 'stock_count_line', 'stock_count', 'other_stock_out_line', 'other_stock_out', 'md_product', 'document_number_sequence', 'sys_operation_log'];
const snapshotTables = [...businessTables];
const inventoryTables = ['inv_stock_txn', 'inv_stock_opening', 'inv_stock_balance', 'document_number_sequence'];
const fixtures = [], actors = [], cookies = new Map(), actorProfiles = new Map(), requests = new Set(), browserRequests = new Map();
let browser, context, page, protectedBefore, publicLogBaseline, recoveryIndex = 0, phase = 'prepare';
let unknown = false, recoveryFailed = false, clientsClosed = false, privateFailure = null;
const receipts = [];
const result = { ok: false, run, token, startedAt: new Date().toISOString(), assertions: [], artifacts: [], screenshots: [], cleanup: [],
  coverageDependencies: ['Backend targeted integration owns the complete concurrency, history, ABSENT/UNKNOWN, reservation and atomic rollback matrix; this script proves real UI, HTTP/source identity and exact posted traces.'],
  limits: ['Only one run-owned schema is writable. Four controlled SQL products use its own default warehouse; inventory facts come only from opening, formal other-stock-out and source gain/loss APIs.',
    'Any uncontrolled unknown write, unconfirmed lifecycle, changed complete row or failed client/fence closure retains the schema; no stock correction, unlock, business retry or broad deletion is used.'],
  recovery: { privateDirectory } };
const hash = value => createHash('sha256').update(value).digest('hex');
const canonical = value => Array.isArray(value) ? `[${value.map(canonical).join(',')}]` : value && typeof value === 'object'
  ? `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}` : JSON.stringify(value);
const literal = value => value == null ? 'NULL' : `'${String(value).replaceAll("'", "''")}'`;
const uuid = value => assert.match(value, /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i);
function identifier(value) { assert.match(value, /^[a-z][a-z0-9_]{0,62}$/); return `"${value}"`; }
function check(value, message) { assert(value, message); result.assertions.push(message); }
function rememberFailure(error) { privateFailure ||= { phase, name: error?.name, message: String(error?.message), stderr: String(error?.stderr || '') }; }
function sql(statement) {
  assert(Buffer.byteLength(statement, 'utf8') < 120 * 1024, 'A215 controlled SQL exceeds UTF8 limit');
  try { return execFileSync('docker', ['exec', '-i', 'jdy-erp-postgres', 'psql', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-U', 'jdy', '-d', 'jdy_erp', '-c', statement],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 32 * 1024 * 1024 }).trim(); }
  catch (error) { rememberFailure(error); throw new Error('A215 controlled SQL failed; see private recovery'); }
}
const jsonSql = statement => JSON.parse(sql(statement));
function inventoryScope(database, schema) {
  const bytes = createHash('md5').update(`inventory:${database}:${schema}`).digest();
  bytes[6] = (bytes[6] & 15) | 48; bytes[8] = (bytes[8] & 63) | 128;
  const h = bytes.toString('hex'); return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
async function persist(stage) {
  try {
    await mkdir(privateDirectory, { recursive: true, mode: 0o700 });
    const file = path.join(privateDirectory, `${String(recoveryIndex++).padStart(4, '0')}-${stage}.json`);
    const state = { run, stage, capturedAt: new Date().toISOString(), unknown, recoveryFailed, clientsClosed, privateFailure, receipts, protectedBefore, publicLogBaseline,
      actorProfiles: [...actorProfiles.values()],
      actors: actors.map(actor => ({ userId: actor.userId, username: actor.username, generation: actor.requestFenceGeneration })),
      fixtures: fixtures.map(({ controller, creator, admin, deniedActor, ...fixture }) => ({ ...fixture, controller: controller?.evidence(),
        creatorId: creator?.userId, adminId: admin?.userId, deniedActorId: deniedActor?.userId })) };
    const bytes = JSON.stringify(state, null, 2) + '\n'; await writeFile(file, bytes, { flag: 'wx', mode: 0o600 });
    result.recovery.lastStage = { path: file, sha256: hash(bytes) };
  } catch (error) { recoveryFailed = true; throw error; }
}
function tableRowsSql(schema, table) { return `SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY id),'[]'::jsonb) FROM ${identifier(schema)}.${identifier(table)} r`; }
function snapshotSql(fixture) {
  return `SELECT jsonb_build_object(${snapshotTables.map(table => `${literal(table)},(${tableRowsSql(fixture.account.schemaName, table)})`).join(',')})`;
}
const snapshot = fixture => jsonSql(snapshotSql(fixture));
const serverClock = () => jsonSql('SELECT to_jsonb(clock_timestamp()::text)');
function actorProfile(actor) {
  if (!actorProfiles.has(actor.userId)) {
    const profile = jsonSql(`SELECT jsonb_build_object('userId',id::text,'username',username,'displayName',display_name) FROM public.sys_user
      WHERE id=${literal(actor.userId)}::uuid AND username=${literal(actor.username)}`);
    assert.equal(profile?.userId, actor.userId); assert.equal(profile.username, actor.username);
    assert.equal(typeof profile.displayName, 'string'); assert(profile.displayName.length > 0); actorProfiles.set(actor.userId, profile);
  }
  return actorProfiles.get(actor.userId);
}
function registry(fixture) { return jsonSql(`SELECT to_jsonb(a) FROM public.sys_account_set a WHERE id=${literal(fixture.account.id)}::uuid`); }
function protectedSnapshot() {
  const schemas = jsonSql("SELECT COALESCE(jsonb_agg(DISTINCT schema_name ORDER BY schema_name),'[]'::jsonb) FROM public.sys_account_set WHERE schema_name<>''")
    .filter(schema => !fixtures.some(fixture => fixture.account?.schemaName === schema));
  for (const schema of schemas) identifier(schema);
  return jsonSql(`SELECT jsonb_build_object('inventory',(SELECT jsonb_object_agg(scope,digest) FROM (VALUES ${schemas.flatMap(schema => inventoryTables.map(table =>
    `(${literal(`${schema}.${table}`)},(SELECT encode(public.digest(COALESCE(jsonb_agg(to_jsonb(r) ORDER BY to_jsonb(r)::text),'[]'::jsonb)::text,'sha256'),'hex') FROM ${identifier(schema)}.${identifier(table)} r))`)).join(',')}) s(scope,digest)),
    'roles',(SELECT encode(public.digest(COALESCE(jsonb_agg(to_jsonb(r) ORDER BY id),'[]'::jsonb)::text,'sha256'),'hex') FROM public.sys_role r),
    'permissions',(SELECT encode(public.digest(COALESCE(jsonb_agg(to_jsonb(r) ORDER BY id),'[]'::jsonb)::text,'sha256'),'hex') FROM public.sys_permission r),
    'catalog',(SELECT encode(public.digest(COALESCE(jsonb_agg(to_jsonb(r) ORDER BY permission_code),'[]'::jsonb)::text,'sha256'),'hex') FROM public.sys_permission_catalog r))`);
}
async function assertProtected(stage) {
  assert.deepEqual(protectedSnapshot(), protectedBefore, 'A215 changed original inventory/numbering/role state');
  (result.protectedChecks ||= []).push({ stage, equal: true }); await persist(`protected-${stage}`);
}
function metadataSql(fixture) {
  const schema = fixture.account.schemaName, target = businessTables.map(table => `${literal(`${schema}.${table}`)}::regclass`).join(',');
  return `SELECT jsonb_build_object('schemaOid',(SELECT oid::text FROM pg_namespace WHERE nspname=${literal(schema)}),
    'tables',(SELECT jsonb_agg(jsonb_build_object('name',c.relname,'oid',c.oid::text,'unsafe',c.relkind<>'r' OR c.relrowsecurity OR c.relforcerowsecurity
      OR EXISTS(SELECT 1 FROM pg_trigger t WHERE t.tgrelid=c.oid AND NOT t.tgisinternal) OR EXISTS(SELECT 1 FROM pg_rewrite w WHERE w.ev_class=c.oid)
      OR EXISTS(SELECT 1 FROM pg_inherits i WHERE i.inhrelid=c.oid OR i.inhparent=c.oid)) ORDER BY c.relname) FROM pg_class c WHERE c.oid IN(${target})),
    'foreignKeys',(SELECT COALESCE(jsonb_agg(jsonb_build_object('oid',f.oid::text,'schema',n.nspname,'table',c.relname,'column',a.attname,
      'target',d.relname,'targetColumn',b.attname,'width',cardinality(f.conkey),'targetWidth',cardinality(f.confkey),'definition',pg_get_constraintdef(f.oid)) ORDER BY f.oid),'[]'::jsonb)
      FROM pg_constraint f JOIN pg_class c ON c.oid=f.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_class d ON d.oid=f.confrelid
      LEFT JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum=f.conkey[1] LEFT JOIN pg_attribute b ON b.attrelid=d.oid AND b.attnum=f.confkey[1]
      WHERE f.contype='f' AND f.confrelid IN(${target})))`;
}
function validateMetadata(fixture, metadata) {
  assert.equal(metadata.schemaOid, fixture.controller.evidence().schemaOid);
  assert.equal(metadata.tables.length, businessTables.length); for (const table of metadata.tables) assert.equal(table.unsafe, false);
  for (const fk of metadata.foreignKeys) {
    assert.equal(fk.schema, fixture.account.schemaName); assert.equal(fk.width, 1); assert.equal(fk.targetWidth, 1); assert.equal(fk.targetColumn, 'id');
    identifier(fk.table); identifier(fk.column);
  }
}
function track(promise) { requests.add(promise); promise.finally(() => requests.delete(promise)).catch(() => {}); return promise; }
async function api(actor, pathname, { method = 'GET', body, status = 200 } = {}) {
  const write = !['GET', 'HEAD', 'OPTIONS'].includes(method);
  const intent = { transport: 'api', actorId: actor.userId, method, pathname, body, sentAt: new Date().toISOString() };
  if (write) { receipts.push({ ...intent, state: 'INTENT' }); await persist('api-intent'); }
  return track((async () => {
    let response, text, data;
    try {
      assert(cookies.get(actor), 'A215 requires an explicit owned session');
      response = await fetch(`${apiBase}${pathname}`, { method, headers: { Cookie: cookies.get(actor), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(30000), redirect: 'error' });
      text = await response.text(); data = text ? JSON.parse(text) : {};
    } catch (error) { if (write) unknown = true; throw error; }
    if (write && response.status >= 500) unknown = true;
    const receipt = { ...intent, state: 'RECEIPT', status: response.status, data };
    if (write) { receipts.push(receipt); await persist('api-receipt'); }
    assert.equal(response.status, status, `A215 ${method} ${pathname} status`); return receipt;
  })());
}
function trackBrowser(browserContext, actor) {
  const origins = new Set([new URL(frontend).origin, new URL(apiBase).origin]);
  browserContext.on('request', request => {
    const url = new URL(request.url()); if (!origins.has(url.origin) || !url.pathname.startsWith('/api/')) return;
    browserRequests.set(request, { actorId: actor.userId, method: request.method(), pathname: url.pathname,
      write: !['GET', 'HEAD', 'OPTIONS'].includes(request.method()), terminal: false, body: null });
  });
  browserContext.on('response', response => {
    const item = browserRequests.get(response.request()); if (!item) return;
    item.status = response.status();
    item.body = track((async () => {
      try {
        const bytes = await response.body(); if (item.write && item.status >= 500) unknown = true;
        if (item.write) { const data = JSON.parse(bytes.toString('utf8')); receipts.push({ transport: 'browser', state: 'RECEIPT',
          actorId: item.actorId, method: item.method, pathname: item.pathname, status: item.status, data }); }
      } catch (error) { if (item.write) unknown = true; throw error; }
    })()); item.body.catch(() => {});
  });
  browserContext.on('requestfinished', request => { const item = browserRequests.get(request); if (item) item.terminal = true; });
  browserContext.on('requestfailed', request => { const item = browserRequests.get(request); if (item) { item.terminal = true; item.failed = true; if (item.write) unknown = true; } });
}
async function drainClients() {
  const deadline = Date.now() + 30000;
  while (requests.size || [...browserRequests.values()].some(item => !item.terminal)) {
    if (Date.now() >= deadline) { unknown = true; throw new Error('A215 request/body drain deadline'); }
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  for (const item of browserRequests.values()) if (item.write) {
    assert(!item.failed && item.body, 'A215 browser write lacks complete response'); await item.body;
  }
}
async function browserAction(actor, targetPage, method, pathname, action, status = 200) {
  receipts.push({ transport: 'browser', state: 'INTENT', actorId: actor.userId, method, pathname }); await persist('browser-intent');
  const pending = targetPage.waitForResponse(response => response.request().method() === method && new URL(response.url()).pathname === pathname, { timeout: 20000 });
  pending.catch(() => {});
  await action(); const response = await pending; assert.equal(await response.finished(), null);
  const data = await response.json(); await drainClients(); assert.equal(response.status(), status);
  const receipt = { actorId: actor.userId, method, pathname, body: response.request().postDataJSON(), status: response.status(), data };
  await persist('browser-receipt'); return receipt;
}
async function capture(targetPage, name) {
  const file = path.join(artifactDir, `${name}.png`), dom = path.join(artifactDir, `${name}-dom.txt`);
  await targetPage.screenshot({ path: file, fullPage: true }); await writeFile(dom, await targetPage.getByTestId('content-area').ariaSnapshot(), { flag: 'wx', mode: 0o600 });
  const bytes = await readFile(file); result.screenshots.push(path.relative(root, file));
  result.artifacts.push({ name, path: path.relative(root, file), sha256: hash(bytes), dom: path.relative(root, dom), domSha256: hash(await readFile(dom)),
    width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), capturedAt: new Date().toISOString(), token });
}
async function openPage(targetPage, module, entry, pageId) {
  await targetPage.getByTestId(`module-${module}`).hover(); await targetPage.getByTestId(`entry-${entry}`).click();
  await targetPage.getByTestId(pageId).waitFor({ state: 'visible' }); await drainClients();
}
async function activation(actor, fixture) {
  const value = (await api(actor, '/api/inventory/opening-stock')).data.activation;
  assert.equal(value.accountSetId, fixture.account.id); assert.equal(value.accountSetCode, fixture.account.code); return value;
}
function assertOpen(value) { assert.equal(value.state, 'OPEN'); assert.equal(value.lockedAt, null); assert.equal(value.lockReason, null); }
function assertLogs(fixture, before, after, additions) {
  const byId = new Map(after.map(row => [row.id, row]));
  for (const row of before) assert.deepEqual(byId.get(row.id), row, 'A215 previously confirmed log changed');
  const added = after.filter(row => !before.some(old => old.id === row.id)); assert.equal(added.length, additions.length, 'A215 unexpected log count');
  const remaining = [...added];
  for (const expected of additions) {
    const matches = remaining.filter(row => row.action_code === expected.action && row.target_id === expected.targetId);
    assert.equal(matches.length, 1, 'A215 exact audit provenance missing'); const row = matches[0]; uuid(row.id);
    assert.equal(row.success, true); assert.equal(row.account_set_id, fixture.account.id); assert.equal(row.account_set_code, fixture.account.code);
    assert.equal(row.target_type, expected.targetType); assert.equal(row.target_no, expected.targetNo);
    if (expected.actor) { assert.equal(row.actor_type, 'USER'); assert.equal(row.operated_by, expected.actor.userId); assert.equal(row.actor_username, expected.actor.username); }
    else { assert.equal(row.actor_type, 'SYSTEM'); assert.equal(row.operated_by, null); assert.equal(row.actor_username, null); }
    remaining.splice(remaining.indexOf(row), 1);
  }
}
function noOtherChanges(fixture, next, allowed) {
  for (const table of snapshotTables) if (!allowed.includes(table)) assert.deepEqual(next[table], fixture.expected[table], `A215 unrelated ${table} changed`);
}
function sameFixed(before, after, fields) {
  const fixed = row => Object.fromEntries(Object.entries(row).filter(([key]) => !fields.includes(key)));
  assert.deepEqual(fixed(after), fixed(before), 'A215 immutable row drift');
}
async function confirm(fixture, next, stage) { fixture.expected = next; await persist(`${fixture.label}-${stage}`); }
async function createFixture(label) {
  const fixture = { label, actors: [], expected: null, cleanup: {}, startedAt: new Date().toISOString() };
  fixtures.push(fixture); await persist(`${label}-plan`);
  fixture.creator = createIsolatedAdminSessionFixture(apiBase, { label: `a215_${label}_create`, autoManageRequestFence: true, allowForcedRedisRelease: true });
  actors.push(fixture.creator); fixture.actors.push(fixture.creator.userId);
  fixture.controller = createOwnedAccountSetFixture({ rootDir: root, apiBase, runId: run, label: `a215_${label}`, sql, owner: fixture.creator });
  await persist(`${label}-creation-intent`);
  try { fixture.account = await fixture.controller.create(); } catch (error) { unknown = true; throw error; }
  fixture.database = jsonSql('SELECT to_jsonb(current_database()::text)');
  fixture.scopeId = inventoryScope(fixture.database, fixture.account.schemaName);
  assert.notEqual(fixture.scopeId, fixture.account.id, 'A215 must distinguish inventory scope from platform account UUID');
  fixture.admin = createIsolatedAdminSessionFixture(apiBase, { label: `a215_${label}_admin`, accountSetCodes: [fixture.account.code],
    defaultAccountSetCode: fixture.account.code, autoManageRequestFence: true, allowForcedRedisRelease: true });
  actors.push(fixture.admin); fixture.actors.push(fixture.admin.userId); await fixture.controller.registerActor(fixture.admin);
  cookies.set(fixture.admin, await fixture.admin.login());
  {
    fixture.deniedActor = createIsolatedRoleSessionFixture(apiBase, { label: 'a215_denied', roleCode: 'FINANCE', expectedRole: '财务员',
      accountSetCodes: [fixture.account.code], defaultAccountSetCode: fixture.account.code, autoManageRequestFence: true, allowForcedRedisRelease: true });
    actors.push(fixture.deniedActor); fixture.actors.push(fixture.deniedActor.userId); await fixture.controller.registerActor(fixture.deniedActor);
    cookies.set(fixture.deniedActor, await fixture.deniedActor.login());
  }
  fixture.metadata = jsonSql(metadataSql(fixture)); validateMetadata(fixture, fixture.metadata);
  fixture.expected = snapshot(fixture); assert(Object.values(fixture.expected).every(rows => rows.length === 0), 'A215 fresh schema has unexpected facts');
  await persist(`${label}-created`); return fixture;
}
async function initialize(fixture, clearBusinessData) {
  assertOpen(await activation(fixture.admin, fixture));
  const intent = fixture.controller.beginAccountLifecycle('initialize', fixture.admin);
  const receipt = await api(fixture.admin, '/api/system/account-sets/current/initialize', { method: 'POST', body: { clearBusinessData, expectedAccountSetId: fixture.account.id } });
  fixture.controller.recordAccountLifecycle(intent, receipt);
  const next = snapshot(fixture); noOtherChanges(fixture, next, ['sys_operation_log']);
  assertLogs(fixture, fixture.expected.sys_operation_log, next.sys_operation_log, [{ action: 'INITIALIZE_ACCOUNT_SET', targetId: fixture.account.id,
    targetType: 'sys_account_set', targetNo: fixture.account.code, actor: fixture.admin }]);
  await confirm(fixture, next, 'initialized'); assertOpen(await activation(fixture.admin, fixture));
}

// Exact cleanup is retained from A214. Numbering rows are part of the same
// complete-row CAS deletion here; the account controller must see true emptiness.

function deleteOwnedBusiness(fixture) {
  assert(clientsClosed && fixture.cleanup.drained && fixture.cleanup.loggedOut && !unknown && !recoveryFailed);
  assert.deepEqual(snapshot(fixture), fixture.expected, 'A215 final complete rows differ from confirmed receipts');
  const schema = identifier(fixture.account.schemaName), catalog = jsonSql(metadataSql(fixture)); validateMetadata(fixture, catalog);
  assert.deepEqual(catalog, fixture.metadata, 'A215 deletion catalog changed');
  const idList = rows => rows.length ? rows.map(row => { uuid(row.id); return `${literal(row.id)}::uuid`; }).join(',') : 'NULL::uuid';
  const checks = businessTables.map(table => `IF (${tableRowsSql(fixture.account.schemaName, table)}) IS DISTINCT FROM ${literal(JSON.stringify(fixture.expected[table]))}::jsonb
    THEN RAISE EXCEPTION 'A215 full row CAS changed: ${table}'; END IF;`).join('\n');
  const deletions = businessTables.map(table => {
    const ids = idList(fixture.expected[table]);
    return `FOR dependency IN SELECT c.*,n.nspname AS source_schema,r.relname AS source_table,a.attname AS source_column,b.attname AS target_column
        FROM pg_constraint c JOIN pg_class r ON r.oid=c.conrelid JOIN pg_namespace n ON n.oid=r.relnamespace
        LEFT JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=c.conkey[1] LEFT JOIN pg_attribute b ON b.attrelid=c.confrelid AND b.attnum=c.confkey[1]
        WHERE c.contype='f' AND c.confrelid=${literal(`${fixture.account.schemaName}.${table}`)}::regclass LOOP
        IF cardinality(dependency.conkey)<>1 OR cardinality(dependency.confkey)<>1 OR dependency.target_column<>'id' OR dependency.source_schema<>${literal(fixture.account.schemaName)}
          THEN RAISE EXCEPTION 'A215 unknown deletion dependency'; END IF;
        EXECUTE format('SELECT count(*) FROM %I.%I WHERE %I IN (${ids.replaceAll("'", "''")})',dependency.source_schema,dependency.source_table,dependency.source_column) INTO reference_count;
        IF reference_count<>0 THEN RAISE EXCEPTION 'A215 live reference forbids deletion'; END IF;
      END LOOP;
      DELETE FROM ${schema}.${identifier(table)} WHERE id IN(${ids}); GET DIAGNOSTICS deleted_count=ROW_COUNT;
      IF deleted_count<>${fixture.expected[table].length} OR EXISTS(SELECT 1 FROM ${schema}.${identifier(table)}) THEN RAISE EXCEPTION 'A215 exact delete count mismatch'; END IF;`;
  }).join('\n');
  try {
    sql(`BEGIN; SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='30s';
      ${fixture.metadata.tables.map(table => `LOCK TABLE ${schema}.${identifier(table.name)} IN ACCESS EXCLUSIVE MODE;`).join('\n')}
      DO $a215$ DECLARE dependency record; reference_count bigint; deleted_count bigint; BEGIN
        IF (${metadataSql(fixture)}) IS DISTINCT FROM ${literal(JSON.stringify(fixture.metadata))}::jsonb THEN RAISE EXCEPTION 'A215 deletion identity/catalog drift'; END IF;
        ${checks} ${deletions}
      END $a215$; COMMIT;`);
  } catch (error) { unknown = true; throw error; }
  const after = snapshot(fixture); for (const table of businessTables) assert.deepEqual(after[table], []);
  fixture.cleanup.businessRemoved = true;
  fixture.cleanup.exactRows = Object.fromEntries(businessTables.map(table => [table, { ids: fixture.expected[table].map(row => row.id), sha256: hash(canonical(fixture.expected[table])) }]));
}
async function releaseOwnedDocumentLocks(fixture) {
  assert(clientsClosed && !browser && !unknown && !recoveryFailed, 'A215 lock release requires closed browser and known writes');
  await drainClients();
  const readLocks = () => jsonSql(`SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY document_type,bill_no),'[]'::jsonb)
    FROM ${identifier(fixture.account.schemaName)}.doc_edit_lock r`);
  const before = snapshot(fixture), beforeRegistry = registry(fixture), locks = readLocks();
  receipts.push({ transport: 'observation', state: 'OBSERVED', kind: 'document-locks-before-release',
    accountSetId: fixture.account.id, rows: locks, registry: beforeRegistry, businessSha256: hash(canonical(before)) });
  await persist(`${fixture.label}-observed-document-locks`);
  assert.deepEqual(before, fixture.expected, 'A215 business facts changed before owned lock release');
  const planned = locks.map(lock => {
    assert.deepEqual(Object.keys(lock).sort(), ['document_type', 'bill_no', 'holder_user_id', 'holder_username', 'holder_display_name', 'acquired_at', 'expires_at'].sort());
    const actor = actors.find(value => value.userId === lock.holder_user_id && fixture.actors.includes(value.userId));
    assert(actor && cookies.has(actor), 'A215 lock holder is not an active owned actor');
    const profile = actorProfile(actor); assert.equal(lock.holder_username, actor.username); assert.equal(lock.holder_display_name, profile.displayName);
    const config = Object.values(types).find(value => value.documentType === lock.document_type);
    assert(config && fixture.expected[config.table].filter(row => row.bill_no === lock.bill_no).length === 1, 'A215 lock target is not a confirmed owned document');
    const pathname = `/api/document-locks/${encodeURIComponent(lock.document_type)}/${encodeURIComponent(lock.bill_no)}`;
    const acquisition = receipts.filter(receipt => receipt.transport === 'browser' && receipt.state === 'RECEIPT'
      && receipt.actorId === actor.userId && receipt.method === 'POST' && receipt.pathname === `${pathname}/acquire`).at(-1);
    assert(acquisition, 'A215 lock lacks a browser acquisition receipt'); assert.equal(acquisition.status, 200);
    assert.equal(acquisition.data.mode, 'editable'); assert.equal(acquisition.data.locked, false); assert.equal(acquisition.data.readOnly, false); assert.equal(acquisition.data.overridden, false);
    assert.equal(acquisition.data.holderUsername, lock.holder_username); assert.equal(acquisition.data.holderName, lock.holder_display_name);
    const acquiredAt = Date.parse(lock.acquired_at), expiresAt = Date.parse(lock.expires_at);
    assert(Number.isFinite(acquiredAt) && Number.isFinite(expiresAt) && expiresAt > acquiredAt);
    // The API timestamp has millisecond precision; preserve the complete SQL row separately.
    assert.equal(Date.parse(acquisition.data.expiresAt), expiresAt);
    return { lock, actor, pathname, acquisition };
  });
  let remaining = locks;
  for (const { lock, actor, pathname, acquisition } of planned) {
    const sessionReceipt = await api(actor, '/api/system/session');
    assert.equal(sessionReceipt.data.authenticated, true); assert.equal(sessionReceipt.data.user.username, actor.username);
    assert.equal(sessionReceipt.data.tenant.id, fixture.account.id); assert.equal(sessionReceipt.data.tenant.code, fixture.account.code);
    assert.deepEqual(readLocks(), remaining, 'A215 lock rows changed before release');
    const now = Date.parse(serverClock()); assert(Number.isFinite(now));
    assert(remaining.every(row => Date.parse(row.expires_at) > now), 'A215 release must not implicitly clean expired locks');
    receipts.push({ transport: 'observation', state: 'OBSERVED', kind: 'document-lock-release-plan',
      accountSetId: fixture.account.id, rows: remaining, target: lock, acquisition, sessionReceipt });
    await persist(`${fixture.label}-before-owned-lock-release`);
    try {
      const receipt = await api(actor, pathname, { method: 'DELETE' }); await drainClients();
      const after = readLocks(), afterBusiness = snapshot(fixture), afterRegistry = registry(fixture);
      receipts.push({ transport: 'observation', state: 'OBSERVED', kind: 'document-locks-after-release',
        accountSetId: fixture.account.id, receipt, rows: after, registry: afterRegistry, businessSha256: hash(canonical(afterBusiness)) });
      await persist(`${fixture.label}-after-owned-lock-release`);
      assert.deepEqual(receipt.data, { ok: true, released: true });
      const expected = remaining.filter(row => row.document_type !== lock.document_type || row.bill_no !== lock.bill_no);
      assert.deepEqual(after, expected, 'A215 release changed an unplanned lock row');
      assert.deepEqual(afterBusiness, before, 'A215 lock release changed business facts'); assert.deepEqual(afterRegistry, beforeRegistry);
      remaining = after;
    } catch (error) { unknown = true; throw error; }
  }
  assert.deepEqual(readLocks(), []); assert.deepEqual(snapshot(fixture), before); assert.deepEqual(registry(fixture), beforeRegistry);
  fixture.cleanup.documentLocksReleased = true; fixture.cleanup.releasedDocumentLockCount = planned.length;
  await persist(`${fixture.label}-owned-locks-released`);
}
async function cleanupFixture(fixture) {
  const errors = []; const attempt = async (name, work) => { try { await work(); } catch (error) { rememberFailure(error); errors.push(name); } };
  if (!fixture.controller) return;
  if (fixture.account && fixture.expected) await attempt('release-owned-document-locks', () => releaseOwnedDocumentLocks(fixture));
  await attempt('logout', async () => {
    for (const actor of actors.filter(actor => fixture.actors.includes(actor.userId))) if (cookies.has(actor)) await actor.logout(cookies.get(actor));
    fixture.cleanup.loggedOut = true;
  });
  await attempt('drain', async () => { await fixture.controller.drain({ clientsClosed }); fixture.cleanup.drained = true; });
  if (fixture.account && fixture.expected && fixture.cleanup.documentLocksReleased && fixture.cleanup.loggedOut && fixture.cleanup.drained && !unknown && !recoveryFailed) {
    await attempt('exact-business-delete', async () => { await persist(`${fixture.label}-before-delete`); deleteOwnedBusiness(fixture); await persist(`${fixture.label}-business-deleted`); });
  }
  if (fixture.cleanup.documentLocksReleased && fixture.cleanup.businessRemoved && !unknown && !recoveryFailed) {
    await attempt('identities', async () => { await fixture.controller.cleanupIdentities(); fixture.cleanup.identitiesClosed = true; });
    await attempt('owned-schema', async () => { await fixture.controller.cleanup({ businessRestored: fixture.cleanup.businessRemoved === true && !unknown && !recoveryFailed }); fixture.cleanup.schemaRemoved = true; });
  } else {
    fixture.cleanup.deferred = ['identities', 'owned-schema'];
    fixture.cleanup.deferReason = 'Owned lock release and business removal require confirmation with known writes and durable evidence';
    errors.push('identities-deferred', 'owned-schema-deferred');
  }
  fixture.cleanup.errors = errors; fixture.cleanup.ok = errors.length === 0; result.cleanup.push({ label: fixture.label, ...fixture.cleanup, controller: fixture.controller.evidence() });
  await persist(`${fixture.label}-closed`); if (errors.length) throw new Error(`A215 ${fixture.label} cleanup incomplete`);
}

const types = {
  count: { table: 'stock_count', route: '/api/stock-counts', documentType: 'stockCount', prefix: 'PD', description: '盘点单', form: 'stock-count-form', test: 'stock-count' },
  gain: { table: 'stock_count_gain', route: '/api/stock-count-gains', documentType: 'stockCountGain', prefix: 'PY', description: '盘盈单', form: 'stock-count-gain-form', test: 'stock-count-gain', stockType: 'STOCK_COUNT_GAIN' },
  loss: { table: 'stock_count_loss', route: '/api/stock-count-losses', documentType: 'stockCountLoss', prefix: 'PK', description: '盘亏单', form: 'stock-count-loss-form', test: 'stock-count-loss', stockType: 'STOCK_COUNT_LOSS' },
  out: { table: 'other_stock_out', route: '/api/other-stock-outs', documentType: 'otherStockOut', prefix: 'QTCK', description: '其他出库单', stockType: 'OTHER_STOCK_OUT' }
};
const billDate = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Shanghai' });
const sourcePaths = [
  'scripts/a215-stock-count-baseline-regression.mjs', 'scripts/helpers/regression-auth.mjs', 'scripts/helpers/regression-owned-account-set-fixture.mjs',
  'backend/src/main/java/com/jdy/erp/shared/api/DocumentLockController.java',
  'backend/src/main/java/com/jdy/erp/shared/application/DocumentLockService.java',
  'backend/src/main/java/com/jdy/erp/inventory/application/StockCountAppService.java',
  'backend/src/main/java/com/jdy/erp/inventory/application/StockCountBaselineService.java',
  'backend/src/main/java/com/jdy/erp/inventory/application/StockCountGainAppService.java',
  'backend/src/main/java/com/jdy/erp/inventory/application/StockCountLossAppService.java',
  'backend/src/main/java/com/jdy/erp/inventory/api/StockCountController.java',
  'backend/src/main/java/com/jdy/erp/inventory/api/StockCountGainController.java',
  'backend/src/main/java/com/jdy/erp/inventory/api/StockCountLossController.java',
  'backend/src/main/resources/db/migration/V129__stock_count_baseline_registry.sql',
  'frontend/src/modules/inventory/stock-count/StockCountForm.vue', 'frontend/src/modules/inventory/stock-count/useStockCountDocument.ts',
  'frontend/src/modules/documents/useDocumentModule.ts', 'frontend/src/services/documentApi.ts', 'frontend/src/app/documentModel.ts',
  'frontend/src/components/DocumentForm.vue', 'frontend/src/components/EntryTable.vue'
];
async function sourcePins() { return Promise.all(sourcePaths.map(async file => ({ path: file, sha256: hash(await readFile(path.join(root, file))) }))); }
function unchangedRows(before, after, except) {
  assert.deepEqual(after.filter(row => !except(row)), before.filter(row => !except(row)), 'A215 unrelated complete rows changed');
}
function headerOf(state, type, id) { const row = state[types[type].table].find(row => row.id === id); assert(row, `A215 missing ${type} header`); return row; }
function linesOf(state, type, id) { return state[`${types[type].table}_line`].filter(row => row.bill_id === id).sort((a, b) => a.line_no - b.line_no); }
function mutation(detail) {
  uuid(detail.document.id); uuid(detail.document.expectedAccountSetId); assert.match(detail.document.version, /^\d+$/);
  return { documentId: detail.document.id, version: detail.document.version, expectedAccountSetId: detail.document.expectedAccountSetId };
}
async function detail(fixture, type, billNo) {
  const response = (await api(fixture.admin, `${types[type].route}/${encodeURIComponent(billNo)}`)).data;
  if (type !== 'out') { mutation(response); assert.equal(response.document.expectedAccountSetId, fixture.account.id); }
  return response;
}
function draftBody(fixture, source) {
  return { ...mutation(source), billNo: source.document.billNo, billDate: source.document.billDate,
    department: source.document.department, ownerName: source.document.ownerName, remark: source.document.remark,
    lines: source.lines.map(line => ({ lineId: line.lineId, productId: line.productId, productCode: line.productCode,
      warehouseCode: line.warehouseCode, sourceLineNo: line.sourceLineNo, qty: line.qty, unitPrice: line.unitPrice, lineRemark: line.lineRemark })) };
}
function assertFailureAppend({ before, after, receipt, actor, account, startedAt, finishedAt }) {
  assert.equal(receipt.actorId, actor.userId); assert([400, 403, 409].includes(receipt.status));
  assert.equal(receipt.method, 'POST');
  const endpointPattern = [
    [/^\/api\/stock-counts\/draft$/, '/api/stock-counts/draft'],
    [/^\/api\/stock-counts\/[A-Za-z0-9-]+\/audit$/, '/api/stock-counts/{billNo}/audit'],
    [/^\/api\/stock-counts\/[A-Za-z0-9-]+\/reverse$/, '/api/stock-counts/{billNo}/reverse'],
    [/^\/api\/stock-counts\/[A-Za-z0-9-]+\/recount-preview$/, '/api/stock-counts/{billNo}/recount-preview'],
    [/^\/api\/stock-counts\/[A-Za-z0-9-]+\/recount$/, '/api/stock-counts/{billNo}/recount'],
    [/^\/api\/stock-count-gains\/draft$/, '/api/stock-count-gains/draft'],
    [/^\/api\/stock-count-gains\/[A-Za-z0-9-]+\/audit$/, '/api/stock-count-gains/{billNo}/audit'],
    [/^\/api\/stock-count-gains\/[A-Za-z0-9-]+\/reverse$/, '/api/stock-count-gains/{billNo}/reverse'],
    [/^\/api\/stock-count-losses\/draft$/, '/api/stock-count-losses/draft'],
    [/^\/api\/stock-count-losses\/[A-Za-z0-9-]+\/audit$/, '/api/stock-count-losses/{billNo}/audit'],
    [/^\/api\/stock-count-losses\/[A-Za-z0-9-]+\/reverse$/, '/api/stock-count-losses/{billNo}/reverse']
  ].find(([pattern]) => pattern.test(receipt.pathname))?.[1];
  assert(endpointPattern, 'A215 failure receipt has no declared controller endpoint pattern');
  assert.equal(receipt.data.status, receipt.status); assert.equal(receipt.data.message, receipt.data.reason);
  assert.equal(typeof receipt.data.reason, 'string'); assert(receipt.data.reason.trim());
  const old = new Map(before.map(row => [row.id, row])); assert.equal(old.size, before.length);
  const added = after.filter(row => !old.has(row.id)); assert.equal(added.length, 1); assert.equal(after.length, before.length + 1);
  for (const row of before) assert.deepEqual(after.find(item => item.id === row.id), row);
  const row = added[0]; uuid(row.id);
  const fields = { module_code: 'SECURITY', action_code: receipt.status === 403 ? 'WRITE_DENIED' : 'WRITE_FAILED',
    target_type: 'http_endpoint', target_id: null, target_no: `${receipt.method} ${endpointPattern}`, before_state: null, after_state: null,
    success: false, failure_reason: receipt.data.reason.trim().slice(0, 1000), operated_by: actor.userId, actor_type: 'USER',
    actor_username: actor.username, actor_display_name: actor.displayName, account_set_id: account.id, account_set_code: account.code, account_set_name: account.name };
  assert.deepEqual(Object.keys(row).sort(), [...Object.keys(fields), 'id', 'operated_at'].sort());
  for (const [key, value] of Object.entries(fields)) assert.deepEqual(row[key], value);
  const at = Date.parse(row.operated_at); assert(Number.isFinite(at) && at >= Date.parse(startedAt) && at <= Date.parse(finishedAt)); return row;
}
async function assertNoMutation(fixture, operation, message) {
  const before = snapshot(fixture), beforeRegistry = registry(fixture); assert.deepEqual(before, fixture.expected);
  for (const actor of actors.filter(actor => fixture.actors.includes(actor.userId))) actorProfile(actor);
  const startedAt = serverClock(), receiptIndex = receipts.length;
  await operation(); await drainClients(); const next = snapshot(fixture), finishedAt = serverClock();
  const writes = receipts.slice(receiptIndex).filter(receipt => receipt.state === 'RECEIPT' && !receipt.pathname.startsWith('/api/document-locks/'));
  if (writes.some(receipt => receipt.status >= 400)) {
    receipts.push({ transport: 'observation', state: 'OBSERVED', kind: 'failure-audit', accountSetId: fixture.account.id,
      startedAt, finishedAt, requestReceipts: writes, rows: next.sys_operation_log });
    await persist(`${fixture.label}-observed-failure-audit`);
  }
  assert(writes.length <= 1, 'A215 invariant probe issued an unplanned second write');
  noOtherChanges(fixture, next, ['sys_operation_log']); assert.deepEqual(registry(fixture), beforeRegistry);
  const rejected = writes[0]?.status >= 400 ? writes[0] : null;
  if (rejected) {
    const log = assertFailureAppend({ before: before.sys_operation_log, after: next.sys_operation_log, receipt: rejected,
      actor: actorProfiles.get(rejected.actorId), account: fixture.account, startedAt, finishedAt });
    (result.rejectedWriteAudits ||= []).push({ id: log.id, actorId: rejected.actorId, pathname: rejected.pathname, status: rejected.status, sha256: hash(canonical(log)) });
    await confirm(fixture, next, 'confirmed-rejection');
  } else assert.deepEqual(next.sys_operation_log, before.sys_operation_log);
  check(true, message);
}
async function seedProductsAndOpening(fixture) {
  const schema = identifier(fixture.account.schemaName);
  fixture.warehouse = jsonSql(`SELECT to_jsonb(w) FROM ${schema}.md_warehouse w WHERE code='CK-001' AND enabled AND audit_status='AUDITED'`); uuid(fixture.warehouse.id);
  fixture.products = Object.fromEntries(['main', 'stale', 'gain', 'loss'].map(key => [key, { id: randomUUID(), code: `${run}-${key}`, name: `${run} ${key}` }]));
  await persist('products-intent'); let created;
  try {
    created = jsonSql(`BEGIN; SET LOCAL lock_timeout='5s'; LOCK TABLE ${schema}.md_product IN SHARE ROW EXCLUSIVE MODE;
      DO $owned$ BEGIN IF (SELECT oid::text FROM pg_namespace WHERE nspname=${literal(fixture.account.schemaName)}) IS DISTINCT FROM ${literal(fixture.metadata.schemaOid)}
      OR EXISTS(SELECT 1 FROM ${schema}.md_product) THEN RAISE EXCEPTION 'A215 product collision or namespace drift'; END IF; END $owned$;
      WITH inserted AS (INSERT INTO ${schema}.md_product(id,code,name,spec,unit,unit_id,category,product_category_id,default_warehouse_id,default_warehouse_code,is_purchase,is_inventory,is_produce,audit_status)
      SELECT v.id::uuid,v.code,v.name,'A215',u.code,u.id,c.name,c.id,${literal(fixture.warehouse.id)}::uuid,'CK-001',TRUE,TRUE,FALSE,'AUDITED'
      FROM (VALUES ${Object.values(fixture.products).map(product => `(${literal(product.id)},${literal(product.code)},${literal(product.name)})`).join(',')}) v(id,code,name)
      CROSS JOIN ${schema}.md_unit u CROSS JOIN ${schema}.md_product_category c WHERE u.code='PCS' AND c.code='RAW' RETURNING *)
      SELECT jsonb_agg(to_jsonb(inserted) ORDER BY id) FROM inserted; COMMIT;`);
  } catch (error) { unknown = true; throw error; }
  assert.equal(created.length, 4);
  for (const product of Object.values(fixture.products)) { const row = created.find(row => row.id === product.id); assert.equal(row.code, product.code); assert.equal(row.audit_status, 'AUDITED'); assert.equal(row.version, 0); }
  let next = snapshot(fixture); noOtherChanges(fixture, next, ['md_product']); assert.deepEqual(next.md_product, created); await confirm(fixture, next, 'products-created');
  const body = { expectedAccountSetId: fixture.account.id, lines: Object.values(fixture.products).map(product => ({ productCode: product.code, warehouseCode: 'CK-001', qty: 100, unitCost: 1, remark: run })) };
  const receipt = await api(fixture.admin, '/api/inventory/opening-stock', { method: 'PUT', body }); assert.equal(receipt.data.ok, true); assert.equal(receipt.data.rows.length, 4);
  next = snapshot(fixture); noOtherChanges(fixture, next, ['inv_stock_opening', 'inv_stock_balance', 'inv_stock_txn']);
  for (const table of ['inv_stock_opening', 'inv_stock_balance', 'inv_stock_txn']) assert.equal(next[table].length, 4);
  for (const product of Object.values(fixture.products)) {
    const opening = next.inv_stock_opening.find(row => row.product_id === product.id), balance = next.inv_stock_balance.find(row => row.product_id === product.id), txn = next.inv_stock_txn.find(row => row.product_id === product.id);
    for (const row of [opening, balance, txn]) { uuid(row.id); assert.equal(row.account_set_id, fixture.scopeId); assert.equal(row.warehouse_id, fixture.warehouse.id); }
    assert.equal(opening.qty, 100); assert.equal(opening.remark, run); assert.equal(opening.updated_by, fixture.admin.userId); assert(receipt.data.rows.some(row => row.id === opening.id));
    assert.equal(balance.qty_on_hand, 100); assert.equal(balance.qty_available, 100); assert.equal(balance.qty_reserved, 0); assert.equal(balance.version, 1);
    assert.equal(txn.source_bill_type, 'OPENING_STOCK'); assert.equal(txn.txn_type, 'OPENING_STOCK'); assert.equal(txn.source_bill_id, opening.id); assert.equal(txn.source_bill_line_id, opening.id);
    assert.equal(txn.qty_delta, 100); assert.equal(txn.qty_on_hand_after, 100); assert.equal(txn.posting_action, 'AUDIT'); assert.equal(txn.trace_quality, 'CONTROLLED');
  }
  await confirm(fixture, next, 'opening-four-products-100'); check(true, '仅自有账套四个物料以真实期初API建立各100库存及四条受控期初流水');
}
function assertNumbering(fixture, next, type, billNo, created) {
  const config = types[type], beforeRows = fixture.expected.document_number_sequence, afterRows = next.document_number_sequence;
  if (!created) { assert.deepEqual(afterRows, beforeRows); return; }
  unchangedRows(beforeRows, afterRows, row => row.document_type === config.documentType);
  const prior = beforeRows.find(row => row.document_type === config.documentType), row = afterRows.find(row => row.document_type === config.documentType); assert(row); uuid(row.id);
  assert.equal(afterRows.length, beforeRows.length + (prior ? 0 : 1));
  assert.equal(afterRows.filter(row => row.document_type === config.documentType).length, 1);
  const bytes = createHash('md5').update(`numbering:${fixture.database}:${fixture.account.schemaName}`).digest(); bytes[6] = (bytes[6] & 15) | 48; bytes[8] = (bytes[8] & 63) | 128;
  const h = bytes.toString('hex'), scope = `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  assert.equal(row.account_set_id, scope); assert.equal(row.prefix, config.prefix); assert.equal(row.description, config.description); assert.equal(row.width, 6); assert.equal(row.enabled, true);
  assert.equal(row.last_number, (prior?.last_number || 0) + 1); assert.equal(row.version, (prior?.version || 0) + 1);
  assert.equal(billNo, `${row.prefix}${String(row.last_number).padStart(6, '0')}`);
  if (prior) sameFixed(prior, row, ['last_number', 'version', 'updated_at']);
}
async function confirmDraft(fixture, type, receipt, body, expectedSystems = null) {
  const config = types[type], id = receipt.data.id; uuid(id); const next = snapshot(fixture), before = fixture.expected;
  const old = before[config.table].find(row => row.id === id), header = headerOf(next, type, id), rows = linesOf(next, type, id);
  noOtherChanges(fixture, next, [config.table, `${config.table}_line`, 'document_number_sequence']);
  unchangedRows(before[config.table], next[config.table], row => row.id === id); unchangedRows(before[`${config.table}_line`], next[`${config.table}_line`], row => row.bill_id === id);
  assert.equal(header.status, 'DRAFT'); assert.equal(header.bill_no, receipt.data.billNo); assert.equal(header.bill_date, body.billDate);
  assert.equal(header.remark || '', body.remark || ''); assert.equal(header.version, old ? old.version + 1 : 0); assert.equal(rows.length, body.lines.length);
  if (old) sameFixed(old, header, ['bill_date', 'department', 'owner_name', 'remark', 'total_amount', 'version', 'updated_at']);
  assertNumbering(fixture, next, type, header.bill_no, !old);
  rows.forEach((row, index) => {
    const input = body.lines[index], product = Object.values(fixture.products).find(item => item.code === input.productCode); assert(product); uuid(row.id);
    assert.equal(row.product_id, product.id); assert.equal(row.warehouse_id, fixture.warehouse.id); assert.equal(row.unit_price, Number(input.unitPrice)); assert.equal(row.line_remark || '', input.lineRemark || '');
    if (input.lineId) assert.equal(row.id, input.lineId);
    if (type === 'count') {
      assert.equal(row.counted_qty, Number(input.qty)); assert.equal(row.system_qty, expectedSystems[index]); assert.equal(row.diff_qty, Number(input.qty) - expectedSystems[index]);
      const baseline = header.baseline_registry[`${product.id}|${fixture.warehouse.id}`]; assert(baseline); assert.equal(baseline.lineId, row.id); assert.equal(Number(baseline.systemQty), row.system_qty);
      assert.equal(baseline.accountSetId, fixture.account.id); assert.equal(baseline.inventoryScopeId, fixture.scopeId); assert(Number.isFinite(Date.parse(baseline.capturedAt)));
      if (old) assert.deepEqual(header.baseline_registry, old.baseline_registry);
      else { const balance = next.inv_stock_balance.find(item => item.product_id === product.id && item.warehouse_id === fixture.warehouse.id); assert.equal(baseline.balanceId, balance.id); assert.equal(Number(baseline.balanceVersion), balance.version); }
    } else {
      assert.equal(row.qty, Number(input.qty)); assert.equal(row.amount, Number(input.qty) * Number(input.unitPrice));
      if (old?.source_bill_id) { const prior = before[`${config.table}_line`].find(item => item.id === row.id); sameFixed(prior, row, ['unit_price', 'amount', 'line_remark']); assert.equal(row.source_bill_id, old.source_bill_id); assert.equal(row.source_line_no, input.sourceLineNo); }
    }
  });
  await confirm(fixture, next, `${type}-draft-${header.bill_no}`); return { id, billNo: header.bill_no, type };
}
async function countDraftApi(fixture, specs) {
  const body = { billNo: '', expectedAccountSetId: fixture.account.id, billDate, department: 'A215', ownerName: 'A215', remark: run,
    lines: specs.map(([key, qty]) => ({ productCode: fixture.products[key].code, warehouseCode: 'CK-001', qty, unitPrice: 1, lineRemark: run })) };
  const receipt = await api(fixture.admin, types.count.route + '/draft', { method: 'POST', body, status: 201 });
  return confirmDraft(fixture, 'count', receipt, body, specs.map(([key]) => fixture.expected.inv_stock_balance.find(row => row.product_id === fixture.products[key].id).qty_on_hand));
}
async function manualActivation(fixture) {
  const intent = fixture.controller.beginAccountLifecycle('manual', fixture.admin);
  const receipt = await api(fixture.admin, '/api/system/account-sets/current/inventory-activation', { method: 'POST', body: { expectedAccountSetId: fixture.account.id } });
  fixture.controller.recordAccountLifecycle(intent, receipt); const next = snapshot(fixture); noOtherChanges(fixture, next, ['sys_operation_log']);
  assertLogs(fixture, fixture.expected.sys_operation_log, next.sys_operation_log, [{ action: 'ACTIVATE_INVENTORY', targetId: fixture.account.id, targetType: 'sys_account_set', targetNo: fixture.account.code, actor: fixture.admin }]);
  await confirm(fixture, next, 'manual-activation');
}
async function confirmPosting(fixture, doc, action, receipt) {
  const config = types[doc.type], before = fixture.expected, next = snapshot(fixture), old = headerOf(before, doc.type, doc.id), header = headerOf(next, doc.type, doc.id);
  noOtherChanges(fixture, next, [config.table, 'inv_stock_balance', 'inv_stock_txn', 'sys_operation_log']);
  unchangedRows(before[config.table], next[config.table], row => row.id === doc.id); sameFixed(old, header, ['status', 'version', 'updated_at', 'reversed_at']);
  assert.equal(header.status, action === 'AUDIT' ? 'AUDITED' : 'DRAFT'); assert.equal(header.version, old.version + 1); assert.equal(receipt.data.id, doc.id);
  const lines = linesOf(before, doc.type, doc.id), sign = (doc.type === 'gain' ? 1 : -1) * (action === 'AUDIT' ? 1 : -1);
  const additions = next.inv_stock_txn.filter(row => !before.inv_stock_txn.some(old => old.id === row.id)); assert.equal(additions.length, lines.length);
  for (const oldTxn of before.inv_stock_txn) assert.deepEqual(next.inv_stock_txn.find(row => row.id === oldTxn.id), oldTxn);
  unchangedRows(before.inv_stock_balance, next.inv_stock_balance, row => lines.some(line => line.product_id === row.product_id && line.warehouse_id === row.warehouse_id));
  for (const line of lines) {
    const previous = before.inv_stock_balance.find(row => row.product_id === line.product_id && row.warehouse_id === line.warehouse_id), balance = next.inv_stock_balance.find(row => row.id === previous.id);
    sameFixed(previous, balance, ['qty_on_hand', 'qty_available', 'version', 'updated_at']); assert.equal(balance.qty_on_hand, previous.qty_on_hand + sign * line.qty);
    assert.equal(balance.qty_available, previous.qty_available + sign * line.qty); assert.equal(balance.qty_reserved, 0); assert.equal(balance.version, previous.version + 1);
    const txn = additions.find(row => row.source_bill_line_id === line.id); uuid(txn?.id); assert.equal(txn.account_set_id, fixture.scopeId); assert.equal(txn.product_id, line.product_id); assert.equal(txn.warehouse_id, line.warehouse_id);
    assert.equal(txn.source_bill_id, doc.id); assert.equal(txn.source_bill_no, doc.billNo); assert.equal(txn.source_bill_type, config.stockType); assert.equal(txn.source_bill_date, header.bill_date);
    assert.equal(txn.txn_type, config.stockType + (action === 'REVERSE' ? '_REVERSE' : '')); assert.equal(txn.posting_action, action); assert.equal(txn.trace_quality, 'EXACT');
    assert.equal(txn.qty_delta, sign * line.qty); assert.equal(txn.qty_on_hand_after, balance.qty_on_hand);
    if (action === 'REVERSE') { const original = before.inv_stock_txn.find(row => row.source_bill_line_id === line.id && row.posting_action === 'AUDIT'); assert.equal(txn.reversal_of_txn_id, original.id); }
    else assert.equal(txn.reversal_of_txn_id, null);
    (result.postedTraces ||= []).push({ id: txn.id, sourceBillId: doc.id, sourceLineId: line.id, action, delta: txn.qty_delta, balance: txn.qty_on_hand_after, reversalOf: txn.reversal_of_txn_id });
  }
  assertLogs(fixture, before.sys_operation_log, next.sys_operation_log, [{ action, targetId: doc.id, targetType: config.table, targetNo: doc.billNo, actor: fixture.admin }]);
  await confirm(fixture, next, `${doc.type}-${action.toLowerCase()}`);
}
async function post(fixture, doc, action = 'AUDIT', ui = false) {
  const config = types[doc.type], body = doc.type === 'out' ? undefined : mutation(await detail(fixture, doc.type, doc.billNo));
  const route = `${config.route}/${doc.billNo}/${action.toLowerCase()}`;
  const receipt = ui ? await browserAction(fixture.admin, page, 'POST', route, () => page.getByTestId('audit-sales-order').click())
    : await api(fixture.admin, route, { method: 'POST', body });
  await confirmPosting(fixture, doc, action, receipt);
}
async function stockOut(fixture, key, qty) {
  const body = { billNo: '', billDate, department: 'A215', ownerName: 'A215', remark: run,
    lines: [{ productCode: fixture.products[key].code, warehouseCode: 'CK-001', qty, unitPrice: 1, lineRemark: run }] };
  const receipt = await api(fixture.admin, types.out.route + '/draft', { method: 'POST', body, status: 201 });
  const doc = await confirmDraft(fixture, 'out', receipt, body); await post(fixture, doc); return doc;
}
async function countAudit(fixture, doc, ui = false) {
  const source = await detail(fixture, 'count', doc.billNo), route = `${types.count.route}/${doc.billNo}/audit`;
  const receipt = ui ? await browserAction(fixture.admin, page, 'POST', route, () => page.getByTestId('audit-sales-order').click())
    : await api(fixture.admin, route, { method: 'POST', body: mutation(source) });
  const before = fixture.expected, next = snapshot(fixture); noOtherChanges(fixture, next, ['stock_count', 'stock_count_gain', 'stock_count_gain_line', 'stock_count_loss', 'stock_count_loss_line', 'sys_operation_log']);
  unchangedRows(before.stock_count, next.stock_count, row => row.id === doc.id); const old = headerOf(before, 'count', doc.id), header = headerOf(next, 'count', doc.id);
  sameFixed(old, header, ['status', 'version', 'updated_at']); assert.equal(header.status, 'AUDITED'); assert.equal(header.version, old.version + 1);
  const sourceLines = linesOf(before, 'count', doc.id), children = {};
  for (const type of ['gain', 'loss']) {
    const config = types[type], relevant = sourceLines.filter(line => type === 'gain' ? line.diff_qty > 0 : line.diff_qty < 0);
    const added = next[config.table].filter(row => !before[config.table].some(old => old.id === row.id)); assert.equal(added.length, relevant.length ? 1 : 0);
    unchangedRows(before[config.table], next[config.table], row => row.source_bill_id === doc.id);
    unchangedRows(before[`${config.table}_line`], next[`${config.table}_line`], row => row.source_bill_id === doc.id);
    if (!relevant.length) continue;
    const child = added[0]; uuid(child.id); assert.equal(child.source_bill_id, doc.id); assert.equal(child.status, 'DRAFT'); assert.equal(child.bill_no, `${type === 'gain' ? 'PY' : 'PK'}-${doc.billNo}`);
    const rows = linesOf(next, type, child.id); assert.equal(rows.length, relevant.length);
    rows.forEach((line, index) => { const original = relevant[index]; uuid(line.id); assert.equal(line.source_bill_id, doc.id); assert.equal(line.source_line_no, original.line_no);
      assert.equal(line.product_id, original.product_id); assert.equal(line.warehouse_id, original.warehouse_id); assert.equal(line.qty, Math.abs(original.diff_qty)); assert.equal(line.unit_price, original.unit_price); });
    children[type] = { id: child.id, billNo: child.bill_no, type };
  }
  assertLogs(fixture, before.sys_operation_log, next.sys_operation_log, [{ action: 'AUDIT', targetId: doc.id, targetType: 'stock_count', targetNo: doc.billNo, actor: fixture.admin }]);
  await confirm(fixture, next, 'count-audit-without-stock'); check(true, `${doc.billNo}审核只生成正确来源盈亏草稿，所有余额及流水整集不变`); return children;
}
async function waitClean(type) {
  await page.waitForFunction(id => document.querySelector(`[data-testid="tab-${id}"]`)?.classList.contains('dirty') === false, types[type].form); await drainClients();
}
async function numericCell(testId, expected) {
  await page.waitForFunction(({ id, value }) => Number(document.querySelector(`[data-testid="${id}"]`)?.textContent?.replaceAll(',', '').trim()) === value, { id: testId, value: expected });
}
async function openDocument(type, billNo) {
  const config = types[type]; await page.getByTestId('module-库存管理').hover(); await page.getByTestId(`query-${config.form}`).click();
  await page.getByTestId(`tab-${config.form}-list`).waitFor(); await page.getByTestId('list-keyword').fill(billNo); await page.getByTestId('list-keyword').press('Enter');
  await page.getByTestId(`open-document-${billNo}`).click(); await page.waitForFunction(({ id, bill }) => document.querySelector(`[data-testid="${id}"]`)?.value === bill, { id: `${config.test}-bill-no`, bill: billNo }); await drainClients();
}
async function browserSetup(fixture) {
  browser = await chromium.launch({ headless: true }); context = await browser.newContext({ viewport: { width: 1920, height: 1080 } }); trackBrowser(context, fixture.admin);
  const cookie = cookies.get(fixture.admin), equal = cookie.indexOf('='); assert(equal > 0);
  await context.addCookies([{ name: cookie.slice(0, equal), value: cookie.slice(equal + 1), url: frontend }]);
  page = await context.newPage(); page.setDefaultTimeout(20000); page.setDefaultNavigationTimeout(20000); await page.goto(frontend, { waitUntil: 'domcontentloaded' });
}
async function primaryScenario(fixture) {
  await browserSetup(fixture); await openPage(page, '库存管理', 'stock-count-form', 'tab-stock-count-form'); await page.getByTestId('new-document').click();
  const newDocumentDialog = page.getByTestId('new-document-unsaved-dialog');
  await newDocumentDialog.waitFor({ state: 'visible' }); await page.getByTestId('new-document-unsaved-confirm').click(); await newDocumentDialog.waitFor({ state: 'hidden' });
  await page.waitForFunction(() => ['stock-count-bill-no', 'stock-count-line-product', 'stock-count-remark'].every(id => document.querySelector(`[data-testid="${id}"]`)?.value === ''));
  await page.getByTestId('stock-count-bill-date').fill(billDate); await page.getByTestId('stock-count-department').fill('A215');
  await page.getByTestId('stock-count-line-product').fill(fixture.products.main.code); await page.getByTestId('stock-count-line-warehouse').fill('CK-001');
  await numericCell('stock-count-line-executed-qty', 100); await page.getByTestId('stock-count-line-qty').fill('95'); await page.getByTestId('stock-count-line-price').fill('1'); await page.getByTestId('stock-count-remark').fill(run);
  let saved = await browserAction(fixture.admin, page, 'POST', '/api/stock-counts/draft', () => page.getByTestId('save-sales-order').click(), 201);
  const main = await confirmDraft(fixture, 'count', saved, saved.body, [100]); await waitClean('count'); fixture.main = main;
  assert.equal(saved.body.expectedAccountSetId, fixture.account.id); assert.equal(saved.body.documentId, undefined); assert.equal(saved.body.version, undefined);
  assert.equal(Object.hasOwn(saved.body, 'baseline_registry'), false);
  await manualActivation(fixture); fixture.mainOut = await stockOut(fixture, 'main', 10);
  await page.getByTestId('stock-count-remark').fill(`${run}备注保存保留基准`);
  saved = await browserAction(fixture.admin, page, 'POST', '/api/stock-counts/draft', () => page.getByTestId('save-sales-order').click(), 201);
  await confirmDraft(fixture, 'count', saved, saved.body, [100]); await waitClean('count');
  assert.equal(saved.body.documentId, main.id); assert.match(saved.body.version, /^\d+$/); uuid(saved.body.lines[0].lineId);
  await numericCell('stock-count-line-executed-qty', 100); await numericCell('stock-count-line-remaining-qty', -5);
  await assertNoMutation(fixture, () => browserAction(fixture.admin, page, 'POST', `/api/stock-counts/${main.billNo}/audit`, () => page.getByTestId('audit-sales-order').click(), 409), '主流程100/95保存后正式出10，备注保存仍100/-5且审核409，无子单或库存半写');
  await page.getByTestId('form-message').filter({ hasText: /重新盘点/ }).waitFor(); await capture(page, 'fixed-baseline-conflict');
  await page.getByTestId('stock-count-remark').fill(`${run}重盘前待保存`);
  const countBeforeDirtyRecount = receipts.length; await page.getByTestId('stock-count-recount-open').click();
  await page.getByTestId('form-message').filter({ hasText: /先保存/ }).waitFor(); assert.equal(await page.getByTestId('stock-count-recount-dialog').count(), 0);
  assert.equal(receipts.slice(countBeforeDirtyRecount).filter(row => row.pathname?.endsWith('/recount-preview')).length, 0); assert.equal(await page.getByTestId('stock-count-remark').inputValue(), `${run}重盘前待保存`);
  saved = await browserAction(fixture.admin, page, 'POST', '/api/stock-counts/draft', () => page.getByTestId('save-sales-order').click(), 201); await confirmDraft(fixture, 'count', saved, saved.body, [100]); await waitClean('count');
  await assertNoMutation(fixture, () => browserAction(fixture.admin, page, 'POST', `/api/stock-counts/${main.billNo}/recount-preview`, () => page.getByTestId('stock-count-recount-open').click()), '重盘前拒绝丢弃未保存备注；保存后预览只读且不增加版本');
  await numericCell('stock-count-recount-old-1', 100); await numericCell('stock-count-recount-current-1', 90);
  await page.getByTestId('stock-count-recount-next').click(); assert.equal(await page.getByTestId('stock-count-recount-qty-1').inputValue(), ''); await capture(page, 'recount-empty-new-quantity');
  await page.getByTestId('stock-count-recount-confirm').click(); await page.getByTestId('stock-count-recount-error').filter({ hasText: /重新输入/ }).waitFor();
  await page.getByTestId('stock-count-recount-qty-1').fill('85');
  const prior = fixture.expected, recount = await browserAction(fixture.admin, page, 'POST', `/api/stock-counts/${main.billNo}/recount`, () => page.getByTestId('stock-count-recount-confirm').click());
  assert.equal(recount.body.lines[0].countedQty, '85'); const next = snapshot(fixture); noOtherChanges(fixture, next, ['stock_count', 'stock_count_line', 'sys_operation_log']);
  const oldHead = headerOf(prior, 'count', main.id), head = headerOf(next, 'count', main.id); sameFixed(oldHead, head, ['baseline_registry', 'version', 'updated_at']); assert.equal(head.version, oldHead.version + 1); assert.equal(head.status, 'DRAFT');
  const oldLine = linesOf(prior, 'count', main.id)[0], line = linesOf(next, 'count', main.id)[0]; sameFixed(oldLine, line, ['system_qty', 'counted_qty', 'diff_qty']); assert.equal(line.system_qty, 90); assert.equal(line.counted_qty, 85); assert.equal(line.diff_qty, -5);
  const baseline = Object.values(head.baseline_registry)[0], balance = next.inv_stock_balance.find(row => row.product_id === fixture.products.main.id);
  assert.equal(baseline.lineId, oldLine.id); assert.equal(typeof baseline.systemQty, 'string'); assert.equal(Number(baseline.systemQty), 90); assert.equal(baseline.balanceId, balance.id); assert.equal(Number(baseline.balanceVersion), balance.version); assert.equal(baseline.accountSetId, fixture.account.id); assert.equal(baseline.inventoryScopeId, fixture.scopeId);
  assert.notEqual(baseline.capturedAt, Object.values(oldHead.baseline_registry)[0].capturedAt); assert(Number.isFinite(Date.parse(baseline.capturedAt)));
  assertLogs(fixture, prior.sys_operation_log, next.sys_operation_log, [{ action: 'RECOUNT', targetId: main.id, targetType: 'stock_count', targetNo: main.billNo, actor: fixture.admin }]); await confirm(fixture, next, 'recount-90-85');
  await waitClean('count'); await numericCell('stock-count-line-executed-qty', 90); await numericCell('stock-count-line-remaining-qty', -5);
  const children = await countAudit(fixture, main, true); fixture.mainLoss = children.loss; assert(children.loss && !children.gain);
  await openDocument('loss', children.loss.billNo);
  for (const key of ['product', 'warehouse', 'qty']) assert.equal(await page.getByTestId(`stock-count-loss-line-${key}`).isDisabled(), true);
  assert.equal(await page.getByTestId('stock-count-loss-line-price').isEditable(), true); assert.equal(await page.getByTestId('stock-count-loss-remark').isEditable(), true);
  await page.getByTestId('stock-count-loss-remark').fill(`${run}来源备注`); await page.getByTestId('stock-count-loss-line-price').fill('2');
  saved = await browserAction(fixture.admin, page, 'POST', '/api/stock-count-losses/draft', () => page.getByTestId('save-sales-order').click(), 201);
  await confirmDraft(fixture, 'loss', saved, saved.body); await waitClean('loss'); await post(fixture, children.loss, 'AUDIT', true);
  check(fixture.expected.inv_stock_balance.find(row => row.product_id === fixture.products.main.id).qty_on_hand === 85, '真实UI重盘90/85/-5，Count审核不动账，来源loss备注与成本保存不丢源，审核精确扣5到85');
}
async function sourceAndMixedScenario(fixture) {
  const stale = await countDraftApi(fixture, [['stale', 95]]), staleChildren = await countAudit(fixture, stale); fixture.staleLoss = staleChildren.loss;
  fixture.staleOut = await stockOut(fixture, 'stale', 2); await openDocument('loss', staleChildren.loss.billNo);
  await assertNoMutation(fixture, () => browserAction(fixture.admin, page, 'POST', `/api/stock-count-losses/${staleChildren.loss.billNo}/audit`, () => page.getByTestId('audit-sales-order').click(), 409), '来源调整生成后正式库存变化，盘亏审核409且余额、流水、来源全量保持');
  await page.getByTestId('form-message').filter({ hasText: /重新盘点/ }).waitFor(); await capture(page, 'source-adjustment-blocked');
  const source = await detail(fixture, 'loss', staleChildren.loss.billNo), body = draftBody(fixture, source);
  for (const [label, alter] of [
    ['数量', value => { value.lines[0].qty = Number(value.lines[0].qty) + 1; }],
    ['商品', value => { value.lines[0].productId = fixture.products.main.id; value.lines[0].productCode = fixture.products.main.code; }],
    ['源行', value => { value.lines[0].sourceLineNo = Number(value.lines[0].sourceLineNo) + 1; }],
    ['缺行', value => { value.lines = []; }]
  ]) {
    const forged = structuredClone(body); alter(forged);
    await assertNoMutation(fixture, () => api(fixture.admin, '/api/stock-count-losses/draft', { method: 'POST', body: forged, status: label === '缺行' ? 400 : 409 }), `来源盘亏${label}篡改受控拒绝且完整事实不变`);
  }
  const financeSession = (await api(fixture.deniedActor, '/api/system/session')).data;
  assert.equal(financeSession.user.roleCode, 'FINANCE'); assert(!financeSession.user.permissionCodes.includes('inventory.stock_count.audit'));
  for (const [route, request] of [[`/api/stock-counts/${stale.billNo}/recount-preview`, mutation(await detail(fixture, 'count', stale.billNo))], [`/api/stock-count-losses/${staleChildren.loss.billNo}/audit`, mutation(source)]]) {
    await assertNoMutation(fixture, () => api(fixture.deniedActor, route, { method: 'POST', body: request, status: 403 }), '财务角色不可执行库存重盘或来源调整审核，403仅追加精确失败审计');
  }
  const mixed = await countDraftApi(fixture, [['gain', 105], ['loss', 95]]), children = await countAudit(fixture, mixed); fixture.mixed = children;
  assert(children.gain && children.loss); await post(fixture, children.gain); await post(fixture, children.loss);
  check(fixture.expected.inv_stock_balance.find(row => row.product_id === fixture.products.gain.id).qty_on_hand === 105
    && fixture.expected.inv_stock_balance.find(row => row.product_id === fixture.products.loss.id).qty_on_hand === 95, '混合盈亏先审Gain A再审Loss B均成功，仅校验各自来源键');
  for (const doc of [fixture.main, stale, mixed]) {
    const current = await detail(fixture, 'count', doc.billNo); assert.equal(current.document.hasDownstream, true);
    for (const action of ['reverse', 'recount-preview']) await assertNoMutation(fixture, () => api(fixture.admin, `/api/stock-counts/${doc.billNo}/${action}`, { method: 'POST', body: mutation(current), status: 409 }), `${doc.billNo}已有子单时${action}受控拒绝且历史链不改写`);
  }
  for (const doc of [fixture.mainLoss, children.loss, children.gain]) await post(fixture, doc, 'REVERSE');
  for (const doc of [fixture.staleOut, fixture.mainOut]) await post(fixture, doc, 'REVERSE');
  for (const balance of fixture.expected.inv_stock_balance) { assert.equal(balance.qty_on_hand, 100); assert.equal(balance.qty_available, 100); assert.equal(balance.qty_reserved, 0); }
  check(true, '五笔已过账操作均按原header/line/流水ID精确反向，反向流水逐条关联原流水，四种物料回到100且不删除历史流水');
  const reversedSource = await detail(fixture, 'loss', fixture.mainLoss.billNo);
  await assertNoMutation(fixture, () => api(fixture.admin, `/api/stock-count-losses/${fixture.mainLoss.billNo}/audit`, { method: 'POST', body: mutation(reversedSource), status: 409 }), '反向后即使库存回到原数量，版本变化仍阻止旧来源重新正向审核');
}

let failure = null;
try {
  await mkdir(artifactDir, { recursive: true, mode: 0o700 }); result.sourcePins = await sourcePins();
  protectedBefore = protectedSnapshot(); publicLogBaseline = jsonSql(tableRowsSql('public', 'sys_operation_log')); await persist('planned');
  const fixture = await createFixture('main'); await initialize(fixture, false); await seedProductsAndOpening(fixture);
  phase = 'main'; await primaryScenario(fixture); phase = 'source-and-mixed'; await sourceAndMixedScenario(fixture);
  assert.equal(result.postedTraces.length, 10); assert.equal(fixture.expected.inv_stock_txn.length, 14);
  assert.equal(fixture.expected.stock_count.length, 3); assert.equal(fixture.expected.stock_count_gain.length, 1); assert.equal(fixture.expected.stock_count_loss.length, 3);
  assert.equal(fixture.expected.document_number_sequence.length, 2);
  result.businessFacts = { accountSetId: fixture.account.id, scopeId: fixture.scopeId, schema: fixture.account.schemaName,
    main: fixture.main, mainLoss: fixture.mainLoss, staleLoss: fixture.staleLoss, mixed: fixture.mixed,
    exactTableCounts: Object.fromEntries(snapshotTables.map(table => [table, fixture.expected[table].length])),
    numberingRows: fixture.expected.document_number_sequence.map(row => ({ id: row.id, type: row.document_type, lastNumber: row.last_number, sha256: hash(canonical(row)) })) };
  assert.equal(result.screenshots.length, 3); await assertProtected('business-complete'); result.businessComplete = true;
} catch (error) { rememberFailure(error); failure = error; }
finally {
  phase = 'cleanup';
  try { await drainClients(); if (browser) { await browser.close(); assert.equal(browser.isConnected(), false); browser = null; } await drainClients(); clientsClosed = true; }
  catch (error) { unknown = true; rememberFailure(error); failure ||= error; }
  try { await persist('before-cleanup'); } catch (error) { failure ||= error; }
  for (const fixture of [...fixtures].reverse()) { try { await cleanupFixture(fixture); } catch (error) { failure ||= error; } }
  for (const actor of actors.filter(actor => !fixtures.some(fixture => fixture.controller?.hasActor(actor)))) {
    try { assert.equal((await actor.cleanup({ allowForcedRedisRelease: true })).closed, true); } catch (error) { rememberFailure(error); failure ||= error; }
  }
  try { if (protectedBefore) await assertProtected('final'); if (publicLogBaseline) assert.deepEqual(jsonSql(tableRowsSql('public', 'sys_operation_log')), publicLogBaseline);
    assert.deepEqual(await sourcePins(), result.sourcePins); result.sourcePinsUnchanged = true; }
  catch (error) { rememberFailure(error); failure ||= error; }
  result.ok = !failure && result.businessComplete === true && result.cleanup.length === 1 && result.cleanup.every(item => item.ok);
  result.unknownWrite = unknown; result.recoveryFailed = recoveryFailed; result.clientsClosed = clientsClosed;
  result.endedAt = new Date().toISOString(); result.elapsedSeconds = (Date.parse(result.endedAt) - Date.parse(result.startedAt)) / 1000;
  if (failure) result.failure = { phase: privateFailure?.phase || phase, kind: failure.name || 'Error', message: 'A215 failed; see protected recovery evidence' };
  const resultBytes = JSON.stringify(result, null, 2) + '\n';
  await writeFile(durableResultPath, resultBytes, { flag: 'wx', mode: 0o600 }); await writeFile(resultPath, resultBytes, { mode: 0o600 });
}
console.log(JSON.stringify({ ok: result.ok, assertions: result.assertions.length, screenshots: result.screenshots, cleanup: result.cleanup.map(({ label, ok, errors }) => ({ label, ok, errors })), resultPath, durableResultPath }, null, 2));
if (!result.ok) process.exitCode = 1;
