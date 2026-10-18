import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import * as diagnostics from '../stage/scripts/helpers/a151-public-diagnostics.mjs';
const sourceURL=new URL('../stage/scripts/migration-run.mjs',import.meta.url),source=await readFile(sourceURL,'utf8');
const leafPath=fileURLToPath(new URL('../stage/scripts/a151-native-case.mjs',import.meta.url));
const leafSha=createHash('sha256').update(await readFile(leafPath)).digest('hex');
const runId='a15110190133',database='jdy_a151_mig_'+runId;
const errorCode=code=>Object.assign(new Error('PRIVATE_SENTINEL'),{code});
async function scenario(options={}){
 const events=[],written=new Map(),aborter=new AbortController();let sensitiveReads=0;
 const context=vm.createContext({AbortController,setTimeout,clearTimeout,process:{argv:[]}});
 const synth=(id,values)=>new vm.SyntheticModule(Object.keys(values),function(){for(const [key,value] of Object.entries(values))this.setExport(key,value);},{context,identifier:id});
 const http=()=>({unknown:options.httpUnknown===true,pending:false,reserved:false,backupAttempts:0,restoreAttempts:1});
 const manual={async close(){events.push('manual-close');},closeOutcome:()=>({settled:true,clientsClosed:true,frontendClosed:true,drained:true,cancelled:false,errors:[],normalLogoutVerified:true}),drained:()=>true,httpOutcome:http,receipts:()=>[]};
 const native={async provision(){events.push('provision');},processesClosed(){events.push('native-processesClosed');return options.notClosed?false:true;},async startBackend(db,phase){events.push(['native-start',db,phase]);if(phase==='restore'&&options.startFails)throw errorCode('RESTORE_START_FAILED');if(phase==='restore'&&options.cancelDuringStart)aborter.abort();return {phase};},async closeNative({retainData}){events.push(['cleanup',retainData]);return {cleanupComplete:!retainData,retainData,errors:[]};},cancel(){events.push('cancel-native');}};
 const fs={async writeFile(file,bytes,opts){assert.equal(opts.flag,'wx');assert.equal(opts.mode,0o600);assert(!written.has(file));written.set(file,JSON.parse(bytes));}};
 const module=new vm.SourceTextModule(source,{context,identifier:sourceURL.href,initializeImportMeta(meta){meta.url=sourceURL.href;}});
 await module.link(async spec=>{
  if(spec==='node:fs/promises')return synth(spec,fs);
  if(spec.startsWith('node:'))return synth(spec,await import(spec));
  if(spec==='./migration-case-support.mjs')return synth(spec,{caseScope:()=>{},canonical:JSON.stringify,sha256:()=>{}});
  if(spec==='./a141-native.mjs')return synth(spec,{createA141Native:()=>native});
  if(spec==='./a141-manual-provider.mjs')return synth(spec,{createA141ManualProvider:({nativeOwner})=>{assert.equal(nativeOwner,native);return manual;}});
  if(spec==='./a141-frontend.mjs')return synth(spec,{verifyFrozenFrontend:()=>{}});
  if(spec==='./a141-pinned-browser.mjs')return synth(spec,{loadPinnedChromium:()=>{throw Error('browser must be injected');}});
  if(spec==='./local-runtime.mjs')return synth(spec,{verifyInputPins:()=>{},nativePreflight:()=>{},concreteNativeIO:()=>{}});
  if(spec==='./helpers/a151-historical-preparation.mjs')return synth(spec,{prepareA151Historical:()=>{throw Error('not used in driver unit');}});
  if(spec==='./helpers/a151-public-diagnostics.mjs')return synth(spec,diagnostics);
  if(spec==='./a151-native-case.mjs')return synth(spec,{runA151NativeRestore:async owner=>{
   await owner.startBackend(database,'current');
   if(options.skipWindow){await owner.startBackend(database,'restore');return {ok:true};}
   const closed=owner.processesClosed();assert.equal(typeof closed,'boolean');
   if(!closed)throw errorCode('PROCESSES_NOT_CLOSED');
   if(options.reenter)owner.processesClosed();
   if(options.sqlUnknown)owner.sqlOutcomeUnknown=true;
   if(options.receiptFailure)throw errorCode('COMPAT_RECEIPT_WRITE_FAILED');
   if(options.assertFailure){const e=new Error();e.code='ERR_ASSERTION';e.operator='deepStrictEqual';e.stack=`Error: PRIVATE_SENTINEL\n at runA151NativeRestore (file://${leafPath}:210:3)`;for(const k of ['message','actual','expected'])Object.defineProperty(e,k,{get(){sensitiveReads++;throw Error('private getter');}});throw e;}
   await owner.startBackend(options.wrongDatabase?'unowned':database,'restore');
   return {task:'A151',ordinal:134,ok:!options.leafFalse};
  }});
  throw Error('unbound '+spec);
 });await module.evaluate();
 const plan={task:'A151',runId,databases:[database],planSha256:'f'.repeat(64),maxValidationWallMs:10000,evidenceRoot:'/synthetic/a151',clientOwners:[],inputPins:[{path:leafPath,realpath:leafPath,sha256:leafSha}],historicalPreparation:{target:107,cacheFiles:36,privatePins:38}};
 const result=await module.namespace.runMigrationDriver(plan,{chromium:{},signal:aborter.signal});
 return {result,events,written,sensitiveReads};
}
test('completed compatibility window plus normal logout and known cleanup can accept leaf',async()=>{const w=await scenario();assert.equal(w.result.ok,true);assert.deepEqual({...w.result.compatibilityWindow},{entered:true,settled:true,unsettled:false});assert.equal(w.result.cleanup.retainData,false);assert.equal(w.events.filter(e=>Array.isArray(e)&&e[0]==='cleanup').length,1);assert(w.events.indexOf('manual-close')<w.events.findIndex(e=>Array.isArray(e)&&e[0]==='cleanup'));});
for(const [name,options] of [['receipt after commit fails',{receiptFailure:true}],['restore start fails',{startFails:true}],['cancel during restore start',{cancelDuringStart:true}],['wrong database',{wrongDatabase:true}],['window reentry',{reenter:true}],['SQL unknown',{sqlUnknown:true,receiptFailure:true}]])test('first cleanup retains when '+name,async()=>{const w=await scenario(options);assert.equal(w.result.ok,false);assert.equal(w.result.compatibilityWindow.entered,true);assert.equal(w.result.compatibilityWindow.unsettled,true);assert.equal(w.result.compatibilityWindow.settled,false);assert.equal(w.result.cleanup.retainData,true);assert.equal(w.events.filter(e=>Array.isArray(e)&&e[0]==='cleanup').length,1);});
test('false processesClosed preserves synchronous result without opening compatibility window',async()=>{const w=await scenario({notClosed:true});assert.equal(w.result.ok,false);assert.equal(w.result.compatibilityWindow.entered,false);assert.equal(w.result.compatibilityWindow.unsettled,false);assert.equal(w.result.cleanup.retainData,false);});
test('restore cannot bypass compatibility window',async()=>{const w=await scenario({skipWindow:true});assert.equal(w.result.ok,false);assert.equal(w.result.compatibilityWindow.settled,false);assert(!w.events.some(e=>Array.isArray(e)&&e[0]==='native-start'&&e[2]==='restore'));});
test('settled compatibility does not mask HTTP unknown or failed leaf',async()=>{const h=await scenario({httpUnknown:true});assert.equal(h.result.compatibilityWindow.settled,true);assert.equal(h.result.ok,false);assert.equal(h.result.cleanup.retainData,true);const f=await scenario({leafFalse:true});assert.equal(f.result.ok,false);assert.equal(f.result.cleanup.retainData,false);});
test('assertion failure keeps owned source frame without sensitive fields and retains window',async()=>{const w=await scenario({assertFailure:true});assert.equal(w.result.failure.code,'ERR_ASSERTION');assert.equal(w.result.failure.location.sourceSha256,leafSha);assert.equal(w.result.failure.location.line,210);assert.equal(w.result.failure.operator,'deepStrictEqual');assert.equal(w.sensitiveReads,0);assert(!JSON.stringify([...w.written.values()]).includes('PRIVATE_SENTINEL'));assert.equal(w.result.cleanup.retainData,true);});
