#!/usr/bin/env node
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { createIsolatedAdminSessionFixture, createIsolatedRoleSessionFixture } from './helpers/regression-auth.mjs';

const root = path.resolve(import.meta.dirname, '..');
const apiBase = process.env.JDY_API_BASE || 'http://127.0.0.1:8080';
const frontend = process.env.JDY_FRONTEND_URL || 'http://127.0.0.1:5173/';
const container = process.env.JDY_POSTGRES_CONTAINER || 'jdy-erp-postgres';
const database = process.env.JDY_POSTGRES_DATABASE || 'jdy_erp';
const databaseUser = process.env.JDY_DATABASE_USER || 'jdy';
const token = randomBytes(8).toString('hex'), run = `A211-${token}`;
const codes = Object.fromEntries(['name', 'parent', 'warehouse', 'otherWarehouse', 'supplier', 'purchase', 'bom', 'created', 'createdLarge'].map(k => [k, `${run}-${k}`]));
codes.material = `00${BigInt(`0x${token}`).toString().slice(0, 13)}`;
const ids = Object.fromEntries(['material', 'name', 'parent', 'parentName', 'warehouse', 'otherWarehouse', 'supplier', 'purchase', 'purchaseLine', 'bom', 'bomLine', 'balance', 'otherBalance', 'setting', 'otherSetting', 'role', 'permission'].map(k => [k, randomUUID()]));
const bulkIds = Array.from({ length: 1005 }, () => randomUUID());
const priceKeys = ['purchasePrice', 'costPrice', 'minSalePrice'];
const smallPrice = '0.123456', largePrice = '999999999999.999999';
const roleCode = `A211_VIEW_${token.toUpperCase()}`, roleName = `A211只读预警${token}`;
const materialName = `A211参考材料${run}`;
const artifactDir = path.join(root, 'verification/a211', token);
const privateDirectory = path.join(tmpdir(), `jdy-a211-${token}`);
const resultPath = path.join(root, 'verification/a211-product-master-usability-regression.json');
const result = { ok: false, token, run, assertions: [], screenshots: [], artifacts: [], cleanup: false, recovery: { privateDirectory }, limits: ['Only this run UUID/code fixtures are removed; shared sequence counters are never rewound.', 'CSV bytes and decoded cells are checked; automatic parsing by every spreadsheet program is not claimed.', 'The current new/detail pages are exercised; the legacy product dialog reuses the same retired-field definition but is not separately mounted.'] };
const businessTables = ['md_product_name', 'md_warehouse', 'md_supplier', 'md_product', 'purchase_order', 'purchase_order_line', 'prod_bom', 'prod_bom_line', 'inv_stock_balance', 'inv_safety_stock_setting'];
const createdIds = [];
const actors = [], cookies = new Map(), pending = new Set(), browserRequests = new Map();
let admin, limited, browser, context, lowContext, page, lowPage, metadata, expected, seedSnapshot, originalOtherStock, roleSnapshot, createdId;
let seedAttempted = false, roleAttempted = false, unknown = false, recoveryFailed = false, clientsClosed = false, fencesClosed = false, sessionsClosed = false, cleanupAttempted = false;
let recoveryIndex = 0, currentPhase = 'initialize', privateFailure = null;
const canonical = x => Array.isArray(x) ? `[${x.map(canonical).join(',')}]` : x && typeof x === 'object' ? `{${Object.keys(x).sort().map(k => `${JSON.stringify(k)}:${canonical(x[k])}`).join(',')}}` : JSON.stringify(x);
const hash = x => createHash('sha256').update(x).digest('hex');
const same = (a, b) => canonical(a) === canonical(b);
const literal = v => v == null ? 'NULL' : `'${String(v).replaceAll("'", "''")}'`;
function identifier(v) { assert(/^[a-z][a-z0-9_]{0,62}$/.test(v)); return `"${v}"`; }
function check(v, message) { assert(v, message); result.assertions.push(message); }
function safeError(error) { return { phase: currentPhase, kind: ['AssertionError', 'TimeoutError', 'AbortError'].includes(error?.name) ? error.name : 'Error', message: 'A211 operation failed; see private recovery evidence' }; }
function recordPrivateFailure(detail) { if (privateFailure === null) privateFailure = { ...detail, subsequent: [] }; else privateFailure.subsequent.push(detail); }
function sql(statement) {
  assert(Buffer.byteLength(statement, 'utf8') < 120 * 1024, 'A211 SQL exceeds controlled UTF8 argv bound');
  try { return execFileSync('docker', ['exec', '-i', container, 'psql', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-U', databaseUser, '-d', database, '-c', statement], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 32 * 1024 * 1024 }).trim(); }
  catch (e) { recordPrivateFailure({ phase: currentPhase, message: String(e?.message), stderr: String(e?.stderr || '') }); throw new Error('A211 controlled SQL failed'); }
}
const jsonSql = q => JSON.parse(sql(q));
function allIds() { return [...Object.entries(ids).filter(([k]) => !['role', 'permission'].includes(k)).map(([,v]) => v), ...bulkIds, ...createdIds]; }
function ownedCte() { return `a211_ids AS (SELECT unnest(ARRAY[${allIds().map(literal).join(',')}]::uuid[]) AS id)`; }
async function persist(stage) {
  try {
    await mkdir(privateDirectory, { recursive: true, mode: 0o700 });
    const file = path.join(privateDirectory, `${String(recoveryIndex++).padStart(4, '0')}-${stage}.json`);
    const bytes = JSON.stringify({ token, run, stage, capturedAt: new Date().toISOString(), ids, codes, bulkIds, createdId, createdIds, metadata, seedSnapshot, expected, roleSnapshot, originalOtherStock,
      seedAttempted, roleAttempted, unknown, recoveryFailed, clientsClosed, sessionsClosed, fencesClosed, cleanupAttempted, privateFailure,
      actors: actors.map(a => ({ username: a.username, userId: a.userId, generation: a.requestFenceGeneration })) }, null, 2) + '\n';
    await writeFile(file, bytes, { flag: 'wx', mode: 0o600 });
    result.recovery.lastStage = { path: file, sha256: hash(bytes) };
  } catch (e) { recoveryFailed = true; throw e; }
}
function metadataSql() {
  const tables = businessTables.map(t => `${literal(`public.${t}`)}::regclass`).join(',');
  return `SELECT jsonb_build_object('databaseOid',(SELECT oid::text FROM pg_database WHERE datname=current_database()),'schemaOid','public'::regnamespace::oid::text,
    'tables',(SELECT jsonb_agg(jsonb_build_object('name',c.relname,'oid',c.oid::text,'unsafe',c.relkind<>'r' OR c.relrowsecurity OR c.relforcerowsecurity OR EXISTS(SELECT 1 FROM pg_rewrite w WHERE w.ev_class=c.oid) OR EXISTS(SELECT 1 FROM pg_inherits i WHERE i.inhrelid=c.oid OR i.inhparent=c.oid),
    'triggers',(SELECT COALESCE(jsonb_agg(jsonb_build_object('name',t.tgname,'type',t.tgtype,'enabled',t.tgenabled,'definition',pg_get_triggerdef(t.oid),'body',p.prosrc,'securityDefiner',p.prosecdef,'config',p.proconfig) ORDER BY t.tgname),'[]'::jsonb) FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid WHERE t.tgrelid=c.oid AND NOT t.tgisinternal)) ORDER BY c.relname) FROM pg_class c WHERE c.oid IN (${tables})),
    'foreignKeys',(SELECT COALESCE(jsonb_agg(jsonb_build_object('oid',f.oid::text,'schema',n.nspname,'table',c.relname,'column',a.attname,'target',d.relname,'targetColumn',b.attname,'width',cardinality(f.conkey),'targetWidth',cardinality(f.confkey),'definition',pg_get_constraintdef(f.oid),'unsafe',c.relkind<>'r' OR c.relrowsecurity OR c.relforcerowsecurity) ORDER BY f.oid),'[]'::jsonb)
    FROM pg_constraint f JOIN pg_class c ON c.oid=f.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_class d ON d.oid=f.confrelid JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum=f.conkey[1] JOIN pg_attribute b ON b.attrelid=d.oid AND b.attnum=f.confkey[1] WHERE f.contype='f' AND f.confrelid IN (${tables})))`;
}
async function validateMetadata(m) {
  assert(m.tables.length === businessTables.length && m.tables.every(t => !t.unsafe));
  const migration = await readFile(path.join(root, 'backend/src/main/resources/db/migration/V69__product_unit_weight_snapshots.sql'), 'utf8');
  const body = migration.split('RETURNS trigger AS $$')[1].split('$$ LANGUAGE plpgsql;')[0].trim();
  for (const table of m.tables) {
    assert(table.triggers.length === (table.name === 'purchase_order_line' ? 1 : 0), 'unknown fixture table trigger');
    for (const t of table.triggers) assert(t.name === 'trg_fill_product_material_snapshot_attrs' && t.type === 23 && t.enabled === 'O' && !t.securityDefiner && t.config === null && t.body.trim() === body, 'snapshot trigger changed');
  }
  for (const f of m.foreignKeys) { assert(f.schema === 'public' && !f.unsafe && f.width === 1 && f.targetWidth === 1 && f.targetColumn === 'id', 'unknown fixture dependency'); identifier(f.table); identifier(f.column); }
}
function tablePredicates() {
  const known = 'SELECT id FROM a211_ids';
  const predicates = Object.fromEntries(businessTables.map(t => [t, [`id IN (${known})`]]));
  for (const t of ['md_product_name', 'md_warehouse', 'md_supplier', 'md_product']) predicates[t].push(`code LIKE ${literal(`${run}-%`)}`);
  predicates.md_product.push(`code IN (${literal(codes.material)},${literal(codes.created)})`);
  for (const [t, col] of [['purchase_order','bill_no'],['prod_bom','code']]) predicates[t].push(`${col} LIKE ${literal(`${run}-%`)}`);
  for (const f of metadata.foreignKeys) { (predicates[f.table] ||= []).push(`${identifier(f.column)} IN (${known})`); }
  (predicates.inv_stock_txn ||= []).push(`source_bill_id IN (${known}) OR source_bill_line_id IN (${known})`);
  return predicates;
}
function snapshotSql() {
  return `WITH ${ownedCte()} SELECT jsonb_object_agg(entry.table_name,entry.snapshot) FROM (VALUES ${Object.entries(tablePredicates()).sort(([a],[b]) => a.localeCompare(b)).map(([table,predicates]) => `(${literal(table)},(SELECT jsonb_build_object('rows',COALESCE(jsonb_agg(to_jsonb(r)::text ORDER BY to_jsonb(r)::text),'[]'::jsonb),'digest',encode(digest(COALESCE(jsonb_agg(to_jsonb(r) ORDER BY to_jsonb(r)::text),'[]'::jsonb)::text,'sha256'),'hex')) FROM public.${identifier(table)} r WHERE ${predicates.join(' OR ')}))`).join(',')}) AS entry(table_name,snapshot)`;
}
function locks() { return [...new Set([...Object.keys(tablePredicates()), 'sys_operation_log'])].sort().map(t => `LOCK TABLE public.${identifier(t)} IN SHARE ROW EXCLUSIVE MODE;`).join('\n'); }
function metadataCas() { return `IF encode(digest((${metadataSql()})::text,'sha256'),'hex')<>${literal(metadata.digest)} THEN RAISE EXCEPTION 'A211 metadata changed'; END IF;`; }
function snapshot() {
  return jsonSql(`BEGIN; SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='45s'; ${locks()} DO $m$ BEGIN ${metadataCas()} END $m$; ${snapshotSql()}; COMMIT;`);
}
function rowData(s, table) { return s[table].rows.map(raw => JSON.parse(raw)); }
function validateReferences(s) { for (const [t,value] of Object.entries(s)) if (!businessTables.includes(t)) assert.equal(value.rows.length, 0, `unplanned dependent rows in ${t}`); }
function assertSnapshotSame(a,b) { assert.deepEqual(Object.fromEntries(Object.entries(a).map(([k,v]) => [k,v.digest])), Object.fromEntries(Object.entries(b).map(([k,v]) => [k,v.digest])), 'fixture full-row set drift'); }
async function confirmMutation(table, id, fields, versionIncrement = 1) {
  const next = snapshot(); validateReferences(next);
  for (const [t, old] of Object.entries(expected)) if (t !== table) assert.equal(next[t].digest, old.digest, `unrelated ${t} changed`);
  assert(expected[table].rows.some(raw => JSON.parse(raw).id === id), 'mutation target must already be confirmed');
  const before = expected[table].rows, after = next[table].rows;
  assert.equal(before.length, after.length);
  for (const raw of before) {
    const row = JSON.parse(raw), nowRaw = after.find(r => JSON.parse(r).id === row.id); assert(nowRaw, 'known row disappeared');
    if (row.id !== id) assert.equal(nowRaw, raw, 'non-target full row changed');
    else {
      const allowed = [...Object.keys(fields), 'version', 'updated_at', 'updated_by'];
      const unchanged = sql(`SELECT ((${literal(nowRaw)}::jsonb - ARRAY[${allowed.map(literal).join(',')}]::text[]) IS NOT DISTINCT FROM (${literal(raw)}::jsonb - ARRAY[${allowed.map(literal).join(',')}]::text[]))::text`);
      assert.equal(unchanged, 'true', 'unexpected immutable target field changed');
      assert.equal(Number(JSON.parse(nowRaw).version), Number(row.version) + versionIncrement);
      for (const [key, value] of Object.entries(fields)) {
        if (['purchase_price','cost_price','min_sale_price'].includes(key)) {
          assert.equal(sql(`SELECT ${identifier(key)}::text FROM public.${identifier(table)} WHERE id=${literal(id)}::uuid`),value);
        } else assert(same(JSON.parse(nowRaw)[key], value), `unexpected ${key}`);
      }
    }
  }
  expected = next; await persist('confirmed-mutation');
}
function roleSql() { return `SELECT jsonb_build_object('roles',(SELECT COALESCE(jsonb_agg(to_jsonb(r)),'[]') FROM public.sys_role r WHERE id=${literal(ids.role)}::uuid OR code=${literal(roleCode)}),'permissions',(SELECT COALESCE(jsonb_agg(to_jsonb(p)),'[]') FROM public.sys_permission p WHERE id=${literal(ids.permission)}::uuid OR role_id=${literal(ids.role)}::uuid))`; }
async function createReadRole() {
  assert(Object.values(jsonSql(roleSql())).every(rows => rows.length === 0)); roleAttempted = true; await persist('role-intent');
  try { roleSnapshot = jsonSql(`BEGIN; INSERT INTO public.sys_role(id,code,name,enabled) VALUES(${literal(ids.role)},${literal(roleCode)},${literal(roleName)},TRUE); INSERT INTO public.sys_permission(id,role_id,permission_code,enabled) VALUES(${literal(ids.permission)},${literal(ids.role)},'inventory.stock.view',TRUE); ${roleSql()}; COMMIT;`); }
  catch(e) { unknown = true; throw e; }
  assert(same(roleSnapshot,{roles:[{id:ids.role,code:roleCode,name:roleName,enabled:true}],permissions:[{id:ids.permission,role_id:ids.role,permission_code:'inventory.stock.view',enabled:true}]})); await persist('role-confirmed');
}
async function seed() {
  const initial = snapshot(); assert(Object.values(initial).every(v => v.rows.length === 0), 'fixture UUID/code collision');
  seedAttempted = true; await persist('seed-intent');
  const q = `BEGIN; SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='45s'; ${locks()}
    DO $m$ BEGIN ${metadataCas()} IF NOT EXISTS(SELECT 1 FROM public.md_unit WHERE code='PCS' AND enabled AND audit_status='AUDITED') OR NOT EXISTS(SELECT 1 FROM public.md_product_category WHERE code='YCL' AND enabled AND audit_status='AUDITED') THEN RAISE EXCEPTION 'A211 fixture prerequisites absent'; END IF; END $m$;
    INSERT INTO public.md_product_name(id,code,name,audit_status) VALUES(${literal(ids.name)},${literal(codes.name)},${literal(materialName)},'AUDITED'),(${literal(ids.parentName)},${literal(codes.parent)},${literal(`${run}历史母件`)},'AUDITED');
    INSERT INTO public.md_warehouse(id,code,name,audit_status) VALUES(${literal(ids.warehouse)},${literal(codes.warehouse)},${literal(`${run}目标仓`)},'AUDITED'),(${literal(ids.otherWarehouse)},${literal(codes.otherWarehouse)},${literal(`${run}另仓`)},'AUDITED');
    INSERT INTO public.md_supplier(id,code,name,audit_status) VALUES(${literal(ids.supplier)},${literal(codes.supplier)},${literal(`${run}默认供应商`)},'AUDITED');
    INSERT INTO public.md_product(id,code,name,spec,unit,unit_id,category,product_category_id,default_warehouse_id,default_warehouse_code,default_supplier_id,default_supplier_code,purchase_price,cost_price,min_sale_price,is_purchase,is_inventory,is_produce,audit_status,min_stock_qty,safety_stock_qty,max_stock_qty)
    SELECT ${literal(ids.material)},${literal(codes.material)},${literal(materialName)},'历史规格',u.code,u.id,c.name,c.id,${literal(ids.warehouse)},${literal(codes.warehouse)},${literal(ids.supplier)},${literal(codes.supplier)},17.123456,18.123456,19.123456,TRUE,TRUE,FALSE,'AUDITED',7,8,9 FROM public.md_unit u CROSS JOIN public.md_product_category c WHERE u.code='PCS' AND c.code='YCL';
    INSERT INTO public.md_product(id,code,name,unit,unit_id,category,product_category_id,is_inventory,is_produce,audit_status)
    SELECT ${literal(ids.parent)},${literal(codes.parent)},${literal(`${run}历史母件`)},u.code,u.id,c.name,c.id,TRUE,TRUE,'AUDITED' FROM public.md_unit u CROSS JOIN public.md_product_category c WHERE u.code='PCS' AND c.code='YCL';
    INSERT INTO public.purchase_order(id,bill_no,supplier_id,bill_date,status,total_amount,owner_name,currency) VALUES(${literal(ids.purchase)},${literal(codes.purchase)},${literal(ids.supplier)},CURRENT_DATE,'AUDITED',34.24,${literal(run)},'CNY');
    INSERT INTO public.purchase_order_line(id,order_id,line_no,product_id,warehouse_id,qty,unit_price,amount,product_code_snapshot,product_name_snapshot,product_spec_snapshot,product_unit_snapshot) VALUES(${literal(ids.purchaseLine)},${literal(ids.purchase)},1,${literal(ids.material)},${literal(ids.warehouse)},2,17.12,34.24,${literal(codes.material)},${literal(materialName)},'历史规格','PCS');
    INSERT INTO public.prod_bom(id,code,product_id,qty,audit_status,enabled,is_current,bom_category) VALUES(${literal(ids.bom)},${literal(codes.bom)},${literal(ids.parent)},1,'AUDITED',TRUE,TRUE,'自制BOM');
    INSERT INTO public.prod_bom_line(id,bom_id,line_no,material_id,qty,product_qty,material_qty,unit_qty,issue_warehouse_id,issue_warehouse_code) VALUES(${literal(ids.bomLine)},${literal(ids.bom)},1,${literal(ids.material)},2,1,2,2,${literal(ids.warehouse)},${literal(codes.warehouse)});
    INSERT INTO public.inv_stock_balance(id,account_set_id,product_id,warehouse_id,qty_on_hand,qty_available,qty_reserved) SELECT v.id::uuid,a.id,${literal(ids.material)}::uuid,v.w::uuid,50,50,0 FROM (VALUES(${literal(ids.balance)},${literal(ids.warehouse)}),(${literal(ids.otherBalance)},${literal(ids.otherWarehouse)}))v(id,w) CROSS JOIN public.sys_account_set a WHERE a.code='BLD-TEST' AND a.schema_name='public';
    INSERT INTO public.inv_safety_stock_setting(id,product_id,warehouse_id,safety_qty,max_qty) VALUES(${literal(ids.setting)},${literal(ids.material)},${literal(ids.warehouse)},20,200),(${literal(ids.otherSetting)},${literal(ids.material)},${literal(ids.otherWarehouse)},20,200);
    INSERT INTO public.md_product(id,code,name,spec,unit,unit_id,category,product_category_id,purchase_price,cost_price,min_sale_price,audit_status)
    SELECT b.id,${literal(`${run}-CSV-`)}||lpad(b.n::text,4,'0'),CASE b.n WHEN 1 THEN '=1+1 ' WHEN 2 THEN '+1+1 ' WHEN 3 THEN '-1+1 ' WHEN 4 THEN '@SUM(1) ' WHEN 5 THEN E' \\t=1+1 ' WHEN 6 THEN E'\\r=1+1 ' WHEN 7 THEN E'中文,双"引号\\n换行 ' ELSE '批量物料 ' END || ${literal(run)},${literal(run)},u.code,u.id,c.name,c.id,0.123456,0.123456,0.123456,'AUDITED'
    FROM unnest(ARRAY[${bulkIds.map(literal).join(',')}]::uuid[]) WITH ORDINALITY b(id,n) CROSS JOIN public.md_unit u CROSS JOIN public.md_product_category c WHERE u.code='PCS' AND c.code='YCL';
    ${snapshotSql()}; COMMIT;`;
  try { seedSnapshot = jsonSql(q); expected = seedSnapshot; }
  catch(e) { unknown = true; throw e; }
  validateReferences(expected);
  assert.equal(rowData(expected,'md_product').length,1007);
  const planned = {md_product_name:[ids.name,ids.parentName],md_warehouse:[ids.warehouse,ids.otherWarehouse],md_supplier:[ids.supplier],md_product:[ids.material,ids.parent,...bulkIds],purchase_order:[ids.purchase],purchase_order_line:[ids.purchaseLine],prod_bom:[ids.bom],prod_bom_line:[ids.bomLine],inv_stock_balance:[ids.balance,ids.otherBalance],inv_safety_stock_setting:[ids.setting,ids.otherSetting]};
  for(const [table,keys] of Object.entries(planned))assert.deepEqual(rowData(expected,table).map(r=>r.id).sort(),[...keys].sort(),'exact planned table/UUID set');
  await persist('seed-confirmed');
}
function track(promise) { pending.add(promise); promise.finally(() => pending.delete(promise)).catch(() => {}); return promise; }
async function api(endpoint, { method = 'GET', body, expectedStatus = 200, actor = admin, csv = false } = {}) {
  const write = !['GET', 'HEAD'].includes(method);
  return track((async () => {
    let response, text;
    try {
      response = await fetch(new URL(endpoint, apiBase), { method, headers: { Cookie: cookies.get(actor), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(20000), redirect: 'error' });
      text = csv ? Buffer.from(await response.arrayBuffer()).toString('utf8') : await response.text();
    } catch(e) { if (write) unknown = true; throw e; }
    if (write && response.status >= 500) unknown = true;
    assert.equal(response.status, expectedStatus, `A211 API ${method} ${new URL(endpoint, apiBase).pathname} status`);
    if (csv) return text;
    try { return text ? JSON.parse(text) : {}; } catch(e) { if (write) unknown = true; throw e; }
  })());
}
function trackBrowser(c) {
  const origins = new Set([new URL(apiBase).origin, new URL(frontend).origin]);
  const relevant = r => { const u = new URL(r.url()); return origins.has(u.origin) && u.pathname.startsWith('/api/'); };
  c.on('request', r => { if (relevant(r)) browserRequests.set(r, { write: !['GET','HEAD'].includes(r.method()), terminal: false, body: null }); });
  c.on('response', response => {
    const item = browserRequests.get(response.request()); if (!item) return;
    item.body = track((async () => { try { await response.body(); if (item.write && response.status() >= 500) unknown = true; } catch(e) { if (item.write) unknown = true; throw e; } })());
    item.body.catch(() => {});
  });
  c.on('requestfinished', r => { const item=browserRequests.get(r); if(item) item.terminal=true; });
  c.on('requestfailed', r => { const item=browserRequests.get(r); if(item) { item.terminal=true; item.failed=true; if(item.write) unknown=true; } });
}
async function settleBrowser(timeoutMs=30000) {
  assert(Number.isFinite(timeoutMs) && timeoutMs>0 && timeoutMs<=30000);
  const deadline = Date.now()+timeoutMs;
  const requireTime=()=>{if(Date.now()>=deadline){unknown=true;throw new Error('A211 request drain timed out');}};
  while ([...browserRequests.values()].some(r => !r.terminal) || pending.size) {
    requireTime();
    await new Promise(resolve => setTimeout(resolve, Math.min(25,Math.max(1,deadline-Date.now()))));
  }
  requireTime();
  const records=[...browserRequests.values()];
  const outcomes=await Promise.allSettled(records.map(r=>r.body||Promise.resolve()));
  // Read-only searches can be cancelled by navigation. Their own visible/API
  // assertions prove the required reads; cancellation is not an unknown write.
  assert(records.every((r,i)=>!r.write||(!r.failed && r.body && outcomes[i].status==='fulfilled')), 'browser write request/body failed');
  requireTime();
  browserRequests.clear();
}
async function row(code) {
  const data=await api(`/api/lists/product-master-list?${new URLSearchParams({keyword:code,page:'1',pageSize:'200'})}`);
  const rows=data.rows.filter(r=>r.code===code); assert.equal(rows.length,1); return rows[0];
}
function prices(row, expectedValue) { for(const key of priceKeys) assert.equal(row[key],expectedValue,`${key} exact decimal string`); }
function dbPrices(id) { return jsonSql(`SELECT jsonb_build_object('purchasePrice',purchase_price::text,'costPrice',cost_price::text,'minSalePrice',min_sale_price::text) FROM public.md_product WHERE id=${literal(id)}::uuid`); }
async function openProduct(code, target=page) {
  await target.getByTestId('module-基础资料').hover(); await target.getByTestId('entry-product-master-list').click();
  const panel=target.getByTestId('list-page-product-master-list'); await panel.waitFor();
  await panel.getByTestId('list-keyword').fill(code); await panel.getByTestId('list-keyword').press('Enter');
  await panel.getByTestId(`open-master-${code}`).click(); await target.getByTestId('master-record-page').waitFor();
}
async function capture(name,target=page) {
  const file=path.join(artifactDir,`${name}.png`), dom=path.join(artifactDir,`${name}-dom.txt`);
  await target.screenshot({path:file,fullPage:true});
  await writeFile(dom,await target.getByTestId('content-area').ariaSnapshot(),{flag:'wx',mode:0o600});
  const bytes=await readFile(file);
  const item={name,path:path.relative(root,file),sha256:hash(bytes),dom:path.relative(root,dom),domSha256:hash(await readFile(dom)),viewport:{width:1920,height:1080},width:bytes.readUInt32BE(16),height:bytes.readUInt32BE(20),capturedAt:new Date().toISOString(),token};
  result.artifacts.push(item);result.screenshots.push(item.path);
}
async function clickMutation(testId,endpoint,{method='PATCH',status=200}={}) {
  const startedAt=Date.now(),deadline=startedAt+20000;
  let stage='observe',response,text,terminalComplete=false,bodyComplete=false;
  const timeoutError=()=>{const error=new Error('A211 mutation response deadline exceeded');error.name='TimeoutError';return error;};
  const remaining=()=>{const ms=deadline-Date.now();if(ms<=0)throw timeoutError();return ms;};
  const withinDeadline=async(operation)=>{
    const ms=remaining();let timer;
    try {
      const value=await Promise.race([Promise.resolve().then(()=>operation(ms)),new Promise((_,reject)=>{timer=setTimeout(()=>reject(timeoutError()),ms);})]);
      remaining();return value;
    } finally { clearTimeout(timer); }
  };
  try {
    const observed=page.waitForResponse(r=>new URL(r.url()).pathname===endpoint && r.request().method()===method,{timeout:remaining()}).then(r=>{response=r;return r;});
    observed.catch(()=>{});
    stage='click';await withinDeadline(ms=>page.getByTestId(testId).click({timeout:ms}));
    stage='headers';response=await withinDeadline(()=>observed);
    stage='terminal';const terminalError=await withinDeadline(()=>response.finished());if(terminalError)throw terminalError;terminalComplete=true;
    stage='body';text=await withinDeadline(()=>response.text());bodyComplete=true;
    stage='status';assert.equal(response.status(),status);
    const payload=response.request().postDataJSON();
    stage='drain';await withinDeadline(ms=>settleBrowser(ms));
    stage='decode';const body=text?JSON.parse(text):{};remaining();return {body,payload};
  } catch(error) {
    unknown=true;
    const tracked=response?browserRequests.get(response.request()):null;
    const diagnostic={phase:currentPhase,endpoint,method,stage,status:response?.status()??null,headersSeen:Boolean(response),terminalComplete,bodyComplete,requestTerminalSeen:tracked?.terminal===true,trackedBodyPending:Boolean(tracked?.body&&pending.has(tracked.body)),elapsedMs:Date.now()-startedAt,timeoutMs:20000};
    result.mutationFailure=diagnostic;
    recordPrivateFailure({...diagnostic,message:String(error?.message),stack:String(error?.stack)});
    try { await persist('mutation-response-failure'); }
    catch(persistError) { recordPrivateFailure({phase:currentPhase,stage:'mutation-response-failure-persist',message:String(persistError?.message),stack:String(persistError?.stack)}); }
    throw error;
  }
}
async function editPrices(code,value) {
  await openProduct(code); if(await page.getByTestId('master-record-edit').isVisible())await page.getByTestId('master-record-edit').click();
  for(const key of priceKeys) { const input=page.getByTestId(`master-record-${key}`); assert.equal(await input.getAttribute('step'),'0.000001'); await input.fill(value); }
  const r=await clickMutation('master-record-save',`/api/master-data/product/${code}`);
  assert.deepEqual(Object.keys(r.payload.changes).sort(),[...priceKeys].sort()); prices(r.payload.changes,value); prices(r.body,value);
  prices(await row(code),value); prices(dbPrices(ids.material),value);
  await confirmMutation('md_product',ids.material,{purchase_price:value,cost_price:value,min_sale_price:value});
  await page.reload({waitUntil:'networkidle'}); await openProduct(code);
  for(const key of priceKeys) assert.equal(await page.getByTestId(`master-record-${key}`).inputValue(),value);
  check(true,`真实页面保存→精确字符串PATCH→列表→数据库→刷新重开三价 ${value}`);
}
function csvRows(text) {
  assert(text.startsWith('\ufeff'),'CSV UTF8 BOM required'); text=text.slice(1);
  const rows=[]; let row=[],cell='',quoted=false;
  for(let i=0;i<text.length;i++) { const c=text[i]; if(quoted) { if(c==='"' && text[i+1]==='"'){cell+='"';i++;} else if(c==='"') quoted=false; else cell+=c; }
    else if(c==='"') quoted=true; else if(c===','){row.push(cell);cell='';} else if(c==='\n'){row.push(cell);rows.push(row);row=[];cell='';} else if(c==='\r' && text[i+1]==='\n'){} else cell+=c; }
  assert(!quoted,'CSV quote not closed'); if(row.length||cell){row.push(cell);rows.push(row);} return rows;
}
const csvHeaders=['系统编号','物料编码','物料名称','物料简称','条码','品牌','规格型号','物料类别','物料类型','计量单位','净重','毛重','表面处理','可采购','可销售','可库存','可自制','可委外','采购价','参考成本','最低销售价','进项/销项税率(%)','默认仓库编码','默认供应商编码','默认生产车间','状态','审核状态','备注','更新时间'];
async function saveCsv(name,text) {
  const file=path.join(artifactDir,`${name}.csv`);await writeFile(file,text,{flag:'wx',mode:0o600});
  result.artifacts.push({name,path:path.relative(root,file),sha256:hash(text),bytes:Buffer.byteLength(text),token});
}
async function downloadCsv(keyword,name) {
  const deadline=Date.now()+20000;let stage='navigation';
  const timeoutError=()=>{const error=new Error('A211 CSV download deadline exceeded');error.name='TimeoutError';return error;};
  const remaining=()=>{const ms=deadline-Date.now();if(ms<=0)throw timeoutError();return ms;};
  const withinDeadline=async(operation)=>{
    const ms=remaining();let timer;
    try {
      const value=await Promise.race([Promise.resolve().then(()=>operation(ms)),new Promise((_,reject)=>{timer=setTimeout(()=>reject(timeoutError()),ms);})]);
      remaining();return value;
    } finally { clearTimeout(timer); }
  };
  try {
    await withinDeadline(ms=>page.getByTestId('module-基础资料').hover({timeout:ms}));
    await withinDeadline(ms=>page.getByTestId('entry-product-master-list').click({timeout:ms}));
    const panel=page.getByTestId('list-page-product-master-list');
    stage='filter';await withinDeadline(ms=>panel.getByTestId('list-keyword').fill(keyword,{timeout:ms}));
    const loaded=page.waitForResponse(r=>r.request().method()==='GET' && new URL(r.url()).pathname==='/api/lists/product-master-list' && new URL(r.url()).searchParams.get('keyword')===keyword,{timeout:remaining()});
    loaded.catch(()=>{});
    await withinDeadline(ms=>panel.getByTestId('list-keyword').press('Enter',{timeout:ms}));
    stage='filter-response';const response=await withinDeadline(()=>loaded);
    const terminalError=await withinDeadline(()=>response.finished());if(terminalError)throw terminalError;
    stage='more-menu';await withinDeadline(ms=>panel.getByTestId('list-more-actions').hover({timeout:ms}));
    await withinDeadline(ms=>panel.getByTestId('list-export').waitFor({state:'visible',timeout:ms}));
    const pendingDownload=page.waitForEvent('download',{timeout:remaining()});
    pendingDownload.catch(()=>{});
    stage='export-click';await withinDeadline(ms=>panel.getByTestId('list-export').click({timeout:ms}));
    stage='download';const download=await withinDeadline(()=>pendingDownload),file=path.join(artifactDir,`${name}.csv`);
    stage='save';await withinDeadline(()=>download.saveAs(file));
    assert.equal(await withinDeadline(()=>download.failure()),null);
    const text=await withinDeadline(()=>readFile(file,'utf8'));
    result.artifacts.push({name,path:path.relative(root,file),sha256:hash(text),bytes:Buffer.byteLength(text),token});
    return csvRows(text);
  } catch(error) {
    recordPrivateFailure({phase:currentPhase,stage:`downloadCsv:${stage}`,message:String(error?.message),stack:String(error?.stack)});
    throw error;
  }
}
async function otherStock() {
  const schemas=jsonSql(`SELECT COALESCE(jsonb_agg(DISTINCT schema_name),'[]') FROM public.sys_account_set WHERE enabled`);
  for(const s of schemas) identifier(s);
  return jsonSql(`WITH ${ownedCte()} SELECT jsonb_build_object(${schemas.flatMap(s=>['inv_stock_balance','inv_safety_stock_setting'].map(t=>`${literal(`${s}.${t}`)},(SELECT encode(digest(COALESCE(jsonb_agg(to_jsonb(r) ORDER BY to_jsonb(r)::text),'[]'::jsonb)::text,'sha256'),'hex') FROM ${identifier(s)}.${identifier(t)} r ${s==='public'?'WHERE product_id NOT IN (SELECT id FROM a211_ids) AND warehouse_id NOT IN (SELECT id FROM a211_ids)':''})`)).join(',')})`);
}
async function initialize() {
  result.startedAt=new Date().toISOString();await mkdir(artifactDir,{recursive:true,mode:0o700});await persist('planned');
  const m=jsonSql(`SELECT jsonb_build_object('data',m,'digest',encode(digest(m::text,'sha256'),'hex')) FROM (${metadataSql()})q(m)`);metadata={...m.data,digest:m.digest};await validateMetadata(metadata);
  originalOtherStock=await otherStock();result.untouchedStockScopes=Object.keys(originalOtherStock);await createReadRole();
  admin=createIsolatedAdminSessionFixture(apiBase,{label:'a211_admin',autoManageRequestFence:true,allowForcedRedisRelease:true});actors.push(admin);await persist('admin-created');
  limited=createIsolatedRoleSessionFixture(apiBase,{label:'a211_view',roleCode,expectedRole:roleName,autoManageRequestFence:true,allowForcedRedisRelease:true});actors.push(limited);await persist('view-created');
  for(const a of actors){const f=await a.openRequestFence();assert(f.state==='OPEN'&&f.activeCount===0);}
  browser=await chromium.launch({headless:true});context=await browser.newContext({viewport:{width:1920,height:1080},acceptDownloads:true});trackBrowser(context);
  cookies.set(admin,await admin.installInBrowser(context));page=await context.newPage();page.setDefaultTimeout(20000);
  await page.goto(frontend,{waitUntil:'networkidle'});await settleBrowser();
  lowContext=await browser.newContext({viewport:{width:1920,height:1080}});trackBrowser(lowContext);
  cookies.set(limited,await limited.installInBrowser(lowContext));lowPage=await lowContext.newPage();lowPage.setDefaultTimeout(20000);
  await seed();
}
async function createExactProduct(value,key,browserCreate=false) {
  const code=codes[key];
  const payload={code,name:materialName,category:'YCL',unit:'PCS',defaultSupplierCode:codes.supplier,defaultWarehouseCode:codes.warehouse,...Object.fromEntries(priceKeys.map(k=>[k,value]))};
  result.createIntent={code,requestSha256:hash(JSON.stringify(payload))};await persist('api-create-intent');
  let response;
  if(browserCreate){
    await page.getByTestId('module-基础资料').hover();await page.getByTestId('entry-product-master-list').click();
    await page.getByTestId('list-page-product-master-list').getByTestId('list-create').click();
    await page.getByTestId('master-record-code').fill(code);
    for(const [field,text] of [['name',materialName],['category','YCL'],['unit','PCS'],['defaultSupplierCode',codes.supplier],['defaultWarehouseCode',codes.warehouse]]){
      const input=page.getByTestId(`master-record-${field}`);await input.fill(text);
      await input.locator('..').getByRole('button').filter({hasText:text}).first().click();
    }
    for(const price of priceKeys)await page.getByTestId(`master-record-${price}`).fill(value);
    for(const retired of ['minStockQty','safetyStockQty','maxStockQty'])assert.equal(await page.getByTestId(`master-record-${retired}`).count(),0);
    await capture('create-reference-price-boundary');
    const saved=await clickMutation('master-record-save','/api/master-data/product',{method:'POST',status:201});
    prices(saved.payload,value);assert.equal(saved.payload.code,code);response=saved.body;
    check(true,'真实新建表单使用App创建序列化，三项大价POST为精确字符串且退役阈值未提交');
    for(const retired of ['minStockQty','safetyStockQty','maxStockQty'])assert(!Object.hasOwn(saved.payload,retired));
  }else response=await api('/api/master-data/product',{method:'POST',body:payload,expectedStatus:201});
  assert(/^[0-9a-f-]{36}$/.test(response.id));createdId=response.id;createdIds.push(createdId);prices(response,value);
  const next=snapshot();validateReferences(next);
  for(const [t,v] of Object.entries(expected))if(t!=='md_product')assert.equal(next[t].digest,v.digest);
  const oldRows=new Map(rowData(expected,'md_product').map(r=>[r.id,r]));
  const added=rowData(next,'md_product').filter(r=>!oldRows.has(r.id));assert.equal(added.length,1);assert.equal(added[0].id,createdId);assert.equal(added[0].code,code);assert.equal(added[0].name,materialName);assert.equal(added[0].version,0);
  for(const raw of expected.md_product.rows)assert(next.md_product.rows.includes(raw),'creation must preserve all earlier full rows');
  prices(dbPrices(createdId),value);expected=next;await persist('api-create-confirmed');
  prices(await row(code),value);await openProduct(code);
  for(const k of priceKeys)assert.equal(await page.getByTestId(`master-record-${k}`).inputValue(),value);
  check(true,`真实POST创建三价 ${value}，返回和列表/详情完整保持，默认供应商/仓库真实引用`);
}
async function runBusiness() {
  currentPhase='create-and-prices';
  await createExactProduct(smallPrice,'created');await createExactProduct(largePrice,'createdLarge',true);
  await editPrices(codes.material,smallPrice);await capture('reference-prices-six-decimals');
  await editPrices(codes.material,largePrice);await capture('reference-prices-boundary');
  for(const field of ['minStockQty','safetyStockQty','maxStockQty'])assert.equal(await page.getByTestId(`master-record-${field}`).count(),0);
  check(true,'物料详情不再显示三项旧库存阈值，历史兼容值保持原行');
  if(await page.getByTestId('master-record-edit').isVisible())await page.getByTestId('master-record-edit').click();await page.getByTestId('master-record-defaultSupplierCode').fill('');
  let changed=await clickMutation('master-record-save',`/api/master-data/product/${codes.material}`);
  assert.deepEqual(changed.payload.changes,{defaultSupplierCode:null});prices(await row(codes.material),largePrice);
  await confirmMutation('md_product',ids.material,{default_supplier_id:null,default_supplier_code:null});
  if(await page.getByTestId('master-record-edit').isVisible())await page.getByTestId('master-record-edit').click();await page.getByTestId('master-record-defaultSupplierCode').fill(codes.supplier);
  await page.getByTestId('master-record-defaultSupplierCode').locator('..').getByRole('button').filter({hasText:codes.supplier}).first().click();
  changed=await clickMutation('master-record-save',`/api/master-data/product/${codes.material}`);
  assert.deepEqual(changed.payload.changes,{defaultSupplierCode:codes.supplier});
  await confirmMutation('md_product',ids.material,{default_supplier_id:ids.supplier,default_supplier_code:codes.supplier});
  prices(dbPrices(ids.material),largePrice);await page.reload({waitUntil:'networkidle'});await openProduct(codes.material);
  assert.equal(await page.getByTestId('master-record-defaultSupplierCode').inputValue(),codes.supplier);
  check(true,'真实默认供应商selector保存/刷新重开；非价格dirty PATCH仅含供应商且不覆盖大参考价');
  const current=await row(codes.material),endpoint=`/api/master-data/product/${codes.material}`;
  for(const [label,changes,version,status,actor] of [
    ['旧version409',{purchasePrice:smallPrice},current.version-1,409,admin],
    ['已引用身份保护',{spec:'不得覆写历史'},current.version,409,admin],
    ['三价超六位拒绝',{purchasePrice:'0.1234567'},current.version,400,admin],
    ['三价整数越界拒绝',{costPrice:'1000000000000'},current.version,400,admin],
    ['价格字符串指数拒绝',{minSalePrice:'1e-6'},current.version,400,admin],
    ['低权维护403',{purchasePrice:smallPrice},current.version,403,limited]
  ]){await api(endpoint,{method:'PATCH',body:{version,changes},expectedStatus:status,actor});assertSnapshotSame(snapshot(),expected);check(true,label+'且原行不变');}
  const numeric=await api(endpoint,{method:'PATCH',body:{version:current.version,changes:{purchasePrice:0.000001}}});
  assert.equal(numeric.purchasePrice,'0.000001');await confirmMutation('md_product',ids.material,{purchase_price:'0.000001'});
  const numericVersion=(await row(codes.material)).version;
  await api(endpoint,{method:'PATCH',body:{version:numericVersion,changes:{purchasePrice:largePrice}}});await confirmMutation('md_product',ids.material,{purchase_price:largePrice});
  check(true,'旧JSON number数值1e-6兼容，完整大价恢复且其它decimal协议不改');

  currentPhase='warehouse-alert';
  await page.reload({waitUntil:'networkidle'});await openProduct(codes.material);
  const settingsBefore=await api('/api/inventory/stock-alert-settings');assert(settingsBefore.some(s=>s.id===ids.setting));
  let alerts=await api(`/api/lists/stock-alert-list?${new URLSearchParams({keyword:codes.material,page:'1',pageSize:'200'})}`);
  assert.equal(alerts.rows.filter(r=>r.productCode===codes.material).length,0);
  await page.getByTestId('master-record-stock-alert').click();await page.getByTestId('stock-alert-product-context').waitFor();
  assert((await page.getByTestId('stock-alert-product-context').innerText()).includes(codes.material));
  await page.getByTestId('stock-alert-settings').click();await page.getByTestId('stock-alert-settings-dialog').waitFor();
  assert.equal(await page.getByTestId('stock-alert-product-code').inputValue(),codes.material);
  assert.equal(await page.getByTestId('stock-alert-warehouse-code').inputValue(),'');
  assertSnapshotSame(snapshot(),expected);
  await page.getByTestId('stock-alert-warehouse-code').fill(codes.warehouse);
  await page.getByTestId('stock-alert-safety-qty').fill('100');await page.getByTestId('stock-alert-max-qty').fill('200');
  await clickMutation('stock-alert-save','/api/inventory/stock-alert-settings',{method:'PUT'});
  await confirmMutation('inv_safety_stock_setting',ids.setting,{safety_qty:100,max_qty:200});
  alerts=await api(`/api/lists/stock-alert-list?${new URLSearchParams({keyword:codes.material,page:'1',pageSize:'200'})}`);
  const selected=alerts.rows.filter(r=>r.productCode===codes.material);assert.equal(selected.length,1);assert.equal(selected[0].warehouseCode,codes.warehouse);assert.equal(Number(selected[0].diffQty),50);
  assert.equal(rowData(expected,'inv_stock_balance').find(r=>r.id===ids.balance).qty_available,50);
  assert(seedSnapshot.inv_safety_stock_setting.rows.find(r=>JSON.parse(r).id===ids.otherSetting)===expected.inv_safety_stock_setting.rows.find(r=>JSON.parse(r).id===ids.otherSetting));
  assert(same(await otherStock(),originalOtherStock));
  check(true,'物料真实入口显式选仓；available50/阈值20无预警→100差量50；另仓和其它tenant库存/设置完整摘要保持');
  await capture('warehouse-alert-settings');await page.getByTestId('stock-alert-settings-dialog').getByRole('button',{name:'关闭',exact:true}).click();await capture('warehouse-alert-result');
  const inventory=await api(`/api/lists/inventory-query-list?${new URLSearchParams({keyword:codes.material,page:'1',pageSize:'200'})}`);
  assert.equal(inventory.rows.find(r=>r.warehouse===`${run}目标仓`).status,'低库存');assert.equal(inventory.rows.find(r=>r.warehouse===`${run}另仓`).status,'正常');
  check(true,'库存查询提示使用同一按仓阈值，未沿用固定20');
  for(const [method,url,body] of [['PUT','/api/inventory/stock-alert-settings',{productCode:codes.material,warehouseCode:codes.warehouse,safetyQty:1,maxQty:200}],['DELETE',`/api/inventory/stock-alert-settings/${ids.setting}`,undefined]]){
    await api(url,{method,body,expectedStatus:403,actor:limited});assertSnapshotSame(snapshot(),expected);
  }
  const readable=await api('/api/inventory/stock-alert-settings',{actor:limited});assert(readable.some(s=>s.id===ids.setting));
  await lowPage.goto(frontend,{waitUntil:'networkidle'});await lowPage.getByTestId('module-库存管理').hover();await lowPage.getByTestId('query-stock-alert-list').click();
  await lowPage.getByTestId('stock-alert-settings').click();await lowPage.getByTestId('stock-alert-readonly-hint').waitFor();
  for(const id of ['stock-alert-save','stock-alert-product-code','stock-alert-warehouse-code','stock-alert-safety-qty',`stock-alert-edit-${codes.material}-${codes.warehouse}`,`stock-alert-delete-${codes.material}-${codes.warehouse}`]) assert(await lowPage.getByTestId(id).isDisabled());
  await capture('warehouse-alert-readonly',lowPage);
  check(true,'只读角色可在真实页面查看按仓设置，维护控件禁用且PUT/DELETE403');

  currentPhase='csv-and-old-preferences';
  const oldColumns=[{field:'code',title:'物料编码',visible:true},{field:'name',title:'物料名称',visible:true},...['minStockQty','safetyStockQty','maxStockQty'].map(field=>({field,title:field,visible:true,width:120}))];
  await page.evaluate(value=>localStorage.setItem('jdy:list-columns:v3:product-master-list:header',JSON.stringify(value)),oldColumns);
  await page.reload({waitUntil:'networkidle'});
  const csv=await downloadCsv(run,'products-filtered-all');assert.deepEqual(csv[0],csvHeaders);
  const allExpected=[codes.material,codes.parent,codes.created,codes.createdLarge,...bulkIds.map((_,i)=>`${run}-CSV-${String(i+1).padStart(4,'0')}`)];
  assert.equal(csv.length-1,1009);assert.deepEqual(csv.slice(1).map(r=>r[1].replace(/^\t/,'')).sort(),allExpected.sort());
  for(const r of csv.slice(1))assert.equal(r.length,csvHeaders.length);
  const main=csv.find(r=>r[1]===`\t${codes.material}`);assert(main);for(const title of ['采购价','参考成本','最低销售价'])assert.equal(main[csvHeaders.indexOf(title)],largePrice);
  assert.equal(main[csvHeaders.indexOf('默认供应商编码')],`\t${codes.supplier}`);
  for(let i=1;i<=6;i++){const r=csv.find(r=>r[1]===`\t${run}-CSV-${String(i).padStart(4,'0')}`);assert(r[2].startsWith("'"),'formula/leading control must be neutralized');}
  assert.equal(csv.find(r=>r[1]===`\t${run}-CSV-0007`)[2],`中文,双"引号\n换行 ${run}`);
  check(true,'真实下载中文29列表头/BOM，筛选1009行全量超过1000；编码前导零文本、公式控制符、逗号引号换行及六位大价完整');
  await page.getByTestId('column-settings').click();const settingsText=await page.getByTestId('column-settings-dialog').innerText();
  for(const title of ['最低库存数量','最高库存数量','安全库存','minStockQty','safetyStockQty','maxStockQty'])assert(!settingsText.includes(title));
  await capture('product-columns-and-csv');await page.getByTestId('column-settings-ok').click();
  check(true,'真实载入旧v3列偏好后，列设置未复活三项退役阈值');
  const empty=await downloadCsv(`${run}-NONE`,'products-empty');assert.deepEqual(empty,[csvHeaders]);
  const filter={code:{operator:'包含',value:'-CSV-'}};
  const sortedText=await api(`/api/lists/product-master-list/export.csv?${new URLSearchParams({keyword:run,pageSize:'1',sortField:'code',sortOrder:'desc',columnFilters:JSON.stringify(filter)})}`,{csv:true});
  await saveCsv('products-filtered-sorted',sortedText);const sorted=csvRows(sortedText);
  assert.equal(sorted.length,1006);assert.deepEqual(sorted.slice(1).map(r=>r[1].slice(1)),bulkIds.map((_,i)=>`${run}-CSV-${String(i+1).padStart(4,'0')}`).reverse());
  for(const row of sorted.slice(1))for(const key of ['采购价','参考成本','最低销售价'])assert.equal(row[csvHeaders.indexOf(key)],smallPrice);
  check(true,'空结果仍有完整中文表头；列筛选+倒序导出1005行忽略分页且三价六位数字语义保持');
  for(const table of ['purchase_order','purchase_order_line','prod_bom','prod_bom_line'])assert.equal(expected[table].digest,seedSnapshot[table].digest);
  assertSnapshotSame(snapshot(),expected);assert(same(await otherStock(),originalOtherStock));
  check(true,'已审核采购/BOM完整历史字段和所有未获授权关联逐表不变');
  result.finalPrices=await row(codes.material);result.finalPrices=Object.fromEntries(['code','version',...priceKeys,'defaultSupplierCode','auditStatus'].map(k=>[k,result.finalPrices[k]]));
  await settleBrowser();result.ok=true;
}
async function cleanupBusiness() {
  if(!seedAttempted)return;
  assert(expected && !unknown && !recoveryFailed && clientsClosed && sessionsClosed && fencesClosed,'A211 business deletion requires known writes and all closures');
  validateReferences(expected);cleanupAttempted=true;await persist('before-business-cleanup');
  const expectedDigests=Object.fromEntries(Object.entries(expected).map(([k,v])=>[k,v.digest]));
  const order=['inv_safety_stock_setting','inv_stock_balance','prod_bom_line','prod_bom','purchase_order_line','purchase_order','md_product','md_product_name','md_warehouse','md_supplier'];
  try {
    sql(`BEGIN; SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='45s'; ${locks()}
      DO $cleanup$ DECLARE current_snapshot jsonb; owned_ids uuid[]:=ARRAY[${allIds().map(literal).join(',')}]::uuid[]; BEGIN ${metadataCas()}
      current_snapshot:=(${snapshotSql()});
      IF (SELECT jsonb_object_agg(key,value->>'digest') FROM jsonb_each(current_snapshot)) IS DISTINCT FROM ${literal(JSON.stringify(expectedDigests))}::jsonb THEN RAISE EXCEPTION 'A211 full row and dependency CAS refused'; END IF;
      IF EXISTS(SELECT 1 FROM public.sys_operation_log WHERE target_id=ANY(owned_ids) AND (operated_by IS NULL OR operated_by NOT IN(${actors.map(a=>`${literal(a.userId)}::uuid`).join(',')}))) THEN RAISE EXCEPTION 'A211 unknown actor reference'; END IF;
      ${order.map(t=>`DELETE FROM public.${identifier(t)} WHERE id=ANY(owned_ids);`).join('\n')}
      END $cleanup$; COMMIT;`);
  }catch(e){unknown=true;throw e;}
  const after=snapshot();assert(Object.values(after).every(v=>v.rows.length===0),'known UUID/parent/code references remain');
  assert(same(await otherStock(),originalOtherStock));result.businessRemoved=true;await persist('business-removed');
}
async function cleanupRole() {
  if(!roleAttempted)return;
  assert(roleSnapshot && !unknown && !recoveryFailed && actors.every(a=>a.a211Closed),'A211 role requires confirmed actor closure');
  try { sql(`BEGIN; LOCK TABLE public.sys_role,public.sys_permission,public.sys_user_role,public.sys_user_account_set IN SHARE ROW EXCLUSIVE MODE;
    DO $r$ BEGIN IF (${roleSql()}) IS DISTINCT FROM ${literal(JSON.stringify(roleSnapshot))}::jsonb OR EXISTS(SELECT 1 FROM public.sys_user_role WHERE role_id=${literal(ids.role)}::uuid) OR EXISTS(SELECT 1 FROM public.sys_user_account_set WHERE role_code=${literal(roleCode)}) THEN RAISE EXCEPTION 'A211 role CAS refused'; END IF; END $r$;
    DELETE FROM public.sys_permission WHERE id=${literal(ids.permission)}::uuid AND role_id=${literal(ids.role)}::uuid;
    DELETE FROM public.sys_role WHERE id=${literal(ids.role)}::uuid AND code=${literal(roleCode)}; COMMIT;`); } catch(e) { unknown=true;throw e; }
  assert(Object.values(jsonSql(roleSql())).every(rows=>rows.length===0));result.roleRemoved=true;
}
async function cleanup() {
  currentPhase='cleanup';const failures=[];
  const attempt=async(name,fn)=>{try{await fn();}catch(e){failures.push({stage:name,...safeError(e)});recordPrivateFailure({stage:name,message:String(e?.message),stack:String(e?.stack)});try{await persist('cleanup-failure');}catch{}}};
  await attempt('request-drain',async()=>{await settleBrowser();assert.equal(pending.size,0);});
  await attempt('browser-close',async()=>{if(browser)await browser.close();await settleBrowser();clientsClosed=true;});
  await attempt('serial-logout',async()=>{const errors=[];for(const actor of actors){try{const cookie=cookies.get(actor);if(cookie)await actor.logout(cookie);}catch(e){errors.push(e);}}assert.equal(errors.length,0);sessionsClosed=true;});
  await attempt('fence-drain',async()=>{const errors=[];for(const actor of actors){try{const f=await actor.closeAndDrainRequestFence();assert(f.state==='CLOSED'&&f.activeCount===0);}catch(e){errors.push(e);}}assert.equal(errors.length,0);fencesClosed=true;});
  if(failures.length===0)await attempt('business-CAS',cleanupBusiness);
  for(const actor of [...actors].reverse())await attempt('identity',async()=>{const closed=await actor.cleanup({allowForcedRedisRelease:true});assert(closed.closed);actor.a211Closed=true;});
  if(failures.length===0)await attempt('role-CAS',cleanupRole);
  result.cleanup=failures.length===0 && (!seedAttempted || result.businessRemoved===true) && (!roleAttempted || result.roleRemoved===true);
  result.cleanupFailures=failures;result.unknownOutcome=unknown;
  await attempt('final-recovery',()=>persist('final'));
  if(failures.length || recoveryFailed || unknown){result.cleanup=false;result.ok=false;process.exitCode=1;}
  result.recovery.failed=recoveryFailed;result.generatedAt=new Date().toISOString();
  const bytes=JSON.stringify(result,null,2)+'\n';await writeFile(path.join(artifactDir,'result.json'),bytes,{flag:'wx',mode:0o600});await writeFile(resultPath,bytes,{mode:0o600});process.stdout.write(bytes);
}
async function runScenario(){await initialize();await runBusiness();}
try { await runScenario(); }
catch(error){result.ok=false;result.failure=safeError(error);recordPrivateFailure({phase:currentPhase,message:String(error?.message),stack:String(error?.stack)});process.exitCode=1;try{await persist('failure-before-cleanup');}catch{}}
finally { await cleanup(); }
