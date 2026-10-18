// OFFLINE: real preparation module and native source, pinned public build artifacts
// read-only; every private file, Docker/process operation and native journal is in
// memory. No real credentials, private run directories, JVM, Maven or API calls.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {prepareA151Historical, a151HistoricalLaunchOptions} from '../stage/scripts/helpers/a151-historical-preparation.mjs';
import {migrationNativeProfile} from '../stage/scripts/migration-native-profiles.mjs';
import {verifyInputPins} from '../stage/scripts/local-runtime.mjs';

const stage = fileURLToPath(new URL('../stage', import.meta.url));
const manifest = `${stage}/scripts/historical-cache-pins.json`;
const historyPins = JSON.parse(await fs.readFile(manifest));
const sourcePrefix = '/Users/linzhenyue/.m2/repository/';
const artifacts = historyPins.filter(pin => pin.path.startsWith(sourcePrefix));
const java = '/opt/homebrew/Cellar/openjdk@21/21.0.11/libexec/openjdk.jdk/Contents/Home/bin/java';
const maven = '/Users/linzhenyue/.m2/wrapper/dists/apache-maven-3.9.16/56ba1f9f/bin/mvn';
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const allowedSources = new Set([...historyPins.map(pin => pin.path), manifest, java]);
const sourceCache = new Map();
async function publicSource(file) {
  assert.ok(allowedSources.has(file), 'offline reads restricted to declared build artifacts');
  if (!sourceCache.has(file)) sourceCache.set(file, Promise.all([fs.readFile(file), fs.lstat(file), fs.realpath(file)]));
  return sourceCache.get(file);
}
const missing = () => Object.assign(new Error('OFFLINE_ABSENT'), {code:'ENOENT'});
const marker = 'OFFLINE_ERROR_MUST_NOT_ESCAPE';
const nativeSource = await fs.readFile(new URL('../stage/scripts/a141-native.mjs', import.meta.url), 'utf8');

function fixture(behavior = {}) {
  const runId = 'a15110190133', runDir = `/private/tmp/a151-${runId}`, database = `jdy_a151_mig_${runId}`;
  const plan = {task:'A151',mode:'restore_only',runId,runDir,sourceRoot:stage,databases:[database],historicalTargets:[107],budget:{historicalMigrationCalls:1,nativeBackupCreateCalls:0},pg:{user:'jdy',hostPort:54280,database:'postgres'},historicalMaven:maven,backend:{jdk21:java,tmpPath:`${runDir}/tmp`,port:18280,phaseConfigs:{'upgrade-current':{database},restore:{database}}},toolPath:'/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin',inputPins:[...structuredClone(historyPins),{path:manifest,realpath:manifest,sha256:'223155a1ddb2035a57b1932701ea8361dd1128e7c9a101aade980c2ba54ce58d'},{path:java,realpath:java,sha256:'04005388bac0c272ea914210ca519ce94b2f873ea3962b9874a6859f74d7f279'}],privateInitialEnv:{POSTGRES_PASSWORD:'a'.repeat(64)},admission:{source:'A151',approved:true,futureApprovalId:'OFFLINE_NOT_AUTHORITY',userCount:3,approvedUserLimit:3,backendCount:2},docker:{socket:'OFFLINE_SOCKET',daemonId:'OFFLINE_DAEMON'},images:{pg:'sha256:OFFLINE_PG'},owner:`a151-${runId}`,network:{},evidenceRoot:'/OFFLINE_EVIDENCE',commandTimeout:1000,stopTimeout:1000,sqlMaxBytes:122880};
  let ino = 1;
  const files = new Map(), created = new Map(), writes = [], directories = new Set();
  const metadata = (type, bytes = Buffer.alloc(0), mode = type === 'directory' ? 0o700 : 0o600) => ({type,bytes:Buffer.from(bytes),dev:7,ino:ino++,mode,mtimeMs:1,ctimeMs:1});
  const stat = value => ({...value,size:value.bytes.length,isFile:()=>value.type === 'file',isDirectory:()=>value.type === 'directory',isSymbolicLink:()=>value.type === 'symlink'});
  const addDirectory = file => {const value=metadata('directory'); files.set(file,value);directories.add(file);created.set(file,{dev:value.dev,ino:value.ino,directory:true});};
  addDirectory(runDir); addDirectory(plan.evidenceRoot);
  plan.evidenceIdentity={dev:files.get(plan.evidenceRoot).dev,ino:files.get(plan.evidenceRoot).ino};
  if (behavior.mvn) files.set(behavior.mvn,metadata('directory'));
  const fsIO = {
    async lstat(file) {
      if (files.has(file)) return stat(files.get(file));
      if (!allowedSources.has(file)) throw missing();
      const [,value] = await publicSource(file);
      return file === behavior.sourceSymlink ? {...value,isFile:()=>true,isSymbolicLink:()=>true} : value;
    },
    async realpath(file) {if(files.has(file))return file;if(!allowedSources.has(file))throw missing();return (await publicSource(file))[2];},
    async readFile(file, encoding) {
      let bytes;
      if (files.has(file)) bytes=files.get(file).bytes;
      else {if(!allowedSources.has(file))throw missing();bytes=(await publicSource(file))[0];}
      if (file === behavior.corruptSource) bytes=Buffer.from('OFFLINE_CORRUPT_SOURCE');
      return encoding ? bytes.toString(encoding) : Buffer.from(bytes);
    },
    async writeFile(file, bytes) {files.set(file,metadata('file',bytes));}
  };
  const create = async file => {assert.ok(!files.has(file));addDirectory(file);};
  const write = async (file, bytes) => {
    if (behavior.writeFailure) throw new Error(marker);
    assert.ok(!files.has(file));writes.push(file);
    files.set(file,metadata('file',behavior.corruptCopy && file.startsWith(`${runDir}/maven-repository/`) ? 'OFFLINE_CORRUPT_COPY' : bytes));
    if(!behavior.untrackedWrite)created.set(file,{dev:7,ino:files.get(file).ino,directory:false,sha256:digest(bytes)});
  };
  const prepare = () => prepareA151Historical(plan,{create,write,created,fsIO});
  const spec = () => plan.historical?.[`${database}:107`];
  return {plan,runDir,database,files,created,writes,directories,fsIO,prepare,spec,behavior};
}

test('preparation writes only 36 verified copies plus private offline settings/POM and 38 pins',async()=>{
  const h=fixture(), before=h.plan.inputPins.length;
  const receipt=await h.prepare();
  assert.deepEqual(receipt,{kind:'A151_HISTORICAL_PREPARED',target:107,copiedArtifacts:36,privatePins:38,offline:true});
  assert.equal(h.writes.length,38);assert.equal(h.plan.inputPins.length-before,38);
  for(const pin of h.plan.inputPins.slice(before)){assert.equal(digest(h.files.get(pin.path).bytes),pin.sha256);assert.equal(h.files.get(pin.path).mode,0o600);assert.ok(h.created.has(pin.path));}
  const pom=h.files.get(`${h.spec().cwd}/pom.xml`).bytes.toString();
  assert.ok(pom.includes('<target>107</target>')&&pom.includes('<cleanDisabled>true</cleanDisabled>')&&pom.includes('filesystem:'+stage+'/backend/src/main/resources/db/migration'));
  assert.ok(pom.includes('<password>'+'a'.repeat(64)+'</password>'));
  assert.equal(h.spec().args[0],'-o');assert.equal(h.spec().args[2],h.spec().args[4]);
  assert.equal(JSON.stringify(receipt).includes('a'.repeat(64)),false);
});

test('wrong task/database/target and missing/extra cache pins fail before any private write',async()=>{
  for(const change of [p=>p.task='A147',p=>p.databases=['foreign'],p=>p.historicalTargets=[106],p=>p.inputPins=p.inputPins.filter(x=>x.path!==artifacts[0].path),p=>p.inputPins.push({path:sourcePrefix+'foreign/1/x.jar',realpath:sourcePrefix+'foreign/1/x.jar',sha256:'f'.repeat(64)})]){
    const h=fixture();change(h.plan);await assert.rejects(h.prepare(),e=>/^A151_HISTORY_/.test(e.code));assert.equal(h.writes.length,0);
  }
});

test('changed source bytes, source symlink and damaged copied bytes cannot establish a historical spec',async()=>{
  for(const behavior of [{corruptSource:artifacts[0].path},{sourceSymlink:artifacts[0].path},{corruptCopy:true}]){
    const h=fixture(behavior);await assert.rejects(h.prepare(),e=>['A151_HISTORY_FILE_DRIFT','A151_HISTORY_REGULAR_FILE'].includes(e.code));assert.equal(h.plan.historical,undefined);
  }
});

test('untracked or failed guarded writes refuse; underlying error text never escapes',async()=>{
  const untracked=fixture({untrackedWrite:true});await assert.rejects(untracked.prepare(),{code:'A151_HISTORY_UNTRACKED_WRITE'});
  const failed=fixture({writeFailure:true});await assert.rejects(failed.prepare(),e=>e.code==='A151_HISTORICAL_PREPARATION_FAILED'&&!String(e.stack).includes(marker));
  await assert.rejects(failed.prepare(),{code:'A151_HISTORY_SINGLE_PREPARATION'});
});

test('successful preparation is one-use and refuses concurrent preparation',async()=>{
  const h=fixture(), first=h.prepare();await assert.rejects(h.prepare(),{code:'A151_HISTORY_SINGLE_PREPARATION'});await first;await assert.rejects(h.prepare(),{code:'A151_HISTORY_SINGLE_PREPARATION'});
});

test('ancestor .mvn rejects before preparation and any new local/ancestor .mvn rejects launch',async()=>{
  const before=fixture({mvn:'/private/.mvn'});await assert.rejects(before.prepare(),{code:'A151_HISTORY_MVN_DIRECTORY_REFUSED'});assert.equal(before.writes.length,0);
  for(const location of ['cwd','/private/tmp/.mvn','/.mvn']){
    const h=fixture();await h.prepare();h.files.set(location==='cwd'?h.spec().cwd+'/.mvn':location,{type:'symlink',bytes:Buffer.alloc(0),dev:7,ino:99,mode:0o700,mtimeMs:1,ctimeMs:1});
    await assert.rejects(a151HistoricalLaunchOptions(h.plan,h.spec(),{fsIO:h.fsIO}),{code:'A151_HISTORY_MVN_DIRECTORY_REFUSED'});
  }
});

test('launch accepts only exact spec/private pins and returns seven explicitly scoped environment variables',async()=>{
  const h=fixture();await h.prepare();const options=await a151HistoricalLaunchOptions(h.plan,h.spec(),{fsIO:h.fsIO});
  assert.deepEqual(Object.keys(options).sort(),['cwd','env']);
  assert.deepEqual(Object.keys(options.env).sort(),['HOME','JAVA_HOME','LANG','MAVEN_BASEDIR','MAVEN_OPTS','MAVEN_SKIP_RC','PATH']);
  assert.equal(options.env.MAVEN_SKIP_RC,'1');assert.equal(options.env.MAVEN_BASEDIR,h.spec().cwd);assert.equal(options.env.HOME,h.runDir);assert.equal(options.env.MAVEN_OPTS,`-Djava.io.tmpdir=${h.runDir}/tmp`);
  const good=structuredClone(h.spec());h.spec().args.push('-Dforeign=true');await assert.rejects(a151HistoricalLaunchOptions(h.plan,h.spec(),{fsIO:h.fsIO}),{code:'A151_HISTORY_SPEC_CHANGED'});
  h.plan.historical[`${h.database}:107`]=good;h.plan.inputPins=h.plan.inputPins.filter(p=>p.path!==h.runDir+'/maven-settings.xml');
  await assert.rejects(a151HistoricalLaunchOptions(h.plan,h.spec(),{fsIO:h.fsIO}),{code:'A151_HISTORY_PRIVATE_PIN_MISSING'});
});

async function nativeFixture(behavior={}) {
  const h=fixture();await h.prepare();
  const events=[], pg={role:'pg',id:'1'.repeat(64),image:h.plan.images.pg,running:true,paused:false,startedAt:'2026-10-19T01:00:00Z',mounts:[{name:h.plan.owner+'-pg',target:'/var/lib/postgresql/data',type:'volume',rw:true}]};
  let databaseExists=false;
  const dbIdentity={name:h.database,owner:'jdy',oid:'7',system_identifier:'123'};
  const runtime={state:{network:{id:'OFFLINE_NETWORK'},containers:[pg],volumes:[],unknown:false,pending:[],cleanupComplete:false},async provision(){},async drainClients(){},async cleanup(){throw new Error('OFFLINE_CLEANUP_NOT_EXPECTED');}};
  const phases={evidence:()=>({current:null,pending:null,unknown:false})};
  const ok=(out='')=>({closed:true,timedOut:false,code:0,out,err:''});
  const child={a224Closed:false,exitCode:0};
  const io={
    async command(exe,args,opts={}){
      if(args.includes('info'))return ok(h.plan.docker.daemonId);
      if(args.includes('inspect'))return ok(JSON.stringify(pg));
      if(args.includes('pg_controldata'))return ok('Database system identifier: 123\n');
      if(opts.stdin?.includes('server_version_num'))return ok(JSON.stringify({database:'postgres',user:'jdy',server_port:5432,server_version_num:160000,system_identifier:'123'}));
      if(opts.stdin?.startsWith('CREATE DATABASE'))databaseExists=true;
      return ok();
    },
    async fixedPortEmpty(){return true;},assertContainersSync(){},
    async launch(executable,args,options){events.push({kind:'launch',executable,args,options});if(behavior.launchFailure)throw Error(marker);return child;},
    async captureHost(){if(behavior.captureFailure)throw Error(marker);return {pid:42,pgid:42,start:'OFFLINE_START',executable:java,cwd:h.spec().cwd,port:0};},
    async waitChildClose(){if(behavior.timeout)return false;child.a224Closed=true;return true;},
    async groupEmpty(){events.push({kind:'group-empty'});return true;},
    async signalExact(){events.push({kind:'signal-exact'});throw Object.assign(Error('SIGNAL_IDENTITY_CHANGED'),{code:'SIGNAL_IDENTITY_CHANGED'});}
  };
  const mockExec=(exe,args,opts={})=>{
    if(exe==='/usr/sbin/lsof')throw Object.assign(Error('OFFLINE_NO_LISTENER'),{status:1});
    if(args.includes('info'))return h.plan.docker.daemonId;
    if(opts.input?.includes('d.oid::text'))return databaseExists?JSON.stringify(dbIdentity):'';
    if(opts.input?.startsWith('SELECT count(*)'))return '0';
    throw Error('UNEXPECTED_OFFLINE_COMMAND');
  };
  const checkedPins=async(pins,fsIO)=>{events.push({kind:'pins',privateCount:pins.filter(p=>p.path.startsWith(h.runDir+'/')).length});return verifyInputPins(pins,fsIO);};
  const deps={
    './a141-seed-admin.mjs':{initializeOwnedSeedAdmin(){throw Error('UNEXPECTED_INITIALIZER');}},
    './migration-native-profiles.mjs':{migrationNativeProfile},
    './helpers/a151-historical-preparation.mjs':{a151HistoricalLaunchOptions:async(...args)=>{events.push({kind:'options'});return a151HistoricalLaunchOptions(...args);}},
    './local-runtime.mjs':{createRuntime:()=>runtime,concreteNativeIO:()=>io,createBackendContainerPhases:()=>phases,verifyInputPins:checkedPins,privateAtomicJournal:()=>async row=>events.push({kind:'journal',state:row.kind}),parseDockerInspect:JSON.parse,exactContainerIdentity:(a,b)=>a.id===b.id},
    'node:child_process':{execFileSync:mockExec},'node:fs/promises':h.fsIO,'node:crypto':{createHash}
  };
  const context=vm.createContext({Buffer,setTimeout,clearTimeout});
  const module=new vm.SourceTextModule(nativeSource,{context,identifier:fileURLToPath(new URL('../stage/scripts/a141-native.mjs',import.meta.url))});
  await module.link(name=>{assert.ok(Object.hasOwn(deps,name),name);const exports=deps[name];return new vm.SyntheticModule(Object.keys(exports),function(){for(const[key,value]of Object.entries(exports))this.setExport(key,value);},{context});});
  await module.evaluate();
  const native=module.namespace.createA141Native(h.plan,{mockExec,fsIO:h.fsIO});
  await native.provision();await native.createDatabase(h.database);
  h.files.set(h.spec().cwd+'/backend.log',{type:'file',bytes:Buffer.from('OFFLINE '+h.plan.privateInitialEnv.POSTGRES_PASSWORD),mode:0o600,dev:7,ino:200,mtimeMs:1,ctimeMs:1});
  return {...h,native,events};
}

test('real native source validates launch options then all private pins before one synthetic launch and exact group closure',async()=>{
  const h=await nativeFixture();const log=await h.native.historicalMigrate(h.database,107);
  const index=h.events.findIndex(e=>e.kind==='options');assert.equal(h.events[index+1].kind,'pins');assert.equal(h.events[index+1].privateCount,38);
  const launches=h.events.filter(e=>e.kind==='launch');assert.equal(launches.length,1);assert.equal(launches[0].options.env.MAVEN_SKIP_RC,'1');assert.equal(launches[0].options.cwd,h.spec().cwd);
  assert.ok(h.events.some(e=>e.kind==='group-empty'));assert.equal(h.native.processesClosed(),true);assert.ok(log.includes('[REDACTED]'));assert.equal(log.includes('a'.repeat(64)),false);
  await assert.rejects(h.native.historicalMigrate(h.database,107),{code:'HISTORICAL_TARGET_SCOPE'});
});

test('native blocks modified private settings and newly introduced .mvn before any launch',async()=>{
  for(const kind of ['settings','mvn']){
    const h=await nativeFixture();
    if(kind==='settings')h.files.get(h.runDir+'/maven-settings.xml').bytes=Buffer.from('OFFLINE_DRIFT');
    else h.files.set('/private/tmp/.mvn',{type:'directory',bytes:Buffer.alloc(0),dev:7,ino:210,mode:0o700,mtimeMs:1,ctimeMs:1});
    await assert.rejects(h.native.historicalMigrate(h.database,107),e=>['INPUT_SHA_CHANGED','A151_HISTORY_MVN_DIRECTORY_REFUSED'].includes(e.code));
    assert.equal(h.events.filter(e=>e.kind==='launch').length,0);
  }
});

test('native failed launch/capture keeps unknown and retains without broad signaling',async()=>{
  for(const behavior of [{launchFailure:true},{captureFailure:true}]){
    const h=await nativeFixture(behavior);await assert.rejects(h.native.historicalMigrate(h.database,107));assert.equal(h.native.evidence().unknown,true);
    const close=await h.native.closeNative({retainData:true});assert.equal(close.retainData,true);assert.equal(h.events.filter(e=>e.kind==='signal-exact').length,0);
  }
});

test('native timeout keeps exact signal identity refusal and retains instead of weakening cleanup',async()=>{
  const h=await nativeFixture({timeout:true});await assert.rejects(h.native.historicalMigrate(h.database,107),{code:'CLI_TIMEOUT'});
  const close=await h.native.closeNative({retainData:true});assert.equal(close.retainData,true);assert.equal(h.native.evidence().unknown,true);assert.equal(h.events.filter(e=>e.kind==='signal-exact').length,1);assert.ok(close.errors.length>0);
});
