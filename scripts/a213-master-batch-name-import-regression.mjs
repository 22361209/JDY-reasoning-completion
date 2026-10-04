#!/usr/bin/env node
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { chromium } from 'playwright';
import { createIsolatedAdminSessionFixture, createIsolatedRoleSessionFixture } from './helpers/regression-auth.mjs';

const root=path.resolve(import.meta.dirname,'..');
const apiBase=process.env.JDY_API_BASE||'http://127.0.0.1:8080';
const frontend=process.env.JDY_FRONTEND_URL||'http://127.0.0.1:5173/';
const container=process.env.JDY_POSTGRES_CONTAINER||'jdy-erp-postgres';
const database=process.env.JDY_POSTGRES_DATABASE||'jdy_erp';
const databaseUser=process.env.JDY_DATABASE_USER||'jdy';
const scenario=process.env.JDY_A213_SCENARIO??'all';
assert(['all','import'].includes(scenario),'JDY_A213_SCENARIO must be all or import');
const token=randomBytes(8).toString('hex'),run=`A213-${token}`;
const artifactDir=path.join(root,'verification/a213',token),privateDirectory=path.join(tmpdir(),`jdy-a213-${token}`);
const resultPath=path.join(root,'verification/a213-master-batch-name-import-regression.json');
const ids=Object.fromEntries(['name','category','unit','warehouse','badWarehouse'].map(key=>[key,randomUUID()]));
const codes=Object.fromEntries(Object.keys(ids).map(key=>[key,`${run}-${key}`]));
// The unit's database code is also its display name; product.unit is VARCHAR(40).
codes.unit=`U213-${token}`;
const materialName=`${run}批量材料`;
const products=Array.from({length:200},(_,index)=>({id:randomUUID(),code:`${run}-P${String(index+1).padStart(3,'0')}`,index}));
const invalidProduct=products[198],staleProduct=products[199];
const importedNames=[`${run}导入名称甲`,`${run}导入名称乙`],importProductCode=`${run}-imported-product`;
const businessTables=['md_product_name','md_product_category','md_unit','md_warehouse','md_product','md_import_batch'];
const actors=[],cookies=new Map(),pending=new Set(),browserRequests=new Map(),writeReceipts=[],createdIds=[],jobs=[],faults=[];
let admin,otherAdmin,reader,browser,context,page,readerContext,readerPage,metadata,expected,seedSnapshot,protectedBefore,tenantIdentity;
let seedAttempted=false,unknown=false,recoveryFailed=false,clientsClosed=false,sessionsClosed=false,fencesClosed=false,businessRemoved=false;
let recoveryIndex=0,currentPhase='initialize',privateFailure=null,knownLogs=[],cleanupLogSnapshot=null;
const result={ok:false,token,run,scenario,completedScenarios:[],assertions:[],artifacts:[],screenshots:[],downloads:[],cleanup:false,recovery:{privateDirectory},
  coverageDependencies:[
    'MasterDataImportServiceIntegrationTest#productNamePreviewAccepts5000RowsAndRejects5001WithoutBusinessWrites proves 5000/5001 without creating 5000 business rows.',
    'MasterDataImportServiceIntegrationTest#productNameConcurrentConfirmCommitsExactlyOnce and existing rollback tests prove concurrent confirmation and transaction rollback.',
    'TenantMasterDataImportIsolationTest#productNameJobsStayTenantScopedAndSameNameCanBeImportedIndependently proves two real tenant schemas; this browser run uses BLD-TEST only.'
  ],limits:['Batch actions may partially succeed; Excel confirmation remains atomic. No cross-client exactly-once claim.',
    'Only the two preregistered transport injections can use independent route receipts for fixture accounting. The product keeps unknown until its own read-only verification; an old-state read never permits retry.',
    'Uncontrolled unknown writes, missing receipts, failed persistence or closure prohibit fixture deletion; original sequences are not rewound.']};
const hash=value=>createHash('sha256').update(value).digest('hex');
const canonical=value=>Array.isArray(value)?`[${value.map(canonical).join(',')}]`:value&&typeof value==='object'?`{${Object.keys(value).sort().map(key=>`${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`:JSON.stringify(value);
const same=(left,right)=>canonical(left)===canonical(right);
const literal=value=>value==null?'NULL':`'${String(value).replaceAll("'","''")}'`;
function identifier(value){assert(/^[a-z][a-z0-9_]{0,62}$/.test(value));return `"${value}"`;}
function check(value,message){assert(value,message);result.assertions.push(message);}
function failPrivate(detail){if(!privateFailure)privateFailure={...detail,subsequent:[]};else privateFailure.subsequent.push(detail);}
function safeError(error){return {phase:currentPhase,kind:['AssertionError','TimeoutError','AbortError'].includes(error?.name)?error.name:'Error',message:'A213 operation failed; see private recovery evidence'};}
function sql(statement){
  assert(Buffer.byteLength(statement,'utf8')<120*1024,'A213 controlled SQL exceeds UTF8 bound');
  try{return execFileSync('docker',['exec','-i',container,'psql','-X','-qAt','-v','ON_ERROR_STOP=1','-U',databaseUser,'-d',database,'-c',statement],{encoding:'utf8',stdio:['ignore','pipe','pipe'],maxBuffer:32*1024*1024}).trim();}
  catch(error){failPrivate({phase:currentPhase,message:String(error?.message),stderr:String(error?.stderr||'')});throw new Error('A213 controlled SQL failed');}
}
const jsonSql=statement=>JSON.parse(sql(statement));
function allIds(){return [...Object.values(ids),...products.map(product=>product.id),...createdIds];}
function ownedCte(){return `a213_ids AS (SELECT unnest(ARRAY[${allIds().map(literal).join(',')}]::uuid[]) id)`;}
async function persist(stage){
  try{
    await mkdir(privateDirectory,{recursive:true,mode:0o700});
    const file=path.join(privateDirectory,`${String(recoveryIndex++).padStart(4,'0')}-${stage}.json`);
    const bytes=JSON.stringify({token,run,scenario,stage,capturedAt:new Date().toISOString(),ids,codes,products,createdIds,jobs,metadata,seedSnapshot,expected,protectedBefore,knownLogs,cleanupLogSnapshot,
      seedAttempted,unknown,recoveryFailed,clientsClosed,sessionsClosed,fencesClosed,businessRemoved,privateFailure,
      faults:faults.map(({request,handler,...proof})=>proof),writeReceipts,actors:actors.map(actor=>({username:actor.username,userId:actor.userId,generation:actor.requestFenceGeneration}))},null,2)+'\n';
    await writeFile(file,bytes,{flag:'wx',mode:0o600});result.recovery.lastStage={path:file,sha256:hash(bytes)};
  }catch(error){recoveryFailed=true;throw error;}
}
function metadataSql(){
  const tables=businessTables.map(table=>`${literal(`public.${table}`)}::regclass`).join(',');
  return `SELECT jsonb_build_object('databaseOid',(SELECT oid::text FROM pg_database WHERE datname=current_database()),'schemaOid','public'::regnamespace::oid::text,
    'tables',(SELECT jsonb_agg(jsonb_build_object('name',c.relname,'oid',c.oid::text,'unsafe',c.relkind<>'r' OR c.relrowsecurity OR c.relforcerowsecurity OR EXISTS(SELECT 1 FROM pg_rewrite w WHERE w.ev_class=c.oid) OR EXISTS(SELECT 1 FROM pg_inherits i WHERE i.inhrelid=c.oid OR i.inhparent=c.oid),'triggers',(SELECT count(*) FROM pg_trigger t WHERE t.tgrelid=c.oid AND NOT t.tgisinternal)) ORDER BY c.relname) FROM pg_class c WHERE c.oid IN(${tables})),
    'foreignKeys',(SELECT COALESCE(jsonb_agg(jsonb_build_object('oid',f.oid::text,'schema',n.nspname,'table',c.relname,'column',a.attname,'target',d.relname,'targetColumn',b.attname,'width',cardinality(f.conkey),'targetWidth',cardinality(f.confkey),'definition',pg_get_constraintdef(f.oid),'unsafe',c.relkind<>'r' OR c.relrowsecurity OR c.relforcerowsecurity) ORDER BY f.oid),'[]'::jsonb) FROM pg_constraint f JOIN pg_class c ON c.oid=f.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_class d ON d.oid=f.confrelid JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum=f.conkey[1] JOIN pg_attribute b ON b.attrelid=d.oid AND b.attnum=f.confkey[1] WHERE f.contype='f' AND f.confrelid IN(${tables})))`;
}
function validateMetadata(value){
  assert.equal(value.tables.length,businessTables.length);
  for(const table of value.tables)assert(!table.unsafe&&table.triggers===0,'unexpected fixture catalog/trigger');
  for(const fk of value.foreignKeys){assert(fk.schema==='public'&&!fk.unsafe&&fk.width===1&&fk.targetWidth===1&&fk.targetColumn==='id','unsupported fixture dependency');identifier(fk.table);identifier(fk.column);}
}
function predicates(){
  const known='SELECT id FROM a213_ids';
  const entries=Object.fromEntries(businessTables.map(table=>[table,[`id IN(${known})`]]));
  for(const table of businessTables.filter(table=>table!=='md_import_batch'))entries[table].push(`code LIKE ${literal(`${run}-%`)}`);
  entries.md_unit.push(`code=${literal(codes.unit)}`);
  entries.md_product_name.push(`name LIKE ${literal(`${run}%`)}`);
  entries.md_product_category.push(`parent_code=${literal(codes.category)}`);
  entries.md_product.push(`name IN(${[materialName,...importedNames].map(literal).join(',')})`,`unit=${literal(codes.unit)}`,`category=${literal(`${run}类别`)}`,`default_warehouse_code IN(${[codes.warehouse,codes.badWarehouse].map(literal).join(',')})`);
  if(admin)entries.md_import_batch.push(`created_by=${literal(admin.userId)}::uuid`,`original_file_name LIKE ${literal(`${run}-%`)}`);
  for(const fk of metadata.foreignKeys)(entries[fk.table]||=[]).push(`${identifier(fk.column)} IN(${known})`);
  (entries.inv_stock_txn||=[]).push(`source_bill_id IN(${known}) OR source_bill_line_id IN(${known})`);
  return entries;
}
function snapshotSql(){
  return `WITH ${ownedCte()} SELECT jsonb_object_agg(entry.table_name,entry.snapshot) FROM (VALUES ${Object.entries(predicates()).sort(([a],[b])=>a.localeCompare(b)).map(([table,filters])=>`(${literal(table)},(SELECT jsonb_build_object('rows',COALESCE(jsonb_agg(to_jsonb(r)::text ORDER BY to_jsonb(r)::text),'[]'::jsonb),'digest',encode(digest(COALESCE(jsonb_agg(to_jsonb(r) ORDER BY to_jsonb(r)::text),'[]'::jsonb)::text,'sha256'),'hex')) FROM public.${identifier(table)} r WHERE ${filters.join(' OR ')}))`).join(',')}) entry(table_name,snapshot)`;
}
function locks(){return [...new Set([...Object.keys(predicates()),'sys_operation_log'])].sort().map(table=>`LOCK TABLE public.${identifier(table)} IN SHARE ROW EXCLUSIVE MODE;`).join('\n');}
function metadataCas(){return `IF encode(digest((${metadataSql()})::text,'sha256'),'hex')<>${literal(metadata.digest)} THEN RAISE EXCEPTION 'A213 metadata changed'; END IF;`;}
function snapshot(){return jsonSql(`BEGIN; SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='45s'; ${locks()} DO $m$ BEGIN ${metadataCas()} END $m$; ${snapshotSql()}; COMMIT;`);}
function rows(snapshotValue,table){return snapshotValue[table].rows.map(raw=>JSON.parse(raw));}
function validateReferences(value){for(const [table,data] of Object.entries(value))if(!businessTables.includes(table))assert.equal(data.rows.length,0,`unknown dependent rows in ${table}`);}
function assertSameSnapshot(left,right){assert.deepEqual(Object.fromEntries(Object.entries(left).map(([table,value])=>[table,value.digest])),Object.fromEntries(Object.entries(right).map(([table,value])=>[table,value.digest])));}
function logs(){
  return jsonSql(`WITH ${ownedCte()} SELECT COALESCE(jsonb_agg(to_jsonb(l)::text ORDER BY l.id),'[]'::jsonb) FROM public.sys_operation_log l WHERE target_id IN(SELECT id FROM a213_ids) OR target_no LIKE ${literal(`${run}%`)}`);
}
function logSnapshotSql(){return `WITH ${ownedCte()} SELECT jsonb_build_object('rows',COALESCE(jsonb_agg(to_jsonb(l)::text ORDER BY l.id),'[]'::jsonb),'digest',encode(digest(COALESCE(jsonb_agg(to_jsonb(l) ORDER BY l.id),'[]'::jsonb)::text,'sha256'),'hex')) FROM public.sys_operation_log l WHERE target_id IN(SELECT id FROM a213_ids) OR target_no LIKE ${literal(`${run}%`)}`;}
function logFacts(rawRows){return rawRows.map(raw=>JSON.parse(raw));}
function assertOldLogsRemain(before,after){const current=new Map(logFacts(after).map(row=>[row.id,row]));for(const row of logFacts(before))assert(same(current.get(row.id),row),'confirmed operation log missing or replaced');}
function assertLogScope(value){for(const row of logFacts(value)){assert.equal(row.operated_by,admin.userId);assert(['AUDIT_MASTER_DATA','ENABLE_MASTER_DATA','DISABLE_MASTER_DATA','PATCH_MASTER_DATA','PREVIEW_MASTER_DATA_IMPORT','CONFIRM_MASTER_DATA_IMPORT'].includes(row.action_code),'unplanned operation log');assert(allIds().includes(row.target_id),'unplanned log target');}}
async function confirmChanges(changes=[],newRows=[],next=snapshot()){
  validateReferences(next);
  const mutationById=new Map(changes.map(change=>[change.id,change]));
  const insertById=new Map(newRows.map(row=>[row.id,row]));
  for(const table of businessTables){
    const oldRows=rows(expected,table),nowRows=rows(next,table),byId=new Map(nowRows.map(row=>[row.id,row]));
    assert.equal(nowRows.length,oldRows.length+newRows.filter(row=>row.table===table).length,'unplanned row count');
    for(const old of oldRows){
      const now=byId.get(old.id);assert(now,'known row removed');const change=mutationById.get(old.id);
      if(!change){assert(same(old,now),'unrelated full row changed');continue;}
      assert.equal(change.table,table);const omit=new Set([...Object.keys(change.fields),'version','updated_at','updated_by']);
      const beforeFixed=Object.fromEntries(Object.entries(old).filter(([key])=>!omit.has(key)));
      const afterFixed=Object.fromEntries(Object.entries(now).filter(([key])=>!omit.has(key)));
      assert(same(beforeFixed,afterFixed),'immutable row drift');
      assert.equal(Number(now.version),Number(old.version)+(change.increment??1));for(const [key,value] of Object.entries(change.fields))assert(same(now[key],value),`unexpected ${key}`);
    }
    for(const row of nowRows.filter(row=>!oldRows.some(old=>old.id===row.id))){const planned=insertById.get(row.id);assert(planned&&planned.table===table);for(const [key,value] of Object.entries(planned.fields))assert(same(row[key],value),`new row provenance ${key}`);}
  }
  const currentLogs=logs();assertOldLogsRemain(knownLogs,currentLogs);assertLogScope(currentLogs);knownLogs=currentLogs;
  expected=next;await persist('confirmed-mutation');
}
async function protectedSnapshot(){
  const schemas=jsonSql("SELECT COALESCE(jsonb_agg(DISTINCT schema_name ORDER BY schema_name),'[]') FROM public.sys_account_set WHERE enabled");assert(schemas.length>0);for(const schema of schemas)identifier(schema);
  const scopes=schemas.flatMap(schema=>['inv_stock_balance','inv_safety_stock_setting'].map(table=>[schema,table]));
  for(const table of businessTables.filter(table=>table!=='md_import_batch'))scopes.push(['public',table]);
  return jsonSql(`WITH ${ownedCte()} SELECT jsonb_object_agg(entry.scope,entry.digest) FROM (VALUES ${scopes.map(([schema,table])=>{
    const where=table.startsWith('inv_')?`NOT COALESCE((product_id IN(SELECT id FROM a213_ids) OR warehouse_id IN(SELECT id FROM a213_ids)),FALSE)`:`NOT COALESCE((${predicates()[table].join(' OR ')}),FALSE)`;
    return `(${literal(`${schema}.${table}`)},(SELECT encode(digest(COALESCE(jsonb_agg(to_jsonb(r) ORDER BY to_jsonb(r)::text),'[]'::jsonb)::text,'sha256'),'hex') FROM ${identifier(schema)}.${identifier(table)} r ${schema==='public'?`WHERE ${where}`:''}))`;
  }).join(',')}) entry(scope,digest)`);
}
async function assertProtected(stage){const current=await protectedSnapshot();assert(same(current,protectedBefore),'non-run master/inventory facts changed');result.protectedChecks.push({stage,equal:true,sha256:hash(canonical(current))});}
function track(promise){pending.add(promise);promise.finally(()=>pending.delete(promise)).catch(()=>{});return promise;}
async function api(endpoint,{method='GET',body,expectedStatus=200,actor=admin}={}){
  const write=!['GET','HEAD'].includes(method);
  return track((async()=>{let response,text;try{response=await fetch(new URL(endpoint,apiBase),{method,headers:{Cookie:cookies.get(actor),...(body===undefined?{}:{'Content-Type':'application/json'})},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(20000),redirect:'error'});text=await response.text();}catch(error){if(write)unknown=true;throw error;}
    if(write&&response.status>=500)unknown=true;assert.equal(response.status,expectedStatus,`A213 ${method} status`);let data;try{data=text?JSON.parse(text):{};}catch(error){if(write)unknown=true;throw error;}
    if(write)writeReceipts.push({transport:'api',method,pathname:new URL(endpoint,apiBase).pathname,status:response.status,body:data});return data;
  })());
}
function trackBrowser(browserContext){
  const origins=new Set([new URL(frontend).origin,new URL(apiBase).origin]);
  browserContext.on('request',request=>{const url=new URL(request.url());if(origins.has(url.origin)&&url.pathname.startsWith('/api/'))browserRequests.set(request,{write:!['GET','HEAD'].includes(request.method()),method:request.method(),pathname:url.pathname,terminal:false,body:null,fault:null});});
  browserContext.on('response',response=>{const item=browserRequests.get(response.request());if(!item)return;item.status=response.status();item.body=track((async()=>{try{const bytes=await response.body();if(item.write&&item.status>=500)unknown=true;if(item.write){let data;try{data=JSON.parse(bytes.toString('utf8'));}catch(error){unknown=true;throw error;}writeReceipts.push({transport:'browser',method:item.method,pathname:item.pathname,status:item.status,body:data});}}catch(error){if(item.write)unknown=true;throw error;}})());item.body.catch(()=>{});});
  browserContext.on('requestfinished',request=>{const item=browserRequests.get(request);if(item)item.terminal=true;});
  browserContext.on('requestfailed',request=>{const item=browserRequests.get(request);if(item){item.terminal=true;item.failed=true;if(item.write&&!(item.fault&&item.fault.proved&&item.fault.settled))unknown=true;}});
}
async function settleBrowser(timeout=30000){
  assert(timeout>0&&timeout<=30000);const deadline=Date.now()+timeout;
  while([...browserRequests.values()].some(item=>!item.terminal)||pending.size){if(Date.now()>=deadline){unknown=true;throw new Error('A213 request drain deadline');}await new Promise(resolve=>setTimeout(resolve,Math.min(25,deadline-Date.now())));}
  const items=[...browserRequests.values()],settled=await Promise.allSettled(items.map(item=>item.body||Promise.resolve()));
  for(const [index,item] of items.entries())if(item.write)assert(item.fault?(item.failed&&item.fault.proved&&item.fault.settled&&item.fault.hit===1):(!item.failed&&item.body&&settled[index].status==='fulfilled'),'write lacks terminal/body or exact fault proof');
  browserRequests.clear();
}
async function bounded(label,operation,timeout=20000){
  const deadline=Date.now()+timeout;const left=()=>{const remaining=deadline-Date.now();if(remaining<=0){const error=new Error(`A213 ${label} deadline`);error.name='TimeoutError';throw error;}return remaining;};
  const step=async callback=>{let timer;try{return await Promise.race([Promise.resolve().then(()=>callback(left())),new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error(`A213 ${label} deadline`)),left());})]);}finally{clearTimeout(timer);}};
  return operation(step,left);
}
async function observeAction(method,pathname,action,status=200){return bounded('response',async(step,left)=>{const observed=page.waitForResponse(response=>response.request().method()===method&&new URL(response.url()).pathname===pathname,{timeout:left()});observed.catch(()=>{});await step(ms=>action(ms));const response=await step(()=>observed);assert.equal(await step(()=>response.finished()),null);const body=await step(()=>response.json());assert.equal(response.status(),status);await step(ms=>settleBrowser(Math.min(ms,30000)));return body;});}
async function capture(name){const file=path.join(artifactDir,`${name}.png`),dom=path.join(artifactDir,`${name}-dom.txt`);await page.screenshot({path:file,fullPage:true});await writeFile(dom,await page.getByTestId('content-area').ariaSnapshot(),{flag:'wx',mode:0o600});const bytes=await readFile(file);result.screenshots.push(path.relative(root,file));result.artifacts.push({name,path:path.relative(root,file),sha256:hash(bytes),dom:path.relative(root,dom),domSha256:hash(await readFile(dom)),width:bytes.readUInt32BE(16),height:bytes.readUInt32BE(20),viewport:{width:1920,height:1080},capturedAt:new Date().toISOString(),token});}

async function seed(){
  assert(Object.values(snapshot()).every(value=>value.rows.length===0),'fixture UUID/code collision');seedAttempted=true;await persist('seed-intent');
  const values=products.map(product=>`(${literal(product.id)}::uuid,${literal(product.code)},${product.index},${literal(product.id===invalidProduct.id?ids.badWarehouse:ids.warehouse)}::uuid,${literal(product.id===invalidProduct.id?codes.badWarehouse:codes.warehouse)})`).join(',');
  try{
    seedSnapshot=jsonSql(`BEGIN; SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='45s'; ${locks()} DO $m$ BEGIN ${metadataCas()} END $m$;
      INSERT INTO public.md_product_name(id,code,name,audit_status) VALUES(${literal(ids.name)},${literal(codes.name)},${literal(materialName)},'AUDITED');
      INSERT INTO public.md_product_category(id,code,name,audit_status) VALUES(${literal(ids.category)},${literal(codes.category)},${literal(`${run}类别`)},'AUDITED');
      INSERT INTO public.md_unit(id,code,name,audit_status) VALUES(${literal(ids.unit)},${literal(codes.unit)},${literal(codes.unit)},'AUDITED');
      INSERT INTO public.md_warehouse(id,code,name,audit_status) VALUES(${literal(ids.warehouse)},${literal(codes.warehouse)},${literal(`${run}可选仓库`)},'AUDITED'),(${literal(ids.badWarehouse)},${literal(codes.badWarehouse)},${literal(`${run}待审核仓库`)},'DRAFT');
      INSERT INTO public.md_product(id,code,name,spec,unit,unit_id,category,product_category_id,default_warehouse_id,default_warehouse_code,is_purchase,is_inventory,audit_status)
        SELECT p.id,p.code,${literal(materialName)},'批量资料-'||p.ordinal,${literal(codes.unit)},${literal(ids.unit)}::uuid,${literal(`${run}类别`)},${literal(ids.category)}::uuid,p.warehouse_id,p.warehouse_code,TRUE,TRUE,'DRAFT' FROM(VALUES ${values})p(id,code,ordinal,warehouse_id,warehouse_code);
      ${snapshotSql()}; COMMIT;`);expected=seedSnapshot;
  }catch(error){unknown=true;throw error;}
  validateReferences(expected);
  for(const [table,keys] of Object.entries({md_product_name:[ids.name],md_product_category:[ids.category],md_unit:[ids.unit],md_warehouse:[ids.warehouse,ids.badWarehouse],md_product:products.map(product=>product.id),md_import_batch:[]}))assert.deepEqual(rows(expected,table).map(row=>row.id).sort(),[...keys].sort());
  for(const product of products){const row=rows(expected,'md_product').find(row=>row.id===product.id);assert.equal(row.code,product.code);assert.equal(row.version,0);assert.equal(row.audit_status,'DRAFT');}
  await persist('seed-confirmed');
}
async function initialize(){
  result.startedAt=new Date().toISOString();await mkdir(artifactDir,{recursive:true,mode:0o700});await persist('planned');
  const meta=jsonSql(`SELECT jsonb_build_object('data',m,'digest',encode(digest(m::text,'sha256'),'hex')) FROM(${metadataSql()})q(m)`);metadata={...meta.data,digest:meta.digest};validateMetadata(metadata);
  protectedBefore=await protectedSnapshot();result.protectedScopes=Object.keys(protectedBefore).sort();result.protectedBeforeSha256=hash(canonical(protectedBefore));result.protectedChecks=[];await persist('protected-before');
  admin=createIsolatedAdminSessionFixture(apiBase,{label:'a213_admin',autoManageRequestFence:true,allowForcedRedisRelease:true});actors.push(admin);await persist('admin-created');
  otherAdmin=createIsolatedAdminSessionFixture(apiBase,{label:'a213_other',autoManageRequestFence:true,allowForcedRedisRelease:true});actors.push(otherAdmin);await persist('other-created');
  reader=createIsolatedRoleSessionFixture(apiBase,{label:'a213_reader',roleCode:'WAREHOUSE',expectedRole:'仓库员',autoManageRequestFence:true,allowForcedRedisRelease:true});actors.push(reader);await persist('reader-created');
  for(const actor of actors){const fence=await actor.openRequestFence();assert(fence.state==='OPEN'&&fence.activeCount===0);}
  browser=await chromium.launch({headless:true});context=await browser.newContext({viewport:{width:1920,height:1080},acceptDownloads:true});trackBrowser(context);
  cookies.set(admin,await admin.installInBrowser(context));page=await context.newPage();page.setDefaultTimeout(20000);page.setDefaultNavigationTimeout(20000);
  cookies.set(otherAdmin,await otherAdmin.login());
  readerContext=await browser.newContext({viewport:{width:1920,height:1080},acceptDownloads:true});trackBrowser(readerContext);cookies.set(reader,await reader.installInBrowser(readerContext));readerPage=await readerContext.newPage();readerPage.setDefaultTimeout(20000);
  result.rolePermissions=[];
  for(const [actor,role,manage] of [[admin,'ADMIN',true],[otherAdmin,'ADMIN',true],[reader,'WAREHOUSE',false]]){
    const session=await api('/api/system/session',{actor});assert.equal(session.authenticated,true);assert.equal(session.user.roleCode,role);assert.equal(session.tenant.code,'BLD-TEST');assert.equal(session.tenant.schemaName,'public');assert.equal(session.user.permissionCodes.includes('master.data.manage'),manage);result.rolePermissions.push({role,masterDataManage:manage});
  }
  tenantIdentity=jsonSql("SELECT jsonb_build_object('id',id::text,'code',code,'schemaName',schema_name) FROM public.sys_account_set WHERE code='BLD-TEST' AND enabled AND schema_name='public'");assert(/^[0-9a-f-]{36}$/.test(tenantIdentity.id));
  check(true,'seed前真实session确认两个独立ADMIN及WAREHOUSE维护权限边界，均属于BLD-TEST/public');await seed();
  await page.goto(frontend,{waitUntil:'domcontentloaded'});
}
async function openList(listKey,keyword=run){
  await page.getByTestId('module-基础资料').hover();await page.getByTestId(`entry-${listKey}`).click();const panel=page.getByTestId(`list-page-${listKey}`);await panel.waitFor({state:'visible'});await searchList(listKey,keyword);return panel;
}
async function searchList(listKey,keyword){
  const panel=page.getByTestId(`list-page-${listKey}`);await panel.getByTestId('list-keyword').fill(keyword);
  await bounded('list query',async(step,left)=>{const loaded=page.waitForResponse(response=>{const url=new URL(response.url());return response.request().method()==='GET'&&url.pathname===`/api/lists/${listKey}`&&url.searchParams.get('keyword')===keyword;},{timeout:left()});loaded.catch(()=>{});await step(ms=>panel.getByTestId('list-keyword').press('Enter',{timeout:ms}));const response=await step(()=>loaded);assert.equal(response.status(),200);assert.equal(await step(()=>response.finished()),null);const body=await step(()=>response.json());assert(Array.isArray(body.rows));
    await step(ms=>page.waitForFunction(({listKey,codes})=>{const panel=document.querySelector(`[data-testid="list-page-${listKey}"]`);if(!panel)return false;const actual=[...panel.querySelectorAll('[data-testid^="open-master-"]')].map(node=>node.getAttribute('data-testid').slice('open-master-'.length)).sort();return JSON.stringify(actual)===JSON.stringify(codes);},{listKey,codes:body.rows.map(row=>String(listKey==='product-name-list'?row.name:row.code)).sort()},{timeout:ms}));
    await step(ms=>settleBrowser(Math.min(ms,30000)));});
}
async function selectedIds(listKey='product-master-list'){
  return page.getByTestId(`list-page-${listKey}`).locator('tr').filter({has:page.locator('[data-testid^="list-select-toggle-"][aria-checked="true"]')}).locator('[data-testid^="open-master-"]').evaluateAll(nodes=>nodes.map(node=>node.getAttribute('data-testid').slice('open-master-'.length)));
}
async function selectOnly(selected,listKey='product-master-list'){
  const panel=page.getByTestId(`list-page-${listKey}`),wanted=new Set(selected.map(product=>product.code));
  const checkboxes=panel.locator('[data-testid^="list-select-toggle-"]');
  for(let index=0;index<await checkboxes.count();index++){
    const checkbox=checkboxes.nth(index),row=checkbox.locator('xpath=ancestor::tr');const code=await row.locator('[data-testid^="open-master-"]').first().getAttribute('data-testid');
    const should=wanted.has(code.slice('open-master-'.length));if((await checkbox.getAttribute('aria-checked')==='true')!==should)await checkbox.click();
  }
  assert.deepEqual((await selectedIds(listKey)).sort(),selected.map(product=>product.code).sort());
}
async function readBatch(){
  return page.getByTestId('master-batch-result').locator('[data-testid^="master-batch-item-"]').evaluateAll(nodes=>nodes.map(node=>({id:node.getAttribute('data-testid').slice('master-batch-item-'.length),code:node.getAttribute('data-code'),state:node.getAttribute('data-state'),attempts:Number(node.querySelector('[data-testid="master-batch-attempts"]').textContent.trim()),reason:node.querySelector('[data-testid="master-batch-reason"]').textContent.trim(),label:node.querySelector('[data-testid="master-batch-state"]').textContent.trim()})));
}
async function waitBatch(total,states,timeout=180000){
  await page.getByTestId('master-batch-result').waitFor({state:'visible'});
  await page.waitForFunction(({total,states})=>{const root=document.querySelector('[data-testid="master-batch-result"]');if(!root||root.getAttribute('aria-busy')!=='false')return false;const items=[...root.querySelectorAll('[data-testid^="master-batch-item-"]')];return items.length===total&&Object.entries(states).every(([state,count])=>items.filter(item=>item.getAttribute('data-state')===state).length===count);},{total,states},{timeout});
  await settleBrowser();return readBatch();
}
async function dismissBatch(){await page.getByTestId('master-batch-dismiss').click();await page.getByTestId('master-batch-result').waitFor({state:'hidden'});}
function auditChanges(selected){return selected.map(product=>({table:'md_product',id:product.id,fields:{audit_status:'AUDITED'}}));}
async function batchScenario(){
  currentPhase='batch-200';const panel=await openList('product-master-list',`${run}-P`);
  await panel.getByTestId(`open-master-${products[0].code}`).waitFor();assert.equal(await panel.locator('[data-testid^="open-master-"]').count(),200);
  await panel.getByTestId('list-select-all-toggle').click();assert.equal((await selectedIds()).length,200);
  const stale=await api(`/api/master-data/product/${staleProduct.code}/audit`,{method:'POST',body:{}});assert.equal(stale.id,staleProduct.id);await confirmChanges(auditChanges([staleProduct]));
  const logsBefore=logs(),requestStart=writeReceipts.length;let release,entered,held=false;const enteredPromise=new Promise(resolve=>{entered=resolve;});
  const hold=new Promise(resolve=>{release=resolve;});const routePattern='**/api/master-data/product/*/audit';
  const handler=async route=>{try{if(held){await route.continue();return;}held=true;entered();await bounded('first batch request barrier',async step=>step(()=>hold));await route.continue();}catch(error){unknown=true;failPrivate({phase:currentPhase,stage:'batch-barrier',message:String(error?.message)});try{await route.abort('failed');}catch{}}};
  await context.route(routePattern,handler);
  try{
    await panel.getByTestId('master-audit').dblclick({delay:0});await bounded('batch busy',async step=>step(()=>enteredPromise));
    assert.equal(await page.getByTestId('master-batch-result').getAttribute('aria-busy'),'true');assert.equal(await panel.getByTestId('master-audit').isDisabled(),true);assert.equal(await page.getByTestId('master-batch-retry').isDisabled(),true);
    release();await waitBatch(200,{success:198,fail:2,unknown:0,pending:0});
  }finally{release();await context.unroute(routePattern,handler);}
  const first=await readBatch();assert(first.every(item=>item.attempts===1));
  assert.match(first.find(item=>item.id===invalidProduct.id).reason,/引用.*未审核|未审核.*禁用/);assert.match(first.find(item=>item.id===staleProduct.id).reason,/只有草稿.*审核/);
  const calls=writeReceipts.slice(requestStart).filter(receipt=>receipt.method==='POST'&&receipt.pathname.endsWith('/audit'));
  assert.equal(calls.length,200);for(const product of products)assert.equal(calls.filter(call=>call.pathname.endsWith(`/${product.code}/audit`)).length,1);
  assert.equal(calls.filter(call=>call.status===200).length,198);assert.equal(calls.filter(call=>call.status===400).length,1);assert.equal(calls.filter(call=>call.status===409).length,1);
  await confirmChanges(auditChanges(products.filter(product=>![invalidProduct.id,staleProduct.id].includes(product.id))));
  const successfulLogs=logs();assertOldLogsRemain(logsBefore,successfulLogs);assertLogScope(successfulLogs);
  await page.getByTestId(`master-batch-item-${invalidProduct.id}`).scrollIntoViewIfNeeded();await capture('batch-200-two-failures');
  check(true,'真实200条审核198成功、仓库引用400与状态409各1；逐UUID原因/次数准确，busy与双击没有重复请求');

  currentPhase='batch-selection-and-retry';await searchList('product-master-list',invalidProduct.code);assert.deepEqual(await selectedIds(),[invalidProduct.code]);assert.equal((await readBatch()).length,200);
  await panel.getByTestId(`open-master-${invalidProduct.code}`).click();await page.getByTestId('master-record-name').waitFor({state:'visible'});
  if(await page.getByTestId('master-record-edit').isVisible())await page.getByTestId('master-record-edit').click();
  const warehouse=page.getByTestId('master-record-defaultWarehouseCode');await warehouse.fill(codes.warehouse);await warehouse.locator('..').getByRole('button').filter({hasText:codes.warehouse}).first().click();
  const saved=await observeAction('PATCH',`/api/master-data/product/${invalidProduct.code}`,ms=>page.getByTestId('master-record-save').click({timeout:ms}));assert.equal(saved.id,invalidProduct.id);
  await confirmChanges([{table:'md_product',id:invalidProduct.id,fields:{default_warehouse_id:ids.warehouse,default_warehouse_code:codes.warehouse}}]);
  await page.getByTestId(`close-product-master-list:record:${invalidProduct.code}`).click();await panel.waitFor({state:'visible'});assert.equal((await readBatch()).length,200);
  await searchList('product-master-list',products[0].code);await selectOnly([products[0]]);const beforeRetry=expected,logsBeforeRetry=logs(),retryStart=writeReceipts.length;
  await page.getByTestId('master-batch-retry').click();const retried=await waitBatch(200,{success:200,fail:0,unknown:0,pending:0});
  const retryWrites=writeReceipts.slice(retryStart).filter(receipt=>receipt.method==='POST'&&receipt.pathname.endsWith('/audit'));
  assert.equal(retryWrites.length,1);assert.equal(retryWrites[0].pathname,`/api/master-data/product/${invalidProduct.code}/audit`);assert.equal(retried.find(item=>item.id===invalidProduct.id).attempts,2);
  const staleAfter=retried.find(item=>item.id===staleProduct.id);assert.equal(staleAfter.attempts,1);assert.equal(staleAfter.label,'核实达成');
  await confirmChanges(auditChanges([invalidProduct]));for(const product of products.filter(product=>product.id!==invalidProduct.id))assert(same(rows(beforeRetry,'md_product').find(row=>row.id===product.id),rows(expected,'md_product').find(row=>row.id===product.id)));
  const logsAfterRetry=logs();assertOldLogsRemain(logsBeforeRetry,logsAfterRetry);assertLogScope(logsAfterRetry);
  const beforeIds=new Set(logFacts(logsBeforeRetry).map(row=>row.id));assert(logFacts(logsAfterRetry).filter(row=>!beforeIds.has(row.id)).every(row=>row.target_id===invalidProduct.id));
  await capture('retry-only-failed-retains-200-results');check(true,'筛选/刷新按UUID保留选择，详情真实修正后收据仍200项；重试只写原400行，409只读核实，原成功行请求/version/日志均未重复');
  await dismissBatch();await searchList('product-master-list',`${run}-P`);
  const selectAll=panel.getByTestId('list-select-all-toggle');if(await selectAll.getAttribute('aria-checked')!=='true')await selectAll.click();await selectAll.click();assert.deepEqual(await selectedIds(),[]);
  await searchList('product-master-list',products[0].code);await selectOnly([products[0]]);await searchList('product-master-list',products[1].code);assert.deepEqual(await selectedIds(),[]);assert.equal(await panel.getByTestId('master-disable').isDisabled(),true);assertSameSnapshot(snapshot(),expected);
  check(true,'旧单选A筛选成唯一B时不兜底替换目标，无错误启停或业务写入');
}

async function selectThree(selected){await openList('product-master-list',`${run}-P00`);await selectOnly(selected);return page.getByTestId('list-page-product-master-list');}
function statusChanges(selected,enabled){return selected.map(product=>({table:'md_product',id:product.id,fields:{enabled}}));}
function productForCode(code){const product=products.find(product=>product.code===code);assert(product);return product;}
async function contextAndStatusScenario(){
  currentPhase='context-and-noop';const selected=products.slice(3,6),panel=await selectThree(selected);let entered,release,heldCode;
  const entry=new Promise(resolve=>{entered=resolve;}),barrier=new Promise(resolve=>{release=resolve;});
  const pattern='**/api/master-data/product/*/status';
  const handler=async route=>{try{if(heldCode){await route.continue();return;}heldCode=decodeURIComponent(new URL(route.request().url()).pathname.split('/').at(-2));entered();await bounded('context barrier',async step=>step(()=>barrier));await route.continue();}catch(error){unknown=true;failPrivate({phase:currentPhase,stage:'context-barrier',message:String(error?.message)});try{await route.abort('failed');}catch{}}};
  const start=writeReceipts.length;await context.route(pattern,handler);
  try{
    await panel.getByTestId('master-disable').click();await bounded('context started',async step=>step(()=>entry));
    await page.getByTestId('module-基础资料').hover();await page.getByTestId('entry-product-name-list').click();await page.getByTestId('list-page-product-name-list').waitFor({state:'visible'});assert.equal(await page.getByTestId('master-batch-result').count(),0);
    release();await settleBrowser();await openList('product-master-list',`${run}-P00`);await waitBatch(3,{success:1,pending:2,fail:0,unknown:0});
  }finally{release();await context.unroute(pattern,handler);}
  const first=productForCode(heldCode);assert.equal(writeReceipts.slice(start).filter(receipt=>receipt.pathname.endsWith('/status')).length,1);await confirmChanges(statusChanges([first],false));
  const continuationStart=writeReceipts.length;await selectOnly([products[8]]);await page.getByTestId('master-batch-continue').click();await waitBatch(3,{success:3,pending:0,fail:0,unknown:0});
  const continuation=writeReceipts.slice(continuationStart).filter(receipt=>receipt.pathname.endsWith('/status'));assert.equal(continuation.length,2);assert(continuation.every(receipt=>selected.some(product=>product.id!==first.id&&receipt.pathname.includes(`/${product.code}/`))));
  await confirmChanges(statusChanges(selected.filter(product=>product.id!==first.id),false));await capture('context-stop-and-continue-pending');await dismissBatch();
  await selectOnly(selected);await panel.getByTestId('master-enable').click();await waitBatch(3,{success:3,pending:0,fail:0,unknown:0});await confirmChanges(statusChanges(selected,true));await dismissBatch();
  const before=expected,oldLogs=logs(),noOpStart=writeReceipts.length;await panel.getByTestId('master-enable').click();const noOp=await waitBatch(3,{success:3,pending:0,fail:0,unknown:0});
  assert(noOp.every(item=>item.attempts===0&&item.label==='核实达成'));assert.equal(writeReceipts.length,noOpStart);assertSameSnapshot(snapshot(),before);assert.deepEqual(logs(),oldLogs);await capture('same-state-no-request');await dismissBatch();
  check(true,'切换列表停止旧批次后续写且新列表不显示旧收据；返回只继续原pending项，不取新勾选；同状态启用只读核实，零写请求/version/日志增加');
}
async function injectedFault(selected,kind){
  const panel=await selectThree(selected);const firstCode=(await selectedIds())[0],product=productForCode(firstCode);const before=rows(expected,'md_product').find(row=>row.id===product.id);
  const endpoint=`/api/master-data/product/${product.code}/status`;
  const fault={kind,method:'PATCH',endpoint,id:product.id,code:product.code,beforeVersion:Number(before.version),intentAt:new Date().toISOString(),hit:0,forwarded:0,proved:false,settled:false,uiOutcome:'not-observed'};faults.push(fault);await persist('expected-transport-fault-intent');
  const pattern=`**${endpoint}`;
  const handler=async route=>{
    const request=route.request();const item=browserRequests.get(request);
    try{
      assert(item&&item.write&&request.method()==='PATCH');assert.deepEqual(request.postDataJSON(),{status:'禁用'});fault.hit+=1;assert.equal(fault.hit,1);item.fault=fault;fault.request=request;
      if(kind==='committed-response-lost'){
        fault.forwarded+=1;const response=await route.fetch({timeout:20000,maxRedirects:0});const body=await response.json();assert.equal(response.status(),200);assert.equal(body.id,product.id);assert.equal(body.code,product.code);assert.equal(body.version,Number(before.version)+1);assert.equal(body.status,'禁用');
        fault.backendResponse={status:200,body};writeReceipts.push({transport:'fault-route-fetch',method:'PATCH',pathname:endpoint,status:200,body});await response.dispose();
      }else assert.equal(kind,'never-forwarded');
      // The test driver has stronger causal evidence than the application: either a
      // consumed backend response, or no route.fetch/continue invocation at all.
      // This does not clear global unknown or grant the UI permission to retry.
      fault.proved=true;fault.settled=true;await persist('expected-transport-fault-proof');await route.abort('failed');
    }catch(error){unknown=true;failPrivate({phase:currentPhase,stage:'transport-injection',message:String(error?.message),stack:String(error?.stack)});try{await route.abort('failed');}catch{}}
  };
  await context.route(pattern,handler);
  try{await panel.getByTestId('master-disable').click();await waitBatch(3,{unknown:1,pending:2,success:0,fail:0});}
  finally{await context.unroute(pattern,handler);}
  assert(fault.proved&&fault.settled&&fault.hit===1&&!unknown);assert.equal(fault.forwarded,kind==='committed-response-lost'?1:0);fault.uiOutcome='unknown';
  assert.equal(await page.getByTestId('master-batch-retry').isDisabled(),true);assert.equal(await page.getByTestId('master-batch-continue').isDisabled(),true);assert.equal(await page.getByTestId('master-batch-dismiss').isDisabled(),true);
  return {fault,product,endpoint};
}
async function unknownScenario(){
  currentPhase='committed-response-lost';const selected=products.slice(0,3),start=writeReceipts.length;
  const first=await injectedFault(selected,'committed-response-lost');await confirmChanges(statusChanges([first.product],false));
  assert.equal(writeReceipts.slice(start).filter(receipt=>receipt.pathname.endsWith('/status')).length,1);await capture('committed-response-lost-pauses-batch');
  const verifyStart=writeReceipts.length;await page.getByTestId('master-batch-verify').click();const verified=await waitBatch(3,{success:1,pending:2,unknown:0,fail:0});
  assert.equal(writeReceipts.length,verifyStart);assert.equal(verified.find(item=>item.id===first.product.id).attempts,1);assert.equal(verified.find(item=>item.id===first.product.id).label,'核实达成');first.fault.uiOutcome='verified-achieved';await capture('lost-response-readonly-confirmed');
  await page.getByTestId('master-batch-continue').click();await waitBatch(3,{success:3,pending:0,unknown:0,fail:0});await confirmChanges(statusChanges(selected.filter(product=>product.id!==first.product.id),false));
  assert.equal(writeReceipts.slice(start).filter(receipt=>receipt.pathname===first.endpoint).length,1);await dismissBatch();
  check(true,'唯一预登记请求在后端真实提交并读完200正文后丢弃浏览器响应；UI显示未知并停止队列，只读核实达成不重发，继续仅写其余pending');
  currentPhase='never-forwarded';const before=expected,oldLogs=logs(),secondStart=writeReceipts.length;
  const second=await injectedFault(products.slice(6,9),'never-forwarded');assertSameSnapshot(snapshot(),before);assert.deepEqual(logs(),oldLogs);
  await page.getByTestId('master-batch-verify').click();const unconfirmed=await waitBatch(3,{unknown:1,pending:2,success:0,fail:0});
  const item=unconfirmed.find(item=>item.id===second.product.id);assert.match(item.reason,/保持未确认|不能确认/);assert.equal(item.attempts,1);assert.equal(writeReceipts.length,secondStart);assertSameSnapshot(snapshot(),before);assert.deepEqual(logs(),oldLogs);
  assert.equal(await page.getByTestId('master-batch-retry').isDisabled(),true);assert.equal(await page.getByTestId('master-batch-dismiss').isDisabled(),true);second.fault.uiOutcome='unknown-after-old-state-read';await capture('old-state-does-not-authorize-retry');
  result.expectedTransportFaults=faults.map(({kind,id,code,hit,forwarded,proved,settled,uiOutcome})=>({kind,id,code,hit,forwarded,proved,settled,uiOutcome}));await persist('transport-faults-complete');
  check(true,'另一唯一预登记请求在转发前被中断；测试证明零转发，UI读取旧状态仍保持未知且不可重试，后续两项未执行');
}

// Narrow OOXML fixture editing: preserve every committed template part and only
// replace its data rows. Stored ZIP output needs no subprocess or added dependency.
function crc32(bytes){let value=0xffffffff;for(const byte of bytes){value^=byte;for(let bit=0;bit<8;bit++)value=(value>>>1)^((value&1)?0xedb88320:0);}return (value^0xffffffff)>>>0;}
function zipEntries(bytes){
  assert(bytes.length<10*1024*1024);let end=-1;for(let offset=bytes.length-22;offset>=Math.max(0,bytes.length-65557);offset--)if(bytes.readUInt32LE(offset)===0x06054b50){end=offset;break;}assert(end>=0);
  const count=bytes.readUInt16LE(end+10);let position=bytes.readUInt32LE(end+16),total=0;assert(count>0&&count<500);const entries=new Map();
  for(let index=0;index<count;index++){
    assert.equal(bytes.readUInt32LE(position),0x02014b50);const method=bytes.readUInt16LE(position+10),compressed=bytes.readUInt32LE(position+20),size=bytes.readUInt32LE(position+24),nameLength=bytes.readUInt16LE(position+28),extraLength=bytes.readUInt16LE(position+30),commentLength=bytes.readUInt16LE(position+32),local=bytes.readUInt32LE(position+42);
    const name=bytes.subarray(position+46,position+46+nameLength).toString('utf8');assert(!entries.has(name)&&!name.startsWith('/')&&!name.split('/').includes('..'));assert.equal(bytes.readUInt32LE(local),0x04034b50);
    const start=local+30+bytes.readUInt16LE(local+26)+bytes.readUInt16LE(local+28);assert(start+compressed<=bytes.length);total+=size;assert(total<=50*1024*1024);const packed=bytes.subarray(start,start+compressed);
    const data=method===0?Buffer.from(packed):method===8?inflateRawSync(packed,{maxOutputLength:50*1024*1024}):null;assert(data&&data.length===size);assert.equal(crc32(data),bytes.readUInt32LE(position+16));entries.set(name,data);position+=46+nameLength+extraLength+commentLength;
  }return entries;
}
function storedZip(entries){
  const locals=[],central=[];let offset=0;
  for(const [name,data] of entries){const encoded=Buffer.from(name),checksum=crc32(data),local=Buffer.alloc(30),header=Buffer.alloc(46);
    local.writeUInt32LE(0x04034b50,0);local.writeUInt16LE(20,4);local.writeUInt16LE(0x800,6);local.writeUInt16LE(0x21,12);local.writeUInt32LE(checksum,14);local.writeUInt32LE(data.length,18);local.writeUInt32LE(data.length,22);local.writeUInt16LE(encoded.length,26);
    header.writeUInt32LE(0x02014b50,0);header.writeUInt16LE(20,4);header.writeUInt16LE(20,6);header.writeUInt16LE(0x800,8);header.writeUInt16LE(0x21,14);header.writeUInt32LE(checksum,16);header.writeUInt32LE(data.length,20);header.writeUInt32LE(data.length,24);header.writeUInt16LE(encoded.length,28);header.writeUInt32LE(offset,42);
    locals.push(local,encoded,data);central.push(header,encoded);offset+=local.length+encoded.length+data.length;
  }
  const centralBytes=Buffer.concat(central),end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(entries.size,8);end.writeUInt16LE(entries.size,10);end.writeUInt32LE(centralBytes.length,12);end.writeUInt32LE(offset,16);return Buffer.concat([...locals,centralBytes,end]);
}
const xmlEscape=value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&apos;');
const xmlDecode=value=>String(value).replace(/&#x([0-9a-f]+);/gi,(_,n)=>String.fromCodePoint(parseInt(n,16))).replace(/&#(\d+);/g,(_,n)=>String.fromCodePoint(Number(n))).replaceAll('&lt;','<').replaceAll('&gt;','>').replaceAll('&quot;','"').replaceAll('&apos;',"'").replaceAll('&amp;','&');
function excelColumn(index){let value='';for(let n=index+1;n>0;n=Math.floor((n-1)/26))value=String.fromCharCode(65+(n-1)%26)+value;return value;}
function sheetRows(entries,sheet='xl/worksheets/sheet1.xml'){
  const texts=xml=>[...xml.matchAll(/<(?:\w+:)?t\b[^>]*>([\s\S]*?)<\/(?:\w+:)?t>/g)].map(match=>xmlDecode(match[1])).join('');
  const shared=[...(entries.get('xl/sharedStrings.xml')?.toString('utf8')||'').matchAll(/<(?:\w+:)?si\b[^>]*>([\s\S]*?)<\/(?:\w+:)?si>/g)].map(match=>texts(match[1]));
  return [...entries.get(sheet).toString('utf8').matchAll(/<(?:\w+:)?row\b[^>]*\br="(\d+)"[^>]*>([\s\S]*?)<\/(?:\w+:)?row>/g)].map(match=>({number:Number(match[1]),cells:[...match[2].matchAll(/<(?:\w+:)?c\b([^>]*)>([\s\S]*?)<\/(?:\w+:)?c>/g)].map(cell=>{
    const raw=cell[2].match(/<(?:\w+:)?v\b[^>]*>([\s\S]*?)<\/(?:\w+:)?v>/)?.[1];return /\bt="s"/.test(cell[1])?shared[Number(raw)]:raw===undefined?texts(cell[2]):xmlDecode(raw);
  })}));
}
async function workbook(type,data,label){
  const filename=type==='productName'?'product-name.xlsx':'product.xlsx';const original=await readFile(path.join(root,'backend/src/main/resources/master-data-import',filename)),entries=zipEntries(original);
  const xml=entries.get('xl/worksheets/sheet1.xml').toString('utf8'),match=xml.match(/<((?:\w+:)?)sheetData\b[^>]*>([\s\S]*?)<\/(?:\w+:)?sheetData>/);assert(match);const prefix=match[1];
  const header=[...match[2].matchAll(/<(?:\w+:)?row\b[^>]*\br="([12])"[^>]*>[\s\S]*?<\/(?:\w+:)?row>/g)].map(row=>row[0]).join('');assert(header.includes('r="2"'));
  const filled=data.map((values,index)=>`<${prefix}row r="${index+3}">${values.map((value,column)=>`<${prefix}c r="${excelColumn(column)}${index+3}" t="inlineStr"><${prefix}is><${prefix}t xml:space="preserve">${xmlEscape(value??'')}</${prefix}t></${prefix}is></${prefix}c>`).join('')}</${prefix}row>`).join('');
  entries.set('xl/worksheets/sheet1.xml',Buffer.from(xml.replace(match[0],`<${prefix}sheetData>${header}${filled}</${prefix}sheetData>`)));
  const bytes=storedZip(entries),file=path.join(artifactDir,`${run}-${label}.xlsx`);await writeFile(file,bytes,{flag:'wx',mode:0o600});result.artifacts.push({name:label,path:path.relative(root,file),sha256:hash(bytes),bytes:bytes.length,token});return {file,bytes,sha256:hash(bytes),name:path.basename(file),type,data};
}
async function download(testId,label){
  return bounded('xlsx download',async(step,left)=>{const pendingDownload=page.waitForEvent('download',{timeout:left()});pendingDownload.catch(()=>{});await step(ms=>page.getByTestId(testId).click({timeout:ms}));const item=await step(()=>pendingDownload);assert.equal(await step(()=>item.failure()),null);const file=path.join(artifactDir,`${label}.xlsx`);await step(()=>item.saveAs(file));const bytes=await readFile(file);result.downloads.push({name:label,suggestedFilename:item.suggestedFilename(),path:path.relative(root,file),sha256:hash(bytes),bytes:bytes.length,token});return bytes;});
}
async function openImport(type='productName'){
  const listKey=type==='productName'?'product-name-list':'product-master-list';const panel=await openList(listKey,run);await panel.getByTestId('list-more-actions').hover();await panel.getByTestId('list-import').click();await page.getByTestId('master-data-import-page').waitFor({state:'visible'});
  await page.waitForFunction(type=>document.querySelector('[data-testid="master-data-import-type"]')?.value===type||Boolean(document.querySelector('[data-testid="master-data-import-type-change-dialog"]')),type,{timeout:20000});
  if(await page.getByTestId('master-data-import-type-change-dialog').isVisible())await page.getByTestId('master-data-import-type-change-confirm').click();
  await page.waitForFunction(type=>document.querySelector('[data-testid="master-data-import-type"]')?.value===type,type,{timeout:20000});
  assert.equal(await page.getByTestId('master-data-import-type').inputValue(),type);await page.getByTestId('master-data-import-product-name-hint').waitFor({state:'visible'});
}
function jobFields(job,file){return {account_set_id:tenantIdentity.id,account_set_code:'BLD-TEST',created_by:admin.userId,created_by_username:admin.username,import_type:file.type,template_version:1,original_file_name:file.name,file_sha256:file.sha256,file_size_bytes:file.bytes.length,status:job.status,total_rows:job.totalRows,valid_rows:job.validRows,error_rows:job.errorRows,committed_rows:0,version:0,committed_at:null,payload_cleared_at:null,failure_reason:null};}
async function preview(file){
  await page.getByTestId('master-data-import-reset').click();await page.getByTestId('master-data-import-file').setInputFiles(file.file);
  const intent={type:file.type,fileName:file.name,fileSha256:file.sha256,bytes:file.bytes.length,plannedRows:file.data,intentAt:new Date().toISOString()};jobs.push(intent);await persist('preview-intent');
  const job=await observeAction('POST',`/api/master-data/import/jobs/${file.type}/preview`,ms=>page.getByTestId('master-data-import-dry-run').click({timeout:ms}),201);
  assert(/^[0-9a-f-]{36}$/.test(job.id));assert.equal(job.type,file.type);assert.equal(job.fileSha256,file.sha256);assert.equal(job.fileName,file.name);assert.equal(job.fileSizeBytes,file.bytes.length);assert.equal(job.version,0);assert.equal(job.committedRows,0);assert.equal(job.totalRows,file.data.length);
  assert(!createdIds.includes(job.id));intent.id=job.id;intent.receipt=job;createdIds.push(job.id);await persist('preview-receipt');
  const next=snapshot(),stored=rows(next,'md_import_batch').find(row=>row.id===job.id);assert(stored);for(const [key,value] of Object.entries(jobFields(job,file)))assert(same(stored[key],value),`preview source ${key}`);
  assert(same(stored.rows_payload,job.rows.map(row=>({rowNo:row.rowNo,payload:row.payload,errors:row.errors}))));assert(Date.parse(stored.created_at)>=Date.parse(intent.intentAt)-1000);assert.equal(stored.updated_at,stored.created_at);assert(Math.abs(Date.parse(stored.expires_at)-Date.parse(stored.created_at)-1800000)<2);
  await confirmChanges([],[{table:'md_import_batch',id:job.id,fields:jobFields(job,file)}],next);assertLogScope(logs());return job;
}
function assertNameRow(row,name,remark){
  assert.deepEqual(Object.keys(row).sort(),['id','code','name','remark','enabled','audit_status','version','created_at','updated_at'].sort());
  assert.equal(row.code,name);assert.equal(row.name,name);assert.equal(row.remark,remark||null);assert.equal(row.enabled,true);assert.equal(row.audit_status,'DRAFT');assert.equal(row.version,0);assert.equal(row.created_at,row.updated_at);assert(Date.parse(row.created_at)>=Date.parse(result.startedAt));
}
async function confirmNames(job,file){
  assert.equal(job.status,'VALIDATED');assert.equal(job.canConfirm,true);const beforeLog=logs();await page.getByTestId('master-data-import-confirm').click();await page.getByTestId('master-data-import-confirm-dialog').waitFor({state:'visible'});
  const committed=await observeAction('POST',`/api/master-data/import/jobs/${job.id}/confirm`,ms=>page.getByTestId('master-data-import-confirm-submit').click({timeout:ms}));
  assert.equal(committed.id,job.id);assert.equal(committed.status,'COMMITTED');assert.equal(committed.committedRows,file.data.length);assert.equal(committed.version,1);
  // The confirmation receipt does not expose new business IDs. Source is bound to
  // this pre-recorded job/file/owner plus the initially absent random names.
  const next=snapshot(),newRows=[];for(const values of file.data){const name=String(values[0]).trim(),matches=rows(next,'md_product_name').filter(row=>row.code===name&&row.name===name);assert.equal(matches.length,1);const row=matches[0];assertNameRow(row,name,String(values[1]||'').trim());assert(!allIds().includes(row.id));createdIds.push(row.id);newRows.push({table:'md_product_name',id:row.id,fields:{code:name,name,remark:String(values[1]||'').trim()||null,enabled:true,audit_status:'DRAFT',version:0}});}
  const stored=rows(next,'md_import_batch').find(row=>row.id===job.id);assert.equal(stored.status,'COMMITTED');assert.equal(stored.committed_at,stored.payload_cleared_at);assert.equal(stored.updated_at,stored.committed_at);assert(Date.parse(stored.committed_at)>=Date.parse(stored.created_at));
  const fields={status:'COMMITTED',committed_rows:file.data.length,rows_payload:[],committed_at:stored.committed_at,payload_cleared_at:stored.payload_cleared_at};
  // Reread with the newly proven UUID anchors included before accepting the rows.
  await confirmChanges([{table:'md_import_batch',id:job.id,fields}],newRows);assertOldLogsRemain(beforeLog,logs());assertLogScope(logs());await persist('import-confirmed');return newRows;
}
async function importScenario(){
  currentPhase='name-import';await openImport();const downloaded=await download('master-data-import-template-download','product-name-template');const template=await readFile(path.join(root,'backend/src/main/resources/master-data-import/product-name.xlsx'));assert.equal(hash(downloaded),hash(template));
  assert.deepEqual(sheetRows(zipEntries(downloaded)).find(row=>row.number===2).cells,['*物料名称','备注']);
  const duplicate=`${run}文件重复`,invalid=await workbook('productName',[[duplicate,''],[`  ${duplicate}  `,''],[materialName,'数据库同名'],['   ','必须报告空白名称'],['名'.repeat(201),'超长'],[`${run}原子不写`,'有效但本批不可确认']],'invalid-names');
  const job=await preview(invalid);assert.equal(job.status,'INVALID');assert.equal(job.validRows,1);assert.equal(job.errorRows,5);assert.equal(job.canConfirm,false);assert.equal(await page.getByTestId('master-data-import-confirm').isDisabled(),true);
  const errors=job.rows.flatMap(row=>row.errors).map(error=>[error.rowNo,error.field,error.code]);assert.deepEqual(errors,[[3,'name','DUPLICATE_FILE_NAME'],[4,'name','DUPLICATE_FILE_NAME'],[5,'name','DUPLICATE_DATABASE_NAME'],[6,'name','REQUIRED'],[7,'name','TOO_LONG']]);
  const receipt=await download('master-data-import-error-receipt','name-errors'),receiptRows=sheetRows(zipEntries(receipt));assert.deepEqual(receiptRows.find(row=>row.number===2).cells,['行号','业务编码','字段','错误码','错误信息','原值']);
  assert.deepEqual(receiptRows.filter(row=>row.number>=3).map(row=>[Number(row.cells[0]),row.cells[2],row.cells[3]]),errors);assert.equal(rows(expected,'md_product_name').length,1);await capture('name-import-exact-errors');
  check(true,'名称真实模板下载字节匹配；上传重复/空白/超长行得到精确Excel行号/字段/错误码和真实xlsx回执，确认禁用且全部业务名称零写');

  for(const endpoint of [`/api/master-data/import/jobs/${job.id}`,`/api/master-data/import/jobs/${job.id}/error-receipt`])await api(endpoint,{actor:otherAdmin,expectedStatus:404});
  await api(`/api/master-data/import/jobs/${job.id}/confirm`,{method:'POST',actor:otherAdmin,expectedStatus:404});await api('/api/master-data/import/templates',{actor:reader,expectedStatus:403});assertSameSnapshot(snapshot(),expected);
  check(true,'同账套另一真实ADMIN不能读取/下载/确认本账号导入job，WAREHOUSE无维护权限被403，业务快照保持');

  const valid=await workbook('productName',[[`  ${importedNames[0]}  `,'中文备注甲'],[importedNames[1],'']],'valid-names');const validJob=await preview(valid);assert.equal(validJob.status,'VALIDATED');assert.equal(rows(expected,'md_product_name').length,1);await capture('name-import-valid-preview-zero-write');
  const newNames=await confirmNames(validJob,valid);await capture('name-import-committed-drafts');const after=expected,afterLogs=logs();const replay=await api(`/api/master-data/import/jobs/${validJob.id}/confirm`,{method:'POST'});assert.equal(replay.status,'COMMITTED');assert.equal(replay.version,1);assertSameSnapshot(snapshot(),after);assert.deepEqual(logs(),afterLogs);
  check(true,'名称确认仅创建两条DRAFT/version0且code=trim名称；重复确认返回同一结果，业务行/job版本/日志均不增加');

  const productTemplateEntries=zipEntries(await readFile(path.join(root,'backend/src/main/resources/master-data-import/product.xlsx'))),headers=sheetRows(productTemplateEntries).find(row=>row.number===2).cells;
  const values=Object.fromEntries([['*物料编码',importProductCode],['*物料名称',importedNames[0]],['*物料类别编码',codes.category],['*计量单位编码',codes.unit],['可采购','是'],['可自制','否']]);
  const productFile=await workbook('product',[headers.map(header=>values[header]||'')],'product-candidate');await openImport('product');const rejected=await preview(productFile);assert.equal(rejected.status,'INVALID');assert.equal(rejected.committedRows,0);assert(rejected.rows[0].errors.some(error=>/名称/.test(error.message)));assert.equal(rows(expected,'md_product').length,200);await capture('draft-name-is-not-product-candidate');
  const nameId=newNames.find(row=>row.fields.name===importedNames[0]).id;await openList('product-name-list',importedNames[0]);await selectOnly([{id:nameId,code:importedNames[0]}],'product-name-list');
  await page.getByTestId('list-page-product-name-list').getByTestId('master-audit').click();await waitBatch(1,{success:1,fail:0,unknown:0,pending:0});await confirmChanges([{table:'md_product_name',id:nameId,fields:{audit_status:'AUDITED'}}]);await dismissBatch();
  await openImport('product');const accepted=await preview(productFile);assert.equal(accepted.status,'VALIDATED');assert.equal(accepted.canConfirm,true);assert.equal(accepted.validRows,1);assert.equal(rows(expected,'md_product').length,200);await capture('audited-name-valid-product-preview');
  check(true,'真实名称草稿使物料预检拒绝；列表明确审核该名称后，原物料工作簿重新预检成功且仍零物料写入，物料确认由后端精确集成方法覆盖');
  result.importJobs=jobs.map(({id,type,fileName,fileSha256,receipt})=>({id,type,fileName,fileSha256,previewStatus:receipt.status,totalRows:receipt.totalRows}));
}

async function runBusiness(){
  if(scenario==='all'){
    await batchScenario();result.completedScenarios.push('batch');
    await contextAndStatusScenario();result.completedScenarios.push('list-context-and-noop');
    await unknownScenario();result.completedScenarios.push('transport-unknown');
  }
  await importScenario();result.completedScenarios.push('import');
  assertSameSnapshot(snapshot(),expected);assert.deepEqual(logs(),knownLogs);await assertProtected('business-complete');
  result.finalState={products:rows(expected,'md_product').length,importedNames:rows(expected,'md_product_name').filter(row=>createdIds.includes(row.id)).map(row=>({id:row.id,code:row.code,auditStatus:row.audit_status,version:row.version})),jobs:rows(expected,'md_import_batch').map(row=>({id:row.id,type:row.import_type,status:row.status,version:row.version,committedRows:row.committed_rows}))};
  check(true,'本次所选业务阶段结束后完整自有行/未知依赖集合及既有日志不漂移，非本run主数据与启用账套库存/预警摘要保持');result.ok=true;await persist('business-complete');
}
async function cleanupBusiness(){
  if(!seedAttempted){assert(!unknown&&!recoveryFailed);return;}
  assert(!unknown&&!recoveryFailed&&clientsClosed&&sessionsClosed&&fencesClosed,'cleanup requires completed clients/sessions/fences and known writes');
  assert(faults.every(fault=>fault.proved&&fault.settled&&fault.hit===1&&fault.forwarded===(fault.kind==='committed-response-lost'?1:0)),'fault proof incomplete');
  validateReferences(expected);await assertProtected('before-business-delete');cleanupLogSnapshot=jsonSql(logSnapshotSql());assert.deepEqual(cleanupLogSnapshot.rows,knownLogs);assertLogScope(knownLogs);await persist('before-business-cleanup');
  const digests=Object.fromEntries(Object.entries(expected).map(([table,value])=>[table,value.digest]));
  try{
    sql(`BEGIN; SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='45s'; ${locks()}
      DO $cleanup$ DECLARE current_snapshot jsonb; current_logs jsonb; owned_ids uuid[]:=ARRAY[${allIds().map(literal).join(',')}]::uuid[]; BEGIN ${metadataCas()}
      current_snapshot:=(${snapshotSql()});current_logs:=(${logSnapshotSql()});
      IF (SELECT jsonb_object_agg(key,value->>'digest') FROM jsonb_each(current_snapshot)) IS DISTINCT FROM ${literal(JSON.stringify(digests))}::jsonb THEN RAISE EXCEPTION 'A213 full row dependency CAS refused'; END IF;
      IF current_logs->>'digest' IS DISTINCT FROM ${literal(cleanupLogSnapshot.digest)} THEN RAISE EXCEPTION 'A213 operation log set changed'; END IF;
      ${['md_import_batch','md_product','md_product_name','md_warehouse','md_unit','md_product_category'].map(table=>`DELETE FROM public.${identifier(table)} WHERE id=ANY(owned_ids);`).join('\n')}
      END $cleanup$; COMMIT;`);
  }catch(error){unknown=true;throw error;}
  assert(Object.values(snapshot()).every(value=>value.rows.length===0),'known UUID/code/parent/dependent anchors remain');assert.deepEqual(logs(),knownLogs);await assertProtected('after-business-delete');businessRemoved=true;await persist('business-removed');
}
async function cleanup(){
  currentPhase='cleanup';const failures=[];
  const attempt=async(stage,operation)=>{try{await operation();}catch(error){failures.push({stage,...safeError(error)});failPrivate({stage,message:String(error?.message),stack:String(error?.stack)});try{await persist('cleanup-failure');}catch{}}};
  await attempt('request-drain',async()=>{await settleBrowser();assert.equal(pending.size,0);});
  await attempt('browser-close',async()=>{if(browser)await browser.close();await settleBrowser();clientsClosed=true;});
  await attempt('serial-logout',async()=>{const errors=[];for(const actor of actors){try{const cookie=cookies.get(actor);if(cookie)await actor.logout(cookie);}catch(error){errors.push(error);}}assert.equal(errors.length,0);sessionsClosed=true;});
  await attempt('fence-drain',async()=>{const errors=[];for(const actor of actors){try{const fence=await actor.closeAndDrainRequestFence();assert(fence.state==='CLOSED'&&fence.activeCount===0);}catch(error){errors.push(error);}}assert.equal(errors.length,0);fencesClosed=true;});
  if(failures.length===0)await attempt('business-CAS',cleanupBusiness);
  for(const actor of [...actors].reverse())await attempt('identity',async()=>{const closed=await actor.cleanup({allowForcedRedisRelease:true});assert(closed.closed);});
  if(businessRemoved)await attempt('operation-log-zero',async()=>{
    const idsBefore=logFacts(knownLogs).map(row=>row.id);const count=Number(sql(`WITH ${ownedCte()} SELECT count(*) FROM public.sys_operation_log WHERE id=ANY(ARRAY[${idsBefore.map(literal).join(',')}]::uuid[]) OR target_id IN(SELECT id FROM a213_ids) OR target_no LIKE ${literal(`${run}%`)}`));assert.equal(count,0);
    result.operationLogs={confirmedBefore:idsBefore.length,beforeDigest:cleanupLogSnapshot.digest,remainingByOriginalIdsAndTargets:count};
  });
  result.cleanup=failures.length===0&&(!seedAttempted||businessRemoved);result.businessRemoved=businessRemoved;result.cleanupFailures=failures;result.unknownOutcome=unknown;
  await attempt('final-recovery',()=>persist('final'));if(failures.length||recoveryFailed||unknown){result.cleanup=false;result.ok=false;process.exitCode=1;}
  result.recovery.failed=recoveryFailed;result.generatedAt=new Date().toISOString();const bytes=JSON.stringify(result,null,2)+'\n';
  await writeFile(path.join(artifactDir,'result.json'),bytes,{flag:'wx',mode:0o600});await writeFile(resultPath,bytes,{mode:0o600});process.stdout.write(bytes);
}
async function runScenario(){await initialize();await runBusiness();}
try{await runScenario();}
catch(error){result.ok=false;result.failure=safeError(error);failPrivate({phase:currentPhase,message:String(error?.message),stack:String(error?.stack)});process.exitCode=1;try{await persist('failure-before-cleanup');}catch{}}
finally{await cleanup();}
