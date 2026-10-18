import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {buildProposal} from '../build-proposal.mjs';
import {admitMigrationPlan,defineMigrationPlan,packageRoot} from '../scripts/migration-plan.mjs';
import {migrationNativeProfile} from '../../a224-real-a141/stage/scripts/migration-native-profiles.mjs';
const plan=await buildProposal();
const priorApproval=JSON.parse(await fs.readFile('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a142-logout-20261019-0004/A142-APPROVAL.json','utf8'));
const approval=()=>({source:'A143',runId:plan.runId,planSha256:plan.planSha256,mode:plan.mode,budget:plan.budget,operatorScope:plan.operatorScope,approved:true,ready:true,initializeSeedAdmin:true,futureApprovalId:'OFFLINE_A143_ONLY'});
test('A143 proposal is isolated from accepted A142 and admits only its native profile',()=>{
 assert.equal(plan.task,'A143');assert.equal(plan.runId,'a14310190022');
 assert.equal(plan.runDir,'/private/tmp/a143-a14310190022');
 assert.deepEqual(plan.databases,['jdy_a143_current_a14310190022']);
 assert(plan.evidenceRoot.endsWith('/a224-real-a143-20261019-0022/actual/a143-a14310190022'));
 assert.equal(plan.manualScope.tenantCode,'A143-MIG-A14310190022');
 assert.equal(plan.manualScope.requestAllowlist.filter(r=>r.path.endsWith('/initialize')).length,1);
 assert.equal(plan.budget.agentLogins,1);assert.equal(plan.budget.backendStarts,1);
});
test('the prior consumed A142 approval cannot authorize A143',()=>{assert.throws(()=>admitMigrationPlan(plan,priorApproval));});
test('human or disabled-password operator substitutions cannot authorize A143',()=>{
 for(const operatorScope of [{...plan.operatorScope,operator:'human'},{...plan.operatorScope,normalUiPassword:false}])assert.throws(()=>admitMigrationPlan(plan,{...approval(),operatorScope}));
});
test('A143 business receiver and semantic comparison code remain byte-identical',async()=>{
 const sha=b=>createHash('sha256').update(b).digest('hex');
 for(const name of ['a143-case.mjs','case-common.mjs','BACKEND-TEMPLATE.properties']){
  assert.equal(sha(await fs.readFile(packageRoot+'/scripts/'+name)),sha(await fs.readFile(packageRoot+'/../a224-real-a142-r2/scripts/'+name)));
 }
 assert.equal(sha(await fs.readFile(packageRoot+'/scripts/a143-case.mjs')),'2aa3bc3a638f5a0d0c843abbdadb794c5ba46105b0f065813bff070ed1aa7531');
});
test('removing the other statically imported receiver refuses admission before effects',()=>{
 const dependencies={inputPins:plan.inputPins.filter(p=>p.path!==packageRoot+'/scripts/a142-case.mjs'),frontend:plan.frontend,browser:plan.browser};
 assert.throws(()=>defineMigrationPlan({task:'A143',runId:plan.runId,dependencies}),/required pin missing/);
});
test('all new runtime modules are pinned and pure admission is single-use',()=>{
 for(const name of ['build-proposal.mjs','scripts/migration-plan.mjs','scripts/migration-run.mjs','scripts/agent-provider.mjs','scripts/helpers/agent-ui-login.mjs','scripts/a143-case.mjs'])assert(plan.inputPins.some(p=>p.path===packageRoot+'/'+name));
 const admitted=admitMigrationPlan(plan,approval()),profile=migrationNativeProfile(admitted);
 assert.deepEqual(profile.databases,plan.databases);assert.deepEqual(profile.phases,['current-tenant']);assert.equal(profile.users,3);
 assert.throws(()=>admitMigrationPlan(plan,approval()),/one use plan already claimed/);
});
