import test from 'node:test';
import assert from 'node:assert/strict';
import {diagnose} from './probe.mjs';
import {bridge,verifier} from '../state/fixture.mjs';

function fixture(mutate=()=>{},closed=true){
 const b=bridge(true,mutate);let redisCalls=0,closeCalls=0;
 return {b,get redisCalls(){return redisCalls;},get closeCalls(){return closeCalls;},
  io:{active(){},open:async()=>b,redis:async()=>{redisCalls++;return '# Keyspace\r\n';},close:async()=>{closeCalls++;return closed;}}};
}
const options=()=>({verify:verifier().verify});

test('known contract differences keep every fixed count; private rows and fingerprints never serialize',async()=>{
 const f=fixture((frame,n)=>{if(n===2){frame.data.businessRows=2;frame.data.accountBackups=1;frame.data.sequenceMismatchCount=3;frame.data.seedMismatchCounts.sys_setting=2;}});
 const v=await diagnose(f.io,options());assert.equal(v.status,'PROJECTED');assert.equal(v.unknown,false);
 assert.equal(v.contractAccepted,false);assert.equal(v.contractRejection.code,'RETAINED_DB_BUSINESSROWS');
 assert.deepEqual(v.dataMismatchKeys,['businessRows','accountBackups','sequenceMismatchCount']);assert.equal(v.seedMismatchCounts.sys_setting,2);
 assert.equal(v.verifiedSeedCredentialProofCount,3);assert.deepEqual(f.b.kinds,['METADATA','COMPLETE']);assert.equal(f.redisCalls,1);
 const text=JSON.stringify(v);for(const value of ['"username"','passwordHash','synthetic-only','a'.repeat(32),'b'.repeat(32),'c'.repeat(32)])assert(!text.includes(value));
 assert.equal(v.cleanupAuthorized,false);assert.equal(v.wholeOrdinalAccepted,false);
});

test('unsafe metadata uses original finite proof and never queries COMPLETE',async()=>{
 const f=fixture((frame,n)=>{if(n===1)frame.data.unexpectedSchemas=1;});
 const v=await diagnose(f.io,options());assert.equal(v.contractRejection.code,'RETAINED_DB_UNEXPECTEDSCHEMAS');
 assert.equal(v.metadata.counts.unexpectedSchemas,1);assert.deepEqual(f.b.kinds,['METADATA']);assert.equal(v.transactionCount,1);assert.equal(f.redisCalls,1);
});

test('identity mismatch stops independent Redis and retains unknown',async()=>{
 const f=fixture((frame,n)=>{if(n===2)frame.identity.databaseOid='999';});
 const v=await diagnose(f.io,options());assert.equal(v.status,'REFUSED');assert.equal(v.unknown,true);assert.equal(v.identityStable,false);
 assert.equal(f.redisCalls,0);assert.equal(f.closeCalls,1);assert(v.finiteReasons.includes('DATABASE_IDENTITY_REJECTED'));
});

test('unchanged original contract can pass without authorizing cleanup or acceptance',async()=>{
 const f=fixture();const v=await diagnose(f.io,options());assert.equal(v.contractAccepted,true);assert.equal(v.metadataStable,true);
 assert.equal(v.transactionCount,2);assert.equal(v.connectionCount,1);assert.equal(v.redisRequests,1);assert.equal(v.closed,true);assert.equal(v.cleanupAuthorized,false);
});

test('unknown exception text cannot escape finite output',async()=>{
 const f=fixture();f.io.open=async()=>{throw new Error('PRIVATE-SENTINEL-user-token');};
 const v=await diagnose(f.io,options());assert.equal(v.status,'REFUSED');assert(!JSON.stringify(v).includes('PRIVATE-SENTINEL'));assert.equal(f.closeCalls,1);
});

test('closure failure cannot turn a successful contract into diagnostic PASS',async()=>{
 const f=fixture(()=>{},false);const v=await diagnose(f.io,options());assert.equal(v.unknown,true);assert.equal(v.status,'REFUSED');assert.equal(v.closed,false);assert(v.finiteReasons.includes('CLOSE_UNKNOWN'));
});

test('forged seed credential counters are rejected before verification',async()=>{
 const f=fixture((frame,n)=>{if(n===2)frame.data.seedCredentialVerifiedCount=3;});let calls=0;
 const v=await diagnose(f.io,{verify:async()=>{calls++;throw Error('not called');}});
 assert.equal(calls,0);assert.equal(v.unknown,true);assert.equal(v.contractAccepted,false);assert.equal(v.dataCounts,null);
});

test('unknown seed key is only a numeric anomaly, never a raw name/value',async()=>{
 const f=fixture((frame,n)=>{if(n===2)frame.data.seedMismatchCounts['PRIVATE-SENTINEL']=999;});
 const v=await diagnose(f.io,options());assert.equal(v.contractRejection.code,'RETAINED_DB_SEED_SHAPE');assert.equal(v.seedUnknownKeyCount,1);assert(!JSON.stringify(v).includes('PRIVATE-SENTINEL'));
});

test('unknown credential verifier failure stays unknown while independent Redis is counted',async()=>{
 const f=fixture();const v=await diagnose(f.io,{verify:async()=>{throw new Error('PRIVATE-CREDENTIAL-SENTINEL');}});
 assert.equal(v.unknown,true);assert.equal(v.status,'REFUSED');assert.equal(v.verifiedSeedCredentialProofCount,0);assert.equal(f.redisCalls,1);assert(!JSON.stringify(v).includes('PRIVATE-CREDENTIAL-SENTINEL'));
});
