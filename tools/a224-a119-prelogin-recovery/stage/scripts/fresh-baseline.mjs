import { createHash, randomBytes } from 'node:crypto';
import { types } from 'node:util';
import { retainedDbProbeSql, buildRetainedDataProbe, validateRetainedDbEvidence, projectRetainedDbFailure, RETAINED_CREDENTIAL_ROWS_KEY, EXPECTED_MANIFEST_SHA256, EXPECTED_SEED_SHA256 } from './retained-db-contract.mjs';
import { verifySeedCredentials, projectSeedCredentialFailure } from './seed-credential-verifier.mjs';

export const FRESH_RUN_ID = 'f1454aea9d484aeea2479ac98adc1052';
export const FRESH_OWNER = 'a224-a119_ui-' + FRESH_RUN_ID;
// The bounded observation excludes Config.Env and every mount/credential field.
const pgBridgeFormat = '{"id":{{json .Id}},"image":{{json .Image}},"name":{{json .Name}},"startedAt":{{json .State.StartedAt}},"running":{{json .State.Running}},"paused":{{json .State.Paused}},"restarting":{{json .State.Restarting}},"dead":{{json .State.Dead}},"owner":{{json (index .Config.Labels "a224.owner")}},"networkMode":{{json .HostConfig.NetworkMode}},"networkCount":{{len .NetworkSettings.Networks}},{{with index .NetworkSettings.Networks "'+FRESH_OWNER+'-network"}}"networkId":{{json .NetworkID}},"address":{{json .IPAddress}}{{else}}"networkId":null,"address":null{{end}}}';
const errors = new WeakMap(), capabilities = new WeakMap(), attempted = new WeakSet();
const sha = value => createHash('sha256').update(value).digest('hex');
const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);
const hexId = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
function fail(code) { const error = new Error(code); errors.set(error,{contractVersion:1,code,stage:'SCOPE'}); throw error; }
const need = (value,code='FRESH_BASELINE_SCOPE_REFUSED') => { if(!value) fail(code); };
function own(value,key) { need(value!==null && typeof value==='object' && !types.isProxy(value)); const d=Object.getOwnPropertyDescriptor(value,key); need(d && Object.hasOwn(d,'value')); return d.value; }
function clean(plan,signal) {
 need(!signal?.aborted,'FRESH_BASELINE_CANCELLED');
 const o=plan.outcome;need(o && ['sqlUnknown','sqlPending','httpUnknown','clientUnknown','receiptUnknown','retainRequired'].every(k=>o[k]===false) && o.httpPending===0,'FRESH_BASELINE_OUTCOME_RETAINED');
}
function retain(plan,key) { if(plan?.outcome && typeof plan.outcome==='object'){plan.outcome.retainRequired=true;if(key)plan.outcome[key]=true;} }
// This is a binding check, never an admission or a resource adoption capability.
export function assertFreshScope(plan,runtime,expected) {
 need(plan?.task==='A119_UI' && plan.runId===FRESH_RUN_ID && plan.owner===FRESH_OWNER && plan.runDir==='/private/tmp/'+FRESH_OWNER);
 need(same(plan.ports,{pg:54277,redis:63277,backend:18277,frontend:15277}));
 need(plan.pg?.user==='jdy' && plan.pg.database==='jdy_erp' && plan.pg.jdbcUrl===`jdbc:postgresql://${FRESH_OWNER}-pg:5432/jdy_erp`);
 need(plan.redis?.host===FRESH_OWNER+'-redis' && plan.redis.port===6379 && plan.redis.database===0);
 const s=runtime?.state;need(s && s.unknown===false && s.cleanupComplete===false && Array.isArray(s.pending) && s.pending.length===0 && !s.adoption);
 need(Array.isArray(s.containers)&&s.containers.length===2 && Array.isArray(s.volumes)&&s.volumes.length===2 && s.network?.Name===FRESH_OWNER+'-network' && hexId(s.network.id) && s.network.Labels?.['a224.owner']===FRESH_OWNER);
 const c={}; for(const role of ['pg','redis']){const rows=s.containers.filter(x=>x.role===role),volumes=s.volumes.filter(x=>x.role===role);need(rows.length===1&&volumes.length===1);c[role]=rows[0];need(hexId(c[role].id)&&c[role].name===FRESH_OWNER+'-'+role&&c[role].labels?.['a224.owner']===FRESH_OWNER&&c[role].running===true&&c[role].paused===false&&typeof c[role].startedAt==='string'&&Number.isFinite(Date.parse(c[role].startedAt)));need(volumes[0].Name===FRESH_OWNER+'-'+role&&volumes[0].Labels?.['a224.owner']===FRESH_OWNER);}
 need(Array.isArray(s.createReceipts)&&s.createReceipts.length===5&&s.createReceipts.every(r=>r.closed===true&&r.code===0&&hexId(r.requestDigest)),'FRESH_BASELINE_CREATION_RECEIPTS');
 need(s.createReceipts.filter(r=>r.kind==='network'&&r.returnedID===s.network.id).length===1,'FRESH_BASELINE_CREATION_RECEIPTS');
 for(const role of ['pg','redis'])for(const [kind,id]of [['container',c[role].id],['volume',FRESH_OWNER+'-'+role]])need(s.createReceipts.filter(r=>r.kind===kind&&r.returnedID===id).length===1,'FRESH_BASELINE_CREATION_RECEIPTS');
 need(c.pg.id!==c.redis.id && plan.pgReadiness?.cid===c.pg.id && plan.pgReadiness.startedAt===c.pg.startedAt && plan.pgReadiness.image===c.pg.image && plan.pgReadiness.daemonId===plan.docker?.daemonId);
 const db=plan.pgReadiness.databaseProof;need(db?.database==='jdy_erp'&&db.user==='jdy'&&db.owner==='jdy'&&db.serverPort===5432&&Number.isInteger(db.serverVersion)&&db.serverVersion>=160000&&db.serverVersion<170000&&typeof db.databaseOid==='string'&&/^\d{1,20}$/.test(db.databaseOid)&&typeof db.systemIdentifier==='string'&&/^\d{1,20}$/.test(db.systemIdentifier));
 const binding={runId:FRESH_RUN_ID,resourceOwner:FRESH_OWNER,daemonId:plan.docker.daemonId,pgContainerId:c.pg.id,pgStartedAt:c.pg.startedAt,pgImage:c.pg.image,redisContainerId:c.redis.id,redisStartedAt:c.redis.startedAt,redisImage:c.redis.image,networkId:s.network.id,pgVolume:FRESH_OWNER+'-pg',redisVolume:FRESH_OWNER+'-redis',databaseOid:db.databaseOid,systemIdentifier:db.systemIdentifier};
 need(!expected||same(binding,expected),'FRESH_BASELINE_BINDING_DRIFT');return Object.freeze(binding);
}
function migrationRemoved(backend){const e=backend?.evidence();need(e&&e.pending===false&&e.current===null&&e.unknown===false&&e.phases===1&&e.creationAttempted===true&&e.verificationFailure===null&&e.createReceipt?.closed===true&&e.createReceipt.code===0&&hexId(e.createReceipt.returnedID),'FRESH_BASELINE_MIGRATION_BACKEND_NOT_REMOVED');}
export function projectFreshBaselineFailure(error){const value=errors.get(error);return value?structuredClone(value):null;}
export function assertFreshBaseline(capability,{plan}){
 const c=capabilities.get(capability);need(c&&c.plan===plan&&!c.claimed,'FRESH_BASELINE_CAPABILITY_REFUSED');clean(plan,c.signal);assertFreshScope(plan,c.runtime,c.binding);return c.proof;
}
export function claimFreshBaseline(capability,{plan,runtime,signal}){
 const c=capabilities.get(capability);need(c&&c.plan===plan&&c.runtime===runtime&&!c.claimed,'FRESH_BASELINE_CAPABILITY_REFUSED');clean(plan,signal);clean(plan,c.signal);assertFreshScope(plan,runtime,c.binding);c.claimed=true;return c.binding;
}
export async function verifyFreshBaseline({plan,runtime,io,backend,writePublic,signal,fsIO}={}){
 let stage='SCOPE',raw=null,data=null;
 try{
  clean(plan,signal);need(!attempted.has(plan),'FRESH_BASELINE_ONCE');attempted.add(plan);const binding=assertFreshScope(plan,runtime);migrationRemoved(backend);need(typeof writePublic==='function');
  const observePgBridge=async expected=>{
   clean(plan,signal);await runtime.assertCurrentIdentity();clean(plan,signal);assertFreshScope(plan,runtime,binding);migrationRemoved(backend);
   const r=await io.command('docker',['--host',plan.docker.socket,'inspect','--format',pgBridgeFormat,binding.pgContainerId],{env:{PATH:plan.toolPath,LANG:'C'},timeout:10000});
   clean(plan,signal);need(own(r,'closed')===true&&own(r,'timedOut')===false&&own(r,'code')===0&&own(r,'signal')===null&&own(r,'err')===''&&typeof own(r,'out')==='string'&&Buffer.byteLength(r.out)<=4096,'FRESH_BASELINE_BRIDGE_OBSERVATION');
   let p;try{p=JSON.parse(r.out);}catch{fail('FRESH_BASELINE_BRIDGE_OBSERVATION');}
   need(p!==null&&typeof p==='object'&&!Array.isArray(p)&&same(Object.keys(p).sort(),['id','image','name','startedAt','running','paused','restarting','dead','owner','networkMode','networkCount','networkId','address'].sort()),'FRESH_BASELINE_BRIDGE_PROJECTION');
   need(p.id===binding.pgContainerId&&p.image===binding.pgImage&&p.name==='/'+FRESH_OWNER+'-pg'&&p.startedAt===binding.pgStartedAt&&p.running===true&&p.paused===false&&p.restarting===false&&p.dead===false&&p.owner===FRESH_OWNER&&p.networkMode===binding.networkId&&p.networkCount===1&&p.networkId===binding.networkId,'FRESH_BASELINE_BRIDGE_IDENTITY');
   const parts=typeof p.address==='string'?p.address.split('.'):[];need(parts.length===4&&parts.every(v=>/^(0|[1-9][0-9]{0,2})$/.test(v)&&Number(v)<256)&&Number(parts[0])>0&&Number(parts[0])<224&&Number(parts[0])!==127,'FRESH_BASELINE_BRIDGE_ROUTE');need(expected===undefined||p.address===expected,'FRESH_BASELINE_BRIDGE_DRIFT');
   await runtime.assertCurrentIdentity();clean(plan,signal);assertFreshScope(plan,runtime,binding);migrationRemoved(backend);return p.address;
  };
  stage='BRIDGE_BEFORE';const bridgeAddress=await observePgBridge();
  const databaseProofSql="SELECT json_build_object('database',current_database(),'user',current_user,'owner',(SELECT r.rolname FROM pg_database d JOIN pg_roles r ON r.oid=d.datdba WHERE d.datname=current_database()),'databaseOid',(SELECT oid::text FROM pg_database WHERE datname=current_database()),'serverPort',inet_server_port(),'serverVersion',current_setting('server_version_num')::int,'systemIdentifier',(SELECT system_identifier::text FROM pg_control_system()));";
  const authArgs=['--host',plan.docker.socket,'exec','-i','--env','PGPASSWORD','--env','PGCONNECT_TIMEOUT=5','--env','PGSSLMODE=disable','--env','LC_ALL=C',binding.pgContainerId,'psql','-X','-w','-qAt','-h',bridgeAddress,'-p','5432','-U','jdy','-d','jdy_erp','-v','ON_ERROR_STOP=1'];
  let password=plan.privateInitialEnv?.POSTGRES_PASSWORD,wrong=randomBytes(32).toString('hex');
  try{
   need(typeof password==='string'&&/^[A-Za-z0-9_-]{43}$/.test(password)&&wrong!==password,'FRESH_BASELINE_CREDENTIAL_SCOPE');
   stage='POSITIVE_AUTH';await runtime.assertCurrentIdentity();const positive=await io.command('docker',authArgs,{stdin:databaseProofSql,env:{PATH:plan.toolPath,LANG:'C',PGPASSWORD:password},timeout:10000});
   need(own(positive,'closed')===true&&own(positive,'timedOut')===false&&own(positive,'code')===0&&own(positive,'signal')===null&&own(positive,'err')===''&&typeof own(positive,'out')==='string'&&Buffer.byteLength(positive.out)<=4096,'FRESH_BASELINE_POSITIVE_AUTH');
   let parsed;try{parsed=JSON.parse(positive.out);}catch{fail('FRESH_BASELINE_POSITIVE_AUTH');}need(same(parsed,plan.pgReadiness.databaseProof),'FRESH_BASELINE_DATABASE_DRIFT');clean(plan,signal);
   stage='NEGATIVE_AUTH';const negative=await io.command('docker',authArgs,{stdin:'SELECT 1;',env:{PATH:plan.toolPath,LANG:'C',PGPASSWORD:wrong},timeout:10000});
   const refusal='psql: error: connection to server at '+JSON.stringify(bridgeAddress)+', port 5432 failed: FATAL:  password authentication failed for user "jdy"';
   need(own(negative,'closed')===true&&own(negative,'timedOut')===false&&own(negative,'code')===2&&own(negative,'signal')===null&&own(negative,'out')===''&&typeof own(negative,'err')==='string'&&negative.err.trim()===refusal,'FRESH_BASELINE_NEGATIVE_AUTH');clean(plan,signal);
  }finally{password=null;wrong=null;}
  const sql=async(statement)=>{clean(plan,signal);assertFreshScope(plan,runtime,binding);migrationRemoved(backend);io.registerFrozenStatement({owner:'A119_UI',statement,sha256:sha(statement),privateOwnerCapability:plan.privateOwnerCapability});let text;try{text=await runtime.pg.exec(statement);clean(plan,signal);need(typeof text==='string'&&Buffer.byteLength(text)<=1024*1024,'FRESH_BASELINE_SQL_OUTPUT');return JSON.parse(text);}catch(error){retain(plan,'sqlUnknown');throw error;}finally{text=null;}};
  stage='METADATA_BEFORE';const metadata=await sql(retainedDbProbeSql);
  stage='BUILD_DATA_PROBE';const probe=buildRetainedDataProbe(metadata);need(probe!==null&&probe.key==='complete'&&typeof probe.sql==='string','FRESH_BASELINE_COMPLETE_REQUIRED');
  stage='COMPLETE_SEED';raw=await sql(probe.sql);need(raw!==null&&typeof raw==='object'&&!Array.isArray(raw)&&!types.isProxy(raw),'FRESH_BASELINE_DATA_SHAPE');
  const descriptors=Object.getOwnPropertyDescriptors(raw),keys=Reflect.ownKeys(descriptors);need(keys.every(k=>typeof k==='string'&&Object.hasOwn(descriptors[k],'value'))&&Object.hasOwn(descriptors,RETAINED_CREDENTIAL_ROWS_KEY)&&!['seedCredentialMismatchCount','seedCredentialFormatValidCount','seedCredentialVerifiedCount'].some(k=>Object.hasOwn(descriptors,k)),'FRESH_BASELINE_DATA_SHAPE');
  stage='SEED_CREDENTIALS';const verified=await verifySeedCredentials(descriptors[RETAINED_CREDENTIAL_ROWS_KEY].value,{fsIO});clean(plan,signal);
  data=Object.assign(Object.fromEntries(keys.filter(k=>k!==RETAINED_CREDENTIAL_ROWS_KEY).map(k=>[k,descriptors[k].value])),verified.counts);raw=null;
  stage='VALIDATE_EVIDENCE';const database=validateRetainedDbEvidence({metadata,data});need(database.state==='COMPLETE_SEED_ONLY','FRESH_BASELINE_COMPLETE_REQUIRED');data=null;
  stage='METADATA_AFTER';need(same(await sql(retainedDbProbeSql),metadata),'FRESH_BASELINE_METADATA_DRIFT');
  stage='REDIS_EMPTY';await runtime.assertCurrentIdentity();assertFreshScope(plan,runtime,binding);clean(plan,signal);
  const redis=await io.command('docker',['--host',plan.docker.socket,'exec',binding.redisContainerId,'redis-cli','--raw','INFO','keyspace'],{env:{PATH:plan.toolPath,LANG:'C'},timeout:10000});
  need(own(redis,'closed')===true&&own(redis,'timedOut')===false&&own(redis,'code')===0&&own(redis,'signal')===null&&own(redis,'err')===''&&typeof own(redis,'out')==='string'&&Buffer.byteLength(redis.out)<=4096&&redis.out.replaceAll('\r','').split('\n').every(line=>line===''||line==='# Keyspace'),'FRESH_BASELINE_REDIS_NOT_EMPTY');
  stage='FINAL_BINDING';await runtime.assertCurrentIdentity();io.assertDatabaseBindingSync(binding.pgContainerId);clean(plan,signal);assertFreshScope(plan,runtime,binding);migrationRemoved(backend);
  stage='BRIDGE_AFTER';await observePgBridge(bridgeAddress);
  const proof=Object.freeze({contractVersion:1,kind:'A119_FRESH_BASELINE',runId:FRESH_RUN_ID,resourceOwner:FRESH_OWNER,state:'COMPLETE_SEED_ONLY',baselinePoint:'MIGRATION_BACKEND_REMOVED',businessRestartNoWriteProven:false,authenticationRoute:'BOUND_CONTAINER_BRIDGE',bridgeBindingBeforeAfterVerified:true,positivePasswordBindingVerified:true,negativePasswordAuthentication:'PASSWORD_AUTHENTICATION_REJECTED',negativeAuthenticationExitCode:2,negativeSqlstateObserved:false,databaseBindingAfterVerified:true,creationReceiptsVerified:true,flywayCount:129,tableCount:105,functionCount:4,seedTableCount:21,businessTableCount:83,sequenceCount:7,seedUsers:3,seedCredentialMismatchCount:database.seedCredentialMismatchCount,seedCredentialFormatValidCount:database.seedCredentialFormatValidCount,seedCredentialVerifiedCount:database.seedCredentialVerifiedCount,businessRows:0,migrationSeedInventoryBalances:3,migrationSeedSafetySettings:2,foreignClients:0,preparedTransactions:0,redisEmpty:true,manifestSha256:EXPECTED_MANIFEST_SHA256,seedTemplateSha256:EXPECTED_SEED_SHA256});
  stage='PUBLISH';const published=await writePublic('fresh-baseline.json',proof);need(own(published,'durable')===true,'FRESH_BASELINE_PUBLICATION_NOT_DURABLE');clean(plan,signal);assertFreshScope(plan,runtime,binding);
  const capability=Object.freeze(Object.create(null));capabilities.set(capability,{plan,runtime,binding,claimed:false,proof,signal});return {capability,proof};
 }catch(error){retain(plan,stage==='PUBLISH'?'receiptUnknown':undefined);const db=projectRetainedDbFailure(error),credential=projectSeedCredentialFailure(error),ownError=errors.get(error);const wrapped=new Error('FRESH_BASELINE_REJECTED');errors.set(wrapped,{contractVersion:1,code:'FRESH_BASELINE_REJECTED',stage,reason:ownError?.code??null,dbContract:db,seedCredential:credential});throw wrapped;
 }finally{raw=null;data=null;}
}
