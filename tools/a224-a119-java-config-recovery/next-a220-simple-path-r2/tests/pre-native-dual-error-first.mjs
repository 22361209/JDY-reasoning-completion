// One no-resource injection through current entry + approved-run source; all IO is in-memory.
import * as sourceFS from 'node:fs/promises';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import path from 'node:path';
import {constants} from 'node:fs';
import {pathToFileURL} from 'node:url';
const P=new URL('../',import.meta.url),read=rel=>sourceFS.readFile(new URL(rel,P),'utf8');
const entry=await read('simple-entry.mjs'),approved=await read('scripts/run-approved-document.mjs'),driver=await read('scripts/document-native-driver.mjs');
const safe=driver.slice(driver.indexOf('const SIMPLE_CODES='),driver.indexOf('const hash=x=>'));
const root='/Users/linzhenyue/Documents/Codex/2026-10-05/task/synthetic-dual-error',firstPath=root+'/evidence/A220-FIRST-FAILURE.json',resultPath=root+'/evidence/A220-RESULT.json';
const raw='synthetic-password-never-public';
const primary=Object.assign(new Error(raw+' primary'),{code:'DOCUMENT_BROWSER_EXECUTABLE_DRIFT'}),secondary=Object.assign(new Error(raw+' unlink'),{code:'DOCUMENT_PRIVATE_CLEANUP_IDENTITY_DRIFT'});
const proposal={task:'A220',runId:'synthetic',executionMode:'publication',reportingRoot:root};
const publicInputs=new Map([['/synthetic/proposal',JSON.stringify(proposal)],['/synthetic/approval','{}'],['/synthetic/ready','{}']]);
const writes=new Map(),events=[];let unlinkCalls=0,nativeCalls=0;
const fakeFS={readFile:async file=>{assert(publicInputs.has(file));return publicInputs.get(file);},lstat:async file=>{assert.equal(file,'/synthetic/private');return {isFile:()=>true,isSymbolicLink:()=>false,mode:0o600,uid:501,size:1};},realpath:async file=>file,unlink:async file=>{assert.equal(file,'/synthetic/private');unlinkCalls++;events.push('unlink-failed');throw secondary;},open:async(file,flags,mode)=>{if(flags&constants.O_CREAT){assert.equal(mode,0o600);if(writes.has(file))throw Object.assign(new Error('synthetic exists'),{code:'EEXIST'});writes.set(file,null);return {writeFile:async value=>{writes.set(file,JSON.parse(value));events.push(file===firstPath?'first-persisted':'result-persisted');},sync:async()=>{},close:async()=>{}};}return {sync:async()=>{},close:async()=>{}};}};
const processStub={argv:[],getuid:()=>501,on:()=>{},removeListener:()=>{},exitCode:undefined};
let capturedAggregate;class ObservedAggregateError extends AggregateError{constructor(errors,message){super(errors,message);capturedAggregate=this;}}
const context=vm.createContext({AbortController,process:processStub,URL,AggregateError:ObservedAggregateError});
const synthetic=(exports,id)=>new vm.SyntheticModule(Object.keys(exports),function(){for(const [key,value]of Object.entries(exports))this.setExport(key,value);},{context,identifier:id});
const modules={
 'node:assert/strict':synthetic({default:assert},'assert'),
 'node:fs/promises':synthetic(fakeFS,'in-memory-fs'),
 'node:fs':synthetic({constants},'fs-constants'),
 'node:path':synthetic({default:path},'path'),
 'node:url':synthetic({pathToFileURL},'url'),
 './initialize-document-run.mjs':new vm.SourceTextModule("export async function initializeApprovedDocument(){return {plan:{browser:{files:[]},privateCleanup:[{path:'/synthetic/private',realpath:'/synthetic/private',identity:{size:1}}]},privateInput:{value:'synthetic-private'}};}",{context,identifier:'same-realm-in-memory-initializer'}),
 './run-document-native.mjs':synthetic({assertDocumentRuntime:()=>{},runDocumentPlan:async()=>{nativeCalls++;throw new Error('NATIVE_MUST_NOT_RUN');}},'native-refused'),
 './local-runtime.mjs':synthetic({verifyInputPins:async()=>{throw primary;}},'controlled-pre-native-failure')
};
const runModule=new vm.SourceTextModule(approved,{context,identifier:'approved-current-source'}),safeModule=new vm.SourceTextModule(safe,{context,identifier:'current-safe-source'});
const entryModule=new vm.SourceTextModule(entry,{context,identifier:'entry-current-source'});
await entryModule.link(specifier=>specifier==='./scripts/run-approved-document.mjs'?runModule:specifier==='./scripts/document-native-driver.mjs'?safeModule:modules[specifier]??assert.fail('unexpected import'));
await entryModule.evaluate();
const result=await entryModule.namespace.runA220Simple(['--approved-run','/synthetic/proposal','/synthetic/approval','/synthetic/ready']);
assert.equal(result.status,'FAILED_RETAIN');assert.equal(result.ok,false);assert.equal(result.wholeOrdinalAccepted,false);
assert.equal(result.firstFailure.stage,'INITIALIZATION');assert.equal(result.firstFailure.code,primary.code);assert.equal(result.firstFailurePersisted,true);
assert.equal(result.cleanupErrors.length,1);assert.equal(result.cleanupErrors[0].stage,'NATIVE_CLEANUP');assert.equal(result.cleanupErrors[0].code,secondary.code);
assert.equal(writes.get(firstPath).firstFailure.code,primary.code);assert.equal(writes.get(resultPath).cleanupErrors.length,1);
assert(events.indexOf('first-persisted')<events.indexOf('unlink-failed'));assert.equal(unlinkCalls,1);assert.equal(nativeCalls,0);
assert.equal(processStub.exitCode,1);assert(!JSON.stringify([...writes.values()]).includes(raw));
assert.equal(capturedAggregate.message,'DOCUMENT_PRE_NATIVE_PRIVATE_CLEANUP_FAILED');assert.equal(capturedAggregate.errors[0],primary);assert.equal(capturedAggregate.errors[1],secondary);
console.log(JSON.stringify({status:'PASS',groups:1,vectors:1,currentEntryAndApprovedRunSource:true,firstBeforeCleanup:true,primaryRetained:true,secondaryCleanupRetained:true,originalAggregateMembersRetained:true,rawExcluded:true,actual:0,native:0,DB:0,browser:0,privateReads:0,oldSuites:0}));
