import assert from 'node:assert/strict';
import {assemblyReadinessPolicy} from './assembly-substrate-ready.mjs';
import {configurationJarSha256,requiredPasswordResetDefaults,assertRequiredPasswordResetProperties} from './required-properties.mjs';
import {assertRetainedAdoption} from './retained-substrate.mjs';
import * as fs from 'node:fs/promises';
import {constants} from 'node:fs';
import path from 'node:path';
import {createOwnedFrontend} from './helpers/owned-frontend.mjs';
import {fileURLToPath} from 'node:url';
import {createHash,randomBytes,randomUUID,pbkdf2Sync} from 'node:crypto';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const sha=b=>createHash('sha256').update(b).digest('hex');
const lit=s=>"'"+String(s).replaceAll("'","''")+"'";
const publicSet='00000000-0000-0000-0000-000000000001';
const fixed=Object.freeze({pg:54276,redis:63276,backend:18276,frontend:15276});
const phase='a119-ui';
const recoveryRunId='ce9001a5bcd14a4e88e1b2942146a4bd';
const sourceRunId='02a626b321de4470bc8be14029a14be3';
const resourceOwner='a224-a119_ui-'+sourceRunId;
const retainedSubstrate=Object.freeze({
 sourceRunId,resourceOwner,
 pgContainerId:'4b58fdb8c8649bbd0f600f37e2aab127b022863b707ae6a186759c0e09d886c1',
 redisContainerId:'206db98752433f4e1eacf7b49cd5cfd5acba77157f564ec43a5434412a269ecf',
 networkId:'3be730166d2f0db5fd5a4f33a34d675620287ab99ea4010b15f2b4dc1c68bd2a',
 pgStartedAt:'2026-10-18T19:33:32.265046086Z',redisStartedAt:'2026-10-18T19:33:32.536354836Z',
 pgVolume:resourceOwner+'-pg',redisVolume:resourceOwner+'-redis',
 exitedBackendContainerId:'fe02759e85ffbd120bac76faca51fb23c5a691077593cb6f198921b54fd72228',
});
const agentAuthorization=runId=>({operator:'codex',normalUiLogin:true,originalForms:true,task:'A119_UI',runId,maxLogins:2});
export function defineAssemblyProposal({task,runId,assemblyManifestSha256,externalInputsSha256}){
 assert.equal(task,'A119_UI');assert.equal(runId,recoveryRunId,'A119_RECOVERY_RUN_REQUIRED');
 for(const x of [assemblyManifestSha256,externalInputsSha256])assert(/^[a-f0-9]{64}$/.test(x));
 const runDir='/private/tmp/a224-a119_ui-'+runId;
 return {
  version:1,status:'NOT_APPROVED',task,runId,sourceRunId,resourceOwner,resourceMode:'ADOPT_EXACT_RETAINED_SUBSTRATE',retainedSubstrate:{...retainedSubstrate},configurationJarSha256,oldPrivateFiles:'RETAIN',runDir,sourceRoot:runDir+'/project',assemblyManifestSha256,externalInputsSha256,
  ports:{...fixed},readiness:{...assemblyReadinessPolicy},approvedDriver:false,
  executionMode:'CODEX_NORMAL_UI_AUTH',operator:'codex',humanReadyClaim:false,
  admission:{approved:false,source:task,futureApprovalId:null},originalClauses:false,manualOriginalClauses:[],
  budget:{pgContainers:0,redisContainers:0,volumes:0,networks:0,adoptedPgContainers:1,adoptedRedisContainers:1,adoptedVolumes:2,adoptedNetworks:1,replacedExitedBackendContainers:1,frontendProxy:1,backendContainers:1,backendPeak:1,
   fixtureUsers:2,migrationSeedUsers:3,browserLaunches:2,browserPeak:1,browserContexts:2,contextPeak:1,
   agentSuccessfulLogins:2,agentSuccessfulLogouts:2,humanSuccessfulLogins:0,humanAdditionalSensitiveSubmissions:0,
   a119OwnedOldSalesOrders:1,a119OwnedOldSalesOrderLines:1,a119OrderCleanup:'exact-full-row-CAS-after-client-and-fence-drain',
   a119NumberingSequenceRewind:false,initialCredentialGeneration:true,databasePasswordGeneration:false,databasePasswordReset:false,oldPrivateFilesRemoved:0,automaticPasswordLogin:true,passwordSubmissionByTool:true,
   formalWrites:false,fullRegressionRuns:0,commits:0,automaticReruns:0,
   temporaryRequestFenceCapability:{activeProfile:'local',inventoryTestAdjustmentEnabled:true,allowedAccountSetCodes:['BLD-TEST'],inventoryAdjustmentRequests:0}},
  claimDirectory:runDir+'-approval',mode:'PROPOSAL_ONLY_NOT_AUTHORIZED'
 };
}
export function admitAssemblyProposal(proposal,approval){
 assert.deepEqual(proposal,defineAssemblyProposal(proposal),'ASSEMBLY_PROPOSAL_MUTATION');
 assert.equal(approval.status,'APPROVED');assert.match(approval.approvalId,/^[A-Za-z0-9_-]{1,100}$/);
 assert.equal(approval.task,proposal.task);assert.equal(approval.runId,proposal.runId);assert.equal(approval.scopeDigest,sha(JSON.stringify(proposal)));
 assert.equal(approval.assemblyManifestSha256,proposal.assemblyManifestSha256);assert.equal(approval.externalInputsSha256,proposal.externalInputsSha256);
 assert.deepEqual(approval.budget,proposal.budget);assert.equal(approval.oneRun,true);assert.equal(approval.initialProvisioning,false);
 assert.equal(approval.retainedSubstrateReuseApproved,true);assert.equal(approval.newBackendCreation,true);assert.equal(approval.replaceExitedBackend,true);
 assert.equal(approval.sourceRunId,sourceRunId);assert.equal(approval.resourceOwner,resourceOwner);assert.equal(approval.resourceMode,proposal.resourceMode);assert.deepEqual(approval.retainedSubstrate,proposal.retainedSubstrate);assert.equal(approval.oldPrivateFiles,'RETAIN');assert.equal(approval.configurationJarSha256,configurationJarSha256);
 assert.equal(approval.automaticPasswordLogin,true);assert.equal(approval.passwordSubmissionByTool,true);assert.equal(approval.formalWrites,false);
 assert.equal(approval.originalClauses,proposal.originalClauses);assert.deepEqual(approval.manualOriginalClauses,proposal.manualOriginalClauses);assert.equal(approval.claimDirectory,proposal.claimDirectory);
 assert.equal(approval.executionMode,proposal.executionMode);assert.equal(approval.operator,'codex');assert.equal(approval.normalUiLogin,true);assert.equal(approval.originalForms,true);assert.equal(approval.humanReadyClaim,false);
 return {...structuredClone(proposal),scopeDigest:approval.scopeDigest,approvedDriver:true,
  agentAuthorization:agentAuthorization(proposal.runId),
  admission:{source:proposal.task,approved:true,futureApprovalId:approval.approvalId,userCount:2,approvedUserLimit:2}};
}
function assertAdmittedPlan(plan){
 const proposal=defineAssemblyProposal(plan);
 for(const [key,value]of Object.entries(proposal))if(!['admission','approvedDriver'].includes(key))assert.deepEqual(plan[key],value,'ASSEMBLY_ADMITTED_PLAN_MUTATION');
 assert.equal(plan.scopeDigest,sha(JSON.stringify(proposal)));assert.equal(plan.approvedDriver,true);
 assert.match(plan.admission?.futureApprovalId,/^[A-Za-z0-9_-]{1,100}$/);
 assert.deepEqual(plan.admission,{source:'A119_UI',approved:true,futureApprovalId:plan.admission.futureApprovalId,userCount:2,approvedUserLimit:2});
 assert.deepEqual(plan.agentAuthorization,agentAuthorization(plan.runId));
}
async function assertAssemblyClaim(plan,fsIO){
 const dir=await fsIO.lstat(plan.claimDirectory);assert(dir.isDirectory()&&!dir.isSymbolicLink()&&dir.uid===process.getuid()&&(dir.mode&0o777)===0o700&&await fsIO.realpath(plan.claimDirectory)===plan.claimDirectory,'ASSEMBLY_CLAIM_DIRECTORY');
 const file=plan.claimDirectory+'/claim.json',st=await fsIO.lstat(file);
 assert(st.isFile()&&!st.isSymbolicLink()&&st.nlink===1&&st.uid===process.getuid()&&(st.mode&0o777)===0o600&&await fsIO.realpath(file)===file,'ASSEMBLY_CLAIM_FILE');
 assert.deepEqual(JSON.parse(await fsIO.readFile(file,'utf8')),{status:'CONSUMED_NO_AUTOMATIC_RETRY',runId:plan.runId,approvalId:plan.admission.futureApprovalId,scopeDigest:plan.scopeDigest},'ASSEMBLY_CLAIM_BINDING');
}
export async function claimAssemblyOnce(plan,approval,fsIO=fs){
 assertAdmittedPlan(plan);const admitted=admitAssemblyProposal(defineAssemblyProposal(plan),approval);assert.equal(plan.scopeDigest,admitted.scopeDigest);assert.deepEqual(plan.admission,admitted.admission);
 await fsIO.mkdir(plan.claimDirectory,{mode:0o700});const st=await fsIO.lstat(plan.claimDirectory);assert(st.isDirectory()&&!st.isSymbolicLink()&&st.uid===process.getuid()&&(st.mode&0o777)===0o700&&await fsIO.realpath(plan.claimDirectory)===plan.claimDirectory);
 const fd=await fsIO.open(plan.claimDirectory+'/claim.json',constants.O_CREAT|constants.O_EXCL|constants.O_WRONLY|constants.O_NOFOLLOW,0o600);try{await fd.writeFile(JSON.stringify({status:'CONSUMED_NO_AUTOMATIC_RETRY',runId:plan.runId,approvalId:approval.approvalId,scopeDigest:plan.scopeDigest})+'\n');await fd.sync();}finally{await fd.close();}const dir=await fsIO.open(plan.claimDirectory,'r');try{await dir.sync();}finally{await dir.close();}
}
async function privateDir(p,fsIO=fs){await fsIO.mkdir(p,{mode:0o700});const s=await fsIO.lstat(p);assert(s.isDirectory()&&!s.isSymbolicLink()&&s.uid===process.getuid()&&(s.mode&0o777)===0o700&&await fsIO.realpath(p)===p);}
async function writePrivate(p,text,created,fsIO=fs){await fsIO.writeFile(p,text,{flag:'wx',mode:0o600});const s=await fsIO.lstat(p);assert(s.isFile()&&!s.isSymbolicLink()&&s.nlink===1&&(s.mode&0o777)===0o600);created.push({path:p,dev:s.dev,ino:s.ino,sha256:sha(text)});}
export function renderAssemblyProperties(plan,dbPassword){
 assert(/^[A-Za-z0-9_-]{24,128}$/.test(dbPassword));const props={'spring.datasource.url':plan.pg.jdbcUrl,'spring.datasource.username':'jdy','spring.datasource.password':dbPassword,'spring.datasource.hikari.minimum-idle':0,'spring.datasource.hikari.maximum-pool-size':10,'spring.datasource.hikari.pool-name':'platform','spring.flyway.enabled':true,'spring.flyway.locations':'classpath:db/migration','spring.data.redis.host':plan.redis.host,'spring.data.redis.port':6379,'spring.data.redis.database':0,'spring.session.store-type':'redis','spring.session.redis.namespace':plan.target.redisNamespace,'server.servlet.session.timeout':'30m','server.port':8080,'server.address':'0.0.0.0','mybatis.configuration.map-underscore-to-camel-case':true,'jdy.dev-auth.enabled':false,'jdy.security.dev-open-api':false,'spring.profiles.active':'local','jdy.inventory.test-adjustment-api.enabled':true,'jdy.inventory.test-adjustment-api.allowed-account-set-codes':'BLD-TEST','jdy.security.password-reset.redis-host':plan.redis.host,'jdy.security.password-reset.redis-port':6379,'jdy.security.password-reset.redis-key-prefix':plan.target.passwordResetRedisPrefix,'jdy.security.password-reset.cleanup-fixed-delay-ms':3600000,'jdy.security.password-reset.cleanup-initial-delay-ms':3600000,...requiredPasswordResetDefaults};const text=Object.entries(props).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>k+'='+v).join('\n')+'\n';assertRequiredPasswordResetProperties(text,{jarSha256:plan.backend?.jarSha256,redisHost:plan.redis.host,redisPort:plan.redis.port,redisKeyPrefix:plan.target.passwordResetRedisPrefix});return text;
}
// This public-data gate can be run before claim, private allocation or native I/O.
export function assertAssemblyConfiguration(plan,external){
 const proposal=defineAssemblyProposal(plan);
 assert(plan.resourceOwner===proposal.resourceOwner&&plan.configurationJarSha256===configurationJarSha256,'A119_CONFIGURATION_SCOPE');
 assert(external?.jar?.sha256===configurationJarSha256,'A119_CONFIGURATION_JAR_MISMATCH');
 const configurationPlan={pg:{jdbcUrl:'jdbc:postgresql://'+resourceOwner+'-pg:5432/jdy_erp'},redis:{host:resourceOwner+'-redis',port:6379},target:{redisNamespace:'jdy:a224:'+plan.runId+':sessions',passwordResetRedisPrefix:'jdy:a224:{'+plan.runId+'-reset}'},backend:{jarSha256:external.jar.sha256}};
 renderAssemblyProperties(configurationPlan,'PURE_CONFIGURATION_PLACEHOLDER_32');
 return Object.freeze({kind:'A119_REQUIRED_CONFIGURATION_READY',runId:plan.runId,jarSha256:configurationJarSha256,requiredFieldsVerified:17,conservativeValuesVerified:true,privateAllocationStarted:false});
}
function assertRetainedSpecs(retained,plan,external){
 assert(retained&&retained.resourceOwner===resourceOwner&&retained.sourceRunId===sourceRunId&&retained.runId===plan.runId,'A119_RETAINED_INITIALIZER_SCOPE');
 assert(typeof retained.dbPassword==='string'&&/^[A-Za-z0-9_-]{43}$/.test(retained.dbPassword),'A119_RETAINED_DB_PASSWORD_FORMAT');
 assert(retained.network?.name===resourceOwner+'-network'&&retained.network.id===retainedSubstrate.networkId,'A119_RETAINED_NETWORK_SPEC');
 assert(Array.isArray(retained.volumes)&&retained.volumes.length===2&&new Set(retained.volumes.map(v=>v.role)).size===2,'A119_RETAINED_VOLUME_SPEC');
 assert(Array.isArray(retained.containers)&&retained.containers.length===2&&new Set(retained.containers.map(c=>c.role)).size===2,'A119_RETAINED_CONTAINER_SPEC');
 for(const role of ['pg','redis']){
  const volume=retained.volumes.find(v=>v.role===role),container=retained.containers.find(c=>c.role===role);
  assert(volume?.name===resourceOwner+'-'+role&&container?.name===resourceOwner+'-'+role,'A119_RETAINED_RESOURCE_NAME');
  assert(container.image===external.images[role==='pg'?'postgres:16':'redis:7'],'A119_RETAINED_IMAGE_SPEC');
  if(container.id!==undefined)assert(container.id===retainedSubstrate[role+'ContainerId'],'A119_RETAINED_CONTAINER_ID');
  assert.deepEqual(container.ports,[{host:'127.0.0.1',port:plan.ports[role],containerPort:role==='pg'?5432:6379}],'A119_RETAINED_PORT_SPEC');
  assert.deepEqual(container.mounts,[{volume:resourceOwner+'-'+role,target:role==='pg'?'/var/lib/postgresql/data':'/data'}],'A119_RETAINED_MOUNT_SPEC');
  assert.deepEqual(container.args,role==='pg'?[]:['redis-server','--appendonly','yes','--maxmemory','128mb','--maxmemory-policy','noeviction'],'A119_RETAINED_ARGS_SPEC');
 }
 assert(retained.pgReadiness?.cid===retainedSubstrate.pgContainerId&&retained.pgReadiness.startedAt===retainedSubstrate.pgStartedAt,'A119_RETAINED_READINESS');
}
const actorSpecs=[['normal','ADMIN'],['fault','ADMIN']];
// Metadata-only permanent records survive cancellation or partial copies. No
// passwords, configuration contents or private hash values enter these records.
export function createInitializationIO({plan,signal,fsIO=fs}){
 let sequence=0;const active=()=>signal?.throwIfAborted();
 const record=async(id,state,data)=>{const file=plan.claimDirectory+'/initialization-'+String(id).padStart(5,'0')+'-'+state.toLowerCase()+'.json';const fd=await fsIO.open(file,constants.O_CREAT|constants.O_EXCL|constants.O_WRONLY|constants.O_NOFOLLOW,0o600);try{await fd.writeFile(JSON.stringify({runId:plan.runId,state,...data})+'\n');await fd.sync();}finally{await fd.close();}const dir=await fsIO.open(plan.claimDirectory,'r');try{await dir.sync();}finally{await dir.close();}};
 const acquire=(kind,operation,targetIndex=0)=>async(...args)=>{active();const id=++sequence,target=args[targetIndex];assert(target===plan.runDir||target.startsWith(plan.runDir+'/'),'INITIALIZATION_OWNED_PATH');await record(id,'INTENT',{kind,path:target});active();let value;try{value=await operation(...args);}catch{await record(id,'FAILED_OR_PARTIAL',{kind,path:target});throw Error('INITIALIZATION_ACQUISITION_FAILED_OR_PARTIAL');}const st=await fsIO.lstat(target);await record(id,'COMPLETED',{kind,path:target,dev:st.dev,ino:st.ino,mode:st.mode&0o777});active();return value;};
 return {...fsIO,mkdir:acquire('DIRECTORY',(...a)=>fsIO.mkdir(...a)),copyFile:acquire('COPY',(...a)=>fsIO.copyFile(...a),1),chmod:acquire('MODE',(...a)=>fsIO.chmod(...a)),writeFile:acquire('PRIVATE_FILE',(...a)=>fsIO.writeFile(...a))};
}
// Called only after exact Codex approval, machine preflight and permanent claim.
// Copies immutable accepted inputs; creates random initial credentials privately.
export async function initializeAssemblyPrivate(plan,external,manifest,{signal,adoption,fsIO=fs}={}){
 signal?.throwIfAborted();assertAdmittedPlan(plan);assertAssemblyConfiguration(plan,external);const retained=assertRetainedAdoption(adoption,{runId:plan.runId,resourceOwner});assertRetainedSpecs(retained,plan,external);await assertAssemblyClaim(plan,fsIO);const fs=createInitializationIO({plan,signal,fsIO});
 const created=[];for(const p of [plan.runDir,plan.runDir+'/private',plan.runDir+'/journal',plan.sourceRoot,plan.runDir+'/backend-tmp',plan.runDir+'/control'])await privateDir(p,fs);
 Object.assign(plan,{formalProject:'/Users/linzhenyue/Projects/JDY 推理补完',owner:resourceOwner,createdAt:new Date().toISOString(),journalDirectory:plan.runDir+'/journal',privateDirectory:plan.runDir+'/private',evidenceRoot:plan.sourceRoot,toolPath:external.toolPath,commandTimeout:10000,stopTimeout:11000,launchTimeout:10000,sqlMaxBytes:8*1024*1024,docker:external.docker,inputPins:[...manifest.files],privateOwnerCapability:randomBytes(32).toString('hex'),privateFenceCapability:randomBytes(16).toString('hex')});
 plan.network=structuredClone(retained.network);plan.volumes=structuredClone(retained.volumes);plan.containers=structuredClone(retained.containers);plan.pgReadiness=structuredClone(retained.pgReadiness);
 plan.pg={user:'jdy',database:'jdy_erp',jdbcUrl:'jdbc:postgresql://'+plan.owner+'-pg:5432/jdy_erp'};plan.redis={database:0,host:plan.owner+'-redis',port:6379,exactKeys:[],exactPrefixes:[]};plan.scope={apiOrigin:'http://127.0.0.1:'+plan.ports.backend,frontendOrigin:'http://127.0.0.1:'+plan.ports.frontend};
 plan.target={runId:plan.runId,...plan.scope,repositoryRoot:plan.sourceRoot,frontendRoot:plan.sourceRoot+'/frontend/dist',backendRoot:plan.sourceRoot,databaseName:'jdy_erp',databaseUser:'jdy',postgresPort:plan.ports.pg,redisPort:plan.ports.redis,redisNamespace:'jdy:a224:'+plan.runId+':sessions',passwordResetRedisPrefix:'jdy:a224:{'+plan.runId+'-reset}'};
 const copied=[];async function copyPinned(pin,to){await fs.mkdir(path.dirname(to),{recursive:true,mode:0o700});await fs.copyFile(pin.path,to,constants.COPYFILE_EXCL);await fs.chmod(to,0o600);const b=await fs.readFile(to);assert.equal(sha(b),pin.sha256);const p={path:to,realpath:to,sha256:pin.sha256};copied.push(p);return p;}
 for(const pin of manifest.files.filter(p=>p.path.startsWith(root+'/stage/project/')))await copyPinned(pin,plan.sourceRoot+'/'+path.relative(root+'/stage/project',pin.path));
 const jar=await copyPinned(external.jar,plan.sourceRoot+'/backend.jar');const frontend=[];for(const pin of external.frontend)frontend.push(await copyPinned(pin,plan.target.frontendRoot+'/'+pin.relative));
 const controlSource=manifest.files.find(p=>p.path===root+'/stage/control/classes/FenceControl.class');assert(controlSource);const control=await copyPinned(controlSource,plan.runDir+'/control/FenceControl.class');
 plan.inputPins.push(...external.runtimeFiles,...copied);plan.frontend={distDirectory:plan.target.frontendRoot,pins:frontend};plan.backend={jar:jar.path,jarSha256:jar.sha256,jdk21:external.jdk21,jreImage:external.images['eclipse-temurin:21-jre'],sourceIsolated:true,noFormalWrites:true,port:plan.ports.backend,hostUid:process.getuid(),tmpPath:plan.runDir+'/backend-tmp',controlPath:plan.runDir+'/control',controlDirectory:{path:plan.runDir+'/control',realpath:plan.runDir+'/control',files:[{relative:'FenceControl.class',sha256:control.sha256}]},phaseConfigs:{}};
 const hashes={},actors={},logins=[];const encode=value=>{const salt=randomBytes(16),key=pbkdf2Sync(value,salt,600000,32,'sha256');try{return '{pbkdf2-sha256-v1}'+Buffer.concat([salt,key]).toString('hex');}finally{salt.fill(0);key.fill(0);}};
 for(const [key,roleCode]of actorSpecs){signal?.throwIfAborted();const password=randomBytes(24).toString('base64url'),username='r_a119_'+key+'_'+plan.runId;actors[key]={userId:randomUUID(),username,displayName:'A224 '+key,roleCode,generation:0,accountSetId:publicSet,accountSetCode:'BLD-TEST'};hashes[key]=encode(password);logins.push({role:key,username,initialPassword:password});}
 const dbPassword=retained.dbPassword;plan.privateInitialEnv={POSTGRES_DB:'jdy_erp',POSTGRES_USER:'jdy',POSTGRES_PASSWORD:dbPassword};plan.initialActorHashes=hashes;plan.initialActors=actors;plan.loginCredentialFile=plan.runDir+'/private/login-credentials.json';
 await writePrivate(plan.loginCredentialFile,JSON.stringify({accountSet:'BLD-TEST',actors:logins},null,2)+'\n',created,fs);
 const properties=renderAssemblyProperties(plan,dbPassword);await privateDir(plan.runDir+'/'+phase,fs);const configPath=plan.runDir+'/'+phase+'/backend.properties';await writePrivate(configPath,properties,created,fs);const pin={path:configPath,realpath:configPath,sha256:sha(properties)};plan.inputPins.push(pin);plan.backend.phaseConfigs[phase]={port:plan.ports.backend,configPath,sha256:pin.sha256,expectedProperties:properties};
 plan.fence={capability:plan.privateFenceCapability,mountTarget:'/run/a112',ownerDirectory:plan.backend.tmpPath,actorPins:Object.values(actors)};
 plan.caseActors=actors;
 signal?.throwIfAborted();return {plan,created};
}
export function actorBootstrapSql(plan,keys){
 assert(keys.length&&keys.every(k=>plan.initialActors[k]));let sql="BEGIN; SET LOCAL lock_timeout='5s'; LOCK TABLE public.sys_user,public.sys_user_role,public.sys_user_account_set,public.sys_account_set IN SHARE ROW EXCLUSIVE MODE;";
 for(const key of keys){const a=plan.initialActors[key],h=plan.initialActorHashes[key];assert(/^\{pbkdf2-sha256-v1\}[a-f0-9]{96}$/.test(h));const id=lit(a.userId)+'::uuid',aid=lit(a.accountSetId)+'::uuid';sql+=`DO $guard$ BEGIN IF EXISTS(SELECT 1 FROM public.sys_user WHERE id=${id} OR username=${lit(a.username)}) OR (SELECT count(*) FROM public.sys_role WHERE code=${lit(a.roleCode)} AND enabled)<>1 OR NOT EXISTS(SELECT 1 FROM public.sys_account_set WHERE id=${aid} AND code=${lit(a.accountSetCode)} AND enabled) THEN RAISE EXCEPTION 'ASSEMBLY_ACTOR_SCOPE'; END IF; END $guard$; INSERT INTO public.sys_user(id,username,display_name,password_hash,enabled,default_account_set_id,created_by,updated_by,session_generation) VALUES(${id},${lit(a.username)},${lit(a.displayName)},${lit(h)},TRUE,${aid},${id},${id},0); INSERT INTO public.sys_user_role(user_id,role_id) SELECT ${id},id FROM public.sys_role WHERE code=${lit(a.roleCode)} AND enabled; INSERT INTO public.sys_user_account_set(user_id,account_set_id,role_code,is_default,enabled) VALUES(${id},${aid},${lit(a.roleCode==='ADMIN'?'ADMIN':'MEMBER')},TRUE,TRUE);`;}
 return sql+`COMMIT; SELECT json_build_object('terminal','COMMIT','actorCount',${keys.length});`;
}
export async function writeAssemblyNativeOwner(plan,io){
 const actor=Object.values(plan.initialActors)[0],lock=plan.backend.tmpPath+'/jdy-erp-regression-suite.lock';await privateDir(lock);await privateDir(lock+'/private');const p=await io.command('/bin/ps',['-p',String(process.pid),'-o','lstart=','-o','command='],{env:{PATH:plan.toolPath},timeout:10000});assert(p.closed&&!p.timedOut&&p.code===0);const fingerprint=sha(p.out.trim());const owner={acquiredAt:plan.createdAt,artifactBaseline:null,childDetachedSpawnLedger:null,diagnosticError:'',latestPublication:null,childPid:process.pid,childProcessFingerprint:fingerprint,childProcessGuardToken:'',childProcessLedger:[],childScript:root+'/stage/scripts/assembled-entry.mjs',executionBaseline:plan.inputPins,ownerRevision:1,parentProcessFingerprint:fingerprint,pid:process.pid,requestFenceControlDigest:sha(plan.fence.capability),requestFenceGeneration:actor.generation,runId:plan.runId,secretDir:'/tmp/jdy-erp-regression-suite.lock/private',state:'running-child',tier:plan.task,updatedAt:new Date().toISOString(),userId:actor.userId,username:actor.username};await fs.writeFile(lock+'/owner.json',JSON.stringify(owner)+'\n',{flag:'wx',mode:0o600});
}
export async function startAssemblyProxy(plan,io,signal){
 signal?.throwIfAborted();assert(await io.fixedPortEmpty(plan.ports.frontend));const frontend=createOwnedFrontend({...plan.scope,...plan.frontend,signal});
 try{await frontend.start();const identity=await io.captureHost({pid:process.pid},{port:plan.ports.frontend});plan.proxy={...identity,receiptPath:plan.runDir+'/proxy-receipt.json'};
 await fs.writeFile(plan.proxy.receiptPath,JSON.stringify({runId:plan.runId,apiOrigin:plan.scope.apiOrigin,root:plan.target.frontendRoot,pid:identity.pid,port:plan.ports.frontend})+'\n',{mode:0o600,flag:'wx'});
 return {close:async()=>{await io.observeExactProxy(plan.proxy);const receipt=await frontend.close();assert(frontend.drained());assert(await io.fixedPortEmpty(plan.ports.frontend));return receipt;}};}catch(error){await frontend.close();assert(frontend.drained());throw error;}
}
export async function waitAssemblyHealth(plan,backend,signal){for(let i=0;i<90;i++){signal?.throwIfAborted();await backend.observeBackendContainer();try{const r=await fetch(plan.scope.apiOrigin+'/api/system/session',{redirect:'error',signal:AbortSignal.timeout(1000)});const d=await r.json();if(r.status===200&&d.authenticated===false)return;}catch{}await new Promise(r=>setTimeout(r,1000));}throw Error('ASSEMBLY_HEALTH_TIMEOUT');}
export async function provisionAssemblyActors(plan,io,runtime,backend,chromium,signal){signal?.throwIfAborted();
 assertAdmittedPlan(plan);assert.deepEqual(Object.keys(plan.initialActors).sort(),['fault','normal']);
 const statement=actorBootstrapSql(plan,['normal','fault']);
 io.registerFrozenStatement({owner:plan.task,statement,sha256:sha(statement),privateOwnerCapability:plan.privateOwnerCapability});
 const made=JSON.parse(await runtime.pg.exec(statement));assert.equal(made.terminal,'COMMIT');assert.equal(made.actorCount,2);
}
export async function cleanupAssemblyPrivate(created,fsIO=fs){for(const pin of created){const s=await fsIO.lstat(pin.path);assert(s.isFile()&&!s.isSymbolicLink()&&s.nlink===1&&(s.mode&0o777)===0o600&&s.dev===pin.dev&&s.ino===pin.ino);assert.equal(sha(await fsIO.readFile(pin.path)),pin.sha256);await fsIO.unlink(pin.path);}}
