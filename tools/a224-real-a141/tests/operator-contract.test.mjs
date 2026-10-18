import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {buildProposal} from '../build-proposal.mjs';
import {defineA141Plan,admitA141Plan} from '../stage/scripts/a141-run.mjs';
import {validateMigrationManualScope} from '../stage/scripts/a141-manual-provider.mjs';
import {createManualBrowserRuntime} from '../stage/scripts/helpers/manual-browser-runtime.mjs';

const plan=await buildProposal();
const approval=()=>({source:'A141',runId:plan.runId,planSha256:plan.planSha256,mode:plan.mode,budget:plan.budget,approved:true,initializeSeedAdmin:true,ready:true,operatorScope:plan.operatorScope,futureApprovalId:'OFFLINE_CONTRACT_ONLY'});
test('operator admission preserves exact budget, new source and seven-only continuation',()=>{
 assert.equal(plan.mode,'restore_only');assert.equal(plan.budget.agentLogins,1);assert.equal(plan.budget.restoreRequests,1);assert.equal(plan.budget.userCount,3);
 assert(plan.inputPins.some(p=>p.path.endsWith('/helpers/agent-ui-login.mjs')));
 assert.equal(plan.acceptedDataEvidence.sha256,'db0360ae6763083c59f2e0ec177596ce070460c8cc6d42f75882f49ef2e22788');
 const admitted=admitA141Plan(plan,approval());assert.equal(admitted.authorization.operator,'codex');assert.equal(validateMigrationManualScope(admitted).task,'A141');
 assert.throws(()=>admitA141Plan(plan,approval()),/A141_ALREADY_CLAIMED/);
});
for(const [name,edit] of [
 ['unapproved',a=>a.approved=false],['missing seed initialization',a=>a.initializeSeedAdmin=false],
 ['old human proof',a=>a.manualLogin=true],['wrong operator',a=>a.operatorScope={...a.operatorScope,operator:'human'}],
 ['different budget',a=>a.budget={...a.budget,userCount:4}],['not ready',a=>a.ready=false],['wrong plan',a=>a.planSha256='0'.repeat(64)]
])test(`rejects ${name}`,()=>{const a=structuredClone(approval());edit(a);assert.throws(()=>admitA141Plan(plan,a));});
test('source path and operator scope cannot be generalized',()=>{
 assert.throws(()=>defineA141Plan({...plan,sourceRoot:'/tmp/other'}),/A141_CANONICAL_PATH_PLAN/);
 assert.throws(()=>defineA141Plan({...plan,operatorScope:{...plan.operatorScope,normalUiPassword:false}}),/A141_EXACT_AGENT_OPERATOR_SCOPE/);
});

function runtimeCase({status=200,drift=false,submit=true}={}){
 const events=[],receipts=[];let connected=true,context,responseResolve;
 const session=()=>({authenticated:true,user:{username:drift?'other':'admin',roleCode:'ADMIN'},tenant:{id:'11111111-1111-4111-a111-111111111111',code:'BLD-TEST'}});
 const response={url:()=> 'http://127.0.0.1:15280/api/system/login',request:()=>({method:()=> 'POST'}),status:()=>status,finished:async()=>null};
 const page={context:()=>context,goto:async()=>{},waitForResponse:predicate=>{events.push('wait-registered');assert(predicate(response));return new Promise(resolve=>responseResolve=resolve);}};
 const browser={isConnected:()=>connected,close:async()=>{connected=false;},newContext:async()=>{
  context={newPage:async()=>page,close:async()=>{},request:{get:async()=>({status:()=>200,json:async()=>session(),dispose:async()=>events.push('disposed')})}};return context;
 }};
 const runtime=createManualBrowserRuntime({chromium:{launch:async()=>browser},apiOrigin:'http://127.0.0.1:18280',frontendOrigin:'http://127.0.0.1:15280',actors:{admin:{username:'admin',roleCode:'ADMIN',accountSetCode:'BLD-TEST'}},operator:'codex',approvedFutureScope:true,onPublicReceipt:async r=>receipts.push(r),onLoginWaitReady:async()=>{events.push('normal-ui-hook');assert.equal(events[0],'wait-registered');responseResolve(response);return {operator:'codex',method:'normal-ui-password',submitted:submit};}});
 return {runtime,events,receipts};
}
test('actual runtime observes agent callback then HTTP and session, records no human login',async()=>{
 const {runtime,receipts,events}=runtimeCase();
 try{const page=await runtime.boundPage({roleCode:'ADMIN',accountSetCode:'BLD-TEST'});const handle=await runtime.opaqueOwnership('bind-browser-session',{actor:{username:'admin',roleCode:'ADMIN',accountSetCode:'BLD-TEST'},context:page.context()});assert.equal(typeof handle,'object');
  const login=receipts.find(r=>r.kind==='AGENT_UI_LOGIN');assert(login);assert.equal(login.status,200);assert.equal(login.operator,'codex');assert(login.bodyFinished);assert(events.includes('disposed'));assert.equal(runtime.coverage().manualLoginCount,0);assert.equal(runtime.coverage().agentLoginCount,1);
 }finally{const cleanup=await runtime.closeContexts();assert.equal(cleanup.resourcesRemaining,0);assert.equal(cleanup.passwordAutomation,1);}
});
for(const [name,options,pattern] of [['HTTP refusal',{status:401},/MANUAL_LOGIN_RESPONSE_INCOMPLETE/],['session drift',{drift:true},/MANUAL_IDENTITY_MISMATCH/],['no UI submission',{submit:false},/AGENT_UI_SUBMISSION_REQUIRED/]])test(`agent callback cannot fake success on ${name}`,async()=>{
 const {runtime,receipts}=runtimeCase(options);try{await assert.rejects(runtime.boundPage({roleCode:'ADMIN',accountSetCode:'BLD-TEST'}),pattern);assert(!receipts.some(r=>r.kind==='AGENT_UI_LOGIN'));}finally{await runtime.closeContexts();}
});
