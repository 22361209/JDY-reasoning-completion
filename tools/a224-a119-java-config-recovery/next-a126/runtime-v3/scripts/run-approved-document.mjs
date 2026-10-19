import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {initializeApprovedDocument} from './initialize-document-run.mjs';
import {runDocumentPlan,assertDocumentRuntime} from './run-document-native.mjs';
import {verifyInputPins} from './local-runtime.mjs';
export async function loadDocumentBrowser(plan,{signal,fsIO=fs,importBrowser=url=>import(url)}={}){const active=()=>assert(!signal?.aborted,'DOCUMENT_CANCELLED');active();await verifyInputPins(plan.browser.files,fsIO);active();const {chromium}=await importBrowser(pathToFileURL(plan.browser.modulePath).href);active();assert.equal(chromium.executablePath(),plan.browser.executablePath,'DOCUMENT_BROWSER_EXECUTABLE_DRIFT');return chromium;}
// Only a completed initializer gives us an exact private-file inventory. Native
// entry transfers lifecycle ownership, so unknown native outcomes retain files.
async function cleanupBeforeDocumentNative(plan){
 const inspect=async pin=>{const st=await fs.lstat(pin.path);assert(st.isFile()&&!st.isSymbolicLink()&&(st.mode&0o777)===0o600&&st.uid===process.getuid(),'DOCUMENT_PRIVATE_CLEANUP_FILE_REFUSED');assert.equal(await fs.realpath(pin.path),pin.realpath,'DOCUMENT_PRIVATE_CLEANUP_PATH_DRIFT');assert.deepEqual(Object.fromEntries(Object.keys(pin.identity).map(k=>[k,st[k]])),pin.identity,'DOCUMENT_PRIVATE_CLEANUP_IDENTITY_DRIFT');};
 // Validate the entire inventory before deleting any file, then recheck each.
 for(const pin of plan.privateCleanup)await inspect(pin);
 for(const pin of plan.privateCleanup){await inspect(pin);await fs.unlink(pin.path);}
}
export async function runApprovedDocument({proposal,approval,ready,approvalFile,onHumanHandoff=async()=>{}}){
 assertDocumentRuntime();
 const controller=new AbortController(),signals=new Map();for(const name of ['SIGINT','SIGTERM','SIGHUP']){const handler=()=>controller.abort(name);signals.set(name,handler);process.on(name,handler);}let initialized,result,nativeEntered=false;
 try{
  initialized=await initializeApprovedDocument({proposal,approval,ready,approvalFile,signal:controller.signal});assert(!controller.signal.aborted,'DOCUMENT_CANCELLED');
  const plan={...initialized.plan,...initialized.privateInput};const chromium=await loadDocumentBrowser(plan,{signal:controller.signal});
  assert(!controller.signal.aborted,'DOCUMENT_CANCELLED');await onHumanHandoff({kind:'LOCAL_CODEX_NORMAL_UI_HANDOFF',path:initialized.credentialHandoff,task:plan.task,actorCount:plan.actors.length,normalUiPasswordUse:true,apiPasswordUse:false});
  assert(!controller.signal.aborted,'DOCUMENT_CANCELLED');nativeEntered=true;result=await runDocumentPlan(plan,{chromium,signal:controller.signal});
  if(result.ok&&result.cleanup?.closed){for(const pin of initialized.plan.privateCleanup){const st=await fs.lstat(pin.path);assert(st.isFile()&&!st.isSymbolicLink()&&(st.mode&0o777)===0o600&&st.uid===process.getuid());assert.deepEqual(Object.fromEntries(Object.keys(pin.identity).map(k=>[k,st[k]])),pin.identity,'DOCUMENT_PRIVATE_CLEANUP_IDENTITY_DRIFT');await fs.unlink(pin.path);}result.privateInputsRemoved=true;}else result.privateInputsRetained=true;
  const accepted=result.ok===true&&result.cleanup?.closed===true&&result.privateInputsRemoved===true;
  Object.assign(result,{scopeOutcome:accepted?'SCOPED_BUSINESS_ACCEPTED':'CURRENT_SCOPE_NOT_ACCEPTED',businessAccepted:accepted,originalWholeAccepted:false,excludedFeatureIds:['F021'],scopeApplicability:initialized.plan.scopeApplicability,runtimeApprovalEvidence:{path:approvalFile,sha256:initialized.plan.approvalSha256},runtimeApprovalEntry:'A126',runtimeApprovalReusedFromA112:false,currentCandidate:proposal.inputs.inputPins.find(pin=>pin.path.endsWith('/candidate/scripts/a126-sales-daily-usability-regression.mjs')),executedLeaf:initialized.plan.leafPins.find(pin=>pin.path===initialized.plan.leafPath)});
  return result;
 }catch(error){
  if(initialized&&!nativeEntered){try{await cleanupBeforeDocumentNative(initialized.plan);}catch(cleanupError){throw new AggregateError([error,cleanupError],'DOCUMENT_PRE_NATIVE_PRIVATE_CLEANUP_FAILED');}}
  throw error;
 }finally{for(const[name,handler]of signals)process.removeListener(name,handler);if(initialized)for(const key of Object.keys(initialized.privateInput)){if(typeof initialized.privateInput[key]==='object')for(const k of Object.keys(initialized.privateInput[key]))initialized.privateInput[key][k]='';else initialized.privateInput[key]='';}}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const [mode,proposalFile,approvalFile,readyFile]=process.argv.slice(2);assert.equal(mode,'--approved-run');assert(proposalFile&&approvalFile&&readyFile);const [proposal,approval,ready]=await Promise.all([proposalFile,approvalFile,readyFile].map(async f=>JSON.parse(await fs.readFile(f,'utf8'))));
 const result=await runApprovedDocument({proposal,approval,ready,approvalFile,onHumanHandoff:r=>process.stdout.write(JSON.stringify(r)+'\n')});process.stdout.write(JSON.stringify(result)+'\n');if(!result.ok)process.exitCode=1;
}
