import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import {constants} from 'node:fs';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {preparePreloginRecovery,projectPreloginRecoveryFailure} from './prelogin-recovery.mjs';
import {createRecoveryDispatchGate,assertRecoveryDispatchReady} from './recovery-native-dispatch.mjs';
import {bindRecoveryPublicPlan,RECOVERY_PHASE} from './recovery-plan.mjs';
import {createRuntime,concreteNativeIO,privateAtomicJournal,verifyInputPins,createBackendContainerPhases,nativePreflight} from './local-runtime.mjs';
import {createA119NativeOwner} from './a119-native-owner.mjs';
import {publicDomDiagnostic} from './helpers/login-dom-contract.mjs';
import {assertAssemblyConfiguration,admitAssemblyProposal,claimAssemblyOnce,initializeAssemblyPrivate,writeAssemblyNativeOwner,startAssemblyProxy,waitAssemblyHealth,cleanupAssemblyPrivate} from './future-initializer.mjs';
const packet=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const outputBase='/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-prelogin-recovery-20261019-0731/actual';
const hash=b=>createHash('sha256').update(b).digest('hex');
const publicErrorCodes=new Set(['ERR_ASSERTION','A119_ENTRY_OPERATION_FAILED','A119_PUBLIC_RECEIPT_FAILED','A119_UI_EXECUTION_FAILED','A119_PUBLIC_RECEIPT_UNKNOWN','A119_PRIVATE_RECEIPT_UNKNOWN','A119_CLIENT_CLOSE_UNKNOWN','A119_WAIT_UNKNOWN']);
const safeCode=e=>{let code;try{code=Object.getOwnPropertyDescriptor(e,'code')?.value;}catch{}return publicErrorCodes.has(code)?code:'A119_ENTRY_OPERATION_FAILED';};
export const newOutcome=()=>({sqlUnknown:false,sqlPending:false,httpUnknown:false,httpPending:0,clientUnknown:false,receiptUnknown:false,retainRequired:false});
export function bindA119Cancellation(plan,signal){const cancelled=()=>{plan.outcome.retainRequired=true;};signal?.addEventListener('abort',cancelled,{once:true});if(signal?.aborted)cancelled();return ()=>signal?.removeEventListener('abort',cancelled);}
export function retainRequired(o){return !o||o.sqlUnknown||o.sqlPending||o.httpUnknown||o.httpPending!==0||o.clientUnknown||o.receiptUnknown||o.retainRequired;}
async function writeOnce(file,value){const parent=path.dirname(file),before=await fs.lstat(parent);assert(before.isDirectory()&&!before.isSymbolicLink()&&before.uid===process.getuid()&&(before.mode&0o022)===0&&await fs.realpath(parent)===parent);const fd=await fs.open(file,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);try{await fd.writeFile(JSON.stringify(value,null,2)+'\n');await fd.sync();}finally{await fd.close();}const after=await fs.lstat(parent);assert(before.dev===after.dev&&before.ino===after.ino&&before.mode===after.mode&&await fs.realpath(parent)===parent);const dir=await fs.open(parent,constants.O_RDONLY|constants.O_NOFOLLOW);try{await dir.sync();}finally{await dir.close();}return Object.freeze({durable:true});}
async function pin(file){const s=await fs.lstat(file);assert(s.isFile()&&!s.isSymbolicLink()&&s.nlink===1);return {path:file,sha256:hash(await fs.readFile(file)),bytes:s.size};}
export async function verifyAssemblyInputs(plan){
 assert.equal(plan.task,'A119_UI');const manifestBytes=await fs.readFile(packet+'/RUNTIME-PINS.json');assert.equal(hash(manifestBytes),plan.assemblyManifestSha256);const manifest=JSON.parse(manifestBytes);await verifyInputPins(manifest.files,fs);
 assert.equal(plan.formalProject,'/Users/linzhenyue/Projects/JDY 推理补完');assert.equal(plan.sourceRoot,plan.runDir+'/project');assert.equal(plan.admission.source,'A119_UI');assert.equal(plan.admission.approved,true);
 const raw=await fs.readFile(plan.approvalFile);assert.equal(hash(raw),plan.approvalSha256);const approval=JSON.parse(raw);assert.equal(approval.status,'APPROVED');assert.equal(approval.runId,plan.runId);assert.equal(approval.sourceRunId,plan.sourceRunId);assert.equal(approval.attemptId,plan.attemptId);assert.equal(approval.scopeDigest,plan.scopeDigest);assert.equal(approval.assemblyManifestSha256,plan.assemblyManifestSha256);assert.equal(approval.operator,'codex');assert.equal(approval.normalUiLogin,true);assert.equal(approval.originalForms,true);
 await verifyInputPins(plan.inputPins,fs);return {manifest,approval};
}
export async function machinePreflight(plan,external,manifest,{signal}={}){
 signal?.throwIfAborted();
 for(const target of [plan.runDir,plan.claimDirectory]){try{await fs.lstat(target);assert.fail('A119_NEW_RUN_PATH_EXISTS');}catch(e){if(e.code!=='ENOENT')throw e;}}
 const owner=plan.resourceOwner;
 const p={...plan,toolPath:external.toolPath,commandTimeout:10000,docker:external.docker,network:{name:owner+'-network'},volumes:['pg','redis'].map(role=>({role,name:owner+'-'+role})),containers:[{image:external.images['postgres:16'],ports:[{host:'127.0.0.1',port:plan.ports.pg}]},{image:external.images['redis:7'],ports:[{host:'127.0.0.1',port:plan.ports.redis}]}],backend:{jdk21:external.jdk21,jreImage:external.images['eclipse-temurin:21-jre'],jarSha256:external.jar.sha256,sourceIsolated:true,noFormalWrites:true,port:plan.ports.backend},inputPins:[...manifest.files,external.jar,...external.frontend,...external.runtimeFiles]};
 const io=concreteNativeIO(p,async()=>{});const native=await nativePreflight(p,io);
 const freePorts=[plan.ports.backend,plan.ports.frontend];
 for(const port of freePorts){signal?.throwIfAborted();assert(await io.fixedPortEmpty(port),'A119_FIXED_PORT_BUSY');}
 return {...native,kind:'CODEX_MACHINE_PREFLIGHT',operator:'codex',humanReadyClaim:false,observedAt:new Date().toISOString(),fixedPortsFree:freePorts,resourceMode:plan.resourceMode,privateAllocationStarted:false};
}
// This public sink accepts only the native owner's fixed non-secret projection.
export function projectOperatorReceipt(row,runId){
 assert(row&&row.runId===runId&&['normal','fault'].includes(row.caseLabel));
 const common=['kind','runId','caseLabel'];let allowed;
 if(row.kind==='A119_HTTP'){
  allowed=[...common,'operation','phase','status','bodyFinished'];assert(['CREATE_ACCOUNT_SET','SWITCH_ACCOUNT_SET','CREATE_OLD_ORDER','CREATE_MASTER_DATA','AUDIT_MASTER_DATA'].includes(row.operation));assert(['ATTEMPT','COMPLETE','UNKNOWN'].includes(row.phase));assert(row.status===null||Number.isInteger(row.status)&&row.status>=100&&row.status<=599);assert.equal(typeof row.bodyFinished,'boolean');
 }else if(row.kind==='A119_LOGIN_DOM'){
  allowed=[...common,'phase','status','code','diagnostic'];assert(typeof row.phase==='string'&&/^[A-Z_]{1,50}$/.test(row.phase));assert(['ready','refused'].includes(row.status));assert(row.code===null||typeof row.code==='string'&&/^AGENT_LOGIN_[A-Z_]{1,70}$/.test(row.code));if(row.diagnostic!==null)assert.deepEqual(publicDomDiagnostic(row.diagnostic),row.diagnostic);
 }else{
  assert.equal(row.kind,'A119_CLIENT');allowed=[...common,'phase','success','errorCount','contextTrack','status','bodyFinished','username','roleCode','accountSetCode','accountSetId','actorUserId','actorUserIdSource','userIdVerifiedBySession','sessionStatus','authenticated','contextClosed','ownedHandleVerified'];assert(['LOGIN','NORMAL_LOGOUT','CLOSE','FENCE_CLOSED'].includes(row.phase));assert.equal(typeof row.success,'boolean');assert(Number.isInteger(row.errorCount)&&row.errorCount>=0&&row.errorCount<=100);
  if(row.phase==='LOGIN'){assert.equal(row.success,true);assert.equal(row.status,200);assert.equal(row.bodyFinished,true);assert.equal(row.username,'r_a119_'+row.caseLabel+'_'+runId);assert.equal(row.roleCode,'ADMIN');assert.equal(row.accountSetCode,'BLD-TEST');assert.equal(row.accountSetId,'00000000-0000-0000-0000-000000000001');assert.equal(row.actorUserIdSource,'OWNER_SQL_PIN');assert.equal(row.userIdVerifiedBySession,false);assert(/^[a-f0-9-]{36}$/.test(row.actorUserId));}
  if(row.phase==='NORMAL_LOGOUT'){assert.equal(row.success,true);assert.equal(row.status,200);assert.equal(row.sessionStatus,200);assert.equal(row.authenticated,false);assert.equal(row.bodyFinished,true);assert.equal(row.contextClosed,true);assert.equal(row.ownedHandleVerified,true);}
  if(row.phase==='LOGIN'||row.phase==='NORMAL_LOGOUT')assert(typeof row.contextTrack==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(row.contextTrack));
 }
 assert(Object.keys(row).every(k=>allowed.includes(k)),'A119_PUBLIC_RECEIPT_FIELDS');const safe=structuredClone(row);assert(Buffer.byteLength(JSON.stringify(safe))<4096);return safe;
}
export async function closeA119Runtime({plan,owner,backend,proxy,runtime,persist,body,writePublic}){
 const o=plan.outcome;const errors=[];let clientsClosed=false,backendClosed=false,proxyClosed=false,nativeCleanupAttempted=false,nativeCleanupCompleted=false,nativeCleanupReceiptPublished=false,cleanup=null;
 const note=(phase,e)=>{o.retainRequired=true;errors.push({phase,code:safeCode(e)});};
 try{if(!owner)throw Error('A119_OWNER_NOT_CREATED');const c=await owner.closeClients();assert(c&&c.resourcesRemaining===0&&Array.isArray(c.errors)&&c.errors.length===0&&await owner.drained());clientsClosed=true;}catch(e){o.clientUnknown=true;note('clients',e);}
 try{const before=backend.evidence();if(before.current)await backend.stopExactBackendContainer();const after=backend.evidence();assert(!after.current&&!after.pending&&!after.unknown);backendClosed=true;}catch(e){note('backend',e);}
 try{if(proxy)await proxy.close();proxyClosed=true;}catch(e){note('proxy',e);}
 if(body?.ok===true&&clientsClosed&&backendClosed&&proxyClosed&&!retainRequired(o)){
  try{await runtime.drainClients();assert(!retainRequired(o));nativeCleanupAttempted=true;cleanup=await runtime.cleanup();assert(cleanup?.closed===true);nativeCleanupCompleted=true;await writePublic('native-cleanup.json',cleanup);nativeCleanupReceiptPublished=true;}catch(e){note('native-cleanup',e);}
 }
 const outcome={clientsClosed,backendClosed,proxyClosed,nativeCleanupAttempted,nativeCleanupCompleted,nativeCleanupReceiptPublished,cleanup,errors,sharedOutcome:structuredClone(o),retentionRequired:!nativeCleanupCompleted,retentionRecorded:false};
 if(!nativeCleanupCompleted){try{await persist({kind:'A119_SUBSTRATE_RETAINED',runId:plan.runId,reason:'BUSINESS_OR_CLOSURE_NOT_PROVEN',actualAcceptance:false});outcome.retentionRecorded=true;}catch(e){note('retention-record',e);outcome.sharedOutcome=structuredClone(o);}}
 try{await writePublic('closeout.json',outcome);}catch(e){o.receiptUnknown=true;note('closeout-receipt',e);outcome.sharedOutcome=structuredClone(o);}
 return outcome;
}
export async function runAssembledCandidate(plan,{external,manifest,signal,writePublic,onPublicReceipt,loadBrowser}={}){
 signal?.throwIfAborted();await verifyAssemblyInputs(plan);assert.equal(typeof writePublic,'function');assert.equal(typeof onPublicReceipt,'function');assert.equal(typeof loadBrowser,'function');assert.deepEqual(Object.keys(plan.outcome).sort(),Object.keys(newOutcome()).sort());
 let owner,runtime,backend,proxy,initialized=null,activePersist=null,body=null,bodyError=null,bodyErrorPhase=null,retainedFailure=null,closeout=null,phase='READONLY_RECOVERY_PREPARE',admitted=false;
 const persist=state=>{assert(activePersist,'A119_RECOVERY_JOURNAL_NOT_READY');return activePersist(state);};
 plan.clientOwners=[{close:async()=>{assert(owner,'A119_OWNER_NOT_CREATED');return owner.closeClients();},drained:async()=>Boolean(owner&&await owner.drained())}];
 const gate=createRecoveryDispatchGate({plan,io:concreteNativeIO(plan,persist),signal}),io=gate.io;
 try{
  const prepared=await preparePreloginRecovery({plan,io,writePublic,signal});assertRecoveryDispatchReady(plan,signal);
  phase='INITIALIZE_ATTEMPT_ARTIFACTS';initialized=await initializeAssemblyPrivate(plan,external,manifest,{recoveryCapability:prepared.capability,signal});assert.equal(initialized.plan,plan);activePersist=privateAtomicJournal(plan.journalDirectory,fs);
  phase='DRIVER_IDENTITY';plan.driverIdentity=await io.captureHost({pid:process.pid},{port:plan.ports.frontend});assertRecoveryDispatchReady(plan,signal);
  runtime=createRuntime(plan,io);backend=createBackendContainerPhases(plan,io);io.backendPhaseEvidence=async()=>backend.evidence();
  phase='CONSUME_RECOVERY_ADMISSION';const proof=await runtime.adoptVerifiedPreloginSubstrate(prepared.capability,{signal});
  phase='PUBLISH_RECOVERY_ADOPTION';const publication=await writePublic('prelogin-recovery-consumed.json',proof);gate.arm({capability:prepared.capability,runtime,publication});admitted=true;
  phase='FRONTEND_PROXY';proxy=await startAssemblyProxy(plan,io,signal);
  phase='WRITE_NATIVE_OWNER';await writeAssemblyNativeOwner(plan,io);assertRecoveryDispatchReady(plan,signal);
  phase='BUSINESS_BACKEND_START';const before=backend.evidence();assert(before.current===null&&before.phases===0&&!before.pending&&!before.unknown);await runtime.assertCurrentIdentity();assertRecoveryDispatchReady(plan,signal);const current=await backend.startBackendContainerPhase(RECOVERY_PHASE);assertRecoveryDispatchReady(plan,signal);const started=backend.evidence();assert(started.phases===1&&!started.pending&&!started.unknown&&started.current?.id===current.id&&started.createReceipt?.closed&&started.createReceipt.returnedID===current.id);
  await writePublic('recovery-backend-started.json',{kind:'A119_RECOVERY_BACKEND_STARTED',runId:plan.runId,sourceRunId:plan.sourceRunId,attemptId:plan.attemptId,id:current.id,phase:RECOVERY_PHASE,jarSha256:plan.backend.jarSha256,configurationSha256:plan.backend.phaseConfigs[RECOVERY_PHASE].sha256,newBackendCount:1,substrateCreated:false,bootstrapPerformed:false,predecessorUnknownPreserved:true});
  phase='BUSINESS_BACKEND_HEALTH';await waitAssemblyHealth(plan,backend,signal);
  phase='LOAD_PINNED_BROWSER';const chromium=await loadBrowser();assert(chromium&&typeof chromium.launch==='function');assertRecoveryDispatchReady(plan,signal);
  phase='BIND_RECOVERED_OWNER';owner=createA119NativeOwner({plan,io,runtime,backend,chromium,signal,onPublicReceipt});
  phase='ORIGINAL_BUSINESS';body=await owner.run();
  phase='PUBLISH_BUSINESS_RESULT';await writePublic('business-result.json',body);
 }catch(error){bodyError=safeCode(error);bodyErrorPhase=phase;retainedFailure=projectPreloginRecoveryFailure(error);plan.outcome.retainRequired=true;}
 finally{
  if(runtime&&backend)closeout=await closeA119Runtime({plan,owner,backend,proxy,runtime,persist,body,writePublic});
  else{closeout={stage:'BEFORE_NATIVE_RUNTIME',clientsClosed:false,backendClosed:false,proxyClosed:false,newBackendStarted:false,newProxyStarted:false,newBrowserStarted:false,nativeCleanupAttempted:false,nativeCleanupCompleted:false,nativeCleanupReceiptPublished:false,cleanup:null,errors:[],sharedOutcome:structuredClone(plan.outcome),retentionRequired:true,retentionRecorded:false};try{await writePublic('closeout.json',closeout);}catch{plan.outcome.receiptUnknown=true;plan.outcome.retainRequired=true;}}
 }
 return {execution:{body,bodyError,bodyErrorPhase,retainedFailure,closeout,recoveryAdmissionCompleted:admitted,dispatch:gate.evidence(),operatorOutcome:owner?owner.publicOutcome():null},initialized};
}
async function copyScreenshots(plan,body,publicDirectory){
 const normal=body?.cases?.find(c=>c.label==='normal');assert(normal?.screenshots?.length===2);const records=[];
 for(const [i,relative]of normal.screenshots.entries()){
  assert(/^verification\/playwright\/a119-[A-Za-z0-9_-]+\.png$/.test(relative));const src=path.resolve(plan.sourceRoot,relative);assert(src.startsWith(plan.sourceRoot+'/verification/playwright/'));
  const st=await fs.lstat(src);assert(await fs.realpath(src)===src);assert(st.uid===process.getuid()&&st.isFile()&&!st.isSymbolicLink()&&st.nlink===1&&st.size>8&&st.size<=20*1024*1024);const bytes=await fs.readFile(src);assert(bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])));
  const dest=publicDirectory+'/screenshot-'+(i+1)+'.png';await fs.writeFile(dest,bytes,{flag:'wx',mode:0o600});records.push({originalRelative:relative,...await pin(dest)});
 }return records;
}
export async function executeAssemblyFuture({proposal,approvalFile,signal}){
 signal?.throwIfAborted();const rawApproval=await fs.readFile(approvalFile),approval=JSON.parse(rawApproval);const plan=admitAssemblyProposal(proposal,approval);
 const manifestBytes=await fs.readFile(packet+'/RUNTIME-PINS.json'),externalBytes=await fs.readFile(packet+'/EXTERNAL-INPUTS.json');assert.equal(hash(manifestBytes),proposal.assemblyManifestSha256);assert.equal(hash(externalBytes),proposal.externalInputsSha256);const manifest=JSON.parse(manifestBytes),external=JSON.parse(externalBytes);
 await verifyInputPins(manifest.files,fs);await verifyInputPins([external.jar,...external.frontend,...external.runtimeFiles],fs);
 for(const alias of external.runtimeAliases){const st=await fs.lstat(alias.path);assert(st.isSymbolicLink());assert.equal(await fs.readlink(alias.path),alias.target);assert.equal(await fs.realpath(alias.path),alias.realpath);}
 assert.equal(process.execPath,external.tools.node,'A119_NODE_EXECUTABLE_PIN');const configuration=assertAssemblyConfiguration(plan,external);const preflight=await machinePreflight(plan,external,manifest,{signal});signal?.throwIfAborted();await claimAssemblyOnce(plan,approval);
 await fs.mkdir(outputBase,{recursive:true,mode:0o700});const publicDirectory=outputBase+'/a119-ui-attempt-'+plan.attemptId;await fs.mkdir(publicDirectory,{mode:0o700});
 plan.outcome=newOutcome();bindRecoveryPublicPlan(plan,{external,manifest});plan.approvalFile=approvalFile;plan.approvalSha256=hash(rawApproval);const unbindCancellation=bindA119Cancellation(plan,signal);let sequence=0,phase='PUBLISH_PREFLIGHT';
 const writePublic=async(name,value)=>{try{assert(/^[a-z0-9-]+\.json$/.test(name));return await writeOnce(publicDirectory+'/'+name,value);}catch(e){plan.outcome.receiptUnknown=true;plan.outcome.retainRequired=true;throw e;}};
 const onPublicReceipt=async row=>{try{const safe=projectOperatorReceipt(row,plan.runId);await writePublic('operator-'+String(++sequence).padStart(4,'0')+'.json',safe);}catch{plan.outcome.receiptUnknown=true;plan.outcome.retainRequired=true;throw Object.assign(new Error('A119_PUBLIC_RECEIPT_FAILED'),{code:'A119_PUBLIC_RECEIPT_FAILED'});}};
 try{
  await writePublic('machine-preflight.json',{...preflight,sourceRunId:plan.sourceRunId,attemptId:plan.attemptId});await writePublic('configuration-readiness.json',configuration);
  const loadBrowser=async()=>{signal?.throwIfAborted();const {chromium}=await import(pathToFileURL(external.playwrightModule).href);assert.equal(chromium.executablePath(),external.browserExecutable);return chromium;};
  phase='RUN_RECOVERY_CANDIDATE';const {execution,initialized}=await runAssembledCandidate(plan,{external,manifest,signal,writePublic,onPublicReceipt,loadBrowser});let newPrivateConfigurationRemoved=false,screenshots=[];
  if(execution.body?.ok===true&&execution.closeout.nativeCleanupCompleted&&execution.closeout.nativeCleanupReceiptPublished&&!retainRequired(plan.outcome)){
   phase='COPY_BUSINESS_SCREENSHOTS';screenshots=await copyScreenshots(plan,execution.body,publicDirectory);signal?.throwIfAborted();phase='REMOVE_NEW_CONFIGURATION_FILES';await cleanupAssemblyPrivate(initialized.created);newPrivateConfigurationRemoved=true;
  }
  const result={task:'A119_UI',ordinal:105,runId:plan.runId,sourceRunId:plan.sourceRunId,attemptId:plan.attemptId,resourceOwner:plan.resourceOwner,resourceMode:plan.resourceMode,snapshotKind:'RETAINED_OWNED_PRELOGIN_RECOVERY',predecessorFailurePreserved:true,predecessorClientUnknownPreserved:true,oldPrivateCredentialFilesRemoved:false,plannedBaseResources:{pgContainers:0,redisContainers:0,volumes:0,networks:0},actorBootstrapPerformed:false,passwordResetPerformed:false,operator:'codex',humanReadyClaim:false,executionMode:'CODEX_NORMAL_UI_AUTH',...execution,screenshots,cancelled:signal?.aborted===true,finalSharedOutcome:structuredClone(plan.outcome),newPrivateConfigurationRemoved,privateArtifactsRetained:true,allPrivateSecretsErased:false,sourceManifestSha256:proposal.assemblyManifestSha256,proposalScopeDigest:approval.scopeDigest,approvalSha256:hash(rawApproval),originalWholeAccepted:false,rootAcceptanceReceiptRequired:true};
  phase='PUBLISH_FINAL_RESULT';await writePublic('result.json',result);return {status:result.body?.ok===true&&newPrivateConfigurationRemoved&&!signal?.aborted&&!retainRequired(plan.outcome)?'ORIGINAL_UI_EXECUTED_ROOT_ACCEPTANCE_REQUIRED':'FAILED_OR_RETAINED',resultDirectory:publicDirectory,rootAcceptanceReceiptRequired:true};
 }catch(error){plan.outcome.retainRequired=true;try{await writePublic('failure.json',{status:'FAILED_OR_RETAINED',code:safeCode(error),phase,retainedFailure:projectPreloginRecoveryFailure(error),runId:plan.runId,sourceRunId:plan.sourceRunId,attemptId:plan.attemptId,cancelled:signal?.aborted===true,sharedOutcome:structuredClone(plan.outcome),predecessorFailurePreserved:true,oldPrivateFilesRetained:true,originalWholeAccepted:false});}catch{};throw Object.assign(new Error('A119_UI_EXECUTION_FAILED'),{code:'A119_UI_EXECUTION_FAILED'});}finally{unbindCancellation();}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const [mode,proposalFile,approvalFile]=process.argv.slice(2);const controller=new AbortController();for(const sig of ['SIGINT','SIGTERM','SIGHUP'])process.once(sig,()=>controller.abort());
 // Suppress the unchanged leaf's redundant console summary; its complete fixed
 // safe-error business result is independently persisted by the leaf and entry.
 console.log=()=>{};
 try{assert.equal(mode,'--execute-approved-once');assert(proposalFile&&approvalFile&&process.argv.length===5);const result=await executeAssemblyFuture({proposal:JSON.parse(await fs.readFile(proposalFile,'utf8')),approvalFile,signal:controller.signal});process.stdout.write(JSON.stringify(result)+'\n');if(result.status!=='ORIGINAL_UI_EXECUTED_ROOT_ACCEPTANCE_REQUIRED')process.exitCode=1;}
 catch(e){process.stderr.write(JSON.stringify({status:'FAILED_OR_RETAINED',code:safeCode(e),originalWholeAccepted:false,automaticRetry:false})+'\n');process.exitCode=1;}
}
