import {A105_RUN} from './a105-mode.mjs';
import * as nativeFS from 'node:fs/promises';
import { constants } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { types } from 'node:util';
import { validatePlan, assertA105DispatchReady } from './local-runtime.mjs';

const RUN=A105_RUN,OWNER='a224-a105-'+RUN,ROOT='/private/tmp/'+OWNER;
const attempted=new WeakSet(),errors=new WeakMap();
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const hex=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
function refuse(code){const error=new Error(code);errors.set(error,Object.freeze({code}));throw error;}
const need=(value,code)=>{if(!value)refuse(code);};
export function projectA105PgCredentialFailure(error){const proof=errors.get(error);return proof?{...proof}:null;}
function own(value,key){need(value!==null&&typeof value==='object'&&!types.isProxy(value),'A105_PG_COMMAND_SHAPE');const d=Object.getOwnPropertyDescriptor(value,key);need(d&&Object.hasOwn(d,'value'),'A105_PG_COMMAND_SHAPE');return d.value;}
function complete(r,code){need(own(r,'closed')===true&&own(r,'timedOut')===false&&own(r,'signal')===null&&own(r,'code')===code&&typeof own(r,'out')==='string'&&typeof own(r,'err')==='string'&&Buffer.byteLength(r.out)+Buffer.byteLength(r.err)<=8192,'A105_PG_COMMAND_UNKNOWN');}
function exactKeys(value,keys,code){need(value&&typeof value==='object'&&!Array.isArray(value)&&same(Object.keys(value).sort(),[...keys].sort()),code);}
const fileIdentity=st=>['dev','ino','size','mtimeMs','ctimeMs'].map(k=>st[k]);
const directoryIdentity=st=>['dev','ino','mode','uid'].map(k=>st[k]);
async function readPassword(plan,fsIO){
 need(plan.privateRoot===ROOT+'-credentials'&&plan.privateDbPasswordFile===ROOT+'-credentials/database.password','A105_PG_PRIVATE_SCOPE');
 const dir=plan.privateRoot,file=plan.privateDbPasswordFile;let dh=null,fh=null,bytes=null,delivered=false;
 try{
  const ds=await fsIO.lstat(dir);need(ds.isDirectory()&&!ds.isSymbolicLink()&&(ds.mode&0o777)===0o700&&ds.uid===process.getuid()&&await fsIO.realpath(dir)===dir,'A105_PG_PRIVATE_DIRECTORY');
  dh=await fsIO.open(dir,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);
  need(same(directoryIdentity(await dh.stat()),directoryIdentity(ds)),'A105_PG_PRIVATE_DIRECTORY');
  const st=await fsIO.lstat(file);need(st.isFile()&&!st.isSymbolicLink()&&(st.mode&0o777)===0o600&&st.uid===process.getuid()&&st.nlink===1&&st.size===44&&await fsIO.realpath(file)===file,'A105_PG_PRIVATE_FILE');
  fh=await fsIO.open(file,constants.O_RDONLY|constants.O_NOFOLLOW);need(same(fileIdentity(await fh.stat()),fileIdentity(st)),'A105_PG_PRIVATE_CHANGED');
  // The admitted file has exactly 43 base64url bytes plus one newline. Bound
  // the read even if another writer grows the file after its size was checked.
  bytes=Buffer.alloc(45);const read=await fh.read(bytes,0,45,0);
  need(read.bytesRead===44&&/^[A-Za-z0-9_-]{43}\n$/.test(bytes.subarray(0,44).toString('utf8')),'A105_PG_PRIVATE_FORMAT');
  need(same(fileIdentity(await fh.stat()),fileIdentity(st))&&same(fileIdentity(await fsIO.lstat(file)),fileIdentity(st))&&await fsIO.realpath(file)===file,'A105_PG_PRIVATE_CHANGED');
  need(same(directoryIdentity(await dh.stat()),directoryIdentity(ds))&&same(directoryIdentity(await fsIO.lstat(dir)),directoryIdentity(ds))&&await fsIO.realpath(dir)===dir,'A105_PG_PRIVATE_CHANGED');
  await fh.close();fh=null;await dh.close();dh=null;delivered=true;return bytes;
 }finally{
  const failures=[];if(fh)try{await fh.close();}catch{failures.push(1);}if(dh)try{await dh.close();}catch{failures.push(1);}
  if(!delivered||failures.length)bytes?.fill(0);if(failures.length)refuse('A105_PG_PRIVATE_CLOSE_UNKNOWN');
 }
}
const pgBridgeFormat='{"id":{{json .Id}},"image":{{json .Image}},"name":{{json .Name}},"startedAt":{{json .State.StartedAt}},"running":{{json .State.Running}},"paused":{{json .State.Paused}},"restarting":{{json .State.Restarting}},"dead":{{json .State.Dead}},"owner":{{json (index .Config.Labels "a224.owner")}},"networkMode":{{json .HostConfig.NetworkMode}},"networkCount":{{len .NetworkSettings.Networks}},{{with index .NetworkSettings.Networks "'+OWNER+'-network"}}"networkId":{{json .NetworkID}},"address":{{json .IPAddress}}{{else}}"networkId":null,"address":null{{end}}}';
const metadataSelect="SELECT json_build_object('database',current_database(),'user',current_user,'owner',(SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname=current_database()),'databaseOid',(SELECT oid::text FROM pg_database WHERE datname=current_database()),'systemIdentifier',(SELECT system_identifier::text FROM pg_control_system()),'serverVersionNumber',current_setting('server_version_num')::int,'readOnly',current_setting('transaction_read_only')='on');";
// Exactly one authenticated connection; both identity observations occur inside
// its fixed read-only transaction. The failed second connection cannot query DB.
export const a105DatabaseCredentialProofSql="BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;\nSET LOCAL search_path=pg_catalog;\nSET LOCAL statement_timeout='5s';\n"+metadataSelect+'\n'+metadataSelect+'\nCOMMIT;\n';
function databaseProof(text){
 const lines=text.trim().split('\n');need(lines.length===2,'A105_PG_POSITIVE_METADATA');let rows;try{rows=lines.map(line=>JSON.parse(line));}catch{refuse('A105_PG_POSITIVE_METADATA');}
 for(const row of rows){exactKeys(row,['database','user','owner','databaseOid','systemIdentifier','serverVersionNumber','readOnly'],'A105_PG_POSITIVE_METADATA');need(row.database==='jdy_erp'&&row.user==='jdy'&&row.owner==='jdy'&&row.readOnly===true&&typeof row.databaseOid==='string'&&/^[1-9][0-9]{0,9}$/.test(row.databaseOid)&&Number(row.databaseOid)<=4294967295&&typeof row.systemIdentifier==='string'&&/^[1-9][0-9]{0,19}$/.test(row.systemIdentifier)&&Number.isInteger(row.serverVersionNumber)&&row.serverVersionNumber>=160000&&row.serverVersionNumber<170000,'A105_PG_POSITIVE_METADATA');}
 need(same(rows[0],rows[1]),'A105_PG_DATABASE_IDENTITY_DRIFT');return rows[0];
}
export async function verifyA105DatabaseCredentials(plan,access,{fsIO=nativeFS}={}){
 let stage='SCOPE',bytes=null,password=null,wrong=null;
 try{
  validatePlan(plan);assertA105DispatchReady(plan);need(!attempted.has(plan),'A105_PG_PROOF_ONCE');attempted.add(plan);
  const {io,runtime}=access,s=runtime.state;need(s.unknown===false&&s.pending.length===0&&!s.cleanupComplete&&s.containers.length===2&&s.volumes.length===2&&s.createReceipts.length===5,'A105_PG_FRESH_SUBSTRATE');
  const pg=s.containers.filter(c=>c.role==='pg'),network=s.network,spec=plan.containers.find(c=>c.role==='pg');
  need(pg.length===1&&hex(pg[0].id)&&pg[0].name===OWNER+'-pg'&&pg[0].image===spec.image&&pg[0].labels?.['a224.owner']===OWNER&&pg[0].running===true&&pg[0].paused===false&&Number.isFinite(Date.parse(pg[0].startedAt)),'A105_PG_CONTAINER_BINDING');
  need(hex(network.id)&&network.id===plan.network.id&&network.Id===network.id&&network.Name===OWNER+'-network'&&network.Labels?.['a224.owner']===OWNER,'A105_PG_NETWORK_BINDING');
  need(s.createReceipts.every(r=>r.closed===true&&r.code===0&&hex(r.requestDigest))&&s.createReceipts.filter(r=>r.kind==='network'&&r.returnedID===network.id).length===1,'A105_PG_CREATION_BINDING');
  for(const role of ['pg','redis']){const c=s.containers.filter(c=>c.role===role);need(c.length===1&&s.createReceipts.filter(r=>r.kind==='container'&&r.returnedID===c[0].id).length===1&&s.createReceipts.filter(r=>r.kind==='volume'&&r.returnedID===OWNER+'-'+role).length===1,'A105_PG_CREATION_BINDING');}
  const binding={cid:pg[0].id,image:pg[0].image,startedAt:pg[0].startedAt,networkId:network.id,daemonId:plan.docker.daemonId};
  const active=()=>assertA105DispatchReady(plan);
  const observe=async expected=>{
   active();await runtime.assertCurrentIdentity();active();need(await io.daemonIdentity(plan.docker.socket)===binding.daemonId,'A105_PG_DAEMON_DRIFT');active();
   const observedNetwork=await io.inspect('network',binding.networkId);need(io.matchesAllocation('network',network,observedNetwork,plan),'A105_PG_NETWORK_DRIFT');active();
   const r=await io.command('docker',['--host',plan.docker.socket,'inspect','--format',pgBridgeFormat,binding.cid],{env:{PATH:plan.toolPath,LANG:'C'},timeout:10000});active();complete(r,0);need(r.err==='','A105_PG_BRIDGE_OBSERVATION');let p;try{p=JSON.parse(r.out);}catch{refuse('A105_PG_BRIDGE_OBSERVATION');}
   exactKeys(p,['id','image','name','startedAt','running','paused','restarting','dead','owner','networkMode','networkCount','networkId','address'],'A105_PG_BRIDGE_PROJECTION');
   need(p.id===binding.cid&&p.image===binding.image&&p.name==='/'+OWNER+'-pg'&&p.startedAt===binding.startedAt&&p.running===true&&p.paused===false&&p.restarting===false&&p.dead===false&&p.owner===OWNER&&p.networkMode===binding.networkId&&p.networkCount===1&&p.networkId===binding.networkId,'A105_PG_BRIDGE_BINDING');
   const parts=typeof p.address==='string'?p.address.split('.'):[];need(parts.length===4&&parts.every(x=>/^(0|[1-9][0-9]{0,2})$/.test(x)&&Number(x)<256)&&Number(parts[0])>0&&Number(parts[0])<224&&Number(parts[0])!==127,'A105_PG_BRIDGE_ROUTE');
   const observed={bridge:p,network:observedNetwork};need(expected===undefined||same(observed,expected),'A105_PG_BRIDGE_DRIFT');await runtime.assertCurrentIdentity();active();need(await io.daemonIdentity(plan.docker.socket)===binding.daemonId,'A105_PG_DAEMON_DRIFT');active();return observed;
  };
  stage='BRIDGE_BEFORE';const before=await observe();
  stage='PRIVATE_CREDENTIAL';bytes=await readPassword(plan,fsIO);active();password=bytes.subarray(0,43).toString('utf8');need(plan.privateInitialEnv?.POSTGRES_DB==='jdy_erp'&&plan.privateInitialEnv.POSTGRES_USER==='jdy'&&plan.privateInitialEnv.POSTGRES_PASSWORD===password,'A105_PG_INITIAL_PASSWORD_BINDING');
  const args=['--host',plan.docker.socket,'exec','-i','--env','PGPASSWORD','--env','PGPASSFILE=/dev/null/a224-no-password-file','--env','PGCONNECT_TIMEOUT=5','--env','PGSSLMODE=disable','--env','LC_ALL=C',binding.cid,'psql','-X','-w','-qAt','-h',before.bridge.address,'-p','5432','-U','jdy','-d','jdy_erp','-v','ON_ERROR_STOP=1'];
  const authenticate=async options=>{active();await runtime.assertCurrentIdentity();active();need(await io.daemonIdentity(plan.docker.socket)===binding.daemonId,'A105_PG_DAEMON_DRIFT');active();return io.command('docker',args,options);};
  stage='POSITIVE_AUTH';active();const positive=await authenticate({stdin:a105DatabaseCredentialProofSql,env:{PATH:plan.toolPath,LANG:'C',PGPASSWORD:password},timeout:10000});active();complete(positive,0);need(positive.err==='','A105_PG_POSITIVE_AUTH');const db=databaseProof(positive.out);const ready=plan.pgReadiness;need(ready?.cid===binding.cid&&ready.image===binding.image&&ready.startedAt===binding.startedAt&&ready.daemonId===binding.daemonId&&ready.databaseProof.database===db.database&&ready.databaseProof.user===db.user&&ready.databaseProof.owner===db.owner&&ready.databaseProof.databaseOid===db.databaseOid&&ready.databaseProof.systemIdentifier===db.systemIdentifier&&ready.databaseProof.serverVersion===db.serverVersionNumber,'A105_PG_READY_BINDING');
  wrong=randomBytes(32).toString('hex');need(wrong!==password,'A105_PG_NEGATIVE_PASSWORD');
  stage='NEGATIVE_AUTH';active();const negative=await authenticate({stdin:'SELECT 1;',env:{PATH:plan.toolPath,LANG:'C',PGPASSWORD:wrong},timeout:10000});active();complete(negative,2);
  const refusal='psql: error: connection to server at '+JSON.stringify(before.bridge.address)+', port 5432 failed: FATAL:  password authentication failed for user "jdy"';
  need(negative.out===''&&negative.err.trim()===refusal,'A105_PG_NEGATIVE_AUTH');
  password=null;wrong=null;bytes.fill(0);bytes=null;
  stage='BRIDGE_AFTER';await observe(before);
  return Object.freeze({contractVersion:1,state:'A105_DATABASE_CREDENTIALS_VERIFIED',runId:RUN,containerId:binding.cid,networkId:binding.networkId,database:db.database,user:db.user,owner:db.owner,databaseOid:db.databaseOid,systemIdentifier:db.systemIdentifier,serverVersionNumber:db.serverVersionNumber,positiveCount:1,negativeCount:1,wrongPasswordRejected:true,identityStable:true,negativeSqlstateObserved:false,rejectionClass:'PASSWORD_AUTHENTICATION_REJECTED',databaseBindingPoint:'SINGLE_POSITIVE_READONLY_CONNECTION_TWO_READS'});
 }catch(error){try{plan.a105Control.markRetain('A105_PG_CREDENTIAL_PROOF_RETAIN');}catch{}const failure=new Error('A105_PG_CREDENTIAL_PROOF_REJECTED');errors.set(failure,Object.freeze({code:'A105_PG_CREDENTIAL_PROOF_REJECTED',stage,reason:errors.get(error)?.code??'A105_PG_UNVERIFIED'}));throw failure;
 }finally{bytes?.fill(0);password=null;wrong=null;}
}
