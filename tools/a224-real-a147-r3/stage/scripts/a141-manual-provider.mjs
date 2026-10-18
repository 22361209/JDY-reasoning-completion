import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {caseScope} from './migration-case-support.mjs';
import {createManualBrowserRuntime} from './helpers/manual-browser-runtime.mjs';
import {createManualApiSessions} from './helpers/manual-api-sessions.mjs';
import {createOwnedAgentLogin} from './helpers/agent-ui-login.mjs';
import {createA141FrontendBinding} from './a141-frontend.mjs';
const canonical=x=>JSON.stringify(x,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b))):v);
const digest=x=>createHash('sha256').update(canonical(x)).digest('hex');
const root='/api/system/account-sets/current/backups';
const publicCloseCodes=new Set([
 'MANUAL_ENDPOINT_REFUSED','MANUAL_OPTIONS_GETTER_REFUSED','MANUAL_HANDLE_FOREIGN','MANUAL_CANCELLED',
 'MANUAL_SENSITIVE_BODY_REFUSED','MANUAL_CONTEXT_FOREIGN','MANUAL_LOGOUT_SESSION_ALIVE','MANUAL_SESSION_STATUS',
 'MANUAL_RESPONSE_DISPOSE_REQUIRED','MANUAL_PUBLIC_SESSION_REQUIRED','MANUAL_LOGOUT_STATUS_REFUSED',
 'MANUAL_CLIENT_OPERATION_FAILED','MANUAL_CLOSE_FAILED','MANUAL_BROWSER_CLOSURE_UNPROVEN','MANUAL_CLIENT_CLOSURE_UNPROVEN',
 'A147_LOGOUT_HANDLE_REFUSED','A147_LOGOUT_RESPONSE_INCOMPLETE','A147_NORMAL_LOGOUT_FAILED','A147_LOGOUT_RECEIPT_FAILED',
 'A147_NORMAL_LOGOUT_REQUIRED','A147_MANUAL_CLOSE_CANCELLED','A147_MANUAL_CLOSE_FAILED','A147_FRONTEND_CLOSE_FAILED',
 'MIGRATION_BACKEND_CHANGED','MIGRATION_MANUAL_DRAIN_REQUIRED'
]);
const safeCloseCode=(error,fallback='A147_MANUAL_CLOSE_FAILED')=>publicCloseCodes.has(error?.code)?error.code:
 error?.code==='ERR_ASSERTION'&&publicCloseCodes.has(error.message)?error.message:fallback;
const closeError=code=>Object.assign(new Error(code),{code});
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
export function validateMigrationManualScope(plan) {
 const s=plan.manualScope;
 assert(plan.task==='A147'&&plan.mode==='restore_only','A147_PROVIDER_SCOPE');
 const identity=caseScope('A147',plan.runId);
 assert.deepEqual(s,{task:'A147',tenantCode:identity.tenantCode,tenantId:identity.tenantId,backupName:null,requestAllowlist:[{method:'GET',path:'/api/system/session'},{method:'POST',path:root}]},'A147_EXACT_MANUAL_SCOPE');
 assert(plan.runDir===`/private/tmp/a147-${plan.runId}`&&JSON.stringify(plan.databases)===JSON.stringify([identity.database]),'A147_OWNED_DATABASE_SCOPE');
 assert(plan.admission?.source==='A147'&&plan.admission.approved===true&&plan.admission.futureApprovalId&&plan.authorization?.ready===true&&plan.authorization.operator==='codex'&&plan.authorization.normalUiPassword===true&&plan.authorization.userGrant==='user_authorized_20261018_codex_normal_ui_login','MIGRATION_MANUAL_APPROVAL');
 assert(plan.operatorScope?.operator==='codex'&&plan.operatorScope.normalUiPassword===true&&plan.operatorScope.userGrant==='user_authorized_20261018_codex_normal_ui_login','A147_CODEX_OPERATOR_SCOPE');
 assert(plan.budget?.agentLogins===1,'A147_ONE_AGENT_LOGIN');
 assert(plan.manualScopeSha256===digest(s),'MIGRATION_MANUAL_SCOPE_PIN');
 return structuredClone(s);
}
export function createA141ManualProvider({plan,chromium,nativeOwner,signal,onPublicReceipt=async()=>{},frontendBinding}) {
 const scope=validateMigrationManualScope(plan);assert(nativeOwner&&typeof nativeOwner.assertBackendBound==='function'&&typeof nativeOwner.assertManualAdminReady==='function','MIGRATION_NATIVE_OWNER_REQUIRED');
 const ownedIdentity=caseScope('A147',plan.runId);
 let sessions,runtime,frontend,handle,backend,closed=false,closePromise,acquisitionPromise,acquisitionSettled=false,drained=false;
 const controller=new AbortController();let externalCancelled=signal?.aborted===true;
 const externalAbort=()=>{externalCancelled=true;controller.abort();};signal?.addEventListener('abort',externalAbort,{once:true});if(externalCancelled)controller.abort();
 const binding=frontendBinding??createA141FrontendBinding({plan,signal:controller.signal,assertBackendBound:value=>nativeOwner.assertBackendBound(value)});
 const receipts=[],pending=new Set(),createdBackups=new Map(),restoreAllowances=new Set();
 let backupAttempts=0,restoreAttempts=0,writeReserved=false,writePending=null;
 let httpOutcomeUnknown=plan.httpOutcomeUnknown===true;
 let ownedHandle,logoutPromise,logoutAttempted=false,logoutPending=false,logoutFailureCode=null,normalLogoutVerified=false;
 let logoutReceiptFailed=false;
 const runtimeCloseErrors=[];
 let lastClose={started:false,settled:false,clientsClosed:false,frontendClosed:false,drained:false,cancelled:false,errors:[]};
 const outcome=()=>({unknown:httpOutcomeUnknown||plan.httpOutcomeUnknown===true,pending:writePending!==null,reserved:writeReserved,backupAttempts,restoreAttempts});
 const closeOutcome=()=>structuredClone({...lastClose,normalLogoutVerified,logoutAttempted,logoutPending,logoutFailureCode,pending:pending.size,httpOutcome:outcome()});
 // Public metadata only. A transport exception may contain secret headers or bodies.
 const recordOutcome=(state,operation,pathname,{status,bodyFinished=false,reason}={})=>receipts.push({kind:'A147_HTTP_WRITE_OUTCOME',state,operation,method:'POST',path:pathname,...(Number.isInteger(status)?{status}:{}),...(reason?{reason}:{}),bodyFinished,httpOutcomeUnknown:outcome().unknown});
 const markUnknown=(operation,pathname,details)=>{httpOutcomeUnknown=true;plan.httpOutcomeUnknown=true;recordOutcome(details.reason==='COMPLETE_HTTP_REJECTION_RETAINED'?'REJECTED_RETAINED':'UNKNOWN',operation,pathname,details);};
 const active=()=>assert(!closed&&!controller.signal.aborted,'MIGRATION_MANUAL_CLOSED');
 const track=work=>{pending.add(work);work.finally(()=>pending.delete(work)).catch(()=>{});return work;};
 const emit=async row=>{
  if(row.kind==='BROWSER_CLEANUP')for(const entry of row.errors??[])runtimeCloseErrors.push({phase:['context','browser'].includes(entry.phase)?`runtime ${entry.phase}`:'runtime close',code:safeCloseCode(entry)});
  receipts.push(structuredClone(row));await onPublicReceipt(structuredClone(row));
 };
 const ownBackend=async()=>{const result=await nativeOwner.assertBackendBound(backend);assert(result.id===backend.id&&result.database===ownedIdentity.database,'MIGRATION_BACKEND_CHANGED');return result;};
 // The frozen runtime resolves logout only after a complete response, anonymous
 // session verification and closing its exact context. Never replay that write,
 // including when the public receipt sink fails after the server has logged out.
 const logoutOnce=(operation,input)=>{
  if(input.sessionHandle!==ownedHandle||!ownedHandle||input.baseUrl!==backend.baseUrl)throw closeError('A147_LOGOUT_HANDLE_REFUSED');
  if(logoutPromise)return logoutPromise;
  logoutPending=true;
  logoutPromise=Promise.resolve().then(async()=>{
   try{
    await ownBackend();
    logoutAttempted=true;
    const response=await runtime.opaqueOwnership(operation,input);
    if(response?.status!==200)throw closeError('MANUAL_LOGOUT_STATUS_REFUSED');
    if(response.bodyFinished!==true)throw closeError('A147_LOGOUT_RESPONSE_INCOMPLETE');
    const receipt={kind:'NORMAL_LOGOUT',task:'A147',runId:plan.runId,operator:'codex',receiptId:`a147-normal-logout-${plan.runId}`,method:'POST',path:'/api/system/logout',status:200,bodyFinished:true,authenticated:false,sessionStatus:200};
    try{await onPublicReceipt(structuredClone(receipt));}catch{logoutReceiptFailed=true;throw closeError('A147_LOGOUT_RECEIPT_FAILED');}
    receipts.push(structuredClone(receipt));normalLogoutVerified=true;
    return response;
   }catch(error){
    logoutFailureCode??=safeCloseCode(error,'A147_NORMAL_LOGOUT_FAILED');normalLogoutVerified=false;
    const failure={kind:'NORMAL_LOGOUT_FAILED',task:'A147',runId:plan.runId,method:'POST',path:'/api/system/logout',code:logoutFailureCode,logoutAttempted};
    receipts.push(structuredClone(failure));
    try{await onPublicReceipt(structuredClone(failure));}catch{logoutReceiptFailed=true;}
    throw closeError(logoutFailureCode);
   }finally{logoutPending=false;}
  });
  return logoutPromise;
 };
 return Object.freeze({
  acquire(input){
   active();assert(!acquisitionPromise,'MIGRATION_ONE_MANUAL_ADMIN_LOGIN');
   assert(input.tenantCode===scope.tenantCode&&input.tenantId===scope.tenantId&&(input.backupName??null)===scope.backupName,'MIGRATION_FROZEN_MANUAL_IDENTITY');
   assert(input.backend?.baseUrl==='http://127.0.0.1:18280','MIGRATION_MANUAL_BACKEND_ORIGIN');
   assert(input.backend.phase==='restore','A147_RESTORE_BACKEND_REQUIRED');backend=input.backend;
   acquisitionPromise=(async()=>{
    await ownBackend();const seed=await nativeOwner.assertManualAdminReady();assert(uuid.test(seed.userId)&&seed.username==='admin'&&seed.initializations===1,'MIGRATION_INITIALIZED_ADMIN_REQUIRED');active();frontend=await binding.startFrontend({backend,port:15280});active();
    assert(frontend.origin==='http://127.0.0.1:15280','MIGRATION_MANUAL_FRONTEND_ORIGIN');
    runtime=createManualBrowserRuntime({chromium,apiOrigin:backend.baseUrl,frontendOrigin:frontend.origin,signal:controller.signal,approvedFutureScope:true,
      actors:{admin:{username:'admin',roleCode:'ADMIN',accountSetCode:scope.tenantCode,accountSetId:scope.tenantId,userId:seed.userId}},requestAllowlist:scope.requestAllowlist,
      verifyOwnedRequestAllowance:async allowance=>[...createdBackups.values()].some(b=>allowance.receiptId===b.receiptId&&allowance.method==='POST'&&allowance.path===root+'/'+b.backupName+'/restore'),
      operator:'codex',onLoginWaitReady:createOwnedAgentLogin({plan,nativeOwner,signal:controller.signal,onPublicReceipt:emit,beforeLogin:async()=>{await ownBackend();active();}}),onPublicReceipt:emit});
    const bound=Object.freeze({...runtime,opaqueOwnership:(operation,input)=>{
     if(operation==='bind-browser-session'){
      assert(input.actor?.username==='admin'&&input.actor?.roleCode==='ADMIN','MIGRATION_MANUAL_ACTOR');
      return runtime.opaqueOwnership(operation,{...input,actor:{...input.actor,accountSetCode:scope.tenantCode}}).then(value=>{assert(!ownedHandle,'MIGRATION_ONE_MANUAL_ADMIN_LOGIN');ownedHandle=value;return value;});
     }
     if((operation==='request-with-session'||operation==='cleanup.request-with-session')&&input.pathname==='/api/system/logout'){
      const method=Object.getOwnPropertyDescriptor(input.options??{},'method');
      if(method?.value==='POST'&&!method.get&&!method.set)return logoutOnce(operation,input);
     }
     return runtime.opaqueOwnership(operation,input);
    }});
    sessions=createManualApiSessions({manual:bound,baseUrl:backend.baseUrl});
    handle=await sessions.open(scope.task.toLowerCase()+'-admin',{roleCode:'ADMIN'},scope.tenantCode);active();return handle;
   })();acquisitionPromise.finally(()=>{acquisitionSettled=true;}).catch(()=>{});return acquisitionPromise;
  },
  request(sessionHandle,pathname,options={}){
   active();assert(handle&&sessionHandle===handle,'MIGRATION_OWNED_MANUAL_SESSION');
   assert(typeof pathname==='string'&&!/[?#%\\\s]/.test(pathname),'A147_REQUEST_PATH');
   assert(options&&typeof options==='object'&&!Array.isArray(options),'A147_REQUEST_OPTIONS');
   const d=Object.getOwnPropertyDescriptors(options);assert(Reflect.ownKeys(d).every(key=>typeof key==='string'&&['method','timeoutMs'].includes(key)&&!d[key].get&&!d[key].set),'MIGRATION_MANUAL_OPTIONS');
   const method=d.method?.value??'GET',timeoutMs=d.timeoutMs?.value??10000;
   assert(Number.isInteger(timeoutMs)&&timeoutMs>0&&timeoutMs<=120000,'MIGRATION_REQUEST_TIMEOUT');
   const create=method==='POST'&&pathname===root;
   const restore=method==='POST'&&restoreAllowances.has(pathname);
   const logout=method==='POST'&&pathname==='/api/system/logout';
   const read=method==='GET'&&pathname==='/api/system/session';
   assert(create||restore||logout||read,'A147_REQUEST_NOT_ALLOWED');
   const mutation=create||restore,operation=create?'backup-create':'restore';
   if(mutation){
    assert(!outcome().unknown,'A147_HTTP_OUTCOME_UNKNOWN');
    assert(!writeReserved&&!writePending,'A147_HTTP_WRITE_IN_PROGRESS');
    assert(create?backupAttempts===0:restoreAttempts===0,'A147_HTTP_WRITE_BUDGET');
    writeReserved=true;
   }
   const work=(async()=>{
    let sent=false,bodyFinished=false,status,reason='TRANSPORT_FAILED';
    try{
     await ownBackend();active();
     if(mutation){
      assert(!outcome().unknown,'A147_HTTP_OUTCOME_UNKNOWN');
      // This is the last provider guard before calling the opaque transport.
      // From here on even a synchronous transport throw is an unknown outcome.
      writePending={operation,path:pathname};sent=true;
      if(create)backupAttempts++;else restoreAttempts++;
      recordOutcome('PENDING',operation,pathname);
     }
     const response=await sessions.request(handle,pathname,{method,timeoutMs});
     reason='RESPONSE_BODY_INCOMPLETE';assert(response?.bodyFinished===true,'MIGRATION_REQUEST_BODY_INCOMPLETE');
     reason='RESPONSE_SHAPE_UNVERIFIED';assert(Number.isInteger(response.status)&&typeof response.text==='string','A147_RESPONSE_SHAPE');
     bodyFinished=true;status=response.status;
     let data=null;try{data=JSON.parse(response.text);}catch{}
     if(mutation){
      reason=response.status>=400?'COMPLETE_HTTP_REJECTION_RETAINED':'SUCCESS_RESPONSE_UNVERIFIED';
      assert(response.status===200&&data?.ok===true,'A147_MUTATING_RESPONSE_UNCONFIRMED');
      reason='BACKEND_IDENTITY_UNVERIFIED';await ownBackend();active();
      if(create){
       reason='BACKUP_IDENTITY_UNVERIFIED';const b=data.backup;
       assert(b&&uuid.test(b.id)&&typeof b.backupName==='string'&&b.backupName.startsWith('BK-'+scope.tenantCode+'-')&&/^[A-Za-z0-9-]+$/.test(b.backupName)&&b.accountSetCode===scope.tenantCode&&typeof b.backupSchemaName==='string'&&/^[a-z][a-z0-9_]{0,62}$/.test(b.backupSchemaName),'MIGRATION_BACKUP_CREATE_IDENTITY');
       assert(createdBackups.size===0,'MIGRATION_ONE_BACKUP_CREATE');
       createdBackups.set(b.id,{id:b.id,backupName:b.backupName,receiptId:'owned-backup-'+b.id});
      }
      writePending=null;recordOutcome('COMPLETED',operation,pathname,{status,bodyFinished:true});
     }
     if(logout&&response.status===200)sessions.forget(handle);
     return {status:response.status,text:response.text,data,bodyFinished:true};
    }catch(error){
     if(sent){if(bodyFinished)writePending=null;markUnknown(operation,pathname,{status,bodyFinished,reason});throw Object.assign(new Error('A147_HTTP_WRITE_OUTCOME_UNKNOWN'),{code:'A147_HTTP_WRITE_OUTCOME_UNKNOWN'});}
     throw error;
    }finally{if(mutation)writeReserved=false;}
   })();return track(work);
  },
  async allowOwnedRestore({backupName,backupId}){
   active();assert(!outcome().unknown&&!writePending&&!writeReserved,'A147_HTTP_OUTCOME_UNKNOWN');
   const b=createdBackups.get(backupId);assert(b&&b.backupName===backupName,'MIGRATION_COMPLETED_BACKUP_CREATE_REQUIRED');
   assert(restoreAllowances.size===0,'A147_RESTORE_ALLOWANCE_ONCE');
   const pathname=root+'/'+backupName+'/restore';
   const receipt=await runtime.appendOwnedRequestAllowance({method:'POST',path:pathname,receiptId:b.receiptId});
   active();assert(!outcome().unknown,'A147_HTTP_OUTCOME_UNKNOWN');restoreAllowances.add(pathname);return receipt;
  },
  close(){
   if(closePromise)return closePromise;
   closed=true;
   const aborting=(!acquisitionSettled&&!!acquisitionPromise)||pending.size>0;
   lastClose={...lastClose,started:true,cancelled:controller.signal.aborted||aborting};
   // Latch before abort/close hooks: those hooks may synchronously call close().
   closePromise=Promise.resolve().then(async()=>{
    const errors=[];
    const note=(phase,error,fallback)=>errors.push({phase,code:safeCloseCode(error,fallback)});
    const settle=(phase,work,fallback)=>Promise.resolve().then(work).catch(error=>{note(phase,error,fallback);return null;});
    controller.abort();
    const browserDrain=aborting&&runtime?settle('browser drain',()=>runtime.closeContexts()):null;
    const proxyDrain=settle('frontend close',()=>binding.close(),'A147_FRONTEND_CLOSE_FAILED');
    await acquisitionPromise?.catch(()=>{});await browserDrain;await Promise.allSettled([...pending]);
    let result={clientsClosed:!runtime,errors:[]};
    try{
     if(sessions)result=await sessions.closeAll();
     else if(runtime){const r=await runtime.closeContexts();result={clientsClosed:r.resourcesRemaining===0,errors:r.errors};}
    }catch(error){note('sessions close',error);}
    await proxyDrain;signal?.removeEventListener('abort',externalAbort);
    for(const entry of result.errors??[])note(['logout','context close','browser close','runtime close'].includes(entry.phase)?entry.phase:'sessions close',entry);
    errors.push(...runtimeCloseErrors);
    let frontendClosed=false;
    try{frontendClosed=binding.drained()===true;}catch(error){note('frontend drain',error,'A147_FRONTEND_CLOSE_FAILED');}
    if(result.clientsClosed!==true||!frontendClosed||pending.size>0)note('client drain',closeError('MIGRATION_MANUAL_DRAIN_REQUIRED'));
    if(ownedHandle&&!normalLogoutVerified&&!errors.some(x=>x.code===logoutFailureCode))note('normal logout',closeError(logoutFailureCode??'A147_NORMAL_LOGOUT_REQUIRED'));
    if(logoutReceiptFailed&&!errors.some(x=>x.code==='A147_LOGOUT_RECEIPT_FAILED'))note('logout receipt',closeError('A147_LOGOUT_RECEIPT_FAILED'));
    lastClose.cancelled=lastClose.cancelled||externalCancelled;
    if(lastClose.cancelled)note('close cancelled',closeError('A147_MANUAL_CLOSE_CANCELLED'));
    drained=result.clientsClosed===true&&frontendClosed&&pending.size===0&&errors.length===0;
    lastClose={...lastClose,settled:true,clientsClosed:result.clientsClosed===true,frontendClosed,drained,errors};
    if(!drained)throw closeError('A147_MANUAL_CLOSE_FAILED');
    return closeOutcome();
   });
   return closePromise;
  },
  drained:()=>drained&&pending.size===0,
  receipts:()=>structuredClone(receipts),
  httpOutcome:()=>structuredClone(outcome()),
  closeOutcome
 });
}
