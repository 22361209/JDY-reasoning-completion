import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {compileFunction} from 'node:vm';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {createOwnedFrontend} from '../stage/scripts/helpers/owned-frontend.mjs';
import {createA119LateResponseGate} from '../stage/scripts/helpers/a119-late-response-gate.mjs';
import {prepareA119LateRead} from '../stage/project/scripts/helpers/a119-late-read.mjs';
import {registerA119LateReadTransport} from '../stage/project/scripts/helpers/a119-late-read-transport.mjs';
import {registerA119LateReadDiagnostics,publicA119LateReadDiagnostic} from '../stage/project/scripts/helpers/a119-late-read-diagnostics.mjs';
import {PROXY_ORIGIN,LIST} from '../scripts/browser-proxy-handoff-probe.mjs';
import {runNativeNetworkProbe,publicNativeProbeError} from '../scripts/browser-native-network-probe.mjs';
import {createNativeNetworkObserver} from '../scripts/native-network-observer.mjs';

// Reuse only the frozen fake browser/stream fixture (not its old tests). All
// production modules above are real. CDP and browser events below are explicit
// synthetic inputs and prove wiring only, never actual Chromium behavior.
const inherited=readFileSync(new URL('./browser-proxy-handoff.test.mjs',import.meta.url),'utf8');
assert.equal(createHash('sha256').update(inherited).digest('hex'),'917e67cf7c2ebba5adc6d5530f6fc8635bd717fa01fe26b5e3439bbf0be9a633');
let fixtureSource=inherited.slice(inherited.indexOf('function stream(){'),inherited.indexOf("test('actual frontend/"));
function replaceOnce(from,to){assert.equal(fixtureSource.split(from).length,2);fixtureSource=fixtureSource.replace(from,to);}
replaceOnce('const context={async route','const context=Object.assign(new EventEmitter(),{async route');
replaceOnce("async close(){events.push('context-close');}};", "async close(){events.push('context-close');}});extra.setup({page,frame,context,original,events});");
replaceOnce("page.emit('request',original);await handler", "extra.started({page,original});page.emit('request',original);await handler");
replaceOnce("downstream.naturalClose();page.emit('requestfailed',original);", "downstream.naturalClose();extra.terminal({page,original});page.emit('requestfailed',original);");
const makeFixture=compileFunction(fixtureSource+'\nreturn fixture;',['assert','EventEmitter','createOwnedFrontend','createA119LateResponseGate','prepareA119LateRead','registerA119LateReadTransport','registerA119LateReadDiagnostics','publicA119LateReadDiagnostic','runSyntheticProxyHandoff','PROXY_ORIGIN','LIST','extra']);
function setup({observerFactory=createNativeNetworkObserver,prepare=prepareA119LateRead,noCdpCandidate=false,trackTransportClose=false}={}){
 const cdp=new EventEmitter();let context,events,reads=0,cdpCloses=0,observerCloses=0,latePrepares=0;
 const extra={
  setup(data){({context,events}=data);data.page.context=()=>context;data.page.url=()=>PROXY_ORIGIN+'/';data.frame.page=()=>data.page;data.original.frame=()=>data.frame;data.original.resourceType=()=> 'fetch';data.original.redirectedFrom=()=>null;data.original.redirectedTo=()=>null;context.newCDPSession=async page=>{assert.equal(page,data.page);events.push('cdp-attach');return cdp;};},
  started({original}){context.emit('request',original);if(noCdpCandidate)return;const request={url:PROXY_ORIGIN+LIST,method:'GET'};Object.defineProperty(request,'headers',{get(){reads++;throw Error('PRIVATE_HEADER');}});Object.defineProperty(request,'postData',{get(){reads++;throw Error('PRIVATE_BODY');}});cdp.emit('Network.requestWillBeSent',{requestId:'123.4',frameId:'main-frame',loaderId:'old-loader',type:'Fetch',timestamp:1,request});},
  terminal({original}){context.emit('requestfailed',original);if(!noCdpCandidate)cdp.emit('Network.loadingFailed',{requestId:'123.4',type:'Fetch',timestamp:2,canceled:true,errorText:'net::ERR_ABORTED'});}
 };
 cdp.send=async(method,params)=>{events.push('cdp-'+method);if(method==='Page.getFrameTree')return {frameTree:{frame:{id:'main-frame',loaderId:'old-loader'}}};assert(['Network.enable','Network.disable'].includes(method));return {};};
 cdp.detach=async()=>{cdpCloses++;events.push('cdp-detach');cdp.emit('close');};
 const createObserver=(page,options)=>{const original=observerFactory(page,options,()=>events);return {ready:()=>original.ready(),markSwitchStarted:()=>{events.push('observer-mark');return original.markSwitchStarted();},sealBeforeCleanup:()=>{events.push('observer-seal');return original.sealBeforeCleanup();},close:()=>{observerCloses++;events.push('observer-close');return original.close();},snapshot:()=>original.snapshot()};};
 const run=options=>runNativeNetworkProbe({...options,registerTransport:(...args)=>{const binding=options.registerTransport(...args);if(!trackTransportClose)return binding;return {...binding,async release(){events.push('transport-release-start');await Promise.resolve();const result=await binding.release();events.push('transport-release-finished');return result;}};},prepareLateRead:async(...args)=>{latePrepares++;events.push('late-prepare');return prepare(...args);},createObserver});
 const fixture=makeFixture(assert,EventEmitter,createOwnedFrontend,createA119LateResponseGate,prepareA119LateRead,registerA119LateReadTransport,registerA119LateReadDiagnostics,publicA119LateReadDiagnostic,run,PROXY_ORIGIN,LIST,extra);
 return {fixture,cdp,get counts(){return {reads,cdpCloses,observerCloses,latePrepares};}};
}
function stubObserver({readyReject=false,closeReject=false,observationalFailure=false}={}){return (_page,_options,getEvents)=>{
 let ready=false,sealed=false,closed=false;return {async ready(){getEvents().push('observer-ready');if(readyReject)throw Object.defineProperties({},Object.fromEntries(['code','message','stack'].map(key=>[key,{get(){assert.fail('ERROR_GETTER_READ');}}])));ready=true;return {ready:true};},markSwitchStarted(){assert(ready&&!sealed);},sealBeforeCleanup(){sealed=true;},async close(){assert(sealed);closed=true;if(closeReject)throw Error('PRIVATE_CLOSE_MESSAGE');return {closed:true,cdpClosed:true,listenersRemoved:true};},snapshot(){return {schemaVersion:'A119_NATIVE_NETWORK_OBSERVER_V1',ready,sealed,failed:observationalFailure,cdpClosed:closed&&!closeReject,listenersRemoved:true,cdp:{candidateCount:0,candidateProven:false,failed:observationalFailure}};}};
};}

test('real observer and unchanged proxy/helper chain preserve original scenario and close the CDP observer before Context',async()=>{
 const x=setup(),f=await x.fixture(),r=await f.run();assert.equal(r.scenarioPassed,true);assert.equal(r.nativeDiagnosticComplete,true);assert.equal(r.deadlineMs,15000);assert.equal(r.scenarioResultUnmodified,true);assert(r.flags.targetEmptyVerified);assert.equal(r.originalTerminal.kind,'FAILED');assert.equal(r.nativeNetworkObserver.page.proven,true);assert.equal(r.nativeNetworkObserver.context.proven,true);assert.equal(r.nativeNetworkObserver.cdp.candidateProven,true);assert.equal(r.nativeObserverClosed,true);
 assert.deepEqual(x.counts,{reads:0,cdpCloses:1,observerCloses:1,latePrepares:1});assert(f.events.indexOf('cdp-Network.enable')<f.events.indexOf('late-prepare'));assert(f.events.indexOf('observer-mark')<f.events.indexOf('reload'));assert(f.events.indexOf('observer-seal')<f.events.indexOf('observer-close'));assert(f.events.indexOf('cdp-detach')<f.events.indexOf('context-close'));assert(Object.values(r.closure).every(Boolean));
});

test('CDP candidate absence is a diagnostic finding and cannot suppress the original helper or promote its result',async()=>{
 const x=setup({noCdpCandidate:true}),f=await x.fixture(),r=await f.run();assert.equal(r.scenarioPassed,true);assert.equal(r.nativeDiagnosticComplete,true);assert(r.flags.targetEmptyVerified);assert.equal(r.nativeNetworkObserver.cdp.candidateProven,false);assert.equal(r.nativeNetworkObserver.context.proven,true);assert.equal(r.nativeNetworkObserver.page.proven,true);assert.equal(x.counts.latePrepares,1);assert.equal(r.nativeObserverFailed,false);
});

test('observer readiness failure and original prepare failure seal and close before the imported runner closes Context',async()=>{
 const constructorFailed=setup({observerFactory:()=>{throw Object.defineProperty({},'message',{get(){assert.fail('ERROR_GETTER_READ');}});},trackTransportClose:true}),construction=await constructorFailed.fixture(),c=await construction.run();assert.equal(constructorFailed.counts.latePrepares,0);assert.equal(constructorFailed.counts.observerCloses,0);assert.equal(c.closure.transportReleased,true);assert.equal(c.closure.contextClosed,true);assert(construction.events.indexOf('transport-release-start')>=0);assert(construction.events.indexOf('transport-release-finished')<construction.events.indexOf('context-close'));assert.equal(c.nativeDiagnosticComplete,false);assert.equal(c.nativeObserverFailed,true);
 const notReady=setup({observerFactory:stubObserver({readyReject:true})}),first=await notReady.fixture(),a=await first.run();assert.equal(notReady.counts.latePrepares,0);assert.equal(notReady.counts.observerCloses,1);assert(first.events.indexOf('observer-seal')<first.events.indexOf('context-close'));assert(first.events.indexOf('observer-close')<first.events.indexOf('context-close'));assert.equal(a.nativeDiagnosticComplete,false);assert.equal(a.scenarioPassed,false);
 const prepareFailed=setup({observerFactory:stubObserver({closeReject:true}),prepare:async()=>{throw Error('PRIVATE_PREPARE_MESSAGE');}}),second=await prepareFailed.fixture(),b=await second.run();assert.equal(prepareFailed.counts.latePrepares,1);assert.equal(prepareFailed.counts.observerCloses,1);assert(second.events.indexOf('observer-seal')<second.events.indexOf('context-close'));assert(second.events.indexOf('observer-close')<second.events.indexOf('context-close'));assert.equal(b.nativeObserverClosed,false);assert.equal(b.nativeDiagnosticComplete,false);assert.equal(b.closure.contextClosed,true);assert(!JSON.stringify(b).includes('PRIVATE_'));
});

test('late close and observer close are independent, preserve this binding, and never convert cleanup terminals to success',async()=>{
 let oldCloseCalls=0;
 const x=setup({observerFactory:stubObserver({closeReject:true}),prepare:async(...args)=>{const original=await prepareA119LateRead(...args);const wrapped={...original,ready(){assert.equal(this,wrapped);return original.ready();},async close(){assert.equal(this,wrapped);oldCloseCalls++;await original.close();throw Error('PRIVATE_LATE_CLOSE');}};return wrapped;}}),f=await x.fixture(),r=await f.run();
 assert.equal(oldCloseCalls,1);assert.equal(x.counts.observerCloses,1);assert.equal(r.flags.targetEmptyVerified,true);assert.equal(r.scenarioPassed,false);assert.equal(r.closure.helperClosed,false);assert.equal(r.closure.contextClosed,true);assert.equal(r.closure.proxyClosed,true);assert.equal(r.nativeObserverClosed,false);assert.equal(r.nativeDiagnosticComplete,false);assert(!JSON.stringify(r).includes('PRIVATE_'));
 let reads=0;const hostile={};for(const key of ['code','message','stack'])Object.defineProperty(hostile,key,{get(){reads++;throw Error('PRIVATE');}});assert.equal(publicNativeProbeError(hostile),'NATIVE_PROBE_FAILED');assert.equal(reads,0);
});
