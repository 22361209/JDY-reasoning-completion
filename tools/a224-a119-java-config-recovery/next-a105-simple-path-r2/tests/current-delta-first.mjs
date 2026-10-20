import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import {fileURLToPath} from 'node:url';
const P=path.dirname(path.dirname(fileURLToPath(import.meta.url))),B=path.join(path.dirname(P),'next-a105-simple-path-v1');
const read=rel=>fs.readFile(P+'/'+rel,'utf8'),old=rel=>fs.readFile(B+'/'+rel,'utf8');let checks=0;
const eq=(a,b,label)=>{assert.equal(a,b,label);checks++;},ok=(x,label)=>{assert(x,label);checks++;};
const helper=await read('stage/project/scripts/helpers/a105-owned-restore.mjs'),oldHelper=await old('stage/project/scripts/helpers/a105-owned-restore.mjs');
eq(helper.replace('old_version+(CASE WHEN quantity_changed THEN 1 ELSE 0 END)','old_version+CASE WHEN quantity_changed THEN 1 ELSE 0 END'),oldHelper,'parentheses inverse exact');
const guards=s=>[...new Set([...s.matchAll(/RAISE EXCEPTION '([A-Z0-9_]+)'/g)].map(x=>x[1]))].sort();
eq(JSON.stringify(guards(helper)),JSON.stringify(guards(oldHelper)),'all37guards exact');eq(guards(helper).length,37,'fixed37');
const runtime=await read('stage/scripts/local-runtime.mjs'),prior=await old('stage/scripts/local-runtime.mjs');
const adapter=s=>s.slice(s.indexOf('export function nativeAdapter()'),s.indexOf('export function createRuntime'));
eq(adapter(runtime),adapter(prior),'byte decoder and original10s command contract exact');
const mode=await read('stage/scripts/a105-mode.mjs'),priorMode=await old('stage/scripts/a105-mode.mjs');
const codes=s=>JSON.parse(s.match(/const codes=new Set\((\[.*?\])\);/s)[1]);
eq(JSON.stringify(codes(mode).filter(x=>x!=='DOCKER_OUTCOME_UNKNOWN')),JSON.stringify(codes(priorMode)),'one literal only added');
ok(codes(mode).includes('DOCKER_OUTCOME_UNKNOWN'),'original primary publicly permitted');
for(const [name,code]of [['helper',helper],['runtime',runtime],['mode',mode],['initializer',await read('stage/scripts/a105-initializer.mjs')]]){new vm.SourceTextModule(code,{identifier:name});checks++;}
const clause=runtime.slice(runtime.indexOf(' const docker=async'),runtime.indexOf(' const allocation=async'));
const AsyncFunction=Object.getPrototypeOf(async function(){}).constructor;
const make=new AsyncFunction('io','plan','state','persist','guardA105Command','assertA105CleanupReady','check','fail',clause+'return docker;');
async function scenario({result,privateLogFails=false,stateLogFails=false,psql=true}){
 const events=[],state={unknown:false},plan={docker:{socket:'fixed',daemonId:'daemon'},toolPath:'fixed',commandTimeout:10000};let originalFailCalls=0,calls=0;
 const io={daemonIdentity:async()=>plan.docker.daemonId,command:async(_exe,_args,opts)=>{calls++;eq(opts.timeout,10000,'original10s preserved');return result;},persist:async row=>{events.push({kind:'private',row,unknown:state.unknown});if(privateLogFails)throw Error('synthetic-private-log-write-secret');}};
 const persist=async()=>{events.push({kind:'state',unknown:state.unknown});if(stateLogFails)throw Error('synthetic-state-write-secret');};
 const fail=async c=>{originalFailCalls++;state.unknown=true;throw Object.assign(Error(c),{code:c});};
 const docker=await make(io,plan,state,persist,()=>{},()=>{},(x,c)=>{if(!x)throw Error(c);},fail);let thrown,value;
 try{value=await docker(psql?['exec','-i','fixed-cid','psql']:['inspect','fixed-cid']);}catch(e){thrown=e;}
 return {events,state,thrown,value,originalFailCalls,calls};
}
const failure={code:3,signal:null,closed:true,timedOut:false,out:'on\n',err:'synthetic-private-pg-error'};
const a=await scenario({result:failure});eq(a.thrown.code,'DOCKER_OUTCOME_UNKNOWN','primary code retained');ok(a.state.unknown&&a.events.every(x=>x.unknown),'unknown before all journaling');eq(a.calls,1,'single dispatch');eq(a.events.length,2,'private and original state journal eachonce');eq(JSON.stringify(a.events[0].row),JSON.stringify({kind:'a105-psql-command-failure',...failure}),'only original command fields');
const b=await scenario({result:{...failure,code:null,signal:'SIGKILL',timedOut:true},privateLogFails:true,stateLogFails:true});eq(b.thrown.code,'DOCKER_OUTCOME_UNKNOWN','neither journal failure masks original');ok(b.state.unknown&&b.calls===1,'failed journal still unknown/no retry');
const success=await scenario({result:{...failure,code:0,err:'',out:'fixed-success'}});eq(success.value,'fixed-success','success return unchanged');ok(!success.state.unknown&&success.events.length===0,'success no new log');
const other=await scenario({result:failure,psql:false});eq(other.originalFailCalls,1,'nonpsql original fail path');ok(other.events.length===0,'no new log for nonpsql');
const safe=mode.slice(mode.indexOf('const codes=new Set('),mode.indexOf('export function projectA105Execution')).replace('export function safeA105Failure','function safeA105Failure');const c={A105_FAILURE_STAGES:['BUSINESS_RESTORE']};vm.runInNewContext(safe+'this.safe=safeA105Failure;',c);
// safe function reads only its stage whitelist and fixed code set.
eq(c.safe({code:'DOCKER_OUTCOME_UNKNOWN'},'BUSINESS_RESTORE').code,'DOCKER_OUTCOME_UNKNOWN','known primary safely public');
eq(c.safe({message:'synthetic-password-unknown'},'BUSINESS_RESTORE').code,'A105_UNKNOWN_FAILURE','no arbitrary message released');
const initializer=await read('stage/scripts/a105-initializer.mjs');eq(initializer.replace('pg:55205,redis:64205,backend:19105,frontend:16105','pg:55105,redis:64105,backend:19105,frontend:16105'),await old('stage/scripts/a105-initializer.mjs'),'initializer ports inverse exact');
ok(mode.includes("'3b2c0925b9444acda5ebaf7c102673a2'")&&mode.includes("'47b10e839a8148f095648490750b051d'")&&mode.includes("A105_PACKAGE_OUTPUT+'/r2'+"),'two modes bind newrun and r2output/sharedrootunchanged');
console.log(JSON.stringify({status:'PASS',checks,groups:1,oldTestsRerun:0,actual:0,native:0,DB:0,browser:0,privateReads:0}));
