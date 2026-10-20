#!/usr/bin/env node
import { regressionTarget } from "./helpers/regression-target-binding.mjs";
import { createManualContinuation, isManualSensitiveRequest } from "./helpers/regression-manual-continuation.mjs";
const manual = createManualContinuation("scripts/a220-document-role-regression.mjs");
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { createIsolatedAdminSessionFixture, createIsolatedRoleSessionFixture } from './helpers/regression-auth.mjs';
import { createOwnedAccountSetFixture } from './helpers/regression-owned-account-set-fixture.mjs';
import { createA220AdminContextReuse } from './helpers/a220-admin-context-reuse.mjs';

// Standard runner only: owned credential ledger, exact SQL capability and request fences.
// No substituted permissions, HTTP responses or browser download implementation.
const root = regressionTarget().repositoryRoot;
const apiBase = regressionTarget().apiOrigin, frontend = `${regressionTarget().frontendOrigin}/`;
const token = regressionTarget().runId.slice(0,16), run = `A220-${token}`;
const artifactDir = path.join(root, 'verification/a220/roles', token);
const privateDirectory = path.join(root, 'verification/a220/private', token);
const resultPath = path.join(root, 'verification/a220-document-role-regression.json');
const businessTables = ['inv_stock_txn', 'inv_stock_opening', 'inv_stock_balance', 'production_material_issue_line', 'production_material_issue',
  'production_task_material_snapshot', 'production_task', 'prod_bom_line', 'prod_bom', 'other_stock_in_line', 'other_stock_in',
  'sales_order_line', 'sales_order', 'purchase_order_line', 'purchase_order', 'ar_receivable', 'ap_payable', 'md_product', 'md_customer', 'md_supplier',
  'document_number_sequence', 'sys_operation_log'];
const snapshotTables = businessTables;
const inventoryTables = businessTables.filter(table => table !== 'sys_operation_log');
// Independent expected roles and capabilities: not generated from the implementation.
const roles = { R: ['read'], RC: ['read', 'create'], RA: ['read', 'audit'], RV: ['read', 'reverse'], RD: ['read', 'delete'], EMPTY: [] };
const types = {
  sales: { documentType: 'salesOrder', group: 'sales.order', module: '销售管理', form: 'sales-order-form', test: 'sales', api: '/api/sales-orders', output: 'sales-order', table: 'sales_order', lineTable: 'sales_order_line', foreignKey: 'order_id', deletion: 'delete' },
  purchase: { documentType: 'purchaseOrder', group: 'purchase.order', module: '采购管理', form: 'purchase-order-form', test: 'purchase', api: '/api/purchase-orders', output: 'purchase-order', table: 'purchase_order', lineTable: 'purchase_order_line', foreignKey: 'order_id', deletion: 'void' },
  inventory: { documentType: 'otherStockIn', group: 'inventory.other_stock_in', module: '库存管理', form: 'other-in-form', test: 'other-stock-in', api: '/api/other-stock-ins', output: 'other-stock-in', table: 'other_stock_in', lineTable: 'other_stock_in_line', foreignKey: 'bill_id', deletion: 'void' },
  production: { documentType: 'materialIssue', group: 'production.document', module: '生产管理', form: 'material-issue-form', test: 'material-issue', api: '/api/production/material-issues', output: 'material-issue', table: 'production_material_issue', lineTable: 'production_material_issue_line', foreignKey: 'issue_id', deletion: 'void' }
};
const fixtures = [], actors = [], sessionHandles = new Map(), actorProfiles = new Map(), requests = new Set(), browserRequests = new Map(), ownedRoles = [];
let browser, context, page, protectedBefore, publicLogBaseline, recoveryIndex = 0, phase = 'prepare';
let unknown = false, recoveryFailed = false, clientsClosed = false, privateFailure = null;
const receipts = [], privateFailures = [];
const result = { ok: false, run, token, startedAt: new Date().toISOString(), assertions: [], screenshots: [], artifacts: [], matrix: [], failures: [], cleanup: [],
  limits: ['Four real document representatives and 28 exact-role groups; the 13-group/180-route coverage belongs to separate backend/Vue gates.',
    'Internal Vue tabs have no invented URL route; direct entry means the actual App handler and real existing API URLs in this browser context.',
    'Known A220-OUT-01 is a failure if the real form CSV button produces no download. No synthetic anchor, copied Blob or mocked HTTP can satisfy it.',
    'Unknown writes or failed full-row ownership/CAS/fence checks retain recovery evidence and fixture; no original role, permission catalog or original tenant writes.',
    'Original-state assertions cover table-row digests, roles and catalog, not PostgreSQL sequence counters. Four owned masters use explicit tenant-local system_no values; no sequence is rewound.'],
  recovery: { privateDirectory } };
const hash = value => createHash('sha256').update(value).digest('hex');
const canonical = value => Array.isArray(value) ? `[${value.map(canonical).join(',')}]` : value && typeof value === 'object'
  ? `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}` : JSON.stringify(value);
const literal = value => value == null ? 'NULL' : `'${String(value).replaceAll("'", "''")}'`;
const uuid = value => assert.match(value, /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i);
function identifier(value) { assert.match(value, /^[a-z][a-z0-9_]{0,62}$/); return `"${value}"`; }
function check(value, message) { assert(value, message); result.assertions.push(message); }
function rememberFailure(error, stage = phase) {
  regressionTarget().reportFailure?.(error,stage);
  const detail = { phase, stage, name: 'Error', code: 'A220_CONTROLLED_OPERATION_FAILED' };
  privateFailure ||= detail; privateFailures.push(detail);
}
function safe(value) {
  return JSON.parse(JSON.stringify(value, (key, item) => {
    if (/^(password(?:_?hash)?|cookie|authorization|(?:session|access|refresh)[_-]?token|scope_token|active_session_token|suppliedCredentials)$/i.test(key)) throw new Error('MANUAL_SECRET_EXPORT_REFUSED');
    return item;
  }));
}
function sql(statement) {
  assert(Buffer.byteLength(statement, 'utf8') < 120 * 1024, 'A220 controlled SQL exceeds UTF8 limit');
  try { return execFileSync('docker', ['exec', '-i', regressionTarget().postgres.containerName, 'psql', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-U', regressionTarget().postgres.user, '-d', regressionTarget().postgres.database, '-c', statement],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 32 * 1024 * 1024 }).trim(); }
  catch (error) { rememberFailure(error); throw new Error('A220 controlled SQL failed; see private recovery'); }
}
const jsonSql = statement => JSON.parse(sql(statement));
// Each value is observed in the same SELECT; callers retain all complete-row assertions.
const combinedRead = queries => jsonSql(`SELECT jsonb_build_object(${Object.entries(queries)
  .map(([key, query]) => `${literal(key)},(${query})`).join(',')})`);
async function persist(stage) {
  try {
    await mkdir(privateDirectory, { recursive: true, mode: 0o700 });
    const file = path.join(privateDirectory, `${String(recoveryIndex++).padStart(4, '0')}-${stage}.json`);
    const state = safe({ run, stage, unknown, recoveryFailed, clientsClosed, privateFailure, privateFailures, receipts, protectedBefore, publicLogBaseline, ownedRoles, initialRoleMetadata,
      actors: actors.map(actor => ({ userId: actor.userId, username: actor.username, generation: actor.requestFenceGeneration })),
      fixtures: fixtures.map(({ controller, creator, admin, roleActors, ...fixture }) => ({ ...fixture, controller: controller?.evidence(), creatorId: creator?.userId, adminId: admin?.userId })) });
    const bytes = JSON.stringify(state, null, 2) + '\n'; await writeFile(file, bytes, { flag: 'wx', mode: 0o600 });
    result.recovery.lastStage = { path: file, sha256: hash(bytes) };
  } catch (error) { recoveryFailed = true; throw error; }
}
function tableRowsSql(schema, table) { return `SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY id),'[]'::jsonb) FROM ${identifier(schema)}.${identifier(table)} r`; }
function snapshotSql(fixture) { return `SELECT jsonb_build_object(${snapshotTables.map(table => `${literal(table)},(${tableRowsSql(fixture.account.schemaName, table)})`).join(',')})`; }
const snapshot = fixture => jsonSql(snapshotSql(fixture));
const serverClockSql = 'SELECT to_jsonb(clock_timestamp()::text)';
function actorProfile(actor) {
  if (!actorProfiles.has(actor.userId)) {
    const profile = jsonSql(`SELECT jsonb_build_object('userId',id::text,'username',username,'displayName',display_name) FROM public.sys_user WHERE id=${literal(actor.userId)}::uuid AND username=${literal(actor.username)}`);
    assert.equal(profile?.userId, actor.userId); assert.equal(profile.username, actor.username); actorProfiles.set(actor.userId, profile);
  }
  return actorProfiles.get(actor.userId);
}
const registrySql = fixture => `SELECT to_jsonb(a) FROM public.sys_account_set a WHERE id=${literal(fixture.account.id)}::uuid`;
const registry = fixture => jsonSql(registrySql(fixture));
function protectedSnapshot() {
  const ownedSchemas = fixtures.flatMap(fixture => fixture.account ? [fixture.account.schemaName] : []);
  const schemasSql = `SELECT COALESCE(jsonb_agg(DISTINCT schema_name ORDER BY schema_name),'[]'::jsonb) FROM public.sys_account_set WHERE schema_name<>''${ownedSchemas.length ? ` AND schema_name NOT IN (${ownedSchemas.map(literal).join(',')})` : ''}`;
  // Only the original schema roster is fixed. All rows/digests and the current roster are read afresh.
  const schemas = protectedBefore
    ? [...new Set(Object.keys(protectedBefore.business).map(key => key.split('.')[0]))].sort()
    : jsonSql(schemasSql);
  const roleIds = ownedRoles.filter(role => role.confirmed && !role.removed).map(role => { uuid(role.id); return `${literal(role.id)}::uuid`; }).join(',') || 'NULL::uuid';
  const exclude = roleIds === 'NULL::uuid' ? '' : ` WHERE r.id NOT IN (${roleIds})`;
  const excludePermissions = roleIds === 'NULL::uuid' ? '' : ` WHERE r.role_id NOT IN (${roleIds})`;
  const observed = jsonSql(`SELECT jsonb_build_object('schemas',(${schemasSql}),'business',(SELECT jsonb_object_agg(scope,digest) FROM (VALUES ${schemas.flatMap(schema => inventoryTables.map(table =>
    `(${literal(`${schema}.${table}`)},(SELECT encode(public.digest(COALESCE(jsonb_agg(to_jsonb(r) ORDER BY to_jsonb(r)::text),'[]'::jsonb)::text,'sha256'),'hex') FROM ${identifier(schema)}.${identifier(table)} r))`)).join(',')}) s(scope,digest)),
    'admin',(SELECT encode(public.digest(COALESCE(jsonb_agg(to_jsonb(r) ORDER BY id),'[]'::jsonb)::text,'sha256'),'hex') FROM public.sys_user r WHERE username='admin'),
    'roles',(SELECT encode(public.digest(COALESCE(jsonb_agg(to_jsonb(r) ORDER BY id),'[]'::jsonb)::text,'sha256'),'hex') FROM public.sys_role r${exclude}),
    'permissions',(SELECT encode(public.digest(COALESCE(jsonb_agg(to_jsonb(r) ORDER BY id),'[]'::jsonb)::text,'sha256'),'hex') FROM public.sys_permission r${excludePermissions}),
    'catalog',(SELECT encode(public.digest(COALESCE(jsonb_agg(to_jsonb(r) ORDER BY permission_code),'[]'::jsonb)::text,'sha256'),'hex') FROM public.sys_permission_catalog r))`);
  assert.deepEqual(observed.schemas, schemas, 'A220 original schema roster changed');
  const { schemas: currentSchemas, ...state } = observed; return state;
}
async function assertProtected(stage) { assert.deepEqual(protectedSnapshot(), protectedBefore, `A220 original state changed: ${stage}`); (result.protectedChecks ||= []).push(stage); await persist(`protected-${stage}`); }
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
  if(!sessionHandles.has(actor))await openActorSession(actor);
  if(adminReuse.has(actor))await adminReuse.verify(actor);
  const write = !['GET', 'HEAD', 'OPTIONS'].includes(method);
  const intent = { transport: 'api', actorId: actor.userId, method, pathname, body, sentAt: new Date().toISOString() };
  if (write) { receipts.push({ ...intent, state: 'INTENT' }); await persist('api-intent'); }
  return track((async () => {
    let response, text, data, parseError;
    try {
      assert(sessionHandles.get(actor), 'A220 requires an explicit owned session');
      response = await manual.opaqueOwnership('request-with-session',{sessionHandle:sessionHandles.get(actor),baseUrl:apiBase,pathname,
        options:{method,...(body===undefined?{}:{body}),timeoutMs:30000}});
      text = response.text;
    } catch (error) { if (write) unknown = true; throw error; }
    if (write && response.status >= 500) unknown = true;
    try { data = text ? JSON.parse(text) : {}; } catch (error) { parseError = String(error.message); if (write) unknown = true; }
    const receipt = { ...intent, state: 'RECEIPT', status: response.status, contentType: response.contentType, text, data, parseError };
    receipts.push(receipt); await persist('api-receipt');
    if (write || response.contentType?.includes('json')) assert.equal(parseError, undefined, 'A220 response is not valid JSON');
    assert.equal(response.status, status, `A220 ${method} ${pathname} status`); return receipt;
  })());
}
async function trackBrowser(browserContext, actor) {
  await browserContext.route('**/api/**', async route => {
    const request = route.request();
    if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method())) {
      receipts.push({ transport: 'browser', state: 'INTENT', actorId: actor.userId,
        method: request.method(), pathname: new URL(request.url()).pathname,
        ...(isManualSensitiveRequest(request) ? { manualMetadataOnly: true } : { body: request.postDataJSON() }) });
      try { await persist('browser-request-intent'); } catch (error) { await route.abort(); throw error; }
    }
    await route.continue();
  });
  const origins = new Set([new URL(frontend).origin, new URL(apiBase).origin]);
  browserContext.on('request', request => {
    const url = new URL(request.url()); if (!origins.has(url.origin) || !url.pathname.startsWith('/api/')) return;
    browserRequests.set(request, { actorId: actor.userId, method: request.method(), pathname: url.pathname,
      write: !['GET', 'HEAD', 'OPTIONS'].includes(request.method()), manualMetadataOnly: isManualSensitiveRequest(request), terminal: false, body: null });
  });
  browserContext.on('response', response => {
    const item = browserRequests.get(response.request()); if (!item) return;
    item.status = response.status();
    item.body = track((async () => {
      try {
        if (item.manualMetadataOnly) {
          assert.equal(await response.finished(), null, 'A220 manual response must complete');
          if (item.status >= 500) unknown = true;
          receipts.push({ transport: 'browser', state: 'RECEIPT', actorId: item.actorId, method: item.method,
            pathname: item.pathname, status: item.status, manualMetadataOnly: true });
          await persist('browser-manual-metadata-receipt'); return;
        }
        const bytes = await response.body(); if (item.write && item.status >= 500) unknown = true;
        if (item.write) {
          const text = bytes.toString('utf8'); let data, parseError;
          try { data = text ? JSON.parse(text) : {}; } catch (error) { parseError = String(error.message); unknown = true; }
          receipts.push({ transport: 'browser', state: 'RECEIPT', actorId: item.actorId, method: item.method,
            pathname: item.pathname, status: item.status, text, data, parseError }); await persist('browser-response-receipt');
          assert.equal(parseError, undefined, 'A220 browser write returned invalid JSON; raw response retained');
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
    if (Date.now() >= deadline) { unknown = true; throw new Error('A220 request/body drain deadline'); }
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  for (const item of browserRequests.values()) if (item.write) {
    assert(!item.failed && item.body, 'A220 browser write lacks complete response'); await item.body;
  }
}
async function createFixture(label) {
  const fixture = { label, actors: [], expected: null, cleanup: {}, startedAt: new Date().toISOString() };
  fixtures.push(fixture); await persist(`${label}-plan`);
  fixture.creator = createIsolatedAdminSessionFixture(apiBase, { label: `a220_${label}_create`, autoManageRequestFence: true, allowForcedRedisRelease: true });
  actors.push(fixture.creator); fixture.actors.push(fixture.creator.userId);
  fixture.controller = createOwnedAccountSetFixture({ rootDir: root, apiBase, runId: run, label: `a220_${label}`, sql, owner: fixture.creator });
  await persist(`${label}-creation-intent`);
  try { fixture.account = await fixture.controller.create(); } catch (error) { unknown = true; throw error; }
  fixture.database = jsonSql('SELECT to_jsonb(current_database()::text)');
  fixture.scopeId = scopeUuid(fixture.database, fixture.account.schemaName);
  assert.notEqual(fixture.scopeId, fixture.account.id, 'A220 must distinguish inventory scope from platform account UUID');
  fixture.admin = createIsolatedAdminSessionFixture(apiBase, { label: `a220_${label}_admin`, accountSetCodes: [fixture.account.code],
    defaultAccountSetCode: fixture.account.code, autoManageRequestFence: true, allowForcedRedisRelease: true });
  actors.push(fixture.admin); fixture.actors.push(fixture.admin.userId); await fixture.controller.registerActor(fixture.admin);
  await openActorSession(fixture.admin);
  fixture.metadata = jsonSql(metadataSql(fixture)); validateMetadata(fixture, fixture.metadata);
  fixture.expected = snapshot(fixture); assert(Object.values(fixture.expected).every(rows => rows.length === 0), 'A220 fresh schema has unexpected facts');
  await persist(`${label}-created`); return fixture;
}
function scopeUuid(database, schema) {
  const bytes = createHash('md5').update(`inventory:${database}:${schema}`).digest(); bytes[6] = (bytes[6] & 15) | 48; bytes[8] = (bytes[8] & 63) | 128;
  const h = bytes.toString('hex'); return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
function noOtherChanges(before, next, allowed) { for (const table of snapshotTables) if (!allowed.includes(table)) assert.deepEqual(next[table], before[table], `A220 unexpected ${table} mutation`); }
async function adopt(fixture, stage, allowed, validate = () => {}) {
  await drainClients(); const observed = combinedRead({ snapshot: snapshotSql(fixture), ...(fixture.businessRegistry ? { registry: registrySql(fixture) } : {}) });
  const next = observed.snapshot; noOtherChanges(fixture.expected, next, allowed); validate(next, fixture.expected);
  for (const old of fixture.expected.sys_operation_log) assert.deepEqual(next.sys_operation_log.find(row => row.id === old.id), old, 'prior log changed');
  if (fixture.businessRegistry) assert.deepEqual(observed.registry, fixture.businessRegistry);
  fixture.expected = next; await persist(stage); return next;
}
async function initializeFixture(fixture) {
  for (const operation of ['initialize', 'manual']) {
    const intent = fixture.controller.beginAccountLifecycle(operation, fixture.admin); await persist(`lifecycle-${operation}-intent`);
    const receipt = await api(fixture.admin, `/api/system/account-sets/current/${operation === 'initialize' ? 'initialize' : 'inventory-activation'}`, {
      method: 'POST', body: { expectedAccountSetId: fixture.account.id, ...(operation === 'initialize' ? { clearBusinessData: false } : {}) } });
    fixture.controller.recordAccountLifecycle(intent, receipt); await adopt(fixture, `lifecycle-${operation}-confirmed`, ['sys_operation_log']);
  }
  fixture.businessRegistry = registry(fixture); assert.equal(fixture.businessRegistry.initialized, true); assert.equal(fixture.businessRegistry.inventory_opening_locked, true);
}
async function seedMasters(fixture) {
  const schema = identifier(fixture.account.schemaName);
  fixture.references = jsonSql(`SELECT jsonb_build_object('warehouse',(SELECT to_jsonb(r) FROM ${schema}.md_warehouse r WHERE code='CK-001' AND enabled AND audit_status='AUDITED'),
    'unit',(SELECT to_jsonb(r) FROM ${schema}.md_unit r WHERE code='PCS'), 'category',(SELECT to_jsonb(r) FROM ${schema}.md_product_category r WHERE code='RAW'),
    'workshop',(SELECT to_jsonb(r) FROM ${schema}.md_production_department r WHERE code='HJ' AND enabled AND audit_status='AUDITED'))`);
  for (const row of Object.values(fixture.references)) uuid(row.id);
  fixture.product = { id: randomUUID(), code: `${run}-MAT`, name: `${run}岗位物料`, systemNo: 1 };
  fixture.finished = { id: randomUUID(), code: `${run}-FG`, name: `${run}产成品`, systemNo: 2 };
  fixture.customer = { id: randomUUID(), code: `${run}-CUS`, name: `${run}客户`, systemNo: 1 };
  fixture.supplier = { id: randomUUID(), code: `${run}-SUP`, name: `${run}供应商`, systemNo: 1 };
  receipts.push({ transport: 'sql', state: 'INTENT', kind: 'exact-owned-masters', account: fixture.account, references: fixture.references, product: fixture.product, finished: fixture.finished, customer: fixture.customer, supplier: fixture.supplier });
  await persist('master-intent'); const { warehouse, unit, category, workshop } = fixture.references;
  let inserted;
  try {
    inserted = jsonSql(`BEGIN; SET LOCAL lock_timeout='5s'; LOCK TABLE ${schema}.md_product,${schema}.md_customer,${schema}.md_supplier IN SHARE ROW EXCLUSIVE MODE;
      DO $seed$ BEGIN IF (${metadataSql(fixture)}) IS DISTINCT FROM ${literal(JSON.stringify(fixture.metadata))}::jsonb
        OR (SELECT to_jsonb(a) FROM public.sys_account_set a WHERE id=${literal(fixture.account.id)}::uuid) IS DISTINCT FROM ${literal(JSON.stringify(fixture.businessRegistry))}::jsonb
        OR (SELECT to_jsonb(r) FROM ${schema}.md_warehouse r WHERE id=${literal(warehouse.id)}::uuid) IS DISTINCT FROM ${literal(JSON.stringify(warehouse))}::jsonb
        OR (SELECT to_jsonb(r) FROM ${schema}.md_unit r WHERE id=${literal(unit.id)}::uuid) IS DISTINCT FROM ${literal(JSON.stringify(unit))}::jsonb
        OR (SELECT to_jsonb(r) FROM ${schema}.md_product_category r WHERE id=${literal(category.id)}::uuid) IS DISTINCT FROM ${literal(JSON.stringify(category))}::jsonb
        OR (SELECT to_jsonb(r) FROM ${schema}.md_production_department r WHERE id=${literal(workshop.id)}::uuid) IS DISTINCT FROM ${literal(JSON.stringify(workshop))}::jsonb
        OR EXISTS(SELECT 1 FROM ${schema}.md_product) OR EXISTS(SELECT 1 FROM ${schema}.md_customer) OR EXISTS(SELECT 1 FROM ${schema}.md_supplier)
        THEN RAISE EXCEPTION 'A220 seed identity/collision'; END IF; END $seed$;
      WITH customers AS (INSERT INTO ${schema}.md_customer(id,system_no,code,name,enabled,audit_status) VALUES(${literal(fixture.customer.id)}::uuid,${fixture.customer.systemNo},${literal(fixture.customer.code)},${literal(fixture.customer.name)},TRUE,'AUDITED') RETURNING *),
      suppliers AS (INSERT INTO ${schema}.md_supplier(id,system_no,code,name,enabled,audit_status) VALUES(${literal(fixture.supplier.id)}::uuid,${fixture.supplier.systemNo},${literal(fixture.supplier.code)},${literal(fixture.supplier.name)},TRUE,'AUDITED') RETURNING *),
      products AS (INSERT INTO ${schema}.md_product(id,system_no,code,name,spec,unit,unit_id,category,product_category_id,default_warehouse_id,default_warehouse_code,default_workshop_id,enabled,is_purchase,is_inventory,is_sale,is_produce,audit_status)
        SELECT v.id::uuid,v.system_no,v.code,v.name,'A220','PCS',${literal(unit.id)}::uuid,${literal(category.name)},${literal(category.id)}::uuid,${literal(warehouse.id)}::uuid,'CK-001',
        CASE WHEN v.produce THEN ${literal(workshop.id)}::uuid ELSE NULL END,TRUE,NOT v.produce,TRUE,TRUE,v.produce,'AUDITED'
        FROM (VALUES ${[[fixture.product, false], [fixture.finished, true]].map(([p, produce]) => `(${literal(p.id)},${p.systemNo},${literal(p.code)},${literal(p.name)},${produce})`).join(',')}) v(id,system_no,code,name,produce) RETURNING *)
      SELECT jsonb_build_object('md_customer',(SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM customers r),'md_supplier',(SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM suppliers r),'md_product',(SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM products r)); COMMIT;`);
  } catch (error) { unknown = true; throw error; }
  receipts.push({ transport: 'sql', state: 'RECEIPT', kind: 'exact-owned-masters', rows: inserted }); await persist('master-receipt');
  await adopt(fixture, 'master-confirmed', ['md_product', 'md_customer', 'md_supplier'], next => {
    for (const table of Object.keys(inserted)) assert.deepEqual(next[table], inserted[table]);
    for (const [table, key] of [['md_product', 'product'], ['md_product', 'finished'], ['md_customer', 'customer'], ['md_supplier', 'supplier']])
      assert.equal(next[table].find(row => row.id === fixture[key].id)?.system_no, fixture[key].systemNo);
  });
}
function draftBody(fixture, config, billNo = '', remark = run) {
  const line = { productId: fixture.product.id, productCode: fixture.product.code, warehouseCode: 'CK-001', qty: 1, unitPrice: 1, taxRate: 0, lineRemark: remark };
  if (config.documentType === 'materialIssue') return { billNo, sourceOrderNo: fixture.task.billNo, materialWarehouseCode: 'CK-001', remark, lines: [{ ...line, lineNo: 1, sourceLineNo: 1 }] };
  return { billNo, billDate: '2026-10-06', customerCode: fixture.customer.code, supplierCode: fixture.supplier.code, currency: 'CNY', department: '岗位验收', ownerName: run, remark, lines: [line] };
}
const rowByBill = (state, config, billNo) => state[config.table].find(row => row.bill_no === billNo);
const onHand = (state, fixture) => state.inv_stock_balance.filter(row => row.product_id === fixture.product.id).reduce((sum, row) => sum + Number(row.qty_on_hand), 0);
async function confirmDocumentWrite(fixture, config, action, receipt, billNo) {
  const before = fixture.expected, old = rowByBill(before, config, billNo);
  const permitted = [config.table, 'sys_operation_log'];
  if (action === 'save' || action === 'delete') permitted.push(config.lineTable);
  if (action === 'save') permitted.push('document_number_sequence');
  if (['audit', 'reverse'].includes(action) && ['otherStockIn', 'materialIssue'].includes(config.documentType)) permitted.push('inv_stock_txn', 'inv_stock_balance');
  if (['audit', 'reverse'].includes(action) && config.documentType === 'materialIssue') permitted.push('production_task', 'production_task_material_snapshot');
  const newBillNo = billNo || receipt.data.billNo; assert.equal(typeof newBillNo, 'string'); assert(newBillNo);
  let deletedProof;
  if (action === 'delete') {
    assert(old && old.status === 'DRAFT'); assert.equal(receipt.method, 'DELETE'); assert.equal(receipt.status, 200);
    assert.equal(receipt.pathname, `${config.api}/${billNo}`); assert.equal(receipt.data.id, old.id); assert.equal(receipt.data.billNo, old.bill_no);
    deletedProof = { documentType: config.documentType, header: structuredClone(old), actorId: receipt.actorId, receipt: structuredClone(receipt), confirmed: false };
    (fixture.deletedDocuments ||= []).push(deletedProof); await persist('deleted-document-success-receipt');
  }
  const next = await adopt(fixture, `${config.documentType}-${action}`, permitted, rows => {
    const row = rowByBill(rows, config, newBillNo);
    if (action === 'delete') assert.equal(row, undefined);
    else { assert(row); uuid(row.id); assert.equal(row.status, action === 'audit' ? 'AUDITED' : action === 'void' ? 'VOID' : 'DRAFT');
      if (action === 'save') assert.equal(row.remark, String(receipt.body.remark).trim(), 'saved header must contain actual submitted remark'); }
    const id = row?.id || old?.id; assert(id);
    assert.deepEqual(rows[config.table].filter(item => item.id !== id), before[config.table].filter(item => item.id !== id));
    assert.deepEqual(rows[config.lineTable].filter(item => item[config.foreignKey] !== id), before[config.lineTable].filter(item => item[config.foreignKey] !== id));
    let delta = 0;
    if (['audit', 'reverse'].includes(action)) {
      const qty = before[config.lineTable].filter(item => item[config.foreignKey] === id).reduce((sum, line) => sum + Number(line.qty), 0);
      delta = (config.documentType === 'otherStockIn' ? 1 : config.documentType === 'materialIssue' ? -1 : 0) * qty * (action === 'audit' ? 1 : -1);
      if (Object.is(delta, -0)) delta = 0;
      if (config.documentType === 'materialIssue') {
        const prior = before.production_task_material_snapshot.find(item => item.task_id === fixture.task.id && item.line_no === 1);
        const current = rows.production_task_material_snapshot.find(item => item.id === prior.id); assert.equal(Number(current.issued_qty), Number(prior.issued_qty) - delta);
      }
    }
    assert.equal(onHand(rows, fixture), onHand(before, fixture) + delta);
    const newTxns = rows.inv_stock_txn.filter(item => !before.inv_stock_txn.some(prior => prior.id === item.id));
    assert.equal(newTxns.reduce((sum, item) => sum + Number(item.qty_delta), 0), delta);
    if (delta) { assert.equal(newTxns.length, 1); assert.equal(newTxns[0].source_bill_id, id); }
    else assert.equal(newTxns.length, 0);
  });
  if (deletedProof) { deletedProof.confirmed = true; await persist('deleted-document-confirmed'); }
  return { billNo: newBillNo, id: rowByBill(next, config, newBillNo)?.id || old.id };
}
async function makeDraft(fixture, config, actor, label, qty = 1) {
  const body = draftBody(fixture, config, '', `${run}-${label}`); body.lines[0].qty = qty;
  const receipt = await api(actor, `${config.api}/draft`, { method: 'POST', body, status: 201 });
  return confirmDocumentWrite(fixture, config, 'save', receipt, '');
}
async function apiPost(fixture, config, actor, doc, action) {
  const receipt = await api(actor, `${config.api}/${doc.billNo}/${action}`, { method: 'POST' });
  return confirmDocumentWrite(fixture, config, action, receipt, doc.billNo);
}
async function productionPrerequisites(fixture) {
  fixture.bootstrap = await makeDraft(fixture, types.inventory, fixture.admin, 'bootstrap', 100);
  await apiPost(fixture, types.inventory, fixture.admin, fixture.bootstrap, 'audit');
  fixture.bomCode = `${run}-BOM`;
  const bom = await api(fixture.admin, '/api/production/boms', { method: 'POST', status: 201, body: { code: fixture.bomCode, productCode: fixture.finished.code, qty: 1, remark: run, lines: [{ materialCode: fixture.product.code, qty: 1 }] } });
  uuid(bom.data.id); fixture.bomId = bom.data.id;
  await adopt(fixture, 'bom-saved', ['prod_bom', 'prod_bom_line', 'sys_operation_log'], next => { assert.equal(next.prod_bom.length, 1); assert.equal(next.prod_bom[0].id, bom.data.id); });
  await api(fixture.admin, `/api/production/boms/${fixture.bomCode}/audit`, { method: 'POST' });
  await adopt(fixture, 'bom-audited', ['prod_bom', 'sys_operation_log'], next => assert.equal(next.prod_bom[0].audit_status, 'AUDITED'));
  const task = await api(fixture.admin, '/api/production/tasks', { method: 'POST', status: 201, body: { draftId: randomUUID(), bomCode: fixture.bomCode, warehouseCode: 'CK-001', qty: 20, productLineRemark: run } });
  fixture.task = { id: task.data.id, billNo: task.data.billNo }; uuid(fixture.task.id);
  await adopt(fixture, 'task-saved', ['production_task', 'production_task_material_snapshot', 'document_number_sequence', 'sys_operation_log'], next => { assert.equal(next.production_task.length, 1); assert.equal(next.production_task[0].status, 'DRAFT'); });
  await api(fixture.admin, `/api/production/tasks/${fixture.task.billNo}/audit`, { method: 'POST' });
  await adopt(fixture, 'task-audited', ['production_task', 'sys_operation_log'], next => assert.equal(next.production_task[0].status, 'AUDITED'));
}
const roleStateSql = role => `SELECT jsonb_build_object('role',(SELECT to_jsonb(r) FROM public.sys_role r WHERE code=${literal(role.code)}),
    'permissions',(SELECT COALESCE(jsonb_agg(to_jsonb(p) ORDER BY p.id),'[]'::jsonb) FROM public.sys_permission p JOIN public.sys_role r ON r.id=p.role_id WHERE r.code=${literal(role.code)}))`;
const roleState = role => jsonSql(roleStateSql(role));
function exactRole(role, permissionCodes) {
  const state = roleState(role); assert(state.role); uuid(state.role.id); assert.equal(state.role.code, role.code); assert.equal(state.role.name, role.name); assert.equal(state.role.enabled, true);
  if (role.id) assert.equal(state.role.id, role.id);
  assert.deepEqual(state.permissions.filter(row => row.enabled).map(row => row.permission_code).sort(), [...permissionCodes].sort());
  role.id = state.role.id; role.confirmed = true; role.expected = state; return state;
}
async function setRole(fixture, role, permissionCodes) {
  assert.deepEqual(roleState(role), role.expected, 'owned role drift before update');
  const receipt = await api(fixture.admin, `/api/system/roles/${role.code}/permissions`, { method: 'PUT', body: { permissionCodes } });
  assert.deepEqual(receipt.body.permissionCodes, permissionCodes); exactRole(role, permissionCodes); await persist(`role-${role.key}-confirmed`);
}
async function createRoles(fixture, keys = Object.keys(roles)) {
  for (const key of keys) {
    const role = { key, code: `A220_${token.toUpperCase()}_${key}`, name: `A220 ${token} ${key}`, confirmed: false, removed: false }; ownedRoles.push(role);
    assert.equal(roleState(role).role, null); await persist('role-create-plan');
    let created;
    if (key === 'EMPTY') {
      await openAdminPermissionPage(); await page.getByTestId('role-permission-new').click();
      assert.equal(await page.locator('[data-testid^="permission-check-"]:checked').count(), 0);
      await page.getByTestId('role-create-code').fill(role.code); await page.getByTestId('role-create-name').fill(role.name);
      created = await browserAction(fixture.admin, 'POST', '/api/system/roles', () => page.getByTestId('role-permission-save').click(), 201);
    } else created = await api(fixture.admin, '/api/system/roles', { method: 'POST', body: { code: role.code, name: role.name, permissionCodes: [] }, status: 201 });
    const returnedRole = created.data.roles?.find(item => item.code === role.code); assert(returnedRole && returnedRole.name === role.name);
    const observed = roleState(role); assert.equal(observed.role?.id, returnedRole.id);
    exactRole(role, []); role.creationReceipt = { status: created.status, roleId: returnedRole.id, permissionCodes: returnedRole.permissionCodes }; await persist('empty-role-created');
  }
  await assertProtected('owned-roles-only');
}
async function matrixRA(fixture, config) {
  const role = ownedRoles.find(item => item.key === 'RA');
  await openAdminPermissionPage(); await page.getByTestId(`role-permission-role-${role.code}`).click();
  const checked = page.locator('[data-testid^="permission-check-"]:checked');
  const checkedCount = await checked.count();
  for (let index = 0; index < checkedCount; index++) await checked.first().uncheck();
  await page.getByTestId(`permission-check-${config.group}.read`).check();
  await page.getByTestId(`permission-check-${config.group}.audit`).check();
  assert.equal(await page.locator('[data-testid^="permission-check-"]:checked').count(), 2);
  for (const suffix of ['create', 'reverse', 'delete']) assert.equal(await page.getByTestId(`permission-check-${config.group}.${suffix}`).isChecked(), false);
  const receipt = await browserAction(fixture.admin, 'PUT', `/api/system/roles/${role.code}/permissions`, () => page.getByTestId('role-permission-save').click());
  assert.deepEqual([...receipt.body.permissionCodes].sort(), [`${config.group}.audit`, `${config.group}.read`]); exactRole(role, receipt.body.permissionCodes);
  await capture(fixture, `matrix-${config.documentType}-RA`, fixture.admin, ['read', 'audit']);
}
const actorPages=new Map(),trackedContexts=new WeakSet();
const adminReuse=createA220AdminContextReuse({manual,apiBase,frontend,drain:drainClients,releaseLocks,
  isUnsafe:()=>unknown||recoveryFailed,onFailure:()=>{unknown=true;
    result.adminReuse={status:'HANDOFF_REQUIRED',code:'A220_ADMIN_REUSE_OR_STAGE_CLEANUP_UNPROVEN',automaticRelogin:false};}});
async function openActorSession(actor) {
  if(adminReuse.has(actor)){
    const binding=await adminReuse.verify(actor);
    assert.equal(sessionHandles.get(actor),binding.handle,'A220 ADMIN original handle changed');
    assert.equal(actorPages.get(actor),binding.page,'A220 ADMIN original page changed');return binding.page;
  }
  if(sessionHandles.has(actor))await logoutActor(actor);
  const boundPage=await manual.boundPage({username:actor.username,accountSetCode:actor.defaultAccountSetCode});
  actorPages.set(actor,boundPage);await manual.login(boundPage,actor.username,actor.expectedRole);
  const handle=await manual.opaqueOwnership('bind-browser-session',{actor:{username:actor.username,roleCode:actor.roleCode},context:boundPage.context(),accountSetCode:actor.defaultAccountSetCode});
  sessionHandles.set(actor,handle);
  if(fixtures.some(fixture=>fixture.admin===actor))await adminReuse.remember(actor,boundPage,handle);
  return boundPage;
}
async function logoutActor(actor,{cleanup=false}={}) {
  const handle=sessionHandles.get(actor);if(!handle)return;
  if(adminReuse.has(actor)){
    await adminReuse.logout(actor,{cleanup});sessionHandles.delete(actor);actorPages.delete(actor);return;
  }
  const response=await manual.opaqueOwnership(cleanup?'cleanup.request-with-session':'request-with-session',
    {sessionHandle:handle,baseUrl:apiBase,pathname:'/api/system/logout',options:{method:'POST'}});
  assert.equal(response.status,200,'A220 real owned context logout');sessionHandles.delete(actor);actorPages.delete(actor);
}
async function browserSetup(actor) {
  if(adminReuse.has(actor)){
    const binding=await adminReuse.resume(actor);
    assert.equal(sessionHandles.get(actor),binding.handle,'A220 ADMIN original handle changed');
    assert.equal(actorPages.get(actor),binding.page,'A220 ADMIN original page changed');page=binding.page;
  }else {page=actorPages.get(actor);if(!page||page.isClosed())page=await openActorSession(actor);}
  context=page.context();if(!trackedContexts.has(context)){await trackBrowser(context,actor);trackedContexts.add(context);}
  page.setDefaultTimeout(20000);page.setDefaultNavigationTimeout(20000);
  await page.getByTestId('content-area').waitFor();await drainClients();
}
async function closeContext(fixture, actor) {
  if(adminReuse.has(actor)) {await adminReuse.park(fixture,actor);context=null;page=null;return;}
  await drainClients();await releaseLocks(fixture,actor);await logoutActor(actor);
  if(context&&!context.browser()?.isConnected()){context=null;page=null;}else if(context){await context.close();context=null;page=null;}
  await drainClients();
}
async function openAdminPermissionPage() {
  await page.getByTestId('module-系统设置').click(); await page.getByTestId('module-panel').waitFor({ state: 'visible' });
  await page.getByTestId('entry-role-permission-settings').click();
  await page.getByTestId('role-permission-summary').waitFor(); await drainClients();
}
async function browserAction(actor, method, pathname, action, status = 200) {
  const pending = page.waitForResponse(response => response.request().method() === method && new URL(response.url()).pathname === pathname); pending.catch(() => {});
  await action(); const response = await pending; assert.equal(await response.finished(), null); await drainClients();
  if (isManualSensitiveRequest(response.request())) {
    const receipt = { actorId: actor.userId, method, pathname, status: response.status(), manualMetadataOnly: true };
    assert.equal(receipt.status, status, `${method} ${pathname}`); return receipt;
  }
  const text = await response.text(); let data; try { data = text ? JSON.parse(text) : {}; } catch { unknown = true; throw new Error('A220 write response invalid JSON'); }
  const receipt = { actorId: actor.userId, method, pathname, status: response.status(), data, body: response.request().postDataJSON() };
  assert.equal(receipt.status, status, `${method} ${pathname}`); return receipt;
}
async function openDocument(config, doc) {
  await page.getByTestId(`module-${config.module}`).click(); await page.getByTestId('module-panel').waitFor({ state: 'visible' });
  await page.getByTestId(`query-${config.form}`).waitFor({ state: 'visible' }); await page.getByTestId(`query-${config.form}`).click();
  await page.getByTestId(`tab-${config.form}-list`).waitFor(); await page.getByTestId('list-keyword').fill(doc.billNo); await page.getByTestId('list-query').click();
  await page.getByTestId(`open-document-${doc.billNo}`).click();
  await page.waitForFunction(({ id, billNo }) => document.querySelector(`[data-testid="${id}"]`)?.value === billNo, { id: `${config.test}-bill-no`, billNo: doc.billNo });
  await drainClients();
}
async function capture(fixture, name, actor, permissionSet) {
  await drainClients(); const before = snapshot(fixture); assert.deepEqual(before, fixture.expected);
  const file = path.join(artifactDir, `${name}.png`), dom = path.join(artifactDir, `${name}.txt`);
  await page.screenshot({ path: file, fullPage: true, mask: [page.locator('input[type=password]'), page.getByTestId('notification-provider-webhook-secret')] }); await writeFile(dom, await page.getByTestId('content-area').ariaSnapshot(), { flag: 'wx', mode: 0o600 });
  const bytes = await readFile(file); assert.deepEqual(snapshot(fixture), before);
  result.screenshots.push(path.relative(root, file)); result.artifacts.push({ path: path.relative(root, file), sha256: hash(bytes), dom: path.relative(root, dom), domSha256: hash(await readFile(dom)),
    width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), actorId: actor.userId, role: actor.roleCode, permissionSet, accountSetId: fixture.account.id, snapshotSha256: hash(canonical(before)) });
}
async function deniedWrites(fixture, config, actor, expectedActions, draft, audited) {
  const start = combinedRead({ snapshot: snapshotSql(fixture), clock: serverClockSql });
  const before = start.snapshot; assert.deepEqual(before, fixture.expected); const startedAt = start.clock; const denied = [];
  const cases = [
    { action: 'create', method: 'POST', pathname: `${config.api}/draft`, body: draftBody(fixture, config, draft.billNo), template: `${config.api}/draft` },
    { action: 'audit', method: 'POST', pathname: `${config.api}/${draft.billNo}/audit`, template: `${config.api}/{billNo}/audit` },
    { action: 'reverse', method: 'POST', pathname: `${config.api}/${audited.billNo}/reverse`, template: `${config.api}/{billNo}/reverse` },
    config.deletion === 'delete'
      ? { action: 'delete', method: 'DELETE', pathname: `${config.api}/${draft.billNo}`, template: `${config.api}/{billNo}` }
      : { action: 'delete', method: 'POST', pathname: `/api/document-lifecycle/${config.documentType}/${draft.billNo}/void`, template: '/api/document-lifecycle/{type}/{billNo}/void' }
  ];
  for (const item of cases.filter(item => !expectedActions.includes('read') || !expectedActions.includes(item.action))) {
    const receipt = await api(actor, item.pathname, { method: item.method, body: item.body, status: 403 }); denied.push({ ...item, receipt });
  }
  const finish = combinedRead({ clock: serverClockSql, snapshot: snapshotSql(fixture) });
  const finishedAt = finish.clock, after = finish.snapshot; noOtherChanges(before, after, ['sys_operation_log']);
  const added = after.sys_operation_log.filter(row => !before.sys_operation_log.some(old => old.id === row.id)); assert.equal(added.length, denied.length);
  const remaining = [...added]; const profile = actorProfile(actor);
  for (const { receipt, method, template } of denied) {
    const matches = remaining.filter(row => row.target_no === `${method} ${template}`); assert.equal(matches.length, 1, 'exact denied route log');
    const row = matches[0]; uuid(row.id); assert.equal(row.module_code, 'SECURITY'); assert.equal(row.action_code, 'WRITE_DENIED'); assert.equal(row.target_type, 'http_endpoint'); assert.equal(row.success, false);
    assert.equal(row.operated_by, actor.userId); assert.equal(row.actor_username, actor.username); assert.equal(row.actor_display_name, profile.displayName);
    assert.equal(row.account_set_id, fixture.account.id); assert.equal(row.account_set_code, fixture.account.code); assert.equal(row.account_set_name, fixture.account.name);
    assert.equal(row.failure_reason, String(receipt.data.reason || receipt.data.message).trim().slice(0, 1000)); assert.equal(row.target_id, null);
    assert(Date.parse(row.operated_at) >= Date.parse(startedAt) && Date.parse(row.operated_at) <= Date.parse(finishedAt)); remaining.splice(remaining.indexOf(row), 1);
  }
  for (const old of before.sys_operation_log) assert.deepEqual(after.sys_operation_log.find(row => row.id === old.id), old);
  fixture.expected = after; await persist('denied-writes-confirmed');
  check(true, `${config.documentType}/${actor.roleCode}: ${denied.length} forbidden valid-state APIs ->403; business/source/stock/numbering unchanged`);
}
async function directModuleCalls(config, calls, useSaved = false) {
  return page.evaluate(async ({ test, calls, useSaved }) => {
    let target = useSaved ? window.__a220OwnedDocument : null;
    if (!target) {
      let instance = document.querySelector(`[data-testid="${test}-bill-no"]`)?.__vueParentComponent;
      while (instance) { if (instance.setupState?.document?.form && typeof instance.setupState.document.save === 'function') { target = instance.setupState.document; break; } instance = instance.parent; }
    }
    if (!target) throw new Error('actual mounted document setup unavailable');
    const before = JSON.stringify(target.form); window.__a220OwnedDocument = target;
    for (const [method, ...args] of calls) { if (typeof target[method] !== 'function') throw new Error(`actual method missing: ${method}`); await target[method](...args); }
    return { before, after: JSON.stringify(target.form) };
  }, { test: config.test, calls, useSaved });
}
async function blockedHandlers(fixture, config, expectedActions, useSaved = false) {
  const calls = [];
  if (!expectedActions.includes('create')) calls.push(['save'], ['startNew'], ['addLine'], ['insertLineAfter', 0], ['copyLine', 0], ['removeLine', 0]);
  if (!expectedActions.includes('audit')) calls.push(['audit'], ['openLifecycleAction', 'close'], ['confirmLifecycleAction'], ['openLifecycleAction', 'freeze'], ['confirmLifecycleAction']);
  if (!expectedActions.includes('reverse')) calls.push(['openRiskyAction', 'reverse'], ['confirmRiskyAction']);
  if (!expectedActions.includes('delete')) calls.push(['deleteCurrent'], ['confirmDeleteDocument'], ['openLifecycleAction', 'void'], ['confirmLifecycleAction']);
  const first = receipts.length, before = snapshot(fixture), state = await directModuleCalls(config, calls, useSaved); await drainClients();
  assert.equal(state.before, state.after); assert.deepEqual(snapshot(fixture), before);
  const writes = receipts.slice(first).filter(item => item.state === 'INTENT' && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(item.method)); assert.deepEqual(writes, []);
  check(true, `${config.documentType}: actual mounted forbidden handlers emit zero writes and preserve form/business`);
}
async function buttons(config, actions, status = 'DRAFT') {
  const expected = { 'new-document': actions.includes('create'), 'save-sales-order': actions.includes('create') && status === 'DRAFT',
    'audit-sales-order': actions.includes('audit') && status === 'DRAFT', 'reverse-document': actions.includes('reverse') && status === 'AUDITED',
    [config.deletion === 'delete' ? 'delete-sales-order' : 'void-document']: actions.includes('delete') && status === 'DRAFT',
    'export-sales-order': actions.includes('read'), 'print-sales-order': actions.includes('read') };
  for (const [id, enabled] of Object.entries(expected)) {
    const button = page.getByTestId(id); assert.equal(await button.count(), 1, `expected existing button ${id}`); assert.equal(await button.isEnabled(), enabled, `${config.documentType} ${status} ${id}`);
  }
  const remark = page.getByTestId(`${config.test}-remark`); assert.equal(await remark.count(), 1); assert.equal(await remark.isEnabled(), actions.includes('create') && status === 'DRAFT');
  return expected;
}
async function directAppEntry(config, billNo) {
  return page.evaluate(async ({ type, billNo }) => {
    let instance = document.querySelector('[data-testid="content-area"]')?.__vueParentComponent;
    while (instance && typeof instance.setupState?.openDocumentFromModule !== 'function') instance = instance.parent;
    if (!instance) throw new Error('actual App entry unavailable');
    await instance.setupState.openDocumentFromModule({ type, billNo });
  }, { type: config.documentType, billNo });
}
async function readMatrix(fixture, config, actor, actions, draft) {
  const status = actions.includes('read') ? 200 : 403;
  const paths = [`${config.api}/${draft.billNo}`, `/api/lists/${config.form}-list?page=1&pageSize=100&keyword=${draft.billNo}`,
    `/api/lists/${config.form}-list/export.csv?page=1&pageSize=100&keyword=${draft.billNo}`,
    `/api/documents/${config.output}/${draft.billNo}/export.csv`, `/api/documents/${config.output}/${draft.billNo}/print.html`];
  const before = snapshot(fixture);
  for (const pathname of paths) { const receipt = await api(actor, pathname, { status }); if (status === 200) assert(receipt.text.includes(draft.billNo), `actual ${pathname} lacks owned bill`); }
  if (status === 403) await api(actor, `/api/documents/${config.output}/${draft.billNo}/print.pdf`, { status });
  const direct = await context.newPage();
  try { const response = await direct.goto(`${apiBase}${config.api}/${draft.billNo}`); assert.equal(response.status(), status); assert.equal(await response.finished(), null); }
  finally { await direct.close(); }
  await drainClients(); assert.deepEqual(snapshot(fixture), before); check(true, `${config.documentType}/${actor.roleCode}: list/detail/CSV/HTML and real browser direct API URL require R`);
}
async function outputUi(fixture, config, actor, draft, label) {
  await page.getByTestId(`module-${config.module}`).click(); await page.getByTestId('module-panel').waitFor({ state: 'visible' });
  await page.getByTestId(`query-${config.form}`).waitFor({ state: 'visible' }); await page.getByTestId(`query-${config.form}`).click();
  await page.getByTestId('list-keyword').fill(draft.billNo); await page.getByTestId('list-query').click(); await page.getByTestId(`open-document-${draft.billNo}`).waitFor();
  await page.getByTestId('list-more-actions').hover();
  const listDownload = page.waitForEvent('download'); listDownload.catch(() => {}); await page.getByTestId('list-export').click();
  const download = await listDownload; const csvFile = path.join(artifactDir, `${config.documentType}-${label}-list.csv`); await download.saveAs(csvFile);
  const csv = await readFile(csvFile); assert(csv.toString('utf8').includes(draft.billNo));
  result.artifacts.push({ path: path.relative(root, csvFile), sha256: hash(csv), kind: 'actual-list-download' });
  await openDocument(config, draft);
  const downloads = []; const onDownload = item => downloads.push(item); page.on('download', onDownload);
  const csvResponse = page.waitForResponse(response => new URL(response.url()).pathname === `/api/documents/${config.output}/${draft.billNo}/export.csv`); csvResponse.catch(() => {});
  await page.getByTestId('export-sales-order').click(); const response = await csvResponse; assert.equal(response.status(), 200); assert.equal(await response.finished(), null);
  const body = await response.body(); assert(body.toString('utf8').includes(draft.billNo)); await drainClients();
  await page.getByTestId('form-message').filter({ hasText: '引出文件已生成' }).waitFor();
  // Bounded observation after the actual handler returned; no synthetic download.
  await page.waitForTimeout(400); page.off('download', onDownload);
  if (!downloads.length) {
    result.failures.push({ code: 'A220-OUT-01', domain: config.documentType, role: label, actualCsvHTTP: 200, responseSha256: hash(body), browserDownloadCount: 0, message: 'Existing form CSV reports success without a browser download' });
    await capture(fixture, `${config.documentType}-${label}-OUT01`, actor, ['read']);
  } else {
    assert.equal(downloads.length, 1, 'one form export must produce exactly one browser download');
    const suggestedFilename = downloads[0].suggestedFilename();
    assert.equal(suggestedFilename, `${config.output}-${draft.billNo}.csv`);
    const file = path.join(artifactDir, `${config.documentType}-${label}-document.csv`);
    await downloads[0].saveAs(file);
    const downloaded = await readFile(file);
    assert.deepEqual(downloaded, body, 'downloaded form CSV must equal the actual response bytes');
    result.artifacts.push({ path: path.relative(root, file), sha256: hash(downloaded), responseSha256: hash(body), kind: 'actual-document-download', downloadCount: downloads.length, suggestedFilename });
    check(true, `${config.documentType}/${label}: actual document CSV downloads once with response bytes and server filename`);
    await capture(fixture, `${config.documentType}-${label}-document-download`, actor, ['read']);
  }
  const pdfResponse = page.waitForResponse(response => new URL(response.url()).pathname === `/api/documents/${config.output}/${draft.billNo}/print.pdf`); pdfResponse.catch(() => {});
  const popup = context.waitForEvent('page'); popup.catch(() => {}); await page.getByTestId('print-sales-order').click();
  const pdf = await pdfResponse; assert.equal(pdf.status(), 200); assert.equal(await pdf.finished(), null); const bytes = await pdf.body(); assert.equal(bytes.subarray(0, 5).toString(), '%PDF-');
  const printPage = await popup; await printPage.waitForURL(url => url.protocol === 'blob:');
  result.artifacts.push({ kind: 'actual-print-popup', domain: config.documentType, role: label, responseSha256: hash(bytes), bytes: bytes.length, blobPopup: true }); await printPage.close();
  await drainClients(); assert.deepEqual(snapshot(fixture), fixture.expected);
}
async function sourceProjection(fixture, config, actor) {
  assert.equal(config.documentType, 'materialIssue'); const before = snapshot(fixture);
  const selectorPath = `/api/lists/production-task-source-selector?page=1&pageSize=100&keyword=${fixture.task.billNo}`;
  const selector = await api(actor, selectorPath); assert(selector.text.includes(fixture.task.billNo));
  await api(actor, `/api/production/tasks/${fixture.task.billNo}/material-issue-preview`);
  await api(actor, `/api/production/tasks/${fixture.task.billNo}`, { status: 403 });
  await api(actor, `/api/lists/production-task-form-list?page=1&pageSize=100`, { status: 403 });
  // Production tasks have no generic document output capability. These 400s prove
  // unsupported-type behavior only, not source READ enforcement.
  for (const output of ['export.csv', 'print.html']) {
    const unsupported = await api(actor, `/api/documents/production-task/${fixture.task.billNo}/${output}`, { status: 400 });
    assert.equal(unsupported.data.reason, '暂不支持该单据输出');
  }
  // Selector export is deliberately unsupported; its fixed contract is 403.
  await api(actor, `/api/lists/production-task-source-selector/export.csv?page=1&pageSize=100`, { status: 403 });
  await page.getByTestId('material-issue-open-source-selector').click(); await page.getByTestId('material-issue-source-selector-dialog').waitFor(); await drainClients();
  assert((await page.getByTestId('material-issue-source-selector-dialog').innerText()).includes(fixture.task.billNo));
  await capture(fixture, 'production-RC-minimal-source-only', actor, ['read', 'create']);
  const sourceLine = before.production_task_material_snapshot.find(row => row.task_id === fixture.task.id && row.line_no === 1);
  assert.equal(Number(sourceLine.required_qty), 20); assert.equal(Number(sourceLine.issued_qty), 1);
  const firstReceipt = receipts.length;
  const previewResponse = page.waitForResponse(response => response.request().method() === 'GET' && new URL(response.url()).pathname === `/api/production/tasks/${fixture.task.billNo}/material-issue-preview`); previewResponse.catch(() => {});
  await page.getByTestId(`material-issue-source-line-${fixture.task.billNo}`).check();
  await page.getByTestId('material-issue-source-selector-ok').click();
  const preview = await previewResponse; assert.equal(preview.status(), 200); assert.equal(await preview.finished(), null);
  const previewData = await preview.json(); assert.equal(previewData.lines.length, 1); assert.equal(Number(previewData.lines[0].qty), 19);
  await page.getByTestId('material-issue-source-selector-dialog').waitFor({ state: 'hidden' }); await drainClients();
  assert.equal(await page.getByTestId('material-issue-source-order-no').inputValue(), fixture.task.billNo);
  assert.equal(Number(await page.getByTestId('material-issue-line-qty').inputValue()), 19); assert.equal(await page.getByTestId('material-issue-entry-row').count(), 1);
  const filled = JSON.parse((await directModuleCalls(config, [])).after);
  assert.equal(filled.sourceOrderNo, fixture.task.billNo); assert.equal(filled.lines.length, 1); assert.equal(filled.lines[0].productCode, fixture.product.code);
  assert.equal(filled.lines[0].sourceLineNo, 1); assert.equal(filled.lines[0].warehouseCode, 'CK-001'); assert.equal(Number(filled.lines[0].qty), 19);
  assert.equal(filled.productInfo.productCode, fixture.finished.code);
  assert(!receipts.slice(firstReceipt).some(item => item.state === 'INTENT' && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(item.method)));
  assert.deepEqual(snapshot(fixture), before); await capture(fixture, 'production-RC-source-confirmed', actor, ['read', 'create']);
  const priorRequests = new Set(browserRequests.keys()); await directAppEntry({ documentType: 'productionTask' }, fixture.task.billNo); await drainClients();
  assert(![...browserRequests].some(([request, item]) => !priorRequests.has(request) && item.pathname === `/api/production/tasks/${fixture.task.billNo}`)); assert.deepEqual(snapshot(fixture), before);
  check(true, 'Production-document RC: actual source checkbox/preview/confirmation fills one remaining-19 material line without business writes; task detail/list require task R and App entry emits no request; selector CSV is denied independently; task CSV/HTML remain unsupported (400), not source-R evidence');
}
async function revokeOpenedPage(fixture, config, actor) {
  const role = ownedRoles.find(item => item.code === actor.roleCode); await directModuleCalls(config, []);
  await setRole(fixture, role, []);
  const refreshed = page.waitForResponse(response => new URL(response.url()).pathname === '/api/system/session'); refreshed.catch(() => {});
  await page.evaluate(() => window.dispatchEvent(new Event('focus'))); const response = await refreshed; const data = await response.json(); assert.deepEqual(data.user.permissionCodes, []); await drainClients();
  await blockedHandlers(fixture, config, [], true);
  const priorRequests = new Set(browserRequests.keys()); await directAppEntry(config, fixture.domainDraft.billNo); await drainClients();
  assert(![...browserRequests].some(([request, item]) => !priorRequests.has(request) && item.pathname === `${config.api}/${fixture.domainDraft.billNo}`));
  await capture(fixture, `${config.documentType}-RC-revoked`, actor, []);
  check(true, `${config.documentType}: real server role revocation + focus session refresh blocks retained page callbacks and direct App entry`);
}
async function positiveUI(fixture, config, actor, roleKey, doc) {
  if (roleKey === 'RC') {
    if (config.documentType === 'materialIssue') await sourceProjection(fixture, config, actor);
    await page.getByTestId(`${config.test}-remark`).fill(`${run}-RC-saved`);
    const receipt = await browserAction(actor, 'POST', `${config.api}/draft`, async () => {
      await page.getByTestId('save-sales-order').click();
      if (config.documentType === 'materialIssue') {
        // The real source preview carries unitPrice=0 and uses the existing zero-entry confirmation.
        await page.getByTestId('entry-zero-confirm-dialog').waitFor(); await page.getByTestId('entry-zero-confirm').click();
      }
    }, 201);
    assert.equal(receipt.body.remark, `${run}-RC-saved`);
    await confirmDocumentWrite(fixture, config, 'save', receipt, doc.billNo);
    await page.waitForFunction(id => document.querySelector(`[data-testid="tab-${id}"]`)?.classList.contains('dirty') === false, config.form);
    assert.equal(await page.getByTestId(`${config.test}-remark`).inputValue(), `${run}-RC-saved`, 'saved/reloaded UI remark must retain the exact edit');
    await revokeOpenedPage(fixture, config, actor);
  } else if (roleKey === 'RA' || roleKey === 'ADMIN') {
    const first = receipts.length; const receipt = await browserAction(actor, 'POST', `${config.api}/${doc.billNo}/audit`, () => page.getByTestId('audit-sales-order').click());
    assert(!receipts.slice(first).some(item => item.method === 'POST' && item.pathname === `${config.api}/draft`), 'RA audit must never save first');
    await confirmDocumentWrite(fixture, config, 'audit', receipt, doc.billNo);
  } else if (roleKey === 'RV') {
    await page.getByTestId('reverse-document').click(); await page.getByTestId('risky-action-dialog').waitFor();
    const receipt = await browserAction(actor, 'POST', `${config.api}/${doc.billNo}/reverse`, () => page.getByTestId('risky-action-confirm').click());
    await confirmDocumentWrite(fixture, config, 'reverse', receipt, doc.billNo);
  } else if (roleKey === 'RD') {
    if (config.deletion === 'delete') {
      await page.getByTestId('delete-sales-order').click(); await page.getByTestId('delete-document-dialog').waitFor();
      const receipt = await browserAction(actor, 'DELETE', `${config.api}/${doc.billNo}`, () => page.getByTestId('delete-document-confirm').click());
      await confirmDocumentWrite(fixture, config, 'delete', receipt, doc.billNo);
    } else {
      const observation = await manual.voidDocument(page, config.documentType, doc.billNo, { username: actor.username, roleCode: actor.roleCode });
      assert.equal(observation.bodyFinished,true);assert.equal(observation.data?.status,'VOID');
      const receipt = { actorId: actor.userId, method: observation.method, pathname: observation.pathname, status: observation.status, data:observation.data, body:observation.data, bodyFinished:true };
      await confirmDocumentWrite(fixture, config, 'void', receipt, doc.billNo);
    }
  }
}
async function anonymous401(fixture, config) {
  const before=snapshot(fixture);
  for(const [method,pathname,body] of [['GET',config.api+'/__A220_ANONYMOUS__',undefined],['POST',config.api+'/draft',draftBody(fixture,config,'')]]) {
    const response=await manual.opaqueOwnership('request-with-session',{sessionHandle:null,baseUrl:apiBase,pathname,options:{method,...(body===undefined?{}:{body}),timeoutMs:10000}});
    assert.equal(response.status,401,'A220 anonymous must be exactly401');assert.equal(response.bodyFinished,true);
    assert.deepEqual(snapshot(fixture),before,'A220 anonymous401 changes no business/stock/numbering/audit rows');
    result.assertions.push(config.documentType+'/'+method+': anonymous401 zero-write');
  }
}
async function exerciseDomain(fixture, name, config) {
  await anonymous401(fixture,config);
  phase = `domain-${name}`;
  const draft = await makeDraft(fixture, config, fixture.admin, `${name}-denial-draft`);
  const audited = await makeDraft(fixture, config, fixture.admin, `${name}-denial-audited`); await apiPost(fixture, config, fixture.admin, audited, 'audit');
  fixture.domainDraft = draft;
  await browserSetup(fixture.admin); await matrixRA(fixture, config); await closeContext(fixture, fixture.admin);
  let working = null;
  for (const roleKey of [...Object.keys(roles), 'ADMIN']) {
    const actions = roleKey === 'ADMIN' ? ['read', 'create', 'audit', 'reverse', 'delete'] : roles[roleKey]; let actor;
    if (roleKey === 'ADMIN') actor = fixture.admin;
    else {
      const role = ownedRoles.find(item => item.key === roleKey), permissionCodes = actions.map(action => `${config.group}.${action}`);
      if (roleKey !== 'RA') await setRole(fixture, role, permissionCodes);
      else exactRole(role, permissionCodes);
      fixture.roleActors ||= {};
      actor = fixture.roleActors[roleKey];
      if (!actor) {
        actor = createIsolatedRoleSessionFixture(apiBase, { label: `a220_roles_${roleKey.toLowerCase()}`, roleCode: role.code, expectedRole: role.name,
          accountSetCodes: [fixture.account.code], defaultAccountSetCode: fixture.account.code, autoManageRequestFence: true, allowForcedRedisRelease: true });
        fixture.roleActors[roleKey] = actor; actors.push(actor); fixture.actors.push(actor.userId); await fixture.controller.registerActor(actor);
        if (regressionTarget().executionMode === 'prefix') {
          assert.equal(name, 'sales'); assert.equal(roleKey, 'R'); assert.equal(result.matrix.length, 0);
          assert.equal(ownedRoles.length, 6); assert(ownedRoles.every(item => item.confirmed));
          assert.equal(sessionHandles.has(actor), false);
          result.prefix = { firstROpen: true, stoppedBeforeRLogin: true, roleCount: ownedRoles.length, domain: name, role: roleKey };
          return;
        }
      }
      await openActorSession(actor);
      const session = await api(actor, '/api/system/session'); assert.deepEqual([...session.data.user.permissionCodes].sort(), [...permissionCodes].sort());
      assert.equal(session.data.tenant.id, fixture.account.id); assert.equal(session.data.user.roleCode, role.code);
    }
    await deniedWrites(fixture, config, actor, actions, draft, audited);
    if (roleKey === 'RC' || roleKey === 'ADMIN') working = await makeDraft(fixture, config, actor, `${name}-${roleKey}`);
    let disposalDraft = null;
    if (roleKey === 'RD' && ['otherStockIn', 'materialIssue'].includes(config.documentType)) {
      disposalDraft = await makeDraft(fixture, config, fixture.admin, `${name}-RD-fresh`);
      assert.notEqual(disposalDraft.id, working.id);
      assert.equal(rowByBill(fixture.expected, config, disposalDraft.billNo).status, 'DRAFT');
      assert(!fixture.expected.inv_stock_txn.some(item => item.source_bill_id === disposalDraft.id), 'RD disposal draft must have no stock history');
    }
    await browserSetup(actor); await readMatrix(fixture, config, actor, actions, draft);
    if (roleKey === 'EMPTY') {
      const priorRequests = new Set(browserRequests.keys()); await directAppEntry(config, draft.billNo); await drainClients();
      assert(![...browserRequests].some(([request, item]) => !priorRequests.has(request) && item.pathname === `${config.api}/${draft.billNo}`));
      assert.equal(await page.getByTestId(`${config.test}-bill-no`).count(), 0); await capture(fixture, `${name}-EMPTY`, actor, []);
      result.matrix.push({ domain: name, role: roleKey, ok: true, forbiddenAppEntry: true });
    } else {
      const target = disposalDraft || (['RC', 'RA', 'RV', 'RD', 'ADMIN'].includes(roleKey) ? working : draft);
      await openDocument(config, target); const expectedButtons = await buttons(config, actions, roleKey === 'RV' ? 'AUDITED' : 'DRAFT');
      await blockedHandlers(fixture, config, actions); await capture(fixture, `${name}-${roleKey}`, actor, actions);
      if (roleKey === 'R' || roleKey === 'ADMIN') { await outputUi(fixture, config, actor, target, roleKey); await openDocument(config, target); }
      await positiveUI(fixture, config, actor, roleKey, target);
      result.matrix.push({ domain: name, role: roleKey, ok: true, expectedButtons, documentId: target.id });
    }
    await closeContext(fixture, actor); await assertProtected(`${name}-${roleKey}`);
    if (roleKey !== 'ADMIN') await logoutActor(actor);
  }
}
const locksSql = fixture => `SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY document_type,bill_no),'[]'::jsonb) FROM ${identifier(fixture.account.schemaName)}.doc_edit_lock r`;
const readLocks = fixture => jsonSql(locksSql(fixture));
async function releaseLocks(fixture, onlyActor = null) {
  assert(!unknown && !recoveryFailed); await drainClients(); const initial = combinedRead({ snapshot: snapshotSql(fixture), locks: locksSql(fixture) });
  const before = initial.snapshot; assert.deepEqual(before, fixture.expected); let locks = initial.locks;
  for (const lock of [...locks]) {
    if (onlyActor && lock.holder_user_id !== onlyActor.userId) continue;
    const actor = actors.find(item => item.userId === lock.holder_user_id && fixture.actors.includes(item.userId)); assert(actor && sessionHandles.has(actor), 'lock is not owned by a current run actor');
    const config = Object.values(types).find(item => item.documentType === lock.document_type); assert(config);
    const liveHeader = rowByBill(before, config, lock.bill_no);
    if (!liveHeader) {
      const deleted = fixture.deletedDocuments?.find(item => item.confirmed && item.documentType === lock.document_type && item.header.bill_no === lock.bill_no && item.actorId === actor.userId);
      assert(deleted, 'headerless lock requires this actor exact confirmed owned DELETE proof'); uuid(deleted.header.id);
      assert.equal(deleted.receipt.method, 'DELETE'); assert.equal(deleted.receipt.status, 200); assert.equal(deleted.receipt.actorId, actor.userId);
      assert.equal(deleted.receipt.pathname, `${config.api}/${lock.bill_no}`); assert.equal(deleted.receipt.data.id, deleted.header.id); assert.equal(deleted.receipt.data.billNo, lock.bill_no);
      assert(receipts.some(item => item.transport === 'browser' && item.state === 'RECEIPT' && item.actorId === actor.userId && item.method === 'DELETE'
        && item.pathname === deleted.receipt.pathname && item.status === 200 && item.data?.id === deleted.header.id && item.data?.billNo === lock.bill_no));
    }
    const pathname = `/api/document-locks/${lock.document_type}/${lock.bill_no}`;
    const acquisition = receipts.filter(item => item.state === 'RECEIPT' && item.transport === 'browser' && item.actorId === actor.userId && item.pathname === `${pathname}/acquire`).at(-1);
    assert(acquisition && acquisition.status === 200 && acquisition.data.holderUsername === actor.username && acquisition.data.mode === 'editable');
    assert.equal(lock.holder_username, actor.username); assert.equal(lock.holder_display_name, actorProfile(actor).displayName);
    const current = combinedRead({ clock: serverClockSql, locks: locksSql(fixture) });
    assert(locks.every(item => Date.parse(item.expires_at) > Date.parse(current.clock)), 'expired lock cleanup is not implicitly authorized');
    assert.deepEqual(current.locks, locks); await persist('owned-lock-release-plan');
    const receipt = await api(actor, pathname, { method: 'DELETE' }); assert.deepEqual(receipt.data, { ok: true, released: true });
    locks = locks.filter(item => item.document_type !== lock.document_type || item.bill_no !== lock.bill_no);
    const after = combinedRead({ locks: locksSql(fixture), snapshot: snapshotSql(fixture) }); assert.deepEqual(after.locks, locks); assert.deepEqual(after.snapshot, before);
  }
  await persist('owned-lock-release-confirmed');
}
function roleMetadataSql() {
  return `SELECT jsonb_build_object('tables',(SELECT jsonb_agg(jsonb_build_object('oid',c.oid::text,'name',c.relname,'unsafe',c.relkind<>'r' OR c.relrowsecurity OR c.relforcerowsecurity
    OR EXISTS(SELECT 1 FROM pg_trigger t WHERE t.tgrelid=c.oid AND NOT t.tgisinternal) OR EXISTS(SELECT 1 FROM pg_rewrite w WHERE w.ev_class=c.oid)
    OR EXISTS(SELECT 1 FROM pg_inherits i WHERE i.inhrelid=c.oid OR i.inhparent=c.oid)) ORDER BY c.relname) FROM pg_class c WHERE c.oid IN('public.sys_role'::regclass,'public.sys_permission'::regclass)),
    'foreignKeys',(SELECT COALESCE(jsonb_agg(jsonb_build_object('oid',f.oid::text,'schema',n.nspname,'table',c.relname,'column',a.attname,'target',d.relname,'targetColumn',b.attname,'width',cardinality(f.conkey),'targetWidth',cardinality(f.confkey),'definition',pg_get_constraintdef(f.oid)) ORDER BY f.oid),'[]'::jsonb)
      FROM pg_constraint f JOIN pg_class c ON c.oid=f.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_class d ON d.oid=f.confrelid
      LEFT JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum=f.conkey[1] LEFT JOIN pg_attribute b ON b.attrelid=d.oid AND b.attnum=f.confkey[1]
      WHERE f.contype='f' AND f.confrelid IN('public.sys_role'::regclass,'public.sys_permission'::regclass)))`;
}
let initialRoleMetadata;
function assertRoleMetadata(value) {
  assert.equal(value.tables.length, 2); assert(value.tables.every(table => table.unsafe === false));
  for (const fk of value.foreignKeys) { assert.equal(fk.schema, 'public'); assert.equal(fk.width, 1); assert.equal(fk.targetWidth, 1); assert.equal(fk.targetColumn, 'id');
    assert(['sys_permission', 'sys_user_role'].includes(fk.table) && fk.target === 'sys_role' && fk.column === 'role_id', 'unknown role dependency forbids deletion'); }
}
async function deleteOwnedRoles() {
  assert(clientsClosed && !unknown && !recoveryFailed && fixtures.every(fixture => fixture.cleanup.identitiesClosed));
  assert.deepEqual(jsonSql(roleMetadataSql()), initialRoleMetadata); assertRoleMetadata(initialRoleMetadata);
  for (const role of ownedRoles.filter(item => !item.removed)) {
    assert(role.confirmed, 'unconfirmed role must be preserved');
    const before = combinedRead({ state: roleStateSql(role), users: `SELECT count(*) FROM public.sys_user_role WHERE role_id=${literal(role.id)}::uuid`,
      grants: `SELECT count(*) FROM public.sys_user_account_set WHERE role_code=${literal(role.code)}` });
    assert.deepEqual(before.state, role.expected); assert.equal(Number(before.users), 0); assert.equal(Number(before.grants), 0);
    receipts.push({ transport: 'sql', state: 'INTENT', kind: 'exact-owned-role-delete', role: { ...role }, metadata: initialRoleMetadata }); await persist('role-delete-intent');
    try {
      sql(`BEGIN; SET LOCAL lock_timeout='5s'; LOCK TABLE public.sys_role,public.sys_permission,public.sys_user_role,public.sys_user_account_set IN SHARE ROW EXCLUSIVE MODE;
        DO $role$ DECLARE n bigint; BEGIN
          IF (${roleMetadataSql()}) IS DISTINCT FROM ${literal(JSON.stringify(initialRoleMetadata))}::jsonb THEN RAISE EXCEPTION 'A220 role topology drift'; END IF;
          IF (SELECT to_jsonb(r) FROM public.sys_role r WHERE id=${literal(role.id)}::uuid AND code=${literal(role.code)} AND name=${literal(role.name)}) IS DISTINCT FROM ${literal(JSON.stringify(role.expected.role))}::jsonb
            OR (SELECT COALESCE(jsonb_agg(to_jsonb(p) ORDER BY id),'[]'::jsonb) FROM public.sys_permission p WHERE role_id=${literal(role.id)}::uuid) IS DISTINCT FROM ${literal(JSON.stringify(role.expected.permissions))}::jsonb
            OR EXISTS(SELECT 1 FROM public.sys_user_role WHERE role_id=${literal(role.id)}::uuid) OR EXISTS(SELECT 1 FROM public.sys_user_account_set WHERE role_code=${literal(role.code)}) THEN RAISE EXCEPTION 'A220 role full-row CAS/references changed'; END IF;
          DELETE FROM public.sys_permission WHERE role_id=${literal(role.id)}::uuid; GET DIAGNOSTICS n=ROW_COUNT;
          IF n<>${role.expected.permissions.length} THEN RAISE EXCEPTION 'A220 permission delete count'; END IF;
          DELETE FROM public.sys_role WHERE id=${literal(role.id)}::uuid AND code=${literal(role.code)} AND name=${literal(role.name)}; GET DIAGNOSTICS n=ROW_COUNT;
          IF n<>1 THEN RAISE EXCEPTION 'A220 role delete count'; END IF;
        END $role$; COMMIT;`);
    } catch (error) { unknown = true; throw error; }
    assert.equal(roleState(role).role, null); role.removed = true; receipts.push({ transport: 'sql', state: 'RECEIPT', kind: 'exact-owned-role-delete', roleId: role.id, permissions: role.expected.permissions.length }); await persist('role-delete-receipt');
  }
  await assertProtected('roles-restored');
}
async function deleteOwnedBusiness(fixture) {
  assert(clientsClosed && fixture.cleanup.drained && fixture.cleanup.loggedOut && !unknown && !recoveryFailed);
  const initial = combinedRead({ snapshot: snapshotSql(fixture), locks: locksSql(fixture), registry: registrySql(fixture), metadata: metadataSql(fixture) });
  assert.deepEqual(initial.snapshot, fixture.expected); assert.deepEqual(initial.locks, []); assert.deepEqual(initial.registry, fixture.businessRegistry);
  assert.deepEqual(initial.metadata, fixture.metadata); validateMetadata(fixture, fixture.metadata);
  fixture.cleanup.exactRows = Object.fromEntries(businessTables.map(table => [table, { count: fixture.expected[table].length, sha256: hash(canonical(fixture.expected[table])) }]));
  // Bounded complete-row CAS batches avoid exceeding the runner SQL byte cap.
  // Every batch follows client/fence closure; remaining complete rows are rechecked before and after.
  for (const table of businessTables) while (fixture.expected[table].length) {
    assert.deepEqual(snapshot(fixture), fixture.expected); const rows = fixture.expected[table].slice(0, 40); const ids = rows.map(row => { uuid(row.id); return `${literal(row.id)}::uuid`; }).join(',');
    const schema = identifier(fixture.account.schemaName), qualified = `${schema}.${identifier(table)}`;
    const dependencies = fixture.metadata.foreignKeys.filter(fk => fk.target === table);
    const guards = dependencies.map(fk => {
      // A self-reference inside this exact full-row-CAS batch is removed by the same DELETE.
      // References from another table or an ID outside this batch still block cleanup.
      const ownBatch = fk.schema === fixture.account.schemaName && fk.table === table ? ` AND id NOT IN(${ids})` : '';
      return `IF EXISTS(SELECT 1 FROM ${identifier(fk.schema)}.${identifier(fk.table)} WHERE ${identifier(fk.column)} IN(${ids})${ownBatch}) THEN RAISE EXCEPTION 'A220 referenced owned rows cannot be removed'; END IF;`;
    }).join('\n');
    receipts.push({ transport: 'sql', state: 'INTENT', kind: 'exact-business-delete', table, rows, beforeSha256: hash(canonical(fixture.expected)) }); await persist('business-delete-intent');
    let after;
    try {
      after = jsonSql(`BEGIN; SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='30s'; LOCK TABLE ${qualified} IN ACCESS EXCLUSIVE MODE;
        DO $owned$ DECLARE n bigint; BEGIN
          IF (${metadataSql(fixture)}) IS DISTINCT FROM ${literal(JSON.stringify(fixture.metadata))}::jsonb
            OR (SELECT to_jsonb(a) FROM public.sys_account_set a WHERE id=${literal(fixture.account.id)}::uuid) IS DISTINCT FROM ${literal(JSON.stringify(fixture.businessRegistry))}::jsonb
            OR EXISTS(SELECT 1 FROM ${schema}.doc_edit_lock) THEN RAISE EXCEPTION 'A220 cleanup identity/topology/lock drift'; END IF;
          IF (SELECT count(*) FROM ${qualified})<>${fixture.expected[table].length}
            OR (SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY id),'[]'::jsonb) FROM ${qualified} r WHERE id IN(${ids})) IS DISTINCT FROM ${literal(JSON.stringify(rows))}::jsonb
            THEN RAISE EXCEPTION 'A220 full-row deletion CAS changed'; END IF;
          ${guards}
          DELETE FROM ${qualified} WHERE id IN(${ids}); GET DIAGNOSTICS n=ROW_COUNT;
          IF n<>${rows.length} THEN RAISE EXCEPTION 'A220 exact delete count'; END IF;
        END $owned$; COMMIT; ${snapshotSql(fixture)};`);
    } catch (error) { unknown = true; throw error; }
    const planned = { ...fixture.expected, [table]: fixture.expected[table].slice(rows.length) };
    try { assert.deepEqual(after, planned); }
    catch (error) {
      unknown = true;
      receipts.push({ transport: 'sql', state: 'UNVERIFIED', kind: 'exact-business-delete-observation', table, ids: rows.map(row => row.id), observed: after });
      await persist('business-delete-mismatch'); throw error;
    }
    receipts.push({ transport: 'sql', state: 'RECEIPT', kind: 'exact-business-delete', table, ids: rows.map(row => row.id), observed: after }); await persist('business-delete-receipt');
    fixture.expected = after;
  }
  assert(Object.values(snapshot(fixture)).every(rows => rows.length === 0)); fixture.cleanup.businessRemoved = true; await persist('business-removed');
}
async function cleanupFixture(fixture) {
  const errors = []; const attempt = async (stage, action) => { try { await action(); } catch (error) { rememberFailure(error, `cleanup/${stage}`); errors.push(stage); } };
  if (fixture.account && fixture.expected) await attempt('release-locks', () => releaseLocks(fixture));
  await attempt('logout', async () => { for (const actor of actors.filter(actor => fixture.actors.includes(actor.userId))) if (sessionHandles.has(actor)) { await logoutActor(actor,{cleanup:true}); } fixture.cleanup.loggedOut = true; });
  await attempt('drain', async () => { await fixture.controller.drain({ clientsClosed }); fixture.cleanup.drained = true; });
  if (!errors.length && !unknown && !recoveryFailed && fixture.businessRegistry) await attempt('exact-business-delete', () => deleteOwnedBusiness(fixture));
  await attempt('identities', async () => { await fixture.controller.cleanupIdentities(); fixture.cleanup.identitiesClosed = true; });
  if (!errors.length && fixture.cleanup.businessRemoved && !unknown && !recoveryFailed && fixture.cleanup.identitiesClosed) await attempt('roles', deleteOwnedRoles);
  if (!errors.length && fixture.cleanup.businessRemoved && !unknown && !recoveryFailed && fixture.cleanup.identitiesClosed && ownedRoles.every(role => role.removed)) await attempt('schema', async () => { await fixture.controller.cleanup({ businessRestored: true }); fixture.cleanup.schemaRemoved = true; });
  if (!fixture.cleanup.schemaRemoved) errors.push('fixture-preserved');
  fixture.cleanup.errors = errors; fixture.cleanup.ok = !errors.length; result.cleanup.push({ ...fixture.cleanup, controller: fixture.controller.evidence() }); await persist('cleanup-complete');
  if (errors.length) throw new Error('A220 cleanup incomplete; owned recovery preserved');
}
const sourcePaths = ['scripts/a220-document-role-regression.mjs', 'scripts/helpers/a220-admin-context-reuse.mjs', 'scripts/helpers/regression-auth.mjs', 'scripts/helpers/regression-owned-account-set-fixture.mjs', 'scripts/helpers/regression-preflight.mjs',
  'frontend/src/app/documentPermissions.ts', 'frontend/src/app/App.vue', 'frontend/src/components/StandardDocument.vue', 'frontend/src/components/DocumentForm.vue',
  'frontend/src/components/DataListPage.vue', 'frontend/src/modules/documents/useDocumentModule.ts', 'frontend/src/modules/shell/useShellSession.ts',
  'frontend/src/modules/system/permission/PermissionMatrixPage.vue', 'frontend/src/modules/system/permission/usePermissionMatrixPage.ts', 'frontend/src/services/documentApi.ts',
  'frontend/src/modules/sales/sales-order/SalesOrderForm.vue', 'frontend/src/modules/purchase/purchase-order/PurchaseOrderForm.vue',
  'frontend/src/modules/inventory/other-stock-in/OtherStockInForm.vue', 'frontend/src/modules/production/material-issue/MaterialIssueForm.vue',
  'backend/src/main/java/com/jdy/erp/shared/application/DocumentPermissionPolicy.java', 'backend/src/main/java/com/jdy/erp/shared/api/BillLifecycleController.java',
  'backend/src/main/java/com/jdy/erp/system/api/RolePermissionController.java', 'backend/src/main/java/com/jdy/erp/system/security/PermissionGuardInterceptor.java'];
async function sourcePins() { return Promise.all(sourcePaths.map(async file => ({ path: file, sha256: hash(await readFile(path.join(root, file))) }))); }
let failure;
try {
  await mkdir(artifactDir, { recursive: true, mode: 0o700 }); result.sourcePins = await sourcePins();
  protectedBefore = protectedSnapshot(); publicLogBaseline = jsonSql(tableRowsSql('public', 'sys_operation_log'));
  initialRoleMetadata = jsonSql(roleMetadataSql()); assertRoleMetadata(initialRoleMetadata); await persist('plan');
  const fixture = await createFixture('main'); await initializeFixture(fixture); await seedMasters(fixture); if(['full','prefix'].includes(regressionTarget().executionMode))await productionPrerequisites(fixture);
  // New headless uses full Chromium for the real PDF viewer without a foreground window.
  browser = await manual.launchBrowser({ headless: false, channel: 'chromium' }); await browserSetup(fixture.admin);
  if(regressionTarget().executionMode==='prefix'){
   await createRoles(fixture); await closeContext(fixture, fixture.admin);
   await exerciseDomain(fixture, 'sales', types.sales);
   assert.equal(result.prefix?.firstROpen, true); assert.equal(result.prefix.stoppedBeforeRLogin, true);
   assert.equal(result.matrix.length, 0); result.prefixComplete = true;
  }else{
  if(regressionTarget().executionMode==='full'){
   await createRoles(fixture); await closeContext(fixture, fixture.admin);
   for (const [name, config] of Object.entries(types)) await exerciseDomain(fixture, name, config);
   assert.equal(result.matrix.length, 28); assert.deepEqual(result.matrix.map(item => `${item.domain}/${item.role}`).sort(), Object.keys(types).flatMap(domain => [...Object.keys(roles), 'ADMIN'].map(role => `${domain}/${role}`)).sort());
   await assertProtected('business-complete'); result.businessComplete = true;
  }else{
   assert.equal(regressionTarget().executionMode,'short');phase='domain-sales';const config=types.sales,actor=fixture.admin;
   const doc=await makeDraft(fixture,config,actor,'short-admin');await openDocument(config,doc);
   const actions=['read','create','audit','reverse','delete'];await buttons(config,actions,'DRAFT');await blockedHandlers(fixture,config,actions);
   await capture(fixture,'short-sales-admin',actor,actions);await positiveUI(fixture,config,actor,'ADMIN',doc);
   result.lowRFence={registered:false,sessionVerified:false,readMatrixComplete:false,normalLogoutComplete:false};
   await createRoles(fixture,['R']);
   const role=ownedRoles.find(item=>item.key==='R'),permissionCodes=['read'].map(action=>`${config.group}.${action}`);
   await setRole(fixture,role,permissionCodes);await closeContext(fixture,fixture.admin);
   const lowActor=createIsolatedRoleSessionFixture(apiBase,{label:'a220_roles_r',roleCode:role.code,expectedRole:role.name,
     accountSetCodes:[fixture.account.code],defaultAccountSetCode:fixture.account.code,autoManageRequestFence:true,allowForcedRedisRelease:true});
   fixture.roleActors||={};fixture.roleActors.R=lowActor;actors.push(lowActor);fixture.actors.push(lowActor.userId);
   await fixture.controller.registerActor(lowActor);result.lowRFence.registered=true;
   await openActorSession(lowActor);const session=await api(lowActor,'/api/system/session');
   assert.deepEqual([...session.data.user.permissionCodes].sort(),[...permissionCodes].sort());
   assert.equal(session.data.tenant.id,fixture.account.id);assert.equal(session.data.user.roleCode,role.code);result.lowRFence.sessionVerified=true;
   await browserSetup(lowActor);await readMatrix(fixture,config,lowActor,['read'],doc);result.lowRFence.readMatrixComplete=true;
   await closeContext(fixture,lowActor);result.lowRFence.normalLogoutComplete=true;
   assert(Object.values(result.lowRFence).every(value=>value===true));
   await assertProtected('short-business-complete');result.shortBusinessComplete=true;
  }
  }
} catch (error) {
  rememberFailure(error); failure = error;
  result.failurePages = [];
  for (const [index, failurePage] of (context?.pages() || []).slice(-3).entries()) {
    const observation = { closed: failurePage.isClosed() };
    try {
      const file = path.join(artifactDir, `failure-page-${index}.png`);
      const bytes = await failurePage.screenshot({ path: file, timeout: 3000, mask: [failurePage.locator('input[type=password]'), failurePage.getByTestId('notification-provider-webhook-secret')] });
      observation.screenshot = path.relative(root, file); observation.sha256 = hash(bytes);
      result.screenshots.push(observation.screenshot);
    } catch (diagnosticError) { observation.captureError = 'A220_FAILURE_SCREENSHOT_FAILED'; }
    result.failurePages.push(observation);
  }
}
finally {
  phase = 'cleanup';
  try { await drainClients(); } catch (error) { unknown = true; rememberFailure(error); failure ||= error; }
  for(const fixture of [...fixtures].reverse())if(fixture.account&&fixture.expected)try{await releaseLocks(fixture);}catch(error){unknown=true;rememberFailure(error);failure ||= error;}
  for(const actor of [...sessionHandles.keys()])try{await logoutActor(actor,{cleanup:true});}catch(error){unknown=true;rememberFailure(error);failure ||= error;}
  try{const closed=await manual.opaqueOwnership('cleanup.close-owned-browser-contexts',{});assert.equal(closed.resourcesRemaining,0);}catch(error){unknown=true;rememberFailure(error);failure ||= error;}
  try { if (browser) { await browser.close(); assert.equal(browser.isConnected(), false); browser = null; context = null; page = null; } }
  catch (error) { unknown = true; rememberFailure(error); failure ||= error; }
  try { await drainClients(); clientsClosed = !browser && sessionHandles.size===0; } catch (error) { unknown = true; rememberFailure(error); failure ||= error; }
  try { await persist('before-cleanup'); } catch (error) { failure ||= error; }
  for (const fixture of [...fixtures].reverse()) { try { await cleanupFixture(fixture); } catch (error) { failure ||= error; } }
  for (const actor of actors.filter(actor => !fixtures.some(fixture => fixture.controller?.hasActor(actor)))) {
    try { assert.equal((await actor.cleanup({ allowForcedRedisRelease: true })).closed, true); } catch (error) { rememberFailure(error); failure ||= error; }
  }
  try { if (protectedBefore) await assertProtected('final'); if (publicLogBaseline) assert.deepEqual(jsonSql(tableRowsSql('public', 'sys_operation_log')), publicLogBaseline);
    assert.deepEqual(await sourcePins(), result.sourcePins); result.sourcePinsUnchanged = true; }
  catch (error) { rememberFailure(error); failure ||= error; }
  try { await persist('final-diagnostics'); }
  catch (error) { rememberFailure(error, 'persist/final-diagnostics'); failure ||= error; }
  result.manualCoverage = manual.coverage();
  try { manual.assertOriginalCoverage(); } catch (error) { failure ||= error; }
  if(regressionTarget().executionMode==='prefix'){
    result.ok = !failure && !result.failures.length && result.prefixComplete === true
      && result.prefix?.firstROpen === true && result.prefix.stoppedBeforeRLogin === true
      && result.matrix.length === 0 && result.businessComplete !== true && result.shortBusinessComplete !== true
      && result.cleanup.length === 1 && result.cleanup.every(item => item.ok);
  }else{
  if(regressionTarget().executionMode==='full'){result.ok = !failure && !result.failures.length && result.businessComplete === true && result.cleanup.length === 1 && result.cleanup.every(item => item.ok);}else result.ok = !failure && !result.failures.length && result.shortBusinessComplete===true && result.cleanup.length===1 && result.cleanup.every(item=>item.ok);
  }
  result.unknownWrite = unknown; result.recoveryFailed = recoveryFailed; result.clientsClosed = clientsClosed; result.ownedRolesRemoved = ownedRoles.every(role => role.removed);
  result.endedAt = new Date().toISOString(); result.elapsedSeconds = (Date.parse(result.endedAt) - Date.parse(result.startedAt)) / 1000;
  if (failure) result.failure = { phase: privateFailure?.phase || phase, code: 'A220_CONTROLLED_OPERATION_FAILED' };
  const bytes = JSON.stringify(safe(result), null, 2) + '\n'; await writeFile(path.join(artifactDir, 'result.json'), bytes, { flag: 'wx', mode: 0o600 });
  await writeFile(resultPath, bytes, { mode: 0o600 });
  process.stdout.write(JSON.stringify({ ok: result.ok, run, matrix: result.matrix.length, failures: result.failures.map(item => item.code), cleanup: result.cleanup.map(item => item.ok), result: path.relative(root, path.join(artifactDir, 'result.json')) }) + '\n');
  if (!result.ok) process.exitCode = 1;
}

export const preparedResult = result;
