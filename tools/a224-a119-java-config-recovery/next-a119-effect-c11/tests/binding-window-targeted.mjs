import assert from 'node:assert/strict';
import vm from 'node:vm';
import {EventEmitter} from 'node:events';
import {types} from 'node:util';
import {createHash} from 'node:crypto';
import {openSync,closeSync,fstatSync,lstatSync,readSync,realpathSync,constants} from 'node:fs';

// Literal public-only readset. Runtime modules are not imported into the host.
const pins=[
  {
    "path": "/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository/tools/a224-a119-java-config-recovery/next-a119-binding-window-r6/stage/scripts/helpers/a119-late-response-gate.mjs",
    "sha256": "9f4c97f1ef0d36fbbf5a4b0258a406ba48b41d1a29ed6e428e9794087be865f9",
    "bytes": 12150
  },
  {
    "path": "/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository/tools/a224-a119-java-config-recovery/next-a119-binding-window-r6/stage/project/scripts/helpers/a119-late-read.mjs",
    "sha256": "b5abfa32a23f812bf02bbc4f0e09cc9755834764fcf87e029ae66ddaa67b1f4d",
    "bytes": 9554
  },
  {
    "path": "/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository/tools/a224-a119-java-config-recovery/next-a119-binding-window-r6/stage/project/scripts/helpers/a119-late-read-transport.mjs",
    "sha256": "e6164acfb05a64c3602bb0672ad12fb4341a490467dfcb69c6024c07c8ec8a57",
    "bytes": 1294
  },
  {
    "path": "/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository/tools/a224-a119-java-config-recovery/next-a119-binding-window-r6/stage/project/scripts/helpers/a119-late-read-diagnostics.mjs",
    "sha256": "c3904c90d8fef3d0a70fc9d835171898db16cd4d6d2975385776803971f8e506",
    "bytes": 3248
  }
];
function loadSources(){return pins.map(row=>{
 assert.equal(realpathSync(row.path),row.path);const before=lstatSync(row.path,{bigint:true});
 assert(before.isFile()&&!before.isSymbolicLink()&&before.size===BigInt(row.bytes)&&row.bytes<=65536);
 const fd=openSync(row.path,constants.O_RDONLY|constants.O_NOFOLLOW);let bytes;
 try{
  const inside=fstatSync(fd,{bigint:true});for(const k of ['dev','ino','size','mtimeNs','ctimeNs'])assert.equal(inside[k],before[k]);
  bytes=Buffer.alloc(row.bytes+1);let n=0,got;do{got=readSync(fd,bytes,n,bytes.length-n,null);n+=got;}while(got>0&&n<bytes.length);
  assert.equal(n,row.bytes);const after=fstatSync(fd,{bigint:true});for(const k of ['dev','ino','size','mtimeNs','ctimeNs'])assert.equal(after[k],before[k]);
 }finally{closeSync(fd);}
 const after=lstatSync(row.path,{bigint:true});for(const k of ['dev','ino','size','mtimeNs','ctimeNs'])assert.equal(after[k],before[k]);
 bytes=bytes.subarray(0,row.bytes);assert.equal(createHash('sha256').update(bytes).digest('hex'),row.sha256);return bytes.toString('utf8');
});}
let sources;
const front='http://127.0.0.1:51937',api='http://127.0.0.1:51938',bill='A119-OWNED-SYNTHETIC';
const url=front+'/api/lists/sales-order-form-list?view=header&page=1';
const body=Buffer.from(JSON.stringify({rows:[{billNo:bill}],total:1}));
const tick=async()=>{for(let i=0;i<100;i++)await Promise.resolve();};
class Stream extends EventEmitter{
 closed=false;destroyed=false;
 naturalClose(){if(!this.closed){this.closed=true;this.emit('close');}}
 destroy(){this.destroyed=true;this.naturalClose();}
}
class Response extends Stream{
 headersSent=false;writes=[];
 writeHead(status,headers){this.headersSent=true;this.writes.push({status,headers});}
 end(bytes){this.writes.push({bytes:Buffer.from(bytes??[])});this.emit('finish');this.naturalClose();}
}
async function harness({helper=false}={}){
 const timers=new Map();let serial=0,ticks=0;
 const context=vm.createContext({URL,Buffer,TextDecoder,performance:{now:()=>++ticks},
  setTimeout:(fn,ms)=>{assert([15000,5000].includes(ms));timers.set(++serial,{fn,ms});return serial;},clearTimeout:id=>timers.delete(id)});
 const modules=sources.map((text,i)=>new vm.SourceTextModule(text,{context,identifier:pins[i].path}));
 const builtins=new Map();const linker=(specifier)=>{
  if(specifier==='./a119-late-read-transport.mjs')return modules[2];
  if(specifier==='./a119-late-read-diagnostics.mjs')return modules[3];
  assert(['node:http','node:assert/strict','node:util'].includes(specifier));
  if(!builtins.has(specifier)){
   const exports=specifier==='node:http'?{default:{request(){throw new Error('REAL_HTTP_FORBIDDEN');}}}:specifier==='node:assert/strict'?{default:assert}:{types};
   builtins.set(specifier,new vm.SyntheticModule(Object.keys(exports),function(){for(const[k,v]of Object.entries(exports))this.setExport(k,v);},{context}));
  }return builtins.get(specifier);
 };
 await modules[0].link(linker);await modules[0].evaluate();
 if(helper){await modules[1].link(linker);await modules[1].evaluate();}
 let callback,up,socket,incoming;const requests=[],tracks=[];
 const httpIO={request(target,options,fn){assert.equal(target.href,url.replace(front,api));assert.equal(options.method,'GET');assert.equal(options.maxHeaderSize,16384);assert.equal(options.agent,false);callback=fn;up=new Stream();up.end=()=>{};socket=new Stream();requests.push(true);return up;}};
 const gate=modules[0].namespace.createA119LateResponseGate({frontendOrigin:front,apiOrigin:api,httpIO});
 const response=new Response();const opaqueHeaders={'x-synthetic':'opaque'};
 const args={req:{method:'GET',pipe(request){request.end();return request;}},res:response,url:new URL(url),target:new URL(url.replace(front,api)),headers:opaqueHeaders,track:Object.fromEntries(['upstream','response','socket'].map(kind=>[kind,object=>{tracks.push(kind);return object;}]))};
 const start=changes=>gate.handle({...args,...changes});
 const supply=async()=>{await tick();assert.equal(typeof callback,'function');incoming=new Stream();incoming.statusCode=200;incoming.headers={'content-type':'application/json'};incoming.complete=true;up.emit('socket',socket);callback(incoming);incoming.emit('data',body);incoming.emit('end');incoming.naturalClose();up.naturalClose();socket.naturalClose();};
 const expire=()=>{for(const item of [...timers.values()])if(item.ms===15000)item.fn();};
 const h={gate,response,start,supply,expire,timers,requests,tracks,modules,project:modules[0].namespace.projectA119LateResponseGateFailure};
 if(helper){
  const browserContext=new EventEmitter(),page=new EventEmitter();const frame={page:()=>page};
  page.context=()=>browserContext;page.mainFrame=()=>frame;page.url=()=>front+'/';browserContext.pages=()=>[page];
  const old={url:()=>url,method:()=>'GET',frame:()=>frame,resourceType:()=>'fetch',redirectedFrom:()=>null,redirectedTo:()=>null,failure:()=>({errorText:'net::ERR_ABORTED'})};
  let diagnosticFailed=false;const diagnostics=[];
  h.transport=modules[2].namespace.registerA119LateReadTransport(page,gate);
  h.diagnostic=modules[3].namespace.registerA119LateReadDiagnostics(page,{onRecord:row=>{diagnostics.push(row);},onFailure:()=>{diagnosticFailed=true;}});
  h.late=await modules[1].namespace.prepareA119LateRead(page,{expectedBillNumbers:[bill]});
  Object.assign(h,{browserContext,page,frame,old,diagnostics,diagnosticFailed:()=>diagnosticFailed});
 }else h.controller=gate.open({expectedBillNumbers:[bill]});
 return h;
}
async function failedClose(h){await assert.rejects(h.gate.close());assert.equal(h.gate.drained(),true);assert.equal(h.gate.state().failed,true);assert.equal(h.gate.state().bufferBytes,0);assert.equal(h.gate.state().streamsPending,0);assert.equal(h.timers.size,0);}
async function helperReady(h){h.browserContext.emit('request',h.old);const work=h.start();work.catch(()=>{});await h.supply();await h.late.ready();assert.equal(h.gate.state().bindingFrozen,true);assert.equal(h.gate.state().browserBindingCount,1);assert.equal(h.gate.state().proxyBindingCount,1);return {work};}
const results=[];
async function vector(name,run){await run();results.push({name,passed:true});}
async function main(){
 sources=loadSources();
 await vector('premature_freeze_sticky',async()=>{const h=await harness();let first;assert.throws(()=>h.controller.freezeBinding(),e=>{first=e;return h.project(e)?.code==='A119_GATE_ORDINARY_ASSOCIATION';});assert.throws(()=>h.controller.bindRequest({url,method:'GET'}),e=>e===first);await failedClose(h);});
 await vector('mismatched_pair_sticky',async()=>{const h=await harness();h.controller.bindRequest({url,method:'GET'});await assert.rejects(h.start({url:new URL(url.replace('page=1','page=2')),target:new URL(url.replace(front,api).replace('page=1','page=2'))}),e=>h.project(e)?.code==='A119_GATE_ORDINARY_ASSOCIATION');assert.throws(()=>h.controller.freezeBinding(),e=>h.project(e)?.code==='A119_GATE_ORDINARY_ASSOCIATION');assert.equal(h.requests.length,0);await failedClose(h);});
 await vector('duplicate_browser_sticky',async()=>{const h=await harness();h.controller.bindRequest({url,method:'GET'});assert.throws(()=>h.controller.bindRequest({url,method:'GET'}),e=>h.project(e)?.code==='A119_GATE_BIND_ONCE');assert.equal(h.gate.state().browserBindingCount,2);assert.throws(()=>h.controller.freezeBinding(),e=>h.project(e)?.code==='A119_GATE_BIND_ONCE');await failedClose(h);});
 await vector('duplicate_proxy_before_freeze_sticky',async()=>{const h=await harness();h.controller.bindRequest({url,method:'GET'});const work=h.start();work.catch(()=>{});await h.supply();await h.controller.ready();await assert.rejects(h.start(),e=>h.project(e)?.code==='A119_GATE_HANDLE_ONCE');await assert.rejects(work);assert.equal(h.gate.state().proxyBindingCount,2);assert.throws(()=>h.controller.freezeBinding(),e=>h.project(e)?.code==='A119_GATE_HANDLE_ONCE');await failedClose(h);});
 await vector('freeze_only_once',async()=>{const h=await harness();h.controller.bindRequest({url,method:'GET'});const work=h.start();work.catch(()=>{});await h.supply();await h.controller.ready();const proof=h.controller.freezeBinding();assert.equal(proof.bindingFrozen,true);assert.equal(proof.browserBindingCount,1);assert.equal(proof.proxyBindingCount,1);assert.throws(()=>h.controller.freezeBinding(),e=>h.project(e)?.code==='A119_GATE_ORDINARY_ASSOCIATION');await assert.rejects(work);await failedClose(h);});
 for(const terminal of ['finished','aborted'])await vector('postfreeze_passthrough_original_'+terminal,async()=>{
  const h=await harness({helper:true});const {work}=await helperReady(h);
  assert.equal(h.browserContext.listenerCount('request'),0);assert.equal(h.page.listenerCount('requestfinished'),1);assert.equal(h.page.listenerCount('requestfailed'),1);
  const later={...h.old,url:()=>url.replace('page=1','page=2')};h.browserContext.emit('request',later);assert.equal(h.gate.handles(later.url()),false);assert.equal(h.gate.state().browserBindingCount,1);assert.equal(h.gate.state().proxyBindingCount,1);
  assert.equal(h.gate.handles(front+'/?__a119_hold=forbidden'),true);h.late.markSwitchStarted();h.page.emit('framenavigated',h.frame);
  if(terminal==='aborted')h.response.naturalClose();let settled=false;const released=h.late.releaseAfterSwitch();released.then(()=>{settled=true;},()=>{settled=true;});await tick();
  assert.equal(h.gate.state().phase,'RELEASED');assert.equal(h.gate.state().streamsPending,0);assert.equal(h.gate.state().bufferBytes,0);assert.equal(settled,false,'server release must not synthesize Browser Request terminal');
  h.page.emit(terminal==='finished'?'requestfinished':'requestfailed',h.old);const outcome=await released;await work;
  assert.equal(outcome.bindingFrozen,true);assert.equal(outcome.browserBindingCount,1);assert.equal(outcome.proxyBindingCount,1);assert.equal(outcome.frontendConsumptionProven,false);assert.equal(outcome.transport,terminal==='finished'?'transport-finished':'cancelled-on-account-switch');
  if(terminal==='finished'){assert.equal(h.response.writes[0].status,200);assert(h.response.writes[1].bytes.equals(body));}else assert.equal(h.response.writes.length,0);
  await h.late.close();await h.transport.drain();await h.transport.release();await h.diagnostic.drain();await h.diagnostic.release();assert.equal(h.diagnosticFailed(),false);assert.equal(h.gate.drained(),true);assert.equal(h.timers.size,0);assert.equal(h.page.listenerCount('requestfinished'),0);assert(h.diagnostics.some(row=>row.phase==='ORIGINAL_TERMINAL'));
 });
 await vector('original_redirect_afterfreeze_refused',async()=>{const h=await harness({helper:true});const {work}=await helperReady(h);h.late.markSwitchStarted();const released=h.late.releaseAfterSwitch();released.catch(()=>{});await tick();assert.equal(h.gate.state().phase,'RELEASED');h.old.redirectedTo=()=>({});h.page.emit('requestfinished',h.old);await assert.rejects(released,e=>e.code==='A119_LATE_READ_REDIRECT');await work;await h.late.close();assert.equal(h.gate.drained(),true);await h.diagnostic.drain();await h.diagnostic.release();});
 await vector('missing_original_terminal_never_passes',async()=>{const h=await harness({helper:true});const {work}=await helperReady(h);h.late.markSwitchStarted();let settled=false;const released=h.late.releaseAfterSwitch();released.then(()=>{settled=true;},()=>{settled=true;});await tick();assert.equal(h.gate.state().phase,'RELEASED');assert.equal(settled,false);h.expire();await assert.rejects(released,e=>e.code==='A119_LATE_READ_TIMEOUT');await work;await h.late.close();assert.equal(h.gate.drained(),true);assert.equal(h.timers.size,0);await h.diagnostic.drain();await h.diagnostic.release();});
 return {kind:'A119_BINDING_WINDOW_TARGETED_PURE',passed:true,vectors:results,sourceBound:true,explicitFakeHttp:true,fakeBrowserObjects:true,network:0,browser:0,DB:0,native:0,private:0,wholeAccepted:false};
}
let watchdog;
try{const result=await Promise.race([main(),new Promise((_,reject)=>{watchdog=setTimeout(()=>reject(new Error('PURE_DEADLINE')),30000);})]);console.log(JSON.stringify(result));}
catch{console.log(JSON.stringify({kind:'A119_BINDING_WINDOW_TARGETED_PURE',passed:false,completedVectors:results,failedVectorIndex:results.length,rawErrorExported:false}));process.exitCode=1;}
finally{clearTimeout(watchdog);}
