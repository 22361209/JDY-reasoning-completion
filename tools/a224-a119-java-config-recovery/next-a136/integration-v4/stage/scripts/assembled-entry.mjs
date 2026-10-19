import assert from 'node:assert/strict';
import {waitAssemblySubstrate} from './assembly-substrate-ready.mjs';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {createRuntime,concreteNativeIO,privateAtomicJournal,verifyInputPins,createBackendContainerPhases,nativePreflight} from './local-runtime.mjs';
import {createA105NativeDriver} from './a105-native-driver.mjs';
import {createA119NativeOwner} from './a119-native-owner.mjs';
import {createA136AuthBoundary} from './a136-auth-boundary.mjs';
import {createA136NativeAdapter} from './a136-native-adapter.mjs';
import {createA136ManualProvider} from './a136-manual-provider.mjs';
import {fetchA136Anonymous} from './a136-native-http.mjs';
import {admitAssemblyProposal,claimAssemblyOnce,initializeAssemblyPrivate,writeAssemblyNativeOwner,startAssemblyProxy,waitAssemblyHealth,provisionAssemblyActors,cleanupAssemblyPrivate} from './future-initializer.mjs';
const packet=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const hash=b=>createHash('sha256').update(b).digest('hex');

function assertA136ExecutingPins(pins){for(const file of ['assembled-entry.mjs','future-initializer.mjs','a136-native-adapter.mjs','a136-manual-provider.mjs','a136-current-batch.mjs','a136-original-clauses.mjs','a136-full-cas.mjs','a136-native-http.mjs','local-runtime.mjs','assembly-substrate-ready.mjs','a136-action-ledger.mjs','a136-credential-custody.mjs','a136-normal-ui-operator.mjs','a136-auth-boundary.mjs','helpers/manual-original-form.mjs','helpers/manual-browser-runtime.mjs'])assert(pins.some(p=>p.path===fileURLToPath(new URL(file,import.meta.url))),'A136_EXECUTING_MODULE_PIN_REQUIRED');}
export async function verifyAssemblyInputs(plan) {
  assert(['A105','A119_UI','A136'].includes(plan.task));
  const manifest=JSON.parse(await fs.readFile(packet+'/RUNTIME-PINS.json','utf8'));
  assert.equal(hash(await fs.readFile(packet+'/RUNTIME-PINS.json')),plan.assemblyManifestSha256,'ASSEMBLY_MANIFEST_PIN');
  await verifyInputPins(manifest.files,fs);if(plan.task==='A136')assertA136ExecutingPins(manifest.files);
  assert.equal(plan.formalProject,'/Users/linzhenyue/Projects/JDY 推理补完');
  assert(plan.sourceRoot.startsWith(plan.runDir+'/')&&plan.sourceRoot!==plan.formalProject,'ASSEMBLY_EXCLUSIVE_SOURCE');
  assert.equal(plan.admission.source,plan.task);assert.equal(plan.admission.approved,true);
  const a=await fs.readFile(plan.approvalFile);assert.equal(hash(a),plan.approvalSha256);
  const approval=JSON.parse(a);assert.equal(approval.status,'APPROVED');assert.equal(approval.task,plan.task);assert.equal(approval.runId,plan.runId);
  assert.equal(approval.approvalId,plan.admission.futureApprovalId);assert.equal(approval.scopeDigest,plan.scopeDigest);
  assert.equal(approval.assemblyManifestSha256,plan.assemblyManifestSha256);
  if(plan.task==='A136'){assert.equal(approval.originalClauses,plan.originalClauses);assert.equal(plan.originalClauses,true,'A136_FULL_TECHNICAL_CLAUSES_REQUIRED');}
  assert.equal(plan.pg.database,'jdy_erp');
  await verifyInputPins(plan.inputPins,fs);return {manifest,approval};
}

// Complete native resource ownership: creation, exact actor setup, body, closeout.
// This function requires a fully admitted/private initialized plan, never a proposal.
export async function runAssembledCandidate(plan,{chromium,signal}={}) {
  signal?.throwIfAborted();await verifyAssemblyInputs(plan);assert(chromium&&typeof chromium.launch==='function');
  const persist=privateAtomicJournal(plan.journalDirectory,fs),io=concreteNativeIO(plan,persist);
  plan.driverIdentity=await io.captureHost({pid:process.pid},{port:plan.ports.frontend});
  if(plan.task==='A105') {
    assert.equal(plan.leafPath,plan.sourceRoot+'/scripts/a105-bill-lifecycle-regression.mjs');
    const driver=createA105NativeDriver(plan,{chromium,signal});let body;
    try{body=await driver.run();}finally{const closure=await driver.cleanup();if(body)body.resourceCleanup=closure;}
    return body;
  }
  const runtime=createRuntime(plan,io),backend=createBackendContainerPhases(plan,io);io.backendPhaseEvidence=async()=>backend.evidence();
  let proxy,owner,provider,adapter,body,clientsClosed=false;
  await nativePreflight(plan,io);for(const port of Object.values(plan.ports))assert(await io.fixedPortEmpty(port),'ASSEMBLY_PORT_BUSY');
  try {
    await runtime.provision();signal?.throwIfAborted();plan.network.id=runtime.state.network.id;
    await waitAssemblySubstrate({plan,io,runtime,signal});
    signal?.throwIfAborted();proxy=await startAssemblyProxy(plan,io,signal);await writeAssemblyNativeOwner(plan,io);
    await backend.startBackendContainerPhase(plan.task==='A119_UI'?'a119-ui':'bootstrap');await waitAssemblyHealth(plan,backend,signal);
    if(plan.task==='A136')io.a136Boundary=createA136AuthBoundary({plan,persist,signal,fsIO:fs,assertScope:async()=>{signal?.throwIfAborted();await verifyInputPins(plan.inputPins,fs);await runtime.assertCurrentIdentity();const phase=io.backendPhaseEvidence?await io.backendPhaseEvidence():backend.evidence();assert(phase.current&&!phase.pending&&!phase.unknown,'A136_CURRENT_BACKEND_REQUIRED');io.assertContainersSync([phase.current]);}});
    await provisionAssemblyActors(plan,io,runtime,backend,chromium,signal);
    if(plan.task==='A119_UI') {owner=createA119NativeOwner({plan,io,runtime,backend,chromium,signal});body=await owner.run();}
    else {await backend.stopExactBackendContainer();io.fetchOwned=(url,options)=>fetchA136Anonymous(plan.target,url,options);provider=createA136ManualProvider({chromium,target:plan.target,io,signal,onPublicReceipt:async receipt=>persist({kind:'A136-MANUAL',receipt})});adapter=createA136NativeAdapter({plan,io,runtime,target:plan.target,manualProvider:provider});body=await adapter.run(plan.actorBindings,{mode:'ACTUAL',originalClauses:true});}
    return body;
  } finally {
    if(owner){const c=await owner.closeClients();clientsClosed=!c||(c.resourcesRemaining===0&&!c.errors.length);}else if(adapter)clientsClosed=body?.ok===true&&!body.retainResources;
    if(backend.evidence().current)await backend.stopExactBackendContainer();
    if(body?.ok===true&&clientsClosed){if(proxy)await proxy.close();plan.clientOwners=[{close:async()=>{},drained:async()=>clientsClosed}];await runtime.drainClients();body.resourceCleanup=await runtime.cleanup();}
    else {if(proxy)await proxy.close();await persist({kind:'ASSEMBLY_RETAINED',runId:plan.runId,reason:'BODY_OR_CLIENT_CLOSE_NOT_PROVEN',actualAcceptance:false});}
  }
}

export async function executeAssemblyFuture({proposal,approvalFile,ready,signal,onHumanReady=async()=>{}}){
  signal?.throwIfAborted();const rawApproval=await fs.readFile(approvalFile),approval=JSON.parse(rawApproval);let plan=admitAssemblyProposal(proposal,approval,ready);
  const manifestBytes=await fs.readFile(packet+'/RUNTIME-PINS.json'),externalBytes=await fs.readFile(packet+'/EXTERNAL-INPUTS.json');assert.equal(hash(manifestBytes),proposal.assemblyManifestSha256);assert.equal(hash(externalBytes),proposal.externalInputsSha256);const manifest=JSON.parse(manifestBytes),external=JSON.parse(externalBytes);
  await verifyInputPins(manifest.files,fs);if(plan.task==='A136')assertA136ExecutingPins(manifest.files);await verifyInputPins([external.jar,...external.frontend,...external.runtimeFiles],fs);for(const alias of external.runtimeAliases){const st=await fs.lstat(alias.path);assert(st.isSymbolicLink());assert.equal(await fs.readlink(alias.path),alias.target);assert.equal(await fs.realpath(alias.path),alias.realpath);}assert.equal(process.execPath,external.tools.node,'ASSEMBLY_NODE_EXECUTABLE_PIN');
  // Revalidate live readiness after potentially long hashing, before the single claim.
  signal?.throwIfAborted();plan=admitAssemblyProposal(proposal,approval,ready);await claimAssemblyOnce(plan,approval);
  const initialized=await initializeAssemblyPrivate(plan,external,manifest,{signal});plan=initialized.plan;plan.approvalFile=approvalFile;plan.approvalSha256=hash(rawApproval);
  // No native operation has started yet. An import, identity, cancellation or
  // operator callback failure must not strand the tracked credential/config files.
  // Once native execution is entered, retain them unless its cleanup proves closed.
  let nativeEntered=false;
  try {
    signal?.throwIfAborted();const {chromium}=await import(pathToFileURL(external.playwrightModule).href);assert.equal(chromium.executablePath(),external.browserExecutable);
    await onHumanReady({runId:plan.runId,task:plan.task,credentialFile:plan.loginCredentialFile,mode:'0600',passwordAutomation:plan.task==='A136',operator:plan.task==='A136'?'codex':'human',humanReadinessClaim:plan.task!=='A136',apiPasswordSubmission:false,originalManualForms:true});
    signal?.throwIfAborted();nativeEntered=true;
    const body=await runAssembledCandidate(plan,{chromium,signal});if(body?.ok===true&&body.resourceCleanup?.closed===true)await cleanupAssemblyPrivate(initialized.created);
    return {task:plan.task,runId:plan.runId,body,originalWholeAccepted:false,rootAcceptanceReceiptRequired:true};
  } catch(error) {
    if(!nativeEntered)try{await cleanupAssemblyPrivate(initialized.created);}catch(cleanupError){throw new AggregateError([error,cleanupError],'ASSEMBLY_PRE_NATIVE_PRIVATE_CLEANUP_FAILED_OR_RETAINED');}
    throw error;
  }
}

// No default action. A future operator supplies the exact separate approval and
// fresh READY record; this preparation never creates either one automatically.
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const [mode,proposalPath,approvalFile,readyPath]=process.argv.slice(2);assert.equal(mode,'--execute-approved-once');assert(proposalPath&&approvalFile&&readyPath);const controller=new AbortController();for(const sig of ['SIGINT','SIGTERM','SIGHUP'])process.once(sig,()=>controller.abort());
  try{const result=await executeAssemblyFuture({proposal:JSON.parse(await fs.readFile(proposalPath,'utf8')),approvalFile,ready:JSON.parse(await fs.readFile(readyPath,'utf8')),signal:controller.signal,onHumanReady:async value=>console.log(JSON.stringify(value))});console.log(JSON.stringify(result));if(result.body?.ok!==true)process.exitCode=1;}catch(error){console.error(JSON.stringify({status:'FAILED_OR_RETAINED',code:'ASSEMBLY_EXECUTION_FAILED',actualAcceptance:false}));process.exitCode=1;}
}

export const assemblyRequirements=Object.freeze({
  mode:'ASSEMBLED_NATIVE_CANDIDATES_NO_ACTUAL_AUTHORIZATION',actualReady:false,
  A105:'Owns native provisioning, manual opaque session, 105-table CAS restoration; original 401/409 wait for human-issued requests.',
  A119_UI:'Creates exact native substrate/proxy, two self-owned ADMIN case actors, request fence and opaque human sessions; original normal/fault and eight snapshot calls remain.',
  A136:'Creates exact native substrate/proxy, five self-owned actors, one Codex-normal-UI-authenticated owned tenant and native phase owner; current nine and original clause receipts are separate.',
  A119_JAVA:'Original login-method authorization remains required; webpage manual login cannot replace internal CurrentSessionService.login.'
});
