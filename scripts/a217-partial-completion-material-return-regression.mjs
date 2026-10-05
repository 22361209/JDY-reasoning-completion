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
import { saveDocument, auditDocument } from './helpers/document-actions.mjs';

// Run only through run-regression-tier: it supplies the controlled SQL capability,
// run-owned identity ledger, request fences and parent environment invariants.
const root = path.resolve(import.meta.dirname, '..');
const apiBase = 'http://127.0.0.1:8080', frontend = 'http://127.0.0.1:5173/';
const token = randomBytes(8).toString('hex'), run = `A217-${token}`;
const artifactDir = path.join(root, 'verification/a217', token);
const privateDirectory = path.join(tmpdir(), `jdy-a217-${token}`);
const resultPath = path.join(root, 'verification/a217-partial-completion-material-return-regression.json');
const durableResultPath = path.join(artifactDir, 'result.json');
const businessTables = ['inv_stock_txn', 'inv_stock_opening', 'inv_stock_balance', 'production_material_return_line', 'production_material_return', 'production_completion_line', 'production_completion',
  'production_material_issue_line', 'production_material_issue', 'purchase_requisition_line', 'purchase_requisition', 'production_task_material_snapshot',
  'production_task', 'production_plan_line', 'production_plan', 'prod_bom_line', 'prod_bom', 'md_product', 'document_number_sequence', 'sys_operation_log'];
const snapshotTables = [...businessTables];
const inventoryTables = businessTables.filter(table => table !== 'sys_operation_log');
const fixtures = [], actors = [], cookies = new Map(), actorProfiles = new Map(), requests = new Set(), browserRequests = new Map();
let browser, context, page, protectedBefore, publicLogBaseline, recoveryIndex = 0, phase = 'prepare';
let unknown = false, recoveryFailed = false, clientsClosed = false, privateFailure = null;
const receipts = [];
const result = { ok: false, run, token, startedAt: new Date().toISOString(), assertions: [], artifacts: [], screenshots: [], cleanup: [],
  coverageDependencies: ['Backend targeted integration owns rounding, repeated-source, red-completion, tenant and lock-wait matrices; this script proves partial completion return UI, exact stock/conservation, rejected writes and close/unclose behavior.'],
  limits: ['Only one run-owned schema is writable. Two A217-owned products use the owned default warehouse/workshop. Raw stock 100 comes only from opening API; issue 10, completion 4, return 2 and return reversal use actual document APIs.',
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
  assert(Buffer.byteLength(statement, 'utf8') < 120 * 1024, 'A217 controlled SQL exceeds UTF8 limit');
  try { return execFileSync('docker', ['exec', '-i', 'jdy-erp-postgres', 'psql', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-U', 'jdy', '-d', 'jdy_erp', '-c', statement],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 32 * 1024 * 1024 }).trim(); }
  catch (error) { rememberFailure(error); throw new Error('A217 controlled SQL failed; see private recovery'); }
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
  assert.deepEqual(observed, protectedBefore, 'A217 changed original inventory/numbering/role state');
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
    let response, text, data, parseError;
    try {
      assert(cookies.get(actor), 'A217 requires an explicit owned session');
      response = await fetch(`${apiBase}${pathname}`, { method, headers: { Cookie: cookies.get(actor), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(30000), redirect: 'error' });
      text = await response.text();
    } catch (error) { if (write) unknown = true; throw error; }
    if (write && response.status >= 500) unknown = true;
    try { data = text ? JSON.parse(text) : {}; } catch (error) { parseError = String(error.message); if (write) unknown = true; }
    const receipt = { ...intent, state: 'RECEIPT', status: response.status, text, data, parseError };
    receipts.push(receipt); await persist('api-receipt');
    assert.equal(parseError, undefined, 'A217 response is not valid JSON; raw response retained');
    assert.equal(response.status, status, `A217 ${method} ${pathname} status`); return receipt;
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
        if (item.write) {
          const text = bytes.toString('utf8'); let data, parseError;
          try { data = text ? JSON.parse(text) : {}; } catch (error) { parseError = String(error.message); unknown = true; }
          receipts.push({ transport: 'browser', state: 'RECEIPT', actorId: item.actorId, method: item.method,
            pathname: item.pathname, status: item.status, text, data, parseError }); await persist('browser-response-receipt');
          assert.equal(parseError, undefined, 'A217 browser write returned invalid JSON; raw response retained');
        }
      } catch (error) { if (item.write) unknown = true; throw error; }
    })()); item.body.catch(() => {});
  });
  browserContext.on('requestfinished', request => { const item = browserRequests.get(request); if (item) item.terminal = true; });
  browserContext.on('requestfailed', request => { const item = browserRequests.get(request); if (item) { item.terminal = true; item.failed = true; if (item.write) unknown = true; } });
}
async function drainClients() {
  const deadline = Date.now() + 30000;
  while (requests.size || [...browserRequests.values()].some(item => !item.terminal)) {
    if (Date.now() >= deadline) { unknown = true; throw new Error('A217 request/body drain deadline'); }
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  for (const item of browserRequests.values()) if (item.write) {
    assert(!item.failed && item.body, 'A217 browser write lacks complete response'); await item.body;
  }
}
async function browserAction(actor, targetPage, method, pathname, action, status = 200) {
  receipts.push({ transport: 'browser', state: 'INTENT', actorId: actor.userId, method, pathname }); await persist('browser-intent');
  const pending = targetPage.waitForResponse(response => response.request().method() === method && new URL(response.url()).pathname === pathname, { timeout: 20000 });
  pending.catch(() => {});
  await action(); const response = await pending;
  const finishError = await response.finished(), text = await response.text();
  let data, parseError;
  try { data = text ? JSON.parse(text) : {}; } catch (error) { parseError = String(error.message); unknown = true; }
  if (finishError || response.status() >= 500) unknown = true;
  const receipt = { transport: 'browser', state: 'RECEIPT', actorId: actor.userId, method, pathname,
    body: response.request().postDataJSON(), status: response.status(), text, data, finishError, parseError };
  receipts.push(receipt); await persist('browser-action-receipt'); await drainClients();
  assert.equal(parseError, undefined); assert.equal(finishError, null); assert.equal(response.status(), status); return receipt;
}
async function browserRead(pathname, action) {
  const pending = page.waitForResponse(response => response.request().method() === 'GET' && new URL(response.url()).pathname === pathname, { timeout: 20000 });
  pending.catch(() => {}); await action(); const response = await pending;
  const finishError = await response.finished(), text = await response.text(); let data, parseError;
  try { data = text ? JSON.parse(text) : {}; } catch (error) { parseError = String(error.message); }
  const receipt = { transport: 'browser-read', state: 'RECEIPT', pathname, url: response.url(), method: 'GET', status: response.status(), text, data, finishError, parseError };
  receipts.push(receipt); await persist('browser-read-receipt'); await drainClients();
  assert.equal(parseError, undefined); assert.equal(finishError, null); assert.equal(receipt.status, 200); return receipt;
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
  for (const row of before) assert.deepEqual(byId.get(row.id), row, 'A217 previously confirmed log changed');
  const added = after.filter(row => !before.some(old => old.id === row.id)); assert.equal(added.length, additions.length, 'A217 unexpected log count');
  const remaining = [...added];
  for (const expected of additions) {
    const matches = remaining.filter(row => row.action_code === expected.action && row.target_id === expected.targetId);
    assert.equal(matches.length, 1, 'A217 exact audit provenance missing'); const row = matches[0]; uuid(row.id);
    assert.equal(row.success, true); assert.equal(row.account_set_id, fixture.account.id); assert.equal(row.account_set_code, fixture.account.code);
    assert.equal(row.target_type, expected.targetType); assert.equal(row.target_no, expected.targetNo);
    if (expected.actor) { assert.equal(row.actor_type, 'USER'); assert.equal(row.operated_by, expected.actor.userId); assert.equal(row.actor_username, expected.actor.username); }
    else { assert.equal(row.actor_type, 'SYSTEM'); assert.equal(row.operated_by, null); assert.equal(row.actor_username, null); }
    remaining.splice(remaining.indexOf(row), 1);
  }
}
function noOtherChanges(fixture, next, allowed) {
  for (const table of snapshotTables) if (!allowed.includes(table)) assert.deepEqual(next[table], fixture.expected[table], `A217 unrelated ${table} changed`);
}
function sameFixed(before, after, fields) {
  const fixed = row => Object.fromEntries(Object.entries(row).filter(([key]) => !fields.includes(key)));
  assert.deepEqual(fixed(after), fixed(before), 'A217 immutable row drift');
}
async function confirm(fixture, next, stage) { fixture.expected = next; await persist(`${fixture.label}-${stage}`); }
async function createFixture(label) {
  const fixture = { label, actors: [], expected: null, cleanup: {}, startedAt: new Date().toISOString() };
  fixtures.push(fixture); await persist(`${label}-plan`);
  fixture.creator = createIsolatedAdminSessionFixture(apiBase, { label: `a217_${label}_create`, autoManageRequestFence: true, allowForcedRedisRelease: true });
  actors.push(fixture.creator); fixture.actors.push(fixture.creator.userId);
  fixture.controller = createOwnedAccountSetFixture({ rootDir: root, apiBase, runId: run, label: `a217_${label}`, sql, owner: fixture.creator });
  await persist(`${label}-creation-intent`);
  try { fixture.account = await fixture.controller.create(); } catch (error) { unknown = true; throw error; }
  fixture.database = jsonSql('SELECT to_jsonb(current_database()::text)');
  fixture.scopeId = inventoryScope(fixture.database, fixture.account.schemaName);
  assert.notEqual(fixture.scopeId, fixture.account.id, 'A217 must distinguish inventory scope from platform account UUID');
  fixture.admin = createIsolatedAdminSessionFixture(apiBase, { label: `a217_${label}_admin`, accountSetCodes: [fixture.account.code],
    defaultAccountSetCode: fixture.account.code, autoManageRequestFence: true, allowForcedRedisRelease: true });
  actors.push(fixture.admin); fixture.actors.push(fixture.admin.userId); await fixture.controller.registerActor(fixture.admin);
  cookies.set(fixture.admin, await fixture.admin.login());
  fixture.metadata = jsonSql(metadataSql(fixture)); validateMetadata(fixture, fixture.metadata);
  fixture.expected = snapshot(fixture); assert(Object.values(fixture.expected).every(rows => rows.length === 0), 'A217 fresh schema has unexpected facts');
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
  assert.deepEqual(snapshot(fixture), fixture.expected, 'A217 final complete rows differ from confirmed receipts');
  const schema = identifier(fixture.account.schemaName), catalog = jsonSql(metadataSql(fixture)); validateMetadata(fixture, catalog);
  assert.deepEqual(catalog, fixture.metadata, 'A217 deletion catalog changed');
  const idList = rows => rows.length ? rows.map(row => { uuid(row.id); return `${literal(row.id)}::uuid`; }).join(',') : 'NULL::uuid';
  const checks = businessTables.map(table => `IF (${tableRowsSql(fixture.account.schemaName, table)}) IS DISTINCT FROM ${literal(JSON.stringify(fixture.expected[table]))}::jsonb
    THEN RAISE EXCEPTION 'A217 full row CAS changed: ${table}'; END IF;`).join('\n');
  const deletions = businessTables.map(table => {
    const ids = idList(fixture.expected[table]);
    return `FOR dependency IN SELECT c.*,n.nspname AS source_schema,r.relname AS source_table,a.attname AS source_column,b.attname AS target_column
        FROM pg_constraint c JOIN pg_class r ON r.oid=c.conrelid JOIN pg_namespace n ON n.oid=r.relnamespace
        LEFT JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=c.conkey[1] LEFT JOIN pg_attribute b ON b.attrelid=c.confrelid AND b.attnum=c.confkey[1]
        WHERE c.contype='f' AND c.confrelid=${literal(`${fixture.account.schemaName}.${table}`)}::regclass LOOP
        IF cardinality(dependency.conkey)<>1 OR cardinality(dependency.confkey)<>1 OR dependency.target_column<>'id' OR dependency.source_schema<>${literal(fixture.account.schemaName)}
          THEN RAISE EXCEPTION 'A217 unknown deletion dependency'; END IF;
        EXECUTE format('SELECT count(*) FROM %I.%I WHERE %I IN (${ids.replaceAll("'", "''")})',dependency.source_schema,dependency.source_table,dependency.source_column) INTO reference_count;
        IF reference_count<>0 THEN
          IF dependency.source_table=${literal(table)} THEN
            EXECUTE format('SELECT count(*) FROM %I.%I WHERE %I IN (${ids.replaceAll("'", "''")}) AND id NOT IN (${ids.replaceAll("'", "''")})',
              dependency.source_schema,dependency.source_table,dependency.source_column) INTO reference_count;
            IF reference_count<>0 THEN RAISE EXCEPTION 'A217 self reference outside exact planned deletion'; END IF;
          ELSE RAISE EXCEPTION 'A217 live external reference forbids deletion'; END IF;
        END IF;
      END LOOP;
      DELETE FROM ${schema}.${identifier(table)} WHERE id IN(${ids}); GET DIAGNOSTICS deleted_count=ROW_COUNT;
      IF deleted_count<>${fixture.expected[table].length} OR EXISTS(SELECT 1 FROM ${schema}.${identifier(table)}) THEN RAISE EXCEPTION 'A217 exact delete count mismatch'; END IF;`;
  }).join('\n');
  try {
    sql(`BEGIN; SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='30s';
      ${fixture.metadata.tables.map(table => `LOCK TABLE ${schema}.${identifier(table.name)} IN ACCESS EXCLUSIVE MODE;`).join('\n')}
      DO $a217$ DECLARE dependency record; reference_count bigint; deleted_count bigint; BEGIN
        IF (${metadataSql(fixture)}) IS DISTINCT FROM ${literal(JSON.stringify(fixture.metadata))}::jsonb THEN RAISE EXCEPTION 'A217 deletion identity/catalog drift'; END IF;
        ${checks} ${deletions}
      END $a217$; COMMIT;`);
  } catch (error) { unknown = true; throw error; }
  const after = snapshot(fixture); for (const table of businessTables) assert.deepEqual(after[table], []);
  fixture.cleanup.businessRemoved = true;
  fixture.cleanup.exactRows = Object.fromEntries(businessTables.map(table => [table, { ids: fixture.expected[table].map(row => row.id), sha256: hash(canonical(fixture.expected[table])) }]));
}
async function releaseOwnedDocumentLocks(fixture) {
  assert(clientsClosed && !browser && !unknown && !recoveryFailed, 'A217 lock release requires closed browser and known writes');
  await drainClients();
  const readLocks = () => jsonSql(`SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY document_type,bill_no),'[]'::jsonb)
    FROM ${identifier(fixture.account.schemaName)}.doc_edit_lock r`);
  const before = snapshot(fixture), beforeRegistry = registry(fixture), locks = readLocks();
  receipts.push({ transport: 'observation', state: 'OBSERVED', kind: 'document-locks-before-release',
    accountSetId: fixture.account.id, rows: locks, registry: beforeRegistry, businessSha256: hash(canonical(before)) });
  await persist(`${fixture.label}-observed-document-locks`);
  assert.deepEqual(before, fixture.expected, 'A217 business facts changed before owned lock release');
  const planned = locks.map(lock => {
    assert.deepEqual(Object.keys(lock).sort(), ['document_type', 'bill_no', 'holder_user_id', 'holder_username', 'holder_display_name', 'acquired_at', 'expires_at'].sort());
    const actor = actors.find(value => value.userId === lock.holder_user_id && fixture.actors.includes(value.userId));
    assert(actor && cookies.has(actor), 'A217 lock holder is not an active owned actor');
    const profile = actorProfile(actor); assert.equal(lock.holder_username, actor.username); assert.equal(lock.holder_display_name, profile.displayName);
    const config = Object.values(types).find(value => value.documentType === lock.document_type);
    assert(config && fixture.expected[config.table].filter(row => row.bill_no === lock.bill_no).length === 1, 'A217 lock target is not a confirmed owned document');
    const pathname = `/api/document-locks/${encodeURIComponent(lock.document_type)}/${encodeURIComponent(lock.bill_no)}`;
    const acquisition = receipts.filter(receipt => receipt.transport === 'browser' && receipt.state === 'RECEIPT'
      && receipt.actorId === actor.userId && receipt.method === 'POST' && receipt.pathname === `${pathname}/acquire`).at(-1);
    assert(acquisition, 'A217 lock lacks a browser acquisition receipt'); assert.equal(acquisition.status, 200);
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
    assert.deepEqual(readLocks(), remaining, 'A217 lock rows changed before release');
    const now = Date.parse(serverClock()); assert(Number.isFinite(now));
    assert(remaining.every(row => Date.parse(row.expires_at) > now), 'A217 release must not implicitly clean expired locks');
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
      assert.deepEqual(after, expected, 'A217 release changed an unplanned lock row');
      assert.deepEqual(afterBusiness, before, 'A217 lock release changed business facts'); assert.deepEqual(afterRegistry, beforeRegistry);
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
  await persist(`${fixture.label}-closed`); if (errors.length) throw new Error(`A217 ${fixture.label} cleanup incomplete`);
}

const types = {
  task: { table: 'production_task', documentType: 'productionTask', form: 'production-task-form', test: 'production-task' },
  issue: { table: 'production_material_issue', documentType: 'materialIssue', form: 'material-issue-form', test: 'material-issue' },
  completion: { table: 'production_completion', documentType: 'productIn', form: 'product-in-form', test: 'product-in' },
  return: { table: 'production_material_return', documentType: 'materialReturn', form: 'material-return-form', test: 'material-return' }
};
const rules = {
  productionTask: { prefix: 'SCRW', description: '生产任务单' },
  materialIssue: { prefix: 'SOUT', description: '生产领料单' },
  productIn: { prefix: 'SCRK', description: '产品入库单' },
  materialReturn: { prefix: 'SCTL', description: '生产退料单' }
};
const billDate = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Shanghai' });
const sourcePaths = [
  'scripts/a217-partial-completion-material-return-regression.mjs', 'scripts/helpers/regression-auth.mjs',
  'scripts/helpers/regression-owned-account-set-fixture.mjs', 'scripts/helpers/document-actions.mjs',
  'backend/src/main/java/com/jdy/erp/production/application/MaterialReturnAppService.java',
  'backend/src/main/java/com/jdy/erp/production/application/ProductionMaterialQuantityService.java',
  'backend/src/main/java/com/jdy/erp/production/application/MaterialIssueAppService.java',
  'backend/src/main/java/com/jdy/erp/production/application/ProductInAppService.java',
  'backend/src/main/java/com/jdy/erp/production/application/ProductionTaskAppService.java',
  'backend/src/main/java/com/jdy/erp/production/api/ProductionController.java',
  'backend/src/main/java/com/jdy/erp/production/api/MaterialReturnController.java',
  'backend/src/main/java/com/jdy/erp/system/application/list/MaterialReturnListQueryAdapter.java',
  'backend/src/main/java/com/jdy/erp/system/application/list/SourceSelectorListQueryAdapter.java',
  'backend/src/main/java/com/jdy/erp/shared/api/BillLifecycleController.java',
  'backend/src/main/java/com/jdy/erp/shared/application/BillLifecycleService.java',
  'backend/src/main/java/com/jdy/erp/shared/application/DocumentLockService.java',
  'frontend/src/modules/production/material-return/MaterialReturnForm.vue',
  'frontend/src/modules/production/material-return/useMaterialReturnDocument.ts',
  'frontend/src/modules/production/product-in/ProductInForm.vue',
  'frontend/src/services/productionApi.ts', 'frontend/src/services/documentApi.ts',
  'frontend/src/app/documentModel.ts', 'frontend/src/modules/documents/useDocumentModule.ts'
];
async function sourcePins() { return Promise.all(sourcePaths.map(async file => ({ path: file, sha256: hash(await readFile(path.join(root, file))) }))); }
async function observe(fixture, stage) {
  const next = snapshot(fixture);
  receipts.push({ transport: 'observation', state: 'OBSERVED', stage, accountSetId: fixture.account.id, rows: next, registry: registry(fixture) });
  await persist(`${fixture.label}-observed-${stage}`); return next;
}
function unchangedRows(before, after, except) {
  assert.deepEqual(after.filter(row => !except(row)), before.filter(row => !except(row)), 'A217 unrelated complete rows changed');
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
  fixture.products = Object.fromEntries(['main', 'A'].map(key => [key, { id: randomUUID(), code: `${run}-${key}`, name: `${run} ${key}`, produce: key === 'main' }]));
  await persist('products-intent'); let created;
  try {
    created = jsonSql(`BEGIN; SET LOCAL lock_timeout='5s'; LOCK TABLE ${schema}.md_product IN SHARE ROW EXCLUSIVE MODE;
      DO $owned$ BEGIN IF (SELECT oid::text FROM pg_namespace WHERE nspname=${literal(fixture.account.schemaName)}) IS DISTINCT FROM ${literal(fixture.metadata.schemaOid)}
        OR EXISTS(SELECT 1 FROM ${schema}.md_product) THEN RAISE EXCEPTION 'A217 product collision or namespace drift'; END IF; END $owned$;
      WITH inserted AS (INSERT INTO ${schema}.md_product(id,code,name,spec,unit,unit_id,category,product_category_id,default_warehouse_id,default_warehouse_code,default_workshop_id,is_purchase,is_inventory,is_produce,audit_status)
        SELECT v.id::uuid,v.code,v.name,'A217',u.code,u.id,c.name,c.id,${literal(fixture.warehouse.id)}::uuid,'CK-001',
          CASE WHEN v.produce THEN ${literal(fixture.workshop.id)}::uuid ELSE NULL END,NOT v.produce,TRUE,v.produce,'AUDITED'
        FROM (VALUES ${Object.values(fixture.products).map(product => `(${literal(product.id)},${literal(product.code)},${literal(product.name)},${product.produce})`).join(',')}) v(id,code,name,produce)
        CROSS JOIN ${schema}.md_unit u JOIN ${schema}.md_product_category c ON c.code=CASE WHEN v.produce THEN 'SEMI' ELSE 'RAW' END
        WHERE u.code='PCS' RETURNING *) SELECT jsonb_agg(to_jsonb(inserted) ORDER BY id) FROM inserted; COMMIT;`);
  } catch (error) { unknown = true; throw error; }
  receipts.push({ transport: 'sql', state: 'RECEIPT', kind: 'owned-products', rows: created }); await persist('products-receipt');
  let next = await observe(fixture, 'products-created'); noOtherChanges(fixture, next, ['md_product']); assert.deepEqual(next.md_product, created); assert.equal(created.length, 2);
  for (const product of Object.values(fixture.products)) { const row = created.find(row => row.id === product.id); assert.equal(row.code, product.code); assert.equal(row.audit_status, 'AUDITED'); assert.equal(row.is_produce, product.produce); assert.equal(row.is_purchase, !product.produce); }
  await confirm(fixture, next, 'products-created');
  const body = { expectedAccountSetId: fixture.account.id, lines: [['A', 100]].map(([key, qty]) => ({ productCode: fixture.products[key].code, warehouseCode: 'CK-001', qty, unitCost: 1, remark: run })) };
  const receipt = await api(fixture.admin, '/api/inventory/opening-stock', { method: 'PUT', body });
  next = await observe(fixture, 'opening-raw100'); noOtherChanges(fixture, next, ['inv_stock_opening', 'inv_stock_balance', 'inv_stock_txn']);
  assert.equal(receipt.data.ok, true); assert.equal(receipt.data.rows.length, 1);
  for (const table of ['inv_stock_opening', 'inv_stock_balance', 'inv_stock_txn']) assert.equal(next[table].length, 1);
  for (const [key, qty] of [['A', 100]]) {
    const product = fixture.products[key], opening = next.inv_stock_opening.find(row => row.product_id === product.id), balance = stock(next, product.id), txn = next.inv_stock_txn.find(row => row.product_id === product.id);
    for (const row of [opening, balance, txn]) { uuid(row.id); assert.equal(row.account_set_id, fixture.scopeId); assert.equal(row.warehouse_id, fixture.warehouse.id); }
    assert.equal(opening.qty, qty); assert.equal(opening.remark, run); assert.equal(opening.updated_by, fixture.admin.userId); assert(receipt.data.rows.some(row => row.id === opening.id));
    assert.equal(balance.qty_on_hand, qty); assert.equal(balance.qty_available, qty); assert.equal(balance.qty_reserved, 0); assert.equal(balance.version, 1);
    assert.equal(txn.source_bill_type, 'OPENING_STOCK'); assert.equal(txn.txn_type, 'OPENING_STOCK'); assert.equal(txn.source_bill_id, opening.id); assert.equal(txn.source_bill_line_id, opening.id);
    assert.equal(txn.qty_delta, qty); assert.equal(txn.qty_on_hand_after, qty); assert.equal(txn.posting_action, 'AUDIT'); assert.equal(txn.trace_quality, 'CONTROLLED');
  }
  await confirm(fixture, next, 'opening-raw100'); check(true, '仅自有账套两个物料；真实期初API建立原料100，成品未录期初');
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

async function createTask(fixture) {
  const body = { draftId: randomUUID(), bomCode: fixture.bom.code, warehouseCode: 'CK-001', qty: 10, productLineRemark: run };
  const receipt = await api(fixture.admin, '/api/production/tasks', { method: 'POST', body, status: 201 });
  const before = fixture.expected, next = await observe(fixture, 'task-created'), id = receipt.data.id; uuid(id);
  noOtherChanges(fixture, next, ['production_task', 'production_task_material_snapshot', 'document_number_sequence', 'sys_operation_log']);
  assert.equal(next.production_task.length, 1); const task = next.production_task[0];
  assert.equal(task.id, id); assert.equal(task.bill_no, receipt.data.billNo); assert.equal(task.qty, 10); assert.equal(task.status, 'DRAFT');
  assert.equal(task.product_id, fixture.products.main.id); assert.equal(task.bom_id, fixture.bom.id); assert.equal(task.warehouse_id, fixture.warehouse.id);
  assert.equal(task.issued_qty, 0); assert.equal(task.completed_qty, 0); assert.equal(task.source_kind, 'MANUAL');
  assert.equal(next.production_task_material_snapshot.length, 1); const material = next.production_task_material_snapshot[0]; uuid(material.id);
  assert.equal(material.task_id, id); assert.equal(material.product_id, fixture.products.A.id); assert.equal(material.line_no, 1);
  assert.equal(material.required_qty, 10); assert.equal(material.unit_qty, 1); assert.equal(material.issued_qty, 0);
  assertNumbering(fixture, next, { productionTask: [task.bill_no] });
  assertLogs(fixture, before.sys_operation_log, next.sys_operation_log, [logSpec('CREATE_TASK', 'production_task', id, task.bill_no, fixture.admin)]);
  await confirm(fixture, next, 'task-created'); return { id, billNo: task.bill_no };
}
async function auditTask(fixture) {
  const task = fixture.task, receipt = await api(fixture.admin, `/api/production/tasks/${task.billNo}/audit`, { method: 'POST' });
  const before = fixture.expected, next = await observe(fixture, 'task-audited');
  noOtherChanges(fixture, next, ['production_task', 'sys_operation_log']);
  unchangedRows(before.production_task, next.production_task, row => row.id === task.id);
  const old = before.production_task.find(row => row.id === task.id), current = next.production_task.find(row => row.id === task.id);
  sameFixed(old, current, ['status', 'close_status', 'frozen_status', 'version', 'updated_at']);
  assert.equal(current.version, old.version + 1); assert.equal(current.status, 'AUDITED'); assert.equal(current.close_status, 'OPEN'); assert.equal(current.frozen_status, 'NORMAL');
  assert.equal(receipt.data.id, task.id);
  assertLogs(fixture, before.sys_operation_log, next.sys_operation_log, [logSpec('AUDIT_TASK', 'production_task', task.id, task.billNo, fixture.admin)]);
  await confirm(fixture, next, 'task-audited');
}
function assertExecution(fixture, next, { issued, completed, materialChanged = false }) {
  const before = fixture.expected, task = fixture.task;
  unchangedRows(before.production_task, next.production_task, row => row.id === task.id);
  const old = before.production_task.find(row => row.id === task.id), current = next.production_task.find(row => row.id === task.id);
  sameFixed(old, current, ['issued_qty', 'completed_qty', 'updated_at']);
  assert.equal(current.qty, 10); assert.equal(current.issued_qty, issued); assert.equal(current.completed_qty, completed);
  if (materialChanged) {
    unchangedRows(before.production_task_material_snapshot, next.production_task_material_snapshot, row => row.task_id === task.id && row.line_no === 1);
    const oldMaterial = before.production_task_material_snapshot.find(row => row.task_id === task.id && row.line_no === 1);
    const material = next.production_task_material_snapshot.find(row => row.id === oldMaterial.id);
    sameFixed(oldMaterial, material, ['issued_qty']); assert.equal(material.issued_qty, issued); assert.equal(material.required_qty, 10);
  } else assert.deepEqual(next.production_task_material_snapshot, before.production_task_material_snapshot);
}
function assertPosting(fixture, next, { productKey, bill, line, sourceType, txnType, action = 'AUDIT', delta }) {
  const before = fixture.expected, productId = fixture.products[productKey].id;
  unchangedRows(before.inv_stock_balance, next.inv_stock_balance, row => row.product_id === productId && row.warehouse_id === fixture.warehouse.id);
  const old = before.inv_stock_balance.find(row => row.product_id === productId && row.warehouse_id === fixture.warehouse.id), balance = stock(next, productId);
  assert.equal(next.inv_stock_balance.length, before.inv_stock_balance.length + (old ? 0 : 1)); uuid(balance.id);
  if (old) sameFixed(old, balance, ['qty_on_hand', 'qty_available', 'version', 'updated_at']);
  assert.equal(balance.product_id, productId); assert.equal(balance.warehouse_id, fixture.warehouse.id); assert.equal(balance.account_set_id, fixture.scopeId);
  assert.equal(balance.qty_on_hand, (old?.qty_on_hand || 0) + delta); assert.equal(balance.qty_available, balance.qty_on_hand); assert.equal(balance.qty_reserved, 0);
  assert.equal(balance.version, (old?.version || 0) + 1);
  for (const txn of before.inv_stock_txn) assert.deepEqual(next.inv_stock_txn.find(row => row.id === txn.id), txn);
  const added = next.inv_stock_txn.filter(row => !before.inv_stock_txn.some(oldTxn => oldTxn.id === row.id)); assert.equal(added.length, 1);
  const txn = added[0]; uuid(txn.id); assert.equal(next.inv_stock_txn.length, before.inv_stock_txn.length + 1);
  const values = { source_bill_type: sourceType, source_bill_id: bill.id, source_bill_no: bill.billNo,
    source_bill_line_id: line.id, txn_type: txnType, posting_action: action, trace_quality: 'EXACT',
    product_id: productId, warehouse_id: fixture.warehouse.id, account_set_id: fixture.scopeId,
    qty_delta: delta, qty_on_hand_after: balance.qty_on_hand };
  for (const [key, value] of Object.entries(values)) assert.equal(txn[key], value, `A217 posting ${key}`);
  const reversalId = action === 'REVERSE' ? before.inv_stock_txn.find(row => row.source_bill_type === sourceType && row.source_bill_line_id === line.id && row.posting_action === 'AUDIT')?.id : null;
  if (action === 'REVERSE') uuid(reversalId); assert.equal(txn.reversal_of_txn_id, reversalId);
  (result.postedTraces ||= []).push({ sourceType, action, billId: bill.id, lineId: line.id, txnId: txn.id,
    reversalOf: txn.reversal_of_txn_id, delta, onHand: balance.qty_on_hand, traceQuality: txn.trace_quality });
}
async function issueTen(fixture) {
  const receipt = await api(fixture.admin, '/api/production/material-issues/draft', { method: 'POST', status: 201,
    body: { sourceOrderNo: fixture.task.billNo, materialWarehouseCode: 'CK-001', lines: [
      { lineNo: 1, sourceLineNo: 1, productCode: fixture.products.A.code, warehouseCode: 'CK-001', qty: 10 }
    ] } });
  let before = fixture.expected, next = await observe(fixture, 'issue-saved'); uuid(receipt.data.id);
  noOtherChanges(fixture, next, ['production_material_issue', 'production_material_issue_line', 'document_number_sequence', 'sys_operation_log']);
  assert.equal(next.production_material_issue.length, 1); assert.equal(next.production_material_issue_line.length, 1);
  const header = next.production_material_issue[0], line = next.production_material_issue_line[0]; uuid(line.id);
  assert.equal(header.id, receipt.data.id); assert.equal(header.bill_no, receipt.data.billNo); assert.equal(header.task_id, fixture.task.id); assert.equal(header.status, 'DRAFT');
  assert.equal(line.issue_id, header.id); assert.equal(line.line_no, 1); assert.equal(line.product_id, fixture.products.A.id); assert.equal(line.warehouse_id, fixture.warehouse.id); assert.equal(line.qty, 10);
  assertNumbering(fixture, next, { materialIssue: [header.bill_no] });
  assertLogs(fixture, before.sys_operation_log, next.sys_operation_log, [logSpec('SAVE_ISSUE_DRAFT', 'production_material_issue', header.id, header.bill_no, fixture.admin)]);
  await confirm(fixture, next, 'issue-saved'); fixture.issue = { id: header.id, billNo: header.bill_no, lineId: line.id };
  const audit = await api(fixture.admin, `/api/production/material-issues/${header.bill_no}/audit`, { method: 'POST' });
  before = fixture.expected; next = await observe(fixture, 'issue-audited');
  noOtherChanges(fixture, next, ['production_material_issue', 'production_task', 'production_task_material_snapshot', 'inv_stock_balance', 'inv_stock_txn', 'sys_operation_log']);
  const current = next.production_material_issue[0]; sameFixed(header, current, ['status', 'updated_at']);
  assert.equal(current.status, 'AUDITED'); assert.equal(current.version, header.version); assert.equal(audit.data.id, header.id);
  assertExecution(fixture, next, { issued: 10, completed: 0, materialChanged: true });
  assertPosting(fixture, next, { productKey: 'A', bill: fixture.issue, line, sourceType: 'PRODUCTION_MATERIAL_ISSUE', txnType: 'PRODUCTION_ISSUE', delta: -10 });
  assertLogs(fixture, before.sys_operation_log, next.sys_operation_log, [logSpec('AUDIT_ISSUE', 'production_material_issue', header.id, header.bill_no, fixture.admin)]);
  await confirm(fixture, next, 'issue-audited'); check(true, '正式领料10审核：原料90、任务净已领10，完整来源UUID与EXACT库存流水一致');
}
async function completeFour(fixture) {
  const receipt = await api(fixture.admin, '/api/production/product-ins/draft', { method: 'POST', status: 201,
    body: { sourceOrderNo: fixture.task.billNo, qty: 4, remark: run, lines: [
      { lineNo: 1, productCode: fixture.products.main.code, warehouseCode: 'CK-001', qty: 4, unitPrice: 1, lineRemark: run }
    ] } });
  let before = fixture.expected, next = await observe(fixture, 'completion-saved'); uuid(receipt.data.id);
  noOtherChanges(fixture, next, ['production_completion', 'production_completion_line', 'document_number_sequence', 'sys_operation_log']);
  assert.equal(next.production_completion.length, 1); assert.equal(next.production_completion_line.length, 1);
  const header = next.production_completion[0], line = next.production_completion_line[0]; uuid(line.id);
  assert.equal(header.id, receipt.data.id); assert.equal(header.bill_no, receipt.data.billNo); assert.equal(header.task_id, fixture.task.id);
  assert.equal(header.source_issue_id, null); assert.equal(header.status, 'DRAFT'); assert.equal(header.qty, 4); assert.equal(receipt.data.qty, 4);
  assert.equal(line.completion_id, header.id); assert.equal(line.line_no, 1); assert.equal(line.product_id, fixture.products.main.id);
  assert.equal(line.warehouse_id, fixture.warehouse.id); assert.equal(line.qty, 4); assert.equal(line.unit_price, 1); assert.equal(line.amount, 4);
  assertNumbering(fixture, next, { productIn: [header.bill_no] });
  assertLogs(fixture, before.sys_operation_log, next.sys_operation_log, [logSpec('SAVE_COMPLETE_DRAFT', 'production_completion', header.id, header.bill_no, fixture.admin)]);
  await confirm(fixture, next, 'completion-saved'); fixture.completion = { id: header.id, billNo: header.bill_no, lineId: line.id };
  const audit = await api(fixture.admin, `/api/production/product-ins/${header.bill_no}/audit`, { method: 'POST' });
  before = fixture.expected; next = await observe(fixture, 'completion-audited');
  noOtherChanges(fixture, next, ['production_completion', 'production_task', 'inv_stock_balance', 'inv_stock_txn', 'sys_operation_log']);
  const current = next.production_completion[0]; sameFixed(header, current, ['status', 'updated_at']);
  assert.equal(current.status, 'AUDITED'); assert.equal(current.version, header.version); assert.equal(audit.data.id, header.id); assert.equal(audit.data.taskCompletedQty, 4);
  assertExecution(fixture, next, { issued: 10, completed: 4 });
  assertPosting(fixture, next, { productKey: 'main', bill: fixture.completion, line, sourceType: 'PRODUCTION_COMPLETION', txnType: 'PRODUCTION_COMPLETE', delta: 4 });
  assertLogs(fixture, before.sys_operation_log, next.sys_operation_log, [logSpec('AUDIT_COMPLETE', 'production_completion', header.id, header.bill_no, fixture.admin)]);
  await confirm(fixture, next, 'completion-audited'); check(true, '真实产品入库4审核：成品4、已审核完工4，原料90与净已领10不变');
}
async function confirmReturnDraft(fixture, receipt) {
  const before = fixture.expected;
  // Preserve successful response identity for recovery without approving its rows for deletion.
  fixture.returnObservation = { state: 'OBSERVED_NOT_VALIDATED', id: receipt.data.id, billNo: receipt.data.billNo,
    sourceIssueId: receipt.data.sourceIssueId, sourceOrderNo: receipt.data.sourceOrderNo, version: receipt.data.version,
    status: receipt.status, pathname: receipt.pathname, receiptSha256: hash(canonical(receipt)) };
  await persist('return-two-response-identity');
  const next = await observe(fixture, 'return-two-saved'); uuid(receipt.data.id);
  noOtherChanges(fixture, next, ['production_material_return', 'production_material_return_line', 'document_number_sequence', 'sys_operation_log']);
  assert.equal(next.production_material_return.length, 1); assert.equal(next.production_material_return_line.length, 1);
  const header = next.production_material_return[0], line = next.production_material_return_line[0], source = before.production_material_issue_line[0]; uuid(line.id);
  const product = before.md_product.find(row => row.id === source.product_id); assert(product, 'A217 return source lacks confirmed material master');
  assert.equal(source.warehouse_id, fixture.warehouse.id, 'A217 return source lacks confirmed original warehouse');
  assert.equal(header.id, receipt.data.id); assert.equal(header.bill_no, receipt.data.billNo); assert.equal(header.source_issue_id, fixture.issue.id);
  assert.equal(header.status, 'DRAFT'); assert.equal(header.version, Number(receipt.data.version)); assert.equal(header.bill_date, billDate);
  // Match sourceLinesSql exactly: SQL COALESCE preserves empty strings; warehouse is current w.code.
  const snapshotFields = { product_code_snapshot: source.product_code_snapshot ?? product.code,
    product_name_snapshot: source.product_name_snapshot ?? product.name,
    product_spec_snapshot: source.product_spec_snapshot ?? product.spec ?? '',
    product_unit_snapshot: source.product_unit_snapshot ?? product.unit, warehouse_code_snapshot: fixture.warehouse.code };
  const fields = { return_id: header.id, line_no: 1, source_issue_line_id: source.id, source_line_no: source.line_no,
    product_id: source.product_id, warehouse_id: source.warehouse_id, ...snapshotFields,
    issue_qty_snapshot: 10, qty: 2, unit_price: source.unit_price };
  for (const [key, value] of Object.entries(fields)) assert.equal(line[key], value, `A217 return source ${key}`);
  assert.equal(line.amount, Number((2 * source.unit_price).toFixed(2)));
  assert.equal(receipt.body.lines.length, 1); assert.equal(Number(receipt.body.lines[0].qty), 2); assert.equal(receipt.body.lines[0].sourceIssueLineId, source.id);
  for (const field of ['taskQty', 'completedQty', 'taskNetIssuedQty', 'minimumRetainedQty', 'sourceRemainingQty', 'taskReturnableQty', 'remainingQty', 'returnedQty', 'issueQty'])
    assert.equal(Object.hasOwn(receipt.body.lines[0], field), false, `A217 readonly field leaked into payload: ${field}`);
  assertNumbering(fixture, next, { materialReturn: [header.bill_no] });
  assertLogs(fixture, before.sys_operation_log, next.sys_operation_log, [logSpec('SAVE_MATERIAL_RETURN_DRAFT', 'production_material_return', header.id, header.bill_no, fixture.admin)]);
  fixture.return = { id: header.id, billNo: header.bill_no, lineId: line.id };
  fixture.returnObservation = { ...fixture.returnObservation, state: 'VALIDATED', lineId: line.id };
  await confirm(fixture, next, 'return-two-saved');
}
async function confirmReturnPosting(fixture, receipt, action) {
  const before = fixture.expected, next = await observe(fixture, `return-${action.toLowerCase()}`), audited = action === 'AUDIT';
  noOtherChanges(fixture, next, ['production_material_return', 'production_task', 'production_task_material_snapshot', 'inv_stock_balance', 'inv_stock_txn', 'sys_operation_log']);
  const old = before.production_material_return[0], current = next.production_material_return[0], line = before.production_material_return_line[0];
  sameFixed(old, current, ['status', 'version', 'updated_at', audited ? 'audited_at' : 'reversed_at']);
  assert.equal(current.id, fixture.return.id); assert.equal(current.version, old.version + 1); assert.equal(Number(receipt.data.version), current.version);
  assert.equal(current.status, audited ? 'AUDITED' : 'DRAFT'); assert.equal(receipt.data.id, current.id);
  assert(Number.isFinite(Date.parse(current[audited ? 'audited_at' : 'reversed_at'])));
  assertExecution(fixture, next, { issued: audited ? 8 : 10, completed: 4, materialChanged: true });
  assertPosting(fixture, next, { productKey: 'A', bill: fixture.return, line, sourceType: 'PRODUCTION_MATERIAL_RETURN',
    txnType: audited ? 'PRODUCTION_RETURN' : 'PRODUCTION_RETURN_REVERSE', action, delta: audited ? 2 : -2 });
  assertLogs(fixture, before.sys_operation_log, next.sys_operation_log,
    [logSpec(audited ? 'AUDIT_MATERIAL_RETURN' : 'REVERSE_MATERIAL_RETURN', 'production_material_return', current.id, current.bill_no, fixture.admin)]);
  await confirm(fixture, next, `return-${action.toLowerCase()}`);
}

const returnFacts = (netIssued, returned) => ({ taskQty: 10, completedQty: 4, taskNetIssuedQty: netIssued,
  minimumRetainedQty: 4, issueQty: 10, returnedQty: returned, sourceRemainingQty: 10 - returned,
  taskReturnableQty: netIssued - 4, remainingQty: netIssued - 4 });
function assertReturnFacts(row, expected) {
  for (const [key, value] of Object.entries(expected)) {
    assert.notEqual(row[key], null, `A217 missing ${key}`); assert.notEqual(row[key], undefined, `A217 missing ${key}`);
    assert.equal(Number(row[key]), value, `A217 ${key}`);
  }
}
async function assertReturnDetail(fixture, expected, qty = 2) {
  const receipt = await api(fixture.admin, `/api/production/material-returns/${fixture.return.billNo}`);
  assert.equal(receipt.data.document.id, fixture.return.id); assert.equal(receipt.data.lines.length, 1);
  const line = receipt.data.lines[0]; assert.equal(line.sourceIssueLineId, fixture.issue.lineId); assert.equal(line.sourceOrderNo, fixture.issue.billNo);
  assert.equal(Number(line.qty), qty); assertReturnFacts(line, expected); return receipt;
}
function assertFailureAppend({ before, after, receipt, actor, account, startedAt, finishedAt, template }) {
  assert.equal(receipt.actorId, actor.userId); assert.equal(receipt.status, 409); assert.equal(receipt.method, 'POST');
  assert.equal(receipt.data.status, 409); assert.equal(receipt.data.message, receipt.data.reason);
  assert.equal(typeof receipt.data.reason, 'string'); assert(receipt.data.reason.trim());
  const added = after.filter(row => !before.some(old => old.id === row.id)); assert.equal(added.length, 1); assert.equal(after.length, before.length + 1);
  for (const row of before) assert.deepEqual(after.find(item => item.id === row.id), row);
  const row = added[0]; uuid(row.id);
  const fields = { module_code: 'SECURITY', action_code: 'WRITE_FAILED', target_type: 'http_endpoint', target_id: null,
    target_no: `POST ${template}`, before_state: null, after_state: null, success: false,
    failure_reason: receipt.data.reason.trim().slice(0, 1000), operated_by: actor.userId, actor_type: 'USER', actor_username: actor.username,
    actor_display_name: actor.displayName, account_set_id: account.id, account_set_code: account.code, account_set_name: account.name };
  assert.deepEqual(Object.keys(row).sort(), [...Object.keys(fields), 'id', 'operated_at'].sort());
  for (const [key, value] of Object.entries(fields)) assert.deepEqual(row[key], value, `A217 rejected write audit ${key}`);
  const at = Date.parse(row.operated_at); assert(Number.isFinite(at) && at >= Date.parse(startedAt) && at <= Date.parse(finishedAt)); return row;
}
async function confirmRejected(fixture, { beforeRegistry, startedAt, receipt, template, label, messagePattern }) {
  const before = fixture.expected, next = await observe(fixture, label), finishedAt = serverClock(), profile = actorProfile(fixture.admin);
  noOtherChanges(fixture, next, ['sys_operation_log']); assert.deepEqual(registry(fixture), beforeRegistry);
  const log = assertFailureAppend({ before: before.sys_operation_log, after: next.sys_operation_log, receipt,
    actor: profile, account: fixture.account, startedAt, finishedAt, template });
  assert.match(receipt.data.reason, messagePattern);
  (result.rejectedWriteAudits ||= []).push({ label, id: log.id, pathname: receipt.pathname, status: receipt.status,
    sha256: hash(canonical(log)), unchangedBusinessSha256: hash(canonical(Object.fromEntries(Object.entries(before).filter(([table]) => table !== 'sys_operation_log')))) });
  await confirm(fixture, next, label);
}
async function rejectOverReturnFromUi(fixture) {
  const beforeRegistry = registry(fixture), startedAt = serverClock(); actorProfile(fixture.admin);
  await page.getByTestId('material-return-line-qty').fill('6.0001');
  const receipt = await browserAction(fixture.admin, page, 'POST', '/api/production/material-returns/draft',
    () => saveDocument(page, { expectedText: false }), 409);
  await confirmRejected(fixture, { beforeRegistry, startedAt, receipt, template: '/api/production/material-returns/draft',
    label: 'over-return-ui-rejected', messagePattern: /保留|净已领|可退/ });
  const reason = receipt.data.reason;
  await page.getByTestId('material-return-action-error').filter({ hasText: reason }).waitFor();
  await page.getByTestId('form-message').filter({ hasText: reason }).waitFor();
  await waitValue('material-return-line-qty', '6.0001');
  assert.equal(await page.getByTestId('material-return-line-qty').isEditable(), true);
  await waitValue('material-return-bill-no', '');
  await waitValue('material-return-line-product', fixture.products.A.code);
  await waitValue('material-return-line-warehouse', 'CK-001');
  assert.equal(receipt.body.sourceOrderNo, fixture.issue.billNo); assert.equal(receipt.body.lines.length, 1);
  assert.equal(Number(receipt.body.lines[0].qty), 6.0001); assert.equal(receipt.body.lines[0].sourceIssueLineId, fixture.issue.lineId);
  for (const field of ['taskQty', 'completedQty', 'taskNetIssuedQty', 'minimumRetainedQty', 'sourceRemainingQty', 'taskReturnableQty', 'remainingQty', 'returnedQty', 'issueQty'])
    assert.equal(Object.hasOwn(receipt.body.lines[0], field), false, `A217 rejected readonly field leaked into payload: ${field}`);
  await showBasis(returnFacts(10, 0)); await closeBasis();
  check(true, '真实UI输入超额6.0001保存返回409并显示原因；输入和来源保留可纠正，9只读事实未进payload，仅追加精确失败审计且业务完整行不变');
}
async function taskLifecycle(fixture, action) {
  const closing = action === 'close', reason = `${run}-${action}`, before = fixture.expected;
  const receipt = await api(fixture.admin, `/api/document-lifecycle/productionTask/${fixture.task.billNo}/${action}`, { method: 'POST', body: { reason } });
  const next = await observe(fixture, `task-${action}`);
  noOtherChanges(fixture, next, ['production_task', 'production_task_material_snapshot', 'sys_operation_log']);
  const old = before.production_task.find(row => row.id === fixture.task.id), current = next.production_task.find(row => row.id === fixture.task.id);
  unchangedRows(before.production_task, next.production_task, row => row.id === fixture.task.id);
  sameFixed(old, current, ['close_status', 'close_reason', 'closed_by', 'closed_at', 'updated_at', 'version']);
  assert.equal(current.version, old.version + 1); assert.equal(current.close_status, closing ? 'CLOSED' : 'OPEN');
  assert.equal(current.close_reason, reason); assert.equal(current.closed_by, closing ? fixture.admin.userId : null);
  if (closing) assert(Number.isFinite(Date.parse(current.closed_at))); else assert.equal(current.closed_at, null);
  assert.equal(receipt.data.id, fixture.task.id); assert.equal(receipt.data.status, 'AUDITED'); assert.equal(receipt.data.closeStatus, current.close_status); assert.equal(receipt.data.frozenStatus, 'NORMAL');
  assert.equal(next.production_task_material_snapshot.length, before.production_task_material_snapshot.length);
  for (const line of before.production_task_material_snapshot) {
    const updated = next.production_task_material_snapshot.find(row => row.id === line.id);
    sameFixed(line, updated, ['line_close_status', 'line_close_reason']);
    assert.equal(updated.line_close_status, closing ? 'CLOSED' : 'OPEN');
    assert.equal(updated.line_close_reason, closing ? (line.line_close_reason ?? reason) : reason);
  }
  assertLogs(fixture, before.sys_operation_log, next.sys_operation_log,
    [logSpec(closing ? 'CLOSE' : 'UNCLOSE', 'production_task', fixture.task.id, fixture.task.billNo, fixture.admin)]);
  await confirm(fixture, next, `task-${action}`);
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
async function openNewForm(type) {
  await page.getByTestId('module-生产管理').hover(); await page.getByTestId(`entry-${types[type].form}`).click();
  await waitValue(`${types[type].test}-bill-no`, ''); await drainClients();
}
async function assertSelectorCell(dialog, row, label, expected) {
  const header = dialog.locator('thead th').filter({ hasText: label }); assert.equal(await header.count(), 1, `A217 unique selector header ${label}`);
  const index = await header.evaluate(node => node.cellIndex), cell = row.locator('td').nth(index);
  assert.equal((await cell.innerText()).trim(), String(expected), `A217 selector ${label}`); return cell;
}
async function returnSourceSelector(fixture, expected, { empty = false } = {}) {
  const pathname = '/api/lists/material-return-source-selector';
  await browserRead(pathname, () => page.getByTestId('material-return-open-source-selector').click());
  await page.getByTestId('material-return-source-selector-search').fill(fixture.issue.billNo);
  const receipt = await browserRead(pathname, () => page.getByTestId('material-return-source-selector-query').click());
  const dialog = page.getByTestId('material-return-source-selector-dialog'); await dialog.waitFor();
  assert(Array.isArray(receipt.data.rows));
  if (empty) {
    assert.equal(receipt.data.total, 0); assert.deepEqual(receipt.data.rows, []);
    await page.getByTestId('material-return-source-selector-message').filter({ hasText: '先反关闭' }).waitFor();
    assert.equal(await dialog.locator('tbody tr').filter({ hasText: fixture.products.A.code }).count(), 0);
    assert((await dialog.innerText()).includes('先反关闭')); return { dialog, receipt };
  }
  assert.equal(receipt.data.total, 1); assert.equal(receipt.data.rows.length, 1); assertReturnFacts(receipt.data.rows[0], expected);
  const row = dialog.locator('tbody tr').filter({ hasText: fixture.products.A.code }); await row.waitFor(); assert.equal(await row.count(), 1);
  for (const [label, field] of [['成品任务数量', 'taskQty'], ['成品已审核完工', 'completedQty'], ['任务材料净已领', 'taskNetIssuedQty'],
    ['材料最低保留', 'minimumRetainedQty'], ['当前材料可退', 'remainingQty'], ['来源领料数量', 'issueQty'],
    ['来源已退数量', 'returnedQty'], ['来源材料未退', 'sourceRemainingQty'], ['任务材料可退额度', 'taskReturnableQty']])
    await assertSelectorCell(dialog, row, label, expected[field]);
  const summary = await page.getByTestId('material-return-source-selector-summary').innerText();
  assert(summary.includes('当前明细：1 行')); assert(!/可退合计|已选数量|本次可退/.test(summary));
  const visibleCell = await assertSelectorCell(dialog, row, '当前材料可退', expected.remainingQty); await visibleCell.scrollIntoViewIfNeeded();
  return { dialog, row, receipt };
}
async function showBasis(expected) {
  await page.getByTestId('material-return-open-availability-basis').click();
  const dialog = page.getByTestId('material-return-availability-basis-dialog'); await dialog.waitFor();
  assert.equal(await page.getByTestId('material-return-availability-basis-row-1').count(), 1);
  for (const [field, value] of Object.entries(expected)) assert.equal((await page.getByTestId(`material-return-availability-basis-${field}-1`).innerText()).trim(), String(value));
  assert((await page.getByTestId('material-return-quantity-warning').innerText()).includes('不能逐行相加'));
  return dialog;
}
async function closeBasis() { await page.getByTestId('material-return-close-availability-basis').click(); await page.getByTestId('material-return-availability-basis-dialog').waitFor({ state: 'hidden' }); }
async function returnTwoScenario(fixture) {
  await browserSetup(fixture); await openNewForm('return');
  const selected = await returnSourceSelector(fixture, returnFacts(10, 0));
  check(true, '部分完工来源可选，真实候选显示任务10/审核完工4/净已领10/最低保留4/可退6，摘要仅行数');
  await capture(page, 'partial-completion-return-source');
  await selected.row.locator('input[type=checkbox]').check(); await page.getByTestId('material-return-source-selector-ok').click();
  await page.getByTestId('material-return-line-qty').waitFor();
  assert.equal(await page.getByTestId('material-return-line-product').isDisabled(), true); assert.equal(await page.getByTestId('material-return-line-warehouse').isDisabled(), true);
  await showBasis(returnFacts(10, 0)); await closeBasis();
  await rejectOverReturnFromUi(fixture);
  await page.getByTestId('material-return-line-qty').fill('2');
  const saved = await browserAction(fixture.admin, page, 'POST', '/api/production/material-returns/draft', () => saveDocument(page), 201);
  await confirmReturnDraft(fixture, saved); await waitClean('return'); await assertReturnDetail(fixture, returnFacts(10, 0));
  check(true, 'UI保存退料2草稿不动账，9个可退事实未进入写payload，原材料/原仓/来源UUID与单价快照保持');
  await page.getByTestId('close-material-return-form').click(); await page.getByTestId('tab-material-return-form').waitFor({ state: 'hidden' });
  await openDocument('return', fixture.return.billNo); await waitValue('material-return-line-qty', '2'); await showBasis(returnFacts(10, 0)); await closeBasis();
  check(true, '关闭标签并从正式列表重开草稿后，本次退料2及完工/最低保留/可退6依据完整保留');
  const audited = await browserAction(fixture.admin, page, 'POST', `/api/production/material-returns/${fixture.return.billNo}/audit`, () => auditDocument(page));
  await confirmReturnPosting(fixture, audited, 'AUDIT'); await waitClean('return'); await waitValue('material-return-line-qty', '2');
  await assertReturnDetail(fixture, returnFacts(8, 2)); await showBasis(returnFacts(8, 2)); await capture(page, 'return-two-audited-basis'); await closeBasis();
  check(true, 'UI审核退2后原料92/净已领8/完工4，当前可退4，本次单据仍为2且成品余额4不变');
  const beforeReopen = snapshot(fixture);
  await page.getByTestId('close-material-return-form').click(); await page.getByTestId('tab-material-return-form').waitFor({ state: 'hidden' });
  await openDocument('return', fixture.return.billNo); await showBasis(returnFacts(8, 2)); await closeBasis(); await drainClients();
  assert.deepEqual(snapshot(fixture), beforeReopen); check(true, '已审核退料单再次重开显示最新最低保留4/可退4，读取不改业务事实');
}
async function completionCandidateScenario(fixture) {
  await openNewForm('completion');
  const pathname = '/api/lists/product-in-task-source-selector';
  await browserRead(pathname, () => page.getByTestId('product-in-open-source-selector').click());
  await page.getByTestId('product-in-source-selector-search').fill(fixture.task.billNo);
  const receipt = await browserRead(pathname, () => page.getByTestId('product-in-source-selector-query').click());
  assert.equal(receipt.data.total, 1); assert.equal(receipt.data.rows.length, 1);
  const candidate = receipt.data.rows[0]; assert.equal(candidate.billNo, fixture.task.billNo);
  for (const [field, value] of Object.entries({ taskQty: 10, issuedSets: 8, completedQty: 4, completableQty: 4, remainingProductQty: 6 })) assert.equal(Number(candidate[field]), value);
  const dialog = page.getByTestId('product-in-source-selector-dialog'), row = dialog.locator('tbody tr').filter({ hasText: fixture.task.billNo }); await row.waitFor();
  for (const [label, expected] of [['任务数量', 10], ['已领套数', 8], ['已完工', 4], ['可完工', 4]]) await assertSelectorCell(dialog, row, label, expected);
  await capture(page, 'remaining-completable-four'); await page.getByTestId('product-in-source-selector-cancel').click();
  const taskDetail = (await api(fixture.admin, `/api/production/tasks/${fixture.task.billNo}`)).data;
  assert.equal(Number(taskDetail.productInfo.remainingQty), 6);
  check(true, '真实产品入库候选显示10/8/4/4；任务尚未完成数量仍6，与净领可支持的可完工4含义区分');
}
async function closeAndReverseScenario(fixture) {
  await taskLifecycle(fixture, 'close');
  // Close the existing audited return tab before opening a clean source selector.
  await page.getByTestId('close-material-return-form').click(); await page.getByTestId('tab-material-return-form').waitFor({ state: 'hidden' });
  await openNewForm('return'); await returnSourceSelector(fixture, null, { empty: true });
  await page.getByTestId('material-return-source-selector-cancel').click();
  await openDocument('return', fixture.return.billNo);
  const beforeRegistry = registry(fixture), startedAt = serverClock(); actorProfile(fixture.admin);
  const pathname = `/api/production/material-returns/${fixture.return.billNo}/reverse`;
  const rejected = await browserAction(fixture.admin, page, 'POST', pathname, async () => {
    await page.getByTestId('reverse-document').click(); await page.getByTestId('risky-action-confirm').click();
  }, 409);
  await confirmRejected(fixture, { beforeRegistry, startedAt, receipt: rejected, template: '/api/production/material-returns/{billNo}/reverse',
    label: 'closed-task-return-reverse-rejected', messagePattern: /反关闭/ });
  await page.getByTestId('form-message').filter({ hasText: '反关闭' }).waitFor();
  await capture(page, 'closed-task-return-reverse-blocked');
  check(true, '任务正式关闭后来源候选排除，真实UI退料反审核409并提示先反关闭；完整业务行不变且失败审计精确');
  await taskLifecycle(fixture, 'unclose');
  const reversed = await browserAction(fixture.admin, page, 'POST', pathname, async () => {
    await page.getByTestId('reverse-document').click(); await page.getByTestId('risky-action-confirm').click();
  });
  await confirmReturnPosting(fixture, reversed, 'REVERSE'); await waitClean('return');
  await assertReturnDetail(fixture, returnFacts(10, 0)); await showBasis(returnFacts(10, 0)); await closeBasis();
  check(true, '正式反关闭后UI反审核成功：原料90/净已领10/完工4/成品4，正反流水关联且来源可退恢复6');
}

let failure = null;
try {
  await mkdir(artifactDir, { recursive: true, mode: 0o700 }); result.sourcePins = await sourcePins();
  protectedBefore = protectedSnapshot(); publicLogBaseline = jsonSql(tableRowsSql('public', 'sys_operation_log')); await persist('planned');
  const fixture = await createFixture('main'); await initialize(fixture, false); await seedProductsAndOpening(fixture);
  phase = 'bom-task-setup'; fixture.bom = await bom(fixture, 'MAIN', 'main', [{ materialCode: fixture.products.A.code, qty: 1, issueWarehouseCode: 'CK-001' }]);
  fixture.task = await createTask(fixture); await auditTask(fixture);
  phase = 'issue-and-completion'; await issueTen(fixture); await completeFour(fixture);
  phase = 'partial-return-ui'; await returnTwoScenario(fixture);
  phase = 'remaining-completion-ui'; await completionCandidateScenario(fixture);
  phase = 'close-unclose-return'; await closeAndReverseScenario(fixture);
  assert.equal(result.postedTraces.length, 4); assert.equal(fixture.expected.inv_stock_txn.length, 5); assert.equal(result.rejectedWriteAudits.length, 2);
  assert.equal(result.screenshots.length, 4); assert.equal(fixture.expected.production_task.length, 1); assert.equal(fixture.expected.production_completion.length, 1);
  assert.equal(fixture.expected.production_material_return.length, 1); assert.equal(fixture.expected.production_material_return[0].status, 'DRAFT');
  assert.equal(stock(fixture.expected, fixture.products.A.id).qty_on_hand, 90); assert.equal(stock(fixture.expected, fixture.products.main.id).qty_on_hand, 4);
  result.businessFacts = { accountSetId: fixture.account.id, scopeId: fixture.scopeId, schema: fixture.account.schemaName,
    task: fixture.task, issue: fixture.issue, completion: fixture.completion, return: fixture.return,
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
  if (failure) result.failure = { phase: privateFailure?.phase || phase, kind: failure.name || 'Error', message: 'A217 failed; see protected recovery evidence' };
  const resultBytes = JSON.stringify(result, null, 2) + '\n'; await writeFile(durableResultPath, resultBytes, { flag: 'wx', mode: 0o600 }); await writeFile(resultPath, resultBytes, { mode: 0o600 });
}
console.log(JSON.stringify({ ok: result.ok, assertions: result.assertions.length, screenshots: result.screenshots, cleanup: result.cleanup.map(item => ({ label: item.label, ok: item.ok, errors: item.errors })), resultPath }, null, 2));
if (!result.ok) process.exitCode = 1;
