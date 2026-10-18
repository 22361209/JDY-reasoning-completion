import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {randomBytes} from 'node:crypto';
import {caseScope,canonical,sha256} from './migration-case-support.mjs';
import {createA141Native} from './a141-native.mjs';
import {createA141ManualProvider} from './a141-manual-provider.mjs';
import {verifyFrozenFrontend} from './a141-frontend.mjs';
import {loadPinnedChromium} from './a141-pinned-browser.mjs';
import {verifyInputPins,nativePreflight,concreteNativeIO} from './local-runtime.mjs';
import {runA151NativeRestore} from './a151-native-case.mjs';
import {prepareA151Historical} from './helpers/a151-historical-preparation.mjs';
import {sanitizeA151Assertion} from './helpers/a151-public-diagnostics.mjs';
const scriptRoot=path.dirname(fileURLToPath(import.meta.url));
const stage=path.resolve(scriptRoot,'..'),packet=path.resolve(stage,'..');
const workspace='/Users/linzhenyue/Documents/Codex/2026-10-05/task';
const outputRoot=path.join(workspace,'a224-real-a151-20261019-0133');
const operatorScope=Object.freeze({operator:'codex',normalUiPassword:true,userGrant:'user_authorized_20261018_codex_normal_ui_login'});
const claims=new Set();
const readJSON=async p=>JSON.parse(await fs.readFile(p,'utf8'));
async function filesUnder(dir){const result=[];for(const entry of await fs.readdir(dir,{withFileTypes:true})){assert(!entry.isSymbolicLink(),'source aliases refused');const file=path.join(dir,entry.name);if(entry.isDirectory())result.push(...await filesUnder(file));else {assert(entry.isFile());result.push(file);}}return result.sort();}
async function pin(file){const st=await fs.lstat(file);assert(st.isFile()&&!st.isSymbolicLink()&&await fs.realpath(file)===file);return {path:file,realpath:file,sha256:sha256(await fs.readFile(file))};}
export async function buildMigrationPlan({task,runId}){
 assert.equal(task,'A151','A151_ONLY');
 const s=caseScope(task,runId),prefix=task.toLowerCase(),owner=`${prefix}-${runId}`,runDir=`/private/tmp/${owner}`;
 const old=await readJSON(path.join(scriptRoot,'runtime-template.json'));
 const p=JSON.parse(JSON.stringify(old).replaceAll('a141-a14120261013',owner).replaceAll('jdy_a141_mig_a14120261013',s.database).replaceAll('a14120261013',runId).replaceAll('jdy:a141:',`jdy:${prefix}:`).replaceAll('@@A141_DB_PASSWORD@@','@@MIGRATION_DB_PASSWORD@@'));
 Object.assign(p,{task,runId,mode:'restore_only',owner,workspaceRoot:workspace,sourceRoot:stage,evidenceRoot:path.join(outputRoot,'actual',owner),claimPath:path.join(outputRoot,'claims',owner+'.json'),runDir,journalDirectory:runDir+'/journal',databases:[s.database],commandTimeout:10000,stopTimeout:10000,historicalTimeout:300000,healthTimeout:120000,maxValidationWallMs:1800000,sqlMaxBytes:122880,clientOwners:[],pgReadyTimeout:60000,pgReadyProbeTimeout:2000,pgReadyInterval:250});
 p.pg.jdbcUrl=`jdbc:postgresql://${owner}-pg:5432/postgres`;
 p.backend.controlPath=runDir+'/control';p.backend.tmpPath=runDir+'/tmp';p.backend.controlDirectory={path:p.backend.controlPath,realpath:p.backend.controlPath,files:[],noFence:true};
 const template=p.backend.phaseConfigs['upgrade-current'].expectedProperties;
 p.backend.phaseConfigs=Object.fromEntries(['upgrade-current','restore'].map(name=>[name,{database:s.database,port:18280,configPath:`${runDir}/${name}/backend.properties`,expectedProperties:template,sha256:sha256(template)}]));
 p.budget={databaseCount:1,userCount:3,extraAdminGrants:1,containerAllocations:4,backendStarts:2,peakContainers:3,peakBackendMain:1,volumeCount:2,networkCount:1,agentLogins:1,humanLoginCount:0,browserCount:1,contextCount:1,frontendListenerCount:1,generatedDatabaseCredentials:1,newApplicationCredentials:1,adminCredentialInitializations:1,historicalMigrationCalls:1,nativeBackupCreateCalls:0,nativeRestoreCalls:1,normalLogoutCalls:1};
 p.historicalTargets=[107];p.operatorScope={...operatorScope};
 p.manualAdminBootstrap={kind:'initialize-existing-seed-admin-once',database:s.database,username:'admin',credentialPath:runDir+'/manual-admin.txt',algorithm:'pbkdf2-sha256-v1'};
 p.manualScope={task,tenantCode:s.tenantCode,tenantId:s.tenantId,backupName:s.backupName,requestAllowlist:[{method:'GET',path:'/api/system/session'},{method:'POST',path:`/api/system/account-sets/current/backups/${s.backupName}/restore`}]};
 p.manualScopeSha256=sha256(canonical(p.manualScope));
 const assets=await readJSON(path.join(scriptRoot,'frontend-assets.json'));
 p.frontend={assetRoot:path.join(stage,'frontend/dist'),origin:'http://127.0.0.1:15280',backendOrigin:'http://127.0.0.1:18280',files:assets.files};
 p.browser=await readJSON(path.join(scriptRoot,'browser-pins.json'));
 const externalFile=path.join(scriptRoot,'external-runtime-pins.json'),externalBytes=await fs.readFile(externalFile);
 assert.equal(sha256(externalBytes),'625255ee7ca44053f6bd6d3219b74436a3b5a5036500962fd77dc9673748a84c','accepted external dependency closure changed');
 const external=JSON.parse(externalBytes);await verifyInputPins(external,fs);
 const historical=await readJSON(path.join(scriptRoot,'historical-cache-pins.json'));assert.equal(historical.length,133,'historical cache closure');await verifyInputPins(historical,fs);
 const ownFiles=[...await filesUnder(stage),path.join(packet,'build-proposal.mjs')],pins=new Map();
 for(const entry of [...await Promise.all(ownFiles.map(pin)),...external,...historical]){assert(!pins.has(entry.path),'duplicate source pin');pins.set(entry.path,entry);}
 p.inputPins=[...pins.values()].sort((a,b)=>a.path.localeCompare(b.path));
 for(const file of [p.backend.jar,p.backend.jdk21,p.browser.modulePath,p.browser.executablePath,p.historicalMaven,...p.browser.files.map(x=>x.path)])assert(pins.has(file),'required runtime dependency pin missing');
 assert.equal(pins.get(p.backend.jar).sha256,p.backend.jarSha256,'accepted backend JAR changed');
 assert.equal(pins.get(p.backend.jdk21).sha256,'04005388bac0c272ea914210ca519ce94b2f873ea3962b9874a6859f74d7f279','accepted JDK changed');
 assert.equal(pins.get(path.join(scriptRoot,'a151-native-case.mjs')).sha256,'3008f910a4fd20125e6cf2421887ad758cd602ff8e5d1cd9418f312d966dbd9d','A151 original business leaf changed');
 p.initializerAuthority='superuser jdy limited to this run isolated PostgreSQL instance';
 p.actualReady=false;p.actualReadyConditions=['new exact plan/budget/resource approval','Codex submits the owned admin password through the normal fixed local login page','actual current native case and independent cleanup evidence pass'];
 p.planSha256=sha256(canonical(p));return p;
}
export async function admitMigrationPlan(proposal,approval){
 const rebuilt=await buildMigrationPlan({task:proposal.task,runId:proposal.runId});assert.equal(canonical(proposal),canonical(rebuilt),'frozen proposal/input/owner drift');
 assert(approval?.approved===true&&approval.source===proposal.task&&approval.runId===proposal.runId&&approval.mode==='restore_only'&&approval.planSha256===proposal.planSha256&&typeof approval.futureApprovalId==='string'&&approval.futureApprovalId.length>0,'new exact approval required');
 assert.equal(canonical(approval.budget),canonical(proposal.budget),'exact resources must be approved');assert(!Object.hasOwn(approval,'manualLogin'),'old manual login declaration refused');assert.equal(canonical(approval.operatorScope),canonical(operatorScope),'exact Codex UI authority required');assert.equal(approval.ready,true);assert.equal(approval.initializeSeedAdmin,true);
 const key=proposal.task+':'+proposal.runId;assert(!claims.has(key),'one-use run already claimed');claims.add(key);
 const p=structuredClone(proposal);p.admission={source:p.task,approved:true,futureApprovalId:approval.futureApprovalId,userCount:3,approvedUserLimit:3,backendCount:2,initializeSeedAdmin:true};p.authorization={...operatorScope,ready:true};p.approvedDriver=true;return p;
}
export async function runMigrationDriver(plan,{signal,chromium:loadedChromium}={}){
 assert.equal(plan.task,'A151','A151_ONLY');
 const native=createA141Native(plan),controller=new AbortController();
 const cancel=()=>{controller.abort();native.cancel();};signal?.addEventListener('abort',cancel,{once:true});if(signal?.aborted)cancel();
 const timer=setTimeout(cancel,plan.maxValidationWallMs);let manual,result,error=null,cleanup=null,manualClosed=false,manualCloseReceipt=null;
 let compatibilityWindowUnsettled=false,compatibilityWindowEntered=false,compatibilityWindowSettled=false;
 const owner={...native,plan,runId:plan.runId,evidenceRoot:plan.evidenceRoot,
  active(){assert(!controller.signal.aborted,'migration cancelled');},
  processesClosed(){
   const closed=native.processesClosed();
   if(closed===true){assert(!compatibilityWindowEntered,'A151_COMPAT_WINDOW_REENTRY');compatibilityWindowEntered=true;compatibilityWindowUnsettled=true;}
   return closed;
  },
  async startBackend(database,phase){
   assert.equal(database,plan.databases[0],'A151_BACKEND_DATABASE_SCOPE');
   if(phase==='restore')assert(compatibilityWindowEntered&&compatibilityWindowUnsettled&&!compatibilityWindowSettled,'A151_COMPAT_WINDOW_REQUIRED');
   const backend=await native.startBackend(database,phase);
   if(phase==='restore'){assert(!controller.signal.aborted,'A151_RESTORE_START_CANCELLED');compatibilityWindowUnsettled=false;compatibilityWindowSettled=true;}
   return backend;
  }
 };
 const safeCode=(e,fallback)=>typeof e?.code==='string'&&/^[A-Z_0-9]{1,80}$/.test(e.code)?e.code:fallback;
 try{
  owner.active();const chromium=loadedChromium??await loadPinnedChromium(plan);owner.active();
  manual=createA141ManualProvider({plan,chromium,nativeOwner:native,signal:controller.signal});owner.manualProvider=manual;plan.clientOwners.push(manual);
  await native.provision();result=await runA151NativeRestore(owner);
 }catch(e){error={code:safeCode(e,'NATIVE_CASE_FAILED'),...sanitizeA151Assertion(e,plan.inputPins)};}
 finally{
  // Keep cancellation connected until all public client and native cleanup settles.
  try{
   if(manual){await manual.close();manualCloseReceipt=manual.closeOutcome();manualClosed=manualCloseReceipt.settled===true&&manualCloseReceipt.clientsClosed===true&&manualCloseReceipt.frontendClosed===true&&manualCloseReceipt.drained===true&&manualCloseReceipt.cancelled===false&&Array.isArray(manualCloseReceipt.errors)&&manualCloseReceipt.errors.length===0&&manual.drained();}
   else manualClosed=true;
   if(!manualClosed)error??={code:'MIGRATION_MANUAL_CLOSE_UNPROVEN'};
  }catch{manualCloseReceipt=manual?.closeOutcome()??null;manualClosed=false;error??={code:'MIGRATION_MANUAL_CLOSE_FAILED'};}
  const httpState=manual?.httpOutcome()??{unknown:false,pending:false,reserved:false,backupAttempts:0,restoreAttempts:0};
  try{cleanup=await native.closeNative({retainData:!manualClosed||compatibilityWindowUnsettled||owner.sqlOutcomeUnknown===true||httpState.unknown||httpState.pending||httpState.reserved});}
  catch(e){cleanup={cleanupComplete:false,retainData:null,outcomeUnknown:true,errors:[{code:safeCode(e,'NATIVE_CLEANUP_UNKNOWN')}]};error??={code:'NATIVE_CLEANUP_UNKNOWN'};}
  clearTimeout(timer);signal?.removeEventListener('abort',cancel);
 }
 const httpOutcome=manual?.httpOutcome()??{unknown:false,pending:false,reserved:false,backupAttempts:0,restoreAttempts:0};
 const ok=result?.ok===true&&compatibilityWindowEntered&&compatibilityWindowSettled&&!compatibilityWindowUnsettled&&!error&&!controller.signal.aborted&&owner.sqlOutcomeUnknown!==true&&!httpOutcome.unknown&&!httpOutcome.pending&&!httpOutcome.reserved&&manualCloseReceipt?.normalLogoutVerified===true&&manualClosed&&cleanup?.cleanupComplete===true&&cleanup?.retainData===false&&cleanup.errors.length===0;
 const receipt={task:plan.task,ordinal:134,runId:plan.runId,planSha256:plan.planSha256,execution:'ACTUAL_NATIVE_CODEX_NORMAL_UI',ok,businessPass:ok,result:result??null,failure:error,compatibilityWindow:{entered:compatibilityWindowEntered,settled:compatibilityWindowSettled,unsettled:compatibilityWindowUnsettled},historicalPreparation:plan.historicalPreparation??null,manualClosed,manualCloseReceipt,normalLogoutVerified:manualCloseReceipt?.normalLogoutVerified===true,manualReceipts:manual?.receipts()??[],sqlOutcomeUnknown:owner.sqlOutcomeUnknown===true,httpOutcomeUnknown:httpOutcome.unknown,httpOutcome,cleanup,actual:true};
 await fs.writeFile(path.join(plan.evidenceRoot,'result.json'),JSON.stringify(receipt,null,2)+'\n',{flag:'wx',mode:0o600});
 return receipt;
}
export async function executeMigration(proposal,approval,{signal}={}){
 let plan,preflight,chromium;
 try{
  plan=await admitMigrationPlan(proposal,approval);assert(!signal?.aborted);await verifyInputPins(plan.inputPins,fs);await verifyFrozenFrontend(plan,fs);
  const actualParent=path.dirname(plan.evidenceRoot);for(const dir of [workspace,packet,stage,'/private/tmp',actualParent,path.dirname(plan.claimPath)]){const st=await fs.lstat(dir);assert(st.isDirectory()&&!st.isSymbolicLink()&&await fs.realpath(dir)===dir,'canonical parent required');}
  for(const file of [plan.runDir,plan.evidenceRoot]){await assert.rejects(fs.lstat(file),{code:'ENOENT'},'fresh private/evidence output required');}
  preflight=await nativePreflight(plan,concreteNativeIO(plan,async()=>{},undefined,fs));assert(!signal?.aborted);
  chromium=await loadPinnedChromium(plan);assert(!signal?.aborted);
 }catch(error){
  if(proposal?.task==='A151'&&/^[a-f0-9]{12}$/.test(proposal?.runId??''))try{await fs.writeFile(path.join(outputRoot,'evidence',`${proposal.task}-${proposal.runId}-first-preflight-refusal.json`),JSON.stringify({task:proposal.task,runId:proposal.runId,phase:'admission-and-preflight',ok:false,code:'ADMISSION_OR_PREFLIGHT_REFUSED',nativeStarted:false,credentialsGenerated:false})+'\n',{flag:'wx',mode:0o600});}catch{}
  throw error;
 }
 const created=new Map();let driverEntered=false;
 const remember=async file=>{const st=await fs.lstat(file);assert(!st.isSymbolicLink()&&await fs.realpath(file)===file);created.set(file,{dev:st.dev,ino:st.ino,directory:st.isDirectory(),sha256:st.isFile()?sha256(await fs.readFile(file)):null});};
 const verifyCreated=async()=>{for(const [file,old] of created){const st=await fs.lstat(file);assert(!st.isSymbolicLink()&&st.dev===old.dev&&st.ino===old.ino&&await fs.realpath(file)===file,'private identity changed');if(old.directory){const expected=[...created.keys()].filter(p=>path.dirname(p)===file).map(p=>path.basename(p)).sort();assert.deepEqual((await fs.readdir(file)).sort(),expected,'private directory acquired unknown files');}else assert.equal(sha256(await fs.readFile(file)),old.sha256,'private file changed');}};
 const create=async(dir)=>{assert(!signal?.aborted);await fs.mkdir(dir,{mode:0o700});const st=await fs.lstat(dir);assert(!st.isSymbolicLink()&&await fs.realpath(dir)===dir);if(dir===plan.runDir||dir.startsWith(plan.runDir+'/'))await remember(dir);};
 const write=async(file,bytes)=>{assert(!signal?.aborted);await fs.writeFile(file,bytes,{flag:'wx',mode:0o600});await remember(file);};
 try{
  // Durable one-use admission lives outside the cleaned private directory. Never delete this claim.
  await fs.writeFile(plan.claimPath,canonical({task:plan.task,runId:plan.runId,planSha256:plan.planSha256,futureApprovalId:plan.admission.futureApprovalId})+'\n',{flag:'wx',mode:0o600});
  await create(plan.runDir);await create(plan.journalDirectory);await create(plan.backend.controlPath);await create(plan.backend.tmpPath);await create(plan.evidenceRoot);const ev=await fs.lstat(plan.evidenceRoot);plan.evidenceIdentity={dev:ev.dev,ino:ev.ino};
  await fs.writeFile(path.join(plan.evidenceRoot,'native-preflight.json'),JSON.stringify({...preflight,operator:'codex'},null,2)+'\n',{flag:'wx',mode:0o600});
  // Credentials are generated only after exact admission; the owned UI helper submits the admin password privately.
  plan.privateInitialEnv={POSTGRES_PASSWORD:randomBytes(32).toString('hex'),POSTGRES_USER:'jdy',POSTGRES_DB:'postgres'};plan.privateOwnerCapability=randomBytes(32).toString('hex');
  await write(path.join(plan.runDir,'claim.json'),canonical({task:plan.task,runId:plan.runId,planSha256:plan.planSha256}));
  for(const [name,c] of Object.entries(plan.backend.phaseConfigs)){await create(path.dirname(c.configPath));c.expectedProperties=c.expectedProperties.replace('@@MIGRATION_DB_PASSWORD@@',plan.privateInitialEnv.POSTGRES_PASSWORD);c.sha256=sha256(c.expectedProperties);await write(c.configPath,c.expectedProperties);plan.inputPins.push({path:c.configPath,realpath:c.configPath,sha256:c.sha256});}
  plan.historicalPreparation=await prepareA151Historical(plan,{create,write,created,fsIO:fs});
  await verifyCreated();assert(!signal?.aborted);driverEntered=true;return await runMigrationDriver(plan,{signal,chromium});
 }catch(error){
  if(!driverEntered){try{await fs.writeFile(path.join(outputRoot,'evidence',`${plan.task}-${plan.runId}-preflight-refusal.json`),JSON.stringify({task:plan.task,runId:plan.runId,planSha256:plan.planSha256,phase:'before-driver',ok:false,code:typeof error.code==='string'&&/^[A-Z_0-9]{1,80}$/.test(error.code)?error.code:'PREFLIGHT_OR_PRIVATE_PREPARATION_FAILED',nativeStarted:false})+'\n',{flag:'wx',mode:0o600});}catch{}}
  throw error;
 }finally{
  if(!driverEntered&&created.has(plan.runDir)){await verifyCreated();await fs.rm(plan.runDir,{recursive:true,force:false});}
 }
}
export async function main(argv=process.argv.slice(2)){
 if(argv[0]==='--plan'){assert.equal(argv.length,3);return buildMigrationPlan({task:argv[1],runId:argv[2]});}
 assert.equal(argv.length,2,'Usage: migration-run.mjs PLAN.json APPROVAL.json');const controller=new AbortController();const cancel=()=>controller.abort();process.on('SIGINT',cancel);process.on('SIGTERM',cancel);
 try{return await executeMigration(await readJSON(argv[0]),await readJSON(argv[1]),{signal:controller.signal});}finally{process.removeListener('SIGINT',cancel);process.removeListener('SIGTERM',cancel);}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)main().then(r=>{process.stdout.write(JSON.stringify(process.argv[2]==='--plan'?r:{task:r.task,ok:r.ok,businessPass:r.businessPass,cleanup:r.cleanup})+'\n');if(process.argv[2]!=='--plan'&&!r.ok)process.exitCode=1;}).catch(()=>{process.stderr.write('MIGRATION_RUN_REFUSED_OR_FAILED\n');process.exitCode=1;});
