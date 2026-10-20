import {registerA119LateReadTransport} from '../project/scripts/helpers/a119-late-read-transport.mjs';
import {registerA119LateReadDiagnostics,publicA119LateReadDiagnostic} from '../project/scripts/helpers/a119-late-read-diagnostics.mjs';
import {validateOwnedAccountGrants,projectOwnedAccountGrantFailure} from './owned-account-grant.mjs';
import assert from 'node:assert/strict';
import {createA119OwnedOldOrder} from './a119-owned-old-order.mjs';
import {createHash} from 'node:crypto';
import {createManualBrowserRuntime} from './helpers/manual-browser-runtime.mjs';
import {fenceA136NativeActor} from './a136-native-http.mjs';
import {runPreparedA119} from '../project/scripts/a119-account-set-switch-ui-regression.mjs';
import {assertA119RedisOwnerAbsent} from './a119-private-redis-proof.mjs';
const lit=s=>"'"+String(s).replaceAll("'","''")+"'";
const hash=s=>createHash('sha256').update(s).digest('hex');

import {createOwnedAgentLogin} from './helpers/agent-ui-login.mjs';
import {publicDomDiagnostic} from './helpers/login-dom-contract.mjs';
import {assertA119OutcomeClean} from './local-runtime.mjs';
import {a119CaseLabels} from './future-initializer.mjs';

const fail=code=>{throw Object.assign(new Error(code),{code});};
const mark=(outcome,key)=>{outcome[key]=true;outcome.retainRequired=true;};
const bounded=async(promise,ms=10000)=>{let timer;try{return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Object.assign(new Error('A119_WAIT_UNKNOWN'),{code:'A119_WAIT_UNKNOWN'})),ms);})]);}finally{clearTimeout(timer);}};
const operationNames=['CREATE_ACCOUNT_SET','SWITCH_ACCOUNT_SET','CREATE_OLD_ORDER','CREATE_MASTER_DATA','AUDIT_MASTER_DATA'];

// Only the two immutable page POSTs and three normal-case owned fixture POSTs.
// No payload, response body, authorization header, cookie or storage is read.
export function createA119HttpOutcome({plan,caseLabel,emit}){
 const requests=new Map(),settlements=new Set(),attempts=Object.fromEntries(operationNames.map(k=>[k,0]));
 let pending=0,unknown=false,completed=0,rejected=0;
 const publish=(operation,phase,status=null,bodyFinished=false)=>emit({kind:'A119_HTTP',runId:plan.runId,caseLabel,operation,phase,status,bodyFinished});
 const uncertain=operation=>{unknown=true;mark(plan.outcome,'httpUnknown');return publish(operation,'UNKNOWN');};
 const track=promise=>{const work=Promise.resolve(promise).catch(()=>{unknown=true;mark(plan.outcome,'httpUnknown');});settlements.add(work);work.finally(()=>settlements.delete(work)).catch(()=>{});return work;};
 const begin=async operation=>{assert(operationNames.includes(operation));assertA119OutcomeClean(plan);assert(attempts[operation]===0&&!(caseLabel==='fault'&&operation!=='CREATE_ACCOUNT_SET'),'A119_HTTP_BUDGET');attempts[operation]++;await publish(operation,'ATTEMPT');assertA119OutcomeClean(plan);pending++;plan.outcome.httpPending++;return {operation,terminal:false};};
 const terminal=async(row,status,bodyFinished)=>{if(row.terminal)return;row.terminal=true;pending--;plan.outcome.httpPending--;if(!bodyFinished){await uncertain(row.operation);return;}completed++;if(status!==(['CREATE_OLD_ORDER','CREATE_MASTER_DATA'].includes(row.operation)?201:200))rejected++;await publish(row.operation,'COMPLETE',status,true);};
 const lost=()=>{for(const row of requests.values())if(!row.terminal){unknown=true;mark(plan.outcome,'httpUnknown');track(terminal(row,null,false));}};
 async function attach(page){
  const exact=url=>{const u=new URL(url);return u.origin===plan.scope.frontendOrigin&&!u.search&&['/api/system/account-sets','/api/system/account-sets/current'].includes(u.pathname);};
  page.on('response',response=>{const row=requests.get(response.request());if(!row||row.terminal)return;track((async()=>{try{const status=response.status();assert(Number.isInteger(status)&&status>=100&&status<=599);const error=await bounded(response.finished());await terminal(row,status,!error);}catch{await terminal(row,null,false);}})());});
  page.on('requestfailed',request=>{const row=requests.get(request);if(row&&!row.terminal){unknown=true;mark(plan.outcome,'httpUnknown');track(terminal(row,null,false));}});
  page.on('close',lost);page.context().on('close',lost);
  await page.route(url=>exact(url.href),async(route,request)=>{
   if(request.method()!=='POST'){await route.continue();return;}
   let row;
   try{const u=new URL(request.url());assert(exact(u.href));row=await begin(u.pathname.endsWith('/current')?'SWITCH_ACCOUNT_SET':'CREATE_ACCOUNT_SET');requests.set(request,row);await route.continue();}
   catch{if(row&&!row.terminal)await terminal(row,null,false).catch(()=>{});else mark(plan.outcome,'retainRequired');try{await route.abort('failed');}catch{mark(plan.outcome,'httpUnknown');unknown=true;}}
  });
 }
 async function opaqueFixture(operation,thunk){assert(['CREATE_OLD_ORDER','CREATE_MASTER_DATA','AUDIT_MASTER_DATA'].includes(operation));const row=await begin(operation);try{const response=await thunk();assert(Number.isInteger(response?.status)&&response.status>=100&&response.status<=599&&response.bodyFinished===true,'A119_ORDER_BODY_UNKNOWN');await terminal(row,response.status,true);return response;}catch(error){await terminal(row,null,false);throw error;}}
 async function drain(){try{await bounded(Promise.all([...settlements]));assert(pending===0,'A119_HTTP_PENDING');}catch(error){unknown=true;mark(plan.outcome,'httpUnknown');throw error;}}
 return Object.freeze({attach,opaqueOrder:thunk=>opaqueFixture('CREATE_OLD_ORDER',thunk),opaqueFixture,drain,publicOutcome:()=>({attempts:{...attempts},pending,unknown,completed,rejected})});
}

export function createA119NativeOwner({plan,io,runtime,backend,chromium,signal,onPublicReceipt=async()=>{}}){
 assert.equal(plan.task,'A119_UI');assert(/^[a-f0-9]{32}$/.test(plan.runId),'A119_RUN_NAMESPACE');
 const caseLabels=a119CaseLabels(plan.mode),expectedCases=caseLabels.length;assert.deepEqual(plan.caseLabels,caseLabels);assert.deepEqual(Object.keys(plan.caseActors).sort(),[...caseLabels].sort());assert.equal(new Set(Object.values(plan.caseActors).map(a=>a.userId)).size,expectedCases);
 assert.deepEqual(plan.agentAuthorization,{operator:'codex',normalUiLogin:true,originalForms:true,task:'A119_UI',runId:plan.runId,maxLogins:expectedCases});assertA119OutcomeClean(plan);
 const target={runId:plan.runId,apiOrigin:plan.scope.apiOrigin,frontendOrigin:plan.scope.frontendOrigin,postgres:{containerName:runtime.state.containers.find(c=>c.role==='pg').id,database:plan.pg.database,user:plan.pg.user}};
 const cases=new Map(),handles=new WeakMap();let activeCase=null,caseCount=0,closingPromise,closedSummary;
 const emit=async receipt=>{try{await bounded((async()=>{await io.persist(receipt);await onPublicReceipt(structuredClone(receipt));})(),5000);}catch{mark(plan.outcome,'receiptUnknown');fail('A119_PUBLIC_RECEIPT_UNKNOWN');}};
 const persist=async receipt=>{try{return await io.persist(receipt);}catch{mark(plan.outcome,'receiptUnknown');fail('A119_PRIVATE_RECEIPT_UNKNOWN');}};
 const assertScope=async()=>{await runtime.assertCurrentIdentity();await backend.observeBackendContainer();await io.observeExactProxy(plan.proxy);};
 const sqlSync=statement=>{assertA119OutcomeClean(plan,{allowHttpPending:/^\s*(?:\/\*[\s\S]*?\*\/\s*)?SELECT\b/i.test(statement)});io.assertContainersSync(runtime.state.containers);io.registerFrozenStatement({owner:'A119_UI',statement,sha256:hash(statement),privateOwnerCapability:plan.privateOwnerCapability});return io.sqlSync(target.postgres.containerName,statement);};
 const actorProof=actor=>{
    const proof=JSON.parse(sqlSync(`SELECT json_build_object('userId',u.id::text,'username',u.username,'roleCode',r.code,'enabled',u.enabled,'generation',u.session_generation,'selfOwned',(u.created_by=u.id AND u.updated_by=u.id),'accountSetId',a.id::text,'accountSetCode',a.code) FROM public.sys_user u JOIN public.sys_user_role ur ON ur.user_id=u.id JOIN public.sys_role r ON r.id=ur.role_id JOIN public.sys_user_account_set g ON g.user_id=u.id AND g.enabled JOIN public.sys_account_set a ON a.id=g.account_set_id WHERE u.id=${lit(actor.userId)}::uuid AND u.username=${lit(actor.username)} AND a.code='BLD-TEST'`));
    for(const k of ['userId','username','roleCode','generation','accountSetId','accountSetCode'])assert.equal(proof[k],actor[k]);assert(proof.enabled&&proof.selfOwned);

 };
 const assertCaseActorReady=async caseLabel=>{assertA119OutcomeClean(plan);const row=cases.get(caseLabel);assert(row&&activeCase===row&&!row.closing&&row.actor===plan.caseActors[caseLabel],'A119_ACTIVE_CASE_REQUIRED');await assertScope();actorProof(row.actor);return Object.freeze({task:'A119_UI',runId:plan.runId,caseLabel,...Object.fromEntries(['userId','username','roleCode','accountSetId','accountSetCode','generation'].map(k=>[k,row.actor[k]]))});};
 const clientEvent=(row,phase,success,errorCount=0,proof={})=>emit({kind:'A119_CLIENT',runId:plan.runId,caseLabel:row.label,phase,success,errorCount,...proof});
 const fence=async(row,action)=>{if(action==='CLOSE_AND_DRAIN'&&row.fenceClose)return row.fenceClose;const work=(async()=>{try{await assertScope();const b=await backend.observeBackendContainer();const result=await fenceA136NativeActor({plan,io,backendIdentity:{containerId:b.id,startedAt:b.startedAt},actor:row.actor,action});assert(result.activeCount===0&&result.bodyFinished===true&&result.state===(action==='OPEN'?'OPEN':'CLOSED'),'A119_FENCE_REQUIRED');if(action==='CLOSE_AND_DRAIN'){row.fenceClosed=true;await clientEvent(row,'FENCE_CLOSED',true);}return result;}catch(error){mark(plan.outcome,'clientUnknown');throw error;}})();if(action==='CLOSE_AND_DRAIN')row.fenceClose=work;return work;};
 const closeCase=row=>{if(row.closePromise)return row.closePromise;row.closing=true;row.closePromise=(async()=>{let errors=0,receipt;try{await row.lateTransport?.drain();}catch{errors++;mark(plan.outcome,'receiptUnknown');}try{await row.lateDiagnostics?.drain();}catch{errors++;mark(plan.outcome,'receiptUnknown');}try{await row.http.drain();}catch{errors++;}try{receipt=await row.manualRuntime.closeContexts();if(receipt?.resourcesRemaining!==0||!Array.isArray(receipt.errors)||receipt.errors.length)errors++;}catch{errors++;}try{await row.lateTransport?.release();}catch{errors++;mark(plan.outcome,'receiptUnknown');}try{await row.lateDiagnostics?.release();}catch{errors++;mark(plan.outcome,'receiptUnknown');}if(!row.normalLogout)errors++;if(errors)mark(plan.outcome,'clientUnknown');row.runtimeClosed=!!receipt&&receipt.resourcesRemaining===0&&receipt.errors.length===0;row.closeErrors+=errors;await clientEvent(row,'CLOSE',errors===0,Math.min(100,row.closeErrors));return {resourcesRemaining:row.runtimeClosed?0:1,errors:errors?[{code:'A119_CLIENT_CLOSE_UNKNOWN'}]:[],normalLogout:row.normalLogout};})();return row.closePromise;};
 const requireActive=()=>{assert(activeCase?.manualRuntime,'A119_ACTIVE_CASE_REQUIRED');return activeCase;};
 const logout=(row,input)=>{assert(handles.get(input.sessionHandle)===row,'A119_HANDLE_FOREIGN');if(row.logoutPromise)return row.logoutPromise;row.logoutPromise=(async()=>{try{const response=await row.manualRuntime.opaqueOwnership('cleanup.request-with-session',input);assert(response?.status===200&&response.bodyFinished===true,'A119_NORMAL_LOGOUT_REQUIRED');assert(row.sessionContextClosed===true&&row.contextTrack,'A119_LOGOUT_CONTEXT_CLOSED_REQUIRED');row.normalLogout=true;await clientEvent(row,'NORMAL_LOGOUT',true,0,{contextTrack:row.contextTrack,status:200,bodyFinished:true,sessionStatus:200,authenticated:false,contextClosed:true,ownedHandleVerified:true});return response;}catch(error){mark(plan.outcome,'clientUnknown');throw error;}})();return row.logoutPromise;};
 const manual={
  async boundPage(selector){const row=requireActive();assertA119OutcomeClean(plan);const page=await row.manualRuntime.boundPage({...selector,contextKind:'UI'});assert(!row.page,'A119_SINGLE_CASE_PAGE');row.page=page;if(row.label==='normal')row.lateTransport=registerA119LateReadTransport(page,plan.a119LateResponseGate);row.lateDiagnostics=registerA119LateReadDiagnostics(page,{onRecord:diagnostic=>emit({kind:'A119_LATE_READ',runId:plan.runId,caseLabel:row.label,diagnostic:publicA119LateReadDiagnostic(diagnostic)}),onFailure:()=>mark(plan.outcome,'receiptUnknown')});await row.http.attach(page);return page;},
  async login(page,username,role,kind){const row=requireActive();assert(page===row.page);try{return await row.manualRuntime.login(page,username,role==='系统管理员'?'ADMIN':role,kind);}catch(error){mark(plan.outcome,'clientUnknown');throw error;}},
  identity:(page,selector)=>{const row=requireActive();assert(page===row.page);return row.manualRuntime.identity(page,selector);},
  async opaqueOwnership(op,input){
   if(op==='bind-browser-session'){const row=requireActive();assert(input.context===row.page?.context());const handle=await row.manualRuntime.opaqueOwnership(op,input);assert(!row.handle&&handle&&typeof handle==='object','A119_SINGLE_CASE_HANDLE');row.handle=handle;handles.set(handle,row);return handle;}
   if(op==='cleanup.close-owned-browser-contexts')return closeCase(requireActive());
   assert(['request-with-session','cleanup.request-with-session'].includes(op),'A119_OPAQUE_OPERATION');const row=handles.get(input.sessionHandle);assert(row&&row===activeCase,'A119_HANDLE_FOREIGN');
   const method=Object.getOwnPropertyDescriptor(input.options??{},'method');assert(!method?.get&&!method?.set,'A119_METHOD_GETTER');const verb=method?.value??'GET';
   if(input.pathname==='/api/system/logout'&&verb==='POST')return logout(row,input);
   assertA119OutcomeClean(plan,{allowHttpPending:verb==='GET'});
   if(input.pathname==='/api/sales-orders/draft'&&verb==='POST'){assert(row.label==='normal');return row.http.opaqueOrder(()=>row.manualRuntime.opaqueOwnership(op,input));}
   const productCode='A119-SALE-'+plan.runId.toUpperCase();
   if(verb==='POST'&&(input.pathname==='/api/master-data/product'||input.pathname==='/api/master-data/product/'+productCode+'/audit')){assert(row.label==='normal');return row.http.opaqueFixture(input.pathname.endsWith('/audit')?'AUDIT_MASTER_DATA':'CREATE_MASTER_DATA',()=>row.manualRuntime.opaqueOwnership(op,input));}
   if(input.pathname.startsWith('/api/lists/product-master-list'))assert(row.label==='normal'&&input.pathname==='/api/lists/product-master-list?keyword='+productCode+'&page=1&pageSize=200&scope=current','A119_PRODUCT_EXACT_READ');
   assert(verb==='GET','A119_WRITE_SCOPE');return row.manualRuntime.opaqueOwnership(op,input);
  },
  async recordClientCloseOutcome(receipt){const row=requireActive();const valid=receipt&&receipt.clientsClosed===true&&receipt.directClosed===true&&receipt.runtimeClosed===true&&Array.isArray(receipt.errors)&&receipt.errors.length===0;const errors=Array.isArray(receipt?.errors)?Math.min(100,receipt.errors.length):1;row.clientClose={clientsClosed:valid,directClosed:receipt?.directClosed===true,runtimeClosed:receipt?.runtimeClosed===true,errorCount:errors};if(!valid){mark(plan.outcome,'clientUnknown');row.closeErrors=Math.max(1,row.closeErrors,errors);}await clientEvent(row,'CLOSE',valid,errors);},
  assertOriginalCoverage(){assert.equal(caseCount,expectedCases);assert.equal(activeCase,null);for(const row of cases.values()){assert(row.loginObserved&&row.normalLogout&&row.clientClose?.clientsClosed&&row.runtimeClosed&&row.closeErrors===0&&row.fenceClosed,'A119_CASE_CLOSURE_REQUIRED');}assertA119OutcomeClean(plan);for(const row of cases.values()){const h=row.http.publicOutcome();assert.equal(h.completed,row.label==='normal'?5:1);assert.equal(h.rejected,0);}}
 };
 async function openCaseFixture({label,accountPlan}){
  assertA119OutcomeClean(plan);assert(caseLabels.includes(label)&&!cases.has(label)&&!activeCase&&!closingPromise,'A119_CASE_SINGLE_USE');assert.equal(label,caseLabels[caseCount]);
  await assertScope();assertA119RedisOwnerAbsent({plan,io,runtime,username:'admin'});const actor=plan.caseActors[label];assert(actor&&actor.roleCode==='ADMIN'&&actor.accountSetCode==='BLD-TEST');assert(actor.username==='r_a119_'+label+'_'+plan.runId,'A119_CASE_ACTOR_NAMESPACE');
  const row={label,actor,accountPlan,loginObserved:false,normalLogout:false,runtimeClosed:false,closeErrors:0,fenceClosed:false};activeCase=row;cases.set(label,row);caseCount++;actorProof(actor);
  row.http=createA119HttpOutcome({plan,caseLabel:label,emit});let oldOrder;
  const onLoginWaitReady=createOwnedAgentLogin({plan,caseLabel:label,nativeOwner:{assertCaseActorReady},signal,beforeLogin:assertScope,timeoutMs:120000,onPublicReceipt:async r=>{assert(r?.kind==='AGENT_UI_DOM_CHECK'&&r.caseLabel===label&&['NOT_STARTED','INITIAL_READY','AFTER_BINDING','BEFORE_PASSWORD_FILL','AFTER_PASSWORD_FILL','BEFORE_SUBMIT'].includes(r.phase)&&['ready','refused'].includes(r.status));assert(r.code===null||(typeof r.code==='string'&&/^AGENT_LOGIN_[A-Z_]{1,70}$/.test(r.code)));const diagnostic=r.diagnostic===null?null:publicDomDiagnostic(r.diagnostic);assert(r.diagnostic===null||diagnostic);await emit({kind:'A119_LOGIN_DOM',runId:plan.runId,caseLabel:label,phase:r.phase,status:r.status,code:r.code,diagnostic});}});
  const manualRuntime=createManualBrowserRuntime({chromium,apiOrigin:target.apiOrigin,frontendOrigin:target.frontendOrigin,actors:{admin:actor},signal,approvedFutureScope:true,operator:'codex',onLoginWaitReady,timeoutMs:120000,requestAllowlist:label==='normal'?[{method:'POST',path:'/api/sales-orders/draft'},{method:'POST',path:'/api/master-data/product'},{method:'POST',path:'/api/master-data/product/A119-SALE-'+plan.runId.toUpperCase()+'/audit'}]:[],verifyOwnedRequestAllowance:async value=>oldOrder?.allows(value)===true,
   onPublicReceipt:async receipt=>{if(receipt.kind==='AGENT_UI_LOGIN'){assert(!row.loginObserved&&receipt.status===200&&receipt.bodyFinished===true&&receipt.operator==='codex'&&receipt.sessionIdentity?.username===actor.username&&receipt.sessionIdentity?.roleCode===actor.roleCode&&receipt.sessionIdentity?.accountSetId===actor.accountSetId&&receipt.sessionIdentity?.accountSetCode===actor.accountSetCode,'A119_OBSERVED_LOGIN_REQUIRED');assert(/^context-[1-9][0-9]*$/.test(receipt.contextTrack)&&receipt.actorUserId===actor.userId&&receipt.actorUserIdSource==='OWNER_SQL_PIN'&&receipt.userIdVerifiedBySession===false,'A119_LOGIN_OWNER_PROOF');row.loginObserved=true;row.contextTrack=receipt.contextTrack;await clientEvent(row,'LOGIN',true,0,{contextTrack:receipt.contextTrack,status:200,bodyFinished:true,username:receipt.sessionIdentity.username,roleCode:receipt.sessionIdentity.roleCode,accountSetId:receipt.sessionIdentity.accountSetId,accountSetCode:receipt.sessionIdentity.accountSetCode,actorUserId:receipt.actorUserId,actorUserIdSource:'OWNER_SQL_PIN',userIdVerifiedBySession:false});}else if(receipt.kind==='CONTEXT_CLOSED'){assert(receipt.contextTrack===row.contextTrack,'A119_CONTEXT_TRACK');row.sessionContextClosed=true;}else if(receipt.kind==='BROWSER_CLEANUP'&&(receipt.resourcesRemaining!==0||receipt.errors?.length)){mark(plan.outcome,'clientUnknown');}}});row.manualRuntime=manualRuntime;
    const id=lit(actor.userId)+'::uuid',name=lit(actor.username);
    const linksSql=`SELECT json_build_object('roles',(SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY role_id),'[]'::jsonb) FROM public.sys_user_role r WHERE user_id=${id}),'grants',(SELECT COALESCE(jsonb_agg(to_jsonb(g) ORDER BY id),'[]'::jsonb) FROM public.sys_user_account_set g WHERE user_id=${id}))`;
    const originalLinks=JSON.parse(sqlSync(linksSql));assert.equal(originalLinks.roles.length,1);assert.equal(originalLinks.grants.length,1);assert.equal(originalLinks.grants[0].account_set_id,actor.accountSetId);


  const assertFixtureCleanupReady=()=>{assert(row.normalLogout&&row.clientClose?.clientsClosed&&row.runtimeClosed&&row.closeErrors===0&&row.fenceClosed,'A119_FIRST_FIXTURE_CLEANUP_REFUSED');assertA119OutcomeClean(plan);};
  if(label==='normal')oldOrder=createA119OwnedOldOrder({plan,actor,sql:sqlSync,persist,allowRead:value=>manualRuntime.appendOwnedRequestAllowance(value),assertCleanupReady:assertFixtureCleanupReady});
  let cleanupPromise,cleanupPhase='CLIENTS';
  return {prepareOldOrder:request=>{assert(oldOrder,'A119_NORMAL_OLD_ORDER_ONLY');return oldOrder.prepare(request);},userId:actor.userId,username:actor.username,roleCode:'ADMIN',expectedRole:'系统管理员',
   openRequestFence:()=>fence(row,'OPEN'),closeAndDrainRequestFence:()=>fence(row,'CLOSE_AND_DRAIN'),
   cleanup(){if(cleanupPromise)return cleanupPromise;cleanupPromise=(async()=>{
    const closed=await closeCase(row);assert.equal(closed.resourcesRemaining,0);assert.equal(closed.errors.length,0);
    await fence(row,'CLOSE_AND_DRAIN');await assertScope();await row.http.drain();
    assert(row.normalLogout&&row.clientClose?.clientsClosed&&row.runtimeClosed&&row.closeErrors===0&&row.fenceClosed,'A119_FIRST_FIXTURE_CLEANUP_REFUSED');assertA119OutcomeClean(plan);
    for(let pass=0;pass<2;pass++){assertA119RedisOwnerAbsent({plan,io,runtime,username:actor.username});assertA119RedisOwnerAbsent({plan,io,runtime,username:'admin'});}
    if(oldOrder){cleanupPhase='OWNED_ORDER';await oldOrder.cleanup();cleanupPhase='OWNED_PRODUCT';await oldOrder.cleanupProduct();}
        cleanupPhase='GRANT_READ';const links=JSON.parse(sqlSync(linksSql));
        assert(Array.isArray(links.grants)&&links.grants.length<=2,'A119_EXTRA_GRANTS');
        const additional=links.grants.filter(g=>g.id!==originalLinks.grants[0].id);assert(additional.length<=1,'A119_EXTRA_GRANTS');
        let ownedAccount=null;
        if(additional.length){const g=additional[0];assert(typeof g.account_set_id==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(g.account_set_id),'A119_OWNED_GRANT_ACCOUNT');
          ownedAccount=JSON.parse(sqlSync(`SELECT json_build_object('id',a.id::text,'code',a.code,'schema',a.schema_name,'auditCount',(SELECT count(*) FROM public.sys_operation_log l WHERE l.action_code='CREATE_ACCOUNT_SET' AND l.target_id=a.id AND l.operated_by=${id} AND l.actor_username=${name} AND l.success)) FROM public.sys_account_set a WHERE a.id=${lit(g.account_set_id)}::uuid`));}
        cleanupPhase='GRANT_CHECK';validateOwnedAccountGrants({runId:plan.runId,caseLabel:label,actor,accountPlan,originalLinks,links,ownedAccount});
        cleanupPhase='ACTOR_CAS';
        // Exact owned identity only. RESTRICT/FK failures retain the actor and
        // prevent the leaf's tenant/schema deletion; there is no CASCADE.
        const receipt=JSON.parse(sqlSync(`BEGIN; SET LOCAL lock_timeout='5s'; LOCK TABLE public.sys_user,public.sys_user_role,public.sys_user_account_set,public.sys_session_account_scope,public.sys_operation_log IN SHARE ROW EXCLUSIVE MODE;
          DO $owned$ BEGIN IF NOT EXISTS(SELECT 1 FROM public.sys_user WHERE id=${id} AND username=${name} AND created_by=id AND updated_by=id AND session_generation=${actor.generation} AND enabled AND active_session_token IS NULL AND active_session_started_at IS NULL) THEN RAISE EXCEPTION 'A119_ACTOR_CHANGED'; END IF;
          IF (${linksSql})::jsonb IS DISTINCT FROM ${lit(JSON.stringify(links))}::jsonb THEN RAISE EXCEPTION 'A119_ACTOR_LINK_CAS'; END IF;
          IF EXISTS(SELECT 1 FROM public.sys_session_account_scope WHERE user_id=${id}) OR EXISTS(SELECT 1 FROM public.sys_operation_log WHERE operated_by=${id} AND (actor_username IS DISTINCT FROM ${name} OR action_code NOT IN ('LOGIN','LOGOUT','CREATE_ACCOUNT_SET','SWITCH_ACCOUNT_SET'))) THEN RAISE EXCEPTION 'A119_FOREIGN_OR_LIVE_ACTOR_DEPENDENCY'; END IF; END $owned$;
          DELETE FROM public.sys_operation_log WHERE operated_by=${id} AND actor_username=${name};
          DELETE FROM public.sys_user_account_set WHERE user_id=${id}; DELETE FROM public.sys_user_role WHERE user_id=${id}; DELETE FROM public.sys_user WHERE id=${id} AND username=${name}; COMMIT;
          SELECT json_build_object('closed',NOT EXISTS(SELECT 1 FROM public.sys_user WHERE id=${id}),'actorId',${lit(actor.userId)});`));
        assert.equal(receipt.closed,true);assert.equal(receipt.actorId,actor.userId);
    cleanupPhase='COMPLETE';await emit({kind:'A119_FIXTURE_CLEANUP',runId:plan.runId,caseLabel:label,phase:cleanupPhase,status:'COMPLETE',grantRejected:false});activeCase=null;return receipt;
   })().catch(async error=>{mark(plan.outcome,'retainRequired');try{await emit({kind:'A119_FIXTURE_CLEANUP',runId:plan.runId,caseLabel:label,phase:cleanupPhase,status:'FAILED',grantRejected:projectOwnedAccountGrantFailure(error)!==null});}catch{mark(plan.outcome,'receiptUnknown');}throw error;});return cleanupPromise;}
  };
 }
 const cleanOutcome=()=>!plan.outcome.sqlUnknown&&!plan.outcome.sqlPending&&!plan.outcome.httpUnknown&&!plan.outcome.httpPending&&!plan.outcome.clientUnknown&&!plan.outcome.receiptUnknown&&!plan.outcome.retainRequired;
 const publicOutcome=()=>({...Object.fromEntries(['sqlUnknown','sqlPending','httpUnknown','httpPending','clientUnknown','receiptUnknown','retainRequired'].map(k=>[k,plan.outcome[k]])),cases:[...cases.values()].map(row=>({caseLabel:row.label,loginObserved:row.loginObserved,normalLogout:row.normalLogout,clientsClosed:row.clientClose?.clientsClosed===true&&row.runtimeClosed&&row.closeErrors===0,closeErrors:Math.min(100,row.closeErrors),http:row.http?.publicOutcome()??null})),clientsClosed:cases.size===expectedCases&&closedSummary?.resourcesRemaining===0&&closedSummary.errors.length===0&&cleanOutcome()});
 const closeClients=()=>{if(closingPromise)return closingPromise;closingPromise=(async()=>{const errors=[];for(const row of cases.values()){try{const r=await closeCase(row);if(r.resourcesRemaining||r.errors.length||!row.clientClose?.clientsClosed)errors.push({code:'A119_CLIENT_CLOSE_UNKNOWN'});}catch{mark(plan.outcome,'clientUnknown');errors.push({code:'A119_CLIENT_CLOSE_UNKNOWN'});}}closedSummary={resourcesRemaining:[...cases.values()].filter(r=>!r.runtimeClosed).length,errors};return structuredClone(closedSummary);})();return closingPromise;};
 const owner={task:'A119_UI',mode:plan.mode,caseLabels,runId:plan.runId,target,evidenceRoot:plan.evidenceRoot,manual,assertScope,sqlSync,openCaseFixture,assertCaseActorReady};
 return Object.freeze({owner,run:()=>runPreparedA119(owner),closeClients,drained:async()=>!!closedSummary&&cases.size===expectedCases&&closedSummary.resourcesRemaining===0&&closedSummary.errors.length===0&&cleanOutcome()&&[...cases.values()].every(r=>r.normalLogout&&r.clientClose?.clientsClosed&&r.runtimeClosed&&r.closeErrors===0),publicOutcome});
}
