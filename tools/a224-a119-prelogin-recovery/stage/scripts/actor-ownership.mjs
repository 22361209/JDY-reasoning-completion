import { createHash } from 'node:crypto';
import { types } from 'node:util';
import { FRESH_RUN_ID, FRESH_OWNER, claimFreshBaseline, assertFreshScope } from './fresh-baseline.mjs';

const errors=new WeakMap(),intents=new WeakMap();
const actorKeys=['userId','username','displayName','roleCode','generation','accountSetId','accountSetCode'];
const tenant='00000000-0000-0000-0000-000000000001';
const sha=value=>createHash('sha256').update(value).digest('hex');
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const literal=value=>"'"+value.replaceAll("'","''")+"'";
function fail(code){const e=new Error(code);errors.set(e,{contractVersion:1,code,stage:'SCOPE'});throw e;}
const need=(v,c='ACTOR_OWNERSHIP_REFUSED')=>{if(!v)fail(c);};
function record(value,keys){need(value!==null&&typeof value==='object'&&!types.isProxy(value)&&!Array.isArray(value)&&Object.getPrototypeOf(value)===Object.prototype);const ownKeys=Reflect.ownKeys(value);need(ownKeys.length===keys.length&&ownKeys.every(k=>typeof k==='string'&&keys.includes(k)));return Object.fromEntries(keys.map(k=>{const d=Object.getOwnPropertyDescriptor(value,k);need(d&&d.enumerable&&Object.hasOwn(d,'value'));return[k,d.value];}));}
function actorsOnly(value){const outer=record(value,['normal','fault']),result={};for(const slot of ['normal','fault']){const a=record(outer[slot],actorKeys);need(typeof a.userId==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(a.userId),'ACTOR_OWNERSHIP_UUID');need(a.username===`r_a119_${slot}_${FRESH_RUN_ID}`&&a.displayName==='A224 '+slot&&a.roleCode==='ADMIN'&&a.generation===0&&a.accountSetId===tenant&&a.accountSetCode==='BLD-TEST','ACTOR_OWNERSHIP_SCOPE');result[slot]=Object.freeze(a);}need(result.normal.userId!==result.fault.userId,'ACTOR_OWNERSHIP_DUPLICATE');return Object.freeze(result);}
function active(plan,signal){need(!signal?.aborted,'ACTOR_OWNERSHIP_CANCELLED');const o=plan?.outcome;need(o&&['sqlUnknown','sqlPending','httpUnknown','clientUnknown','receiptUnknown','retainRequired'].every(k=>o[k]===false)&&o.httpPending===0,'ACTOR_OWNERSHIP_RETAINED');}
function retain(plan,key){if(plan?.outcome){plan.outcome.retainRequired=true;if(key)plan.outcome[key]=true;}}
function wrap(error,stage,plan){retain(plan,stage.endsWith('PUBLISH')?'receiptUnknown':undefined);const reason=errors.get(error)?.code??null;const e=new Error('ACTOR_OWNERSHIP_REJECTED');errors.set(e,{contractVersion:1,code:'ACTOR_OWNERSHIP_REJECTED',stage,reason});return e;}
export function projectActorOwnershipFailure(error){const p=errors.get(error);return p?structuredClone(p):null;}
export function buildActorOwnershipReadbackSql(input){
 const actors=actorsOnly(input),rows=['normal','fault'].map(slot=>{const a=actors[slot];return `(${literal(slot)},${literal(a.userId)}::uuid,${literal(a.username)},${literal(a.displayName)})`;}).join(',');
 const actorProjection=slot=>`(SELECT jsonb_build_object(
 'candidateCount',(SELECT count(*) FROM public.sys_user u WHERE u.id=e.id OR u.username=e.username),
 'identityCount',(SELECT count(*) FROM public.sys_user u WHERE u.id=e.id AND u.username=e.username),
 'rowShapeCount',(SELECT count(*) FROM public.sys_user u WHERE u.id=e.id AND u.username=e.username
 AND u.created_at IS NOT NULL AND u.updated_at=u.created_at
 AND u.password_hash ~ '^[{]pbkdf2-sha256-v1[}][0-9a-f]{96}$'
 AND to_jsonb(u)-ARRAY['password_hash','created_at','updated_at']::text[]=jsonb_build_object(
 'id',e.id,'username',e.username,'display_name',e.display_name,'enabled',true,'created_by',e.id,'updated_by',e.id,'version',0,
 'failed_login_count',0,'locked_until',NULL,'last_login_at',NULL,'active_session_token',NULL,'active_session_started_at',NULL,
 'last_session_replaced_at',NULL,'session_generation',0,'default_account_set_id',${literal(tenant)}::uuid)),
 'roleCount',(SELECT count(*) FROM public.sys_user_role ur WHERE ur.user_id=e.id),
 'adminRoleCount',(SELECT count(*) FROM public.sys_user_role ur JOIN public.sys_role r ON r.id=ur.role_id WHERE ur.user_id=e.id AND r.code='ADMIN' AND r.enabled),
 'grantCount',(SELECT count(*) FROM public.sys_user_account_set g WHERE g.user_id=e.id),
 'grantShapeCount',(SELECT count(*) FROM public.sys_user_account_set g WHERE g.user_id=e.id AND g.created_at IS NOT NULL AND g.updated_at=g.created_at
 AND to_jsonb(g)-ARRAY['id','created_at','updated_at']::text[]=jsonb_build_object('user_id',e.id,'account_set_id',${literal(tenant)}::uuid,'role_code','ADMIN','is_default',true,'enabled',true,'version',0,'employee_code',NULL))
 ) FROM expected e WHERE e.slot=${literal(slot)})`;
 return `BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL search_path = pg_catalog;
SET LOCAL statement_timeout = '15s';
SET LOCAL lock_timeout = '5s';
WITH expected(slot,id,username,display_name) AS (VALUES ${rows})
SELECT jsonb_build_object('contractVersion',1,'databaseMatches',current_database()='jdy_erp','roleMatches',current_user='jdy' AND session_user='jdy','readOnly',current_setting('transaction_read_only')='on',
 'totalUsers',(SELECT count(*) FROM public.sys_user),'originalSeedUsers',(SELECT count(*) FROM public.sys_user WHERE username IN ('admin','finance','warehouse')),
 'expectedUsers',(SELECT count(*) FROM public.sys_user u JOIN expected e ON u.id=e.id AND u.username=e.username),
 'fixtureUsers',(SELECT count(*) FROM public.sys_user WHERE username LIKE 'r_a119_%'),
 'unrecognizedUsers',(SELECT count(*) FROM public.sys_user u WHERE u.username NOT IN ('admin','finance','warehouse') AND NOT EXISTS(SELECT 1 FROM expected e WHERE u.id=e.id AND u.username=e.username)),
 'accountSets',(SELECT count(*) FROM public.sys_account_set),
 'expectedBaseAccountSets',(SELECT count(*) FROM public.sys_account_set WHERE id=${literal(tenant)}::uuid AND code='BLD-TEST' AND schema_name='public' AND database_name=current_database() AND enabled),
 'actors',jsonb_build_object('normal',${actorProjection('normal')},'fault',${actorProjection('fault')}));
COMMIT;
`;
}
function verifyReadback(raw){
 const p=record(raw,['contractVersion','databaseMatches','roleMatches','readOnly','totalUsers','originalSeedUsers','expectedUsers','fixtureUsers','unrecognizedUsers','accountSets','expectedBaseAccountSets','actors']);
 need(p.contractVersion===1&&p.databaseMatches===true&&p.roleMatches===true&&p.readOnly===true&&p.totalUsers===5&&p.originalSeedUsers===3&&p.expectedUsers===2&&p.fixtureUsers===2&&p.unrecognizedUsers===0&&p.accountSets===1&&p.expectedBaseAccountSets===1,'ACTOR_OWNERSHIP_READBACK_COUNTS');
 const a=record(p.actors,['normal','fault']);for(const slot of ['normal','fault']){const values=record(a[slot],['candidateCount','identityCount','rowShapeCount','roleCount','adminRoleCount','grantCount','grantShapeCount']);need(Object.values(values).every(value=>value===1),'ACTOR_OWNERSHIP_READBACK_SHAPE');}
}
export async function beginActorOwnership({plan,runtime,io,actors,baseline,writePublic,signal}={}){
 let stage='BEGIN_SCOPE';try{
  active(plan,signal);const safeActors=actorsOnly(actors);need(typeof writePublic==='function');await runtime.assertCurrentIdentity();active(plan,signal);const binding=claimFreshBaseline(baseline,{plan,runtime,signal});
  const receipt=Object.freeze({contractVersion:1,kind:'A119_ACTOR_OWNERSHIP_INTENT',runId:FRESH_RUN_ID,resourceOwner:FRESH_OWNER,state:'INTENT_BEFORE_BOOTSTRAP',binding,actors:safeActors,baselinePoint:'MIGRATION_BACKEND_REMOVED',businessRestartNoWriteProven:false,bootstrapCommitted:false});
  stage='INTENT_PUBLISH';const published=record(await writePublic('actor-ownership-intent.json',receipt),['durable']);need(published.durable===true,'ACTOR_OWNERSHIP_PUBLICATION_NOT_DURABLE');active(plan,signal);assertFreshScope(plan,runtime,binding);
  const capability=Object.freeze(Object.create(null));intents.set(capability,{plan,runtime,io,actors:safeActors,binding,signal,attempted:false});return capability;
 }catch(error){throw wrap(error,stage,plan);}
}
export async function commitActorOwnership({plan,runtime,io,actors,capability,bootstrapResult,writePublic,signal}={}){
 let stage='COMMIT_SCOPE';try{
  active(plan,signal);const c=intents.get(capability);need(c&&c.plan===plan&&c.runtime===runtime&&c.io===io&&!c.attempted,'ACTOR_OWNERSHIP_CAPABILITY');c.attempted=true;active(plan,c.signal);need(same(actorsOnly(actors),c.actors),'ACTOR_OWNERSHIP_ACTOR_DRIFT');assertFreshScope(plan,runtime,c.binding);
  const committed=record(bootstrapResult,['terminal','actorCount']);need(committed.terminal==='COMMIT'&&committed.actorCount===2,'ACTOR_OWNERSHIP_COMMIT_REQUIRED');
  stage='READBACK';const statement=buildActorOwnershipReadbackSql(c.actors);io.registerFrozenStatement({owner:'A119_UI',statement,sha256:sha(statement),privateOwnerCapability:plan.privateOwnerCapability});
  let text,raw;try{text=await runtime.pg.exec(statement);active(plan,signal);need(typeof text==='string'&&Buffer.byteLength(text)<=16384,'ACTOR_OWNERSHIP_READBACK_OUTPUT');try{raw=JSON.parse(text);}catch{fail('ACTOR_OWNERSHIP_READBACK_JSON');}verifyReadback(raw);}catch(error){if(!errors.has(error))retain(plan,'sqlUnknown');throw error;}finally{text=null;raw=null;}
  stage='FINAL_BINDING';await runtime.assertCurrentIdentity();active(plan,signal);active(plan,c.signal);assertFreshScope(plan,runtime,c.binding);
  const receipt=Object.freeze({contractVersion:1,kind:'A119_ACTOR_OWNERSHIP_COMMITTED',runId:FRESH_RUN_ID,resourceOwner:FRESH_OWNER,state:'COMMITTED_AND_READ_BACK',binding:c.binding,actors:c.actors,actorCount:2,bootstrapCommitted:true,exactReadbackVerified:true,preLoginStateVerified:true,readbackSqlSha256:sha(statement),baselinePoint:'MIGRATION_BACKEND_REMOVED',businessRestartNoWriteProven:false,credentialValuesPublished:false});
  stage='COMMIT_PUBLISH';const published=record(await writePublic('actor-ownership-committed.json',receipt),['durable']);need(published.durable===true,'ACTOR_OWNERSHIP_PUBLICATION_NOT_DURABLE');active(plan,signal);active(plan,c.signal);assertFreshScope(plan,runtime,c.binding);return receipt;
 }catch(error){throw wrap(error,stage,plan);}
}
