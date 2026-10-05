import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import vm from 'node:vm';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
const root='/Users/linzhenyue/Projects/JDY 推理补完';
const require=createRequire(`${root}/frontend/package.json`);
const parser=require('@babel/parser');
const file=`${root}/scripts/a43-operation-log-export-regression.mjs`;
const source=await readFile(file,'utf8');
const ast=parser.parse(source,{sourceType:'module'});
const wanted=['recordPhase','observeWithin','deferredObservation','createPresetResponseBarrier'];
const extracted=ast.program.body.filter(n=>n.type==='FunctionDeclaration'&&wanted.includes(n.id.name)).map(n=>source.slice(n.start,n.end)).join('\n');
assert.equal(ast.program.body.filter(n=>n.type==='FunctionDeclaration'&&wanted.includes(n.id.name)).length,4);
const results=[];
function harness(overrides={},timerScale=1){
 const body=Buffer.from(JSON.stringify([{id:'default-preset',isDefault:true,query:{keyword:''}}]));
 const state={fetched:0,fulfilled:0,aborted:0,disposed:0,body};
 const response={body:async()=>body,status:()=>200,dispose:async()=>{state.disposed++;},...overrides.response};
 const route={request:()=>({method:()=> 'GET'}),fetch:async(options)=>{state.fetched++;state.options=options;return response;},fulfill:async(options)=>{state.fulfilled++;state.originalResponse=options.response;},abort:async()=>{state.aborted++;},fallback:async()=>{state.fallback=true;},...overrides.route};
 const evidence={timeline:[]};
 const context=vm.createContext({evidence,frontendUrl:'http://127.0.0.1:5173/',artifacts:{documents:{red:{billNo:'TEST-RED-001'}}},createHash,URL,Date,JSON,Promise,Error,String,setTimeout:(f,ms)=>setTimeout(f,ms*timerScale),clearTimeout,errorText:(e)=>e?.message??String(e),assert:(ok,message)=>assert.ok(ok,message)});
 vm.runInContext(`${extracted}\nglobalThis.factory=createPresetResponseBarrier;`,context);
 const gate=context.factory({});
 return {gate,state,route,response,evidence};
}
async function run(name,fn){await fn();results.push({name,ok:true});}
await run('holds exact real body until release and keeps fetch limits',async()=>{
 const h=harness();const task=h.gate.handler(h.route);await h.gate.received.promise;
 assert.equal(h.state.fulfilled,0);assert.equal(h.gate.state.upstreamBodyComplete,true);
 h.gate.release('keyword-filled-and-read-back');await h.gate.completed.promise;await task;
 assert.equal(h.state.originalResponse,h.response);assert.equal(h.state.fulfilled,1);assert.equal(h.state.disposed,1);assert.equal(h.gate.state.handlerSettled,true);
 assert.equal(h.state.options.timeout,30000);assert.equal(h.state.options.maxRetries,0);assert.equal(h.state.options.maxRedirects,0);
 assert.equal(h.gate.state.upstreamBodySha256,createHash('sha256').update(h.state.body).digest('hex'));
});
await run('body readiness does not resolve before real body completion',async()=>{
 let finish;const pending=new Promise(r=>{finish=r;});const h=harness({response:{body:()=>pending}});
 const task=h.gate.handler(h.route);await Promise.resolve();await Promise.resolve();assert.equal(h.gate.state.upstreamBodyComplete,false);
 finish(h.state.body);await h.gate.received.promise;h.gate.release('test-finally');await h.gate.completed.promise;await task;
});
await run('upstream transport failure aborts and remains the observation error',async()=>{
 const h=harness({route:{fetch:async()=>{throw new Error('upstream failure');}}});const task=h.gate.handler(h.route);
 await assert.rejects(h.gate.received.promise,/upstream failure/);await assert.rejects(h.gate.completed.promise,/upstream failure/);await task;
 assert.equal(h.state.aborted,1);assert.match(h.gate.state.error,/upstream failure/);
});
await run('nonchallenging default body refuses a vacuous race pass',async()=>{
 const h=harness({response:{body:async()=>Buffer.from(JSON.stringify([{id:'same',isDefault:true,query:{keyword:'TEST-RED-001'}}]))}});const task=h.gate.handler(h.route);
 await assert.rejects(h.gate.received.promise,/challenge/);await assert.rejects(h.gate.completed.promise,/challenge/);await task;assert.equal(h.state.fulfilled,0);assert.equal(h.state.aborted,1);
});
await run('unreleased gate deadline settles through abort',async()=>{
 const h=harness({},0.001);const task=h.gate.handler(h.route);await h.gate.received.promise;
 await assert.rejects(h.gate.completed.promise,/preset release observation exceeded 30000ms/);await task;assert.equal(h.state.aborted,1);assert.equal(h.gate.state.handlerSettled,true);
});
await run('fulfill failure and dispose failure are preserved',async()=>{
 const h=harness({route:{fulfill:async()=>{throw new Error('fulfill failure');}},response:{dispose:async()=>{throw new Error('dispose failure');}}});const task=h.gate.handler(h.route);await h.gate.received.promise;h.gate.release('test-finally');
 await assert.rejects(h.gate.completed.promise,/fulfill failure/);await task;assert.match(h.gate.state.error,/fulfill failure/);assert.match(h.gate.state.cleanupErrors[0].message,/dispose failure/);
});
await run('duplicate matching GET cannot bypass held first response',async()=>{
 const h=harness();const first=h.gate.handler(h.route);await h.gate.received.promise;const second=h.gate.handler(h.route);
 await assert.rejects(h.gate.completed.promise,/one exact initialization GET/);h.gate.release('test-finally');await Promise.all([first,second]);
 assert.equal(h.gate.state.requestCount,2);assert.equal(h.state.fetched,1);assert.equal(h.state.aborted,1);assert.match(h.gate.state.error,/one exact/);
});
await run('exact origin and path; non-GET falls back without gated write',async()=>{
 const h=harness({route:{request:()=>({method:()=> 'POST'})}});assert.equal(h.gate.matchesUrl(new URL('http://127.0.0.1:5173/api/list-presets/operation-log-list')),true);assert.equal(h.gate.matchesUrl(new URL('http://example.invalid/api/list-presets/operation-log-list')),false);assert.equal(h.gate.matchesUrl(new URL('http://127.0.0.1:5173/api/list-presets/other')),false);
 await h.gate.handler(h.route);assert.equal(h.state.fallback,true);assert.equal(h.gate.state.requestCount,0);assert.equal(h.state.fetched,0);
});
const output={kind:'PURE_EXTRACTED_A43_BARRIER_HELPER_OFFLINE',sourceSha256:createHash('sha256').update(source).digest('hex'),count:results.length,ok:true,tests:results,boundary:'Actual source helpers extracted with Babel; fake routes/timers only. No browser/API/DB/Docker, no entire entry execution, no product behavior acceptance.'};
await writeFile('/tmp/a219-r3-a43-barrier-offline-result.json',JSON.stringify(output,null,2)+'\n');
console.log(JSON.stringify(output));
