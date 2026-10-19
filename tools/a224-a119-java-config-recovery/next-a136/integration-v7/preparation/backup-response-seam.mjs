import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {backupDigestSql,ownedBackupRestorePostimageSql} from '../stage/scripts/a136-full-cas.mjs';

const p7=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const p6=path.resolve(p7,'../integration-v6');
const digest=value=>createHash('sha256').update(value).digest('hex');
const source=async root=>readFile(root+'/stage/scripts/a136-native-adapter.mjs','utf8');
function requestMember(text){
 const begin=' async request(q){',end='return response;}';
 assert.equal(text.split(begin).length,2);const start=text.indexOf(begin)+1,finish=text.indexOf(end,start)+end.length;
 assert(finish>start);const member=text.slice(start,finish);assert(member.startsWith('async request(q){')&&member.endsWith(end));return member;
}
const oldMember=requestMember(await source(p6)),newMember=requestMember(await source(p7));
const oldGuard='if(response.data?.backup?.backupName){';
const newGuard="if(q.method==='POST'&&q.url==='/api/system/account-sets/current/backups'&&response.data?.backup?.backupName){";
assert.equal(newMember.replace(newGuard,oldGuard),oldMember);
const b={id:'00000000-0000-4000-8000-000000000001',backupName:'BK-SYNTHETIC-20261019000000',backupSchemaName:'bk_synthetic_20261019000000'};
const accountSetId='00000000-0000-4000-8000-000000000002',actorUserId='00000000-0000-4000-8000-000000000003';
const creation={id:b.id,account_set_id:accountSetId,backup_name:b.backupName,backup_schema_name:b.backupSchemaName,restored_at:null,restored_by:null};
const restored={...creation,restored_at:'2026-10-19T00:00:01Z',restored_by:actorUserId};
const fixture={restore:{accountSetId,actor:{userId:actorUserId}}};
function harness(member){
 const h={restored:false,postimageCalls:0,registerCalls:0,digestCalls:0,creationReads:0,saves:[],fixture};
 h.target={apiOrigin:'http://127.0.0.1:1'};h.lit=value=>"'"+String(value).replaceAll("'","''")+"'";
 h.manualProvider={async requestOwned(q){
  const missing=q.url.endsWith('/SYNTHETIC_MISSING/restore');
  if(!missing&&q.url.endsWith('/restore'))h.restored=true;
  return {status:missing?404:200,bodyFinished:true,data:missing?{}:{backup:{...b}},requestReceipt:{requestId:'synthetic-receipt',method:'POST',url:q.url,phaseId:'restart-read',status:missing?404:200,bodyFinished:true}};
 },async registerEvidencePaths(paths,name){assert.deepEqual(paths,[]);assert.equal(name,b.backupName);h.registerCalls++;}};
 h.sqlScalar=async statement=>{assert.equal(statement,'SELECT clock_timestamp()::text');return '2026-10-19T00:00:00Z';};
 h.sqlRawRow=async statement=>{
  if(statement.startsWith('BEGIN; LOCK TABLE public.sys_account_set_backup')){
   assert(h.restored&&statement.includes('A136_BACKUP_FOREIGN_MUTATION')&&statement.includes('A136_OWNED_RESTORE_DELTA_UNPROVEN'));h.postimageCalls++;return JSON.stringify(restored);
  }
  assert(statement.startsWith('SELECT to_jsonb(t)::text FROM public.sys_account_set_backup'));h.creationReads++;return JSON.stringify(h.restored?restored:creation);
 };
 h.sqlJson=async statement=>{
  if(statement.startsWith('SELECT json_build_object'))return {id:b.id,accountSetId,schema:b.backupSchemaName,restoredAt:h.restored?restored.restored_at:null,restoredBy:h.restored?actorUserId:null};
  assert(statement.startsWith('SELECT jsonb_build_object'));h.digestCalls++;return {syntheticCompleteDigest:true};
 };
 h.save=async value=>{h.saves.push(structuredClone(value));};
 const factory=new Function('assert','backupDigestSql','ownedBackupRestorePostimageSql','digest','h',`
  let phase='restart-read',drained=false,backupPin=null;
  const {fixture,manualProvider,sqlScalar,sqlRawRow,sqlJson,save,target,lit}=h;
  return {request:${member.replace('async request(q)','async function(q)')},peek:()=>backupPin};
 `);
 return {h,...factory(assert,backupDigestSql,ownedBackupRestorePostimageSql,digest,h)};
}
const create={phaseId:'restart-read',method:'POST',url:'/api/system/account-sets/current/backups'};
const restore={phaseId:'restart-read',method:'POST',url:create.url+'/'+encodeURIComponent(b.backupName)+'/restore'};
const missing={phaseId:'restart-read',method:'POST',url:create.url+'/SYNTHETIC_MISSING/restore'};
const old=harness(oldMember);await old.request(create);let oldRejected=false;
try{await old.request(restore);}catch(error){assert.equal(error.code,'ERR_ASSERTION');assert.equal(error.actual,restored.restored_at);assert.equal(error.expected,null);oldRejected=true;}
assert(oldRejected&&old.h.postimageCalls===1&&old.h.saves[0].kind==='A136-owned-restore-postimage'&&old.h.registerCalls===2);
const next=harness(newMember);assert.equal((await next.request(create)).status,200);const pin=next.peek(),initialDigest=pin.digest;
assert.equal(pin.expectedRaw,JSON.stringify(creation));assert.equal(next.h.registerCalls,1);assert.equal(next.h.digestCalls,1);
assert.equal((await next.request(restore)).status,200);assert.equal(next.peek(),pin);assert.equal(pin.digest,initialDigest);
assert.equal(pin.expectedRaw,JSON.stringify(restored));assert.equal(pin.restoreReceipt.requestId,'synthetic-receipt');
assert.equal(next.h.postimageCalls,1);assert.equal(next.h.registerCalls,1);assert.equal(next.h.digestCalls,1);assert.equal(next.h.creationReads,1);
const before=structuredClone(pin);assert.equal((await next.request(missing)).status,404);assert.equal(next.peek(),pin);assert.deepEqual(next.peek(),before);assert.equal(next.h.postimageCalls,1);
console.log(JSON.stringify({task:'A136_BACKUP_RESPONSE_GUARD_PURE',status:'PASS',cases:4,oldRestore200PostimageThenCreationNullRejected:oldRejected,newCreateInitializes:true,newRestorePreservesPinAndUpdatesPostimage:true,newMissing404LeavesPinUnchanged:true,actualRequestFunctionExtracted:true,actualSqlBuildersUsedAsStrings:true,privateReads:0,native:0,database:0,browser:0,originalCasesRun:0}));
