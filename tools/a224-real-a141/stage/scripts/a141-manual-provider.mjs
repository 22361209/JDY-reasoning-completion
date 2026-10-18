import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createManualBrowserRuntime} from './helpers/manual-browser-runtime.mjs';
import {createManualApiSessions} from './helpers/manual-api-sessions.mjs';
import {createOwnedAgentLogin} from './helpers/agent-ui-login.mjs';
import {createA141FrontendBinding} from './a141-frontend.mjs';
const canonical=x=>JSON.stringify(x,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b))):v);
const digest=x=>createHash('sha256').update(canonical(x)).digest('hex');
const root='/api/system/account-sets/current/backups';
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
export function validateMigrationManualScope(plan) {
 const s=plan.manualScope;assert(s&&['A141','A142','A143','A147','A151'].includes(s.task)&&s.task===plan.task,'MIGRATION_MANUAL_TASK');
 assert(plan.admission?.source===s.task&&plan.admission.approved===true&&plan.admission.futureApprovalId&&plan.authorization?.ready===true&&plan.authorization.operator==='codex'&&plan.authorization.normalUiPassword===true&&plan.authorization.userGrant==='user_authorized_20261018_codex_normal_ui_login','MIGRATION_MANUAL_APPROVAL');
 assert(new RegExp('^'+s.task+'-MIG-[A-F0-9]{12}$').test(s.tenantCode)&&s.tenantCode.endsWith(plan.runId.toUpperCase())&&uuid.test(s.tenantId),'MIGRATION_MANUAL_TENANT');
 assert(s.backupName===null||(typeof s.backupName==='string'&&s.backupName.startsWith('BK-'+s.task+'-')&&/^[A-Za-z0-9-]+$/.test(s.backupName)),'MIGRATION_MANUAL_BACKUP');
 assert(Array.isArray(s.requestAllowlist)&&s.requestAllowlist.every(x=>Object.keys(x).sort().join(',')==='method,path'&&['GET','POST','PUT','PATCH','DELETE'].includes(x.method)&&typeof x.path==='string'&&!/[?#%\\\s]/.test(x.path)),'MIGRATION_EXACT_ALLOWLIST');
 assert(new Set(s.requestAllowlist.map(x=>x.method+' '+x.path)).size===s.requestAllowlist.length,'MIGRATION_DUPLICATE_ALLOWANCE');
 const session={method:'GET',path:'/api/system/session'};
 const expected={
  A141:[session,{method:'POST',path:root+'/'+s.backupName+'/restore'}],
  A142:[session,{method:'POST',path:root}],
  A143:[session,{method:'POST',path:root},{method:'POST',path:'/api/system/account-sets/current/initialize'}],
  A147:[session,{method:'POST',path:root}],
  A151:[session,{method:'POST',path:root+'/'+s.backupName+'/restore'}]
 };
 assert.deepEqual(s.requestAllowlist,expected[s.task],'MIGRATION_EXACT_SELECTED_API_SCOPE');
 if(s.task==='A141')assert(s.backupName===`BK-${s.tenantCode}-${plan.runId.toUpperCase()}`,'A141_OWNED_BACKUP_NAME');
 if(s.task==='A151')assert(s.backupName===`BK-A151-${plan.runId.toUpperCase()}`,'A151_OWNED_BACKUP_NAME');
 if(['A142','A143','A147'].includes(s.task))assert(s.backupName===null,'MIGRATION_API_BACKUP_CREATE_REQUIRED');
 assert(plan.manualScopeSha256===digest(s),'MIGRATION_MANUAL_SCOPE_PIN');
 return structuredClone(s);
}
export function createA141ManualProvider({plan,chromium,nativeOwner,signal,onPublicReceipt=async()=>{},frontendBinding}) {
 const scope=validateMigrationManualScope(plan);assert(nativeOwner&&typeof nativeOwner.assertBackendBound==='function'&&typeof nativeOwner.assertManualAdminReady==='function','MIGRATION_NATIVE_OWNER_REQUIRED');
 let sessions,runtime,frontend,handle,backend,closed=false,closePromise,acquisitionPromise,acquisitionSettled=false,drained=false;
 const controller=new AbortController();const externalAbort=()=>controller.abort();signal?.addEventListener('abort',externalAbort,{once:true});if(signal?.aborted)controller.abort();
 const binding=frontendBinding??createA141FrontendBinding({plan,signal:controller.signal,assertBackendBound:value=>nativeOwner.assertBackendBound(value)});
 const receipts=[],pending=new Set(),createdBackups=new Map();let backupAttempts=0,restoreAttempts=0,initializeAttempts=0;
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
   const d=Object.getOwnPropertyDescriptors(options);assert(Object.entries(d).every(([key,v])=>['method','body','timeoutMs'].includes(key)&&!v.get&&!v.set),'MIGRATION_MANUAL_OPTIONS');
   const method=d.method?.value??'GET',timeoutMs=d.timeoutMs?.value??10000;assert(Number.isInteger(timeoutMs)&&timeoutMs>0&&timeoutMs<=120000,'MIGRATION_REQUEST_TIMEOUT');
   if(pathname!=='/api/system/account-sets/current/initialize')assert(!d.body,'MIGRATION_BODY_NOT_ALLOWED');
   if(d.body)assert(d.body.value&&typeof d.body.value==='object'&&!Array.isArray(d.body.value),'MIGRATION_JSON_BODY_REQUIRED');
   if(pathname==='/api/system/account-sets/current/initialize'){const bd=Object.getOwnPropertyDescriptors(d.body?.value??{});assert(scope.task==='A143'&&method==='POST'&&Object.keys(bd).join(',')==='clearBusinessData'&&bd.clearBusinessData.value===false&&!bd.clearBusinessData.get&&!bd.clearBusinessData.set&&initializeAttempts++===0,'A143_INITIALIZE_BODY_SCOPE');}
   if(pathname===root&&method==='POST')assert(!d.body&&backupAttempts++===0,'MIGRATION_ONE_BACKUP_CREATE');
   if(pathname.endsWith('/restore')&&method==='POST')assert(restoreAttempts++===0,'MIGRATION_ONE_RESTORE');
   const work=(async()=>{await ownBackend();active();const response=await sessions.request(handle,pathname,{...options,method,timeoutMs});assert(response.bodyFinished===true,'MIGRATION_REQUEST_BODY_INCOMPLETE');let data=null;try{data=JSON.parse(response.text);}catch{}
    if(pathname==='/api/system/logout'&&method==='POST'&&response.status===200)sessions.forget(handle);
    if(pathname===root&&method==='POST'&&response.status===200){const b=data?.backup??data;assert(b&&uuid.test(b.id)&&typeof b.backupName==='string'&&b.backupName.startsWith('BK-'+scope.tenantCode+'-')&&/^[A-Za-z0-9-]+$/.test(b.backupName)&&b.accountSetCode===scope.tenantCode,'MIGRATION_BACKUP_CREATE_IDENTITY');assert(createdBackups.size===0,'MIGRATION_ONE_BACKUP_CREATE');createdBackups.set(b.id,{id:b.id,backupName:b.backupName,receiptId:'owned-backup-'+b.id});}
    return {status:response.status,text:response.text,data,bodyFinished:true};})();return track(work);
  },
  async allowOwnedRestore({backupName,backupId}){active();const b=createdBackups.get(backupId);assert(b&&b.backupName===backupName,'MIGRATION_COMPLETED_BACKUP_CREATE_REQUIRED');return runtime.appendOwnedRequestAllowance({method:'POST',path:root+'/'+backupName+'/restore',receiptId:b.receiptId});},
  close(){if(closePromise)return closePromise;closed=true;controller.abort();closePromise=(async()=>{
   const aborting=(!acquisitionSettled&&!!acquisitionPromise)||pending.size>0;
   const browserDrain=aborting&&runtime?runtime.closeContexts():null;const proxyDrain=binding.close();
   await acquisitionPromise?.catch(()=>{});await browserDrain;await Promise.allSettled([...pending]);let result={clientsClosed:true,errors:[]};
   try{if(sessions)result=await sessions.closeAll();else if(runtime){const r=await runtime.closeContexts();result={clientsClosed:r.resourcesRemaining===0,errors:r.errors};}}
   finally{await proxyDrain;signal?.removeEventListener('abort',externalAbort);}
   assert(result.clientsClosed===true&&binding.drained(),'MIGRATION_MANUAL_DRAIN_REQUIRED');drained=true;return {...result,frontendClosed:true,pending:pending.size};})();return closePromise;},
  drained:()=>drained&&pending.size===0,
  receipts:()=>structuredClone(receipts)
 });
}
