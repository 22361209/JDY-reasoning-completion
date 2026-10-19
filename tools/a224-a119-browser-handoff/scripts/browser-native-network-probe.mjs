import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import {constants} from 'node:fs';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {runSyntheticProxyHandoff,createSyntheticProxyService,TASK,ROOT,OUT,EXTERNAL,EXTERNAL_SHA,HELPER,TRANSPORT,DIAGNOSTICS,FRONTEND,GATE,PROXY_ORIGIN} from './browser-proxy-handoff-probe.mjs';
import {createNativeNetworkObserver} from './native-network-observer.mjs';

export const NATIVE_PROBE=ROOT+'/tools/a224-a119-browser-handoff/scripts/browser-native-network-probe.mjs';
export const OBSERVER=ROOT+'/tools/a224-a119-browser-handoff/scripts/native-network-observer.mjs';
export const PROXY_PROBE=ROOT+'/tools/a224-a119-browser-handoff/scripts/browser-proxy-handoff-probe.mjs';
export const SOURCE_FREEZE=OUT+'/SOURCE-FREEZE.json';
export const NATIVE_REVIEW=OUT+'/evidence/NATIVE-NETWORK-PROBE-REVIEW.json';
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const ownErrors=new WeakMap();
const fail=code=>{const error=new Error(code);ownErrors.set(error,code);return error;};
export function publicNativeProbeError(error){return ownErrors.get(error)??'NATIVE_PROBE_FAILED';}

// The imported scenario remains the authority for Page Request terminal,
// target-empty and helper timeout. The observer only adds independent evidence.
export async function runNativeNetworkProbe({createObserver=createNativeNetworkObserver,...options}){
 let observer,observedPage,observerClosed=false,observerFailed=false,observerConstructionFailed=false,sealed=false,observerClosePromise,wrappedLate,lateClosePromise;
 const seal=()=>{if(!observer||sealed)return;sealed=true;try{observer.sealBeforeCleanup();}catch{observerFailed=true;}};
 const closeObserver=()=>observerClosePromise??=(async()=>{
  if(!observer)return;seal();try{const receipt=await observer.close();assert(receipt.closed===true&&receipt.cdpClosed===true&&receipt.listenersRemoved===true);observerClosed=true;}catch{observerFailed=true;throw fail('NATIVE_PROBE_OBSERVER_CLOSE');}
 })();
 const registerTransport=(page,gate)=>{
  assert(!observer);const binding=options.registerTransport(page,gate);observedPage=page;
  // Return the registered binding even if synchronous observer validation fails:
  // the original runner must own and await its release in its finally block.
  try{observer=createObserver(page,{origin:options.service.origin,signal:options.signal});}catch{observerConstructionFailed=true;observerFailed=true;}return binding;
 };
 const prepareLateRead=async(page,parameters)=>{
  try{
   if(observerConstructionFailed)throw fail('NATIVE_PROBE_OBSERVER_CONSTRUCTION');
   assert(page===observedPage&&observer);
   await observer.ready();
   const original=await options.prepareLateRead(page,parameters);
   wrappedLate={
    ready:(...args)=>Reflect.apply(original.ready,original,args),
    oldBillNumbers:(...args)=>Reflect.apply(original.oldBillNumbers,original,args),
    releaseAfterSwitch:(...args)=>Reflect.apply(original.releaseAfterSwitch,original,args),
    outcome:(...args)=>Reflect.apply(original.outcome,original,args),
    markSwitchStarted(...args){const result=Reflect.apply(original.markSwitchStarted,original,args);try{observer.markSwitchStarted();}catch{observerFailed=true;throw fail('NATIVE_PROBE_OBSERVER_SWITCH');}return result;},
    close(){return lateClosePromise??=(async()=>{
     // Freeze diagnostic interpretation BEFORE either cleanup path may cause a
     // terminal. Failure in either path never skips the other path.
     seal();const results=await Promise.allSettled([Promise.resolve().then(()=>Reflect.apply(original.close,original,[])),closeObserver()]);
     if(results[0].status==='rejected')throw results[0].reason;
     if(results[1].status==='rejected'||observerFailed)throw fail('NATIVE_PROBE_OBSERVER_CLOSE');
    })();}
   };
   return wrappedLate;
  }catch(error){
   // The imported runner has not assigned late yet. Finish observer closure
   // here, before its finally can close Context and create cleanup terminals.
   seal();try{await closeObserver();}catch{observerFailed=true;}throw error;
  }
 };
 let scenario;
 try{scenario=await runSyntheticProxyHandoff({...options,registerTransport,prepareLateRead});}
 finally{seal();try{await closeObserver();}catch{observerFailed=true;}}
 let snapshot=null;
 if(observer)try{snapshot=observer.snapshot();}catch{observerFailed=true;}
 const observerProof=!!observer&&observerClosed&&!observerFailed&&snapshot?.sealed===true&&snapshot?.cdpClosed===true&&snapshot?.listenersRemoved===true&&snapshot?.ready===true&&!options.signal?.aborted;
 // No original result key is overwritten. CDP and Context facts never change
 // scenarioPassed, targetEmptyVerified or the original helper error/timeout.
 return {...scenario,nativeNetworkObserver:snapshot,nativeObserverClosed:observerClosed,nativeObserverFailed:observerFailed,nativeObservationComplete:observerProof,nativeDiagnosticComplete:scenario.diagnosticComplete===true&&observerProof,scenarioResultUnmodified:true};
}

async function stableBytes(path){const before=await fs.lstat(path);assert(before.isFile()&&!before.isSymbolicLink());const handle=await fs.open(path,constants.O_RDONLY|constants.O_NOFOLLOW);try{const opened=await handle.stat();assert(before.dev===opened.dev&&before.ino===opened.ino&&before.size===opened.size);const bytes=await handle.readFile();const after=await handle.stat();assert(opened.dev===after.dev&&opened.ino===after.ino&&opened.size===after.size&&opened.mtimeMs===after.mtimeMs);return bytes;}finally{await handle.close();}}
async function writeNew(path,value){const h=await fs.open(path,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);try{await h.writeFile(JSON.stringify(value,null,2)+'\n');await h.sync();}finally{await h.close();}}
async function verifyInputs(){
 const externalBytes=await stableBytes(EXTERNAL);assert.equal(hash(externalBytes),EXTERNAL_SHA);const external=JSON.parse(externalBytes);
 const reviewBytes=await stableBytes(NATIVE_REVIEW),review=JSON.parse(reviewBytes);assert(review.contractVersion===1&&review.task===TASK&&review.approved===true&&review.once===true&&review.syntheticOnly===true&&review.proxyOrigin===PROXY_ORIGIN);
 const required={nativeProbe:NATIVE_PROBE,observer:OBSERVER,proxyProbe:PROXY_PROBE,helper:HELPER,transport:TRANSPORT,diagnostics:DIAGNOSTICS,frontend:FRONTEND,gate:GATE,external:EXTERNAL,node:external.tools.node,playwright:external.playwrightModule,browser:external.browserExecutable,sourceFreeze:SOURCE_FREEZE};
 assert.deepEqual(Object.keys(review.pins).sort(),Object.keys(required).sort());
 for(const [key,path]of Object.entries(required)){assert.equal(review.pins[key].path,path);assert.equal(hash(await stableBytes(path)),review.pins[key].sha256);}
 assert.equal(review.pins.external.sha256,EXTERNAL_SHA);assert.equal(process.execPath,external.tools.node);
 const freeze=JSON.parse(await stableBytes(SOURCE_FREEZE));assert(freeze.task===TASK&&freeze.schema==='A224_TOOL_OVERLAY_FREEZE_V1'&&freeze.files.length===21);
 for(const pin of freeze.files){assert(pin.path===ROOT+'/tools/a224-a119-browser-handoff/'+pin.relative&&!pin.relative.split('/').includes('..'));const bytes=await stableBytes(pin.path);assert.equal(bytes.length,pin.bytes);assert.equal(hash(bytes),pin.sha256);}
 const selected=external.runtimeFiles.filter(p=>p.path===external.tools.node||p.path===external.browserExecutable||p.path.includes('/node_modules/playwright/')||p.path.includes('/node_modules/playwright-core/'));
 assert(selected.some(p=>p.path===external.playwrightModule)&&selected.some(p=>p.path===external.browserExecutable)&&selected.some(p=>p.path===external.tools.node));
 for(const pin of selected){assert.equal(await fs.realpath(pin.path),pin.realpath);assert.equal(hash(await stableBytes(pin.path)),pin.sha256);}
 return {external,reviewSha256:hash(reviewBytes),verifiedRuntimeFiles:selected.length};
}
export async function executeNativeProbeOnce(signal){
 const inputs=await verifyInputs();signal.throwIfAborted();await writeNew(OUT+'/evidence/native-probe-claim.json',{contractVersion:1,task:TASK,mode:'NATIVE_NETWORK_OBSERVATION_ONLY',createdAt:new Date().toISOString(),reviewSha256:inputs.reviewSha256,syntheticOnly:true,proxyOrigin:PROXY_ORIGIN,maximumBrowsers:1,maximumContexts:1,maximumServers:2,originalFrozenFiles:21});
 const {chromium}=await import(pathToFileURL(inputs.external.playwrightModule).href);assert.equal(chromium.executablePath(),inputs.external.browserExecutable);
 const {prepareA119LateRead}=await import(pathToFileURL(HELPER).href);
 const {registerA119LateReadTransport}=await import(pathToFileURL(TRANSPORT).href);
 const {registerA119LateReadDiagnostics,publicA119LateReadDiagnostic}=await import(pathToFileURL(DIAGNOSTICS).href);
 const {createOwnedFrontend}=await import(pathToFileURL(FRONTEND).href);
 const {createA119LateResponseGate}=await import(pathToFileURL(GATE).href);
 const result=await runNativeNetworkProbe({chromium,prepareLateRead:prepareA119LateRead,registerTransport:registerA119LateReadTransport,registerDiagnostics:registerA119LateReadDiagnostics,projectDiagnostic:publicA119LateReadDiagnostic,service:createSyntheticProxyService({createFrontend:createOwnedFrontend,createGate:createA119LateResponseGate,signal}),signal,launchOptions:{executablePath:inputs.external.browserExecutable,args:['--disable-background-networking','--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],env:{PATH:inputs.external.toolPath,HOME:'/Users/linzhenyue',LANG:'C.UTF-8',TMPDIR:'/private/tmp'}}});
 result.nativeReviewSha256=inputs.reviewSha256;result.verifiedRuntimeFiles=inputs.verifiedRuntimeFiles;result.browserRuntimeRemainderInheritedFromFrozenExternal=true;result.candidateOnly=true;result.outerClosedExitRequired=true;result.createdAt=new Date().toISOString();
 await writeNew(OUT+'/evidence/native-probe-result.json',result);if(signal.aborted)throw fail('NATIVE_PROBE_CANCELLED');return result;
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 const controller=new AbortController();for(const s of ['SIGINT','SIGTERM','SIGHUP'])process.once(s,()=>controller.abort());
 try{assert(process.argv.length===3&&process.argv[2]==='--execute-once');const result=await executeNativeProbeOnce(controller.signal);console.log(JSON.stringify({task:TASK,scenario:result.scenario,diagnosticComplete:result.diagnosticComplete,nativeDiagnosticComplete:result.nativeDiagnosticComplete,scenarioPassed:result.scenarioPassed,code:result.code,cancelled:result.cancelled,candidateOnly:true}));if(!result.nativeDiagnosticComplete)process.exitCode=1;}catch(error){console.log(JSON.stringify({task:TASK,nativeDiagnosticComplete:false,code:publicNativeProbeError(error),cancelled:controller.signal.aborted,candidateOnly:true}));process.exitCode=1;}
}
