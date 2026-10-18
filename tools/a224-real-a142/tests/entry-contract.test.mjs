import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import {buildProposal} from '../build-proposal.mjs';
import {defineMigrationPlan,admitMigrationPlan,sharedRoot} from '../scripts/migration-plan.mjs';
import {executeMigration} from '../scripts/migration-run.mjs';
const proposal=await buildProposal();
const approval=()=>({source:'A142',runId:proposal.runId,planSha256:proposal.planSha256,mode:proposal.mode,budget:proposal.budget,operatorScope:proposal.operatorScope,approved:true,ready:true,initializeSeedAdmin:true,futureApprovalId:'OFFLINE_NO_RUNTIME'});
for(const [name,change] of [
 ['unapproved',a=>a.approved=false],['not ready',a=>a.ready=false],['missing seed initialization',a=>a.initializeSeedAdmin=false],
 ['old human field',a=>a.manualLogin=true],['wrong operator',a=>a.operatorScope={...a.operatorScope,operator:'human'}],
 ['missing operator grant',a=>a.operatorScope={...a.operatorScope,userGrant:'wrong'}],['budget expansion',a=>a.budget={...a.budget,userCount:4}],
 ['foreign source',a=>a.source='A143'],['wrong digest',a=>a.planSha256='0'.repeat(64)]
])test('entry rejects '+name+' before native allocation',async()=>{
 const a=structuredClone(approval());change(a);await assert.rejects(executeMigration(proposal,a));
 await assert.rejects(fs.stat(proposal.runDir),{code:'ENOENT'});await assert.rejects(fs.stat(proposal.evidenceRoot),{code:'ENOENT'});
});
test('exact A142 reconstruction cannot broaden task, tenant or operator',()=>{
 const dependencies={inputPins:proposal.inputPins,frontend:proposal.frontend,browser:proposal.browser};
 assert.throws(()=>defineMigrationPlan({task:'A143',runId:proposal.runId,dependencies}),/A142_ONLY_PACKAGE/);
 for(const mutate of [p=>p.operatorScope.normalUiPassword=false,p=>p.databases=['formal'],p=>p.manualScope.tenantCode='FOREIGN',p=>p.unreviewed=true]){
  const p=structuredClone(proposal);mutate(p);assert.throws(()=>admitMigrationPlan(p,approval()));
 }
 assert.equal(proposal.sourceRoot,sharedRoot);assert.equal(proposal.budget.agentLogins,1);assert(!('manualLoginCount' in proposal.budget));
 assert.equal(proposal.backend.jar,'/Users/linzhenyue/Documents/Codex/2026-10-05/task/a223-mac-drill-20261009/project/backend/target/jdy-erp-0.0.1-SNAPSHOT.jar');
});
test('pure admission records Codex and cannot be reused',()=>{
 const admitted=admitMigrationPlan(proposal,approval());assert.equal(admitted.authorization.operator,'codex');assert.equal(admitted.authorization.normalUiPassword,true);assert(!('manualLogin' in admitted.authorization));
 assert.throws(()=>admitMigrationPlan(proposal,approval()),/one use plan already claimed/);
});
