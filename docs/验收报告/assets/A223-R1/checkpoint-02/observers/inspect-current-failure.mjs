import assert from 'node:assert/strict';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {createHash,pbkdf2Sync,timingSafeEqual} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {createA58OwnedUserFixture,canonical} from '/Users/linzhenyue/Projects/JDY 推理补完/scripts/helpers/a58-owned-user-fixture.mjs';
const root='/Users/linzhenyue/Projects/JDY 推理补完',run='a47b73f9bfdf4bdbafd886dac30bb450';
const prior='/tmp/jdy-a223-r1-a58-'+run,dir='/tmp/a223-r1-current-failure-inspection-private-01';
const sha=b=>createHash('sha256').update(b).digest('hex');
const baseline=JSON.parse(await readFile('/tmp/a220-report-test-runtime-state.json'));
const intent=JSON.parse(await readFile(prior+'/0000-intent.json'));
const prepared=JSON.parse(await readFile(prior+'/0001-identity-intent.json'));
const receipt=JSON.parse(await readFile(prior+'/0004-create-http-observed.json'));
const terminal=JSON.parse(await readFile(prior+'/0005-caller-terminal-observation.json'));
const final=JSON.parse(await readFile(prior+'/0006-final-private-identity-observation.json'));
const cid='fe49138667130d145117696b7c76e5acb52471483e780e8324cd3be8c5a5c805';
const binary='/Applications/Docker.app/Contents/Resources/bin/docker',docker=['--host',`unix://${process.env.HOME}/.docker/run/docker.sock`];
const actual=JSON.parse(execFileSync(binary,[...docker,'inspect',cid]));const before=baseline.baseline.find(r=>r.id===cid);
assert.equal(actual[0].State.StartedAt,before.startedAt);assert.deepEqual(actual[0].Mounts,before.mounts);
await mkdir(dir,{mode:0o700});let i=0;const calls=[];
const sql=statement=>{
 const call={ordinal:i++,bytes:Buffer.byteLength(statement),sha256:sha(statement)};
 try{const raw=execFileSync(binary,[...docker,'exec',cid,'psql','-X','-qAt','-v','ON_ERROR_STOP=1','-U','jdy','-d','jdy_erp','-c',statement],{encoding:'utf8',stdio:['ignore','pipe','pipe'],maxBuffer:16*1024*1024});calls.push({...call,ok:true});return raw.trim();}
 catch(e){calls.push({...call,ok:false,status:e.status??null,code:e.code??null});writeFile(dir+'/'+call.ordinal+'-sql-error-private.txt',String(e.stderr||e.message),{mode:0o600});throw new Error('Read-only controlled SQL failed; private error preserved');}
};
const fixture=createA58OwnedUserFixture({sql,username:intent.username,displayName:intent.displayName,startedAt:intent.startedAt,adminId:prepared.adminId,adminUsername:prepared.adminUsername,password:intent.initialPassword,persist:async(stage,value)=>writeFile(dir+'/'+stage+'.json',JSON.stringify(value,null,2)+'\n',{flag:'wx',mode:0o600})});
const state=await fixture.inspect();const user=state.users[0];assert(user);
const passwordMatch=(pw,encoded)=>{if(!/^\{pbkdf2-sha256-v1\}[0-9a-f]{96}$/.test(encoded))return false;const b=Buffer.from(encoded.slice('{pbkdf2-sha256-v1}'.length),'hex');return timingSafeEqual(pbkdf2Sync(pw,b.subarray(0,16),600000,32,'sha256'),b.subarray(16));};
const safe={taskId:'A223-R1',kind:'read-only current failed A58 identity',checkedAt:new Date().toISOString(),runId:run,containerVerified:true,privateDirectory:dir,metadataMatchesOriginal:sha(canonical(final.metadata))===fixture.evidence().metadataSHA,currentMatchesBeforeParentClose:canonical(state)===canonical(final.current),userId:user.id,username:user.username,counts:Object.fromEntries(['users','roles','grants','logs','scopes'].map(k=>[k,state[k].length])),referenceTableCount:Object.keys(state.references).length,externalReferences:Object.values(state.references).reduce((n,rs)=>n+rs.length,0),initialCredentialMatches:passwordMatch(intent.initialPassword,user.password_hash),resetCredentialMatches:passwordMatch(intent.resetPassword,user.password_hash),version:user.version,generation:user.session_generation,activeSessionAbsent:user.active_session_token===null&&user.active_session_started_at===null,ordinaryUserEverLoggedIn:false,knownCreateReceiptComplete:receipt.event.settled&&receipt.event.status===200&&receipt.event.usernameMatches&&receipt.event.passwordMatches&&receipt.event.roleMatches,callersClosed:terminal.browserClosed&&!terminal.unknownWrite&&!terminal.closureFailed&&terminal.requests.every(r=>r.settled),logs:state.logs.map(r=>({id:r.id,action:r.action_code,success:r.success,actorId:r.operated_by,targetId:r.target_id,actorIsRecordedCreator:r.operated_by===prepared.adminId&&r.actor_username===prepared.adminUsername})),createdByNull:user.created_by===null,updatedByNull:user.updated_by===null,queries:calls,deleted:false,ownershipAccepted:false,boundary:'Read-only fresh complete graph plus actual durable HTTP and caller evidence. No prefix recovery, no retrospective receipt invented, no raw private values published.'};
await writeFile('/tmp/a223-r1-current-failure-inspection-safe-01.json',JSON.stringify(safe,null,2)+'\n',{flag:'wx',mode:0o600});console.log(JSON.stringify(safe));
