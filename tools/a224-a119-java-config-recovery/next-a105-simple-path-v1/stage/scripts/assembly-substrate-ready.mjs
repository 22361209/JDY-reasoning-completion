import assert from 'node:assert/strict';
import {parseDockerInspect,exactContainerIdentity} from './local-runtime.mjs';
export const assemblyReadinessPolicy=Object.freeze({pgDeadlineMs:60000,redisDeadlineMs:30000,probeTimeoutMs:2000,intervalMs:250});
export const assemblyDatabaseProofSql="SELECT json_build_object('database',current_database(),'user',current_user,'owner',(SELECT r.rolname FROM pg_database d JOIN pg_roles r ON r.oid=d.datdba WHERE d.datname=current_database()),'databaseOid',(SELECT oid::text FROM pg_database WHERE datname=current_database()),'serverPort',inet_server_port(),'serverVersion',current_setting('server_version_num')::int,'systemIdentifier',(SELECT system_identifier::text FROM pg_control_system()));";
const fail=code=>{throw Object.assign(Error(code),{code});};
export function assertAssemblyDatabaseProof(proof,plan,pinned){
 assert.deepEqual(Object.keys(proof).sort(),['database','databaseOid','owner','serverPort','serverVersion','systemIdentifier','user']);
 assert(proof.database===plan.pg.database&&proof.user===plan.pg.user&&proof.owner===plan.pg.user&&proof.serverPort===5432&&Number.isInteger(proof.serverVersion)&&proof.serverVersion>=160000&&proof.serverVersion<170000&&/^\d{1,20}$/.test(proof.systemIdentifier)&&/^\d+$/.test(proof.databaseOid),'ASSEMBLY_PG_DATABASE_BINDING');
 if(pinned)assert.deepEqual(proof,pinned.databaseProof,'ASSEMBLY_PG_DATABASE_REPLACED');return proof;
}
// Only these three admitted isolated assemblies consume this readiness boundary.
// TCP is mandatory: initdb's temporary Unix-domain server can never satisfy it.
export async function waitAssemblySubstrate({plan,io,runtime,signal,now=Date.now,pause=ms=>new Promise(r=>setTimeout(r,ms))}){
 assert(plan.task==='A105');assert.deepEqual(plan.readiness,assemblyReadinessPolicy);const active=()=>{plan.a105Control.assertActive();if(signal?.aborted)fail('ASSEMBLY_SUBSTRATE_CANCELLED');};
 const identities=runtime.state.containers;let role='pg',attempts=0;
 const observe=async(c,command)=>{const d=await command(['info','--format','{{.ID}}']);assert(d.code===0&&d.out.trim()===plan.docker.daemonId,'ASSEMBLY_READY_DAEMON_CHANGED');const r=await command(['inspect',c.id]);assert(r.code===0&&exactContainerIdentity(c,parseDockerInspect(r.out)),'ASSEMBLY_READY_CONTAINER_CHANGED');};
 try{for(role of ['pg','redis']){
  attempts=0;const c=identities.find(x=>x.role===role),spec=plan.containers.find(x=>x.role===role),deadline=now()+(role==='pg'?plan.readiness.pgDeadlineMs:plan.readiness.redisDeadlineMs);
  assert(c&&c.running&&!c.paused&&c.image===spec.image&&/^[a-f0-9]{64}$/.test(c.id)&&Date.parse(c.startedAt)>0&&c.mounts.some(m=>m.type==='volume'&&m.name===plan.owner+'-'+role&&m.rw===true),'ASSEMBLY_READY_OWNER_REQUIRED');
  const command=async(args,{stdin='',password=false}={})=>{active();const remaining=deadline-now();if(remaining<=0)fail('ASSEMBLY_SUBSTRATE_TIMEOUT');const r=await io.command('docker',['--host',plan.docker.socket,...args],{stdin,env:{PATH:plan.toolPath,LANG:'C',...(password?{PGPASSWORD:plan.privateInitialEnv.POSTGRES_PASSWORD}:{})},timeout:Math.min(plan.readiness.probeTimeoutMs,remaining)});active();assert(r?.closed===true&&!r.timedOut,'ASSEMBLY_READY_PROBE_NOT_CLOSED');return r;};
  await io.persist({kind:'ASSEMBLY_SUBSTRATE_READY',role,state:'WAITING',deadlineMs:deadline-now()});
  for(;;){active();attempts++;await observe(c,command);const r=role==='pg'?await command(['exec','-i','--env','PGPASSWORD',c.id,'psql','-X','-w','-h','127.0.0.1','-p','5432','-U',plan.pg.user,'-d',plan.pg.database,'-v','ON_ERROR_STOP=1','-tAq'],{stdin:assemblyDatabaseProofSql,password:true}):await command(['exec',c.id,'redis-cli','-h','127.0.0.1','-p','6379','-n','0','--raw','PING']);
   if(r.code!==0){const prefix='psql: error: connection to server at "127.0.0.1", port 5432 failed: ',err=r.err.trim();const retry=role==='pg'&&(r.code===1||r.code===2)&&r.out.trim()===''&&[prefix+'Connection refused',prefix+'Connection refused\n\tIs the server running on that host and accepting TCP/IP connections?',prefix+'FATAL:  the database system is starting up'].includes(err)||role==='redis'&&r.code===1&&r.out.trim()===''&&err==='Could not connect to Redis at 127.0.0.1:6379: Connection refused';assert(retry,'ASSEMBLY_READY_UNEXPECTED_PROBE_FAILURE');const remaining=deadline-now();if(remaining<=0)fail('ASSEMBLY_SUBSTRATE_TIMEOUT');await pause(Math.min(plan.readiness.intervalMs,remaining));continue;}
   assert(r.err.trim()==='','ASSEMBLY_READY_PROBE_STDERR');
   if(role==='pg'){const proof=assertAssemblyDatabaseProof(JSON.parse(r.out.trim()),plan);const control=await command(['exec',c.id,'pg_controldata','-D','/var/lib/postgresql/data']);assert(control.code===0&&control.err.trim()==='','ASSEMBLY_PG_CONTROL_FAILED');const ids=[...control.out.matchAll(/^Database system identifier:\s+(\d{1,20})\s*$/gm)];assert(ids.length===1&&ids[0][1]===proof.systemIdentifier,'ASSEMBLY_PG_SYSTEM_ID_MISMATCH');await observe(c,command);plan.pgReadiness={cid:c.id,image:c.image,startedAt:c.startedAt,daemonId:plan.docker.daemonId,databaseProof:proof};}
   else{assert.equal(r.out.trim(),'PONG','ASSEMBLY_REDIS_PING_REQUIRED');await observe(c,command);}
   active();if(now()>=deadline)fail('ASSEMBLY_SUBSTRATE_TIMEOUT');await io.persist({kind:'ASSEMBLY_SUBSTRATE_READY',role,state:'READY',attempts,...(role==='pg'?plan.pgReadiness:{cid:c.id,startedAt:c.startedAt})});break;
  }
 }return {postgres:plan.pgReadiness,redisReady:true};
 }catch(error){const code=['ASSEMBLY_SUBSTRATE_TIMEOUT','ASSEMBLY_SUBSTRATE_CANCELLED'].includes(error.code)?error.code:'ASSEMBLY_SUBSTRATE_IDENTITY_OR_PROBE_UNKNOWN';if(code.endsWith('UNKNOWN'))runtime.state.unknown=true;await io.persist({kind:'ASSEMBLY_SUBSTRATE_READY',role,state:'FAILED',code,attempts,retainData:runtime.state.unknown===true});throw Object.assign(Error(code),{code});}
}
