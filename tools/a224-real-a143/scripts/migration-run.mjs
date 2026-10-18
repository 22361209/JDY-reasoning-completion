import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {randomBytes} from 'node:crypto';
import {admitMigrationPlan,packageRoot,sharedRoot} from './migration-plan.mjs';
import {digest} from './case-common.mjs';
import {createA142Case} from './a142-case.mjs';
import {createA143Case} from './a143-case.mjs';
import {createA141Native} from '../../a224-real-a141/stage/scripts/a141-native.mjs';
import {createA141ManualProvider} from './agent-provider.mjs';
import {loadPinnedChromium} from '../../a224-real-a141/stage/scripts/a141-pinned-browser.mjs';
import {verifyInputPins,nativePreflight,concreteNativeIO} from '../../a224-real-a141/stage/scripts/local-runtime.mjs';
import {verifyFrozenFrontend} from '../../a224-real-a141/stage/scripts/a141-frontend.mjs';
async function absent(file){try{await fs.lstat(file);}catch(e){assert.equal(e.code,'ENOENT');return;}throw new Error('FRESH_PATH_REQUIRED');}
async function canonicalDirectory(file){const st=await fs.lstat(file);assert(st.isDirectory()&&!st.isSymbolicLink()&&await fs.realpath(file)===file,'canonical directory required');return st;}
export async function executeMigration(proposal,approval,{signal}={}){
 // This is the only production entry. Admission precedes random secret creation,
 // private file allocation, Docker construction, HTTP, and Chromium startup.
 const plan=admitMigrationPlan(proposal,approval),controller=new AbortController();
 const cancel=()=>controller.abort();signal?.addEventListener('abort',cancel,{once:true});if(signal?.aborted)cancel();
 const active=()=>assert(!controller.signal.aborted,'MIGRATION_CANCELLED');
 const created=new Map();
 const remember=async file=>{const st=await fs.lstat(file);assert(!st.isSymbolicLink()&&await fs.realpath(file)===file);created.set(file,{dev:st.dev,ino:st.ino,directory:st.isDirectory(),sha256:st.isFile()?digest(await fs.readFile(file,'utf8')):null});};
 const verifyCreated=async()=>{for(const [file,old] of created){const st=await fs.lstat(file);assert(!st.isSymbolicLink()&&st.dev===old.dev&&st.ino===old.ino&&await fs.realpath(file)===file,'created private identity changed');if(old.directory){const expected=[...created.keys()].filter(p=>path.dirname(p)===file).map(p=>path.basename(p)).sort();assert.deepEqual((await fs.readdir(file)).sort(),expected,'private directory acquired unknown files');}else assert.equal(digest(await fs.readFile(file,'utf8')),old.sha256,'private file changed');}};
 let native,manual,enteredNative=false,runCreated=false,evidenceCreated=false,manualClosed=false,manualCloseReceipt=null,cleanup=null,error=null,result=null;
 const timer=setTimeout(cancel,1800000);
 try{
  active();for(const dir of [packageRoot,sharedRoot,'/private/tmp'])await canonicalDirectory(dir);
  await absent(plan.runDir);await absent(plan.evidenceRoot);await verifyInputPins(plan.inputPins,fs);await verifyFrozenFrontend(plan,fs);active();
  const preflight=await nativePreflight(plan,concreteNativeIO(plan,async()=>{},undefined,fs));active();
  const chromium=await loadPinnedChromium(plan);active();
  await fs.mkdir(path.dirname(plan.evidenceRoot),{recursive:true,mode:0o700});await canonicalDirectory(path.dirname(plan.evidenceRoot));
  await fs.mkdir(plan.evidenceRoot,{mode:0o700});evidenceCreated=true;await fs.writeFile(plan.evidenceRoot+'/native-preflight.json',JSON.stringify({...preflight,operator:'codex'},null,2)+'\n',{flag:'wx',mode:0o600});const ev=await canonicalDirectory(plan.evidenceRoot);plan.evidenceIdentity={dev:ev.dev,ino:ev.ino};
  await fs.writeFile(plan.evidenceRoot+'/one-use-claim.json',JSON.stringify({task:plan.task,runId:plan.runId,planSha256:plan.planSha256,futureApprovalId:plan.admission.futureApprovalId})+'\n',{flag:'wx',mode:0o600});
  await fs.mkdir(plan.runDir,{mode:0o700});runCreated=true;await remember(plan.runDir);
  for(const d of [plan.journalDirectory,plan.backend.controlPath,plan.backend.tmpPath,path.dirname(plan.backend.phaseConfigs['current-tenant'].configPath)]){await fs.mkdir(d,{mode:0o700});await remember(d);}
  await fs.writeFile(plan.runDir+'/claim.json',JSON.stringify({task:plan.task,runId:plan.runId,planSha256:plan.planSha256})+'\n',{flag:'wx',mode:0o600});await remember(plan.runDir+'/claim.json');
  plan.privateInitialEnv={POSTGRES_PASSWORD:randomBytes(32).toString('hex'),POSTGRES_USER:'jdy',POSTGRES_DB:'postgres'};plan.privateOwnerCapability=randomBytes(32).toString('hex');
  const phase=plan.backend.phaseConfigs['current-tenant'];phase.expectedProperties=phase.expectedProperties.replace('@@DB_PASSWORD@@',plan.privateInitialEnv.POSTGRES_PASSWORD);phase.sha256=digest(phase.expectedProperties);
  await fs.writeFile(phase.configPath,phase.expectedProperties,{flag:'wx',mode:0o600});await remember(phase.configPath);await verifyCreated();plan.inputPins.push({path:phase.configPath,realpath:phase.configPath,sha256:phase.sha256});
  active();native=createA141Native(plan);manual=createA141ManualProvider({plan,chromium,nativeOwner:native,signal:controller.signal});
  plan.clientOwners.push(manual);const abortNative=()=>native.cancel();controller.signal.addEventListener('abort',abortNative,{once:true});
  try{
   active();enteredNative=true;await native.provision();await native.createDatabase(plan.databases[0]);plan.redisEmptyReceipt=await native.assertRedisEmpty();const backend=await native.startBackend(plan.databases[0],'current-tenant');
   const manualAdmin=await native.initializeManualAdmin();
   process.stdout.write(JSON.stringify({status:'CODEX_NORMAL_UI_LOGIN',username:manualAdmin.username,tenantCode:plan.manualScope.tenantCode,credentialFile:manualAdmin.credentialFile,url:'http://127.0.0.1:15280',automaticPasswordSubmission:true,operator:'codex',humanReadyClaim:false})+'\n');
   result=await (plan.task==='A142'?createA142Case:createA143Case)(plan,native,manual).run(backend);
  }catch(e){error={code:e.code??'MIGRATION_CASE_FAILED'};}
  finally{
   try{
    await manual.close();manualCloseReceipt=manual.closeOutcome();
    manualClosed=manualCloseReceipt.settled===true&&manualCloseReceipt.clientsClosed===true&&manualCloseReceipt.frontendClosed===true&&manualCloseReceipt.drained===true&&Array.isArray(manualCloseReceipt.errors)&&manualCloseReceipt.errors.length===0&&manual.drained();
    if(!manualClosed)error??={code:'MIGRATION_MANUAL_CLOSE_UNPROVEN'};
   }catch{manualCloseReceipt=manual.closeOutcome();manualClosed=false;error??={code:'MIGRATION_MANUAL_CLOSE_FAILED'};}
   const httpState=manual.httpOutcome();
   cleanup=await native.closeNative({retainData:!manualClosed||plan.sqlOutcomeUnknown===true||httpState.unknown||httpState.pending});controller.signal.removeEventListener('abort',abortNative);
  }
  const ok=result?.ok===true&&!error&&plan.httpOutcomeUnknown!==true&&manualCloseReceipt?.normalLogoutVerified===true&&manualClosed&&cleanup.cleanupComplete===true&&cleanup.retainData===false&&cleanup.errors.length===0;
  const receipt={task:plan.task,ordinal:plan.task==='A142'?122:124,runId:plan.runId,planSha256:plan.planSha256,execution:'ACTUAL_NATIVE_CODEX_NORMAL_UI',ok,businessPass:ok,assertions:result?.assertions??[],restoreApi:result?.restoreApi??null,tenantIsolation:result?.tenantIsolation??null,manualReceipts:manual.receipts(),manualClosed,manualCloseReceipt,normalLogoutVerified:manualCloseReceipt?.normalLogoutVerified===true,sqlOutcomeUnknown:plan.sqlOutcomeUnknown===true,httpOutcomeUnknown:plan.httpOutcomeUnknown===true,httpOutcome:manual.httpOutcome(),cleanup,error};
  await fs.writeFile(plan.evidenceRoot+'/result.json',JSON.stringify(receipt,null,2)+'\n',{flag:'wx',mode:0o600});
  return receipt;
 }finally{
  clearTimeout(timer);signal?.removeEventListener('abort',cancel);
  // If allocation was never attempted, only our freshly created private files
  // may be removed. Once native begins, its identity journal owns cleanup.
  if(runCreated&&!enteredNative){await verifyCreated();await fs.rm(plan.runDir,{recursive:true,force:false});}
 }
}
export async function main(argv=process.argv.slice(2)){
 assert(argv.length===2,'USAGE: node migration-run.mjs PROPOSAL.json FUTURE-APPROVAL.json');
 const c=new AbortController(),cancel=()=>c.abort();process.on('SIGINT',cancel);process.on('SIGTERM',cancel);
 try{const r=await executeMigration(JSON.parse(await fs.readFile(argv[0],'utf8')),JSON.parse(await fs.readFile(argv[1],'utf8')),{signal:c.signal});process.stdout.write(JSON.stringify({task:r.task,ok:r.ok,businessPass:r.businessPass,cleanup:r.cleanup})+'\n');if(!r.ok)process.exitCode=1;return r;}
 finally{process.removeListener('SIGINT',cancel);process.removeListener('SIGTERM',cancel);}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)main().catch(e=>{process.stderr.write(String(e.code??'MIGRATION_ENTRY_REFUSED')+'\n');process.exitCode=1;});
