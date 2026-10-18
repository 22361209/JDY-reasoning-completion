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
import {createOwnedAgentLogin} from '../stage/scripts/helpers/agent-ui-login.mjs';

const providerURL=new URL('../stage/scripts/a141-manual-provider.mjs',import.meta.url);
const providerSource=await readFile(providerURL,'utf8');
const canonical=x=>JSON.stringify(x,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b))):v);
const digest=x=>createHash('sha256').update(canonical(x)).digest('hex');
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});promise.catch(()=>{});return {promise,resolve,reject};};
const secretMarker='OFFLINE_PRIVATE_ERROR_MUST_NOT_BE_PUBLISHED';
const root='/api/system/account-sets/current/backups';
const userId='11111111-1111-4111-a111-111111111111';

async function harness({acquire=true,signal,alterPlan,...behavior}={}){
 const runId='a15110190133',identity=caseScope('A151',runId);
 const scope={task:'A151',tenantCode:identity.tenantCode,tenantId:identity.tenantId,backupName:identity.backupName,requestAllowlist:[{method:'GET',path:'/api/system/session'},{method:'POST',path:root+'/'+identity.backupName+'/restore'}]};
 const operatorScope={operator:'codex',normalUiPassword:true,userGrant:'user_authorized_20261018_codex_normal_ui_login'};
 let plan={task:'A151',mode:'restore_only',runId,runDir:`/private/tmp/a151-${runId}`,databases:[identity.database],manualScope:scope,manualScopeSha256:digest(scope),operatorScope,budget:{agentLogins:1},authorization:{ready:true,...operatorScope},admission:{source:'A151',approved:true,futureApprovalId:'OFFLINE_FIXTURE_NOT_AUTHORIZATION'}};
 alterPlan?.(plan);
 const backend={id:'synthetic-owned-backend',baseUrl:'http://127.0.0.1:18280',phase:'restore'};
 const state={...behavior,authenticated:false,connected:false,contextClosed:false,logoutPosts:0,anonymousGets:0,contextCloseCalls:0,browserCloseCalls:0,frontendCloseCalls:0,logoutDisposals:0,events:[],publicReceipts:[],loginStarted:deferred(),requestStarted:deferred(),logoutStarted:deferred(),loginGate:deferred(),requestGate:deferred(),logoutGate:deferred()};
 Object.assign(state,{writePaths:[],ownerCalls:0,frontendStarts:0});
 const restorePath=`${root}/${identity.backupName}/restore`;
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
    assert.equal(pathname,restorePath);assert.equal(options.method,'POST');assert.equal(Object.hasOwn(options,'data'),false);state.writePaths.push(pathname);state.requestStarted.resolve();
    if(state.writeTransportFailure)throw Error(secretMarker);
    if(state.holdBusinessRequest)return state.requestGate.promise;
    if(state.postWriteBackendChange)state.backendDatabase='jdy_foreign';
    return response(state.restoreData??{ok:true},{status:state.writeStatus??200,textFailure:state.writeBodyFailure,disposeFailure:state.writeDisposeFailure});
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
 const input={backend,tenantCode:scope.tenantCode,tenantId:scope.tenantId,backupName:identity.backupName};
 const handle=acquire?await provider.acquire(input):null;
 return {provider,plan,state,handle,input,identity,restorePath,response,
  restore:()=>provider.request(handle,restorePath,{method:'POST'}),
  normal:()=>provider.receipts().filter(row=>row.kind==='NORMAL_LOGOUT')};
}


// All imported production files are local source only. The real login helper is
// exercised through admission and a fake private-file refusal; no password file exists.
const runId='a15110190133';
const grant={operator:'codex',normalUiPassword:true,userGrant:'user_authorized_20261018_codex_normal_ui_login'};
function loginPlan(){
 const scope=caseScope('A151',runId),runDir=`/private/tmp/a151-${runId}`;
 return {task:'A151',runId,mode:'restore_only',runDir,databases:[scope.database],authorization:{ready:true,...grant},operatorScope:{...grant},budget:{agentLogins:1},ports:{frontend:15280},frontend:{origin:'http://127.0.0.1:15280'},
  manualScope:{task:'A151',tenantCode:scope.tenantCode,tenantId:scope.tenantId,backupName:scope.backupName},
  manualAdminBootstrap:{kind:'initialize-existing-seed-admin-once',username:'admin',database:scope.database,algorithm:'pbkdf2-sha256-v1',credentialPath:runDir+'/manual-admin.txt'}};
}
const forbidden=()=>{throw Error('OFFLINE_RESOURCE_ACCESS_REFUSED');};
const admitLogin=plan=>createOwnedAgentLogin({plan,nativeOwner:{assertManualAdminReady:forbidden},beforeLogin:forbidden,fsIO:new Proxy({},{get:forbidden})});
const normalizeA151=value=>value.replaceAll('A147','A151').replaceAll('a147','a151');
const sha=value=>createHash('sha256').update(value).digest('hex');

test('A151 rebind leaves r2 login safety body, DOM, logout and strict close byte-identical; leaf frozen',async()=>{
 const old=await readFile(new URL('../../a224-real-a147-r2/stage/scripts/helpers/agent-ui-login.mjs',import.meta.url),'utf8');
 const current=await readFile(new URL('../stage/scripts/helpers/agent-ui-login.mjs',import.meta.url),'utf8');
 assert.equal(sha(old),'f8a2cf825f1a6040569e96f74a5fcecbafd16f7f9532f0db46cbe221eff436bc');
 assert.equal(current,normalizeA151(old));
 assert.equal(sha(await readFile(new URL('../stage/scripts/helpers/login-dom-contract.mjs',import.meta.url))),'992943453229fa1fba397045960b4d25bd55570db51566579c53c9ffcf6d18cc');
 const oldProvider=normalizeA151(await readFile(new URL('../../a224-real-a147-r2/stage/scripts/a141-manual-provider.mjs',import.meta.url),'utf8'));
 const section=(text,from,to)=>text.slice(text.indexOf(from),to?text.indexOf(to):undefined);
 assert.equal(section(providerSource,' const logoutOnce=',' return Object.freeze({'),section(oldProvider,' const logoutOnce=',' return Object.freeze({'));
 assert.equal(section(providerSource,'  close(){'),section(oldProvider,'  close(){'));
 assert.equal(sha(await readFile(new URL('../stage/scripts/a151-native-case.mjs',import.meta.url))),'3008f910a4fd20125e6cf2421887ad758cd602ff8e5d1cd9418f312d966dbd9d');
});

test('real A151 login helper admits exact new identity and refuses old scope or credential/authority drift before IO',()=>{
 assert.equal(admitLogin(loginPlan()).constructor.name,'AsyncFunction');
 const changes=[
  ['AGENT_LOGIN_SCOPE',p=>{p.task='A147';}],['AGENT_LOGIN_SCOPE',p=>{p.mode='current_tenant_only';}],
  ['AGENT_LOGIN_RUN_BINDING',p=>{p.runDir='/private/tmp/a147-'+runId;}],['AGENT_LOGIN_RUN_BINDING',p=>{p.databases=['jdy_a147_mig_'+runId];}],
  ['AGENT_LOGIN_TENANT',p=>{p.manualScope.tenantCode='A147-MIG-'+runId.toUpperCase();}],
  ['AGENT_LOGIN_CREDENTIAL_BINDING',p=>{p.manualAdminBootstrap.credentialPath='/private/tmp/a147-'+runId+'/manual-admin.txt';}],
  ['AGENT_LOGIN_AUTHORIZATION',p=>{p.authorization.userGrant='OTHER';}],['AGENT_LOGIN_OPERATOR_SCOPE',p=>{p.operatorScope.operator='human';}],
  ['AGENT_LOGIN_BUDGET_OR_ORIGIN',p=>{p.budget.agentLogins=2;}]
 ];
 for(const [code,change] of changes){const p=loginPlan();change(p);assert.throws(()=>admitLogin(p),error=>error.code===code&&error.message===code);}
});

test('A151 login reaches exact inherited private-file guard and refuses before secret read or submit',async()=>{
 const plan=loginPlan(),events=[],rows=[];
 const dir={dev:1,ino:2,uid:process.getuid(),gid:20,mode:0o40700,isDirectory:()=>true,isSymbolicLink:()=>false};
 const badFile={uid:process.getuid(),mode:0o100644,nlink:1,size:48,isFile:()=>true,isSymbolicLink:()=>false};
 const fsIO={async lstat(p){events.push(['lstat',p]);assert.ok([plan.runDir,plan.manualAdminBootstrap.credentialPath].includes(p));return p===plan.runDir?dir:badFile;},async realpath(p){assert.equal(p,plan.runDir);return p;},async open(p){assert.equal(p,plan.runDir);return {async stat(){return dir;},async close(){events.push(['close-directory',p]);},read:forbidden};}};
 const page={url:()=>plan.frontend.origin+'/',async evaluate(_fn,args){assert.equal(args.username,'admin');assert.equal(args.accountSetCode,plan.manualScope.tenantCode);return {reason:'READY',detail:'none',unique:true,oneForm:true,ownedVisibleEnabled:true,types:true,exactOption:true,bound:true};},
  getByTestId(id){return {async uncheck(){assert.equal(id,'login-remember');},async fill(value){assert.equal(id,'login-username');assert.equal(value,'admin');},async selectOption(value){assert.equal(value,plan.manualScope.tenantCode);},click:forbidden};}};
 const nativeOwner={async assertManualAdminReady(){return {userId,username:'admin',initializations:1,database:plan.databases[0],credentialFile:plan.manualAdminBootstrap.credentialPath,algorithm:'pbkdf2-sha256-v1',mode:0o600};}};
 const login=createOwnedAgentLogin({plan,nativeOwner,beforeLogin:async()=>{},onPublicReceipt:async row=>rows.push(row),fsIO}),now=Date.now();
 await assert.rejects(login({page,username:'admin',expectedRole:'ADMIN',accountSetCode:plan.manualScope.tenantCode,waitMs:10000,waitStartedAt:now,waitDeadlineAt:now+10000}),e=>e.code==='AGENT_LOGIN_PRIVATE_FILE');
 assert.deepEqual(events,[['lstat',plan.runDir],['lstat',plan.manualAdminBootstrap.credentialPath],['close-directory',plan.runDir]]);
 assert.equal(rows.at(-1).status,'refused');assert.equal(rows.at(-1).code,'AGENT_LOGIN_PRIVATE_FILE');
});

test('A151 fixed historical restore needs no create/allowance and yields exactly one normal logout',async()=>{
 const h=await harness();assert.equal(h.restorePath,root+'/BK-A151-A15110190133/restore');
 assert.equal(Object.hasOwn(h.provider,'allowOwnedRestore'),false);
 const session=await h.provider.request(h.handle,'/api/system/session',{method:'GET'});assert.equal(session.bodyFinished,true);assert.equal(session.data.tenant.id,h.identity.tenantId);
 const restored=await h.restore();assert.equal(restored.status,200);assert.equal(restored.bodyFinished,true);assert.equal(restored.data.ok,true);
 assert.throws(h.restore,/A151_HTTP_WRITE_BUDGET/);
 const closing=h.provider.close();assert.equal(h.provider.close(),closing);const closed=await closing;
 assert.deepEqual(h.state.writePaths,[h.restorePath]);assert.equal(closed.httpOutcome.backupAttempts,0);assert.equal(closed.httpOutcome.restoreAttempts,1);assert.equal(closed.httpOutcome.unknown,false);
 assert.equal(closed.normalLogoutVerified,true);assert.equal(closed.drained,true);assert.equal(closed.errors.length,0);assert.equal(h.state.logoutPosts,1);assert.equal(h.state.anonymousGets,1);
 assert.equal(h.normal().length,1);assert.equal(h.normal()[0].task,'A151');assert.equal(h.normal()[0].receiptId,'a151-normal-logout-'+runId);
 assert.equal(h.provider.receipts().filter(x=>x.kind==='AGENT_UI_LOGIN').length,1);
});

test('A151 rejects old A147, foreign tenant/backup and broader scope before any client',async()=>{
 for(const alterPlan of [p=>{p.task='A147';},p=>{p.mode='current_tenant_only';},p=>{p.runDir='/private/tmp/a147-'+p.runId;},p=>{p.databases=['jdy_a151_current_'+p.runId];},p=>{p.admission.source='A147';},p=>{p.manualScope.tenantId=userId;},p=>{p.manualScope.backupName=null;},p=>{p.manualScope.backupName='BK-A151-OTHER';},p=>{p.manualScope.requestAllowlist[1].path=root;},p=>{p.manualScope.requestAllowlist.push({method:'POST',path:'/api/system/account-sets/current/initialize'});},p=>{p.authorization.userGrant='OTHER';},p=>{p.budget.agentLogins=2;}]){
  await assert.rejects(harness({acquire:false,alterPlan:p=>{alterPlan(p);p.manualScopeSha256=digest(p.manualScope);}}));
 }
});

test('fixed restore rejects backup-create initialize foreign paths and body/header/getters without sending',async()=>{
 const h=await harness();let reads=0;
 for(const pathname of [root,root+'/BK-A151-OTHER/restore','/api/system/account-sets/current/initialize'])assert.throws(()=>h.provider.request(h.handle,pathname,{method:'POST'}),/A151_REQUEST_NOT_ALLOWED/);
 for(const options of [{method:'POST',body:{}},{method:'POST',headers:{}},{method:'POST',get body(){reads++;return {};}},{get method(){reads++;return 'POST';}},{method:'POST',[Symbol('body')]:{}}])assert.throws(()=>h.provider.request(h.handle,h.restorePath,options),/MIGRATION_MANUAL_OPTIONS/);
 assert.equal(reads,0);assert.equal(h.state.writePaths.length,0);assert.equal(h.provider.httpOutcome().backupAttempts,0);assert.equal(h.provider.httpOutcome().restoreAttempts,0);await h.provider.close();
});

test('A151 acquisition checks fixed backup and original native restore backend before login',async()=>{
 const h=await harness({acquire:false});
 assert.throws(()=>h.provider.acquire({...h.input,backupName:null}),/MIGRATION_FROZEN_MANUAL_IDENTITY/);assert.equal(h.state.frontendStarts,0);
 h.input.backend.phase='current';assert.throws(()=>h.provider.acquire(h.input),/A151_RESTORE_BACKEND_REQUIRED/);assert.equal(h.state.frontendStarts,0);
 h.input.backend.phase='restore';await h.provider.acquire(h.input);assert.throws(()=>h.provider.acquire(h.input),/MIGRATION_ONE_MANUAL_ADMIN_LOGIN/);await h.provider.close();
 const wrong=await harness({acquire:false,backendDatabase:'jdy_foreign'});await assert.rejects(wrong.provider.acquire(wrong.input),/MIGRATION_BACKEND_CHANGED/);assert.equal(wrong.state.frontendStarts,0);await wrong.provider.close();
});

test('fixed restore reserves its one attempt before async native validation and waits complete response',async()=>{
 const h=await harness({holdBusinessRequest:true}),pending=h.restore();
 assert.equal(h.provider.httpOutcome().reserved,true);assert.throws(h.restore,/A151_HTTP_WRITE_IN_PROGRESS/);
 await h.state.requestStarted.promise;assert.equal(h.provider.httpOutcome().pending,true);assert.equal(h.provider.httpOutcome().restoreAttempts,1);
 h.state.requestGate.resolve(h.response({ok:true}));await pending;
 assert.equal(h.provider.httpOutcome().reserved,false);assert.equal(h.provider.httpOutcome().pending,false);assert.throws(h.restore,/A151_HTTP_WRITE_BUDGET/);await h.provider.close();
});

test('restore transport/body/complete rejection uncertainty is sticky through normal logout with no second write',async()=>{
 for(const [behavior,pending,reason] of [[{writeTransportFailure:true},true,'TRANSPORT_FAILED'],[{writeBodyFailure:true},true,'TRANSPORT_FAILED'],[{writeStatus:409},false,'COMPLETE_HTTP_REJECTION_RETAINED'],[{restoreData:{ok:false}},false,'SUCCESS_RESPONSE_UNVERIFIED']]){
  const h=await harness(behavior);await assert.rejects(h.restore(),e=>e.code==='A151_HTTP_WRITE_OUTCOME_UNKNOWN'&&!e.message.includes(secretMarker));
  assert.equal(h.plan.httpOutcomeUnknown,true);assert.equal(h.provider.httpOutcome().unknown,true);assert.equal(h.provider.httpOutcome().pending,pending);assert.equal(h.provider.httpOutcome().reserved,false);
  assert.equal(h.provider.receipts().at(-1).reason,reason);assert.throws(h.restore,/A151_HTTP_OUTCOME_UNKNOWN/);assert.equal(h.state.writePaths.length,1);
  const closed=await h.provider.close();assert.equal(closed.normalLogoutVerified,true);assert.equal(closed.httpOutcome.unknown,true);assert.equal(closed.httpOutcome.backupAttempts,0);assert.equal(closed.httpOutcome.restoreAttempts,1);
  assert.equal(JSON.stringify(h.provider.receipts()).includes(secretMarker),false);
 }
});

test('A151 checks native database before and after restore; post-response drift retains unknown',async()=>{
 const before=await harness();before.state.backendDatabase='jdy_foreign';await assert.rejects(before.restore(),/MIGRATION_BACKEND_CHANGED/);assert.equal(before.state.writePaths.length,0);assert.equal(before.provider.httpOutcome().unknown,false);assert.equal(before.provider.httpOutcome().restoreAttempts,0);before.state.backendDatabase=before.identity.database;await before.provider.close();
 const after=await harness({postWriteBackendChange:true});await assert.rejects(after.restore(),e=>e.code==='A151_HTTP_WRITE_OUTCOME_UNKNOWN');assert.equal(after.provider.receipts().at(-1).reason,'BACKEND_IDENTITY_UNVERIFIED');assert.equal(after.provider.httpOutcome().pending,false);assert.equal(after.provider.httpOutcome().unknown,true);after.state.backendDatabase=after.identity.database;await after.provider.close();
});

test('closing an in-flight A151 restore refuses clean close and preserves pending/unknown evidence',async()=>{
 const h=await harness({holdBusinessRequest:true}),work=h.restore();work.catch(()=>{});await h.state.requestStarted.promise;
 await assert.rejects(h.provider.close(),e=>e.code==='A151_MANUAL_CLOSE_FAILED');await assert.rejects(work,e=>e.code==='A151_HTTP_WRITE_OUTCOME_UNKNOWN');
 const closed=h.provider.closeOutcome();assert.equal(closed.cancelled,true);assert.equal(closed.drained,false);assert.equal(closed.httpOutcome.unknown,true);assert.equal(closed.httpOutcome.pending,true);assert.equal(h.state.writePaths.length,1);assert.equal(h.state.frontendCloseCalls,1);
});

test('after fixed restore, logout receipt failure cannot be replayed or converted to clean closure',async()=>{
 const h=await harness({failReceiptKind:'NORMAL_LOGOUT'});await h.restore();
 await assert.rejects(h.provider.request(h.handle,'/api/system/logout',{method:'POST'}),e=>e.code==='A151_LOGOUT_RECEIPT_FAILED');
 await assert.rejects(h.provider.close(),e=>e.code==='A151_MANUAL_CLOSE_FAILED');
 assert.equal(h.state.logoutPosts,1);assert.equal(h.state.anonymousGets,1);assert.equal(h.provider.closeOutcome().normalLogoutVerified,false);assert.equal(h.provider.closeOutcome().drained,false);assert.equal(JSON.stringify(h.provider.receipts()).includes(secretMarker),false);
});

test('successful A151 restore and logout do not hide runtime browser-close errors',async()=>{
 const h=await harness({failRuntimeBrowserClose:true});await h.restore();
 await assert.rejects(h.provider.close(),e=>e.code==='A151_MANUAL_CLOSE_FAILED');
 const closed=h.provider.closeOutcome();assert.equal(closed.normalLogoutVerified,true);assert.equal(closed.clientsClosed,true);assert.equal(closed.frontendClosed,true);assert.equal(closed.drained,false);assert.ok(closed.errors.some(x=>x.phase==='runtime browser'));assert.equal(h.provider.drained(),false);
});
