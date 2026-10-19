import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {buildRetainedDataProbe,validateRetainedDbEvidence,retainedDbProbeSql,retainedCompleteSql,EXPECTED_FLYWAY_MANIFEST,EXPECTED_TABLES,EXPECTED_BUSINESS_TABLES} from './retained-db-contract.mjs';
import {verifySeedCredentials} from './seed-credential-verifier.mjs';
import {identity,parse,evaluateDatabase,redisProjection,refuse} from './core.mjs';
import {runProbe} from './probe.mjs';
import {id,metadata,data,verifier,bridge} from './fixture.mjs';
const ROOT=fileURLToPath(new URL('.',import.meta.url)),run=promisify(execFile);
const rejected=p=>assert.rejects(p);

test('1 exact public adaptation, PG16 types and bootstrap metadata gate',async()=>{
 assert.equal(EXPECTED_FLYWAY_MANIFEST.length,129);assert.equal(EXPECTED_TABLES.length,105);assert.equal(EXPECTED_BUSINESS_TABLES.length,83);
 assert.equal(EXPECTED_FLYWAY_MANIFEST.find(x=>x.version==='124').type,'JDBC');
 assert(retainedDbProbeSql.includes('proargtypes::oid[]::bigint[]'));assert(retainedDbProbeSql.includes('p.prorettype::bigint'));assert(retainedDbProbeSql.includes('p.proallargtypes::bigint[]'));
 assert(retainedDbProbeSql.includes("current_database()='a119_owned'"));assert(retainedCompleteSql.includes("installed_by IS DISTINCT FROM 'isolatedrole'"));
 const delta=JSON.parse(await fs.readFile(ROOT+'donor-delta.json','utf8'));let current=await fs.readFile(ROOT+'retained-db-contract.mjs','utf8');current=current.replace('\nexport const retainedCompleteSql = completeSql;\n','');
 for(const d of [...delta.changes].reverse()){assert.equal(current.split(d.after).length-1,d.count);current=current.split(d.after).join(d.before);}
 assert.equal(createHash('sha256').update(current).digest('hex'),delta.donorSha256);
 assert.equal(createHash('sha256').update(await fs.readFile(ROOT+'seed-credential-verifier.mjs')).digest('hex'),delta.seedVerifierSha256);
 assert.equal(buildRetainedDataProbe(metadata()),null);assert.equal(validateRetainedDbEvidence({metadata:metadata(),data:null}).state,'BOOTSTRAP_ONLY');
 for(const [k,v] of [['cryptoExtensionCount',0],['extensionCount',1],['foreignClients',1],['unexpectedSchemas',1],['applicationObjectCount',1],['extra','secret'],['tableCount',1]])assert.throws(()=>buildRetainedDataProbe({...metadata(),[k]:v}));
 assert.deepEqual(identity(id()),id());assert.throws(()=>identity({...id(),databaseOid:16384}));assert.throws(()=>identity({...id(),extra:1}));assert.throws(()=>parse('{"a":1,"a":2}'));
});
test('2 complete fixed baseline, private verifier seam and state drift',async()=>{
 const proof=await evaluateDatabase(bridge(true),verifier());assert.equal(proof.classification,'COMPLETE_SEED_ONLY');assert.equal(proof.transactionCount,3);assert.equal(proof.counts.seedCredentialVerified,3);
 for(const [key,value] of [['flywayCount',128],['flywayInvalidCount',1],['businessTableCount',82],['businessRows',1],['fixtureUsers',1],['sequenceMismatchCount',1],['seedCredentialVerifiedCount',3]])await rejected(evaluateDatabase(bridge(true,(e,n)=>{if(n===2)e.data[key]=value;}),verifier()));
 await rejected(evaluateDatabase(bridge(true,(e,n)=>{if(n===2)e.data.seedMismatchCounts.md_product=1;}),verifier()));
 await rejected(evaluateDatabase(bridge(true,(e,n)=>{if(n===3)e.data.seedFingerprint='d'.repeat(32);}),verifier()));
 await rejected(evaluateDatabase(bridge(true,(e,n)=>{if(n===3)e.data.credentialRows[0].passwordHash='different-synthetic';}),verifier()));
 let privateRead=false;await rejected(verifySeedCredentials([],{fsIO:{lstat(){privateRead=true;throw new Error();}}}));assert.equal(privateRead,false);
});
test('3 FIFO query plan, cancellation and every failure remains unknown',async()=>{
 const b=bridge();assert.equal((await evaluateDatabase(b)).classification,'BOOTSTRAP_ONLY');assert.deepEqual(b.kinds,['METADATA','METADATA']);
 const full=bridge(true);await evaluateDatabase(full,verifier());assert.deepEqual(full.kinds,['METADATA','COMPLETE','COMPLETE']);
 let calls=0;await rejected(evaluateDatabase(bridge(),{active(){if(++calls===3)refuse('STATE_CANCELLED');}}));
 await rejected(evaluateDatabase(bridge(false,(e,n)=>{if(n===2)e.identity.serverVersion='160015';})));
 await rejected(evaluateDatabase(bridge(false,(e,n)=>{if(n===2)e.transaction=4;})));
 for(const where of ['open','body','redis','close']){
  const io={active(){},open:async()=>{if(where==='open')throw new Error('do-not-output-secret');return bridge();},redis:async()=>{if(where==='redis')throw new Error('do-not-output-secret');return '# Keyspace\r\n';},close:async()=>where!=='close'};
  if(where==='body')io.open=async()=>({query:async()=>{throw new Error('do-not-output-secret');}});
  const r=await runProbe(io);assert.equal(r.classification,'UNKNOWN');assert.equal(r.status,'REFUSED');assert(!JSON.stringify(r).includes('do-not-output-secret'));
 }
});
test('4 actual Java bridge with fake JDBC has one connection and closes all handles',async()=>{
 const bindings=JSON.parse(await fs.readFile(ROOT+'bindings.json','utf8')),java=bindings.tools.find(x=>x.path.endsWith('/bin/java')).path;
 const r=await run(java,['-XX:-UsePerfData','-cp',ROOT+'classes:'+ROOT+'test-classes','RetainedJdbcFixture'],{timeout:10000,maxBuffer:8192,env:{PATH:'/usr/bin:/bin',HOME:ROOT,LANG:'C'}});
 assert.equal(r.stderr,'');assert.deepEqual(JSON.parse(r.stdout),{fakeJdbcScenarios:6,realConnections:0,passed:true});
});
test('5 real controller/native guard with synthetic metadata, limits and private dirfd seam',async()=>{
 const python='/Users/linzhenyue/.local/share/uv/python/cpython-3.11.15-macos-aarch64-none/bin/python3.11';
 const r=await run(python,['-I','-B','-S',ROOT+'test_controller.py'],{timeout:10000,maxBuffer:8192,env:{PATH:'/usr/bin:/bin',HOME:ROOT,LANG:'C'}});
 assert.equal(r.stderr,'');assert.deepEqual(JSON.parse(r.stdout),{passed:true,syntheticCases:31,revision2CloseScenarios:7,nativeCommandsExecuted:0,privateFilesRead:0});
});
test('6 bounded Redis and root projection preserve first failure, forbid reuse',async()=>{
 assert.deepEqual(redisProjection('# Keyspace\r\n'),{databases:0,keys:0,expires:0,empty:true});
 assert.equal(redisProjection('# Keyspace\r\ndb0:keys=2,expires=1,avg_ttl=5\r\n').empty,false);
 for(const value of ['x','# Keyspace\ndb16:keys=0,expires=0,avg_ttl=0\n','# Keyspace\ndb0:keys=1,expires=2,avg_ttl=0\n','# Keyspace\ndb0:keys=0,expires=0,avg_ttl=0\ndb0:keys=0,expires=0,avg_ttl=0\n','# Keyspace\n'+ 'x'.repeat(8192)])assert.throws(()=>redisProjection(value));
 const io={active(){},open:async()=>bridge(),redis:async()=> '# Keyspace\r\ndb0:keys=1,expires=0,avg_ttl=0\r\n',close:async()=>false};
 const r=await runProbe(io);assert.deepEqual(r.finiteReasons,['REDIS_NOT_EMPTY','CLOSE_UNKNOWN']);assert.equal(r.unknown,true);assert.equal(r.classification,'UNKNOWN');
 const good=await runProbe({...io,redis:async()=> '# Keyspace\r\n',close:async()=>true});assert.equal(good.status,'PROJECTED');assert.equal(good.connectionCount,1);assert.equal(good.redisRequests,1);
});
