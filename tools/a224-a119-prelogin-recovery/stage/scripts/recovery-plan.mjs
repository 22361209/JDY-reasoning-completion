import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {configurationJarSha256} from './required-properties.mjs';
export const SOURCE_RUN='f1454aea9d484aeea2479ac98adc1052';
export const RECOVERY_ATTEMPT='b7dbd0adb3f7437d8449d056d3791432';
export const RESOURCE_OWNER='a224-a119_ui-'+SOURCE_RUN;
export const RECOVERY_RUN_DIR='/private/tmp/a224-a119_ui-recovery-'+RECOVERY_ATTEMPT;
export const CREDENTIAL_RUN_DIR='/private/tmp/'+RESOURCE_OWNER;
export const RECOVERY_PHASE='a119-recovery-'+RECOVERY_ATTEMPT.slice(0,12);
export const RECOVERY_MODE='RETAINED_OWNED_PRELOGIN_SUBSTRATE';
const digest=x=>createHash('sha256').update(x).digest('hex');
const ACTORS=Object.freeze(Object.fromEntries([['normal','0f71c70d-ed18-4c16-a267-6b17feecdf30'],['fault','210689be-6a0f-4e7a-89e6-5638679c6cdc']].map(([label,userId])=>[label,Object.freeze({userId,username:'r_a119_'+label+'_'+SOURCE_RUN,displayName:'A224 '+label,roleCode:'ADMIN',generation:0,accountSetId:'00000000-0000-0000-0000-000000000001',accountSetCode:'BLD-TEST'})])));
export function defineRecoveryProposal({task,runId,attemptId,assemblyManifestSha256,externalInputsSha256}){
 assert.equal(task,'A119_UI');assert.equal(runId,SOURCE_RUN);assert.equal(attemptId,RECOVERY_ATTEMPT);for(const s of [assemblyManifestSha256,externalInputsSha256])assert(/^[a-f0-9]{64}$/.test(s));
 return {version:1,status:'NOT_APPROVED',task,runId,sourceRunId:SOURCE_RUN,attemptId,resourceOwner:RESOURCE_OWNER,resourceMode:RECOVERY_MODE,configurationJarSha256,oldPrivateFiles:'RETAIN',runDir:RECOVERY_RUN_DIR,sourceRoot:RECOVERY_RUN_DIR+'/project',assemblyManifestSha256,externalInputsSha256,ports:{pg:54277,redis:63277,backend:18277,frontend:15277},approvedDriver:false,executionMode:'CODEX_NORMAL_UI_AUTH',operator:'codex',humanReadyClaim:false,admission:{approved:false,source:task,futureApprovalId:null},originalClauses:false,manualOriginalClauses:[],budget:{pgContainers:0,redisContainers:0,volumes:0,networks:0,frontendProxy:1,backendContainers:1,backendPeak:1,migrationBackendContainers:0,businessBackendContainers:1,fixtureUsers:0,existingOwnedActors:2,migrationSeedUsers:3,browserLaunches:2,browserPeak:1,browserContexts:2,contextPeak:1,agentSuccessfulLogins:2,agentSuccessfulLogouts:2,humanSuccessfulLogins:0,humanAdditionalSensitiveSubmissions:0,a119OwnedSaleProducts:1,a119OwnedSaleProductAudits:1,a119OwnedProductCreateApis:1,a119OwnedProductAuditApis:1,a119OwnedMasterDataAuditRows:2,a119OwnedProductCleanup:'exact-full-row-CAS-after-owned-order-and-client-fence-drain',a119ProductSequenceRewind:false,a119OwnedOldSalesOrders:1,a119OwnedOldSalesOrderLines:1,a119OrderCleanup:'exact-full-row-CAS-after-client-and-fence-drain',a119NumberingSequenceRewind:false,initialCredentialGeneration:false,databasePasswordGeneration:false,databasePasswordReset:false,oldPrivateFilesRemoved:0,automaticPasswordLogin:true,passwordSubmissionByTool:true,formalWrites:false,fullRegressionRuns:0,commits:0,automaticReruns:0,temporaryRequestFenceCapability:{activeProfile:'local',inventoryTestAdjustmentEnabled:true,allowedAccountSetCodes:['BLD-TEST'],inventoryAdjustmentRequests:0}},claimDirectory:RECOVERY_RUN_DIR+'-approval',mode:'PROPOSAL_ONLY_NOT_AUTHORIZED'};
}
export function admitRecoveryProposal(proposal,approval){
 assert.deepEqual(proposal,defineRecoveryProposal(proposal));assert.equal(approval.status,'APPROVED');assert.match(approval.approvalId,/^[A-Za-z0-9_-]{1,100}$/);assert.equal(approval.scopeDigest,digest(JSON.stringify(proposal)));
 for(const key of ['task','runId','sourceRunId','attemptId','assemblyManifestSha256','externalInputsSha256','resourceOwner','resourceMode','oldPrivateFiles','configurationJarSha256','originalClauses','claimDirectory','executionMode','operator','humanReadyClaim'])assert.deepEqual(approval[key],proposal[key]);
 assert.deepEqual(approval.budget,proposal.budget);assert.deepEqual(approval.manualOriginalClauses,proposal.manualOriginalClauses);
 for(const key of ['oneRun','retainedSubstrateReuseApproved','automaticPasswordLogin','passwordSubmissionByTool','normalUiLogin','originalForms'])assert.equal(approval[key],true);
 for(const key of ['initialProvisioning','formalWrites','actorBootstrap','passwordReset'])assert.equal(approval[key],false);
 return {...structuredClone(proposal),scopeDigest:approval.scopeDigest,approvedDriver:true,agentAuthorization:{operator:'codex',normalUiLogin:true,originalForms:true,task:'A119_UI',runId:SOURCE_RUN,maxLogins:2},admission:{source:'A119_UI',approved:true,futureApprovalId:approval.approvalId,userCount:2,approvedUserLimit:2}};
}
export function assertRecoveryPlan(plan){
 const proposal=defineRecoveryProposal(plan);for(const [k,v]of Object.entries(proposal))if(!['admission','approvedDriver'].includes(k))assert.deepEqual(plan[k],v);
 assert.equal(plan.scopeDigest,digest(JSON.stringify(proposal)));assert.equal(plan.approvedDriver,true);assert.match(plan.admission?.futureApprovalId,/^[A-Za-z0-9_-]{1,100}$/);assert.deepEqual(plan.admission,{source:'A119_UI',approved:true,futureApprovalId:plan.admission.futureApprovalId,userCount:2,approvedUserLimit:2});assert.deepEqual(plan.agentAuthorization,{operator:'codex',normalUiLogin:true,originalForms:true,task:'A119_UI',runId:SOURCE_RUN,maxLogins:2});
}
// Used by the real entry before read-only admission and by the real initializer.
// Only public, receipt-pinned actor identities are materialized here.
export function bindRecoveryPublicPlan(plan,{external,manifest}){
 assertRecoveryPlan(plan);assert.equal(external.jar.sha256,configurationJarSha256);assert(Array.isArray(manifest.files));
 Object.assign(plan,{formalProject:'/Users/linzhenyue/Projects/JDY 推理补完',owner:RESOURCE_OWNER,journalDirectory:plan.runDir+'/journal',privateDirectory:plan.runDir+'/private',evidenceRoot:plan.sourceRoot,toolPath:external.toolPath,commandTimeout:15000,stopTimeout:15000,launchTimeout:10000,sqlMaxBytes:8*1024*1024,docker:external.docker,inputPins:[...manifest.files],createdAt:new Date().toISOString()});
 plan.network={name:RESOURCE_OWNER+'-network',id:'cb2003a984cb153b8c764f47c7751a2642605ea9ad86096cc4524dcf4576ddd7'};
 plan.volumes=['pg','redis'].map(role=>({role,name:RESOURCE_OWNER+'-'+role}));
 plan.containers=[{role:'pg',name:RESOURCE_OWNER+'-pg',image:external.images['postgres:16'],ports:[{host:'127.0.0.1',port:54277,containerPort:5432}],mounts:[{volume:RESOURCE_OWNER+'-pg',target:'/var/lib/postgresql/data'}],initialEnvNames:['POSTGRES_DB','POSTGRES_USER','POSTGRES_PASSWORD'],args:[]},{role:'redis',name:RESOURCE_OWNER+'-redis',image:external.images['redis:7'],ports:[{host:'127.0.0.1',port:63277,containerPort:6379}],mounts:[{volume:RESOURCE_OWNER+'-redis',target:'/data'}],args:['redis-server','--appendonly','yes','--maxmemory','128mb','--maxmemory-policy','noeviction']}];
 plan.pg={user:'jdy',database:'jdy_erp',jdbcUrl:'jdbc:postgresql://'+RESOURCE_OWNER+'-pg:5432/jdy_erp'};plan.redis={database:0,host:RESOURCE_OWNER+'-redis',port:6379,exactKeys:[],exactPrefixes:[]};plan.scope={apiOrigin:'http://127.0.0.1:18277',frontendOrigin:'http://127.0.0.1:15277'};
 plan.target={runId:SOURCE_RUN,...plan.scope,repositoryRoot:plan.sourceRoot,frontendRoot:plan.sourceRoot+'/frontend/dist',backendRoot:plan.sourceRoot,databaseName:'jdy_erp',databaseUser:'jdy',postgresPort:54277,redisPort:63277,redisNamespace:'jdy:a224:'+SOURCE_RUN+':sessions',passwordResetRedisPrefix:'jdy:a224:{'+SOURCE_RUN+'-reset}'};
 plan.backend={jar:plan.sourceRoot+'/backend.jar',jarSha256:external.jar.sha256,jdk21:external.jdk21,jreImage:external.images['eclipse-temurin:21-jre'],sourceIsolated:true,noFormalWrites:true,port:18277,hostUid:process.getuid(),tmpPath:plan.runDir+'/backend-tmp',controlPath:plan.runDir+'/control',phaseConfigs:{}};
 plan.initialActors=structuredClone(ACTORS);plan.caseActors=structuredClone(ACTORS);plan.loginCredentialFile=CREDENTIAL_RUN_DIR+'/private/login-credentials.json';
 return plan;
}
