import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {caseIdentity,manualScope} from './case-common.mjs';
import {createManualBrowserRuntime} from '../../a224-real-a141/stage/scripts/helpers/manual-browser-runtime.mjs';
import {createManualApiSessions} from '../../a224-real-a141/stage/scripts/helpers/manual-api-sessions.mjs';
import {createOwnedAgentLogin} from './helpers/agent-ui-login.mjs';
import {createA141FrontendBinding} from '../../a224-real-a141/stage/scripts/a141-frontend.mjs';
const canonical=x=>JSON.stringify(x,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b))):v);
const digest=x=>createHash('sha256').update(canonical(x)).digest('hex');
const root='/api/system/account-sets/current/backups';
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
export function validateMigrationManualScope(plan) {
 const s=plan.manualScope;
 assert(plan.task==='A142'&&plan.mode==='current_tenant_only','A142_PROVIDER_SCOPE');
 const identity=caseIdentity('A142',plan.runId);
 assert.deepEqual(s,manualScope('A142',plan.runId),'A142_EXACT_MANUAL_SCOPE');
 assert(plan.runDir===`/private/tmp/a142-${plan.runId}`&&JSON.stringify(plan.databases)===JSON.stringify([identity.database]),'A142_OWNED_DATABASE_SCOPE');
 assert(plan.admission?.source==='A142'&&plan.admission.approved===true&&plan.admission.futureApprovalId&&plan.authorization?.ready===true&&plan.authorization.operator==='codex'&&plan.authorization.normalUiPassword===true&&plan.authorization.userGrant==='user_authorized_20261018_codex_normal_ui_login','MIGRATION_MANUAL_APPROVAL');
 assert(plan.budget?.agentLogins===1,'A142_ONE_AGENT_LOGIN');
 assert(plan.manualScopeSha256===digest(s),'MIGRATION_MANUAL_SCOPE_PIN');
 return structuredClone(s);
}
export function createA141ManualProvider({plan,chromium,nativeOwner,signal,onPublicReceipt=async()=>{},frontendBinding}) {
 const scope=validateMigrationManualScope(plan);assert(nativeOwner&&typeof nativeOwner.assertBackendBound==='function'&&typeof nativeOwner.assertManualAdminReady==='function','MIGRATION_NATIVE_OWNER_REQUIRED');
 let sessions,runtime,frontend,handle,backend,closed=false,closePromise,acquisitionPromise,acquisitionSettled=false,drained=false;
 const controller=new AbortController();const externalAbort=()=>controller.abort();signal?.addEventListener('abort',externalAbort,{once:true});if(signal?.aborted)controller.abort();
 const binding=frontendBinding??createA141FrontendBinding({plan,signal:controller.signal,assertBackendBound:value=>nativeOwner.assertBackendBound(value)});
 const receipts=[],pending=new Set(),createdBackups=new Map(),restoreAllowances=new Set();
 let backupAttempts=0,restoreAttempts=0,writeReserved=false,writePending=null;
 let httpOutcomeUnknown=plan.httpOutcomeUnknown===true;
 const outcome=()=>({unknown:httpOutcomeUnknown||plan.httpOutcomeUnknown===true,pending:writePending!==null,reserved:writeReserved,backupAttempts,restoreAttempts});
 // Public metadata only. A transport exception may contain secret headers or bodies.
 const recordOutcome=(state,operation,pathname,{status,bodyFinished=false,reason}={})=>receipts.push({kind:'A142_HTTP_WRITE_OUTCOME',state,operation,method:'POST',path:pathname,...(Number.isInteger(status)?{status}:{}),...(reason?{reason}:{}),bodyFinished,httpOutcomeUnknown:outcome().unknown});
 const markUnknown=(operation,pathname,details)=>{httpOutcomeUnknown=true;plan.httpOutcomeUnknown=true;recordOutcome(details.reason==='COMPLETE_HTTP_REJECTION_RETAINED'?'REJECTED_RETAINED':'UNKNOWN',operation,pathname,details);};
 const active=()=>assert(!closed&&!controller.signal.aborted,'MIGRATION_MANUAL_CLOSED');
 const track=work=>{pending.add(work);work.finally(()=>pending.delete(work)).catch(()=>{});return work;};
 const emit=async row=>{receipts.push(structuredClone(row));await onPublicReceipt(row);};
 const ownBackend=async()=>{const result=await nativeOwner.assertBackendBound(backend);assert(result.id===backend.id,'MIGRATION_BACKEND_CHANGED');return result;};
 return Object.freeze({
  acquire(input){
   active();assert(!acquisitionPromise,'MIGRATION_ONE_MANUAL_ADMIN_LOGIN');
   assert(input.tenantCode===scope.tenantCode&&input.tenantId===scope.tenantId&&(input.backupName??null)===scope.backupName,'MIGRATION_FROZEN_MANUAL_IDENTITY');
   assert(input.backend?.baseUrl==='http://127.0.0.1:18280','MIGRATION_MANUAL_BACKEND_ORIGIN');backend=input.backend;
   acquisitionPromise=(async()=>{
    await ownBackend();const seed=await nativeOwner.assertManualAdminReady();assert(uuid.test(seed.userId)&&seed.username==='admin'&&seed.initializations===1,'MIGRATION_INITIALIZED_ADMIN_REQUIRED');active();frontend=await binding.startFrontend({backend,port:15280});active();
    assert(frontend.origin==='http://127.0.0.1:15280','MIGRATION_MANUAL_FRONTEND_ORIGIN');
    runtime=createManualBrowserRuntime({chromium,apiOrigin:backend.baseUrl,frontendOrigin:frontend.origin,signal:controller.signal,approvedFutureScope:true,
      actors:{admin:{username:'admin',roleCode:'ADMIN',accountSetCode:scope.tenantCode,accountSetId:scope.tenantId,userId:seed.userId}},requestAllowlist:scope.requestAllowlist,
      verifyOwnedRequestAllowance:async allowance=>[...createdBackups.values()].some(b=>allowance.receiptId===b.receiptId&&allowance.method==='POST'&&allowance.path===root+'/'+b.backupName+'/restore'),
      operator:'codex',onLoginWaitReady:createOwnedAgentLogin({plan,nativeOwner,signal:controller.signal,beforeLogin:async()=>{await ownBackend();active();}}),onPublicReceipt:emit});
    const bound=Object.freeze({...runtime,opaqueOwnership:(operation,input)=>{
     if(operation==='bind-browser-session'){assert(input.actor?.username==='admin'&&input.actor?.roleCode==='ADMIN','MIGRATION_MANUAL_ACTOR');return runtime.opaqueOwnership(operation,{...input,actor:{...input.actor,accountSetCode:scope.tenantCode}});}
     return runtime.opaqueOwnership(operation,input);
    }});
    sessions=createManualApiSessions({manual:bound,baseUrl:backend.baseUrl});
    handle=await sessions.open(scope.task.toLowerCase()+'-admin',{roleCode:'ADMIN'},scope.tenantCode);active();return handle;
   })();acquisitionPromise.finally(()=>{acquisitionSettled=true;}).catch(()=>{});return acquisitionPromise;
  },
  request(sessionHandle,pathname,options={}){
   active();assert(handle&&sessionHandle===handle,'MIGRATION_OWNED_MANUAL_SESSION');
   assert(typeof pathname==='string'&&!/[?#%\\\s]/.test(pathname),'A142_REQUEST_PATH');
   const d=Object.getOwnPropertyDescriptors(options);assert(Object.entries(d).every(([key,v])=>['method','timeoutMs'].includes(key)&&!v.get&&!v.set),'MIGRATION_MANUAL_OPTIONS');
   const method=d.method?.value??'GET',timeoutMs=d.timeoutMs?.value??10000;
   assert(Number.isInteger(timeoutMs)&&timeoutMs>0&&timeoutMs<=120000,'MIGRATION_REQUEST_TIMEOUT');
   const create=method==='POST'&&pathname===root;
   const restore=method==='POST'&&restoreAllowances.has(pathname);
   const logout=method==='POST'&&pathname==='/api/system/logout';
   const read=method==='GET'&&pathname==='/api/system/session';
   assert(create||restore||logout||read,'A142_REQUEST_NOT_ALLOWED');
   const mutation=create||restore,operation=create?'backup-create':'restore';
   if(mutation){
    assert(!outcome().unknown,'A142_HTTP_OUTCOME_UNKNOWN');
    assert(!writeReserved&&!writePending,'A142_HTTP_WRITE_IN_PROGRESS');
    assert(create?backupAttempts===0:restoreAttempts===0,'A142_HTTP_WRITE_BUDGET');
    writeReserved=true;
   }
   const work=(async()=>{
    let sent=false,bodyFinished=false,status,reason='TRANSPORT_FAILED';
    try{
     await ownBackend();active();
     if(mutation){
      assert(!outcome().unknown,'A142_HTTP_OUTCOME_UNKNOWN');
      // This is the last provider guard before calling the opaque transport.
      // From here on even a synchronous transport throw is an unknown outcome.
      writePending={operation,path:pathname};sent=true;
      if(create)backupAttempts++;else restoreAttempts++;
      recordOutcome('PENDING',operation,pathname);
     }
     const response=await sessions.request(handle,pathname,{method,timeoutMs});
     reason='RESPONSE_BODY_INCOMPLETE';assert(response?.bodyFinished===true,'MIGRATION_REQUEST_BODY_INCOMPLETE');
     reason='RESPONSE_SHAPE_UNVERIFIED';assert(Number.isInteger(response.status)&&typeof response.text==='string','A142_RESPONSE_SHAPE');
     bodyFinished=true;status=response.status;
     let data=null;try{data=JSON.parse(response.text);}catch{}
     if(mutation){
      reason=response.status>=400?'COMPLETE_HTTP_REJECTION_RETAINED':'SUCCESS_RESPONSE_UNVERIFIED';
      assert(response.status===200&&data?.ok===true,'A142_MUTATING_RESPONSE_UNCONFIRMED');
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
     if(sent){if(bodyFinished)writePending=null;markUnknown(operation,pathname,{status,bodyFinished,reason});throw Object.assign(new Error('A142_HTTP_WRITE_OUTCOME_UNKNOWN'),{code:'A142_HTTP_WRITE_OUTCOME_UNKNOWN'});}
     throw error;
    }finally{if(mutation)writeReserved=false;}
   })();return track(work);
  },
  async allowOwnedRestore({backupName,backupId}){
   active();assert(!outcome().unknown&&!writePending&&!writeReserved,'A142_HTTP_OUTCOME_UNKNOWN');
   const b=createdBackups.get(backupId);assert(b&&b.backupName===backupName,'MIGRATION_COMPLETED_BACKUP_CREATE_REQUIRED');
   assert(restoreAllowances.size===0,'A142_RESTORE_ALLOWANCE_ONCE');
   const pathname=root+'/'+backupName+'/restore';
   const receipt=await runtime.appendOwnedRequestAllowance({method:'POST',path:pathname,receiptId:b.receiptId});
   active();assert(!outcome().unknown,'A142_HTTP_OUTCOME_UNKNOWN');restoreAllowances.add(pathname);return receipt;
  },
  close(){if(closePromise)return closePromise;closed=true;controller.abort();closePromise=(async()=>{
   const aborting=(!acquisitionSettled&&!!acquisitionPromise)||pending.size>0;
   const browserDrain=aborting&&runtime?runtime.closeContexts():null;const proxyDrain=binding.close();
   await acquisitionPromise?.catch(()=>{});await browserDrain;await Promise.allSettled([...pending]);let result={clientsClosed:true,errors:[]};
   try{if(sessions)result=await sessions.closeAll();else if(runtime){const r=await runtime.closeContexts();result={clientsClosed:r.resourcesRemaining===0,errors:r.errors};}}
   finally{await proxyDrain;signal?.removeEventListener('abort',externalAbort);}
   assert(result.clientsClosed===true&&binding.drained(),'MIGRATION_MANUAL_DRAIN_REQUIRED');drained=true;return {...result,frontendClosed:true,pending:pending.size,httpOutcome:outcome()};})();return closePromise;},
  drained:()=>drained&&pending.size===0,
  receipts:()=>structuredClone(receipts),
  httpOutcome:()=>structuredClone(outcome())
 });
}
