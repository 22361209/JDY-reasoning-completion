import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {readFileSync} from 'node:fs';
import {createOwnedFrontend,canonicalProxyRequest} from '../stage/scripts/helpers/owned-frontend.mjs';
import {createA119LateResponseGate} from '../stage/scripts/helpers/a119-late-response-gate.mjs';
import {prepareA119LateRead} from '../stage/project/scripts/helpers/a119-late-read.mjs';
import {registerA119LateReadTransport} from '../stage/project/scripts/helpers/a119-late-read-transport.mjs';
import {registerA119LateReadDiagnostics,publicA119LateReadDiagnostic} from '../stage/project/scripts/helpers/a119-late-read-diagnostics.mjs';
import {runSyntheticProxyHandoff,publicError,ownedRequestAllowed,PROXY_ORIGIN,LIST} from '../scripts/browser-proxy-handoff-probe.mjs';

// This is the real new helper + registration + gate + frontend chain. Only
// browser/server/stream I/O is replaced; no socket, Chromium or private file opens.
function stream(){const s=new EventEmitter();s.closed=false;s.destroyed=false;s.destroy=()=>{if(s.destroyed)return;s.destroyed=true;queueMicrotask(()=>{s.closed=true;s.emit('close');});};return s;}
function response(){const s=stream();s.headersSent=false;s.statusCode=null;let resolve;const done=new Promise(r=>{resolve=r;});s.writeHead=(status,headers)=>{s.headersSent=true;s.statusCode=status;s.headers=headers;return s;};s.end=body=>{s.body=body;s.emit('finish');s.destroy();resolve({status:s.statusCode,body});};s.naturalClose=()=>{assert(!s.headersSent);s.destroyed=true;s.closed=true;s.emit('close');};s.done=done;return s;}
async function fixture({cancelLaunch=false,foreignRequest=false,gateCloseFailure=false}={}){
 const controller=new AbortController(),events=[],original={url:()=>PROXY_ORIGIN+LIST,method:()=> 'GET',failure:()=>({errorText:'net::ERR_ABORTED'})};
 const counts={owned:0,rejected:0},countsResource={browser:0,context:0,upstream:0,proxy:0};let target=false,proxyServer,proxy,gate,downstream,handler,networkGuard,connected=false;
 const upstreamOrigin='http://127.0.0.1:40002',cookie='SYNTHETIC_COOKIE_SHOULD_NOT_BE_PROJECTED',upstreamRequests=[];
 const httpIO={
  createServer(fn){countsResource.proxy++;proxyServer=new EventEmitter();proxyServer.listening=false;proxyServer.handle=fn;proxyServer.listen=(_options,callback)=>{proxyServer.listening=true;queueMicrotask(callback);};proxyServer.close=callback=>{events.push('proxy-server-close');proxyServer.listening=false;queueMicrotask(()=>callback());};return proxyServer;},
  request(url,options,callback){assert.equal(url.origin,upstreamOrigin);assert(!url.searchParams.has('__a119_hold'));assert(['GET'].includes(options.method));upstreamRequests.push({url:url.href,headers:options.headers});counts.owned++;
   const up=stream();up.end=()=>queueMicrotask(()=>{const socket=stream();up.emit('socket',socket);const incoming=stream();incoming.complete=true;incoming.statusCode=200;incoming.headers={'content-type':'application/json'};
    const payload=url.pathname==='/api/synthetic/session'?{ready:true,phase:target?'target':'old'}:{total:target?0:1,rows:target?[]:[{billNo:'SYNTHETIC-A119-OWNED-ONE'}]};const body=Buffer.from(JSON.stringify(payload));incoming.pipe=res=>{res.end(body);return res;};callback(incoming);incoming.emit('data',body);incoming.emit('end');incoming.destroy();up.destroy();socket.destroy();});return up;
  }
 };
 const dispatch=(url)=>{const u=new URL(url);const req={url:u.pathname+u.search,method:'GET',headers:{host:new URL(PROXY_ORIGIN).host,cookie,'proxy-authorization':'SYNTHETIC_DROP'},pipe(up){up.end();return up;}};const res=response();proxyServer.handle(req,res);return res;};
 const service={origin:PROXY_ORIGIN,upstreamOrigin,counts,get gate(){return gate;},async start(){countsResource.upstream++;events.push('upstream-start');gate=createA119LateResponseGate({frontendOrigin:PROXY_ORIGIN,apiOrigin:upstreamOrigin,signal:controller.signal,httpIO});proxy=createOwnedFrontend({frontendOrigin:PROXY_ORIGIN,apiOrigin:upstreamOrigin,distDirectory:'/fixture',pins:[],signal:controller.signal,httpIO,fsIO:{readFile(){assert.fail('NO_STATIC_IO');}},lateReadGate:gate});await proxy.start();},switchTarget(){target=true;},async closeProxy(){events.push('proxy-close');await proxy.close();if(gateCloseFailure)throw Error('SYNTHETIC_CLOSE_FAILURE');return proxy.drained();},async closeUpstream(){events.push('upstream-close');return true;},async portsFree(){events.push('port-free');return {proxy:true,upstream:true};}};
 const page=new EventEmitter(),frame={};page.mainFrame=()=>frame;page.setDefaultTimeout=()=>{};page.setDefaultNavigationTimeout=()=>{};
 page.route=async(predicate,fn,options)=>{assert(predicate(new URL(PROXY_ORIGIN+LIST)));assert.equal(options.times,1);handler=fn;};page.unroute=async(_predicate,fn)=>{assert.equal(fn,handler);events.push('unroute');};
 page.goto=async()=>{if(foreignRequest)await networkGuard({request:()=>({url:()=> 'http://127.0.0.1:18277/actuator/health',method:()=> 'GET'}),abort:async()=>events.push('foreign-aborted'),continue:()=>assert.fail('FOREIGN_CONTINUED')});};
 const getJSON=async path=>{const result=await dispatch(PROXY_ORIGIN+path).done;assert.equal(result.status,200);return JSON.parse(result.body);};
 page.locator=selector=>({async click(){if(selector==='#old-get'){page.emit('request',original);await handler({request:()=>original,async continue(options){assert.equal(Object.keys(options).join(','),'url');downstream=dispatch(options.url);events.push('route-continue');},abort:()=>assert.fail('PROBE_MUST_NOT_ABORT_OWNED_REQUEST'),fallback:()=>assert.fail('UNEXPECTED_FALLBACK')});}else{assert.equal(selector,'#switch');assert(target);assert(downstream);assert(!downstream.headersSent);downstream.naturalClose();page.emit('requestfailed',original);page.emit('framenavigated',frame);events.push('reload');}},async waitFor(){const result=await getJSON('/api/synthetic/session');assert.equal(result.phase,selector.includes('target')?'target':'old');}});
 page.evaluate=async(_fn,path)=>{const data=await getJSON(path??'/api/synthetic/session');return path?{status:200,total:data.total,rowCount:data.rows.length}:{status:200,ready:data.ready,target:data.phase==='target'};};
 const context={async route(_pattern,fn){networkGuard=fn;},async newPage(){return page;},async close(){events.push('context-close');}};
 const browser={async newContext(){countsResource.context++;return context;},async close(){connected=false;events.push('browser-close');},isConnected:()=>connected};
 const chromium={async launch(options){assert.equal(options.headless,false);countsResource.browser++;connected=true;if(cancelLaunch)controller.abort();return browser;}};
 return {async run(){return runSyntheticProxyHandoff({chromium,prepareLateRead:prepareA119LateRead,registerTransport:registerA119LateReadTransport,registerDiagnostics:registerA119LateReadDiagnostics,projectDiagnostic:publicA119LateReadDiagnostic,service,signal:controller.signal});},events,countsResource,upstreamRequests,cookie,get proxy(){return proxy;},get gate(){return gate;}};
}

test('actual frontend/gate/helper chain continues the original GET, holds upstream, and requires reload terminal plus empty target',async()=>{
 const f=await fixture(),r=await f.run();assert.equal(r.code,null);assert.equal(r.scenarioPassed,true);assert.equal(r.diagnosticComplete,true);assert.equal(r.deadlineMs,15000);assert.deepEqual(f.countsResource,{browser:1,context:1,upstream:1,proxy:1});assert(Object.values(r.closure).every(Boolean));
 assert.deepEqual(r.originalTerminal,{observed:true,kind:'FAILED',duringSwitch:true,exactAbort:true});assert(r.flags.heldUpstreamVerified&&r.flags.targetEmptyVerified);assert(r.gateState.naturalClientClose&&r.gateState.upstreamComplete&&r.gateState.bufferCleared&&r.gateState.streamsClosed);assert.equal(r.gateState.responseStarted,false);assert(f.proxy.drained());assert(f.gate.drained());
 const phases=r.stages.map(x=>x.phase);assert(phases.indexOf('ORIGINAL_REQUEST_FAILED')<phases.indexOf('RELEASE_REQUESTED'));assert(phases.indexOf('TARGET_SESSION_VERIFIED')<phases.indexOf('RELEASE_REQUESTED'));assert(r.lateDiagnostics.some(x=>x.phase==='RESPONSE_RELEASE_SETTLED'));assert(r.lateDiagnostics.some(x=>x.phase==='HANDLER_DRAINED'));
 assert(f.upstreamRequests.every(x=>!x.url.includes('__a119_hold')));assert(f.upstreamRequests.every(x=>x.headers.cookie===f.cookie&&!Object.hasOwn(x.headers,'proxy-authorization')));assert(!JSON.stringify(r).includes(f.cookie));assert.equal(r.businessAcceptance,false);
});

test('abort after browser launch creates no context, and independently closes proxy plus upstream',async()=>{
 const f=await fixture({cancelLaunch:true}),r=await f.run();assert.equal(r.cancelled,true);assert.equal(r.code,'BROWSER_PROXY_PROBE_CANCELLED');assert.equal(r.diagnosticComplete,false);assert.equal(r.scenarioPassed,false);assert.equal(f.countsResource.context,0);assert(Object.values(r.closure).every(Boolean));assert(f.events.includes('browser-close')&&f.events.includes('upstream-close')&&f.events.includes('port-free'));assert(f.proxy.drained());
});

test('foreign browser requests and proxy-close failure cannot become complete diagnostic evidence',async()=>{
 const foreign=await fixture({foreignRequest:true}),a=await foreign.run();assert.equal(a.code,'BROWSER_PROXY_PROBE_NETWORK_REFUSED');assert.equal(a.network.refusedBrowserRequests,1);assert.equal(a.diagnosticComplete,false);assert(foreign.events.includes('foreign-aborted'));assert(Object.values(a.closure).every(Boolean));
 const failed=await fixture({gateCloseFailure:true}),b=await failed.run();assert.equal(b.closure.proxyClosed,false);assert.equal(b.closure.upstreamClosed,true);assert.equal(b.diagnosticComplete,false);assert.equal(b.scenarioPassed,false);assert(failed.events.includes('upstream-close')&&failed.events.includes('port-free'));
 let getterReads=0;const hostile={};for(const key of ['code','message','stack'])Object.defineProperty(hostile,key,{get(){getterReads++;throw Error('SYNTHETIC_PRIVATE');}});assert.equal(publicError(hostile),'BROWSER_PROXY_PROBE_FAILED');assert.equal(getterReads,0);
 assert.equal(ownedRequestAllowed('http://127.0.0.1:18277'+LIST,'GET'),false);assert.equal(ownedRequestAllowed(PROXY_ORIGIN+'/api/synthetic/session','POST'),false);
});

test('ungated forwarding body is byte inherited; gate close rejection still drains all original frontend resources',async()=>{
 const old=readFileSync(new URL('../../a224-a119-prelogin-recovery/stage/scripts/helpers/owned-frontend.mjs',import.meta.url),'utf8');
 const fresh=readFileSync(new URL('../stage/scripts/helpers/owned-frontend.mjs',import.meta.url),'utf8');
 const plainBody=source=>source.slice(source.indexOf("if(url.pathname.startsWith('/api/')"),source.indexOf(' const onAbort='));assert.equal(plainBody(fresh),plainBody(old));
 const events=[],gate={handles:()=>false,async close(){events.push('gate-close');throw Error('SYNTHETIC_GATE_FAILURE');},drained:()=>true};let server;
 const frontend=createOwnedFrontend({frontendOrigin:PROXY_ORIGIN,apiOrigin:'http://127.0.0.1:40002',distDirectory:'/fixture',pins:[],lateReadGate:gate,httpIO:{createServer(){server=new EventEmitter();server.listen=(_x,done)=>{server.listening=true;done();};server.close=done=>{server.listening=false;events.push('server-close');done();};return server;}}});await frontend.start();const socket=stream();server.emit('connection',socket);await assert.rejects(frontend.close());assert(socket.closed);assert.equal(frontend.state().sockets,0);assert.equal(frontend.state().handlers,0);assert.equal(frontend.drained(),false);assert(events.includes('gate-close')&&events.includes('server-close'));
 const value=canonicalProxyRequest({url:'/api/synthetic/session',headers:{host:'127.0.0.1:51937',cookie:'SYNTHETIC_COOKIE','proxy-authorization':'DROP'}},PROXY_ORIGIN,'http://127.0.0.1:40002');assert.equal(value.headers.cookie,'SYNTHETIC_COOKIE');assert(!Object.hasOwn(value.headers,'proxy-authorization'));
});
