import test from 'node:test';
import assert from 'node:assert/strict';
import {buildProposal} from '../build-proposal.mjs';
import {defineMigrationPlan,sharedRoot,packageRoot} from '../scripts/migration-plan.mjs';
const plan=await buildProposal();
for(const file of [plan.backend.jdk21,plan.browser.executablePath,packageRoot+'/build-proposal.mjs',packageRoot+'/scripts/a143-case.mjs',...['a141-pinned-browser.mjs','a141-seed-admin.mjs','helpers/manual-browser-runtime.mjs','helpers/manual-api-sessions.mjs'].map(n=>sharedRoot+'/scripts/'+n)])
 test('refuses omitted dependency '+file.split('/').slice(-2).join('/'),()=>{
  const dependencies={inputPins:plan.inputPins.filter(p=>p.path!==file),frontend:plan.frontend,browser:plan.browser};
  assert.equal(dependencies.inputPins.length,plan.inputPins.length-1);
  assert.throws(()=>defineMigrationPlan({task:'A142',runId:plan.runId,dependencies}),/required pin missing/);
 });
test('complete frozen proposal still reconstructs exactly',()=>{
 const dependencies={inputPins:plan.inputPins,frontend:plan.frontend,browser:plan.browser};
 assert.deepEqual(defineMigrationPlan({task:'A142',runId:plan.runId,dependencies}),plan);
});
