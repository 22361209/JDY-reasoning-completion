import test from 'node:test';
import assert from 'node:assert/strict';
import {constants} from 'node:fs';
import {driverFixture,plain,sha,RUN,ROOT} from './a135-driver-fixture.mjs';

test('real define/admit require fixed Codex UI plan and reject legacy READY/automatic false or budget/ports/actors drift',async()=>{
 const f=await driverFixture(),{driver,plan,approval,ready}=f;
 const admitted=driver.admitHumanOnlyPlan(plan,approval,ready);assert.equal(admitted.task,'A135_AGENT_COMPANION');assert.equal(admitted.operator,'codex');assert.equal(admitted.admission.humanLoginCount,0);assert.equal(admitted.admission.agentLoginCount,4);assert.equal(admitted.admission.normalUiPassword,true);assert.equal(admitted.approvedDriver,true);assert.deepEqual(Object.values(admitted.actors).map(a=>a.username),['a135_'+RUN+'_admin','a135_'+RUN+'_warehouse','a135_'+RUN+'_finance']);assert.deepEqual(plain(admitted.ports),{pg:54270,redis:63270,backend:18270,frontend:15270});
 assert.throws(()=>driver.admitHumanOnlyPlan(plan,approval,{status:'READY_AT_MAC',runId:RUN}),e=>e.code==='A135_CODEX_OPERATOR_REQUIRED');
 assert.throws(()=>driver.admitHumanOnlyPlan(plan,{...approval,automaticPasswordLogin:false},ready),e=>e.code==='HUMAN_ONLY_APPROVAL_FLAGS_REQUIRED');
 assert.throws(()=>driver.admitHumanOnlyPlan(plan,{...approval,budget:{...approval.budget,agentLogins:5}},ready));
 for(const mutate of [p=>{p.ports.pg=54271;},p=>{p.actors.ADMIN.username='foreign_admin';},p=>{p.admission.budget={...p.admission.budget,databaseWrongPasswordProbes:2};},p=>{p.admission.agentLoginCount=3;},p=>{p.operator='human';}]){const bad=structuredClone(plan);mutate(bad);assert.throws(()=>driver.admitHumanOnlyPlan(bad,{...approval,planSha256:sha(JSON.stringify(bad))},ready));}
 assert.equal(f.world.calls.length,0);assert.deepEqual(f.trace,[]);
});

test('real frozen four-key control remains sticky across signal, deadline and explicit retain',async()=>{
 const f=await driverFixture();for(const mode of ['signal','deadline','retain']){const ac=new AbortController();let now=1,marked=0;const c=f.control.createA135Control({signal:ac.signal,deadlineAt:100,now:()=>now,onRetain:()=>{marked++;}});assert(Object.isFrozen(c));assert.deepEqual(Object.keys(c).sort(),['assertActive','markRetain','mustRetain','signal']);c.assertActive();assert.equal(c.mustRetain(),false);if(mode==='signal')ac.abort();if(mode==='deadline')now=100;if(mode==='retain')c.markRetain('A135_TEST_RETAIN');assert.equal(c.mustRetain(),true);assert.throws(()=>c.assertActive(),e=>e.code==='A135_DISPATCH_REFUSED');now=0;assert.equal(c.mustRetain(),true);assert(marked>0);}
});

test('real outer driver retains failed body result and durable private files, including cancellation during failed-result publication',async()=>{
 const f=await driverFixture(),body={ok:false,syntheticReason:'expected fake body rejection'};const output=await f.execute({runBody:async()=>body,onPublicRecord:async r=>{if(r.kind==='HUMAN_ONLY_RESULT')f.emit('SIGTERM');}});
 assert.equal(output.status,'HUMAN_ONLY_FAILED');assert.equal(output.failure.code,'HUMAN_ONLY_BODY_NOT_ACCEPTED');assert.equal(output.body,body);assert.equal(output.retainData,true);assert.equal(output.credentialFilesRemoved,0);assert.equal(output.configurationFilesRemoved,0);assert(f.trace.includes('provider-close'));assert(f.trace.includes('native-close'));assert(!f.world.calls.some(c=>c.kind==='unlink'));assert.equal(f.timers.size,0);assert([...f.handlers.values()].every(s=>s.size===0));
 const writeFiles=f.world.calls.filter(c=>c.kind==='handle-write').map(c=>c.path);assert.equal(writeFiles.length,6); // claim + five fresh private/config files
 for(const path of writeFiles){const opened=f.world.calls.find(c=>c.kind==='open'&&c.path===path);assert(opened.flags&constants.O_NOFOLLOW);assert(opened.flags&constants.O_EXCL);const writeIndex=f.world.calls.findIndex(c=>c.kind==='handle-write'&&c.path===path);const syncIndex=f.world.calls.findIndex((c,i)=>i>writeIndex&&c.kind==='sync'&&c.path===path);const closeIndex=f.world.calls.findIndex((c,i)=>i>syncIndex&&c.kind==='close'&&c.path===path);assert(writeIndex<syncIndex&&syncIndex<closeIndex);const directory=path.slice(0,path.lastIndexOf('/'));assert(f.world.calls.slice(closeIndex+1).some(c=>c.kind==='sync'&&c.path===directory));}
 const resultRecord=f.publications.findLast(r=>r.kind==='HUMAN_ONLY_RESULT');assert.equal(resultRecord.status,'HUMAN_ONLY_FAILED');assert.equal(resultRecord.outerClosedExitRequired,true);assert(!JSON.stringify(resultRecord).includes('Initial password:'));assert.equal(f.admitted().a135Control.mustRetain(),true);
});

test('real outer driver never returns a PASS candidate cancelled during final publication; fake clean branch closes and removes exact files',async()=>{
 const cancelled=await driverFixture();let candidate;
 await assert.rejects(cancelled.execute({onPublicRecord:async r=>{if(r.kind==='HUMAN_ONLY_RESULT'){candidate=r;cancelled.emit('SIGINT');}}}),e=>e.code==='A135_FINAL_PUBLICATION_RETAIN');
 assert.equal(candidate.status,'HUMAN_ONLY_PASS');assert.equal(candidate.outerClosedExitRequired,true);assert.equal(cancelled.admitted().a135Control.mustRetain(),true);assert.equal(cancelled.timers.size,0);assert([...cancelled.handlers.values()].every(s=>s.size===0));
 const clean=await driverFixture();const result=await clean.execute();assert.equal(result.status,'HUMAN_ONLY_PASS');assert.equal(result.retainData,false);assert.equal(result.credentialFilesRemoved,4);assert.equal(result.configurationFilesRemoved,1);assert.equal(result.independentReadOnlyCloseout.status,'VERIFIED_READ_ONLY');assert.equal(result.wholeA135Accepted,false);assert.equal(result.priorAdoption.resetResponsesAdopted,167);assert.equal(clean.timers.size,0);assert(!clean.world.files.has(ROOT+'-credentials'));
});
