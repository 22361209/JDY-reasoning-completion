import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import {constants} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash, randomBytes, pbkdf2Sync} from 'node:crypto';
import {createB4Bridge} from './b4-native-bridge.mjs';
import {createB4ManualProvider,publicA135ProviderFailure} from './b4-manual-provider.mjs';
import {publicDomDiagnostic} from './helpers/login-dom-contract.mjs';
import {renderB4Properties, waitB4SubstrateReady} from './b4-future-driver.mjs';
import {verifyInputPins,concreteNativeIO} from './local-runtime.mjs';
import {createHumanOnlyOwner} from './human-only-owner.mjs';
import {createA135Control} from './a135-control.mjs';
import {verifyA135DatabaseCredentials,projectA135PgCredentialFailure} from './a135-pg-credential-proof.mjs';

const sha = x => createHash('sha256').update(x).digest('hex');
const lit = x => `'${String(x).replaceAll("'", "''")}'`;
const check = (value, code) => { if (!value) throw Object.assign(new Error(code), {code}); };
const publicFailureCodes=new Set(['HUMAN_ONLY_FAILED','HUMAN_ONLY_CANCELLED','HUMAN_ONLY_SCOPE_REQUIRED','HUMAN_ONLY_EXACT_APPROVAL_REQUIRED','HUMAN_ONLY_APPROVAL_FLAGS_REQUIRED','HUMAN_ONLY_USER_READY_REQUIRED','HUMAN_ONLY_USER_READY_STALE','HUMAN_ONLY_PIN_REQUIRED','HUMAN_ONLY_EXPLICIT_WAIT_REQUIRED','HUMAN_ONLY_WALL_LIMIT_REQUIRED','HUMAN_ONLY_PLAYWRIGHT_MODULE_UNPINNED','HUMAN_ONLY_P03_EVIDENCE_CHANGED','HUMAN_ONLY_PRIOR_ARTIFACT_MANIFEST_CHANGED','HUMAN_ONLY_PRIOR_RESET_EVIDENCE_INVALID','HUMAN_ONLY_PRIOR_BUSINESS_RESTORE_INVALID','HUMAN_ONLY_PRIOR_RESOURCE_CLOSE_INVALID','HUMAN_ONLY_PRIOR_INDEPENDENT_REVIEW_INVALID','HUMAN_ONLY_PRIOR_SEAL_CHANGED','HUMAN_ONLY_PRIOR_SEAL_TYPE_CHANGED','HUMAN_ONLY_DAEMON_CHANGED','HUMAN_ONLY_CACHED_IMAGE_CHANGED','HUMAN_ONLY_PORT_BUSY','HUMAN_ONLY_BROWSER_EXECUTABLE_UNPINNED','HUMAN_ONLY_CUMULATIVE_DAEMON_CHANGED','HUMAN_ONLY_CUMULATIVE_PROJECT_CHANGED','HUMAN_ONLY_CUMULATIVE_PLAYWRIGHT_CHANGED','HUMAN_ONLY_ACCEPTED_INPUT_PIN_MISSING','HUMAN_ONLY_CLAIM_DIRECTORY_REFUSED','HUMAN_ONLY_CLAIM_FILE_REFUSED','HUMAN_ONLY_PRIVATE_DIRECTORY_REFUSED','HUMAN_ONLY_PRIVATE_FILE_REFUSED','HUMAN_ONLY_PRIVATE_FILE_CHANGED','HUMAN_ONLY_PRIVATE_WRITE_REFUSED','HUMAN_ONLY_ACTOR_HASH_CHANGED','HUMAN_ONLY_ACTOR_EXACT_IDENTITY_REQUIRED','HUMAN_ONLY_ACTOR_COMMIT_UNPROVEN','HUMAN_ONLY_ACTOR_PROVISION_RESULT_INVALID','HUMAN_ONLY_DATABASE_OID_REQUIRED','HUMAN_ONLY_MAIN_CONTAINER_ID_REQUIRED','HUMAN_ONLY_BODY_NOT_ACCEPTED','HUMAN_ONLY_ACTUAL_WAIT_DEADLINE_REQUIRED','HUMAN_ONLY_CLOSEOUT_DAEMON_CHANGED','HUMAN_ONLY_CLOSEOUT_LIST_UNPROVEN','HUMAN_ONLY_CLOSEOUT_LIST_INVALID','HUMAN_ONLY_CLOSEOUT_RECEIPT_REQUIRED','HUMAN_ONLY_CLOSEOUT_MAIN_UNPROVEN','HUMAN_ONLY_CLOSEOUT_OWNED_RESOURCE_REMAINS','HUMAN_ONLY_CLOSEOUT_PREEXISTING_RESOURCE_MISSING','HUMAN_ONLY_CLOSEOUT_PORT_REMAINS','HUMAN_ONLY_SECRET_CLEANUP_IDENTITY_CHANGED']);
for(const code of ['EACCES','EPERM','ENOENT','EEXIST','ECONNREFUSED','ECONNRESET','ETIMEDOUT','ERR_ASSERTION','INPUT_REALPATH_CHANGED','INPUT_TYPE_CHANGED','INPUT_SHA_CHANGED','PRIVATE_ENV_REQUIRED','SQL_SCOPE_REFUSED','FROZEN_SQL_CAPABILITY_REQUIRED','DAEMON_CHANGED','DOCKER_OUTCOME_UNKNOWN','NETWORK_CHANGED','ALLOCATION_IDENTITY_UNKNOWN','CONTAINER_IDENTITY_CHANGED','CONTAINER_START_UNKNOWN','BACKEND_CONTAINER_OUTCOME_UNKNOWN','BACKEND_ALLOCATION_CHANGED','BACKEND_START_UNKNOWN','BACKEND_IDENTITY_CHANGED','BACKEND_TERMINAL_UNKNOWN','DEV_OPEN_API_REFUSED','CONFIG_EXPECTED_DIGEST','CLIENT_DRAIN_UNKNOWN','CLIENT_NOT_DRAINED','RETAIN_SUBSTRATE','MANUAL_CANCELLED','B4_SUBSTRATE_READINESS_TIMEOUT','HUMAN_ONLY_ISOLATED_SOURCE_REQUIRED','HUMAN_ONLY_EVIDENCE_WORKSPACE_REFUSED','HUMAN_ONLY_EVIDENCE_ROOT_REFUSED','HUMAN_ONLY_EVIDENCE_ROOT_CHANGED','HUMAN_ONLY_EVIDENCE_PROJECT_NOT_EMPTY'])publicFailureCodes.add(code);
export const safeHumanOnlyError = error => ({name: ['Error','AssertionError','TimeoutError','AggregateError'].includes(error?.name) ? error.name : 'Error', code: publicFailureCodes.has(error?.code) ? error.code : 'HUMAN_ONLY_FAILED'});
const safeError=safeHumanOnlyError;
const fixedPorts = Object.freeze({pg:54270, redis:63270, backend:18270, frontend:15270});
const originalPreparedSha256 = '947f37e81a888bc24d007f5c85dda7514dad65ec891bb66d76ceebf42b37057e';
const acceptedArtifactsSha256 = 'f532d8fae9983fbdb8f5f5085f6aa56b86ebfcbf4b1a952e84ab5d879db4dad8';
const priorSealSha256 = 'd1f97d3ff4065e0fa9c630ec73b0daccc668ff38f392c2b8b04dcedd0017c6ef';
const priorBodySha256 = 'cc49d8fd4a8c1a03109473440b279a9528cf44da43e476db8733bd22cda1d545';
const workspaceRoot='/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-real-a135-20261019-0900';
export const humanOnlyBudget = Object.freeze({users:3, roleLinks:3, accountGrants:3, backends:1, backendPeak:1, humanLogins:0, agentLogins:4, databasePositiveCredentialProbes:1, databaseWrongPasswordProbes:1, screenshots:2, pgContainers:1, redisContainers:1, mainBackendContainers:1, volumes:2, networks:1, frontendProxy:1, browsers:1, browserContexts:4, resetRequests:0, resetFixtures:0, hostIsolationJvms:0, dummyListeners:0, mainPauseResumePairs:0, fullRegressionRuns:0, automaticReruns:0});

function validatePin(pin) {
 check(pin && typeof pin.path === 'string' && path.isAbsolute(pin.path) && pin.realpath === pin.path && /^[a-f0-9]{64}$/.test(pin.sha256), 'HUMAN_ONLY_PIN_REQUIRED');
}
export function defineHumanOnlyPlan(input) {
 const {runId, runDir, sourceRoot, inputPins, artifactPins, images, docker, ports=fixedPorts, toolPath, jar, jdk21, frontendDist, frontendPins, priorEvidence, humanWaitMs, maximumWallMs, playwrightModule,acceptedArtifacts,operatorAuthorization} = input;
 check(runId==='03bda800209b', 'HUMAN_ONLY_RUN_ID_REQUIRED');
 check(runDir === '/private/tmp/a135-agent-'+runId, 'HUMAN_ONLY_RUN_DIRECTORY_REQUIRED');
 check(sourceRoot===workspaceRoot+'/actual/project','HUMAN_ONLY_ISOLATED_SOURCE_REQUIRED');
 assert.deepEqual(ports, fixedPorts, 'HUMAN_ONLY_EXACT_FOUR_PORTS_REQUIRED');
 check(Number.isInteger(maximumWallMs) && maximumWallMs >= 300000 && maximumWallMs <= 1800000, 'HUMAN_ONLY_WALL_LIMIT_REQUIRED');
 check(Number.isInteger(humanWaitMs) && humanWaitMs >= 30000 && humanWaitMs <= maximumWallMs, 'HUMAN_ONLY_EXPLICIT_WAIT_REQUIRED');
 check(Array.isArray(inputPins) && inputPins.length > 0 && Array.isArray(artifactPins) && artifactPins.length > 0, 'HUMAN_ONLY_INPUT_PINS_REQUIRED');
 for (const pin of [...inputPins, ...artifactPins]) validatePin(pin);
 check(inputPins.some(x=>x.path===jar) && artifactPins.some(x=>x.path===jar), 'HUMAN_ONLY_JAR_UNPINNED');
 check(inputPins.some(x=>x.path===jdk21) && artifactPins.some(x=>x.path===jdk21), 'HUMAN_ONLY_JDK_UNPINNED');
 check(typeof playwrightModule==='string'&&playwrightModule.endsWith('/playwright/index.mjs')&&inputPins.some(x=>x.path===playwrightModule),'HUMAN_ONLY_PLAYWRIGHT_MODULE_UNPINNED');
 check(Array.isArray(frontendPins) && frontendPins.length > 0 && frontendPins.some(x=>x.relative==='index.html'), 'HUMAN_ONLY_FRONTEND_PINS_REQUIRED');
 for (const pin of frontendPins) check(typeof pin.relative === 'string' && !path.isAbsolute(pin.relative) && !pin.relative.split('/').includes('..') && /^[a-f0-9]{64}$/.test(pin.sha256), 'HUMAN_ONLY_FRONTEND_PIN_INVALID');
 assert.deepEqual(Object.keys(images??{}).sort(),['eclipse-temurin:21-jre','postgres:16','redis:7']);
 for (const key of ['postgres:16','redis:7','eclipse-temurin:21-jre']) check(/^sha256:[a-f0-9]{64}$/.test(images?.[key]), 'HUMAN_ONLY_CACHED_IMAGE_REQUIRED');
 check(/^unix:\/\//.test(docker?.socket) && typeof docker.daemonId==='string' && docker.daemonId.length>0, 'HUMAN_ONLY_PINNED_DAEMON_REQUIRED');
 check(typeof toolPath==='string' && typeof frontendDist==='string' && path.isAbsolute(frontendDist), 'HUMAN_ONLY_EXECUTION_PATHS_REQUIRED');
 check(priorEvidence?.runId === '63af78924118', 'HUMAN_ONLY_P03_EVIDENCE_REQUIRED');
 const normalizedPrior=structuredClone(priorEvidence);
 for (const name of ['originalResult','businessRestoration','cleanupResult','finalReview','seal','originalPrepared']) {normalizedPrior[name]={...normalizedPrior[name],realpath:normalizedPrior[name]?.realpath??normalizedPrior[name]?.path};validatePin(normalizedPrior[name]);}
 check(priorEvidence.originalPrepared.sha256 === originalPreparedSha256, 'HUMAN_ONLY_ORIGINAL_ASSERTIONS_CHANGED');
 check(normalizedPrior.seal.sha256===priorSealSha256&&normalizedPrior.originalResult.sha256===priorBodySha256,'HUMAN_ONLY_P03_EVIDENCE_CHANGED');
 const normalizedAccepted={...acceptedArtifacts,realpath:acceptedArtifacts?.realpath??acceptedArtifacts?.path};validatePin(normalizedAccepted);check(normalizedAccepted.sha256===acceptedArtifactsSha256,'HUMAN_ONLY_PRIOR_ARTIFACT_MANIFEST_CHANGED');
 validatePin(operatorAuthorization);check(operatorAuthorization.path===workspaceRoot+'/CONTINUATION-AUTHORIZATION.json','A135_OPERATOR_AUTHORIZATION_REQUIRED');
 const privateRoot = runDir+'-credentials';
 const actors = Object.fromEntries(['ADMIN','WAREHOUSE','FINANCE'].map(role=>[role,{username:`a135_${runId}_${role.toLowerCase()}`,roleCode:role,expectedRole:role,accountSetCode:'BLD-TEST',accountSetId:'00000000-0000-0000-0000-000000000001'}]));
 return {task:'A135_AGENT_COMPANION',operator:'codex', owner:'a135-agent-'+runId, runId, resetToken:runId, runDir, sourceRoot, journalDirectory:runDir+'/journal', failureDirectory:runDir+'-failure', privateRoot, loginCredentialFile:privateRoot+'/login-credentials.txt', privateInitialHashFile:privateRoot+'/initial-hashes.json', privateDbPasswordFile:privateRoot+'/database.password', privatePlanFile:privateRoot+'/plan.private.json', privateInitialHashSha256:null, privateOwnerCapability:null,
  admission:{source:'A135_AGENT_COMPANION',approved:false,futureApprovalId:null,userCount:3,approvedUserLimit:3,backendCount:1,humanLoginCount:0,agentLoginCount:4,operator:'codex',normalUiPassword:true,screenshotCount:2,budget:humanOnlyBudget}, approvedDriver:false, approvalScope:'A224_A135_CODEX_UI_SINGLE_RUN', actors, ports:{...fixedPorts}, inputPins:structuredClone(inputPins), artifactPins:structuredClone(artifactPins), frontendPins:structuredClone(frontendPins), frontendDist, images:{...images}, docker:{...docker}, priorEvidence:normalizedPrior, humanWaitMs, maximumWallMs, playwrightModule,acceptedArtifacts:normalizedAccepted,operatorAuthorization:structuredClone(operatorAuthorization),
  apiOrigin:`http://127.0.0.1:${ports.backend}`, frontendOrigin:`http://127.0.0.1:${ports.frontend}`, toolPath, commandTimeout:10000, stopTimeout:11000, launchTimeout:10000, sqlMaxBytes:8*1024*1024, network:{name:`a135-agent-${runId}-network`}, volumes:[{name:`a135-agent-${runId}-pg`,role:'pg'},{name:`a135-agent-${runId}-redis`,role:'redis'}],
  containers:[{role:'pg',name:`a135-agent-${runId}-pg`,image:images['postgres:16'],ports:[{host:'127.0.0.1',port:ports.pg,containerPort:5432}],mounts:[{volume:`a135-agent-${runId}-pg`,target:'/var/lib/postgresql/data'}],initialEnvNames:['POSTGRES_DB','POSTGRES_USER','POSTGRES_PASSWORD'],args:[]},{role:'redis',name:`a135-agent-${runId}-redis`,image:images['redis:7'],ports:[{host:'127.0.0.1',port:ports.redis,containerPort:6379}],mounts:[{volume:`a135-agent-${runId}-redis`,target:'/data'}],args:['redis-server','--appendonly','yes','--maxmemory','128mb','--maxmemory-policy','noeviction']}],
  pg:{user:'jdy',database:'jdy_erp',hostPort:ports.pg,jdbcUrl:`jdbc:postgresql://a135-agent-${runId}-pg:5432/jdy_erp`}, redis:{database:0,hostPort:ports.redis,host:`a135-agent-${runId}-redis`,port:6379,exactKeys:[],exactPrefixes:[]},
  backend:{jar,jdk21,jarSha256:artifactPins.find(x=>x.path===jar).sha256,jreImage:images['eclipse-temurin:21-jre'],sourceIsolated:true,noFormalWrites:true,port:ports.backend,hostUid:process.getuid(),tmpPath:runDir+'/backend-tmp',controlPath:runDir+'/empty-control',controlDirectory:{path:runDir+'/empty-control',realpath:runDir+'/empty-control',files:[],noFence:true},phaseConfigs:{}}, actualRuns:0};
}

function validateReady(plan, ready, now) {
 check(ready?.status==='CODEX_OPERATOR_READY'&&ready.operator==='codex'&&ready.runId===plan.runId&&ready.authenticationMethod==='normal-ui-password'&&ready.userInstructionsSha256===plan.operatorAuthorization.sha256,'A135_CODEX_OPERATOR_REQUIRED');
 check(typeof now==='number'&&Number.isFinite(now),'A135_CLOCK_REQUIRED');
}
export function admitHumanOnlyPlan(template, approval, ready, {now=Date.now()}={}) {
 check(template?.task==='A135_AGENT_COMPANION' && template.admission?.source==='A135_AGENT_COMPANION', 'HUMAN_ONLY_SCOPE_REQUIRED');
 // Reconstruct every resource-bearing field; a caller cannot add a hidden fifth port or isolation launch.
 const rebuilt = defineHumanOnlyPlan({...template, ports:template.ports,jar:template.backend?.jar,jdk21:template.backend?.jdk21}); assert.deepEqual(template, rebuilt, 'HUMAN_ONLY_TEMPLATE_CHANGED');
 check(approval?.status==='APPROVED' && /^[A-Za-z0-9_-]{1,100}$/.test(approval.id??'') && approval.scope===template.approvalScope && approval.runId===template.runId && approval.planSha256===sha(JSON.stringify(template)), 'HUMAN_ONLY_EXACT_APPROVAL_REQUIRED');
 assert.deepEqual(approval.budget, humanOnlyBudget, 'HUMAN_ONLY_APPROVED_BUDGET_REQUIRED');
 check(approval.oneRun===true && approval.initialProvisioning===true && approval.automaticPasswordLogin===true && approval.authenticationOperator==='codex' && approval.normalUiOnly===true && approval.formalWrites===false && approval.claimDirectory===template.runDir+'-approval', 'HUMAN_ONLY_APPROVAL_FLAGS_REQUIRED');
 validateReady(template, ready, typeof now==='function'?now():now);
 return {...structuredClone(template),approvedDriver:true,admission:{...template.admission,approved:true,futureApprovalId:approval.id}};
}
export async function verifyHumanOnlyEvidenceRoot(plan,fsIO=fs,expected=null){
 check(plan.sourceRoot===workspaceRoot+'/actual/project','HUMAN_ONLY_ISOLATED_SOURCE_REQUIRED');
 const workspace=await fsIO.lstat(workspaceRoot);check(workspace.isDirectory()&&!workspace.isSymbolicLink()&&workspace.uid===process.getuid()&&await fsIO.realpath(workspaceRoot)===workspaceRoot,'HUMAN_ONLY_EVIDENCE_WORKSPACE_REFUSED');
 const directories=[];
 for(const directory of [path.dirname(plan.sourceRoot),plan.sourceRoot]){const st=await fsIO.lstat(directory);check(st.isDirectory()&&!st.isSymbolicLink()&&(st.mode&0o777)===0o700&&st.uid===process.getuid()&&await fsIO.realpath(directory)===directory,'HUMAN_ONLY_EVIDENCE_ROOT_REFUSED');directories.push({path:directory,realpath:directory,dev:st.dev,ino:st.ino});}
 const identity={directories};if(expected)assert.deepEqual(identity,expected,'HUMAN_ONLY_EVIDENCE_ROOT_CHANGED');return identity;
}

async function readStablePrivate(file, fsIO, maximumBytes) {
 const handle=await fsIO.open(file, constants.O_RDONLY|constants.O_NOFOLLOW);
 try { const before=await handle.stat();check(before.isFile()&&(before.mode&0o777)===0o600&&before.uid===process.getuid()&&before.size>0&&before.size<=maximumBytes,'HUMAN_ONLY_PRIVATE_FILE_REFUSED');const bytes=await handle.readFile();const after=await handle.stat();check(['dev','ino','size','mtimeMs','ctimeMs'].every(k=>before[k]===after[k])&&bytes.length===before.size,'HUMAN_ONLY_PRIVATE_FILE_CHANGED');return bytes; } finally {await handle.close();}
}
async function validatePrior(plan, fsIO) {
 const prior=plan.priorEvidence;const pins=Object.entries(prior).filter(([k])=>k!=='runId').map(([,pin])=>pin);await verifyInputPins(pins,fsIO);
 const readJSON=async pin=>JSON.parse(String(await fsIO.readFile(pin.path)));
 const [original,business,cleanup,review,seal]=await Promise.all([prior.originalResult,prior.businessRestoration,prior.cleanupResult,prior.finalReview,prior.seal].map(readJSON));
 check(original.batch===prior.runId&&original.ok===false&&original.passwordReset?.ok===true&&original.passwordReset?.responseContract?.responsesCompared===167&&original.passwordReset?.cleanup?.fingerprintRestored===true,'HUMAN_ONLY_PRIOR_RESET_EVIDENCE_INVALID');
 check(business.runId===prior.runId&&business.responseChecksPassed===167&&business.fingerprintRestored===true&&business.wholeA135Accepted===false&&Object.values(business.fixtureResidue).every(n=>n===0),'HUMAN_ONLY_PRIOR_BUSINESS_RESTORE_INVALID');
 check(cleanup.runId===prior.runId&&cleanup.status==='COMPLETE'&&cleanup.resourcesRemaining===0&&cleanup.credentialFilesRemaining===0&&cleanup.hostProcessGroupsRemaining===0&&cleanup.elevenPortsClosed===true,'HUMAN_ONLY_PRIOR_RESOURCE_CLOSE_INVALID');
 check(review.runId===prior.runId&&review.wholeA135Accepted===false&&review.stop?.bodyOverallPassed===false&&review.actualResetSection?.uniformResponses===167,'HUMAN_ONLY_PRIOR_INDEPENDENT_REVIEW_INVALID');
 check(Array.isArray(seal.files)&&seal.files.length>0,'HUMAN_ONLY_PRIOR_SEAL_INVALID');const root=path.dirname(path.dirname(prior.seal.path));
 for(const entry of seal.files){check(typeof entry.path==='string'&&!path.isAbsolute(entry.path)&&!entry.path.split('/').includes('..'),'HUMAN_ONLY_PRIOR_SEAL_PATH_INVALID');const file=path.join(root,entry.path);const st=await fsIO.lstat(file);check(st.isFile()&&!st.isSymbolicLink()&&await fsIO.realpath(file)===file,'HUMAN_ONLY_PRIOR_SEAL_TYPE_CHANGED');const bytes=await fsIO.readFile(file);check(bytes.length===entry.bytes&&sha(bytes)===entry.sha256,'HUMAN_ONLY_PRIOR_SEAL_CHANGED');}
 return {runId:prior.runId,resetResponsesAdopted:167,businessRestored:true,priorResourcesClosed:true,priorWholeA135Accepted:false,originalPreparedSha256};
}
async function validateAcceptedArtifacts(plan,fsIO){
 await verifyInputPins([plan.acceptedArtifacts],fsIO);const accepted=JSON.parse(String(await fsIO.readFile(plan.acceptedArtifacts.path)));
 assert.deepEqual(plan.artifactPins,accepted.artifactPins,'HUMAN_ONLY_CUMULATIVE_ARTIFACTS_CHANGED');assert.deepEqual(plan.frontendPins,accepted.frontendTree,'HUMAN_ONLY_CUMULATIVE_FRONTEND_CHANGED');assert.deepEqual(plan.images,accepted.images,'HUMAN_ONLY_CUMULATIVE_IMAGES_CHANGED');
 check(plan.docker.daemonId===accepted.daemonObservation&&plan.docker.socket==='unix:///Users/linzhenyue/.docker/run/docker.sock','HUMAN_ONLY_CUMULATIVE_DAEMON_CHANGED');
 check(plan.backend.jar===accepted.artifactPins[0].path&&plan.frontendDist===path.dirname(accepted.artifactPins[1].path),'HUMAN_ONLY_CUMULATIVE_PROJECT_CHANGED');
 const pwPackage=accepted.artifactPins.find(pin=>pin.path.endsWith('/playwright/package.json'));check(pwPackage&&plan.playwrightModule===path.join(path.dirname(pwPackage.path),'index.mjs'),'HUMAN_ONLY_CUMULATIVE_PLAYWRIGHT_CHANGED');
 for(const pin of accepted.artifactPins)check(plan.inputPins.some(input=>input.path===pin.path&&input.realpath===pin.realpath&&input.sha256===pin.sha256),'HUMAN_ONLY_ACCEPTED_INPUT_PIN_MISSING');
}
async function readOnlyResourceSets(plan,io){
 const observed={};
 for(const [kind,args]of [['containers',['ps','-aq','--no-trunc']],['volumes',['volume','ls','-q']],['networks',['network','ls','-q','--no-trunc']]]){
  check(await io.daemonIdentity(plan.docker.socket)===plan.docker.daemonId,'HUMAN_ONLY_CLOSEOUT_DAEMON_CHANGED');
  const result=await io.command('docker',['--host',plan.docker.socket,...args],{env:{PATH:plan.toolPath},timeout:10000});
  check(result.closed===true&&result.code===0&&!result.timedOut&&typeof result.err==='string'&&result.err.trim()==='','HUMAN_ONLY_CLOSEOUT_LIST_UNPROVEN');
  check(await io.daemonIdentity(plan.docker.socket)===plan.docker.daemonId,'HUMAN_ONLY_CLOSEOUT_DAEMON_CHANGED');
  const rows=result.out.trim().split(/\r?\n/).filter(Boolean);check(new Set(rows).size===rows.length&&rows.every(x=>kind==='volumes'?/^[A-Za-z0-9_.-]+$/.test(x):/^[a-f0-9]{64}$/.test(x)),'HUMAN_ONLY_CLOSEOUT_LIST_INVALID');observed[kind]=rows;
 }
 return observed;
}
async function postCloseNativeReadOnly(plan,access,receipt,mainId,baseline){
 check(receipt?.closed===true&&receipt.runId===plan.runId&&receipt.containers.length===2&&receipt.volumes.length===2&&/^[a-f0-9]{64}$/.test(receipt.network),'HUMAN_ONLY_CLOSEOUT_RECEIPT_REQUIRED');
 check(!access.phases.evidence().current&&!access.phases.evidence().pending&&!access.phases.evidence().unknown,'HUMAN_ONLY_CLOSEOUT_MAIN_UNPROVEN');
 const current=await readOnlyResourceSets(plan,access.io);const exact={containers:[...receipt.containers,...(mainId?[mainId]:[])],volumes:receipt.volumes,networks:[receipt.network]};
 for(const kind of Object.keys(exact)){check(exact[kind].every(id=>!current[kind].includes(id)),'HUMAN_ONLY_CLOSEOUT_OWNED_RESOURCE_REMAINS');check(baseline[kind].every(id=>current[kind].includes(id)),'HUMAN_ONLY_CLOSEOUT_PREEXISTING_RESOURCE_MISSING');}
 for(const port of Object.values(plan.ports))check(await access.io.fixedPortEmpty(port),'HUMAN_ONLY_CLOSEOUT_PORT_REMAINS');
 const verified={status:'VERIFIED_READ_ONLY',runId:plan.runId,resourcesRemaining:0,ownedContainersAbsent:exact.containers,ownedVolumesAbsent:exact.volumes,ownedNetworkAbsent:receipt.network,fourPortsClosed:true,preexistingResourcesPreserved:true,daemonId:plan.docker.daemonId,baseline,current,checkedAt:new Date().toISOString()};
 await access.persist({kind:'HUMAN_ONLY_INDEPENDENT_CLOSEOUT',...verified});return verified;
}
export function projectPublicRecord(record){
 const safe={kind:record.kind,runId:record.runId};
 if(record.kind==='HUMAN_LOGIN_READY')return {...record};
 if(record.kind==='MANUAL_PUBLIC_RECEIPT'){
  const receipt=record.receipt??{};safe.receipt=Object.fromEntries(['kind','receiptId','contextTrack','contextKind','status','bodyFinished','headless','authenticated','sessionStatus','pagePreserved','resourcesRemaining','contextsStarted','peakContexts','manualLoginCount','agentLoginCount','agentLoginAttempts','passwordAutomation','operator','authenticationMethod','actorUserId','actorUserIdSource','userIdVerifiedBySession','lane','contextClosed','ownedHandleVerified','clientsClosed','directClosed','runtimeClosed','errorCount'].filter(k=>['string','number','boolean'].includes(typeof receipt[k])).map(k=>[k,receipt[k]]));
  if(receipt.sessionIdentity)safe.receipt.sessionIdentity=Object.fromEntries(['username','roleCode','accountSetCode','accountSetId'].filter(k=>typeof receipt.sessionIdentity[k]==='string').map(k=>[k,receipt.sessionIdentity[k]]));
  if(receipt.kind==='AGENT_UI_DOM_CHECK'){safe.receipt.phase=['NOT_STARTED','INITIAL_READY','AFTER_BINDING','BEFORE_PASSWORD_FILL','AFTER_PASSWORD_FILL','BEFORE_SUBMIT'].includes(receipt.phase)?receipt.phase:'NOT_STARTED';safe.receipt.status=['ready','refused'].includes(receipt.status)?receipt.status:'refused';safe.receipt.diagnostic=publicDomDiagnostic(receipt.diagnostic);safe.receipt.code=receipt.code===null?null:'AGENT_LOGIN_OPERATION_FAILED';}
  if(Array.isArray(receipt.errors))safe.receipt.errorCount=receipt.errors.length;
 }else if(record.kind==='A135_DATABASE_CREDENTIAL_PROOF'){safe.proof=Object.fromEntries(['contractVersion','state','runId','containerId','networkId','database','user','owner','databaseOid','systemIdentifier','serverVersionNumber','positiveCount','negativeCount','wrongPasswordRejected','identityStable','databaseBindingPoint','negativeSqlstateObserved','rejectionClass'].filter(k=>['string','number','boolean'].includes(typeof record.proof?.[k])).map(k=>[k,record.proof[k]]));
 }else if(record.kind==='THREE_ACTORS_PROVISIONED'){safe.actors=record.actors.map(actor=>({id:actor.id,username:actor.username}));safe.actorUserIdSource='OWNER_SQL_PIN';safe.roles=record.roles;safe.grants=record.grants;
 }else if(record.kind==='HUMAN_ONLY_RESULT')Object.assign(safe,{outerClosedExitRequired:true,status:record.status,failure:record.failure,cleanupFailure:record.cleanupFailure,retainData:record.retainData,credentialFilesRemoved:record.credentialFilesRemoved,configurationFilesRemoved:record.configurationFilesRemoved,independentCloseoutStatus:record.independentReadOnlyCloseout?.status??'NOT_PROVEN',agentLogins:record.body?.manual?.confirmedLogins?.length??0,screenshots:record.body?.browser?.screenshotReceipts?.length??0,assertionReceiptCount:record.body?.assertionReceipts?.length??0,priorResetResponsesAdopted:record.priorAdoption.resetResponsesAdopted,wholeA135Accepted:false,oldRunOverwritten:false,automaticReruns:0,applicationPasswordAutomation:record.applicationPasswordAutomation,authenticationOperator:'codex'});
 return safe;
}
async function claimOnce(plan, approval, fsIO) {
 const directory=approval.claimDirectory;try{await fsIO.mkdir(directory,{recursive:false,mode:0o700});}catch(error){if(error.code!=='EEXIST')throw error;}
 const st=await fsIO.lstat(directory);check(st.isDirectory()&&!st.isSymbolicLink()&&(st.mode&0o777)===0o700&&st.uid===process.getuid()&&await fsIO.realpath(directory)===directory,'HUMAN_ONLY_CLAIM_DIRECTORY_REFUSED');
 const handle=await fsIO.open(directory+'/claim-'+approval.id+'.json',constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);
 try {const f=await handle.stat();check(f.isFile()&&(f.mode&0o777)===0o600&&f.uid===process.getuid(),'HUMAN_ONLY_CLAIM_FILE_REFUSED');await handle.writeFile(JSON.stringify({status:'CONSUMED_NO_AUTOMATIC_RETRY',id:approval.id,runId:plan.runId,planSha256:approval.planSha256})+'\n');await handle.sync();}finally{await handle.close();}
 const dir=await fsIO.open(directory,constants.O_RDONLY|constants.O_NOFOLLOW);try{await dir.sync();}finally{await dir.close();}
}
async function createPrivate(plan, fsIO, created) {
 for(const directory of [plan.privateRoot,plan.runDir,plan.journalDirectory,plan.backend.tmpPath,plan.backend.controlPath,plan.runDir+'/main']){await fsIO.mkdir(directory,{recursive:false,mode:0o700});const st=await fsIO.lstat(directory);check(st.isDirectory()&&!st.isSymbolicLink()&&(st.mode&0o777)===0o700&&st.uid===process.getuid()&&await fsIO.realpath(directory)===directory,'HUMAN_ONLY_PRIVATE_DIRECTORY_REFUSED');}
 const encode=password=>{const salt=randomBytes(16),key=pbkdf2Sync(password,salt,600000,32,'sha256');try{return '{pbkdf2-sha256-v1}'+Buffer.concat([salt,key]).toString('hex');}finally{salt.fill(0);key.fill(0);}};
 const actors={},loginRows=[];
 for(const role of ['ADMIN','WAREHOUSE','FINANCE']){const password=randomBytes(24).toString('base64url');actors[role]={username:plan.actors[role].username,hash:encode(password)};loginRows.push(`${role}\nUsername: ${plan.actors[role].username}\nInitial password: ${password}`);}
 const dbPassword=randomBytes(32).toString('base64url');plan.privateOwnerCapability=randomBytes(32).toString('hex');
 async function writePrivate(file,text){plan.a135Control.assertActive();const handle=await fsIO.open(file,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);try{await handle.writeFile(text);await handle.sync();}finally{await handle.close();}const directory=await fsIO.open(path.dirname(file),constants.O_RDONLY|constants.O_NOFOLLOW);try{await directory.sync();}finally{await directory.close();}const saved={file,identity:null};created.push(saved);const st=await fsIO.lstat(file);check(st.isFile()&&!st.isSymbolicLink()&&(st.mode&0o777)===0o600&&st.uid===process.getuid()&&await fsIO.realpath(file)===file,'HUMAN_ONLY_PRIVATE_WRITE_REFUSED');saved.identity=Object.fromEntries(['dev','ino','size','mtimeMs','ctimeMs'].map(k=>[k,st[k]]));}
 const hashText=JSON.stringify({actors})+'\n';await writePrivate(plan.privateInitialHashFile,hashText);plan.privateInitialHashSha256=sha(hashText);
 await writePrivate(plan.loginCredentialFile,'A135 Codex normal-UI isolated test; account set BLD-TEST\n\n'+loginRows.join('\n\n')+'\n');
 await writePrivate(plan.privateDbPasswordFile,dbPassword+'\n');
 plan.privateInitialEnv={POSTGRES_DB:'jdy_erp',POSTGRES_USER:'jdy',POSTGRES_PASSWORD:dbPassword};
 const properties=renderB4Properties(plan,null,dbPassword,true),configPath=plan.runDir+'/main/backend.properties';await writePrivate(configPath,properties);
 plan.inputPins.push({path:configPath,realpath:configPath,sha256:sha(properties)});plan.backend.configPath=configPath;plan.backend.phaseConfigs.main={port:plan.ports.backend,configPath,sha256:sha(properties),expectedProperties:properties};
 await writePrivate(plan.privatePlanFile,JSON.stringify(plan)+'\n');
}
async function provisionActors(plan, bridge, fsIO) {
 const {io,cid,runtime}=bridge.accessNative();await runtime.assertCurrentIdentity();const bytes=await readStablePrivate(plan.privateInitialHashFile,fsIO,65536);
 try {check(sha(bytes)===plan.privateInitialHashSha256,'HUMAN_ONLY_ACTOR_HASH_CHANGED');const data=JSON.parse(String(bytes));assert.deepEqual(Object.keys(data).sort(),['actors']);assert.deepEqual(Object.keys(data.actors).sort(),['ADMIN','FINANCE','WAREHOUSE']);
 let statement='BEGIN; LOCK TABLE public.sys_user, public.sys_user_role, public.sys_user_account_set IN SHARE ROW EXCLUSIVE MODE;\n';
 for(const [role,seed] of [['ADMIN','admin'],['WAREHOUSE','warehouse'],['FINANCE','finance']]){const actor=plan.actors[role],secret=data.actors[role];check(secret.username===actor.username&&/^\{pbkdf2-sha256-v1\}[a-f0-9]{96}$/.test(secret.hash),'HUMAN_ONLY_ACTOR_EXACT_IDENTITY_REQUIRED');const guard=`BEGIN IF (SELECT count(*) FROM public.sys_user WHERE username=${lit(seed)})<>1 OR EXISTS (SELECT 1 FROM public.sys_user WHERE username=${lit(actor.username)}) OR (SELECT count(*) FROM public.sys_user_role ur JOIN public.sys_user u ON u.id=ur.user_id WHERE u.username=${lit(seed)})<>1 OR (SELECT count(*) FROM public.sys_user_role ur JOIN public.sys_user u ON u.id=ur.user_id JOIN public.sys_role r ON r.id=ur.role_id WHERE u.username=${lit(seed)} AND r.code=${lit(role)} AND r.enabled)<>1 OR (SELECT count(*) FROM public.sys_user_account_set ua JOIN public.sys_user u ON u.id=ua.user_id WHERE u.username=${lit(seed)})<>1 OR (SELECT count(*) FROM public.sys_user_account_set ua JOIN public.sys_user u ON u.id=ua.user_id JOIN public.sys_account_set a ON a.id=ua.account_set_id WHERE u.username=${lit(seed)} AND a.id='00000000-0000-0000-0000-000000000001'::uuid AND a.code='BLD-TEST' AND a.schema_name='public' AND a.enabled AND ua.enabled AND ua.is_default AND ua.role_code=${lit(role==='ADMIN'?'ADMIN':'MEMBER')} AND u.default_account_set_id=a.id)<>1 THEN RAISE EXCEPTION 'Human-only exact seed identity refused'; END IF; END`;
 statement+=`DO ${lit(guard)}; UPDATE public.sys_user SET username=${lit(actor.username)},password_hash=${lit(secret.hash)},display_name=${lit('B4 '+role)},enabled=TRUE WHERE username=${lit(seed)};\n`;}
 statement+='SELECT COALESCE(json_agg(json_build_object(\'id\',id,\'username\',username) ORDER BY username),\'[]\'::json)::text FROM public.sys_user WHERE username IN ('+Object.values(plan.actors).map(a=>lit(a.username)).join(',')+');\nCOMMIT;';
 io.registerFrozenStatement({owner:'A135_AGENT_COMPANION',statement,sha256:sha(statement),privateOwnerCapability:plan.privateOwnerCapability});const returned=await bridge.sql(statement);check(returned.receipt?.commitState==='COMMITTED','HUMAN_ONLY_ACTOR_COMMIT_UNPROVEN');const rows=JSON.parse(returned.text.trim());check(rows.length===3&&new Set(rows.map(x=>String(x.id))).size===3&&rows.every(r=>Object.values(plan.actors).some(a=>a.username===r.username)),'HUMAN_ONLY_ACTOR_PROVISION_RESULT_INVALID');return rows.map(r=>({id:r.id,username:r.username}));
 }finally{bytes.fill(0);}
}

// Importing this module and constructing plans never allocates resources or generates credentials.
export async function executeHumanOnly({plan,approval,ready,chromium,runBody,onHumanReady=async()=>{},onPublicRecord=async()=>{},bridgeOptions={},fsIO=fs}) {
 check(typeof runBody==='function'&&typeof onHumanReady==='function'&&typeof onPublicRecord==='function','HUMAN_ONLY_CALLBACK_REQUIRED');
 const admitted=admitHumanOnlyPlan(plan,approval,ready);admitted.evidenceRootIdentity=await verifyHumanOnlyEvidenceRoot(admitted,fsIO);check((await fsIO.readdir(admitted.sourceRoot)).length===0,'HUMAN_ONLY_EVIDENCE_PROJECT_NOT_EMPTY');const priorAdoption=await validatePrior(admitted,fsIO);await validateAcceptedArtifacts(admitted,fsIO);
 const staticPins=[admitted.operatorAuthorization,...admitted.inputPins,...admitted.artifactPins,...admitted.frontendPins.map(p=>({path:path.join(admitted.frontendDist,p.relative),realpath:path.join(admitted.frontendDist,p.relative),sha256:p.sha256}))];await verifyInputPins(staticPins,fsIO);
 check(typeof chromium?.executablePath==='function','HUMAN_ONLY_CACHED_BROWSER_REQUIRED');const browserExecutable=chromium.executablePath();check(admitted.artifactPins.some(pin=>pin.path===browserExecutable),'HUMAN_ONLY_BROWSER_EXECUTABLE_UNPINNED');
 const readOnlyIO=concreteNativeIO(admitted,async()=>{},bridgeOptions.mockExec,fsIO);
 check(await readOnlyIO.daemonIdentity(admitted.docker.socket)===admitted.docker.daemonId,'HUMAN_ONLY_DAEMON_CHANGED');
 for(const image of Object.values(admitted.images)){const observed=await readOnlyIO.inspect('image',image);check(observed.Id===image&&observed.id===image,'HUMAN_ONLY_CACHED_IMAGE_CHANGED');}
 for(const port of Object.values(admitted.ports))check(await readOnlyIO.fixedPortEmpty(port),'HUMAN_ONLY_PORT_BUSY');
 const resourceBaseline=await readOnlyResourceSets(admitted,readOnlyIO);
 validateReady(admitted,ready,Date.now());await claimOnce(admitted,approval,fsIO);
 let provider,owner,bridge,access,databaseProof=null,body=null,failure=null,cleanupFailure=null,nativeCloseReceipt=null,resourceCleanupReceipt=null,independentReadOnlyCloseout=null,mainContainerId=null,credentialFilesRemoved=0,configurationFilesRemoved=0,retainData=false,allocationStarted=false,cancelled=false,cancelReason=null,handoffIndex=0;
 const created=[];const handlers=new Map();const startedAt=Date.now(),deadlineAt=startedAt+admitted.maximumWallMs;
 const remainingWallMs=()=>Math.max(0,deadlineAt-Date.now());
 const controller=new AbortController();
 admitted.a135Control=createA135Control({signal:controller.signal,deadlineAt,onRetain:()=>{retainData=true;}});
 const abort=reason=>{cancelled=true;retainData=true;cancelReason=reason;controller.abort(reason);owner?.abort(reason);provider?.abort(reason);};
 const active=()=>{admitted.a135Control.assertActive();check(!cancelled&&remainingWallMs()>0,'HUMAN_ONLY_CANCELLED');};
 for(const signal of ['SIGHUP','SIGINT','SIGTERM']){const handler=()=>abort(signal);handlers.set(signal,handler);process.on(signal,handler);}
 const timer=setTimeout(()=>abort('A135_OPERATIONAL_TIMEOUT'),admitted.maximumWallMs);
 try {
 try {
  active();await createPrivate(admitted,fsIO,created);active();
  const record=async payload=>{const publicRecord=projectPublicRecord({runId:admitted.runId,...payload});await access.persist(publicRecord);await onPublicRecord(publicRecord);};
  provider=createB4ManualProvider({plan:admitted,chromium,remainingWallMs,onPublicReceipt:async receipt=>{try{await record({kind:'MANUAL_PUBLIC_RECEIPT',receipt});}catch(error){admitted.a135Control.markRetain('A135_RECEIPT_FAILED');throw error;}},onLoginWaitReady:async payload=>{active();await onHumanReady({kind:'CODEX_LOGIN_READY',operator:'codex',runId:admitted.runId,authenticationMethod:'normal-ui-password'});}});
  admitted.clientOwners=[{close:()=>provider.drain(),drained:async()=>provider.coverage().clientsClosed===true}];
  bridge=createB4Bridge(admitted,{...bridgeOptions,fsIO,manualBrowserOwner:provider});access=bridge.accessNative();
  await access.persist({kind:'HUMAN_ONLY_READONLY_BASELINE',runId:admitted.runId,daemonId:admitted.docker.daemonId,resourceBaseline});
  active();allocationStarted=true;await bridge.provision();active();await waitB4SubstrateReady(admitted,access,{active});active();
  databaseProof=await verifyA135DatabaseCredentials(admitted,access,{fsIO});Object.assign(admitted.pg,{databaseOid:databaseProof.databaseOid,systemIdentifier:databaseProof.systemIdentifier,serverVersionNumber:databaseProof.serverVersionNumber});await record({kind:'A135_DATABASE_CREDENTIAL_PROOF',proof:databaseProof});active();
  const main=await bridge.startBackend('main');mainContainerId=main.containerId;check(/^[a-f0-9]{64}$/.test(mainContainerId),'HUMAN_ONLY_MAIN_CONTAINER_ID_REQUIRED');await access.phases.observeBackendContainer();active();await provider.waitMainHealth(admitted);await access.phases.observeBackendContainer();active();
  const provisionedActors=await provisionActors(admitted,bridge,fsIO);for(const actor of Object.values(admitted.actors)){const row=provisionedActors.find(x=>x.username===actor.username);check(row&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(row.id),'HUMAN_ONLY_ACTOR_PROVISION_RESULT_INVALID');actor.userId=row.id;}await record({kind:'THREE_ACTORS_PROVISIONED',actors:provisionedActors,roles:3,grants:3});active();await provider.startFrontend(admitted);active();
  owner=createHumanOnlyOwner(admitted,bridge,provider);await verifyHumanOnlyEvidenceRoot(admitted,fsIO,admitted.evidenceRootIdentity);body=await runBody(owner);active();check(body?.ok===true,'HUMAN_ONLY_BODY_NOT_ACCEPTED');
 }catch(error){admitted.a135Control.markRetain('A135_PRIMARY_FAILURE');failure=projectA135PgCredentialFailure(error)??(publicA135ProviderFailure(error)!=='A135_PROVIDER_FAILED'?{name:'Error',code:publicA135ProviderFailure(error)}:safeError(error));}
 finally {
  try {
   retainData ||= admitted.a135Control.mustRetain();const closureErrors=[];try{await provider?.drain();}catch(error){closureErrors.push(error);admitted.a135Control.markRetain('A135_CLIENT_CLOSE_FAILED');}
   if(allocationStarted){try{nativeCloseReceipt=owner?await owner.closeNative({retainData}):await bridge.closeNative({retainData});}catch(error){closureErrors.push(error);retainData=true;}resourceCleanupReceipt=access.runtime.state.cleanupReceipt;retainData=retainData||nativeCloseReceipt?.retainData===true||resourceCleanupReceipt?.closed!==true;}
   if(closureErrors.length)throw new AggregateError(closureErrors,'HUMAN_ONLY_CLIENT_NATIVE_CLOSE_FAILED');
   if(allocationStarted&&!retainData)try{independentReadOnlyCloseout=await postCloseNativeReadOnly(admitted,access,resourceCleanupReceipt,mainContainerId,resourceBaseline);}catch(error){independentReadOnlyCloseout={status:'UNPROVEN',error:safeError(error)};throw error;}
   if(!retainData){for(const {file,identity} of created){const st=await fsIO.lstat(file);check(identity&&Object.entries(identity).every(([k,v])=>st[k]===v)&&st.isFile()&&!st.isSymbolicLink()&&(st.mode&0o777)===0o600&&st.uid===process.getuid()&&await fsIO.realpath(file)===file,'HUMAN_ONLY_SECRET_CLEANUP_IDENTITY_CHANGED');admitted.a135Control.assertActive();await fsIO.unlink(file);if(file.endsWith('.properties'))configurationFilesRemoved++;else credentialFilesRemoved++;}if(created.length){admitted.a135Control.assertActive();await fsIO.rmdir(admitted.privateRoot);}}
  }catch(error){cleanupFailure=safeError(error);admitted.a135Control.markRetain('A135_CLEANUP_FAILED');}
 }
 const result={outerClosedExitRequired:true,status:!failure&&!cleanupFailure&&!retainData?'HUMAN_ONLY_PASS':cancelled?'HUMAN_ONLY_CANCELLED':'HUMAN_ONLY_FAILED',runId:admitted.runId,databaseProof,body,failure,cleanupFailure,cancelReason,nativeCloseReceipt,resourceCleanupReceipt,independentReadOnlyCloseout,credentialFilesRemoved,configurationFilesRemoved,retainData,priorAdoption,wholeA135Accepted:false,oldRunOverwritten:false,automaticReruns:0,formalWrites:0,applicationPasswordAutomation:provider?.coverage().agentLoginAttempts??0};
 const publicResult=projectPublicRecord({kind:'HUMAN_ONLY_RESULT',...result});try{if(access)await access.persist(publicResult);await onPublicRecord(publicResult);}catch(error){admitted.a135Control.markRetain('A135_FINAL_RECEIPT_FAILED');throw error;}if(result.status==='HUMAN_ONLY_PASS'&&admitted.a135Control.mustRetain()){admitted.a135Control.markRetain('A135_FINAL_PUBLICATION_RETAIN');throw Object.assign(new Error('A135_FINAL_PUBLICATION_RETAIN'),{code:'A135_FINAL_PUBLICATION_RETAIN'});}return result;
 } finally {clearTimeout(timer);for(const [signal,handler] of handlers)process.removeListener(signal,handler);}
}
