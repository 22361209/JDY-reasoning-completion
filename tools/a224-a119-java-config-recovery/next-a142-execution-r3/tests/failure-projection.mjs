// New affected seams only. No original finance, four-case or PNG suite is run.
import assert from 'node:assert/strict';
import vm from 'node:vm';
import * as fs from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {fileURLToPath,pathToFileURL} from 'node:url';
import contract from '../contract.json' with {type:'json'};
import {GROUPS,project,projectRunResult} from '../bootstrap.mjs';
import {createDocumentNativeDriver} from '../../next-a142/finance-v4/scripts/document-native-driver.mjs';

const run='1'.repeat(32),secret='SYNTHETIC_PRIVATE_VALUE_NOT_FOR_OUTPUT';
const packageRoot=fileURLToPath(new URL('../../next-a142/finance-v4/',import.meta.url));
const corePath=packageRoot+'scripts/run-document-native.mjs';
const coreSource=await fs.readFile(corePath,'utf8');
const passedNames=['permissions','draftCasNarrowCopy','validationGuards','zeroAmountRollback','cnyUnreceived','usdFullyReceived','partiallyReceived','concurrentReturnAudit','arLockConcurrency','lifo','redSourceConflict','inventoryAndRefundGuards','saveVsSourceConcurrency'];
function partialLeaf(){return {runId:run,contract:{task:'A142'},ok:false,failure:{code:'A142_CONTROLLED_OPERATION_FAILED',message:secret},coverage:Object.fromEntries(passedNames.map(k=>[k,true])),assertions:Array.from({length:314},()=>({message:'completed original assertion',details:{private:secret}})),requests:[{body:secret}],screenshots:[],cleanup:{attempted:true,error:secret,businessRestored:false,identitiesClosed:false},ownedAccountSet:{ok:false}};}
function evidence(){return {task:'A142',started:true,admitted:true,bodyEntered:true,closed:false,unknown:true,createdActors:5,actorsRemaining:5,frontendListening:false,proxyClients:0,financeProducer:{entered:true,verified:true,unknown:true,additionalInitialActivationRows:1,additionalFixtureAdjustments:1},manual:{operator:{business:{operator:'codex',failed:false,humanLoginCount:0,apiPasswordSubmissions:0,normalUiLoginSubmissions:5,normalUiVoidSubmissions:1},seed:{operator:'codex',failed:false,humanLoginCount:0,apiPasswordSubmissions:0,normalUiLoginSubmissions:1,normalUiVoidSubmissions:0}},normalUiLoginCount:6,baselineSeedAdminUiLogins:1,originalBusinessUiLogins:5,normalUiVoidCount:1,humanLoginCount:0,apiPasswordSubmissions:0,notExecuted:[],browserStarts:1,maxBrowserStarts:2,peakBrowsers:1,peakContexts:5,contextLimit:6}};}
async function coreWith(driver){
 const context=vm.createContext({process:{argv:[]},Buffer});
 const entries={
  'node:assert/strict':{default:assert},'node:vm':{default:vm},
  'node:fs/promises':{readFile:()=>{throw Error(secret);},lstat:()=>{throw Error(secret);}},
  'node:url':{pathToFileURL},
  './document-native-driver.mjs':{validateDocumentPlan:p=>assert.equal(p.task,'A142'),createDocumentNativeDriver:()=>driver}
 };
 const module=new vm.SourceTextModule(coreSource,{context,initializeImportMeta:meta=>{meta.url=pathToFileURL(corePath).href;}});
 await module.link(name=>{assert(Object.hasOwn(entries,name));const values=entries[name];return new vm.SyntheticModule(Object.keys(values),function(){for(const [key,value] of Object.entries(values))this.setExport(key,value);},{context});});
 await module.evaluate();return module.namespace.runDocumentPlan({task:'A142'});
}
const cases=[];let raw,finite;
cases.push(['SETTLED_LEAF_SURVIVES_POST_VERIFY_AND_CLEANUP_FAILURE',async()=>{
 const dormant=createDocumentNativeDriver({journalDirectory:'/synthetic-never-opened'},{fsIO:new Proxy({}, {get(){throw Error(secret);}})});
 const descriptor=Object.getOwnPropertyDescriptor(dormant,'leafResult');assert.equal(typeof descriptor.get,'function');assert.equal(descriptor.set,undefined);assert.equal(dormant.leafResult,null);assert.throws(()=>{dormant.leafResult={};});
 const leaf=partialLeaf();let getterReads=0;
 raw=await coreWith({async run(){throw Error('A142_FINANCE_PRODUCER_RETAIN');},async cleanup(){throw Error('DOCUMENT_RETAIN_UNKNOWN_NATIVE_WRITE');},get leafResult(){getterReads++;return leaf;},evidence});
 assert.equal(raw.ok,false);assert.equal(raw.outcome,leaf);assert.equal(raw.error.code,'A142_FINANCE_PRODUCER_RETAIN');assert.equal(getterReads,1);
 const before=await coreWith({async run(){throw Error('DOCUMENT_FENCE_UNKNOWN');},async cleanup(){return {closed:true};},get leafResult(){return null;},evidence});
 assert.equal(before.outcome,null);assert.equal(before.ok,false);assert.equal(before.error.code,'DOCUMENT_FENCE_UNKNOWN');
 const cleanupOnly=await coreWith({async run(){return leaf;},async cleanup(){throw Error('DOCUMENT_ACTORS_NOT_CLOSED');},get leafResult(){throw Error(secret);},evidence});
 assert.equal(cleanupOnly.outcome,leaf);assert.equal(cleanupOnly.ok,false);assert.equal(cleanupOnly.error.code,'DOCUMENT_ACTORS_NOT_CLOSED');
}]);
cases.push(['FAILED_PARTIAL_SKIPS_FUTURE_PNG_AND_PRESERVES_FIRST_CODE',async()=>{
 let reads=0;const fsIO=new Proxy({}, {get(){reads++;throw Error(secret);}});
 finite=await projectRunResult({...raw,privateInputsRetained:true},run,null,{fsIO});
 assert.equal(reads,0);assert.equal(finite.status,'FAILED_RETAIN');assert.equal(finite.ok,false);assert.equal(finite.unknown,true);assert.equal(finite.groups.filter(x=>x.passed).length,13);assert.equal(finite.actorsRemaining,5);assert.equal(finite.assertionCount,314);assert.equal(finite.assertionRecordsSuccessful,true);assert.equal(finite.screenshotCount,0);assert.equal(finite.publicArtifacts.length,0);assert.equal(finite.error,'A142_CONTROLLED_OPERATION_FAILED');assert.equal(finite.businessRestored,false);
 assert(!JSON.stringify(finite).includes(secret));
 const untrusted=structuredClone(raw);untrusted.outcome.failure.code=secret;untrusted.error.code=secret;assert.equal(project(untrusted,run).error,'DOCUMENT_TARGET_FAILED');
}]);
cases.push(['SUCCESS_STILL_REQUIRES_ALL_PUBLIC_ARTIFACTS',async()=>{
 let lstatCalls=0;const proposal={inputs:{inputPins:contract.sourceModules.map(p=>({path:packageRoot+'candidate/'+p.relative,sha256:p.sha256}))}};
 const success={...raw,ok:true};
 await assert.rejects(()=>projectRunResult(success,run,proposal,{fsIO:{async lstat(){lstatCalls++;throw Error(secret);}}}));
 assert.equal(lstatCalls,1);assert.equal(project(success,run,[]).ok,false);
 const checked=spawnSync(process.execPath,['--check',packageRoot+'scripts/build-document-proposals.mjs'],{encoding:'utf8',env:{PATH:'/usr/bin:/bin',LANG:'C.UTF-8'},timeout:10000,maxBuffer:4096});assert.equal(checked.status,0);assert.equal(checked.stderr,'');
}]);
cases.push(['FAILED_RETAIN_PHYSICAL_COUNT_AND_UNCHANGED_PASS_ZERO',async()=>{
 const child=spawnSync('/Users/linzhenyue/.local/share/uv/python/cpython-3.11.15-macos-aarch64-none/bin/python3.11',['-I','-B','-S',fileURLToPath(new URL('./failure-finite.py',import.meta.url))],{input:JSON.stringify(finite),encoding:'utf8',env:{PATH:'/usr/bin:/bin',LANG:'C.UTF-8'},timeout:10000,maxBuffer:4096});
 assert.equal(child.status,0);assert.equal(child.stderr,'');const result=JSON.parse(child.stdout);assert.equal(result.status,'PASS');assert.equal(result.checks,8);
}]);
const results=[];
for(const [name,runCase] of cases){try{await runCase();results.push({case:name,status:'PASS'});}catch{results.push({case:name,status:'FAIL',code:'A142_R3_FAILURE_PROJECTION_SYNTHETIC_FAILED'});break;}}
const passed=results.length===cases.length&&results.every(x=>x.status==='PASS');
process.stdout.write(JSON.stringify({task:'A142',kind:'R3_FAILURE_PROJECTION_AFFECTED_FIRST_GROUP',status:passed?'PASS':'FAIL',cases:results,notRun:cases.length-results.length,oldTestsRerun:0,actualBusinessRuns:0,privateReads:0,nativeActions:0,browserStarts:0,fullRuns:0,automaticRetries:0})+'\n');process.exitCode=passed?0:1;
