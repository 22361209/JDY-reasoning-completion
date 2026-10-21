import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {parseDockerInspect,allocationMatches,containerNetworkMatches,startedContainerMatchesCreated,backendBindingMatches,createRuntime,concreteNativeIO} from '../stage/scripts/local-runtime.mjs';
import {allocationMatches as oldAllocation} from '../../next-a153-combined-r1/stage/scripts/local-runtime.mjs';
import {safeA153Failure,preserveA153Failure} from '../stage/scripts/a153-failure.mjs';
const F='/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a153-driver-cleanup-20261021-1939';
const snapshot=JSON.parse(fs.readFileSync(F+'/CLEANUP-SNAPSHOT.json'));
const raw=snapshot.container,net=snapshot.network,owner='a153-bf20d749543d487080e15f728c3e292e';
const parsed=parseDockerInspect(JSON.stringify([raw]));
const spec={name:owner+'-pg',role:'pg',image:raw.Image,ports:[{host:'127.0.0.1',port:54281,containerPort:5432}],mounts:[{volume:owner+'-pgdata',target:'/var/lib/postgresql/data'}],initialEnvNames:['POSTGRES_USER','POSTGRES_DB','POSTGRES_PASSWORD'],args:[]};
const base={owner,network:{name:owner+'-net',id:net.Id}};
function started(a){const b=structuredClone(a);b.status='running';b.running=true;b.startedAt='2026-10-21T11:05:05.000000001Z';b.networks[0].id=net.Id;return b;}

test('same retained real created-container projection fails old predicate and passes guarded creation lifecycle',()=>{
 assert.equal(parsed.status,'created');assert.equal(parsed.networks[0].id,'');assert.equal(parsed.networkMode,net.Id);
 assert.equal(oldAllocation('container',spec,parsed,base),false);assert.equal(allocationMatches('container',spec,parsed,base),true);
 assert.equal(containerNetworkMatches(parsed,base,'started'),false);
});
const negativeCases={
 'foreign-network-mode':a=>{a.networkMode='c'.repeat(64);},
 'foreign-reported-network':a=>{a.networks[0].id='c'.repeat(64);},
 'foreign-network-name':a=>{a.networks[0].name='foreign';},
 'second-network':a=>{a.networks.push({name:'foreign',id:'c'.repeat(64)});},
 'previously-started':a=>{a.startedAt='2026-10-21T11:05:04Z';},
 'running-with-empty-network':a=>{a.running=true;a.status='running';},
 'paused':a=>{a.paused=true;},
 'wrong-name':a=>{a.name='foreign';},
 'wrong-image':a=>{a.image='sha256:'+'b'.repeat(64);},
 'wrong-owner':a=>{a.labels['a224.owner']='foreign';},
 'wrong-volume':a=>{a.mounts[0].name='foreign';},
 'wrong-mount-mode':a=>{a.mounts[0].rw=false;},
 'wrong-port':a=>{a.ports['5432/tcp'][0].HostPort='54282';},
 'non-loopback-port':a=>{a.ports['5432/tcp'][0].HostIp='0.0.0.0';},
 'extra-loopback-port':a=>{a.ports['9999/tcp']=[{HostIp:'127.0.0.1',HostPort:'54282'}];}
};
for(const [name,mutate] of Object.entries(negativeCases))test('created lifecycle rejects '+name,()=>{
 const bad=structuredClone(parsed);mutate(bad);assert.equal(allocationMatches('container',spec,bad,base),false);
});
test('post-start requires resolved exact network and frozen creation identity',()=>{
 const good=started(parsed);assert.equal(startedContainerMatchesCreated(parsed,good,base),true);
 for(const key of ['image','name','id','networkMode','createdAt']){const bad=structuredClone(good);bad[key]='foreign';assert.equal(startedContainerMatchesCreated(parsed,bad,base),false);}
 for(const id of ['', 'c'.repeat(64)]){const bad=structuredClone(good);bad.networks[0].id=id;assert.equal(startedContainerMatchesCreated(parsed,bad,base),false);}
});
test('backend creation and start use the same lifecycle guard without changing bind-mount requirements',()=>{
 const plan={...base,admission:{source:'A153'},backend:{jar:'/synthetic/jar',controlPath:'/synthetic/control',tmpPath:'/synthetic/tmp'}};
 const phase={configPath:'/synthetic/backend.properties',port:19280};
 const c=structuredClone(parsed);c.mounts=[['/synthetic/jar','/app/app.jar',false],['/synthetic/backend.properties','/app/backend.properties',false],['/synthetic/control','/app/control',false],['/synthetic/tmp','/tmp',true]].map(([source,target,rw])=>({type:'bind',source,target,rw}));c.ports={'8080/tcp':[{HostIp:'127.0.0.1',HostPort:'19280'}]};
 assert.equal(backendBindingMatches(c,plan,phase),true);const s=started(c);assert.equal(backendBindingMatches(s,plan,phase),true);assert.equal(startedContainerMatchesCreated(c,s,plan),true);
 s.mounts[0].rw=true;assert.equal(backendBindingMatches(s,plan,phase),false);assert.equal(startedContainerMatchesCreated(c,s,plan),false);
});
function model({badAllocation=false,commandError=false,streamError=false,persistFailure=false,postStartDrift=false}={}){
 const plan={...base,network:{name:base.network.name},approvedDriver:true,admission:{approved:true,source:'A153',futureApprovalId:'synthetic',userCount:4,approvedUserLimit:4},docker:{socket:'unix:///synthetic/socket',daemonId:'synthetic-daemon'},runDir:'/private/tmp/synthetic-a153',toolPath:'/synthetic',commandTimeout:1000,volumes:[{name:owner+'-pgdata'},{name:owner+'-redisdata'}],containers:[structuredClone(spec),{name:owner+'-redis',role:'redis',image:'sha256:'+'d'.repeat(64),ports:[{host:'127.0.0.1',port:63281,containerPort:6379}],mounts:[{volume:owner+'-redisdata',target:'/data'}],args:['redis-server','--appendonly','no']}],backend:{jdk21:'/synthetic/java',jarSha256:'e'.repeat(64),sourceIsolated:true,noFormalWrites:true,port:19280},privateInitialEnv:{POSTGRES_USER:'jdy',POSTGRES_DB:'postgres',POSTGRES_PASSWORD:'synthetic-nonsecret-value'}};
 const raws=new Map([[raw.Id,structuredClone(raw)]]);const redis=structuredClone(raw);redis.Id='f'.repeat(64);redis.Name='/'+owner+'-redis';redis.Image=plan.containers[1].image;redis.Mounts[0].Name=owner+'-redisdata';redis.Mounts[0].Destination='/data';redis.HostConfig.PortBindings={'6379/tcp':[{HostIp:'127.0.0.1',HostPort:'63281'}]};raws.set(redis.Id,redis);
 const calls=[],journal=[];
 const mockExec=(exe,args)=>{
  if(args.includes('info'))return 'synthetic-daemon\n';
  const ix=args.indexOf('inspect'),kind=args[ix-1],id=args[ix+1];
  if(kind==='network')return JSON.stringify([net]);
  if(kind==='volume')return JSON.stringify([snapshot.volumes.find(v=>v.Name===id)]);
  const r=structuredClone(raws.get(id));if(badAllocation&&r.Id===raw.Id)r.Mounts[0].RW=false;
  if(postStartDrift&&r.State.Running)r.NetworkSettings.Networks[net.Name].NetworkID='c'.repeat(64);
  return JSON.stringify([r]);
 };
 const io=concreteNativeIO(plan,async state=>{journal.push(structuredClone(state));if(persistFailure&&state.unknown)throw Object.assign(Error('unexported private error'),{code:'EIO'});},mockExec);
 io.command=async(exe,args)=>{
  const a=args.slice(2);calls.push(a);
  if(a[0]==='network')return {closed:true,code:0,out:net.Id};
  if(a[0]==='volume')return {closed:true,code:0,out:a.at(-1)};
  if(a[0]==='create'){
   if(commandError||streamError)return {closed:true,code:streamError?null:125,out:'',err:'unexported detail',...(streamError?{streamError:'A153_STDIN_STREAM_ERROR'}:{})};
   return {closed:true,code:0,out:a.includes(spec.name)?raw.Id:redis.Id};
  }
  if(a[0]==='start'){const r=raws.get(a[1]);r.State.Running=true;r.State.Status='running';r.State.StartedAt='2026-10-21T11:05:05.000000001Z';r.NetworkSettings.Networks[net.Name].NetworkID=net.Id;return {closed:true,code:0,out:a[1]};}
  throw Error('unexpected synthetic command');
 };
 return {runtime:createRuntime(plan,io),calls,journal};
}
test('actual provision function retains all creation guards and verifies both post-start identities in pure IO model',async()=>{
 const m=model();await m.runtime.provision();assert.equal(m.runtime.state.containers.length,2);assert(m.runtime.state.containers.every(c=>c.running&&c.networks[0].id===net.Id));assert.equal(m.calls.filter(c=>c[0]==='start').length,2);
});
for(const [name,options,code] of [
 ['identity mismatch',{badAllocation:true},'ALLOCATION_IDENTITY_UNKNOWN'],
 ['command failure',{commandError:true},'DOCKER_OUTCOME_UNKNOWN'],
 ['stdin stream failure',{streamError:true},'A153_STDIN_STREAM_ERROR']
])test('first '+name+' has exact safe code and stops before start',async()=>{
 const m=model(options);await assert.rejects(m.runtime.provision(),e=>{assert.equal(e.code,code);assert.deepEqual(e.a153FirstFailure,{stage:'SUBSTRATE_ALLOCATION_CONTAINER',phase:null,code});assert.equal(JSON.stringify(e.a153FirstFailure).includes('unexported'),false);return true;});assert.equal(m.calls.filter(c=>c[0]==='start').length,0);
});
test('failed error journal and cleanup do not replace the original allocation error',async()=>{
 const m=model({badAllocation:true,persistFailure:true});await assert.rejects(m.runtime.provision(),e=>{assert.equal(e.code,'ALLOCATION_IDENTITY_UNKNOWN');assert.equal(e.a153CleanupFailures[0].code,'A153_ALLOCATION_FAILURE_JOURNAL_WRITE_FAILED');preserveA153Failure(e,Object.assign(Error('secondary private text'),{code:'A153_NATIVE_CLEANUP_RETAINED'}),'CLOSE');assert.equal(e.a153FirstFailure.code,'ALLOCATION_IDENTITY_UNKNOWN');assert.equal(e.a153CleanupFailures.length,2);return true;});
});
test('post-start drift is refused before created identities are replaced',async()=>{
 const m=model({postStartDrift:true});await assert.rejects(m.runtime.provision(),e=>e.code==='CONTAINER_START_UNKNOWN');assert(m.runtime.state.containers.every(c=>c.status==='created'));
});
test('receiver retains fixed native codes, rejects arbitrary text and preserves first aggregate cause',()=>{
 for(const code of ['ALLOCATION_IDENTITY_UNKNOWN','DOCKER_OUTCOME_UNKNOWN','NETWORK_UNKNOWN','CONTAINER_START_UNKNOWN','BACKEND_CONTAINER_OUTCOME_UNKNOWN','EIO'])assert.equal(safeA153Failure(Object.assign(Error('private detail'),{code}),'S').code,code);
 const e=new AggregateError([Object.assign(Error('private first'),{code:'DOCKER_OUTCOME_UNKNOWN'}),Error('private secondary')],'private aggregate');assert.equal(safeA153Failure(e,'S').code,'DOCKER_OUTCOME_UNKNOWN');assert.deepEqual(safeA153Failure(Error('private unexpected text'),'S'),{stage:'S',phase:null,code:'A153_OPERATION_FAILED'});
});
