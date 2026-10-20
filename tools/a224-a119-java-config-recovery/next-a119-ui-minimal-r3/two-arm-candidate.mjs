// Source-only synthetic contrast. No module-level IO and no executable launcher.
import http from 'node:http';
import net from 'node:net';
import {createHash} from 'node:crypto';
import {createA119LateResponseGate} from './fixed-response-gate.mjs';
import {createNativeNetworkObserver} from './bound-request-observer.mjs';

export const ARMS=Object.freeze(['NATIVE_NO_FETCH','CONTEXT_CONTINUE']);
export const OPERATION_MS=15000;
export const ACTUAL_READY=false;
const LIST='/api/lists/sales-order-form-list?view=header';
const SESSION='/api/synthetic/session';
const BILL='SYNTHETIC-A119-OWNED-ONE';
const BROWSER_ARGS=Object.freeze(['--disable-background-networking','--disable-quic','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']);
export const GUARD_REJECTION_REASONS=Object.freeze(['METHOD','BODY','PRIVATE_HEADERS','HOST','ABSOLUTE_ORIGIN','PHASE_PATH_QUERY','BUDGET','CONNECT','UPGRADE','CHECK_CONTINUE']);
export const API_REJECTION_REASONS=Object.freeze(['METHOD','HOST','PATH']);
const reasonCounts=names=>Object.fromEntries(names.map(name=>[name,0]));
// Mutually exclusive public reason labels only. The original rejection counter
// and transport response remain authoritative; no refusal is discounted.
export function countGuardRejection(counts,reasons,reason){need(GUARD_REJECTION_REASONS.includes(reason),'A119_MINIMAL_CONTRACT');counts.rejected++;reasons[reason]++;}
export function countApiRejection(counts,reasons,reason){need(API_REJECTION_REASONS.includes(reason),'A119_MINIMAL_CONTRACT');counts.apiRejected++;reasons[reason]++;}
const failures=new WeakMap();
function fail(code){const e=new Error(code);failures.set(e,code);return e;}
function need(value,code='A119_MINIMAL_CONTRACT'){if(!value)throw fail(code);}
export function publicFailure(e){return failures.get(e)??'A119_MINIMAL_REFUSED';}
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
function bounded(promise,ms,code='A119_MINIMAL_TIMEOUT'){
 let timer;return Promise.race([Promise.resolve(promise),new Promise((_,reject)=>{timer=setTimeout(()=>reject(fail(code)),ms);})]).finally(()=>clearTimeout(timer));
}
function loopback(value){
 let u;try{u=new URL(value);}catch{throw fail('A119_MINIMAL_ORIGIN');}
 need(u.origin===value&&u.protocol==='http:'&&u.hostname==='127.0.0.1'&&u.port&&Number(u.port)>1024&&!u.username&&!u.password,'A119_MINIMAL_ORIGIN');return u;
}
export function fixedProtocol({frontendOrigin,apiOrigin,guardOrigin,nonce}){
 const origins=[frontendOrigin,apiOrigin,guardOrigin];origins.forEach(loopback);
 need(new Set(origins).size===3&&typeof nonce==='string'&&/^[0-9a-f]{48}$/.test(nonce),'A119_MINIMAL_INPUT');
 const owned=new Set([15276,18276,54276,63276,15277,18277,54277,63277,15426,54426,63426]);
 need(origins.every(x=>!owned.has(Number(new URL(x).port))),'A119_MINIMAL_RESERVED_PORT');
 return Object.freeze({frontendOrigin,apiOrigin,guardOrigin,nonce,listPath:LIST,sessionPath:SESSION,boundPath:LIST+'&__a119_hold='+nonce,boundUrl:frontendOrigin+LIST+'&__a119_hold='+nonce});
}
export function allowedFixturePath(protocol,path,phase){
 return path==='/'||path==='/favicon.ico'||path===SESSION||phase==='OLD'&&path===protocol.boundPath||phase==='TARGET'&&path===LIST;
}
export function forwardDecision(protocol,{method,url,host,hasBody=false,hasPrivateHeaders=false},phase){
 if(method!=='GET'||hasBody||hasPrivateHeaders||typeof url!=='string'||host!==new URL(protocol.frontendOrigin).host)return false;
 const prefix=protocol.frontendOrigin;
 return url.startsWith(prefix+'/')&&allowedFixturePath(protocol,url.slice(prefix.length),phase)&&url===prefix+url.slice(prefix.length);
}
export function classifyGuardRejection(protocol,{method,url,host,hasBody=false,hasPrivateHeaders=false},phase){
 if(method!=='GET')return 'METHOD';
 if(hasBody)return 'BODY';
 if(hasPrivateHeaders)return 'PRIVATE_HEADERS';
 if(host!==new URL(protocol.frontendOrigin).host)return 'HOST';
 const prefix=protocol.frontendOrigin;
 if(typeof url!=='string'||!url.startsWith(prefix+'/'))return 'ABSOLUTE_ORIGIN';
 if(!allowedFixturePath(protocol,url.slice(prefix.length),phase)||url!==prefix+url.slice(prefix.length))return 'PHASE_PATH_QUERY';
 return null;
}
export function classifyApiRejection(protocol,{method,url,host}){
 if(method!=='GET')return 'METHOD';
 if(host!==new URL(protocol.apiOrigin).host)return 'HOST';
 return [SESSION,LIST].includes(url)?null:'PATH';
}
export function makeForwardHandler(protocol,{request=http.request,phase,track=()=>{},counts,rejectionReasons=reasonCounts(GUARD_REJECTION_REASONS)}){
 need(typeof request==='function'&&typeof phase==='function'&&counts,'A119_MINIMAL_GUARD_INPUT');
 return (req,res)=>{
  const input={method:req.method,url:req.url,host:req.headers.host,hasBody:!!req.headers['transfer-encoding']||!!req.headers['content-length']&&req.headers['content-length']!=='0',hasPrivateHeaders:!!req.headers.authorization||!!req.headers.cookie||!!req.headers['proxy-authorization']},currentPhase=phase();
  const accepted=forwardDecision(protocol,input,currentPhase);
  if(!accepted||counts.accepted>=64){countGuardRejection(counts,rejectionReasons,!accepted?classifyGuardRejection(protocol,input,currentPhase):'BUDGET');res.writeHead(403);res.end();return;}
  counts.accepted++;let up;
  try{
   up=request(req.url,{method:'GET',agent:false,headers:{host:new URL(protocol.frontendOrigin).host,connection:'close'},maxHeaderSize:16384},incoming=>{
    track(incoming);if(incoming.statusCode!==200&&incoming.statusCode!==204){counts.invalidUpstream++;incoming.destroy();res.destroy();return;}
    // Redirects are never forwarded, and no request/response header is exported.
    res.writeHead(incoming.statusCode,incoming.headers);incoming.pipe(res);
   });track(up);track(res);up.on('socket',track);up.once('error',()=>{counts.errors++;res.destroy();});req.once('aborted',()=>up.destroy());req.pipe(up);
  }catch{counts.errors++;try{up?.destroy();}catch{}res.destroy();}
 };
}
function trackObjects(){
 const objects=new Set();
 const track=o=>{if(o.closed===true)return;o.once('close',()=>objects.delete(o));objects.add(o);};
 return {track,objects,async close(){const waits=[...objects].map(o=>o.closed?Promise.resolve():new Promise(resolve=>o.once('close',resolve)));for(const o of objects)try{o.destroy();}catch{}await bounded(Promise.all(waits),5000,'A119_MINIMAL_STREAM_CLOSE');need(objects.size===0,'A119_MINIMAL_STREAM_CLOSE');}};
}
async function listen(server,origin){
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen({host:'127.0.0.1',port:Number(new URL(origin).port),exclusive:true},resolve);});
}
async function closeServer(server,tracked){
 const stopped=server?.listening?new Promise((resolve,reject)=>server.close(e=>e?reject(e):resolve())):Promise.resolve();
 await tracked.close();await bounded(stopped,5000,'A119_MINIMAL_SERVER_CLOSE');need(!server?.listening,'A119_MINIMAL_SERVER_CLOSE');return true;
}
async function portFree(origin){
 return new Promise(resolve=>{const socket=net.connect({host:'127.0.0.1',port:Number(new URL(origin).port)});let settled=false;const done=value=>{if(settled)return;settled=true;socket.destroy();resolve(value);};socket.once('connect',()=>done(false));socket.once('error',e=>done(e.code==='ECONNREFUSED'));socket.setTimeout(1000,()=>done(false));});
}
export function createSyntheticService(protocol,{createFrontend}){
 need(typeof createFrontend==='function','A119_MINIMAL_FRONTEND_REQUIRED');
 let phase='OLD',upstream,guard,frontend,gate,opened,started=false;
 const apiObjects=trackObjects(),guardObjects=trackObjects();
 const counts={accepted:0,rejected:0,invalidUpstream:0,errors:0,apiAccepted:0,apiRejected:0};
 const guardRejectionReasons=reasonCounts(GUARD_REJECTION_REASONS),apiRejectionReasons=reasonCounts(API_REJECTION_REASONS);
 const script=`fetch(${JSON.stringify(SESSION)}).then(r=>r.json()).then(s=>{document.querySelector('#phase').dataset.phase=s.phase;});document.querySelector('#read').onclick=()=>{void fetch(${JSON.stringify(protocol.boundUrl)}).then(r=>r.json()).then(()=>{},()=>{});};document.querySelector('#reload').onclick=()=>location.reload();`;
 const csp="default-src 'none'; script-src 'sha256-"+createHash('sha256').update(script).digest('base64')+"'; connect-src 'self'; img-src data:; base-uri 'none'; form-action 'none'";
 const html=Buffer.from(`<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><link rel="icon" href="data:,"><title>A119 minimal contrast</title><div id="phase" data-phase="pending"></div><button id="read">Read held list</button><button id="reload">Reload</button><script>${script}</script>`);
 const file='/__a119_minimal_synthetic__/index.html';
 return {
  protocol,counts,guardRejectionReasons,apiRejectionReasons,get gate(){return gate;},get frontend(){return frontend;},
  async start(){
   need(!started,'A119_MINIMAL_START_ONCE');started=true;
   upstream=http.createServer({maxHeaderSize:16384},(req,res)=>{
    const reason=classifyApiRejection(protocol,{method:req.method,url:req.url,host:req.headers.host});
    if(reason!==null){countApiRejection(counts,apiRejectionReasons,reason);res.writeHead(403);res.end();return;}
    counts.apiAccepted++;res.writeHead(200,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify(req.url===SESSION?{ready:true,phase:phase==='OLD'?'old':'target',sessionMarker:protocol.nonce}:{total:phase==='OLD'?1:0,rows:phase==='OLD'?[{billNo:BILL}]:[]}));
   });upstream.on('connection',apiObjects.track);await listen(upstream,protocol.apiOrigin);
   gate=createA119LateResponseGate({frontendOrigin:protocol.frontendOrigin,apiOrigin:protocol.apiOrigin,diagnosticNonce:protocol.nonce});
   frontend=createFrontend({frontendOrigin:protocol.frontendOrigin,apiOrigin:protocol.apiOrigin,distDirectory:'/__a119_minimal_synthetic__',pins:[{path:file,sha256:sha(html)}],lateReadGate:gate,fsIO:{async readFile(p){need(p===file,'A119_MINIMAL_HTML_ONLY');return Buffer.from(html);}}});await frontend.start();
   guard=http.createServer({maxHeaderSize:16384},makeForwardHandler(protocol,{phase:()=>phase,track:guardObjects.track,counts,rejectionReasons:guardRejectionReasons}));
   const refuseSocket=reason=>(_req,socket)=>{countGuardRejection(counts,guardRejectionReasons,reason);socket.destroy();};guard.on('connect',refuseSocket('CONNECT'));guard.on('upgrade',refuseSocket('UPGRADE'));guard.on('checkContinue',(_req,res)=>{countGuardRejection(counts,guardRejectionReasons,'CHECK_CONTINUE');res.writeHead(403);res.end();});guard.on('connection',guardObjects.track);await listen(guard,protocol.guardOrigin);
  },
  openHeld(){need(gate&&!opened&&phase==='OLD','A119_MINIMAL_OPEN_ONCE');opened=gate.open({expectedBillNumbers:[BILL]});need(opened.bindRequest({url:protocol.frontendOrigin+LIST,method:'GET'})===protocol.boundUrl,'A119_MINIMAL_BOUND_URL');return opened;},
  switchTarget(){need(opened?.state().ready===true&&phase==='OLD','A119_MINIMAL_SWITCH');phase='TARGET';},
  async closeGate(){try{await gate?.close();}finally{const s=gate?.state();need(!s||s.closed&&s.streamsPending===0&&s.bufferBytes===0,'A119_MINIMAL_GATE_CLOSE');}},
  async closeFrontend(){if(!frontend)return true;try{await bounded(frontend.close(),6000,'A119_MINIMAL_FRONT_CLOSE');}finally{const s=frontend.state();need(s.listening===false&&s.upstreams===0&&s.responses===0&&s.sockets===0&&s.handlers===0,'A119_MINIMAL_FRONT_CLOSE');}return true;},
  closeGuard:()=>closeServer(guard,guardObjects),closeUpstream:()=>closeServer(upstream,apiObjects),
  async portsFree(){return (await Promise.all([protocol.frontendOrigin,protocol.apiOrigin,protocol.guardOrigin].map(portFree))).every(v=>v===true);}
 };
}
export function classifyPair(cells){
 if(cells.length!==2||!ARMS.every((arm,i)=>cells[i].arm===arm&&cells[i].validContrastCell===true))return 'INCONCLUSIVE_INVALID';
 const [a,b]=cells.map(c=>c.originalTerminalProven);
 return a&&!b?'CONTEXT_INTERCEPTION_INVOLVEMENT':a&&b?'BOTH_TERMINALS_PRESENT':!a&&!b?'COMMON_PATH_UNRESOLVED':'INCONCLUSIVE_REVERSED';
}
export function normalProxyLaunchOptions(protocol,input){
 const plain=value=>value&&Object.getPrototypeOf(value)===Object.prototype&&Object.values(Object.getOwnPropertyDescriptors(value)).every(d=>'value'in d);
 need(plain(input)&&Object.keys(input).sort().join(',')==='args,env,executablePath'&&typeof input.executablePath==='string'&&input.executablePath.startsWith('/')&&Array.isArray(input.args)&&input.args.length===3&&new Set(input.args).size===3&&BROWSER_ARGS.every(x=>input.args.includes(x)),'A119_MINIMAL_LAUNCH_INPUT');
 need(plain(input.env)&&Object.keys(input.env).sort().join(',')==='HOME,LANG,PATH,TMPDIR'&&Object.values(input.env).every(v=>typeof v==='string'&&v.length>0&&v.length<=4096&&!/[\0\r\n]/.test(v))&&input.env.HOME==='/Users/linzhenyue'&&input.env.LANG==='C.UTF-8'&&input.env.TMPDIR==='/private/tmp','A119_MINIMAL_LAUNCH_INPUT');
 return {executablePath:input.executablePath,args:[...input.args],env:{...input.env},headless:false,proxy:{server:protocol.guardOrigin,bypass:'<-loopback>'}};
}
export function createPassiveScopeObservation(page,protocol,phase){
 const context=page.context(),frame=page.mainFrame();let count=0,violations=0,sealed=false,removed=false,afterSeal=0;
 const onRequest=req=>{
  if(sealed){afterSeal=Math.min(afterSeal+1,65);return;}
  count=Math.min(count+1,65);
  try{if(count>64||!forwardDecision(protocol,{method:req.method(),url:req.url(),host:new URL(protocol.frontendOrigin).host},phase())||req.frame()!==frame||req.frame().page()!==page||page.context()!==context)violations=Math.min(violations+1,65);}catch{violations=Math.min(violations+1,65);}
 };
 context.on('request',onRequest);
 return {snapshot:()=>Object.freeze({observedRequests:count,violations,inScope:count>0&&violations===0,sealed,eventsAfterSealIgnored:afterSeal>0,listenersRemoved:removed}),seal(){sealed=true;},close(){sealed=true;context.off('request',onRequest);removed=true;}};
}
export async function runArm({arm,protocol,chromium,service,launchOptions,signal}){
 need(ARMS.includes(arm)&&service.protocol===protocol,'A119_MINIMAL_ARM');
 // Normal proxy configuration and finite observations retain the old synthetic
 // network boundary. They do not claim a host-level no-direct-bypass proof.
 let browser,context,page,observer,scopeObserver,scopeSealed,held,code=null,sealed=null,releaseProof,deadline,proxyConfigured=false;
 const flags={oldSession:false,upstreamReady:false,switchMarked:false,reloaded:false,targetSession:false,released:false,targetEmpty:false};
 const closure={observer:false,scopeObserver:false,context:false,browser:false,gate:false,frontend:false,guard:false,upstream:false,portsFree:false};
 let routeRefused=0;
 const remaining=()=>{signal?.throwIfAborted();const n=deadline-performance.now();need(n>0,'A119_MINIMAL_OPERATION_TIMEOUT');return n;};
 const operation=p=>bounded(p,remaining(),'A119_MINIMAL_OPERATION_TIMEOUT');
 const safeClose=async(key,operation)=>{try{await operation();closure[key]=true;}catch{code??='A119_MINIMAL_CLOSURE_UNPROVEN';}};
 try{
  const normalLaunch=normalProxyLaunchOptions(protocol,launchOptions);
  await service.start();
  browser=await chromium.launch(normalLaunch);proxyConfigured=true;
  context=await browser.newContext({serviceWorkers:'block'});
  if(arm==='CONTEXT_CONTINUE')await context.route('**/*',async route=>{
   const req=route.request();let accepted=false;try{const u=new URL(req.url());accepted=req.method()==='GET'&&u.origin===protocol.frontendOrigin&&[ '/', '/favicon.ico',SESSION,LIST,protocol.boundPath].includes(u.pathname+u.search);}catch{}
   if(!accepted){routeRefused++;await route.abort('blockedbyclient');return;}await route.continue();
  });
  page=await context.newPage();page.setDefaultTimeout(10000);page.setDefaultNavigationTimeout(10000);
  scopeObserver=createPassiveScopeObservation(page,protocol,()=>flags.switchMarked?'TARGET':'OLD');
  await page.goto(protocol.frontendOrigin,{waitUntil:'networkidle'});await page.locator('#phase[data-phase="old"]').waitFor({state:'attached'});
  const oldSession=await page.evaluate(async({path,expected})=>{const r=await fetch(path);const x=await r.json();return r.status===200&&x.ready===true&&x.phase==='old'&&x.sessionMarker===expected;},{path:SESSION,expected:protocol.nonce});need(oldSession===true,'A119_MINIMAL_OLD_SESSION');flags.oldSession=true;
  observer=createNativeNetworkObserver(page,{origin:protocol.frontendOrigin,expectedRequestUrl:protocol.boundUrl,signal});await observer.ready();deadline=performance.now()+OPERATION_MS;
  held=service.openHeld();await operation(page.locator('#read').click());await operation(held.ready());
  const state=held.state();need(state.upstreamComplete&&state.ready&&!state.releaseRequested&&!state.responseStarted,'A119_MINIMAL_READY');flags.upstreamReady=true;
  observer.markSwitchStarted();flags.switchMarked=true;service.switchTarget();
  await operation(page.locator('#reload').click());await operation(page.locator('#phase[data-phase="target"]').waitFor({state:'attached'}));flags.reloaded=true;
  const session=await operation(page.evaluate(async({path,expected})=>{const r=await fetch(path);const x=await r.json();return r.status===200&&x.ready===true&&x.phase==='target'&&x.sessionMarker===expected;},{path:SESSION,expected:protocol.nonce}));need(session===true,'A119_MINIMAL_TARGET_SESSION');flags.targetSession=true;
  releaseProof=await operation(held.release());need(releaseProof.released&&releaseProof.upstreamValidated&&releaseProof.oldBillCount===1&&releaseProof.browserRequestTerminalProven===false,'A119_MINIMAL_GATE_RELEASE');flags.released=true;
  const empty=await operation(page.evaluate(async path=>{const r=await fetch(path);const x=await r.json();return r.status===200&&x.total===0&&Array.isArray(x.rows)&&x.rows.length===0;},LIST));need(empty===true,'A119_MINIMAL_TARGET_EMPTY');flags.targetEmpty=true;
  // Only actual Page Request terminals from the observer satisfy the oracle.
  while(!observer.snapshot().page.proven&&!observer.snapshot().page.failed){await operation(new Promise(resolve=>setTimeout(resolve,20)));}
 }catch(e){code=publicFailure(e);}
 finally{
  // Capture and seal BEFORE gate abort, unroute, context close or browser close.
  if(observer){sealed=observer.snapshot();observer.sealBeforeCleanup();}
  if(scopeObserver){scopeSealed=scopeObserver.snapshot();scopeObserver.seal();}
  await safeClose('observer',()=>observer?observer.close():Promise.resolve());
  await safeClose('scopeObserver',()=>scopeObserver?scopeObserver.close():Promise.resolve());
  await safeClose('gate',()=>service.closeGate());
  await safeClose('context',()=>context?bounded(context.close(),10000):Promise.resolve());
  await safeClose('browser',async()=>{if(browser){await bounded(browser.close(),10000);need(!browser.isConnected(),'A119_MINIMAL_BROWSER_CLOSE');}});
  await safeClose('frontend',()=>service.closeFrontend());await safeClose('guard',()=>service.closeGuard());await safeClose('upstream',()=>service.closeUpstream());
  await safeClose('portsFree',async()=>need(await service.portsFree(),'A119_MINIMAL_PORTS'));
 }
 const allClosed=Object.values(closure).every(x=>x===true),networkValid=scopeSealed?.inScope===true&&Object.entries(service.counts).every(([k,v])=>!['rejected','apiRejected','errors','invalidUpstream'].includes(k)||v===0);
 const guardRejectionReasons={...service.guardRejectionReasons},apiRejectionReasons={...service.apiRejectionReasons};
 const guardRejectionSumMatches=GUARD_REJECTION_REASONS.every(k=>Number.isSafeInteger(guardRejectionReasons[k])&&guardRejectionReasons[k]>=0)&&Object.values(guardRejectionReasons).reduce((a,b)=>a+b,0)===service.counts.rejected;
 const apiRejectionSumMatches=API_REJECTION_REASONS.every(k=>Number.isSafeInteger(apiRejectionReasons[k])&&apiRejectionReasons[k]>=0)&&Object.values(apiRejectionReasons).reduce((a,b)=>a+b,0)===service.counts.apiRejected;
 const cellReady=Object.values(flags).every(x=>x===true)&&allClosed&&networkValid&&routeRefused===0&&!signal?.aborted&&guardRejectionSumMatches&&apiRejectionSumMatches;
 const originalTerminalProven=sealed?.page.proven===true;
 const terminalMissingOnly=code==='A119_MINIMAL_OPERATION_TIMEOUT'&&cellReady&&!originalTerminalProven;
 return {arm,deadlineMs:OPERATION_MS,flags,preCleanupObserver:sealed,preCleanupScopeObservation:scopeSealed,normalProxyConfigured:proxyConfigured,loopbackProxyConfigured:proxyConfigured,noDirectBypassProven:false,originalTerminalProven,closure,allClosed,networkValid,requestCounts:{...service.counts},guardRejectionReasons,apiRejectionReasons,guardRejectionSumMatches,apiRejectionSumMatches,routeRefused,code,validContrastCell:cellReady&&(code===null||terminalMissingOnly)&&sealed?.originalCaptured===true&&sealed?.failed===false,proxyTerminalNeverAccepted:releaseProof?.browserRequestTerminalProven===false,businessAcceptance:false,historicalUnknownCleared:false,reuseApproved:false};
}
