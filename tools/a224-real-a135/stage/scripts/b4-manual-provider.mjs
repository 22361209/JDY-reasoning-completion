import assert from 'node:assert/strict';
import http from 'node:http';
import {readFile,lstat,realpath,writeFile,mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {createManualBrowserRuntime} from './helpers/manual-browser-runtime.mjs';
import {createOwnedAgentLogin,assertA135OperatorPlan,A135_LOGIN_LANES} from './helpers/agent-ui-login.mjs';
const hash=x=>createHash('sha256').update(x).digest('hex');
const ownErrors=new WeakMap();
const fail=code=>{const error=new Error(code);ownErrors.set(error,code);throw error;};
export const publicA135ProviderFailure=error=>ownErrors.get(error)??'A135_PROVIDER_FAILED';
export function createB4ManualProvider({plan,chromium,remainingWallMs,onLoginWaitReady,onPublicReceipt}) {
 const basePin=assertA135OperatorPlan(plan),control=plan.a135Control,scoped=true;
 assert.equal(typeof remainingWallMs,'function');assert.equal(typeof onPublicReceipt,'function');assert(onLoginWaitReady===undefined||typeof onLoginWaitReady==='function');
 const controller=new AbortController();let proxy,proxyClosed=false,clientsClosed=false,closing=false,nextLane=0;
 const requests=new Set(),responses=new Set(),sockets=new Set(),handlers=new Set(),pending=new Set();
 const contexts=new Map(),tracks=new Map(),unbound=[],handleRows=new WeakMap();
 const retain=code=>control.markRetain(code);
 const abort=()=>{retain('A135_CANCELLED');controller.abort();};
 control.signal.addEventListener('abort',abort,{once:true});if(control.signal.aborted)abort();
 const scope=()=>{assert(plan.a135Control===control&&assertA135OperatorPlan(plan)===basePin,'A135_PLAN_CHANGED');};
 const active=()=>{scope();control.assertActive();if(closing||controller.signal.aborted||control.mustRetain())fail('A135_CLIENT_NOT_ACTIVE');};
 const bounded=async(promise,ms,code)=>{let timer;try{return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>{retain(code);try{fail(code);}catch(error){reject(error);}},ms);})]);}finally{clearTimeout(timer);}};
 const emit=async row=>{try{await bounded(Promise.resolve().then(()=>onPublicReceipt(structuredClone(row))),1000,'A135_RECEIPT_FAILED');}catch{retain('A135_RECEIPT_FAILED');fail('A135_RECEIPT_FAILED');}};
 const track=(fn,{cleanup=false,code='A135_CLIENT_OPERATION_FAILED'}={})=>{
  const work=Promise.resolve().then(()=>{if(!cleanup)active();return fn();}).catch(()=>{retain(code);fail(code);});
  pending.add(work);work.finally(()=>pending.delete(work)).catch(()=>{});return work;
 };
 const laneRole=lane=>lane==='WAREHOUSE_UI'?'WAREHOUSE':lane?.slice(0,-4);
 const actorForLane=lane=>plan.actors[laneRole(lane)];
 const contextRow=page=>{const row=contexts.get(page?.context());assert(row&&row.page===page,'A135_EXACT_PAGE_REQUIRED');return row;};
 const formLogin=createOwnedAgentLogin({plan,signal:controller.signal,beforeLogin:async()=>{active();},onPublicReceipt:emit,timeoutMs:60000});
 const runtime=createManualBrowserRuntime({chromium,apiOrigin:plan.apiOrigin,frontendOrigin:plan.frontendOrigin,actors:plan.actors,signal:controller.signal,operator:'codex',approvedFutureScope:true,requestAllowlist:[{method:'GET',path:'/api/system/session'},{method:'GET',path:'/api/system/account-sets'},{method:'GET',path:'/api/system/account-sets/manage'}],timeoutMs:60000,
  getLoginWaitMs:()=>{active();const remaining=remainingWallMs();assert(Number.isInteger(remaining)&&remaining>0,'A135_WALL_DEADLINE');return Math.min(60000,remaining);},
  beforeContextUse:async context=>{active();const row=unbound.shift();assert(row&&!contexts.has(context));row.context=context;contexts.set(context,row);},
  onLoginWaitReady:async input=>{active();const row=contextRow(input.page);assert(row.lane===A135_LOGIN_LANES[nextLane]&&row.loginStarted&&row.contextKind===(nextLane===3?'UI':'API'),'A135_LANE_ORDER');if(onLoginWaitReady)await bounded(Promise.resolve().then(()=>onLoginWaitReady({...input,lane:row.lane})),1000,'A135_LOGIN_NOTIFICATION_FAILED');active();return formLogin({...input,lane:row.lane});},
  onPublicReceipt:async receipt=>{
   if(receipt.kind==='CONTEXT_STARTED'){assert(!tracks.has(receipt.contextTrack));const row={contextTrack:receipt.contextTrack,contextKind:receipt.contextKind,lane:null,page:null,context:null,loginStarted:false,loginVerified:false,logoutPromise:null,closed:false};tracks.set(row.contextTrack,row);unbound.push(row);}
   if(receipt.kind==='CONTEXT_CLOSED'){const row=tracks.get(receipt.contextTrack);assert(row);row.closed=true;}
   if(receipt.kind==='AGENT_UI_LOGIN'){const row=tracks.get(receipt.contextTrack),actor=actorForLane(row?.lane);assert(row&&actor&&row.loginStarted&&row.lane===A135_LOGIN_LANES[nextLane]);assert(receipt.operator==='codex'&&receipt.authenticationMethod==='normal-ui-password'&&receipt.status===200&&receipt.bodyFinished===true&&receipt.actorUserId===actor.userId&&receipt.actorUserIdSource==='OWNER_SQL_PIN'&&receipt.userIdVerifiedBySession===false);assert(receipt.sessionIdentity?.username===actor.username&&receipt.sessionIdentity.roleCode===actor.roleCode&&receipt.sessionIdentity.accountSetId===actor.accountSetId&&receipt.sessionIdentity.accountSetCode==='BLD-TEST');row.loginVerified=true;}
   if(receipt.kind==='BROWSER_CLEANUP'&&(receipt.resourcesRemaining!==0||receipt.errors.length))retain('A135_CLIENT_CLOSE_FAILED');
   await emit({...receipt,...(receipt.contextTrack?{lane:tracks.get(receipt.contextTrack)?.lane??null}:{})});
  }
 });
 const bindPage=(page,lane)=>{const row=contexts.get(page.context());assert(row&&!row.page&&!row.lane);row.page=page;row.lane=lane;return row;};
 const openUi=options=>track(async()=>{assert(nextLane===3&&contexts.size===3&&!(options?.contextKind&&options.contextKind!=='UI'),'A135_UI_OPEN_ORDER');const opened=await runtime.openUi({...options,contextKind:'UI'});bindPage(opened.page,'WAREHOUSE_UI');return opened;});
 const boundPage=selector=>track(async()=>{assert(nextLane<3,'A135_API_OPEN_ORDER');const lane=A135_LOGIN_LANES[nextLane],actor=actorForLane(lane);assert(selector?.username===actor.username&&selector.accountSetCode==='BLD-TEST'&&(!selector.contextKind||selector.contextKind==='API'),'A135_API_ACTOR');assert(![...contexts.values()].some(x=>x.lane===lane));const page=await runtime.boundPage({...selector,contextKind:'API'});bindPage(page,lane);return page;});
 const login=(page,username,role,kind,options)=>track(async()=>{const row=contextRow(page),actor=actorForLane(row.lane);assert(row.lane===A135_LOGIN_LANES[nextLane]&&!row.loginStarted&&username===actor.username&&role===actor.roleCode,'A135_LOGIN_ORDER');row.loginStarted=true;const receipt=await runtime.login(page,username,role,kind,options);assert(row.loginVerified);nextLane++;return receipt;},{code:'A135_LOGIN_FAILED'});
 const logout=(row,perform,preservePage)=>{
  if(row.logoutPromise)return row.logoutPromise;
  row.logoutPromise=track(async()=>{assert(row.loginVerified,'A135_LOGOUT_WITHOUT_LOGIN');const result=await perform();assert(result.status===200&&result.bodyFinished===true,'A135_LOGOUT_RESPONSE');if(preservePage)assert(result.authenticated===false&&result.sessionStatus===200&&result.pagePreserved===true&&!row.page.isClosed());else assert(row.closed,'A135_LOGOUT_CONTEXT_UNCLOSED');await emit({kind:'A135_NORMAL_LOGOUT',lane:row.lane,contextTrack:row.contextTrack,status:200,bodyFinished:true,sessionStatus:200,authenticated:false,pagePreserved:preservePage,contextClosed:!preservePage,ownedHandleVerified:true});return result;},{cleanup:true,code:'A135_LOGOUT_FAILED'});
  return row.logoutPromise;
 };
 const logoutUiPreservingPage=page=>{let row;try{row=contextRow(page);assert(row.lane==='WAREHOUSE_UI');}catch{retain('A135_LOGOUT_FAILED');return Promise.reject(new Error('A135_LOGOUT_FAILED'));}return logout(row,()=>runtime.logoutUiPreservingPage(page),true);};
 const opaqueOwnership=(operation,input)=>{
  if(operation==='cleanup.close-owned-browser-contexts')return closeClients();
  if((operation==='request-with-session'||operation==='cleanup.request-with-session')&&input?.pathname==='/api/system/logout'){
   const row=handleRows.get(input.sessionHandle);if(!row){retain('A135_LOGOUT_FAILED');return Promise.reject(new Error('A135_LOGOUT_FAILED'));}
   return logout(row,()=>runtime.opaqueOwnership(operation,input),false);
  }
  return track(async()=>{const result=await runtime.opaqueOwnership(operation,input);if(operation==='bind-browser-session'){const row=contexts.get(input.context);assert(row?.loginVerified);handleRows.set(result,row);}return result;},{code:'A135_HTTP_OR_SESSION_FAILED'});
 };
 let closeClientsPromise;
 const closeClients=()=>closeClientsPromise??=Promise.resolve().then(async()=>{closing=true;if(pending.size)retain('A135_PENDING_CLIENTS');let receipt;try{receipt=await bounded(runtime.closeContexts(),15000,'A135_CLIENT_CLOSE_FAILED');assert(receipt.resourcesRemaining===0&&receipt.errors.length===0,'A135_CLIENT_CLOSE_FAILED');clientsClosed=true;return receipt;}catch{retain('A135_CLIENT_CLOSE_FAILED');fail('A135_CLIENT_CLOSE_FAILED');}});
 const recordClientCloseOutcome=async receipt=>{const valid=receipt?.clientsClosed===true&&receipt.directClosed===true&&receipt.runtimeClosed===true&&Array.isArray(receipt.errors)&&receipt.errors.length===0;if(!valid)retain('A135_CLIENT_CLOSE_FAILED');await emit({kind:'A135_CLIENT_CLOSE',clientsClosed:valid,directClosed:receipt?.directClosed===true,runtimeClosed:receipt?.runtimeClosed===true,errorCount:Array.isArray(receipt?.errors)?receipt.errors.length:1});};
 const manual=Object.freeze({...runtime,boundPage,login,openUi,logoutUiPreservingPage,opaqueOwnership,identity:(...args)=>track(()=>runtime.identity(...args)),readPublicSession:(...args)=>track(()=>runtime.readPublicSession(...args)),closeContexts:closeClients,recordClientCloseOutcome});
 let failureDirectoryIdentity,failureSerial=0;
 async function persistDriverFailure(record){const dir=plan.failureDirectory;assert(typeof dir==='string'&&dir===plan.runDir+'-failure');if(!failureDirectoryIdentity){await mkdir(dir,{recursive:false,mode:0o700});const stat=await lstat(dir);assert(stat.isDirectory()&&!stat.isSymbolicLink()&&(stat.mode&0o077)===0);failureDirectoryIdentity={dev:stat.dev,ino:stat.ino};}const now=await lstat(dir);assert(now.isDirectory()&&!now.isSymbolicLink()&&now.dev===failureDirectoryIdentity.dev&&now.ino===failureDirectoryIdentity.ino);await writeFile(dir+`/driver-failure-${String(++failureSerial).padStart(8,'0')}.json`,JSON.stringify(record)+'\n',{flag:'wx',mode:0o600});}

 async function waitMainHealth(){for(let i=0;i<180;i++){active();try{const response=await fetch(plan.apiOrigin+'/api/system/health',{signal:AbortSignal.any([controller.signal,AbortSignal.timeout(1000)])});const text=await response.text();active();if(response.ok){assert.equal(JSON.parse(text).status,'UP');return;}}catch{active();}await new Promise(resolve=>setTimeout(resolve,500));}retain('A135_MAIN_HEALTH_FAILED');fail('A135_MAIN_HEALTH_FAILED');}
 async function startFrontend(){active();assert(!proxy);const staticFiles=new Map(plan.frontendPins.map(pin=>[pin.relative,pin]));assert(staticFiles.has('index.html'));
 const apiCases=new Set(['GET /api/system/session','GET /api/system/account-sets','GET /api/system/account-sets/manage','POST /api/system/login','POST /api/system/logout']);
 // The pinned frontend's ADMIN home starts only these three pending-todo reads.
 // Keep the old B4 proxy boundary intact; this narrow exception belongs to the new approval.
 const pendingTodoPaths=new Set(['/api/lists/purchase-order-form-list','/api/lists/sales-order-form-list','/api/lists/production-task-form-list']);
 const pendingTodoSearch='?keyword=&page=1&pageSize=1&view=header&columnFilters=%7B%22pendingTodo%22%3A%7B%22operator%22%3A%22%E7%AD%89%E4%BA%8E%22%2C%22value%22%3A%22true%22%7D%7D';
 proxy=http.createServer((req,res)=>{const work=(async()=>{const url=new URL(req.url,plan.frontendOrigin);if(url.pathname.startsWith('/api/')){
 const allowedBase=apiCases.has(`${req.method} ${url.pathname}`)&&!url.search;
 const allowedPendingTodo=scoped&&req.method==='GET'&&pendingTodoPaths.has(url.pathname)&&url.search===pendingTodoSearch&&!req.headers['transfer-encoding']&&Number(req.headers['content-length']??0)===0;
 if(!allowedBase&&!allowedPendingTodo){res.writeHead(403);res.end();return;}
 active();const upstream=http.request(new URL(url.pathname+url.search,plan.apiOrigin),{method:req.method,headers:{...req.headers,host:new URL(plan.apiOrigin).host}},incoming=>{responses.add(incoming);incoming.once('close',()=>responses.delete(incoming));incoming.once('error',()=>retain('A135_HTTP_UNKNOWN'));res.writeHead(incoming.statusCode,incoming.headers);incoming.pipe(res);incoming.once('end',()=>requests.delete(upstream));});requests.add(upstream);upstream.once('close',()=>requests.delete(upstream));upstream.once('error',()=>{retain('A135_HTTP_UNKNOWN');requests.delete(upstream);if(!res.headersSent)res.writeHead(502);res.end();});req.pipe(upstream);return;
 }
 if(req.method!=='GET'){res.writeHead(405);res.end();return;}const relative=url.pathname==='/'?'index.html':decodeURIComponent(url.pathname.slice(1));const pin=staticFiles.get(relative);if(!pin){res.writeHead(404);res.end();return;}
 try{const file=path.join(plan.frontendDist,relative);assert.equal(await realpath(file),file);const st=await lstat(file);assert(st.isFile()&&!st.isSymbolicLink());const bytes=await readFile(file);assert.equal(hash(bytes),pin.sha256);const type=file.endsWith('.html')?'text/html; charset=utf-8':file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':file.endsWith('.svg')?'image/svg+xml':file.endsWith('.json')?'application/json':'application/octet-stream';res.writeHead(200,{'Content-Type':type});res.end(bytes);}catch{res.writeHead(500);res.end();retain('A135_STATIC_SOURCE_DRIFT');controller.abort('A135_STATIC_SOURCE_DRIFT');}
 })();handlers.add(work);work.catch(()=>{retain('A135_PROXY_HANDLER_FAILED');if(!res.headersSent)res.writeHead(500);res.end();}).finally(()=>handlers.delete(work));});proxy.on('connection',socket=>{sockets.add(socket);socket.once('close',()=>sockets.delete(socket));});await new Promise((yes,no)=>{proxy.once('error',no);active();proxy.listen({host:'127.0.0.1',port:plan.ports.frontend,exclusive:true},yes);});}
 let draining;
 const drain=()=>draining??=Promise.resolve().then(async()=>{
  closing=true;if(pending.size||requests.size||responses.size||handlers.size)retain('A135_PENDING_CLIENTS');const failures=[];
  try{await closeClients();}catch{failures.push('clients');}
  try{
   const stopped=proxy?.listening?new Promise((yes,no)=>proxy.close(error=>error?no(error):yes())):Promise.resolve();
   const waits=[...new Set([...requests,...responses,...sockets])].map(item=>item.closed?Promise.resolve():new Promise(resolve=>{item.once('close',resolve);item.destroy();}));
   await bounded(Promise.allSettled([...waits,stopped,...handlers]).then(results=>{assert(results.every(x=>x.status==='fulfilled'));}),5000,'A135_PROXY_CLOSE_FAILED');
   assert(requests.size===0&&responses.size===0&&sockets.size===0&&handlers.size===0&&!proxy?.listening,'A135_PROXY_CLOSE_FAILED');proxyClosed=true;
  }catch{retain('A135_PROXY_CLOSE_FAILED');failures.push('proxy');}
  control.signal.removeEventListener('abort',abort);
  if(failures.length)fail('A135_PROVIDER_CLOSE_FAILED');
  return Object.freeze({clientsClosed,proxyClosed,pendingOperations:pending.size,retained:control.mustRetain()});
 });
 return Object.freeze({manual,openUi,logoutUiPreservingPage,waitMainHealth,startFrontend,persistDriverFailure,abort:()=>{retain('A135_CANCELLED');controller.abort();},drain,coverage:()=>({...runtime.coverage(),proxyClosed,clientsClosed,pendingOperations:pending.size,retained:control.mustRetain()})});
}
