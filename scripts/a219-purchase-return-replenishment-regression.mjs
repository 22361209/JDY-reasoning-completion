#!/usr/bin/env node
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { createIsolatedAdminSessionFixture } from './helpers/regression-auth.mjs';
import { saveDocument, auditDocument, openRiskyActionDialog, confirmRiskyAction } from './helpers/document-actions.mjs';
import { createOwnedAccountSetFixture } from './helpers/regression-owned-account-set-fixture.mjs';

// Run only through run-regression-tier: it supplies the controlled SQL capability,
// run-owned identity ledger, request fences and parent environment invariants.
const root = path.resolve(import.meta.dirname, '..');
const apiBase = 'http://127.0.0.1:8080', frontend = 'http://127.0.0.1:5173/';
const token = randomBytes(8).toString('hex'), run = `A219-${token}`;
const artifactDir = path.join(root, 'verification/a219', token);
const privateDirectory = path.join(tmpdir(), `jdy-a219-${token}`);
const resultPath = path.join(root, 'verification/a219-purchase-return-replenishment-regression.json');
const durableResultPath = path.join(artifactDir, 'result.json');
const businessTables = ['inv_stock_txn', 'inv_stock_opening', 'inv_stock_balance', 'purchase_return_line', 'purchase_return',
  'purchase_in_line', 'purchase_in', 'purchase_order_line', 'purchase_order', 'ap_payable', 'md_product', 'md_supplier', 'document_number_sequence', 'sys_operation_log'];
const snapshotTables = [...businessTables];
const inventoryTables = businessTables.filter(table => table !== 'sys_operation_log');
const fixtures = [], actors = [], cookies = new Map(), actorProfiles = new Map(), requests = new Set(), browserRequests = new Map();
let browser, context, page, protectedBefore, publicLogBaseline, recoveryIndex = 0, phase = 'prepare';
let unknown = false, recoveryFailed = false, clientsClosed = false, privateFailure = null;
const receipts = [];
const result = { ok: false, run, token, startedAt: new Date().toISOString(), assertions: [], artifacts: [], screenshots: [], cleanup: [],
  coverageDependencies: ['Backend targeted integration owns over-receipt, red/reverse, repeated products/multiple orders, source lifecycle, concurrency, tenant/permission and actual V129-to-V130 preservation. This browser script owns real original-order replenishment and explicit historical review UI.'],
  limits: ['Only one a219_main run-owned schema; one supplier and one PURCHASE+INVENTORY product. Stock comes only from real purchase APIs. Two separate source chains share the product to prove UUID/source attribution.',
    'The legacy fixture is a controlled simulation, not a real migration: a complete locked CAS changes only return replenishment_basis and original-order received_qty/in_status. No historical stock, finance or source fact is rewritten.',
    'Unknown writes, incomplete receipts, unconfirmed lifecycle, full-row drift or failed client/fence closure retain the fixture; no retry, stock correction, lock override or broad deletion.'],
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
  assert(Buffer.byteLength(statement, 'utf8') < 120 * 1024, 'A219 controlled SQL exceeds UTF8 limit');
  try { return execFileSync('docker', ['exec', '-i', 'jdy-erp-postgres', 'psql', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-U', 'jdy', '-d', 'jdy_erp', '-c', statement],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 32 * 1024 * 1024 }).trim(); }
  catch (error) { rememberFailure(error); throw new Error('A219 controlled SQL failed; see private recovery'); }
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
  assert.deepEqual(observed, protectedBefore, 'A219 changed original inventory/numbering/role state');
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
      assert(cookies.get(actor), 'A219 requires an explicit owned session');
      response = await fetch(`${apiBase}${pathname}`, { method, headers: { Cookie: cookies.get(actor), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(30000), redirect: 'error' });
      text = await response.text();
    } catch (error) { if (write) unknown = true; throw error; }
    if (write && response.status >= 500) unknown = true;
    try { data = text ? JSON.parse(text) : {}; } catch (error) { parseError = String(error.message); if (write) unknown = true; }
    const receipt = { ...intent, state: 'RECEIPT', status: response.status, text, data, parseError };
    receipts.push(receipt); await persist('api-receipt');
    assert.equal(parseError, undefined, 'A219 response is not valid JSON; raw response retained');
    assert.equal(response.status, status, `A219 ${method} ${pathname} status`); return receipt;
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
          assert.equal(parseError, undefined, 'A219 browser write returned invalid JSON; raw response retained');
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
    if (Date.now() >= deadline) { unknown = true; throw new Error('A219 request/body drain deadline'); }
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  for (const item of browserRequests.values()) if (item.write) {
    assert(!item.failed && item.body, 'A219 browser write lacks complete response'); await item.body;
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
async function capture(targetPage, name, fixture, order, expected, sourceRowId = null) {
  await orderFacts(fixture, order, `${name}-截图同态`, expected);
  const state = result.quantityStates.at(-1);
  assert.equal(state.orderId, order.id);
  assert.equal(state.snapshotSha256, hash(canonical(fixture.expected)));
  const before = await observe(fixture, `${name}-capture-before`);
  assert.deepEqual(before, fixture.expected);
  const file = path.join(artifactDir, `${name}.png`), dom = path.join(artifactDir, `${name}-dom.txt`);
  await targetPage.screenshot({ path: file, fullPage: true });
  let domText = await targetPage.getByTestId('content-area').ariaSnapshot();
  for (const id of ['purchase-in-source-selector-dialog', 'purchase-return-replenishment-dialog']) {
    const dialog = targetPage.getByTestId(id); if (await dialog.isVisible()) domText += `\n${id}:\n${await dialog.ariaSnapshot()}`;
  }
  await writeFile(dom, domText, { flag: 'wx', mode: 0o600 });
  const bytes = await readFile(file); result.screenshots.push(path.relative(root, file));
  result.artifacts.push({ name, path: path.relative(root, file), sha256: hash(bytes), dom: path.relative(root, dom), domSha256: hash(await readFile(dom)),
    width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), capturedAt: new Date().toISOString(), token,
    quantityState: state.label, orderId: state.orderId, snapshotSha256: state.snapshotSha256, sourceRowId });
  const after = await observe(fixture, `${name}-capture-after`);
  assert.deepEqual(after, before, 'A219 screenshot must bind the same complete business state');
}
async function activation(actor, fixture) {
  const value = (await api(actor, '/api/inventory/opening-stock')).data.activation;
  assert.equal(value.accountSetId, fixture.account.id); assert.equal(value.accountSetCode, fixture.account.code); return value;
}
function assertOpen(value) { assert.equal(value.state, 'OPEN'); assert.equal(value.lockedAt, null); assert.equal(value.lockReason, null); }
function assertLogs(fixture, before, after, additions) {
  const byId = new Map(after.map(row => [row.id, row]));
  for (const row of before) assert.deepEqual(byId.get(row.id), row, 'A219 previously confirmed log changed');
  const added = after.filter(row => !before.some(old => old.id === row.id)); assert.equal(added.length, additions.length, 'A219 unexpected log count');
  const remaining = [...added];
  for (const expected of additions) {
    const matches = remaining.filter(row => row.action_code === expected.action && row.target_id === expected.targetId);
    assert.equal(matches.length, 1, 'A219 exact audit provenance missing'); const row = matches[0]; uuid(row.id);
    assert.equal(row.success, true); assert.equal(row.account_set_id, fixture.account.id); assert.equal(row.account_set_code, fixture.account.code);
    assert.equal(row.account_set_name, fixture.account.name); assert(Number.isFinite(Date.parse(row.operated_at)));
    assert.equal(row.target_type, expected.targetType); assert.equal(row.target_no, expected.targetNo);
    if (expected.actor) { assert.equal(row.actor_type, 'USER'); assert.equal(row.operated_by, expected.actor.userId); assert.equal(row.actor_username, expected.actor.username); assert.equal(row.actor_display_name, actorProfile(expected.actor).displayName); }
    else { assert.equal(row.actor_type, 'SYSTEM'); assert.equal(row.operated_by, null); assert.equal(row.actor_username, null); }
    remaining.splice(remaining.indexOf(row), 1);
  }
}
function noOtherChanges(fixture, next, allowed) {
  for (const table of snapshotTables) if (!allowed.includes(table)) assert.deepEqual(next[table], fixture.expected[table], `A219 unrelated ${table} changed`);
}
function sameFixed(before, after, fields) {
  const fixed = row => Object.fromEntries(Object.entries(row).filter(([key]) => !fields.includes(key)));
  assert.deepEqual(fixed(after), fixed(before), 'A219 immutable row drift');
}
async function confirm(fixture, next, stage) { fixture.expected = next; await persist(`${fixture.label}-${stage}`); }
async function createFixture(label) {
  const fixture = { label, actors: [], expected: null, cleanup: {}, startedAt: new Date().toISOString() };
  fixtures.push(fixture); await persist(`${label}-plan`);
  fixture.creator = createIsolatedAdminSessionFixture(apiBase, { label: `a219_${label}_create`, autoManageRequestFence: true, allowForcedRedisRelease: true });
  actors.push(fixture.creator); fixture.actors.push(fixture.creator.userId);
  fixture.controller = createOwnedAccountSetFixture({ rootDir: root, apiBase, runId: run, label: `a219_${label}`, sql, owner: fixture.creator });
  await persist(`${label}-creation-intent`);
  try { fixture.account = await fixture.controller.create(); } catch (error) { unknown = true; throw error; }
  fixture.database = jsonSql('SELECT to_jsonb(current_database()::text)');
  fixture.scopeId = inventoryScope(fixture.database, fixture.account.schemaName);
  assert.notEqual(fixture.scopeId, fixture.account.id, 'A219 must distinguish inventory scope from platform account UUID');
  fixture.admin = createIsolatedAdminSessionFixture(apiBase, { label: `a219_${label}_admin`, accountSetCodes: [fixture.account.code],
    defaultAccountSetCode: fixture.account.code, autoManageRequestFence: true, allowForcedRedisRelease: true });
  actors.push(fixture.admin); fixture.actors.push(fixture.admin.userId); await fixture.controller.registerActor(fixture.admin);
  cookies.set(fixture.admin, await fixture.admin.login());
  fixture.metadata = jsonSql(metadataSql(fixture)); validateMetadata(fixture, fixture.metadata);
  fixture.expected = snapshot(fixture); assert(Object.values(fixture.expected).every(rows => rows.length === 0), 'A219 fresh schema has unexpected facts');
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

async function deleteOwnedBusiness(fixture) {
  assert(clientsClosed && fixture.cleanup.drained && fixture.cleanup.loggedOut && !unknown && !recoveryFailed);
  assert.deepEqual(snapshot(fixture), fixture.expected, 'A219 final complete rows differ from confirmed receipts');
  const schema = identifier(fixture.account.schemaName), catalog = jsonSql(metadataSql(fixture)); validateMetadata(fixture, catalog);
  assert.deepEqual(catalog, fixture.metadata, 'A219 deletion catalog changed');
  const beforeRegistry = registry(fixture); if (fixture.businessRegistry) assert.deepEqual(beforeRegistry, fixture.businessRegistry);
  assert.deepEqual(readLocks(fixture), []);
  const idList = rows => rows.length ? rows.map(row => { uuid(row.id); return `${literal(row.id)}::uuid`; }).join(',') : 'NULL::uuid';
  const checks = businessTables.map(table => `IF (${tableRowsSql(fixture.account.schemaName, table)}) IS DISTINCT FROM ${literal(JSON.stringify(fixture.expected[table]))}::jsonb
    THEN RAISE EXCEPTION 'A219 full row CAS changed: ${table}'; END IF;`).join('\n');
  const deletions = businessTables.map(table => {
    const ids = idList(fixture.expected[table]);
    return `FOR dependency IN SELECT c.*,n.nspname AS source_schema,r.relname AS source_table,a.attname AS source_column,b.attname AS target_column
        FROM pg_constraint c JOIN pg_class r ON r.oid=c.conrelid JOIN pg_namespace n ON n.oid=r.relnamespace
        LEFT JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=c.conkey[1] LEFT JOIN pg_attribute b ON b.attrelid=c.confrelid AND b.attnum=c.confkey[1]
        WHERE c.contype='f' AND c.confrelid=${literal(`${fixture.account.schemaName}.${table}`)}::regclass LOOP
        IF cardinality(dependency.conkey)<>1 OR cardinality(dependency.confkey)<>1 OR dependency.target_column<>'id' OR dependency.source_schema<>${literal(fixture.account.schemaName)}
          THEN RAISE EXCEPTION 'A219 unknown deletion dependency'; END IF;
        EXECUTE format('SELECT count(*) FROM %I.%I WHERE %I IN (${ids.replaceAll("'", "''")})',dependency.source_schema,dependency.source_table,dependency.source_column) INTO reference_count;
        IF reference_count<>0 THEN
          IF dependency.source_table=${literal(table)} THEN
            EXECUTE format('SELECT count(*) FROM %I.%I WHERE %I IN (${ids.replaceAll("'", "''")}) AND id NOT IN (${ids.replaceAll("'", "''")})',
              dependency.source_schema,dependency.source_table,dependency.source_column) INTO reference_count;
            IF reference_count<>0 THEN RAISE EXCEPTION 'A219 self reference outside exact planned deletion'; END IF;
          ELSE RAISE EXCEPTION 'A219 live external reference forbids deletion'; END IF;
        END IF;
      END LOOP;
      DELETE FROM ${schema}.${identifier(table)} WHERE id IN(${ids}); GET DIAGNOSTICS deleted_count=ROW_COUNT;
      IF deleted_count<>${fixture.expected[table].length} OR EXISTS(SELECT 1 FROM ${schema}.${identifier(table)}) THEN RAISE EXCEPTION 'A219 exact delete count mismatch'; END IF;`;
  }).join('\n');
  receipts.push({ transport: 'sql', state: 'INTENT', kind: 'exact-business-delete', accountSetId: fixture.account.id, expectedRows: fixture.expected, metadata: fixture.metadata, registry: beforeRegistry, locks: [] });
  await persist('exact-business-delete-intent');
  try {
    sql(`BEGIN; SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='30s';
      ${fullLocks(fixture)} LOCK TABLE ${schema}.doc_edit_lock IN SHARE ROW EXCLUSIVE MODE;
      DO $a219$ DECLARE dependency record; reference_count bigint; deleted_count bigint; BEGIN
        IF (${metadataSql(fixture)}) IS DISTINCT FROM ${literal(JSON.stringify(fixture.metadata))}::jsonb THEN RAISE EXCEPTION 'A219 deletion identity/catalog drift'; END IF;
        IF (SELECT to_jsonb(a) FROM public.sys_account_set a WHERE id=${literal(fixture.account.id)}::uuid) IS DISTINCT FROM ${literal(JSON.stringify(beforeRegistry))}::jsonb
          OR EXISTS(SELECT 1 FROM ${schema}.doc_edit_lock) THEN RAISE EXCEPTION 'A219 deletion registry/lock drift'; END IF;
        ${checks} ${deletions}
      END $a219$; COMMIT;`);
  } catch (error) { unknown = true; throw error; }
  const after = snapshot(fixture); receipts.push({ transport: 'sql', state: 'RECEIPT', kind: 'exact-business-delete', rows: after });
  await persist('exact-business-delete-receipt'); for (const table of businessTables) assert.deepEqual(after[table], []);
  fixture.cleanup.businessRemoved = true;
  fixture.cleanup.exactRows = Object.fromEntries(businessTables.map(table => [table, { ids: fixture.expected[table].map(row => row.id), sha256: hash(canonical(fixture.expected[table])) }]));
}
async function releaseOwnedDocumentLocks(fixture) {
  assert(clientsClosed && !browser && !unknown && !recoveryFailed, 'A219 lock release requires closed browser and known writes');
  await drainClients();
  const readLocks = () => jsonSql(`SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY document_type,bill_no),'[]'::jsonb)
    FROM ${identifier(fixture.account.schemaName)}.doc_edit_lock r`);
  const before = snapshot(fixture), beforeRegistry = registry(fixture), locks = readLocks();
  receipts.push({ transport: 'observation', state: 'OBSERVED', kind: 'document-locks-before-release',
    accountSetId: fixture.account.id, rows: locks, registry: beforeRegistry, businessSha256: hash(canonical(before)) });
  await persist(`${fixture.label}-observed-document-locks`);
  assert.deepEqual(before, fixture.expected, 'A219 business facts changed before owned lock release');
  const planned = locks.map(lock => {
    assert.deepEqual(Object.keys(lock).sort(), ['document_type', 'bill_no', 'holder_user_id', 'holder_username', 'holder_display_name', 'acquired_at', 'expires_at'].sort());
    const actor = actors.find(value => value.userId === lock.holder_user_id && fixture.actors.includes(value.userId));
    assert(actor && cookies.has(actor), 'A219 lock holder is not an active owned actor');
    const profile = actorProfile(actor); assert.equal(lock.holder_username, actor.username); assert.equal(lock.holder_display_name, profile.displayName);
    const config = Object.values(types).find(value => value.documentType === lock.document_type);
    assert(config && fixture.expected[config.table].filter(row => row.bill_no === lock.bill_no).length === 1, 'A219 lock target is not a confirmed owned document');
    const pathname = `/api/document-locks/${encodeURIComponent(lock.document_type)}/${encodeURIComponent(lock.bill_no)}`;
    const acquisition = receipts.filter(receipt => receipt.transport === 'browser' && receipt.state === 'RECEIPT'
      && receipt.actorId === actor.userId && receipt.method === 'POST' && receipt.pathname === `${pathname}/acquire`).at(-1);
    assert(acquisition, 'A219 lock lacks a browser acquisition receipt'); assert.equal(acquisition.status, 200);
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
    assert.deepEqual(readLocks(), remaining, 'A219 lock rows changed before release');
    const now = Date.parse(serverClock()); assert(Number.isFinite(now));
    assert(remaining.every(row => Date.parse(row.expires_at) > now), 'A219 release must not implicitly clean expired locks');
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
      assert.deepEqual(after, expected, 'A219 release changed an unplanned lock row');
      assert.deepEqual(afterBusiness, before, 'A219 lock release changed business facts'); assert.deepEqual(afterRegistry, beforeRegistry);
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
    await attempt('exact-business-delete', async () => { await persist(`${fixture.label}-before-delete`); await deleteOwnedBusiness(fixture); await persist(`${fixture.label}-business-deleted`); });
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
  await persist(`${fixture.label}-closed`); if (errors.length) throw new Error(`A219 ${fixture.label} cleanup incomplete`);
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
async function observe(fixture, stage) {
  const next = snapshot(fixture);
  receipts.push({ transport: 'observation', state: 'OBSERVED', stage, accountSetId: fixture.account.id, rows: next, registry: registry(fixture) });
  await persist(`${fixture.label}-observed-${stage}`);
  if (fixture.businessRegistry) assert.deepEqual(registry(fixture), fixture.businessRegistry, 'A219 known business registry changed');
  return next;
}
function unchangedRows(before, after, except) {
  assert.deepEqual(after.filter(row => !except(row)), before.filter(row => !except(row)), 'A219 unrelated complete rows changed');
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
  for (const [key, value] of Object.entries(fields)) assert.deepEqual(row[key], value, `A219 rejected write audit ${key}`);
  const at = Date.parse(row.operated_at); assert(Number.isFinite(at) && at >= Date.parse(startedAt) && at <= Date.parse(finishedAt)); return row;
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
  const config = types[type]; await page.getByTestId('module-采购管理').hover(); await page.getByTestId(`query-${config.form}`).click();
  await page.getByTestId(`tab-${config.form}-list`).waitFor(); await page.getByTestId('list-keyword').fill(billNo); await page.getByTestId('list-query').click();
  await page.getByTestId(`open-document-${billNo}`).click(); await waitValue(`${config.test}-bill-no`, billNo); await drainClients();
}
async function openNewForm(type) {
  await page.getByTestId('module-采购管理').hover(); await page.getByTestId(`entry-${types[type].form}`).click();
  await waitValue(`${types[type].test}-bill-no`, ''); await drainClients();
}
async function assertSelectorCell(dialog, row, label, expected) {
  const header = dialog.locator('thead th').filter({ hasText: label }); assert.equal(await header.count(), 1, `A219 unique selector header ${label}`);
  const index = await header.evaluate(node => node.cellIndex), cell = row.locator('td').nth(index);
  assert.equal((await cell.innerText()).trim(), String(expected), `A219 selector ${label}`); return cell;
}

const types = {
  order: { table: 'purchase_order', lineTable: 'purchase_order_line', ownerKey: 'order_id', api: '/api/purchase-orders', documentType: 'purchaseOrder', form: 'purchase-order-form', test: 'purchase' },
  in: { table: 'purchase_in', lineTable: 'purchase_in_line', ownerKey: 'bill_id', api: '/api/purchase-ins', documentType: 'purchaseIn', form: 'purchase-in-form', test: 'purchase-in' },
  return: { table: 'purchase_return', lineTable: 'purchase_return_line', ownerKey: 'bill_id', api: '/api/purchase-returns', documentType: 'purchaseReturn', form: 'purchase-return-form', test: 'purchase-return' }
};
const rules = {
  purchaseOrder: { prefix: 'CGDD', description: '采购订单' },
  purchaseIn: { prefix: 'CGRK', description: '采购入库单' },
  purchaseReturn: { prefix: 'CGTH', description: '采购退货单' }
};
const billDate = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Shanghai' });
const sourcePaths = [
  'scripts/a219-purchase-return-replenishment-regression.mjs', 'scripts/helpers/regression-auth.mjs',
  'scripts/helpers/regression-owned-account-set-fixture.mjs', 'scripts/helpers/document-actions.mjs', 'scripts/helpers/regression-preflight.mjs',
  'backend/src/main/resources/db/migration/V130__purchase_return_replenishment_basis.sql',
  'backend/src/main/java/com/jdy/erp/purchase/application/PurchaseOrderAppService.java',
  'backend/src/main/java/com/jdy/erp/purchase/application/PurchaseInAppService.java',
  'backend/src/main/java/com/jdy/erp/purchase/application/PurchaseReturnAppService.java',
  'backend/src/main/java/com/jdy/erp/purchase/application/PurchaseReceiptQuantityService.java',
  'backend/src/main/java/com/jdy/erp/purchase/application/PurchaseReceiptQuantityQuery.java',
  'backend/src/main/java/com/jdy/erp/purchase/api/PurchaseOrderController.java',
  'backend/src/main/java/com/jdy/erp/purchase/api/PurchaseInController.java',
  'backend/src/main/java/com/jdy/erp/purchase/api/PurchaseReturnController.java',
  'backend/src/main/java/com/jdy/erp/shared/application/BillLifecycleService.java',
  'backend/src/main/java/com/jdy/erp/shared/application/DocumentLockService.java',
  'backend/src/main/java/com/jdy/erp/shared/application/NumberingService.java',
  'backend/src/main/java/com/jdy/erp/shared/application/PostingPipeline.java',
  'backend/src/main/java/com/jdy/erp/shared/application/ProductSnapshotService.java', 'backend/src/main/java/com/jdy/erp/shared/application/LookupService.java',
  'backend/src/main/java/com/jdy/erp/shared/application/OperationLogFailureService.java',
  'backend/src/main/java/com/jdy/erp/shared/application/OperationLogService.java',
  'backend/src/main/java/com/jdy/erp/inventory/application/InventoryPostingService.java',
  'backend/src/main/java/com/jdy/erp/inventory/application/InventoryTraceLifecycleService.java',
  'backend/src/main/java/com/jdy/erp/finance/application/FinancePostingService.java',
  'backend/src/main/java/com/jdy/erp/system/application/list/SourceSelectorListQueryAdapter.java',
  'backend/src/main/java/com/jdy/erp/system/application/list/StubListSeedRowsProvider.java',
  'frontend/src/modules/purchase/purchase-in/PurchaseInForm.vue',
  'frontend/src/modules/purchase/purchase-in/usePurchaseInDocument.ts',
  'frontend/src/modules/purchase/purchase-order/PurchaseOrderForm.vue',
  'frontend/src/modules/purchase/purchase-order/usePurchaseOrderDocument.ts',
  'frontend/src/modules/purchase/purchase-return/PurchaseReturnForm.vue',
  'frontend/src/modules/purchase/purchase-return/usePurchaseReturnDocument.ts',
  'frontend/src/modules/purchase/purchase-return/PurchaseReturnReplenishmentDialog.vue',
  'frontend/src/services/purchaseReturnReplenishmentApi.ts', 'frontend/src/services/purchaseOrderApi.ts',
  'frontend/src/services/documentApi.ts', 'frontend/src/modules/documents/useDocumentModule.ts', 'frontend/src/app/documentModel.ts',
  'frontend/src/components/DocumentForm.vue', 'frontend/src/components/SourceSelectorDialog.vue',
  'frontend/src/components/list/useDataListDefinition.ts', 'frontend/src/app/App.vue'
];
async function sourcePins() { return Promise.all(sourcePaths.map(async file => ({ path: file, sha256: hash(await readFile(path.join(root, file))) }))); }
const rowById = (state, table, id) => { const matches = state[table].filter(row => row.id === id); assert.equal(matches.length, 1); return matches[0]; };
const documentRow = (fixture, bill, state = fixture.expected) => rowById(state, types[bill.type].table, bill.id);
const documentLine = (fixture, bill, state = fixture.expected) => {
  const config = types[bill.type], lines = linesFor(state, config.lineTable, config.ownerKey, bill.id); assert.equal(lines.length, 1); return lines[0];
};
function decimal(value, expected, label, exactString = true) {
  if (exactString) assert.equal(typeof value, 'string', `${label}: decimal string required`);
  assert.match(String(value), /^-?\d+(?:\.\d+)?$/, `${label}: plain decimal required`);
  assert.equal(Number(value), expected, label); // Fixed small integer fixtures; no business arithmetic from API values.
}
function readLocks(fixture) { return jsonSql(`SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY document_type,bill_no),'[]'::jsonb) FROM ${identifier(fixture.account.schemaName)}.doc_edit_lock r`); }
function fullCas(fixture, expected = fixture.expected, account = registry(fixture), expectedRowsVariable = null) {
  const expectedSql = table => expectedRowsVariable === null ? `${literal(JSON.stringify(expected[table]))}::jsonb`
    : `(${identifier(expectedRowsVariable)} -> ${literal(table)})`;
  return `IF (${metadataSql(fixture)}) IS DISTINCT FROM ${literal(JSON.stringify(fixture.metadata))}::jsonb THEN RAISE EXCEPTION 'A219 catalog drift'; END IF;
    IF (SELECT to_jsonb(a) FROM public.sys_account_set a WHERE id=${literal(fixture.account.id)}::uuid) IS DISTINCT FROM ${literal(JSON.stringify(account))}::jsonb
      THEN RAISE EXCEPTION 'A219 registry drift'; END IF;
    ${businessTables.map(table => `IF (${tableRowsSql(fixture.account.schemaName, table)}) IS DISTINCT FROM ${expectedSql(table)}
      THEN RAISE EXCEPTION 'A219 full CAS changed: ${table}'; END IF;`).join('\n')}`;
}
function fullLocks(fixture) {
  return `${[...businessTables].sort().map(table => `LOCK TABLE ${identifier(fixture.account.schemaName)}.${identifier(table)} IN ACCESS EXCLUSIVE MODE;`).join('\n')}
    DO $registry_lock$ BEGIN PERFORM id FROM public.sys_account_set WHERE id=${literal(fixture.account.id)}::uuid FOR UPDATE; END $registry_lock$;`;
}
async function readonly(fixture, stage, work) {
  await drainClients(); const before = await observe(fixture, `${stage}-before`), beforeRegistry = registry(fixture), locks = readLocks(fixture);
  assert.deepEqual(before, fixture.expected); const firstReceipt = receipts.length;
  const value = await work(); await drainClients(); const after = await observe(fixture, `${stage}-after`);
  assert.deepEqual(after, before); assert.deepEqual(registry(fixture), beforeRegistry); assert.deepEqual(readLocks(fixture), locks);
  assert(!receipts.slice(firstReceipt).some(receipt => receipt.state === 'INTENT' && !['GET', 'HEAD', 'OPTIONS'].includes(receipt.method)), `${stage}: unexpected write`);
  (result.readonlyChecks ||= []).push({ stage, rowsSha256: hash(canonical(before)), lockSha256: hash(canonical(locks)), equal: true });
  check(true, `${stage}：14表/账套/编辑锁完整不变且无写请求`); return value;
}
async function seedMasters(fixture) {
  const schema = identifier(fixture.account.schemaName), beforeRegistry = registry(fixture);
  fixture.warehouse = jsonSql(`SELECT to_jsonb(r) FROM ${schema}.md_warehouse r WHERE code='CK-001' AND enabled AND audit_status='AUDITED'`);
  fixture.unit = jsonSql(`SELECT to_jsonb(r) FROM ${schema}.md_unit r WHERE code='PCS'`);
  fixture.category = jsonSql(`SELECT to_jsonb(r) FROM ${schema}.md_product_category r WHERE code='RAW'`);
  for (const row of [fixture.warehouse, fixture.unit, fixture.category]) uuid(row.id);
  fixture.product = { id: randomUUID(), code: `${run}-MAT`, name: `${run}采购补齐物料` };
  fixture.supplier = { id: randomUUID(), code: `${run}-SUP`, name: `${run}供应商` };
  assert.deepEqual(fixture.expected.md_product, []); assert.deepEqual(fixture.expected.md_supplier, []);
  receipts.push({ transport: 'sql', state: 'INTENT', kind: 'owned-purchase-masters', accountSetId: fixture.account.id,
    product: fixture.product, supplier: fixture.supplier, expected: fixture.expected, registry: beforeRegistry, metadata: fixture.metadata });
  await persist('purchase-masters-intent'); let created;
  try {
    // A DO block locks the registry without emitting an extra psql result row.
    created = jsonSql(`BEGIN; SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='30s';
      ${fullLocks(fixture)}
      DO $a219_seed$ BEGIN ${fullCas(fixture, fixture.expected, beforeRegistry)}
        IF (SELECT to_jsonb(r) FROM ${schema}.md_warehouse r WHERE id=${literal(fixture.warehouse.id)}::uuid) IS DISTINCT FROM ${literal(JSON.stringify(fixture.warehouse))}::jsonb
          OR (SELECT to_jsonb(r) FROM ${schema}.md_unit r WHERE id=${literal(fixture.unit.id)}::uuid) IS DISTINCT FROM ${literal(JSON.stringify(fixture.unit))}::jsonb
          OR (SELECT to_jsonb(r) FROM ${schema}.md_product_category r WHERE id=${literal(fixture.category.id)}::uuid) IS DISTINCT FROM ${literal(JSON.stringify(fixture.category))}::jsonb
          THEN RAISE EXCEPTION 'A219 master reference drift'; END IF;
      END $a219_seed$;
      WITH s AS (INSERT INTO ${schema}.md_supplier(id,code,name,enabled,audit_status)
        VALUES(${literal(fixture.supplier.id)}::uuid,${literal(fixture.supplier.code)},${literal(fixture.supplier.name)},TRUE,'AUDITED') RETURNING *),
      p AS (INSERT INTO ${schema}.md_product(id,code,name,spec,unit,unit_id,category,product_category_id,default_warehouse_id,default_warehouse_code,
        enabled,is_purchase,is_inventory,is_sale,is_produce,audit_status)
        VALUES(${literal(fixture.product.id)}::uuid,${literal(fixture.product.code)},${literal(fixture.product.name)},'A219','PCS',${literal(fixture.unit.id)}::uuid,
          ${literal(fixture.category.name)},${literal(fixture.category.id)}::uuid,${literal(fixture.warehouse.id)}::uuid,'CK-001',TRUE,TRUE,TRUE,FALSE,FALSE,'AUDITED') RETURNING *)
      SELECT jsonb_build_object('supplier',(SELECT to_jsonb(s) FROM s),'product',(SELECT to_jsonb(p) FROM p)); COMMIT;`);
  } catch (error) { unknown = true; throw error; }
  receipts.push({ transport: 'sql', state: 'RECEIPT', kind: 'owned-purchase-masters', rows: created }); await persist('purchase-masters-receipt');
  const next = await observe(fixture, 'masters-created'); noOtherChanges(fixture, next, ['md_product', 'md_supplier']);
  assert.deepEqual(registry(fixture), beforeRegistry); assert.deepEqual(next.md_product, [created.product]); assert.deepEqual(next.md_supplier, [created.supplier]);
  for (const key of ['product', 'supplier']) {
    for (const field of ['id', 'code', 'name']) assert.equal(created[key][field], fixture[key][field]);
    assert.equal(created[key].enabled, true); assert.equal(created[key].audit_status, 'AUDITED');
  }
  for (const [field, value] of Object.entries({ is_purchase: true, is_inventory: true, is_sale: false, is_produce: false, unit_id: fixture.unit.id,
    product_category_id: fixture.category.id, default_warehouse_id: fixture.warehouse.id })) assert.equal(created.product[field], value);
  await confirm(fixture, next, 'masters-created'); await manualActivation(fixture);
  fixture.businessRegistry = registry(fixture); await persist('known-business-registry');
  check(true, '自有供应商与采购/库存物料通过完整CAS创建，未录期初；正式启用后仅真实采购过账建立库存');
}

function draftBody(fixture, type, qty, source) {
  const line = { productId: fixture.product.id, productCode: fixture.product.code, warehouseCode: 'CK-001', qty, unitPrice: '10', taxRate: 0,
    lineRemark: `${run}-${type}`, ...(source ? { sourceOrderNo: source.billNo, sourceLineNo: 1 } : {}) };
  return { billNo: '', supplierCode: fixture.supplier.code, billDate, department: '采购部', ownerName: run, remark: run,
    ...(type === 'return' ? {} : { currency: 'CNY' }), ...(type === 'in' ? { sourceOrderNo: source.billNo } : {}), lines: [line] };
}
async function confirmDraft(fixture, type, qty, source, receipt) {
  const config = types[type], before = fixture.expected, next = await observe(fixture, `${type}-draft`), body = receipt.body;
  noOtherChanges(fixture, next, [config.table, config.lineTable, 'document_number_sequence']);
  uuid(receipt.data.id); assert.equal(typeof receipt.data.billNo, 'string');
  const bill = { type, id: receipt.data.id, billNo: receipt.data.billNo, qty, source: source ? { type: source.type, id: source.id, billNo: source.billNo } : null };
  assert.equal(next[config.table].length, before[config.table].length + 1); assert.equal(next[config.lineTable].length, before[config.lineTable].length + 1);
  unchangedRows(before[config.table], next[config.table], row => row.id === bill.id);
  unchangedRows(before[config.lineTable], next[config.lineTable], row => row[config.ownerKey] === bill.id);
  const header = documentRow(fixture, bill, next), line = documentLine(fixture, bill, next); uuid(line.id); bill.lineId = line.id;
  for (const [field, value] of Object.entries({ bill_no: bill.billNo, supplier_id: fixture.supplier.id, bill_date: billDate, status: 'DRAFT',
    total_amount: qty * 10, close_status: 'OPEN', frozen_status: 'NORMAL', version: 0, department: body.department, owner_name: body.ownerName })) assert.equal(header[field], value, `${type} header ${field}`);
  assert.equal(header.remark ?? '', body.remark ?? '');
  if (type !== 'return') assert.equal(header.currency, 'CNY');
  if (type === 'order') assert.equal(header.in_status, 'NOT_IN');
  if (type === 'in') { assert.equal(header.source_order_id, null); assert.equal(header.red_source_bill_id, null); }
  if (type === 'return') assert.equal(header.replenishment_basis, null);
  for (const [field, value] of Object.entries({ [config.ownerKey]: bill.id, line_no: 1, product_id: fixture.product.id, product_code_snapshot: fixture.product.code,
    product_name_snapshot: fixture.product.name, product_spec_snapshot: 'A219', warehouse_id: fixture.warehouse.id, qty, unit_price: 10,
    amount: qty * 10, tax_rate: 0, tax_amount: 0, price_tax_total: qty * 10, line_close_status: 'OPEN', line_frozen_status: 'NORMAL' })) assert.equal(line[field], value, `${type} line ${field}`);
  if (type === 'order') { assert.equal(line.received_qty, 0); assert.equal(line.source_requisition_no, null); assert.equal(line.source_requisition_line_no, null); }
  else { assert.equal(line[type === 'in' ? 'source_order_no' : 'source_in_no'], source.billNo); assert.equal(line.source_line_no, 1); }
  assert.equal(body.lines.length, 1); assert.equal(body.lines[0].productId, fixture.product.id); assert.equal(body.supplierCode, fixture.supplier.code);
  decimal(body.lines[0].qty, qty, 'draft qty', false); decimal(body.lines[0].unitPrice, 10, 'draft price', false); decimal(body.lines[0].taxRate, 0, 'draft tax', false);
  for (const key of ['replenishment', 'replenishment_basis', 'replenishmentBasis', 'receivedQty', 'remainingQty', 'grossReceivedQty', 'returnedQty', 'netReceivedQty', 'pendingReviewQty']) {
    assert.equal(Object.hasOwn(body, key), false); assert.equal(Object.hasOwn(body.lines[0], key), false);
  }
  assertNumbering(fixture, next, { [config.documentType]: [bill.billNo] });
  (fixture.documents ||= []).push(bill); await confirm(fixture, next, `${type}-draft`);
  check(true, `${bill.billNo}草稿保存：来源身份/金额正确，库存、应付和原订单履约完整不变`); return bill;
}
async function createDraft(fixture, type, qty, source = null) {
  const beforeRegistry = registry(fixture), body = draftBody(fixture, type, qty, source);
  const receipt = await api(fixture.admin, `${types[type].api}/draft`, { method: 'POST', body, status: 201 });
  const bill = await confirmDraft(fixture, type, qty, source, receipt); assert.deepEqual(registry(fixture), beforeRegistry); return bill;
}
function assertOrderDelta(fixture, next, order, delta) {
  const before = fixture.expected, old = documentRow(fixture, order), header = documentRow(fixture, order, next);
  const oldLine = documentLine(fixture, order), line = documentLine(fixture, order, next);
  unchangedRows(before.purchase_order, next.purchase_order, row => row.id === order.id);
  unchangedRows(before.purchase_order_line, next.purchase_order_line, row => row.id === oldLine.id);
  sameFixed(oldLine, line, ['received_qty']); assert.equal(line.received_qty, oldLine.received_qty + delta);
  sameFixed(old, header, ['in_status', 'version', 'updated_at']); assert.equal(header.version, old.version + 1);
  assert.equal(header.in_status, line.received_qty === 0 ? 'NOT_IN' : line.received_qty === 100 ? 'ALL_IN' : 'PART_IN');
}
function assertBasis(fixture, bill, order, sourceIn, basis, policy) {
  assert.equal(basis.schemaVersion, 1); assert.equal(basis.documentId, bill.id); assert.equal(basis.policy, policy); uuid(basis.eventId);
  assert(Number.isFinite(Date.parse(basis.capturedAt))); assert.equal(basis.capturedBy, fixture.admin.username);
  const line = documentLine(fixture, bill), expected = { returnLineId: line.id, returnLineNo: 1, qty: bill.qty,
    productId: fixture.product.id, warehouseId: fixture.warehouse.id, sourceInId: sourceIn.id, sourceInLineId: sourceIn.lineId,
    sourceInNo: sourceIn.billNo, sourceInLineNo: 1, sourceOrderId: order.id, sourceOrderLineId: order.lineId,
    sourceOrderNo: order.billNo, sourceOrderLineNo: 1, applicability: 'ORDER' };
  assert.deepEqual(basis.lines, [expected]);
}
function assertStockPosting(fixture, next, bill, action, delta) {
  const before = fixture.expected, productId = fixture.product.id, old = before.inv_stock_balance.find(row => row.product_id === productId);
  const balance = stock(next, productId); uuid(balance.id);
  unchangedRows(before.inv_stock_balance, next.inv_stock_balance, row => row.product_id === productId);
  assert.equal(next.inv_stock_balance.length, before.inv_stock_balance.length + (old ? 0 : 1));
  if (old) sameFixed(old, balance, ['qty_on_hand', 'qty_available', 'version', 'updated_at']);
  assert.equal(balance.product_id, productId); assert.equal(balance.warehouse_id, fixture.warehouse.id); assert.equal(balance.account_set_id, fixture.scopeId);
  assert.equal(balance.qty_on_hand, (old?.qty_on_hand || 0) + delta); assert.equal(balance.qty_available, balance.qty_on_hand);
  assert.equal(balance.qty_reserved, 0); assert.equal(balance.version, (old?.version || 0) + 1);
  for (const txn of before.inv_stock_txn) assert.deepEqual(next.inv_stock_txn.find(row => row.id === txn.id), txn);
  const added = next.inv_stock_txn.filter(row => !before.inv_stock_txn.some(oldTxn => oldTxn.id === row.id)); assert.equal(added.length, 1);
  assert.equal(next.inv_stock_txn.length, before.inv_stock_txn.length + 1); const txn = added[0]; uuid(txn.id);
  const sourceType = bill.type === 'in' ? 'PURCHASE_IN' : 'PURCHASE_RETURN';
  for (const [field, value] of Object.entries({ source_bill_type: sourceType, source_bill_id: bill.id, source_bill_no: bill.billNo,
    source_bill_line_id: bill.lineId, txn_type: `${sourceType}${action === 'REVERSE' ? '_REVERSE' : ''}`, posting_action: action,
    trace_quality: 'EXACT', product_id: productId, warehouse_id: fixture.warehouse.id, account_set_id: fixture.scopeId,
    qty_delta: delta, qty_on_hand_after: balance.qty_on_hand })) assert.equal(txn[field], value, `stock ${field}`);
  const reversalId = action === 'REVERSE' ? before.inv_stock_txn.find(row => row.source_bill_type === sourceType && row.source_bill_line_id === bill.lineId && row.posting_action === 'AUDIT')?.id : null;
  if (action === 'REVERSE') uuid(reversalId); assert.equal(txn.reversal_of_txn_id, reversalId);
  (result.postedTraces ||= []).push({ billId: bill.id, lineId: bill.lineId, sourceType, action, txnId: txn.id, reversalOf: reversalId, delta, onHand: balance.qty_on_hand });
}
function assertPayable(fixture, next, bill, action, delta) {
  const before = fixture.expected.ap_payable, after = next.ap_payable;
  for (const old of before) assert.deepEqual(after.find(row => row.id === old.id), old);
  const added = after.filter(row => !before.some(old => old.id === row.id)); assert.equal(added.length, 1); assert.equal(after.length, before.length + 1);
  const row = added[0]; uuid(row.id);
  const prefix = bill.type === 'in' ? (action === 'AUDIT' ? 'YF-' : 'YF-CX-') : (action === 'AUDIT' ? 'YF-TH-' : 'YF-TH-CX-');
  for (const [field, value] of Object.entries({ bill_no: `${prefix}${bill.billNo}`, source_bill_no: bill.billNo, supplier_id: fixture.supplier.id,
    bill_date: billDate, amount: delta * 10, currency: 'CNY', paid_amount: 0, status: 'OPEN' })) assert.equal(row[field], value, `payable ${field}`);
  return row;
}
function assertSuccessLogPayloads(fixture, next, bill, action, payable = null) {
  const added = next.sys_operation_log.filter(row => !fixture.expected.sys_operation_log.some(old => old.id === row.id));
  const headerLog = added.find(row => row.action_code === action && row.target_id === bill.id); assert(headerLog);
  assert.equal(headerLog.module_code, 'PURCHASE'); assert.deepEqual(headerLog.before_state, { status: action === 'AUDIT' ? 'DRAFT' : 'AUDITED' });
  assert.deepEqual(headerLog.after_state, { status: action === 'AUDIT' ? 'AUDITED' : 'DRAFT' }); assert.equal(headerLog.failure_reason, null);
  if (payable) {
    const financial = added.find(row => row.action_code === 'CREATE_AP' && row.target_id === payable.id); assert(financial); assert.equal(financial.module_code, 'FINANCE');
    assert.equal(financial.before_state, null); assert.deepEqual(financial.after_state, { status: 'OPEN', amount: payable.amount, currency: 'CNY' }); assert.equal(financial.failure_reason, null);
  }
}
async function post(fixture, bill, action, order = null, sourceIn = null, browserWork = null) {
  const config = types[bill.type], beforeRegistry = registry(fixture);
  const receipt = browserWork ? await browserAction(fixture.admin, page, 'POST', `${config.api}/${bill.billNo}/${action.toLowerCase()}`, browserWork)
    : await api(fixture.admin, `${config.api}/${bill.billNo}/${action.toLowerCase()}`, { method: 'POST' });
  const next = await observe(fixture, `${bill.type}-${action}`), old = documentRow(fixture, bill), header = documentRow(fixture, bill, next);
  assert.equal(receipt.data.id, bill.id); assert.equal(receipt.data.billNo, bill.billNo); assert.deepEqual(registry(fixture), beforeRegistry);
  const stockBill = bill.type !== 'order', allowed = [config.table, 'sys_operation_log', ...(stockBill ? ['purchase_order', 'purchase_order_line', 'inv_stock_txn', 'inv_stock_balance', 'ap_payable'] : [])];
  noOtherChanges(fixture, next, allowed); unchangedRows(fixture.expected[config.table], next[config.table], row => row.id === bill.id);
  sameFixed(old, header, ['status', 'version', 'updated_at', ...(bill.type === 'return' && action === 'AUDIT' ? ['replenishment_basis'] : [])]);
  assert.equal(header.version, old.version + 1); assert.equal(header.status, action === 'AUDIT' ? 'AUDITED' : 'DRAFT');
  let payable = null;
  if (stockBill) {
    const delta = bill.qty * (bill.type === 'in' ? 1 : -1) * (action === 'AUDIT' ? 1 : -1);
    assertOrderDelta(fixture, next, order, delta); assertStockPosting(fixture, next, bill, action, delta); payable = assertPayable(fixture, next, bill, action, delta);
    if (bill.type === 'return' && action === 'AUDIT') {
      assertBasis(fixture, bill, order, sourceIn, header.replenishment_basis, 'AUTO'); assert.equal(header.replenishment_basis.documentVersion, old.version);
    }
  }
  assertLogs(fixture, fixture.expected.sys_operation_log, next.sys_operation_log, [logSpec(action, config.table, bill.id, bill.billNo, fixture.admin),
    ...(payable ? [logSpec('CREATE_AP', 'ap_payable', payable.id, payable.bill_no, fixture.admin)] : [])]);
  assertSuccessLogPayloads(fixture, next, bill, action, payable);
  await confirm(fixture, next, `${bill.type}-${action}`); return receipt;
}
function quantities(gross, returned, net, effective, remaining, pending = 0) {
  return { grossReceivedQty: gross, returnedQty: returned, netReceivedQty: net, receivedQty: effective, remainingQty: remaining, pendingReviewQty: pending };
}
function assertQuantityFields(row, expected) {
  for (const [field, value] of Object.entries(expected)) decimal(row[field], value, field, !['receivedQty', 'remainingQty'].includes(field));
}
async function orderFacts(fixture, order, label, expected) {
  return readonly(fixture, label, async () => {
    const detail = (await api(fixture.admin, `${types.order.api}/${order.billNo}`)).data;
    assert.equal(detail.document.id, order.id); assert.equal(detail.document.billNo, order.billNo); assert.equal(detail.lines.length, 1);
    assert.equal(detail.lines[0].productId, fixture.product.id); assert.equal(detail.lines[0].lineNo, 1); assertQuantityFields(detail.lines[0], expected);
    for (const view of ['header', 'detail']) {
      const list = (await api(fixture.admin, `/api/lists/purchase-order-form-list?view=${view}&page=1&pageSize=20&keyword=${encodeURIComponent(order.billNo)}`)).data;
      assert.equal(list.total, 1); assert.equal(list.rows.length, 1); assert.equal(list.rows[0].billNo, order.billNo);
      assertQuantityFields(list.rows[0], expected);
      if (view === 'detail') { assert.equal(list.rows[0].lineNo, 1); assert.equal(list.rows[0].productCode, fixture.product.code); }
    }
    const stored = documentLine(fixture, order); assert.equal(stored.received_qty, expected.receivedQty);
    (result.quantityStates ||= []).push({ label, orderId: order.id, orderNo: order.billNo, lineId: order.lineId, ...expected,
      snapshotSha256: hash(canonical(fixture.expected)), detailSha256: hash(canonical(detail)), stockOnHand: fixture.expected.inv_stock_balance[0]?.qty_on_hand || 0 });
    return detail;
  });
}

async function showOrderPage(fixture, order, expected) {
  await openDocument('order', order.billNo); // Initial owned lock acquisition precedes the read-only window.
  await readonly(fixture, `${order.billNo}-可见数量`, async () => {
    const details = page.getByTestId('purchase-order-quantity-details');
    if (!(await details.evaluate(node => node.open))) await details.locator('summary').click();
    const row = page.getByTestId('purchase-order-quantity-line-1'); await row.waitFor();
    const fields = ['grossReceivedQty', 'returnedQty', 'netReceivedQty', 'pendingReviewQty', 'receivedQty', 'remainingQty'];
    for (let i = 0; i < fields.length; i++) decimal((await row.locator('td').nth(i + 1).innerText()).trim(), expected[fields[i]], `visible ${fields[i]}`);
    const note = await page.getByTestId('purchase-order-quantity-note').innerText(); assert(note.includes('历史') && note.includes('复核'));
  });
}
async function selectAndReceiveTen(fixture, order) {
  await openNewForm('in'); const supplierInput = page.getByTestId('purchase-in-party-code'); await supplierInput.fill(fixture.supplier.code);
  const supplierMenu = supplierInput.locator('..').locator('.master-lookup-menu');
  const supplierOption = supplierMenu.locator('button').filter({ hasText: fixture.supplier.code }).filter({ hasText: fixture.supplier.name });
  await supplierOption.waitFor(); assert.equal(await supplierOption.count(), 1);
  assert.equal(await supplierOption.locator('strong').innerText(), fixture.supplier.code);
  assert.equal(await supplierOption.locator('span').innerText(), fixture.supplier.name);
  await supplierOption.click(); await supplierMenu.waitFor({ state: 'hidden' });
  await waitValue('purchase-in-party-code', fixture.supplier.code); await waitValue('purchase-in-party-name', fixture.supplier.name);
  const pathname = '/api/lists/purchase-order-source-selector';
  await browserRead(pathname, () => page.getByTestId('purchase-in-open-source-selector').click());
  await page.getByTestId('purchase-in-source-selector-search').fill(order.billNo);
  const receipt = await browserRead(pathname, () => page.getByTestId('purchase-in-source-selector-query').click());
  assert.equal(receipt.data.total, 1); assert.equal(receipt.data.rows.length, 1); const source = receipt.data.rows[0];
  for (const [field, value] of Object.entries({ billNo: order.billNo, lineNo: 1, supplierCode: fixture.supplier.code,
    productId: fixture.product.id, productCode: fixture.product.code, warehouseCode: 'CK-001', currency: 'CNY' })) assert.equal(source[field], value);
  assertQuantityFields(source, quantities(100, 10, 90, 90, 10)); decimal(source.sourceQty, 100, 'source order quantity', false);
  const dialog = page.getByTestId('purchase-in-source-selector-dialog'), row = dialog.locator('tbody tr').filter({ hasText: order.billNo }).filter({ hasText: fixture.product.code });
  assert.equal(await row.count(), 1);
  const quantityCells = [];
  for (const [label, amount] of [['订单数量', 100], ['订单净已入库', 90], ['可继续入库', 10], ['累计入库', 100], ['已审核退货', 10], ['实际净入库', 90], ['历史待复核退货', 0]])
    quantityCells.push({ label, cell: await assertSelectorCell(dialog, row, label, amount) });
  await quantityCells.at(-1).cell.scrollIntoViewIfNeeded();
  const frame = await dialog.getByTestId('purchase-in-source-selector-table-core').boundingBox(); assert(frame);
  for (const { label, cell } of quantityCells) {
    for (const target of [dialog.locator('thead th').filter({ hasText: label }), cell]) {
      const box = await target.boundingBox(); assert(box);
      assert(box.x >= frame.x - 1 && box.x + box.width <= frame.x + frame.width + 1, `A219 screenshot must visibly include ${label}`);
    }
  }
  await capture(page, 'returned-ten-original-order-source', fixture, order, quantities(100, 10, 90, 90, 10), order.lineId);
  await row.locator('input[type=checkbox]').check(); await page.getByTestId('purchase-in-source-selector-ok').click();
  await dialog.waitFor({ state: 'hidden' }); await waitValue('purchase-in-line-qty', '10');
  assert.equal(await page.getByTestId('purchase-in-party-code').inputValue(), fixture.supplier.code);
  const saved = await browserAction(fixture.admin, page, 'POST', `${types.in.api}/draft`, () => saveDocument(page), 201);
  assert.equal(saved.body.lines[0].sourceOrderNo, order.billNo); assert.equal(saved.body.lines[0].sourceLineNo, 1);
  const incoming = await confirmDraft(fixture, 'in', 10, order, saved); await waitClean('in');
  await orderFacts(fixture, order, '补10草稿不占额度', quantities(100, 10, 90, 90, 10));
  await post(fixture, incoming, 'AUDIT', order, null, () => auditDocument(page)); await waitClean('in');
  await openDocument('in', incoming.billNo);
  const detail = (await api(fixture.admin, `${types.in.api}/${incoming.billNo}`)).data;
  assert.equal(detail.document.id, incoming.id); assert.equal(detail.lines.length, 1);
  assert.equal(detail.lines[0].sourceOrderNo, order.billNo); assert.equal(detail.lines[0].sourceLineNo, 1);
  decimal(detail.lines[0].qty, 10, 'replenished qty', false);
  check(true, '真实采购入库选源只列原订单10额度，保存/审核补10并重开后仍对应原订单原行'); return incoming;
}
async function rejectReturnReverse(fixture, returned, order) {
  await openDocument('return', returned.billNo);
  const beforeRegistry = registry(fixture), startedAt = serverClock(), before = fixture.expected;
  await openRiskyActionDialog(page, 'reverse-document');
  const receipt = await browserAction(fixture.admin, page, 'POST', `${types.return.api}/${returned.billNo}/reverse`, () => confirmRiskyAction(page), 409);
  const next = await observe(fixture, '补入后退货反审拒绝'), finishedAt = serverClock();
  noOtherChanges(fixture, next, ['sys_operation_log']); assert.deepEqual(registry(fixture), beforeRegistry);
  const log = assertFailureAppend({ before: before.sys_operation_log, after: next.sys_operation_log, receipt, actor: actorProfile(fixture.admin),
    account: fixture.account, startedAt, finishedAt, template: '/api/purchase-returns/{billNo}/reverse' });
  assert.match(receipt.data.reason, /额度不足.*先反审核补货入库单/);
  await page.getByTestId('form-message').filter({ hasText: receipt.data.reason }).waitFor();
  await waitValue('purchase-return-bill-no', returned.billNo); await waitValue('purchase-return-line-qty', '10');
  assert.equal(documentRow(fixture, returned, next).status, 'AUDITED');
  await confirm(fixture, next, '反审409仅精确失败审计');
  (result.rejectedWriteAudits ||= []).push({ id: log.id, status: 409, pathname: receipt.pathname, reason: receipt.data.reason,
    beforeSha256: hash(canonical(before)), afterSha256: hash(canonical(next)), orderId: order.id });
  await capture(page, 'replenished-return-reverse-blocked', fixture, order, quantities(110, 10, 100, 100, 0), returned.lineId);
  check(true, '补入10已审后退货反审409：单据/原单额度/库存/金额完整不变，仅追加精确WRITE_FAILED审计且页面保留输入');
}
async function simulateLegacy(fixture, order, sourceIn, returned) {
  await drainClients();
  const before = await observe(fixture, 'controlled-legacy-before'), beforeRegistry = registry(fixture), locks = readLocks(fixture);
  assert.deepEqual(before, fixture.expected); assert.deepEqual(jsonSql(metadataSql(fixture)), fixture.metadata);
  assert.equal(documentRow(fixture, returned).status, 'AUDITED'); assert.equal(documentRow(fixture, sourceIn).status, 'AUDITED');
  assert.equal(documentLine(fixture, order).received_qty, 90); assert.equal(documentRow(fixture, order).in_status, 'PART_IN');
  assertBasis(fixture, returned, order, sourceIn, documentRow(fixture, returned).replenishment_basis, 'AUTO');
  assert(!locks.some(row => (row.document_type === 'purchaseReturn' && row.bill_no === returned.billNo) || (row.document_type === 'purchaseOrder' && row.bill_no === order.billNo)), 'legacy target must have no active editor');
  const predicted = structuredClone(before);
  rowById(predicted, 'purchase_return', returned.id).replenishment_basis = null;
  rowById(predicted, 'purchase_order_line', order.lineId).received_qty = 100;
  rowById(predicted, 'purchase_order', order.id).in_status = 'ALL_IN';
  const legacyRowIndex = (table, id, field) => {
    const row = rowById(before, table, id);
    assert(Object.hasOwn(row, field));
    const index = before[table].indexOf(row); assert(index >= 0); return String(index);
  };
  const legacyIndexes = {
    returned: legacyRowIndex('purchase_return', returned.id, 'replenishment_basis'),
    orderLine: legacyRowIndex('purchase_order_line', order.lineId, 'received_qty'),
    order: legacyRowIndex('purchase_order', order.id, 'in_status')
  };
  const schema = identifier(fixture.account.schemaName);
  receipts.push({ transport: 'sql', state: 'INTENT', kind: 'controlled_legacy_upgrade_fixture', accountSetId: fixture.account.id,
    order, sourceIn, returned, before, predicted, registry: beforeRegistry, locks, metadata: fixture.metadata,
    changedFields: ['purchase_return.replenishment_basis', 'purchase_order_line.received_qty', 'purchase_order.in_status'] });
  await persist('controlled-legacy-intent');
  try {
    sql(`BEGIN; SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='30s';
      ${fullLocks(fixture)} LOCK TABLE ${schema}.doc_edit_lock IN SHARE ROW EXCLUSIVE MODE;
      DO $a219_legacy$ DECLARE changed bigint;
        a219_expected_rows jsonb := ${literal(JSON.stringify(before))}::jsonb;
      BEGIN
        ${fullCas(fixture, before, beforeRegistry, 'a219_expected_rows')}
        IF (SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY document_type,bill_no),'[]'::jsonb) FROM ${schema}.doc_edit_lock r)
          IS DISTINCT FROM ${literal(JSON.stringify(locks))}::jsonb THEN RAISE EXCEPTION 'A219 editor lock drift'; END IF;
        UPDATE ${schema}.purchase_return SET replenishment_basis=NULL WHERE id=${literal(returned.id)}::uuid;
        GET DIAGNOSTICS changed=ROW_COUNT; IF changed<>1 THEN RAISE EXCEPTION 'A219 legacy return count'; END IF;
        UPDATE ${schema}.purchase_order_line SET received_qty=100 WHERE id=${literal(order.lineId)}::uuid;
        GET DIAGNOSTICS changed=ROW_COUNT; IF changed<>1 THEN RAISE EXCEPTION 'A219 legacy order line count'; END IF;
        UPDATE ${schema}.purchase_order SET in_status='ALL_IN' WHERE id=${literal(order.id)}::uuid;
        GET DIAGNOSTICS changed=ROW_COUNT; IF changed<>1 THEN RAISE EXCEPTION 'A219 legacy order count'; END IF;
        a219_expected_rows := jsonb_set(a219_expected_rows, ARRAY['purchase_return',${literal(legacyIndexes.returned)},'replenishment_basis'], 'null'::jsonb, false);
        a219_expected_rows := jsonb_set(a219_expected_rows, ARRAY['purchase_order_line',${literal(legacyIndexes.orderLine)},'received_qty'], '100'::jsonb, false);
        a219_expected_rows := jsonb_set(a219_expected_rows, ARRAY['purchase_order',${literal(legacyIndexes.order)},'in_status'], to_jsonb('ALL_IN'::text), false);
        ${fullCas(fixture, predicted, beforeRegistry, 'a219_expected_rows')}
      END $a219_legacy$; COMMIT;`);
  } catch (error) { unknown = true; throw error; }
  receipts.push({ transport: 'sql', state: 'RECEIPT', kind: 'controlled_legacy_upgrade_fixture', committed: true,
    predictedSha256: hash(canonical(predicted)), orderId: order.id, returnedId: returned.id }); await persist('controlled-legacy-receipt');
  const next = await observe(fixture, 'controlled-legacy-after'); assert.deepEqual(next, predicted);
  assert.deepEqual(registry(fixture), beforeRegistry); assert.deepEqual(readLocks(fixture), locks);
  await confirm(fixture, next, 'controlled-legacy-confirmed');
  result.controlledLegacyFixture = { kind: 'controlled_legacy_upgrade_fixture', realMigration: false,
    actualAuditEstablishedFirst: true, orderId: order.id, sourceInId: sourceIn.id, returnedId: returned.id,
    beforeSha256: hash(canonical(before)), afterSha256: hash(canonical(next)), changedFields: ['purchase_return.replenishment_basis', 'purchase_order_line.received_qty', 'purchase_order.in_status'],
    migrationEvidence: 'Actual V129-to-V130 preservation belongs to PurchaseReturnReplenishmentMigrationIntegrationTest; this script makes no migration PASS claim.' };
  check(true, '受控历史夹具仅完整锁内CAS清空basis并恢复旧订单毛量缓存；库存、应付、来源、版本和时间全部保持');
}
function assertPreview(fixture, preview, returned, sourceIn, order, reviewed = false) {
  assert.equal(preview.billNo, returned.billNo); assert.equal(preview.billId, returned.id);
  assert.equal(preview.expectedVersion, documentRow(fixture, returned).version);
  assert.equal(preview.status, reviewed ? 'LEGACY_REVIEWED' : 'LEGACY_PENDING'); assert.equal(preview.canConfirm, !reviewed);
  assert.equal(preview.lines.length, 1); const line = preview.lines[0];
  for (const [field, value] of Object.entries({ returnLineNo: 1, productCode: fixture.product.code, productName: fixture.product.name,
    sourceInNo: sourceIn.billNo, sourceInLineNo: 1, sourceOrderNo: order.billNo, sourceOrderLineNo: 1, status: preview.status })) assert.equal(line[field], value);
  for (const [field, value] of Object.entries({ qty: 10, creditQty: 10, remainingBefore: reviewed ? 10 : 0, remainingAfter: 10 })) decimal(line[field], value, `preview ${field}`);
  if (!reviewed) { assert.match(preview.snapshotToken, /^[a-f0-9]{64}$/); assert.equal(preview.reviewedBy, ''); assert.equal(preview.reviewedAt, ''); assert.equal(preview.reviewReason, ''); }
  else { assert.equal(preview.reviewedBy, fixture.admin.username); assert(Number.isFinite(Date.parse(preview.reviewedAt))); assert.equal(preview.reviewReason, fixture.reviewReason); }
}
async function visiblePreview(reviewed = false) {
  await page.getByTestId('purchase-return-replenishment-dialog').waitFor();
  assert((await page.getByTestId('purchase-return-replenishment-preview-status').innerText()).includes(reviewed ? '已复核并恢复额度' : '历史退货待复核'));
  const dialog = page.getByTestId('purchase-return-replenishment-dialog');
  assert.equal(await dialog.getByRole('columnheader', { name: '当前可入', exact: true }).count(), 1);
  assert.equal(await dialog.getByRole('columnheader', { name: '复核后可入', exact: true }).count(), reviewed ? 0 : 1);
  assert.equal(await page.getByTestId('purchase-return-replenishment-after-1').count(), reviewed ? 0 : 1);
  for (const [field, amount] of [['credit', 10], ['before', reviewed ? 10 : 0], ...(!reviewed ? [['after', 10]] : [])])
    decimal((await page.getByTestId(`purchase-return-replenishment-${field}-1`).innerText()).trim(), amount, `visible preview ${field}`);
}
async function openPreview(returned) {
  return browserRead(`${types.return.api}/${returned.billNo}/replenishment-preview`, () => page.getByTestId('purchase-return-replenishment-open').click());
}
async function historicalReviewUi(fixture, order, sourceIn, returned) {
  await openDocument('return', returned.billNo);
  let preview;
  await readonly(fixture, '历史预览和取消', async () => {
    preview = (await openPreview(returned)).data; assertPreview(fixture, preview, returned, sourceIn, order);
    await visiblePreview();
    assert.equal((await page.getByTestId('purchase-return-replenishment-source-in-1').innerText()).trim(), `${sourceIn.billNo} / #1`);
    assert.equal((await page.getByTestId('purchase-return-replenishment-source-order-1').innerText()).trim(), `${order.billNo} / #1`);
    assert.equal(await page.getByTestId('purchase-return-replenishment-confirm').isDisabled(), true);
    await capture(page, 'legacy-pending-preview', fixture, order, quantities(100, 10, 90, 100, 0, 10), returned.lineId);
    await page.getByTestId('purchase-return-replenishment-cancel').click(); await page.getByTestId('purchase-return-replenishment-dialog').waitFor({ state: 'hidden' });
  });
  await readonly(fixture, '历史确认前重新预览', async () => {
    preview = (await openPreview(returned)).data; assertPreview(fixture, preview, returned, sourceIn, order); await visiblePreview();
  });
  fixture.reviewReason = `${run} 已核对 ${sourceIn.billNo}/1 与原订单 ${order.billNo}/1，恢复10。`;
  await page.getByTestId('purchase-return-replenishment-reason').fill(fixture.reviewReason);
  assert.equal(await page.getByTestId('purchase-return-replenishment-confirm').isEnabled(), true);
  const before = fixture.expected, beforeRegistry = registry(fixture), original = documentRow(fixture, returned);
  const request = { expectedVersion: preview.expectedVersion, snapshotToken: preview.snapshotToken, reason: fixture.reviewReason };
  const receipt = await browserAction(fixture.admin, page, 'POST', `${types.return.api}/${returned.billNo}/replenishment-review`, () => page.getByTestId('purchase-return-replenishment-confirm').click());
  assert.deepEqual(receipt.body, request);
  await page.getByTestId('purchase-return-replenishment-dialog').waitFor({ state: 'hidden' }); await drainClients();
  const next = await observe(fixture, '历史确认恢复10');
  noOtherChanges(fixture, next, ['purchase_return', 'purchase_order', 'purchase_order_line', 'sys_operation_log']);
  assert.deepEqual(registry(fixture), beforeRegistry); unchangedRows(before.purchase_return, next.purchase_return, row => row.id === returned.id);
  const reviewed = documentRow(fixture, returned, next); sameFixed(original, reviewed, ['replenishment_basis', 'version', 'updated_at']);
  assert.equal(reviewed.version, original.version + 1); assertOrderDelta(fixture, next, order, -10);
  assertBasis(fixture, returned, order, sourceIn, reviewed.replenishment_basis, 'HISTORICAL_REVIEW');
  assert.equal(reviewed.replenishment_basis.reviewExpectedVersion, request.expectedVersion);
  assert.equal(reviewed.replenishment_basis.reviewSnapshotToken, request.snapshotToken);
  assert.equal(reviewed.replenishment_basis.reviewReason, request.reason); assert.equal(reviewed.replenishment_basis.reviewedBy, fixture.admin.username);
  assertLogs(fixture, before.sys_operation_log, next.sys_operation_log, [logSpec('REVIEW_REPLENISHMENT', 'purchase_return', returned.id, returned.billNo, fixture.admin)]);
  const log = next.sys_operation_log.find(row => !before.sys_operation_log.some(old => old.id === row.id));
  assert.equal(log.module_code, 'PURCHASE'); assert.deepEqual(log.before_state, { version: original.version });
  assert.deepEqual(log.after_state, { version: original.version + 1, quantity: 10, sourceCount: 1 }); assert.equal(log.failure_reason, request.reason);
  await confirm(fixture, next, '历史确认仅额度与审计'); assertPreview(fixture, receipt.data, returned, sourceIn, order, true);
  const confirmed = fixture.expected, lockRows = readLocks(fixture);
  // This is one planned idempotency probe using a confirmed successful request, never an unknown-write retry.
  const replay = await api(fixture.admin, `${types.return.api}/${returned.billNo}/replenishment-review`, { method: 'POST', body: request });
  const replayed = await observe(fixture, '明确成功请求幂等重放'); assertPreview(fixture, replay.data, returned, sourceIn, order, true);
  assert.deepEqual(replayed, confirmed); assert.deepEqual(registry(fixture), beforeRegistry); assert.deepEqual(readLocks(fixture), lockRows);
  result.historicalReview = { returnId: returned.id, orderId: order.id, logId: log.id, expectedVersion: request.expectedVersion,
    snapshotTokenSha256: hash(request.snapshotToken), reason: request.reason, responseSha256: hash(canonical(receipt.data)),
    reviewedAt: receipt.data.reviewedAt, reviewedBy: receipt.data.reviewedBy, stockFinanceUnchanged: true, idempotentFullRows: true };
  await readonly(fixture, '已确认只读记录', async () => {
    const record = (await openPreview(returned)).data; assertPreview(fixture, record, returned, sourceIn, order, true); await visiblePreview(true);
    assert.equal(await page.getByTestId('purchase-return-replenishment-confirm').count(), 0);
    const text = await page.getByTestId('purchase-return-replenishment-review-record').innerText();
    assert(text.includes(fixture.admin.username) && text.includes(fixture.reviewReason) && text.includes(record.reviewedAt));
    await capture(page, 'legacy-reviewed-record', fixture, order, quantities(100, 10, 90, 90, 10), returned.lineId);
  });
  const sourcePagePromise = page.waitForEvent('popup', { timeout: 20000 }); sourcePagePromise.catch(() => {});
  let sourcePage;
  try {
    const sourceDetail = await browserRead(`${types.in.api}/${sourceIn.billNo}`,
      () => page.getByTestId('purchase-return-replenishment-source-in-1').click());
    sourcePage = await sourcePagePromise; await sourcePage.locator('h1').waitFor();
    assert.equal(sourceDetail.data.document.id, sourceIn.id); assert.equal(sourceDetail.data.document.billNo, sourceIn.billNo);
    assert.equal(sourceDetail.data.lines.length, 1); const sourceLine = sourceDetail.data.lines[0];
    assert.equal(sourceLine.lineNo, 1); assert.equal(sourceLine.productId, fixture.product.id);
    assert.equal(sourceLine.sourceOrderNo, order.billNo); assert.equal(sourceLine.sourceLineNo, 1);
    decimal(sourceLine.qty, sourceIn.qty, 'source receipt detail quantity', false);
    assert.equal(await sourcePage.title(), `采购入库单 ${sourceIn.billNo}`);
    assert.equal(await sourcePage.locator('h1').innerText(), `采购入库单 ${sourceIn.billNo}`);
    const activeRow = sourcePage.locator('tbody tr.active'); await activeRow.waitFor(); assert.equal(await activeRow.count(), 1);
    const cells = activeRow.locator('td'); assert.equal(await cells.nth(0).innerText(), '1');
    assert.equal(await cells.nth(1).innerText(), fixture.product.code); assert.equal(await cells.nth(2).innerText(), fixture.product.name);
    decimal((await cells.nth(3).innerText()).trim(), sourceIn.qty, 'visible source receipt quantity', false);
    result.sourceTrace = { sourceBillId: sourceIn.id, sourceLineId: sourceIn.lineId, title: await sourcePage.title(),
      sourceResponseSha256: hash(canonical(sourceDetail.data)), exactActiveRowVerified: true };
  } finally { if (sourcePage) await sourcePage.close(); }
  await waitValue('purchase-return-bill-no', returned.billNo); await drainClients();
  assert.deepEqual(await observe(fixture, '历史来源入库真实跳转'), fixture.expected);
  await openDocument('return', returned.billNo); await openPreview(returned);
  await page.getByTestId('purchase-return-replenishment-source-order-1').click(); await waitValue('purchase-bill-no', order.billNo); await drainClients();
  assert.deepEqual(await observe(fixture, '历史原订单真实跳转'), fixture.expected);
  check(true, '真实历史复核预览/取消零写，填理由恢复10；同版本/token/理由幂等且无二次库存/应付/审核，记录和两级真实来源可见');
}

async function delayedPreviewSwitch(fixture, reviewedReturn, otherReturn) {
  await openDocument('return', reviewedReturn.billNo); await drainClients();
  const before = await observe(fixture, 'preview-delay-before'), beforeRegistry = registry(fixture), firstReceipt = receipts.length;
  assert.deepEqual(before, fixture.expected);
  const pathname = `${types.return.api}/${reviewedReturn.billNo}/replenishment-preview`, pattern = `**${pathname}`;
  let release, ready, finished, held = false, delayedError = null, released = false, controlledReceipt;
  const releasePromise = new Promise(resolve => { release = resolve; });
  const readyPromise = new Promise(resolve => { ready = resolve; });
  const finishedPromise = new Promise(resolve => { finished = resolve; });
  const delayedRoute = async route => {
    if (held || route.request().method() !== 'GET') { await route.fallback(); return; }
    held = true;
    try {
      const response = await route.fetch(), text = await response.text(), data = JSON.parse(text);
      assert.equal(response.status(), 200); assert.equal(data.billId, reviewedReturn.id); assert.equal(data.status, 'LEGACY_REVIEWED');
      controlledReceipt = { transport: 'controlled-read-delay', state: 'RECEIPT', method: 'GET', pathname, status: response.status(), text, data, releasedAfterSwitch: false };
      receipts.push(controlledReceipt); await persist('preview-real-response-held'); ready(); await releasePromise;
      await route.fulfill({ response, body: text }); controlledReceipt.releasedAfterSwitch = true;
    } catch (error) {
      // A deliberate close may abort the original GET. Accept only the exact GET's recorded browser cancellation after release.
      const item = browserRequests.get(route.request());
      if (!released || !item?.failed || !controlledReceipt) delayedError = error;
      else controlledReceipt.cancelledAfterClose = true;
      await route.abort().catch(() => {}); ready();
    } finally { finished(); }
  };
  await page.route(pattern, delayedRoute);
  const watchdog = setTimeout(() => { delayedError ||= new Error('A219 delayed preview deadline'); ready(); release(); }, 15000);
  try {
    await page.getByTestId('purchase-return-replenishment-open').click(); await readyPromise; if (delayedError) throw delayedError;
    assert(held && controlledReceipt); await page.getByTestId('purchase-return-replenishment-cancel').click();
    await page.getByTestId('purchase-return-replenishment-dialog').waitFor({ state: 'hidden' });
    // Do not drain while holding the old GET. Switching documents may legitimately acquire an owned edit lock.
    await page.getByTestId('module-采购管理').hover(); await page.getByTestId('query-purchase-return-form').click();
    await page.getByTestId('tab-purchase-return-form-list').waitFor(); await page.getByTestId('list-keyword').fill(otherReturn.billNo);
    await page.getByTestId('list-query').click(); await page.getByTestId(`open-document-${otherReturn.billNo}`).click();
    await waitValue('purchase-return-bill-no', otherReturn.billNo);
    await page.getByTestId('purchase-return-replenishment-status').filter({ hasText: '已撤回恢复额度' }).waitFor();
    released = true; release(); await finishedPromise; if (delayedError) throw delayedError; await drainClients();
    await waitValue('purchase-return-bill-no', otherReturn.billNo); assert.equal(await page.getByTestId('purchase-return-replenishment-dialog').isVisible(), false);
    assert.equal((await page.getByTestId('purchase-return-replenishment-status').innerText()).trim(), '已撤回恢复额度');
    assert.equal(await page.getByTestId('purchase-return-replenishment-record-summary').count(), 0);
    const writes = receipts.slice(firstReceipt).filter(receipt => receipt.state === 'INTENT' && !['GET', 'HEAD', 'OPTIONS'].includes(receipt.method));
    assert(writes.every(receipt => receipt.method === 'POST' && /^\/api\/document-locks\/purchaseReturn\/[^/]+\/acquire$/.test(receipt.pathname)));
    const after = await observe(fixture, 'preview-delay-after'); assert.deepEqual(after, before); assert.deepEqual(registry(fixture), beforeRegistry);
    result.delayedPreview = { realBackendRead: true, heldBillId: reviewedReturn.id, visibleBillId: otherReturn.id,
      releasedAfterSwitch: controlledReceipt.releasedAfterSwitch, cancelledAfterClose: controlledReceipt.cancelledAfterClose === true,
      businessUnchanged: true, onlyOwnedLockAcquisitions: true };
    await persist('delayed-preview-context-confirmed');
    check(true, '真实历史preview响应延迟后关闭/换单：新单保持撤回状态、无旧复核记录或弹窗，14表完整不变');
  } finally {
    release(); clearTimeout(watchdog); await page.unroute(pattern, delayedRoute); if (held) await finishedPromise;
  }
}

let failure = null;
try {
  await mkdir(artifactDir, { recursive: true, mode: 0o700 }); result.sourcePins = await sourcePins();
  protectedBefore = protectedSnapshot(); publicLogBaseline = jsonSql(tableRowsSql('public', 'sys_operation_log')); await persist('planned');
  const fixture = await createFixture('main'); await initialize(fixture, false); await seedMasters(fixture);
  phase = 'normal-order-receive-return';
  const order = await createDraft(fixture, 'order', 100); await post(fixture, order, 'AUDIT');
  await orderFacts(fixture, order, '原订单100已审尚未入', quantities(0, 0, 0, 0, 100));
  const incoming = await createDraft(fixture, 'in', 100, order); await post(fixture, incoming, 'AUDIT', order);
  await orderFacts(fixture, order, '入100净履约100', quantities(100, 0, 100, 100, 0));
  const returned = await createDraft(fixture, 'return', 10, incoming);
  await orderFacts(fixture, order, '退10草稿无释放', quantities(100, 0, 100, 100, 0));
  await post(fixture, returned, 'AUDIT', order, incoming);
  await orderFacts(fixture, order, '审退10净90可补10', quantities(100, 10, 90, 90, 10));
  await browserSetup(fixture); await showOrderPage(fixture, order, quantities(100, 10, 90, 90, 10));
  phase = 'real-source-replenish'; const replacement = await selectAndReceiveTen(fixture, order);
  await orderFacts(fixture, order, '原单补10后毛110净100', quantities(110, 10, 100, 100, 0));
  await rejectReturnReverse(fixture, returned, order);
  phase = 'reverse-replacement-then-return'; await post(fixture, replacement, 'REVERSE', order);
  await orderFacts(fixture, order, '反审补入恢复10额度', quantities(100, 10, 90, 90, 10));
  await post(fixture, returned, 'REVERSE', order, incoming);
  await orderFacts(fixture, order, '反审退货撤回10额度', quantities(100, 0, 100, 100, 0));
  await showOrderPage(fixture, order, quantities(100, 0, 100, 100, 0));
  phase = 'controlled-historical-fixture';
  const legacyOrder = await createDraft(fixture, 'order', 100); await post(fixture, legacyOrder, 'AUDIT');
  const legacyIn = await createDraft(fixture, 'in', 100, legacyOrder); await post(fixture, legacyIn, 'AUDIT', legacyOrder);
  const legacyReturn = await createDraft(fixture, 'return', 10, legacyIn); await post(fixture, legacyReturn, 'AUDIT', legacyOrder, legacyIn);
  assert.equal(stock(fixture.expected, fixture.product.id).qty_on_hand, 190);
  await simulateLegacy(fixture, legacyOrder, legacyIn, legacyReturn);
  await orderFacts(fixture, legacyOrder, '受控历史毛100净90待复核10尚无额度', quantities(100, 10, 90, 100, 0, 10));
  await showOrderPage(fixture, legacyOrder, quantities(100, 10, 90, 100, 0, 10));
  phase = 'historical-preview-cancel-confirm-idempotency'; await historicalReviewUi(fixture, legacyOrder, legacyIn, legacyReturn);
  await orderFacts(fixture, legacyOrder, '历史确认净90可补10且库存金额不重过', quantities(100, 10, 90, 90, 10));
  await showOrderPage(fixture, legacyOrder, quantities(100, 10, 90, 90, 10));
  phase = 'delayed-read-context'; await delayedPreviewSwitch(fixture, legacyReturn, returned);
  assert.equal(result.screenshots.length, 4); assert.equal(fixture.expected.purchase_order.length, 2); assert.equal(fixture.expected.purchase_order_line.length, 2);
  assert.equal(fixture.expected.purchase_in.length, 3); assert.equal(fixture.expected.purchase_in_line.length, 3);
  assert.equal(fixture.expected.purchase_return.length, 2); assert.equal(fixture.expected.purchase_return_line.length, 2);
  assert.equal(documentRow(fixture, replacement).status, 'DRAFT'); assert.equal(documentRow(fixture, returned).status, 'DRAFT');
  assert.equal(documentRow(fixture, legacyReturn).status, 'AUDITED'); assert.equal(documentRow(fixture, legacyReturn).replenishment_basis.policy, 'HISTORICAL_REVIEW');
  assert.equal(fixture.expected.inv_stock_txn.length, 7); assert.equal(result.postedTraces.length, 7);
  assert.deepEqual(result.postedTraces.map(row => row.delta), [100, -10, 10, -10, 10, 100, -10]);
  assert.deepEqual(fixture.expected.inv_stock_opening, []); assert.equal(fixture.expected.inv_stock_balance.length, 1);
  assert.equal(stock(fixture.expected, fixture.product.id).qty_on_hand, 190); assert.equal(fixture.expected.ap_payable.length, 7);
  assert.equal(fixture.expected.ap_payable.reduce((sum, row) => sum + row.amount, 0), 1900); assert(fixture.expected.ap_payable.every(row => row.paid_amount === 0));
  assert.deepEqual(Object.fromEntries(fixture.expected.document_number_sequence.map(row => [row.document_type, row.last_number])), { purchaseOrder: 2, purchaseIn: 3, purchaseReturn: 2 });
  result.businessFacts = { accountSetId: fixture.account.id, schema: fixture.account.schemaName, scopeId: fixture.scopeId,
    documents: fixture.documents, exactTableCounts: Object.fromEntries(snapshotTables.map(table => [table, fixture.expected[table].length])),
    stockOnHand: 190, payableNetAmount: 1900, fullSnapshotSha256: hash(canonical(fixture.expected)),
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
  if (failure) result.failure = { phase: privateFailure?.phase || phase, kind: failure.name || 'Error', message: 'A219 failed; see protected recovery evidence' };
  const resultBytes = JSON.stringify(result, null, 2) + '\n'; await writeFile(durableResultPath, resultBytes, { flag: 'wx', mode: 0o600 }); await writeFile(resultPath, resultBytes, { mode: 0o600 });
}
console.log(JSON.stringify({ ok: result.ok, assertions: result.assertions.length, screenshots: result.screenshots, cleanup: result.cleanup.map(item => ({ label: item.label, ok: item.ok, errors: item.errors })), resultPath }, null, 2));
if (!result.ok) process.exitCode = 1;
