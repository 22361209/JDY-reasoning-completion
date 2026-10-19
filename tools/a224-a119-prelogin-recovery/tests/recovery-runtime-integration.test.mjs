// OFFLINE boundary integration, not database admission evidence. Only
// prelogin-recovery's opaque-capability module boundary and OS io are fake.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';

const directory=new URL('../stage/scripts/',import.meta.url);
const names=['local-runtime.mjs','recovery-native-dispatch.mjs','recovery-plan.mjs','required-properties.mjs'];
const sources=Object.fromEntries(names.map(name=>[name,readFileSync(new URL(name,directory),'utf8')]));
const run='f1454aea9d484aeea2479ac98adc1052',attempt='b7dbd0adb3f7437d8449d056d3791432';
const pgId='1'.repeat(64),redisId='2'.repeat(64),backendId='3'.repeat(64);
const zero='0001-01-01T00:00:00Z',started='2026-10-19T00:00:01.000000000Z',finished='2026-10-19T00:00:02.000000000Z';
const sha=value=>createHash('sha256').update(value).digest('hex');
const outcome=()=>({sqlUnknown:false,sqlPending:false,httpUnknown:false,httpPending:0,clientUnknown:false,receiptUnknown:false,retainRequired:false});

async function fixture(options={}){
 const context=vm.createContext({Buffer,process:{getuid:()=>process.getuid()},setTimeout,clearTimeout});
 vm.runInContext('globalThis.structuredClone = value => JSON.parse(JSON.stringify(value))',context);
 const parse=vm.runInContext('(text)=>JSON.parse(text)',context),copy=value=>parse(JSON.stringify(value));
 const controller=new AbortController(),commands=[],receipts=[],events=[],capability=Object.freeze({offlineOpaqueCapability:true});
 const boundary={plan:null,io:null,consumeCalls:0,consumed:false,assertCalls:0,verified:null};
 const modules=new Map(names.map(name=>[name,new vm.SourceTextModule(sources[name],{context,identifier:name})])),cache=new Map();
 const forbidden=()=>assert.fail('REAL_OS_OR_OLD_ADOPTION_FORBIDDEN');
 async function link(name){
  if(name.startsWith('./')&&modules.has(name.slice(2)))return modules.get(name.slice(2));
  if(cache.has(name))return cache.get(name);
  const values=name==='node:assert/strict'?{default:assert}:name==='node:crypto'?{createHash}:name==='node:child_process'?{spawn:forbidden,execFileSync:forbidden}:name==='node:fs'?{openSync:forbidden,closeSync:forbidden}:name==='node:fs/promises'?{readFile:forbidden,writeFile:forbidden,mkdir:forbidden}:name==='./retained-substrate.mjs'?{consumeVerifiedSubstrate:forbidden,RECOVERY_RUN:'0'.repeat(32)}:name==='./prelogin-recovery.mjs'?{
   // Deliberately strict fake boundary: production DB/helper internals are not
   // executed or claimed proven by these integration tests.
   async consumePreloginRecovery(cap,{plan,io,signal}){boundary.consumeCalls++;assert.equal(cap,capability);assert.equal(plan,boundary.plan,'ORIGINAL_PLAN_REFERENCE_REQUIRED');assert.equal(io,boundary.io);assert.equal(signal,controller.signal);assert.equal(boundary.consumed,false);await Promise.resolve();if(options.consumeReject)throw Error('FAKE_CONSUME_UNCERTAIN');boundary.consumed=true;return copy(boundary.verified);},
   assertPreloginRecoveryConsumed(cap,{plan}){boundary.assertCalls++;assert.equal(cap,capability);assert.equal(plan,boundary.plan);assert.equal(boundary.consumed,true,'FAKE_CAPABILITY_NOT_CONSUMED');}
  }:null;
  assert(values,'UNEXPECTED_IMPORT');const m=new vm.SyntheticModule(Object.keys(values),function(){for(const[k,v]of Object.entries(values))this.setExport(k,v);},{context});cache.set(name,m);return m;
 }
 const dispatch=modules.get('recovery-native-dispatch.mjs');await dispatch.link(link);await dispatch.evaluate();const runtimeModule=modules.get('local-runtime.mjs');await runtimeModule.link(link);await runtimeModule.evaluate();
 const builder=modules.get('recovery-plan.mjs').namespace,phase=builder.RECOVERY_PHASE;
 const proposal=builder.defineRecoveryProposal(copy({task:'A119_UI',runId:run,attemptId:attempt,assemblyManifestSha256:'a'.repeat(64),externalInputsSha256:'b'.repeat(64)}));
 const approval=copy({...proposal,status:'APPROVED',approvalId:'OFFLINE_RUNTIME_RECOVERY',scopeDigest:sha(JSON.stringify(proposal)),oneRun:true,retainedSubstrateReuseApproved:true,automaticPasswordLogin:true,passwordSubmissionByTool:true,normalUiLogin:true,originalForms:true,initialProvisioning:false,formalWrites:false,actorBootstrap:false,passwordReset:false});
 const plan=builder.bindRecoveryPublicPlan(builder.admitRecoveryProposal(proposal,approval),{external:copy({jar:{sha256:modules.get('required-properties.mjs').namespace.configurationJarSha256},toolPath:'/fake-only/bin',jdk21:'/fake-only/java',docker:{socket:'unix:///fake-only/docker.sock',daemonId:'FAKE_DAEMON'},images:{'postgres:16':'sha256:'+'c'.repeat(64),'redis:7':'sha256:'+'d'.repeat(64),'eclipse-temurin:21-jre':'sha256:'+'e'.repeat(64)}}),manifest:copy({files:[]})});plan.outcome=copy(outcome());boundary.plan=plan;
 const networkId=plan.network.id,owner=plan.owner,configPath=plan.runDir+'/backend.properties',classPath=plan.backend.controlPath+'/FenceControl.class';
 const properties=['spring.datasource.url='+plan.pg.jdbcUrl,'spring.datasource.username=jdy','spring.data.redis.host='+plan.redis.host,'spring.data.redis.port=6379','server.port=8080','jdy.dev-auth.enabled=false','spring.profiles.active=local','jdy.inventory.test-adjustment-api.enabled=true','jdy.inventory.test-adjustment-api.allowed-account-set-codes=BLD-TEST'].join('\n')+'\n';
 const files=new Map([[plan.backend.jar,Buffer.from('SYNTHETIC_JAR')],[configPath,Buffer.from(properties)],[classPath,Buffer.from('SYNTHETIC_CLASS')]]);
 plan.inputPins=copy([plan.backend.jar,configPath].map(path=>({path,realpath:path,sha256:sha(files.get(path))})));
 plan.backend.controlDirectory=copy({path:plan.backend.controlPath,realpath:plan.backend.controlPath,files:[{relative:'FenceControl.class',sha256:sha(files.get(classPath))}]});
 plan.backend.phaseConfigs=copy({[phase]:{port:18277,configPath,expectedProperties:properties,sha256:sha(properties)}});
 const network=copy({id:networkId,Id:networkId,Name:plan.network.name,Labels:{'a224.owner':owner},Driver:'bridge',Scope:'local',Options:{}});
 const substrate=plan.containers.map((spec,index)=>({id:index===0?pgId:redisId,role:spec.role,name:spec.name,image:spec.image,startedAt:started,finishedAt:zero,running:true,paused:false,labels:{'a224.owner':owner},securityConfig:{},mounts:spec.mounts.map(m=>({name:m.volume,source:'/fake-only/volumes/'+m.volume,target:m.target,type:'volume',rw:true})),networkMode:networkId,networks:[{name:plan.network.name,id:networkId}],ports:Object.fromEntries(spec.ports.map(p=>[p.containerPort+'/tcp',[{HostIp:p.host,HostPort:String(p.port)}]]))}));
 const allocated=new Map(substrate.map(c=>[c.id,copy(c)]));
 boundary.verified={network,volumes:plan.volumes.map(v=>({id:v.name,Name:v.name,Labels:{'a224.owner':owner},role:v.role})),containers:substrate,proof:{state:'OWNED_PRELOGIN_RECOVERY_READY',attemptId:attempt,runId:run,offlineBoundaryStub:true}};
 let injected=false;const waitPoint=async at=>{await Promise.resolve();events.push(at);if(options.cancelAt===at&&!injected){controller.abort();injected=true;}};
 const backendActual=()=>copy({id:backendId,name:owner+'-'+phase,image:plan.backend.jreImage,startedAt:zero,finishedAt:zero,running:false,paused:false,labels:{'a224.owner':owner},securityConfig:{user:String(process.getuid()),nanoCpus:2000000000,memory:1073741824,pidsLimit:256,capDrop:['ALL'],securityOpt:['no-new-privileges'],readOnly:true,cmd:['java','-jar','/app/app.jar','--spring.config.location=/app/backend.properties','--server.port=8080']},mounts:[{source:plan.backend.jar,target:'/app/app.jar',rw:false},{source:configPath,target:'/app/backend.properties',rw:false},{source:plan.backend.controlPath,target:'/app/control',rw:false},{source:plan.backend.tmpPath,target:'/tmp',rw:true},{source:plan.backend.tmpPath,target:'/run/a112',rw:true}].map(m=>({...m,type:'bind'})),networkMode:networkId,networks:[{name:plan.network.name,id:''}],ports:{'8080/tcp':[{HostIp:'127.0.0.1',HostPort:'18277'}]}});
 const rawIO={
  async persist(value){receipts.push(copy(value));if(value.adoption){assert.equal(boundary.consumed,true);if(options.persistReject)throw Error('FAKE_ADOPTION_PERSIST_UNCERTAIN');}if(value.kind==='pending-backend-container'&&!value.requestDigest)await waitPoint('pending');if(value.kind==='backend-created')await waitPoint('created');},
  async daemonIdentity(){await waitPoint(commands.some(c=>c.args[2]==='create')?'start-daemon':'create-daemon');return plan.docker.daemonId;},
  async inspect(kind,id){if(kind==='network'){await waitPoint('network');assert.equal(id,networkId);return copy(network);}assert.equal(kind,'container');assert(allocated.has(id));return copy(allocated.get(id));},
  exactContainer:runtimeModule.namespace.exactContainerIdentity,matchesAllocation:runtimeModule.namespace.allocationMatches,
  async command(executable,args){commands.push({executable,args:Array.from(args)});assert.equal(executable,'docker');assert.deepEqual(Array.from(args.slice(0,2)),['--host',plan.docker.socket]);const op=args[2];let out='';
   if(op==='create'){assert.equal(args[args.indexOf('--name')+1],owner+'-'+phase);allocated.set(backendId,backendActual());out=backendId;}
   else if(op==='start'){assert.equal(args[3],backendId);const c=allocated.get(backendId);assert(c);c.running=true;c.startedAt=started;c.networks[0].id=networkId;out=backendId;}
   else if(op==='stop'){assert.equal(args.at(-1),backendId);const c=allocated.get(backendId);assert(c);c.running=false;c.finishedAt=finished;out=backendId;}
   else if(op==='rm'){assert.equal(args[3],backendId);assert(allocated.has(backendId));allocated.delete(backendId);out=backendId;}
   else if(op==='ps')out='';else assert.fail('SUBSTRATE_OR_UNKNOWN_DISPATCH');
   return {closed:true,timedOut:false,code:0,signal:null,out:out+'\n',err:''};
  },
  fsIO:{async realpath(path){assert(files.has(path)||[plan.backend.controlPath,plan.backend.tmpPath].includes(path));return path;},async lstat(path){const dir=[plan.backend.controlPath,plan.backend.tmpPath].includes(path);assert(dir||files.has(path));return {mode:dir?0o700:0o600,isFile:()=>!dir,isDirectory:()=>dir,isSymbolicLink:()=>false};},async readFile(path){assert(files.has(path));if(path===plan.backend.jar)await waitPoint('input-pins');return Buffer.from(files.get(path));},async readdir(path){assert.equal(path,plan.backend.controlPath);return [{name:'FenceControl.class',isSymbolicLink:()=>false,isDirectory:()=>false,isFile:()=>true}];}}
 };
 const gate=dispatch.namespace.createRecoveryDispatchGate({plan,io:rawIO,signal:controller.signal});boundary.io=gate.io;const runtime=runtimeModule.namespace.createRuntime(plan,gate.io),backend=runtimeModule.namespace.createBackendContainerPhases(plan,gate.io);
 const adopt=()=>runtime.adoptVerifiedPreloginSubstrate(capability,{signal:controller.signal});const arm=(publication={durable:true})=>gate.arm({capability,runtime,publication});
 return {plan,phase,gate,runtime,backend,controller,commands,receipts,events,boundary,capability,allocated,adopt,arm,get injected(){return injected;},ready:()=>dispatch.namespace.assertRecoveryDispatchReady(plan,controller.signal)};
}

const count=(f,operation)=>f.commands.filter(c=>c.args[2]===operation).length;

test('retained mode forbids real generic provision; real adopt consumes opaque boundary with original plan/io/signal once',async()=>{
 const f=await fixture();await assert.rejects(f.runtime.provision,e=>e.code==='PRELOGIN_PROVISION_FORBIDDEN');assert.equal(f.commands.length,0);assert.equal(f.receipts.length,0);assert.equal(f.boundary.consumeCalls,0);
 const proof=await f.adopt();assert.equal(proof.state,'OWNED_PRELOGIN_RECOVERY_READY');assert.equal(f.boundary.consumeCalls,1);assert(f.boundary.consumed);assert.equal(f.runtime.state.containers.length,2);assert.equal(f.runtime.state.volumes.length,2);assert.equal(f.runtime.state.createReceipts.length,0);assert.equal(f.runtime.state.pending.length,0);assert.equal(f.commands.length,0);assert.equal(f.gate.evidence().armed,false);
 await assert.rejects(f.adopt,e=>e.code==='PRELOGIN_RUNTIME_NOT_EMPTY');assert.equal(f.boundary.consumeCalls,1);f.arm();assert.equal(f.gate.evidence().armed,true);assert.equal(f.boundary.assertCalls,1);
});

test('consume, adoption persistence or durable publication uncertainty cannot arm or dispatch backend create/start',async()=>{
 for(const mode of ['consume','persist','publication','missing-publication','unconsumed']){
  const f=await fixture({consumeReject:mode==='consume',persistReject:mode==='persist'});
  if(['consume','persist'].includes(mode)){await assert.rejects(f.adopt);assert(f.runtime.state.unknown&&f.plan.outcome.retainRequired);assert.throws(()=>f.arm());}
  else if(mode==='unconsumed')assert.throws(()=>f.arm());
  else{await f.adopt();assert.throws(()=>f.arm(mode==='publication'?{durable:false}:null));assert(f.plan.outcome.retainRequired);}
  assert.equal(f.gate.evidence().armed,false);await assert.rejects(()=>f.backend.startBackendContainerPhase(f.phase));assert.equal(count(f,'create'),0);assert.equal(count(f,'start'),0);assert.equal(f.commands.length,0);
 }
});

test('armed real gate permits exactly one owned backend create/start and forbids PG/Redis/network/volume creation',async()=>{
 for(const kind of ['network','volume','pg','redis']){const f=await fixture();await f.adopt();f.arm();const args=['network','volume'].includes(kind)?[kind,'create','forbidden']:(()=>{const c=f.plan.containers.find(x=>x.role===kind);return ['create','--name',c.name,'--network',f.plan.network.id,c.image];})();assert.throws(()=>f.gate.io.command('docker',['--host',f.plan.docker.socket,...args]));assert.equal(f.commands.length,0);assert(f.plan.outcome.retainRequired);}
 const f=await fixture();await f.adopt();f.arm();await f.runtime.assertCurrentIdentity();const current=await f.backend.startBackendContainerPhase(f.phase);assert.equal(current.id,backendId);assert.equal(count(f,'create'),1);assert.equal(count(f,'start'),1);assert.equal(f.gate.evidence().createdId,backendId);assert.equal(f.runtime.state.createReceipts.length,0);
 await f.backend.stopExactBackendContainer();assert.equal(count(f,'stop'),1);assert.equal(count(f,'rm'),1);await assert.rejects(()=>f.backend.startBackendContainerPhase(f.phase));assert.equal(count(f,'create'),1);assert.equal(count(f,'start'),1);assert(f.plan.outcome.retainRequired);assert(f.allocated.has(pgId)&&f.allocated.has(redisId));
});

test('cancellation in real backend awaited steps blocks later create/start while confirmed backend stop/rm remains independent',async()=>{
 for(const point of ['pending','input-pins','network','create-daemon','created','start-daemon']){const f=await fixture({cancelAt:point});await f.adopt();f.arm();await assert.rejects(()=>f.backend.startBackendContainerPhase(f.phase));assert(f.injected,point);assert.equal(count(f,'create'),['created','start-daemon'].includes(point)?1:0,point);assert.equal(count(f,'start'),0,point);assert(f.plan.outcome.retainRequired);}
 const f=await fixture();await f.adopt();f.arm();await f.backend.startBackendContainerPhase(f.phase);f.controller.abort();assert.throws(f.ready);assert(f.plan.outcome.retainRequired);await f.gate.io.command('docker',['--host',f.plan.docker.socket,'ps','-a']);await f.backend.stopExactBackendContainer();assert.equal(count(f,'create'),1);assert.equal(count(f,'start'),1);assert.equal(count(f,'stop'),1);assert.equal(count(f,'rm'),1);assert.equal(f.backend.evidence().current,null);assert(f.allocated.has(pgId)&&f.allocated.has(redisId));assert(f.plan.outcome.retainRequired);
});
