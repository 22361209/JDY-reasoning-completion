import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash,randomBytes} from 'node:crypto';
import * as fs from 'node:fs/promises';
import {writeFileSync,lstatSync} from 'node:fs';
import path from 'node:path';
import {createRuntime,concreteNativeIO,createBackendContainerPhases,privateAtomicJournal,verifyInputPins,nativePreflight} from './local-runtime.mjs';
import {a153EvidencePaths,prepareA153Evidence,removeA153Evidence} from './a153-evidence-delivery.mjs';
import {loadPinnedChromium} from './a153-pinned-browser.mjs';
import {initializeOwnedSeedAdmin} from './a153-seed-admin.mjs';
import {encodePassword} from './helpers/password-hash.mjs';
import {createA153FrontendBinding} from './a153-frontend.mjs';
import {acquireA153Bootstrap} from './a153-manual-provider.mjs';
import {performA153UiLogin} from './a153-ui-login.mjs';
import {safeA153Failure,projectA153CommandFailure} from './a153-failure.mjs';
import {hash,loadSourceFreeze,verifySourceFreeze,verifyBuildApplicability,makePin} from './a153-source-freeze.mjs';

export const A153_BUDGET=Object.freeze({databases:2,substrateContainers:2,backendStarts:2,volumes:2,networks:1,
  initializedActors:4,seedAdminInitializations:2,credentialInitializations:6,seedUsersPerDatabase:3,newActorsPerDatabase:2,peakUsersPerDatabase:5,totalUserInstances:10,bootstrapSessions:2,browserContexts:6,bootstrapContexts:2,totalBrowserContexts:8,peakContexts:3,downloads:28,roleChecks:24,
  sqlCalls:2000,apiCalls:3000,pgPort:54281,redisPort:63281,backendPort:19280,frontendPort:16280,proxyPort:16281});
const quote=value=>`'${String(value).replaceAll("'","''")}'`;
const delay=ms=>new Promise(r=>setTimeout(r,ms));
export const canonical=value=>JSON.stringify(value&&typeof value==='object'?Array.isArray(value)?value.map(x=>JSON.parse(canonical(x))):Object.fromEntries(Object.keys(value).sort().map(k=>[k,JSON.parse(canonical(value[k]))])):value);
export function a153ProposalDigest(input){const copy=structuredClone(input);delete copy.approval;delete copy.planSha256;return hash(canonical(copy));}
export function validateA153Approval(input){
  const a=input?.approval;
  assert(a&&a.scope==='A153-current-only'&&typeof a.id==='string'&&a.id&&a.ready===true&&a.manualLogin===true&&a.newResources===true&&a.newActorInitialization===true&&a.initializeSeedAdmin===true,'A153_NEW_EXACT_APPROVAL_REQUIRED');
  assert(a.operator==='codex'&&a.normalUiPassword===true&&a.apiPasswordLogin===false&&a.maximumNormalUiLogins===6&&a.maximumFormalInvocations===1&&a.automaticRetries===0,'A153_CODEX_UI_EXACT_AUTHORIZATION');
  assert.deepEqual(a.budget,A153_BUDGET,'A153_FIXED_BUDGET_REQUIRED');
  assert(/^[a-f0-9]{32}$/.test(input.runId),'A153_RUN_ID_REQUIRED');
  assert.deepEqual({evidenceRoot:input.evidenceRoot,deliveryRoot:input.deliveryRoot},a153EvidencePaths(input.runId),'A153_OUTPUT_PATHS_REQUIRED');
  assert(input.artifacts&&Object.values(input.artifacts.images).every(v=>/^sha256:[a-f0-9]{64}$/.test(v)),'A153_IMMUTABLE_IMAGES_REQUIRED');
  const proposal=structuredClone(input);delete proposal.approval;delete proposal.planSha256;
  const digest=hash(canonical(proposal));assert(input.planSha256===digest&&a.planSha256===digest&&a.runId===input.runId&&a.sourceFreezeSha256===input.sourceFreeze.sha256&&a.buildApplicabilitySha256===input.buildApplicability.sha256,'A153_APPROVAL_EXACT_INPUT_DIGEST_REQUIRED');
  return true;
}

/** Future approved preparation only. Importing this module allocates nothing. */
export async function prepareA153Plan(input){
  validateA153Approval(input);
  const {freeze,identity}=loadSourceFreeze(input.sourceFreeze,{requirePriorExecutions:true});
  const buildApplicability=verifyBuildApplicability(input.buildApplicability,input.artifacts.jar);
  const runDir=`/private/tmp/a153-${input.runId}`;
  const evidenceRoot=path.resolve(import.meta.dirname,'../../evidence');
  const evidenceStat=await fs.lstat(evidenceRoot);assert(evidenceStat.isDirectory()&&!evidenceStat.isSymbolicLink()&&await fs.realpath(evidenceRoot)===evidenceRoot,'A153_EVIDENCE_DIRECTORY_IDENTITY');
  const claimDirectory=path.join(evidenceRoot,'run-claims');try{await fs.mkdir(claimDirectory,{mode:0o700});}catch(error){if(error.code!=='EEXIST')throw error;}
  const claimStat=await fs.lstat(claimDirectory);assert(claimStat.isDirectory()&&!claimStat.isSymbolicLink()&&(claimStat.mode&0o077)===0&&await fs.realpath(claimDirectory)===claimDirectory,'A153_CLAIM_DIRECTORY_IDENTITY');
  const claimFile=path.join(claimDirectory,input.runId+'.json');
  const claim=await fs.open(claimFile,'wx',0o600);try{await claim.writeFile(JSON.stringify({runId:input.runId,planSha256:input.planSha256,approvalId:input.approval.id})+'\n');await claim.sync();}finally{await claim.close();}
  let directoryIdentity,evidenceReceipt;
  try {
  await fs.mkdir(runDir,{mode:0o700});const ownedDirectory=await fs.lstat(runDir);directoryIdentity={dev:ownedDirectory.dev,ino:ownedDirectory.ino};
  for(const name of ['journal','control','tmp','private'])await fs.mkdir(path.join(runDir,name),{mode:0o700});
  for(const phase of ['fault','formal'])await fs.mkdir(path.join(runDir,'private',phase),{mode:0o700});
  evidenceReceipt=prepareA153Evidence(input);
  const owner=`a153-${input.runId}`,pgName=owner+'-pg',redisName=owner+'-redis';
  const phaseToken=phase=>`${input.runId.slice(0,12)}_${hash(`${input.runId}:${phase}`).slice(0,12)}`;
  const databases=Object.fromEntries(['fault','formal'].map(phase=>[phase,`jdy_a208_fresh_${phaseToken(phase)}`]));
  const initial=Object.freeze({POSTGRES_USER:'jdy',POSTGRES_DB:'postgres',POSTGRES_PASSWORD:randomBytes(32).toString('base64url')});
  const phaseConfigs={},privateFilePins=[];
  const rememberPrivate=async(file,sha256)=>{const st=await fs.lstat(file);privateFilePins.push({path:file,sha256,dev:st.dev,ino:st.ino,uid:st.uid,mode:st.mode,nlink:st.nlink,size:st.size});};
  for(const phase of ['fault','formal']){
    const database=databases[phase],jdbcUrl=`jdbc:postgresql://${pgName}:5432/${database}`;
    const expectedProperties=Object.entries({
      'server.port':'8080','server.address':'0.0.0.0','spring.datasource.url':jdbcUrl,
      'spring.datasource.username':'jdy','spring.datasource.password':initial.POSTGRES_PASSWORD,
      'spring.datasource.hikari.minimum-idle':'0','spring.datasource.hikari.maximum-pool-size':'4',
      'spring.datasource.hikari.pool-name':'platform','spring.flyway.locations':'classpath:db/migration',
      'spring.session.store-type':'redis','mybatis.configuration.map-underscore-to-camel-case':'true',
      'spring.data.redis.host':redisName,'spring.data.redis.port':'6379',
      'spring.session.redis.namespace':`jdy:a208:${phaseToken(phase)}:session`,
      'jdy.security.password-reset.redis-key-prefix':`jdy:a208:${phaseToken(phase)}:{password-reset}`,
      'jdy.dev-auth.enabled':'false','jdy.security.dev-open-api':'false','jdy.security.password-reset.redis-host':redisName,'jdy.security.password-reset.redis-port':'6379','jdy.dev.build-fingerprint':identity.backendFingerprint,
      'jdy.inventory.test-adjustment-api.enabled':'false','jdy.inventory.test-adjustment-api.allowed-account-set-codes':'',
      'jdy.security.password-reset.cleanup-initial-delay-ms':'3600000','jdy.master-data.import.cleanup-initial-delay-ms':'3600000',
      'jdy.security.password-reset.redis-connect-timeout':'200ms','jdy.security.password-reset.redis-read-timeout':'200ms',
      'jdy.security.password-reset.global-window':'1m','jdy.security.password-reset.global-max-attempts':'100',
      'jdy.security.password-reset.source-window':'10m','jdy.security.password-reset.source-max-attempts':'10',
      'jdy.security.password-reset.account-cooldown':'15m','jdy.security.password-reset.account-max-attempts':'1',
      'jdy.security.password-reset.max-pending':'50','jdy.security.password-reset.pending-expiry':'72h',
      'jdy.security.password-reset.history-retention':'90d','jdy.security.password-reset.cleanup-batch-size':'500',
      'jdy.security.password-reset.cleanup-fixed-delay-ms':'3600000'
    }).map(([k,v])=>`${k}=${v}`).join('\n')+'\n';
    const configPath=path.join(runDir,phase+'.properties');await fs.writeFile(configPath,expectedProperties,{flag:'wx',mode:0o600});await rememberPrivate(configPath,hash(expectedProperties));
    phaseConfigs[phase]={database,jdbcUrl,port:19280,configPath,expectedProperties,sha256:hash(expectedProperties)};
  }
  const assetsRoot='/Users/linzhenyue/Documents/Codex/2026-10-05/task/a223-mac-drill-20261009/project/frontend/dist';const files=[];
  async function walk(dir){for(const e of await fs.readdir(dir,{withFileTypes:true})){assert(!e.isSymbolicLink());const f=path.join(dir,e.name);if(e.isDirectory())await walk(f);else {assert(e.isFile());const pin=makePin(f);files.push({relative:path.relative(assetsRoot,f),sha256:pin.sha256,size:pin.size});}}}await walk(assetsRoot);
  const plan={approvedDriver:true,admission:{approved:true,source:'A153',futureApprovalId:input.approval.id,userCount:4,approvedUserLimit:4,initializeSeedAdmin:true},
    approval:input.approval,browser:input.browser,evidenceReceipt,evidenceRoot:input.evidenceRoot,deliveryRoot:input.deliveryRoot,buildApplicabilityPin:input.buildApplicability,buildApplicability,runId:input.runId,runDir,owner,databases,phaseToken,sourceFreeze:input.sourceFreeze,freeze,identity,
    docker:{socket:input.artifacts.dockerSocket,daemonId:input.artifacts.daemonId},toolPath:input.toolPath,
    journalDirectory:path.join(runDir,'journal'),commandTimeout:15000,stopTimeout:10000,containerStopSeconds:10,sqlMaxBytes:24*1024,
    privateInitialEnv:initial,network:{name:owner+'-net'},volumes:[{name:owner+'-pgdata'},{name:owner+'-redisdata'}],
    containers:[{name:pgName,role:'pg',image:input.artifacts.images.pg,ports:[{host:'127.0.0.1',port:54281,containerPort:5432}],mounts:[{volume:owner+'-pgdata',target:'/var/lib/postgresql/data'}],initialEnvNames:Object.keys(initial),args:[]},
      {name:redisName,role:'redis',image:input.artifacts.images.redis,ports:[{host:'127.0.0.1',port:63281,containerPort:6379}],mounts:[{volume:owner+'-redisdata',target:'/data'}],args:['redis-server','--appendonly','no']}],
    pg:{database:'postgres',user:'jdy',jdbcUrl:`jdbc:postgresql://${pgName}:5432/postgres`},redis:{host:redisName,port:6379,exactKeys:[],exactPrefixes:[]},
    backend:{jdk21:input.artifacts.jdk21.path,jar:input.artifacts.jar.path,jarSha256:input.artifacts.jar.sha256,jreImage:input.artifacts.images.jre,
      port:19280,hostUid:process.getuid(),sourceIsolated:true,noFormalWrites:true,phaseConfigs,
      tmpPath:path.join(runDir,'tmp'),controlPath:path.join(runDir,'control'),controlDirectory:{path:path.join(runDir,'control'),realpath:path.join(runDir,'control'),files:[],noFence:true}},
    inputPins:[input.artifacts.jar,input.artifacts.jdk21,...input.browser.files,...Object.values(phaseConfigs).map(x=>({path:x.configPath,realpath:x.configPath,sha256:x.sha256})),...freeze.files.map(p=>({...p,realpath:p.path}))],
    frontend:{assetRoot:assetsRoot,origin:'http://127.0.0.1:16280',backendOrigin:'http://127.0.0.1:19280',files},clientOwners:[]};
  assert(plan.inputPins.every(p=>p.realpath===p.path),'A153_ARTIFACT_REALPATH_REQUIRED');
  // The health fingerprint is a runtime binding only; accepted build evidence above proves source applicability.
  await fs.writeFile(path.join(runDir,'private','initialization.json'),JSON.stringify({runId:input.runId,bootstrap:'Each owned newly migrated seed admin is initialized once; Codex submits the original normal UI form under exact approval. No API password login or token export.',initializedActors:[]})+'\n',{flag:'wx',mode:0o600});
  const initializationPath=path.join(runDir,'private','initialization.json');await rememberPrivate(initializationPath,hash(await fs.readFile(initializationPath)));
  plan.directoryIdentity=directoryIdentity;plan.privateFilePins=privateFilePins;
  return plan;
  } catch(error) {
    let privateRemoved=false;if(directoryIdentity){try{const st=await fs.lstat(runDir);assert(st.dev===directoryIdentity.dev&&st.ino===directoryIdentity.ino&&!st.isSymbolicLink()&&await fs.realpath(runDir)===runDir);await fs.rm(runDir,{recursive:true,force:false});privateRemoved=true;}catch{}}
    let evidenceRemoved=false;if(evidenceReceipt){try{removeA153Evidence(evidenceReceipt);evidenceRemoved=true;}catch{}}
    await fs.writeFile(path.join(evidenceRoot,`prepare-failed-${input.runId}.json`),JSON.stringify({runId:input.runId,planSha256:input.planSha256,privateCreated:!!directoryIdentity,privateRemoved,evidenceCreated:!!evidenceReceipt,evidenceRemoved,retainEvidence:!!evidenceReceipt&&!evidenceRemoved,retainPrivate:!!directoryIdentity&&!privateRemoved,claimRetained:true,resourcesCreated:0,error:'A153_PREPARATION_FAILED'})+'\n',{flag:'wx',mode:0o600});
    throw new Error('A153_PREPARATION_FAILED: see retained nonsecret preparation receipt');
  }
}

export function createA153NativeOwner(plan,{mockExec,fsIO=fs,commandIO,fetchIO=globalThis.fetch,httpIO,chromiumIO,proxyFactory,writePrivate=writeFileSync}={}){
  assert(plan.admission?.source==='A153'&&plan.approval?.ready,'A153_NATIVE_APPROVAL_REQUIRED');
  const persist=privateAtomicJournal(plan.journalDirectory,fsIO),io=concreteNativeIO(plan,persist,mockExec,fsIO),runtime=createRuntime(plan,io),phases=createBackendContainerPhases(plan,io);
  if(commandIO)io.command=commandIO;
  io.backendPhaseEvidence=async()=>phases.evidence();
  const signalOwner=new AbortController(),owned=new Map(),clients=[];let next=0,currentPhase=null,unknown=false,closed=false,closing,baseline,front,frontend,provisionAttempted=false;
  let sqlCalls=0,apiCalls=0,actorCount=0,bootstrapCount=0,browserCount=0,pgReady=null;const seedAdmins=new Map();const actorKeys=new Set(),receipts=[];
  const initializedActorPins=new Map(),loginPages=new WeakSet(),loginAttempts=new Map();
  const live=()=>assert(!unknown&&!closed&&!signalOwner.signal.aborted,'A153_STOP_NEW_WORK');
  const pins=()=>{const checked=loadSourceFreeze(plan.sourceFreeze);assert.deepEqual(checked.freeze,plan.freeze,'A153_FREEZE_CHANGED');return verifyBuildApplicability(plan.buildApplicabilityPin,{path:plan.backend.jar,sha256:plan.backend.jarSha256});};
  const container=role=>{const c=runtime.state.containers.find(x=>x.role===role);assert(c,'A153_OWNED_CONTAINER_REQUIRED');io.assertContainersSync([c]);return c;};
  const commandState={sequence:0,lastSuccessfulStep:null,lastCompletedCommand:null,firstFailure:null,persisted:false,receiptError:null};
  const command=(role,args,input='',step='SQL_GENERAL')=>{
    const context={sequence:++commandState.sequence,step,role,phase:currentPhase,operation:'CONTAINER_IDENTITY'};
    const success=()=>{commandState.lastSuccessfulStep=Object.freeze({...context});};
    try{
      const c=container(role);success();const call=mockExec??execFileSync;
      context.operation='DAEMON_PROBE';
      const daemon=call('docker',['--host',plan.docker.socket,'info','--format','{{.ID}}'],{encoding:'utf8',env:{PATH:plan.toolPath},timeout:plan.commandTimeout}).trim();success();
      context.operation='DAEMON_IDENTITY';
      if(daemon!==plan.docker.daemonId)throw Object.assign(new Error('A153_DAEMON_IDENTITY_MISMATCH'),{code:'A153_DAEMON_IDENTITY_MISMATCH'});success();
      context.operation='EXECUTE';
      const value=call('docker',['--host',plan.docker.socket,'exec','-i',c.id,...args],{input,encoding:'utf8',env:{PATH:plan.toolPath},timeout:plan.commandTimeout,maxBuffer:8*1024*1024}).trim();
      success();commandState.lastCompletedCommand=commandState.lastSuccessfulStep;return value;
    }catch(error){
      unknown=true;const diagnostic=projectA153CommandFailure(error,{...context,lastSuccessfulStep:commandState.lastSuccessfulStep,lastCompletedCommand:commandState.lastCompletedCommand});
      commandState.firstFailure??=diagnostic;
      throw Object.assign(new Error(diagnostic.code,{cause:error}),{code:diagnostic.code,a153CommandFailure:diagnostic});
    }
  };
  const raw=(database,sql,step='SQL_GENERAL')=>{assert(database==='postgres'||Object.values(plan.databases).includes(database));assert(Buffer.byteLength(sql)<=plan.sqlMaxBytes);assert(++sqlCalls<=A153_BUDGET.sqlCalls);return command('pg',['psql','-X','-U','jdy','-d',database,'-v','ON_ERROR_STOP=1','-v','VERBOSITY=sqlstate','-tAq'],sql,step);};
  const databaseIdentity=(name,step='DATABASE_IDENTITY')=>{assert(pgReady,'A153_PG_READINESS_REQUIRED');assert(Object.values(plan.databases).includes(name));const result=JSON.parse(raw('postgres',`SELECT row_to_json(x) FROM (SELECT d.oid::text AS oid,d.datname AS name,r.rolname AS owner,shobj_description(d.oid,'pg_database') AS comment,(SELECT system_identifier::text FROM pg_control_system()) AS cluster FROM pg_database d JOIN pg_roles r ON r.oid=d.datdba WHERE d.datname=${quote(name)}) x;`,step)||'null');if(result)assert(result.cluster===pgReady.system_identifier,'A153_DATABASE_CLUSTER_CHANGED');return result;};
  const assertOwned=(name,step='DATABASE_IDENTITY')=>{assert(owned.has(name),'A153_DATABASE_NOT_OWNED');assert.deepEqual(databaseIdentity(name,step),owned.get(name),'A153_DATABASE_OID_OWNER_CLUSTER_DRIFT');return owned.get(name);};
  const redisKeys=prefix=>{assert(['fault','formal'].some(p=>prefix===`jdy:a208:${plan.phaseToken(p)}:`),'A153_REDIS_PREFIX_SCOPE');const output=command('redis',['redis-cli','-n','0','--raw','--scan','--pattern',prefix+'*'],'','REDIS_SCAN');const keys=output?output.split('\n'):[];assert(keys.length<=512&&keys.every(k=>k.startsWith(prefix)),'A153_REDIS_KEY_BUDGET');return keys;};
  const inventory=async()=>{const r={};for(const [key,args]of[['containers',['ps','-aq','--no-trunc']],['volumes',['volume','ls','-q']],['networks',['network','ls','-q','--no-trunc']]]){const x=await io.command('docker',['--host',plan.docker.socket,...args],{env:{PATH:plan.toolPath},timeout:plan.commandTimeout});assert(x.closed&&!x.timedOut&&x.code===0);r[key]=x.out.trim().split(/\s+/).filter(Boolean).sort();}return r;};
  async function waitForSubstrate(){
    const deadline=Date.now()+60000,pg=container('pg'),redis=container('redis');let attempts=0;
    const probe=async(args,{stdin='',password=false}={})=>{
      live();assert(Date.now()<deadline,'A153_SUBSTRATE_READY_TIMEOUT');
      io.assertContainersSync([pg,redis]);
      const r=await io.command('docker',['--host',plan.docker.socket,...args],{stdin,env:{PATH:plan.toolPath,LANG:'C',...(password?{PGPASSWORD:plan.privateInitialEnv.POSTGRES_PASSWORD}:{})},timeout:Math.min(2000,deadline-Date.now())});
      live();assert(r.closed===true&&r.timedOut===false,'A153_READINESS_PROBE_NOT_DRAINED');return r;
    };
    const statement="SELECT jsonb_build_object('database',current_database(),'user',current_user,'server_port',inet_server_port(),'server_version_num',current_setting('server_version_num')::integer,'system_identifier',(SELECT system_identifier::text FROM pg_control_system()))::text;";
    while(Date.now()<deadline){
      attempts++;const r=await probe(['exec','-i','--env','PGPASSWORD',pg.id,'psql','-X','-w','-h','127.0.0.1','-p','5432','-U','jdy','-d','postgres','-v','ON_ERROR_STOP=1','-tAq'],{stdin:statement,password:true});
      if(r.code!==0){const err=r.err.trim();assert((r.code===1||r.code===2)&&r.out.trim()===''&&(/^psql: error: connection to server at "127\.0\.0\.1", port 5432 failed: (?:Connection refused(?:\n\tIs the server running on that host and accepting TCP\/IP connections\?)?|FATAL:  the database system is starting up)$/.test(err)),'A153_PG_READY_UNEXPECTED_FAILURE');await delay(250);continue;}
      assert(r.err.trim()==='','A153_PG_READINESS_STDERR');const state=JSON.parse(r.out.trim());
      assert(Object.keys(state).sort().join(',')==='database,server_port,server_version_num,system_identifier,user'&&state.database==='postgres'&&state.user==='jdy'&&state.server_port===5432&&state.server_version_num>=160000&&state.server_version_num<170000&&/^\d{1,20}$/.test(state.system_identifier),'A153_PG_READY_IDENTITY');
      const c=await probe(['exec',pg.id,'pg_controldata','-D','/var/lib/postgresql/data']);const ids=[...c.out.matchAll(/^Database system identifier:\s+(\d{1,20})\s*$/gm)];
      assert(c.code===0&&c.err.trim()===''&&ids.length===1&&ids[0][1]===state.system_identifier,'A153_PG_CONTROL_CLUSTER_MISMATCH');pgReady={...state,cid:pg.id,startedAt:pg.startedAt};break;
    }
    assert(pgReady,'A153_PG_READY_TIMEOUT');
    const pong=await probe(['exec',redis.id,'redis-cli','PING']);assert(pong.code===0&&pong.err.trim()===''&&pong.out.trim()==='PONG','A153_REDIS_PONG_REQUIRED');
    const empty=await probe(['exec',redis.id,'redis-cli','DBSIZE']);assert(empty.code===0&&empty.err.trim()===''&&empty.out.trim()==='0','A153_FRESH_REDIS_NOT_EMPTY');
    io.assertContainersSync([pg,redis]);await persist({kind:'A153_SUBSTRATE_READY',attempts,pgReady,redisId:redis.id,redisStartedAt:redis.startedAt,pong:true,redisKeyCount:0});
  }
  let cleanupLastCompletedStep=null;
  const removePrivate=async()=>{const stat=await fsIO.lstat(plan.runDir);assert(stat.isDirectory()&&!stat.isSymbolicLink()&&await fsIO.realpath(plan.runDir)===plan.runDir&&stat.dev===plan.directoryIdentity.dev&&stat.ino===plan.directoryIdentity.ino,'A153_PRIVATE_DIRECTORY_IDENTITY');
    assert(Array.isArray(plan.privateFilePins)&&new Set(plan.privateFilePins.map(p=>p.path)).size===plan.privateFilePins.length,'A153_PRIVATE_FILE_SET');
    for(const [index,p]of plan.privateFilePins.entries()){assert(p.path.startsWith(plan.runDir+'/')&&!p.path.split('/').includes('..'),'A153_PRIVATE_FILE_SCOPE');const st=await fsIO.lstat(p.path);assert(st.isFile()&&!st.isSymbolicLink()&&st.uid===process.getuid()&&(st.mode&0o777)===0o600&&st.nlink===1&&['dev','ino','uid','mode','nlink','size'].every(k=>st[k]===p[k])&&await fsIO.realpath(p.path)===p.path,'A153_PRIVATE_FILE_IDENTITY_CHANGED');const bytes=await fsIO.readFile(p.path);assert(hash(bytes)===p.sha256,'A153_PRIVATE_FILE_CONTENT_CHANGED');bytes.fill(0);const after=await fsIO.lstat(p.path);assert(['dev','ino','uid','mode','nlink','size','mtimeMs','ctimeMs'].every(k=>st[k]===after[k]),'A153_PRIVATE_FILE_CONCURRENT_CHANGE');await fsIO.unlink(p.path);try{await fsIO.lstat(p.path);assert.fail('A153_PRIVATE_FILE_REPLACED_AFTER_UNLINK');}catch(e){if(e.code!=='ENOENT')throw e;}cleanupLastCompletedStep={stage:'PRIVATE_FILE_ABSENT',ordinal:index+1};}
    const final=await fsIO.lstat(plan.runDir);assert(final.dev===stat.dev&&final.ino===stat.ino&&await fsIO.realpath(plan.runDir)===plan.runDir,'A153_PRIVATE_DIRECTORY_CHANGED');await fsIO.rm(plan.runDir,{recursive:true,force:false});cleanupLastCompletedStep={stage:'OWNED_PRIVATE_DIRECTORY_ABSENT'};};
  const owner={signal:signalOwner.signal,chromium:()=>chromiumIO??loadPinnedChromium(plan),publicReceipt:async row=>{receipts.push({runId:plan.runId,phase:currentPhase,...structuredClone(row)});},
    async loginUi(input,{phase,purpose}){
      live();assert(phase===currentPhase&&['bootstrap','matrix'].includes(purpose)&&!loginPages.has(input.page),'A153_UI_LOGIN_SINGLE_PAGE_ATTEMPT');
      const seed=purpose==='bootstrap';assert(seed||phase==='formal','A153_UI_MATRIX_FORMAL_ONLY');
      const kind=seed?'seed':['admin','low'].find(k=>input.username===`a208_${plan.phaseToken(phase)}_${k}`);assert(kind,'A153_UI_OWNED_ACTOR_REQUIRED');
      const key=phase+':'+purpose+':'+kind,count=loginAttempts.get(key)??0;assert(count<(seed?1:2),'A153_UI_LOGIN_BUDGET');loginAttempts.set(key,count+1);loginPages.add(input.page);
      const actorPin=seed?seedAdmins.get(phase):initializedActorPins.get(phase+':'+kind);assert(actorPin,'A153_UI_INITIALIZED_ACTOR_REQUIRED');
      const actor={phase,userId:actorPin.userId,username:seed?'admin':actorPin.username,roleCode:seed||kind==='admin'?'ADMIN':`A208_LOW_${plan.phaseToken(phase).toUpperCase()}`,accountSetCode:input.accountSetCode};
      assert(input.username===actor.username&&input.expectedRole===actor.roleCode&&input.accountSetCode==='BLD-TEST','A153_UI_ACTOR_ARGUMENTS');
      let identityPin;
      const assertReady=async()=>{live();assertOwned(plan.databases[phase],'LOGIN_DATABASE_IDENTITY');await owner.assertBackend(phases.evidence().current);
        const observed=JSON.parse(raw(plan.databases[phase],`SELECT json_build_object('userId',u.id::text,'username',u.username,'enabled',u.enabled,'generation',u.session_generation,'activeSession',u.active_session_token IS NOT NULL,'roleCode',r.code,'roles',(SELECT count(*) FROM public.sys_user_role WHERE user_id=u.id),'permissions',(SELECT count(*) FROM public.sys_permission WHERE role_id=r.id AND enabled),'accountSetId',a.id::text,'accountSetCode',a.code,'defaultAccountSetId',u.default_account_set_id::text) FROM public.sys_user u JOIN public.sys_user_role ur ON ur.user_id=u.id JOIN public.sys_role r ON r.id=ur.role_id JOIN public.sys_user_account_set g ON g.user_id=u.id AND g.enabled JOIN public.sys_account_set a ON a.id=g.account_set_id WHERE u.id=${quote(actor.userId)}::uuid AND u.username=${quote(actor.username)} AND a.code=${quote(actor.accountSetCode)};`,'LOGIN_ACTOR_IDENTITY'));
        assert(observed&&observed.userId===actor.userId&&observed.username===actor.username&&observed.enabled===true&&observed.activeSession===false&&observed.roleCode===actor.roleCode&&Number(observed.roles)===1&&Number.isSafeInteger(observed.generation)&&observed.generation>=0&&observed.accountSetCode===actor.accountSetCode&&observed.defaultAccountSetId===observed.accountSetId&&(actor.roleCode==='ADMIN'?Number(observed.permissions)>0:Number(observed.permissions)===0),'A153_UI_SQL_ACTOR_IDENTITY');
        if(seed)assert(observed.accountSetId==='00000000-0000-0000-0000-000000000001','A153_UI_BOOTSTRAP_ACCOUNT');
        if(identityPin)assert.deepEqual(observed,identityPin,'A153_UI_ACTOR_CHANGED');else identityPin=observed;
      };
      const credentialPath=seed?actorPin.credentialFile:path.join(plan.runDir,'private',`${phase}-${kind}.json`);
      try{return await performA153UiLogin({plan,input,actor,credentialPath,seed,assertReady,signal:owner.signal,emit:async row=>{receipts.push({runId:plan.runId,phase,purpose,actorKind:kind,...row});}});}catch(error){unknown=true;throw error;}
    },
    identity:()=>{pins();return plan.identity;},registerClient:client=>{clients.push(client);plan.clientOwners.push(client);},
    countRequest:()=>{live();assert(++apiCalls<=A153_BUDGET.apiCalls,'A153_API_BUDGET');},
    assertPhase:phase=>{live();assert(currentPhase===phase,'A153_PHASE_ORDER');},
    phaseToken:phase=>plan.phaseToken(phase),databaseFor:phase=>plan.databases[phase],
    async provision(){let stage='NATIVE_PREFLIGHT';try{live();pins();stage='PRIVATE_INPUT_IDENTITY_RECEIPT';await persist({kind:'A153_PRIVATE_INPUT_IDENTITY',files:plan.privateFilePins.map(p=>Object.fromEntries(['path','sha256','dev','ino','uid','mode','nlink','size'].map(k=>[k,p[k]])))});stage='NATIVE_PREFLIGHT';await nativePreflight(plan,io);stage='NATIVE_BASELINE';baseline=await inventory();for(const port of [54281,63281,19280,16280,16281])assert(await io.fixedPortEmpty(port),'A153_PORT_PREEXISTS');stage='SUBSTRATE_PROVISION';provisionAttempted=true;await runtime.provision();plan.network.id=runtime.state.network.id;await persist({kind:'A153_BASELINE',baseline});
      stage='SUBSTRATE_READINESS';try{await waitForSubstrate();}catch(error){unknown=true;throw error;}}catch(error){unknown=true;error.a153FirstFailure??=safeA153Failure(error,stage);throw error;}},
    beginPhase(phase){live();assert(['fault','formal'][next]===phase&&!phases.evidence().current&&owned.size===0,'A153_FAULT_FORMAL_FRESH_ORDER');currentPhase=phase;next++;},
    databaseIdentity,redisKeys,
    postgres(database,sql){if(signalOwner.signal.aborted)assert(/^SELECT /i.test(sql),'A153_CANCELLED_READ_ONLY');else live();if(database!=='postgres')assertOwned(database);else assert(/^SELECT /i.test(sql),'A153_CATALOG_READ_ONLY');return raw(database,sql);},
    redis(prefix,args){assert(!unknown&&!runtime.state.unknown&&!phases.evidence().unknown,'A153_UNKNOWN_REDIS_DELETE_REFUSED');assert(args[0]==='DEL'&&args.length===2&&redisKeys(prefix).includes(args[1]),'A153_REDIS_DELETE_EXACT_OWNED_KEY');return command('redis',['redis-cli','-n','0','--raw',...args]);},
    async createDatabase(name,marker){live();try{assert(name===plan.databases[currentPhase]&&marker===`A208:${plan.runId}:${currentPhase}:${plan.phaseToken(currentPhase)}`);assert.equal(databaseIdentity(name),null);await persist({kind:'A153_DATABASE_PENDING',name,phase:currentPhase});raw('postgres',`CREATE DATABASE "${name}" OWNER "jdy";`);const captured=databaseIdentity(name);assert(captured&&captured.name===name&&captured.owner==='jdy'&&captured.comment===null&&/^\d+$/.test(captured.oid)&&/^\d+$/.test(captured.cluster),'A153_DATABASE_CAPTURE');owned.set(name,captured);raw('postgres',`COMMENT ON DATABASE "${name}" IS ${quote(marker)};`);const marked={...captured,comment:marker};assert.deepEqual(databaseIdentity(name),marked);owned.set(name,marked);await persist({kind:'A153_DATABASE_OWNED',identity:marked});return captured;}catch(error){unknown=true;throw error;}},
    dropOwnedDatabase(name){assert(!unknown&&!runtime.state.unknown&&!phases.evidence().unknown,'A153_UNKNOWN_DATABASE_DROP_REFUSED');assertOwned(name);assert(!phases.evidence().current,'A153_BACKEND_MUST_STOP_BEFORE_DATABASE');raw('postgres',`DROP DATABASE "${name}";`);assert.equal(databaseIdentity(name),null);owned.delete(name);},
    initializeNewActor({phase,kind,username,id}){live();assert(plan.approval.newActorInitialization===true&&phase===currentPhase&&['admin','low'].includes(kind),'A153_NEW_ACTOR_APPROVAL');const key=phase+':'+kind;assert(!actorKeys.has(key)&&++actorCount<=4);assert(username===`a208_${plan.phaseToken(phase)}_${kind}`&&/^[a-f0-9-]{36}$/.test(id));assertOwned(plan.databases[phase]);assert.equal(raw(plan.databases[phase],`SELECT count(*) FROM public.sys_user WHERE username=${quote(username)} OR id=${quote(id)}::uuid;`),'0','A153_INITIALIZATION_MUST_BE_NEW_IDENTITY');const password=randomBytes(32).toString('base64url'),privatePath=path.join(plan.runDir,'private',`${phase}-${kind}.json`),privateText=JSON.stringify({username,password})+'\n';writePrivate(privatePath,privateText,{flag:'wx',mode:0o600});const st=lstatSync(privatePath);plan.privateFilePins.push({path:privatePath,sha256:hash(privateText),dev:st.dev,ino:st.ino,uid:st.st_uid??st.uid,mode:st.mode,nlink:st.nlink,size:st.size});actorKeys.add(key);initializedActorPins.set(key,{userId:id,username,phase,kind});return encodePassword(password);},
    async startBackend(resource,phase,identity){live();assert.equal(resource.database,plan.databases[phase]);assert.deepEqual(identity,plan.identity);assertOwned(resource.database);await verifyInputPins(plan.inputPins,fsIO);const h=await phases.startBackendContainerPhase(phase);const backend={...h,baseUrl:'http://127.0.0.1:19280'};resource.currentBackend=backend;
      for(let i=0;i<240;i++){live();await owner.assertBackend(backend);try{const response=await fetchIO(backend.baseUrl+'/api/system/health',{signal:AbortSignal.timeout(1000),redirect:'error'});if(response.ok){const health=await response.json();assert(health.status==='UP'&&health.devBuildFingerprint===identity.backendFingerprint&&health.testInventoryAdjustmentApi===false,'A153_BACKEND_SOURCE_HEALTH');backend.health=health;break;}}catch(error){if(error.code==='ERR_ASSERTION')throw error;}await delay(500);}assert(backend.health,'A153_BACKEND_HEALTH_TIMEOUT');frontend=createA153FrontendBinding({plan,signal:owner.signal,assertBackendBound:owner.assertBackend,fsIO,...(httpIO?{httpIO}:{})});front=await frontend.startFrontend({backend,port:16280});owner.registerClient(frontend);return backend;},
    async assertBackend(backend){const current=await phases.observeBackendContainer();assert(current&&current.id===backend.id&&current.startedAt===backend.startedAt,'A153_BACKEND_CID_START_DRIFT');return current;},
    async acquireBootstrap(backend,phase){live();assert(!seedAdmins.has(phase)&&seedAdmins.size<2,'A153_SEED_ADMIN_ONCE_PER_DATABASE');const database=plan.databases[phase];assertOwned(database);const runDir=path.join(plan.runDir,'private',phase);const initialized=await initializeOwnedSeedAdmin({plan:{admission:{initializeSeedAdmin:true},databases:[database],runDir,manualAdminBootstrap:{kind:'initialize-existing-seed-admin-once',username:'admin',database,credentialPath:runDir+'/manual-admin.txt',algorithm:'pbkdf2-sha256-v1'}},fsIO,sql:statement=>{assertOwned(database);return raw(database,statement);}});seedAdmins.set(phase,initialized);plan.privateFilePins.push(initialized.privateFilePin);await persist({kind:'A153_SEED_ADMIN_INITIALIZED',phase,...initialized});assert(++bootstrapCount<=2);return acquireA153Bootstrap({owner,backend,phase},{chromium:chromiumIO,proxyFactory});},
    assertBrowserBudget(expected){assert(currentPhase==='formal'&&++browserCount===1);assert.deepEqual(expected,{contexts:6,downloads:28,roles:24});},
    async stopBackend(){const errors=[];for(const client of clients){try{await client.close();assert(await client.drained(),'A153_CLIENT_FD_DRAIN_REQUIRED');}catch(e){errors.push(e);}}if(frontend)await frontend.close();if(phases.evidence().current)await phases.stopExactBackendContainer();for(const port of [19280,16280,16281])assert(await io.fixedPortEmpty(port),'A153_LISTENER_REMAINS');if(errors.length)throw new AggregateError(errors,'A153_CLIENT_CLOSE_FAILED');},
    cancel(){signalOwner.abort();},
    close(){if(closing)return closing;closing=(async()=>{const errors=[];if(commandState.firstFailure&&!commandState.persisted){try{await persist({kind:'A153_NATIVE_COMMAND_FAILURE',command:commandState.firstFailure});commandState.persisted=true;}catch{commandState.receiptError='A153_COMMAND_FAILURE_RECEIPT_WRITE_FAILED';errors.push(Object.assign(new Error(commandState.receiptError),{code:commandState.receiptError}));}}if(!provisionAttempted){await removePrivate();closed=true;return {clientsClosed:true,cleanupComplete:true,retainData:false,resourcesCreated:0,errors:[]};}try{await owner.stopBackend();}catch(e){errors.push(e);}let retained=unknown||owned.size>0||phases.evidence().unknown||phases.evidence().pending||runtime.state.unknown||runtime.state.pending.length>0||errors.length>0;
      if(!retained){try{await runtime.drainClients();await runtime.cleanup();assert.deepEqual(await inventory(),baseline,'A153_BASELINE_NOT_RESTORED');for(const port of [54281,63281,19280,16280,16281])assert(await io.fixedPortEmpty(port));await persist({kind:'A153_EXACT_RESOURCES_ABSENT',sqlCalls,apiCalls,actorCount,bootstrapCount});cleanupLastCompletedStep={stage:'SUBSTRATE_EXACT_BASELINE'};await removePrivate();closed=true;}catch(e){retained=true;errors.push(e);}}
      return {commandDiagnostics:{firstFailure:commandState.firstFailure,lastSuccessfulStep:commandState.lastSuccessfulStep,lastCompletedCommand:commandState.lastCompletedCommand,receiptPersisted:commandState.persisted,receiptError:commandState.receiptError},clientsClosed:!phases.evidence().current,cleanupComplete:closed,retainData:!!retained,ownedDatabases:[...owned.keys()],errors:errors.map(e=>({code:typeof e?.code==='string'&&/^[A-Z][A-Z0-9_]{1,90}$/.test(e.code)?e.code:typeof e?.message==='string'&&/^A153_[A-Z_]{1,80}$/.test(e.message)?e.message:'A153_NATIVE_CLEANUP_FAILED'})),cleanupLastCompletedStep,privateFilesVerifiedAndRemoved:closed?plan.privateFilePins.length:null,retainedInputIdentityPins:retained?plan.privateFilePins.map(p=>Object.fromEntries(['path','sha256','dev','ino','uid','mode','nlink','size'].map(k=>[k,p[k]]))):[],authentication:{operator:'codex',normalUiLogins:receipts.filter(r=>r.kind==='AGENT_UI_LOGIN').length,passwordSubmissions:receipts.filter(r=>r.kind==='A153_UI_SUBMISSION').length,normalLogouts:receipts.filter(r=>['A153_NORMAL_LOGOUT','UI_LOGOUT'].includes(r.kind)).length,browserLaunches:receipts.filter(r=>r.kind==='BROWSER_STARTED').length,contextsStarted:receipts.filter(r=>r.kind==='CONTEXT_STARTED').length,contextsClosed:receipts.filter(r=>r.kind==='CONTEXT_CLOSED').length,peakContexts:Math.max(0,...receipts.filter(r=>r.kind==='BROWSER_CLEANUP').map(r=>r.peakContexts)),receipts:receipts.filter(r=>['AGENT_UI_LOGIN','A153_NORMAL_LOGOUT','UI_LOGOUT','BROWSER_STARTED','CONTEXT_STARTED','CONTEXT_CLOSED','BROWSER_CLEANUP'].includes(r.kind))},budgetUsed:{sqlCalls,apiCalls,actorCount,bootstrapCount,browserCount,normalUiLoginAttempts:[...loginAttempts.values()].reduce((a,b)=>a+b,0)}};})();return closing;},
    evidence:()=>({phase:currentPhase,unknown,closed,ownedDatabases:[...owned.keys()],backend:phases.evidence(),receipts:structuredClone(receipts)})
  };return Object.freeze(owner);
}
