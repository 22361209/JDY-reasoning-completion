import test from 'node:test';
import assert from 'node:assert/strict';
import {withObserverRig,firstPath,secondPath} from './request-observer-reproduction-fixture.mjs';

// Serial execution is required: the unchanged BoundOwner imports node:fs directly.
// The fixture replaces that exact module object's IO only inside try/finally.
test('real adapter keeps active through finished, full105 after-snapshot and durable receipt; captured job drains before evidence', {concurrency:false}, async()=>{
 await withObserverRig({holdAfterSnapshot:true,holdCompletion:true},async r=>{
  const first=await r.browserMutation();assert.equal(first.continued,1);
  assert(r.events.indexOf('fs-sync:request-started')<r.events.indexOf('route-continue:'+firstPath));
  const response=r.emitResponse(first);await r.afterSnapshotEntered.promise;
  assert.equal(response.returned(),true);assert.deepEqual(r.adapter.state(),{unknown:false,active:1,completed:0,consumed:0});
  let evidenceSettled=false;const evidence=r.adapter.requestEvidence({kind:'SYNTHETIC_UI_BOUNDARY'}).finally(()=>{evidenceSettled=true;});
  r.releaseAfterSnapshot();await r.completedEntered.promise;
  assert(r.events.includes('fs-sync:request-completed'));assert.equal(r.adapter.state().active,1);assert.equal(r.adapter.state().completed,1);assert.equal(evidenceSettled,false);
  r.releaseCompletion();const rows=await evidence;
  assert.equal(rows.length,1);assert.equal(rows[0].bodyFinished,true);assert.equal(rows[0].intent.pathname,firstPath);assert.equal(Object.keys(rows[0].before.tables).length,105);assert.equal(Object.keys(rows[0].after.tables).length,105);
  assert.deepEqual(r.adapter.state(),{unknown:false,active:0,completed:1,consumed:1});assert.equal(r.retained(),false);
 });
});

test('API logout starting after response.finished but during after-snapshot becomes unknown before transport dispatch', {concurrency:false}, async()=>{
 await withObserverRig({holdAfterSnapshot:true},async r=>{
  const first=await r.browserMutation();const response=r.emitResponse(first);await r.afterSnapshotEntered.promise;
  assert.equal(response.returned(),true);assert.equal(r.adapter.state().active,1);
  await assert.rejects(r.startApi(),{code:'A105_OVERLAPPING_REQUEST_UNKNOWN'});
  assert.equal(r.apiDispatches(),0);assert.equal(r.adapter.state().unknown,true);assert.equal(r.retained(),true);
  assert.deepEqual(r.unknownCodes(),[{receiptId:null,code:'A105_OVERLAPPING_REQUEST_UNKNOWN'}]);
  r.releaseAfterSnapshot();await r.completedEntered.promise;
  await assert.rejects(r.adapter.requestEvidence({kind:'SYNTHETIC_UI_BOUNDARY'}),{code:'A105_REQUEST_UNKNOWN_STICKY'});
  assert.equal(r.adapter.state().active,0);assert.equal(r.adapter.state().unknown,true);
 });
});

test('second browser mutation after durable first completion but before completion callback returns aborts and preserves unknown', {concurrency:false}, async()=>{
 await withObserverRig({holdCompletion:true},async r=>{
  const first=await r.browserMutation();r.emitResponse(first);await r.completedEntered.promise;
  assert(r.events.includes('fs-sync:request-completed'));assert.deepEqual(r.adapter.state(),{unknown:false,active:1,completed:1,consumed:0});
  const second=await r.browserMutation(secondPath);
  assert.equal(second.continued,0);assert.equal(second.aborted,1);assert.equal(r.readCount(),2);
  assert.deepEqual(r.unknownCodes(),[{receiptId:null,code:'A105_OVERLAPPING_REQUEST_UNKNOWN'}]);assert.equal(r.retained(),true);
  r.releaseCompletion();await assert.rejects(r.adapter.requestEvidence({kind:'SYNTHETIC_UI_BOUNDARY'}),{code:'A105_REQUEST_UNKNOWN_STICKY'});
  assert.deepEqual(r.adapter.state(),{unknown:true,active:0,completed:1,consumed:0});
 });
});

test('requestEvidence jobs snapshot does not include a later response job and fails closed on active pending request', {concurrency:false}, async()=>{
 await withObserverRig({},async r=>{
  const first=await r.browserMutation();const scope=r.pauseNextScope();
  const evidence=r.adapter.requestEvidence({kind:'SYNTHETIC_UI_BOUNDARY'}).then(value=>({value}),error=>({error}));
  await scope.entered.promise; // Promise.all([...jobs]) has already captured an empty set.
  const response=r.emitResponse(first,{holdFinished:true});await response.entered.promise;
  scope.release.resolve();const pending=await evidence;
  assert.equal(pending.error?.code,'A105_PENDING_REQUESTS');assert.equal(response.returned(),false);
  assert.deepEqual(r.adapter.state(),{unknown:false,active:1,completed:0,consumed:0});assert.equal(r.retained(),false);
  response.release();const rows=await r.adapter.requestEvidence({kind:'SYNTHETIC_UI_BOUNDARY'});
  assert.equal(rows.length,1);assert.deepEqual(r.adapter.state(),{unknown:false,active:0,completed:1,consumed:1});
 });
});
