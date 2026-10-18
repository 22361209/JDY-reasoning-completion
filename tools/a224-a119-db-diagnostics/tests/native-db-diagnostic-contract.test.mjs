import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {constants} from 'node:fs';

const nativeUrl=new URL('../stage/scripts/retained-substrate.mjs',import.meta.url);
const contractUrl=new URL('../stage/scripts/retained-db-contract.mjs',import.meta.url);
const [nativeSource,contractSource]=await Promise.all([readFile(nativeUrl,'utf8'),readFile(contractUrl,'utf8')]);
const runId='d153b44a087f43ae99fce6b434a37607';
const daemonId='1bce7378-0b88-44f3-b830-75868814963a';
const secret='FAKE_PRIVATE_ERROR_PROPERTY_NEVER_PROJECTED_0445';
const counts=['contractVersion','foreignClients','preparedTransactions','publicSchemaCount','unexpectedSchemas','temporaryObjects','plpgsqlExtensionCount','extensionCount','unexpectedExtensions','cryptoExtensionCount','tableCount','missingTables','unexpectedTables','unsafeTables','sequenceCount','unexpectedSequences','functionCount','unexpectedFunctions','unexpectedTypes','otherObjects','applicationObjectCount'];
const booleans=['databaseMatches','roleMatches','readOnly','flywayPresent'];
const outcome=()=>({sqlUnknown:false,sqlPending:false,httpUnknown:false,httpPending:0,clientUnknown:false,receiptUnknown:false,retainRequired:false});
const plain=x=>JSON.parse(JSON.stringify(x));
const commandOk=out=>({out,err:'',code:0,signal:null,closed:true,timedOut:false});
function metadata(complete=false){return {...Object.fromEntries(counts.map(k=>[k,0])),contractVersion:1,publicSchemaCount:1,plpgsqlExtensionCount:1,extensionCount:complete?2:1,cryptoExtensionCount:complete?1:0,tableCount:complete?105:0,missingTables:complete?0:105,sequenceCount:complete?7:0,functionCount:complete?3:0,applicationObjectCount:complete?115:0,databaseMatches:true,roleMatches:true,readOnly:true,flywayPresent:complete,catalogFingerprint:'a'.repeat(32)};}

async function fixture({meta=metadata(),data={},poison=false,unknownError=null,wrongStage=false,round='PREPARE'}={}){
 const context=vm.createContext({Buffer,structuredClone,process:{getuid:()=>501}});
 const synthetic=entries=>new vm.SyntheticModule(Object.keys(entries),function(){for(const[k,v]of Object.entries(entries))this.setExport(k,v);},{context});
 const crypto=synthetic({createHash});
 // The real frozen contract creates and recognizes its own Error instances.
 const contract=new vm.SourceTextModule(contractSource,{context,identifier:contractUrl.href});
 await contract.link(spec=>{assert.equal(spec,'node:crypto');return crypto;});await contract.evaluate();
 const db=contract.namespace;let originalError,accessed=0,buildCalls=0,validateCalls=0,projectorCalls=0;
 function poisonError(error){for(const key of ['stack','message','code','actual','expected','cause','toJSON','toString'])Object.defineProperty(error,key,{configurable:true,get(){accessed++;throw new Error(secret);}});}
 const build=value=>{buildCalls++;try{if(unknownError)throw unknownError;if(wrongStage)return db.validateRetainedDbEvidence(vm.runInContext('({})',context));return db.buildRetainedDataProbe(value);}catch(error){originalError=error;if(poison)poisonError(error);throw error;}};
 const validate=value=>{validateCalls++;try{return db.validateRetainedDbEvidence(value);}catch(error){originalError=error;if(poison)poisonError(error);throw error;}};
 const dependencies={
  'node:crypto':crypto,'node:fs':synthetic({constants}),'node:fs/promises':synthetic({}),
  './local-runtime.mjs':synthetic(Object.fromEntries(['parseDockerInspect','exactContainerIdentity','allocationMatches','startedContainerMatchesCreated','stoppedContainerMatchesRunning','backendSecurityMatches'].map(k=>[k,()=>{throw Error('RESOURCE_CALL_FORBIDDEN');}]))),
  './retained-db-contract.mjs':synthetic({retainedDbProbeSql:db.retainedDbProbeSql,buildRetainedDataProbe:build,validateRetainedDbEvidence:validate,projectRetainedDbFailure:error=>{projectorCalls++;return db.projectRetainedDbFailure(error);}})
 };
 // Only the test's VM string exposes private native functions. Production exports are unchanged.
 const native=new vm.SourceTextModule(nativeSource+'\nexport const testHooks={dbState,safeFailure};',{context,identifier:nativeUrl.href});
 await native.link(spec=>{assert.ok(dependencies[spec]);return dependencies[spec];});await native.evaluate();
 const api=native.namespace,runDir='/private/tmp/a224-a119_ui-'+runId,calls=[];
 const c={plan:{task:'A119_UI',runId,runDir,claimDirectory:runDir+'-approval',owner:api.RESOURCE_OWNER,outcome:outcome()},external:{toolPath:'/fake/frozen/path'},phase:'DB_CONTRACT',sqlRound:round,sqlProbes:[],io:{async command(executable,args,options){
  assert.equal(executable,'docker');calls.push({args,options});if(args[2]==='info')return commandOk(daemonId);assert.ok(args.includes('psql'));return commandOk(JSON.stringify(options.stdin===db.retainedDbProbeSql?meta:data));
 }}};
 async function failure(){let captured;try{await api.testHooks.dbState(c);}catch(error){captured=error;}assert.ok(captured,'expected fixed refusal');const wrapped=api.testHooks.safeFailure(c,captured);return {error:wrapped,projection:api.projectRetainedFailure(wrapped)};}
 return {api,db,c,calls,failure,get originalError(){return originalError;},get accessed(){return accessed;},get buildCalls(){return buildCalls;},get validateCalls(){return validateCalls;},get projectorCalls(){return projectorCalls;}};
}

function knownSqlAndRetained(f,p,expectedCommands){
 assert.equal(f.c.plan.outcome.sqlUnknown,false);assert.equal(f.c.plan.outcome.sqlPending,false);assert.equal(f.c.plan.outcome.retainRequired,true);
 assert.equal(p.sqlProbes.length,expectedCommands);for(const row of p.sqlProbes){assert.equal(row.category,'SUCCESS');assert.equal(row.jsonParseSucceeded,true);assert.equal(row.closed,true);assert.equal(row.exitCode,0);}
 assert.equal(f.calls.filter(x=>x.args.includes('psql')).length,expectedCommands);assert.ok(!JSON.stringify(p).includes(secret));
}

test('real BUILD_DATA_PROBE error identity bridges precise metadata rejection after one known SQL success',async()=>{
 const meta=metadata();meta.unexpectedSchemas=1;const f=await fixture({meta}),{projection:p}=await f.failure();
 assert.equal(p.code,'RETAINED_DB_CONTRACT_REJECTED');assert.equal(p.phase,'DB_CONTRACT');assert.equal(p.round,'PREPARE');
 assert.equal(p.dbContract.contractVersion,1);assert.equal(p.dbContract.code,'RETAINED_DB_UNEXPECTEDSCHEMAS');assert.equal(p.dbContract.stage,'BUILD_DATA_PROBE');assert.equal(p.dbContract.metadata.counts.unexpectedSchemas,1);assert.equal(p.dbContract.metadata.shapeValid,true);assert.equal(p.dbContract.metadata.fingerprintValid,true);
 assert.deepEqual(plain(p.dbContract),plain(f.db.projectRetainedDbFailure(f.originalError)));assert.equal(f.validateCalls,0);knownSqlAndRetained(f,p,1);
});

test('real VALIDATE_EVIDENCE data refusal bridges separately and preserves completed probe receipts',async()=>{
 const f=await fixture({meta:metadata(true),data:{[secret]:secret},round:'CONSUME'}),{projection:p}=await f.failure();
 assert.equal(p.code,'RETAINED_DB_CONTRACT_REJECTED');assert.equal(p.round,'CONSUME');assert.equal(p.dbContract.code,'RETAINED_DB_DATA_SHAPE');assert.equal(p.dbContract.stage,'VALIDATE_EVIDENCE');assert.equal(p.dbContract.metadata.booleans.flywayPresent,true);assert.equal(p.dbContract.metadata.counts.tableCount,105);assert.equal(f.validateCalls,1);knownSqlAndRetained(f,p,2);
 assert.deepEqual(plain(p.sqlProbes.map(x=>x.probeLabel)),['METADATA_BEFORE','COMPLETE_SEED']);
});

test('poisoned getters on the actual contract Error are never read by either bridge or public projection',async()=>{
 const meta=metadata();meta.foreignClients=1;const f=await fixture({meta,poison:true}),{error,projection:p}=await f.failure();
 assert.equal(p.dbContract.code,'RETAINED_DB_FOREIGNCLIENTS');assert.equal(f.accessed,0);knownSqlAndRetained(f,p,1);
 // Each exported projection is detached; modifying public data cannot alter the trusted source snapshot.
 p.dbContract.metadata.counts.foreignClients=0;p.dbContract.metadata.missingFields.push(secret);p.sqlProbes[0].category=secret;
 const again=f.api.projectRetainedFailure(error);assert.equal(again.dbContract.metadata.counts.foreignClients,1);assert.ok(!JSON.stringify(again).includes(secret));assert.equal(f.accessed,0);
});

test('forged unknown errors with private getters remain UNKNOWN and never obtain a dbContract receipt',async()=>{
 let touched=0;const unknown={};for(const key of ['code','message','stack','actual','expected','toJSON','toString'])Object.defineProperty(unknown,key,{get(){touched++;throw Error(secret);}});
 const f=await fixture({unknownError:unknown}),{projection:p}=await f.failure();
 assert.equal(p.code,'RETAINED_VERIFICATION_UNKNOWN');assert.equal(p.dbContract,null);assert.equal(f.db.projectRetainedDbFailure(unknown),null);assert.equal(f.api.projectRetainedFailure(unknown),null);assert.equal(touched,0);knownSqlAndRetained(f,p,1);
});

test('owned DB error from the wrong validation stage is refused instead of mislabeled',async()=>{
 const f=await fixture({wrongStage:true}),{projection:p}=await f.failure();
 assert.equal(f.db.projectRetainedDbFailure(f.originalError).stage,'VALIDATE_EVIDENCE');assert.equal(p.code,'RETAINED_VERIFICATION_UNKNOWN');assert.equal(p.dbContract,null);assert.equal(f.validateCalls,0);knownSqlAndRetained(f,p,1);
});

test('valid EMPTY_PRE_FLYWAY result still crosses both real validators with no diagnostic or retention',async()=>{
 const f=await fixture(),proof=await f.api.testHooks.dbState(f.c);assert.equal(proof.state,'EMPTY_PRE_FLYWAY');assert.equal(proof.flywayCount,0);assert.equal(f.buildCalls,1);assert.equal(f.validateCalls,1);assert.equal(f.projectorCalls,0);assert.deepEqual(f.c.plan.outcome,outcome());assert.deepEqual(plain(f.c.sqlProbes.map(x=>x.probeLabel)),['METADATA_BEFORE','METADATA_AFTER']);
});

test('preexisting SQL unknown or pending prevents validators and stays sticky',async()=>{
 for(const key of ['sqlUnknown','sqlPending']){
  const f=await fixture();f.c.plan.outcome[key]=true;const{projection:p}=await f.failure();assert.equal(f.c.plan.outcome[key],true);assert.equal(f.c.plan.outcome.retainRequired,true);assert.equal(f.calls.length,0);assert.equal(f.buildCalls,0);assert.equal(f.validateCalls,0);assert.equal(p.dbContract,null);assert.equal(p.code,'RETAINED_SHARED_OUTCOME_UNSAFE');
 }
});
