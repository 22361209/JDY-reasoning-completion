import assert from 'node:assert/strict';
import test from 'node:test';
import {constants} from 'node:fs';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import * as crypto from 'node:crypto';
import {configurationJarSha256,requiredPasswordResetDefaults,assertRequiredPasswordResetProperties} from '../stage/scripts/required-properties.mjs';
const packet=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const initializerFile=packet+'/stage/scripts/future-initializer.mjs';
const source=await readFile(initializerFile,'utf8');
const oldSource=await readFile(path.resolve(packet,'../a224-real-a119-ui/stage/scripts/future-initializer.mjs'),'utf8');
const sha=value=>crypto.createHash('sha256').update(value).digest('hex');
const fakeJar='OFFLINE_FAKE_PINNED_JAR_BYTES';
const branded=new WeakMap(),randomCalls=[],admissionCalls=[];
// Dependency-only injection: no real adoption/native operation/file exists.
// The fixed fake JAR payload models the already independently pinned artifact;
// real hashes remain in use for every other byte string and all production code.
const dependencies={
 assemblyReadinessPolicy:{pgDeadlineMs:60000,redisDeadlineMs:30000,probeTimeoutMs:2000,intervalMs:250},
 createOwnedFrontend(){throw Error('OFFLINE_NATIVE_OPERATION_FORBIDDEN');},
 assertRetainedAdoption(opaque,binding){admissionCalls.push(binding);assert(branded.has(opaque),'OPAQUE_ADOPTION_REQUIRED');const view=branded.get(opaque);assert.equal(view.runId,binding.runId);assert.equal(view.resourceOwner,binding.resourceOwner);return structuredClone(view);},
 createHash(algorithm){const actual=crypto.createHash(algorithm),chunks=[];return {update(value){chunks.push(Buffer.from(value));actual.update(value);return this;},digest(format){return Buffer.concat(chunks).toString()===fakeJar?configurationJarSha256:actual.digest(format);}};},
 randomBytes(size){randomCalls.push(size);return crypto.randomBytes(size);},randomUUID:crypto.randomUUID,pbkdf2Sync:crypto.pbkdf2Sync,
};
globalThis[Symbol.for('A119_CONFIG_OFFLINE_DEPS')]=dependencies;
const injected=source
 .replace("import {assemblyReadinessPolicy} from './assembly-substrate-ready.mjs';","const {assemblyReadinessPolicy}=globalThis[Symbol.for('A119_CONFIG_OFFLINE_DEPS')];")
 .replace("import {assertRetainedAdoption} from './retained-substrate.mjs';","const {assertRetainedAdoption}=globalThis[Symbol.for('A119_CONFIG_OFFLINE_DEPS')];")
 .replace("import {createOwnedFrontend} from './helpers/owned-frontend.mjs';","const {createOwnedFrontend}=globalThis[Symbol.for('A119_CONFIG_OFFLINE_DEPS')];")
 .replace("import {createHash,randomBytes,randomUUID,pbkdf2Sync} from 'node:crypto';","const {createHash,randomBytes,randomUUID,pbkdf2Sync}=globalThis[Symbol.for('A119_CONFIG_OFFLINE_DEPS')];")
 .replace("from './required-properties.mjs'",'from '+JSON.stringify(pathToFileURL(packet+'/stage/scripts/required-properties.mjs').href))
 .replaceAll('import.meta.url',JSON.stringify(pathToFileURL(initializerFile).href));
const mod=await import('data:text/javascript;base64,'+Buffer.from(injected).toString('base64'));
const newRun='f6495bc38a034a308e77a39373bbd214',oldRun='02a626b321de4470bc8be14029a14be3',owner='a224-a119_ui-'+oldRun;
const proposal=()=>mod.defineAssemblyProposal({task:'A119_UI',runId:newRun,assemblyManifestSha256:'a'.repeat(64),externalInputsSha256:'b'.repeat(64)});
const approval=p=>({...Object.fromEntries(['task','runId','assemblyManifestSha256','externalInputsSha256','budget','originalClauses','manualOriginalClauses','claimDirectory','executionMode','operator','humanReadyClaim','sourceRunId','resourceOwner','resourceMode','retainedSubstrate','oldPrivateFiles','configurationJarSha256'].map(key=>[key,structuredClone(p[key])])),status:'APPROVED',approvalId:'offline-config-recovery',scopeDigest:sha(JSON.stringify(p)),oneRun:true,initialProvisioning:false,retainedSubstrateReuseApproved:true,newBackendCreation:true,replaceExitedBackend:true,automaticPasswordLogin:true,passwordSubmissionByTool:true,formalWrites:false,normalUiLogin:true,originalForms:true});
const publicConfigurationPlan=()=>({pg:{jdbcUrl:'jdbc:postgresql://'+owner+'-pg:5432/jdy_erp'},redis:{host:owner+'-redis',port:6379},target:{redisNamespace:'jdy:a224:'+newRun+':sessions',passwordResetRedisPrefix:'jdy:a224:{'+newRun+'-reset}'},backend:{jarSha256:configurationJarSha256}});
const gateBinding=()=>({jarSha256:configurationJarSha256,redisHost:owner+'-redis',redisPort:6379,redisKeyPrefix:'jdy:a224:{'+newRun+'-reset}'});
const render=()=>mod.renderAssemblyProperties(publicConfigurationPlan(),'OFFLINE_DUMMY_DATABASE_VALUE_43_____________');
const properties=text=>Object.fromEntries(text.trim().split('\n').map(line=>{const i=line.indexOf('=');return [line.slice(0,i),line.slice(i+1)];}));
function memoryFs(){
 const nodes=new Map(),events=[];let inode=0;
 const fail=code=>{throw Object.assign(Error(code),{code});};
 const node=(name)=>nodes.get(name)||fail('ENOENT');
 const stat=n=>({dev:17,ino:n.ino,uid:process.getuid(),nlink:1,mode:n.mode,isDirectory:()=>n.kind==='dir',isFile:()=>n.kind==='file',isSymbolicLink:()=>n.kind==='link',...n.stat});
 function dir(name){if(nodes.has(name))return;const parent=path.dirname(name);if(parent!==name)dir(parent);nodes.set(name,{kind:'dir',mode:0o700,ino:++inode});}
 function put(name,data,mode=0o600){dir(path.dirname(name));nodes.set(name,{kind:'file',mode,ino:++inode,data:Buffer.from(data)});}
 dir('/private/tmp');
 const fsIO={
  async mkdir(name,{recursive=false,mode}={}){events.push({op:'mkdir',name,recursive,mode});if(nodes.has(name)){if(recursive&&node(name).kind==='dir')return;fail('EEXIST');}if(recursive)dir(path.dirname(name));assert.equal(node(path.dirname(name)).kind,'dir');nodes.set(name,{kind:'dir',mode,ino:++inode});},
  async lstat(name){return stat(node(name));},
  async realpath(name){return node(name).realpath??name;},
  async open(name,flags,mode){events.push({op:'open',name,flags,mode});if(flags==='r'){assert.equal(node(name).kind,'dir');return {async sync(){},async close(){}};}assert.equal(flags,constants.O_CREAT|constants.O_EXCL|constants.O_WRONLY|constants.O_NOFOLLOW);assert.equal(mode,0o600);assert.equal(node(path.dirname(name)).kind,'dir');if(nodes.has(name))fail('EEXIST');put(name,'',mode);return {async writeFile(value){node(name).data=Buffer.from(value);},async sync(){},async close(){}};},
  async writeFile(name,data,{flag,mode}){events.push({op:'writeFile',name,flag,mode});assert.equal(flag,'wx');assert.equal(mode,0o600);assert.equal(node(path.dirname(name)).kind,'dir');if(nodes.has(name))fail('EEXIST');put(name,data,mode);},
  async readFile(name,encoding){const value=Buffer.from(node(name).data);return encoding?value.toString(encoding):value;},
  async copyFile(from,to,flags){events.push({op:'copyFile',from,name:to,flags});assert.equal(flags,constants.COPYFILE_EXCL);assert.equal(node(path.dirname(to)).kind,'dir');if(nodes.has(to))fail('EEXIST');put(to,node(from).data,node(from).mode);},
  async chmod(name,mode){events.push({op:'chmod',name,mode});node(name).mode=mode;},
  async unlink(name){events.push({op:'unlink',name});assert.equal(node(name).kind,'file');nodes.delete(name);}
 };
 return {fsIO,nodes,events,put};
}
async function fixture(){
 const p=proposal(),a=approval(p),plan=mod.admitAssemblyProposal(p,a),mem=memoryFs();
 const pin=(name,content,relative)=>{mem.put(name,content);return {path:name,realpath:name,sha256:content===fakeJar?configurationJarSha256:sha(content),...(relative?{relative}:{})};};
 const manifest={files:[pin(packet+'/stage/project/scripts/original-leaf.mjs','offline leaf'),pin(packet+'/stage/control/classes/FenceControl.class','offline control')]};
 const external={toolPath:'/offline/bin',docker:{socket:'unix:///offline/docker.sock',daemonId:'offline-daemon'},images:{'postgres:16':'sha256:'+'1'.repeat(64),'redis:7':'sha256:'+'2'.repeat(64),'eclipse-temurin:21-jre':'sha256:'+'3'.repeat(64)},jar:pin('/offline/backend.jar',fakeJar),frontend:[pin('/offline/index.html','offline frontend','index.html')],runtimeFiles:[pin('/offline/runtime','offline runtime')],jdk21:'/offline/java'};
 const view={resourceOwner:owner,sourceRunId:oldRun,runId:newRun,dbPassword:'x'.repeat(43),network:{name:owner+'-network',id:p.retainedSubstrate.networkId},volumes:['pg','redis'].map(role=>({role,name:owner+'-'+role})),containers:['pg','redis'].map(role=>({role,id:p.retainedSubstrate[role+'ContainerId'],name:owner+'-'+role,image:external.images[role==='pg'?'postgres:16':'redis:7'],ports:[{host:'127.0.0.1',port:p.ports[role],containerPort:role==='pg'?5432:6379}],mounts:[{volume:owner+'-'+role,target:role==='pg'?'/var/lib/postgresql/data':'/data'}],args:role==='pg'?[]:['redis-server','--appendonly','yes','--maxmemory','128mb','--maxmemory-policy','noeviction'],...(role==='pg'?{initialEnvNames:['POSTGRES_DB','POSTGRES_USER','POSTGRES_PASSWORD']}:{})})),pgReadiness:{cid:p.retainedSubstrate.pgContainerId,startedAt:p.retainedSubstrate.pgStartedAt,databaseProof:{systemIdentifier:'12345',databaseOid:'123'}},publicProof:{kind:'FAKE_TAKEOVER_TIME_SNAPSHOT'}};
 const adoption=Object.freeze({});branded.set(adoption,view);plan.outcome={sqlUnknown:false,sqlPending:false,httpUnknown:false,httpPending:0,clientUnknown:false,receiptUnknown:false,retainRequired:false};
 await mod.claimAssemblyOnce(plan,a,mem.fsIO);return {p,a,plan,manifest,external,adoption,view,...mem};
}

test('twelve added values exactly match accepted A151 and the same frozen JAR',async()=>{
 assert.equal(configurationJarSha256,'daa37ae4174339d7ea0caed281cb0b835712a68726e289554aab8499007e65f1');assert.equal(Object.keys(requiredPasswordResetDefaults).length,12);
 const a151=JSON.parse(await readFile(path.resolve(packet,'../a224-real-a151/stage/scripts/runtime-template.json'),'utf8'));
 assert.equal(a151.backend.jarSha256,configurationJarSha256);
 const reference=properties(Object.values(a151.backend.phaseConfigs)[0].expectedProperties);
 for(const [key,value]of Object.entries(requiredPasswordResetDefaults))assert.equal(String(value),reference[key],key);
 const full=render(),result=assertRequiredPasswordResetProperties(full,gateBinding());assert.equal(result.requiredFieldsVerified,17);assert.equal(result.conservativeValuesVerified,true);
 const withoutTwelve=full.split('\n').filter(line=>!Object.hasOwn(requiredPasswordResetDefaults,line.split('=')[0])).join('\n');assert.throws(()=>assertRequiredPasswordResetProperties(withoutTwelve,gateBinding()),/A119_RESET_REQUIRED_FIELDS/);
});

test('all seventeen required fields and their types, ranges, namespaces and duplicates are guarded',()=>{
 const text=render(),props=properties(text),keys=Object.keys(props).filter(k=>k.startsWith('jdy.security.password-reset.'));assert.equal(keys.length,17);
 for(const key of keys)assert.throws(()=>assertRequiredPasswordResetProperties(text.split('\n').filter(line=>!line.startsWith(key+'=')).join('\n'),gateBinding()),/A119_RESET_REQUIRED_FIELDS/);
 const mutations={'redis-connect-timeout':['0ms','-1ms','2147483648ms','1s','NaN'],'redis-read-timeout':['false','200','1e3ms'],'global-max-attempts':['0','-1','1.5','1e2','101'],'cleanup-batch-size':['501','0'],'redis-port':['65536','-1','6380'],'cleanup-initial-delay-ms':['0','-1','9007199254740992'],'redis-key-prefix':['jdy:wrong','jdy:a224:{'+oldRun+'-reset}'],'redis-host':['localhost','other-host'],'global-window':['0m','1s'],'pending-expiry':['0h'],'history-retention':['-1d']};
 for(const [name,values]of Object.entries(mutations))for(const value of values){const key='jdy.security.password-reset.'+name;const changed=text.replace(key+'='+props[key]+'\n',key+'='+value+'\n');assert.throws(()=>assertRequiredPasswordResetProperties(changed,gateBinding()),name);}
 assert.throws(()=>assertRequiredPasswordResetProperties(text+'jdy.security.password-reset.redis-port=6379\n',gateBinding()),/DUPLICATE/);
 assert.throws(()=>assertRequiredPasswordResetProperties(text+'jdy.security.password-reset.extra=1\n',gateBinding()),/REQUIRED_FIELDS/);
 assert.throws(()=>assertRequiredPasswordResetProperties(text,{...gateBinding(),jarSha256:'0'.repeat(64)}),/JAR_MISMATCH/);
});

test('pure pre-private gate rejects wrong JAR without adoption, filesystem access or random generation',async()=>{
 const p=proposal(),randomBefore=randomCalls.length,admitBefore=admissionCalls.length;
 const result=mod.assertAssemblyConfiguration(p,{jar:{sha256:configurationJarSha256}});assert.equal(result.privateAllocationStarted,false);assert.equal(result.requiredFieldsVerified,17);assert.equal(randomCalls.length,randomBefore);assert.equal(admissionCalls.length,admitBefore);
 assert.throws(()=>mod.assertAssemblyConfiguration(p,{jar:{sha256:'0'.repeat(64)}}),/JAR_MISMATCH/);
 const a=approval(p),plan=mod.admitAssemblyProposal(p,a),forbidden=new Proxy({}, {get(){throw Error('FILESYSTEM_MUST_NOT_BE_TOUCHED');}});
 await assert.rejects(mod.initializeAssemblyPrivate(plan,{jar:{sha256:'0'.repeat(64)}},{},{adoption:{},fsIO:forbidden}),/JAR_MISMATCH/);
 assert.equal(randomCalls.length,randomBefore);assert.equal(admissionCalls.length,admitBefore);
});

test('proposal and approval bind exact retained resources and forbid new substrate or DB passwords',()=>{
 const p=proposal(),a=approval(p),plan=mod.admitAssemblyProposal(p,a);assert.equal(plan.resourceOwner,owner);assert.equal(plan.sourceRunId,oldRun);assert.equal(p.status,'NOT_APPROVED');assert.equal(p.admission.approved,false);assert.equal(p.oldPrivateFiles,'RETAIN');assert.equal(plan.runId,newRun);
 for(const key of ['pgContainers','redisContainers','volumes','networks','oldPrivateFilesRemoved'])assert.equal(p.budget[key],0);
 assert.equal(p.budget.adoptedPgContainers,1);assert.equal(p.budget.adoptedRedisContainers,1);assert.equal(p.budget.adoptedVolumes,2);assert.equal(p.budget.adoptedNetworks,1);assert.equal(p.budget.backendContainers,1);assert.equal(p.budget.agentSuccessfulLogins,2);assert.equal(p.budget.agentSuccessfulLogouts,2);assert.equal(p.budget.databasePasswordGeneration,false);assert.equal(p.budget.databasePasswordReset,false);
 const changed={initialProvisioning:true,retainedSubstrateReuseApproved:false,newBackendCreation:false,replaceExitedBackend:false,resourceOwner:'other',sourceRunId:newRun,resourceMode:'PROVISION',retainedSubstrate:{...p.retainedSubstrate,networkId:'0'.repeat(64)},oldPrivateFiles:'DELETE',configurationJarSha256:'0'.repeat(64),budget:{...p.budget,pgContainers:1},operator:'human',originalForms:false};
 for(const [key,value]of Object.entries(changed)){assert.throws(()=>mod.admitAssemblyProposal(p,{...a,[key]:value}),key);const absent={...a};delete absent[key];assert.throws(()=>mod.admitAssemblyProposal(p,absent),key);}
 assert.throws(()=>mod.defineAssemblyProposal({...p,runId:oldRun}),/RECOVERY_RUN_REQUIRED/);assert.throws(()=>mod.admitAssemblyProposal({...p,resourceOwner:'other'},a),/PROPOSAL_MUTATION/);
});

test('initializer refuses unbranded or altered adoption before any private acquisition',async()=>{
 const f=await fixture(),before=f.events.length,randomBefore=randomCalls.length;
 for(const adoption of [undefined,{},structuredClone(f.adoption)])await assert.rejects(mod.initializeAssemblyPrivate(f.plan,f.external,f.manifest,{adoption,fsIO:f.fsIO}),/OPAQUE_ADOPTION_REQUIRED/);
 for(const mutate of [v=>v.dbPassword='bad',v=>v.network.id='0'.repeat(64),v=>v.resourceOwner='other',v=>v.containers[0].image='sha256:'+'9'.repeat(64),v=>v.containers[0].mounts[0].volume='foreign',v=>v.containers[0].ports[0].port=5432,v=>v.pgReadiness.startedAt='changed']){const view=structuredClone(f.view),adoption=Object.freeze({});mutate(view);branded.set(adoption,view);await assert.rejects(mod.initializeAssemblyPrivate(f.plan,f.external,f.manifest,{adoption,fsIO:f.fsIO}));}
 assert.equal(f.events.length,before);assert.equal(randomCalls.length,randomBefore);
});

test('private initialization adopts old DB credential and spec while using new actor, files and outcome identities',async()=>{
 const f=await fixture(),outcome=f.plan.outcome;const oldPrivate='/private/tmp/a224-a119_ui-'+oldRun+'/private/login-credentials.json';f.put(oldPrivate,'OFFLINE_OLD_SECRET_RETAINED');randomCalls.length=0;
 const result=await mod.initializeAssemblyPrivate(f.plan,f.external,f.manifest,{adoption:f.adoption,fsIO:f.fsIO});assert.strictEqual(result.plan,f.plan);assert.strictEqual(f.plan.outcome,outcome);assert.equal(f.plan.owner,owner);assert.equal(f.plan.privateInitialEnv.POSTGRES_PASSWORD,f.view.dbPassword);
 assert.equal(randomCalls.filter(n=>n===32).length,1,'only privateOwnerCapability uses 32 random bytes; no new DB password');assert.equal(randomCalls.filter(n=>n===24).length,2,'two original actor passwords');
 assert.deepEqual(f.plan.network,f.view.network);assert.deepEqual(f.plan.volumes,f.view.volumes);assert.deepEqual(f.plan.containers,f.view.containers);assert.equal(f.plan.pg.jdbcUrl,'jdbc:postgresql://'+owner+'-pg:5432/jdy_erp');assert.equal(f.plan.redis.host,owner+'-redis');
 assert(f.plan.backend.tmpPath.startsWith(f.plan.runDir+'/'));assert(!f.plan.backend.tmpPath.includes(oldRun));assert.equal(f.plan.target.passwordResetRedisPrefix,'jdy:a224:{'+newRun+'-reset}');
 const credentials=JSON.parse(await f.fsIO.readFile(f.plan.loginCredentialFile,'utf8'));assert.equal(credentials.actors.length,2);for(const entry of credentials.actors){assert.equal(entry.username,'r_a119_'+entry.role+'_'+newRun);assert(/^[A-Za-z0-9_-]{32}$/.test(entry.initialPassword));assert.equal(f.plan.caseActors[entry.role].roleCode,'ADMIN');const encoded=f.plan.initialActorHashes[entry.role];const raw=Buffer.from(encoded.slice('{pbkdf2-sha256-v1}'.length),'hex');assert(crypto.pbkdf2Sync(entry.initialPassword,raw.subarray(0,16),600000,32,'sha256').equals(raw.subarray(16)));}
 const config=f.plan.backend.phaseConfigs['a119-ui'];assert.equal(config.sha256,sha(config.expectedProperties));assert.equal(properties(config.expectedProperties)['spring.datasource.password'],f.view.dbPassword);assert.equal(assertRequiredPasswordResetProperties(config.expectedProperties,gateBinding()).requiredFieldsVerified,17);
 const publicRecords=[...f.nodes].filter(([name])=>name.startsWith(f.plan.claimDirectory+'/')).map(([,n])=>n.data.toString()).join('\n');assert(!publicRecords.includes(f.view.dbPassword));for(const entry of credentials.actors)assert(!publicRecords.includes(entry.initialPassword));
 assert.equal(result.created.length,2);assert(result.created.every(pin=>pin.path.startsWith(f.plan.runDir+'/')));await mod.cleanupAssemblyPrivate(result.created,f.fsIO);assert.equal((await f.fsIO.readFile(oldPrivate,'utf8')),'OFFLINE_OLD_SECRET_RETAINED');assert(f.nodes.has(f.plan.claimDirectory+'/claim.json'));assert(branded.has(f.adoption),'initializer did not consume the native adoption');
});

test('original actor SQL and password-generation algorithm remain byte-identical',()=>{
 const extract=(text,start,end)=>text.slice(text.indexOf(start),text.indexOf(end,text.indexOf(start)));
 assert.equal(extract(source,'export function actorBootstrapSql','export async function writeAssemblyNativeOwner'),extract(oldSource,'export function actorBootstrapSql','export async function writeAssemblyNativeOwner'));
 assert.equal(extract(source,' const hashes={},actors={},logins=[];',' const dbPassword='),extract(oldSource,' const hashes={},actors={},logins=[];',' const dbPassword='));
 assert(!source.includes("const dbPassword=randomBytes"));assert(!source.includes('READY_AT_MAC'));assert(source.indexOf('assertAssemblyConfiguration(plan,external);const retained=')<source.indexOf('const created=[];'));
});
