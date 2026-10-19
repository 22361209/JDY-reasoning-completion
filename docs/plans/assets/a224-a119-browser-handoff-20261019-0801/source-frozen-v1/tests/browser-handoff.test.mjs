import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {EventEmitter} from 'node:events';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {runSyntheticHandoff,publicError,ownedRequestAllowed,HELPER,HELPER_SHA} from '../scripts/browser-handoff-probe.mjs';

const source=readFileSync(HELPER,'utf8');
assert.equal(createHash('sha256').update(source).digest('hex'),HELPER_SHA);
// Actual, unchanged helper; only its clock is controlled. No browser/socket or
// private IO is used, and no request terminal event is synthesized by the probe.
async function fixture({terminal=true,cancelLaunch=false,foreignRequest=false}={}){
 const timers=new Map();let timerId=0;
 const module=new vm.SourceTextModule(source,{context:vm.createContext({setTimeout:(fn,ms)=>{timers.set(++timerId,{fn,ms});return timerId;},clearTimeout:id=>timers.delete(id)})});
 await module.link(()=>assert.fail('HELPER_IMPORT_FORBIDDEN'));await module.evaluate();
 const controller=new AbortController(),events=[],page=new EventEmitter(),origin='http://127.0.0.1:40001',list='/api/lists/sales-order-form-list?view=header';
 const request={url:()=>origin+list,method:()=> 'GET',failure:()=>({errorText:'net::ERR_ABORTED'})};
 const response={status:()=>200,text:async()=>JSON.stringify({total:1,rows:[{billNo:'SYNTHETIC-A119-OWNED-ONE'}]})};
 let handler,networkGuard,contextCount=0,launchCount=0,serverCount=0,connected=false,target=false,port;
 const service={counts:{owned:0,rejected:0},get origin(){return port?origin:undefined;},get port(){return port;},async start(){serverCount++;port=40001;events.push('server-start');},switchTarget(){target=true;},async close(){events.push('server-close');},async portFree(){events.push('port-free');return true;}};
 page.setDefaultTimeout=ms=>assert.equal(ms,10000);page.setDefaultNavigationTimeout=ms=>assert.equal(ms,10000);
 page.route=async(predicate,fn,options)=>{assert(predicate(new URL(origin+list)));assert.equal(options.times,1);handler=fn;};
 page.goto=async()=>{if(foreignRequest){await networkGuard({request:()=>({url:()=> 'http://127.0.0.1:18277/actuator/health',method:()=> 'GET'}),abort:async reason=>{assert.equal(reason,'blockedbyclient');events.push('foreign-aborted');},continue:()=>assert.fail('FOREIGN_NETWORK_CONTINUED')});}};
 page.locator=selector=>({async click(){if(selector==='#old-get'){
  events.push('old-get');const task=handler({request:()=>request,fetch:async options=>{assert.deepEqual({...options},{timeout:10000,maxRedirects:0});events.push('upstream');return response;},fulfill:async options=>{assert.equal(options.response,response);assert.equal(JSON.parse(options.body).rows[0].billNo,'SYNTHETIC-A119-OWNED-ONE');events.push('fulfill');if(!terminal)queueMicrotask(()=>{const timers15=[...timers.values()].filter(x=>x.ms===15000);assert.equal(timers15.length,1);timers15[0].fn();});},abort:async()=>events.push('route-abort'),fallback:()=>assert.fail('UNEXPECTED_FALLBACK')});task.catch(()=>{});
 }else{assert.equal(selector,'#switch');assert(target);events.push('reload');if(terminal)page.emit('requestfailed',request);}},async waitFor(){assert.equal(selector,'#session-ready[data-phase="target"]');assert(target);}});
 page.evaluate=async(_fn,path)=>path===list?{status:200,total:0,rowCount:0}:{status:200,ready:true,target};
 const context={async route(pattern,fn){assert.equal(pattern,'**/*');networkGuard=fn;},async newPage(){return page;},async close(){events.push('context-close');}};
 const browser={async newContext(options){assert.deepEqual(options,{serviceWorkers:'block'});contextCount++;return context;},async close(){connected=false;events.push('browser-close');},isConnected:()=>connected};
 const chromium={async launch(){launchCount++;connected=true;events.push('browser-start');if(cancelLaunch)controller.abort();return browser;}};
 return {async run(){const result=await runSyntheticHandoff({chromium,prepareLateRead:module.namespace.prepareA119LateRead,service,signal:controller.signal});assert.equal(timers.size,0);return result;},events,get counts(){return {launchCount,contextCount,serverCount};}};
}

test('unchanged helper and probe keep actual Request identity and require reload terminal plus target-empty read',async()=>{
 const f=await fixture();const r=await f.run();assert.equal(r.scenarioPassed,true);assert.equal(r.diagnosticComplete,true);assert.equal(r.deadlineMs,15000);assert.deepEqual(r.originalTerminal,{observed:true,kind:'FAILED',duringSwitch:true,exactAbort:true});
 assert(r.flags.handlerDrained&&r.flags.fulfillReturned&&r.flags.targetSessionVerified&&r.flags.targetEmptyVerified);assert(Object.values(r.closure).every(Boolean));assert.deepEqual(f.counts,{launchCount:1,contextCount:1,serverCount:1});
 const phases=r.stages.map(x=>x.phase);assert(phases.indexOf('READY_VERIFIED')<phases.indexOf('SWITCH_MARKED'));assert(phases.indexOf('ORIGINAL_REQUEST_FAILED')<phases.indexOf('RELEASE_REQUESTED'));assert(phases.indexOf('TARGET_SESSION_VERIFIED')<phases.indexOf('RELEASE_REQUESTED'));assert(phases.indexOf('HANDLER_DRAINED')<phases.indexOf('RELEASE_VERIFIED'));assert.equal(r.businessAcceptance,false);
});

test('upstream and fulfill success without original Request terminal stays timeout, with all closure proofs',async()=>{
 const f=await fixture({terminal:false});const r=await f.run();assert.equal(r.code,'A119_LATE_READ_TIMEOUT');assert.equal(r.scenario,'LATE_READ_TIMEOUT');assert.equal(r.scenarioPassed,false);assert.equal(r.diagnosticComplete,true);assert.equal(r.originalTerminal.observed,false);assert(r.flags.upstreamReturned&&r.flags.fulfillReturned&&r.flags.handlerDrained);assert.equal(r.flags.targetEmptyVerified,false);assert(Object.values(r.closure).every(Boolean));assert.deepEqual(f.counts,{launchCount:1,contextCount:1,serverCount:1});
});

test('abort during browser launch prevents context use and still closes browser and owned server',async()=>{
 const f=await fixture({cancelLaunch:true});const r=await f.run();assert.equal(r.cancelled,true);assert.equal(r.code,'BROWSER_PROBE_CANCELLED');assert.equal(r.scenarioPassed,false);assert.equal(r.diagnosticComplete,false);assert(Object.values(r.closure).every(Boolean));assert.deepEqual(f.counts,{launchCount:1,contextCount:0,serverCount:1});assert(f.events.includes('browser-close')&&f.events.includes('port-free'));
});

test('foreign backend origin is aborted, and arbitrary error getters never enter public evidence',async()=>{
 const f=await fixture({foreignRequest:true});const r=await f.run();assert.equal(r.network.refusedBrowserRequests,1);assert.equal(r.code,'BROWSER_PROBE_NETWORK_REFUSED');assert.equal(r.diagnosticComplete,false);assert(Object.values(r.closure).every(Boolean));assert(f.events.includes('foreign-aborted'));
 const secret='DO_NOT_PROJECT_SYNTHETIC_SECRET';let reads=0;const e={};for(const k of ['code','message','stack'])Object.defineProperty(e,k,{get(){reads++;throw Error(secret);}});assert.equal(publicError(e),'BROWSER_PROBE_FAILED');assert.equal(reads,0);assert(!JSON.stringify(r).includes(secret));
 assert.equal(ownedRequestAllowed('http://127.0.0.1:18277/api/lists/sales-order-form-list?view=header','GET','http://127.0.0.1:40001'),false);assert.equal(ownedRequestAllowed('http://127.0.0.1:40001/','POST','http://127.0.0.1:40001'),false);
});
