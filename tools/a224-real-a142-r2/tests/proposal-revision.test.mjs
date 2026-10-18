import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import {buildProposal} from '../build-proposal.mjs';
import {admitMigrationPlan,packageRoot} from '../scripts/migration-plan.mjs';
const plan=await buildProposal();
const oldApproval=JSON.parse(await fs.readFile('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-real-a142-20261018-1550/A142-APPROVAL.json','utf8'));
test('r2 binds a new one-use run and exact revised source files',()=>{
 assert.equal(plan.runId,'a14210190004');assert.equal(plan.runDir,'/private/tmp/a142-a14210190004');
 assert(plan.evidenceRoot.endsWith('/a224-a142-logout-20261019-0004/actual/a142-a14210190004'));
 for(const file of ['scripts/agent-provider.mjs','scripts/migration-run.mjs','scripts/migration-plan.mjs','scripts/helpers/agent-ui-login.mjs','build-proposal.mjs'])assert(plan.inputPins.some(p=>p.path===packageRoot+'/'+file));
 assert.equal(plan.budget.agentLogins,1);assert.equal(plan.budget.backendStarts,1);
});
test('the consumed r1 approval cannot admit r2',()=>{assert.throws(()=>admitMigrationPlan(plan,oldApproval));});
test('new source-scoped approval is admissible exactly once without executing',()=>{
 const approval={source:'A142',runId:plan.runId,planSha256:plan.planSha256,mode:plan.mode,budget:plan.budget,operatorScope:plan.operatorScope,approved:true,ready:true,initializeSeedAdmin:true,futureApprovalId:'OFFLINE_REVISION_ONLY'};
 assert.equal(admitMigrationPlan(plan,approval).authorization.operator,'codex');assert.throws(()=>admitMigrationPlan(plan,approval),/one use plan already claimed/);
});
