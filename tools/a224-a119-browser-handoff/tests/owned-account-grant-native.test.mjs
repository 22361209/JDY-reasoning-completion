import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {createHash} from 'node:crypto';
import {types} from 'node:util';
import {readFileSync,writeFileSync} from 'node:fs';

const nativeFile=new URL('../stage/scripts/a119-native-owner.mjs',import.meta.url);
const grantFile=new URL('../stage/scripts/owned-account-grant.mjs',import.meta.url);
const oldFile=new URL('../../a224-a119-prelogin-recovery/stage/scripts/a119-native-owner.mjs',import.meta.url);
const sources={native:readFileSync(nativeFile,'utf8'),grant:readFileSync(grantFile,'utf8'),old:readFileSync(oldFile,'utf8')};
const sha=text=>createHash('sha256').update(text).digest('hex');
const out='/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-browser-handoff-20261019-0801/evidence';
const plain=value=>JSON.parse(JSON.stringify(value));
const runId='0123456789abcdef0123456789abcdef';
const actorId='11111111-1111-4111-8111-111111111111';
const baseId='00000000-0000-0000-0000-000000000001';
const targetId='33333333-3333-4333-8333-333333333333';
const foreign='44444444-4444-4444-8444-444444444444';
function data(){
 const actor=label=>({userId:label==='normal'?actorId:'88888888-8888-4888-8888-888888888888',username:'r_a119_'+label+'_'+runId,displayName:'A224 '+label,roleCode:'ADMIN',generation:0,accountSetId:baseId,accountSetCode:'BLD-TEST'});
 const caseId=runId.slice(0,16)+'_normal';
 const accountPlan={code:'A119-'+caseId.toUpperCase().replaceAll('_','-'),schemaName:'tenant_a119_'+caseId,name:'A119 隔离切换 '+caseId,environment:'A119 owned '+caseId};
 const baseline={id:'22222222-2222-4222-8222-222222222222',user_id:actorId,account_set_id:baseId,role_code:'ADMIN',is_default:true,enabled:true,created_at:'2026-10-19T00:00:00+00:00',updated_at:'2026-10-19T00:00:00+00:00',version:0,employee_code:null};
 const originalLinks={roles:[{user_id:actorId,role_id:'55555555-5555-4555-8555-555555555555'}],grants:[baseline]};
 const links=structuredClone(originalLinks);links.grants.push({...baseline,id:'66666666-6666-4666-8666-666666666666',account_set_id:targetId,is_default:false,version:1,updated_at:'2026-10-19T00:00:03.123456+00:00'});
 return {plan:{task:'A119_UI',runId,caseActors:{normal:actor('normal'),fault:actor('fault')},agentAuthorization:{operator:'codex',normalUiLogin:true,originalForms:true,task:'A119_UI',runId,maxLogins:2},scope:{apiOrigin:'http://127.0.0.1:18277',frontendOrigin:'http://127.0.0.1:15277'},pg:{user:'fake',database:'fake'},proxy:{fake:true},evidenceRoot:'fake-evidence',privateOwnerCapability:{fake:true},outcome:{sqlUnknown:false,sqlPending:false,httpUnknown:false,httpPending:0,clientUnknown:false,receiptUnknown:false,retainRequired:false}},accountPlan,originalLinks,links,ownedAccount:{id:targetId,code:accountPlan.code,schema:accountPlan.schemaName,auditCount:1}};
}
function actorCasTemplate(source){
 const start=source.indexOf('const receipt=JSON.parse(sqlSync(`BEGIN;');assert.notEqual(start,-1);
 const end=source.indexOf('`));',start);assert.notEqual(end,-1);return source.slice(start,end+4);
}
async function harness(change=()=>{}){
 const fixture=data();change(fixture);
 const context=vm.createContext({URL,setTimeout,clearTimeout,structuredClone});
 const inRealm=value=>vm.runInContext('JSON.parse('+JSON.stringify(JSON.stringify(value))+')',context);
 const input=inRealm(fixture),plan=input.plan;
 const trace=[],events=[],statements=[],registered=[];let linksReads=0;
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
  persist:async receipt=>{events.push(plain(receipt));},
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
  '../project/scripts/helpers/a119-late-read-transport.mjs':{registerA119LateReadTransport:()=>({drain:async()=>{},release:async()=>{}})},
  '../project/scripts/helpers/a119-late-read-diagnostics.mjs':{registerA119LateReadDiagnostics:()=>({drain:async()=>{},release:async()=>{}}),publicA119LateReadDiagnostic:()=>{throw new Error('UNEXPECTED_LATE_DIAGNOSTIC');}},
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
 const cache=new Map();
 const linker=specifier=>{if(specifier==='./owned-account-grant.mjs')return grant;if(cache.has(specifier))return cache.get(specifier);const values=deps[specifier];assert(values,'UNEXPECTED_IMPORT '+specifier);const m=new vm.SyntheticModule(Object.keys(values),function(){for(const[k,v]of Object.entries(values))this.setExport(k,v);},{context,identifier:specifier});cache.set(specifier,m);return m;};
 await grant.link(linker);await native.link(linker);await native.evaluate();
 const live=native.namespace.createA119NativeOwner({plan,io,runtime,backend,chromium:{fake:true},signal:new AbortController().signal});
 const owned=await live.owner.openCaseFixture({label:'normal',accountPlan:input.accountPlan});
 const realPage=await live.owner.manual.boundPage({});await live.owner.manual.login(realPage,plan.caseActors.normal.username,'系统管理员','UI');
 assert(manualOptions);const handle=await live.owner.manual.opaqueOwnership('bind-browser-session',{context:realPage.context()});
 await live.owner.manual.opaqueOwnership('cleanup.request-with-session',{sessionHandle:handle,pathname:'/api/system/logout',options:{method:'POST'}});
 await live.owner.manual.recordClientCloseOutcome({clientsClosed:true,directClosed:true,runtimeClosed:true,errors:[]});
 return {input,plan,live,owned,trace,events,statements,registered,grant};
}

test('native actor SQL template remains byte identical to frozen predecessor',()=>{
 assert.equal(sha(sources.grant),'936fee9d6650167f3ff237ac5d23e9b65b02e548e4a61aab9782a613efc20d28');
 assert.equal(sha(sources.old),'6e9c51c66aa96cf128d1f754d7dc4a11b115c8ecdc755ec47814b322c8babaee');
 const before=actorCasTemplate(sources.old),after=actorCasTemplate(sources.native);assert.equal(after,before);
 for(const fragment of ['created_by=id AND updated_by=id','session_generation=${actor.generation}','active_session_token IS NULL AND active_session_started_at IS NULL','${lit(JSON.stringify(links))}::jsonb','A119_ACTOR_LINK_CAS','A119_FOREIGN_OR_LIVE_ACTOR_DEPENDENCY'])assert(after.includes(fragment),fragment);
 writeFileSync(out+'/grant-native-transport-recheck-source-proof.json',JSON.stringify({nativeSourceSha256:sha(sources.native),grantSourceSha256:sha(sources.grant),oldSourceSha256:sha(sources.old),actorCasTemplateSha256:sha(after),actorCasTemplateBytes:Buffer.byteLength(after),actorCasTemplateByteIdentical:true,sourceRewrittenForVm:false,actualSqlExecuted:false},null,2)+'\n');
});

test('real native cleanup and real validator accept version one and bind complete current rows into actor CAS',async()=>{
 const h=await harness();const receipt=await h.owned.cleanup();assert.deepEqual(plain(receipt),{closed:true,actorId});
 const cas=h.statements.filter(s=>s.startsWith('BEGIN;'));assert.equal(cas.length,1);
 const fullJsonLiteral="'"+JSON.stringify(h.input.links).replaceAll("'","''")+"'::jsonb";
 assert(cas[0].includes('IS DISTINCT FROM '+fullJsonLiteral+' THEN RAISE EXCEPTION'));assert(cas[0].includes('DELETE FROM public.sys_user_account_set WHERE user_id='));
 assert(h.trace.indexOf('fake-owned-order-cleanup')<h.trace.indexOf('fake-owned-product-cleanup'));
 assert(h.trace.indexOf('fake-owned-product-cleanup')<h.trace.indexOf('fake-current-links'));
 assert(h.trace.indexOf('fake-current-links')<h.trace.indexOf('fake-actor-cas'));
 assert.equal(h.plan.outcome.retainRequired,false);assert.deepEqual(h.registered,h.statements);
 const events=h.events.filter(e=>e.kind==='A119_FIXTURE_CLEANUP');assert.deepEqual(events,[{kind:'A119_FIXTURE_CLEANUP',runId,caseLabel:'normal',phase:'COMPLETE',status:'COMPLETE',grantRejected:false}]);
 assert.equal(await h.owned.cleanup(),receipt);assert.equal(h.statements.filter(s=>s.startsWith('BEGIN;')).length,1);
 writeFileSync(out+'/grant-native-accepted.json',JSON.stringify({version:1,realNativeAndValidator:true,actorCasCalls:1,fullCurrentLinksJsonInCas:true,originalOrderProductCleanupStillPrecedesGrantCheck:true,idempotentCleanup:true,completeEvent:events[0],actualSqlExecuted:false},null,2)+'\n');
});

test('zero, two and foreign grants reject before actor CAS with finite GRANT_CHECK event and retention',async()=>{
 const cases=[['version-zero',x=>x.links.grants[1].version=0],['version-two',x=>x.links.grants[1].version=2],['foreign-actor',x=>x.links.grants[1].user_id=foreign],['foreign-account',x=>x.links.grants[1].account_set_id=foreign]];
 const results=[];
 for(const [name,change] of cases){
  const h=await harness(change);await assert.rejects(h.owned.cleanup(),error=>h.grant.namespace.projectOwnedAccountGrantFailure(error)!==null);
  assert.equal(h.statements.some(s=>/\bDELETE\b/.test(s)),false);assert.equal(h.trace.includes('fake-actor-cas'),false);assert.equal(h.plan.outcome.retainRequired,true);
  assert(h.trace.includes('fake-owned-order-cleanup'));assert(h.trace.includes('fake-owned-product-cleanup'));
  const events=h.events.filter(e=>e.kind==='A119_FIXTURE_CLEANUP');assert.deepEqual(events,[{kind:'A119_FIXTURE_CLEANUP',runId,caseLabel:'normal',phase:'GRANT_CHECK',status:'FAILED',grantRejected:true}]);
  assert.deepEqual(Object.keys(events[0]),['kind','runId','caseLabel','phase','status','grantRejected']);assert.equal(JSON.stringify(events[0]).includes(actorId),false);assert.equal(JSON.stringify(events[0]).includes(targetId),false);
  results.push({name,phase:'GRANT_CHECK',grantRejected:true,retainRequired:true,actorCasCalls:0,actorDeleteSqlCalls:0,priorOrderProductCleanupWasExplicitlyFake:true});
 }
 writeFileSync(out+'/grant-native-rejected.json',JSON.stringify({results,actualSqlExecuted:false,limitation:'Only actor CAS/DELETE ordering is proven. In production, owned order and product cleanup precede GRANT_CHECK and are not validated by this fake transport contract.'},null,2)+'\n');
});
