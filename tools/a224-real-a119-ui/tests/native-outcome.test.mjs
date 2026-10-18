import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {EventEmitter} from 'node:events';
import {createRuntime,concreteNativeIO,assertA119OutcomeClean} from '../stage/scripts/local-runtime.mjs';

// Load the production owner body with explicit dependency substitutes. No real
// browser, shell, database, credential file or business leaf is executed.
const source=await readFile(new URL('../stage/scripts/a119-native-owner.mjs',import.meta.url),'utf8');
function ownerModule(overrides={}){
 const deps={assert,createHash,assertA119OutcomeClean,
  createA119OwnedOldOrder:()=>({allows:()=>true,cleanup:async()=>{},prepare:async()=>({})}),
  createManualBrowserRuntime:()=>{throw Error('FAKE_RUNTIME_REQUIRED');},
  fenceA136NativeActor:async({action})=>({state:action==='OPEN'?'OPEN':'CLOSED',activeCount:0,bodyFinished:true}),
  runPreparedA119:async()=>{throw Error('BUSINESS_LEAF_NOT_RUN');},assertA119RedisOwnerAbsent:()=>{},
  createOwnedAgentLogin:()=>async()=>({operator:'codex',method:'normal-ui-password',submitted:true}),
  publicDomDiagnostic:()=>null,...overrides};
 return new Function(...Object.keys(deps),source.replace(/^import .*;\n/gm,'').replace(/^export /gm,'')+'\nreturn {createA119NativeOwner,createA119HttpOutcome};')(...Object.values(deps));
}
const outcome=()=>({sqlUnknown:false,sqlPending:false,httpUnknown:false,httpPending:0,clientUnknown:false,receiptUnknown:false,retainRequired:false});
const runId='02a626b321de4470bc8be14029a14be3';
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
class FakePage extends EventEmitter{
 constructor(){super();this.ctx=new EventEmitter();this.routeHandler=null;this.continued=0;this.aborted=0;}
 context(){return this.ctx;}
 async route(matcher,handler){this.matcher=matcher;this.routeHandler=handler;}
 async post(path='/api/system/account-sets'){
  const request={url:()=>`http://127.0.0.1:15276${path}`,method:()=> 'POST',postData:()=>{throw Error('PRIVATE_BODY_READ');}};
  assert(this.matcher(new URL(request.url())));
  await this.routeHandler({continue:async()=>{this.continued++;},abort:async()=>{this.aborted++;}},request);
  return request;
 }
 response(request,{status=200,finished=Promise.resolve(null)}={}){
  this.emit('response',{request:()=>request,status:()=>status,finished:()=>finished,
   text:()=>{throw Error('PRIVATE_RESPONSE_READ');},body:()=>{throw Error('PRIVATE_BODY_READ');}});
 }
}
function httpHarness(label='normal'){
 const plan={task:'A119_UI',runId,outcome:outcome(),scope:{frontendOrigin:'http://127.0.0.1:15276'}};
 const receipts=[];const {createA119HttpOutcome}=ownerModule();
 const http=createA119HttpOutcome({plan,caseLabel:label,emit:async r=>receipts.push(r)});
 return {plan,http,receipts,page:new FakePage()};
}
test('HTTP pending remains until complete body; diagnostics never read body or credentials',async()=>{
 const h=httpHarness();await h.http.attach(h.page);const request=await h.page.post();
 const done=deferred();h.page.response(request,{finished:done.promise});
 assert.equal(h.plan.outcome.httpPending,1);assert.throws(()=>assertA119OutcomeClean(h.plan),/A119_OUTCOME_RETAIN/);
 assert.doesNotThrow(()=>assertA119OutcomeClean(h.plan,{allowHttpPending:true}));
 done.resolve(null);await h.http.drain();assert.equal(h.plan.outcome.httpPending,0);
 assert.equal(h.http.publicOutcome().completed,1);assert.equal(h.http.publicOutcome().unknown,false);
 assert.deepEqual(Object.keys(h.receipts[1]).sort(),['bodyFinished','caseLabel','kind','operation','phase','runId','status']);
});
test('request failure is sticky and aborts every later business dispatch',async()=>{
 const h=httpHarness();await h.http.attach(h.page);const request=await h.page.post();h.page.emit('requestfailed',request);await tick();
 assert.equal(h.plan.outcome.httpUnknown,true);assert.equal(h.plan.outcome.retainRequired,true);
 await h.page.post('/api/system/account-sets/current');assert.equal(h.page.continued,1);assert.equal(h.page.aborted,1);
 h.page.response(request);await h.http.drain();assert.equal(h.plan.outcome.httpUnknown,true);
});
test('page loss and incomplete body independently retain without an automatic retry',async()=>{
 for(const mode of ['page-close','body-error']){
  const h=httpHarness();await h.http.attach(h.page);const request=await h.page.post();
  if(mode==='page-close')h.page.emit('close');else h.page.response(request,{finished:Promise.resolve(new Error('PRIVATE_MESSAGE'))});
  await h.http.drain();assert.equal(h.plan.outcome.httpUnknown,true);assert.equal(h.page.continued,1);
  assert(!JSON.stringify(h.receipts).includes('PRIVATE_MESSAGE'));
 }
});
test('known complete rejection is distinct from unknown and cannot masquerade as accepted',async()=>{
 const h=httpHarness();await h.http.attach(h.page);const request=await h.page.post();h.page.response(request,{status:403});await h.http.drain();
 assert.equal(h.http.publicOutcome().unknown,false);assert.equal(h.http.publicOutcome().rejected,1);
 assert.equal(h.receipts.at(-1).status,403);assert.equal(h.receipts.at(-1).bodyFinished,true);
});
test('per-case POST budgets reject duplicates and the fault case cannot switch',async()=>{
 const h=httpHarness('fault');await h.http.attach(h.page);const request=await h.page.post();h.page.response(request);await h.http.drain();
 await h.page.post('/api/system/account-sets/current');assert.equal(h.page.continued,1);assert.equal(h.page.aborted,1);
 await assert.rejects(h.http.opaqueOrder(async()=>({status:201,bodyFinished:true})),/A119_OUTCOME_RETAIN/);
});
test('opaque order writes require complete response; API failure remains sticky',async()=>{
 const h=httpHarness();await assert.rejects(h.http.opaqueOrder(async()=>{throw Error('PRIVATE_API_MESSAGE');}));
 assert.equal(h.plan.outcome.httpUnknown,true);assert.equal(h.http.publicOutcome().attempts.CREATE_OLD_ORDER,1);
 assert(!JSON.stringify(h.receipts).includes('PRIVATE_API_MESSAGE'));
});

function ownerHarness({sinkFailure=false}={}){
 const mutations=[],receipts=[],runtimes=[];
 const actors=Object.fromEntries(['normal','fault'].map((label,i)=>[label,{userId:`00000000-0000-0000-0000-00000000000${i+2}`,username:`r_a119_${label}_${runId}`,roleCode:'ADMIN',accountSetId:'00000000-0000-0000-0000-000000000001',accountSetCode:'BLD-TEST',generation:0}]));
 const plan={task:'A119_UI',runId,caseActors:actors,outcome:outcome(),pg:{database:'jdy_erp',user:'jdy'},
  scope:{apiOrigin:'http://127.0.0.1:18276',frontendOrigin:'http://127.0.0.1:15276'},privateOwnerCapability:'fake-only',
  agentAuthorization:{operator:'codex',normalUiLogin:true,originalForms:true,task:'A119_UI',runId,maxLogins:2}};
 const links=actor=>({roles:[{role_id:'admin'}],grants:[{id:'grant-'+actor.userId,account_set_id:actor.accountSetId}]});
 const io={persist:async r=>{receipts.push(r);},observeExactProxy:async()=>{},assertContainersSync:()=>{},registerFrozenStatement:()=>{},
  sqlSync:(_cid,sql)=>{
   const actor=Object.values(actors).find(a=>sql.includes(a.userId));assert(actor,'FAKE_SQL_ACTOR');
   if(sql.startsWith('SELECT json_build_object(\'userId\''))return JSON.stringify({...actor,enabled:true,selfOwned:true});
   if(sql.startsWith('SELECT json_build_object(\'roles\''))return JSON.stringify(links(actor));
   if(sql.startsWith('BEGIN;')){mutations.push('actor-delete');return JSON.stringify({closed:true,actorId:actor.userId});}
   throw Error('UNEXPECTED_FAKE_SQL');
  }};
 const createManualBrowserRuntime=options=>{
  const actor=options.actors.admin,page=new FakePage(),context=page.context();let logoutCount=0,closeCount=0;
  const runtime={options,page,get logoutCount(){return logoutCount;},get closeCount(){return closeCount;},
   boundPage:async()=>page,
   login:async()=>{await options.onLoginWaitReady({});await options.onPublicReceipt({kind:'AGENT_UI_LOGIN',operator:'codex',status:200,bodyFinished:true,contextTrack:'context-1',sessionIdentity:{username:actor.username,roleCode:actor.roleCode,accountSetId:actor.accountSetId,accountSetCode:actor.accountSetCode},actorUserId:actor.userId,actorUserIdSource:'OWNER_SQL_PIN',userIdVerifiedBySession:false});},
   identity:async()=>actor,appendOwnedRequestAllowance:async()=>{},
   opaqueOwnership:async(op,input)=>{if(op==='bind-browser-session')return {};
    if(input.pathname==='/api/system/logout'){logoutCount++;await options.onPublicReceipt({kind:'CONTEXT_CLOSED',contextTrack:'context-1'});return {status:200,bodyFinished:true};}
    if(input.pathname==='/api/sales-orders/draft')return {status:201,bodyFinished:true,text:'{}'};
    return {status:200,bodyFinished:true,text:'{}'};
   },
   closeContexts:async()=>{closeCount++;await options.onPublicReceipt({kind:'BROWSER_CLEANUP',resourcesRemaining:0,errors:[]});return {resourcesRemaining:0,errors:[]};}};
  runtimes.push(runtime);return runtime;
 };
 const mod=ownerModule({createManualBrowserRuntime,createOwnedAgentLogin:({nativeOwner,caseLabel})=>async()=>{const proof=await nativeOwner.assertCaseActorReady(caseLabel);assert.deepEqual(proof,{task:'A119_UI',runId,caseLabel,...actors[caseLabel]});return {operator:'codex',method:'normal-ui-password',submitted:true};},createA119OwnedOldOrder:()=>({allows:()=>true,cleanup:async()=>mutations.push('old-order-delete'),prepare:async()=>({})})});
 const facade=mod.createA119NativeOwner({plan,io,runtime:{state:{containers:[{role:'pg',id:'a'.repeat(64)}]},assertCurrentIdentity:async()=>{}},backend:{observeBackendContainer:async()=>({id:'b'.repeat(64),startedAt:'fake-start'})},chromium:{},onPublicReceipt:async()=>{if(sinkFailure)throw Error('PRIVATE_SINK_MESSAGE');}});
 async function open(label='normal'){
  const fixture=await facade.owner.openCaseFixture({label,accountPlan:{code:'fake-owned',schemaName:'fake_owned'}});
  const manual=facade.owner.manual;await fixture.openRequestFence();const page=await manual.boundPage({username:actors[label].username});await manual.login(page,actors[label].username,'系统管理员','initial-login');const handle=await manual.opaqueOwnership('bind-browser-session',{context:page.context(),actor:actors[label]});
  return {fixture,manual,page,handle,label};
 }
 async function complete(c){
  if(c.label==='normal')await c.manual.opaqueOwnership('request-with-session',{sessionHandle:c.handle,pathname:'/api/sales-orders/draft',options:{method:'POST'}});
  let request=await c.page.post();c.page.response(request);await tick();
  if(c.label==='normal'){request=await c.page.post('/api/system/account-sets/current');c.page.response(request);await tick();}
  const logoutInput={sessionHandle:c.handle,pathname:'/api/system/logout',options:{method:'POST'}};
  await c.manual.opaqueOwnership('cleanup.request-with-session',logoutInput);await c.manual.opaqueOwnership('cleanup.request-with-session',logoutInput);
  await c.manual.opaqueOwnership('cleanup.close-owned-browser-contexts',{});
  await c.manual.recordClientCloseOutcome({clientsClosed:true,directClosed:true,runtimeClosed:true,errors:[]});
  await c.fixture.closeAndDrainRequestFence();await c.fixture.cleanup();
 }
 return {plan,facade,receipts,mutations,runtimes,open,complete};
}
test('two owned cases retain distinct handles and cached normal logout with exact public identity',async()=>{
 const h=ownerHarness();await h.complete(await h.open('normal'));await h.complete(await h.open('fault'));
 h.facade.owner.manual.assertOriginalCoverage();await h.facade.closeClients();assert.equal(await h.facade.drained(),true);
 assert.deepEqual(h.runtimes.map(r=>r.logoutCount),[1,1]);assert.deepEqual(h.runtimes.map(r=>r.closeCount),[1,1]);
 const login=h.receipts.filter(r=>r.phase==='LOGIN'),logout=h.receipts.filter(r=>r.phase==='NORMAL_LOGOUT');
 assert.equal(login.length,2);assert.equal(logout.length,2);assert.notEqual(login[0].actorUserId,login[1].actorUserId);
 assert(login.every(r=>r.status===200&&r.bodyFinished&&r.actorUserIdSource==='OWNER_SQL_PIN'&&r.userIdVerifiedBySession===false));
 assert(logout.every(r=>r.contextClosed&&r.ownedHandleVerified&&r.authenticated===false));
 assert.equal(h.facade.publicOutcome().clientsClosed,true);
});
test('FIRST fixture cleanup is blocked by session close failure before any old-order or actor deletion',async()=>{
 const h=ownerHarness(),c=await h.open();
 await c.manual.opaqueOwnership('cleanup.request-with-session',{sessionHandle:c.handle,pathname:'/api/system/logout',options:{method:'POST'}});
 await c.manual.opaqueOwnership('cleanup.close-owned-browser-contexts',{});
 await c.manual.recordClientCloseOutcome({clientsClosed:false,directClosed:false,runtimeClosed:true,errors:[{code:'PRIVATE_FAKE_ERROR'}]});
 await assert.rejects(c.fixture.cleanup(),/A119_FIRST_FIXTURE_CLEANUP_REFUSED/);assert.deepEqual(h.mutations,[]);
 assert.equal(h.plan.outcome.clientUnknown,true);assert.equal(await h.facade.drained(),false);
 assert(!JSON.stringify(h.receipts).includes('PRIVATE_FAKE_ERROR'));
});
test('HTTP unknown at first cleanup survives later normal logout and safe client closure',async()=>{
 const h=ownerHarness(),c=await h.open();const request=await c.page.post();c.page.emit('requestfailed',request);await tick();
 await c.manual.opaqueOwnership('cleanup.request-with-session',{sessionHandle:c.handle,pathname:'/api/system/logout',options:{method:'POST'}});
 await c.manual.opaqueOwnership('cleanup.close-owned-browser-contexts',{});
 await c.manual.recordClientCloseOutcome({clientsClosed:true,directClosed:true,runtimeClosed:true,errors:[]});
 await assert.rejects(c.fixture.cleanup(),/A119_OUTCOME_RETAIN/);assert.deepEqual(h.mutations,[]);assert.equal(h.runtimes[0].logoutCount,1);
 await assert.rejects(h.facade.owner.openCaseFixture({label:'fault',accountPlan:{}}),/A119_OUTCOME_RETAIN/);
});
test('public receipt rejection sticks before first cleanup and never exposes private exception',async()=>{
 const h=ownerHarness({sinkFailure:true});await assert.rejects(h.open(),/A119_PUBLIC_RECEIPT_UNKNOWN/);
 assert.equal(h.plan.outcome.receiptUnknown,true);assert.equal(h.plan.outcome.retainRequired,true);assert.deepEqual(h.mutations,[]);
 await h.facade.closeClients();assert.equal(await h.facade.drained(),false);
 assert(!JSON.stringify(h.facade.publicOutcome()).includes('PRIVATE_SINK_MESSAGE'));
});

function runtimePlan(){return {task:'A119_UI',runId,outcome:outcome(),approvedDriver:true,admission:{approved:true,source:'A119_UI',futureApprovalId:'fake',userCount:2,approvedUserLimit:2},docker:{socket:'unix:///fake.sock',daemonId:'fake-daemon'},containers:[{image:'sha256:'+'a'.repeat(64),ports:[{host:'127.0.0.1',port:54276}]},{image:'sha256:'+'b'.repeat(64),ports:[{host:'127.0.0.1',port:63276}]}],volumes:[{},{}],network:{name:'fake-net'},backend:{jdk21:'/fake/java',jarSha256:'a'.repeat(64),sourceIsolated:true,noFormalWrites:true,port:18276},runDir:'/private/tmp/fake-a119',ports:{pg:54276,redis:63276,backend:18276,frontend:15276}};}
function substrateHarness({persistFailure=false,absenceFailure=false}={}){
 const plan=runtimePlan(),commands=[],absent=[];
 const io={persist:async()=>{if(persistFailure)throw Error('FAKE_PERSIST');},backendPhaseEvidence:async()=>({current:null,pending:false,unknown:false}),daemonIdentity:async()=>plan.docker.daemonId,
  exactContainer:()=>true,matchesAllocation:()=>true,inspect:async(kind,id)=>kind==='container'?{...container,running:!stopped}:({id}),
  command:async(_exe,args)=>{commands.push(args);if(args.includes('stop'))stopped=true;return {closed:true,timedOut:false,code:0,out:''};},
  assertExactResourceAbsent:async(kind,id)=>{absent.push({kind,id});if(absenceFailure)throw Error('FAKE_ABSENCE_UNKNOWN');},fixedPortEmpty:async()=>true};
 let stopped=false;const container={id:'a'.repeat(64),role:'pg',running:true,startedAt:'fake-start',networkMode:'net',networks:[{name:'fake-net',id:'net'}]};
 const runtime=createRuntime(plan,io);Object.assign(runtime.state,{containers:[container],volumes:[{id:'owned-volume'}],network:{id:'net'},clientsDrained:true});
 return {plan,runtime,commands,absent};
}
test('shared outcome added after runtime shallow copy blocks FIRST destructive cleanup for every flag',async()=>{
 for(const key of ['sqlUnknown','sqlPending','httpUnknown','httpPending','clientUnknown','receiptUnknown','retainRequired']){
  const h=substrateHarness();h.plan.outcome[key]=key==='httpPending'?1:true;
  await assert.rejects(h.runtime.cleanup(),/A119_OUTCOME_RETAIN/);assert.equal(h.commands.length,0,key);
 }
});
test('cleanup requires exact resource/port absence and never retries after receipt failure',async()=>{
 const h=substrateHarness();const receipt=await h.runtime.cleanup();assert.equal(receipt.closed,true);assert.equal(h.absent.length,3);
 const failure=substrateHarness({persistFailure:true});const first=failure.runtime.cleanup();await assert.rejects(first,/FAKE_PERSIST/);
 const count=failure.commands.length;assert.equal(failure.runtime.cleanup(),first);await assert.rejects(first);assert.equal(failure.commands.length,count);
 assert.equal(failure.runtime.state.cleanupComplete,false);assert.equal(failure.plan.outcome.receiptUnknown,true);
 const absent=substrateHarness({absenceFailure:true});await assert.rejects(absent.runtime.cleanup(),/FAKE_ABSENCE_UNKNOWN/);assert.equal(absent.runtime.state.cleanupComplete,false);
});
test('synchronous SQL marks pending at actual dispatch, sticks on timeout, and rejects later cleanup SQL',()=>{
 const plan=runtimePlan(),cid='c'.repeat(64),statement='BEGIN; SELECT 1; COMMIT;';let dispatched=0;
 plan.pg={user:'jdy',database:'jdy_erp'};plan.privateInitialEnv={POSTGRES_PASSWORD:'FAKE_ONLY'};plan.sqlStatements=[statement];
 plan.pgReadiness={cid,daemonId:plan.docker.daemonId,image:'sha256:'+'a'.repeat(64),startedAt:'fake-start',databaseProof:{database:'jdy_erp'}};
 const exec=(_exe,args,options)=>{if(args.includes('info'))return plan.docker.daemonId;
  if(args.includes('inspect'))return JSON.stringify([{Id:cid,State:{Running:true,StartedAt:'fake-start'},Image:plan.pgReadiness.image}]);
  if(args.includes('--env'))return JSON.stringify(plan.pgReadiness.databaseProof);
  assert.equal(options.input,statement);assert.equal(plan.outcome.sqlPending,true);dispatched++;throw Object.assign(Error('PRIVATE_SQL_TIMEOUT'),{code:'ETIMEDOUT'});};
 const io=concreteNativeIO(plan,async()=>{},exec);
 assert.throws(()=>io.sqlSync(cid,statement),/A119_SQL_OUTCOME_UNKNOWN/);assert.equal(plan.outcome.sqlUnknown,true);assert.equal(plan.outcome.sqlPending,true);
 assert.throws(()=>io.sqlSync(cid,statement),/A119_OUTCOME_RETAIN/);assert.equal(dispatched,1);
});
test('predispatch SQL scope refusal does not claim a submitted query',()=>{
 const plan=runtimePlan();plan.sqlStatements=[];const io=concreteNativeIO(plan,async()=>{},()=>{throw Error('MUST_NOT_EXEC');});
 assert.throws(()=>io.sqlSync('c'.repeat(64),'DELETE FROM anything'),/SQL_SCOPE_REFUSED/);assert.equal(plan.outcome.sqlPending,false);assert.equal(plan.outcome.sqlUnknown,false);
});
test('absence proof distinguishes exact missing resource from daemon or unrelated lookup failure',async()=>{
 const plan=runtimePlan();plan.sqlStatements=[];let message='Error: No such container: owned-cid';
 const io=concreteNativeIO(plan,async()=>{},(_exe,args)=>{if(args.includes('info'))return plan.docker.daemonId;throw Object.assign(Error('PRIVATE_ERROR'),{status:1,stderr:message});});
 assert.equal(await io.assertExactResourceAbsent('container','owned-cid'),true);
 message='dial unix fake: no such file or directory';await assert.rejects(io.assertExactResourceAbsent('container','owned-cid'),/A119_ABSENCE_UNKNOWN/);
 message='No such container: different-cid';await assert.rejects(io.assertExactResourceAbsent('container','owned-cid'),/A119_ABSENCE_UNKNOWN/);
});
test('all original native actor SQL and exact CAS/delete assertions remain byte-present',async()=>{
 const original=await readFile('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-unattended-contract-closure-20261014-01/entry/stage/scripts/a119-native-owner.mjs','utf8');
 const statements=[...original.matchAll(/sqlSync\(`([\s\S]*?)`\)/g)].map(m=>m[1]);
 assert.equal(statements.length,3);
 for(const statement of statements)assert(source.includes(statement),'ORIGINAL_SQL_CHANGED');
 const exact=original.slice(original.indexOf('        const links=JSON.parse(sqlSync(linksSql))'),original.indexOf('activeCase=null;return receipt;'));
 assert(source.includes(exact),'ORIGINAL_CAS_ASSERTIONS_CHANGED');
});
