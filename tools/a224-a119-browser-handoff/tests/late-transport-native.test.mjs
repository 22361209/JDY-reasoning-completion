import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {createHash} from 'node:crypto';
import {types} from 'node:util';
import {readFileSync,writeFileSync} from 'node:fs';

const nativeFile=new URL('../stage/scripts/a119-native-owner.mjs',import.meta.url);
const grantFile=new URL('../stage/scripts/owned-account-grant.mjs',import.meta.url);
const transportFile=new URL('../stage/project/scripts/helpers/a119-late-read-transport.mjs',import.meta.url);
const diagnosticFile=new URL('../stage/project/scripts/helpers/a119-late-read-diagnostics.mjs',import.meta.url);
const sources={native:readFileSync(nativeFile,'utf8'),grant:readFileSync(grantFile,'utf8'),transport:readFileSync(transportFile,'utf8'),diagnostic:readFileSync(diagnosticFile,'utf8')};
const sha=text=>createHash('sha256').update(text).digest('hex');
const out='/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-browser-handoff-20261019-0801/evidence';
const plain=value=>JSON.parse(JSON.stringify(value));
const runId='0123456789abcdef0123456789abcdef';
const actorId='11111111-1111-4111-8111-111111111111';
const baseId='00000000-0000-0000-0000-000000000001';
const targetId='33333333-3333-4333-8333-333333333333';
function data(){
 const actor=label=>({userId:label==='normal'?actorId:'88888888-8888-4888-8888-888888888888',username:'r_a119_'+label+'_'+runId,displayName:'A224 '+label,roleCode:'ADMIN',generation:0,accountSetId:baseId,accountSetCode:'BLD-TEST'});
 const caseId=runId.slice(0,16)+'_normal';
 const accountPlan={code:'A119-'+caseId.toUpperCase().replaceAll('_','-'),schemaName:'tenant_a119_'+caseId,name:'A119 隔离切换 '+caseId,environment:'A119 owned '+caseId};
 const baseline={id:'22222222-2222-4222-8222-222222222222',user_id:actorId,account_set_id:baseId,role_code:'ADMIN',is_default:true,enabled:true,created_at:'2026-10-19T00:00:00+00:00',updated_at:'2026-10-19T00:00:00+00:00',version:0,employee_code:null};
 const originalLinks={roles:[{user_id:actorId,role_id:'55555555-5555-4555-8555-555555555555'}],grants:[baseline]};
 const links=structuredClone(originalLinks);links.grants.push({...baseline,id:'66666666-6666-4666-8666-666666666666',account_set_id:targetId,is_default:false,version:1,updated_at:'2026-10-19T00:00:03.123456+00:00'});
 return {plan:{task:'A119_UI',runId,caseActors:{normal:actor('normal'),fault:actor('fault')},agentAuthorization:{operator:'codex',normalUiLogin:true,originalForms:true,task:'A119_UI',runId,maxLogins:2},scope:{apiOrigin:'http://127.0.0.1:18277',frontendOrigin:'http://127.0.0.1:15277'},pg:{user:'fake',database:'fake'},proxy:{fake:true},evidenceRoot:'fake-evidence',privateOwnerCapability:{fake:true},outcome:{sqlUnknown:false,sqlPending:false,httpUnknown:false,httpPending:0,clientUnknown:false,receiptUnknown:false,retainRequired:false}},accountPlan,originalLinks,links,ownedAccount:{id:targetId,code:accountPlan.code,schema:accountPlan.schemaName,auditCount:1}};
}
function latch(){let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};}
async function harness({gateFailed=false,diagnosticFailure=false,deferDiagnostics=false}={}){
 const fixture=data();
 const context=vm.createContext({URL,setTimeout,clearTimeout,structuredClone,performance});
 const inRealm=value=>vm.runInContext('JSON.parse('+JSON.stringify(JSON.stringify(value))+')',context);
 const input=inRealm(fixture),plan=input.plan;
 const trace=[],events=[],statements=[],registered=[];let linksReads=0,gateClosed=false;
 const diagnosticStarted=latch(),diagnosticPermit=latch(),gateOpens=[];
 const gateController={drained:()=>gateClosed,state:()=>({closed:gateClosed,failed:gateFailed}),close:async()=>{trace.push('fake-gate-close');gateClosed=true;if(gateFailed)throw new Error('FAKE_GATE_STICKY_FAILURE');return {closed:true,drained:true,failed:false};}};
 const gate={open:options=>{gateOpens.push(options);return gateController;},close:()=>gateController.close(),drained:()=>gateController.drained(),state:()=>gateController.state()};plan.a119LateResponseGate=gate;
 const pageContext={on(){}};const page={on(){},context:()=>pageContext,route:async()=>{}};
 let manualOptions;
 const assertClean=(p,{allowHttpPending=false}={})=>assert(!p.outcome.sqlUnknown&&!p.outcome.sqlPending&&!p.outcome.httpUnknown&&!p.outcome.clientUnknown&&!p.outcome.receiptUnknown&&!p.outcome.retainRequired&&(allowHttpPending||p.outcome.httpPending===0),'FAKE_OUTCOME_RETAIN');
 const fakeManual=options=>{manualOptions=options;return {
  boundPage:async()=>page,
  login:async()=>{trace.push('fake-login');await options.onPublicReceipt({kind:'AGENT_UI_LOGIN',status:200,bodyFinished:true,operator:'codex',contextTrack:'context-1',actorUserId:actorId,actorUserIdSource:'OWNER_SQL_PIN',userIdVerifiedBySession:false,sessionIdentity:{username:plan.caseActors.normal.username,roleCode:'ADMIN',accountSetId:baseId,accountSetCode:'BLD-TEST'}});},
  opaqueOwnership:async(op,request)=>{if(op==='bind-browser-session')return {fakeHandle:true};assert.equal(request.pathname,'/api/system/logout');trace.push('fake-logout');await options.onPublicReceipt({kind:'CONTEXT_CLOSED',contextTrack:'context-1'});return {status:200,bodyFinished:true};},
  closeContexts:async()=>{trace.push('fake-client-close');return {resourcesRemaining:0,errors:[]};},
  appendOwnedRequestAllowance(){throw new Error('UNEXPECTED_FAKE_ALLOWANCE');}
 };};
 const io={
  persist:async receipt=>{events.push(plain(receipt));if(receipt.kind==='A119_LATE_READ'){trace.push('diagnostic-publish-start');diagnosticStarted.resolve();if(deferDiagnostics)await diagnosticPermit.promise;if(diagnosticFailure)throw new Error('FAKE_DIAGNOSTIC_PUBLISH_FAILURE');trace.push('diagnostic-publish-complete');}},
  observeExactProxy:async()=>{trace.push('fake-proxy-observe');},
  assertContainersSync:containers=>assert.equal(containers.length,1),
  registerFrozenStatement:row=>{assert.equal(row.sha256,sha(row.statement));assert.equal(row.owner,'A119_UI');assert.equal(row.privateOwnerCapability,plan.privateOwnerCapability);registered.push(row.statement);},
  sqlSync:(id,statement)=>{assert.equal(id,'fake-pg-full-id');statements.push(statement);
   if(statement.startsWith("SELECT json_build_object('userId'")){trace.push('fake-actor-proof');return JSON.stringify({...plan.caseActors.normal,enabled:true,selfOwned:true});}
   if(statement.startsWith("SELECT json_build_object('roles'")){trace.push(linksReads===0?'fake-before-links':'fake-current-links');return JSON.stringify(linksReads++===0?input.originalLinks:input.links);}
   if(statement.startsWith("SELECT json_build_object('id'")){trace.push('fake-target-proof');return JSON.stringify(input.ownedAccount);}
   if(statement.startsWith('BEGIN; SET LOCAL')){trace.push('fake-actor-cas');return JSON.stringify({closed:true,actorId});}
   throw new Error('UNEXPECTED_FAKE_SQL');
  }
 };
 const runtime={state:{containers:[{role:'pg',id:'fake-pg-full-id'}]},assertCurrentIdentity:async()=>{trace.push('fake-runtime-identity');}};
 const backend={observeBackendContainer:async()=>{trace.push('fake-backend-observe');return {id:'fake-backend-full-id',startedAt:'fake-start'};}};
 const deps={
  'node:assert/strict':{default:assert},'node:crypto':{createHash},'node:util':{types},
  './a119-owned-old-order.mjs':{createA119OwnedOldOrder:({assertCleanupReady})=>({cleanup:async()=>{assertCleanupReady();trace.push('fake-owned-order-cleanup');},cleanupProduct:async()=>{assertCleanupReady();trace.push('fake-owned-product-cleanup');}})},
  './helpers/manual-browser-runtime.mjs':{createManualBrowserRuntime:fakeManual},
  './a136-native-http.mjs':{fenceA136NativeActor:async({action})=>{trace.push('fake-fence-'+action);return {activeCount:0,bodyFinished:true,state:action==='OPEN'?'OPEN':'CLOSED'};}},
  '../project/scripts/a119-account-set-switch-ui-regression.mjs':{runPreparedA119:()=>{throw new Error('LEAF_EXECUTION_FORBIDDEN');}},
  './a119-private-redis-proof.mjs':{assertA119RedisOwnerAbsent:()=>{trace.push('fake-redis-absence');}},
  './helpers/agent-ui-login.mjs':{createOwnedAgentLogin:()=>async()=>{throw new Error('AGENT_LOGIN_EXECUTION_FORBIDDEN');}},
  './helpers/login-dom-contract.mjs':{publicDomDiagnostic:()=>{throw new Error('UNEXPECTED_DOM_DIAGNOSTIC');}},
  './local-runtime.mjs':{assertA119OutcomeClean:assertClean}
 };
 const native=new vm.SourceTextModule(sources.native,{context,identifier:nativeFile.href});
 const grant=new vm.SourceTextModule(sources.grant,{context,identifier:grantFile.href});
 const transport=new vm.SourceTextModule(sources.transport,{context,identifier:transportFile.href});
 const diagnostic=new vm.SourceTextModule(sources.diagnostic,{context,identifier:diagnosticFile.href});
 const cache=new Map();
 const linker=specifier=>{if(specifier==='./owned-account-grant.mjs')return grant;if(specifier==='../project/scripts/helpers/a119-late-read-transport.mjs')return transport;if(specifier==='../project/scripts/helpers/a119-late-read-diagnostics.mjs')return diagnostic;if(cache.has(specifier))return cache.get(specifier);const values=deps[specifier];assert(values,'UNEXPECTED_IMPORT '+specifier);const m=new vm.SyntheticModule(Object.keys(values),function(){for(const[k,v]of Object.entries(values))this.setExport(k,v);},{context,identifier:specifier});cache.set(specifier,m);return m;};
 await grant.link(linker);await transport.link(linker);await diagnostic.link(linker);await native.link(linker);await native.evaluate();
 const live=native.namespace.createA119NativeOwner({plan,io,runtime,backend,chromium:{fake:true},signal:new AbortController().signal});
 const owned=await live.owner.openCaseFixture({label:'normal',accountPlan:input.accountPlan});
 const realPage=await live.owner.manual.boundPage({});await live.owner.manual.login(realPage,plan.caseActors.normal.username,'系统管理员','UI');
 assert(manualOptions);const handle=await live.owner.manual.opaqueOwnership('bind-browser-session',{context:realPage.context()});
 await live.owner.manual.opaqueOwnership('cleanup.request-with-session',{sessionHandle:handle,pathname:'/api/system/logout',options:{method:'POST'}});
 await live.owner.manual.recordClientCloseOutcome({clientsClosed:true,directClosed:true,runtimeClosed:true,errors:[]});
 const recordDiagnostic=()=>{const d=diagnostic.namespace.beginA119LateReadDiagnostics(realPage);assert(d);d.record('ROUTE_INSTALLED',inRealm({captured:false,upstreamValidated:false,switchMarked:false,releaseRequested:false,responseReleaseStarted:false,responseReleaseSettled:false,handlerDrained:false,mainFrameNavigated:false,deadlineReached:false,terminal:'NONE',deadlinePhase:null}));return d;};
 return {input,plan,live,owned,trace,events,statements,registered,grant,transport:transport.namespace,diagnostic:diagnostic.namespace,page:realPage,gate,gateController,gateOpens,recordDiagnostic,diagnosticStarted,diagnosticPermit};
}

test('normal boundPage binds the exact gate to only that Page; successful gate close and real diagnostic drain reach cleanup',async()=>{
 const h=await harness({deferDiagnostics:true});
 const options={expectedBillNumbers:['A119-FAKE-OWNED']};
 assert.throws(()=>h.transport.beginA119LateReadTransport({},options),/A119_LATE_TRANSPORT_UNPROVEN/);
 assert.throws(()=>h.transport.beginA119LateReadTransport({...h.page},options),/A119_LATE_TRANSPORT_UNPROVEN/);
 assert.equal(h.gateOpens.length,0);
 const controller=h.transport.beginA119LateReadTransport(h.page,options);assert.equal(controller,h.gateController);assert.equal(h.gateOpens.length,1);assert.equal(h.gateOpens[0],options);
 assert.throws(()=>h.transport.beginA119LateReadTransport(h.page,options),/A119_LATE_TRANSPORT_UNPROVEN/);assert.equal(h.gateOpens.length,1);
 await controller.close();const diagnostics=h.recordDiagnostic();const cleanup=h.owned.cleanup();
 await h.diagnosticStarted.promise;assert.equal(h.trace.includes('fake-client-close'),false);assert.equal(h.statements.some(s=>s.startsWith('BEGIN;')),false);
 h.diagnosticPermit.resolve();await diagnostics.drain();const receipt=await cleanup;
 assert.deepEqual(plain(receipt),{closed:true,actorId});assert.equal(h.trace.filter(x=>x==='fake-client-close').length,1);
 assert(h.trace.indexOf('diagnostic-publish-complete')<h.trace.indexOf('fake-client-close'));
 assert.equal(h.statements.filter(s=>s.startsWith('BEGIN;')).length,1);assert.equal(h.plan.outcome.receiptUnknown,false);assert.equal(h.plan.outcome.retainRequired,false);
 assert.throws(()=>h.transport.beginA119LateReadTransport(h.page,options),/A119_LATE_TRANSPORT_UNPROVEN/);assert.equal(h.diagnostic.beginA119LateReadDiagnostics(h.page),null);
 writeFileSync(out+'/transport-native-success.json',JSON.stringify({exactPageAndGateBound:true,unrelatedPageRejected:true,copiedPageRejected:true,singleBegin:true,gateClosedBeforeCleanup:true,realDiagnosticDrainPrecedesContextClose:true,contextsClosedCalls:1,actorCasCalls:1,receiptUnknown:false,retainRequired:false,bindingReleased:true,realResourcesAccessed:false},null,2)+'\n');
});

test('failed gate remains rejected despite drained=true; contexts close independently and actor CAS is not reached',async()=>{
 const h=await harness({gateFailed:true});const controller=h.transport.beginA119LateReadTransport(h.page,{expectedBillNumbers:['A119-FAKE-OWNED']});
 await assert.rejects(controller.close(),/FAKE_GATE_STICKY_FAILURE/);assert.equal(controller.drained(),true);assert.equal(controller.state().failed,true);h.recordDiagnostic();
 await assert.rejects(h.owned.cleanup());
 assert.equal(h.trace.filter(x=>x==='fake-client-close').length,1);assert(h.trace.includes('diagnostic-publish-complete'));
 assert.equal(h.statements.some(s=>/\bDELETE\b/.test(s)),false);assert.equal(h.trace.includes('fake-owned-order-cleanup'),false);
 assert.equal(h.plan.outcome.receiptUnknown,true);assert.equal(h.plan.outcome.retainRequired,true);assert.equal(h.plan.outcome.clientUnknown,true);
 const closeEvents=h.events.filter(x=>x.kind==='A119_CLIENT'&&x.phase==='CLOSE');assert.equal(closeEvents.at(-1).success,false);assert.equal(closeEvents.at(-1).errorCount,2);
 const cleanupEvents=h.events.filter(x=>x.kind==='A119_FIXTURE_CLEANUP');assert.deepEqual(cleanupEvents,[{kind:'A119_FIXTURE_CLEANUP',runId,caseLabel:'normal',phase:'CLIENTS',status:'FAILED',grantRejected:false}]);
 const outcome=plain(h.live.publicOutcome());assert.equal(outcome.cases[0].clientsClosed,false);assert.equal(outcome.cases[0].closeErrors,2);
 await h.live.closeClients();assert.equal(h.trace.filter(x=>x==='fake-client-close').length,1);assert.equal(h.plan.outcome.receiptUnknown,true);assert.equal(h.plan.outcome.retainRequired,true);
 writeFileSync(out+'/transport-native-gate-failure.json',JSON.stringify({gateDrained:true,gateFailed:true,contextsClosedCalls:1,realDiagnosticDrained:true,receiptUnknown:true,retainRequired:true,clientUnknown:true,closeErrors:2,fixtureFailurePhase:'CLIENTS',actorCasCalls:0,actorDeleteSqlCalls:0,orderProductCleanupCalls:0,realResourcesAccessed:false},null,2)+'\n');
});

test('real diagnostic publication failure also preserves closure attempts and sticky receipt state with a healthy gate',async()=>{
 const h=await harness({diagnosticFailure:true});const controller=h.transport.beginA119LateReadTransport(h.page,{expectedBillNumbers:['A119-FAKE-OWNED']});await controller.close();assert.equal(controller.state().failed,false);h.recordDiagnostic();
 await assert.rejects(h.owned.cleanup());assert.equal(h.trace.filter(x=>x==='fake-client-close').length,1);assert.equal(h.plan.outcome.receiptUnknown,true);assert.equal(h.plan.outcome.retainRequired,true);assert.equal(h.plan.outcome.clientUnknown,true);assert.equal(h.statements.some(s=>s.startsWith('BEGIN;')),false);
 assert.equal(h.events.filter(x=>x.kind==='A119_FIXTURE_CLEANUP').at(-1).phase,'CLIENTS');
 writeFileSync(out+'/transport-native-diagnostic-failure.json',JSON.stringify({gateDrained:true,gateFailed:false,realDiagnosticPublicationFailed:true,contextsClosedCalls:1,receiptUnknown:true,retainRequired:true,clientUnknown:true,actorCasCalls:0,realResourcesAccessed:false},null,2)+'\n');
 writeFileSync(out+'/transport-native-source-pins.json',JSON.stringify({sourceRewrittenForVm:false,realModules:['a119-native-owner','a119-late-read-transport','a119-late-read-diagnostics','owned-account-grant'],pins:Object.fromEntries(Object.entries(sources).map(([name,source])=>[name,{sha256:sha(source),bytes:Buffer.byteLength(source)}])),oldSuitesImportedOrRun:false,realResourcesAccessed:false},null,2)+'\n');
});

