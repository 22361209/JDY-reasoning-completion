import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
const sha=b=>createHash('sha256').update(b).digest('hex');
const root='/Users/linzhenyue/Projects/JDY 推理补完';
const source=await readFile(root+'/scripts/helpers/a58-owned-user-fixture.mjs','utf8');
const needle='return { inspect, recordObservation, prepare, adoptCreation, capture, cleanup, snapshot, evidence:';
assert.equal(source.split(needle).length,2);
const derived=source.replace(needle,'return { recoveryValidateMetadata: validateMetadata, recoverySql: cleanupUserSql, inspect, recordObservation, prepare, adoptCreation, capture, cleanup, snapshot, evidence:');
const p='/tmp/a223-r1-current-recovery-validated-helper.mjs';await writeFile(p,derived,{flag:'wx',mode:0o600});
const {createA58OwnedUserFixture,canonical}=await import(p);
const privateInput=await readFile('/tmp/a223-r1-current-failure-inspection-private-01/read-only-existing-identity.json');
const {metadata,current}=JSON.parse(privateInput);
const safe03=JSON.parse(await readFile('/tmp/a223-r1-current-failure-inspection-safe-01.json'));
const concrete=JSON.parse(await readFile('/tmp/a223-r1-current-recovery-concrete-plan-safe.json'));
const planned=JSON.parse(await readFile(concrete.privateDir+'/snapshot.json'));
assert.equal(canonical(current),canonical(planned.current));assert.equal(canonical(metadata),canonical(planned.metadata));
assert.equal(current.users[0].id,safe03.userId);assert.equal(sha(canonical(current)),concrete.snapshotSha256);
const fixture=createA58OwnedUserFixture({username:concrete.target.username,sql:()=>{throw new Error('pure validation must not execute SQL');}});
fixture.recoveryValidateMetadata(metadata);
const actual=fixture.recoverySql(current,planned.target);
const safe={taskId:'A223-R1',kind:'supplemental exact content and metadata-validator binding; no SQL executed',createdAt:new Date().toISOString(),
 helperSha256:sha(source),validatedDerivedHelperSha256:sha(derived),validatorInvocation:'Existing exact validateMetadata(metadata) called as pure function on the privately pinned metadata; no SQL/adoption/write.',metadataValidated:true,
 inputPrivateSha256:sha(privateInput),safe03Sha256:sha(await readFile('/tmp/a223-r1-current-failure-inspection-safe-01.json')),concretePlanSha256:sha(await readFile('/tmp/a223-r1-current-recovery-concrete-plan-safe.json')),
 snapshotContentIdentical:true,safe03Snapshot:{algorithm:'SHA256(JSON.stringify(current))',sha256:sha(JSON.stringify(current))},concreteSnapshot:{algorithm:'SHA256(canonical(current))',sha256:concrete.snapshotSha256},metadata:{algorithm:'SHA256(canonical(metadata))',sha256:concrete.metadataSha256},ordinaryGeneratedCleanupBytes:Buffer.byteLength(actual),ordinaryGeneratedCleanupSha256:sha(actual),boundary:'Digest algorithm distinction explicit; actual durable CREATE receipt and terminal graph preserved; no SQL or deletion executed.'};
await writeFile('/tmp/a223-r1-current-recovery-plan-binding-safe.json',JSON.stringify(safe,null,2)+'\n',{flag:'wx',mode:0o600});
console.log(JSON.stringify({ok:true,snapshotContentIdentical:true,metadataValidated:true,ordinaryGeneratedCleanupBytes:safe.ordinaryGeneratedCleanupBytes,sqlExecuted:false}));
