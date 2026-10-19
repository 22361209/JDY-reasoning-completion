import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import {constants} from 'node:fs';
import path from 'node:path';
import {createOwnedFrontend} from './helpers/owned-frontend.mjs';
import {fileURLToPath} from 'node:url';
import {createHash,randomBytes} from 'node:crypto';
import {configurationJarSha256,requiredPasswordResetDefaults,assertRequiredPasswordResetProperties} from './required-properties.mjs';
import {defineRecoveryProposal,admitRecoveryProposal,assertRecoveryPlan,bindRecoveryPublicPlan,SOURCE_RUN,RECOVERY_ATTEMPT,RESOURCE_OWNER,RECOVERY_PHASE} from './recovery-plan.mjs';
import {assertPreloginRecoveryPrepared} from './prelogin-recovery.mjs';
export {defineRecoveryProposal as defineAssemblyProposal,admitRecoveryProposal as admitAssemblyProposal};
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const sha=b=>createHash('sha256').update(b).digest('hex');
const resourceOwner=RESOURCE_OWNER,phase=RECOVERY_PHASE;
const assertAdmittedPlan=assertRecoveryPlan;
const claimValue=plan=>({status:'CONSUMED_NO_AUTOMATIC_RETRY',runId:SOURCE_RUN,sourceRunId:SOURCE_RUN,attemptId:RECOVERY_ATTEMPT,approvalId:plan.admission.futureApprovalId,scopeDigest:plan.scopeDigest});
async function assertAssemblyClaim(plan,fsIO){
 const dir=await fsIO.lstat(plan.claimDirectory);assert(dir.isDirectory()&&!dir.isSymbolicLink()&&dir.uid===process.getuid()&&(dir.mode&0o777)===0o700&&await fsIO.realpath(plan.claimDirectory)===plan.claimDirectory);
 const file=plan.claimDirectory+'/claim.json',st=await fsIO.lstat(file);assert(st.isFile()&&!st.isSymbolicLink()&&st.nlink===1&&st.uid===process.getuid()&&(st.mode&0o777)===0o600&&await fsIO.realpath(file)===file);assert.deepEqual(JSON.parse(await fsIO.readFile(file,'utf8')),claimValue(plan));
}
export async function claimAssemblyOnce(plan,approval,fsIO=fs){
 assertRecoveryPlan(plan);const admitted=admitRecoveryProposal(defineRecoveryProposal(plan),approval);assert.equal(plan.scopeDigest,admitted.scopeDigest);assert.deepEqual(plan.admission,admitted.admission);
 await fsIO.mkdir(plan.claimDirectory,{mode:0o700});const st=await fsIO.lstat(plan.claimDirectory);assert(st.isDirectory()&&!st.isSymbolicLink()&&st.uid===process.getuid()&&(st.mode&0o777)===0o700&&await fsIO.realpath(plan.claimDirectory)===plan.claimDirectory);
 const fd=await fsIO.open(plan.claimDirectory+'/claim.json',constants.O_CREAT|constants.O_EXCL|constants.O_WRONLY|constants.O_NOFOLLOW,0o600);try{await fd.writeFile(JSON.stringify(claimValue(plan))+'\n');await fd.sync();}finally{await fd.close();}const dir=await fsIO.open(plan.claimDirectory,'r');try{await dir.sync();}finally{await dir.close();}
}
async function privateDir(p,fsIO=fs){await fsIO.mkdir(p,{mode:0o700});const s=await fsIO.lstat(p);assert(s.isDirectory()&&!s.isSymbolicLink()&&s.uid===process.getuid()&&(s.mode&0o777)===0o700&&await fsIO.realpath(p)===p);}
async function writePrivate(p,text,created,fsIO=fs){await fsIO.writeFile(p,text,{flag:'wx',mode:0o600});const s=await fsIO.lstat(p);assert(s.isFile()&&!s.isSymbolicLink()&&s.nlink===1&&(s.mode&0o777)===0o600);created.push({path:p,dev:s.dev,ino:s.ino,sha256:sha(text)});}
export function renderAssemblyProperties(plan,dbPassword){
 assert(/^[A-Za-z0-9_-]{24,128}$/.test(dbPassword));const props={'spring.datasource.url':plan.pg.jdbcUrl,'spring.datasource.username':'jdy','spring.datasource.password':dbPassword,'spring.datasource.hikari.minimum-idle':0,'spring.datasource.hikari.maximum-pool-size':10,'spring.datasource.hikari.pool-name':'platform','spring.flyway.enabled':true,'spring.flyway.locations':'classpath:db/migration','spring.data.redis.host':plan.redis.host,'spring.data.redis.port':6379,'spring.data.redis.database':0,'spring.session.store-type':'redis','spring.session.redis.namespace':plan.target.redisNamespace,'server.servlet.session.timeout':'30m','server.port':8080,'server.address':'0.0.0.0','mybatis.configuration.map-underscore-to-camel-case':true,'jdy.dev-auth.enabled':false,'jdy.security.dev-open-api':false,'spring.profiles.active':'local','jdy.inventory.test-adjustment-api.enabled':true,'jdy.inventory.test-adjustment-api.allowed-account-set-codes':'BLD-TEST','jdy.security.password-reset.redis-host':plan.redis.host,'jdy.security.password-reset.redis-port':6379,'jdy.security.password-reset.redis-key-prefix':plan.target.passwordResetRedisPrefix,'jdy.security.password-reset.cleanup-fixed-delay-ms':3600000,'jdy.security.password-reset.cleanup-initial-delay-ms':3600000,...requiredPasswordResetDefaults};const text=Object.entries(props).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>k+'='+v).join('\n')+'\n';assertRequiredPasswordResetProperties(text,{jarSha256:plan.backend?.jarSha256,redisHost:plan.redis.host,redisPort:plan.redis.port,redisKeyPrefix:plan.target.passwordResetRedisPrefix});return text;
}
// This public-data gate can be run before claim, private allocation or native I/O.
export function assertAssemblyConfiguration(plan,external){
 const proposal=defineRecoveryProposal(plan);
 assert(plan.resourceOwner===proposal.resourceOwner&&plan.configurationJarSha256===configurationJarSha256,'A119_CONFIGURATION_SCOPE');
 assert(external?.jar?.sha256===configurationJarSha256,'A119_CONFIGURATION_JAR_MISMATCH');
 const configurationPlan={pg:{jdbcUrl:'jdbc:postgresql://'+resourceOwner+'-pg:5432/jdy_erp'},redis:{host:resourceOwner+'-redis',port:6379},target:{redisNamespace:'jdy:a224:'+plan.runId+':sessions',passwordResetRedisPrefix:'jdy:a224:{'+plan.runId+'-reset}'},backend:{jarSha256:external.jar.sha256}};
 renderAssemblyProperties(configurationPlan,'PURE_CONFIGURATION_PLACEHOLDER_32');
 return Object.freeze({kind:'A119_REQUIRED_CONFIGURATION_READY',runId:plan.runId,attemptId:plan.attemptId,jarSha256:configurationJarSha256,requiredFieldsVerified:17,conservativeValuesVerified:true,privateAllocationStarted:false});
}
export function createInitializationIO({plan,signal,fsIO=fs}){
 let sequence=0;const active=()=>signal?.throwIfAborted();
 const record=async(id,state,data)=>{const file=plan.claimDirectory+'/initialization-'+String(id).padStart(5,'0')+'-'+state.toLowerCase()+'.json';const fd=await fsIO.open(file,constants.O_CREAT|constants.O_EXCL|constants.O_WRONLY|constants.O_NOFOLLOW,0o600);try{await fd.writeFile(JSON.stringify({runId:plan.runId,attemptId:plan.attemptId,state,...data})+'\n');await fd.sync();}finally{await fd.close();}const dir=await fsIO.open(plan.claimDirectory,'r');try{await dir.sync();}finally{await dir.close();}};
 const acquire=(kind,operation,targetIndex=0)=>async(...args)=>{active();const id=++sequence,target=args[targetIndex];assert(target===plan.runDir||target.startsWith(plan.runDir+'/'),'INITIALIZATION_OWNED_PATH');await record(id,'INTENT',{kind,path:target});active();let value;try{value=await operation(...args);}catch{await record(id,'FAILED_OR_PARTIAL',{kind,path:target});throw Error('INITIALIZATION_ACQUISITION_FAILED_OR_PARTIAL');}const st=await fsIO.lstat(target);await record(id,'COMPLETED',{kind,path:target,dev:st.dev,ino:st.ino,mode:st.mode&0o777});active();return value;};
 return {...fsIO,mkdir:acquire('DIRECTORY',(...a)=>fsIO.mkdir(...a)),copyFile:acquire('COPY',(...a)=>fsIO.copyFile(...a),1),chmod:acquire('MODE',(...a)=>fsIO.chmod(...a)),writeFile:acquire('PRIVATE_FILE',(...a)=>fsIO.writeFile(...a))};
}
// No credentials, users or substrate are created. Only this attempt's artifacts.
export async function initializeAssemblyPrivate(plan,external,manifest,{recoveryCapability,signal,fsIO=fs}={}){
 signal?.throwIfAborted();assertRecoveryPlan(plan);assertPreloginRecoveryPrepared(recoveryCapability,{plan});assertAssemblyConfiguration(plan,external);await assertAssemblyClaim(plan,fsIO);
 // This is the exact pure public-plan binder used by the login integration gate.
 const expected=bindRecoveryPublicPlan({...defineRecoveryProposal(plan),scopeDigest:plan.scopeDigest,approvedDriver:plan.approvedDriver,agentAuthorization:structuredClone(plan.agentAuthorization),admission:structuredClone(plan.admission)},{external,manifest});
 for(const key of ['owner','runDir','sourceRoot','ports','scope','initialActors','caseActors','loginCredentialFile','pg','redis','network','volumes','containers'])assert.deepEqual(plan[key],expected[key],'RECOVERY_PUBLIC_PLAN_DRIFT');
 assert(typeof plan.privateInitialEnv?.POSTGRES_PASSWORD==='string'&&plan.pgReadiness);const fs=createInitializationIO({plan,signal,fsIO});const created=[];
 for(const p of [plan.runDir,plan.runDir+'/private',plan.runDir+'/journal',plan.sourceRoot,plan.runDir+'/backend-tmp',plan.runDir+'/control'])await privateDir(p,fs);
 plan.privateOwnerCapability=randomBytes(32).toString('hex');plan.privateFenceCapability=randomBytes(16).toString('hex');
 const copied=[];async function copyPinned(pin,to){await fs.mkdir(path.dirname(to),{recursive:true,mode:0o700});await fs.copyFile(pin.path,to,constants.COPYFILE_EXCL);await fs.chmod(to,0o600);const b=await fs.readFile(to);assert.equal(sha(b),pin.sha256);const p={path:to,realpath:to,sha256:pin.sha256};copied.push(p);return p;}
 for(const pin of manifest.files.filter(p=>p.path.startsWith(root+'/stage/project/')))await copyPinned(pin,plan.sourceRoot+'/'+path.relative(root+'/stage/project',pin.path));
 const jar=await copyPinned(external.jar,plan.sourceRoot+'/backend.jar');const frontend=[];for(const pin of external.frontend)frontend.push(await copyPinned(pin,plan.target.frontendRoot+'/'+pin.relative));
 const controlSource=manifest.files.find(p=>p.path===root+'/stage/control/classes/FenceControl.class');assert(controlSource);const control=await copyPinned(controlSource,plan.runDir+'/control/FenceControl.class');
 plan.inputPins.push(...external.runtimeFiles,...copied);plan.frontend={distDirectory:plan.target.frontendRoot,pins:frontend};plan.backend={...plan.backend,jar:jar.path,jarSha256:jar.sha256,controlDirectory:{path:plan.runDir+'/control',realpath:plan.runDir+'/control',files:[{relative:'FenceControl.class',sha256:control.sha256}]},phaseConfigs:{}};
 const properties=renderAssemblyProperties(plan,plan.privateInitialEnv.POSTGRES_PASSWORD);await privateDir(plan.runDir+'/'+phase,fs);const configPath=plan.runDir+'/'+phase+'/backend.properties';await writePrivate(configPath,properties,created,fs);const pin={path:configPath,realpath:configPath,sha256:sha(properties)};plan.inputPins.push(pin);plan.backend.phaseConfigs[phase]={port:plan.ports.backend,configPath,sha256:pin.sha256,expectedProperties:properties};
 plan.fence={capability:plan.privateFenceCapability,mountTarget:'/run/a112',ownerDirectory:plan.backend.tmpPath,actorPins:Object.values(plan.initialActors)};
 signal?.throwIfAborted();return {plan,created};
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
export async function waitAssemblyHealth(plan,backend,signal){for(let i=0;i<90;i++){signal?.throwIfAborted();await backend.observeBackendContainer();try{const r=await fetch(plan.scope.apiOrigin+'/api/system/session',{redirect:'error',signal:AbortSignal.timeout(1000)});const d=await r.json();if(r.status===200&&d.authenticated===false)return Object.freeze({status:200,authenticated:false,bodyFinished:true});}catch{}await new Promise(r=>setTimeout(r,1000));}throw Error('ASSEMBLY_HEALTH_TIMEOUT');}
export async function cleanupAssemblyPrivate(created,fsIO=fs){for(const pin of created){const s=await fsIO.lstat(pin.path);assert(s.isFile()&&!s.isSymbolicLink()&&s.nlink===1&&(s.mode&0o777)===0o600&&s.dev===pin.dev&&s.ino===pin.ino);assert.equal(sha(await fsIO.readFile(pin.path)),pin.sha256);await fsIO.unlink(pin.path);}}
