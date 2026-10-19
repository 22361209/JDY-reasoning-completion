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
export const PROBE=ROOT+'/tools/a224-a119-browser-handoff/scripts/browser-handoff-probe.mjs';
export const EXTERNAL=ROOT+'/tools/a224-a119-browser-handoff/EXTERNAL-INPUTS.json';
export const HELPER=ROOT+'/tools/a224-a119-prelogin-recovery/stage/project/scripts/helpers/a119-late-read.mjs';
export const HELPER_SHA='8f97113a98578ff25d4dcc6c56c283374fffd96d79310c83fd8a563446425840';
export const EXTERNAL_SHA='143720c6344aef7b5331d165299b76cf8874f4b19b90823637ab5e759fae3089';
const BILL='SYNTHETIC-A119-OWNED-ONE';
const LIST='/api/lists/sales-order-form-list?view=header';
const PHASES=new Set(['SERVER_READY','BROWSER_STARTED','CONTEXT_STARTED','OLD_PAGE_READY','HELPER_PREPARED','OLD_GET_TRIGGERED','ORIGINAL_CAPTURED','UPSTREAM_FETCH_RETURNED','READY_VERIFIED','SWITCH_MARKED','RELOAD_REQUESTED','TARGET_PAGE_READY','TARGET_SESSION_VERIFIED','RELEASE_REQUESTED','FULFILL_STARTED','FULFILL_RETURNED','ABORT_STARTED','ABORT_RETURNED','HANDLER_DRAINED','ORIGINAL_REQUEST_FAILED','ORIGINAL_REQUEST_FINISHED','RELEASE_VERIFIED','TARGET_EMPTY_VERIFIED','FAILURE','HELPER_CLOSED','CONTEXT_CLOSED','BROWSER_CLOSED','SERVER_CLOSED','PORT_FREE']);
const CODES=new Set(['A119_LATE_READ_TIMEOUT','A119_LATE_READ_NOT_GET','A119_LATE_READ_UPSTREAM_INVALID','A119_LATE_READ_NOT_FROM_OWNED_CREATE','A119_LATE_READ_NOT_CAPTURED','A119_LATE_READ_SWITCH_ORDER_INVALID','A119_LATE_READ_TERMINAL_INVALID','A119_LATE_READ_INCOMPLETE','A119_LATE_HANDLER_NOT_DRAINED','BROWSER_PROBE_CANCELLED','BROWSER_PROBE_CLOSE_TIMEOUT','BROWSER_PROBE_NETWORK_REFUSED']);
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const failure=code=>Object.assign(new Error(code),{code});
export function publicError(error){try{const d=Object.getOwnPropertyDescriptor(error,'code');return d&&Object.hasOwn(d,'value')&&CODES.has(d.value)?d.value:'BROWSER_PROBE_FAILED';}catch{return 'BROWSER_PROBE_FAILED';}}
const bounded=async(promise,ms=10000)=>{let timer;try{return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(failure('BROWSER_PROBE_CLOSE_TIMEOUT')),ms);})]);}finally{clearTimeout(timer);}};
export function ownedRequestAllowed(url,method,origin){try{const u=new URL(url);return method==='GET'&&u.origin===origin&&['/','/favicon.ico','/synthetic/session',LIST].includes(u.pathname+u.search);}catch{return false;}}

// The facade forwards the SAME Playwright Request and real route operations.
// It does not synthesize requestfinished/requestfailed or substitute a response.
export function observeLatePage(page,record,flags,original,origin){
 return {
  on:(...args)=>page.on(...args),off:(...args)=>page.off(...args),
  route:(predicate,handler,options)=>page.route(predicate,async route=>{
   const request=route.request();assert(ownedRequestAllowed(request.url(),request.method(),origin));assert(original.request===null);original.request=request;flags.originalCaptured=true;record('ORIGINAL_CAPTURED');
   const forwarded={request:()=>request,
    async fetch(options){const response=await route.fetch(options);flags.upstreamReturned=true;record('UPSTREAM_FETCH_RETURNED');return response;},
    async fulfill(options){record('FULFILL_STARTED');await route.fulfill(options);flags.fulfillReturned=true;record('FULFILL_RETURNED');},
    async abort(...args){record('ABORT_STARTED');await route.abort(...args);flags.abortReturned=true;record('ABORT_RETURNED');},
    fallback:(...args)=>route.fallback(...args)};
   try{return await handler(forwarded);}finally{flags.handlerDrained=true;record('HANDLER_DRAINED');}
  },options)
 };
}

export function createSyntheticService(){
 let target=false,server,origin,port,closed=false;const sockets=new Set();const counts={owned:0,rejected:0};
 const html=()=>`<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,"><title>A119 synthetic handoff</title><body><div id="session-ready" data-phase="${target?'target':'old'}">${target?'target':'old'}</div><button id="old-get">Read old list</button><button id="switch">Reload</button><script>document.querySelector('#old-get').onclick=()=>{void fetch('${LIST}').then(r=>r.json()).then(()=>{},()=>{});};document.querySelector('#switch').onclick=()=>location.reload();</script></body>`;
 return {
  get origin(){return origin;},get port(){return port;},counts,
  switchTarget(){assert(server?.listening&&!closed);target=true;},
  async start(){assert(!server);server=http.createServer((req,res)=>{
   if(!ownedRequestAllowed(origin+req.url,req.method,origin)||req.headers.host!==new URL(origin).host){counts.rejected++;res.writeHead(403);res.end();return;}
   counts.owned++;res.setHeader('Cache-Control','no-store');res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:");
   if(req.url==='/'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});res.end(html());}
   else if(req.url==='/favicon.ico'){res.writeHead(204);res.end();}
   else {res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify(req.url==='/synthetic/session'?{ready:true,phase:target?'target':'old'}:{total:target?0:1,rows:target?[]:[{billNo:BILL}]}));}
  });server.on('connection',s=>{sockets.add(s);s.once('close',()=>sockets.delete(s));});await new Promise((resolve,reject)=>{server.once('error',reject);server.listen({host:'127.0.0.1',port:0,exclusive:true},resolve);});port=server.address().port;assert(Number.isInteger(port)&&port>1024&&!([15277,18277,54277,63277,15276,18276,54276,63276].includes(port)));origin='http://127.0.0.1:'+port;return {origin,port};},
  async close(){if(closed)return;closed=true;if(!server)return;const stopped=new Promise((resolve,reject)=>server.close(e=>e?reject(e):resolve()));for(const socket of sockets)socket.destroy();await bounded(stopped,5000);assert(!server.listening&&sockets.size===0);},
  async portFree(){assert(closed&&port);return new Promise(resolve=>{const s=net.connect({host:'127.0.0.1',port});let done=false;const end=free=>{if(done)return;done=true;s.destroy();resolve(free);};s.once('connect',()=>end(false));s.once('error',e=>end(e.code==='ECONNREFUSED'));s.setTimeout(1000,()=>end(false));});}
 };
}

export async function runSyntheticHandoff({chromium,prepareLateRead,service,signal,clock=()=>performance.now(),launchOptions={}}){
 const started=clock(),stages=[],flags={originalCaptured:false,upstreamReturned:false,readyVerified:false,switchMarked:false,reloadRequested:false,targetSessionVerified:false,releaseRequested:false,fulfillReturned:false,abortReturned:false,handlerDrained:false,releaseVerified:false,targetEmptyVerified:false};
 const original={request:null},terminal={observed:false,kind:'NONE',duringSwitch:false,exactAbort:false};
 const closure={helperClosed:false,contextClosed:false,browserClosed:false,serverClosed:false,portFree:false};
 let browser,context,page,late,code=null,failurePhase=null,phase='SERVER_READY',cancelled=signal?.aborted===true,networkRefused=0;
 const record=p=>{assert(PHASES.has(p));phase=p;assert(stages.length<128);stages.push({sequence:stages.length+1,phase:p,elapsedMs:Math.max(0,Math.round(clock()-started))});};
 const active=()=>{if(signal?.aborted||cancelled){cancelled=true;throw failure('BROWSER_PROBE_CANCELLED');}if(networkRefused)throw failure('BROWSER_PROBE_NETWORK_REFUSED');};
 const onAbort=()=>{cancelled=true;};signal?.addEventListener('abort',onAbort);
 try{
  active();await service.start();record('SERVER_READY');active();
  browser=await chromium.launch({headless:false,...launchOptions});record('BROWSER_STARTED');active();
  context=await browser.newContext({serviceWorkers:'block'});record('CONTEXT_STARTED');active();
  await context.route('**/*',async route=>{const request=route.request();if(!ownedRequestAllowed(request.url(),request.method(),service.origin)){networkRefused++;await route.abort('blockedbyclient');return;}await route.continue();});
  page=await context.newPage();page.setDefaultTimeout(10000);page.setDefaultNavigationTimeout(10000);
  page.on('requestfailed',request=>{if(request!==original.request)return;terminal.observed=true;terminal.kind='FAILED';terminal.duringSwitch=flags.switchMarked;terminal.exactAbort=request.failure()?.errorText==='net::ERR_ABORTED';record('ORIGINAL_REQUEST_FAILED');});
  page.on('requestfinished',request=>{if(request!==original.request)return;terminal.observed=true;terminal.kind='FINISHED';terminal.duringSwitch=flags.switchMarked;record('ORIGINAL_REQUEST_FINISHED');});
  await page.goto(service.origin,{waitUntil:'networkidle'});record('OLD_PAGE_READY');active();
  late=await prepareLateRead(observeLatePage(page,record,flags,original,service.origin),{expectedBillNumbers:[BILL]});record('HELPER_PREPARED');active();
  await page.locator('#old-get').click();record('OLD_GET_TRIGGERED');await late.ready();flags.readyVerified=true;record('READY_VERIFIED');active();
  late.markSwitchStarted();flags.switchMarked=true;record('SWITCH_MARKED');service.switchTarget();flags.reloadRequested=true;record('RELOAD_REQUESTED');
  await page.locator('#switch').click();await page.locator('#session-ready[data-phase="target"]').waitFor({state:'visible'});record('TARGET_PAGE_READY');active();
  const session=await page.evaluate(async()=>{const r=await fetch('/synthetic/session');const x=await r.json();return {status:r.status,ready:x.ready===true,target:x.phase==='target'};});
  assert(session.status===200&&session.ready&&session.target);flags.targetSessionVerified=true;record('TARGET_SESSION_VERIFIED');active();
  flags.releaseRequested=true;record('RELEASE_REQUESTED');const outcome=await late.releaseAfterSwitch();assert(outcome.status==='OBSERVED'&&outcome.oldBillCount===1&&outcome.frontendConsumptionProven===false);flags.releaseVerified=true;record('RELEASE_VERIFIED');active();
  const empty=await page.evaluate(async path=>{const r=await fetch(path);const x=await r.json();return {status:r.status,total:x.total,rowCount:Array.isArray(x.rows)?x.rows.length:-1};},LIST);
  assert(empty.status===200&&empty.total===0&&empty.rowCount===0);flags.targetEmptyVerified=true;record('TARGET_EMPTY_VERIFIED');active();
 }catch(error){code=publicError(error);failurePhase=phase;record('FAILURE');}
 finally{
  // Closing is independent of cancellation; no retry or additional browser/context.
  if(late)try{await bounded(late.close(),16000);closure.helperClosed=true;record('HELPER_CLOSED');}catch(error){code??=publicError(error);}
  else closure.helperClosed=true;
  if(context)try{await bounded(context.close());closure.contextClosed=true;record('CONTEXT_CLOSED');}catch(error){code??=publicError(error);}
  else closure.contextClosed=true;
  if(browser)try{await bounded(browser.close());closure.browserClosed=!browser.isConnected();if(closure.browserClosed)record('BROWSER_CLOSED');}catch(error){code??=publicError(error);}
  else closure.browserClosed=true;
  try{await service.close();closure.serverClosed=true;record('SERVER_CLOSED');if(service.port){closure.portFree=await service.portFree();if(closure.portFree)record('PORT_FREE');}else closure.portFree=true;}catch(error){code??=publicError(error);}
  signal?.removeEventListener('abort',onAbort);
 }
 cancelled ||= signal?.aborted===true;
 const allClosed=Object.values(closure).every(v=>v===true);
 return {contractVersion:1,task:TASK,helperSha256:HELPER_SHA,deadlineMs:15000,scenario:flags.targetEmptyVerified?'COMPLETED':code==='A119_LATE_READ_TIMEOUT'?'LATE_READ_TIMEOUT':'INCOMPLETE',diagnosticComplete:allClosed&&!cancelled&&networkRefused===0&&flags.releaseRequested&&(flags.releaseVerified||code==='A119_LATE_READ_TIMEOUT'),scenarioPassed:flags.releaseVerified&&flags.targetEmptyVerified&&terminal.observed&&allClosed&&!cancelled&&!code,code,cancelled,failurePhase,phase,flags,originalTerminal:terminal,stages,closure,network:{origin:service.origin??null,ownedRequests:service.counts.owned,rejectedRequests:service.counts.rejected,refusedBrowserRequests:networkRefused},businessAcceptance:false,credentialsUsed:false,realBusinessResourcesAccessed:false};
}

async function stableBytes(path){const before=await fs.lstat(path);assert(before.isFile()&&!before.isSymbolicLink());const handle=await fs.open(path,constants.O_RDONLY|constants.O_NOFOLLOW);try{const opened=await handle.stat();assert(before.dev===opened.dev&&before.ino===opened.ino&&before.size===opened.size);const bytes=await handle.readFile();const after=await handle.stat();assert(opened.dev===after.dev&&opened.ino===after.ino&&opened.size===after.size&&opened.mtimeMs===after.mtimeMs);return bytes;}finally{await handle.close();}}
async function writeNew(path,value){const h=await fs.open(path,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);try{await h.writeFile(JSON.stringify(value,null,2)+'\n');await h.sync();}finally{await h.close();}}
async function verifyInputs(){
 const externalBytes=await stableBytes(EXTERNAL);assert.equal(hash(externalBytes),EXTERNAL_SHA);const external=JSON.parse(externalBytes);
 const review=JSON.parse(await stableBytes(OUT+'/evidence/BROWSER-PROBE-REVIEW.json'));assert(review.contractVersion===1&&review.task===TASK&&review.approved===true&&review.once===true&&review.syntheticOnly===true);
 const required={probe:PROBE,helper:HELPER,external:EXTERNAL,node:external.tools.node,playwright:external.playwrightModule,browser:external.browserExecutable};
 for(const [key,path]of Object.entries(required)){assert.equal(review.pins[key].path,path);assert.equal(hash(await stableBytes(path)),review.pins[key].sha256);}
 assert.equal(review.pins.helper.sha256,HELPER_SHA);assert.equal(review.pins.external.sha256,EXTERNAL_SHA);assert.equal(process.execPath,external.tools.node);
 const selected=external.runtimeFiles.filter(p=>p.path===external.tools.node||p.path===external.browserExecutable||p.path.includes('/node_modules/playwright/')||p.path.includes('/node_modules/playwright-core/'));
 assert(selected.some(p=>p.path===external.playwrightModule)&&selected.some(p=>p.path===external.browserExecutable)&&selected.some(p=>p.path===external.tools.node));
 for(const pin of selected){assert.equal(await fs.realpath(pin.path),pin.realpath);assert.equal(hash(await stableBytes(pin.path)),pin.sha256);}
 return {external,reviewSha256:hash(await stableBytes(OUT+'/evidence/BROWSER-PROBE-REVIEW.json')),verifiedRuntimeFiles:selected.length};
}
export async function executeOnce(signal){
 const inputs=await verifyInputs();signal.throwIfAborted();await writeNew(OUT+'/evidence/browser-probe-claim.json',{contractVersion:1,task:TASK,createdAt:new Date().toISOString(),reviewSha256:inputs.reviewSha256,helperSha256:HELPER_SHA,syntheticOnly:true,maximumBrowsers:1,maximumContexts:1,maximumServers:1});
 const {chromium}=await import(pathToFileURL(inputs.external.playwrightModule).href);assert.equal(chromium.executablePath(),inputs.external.browserExecutable);
 const {prepareA119LateRead}=await import(pathToFileURL(HELPER).href);
 const result=await runSyntheticHandoff({chromium,prepareLateRead:prepareA119LateRead,service:createSyntheticService(),signal,launchOptions:{executablePath:inputs.external.browserExecutable,args:['--disable-background-networking','--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],env:{PATH:inputs.external.toolPath,HOME:'/Users/linzhenyue',LANG:'C.UTF-8',TMPDIR:'/private/tmp'}}});
 result.reviewSha256=inputs.reviewSha256;result.verifiedRuntimeFiles=inputs.verifiedRuntimeFiles;result.browserRuntimeRemainderInheritedFromFrozenExternal=true;result.candidateOnly=true;result.outerClosedExitRequired=true;result.createdAt=new Date().toISOString();
 await writeNew(OUT+'/evidence/browser-probe-result.json',result);if(signal.aborted)throw failure('BROWSER_PROBE_CANCELLED');return result;
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 const controller=new AbortController();for(const s of ['SIGINT','SIGTERM','SIGHUP'])process.once(s,()=>controller.abort());
 try{assert(process.argv.length===3&&process.argv[2]==='--execute-once');const result=await executeOnce(controller.signal);console.log(JSON.stringify({task:TASK,scenario:result.scenario,diagnosticComplete:result.diagnosticComplete,scenarioPassed:result.scenarioPassed,code:result.code,cancelled:result.cancelled,candidateOnly:true}));if(!result.diagnosticComplete)process.exitCode=1;}catch(error){console.log(JSON.stringify({task:TASK,diagnosticComplete:false,code:publicError(error),cancelled:controller.signal.aborted,candidateOnly:true}));process.exitCode=1;}
}
