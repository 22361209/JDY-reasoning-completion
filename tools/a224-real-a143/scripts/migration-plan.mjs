import assert from 'node:assert/strict';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {readFileSync} from 'node:fs';
import {caseIdentity,manualScope,digest,canonical} from './case-common.mjs';
export const packageRoot=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
export const sharedRoot=path.resolve(packageRoot,'../a224-real-a141/stage');
export const workspaceRoot='/Users/linzhenyue/Documents/Codex/2026-10-05/task';
export const evidenceBase=workspaceRoot+'/a224-real-a143-20261019-0022';
export const operatorScope=Object.freeze({operator:'codex',normalUiPassword:true,userGrant:'user_authorized_20261018_codex_normal_ui_login'});
const images={pg:'sha256:081f1bc7bd5e143dbb6e487b710bbc27712cdcfaced4c071b8e47349aa1b4171',redis:'sha256:33d7c9a245edd95e6703a0addbeaa48fe40c3b3b4783627a72085155462ebfdb',jre:'sha256:cff19e6215689161eb6162c11b86b0c60ddf802164f2eaf48d570f8fb79a36c5'};
export const budget=Object.freeze({databaseCount:1,userCount:3,extraAdminGrants:1,containerAllocations:3,backendStarts:1,peakContainers:3,peakBackendMain:1,volumeCount:2,networkCount:1,agentLogins:1,generatedDatabaseCredentials:1,newApplicationCredentials:1,adminCredentialInitializations:1});
export function defineMigrationPlan({task,runId,dependencies}){
 assert(task==='A143','A143_ONLY_PACKAGE');
 const scope=caseIdentity(task,runId),owner=`${task.toLowerCase()}-${runId}`;
 assert(dependencies&&Array.isArray(dependencies.inputPins)&&dependencies.inputPins.length>0,'frozen dependency list required');
 assert(dependencies.frontend.assetRoot===sharedRoot+'/frontend/dist'&&dependencies.frontend.files.length===375,'exact shared frontend required');
 const runDir=`/private/tmp/${owner}`,evidenceRoot=`${evidenceBase}/actual/${owner}`;
 const template=readFileSync(new URL('./BACKEND-TEMPLATE.properties',import.meta.url),'utf8');
 const properties=template.replaceAll('@@OWNER@@',owner).replaceAll('@@DATABASE@@',scope.database).replaceAll('@@TASK@@',task.toLowerCase()).replaceAll('@@RUNID@@',runId);
 const plan={task,runId,operatorScope,mode:'current_tenant_only',owner,workspaceRoot,sourceRoot:sharedRoot,evidenceRoot,runDir,journalDirectory:runDir+'/journal',manualScope:manualScope(task,runId),manualAdminBootstrap:{kind:"initialize-existing-seed-admin-once",database:scope.database,username:"admin",credentialPath:runDir+"/manual-admin.txt",algorithm:"pbkdf2-sha256-v1"},
  docker:{socket:'unix:///Users/linzhenyue/.docker/run/docker.sock',daemonId:'1bce7378-0b88-44f3-b830-75868814963a'},
  toolPath:'/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin',commandTimeout:10000,stopTimeout:10000,healthTimeout:120000,maxValidationWallMs:1800000,sqlMaxBytes:120*1024,pgReadyTimeout:60000,pgReadyProbeTimeout:2000,pgReadyInterval:250,
  images,ports:{pg:54280,redis:63280,backend:18280,frontend:15280},databases:[scope.database],budget,
  pg:{database:'postgres',user:'jdy',hostPort:54280,jdbcUrl:`jdbc:postgresql://${owner}-pg:5432/postgres`},redis:{host:owner+'-redis',port:6379,exactKeys:[]},
  containers:[{role:'pg',name:owner+'-pg',image:images.pg,ports:[{host:'127.0.0.1',port:54280,containerPort:5432}],mounts:[{volume:owner+'-pg',target:'/var/lib/postgresql/data'}],initialEnvNames:['POSTGRES_USER','POSTGRES_PASSWORD','POSTGRES_DB'],args:[]},{role:'redis',name:owner+'-redis',image:images.redis,ports:[{host:'127.0.0.1',port:63280,containerPort:6379}],mounts:[{volume:owner+'-redis',target:'/data'}],args:[]}],
  volumes:[{name:owner+'-pg'},{name:owner+'-redis'}],network:{name:owner+'-network'},clientOwners:[],
  backend:{port:18280,jdk21:'/opt/homebrew/Cellar/openjdk@21/21.0.11/libexec/openjdk.jdk/Contents/Home/bin/java',jar:workspaceRoot+'/a223-mac-drill-20261009/project/backend/target/jdy-erp-0.0.1-SNAPSHOT.jar',jarSha256:'daa37ae4174339d7ea0caed281cb0b835712a68726e289554aab8499007e65f1',sourceIsolated:true,noFormalWrites:true,jreImage:images.jre,hostUid:process.getuid(),controlPath:runDir+'/control',controlDirectory:{path:runDir+'/control',realpath:runDir+'/control',files:[],noFence:true},tmpPath:runDir+'/tmp',phaseConfigs:{'current-tenant':{database:scope.database,port:18280,configPath:runDir+'/current-tenant/backend.properties',expectedProperties:properties,sha256:digest(properties)}}},
  frontend:structuredClone(dependencies.frontend),browser:structuredClone(dependencies.browser),inputPins:structuredClone(dependencies.inputPins),dependenciesSha256:digest(dependencies)};
 for(const file of [plan.backend.jar,plan.backend.jdk21,plan.browser.modulePath,plan.browser.executablePath,packageRoot+'/build-proposal.mjs',packageRoot+'/scripts/a142-case.mjs',packageRoot+'/scripts/a143-case.mjs',sharedRoot+'/scripts/a141-pinned-browser.mjs',sharedRoot+'/scripts/a141-seed-admin.mjs',sharedRoot+'/scripts/helpers/manual-browser-runtime.mjs',sharedRoot+'/scripts/helpers/manual-api-sessions.mjs',packageRoot+'/scripts/migration-run.mjs',packageRoot+'/scripts/migration-plan.mjs',packageRoot+'/scripts/'+task.toLowerCase()+'-case.mjs',packageRoot+'/scripts/case-common.mjs',packageRoot+'/scripts/BACKEND-TEMPLATE.properties',sharedRoot+'/scripts/a141-native.mjs',packageRoot+'/scripts/agent-provider.mjs',packageRoot+'/scripts/helpers/agent-ui-login.mjs',sharedRoot+'/scripts/a141-frontend.mjs',sharedRoot+'/scripts/migration-native-profiles.mjs',sharedRoot+'/scripts/local-runtime.mjs'])assert(plan.inputPins.some(p=>p.path===file),'required pin missing: '+file);
 assert(plan.inputPins.find(p=>p.path===plan.backend.jar).sha256===plan.backend.jarSha256,'accepted jar source mismatch');
 assert(plan.inputPins.every(p=>p.path===p.realpath&&/^[a-f0-9]{64}$/.test(p.sha256)),'canonical dependency pins');
 plan.manualScopeSha256=digest(plan.manualScope);plan.planSha256=digest(plan);return Object.freeze(plan);
}
const claims=new Set();
export function admitMigrationPlan(proposal,approval){
 const dependencies={inputPins:proposal.inputPins,frontend:proposal.frontend,browser:proposal.browser};
 const rebuilt=defineMigrationPlan({task:proposal.task,runId:proposal.runId,dependencies});
 assert.deepEqual(canonical(rebuilt),canonical(proposal),'proposal must reconstruct exactly');
 assert(approval?.source===proposal.task&&approval.runId===proposal.runId&&approval.planSha256===proposal.planSha256&&approval.mode==='current_tenant_only'&&approval.approved===true&&approval.ready===true&&!Object.hasOwn(approval,'manualLogin')&&canonical(approval.operatorScope)&&JSON.stringify(canonical(approval.operatorScope))===JSON.stringify(canonical(operatorScope))&&approval.initializeSeedAdmin===true&&typeof approval.futureApprovalId==='string'&&approval.futureApprovalId.length>0,'exact Codex operator approval and ready plan required');
 assert.deepEqual(canonical(approval.budget),canonical(budget),'exact budget approval required');
 const key=proposal.task+':'+proposal.runId;assert(!claims.has(key),'one use plan already claimed');claims.add(key);
 const plan=structuredClone(proposal);plan.approvedDriver=true;plan.authorization={ready:true,...operatorScope};plan.admission={source:plan.task,approved:true,futureApprovalId:approval.futureApprovalId,userCount:3,approvedUserLimit:3,backendCount:1,initializeSeedAdmin:true};return plan;
}
