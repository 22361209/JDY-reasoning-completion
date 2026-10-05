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

// Run only through run-regression-tier: it supplies the controlled SQL capability,
// run-owned identity ledger, request fences and parent environment invariants.
const root = path.resolve(import.meta.dirname, '..');
const apiBase = 'http://127.0.0.1:8080', frontend = 'http://127.0.0.1:5173/';
const token = randomBytes(8).toString('hex'), run = `A218-${token}`;
const artifactDir = path.join(root, 'verification/a218', token);
const privateDirectory = path.join(tmpdir(), `jdy-a218-${token}`);
const resultPath = path.join(root, 'verification/a218-task-net-material-demand-regression.json');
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
  coverageDependencies: ['Backend targeted integration owns rounding, source lifecycle, frozen/BOM/warehouse validity, tenant/permission and PLAN aggregation matrices. This script proves real TASK net demand, current stock, return/reversal, sources and read-only page state.'],
  limits: ['Only one run-owned schema is writable. Two A218-owned products use the owned default warehouse/workshop. Raw stock 10 comes only from opening API. Three manual tasks (5,5,2), issues, return 2 and reversal use actual document APIs; no inventory allocation or synthetic stock correction.',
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
  assert(Buffer.byteLength(statement, 'utf8') < 120 * 1024, 'A218 controlled SQL exceeds UTF8 limit');
  try { return execFileSync('docker', ['exec', '-i', 'jdy-erp-postgres', 'psql', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-U', 'jdy', '-d', 'jdy_erp', '-c', statement],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 32 * 1024 * 1024 }).trim(); }
  catch (error) { rememberFailure(error); throw new Error('A218 controlled SQL failed; see private recovery'); }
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
  assert.deepEqual(observed, protectedBefore, 'A218 changed original inventory/numbering/role state');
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
      assert(cookies.get(actor), 'A218 requires an explicit owned session');
      response = await fetch(`${apiBase}${pathname}`, { method, headers: { Cookie: cookies.get(actor), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(30000), redirect: 'error' });
      text = await response.text();
    } catch (error) { if (write) unknown = true; throw error; }
    if (write && response.status >= 500) unknown = true;
    try { data = text ? JSON.parse(text) : {}; } catch (error) { parseError = String(error.message); if (write) unknown = true; }
    const receipt = { ...intent, state: 'RECEIPT', status: response.status, text, data, parseError };
    receipts.push(receipt); await persist('api-receipt');
    assert.equal(parseError, undefined, 'A218 response is not valid JSON; raw response retained');
    assert.equal(response.status, status, `A218 ${method} ${pathname} status`); return receipt;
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
          assert.equal(parseError, undefined, 'A218 browser write returned invalid JSON; raw response retained');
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
    if (Date.now() >= deadline) { unknown = true; throw new Error('A218 request/body drain deadline'); }
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  for (const item of browserRequests.values()) if (item.write) {
    assert(!item.failed && item.body, 'A218 browser write lacks complete response'); await item.body;
  }
}
async function browserRead(pathname, action, { status = 200, predicate = () => true } = {}) {
  const pending = page.waitForResponse(response => response.request().method() === 'GET' && new URL(response.url()).pathname === pathname && predicate(new URL(response.url())), { timeout: 20000 });
  pending.catch(() => {}); await action(); const response = await pending;
  const finishError = await response.finished(), text = await response.text(); let data, parseError;
  try { data = text ? JSON.parse(text) : {}; } catch (error) { parseError = String(error.message); }
  const receipt = { transport: 'browser-read', state: 'RECEIPT', pathname, url: response.url(), method: 'GET', status: response.status(), text, data, finishError, parseError };
  receipts.push(receipt); await persist('browser-read-receipt'); await drainClients();
  assert.equal(parseError, undefined); assert.equal(finishError, null); assert.equal(receipt.status, status); return receipt;
}
async function capture(targetPage, name, sourceRowId = null) {
  const file = path.join(artifactDir, `${name}.png`), dom = path.join(artifactDir, `${name}-dom.txt`);
  await targetPage.screenshot({ path: file, fullPage: true });
  let domText = await targetPage.getByTestId('content-area').ariaSnapshot();
  const sourceDialog = targetPage.getByTestId('kit-demand-sources-dialog');
  if (await sourceDialog.isVisible()) domText += `\n需求来源弹窗：\n${await sourceDialog.ariaSnapshot()}`;
  await writeFile(dom, domText, { flag: 'wx', mode: 0o600 });
  const bytes = await readFile(file); result.screenshots.push(path.relative(root, file));
  result.artifacts.push({ name, path: path.relative(root, file), sha256: hash(bytes), dom: path.relative(root, dom), domSha256: hash(await readFile(dom)),
    width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), capturedAt: new Date().toISOString(), token,
    quantityState: result.quantityStates?.at(-1)?.label, groupId: result.quantityStates?.at(-1)?.groupId, sourceRowId });
}
async function activation(actor, fixture) {
  const value = (await api(actor, '/api/inventory/opening-stock')).data.activation;
  assert.equal(value.accountSetId, fixture.account.id); assert.equal(value.accountSetCode, fixture.account.code); return value;
}
function assertOpen(value) { assert.equal(value.state, 'OPEN'); assert.equal(value.lockedAt, null); assert.equal(value.lockReason, null); }
function assertLogs(fixture, before, after, additions) {
  const byId = new Map(after.map(row => [row.id, row]));
  for (const row of before) assert.deepEqual(byId.get(row.id), row, 'A218 previously confirmed log changed');
  const added = after.filter(row => !before.some(old => old.id === row.id)); assert.equal(added.length, additions.length, 'A218 unexpected log count');
  const remaining = [...added];
  for (const expected of additions) {
    const matches = remaining.filter(row => row.action_code === expected.action && row.target_id === expected.targetId);
    assert.equal(matches.length, 1, 'A218 exact audit provenance missing'); const row = matches[0]; uuid(row.id);
    assert.equal(row.success, true); assert.equal(row.account_set_id, fixture.account.id); assert.equal(row.account_set_code, fixture.account.code);
    assert.equal(row.target_type, expected.targetType); assert.equal(row.target_no, expected.targetNo);
    if (expected.actor) { assert.equal(row.actor_type, 'USER'); assert.equal(row.operated_by, expected.actor.userId); assert.equal(row.actor_username, expected.actor.username); }
    else { assert.equal(row.actor_type, 'SYSTEM'); assert.equal(row.operated_by, null); assert.equal(row.actor_username, null); }
    remaining.splice(remaining.indexOf(row), 1);
  }
}
function noOtherChanges(fixture, next, allowed) {
  for (const table of snapshotTables) if (!allowed.includes(table)) assert.deepEqual(next[table], fixture.expected[table], `A218 unrelated ${table} changed`);
}
function sameFixed(before, after, fields) {
  const fixed = row => Object.fromEntries(Object.entries(row).filter(([key]) => !fields.includes(key)));
  assert.deepEqual(fixed(after), fixed(before), 'A218 immutable row drift');
}
async function confirm(fixture, next, stage) { fixture.expected = next; await persist(`${fixture.label}-${stage}`); }
async function createFixture(label) {
  const fixture = { label, actors: [], expected: null, cleanup: {}, startedAt: new Date().toISOString() };
  fixtures.push(fixture); await persist(`${label}-plan`);
  fixture.creator = createIsolatedAdminSessionFixture(apiBase, { label: `a218_${label}_create`, autoManageRequestFence: true, allowForcedRedisRelease: true });
  actors.push(fixture.creator); fixture.actors.push(fixture.creator.userId);
  fixture.controller = createOwnedAccountSetFixture({ rootDir: root, apiBase, runId: run, label: `a218_${label}`, sql, owner: fixture.creator });
  await persist(`${label}-creation-intent`);
  try { fixture.account = await fixture.controller.create(); } catch (error) { unknown = true; throw error; }
  fixture.database = jsonSql('SELECT to_jsonb(current_database()::text)');
  fixture.scopeId = inventoryScope(fixture.database, fixture.account.schemaName);
  assert.notEqual(fixture.scopeId, fixture.account.id, 'A218 must distinguish inventory scope from platform account UUID');
  fixture.admin = createIsolatedAdminSessionFixture(apiBase, { label: `a218_${label}_admin`, accountSetCodes: [fixture.account.code],
    defaultAccountSetCode: fixture.account.code, autoManageRequestFence: true, allowForcedRedisRelease: true });
  actors.push(fixture.admin); fixture.actors.push(fixture.admin.userId); await fixture.controller.registerActor(fixture.admin);
  cookies.set(fixture.admin, await fixture.admin.login());
  fixture.metadata = jsonSql(metadataSql(fixture)); validateMetadata(fixture, fixture.metadata);
  fixture.expected = snapshot(fixture); assert(Object.values(fixture.expected).every(rows => rows.length === 0), 'A218 fresh schema has unexpected facts');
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
  assert.deepEqual(snapshot(fixture), fixture.expected, 'A218 final complete rows differ from confirmed receipts');
  const schema = identifier(fixture.account.schemaName), catalog = jsonSql(metadataSql(fixture)); validateMetadata(fixture, catalog);
  assert.deepEqual(catalog, fixture.metadata, 'A218 deletion catalog changed');
  const idList = rows => rows.length ? rows.map(row => { uuid(row.id); return `${literal(row.id)}::uuid`; }).join(',') : 'NULL::uuid';
  const checks = businessTables.map(table => `IF (${tableRowsSql(fixture.account.schemaName, table)}) IS DISTINCT FROM ${literal(JSON.stringify(fixture.expected[table]))}::jsonb
    THEN RAISE EXCEPTION 'A218 full row CAS changed: ${table}'; END IF;`).join('\n');
  const deletions = businessTables.map(table => {
    const ids = idList(fixture.expected[table]);
    return `FOR dependency IN SELECT c.*,n.nspname AS source_schema,r.relname AS source_table,a.attname AS source_column,b.attname AS target_column
        FROM pg_constraint c JOIN pg_class r ON r.oid=c.conrelid JOIN pg_namespace n ON n.oid=r.relnamespace
        LEFT JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=c.conkey[1] LEFT JOIN pg_attribute b ON b.attrelid=c.confrelid AND b.attnum=c.confkey[1]
        WHERE c.contype='f' AND c.confrelid=${literal(`${fixture.account.schemaName}.${table}`)}::regclass LOOP
        IF cardinality(dependency.conkey)<>1 OR cardinality(dependency.confkey)<>1 OR dependency.target_column<>'id' OR dependency.source_schema<>${literal(fixture.account.schemaName)}
          THEN RAISE EXCEPTION 'A218 unknown deletion dependency'; END IF;
        EXECUTE format('SELECT count(*) FROM %I.%I WHERE %I IN (${ids.replaceAll("'", "''")})',dependency.source_schema,dependency.source_table,dependency.source_column) INTO reference_count;
        IF reference_count<>0 THEN
          IF dependency.source_table=${literal(table)} THEN
            EXECUTE format('SELECT count(*) FROM %I.%I WHERE %I IN (${ids.replaceAll("'", "''")}) AND id NOT IN (${ids.replaceAll("'", "''")})',
              dependency.source_schema,dependency.source_table,dependency.source_column) INTO reference_count;
            IF reference_count<>0 THEN RAISE EXCEPTION 'A218 self reference outside exact planned deletion'; END IF;
          ELSE RAISE EXCEPTION 'A218 live external reference forbids deletion'; END IF;
        END IF;
      END LOOP;
      DELETE FROM ${schema}.${identifier(table)} WHERE id IN(${ids}); GET DIAGNOSTICS deleted_count=ROW_COUNT;
      IF deleted_count<>${fixture.expected[table].length} OR EXISTS(SELECT 1 FROM ${schema}.${identifier(table)}) THEN RAISE EXCEPTION 'A218 exact delete count mismatch'; END IF;`;
  }).join('\n');
  try {
    sql(`BEGIN; SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='30s';
      ${fixture.metadata.tables.map(table => `LOCK TABLE ${schema}.${identifier(table.name)} IN ACCESS EXCLUSIVE MODE;`).join('\n')}
      DO $a218$ DECLARE dependency record; reference_count bigint; deleted_count bigint; BEGIN
        IF (${metadataSql(fixture)}) IS DISTINCT FROM ${literal(JSON.stringify(fixture.metadata))}::jsonb THEN RAISE EXCEPTION 'A218 deletion identity/catalog drift'; END IF;
        ${checks} ${deletions}
      END $a218$; COMMIT;`);
  } catch (error) { unknown = true; throw error; }
  const after = snapshot(fixture); for (const table of businessTables) assert.deepEqual(after[table], []);
  fixture.cleanup.businessRemoved = true;
  fixture.cleanup.exactRows = Object.fromEntries(businessTables.map(table => [table, { ids: fixture.expected[table].map(row => row.id), sha256: hash(canonical(fixture.expected[table])) }]));
}
async function releaseOwnedDocumentLocks(fixture) {
  assert(clientsClosed && !browser && !unknown && !recoveryFailed, 'A218 lock release requires closed browser and known writes');
  await drainClients();
  const readLocks = () => jsonSql(`SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY document_type,bill_no),'[]'::jsonb)
    FROM ${identifier(fixture.account.schemaName)}.doc_edit_lock r`);
  const before = snapshot(fixture), beforeRegistry = registry(fixture), locks = readLocks();
  receipts.push({ transport: 'observation', state: 'OBSERVED', kind: 'document-locks-before-release',
    accountSetId: fixture.account.id, rows: locks, registry: beforeRegistry, businessSha256: hash(canonical(before)) });
  await persist(`${fixture.label}-observed-document-locks`);
  assert.deepEqual(before, fixture.expected, 'A218 business facts changed before owned lock release');
  const planned = locks.map(lock => {
    assert.deepEqual(Object.keys(lock).sort(), ['document_type', 'bill_no', 'holder_user_id', 'holder_username', 'holder_display_name', 'acquired_at', 'expires_at'].sort());
    const actor = actors.find(value => value.userId === lock.holder_user_id && fixture.actors.includes(value.userId));
    assert(actor && cookies.has(actor), 'A218 lock holder is not an active owned actor');
    const profile = actorProfile(actor); assert.equal(lock.holder_username, actor.username); assert.equal(lock.holder_display_name, profile.displayName);
    const config = Object.values(types).find(value => value.documentType === lock.document_type);
    assert(config && fixture.expected[config.table].filter(row => row.bill_no === lock.bill_no).length === 1, 'A218 lock target is not a confirmed owned document');
    const pathname = `/api/document-locks/${encodeURIComponent(lock.document_type)}/${encodeURIComponent(lock.bill_no)}`;
    const acquisition = receipts.filter(receipt => receipt.transport === 'browser' && receipt.state === 'RECEIPT'
      && receipt.actorId === actor.userId && receipt.method === 'POST' && receipt.pathname === `${pathname}/acquire`).at(-1);
    assert(acquisition, 'A218 lock lacks a browser acquisition receipt'); assert.equal(acquisition.status, 200);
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
    assert.deepEqual(readLocks(), remaining, 'A218 lock rows changed before release');
    const now = Date.parse(serverClock()); assert(Number.isFinite(now));
    assert(remaining.every(row => Date.parse(row.expires_at) > now), 'A218 release must not implicitly clean expired locks');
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
      assert.deepEqual(after, expected, 'A218 release changed an unplanned lock row');
      assert.deepEqual(afterBusiness, before, 'A218 lock release changed business facts'); assert.deepEqual(afterRegistry, beforeRegistry);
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
  await persist(`${fixture.label}-closed`); if (errors.length) throw new Error(`A218 ${fixture.label} cleanup incomplete`);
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
  'scripts/a218-task-net-material-demand-regression.mjs', 'scripts/helpers/regression-auth.mjs',
  'scripts/helpers/regression-owned-account-set-fixture.mjs',
  'backend/src/main/java/com/jdy/erp/production/application/ProductionKitQuery.java',
  'backend/src/main/java/com/jdy/erp/production/application/MaterialReturnAppService.java',
  'backend/src/main/java/com/jdy/erp/production/application/MaterialIssueAppService.java',
  'backend/src/main/java/com/jdy/erp/production/application/ProductionTaskAppService.java',
  'backend/src/main/java/com/jdy/erp/system/application/list/KitAnalysisListQueryAdapter.java',
  'backend/src/main/java/com/jdy/erp/system/application/list/ListQueryRequest.java',
  'backend/src/main/java/com/jdy/erp/system/application/list/ListQueryContractRegistry.java',
  'backend/src/main/java/com/jdy/erp/system/api/ListStubController.java',
  'backend/src/main/java/com/jdy/erp/system/application/list/ListStubStateGuard.java',
  'frontend/src/components/DataListPage.vue', 'frontend/src/components/list/useDataListDefinition.ts',
  'frontend/src/modules/production/kit-analysis/KitDemandSourcesDialog.vue',
  'frontend/src/services/listApi.ts'
];
async function sourcePins() { return Promise.all(sourcePaths.map(async file => ({ path: file, sha256: hash(await readFile(path.join(root, file))) }))); }
async function observe(fixture, stage) {
  const next = snapshot(fixture);
  receipts.push({ transport: 'observation', state: 'OBSERVED', stage, accountSetId: fixture.account.id, rows: next, registry: registry(fixture) });
  await persist(`${fixture.label}-observed-${stage}`); return next;
}
function unchangedRows(before, after, except) {
  assert.deepEqual(after.filter(row => !except(row)), before.filter(row => !except(row)), 'A218 unrelated complete rows changed');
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
        OR EXISTS(SELECT 1 FROM ${schema}.md_product) THEN RAISE EXCEPTION 'A218 product collision or namespace drift'; END IF; END $owned$;
      WITH inserted AS (INSERT INTO ${schema}.md_product(id,code,name,spec,unit,unit_id,category,product_category_id,default_warehouse_id,default_warehouse_code,default_workshop_id,is_purchase,is_inventory,is_produce,audit_status)
        SELECT v.id::uuid,v.code,v.name,'A218',u.code,u.id,c.name,c.id,${literal(fixture.warehouse.id)}::uuid,'CK-001',
          CASE WHEN v.produce THEN ${literal(fixture.workshop.id)}::uuid ELSE NULL END,NOT v.produce,TRUE,v.produce,'AUDITED'
        FROM (VALUES ${Object.values(fixture.products).map(product => `(${literal(product.id)},${literal(product.code)},${literal(product.name)},${product.produce})`).join(',')}) v(id,code,name,produce)
        CROSS JOIN ${schema}.md_unit u JOIN ${schema}.md_product_category c ON c.code=CASE WHEN v.produce THEN 'SEMI' ELSE 'RAW' END
        WHERE u.code='PCS' RETURNING *) SELECT jsonb_agg(to_jsonb(inserted) ORDER BY id) FROM inserted; COMMIT;`);
  } catch (error) { unknown = true; throw error; }
  receipts.push({ transport: 'sql', state: 'RECEIPT', kind: 'owned-products', rows: created }); await persist('products-receipt');
  let next = await observe(fixture, 'products-created'); noOtherChanges(fixture, next, ['md_product']); assert.deepEqual(next.md_product, created); assert.equal(created.length, 2);
  for (const product of Object.values(fixture.products)) { const row = created.find(row => row.id === product.id); assert.equal(row.code, product.code); assert.equal(row.audit_status, 'AUDITED'); assert.equal(row.is_produce, product.produce); assert.equal(row.is_purchase, !product.produce); }
  await confirm(fixture, next, 'products-created');
  const body = { expectedAccountSetId: fixture.account.id, lines: [['A', 10]].map(([key, qty]) => ({ productCode: fixture.products[key].code, warehouseCode: 'CK-001', qty, unitCost: 1, remark: run })) };
  const receipt = await api(fixture.admin, '/api/inventory/opening-stock', { method: 'PUT', body });
  next = await observe(fixture, 'opening-raw10'); noOtherChanges(fixture, next, ['inv_stock_opening', 'inv_stock_balance', 'inv_stock_txn']);
  assert.equal(receipt.data.ok, true); assert.equal(receipt.data.rows.length, 1);
  for (const table of ['inv_stock_opening', 'inv_stock_balance', 'inv_stock_txn']) assert.equal(next[table].length, 1);
  for (const [key, qty] of [['A', 10]]) {
    const product = fixture.products[key], opening = next.inv_stock_opening.find(row => row.product_id === product.id), balance = stock(next, product.id), txn = next.inv_stock_txn.find(row => row.product_id === product.id);
    for (const row of [opening, balance, txn]) { uuid(row.id); assert.equal(row.account_set_id, fixture.scopeId); assert.equal(row.warehouse_id, fixture.warehouse.id); }
    assert.equal(opening.qty, qty); assert.equal(opening.remark, run); assert.equal(opening.updated_by, fixture.admin.userId); assert(receipt.data.rows.some(row => row.id === opening.id));
    assert.equal(balance.qty_on_hand, qty); assert.equal(balance.qty_available, qty); assert.equal(balance.qty_reserved, 0); assert.equal(balance.version, 1);
    assert.equal(txn.source_bill_type, 'OPENING_STOCK'); assert.equal(txn.txn_type, 'OPENING_STOCK'); assert.equal(txn.source_bill_id, opening.id); assert.equal(txn.source_bill_line_id, opening.id);
    assert.equal(txn.qty_delta, qty); assert.equal(txn.qty_on_hand_after, qty); assert.equal(txn.posting_action, 'AUDIT'); assert.equal(txn.trace_quality, 'CONTROLLED');
  }
  await confirm(fixture, next, 'opening-raw10'); check(true, '仅自有账套两个物料；真实期初API建立原料10，成品未录期初');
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

async function createTask(fixture, key, qty) {
  const receipt = await api(fixture.admin, '/api/production/tasks', { method: 'POST', status: 201,
    body: { draftId: randomUUID(), bomCode: fixture.bom.code, warehouseCode: 'CK-001', qty, productLineRemark: `${run}-${key}` } });
  const before = fixture.expected, next = await observe(fixture, `task-${key}-created`), id = receipt.data.id; uuid(id);
  noOtherChanges(fixture, next, ['production_task', 'production_task_material_snapshot', 'document_number_sequence', 'sys_operation_log']);
  unchangedRows(before.production_task, next.production_task, row => row.id === id);
  unchangedRows(before.production_task_material_snapshot, next.production_task_material_snapshot, row => row.task_id === id);
  assert.equal(next.production_task.length, before.production_task.length + 1);
  const task = next.production_task.find(row => row.id === id);
  assert.equal(task.bill_no, receipt.data.billNo); assert.equal(task.qty, qty); assert.equal(task.status, 'DRAFT');
  assert.equal(task.product_id, fixture.products.main.id); assert.equal(task.bom_id, fixture.bom.id); assert.equal(task.warehouse_id, fixture.warehouse.id);
  assert.equal(task.issued_qty, 0); assert.equal(task.completed_qty, 0); assert.equal(task.source_kind, 'MANUAL');
  assert.equal(next.production_task_material_snapshot.length, before.production_task_material_snapshot.length + 1);
  const materials = next.production_task_material_snapshot.filter(row => row.task_id === id); assert.equal(materials.length, 1);
  const material = materials[0]; uuid(material.id); assert.equal(material.product_id, fixture.products.A.id); assert.equal(material.line_no, 1);
  assert.equal(material.required_qty, qty); assert.equal(material.unit_qty, 1); assert.equal(material.issued_qty, 0);
  assert.equal(material.issue_warehouse_id, fixture.warehouse.id); assert.equal(material.issue_warehouse_code_snapshot, fixture.warehouse.code);
  assertNumbering(fixture, next, { productionTask: [task.bill_no] });
  assertLogs(fixture, before.sys_operation_log, next.sys_operation_log, [logSpec('CREATE_TASK', 'production_task', id, task.bill_no, fixture.admin)]);
  await confirm(fixture, next, `task-${key}-created`);
  const value = { key, id, billNo: task.bill_no, qty, materialId: material.id };
  (fixture.tasks ||= []).push(value); return value;
}
async function auditTask(fixture, task) {
  const receipt = await api(fixture.admin, `/api/production/tasks/${task.billNo}/audit`, { method: 'POST' });
  const before = fixture.expected, next = await observe(fixture, `task-${task.key}-audited`);
  noOtherChanges(fixture, next, ['production_task', 'sys_operation_log']);
  unchangedRows(before.production_task, next.production_task, row => row.id === task.id);
  const old = before.production_task.find(row => row.id === task.id), current = next.production_task.find(row => row.id === task.id);
  sameFixed(old, current, ['status', 'close_status', 'frozen_status', 'version', 'updated_at']);
  assert.equal(current.version, old.version + 1); assert.equal(current.status, 'AUDITED'); assert.equal(current.close_status, 'OPEN'); assert.equal(current.frozen_status, 'NORMAL');
  assert.equal(receipt.data.id, task.id);
  assertLogs(fixture, before.sys_operation_log, next.sys_operation_log, [logSpec('AUDIT_TASK', 'production_task', task.id, task.billNo, fixture.admin)]);
  await confirm(fixture, next, `task-${task.key}-audited`);
}
function assertExecution(fixture, next, task, issued) {
  const before = fixture.expected;
  unchangedRows(before.production_task, next.production_task, row => row.id === task.id);
  const old = before.production_task.find(row => row.id === task.id), current = next.production_task.find(row => row.id === task.id);
  sameFixed(old, current, ['issued_qty', 'completed_qty', 'updated_at']);
  assert.equal(current.qty, task.qty); assert.equal(current.issued_qty, issued); assert.equal(current.completed_qty, 0);
  unchangedRows(before.production_task_material_snapshot, next.production_task_material_snapshot, row => row.id === task.materialId);
  const oldMaterial = before.production_task_material_snapshot.find(row => row.id === task.materialId), material = next.production_task_material_snapshot.find(row => row.id === task.materialId);
  sameFixed(oldMaterial, material, ['issued_qty']); assert.equal(material.issued_qty, issued); assert.equal(material.required_qty, task.qty);
}
function assertPosting(fixture, next, { bill, line, sourceType, txnType, action = 'AUDIT', delta }) {
  const before = fixture.expected, productId = fixture.products.A.id;
  unchangedRows(before.inv_stock_balance, next.inv_stock_balance, row => row.product_id === productId && row.warehouse_id === fixture.warehouse.id);
  const old = stock(before, productId), balance = stock(next, productId);
  assert.equal(next.inv_stock_balance.length, before.inv_stock_balance.length); uuid(balance.id);
  sameFixed(old, balance, ['qty_on_hand', 'qty_available', 'version', 'updated_at']);
  assert.equal(balance.product_id, productId); assert.equal(balance.warehouse_id, fixture.warehouse.id); assert.equal(balance.account_set_id, fixture.scopeId);
  assert.equal(balance.qty_on_hand, old.qty_on_hand + delta); assert.equal(balance.qty_available, balance.qty_on_hand); assert.equal(balance.qty_reserved, 0);
  assert.equal(balance.version, old.version + 1);
  for (const txn of before.inv_stock_txn) assert.deepEqual(next.inv_stock_txn.find(row => row.id === txn.id), txn);
  const added = next.inv_stock_txn.filter(row => !before.inv_stock_txn.some(oldTxn => oldTxn.id === row.id)); assert.equal(added.length, 1);
  const txn = added[0]; uuid(txn.id); assert.equal(next.inv_stock_txn.length, before.inv_stock_txn.length + 1);
  const values = { source_bill_type: sourceType, source_bill_id: bill.id, source_bill_no: bill.billNo,
    source_bill_line_id: line.id, txn_type: txnType, posting_action: action, trace_quality: 'EXACT',
    product_id: productId, warehouse_id: fixture.warehouse.id, account_set_id: fixture.scopeId,
    qty_delta: delta, qty_on_hand_after: balance.qty_on_hand };
  for (const [key, value] of Object.entries(values)) assert.equal(txn[key], value, `A218 posting ${key}`);
  const reversalId = action === 'REVERSE' ? before.inv_stock_txn.find(row => row.source_bill_type === sourceType && row.source_bill_line_id === line.id && row.posting_action === 'AUDIT')?.id : null;
  if (action === 'REVERSE') uuid(reversalId); assert.equal(txn.reversal_of_txn_id, reversalId);
  (result.postedTraces ||= []).push({ sourceType, action, billId: bill.id, lineId: line.id, txnId: txn.id,
    reversalOf: txn.reversal_of_txn_id, delta, onHand: balance.qty_on_hand, traceQuality: txn.trace_quality });
}
async function issueTask(fixture, task) {
  const receipt = await api(fixture.admin, '/api/production/material-issues/draft', { method: 'POST', status: 201,
    body: { sourceOrderNo: task.billNo, materialWarehouseCode: 'CK-001', lines: [
      { lineNo: 1, sourceLineNo: 1, productCode: fixture.products.A.code, warehouseCode: 'CK-001', qty: task.qty }
    ] } });
  let before = fixture.expected, next = await observe(fixture, `issue-${task.key}-saved`); uuid(receipt.data.id);
  noOtherChanges(fixture, next, ['production_material_issue', 'production_material_issue_line', 'document_number_sequence', 'sys_operation_log']);
  unchangedRows(before.production_material_issue, next.production_material_issue, row => row.id === receipt.data.id);
  unchangedRows(before.production_material_issue_line, next.production_material_issue_line, row => row.issue_id === receipt.data.id);
  assert.equal(next.production_material_issue.length, before.production_material_issue.length + 1);
  assert.equal(next.production_material_issue_line.length, before.production_material_issue_line.length + 1);
  const header = next.production_material_issue.find(row => row.id === receipt.data.id), line = next.production_material_issue_line.find(row => row.issue_id === receipt.data.id); uuid(line.id);
  assert.equal(header.bill_no, receipt.data.billNo); assert.equal(header.task_id, task.id); assert.equal(header.status, 'DRAFT');
  assert.equal(line.line_no, 1); assert.equal(line.product_id, fixture.products.A.id); assert.equal(line.warehouse_id, fixture.warehouse.id); assert.equal(line.qty, task.qty);
  assertNumbering(fixture, next, { materialIssue: [header.bill_no] });
  assertLogs(fixture, before.sys_operation_log, next.sys_operation_log, [logSpec('SAVE_ISSUE_DRAFT', 'production_material_issue', header.id, header.bill_no, fixture.admin)]);
  await confirm(fixture, next, `issue-${task.key}-saved`); const issue = { id: header.id, billNo: header.bill_no, lineId: line.id, taskId: task.id };
  const audit = await api(fixture.admin, `/api/production/material-issues/${header.bill_no}/audit`, { method: 'POST' });
  before = fixture.expected; next = await observe(fixture, `issue-${task.key}-audited`);
  noOtherChanges(fixture, next, ['production_material_issue', 'production_task', 'production_task_material_snapshot', 'inv_stock_balance', 'inv_stock_txn', 'sys_operation_log']);
  unchangedRows(before.production_material_issue, next.production_material_issue, row => row.id === header.id);
  const current = next.production_material_issue.find(row => row.id === header.id); sameFixed(header, current, ['status', 'updated_at']);
  assert.equal(current.status, 'AUDITED'); assert.equal(current.version, header.version); assert.equal(audit.data.id, header.id);
  assertExecution(fixture, next, task, task.qty);
  assertPosting(fixture, next, { bill: issue, line, sourceType: 'PRODUCTION_MATERIAL_ISSUE', txnType: 'PRODUCTION_ISSUE', delta: -task.qty });
  assertLogs(fixture, before.sys_operation_log, next.sys_operation_log, [logSpec('AUDIT_ISSUE', 'production_material_issue', header.id, header.bill_no, fixture.admin)]);
  await confirm(fixture, next, `issue-${task.key}-audited`); (fixture.issues ||= []).push(issue);
  check(true, `真实任务${task.key}领料${task.qty}审核，净已领/原仓余额与完整EXACT来源流水一致`); return issue;
}
async function returnTwo(fixture, task, issue, key) {
  const receipt = await api(fixture.admin, '/api/production/material-returns/draft', { method: 'POST', status: 201,
    body: { sourceOrderNo: issue.billNo, billDate, remark: `${run}-${key}`, lines: [
      { sourceIssueLineId: issue.lineId, productCode: fixture.products.A.code, warehouseCode: 'CK-001', qty: 2, lineRemark: run }
    ] } });
  const before = fixture.expected; uuid(receipt.data.id);
  fixture.returnObservation = { state: 'OBSERVED_NOT_VALIDATED', id: receipt.data.id, billNo: receipt.data.billNo, receiptSha256: hash(canonical(receipt)) };
  await persist(`return-${key}-response-identity`);
  const next = await observe(fixture, `return-${key}-saved`);
  noOtherChanges(fixture, next, ['production_material_return', 'production_material_return_line', 'document_number_sequence', 'sys_operation_log']);
  unchangedRows(before.production_material_return, next.production_material_return, row => row.id === receipt.data.id);
  unchangedRows(before.production_material_return_line, next.production_material_return_line, row => row.return_id === receipt.data.id);
  assert.equal(next.production_material_return.length, before.production_material_return.length + 1);
  assert.equal(next.production_material_return_line.length, before.production_material_return_line.length + 1);
  const header = next.production_material_return.find(row => row.id === receipt.data.id), line = next.production_material_return_line.find(row => row.return_id === receipt.data.id);
  const source = before.production_material_issue_line.find(row => row.id === issue.lineId), product = before.md_product.find(row => row.id === source.product_id); uuid(line.id);
  assert.equal(header.bill_no, receipt.data.billNo); assert.equal(header.source_issue_id, issue.id); assert.equal(header.status, 'DRAFT');
  assert.equal(header.version, Number(receipt.data.version)); assert.equal(header.bill_date, billDate);
  const fields = { line_no: 1, source_issue_line_id: source.id, source_line_no: source.line_no, product_id: source.product_id,
    warehouse_id: source.warehouse_id, product_code_snapshot: source.product_code_snapshot ?? product.code,
    product_name_snapshot: source.product_name_snapshot ?? product.name, product_spec_snapshot: source.product_spec_snapshot ?? product.spec ?? '',
    product_unit_snapshot: source.product_unit_snapshot ?? product.unit, warehouse_code_snapshot: fixture.warehouse.code,
    issue_qty_snapshot: task.qty, qty: 2, unit_price: source.unit_price };
  for (const [field, value] of Object.entries(fields)) assert.equal(line[field], value, `A218 return ${field}`);
  assert.equal(line.amount, Number((2 * source.unit_price).toFixed(2)));
  assertNumbering(fixture, next, { materialReturn: [header.bill_no] });
  assertLogs(fixture, before.sys_operation_log, next.sys_operation_log, [logSpec('SAVE_MATERIAL_RETURN_DRAFT', 'production_material_return', header.id, header.bill_no, fixture.admin)]);
  const returned = { id: header.id, billNo: header.bill_no, lineId: line.id, key, taskId: task.id };
  fixture.returnObservation = { ...fixture.returnObservation, state: 'VALIDATED', lineId: line.id };
  await confirm(fixture, next, `return-${key}-saved`); (fixture.returns ||= []).push(returned);
  await returnPosting(fixture, task, returned, 'AUDIT'); return returned;
}
async function returnPosting(fixture, task, returned, action) {
  const audited = action === 'AUDIT', before = fixture.expected;
  const receipt = await api(fixture.admin, `/api/production/material-returns/${returned.billNo}/${audited ? 'audit' : 'reverse'}`, { method: 'POST' });
  const next = await observe(fixture, `return-${returned.key}-${action.toLowerCase()}`);
  noOtherChanges(fixture, next, ['production_material_return', 'production_task', 'production_task_material_snapshot', 'inv_stock_balance', 'inv_stock_txn', 'sys_operation_log']);
  unchangedRows(before.production_material_return, next.production_material_return, row => row.id === returned.id);
  const old = before.production_material_return.find(row => row.id === returned.id), current = next.production_material_return.find(row => row.id === returned.id);
  const line = before.production_material_return_line.find(row => row.id === returned.lineId);
  sameFixed(old, current, ['status', 'version', 'updated_at', audited ? 'audited_at' : 'reversed_at']);
  assert.equal(current.version, old.version + 1); assert.equal(Number(receipt.data.version), current.version);
  assert.equal(current.status, audited ? 'AUDITED' : 'DRAFT'); assert.equal(receipt.data.id, current.id);
  assert(Number.isFinite(Date.parse(current[audited ? 'audited_at' : 'reversed_at'])));
  assertExecution(fixture, next, task, audited ? task.qty - 2 : task.qty);
  assertPosting(fixture, next, { bill: returned, line, sourceType: 'PRODUCTION_MATERIAL_RETURN',
    txnType: audited ? 'PRODUCTION_RETURN' : 'PRODUCTION_RETURN_REVERSE', action, delta: audited ? 2 : -2 });
  assertLogs(fixture, before.sys_operation_log, next.sys_operation_log,
    [logSpec(audited ? 'AUDIT_MATERIAL_RETURN' : 'REVERSE_MATERIAL_RETURN', 'production_material_return', current.id, current.bill_no, fixture.admin)]);
  await confirm(fixture, next, `return-${returned.key}-${action.toLowerCase()}`);
  check(true, `真实退料${returned.key}${audited ? '审核' : '反审核'}：原仓${audited ? '增加' : '扣回'}2，冻结来源净已领及EXACT正反流水一致`);
}
const listPath = '/api/lists/kit-analysis-list';
const quantityFields = ['requiredQty', 'netIssuedQty', 'unissuedQty', 'availableQty', 'shortageQty'];
const groupId = fixture => `TASK:${fixture.products.A.id}:${fixture.warehouse.id}`;
const modeResponse = mode => url => url.searchParams.get('analysisMode') === mode && url.searchParams.get('view') !== 'detail';
function listUrl({ analysisMode = 'TASK', view = 'header', keyword = '', pageNumber = 1, pageSize = 100, columnFilters } = {}) {
  const query = new URLSearchParams({ analysisMode, view, keyword, page: String(pageNumber), pageSize: String(pageSize) });
  if (columnFilters) query.set('columnFilters', JSON.stringify(columnFilters)); return `${listPath}?${query}`;
}
function assertQuantity(row, field, expected) {
  assert.equal(typeof row[field], 'string', `A218 ${field} must be an exact decimal string`);
  assert.match(row[field], /^-?\d+(?:\.\d+)?$/, `A218 decimal ${field}`); assert.equal(Number(row[field]), expected, `A218 ${field}`);
}
function assertHeader(fixture, data, expected) {
  assert.equal(data.total, 1); assert.equal(data.rows.length, 1);
  const row = data.rows[0]; assert.equal(row.id, groupId(fixture)); assert.equal(row.groupId, groupId(fixture));
  for (const field of quantityFields) assertQuantity(row, field, expected[field]);
  assert.equal(Number(row.taskCount), fixture.tasks.length); assert.equal(Number(row.sourceCount), fixture.tasks.length);
  assert.equal(row.status, expected.shortageQty > 0 ? '缺料' : '齐套');
  return row;
}
async function readonly(fixture, stage, work) {
  await drainClients(); const before = await observe(fixture, `${stage}-readonly-before`), beforeRegistry = registry(fixture);
  assert.deepEqual(before, fixture.expected); const firstReceipt = receipts.length;
  const value = await work(); await drainClients(); const after = await observe(fixture, `${stage}-readonly-after`);
  assert.deepEqual(after, before, `A218 ${stage} read changed complete business rows`); assert.deepEqual(registry(fixture), beforeRegistry);
  assert(!receipts.slice(firstReceipt).some(receipt => receipt.state === 'INTENT' && !['GET', 'HEAD', 'OPTIONS'].includes(receipt.method)), `A218 ${stage} unexpected write request`);
  (result.readonlyChecks ||= []).push({ stage, beforeSha256: hash(canonical(before)), afterSha256: hash(canonical(after)), equal: true });
  check(true, `${stage}读取前后20表完整业务行及账套注册记录不变`); return value;
}
function assertSource(fixture, row) {
  const source = fixture.expected.production_task_material_snapshot.find(value => value.id === row.id); assert(source, 'A218 unknown frozen source identity');
  const task = fixture.tasks.find(value => value.id === source.task_id); assert(task);
  assert.equal(row.taskId, task.id); assert.equal(row.taskNo, task.billNo); assert.equal(Number(row.sourceLineNo), source.line_no);
  assert.equal(row.groupId, groupId(fixture)); assert.equal(row.sourceKind, 'MANUAL');
  for (const field of ['planNo', 'planId']) assert([null, ''].includes(row[field]), `A218 manual ${field}`);
  assertQuantity(row, 'requiredQty', source.required_qty); assertQuantity(row, 'netIssuedQty', source.issued_qty);
  assertQuantity(row, 'unissuedQty', source.required_qty - source.issued_qty);
  for (const field of ['availableQty', 'shortageQty']) assert.equal(Object.hasOwn(row, field), false, 'A218 sources cannot allocate stock/shortage');
}
async function queryFacts(fixture, label, expected) {
  return readonly(fixture, `${label}-API`, async () => {
    const receipt = await api(fixture.admin, listUrl()), header = assertHeader(fixture, receipt.data, expected);
    const filtered = await api(fixture.admin, listUrl({ keyword: fixture.tasks[0].billNo, pageSize: 1 }));
    assert.deepEqual(assertHeader(fixture, filtered.data, expected), header, 'A218 keyword reduced aggregated demand');
    const sources = [];
    for (let pageNumber = 1; pageNumber <= fixture.tasks.length; pageNumber++) {
      const part = await api(fixture.admin, listUrl({ view: 'detail', pageNumber, pageSize: 1,
        columnFilters: { groupId: { operator: '等于', value: groupId(fixture) } } }));
      assert.equal(part.data.total, fixture.tasks.length); assert.equal(part.data.page, pageNumber); assert.equal(part.data.pageSize, 1);
      assert.equal(part.data.rows.length, 1); assertSource(fixture, part.data.rows[0]); sources.push(part.data.rows[0]);
    }
    assert.equal(new Set(sources.map(row => row.id)).size, fixture.tasks.length);
    assert.deepEqual(sources.map(row => row.id).sort(), fixture.tasks.map(task => task.materialId).sort());
    for (const field of ['requiredQty', 'netIssuedQty', 'unissuedQty']) assert.equal(sources.reduce((sum, row) => sum + Number(row[field]), 0), expected[field]);
    const outside = await api(fixture.admin, listUrl({ view: 'detail', pageNumber: fixture.tasks.length + 1, pageSize: 1,
      columnFilters: { groupId: { operator: '等于', value: groupId(fixture) } } }));
    assert.equal(outside.data.total, fixture.tasks.length); assert.deepEqual(outside.data.rows, []);
    (result.quantityStates ||= []).push({ label, groupId: groupId(fixture), expected, actual: header,
      sourceIds: sources.map(row => row.id), sourceRows: sources, stock: stock(fixture.expected, fixture.products.A.id), capturedAt: new Date().toISOString() });
    check(true, `${label}真实TASK汇总、按任务关键词筛选、逐页来源数量一致，库存只在汇总比较一次`);
    return header;
  });
}
async function browserSetup(fixture) {
  browser = await chromium.launch({ headless: true }); context = await browser.newContext({ viewport: { width: 1920, height: 1080 } }); await trackBrowser(context, fixture.admin);
  const cookie = cookies.get(fixture.admin), equal = cookie.indexOf('='); assert(equal > 0);
  await context.addCookies([{ name: cookie.slice(0, equal), value: cookie.slice(equal + 1), url: frontend }]);
  page = await context.newPage(); page.setDefaultTimeout(20000); page.setDefaultNavigationTimeout(20000); await page.goto(frontend, { waitUntil: 'domcontentloaded' });
  await page.getByTestId('module-生产管理').hover();
  const receipt = await browserRead(listPath, () => page.getByTestId('query-kit-analysis-list').click(), { predicate: modeResponse('TASK') });
  await page.getByTestId('list-page-kit-analysis-list').waitFor(); return receipt;
}
const panel = () => page.getByTestId('list-page-kit-analysis-list');
function materialRow(fixture) { return panel().locator('tbody tr').filter({ hasText: fixture.products.A.code }); }
async function assertPageFacts(fixture, expected) {
  const row = materialRow(fixture); await row.waitFor(); assert.equal(await row.count(), 1);
  assert.equal(await page.getByTestId('kit-mode-task').getAttribute('aria-pressed'), 'true');
  for (const field of quantityFields) {
    const cell = row.getByTestId(`kit-quantity-${field}`); await cell.waitFor();
    assert.equal(Number((await cell.innerText()).trim().replaceAll(',', '')), expected[field], `A218 visible ${field}`);
  }
  assert((await row.innerText()).includes(expected.shortageQty > 0 ? '缺料' : '齐套'));
  const scope = await page.getByTestId('kit-analysis-scope').innerText();
  assert(scope.includes('已审核') && scope.includes('未关闭') && scope.includes('未冻结'));
  assert(/不.{0,4}预留|不.{0,4}占用/.test(scope), 'A218 scope must explain no stock reservation');
  assert(!(await panel().locator('thead').innerText()).includes('计划需求数量'), 'A218 stale PLAN columns');
}
async function refreshPage(fixture, expected, label) {
  return readonly(fixture, `${label}-页面刷新`, async () => {
    const receipt = await browserRead(listPath, () => page.getByTestId('list-refresh-stock').click(), { predicate: modeResponse('TASK') });
    assertHeader(fixture, receipt.data, expected); await assertPageFacts(fixture, expected);
    check(true, `${label}页面刷新显示最新冻结需求/净已领/净未领/可用库存/缺料，与API一致`); return receipt;
  });
}
async function sourceDialog(fixture, expected) {
  await readonly(fixture, '来源弹窗分页', async () => {
    const receipt = await browserRead(listPath, () => materialRow(fixture).getByTestId('kit-demand-sources-open').click(),
      { predicate: url => url.searchParams.get('view') === 'detail' && url.searchParams.get('analysisMode') === 'TASK' });
    assert.equal(receipt.data.total, fixture.tasks.length); receipt.data.rows.forEach(row => assertSource(fixture, row));
    const dialog = page.getByTestId('kit-demand-sources-dialog'); await dialog.waitFor();
    const headers = await page.getByTestId('kit-demand-sources-table').locator('thead').innerText();
    assert(headers.includes('任务') && headers.includes('计划') && headers.includes('行号'));
    assert(!headers.includes('可用库存') && !headers.includes('缺料'), 'A218 source table must not allocate stock');
    const first = await browserRead(listPath, () => page.getByTestId('kit-demand-sources-page-size').selectOption('1'),
      { predicate: url => url.searchParams.get('view') === 'detail' && url.searchParams.get('pageSize') === '1' && url.searchParams.get('page') === '1' });
    const sourceRows = [];
    for (let index = 0; index < fixture.tasks.length; index++) {
      const data = index === 0 ? first.data : (await browserRead(listPath, () => page.getByTestId('kit-demand-sources-next').click(),
        { predicate: url => url.searchParams.get('view') === 'detail' && url.searchParams.get('page') === String(index + 1) })).data;
      assert.equal(data.total, fixture.tasks.length); assert.equal(data.rows.length, 1); const source = data.rows[0]; assertSource(fixture, source); sourceRows.push(source);
      const row = dialog.locator(`[data-source-id="${source.id}"]`); await row.waitFor();
      assert((await row.innerText()).includes(source.taskNo));
      for (const field of ['requiredQty', 'netIssuedQty', 'unissuedQty']) assert.equal(Number((await row.getByTestId(`kit-source-quantity-${field}`).innerText()).trim().replaceAll(',', '')), Number(source[field]));
      assert((await page.getByTestId('kit-demand-sources-page').innerText()).includes(String(index + 1)));
      if (Number(source.unissuedQty) > 0) await capture(page, 'task-demand-source-page', source.id);
    }
    assert.equal(new Set(sourceRows.map(row => row.id)).size, fixture.tasks.length); assert.equal(await page.getByTestId('kit-demand-sources-next').isDisabled(), true);
    for (const field of ['requiredQty', 'netIssuedQty', 'unissuedQty']) assert.equal(sourceRows.reduce((sum, row) => sum + Number(row[field]), 0), expected[field]);
    assert(result.artifacts.some(artifact => artifact.name === 'task-demand-source-page')); await page.getByTestId('kit-demand-sources-close').click(); await dialog.waitFor({ state: 'hidden' });
    check(true, '真实来源弹窗每页1行并翻页，不同冻结UUID/任务/分录与三项需求一致，不分配库存与缺料');
  });
}
async function queryPage(keyword) {
  await panel().getByTestId('list-keyword').fill(keyword);
  return browserRead(listPath, () => panel().getByTestId('list-query').click(), { predicate: modeResponse('TASK') });
}
async function pageStates(fixture, expected) {
  await readonly(fixture, '错误空态与模式快切', async () => {
    const routePattern = '**/api/lists/kit-analysis-list?**';
    const failureRoute = async route => {
      const url = new URL(route.request().url());
      if (route.request().method() === 'GET' && modeResponse('TASK')(url)) {
        await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ message: 'A218 controlled read failure' }) });
      } else await route.fallback();
    };
    await page.route(routePattern, failureRoute);
    try {
      await browserRead(listPath, () => page.getByTestId('list-refresh-stock').click(), { status: 503, predicate: modeResponse('TASK') });
      await page.getByTestId('list-error-state').waitFor(); assert.equal(await materialRow(fixture).count(), 0);
      assert.equal(await panel().getByTestId('kit-demand-sources-open').count(), 0);
    } finally { await page.unroute(routePattern, failureRoute); }
    const restored = await browserRead(listPath, () => page.getByTestId('list-refresh-stock').click(), { predicate: modeResponse('TASK') });
    assertHeader(fixture, restored.data, expected); await assertPageFacts(fixture, expected);
    const empty = await queryPage(`${run}-NO-SUCH-SOURCE`); assert.equal(empty.data.total, 0); assert.deepEqual(empty.data.rows, []);
    await page.getByTestId('list-empty-state').waitFor(); assert.equal(await materialRow(fixture).count(), 0);
    const recovered = await queryPage(''); assertHeader(fixture, recovered.data, expected); await assertPageFacts(fixture, expected);
    const plan = await browserRead(listPath, () => page.getByTestId('kit-mode-plan').click(), { predicate: modeResponse('PLAN') });
    assert.equal(plan.data.total, 0); assert.deepEqual(plan.data.rows, []); await page.getByTestId('list-empty-state').waitFor();
    assert.equal(await page.getByTestId('kit-mode-plan').getAttribute('aria-pressed'), 'true');
    assert.equal(await panel().getByTestId('kit-demand-sources-open').count(), 0);
    assert.equal(await panel().getByTestId('kit-quantity-netIssuedQty').count(), 0);
    // Hold one real TASK GET after its backend read. PLAN must remain visible when this older response finally arrives.
    let release, markReady, delayedError, wasHeld = false;
    const releasePromise = new Promise(resolve => { release = resolve; });
    const ready = new Promise(resolve => { markReady = resolve; });
    const delayedRoute = async route => {
      const url = new URL(route.request().url());
      if (wasHeld || route.request().method() !== 'GET' || !modeResponse('TASK')(url)) { await route.fallback(); return; }
      wasHeld = true;
      try {
        const response = await route.fetch(), body = await response.body();
        assert.equal(response.status(), 200); assertHeader(fixture, JSON.parse(body.toString('utf8')), expected);
        receipts.push({ transport: 'controlled-read-delay', state: 'RECEIPT', method: 'GET', url: url.toString(), status: response.status(), text: body.toString('utf8') });
        await persist('delayed-task-read'); markReady(); await releasePromise; await route.fulfill({ response, body });
      } catch (error) { delayedError = error; markReady(); await route.abort().catch(() => {}); }
    };
    await page.route(routePattern, delayedRoute);
    const watchdog = setTimeout(() => { delayedError ||= new Error('A218 controlled delayed read deadline'); markReady(); release(); }, 15000);
    let oldTaskRead;
    try {
      oldTaskRead = browserRead(listPath, () => page.getByTestId('kit-mode-task').click(), { predicate: modeResponse('TASK') }); oldTaskRead.catch(() => {});
      await ready; if (delayedError) throw delayedError;
      const planResponse = page.waitForResponse(response => response.request().method() === 'GET' && new URL(response.url()).pathname === listPath && modeResponse('PLAN')(new URL(response.url())));
      await page.getByTestId('kit-mode-plan').click(); const freshPlan = await planResponse;
      assert.equal(freshPlan.status(), 200); assert.equal(await freshPlan.finished(), null);
      const planText = await freshPlan.text(), planData = JSON.parse(planText); assert.deepEqual(planData.rows, []);
      receipts.push({ transport: 'browser-read', state: 'RECEIPT', method: 'GET', pathname: listPath, url: freshPlan.url(), status: freshPlan.status(), text: planText, data: planData });
      await persist('mode-switch-plan-read');
      await page.getByTestId('list-empty-state').waitFor(); release(); await oldTaskRead; if (delayedError) throw delayedError;
      assert.equal(await page.getByTestId('kit-mode-plan').getAttribute('aria-pressed'), 'true');
      await page.getByTestId('list-empty-state').waitFor(); assert.equal(await materialRow(fixture).count(), 0);
      assert.equal(await panel().getByTestId('kit-quantity-netIssuedQty').count(), 0);
    } finally { release(); clearTimeout(watchdog); await page.unroute(routePattern, delayedRoute); if (oldTaskRead) await oldTaskRead.catch(() => {}); }
    const task = await browserRead(listPath, () => page.getByTestId('kit-mode-task').click(), { predicate: modeResponse('TASK') });
    assertHeader(fixture, task.data, expected); await assertPageFacts(fixture, expected);
    check(true, '受控GET错误、关键词空态、PLAN空态和TASK慢响应快切均不残留旧行，恢复TASK读取最新真实数量');
  });
}

let failure = null;
try {
  await mkdir(artifactDir, { recursive: true, mode: 0o700 }); result.sourcePins = await sourcePins();
  protectedBefore = protectedSnapshot(); publicLogBaseline = jsonSql(tableRowsSql('public', 'sys_operation_log')); await persist('planned');
  const fixture = await createFixture('main'); await initialize(fixture, false); await seedProductsAndOpening(fixture);
  phase = 'bom-two-task-setup'; fixture.bom = await bom(fixture, 'MAIN', 'main', [{ materialCode: fixture.products.A.code, qty: 1, issueWarehouseCode: 'CK-001' }]);
  const first = await createTask(fixture, 'first', 5), second = await createTask(fixture, 'second', 5);
  await auditTask(fixture, first); await auditTask(fixture, second);
  const initial = { requiredQty: 10, netIssuedQty: 0, unissuedQty: 10, availableQty: 10, shortageQty: 0 };
  await queryFacts(fixture, '两任务冻结总需求10', initial);
  phase = 'fully-issued-zero-demand'; const firstIssue = await issueTask(fixture, first); await issueTask(fixture, second);
  const fullyIssued = { requiredQty: 10, netIssuedQty: 10, unissuedQty: 0, availableQty: 0, shortageQty: 0 };
  await queryFacts(fixture, '领完10保留净未领零行', fullyIssued);
  await readonly(fixture, '默认TASK与全领零需求页面', async () => {
    const receipt = await browserSetup(fixture); assertHeader(fixture, receipt.data, fullyIssued); await assertPageFacts(fixture, fullyIssued);
    await capture(page, 'fully-issued-zero-demand');
    check(true, '真实齐套页面默认任务净未领，全领后库存0/净未领0/缺料0且保留该物料仓库行');
    const empty = await browserRead(listPath, () => page.getByTestId('kit-only-shortage').check(), { predicate: modeResponse('TASK') });
    assert.equal(empty.data.total, 0); assert.deepEqual(empty.data.rows, []); await page.getByTestId('list-empty-state').waitFor();
    const restored = await browserRead(listPath, () => page.getByTestId('kit-only-shortage').uncheck(), { predicate: modeResponse('TASK') });
    assertHeader(fixture, restored.data, fullyIssued); await assertPageFacts(fixture, fullyIssued);
    check(true, '只看缺料排除真实零缺料行，取消筛选恢复完整零需求行');
  });
  phase = 'return-and-source-trace'; const firstReturn = await returnTwo(fixture, first, firstIssue, 'first');
  const returned = { requiredQty: 10, netIssuedQty: 8, unissuedQty: 2, availableQty: 2, shortageQty: 0 };
  await queryFacts(fixture, '退料2净未领增加且原仓可用2', returned); await refreshPage(fixture, returned, '退料2后');
  await capture(page, 'returned-two-current-stock'); await sourceDialog(fixture, returned);
  phase = 'return-reversal'; await returnPosting(fixture, first, firstReturn, 'REVERSE');
  await queryFacts(fixture, '退料反审恢复全领零需求', fullyIssued); await refreshPage(fixture, fullyIssued, '退料反审后');
  phase = 'other-task-consumes-returned-stock'; await returnTwo(fixture, first, firstIssue, 'second');
  const third = await createTask(fixture, 'third', 2); await auditTask(fixture, third); await issueTask(fixture, third);
  const shortage = { requiredQty: 12, netIssuedQty: 10, unissuedQty: 2, availableQty: 0, shortageQty: 2 };
  await queryFacts(fixture, '另一真实任务领走退料库存后缺2', shortage); await refreshPage(fixture, shortage, '第三任务实际领2后');
  await capture(page, 'current-stock-shortage-two');
  phase = 'readonly-mode-and-state'; await pageStates(fixture, shortage);
  await readonly(fixture, '缺省PLAN兼容', async () => {
    const explicit = await api(fixture.admin, listUrl({ analysisMode: 'PLAN' }));
    const implicit = await api(fixture.admin, `${listPath}?view=header&page=1&pageSize=100&keyword=`);
    assert.equal(explicit.data.total, 0); assert.deepEqual(explicit.data.rows, []); assert.deepEqual(implicit.data, explicit.data);
    check(true, '当前账套无计划时显式PLAN及缺省PLAN均为空，独立TASK需求不会混入PLAN');
  });
  assert.equal(result.postedTraces.length, 6); assert.equal(fixture.expected.inv_stock_txn.length, 7);
  assert.equal(result.screenshots.length, 4); assert.equal(fixture.expected.production_task.length, 3); assert.equal(fixture.expected.production_completion.length, 0);
  assert.equal(fixture.expected.production_material_issue.length, 3); assert.equal(fixture.expected.production_material_return.length, 2);
  assert.equal(fixture.expected.production_material_return.find(row => row.id === firstReturn.id).status, 'DRAFT');
  assert.equal(fixture.expected.production_material_return.filter(row => row.status === 'AUDITED').length, 1);
  assert.equal(stock(fixture.expected, fixture.products.A.id).qty_on_hand, 0); assert.equal(fixture.expected.inv_stock_balance.length, 1);
  result.businessFacts = { accountSetId: fixture.account.id, scopeId: fixture.scopeId, schema: fixture.account.schemaName,
    tasks: fixture.tasks, issues: fixture.issues, returns: fixture.returns,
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
  if (failure) result.failure = { phase: privateFailure?.phase || phase, kind: failure.name || 'Error', message: 'A218 failed; see protected recovery evidence' };
  const resultBytes = JSON.stringify(result, null, 2) + '\n'; await writeFile(durableResultPath, resultBytes, { flag: 'wx', mode: 0o600 }); await writeFile(resultPath, resultBytes, { mode: 0o600 });
}
console.log(JSON.stringify({ ok: result.ok, assertions: result.assertions.length, screenshots: result.screenshots, cleanup: result.cleanup.map(item => ({ label: item.label, ok: item.ok, errors: item.errors })), resultPath }, null, 2));
if (!result.ok) process.exitCode = 1;
