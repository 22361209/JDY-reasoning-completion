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
const root='/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository',tool=root+'/tools/a224-a119-archive-order';
const runnerPath=tool+'/stage/scripts/backend-inspect-diagnostic.mjs',contractPath=tool+'/stage/scripts/backend-inspect-contract.mjs';
const [runnerSource,contractSource,originalRunner]=await Promise.all([runnerPath,contractPath,root+'/tools/a224-a119-oid-contract/catalog-diagnostic-r2/catalog-diagnostic-runner.mjs'].map(p=>readFile(p,'utf8')));
const sha=x=>createHash('sha256').update(x).digest('hex'),plain=x=>JSON.parse(JSON.stringify(x));
const SECRET='FAKE_ENV_AND_UNKNOWN_VALUES_MUST_NOT_LEAVE_PRIVATE_COMPARISON';
async function load(){
 const context=vm.createContext({Buffer,Date,setTimeout,clearTimeout,AbortController,process:{getuid:()=>501,execPath:'/opt/homebrew/Cellar/node/26.5.1/bin/node',argv:[]}});
 const synthetic=entries=>new vm.SyntheticModule(Object.keys(entries),function(){for(const[k,v]of Object.entries(entries))this.setExport(k,v);},{context});
 const contract=new vm.SourceTextModule(contractSource,{context,identifier:contractPath});await contract.link(spec=>{assert.equal(spec,'node:util');return synthetic({types});});await contract.evaluate();
 const mod=new vm.SourceTextModule(runnerSource+'\nexport const testOnly={command,inspectIdentity,PATHS,ROOT,RUN,NODE,DOCKER,DAEMON,CID,IMAGE,OWNER,OLD,START,FINISH,NETWORK,REQUESTS,VERSION_FORMAT};',{context,identifier:runnerPath});
 const deps={'node:crypto':synthetic({createHash}),'node:fs':synthetic({constants}),'node:fs/promises':synthetic({}),'node:path':synthetic({dirname,resolve}),'node:url':synthetic({fileURLToPath}),'node:child_process':synthetic({spawn(){throw Error('LIVE_PROCESS_FORBIDDEN');}}),'./backend-inspect-contract.mjs':contract};
 await mod.link(spec=>{assert.ok(deps[spec]);return deps[spec];});await mod.evaluate();return {api:mod.namespace,t:mod.namespace.testOnly};
}
function memoryFS(m,{requestDrift=false}={}){
 const files=new Map(),events=[];let next=10;
 const put=(path,data,mode=0o100644)=>files.set(path,{data:Buffer.from(data),mode,ino:next++});
 for(const[path,data]of [[runnerPath,runnerSource],[contractPath,contractSource],[m.t.NODE,'fake-node'],[m.t.DOCKER,'fake-docker']])put(path,data);
 const pin=path=>({path,sha256:sha(files.get(path).data),bytes:files.get(path).data.length});
 const freeze={contractVersion:1,task:'A119_BACKEND_ARCHIVE_ORDER_CONTRACT',runId:m.t.RUN,mode:'READ_ONLY_BACKEND_INSPECT_DIAGNOSTIC',requestSha256:requestDrift?'0'.repeat(64):m.api.backendInspectRequestSha256,sources:[runnerPath,contractPath].map(pin),tools:[m.t.NODE,m.t.DOCKER].map(pin)};
 const bytes=JSON.stringify(freeze);put(m.t.PATHS.freeze,bytes);put(m.t.PATHS.review,JSON.stringify({contractVersion:1,decision:'APPROVED',freezeSha256:sha(bytes),openP1:0,openP2:0}));
 const stat=path=>{const x=files.get(path);if(!x){assert.ok([dirname(m.t.PATHS.claim),dirname(m.t.PATHS.freeze)].includes(path));return {dev:1,ino:1,uid:501,mode:0o40755,isDirectory:()=>true,isSymbolicLink:()=>false};}return {dev:1,ino:x.ino,uid:501,mode:x.mode,nlink:1,size:x.data.length,mtimeMs:1,ctimeMs:1,isFile:()=>true,isSymbolicLink:()=>false};};
 const fsIO={async lstat(path){events.push('stat:'+path);return stat(path);},async realpath(path){return path;},async open(path,flags,mode){assert.ok(flags&constants.O_NOFOLLOW);if(flags&constants.O_EXCL){assert.ok(!files.has(path));put(path,'',0o100000|mode);events.push('create:'+path);}else assert.ok(files.has(path)||path===dirname(m.t.PATHS.claim));return {async stat(){return stat(path);},async readFile(){return Buffer.from(files.get(path).data);},async writeFile(text){files.get(path).data=Buffer.from(text);events.push('write:'+path);},async sync(){events.push('sync:'+path);},async close(){events.push('close:'+path);}};}};
 return {files,events,fsIO};
}
function rawBackend(m){return {Id:m.t.CID,Name:'/'+m.t.OWNER+'-a119-ui',Image:m.t.IMAGE,State:{Running:false,Paused:false,Restarting:false,Dead:false,ExitCode:1,OOMKilled:false,StartedAt:m.t.START,FinishedAt:m.t.FINISH},Config:{Labels:{'a224.owner':m.t.OWNER},User:'501',Cmd:['java','-jar','/app/app.jar','--spring.config.location=/app/backend.properties','--server.port=8080'],Env:['FIRST='+SECRET,'SECOND='+SECRET],Entrypoint:['/fake-entrypoint']},HostConfig:{NetworkMode:m.t.NETWORK,PortBindings:{'8080/tcp':[{HostIp:'127.0.0.1',HostPort:'18276'}]},NanoCpus:2000000000,Memory:1073741824,PidsLimit:256,ReadonlyRootfs:true,CapDrop:['ALL'],SecurityOpt:['no-new-privileges']},NetworkSettings:{Networks:{[m.t.OWNER+'-network']:{NetworkID:''}}},Mounts:[['/app/app.jar','/project/backend.jar',false],['/app/backend.properties','/a119-ui/backend.properties',false],['/app/control','/control',false],['/run/a112','/backend-tmp',true],['/tmp','/backend-tmp',true]].map(([Destination,suffix,RW])=>({Type:'bind',Source:m.t.OLD+suffix,Destination,Mode:RW?'rw':'ro',RW,Propagation:'rprivate'})),UnlistedPublicShape:{opaque:SECRET}};}
function child(onInput){const c=new EventEmitter();c.stdout=new EventEmitter();c.stderr=new EventEmitter();c.stdin=new EventEmitter();c.kills=[];c.stdin.end=input=>queueMicrotask(()=>onInput(c,input));for(const s of [c.stdin,c.stdout,c.stderr])s.destroy=()=>{};c.kill=sig=>{c.kills.push(sig);queueMicrotask(()=>{c.emit('exit',null,sig);c.emit('close',null,sig);});return true;};c.unref=()=>{};return c;}
function completed(c,out='',err='',code=0){if(out)c.stdout.emit('data',Buffer.from(out));if(err)c.stderr.emit('data',Buffer.from(err));c.emit('exit',code,null);c.emit('close',code,null);}
function fakeDocker(m,mem,{rotate=false,mutate=()=>{},abortAtSample=null,controller=null,versionDrift=false}={}){
 const calls=[],children=[];let sample=0;
 const spawnImpl=(exe,args,options)=>{assert.equal(exe,m.t.DOCKER);assert.equal(args[0],'--host');assert.equal(args[1],'unix:///Users/linzhenyue/.docker/run/docker.sock');assert.equal(options.detached,false);assert.deepEqual(Object.keys(options.env).sort(),['HOME','LANG','LC_ALL','PATH','TMPDIR']);assert.ok(mem.events.includes('sync:'+m.t.PATHS.claim));assert.ok(mem.events.includes('sync:'+dirname(m.t.PATHS.claim)));calls.push(plain(args));const c=child((current,input)=>{assert.equal(input,'');if(args[2]==='info')return completed(current,JSON.stringify(m.t.DAEMON));if(args[2]==='version'){assert.equal(args[4],m.t.VERSION_FORMAT);return completed(current,JSON.stringify({version:versionDrift?'29.5.4':'29.5.3',gitCommit:'285b471',apiVersion:'1.54',os:'linux',arch:'arm64'}));}assert.deepEqual(plain(args.slice(2)),['inspect',m.t.CID]);sample++;if(sample===abortAtSample){controller.abort();return;}const raw=rawBackend(m);if(rotate&&sample>1)raw.Mounts=raw.Mounts.slice(sample-1).concat(raw.Mounts.slice(0,sample-1));mutate(raw,sample);completed(current,JSON.stringify([raw]));});children.push(c);return c;};return {spawnImpl,calls,children};
}
async function fixture(fsOptions={},dockerOptions={}){const m=await load(),mem=memoryFS(m,fsOptions),docker=fakeDocker(m,mem,dockerOptions);return {...m,...mem,...docker};}
const run=f=>f.api.executeBackendInspectDiagnostic({fsIO:f.fsIO,spawnImpl:f.spawnImpl});

test('four private mount permutations use the fixed eight-command plan and publish only the real bounded projector',async()=>{
 for(const[start,end]of [['async function stableRead','async function writeNew'],['async function writeNew','function parse'],['async function command','const INSPECT=']]){const old=originalRunner.slice(originalRunner.indexOf(start),originalRunner.indexOf(end,originalRunner.indexOf(start))),newEnd=end==='const INSPECT='?'// Access only own data descriptors':end;const inherited=runnerSource.slice(runnerSource.indexOf(start),runnerSource.indexOf(newEnd,runnerSource.indexOf(start)));assert.equal(inherited,old);}
 const f=await fixture({}, {rotate:true}),result=await run(f);assert.equal(result.ok,true);assert.equal(result.samplesVerified,4);assert.equal(result.commands.length,8);assert.equal(result.claimDurable,true);assert.equal(result.projection.status,'MOUNT_ORDER_ONLY');assert.equal(result.projection.mountOrderChangeObserved,true);assert.equal(result.projection.comparisonCount,3);assert.equal(result.projection.unknownChangedCount,0);assert.ok(result.commands.every(c=>c.closed&&c.exitObserved&&c.exitCode===0));assert.deepEqual(f.calls.map(c=>c.slice(2)),plain(f.t.REQUESTS.map(r=>r.args)));assert.ok(f.t.VERSION_FORMAT.includes('.Server.APIVersion'));assert.ok(!f.t.VERSION_FORMAT.includes('.Server.ApiVersion'));
 assert.equal(result.requestSha256,f.api.backendInspectRequestSha256);assert.equal(result.runId,'916698aab03342a5af2d21d0d5d43df1');assert.equal(result.acceptanceRequires,'CLOSED_ROOT_LAUNCHER_EXIT_ZERO');const publicText=JSON.stringify(result);for(const privateValue of [SECRET,'/backend-tmp','/app/app.jar','/fake-entrypoint'])assert.ok(!publicText.includes(privateValue));assert.equal(result.resourcesCreated,0);assert.equal(result.cleanupAttempted,false);
});
test('four identical inspections are explicitly NOT_REPRODUCED and do not assert a mount-order observation',async()=>{
 const f=await fixture(),r=await run(f);assert.equal(r.ok,true);assert.equal(r.projection.status,'NOT_REPRODUCED');assert.equal(r.projection.mountOrderChangeObserved,false);assert.equal(r.samplesVerified,4);assert.equal(f.calls.filter(c=>c[2]==='inspect').length,4);
});
test('Env array reordering or unknown-field changes are retained as unexplained drift, with no private values in output',async()=>{
 for(const change of [raw=>raw.Config.Env.reverse(),raw=>{raw.UnlistedPublicShape.opaque=SECRET+'_changed';}]){const f=await fixture({}, {mutate(raw,n){if(n===3)change(raw);}}),r=await run(f);assert.equal(r.ok,false);assert.equal(r.code,'DIAGNOSTIC_UNEXPLAINED_DRIFT');assert.equal(r.projection.status,'UNEXPLAINED_DRIFT');assert.equal(r.samplesVerified,4);assert.ok(!JSON.stringify(r).includes(SECRET));assert.equal(r.cleanupAttempted,false);}
});
test('each sample must retain exact backend terminal, ID and mount source, and server version is independently bound',async()=>{
 for(const change of [raw=>{raw.Id='0'.repeat(64);},raw=>{raw.State.ExitCode=0;},raw=>{raw.Mounts[0].Source='/fake-drift';}]){const f=await fixture({}, {mutate(raw,n){if(n===2)change(raw);}}),r=await run(f);assert.equal(r.ok,false);assert.ok(['DIAGNOSTIC_BACKEND_IDENTITY','DIAGNOSTIC_BACKEND_TERMINAL','DIAGNOSTIC_BACKEND_MOUNTS'].includes(r.code));assert.equal(r.samplesVerified,1);assert.equal(r.commands.length,4);assert.equal(r.projection,null);}
 const f=await fixture({}, {versionDrift:true}),r=await run(f);assert.equal(r.code,'DIAGNOSTIC_VERSION_IDENTITY');assert.equal(r.samplesVerified,0);assert.equal(r.commands.length,2);
});
test('cancellation in the third inspect prevents a four-sample claim and closes only that exact child',async()=>{
 const controller=new AbortController(),f=await fixture({}, {abortAtSample:3,controller}),r=await f.api.executeBackendInspectDiagnostic({fsIO:f.fsIO,spawnImpl:f.spawnImpl,signal:controller.signal});assert.equal(r.ok,false);assert.equal(r.cancelled,true);assert.equal(r.code,'DIAGNOSTIC_CANCELLED');assert.equal(r.samplesVerified,2);assert.equal(r.commands.length,5);assert.equal(r.projection,null);assert.equal(r.commands.at(-1).closed,true);assert.deepEqual(f.children.at(-1).kills,['SIGTERM']);assert.ok(f.children.slice(0,-1).every(c=>c.kills.length===0));
});
test('a changed request freeze is rejected before claim or process; direct identity reflection never evaluates private getters',async()=>{
 const f=await fixture({requestDrift:true}),r=await run(f);assert.equal(r.code,'DIAGNOSTIC_FREEZE_SCOPE');assert.equal(r.claimConsumed,false);assert.equal(f.calls.length,0);
 let reads=0;const raw=rawBackend(f);Object.defineProperty(raw.Config,'User',{enumerable:true,get(){reads++;throw new Error(SECRET);}});assert.throws(()=>f.t.inspectIdentity(raw));assert.equal(reads,0);
});
