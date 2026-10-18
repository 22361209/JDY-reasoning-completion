import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import {constants} from 'node:fs';
import {createHash} from 'node:crypto';
import * as vm from 'node:vm';
import {fileURLToPath} from 'node:url';

const scripts=fileURLToPath(new URL('../stage/scripts/',import.meta.url));
const source=await fs.readFile(scripts+'retained-substrate.mjs','utf8');
const runtimeSource=await fs.readFile(scripts+'local-runtime.mjs','utf8');
const comparatorSource=await fs.readFile(scripts+'backend-inspect-contract.mjs','utf8');
const sha=x=>createHash('sha256').update(x).digest('hex');
const clone=x=>JSON.parse(JSON.stringify(x));
const OWNER='a224-a119_ui-02a626b321de4470bc8be14029a14be3',OLD='/private/tmp/'+OWNER;
const RUN='0f86beeba0ad445a89a1dff4f38ab3c3',NEW='/private/tmp/a224-a119_ui-'+RUN;
const DAEMON='1bce7378-0b88-44f3-b830-75868814963a';
const SECRET='OFFLINE_SYNTHETIC_ONLY_PRIVATE_VALUE';
const IDS={pg:'4b58fdb8c8649bbd0f600f37e2aab127b022863b707ae6a186759c0e09d886c1',redis:'206db98752433f4e1eacf7b49cd5cfd5acba77157f564ec43a5434412a269ecf',network:'3be730166d2f0db5fd5a4f33a34d675620287ab99ea4010b15f2b4dc1c68bd2a',backend:'fe02759e85ffbd120bac76faca51fb23c5a691077593cb6f198921b54fd72228'};
const IMAGES={pg:'sha256:081f1bc7bd5e143dbb6e487b710bbc27712cdcfaced4c071b8e47349aa1b4171',redis:'sha256:33d7c9a245edd95e6703a0addbeaa48fe40c3b3b4783627a72085155462ebfdb',backend:'sha256:cff19e6215689161eb6162c11b86b0c60ddf802164f2eaf48d570f8fb79a36c5'};
const outcome=()=>({sqlUnknown:false,sqlPending:false,httpUnknown:false,httpPending:0,clientUnknown:false,receiptUnknown:false,retainRequired:false});
const ok=(out='')=>({closed:true,timedOut:false,code:0,out,err:''});

async function fixture({driftAt,drift}={}){
 const context=vm.createContext({Buffer,process,structuredClone,setTimeout,clearTimeout,URL});
 // Only the test VM can register an already-consumed synthetic capability. The production
 // archive function, resources/private-file guards and comparator all execute unchanged.
 const retained=new vm.SourceTextModule(source+'\nexport function testOnlyConsumed(c){const a={};capabilities.set(a,{c,consumed:true,removalStarted:false,removed:false});return a;}\n',{context,identifier:scripts+'retained-substrate.mjs'});
 const runtime=new vm.SourceTextModule(runtimeSource,{context,identifier:scripts+'local-runtime.mjs'});
 const comparator=new vm.SourceTextModule(comparatorSource,{context,identifier:scripts+'backend-inspect-contract.mjs'});
 const unused=()=>{throw Error('SQL/auth/credential verification is outside this archive-only fake contract');};
 const db={retainedDbProbeSql:'OFFLINE_UNUSED',buildRetainedDataProbe:unused,validateRetainedDbEvidence:unused,projectRetainedDbFailure:()=>null,RETAINED_CREDENTIAL_ROWS_KEY:'credentialRows'};
 const credentials={verifySeedCredentials:unused,assertSameSeedCredentials:unused,projectSeedCredentialFailure:()=>null};
 const dependencies=new Map();
 async function linker(spec){
  if(spec==='./retained-substrate.mjs')return retained;
  if(spec==='./local-runtime.mjs')return runtime;
  if(spec==='./backend-inspect-contract.mjs')return comparator;
  if(dependencies.has(spec))return dependencies.get(spec);
  const value=spec==='./retained-db-contract.mjs'?db:spec==='./seed-credential-verifier.mjs'?credentials:await import(spec);
  const m=new vm.SyntheticModule(Object.keys(value),function(){for(const[k,v]of Object.entries(value))this.setExport(k,v);},{context});dependencies.set(spec,m);return m;
 }
 await retained.link(linker);await retained.evaluate();
 const R=retained.namespace,T=runtime.namespace,events=[],files=new Map(),dirs=new Map();let nextIno=10;
 const addDir=p=>dirs.set(p,{dev:1,ino:nextIno++,uid:process.getuid(),mode:0o40700,nlink:1,size:0,mtimeMs:1,ctimeMs:1});
 const addFile=(p,text)=>files.set(p,{data:Buffer.from(text),stat:{dev:1,ino:nextIno++,uid:process.getuid(),mode:0o100600,nlink:1,size:Buffer.byteLength(text),mtimeMs:1,ctimeMs:1}});
 for(const p of [NEW+'-approval',OLD+'/a119-ui'])addDir(p);
 const privatePath=OLD+'/a119-ui/backend.properties';addFile(privatePath,SECRET);
 function stat(p){const s=files.get(p)?.stat??dirs.get(p);assert(s,'only in-memory fake paths may be opened');return {...s,isFile:()=>files.has(p),isDirectory:()=>dirs.has(p),isSymbolicLink:()=>false};}
 const fsIO={
  async lstat(p){return stat(p);},async realpath(p){assert(files.has(p)||dirs.has(p));return p;},
  async open(p,flags,mode){
   if(dirs.has(p)){assert(flags&constants.O_NOFOLLOW);return {async sync(){events.push({kind:'directory-fsync',path:p});},async close(){}};}
   if(flags&constants.O_CREAT){assert(flags&constants.O_EXCL);assert(flags&constants.O_NOFOLLOW);assert.equal(mode,0o600);assert(!files.has(p));addFile(p,'');events.push({kind:'create',path:p});}
   const item=files.get(p);assert(item,'no native private file access');
   return {async stat(){return stat(p);},async readFile(){events.push({kind:'read',path:p});return Buffer.from(item.data);},async writeFile(text){item.data=Buffer.from(text);item.stat.size=item.data.length;},async sync(){events.push({kind:'file-fsync',path:p});},async close(){events.push({kind:'file-close',path:p});}};
  }
 };
 const network={Id:IDS.network,Name:OWNER+'-network',Created:'2026-10-18T19:33:31Z',Driver:'bridge',Scope:'local',Internal:false,EnableIPv6:false,Attachable:false,Ingress:false,IPAM:{Driver:'default'},Options:{},Labels:{'a224.owner':OWNER},Containers:{[IDS.pg]:{},[IDS.redis]:{}}};
 const volumes=['pg','redis'].map(role=>({Name:OWNER+'-'+role,CreatedAt:'2026-10-18T19:33:31Z',Driver:'local',Scope:'local',Mountpoint:'/var/lib/docker/volumes/'+OWNER+'-'+role,Options:null,Labels:{'a224.owner':OWNER}}));
 const mounts=[['/project/backend.jar','/app/app.jar',false],['/a119-ui/backend.properties','/app/backend.properties',false],['/control','/app/control',false],['/backend-tmp','/run/a112',true],['/backend-tmp','/tmp',true]].map(([source,target,rw])=>({Type:'bind',Source:OLD+source,Destination:target,Mode:rw?'rw':'ro',RW:rw,Propagation:'rprivate',FixtureUnknown:{fixed:true}}));
 function rawContainer(role){const backend=role==='backend',port=backend?8080:role==='pg'?5432:6379;return {
  Id:IDS[role],Name:'/'+OWNER+(backend?'-a119-ui':'-'+role),Image:IMAGES[role],
  State:{Running:!backend,Paused:false,Restarting:false,Dead:false,ExitCode:backend?1:0,OOMKilled:false,StartedAt:backend?'2026-10-18T19:33:35.036600254Z':role==='pg'?'2026-10-18T19:33:32.265046086Z':'2026-10-18T19:33:32.536354836Z',FinishedAt:backend?'2026-10-18T19:33:40.292624965Z':'0001-01-01T00:00:00Z'},
  Config:{Labels:{'a224.owner':OWNER},Env:role==='pg'?['POSTGRES_USER=jdy','POSTGRES_DB=jdy_erp','POSTGRES_PASSWORD='+SECRET]:backend?['ARCHIVE_ONLY='+SECRET,'SECOND=unchanged']:[],User:backend?'501':'',Cmd:backend?['java','-jar','/app/app.jar','--spring.config.location=/app/backend.properties','--server.port=8080']:[]},
  HostConfig:{NetworkMode:IDS.network,PortBindings:{[port+'/tcp']:[{HostIp:'127.0.0.1',HostPort:String(backend?18276:role==='pg'?54276:63276)}]},NanoCpus:backend?2000000000:0,Memory:backend?1073741824:0,PidsLimit:backend?256:0,CapDrop:backend?['ALL']:[],SecurityOpt:backend?['no-new-privileges']:[],ReadonlyRootfs:backend},
  NetworkSettings:{Networks:{[network.Name]:{NetworkID:IDS.network,IPAddress:role==='pg'?'172.30.0.2':role==='redis'?'172.30.0.3':''}}},
  Mounts:backend?clone(mounts):[{Name:OWNER+'-'+role,Source:'/var/lib/docker/volumes/'+OWNER+'-'+role,Destination:role==='pg'?'/var/lib/postgresql/data':'/data',Type:'volume',RW:true}],
  FixtureUnknown:{nested:{unchanged:SECRET}}
 };}
 const raw={pg:rawContainer('pg'),redis:rawContainer('redis'),backend:rawContainer('backend')};
 const samples=[[0,1,2,3,4],[3,0,4,1,2],[2,4,1,3,0]].map(order=>({...clone(raw.backend),Mounts:order.map(i=>clone(mounts[i]))}));
 if(driftAt)drift(samples[driftAt-1]);const snapshots=JSON.stringify(samples);
 const normalized=role=>({...T.parseDockerInspect(JSON.stringify([raw[role]])),role});
 const oldBackend=T.parseDockerInspect(JSON.stringify([raw.backend]));oldBackend.running=true;oldBackend.finishedAt='0001-01-01T00:00:00Z';
 const recorded={network:{...clone(network),id:IDS.network},volumes:volumes.map((v,i)=>({...clone(v),id:v.Name,role:i?'redis':'pg'})),containers:['pg','redis'].map(normalized)};
 const plan={task:'A119_UI',runId:RUN,runDir:NEW,claimDirectory:NEW+'-approval',owner:OWNER,outcome:outcome()};
 let removed=false,sampleCount=0;
 const io={async command(exe,args,opts){
  assert.equal(exe,'docker');assert.deepEqual(clone(args.slice(0,2)),['--host','unix:///Users/linzhenyue/.docker/run/docker.sock']);assert.equal(opts.stdin,'');assert.deepEqual(Object.keys(opts.env).sort(),['LANG','PATH']);
  const a=args.slice(2);events.push({kind:'command',args:clone(a)});
  if(a[0]==='info')return ok(DAEMON+'\n');
  if(a[0]==='network'&&a[1]==='inspect')return ok(JSON.stringify([network]));
  if(a[0]==='volume'&&a[1]==='inspect')return ok(JSON.stringify([volumes.find(v=>v.Name===a[2])]));
  if(a[0]==='inspect'){
   if(a[1]===IDS.backend){if(removed)return {...ok('[]'),code:1,err:'Error: No such object: '+IDS.backend};assert(sampleCount<3);events.push({kind:'backend-sample',index:sampleCount+1});return ok(JSON.stringify([samples[sampleCount++]]));}
   const role=['pg','redis'].find(x=>IDS[x]===a[1]);assert(role);return ok(JSON.stringify([raw[role]]));
  }
  if(a[0]==='logs'){assert.deepEqual(clone(a),['logs','--timestamps',IDS.backend]);return ok(SECRET+' synthetic private log');}
  if(a[0]==='rm'){assert.deepEqual(clone(a),['rm',IDS.backend]);assert(!removed);removed=true;return ok(IDS.backend+'\n');}
  assert.fail('no create/start/exec/SQL/auth/network access is available to this fixture');
 },async fixedPortEmpty(port){assert.equal(port,18276);events.push({kind:'port-empty',port});return true;}};
 const s=stat(privatePath),privatePin={identity:[s.dev,s.ino,s.uid,s.mode,s.nlink,s.size,s.mtimeMs,s.ctimeMs],sha256:sha(SECRET),bytes:Buffer.byteLength(SECRET)};
 const c={plan,io,external:{toolPath:'/fake-only/bin'},fsIO,phase:'ADOPT',sqlRound:'CONSUME',sqlProbes:[],readable:new Set([privatePath]),privatePins:new Map([[privatePath,privatePin]]),recorded,oldBackend,dbPassword:SECRET};
 const adoption=R.testOnlyConsumed(c);
 return {R,plan,events,files,samples,snapshots,invoke:()=>R.archiveAndRemoveRetainedBackend(adoption,{plan,io,fsIO}),path:name=>NEW+'-approval/'+name+'.json'};
}

const rmCount=f=>f.events.filter(e=>e.kind==='command'&&e.args[0]==='rm').length;
function assertDurable(f,name){
 const p=f.path(name),index=(kind,path)=>f.events.findIndex(e=>e.kind===kind&&e.path===path);
 const create=index('create',p),sync=index('file-fsync',p),close=index('file-close',p),read=index('read',p);
 assert(create>=0&&create<sync&&sync<close&&close<read);
 assert(f.events.slice(close+1,read).some(e=>e.kind==='directory-fsync'&&e.path===NEW+'-approval'));
 return read;
}
const drifts={mountUnknown:m=>{m.Mounts[0].FixtureUnknown.fixed=false;},mountMode:m=>{m.Mounts[0].Mode='ro,z';},envOrder:m=>m.Config.Env.reverse(),unknownNested:m=>{m.FixtureUnknown.nested.unchanged='DIFFERENT_OFFLINE_VALUE';}};

test('same-realm production archive accepts only five-mount permutations and durably archives exact raw before one removal',async()=>{
 const f=await fixture(),receipt=await f.invoke();assert.equal(receipt.exactAbsenceVerified,true);assert.equal(receipt.originalFailurePreserved,true);assert.equal(rmCount(f),1);
 const archive=JSON.parse(f.files.get(f.path('retained-backend-archive')).data);
 assert.deepEqual(archive.rawInspect,f.samples[1]);assert.equal(archive.rawInspect.Mounts.length,5);assert(archive.stdout.includes(SECRET));assert.equal(JSON.stringify(f.samples),f.snapshots);
 const archiveRead=assertDurable(f,'retained-backend-archive'),intentRead=assertDurable(f,'retained-backend-removal-intent');
 const third=f.events.findIndex(e=>e.kind==='backend-sample'&&e.index===3),rm=f.events.findIndex(e=>e.kind==='command'&&e.args[0]==='rm');
 assert(archiveRead<intentRead&&intentRead<third&&third<rm);assertDurable(f,'retained-backend-removed');assert(!JSON.stringify(receipt).includes(SECRET));assert.deepEqual(f.plan.outcome,outcome());
 await assert.rejects(f.invoke,{code:'RETAINED_BACKEND_REMOVE_ONCE'});assert.equal(rmCount(f),1);
});

test('full-field drift across log collection refuses before archive, intent or rm despite matching normalized identity',async()=>{
 for(const drift of Object.values(drifts)){
  const f=await fixture({driftAt:2,drift});let error;try{await f.invoke();assert.fail('drift must refuse');}catch(e){error=e;}
  const proof=f.R.projectRetainedFailure(error);assert.equal(proof.code,'RETAINED_BACKEND_ARCHIVE_DRIFT');assert.equal(proof.round,'CONSUME');assert.equal(f.plan.outcome.retainRequired,true);assert.equal(f.plan.outcome.sqlUnknown,false);assert.equal(f.plan.outcome.sqlPending,false);
  assert.equal(rmCount(f),0);assert(!f.files.has(f.path('retained-backend-archive')));assert(!f.files.has(f.path('retained-backend-removal-intent')));assert(!JSON.stringify(proof).includes(SECRET));assert.equal(JSON.stringify(f.samples),f.snapshots);
 }
});

test('full-field drift after durable archive and intent refuses rm and retains both immutable evidence files',async()=>{
 for(const drift of Object.values(drifts)){
  const f=await fixture({driftAt:3,drift});let error;try{await f.invoke();assert.fail('pre-removal drift must refuse');}catch(e){error=e;}
  const proof=f.R.projectRetainedFailure(error);assert.equal(proof.code,'RETAINED_BACKEND_REMOVAL_DRIFT');assert.equal(f.plan.outcome.retainRequired,true);assert.equal(f.plan.outcome.receiptUnknown,false);assert.equal(rmCount(f),0);
  assertDurable(f,'retained-backend-archive');assertDurable(f,'retained-backend-removal-intent');assert(!f.files.has(f.path('retained-backend-removed')));
  const archived=f.files.get(f.path('retained-backend-archive')).data.toString(),intent=JSON.parse(f.files.get(f.path('retained-backend-removal-intent')).data);
  assert.equal(intent.archiveSha256,sha(archived));assert.deepEqual(JSON.parse(archived).rawInspect,f.samples[1]);assert(!JSON.stringify(proof).includes(SECRET));assert.equal(JSON.stringify(f.samples),f.snapshots);
  await assert.rejects(f.invoke,{code:'RETAINED_BACKEND_REMOVE_ONCE'});assert.equal(rmCount(f),0);
 }
});
