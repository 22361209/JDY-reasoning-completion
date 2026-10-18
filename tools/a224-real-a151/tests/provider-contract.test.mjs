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
import {caseScope} from '../stage/scripts/migration-case-support.mjs';
import {createManualBrowserRuntime} from '../stage/scripts/helpers/manual-browser-runtime.mjs';
import {createManualApiSessions} from '../stage/scripts/helpers/manual-api-sessions.mjs';

const providerURL=new URL('../stage/scripts/a141-manual-provider.mjs',import.meta.url);
const providerSource=await readFile(providerURL,'utf8');
const canonical=x=>JSON.stringify(x,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b))):v);
const digest=x=>createHash('sha256').update(canonical(x)).digest('hex');
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});promise.catch(()=>{});return {promise,resolve,reject};};
const secretMarker='OFFLINE_PRIVATE_ERROR_MUST_NOT_BE_PUBLISHED';
const root='/api/system/account-sets/current/backups';
const userId='11111111-1111-4111-a111-111111111111';
const backupId='22222222-2222-4222-a222-222222222222';

async function harness({acquire=true,signal,alterPlan,...behavior}={}){
 const runId='a14710190038',identity=caseScope('A147',runId);
 const scope={task:'A147',tenantCode:identity.tenantCode,tenantId:identity.tenantId,backupName:null,requestAllowlist:[{method:'GET',path:'/api/system/session'},{method:'POST',path:root}]};
 const operatorScope={operator:'codex',normalUiPassword:true,userGrant:'user_authorized_20261018_codex_normal_ui_login'};
 let plan={task:'A147',mode:'restore_only',runId,runDir:`/private/tmp/a147-${runId}`,databases:[identity.database],manualScope:scope,manualScopeSha256:digest(scope),operatorScope,budget:{agentLogins:1},authorization:{ready:true,...operatorScope},admission:{source:'A147',approved:true,futureApprovalId:'OFFLINE_FIXTURE_NOT_AUTHORIZATION'}};
 alterPlan?.(plan);
 const backend={id:'synthetic-owned-backend',baseUrl:'http://127.0.0.1:18280',phase:'restore'};
 const state={...behavior,authenticated:false,connected:false,contextClosed:false,logoutPosts:0,anonymousGets:0,contextCloseCalls:0,browserCloseCalls:0,frontendCloseCalls:0,logoutDisposals:0,events:[],publicReceipts:[],loginStarted:deferred(),requestStarted:deferred(),logoutStarted:deferred(),loginGate:deferred(),requestGate:deferred(),logoutGate:deferred()};
 Object.assign(state,{writePaths:[],ownerCalls:0,frontendStarts:0});
 const backup={id:backupId,backupName:`BK-${scope.tenantCode}-OFFLINE`,backupSchemaName:'bk_a147_offline',accountSetCode:scope.tenantCode};
 const restorePath=`${root}/${backup.backupName}/restore`;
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
    assert.ok(pathname===root||pathname===restorePath);assert.equal(options.method,'POST');assert.equal(Object.hasOwn(options,'data'),false);state.writePaths.push(pathname);state.requestStarted.resolve();
    if(state.writeTransportFailure)throw Error(secretMarker);
    if(state.holdBusinessRequest)return state.requestGate.promise;
    if(state.postWriteBackendChange)state.backendDatabase='jdy_foreign';
    return response(pathname===root?{ok:true,backup:state.backupResponse??backup}:{ok:true},{status:state.writeStatus??200,textFailure:state.writeBodyFailure,disposeFailure:state.writeDisposeFailure});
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
  async startFrontend(){state.frontendStarts++;return {origin:'http://127.0.0.1:15280'};},
  async close(){state.frontendCloseCalls++;state.onFrontendClose?.();state.frontendClosed=true;if(state.frontendCloseFailure)throw Error(secretMarker);},
  drained:()=>state.frontendClosed===true
 };
 const dependencies={
  'node:assert/strict':{default:assert},'node:crypto':{createHash},'./migration-case-support.mjs':{caseScope},
  // These are real imports, not closeAll/runtime substitutes.
  './helpers/manual-browser-runtime.mjs':{createManualBrowserRuntime},
  './helpers/manual-api-sessions.mjs':{createManualApiSessions},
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
  './a141-frontend.mjs':{createA141FrontendBinding(){throw Error('EXPLICIT_OFFLINE_FRONTEND_REQUIRED');}}
 };
 const vmContext=vm.createContext({structuredClone,AbortController,URL,planFixtureJson:JSON.stringify(plan)});
 // A production JSON plan and provider object literals share one realm. Build
 // this fixture there too, preserving strict comparisons without mocking them.
 plan=vm.runInContext('JSON.parse(planFixtureJson)',vmContext);delete vmContext.planFixtureJson;
 const module=new vm.SourceTextModule(providerSource,{context:vmContext,identifier:fileURLToPath(providerURL)});
 await module.link(specifier=>{
  assert.ok(Object.hasOwn(dependencies,specifier),`Unexpected import ${specifier}`);
  const values=dependencies[specifier];
  return new vm.SyntheticModule(Object.keys(values),function(){for(const [key,value] of Object.entries(values))this.setExport(key,value);},{context:vmContext,identifier:specifier});
 });
 await module.evaluate();
 const nativeOwner={async assertBackendBound(value){assert.equal(value,backend);state.ownerCalls++;if(state.backendFailure)throw Error(secretMarker);return {id:backend.id,database:state.backendDatabase??identity.database};},async assertManualAdminReady(){return {userId,username:'admin',initializations:1};}};
 provider=module.namespace.createA141ManualProvider({plan,chromium,nativeOwner,signal,frontendBinding:binding,onPublicReceipt:async receipt=>{
  state.events.push('receipt:'+receipt.kind);state.publicReceipts.push(structuredClone(receipt));
  if(state.failReceiptKind===receipt.kind)throw Error(secretMarker);
 }});
 const input={backend,tenantCode:scope.tenantCode,tenantId:scope.tenantId,backupName:null};
 const handle=acquire?await provider.acquire(input):null;
 return {provider,plan,state,handle,input,identity,backup,restorePath,response,
  create:()=>provider.request(handle,root,{method:'POST'}),
  allow:()=>provider.allowOwnedRestore({backupId,backupName:backup.backupName}),
  restore:()=>provider.request(handle,restorePath,{method:'POST'}),
  normal:()=>provider.receipts().filter(row=>row.kind==='NORMAL_LOGOUT')};
}

async function checkUnknown(h,work,{pending=true,reason}={}){
 await assert.rejects(work,error=>error.code==='A147_HTTP_WRITE_OUTCOME_UNKNOWN'&&!error.message.includes(secretMarker));
 assert.equal(h.plan.httpOutcomeUnknown,true);assert.equal(h.provider.httpOutcome().unknown,true);assert.equal(h.provider.httpOutcome().pending,pending);
 const receipt=h.provider.receipts().at(-1);assert.equal(receipt.kind,'A147_HTTP_WRITE_OUTCOME');if(reason)assert.equal(receipt.reason,reason);
 const writes=h.state.writePaths.length;
 assert.throws(h.create,/A147_HTTP_OUTCOME_UNKNOWN/);await assert.rejects(h.allow(),/A147_HTTP_OUTCOME_UNKNOWN/);
 if(h.provider.httpOutcome().restoreAttempts)assert.throws(h.restore,/A147_HTTP_OUTCOME_UNKNOWN/);
 assert.equal(h.state.writePaths.length,writes);assert.equal(JSON.stringify(h.provider.receipts()).includes(secretMarker),false);
 h.state.backendDatabase=h.identity.database;h.state.backendFailure=false;
 const closed=await h.provider.close();assert.equal(closed.httpOutcome.unknown,true);assert.equal(closed.httpOutcome.pending,pending);assert.equal(h.plan.httpOutcomeUnknown,true);
}

test('A147 uses the unchanged legacy caseScope tenantId algorithm',async()=>{
 const h=await harness();
 const hex=createHash('sha256').update('A147:'+h.plan.runId+':tenantId').digest('hex').slice(0,32);
 const expected=`${hex.slice(0,8)}-${hex.slice(8,12)}-4${hex.slice(13,16)}-a${hex.slice(17,20)}-${hex.slice(20)}`;
 assert.equal(h.plan.manualScope.tenantId,expected);assert.equal(h.plan.databases[0],`jdy_a147_mig_${h.plan.runId}`);assert.equal(h.plan.mode,'restore_only');
 await h.provider.close();
});

test('A147 rejects A151 current-tenant legacy human and altered identity scopes',async()=>{
 const alterations=[
  p=>{p.task='A151';},p=>{p.mode='current_tenant_only';},p=>{p.runDir='/private/tmp/a142-'+p.runId;},
  p=>{p.databases=['jdy_a147_current_'+p.runId];},p=>{p.admission.source='A151';},
  p=>{p.manualScope.tenantId=userId;p.manualScopeSha256=digest(p.manualScope);},
  p=>{p.manualScope.backupName='BK-A151-'+p.runId.toUpperCase();p.manualScopeSha256=digest(p.manualScope);},
  p=>{p.manualScope.requestAllowlist.push({method:'POST',path:'/api/system/account-sets/current/initialize'});p.manualScopeSha256=digest(p.manualScope);},
  p=>{p.authorization={ready:true,manualLogin:true};},p=>{p.operatorScope.operator='human';},
  p=>{p.operatorScope.userGrant='OTHER';},p=>{p.authorization.normalUiPassword=false;},p=>{p.budget.agentLogins=2;}
 ];
 for(const alterPlan of alterations)await assert.rejects(harness({alterPlan}));
});

test('only the restore-phase backend with exact native owned database may acquire',async()=>{
 const h=await harness({acquire:false});h.input.backend.phase='upgrade-current';
 assert.throws(()=>h.provider.acquire(h.input),/A147_RESTORE_BACKEND_REQUIRED/);assert.equal(h.state.frontendStarts,0);
 h.input.backend.phase='restore';await h.provider.acquire(h.input);
 assert.throws(()=>h.provider.acquire(h.input),/MIGRATION_ONE_MANUAL_ADMIN_LOGIN/);await h.provider.close();
 const wrong=await harness({acquire:false,backendDatabase:'jdy_foreign'});await assert.rejects(wrong.provider.acquire(wrong.input),/MIGRATION_BACKEND_CHANGED/);assert.equal(wrong.state.frontendStarts,0);await wrong.provider.close();
});

test('A147 rejects initialize foreign restore bodies headers and getters before sending',async()=>{
 const h=await harness();let reads=0;
 assert.throws(()=>h.provider.request(h.handle,'/api/system/account-sets/current/initialize',{method:'POST'}),/A147_REQUEST_NOT_ALLOWED/);
 assert.throws(h.restore,/A147_REQUEST_NOT_ALLOWED/);
 const options=[{method:'POST',body:{}},{method:'POST',body:{clearBusinessData:false}},{method:'POST',headers:{}},{method:'POST',get body(){reads++;return {};}},{get method(){reads++;return 'POST';}}];
 const symbols={method:'POST'};symbols[Symbol('body')]={};options.push(symbols);
 for(const value of options)assert.throws(()=>h.provider.request(h.handle,root,value),/MIGRATION_MANUAL_OPTIONS/);
 assert.equal(reads,0);assert.equal(h.state.writePaths.length,0);assert.equal(h.provider.httpOutcome().backupAttempts,0);await h.provider.close();
});

test('one owned create dynamically authorizes only its restore and normal A147 logout',async()=>{
 const h=await harness();await assert.rejects(h.allow(),/MIGRATION_COMPLETED_BACKUP_CREATE_REQUIRED/);
 await h.create();assert.throws(h.create,/A147_HTTP_WRITE_BUDGET/);
 await assert.rejects(h.provider.allowOwnedRestore({backupId,backupName:'BK-FOREIGN'}),/MIGRATION_COMPLETED_BACKUP_CREATE_REQUIRED/);
 await h.allow();await assert.rejects(h.allow(),/A147_RESTORE_ALLOWANCE_ONCE/);
 assert.throws(()=>h.provider.request(h.handle,root+'/BK-FOREIGN/restore',{method:'POST'}),/A147_REQUEST_NOT_ALLOWED/);
 await h.restore();assert.throws(h.restore,/A147_HTTP_WRITE_BUDGET/);
 const closed=await h.provider.close();
 assert.deepEqual(h.state.writePaths,[root,h.restorePath]);assert.equal(closed.normalLogoutVerified,true);assert.equal(closed.drained,true);assert.deepEqual(closed.errors,[]);
 assert.deepEqual(Object.keys(closed.httpOutcome).sort(),['unknown','pending','reserved','backupAttempts','restoreAttempts'].sort());
 assert.equal(closed.httpOutcome.backupAttempts,1);assert.equal(closed.httpOutcome.restoreAttempts,1);assert.equal(closed.httpOutcome.unknown,false);
 assert.equal(h.normal().length,1);assert.equal(h.normal()[0].task,'A147');assert.match(h.normal()[0].receiptId,/^a147-/);assert.equal(h.state.logoutPosts,1);assert.equal(h.state.frontendStarts,1);
});

test('write reservation excludes concurrent create and restore operations',async()=>{
 const h=await harness({holdBusinessRequest:true}),create=h.create();
 assert.throws(h.create,/A147_HTTP_WRITE_IN_PROGRESS/);await h.state.requestStarted.promise;await assert.rejects(h.allow(),/A147_HTTP_OUTCOME_UNKNOWN/);
 h.state.holdBusinessRequest=false;h.state.requestGate.resolve(h.response({ok:true,backup:h.backup}));await create;await h.allow();
 h.state.holdBusinessRequest=true;h.state.requestGate=deferred();h.state.requestStarted=deferred();const restore=h.restore();await h.state.requestStarted.promise;
 assert.throws(h.create,/A147_HTTP_WRITE_IN_PROGRESS/);assert.throws(h.restore,/A147_HTTP_WRITE_IN_PROGRESS/);
 h.state.holdBusinessRequest=false;h.state.requestGate.resolve(h.response({ok:true}));await restore;await h.provider.close();
});

test('failed create transport or incomplete body blocks all later writes and survives close',async()=>{
 for(const behavior of [{writeTransportFailure:true},{writeBodyFailure:true}]){
  const h=await harness(behavior);await checkUnknown(h,h.create(),{reason:'TRANSPORT_FAILED'});assert.equal(h.state.writePaths.length,1);assert.equal(h.provider.httpOutcome().backupAttempts,1);
 }
});

test('foreign backup response identity never creates restore authority',async()=>{
 const h=await harness();h.state.backupResponse={...h.backup,accountSetCode:'FOREIGN'};
 await checkUnknown(h,h.create(),{pending:false,reason:'BACKUP_IDENTITY_UNVERIFIED'});assert.equal(h.provider.httpOutcome().restoreAttempts,0);
});

test('failed restore remains unknown after successful owned create',async()=>{
 const h=await harness();await h.create();await h.allow();h.state.writeTransportFailure=true;
 await checkUnknown(h,h.restore(),{reason:'TRANSPORT_FAILED'});assert.equal(h.provider.httpOutcome().backupAttempts,1);assert.equal(h.provider.httpOutcome().restoreAttempts,1);assert.equal(h.state.writePaths.length,2);
});

test('native database ownership is checked before and after each write',async()=>{
 const before=await harness();before.state.backendDatabase='jdy_foreign';await assert.rejects(before.create(),/MIGRATION_BACKEND_CHANGED/);
 assert.equal(before.state.writePaths.length,0);assert.equal(before.provider.httpOutcome().backupAttempts,0);assert.equal(before.provider.httpOutcome().unknown,false);
 before.state.backendDatabase=before.identity.database;await before.create();await before.provider.close();
 const after=await harness({postWriteBackendChange:true});await checkUnknown(after,after.create(),{pending:false,reason:'BACKEND_IDENTITY_UNVERIFIED'});
});
