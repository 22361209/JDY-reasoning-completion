import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import * as crypto from 'node:crypto';
import * as util from 'node:util';
import {readFileSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const scripts=fileURLToPath(new URL('../stage/scripts/',import.meta.url));
const out='/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-fresh-sale-fixture-20261019-0655/evidence';
const sha=x=>crypto.createHash('sha256').update(x).digest('hex');
const authAmendment=process.env.DB_BASELINE_AUTH==='01';
const results={kind:authAmendment?'FRESH_BASELINE_BRIDGE_AUTH_AMENDMENT':'FRESH_BASELINE_NEW_FAKE_GATE',realPrivateReads:0,realResourceCommands:0,realSqlExecutions:0,existingCryptoImplementationRetested:false,cases:[]};
after(()=>writeFileSync(out+(authAmendment?'/db-auth-detail-01.json':'/db-baseline-detail-01.json'),JSON.stringify({...results,moduleSha256:sha(readFileSync(scripts+'fresh-baseline.mjs')),testSha256:sha(readFileSync(fileURLToPath(import.meta.url)))},null,2)+'\n',{flag:'wx'}));
function metadata(){return {contractVersion:1,databaseMatches:true,roleMatches:true,readOnly:true,foreignClients:0,preparedTransactions:0,publicSchemaCount:1,unexpectedSchemas:0,temporaryObjects:0,plpgsqlExtensionCount:1,extensionCount:2,unexpectedExtensions:0,cryptoExtensionCount:1,tableCount:105,missingTables:0,unexpectedTables:0,unsafeTables:0,sequenceCount:7,unexpectedSequences:0,functionCount:4,unexpectedFunctions:0,securityObjectMismatchCount:0,unexpectedTypes:0,otherObjects:0,applicationObjectCount:700,flywayPresent:true,catalogFingerprint:'a'.repeat(32)};}
async function harness(change={}){
 const context=vm.createContext({Buffer,structuredClone});const realm=value=>vm.runInContext('JSON.parse('+JSON.stringify(JSON.stringify(value))+')',context);
 const cache=new Map(),events=[],published=[],verifiedRows=[];let credentialError;
 function synthetic(name,exports){const m=new vm.SyntheticModule(Object.keys(exports),function(){for(const [k,v]of Object.entries(exports))this.setExport(k,v);},{context,identifier:name});cache.set(name,m);return m;}
 synthetic('node:crypto',crypto);synthetic('node:util',util);
 synthetic(scripts+'seed-credential-verifier.mjs',{verifySeedCredentials:async rows=>{events.push('verify-credentials');verifiedRows.push(rows);if(change.credentialFailure){credentialError=new Error('private sentinel');throw credentialError;}return {capability:Object.freeze(Object.create(null)),counts:{seedCredentialMismatchCount:0,seedCredentialFormatValidCount:3,seedCredentialVerifiedCount:change.badCounts?2:3}};},projectSeedCredentialFailure:error=>error===credentialError?{code:'RETAINED_SEED_PASSWORD_MISMATCH'}:null});
 async function load(file){if(cache.has(file))return cache.get(file);const m=new vm.SourceTextModule(readFileSync(file,'utf8'),{context,identifier:file});cache.set(file,m);await m.link((spec,parent)=>load(spec.startsWith('node:')?spec:path.resolve(path.dirname(parent.identifier),spec)));return m;}
 const module=await load(scripts+'fresh-baseline.mjs');await module.evaluate();const api=module.namespace,pure=cache.get(scripts+'retained-db-contract.mjs').namespace;
 const run=api.FRESH_RUN_ID,owner=api.FRESH_OWNER,ids={pg:'1'.repeat(64),redis:'2'.repeat(64),network:'3'.repeat(64)};
 const containers=['pg','redis'].map(role=>({role,id:ids[role],name:owner+'-'+role,labels:{'a224.owner':owner},running:true,paused:false,startedAt:'2026-10-18T23:00:00.000Z',image:'sha256:'+('4').repeat(64)}));
 const proof={database:'jdy_erp',user:'jdy',owner:'jdy',databaseOid:'16384',serverPort:5432,serverVersion:160014,systemIdentifier:'1234567890123456789'};
 const plan={task:'A119_UI',runId:run,owner,runDir:'/private/tmp/'+owner,ports:{pg:54277,redis:63277,backend:18277,frontend:15277},pg:{user:'jdy',database:'jdy_erp',jdbcUrl:`jdbc:postgresql://${owner}-pg:5432/jdy_erp`},redis:{host:owner+'-redis',port:6379,database:0},docker:{socket:'unix:///synthetic.sock',daemonId:'synthetic-daemon'},toolPath:'/synthetic/bin',privateOwnerCapability:'synthetic-capability',privateInitialEnv:{POSTGRES_PASSWORD:'x'.repeat(43)},pgReadiness:{cid:ids.pg,image:containers[0].image,startedAt:containers[0].startedAt,daemonId:'synthetic-daemon',databaseProof:proof},outcome:{sqlUnknown:false,sqlPending:false,httpUnknown:false,httpPending:0,clientUnknown:false,receiptUnknown:false,retainRequired:false}};
 const state={unknown:false,cleanupComplete:false,pending:[],containers,volumes:['pg','redis'].map(role=>({role,Name:owner+'-'+role,Labels:{'a224.owner':owner}})),network:{id:ids.network,Name:owner+'-network',Labels:{'a224.owner':owner}},createReceipts:[{kind:'network',returnedID:ids.network},...['pg','redis'].map(role=>({kind:'volume',returnedID:owner+'-'+role})),...['pg','redis'].map(role=>({kind:'container',returnedID:ids[role]}))].map(x=>({...x,closed:true,code:0,requestDigest:'6'.repeat(64)}))};
 const meta=metadata(),data={contractVersion:1,flywayCount:129,flywayMismatchCount:0,flywayInvalidCount:0,seedUsers:3,accountSets:1,fixtureUsers:0,activeSessionUsers:0,businessRows:0,businessTableCount:83,salesOrders:0,salesOrderLines:0,sessionScopes:0,documentLocks:0,accountBackups:0,sequenceMismatchCount:0,metadata:meta,flywayFingerprint:'b'.repeat(32),seedMismatchCounts:Object.fromEntries(Object.keys(pure.EXPECTED_SEED_COUNTS).map(k=>[k,0])),seedFingerprint:'c'.repeat(32),credentialRows:['admin','finance','warehouse'].map((username,i)=>({id:`00000000-0000-4000-8000-00000000000${i+1}`,username,passwordHash:'{pbkdf2-sha256-v1}'+'d'.repeat(96)}))};
 const after=structuredClone(meta),evidence={pending:false,current:null,unknown:false,phases:1,creationAttempted:true,createReceipt:{closed:true,code:0,returnedID:'5'.repeat(64)},verificationFailure:null};
 const bridge={id:ids.pg,image:containers[0].image,name:'/'+owner+'-pg',startedAt:containers[0].startedAt,running:true,paused:false,restarting:false,dead:false,owner,networkMode:ids.network,networkCount:1,networkId:ids.network,address:'172.22.0.2'},bridgeAfter=structuredClone(bridge);
 let sqlIndex=0,authIndex=0,bridgeIndex=0;
 const runtime={state,assertCurrentIdentity:async()=>{events.push('resource-binding');},pg:{exec:async statement=>{events.push('sql-'+(++sqlIndex));assert(sqlIndex<=3);assert.equal(statement,sqlIndex===2?pure.buildRetainedDataProbe(realm(metadata())).sql:pure.retainedDbProbeSql);return JSON.stringify(sqlIndex===1?meta:sqlIndex===2?data:after);}}};
 const response=(out='',code=0,err='')=>({closed:true,timedOut:false,signal:null,code,out,err});
 const io={registerFrozenStatement:s=>{assert.equal(s.owner,'A119_UI');assert.equal(s.sha256,sha(s.statement));assert.equal(s.privateOwnerCapability,plan.privateOwnerCapability);events.push('register');},assertDatabaseBindingSync:id=>{assert.equal(id,ids.pg);events.push('db-binding-after');if(change.finalDrift)throw Error('PRIVATE SENTINEL');},command:async(_exe,args,options)=>{
  if(args[2]==='inspect'){bridgeIndex++;events.push('bridge-'+bridgeIndex);assert.equal(args[3],'--format');assert(args[4].includes('networkCount'));assert(!args[4].includes('.Config.Env'));assert(!args[4].includes('Mount'));assert.equal(args[5],ids.pg);assert.equal(options.timeout,10000);if(change.bridgeError)throw change.bridgeError;return change.bridgeResponse??response(JSON.stringify(bridgeIndex===1?bridge:bridgeAfter));}
  if(args.includes('psql')){authIndex++;events.push(authIndex===1?'positive':'negative');assert(args.includes('-h'));assert.equal(args[args.indexOf('-h')+1],'172.22.0.2');assert.equal(options.timeout,10000);if(change.authError)throw change.authError;
   if(authIndex===1){assert.equal(options.env.PGPASSWORD,plan.privateInitialEnv.POSTGRES_PASSWORD);return change.positiveResponse??response(JSON.stringify(proof));}
   assert.equal(authIndex,2);assert.notEqual(options.env.PGPASSWORD,plan.privateInitialEnv.POSTGRES_PASSWORD);assert.equal(options.stdin,'SELECT 1;');return change.negativeResponse??response('',2,'psql: error: connection to server at "172.22.0.2", port 5432 failed: FATAL:  password authentication failed for user "jdy"\n');
  }events.push('redis');assert.deepEqual(Array.from(args.slice(-4)),['redis-cli','--raw','INFO','keyspace']);return response(change.redis??'# Keyspace\r\n');
 }};
 const controller=new AbortController();const writePublic=async(name,value)=>{events.push('publish');published.push({name,value});if(change.publishFailure)throw Error('PRIVATE SENTINEL');if(change.abortPublish)controller.abort();return realm({durable:change.notDurable?false:true});};
 if(change.mutate)change.mutate({plan,state,meta,data,after,evidence,bridge,bridgeAfter});
 const args={plan,runtime,io,backend:{evidence:()=>evidence},writePublic,signal:controller.signal};
 return {api,args,plan,runtime,events,published,verifiedRows,realm,meta,data,evidence,counts:()=>({sqlIndex,authIndex,bridgeIndex})};
}
test('one explicit TCP auth pair, three exact probes, real pure validator and stripped credential rows create a durable bounded capability',async()=>{
 const h=await harness(),result=await h.api.verifyFreshBaseline(h.args);assert.equal(result.proof.state,'COMPLETE_SEED_ONLY');assert.equal(result.proof.seedCredentialVerifiedCount,3);assert.equal(result.proof.businessRestartNoWriteProven,false);assert.deepEqual(h.counts(),{sqlIndex:3,authIndex:2,bridgeIndex:2});assert.equal(h.verifiedRows.length,1);assert.equal(h.published.length,1);assert.equal(h.published[0].name,'fresh-baseline.json');
 assert(h.events.indexOf('negative')<h.events.indexOf('sql-1'));assert(h.events.indexOf('sql-2')<h.events.indexOf('verify-credentials'));assert(h.events.indexOf('verify-credentials')<h.events.indexOf('sql-3'));assert(h.events.indexOf('db-binding-after')<h.events.indexOf('publish'));
 assert.equal(result.proof.authenticationRoute,'BOUND_CONTAINER_BRIDGE');assert.equal(result.proof.bridgeBindingBeforeAfterVerified,true);assert(h.events.indexOf('bridge-1')<h.events.indexOf('positive'));assert(h.events.indexOf('db-binding-after')<h.events.indexOf('bridge-2'));assert(h.events.indexOf('bridge-2')<h.events.indexOf('publish'));
 const text=JSON.stringify(result.proof);for(const secret of ['172.22.0.2','passwordHash','credentialRows','d'.repeat(96),'x'.repeat(43),'catalogFingerprint','seedFingerprint'])assert(!text.includes(secret));
 assert.equal(h.api.assertFreshBaseline(result.capability,{plan:h.plan}),result.proof);assert.equal(Object.keys(result.capability).length,0);
 assert.throws(()=>h.api.assertFreshBaseline({}, {plan:h.plan}));const binding=h.api.claimFreshBaseline(result.capability,{plan:h.plan,runtime:h.runtime});assert.equal(binding.pgContainerId,'1'.repeat(64));assert.throws(()=>h.api.claimFreshBaseline(result.capability,{plan:h.plan,runtime:h.runtime}));
 results.cases.push({name:'complete',explicitAuthPositive:1,explicitAuthNegative:1,exactSqlProbes:3,verifierInvocations:1,durablePublication:true,rawCredentialPublished:false});
});
test('fresh-only admission rejects missing creation receipt, live migration, EMPTY, five users, foreign clients and credential/data drift',async()=>{
 const cases=[
 ['creation', {mutate:({state})=>state.createReceipts.pop()}],['old-owner',{mutate:({plan})=>plan.owner='a224-old'}],['migration-live',{mutate:({evidence})=>evidence.current={id:'5'.repeat(64)}}],
 ['empty',{mutate:({meta})=>Object.assign(meta,{flywayPresent:false,applicationObjectCount:0,tableCount:0,sequenceCount:0,functionCount:0,extensionCount:1,cryptoExtensionCount:0,missingTables:105})}],
 ['five-users',{mutate:({data})=>data.seedUsers=5}],['foreign-client',{mutate:({meta})=>meta.foreignClients=1}],['injected-count',{mutate:({data})=>data.seedCredentialVerifiedCount=3}],['credential-mismatch',{credentialFailure:true}],['unverified-count',{badCounts:true}],['metadata-drift',{mutate:({after})=>after.catalogFingerprint='f'.repeat(32)}],['redis-nonempty',{redis:'# Keyspace\r\ndb0:keys=1,expires=0,avg_ttl=0\r\n'}],['final-db-drift',{finalDrift:true}],
 ];
 for(const[name,change]of cases){const h=await harness(change);let error;try{await h.api.verifyFreshBaseline(h.args);}catch(e){error=e;}assert(error,name);const projected=h.api.projectFreshBaselineFailure(error);assert.equal(projected.code,'FRESH_BASELINE_REJECTED',name);assert.equal(h.published.length,0,name);assert.equal(h.plan.outcome.retainRequired,true,name);assert(!JSON.stringify(projected).includes('PRIVATE'));results.cases.push({name,stage:projected.stage,rejected:true});}
});
test('auth mismatch, stderr, unknown hostile errors, cancellation and non-durable publication fail without forged proof or retries',async()=>{
 let reads=0;const hostile={get code(){reads++;throw Error('SECRET');},get message(){reads++;throw Error('SECRET');}};
 const cases=[['negative-accepted',{negativeResponse:{closed:true,timedOut:false,signal:null,code:0,out:'1\n',err:''}}],['positive-stderr',{positiveResponse:{closed:true,timedOut:false,signal:null,code:0,out:'{}',err:'PRIVATE'}}],['hostile',{authError:hostile}],['not-durable',{notDurable:true}],['publish-failure',{publishFailure:true}],['cancel-after-publish',{abortPublish:true}]];
 for(const[name,change]of cases){const h=await harness(change);let error;try{await h.api.verifyFreshBaseline(h.args);}catch(e){error=e;}assert(error,name);assert.equal(h.api.projectFreshBaselineFailure(error).code,'FRESH_BASELINE_REJECTED');assert.equal(h.plan.outcome.retainRequired,true);assert.equal(h.api.projectFreshBaselineFailure({code:'FRESH_BASELINE_REJECTED'}),null);results.cases.push({name,rejected:true,stage:h.api.projectFreshBaselineFailure(error).stage});}
 assert.equal(reads,0);
 const h=await harness();await h.api.verifyFreshBaseline(h.args);await assert.rejects(()=>h.api.verifyFreshBaseline(h.args));assert.deepEqual(h.counts(),{sqlIndex:3,authIndex:2,bridgeIndex:2});
 results.cases.push({name:'once-no-retry',rejected:true,getterReads:reads});
});
test('strict inherited pure contract and credential verifier remain byte-identical; the new helper has no old-adoption import',()=>{
 assert.equal(sha(readFileSync(scripts+'retained-db-contract.mjs')),'bf31ecb8f3cbb2787d7bf0c1909383baeb55f555a1113ca18e359dcc26231d55');
 assert.equal(sha(readFileSync(scripts+'seed-credential-verifier.mjs')),'0a5c3a16e0617d4444d9188e6f0479e853a3a02970128accc6f26f9e22180495');
 const source=readFileSync(scripts+'fresh-baseline.mjs','utf8');assert(!source.includes("from './retained-substrate.mjs'"));assert(!source.includes('readFile'));assert(!source.includes('claim.json'));results.cases.push({name:'inherited-standards',unchanged:true});
});

test('bridge observation refuses loopback, malformed/foreign projection, identity and route drift without publishing raw inspection',async()=>{
 let reads=0;const hostile={get code(){reads++;throw Error('PRIVATE');},get message(){reads++;throw Error('PRIVATE');}};
 const cases=[['loopback',{mutate:({bridge})=>bridge.address='127.0.0.1'},0],['unspecified',{mutate:({bridge})=>bridge.address='0.0.0.0'},0],['noncanonical',{mutate:({bridge})=>bridge.address='172.022.0.2'},0],['foreign-network',{mutate:({bridge})=>bridge.networkId='9'.repeat(64)},0],['multi-network',{mutate:({bridge})=>bridge.networkCount=2},0],['foreign-cid',{mutate:({bridge})=>bridge.id='9'.repeat(64)},0],['changed-start',{mutate:({bridge})=>bridge.startedAt='2026-10-18T23:01:00.000Z'},0],['extra-field',{mutate:({bridge})=>bridge.privateValue='PRIVATE'},0],['address-drift',{mutate:({bridgeAfter})=>bridgeAfter.address='172.22.0.3'},2],['image-drift',{mutate:({bridgeAfter})=>bridgeAfter.image='sha256:'+'9'.repeat(64)},2],['unknown-error',{bridgeError:hostile},0],['stderr',{bridgeResponse:{closed:true,timedOut:false,signal:null,code:0,out:'{}',err:'PRIVATE'}},0]];
 for(const[name,change,authCount]of cases){const h=await harness(change);let error;try{await h.api.verifyFreshBaseline(h.args);}catch(e){error=e;}assert(error,name);const projection=h.api.projectFreshBaselineFailure(error);assert.equal(projection.code,'FRESH_BASELINE_REJECTED');assert.equal(h.counts().authIndex,authCount,name);assert.equal(h.published.length,0);assert.equal(h.plan.outcome.retainRequired,true);const text=JSON.stringify(projection);assert(!text.includes('PRIVATE'));assert(!text.includes('172.22.'));assert(!text.includes('127.0.'));results.cases.push({name:'bridge-'+name,rejected:true,stage:projection.stage,explicitAuthCount:authCount});}
 assert.equal(reads,0);results.cases.push({name:'bridge-unknown-getters',getterReads:reads});
});
