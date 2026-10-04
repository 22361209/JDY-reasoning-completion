#!/usr/bin/env node
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { createIsolatedAdminSessionFixture, createIsolatedRoleSessionFixture } from './helpers/regression-auth.mjs';
import { createOwnedAccountSetFixture, assertA214RejectedWriteLogAppend } from './helpers/regression-owned-account-set-fixture.mjs';

// Run only through run-regression-tier: it supplies the controlled SQL capability,
// run-owned identity ledger, request fences and parent environment invariants.
const root = path.resolve(import.meta.dirname, '..');
const apiBase = 'http://127.0.0.1:8080', frontend = 'http://127.0.0.1:5173/';
const token = randomBytes(8).toString('hex'), run = `A214-${token}`;
const artifactDir = path.join(root, 'verification/a214', token);
const privateDirectory = path.join(tmpdir(), `jdy-a214-${token}`);
const resultPath = path.join(root, 'verification/a214-opening-activation-regression.json');
const durableResultPath = path.join(artifactDir, 'result.json');
const businessTables = ['inv_stock_txn', 'inv_stock_opening', 'inv_stock_balance', 'other_stock_out_line', 'other_stock_out', 'md_product', 'sys_operation_log'];
const snapshotTables = [...businessTables, 'document_number_sequence'];
const inventoryTables = ['inv_stock_txn', 'inv_stock_opening', 'inv_stock_balance', 'document_number_sequence'];
const fixtures = [], actors = [], cookies = new Map(), actorProfiles = new Map(), requests = new Set(), browserRequests = new Map(), publicFailureLogs = [];
let browser, context, page, activationPage, protectedBefore, publicLogBaseline, recoveryIndex = 0, phase = 'prepare';
let unknown = false, recoveryFailed = false, clientsClosed = false, privateFailure = null;
const receipts = [];
const result = { ok: false, run, token, startedAt: new Date().toISOString(), assertions: [], artifacts: [], screenshots: [], cleanup: [],
  coverageDependencies: ['Backend integration methods prove exact locking races, failed posting rollback, historical zero/reversed/reservation facts, TEST exclusion and migration preservation.'],
  limits: ['Only the two run-owned schemas are writable. Master fixtures use one controlled SQL product per schema; all inventory facts come from the real opening and other-stock-out APIs.',
    'Any uncontrolled unknown write, unconfirmed lifecycle, changed complete row or failed client/fence closure retains the schema; no stock correction, unlock, business retry or broad deletion is used.'],
  recovery: { privateDirectory } };
const hash = value => createHash('sha256').update(value).digest('hex');
const canonical = value => Array.isArray(value) ? `[${value.map(canonical).join(',')}]` : value && typeof value === 'object'
  ? `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}` : JSON.stringify(value);
const same = (a, b) => canonical(a) === canonical(b);
const literal = value => value == null ? 'NULL' : `'${String(value).replaceAll("'", "''")}'`;
const uuid = value => assert.match(value, /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i);
function identifier(value) { assert.match(value, /^[a-z][a-z0-9_]{0,62}$/); return `"${value}"`; }
function check(value, message) { assert(value, message); result.assertions.push(message); }
function rememberFailure(error) { privateFailure ||= { phase, name: error?.name, message: String(error?.message), stderr: String(error?.stderr || '') }; }
function sql(statement) {
  assert(Buffer.byteLength(statement, 'utf8') < 120 * 1024, 'A214 controlled SQL exceeds UTF8 limit');
  try { return execFileSync('docker', ['exec', '-i', 'jdy-erp-postgres', 'psql', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-U', 'jdy', '-d', 'jdy_erp', '-c', statement],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 32 * 1024 * 1024 }).trim(); }
  catch (error) { rememberFailure(error); throw new Error('A214 controlled SQL failed; see private recovery'); }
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
    const state = { run, stage, capturedAt: new Date().toISOString(), unknown, recoveryFailed, clientsClosed, privateFailure, receipts, protectedBefore, publicLogBaseline, publicFailureLogs,
      actorProfiles: [...actorProfiles.values()],
      actors: actors.map(actor => ({ userId: actor.userId, username: actor.username, generation: actor.requestFenceGeneration })),
      fixtures: fixtures.map(({ controller, creator, admin, warehouseActor, ...fixture }) => ({ ...fixture, controller: controller?.evidence(),
        creatorId: creator?.userId, adminId: admin?.userId, warehouseActorId: warehouseActor?.userId })) };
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
  assert.deepEqual(protectedSnapshot(), protectedBefore, 'A214 changed original inventory/numbering/role state');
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
      assert(cookies.get(actor), 'A214 requires an explicit owned session');
      response = await fetch(`${apiBase}${pathname}`, { method, headers: { Cookie: cookies.get(actor), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(30000), redirect: 'error' });
      text = await response.text(); data = text ? JSON.parse(text) : {};
    } catch (error) { if (write) unknown = true; throw error; }
    if (write && response.status >= 500) unknown = true;
    const receipt = { ...intent, state: 'RECEIPT', status: response.status, data };
    if (write) { receipts.push(receipt); await persist('api-receipt'); }
    assert.equal(response.status, status, `A214 ${method} ${pathname} status`); return receipt;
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
    if (Date.now() >= deadline) { unknown = true; throw new Error('A214 request/body drain deadline'); }
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  for (const item of browserRequests.values()) if (item.write) {
    assert(!item.failed && item.body, 'A214 browser write lacks complete response'); await item.body;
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
  for (const row of before) assert.deepEqual(byId.get(row.id), row, 'A214 previously confirmed log changed');
  const added = after.filter(row => !before.some(old => old.id === row.id)); assert.equal(added.length, additions.length, 'A214 unexpected log count');
  const remaining = [...added];
  for (const expected of additions) {
    const matches = remaining.filter(row => row.action_code === expected.action && row.target_id === expected.targetId);
    assert.equal(matches.length, 1, 'A214 exact audit provenance missing'); const row = matches[0]; uuid(row.id);
    assert.equal(row.success, true); assert.equal(row.account_set_id, fixture.account.id); assert.equal(row.account_set_code, fixture.account.code);
    assert.equal(row.target_type, expected.targetType); assert.equal(row.target_no, expected.targetNo);
    if (expected.actor) { assert.equal(row.actor_type, 'USER'); assert.equal(row.operated_by, expected.actor.userId); assert.equal(row.actor_username, expected.actor.username); }
    else { assert.equal(row.actor_type, 'SYSTEM'); assert.equal(row.operated_by, null); assert.equal(row.actor_username, null); }
    remaining.splice(remaining.indexOf(row), 1);
  }
}
function noOtherChanges(fixture, next, allowed) {
  for (const table of snapshotTables) if (!allowed.includes(table)) assert.deepEqual(next[table], fixture.expected[table], `A214 unrelated ${table} changed`);
}
function sameFixed(before, after, fields) {
  const fixed = row => Object.fromEntries(Object.entries(row).filter(([key]) => !fields.includes(key)));
  assert.deepEqual(fixed(after), fixed(before), 'A214 immutable row drift');
}
async function confirm(fixture, next, stage) { fixture.expected = next; await persist(`${fixture.label}-${stage}`); }
async function createFixture(label) {
  const fixture = { label, productId: randomUUID(), productCode: `${run}-P`, productName: `${run}期初材料`, actors: [], expected: null, cleanup: {}, startedAt: new Date().toISOString() };
  fixtures.push(fixture); await persist(`${label}-plan`);
  fixture.creator = createIsolatedAdminSessionFixture(apiBase, { label: `a214_${label}_create`, autoManageRequestFence: true, allowForcedRedisRelease: true });
  actors.push(fixture.creator); fixture.actors.push(fixture.creator.userId);
  fixture.controller = createOwnedAccountSetFixture({ rootDir: root, apiBase, runId: run, label: `a214_${label}`, sql, owner: fixture.creator });
  await persist(`${label}-creation-intent`);
  try { fixture.account = await fixture.controller.create(); } catch (error) { unknown = true; throw error; }
  fixture.database = jsonSql('SELECT to_jsonb(current_database()::text)');
  fixture.scopeId = inventoryScope(fixture.database, fixture.account.schemaName);
  assert.notEqual(fixture.scopeId, fixture.account.id, 'A214 must distinguish inventory scope from platform account UUID');
  fixture.admin = createIsolatedAdminSessionFixture(apiBase, { label: `a214_${label}_admin`, accountSetCodes: [fixture.account.code],
    defaultAccountSetCode: fixture.account.code, autoManageRequestFence: true, allowForcedRedisRelease: true });
  actors.push(fixture.admin); fixture.actors.push(fixture.admin.userId); await fixture.controller.registerActor(fixture.admin);
  cookies.set(fixture.admin, await fixture.admin.login());
  if (label === 'isolation') {
    fixture.warehouseActor = createIsolatedRoleSessionFixture(apiBase, { label: 'a214_inventory', roleCode: 'WAREHOUSE', expectedRole: '仓库员',
      accountSetCodes: [fixture.account.code], defaultAccountSetCode: fixture.account.code, autoManageRequestFence: true, allowForcedRedisRelease: true });
    actors.push(fixture.warehouseActor); fixture.actors.push(fixture.warehouseActor.userId); await fixture.controller.registerActor(fixture.warehouseActor);
    cookies.set(fixture.warehouseActor, await fixture.warehouseActor.login());
  }
  fixture.metadata = jsonSql(metadataSql(fixture)); validateMetadata(fixture, fixture.metadata);
  fixture.expected = snapshot(fixture); assert(Object.values(fixture.expected).every(rows => rows.length === 0), 'A214 fresh schema has unexpected facts');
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
async function seedProduct(fixture) {
  const schema = identifier(fixture.account.schemaName);
  fixture.warehouse = jsonSql(`SELECT to_jsonb(w) FROM ${schema}.md_warehouse w WHERE code='CK-001' AND enabled AND audit_status='AUDITED'`);
  uuid(fixture.warehouse?.id); await persist(`${fixture.label}-product-intent`);
  let created;
  try {
    created = jsonSql(`BEGIN; SET LOCAL lock_timeout='5s';
      LOCK TABLE ${schema}.md_product IN SHARE ROW EXCLUSIVE MODE;
      DO $owned$ BEGIN IF (SELECT oid::text FROM pg_namespace WHERE nspname=${literal(fixture.account.schemaName)}) IS DISTINCT FROM ${literal(fixture.metadata.schemaOid)}
        OR EXISTS(SELECT 1 FROM ${schema}.md_product) THEN RAISE EXCEPTION 'A214 product collision or namespace drift'; END IF; END $owned$;
      INSERT INTO ${schema}.md_product(id,code,name,spec,unit,unit_id,category,product_category_id,default_warehouse_id,default_warehouse_code,is_purchase,is_inventory,is_produce,audit_status)
        SELECT ${literal(fixture.productId)}::uuid,${literal(fixture.productCode)},${literal(fixture.productName)},'A214',u.code,u.id,c.name,c.id,
          ${literal(fixture.warehouse.id)}::uuid,'CK-001',TRUE,TRUE,FALSE,'AUDITED' FROM ${schema}.md_unit u CROSS JOIN ${schema}.md_product_category c WHERE u.code='PCS' AND c.code='RAW'
        RETURNING to_jsonb(md_product); COMMIT;`);
  } catch (error) { unknown = true; throw error; }
  assert.equal(created.id, fixture.productId); assert.equal(created.code, fixture.productCode); assert.equal(created.audit_status, 'AUDITED'); assert.equal(created.version, 0);
  const next = snapshot(fixture); noOtherChanges(fixture, next, ['md_product']); assert.deepEqual(next.md_product, [created]);
  fixture.productReceipt = created; await confirm(fixture, next, 'product-seeded');
}
function openingBody(fixture, remark = `${run}已核对期初`) { return { expectedAccountSetId: fixture.account.id, lines: [{ productCode: fixture.productCode, warehouseCode: 'CK-001', qty: 100, unitCost: 1, remark }] }; }
async function saveOpening(fixture, actor) {
  const receipt = await api(actor, '/api/inventory/opening-stock', { method: 'PUT', body: openingBody(fixture) });
  assert.equal(receipt.data.ok, true); assert.equal(receipt.data.rows.length, 1); const id = receipt.data.rows[0].id; uuid(id);
  const next = snapshot(fixture); noOtherChanges(fixture, next, ['inv_stock_opening', 'inv_stock_balance', 'inv_stock_txn']);
  for (const table of ['inv_stock_opening', 'inv_stock_balance', 'inv_stock_txn']) assert.equal(next[table].length, 1);
  const opening = next.inv_stock_opening[0], balance = next.inv_stock_balance[0], txn = next.inv_stock_txn[0];
  assert.equal(opening.id, id); assert.equal(opening.qty, 100); assert.equal(opening.remark, openingBody(fixture).lines[0].remark); assert.equal(opening.updated_by, actor.userId);
  for (const row of [opening, balance, txn]) { uuid(row.id); assert.equal(row.account_set_id, fixture.scopeId); assert.equal(row.product_id, fixture.productId); assert.equal(row.warehouse_id, fixture.warehouse.id); }
  assert.equal(balance.qty_on_hand, 100); assert.equal(balance.qty_available, 100); assert.equal(balance.qty_reserved, 0); assert.equal(balance.version, 1);
  assert.equal(txn.txn_type, 'OPENING_STOCK'); assert.equal(txn.source_bill_type, 'OPENING_STOCK'); assert.equal(txn.source_bill_id, id); assert.equal(txn.source_bill_line_id, id);
  assert.equal(txn.qty_delta, 100); assert.equal(txn.qty_on_hand_after, 100); assert.equal(txn.trace_quality, 'CONTROLLED'); assert.equal(txn.posting_action, 'AUDIT');
  fixture.openingId = id; await confirm(fixture, next, 'opening-100'); assertOpen(await activation(actor, fixture));
}
async function saveDraft(fixture, actor) {
  const body = { billNo: '', billDate: new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Shanghai' }), department: 'A214', ownerName: 'A214', remark: run,
    lines: [{ productCode: fixture.productCode, warehouseCode: 'CK-001', qty: 20, unitPrice: 1, lineRemark: run }] };
  const receipt = await api(actor, '/api/other-stock-outs/draft', { method: 'POST', body, status: 201 });
  uuid(receipt.data.id); assert.equal(receipt.data.billNo, 'QTCK000001');
  fixture.document = { id: receipt.data.id, billNo: receipt.data.billNo };
  fixture.controller.recordNumberedDocument('otherStockOut', receipt.data.billNo);
  const next = snapshot(fixture); noOtherChanges(fixture, next, ['other_stock_out', 'other_stock_out_line', 'document_number_sequence']);
  assert.equal(next.other_stock_out.length, 1); assert.equal(next.other_stock_out_line.length, 1); assert.equal(next.document_number_sequence.length, 1);
  const header = next.other_stock_out[0], line = next.other_stock_out_line[0];
  assert.equal(header.id, fixture.document.id); assert.equal(header.bill_no, fixture.document.billNo); assert.equal(header.status, 'DRAFT'); assert.equal(header.version, 0);
  assert.equal(header.bill_date, body.billDate); assert.equal(header.remark, run); assert.equal(header.total_amount, 20);
  uuid(line.id); assert.equal(line.bill_id, header.id); assert.equal(line.product_id, fixture.productId); assert.equal(line.warehouse_id, fixture.warehouse.id);
  assert.equal(line.qty, 20); assert.equal(line.unit_price, 1); assert.equal(line.line_remark, run);
  fixture.document.lineId = line.id; await confirm(fixture, next, 'draft'); assertOpen(await activation(actor, fixture));
}
async function audit(fixture, actor, firstFormal) {
  const intent = firstFormal ? fixture.controller.beginAccountLifecycle('first-formal', actor, { id: fixture.document.id, billNo: fixture.document.billNo }) : null;
  const receipt = await api(actor, `/api/other-stock-outs/${fixture.document.billNo}/audit`, { method: 'POST' });
  assert.equal(receipt.data.id, fixture.document.id); assert.equal(receipt.data.status, 'AUDITED');
  const state = await activation(actor, fixture); if (firstFormal) fixture.controller.recordAccountLifecycle(intent, receipt, state);
  assert.equal(state.state, 'LOCKED'); assert.equal(state.lockReason, firstFormal ? 'FIRST_FORMAL_STOCK' : 'MANUAL');
  const next = snapshot(fixture); noOtherChanges(fixture, next, ['other_stock_out', 'inv_stock_balance', 'inv_stock_txn', 'sys_operation_log']);
  assert.equal(next.other_stock_out.length, 1); const header = next.other_stock_out[0];
  sameFixed(fixture.expected.other_stock_out[0], header, ['status', 'version', 'updated_at']); assert.equal(header.status, 'AUDITED'); assert.equal(header.version, 1);
  assert.equal(next.inv_stock_balance.length, 1); const balance = next.inv_stock_balance[0];
  sameFixed(fixture.expected.inv_stock_balance[0], balance, ['qty_on_hand', 'qty_available', 'version', 'updated_at']);
  assert.equal(balance.qty_on_hand, 80); assert.equal(balance.qty_available, 80); assert.equal(balance.qty_reserved, 0); assert.equal(balance.version, 2);
  assert.equal(next.inv_stock_txn.length, 2); const prior = fixture.expected.inv_stock_txn[0]; assert.deepEqual(next.inv_stock_txn.find(txn => txn.id === prior.id), prior);
  const txn = next.inv_stock_txn.find(row => row.id !== prior.id); uuid(txn.id); assert.equal(txn.account_set_id, fixture.scopeId);
  assert.equal(txn.product_id, fixture.productId); assert.equal(txn.warehouse_id, fixture.warehouse.id); assert.equal(txn.txn_type, 'OTHER_STOCK_OUT');
  assert.equal(txn.source_bill_type, 'OTHER_STOCK_OUT'); assert.equal(txn.source_bill_id, header.id); assert.equal(txn.source_bill_line_id, fixture.document.lineId);
  assert.equal(txn.source_bill_no, fixture.document.billNo); assert.equal(txn.posting_action, 'AUDIT'); assert.equal(txn.trace_quality, 'EXACT'); assert.equal(txn.qty_delta, -20); assert.equal(txn.qty_on_hand_after, 80);
  const logs = [{ action: 'AUDIT', targetId: header.id, targetType: 'other_stock_out', targetNo: fixture.document.billNo, actor }];
  if (firstFormal) logs.push({ action: 'ACTIVATE_INVENTORY', targetId: fixture.account.id, targetType: 'sys_account_set', targetNo: fixture.account.code });
  assertLogs(fixture, fixture.expected.sys_operation_log, next.sys_operation_log, logs);
  fixture.activation = state; await confirm(fixture, next, 'audited-80');
}
async function assertNoMutation(fixture, operation, message) {
  const before = snapshot(fixture), beforeRegistry = registry(fixture); assert.deepEqual(before, fixture.expected);
  for (const actor of actors.filter(actor => fixture.actors.includes(actor.userId))) actorProfile(actor);
  const startedAt = serverClock(), receiptIndex = receipts.length;
  await operation(); await drainClients(); const next = snapshot(fixture), finishedAt = serverClock();
  const writes = receipts.slice(receiptIndex).filter(receipt => receipt.state === 'RECEIPT');
  assert(writes.length <= 1, 'A214 invariant probe issued an unplanned second write');
  noOtherChanges(fixture, next, ['sys_operation_log']); assert.deepEqual(registry(fixture), beforeRegistry);
  const rejected = writes[0]?.status >= 400 ? writes[0] : null;
  if (rejected) {
    const profile = actorProfiles.get(rejected.actorId); assert(profile, 'A214 rejected write actor lacks a pre-request identity');
    const log = assertA214RejectedWriteLogAppend({ before: before.sys_operation_log, after: next.sys_operation_log,
      receipt: rejected, actor: profile, account: fixture.account, startedAt, finishedAt });
    (result.rejectedWriteAudits ||= []).push({ id: log.id, accountSetId: fixture.account.id, actorId: rejected.actorId,
      method: rejected.method, pathname: rejected.pathname, status: rejected.status, action: log.action_code, sha256: hash(canonical(log)) });
    await confirm(fixture, next, 'rejected-write-audit-confirmed');
  } else assert.deepEqual(next.sys_operation_log, before.sys_operation_log);
  check(true, rejected ? `${message}；原日志整集不变，仅追加一条已精确确认的HTTP失败审计` : message);
}
async function mainScenario(fixture) {
  const otherAccountId = randomUUID();
  for (const clearBusinessData of [false, true]) await assertNoMutation(fixture,
    () => api(fixture.admin, '/api/system/account-sets/current/initialize', { method: 'POST', body: { clearBusinessData, expectedAccountSetId: otherAccountId }, status: 409 }),
    `A：开放账套初始化${clearBusinessData}的expectedAccountSetId错配409且零写`);
  await initialize(fixture, false); await seedProduct(fixture); await saveOpening(fixture, fixture.admin); await saveDraft(fixture, fixture.admin);
  await assertNoMutation(fixture, () => api(fixture.admin, '/api/inventory/opening-stock', { method: 'PUT',
    body: { ...openingBody(fixture), expectedAccountSetId: otherAccountId }, status: 409 }), 'A：开放期初PUT身份错配409且期初100不变');
  for (const [body, status] of [[{}, 400], [{ expectedAccountSetId: otherAccountId }, 409]]) await assertNoMutation(fixture,
    () => api(fixture.admin, '/api/system/account-sets/current/inventory-activation', { method: 'POST', body, status }),
    `A：正式启用缺失或错配expectedAccountSetId返回${status}，不封存也不动账`);
  browser = await chromium.launch({ headless: true }); context = await browser.newContext({ viewport: { width: 1920, height: 1080 } }); trackBrowser(context, fixture.admin);
  // Share the already confirmed cookie. A second login would invalidate the API
  // session and would not represent two views of the same user's current state.
  const cookie = cookies.get(fixture.admin), equalIndex = cookie.indexOf('=');
  assert(equalIndex > 0); await context.addCookies([{ name: cookie.slice(0, equalIndex), value: cookie.slice(equalIndex + 1), url: frontend }]);
  page = await context.newPage(); activationPage = await context.newPage();
  for (const p of [page, activationPage]) { p.setDefaultTimeout(20000); p.setDefaultNavigationTimeout(20000); await p.goto(frontend, { waitUntil: 'domcontentloaded' }); }
  await openPage(page, '库存管理', 'opening-stock-settings', 'opening-stock-page');
  await page.getByTestId('opening-stock-activation').filter({ hasText: '期初开放' }).waitFor();
  assert.equal(await page.getByTestId('opening-stock-activation').getAttribute('data-state'), 'OPEN');
  assert.equal(await page.getByTestId('opening-stock-save').isDisabled(), false); assert.equal(await page.getByTestId('opening-qty-1').inputValue(), '100');
  const beforeFocus = snapshot(fixture), beforeWrites = receipts.filter(receipt => receipt.transport === 'browser' && receipt.state === 'RECEIPT').length;
  await page.getByTestId('opening-stock-add-row').click(); const firstProduct = page.getByTestId('opening-product-code-2'), firstWarehouse = page.getByTestId('opening-warehouse-code-2');
  await firstProduct.focus(); await firstProduct.pressSequentially('A184-FOCUS-1', { delay: 15 });
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-testid')), 'opening-product-code-2');
  await page.keyboard.press('Tab'); assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-testid')), 'opening-warehouse-code-2');
  await firstWarehouse.pressSequentially('A184-WH-1', { delay: 15 }); await page.getByTestId('opening-stock-add-row').click();
  assert.equal(await firstProduct.inputValue(), 'A184-FOCUS-1'); assert.equal(await firstWarehouse.inputValue(), 'A184-WH-1');
  const secondProduct = page.getByTestId('opening-product-code-3'); await secondProduct.focus(); await secondProduct.pressSequentially('A184-FOCUS-2', { delay: 15 });
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-testid')), 'opening-product-code-3');
  await page.getByTestId('opening-remove-3').click(); await page.getByTestId('opening-remove-2').click(); await drainClients();
  assert.deepEqual(snapshot(fixture), beforeFocus); assert.equal(receipts.filter(receipt => receipt.transport === 'browser' && receipt.state === 'RECEIPT').length, beforeWrites);
  check(true, 'A184-A166原OPEN合同在A独立开放账套复验：两条未保存行稳定键、连续输入焦点、Tab及删除保持，零服务器写入');
  await capture(page, 'opening-open-100');
  await openPage(activationPage, '系统设置', 'account-set-settings', 'account-set-settings-page');
  await activationPage.waitForFunction(() => document.querySelector('[data-testid="account-set-inventory-activation"]')?.getAttribute('data-state') === 'OPEN');
  assert.equal(await activationPage.getByTestId('account-set-inventory-activation').getAttribute('data-state'), 'OPEN');
  const intent = fixture.controller.beginAccountLifecycle('manual', fixture.admin);
  let confirmation = null;
  activationPage.once('dialog', async dialog => { confirmation = dialog.message(); await dialog.accept(); });
  const receipt = await browserAction(fixture.admin, activationPage, 'POST', '/api/system/account-sets/current/inventory-activation',
    () => activationPage.getByTestId('account-set-inventory-activate').click());
  assert.match(confirmation, /不可撤销/); assert(confirmation.includes(fixture.account.code));
  fixture.controller.recordAccountLifecycle(intent, receipt);
  const next = snapshot(fixture); noOtherChanges(fixture, next, ['sys_operation_log']);
  assertLogs(fixture, fixture.expected.sys_operation_log, next.sys_operation_log, [{ action: 'ACTIVATE_INVENTORY', targetId: fixture.account.id,
    targetType: 'sys_account_set', targetNo: fixture.account.code, actor: fixture.admin }]); await confirm(fixture, next, 'manual-activation');
  await activationPage.waitForFunction(() => document.querySelector('[data-testid="account-set-inventory-activation"]')?.getAttribute('data-state') === 'LOCKED');
  assert.equal(await activationPage.getByTestId('account-set-inventory-activate').isDisabled(), true);
  assert.equal(await activationPage.getByTestId('account-set-initialize').isDisabled(), true); await capture(activationPage, 'account-manual-locked');
  await audit(fixture, fixture.admin, false);
  await assertNoMutation(fixture, async () => {
    assert.equal(await page.getByTestId('opening-stock-activation').getAttribute('data-state'), 'OPEN');
    await page.getByTestId('opening-remark-1').fill(`${run}投产后只改备注`);
    await browserAction(fixture.admin, page, 'PUT', '/api/inventory/opening-stock', () => page.getByTestId('opening-stock-save').click(), 409);
    await page.waitForFunction(() => document.querySelector('[data-testid="opening-stock-activation"]')?.getAttribute('data-state') === 'LOCKED');
    assert.equal(await page.getByTestId('opening-stock-save').isDisabled(), true); assert.equal(await page.getByTestId('opening-remark-1').isDisabled(), true);
    assert.match(await page.getByTestId('opening-stock-activation').innerText(), /正常库存单据/); await capture(page, 'stale-opening-remark-rejected');
  }, 'A：期初100→页面正式启用→真实出库20→旧OPEN页仅改备注被409拒绝，余额80及期初/流水/version/日志整行保持');
  await assertNoMutation(fixture, () => api(fixture.admin, '/api/inventory/opening-stock', { method: 'PUT', body: openingBody(fixture, `${run}直接PUT`), status: 409 }),
    'A：直接PUT不能绕过投产锁，即使数量仍是100且只改备注');
  for (const clearBusinessData of [false, true]) await assertNoMutation(fixture,
    () => api(fixture.admin, '/api/system/account-sets/current/initialize', { method: 'POST', body: { clearBusinessData, expectedAccountSetId: fixture.account.id }, status: 409 }),
    `A：已投产初始化clearBusinessData=${clearBusinessData}拒绝且注册/编号/所有本轮业务/日志零变化`);
  await assertNoMutation(fixture, async () => {
    const replay = await api(fixture.admin, '/api/system/account-sets/current/inventory-activation', { method: 'POST', body: { expectedAccountSetId: fixture.account.id } }); assert.deepEqual(replay.data, fixture.activation);
  }, 'A：重复正式启用幂等，锁定时间、版本和日志不增加');
  // Finish every A browser/API mutation before B captures A as a protected tenant.
  await drainClients(); await browser.close(); assert.equal(browser.isConnected(), false); browser = null; clientsClosed = true;
  await assertProtected('main-complete');
}
async function isolationScenario(fixture, main) {
  await initialize(fixture, true); await seedProduct(fixture);
  const actor = fixture.warehouseActor, session = (await api(actor, '/api/system/session')).data;
  assert.equal(session.user.roleCode, 'WAREHOUSE'); assert(session.user.permissionCodes.includes('inventory.opening_stock.manage'));
  assert(session.user.permissionCodes.includes('inventory.other_stock_out.audit')); assert(!session.user.permissionCodes.includes('system.account_set.manage'));
  for (const method of ['GET', 'POST']) await assertNoMutation(fixture,
    () => api(actor, '/api/system/account-sets/current/inventory-activation', { method, ...(method === 'POST' ? { body: { expectedAccountSetId: fixture.account.id } } : {}), status: 403 }),
    `B：WAREHOUSE ${method}系统启用入口403，沿原期初权限读取状态`);
  await saveOpening(fixture, actor); await saveDraft(fixture, actor); await audit(fixture, actor, true);
  assert.deepEqual(snapshot(main), main.expected); assert.equal(registry(main).inventory_opening_lock_reason, 'MANUAL');
  check(true, 'B：新独立空schema初始化true正常，同编码物料期初/录单保持OPEN；无系统管理权限的WAREHOUSE首笔正式审核原子封存为FIRST_FORMAL_STOCK；A完整事实保持');
  await assertProtected('isolation-complete');
}
async function publicInitializationDenied(fixture) {
  // The creator's existing controlled public session is the only public writer;
  // both operations must reject before touching any existing shared data.
  cookies.set(fixture.creator, await fixture.creator.login('BLD-TEST'));
  const publicAccount = (await api(fixture.creator, '/api/system/session')).data.tenant; uuid(publicAccount.id);
  const profile = actorProfile(fixture.creator);
  const managedTables = jsonSql("SELECT jsonb_agg(table_name ORDER BY table_name) FROM public.sys_tenant_managed_table");
  assert(managedTables.length > 0); for (const table of managedTables) identifier(table);
  const managedSnapshot = () => jsonSql(`SELECT jsonb_build_object('tables',(SELECT jsonb_object_agg(name,digest) FROM (VALUES ${managedTables.map(table =>
    `(${literal(table)},(SELECT encode(public.digest(COALESCE(jsonb_agg(to_jsonb(r) ORDER BY to_jsonb(r)::text),'[]'::jsonb)::text,'sha256'),'hex') FROM public.${identifier(table)} r))`).join(',')}) s(name,digest)),
    'logs',(${tableRowsSql('public', 'sys_operation_log')}))`);
  const publicBefore = managedSnapshot();
  let expectedPublicLogs = publicBefore.logs;
  const before = protectedSnapshot(); const beforeAccounts = jsonSql("SELECT COALESCE(jsonb_agg(to_jsonb(a) ORDER BY id),'[]') FROM public.sys_account_set a");
  for (const clearBusinessData of [false, true]) {
    const startedAt = serverClock();
    const receipt = await api(fixture.creator, '/api/system/account-sets/current/initialize', { method: 'POST', body: { clearBusinessData, expectedAccountSetId: publicAccount.id }, status: 409 });
    const current = managedSnapshot(), finishedAt = serverClock();
    const log = assertA214RejectedWriteLogAppend({ before: expectedPublicLogs, after: current.logs, receipt, actor: profile, account: publicAccount, startedAt, finishedAt });
    for (const table of managedTables) if (table !== 'sys_operation_log') assert.equal(current.tables[table], publicBefore.tables[table], `A214 public ${table} changed`);
    expectedPublicLogs = current.logs; publicFailureLogs.push(log); await persist('public-rejected-write-audit-confirmed');
    assert.deepEqual(protectedSnapshot(), before);
    assert.deepEqual(jsonSql("SELECT COALESCE(jsonb_agg(to_jsonb(a) ORDER BY id),'[]') FROM public.sys_account_set a"), beforeAccounts);
  }
  result.publicInitialization = { clearFalse: 409, clearTrue: 409, managedTableCount: managedTables.length,
    baselineSha256: hash(canonical(publicBefore)), exactFailureLogIds: publicFailureLogs.map(log => log.id), priorLogsUnchanged: true };
  check(true, '共享public初始化true/false均409，原库存/期初/流水/编号/账套注册、其余受管表及角色权限保持；原日志整集不变且每次仅追加一条已确认失败审计');
}
function deleteOwnedBusiness(fixture) {
  assert(clientsClosed && fixture.cleanup.drained && fixture.cleanup.loggedOut && !unknown && !recoveryFailed);
  assert.deepEqual(snapshot(fixture), fixture.expected, 'A214 final complete rows differ from confirmed receipts');
  const schema = identifier(fixture.account.schemaName), catalog = jsonSql(metadataSql(fixture)); validateMetadata(fixture, catalog);
  assert.deepEqual(catalog, fixture.metadata, 'A214 deletion catalog changed');
  const idList = rows => rows.length ? rows.map(row => { uuid(row.id); return `${literal(row.id)}::uuid`; }).join(',') : 'NULL::uuid';
  const checks = businessTables.map(table => `IF (${tableRowsSql(fixture.account.schemaName, table)}) IS DISTINCT FROM ${literal(JSON.stringify(fixture.expected[table]))}::jsonb
    THEN RAISE EXCEPTION 'A214 full row CAS changed: ${table}'; END IF;`).join('\n');
  const deletions = businessTables.map(table => {
    const ids = idList(fixture.expected[table]);
    return `FOR dependency IN SELECT c.*,n.nspname AS source_schema,r.relname AS source_table,a.attname AS source_column,b.attname AS target_column
        FROM pg_constraint c JOIN pg_class r ON r.oid=c.conrelid JOIN pg_namespace n ON n.oid=r.relnamespace
        LEFT JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=c.conkey[1] LEFT JOIN pg_attribute b ON b.attrelid=c.confrelid AND b.attnum=c.confkey[1]
        WHERE c.contype='f' AND c.confrelid=${literal(`${fixture.account.schemaName}.${table}`)}::regclass LOOP
        IF cardinality(dependency.conkey)<>1 OR cardinality(dependency.confkey)<>1 OR dependency.target_column<>'id' OR dependency.source_schema<>${literal(fixture.account.schemaName)}
          THEN RAISE EXCEPTION 'A214 unknown deletion dependency'; END IF;
        EXECUTE format('SELECT count(*) FROM %I.%I WHERE %I IN (${ids.replaceAll("'", "''")})',dependency.source_schema,dependency.source_table,dependency.source_column) INTO reference_count;
        IF reference_count<>0 THEN RAISE EXCEPTION 'A214 live reference forbids deletion'; END IF;
      END LOOP;
      DELETE FROM ${schema}.${identifier(table)} WHERE id IN(${ids}); GET DIAGNOSTICS deleted_count=ROW_COUNT;
      IF deleted_count<>${fixture.expected[table].length} OR EXISTS(SELECT 1 FROM ${schema}.${identifier(table)}) THEN RAISE EXCEPTION 'A214 exact delete count mismatch'; END IF;`;
  }).join('\n');
  try {
    sql(`BEGIN; SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='30s';
      ${fixture.metadata.tables.map(table => `LOCK TABLE ${schema}.${identifier(table.name)} IN ACCESS EXCLUSIVE MODE;`).join('\n')}
      DO $a214$ DECLARE dependency record; reference_count bigint; deleted_count bigint; BEGIN
        IF (${metadataSql(fixture)}) IS DISTINCT FROM ${literal(JSON.stringify(fixture.metadata))}::jsonb THEN RAISE EXCEPTION 'A214 deletion identity/catalog drift'; END IF;
        ${checks} ${deletions}
      END $a214$; COMMIT;`);
  } catch (error) { unknown = true; throw error; }
  const after = snapshot(fixture); for (const table of businessTables) assert.deepEqual(after[table], []);
  assert.deepEqual(after.document_number_sequence, fixture.expected.document_number_sequence);
  fixture.cleanup.businessRemoved = true;
  fixture.cleanup.exactRows = Object.fromEntries(businessTables.map(table => [table, { ids: fixture.expected[table].map(row => row.id), sha256: hash(canonical(fixture.expected[table])) }]));
}
async function cleanupFixture(fixture) {
  const errors = []; const attempt = async (name, work) => { try { await work(); } catch (error) { rememberFailure(error); errors.push(name); } };
  if (!fixture.controller) return;
  await attempt('logout', async () => {
    for (const actor of actors.filter(actor => fixture.actors.includes(actor.userId))) if (cookies.has(actor)) await actor.logout(cookies.get(actor));
    fixture.cleanup.loggedOut = true;
  });
  await attempt('drain', async () => { await fixture.controller.drain({ clientsClosed }); fixture.cleanup.drained = true; });
  if (fixture.account && fixture.expected && fixture.cleanup.loggedOut && fixture.cleanup.drained && !unknown && !recoveryFailed) {
    await attempt('exact-business-delete', async () => { await persist(`${fixture.label}-before-delete`); deleteOwnedBusiness(fixture); await persist(`${fixture.label}-business-deleted`); });
  }
  await attempt('identities', async () => { await fixture.controller.cleanupIdentities(); fixture.cleanup.identitiesClosed = true; });
  await attempt('owned-schema', async () => { await fixture.controller.cleanup({ businessRestored: fixture.cleanup.businessRemoved === true && !unknown && !recoveryFailed }); fixture.cleanup.schemaRemoved = true; });
  fixture.cleanup.errors = errors; fixture.cleanup.ok = errors.length === 0; result.cleanup.push({ label: fixture.label, ...fixture.cleanup, controller: fixture.controller.evidence() });
  await persist(`${fixture.label}-closed`); if (errors.length) throw new Error(`A214 ${fixture.label} cleanup incomplete`);
}
let failure = null;
try {
  await mkdir(artifactDir, { recursive: true, mode: 0o700 }); protectedBefore = protectedSnapshot(); publicLogBaseline = jsonSql(tableRowsSql('public', 'sys_operation_log')); await persist('planned');
  phase = 'main'; const main = await createFixture('main'); await publicInitializationDenied(main); await mainScenario(main);
  phase = 'isolation'; const isolation = await createFixture('isolation'); await isolationScenario(isolation, main);
  result.businessComplete = true;
} catch (error) { rememberFailure(error); failure = error; }
finally {
  phase = 'cleanup';
  try { await drainClients(); if (browser) { await browser.close(); assert.equal(browser.isConnected(), false); browser = null; } clientsClosed = true; }
  catch (error) { unknown = true; rememberFailure(error); failure ||= error; }
  try { await persist('before-cleanup'); } catch (error) { failure ||= error; }
  for (const fixture of [...fixtures].reverse()) {
    try { await cleanupFixture(fixture); } catch (error) { failure ||= error; }
  }
  for (const actor of actors.filter(actor => !fixtures.some(fixture => fixture.controller?.hasActor(actor)))) {
    try { assert.equal((await actor.cleanup({ allowForcedRedisRelease: true })).closed, true); } catch (error) { rememberFailure(error); failure ||= error; }
  }
  try { if (protectedBefore) await assertProtected('final'); } catch (error) { rememberFailure(error); failure ||= error; }
  try { if (publicLogBaseline) { assert.deepEqual(jsonSql(tableRowsSql('public', 'sys_operation_log')), publicLogBaseline);
    result.publicLogsRestored = { originalRows: publicLogBaseline.length, confirmedFailureLogsRemoved: publicFailureLogs.map(log => log.id), originalFullRowsUnchanged: true }; } }
  catch (error) { rememberFailure(error); failure ||= error; }
  result.ok = !failure && result.businessComplete === true && result.cleanup.length === 2 && result.cleanup.every(item => item.ok);
  result.unknownWrite = unknown; result.recoveryFailed = recoveryFailed; result.clientsClosed = clientsClosed;
  result.endedAt = new Date().toISOString(); result.elapsedSeconds = (Date.parse(result.endedAt) - Date.parse(result.startedAt)) / 1000;
  if (failure) result.failure = { phase, kind: failure.name || 'Error', message: 'A214 failed; see protected recovery evidence' };
  const resultBytes = JSON.stringify(result, null, 2) + '\n';
  await writeFile(durableResultPath, resultBytes, { flag: 'wx', mode: 0o600 });
  await writeFile(resultPath, resultBytes, { mode: 0o600 });
}
console.log(JSON.stringify({ ok: result.ok, assertions: result.assertions.length, screenshots: result.screenshots, cleanup: result.cleanup.map(({ label, ok, errors }) => ({ label, ok, errors })), resultPath, durableResultPath }, null, 2));
if (!result.ok) process.exitCode = 1;
