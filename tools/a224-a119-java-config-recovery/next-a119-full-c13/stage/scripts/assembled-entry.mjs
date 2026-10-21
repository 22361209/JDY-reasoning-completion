import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import {constants} from 'node:fs';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {assertEffectReceipt} from '../../../next-a119-effect-c11/a119-effect-contract.mjs';
import {assertCBody,cCheck} from '../project/scripts/helpers/a119-c-proof.mjs';
import {waitAssemblySubstrate} from './assembly-substrate-ready.mjs';
import {createRuntime,concreteNativeIO,privateAtomicJournal,verifyInputPins,safeNativeCleanupCode,createBackendContainerPhases,nativePreflight} from './local-runtime.mjs';
import {createA119NativeOwner} from './a119-native-owner.mjs';
import {projectOperatorReceipt} from './a119-public-receipt.mjs';
export {projectOperatorReceipt} from './a119-public-receipt.mjs';
import {startA119AssemblyProxy} from './a119-proxy-owner.mjs';
import {admitAssemblyProposal,claimAssemblyOnce,initializeAssemblyPrivate,writeAssemblyNativeOwner,waitAssemblyHealth,provisionAssemblyActors,cleanupAssemblyPrivate} from './future-initializer.mjs';
const packet=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const outputBase='/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-full-directed-20261021-1527/execution';
const componentContractPath=path.resolve(packet,'../next-a119-effect-c11/a119-effect-contract.mjs');
const componentGatePath='/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-c-minimum-20261021-1022/execution/evidence/COMPONENT-GATE.json';
const hash=b=>createHash('sha256').update(b).digest('hex');
const publicErrorCodes=new Set(['A119_C_PROOF_INVALID','A119_C_GATE_INVALID','A119_C_IDENTITY_CHANGED','ERR_ASSERTION','A119_ENTRY_OPERATION_FAILED','A119_PUBLIC_RECEIPT_FAILED','A119_UI_EXECUTION_FAILED','A119_PUBLIC_RECEIPT_UNKNOWN','A119_PRIVATE_RECEIPT_UNKNOWN','A119_CLIENT_CLOSE_UNKNOWN','A119_WAIT_UNKNOWN']);
const safeCode=e=>{let code;try{code=Object.getOwnPropertyDescriptor(e,'code')?.value;}catch{}return publicErrorCodes.has(code)?code:'A119_ENTRY_OPERATION_FAILED';};
export function projectA119TailFailure(stage,error,execution){
 assert(['BROWSER_IMPORT','NATIVE_EXECUTION','SCREENSHOT_ARCHIVE','PRIVATE_CREDENTIAL_CLEANUP','RESULT_PUBLICATION'].includes(stage));
 const code=safeCode(error);return {stage,code,firstFailure:execution?.firstFailure??{stage,code},execution:execution??null};
}
export function projectEntryCleanupFailures(error){
 const descriptor=error&&Object.getOwnPropertyDescriptor(error,'a119CleanupFailures');if(!descriptor)return [];
 assert(Object.hasOwn(descriptor,'value')&&Array.isArray(descriptor.value)&&descriptor.value.length<=6,'A119_ENTRY_OPERATION_FAILED');
 const pairs={TRANSPORT_CLOSE:'A119_LATE_TRANSPORT_CLOSE_FAILED',BINDING_DRAIN:'A119_LATE_HANDLER_NOT_DRAINED',DIAGNOSTIC_DRAIN:'A119_LATE_DIAGNOSTIC_DRAIN_FAILED',PROXY_CLOSE:'A119_PROXY_CLOSE_FAILED',PROXY_DRAIN:'A119_PROXY_DRAIN_FAILED',GATE_DRAIN:'A119_GATE_DRAIN_FAILED'};
 return descriptor.value.map(row=>{const ds=row&&Object.getOwnPropertyDescriptors(row);assert(ds&&Reflect.ownKeys(ds).length===2&&Object.hasOwn(ds.stage??{},'value')&&Object.hasOwn(ds.code??{},'value')&&pairs[ds.stage.value]===ds.code.value,'A119_ENTRY_OPERATION_FAILED');return {stage:ds.stage.value,code:ds.code.value};});
}
export const newOutcome=()=>({sqlUnknown:false,sqlPending:false,httpUnknown:false,httpPending:0,clientUnknown:false,receiptUnknown:false,retainRequired:false});
export function bindA119Cancellation(plan,signal){const cancelled=()=>{plan.outcome.retainRequired=true;};signal?.addEventListener('abort',cancelled,{once:true});if(signal?.aborted)cancelled();return ()=>signal?.removeEventListener('abort',cancelled);}
export function retainRequired(o){return !o||o.sqlUnknown||o.sqlPending||o.httpUnknown||o.httpPending!==0||o.clientUnknown||o.receiptUnknown||o.retainRequired;}
async function writeOnce(file,value){const fd=await fs.open(file,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);try{await fd.writeFile(JSON.stringify(value,null,2)+'\n');await fd.sync();}finally{await fd.close();}}
async function pin(file){const s=await fs.lstat(file);assert(s.isFile()&&!s.isSymbolicLink()&&s.nlink===1);return {path:file,sha256:hash(await fs.readFile(file)),bytes:s.size};}
export async function verifyCComponentGate(external){
 const contract=external.cComponentContract,receipt=external.cComponentGate;
 cCheck(contract?.path===componentContractPath&&receipt?.path===componentGatePath,'A119_C_GATE_INVALID');
 await verifyInputPins([contract,receipt],fs);
 const st=await fs.lstat(receipt.path);cCheck(st.size>0&&st.size<=2*1024*1024&&st.uid===process.getuid()&&(st.mode&0o777)===0o600,'A119_C_GATE_INVALID');
 const value=JSON.parse(await fs.readFile(receipt.path,'utf8'));cCheck(assertEffectReceipt(value)===true,'A119_C_GATE_INVALID');
 const pins=[...value.sourcePins,...value.dependencyPins];
 const exactPublic=[componentContractPath,'/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository/scripts/a220-shell-list-permission-contract.mjs','/Users/linzhenyue/Projects/JDY 推理补完/frontend/package.json'];
 for(const pin of pins)cCheck(typeof pin.path==='string'&&(exactPublic.includes(pin.path)||pin.path.startsWith('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository/frontend/src/')||pin.path.startsWith('/Users/linzhenyue/Projects/JDY 推理补完/frontend/node_modules/')),'A119_C_GATE_INVALID');
 cCheck(value.subject?.contractPin?.sha256===contract.sha256&&value.subject?.contractPin?.path===contract.path,'A119_C_GATE_INVALID');
 await verifyInputPins(pins,fs);
 return {verified:true,kind:'A119_C_COMPONENT_GATE_PINNED',...await pin(receipt.path),contractSha256:contract.sha256};
}
export async function verifyAssemblyInputs(plan){
 assert.equal(plan.task,'A119_UI');const manifestBytes=await fs.readFile(packet+'/RUNTIME-PINS.json');assert.equal(hash(manifestBytes),plan.assemblyManifestSha256);const manifest=JSON.parse(manifestBytes);await verifyInputPins(manifest.files,fs);
 assert.equal(plan.formalProject,'/Users/linzhenyue/Projects/JDY 推理补完');assert.equal(plan.sourceRoot,plan.runDir+'/project');assert.equal(plan.admission.source,'A119_UI');assert.equal(plan.admission.approved,true);
 const raw=await fs.readFile(plan.approvalFile);assert.equal(hash(raw),plan.approvalSha256);const approval=JSON.parse(raw);assert.equal(approval.status,'APPROVED');assert.equal(approval.runId,plan.runId);assert.equal(approval.scopeDigest,plan.scopeDigest);assert.equal(approval.assemblyManifestSha256,plan.assemblyManifestSha256);assert.equal(approval.mode,plan.mode);assert.equal(approval.operator,'codex');assert.equal(approval.normalUiLogin,true);assert.equal(approval.originalForms,true);
 await verifyInputPins(plan.inputPins,fs);return {manifest,approval};
}
export async function machinePreflight(plan,external,manifest,{signal}={}){
 signal?.throwIfAborted();
 for(const target of [plan.runDir,plan.claimDirectory]){try{await fs.lstat(target);assert.fail('A119_NEW_RUN_PATH_EXISTS');}catch(e){if(e.code!=='ENOENT')throw e;}}
 const owner='a224-a119_ui-'+plan.runId;
 const p={...plan,toolPath:external.toolPath,commandTimeout:10000,docker:external.docker,network:{name:owner+'-network'},volumes:['pg','redis'].map(role=>({role,name:owner+'-'+role})),containers:[{image:external.images['postgres:16'],ports:[{host:'127.0.0.1',port:plan.ports.pg}]},{image:external.images['redis:7'],ports:[{host:'127.0.0.1',port:plan.ports.redis}]}],backend:{jdk21:external.jdk21,jreImage:external.images['eclipse-temurin:21-jre'],jarSha256:external.jar.sha256,sourceIsolated:true,noFormalWrites:true,port:plan.ports.backend},inputPins:[...manifest.files,external.jar,...external.frontend,...external.runtimeFiles]};
 const io=concreteNativeIO(p,async()=>{});const native=await nativePreflight(p,io);
 for(const port of Object.values(plan.ports)){signal?.throwIfAborted();assert(await io.fixedPortEmpty(port),'A119_FIXED_PORT_BUSY');}
 return {...native,kind:'CODEX_MACHINE_PREFLIGHT',operator:'codex',humanReadyClaim:false,observedAt:new Date().toISOString(),fixedPortsFree:Object.values(plan.ports),privateAllocationStarted:false};
}
// This public sink accepts only the native owner's fixed non-secret projection.
export async function closeA119Runtime({plan,owner,backend,proxy,runtime,persist,body,writePublic}){
 const o=plan.outcome;const errors=[];let clientsClosed=false,backendClosed=false,proxyClosed=false,nativeCleanupAttempted=false,nativeCleanupCompleted=false,nativeCleanupReceiptPublished=false,cleanup=null;
 const note=(phase,e)=>{o.retainRequired=true;errors.push(phase==='native-cleanup'?{phase,code:safeNativeCleanupCode(e),lastCompletedStep:runtime.state.cleanupLastCompletedStep??null,failureReceiptFailed:runtime.state.cleanupFailureReceiptFailed===true}:{phase,code:safeCode(e)});};
 if(body?.ok===true)try{assertCBody(body);cCheck(body.cComponentGate?.verified===true&&body.cComponentGate.kind==='A119_C_COMPONENT_GATE_PINNED','A119_C_GATE_INVALID');}catch(e){body.ok=false;o.retainRequired=true;note('C-proof',e);}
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
export async function runAssembledCandidate(plan,{chromium,signal,writePublic,onPublicReceipt}={}){
 signal?.throwIfAborted();await verifyAssemblyInputs(plan);assert(chromium&&typeof chromium.launch==='function');assert.equal(typeof writePublic,'function');assert.equal(typeof onPublicReceipt,'function');
 assert.deepEqual(Object.keys(plan.outcome).sort(),Object.keys(newOutcome()).sort());
 const persist=privateAtomicJournal(plan.journalDirectory,fs),io=concreteNativeIO(plan,persist);let owner;
 // The actual owner is registered before createRuntime shallow-copies the plan.
 plan.clientOwners=[{close:async()=>{assert(owner,'A119_OWNER_NOT_CREATED');return owner.closeClients();},drained:async()=>Boolean(owner&&await owner.drained())}];
 const runtime=createRuntime(plan,io),backend=createBackendContainerPhases(plan,io);io.backendPhaseEvidence=async()=>backend.evidence();
 let proxy,body=null,bodyError=null,closeout,firstFailure=null;const reportErrors=[],entryCleanupErrors=[];
 const saveFirst=async row=>{if(firstFailure)return;firstFailure=row;try{await writePublic('first-failure.json',firstFailure);}catch{plan.outcome.receiptUnknown=true;plan.outcome.retainRequired=true;reportErrors.push({phase:'first-failure-receipt',code:'A119_PUBLIC_RECEIPT_FAILED'});}};
 try{
  plan.driverIdentity=await io.captureHost({pid:process.pid},{port:plan.ports.frontend});
  await nativePreflight(plan,io);for(const port of Object.values(plan.ports))assert(await io.fixedPortEmpty(port),'A119_FIXED_PORT_BUSY');
  await runtime.provision();signal?.throwIfAborted();plan.network.id=runtime.state.network.id;
  await waitAssemblySubstrate({plan,io,runtime,signal});
  proxy=await startA119AssemblyProxy(plan,io,signal);await writeAssemblyNativeOwner(plan,io);
  await backend.startBackendContainerPhase('a119-ui');await waitAssemblyHealth(plan,backend,signal);
  await provisionAssemblyActors(plan,io,runtime,backend,chromium,signal);
  owner=createA119NativeOwner({plan,io,runtime,backend,chromium,signal,onPublicReceipt});
  body=await owner.run();
  if(body?.ok===true){
   assertCBody(body);
   const extBytes=await fs.readFile(packet+'/EXTERNAL-INPUTS.json');cCheck(hash(extBytes)===plan.externalInputsSha256,'A119_C_GATE_INVALID');
   body.cComponentGate=await verifyCComponentGate(JSON.parse(extBytes));
  }
  if(body?.ok!==true)await saveFirst(body?.firstFailure??{stage:'LEAF_BODY',code:'A119_ENTRY_OPERATION_FAILED'});
  // The unchanged leaf returns only owned business metadata and fixed safe errors.
  await writePublic('business-result.json',body);
 }catch(e){if(body)body.ok=false;bodyError=safeCode(e);plan.outcome.retainRequired=true;try{entryCleanupErrors.push(...projectEntryCleanupFailures(e));}catch{reportErrors.push({phase:'secondary-cleanup-receipt',code:'A119_ENTRY_OPERATION_FAILED'});}await saveFirst({stage:'NATIVE_BODY',code:bodyError});}
 finally{closeout=await closeA119Runtime({plan,owner,backend,proxy,runtime,persist,body,writePublic});}
 return {body,bodyError,firstFailure,reportErrors,entryCleanupErrors,closeout,operatorOutcome:owner?owner.publicOutcome():null};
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
 signal?.throwIfAborted();const rawApproval=await fs.readFile(approvalFile),approval=JSON.parse(rawApproval);let plan=admitAssemblyProposal(proposal,approval);
 const manifestBytes=await fs.readFile(packet+'/RUNTIME-PINS.json'),externalBytes=await fs.readFile(packet+'/EXTERNAL-INPUTS.json');assert.equal(hash(manifestBytes),proposal.assemblyManifestSha256);assert.equal(hash(externalBytes),proposal.externalInputsSha256);const manifest=JSON.parse(manifestBytes),external=JSON.parse(externalBytes);
 await verifyInputPins(manifest.files,fs);await verifyInputPins([external.jar,...external.frontend,...external.runtimeFiles],fs);
 for(const alias of external.runtimeAliases){const st=await fs.lstat(alias.path);assert(st.isSymbolicLink());assert.equal(await fs.readlink(alias.path),alias.target);assert.equal(await fs.realpath(alias.path),alias.realpath);}
 assert.equal(process.execPath,external.tools.node,'A119_NODE_EXECUTABLE_PIN');
 await verifyCComponentGate(external);
 const preflight=await machinePreflight(plan,external,manifest,{signal});signal?.throwIfAborted();plan=admitAssemblyProposal(proposal,approval);await claimAssemblyOnce(plan,approval);
 await fs.mkdir(outputBase,{recursive:true,mode:0o700});const modeDirectory=outputBase+'/'+plan.mode;await fs.mkdir(modeDirectory,{recursive:true,mode:0o700});const publicDirectory=modeDirectory+'/evidence';await fs.mkdir(publicDirectory,{mode:0o700});const publicStat=await fs.lstat(publicDirectory);assert(publicStat.isDirectory()&&!publicStat.isSymbolicLink()&&publicStat.uid===process.getuid()&&(publicStat.mode&0o777)===0o700&&await fs.realpath(publicDirectory)===publicDirectory);
 const writePublic=(name,value)=>{assert(/^[a-z0-9-]+\.json$/.test(name));return writeOnce(publicDirectory+'/'+name,value);};await writePublic('machine-preflight.json',preflight);
 const initialized=await initializeAssemblyPrivate(plan,external,manifest,{signal});plan=initialized.plan;plan.approvalFile=approvalFile;plan.approvalSha256=hash(rawApproval);plan.outcome=newOutcome();const unbindCancellation=bindA119Cancellation(plan,signal);let nativeEntered=false,sequence=0;
 const onPublicReceipt=async row=>{try{const safe=projectOperatorReceipt(row,plan.runId);await writePublic('operator-'+String(++sequence).padStart(4,'0')+'.json',safe);}catch{plan.outcome.receiptUnknown=true;plan.outcome.retainRequired=true;throw Object.assign(new Error('A119_PUBLIC_RECEIPT_FAILED'),{code:'A119_PUBLIC_RECEIPT_FAILED'});}};
 let execution=null,entryStage='BROWSER_IMPORT';
 try{
  signal?.throwIfAborted();const {chromium}=await import(pathToFileURL(external.playwrightModule).href);assert.equal(chromium.executablePath(),external.browserExecutable);nativeEntered=true;entryStage='NATIVE_EXECUTION';
  execution=await runAssembledCandidate(plan,{chromium,signal,writePublic,onPublicReceipt});let credentialsRemoved=false,screenshots=[];
  if(execution.body?.ok===true&&execution.closeout.nativeCleanupCompleted&&execution.closeout.nativeCleanupReceiptPublished&&!retainRequired(plan.outcome)){
   entryStage='SCREENSHOT_ARCHIVE';screenshots=await copyScreenshots(plan,execution.body,publicDirectory);signal?.throwIfAborted();entryStage='PRIVATE_CREDENTIAL_CLEANUP';await cleanupAssemblyPrivate(initialized.created);credentialsRemoved=true;
  }
  const result={task:'A119_UI',ordinal:105,runId:plan.runId,mode:plan.mode,operator:'codex',humanReadyClaim:false,executionMode:'CODEX_NORMAL_UI_AUTH',...execution,screenshots,cancelled:signal?.aborted===true,finalSharedOutcome:structuredClone(plan.outcome),privateCredentialFilesRemoved:credentialsRemoved,privateArtifactsRetained:true,allPrivateSecretsErased:false,sourceManifestSha256:proposal.assemblyManifestSha256,proposalScopeDigest:approval.scopeDigest,approvalSha256:hash(rawApproval),originalWholeAccepted:false,rootAcceptanceReceiptRequired:true};
  entryStage='RESULT_PUBLICATION';await writePublic('result.json',result);return {status:result.body?.ok===true&&credentialsRemoved&&!signal?.aborted&&!retainRequired(plan.outcome)?'ORIGINAL_UI_EXECUTED_ROOT_ACCEPTANCE_REQUIRED':'FAILED_OR_RETAINED',resultDirectory:publicDirectory,rootAcceptanceReceiptRequired:true};
 }catch(e){const failure=projectA119TailFailure(entryStage,e,execution),cleanupErrors=[];plan.outcome.retainRequired=true;if(!nativeEntered)try{await cleanupAssemblyPrivate(initialized.created);}catch(cleanupError){cleanupErrors.push({phase:'private-credential-cleanup',code:safeCode(cleanupError)});}if(!execution?.firstFailure)try{await writePublic('first-failure.json',failure.firstFailure);}catch{};try{await writePublic('failure.json',{status:'FAILED_OR_RETAINED',...failure,cleanupErrors,runId:plan.runId,nativeEntered,cancelled:signal?.aborted===true,sharedOutcome:structuredClone(plan.outcome),originalWholeAccepted:false});}catch{};throw Object.assign(new Error('A119_UI_EXECUTION_FAILED'),{code:'A119_UI_EXECUTION_FAILED'});}finally{unbindCancellation();}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const [mode,proposalFile,approvalFile]=process.argv.slice(2);const controller=new AbortController();for(const sig of ['SIGINT','SIGTERM','SIGHUP'])process.once(sig,()=>controller.abort());
 // Suppress the unchanged leaf's redundant console summary; its complete fixed
 // safe-error business result is independently persisted by the leaf and entry.
 console.log=()=>{};
 try{assert.equal(mode,'--execute-approved-once');assert(proposalFile&&approvalFile&&process.argv.length===5);const result=await executeAssemblyFuture({proposal:JSON.parse(await fs.readFile(proposalFile,'utf8')),approvalFile,signal:controller.signal});process.stdout.write(JSON.stringify(result)+'\n');if(result.status!=='ORIGINAL_UI_EXECUTED_ROOT_ACCEPTANCE_REQUIRED')process.exitCode=1;}
 catch(e){process.stderr.write(JSON.stringify({status:'FAILED_OR_RETAINED',code:safeCode(e),originalWholeAccepted:false,automaticRetry:false})+'\n');process.exitCode=1;}
}
