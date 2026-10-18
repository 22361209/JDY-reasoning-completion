// Read-only proposal/admission contracts. No driver, preflight, browser, native
// resource, credential generation or durable claim creation is invoked.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {buildProposal} from '../build-proposal.mjs';
import {buildMigrationPlan,admitMigrationPlan} from '../stage/scripts/migration-run.mjs';
import {caseScope} from '../stage/scripts/migration-case-support.mjs';

const packageRoot=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const plan=await buildProposal();
const operatorScope={operator:'codex',normalUiPassword:true,userGrant:'user_authorized_20261018_codex_normal_ui_login'};
const expectedBudget={databaseCount:1,userCount:3,extraAdminGrants:1,containerAllocations:4,backendStarts:2,peakContainers:3,peakBackendMain:1,volumeCount:2,networkCount:1,agentLogins:1,humanLoginCount:0,browserCount:1,contextCount:1,frontendListenerCount:1,generatedDatabaseCredentials:1,newApplicationCredentials:1,adminCredentialInitializations:1,historicalMigrationCalls:0,nativeBackupCreateCalls:1,nativeRestoreCalls:1,normalLogoutCalls:1};
const approval=()=>({source:'A147',runId:plan.runId,planSha256:plan.planSha256,mode:plan.mode,budget:structuredClone(plan.budget),operatorScope:structuredClone(operatorScope),approved:true,ready:true,initializeSeedAdmin:true,futureApprovalId:'OFFLINE_A147_ADMISSION_CONTRACT_ONLY'});

test('A147 proposal fixes exact scope budgets Codex operator and both backend phases',()=>{
 const scope=caseScope('A147','a14710190038');
 assert.equal(plan.task,'A147');assert.equal(plan.runId,'a14710190038');assert.equal(plan.mode,'restore_only');
 assert.equal(plan.runDir,'/private/tmp/a147-a14710190038');assert.deepEqual(plan.databases,[scope.database]);
 assert.equal(plan.evidenceRoot,'/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-real-a147-20261019-0038/actual/a147-a14710190038');
 assert.equal(plan.claimPath,'/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-real-a147-20261019-0038/claims/a147-a14710190038.json');
 assert.deepEqual(plan.operatorScope,operatorScope);assert.deepEqual(plan.budget,expectedBudget);assert.deepEqual(plan.historicalTargets,[]);
 assert.deepEqual(Object.keys(plan.backend.phaseConfigs),['upgrade-current','restore']);
 for(const phase of Object.values(plan.backend.phaseConfigs))assert.equal(phase.database,scope.database);
 assert.deepEqual(plan.manualScope,{task:'A147',tenantCode:scope.tenantCode,tenantId:scope.tenantId,backupName:null,requestAllowlist:[{method:'GET',path:'/api/system/session'},{method:'POST',path:'/api/system/account-sets/current/backups'}]});
 assert.equal(plan.actualReady,false);assert.equal(Object.hasOwn(plan,'authorization'),false);assert.equal(Object.hasOwn(plan,'privateInitialEnv'),false);
});

test('builder and entry reject A151 while builder refuses another run identity',async()=>{
 await assert.rejects(buildProposal({task:'A151'}),/A147_ONLY/);
 await assert.rejects(buildMigrationPlan({task:'A151',runId:'a15110190038'}),/A147_ONLY/);
 await assert.rejects(buildProposal({runId:'a14720261014'}),/A147_EXACT_RUN/);
});

test('every external runtime pin and required new source is included in the proposal',async()=>{
 const external=JSON.parse(await fs.readFile(packageRoot+'/stage/scripts/external-runtime-pins.json','utf8'));
 assert.equal(external.length,512);
 const pins=new Map(plan.inputPins.map(pin=>[pin.path,pin]));assert.equal(pins.size,plan.inputPins.length);
 for(const pin of external)assert.deepEqual(pins.get(pin.path),pin);
 for(const file of ['build-proposal.mjs','stage/scripts/migration-run.mjs','stage/scripts/a141-manual-provider.mjs','stage/scripts/helpers/agent-ui-login.mjs','stage/scripts/helpers/manual-browser-runtime.mjs','stage/scripts/a147-native-case.mjs'])assert(pins.has(packageRoot+'/'+file));
 assert.equal(pins.get(packageRoot+'/stage/scripts/a147-native-case.mjs').sha256,'720c5c48a11eef1ecb5b678f2f99319209617ca4c4814b9b62291345a85163ed');
});

test('proposal drift and removed external pin are refused before admission',async()=>{
 const changed=structuredClone(plan);changed.budget.backendStarts=3;
 await assert.rejects(admitMigrationPlan(changed,approval()),/frozen proposal\/input\/owner drift/);
 const missing=structuredClone(plan);missing.inputPins=missing.inputPins.filter(pin=>pin.path!==plan.browser.modulePath);
 assert.equal(missing.inputPins.length,plan.inputPins.length-1);
 await assert.rejects(admitMigrationPlan(missing,approval()),/frozen proposal\/input\/owner drift/);
});

test('old manualLogin or changed Codex authority and budgets cannot admit the plan',async()=>{
 await assert.rejects(admitMigrationPlan(plan,{...approval(),manualLogin:true}),/old manual login declaration refused/);
 await assert.rejects(admitMigrationPlan(plan,{...approval(),operatorScope:{...operatorScope,operator:'human'}}),/exact Codex UI authority required/);
 await assert.rejects(admitMigrationPlan(plan,{...approval(),budget:{...plan.budget,agentLogins:2}}),/exact resources must be approved/);
});

test('pure admission is one-use and returns only the exact A147 Codex authority',async()=>{
 const admitted=await admitMigrationPlan(plan,approval());
 assert.equal(admitted.task,'A147');assert.equal(admitted.approvedDriver,true);assert.deepEqual(admitted.authorization,{...operatorScope,ready:true});assert.equal(admitted.admission.backendCount,2);
 assert.equal(Object.hasOwn(admitted,'privateInitialEnv'),false);assert.equal(Object.hasOwn(admitted,'privateOwnerCapability'),false);
 await assert.rejects(admitMigrationPlan(plan,approval()),/one-use run already claimed/);
});
