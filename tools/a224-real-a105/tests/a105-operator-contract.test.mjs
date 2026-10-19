import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,FRONT} from './a105-operator-fixture.mjs';

test('actual operator/helper/runtime perform login and 401/200/409 in exact order with observers armed and no sensitive reads',async()=>{
  const f=fixture();await f.login();assert.equal((await f.negative(401)).status,401);assert.deepEqual((await f.product()).data,{status:'VOID'});assert.equal((await f.negative(409)).status,409);
  await f.runtime.logoutUiPreservingPage(f.page);assert(!f.events.includes('context-close'));await f.runtime.closeContexts();
  assert.deepEqual(f.operator.coverage().lanes,['ADMIN_UI','VOID_401','VOID_200','VOID_409']);assert.equal(f.runtime.coverage().agentLoginCount,1);assert.equal(f.runtime.coverage().manualLoginCount,0);
  assert.deepEqual(f.counts,{reads:4,submits:4,unsafeReads:0,handles:0,logoutCalls:1});assert.equal(f.retained.length,0);assert(f.events.indexOf('observer-armed')<f.events.indexOf('fill-login-password'));assert(f.events.indexOf('session-anonymous')<f.events.indexOf('context-close'));
  assert(!JSON.stringify(f.receipts).includes('synthetic_A105'));assert.equal(f.humanWaits.size,0);
});

test('normal API logout completes body and anonymous session before actual context close',async()=>{
  const f=fixture();await f.login();const r=await f.apiLogout();assert.equal(r.status,200);assert(r.bodyFinished);const body=f.events.indexOf('logout-body'),anon=f.events.indexOf('session-anonymous'),close=f.events.indexOf('context-close');assert(body<anon&&anon<close);await f.runtime.closeContexts();assert.equal(f.counts.logoutCalls,1);assert.equal(f.retained.length,0);
});

test('out-of-order VOID and repeated login refuse without extra password submission',async()=>{
  const f=fixture();await f.login();await assert.rejects(f.product());assert.equal(f.counts.submits,1);assert(f.retained.length);await f.runtime.closeContexts();
  const g=fixture();await g.login();await assert.rejects(g.runtime.login(g.page,g.config.actor.username,'ADMIN'));assert.equal(g.counts.submits,1);await g.runtime.closeContexts();
});

test('product result must finish fully and report VOID',async()=>{
  const f=fixture({voidStatus:'DRAFT'});await f.login();await f.negative(401);await assert.rejects(f.product());await f.runtime.closeContexts();
});

test('context budget refuses second context before allocation',async()=>{
  const f=fixture();await f.login();assert.throws(()=>f.runtime.openUi(),/A105_ONE_CONTEXT_REQUIRED/);assert.equal(f.events.filter(e=>e==='context-start').length,1);await f.runtime.closeContexts();
});

test('login receipt failure sanitizes foreign errors and retains while browser closure remains independent',async()=>{
  const f=fixture({receiptFail:'AGENT_UI_SUBMISSION'});await assert.rejects(f.login(),/A105_LOGIN_FAILED/);assert.equal(f.counts.unsafeReads,0);assert(f.retained.length);await f.runtime.closeContexts();assert(f.events.includes('browser-close'));
});

test('failed logout status/body/anonymous proof remains sticky through repeat with independent context and browser closure',async()=>{
  for(const option of [{logoutStatus:500},{logoutBodyFail:true},{logoutAlive:true}]){const f=fixture(option);await f.login();await assert.rejects(f.apiLogout());assert(f.retained.includes('A105_LOGOUT_FAILED'));await assert.rejects(f.runtime.logoutUiPreservingPage(f.page));assert.equal(f.counts.logoutCalls,1);await f.runtime.closeContexts();assert(f.events.includes('context-close'));assert(f.events.includes('browser-close'));}
});

test('failed UI logout cannot fall back to second request; context close failures persist in cleanup receipt',async()=>{
  const f=fixture({logoutStatus:500,contextCloseFail:true});await f.login();const a=f.runtime.logoutUiPreservingPage(f.page),b=f.runtime.logoutUiPreservingPage(f.page);assert.equal(a,b);await assert.rejects(a);await assert.rejects(f.runtime.logoutUiPreservingPage(f.page));const r=await f.runtime.closeContexts();assert(r.errors.length);assert(f.events.includes('browser-close'));assert.equal(f.counts.logoutCalls,1);
});

test('original page origin binding refuses before another secret read',async()=>{
  const f=fixture();await f.login();f.setUrl(FRONT+'/foreign');await assert.rejects(f.operator.productVoidReady({page:f.page,pathname:'/api/document-lifecycle/salesOrder/OWNED-VOID/void'}));assert.equal(f.counts.reads,1);await f.runtime.closeContexts();
});
