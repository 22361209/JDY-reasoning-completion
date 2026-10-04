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
const token = randomBytes(8).toString('hex'), run = `A212-${token}`;
const codes = Object.fromEntries(['material','name','parent','legacy','warehouse','supplier','purchase','bom','copy'].map(k => [k, `${run}-${k}`]));
const ids = Object.fromEntries(['material','name','parent','parentName','legacy','legacyName','warehouse','supplier','purchase','purchaseLine','bom','bomLine'].map(k => [k, randomUUID()]));
const materialName = `${run}附件材料`;
const artifactDir = path.join(root, 'verification/a212', token);
const privateDirectory = path.join(tmpdir(), `jdy-a212-${token}`);
const resultPath = path.join(root, 'verification/a212-product-attachments-regression.json');
const result = { ok:false, token, run, assertions:[], screenshots:[], artifacts:[], downloads:[], samples:[], cleanup:false, recovery:{privateDirectory},
  coverageDependencies:[
    'Separate-tenant proof belongs to TenantMasterDataBomNumberingIsolationTest#productAttachmentsRemainTenantAndVersionScoped; this script does not run a second browser tenant.',
    'Actual decoded 10MiB/11MiB boundaries and encoded-length-before-decode are backend tests; this HTTP run checks declared oversize and small invalid payloads.'
  ], limits:['Only this run confirmed UUID/code rows are deleted; unknown writes and failed closure retain recovery evidence.', 'PDF canvas pixels, page transitions and original bytes are checked; screenshots require separate visual review and DOM labels are not treated as PDF text.'] };
const businessTables = ['md_product_name','md_warehouse','md_supplier','md_product','purchase_order','purchase_order_line','prod_bom','prod_bom_line'];
const attachmentColumns = ['drawing_file_name','drawing_file_data','image_file_names','image_file_data'];
const groupFields = {drawing:['drawingFileName','drawingFileData'],image:['imageFileNames','imageFileData']};
const createdIds = [], actors = [], cookies = new Map(), pending = new Set(), browserRequests = new Map();
let admin, limited, denied, browser, context, lowContext, deniedContext, page, lowPage, deniedPage, metadata, expected, seedSnapshot, createdId, samples, originalOtherStock;
let seedAttempted=false, unknown=false, recoveryFailed=false, clientsClosed=false, fencesClosed=false, sessionsClosed=false, cleanupAttempted=false;
let recoveryIndex=0, currentPhase='initialize', privateFailure=null;
const canonical = x => Array.isArray(x) ? `[${x.map(canonical).join(',')}]` : x && typeof x==='object' ? `{${Object.keys(x).sort().map(k=>`${JSON.stringify(k)}:${canonical(x[k])}`).join(',')}}` : JSON.stringify(x);
const hash = x => createHash('sha256').update(x).digest('hex');
const same = (a,b) => canonical(a)===canonical(b);
const literal = v => v==null ? 'NULL' : `'${String(v).replaceAll("'", "''")}'`;
function identifier(v) { assert(/^[a-z][a-z0-9_]{0,62}$/.test(v)); return `"${v}"`; }
function check(v, message) { assert(v, message); result.assertions.push(message); }
function safeError(error) { return { phase: currentPhase, kind: ['AssertionError', 'TimeoutError', 'AbortError'].includes(error?.name) ? error.name : 'Error', message: 'A212 operation failed; see private recovery evidence' }; }
function recordPrivateFailure(detail) { if (privateFailure === null) privateFailure = { ...detail, subsequent: [] }; else privateFailure.subsequent.push(detail); }
function sql(statement) {
  assert(Buffer.byteLength(statement, 'utf8') < 120 * 1024, 'A212 SQL exceeds controlled UTF8 argv bound');
  try { return execFileSync('docker', ['exec', '-i', container, 'psql', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-U', databaseUser, '-d', database, '-c', statement], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 32 * 1024 * 1024 }).trim(); }
  catch (e) { recordPrivateFailure({ phase: currentPhase, message: String(e?.message), stderr: String(e?.stderr || '') }); throw new Error('A212 controlled SQL failed'); }
}
const jsonSql = q => JSON.parse(sql(q));
function allIds() { return [...Object.values(ids), ...createdIds]; }
function ownedCte() { return `a212_ids AS (SELECT unnest(ARRAY[${allIds().map(literal).join(',')}]::uuid[]) AS id)`; }
async function persist(stage) {
  try {
    await mkdir(privateDirectory,{recursive:true,mode:0o700});
    const file=path.join(privateDirectory,`${String(recoveryIndex++).padStart(4,'0')}-${stage}.json`);
    const bytes=JSON.stringify({token,run,stage,capturedAt:new Date().toISOString(),ids,codes,createdIds,metadata,seedSnapshot,expected,originalOtherStock,
      seedAttempted,unknown,recoveryFailed,clientsClosed,sessionsClosed,fencesClosed,cleanupAttempted,privateFailure,
      actors:actors.map(a=>({username:a.username,userId:a.userId,generation:a.requestFenceGeneration}))},null,2)+'\n';
    await writeFile(file,bytes,{flag:'wx',mode:0o600});result.recovery.lastStage={path:file,sha256:hash(bytes)};
  } catch(e) { recoveryFailed=true;throw e; }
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
  const known = 'SELECT id FROM a212_ids';
  const predicates = Object.fromEntries(businessTables.map(t => [t, [`id IN (${known})`]]));
  for (const t of ['md_product_name', 'md_warehouse', 'md_supplier', 'md_product']) predicates[t].push(`code LIKE ${literal(`${run}-%`)}`);
  predicates.md_product.push(`code IN (${literal(codes.material)},${literal(codes.copy)})`);
  for (const [t, col] of [['purchase_order','bill_no'],['prod_bom','code']]) predicates[t].push(`${col} LIKE ${literal(`${run}-%`)}`);
  for (const f of metadata.foreignKeys) { (predicates[f.table] ||= []).push(`${identifier(f.column)} IN (${known})`); }
  (predicates.inv_stock_txn ||= []).push(`source_bill_id IN (${known}) OR source_bill_line_id IN (${known})`);
  return predicates;
}
function snapshotSql() {
  return `WITH ${ownedCte()} SELECT jsonb_object_agg(entry.table_name,entry.snapshot) FROM (VALUES ${Object.entries(tablePredicates()).sort(([a],[b]) => a.localeCompare(b)).map(([table,predicates]) => `(${literal(table)},(SELECT jsonb_build_object('rows',COALESCE(jsonb_agg(to_jsonb(r)::text ORDER BY to_jsonb(r)::text),'[]'::jsonb),'digest',encode(digest(COALESCE(jsonb_agg(to_jsonb(r) ORDER BY to_jsonb(r)::text),'[]'::jsonb)::text,'sha256'),'hex')) FROM public.${identifier(table)} r WHERE ${predicates.join(' OR ')}))`).join(',')}) AS entry(table_name,snapshot)`;
}
function locks() { return [...new Set([...Object.keys(tablePredicates()), 'sys_operation_log'])].sort().map(t => `LOCK TABLE public.${identifier(t)} IN SHARE ROW EXCLUSIVE MODE;`).join('\n'); }
function metadataCas() { return `IF encode(digest((${metadataSql()})::text,'sha256'),'hex')<>${literal(metadata.digest)} THEN RAISE EXCEPTION 'A212 metadata changed'; END IF;`; }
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
function track(promise) { pending.add(promise); promise.finally(() => pending.delete(promise)).catch(() => {}); return promise; }
async function api(endpoint, { method = 'GET', body, expectedStatus = 200, actor = admin } = {}) {
  const write = !['GET', 'HEAD'].includes(method);
  return track((async () => {
    let response, text;
    try {
      response = await fetch(new URL(endpoint, apiBase), { method, headers: { Cookie: cookies.get(actor), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(20000), redirect: 'error' });
      text = await response.text();
    } catch(e) { if (write) unknown = true; throw e; }
    if (write && response.status >= 500) unknown = true;
    assert.equal(response.status, expectedStatus, `A212 API ${method} ${new URL(endpoint, apiBase).pathname} status`);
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
  const requireTime=()=>{if(Date.now()>=deadline){unknown=true;throw new Error('A212 request drain timed out');}};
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
  const timeoutError=()=>{const error=new Error('A212 mutation response deadline exceeded');error.name='TimeoutError';return error;};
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
async function seed() {
  assert(Object.values(snapshot()).every(v=>v.rows.length===0),'fixture UUID/code collision');
  seedAttempted=true;await persist('seed-intent');
  const statement=`BEGIN; SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='45s'; ${locks()}
    DO $m$ BEGIN ${metadataCas()} IF NOT EXISTS(SELECT 1 FROM public.md_unit WHERE code='PCS' AND enabled AND audit_status='AUDITED') OR NOT EXISTS(SELECT 1 FROM public.md_product_category WHERE code='YCL' AND enabled AND audit_status='AUDITED') THEN RAISE EXCEPTION 'A212 prerequisites absent'; END IF; END $m$;
    INSERT INTO public.md_product_name(id,code,name,audit_status) VALUES
      (${literal(ids.name)},${literal(codes.name)},${literal(materialName)},'AUDITED'),
      (${literal(ids.parentName)},${literal(codes.parent)},${literal(`${run}历史母件`)},'AUDITED'),
      (${literal(ids.legacyName)},${literal(codes.legacy)},${literal(`${run}旧附件材料`)},'AUDITED');
    INSERT INTO public.md_warehouse(id,code,name,audit_status) VALUES(${literal(ids.warehouse)},${literal(codes.warehouse)},${literal(`${run}仓库`)},'AUDITED');
    INSERT INTO public.md_supplier(id,code,name,audit_status) VALUES(${literal(ids.supplier)},${literal(codes.supplier)},${literal(`${run}供应商`)},'AUDITED');
    INSERT INTO public.md_product(id,code,name,spec,unit,unit_id,category,product_category_id,default_warehouse_id,default_warehouse_code,default_supplier_id,default_supplier_code,purchase_price,is_purchase,is_inventory,audit_status)
      SELECT ${literal(ids.material)},${literal(codes.material)},${literal(materialName)},'附件维护历史规格',u.code,u.id,c.name,c.id,${literal(ids.warehouse)},${literal(codes.warehouse)},${literal(ids.supplier)},${literal(codes.supplier)},17.123456,TRUE,TRUE,'AUDITED' FROM public.md_unit u CROSS JOIN public.md_product_category c WHERE u.code='PCS' AND c.code='YCL';
    INSERT INTO public.md_product(id,code,name,unit,unit_id,category,product_category_id,is_inventory,is_produce,audit_status)
      SELECT ${literal(ids.parent)},${literal(codes.parent)},${literal(`${run}历史母件`)},u.code,u.id,c.name,c.id,TRUE,TRUE,'AUDITED' FROM public.md_unit u CROSS JOIN public.md_product_category c WHERE u.code='PCS' AND c.code='YCL';
    INSERT INTO public.md_product(id,code,name,unit,unit_id,category,product_category_id,audit_status,drawing_file_name,drawing_file_data,image_file_names,image_file_data)
      SELECT ${literal(ids.legacy)},${literal(codes.legacy)},${literal(`${run}旧附件材料`)},u.code,u.id,c.name,c.id,'DRAFT','旧图纸.pdf','legacy-invalid-pdf','旧图片.png',NULL FROM public.md_unit u CROSS JOIN public.md_product_category c WHERE u.code='PCS' AND c.code='YCL';
    INSERT INTO public.purchase_order(id,bill_no,supplier_id,bill_date,status,total_amount,owner_name,currency) VALUES(${literal(ids.purchase)},${literal(codes.purchase)},${literal(ids.supplier)},CURRENT_DATE,'AUDITED',34.24,${literal(run)},'CNY');
    INSERT INTO public.purchase_order_line(id,order_id,line_no,product_id,warehouse_id,qty,unit_price,amount,product_code_snapshot,product_name_snapshot,product_spec_snapshot,product_unit_snapshot) VALUES(${literal(ids.purchaseLine)},${literal(ids.purchase)},1,${literal(ids.material)},${literal(ids.warehouse)},2,17.12,34.24,${literal(codes.material)},${literal(materialName)},'附件维护历史规格','PCS');
    INSERT INTO public.prod_bom(id,code,product_id,qty,audit_status,enabled,is_current,bom_category) VALUES(${literal(ids.bom)},${literal(codes.bom)},${literal(ids.parent)},1,'AUDITED',TRUE,TRUE,'自制BOM');
    INSERT INTO public.prod_bom_line(id,bom_id,line_no,material_id,qty,product_qty,material_qty,unit_qty,issue_warehouse_id,issue_warehouse_code) VALUES(${literal(ids.bomLine)},${literal(ids.bom)},1,${literal(ids.material)},2,1,2,2,${literal(ids.warehouse)},${literal(codes.warehouse)});
    ${snapshotSql()}; COMMIT;`;
  try { seedSnapshot=jsonSql(statement);expected=seedSnapshot; } catch(e) { unknown=true;throw e; }
  validateReferences(expected);
  const planned={md_product_name:[ids.name,ids.parentName,ids.legacyName],md_warehouse:[ids.warehouse],md_supplier:[ids.supplier],md_product:[ids.material,ids.parent,ids.legacy],purchase_order:[ids.purchase],purchase_order_line:[ids.purchaseLine],prod_bom:[ids.bom],prod_bom_line:[ids.bomLine]};
  for(const [table,keys] of Object.entries(planned))assert.deepEqual(rowData(expected,table).map(r=>r.id).sort(),[...keys].sort());
  for(const key of ['material','parent','legacy'])assert.equal(rowData(expected,'md_product').find(r=>r.id===ids[key]).code,codes[key]);
  await persist('seed-confirmed');
}
function pdfBytes(label) {
  assert(/^[A-Za-z0-9 -]+$/.test(label));
  const colors=label.includes('Replacement')?[[36,126,70],[125,57,155]]:[[35,76,153],[193,91,25]];
  const streams=colors.map((color,index)=>`${color.map(c=>(c/255).toFixed(8)).join(' ')} rg ${index?228:24} 24 108 64 re f\n0 0 0 rg BT /F1 14 Tf 24 136 Td (${label} - Page ${index+1}) Tj ET\n`);
  const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [4 0 R 6 0 R] /Count 2 >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  streams.forEach((stream,index)=>objects.push(
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 360 180] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5+index*2} 0 R >>`,
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}endstream`));
  let value='%PDF-1.4\n';const offsets=[0];
  objects.forEach((object,index)=>{offsets.push(Buffer.byteLength(value));value+=`${index+1} 0 obj\n${object}\nendobj\n`;});
  const count=objects.length+1,xref=Buffer.byteLength(value);value+=`xref\n0 ${count}\n0000000000 65535 f \n${offsets.slice(1).map(n=>`${String(n).padStart(10,'0')} 00000 n \n`).join('')}trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(value);
}
function attachment(name,type,buffer) { return {name,type,size:buffer.length,data:`data:${type};base64,${buffer.toString('base64')}`}; }
function fileBuffer(file) { return Buffer.from(file.data.slice(file.data.indexOf(',')+1),'base64'); }
function upload(file) { return {name:file.name,mimeType:file.type,buffer:fileBuffer(file)}; }
function groupChanges(group,files) { return {[groupFields[group][0]]:files.map(f=>f.name).join('; '),[groupFields[group][1]]:files.length?JSON.stringify(files):''}; }
function dbGroupChanges(group,files) {
  const pair=group==='drawing'?attachmentColumns.slice(0,2):attachmentColumns.slice(2);
  return {[pair[0]]:files.length?files.map(f=>f.name).join('; '):null,[pair[1]]:files.length?JSON.stringify(files):null};
}
async function makeSamples() {
  const data=await page.evaluate(()=>{
    const canvas=document.createElement('canvas');canvas.width=360;canvas.height=180;const ctx=canvas.getContext('2d');
    ctx.fillStyle='#edf3ff';ctx.fillRect(0,0,360,180);ctx.fillStyle='#254c9b';ctx.fillRect(28,28,130,124);ctx.font='bold 22px sans-serif';ctx.fillText('A212 PNG',180,100);
    const png=canvas.toDataURL('image/png');ctx.fillStyle='#fff2e1';ctx.fillRect(0,0,360,180);ctx.fillStyle='#a84520';ctx.beginPath();ctx.arc(85,90,62,0,Math.PI*2);ctx.fill();ctx.fillText('A212 JPEG',170,100);
    return {png,jpeg:canvas.toDataURL('image/jpeg',0.9)};
  });
  samples={pdf:attachment('装配图纸一.pdf','application/pdf',pdfBytes('A212 Drawing One')),
    replacement:attachment('装配图纸替换.pdf','application/pdf',pdfBytes('A212 Drawing Replacement')),
    png:attachment('部件正面.png','image/png',Buffer.from(data.png.split(',')[1],'base64')),
    jpeg:attachment('部件侧面.jpeg','image/jpeg',Buffer.from(data.jpeg.split(',')[1],'base64'))};
  for(const [key,file] of Object.entries(samples)){
    const filePath=path.join(artifactDir,`sample-${key}${path.extname(file.name)}`);await writeFile(filePath,fileBuffer(file),{flag:'wx',mode:0o600});
    result.samples.push({key,name:file.name,type:file.type,size:file.size,sha256:hash(fileBuffer(file)),path:path.relative(root,filePath),token});
  }
}
async function otherStock() {
  const schemas=jsonSql(`SELECT COALESCE(jsonb_agg(DISTINCT schema_name ORDER BY schema_name),'[]') FROM public.sys_account_set WHERE enabled`);
  assert(schemas.length>0,'enabled account schemas are required');for(const schema of schemas)identifier(schema);
  const entries=schemas.flatMap(schema=>['inv_stock_balance','inv_safety_stock_setting'].map(table=>
    `(${literal(`${schema}.${table}`)},(SELECT encode(digest(COALESCE(jsonb_agg(to_jsonb(r) ORDER BY to_jsonb(r)::text),'[]'::jsonb)::text,'sha256'),'hex') FROM ${identifier(schema)}.${identifier(table)} r ${schema==='public'?'WHERE product_id NOT IN (SELECT id FROM a212_ids) AND warehouse_id NOT IN (SELECT id FROM a212_ids)':''}))`));
  return jsonSql(`WITH ${ownedCte()} SELECT jsonb_object_agg(entry.scope,entry.digest) FROM (VALUES ${entries.join(',')}) AS entry(scope,digest)`);
}
async function assertOtherStockUnchanged(stage) {
  const current=await otherStock();assert(same(current,originalOtherStock),'non-run inventory or safety settings changed');
  result.untouchedStockChecks.push({stage,equal:true,sha256:hash(canonical(current))});
}
async function initialize() {
  result.startedAt=new Date().toISOString();await mkdir(artifactDir,{recursive:true,mode:0o700});await persist('planned');
  const m=jsonSql(`SELECT jsonb_build_object('data',m,'digest',encode(digest(m::text,'sha256'),'hex')) FROM (${metadataSql()})q(m)`);
  metadata={...m.data,digest:m.digest};await validateMetadata(metadata);
  originalOtherStock=await otherStock();result.untouchedStockScopes=Object.keys(originalOtherStock).sort();result.untouchedStockBeforeSha256=hash(canonical(originalOtherStock));result.untouchedStockChecks=[];await persist('original-stock-before');
  admin=createIsolatedAdminSessionFixture(apiBase,{label:'a212_admin',autoManageRequestFence:true,allowForcedRedisRelease:true});actors.push(admin);await persist('admin-created');
  limited=createIsolatedRoleSessionFixture(apiBase,{label:'a212_reader',roleCode:'WAREHOUSE',expectedRole:'仓库员',autoManageRequestFence:true,allowForcedRedisRelease:true});actors.push(limited);await persist('reader-created');
  denied=createIsolatedRoleSessionFixture(apiBase,{label:'a212_denied',roleCode:'FINANCE',expectedRole:'财务员',autoManageRequestFence:true,allowForcedRedisRelease:true});actors.push(denied);await persist('denied-created');
  for(const actor of actors){const fence=await actor.openRequestFence();assert(fence.state==='OPEN'&&fence.activeCount===0);}
  browser=await chromium.launch({headless:true});context=await browser.newContext({viewport:{width:1920,height:1080},acceptDownloads:true});trackBrowser(context);
  cookies.set(admin,await admin.installInBrowser(context));page=await context.newPage();page.setDefaultTimeout(20000);page.setDefaultNavigationTimeout(20000);
  lowContext=await browser.newContext({viewport:{width:1920,height:1080},acceptDownloads:true});trackBrowser(lowContext);
  cookies.set(limited,await limited.installInBrowser(lowContext));lowPage=await lowContext.newPage();lowPage.setDefaultTimeout(20000);lowPage.setDefaultNavigationTimeout(20000);
  deniedContext=await browser.newContext({viewport:{width:1920,height:1080}});trackBrowser(deniedContext);
  cookies.set(denied,await denied.installInBrowser(deniedContext));deniedPage=await deniedContext.newPage();deniedPage.setDefaultTimeout(20000);deniedPage.setDefaultNavigationTimeout(20000);
  result.rolePermissions=[];
  for(const [actor,role,manage,view] of [[admin,'ADMIN',true,true],[limited,'WAREHOUSE',false,true],[denied,'FINANCE',false,false]]){
    const session=await api('/api/system/session',{actor});assert.equal(session.authenticated,true);assert.equal(session.user.roleCode,role);assert.equal(session.tenant.code,'BLD-TEST');assert.equal(session.tenant.schemaName,'public');
    const permissions=session.user.permissionCodes;assert(Array.isArray(permissions));assert.equal(permissions.includes('master.data.manage'),manage);assert.equal(permissions.includes('inventory.stock.view'),view);
    result.rolePermissions.push({role,masterDataManage:manage,inventoryStockView:view});
  }
  check(true,'写入业务夹具前真实session确认ADMIN维护、WAREHOUSE只读附件、FINANCE无附件权限');
  await makeSamples();await seed();
}
async function bounded(label,fn,timeout=20000) {
  const deadline=Date.now()+timeout;
  const remaining=()=>{const ms=deadline-Date.now();if(ms<=0){const e=new Error(`A212 ${label} deadline exceeded`);e.name='TimeoutError';throw e;}return ms;};
  const step=async(operation)=>{let timer;try{return await Promise.race([Promise.resolve().then(()=>operation(remaining())),new Promise((_,reject)=>{timer=setTimeout(()=>{const e=new Error(`A212 ${label} deadline exceeded`);e.name='TimeoutError';reject(e);},remaining());})]);}finally{clearTimeout(timer);}};
  return fn(step,remaining);
}
async function openProduct(code,target=page,fresh=true) {
  await bounded('open attachment record',async(step,remaining)=>{
    // A fresh SPA state ensures this is a real leave/reopen, not an old tab cache.
    if(fresh)await step(ms=>target.goto(frontend,{waitUntil:'domcontentloaded',timeout:ms}));
    await step(ms=>target.getByTestId('module-基础资料').hover({timeout:ms}));await step(ms=>target.getByTestId('entry-product-master-list').click({timeout:ms}));
    const panel=target.getByTestId('list-page-product-master-list');await step(ms=>panel.getByTestId('list-keyword').fill(code,{timeout:ms}));await step(ms=>panel.getByTestId('list-keyword').press('Enter',{timeout:ms}));
    const loaded=target.waitForResponse(r=>r.request().method()==='GET'&&new URL(r.url()).pathname===`/api/master-data/product/${code}/attachments`,{timeout:remaining()});loaded.catch(()=>{});
    await step(ms=>panel.getByTestId(`open-master-${code}`).click({timeout:ms}));const response=await step(()=>loaded);
    assert.equal(response.status(),200);assert.equal(await step(()=>response.finished()),null);const data=await step(()=>response.json());
    assert.equal(data.code,code);assert(Number.isSafeInteger(data.version));
    await step(ms=>target.getByTestId('product-attachment-loading').waitFor({state:'hidden',timeout:ms}));
    assert.equal(await target.getByTestId('product-attachment-error').count(),0);
    await step(ms=>settleBrowser(ms));
  });
}
async function attachments(code=codes.material,actor=admin) {
  const item=await row(code);return api(`/api/master-data/product/${code}/attachments?version=${item.version}`,{actor});
}
function assertFiles(data,drawing,images) {
  assert.equal(data.code,codes.material);assert.deepEqual(data.unavailable,[]);
  for(const [key,wanted] of [['drawingFiles',drawing],['imageFiles',images]]){
    assert.equal(data[key].length,wanted.length);
    data[key].forEach((file,index)=>{assert.deepEqual(file,wanted[index]);assert.equal(hash(fileBuffer(file)),hash(fileBuffer(wanted[index])));});
  }
}
async function editRecord(target=page) {
  if(await target.getByTestId('master-record-edit').isVisible())await target.getByTestId('master-record-edit').click();
  assert.equal(await target.getByTestId('master-record-imageFileNames').isDisabled(),false);
}
async function waitFiles(group,files,target=page) {
  const container=target.getByTestId(`product-attachments-${group}`);
  await target.waitForFunction(({id,names})=>{const section=document.querySelector(`[data-testid="${id}"]`);return section&&JSON.stringify([...section.querySelectorAll('.product-attachment-name')].map(n=>n.getAttribute('title')))===JSON.stringify(names);},{id:`product-attachments-${group}`,names:files.map(f=>f.name)},{timeout:20000});
  assert.equal(await container.locator('[data-testid*="-download-"]').count(),files.length);
}
async function saveGroups(groups,code=codes.material,id=ids.material) {
  const expectedChanges=Object.assign({},...Object.entries(groups).map(([group,files])=>groupChanges(group,files)));
  const saved=await clickMutation('master-record-save',`/api/master-data/product/${code}`);
  // Empty form values may be normalized to JSON null by the sparse PATCH serializer.
  const normalized=v=>Object.fromEntries(Object.entries(v).map(([k,value])=>[k,value===''?null:value]));
  assert.deepEqual(normalized(saved.payload.changes),normalized(expectedChanges));
  await confirmMutation('md_product',id,Object.assign({},...Object.entries(groups).map(([group,files])=>dbGroupChanges(group,files))));
  assert.equal(saved.body.version,rowData(expected,'md_product').find(r=>r.id===id).version);
  return saved;
}
async function downloadAttachment(group,index,file,label,target=page) {
  await bounded('attachment download',async(step,remaining)=>{
    const pendingDownload=target.waitForEvent('download',{timeout:remaining()});pendingDownload.catch(()=>{});
    await step(ms=>target.getByTestId(`attachment-${group}-download-${index}`).click({timeout:ms}));
    const download=await step(()=>pendingDownload);assert.equal(download.suggestedFilename(),file.name);
    const dest=path.join(artifactDir,`${label}${path.extname(file.name)}`);await step(()=>download.saveAs(dest));assert.equal(await step(()=>download.failure()),null);
    const bytes=await step(()=>readFile(dest));assert.equal(bytes.length,file.size);assert.equal(hash(bytes),hash(fileBuffer(file)));
    result.downloads.push({name:file.name,path:path.relative(root,dest),sha256:hash(bytes),bytes:bytes.length,token,actor:target===page?'ADMIN':'WAREHOUSE',capturedAt:new Date().toISOString()});
  });
}
async function renderedPdfEvidence(target,number,file,step) {
  await step(ms=>target.waitForFunction(pageNumber=>{
    const preview=document.querySelector('[data-testid="product-pdf-preview"]'),canvas=preview?.querySelector('[data-testid="product-pdf-canvas"]');
    return preview?.getAttribute('data-state')==='ready'&&canvas?.getAttribute('data-page')===String(pageNumber)&&canvas.width>1&&canvas.height>1;
  },number,{timeout:ms}));
  const canvas=target.getByTestId('product-pdf-canvas');await step(ms=>canvas.waitFor({state:'visible',timeout:ms}));
  assert.equal(await step(()=>target.getByTestId('product-pdf-page').innerText()),`第 ${number} / 2 页`);
  assert.equal(await step(()=>target.getByTestId('product-pdf-error').count()),0);
  assert.equal(await step(()=>target.getByTestId('product-pdf-ready').isVisible()),true);
  const evidence=await step(()=>canvas.evaluate(async(element,pageNumber)=>{
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    const width=element.width,height=element.height,rect=element.getBoundingClientRect();
    const pixels=element.getContext('2d').getImageData(0,0,width,height).data;
    let nonWhite=0;for(let i=0;i<pixels.length;i+=4)if(pixels[i+3]>0&&(pixels[i]<245||pixels[i+1]<245||pixels[i+2]<245))nonWhite++;
    const x=Math.floor(width*(pageNumber===1?78:282)/360),y=Math.floor(height*(1-56/180)),offset=(y*width+x)*4;
    const digest=await crypto.subtle.digest('SHA-256',pixels);
    return {width,height,visibleWidth:rect.width,visibleHeight:rect.height,nonWhite,centerPixel:Array.from(pixels.slice(offset,offset+4)),pixelSha256:Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('')};
  },number));
  assert(evidence.width<=4096&&evidence.height<=4096&&evidence.width*evidence.height<=8000000);
  assert(evidence.visibleWidth>0&&evidence.visibleHeight>0&&evidence.nonWhite>evidence.width*evidence.height*0.01,'PDF must contain visible non-white rendered pixels');
  const replacement=file.name===samples.replacement.name;
  const color=(replacement?[[36,126,70],[125,57,155]]:[[35,76,153],[193,91,25]])[number-1];
  assert.equal(evidence.centerPixel[3],255);color.forEach((channel,i)=>assert(Math.abs(evidence.centerPixel[i]-channel)<=3,'actual PDF rectangle pixels must match this file and page'));
  return {name:file.name,page:number,...evidence};
}
async function previewAttachment(group,index,file,label,target=page,{pages=false,reopen=false}={}) {
  let stage='open',lastEvidence=null;
  try {
    return await bounded('attachment preview',async(step)=>{
      const dialog=target.getByTestId('product-attachment-preview');
      const open=async()=>{
        await step(ms=>target.getByTestId(`attachment-${group}-preview-${index}`).click({timeout:ms}));await step(ms=>dialog.waitFor({state:'visible',timeout:ms}));
        assert((await step(()=>dialog.innerText())).includes(file.name));
      };
      const close=async()=>{
        await step(ms=>target.getByTestId('product-attachment-preview-close').click({timeout:ms}));await step(ms=>dialog.waitFor({state:'hidden',timeout:ms}));
        assert.equal(await step(()=>target.getByTestId('product-pdf-canvas').count()),0,'closing a preview must remove its canvas');
      };
      await open();let first;
      if(file.type==='application/pdf'){
        stage='pdf-page-1-render';first=await renderedPdfEvidence(target,1,file,step);lastEvidence=first;
        assert.equal(await step(()=>target.getByTestId('product-pdf-previous').isDisabled()),true);
        assert.equal(await step(()=>target.getByTestId('product-pdf-next').isDisabled()),false);
        await step(()=>capture(label,target));
        result.pdfPreviewProof??=[];result.pdfPreviewProof.push({stage:label,...first});
        if(pages){
          stage='pdf-next';await step(ms=>target.getByTestId('product-pdf-next').click({timeout:ms}));const second=await renderedPdfEvidence(target,2,file,step);lastEvidence=second;
          assert.notEqual(second.pixelSha256,first.pixelSha256,'two rendered PDF pages must differ');
          assert.equal(await step(()=>target.getByTestId('product-pdf-next').isDisabled()),true);assert.equal(await step(()=>target.getByTestId('product-pdf-previous').isDisabled()),false);
          await step(()=>capture(`${label}-page-2`,target));result.pdfPreviewProof.push({stage:`${label}-page-2`,...second});
          stage='pdf-previous';await step(ms=>target.getByTestId('product-pdf-previous').click({timeout:ms}));const previous=await renderedPdfEvidence(target,1,file,step);lastEvidence=previous;
          assert.equal(previous.pixelSha256,first.pixelSha256,'previous page must restore the original pixels');result.pdfPreviewProof.push({stage:`${label}-previous`,...previous});
          if(reopen){stage='pdf-close-from-page-2';await step(ms=>target.getByTestId('product-pdf-next').click({timeout:ms}));lastEvidence=await renderedPdfEvidence(target,2,file,step);assert.equal(lastEvidence.pixelSha256,second.pixelSha256);}
        }
      }else{
        stage='image-visible';const view=dialog.locator('img');
        await step(ms=>view.waitFor({state:'visible',timeout:ms}));
        stage='image-decoded';await step(ms=>target.waitForFunction(()=>{
          const image=document.querySelector('[data-testid="product-attachment-preview"] img');return image?.complete&&image.naturalWidth===360&&image.naturalHeight===180;
        },null,{timeout:ms}));
        lastEvidence=await step(()=>view.evaluate(async image=>{
          await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));const rect=image.getBoundingClientRect();
          return {complete:image.complete,naturalWidth:image.naturalWidth,naturalHeight:image.naturalHeight,width:rect.width,height:rect.height};
        }));
        assert(lastEvidence.complete&&lastEvidence.naturalWidth===360&&lastEvidence.naturalHeight===180&&lastEvidence.width>0&&lastEvidence.height>0);
        await step(()=>capture(label,target));
      }
      stage='preview-original-bytes';const source=file.type==='application/pdf'?dialog.locator('a[download]'):dialog.locator('img');
      const src=await step(()=>source.getAttribute(file.type==='application/pdf'?'href':'src'));assert(src?.startsWith('blob:'));
      const bytes=await step(()=>target.evaluate(async url=>Array.from(new Uint8Array(await (await fetch(url)).arrayBuffer())),src));
      assert.equal(hash(Buffer.from(bytes)),hash(fileBuffer(file)));
      stage='close';await close();
      if(reopen){
        assert.equal(file.type,'application/pdf');stage='reopen-page-1';await open();const reopened=await renderedPdfEvidence(target,1,file,step);lastEvidence=reopened;
        assert.equal(reopened.pixelSha256,first.pixelSha256,'reopen must start at page one with the original pixels');await step(()=>capture(`${label}-reopened`,target));
        result.pdfPreviewProof.push({stage:`${label}-reopened`,...reopened});stage='reopen-close';await close();
      }
      return first;
    });
  }catch(error){
    recordPrivateFailure({phase:currentPhase,stage:`preview:${stage}`,fileName:file.name,lastEvidence,message:String(error?.message),stack:String(error?.stack)});
    try{await persist('preview-failure');}catch(persistError){recordPrivateFailure({phase:currentPhase,stage:'preview-failure-persist',message:String(persistError?.message),stack:String(persistError?.stack)});}
    throw error;
  }
}
async function copyProduct() {
  currentPhase='copy-without-attachments';
  await bounded('copy source selection',async(step,remaining)=>{
    await step(ms=>page.getByTestId('master-record-cancel').click({timeout:ms}));
    await step(ms=>page.getByTestId('module-基础资料').hover({timeout:ms}));await step(ms=>page.getByTestId('entry-product-master-list').click({timeout:ms}));
    const panel=page.getByTestId('list-page-product-master-list');await step(ms=>panel.waitFor({state:'visible',timeout:ms}));
    const loaded=page.waitForResponse(response=>response.request().method()==='GET'
      &&new URL(response.url()).pathname==='/api/lists/product-master-list'
      &&new URL(response.url()).searchParams.get('keyword')===codes.material,{timeout:remaining()});loaded.catch(()=>{});
    await step(ms=>panel.getByTestId('list-keyword').fill(codes.material,{timeout:ms}));await step(ms=>panel.getByTestId('list-keyword').press('Enter',{timeout:ms}));
    const response=await step(()=>loaded);assert.equal(response.status(),200);assert.equal(await step(()=>response.finished()),null);
    const data=await step(()=>response.json()),matches=data.rows.filter(row=>row.code===codes.material);assert.equal(matches.length,1);assert.equal(matches[0].id,ids.material);
    assert.equal(matches[0].version,rowData(expected,'md_product').find(row=>row.id===ids.material).version);
    const sourceLink=panel.getByTestId(`open-master-${codes.material}`);await step(ms=>sourceLink.waitFor({state:'visible',timeout:ms}));
    const sourceRow=panel.locator('tr').filter({has:page.getByTestId(`open-master-${codes.material}`)});await step(ms=>sourceRow.waitFor({state:'visible',timeout:ms}));assert.equal(await step(()=>sourceRow.count()),1);
    await step(ms=>sourceRow.locator('[data-testid^="list-select-toggle-"]').click({timeout:ms}));await step(ms=>panel.getByTestId('master-copy').click({timeout:ms}));
    await step(ms=>page.getByTestId('copy-product-attachments-hint').waitFor({state:'visible',timeout:ms}));
  });
  for(const group of ['drawing','image'])await waitFiles(group,[]);
  await page.getByTestId('master-record-code').fill(codes.copy);await capture('copy-clears-attachments');
  result.createIntent={code:codes.copy,sourceCode:codes.material};await persist('copy-create-intent');
  const saved=await clickMutation('master-record-save','/api/master-data/product',{method:'POST',status:201});
  assert.equal(saved.payload.code,codes.copy);
  for(const field of Object.values(groupFields).flat())assert(Object.hasOwn(saved.payload,field)&&[null,''].includes(saved.payload[field]),'copy must explicitly clear each attachment field');
  assert(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(saved.body.id));
  createdId=saved.body.id;createdIds.push(createdId);await persist('copy-create-receipt');
  const next=snapshot();validateReferences(next);
  for(const [table,value] of Object.entries(expected))if(table!=='md_product')assert.equal(next[table].digest,value.digest);
  for(const raw of expected.md_product.rows)assert(next.md_product.rows.includes(raw),'copy must not alter earlier product rows');
  const oldIds=new Set(rowData(expected,'md_product').map(r=>r.id)),added=rowData(next,'md_product').filter(r=>!oldIds.has(r.id));
  assert.equal(added.length,1);const product=added[0];assert.equal(product.id,createdId);assert.equal(product.code,codes.copy);assert.equal(product.name,materialName);assert.equal(product.version,0);assert.equal(product.audit_status,'DRAFT');
  for(const field of attachmentColumns)assert([null,''].includes(product[field]));
  expected=next;await persist('copy-create-confirmed');await openProduct(codes.copy);
  const copied=await attachments(codes.copy);assert.deepEqual(copied.drawingFiles,[]);assert.deepEqual(copied.imageFiles,[]);assert.deepEqual(copied.unavailable,[]);
  check(true,'真实列表复制展示不复制附件提示，POST与新行四字段全部为空，重开无同名空壳且源物料全行保持');
}
async function readerFaultCases() {
  currentPhase='native-reader-order-and-error';
  const originalPage=page,racePage=await context.newPage();racePage.setDefaultTimeout(20000);racePage.setDefaultNavigationTimeout(20000);
  await racePage.addInitScript(()=>{
    const Native=window.FileReader;
    window.__a212ReaderProof=[];
    window.FileReader=class extends Native {
      readAsDataURL(file) {
        const settings={'竞态第一.png':{delay:750},'竞态第二.jpeg':{delay:0},'读取失败.png':{delay:500,error:true},'跨页迟到.png':{delay:1000}}[file.name];
        if(!settings){super.readAsDataURL(file);return;}
        const row={name:file.name,scheduled:true,started:false,terminal:false,injectedError:false,activeCodeAtTerminal:null,terminalOrder:null};window.__a212ReaderProof.push(row);
        this.addEventListener('loadend',()=>{row.terminalOrder=window.__a212ReaderProof.filter(r=>r.terminal).length;row.terminal=true;row.activeCodeAtTerminal=document.querySelector('[data-testid="master-record-code"]')?.value??null;});
        setTimeout(()=>{
          row.started=true;
          if(settings.error){row.injectedError=true;row.terminal=true;this.dispatchEvent(new ProgressEvent('error'));return;}
          super.readAsDataURL(file);
        },settings.delay);
      }
    };
  });
  page=racePage;
  try {
    await openProduct(codes.material);await editRecord();
    const slow={...samples.png,name:'竞态第一.png'},fast={...samples.jpeg,name:'竞态第二.jpeg'};
    await page.getByTestId('master-record-imageFileNames').setInputFiles(upload(slow));
    assert(await page.getByTestId('master-record-save').isDisabled());assert(await page.getByTestId('master-record-bottom-save').isDisabled());
    await page.getByTestId('master-record-imageFileNames').setInputFiles(upload(fast));await waitFiles('image',[fast]);
    await page.waitForFunction(()=>window.__a212ReaderProof.length===2&&window.__a212ReaderProof.every(r=>r.terminal),null,{timeout:5000});
    const ordered=await page.evaluate(()=>window.__a212ReaderProof);assert(ordered.find(r=>r.name===fast.name).terminalOrder<ordered.find(r=>r.name===slow.name).terminalOrder,'native completion really occurred in reverse selection order');
    await waitFiles('image',[fast]);await saveGroups({image:[fast]});assertFiles(await attachments(),[samples.replacement],[fast]);
    check(true,'指定第一份延迟750ms但仍由原生FileReader读取，第二份先完成；迟回后保存与GET仍精确最后一份，读取期间两处保存禁用');
    await editRecord();const failed={...samples.png,name:'读取失败.png'};
    await page.getByTestId('master-record-imageFileNames').setInputFiles(upload(failed));assert(await page.getByTestId('master-record-save').isDisabled());
    await page.waitForFunction(()=>window.__a212ReaderProof.some(r=>r.name==='读取失败.png'&&r.injectedError&&r.terminal),null,{timeout:5000});
    await page.getByTestId('master-record-error').waitFor();assert((await page.getByTestId('master-record-error').innerText()).includes('读取失败'));
    await waitFiles('image',[fast]);assertFiles(await attachments(),[samples.replacement],[fast]);assertSnapshotSame(snapshot(),expected);
    const visibleFailure=await bounded('reader failure screenshot visibility',step=>step(()=>page.evaluate(async names=>{
      const error=document.querySelector('[data-testid="master-record-error"]');
      error.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      const rows=['drawing','image'].map((group,index)=>Array.from(document.querySelectorAll(`[data-testid="product-attachments-${group}"] .product-attachment-name`)).find(node=>node.getAttribute('title')===names[index]));
      const footer=document.querySelector('.master-record-foot').getBoundingClientRect();
      return [error,...rows].map(node=>{
        if(!node)return {present:false};
        const rect=node.getBoundingClientRect(),x=rect.left+rect.width/2;
        const clear=[rect.top+1,rect.top+rect.height/2,rect.bottom-1].every(y=>{const top=document.elementFromPoint(x,y);return top===node||node.contains(top);});
        return {present:true,inViewport:rect.width>0&&rect.height>0&&rect.left>=0&&rect.right<=innerWidth&&rect.top>=0&&rect.bottom<=innerHeight,
          aboveFooter:rect.bottom<=footer.top,unobscured:clear};
      });
    },[samples.replacement.name,fast.name])));
    assert(visibleFailure.every(item=>item.present&&item.inViewport&&item.aboveFooter&&item.unobscured),'reader error and original PDF/JPEG names must be fully visible above the sticky footer');
    await capture('native-reader-error-preserves-files');
    const proof=await page.evaluate(()=>window.__a212ReaderProof);assert(proof.every(r=>r.started&&r.terminal));result.readerFaultProof=proof;
    check(true,'指定文件error事件实际命中读取失败分支，原名称、原内容和数据库完整快照均保留');
    // Pre-open both real tabs so record switching itself needs no search or
    // network round trip before the delayed native reader completes.
    await openProduct(codes.legacy);await openProduct(codes.material,page,false);await editRecord();
    await page.getByTestId('master-record-imageFileNames').setInputFiles(upload({...samples.png,name:'跨页迟到.png'}));
    assert(await page.getByTestId('master-record-save').isDisabled());await page.getByTestId(`tab-product-master-list:record:${codes.legacy}`).click();
    await page.waitForFunction(code=>document.querySelector('[data-testid="master-record-code"]')?.value===code,codes.legacy,{timeout:5000});
    await page.waitForFunction(()=>window.__a212ReaderProof.some(r=>r.name==='跨页迟到.png'&&r.terminal),null,{timeout:5000});
    const late=await page.evaluate(()=>window.__a212ReaderProof.find(r=>r.name==='跨页迟到.png'));assert.equal(late.activeCodeAtTerminal,codes.legacy);
    assertSnapshotSame(snapshot(),expected);result.readerFaultProof.push(late);
    await page.getByTestId('attachment-image-remove-invalid-0').waitFor();assert.equal(await page.getByTestId('attachment-image-download-0').count(),0);assertSnapshotSame(snapshot(),expected);
    await capture('late-reader-does-not-cross-record');
    check(true,'读取期间切换已打开的另一物料页，1秒后原生回调确实晚于切页且未跨记录覆盖，旧附件物料仍无伪内容');
  } finally {
    page=originalPage;
    try {await racePage.close();}catch(error){unknown=true;throw error;}
  }
  await openProduct(codes.material);
}
async function runBusiness() {
  currentPhase='initial-upload';
  const purchaseBefore=await api(`/api/purchase-orders/${codes.purchase}`),bomBefore=await api(`/api/production/boms/${codes.bom}`);
  assert.equal(purchaseBefore.document.status,'AUDITED');assert.equal(purchaseBefore.lines.length,1);assert.equal(bomBefore.lines.length,1);
  await openProduct(codes.material);await editRecord();
  await page.getByTestId('master-record-drawingFileName').setInputFiles(upload(samples.pdf));await waitFiles('drawing',[samples.pdf]);
  await page.getByTestId('master-record-imageFileNames').setInputFiles([upload(samples.png),upload(samples.jpeg)]);await waitFiles('image',[samples.png,samples.jpeg]);
  await saveGroups({drawing:[samples.pdf],image:[samples.png,samples.jpeg]});await openProduct(codes.material);
  assertFiles(await attachments(),[samples.pdf],[samples.png,samples.jpeg]);
  await waitFiles('drawing',[samples.pdf]);await waitFiles('image',[samples.png,samples.jpeg]);await capture('saved-reopened-pdf-png-jpeg');
  check(true,'已审核且有采购/BOM引用的物料真实上传中文PDF、PNG、JPEG，原子保存后离开重开仍为完整原字节与名称');
  const originalPdf=await previewAttachment('drawing',0,samples.pdf,'pdf-canvas-page-1',page,{pages:true,reopen:true});await downloadAttachment('drawing',0,samples.pdf,'download-original-drawing');
  await previewAttachment('image',0,samples.png,'png-decoded-preview');await downloadAttachment('image',0,samples.png,'download-original-png');
  await previewAttachment('image',1,samples.jpeg,'jpeg-decoded-preview');await downloadAttachment('image',1,samples.jpeg,'download-original-jpeg');
  check(true,'真实两页PDF画布ready且非白像素/页内颜色准确，下一页不同、上一页复原、从第二页关闭重开回第一页；两张图片完整解码，原Blob及三份下载字节SHA一致');
  const mainListRow=await row(codes.material);for(const key of ['drawingFileData','imageFileData'])assert(!Object.hasOwn(mainListRow,key));
  check(mainListRow.drawingFileName===samples.pdf.name&&mainListRow.imageFileNames===[samples.png.name,samples.jpeg.name].join('; '),'列表只返回附件名称，不暴露完整内容列');

  currentPhase='read-only-and-denied';await openProduct(codes.material,lowPage);
  for(const id of ['master-record-code','master-record-name','master-record-purchasePrice','master-record-drawingFileName','master-record-imageFileNames','attachment-drawing-remove-0','attachment-image-remove-0','master-record-save'])assert(await lowPage.getByTestId(id).isDisabled());
  assertFiles(await attachments(codes.material,limited),[samples.pdf],[samples.png,samples.jpeg]);
  await previewAttachment('image',0,samples.png,'readonly-image-preview',lowPage);await downloadAttachment('drawing',0,samples.pdf,'download-readonly-drawing',lowPage);await capture('readonly-attachments',lowPage);
  const current=await row(codes.material),endpoint=`/api/master-data/product/${codes.material}`;
  await api(endpoint,{method:'PATCH',actor:limited,body:{version:current.version,changes:groupChanges('drawing',[])},expectedStatus:403});
  await deniedPage.goto(frontend,{waitUntil:'domcontentloaded'});await deniedPage.getByTestId('module-应收应付').waitFor();
  if(await deniedPage.getByTestId('module-基础资料').isVisible())await deniedPage.getByTestId('module-基础资料').hover();
  assert.equal(await deniedPage.getByTestId('entry-product-master-list').isVisible(),false);
  await api(`${endpoint}/attachments?version=${current.version}`,{actor:denied,expectedStatus:403});assertSnapshotSame(snapshot(),expected);
  check(true,'WAREHOUSE真实只读页面可预览下载但上传/移除/保存禁用且PATCH403；FINANCE物料目录不可见且附件GET403，所有业务行保持');

  currentPhase='replace-remove';await editRecord();
  const replacementImages=[{...samples.png,name:'替换正面.png'},{...samples.jpeg,name:'替换侧面.jpeg'}];
  await page.getByTestId('master-record-drawingFileName').setInputFiles(upload(samples.replacement));await waitFiles('drawing',[samples.replacement]);
  await page.getByTestId('master-record-imageFileNames').setInputFiles(replacementImages.map(upload));await waitFiles('image',replacementImages);
  await saveGroups({drawing:[samples.replacement],image:replacementImages});await openProduct(codes.material);assertFiles(await attachments(),[samples.replacement],replacementImages);
  const replacementPdf=await previewAttachment('drawing',0,samples.replacement,'pdf-replacement-page-1',page,{reopen:true});
  assert.notEqual(replacementPdf.pixelSha256,originalPdf.pixelSha256,'replacement PDF must not reuse the previous document canvas');
  check(true,'新PDF替换后真实第一页颜色与像素摘要属于新文件，关闭移除canvas且重开仍为新文件，无旧图纸残留');
  await editRecord();await page.getByTestId('attachment-image-remove-0').click();await waitFiles('image',[replacementImages[1]]);
  await saveGroups({image:[replacementImages[1]]});await openProduct(codes.material);assertFiles(await attachments(),[samples.replacement],[replacementImages[1]]);await capture('replace-and-remove-one-image');
  await downloadAttachment('drawing',0,samples.replacement,'download-replacement-drawing');await downloadAttachment('image',0,replacementImages[1],'download-remaining-image');
  check(true,'真实替换图纸和图片组后逐图移除，重开仅保留指定另一图片，未改图纸组且剩余下载字节准确');
  await copyProduct();await openProduct(codes.material);await editRecord();await page.getByTestId('attachment-image-remove-0').click();await waitFiles('image',[]);
  await saveGroups({image:[]});await openProduct(codes.material);assertFiles(await attachments(),[samples.replacement],[]);
  check(true,'移除最后一张图片同时清空名称与内容，重开无残留链接，PDF完整保留');
  await readerFaultCases();

  currentPhase='invalid-and-conflict';const version=(await row(codes.material)).version;
  const wrongType={...samples.png,name:'伪造.png',data:'data:image/png;base64,'+Buffer.from('not-a-png').toString('base64'),size:9};
  const oversize={...samples.png,size:10*1024*1024+1};
  const six=Array.from({length:6},(_,i)=>({...samples.png,name:`超数量${i}.png`}));
  for(const [label,changes] of [
    ['伪造PNG签名',groupChanges('image',[wrongType])],
    ['声明单文件超过10MiB',groupChanges('image',[oversize])],
    ['图片超过五张',groupChanges('image',six)],
    ['危险路径文件名',groupChanges('image',[{...samples.png,name:'../越界.png'}])],
    ['仅名称无内容配对',{drawingFileName:'空壳.pdf'}]
  ]){await api(endpoint,{method:'PATCH',body:{version,changes},expectedStatus:400});assertSnapshotSame(snapshot(),expected);check(true,`${label}真实HTTP400且四字段/version/历史完整不变`);}
  await api(`${endpoint}/attachments?version=${version-1}`,{expectedStatus:409});
  await api(endpoint,{method:'PATCH',body:{version:version-1,changes:groupChanges('drawing',[])},expectedStatus:409});assertSnapshotSame(snapshot(),expected);
  check(true,'陈旧版本附件GET及写PATCH均409，当前附件与历史均不回退');

  currentPhase='legacy-bad-attachments';await openProduct(codes.legacy);
  const beforeLegacy=await attachments(codes.legacy);assert.deepEqual(beforeLegacy.drawingFiles,[]);assert.deepEqual(beforeLegacy.imageFiles,[]);assert.equal(beforeLegacy.unavailable.length,2);
  for(const group of ['drawing','image']){assert.equal(await page.getByTestId(`attachment-${group}-download-0`).count(),0);await page.getByTestId(`attachment-${group}-remove-invalid-0`).waitFor();}
  await capture('legacy-unavailable-no-fake-download');
  const legacyVersion=(await row(codes.legacy)).version;
  await api(`/api/master-data/product/${codes.legacy}`,{method:'PATCH',body:{version:legacyVersion,changes:{remark:'A212只维护普通备注'}}});
  await confirmMutation('md_product',ids.legacy,{remark:'A212只维护普通备注'});
  const legacyRow=rowData(expected,'md_product').find(r=>r.id===ids.legacy),originalLegacy=rowData(seedSnapshot,'md_product').find(r=>r.id===ids.legacy);
  for(const field of attachmentColumns)assert.equal(legacyRow[field],originalLegacy[field]);
  check(true,'旧坏/缺失附件仅报不可用而无伪下载；非附件remark PATCH成功且原四字段逐字节保留');
  await openProduct(codes.legacy);await editRecord();await page.getByTestId('attachment-drawing-remove-invalid-0').click();await saveGroups({drawing:[]},codes.legacy,ids.legacy);
  await openProduct(codes.legacy);const legacyAfter=await attachments(codes.legacy);assert.equal(legacyAfter.unavailable.length,1);assert.equal(legacyAfter.unavailable[0].field,'imageFileNames');
  check(true,'明确移除旧不可用图纸只清其名称/内容配对，另一旧图片组原样保留');

  for(const table of ['purchase_order','purchase_order_line','prod_bom','prod_bom_line'])assert.equal(expected[table].digest,seedSnapshot[table].digest);
  assert.deepEqual(await api(`/api/purchase-orders/${codes.purchase}`),purchaseBefore);assert.deepEqual(await api(`/api/production/boms/${codes.bom}`),bomBefore);
  assertSnapshotSame(snapshot(),expected);check(true,'采购/BOM真实详情及全部历史行未被附件维护覆盖，未知关联集合持续为空');
  await assertOtherStockUnchanged('business-finished');
  result.finalProducts=rowData(expected,'md_product').map(r=>({id:r.id,code:r.code,version:r.version,auditStatus:r.audit_status}));await settleBrowser();result.ok=true;
}
async function cleanupBusiness() {
  if(!seedAttempted)return;
  assert(expected&&!unknown&&!recoveryFailed&&clientsClosed&&sessionsClosed&&fencesClosed,'A212 business deletion requires known writes and all closures');
  await assertOtherStockUnchanged('before-business-delete');
  validateReferences(expected);cleanupAttempted=true;await persist('before-business-cleanup');
  const expectedDigests=Object.fromEntries(Object.entries(expected).map(([k,v])=>[k,v.digest]));
  const order=['prod_bom_line','prod_bom','purchase_order_line','purchase_order','md_product','md_product_name','md_warehouse','md_supplier'];
  try {
    sql(`BEGIN; SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='45s'; ${locks()}
      DO $cleanup$ DECLARE current_snapshot jsonb; owned_ids uuid[]:=ARRAY[${allIds().map(literal).join(',')}]::uuid[]; BEGIN ${metadataCas()}
      current_snapshot:=(${snapshotSql()});
      IF (SELECT jsonb_object_agg(key,value->>'digest') FROM jsonb_each(current_snapshot)) IS DISTINCT FROM ${literal(JSON.stringify(expectedDigests))}::jsonb THEN RAISE EXCEPTION 'A212 full row and dependency CAS refused'; END IF;
      IF EXISTS(SELECT 1 FROM public.sys_operation_log WHERE target_id=ANY(owned_ids) AND (operated_by IS NULL OR operated_by NOT IN(${actors.map(a=>`${literal(a.userId)}::uuid`).join(',')}))) THEN RAISE EXCEPTION 'A212 unknown actor reference'; END IF;
      ${order.map(t=>`DELETE FROM public.${identifier(t)} WHERE id=ANY(owned_ids);`).join('\n')}
      END $cleanup$; COMMIT;`);
  }catch(e){unknown=true;throw e;}
  assert(Object.values(snapshot()).every(v=>v.rows.length===0),'known UUID/parent/code references remain');await assertOtherStockUnchanged('after-business-delete');result.businessRemoved=true;await persist('business-removed');
}
async function cleanup() {
  currentPhase='cleanup';const failures=[];
  const attempt=async(name,fn)=>{try{await fn();}catch(e){failures.push({stage:name,...safeError(e)});recordPrivateFailure({stage:name,message:String(e?.message),stack:String(e?.stack)});try{await persist('cleanup-failure');}catch{}}};
  await attempt('request-drain',async()=>{await settleBrowser();assert.equal(pending.size,0);});
  await attempt('browser-close',async()=>{if(browser)await browser.close();await settleBrowser();clientsClosed=true;});
  await attempt('serial-logout',async()=>{const errors=[];for(const actor of actors){try{const cookie=cookies.get(actor);if(cookie)await actor.logout(cookie);}catch(e){errors.push(e);}}assert.equal(errors.length,0);sessionsClosed=true;});
  await attempt('fence-drain',async()=>{const errors=[];for(const actor of actors){try{const fence=await actor.closeAndDrainRequestFence();assert(fence.state==='CLOSED'&&fence.activeCount===0);}catch(e){errors.push(e);}}assert.equal(errors.length,0);fencesClosed=true;});
  if(failures.length===0)await attempt('business-CAS',cleanupBusiness);
  for(const actor of [...actors].reverse())await attempt('identity',async()=>{const closed=await actor.cleanup({allowForcedRedisRelease:true});assert(closed.closed);});
  result.cleanup=failures.length===0&&(!seedAttempted||result.businessRemoved===true);result.cleanupFailures=failures;result.unknownOutcome=unknown;
  await attempt('final-recovery',()=>persist('final'));
  if(failures.length||recoveryFailed||unknown){result.cleanup=false;result.ok=false;process.exitCode=1;}
  result.recovery.failed=recoveryFailed;result.generatedAt=new Date().toISOString();
  const bytes=JSON.stringify(result,null,2)+'\n';await writeFile(path.join(artifactDir,'result.json'),bytes,{flag:'wx',mode:0o600});await writeFile(resultPath,bytes,{mode:0o600});process.stdout.write(bytes);
}
async function runScenario(){await initialize();await runBusiness();}
try {await runScenario();}
catch(error){result.ok=false;result.failure=safeError(error);recordPrivateFailure({phase:currentPhase,message:String(error?.message),stack:String(error?.stack)});process.exitCode=1;try{await persist('failure-before-cleanup');}catch{}}
finally {await cleanup();}
