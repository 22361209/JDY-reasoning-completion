import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';

const scripts=new URL('../stage/scripts/',import.meta.url);
const runtimeSource=readFileSync(new URL('local-runtime.mjs',scripts),'utf8');
const dispatchSource=readFileSync(new URL('fresh-native-dispatch.mjs',scripts),'utf8');
const runId='f1454aea9d484aeea2479ac98adc1052',owner='a224-a119_ui-'+runId;
const networkId='a'.repeat(64),pgId='b'.repeat(64),redisId='c'.repeat(64),backendId='d'.repeat(64);
const zero='0001-01-01T00:00:00Z',started='2026-10-19T00:00:01.000000000Z',finished='2026-10-19T00:00:02.000000000Z';
const hash=value=>createHash('sha256').update(value).digest('hex'),copy=value=>JSON.parse(JSON.stringify(value));
const outcome=()=>({sqlUnknown:false,sqlPending:false,httpUnknown:false,httpPending:0,clientUnknown:false,receiptUnknown:false,retainRequired:false});

// Load the complete inherited production functions and the actual wrapper in one
// VM. Every OS-capable builtin is replaced by a trap; only explicit fake io runs.
async function production(){
 const context=vm.createContext({Buffer,structuredClone,setTimeout,clearTimeout});
 const runtime=new vm.SourceTextModule(runtimeSource,{context,identifier:'local-runtime.mjs'});
 const dispatch=new vm.SourceTextModule(dispatchSource,{context,identifier:'fresh-native-dispatch.mjs'});
 const forbidden=()=>assert.fail('REAL_OS_IO_FORBIDDEN');const cache=new Map();
 async function link(name){
  if(name==='./local-runtime.mjs')return runtime;
  if(cache.has(name))return cache.get(name);
  const values=name==='node:crypto'?{createHash}:name==='node:child_process'?{spawn:forbidden,execFileSync:forbidden}:name==='node:fs'?{openSync:forbidden,closeSync:forbidden}:name==='node:fs/promises'?{readFile:forbidden,writeFile:forbidden,mkdir:forbidden}:name==='./retained-substrate.mjs'?{consumeVerifiedSubstrate:forbidden,RECOVERY_RUN:'00000000000000000000000000000000'}:null;
  assert(values,'UNEXPECTED_IMPORT');const m=new vm.SyntheticModule(Object.keys(values),function(){for(const [key,value]of Object.entries(values))this.setExport(key,value);},{context});cache.set(name,m);return m;
 }
 await runtime.link(link);await runtime.evaluate();await dispatch.link(link);await dispatch.evaluate();
 return {runtime:runtime.namespace,dispatch:dispatch.namespace};
}

async function fixture({flow='provision',point,dirty}={}){
 const modules=await production(),controller=new AbortController(),commands=[],receipts=[],events=[];
 const runDir='/private/tmp/fake-a119-dispatch-'+runId,socket='unix:///fixed-fake-only/docker.sock';
 const containers=[['pg',pgId,5432,54277],['redis',redisId,6379,63277]].map(([role,id,containerPort,port])=>({role,name:owner+'-'+role,image:'sha256:'+id,ports:[{host:'127.0.0.1',port,containerPort}],mounts:[{volume:owner+'-'+role,target:role==='pg'?'/var/lib/postgresql/data':'/data'}],args:[]}));
 const plan={task:'A119_UI',runId,owner,resourceOwner:owner,resourceMode:'FRESH_OWNED_SUBSTRATE_PRESERVE_PRIOR_FAILURES',approvedDriver:true,admission:{approved:true,source:'A119_UI',futureApprovalId:'FAKE_APPROVAL',userCount:2,approvedUserLimit:2},outcome:outcome(),docker:{socket,daemonId:'FAKE_BOUND_DAEMON'},network:{name:owner+'-network',...(flow==='backend'?{id:networkId}:{})},containers,volumes:containers.map(c=>({role:c.role,name:c.name})),runDir,toolPath:'/fake-only/bin',commandTimeout:1000,backend:{port:18277,jdk21:'/fake-only/java',jar:runDir+'/app.jar',jarSha256:'e'.repeat(64),sourceIsolated:true,noFormalWrites:true,jreImage:'sha256:'+'f'.repeat(64),hostUid:501,controlPath:runDir+'/control',tmpPath:runDir+'/tmp'},pg:{jdbcUrl:'jdbc:postgresql://'+containers[0].name+':5432/jdy_erp',user:'jdy',database:'jdy_erp'},redis:{host:containers[1].name,port:6379},ports:{pg:54277,redis:63277,backend:18277,frontend:15277}};
 const properties=['spring.datasource.url='+plan.pg.jdbcUrl,'spring.datasource.username=jdy','spring.data.redis.host='+plan.redis.host,'spring.data.redis.port=6379','server.port=8080','jdy.dev-auth.enabled=false','spring.profiles.active=local','jdy.inventory.test-adjustment-api.enabled=true','jdy.inventory.test-adjustment-api.allowed-account-set-codes=BLD-TEST'].join('\n')+'\n';
 const configPath=runDir+'/backend.properties',classPath=plan.backend.controlPath+'/FenceControl.class';
 const files=new Map([[plan.backend.jar,Buffer.from('SYNTHETIC_JAR')],[configPath,Buffer.from(properties)],[classPath,Buffer.from('SYNTHETIC_CLASS')]]);
 plan.inputPins=[plan.backend.jar,configPath].map(path=>({path,realpath:path,sha256:hash(files.get(path))}));
 plan.backend.controlDirectory={path:plan.backend.controlPath,realpath:plan.backend.controlPath,files:[{relative:'FenceControl.class',sha256:hash(files.get(classPath))}]};
 plan.backend.phaseConfigs={'a119-migrate':{port:18277,configPath,expectedProperties:properties,sha256:hash(properties)}};
 const network={id:networkId,Id:networkId,Name:plan.network.name,Labels:{'a224.owner':owner},Driver:'bridge',Scope:'local',Options:{}};
 const allocated=new Map();let injected=false;
 const trigger=at=>{events.push(at);if(!injected&&point===at){injected=true;if(dirty)plan.outcome[dirty]=dirty==='httpPending'?1:true;else controller.abort();events.push('injected:'+at);}};
 const waitPoint=async at=>{await Promise.resolve();trigger(at);};
 const actual=(spec,id)=>({id,name:spec.name,image:spec.image,startedAt:zero,finishedAt:zero,running:false,paused:false,labels:{'a224.owner':owner},securityConfig:{},mounts:spec.mounts.map(m=>({name:m.volume,source:'/fake-only/volumes/'+m.volume,target:m.target,type:'volume',rw:true})),networkMode:networkId,networks:[{name:plan.network.name,id:''}],ports:Object.fromEntries(spec.ports.map(p=>[p.containerPort+'/tcp',[{HostIp:p.host,HostPort:String(p.port)}]]))});
 const backendActual=()=>({id:backendId,name:owner+'-a119-migrate',image:plan.backend.jreImage,startedAt:zero,finishedAt:zero,running:false,paused:false,labels:{'a224.owner':owner},securityConfig:{user:'501',nanoCpus:2000000000,memory:1073741824,pidsLimit:256,capDrop:['ALL'],securityOpt:['no-new-privileges'],readOnly:true,cmd:['java','-jar','/app/app.jar','--spring.config.location=/app/backend.properties','--server.port=8080']},mounts:[{source:plan.backend.jar,target:'/app/app.jar',rw:false},{source:configPath,target:'/app/backend.properties',rw:false},{source:plan.backend.controlPath,target:'/app/control',rw:false},{source:plan.backend.tmpPath,target:'/tmp',rw:true},{source:plan.backend.tmpPath,target:'/run/a112',rw:true}].map(m=>({...m,type:'bind'})),networkMode:networkId,networks:[{name:plan.network.name,id:''}],ports:{'8080/tcp':[{HostIp:'127.0.0.1',HostPort:'18277'}]}});
 const io={
  async persist(value){receipts.push(copy(value));if(value.kind==='pending-backend-container'&&!value.requestDigest)await waitPoint('backend-pending');else if(value.kind==='backend-created')await waitPoint('backend-created');else if(Array.isArray(value.pending)){const last=value.pending.at(-1);if(last&&!last.creationAttempted&&!last.createReceipt)await waitPoint('pending-'+last.kind);}},
  async daemonIdentity(){await waitPoint(flow==='backend'?(commands.some(c=>c.args[2]==='create')?'backend-start-daemon':'backend-create-daemon'):(commands.filter(c=>c.args[2]==='create').length===2?'substrate-start-daemon':'substrate-create-daemon'));return plan.docker.daemonId;},
  async inspect(kind,id){if(kind==='network'){await waitPoint('network-identity');assert.equal(id,networkId);return copy(network);}if(kind==='volume')return {id,Name:id,Labels:{'a224.owner':owner}};assert.equal(kind,'container');assert(allocated.has(id));return copy(allocated.get(id));},
  matchesAllocation:modules.runtime.allocationMatches,
  async command(executable,args){commands.push({executable,args:Array.from(args)});assert.equal(executable,'docker');assert.deepEqual(Array.from(args.slice(0,2)),['--host',socket]);const op=args[2];let out='';
   if(op==='network'&&args[3]==='create')out=networkId;
   else if(op==='volume'&&args[3]==='create')out=args.at(-1);
   else if(op==='create'){const name=args[args.indexOf('--name')+1],spec=containers.find(c=>c.name===name);if(spec){const id=spec.role==='pg'?pgId:redisId;allocated.set(id,actual(spec,id));out=id;}else{assert.equal(name,owner+'-a119-migrate');allocated.set(backendId,backendActual());out=backendId;}}
   else if(op==='start'){const c=allocated.get(args[3]);assert(c);c.running=true;c.startedAt=started;c.networks[0].id=networkId;out=c.id;}
   else if(op==='stop'){const c=allocated.get(args.at(-1));assert(c);c.running=false;c.finishedAt=finished;out=c.id;}
   else if(op==='rm'){assert(allocated.has(args[3]));allocated.delete(args[3]);out=args[3];}
   else if(op==='ps')out='';else assert.fail('UNEXPECTED_FAKE_COMMAND');
   return {closed:true,timedOut:false,code:0,signal:null,out:out+'\n',err:''};
  },
  fsIO:{
   async realpath(path){assert(files.has(path)||[plan.backend.controlPath,plan.backend.tmpPath].includes(path));return path;},
   async lstat(path){const dir=[plan.backend.controlPath,plan.backend.tmpPath].includes(path);assert(dir||files.has(path));return {mode:dir?0o700:0o600,isFile:()=>!dir,isDirectory:()=>dir,isSymbolicLink:()=>false};},
   async readFile(path){assert(files.has(path));if(path===plan.backend.jar)await waitPoint('input-pins');return Buffer.from(files.get(path));},
   async readdir(path){assert.equal(path,plan.backend.controlPath);return [{name:'FenceControl.class',isSymbolicLink:()=>false,isDirectory:()=>false,isFile:()=>true}];}
  }
 };
 const guarded=modules.dispatch.guardFreshNativeDispatch({plan,io,signal:controller.signal});
 return {plan,controller,commands,receipts,events,allocated,guarded,modules,get injected(){return injected;},runtime:modules.runtime.createRuntime(plan,guarded),backend:modules.runtime.createBackendContainerPhases(plan,guarded)};
}

const count=(f,op,sub)=>f.commands.filter(c=>c.args[2]===op&&(sub===undefined||c.args[3]===sub)).length;

test('real provision blocks network/volume/container allocation after awaited pending receipt cancellation or shared-outcome drift',async()=>{
 for(const [point,networks,volumes]of [['pending-network',0,0],['pending-volume',1,0],['pending-container',1,2]]){
  const f=await fixture({point});await assert.rejects(f.runtime.provision);assert(f.injected);assert.equal(count(f,'network','create'),networks);assert.equal(count(f,'volume','create'),volumes);assert.equal(count(f,'create'),0);assert.equal(count(f,'start'),0);assert(f.plan.outcome.retainRequired);assert(f.runtime.state.pending.length>0);
 }
 for(const dirty of Object.keys(outcome())){const f=await fixture({point:'pending-network',dirty});await assert.rejects(f.runtime.provision);assert(f.injected);assert.equal(f.commands.length,0);assert(f.plan.outcome.retainRequired);}
});

test('real provision with both container create receipts refuses every start after cancellation during daemon identity await',async()=>{
 const f=await fixture({point:'substrate-start-daemon'});await assert.rejects(f.runtime.provision);assert(f.injected);assert.equal(count(f,'network','create'),1);assert.equal(count(f,'volume','create'),2);assert.equal(count(f,'create'),2);assert.equal(count(f,'start'),0);assert.equal(f.runtime.state.containers.length,2);assert.equal(f.runtime.state.createReceipts.length,5);assert(f.plan.outcome.retainRequired&&f.runtime.state.unknown);
});

test('real backend phase refuses create after cancellation during pending receipt, input pins, network or daemon await',async()=>{
 for(const point of ['backend-pending','input-pins','network-identity','backend-create-daemon']){
  const f=await fixture({flow:'backend',point});await assert.rejects(()=>f.backend.startBackendContainerPhase('a119-migrate'));assert(f.injected,point);assert.equal(count(f,'create'),0,point);assert.equal(count(f,'start'),0,point);assert(f.plan.outcome.retainRequired);assert.equal(f.backend.evidence().pending,true);
 }
});

test('real backend phase stops before start after created receipt cancellation; independently closing an already started backend remains possible',async()=>{
 for(const point of ['backend-created','backend-start-daemon']){const f=await fixture({flow:'backend',point});await assert.rejects(()=>f.backend.startBackendContainerPhase('a119-migrate'));assert(f.injected);assert.equal(count(f,'create'),1);assert.equal(count(f,'start'),0);assert(f.plan.outcome.retainRequired);assert.equal(f.backend.evidence().createReceipt.returnedID,backendId);assert.equal(f.backend.evidence().current,null);assert(f.allocated.has(backendId));}
 const f=await fixture({flow:'backend'});await f.backend.startBackendContainerPhase('a119-migrate');assert.equal(count(f,'create'),1);assert.equal(count(f,'start'),1);
 f.controller.abort();assert.throws(()=>f.modules.dispatch.assertFreshDispatchReady(f.plan,f.controller.signal));assert(f.plan.outcome.retainRequired);
 await f.guarded.command('docker',['--host',f.plan.docker.socket,'ps','-a']);await f.backend.stopExactBackendContainer();assert.equal(count(f,'stop'),1);assert.equal(count(f,'rm'),1);assert.equal(f.allocated.size,0);assert.equal(f.backend.evidence().current,null);assert(f.plan.outcome.retainRequired);assert.equal(count(f,'start'),1);
 const dispatched=f.commands.length;assert.throws(()=>f.guarded.command('docker',['--host','unix:///foreign.sock','ps','-a']));assert.equal(f.commands.length,dispatched);
});
