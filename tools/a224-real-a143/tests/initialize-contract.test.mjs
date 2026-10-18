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
const initializePath='/api/system/account-sets/current/initialize';
const userId='11111111-1111-4111-a111-111111111111';
const backupId='22222222-2222-4222-a222-222222222222';

async function harness({acquire=true,signal,alterPlan,...behavior}={}){
 const runId='a14310190022',scope=manualScope('A143',runId),identity=caseIdentity('A143',runId);
 const plan={task:'A143',mode:'current_tenant_only',runId,runDir:`/private/tmp/a143-${runId}`,databases:[identity.database],manualScope:scope,manualScopeSha256:digest(scope),budget:{agentLogins:1},authorization:{ready:true,operator:'codex',normalUiPassword:true,userGrant:'user_authorized_20261018_codex_normal_ui_login'},admission:{source:'A143',approved:true,futureApprovalId:'OFFLINE_FIXTURE_NOT_AUTHORIZATION'}};
 alterPlan?.(plan);
 const backend={id:'synthetic-owned-backend',baseUrl:'http://127.0.0.1:18280'};
 const state={...behavior,authenticated:false,connected:false,contextClosed:false,logoutPosts:0,anonymousGets:0,contextCloseCalls:0,browserCloseCalls:0,frontendCloseCalls:0,logoutDisposals:0,events:[],publicReceipts:[],loginStarted:deferred(),requestStarted:deferred(),logoutStarted:deferred(),loginGate:deferred(),requestGate:deferred(),logoutGate:deferred()};
 Object.assign(state,{initializePosts:0,initializeDisposals:0,ownerCalls:0,initializeBodies:[],writePaths:[],initializeStarted:deferred(),initializeGate:deferred(),ownerStarted:deferred(),ownerGate:deferred()});
 const accountSet={id:identity.tenantId,code:identity.tenantCode,databaseName:identity.database,schemaName:identity.tenantSchema,enabled:true,initialized:true};
 const backup={id:backupId,backupName:`BK-${scope.tenantCode}-OFFLINE`,backupSchemaName:'bk_a143_offline',accountSetCode:scope.tenantCode};
 const restorePath=`${root}/${backup.backupName}/restore`;
 let observedLogin,provider;
 const sessionData=()=>state.authenticated?{authenticated:true,user:{username:'admin',roleCode:'ADMIN'},tenant:{id:scope.tenantId,code:scope.tenantCode}}:{authenticated:false};
 const response=(data,{status=200,textFailure=false,jsonFailure=false,disposeFailure=false,logout=false,initialize=false,rawText}={})=>({
  status:()=>status,ok:()=>status>=200&&status<300,
  async text(){if(logout&&state.holdLogoutBody)await state.logoutGate.promise;if(textFailure)throw Error(secretMarker);return rawText??JSON.stringify(data);},
  async json(){if(jsonFailure)throw Error(secretMarker);return data;},
  async dispose(){if(logout)state.logoutDisposals++;if(initialize)state.initializeDisposals++;if(disposeFailure)throw Error(secretMarker);}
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
    if(pathname===initializePath){
     assert.equal(options.method,'POST');state.initializePosts++;state.writePaths.push(pathname);state.initializeStarted.resolve();
     assert.equal(Object.isFrozen(options.data),true);state.initializeBodies.push(structuredClone(options.data));
     if(state.initializeTransportFailure)throw Error(secretMarker);
     if(state.holdInitialize)await state.initializeGate.promise;
     if(state.postInitializeOwnerFailure)state.backendFailure=true;
     const data=Object.hasOwn(state,'initializeData')?state.initializeData:{ok:true,accountSet};
     return response(data,{status:state.initializeStatus??200,textFailure:state.initializeBodyFailure,disposeFailure:state.initializeDisposeFailure,initialize:true,rawText:state.initializeRawText});
    }
    if(pathname==='/api/system/logout'){
     assert.equal(options.method,'POST');state.logoutPosts++;state.events.push('logout-post');state.logoutStarted.resolve();
     if(state.logoutTransportFailure)throw Error(secretMarker);
     const status=state.logoutStatus??200;
     if(status===200&&!state.stillAuthenticated)state.authenticated=false;
     return response({ok:status===200},{status,textFailure:state.logoutBodyFailure,disposeFailure:state.logoutDisposeFailure,logout:true});
    }
    assert.ok(pathname===root||pathname===restorePath);assert.equal(options.method,'POST');state.writePaths.push(pathname);state.requestStarted.resolve();
    if(state.holdBusinessRequest)return state.requestGate.promise;
    return response(pathname===root?{ok:true,backup}:{ok:true});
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
 const nativeOwner={async assertBackendBound(value){assert.equal(value,backend);state.ownerCalls++;if(state.holdOwner||state.ownerCalls===state.holdAtOwnerCall){state.ownerStarted.resolve();await state.ownerGate.promise;}if(state.backendFailure)throw Error(secretMarker);return {id:backend.id};},async assertManualAdminReady(){return {userId,username:'admin',initializations:1};}};
 provider=module.namespace.createA141ManualProvider({plan,chromium,nativeOwner,signal,frontendBinding:binding,onPublicReceipt:async receipt=>{
  state.events.push('receipt:'+receipt.kind);state.publicReceipts.push(structuredClone(receipt));
  if(state.failReceiptKind===receipt.kind)throw Error(secretMarker);
 }});
 const input={backend,tenantCode:scope.tenantCode,tenantId:scope.tenantId,backupName:null};
 const handle=acquire?await provider.acquire(input):null;
 return {provider,plan,state,handle,input,accountSet,backup,restorePath,response,
  initialize:()=>provider.request(handle,initializePath,{method:'POST',body:{clearBusinessData:false}}),
  create:()=>provider.request(handle,root,{method:'POST'}),
  allow:()=>provider.allowOwnedRestore({backupId,backupName:backup.backupName}),
  restore:()=>provider.request(handle,restorePath,{method:'POST'}),
  normal:()=>provider.receipts().filter(row=>row.kind==='NORMAL_LOGOUT')};
}

async function checkUnknown(h,work,{pending=true,reason}={}){
 await assert.rejects(work,error=>error.code==='A143_HTTP_WRITE_OUTCOME_UNKNOWN'&&!error.message.includes(secretMarker));
 assert.equal(h.plan.httpOutcomeUnknown,true);assert.equal(h.provider.httpOutcome().unknown,true);assert.equal(h.provider.httpOutcome().pending,pending);
 assert.equal(h.provider.httpOutcome().initializeAttempts,1);
 const receipt=h.provider.receipts().at(-1);assert.equal(receipt.kind,'A143_HTTP_WRITE_OUTCOME');if(reason)assert.equal(receipt.reason,reason);
 assert.throws(h.initialize,/A143_HTTP_OUTCOME_UNKNOWN/);assert.throws(h.create,/A143_HTTP_OUTCOME_UNKNOWN/);await assert.rejects(h.allow(),/A143_HTTP_OUTCOME_UNKNOWN/);
 assert.equal(JSON.stringify(h.provider.receipts()).includes(secretMarker),false);
 h.state.backendFailure=false;
 const closed=await h.provider.close();assert.equal(closed.httpOutcome.unknown,true);assert.equal(closed.httpOutcome.pending,pending);assert.equal(h.plan.httpOutcomeUnknown,true);
 assert.equal(h.state.initializePosts,1);assert.equal(h.state.writePaths.length,1);
}

test('A143 exact task mode run directory database and tenant bindings reject drift',async()=>{
 for(const alterPlan of [p=>{p.task='A142';},p=>{p.mode='restore_only';},p=>{p.runDir='/private/tmp/a143-foreign';},p=>{p.databases=['jdy_a143_foreign'];},p=>{p.manualScope.tenantId=userId;p.manualScopeSha256=digest(p.manualScope);},p=>{p.admission.source='A142';}])await assert.rejects(harness({alterPlan}));
});

test('initialize requires exactly one own clearBusinessData false property',async()=>{
 const h=await harness();
 const symbolBody={clearBusinessData:false};symbolBody[Symbol('extra')]=true;
 const hiddenBody={clearBusinessData:false};Object.defineProperty(hiddenBody,'extra',{value:true});
 const inherited=Object.create({clearBusinessData:false});
 for(const body of [undefined,null,false,'false',[],{}, {clearBusinessData:true},{clearBusinessData:'false'},{clearBusinessData:0},{clearBusinessData:false,extra:true},symbolBody,hiddenBody,inherited]){
  assert.throws(()=>h.provider.request(h.handle,initializePath,{method:'POST',body}),/A143_INITIALIZE/);
 }
 assert.throws(()=>h.provider.request(h.handle,initializePath,{method:'POST'}),/A143_INITIALIZE_BODY_REQUIRED/);
 assert.equal(h.state.initializePosts,0);assert.equal(h.provider.httpOutcome().initializeAttempts,0);assert.equal(h.provider.httpOutcome().unknown,false);
 await h.provider.close();
});

test('getters setters headers and symbol options are rejected without invocation or send',async()=>{
 const h=await harness();let reads=0;
 const options=[
  {method:'POST',get body(){reads++;return {clearBusinessData:false};}},
  {get method(){reads++;return 'POST';},body:{clearBusinessData:false}},
  {method:'POST',body:{get clearBusinessData(){reads++;return false;}}},
  {method:'POST',body:{set clearBusinessData(value){reads++;}}},
  {method:'POST',body:{clearBusinessData:false},headers:{}},
  {method:'POST',body:{clearBusinessData:false},get headers(){reads++;return {};}}
 ];
 const symbolOptions={method:'POST',body:{clearBusinessData:false}};symbolOptions[Symbol('header')]=true;options.push(symbolOptions);
 for(const value of options)assert.throws(()=>h.provider.request(h.handle,initializePath,value));
 for(const [path,method] of [[root,'POST'],['/api/system/logout','POST'],['/api/system/session','GET']])assert.throws(()=>h.provider.request(h.handle,path,{method,body:{clearBusinessData:false}}),/A143_BODY_NOT_ALLOWED/);
 assert.equal(reads,0);assert.equal(h.state.initializePosts,0);assert.equal(h.provider.httpOutcome().initializeAttempts,0);await h.provider.close();
});

test('request body is a fixed false snapshot before the asynchronous owner guard',async()=>{
 const h=await harness(),body={clearBusinessData:false},options={method:'POST',body};
 h.state.holdOwner=true;
 const work=h.provider.request(h.handle,initializePath,options);await h.state.ownerStarted.promise;
 body.clearBusinessData=true;options.body={clearBusinessData:true};options.headers={untrusted:'ignored'};
 h.state.holdOwner=false;h.state.ownerGate.resolve();await work;
 assert.deepEqual(h.state.initializeBodies,[{clearBusinessData:false}]);assert.equal(h.provider.httpOutcome().initializeAttempts,1);await h.provider.close();
});

test('backup is locked until successful initialization and initialization cannot replay',async()=>{
 const h=await harness();assert.throws(h.create,/A143_INITIALIZE_REQUIRED_BEFORE_BACKUP/);
 assert.equal(h.state.writePaths.length,0);assert.equal(h.provider.httpOutcome().backupAttempts,0);
 await h.initialize();assert.throws(h.initialize,/A143_HTTP_WRITE_BUDGET/);
 assert.equal(h.state.initializePosts,1);assert.equal(h.provider.httpOutcome().initializeAttempts,1);await h.create();await h.provider.close();
});

test('initialization to backup restore and verified A143 logout uses the real frozen modules',async()=>{
 const h=await harness();await h.initialize();await h.create();await h.allow();await h.restore();
 const closed=await h.provider.close();
 assert.deepEqual(h.state.writePaths,[initializePath,root,h.restorePath]);assert.equal(closed.normalLogoutVerified,true);assert.equal(closed.drained,true);assert.deepEqual(closed.errors,[]);
 assert.equal(closed.httpOutcome.initializeAttempts,1);assert.equal(closed.httpOutcome.backupAttempts,1);assert.equal(closed.httpOutcome.restoreAttempts,1);assert.equal(closed.httpOutcome.unknown,false);
 assert.equal(h.normal().length,1);assert.equal(h.normal()[0].task,'A143');assert.match(h.normal()[0].receiptId,/^a143-/);assert.equal(h.state.logoutPosts,1);
 assert.deepEqual(h.provider.receipts().filter(x=>x.kind==='A143_HTTP_WRITE_OUTCOME').map(x=>[x.operation,x.state]),[['initialize','PENDING'],['initialize','COMPLETED'],['backup-create','PENDING'],['backup-create','COMPLETED'],['restore','PENDING'],['restore','COMPLETED']]);
});

test('initialize backup and restore share one write reservation',async()=>{
 const h=await harness({holdInitialize:true}),initialize=h.initialize();await h.state.initializeStarted.promise;
 assert.throws(h.initialize,/A143_HTTP_WRITE_IN_PROGRESS/);assert.throws(h.create,/A143_HTTP_WRITE_IN_PROGRESS/);
 h.state.holdInitialize=false;h.state.initializeGate.resolve();await initialize;
 h.state.holdBusinessRequest=true;const create=h.create();await h.state.requestStarted.promise;
 assert.throws(h.initialize,/A143_HTTP_WRITE_IN_PROGRESS/);assert.throws(h.create,/A143_HTTP_WRITE_IN_PROGRESS/);
 h.state.holdBusinessRequest=false;h.state.requestGate.resolve(h.response({ok:true,backup:h.backup}));await create;await h.allow();
 h.state.holdBusinessRequest=true;h.state.requestGate=deferred();h.state.requestStarted=deferred();const restore=h.restore();await h.state.requestStarted.promise;
 assert.throws(h.initialize,/A143_HTTP_WRITE_IN_PROGRESS/);assert.throws(h.create,/A143_HTTP_WRITE_IN_PROGRESS/);assert.throws(h.restore,/A143_HTTP_WRITE_IN_PROGRESS/);
 h.state.holdBusinessRequest=false;h.state.requestGate.resolve(h.response({ok:true}));await restore;await h.provider.close();
 assert.deepEqual(h.state.writePaths,[initializePath,root,h.restorePath]);
});

test('backup stays locked while the post-initialize owner verification is pending',async()=>{
 const h=await harness();h.state.holdAtOwnerCall=h.state.ownerCalls+2;
 const work=h.initialize();await h.state.ownerStarted.promise;
 assert.equal(h.state.initializePosts,1);assert.equal(h.provider.httpOutcome().pending,true);assert.throws(h.create,/A143_HTTP_WRITE_IN_PROGRESS/);
 h.state.ownerGate.resolve();await work;await h.create();await h.provider.close();
});

test('before-send owner failure consumes no initialize attempt and permits recovery',async()=>{
 const h=await harness();h.state.backendFailure=true;await assert.rejects(h.initialize());
 assert.equal(h.state.initializePosts,0);assert.equal(h.provider.httpOutcome().initializeAttempts,0);assert.equal(h.provider.httpOutcome().unknown,false);
 h.state.backendFailure=false;await h.initialize();assert.equal(h.provider.httpOutcome().initializeAttempts,1);await h.provider.close();
});

test('initialize transport failure sticks unknown across subsequent writes and close',async()=>{
 const h=await harness({initializeTransportFailure:true});await checkUnknown(h,h.initialize(),{reason:'TRANSPORT_FAILED'});
});

test('incomplete initialize body and failed disposal retain pending unknown',async()=>{
 for(const behavior of [{initializeBodyFailure:true},{initializeDisposeFailure:true}]){
  const h=await harness(behavior);await checkUnknown(h,h.initialize(),{reason:'TRANSPORT_FAILED'});assert.equal(h.state.initializeDisposals,1);
 }
});

test('complete rejection or unverified success cannot unlock backup',async()=>{
 for(const behavior of [{initializeStatus:409},{initializeData:{ok:false}},{initializeRawText:'invalid-json'}]){
  const h=await harness(behavior);await checkUnknown(h,h.initialize(),{pending:false,reason:behavior.initializeStatus?'COMPLETE_HTTP_REJECTION_RETAINED':'SUCCESS_RESPONSE_UNVERIFIED'});
  if(behavior.initializeStatus)assert.equal(h.provider.receipts().find(x=>x.state==='REJECTED_RETAINED').status,409);
 }
});

test('initialize backend identity failure after response is unknown',async()=>{
 const h=await harness({postInitializeOwnerFailure:true});await checkUnknown(h,h.initialize(),{pending:false,reason:'BACKEND_IDENTITY_UNVERIFIED'});
});

test('initialize response must name the exact enabled initialized tenant database and schema',async()=>{
 for(const field of ['id','code','databaseName','schemaName','enabled','initialized']){
  const h=await harness();h.state.initializeData={ok:true,accountSet:{...h.accountSet,[field]:['enabled','initialized'].includes(field)?false:'FOREIGN'}};
  await checkUnknown(h,h.initialize(),{pending:false,reason:'INITIALIZE_IDENTITY_UNVERIFIED'});
 }
 const h=await harness({initializeData:{ok:true}});await checkUnknown(h,h.initialize(),{pending:false,reason:'INITIALIZE_IDENTITY_UNVERIFIED'});
});

test('preexisting unknown state blocks initialize before transport',async()=>{
 const h=await harness({alterPlan:p=>{p.httpOutcomeUnknown=true;}});
 assert.throws(h.initialize,/A143_HTTP_OUTCOME_UNKNOWN/);assert.throws(h.create,/A143_HTTP_OUTCOME_UNKNOWN/);
 assert.equal(h.state.initializePosts,0);assert.equal(h.provider.httpOutcome().initializeAttempts,0);const closed=await h.provider.close();assert.equal(closed.httpOutcome.unknown,true);
});
