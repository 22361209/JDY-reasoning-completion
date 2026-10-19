import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {nativeRig,quietState,scoped,canonical,deferred,turns} from './native-closure-fixture.mjs';

const options={concurrency:false,timeout:5000};
const restore='BEGIN; SELECT 1; COMMIT;';
const actualSubstrateCommands=r=>r.events.filter(e=>e[0]==='substrate-command');
const privateDeletes=r=>r.events.filter(e=>['unlink','rmdir'].includes(e[0]));

test('SQL_STATE: canonical observer admits the current lease while strict restore requires every quiet field',options,async()=>{
 const r=await nativeRig(),scope=scoped(),query=canonical(scope),m=r.module;
 assert.equal(m.assertA105RequestQuiet(quietState()),true);
 const pending={...quietState(),active:1,queued:3,completing:1,unresolved:1,completed:5,consumed:2,admissionSealed:false,sealed:false};
 assert.equal(m.assertA105SqlRequestState(pending,{statement:query,options:{readOnly:true,runId:scope.runId},scope}),true);
 for(const key of ['unknown','active','queued','completing','unresolved','admissionSealed','sealed','completed','consumed']){
  const missing=quietState();delete missing[key];assert.throws(()=>m.assertA105SqlRequestState(missing,{statement:restore,options:{readOnly:false,runId:scope.runId},scope}));
 }
 for(const patch of [{active:1},{queued:1},{completing:1},{unresolved:1},{admissionSealed:false},{sealed:false},{completed:3},{unknown:true},{queued:-1},{completing:NaN},{consumed:'2'}])assert.throws(()=>m.assertA105SqlRequestState({...quietState(),...patch},{statement:restore,options:{readOnly:false,runId:scope.runId},scope}));
 for(const spec of [{statement:query+' ',options:{readOnly:true,runId:scope.runId}},{statement:query,options:{readOnly:false,runId:scope.runId}},{statement:query,options:{readOnly:true,runId:'different'}}])assert.throws(()=>m.assertA105SqlRequestState(pending,{...spec,scope}));
 assert.throws(()=>m.assertA105SqlRequestState({...pending,active:2},{statement:query,options:{readOnly:true,runId:scope.runId},scope}));
 assert.throws(()=>m.assertA105NativeCleanupGate({bodyEntered:false,requestState:{...quietState(),queued:1},nativeState:{unknown:false,pending:[]},backendState:{unknown:false,pending:false}}));
 assert.equal(r.events.length,0,'pure guard checks perform no boundary IO');
});

test('SQL_DISPATCH: real executor rechecks after scope await and runtime final boundary without sending restore',options,async()=>{
 for(const changeAt of ['scope-await','final-beforeDispatch']){
  const r=await nativeRig(),hold=deferred(),entered=deferred(),mutate=async()=>{entered.resolve();await hold.promise;r.patchState({queued:1});};
  if(changeAt==='scope-await')r.onScope(mutate);else r.onSql(mutate);
  const running=r.execute()(restore,{readOnly:false,runId:r.plan.runId});await entered.promise;await turns();assert.equal(r.events.filter(e=>e[0]==='sql-dispatch').length,0);hold.resolve();
  await assert.rejects(running);assert.equal(r.events.filter(e=>e[0]==='sql-dispatch').length,0);
 }
 const r=await nativeRig();r.setState({...quietState(),active:1,queued:2,completing:1,unresolved:1,admissionSealed:false,sealed:false,completed:3,consumed:1});
 await r.execute()(canonical(r.plan.scope),{readOnly:true,runId:r.plan.runId});assert.equal(r.events.filter(e=>e[0]==='sql-dispatch').length,1,'only exact read-only observer may cross pending state');
});

test('PRECLOSE_DURABILITY: state changing during final proof fsync never publishes a usable proof',options,async()=>{
 for(const boundary of ['proof-file','proof-directory']){
  const r=await nativeRig();await r.driver.run();const hold=deferred(),entered=deferred();
  r.memory.onSync(boundary==='proof-file'?r.proofFile:path.dirname(r.proofFile),async()=>{entered.resolve();await hold.promise;r.patchState({unresolved:1});});
  const seal=r.driver.sealPreclose();await entered.promise;assert.equal(r.driver.evidence().precloseProof,null);hold.resolve();await assert.rejects(seal);
  assert.equal(r.driver.evidence().precloseProof,null,'a written file alone is never a durable usable proof');
  await assert.rejects(r.driver.cleanup(),{code:'A105_CLEANUP_RETAIN'});
  assert.deepEqual(r.events.filter(e=>['clients-close','backend-close','frontend-close'].includes(e[0])).map(e=>e[0]),['clients-close','backend-close','frontend-close']);
  assert.equal(r.events.filter(e=>e[0]==='substrate-cleanup-enter').length,0);assert.equal(actualSubstrateCommands(r).length,0);
  await assert.rejects(r.privateCleanup());assert.equal(privateDeletes(r).length,0);assert.equal(r.control.mustRetain(),true);
 }
});

test('CLEANUP_INDEPENDENCE: missing state, changed awaited gate and client failure still close all independent owners',options,async()=>{
 for(const failure of ['missing-quiet-field','gate-await-change','client-close']){
  const r=await nativeRig();await r.driver.run();await r.driver.sealPreclose();
  if(failure==='missing-quiet-field'){const state=r.state();delete state.queued;r.setState(state);}
  if(failure==='gate-await-change')r.onPins(async()=>{await turns();r.patchState({completing:1});});
  if(failure==='client-close')r.failClients();
  await assert.rejects(r.driver.cleanup(),{code:'A105_CLEANUP_RETAIN'});
  assert.deepEqual(r.events.filter(e=>['clients-close','backend-close','frontend-close'].includes(e[0])).map(e=>e[0]),['clients-close','backend-close','frontend-close']);
  assert.equal(r.events.filter(e=>e[0]==='substrate-cleanup-enter').length,0);assert.equal(actualSubstrateCommands(r).length,0);
  assert.equal(r.driver.evidence().cleanupReport.retainData,true);assert.equal(r.control.mustRetain(),true);
  await assert.rejects(r.privateCleanup());assert.equal(privateDeletes(r).length,0);
 }
});

test('SUBSTRATE_FINAL_DISPATCH: cleanup identity await cannot send stop/remove after queue state changes',options,async()=>{
 const r=await nativeRig();await r.driver.run();await r.driver.sealPreclose();const hold=deferred(),entered=deferred();
 r.onCleanup(async()=>{entered.resolve();await hold.promise;r.patchState({queued:1});});
 const cleanup=r.driver.cleanup();await entered.promise;assert.equal(actualSubstrateCommands(r).length,0);hold.resolve();await assert.rejects(cleanup,{code:'A105_CLEANUP_RETAIN'});
 assert.equal(actualSubstrateCommands(r).length,0);assert.equal(r.io.command,r.originalCommand,'temporary final-dispatch wrapper is always restored');
 assert.deepEqual(r.events.filter(e=>['clients-close','backend-close','frontend-close'].includes(e[0])).map(e=>e[0]),['clients-close','backend-close','frontend-close']);
 await assert.rejects(r.privateCleanup());assert.equal(privateDeletes(r).length,0);assert.equal(r.control.mustRetain(),true);
});
