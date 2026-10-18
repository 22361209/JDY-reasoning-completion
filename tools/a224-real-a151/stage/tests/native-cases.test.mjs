import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import {readFileSync,readdirSync} from 'node:fs';
import {runA147NativeRestore,a147Scope,assertA147CompleteFixture,fullA147Snapshot} from '../scripts/a147-native-case.mjs';
import {runA151NativeRestore,a151Scope,snapshotA151Related} from '../scripts/a151-native-case.mjs';
import {sha256,canonical,completedResponse,caseScope} from '../scripts/migration-case-support.mjs';
const stage=path.resolve(import.meta.dirname,'..'),evidence=path.resolve(stage,'../evidence');
const runId='a14720261014',actor='12345678-1234-4123-a123-123456789abc';
const clone=x=>structuredClone(x);
const actorRow=s=>({userId:actor,username:'admin',enabled:true,roleId:'00000000-0000-4000-a000-000000000001',roleCode:'ADMIN',roleEnabled:true,accountSetId:s.tenantId,grantRole:'ADMIN',grantEnabled:true,accountSetCode:s.tenantCode,accountSetSchema:s.tenantSchema,accountSetEnabled:true});
function ownerBase(task,scope,sql){
 const statements=[],calls=[],frozen=new Map(),handle=Object.freeze({opaque:true});
 return {runId:scope.token,evidenceRoot:null,plan:{task,runId:scope.token,databases:[scope.database],privateOwnerCapability:'SYNTHETIC_ONLY'},statements,calls,handle,active(){},
 registerFrozenStatement(s){assert.equal(s.owner,task);assert.equal(s.privateOwnerCapability,'SYNTHETIC_ONLY');assert.equal(s.sha256,sha256(s.statement));frozen.set(s.sha256,s.statement);},
 sqlSync(db,s){assert.equal(db,scope.database);assert.equal(frozen.get(sha256(s)),s);statements.push(s);return sql(s);},
 async createDatabase(db){assert.equal(db,scope.database);calls.push('createDatabase');},
 async historicalMigrate(db,target){assert.equal(db,scope.database);calls.push('historical:'+target);},
 async startBackend(db,purpose){assert.equal(db,scope.database);calls.push('start:'+purpose);return {baseUrl:'http://127.0.0.1:18280',id:'synthetic-backend'};},
 async assertRedisEmpty(){calls.push('assert-redis-empty');return {keyCount:0};},async initializeManualAdmin(){calls.push('initialize-admin');return {userId:actor,username:'admin',credentialFile:'SYNTHETIC_PRIVATE_FILE',initializations:1};},async stopBackend(){calls.push('stop');},processesClosed:()=>true};
}
function a147Mock({tamperRestore=false,incomplete=false}={}){
 const s=a147Scope(runId),r=s.restoreFixture,f=s.fixture;let deleted=false,restored=false,registered=false;
 const trace=[['firstAuditTxnId','AUDIT',7,7,null,'OTHER_STOCK_IN'],['reverseTxnId','REVERSE',-7,0,r.firstAuditTxnId,'OTHER_STOCK_IN_REVERSE'],['secondAuditTxnId','AUDIT',7,7,null,'OTHER_STOCK_IN']].map(([key,action,delta,after,rev,type],i)=>({id:r[key],account_set_id:s.tenantId,txn_type:type,product_id:f.productId,warehouse_id:f.warehouseId,qty_delta:delta,source_bill_type:'OTHER_STOCK_IN',source_bill_id:r.headerId,source_bill_line_id:r.lineId,source_bill_no:r.billNo,source_bill_date:'2026-07-14',posting_action:action,qty_on_hand_after:after,reversal_of_txn_id:rev,trace_quality:'EXACT',amount:0,occurred_at:`2026-07-14T01:00:0${i}+00:00`,created_by:actor,new_column_covered:'retained'}));
 const original={trace,header:[{id:r.headerId,bill_no:r.billNo,status:'AUDITED',remark:'full header',version:4}],lines:[{id:r.lineId,bill_id:r.headerId,line_no:1,qty:7,remark:'full line',unit_price:1}],balance:[{account_set_id:s.tenantId,product_id:f.productId,warehouse_id:f.warehouseId,qty_on_hand:7,qty_available:7,qty_reserved:0,version:6}]};
 const backup={id:'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa',backupName:`BK-${s.tenantCode}-MANUAL`,backupSchemaName:'bk_a147_manual_test',tableCount:92,accountSetCode:s.tenantCode};
 const sql=q=>{
  if(q.includes('complete-current-history'))return JSON.stringify(history);
  if(q.includes('manual-actor-pin'))return JSON.stringify([actorRow(s)]);
  if(q.includes('DELETE FROM')){deleted=true;return '';}
  if(q.includes('INSERT INTO'))return '';
  if(q.includes('SELECT clock_timestamp()'))return '2026-10-14T00:00:00+00:00';
  if(q.includes("username='admin'"))return actor;
  if(q.includes("'withinWindow'"))return JSON.stringify({backupId:backup.id,tenantId:s.tenantId,actor,at:'2026-10-14T00:00:01Z',withinWindow:true});
  if(q.includes('SELECT to_jsonb(b)'))return JSON.stringify({backup_name:backup.backupName,backup_schema_name:backup.backupSchemaName});
  if(q.includes('restored_at IS NOT NULL'))return '1';
  if(q.includes('information_schema.columns'))return '6';
  if(q.includes('pg_indexes')){if(q.includes('bool_or'))return 'f';if(q.includes('uq_inv_stock_txn_exact_posting_fact'))return '0';return q.includes('indexname IN')?'4':'1';}
  const inBackup=q.includes(backup.backupSchemaName),empty=deleted&&!restored&&!inBackup;
  if(q.includes("concat_ws('|',")){if(empty)return '';return trace.map(x=>[x.id,x.source_bill_type,x.source_bill_id,x.source_bill_line_id,x.source_bill_no,x.source_bill_date,x.posting_action,x.qty_delta.toFixed(4),x.qty_on_hand_after.toFixed(4),x.reversal_of_txn_id??'NULL',x.trace_quality].join('|')).join('\n');}
  if(q.includes('SELECT to_jsonb(t)')){const key=q.includes('.inv_stock_txn ')?'trace':q.includes('.other_stock_in_line ')?'lines':q.includes('.other_stock_in ')?'header':'balance';const rows=empty?[]:clone(original[key]);if(tamperRestore&&restored&&!inBackup&&key==='trace')rows[0].new_column_covered='CORRUPTED';return rows.map(JSON.stringify).join('\n');}
  throw new Error('Unhandled synthetic SQL '+q);
 };
 const o=ownerBase('A147',s,sql);
 o.manualProvider={async acquire(input){assert.equal(input.tenantId,s.tenantId);o.calls.push('manual-acquire');return o.handle;},
 async request(h,p,options){assert.equal(h,o.handle);o.calls.push(options.method+' '+p);let data;
  if(p==='/api/system/session')data={authenticated:true,user:{username:'admin',roleCode:'ADMIN'},tenant:{id:s.tenantId,code:s.tenantCode}};
  else if(p.endsWith('/backups'))data={ok:true,backup};
  else {assert(registered,'restore must follow owned registration');restored=true;data={ok:true};}
  return {status:200,data,text:JSON.stringify(data),bodyFinished:!incomplete};},
 async allowOwnedRestore(x){assert.deepEqual(x,{backupId:backup.id,backupName:backup.backupName});registered=true;o.calls.push('allow-owned-restore');}};
 return {owner:o,original,scope:s};
}
test('A147 connected slice preserves full rows and original trace assertions with only one owned opaque login',async()=>{const {owner}=a147Mock();const r=await runA147NativeRestore(owner);assert(r.ok);assert.deepEqual(owner.calls.slice(0,6),['createDatabase','start:current','stop','initialize-admin','assert-redis-empty','start:restore']);assert.equal(owner.calls.filter(x=>x.startsWith('POST ')).length,2);assert(!owner.calls.some(x=>x.startsWith('historical')));assert(owner.statements.some(x=>x.includes('SELECT to_jsonb(t)::text')));});
test('A147 rejects drift outside the original 11-column trace projection',async()=>{await assert.rejects(runA147NativeRestore(a147Mock({tamperRestore:true}).owner),/every full row and balance/);});
test('A147 rejects an incomplete HTTP body before native backup or mutation',async()=>{const {owner}=a147Mock({incomplete:true});await assert.rejects(runA147NativeRestore(owner),/body must complete/);assert.equal(owner.calls.filter(x=>x.startsWith('POST')).length,0);assert(!owner.statements.some(x=>x.includes('DELETE FROM')));});
test('fixed run token deterministically binds every fixture identity without random prepared-token mismatch',()=>{assert.deepEqual(caseScope('A151','a15120261014'),caseScope('A151','a15120261014'));assert.notEqual(caseScope('A147',runId).tenantId,caseScope('A151',runId).tenantId);assert.throws(()=>caseScope('A147',runId+'extra'));});
const expectedSource=readFileSync(path.join(stage,'scripts/a151-material-scrap-migration-regression.mjs'),'utf8');
const extractColumns=name=>JSON.parse(expectedSource.match(new RegExp('const '+name+' = (\\[[\\s\\S]*?\\]);'))[1]);
const headerColumns=extractColumns('expectedHeaderColumns'),lineColumns=extractColumns('expectedLineColumns');
const checksums=new Map([['105',-848130561],['106',1207842815],['107',1245463618],['108',32021494],['109',-1955046012],['110',1117782105],['111',1195966262],['112',-1613216154],['113',-1592974444],['126',-859030951],['127',197296285],['128',1818653541],['129',-482538685],['130',-58723461],['131',-585677237]]);
const history=readdirSync(path.join(stage,'backend/src/main/resources/db/migration')).map(script=>({script,type:'SQL'})).concat([{script:'db.migration.V124__secure_user_passwords',type:'JDBC'}]).map(x=>({...x,version:x.script.match(/V(\d+)__/)[1]})).sort((a,b)=>Number(a.version)-Number(b.version)).map((x,i)=>({...x,installed_rank:i+1,checksum:checksums.get(x.version)??Number(x.version)*17,success:true}));
const col=(name='id',typeOid='2950')=>({name,position:name==='id'?1:2,typeOid,typeMod:-1,collation:'0',notNull:false,identity:'',generated:'',default:null});
const table=(name,i)=>({name,oid:String(20000+i),kind:'r',owner:'10',columns:[col()],data:{rowCount:'0',dataSha256:sha256('')},constraints:[],indexes:[],triggers:[],inherits:[],rules:[],policies:[]});
const refresh=state=>{for(const [out,key] of [['historyDigest','history'],['catalogDigest','catalog'],['templatesDigest','templates'],['accountRegistryDigest','accounts']])state[out]=sha256(canonical(state[key]));for(const t of state.targets){t.backupDigest=sha256(canonical(t.backup));const {digest,...body}=t.schema;t.schema.digest=sha256(canonical(body));}return state;};
function legacyState(s,historical){const old=Array.from({length:88},(_,i)=>'synthetic_'+String(i).padStart(3,'0')).concat(['purchase_return','stock_count']);const names=historical?old.slice(0,82):old;const cat=historical?names:[...old,'production_material_return','production_material_return_line'];const account={id:s.tenantId,code:s.tenantCode,name:s.tenantCode,schema_name:s.tenantSchema};return refresh({database:{name:s.database,oid:'16384',owner:'10',systemIdentifier:'7415100000000000000'},history:history.filter(x=>Number(x.version)<=(historical?107:131)),catalog:cat.map((table_name,i)=>({table_name,restore_order:i+1})),templates:cat.map(name=>({name,columns:[col(),...(!historical&&name==='stock_count'?[col('baseline_registry','3802')]:!historical&&name==='purchase_return'?[col('replenishment_basis','3802')]:[])]})),accounts:[account],clientBackends:[],targets:[{backup:{id:s.backupId,account_set_id:s.tenantId,account_set_code:s.tenantCode,account_set_name:s.tenantCode,backup_name:s.backupName,backup_schema_name:s.backupSchema,attachment_prefix:'',table_count:82,row_count:1,created_at:'2026-01-01T00:00:00Z',created_by:actor},account,schema:{name:s.backupSchema,oid:'18000',owner:'10',tables:names.map(table)}}]});}
function a151Mock({dirtyShell=false,foreignInstance=false,relatedDrift=false}={}){
 const s=a151Scope('a15120261014');let state=legacyState(s,true),deleted=false,restored=false,repairs=0;
 const customer=JSON.stringify({id:'bbbbbbbb-bbbb-4bbb-abbb-bbbbbbbbbbbb',code:s.customerCode,name:'A151 historical customer',remark:'retained entire historical row',version:1});
 const sql=q=>{
  if(q.includes('complete-current-history'))return JSON.stringify(history);
  if(q.includes('manual-actor-pin'))return JSON.stringify([actorRow(s)]);
  if(q.includes('pg_temp.jdy_backup_state')){if(q.startsWith('BEGIN;')){state.targets[0].schema.tables.push(...['production_material_return','production_material_return_line'].map((x,i)=>table(x,100+i)));state.targets[0].schema.tables.sort((a,b)=>a.name.localeCompare(b.name));refresh(state);repairs++;}return JSON.stringify(state);}
  if(q.includes('INSERT INTO'))return '';
  if(q.includes('DELETE FROM')){deleted=true;return '';}
  if(q.includes('column_name ORDER BY'))return JSON.stringify(q.includes("table_name='production_material_scrap'")?headerColumns:lineColumns);
  if(q.includes("'nullable', is_nullable"))return JSON.stringify({nullable:q.includes(s.backupSchema)?'YES':'NO',type:'uuid'});
  if(q.includes("'sourceLineFk'"))return JSON.stringify(q.includes(s.backupSchema)?{pk:0,uk:0,fk:0,check:0}:{pk:2,uk:3,fk:6,check:17,sourceLineFk:0,voidedBy:0,parentSchemas:[s.tenantSchema]});
  if(q.includes('FROM pg_indexes'))return q.includes(s.backupSchema)?'0':'6';
  if(q.includes('SELECT count(*)')&&q.includes('production_material_scrap'))return dirtyShell&&restored?'1':'0';
  if(q.includes('SELECT count(*)')&&q.includes('.md_customer'))return deleted&&!restored?'0':'1';
  if(q.includes('SELECT name FROM'))return 'A151 historical customer';
  if(q.includes('SELECT to_jsonb(t)')&&q.includes('.md_customer'))return customer;
  if(q.includes('SELECT to_jsonb(t)'))return relatedDrift&&restored&&q.includes(s.tenantSchema)?JSON.stringify({unexpected:'new related full row'}):'';
  if(q.includes("username='admin'"))return actor;
  if(q.includes('SELECT clock_timestamp()'))return '2026-10-14T00:00:00Z';
  if(q.includes("'withinWindow'"))return JSON.stringify({backupId:s.backupId,tenantId:s.tenantId,actor,at:'2026-10-14T00:00:01Z',withinWindow:true});
  if(q.includes('SELECT table_count'))return '82';
  if(q.includes('sys_tenant_managed_table'))return '92';
  throw new Error('Unhandled A151 synthetic SQL '+q);
 };
 const o=ownerBase('A151',s,sql),start=o.startBackend;
 o.startBackend=async(db,purpose)=>{if(purpose==='current'){state=legacyState(s,false);if(foreignInstance)state.database.systemIdentifier='DIFFERENT';}return start(db,purpose);};
 o.manualProvider={async acquire(input){assert.equal(input.backupName,s.backupName);o.calls.push('manual-acquire');return o.handle;},async request(h,p,options){assert.equal(h,o.handle);o.calls.push(options.method+' '+p);let data;if(p==='/api/system/session')data={authenticated:true,user:{username:'admin',roleCode:'ADMIN'},tenant:{id:s.tenantId,code:s.tenantCode}};else{assert.equal(p,`/api/system/account-sets/current/backups/${s.backupName}/restore`);restored=true;data={ok:true};}return {status:200,text:JSON.stringify(data),data,bodyFinished:true};}};
 return {owner:o,repairs:()=>repairs};
}
async function a151Temporary(options,body){const f=a151Mock(options);f.owner.evidenceRoot=await fs.mkdtemp(path.join(evidence,'synthetic-a151-'));try{return await body(f);}finally{await fs.rm(f.owner.evidenceRoot,{recursive:true,force:false});}}
test('A151 connects genuine proof helper and allowlist to one historical backup restore, skips TEMP/history assertions',async()=>a151Temporary({},async({owner,repairs})=>{const r=await runA151NativeRestore(owner);assert(r.ok);assert.equal(JSON.parse(await fs.readFile(r.sourceProof.filePath,'utf8')).origin.sourceScript,'scripts/a151-native-case.mjs');assert.equal(r.F058,'limited_trial');assert.equal(r.TEMPMatrixRerun,0);assert.equal(repairs(),1);assert.deepEqual(owner.calls.slice(0,7),['createDatabase','historical:107','start:current','stop','initialize-admin','assert-redis-empty','start:restore']);assert.deepEqual(owner.calls.filter(x=>x.startsWith('POST')),['POST /api/system/account-sets/current/backups/BK-A151-A15120261014/restore']);assert(!owner.statements.some(x=>/CREATE TEMP/.test(x)));}));
test('A151 rejects copied foreign-instance historical proof before manual access',async()=>a151Temporary({foreignInstance:true},async({owner})=>{await assert.rejects(runA151NativeRestore(owner),/database\/instance identity drift/);assert(!owner.calls.includes('manual-acquire'));}));
test('A151 keeps original empty-shell assertion active after restore',async()=>a151Temporary({dirtyShell:true},async({owner})=>{await assert.rejects(runA151NativeRestore(owner),/empty V108 header semantics/);}));
test('A151 additionally rejects full stock/source row drift',async()=>a151Temporary({relatedDrift:true},async({owner})=>{await assert.rejects(runA151NativeRestore(owner),/restored stock\/source rows/);}));
test('opaque transport cannot mark a merely header-complete response accepted',()=>{assert.throws(()=>completedResponse({status:200,bodyFinished:false}),/body must complete/);});

test('A147 binds prelogin actor identity to the one initialized seed admin',async()=>{const {owner}=a147Mock();owner.initializeManualAdmin=async()=>({userId:'99999999-9999-4999-a999-999999999999',username:'admin',initializations:1});await assert.rejects(runA147NativeRestore(owner));assert(!owner.calls.includes('manual-acquire'));});
test('A147 rejects role identity drift between frozen SQL actor and opaque session',async()=>{const {owner}=a147Mock();const sql=owner.sqlSync;let pins=0;owner.sqlSync=(db,q)=>{const out=sql(db,q);if(q.includes('manual-actor-pin')&&++pins>1){const rows=JSON.parse(out);rows[0].roleId='99999999-9999-4999-a999-999999999999';return JSON.stringify(rows);}return out;};await assert.rejects(runA147NativeRestore(owner),/admin\/role\/tenant grant changed/);assert.equal(owner.calls.filter(x=>x.startsWith('POST ')).length,0);});

test('A147 preserves original current SQL+Java history/checksum assertion before manual initialization',async()=>{const {owner}=a147Mock();const sql=owner.sqlSync;owner.sqlSync=(db,q)=>{const out=sql(db,q);if(q.includes('complete-current-history')){const rows=JSON.parse(out);rows.find(x=>x.version==='106').checksum=0;return JSON.stringify(rows);}return out;};await assert.rejects(runA147NativeRestore(owner),/checksum changed/);assert(!owner.calls.includes('initialize-admin'));assert(!owner.calls.includes('manual-acquire'));});
