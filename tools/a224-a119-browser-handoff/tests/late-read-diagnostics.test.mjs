import test from 'node:test';
import assert from 'node:assert/strict';
import {registerA119LateReadTransport,beginA119LateReadTransport} from '../stage/project/scripts/helpers/a119-late-read-transport.mjs';
import {EventEmitter} from 'node:events';
import {prepareA119LateRead} from '../stage/project/scripts/helpers/a119-late-read.mjs';
import {registerA119LateReadDiagnostics,publicA119LateReadDiagnostic} from '../stage/project/scripts/helpers/a119-late-read-diagnostics.mjs';
import {projectOperatorReceipt} from '../stage/scripts/a119-public-receipt.mjs';

class Page extends EventEmitter{
 frame={};handler=null;request=null;terminal='finished';gateFailed=false;gateClosed=false;
 constructor(){super();const page=this;this.gate={
  open:()=>({bindRequest:({url,method})=>{assert.equal(method,'GET');return url+'&__a119_hold=fake';},ready:async()=>({status:200,rows:[{billNo:'SYNTHETIC-1'}]}),release:async()=>{if(page.gateFailed)throw Object.assign(Error('A119_GATE_TRANSPORT_UNKNOWN'),{code:'A119_GATE_TRANSPORT_UNKNOWN'});if(page.terminal==='finished')page.emit('requestfinished',page.request);else if(page.terminal==='aborted')page.emit('requestfailed',page.request);return {released:true,upstreamValidated:true,status:200,oldBillCount:1,bufferCleared:true,streamsClosed:true,browserRequestTerminalProven:false};},close:async()=>{page.gateClosed=true;},drained:()=>page.gateClosed,state:()=>({failed:page.gateFailed})}),
  close:async()=>{page.gateClosed=true;},drained:()=>page.gateClosed,state:()=>({failed:page.gateFailed})
 };this.transport=registerA119LateReadTransport(this,this.gate);}
 mainFrame(){return this.frame;}
 async route(match,handler,options){assert(match(new URL('http://127.0.0.1/api/lists/sales-order-form-list?view=header')));assert.deepEqual(options,{times:1});this.handler=handler;}
 async unroute(match,handler){assert.equal(handler,this.handler);this.handler=null;}
 dispatch({terminal='finished',continueFails=false}={}){
  this.terminal=terminal;
  const request={method:()=> 'GET',url:()=> 'http://127.0.0.1/api/lists/sales-order-form-list?view=header',failure:()=>({errorText:'net::ERR_ABORTED'})};this.request=request;
  const route={request:()=>request,continue:async({url})=>{assert(url.endsWith('__a119_hold=fake'));if(continueFails)throw Object.assign(Error('SYNTHETIC_ROUTE_CONTINUE_FAILURE'),{code:'SYNTHETIC_ROUTE_CONTINUE_FAILURE'});},abort:async()=>this.emit('requestfailed',request)};
  return {request,task:this.handler(route)};
 }
}
const newBinding=(page,{sink=async()=>{},onFailure=()=>{}}={})=>{
 const records=[];const binding=registerA119LateReadDiagnostics(page,{onRecord:async row=>{await sink(row);records.push(row);},onFailure});return {binding,records};
};
test('exact original request terminal and unchanged old-bill oracle; diagnostics drain in order',async()=>{
 const page=new Page(),{binding,records}=newBinding(page);const late=await prepareA119LateRead(page,{expectedBillNumbers:['SYNTHETIC-1']});
 const {request,task}=page.dispatch();await late.ready();page.emit('requestfinished',{});late.markSwitchStarted();page.emit('framenavigated',page.frame);
 const outcome=await late.releaseAfterSwitch();await task;await late.close();await binding.release();
 assert.equal(outcome.status,'OBSERVED');assert.equal(outcome.transport,'transport-finished');assert.equal(outcome.oldBillCount,1);assert.equal(outcome.frontendConsumptionProven,false);assert.equal(outcome.leakOracle,'TARGET_LIST_REQUIRED');
 assert.deepEqual(records.map(r=>r.seq),records.map((_,i)=>i+1));assert(records.every((r,i)=>i===0||r.elapsedMs>=records[i-1].elapsedMs));
 assert.equal(records.filter(r=>r.phase==='ORIGINAL_TERMINAL').length,1);assert.equal(records.find(r=>r.phase==='ORIGINAL_TERMINAL').terminal,'FINISHED');assert(records.find(r=>r.phase==='CLOSE_FINISHED').handlerDrained);
 for(const name of ['requestfinished','requestfailed','framenavigated'])assert.equal(page.listenerCount(name),0);
 assert.equal(typeof request,'object');for(const r of records){assert.deepEqual(publicA119LateReadDiagnostic(r),r);const projected=projectOperatorReceipt({kind:'A119_LATE_READ',runId:'a'.repeat(32),caseLabel:'normal',diagnostic:r},'a'.repeat(32));assert.deepEqual(projected.diagnostic,r);}
});
test('missing original terminal remains a timeout despite successful upstream and proxy release',async()=>{
 const page=new Page(),{binding,records}=newBinding(page);const late=await prepareA119LateRead(page,{expectedBillNumbers:['SYNTHETIC-1'],deadlineMs:30});
 const {task}=page.dispatch({terminal:'none'});await late.ready();late.markSwitchStarted();page.emit('requestfailed',{failure:()=>({errorText:'net::ERR_ABORTED'})});
 await assert.rejects(late.releaseAfterSwitch(),{code:'A119_LATE_READ_TIMEOUT'});await task;await late.close();await binding.release();
 const deadline=records.find(r=>r.phase==='DEADLINE');assert(deadline.upstreamValidated&&deadline.releaseRequested&&deadline.responseReleaseSettled&&deadline.handlerDrained);assert.equal(deadline.terminal,'NONE');assert.equal(deadline.deadlinePhase,'RESPONSE_RELEASE_SETTLED');
 assert.equal(records.filter(r=>r.phase==='ORIGINAL_TERMINAL').length,0);assert.throws(()=>late.outcome(),{code:'A119_LATE_READ_NO_OUTCOME'});
});
test('publication failure is sticky and rejects helper and owner drain without an unhandled event throw',async()=>{
 const page=new Page();let failures=0,calls=0;const {binding}=newBinding(page,{sink:async()=>{calls++;throw Error('synthetic unpublished detail');},onFailure:()=>{failures++;}});
 const late=await prepareA119LateRead(page,{expectedBillNumbers:['SYNTHETIC-1']});await new Promise(r=>setImmediate(r));
 const {task}=page.dispatch();await late.ready();late.markSwitchStarted();await late.releaseAfterSwitch();await task;
 await assert.rejects(late.close(),{code:'A119_LATE_DIAGNOSTIC_UNPROVEN'});await assert.rejects(binding.drain(),{code:'A119_LATE_DIAGNOSTIC_UNPROVEN'});await assert.rejects(binding.release(),{code:'A119_LATE_DIAGNOSTIC_UNPROVEN'});assert.equal(failures,1);assert.equal(calls,1);
});
test('drain follows records appended while awaiting its old tail and release seals synchronously',async()=>{
 const page=new Page();let firstDone,secondFail,secondStarted,settled=false,failures=0,calls=0;
 const first=new Promise(r=>{firstDone=r;}),second=new Promise((_,r)=>{secondFail=r;}),seenSecond=new Promise(r=>{secondStarted=r;});
 const {binding}=newBinding(page,{sink:async()=>{if(++calls===1)await first;else if(calls===2){secondStarted();await second;}},onFailure:()=>{failures++;}});
 const late=await prepareA119LateRead(page,{expectedBillNumbers:['SYNTHETIC-1']});
 const draining=binding.drain().then(()=>{settled=true;});const drainCheck=assert.rejects(draining,{code:'A119_LATE_DIAGNOSTIC_UNPROVEN'});
 const closeCheck=assert.rejects(late.close(),{code:'A119_LATE_DIAGNOSTIC_UNPROVEN'});firstDone();await seenSecond;assert.equal(settled,false);secondFail(Error('synthetic sink rejection'));await Promise.all([drainCheck,closeCheck]);assert.equal(failures,1);
 const page2=new Page();let failures2=0;const b2=newBinding(page2,{onFailure:()=>{failures2++;}}).binding;
 const late2=await prepareA119LateRead(page2,{expectedBillNumbers:['SYNTHETIC-1']});const release=b2.release();const releaseCheck=assert.rejects(release,{code:'A119_LATE_DIAGNOSTIC_UNPROVEN'});
 await assert.rejects(late2.close(),{code:'A119_LATE_DIAGNOSTIC_UNPROVEN'});await releaseCheck;assert.equal(failures2,1);
});
test('public receipt rejects arbitrary text, extra keys, accessors and invalid finite cleanup states',async()=>{
 const page=new Page(),{binding,records}=newBinding(page);const late=await prepareA119LateRead(page,{expectedBillNumbers:['SYNTHETIC-1']});await late.close();await binding.release();const base=records[0];
 for(const change of [{url:'private'},{phase:'PRIVATE_DETAIL'},{terminal:'net::ERR_PRIVATE'},{elapsedMs:Infinity},{seq:33},{deadlineReached:true}])assert.throws(()=>publicA119LateReadDiagnostic({...base,...change}));
 let read=0;const accessor={...base};Object.defineProperty(accessor,'phase',{get(){read++;return 'ROUTE_INSTALLED';},enumerable:true});assert.throws(()=>publicA119LateReadDiagnostic(accessor));assert.equal(read,0);
 assert.throws(()=>publicA119LateReadDiagnostic(new Proxy(base,{})));
 const row={kind:'A119_FIXTURE_CLEANUP',runId:'a'.repeat(32),caseLabel:'normal',phase:'GRANT_CHECK',status:'FAILED',grantRejected:true};assert.deepEqual(projectOperatorReceipt(row,row.runId),row);
 for(const change of [{phase:'RAW_ERROR'},{status:'COMPLETE'},{message:'secret'},{phase:'ACTOR_CAS'}])assert.throws(()=>projectOperatorReceipt({...row,...change},row.runId));
});

test('exact Page transport capability is single use and sticky gate failure rejects owner drain',async()=>{
 const page=new Page();assert.throws(()=>beginA119LateReadTransport({},{}),{code:'A119_LATE_TRANSPORT_UNPROVEN'});assert.throws(()=>registerA119LateReadTransport(page,page.gate));
 const late=await prepareA119LateRead(page,{expectedBillNumbers:['SYNTHETIC-1']});assert.throws(()=>beginA119LateReadTransport(page,{}),{code:'A119_LATE_TRANSPORT_UNPROVEN'});
 const {task}=page.dispatch({terminal:'aborted'});await late.ready();late.markSwitchStarted();page.emit('requestfailed',page.request);page.gateFailed=true;
 await assert.rejects(late.releaseAfterSwitch(),{code:'A119_GATE_TRANSPORT_UNKNOWN'});await task;await late.close();
 await assert.rejects(page.transport.drain(),{code:'A119_LATE_TRANSPORT_UNPROVEN'});await assert.rejects(page.transport.release(),{code:'A119_LATE_TRANSPORT_UNPROVEN'});assert.throws(()=>late.outcome(),{code:'A119_LATE_READ_NO_OUTCOME'});
});
test('tool cleanup abort cannot substitute a successful original request terminal',async()=>{
 const page=new Page();const late=await prepareA119LateRead(page,{expectedBillNumbers:['SYNTHETIC-1']});const {task}=page.dispatch({continueFails:true});
 await assert.rejects(late.ready(),{code:'SYNTHETIC_ROUTE_CONTINUE_FAILURE'});await task;assert.throws(()=>late.markSwitchStarted(),{code:'A119_LATE_READ_SWITCH_ORDER_INVALID'});await late.close();await page.transport.release();assert.throws(()=>late.outcome(),{code:'A119_LATE_READ_NO_OUTCOME'});
});
