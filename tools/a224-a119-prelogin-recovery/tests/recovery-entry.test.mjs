import test from 'node:test';
import assert from 'node:assert/strict';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import path from 'node:path';
import * as url from 'node:url';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {defineRecoveryProposal,admitRecoveryProposal,bindRecoveryPublicPlan,SOURCE_RUN,RECOVERY_ATTEMPT,RECOVERY_PHASE} from '../stage/scripts/recovery-plan.mjs';
const file=new URL('../stage/scripts/assembled-entry.mjs',import.meta.url),source=await readFile(file,'utf8');
const external=JSON.parse(await readFile(new URL('../EXTERNAL-INPUTS.json',import.meta.url),'utf8'));
const sha=x=>crypto.createHash('sha256').update(x).digest('hex'),safe=x=>JSON.parse(JSON.stringify(x));
async function fixture(mode='success'){
 const calls=[],controller=new AbortController(),manifest={files:[]},manifestText=JSON.stringify(manifest),capability={},created=[];
 const proposal=defineRecoveryProposal({task:'A119_UI',runId:SOURCE_RUN,attemptId:RECOVERY_ATTEMPT,assemblyManifestSha256:sha(manifestText),externalInputsSha256:'b'.repeat(64)});
 const approval={...proposal,status:'APPROVED',approvalId:'FIXED_TEST_RECOVERY',scopeDigest:sha(JSON.stringify(proposal)),oneRun:true,retainedSubstrateReuseApproved:true,automaticPasswordLogin:true,passwordSubmissionByTool:true,normalUiLogin:true,originalForms:true,initialProvisioning:false,formalWrites:false,actorBootstrap:false,passwordReset:false};
 const plan=bindRecoveryPublicPlan(admitRecoveryProposal(proposal,approval),{external,manifest});plan.approvalFile='/fixed-public-test/approval';plan.approvalSha256=sha(JSON.stringify(approval));plan.outcome={sqlUnknown:false,sqlPending:false,httpUnknown:false,httpPending:0,clientUnknown:false,receiptUnknown:false,retainRequired:false};
 let current=null,phases=0,createReceipt=null;const state={adoption:null,pending:[],unknown:false};
 const io={captureHost:async()=>{calls.push('driver');return {pid:123};}};
 const runtime={state,adoptVerifiedPreloginSubstrate:async(cap)=>{calls.push('consume');assert.equal(cap,capability);if(mode==='consume-failure')throw Error('FIXED_PRIVATE_FAILURE');const proof={state:'OWNED_PRELOGIN_RECOVERY_READY',runId:SOURCE_RUN,attemptId:RECOVERY_ATTEMPT};state.adoption=proof;return proof;},assertCurrentIdentity:async()=>calls.push('identity'),drainClients:async()=>calls.push('drain'),cleanup:async()=>{calls.push('native-cleanup');return {closed:true};}};
 const backend={evidence:()=>({current,phases,createReceipt,pending:false,unknown:false}),startBackendContainerPhase:async(phase)=>{calls.push('backend-start');assert.equal(phase,RECOVERY_PHASE);current={id:'c'.repeat(64),phase};phases++;createReceipt={closed:true,code:0,returnedID:current.id};return current;},stopExactBackendContainer:async()=>{calls.push('backend-close');current=null;}};
 const owner={run:async()=>{calls.push('business');return {ok:mode!=='business-failure'};},closeClients:async()=>{calls.push('clients-close');return {resourcesRemaining:0,errors:[]};},drained:async()=>true,publicOutcome:()=>({clientsClosed:true})};
 const clean=()=>{controller.signal.throwIfAborted();assert(!plan.outcome.retainRequired);};
 const deps={
  'node:assert/strict':{default:assert},'node:fs/promises':{readFile:async p=>Buffer.from(p===plan.approvalFile?JSON.stringify(approval):manifestText)},'node:fs':{constants:fs.constants},'node:path':{default:path},'node:url':{fileURLToPath:url.fileURLToPath,pathToFileURL:url.pathToFileURL},'node:crypto':{createHash:crypto.createHash},
  './prelogin-recovery.mjs':{preparePreloginRecovery:async({plan:p,io:x})=>{calls.push('prepare');assert.equal(p,plan);assert.equal(x,io);if(mode==='prepare-failure')throw Error('FIXED_PRIVATE_FAILURE');return {capability,proof:{}};},projectPreloginRecoveryFailure:()=>null},
  './recovery-native-dispatch.mjs':{assertRecoveryDispatchReady:clean,createRecoveryDispatchGate:()=>({io,arm:({capability:cap,runtime:r,publication})=>{calls.push('arm');assert.equal(cap,capability);assert.equal(r,runtime);clean();assert(publication.durable);},evidence:()=>({})})},
  './recovery-plan.mjs':{bindRecoveryPublicPlan,RECOVERY_PHASE},
  './local-runtime.mjs':{createRuntime:(p,x)=>{calls.push('runtime');assert.equal(p,plan);assert.equal(x,io);return runtime;},concreteNativeIO:()=>io,privateAtomicJournal:()=>async()=>calls.push('journal'),verifyInputPins:async()=>{},createBackendContainerPhases:()=>backend,nativePreflight:async()=>{}},
  './a119-native-owner.mjs':{createA119NativeOwner:()=>{calls.push('owner');return owner;}},'./helpers/login-dom-contract.mjs':{publicDomDiagnostic:x=>x},
  './future-initializer.mjs':{assertAssemblyConfiguration:()=>{},admitAssemblyProposal:admitRecoveryProposal,claimAssemblyOnce:async()=>{},initializeAssemblyPrivate:async(p,_external,_manifest,{recoveryCapability})=>{calls.push('initialize');assert.equal(p,plan);assert.equal(recoveryCapability,capability);plan.backend.phaseConfigs[RECOVERY_PHASE]={sha256:'d'.repeat(64)};return {plan,created};},writeAssemblyNativeOwner:async()=>calls.push('native-owner'),startAssemblyProxy:async()=>{calls.push('proxy-start');return {close:async()=>calls.push('proxy-close')};},waitAssemblyHealth:async()=>{calls.push('health');if(mode==='health-failure')throw Error('FIXED_PRIVATE_HEALTH');return {status:200,authenticated:false,bodyFinished:true};},cleanupAssemblyPrivate:async()=>{throw Error('not called by candidate');}}
 };
 const context=vm.createContext({Object,JSON,Buffer,Error,Date,structuredClone,process:{argv:[],pid:123,getuid:()=>501},setTimeout,clearTimeout,AbortSignal,console});
 const module=new vm.SourceTextModule(source,{context,identifier:file.href,initializeImportMeta:m=>m.url=file.href});await module.link(async spec=>{const values=deps[spec];assert(values,'unexpected '+spec);return new vm.SyntheticModule(Object.keys(values),function(){for(const[k,v]of Object.entries(values))this.setExport(k,v);},{context});});await module.evaluate();
 const writePublic=async(name)=>{calls.push('publish:'+name);if(name==='prelogin-recovery-consumed.json'){if(mode==='publication-failure'){plan.outcome.receiptUnknown=true;throw Error('FIXED_PRIVATE_PUBLICATION');}if(mode==='cancel-publication')controller.abort();}return {durable:true};};
 return {calls,plan,created,run:()=>module.namespace.runAssembledCandidate(plan,{external,manifest,signal:controller.signal,writePublic,onPublicReceipt:async()=>{},loadBrowser:async()=>{calls.push('load-browser');return {launch(){}};}})};
}
test('real recovery entry prepares then initializes then consumes durably before one backend and original business cleanup',async()=>{
 const f=await fixture();const {execution,initialized}=await f.run();assert(execution.body.ok&&execution.recoveryAdmissionCompleted&&execution.closeout.nativeCleanupCompleted);assert.equal(initialized.created,f.created);
 const names=['prepare','initialize','driver','runtime','consume','publish:prelogin-recovery-consumed.json','arm','proxy-start','native-owner','backend-start','health','load-browser','owner','business','clients-close','backend-close','proxy-close','drain','native-cleanup'];assert.deepEqual(f.calls.filter(x=>names.includes(x)),names);assert.equal(f.plan.outcome.retainRequired,false);
});
test('prepare consume and adoption-publication refusal or cancellation never starts proxy backend browser or business',async()=>{
 for(const mode of ['prepare-failure','consume-failure','publication-failure','cancel-publication']){const f=await fixture(mode);const {execution}=await f.run();assert.equal(execution.body,null);assert.equal(execution.closeout.nativeCleanupAttempted,false);for(const call of ['proxy-start','backend-start','load-browser','business','native-cleanup'])assert(!f.calls.includes(call),mode+' '+call);assert.equal(f.plan.outcome.retainRequired,true);assert(!JSON.stringify(safe(execution)).includes('FIXED_PRIVATE'));}
});
test('post-start health failure closes the exact backend and proxy while business failure never deletes substrate',async()=>{
 for(const mode of ['health-failure','business-failure']){const f=await fixture(mode);const {execution}=await f.run();assert.equal(execution.closeout.nativeCleanupAttempted,false);assert(f.calls.includes('backend-close')&&f.calls.includes('proxy-close'));assert(!f.calls.includes('native-cleanup'));if(mode==='health-failure')assert(!f.calls.includes('load-browser'));else assert.equal(execution.body.ok,false);}
});
