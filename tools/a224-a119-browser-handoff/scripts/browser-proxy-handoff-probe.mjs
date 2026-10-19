import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import {constants} from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';

export const TASK='A119_BROWSER_HANDOFF_CONTRACT';
export const ROOT='/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository';
export const OUT='/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-browser-handoff-20261019-0801';
export const PROBE=ROOT+'/tools/a224-a119-browser-handoff/scripts/browser-proxy-handoff-probe.mjs';
export const EXTERNAL=ROOT+'/tools/a224-a119-browser-handoff/EXTERNAL-INPUTS.json';
export const HELPER=ROOT+'/tools/a224-a119-browser-handoff/stage/project/scripts/helpers/a119-late-read.mjs';
export const DIAGNOSTICS=ROOT+'/tools/a224-a119-browser-handoff/stage/project/scripts/helpers/a119-late-read-diagnostics.mjs';
export const TRANSPORT=ROOT+'/tools/a224-a119-browser-handoff/stage/project/scripts/helpers/a119-late-read-transport.mjs';
export const FRONTEND=ROOT+'/tools/a224-a119-browser-handoff/stage/scripts/helpers/owned-frontend.mjs';
export const GATE=ROOT+'/tools/a224-a119-browser-handoff/stage/scripts/helpers/a119-late-response-gate.mjs';
export const EXTERNAL_SHA='143720c6344aef7b5331d165299b76cf8874f4b19b90823637ab5e759fae3089';
export const PROXY_ORIGIN='http://127.0.0.1:51937';
export const LIST='/api/lists/sales-order-form-list?view=header';
const BILL='SYNTHETIC-A119-OWNED-ONE';
const PHASES=new Set(['UPSTREAM_READY','PROXY_READY','BROWSER_STARTED','CONTEXT_STARTED','OLD_PAGE_READY','HELPER_PREPARED','OLD_GET_TRIGGERED','ORIGINAL_CAPTURED','READY_VERIFIED','SWITCH_MARKED','RELOAD_REQUESTED','TARGET_PAGE_READY','TARGET_SESSION_VERIFIED','RELEASE_REQUESTED','ORIGINAL_REQUEST_FAILED','ORIGINAL_REQUEST_FINISHED','RELEASE_VERIFIED','TARGET_EMPTY_VERIFIED','FAILURE','HELPER_CLOSED','CONTEXT_CLOSED','BROWSER_CLOSED','PROXY_CLOSED','UPSTREAM_CLOSED','PORTS_FREE']);
const CODES=new Set(['A119_LATE_READ_TIMEOUT','A119_LATE_READ_NOT_GET','A119_LATE_READ_UPSTREAM_INVALID','A119_LATE_READ_NOT_FROM_OWNED_CREATE','A119_LATE_READ_NOT_CAPTURED','A119_LATE_READ_SWITCH_ORDER_INVALID','A119_LATE_READ_TERMINAL_INVALID','A119_LATE_READ_INCOMPLETE','A119_LATE_HANDLER_NOT_DRAINED','A119_LATE_DIAGNOSTIC_UNPROVEN','A119_LATE_TRANSPORT_UNPROVEN','A119_LATE_READ_PROXY_RELEASE_INVALID','BROWSER_PROXY_PROBE_CANCELLED','BROWSER_PROXY_PROBE_CLOSE_TIMEOUT','BROWSER_PROXY_PROBE_NETWORK_REFUSED']);
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const failure=code=>Object.assign(new Error(code),{code});
export function publicError(error){try{const d=Object.getOwnPropertyDescriptor(error,'code');return d&&Object.hasOwn(d,'value')&&CODES.has(d.value)?d.value:'BROWSER_PROXY_PROBE_FAILED';}catch{return 'BROWSER_PROXY_PROBE_FAILED';}}
const bounded=async(promise,ms=10000)=>{let timer;try{return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(failure('BROWSER_PROXY_PROBE_CLOSE_TIMEOUT')),ms);})]);}finally{clearTimeout(timer);}};
export function ownedRequestAllowed(url,method,origin=PROXY_ORIGIN){try{const u=new URL(url);return method==='GET'&&u.origin===origin&&['/','/favicon.ico','/api/synthetic/session',LIST].includes(u.pathname+u.search);}catch{return false;}}
async function portIsFree(port){return new Promise(resolve=>{const s=net.connect({host:'127.0.0.1',port});let done=false;const end=free=>{if(done)return;done=true;s.destroy();resolve(free);};s.once('connect',()=>end(false));s.once('error',e=>end(e.code==='ECONNREFUSED'));s.setTimeout(1000,()=>end(false));});}

// Only the fresh loopback upstream is real. The HTML is an in-memory, SHA-bound
// fixture, served by the actual production frontend through its fsIO boundary.
export function createSyntheticProxyService({createFrontend,createGate,signal}){
 let server,upstreamOrigin,upstreamPort,proxy,gate,proxyStarted=false,target=false,closed=false;
 const sockets=new Set(),counts={owned:0,rejected:0};
 const html=Buffer.from(`<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,"><title>A119 proxy synthetic handoff</title><body><div id="session-ready" data-phase="pending"></div><button id="old-get">Read old list</button><button id="switch">Reload</button><script>fetch('/api/synthetic/session').then(r=>r.json()).then(s=>{document.querySelector('#session-ready').dataset.phase=s.phase;document.querySelector('#session-ready').textContent=s.phase;});document.querySelector('#old-get').onclick=()=>{void fetch('${LIST}').then(r=>r.json()).then(()=>{},()=>{});};document.querySelector('#switch').onclick=()=>location.reload();</script></body>`);
 const distDirectory='/__a119_synthetic_fixture__',file=distDirectory+'/index.html';
 return {
  origin:PROXY_ORIGIN,counts,get gate(){return gate;},get proxy(){return proxy;},get upstreamOrigin(){return upstreamOrigin;},
  switchTarget(){assert(server?.listening&&proxyStarted&&!closed);target=true;},
  async start(){assert(!server&&!closed);signal?.throwIfAborted();server=http.createServer((req,res)=>{
   if(req.method!=='GET'||req.headers.host!==new URL(upstreamOrigin).host||!['/api/synthetic/session',LIST].includes(req.url)){counts.rejected++;res.writeHead(403);res.end();return;}
   counts.owned++;res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(req.url==='/api/synthetic/session'?{ready:true,phase:target?'target':'old'}:{total:target?0:1,rows:target?[]:[{billNo:BILL}]}));
  });server.on('connection',s=>{sockets.add(s);s.once('close',()=>sockets.delete(s));});await new Promise((resolve,reject)=>{server.once('error',reject);server.listen({host:'127.0.0.1',port:0,exclusive:true},resolve);});upstreamPort=server.address().port;assert(Number.isInteger(upstreamPort)&&upstreamPort>1024&&!([51937,15277,18277,54277,63277,15276,18276,54276,63276].includes(upstreamPort)));upstreamOrigin='http://127.0.0.1:'+upstreamPort;signal?.throwIfAborted();
   gate=createGate({frontendOrigin:PROXY_ORIGIN,apiOrigin:upstreamOrigin,signal});proxy=createFrontend({frontendOrigin:PROXY_ORIGIN,apiOrigin:upstreamOrigin,distDirectory,pins:[{path:file,sha256:hash(html)}],signal,lateReadGate:gate,fsIO:{async readFile(path){assert.equal(path,file);return Buffer.from(html);}}});await proxy.start();proxyStarted=true;signal?.throwIfAborted();return {proxyOrigin:PROXY_ORIGIN,upstreamOrigin};
  },
  async closeProxy(){if(proxy)await bounded(proxy.close(),16000);else if(gate)await bounded(gate.close(),16000);return !proxy||proxy.drained();},
  async closeUpstream(){closed=true;if(!server)return true;const stopped=server.listening?new Promise((resolve,reject)=>server.close(e=>e?reject(e):resolve())):Promise.resolve();for(const socket of sockets)socket.destroy();await bounded(stopped,5000);return !server.listening&&sockets.size===0;},
  async portsFree(){const upstreamFree=!upstreamPort||await portIsFree(upstreamPort);const proxyFree=!proxyStarted||await portIsFree(51937);return {upstream:upstreamFree,proxy:proxyFree};}
 };
}

export async function runSyntheticProxyHandoff({chromium,prepareLateRead,registerTransport,registerDiagnostics,projectDiagnostic,service,signal,clock=()=>performance.now(),launchOptions={}}){
 const started=clock(),stages=[],lateDiagnostics=[],flags={originalCaptured:false,readyVerified:false,heldUpstreamVerified:false,switchMarked:false,reloadRequested:false,targetSessionVerified:false,releaseRequested:false,releaseVerified:false,targetEmptyVerified:false};
 const terminal={observed:false,kind:'NONE',duringSwitch:false,exactAbort:false};
 const closure={helperClosed:false,transportReleased:false,diagnosticsReleased:false,contextClosed:false,browserClosed:false,proxyClosed:false,upstreamClosed:false,proxyPortFree:false,upstreamPortFree:false};
 let browser,context,page,late,transport,diagnostics,original,code=null,failurePhase=null,phase='UPSTREAM_READY',cancelled=signal?.aborted===true,networkRefused=0,diagnosticFailure=false;
 const record=p=>{assert(PHASES.has(p));phase=p;assert(stages.length<128);stages.push({sequence:stages.length+1,phase:p,elapsedMs:Math.max(0,Math.round(clock()-started))});};
 const active=()=>{if(signal?.aborted||cancelled){cancelled=true;throw failure('BROWSER_PROXY_PROBE_CANCELLED');}if(networkRefused)throw failure('BROWSER_PROXY_PROBE_NETWORK_REFUSED');if(diagnosticFailure)throw failure('A119_LATE_DIAGNOSTIC_UNPROVEN');};
 const onAbort=()=>{cancelled=true;};signal?.addEventListener('abort',onAbort);
 try{
  active();await service.start();record('UPSTREAM_READY');record('PROXY_READY');active();
  browser=await chromium.launch({headless:false,...launchOptions});record('BROWSER_STARTED');active();
  context=await browser.newContext({serviceWorkers:'block'});record('CONTEXT_STARTED');active();
  await context.route('**/*',async route=>{const request=route.request();if(!ownedRequestAllowed(request.url(),request.method(),service.origin)){networkRefused++;await route.abort('blockedbyclient');return;}await route.continue();});
  page=await context.newPage();page.setDefaultTimeout(10000);page.setDefaultNavigationTimeout(10000);
  // Capture the real browser Request at its native request event. No facade,
  // forged event, request failure, or synthetic terminal is injected by the probe.
  page.on('request',request=>{if(!original&&request.url()===service.origin+LIST&&request.method()==='GET'){original=request;flags.originalCaptured=true;record('ORIGINAL_CAPTURED');}});
  page.on('requestfailed',request=>{if(request!==original)return;terminal.observed=true;terminal.kind='FAILED';terminal.duringSwitch=flags.switchMarked;terminal.exactAbort=request.failure()?.errorText==='net::ERR_ABORTED';record('ORIGINAL_REQUEST_FAILED');});
  page.on('requestfinished',request=>{if(request!==original)return;terminal.observed=true;terminal.kind='FINISHED';terminal.duringSwitch=flags.switchMarked;record('ORIGINAL_REQUEST_FINISHED');});
  await page.goto(service.origin,{waitUntil:'networkidle'});await page.locator('#session-ready[data-phase="old"]').waitFor({state:'visible'});record('OLD_PAGE_READY');active();
  transport=registerTransport(page,service.gate);
  diagnostics=registerDiagnostics(page,{onRecord:async row=>{assert(lateDiagnostics.length<64);lateDiagnostics.push(projectDiagnostic(row));},onFailure:()=>{diagnosticFailure=true;}});
  late=await prepareLateRead(page,{expectedBillNumbers:[BILL]});record('HELPER_PREPARED');active();
  await page.locator('#old-get').click();record('OLD_GET_TRIGGERED');await late.ready();const held=service.gate.state();assert(held.upstreamComplete===true&&held.ready===true&&held.releaseRequested===false&&held.responseStarted===false);flags.readyVerified=true;flags.heldUpstreamVerified=true;record('READY_VERIFIED');active();
  late.markSwitchStarted();flags.switchMarked=true;record('SWITCH_MARKED');service.switchTarget();flags.reloadRequested=true;record('RELOAD_REQUESTED');
  await page.locator('#switch').click();await page.locator('#session-ready[data-phase="target"]').waitFor({state:'visible'});record('TARGET_PAGE_READY');active();
  const session=await page.evaluate(async()=>{const r=await fetch('/api/synthetic/session');const x=await r.json();return {status:r.status,ready:x.ready===true,target:x.phase==='target'};});
  assert(session.status===200&&session.ready&&session.target);flags.targetSessionVerified=true;record('TARGET_SESSION_VERIFIED');active();
  flags.releaseRequested=true;record('RELEASE_REQUESTED');const outcome=await late.releaseAfterSwitch();assert(outcome.status==='OBSERVED'&&outcome.oldBillCount===1&&outcome.frontendConsumptionProven===false);flags.releaseVerified=true;record('RELEASE_VERIFIED');active();
  const empty=await page.evaluate(async path=>{const r=await fetch(path);const x=await r.json();return {status:r.status,total:x.total,rowCount:Array.isArray(x.rows)?x.rows.length:-1};},LIST);
  assert(empty.status===200&&empty.total===0&&empty.rowCount===0);flags.targetEmptyVerified=true;record('TARGET_EMPTY_VERIFIED');active();
 }catch(error){code=publicError(error);failurePhase=phase;record('FAILURE');}
 finally{
  // Resource closure runs even after a cancelled or failed scenario. Strict
  // close errors remain failures; a drained resource never supplies a terminal.
  if(late)try{await bounded(late.close(),16000);closure.helperClosed=true;record('HELPER_CLOSED');}catch(error){code??=publicError(error);}else closure.helperClosed=true;
  if(transport)try{await bounded(transport.release(),16000);closure.transportReleased=true;}catch(error){code??=publicError(error);}else closure.transportReleased=true;
  if(diagnostics)try{await bounded(diagnostics.release());closure.diagnosticsReleased=true;}catch(error){code??=publicError(error);}else closure.diagnosticsReleased=true;
  if(context)try{await bounded(context.close());closure.contextClosed=true;record('CONTEXT_CLOSED');}catch(error){code??=publicError(error);}else closure.contextClosed=true;
  if(browser)try{await bounded(browser.close());closure.browserClosed=!browser.isConnected();if(closure.browserClosed)record('BROWSER_CLOSED');}catch(error){code??=publicError(error);}else closure.browserClosed=true;
  try{closure.proxyClosed=await service.closeProxy();if(closure.proxyClosed)record('PROXY_CLOSED');}catch(error){code??=publicError(error);}
  try{closure.upstreamClosed=await service.closeUpstream();if(closure.upstreamClosed)record('UPSTREAM_CLOSED');}catch(error){code??=publicError(error);}
  try{const free=await service.portsFree();closure.proxyPortFree=free.proxy===true;closure.upstreamPortFree=free.upstream===true;if(closure.proxyPortFree&&closure.upstreamPortFree)record('PORTS_FREE');}catch(error){code??=publicError(error);}
  signal?.removeEventListener('abort',onAbort);
 }
 cancelled ||= signal?.aborted===true;
 const finalGate=service.gate?.state();const gateState=finalGate?{upstreamComplete:finalGate.upstreamComplete===true,responseStarted:finalGate.responseStarted===true,responseFinished:finalGate.responseFinished===true,naturalClientClose:finalGate.naturalClientClose===true,bufferCleared:finalGate.bufferBytes===0,streamsClosed:finalGate.streamsPending===0,failed:finalGate.failed===true,closed:finalGate.closed===true}:null;
 const allClosed=Object.values(closure).every(v=>v===true),nativeTerminal=terminal.kind==='FINISHED'||(terminal.kind==='FAILED'&&terminal.duringSwitch&&terminal.exactAbort);
 return {contractVersion:1,task:TASK,mode:'SYNTHETIC_OWNED_PROXY',deadlineMs:15000,scenario:flags.targetEmptyVerified?'COMPLETED':code==='A119_LATE_READ_TIMEOUT'?'LATE_READ_TIMEOUT':'INCOMPLETE',diagnosticComplete:allClosed&&!cancelled&&networkRefused===0&&!diagnosticFailure&&flags.releaseRequested&&(flags.releaseVerified||code==='A119_LATE_READ_TIMEOUT'),scenarioPassed:flags.releaseVerified&&flags.targetEmptyVerified&&terminal.observed&&nativeTerminal&&allClosed&&!cancelled&&!code,code,cancelled,failurePhase,phase,flags,originalTerminal:terminal,stages,lateDiagnostics,gateState,closure,network:{proxyOrigin:service.origin,upstreamOrigin:service.upstreamOrigin??null,upstreamRequests:service.counts.owned,rejectedUpstreamRequests:service.counts.rejected,refusedBrowserRequests:networkRefused},businessAcceptance:false,credentialsUsed:false,realBusinessResourcesAccessed:false};
}

async function stableBytes(path){const before=await fs.lstat(path);assert(before.isFile()&&!before.isSymbolicLink());const handle=await fs.open(path,constants.O_RDONLY|constants.O_NOFOLLOW);try{const opened=await handle.stat();assert(before.dev===opened.dev&&before.ino===opened.ino&&before.size===opened.size);const bytes=await handle.readFile();const after=await handle.stat();assert(opened.dev===after.dev&&opened.ino===after.ino&&opened.size===after.size&&opened.mtimeMs===after.mtimeMs);return bytes;}finally{await handle.close();}}
async function writeNew(path,value){const h=await fs.open(path,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);try{await h.writeFile(JSON.stringify(value,null,2)+'\n');await h.sync();}finally{await h.close();}}
async function verifyInputs(){
 const externalBytes=await stableBytes(EXTERNAL);assert.equal(hash(externalBytes),EXTERNAL_SHA);const external=JSON.parse(externalBytes);
 const reviewPath=OUT+'/evidence/PROXY-HANDOFF-PROBE-REVIEW.json';const review=JSON.parse(await stableBytes(reviewPath));assert(review.contractVersion===1&&review.task===TASK&&review.approved===true&&review.once===true&&review.syntheticOnly===true&&review.proxyOrigin===PROXY_ORIGIN);
 const required={probe:PROBE,helper:HELPER,transport:TRANSPORT,diagnostics:DIAGNOSTICS,frontend:FRONTEND,gate:GATE,external:EXTERNAL,node:external.tools.node,playwright:external.playwrightModule,browser:external.browserExecutable};
 for(const [key,path]of Object.entries(required)){assert.equal(review.pins[key].path,path);assert.equal(hash(await stableBytes(path)),review.pins[key].sha256);}
 assert.equal(review.pins.external.sha256,EXTERNAL_SHA);assert.equal(process.execPath,external.tools.node);
 const selected=external.runtimeFiles.filter(p=>p.path===external.tools.node||p.path===external.browserExecutable||p.path.includes('/node_modules/playwright/')||p.path.includes('/node_modules/playwright-core/'));
 assert(selected.some(p=>p.path===external.playwrightModule)&&selected.some(p=>p.path===external.browserExecutable)&&selected.some(p=>p.path===external.tools.node));
 for(const pin of selected){assert.equal(await fs.realpath(pin.path),pin.realpath);assert.equal(hash(await stableBytes(pin.path)),pin.sha256);}
 return {external,reviewSha256:hash(await stableBytes(reviewPath)),verifiedRuntimeFiles:selected.length};
}
export async function executeOnce(signal){
 const inputs=await verifyInputs();signal.throwIfAborted();await writeNew(OUT+'/evidence/proxy-probe-claim.json',{contractVersion:1,task:TASK,mode:'SYNTHETIC_OWNED_PROXY',createdAt:new Date().toISOString(),reviewSha256:inputs.reviewSha256,syntheticOnly:true,proxyOrigin:PROXY_ORIGIN,maximumBrowsers:1,maximumContexts:1,maximumServers:2});
 const {chromium}=await import(pathToFileURL(inputs.external.playwrightModule).href);assert.equal(chromium.executablePath(),inputs.external.browserExecutable);
 const {prepareA119LateRead}=await import(pathToFileURL(HELPER).href);
 const {registerA119LateReadTransport}=await import(pathToFileURL(TRANSPORT).href);
 const {registerA119LateReadDiagnostics,publicA119LateReadDiagnostic}=await import(pathToFileURL(DIAGNOSTICS).href);
 const {createOwnedFrontend}=await import(pathToFileURL(FRONTEND).href);
 const {createA119LateResponseGate}=await import(pathToFileURL(GATE).href);
 const result=await runSyntheticProxyHandoff({chromium,prepareLateRead:prepareA119LateRead,registerTransport:registerA119LateReadTransport,registerDiagnostics:registerA119LateReadDiagnostics,projectDiagnostic:publicA119LateReadDiagnostic,service:createSyntheticProxyService({createFrontend:createOwnedFrontend,createGate:createA119LateResponseGate,signal}),signal,launchOptions:{executablePath:inputs.external.browserExecutable,args:['--disable-background-networking','--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],env:{PATH:inputs.external.toolPath,HOME:'/Users/linzhenyue',LANG:'C.UTF-8',TMPDIR:'/private/tmp'}}});
 result.reviewSha256=inputs.reviewSha256;result.verifiedRuntimeFiles=inputs.verifiedRuntimeFiles;result.browserRuntimeRemainderInheritedFromFrozenExternal=true;result.candidateOnly=true;result.outerClosedExitRequired=true;result.createdAt=new Date().toISOString();
 await writeNew(OUT+'/evidence/proxy-probe-result.json',result);if(signal.aborted)throw failure('BROWSER_PROXY_PROBE_CANCELLED');return result;
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 const controller=new AbortController();for(const s of ['SIGINT','SIGTERM','SIGHUP'])process.once(s,()=>controller.abort());
 try{assert(process.argv.length===3&&process.argv[2]==='--execute-once');const result=await executeOnce(controller.signal);console.log(JSON.stringify({task:TASK,scenario:result.scenario,diagnosticComplete:result.diagnosticComplete,scenarioPassed:result.scenarioPassed,code:result.code,cancelled:result.cancelled,candidateOnly:true}));if(!result.diagnosticComplete)process.exitCode=1;}catch(error){console.log(JSON.stringify({task:TASK,diagnosticComplete:false,code:publicError(error),cancelled:controller.signal.aborted,candidateOnly:true}));process.exitCode=1;}
}
