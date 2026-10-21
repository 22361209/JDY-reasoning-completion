import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {assertCBody} from '../stage/project/scripts/helpers/a119-c-proof.mjs';
import {defineAssemblyProposal,admitAssemblyProposal,a119CaseLabels} from '../stage/scripts/future-initializer.mjs';
import {closeA119Runtime,newOutcome,projectA119TailFailure} from '../stage/scripts/assembled-entry.mjs';

const identity={username:'r_a119_normal_model',roleCode:'ADMIN',tenantId:'00000000-0000-4000-8000-000000000011',tenantCode:'A119-MODEL-B',permissionCount:1,permissionsSha256:'a'.repeat(64)};
function body(){
 const cleanup=()=>({clientsClosed:true,requestsDrained:true,ownershipVerified:true,identityClosed:true,remaining:0,otherAccountsUnchanged:true,sharedAdminDatabaseUnchanged:true});
 const proof={version:'A119_C_NATIVE_V1',transport:'UNKNOWN',contextDestruction:'UNKNOWN',realBrowserConsumption:'UNKNOWN',ownedOldBillCount:1,bindingFrozen:true,browserBindingCount:1,proxyBindingCount:1,upstreamStatus:200,proxy:{responseStarted:false,responseFinished:false,clientClosed:true,naturalClientClose:true,bufferCleared:true,streamsClosed:true,branch:'BODY_NOT_SENT_CLIENT_ALREADY_CLOSED'},identityBefore:{...identity},identityAfter:{...identity},target:{status:200,total:0,rowCount:0,domZero:true,oldBillAbsent:true,dirtyClosed:true},mutationWindow:{closed:true,totalRequests:2,listGets:1,sessionGets:1,mutationRequests:0}};
 return {mode:'full',ok:true,cEvidenceMethod:'A119_C_COMBINED_V1',frontendConsumptionProven:false,snapshotPsqlCalls:8,firstFailure:null,lateReadComplete:true,cComponentGate:{verified:true,kind:'A119_C_COMPONENT_GATE_PINNED'},cases:[{label:'normal',ok:true,firstFailure:null,cNativeProof:proof,createdAccountId:identity.tenantId,plan:{code:identity.tenantCode},lateRead:{frontendConsumptionProven:false,transport:'UNKNOWN',oldBillCount:1,leakOracle:'TARGET_EMPTY_AND_OLD_BILLS_ABSENT'},cleanup:cleanup(),assertions:{cancelKeepsDirtySalesOrderTab:true,cancelKeepsOriginalAccountSet:true,acceptRefreshesBusinessTabsToHome:true,homeShowsTargetAccountSet:true},screenshots:['synthetic-before','synthetic-after']},{label:'fault',ok:true,firstFailure:null,controlledAfterCreateFaultObserved:true,createdAccountId:'00000000-0000-4000-8000-000000000012',plan:{code:'A119-MODEL-FAULT'},cleanup:cleanup()}]};
}
test('full result requires both original cases, eight snapshot calls, UI and all cleanup gates',()=>{
 assert.equal(assertCBody(body()),true);
 const changes=[b=>b.mode='short',b=>b.cases.pop(),b=>b.cases.reverse(),b=>b.snapshotPsqlCalls=4,b=>b.cases[1].controlledAfterCreateFaultObserved=false,b=>b.cases[1].firstFailure={stage:'FAULT_REAL_FAILURE'},b=>b.cases[1].createdAccountId=b.cases[0].createdAccountId,b=>b.cases[0].assertions.cancelKeepsDirtySalesOrderTab=false,b=>b.cases[0].screenshots.pop(),b=>b.cases[0].cNativeProof.transport='FINISHED'];
 for(const i of [0,1])for(const key of ['clientsClosed','requestsDrained','ownershipVerified','identityClosed','otherAccountsUnchanged','sharedAdminDatabaseUnchanged'])changes.push(b=>b.cases[i].cleanup[key]=false);
 for(const i of [0,1])changes.push(b=>b.cases[i].cleanup.remaining=1,b=>b.cases[i].cleanup.errors=['synthetic cleanup error']);
 for(const change of changes){const b=body();change(b);assert.throws(()=>assertCBody(b));}
});
test('full-only proposal and admission preserve exactly the approved budgets',()=>{
 const proposal=defineAssemblyProposal({task:'A119_UI',runId:'a'.repeat(32),mode:'full',assemblyManifestSha256:'b'.repeat(64),externalInputsSha256:'c'.repeat(64)});
 assert.deepEqual(a119CaseLabels('full'),['normal','fault']);assert.throws(()=>a119CaseLabels('short'));
 assert.equal(proposal.budget.fixtureUsers,2);assert.equal(proposal.budget.agentSuccessfulLogins,2);assert.equal(proposal.budget.agentNormalLogouts,2);assert.equal(proposal.budget.browserLaunches,2);assert.equal(proposal.budget.browserPeak,1);assert.equal(proposal.budget.independentSnapshots,4);assert.equal(proposal.budget.snapshotPsqlCalls,8);assert.equal(proposal.budget.originalScreenshots,2);assert.equal(proposal.budget.fullRegressionRuns,0);assert.equal(proposal.budget.automaticReruns,0);
 const approval={status:'APPROVED',approvalId:'offline-model-only',task:proposal.task,runId:proposal.runId,scopeDigest:createHash('sha256').update(JSON.stringify(proposal)).digest('hex'),assemblyManifestSha256:proposal.assemblyManifestSha256,externalInputsSha256:proposal.externalInputsSha256,budget:proposal.budget,oneRun:true,initialProvisioning:true,automaticPasswordLogin:true,passwordSubmissionByTool:true,formalWrites:false,originalClauses:false,manualOriginalClauses:[],claimDirectory:proposal.claimDirectory,mode:'full',executionMode:proposal.executionMode,operator:'codex',normalUiLogin:true,originalForms:true,humanReadyClaim:false};
 const admitted=admitAssemblyProposal(proposal,approval);assert.equal(admitted.agentAuthorization.maxLogins,2);assert.equal(admitted.admission.approvedUserLimit,2);
 assert.throws(()=>admitAssemblyProposal(proposal,{...approval,budget:{...approval.budget,fixtureUsers:3}}));
});
function closureFixture(b=body(),nativeError=null){
 const writes=[],retained=[],plan={outcome:newOutcome()},state={cleanupLastCompletedStep:{stage:'VOLUME_ABSENT',ordinal:2}};let calls=0;
 const args={plan,body:b,owner:{closeClients:async()=>({resourcesRemaining:0,errors:[]}),drained:async()=>true},backend:{evidence:()=>({current:null,pending:false,unknown:false})},proxy:{close:async()=>{}},runtime:{state,drainClients:async()=>{},cleanup:async()=>{calls++;if(nativeError)throw nativeError;return {closed:true};}},persist:async r=>retained.push(r),writePublic:async(name,value)=>writes.push({name,value})};
 return {args,writes,retained,calls:()=>calls};
}
test('full valid body reaches original native cleanup and receipt gates',async()=>{
 const f=closureFixture();const r=await closeA119Runtime(f.args);assert.equal(f.calls(),1);assert.equal(r.nativeCleanupCompleted,true);assert.equal(r.nativeCleanupReceiptPublished,true);assert.deepEqual(r.errors,[]);assert.equal(r.retentionRequired,false);
});
test('unproven fault restoration cannot reach native destructive cleanup',async()=>{
 const b=body();b.cases[1].cleanup.identityClosed=false;const f=closureFixture(b);const r=await closeA119Runtime(f.args);assert.equal(f.calls(),0);assert.equal(b.ok,false);assert.equal(r.nativeCleanupCompleted,false);assert.equal(r.retentionRequired,true);
});
test('entry retains exact native cleanup error and preceding success step',async()=>{
 const f=closureFixture(body(),Object.assign(Error('unexported diagnostic'),{code:'A119_ABSENCE_UNKNOWN'}));const r=await closeA119Runtime(f.args);assert.equal(r.nativeCleanupCompleted,false);assert.deepEqual(r.errors[0],{phase:'native-cleanup',code:'A119_ABSENCE_UNKNOWN',lastCompletedStep:{stage:'VOLUME_ABSENT',ordinal:2},failureReceiptFailed:false});assert.equal(r.retentionRequired,true);assert.equal(f.retained.length,1);assert.equal(JSON.stringify(r).includes('unexported diagnostic'),false);
});
test('tail failures preserve fixed phase, original first failure and cleanup independently',()=>{
 const e=Object.assign(Error('unexported secret diagnostic'),{code:'ERR_ASSERTION'});
 for(const stage of ['SCREENSHOT_ARCHIVE','PRIVATE_CREDENTIAL_CLEANUP','RESULT_PUBLICATION']){
  const original={firstFailure:{stage:'LEAF_BODY',code:'A119_ENTRY_OPERATION_FAILED'},closeout:{errors:[{phase:'native-cleanup',code:'A119_ABSENCE_UNKNOWN'}]}};
  const failed=projectA119TailFailure(stage,e,original);assert.equal(failed.stage,stage);assert.equal(failed.code,'ERR_ASSERTION');assert.deepEqual(failed.firstFailure,original.firstFailure);assert.deepEqual(failed.execution,original);assert.equal(JSON.stringify(failed).includes('unexported secret diagnostic'),false);
  assert.deepEqual(projectA119TailFailure(stage,e,null).firstFailure,{stage,code:'ERR_ASSERTION'});
 }
 assert.throws(()=>projectA119TailFailure('arbitrary diagnostic',e,null));
});
