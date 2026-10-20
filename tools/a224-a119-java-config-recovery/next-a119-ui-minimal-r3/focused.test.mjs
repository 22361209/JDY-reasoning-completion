// New seams only: pure/memory transports, no listening sockets or browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {fixedProtocol,forwardDecision,makeForwardHandler,normalProxyLaunchOptions,createPassiveScopeObservation,classifyPair,ACTUAL_READY} from './two-arm-candidate.mjs';
import {createA119LateResponseGate} from './fixed-response-gate.mjs';
import {createNativeNetworkObserver} from './bound-request-observer.mjs';

const protocol=fixedProtocol({frontendOrigin:'http://127.0.0.1:51947',apiOrigin:'http://127.0.0.1:51948',guardOrigin:'http://127.0.0.1:51949',nonce:'ab'.repeat(24)});
function res(){const r=new PassThrough();r.writeHead=s=>{r.status=s;};return r;}
test('fixed forwarding gate rejects exact mismatches before any upstream call',()=>{
 let calls=0;const counts={accepted:0,rejected:0,errors:0,invalidUpstream:0};
 const handler=makeForwardHandler(protocol,{phase:()=> 'OLD',counts,request:()=>{calls++;return new PassThrough();}});
 const invalid=[['CONNECT',protocol.boundUrl,new URL(protocol.frontendOrigin).host],['POST',protocol.boundUrl,new URL(protocol.frontendOrigin).host],['GET',protocol.boundUrl,'evil.invalid'],['GET',protocol.frontendOrigin+protocol.listPath,new URL(protocol.frontendOrigin).host],['GET',protocol.boundUrl+'&extra=1',new URL(protocol.frontendOrigin).host],['GET',protocol.boundUrl.replace('abab','cdef'),new URL(protocol.frontendOrigin).host],['GET','http://127.0.0.1:51948'+protocol.boundPath,new URL(protocol.frontendOrigin).host],['GET',protocol.frontendOrigin+'/a/../'+protocol.boundPath,new URL(protocol.frontendOrigin).host]];
 for(const [method,url,host]of invalid){const req=new PassThrough();Object.assign(req,{method,url,headers:{host}});const response=res();handler(req,response);assert.equal(response.status,403);}
 assert.equal(calls,0);assert.equal(counts.rejected,invalid.length);
 assert.equal(forwardDecision(protocol,{method:'GET',url:protocol.boundUrl,host:new URL(protocol.frontendOrigin).host},'OLD'),true);
 const req=new PassThrough();Object.assign(req,{method:'GET',url:protocol.boundUrl,headers:{host:new URL(protocol.frontendOrigin).host}});handler(req,res());req.end();assert.equal(calls,1);
});
test('two fresh gates bind the same nonce URL and preserve unchanged close limit',async()=>{
 const a=createA119LateResponseGate({...protocol,diagnosticNonce:protocol.nonce}),b=createA119LateResponseGate({...protocol,diagnosticNonce:protocol.nonce});
 try{
  const urls=[a,b].map(g=>g.open({expectedBillNumbers:['SYNTHETIC-A119-OWNED-ONE']}).bindRequest({url:protocol.frontendOrigin+protocol.listPath,method:'GET'}));assert.deepEqual(urls,[protocol.boundUrl,protocol.boundUrl]);
  const c=createA119LateResponseGate({...protocol,diagnosticNonce:protocol.nonce});
  try{const held=c.open({expectedBillNumbers:['X']});assert.throws(()=>held.bindRequest({url:protocol.frontendOrigin+protocol.listPath+'&extra=1',method:'GET'}));}finally{await c.close().catch(()=>{});}
 }finally{await Promise.all([a.close().catch(()=>{}),b.close().catch(()=>{})]);}
 assert.equal(a.state().closed,true);assert.equal(b.state().closed,true);
});
test('bound URL observer accepts only original object and ignores cleanup terminals',async()=>{
 const page=new EventEmitter(),context=new EventEmitter(),session=new EventEmitter();
 const frame={page:()=>page};page.context=()=>context;page.mainFrame=()=>frame;
 context.newCDPSession=async()=>session;session.send=async name=>name==='Page.getFrameTree'?{frameTree:{frame:{id:'frame-one',loaderId:'loader-one'}}}:{};session.detach=async()=>{};
 const observer=createNativeNetworkObserver(page,{origin:protocol.frontendOrigin,expectedRequestUrl:protocol.boundUrl});await observer.ready();
 const request={url:()=>protocol.boundUrl,method:()=> 'GET',resourceType:()=> 'fetch',frame:()=>frame,redirectedFrom:()=>null,redirectedTo:()=>null,failure:()=>({errorText:'net::ERR_ABORTED'})};
 const wrong={...request,url:()=>protocol.boundUrl.replace('abab','cdef')};page.emit('request',wrong);assert.equal(observer.snapshot().originalCaptured,false);
 page.emit('request',request);session.emit('Network.requestWillBeSent',{requestId:'original-one',frameId:'frame-one',loaderId:'loader-one',type:'Fetch',request:{url:protocol.boundUrl,method:'GET'}});observer.markSwitchStarted();
 page.emit('requestfinished',{...request});assert.equal(observer.snapshot().page.proven,false);
 observer.sealBeforeCleanup();page.emit('requestfailed',request);context.emit('requestfailed',request);session.emit('Network.loadingFailed',{requestId:'original-one',type:'Fetch',canceled:true,errorText:'net::ERR_ABORTED'});
 assert.equal(observer.snapshot().page.proven,false);assert.equal(observer.snapshot().cleanupEventsIgnored,true);await observer.close();
});
test('normal proxy configuration preserves synthetic boundary without a new host proof gate',()=>{
 const options={executablePath:'/SYNTHETIC/pinned/chromium',args:['--disable-background-networking','--disable-quic','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],env:{HOME:'/Users/linzhenyue',PATH:'/SYNTHETIC/pinned',LANG:'C.UTF-8',TMPDIR:'/private/tmp'}};
 const launch=normalProxyLaunchOptions(protocol,options);assert.deepEqual(launch.proxy,{server:protocol.guardOrigin,bypass:'<-loopback>'});assert.equal(launch.headless,false);assert.equal(ACTUAL_READY,false);
 assert.throws(()=>normalProxyLaunchOptions(protocol,{...options,args:['--no-proxy-server']}),/A119_MINIMAL_LAUNCH_INPUT/);
 assert.throws(()=>normalProxyLaunchOptions(protocol,{...options,env:{...options.env,SECRET:'SYNTHETIC'}}),/A119_MINIMAL_LAUNCH_INPUT/);
 const cells=[{arm:'NATIVE_NO_FETCH',validContrastCell:true,originalTerminalProven:true},{arm:'CONTEXT_CONTINUE',validContrastCell:true,originalTerminalProven:false}];
 assert.equal(classifyPair(cells),'CONTEXT_INTERCEPTION_INVOLVEMENT');cells[1].validContrastCell=false;assert.equal(classifyPair(cells),'INCONCLUSIVE_INVALID');
});
test('passive scope observation marks foreign requests and seals before cleanup',()=>{
 const page={},context=new EventEmitter(),frame={page:()=>page};page.context=()=>context;page.mainFrame=()=>frame;
 const observation=createPassiveScopeObservation(page,protocol,()=> 'OLD');
 const request={url:()=>protocol.boundUrl,method:()=> 'GET',frame:()=>frame};context.emit('request',request);assert.equal(observation.snapshot().inScope,true);
 context.emit('request',{...request,url:()=>protocol.frontendOrigin+'/api/foreign?SYNTHETIC=1'});assert.equal(observation.snapshot().violations,1);
 observation.seal();context.emit('request',request);assert.equal(observation.snapshot().observedRequests,2);assert.equal(observation.snapshot().eventsAfterSealIgnored,true);observation.close();assert.equal(context.listenerCount('request'),0);
});
