import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import * as diagnostics from '../stage/scripts/helpers/a147-public-diagnostics.mjs';
const sourceURL=new URL('../stage/scripts/migration-run.mjs',import.meta.url);
const source=await readFile(sourceURL,'utf8');
const leafPath=fileURLToPath(new URL('../stage/scripts/a147-native-case.mjs',import.meta.url));
const leafSha=createHash('sha256').update(await readFile(leafPath)).digest('hex');
const runId='a14710190116';
const first=()=>({kind:'A147_BUSINESS_STAGE',task:'A147',runId,sequence:1,stage:'CREATE_DATABASE',fixture:{}});
async function run({badRecord=false,writeFailure=false,unknown=false}={}){
 const events=[],written=new Map();let sensitiveReads=0;
 const context=vm.createContext({AbortController,setTimeout,clearTimeout,process:{argv:[]}});
 const synth=(id,values)=>new vm.SyntheticModule(Object.keys(values),function(){for(const [k,v] of Object.entries(values))this.setExport(k,v);},{context,identifier:id});
 const outcome=()=>({unknown,pending:false,reserved:false,backupAttempts:1,restoreAttempts:1});
 const manual={async close(){events.push('logout');},closeOutcome(){return {settled:true,clientsClosed:true,frontendClosed:true,drained:true,cancelled:false,errors:[],normalLogoutVerified:true};},drained:()=>true,httpOutcome:outcome,receipts:()=>[]};
 const native={async provision(){events.push('provision');},async closeNative({retainData}){events.push(['cleanup',retainData]);return {cleanupComplete:!retainData,retainData,errors:[]};},cancel(){}};
 const fs={async writeFile(file,bytes,options){assert.equal(options.flag,'wx');assert.equal(options.mode,0o600);events.push(['write',path.basename(file)]);if(writeFailure&&file.includes('business-stage'))throw Object.assign(new Error('PRIVATE_CREDENTIAL_SENTINEL'),{code:'EIO'});assert(!written.has(file));written.set(file,JSON.parse(bytes));}};
 const module=new vm.SourceTextModule(source,{context,identifier:sourceURL.href,initializeImportMeta(meta){meta.url=sourceURL.href;}});
 await module.link(async spec=>{
  if(spec==='node:fs/promises')return synth(spec,fs);
  if(spec.startsWith('node:'))return synth(spec,await import(spec));
  if(spec==='./migration-case-support.mjs')return synth(spec,{caseScope:()=>{},canonical:JSON.stringify,sha256:()=>{}});
  if(spec==='./a141-native.mjs')return synth(spec,{createA141Native:()=>native});
  if(spec==='./a141-manual-provider.mjs')return synth(spec,{createA141ManualProvider:()=>manual});
  if(spec==='./a141-frontend.mjs')return synth(spec,{verifyFrozenFrontend:()=>{}});
  if(spec==='./a141-pinned-browser.mjs')return synth(spec,{loadPinnedChromium:()=>{throw Error('must use injected browser');}});
  if(spec==='./local-runtime.mjs')return synth(spec,{verifyInputPins:()=>{},nativePreflight:()=>{},concreteNativeIO:()=>{}});
  if(spec==='./helpers/a147-public-diagnostics.mjs')return synth(spec,diagnostics);
  if(spec==='./a147-native-case.mjs')return synth(spec,{runA147NativeRestore:async(owner,{onProgress})=>{
   const row=first();if(badRecord)row.password='PRIVATE_CREDENTIAL_SENTINEL';await onProgress(row);events.push('progress-returned');
   const e=new Error();e.code='ERR_ASSERTION';e.operator='deepStrictEqual';e.stack=`Error: PRIVATE_CREDENTIAL_SENTINEL\n    at runA147NativeRestore (file://${leafPath}:234:5)`;
   for(const key of ['message','actual','expected'])Object.defineProperty(e,key,{get(){sensitiveReads++;throw Error('sensitive read refused');}});
   throw e;
  }});
  throw Error('unbound dependency '+spec);
 });await module.evaluate();
 const plan={task:'A147',runId,planSha256:'d'.repeat(64),maxValidationWallMs:10000,evidenceRoot:'/synthetic/a147',clientOwners:[],inputPins:[{path:leafPath,realpath:leafPath,sha256:leafSha}]};
 const result=await module.namespace.runMigrationDriver(plan,{chromium:{}});
 return {events,written,result,sensitiveReads};
}
test('failed leaf persists validated phase before assertion and exposes only pinned source location',async()=>{
 const w=await run();assert.equal(w.result.ok,false);assert.equal(w.result.result,null);assert.equal(w.result.failure.code,'ERR_ASSERTION');assert.equal(w.result.failure.operator,'deepStrictEqual');assert.equal(w.result.failure.location.sourceSha256,leafSha);assert.equal(w.result.failure.location.line,234);assert.equal(w.result.failure.location.column,5);
 assert.equal(w.result.businessProgress.length,1);assert.equal(w.written.get('/synthetic/a147/business-stage-01.json').stage,'CREATE_DATABASE');assert(w.events.findIndex(x=>Array.isArray(x)&&x[1]==='business-stage-01.json')<w.events.indexOf('progress-returned'));assert.equal(w.sensitiveReads,0);assert(!JSON.stringify([...w.written.values()]).includes('PRIVATE_CREDENTIAL_SENTINEL'));assert.equal(w.result.normalLogoutVerified,true);assert.equal(w.result.cleanup.cleanupComplete,true);
});
test('nonpublic progress refuses before write and cleanup still settles without business acceptance',async()=>{
 const w=await run({badRecord:true});assert.equal(w.result.ok,false);assert.equal(w.result.businessProgress.length,0);assert(!w.written.has('/synthetic/a147/business-stage-01.json'));assert.equal(w.result.cleanup.cleanupComplete,true);assert(!JSON.stringify([...w.written.values()]).includes('PRIVATE_CREDENTIAL_SENTINEL'));
});
test('progress persistence failure is a failed business result and does not hide unknown retention',async()=>{
 const w=await run({writeFailure:true,unknown:true});assert.equal(w.result.ok,false);assert.equal(w.result.failure.code,'EIO');assert.equal(w.result.businessProgress.length,0);assert.equal(w.result.cleanup.retainData,true);assert.equal(w.result.cleanup.cleanupComplete,false);assert.equal(w.result.httpOutcomeUnknown,true);assert(!JSON.stringify([...w.written.values()]).includes('PRIVATE_CREDENTIAL_SENTINEL'));
});
