// OFFLINE integration: the provider is evaluated unchanged in a VM, linked to
// the actual frozen session adapter and browser runtime imported below. Only
// browser/HTTP/frontend and the private login helper are synthetic. No sockets,
// credentials, real browser, Docker, database or native process are used.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import vm from 'node:vm';
import {caseIdentity,manualScope} from '../scripts/case-common.mjs';
import {createManualBrowserRuntime} from '../../a224-real-a141/stage/scripts/helpers/manual-browser-runtime.mjs';
import {createManualApiSessions} from '../../a224-real-a141/stage/scripts/helpers/manual-api-sessions.mjs';

const providerURL=new URL('../scripts/agent-provider.mjs',import.meta.url);
const providerSource=await readFile(providerURL,'utf8');
const canonical=x=>JSON.stringify(x,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b))):v);
const digest=x=>createHash('sha256').update(canonical(x)).digest('hex');
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});promise.catch(()=>{});return {promise,resolve,reject};};
const secretMarker='OFFLINE_PRIVATE_ERROR_MUST_NOT_BE_PUBLISHED';
const root='/api/system/account-sets/current/backups';
const userId='11111111-1111-4111-a111-111111111111';
const backupId='22222222-2222-4222-a222-222222222222';

async function harness({acquire=true,signal,...behavior}={}){
 const runId='a14210190004',scope=manualScope('A142',runId),identity=caseIdentity('A142',runId);
 const plan={task:'A142',mode:'current_tenant_only',runId,runDir:`/private/tmp/a142-${runId}`,databases:[identity.database],manualScope:scope,manualScopeSha256:digest(scope),budget:{agentLogins:1},authorization:{ready:true,operator:'codex',normalUiPassword:true,userGrant:'user_authorized_20261018_codex_normal_ui_login'},admission:{source:'A142',approved:true,futureApprovalId:'OFFLINE_FIXTURE_NOT_AUTHORIZATION'}};
 const backend={id:'synthetic-owned-backend',baseUrl:'http://127.0.0.1:18280'};
 const state={...behavior,authenticated:false,connected:false,contextClosed:false,logoutPosts:0,anonymousGets:0,contextCloseCalls:0,browserCloseCalls:0,frontendCloseCalls:0,logoutDisposals:0,events:[],publicReceipts:[],loginStarted:deferred(),requestStarted:deferred(),logoutStarted:deferred(),loginGate:deferred(),requestGate:deferred(),logoutGate:deferred()};
 let observedLogin,provider;
 const sessionData=()=>state.authenticated?{authenticated:true,user:{username:'admin',roleCode:'ADMIN'},tenant:{id:scope.tenantId,code:scope.tenantCode}}:{authenticated:false};
 const response=(data,{status=200,textFailure=false,jsonFailure=false,disposeFailure=false,logout=false}={})=>({
  status:()=>status,ok:()=>status>=200&&status<300,
  async text(){if(logout&&state.holdLogoutBody)await state.logoutGate.promise;if(textFailure)throw Error(secretMarker);return JSON.stringify(data);},
  async json(){if(jsonFailure)throw Error(secretMarker);return data;},
  async dispose(){if(logout)state.logoutDisposals++;if(disposeFailure)throw Error(secretMarker);}
 });
 const ensureOpen=()=>{if(state.contextClosed)throw Error(secretMarker);};
 const context={
  browser:()=>browser,
  async newPage(){return page;},
  async close(){
   state.contextCloseCalls++;state.events.push('context-close');
   state.onContextClose?.();state.contextClosed=true;
   state.requestGate.reject(Error(secretMarker));
  },
  request:{
   async get(url){
    ensureOpen();assert.equal(url,backend.baseUrl+'/api/system/session');
    const afterLogout=state.logoutPosts>0;
    if(afterLogout){state.anonymousGets++;state.events.push('anonymous-session');}
    return response(sessionData(),{status:afterLogout?(state.anonymousStatus??200):200,jsonFailure:afterLogout&&state.anonymousBodyFailure,disposeFailure:afterLogout&&state.anonymousDisposeFailure});
   },
   async fetch(url,options){
    ensureOpen();const pathname=new URL(url).pathname;
    assert.equal(new URL(url).origin,backend.baseUrl);
    if(pathname==='/api/system/session'){assert.equal(options.method,'GET');return response(sessionData());}
    if(pathname==='/api/system/logout'){
     assert.equal(options.method,'POST');state.logoutPosts++;state.events.push('logout-post');state.logoutStarted.resolve();
     if(state.logoutTransportFailure)throw Error(secretMarker);
     const status=state.logoutStatus??200;
     if(status===200&&!state.stillAuthenticated)state.authenticated=false;
     return response({ok:status===200},{status,textFailure:state.logoutBodyFailure,disposeFailure:state.logoutDisposeFailure,logout:true});
    }
    assert.equal(pathname,root);assert.equal(options.method,'POST');state.requestStarted.resolve();
    if(state.holdBusinessRequest)return state.requestGate.promise;
    return response({ok:true,backup:{id:backupId,backupName:`BK-${scope.tenantCode}-OFFLINE`,backupSchemaName:'bk_a142_offline',accountSetCode:scope.tenantCode}});
   }
  }
 };
 const page={
  context:()=>context,
  async goto(url){assert.equal(url,'http://127.0.0.1:15280');},
  waitForResponse(predicate){observedLogin={predicate,...deferred()};return observedLogin.promise;},
  submitSyntheticLogin(){
   state.authenticated=true;
   const loginResponse={url:()=>backend.baseUrl+'/api/system/login',request:()=>({method:()=> 'POST'}),status:()=>200,async finished(){return null;}};
   assert.equal(observedLogin.predicate(loginResponse),true);observedLogin.resolve(loginResponse);
  }
 };
 const browser={
  isConnected:()=>state.connected,
  contexts:()=>state.connected&&!state.contextClosed?[context]:[],
  async newContext(){return context;},
  async close(){
   state.browserCloseCalls++;state.events.push('browser-close');
   if(state.failRuntimeBrowserClose&&state.browserCloseCalls===2)throw Error(secretMarker);
   state.connected=false;state.contextClosed=true;
  }
 };
 const chromium={async launch(options){assert.deepEqual(options,{headless:false});state.connected=true;return browser;}};
 const binding={
  async startFrontend(){return {origin:'http://127.0.0.1:15280'};},
  async close(){state.frontendCloseCalls++;state.onFrontendClose?.();state.frontendClosed=true;if(state.frontendCloseFailure)throw Error(secretMarker);},
  drained:()=>state.frontendClosed===true
 };
 const dependencies={
  'node:assert/strict':{default:assert},'node:crypto':{createHash},'./case-common.mjs':{caseIdentity,manualScope},
  // These are real imports, not closeAll/runtime substitutes.
  '../../a224-real-a141/stage/scripts/helpers/manual-browser-runtime.mjs':{createManualBrowserRuntime},
  '../../a224-real-a141/stage/scripts/helpers/manual-api-sessions.mjs':{createManualApiSessions},
  './helpers/agent-ui-login.mjs':{createOwnedAgentLogin({signal:runtimeSignal,beforeLogin}){
   state.runtimeSignal=runtimeSignal;
   return async({page:loginPage})=>{
    await beforeLogin();state.loginStarted.resolve();
    if(state.holdLogin){
     const cancel=()=>state.loginGate.reject(Object.assign(Error('MANUAL_CANCELLED'),{code:'MANUAL_CANCELLED'}));
     runtimeSignal.addEventListener('abort',cancel,{once:true});
     try{await state.loginGate.promise;}finally{runtimeSignal.removeEventListener('abort',cancel);}
    }
    loginPage.submitSyntheticLogin();return {operator:'codex',method:'normal-ui-password',submitted:true};
   };
  }},
  '../../a224-real-a141/stage/scripts/a141-frontend.mjs':{createA141FrontendBinding(){throw Error('EXPLICIT_OFFLINE_FRONTEND_REQUIRED');}}
 };
 const vmContext=vm.createContext({JSON,structuredClone,AbortController,URL});
 const module=new vm.SourceTextModule(providerSource,{context:vmContext,identifier:fileURLToPath(providerURL)});
 await module.link(specifier=>{
  assert.ok(Object.hasOwn(dependencies,specifier),`Unexpected import ${specifier}`);
  const values=dependencies[specifier];
  return new vm.SyntheticModule(Object.keys(values),function(){for(const [key,value] of Object.entries(values))this.setExport(key,value);},{context:vmContext,identifier:specifier});
 });
 await module.evaluate();
 const nativeOwner={async assertBackendBound(value){assert.equal(value,backend);if(state.backendFailure)throw Error(secretMarker);return {id:backend.id};},async assertManualAdminReady(){return {userId,username:'admin',initializations:1};}};
 provider=module.namespace.createA141ManualProvider({plan,chromium,nativeOwner,signal,frontendBinding:binding,onPublicReceipt:async receipt=>{
  state.events.push('receipt:'+receipt.kind);state.publicReceipts.push(structuredClone(receipt));
  if(state.failReceiptKind===receipt.kind)throw Error(secretMarker);
 }});
 const input={backend,tenantCode:scope.tenantCode,tenantId:scope.tenantId,backupName:null};
 const handle=acquire?await provider.acquire(input):null;
 return {provider,plan,state,handle,input,logout:()=>provider.request(handle,'/api/system/logout',{method:'POST'}),normal:()=>provider.receipts().filter(row=>row.kind==='NORMAL_LOGOUT')};
}

async function failedClose(h,{code,clientsClosed=true,verified=false}={}){
 const promise=h.provider.close();
 await assert.rejects(promise,error=>error.code==='A142_MANUAL_CLOSE_FAILED');
 assert.equal(h.provider.close(),promise,'failed close is never replayed');
 const outcome=h.provider.closeOutcome();
 assert.equal(outcome.started,true);assert.equal(outcome.settled,true);assert.equal(outcome.clientsClosed,clientsClosed);
 assert.equal(outcome.drained,false);assert.equal(h.provider.drained(),false);assert.equal(outcome.normalLogoutVerified,verified);
 assert.ok(outcome.errors.length>0);if(code)assert.ok(outcome.errors.some(row=>row.code===code),JSON.stringify(outcome.errors));
 assert.equal(JSON.stringify({outcome,receipts:h.provider.receipts()}).includes(secretMarker),false);
 return outcome;
}

test('real frozen modules prove one logout after abort, anonymous session and context closure',async()=>{
 const h=await harness();assert.equal(h.provider.closeOutcome().started,false);
 const outcome=await h.provider.close();
 assert.equal(h.state.runtimeSignal.aborted,true);assert.equal(h.state.logoutPosts,1);assert.equal(h.state.anonymousGets,1);
 assert.equal(outcome.normalLogoutVerified,true);assert.equal(outcome.settled,true);assert.equal(outcome.clientsClosed,true);assert.equal(outcome.frontendClosed,true);assert.equal(outcome.drained,true);assert.deepEqual(outcome.errors,[]);
 assert.equal(h.normal().length,1);assert.equal(h.normal()[0].authenticated,false);
 assert.ok(h.state.events.indexOf('anonymous-session')<h.state.events.indexOf('context-close'));
 assert.ok(h.state.events.indexOf('context-close')<h.state.events.indexOf('receipt:NORMAL_LOGOUT'));
 assert.deepEqual(Object.keys(h.normal()[0]).sort(),['authenticated','bodyFinished','kind','method','operator','path','receiptId','runId','sessionStatus','status','task'].sort());
});

test('explicit logout then close never sends a second logout',async()=>{
 const h=await harness();await h.logout();await h.provider.close();
 assert.equal(h.state.logoutPosts,1);assert.equal(h.normal().length,1);assert.equal(h.provider.closeOutcome().normalLogoutVerified,true);
});

test('concurrent explicit logout requests share the owned singleflight',async()=>{
 const h=await harness();await Promise.all([h.logout(),h.logout()]);await h.provider.close();
 assert.equal(h.state.logoutPosts,1);assert.equal(h.normal().length,1);
});

test('401 logout cannot be hidden by real closeAll clientsClosed true',async()=>{
 const h=await harness({logoutStatus:401});
 const outcome=await failedClose(h,{code:'MANUAL_LOGOUT_STATUS_REFUSED'});
 assert.equal(outcome.logoutFailureCode,'MANUAL_LOGOUT_STATUS_REFUSED');assert.equal(h.normal().length,0);assert.equal(h.state.logoutPosts,1);assert.equal(h.state.anonymousGets,0);
 const clone=h.provider.closeOutcome();clone.errors.length=0;clone.normalLogoutVerified=true;
 assert.ok(h.provider.closeOutcome().errors.length);assert.equal(h.provider.closeOutcome().normalLogoutVerified,false);
});

test('200 with still authenticated session fails closed',async()=>{
 const h=await harness({stillAuthenticated:true});await failedClose(h,{code:'MANUAL_LOGOUT_SESSION_ALIVE'});
 assert.equal(h.state.anonymousGets,1);assert.equal(h.normal().length,0);
});

test('transport failure is sanitized and explicit failure is not retried at close',async()=>{
 const h=await harness({logoutTransportFailure:true});
 await assert.rejects(h.logout(),error=>error.code==='A142_NORMAL_LOGOUT_FAILED'&&!error.message.includes(secretMarker));
 h.state.logoutTransportFailure=false;
 await failedClose(h,{code:'A142_NORMAL_LOGOUT_FAILED'});assert.equal(h.state.logoutPosts,1);assert.equal(h.normal().length,0);
});

test('incomplete logout body is disposed and never accepted',async()=>{
 const h=await harness({logoutBodyFailure:true});await failedClose(h,{code:'A142_NORMAL_LOGOUT_FAILED'});
 assert.equal(h.state.logoutDisposals,1);assert.equal(h.state.anonymousGets,0);assert.equal(h.normal().length,0);
});

test('logout response dispose failure never establishes normal logout',async()=>{
 const h=await harness({logoutDisposeFailure:true});await failedClose(h,{code:'A142_NORMAL_LOGOUT_FAILED'});
 assert.equal(h.state.logoutDisposals,1);assert.equal(h.state.anonymousGets,0);assert.equal(h.normal().length,0);
});

test('anonymous session body and disposal failures both fail closed',async()=>{
 for(const behavior of [{anonymousBodyFailure:true},{anonymousDisposeFailure:true}]){
  const h=await harness(behavior);await failedClose(h,{code:'A142_NORMAL_LOGOUT_FAILED'});assert.equal(h.state.logoutPosts,1);assert.equal(h.normal().length,0);
 }
});

test('anonymous session must itself return 200',async()=>{
 const h=await harness({anonymousStatus:401});await failedClose(h,{code:'MANUAL_SESSION_STATUS'});assert.equal(h.normal().length,0);
});

test('runtime context receipt failure after server logout is sticky without retry',async()=>{
 const h=await harness({failReceiptKind:'CONTEXT_CLOSED'});await failedClose(h,{code:'A142_NORMAL_LOGOUT_FAILED'});
 assert.equal(h.state.authenticated,false);assert.equal(h.state.contextClosed,true);assert.equal(h.state.logoutPosts,1);assert.equal(h.normal().length,0);
});

test('NORMAL_LOGOUT receipt delivery failure rejects despite completed server logout',async()=>{
 const h=await harness({failReceiptKind:'NORMAL_LOGOUT'});
 await assert.rejects(h.logout(),error=>error.code==='A142_LOGOUT_RECEIPT_FAILED');
 h.state.failReceiptKind=null;await failedClose(h,{code:'A142_LOGOUT_RECEIPT_FAILED'});
 assert.equal(h.state.logoutPosts,1);assert.equal(h.normal().length,0);assert.equal(h.state.publicReceipts.filter(x=>x.kind==='NORMAL_LOGOUT').length,1);
});

test('runtime cleanup receipt failure keeps clients closure unproven',async()=>{
 const h=await harness({failReceiptKind:'BROWSER_CLEANUP'});await failedClose(h,{clientsClosed:false,verified:true});
 assert.equal(h.state.connected,false);assert.equal(h.state.logoutPosts,1);
});

test('abort and frontend close synchronous reentry return the already latched promise',async()=>{
 const h=await harness();let abortReentry,frontendReentry;
 h.state.runtimeSignal.addEventListener('abort',()=>{abortReentry=h.provider.close();},{once:true});
 h.state.onFrontendClose=()=>{frontendReentry=h.provider.close();};
 const promise=h.provider.close();assert.equal(h.provider.close(),promise);await promise;
 assert.equal(abortReentry,promise);assert.equal(frontendReentry,promise);assert.equal(h.provider.close(),promise);
 assert.equal(h.state.frontendCloseCalls,1);assert.equal(h.state.logoutPosts,1);
});

test('frontend close failure is retained even when normal logout succeeded',async()=>{
 const h=await harness({frontendCloseFailure:true});await failedClose(h,{code:'A142_FRONTEND_CLOSE_FAILED',verified:true});assert.equal(h.state.logoutPosts,1);
});

test('external cancellation permits cleanup logout but cannot produce an accepted close',async()=>{
 const controller=new AbortController(),h=await harness({signal:controller.signal});controller.abort();
 const outcome=await failedClose(h,{code:'A142_MANUAL_CLOSE_CANCELLED',verified:true});assert.equal(outcome.cancelled,true);assert.equal(h.state.logoutPosts,1);
});

test('external cancellation arriving during normal close remains visible after logout',async()=>{
 const controller=new AbortController(),h=await harness({signal:controller.signal,holdLogoutBody:true});
 const promise=h.provider.close(),checked=assert.rejects(promise,error=>error.code==='A142_MANUAL_CLOSE_FAILED');
 await h.state.logoutStarted.promise;assert.equal(h.provider.closeOutcome().logoutPending,true);
 controller.abort();h.state.logoutGate.resolve();await checked;
 const outcome=h.provider.closeOutcome();assert.equal(outcome.cancelled,true);assert.equal(outcome.normalLogoutVerified,true);
 assert.ok(outcome.errors.some(row=>row.code==='A142_MANUAL_CLOSE_CANCELLED'));assert.equal(h.state.logoutPosts,1);
});

test('close during in-flight business request drains clients without inventing logout proof',async()=>{
 const h=await harness({holdBusinessRequest:true});
 const request=h.provider.request(h.handle,root,{method:'POST'});
 const checked=assert.rejects(request,error=>error.code==='A142_HTTP_WRITE_OUTCOME_UNKNOWN');
 await h.state.requestStarted.promise;
 const outcome=await failedClose(h,{code:'A142_MANUAL_CLOSE_CANCELLED'});await checked;
 assert.equal(outcome.cancelled,true);assert.equal(outcome.httpOutcome.unknown,true);assert.equal(outcome.httpOutcome.pending,true);assert.equal(h.plan.httpOutcomeUnknown,true);
 assert.equal(h.state.logoutPosts,0);assert.equal(h.normal().length,0);
});

test('close during login acquisition cancels and drains without a forged logout',async()=>{
 const h=await harness({acquire:false,holdLogin:true});
 const acquisition=h.provider.acquire(h.input),checked=assert.rejects(acquisition);
 await h.state.loginStarted.promise;
 const outcome=await failedClose(h,{code:'A142_MANUAL_CLOSE_CANCELLED'});await checked;
 assert.equal(outcome.cancelled,true);assert.equal(h.state.connected,false);assert.equal(h.state.logoutPosts,0);assert.equal(h.normal().length,0);
});

test('runtime cleanup inner errors are retained even if real closeAll ignores them',async()=>{
 const h=await harness({failRuntimeBrowserClose:true});await failedClose(h,{code:'MANUAL_CLOSE_FAILED',verified:true});
 assert.equal(h.state.connected,false);assert.equal(h.state.browserCloseCalls,2);assert.equal(h.state.logoutPosts,1);
});

test('before-send ownership failure sends no logout and remains sticky',async()=>{
 const h=await harness();h.state.backendFailure=true;
 const outcome=await failedClose(h,{code:'A142_NORMAL_LOGOUT_FAILED'});
 assert.equal(outcome.logoutAttempted,false);assert.equal(h.state.logoutPosts,0);assert.equal(h.normal().length,0);
});

test('unused provider can drain but cannot claim a verified normal logout',async()=>{
 const h=await harness({acquire:false}),outcome=await h.provider.close();
 assert.equal(outcome.drained,true);assert.equal(outcome.normalLogoutVerified,false);assert.equal(outcome.logoutAttempted,false);assert.equal(h.state.logoutPosts,0);
});
