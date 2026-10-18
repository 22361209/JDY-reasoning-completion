import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import {constants} from 'node:fs';
import {createHash} from 'node:crypto';
import {types} from 'node:util';
import {dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {EventEmitter} from 'node:events';
const root='/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository',tool=root+'/tools/a224-a119-postfailure-state';
const runnerPath=tool+'/stage/scripts/postfailure-state-diagnostic.mjs',contractPath=tool+'/stage/scripts/postfailure-state-sql.mjs';
const [runnerSource,contractSource,originalRunner]=await Promise.all([runnerPath,contractPath,root+'/tools/a224-a119-oid-contract/catalog-diagnostic-r2/catalog-diagnostic-runner.mjs'].map(p=>readFile(p,'utf8')));
const sha=x=>createHash('sha256').update(x).digest('hex'),plain=x=>JSON.parse(JSON.stringify(x));
const SECRET='FAKE_ENV_AND_UNKNOWN_VALUES_MUST_NOT_LEAVE_PRIVATE_COMPARISON';
function minimalRaw(m){const build=s=>Object.hasOwn(s,'const')?s.const:s.type==='boolean'?false:s.type==='integer'?s.minimum:Object.fromEntries(Object.entries(s.properties).map(([k,v])=>[k,build(v)]));return build(m.sql.postfailureStateInputSchema);}
async function load(){
 const context=vm.createContext({Buffer,Date,setTimeout,clearTimeout,AbortController,process:{getuid:()=>501,execPath:'/opt/homebrew/Cellar/node/26.5.1/bin/node',argv:[]}});
 const synthetic=entries=>new vm.SyntheticModule(Object.keys(entries),function(){for(const[k,v]of Object.entries(entries))this.setExport(k,v);},{context});
 const contract=new vm.SourceTextModule(contractSource,{context,identifier:contractPath});await contract.link(spec=>{assert.ok(['node:util','node:crypto'].includes(spec));return synthetic(spec==='node:util'?{types}:{createHash});});await contract.evaluate();
 const mod=new vm.SourceTextModule(runnerSource+'\nexport const testOnly={command,containerIdentity,projectRedisKeyspace,PATHS,ROOT,RUN,NODE,DOCKER,DAEMON,OWNER,RESOURCES,NETWORK,REQUESTS,VERSION_FORMAT};',{context,identifier:runnerPath});
 const deps={'node:crypto':synthetic({createHash}),'node:fs':synthetic({constants}),'node:fs/promises':synthetic({}),'node:path':synthetic({dirname,resolve}),'node:url':synthetic({fileURLToPath}),'node:child_process':synthetic({spawn(){throw Error('LIVE_PROCESS_FORBIDDEN');}}),'./postfailure-state-sql.mjs':contract};
 await mod.link(spec=>{assert.ok(deps[spec]);return deps[spec];});await mod.evaluate();return {api:mod.namespace,t:mod.namespace.testOnly,sql:contract.namespace,context};
}
function memoryFS(m,{statementDrift=false}={}){
 const files=new Map(),events=[];let next=10;
 const put=(path,data,mode=0o100644)=>files.set(path,{data:Buffer.from(data),mode,ino:next++});
 for(const[path,data]of [[runnerPath,runnerSource],[contractPath,contractSource],[m.t.NODE,'fake-node'],[m.t.DOCKER,'fake-docker']])put(path,data);
 const pin=path=>({path,sha256:sha(files.get(path).data),bytes:files.get(path).data.length});
 const freeze={contractVersion:1,task:'A119_POSTFAILURE_STATE_CONTRACT',runId:m.t.RUN,mode:'READ_ONLY_POSTFAILURE_STATE_DIAGNOSTIC',statementSha256:statementDrift?'0'.repeat(64):m.sql.postfailureStateSqlSha256,sources:[runnerPath,contractPath].map(pin),tools:[m.t.NODE,m.t.DOCKER].map(pin)};
 const bytes=JSON.stringify(freeze);put(m.t.PATHS.freeze,bytes);put(m.t.PATHS.review,JSON.stringify({contractVersion:1,decision:'APPROVED',freezeSha256:sha(bytes),openP1:0,openP2:0}));
 const stat=path=>{const x=files.get(path);if(!x){assert.ok([dirname(m.t.PATHS.claim),dirname(m.t.PATHS.freeze)].includes(path));return {dev:1,ino:1,uid:501,mode:0o40755,isDirectory:()=>true,isSymbolicLink:()=>false};}return {dev:1,ino:x.ino,uid:501,mode:x.mode,nlink:1,size:x.data.length,mtimeMs:1,ctimeMs:1,isFile:()=>true,isSymbolicLink:()=>false};};
 const fsIO={async lstat(path){events.push('stat:'+path);return stat(path);},async realpath(path){return path;},async open(path,flags,mode){assert.ok(flags&constants.O_NOFOLLOW);if(flags&constants.O_EXCL){assert.ok(!files.has(path));put(path,'',0o100000|mode);events.push('create:'+path);}else assert.ok(files.has(path)||path===dirname(m.t.PATHS.claim));return {async stat(){return stat(path);},async readFile(){return Buffer.from(files.get(path).data);},async writeFile(text){files.get(path).data=Buffer.from(text);events.push('write:'+path);},async sync(){events.push('sync:'+path);},async close(){events.push('close:'+path);}};}};
 return {files,events,fsIO};
}
function child(onInput){const c=new EventEmitter();c.stdout=new EventEmitter();c.stderr=new EventEmitter();c.stdin=new EventEmitter();c.kills=[];c.stdin.end=input=>queueMicrotask(()=>onInput(c,input));for(const s of [c.stdin,c.stdout,c.stderr])s.destroy=()=>{};c.kill=sig=>{c.kills.push(sig);queueMicrotask(()=>{c.emit('exit',null,sig);c.emit('close',null,sig);});return true;};c.unref=()=>{};return c;}
function completed(c,out='',err='',code=0){if(out)c.stdout.emit('data',Buffer.from(out));if(err)c.stderr.emit('data',Buffer.from(err));c.emit('exit',code,null);c.emit('close',code,null);}
function volume(m,role){return {name:m.t.OWNER+'-'+role,owner:m.t.OWNER,created:'2026-10-18T19:33:31Z',driver:'local',scope:'local',mountpoint:'/var/lib/docker/volumes/'+m.t.OWNER+'-'+role+'/_data',options:null};}
function container(m,role){const r=m.t.RESOURCES[role],binding={[r.port+'/tcp']:[{HostIp:'127.0.0.1',HostPort:r.hostPort}]};return {id:r.id,image:r.image,name:'/'+m.t.OWNER+'-'+role,owner:m.t.OWNER,startedAt:r.startedAt,running:true,paused:false,restarting:false,dead:false,oomKilled:false,networkMode:m.t.NETWORK,networkCount:1,networkId:m.t.NETWORK,networkIp:role==='pg'?'172.30.0.2':'172.30.0.3',ports:binding,bindings:plain(binding),mounts:[{type:'volume',name:m.t.OWNER+'-'+role,source:volume(m,role).mountpoint,destination:r.target,rw:true}]};}
function network(m){return {id:m.t.NETWORK,name:m.t.OWNER+'-network',owner:m.t.OWNER,created:'2026-10-18T19:33:31.123Z',driver:'bridge',scope:'local',internal:false,ipv6:false,attachable:false,ingress:false,members:{[m.t.RESOURCES.pg.id]:{Name:'private endpoint metadata'},[m.t.RESOURCES.redis.id]:{Name:'private endpoint metadata'}}};}
function fakeDocker(m,mem,{mutate=()=>{},sqlRaw,redisText='# Keyspace\r\n',abortPhase,controller,sqlStderr='',sqlCode=0}={}){
 const calls=[],children=[];
 const spawnImpl=(exe,args,options)=>{
  assert.equal(exe,m.t.DOCKER);assert.equal(args[0],'--host');assert.equal(args[1],'unix:///Users/linzhenyue/.docker/run/docker.sock');assert.equal(options.detached,false);assert.deepEqual(Object.keys(options.env).sort(),['HOME','LANG','LC_ALL','PATH','TMPDIR']);
  assert(mem.events.includes('sync:'+m.t.PATHS.claim));assert(mem.events.includes('sync:'+dirname(m.t.PATHS.claim)));
  const request=m.t.REQUESTS[calls.length];assert(request);assert.deepEqual(plain(args.slice(2)),plain(request.args));calls.push({phase:request.phase,args:plain(args)});
  const c=child((current,input)=>{
   assert.equal(input,request.stdin??'');const phase=request.phase;if(phase===abortPhase){controller.abort();return;}
   if(phase==='SQL'){const raw=plain(sqlRaw);mutate(phase,raw);return completed(current,JSON.stringify(raw),sqlStderr,sqlCode);}
   if(phase==='REDIS_KEYSPACE')return completed(current,redisText);
   const part=phase.replace(/^(BEFORE|AFTER)_/,'');let value;
   if(part==='DAEMON'||part==='DAEMON_END')value=m.t.DAEMON;
   else if(part==='VERSION')value={version:'29.5.3',gitCommit:'285b471',apiVersion:'1.54',os:'linux',arch:'arm64'};
   else if(part==='BACKEND_ABSENCE')value=[{id:m.t.RESOURCES.pg.id,name:m.t.OWNER+'-pg'},{id:m.t.RESOURCES.redis.id,name:m.t.OWNER+'-redis'},{id:'a'.repeat(64),name:'unrelated-retained-resource'}];
   else if(part==='CONTAINER_SET')value=[m.t.RESOURCES.pg.id,m.t.RESOURCES.redis.id];
   else if(part==='NETWORK_SET')value=[m.t.NETWORK];
   else if(part==='VOLUME_SET')value=[m.t.OWNER+'-pg',m.t.OWNER+'-redis'];
   else if(part==='NETWORK')value=network(m);
   else if(part.endsWith('_VOLUME'))value=volume(m,part==='PG_VOLUME'?'pg':'redis');
   else value=container(m,part==='PG'?'pg':'redis');
   mutate(phase,value);completed(current,part.endsWith('_SET')||part==='BACKEND_ABSENCE'?value.map(v=>JSON.stringify(v)).join('\n')+'\n':JSON.stringify(value));
  });children.push(c);return c;
 };return {spawnImpl,calls,children};
}
async function fixture(fsOptions={},dockerOptions={}){const m=await load(),mem=memoryFS(m,fsOptions),raw=minimalRaw(m),docker=fakeDocker(m,mem,{sqlRaw:raw,...dockerOptions});return {...m,...mem,...docker};}
const run=f=>f.api.executePostfailureStateDiagnostic({fsIO:f.fsIO,spawnImpl:f.spawnImpl});

test('fixed 26-command read-only plan uses pinned real projector; unexpected SQL state and Redis counts never authorize cleanup',async()=>{
 for(const[start,end]of [['async function stableRead','async function writeNew'],['async function writeNew','function parse'],['async function command','const INSPECT=']]){const old=originalRunner.slice(originalRunner.indexOf(start),originalRunner.indexOf(end,originalRunner.indexOf(start))),newEnd=end==='const INSPECT='?'// Only selected identity metadata':end;assert.equal(runnerSource.slice(runnerSource.indexOf(start),runnerSource.indexOf(newEnd,runnerSource.indexOf(start))),old);}
 const f=await fixture({}, {redisText:'# Keyspace\r\ndb0:keys=2,expires=1,avg_ttl=1000\r\ndb3:keys=4,expires=0,avg_ttl=0\r\n'}),r=await run(f);
 assert.equal(r.ok,true);assert.equal(r.commands.length,26);assert(r.commands.every(c=>c.closed&&c.exitObserved&&c.exitCode===0&&c.stderrBytes===0));assert.equal(r.projection.classification,'UNEXPECTED_STATE');assert.equal(r.cleanupAuthorized,false);assert.equal(r.projection.cleanupAuthorized,false);assert.equal(r.projection.seedOnlyAcceptance,false);assert.equal(r.redis.totalKeys,6);assert.equal(r.redis.classification,'KEYS_PRESENT_OWNERSHIP_UNKNOWN');assert.equal(r.redis.keyOwnershipProven,false);
 assert.equal(r.currentObservationContinuityVerified,true);assert.equal(r.originalCreationContinuityClaimed,false);assert.equal(r.ownerResourceSet.verified,true);assert(Object.values(r.limitations).every(v=>v===false));assert.equal(r.resourcesCreated,0);assert.equal(r.cleanupAttempted,false);assert.equal(r.acceptanceRequires,'CLOSED_ROOT_LAUNCHER_EXIT_ZERO');assert.equal(r.claimDurable,true);
 assert.equal(f.calls.filter(c=>c.phase==='SQL').length,1);assert.equal(f.calls.filter(c=>c.phase==='REDIS_KEYSPACE').length,1);assert(f.calls.find(c=>c.phase==='SQL').args.includes('PGPASSFILE=/dev/null/a224-no-password-file'));assert(f.calls.find(c=>c.phase==='SQL').args.includes('-w'));assert(f.t.VERSION_FORMAT.includes('.Server.APIVersion'));
 const publicText=JSON.stringify(r);for(const x of [SECRET,'172.30.0.','private endpoint metadata','/var/lib/docker/volumes/'])assert(!publicText.includes(x));
});
test('extra owner backend or resource identity drift prevents SQL; after-only observation drift prevents diagnostic acceptance',async()=>{
 for(const[phase,change,code]of [
  ['BEFORE_BACKEND_ABSENCE',v=>v.push({id:'fe02759e85ffbd120bac76faca51fb23c5a691077593cb6f198921b54fd72228',name:'detached-unlabelled-backend'}),'DIAGNOSTIC_BACKEND_STILL_PRESENT'],
  ['BEFORE_BACKEND_ABSENCE',v=>v.push({id:'b'.repeat(64),name:'a224-a119_ui-02a626b321de4470bc8be14029a14be3-a119-ui'}),'DIAGNOSTIC_BACKEND_STILL_PRESENT'],
  ['BEFORE_CONTAINER_SET',v=>v.push('0'.repeat(64)),'DIAGNOSTIC_OWNER_RESOURCE_SET'],
  ['BEFORE_REDIS',v=>{v.startedAt='2026-10-19T00:00:00Z';},'DIAGNOSTIC_CONTAINER_IDENTITY'],
  ['BEFORE_PG',v=>{v.mounts[0].source='/unrelated';},'DIAGNOSTIC_MOUNT_IDENTITY'],
  ['AFTER_PG',v=>{v.networkIp='172.30.0.9';},'DIAGNOSTIC_RESOURCE_OBSERVATION_DRIFT'],
  ['AFTER_NETWORK',v=>{v.created='2026-10-18T19:33:31.456Z';},'DIAGNOSTIC_RESOURCE_OBSERVATION_DRIFT']
 ]){const f=await fixture({}, {mutate(p,v){if(p===phase)change(v);}}),r=await run(f);assert.equal(r.ok,false);assert.equal(r.code,code);assert.equal(r.projection,null);assert.equal(r.cleanupAuthorized,false);assert.equal(f.calls.filter(c=>c.phase==='SQL').length,phase.startsWith('BEFORE')?0:1);}
});
test('SQL failure or stderr and invalid Redis/schema values produce bounded failure without leaking private content or retrying',async()=>{
 for(const opts of [{sqlStderr:'ERROR:  42601\n',sqlCode:1},{sqlStderr:SECRET},{sqlStderr:' \n'},{redisText:'# Keyspace\r\n'+SECRET+'\r\n'},{mutate(p,v){if(p==='SQL')v.unknown=SECRET;}}]){
  const f=await fixture({},opts),r=await run(f);assert.equal(r.ok,false);assert.equal(r.cleanupAuthorized,false);assert(!JSON.stringify(r).includes(SECRET));assert.equal(f.calls.filter(c=>c.phase==='SQL').length,1);assert.equal(f.calls.filter(c=>c.phase==='REDIS_KEYSPACE').length,opts.sqlStderr?0:1);if(opts.sqlCode)assert.deepEqual(plain(r.commands.at(-1).sqlStates),['42601']);
 }
});
test('cancellation while Redis child runs remains sticky, closes exact child and stops later guards',async()=>{
 const controller=new AbortController(),f=await fixture({}, {abortPhase:'REDIS_KEYSPACE',controller}),r=await f.api.executePostfailureStateDiagnostic({fsIO:f.fsIO,spawnImpl:f.spawnImpl,signal:controller.signal});
 assert.equal(r.ok,false);assert.equal(r.code,'DIAGNOSTIC_CANCELLED');assert.equal(r.cancelled,true);assert.equal(r.commands.length,14);assert.equal(r.commands.at(-1).closed,true);assert.equal(r.projection,null);assert.deepEqual(f.children.at(-1).kills,['SIGTERM']);assert(f.children.slice(0,-1).every(c=>c.kills.length===0));
});
test('publication cancellation rejects the terminal result even when immutable disk candidate was already serialized',async()=>{
 const controller=new AbortController(),f=await fixture(),original=f.fsIO.open;
 f.fsIO.open=async(path,...args)=>{const fd=await original(path,...args);if(path===f.t.PATHS.result){const sync=fd.sync;fd.sync=async()=>{controller.abort();return sync();};}return fd;};
 const r=await f.api.executePostfailureStateDiagnostic({fsIO:f.fsIO,spawnImpl:f.spawnImpl,signal:controller.signal});assert.equal(r.ok,false);assert.equal(r.cancelled,true);assert.equal(r.code,'DIAGNOSTIC_CANCELLED');const candidate=JSON.parse(f.files.get(f.t.PATHS.result).data);assert.equal(candidate.ok,true);assert.equal(candidate.acceptanceRequires,'CLOSED_ROOT_LAUNCHER_EXIT_ZERO');assert.equal(r.cleanupAuthorized,false);
});
test('changed freeze stops before claim; identity getters and arbitrary thrown error properties are never read',async()=>{
 const f=await fixture({statementDrift:true}),r=await run(f);assert.equal(r.code,'DIAGNOSTIC_FREEZE_SCOPE');assert.equal(r.claimConsumed,false);assert.equal(f.calls.length,0);
 let reads=0;const raw=container(f,'pg');Object.defineProperty(raw,'owner',{enumerable:true,get(){reads++;throw Error(SECRET);}});assert.throws(()=>f.t.containerIdentity(raw,'pg',volume(f,'pg')));assert.equal(reads,0);
 const g=await fixture(),unknown={};for(const key of ['message','code','stack'])Object.defineProperty(unknown,key,{get(){reads++;throw Error(SECRET);}});const failed=await g.api.executePostfailureStateDiagnostic({fsIO:g.fsIO,spawnImpl(){throw unknown;}});assert.equal(failed.ok,false);assert.equal(reads,0);assert(!JSON.stringify(failed).includes(SECRET));assert.equal(failed.commands.length,1);
});
