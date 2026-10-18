import test from 'node:test';
import assert from 'node:assert/strict';
import * as crypto from 'node:crypto';
import * as constantsFs from 'node:fs';
import * as path from 'node:path';
import * as url from 'node:url';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {guardFreshNativeDispatch,assertFreshDispatchReady} from '../stage/scripts/fresh-native-dispatch.mjs';
const run='f1454aea9d484aeea2479ac98adc1052',owner='a224-a119_ui-'+run;
const entryUrl=new URL('../stage/scripts/assembled-entry.mjs',import.meta.url);
const source=await readFile(entryUrl,'utf8');
const hash=x=>crypto.createHash('sha256').update(x).digest('hex');
const safe=x=>JSON.parse(JSON.stringify(x));
async function load(source,file,exports){const context=vm.createContext({Object,JSON,Date,Error,Buffer,process:{argv:[],pid:123,getuid:()=>501},structuredClone,console,AbortSignal,setTimeout,clearTimeout});const module=new vm.SourceTextModule(source,{context,identifier:file.href,initializeImportMeta:meta=>{meta.url=file.href;}});await module.link(async specifier=>{const values=exports[specifier];assert(values,'unexpected test dependency '+specifier);const keys=Object.keys(values);return new vm.SyntheticModule(keys,function(){for(const key of keys)this.setExport(key,values[key]);},{context});});await module.evaluate();return module.namespace;}
async function fixture(mode='success'){
 const calls=[],controller=new AbortController(),manifest=JSON.stringify({files:[]}),capability={fixedTest:true};let current=null;
 const approval=JSON.stringify({status:'APPROVED',runId:run,scopeDigest:'scope',assemblyManifestSha256:hash(manifest),operator:'codex',normalUiLogin:true,originalForms:true});
 const plan={task:'A119_UI',runId:run,runDir:'/private/tmp/test-only',sourceRoot:'/private/tmp/test-only/project',formalProject:'/Users/linzhenyue/Projects/JDY 推理补完',assemblyManifestSha256:hash(manifest),approvalFile:'/fixed-test/approval',approvalSha256:hash(approval),scopeDigest:'scope',admission:{source:'A119_UI',approved:true},inputPins:[],outcome:{sqlUnknown:false,sqlPending:false,httpUnknown:false,httpPending:0,clientUnknown:false,receiptUnknown:false,retainRequired:false},journalDirectory:'/fixed-test/journal',ports:{pg:54277,redis:63277,backend:18277,frontend:15277},network:{},owner,resourceOwner:owner,resourceMode:'FRESH_OWNED_SUBSTRATE_PRESERVE_PRIOR_FAILURES',docker:{daemonId:'fixed-test-daemon'},containers:['pg','redis'].map(role=>({role,name:owner+'-'+role,image:'sha256:'+(role==='pg'?'1':'2').repeat(64)}))};
 const state={network:{id:'3'.repeat(64),Name:owner+'-network'},volumes:['pg','redis'].map(role=>({role,Name:owner+'-'+role})),containers:plan.containers.map((x,i)=>({...x,id:String(i+4).repeat(64),running:true,startedAt:'2026-10-19T00:00:00Z'})),pending:[],unknown:false};
 const runtime={state,provision:async()=>calls.push('provision'),drainClients:async()=>calls.push('drain'),cleanup:async()=>{calls.push('cleanup');return {closed:true};}};
 const io={captureHost:async()=>({pid:123}),fixedPortEmpty:async()=>true};
 const backend={evidence:()=>({current,pending:false,unknown:false}),stopExactBackendContainer:async()=>{calls.push('close-business');current=null;}};
 const actualOwner={run:async()=>{calls.push('business');return {ok:true};},closeClients:async()=>{calls.push('clients');return {resourcesRemaining:0,errors:[]};},drained:async()=>true,publicOutcome:()=>({closed:true})};
 const builtins={'node:assert/strict':{default:assert},'node:fs/promises':{readFile:async f=>Buffer.from(f===plan.approvalFile?approval:manifest)},'node:fs':{constants:constantsFs.constants},'node:path':{default:path},'node:url':{fileURLToPath:url.fileURLToPath,pathToFileURL:url.pathToFileURL},'node:crypto':{createHash:crypto.createHash}};
 const exports={...builtins,
  './fresh-native-dispatch.mjs':{guardFreshNativeDispatch,assertFreshDispatchReady},
  './fresh-baseline.mjs':{verifyFreshBaseline:async()=>{calls.push('baseline');if(mode==='baseline-failure')throw Error('FIXED_FAKE');assert.equal(current,null);return {capability,proof:{}};},projectFreshBaselineFailure:()=>null},
  './actor-ownership.mjs':{projectActorOwnershipFailure:()=>null},
  './fresh-backend-lifecycle.mjs':{projectFreshBackendFailure:()=>null,createFreshBackendLifecycle:()=>({startMigration:async()=>{calls.push('migration-start');current={id:'migration'};},closeMigration:async h=>{assert.deepEqual(safe(h),{status:200,authenticated:false,bodyFinished:true});calls.push('migration-close');current=null;},startBusiness:async cap=>{assert.equal(cap,capability);calls.push('business-start');current={id:'business'};if(mode==='cancel-after-start')controller.abort();},evidence:()=>({starts:2})})},
  './assembly-substrate-ready.mjs':{waitAssemblySubstrate:async()=>{calls.push('substrate-ready');plan.pgReadiness={cid:state.containers[0].id};return {redisReady:true};}},
  './local-runtime.mjs':{createRuntime:()=>runtime,concreteNativeIO:()=>io,privateAtomicJournal:()=>async()=>calls.push('persist'),verifyInputPins:async()=>{},createBackendContainerPhases:()=>backend,nativePreflight:async()=>{calls.push('native-preflight');if(mode==='cancel-preflight')controller.abort();}},
  './a119-native-owner.mjs':{createA119NativeOwner:()=>{calls.push('owner');return actualOwner;}},
  './helpers/login-dom-contract.mjs':{publicDomDiagnostic:x=>x},
  './future-initializer.mjs':{assertAssemblyConfiguration:()=>{},admitAssemblyProposal:()=>{},claimAssemblyOnce:()=>{},initializeAssemblyPrivate:()=>{},writeAssemblyNativeOwner:async()=>calls.push('native-owner'),startAssemblyProxy:async()=>{calls.push('proxy');return {close:async()=>calls.push('proxy-close')};},waitAssemblyHealth:async()=>{calls.push('health');return {status:200,authenticated:false,bodyFinished:true};},provisionAssemblyActors:async(...args)=>{controller.signal.throwIfAborted();assert.equal(args[6].baseline,capability);calls.push('actors-durable');},cleanupAssemblyPrivate:()=>{}}
 };
 const module=await load(source,entryUrl,exports);
 const writePublic=async(name,value)=>{calls.push('publish:'+name);return {durable:true};};
 return {module,plan,calls,controller,writePublic};
}
test('real entry orders fresh creation, closed migration, baseline, business, actor ownership and final cleanup',async()=>{
 const f=await fixture();const result=await f.module.runAssembledCandidate(f.plan,{chromium:{launch(){}},signal:f.controller.signal,writePublic:f.writePublic,onPublicReceipt:async()=>{}});
 assert.equal(result.body.ok,true);assert.equal(result.closeout.nativeCleanupCompleted,true);
 assert.deepEqual(f.calls.filter(x=>['provision','substrate-ready','migration-start','migration-close','baseline','business-start','actors-durable','owner','business','clients','close-business','proxy-close','drain','cleanup'].includes(x)),['provision','substrate-ready','migration-start','migration-close','baseline','business-start','actors-durable','owner','business','clients','close-business','proxy-close','drain','cleanup']);
 assert(f.calls.indexOf('publish:fresh-resources.json')<f.calls.indexOf('migration-start'));assert.equal(f.plan.outcome.retainRequired,false);
});
test('entry baseline refusal and post-start cancellation close independent processes and retain before actor/business work',async()=>{
 for(const mode of ['baseline-failure','cancel-after-start']){const f=await fixture(mode);const result=await f.module.runAssembledCandidate(f.plan,{chromium:{launch(){}},signal:f.controller.signal,writePublic:f.writePublic,onPublicReceipt:async()=>{}});assert.equal(result.body,null);assert.equal(result.closeout.nativeCleanupAttempted,false);assert(!f.calls.includes('actors-durable')&&!f.calls.includes('business')&&!f.calls.includes('cleanup'));assert(f.calls.includes('proxy-close'));assert.equal(f.plan.outcome.retainRequired,true);if(mode==='baseline-failure')assert(!f.calls.includes('business-start'));else assert(f.calls.includes('close-business'));}
});
test('new public HTTP receipts accept only the two added finite operations and reject extra data',async()=>{
 const f=await fixture();for(const operation of ['CREATE_MASTER_DATA','AUDIT_MASTER_DATA']){const row={kind:'A119_HTTP',runId:run,caseLabel:'normal',operation,phase:'COMPLETE',status:operation==='CREATE_MASTER_DATA'?201:200,bodyFinished:true};assert.deepEqual(safe(f.module.projectOperatorReceipt(row,run)),row);assert.throws(()=>f.module.projectOperatorReceipt({...row,privateData:'fixed-fake'},run));}assert.throws(()=>f.module.projectOperatorReceipt({kind:'A119_HTTP',runId:run,caseLabel:'normal',operation:'DELETE_ANYTHING',phase:'COMPLETE',status:200,bodyFinished:true},run));
});

test('entry refuses cancelled preflight before any provision and reports only planned resource quantities',async()=>{
 const f=await fixture('cancel-preflight');const result=await f.module.runAssembledCandidate(f.plan,{chromium:{launch(){}},signal:f.controller.signal,writePublic:f.writePublic,onPublicReceipt:async()=>{}});assert.equal(result.body,null);assert(!f.calls.includes('provision'));assert(!f.calls.includes('migration-start'));assert(!f.calls.includes('cleanup'));assert.equal(f.plan.outcome.retainRequired,true);assert(!source.includes('newBaseResourcesCreated:'));assert(source.includes('plannedBaseResources:'));
});
