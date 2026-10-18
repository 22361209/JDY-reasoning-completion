import test from 'node:test';
import assert from 'node:assert/strict';
import * as crypto from 'node:crypto';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';

const file=new URL('../stage/scripts/fresh-backend-lifecycle.mjs',import.meta.url);
const source=await readFile(file,'utf8');
const run='f1454aea9d484aeea2479ac98adc1052';
const hash=s=>crypto.createHash('sha256').update(s).digest('hex');
async function fixture(options={}){
 const calls=[],published=[],controller=new AbortController(),capability=Object.freeze({testCapability:true});
 const context=vm.createContext({Object,JSON,Error,Date});
 const module=new vm.SourceTextModule(source,{context,identifier:file.href});
 await module.link(async specifier=>{
  const exports=specifier==='node:crypto'?{createHash:crypto.createHash}:{assertFreshBaseline:(cap,{plan})=>{calls.push('baseline-capability');assert.equal(cap,capability);assert.equal(plan.runId,run);if(options.baselineReject)throw Error('FAKE_PRIVATE_BASELINE');}};
  const keys=Object.keys(exports);return new vm.SyntheticModule(keys,function(){for(const key of keys)this.setExport(key,exports[key]);},{context});
 });await module.evaluate();
 const configuration='fixed-test-configuration';const config={port:18277,configPath:'/private/tmp/test-only/backend.properties',sha256:hash(configuration),expectedProperties:configuration};
 const plan={task:'A119_UI',runId:run,owner:'a224-a119_ui-'+run,resourceOwner:'a224-a119_ui-'+run,resourceMode:'FRESH_OWNED_SUBSTRATE_PRESERVE_PRIOR_FAILURES',budget:{backendContainers:2,backendPeak:1,migrationBackendContainers:1,businessBackendContainers:1},backend:{jarSha256:'daa37ae4174339d7ea0caed281cb0b835712a68726e289554aab8499007e65f1',phaseConfigs:{'a119-ui':config,'a119-migrate':{...config}}},outcome:{sqlUnknown:false,sqlPending:false,httpUnknown:false,httpPending:0,clientUnknown:false,receiptUnknown:false,retainRequired:false},docker:{socket:'unix:///fixed-test-only/docker.sock'},toolPath:'/fixed-test-only/bin'};
 let current=null,phases=0,createReceipt=null;
 const backend={
  evidence:()=>({current,pending:false,unknown:false,phases,createReceipt}),
  startBackendContainerPhase:async phase=>{calls.push('start:'+phase);phases++;current={id:(options.reuseCid?'a':phases===1?'a':'b').repeat(64),phase};createReceipt={closed:true,code:0,returnedID:current.id};return current;},
  observeBackendContainer:async()=>{calls.push('observe');return current;},
  stopExactBackendContainer:async()=>{calls.push('stop-remove');current=null;}
 };
 const io={command:async(tool,args,opts)=>{calls.push('absence');assert.equal(tool,'docker');assert.deepEqual(Array.from(args),['--host',plan.docker.socket,'ps','-a','--no-trunc','--filter','id='+'a'.repeat(64),'--format','{{.ID}}']);assert.equal(opts.timeout,10000);return options.absence??{closed:true,timedOut:false,code:0,err:'',out:''};}};
 const runtime={assertCurrentIdentity:async()=>{calls.push('identity');}};
 const writePublic=async(name,value)=>{calls.push('publish:'+name);published.push({name,value});if(options.cancelPublish===name)controller.abort();if(options.publishThrow)throw Error('FAKE_PRIVATE_RECEIPT');return {durable:options.undurable!==true};};
 const lifecycle=module.namespace.createFreshBackendLifecycle({plan,io,runtime,backend,writePublic,signal:controller.signal});
 return {module,plan,calls,published,controller,capability,lifecycle};
}
const health={status:200,authenticated:false,bodyFinished:true};

test('fixed lifecycle requires migration disappearance and durable baseline before distinct second CID; only two starts',async()=>{
 const f=await fixture();await f.lifecycle.startMigration();const closed=await f.lifecycle.closeMigration(health);assert.equal(closed.exactAbsenceVerified,true);assert.equal(f.calls.filter(x=>x==='absence').length,1);
 const started=await f.lifecycle.startBusiness(f.capability);assert.equal(started.sameJarAndConfiguration,true);assert.notEqual(started.id,started.migrationBackendId);assert.equal(started.businessRestartNoWriteProven,false);
 assert.deepEqual(f.calls.filter(x=>x.startsWith('start:')),['start:a119-migrate','start:a119-ui']);assert.equal(f.calls.filter(x=>x==='absence').length,2);assert(f.calls.indexOf('publish:migration-backend-closed.json')<f.calls.indexOf('baseline-capability'));
 await assert.rejects(f.lifecycle.startBusiness(f.capability));assert.equal(f.calls.filter(x=>x.startsWith('start:')).length,2);assert.equal(f.plan.outcome.retainRequired,true);
});

test('closed migration with nonempty/unknown absence or failed receipt never permits business start',async()=>{
 const cases=[{absence:{closed:true,timedOut:false,code:0,err:'',out:'a'.repeat(64)+'\n'}},{absence:{closed:true,timedOut:false,code:0,err:' ',out:''}},{absence:{closed:false,timedOut:false,code:0,err:'',out:''}},{absence:{closed:true,timedOut:true,code:0,err:'',out:''}},{absence:{closed:true,timedOut:false,code:1,err:'',out:''}},{undurable:true},{publishThrow:true},{cancelPublish:'migration-backend-closed.json'}];
 for(const options of cases){const f=await fixture(options);await f.lifecycle.startMigration();let error;try{await f.lifecycle.closeMigration(health);}catch(e){error=e;}assert(error);const projection=f.module.namespace.projectFreshBackendFailure(error);assert(projection&&projection.code.startsWith('FRESH_BACKEND_'));assert(!JSON.stringify(projection).includes('FAKE_PRIVATE'));await assert.rejects(f.lifecycle.startBusiness(f.capability));assert.deepEqual(f.calls.filter(x=>x.startsWith('start:')),['start:a119-migrate']);assert.equal(f.plan.outcome.retainRequired,true);}
});

test('scope/config/baseline/cancellation drift and reused container identity retain without a third launch',async()=>{
 for(const mode of ['wrong-scope','different-config','cancel-before','baseline-reject','cid-reused']){const f=await fixture({baselineReject:mode==='baseline-reject',reuseCid:mode==='cid-reused'});
  if(mode==='wrong-scope')f.plan.resourceOwner='foreign';if(mode==='different-config')f.plan.backend.phaseConfigs['a119-migrate']={...f.plan.backend.phaseConfigs['a119-migrate'],sha256:'0'.repeat(64)};if(mode==='cancel-before')f.controller.abort();
  if(['wrong-scope','different-config','cancel-before'].includes(mode)){await assert.rejects(f.lifecycle.startMigration());assert.equal(f.calls.filter(x=>x.startsWith('start:')).length,0);}
  else{await f.lifecycle.startMigration();await f.lifecycle.closeMigration(health);await assert.rejects(f.lifecycle.startBusiness(f.capability));assert.equal(f.calls.filter(x=>x==='start:a119-ui').length,mode==='cid-reused'?1:0);}
  assert.equal(f.plan.outcome.retainRequired,true);
 }
});
