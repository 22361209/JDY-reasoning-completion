import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture} from './a105-operator-fixture.mjs';

test('private credential permissions owner hardlink and symlink failures refuse before reads',async()=>{
  for(const mutateStat of [s=>s.mode=0o100644,s=>s.uid++,s=>s.nlink=2,s=>s.isSymbolicLink=()=>true]){const f=fixture({mutateStat});await assert.rejects(f.login());assert.equal(f.counts.reads,0);assert.equal(f.counts.submits,0);assert.equal(f.counts.handles,0);assert(f.retained.length);await f.runtime.closeContexts();}
});

test('noncanonical JSON extra field and invalid content are never disclosed',async()=>{
  for(const credential of ['PRIVATE_BAD_JSON','{}\n']){const f=fixture({credential});await assert.rejects(f.login(),/A105_LOGIN_FAILED/);assert.equal(f.counts.submits,0);assert.equal(f.counts.handles,0);assert(!JSON.stringify(f.receipts).includes(credential));await f.runtime.closeContexts();}
});

test('credential identity remains stable across login and sensitive clauses',async()=>{
  const f=fixture();await f.login();f.changeFile();await assert.rejects(f.negative(401));assert.equal(f.counts.reads,1);assert.equal(f.counts.submits,1);assert.equal(f.counts.handles,0);await f.runtime.closeContexts();
});

test('document replacement after password fill refuses submit and closes document handle',async()=>{
  const f=fixture({afterPasswordFill:({replaceDocument})=>replaceDocument()});await assert.rejects(f.login());assert.equal(f.counts.submits,0);assert.equal(f.counts.handles,0);assert(f.events.includes('handle-close'));await f.runtime.closeContexts();
});

test('config mutation and cancellation during credential read prevent fill and submit',async()=>{
  for(const onRead of [({config})=>config.actor.userId='00000000-0000-0000-0000-000000000003',({abort})=>abort.abort()]){const f=fixture({onRead});await assert.rejects(f.login());assert(!f.events.includes('fill-login-password'));assert.equal(f.counts.submits,0);await f.runtime.closeContexts();assert.equal(f.counts.handles,0);}
});

test('every private file handle closes independently if another close fails',async()=>{
  const f=fixture({fileCloseFail:true});await assert.rejects(f.login());assert.equal(f.counts.handles,0);assert.equal(f.counts.submits,0);assert(f.retained.includes('A105_OPERATOR_PRIVATE_CLOSE_FAILED'));await f.runtime.closeContexts();
});

test('cancelled late file open is eventually closed and cannot submit',async()=>{
  const f=fixture({onOpen:async({p,abort})=>{if(p.endsWith('.json')){abort.abort();await new Promise(resolve=>setTimeout(resolve,5));}}});await assert.rejects(f.login());await new Promise(resolve=>setTimeout(resolve,15));assert.equal(f.counts.handles,0);assert.equal(f.counts.submits,0);await f.runtime.closeContexts();
});

test('product VOID is bound to the exact draft from the preceding 401',async()=>{
  const f=fixture();await f.login();await f.negative(401);await assert.rejects(f.operator.productVoidReady({page:f.page,pathname:'/api/document-lifecycle/salesOrder/OTHER-OWNED/void'}),/A105_OPERATOR_DOCUMENT_SCOPE/);assert.equal(f.counts.reads,2);assert.equal(f.counts.submits,2);await f.runtime.closeContexts();
});

test('argument accessors refuse without reading them or touching credentials',async()=>{
  const f=fixture();let unsafe=0;const input=Object.defineProperty({},'page',{get(){unsafe++;throw Error('PRIVATE_GETTER');}});await assert.rejects(f.operator.onLoginWaitReady(input),/A105_OPERATOR_ARGUMENTS/);assert.equal(unsafe,0);assert.equal(f.counts.reads,0);await f.runtime.closeContexts();
});

test('unknown click outcome records one attempted submission without claiming completion or retry',async()=>{
  const f=fixture({clickFail:'login-submit'});await assert.rejects(f.login());const report=f.operator.coverage();assert.equal(report.agentLoginAttempts,1);assert.equal(report.agentLoginSubmissions,0);assert.deepEqual(report.attemptedLanes,['ADMIN_UI']);assert(report.failed);await assert.rejects(f.login());assert.equal(f.operator.coverage().agentLoginAttempts,1);await f.runtime.closeContexts();
});
