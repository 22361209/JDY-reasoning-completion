import {createHash} from 'node:crypto';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {runA141Driver} from './a141-driver.mjs';
import {verifyFrozenFrontend} from './a141-frontend.mjs';
import {verifyInputPins,nativePreflight,concreteNativeIO} from './local-runtime.mjs';
const check=(v,c)=>{if(!v)throw Object.assign(new Error(c),{code:c});};
const sha=x=>createHash('sha256').update(x).digest('hex');
const canonical=x=>JSON.stringify(x,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b))):v);
const claims=new Set();
const IMAGE_PG='sha256:081f1bc7bd5e143dbb6e487b710bbc27712cdcfaced4c071b8e47349aa1b4171',IMAGE_REDIS='sha256:33d7c9a245edd95e6703a0addbeaa48fe40c3b3b4783627a72085155462ebfdb',IMAGE_JRE='sha256:cff19e6215689161eb6162c11b86b0c60ddf802164f2eaf48d570f8fb79a36c5';
const exactKeys=(obj,keys)=>check(obj&&Object.keys(obj).every(k=>keys.includes(k)),'A141_UNKNOWN_PLAN_FIELD');
const workspaceRoot='/Users/linzhenyue/Documents/Codex/2026-10-05/task';
const currentSourceRoot=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const currentEvidenceRoot=path.join(workspaceRoot,'a224-agent-a141-20261018-1520');
const operatorScope={operator:'codex',normalUiPassword:true,userGrant:'user_authorized_20261018_codex_normal_ui_login'};
export function defineA141Plan(input){
 check(input&&/^[a-f0-9]{12}$/.test(input.runId)&&input.mode==='restore_only','A141_PLAN_SCOPE');
 exactKeys(input,['runId','mode','workspaceRoot','sourceRoot','evidenceRoot','runDir','journalDirectory','owner','docker','toolPath','commandTimeout','stopTimeout','historicalTimeout','healthTimeout','launchTimeout','sqlMaxBytes','pg','redis','containers','volumes','network','backend','inputPins','historicalMaven','task','databases','budget','planSha256','initializerAuthority','images','ports','clientOwners','maxValidationWallMs','pgReadyTimeout','pgReadyProbeTimeout','pgReadyInterval','frontend','manualScope','manualScopeSha256','acceptedDataEvidence','browser','manualAdminBootstrap','operatorScope']);
 const p=structuredClone(input);check(p.workspaceRoot===workspaceRoot,'A141_WORKSPACE_ROOT_REQUIRED');delete p.admission;delete p.authorization;delete p.approvedDriver;delete p.planSha256;
 check(p.owner===`a141-${p.runId}`,'A141_OWNER_REQUIRED');p.commandTimeout=10000;p.stopTimeout=10000;p.historicalTimeout=300000;p.healthTimeout=120000;p.maxValidationWallMs=1800000;p.sqlMaxBytes=120*1024;p.clientOwners=[];p.pgReadyTimeout=60000;p.pgReadyProbeTimeout=2000;p.pgReadyInterval=250;
 p.images={pg:IMAGE_PG,redis:IMAGE_REDIS,jre:IMAGE_JRE};p.ports={pg:54280,redis:63280,backend:18280,frontend:15280};p.task='A141';p.databases=[`jdy_a141_mig_${p.runId}`];
 p.budget={databaseCount:1,userCount:3,extraAdminGrants:1,containerAllocations:4,backendStarts:2,peakContainers:3,peakBackendMain:1,volumeCount:2,networkCount:1,frontendListeners:1,browsers:1,browserContexts:1,agentLogins:1,restoreRequests:1,historicalMavenStarts:2,adminCredentialInitializations:1};
 check(p.pg?.database==='postgres'&&p.pg.user==='jdy','A141_ISOLATED_INITIALIZER_REQUIRED');
 exactKeys(p.pg,['user','database','hostPort','jdbcUrl']);exactKeys(p.redis,['host','port','exactKeys']);check(p.redis.host===p.owner+'-redis'&&p.redis.port===6379&&JSON.stringify(p.redis.exactKeys)==='[]','A141_REDIS_SCOPE');
 check(p.containers?.length===2&&p.volumes?.length===2&&p.backend?.port===18280,'A141_SUBSTRATE_BUDGET');
 check(p.containers.find(c=>c.role==='pg')?.ports.some(x=>x.host==='127.0.0.1'&&x.port===54280&&x.containerPort===5432)&&p.containers.find(c=>c.role==='redis')?.ports.some(x=>x.host==='127.0.0.1'&&x.port===63280&&x.containerPort===6379),'A141_FIXED_PORTS');
 const expectedContainers=[{role:'pg',name:p.owner+'-pg',image:IMAGE_PG,ports:[{host:'127.0.0.1',port:54280,containerPort:5432}],mounts:[{volume:p.owner+'-pg',target:'/var/lib/postgresql/data'}],initialEnvNames:['POSTGRES_USER','POSTGRES_PASSWORD','POSTGRES_DB'],args:[]},{role:'redis',name:p.owner+'-redis',image:IMAGE_REDIS,ports:[{host:'127.0.0.1',port:63280,containerPort:6379}],mounts:[{volume:p.owner+'-redis',target:'/data'}],args:[]}];check(canonical(p.containers)===canonical(expectedContainers),'A141_EXACT_CONTAINER_SPECS');check(canonical(p.volumes)===canonical([{name:p.owner+'-pg'},{name:p.owner+'-redis'}])&&canonical(p.network)===canonical({name:p.owner+'-network'}),'A141_EXACT_VOLUME_NETWORK');p.containers=expectedContainers;p.volumes=[{name:p.owner+'-pg'},{name:p.owner+'-redis'}];p.network={name:p.owner+'-network'};
 check(p.runDir===`/private/tmp/a141-${p.runId}`&&p.journalDirectory===p.runDir+'/journal','A141_PRIVATE_PATH');
 check(p.evidenceRoot===path.join(currentEvidenceRoot,`actual-${p.runId}`,'project')&&p.sourceRoot===currentSourceRoot,'A141_CANONICAL_PATH_PLAN');
 check(canonical(p.operatorScope)===canonical(operatorScope),'A141_EXACT_AGENT_OPERATOR_SCOPE');
 exactKeys(p.backend,['port','jdk21','jar','jarSha256','sourceIsolated','noFormalWrites','jreImage','hostUid','controlPath','controlDirectory','tmpPath','phaseConfigs']);check(p.backend.jdk21==='/opt/homebrew/Cellar/openjdk@21/21.0.11/libexec/openjdk.jdk/Contents/Home/bin/java','A141_JDK21_PIN_REQUIRED');check(p.inputPins?.some(pin=>pin.path===p.backend.jdk21&&pin.sha256==='04005388bac0c272ea914210ca519ce94b2f873ea3962b9874a6859f74d7f279'),'A141_JDK21_BINARY_PIN_REQUIRED');check(p.backend.jreImage===IMAGE_JRE&&p.backend.sourceIsolated===true&&p.backend.noFormalWrites===true&&Number.isInteger(p.backend.hostUid)&&p.backend.controlPath===p.runDir+'/control'&&p.backend.tmpPath===p.runDir+'/tmp','A141_BACKEND_SCOPE');p.backend.controlDirectory={path:p.backend.controlPath,realpath:p.backend.controlPath,files:[],noFence:true};
 check(p.backend.jarSha256==='daa37ae4174339d7ea0caed281cb0b835712a68726e289554aab8499007e65f1'&&p.backend.jar===path.join(workspaceRoot,'a223-mac-drill-20261009/project/backend/target/jdy-erp-0.0.1-SNAPSHOT.jar'),'A141_ACCEPTED_JAR_REQUIRED');
 check(Array.isArray(p.inputPins)&&p.inputPins.length>0&&p.inputPins.every(x=>x.path===x.realpath&&/^[a-f0-9]{64}$/.test(x.sha256)),'A141_SOURCE_PINS_REQUIRED');
 check(p.historicalMaven==='/Users/linzhenyue/.m2/wrapper/dists/apache-maven-3.9.16/56ba1f9f/bin/mvn','A141_CACHED_MAVEN_PIN_REQUIRED');
 const phaseNames=['upgrade-current','restore'];check(canonical(Object.keys(p.backend.phaseConfigs).sort())===canonical(phaseNames.sort()),'A141_PHASE_SET');for(const [name,c] of Object.entries(p.backend.phaseConfigs)){exactKeys(c,['database','port','configPath','expectedProperties','sha256']);check(c.database===p.databases[0]&&c.port===18280&&c.configPath===`${p.runDir}/${name}/backend.properties`,'A141_PHASE_DATABASE_MAP');}
 check(!p.privateInitialEnv&&!p.privateOwnerCapability,'A141_PROPOSAL_MUST_NOT_CONTAIN_CREDENTIALS');
 for(const name of ['a141-run.mjs','a141-seed-admin.mjs','a141-restore-only.mjs','a141-frontend.mjs','a141-manual-provider.mjs','a141-pinned-browser.mjs','migration-native-profiles.mjs','a141-native.mjs','a141-driver.mjs','a141-prepared.mjs','a141-settlement-migration-regression.mjs','local-runtime.mjs','helpers/current-migration-head.mjs','helpers/legacy-backup-material-return-compatibility.mjs','helpers/manual-browser-runtime.mjs','helpers/manual-api-sessions.mjs','helpers/agent-ui-login.mjs'])check(p.inputPins.some(pin=>pin.path===path.join(p.sourceRoot,'scripts',name)),'A141_CALLER_SOURCE_PIN_REQUIRED');
 const migrationPins=p.inputPins.filter(pin=>pin.path.startsWith(p.sourceRoot+'/backend/src/main/')&&/\.(sql|java)$/.test(pin.path));check(migrationPins.length===129&&new Set(migrationPins.map(pin=>pin.path)).size===129,'A141_COMPLETE_MIGRATION_SOURCE_PINS_REQUIRED');
 check(p.inputPins.some(pin=>pin.path===p.historicalMaven),'A141_MAVEN_BINARY_PIN_REQUIRED');
 check(p.inputPins.some(pin=>pin.path===p.backend.jar&&pin.sha256===p.backend.jarSha256),'A141_JAR_PIN_REQUIRED');

 const h=sha(`${p.runId}:1`),tenantId=`${h.slice(0,8)}-${h.slice(8,12)}-4${h.slice(13,16)}-a${h.slice(17,20)}-${h.slice(20,32)}`,tenantCode=`A141-MIG-${p.runId.toUpperCase()}`,backupName=`BK-${tenantCode}-${p.runId.toUpperCase()}`;
 const expectedManual={task:'A141',tenantCode,tenantId,backupName,requestAllowlist:[{method:'GET',path:'/api/system/session'},{method:'POST',path:`/api/system/account-sets/current/backups/${backupName}/restore`}]};
 check(canonical(p.manualScope)===canonical(expectedManual)&&p.manualScopeSha256===sha(canonical(expectedManual)),'A141_MANUAL_SCOPE_CHANGED');
 const evidencePath=path.join(workspaceRoot,'a224-a141-puredata-actual-20261013-01','RESULT.json');
 check(p.acceptedDataEvidence?.path===evidencePath&&p.acceptedDataEvidence.sha256==='db0360ae6763083c59f2e0ec177596ce070460c8cc6d42f75882f49ef2e22788'&&p.inputPins.some(pin=>pin.path===evidencePath&&pin.sha256===p.acceptedDataEvidence.sha256),'A141_ACCEPTED_DATA_PIN');
 check(p.frontend?.assetRoot===path.join(p.sourceRoot,'frontend','dist')&&p.frontend.origin==='http://127.0.0.1:15280'&&p.frontend.backendOrigin==='http://127.0.0.1:18280','A141_FRONTEND_PLAN');
 check(canonical(p.manualAdminBootstrap)===canonical({kind:'initialize-existing-seed-admin-once',database:p.databases[0],username:'admin',credentialPath:p.runDir+'/manual-admin.txt',algorithm:'pbkdf2-sha256-v1'}),'A141_SEED_ADMIN_BOOTSTRAP_SCOPE');
 check(p.browser&&Array.isArray(p.browser.files)&&p.browser.files.every(x=>p.inputPins.some(pin=>pin.path===x.path&&pin.sha256===x.sha256)),'A141_BROWSER_SOURCE_PINS');
 p.initializerAuthority='superuser jdy limited to this run isolated PostgreSQL instance';
 p.planSha256=sha(canonical(p));return Object.freeze(p);
}
export function admitA141Plan(proposal,approval){
 const reconstructed=defineA141Plan(proposal);
 check(canonical(reconstructed)===canonical(proposal),'A141_PROPOSAL_SCHEMA_CHANGED');
 const p=structuredClone(proposal),claimedHash=p.planSha256;delete p.planSha256;
 check(sha(canonical(p))===claimedHash,'A141_PLAN_DIGEST_CHANGED');
 check(approval?.source==='A141'&&approval.runId===p.runId&&approval.planSha256===claimedHash&&approval.mode===p.mode&&typeof approval.futureApprovalId==='string'&&approval.futureApprovalId.length>0&&approval.approved===true,'A141_EXACT_FUTURE_APPROVAL_REQUIRED');
 check(canonical(approval.budget)===canonical(p.budget),'A141_EXACT_BUDGET_APPROVAL_REQUIRED');
 check(approval.ready===true&&canonical(approval.operatorScope)===canonical(operatorScope)&&approval.initializeSeedAdmin===true&&!Object.hasOwn(approval,'manualLogin'),'A141_ACTUAL_AGENT_OPERATOR_REQUIRED');
 const key=p.runId+':'+claimedHash;check(!claims.has(key),'A141_ALREADY_CLAIMED');claims.add(key);
 p.planSha256=claimedHash;p.approvedDriver=true;p.admission={source:'A141',approved:true,futureApprovalId:approval.futureApprovalId,userCount:3,approvedUserLimit:3,backendCount:p.budget.backendStarts,initializeSeedAdmin:true};p.authorization={ready:approval.ready===true,...operatorScope};return p;
}
export async function executeA141(proposal,approval,options={}){
 const active=()=>check(!options.signal?.aborted,'A141_CANCELLED');active();const plan=admitA141Plan(proposal,approval);
 check(plan.mode==='restore_only','A141_ALREADY_ACCEPTED_DATA_MUST_NOT_RERUN');
 for(const dir of [workspaceRoot,plan.sourceRoot,'/private/tmp']){const st=await fs.lstat(dir);check(st.isDirectory()&&!st.isSymbolicLink()&&await fs.realpath(dir)===dir,'A141_CANONICAL_PARENT_REQUIRED');}
 const evidenceParent=path.dirname(plan.evidenceRoot);for(const candidate of [plan.runDir,evidenceParent]){let absent=false;try{await fs.lstat(candidate);}catch(e){check(e.code==='ENOENT','A141_PATH_PRECHECK_FAILED');absent=true;}check(absent,'A141_FRESH_OUTPUT_PATH_REQUIRED');}
 active();await verifyInputPins(plan.inputPins,fs);await verifyFrozenFrontend(plan,fs);active();const migrationDir=plan.sourceRoot+'/backend/src/main/resources/db/migration';const sqlNames=(await fs.readdir(migrationDir)).sort();const pinnedSQL=plan.inputPins.filter(pin=>path.dirname(pin.path)===migrationDir).map(pin=>path.basename(pin.path)).sort();check(sqlNames.length===128&&canonical(sqlNames)===canonical(pinnedSQL)&&plan.inputPins.some(pin=>pin.path===plan.sourceRoot+'/backend/src/main/java/db/migration/V124__secure_user_passwords.java'),'A141_MIGRATION_FILE_SET_CHANGED');
 const preflight=await nativePreflight(plan,concreteNativeIO(plan,async()=>{},undefined,fs));
 await fs.writeFile(path.join(currentEvidenceRoot,'evidence',`native-preflight-${plan.runId}.json`),JSON.stringify({...preflight,operator:plan.authorization.operator},null,2)+'\n',{flag:'wx',mode:0o600});
 check(typeof plan.historicalMaven==='string'&&plan.historicalMaven.endsWith('/bin/mvn'),'A141_CACHED_MAVEN_REQUIRED');
 const phases=['upgrade-current','restore'];for(const name of phases){const c=plan.backend.phaseConfigs?.[name];check(c&&c.configPath===`${plan.runDir}/${name}/backend.properties`&&c.expectedProperties.includes('spring.datasource.password=@@A141_DB_PASSWORD@@')&&c.sha256===sha(c.expectedProperties),'A141_PHASE_TEMPLATE_REQUIRED');}
 const {randomBytes}=await import('node:crypto');
 const createdDirs=new Map(),createdFiles=new Map();let driverEntered=false;const identity=async file=>{const st=await fs.lstat(file);check(!st.isSymbolicLink()&&await fs.realpath(file)===file,'A141_CREATED_PATH_ALIAS');return {dev:st.dev,ino:st.ino,size:st.size};};const verifyCreated=async()=>{for(const [file,i] of [...createdDirs,...createdFiles]){const a=await identity(file);check(a.dev===i.dev&&a.ino===i.ino,'A141_CREATED_PATH_CHANGED');if(createdDirs.has(file)){const expected=[...createdDirs.keys(),...createdFiles.keys()].filter(p=>path.dirname(p)===file).map(p=>path.basename(p)).sort();check(canonical((await fs.readdir(file)).sort())===canonical(expected),'A141_CREATED_DIRECTORY_CHANGED');}if(createdFiles.has(file))check(sha(await fs.readFile(file))===i.sha256,'A141_CREATED_FILE_CHANGED');}};const makeDir=async dir=>{active();await verifyCreated();active();await fs.mkdir(dir,{mode:0o700});createdDirs.set(dir,await identity(dir));};const writePrivate=async(file,text)=>{active();await verifyCreated();active();await fs.writeFile(file,text,{flag:'wx',mode:0o600});createdFiles.set(file,{...await identity(file),sha256:sha(text)});};
 try{await makeDir(plan.runDir);check(await fs.realpath(plan.runDir)===plan.runDir,'A141_RUN_PATH_ALIAS');
 await makeDir(plan.journalDirectory);await makeDir(plan.backend.controlPath);await makeDir(plan.backend.tmpPath);
 const claimFile=path.join(plan.runDir,'claim.json');await writePrivate(claimFile,canonical({runId:plan.runId,planSha256:plan.planSha256,mode:plan.mode}));
 await verifyCreated();await fs.mkdir(evidenceParent,{mode:0o700});const parentIdentity=await identity(evidenceParent);check(parentIdentity&&await fs.realpath(evidenceParent)===evidenceParent,'A141_EVIDENCE_PARENT_CHANGED');await fs.mkdir(plan.evidenceRoot,{mode:0o700});const st=await fs.lstat(plan.evidenceRoot);check(st.isDirectory()&&!st.isSymbolicLink()&&(st.mode&0o077)===0&&st.uid===process.getuid()&&await fs.realpath(plan.evidenceRoot)===plan.evidenceRoot,'A141_EVIDENCE_PATH_IDENTITY');plan.evidenceIdentity={dev:st.dev,ino:st.ino};
 active();plan.privateInitialEnv={POSTGRES_PASSWORD:randomBytes(32).toString('hex'),POSTGRES_USER:'jdy',POSTGRES_DB:'postgres'};plan.privateOwnerCapability=randomBytes(32).toString('hex');
 const password=plan.privateInitialEnv.POSTGRES_PASSWORD;
 for(const name of ['upgrade-current','restore']){const c=plan.backend.phaseConfigs[name];await makeDir(path.dirname(c.configPath));c.expectedProperties=c.expectedProperties.replace('@@A141_DB_PASSWORD@@',password);c.sha256=sha(c.expectedProperties);await writePrivate(c.configPath,c.expectedProperties);plan.inputPins.push({path:c.configPath,realpath:c.configPath,sha256:c.sha256});}
 await makeDir(plan.runDir+'/maven-repository');const repoPrefix='/Users/linzhenyue/.m2/repository/';const cachePins=plan.inputPins.filter(pin=>pin.path.startsWith(repoPrefix));for(const pin of cachePins){check(/\.(jar|pom)$/.test(pin.path),'A141_PUBLIC_CACHE_FILE_SCOPE');const relative=pin.path.slice(repoPrefix.length);check(!relative.split('/').includes('..'),'A141_CACHE_PATH_SCOPE');let dir=plan.runDir+'/maven-repository';for(const part of relative.split('/').slice(0,-1)){dir+='/'+part;if(!createdDirs.has(dir))await makeDir(dir);}await writePrivate(plan.runDir+'/maven-repository/'+relative,await fs.readFile(pin.path));}const settings=plan.runDir+'/maven-settings.xml';await writePrivate(settings,'<settings xmlns="http://maven.apache.org/SETTINGS/1.0.0"><offline>true</offline><interactiveMode>false</interactiveMode></settings>');plan.historical={};for(const database of [plan.databases[0]])for(const target of [101,104]){const cwd=`${plan.runDir}/history-${database}-${target}`;await makeDir(cwd);const pom=`<project xmlns="http://maven.apache.org/POM/4.0.0"><modelVersion>4.0.0</modelVersion><groupId>local.a141</groupId><artifactId>isolated-history</artifactId><version>1</version><build><plugins><plugin><groupId>org.flywaydb</groupId><artifactId>flyway-maven-plugin</artifactId><version>11.7.2</version><configuration><url>jdbc:postgresql://127.0.0.1:54280/${database}</url><user>jdy</user><password>${password}</password><locations><location>filesystem:${plan.sourceRoot}/backend/src/main/resources/db/migration</location></locations><target>${target}</target><cleanDisabled>true</cleanDisabled></configuration><dependencies><dependency><groupId>org.flywaydb</groupId><artifactId>flyway-database-postgresql</artifactId><version>11.7.2</version></dependency><dependency><groupId>org.postgresql</groupId><artifactId>postgresql</artifactId><version>42.7.11</version></dependency></dependencies></plugin></plugins></build></project>`;const file=cwd+'/pom.xml';await writePrivate(file,pom);plan.inputPins.push({path:file,realpath:file,sha256:sha(pom)});plan.historical[`${database}:${target}`]={version:'11.7.2',executable:plan.historicalMaven,cwd,args:['-o','--settings',settings,'--global-settings',settings,`-Dmaven.repo.local=${plan.runDir}/maven-repository`,'-f','pom.xml','org.flywaydb:flyway-maven-plugin:11.7.2:migrate']};}
 await verifyCreated();active();driverEntered=true;return await runA141Driver(plan,options);
 }finally{if(!plan.nativeOwnershipEntered&&createdDirs.has(plan.runDir)){await verifyCreated();await fs.rm(plan.runDir,{recursive:true,force:false});}}
}
export async function main(argv=process.argv.slice(2)){
 check(argv.length===2,'USAGE_PLAN_AND_APPROVAL_JSON_REQUIRED');
 const controller=new AbortController();
 const interrupt=()=>controller.abort();
 process.on('SIGINT',interrupt);process.on('SIGTERM',interrupt);
 try {
  const proposal=defineA141Plan(JSON.parse(await fs.readFile(argv[0],'utf8'))),approval=JSON.parse(await fs.readFile(argv[1],'utf8'));
  const result=await executeA141(proposal,approval,{signal:controller.signal});
  process.stdout.write(JSON.stringify(result)+'\n');
  return result;
 } finally {process.removeListener('SIGINT',interrupt);process.removeListener('SIGTERM',interrupt);}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)main().catch(e=>{process.stderr.write(JSON.stringify({kind:'A141_RUN_FAILED',code:typeof e?.code==='string'&&/^[A-Z][A-Z0-9_]{1,100}$/.test(e.code)?e.code:'A141_EXECUTION_FAILED'})+'\n');process.exitCode=1;});
