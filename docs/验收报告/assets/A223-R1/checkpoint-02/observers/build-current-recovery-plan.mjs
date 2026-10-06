import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
const root='/Users/linzhenyue/Projects/JDY 推理补完';
const sha=b=>createHash('sha256').update(b).digest('hex');
const source=await readFile(root+'/scripts/helpers/a58-owned-user-fixture.mjs','utf8');
const needle='return { inspect, recordObservation, prepare, adoptCreation, capture, cleanup, snapshot, evidence:';
assert.equal(source.split(needle).length,2);
const derived=source.replace(needle,'return { recoverySql: cleanupUserSql, recoverySnapshotSql: identitySnapshotSql, recoveryLocksSql: lockTablesSql, recoveryMetadataCasSql: metadataCasSql, inspect, recordObservation, prepare, adoptCreation, capture, cleanup, snapshot, evidence:');
const derivedPath='/tmp/a223-r1-current-recovery-derived-helper.mjs';
await writeFile(derivedPath,derived,{flag:'wx',mode:0o600});
const {createA58OwnedUserFixture,canonical}=await import(pathToFileURL(derivedPath));
const raw=await readFile('/tmp/a223-r1-current-failure-inspection-private-01/read-only-existing-identity.json');
const {metadata,current}=JSON.parse(raw);
const id='f2bfcd05-f3d6-4bd4-8304-44b7b44cad54',username='a58_a47b73f9bfdf4bdbafd886dac30bb450';
assert.equal(current.users.length,1);assert.equal(current.users[0].id,id);assert.equal(current.users[0].username,username);
assert.deepEqual(['users','roles','grants','logs','scopes'].map(k=>current[k].length),[1,1,1,0,0]);
assert(Object.values(current.references).every(r=>r.length===0));
assert.equal(metadata.markerTables.length,105);
const fixture=createA58OwnedUserFixture({username,sql:()=>{throw new Error('generation must not run SQL');}});
const target={metadata,username,userId:id,grantIds:current.grants.map(r=>r.id),logIds:current.logs.map(r=>r.id),scopeTokens:[]};
const lit=x=>"'"+String(x).replaceAll("'","''")+"'";
const ident=x=>{assert(/^[a-z][a-z0-9_]{0,62}$/.test(x));return '"'+x+'"';};
const exclusions={sys_user:`id=${lit(id)}::uuid`,sys_user_role:`user_id=${lit(id)}::uuid AND role_id=${lit(current.roles[0].role_id)}::uuid`,sys_user_account_set:`id=${lit(current.grants[0].id)}::uuid`,sys_operation_log:current.logs.length?`id IN (${current.logs.map(r=>lit(r.id)+'::uuid').join(',')})`:'false',sys_session_account_scope:'false'};
const protectedQuery=`SELECT jsonb_object_agg(d.name,d.facts) FROM (VALUES ${metadata.markerTables.map(t=>`(${lit(t.schema+'.'+t.table)},(SELECT jsonb_build_object('count',count(*),'digest',md5(COALESCE(string_agg(to_jsonb(r)::text,E'\\n' ORDER BY to_jsonb(r)::text),''))) FROM ${ident(t.schema)}.${ident(t.table)} r WHERE ${t.schema==='public'&&exclusions[t.table]?`(${exclusions[t.table]}) IS NOT TRUE`:'true'}))`).join(',')}) d(name,facts)`;
const snapshotQuery=fixture.recoverySnapshotSql(target);
const locks=fixture.recoveryLocksSql(metadata),metadataCas=fixture.recoveryMetadataCasSql(metadata);
const freshQuery=`BEGIN; SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='30s'; ${locks} DO $r$ BEGIN ${metadataCas} END $r$; ${snapshotQuery}; COMMIT;`;
function cleanupSQL(snapshot){
 let text=fixture.recoverySql(snapshot,target);
 text=text.replace('DECLARE deleted_count bigint; BEGIN','DECLARE deleted_count bigint; protected_before jsonb; BEGIN');
 text=text.replace('      DELETE FROM public.sys_operation_log',`      protected_before := (${protectedQuery});\n      DELETE FROM public.sys_operation_log`);
 text=text.replace('    END $a58_cleanup$; COMMIT;',`      IF (${protectedQuery}) IS DISTINCT FROM protected_before THEN RAISE EXCEPTION 'A223 original protected rows changed'; END IF;\n      IF (${snapshotQuery}) IS DISTINCT FROM ${lit(JSON.stringify({...current,users:[],roles:[],grants:[],logs:[],scopes:[]}))}::jsonb THEN RAISE EXCEPTION 'A223 exact identity residue remains'; END IF;\n    END $a58_cleanup$; COMMIT;`);
 assert(text.includes('protected_before :='));assert(text.includes('original protected rows changed'));assert(text.includes('exact identity residue remains'));
 return text;
}
const commit=cleanupSQL(current);
const wrong=cleanupSQL({...current,users:[{...current.users[0],version:current.users[0].version+1}]});
const rollback=commit.replace(/COMMIT;$/,'ROLLBACK;');
const privateDir='/tmp/a223-r1-current-recovery-plan-private-01';await mkdir(privateDir,{mode:0o700});
const queries={fresh:freshQuery,protected:protectedQuery,after:snapshotQuery,wrong,rollback,commit};
for(const [name,text] of Object.entries(queries))await writeFile(privateDir+'/'+name+'.sql',text+'\n',{flag:'wx',mode:0o600});
await writeFile(privateDir+'/snapshot.json',JSON.stringify({metadata,current,target},null,2)+'\n',{flag:'wx',mode:0o600});
const safe={taskId:'A223-R1',kind:'concrete current failed A58 recovery plan; NOT EXECUTED',createdAt:new Date().toISOString(),sourceHelperSha256:sha(source),derivedHelperSha256:sha(derived),derivation:'Only expose existing pure SQL builders for a root-controlled temporary plan; no origin adoption or receipt is created.',originReviewSha256:sha(await readFile('/tmp/a223-r1-current-ownership-review.md')),originalPlanSha256:sha(await readFile('/tmp/a223-r1-current-ownership-plan-safe.json')),privateDir,
 target:{id,username,counts:{users:1,userRoleAssociations:1,grants:1,logs:0,scopes:0},logIds:target.logIds,grantIds:target.grantIds,roleId:current.roles[0].role_id},
 snapshotSha256:sha(canonical(current)),metadataSha256:sha(canonical(metadata)),inputPrivateSha256:sha(raw),referenceTableCount:105,externalReferenceRows:0,
 sql:Object.fromEntries(Object.entries(queries).map(([name,text])=>[name,{bytes:Buffer.byteLength(text+'\n'),sha256:sha(text+'\n')} ])),
 executionProtocol:['Registered old application down and exact PIDs absent; original Docker/volumes preserved','Fresh complete metadata/full graph CAS equals pinned snapshot after quiescence; fresh DB/Redis sessions zero','Wrong complete-row CAS must fail with the exact ownership refusal and unchanged complete graph/protected rows','Correct exact delete dry-run ROLLBACK; unchanged graph/protected rows','One exact COMMIT with protected-other-row digest and zero full graph checked before COMMIT','Confirm exact graph absent/protected rows unchanged, restart the same isolated app build'],
 sqlTransport:'Controlled SQL via psql stdin; no private full-row/hash values in command arguments or public stderr.',deletionExecuted:false,safeToExecute:false,boundary:'No prefix cleanup, no shared role deletion, no ordinary/production data deletion; actual durable source receipt retained; parent creator-owned CREATE log cleanup is explicitly bound.'};
await writeFile('/tmp/a223-r1-current-recovery-concrete-plan-safe.json',JSON.stringify(safe,null,2)+'\n',{flag:'wx',mode:0o600});
console.log(JSON.stringify({ok:true,referenceTableCount:105,sqlBytes:Object.fromEntries(Object.entries(safe.sql).map(([k,v])=>[k,v.bytes])),snapshotSha256:safe.snapshotSha256,metadataSha256:safe.metadataSha256,executed:false}));
