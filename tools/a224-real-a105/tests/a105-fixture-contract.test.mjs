import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {A105_PRODUCT_COLUMNS,A105_BALANCE_COLUMNS,buildA105FixtureObservationSql,buildA105FixtureSetupSql,validateA105FixtureBefore,a105FixtureExpectedRows,verifyA105FixtureAfter,createA105OwnedFixture} from '../stage/scripts/helpers/a105-owned-fixture.mjs';
import {createA105BoundOwner,canonicalRows} from '../stage/scripts/a105-owner.mjs';
import {createA105OwnedRecovery,buildA105RestoreSql} from '../stage/project/scripts/helpers/a105-owned-restore.mjs';

const hash=x=>createHash('sha256').update(x).digest('hex');
const root=path.resolve(import.meta.dirname,'../../..');
const troot=path.resolve(import.meta.dirname,'..');
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const runId='1faf049c385b40108a643647e7a562a1';
const scope={runId,actorId:id(10),actorUsername:'r_a105_'+runId,accountSetId:'00000000-0000-0000-0000-000000000001',databaseProof:{database:'owned_fixture_test',user:'owned_fixture_test',databaseOid:'16384',systemIdentifier:'9007199254740993123'}};
const ids={productId:id(20),balanceId:id(21)};
const raw=JSON.stringify;
function sample(){
 const references={};for(const [i,key,code,name]of [[1,'category','CPZC','成品总成'],[2,'unit','只','只'],[3,'name','TEST-NAME','控制臂总成'],[4,'customer','KH-001','客户'],[5,'warehouse','CK-001','仓库']])references[key]=[raw({id:id(i),code,name,enabled:true,audit_status:'AUDITED',version:0})];
 const before={databaseProof:structuredClone(scope.databaseProof),metadata:raw([...A105_PRODUCT_COLUMNS.map(column_name=>({table_name:'md_product',column_name})),...A105_BALANCE_COLUMNS.map(column_name=>({table_name:'inv_stock_balance',column_name}))]),references,actor:{id:scope.actorId,username:scope.actorUsername,enabled:true,generation:0,createdBySelf:true,updatedBySelf:true,sessionEmpty:true,roleCount:1,adminCount:1,grantCount:1,ownedGrantCount:1,scopeEmpty:true},account:{id:scope.accountSetId,code:'BLD-TEST',schema:'public',databaseMatches:true,enabled:true,initialized:true,openingLocked:true},products:[raw({id:id(6),code:'CP-001',is_sale:false})],balances:[raw({id:id(7),product_id:id(6),qty_on_hand:999})],transactions:[raw({id:id(8),product_id:id(6),qty_delta:999})]};
 const refs=Object.fromEntries(Object.entries(references).map(([k,v])=>[k,JSON.parse(v[0])])),expected=a105FixtureExpectedRows(scope,ids,refs),date='2026-10-19T01:00:00+00:00';
 const productRow=raw({...expected.product,created_at:date,updated_at:date,system_no:100000099}),balanceRow=raw({...expected.balance,created_at:date,updated_at:date});
 const receipt={terminal:'COMMIT',kind:'NON_BUSINESS_TEST_FIXTURE',runId,productId:ids.productId,balanceId:ids.balanceId,productRow,balanceRow,stockPostings:0};
 const after={...structuredClone(before),products:[...before.products,productRow],balances:[...before.balances,balanceRow]};
 return {before,after,receipt};
}
function controller(){let retained=false;return {assertActive(){assert(!retained,'A105_CANCELLED');},markRetain(){retained=true;},mustRetain:()=>retained};}

test('public schema migrations bind every product and balance column; ensureBalance is zero initialization',()=>{
 const dir=path.join(root,'backend/src/main/resources/db/migration'),base=fs.readFileSync(path.join(dir,'V1__baseline.sql'),'utf8'),columns=table=>base.match(new RegExp('CREATE TABLE '+table+' \\(([\\s\\S]*?)\\n\\);'))[1].split('\n').map(l=>l.trim().match(/^([a-z_]+)\s+[A-Z]/)?.[1]).filter(Boolean);
 const product=columns('md_product'),balance=columns('inv_stock_balance');
 const migrations=['V2__master_data_seed.sql','V47__product_default_sale_price.sql','V55__master_data_enrichment.sql','V56__product_material_facets.sql','V59__product_default_workshop.sql','V67__master_data_visible_system_no.sql','V68__material_category_unit_master_data.sql','V69__product_unit_weight_snapshots.sql','V70__master_audit_production_dept_outsourcing.sql','V71__product_attachment_fields.sql','V72__product_master_reference_ids.sql','V75__account_sets_opening_stock_numbering_rules.sql'];
 for(const name of migrations){const s=fs.readFileSync(path.join(dir,name),'utf8');for(const table of ['md_product','inv_stock_balance'])for(const m of s.matchAll(new RegExp('ALTER TABLE '+table+'\\s+([\\s\\S]*?);','g')))for(const add of m[1].matchAll(/ADD COLUMN(?: IF NOT EXISTS)? ([a-z_]+)/g))(table==='md_product'?product:balance).push(add[1]);}
 assert.deepEqual([...new Set(product)].sort(),A105_PRODUCT_COLUMNS);assert.deepEqual([...new Set(balance)].sort(),A105_BALANCE_COLUMNS);
 const service=fs.readFileSync(path.join(root,'backend/src/main/java/com/jdy/erp/inventory/application/InventoryPostingService.java'),'utf8');assert.match(service,/private void ensureBalance[\s\S]*VALUES \(\?::uuid, \?::uuid, \?::uuid, 0, 0, 0\)/);
});

test('original leaf is byte-recoverable by reversing exactly six fixture bindings; 81 assert call sites plus their declaration and restore bytes unchanged',()=>{
 const leaf=fs.readFileSync(path.join(troot,'stage/project/scripts/a105-bill-lifecycle-regression.mjs'),'utf8');assert.equal(leaf.split('productCode: a105ProductCode').length-1,6);assert.equal(leaf.split('assert(').length-1,82);assert.equal([...leaf.matchAll(/(?<!function )\bassert\(/g)].length,81);
 const original=leaf.replace('\nlet a105ProductCode;','').replaceAll('productCode: a105ProductCode','productCode: "CP-001"').replace('if (owner) { a105ProductCode = owner.productCode; a105Recovery =','if (owner) { a105Recovery =');
 assert.equal(hash(original),'92f2de71f1812e4c1a328fb40e894b410c411aad329afe22023584e9ad90e382');assert.equal(hash(fs.readFileSync(path.join(troot,'stage/project/scripts/helpers/a105-owned-restore.mjs'))),'72965319329b5c1ddc792ac1f97a7e8df2d8329844da86d292579cf493058655');
});

test('fresh fixture receipt binds exact full rows, metadata, zero inventory and preserved CP-001 without a row cleanup API',async()=>{
 const {before,after,receipt}=sample(),events=[],control=controller();let reads=0,writes=0,uuidIndex=0;
 const fixture=createA105OwnedFixture({scope,control,newUuid:()=>[ids.productId,ids.balanceId][uuidIndex++],persistPrivate:async(k)=>events.push(k),sql:async(s,o)=>{events.push(o.kind);if(o.readOnly)return raw(reads++?after:before);writes++;assert(events.includes('fixture-intent'));return raw(receipt);}});
 const result=await fixture.prepare();assert.equal(result.productCode,'A105-SALE-'+runId.toUpperCase());assert.equal(result.fixtureReceipt.productRowSha256,hash(receipt.productRow));assert.equal(result.fixtureReceipt.balanceRowSha256,hash(receipt.balanceRow));assert.equal(result.fixtureReceipt.stockPostings,0);assert.deepEqual(result.fixtureReceipt.quantities,{onHand:0,reserved:0,available:0});assert.equal(fixture.cleanup,undefined);assert.equal(writes,1);assert.equal(reads,2);assert.equal(fixture.state().verified,true);assert.equal(events.at(-1),'fixture-verified');await assert.rejects(fixture.prepare(),/PREPARE_ONCE/);assert.equal(writes,1);
});

test('preconditions reject capability references, duplicate ownership, sessions, unknown columns and rounded OIDs before dispatch',()=>{
 const changes=[b=>{b.references.warehouse=[raw({...JSON.parse(b.references.warehouse[0]),audit_status:'DRAFT'})];},b=>{b.references.customer=[];},b=>{b.actor.sessionEmpty=false;},b=>{b.actor.ownedGrantCount=0;},b=>{b.account.openingLocked=false;},b=>{b.databaseProof.databaseOid=16384;},b=>{b.products.push(raw({id:ids.productId,code:'foreign'}));},b=>{b.balances.push(raw({id:ids.balanceId,product_id:id(99)}));},b=>{b.metadata=raw([...JSON.parse(b.metadata),{table_name:'md_product',column_name:'unexpected'}]);}];
 for(const change of changes){const {before}=sample();change(before);assert.throws(()=>validateA105FixtureBefore(scope,before,ids));}
});

test('post-COMMIT refuses changed original rows, txn insertion, nonzero balance, SALE disable, unknown field and receipt substitution',()=>{
 const changes=[x=>{x.after.products[0]=raw({id:id(6),code:'CP-001',is_sale:true});},x=>{x.after.transactions.push(raw({id:id(88),product_id:ids.productId,qty_delta:1}));},x=>{x.after.metadata+=' ';},x=>{x.receipt.terminal='UNKNOWN';},x=>{x.receipt.productId=id(99);},x=>{const row={...JSON.parse(x.receipt.balanceRow),qty_on_hand:1};x.receipt.balanceRow=raw(row);x.after.balances[1]=raw(row);},x=>{const row={...JSON.parse(x.receipt.productRow),is_sale:false};x.receipt.productRow=raw(row);x.after.products[1]=raw(row);},x=>{const row={...JSON.parse(x.receipt.productRow),foreignField:true};x.receipt.productRow=raw(row);x.after.products[1]=raw(row);}];
 for(const change of changes){const x=sample();change(x);assert.throws(()=>verifyA105FixtureAfter(scope,x.before,ids,x.receipt,x.after));}
});

for(const cancelAt of ['fixture-before','fixture-intent','fixture-commit','fixture-verified'])test('sticky cancellation after '+cancelAt+' prevents later dispatch or accepted fixture',async()=>{
 const x=sample(),control=controller();let calls=0,writes=0,i=0;
 const fixture=createA105OwnedFixture({scope,control,newUuid:()=>[ids.productId,ids.balanceId][i++],persistPrivate:async k=>{if(k===cancelAt)control.markRetain();},sql:async(s,o)=>{if(o.readOnly)return raw(calls++?x.after:x.before);writes++;return raw(x.receipt);}});
 await assert.rejects(fixture.prepare());assert.equal(fixture.state().verified,false);assert.equal(fixture.state().unknown,true);assert.equal(control.mustRetain(),true);assert.equal(writes,['fixture-before','fixture-intent'].includes(cancelAt)?0:1);await assert.rejects(fixture.prepare(),/PREPARE_ONCE/);assert.equal(writes,['fixture-before','fixture-intent'].includes(cancelAt)?0:1);
});

test('unknown SQL body and failed durable verified receipt retain with no retry',async()=>{
 for(const failure of ['transport','receipt']){const x=sample(),control=controller();let reads=0,writes=0,i=0;const fixture=createA105OwnedFixture({scope,control,newUuid:()=>[ids.productId,ids.balanceId][i++],persistPrivate:async k=>{if(failure==='receipt'&&k==='fixture-verified')throw Error('fsync failed');},sql:async(s,o)=>{if(o.readOnly)return raw(reads++?x.after:x.before);writes++;if(failure==='transport')throw Error('unknown');return raw(x.receipt);}});await assert.rejects(fixture.prepare());assert.equal(writes,1);assert.equal(fixture.state().unknown,true);assert.equal(fixture.state().verified,false);assert.equal(fixture.state().receipt,null);await assert.rejects(fixture.prepare());assert.equal(writes,1);}
});

test('new fixture SQL refuses dollar delimiter injection and PG16 parses anonymous PLpgSQL bodies',()=>{
 for(const marker of ['$a105_fixture_before$','$a105_fixture_after$']){const {before}=sample();before.products[0]=raw({id:id(6),code:'CP-001',remark:marker});assert.throws(()=>buildA105FixtureSetupSql(scope,before,ids),/RESERVED_SQL_DELIMITER/);}
 const library='/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-sql-probe-20261019-0421/parser-runtime/pganalyze-libpg_query-fce106a';assert.equal(hash(fs.readFileSync(library+'/libpg_query.a')),'75660683fa5bae4756917130cda3fed01424653c3f7e1a72313ecee4fe6f202a');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'a105-fixture-parser-'));try{const binary=path.join(dir,'parse');const build=spawnSync('/usr/bin/clang',['-O2','-I'+library,path.join(import.meta.dirname,'a105-fixture-plpgsql-parser.c'),library+'/libpg_query.a','-pthread','-o',binary],{encoding:'utf8'});assert.equal(build.status,0,build.stderr);
  const {before}=sample();for(const statement of [buildA105FixtureObservationSql(scope),buildA105FixtureSetupSql(scope,before,ids)]){const parsed=spawnSync(binary,[],{input:statement,encoding:'utf8'});assert.equal(parsed.status,0,parsed.stdout);assert.deepEqual(JSON.parse(parsed.stdout),{ok:true,postgresVersion:160001});}
 }finally{fs.rmSync(dir,{recursive:true});}
});

test('new SQL is exact INSERT-only CAS, never seed mutation or opening and PG16 parses both new statements',()=>{
 const {before}=sample(),observation=buildA105FixtureObservationSql(scope),setup=buildA105FixtureSetupSql(scope,before,ids);assert.match(observation,/REPEATABLE READ READ ONLY/);assert.match(observation,/oid::text/);assert.match(observation,/system_identifier::text/);assert.equal((setup.match(/\bINSERT INTO\b/g)??[]).length,2);assert.doesNotMatch(setup,/\b(?:UPDATE|DELETE FROM|TRUNCATE|ALTER TABLE)\b/);assert.equal((setup.match(/\bCOMMIT;/g)??[]).length,1);assert.match(setup,/A105_FIXTURE_FULL_ROW_CAS/);assert.match(setup,/A105_FIXTURE_EXACT_POSTIMAGE/);
 const parser='/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-sql-probe-20261019-0421/parser-runtime/sql-parser';assert.equal(hash(fs.readFileSync(parser)),'eb12945aa2214615b4b6b7e3f9e510be4963ccecbd100d0e3dc14bd028d37d0a');
 for(const statement of [observation,setup]){const r=spawnSync(parser,[],{input:statement,encoding:'utf8',maxBuffer:2*1024*1024});assert.equal(r.status,0,r.stdout);assert.equal(JSON.parse(r.stdout).version,160001);}
});

function ownerSample(){const x=sample(),r=verifyA105FixtureAfter(scope,x.before,ids,x.receipt,x.after),tables=JSON.parse(fs.readFileSync(path.join(troot,'evidence/A105-REVIEWED-TABLES.json'))).tables;const s={...scope,...ids,productCode:r.productCode,warehouseId:r.warehouseId,fixtureReceipt:r,tables};const snapshot={runId,accountSetId:scope.accountSetId,tableNames:[...tables].sort(),databaseProof:scope.databaseProof,metadata:x.before.metadata,tables:Object.fromEntries(tables.map(t=>[t,'[]']))};snapshot.tables.md_product='['+x.after.products.join(', ')+']';snapshot.tables.inv_stock_balance='['+x.after.balances.join(', ')+']';snapshot.tables.inv_stock_txn='['+x.after.transactions.join(', ')+']';return {s,snapshot};}

test('owner baseline accepts exact fixture and rejects absent, tampered or duplicate matching balance before business',async()=>{
 for(const scenario of ['good','missing','nonzero','duplicate','receipt','metadata']){const {s,snapshot}=ownerSample();if(scenario==='missing')snapshot.tables.inv_stock_balance='[]';if(scenario==='nonzero'){const rows=canonicalRows(snapshot.tables.inv_stock_balance).map(r=>r.value);rows[1].qty_on_hand=1;snapshot.tables.inv_stock_balance=raw(rows);}if(scenario==='duplicate'){const rows=canonicalRows(snapshot.tables.inv_stock_balance).map(r=>r.value);rows.push({...rows[1],id:id(33)});snapshot.tables.inv_stock_balance=raw(rows);}if(scenario==='receipt')s.fixtureReceipt={...s.fixtureReceipt,verified:false};if(scenario==='metadata')snapshot.metadata+=' ';
  const privateDirectory=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'a105-fixture-test-')));fs.chmodSync(privateDirectory,0o700);try{const owner=createA105BoundOwner({scope:s,pg:async()=>raw(snapshot),assertRuntime:async()=>{},closeFence:async()=>{},requestEvidence:async()=>[],privateDirectory,renderRestoreSql:()=>'',control:controller()});if(scenario==='good'){await owner.observeCanonical();assert.equal(owner.productCode,s.productCode);}else await assert.rejects(owner.observeCanonical(),/A105_FIXTURE_/);}finally{fs.rmSync(privateDirectory,{recursive:true});}
 }
});

test('actual owner ignores only database-proof key order and rejects extra keys, changed values and non-text identifiers',async()=>{
 const scenarios=['reordered','extra-observed','extra-expected','number-observed-oid','number-expected-oid','different-oid','different-system','different-database','missing-user','empty-user','number-system','expected-symbol'];
 for(const scenario of scenarios){const {s,snapshot}=ownerSample();s.databaseProof=structuredClone(s.databaseProof);snapshot.databaseProof={user:scope.databaseProof.user,databaseOid:scope.databaseProof.databaseOid,database:scope.databaseProof.database,systemIdentifier:scope.databaseProof.systemIdentifier};
  if(scenario==='extra-observed')snapshot.databaseProof.server='unexpected';if(scenario==='extra-expected')s.databaseProof.server='unexpected';if(scenario==='number-observed-oid')snapshot.databaseProof.databaseOid=16384;if(scenario==='number-expected-oid')s.databaseProof.databaseOid=16384;if(scenario==='different-oid')snapshot.databaseProof.databaseOid='16385';if(scenario==='different-system')snapshot.databaseProof.systemIdentifier='9007199254740993124';if(scenario==='different-database')snapshot.databaseProof.database='other';if(scenario==='missing-user')delete snapshot.databaseProof.user;if(scenario==='empty-user')snapshot.databaseProof.user='';if(scenario==='number-system')snapshot.databaseProof.systemIdentifier=9007199254740992;if(scenario==='expected-symbol')s.databaseProof[Symbol('extra')]='unexpected';
  const privateDirectory=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'a105-fixture-dbproof-')));fs.chmodSync(privateDirectory,0o700);let reads=0;
  try{const owner=createA105BoundOwner({scope:s,control:controller(),privateDirectory,renderRestoreSql:()=>'',assertRuntime:async()=>{},closeFence:async()=>{},requestEvidence:async()=>[],pg:async()=>{reads++;return raw(snapshot);}});if(scenario==='reordered'){const observed=await owner.observeCanonical();assert.deepEqual(observed.databaseProof,s.databaseProof);assert.notEqual(JSON.stringify(observed.databaseProof),JSON.stringify(s.databaseProof));}else await assert.rejects(owner.observeCanonical(),{code:'A105_DATABASE_PROOF_DRIFT'});assert.equal(reads,1);}finally{fs.rmSync(privateDirectory,{recursive:true});}
 }
});

test('original recovery still blocks closure on pending and unknown requests before any fence or SQL',async()=>{
 let fenceCalls=0,sqlCalls=0;const base={taskId:'A105',runId,assertOwnedScope:async()=>{},observeCanonical:async()=>({tables:{}}),persistPrivate:async()=>{},validateRequestDelta:async()=>{},freezeRestorePlan:async()=>{throw Error('stop before SQL');},sqlPrivate:async()=>{sqlCalls++;},closeAndDrainRequestFence:async()=>{fenceCalls++;return {state:'CLOSED',activeCount:0,runId,pendingRequestIds:[],uncertainRequestIds:[]};},verifyRestored:async()=>{}};
 const r=createA105OwnedRecovery(base);await r.initialize();const intent=await r.beforeRequest({method:'POST',pathname:'/api/inventory/adjustments'});await assert.rejects(r.cleanup({clientsClosed:true,errors:[]}),/CLOSURE_UNPROVEN/);await r.markUnknown(intent);await assert.rejects(r.cleanup({clientsClosed:true,errors:[]}),/CLOSURE_UNPROVEN/);assert.equal(fenceCalls,0);assert.equal(sqlCalls,0);
});

for(const scenario of ['verified','unknown-write','bad-commit','post-drift'])test('new zero fixture through original 105-table recovery: '+scenario+' preserves one attempt',async()=>{
 const {s,snapshot}=ownerSample(),control=controller();let writes=0;
 const privateDirectory=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'a105-fixture-restore-')));fs.chmodSync(privateDirectory,0o700);
 try{
  const owner=createA105BoundOwner({scope:s,control,privateDirectory,renderRestoreSql:buildA105RestoreSql,assertRuntime:async()=>{},closeFence:async()=>({bodyFinished:true,status:200,state:'CLOSED',runId,activeCount:0,pendingRequestIds:[],uncertainRequestIds:[]}),requestEvidence:async intent=>[{runId,receiptId:'synthetic-read',intent,bodyFinished:true,status:200}],pg:async(statement,options)=>{
   if(options.readOnly){const result=structuredClone(snapshot);if(writes&&scenario==='post-drift')result.tables.md_product='[]';return raw(result);}
   writes++;assert.equal((statement.match(/\bCOMMIT;/g)??[]).length,1);assert.match(statement,/A105_FULL_TABLE_CAS_REFUSAL/);assert.match(statement,/A105_BASELINE_BALANCE_BINDING/);if(scenario==='unknown-write')throw Error('unknown synthetic terminal');return raw({terminal:scenario==='bad-commit'?'UNKNOWN':'COMMIT',protectedTables:105,numberingPreserved:true});
  }});
  const recovery=createA105OwnedRecovery(owner);await recovery.initialize();const item=await recovery.beforeRequest({method:'GET',pathname:'/api/lists/sales-order-list'});await recovery.afterRequest(item,{status:200,bodyFinished:true});
  if(scenario==='verified'){assert.deepEqual(await recovery.cleanup({clientsClosed:true,errors:[]}),{ok:true,originalRowsProtected:true,numberingPreserved:true,commitAttempts:1});assert.equal(owner.restorationState().postVerified,true);}else{await assert.rejects(recovery.cleanup({clientsClosed:true,errors:[]}));assert.equal(recovery.state().unknown,true);assert.equal(owner.restorationState().unknown,true);}
  assert.equal(writes,1);await assert.rejects(recovery.cleanup({clientsClosed:true,errors:[]}),/CLOSURE_UNPROVEN/);assert.equal(writes,1);
 }finally{fs.rmSync(privateDirectory,{recursive:true});}
});
