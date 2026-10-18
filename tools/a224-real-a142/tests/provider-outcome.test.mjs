// Offline contract: evaluate the real provider body in a VM. Browser, API session,
// seed-login helper and frontend are explicit synthetic boundaries; no sockets,
// credentials, SQL, Docker or browser processes are used by these tests.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as crypto from 'node:crypto';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {fileURLToPath} from 'node:url';
import {caseIdentity,manualScope} from '../scripts/case-common.mjs';

const providerURL=new URL('../scripts/agent-provider.mjs',import.meta.url);
const providerSource=await readFile(providerURL,'utf8');
const root='/api/system/account-sets/current/backups';
const userId='11111111-1111-4111-a111-111111111111';
const backupId='22222222-2222-4222-a222-222222222222';
const canonical=x=>JSON.stringify(x,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b))):v);
const digest=x=>crypto.createHash('sha256').update(canonical(x)).digest('hex');
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};

async function harness({alterPlan}={}){
 const runId='a14210181547',identity=caseIdentity('A142',runId),scope=manualScope('A142',runId);
 const plan={task:'A142',mode:'current_tenant_only',runId,runDir:`/private/tmp/a142-${runId}`,databases:[identity.database],manualScope:scope,manualScopeSha256:digest(scope),budget:{agentLogins:1},authorization:{ready:true,operator:'codex',normalUiPassword:true,userGrant:'user_authorized_20261018_codex_normal_ui_login'},admission:{source:'A142',approved:true,futureApprovalId:'OFFLINE_ONLY_NOT_AUTHORIZATION'}};
 alterPlan?.(plan);
 const backend={id:'synthetic-owned-backend',baseUrl:'http://127.0.0.1:18280'};
 const handle=Object.freeze({});
 const state={calls:[],identityCalls:0,identityFailure:false,closed:false,closeCalls:0,frontendClosed:false,runtimeCalls:0,allowances:[],beforeTransport:null,transport:null,onClose:null};
 const backup={id:backupId,backupName:`BK-${scope.tenantCode}-OFFLINE`,backupSchemaName:'bk_a142_offline',accountSetCode:scope.tenantCode};
 const response=(data,status=200,bodyFinished=true)=>({status,text:JSON.stringify(data),bodyFinished});
 const transport=async(_handle,pathname,options)=>{
  assert.equal(_handle,handle);state.calls.push({path:pathname,method:options.method});
  await state.beforeTransport?.();
  if(state.transport)return state.transport(pathname,options);
  if(pathname===root)return response({ok:true,backup});
  if(pathname.endsWith('/restore'))return response({ok:true});
  if(pathname==='/api/system/logout')return response({ok:true});
  return response({authenticated:true,user:{username:'admin',roleCode:'ADMIN'},tenant:{id:scope.tenantId,code:scope.tenantCode}});
 };
 const binding={async startFrontend(){return {origin:'http://127.0.0.1:15280'};},async close(){state.frontendClosed=true;},drained:()=>state.frontendClosed};
 let runtimeOptions;
 const dependencies={
  'node:assert/strict':{default:assert},
  'node:crypto':{createHash:crypto.createHash},
  './case-common.mjs':{caseIdentity,manualScope},
  '../../a224-real-a141/stage/scripts/helpers/manual-browser-runtime.mjs':{createManualBrowserRuntime(options){
   state.runtimeCalls++;runtimeOptions=options;assert.equal(options.operator,'codex');assert.equal(typeof options.onLoginWaitReady,'function');
   return {opaqueOwnership(){throw Error('UNEXPECTED_OPAQUE_CALL_IN_PROVIDER_UNIT');},async appendOwnedRequestAllowance(value){assert.equal(await options.verifyOwnedRequestAllowance(value),true);state.allowances.push(value);return value;},async closeContexts(){state.onClose?.();return {resourcesRemaining:0,errors:[]};}};
  }},
  '../../a224-real-a141/stage/scripts/helpers/manual-api-sessions.mjs':{createManualApiSessions(){
   return {async open(key,actor,code){assert.equal(key,'a142-admin');assert.equal(actor.roleCode,'ADMIN');assert.equal(code,scope.tenantCode);return handle;},request:transport,forget(value){assert.equal(value,handle);},async closeAll(){state.closeCalls++;state.closed=true;return {clientsClosed:true,errors:[]};}};
  }},
  './helpers/agent-ui-login.mjs':{createOwnedAgentLogin(){return async()=>({operator:'codex',method:'normal-ui-password',submitted:true});}},
  '../../a224-real-a141/stage/scripts/a141-frontend.mjs':{createA141FrontendBinding(){throw Error('SYNTHETIC_FRONTEND_MUST_BE_EXPLICIT');}}
 };
 const context=vm.createContext({JSON,structuredClone,AbortController,URL});
 const module=new vm.SourceTextModule(providerSource,{context,identifier:fileURLToPath(providerURL)});
 const loaded=new Map();
 await module.link(async specifier=>{
  assert.ok(Object.hasOwn(dependencies,specifier),`Unmocked provider import: ${specifier}`);
  if(!loaded.has(specifier)){const values=dependencies[specifier];loaded.set(specifier,new vm.SyntheticModule(Object.keys(values),function(){for(const [key,value] of Object.entries(values))this.setExport(key,value);},{context,identifier:specifier}));}
  return loaded.get(specifier);
 });
 await module.evaluate();
 const nativeOwner={async assertBackendBound(value){assert.equal(value,backend);state.identityCalls++;if(state.identityFailure)throw Error('SYNTHETIC_BACKEND_IDENTITY_FAILURE');return {id:backend.id};},async assertManualAdminReady(){return {userId,username:'admin',initializations:1};}};
 const provider=module.namespace.createA141ManualProvider({plan,chromium:{},nativeOwner,frontendBinding:binding});
 await provider.acquire({backend,tenantCode:scope.tenantCode,tenantId:scope.tenantId,backupName:null});
 return {provider,plan,state,handle,backup,response,runtimeOptions,async create(){return provider.request(handle,root,{method:'POST'});},async allow(){return provider.allowOwnedRestore({backupName:backup.backupName,backupId});},restorePath:`${root}/${backup.backupName}/restore`};
}

async function expectUnknown(h,work,{pending=true,reason}={}){
 await assert.rejects(work,error=>error.code==='A142_HTTP_WRITE_OUTCOME_UNKNOWN'&&!error.message.includes('SYNTHETIC_TRANSPORT_SECRET'));
 assert.equal(h.plan.httpOutcomeUnknown,true);
 assert.equal(h.provider.httpOutcome().unknown,true);
 assert.equal(h.provider.httpOutcome().pending,pending);
 const receipt=h.provider.receipts().at(-1);
 assert.equal(receipt.httpOutcomeUnknown,true);if(reason)assert.equal(receipt.reason,reason);
 assert.equal(JSON.stringify(h.provider.receipts()).includes('SYNTHETIC_TRANSPORT_SECRET'),false);
}

test('real provider normal backup and receipt-bound restore complete once',async()=>{
 const h=await harness();
 h.state.beforeTransport=async()=>{assert.equal(h.provider.httpOutcome().pending,true);};
 await h.create();assert.equal(h.provider.httpOutcome().unknown,false);assert.equal(h.provider.httpOutcome().pending,false);
 await h.allow();await h.provider.request(h.handle,h.restorePath,{method:'POST'});
 assert.equal(h.state.calls.length,2);
 assert.deepEqual(h.provider.receipts().map(x=>x.state),['PENDING','COMPLETED','PENDING','COMPLETED']);
 assert.equal(h.provider.httpOutcome().backupAttempts,1);assert.equal(h.provider.httpOutcome().restoreAttempts,1);
 const closed=await h.provider.close();assert.equal(closed.clientsClosed,true);assert.equal(closed.httpOutcome.unknown,false);assert.equal(h.provider.drained(),true);
});

test('mutating transport failure retains sticky unknown through normal close',async()=>{
 const h=await harness();h.state.transport=async()=>{throw Error('SYNTHETIC_TRANSPORT_SECRET');};
 await expectUnknown(h,h.create(),{reason:'TRANSPORT_FAILED'});
 const calls=h.state.calls.length;
 assert.throws(()=>h.provider.request(h.handle,root,{method:'POST'}),/A142_HTTP_OUTCOME_UNKNOWN/);
 await assert.rejects(h.allow(),/A142_HTTP_OUTCOME_UNKNOWN/);assert.equal(h.state.calls.length,calls);
 const closed=await h.provider.close();assert.equal(closed.clientsClosed,true);assert.equal(closed.httpOutcome.unknown,true);assert.equal(h.plan.httpOutcomeUnknown,true);
});

test('incomplete mutating response body is unknown despite status 200',async()=>{
 const h=await harness();h.state.transport=async()=>h.response({ok:true,backup:h.backup},200,false);
 await expectUnknown(h,h.create(),{reason:'RESPONSE_BODY_INCOMPLETE'});await h.provider.close();
});

test('backup identity mismatch after complete response remains unknown',async()=>{
 const h=await harness();h.state.transport=async()=>h.response({ok:true,backup:{...h.backup,accountSetCode:'FOREIGN'}});
 await expectUnknown(h,h.create(),{pending:false,reason:'BACKUP_IDENTITY_UNVERIFIED'});
 assert.equal(h.provider.receipts().some(x=>x.state==='COMPLETED'),false);await h.provider.close();
});

test('backend identity loss after response is unknown',async()=>{
 const h=await harness();h.state.transport=async()=>{h.state.identityFailure=true;return h.response({ok:true,backup:h.backup});};
 await expectUnknown(h,h.create(),{pending:false,reason:'BACKEND_IDENTITY_UNVERIFIED'});await h.provider.close();
});

test('before-send backend guard failure neither sends nor consumes write attempt',async()=>{
 const h=await harness();h.state.identityFailure=true;
 await assert.rejects(h.create(),/SYNTHETIC_BACKEND_IDENTITY_FAILURE/);
 assert.equal(h.state.calls.length,0);assert.equal(h.provider.httpOutcome().unknown,false);assert.equal(h.provider.httpOutcome().pending,false);assert.equal(h.provider.httpOutcome().backupAttempts,0);
 h.state.identityFailure=false;await h.create();assert.equal(h.state.calls.length,1);await h.provider.close();
});

test('foreign write path and accessor options reject before send without unknown',async()=>{
 const h=await harness();let getterReads=0;
 assert.throws(()=>h.provider.request(h.handle,`${root}/FOREIGN/restore`,{method:'POST'}),/A142_REQUEST_NOT_ALLOWED/);
 assert.throws(()=>h.provider.request(h.handle,root,{get method(){getterReads++;return 'POST';}}),/MIGRATION_MANUAL_OPTIONS/);
 assert.throws(()=>h.provider.request(h.handle,root,{method:'POST',body:{}}),/MIGRATION_MANUAL_OPTIONS/);
 assert.equal(getterReads,0);assert.equal(h.state.calls.length,0);assert.equal(h.provider.httpOutcome().unknown,false);await h.provider.close();
});

test('GET failure does not mark a business mutation unknown',async()=>{
 const h=await harness();h.state.transport=async()=>{throw Error('SYNTHETIC_READ_FAILURE');};
 await assert.rejects(h.provider.request(h.handle,'/api/system/session'),/SYNTHETIC_READ_FAILURE/);
 assert.equal(h.provider.httpOutcome().unknown,false);assert.equal(h.provider.httpOutcome().backupAttempts,0);assert.equal(h.provider.receipts().length,0);await h.provider.close();
});

test('complete HTTP rejection is distinguished and conservatively retained',async()=>{
 const h=await harness();h.state.transport=async()=>h.response({ok:false},409);
 await expectUnknown(h,h.create(),{pending:false,reason:'COMPLETE_HTTP_REJECTION_RETAINED'});
 const receipt=h.provider.receipts().at(-1);assert.equal(receipt.state,'REJECTED_RETAINED');assert.equal(receipt.status,409);assert.equal(receipt.bodyFinished,true);await h.provider.close();
});

test('malformed success body cannot establish a successful write',async()=>{
 const h=await harness();h.state.transport=async()=>({status:200,text:'not-json',bodyFinished:true});
 await expectUnknown(h,h.create(),{pending:false,reason:'SUCCESS_RESPONSE_UNVERIFIED'});await h.provider.close();
});

test('single-write reservation blocks concurrency before transport begins',async()=>{
 const h=await harness(),gate=deferred();h.state.transport=async()=>gate.promise;
 const first=h.create();assert.throws(()=>h.provider.request(h.handle,root,{method:'POST'}),/A142_HTTP_WRITE_IN_PROGRESS/);
 await new Promise(resolve=>setImmediate(resolve));assert.equal(h.state.calls.length,1);assert.equal(h.provider.httpOutcome().pending,true);
 gate.resolve(h.response({ok:true,backup:h.backup}));await first;assert.equal(h.provider.httpOutcome().unknown,false);await h.provider.close();
});

test('close during in-flight mutation drains clients but keeps unknown pending',async()=>{
 const h=await harness(),gate=deferred();h.state.transport=async()=>gate.promise;h.state.onClose=()=>gate.reject(Error('SYNTHETIC_TRANSPORT_SECRET'));
 const request=h.create();const checked=expectUnknown(h,request);
 await new Promise(resolve=>setImmediate(resolve));const closed=await h.provider.close();await checked;
 assert.equal(closed.clientsClosed,true);assert.equal(closed.httpOutcome.unknown,true);assert.equal(closed.httpOutcome.pending,true);assert.equal(h.plan.httpOutcomeUnknown,true);
});

test('restore transport failure retains earlier backup and refuses further writes',async()=>{
 const h=await harness();await h.create();await h.allow();h.state.transport=async()=>{throw Error('SYNTHETIC_TRANSPORT_SECRET');};
 await expectUnknown(h,h.provider.request(h.handle,h.restorePath,{method:'POST'}));
 assert.equal(h.provider.httpOutcome().backupAttempts,1);assert.equal(h.provider.httpOutcome().restoreAttempts,1);
 assert.throws(()=>h.provider.request(h.handle,h.restorePath,{method:'POST'}),/A142_HTTP_OUTCOME_UNKNOWN/);await h.provider.close();
});

test('successful backup cannot be replayed or authorize another backup identity',async()=>{
 const h=await harness();await h.create();
 assert.throws(()=>h.provider.request(h.handle,root,{method:'POST'}),/A142_HTTP_WRITE_BUDGET/);
 await assert.rejects(h.provider.allowOwnedRestore({backupName:'BK-FOREIGN',backupId}),/MIGRATION_COMPLETED_BACKUP_CREATE_REQUIRED/);
 assert.equal(h.provider.httpOutcome().unknown,false);assert.equal(h.state.calls.length,1);await h.provider.close();
});

test('provider is limited to exact A142 task mode and deterministic tenant',async()=>{
 for(const alterPlan of [p=>{p.task='A143';},p=>{p.mode='restore_only';},p=>{p.manualScope.tenantId=userId;p.manualScopeSha256=digest(p.manualScope);},p=>{p.databases=['jdy_a142_foreign'];},p=>{p.budget.agentLogins=2;}]){
  await assert.rejects(harness({alterPlan}));
 }
});

test('public outcome snapshots cannot clear internal sticky state',async()=>{
 const h=await harness();h.state.transport=async()=>{throw Error('SYNTHETIC_TRANSPORT_SECRET');};await expectUnknown(h,h.create());
 const publicCopy=h.provider.httpOutcome();publicCopy.unknown=false;publicCopy.pending=false;
 const receipts=h.provider.receipts();receipts.length=0;
 assert.equal(h.provider.httpOutcome().unknown,true);assert.equal(h.provider.httpOutcome().pending,true);assert.equal(h.provider.receipts().length,2);await h.provider.close();
});
