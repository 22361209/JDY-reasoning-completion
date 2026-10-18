import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {constants} from 'node:fs';

const sourceUrl=new URL('../stage/scripts/retained-substrate.mjs',import.meta.url);
const source=await readFile(sourceUrl,'utf8');
const runId='ce9001a5bcd14a4e88e1b2942146a4bd';
const daemon='1bce7378-0b88-44f3-b830-75868814963a';
const metadataSql='BEGIN READ ONLY; SELECT \'fake metadata\'; COMMIT;';
const completeSql='BEGIN READ ONLY; SELECT \'fake complete\'; COMMIT;';
const secret='FAKE_PRIVATE_NEVER_PROJECT_7421';
const digest=x=>createHash('sha256').update(x).digest('hex');
const plain=x=>JSON.parse(JSON.stringify(x));
const ok=(out='{}')=>({closed:true,code:0,signal:null,timedOut:false,out,err:''});
const outcome=()=>({sqlUnknown:false,sqlPending:false,httpUnknown:false,httpPending:0,clientUnknown:false,receiptUnknown:false,retainRequired:false});

async function fixture({complete=false,probeResult,throwProbe,daemonFailureAt=0}={}){
 const context=vm.createContext({Buffer,structuredClone,process:{getuid:()=>501}});
 const synthetic=(entries)=>new vm.SyntheticModule(Object.keys(entries),function(){for(const [key,value]of Object.entries(entries))this.setExport(key,value);},{context});
 const dependencies={
  'node:crypto':synthetic({createHash}),
  'node:fs':synthetic({constants}),
  'node:fs/promises':synthetic({}),
  './local-runtime.mjs':synthetic(Object.fromEntries(['parseDockerInspect','exactContainerIdentity','allocationMatches','startedContainerMatchesCreated','stoppedContainerMatchesRunning','backendSecurityMatches'].map(key=>[key,()=>{throw new Error('UNEXPECTED_RESOURCE_CALL');}]))),
  './retained-db-contract.mjs':synthetic({retainedDbProbeSql:metadataSql,buildRetainedDataProbe:()=>complete?{key:'complete',sql:completeSql}:null,validateRetainedDbEvidence:()=>({state:complete?'COMPLETE_SEED_ONLY':'EMPTY_PRE_FLYWAY',flywayCount:complete?128:0})})
 };
 // Test-only exports and unrelated resource stubs exist solely in the VM string.
 // Production exports, imports, disk, Docker, database and authentication are untouched.
 const suffix=`\nexport const testHooks={sql,dbState,safeFailure,publicProof,
  capability(c){const a=Object.freeze({});capabilities.set(a,{c,consumed:false});return a;},
  stubAdoptionResources(){unchangedPrivate=async()=>{};resources=async c=>({hosts:c.hosts,network:{id:'fake-network'},volumes:[],containers:[]});redisEmpty=async()=>true;}
 };`;
 const module=new vm.SourceTextModule(source+suffix,{context,identifier:sourceUrl.href});
 await module.link(key=>{assert.ok(dependencies[key],key);return dependencies[key];});await module.evaluate();
 const api=module.namespace,runDir='/private/tmp/a224-a119_ui-'+runId;
 const plan={task:'A119_UI',runId,runDir,claimDirectory:runDir+'-approval',owner:api.RESOURCE_OWNER,outcome:outcome()};
 const calls=[];let daemonCalls=0,probeCalls=0;
 const io={async command(executable,args,options){
  calls.push({executable,args:[...args],options});
  assert.equal(executable,'docker');
  if(args[2]==='info')return ok(++daemonCalls===daemonFailureAt?'wrong-daemon':daemon);
  assert.ok(args.includes('psql'));probeCalls++;
  if(throwProbe)throw throwProbe;
  if(probeResult)return typeof probeResult==='function'?probeResult(probeCalls):probeResult;
  return ok(JSON.stringify({fakeMetadata:true,privateValue:secret}));
 }};
 const c={plan,io,external:{toolPath:'/fake/frozen/path'},phase:'DB_CONTRACT',sqlRound:'PREPARE',sqlProbes:[],publicProof:{kind:'A119_RETAINED_SUBSTRATE',runId},privatePins:new Map(),specs:{network:{name:'fake-network'},volumes:[],containers:[]},pgReadiness:{cid:'fake-pg'},dbPassword:secret,hosts:{pg:'172.31.0.2',redis:'172.31.0.3'}};
 const failure=async(action)=>{try{await action();assert.fail('expected refusal');}catch(error){return api.projectRetainedFailure(api.testHooks.safeFailure(c,error));}};
 return {api,c,calls,failure,get probeCalls(){return probeCalls;}};
}

function safeRows(projection){
 const encoded=JSON.stringify(projection);assert.ok(!encoded.includes(secret));
 const keys=['round','probeLabel','sequence','statementSha256','commandDispatched','closed','exitCode','signal','timedOut','stdoutBytes','stderrBytes','jsonParseReached','jsonParseSucceeded','category','sqlStateUnrecognized','sqlStates'].sort();
 for(const row of projection.sqlProbes){assert.deepEqual(Object.keys(row).sort(),keys);assert.match(row.statementSha256,/^[a-f0-9]{64}$/);}
}

test('complete branch: real consume returns all six ordered probes; initial public projection stays unchanged',async()=>{
 const f=await fixture({complete:true}),{api,c}=f;
 c.snapshot={database:plain(await api.testHooks.dbState(c))};
 const adoption=api.testHooks.capability(c),initial=api.retainedPublicProof(adoption);
 assert.equal(initial.sqlProbes.length,3);
 api.testHooks.stubAdoptionResources();
 Object.assign(c.plan,{...structuredClone(c.specs),pgReadiness:structuredClone(c.pgReadiness),privateInitialEnv:{POSTGRES_PASSWORD:secret}});
 const adopted=await api.consumeVerifiedSubstrate(adoption,{plan:c.plan,io:c.io});
 const rows=plain(adopted.proof.sqlProbes);
 assert.equal(initial.sqlProbes.length,3);assert.equal(rows.length,6);assert.deepEqual(rows.map(x=>x.sequence),[1,2,3,4,5,6]);
 assert.deepEqual(rows.map(x=>x.round),['PREPARE','PREPARE','PREPARE','CONSUME','CONSUME','CONSUME']);
 assert.deepEqual(rows.map(x=>x.probeLabel),['METADATA_BEFORE','COMPLETE_SEED','METADATA_AFTER','METADATA_BEFORE','COMPLETE_SEED','METADATA_AFTER']);
 for(const row of rows){assert.equal(row.category,'SUCCESS');assert.equal(row.jsonParseSucceeded,true);assert.equal(row.closed,true);assert.equal(row.exitCode,0);assert.equal(row.signal,null);assert.equal(row.timedOut,false);assert.equal(row.statementSha256,digest(row.probeLabel==='COMPLETE_SEED'?completeSql:metadataSql));}
 safeRows(adopted.proof);assert.deepEqual(c.plan.outcome,outcome());
 for(const call of f.calls.filter(x=>x.args.includes('psql'))){assert.ok(call.args.includes('VERBOSITY=sqlstate'));assert.ok(call.args.includes('LC_ALL=C'));assert.ok(call.args.includes('ON_ERROR_STOP=1'));assert.ok(call.args.includes('-X'));assert.equal(call.options.timeout,10000);assert.equal(call.options.env.PATH,'/fake/frozen/path');assert.equal(Object.hasOwn(call.options.env,'PGPASSWORD'),false);}
 initial.sqlProbes[0].category=secret;assert.equal(api.retainedPublicProof(adoption).sqlProbes[0].category,'SUCCESS');
});

test('empty branch has only metadata before/after, each bound to the exact statement hash',async()=>{
 const f=await fixture();await f.api.testHooks.dbState(f.c);f.c.sqlRound='CONSUME';await f.api.testHooks.dbState(f.c);
 const proof=f.api.testHooks.publicProof(f.c);assert.deepEqual(plain(proof.sqlProbes.map(x=>x.probeLabel)),['METADATA_BEFORE','METADATA_AFTER','METADATA_BEFORE','METADATA_AFTER']);
 assert.deepEqual(plain(proof.sqlProbes.map(x=>x.sequence)),[1,2,3,4]);assert.equal(f.probeCalls,4);safeRows(proof);
});

test('nonzero command projects only allowlisted exact SQLSTATE lines and preserves pending/unknown',async()=>{
 const err=`ERROR:  42601\nERROR:  ZZZZZ\nERROR:  42601 ${secret}\n${secret}\n`;
 const f=await fixture({probeResult:{...ok(secret),code:3,err}}),p=await f.failure(()=>f.api.testHooks.dbState(f.c));
 const row=p.sqlProbes[0];assert.equal(row.category,'COMMAND_NONZERO');assert.deepEqual(plain(row.sqlStates),['42601']);assert.equal(row.sqlStateUnrecognized,true);assert.equal(row.exitCode,3);assert.equal(row.stderrBytes,Buffer.byteLength(err));assert.equal(row.stdoutBytes,Buffer.byteLength(secret));assert.equal(row.jsonParseReached,false);
 assert.equal(f.c.plan.outcome.sqlUnknown,true);assert.equal(f.c.plan.outcome.sqlPending,true);assert.equal(f.c.plan.outcome.retainRequired,true);assert.equal(f.probeCalls,1);safeRows(p);assert.ok(!JSON.stringify(p).includes('ZZZZZ'));
});

test('code zero plus nonempty stderr refuses before parsing without publishing terse fallback text',async()=>{
 const f=await fixture({probeResult:{...ok('{}'),err:`psql: ${secret}\n`}}),p=await f.failure(()=>f.api.testHooks.dbState(f.c));
 assert.equal(p.sqlProbes[0].category,'STDERR_NONEMPTY');assert.deepEqual(plain(p.sqlProbes[0].sqlStates),[]);assert.equal(p.sqlProbes[0].jsonParseReached,false);assert.equal(f.c.plan.outcome.sqlPending,true);safeRows(p);
});

test('timeout records terminal SIGKILL and refuses even with parseable stdout',async()=>{
 const f=await fixture({probeResult:{...ok('{}'),code:null,signal:'SIGKILL',timedOut:true}}),p=await f.failure(()=>f.api.testHooks.dbState(f.c));
 assert.equal(p.sqlProbes[0].category,'COMMAND_TIMEOUT');assert.equal(p.sqlProbes[0].signal,'SIGKILL');assert.equal(p.sqlProbes[0].timedOut,true);assert.equal(p.sqlProbes[0].jsonParseReached,false);assert.equal(f.c.plan.outcome.sqlPending,true);assert.equal(f.probeCalls,1);safeRows(p);
});

test('unclosed command cannot pass or clear pending',async()=>{
 const f=await fixture({probeResult:{...ok('{}'),closed:false}}),p=await f.failure(()=>f.api.testHooks.dbState(f.c));
 assert.equal(p.sqlProbes[0].category,'COMMAND_UNCLOSED');assert.equal(p.sqlProbes[0].closed,false);assert.equal(f.c.plan.outcome.sqlPending,true);assert.equal(f.c.plan.outcome.sqlUnknown,true);assert.equal(f.probeCalls,1);safeRows(p);
});

test('malformed JSON marks reached but not succeeded, with known closed command and no raw parse error',async()=>{
 const f=await fixture({probeResult:ok(secret)}),p=await f.failure(()=>f.api.testHooks.dbState(f.c));
 assert.equal(p.code,'RETAINED_SQL_JSON_INVALID');assert.equal(p.phase,'DB_CONTRACT');assert.equal(p.round,'PREPARE');assert.equal(p.sqlProbes[0].category,'JSON_PARSE_FAILED');assert.equal(p.sqlProbes[0].jsonParseReached,true);assert.equal(p.sqlProbes[0].jsonParseSucceeded,false);assert.equal(f.c.plan.outcome.sqlPending,false);assert.equal(f.c.plan.outcome.sqlUnknown,true);safeRows(p);
});

test('throwing private errors and accessor command fields are not evaluated or projected',async()=>{
 let touched=0;const poisoned={};for(const key of ['message','code','stack','actual','expected','stderr','toJSON'])Object.defineProperty(poisoned,key,{get(){touched++;throw new Error(secret);}});
 const f=await fixture({throwProbe:poisoned}),p=await f.failure(()=>f.api.testHooks.dbState(f.c));
 assert.equal(p.code,'RETAINED_VERIFICATION_UNKNOWN');assert.equal(p.sqlProbes[0].category,'COMMAND_THROW');assert.equal(p.sqlProbes[0].exitCode,null);assert.equal(f.api.projectRetainedFailure(poisoned),null);assert.equal(touched,0);safeRows(p);
 const receipt=ok('{}');for(const key of ['out','err','signal'])Object.defineProperty(receipt,key,{get(){touched++;throw new Error(secret);}});
 const g=await fixture({probeResult:receipt}),q=await g.failure(()=>g.api.testHooks.dbState(g.c));assert.equal(q.sqlProbes[0].category,'COMMAND_RECEIPT_INVALID');assert.equal(q.sqlProbes[0].signal,'UNKNOWN');assert.equal(q.sqlProbes[0].stdoutBytes,null);assert.equal(touched,0);safeRows(q);
});

test('post-command identity failure records closed execution but prevents JSON parsing',async()=>{
 const f=await fixture({daemonFailureAt:2}),p=await f.failure(()=>f.api.testHooks.dbState(f.c));
 assert.equal(p.code,'RETAINED_DAEMON_CHANGED');assert.equal(p.sqlProbes[0].category,'POST_COMMAND_GUARD_REJECTED');assert.equal(p.sqlProbes[0].closed,true);assert.equal(p.sqlProbes[0].jsonParseReached,false);assert.equal(f.c.plan.outcome.sqlPending,false);assert.equal(f.c.plan.outcome.sqlUnknown,true);safeRows(p);
});

test('consume failure preserves prepare records; projection copies cannot mutate stored failure evidence',async()=>{
 const f=await fixture({complete:true,probeResult:n=>n===4?{...ok(''),code:3,err:'ERROR:  42P01\n'}:ok('{}')});
 await f.api.testHooks.dbState(f.c);f.c.sqlRound='CONSUME';let error;try{await f.api.testHooks.dbState(f.c);}catch(e){error=f.api.testHooks.safeFailure(f.c,e);}
 const p=f.api.projectRetainedFailure(error);assert.equal(p.round,'CONSUME');assert.equal(p.sqlProbes.length,4);assert.equal(p.sqlProbes[3].sequence,4);assert.equal(p.sqlProbes[3].probeLabel,'METADATA_BEFORE');assert.equal(p.sqlProbes[3].round,'CONSUME');assert.deepEqual(plain(p.sqlProbes[3].sqlStates),['42P01']);safeRows(p);
 p.sqlProbes[0].category=secret;p.sqlProbes[3].sqlStates.push(secret);safeRows(f.api.projectRetainedFailure(error));assert.equal(f.api.projectRetainedFailure(error).sqlProbes[0].category,'SUCCESS');
});

test('existing unknown or cancellation prevents dispatch and never clears original sticky state',async()=>{
 for(const kind of ['sqlUnknown','sqlPending','cancelled']){
  const f=await fixture();if(kind==='cancelled')f.c.signal={aborted:true};else f.c.plan.outcome[kind]=true;
  const p=await f.failure(()=>f.api.testHooks.dbState(f.c));assert.equal(f.calls.length,0);assert.equal(f.probeCalls,0);assert.equal(p.sqlProbes[0].commandDispatched,false);assert.equal(p.sqlProbes[0].category,'PRE_COMMAND_GUARD_REJECTED');assert.equal(f.c.plan.outcome.retainRequired,true);if(kind!=='cancelled')assert.equal(f.c.plan.outcome[kind],true);safeRows(p);
 }
});
