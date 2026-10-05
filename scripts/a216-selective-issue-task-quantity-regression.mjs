#!/usr/bin/env node
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { createIsolatedAdminSessionFixture } from './helpers/regression-auth.mjs';
import { createOwnedAccountSetFixture } from './helpers/regression-owned-account-set-fixture.mjs';
import { clickNewDocument, saveDocument, auditDocument } from './helpers/document-actions.mjs';

// Run only through run-regression-tier: it supplies the controlled SQL capability,
// run-owned identity ledger, request fences and parent environment invariants.
const root = path.resolve(import.meta.dirname, '..');
const apiBase = 'http://127.0.0.1:8080', frontend = 'http://127.0.0.1:5173/';
const token = randomBytes(8).toString('hex'), run = `A216-${token}`;
const artifactDir = path.join(root, 'verification/a216', token);
const privateDirectory = path.join(tmpdir(), `jdy-a216-${token}`);
const resultPath = path.join(root, 'verification/a216-selective-issue-task-quantity-regression.json');
const durableResultPath = path.join(artifactDir, 'result.json');
const businessTables = ['inv_stock_txn', 'inv_stock_opening', 'inv_stock_balance', 'production_material_issue_line',
  'production_material_issue', 'purchase_requisition_line', 'purchase_requisition', 'production_task_material_snapshot',
  'production_task', 'production_plan_line', 'production_plan', 'prod_bom_line', 'prod_bom', 'md_product', 'document_number_sequence', 'sys_operation_log'];
const snapshotTables = [...businessTables];
const inventoryTables = businessTables.filter(table => table !== 'sys_operation_log');
const fixtures = [], actors = [], cookies = new Map(), actorProfiles = new Map(), requests = new Set(), browserRequests = new Map();
let browser, context, page, protectedBefore, publicLogBaseline, recoveryIndex = 0, phase = 'prepare';
let unknown = false, recoveryFailed = false, clientsClosed = false, privateFailure = null;
const receipts = [];
const result = { ok: false, run, token, startedAt: new Date().toISOString(), assertions: [], artifacts: [], screenshots: [], cleanup: [],
  coverageDependencies: ['Backend targeted integration owns the complete invalid-input, repeated-source, red-reversal, tenant and lock-wait matrices; this script proves real UI, unchanged rejected facts, exact A-only posting/reversal and saved quantity guards.'],
  limits: ['Only one run-owned schema is writable. Four run-owned SQL products use the owned default warehouse/workshop. A100/B0 inventory facts come only from the opening API and A4 issue/reverse APIs.',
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
  assert(Buffer.byteLength(statement, 'utf8') < 120 * 1024, 'A216 controlled SQL exceeds UTF8 limit');
  try { return execFileSync('docker', ['exec', '-i', 'jdy-erp-postgres', 'psql', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-U', 'jdy', '-d', 'jdy_erp', '-c', statement],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 32 * 1024 * 1024 }).trim(); }
  catch (error) { rememberFailure(error); throw new Error('A216 controlled SQL failed; see private recovery'); }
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
      fixtures: fixtures.map(({ controller, creator, admin, ...fixture }) => ({ ...fixture, controller: controller?.evidence(),
        creatorId: creator?.userId, adminId: admin?.userId })) };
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
    'admin',(SELECT encode(public.digest(COALESCE(jsonb_agg(to_jsonb(r) ORDER BY id),'[]'::jsonb)::text,'sha256'),'hex') FROM public.sys_user r WHERE username='admin'),
    'roles',(SELECT encode(public.digest(COALESCE(jsonb_agg(to_jsonb(r) ORDER BY id),'[]'::jsonb)::text,'sha256'),'hex') FROM public.sys_role r),
    'permissions',(SELECT encode(public.digest(COALESCE(jsonb_agg(to_jsonb(r) ORDER BY id),'[]'::jsonb)::text,'sha256'),'hex') FROM public.sys_permission r),
    'catalog',(SELECT encode(public.digest(COALESCE(jsonb_agg(to_jsonb(r) ORDER BY permission_code),'[]'::jsonb)::text,'sha256'),'hex') FROM public.sys_permission_catalog r))`);
}
async function assertProtected(stage) {
  const observed = protectedSnapshot(); receipts.push({ transport: 'observation', state: 'OBSERVED', kind: 'protected-state', stage, value: observed });
  await persist(`observed-protected-${stage}`);
  assert.deepEqual(observed, protectedBefore, 'A216 changed original inventory/numbering/role state');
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
      assert(cookies.get(actor), 'A216 requires an explicit owned session');
      response = await fetch(`${apiBase}${pathname}`, { method, headers: { Cookie: cookies.get(actor), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(30000), redirect: 'error' });
      text = await response.text(); data = text ? JSON.parse(text) : {};
    } catch (error) { if (write) unknown = true; throw error; }
    if (write && response.status >= 500) unknown = true;
    const receipt = { ...intent, state: 'RECEIPT', status: response.status, data };
    if (write) { receipts.push(receipt); await persist('api-receipt'); }
    assert.equal(response.status, status, `A216 ${method} ${pathname} status`); return receipt;
  })());
}
async function trackBrowser(browserContext, actor) {
  await browserContext.route('**/api/**', async route => {
    const request = route.request();
    if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method())) {
      receipts.push({ transport: 'browser', state: 'INTENT', actorId: actor.userId,
        method: request.method(), pathname: new URL(request.url()).pathname, body: request.postDataJSON() });
      try { await persist('browser-request-intent'); } catch (error) { await route.abort(); throw error; }
    }
    await route.continue();
  });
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
          actorId: item.actorId, method: item.method, pathname: item.pathname, status: item.status, data }); await persist('browser-response-receipt'); }
      } catch (error) { if (item.write) unknown = true; throw error; }
    })()); item.body.catch(() => {});
  });
  browserContext.on('requestfinished', request => { const item = browserRequests.get(request); if (item) item.terminal = true; });
  browserContext.on('requestfailed', request => { const item = browserRequests.get(request); if (item) { item.terminal = true; item.failed = true; if (item.write) unknown = true; } });
}
async function drainClients() {
  const deadline = Date.now() + 30000;
  while (requests.size || [...browserRequests.values()].some(item => !item.terminal)) {
    if (Date.now() >= deadline) { unknown = true; throw new Error('A216 request/body drain deadline'); }
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  for (const item of browserRequests.values()) if (item.write) {
    assert(!item.failed && item.body, 'A216 browser write lacks complete response'); await item.body;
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
async function activation(actor, fixture) {
  const value = (await api(actor, '/api/inventory/opening-stock')).data.activation;
  assert.equal(value.accountSetId, fixture.account.id); assert.equal(value.accountSetCode, fixture.account.code); return value;
}
function assertOpen(value) { assert.equal(value.state, 'OPEN'); assert.equal(value.lockedAt, null); assert.equal(value.lockReason, null); }
function assertLogs(fixture, before, after, additions) {
  const byId = new Map(after.map(row => [row.id, row]));
  for (const row of before) assert.deepEqual(byId.get(row.id), row, 'A216 previously confirmed log changed');
  const added = after.filter(row => !before.some(old => old.id === row.id)); assert.equal(added.length, additions.length, 'A216 unexpected log count');
  const remaining = [...added];
  for (const expected of additions) {
    const matches = remaining.filter(row => row.action_code === expected.action && row.target_id === expected.targetId);
    assert.equal(matches.length, 1, 'A216 exact audit provenance missing'); const row = matches[0]; uuid(row.id);
    assert.equal(row.success, true); assert.equal(row.account_set_id, fixture.account.id); assert.equal(row.account_set_code, fixture.account.code);
    assert.equal(row.target_type, expected.targetType); assert.equal(row.target_no, expected.targetNo);
    if (expected.actor) { assert.equal(row.actor_type, 'USER'); assert.equal(row.operated_by, expected.actor.userId); assert.equal(row.actor_username, expected.actor.username); }
    else { assert.equal(row.actor_type, 'SYSTEM'); assert.equal(row.operated_by, null); assert.equal(row.actor_username, null); }
    remaining.splice(remaining.indexOf(row), 1);
  }
}
function noOtherChanges(fixture, next, allowed) {
  for (const table of snapshotTables) if (!allowed.includes(table)) assert.deepEqual(next[table], fixture.expected[table], `A216 unrelated ${table} changed`);
}
function sameFixed(before, after, fields) {
  const fixed = row => Object.fromEntries(Object.entries(row).filter(([key]) => !fields.includes(key)));
  assert.deepEqual(fixed(after), fixed(before), 'A216 immutable row drift');
}
async function confirm(fixture, next, stage) { fixture.expected = next; await persist(`${fixture.label}-${stage}`); }
async function createFixture(label) {
  const fixture = { label, actors: [], expected: null, cleanup: {}, startedAt: new Date().toISOString() };
  fixtures.push(fixture); await persist(`${label}-plan`);
  fixture.creator = createIsolatedAdminSessionFixture(apiBase, { label: `a216_${label}_create`, autoManageRequestFence: true, allowForcedRedisRelease: true });
  actors.push(fixture.creator); fixture.actors.push(fixture.creator.userId);
  fixture.controller = createOwnedAccountSetFixture({ rootDir: root, apiBase, runId: run, label: `a216_${label}`, sql, owner: fixture.creator });
  await persist(`${label}-creation-intent`);
  try { fixture.account = await fixture.controller.create(); } catch (error) { unknown = true; throw error; }
  fixture.database = jsonSql('SELECT to_jsonb(current_database()::text)');
  fixture.scopeId = inventoryScope(fixture.database, fixture.account.schemaName);
  assert.notEqual(fixture.scopeId, fixture.account.id, 'A216 must distinguish inventory scope from platform account UUID');
  fixture.admin = createIsolatedAdminSessionFixture(apiBase, { label: `a216_${label}_admin`, accountSetCodes: [fixture.account.code],
    defaultAccountSetCode: fixture.account.code, autoManageRequestFence: true, allowForcedRedisRelease: true });
  actors.push(fixture.admin); fixture.actors.push(fixture.admin.userId); await fixture.controller.registerActor(fixture.admin);
  cookies.set(fixture.admin, await fixture.admin.login());
  fixture.metadata = jsonSql(metadataSql(fixture)); validateMetadata(fixture, fixture.metadata);
  fixture.expected = snapshot(fixture); assert(Object.values(fixture.expected).every(rows => rows.length === 0), 'A216 fresh schema has unexpected facts');
  await persist(`${label}-created`); return fixture;
}
async function initialize(fixture, clearBusinessData) {
  assertOpen(await activation(fixture.admin, fixture));
  const intent = fixture.controller.beginAccountLifecycle('initialize', fixture.admin);
  const receipt = await api(fixture.admin, '/api/system/account-sets/current/initialize', { method: 'POST', body: { clearBusinessData, expectedAccountSetId: fixture.account.id } });
  const next = await observe(fixture, 'initialized');
  fixture.controller.recordAccountLifecycle(intent, receipt);
  noOtherChanges(fixture, next, ['sys_operation_log']);
  assertLogs(fixture, fixture.expected.sys_operation_log, next.sys_operation_log, [{ action: 'INITIALIZE_ACCOUNT_SET', targetId: fixture.account.id,
    targetType: 'sys_account_set', targetNo: fixture.account.code, actor: fixture.admin }]);
  await confirm(fixture, next, 'initialized'); assertOpen(await activation(fixture.admin, fixture));
}

// Exact cleanup is retained from A214. Numbering rows are part of the same
// complete-row CAS deletion here; the account controller must see true emptiness.

function deleteOwnedBusiness(fixture) {
  assert(clientsClosed && fixture.cleanup.drained && fixture.cleanup.loggedOut && !unknown && !recoveryFailed);
  assert.deepEqual(snapshot(fixture), fixture.expected, 'A216 final complete rows differ from confirmed receipts');
  const schema = identifier(fixture.account.schemaName), catalog = jsonSql(metadataSql(fixture)); validateMetadata(fixture, catalog);
  assert.deepEqual(catalog, fixture.metadata, 'A216 deletion catalog changed');
  const idList = rows => rows.length ? rows.map(row => { uuid(row.id); return `${literal(row.id)}::uuid`; }).join(',') : 'NULL::uuid';
  const checks = businessTables.map(table => `IF (${tableRowsSql(fixture.account.schemaName, table)}) IS DISTINCT FROM ${literal(JSON.stringify(fixture.expected[table]))}::jsonb
    THEN RAISE EXCEPTION 'A216 full row CAS changed: ${table}'; END IF;`).join('\n');
  const deletions = businessTables.map(table => {
    const ids = idList(fixture.expected[table]);
    return `FOR dependency IN SELECT c.*,n.nspname AS source_schema,r.relname AS source_table,a.attname AS source_column,b.attname AS target_column
        FROM pg_constraint c JOIN pg_class r ON r.oid=c.conrelid JOIN pg_namespace n ON n.oid=r.relnamespace
        LEFT JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=c.conkey[1] LEFT JOIN pg_attribute b ON b.attrelid=c.confrelid AND b.attnum=c.confkey[1]
        WHERE c.contype='f' AND c.confrelid=${literal(`${fixture.account.schemaName}.${table}`)}::regclass LOOP
        IF cardinality(dependency.conkey)<>1 OR cardinality(dependency.confkey)<>1 OR dependency.target_column<>'id' OR dependency.source_schema<>${literal(fixture.account.schemaName)}
          THEN RAISE EXCEPTION 'A216 unknown deletion dependency'; END IF;
        EXECUTE format('SELECT count(*) FROM %I.%I WHERE %I IN (${ids.replaceAll("'", "''")})',dependency.source_schema,dependency.source_table,dependency.source_column) INTO reference_count;
        IF reference_count<>0 THEN
          IF dependency.source_table=${literal(table)} THEN
            EXECUTE format('SELECT count(*) FROM %I.%I WHERE %I IN (${ids.replaceAll("'", "''")}) AND id NOT IN (${ids.replaceAll("'", "''")})',
              dependency.source_schema,dependency.source_table,dependency.source_column) INTO reference_count;
            IF reference_count<>0 THEN RAISE EXCEPTION 'A216 self reference outside exact planned deletion'; END IF;
          ELSE RAISE EXCEPTION 'A216 live external reference forbids deletion'; END IF;
        END IF;
      END LOOP;
      DELETE FROM ${schema}.${identifier(table)} WHERE id IN(${ids}); GET DIAGNOSTICS deleted_count=ROW_COUNT;
      IF deleted_count<>${fixture.expected[table].length} OR EXISTS(SELECT 1 FROM ${schema}.${identifier(table)}) THEN RAISE EXCEPTION 'A216 exact delete count mismatch'; END IF;`;
  }).join('\n');
  try {
    sql(`BEGIN; SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='30s';
      ${fixture.metadata.tables.map(table => `LOCK TABLE ${schema}.${identifier(table.name)} IN ACCESS EXCLUSIVE MODE;`).join('\n')}
      DO $a216$ DECLARE dependency record; reference_count bigint; deleted_count bigint; BEGIN
        IF (${metadataSql(fixture)}) IS DISTINCT FROM ${literal(JSON.stringify(fixture.metadata))}::jsonb THEN RAISE EXCEPTION 'A216 deletion identity/catalog drift'; END IF;
        ${checks} ${deletions}
      END $a216$; COMMIT;`);
  } catch (error) { unknown = true; throw error; }
  const after = snapshot(fixture); for (const table of businessTables) assert.deepEqual(after[table], []);
  fixture.cleanup.businessRemoved = true;
  fixture.cleanup.exactRows = Object.fromEntries(businessTables.map(table => [table, { ids: fixture.expected[table].map(row => row.id), sha256: hash(canonical(fixture.expected[table])) }]));
}
async function releaseOwnedDocumentLocks(fixture) {
  assert(clientsClosed && !browser && !unknown && !recoveryFailed, 'A216 lock release requires closed browser and known writes');
  await drainClients();
  const readLocks = () => jsonSql(`SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY document_type,bill_no),'[]'::jsonb)
    FROM ${identifier(fixture.account.schemaName)}.doc_edit_lock r`);
  const before = snapshot(fixture), beforeRegistry = registry(fixture), locks = readLocks();
  receipts.push({ transport: 'observation', state: 'OBSERVED', kind: 'document-locks-before-release',
    accountSetId: fixture.account.id, rows: locks, registry: beforeRegistry, businessSha256: hash(canonical(before)) });
  await persist(`${fixture.label}-observed-document-locks`);
  assert.deepEqual(before, fixture.expected, 'A216 business facts changed before owned lock release');
  const planned = locks.map(lock => {
    assert.deepEqual(Object.keys(lock).sort(), ['document_type', 'bill_no', 'holder_user_id', 'holder_username', 'holder_display_name', 'acquired_at', 'expires_at'].sort());
    const actor = actors.find(value => value.userId === lock.holder_user_id && fixture.actors.includes(value.userId));
    assert(actor && cookies.has(actor), 'A216 lock holder is not an active owned actor');
    const profile = actorProfile(actor); assert.equal(lock.holder_username, actor.username); assert.equal(lock.holder_display_name, profile.displayName);
    const config = Object.values(types).find(value => value.documentType === lock.document_type);
    assert(config && fixture.expected[config.table].filter(row => row.bill_no === lock.bill_no).length === 1, 'A216 lock target is not a confirmed owned document');
    const pathname = `/api/document-locks/${encodeURIComponent(lock.document_type)}/${encodeURIComponent(lock.bill_no)}`;
    const acquisition = receipts.filter(receipt => receipt.transport === 'browser' && receipt.state === 'RECEIPT'
      && receipt.actorId === actor.userId && receipt.method === 'POST' && receipt.pathname === `${pathname}/acquire`).at(-1);
    assert(acquisition, 'A216 lock lacks a browser acquisition receipt'); assert.equal(acquisition.status, 200);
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
    assert.deepEqual(readLocks(), remaining, 'A216 lock rows changed before release');
    const now = Date.parse(serverClock()); assert(Number.isFinite(now));
    assert(remaining.every(row => Date.parse(row.expires_at) > now), 'A216 release must not implicitly clean expired locks');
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
      assert.deepEqual(after, expected, 'A216 release changed an unplanned lock row');
      assert.deepEqual(afterBusiness, before, 'A216 lock release changed business facts'); assert.deepEqual(afterRegistry, beforeRegistry);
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
  await persist(`${fixture.label}-closed`); if (errors.length) throw new Error(`A216 ${fixture.label} cleanup incomplete`);
}

const types = {
  task: { table: 'production_task', documentType: 'productionTask', form: 'production-task-form', test: 'production-task' },
  issue: { table: 'production_material_issue', documentType: 'materialIssue', form: 'material-issue-form', test: 'material-issue' }
};
const rules = {
  productionTask: { prefix: 'SCRW', description: '生产任务单' }, productionPlan: { prefix: 'SCJH', description: '生产计划' },
  materialIssue: { prefix: 'SOUT', description: '生产领料单' }, purchaseRequisition: { prefix: 'CGSQ', description: '采购申请单' }
};
const billDate = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Shanghai' });
const sourcePaths = [
  'scripts/a216-selective-issue-task-quantity-regression.mjs', 'scripts/helpers/regression-auth.mjs',
  'scripts/helpers/regression-owned-account-set-fixture.mjs', 'scripts/helpers/document-actions.mjs',
  'backend/src/main/java/com/jdy/erp/production/application/MaterialIssueAppService.java',
  'backend/src/main/java/com/jdy/erp/production/application/ProductionTaskAppService.java',
  'backend/src/main/java/com/jdy/erp/purchase/application/PurchaseRequisitionAppService.java',
  'backend/src/main/java/com/jdy/erp/production/api/ProductionController.java',
  'backend/src/main/java/com/jdy/erp/shared/application/DocumentLockService.java',
  'frontend/src/modules/production/production-task/ProductionTaskForm.vue', 'frontend/src/services/productionApi.ts',
  'frontend/src/modules/documents/useDocumentModule.ts', 'frontend/src/components/EntryTable.vue'
];
async function sourcePins() { return Promise.all(sourcePaths.map(async file => ({ path: file, sha256: hash(await readFile(path.join(root, file))) }))); }
async function observe(fixture, stage) {
  const next = snapshot(fixture);
  receipts.push({ transport: 'observation', state: 'OBSERVED', stage, accountSetId: fixture.account.id, rows: next, registry: registry(fixture) });
  await persist(`${fixture.label}-observed-${stage}`); return next;
}
function unchangedRows(before, after, except) {
  assert.deepEqual(after.filter(row => !except(row)), before.filter(row => !except(row)), 'A216 unrelated complete rows changed');
}
function linesFor(state, table, key, id) { return state[table].filter(row => row[key] === id).sort((a, b) => a.line_no - b.line_no); }
function stock(state, productId) { const row = state.inv_stock_balance.find(row => row.product_id === productId); assert(row); return row; }
function logSpec(action, targetType, id, targetNo, actor) { return { action, targetType, targetId: id, targetNo, actor }; }
function assertNumbering(fixture, next, allocations = {}) {
  const before = fixture.expected.document_number_sequence, after = next.document_number_sequence;
  unchangedRows(before, after, row => Object.hasOwn(allocations, row.document_type));
  for (const [type, billNos] of Object.entries(allocations)) {
    const config = rules[type]; assert(config && billNos.length);
    const prior = before.find(row => row.document_type === type), row = after.find(row => row.document_type === type); assert(row); uuid(row.id);
    assert.equal(after.filter(value => value.document_type === type).length, 1);
    assert.equal(row.prefix, config.prefix); assert.equal(row.description, config.description); assert.equal(row.width, 6); assert.equal(row.enabled, true);
    assert.equal(row.account_set_id, scopeUuid('numbering', fixture.database, fixture.account.schemaName));
    assert.equal(row.last_number, (prior?.last_number || 0) + billNos.length); assert.equal(row.version, (prior?.version || 0) + billNos.length);
    assert.deepEqual([...billNos].sort(), Array.from({ length: billNos.length }, (_, i) => `${config.prefix}${String((prior?.last_number || 0) + i + 1).padStart(6, '0')}`).sort());
    if (prior) sameFixed(prior, row, ['last_number', 'version', 'updated_at']);
  }
  assert.equal(after.length, before.length + Object.keys(allocations).filter(type => !before.some(row => row.document_type === type)).length);
}
function scopeUuid(kind, database, schema) {
  const bytes = createHash('md5').update(`${kind}:${database}:${schema}`).digest(); bytes[6] = (bytes[6] & 15) | 48; bytes[8] = (bytes[8] & 63) | 128;
  const h = bytes.toString('hex'); return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
async function manualActivation(fixture) {
  const intent = fixture.controller.beginAccountLifecycle('manual', fixture.admin); await persist('manual-activation-intent');
  const receipt = await api(fixture.admin, '/api/system/account-sets/current/inventory-activation', { method: 'POST', body: { expectedAccountSetId: fixture.account.id } });
  const next = await observe(fixture, 'manual-activation'); fixture.controller.recordAccountLifecycle(intent, receipt);
  noOtherChanges(fixture, next, ['sys_operation_log']);
  assertLogs(fixture, fixture.expected.sys_operation_log, next.sys_operation_log, [logSpec('ACTIVATE_INVENTORY', 'sys_account_set', fixture.account.id, fixture.account.code, fixture.admin)]);
  await confirm(fixture, next, 'manual-activation');
}
async function seedProductsAndOpening(fixture) {
  const schema = identifier(fixture.account.schemaName);
  fixture.warehouse = jsonSql(`SELECT to_jsonb(w) FROM ${schema}.md_warehouse w WHERE code='CK-001' AND enabled AND audit_status='AUDITED'`); uuid(fixture.warehouse.id);
  fixture.workshop = jsonSql(`SELECT to_jsonb(w) FROM ${schema}.md_production_department w WHERE code='HJ' AND enabled AND audit_status='AUDITED'`); uuid(fixture.workshop.id);
  fixture.products = Object.fromEntries(['main', 'mid', 'A', 'B'].map(key => [key, { id: randomUUID(), code: `${run}-${key}`, name: `${run} ${key}`, produce: ['main', 'mid'].includes(key) }]));
  await persist('products-intent'); let created;
  try {
    created = jsonSql(`BEGIN; SET LOCAL lock_timeout='5s'; LOCK TABLE ${schema}.md_product IN SHARE ROW EXCLUSIVE MODE;
      DO $owned$ BEGIN IF (SELECT oid::text FROM pg_namespace WHERE nspname=${literal(fixture.account.schemaName)}) IS DISTINCT FROM ${literal(fixture.metadata.schemaOid)}
        OR EXISTS(SELECT 1 FROM ${schema}.md_product) THEN RAISE EXCEPTION 'A216 product collision or namespace drift'; END IF; END $owned$;
      WITH inserted AS (INSERT INTO ${schema}.md_product(id,code,name,spec,unit,unit_id,category,product_category_id,default_warehouse_id,default_warehouse_code,default_workshop_id,is_purchase,is_inventory,is_produce,audit_status)
        SELECT v.id::uuid,v.code,v.name,'A216',u.code,u.id,c.name,c.id,${literal(fixture.warehouse.id)}::uuid,'CK-001',
          CASE WHEN v.produce THEN ${literal(fixture.workshop.id)}::uuid ELSE NULL END,NOT v.produce,TRUE,v.produce,'AUDITED'
        FROM (VALUES ${Object.values(fixture.products).map(product => `(${literal(product.id)},${literal(product.code)},${literal(product.name)},${product.produce})`).join(',')}) v(id,code,name,produce)
        CROSS JOIN ${schema}.md_unit u JOIN ${schema}.md_product_category c ON c.code=CASE WHEN v.produce THEN 'SEMI' ELSE 'RAW' END
        WHERE u.code='PCS' RETURNING *) SELECT jsonb_agg(to_jsonb(inserted) ORDER BY id) FROM inserted; COMMIT;`);
  } catch (error) { unknown = true; throw error; }
  receipts.push({ transport: 'sql', state: 'RECEIPT', kind: 'owned-products', rows: created }); await persist('products-receipt');
  let next = await observe(fixture, 'products-created'); noOtherChanges(fixture, next, ['md_product']); assert.deepEqual(next.md_product, created); assert.equal(created.length, 4);
  for (const product of Object.values(fixture.products)) { const row = created.find(row => row.id === product.id); assert.equal(row.code, product.code); assert.equal(row.audit_status, 'AUDITED'); assert.equal(row.is_produce, product.produce); assert.equal(row.is_purchase, !product.produce); }
  await confirm(fixture, next, 'products-created');
  const body = { expectedAccountSetId: fixture.account.id, lines: [['A', 100], ['B', 0]].map(([key, qty]) => ({ productCode: fixture.products[key].code, warehouseCode: 'CK-001', qty, unitCost: 1, remark: run })) };
  const receipt = await api(fixture.admin, '/api/inventory/opening-stock', { method: 'PUT', body });
  next = await observe(fixture, 'opening-A100-B0'); noOtherChanges(fixture, next, ['inv_stock_opening', 'inv_stock_balance', 'inv_stock_txn']);
  assert.equal(receipt.data.ok, true); assert.equal(receipt.data.rows.length, 2);
  for (const table of ['inv_stock_opening', 'inv_stock_balance', 'inv_stock_txn']) assert.equal(next[table].length, 2);
  for (const [key, qty] of [['A', 100], ['B', 0]]) {
    const product = fixture.products[key], opening = next.inv_stock_opening.find(row => row.product_id === product.id), balance = stock(next, product.id), txn = next.inv_stock_txn.find(row => row.product_id === product.id);
    for (const row of [opening, balance, txn]) { uuid(row.id); assert.equal(row.account_set_id, fixture.scopeId); assert.equal(row.warehouse_id, fixture.warehouse.id); }
    assert.equal(opening.qty, qty); assert.equal(opening.remark, run); assert.equal(opening.updated_by, fixture.admin.userId); assert(receipt.data.rows.some(row => row.id === opening.id));
    assert.equal(balance.qty_on_hand, qty); assert.equal(balance.qty_available, qty); assert.equal(balance.qty_reserved, 0); assert.equal(balance.version, 1);
    assert.equal(txn.source_bill_type, 'OPENING_STOCK'); assert.equal(txn.txn_type, 'OPENING_STOCK'); assert.equal(txn.source_bill_id, opening.id); assert.equal(txn.source_bill_line_id, opening.id);
    assert.equal(txn.qty_delta, qty); assert.equal(txn.qty_on_hand_after, qty); assert.equal(txn.posting_action, 'AUDIT'); assert.equal(txn.trace_quality, 'CONTROLLED');
  }
  await confirm(fixture, next, 'opening-A100-B0'); check(true, '仅自有账套四个物料；真实期初API建立A100/B0，B全程无补库存');
  await manualActivation(fixture);
}
async function bom(fixture, key, productKey, lines) {
  const code = `${run}-BOM-${key}`, body = { code, productCode: fixture.products[productKey].code, qty: 1, lines, remark: run };
  const receipt = await api(fixture.admin, '/api/production/boms', { method: 'POST', body, status: 201 });
  let next = await observe(fixture, `bom-${key}-saved`), before = fixture.expected; uuid(receipt.data.id);
  noOtherChanges(fixture, next, ['prod_bom', 'prod_bom_line', 'sys_operation_log']);
  unchangedRows(before.prod_bom, next.prod_bom, row => row.id === receipt.data.id); unchangedRows(before.prod_bom_line, next.prod_bom_line, row => row.bom_id === receipt.data.id);
  const header = next.prod_bom.find(row => row.id === receipt.data.id); assert.equal(header.code, code); assert.equal(header.product_id, fixture.products[productKey].id); assert.equal(header.audit_status, 'DRAFT');
  const rows = linesFor(next, 'prod_bom_line', 'bom_id', header.id); assert.equal(rows.length, lines.length); assert.equal(next.prod_bom.length, before.prod_bom.length + 1);
  rows.forEach((row, index) => { uuid(row.id); assert.equal(row.material_id, Object.values(fixture.products).find(product => product.code === lines[index].materialCode).id); assert.equal(row.unit_qty, lines[index].qty); });
  assertLogs(fixture, before.sys_operation_log, next.sys_operation_log, [logSpec('SAVE_BOM', 'prod_bom', header.id, code, fixture.admin)]); await confirm(fixture, next, `bom-${key}-saved`);
  await api(fixture.admin, `/api/production/boms/${code}/audit`, { method: 'POST' }); next = await observe(fixture, `bom-${key}-audited`); before = fixture.expected;
  noOtherChanges(fixture, next, ['prod_bom', 'sys_operation_log']); unchangedRows(before.prod_bom, next.prod_bom, row => row.id === header.id);
  const audited = next.prod_bom.find(row => row.id === header.id); sameFixed(header, audited, ['audit_status', 'enabled', 'is_current', 'updated_by', 'updated_at']); assert.equal(audited.audit_status, 'AUDITED'); assert.equal(audited.is_current, true);
  assertLogs(fixture, before.sys_operation_log, next.sys_operation_log, [logSpec('AUDIT_BOM', 'prod_bom', header.id, code, fixture.admin)]); await confirm(fixture, next, `bom-${key}-audited`);
  return { id: header.id, code };
}
function assertTaskSnapshot(fixture, next, task, expectedProducts, qty) {
  const rows = linesFor(next, 'production_task_material_snapshot', 'task_id', task.id); assert.equal(rows.length, expectedProducts.length);
  rows.forEach((row, index) => { uuid(row.id); assert.equal(row.product_id, fixture.products[expectedProducts[index]].id); assert.equal(row.line_no, index + 1); assert.equal(row.required_qty, qty); assert.equal(row.issued_qty, 0); });
}
async function confirmTask(fixture, receipt, body, label, { preserve = false } = {}) {
  const next = await observe(fixture, label), before = fixture.expected, id = receipt.data.id; uuid(id);
  const old = before.production_task.find(row => row.id === id), task = next.production_task.find(row => row.id === id); assert(task);
  noOtherChanges(fixture, next, ['production_task', 'production_task_material_snapshot', 'document_number_sequence', 'sys_operation_log']);
  unchangedRows(before.production_task, next.production_task, row => row.id === id);
  unchangedRows(before.production_task_material_snapshot, next.production_task_material_snapshot, row => row.task_id === id);
  assert.equal(next.production_task.length, before.production_task.length + (old ? 0 : 1)); assert.equal(task.status, 'DRAFT'); assert.equal(task.bill_no, receipt.data.billNo); assert.equal(task.qty, Number(body.qty));
  assert.equal(task.product_id, fixture.products[task.source_kind === 'PLAN_ROOT' ? 'main' : 'mid'].id); assert.equal(task.warehouse_id, fixture.warehouse.id);
  if (old) sameFixed(old, task, ['qty', 'updated_at', 'product_line_remark_snapshot']);
  if (preserve) assert.deepEqual(next.production_task_material_snapshot, before.production_task_material_snapshot);
  else assertTaskSnapshot(fixture, next, task, ['A', 'B'], Number(body.qty));
  assertNumbering(fixture, next, old ? {} : { productionTask: [task.bill_no] });
  assertLogs(fixture, before.sys_operation_log, next.sys_operation_log, [logSpec('CREATE_TASK', 'production_task', id, task.bill_no, fixture.admin)]);
  await confirm(fixture, next, label); return { id, billNo: task.bill_no };
}
async function createManualTask(fixture, label) {
  const body = { draftId: randomUUID(), bomCode: fixture.midBom.code, warehouseCode: 'CK-001', qty: 10, productLineRemark: `${run}-${label}` };
  const receipt = await api(fixture.admin, '/api/production/tasks', { method: 'POST', body, status: 201 });
  return confirmTask(fixture, receipt, body, label);
}
async function auditTask(fixture, task) {
  const receipt = await api(fixture.admin, `/api/production/tasks/${task.billNo}/audit`, { method: 'POST' }); const before = fixture.expected, next = await observe(fixture, 'task-audited');
  noOtherChanges(fixture, next, ['production_task', 'sys_operation_log']); unchangedRows(before.production_task, next.production_task, row => row.id === task.id);
  const old = before.production_task.find(row => row.id === task.id), current = next.production_task.find(row => row.id === task.id);
  sameFixed(old, current, ['status', 'close_status', 'frozen_status', 'version', 'updated_at']); assert.equal(current.version, old.version + 1); assert.equal(current.status, 'AUDITED'); assert.equal(receipt.data.id, task.id);
  assertLogs(fixture, before.sys_operation_log, next.sys_operation_log, [logSpec('AUDIT_TASK', 'production_task', task.id, task.billNo, fixture.admin)]); await confirm(fixture, next, 'task-audited');
}
async function confirmIssue(fixture, receipt, task, specs, label) {
  const before = fixture.expected, next = await observe(fixture, label), id = receipt.data.id; uuid(id);
  const old = before.production_material_issue.find(row => row.id === id), header = next.production_material_issue.find(row => row.id === id); assert(header);
  noOtherChanges(fixture, next, ['production_material_issue', 'production_material_issue_line', 'document_number_sequence', 'sys_operation_log']);
  unchangedRows(before.production_material_issue, next.production_material_issue, row => row.id === id); unchangedRows(before.production_material_issue_line, next.production_material_issue_line, row => row.issue_id === id);
  assert.equal(next.production_material_issue.length, before.production_material_issue.length + (old ? 0 : 1)); assert.equal(header.task_id, task.id); assert.equal(header.status, 'DRAFT'); assert.equal(header.bill_no, receipt.data.billNo);
  if (old) sameFixed(old, header, ['remark', 'updated_at']);
  const rows = linesFor(next, 'production_material_issue_line', 'issue_id', id); assert.equal(rows.length, specs.length);
  rows.forEach((row, index) => { const [key, qty, sourceLine] = specs[index]; uuid(row.id); assert.equal(row.product_id, fixture.products[key].id); assert.equal(row.qty, qty); assert.equal(row.line_no, sourceLine); assert.equal(row.warehouse_id, fixture.warehouse.id); });
  assertNumbering(fixture, next, old ? {} : { materialIssue: [header.bill_no] });
  assertLogs(fixture, before.sys_operation_log, next.sys_operation_log, [logSpec('SAVE_ISSUE_DRAFT', 'production_material_issue', id, header.bill_no, fixture.admin)]); await confirm(fixture, next, label);
  return { id, billNo: header.bill_no };
}
async function confirmIssuePosting(fixture, issue, task, receipt, action) {
  const before = fixture.expected, next = await observe(fixture, `issue-${action.toLowerCase()}`), sign = action === 'AUDIT' ? -1 : 1;
  noOtherChanges(fixture, next, ['production_material_issue', 'production_task', 'production_task_material_snapshot', 'inv_stock_balance', 'inv_stock_txn', 'sys_operation_log']);
  unchangedRows(before.production_material_issue, next.production_material_issue, row => row.id === issue.id);
  const old = before.production_material_issue.find(row => row.id === issue.id), current = next.production_material_issue.find(row => row.id === issue.id);
  sameFixed(old, current, ['status', 'updated_at', 'version']); assert.equal(current.version, old.version + (action === 'REVERSE' ? 1 : 0)); assert.equal(receipt.data.id, issue.id); assert.equal(current.status, action === 'AUDIT' ? 'AUDITED' : 'DRAFT');
  unchangedRows(before.production_task, next.production_task, row => row.id === task.id); sameFixed(before.production_task.find(row => row.id === task.id), next.production_task.find(row => row.id === task.id), ['issued_qty', 'updated_at']);
  assert.equal(next.production_task.find(row => row.id === task.id).issued_qty, 0, 'B still unissued means no complete material set');
  unchangedRows(before.production_task_material_snapshot, next.production_task_material_snapshot, row => row.task_id === task.id && row.product_id === fixture.products.A.id);
  const oldMaterial = before.production_task_material_snapshot.find(row => row.task_id === task.id && row.product_id === fixture.products.A.id), material = next.production_task_material_snapshot.find(row => row.id === oldMaterial.id);
  sameFixed(oldMaterial, material, ['issued_qty']); assert.equal(material.issued_qty, action === 'AUDIT' ? 4 : 0);
  assert.equal(next.production_task_material_snapshot.find(row => row.task_id === task.id && row.product_id === fixture.products.B.id).issued_qty, 0);
  unchangedRows(before.inv_stock_balance, next.inv_stock_balance, row => row.product_id === fixture.products.A.id);
  const priorBalance = stock(before, fixture.products.A.id), balance = stock(next, fixture.products.A.id);
  sameFixed(priorBalance, balance, ['qty_on_hand', 'qty_available', 'version', 'updated_at']); assert.equal(balance.qty_on_hand, priorBalance.qty_on_hand + sign * 4); assert.equal(balance.qty_available, balance.qty_on_hand); assert.equal(balance.version, priorBalance.version + 1);
  for (const txn of before.inv_stock_txn) assert.deepEqual(next.inv_stock_txn.find(row => row.id === txn.id), txn);
  const added = next.inv_stock_txn.filter(row => !before.inv_stock_txn.some(oldTxn => oldTxn.id === row.id)); assert.equal(added.length, 1); const txn = added[0]; uuid(txn.id);
  const line = before.production_material_issue_line.find(row => row.issue_id === issue.id); assert.equal(txn.source_bill_line_id, line.id); assert.equal(txn.source_bill_id, issue.id); assert.equal(txn.source_bill_no, issue.billNo);
  assert.equal(txn.source_bill_type, 'PRODUCTION_MATERIAL_ISSUE'); assert.equal(txn.txn_type, action === 'AUDIT' ? 'PRODUCTION_ISSUE' : 'PRODUCTION_ISSUE_REVERSE'); assert.equal(txn.posting_action, action); assert.equal(txn.trace_quality, 'EXACT');
  assert.equal(txn.product_id, fixture.products.A.id); assert.equal(txn.warehouse_id, fixture.warehouse.id); assert.equal(txn.account_set_id, fixture.scopeId); assert.equal(txn.qty_delta, sign * 4); assert.equal(txn.qty_on_hand_after, balance.qty_on_hand);
  if (action === 'REVERSE') assert.equal(txn.reversal_of_txn_id, before.inv_stock_txn.find(row => row.source_bill_line_id === line.id && row.posting_action === 'AUDIT').id); else assert.equal(txn.reversal_of_txn_id, null);
  assertLogs(fixture, before.sys_operation_log, next.sys_operation_log, [logSpec(action === 'AUDIT' ? 'AUDIT_ISSUE' : 'REVERSE_ISSUE', 'production_material_issue', issue.id, issue.billNo, fixture.admin)]);
  (result.postedTraces ||= []).push({ action, issueId: issue.id, lineId: line.id, txnId: txn.id, reversalOf: txn.reversal_of_txn_id, delta: txn.qty_delta, onHand: balance.qty_on_hand, traceQuality: txn.trace_quality });
  await confirm(fixture, next, `issue-${action.toLowerCase()}`);
}
async function createMultilevelPlan(fixture) {
  const body = { sourceType: 'SELF', lines: [{ productId: fixture.products.main.id, productCode: fixture.products.main.code,
    bomCode: fixture.rootBom.code, warehouseCode: 'CK-001', departmentCode: 'HJ', qty: 10, planDeliveryDate: billDate,
    expandMultilevelTasks: true, generatePurchaseRequisition: true, lineRemark: run }] };
  const receipt = await api(fixture.admin, '/api/production/plans', { method: 'POST', body, status: 201 });
  let before = fixture.expected, next = await observe(fixture, 'plan-created'); assert.equal(typeof receipt.data.billNo, 'string'); assert(receipt.data.billNo);
  noOtherChanges(fixture, next, ['production_plan', 'production_plan_line', 'document_number_sequence', 'sys_operation_log']);
  const matchingPlans = next.production_plan.filter(row => row.bill_no === receipt.data.billNo); assert.equal(matchingPlans.length, 1);
  const plan = matchingPlans[0]; uuid(plan.id); assert(!before.production_plan.some(row => row.id === plan.id || row.bill_no === plan.bill_no)); assert.equal(plan.status, 'DRAFT');
  assert.equal(next.production_plan.length, before.production_plan.length + 1); unchangedRows(before.production_plan, next.production_plan, row => row.id === plan.id);
  unchangedRows(before.production_plan_line, next.production_plan_line, row => row.plan_id === plan.id);
  const planLines = linesFor(next, 'production_plan_line', 'plan_id', plan.id); assert.equal(planLines.length, 1); const planLine = planLines[0]; uuid(planLine.id);
  assert.equal(planLine.product_id, fixture.products.main.id); assert.equal(planLine.bom_id, fixture.rootBom.id); assert.equal(planLine.planned_qty, 10); assert.equal(planLine.expand_multilevel_tasks, true); assert.equal(planLine.generate_purchase_requisition, true);
  assertNumbering(fixture, next, { productionPlan: [plan.bill_no] }); assertLogs(fixture, before.sys_operation_log, next.sys_operation_log, [logSpec('CREATE_PLAN', 'production_plan', plan.id, plan.bill_no, fixture.admin)]);
  await confirm(fixture, next, 'plan-created');
  await api(fixture.admin, `/api/production/plans/${plan.bill_no}/audit`, { method: 'POST' }); before = fixture.expected; next = await observe(fixture, 'plan-audited');
  noOtherChanges(fixture, next, ['production_plan', 'sys_operation_log']); unchangedRows(before.production_plan, next.production_plan, row => row.id === plan.id);
  const audited = next.production_plan.find(row => row.id === plan.id); sameFixed(plan, audited, ['status', 'updated_at']); assert.equal(audited.status, 'AUDITED');
  assertLogs(fixture, before.sys_operation_log, next.sys_operation_log, [logSpec('AUDIT_PLAN', 'production_plan', plan.id, plan.bill_no, fixture.admin)]); await confirm(fixture, next, 'plan-audited');
  const push = await api(fixture.admin, `/api/production/plans/${plan.bill_no}/push-down`, { method: 'POST', status: 201 }); before = fixture.expected; next = await observe(fixture, 'plan-pushed');
  noOtherChanges(fixture, next, ['production_task', 'production_task_material_snapshot', 'purchase_requisition', 'purchase_requisition_line', 'document_number_sequence', 'sys_operation_log']);
  assert.equal(push.data.productionTasks.length, 2); assert.equal(push.data.purchaseRequisitions.length, 1);
  const rootTask = push.data.productionTasks.find(row => row.sourceKind === 'PLAN_ROOT'), childTask = push.data.productionTasks.find(row => row.sourceKind === 'BOM_CHILD'), requisition = push.data.purchaseRequisitions[0];
  for (const row of [rootTask, childTask, requisition]) uuid(row.id);
  unchangedRows(before.production_task, next.production_task, row => [rootTask.id, childTask.id].includes(row.id));
  unchangedRows(before.production_task_material_snapshot, next.production_task_material_snapshot, row => [rootTask.id, childTask.id].includes(row.task_id));
  assert.equal(next.production_task.length, before.production_task.length + 2);
  for (const [returned, sourceKind, productId] of [[rootTask, 'PLAN_ROOT', fixture.products.main.id], [childTask, 'BOM_CHILD', fixture.products.mid.id]]) {
    const row = next.production_task.find(task => task.id === returned.id); assert.equal(row.bill_no, returned.billNo); assert.equal(row.qty, 10); assert.equal(row.status, 'DRAFT');
    assert.equal(row.plan_id, plan.id); assert.equal(row.plan_line_id, planLine.id); assert.equal(row.root_task_id, rootTask.id); assert.equal(row.parent_task_id, sourceKind === 'PLAN_ROOT' ? null : rootTask.id); assert.equal(row.product_id, productId);
  }
  assertTaskSnapshot(fixture, next, rootTask, ['mid'], 10); assertTaskSnapshot(fixture, next, childTask, ['A', 'B'], 10);
  unchangedRows(before.purchase_requisition, next.purchase_requisition, row => row.id === requisition.id);
  unchangedRows(before.purchase_requisition_line, next.purchase_requisition_line, row => row.requisition_id === requisition.id);
  assert.equal(next.purchase_requisition.length, before.purchase_requisition.length + 1);
  const purchase = next.purchase_requisition.find(row => row.id === requisition.id); assert.equal(purchase.bill_no, requisition.billNo); assert.equal(purchase.source_plan_id, plan.id); assert.equal(purchase.status, 'DRAFT');
  const purchaseLines = linesFor(next, 'purchase_requisition_line', 'requisition_id', requisition.id); assert.equal(purchaseLines.length, 2);
  for (const line of purchaseLines) { uuid(line.id); assert([fixture.products.A.id, fixture.products.B.id].includes(line.product_id)); assert.equal(line.source_task_id, childTask.id); assert.equal(line.source_plan_id, plan.id); assert.equal(line.source_plan_line_id, planLine.id); assert.equal(line.qty, 10); }
  assertNumbering(fixture, next, { productionTask: [rootTask.billNo, childTask.billNo], purchaseRequisition: [requisition.billNo] });
  assertLogs(fixture, before.sys_operation_log, next.sys_operation_log, [rootTask, childTask].map(task => logSpec('CREATE_TASK', 'production_task', task.id, task.billNo, fixture.admin)));
  await confirm(fixture, next, 'plan-pushed');
  return { plan: { id: plan.id, billNo: plan.bill_no }, rootTask, childTask, requisition };
}
function assertFailureAppend({ before, after, receipt, actor, account, startedAt, finishedAt }) {
  assert.equal(receipt.actorId, actor.userId); assert.equal(receipt.status, 409); assert.equal(receipt.method, 'POST');
  assert.match(receipt.pathname, /^\/api\/production\/plans\/SCJH\d+\/tasks$/);
  assert.equal(receipt.data.status, 409); assert.equal(receipt.data.message, receipt.data.reason); assert.equal(typeof receipt.data.reason, 'string'); assert(receipt.data.reason.trim());
  const added = after.filter(row => !before.some(old => old.id === row.id)); assert.equal(added.length, 1); assert.equal(after.length, before.length + 1);
  for (const row of before) assert.deepEqual(after.find(item => item.id === row.id), row);
  const row = added[0]; uuid(row.id);
  const fields = { module_code: 'SECURITY', action_code: 'WRITE_FAILED', target_type: 'http_endpoint', target_id: null,
    target_no: 'POST /api/production/plans/{billNo}/tasks', before_state: null, after_state: null, success: false,
    failure_reason: receipt.data.reason.trim().slice(0, 1000), operated_by: actor.userId, actor_type: 'USER', actor_username: actor.username,
    actor_display_name: actor.displayName, account_set_id: account.id, account_set_code: account.code, account_set_name: account.name };
  assert.deepEqual(Object.keys(row).sort(), [...Object.keys(fields), 'id', 'operated_at'].sort());
  for (const [key, value] of Object.entries(fields)) assert.deepEqual(row[key], value);
  const at = Date.parse(row.operated_at); assert(Number.isFinite(at) && at >= Date.parse(startedAt) && at <= Date.parse(finishedAt)); return row;
}
async function rejectQuantityChange(fixture, tree) {
  const before = fixture.expected, beforeRegistry = registry(fixture), startedAt = serverClock(), profile = actorProfile(fixture.admin);
  const receipt = await api(fixture.admin, `/api/production/plans/${tree.plan.billNo}/tasks`, { method: 'POST', status: 409,
    body: { draftId: tree.rootTask.id, billNo: tree.rootTask.billNo, planNo: tree.plan.billNo, planLineNo: 1, qty: 5 } });
  const next = await observe(fixture, 'root-change-rejected'), finishedAt = serverClock();
  noOtherChanges(fixture, next, ['sys_operation_log']); assert.deepEqual(registry(fixture), beforeRegistry);
  const log = assertFailureAppend({ before: before.sys_operation_log, after: next.sys_operation_log, receipt, actor: profile, account: fixture.account, startedAt, finishedAt });
  assert(receipt.data.reason.includes(tree.childTask.billNo)); assert(receipt.data.reason.includes(tree.requisition.billNo));
  result.rejectedWriteAudit = { id: log.id, pathname: receipt.pathname, status: receipt.status, sha256: hash(canonical(log)), unchangedBusinessSha256: hash(canonical(Object.fromEntries(Object.entries(before).filter(([table]) => table !== 'sys_operation_log')))) };
  await confirm(fixture, next, 'root-change-rejected'); check(true, '直接API将有关联根任务10改5返回409，仅追加一条精确HTTP失败审计；根/子/申请/快照/库存全量不变');
}
async function browserSetup(fixture) {
  browser = await chromium.launch({ headless: true }); context = await browser.newContext({ viewport: { width: 1920, height: 1080 } }); await trackBrowser(context, fixture.admin);
  const cookie = cookies.get(fixture.admin), equal = cookie.indexOf('='); assert(equal > 0);
  await context.addCookies([{ name: cookie.slice(0, equal), value: cookie.slice(equal + 1), url: frontend }]);
  page = await context.newPage(); page.setDefaultTimeout(20000); page.setDefaultNavigationTimeout(20000); await page.goto(frontend, { waitUntil: 'domcontentloaded' });
}
async function waitValue(id, value) { await page.waitForFunction(({ id, value }) => document.querySelector(`[data-testid="${id}"]`)?.value === value, { id, value }); }
async function waitClean(type) {
  await page.waitForFunction(id => document.querySelector(`[data-testid="tab-${id}"]`)?.classList.contains('dirty') === false, types[type].form); await drainClients();
}
async function openDocument(type, billNo) {
  const config = types[type]; await page.getByTestId('module-生产管理').hover(); await page.getByTestId(`query-${config.form}`).click();
  await page.getByTestId(`tab-${config.form}-list`).waitFor(); await page.getByTestId('list-keyword').fill(billNo); await page.getByTestId('list-query').click();
  await page.getByTestId(`open-document-${billNo}`).click(); await waitValue(`${config.test}-bill-no`, billNo); await drainClients();
}
async function guardVisible(tree) {
  assert.equal(await page.getByTestId('production-task-qty').isDisabled(), true); const guard = page.getByTestId('production-task-quantity-guard'); await guard.waitFor();
  const text = await guard.innerText(); assert(text.includes('任务数量不可单独修改')); assert(text.includes(tree.childTask.billNo)); assert(text.includes(tree.requisition.billNo));
  assert(text.includes('生产任务单') && text.includes('采购申请单')); assert.equal(/PRODUCTION_TASK|PURCHASE_REQUISITION|SELECT |root_task_id/.test(text), false);
}
async function selectiveIssueScenario(fixture) {
  const task = await createManualTask(fixture, 'selective-issue-task'); fixture.issueTask = task; await auditTask(fixture, task); await browserSetup(fixture); await openDocument('task', task.billNo);
  const push = await browserAction(fixture.admin, page, 'POST', `/api/production/tasks/${task.billNo}/issue`, () => page.getByTestId('production-task-push-material-issue').click(), 201);
  const issue = await confirmIssue(fixture, push, task, [['A', 10, 1], ['B', 10, 2]], 'issue-down-pushed'); fixture.issue = issue;
  await waitValue('material-issue-bill-no', issue.billNo); await page.getByTestId('material-issue-entry-row').nth(1).waitFor();
  assert.equal(await page.getByTestId('material-issue-entry-row').count(), 2);
  await page.getByTestId('material-issue-entry-row').nth(1).hover();
  await page.getByTestId('material-issue-line-delete-2').click(); await page.getByTestId('material-issue-line-qty').fill('4');
  assert.equal(await page.getByTestId('material-issue-entry-row').count(), 1);
  const saved = await browserAction(fixture.admin, page, 'POST', '/api/production/material-issues/draft', () => saveDocument(page, { expectedText: /草稿已保存/ }), 201);
  await confirmIssue(fixture, saved, task, [['A', 4, 1]], 'issue-selected-A4');
  assert.equal(saved.body.lines.length, 1); assert.equal(Number(saved.body.lines[0].sourceLineNo), 1); assert.equal(Number(saved.body.lines[0].qty), 4);
  await waitClean('issue');
  await page.getByTestId('close-material-issue-form').click(); await page.getByTestId('tab-material-issue-form').waitFor({ state: 'hidden' }); await openDocument('issue', issue.billNo);
  assert.equal(await page.getByTestId('material-issue-entry-row').count(), 1); await waitValue('material-issue-line-qty', '4');
  const detail = (await api(fixture.admin, `/api/production/material-issues/${issue.billNo}`)).data;
  assert.equal(detail.lines.length, 1); assert.equal(detail.lines[0].productCode, fixture.products.A.code); assert.equal(Number(detail.lines[0].qty), 4);
  check(true, '真实UI任务下推后删除B，仅A4保存并关闭标签；列表重新打开仍只有A4，保存未改库存'); await capture(page, 'selected-A4-reopened');
  const audit = await browserAction(fixture.admin, page, 'POST', `/api/production/material-issues/${issue.billNo}/audit`, () => auditDocument(page));
  await confirmIssuePosting(fixture, issue, task, audit, 'AUDIT'); await waitClean('issue');
  await page.getByTestId('close-material-issue-form').click(); await page.getByTestId('tab-material-issue-form').waitFor({ state: 'hidden' }); await openDocument('issue', issue.billNo);
  assert.equal(Number((await page.getByTestId('material-issue-line-stockAvailable').innerText()).trim()), 96);
  await capture(page, 'A4-audited-B-still-zero');
  check(stock(fixture.expected, fixture.products.A.id).qty_on_hand === 96 && stock(fixture.expected, fixture.products.B.id).qty_on_hand === 0, 'B缺货不阻断A4审核，A余额96且仅A一条EXACT流水，B库存/已领完整行不变');
  const remaining = (await api(fixture.admin, `/api/production/tasks/${task.billNo}/material-issue-preview`)).data;
  assert.equal(Number(remaining.lines.find(row => row.productCode === fixture.products.B.code).remainingQty), 10); check(true, '未选B仍完整保留后续可领数量10');
  const reverse = await api(fixture.admin, `/api/production/material-issues/${issue.billNo}/reverse`, { method: 'POST' }); await confirmIssuePosting(fixture, issue, task, reverse, 'REVERSE');
  check(stock(fixture.expected, fixture.products.A.id).qty_on_hand === 100 && stock(fixture.expected, fixture.products.B.id).qty_on_hand === 0, 'API反审核精确关联原A流水并恢复A100，B继续0且已领0');
}
async function guardedAndEditableScenario(fixture) {
  const tree = await createMultilevelPlan(fixture); fixture.tree = tree; await openDocument('task', tree.rootTask.billNo); await guardVisible(tree);
  await rejectQuantityChange(fixture, tree);
  const body = { draftId: tree.rootTask.id, billNo: tree.rootTask.billNo, planNo: tree.plan.billNo, planLineNo: 1, qty: '10.0000' };
  const same = await api(fixture.admin, `/api/production/plans/${tree.plan.billNo}/tasks`, { method: 'POST', status: 201, body });
  await confirmTask(fixture, same, body, 'root-equal-decimal-saved', { preserve: true });
  const uiSave = await browserAction(fixture.admin, page, 'POST', `/api/production/plans/${tree.plan.billNo}/tasks`, () => saveDocument(page, { expectedText: /生产任务草稿已保存/ }), 201);
  await confirmTask(fixture, uiSave, uiSave.body, 'root-ui-equal-saved', { preserve: true }); await waitClean('task'); await guardVisible(tree);
  check(true, '有关联根任务数量禁改并显示真实子任务/申请单号；10.0000与10相等保存不重建快照，UI保存刷新后保护仍在'); await capture(page, 'root-quantity-guard-after-save');
  await openDocument('task', tree.childTask.billNo); assert.equal(await page.getByTestId('production-task-qty').isDisabled(), true); assert.equal(await page.getByTestId('save-sales-order').isDisabled(), true);
  check(true, 'BOM子任务原有数量与保存只读规则保留');
  await openDocument('task', tree.rootTask.billNo); await guardVisible(tree);
  const ordinary = await createManualTask(fixture, 'ordinary-editable-task'); fixture.ordinary = ordinary; await openDocument('task', ordinary.billNo);
  assert.equal(await page.getByTestId('production-task-quantity-guard').count(), 0); assert.equal(await page.getByTestId('production-task-qty').isEditable(), true); await page.getByTestId('production-task-qty').fill('5');
  const edited = await browserAction(fixture.admin, page, 'POST', '/api/production/tasks', () => saveDocument(page, { expectedText: /生产任务草稿已保存/ }), 201);
  await confirmTask(fixture, edited, edited.body, 'ordinary-10-to-5'); await waitClean('task'); await waitValue('production-task-qty', '5'); await capture(page, 'ordinary-task-quantity-five');
  check(true, '从受限根切换到无关联普通草稿后保护清空，真实UI数量10改5保存成功且新用料需求各5');
  await openDocument('task', tree.rootTask.billNo); await guardVisible(tree); const beforeNew = snapshot(fixture);
  await clickNewDocument(page); await waitValue('production-task-bill-no', ''); await waitValue('production-task-qty', '1');
  assert.equal(await page.getByTestId('production-task-quantity-guard').count(), 0); assert.equal(await page.getByTestId('production-task-qty').isEditable(), true);
  await drainClients(); assert.deepEqual(snapshot(fixture), beforeNew); check(true, '从受限根直接新建时保护与旧关联清空，未保存的新建不产生业务写入');
}

let failure = null;
try {
  await mkdir(artifactDir, { recursive: true, mode: 0o700 }); result.sourcePins = await sourcePins();
  protectedBefore = protectedSnapshot(); publicLogBaseline = jsonSql(tableRowsSql('public', 'sys_operation_log')); await persist('planned');
  const fixture = await createFixture('main'); await initialize(fixture, false); await seedProductsAndOpening(fixture);
  phase = 'bom-setup';
  fixture.midBom = await bom(fixture, 'MID', 'mid', ['A', 'B'].map(key => ({ materialCode: fixture.products[key].code, qty: 1, issueWarehouseCode: 'CK-001' })));
  fixture.rootBom = await bom(fixture, 'ROOT', 'main', [{ materialCode: fixture.products.mid.code, qty: 1, issueWarehouseCode: 'CK-001', childBomCode: fixture.midBom.code }]);
  phase = 'selective-issue'; await selectiveIssueScenario(fixture);
  phase = 'quantity-protection'; await guardedAndEditableScenario(fixture);
  assert.equal(result.postedTraces.length, 2); assert.equal(fixture.expected.inv_stock_txn.length, 4); assert.equal(fixture.expected.production_task.length, 4);
  assert.equal(fixture.expected.purchase_requisition.length, 1); assert.equal(fixture.expected.production_material_issue_line.length, 1); assert.equal(result.screenshots.length, 4);
  result.businessFacts = { accountSetId: fixture.account.id, scopeId: fixture.scopeId, schema: fixture.account.schemaName,
    issueTask: fixture.issueTask, issue: fixture.issue, tree: fixture.tree, ordinary: fixture.ordinary,
    exactTableCounts: Object.fromEntries(snapshotTables.map(table => [table, fixture.expected[table].length])),
    finalInventory: fixture.expected.inv_stock_balance.map(row => ({ productId: row.product_id, onHand: row.qty_on_hand, available: row.qty_available })),
    snapshotSha256: hash(canonical(fixture.expected.production_task_material_snapshot)),
    numberingRows: fixture.expected.document_number_sequence.map(row => ({ id: row.id, type: row.document_type, lastNumber: row.last_number, sha256: hash(canonical(row)) })) };
  await assertProtected('business-complete'); result.businessComplete = true;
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
  if (failure) result.failure = { phase: privateFailure?.phase || phase, kind: failure.name || 'Error', message: 'A216 failed; see protected recovery evidence' };
  const resultBytes = JSON.stringify(result, null, 2) + '\n'; await writeFile(durableResultPath, resultBytes, { flag: 'wx', mode: 0o600 }); await writeFile(resultPath, resultBytes, { mode: 0o600 });
}
console.log(JSON.stringify({ ok: result.ok, assertions: result.assertions.length, screenshots: result.screenshots, cleanup: result.cleanup.map(item => ({ label: item.label, ok: item.ok, errors: item.errors })), resultPath }, null, 2));
if (!result.ok) process.exitCode = 1;
