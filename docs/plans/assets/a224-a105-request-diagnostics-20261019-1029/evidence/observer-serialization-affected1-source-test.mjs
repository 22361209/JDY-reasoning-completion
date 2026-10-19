import test from 'node:test';
import assert from 'node:assert/strict';
import {withSerializationRig,frozenOperatorFixture,acquirePath,releasePath,logoutPath,billNo,syntheticError,turns} from './request-observer-serialization-fixture.mjs';

// The fixture patches the exact node:fs module consumed by the real candidate.
// Run only this new file with --test-concurrency=1 after both owners freeze.
const options={concurrency:false,timeout:5000};
const core=r=>{const s=r.state();return {unknown:s.unknown,active:s.active,completed:s.completed,consumed:s.consumed};};
const sticky=async r=>{assert.equal(r.state().unknown,true);assert.equal(r.retained(),true);await assert.rejects(r.adapter.requestEvidence({kind:'SYNTHETIC_UNKNOWN_BOUNDARY'}));assert.equal(r.sqlWrites(),0);};
const allActiveBounded=r=>assert(r.activeSamples.every(n=>n===0||n===1),'every observed real owner count is0 or1');

test('SERIAL_MIXED_WINDOWS: legal owned lock release/acquire and API release preserve FIFO and full105 chain',options,async()=>{
 await withSerializationRig(async r=>{
  const before=await r.seedOwnedOrder({locked:true}),initial=core(r),offset=r.events.length;
  const afterGate=r.holdSnapshot(r.readCount()+2),callback=r.holdCompletion();
  const first=r.beginBrowser(releasePath,{mutate:()=>r.lock(false)});await first.dispatched.promise;
  const second=r.beginBrowser(acquirePath,{mutate:()=>r.lock(true)});
  const third=r.startAPI(releasePath,{mutate:()=>r.lock(false)});
  await turns();assert.equal(second.continued,0);assert.equal(r.apiDispatches(),2);assert.equal(r.state().active,1);assert.equal(r.state().queued,2);
  r.emitResponse(first);await afterGate.entered.promise;
  assert.equal(second.continued,0);assert.equal(r.state().completed,initial.completed);
  afterGate.release.resolve();await callback.entered.promise;
  assert(r.events.some(e=>e.kind==='fs-sync'&&e.record==='request-completed'));
  assert.equal(r.state().active,1);assert.equal(r.state().completed,initial.completed,'unreturned callback cannot publish usable completion');
  callback.release.resolve();await second.dispatched.promise;
  r.emitResponse(second);await third.pending;
  const {item,after}=await r.boundary(before);
  assert.equal(item.expanded.length,3);assert.equal(item.state,'COMPLETE');
  assert.deepEqual(item.expanded.map(x=>x.intent.pathname),[releasePath,acquirePath,releasePath]);
  assert.equal(Object.keys(after.tables).length,105);assert.equal(after.tables.doc_edit_lock,'[]');
  assert.equal(item.expanded[0].before.doc_edit_lock,before.tables.doc_edit_lock);
  for(let i=1;i<item.expanded.length;i++)assert.deepEqual(item.expanded[i].before,item.expanded[i-1].after);
  assert.deepEqual(item.expanded.at(-1).after,after.tables);
  const dispatch=r.events.slice(offset).filter(e=>['browser-dispatch','api-dispatch'].includes(e.kind));
  assert.deepEqual(dispatch.map(e=>[e.kind,e.pathname]),[['browser-dispatch',releasePath],['browser-dispatch',acquirePath],['api-dispatch',releasePath]]);
  assert.equal(first.continued,1);assert.equal(second.continued,1);assert.equal(first.aborted+second.aborted,0);
  assert.deepEqual(core(r),{unknown:false,active:0,completed:initial.completed+3,consumed:initial.consumed+3});
  assert.equal(r.retained(),false);await turns();assert.equal(r.abortListenerCount(),0);assert.equal(r.deadlineTimers().length,0);allActiveBounded(r);
 });
});

test('STABLE_BOUNDARY_AND_LATE_JOB: arrivals during canonical read require a stable cut and late receipts stay separate',options,async()=>{
 await withSerializationRig(async r=>{
  const before=await r.seedOwnedOrder(),first=r.beginBrowser(acquirePath,{mutate:()=>r.lock(true)});await first.dispatched.promise;
  let settled=false;const evidence=r.adapter.requestEvidence({kind:'SYNTHETIC_LATE_RESPONSE_JOB'});evidence.finally(()=>{settled=true;}).catch(()=>{});
  await turns();assert.equal(settled,false,'evidence drain waits even before the response job exists');
  await assert.rejects(r.adapter.requestEvidence({kind:'SYNTHETIC_CONCURRENT_CONSUMER'}),'a second consumer cannot steal the first cut');
  const body=r.emitResponse(first,{holdFinished:true});await body.entered.promise;await turns();assert.equal(settled,false);
  body.release();const rows=await evidence;assert.equal(rows.length,1);assert.equal(rows[0].intent.pathname,acquirePath);
  assert.equal(Object.keys(rows[0].before.tables).length,105);assert.equal(Object.keys(rows[0].after.tables).length,105);
  const item={index:0,intent:{kind:'SYNTHETIC_LATE_RESPONSE_JOB'},before,state:'INTENT'};
  await r.adapter.owner.validateRequestDelta(item,rows[0],rows[0].after,rows[0]);assert.equal(item.state,'COMPLETE');
 });
 await withSerializationRig(async r=>{
  const before=await r.seedOwnedOrder(),initial=core(r),readCount=r.readCount();
  const read=r.holdSnapshot(),observation=r.adapter.owner.observeCanonical();await read.entered.promise;
  const queued=r.beginBrowser(acquirePath,{mutate:()=>r.lock(true)});
  await turns();assert.equal(queued.continued,0,'external snapshot owns the barrier');
  read.release.resolve();await queued.dispatched.promise;
  const body=r.emitResponse(queued,{holdFinished:true});await body.entered.promise;
  let settled=false;observation.finally(()=>{settled=true;}).catch(()=>{});await turns();assert.equal(settled,false);
  body.release();const firstCut=await observation;
  assert.equal(JSON.parse(firstCut.tables.doc_edit_lock).length,1);
  assert(r.readCount()>=readCount+4,'initial read, before, after and stable repeat all occur');
  await r.startAPI(releasePath,{mutate:()=>r.lock(false)}).pending;
  const first=await r.validate(before,firstCut);
  assert.equal(first.item.intent.pathname,acquirePath);assert.equal(first.item.expanded,undefined);
  assert.equal(r.state().completed,initial.completed+2);assert.equal(r.state().consumed,initial.consumed+1);
  const second=await r.boundary(firstCut);
  assert.equal(second.item.intent.pathname,releasePath);assert.equal(second.after.tables.doc_edit_lock,'[]');
  assert.equal(r.state().consumed,initial.consumed+2);allActiveBounded(r);
 });
 await withSerializationRig(async r=>{
  const before=await r.seedOwnedOrder();
  await r.startAPI(acquirePath,{mutate:()=>r.lock(true)}).pending;
  r.setRows('sys_user',[{id:'00000000-0000-4000-8000-999999999999',username:'SYNTHETIC_FOREIGN'}]);
  await assert.rejects(r.boundary(before),{code:'A105_REQUEST_FOREIGN_USER'});
  assert.equal(r.sqlWrites(),0,'strict original ownership rejection cannot authorize restore');
 });
});

test('QUEUED_FAILURE_AND_CANCEL: failed queued Request, cancellation and retain never dispatch the next ticket',options,async()=>{
 for(const failure of ['queued-requestfailed','signal-before-grant','queued-deadline']){
  await withSerializationRig(async r=>{
   await r.seedOwnedOrder();const first=r.beginBrowser(acquirePath,{mutate:()=>r.lock(true)});await first.dispatched.promise;
   const existingTimers=r.deadlineTimers();const second=r.beginBrowser(releasePath,{mutate:()=>r.lock(false)});await turns();assert.equal(second.continued,0);
   if(failure==='queued-requestfailed'){r.requestFailed(second);assert.equal(r.state().active,1,'queued failure does not decrement the current owner');}
   else if(failure==='signal-before-grant')r.cancel();
   else {const queuedTimers=r.deadlineTimers().filter(timer=>!existingTimers.includes(timer));assert.equal(queuedTimers.length,1);r.fireDeadline(queuedTimers[0]);}
   await second.pending;assert.equal(second.continued,0);assert.equal(second.aborted,1);
   r.requestFailed(first);r.closeContext();await turns();await sticky(r);
   assert.equal(r.state().active,0);assert.equal(r.state().queued,0);assert.equal(r.deadlineTimers().length,0);assert.equal(r.abortListenerCount(),0);allActiveBounded(r);
   const next=r.startAPI(releasePath);await assert.rejects(next.pending);assert.equal(r.apiDispatches(),1);
  });
 }
 await withSerializationRig(async r=>{
  await r.seedOwnedOrder();const reads=r.readCount();
  r.onceSync('request-started',()=>r.retain());
  const first=r.beginBrowser(acquirePath),second=r.beginBrowser(releasePath);
  await Promise.allSettled([first.pending,second.pending]);await turns();
  assert.equal(first.continued+second.continued,0,'retain after intent fsync still stops final dispatch');
  assert.equal(first.aborted,1);assert.equal(second.aborted,1);assert.equal(r.readCount(),reads+1);
  await sticky(r);assert.equal(r.state().active,0);allActiveBounded(r);
 });
});

test('CONTINUE_UNCERTAINTY_SINGLE_RELEASE: throw before/after response retains transport uncertainty without replay',options,async()=>{
 for(const responseBeforeThrow of ['none','held-body','finished-body-before-reject']){
  await withSerializationRig(async r=>{
   await r.seedOwnedOrder();const completed=r.state().completed,continuation=r.pauseContinuation();let response;
   const first=r.beginBrowser(acquirePath,{continueError:syntheticError('SYNTHETIC_CONTINUE_THROW'),beforeThrow:responseBeforeThrow!=='none'?async action=>{response=r.emitResponse(action,{holdFinished:responseBeforeThrow==='held-body'});if(responseBeforeThrow==='finished-body-before-reject')await continuation.promise;}:undefined});
   const next=r.beginBrowser(releasePath);
   if(responseBeforeThrow==='finished-body-before-reject'){
    await first.dispatched.promise;await response.entered.promise;await turns();
    assert(r.events.some(e=>e.kind==='finished-return'&&e.pathname===acquirePath),'original body finishes before continue rejects');
    assert.equal(r.state().completed,completed,'even ready body/after/callback cannot publish before continue settles');
    assert.equal(next.continued,0);assert.equal(r.state().active,1);continuation.resolve();
   }
   await Promise.allSettled([first.pending,next.pending]);await turns();
   assert.equal(first.continued,1);assert.equal(first.aborted,1);assert.equal(next.continued,0);assert.equal(next.aborted,1);
   assert.equal(r.state().completed,completed);await sticky(r);
   if(responseBeforeThrow!=='finished-body-before-reject')assert.equal(r.state().unresolved,1,'continue throw cannot manufacture a transport terminal');
   await assert.rejects(r.adapter.owner.closeAndDrainRequestFence());assert.equal(r.fenceDispatches(),0);
   r.requestFailed(first);r.requestFailed(first);if(response)response.release();r.closeContext();await turns();
   assert.equal(r.state().active,0);assert.equal(r.state().completed,completed);await sticky(r);
   await assert.rejects(r.adapter.owner.closeAndDrainRequestFence());assert.equal(r.fenceDispatches(),0);allActiveBounded(r);
  });
 }
});

test('BODY_OR_COMPLETION_FAILURE: original body, snapshot, fsync and callback failures cannot publish usable completion',options,async()=>{
 for(const failure of ['finished-value','finished-rejection','requestfailed-race','after-snapshot','completion-fsync','onCompleted']){
  await withSerializationRig(async r=>{
   await r.seedOwnedOrder();const completed=r.state().completed;
   if(failure==='after-snapshot'){const hold=r.holdSnapshot(r.readCount()+2);hold.error=syntheticError('SYNTHETIC_AFTER_SNAPSHOT');hold.release.resolve();}
   if(failure==='completion-fsync')r.onceSync('request-completed',()=>{throw syntheticError('SYNTHETIC_COMPLETION_FSYNC');});
   if(failure==='onCompleted'){const hold=r.holdCompletion();hold.error=syntheticError('SYNTHETIC_COMPLETION_CALLBACK');hold.release.resolve();}
   const first=r.beginBrowser(acquirePath,{mutate:()=>r.lock(true)});await first.dispatched.promise;
   const next=r.beginBrowser(releasePath);const response=r.emitResponse(first,{holdFinished:failure==='requestfailed-race',finishedValue:failure==='finished-value'?'SYNTHETIC_BODY_FAILURE':null,finishedError:failure==='finished-rejection'?syntheticError('SYNTHETIC_FINISHED_REJECTED'):null});
   await response.entered.promise;if(failure==='requestfailed-race'){r.requestFailed(first);response.release();}
   await next.pending;await turns();await sticky(r);
   assert.equal(first.continued,1);assert.equal(next.continued,0);assert.equal(r.state().completed,completed,'no partial receipt becomes consumable');
   r.requestFailed(first);r.closeContext();await turns();assert.equal(r.state().active,0);allActiveBounded(r);
   await assert.rejects(r.adapter.owner.closeAndDrainRequestFence());assert.equal(r.fenceDispatches(),0);
  });
 }
 await withSerializationRig(async r=>{
  await r.seedOwnedOrder();const first=r.beginBrowser(acquirePath,{mutate:()=>r.lock(true)});await first.dispatched.promise;r.emitResponse(first);await r.adapter.owner.observeCanonical();
  const completed=r.state().completed;r.requestFailed(first);await turns();await sticky(r);
  assert.equal(r.state().active,0);assert.equal(r.state().completed,completed,'late contradictory failure cannot decrement twice');
 });
});

test('LOGOUT_CLOSE_RESTORE_BOUNDARY: normal logout seals admission and unknown prevents the real owner fence',options,async()=>{
 const actual=frozenOperatorFixture();await actual.login();
 try{
  await withSerializationRig(async r=>{
   const result=await r.actualRuntimeLogout();assert.equal(result.status,200);assert.equal(result.bodyFinished,true);
   const body=actual.events.indexOf('logout-body'),anon=actual.events.indexOf('session-anonymous'),closed=actual.events.indexOf('context-close');
   assert(body>=0&&body<anon&&anon<closed,'actual frozen runtime proves full body and anonymous session before close');
   assert(actual.receipts.some(row=>row.kind==='API_LOGOUT'&&row.authenticated===false));
   const closeIndex=r.events.findIndex(e=>e.kind==='runtime-context-close');
   assert(closeIndex>=0);assert(r.events.slice(closeIndex+1).some(e=>e.kind==='snapshot-enter'),'candidate after-snapshot runs after actual runtime context close');
   assert.deepEqual(core(r),{unknown:false,active:0,completed:1,consumed:0});assert.equal(r.retained(),false);
   const fence=await r.adapter.owner.closeAndDrainRequestFence();assert.equal(fence.state,'CLOSED');assert.equal(r.fenceDispatches(),1);assert.equal(r.sqlWrites(),0);
  },{manualFixture:actual});
 }finally{await actual.runtime.closeContexts();}
 for(const scenario of ['verified','unknown-write','post-drift']){
  await withSerializationRig(async r=>{
   const recovery=r.recovery(scenario);await recovery.initialize();
   const intent={method:'GET',pathname:'/api/lists/sales-order-list'},item=await recovery.beforeRequest(intent);
   const observed=await r.startAPI(intent.pathname,{method:intent.method}).pending;await recovery.afterRequest(item,observed);
   r.closeContext();
   if(scenario==='verified'){
    assert.deepEqual(await recovery.cleanup({clientsClosed:true,errors:[]}),{ok:true,originalRowsProtected:true,numberingPreserved:true,commitAttempts:1});
    assert.equal(r.adapter.owner.restorationState().postVerified,true);
    const fence=r.events.findIndex(e=>e.kind==='fence'),commit=r.events.findIndex(e=>e.kind==='synthetic-commit');
    assert(fence>=0&&commit>fence);assert(r.events.slice(fence+1,commit).some(e=>e.kind==='snapshot-enter'));
    assert(r.events.slice(commit+1).some(e=>e.kind==='snapshot-enter'),'actual frozen recovery can observe after attempted COMMIT');
   }else{
    await assert.rejects(recovery.cleanup({clientsClosed:true,errors:[]}));
    assert.equal(recovery.state().unknown,true);assert.equal(r.adapter.owner.restorationState().unknown,true);
   }
   assert.equal(r.sqlWrites(),1);await assert.rejects(recovery.cleanup({clientsClosed:true,errors:[]}));assert.equal(r.sqlWrites(),1);
  });
 }
 await withSerializationRig(async r=>{
  const before=await r.seedOwnedOrder({locked:true});const first=r.beginBrowser(releasePath,{mutate:()=>r.lock(false)});await first.dispatched.promise;
  const logout=r.startAPI(logoutPath);await turns();assert.equal(r.state().admissionSealed,false,'seal occurs at logout grant after prior business');
  r.emitResponse(first);await logout.pending;assert.equal(r.state().admissionSealed,true);
  await r.boundary(before);r.closeContext();const fence=await r.adapter.owner.closeAndDrainRequestFence();
  assert.equal(fence.state,'CLOSED');assert.equal(fence.activeCount,0);assert.equal(r.fenceDispatches(),1);assert.equal(r.sqlWrites(),0);assert.equal(r.retained(),false);
 });
 await withSerializationRig(async r=>{
  await r.seedOwnedOrder();await r.startAPI(logoutPath).pending;
  const late=r.beginBrowser(acquirePath);await late.pending;assert.equal(late.continued,0);assert.equal(late.aborted,1);await sticky(r);
  r.closeContext();await assert.rejects(r.adapter.owner.closeAndDrainRequestFence());assert.equal(r.fenceDispatches(),0);assert.equal(r.sqlWrites(),0);
 });
 await withSerializationRig(async r=>{
  await r.seedOwnedOrder({locked:true});const first=r.beginBrowser(releasePath,{mutate:()=>r.lock(false)});await first.dispatched.promise;
  const logout=r.startAPI(logoutPath),behind=r.beginBrowser(acquirePath,{mutate:()=>r.lock(true)});
  await turns();assert.equal(r.state().queued,2);assert.equal(behind.continued,0);assert.equal(r.state().admissionSealed,false);
  r.emitResponse(first);await Promise.allSettled([logout.pending,behind.pending]);await turns();
  assert.equal(first.continued,1);assert.equal(behind.continued,0);assert.equal(behind.aborted,1,'already queued business behind logout is retained and rejected, never reordered');
  assert.equal(r.state().admissionSealed,true);await sticky(r);r.closeContext();
  await assert.rejects(r.adapter.owner.closeAndDrainRequestFence());assert.equal(r.fenceDispatches(),0);assert.equal(r.sqlWrites(),0);
 });
 await withSerializationRig(async r=>{
  await r.seedOwnedOrder();const first=r.beginBrowser(acquirePath);await first.dispatched.promise;r.requestFailed(first);await turns();
  const logout=r.startAPI(logoutPath);await assert.rejects(logout.pending);assert.equal(r.apiDispatches(),1,'unknown cannot be bypassed for logout');
  r.closeContext();await assert.rejects(r.adapter.owner.closeAndDrainRequestFence());assert.equal(r.fenceDispatches(),0);await sticky(r);
 });
 await withSerializationRig(async r=>{
  for(const [pathname,body] of [['/api/system/login',{}],['/api/sales-orders/draft',{password:'SYNTHETIC_FORBIDDEN'}],['/api/not-approved',{}]])await assert.rejects(r.startAPI(pathname,{body}).pending);
  assert.equal(r.apiDispatches(),0,'original exact API and sensitive-body guards remain active');
 });
 await withSerializationRig(async r=>{
  const action=r.beginBrowser('/api/document-lifecycle/salesOrder/'+billNo+'/void',{bodyGetter(){throw syntheticError('SYNTHETIC_PASSWORD_BODY_READ');}});
  await action.dispatched.promise;assert.equal(action.continued,1,'original sensitive browser body remains opaque');
  r.requestFailed(action);r.closeContext();await turns();await sticky(r);
 });
});
