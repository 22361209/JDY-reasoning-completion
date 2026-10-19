import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {EventEmitter} from 'node:events';
import {randomBytes,createHash} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';

const sourceFile=new URL('../stage/scripts/helpers/a119-late-response-gate.mjs',import.meta.url);
const source=readFileSync(sourceFile,'utf8');
const out='/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-browser-handoff-20261019-0801/evidence';
const front='http://127.0.0.1:51937',api='http://127.0.0.1:51938',bill='A119-OWNED-FAKE';
const original=front+'/api/lists/sales-order-form-list?view=header&keyword=A%20B&page=1&tag=a&tag=b';
const body=Buffer.from(JSON.stringify({rows:[{billNo:bill,unpublishedFixtureField:'kept in body'}],total:1}));
const plain=value=>JSON.parse(JSON.stringify(value));
class Stream extends EventEmitter{
 closed=false;destroyed=false;
 constructor({asyncDestroy=false,holdDestroy=false}={}){super();this.asyncDestroy=asyncDestroy;this.holdDestroy=holdDestroy;}
 naturalClose(){if(!this.closed){this.closed=true;this.emit('close');}}
 destroy(){this.destroyed=true;if(this.holdDestroy)return;if(this.asyncDestroy)setImmediate(()=>this.naturalClose());else this.naturalClose();}
}
class Response extends Stream{
 headersSent=false;writes=[];
 writeHead(status,headers){this.headersSent=true;this.writes.push({kind:'head',status,headers});}
 end(buffer){this.writes.push({kind:'body',bytes:Buffer.from(buffer??[])});this.emit('finish');this.naturalClose();}
}
async function harness({asyncDestroy=false,holdDestroy=false}={}){
 const timers=new Map();let next=0;
 const context=vm.createContext({URL,Buffer,TextDecoder,setTimeout:(fn,ms)=>{assert([15000,5000].includes(ms));timers.set(++next,{fn,ms});return next;},clearTimeout:id=>timers.delete(id)});
 const mod=new vm.SourceTextModule(source,{context,identifier:sourceFile.href});
 await mod.link(specifier=>{const exports=specifier==='node:crypto'?{randomBytes}:specifier==='node:http'?{default:{request(){throw new Error('REAL_HTTP_FORBIDDEN');}}}:null;assert(exports,'unexpected import');return new vm.SyntheticModule(Object.keys(exports),function(){for(const[k,v]of Object.entries(exports))this.setExport(k,v);},{context});});await mod.evaluate();
 const requests=[],tracks=[],abort=new AbortController();let callback,up,socket,incoming;
 const httpIO={request(target,options,fn){callback=fn;up=new Stream({asyncDestroy,holdDestroy});up.end=()=>{};socket=new Stream({asyncDestroy,holdDestroy});requests.push({target:target.href,options});return up;}};
 const gate=mod.namespace.createA119LateResponseGate({frontendOrigin:front,apiOrigin:api,signal:abort.signal,httpIO});
 const controller=gate.open({expectedBillNumbers:[bill]});
 const bound=controller.bindRequest({url:original,method:'GET'});
 const response=new Response({asyncDestroy,holdDestroy});
 const headers={host:'127.0.0.1:51938','x-test':'opaque-forward-only'};
 const args={req:{method:'GET',pipe(request){request.end();return request;}},res:response,url:new URL(bound),target:new URL(new URL(bound).pathname+new URL(bound).search,api),headers,track:Object.fromEntries(['upstream','response','socket'].map(kind=>[kind,object=>{tracks.push({kind,object});return object;}]))};
 const start=changes=>gate.handle({...args,...changes});
 const supply=({status=200,bytes=body,complete=true,event='end',closeTransport=true}={})=>{
  incoming=new Stream({asyncDestroy,holdDestroy});incoming.statusCode=status;incoming.headers={'content-type':'application/json','x-synthetic':'response-header'};incoming.complete=complete;
  up.emit('socket',socket);callback(incoming);
  if(!incoming.closed){incoming.emit('data',bytes);if(!incoming.closed)incoming.emit(event);}
  if(closeTransport){incoming.naturalClose();up.naturalClose();socket.naturalClose();}return incoming;
 };
 const expire=(ms=15000)=>{for(const timer of [...timers.values()])if(timer.ms===ms)timer.fn();};
 const rejects=promise=>assert.rejects(promise,e=>{const projected=mod.namespace.projectA119LateResponseGateFailure(e);assert(projected);assert.deepEqual(Object.keys(projected),['code']);assert.match(projected.code,/^A119_GATE_[A-Z_]+$/);return true;});
 return {gate,controller,bound,response,headers,args,start,supply,requests,tracks,abort,expire,rejects,timers,project:mod.namespace.projectA119LateResponseGateFailure,get incoming(){return incoming;},get upstream(){return up;},get socket(){return socket;}};
}
async function closeFailed(h){await h.rejects(h.controller.close());assert.equal(h.gate.drained(),true);const state=h.gate.state();assert.equal(state.failed,true);assert.equal(state.closed,true);assert.equal(state.bufferBytes,0);assert.equal(state.streamsPending,0);}

test('one exact native GET forwards opaque headers without hold parameter and buffers until real response finish/close',async()=>{
 const h=await harness();assert.equal(h.gate.handles(original),false);assert.equal(h.gate.handles(new URL(h.bound)),true);
 const token=new URL(h.bound).searchParams.get('__a119_hold');assert.match(token,/^[0-9a-f]{48}$/);
 const work=h.start();h.supply();const ready=await h.controller.ready();assert.deepEqual(plain(ready),{status:200,rows:[{billNo:bill}]});
 assert.equal(h.response.writes.length,0);assert.equal(h.requests.length,1);assert.equal(h.requests[0].target,original.replace(front,api));assert.equal(h.requests[0].options.headers,h.headers);assert.equal(h.requests[0].options.maxHeaderSize,16384);assert.equal(h.requests[0].options.agent,false);
 const proof=await h.controller.release();await work;
 assert.equal(proof.released,true);assert.equal(proof.responseFinished,true);assert.equal(proof.naturalClientClose,false);assert.equal(proof.browserRequestTerminalProven,false);assert.equal(proof.bufferCleared,true);assert.equal(proof.streamsClosed,true);
 assert.equal(h.response.writes.length,2);assert.equal(h.response.writes[0].headers,h.incoming.headers);assert.deepEqual(h.response.writes[1].bytes,body);
 const state=h.gate.state();assert.equal(state.phase,'RELEASED');assert.equal(state.bufferBytes,0);assert.equal(state.streamsPending,0);assert.equal(JSON.stringify(state).includes(token),false);assert.equal(JSON.stringify(state).includes('opaque-forward-only'),false);
 assert.deepEqual(plain(await h.controller.close()),{closed:true,drained:true,failed:false,bufferCleared:true,streamsClosed:true});assert.equal(h.gate.drained(),true);assert.equal(h.timers.size,0);
});

test('ready response naturally closed by client is released without writing or manufacturing browser Request terminal',async()=>{
 const h=await harness(),work=h.start();h.supply();await h.controller.ready();h.response.naturalClose();
 const proof=await h.controller.release();await work;assert.equal(h.response.writes.length,0);assert.equal(proof.responseFinished,false);assert.equal(proof.clientClosed,true);assert.equal(proof.naturalClientClose,true);assert.equal(proof.browserRequestTerminalProven,false);assert.equal(h.response.destroyed,false);await h.gate.close();assert.equal(h.gate.drained(),true);
});

test('unknown, duplicate or mismatched control requests never escape to normal upstream forwarding',async()=>{
 const cases=[
  ['unknown nonce',h=>{const url=new URL(h.bound);url.searchParams.set('__a119_hold','0'.repeat(48));return {url};}],
  ['duplicate control',h=>{const url=new URL(h.bound);url.searchParams.append('__a119_hold','0'.repeat(48));return {url};}],
  ['changed original query',h=>{const url=new URL(h.bound);url.searchParams.set('page','2');return {url};}],
  ['wrong method',h=>({req:{...h.args.req,method:'POST'}})],
  ['wrong target',h=>({target:new URL(original.replace(front,api))})]
 ];
 for(const [name,change] of cases){const h=await harness();const changed=change(h);assert.equal(h.gate.handles(changed.url??h.bound),true,name);await h.rejects(h.start(changed));assert.equal(h.requests.length,0,name);await closeFailed(h);}
 const duplicate=await harness(),work=duplicate.start();duplicate.supply();await duplicate.controller.ready();await duplicate.rejects(duplicate.start());await duplicate.rejects(work);assert.equal(duplicate.requests.length,1);assert.equal(duplicate.response.writes.length,0);await closeFailed(duplicate);
 const rebound=await harness();assert.throws(()=>rebound.controller.bindRequest({url:original,method:'GET'}));assert.equal(rebound.requests.length,0);await closeFailed(rebound);
});

test('upstream status, bounded body, exact owned rows and complete transport are required before ready',async()=>{
 const cases=[
  ['status',{status:302}],['oversize',{bytes:Buffer.alloc(1024*1024+1)}],['malformed JSON',{bytes:Buffer.from('{')}],
  ['zero rows',{bytes:Buffer.from('{"rows":[]}')}],['foreign row',{bytes:Buffer.from('{"rows":[{"billNo":"FOREIGN"}]}')}],
  ['two rows',{bytes:Buffer.from(JSON.stringify({rows:[{billNo:bill},{billNo:bill}]}))}],['incomplete',{complete:false}],['aborted',{event:'aborted'}]
 ];
 for(const [name,options] of cases){const h=await harness(),work=h.start();h.supply(options);await h.rejects(h.controller.ready());await h.rejects(work);assert.equal(h.response.writes.length,0,name);assert.equal(h.gate.state().bufferBytes,0,name);await closeFailed(h);}
 const h=await harness(),work=h.start();h.upstream.emit('error',new Error('opaque secret fixture must not appear'));await h.rejects(work);assert.equal(JSON.stringify(h.gate.state()).includes('opaque secret'),false);await closeFailed(h);
});

test('close, signal and total deadline drain immediately but remain sticky failures, never natural cancellation success',async()=>{
 for(const action of ['close','abort','timeout']){
  const h=await harness(),work=h.start();h.supply();await h.controller.ready();
  if(action==='close')await h.rejects(h.gate.close());else if(action==='abort')h.abort.abort();else h.expire();
  await h.rejects(work);await h.rejects(h.controller.release());if(action!=='close')await h.rejects(h.gate.close());
  assert.equal(h.response.writes.length,0);assert.equal(h.response.destroyed,true);assert.equal(h.gate.state().naturalClientClose,false);assert.equal(h.gate.state().failed,true);assert.equal(h.gate.drained(),true);assert.equal(h.gate.state().bufferBytes,0);assert.equal(h.gate.state().streamsPending,0);
 }
 const early=await harness(),work=early.start();early.response.naturalClose();await early.rejects(work);await early.rejects(early.controller.ready());await closeFailed(early);
 writeFileSync(out+'/gate-fake-coverage.json',JSON.stringify({sourceSha256:createHash('sha256').update(source).digest('hex'),sourceRewrittenForVm:false,realServicesStarted:0,realHttpRequests:0,realBrowserRequests:0,testsUseExplicitFakeStreams:true,deadlineMs:15000,bodyLimitBytes:1048576,responseHeaderLimitBytes:16384,coverage:['exact query preservation and nonce stripping','opaque header forwarding','hold before response headers/body','finish plus close release','natural close without synthetic terminal','unknown duplicate and altered control rejection','upstream status body JSON ownership and completeness','sticky close abort timeout drain'],originalBrowserRequestTerminalProven:false},null,2)+'\n');
});

test('close has an independent bounded drain after operation deadline rejection and waits next-turn close events',async()=>{
 const h=await harness({asyncDestroy:true}),work=h.start();h.supply({closeTransport:false});await h.controller.ready();
 assert.equal(h.gate.state().streamsPending,4);h.expire(15000);await h.rejects(work);
 assert.equal(h.gate.state().streamsPending,4);assert.equal(h.gate.state().bufferBytes,0);
 let settled=false;const closing=h.gate.close();closing.then(()=>{settled=true;},()=>{settled=true;});
 for(let i=0;i<20;i++)await Promise.resolve();
 assert.equal(settled,false,'must wait actual asynchronous close events after the business deadline already rejected');assert.equal(h.gate.drained(),false);
 await assert.rejects(closing,e=>h.project(e)?.code==='A119_GATE_TIMEOUT');
 assert.equal(h.gate.state().failed,true);assert.equal(h.gate.state().closed,true);assert.equal(h.gate.drained(),true);assert.equal(h.gate.state().streamsPending,0);assert.equal(h.gate.state().naturalClientClose,false);assert.equal(h.timers.size,0);
 const stuck=await harness({holdDestroy:true}),stuckWork=stuck.start();stuck.supply({closeTransport:false});await stuck.controller.ready();stuck.expire(15000);await stuck.rejects(stuckWork);
 const stuckClose=stuck.gate.close();for(let i=0;i<20;i++)await Promise.resolve();
 assert([...stuck.timers.values()].some(t=>t.ms===5000));stuck.expire(5000);
 await assert.rejects(stuckClose,e=>stuck.project(e)?.code==='A119_GATE_DRAIN_TIMEOUT');assert.equal(stuck.gate.drained(),false);assert.equal(stuck.gate.state().closed,false);assert.equal(stuck.gate.state().failed,true);assert.equal(stuck.gate.state().streamsPending,4);
 for(const object of [stuck.response,stuck.incoming,stuck.upstream,stuck.socket])object.naturalClose();
 writeFileSync(out+'/gate-close-async-proof.json',JSON.stringify({sourceSha256:createHash('sha256').update(source).digest('hex'),operationDeadlineMs:15000,closeDrainDeadlineMs:5000,operationDeadlineAlreadyRejected:true,streamsPendingBeforeActualClose:4,closePromiseStayedPendingBeforeNextTurn:true,actualAsynchronousCloseEventsObserved:true,originalStickyTimeoutRethrownAfterDrain:true,failedAfterDrain:true,drainedAfterActualClose:true,missingCloseEventsRejectedByIndependentDrainDeadline:true,missingCloseEventsNeverReportedDrained:true,naturalCancellationNotSynthesized:true,realIoPerformed:false},null,2)+'\n');
});
