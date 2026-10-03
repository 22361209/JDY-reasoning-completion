#!/usr/bin/env node
import assert from "node:assert/strict";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import vm from "node:vm";
import { performance } from "node:perf_hooks";
import { setTimeout as sleep } from "node:timers/promises";

const source = await readFile(new URL('./a135-public-security-boundary-regression.mjs', import.meta.url), 'utf8');
const guard = await readFile(new URL('./helpers/regression-child-process-guard.mjs', import.meta.url), 'utf8');
const names = ['errorText','safeTransportDiagnostic','transportFailure','sorted','sha256','redisRateKeys',
  'redisCommand','registerRedisPrefixContracts','validateRedisKeys','redisKeys','redisReadCommand','redisInteger','redisSnapshot',
  'clearRedisPrefix','postPasswordReset','proveCappedRequest','postAlreadyRateLimitedPasswordReset'];
function extract(text, name) {
  const matches = [...text.matchAll(new RegExp(`^(?:async )?function ${name}\\([^\\n]*\\) \\{[\\s\\S]*?^\\}`, 'gm'))];
  assert.equal(matches.length, 1, `actual function ${name} must be unique`);
  return matches[0][0];
}
const selectedSource = names.map(name => extract(source,name)).join('\n');
const token='012345abcdef', prefix=`jdy:a135:{${token}-main}`, sourcePrefix=`jdy:a135:{${token}-source}`;
const digest=value=>createHash('sha256').update(value).digest('hex');
const expectedKeys=[`${prefix}:global`,`${prefix}:source:${digest('127.0.0.1')}`,`${prefix}:account:${digest('user1')}`];
const cases=[], unhandled=[];
process.on('unhandledRejection',error=>unhandled.push(error));
async function check(name,action){await action();cases.push(name);}
function fixture(options={}) {
  const calls=[], children=[], posts=[], diagnostics=[]; let active=0,maximum=0;
  const spawn=(command,args,spawnOptions)=>{
    assert.equal(command,'docker'); assert.equal(spawnOptions.timeout,10000);assert.equal(spawnOptions.killSignal,'SIGKILL');
    assert.deepEqual(Array.from(spawnOptions.stdio),['ignore','pipe','pipe']);assert.equal(Object.hasOwn(spawnOptions,'signal'),false);
    calls.push(Array.from(args)); if(options.mode==='throw')throw Object.assign(new Error('private spawn diagnostic'),{code:'ECONNRESET'});
    const child=new EventEmitter();child.stdout=new EventEmitter();child.stderr=new EventEmitter();let closed=false;
    active++;maximum=Math.max(maximum,active);children.push(child);
    const close=(code=0,signal=null)=>{if(closed)return;closed=true;active--;child.emit('close',code,signal);};
    child.kill=signal=>{if(options.mode==='kill-throws'){setTimeout(()=>close(1),20);throw new Error('private kill error');}queueMicrotask(()=>close(null,signal));return true;};
    setTimeout(()=>{
      if(options.mode==='timeout')return;
      if(options.mode==='error'){
        child.emit('error',Object.assign(new Error('private docker output'),{code:'ECONNRESET'}));
        setTimeout(()=>close(1),20);return;
      }
      if(['stdout-error','stderr-error','kill-throws'].includes(options.mode)){(options.mode==='stderr-error'?child.stderr:child.stdout).emit('error',Object.assign(new Error('private stream'),{code:'EPIPE'}));return;}
      if(options.mode==='signal'){close(null,'SIGTERM');return;}
      if(options.mode==='nonzero'){child.stderr.emit('data',Buffer.from('private credential in stderr'));close(7);return;}
      if(options.mode==='overflow'){child.stdout.emit('data',Buffer.alloc(32769,65));return;}
      if(options.mode==='stderr-overflow'){child.stderr.emit('data',Buffer.alloc(32769,65));return;}
      const cmd=args[6], key=args[7];
      const response=options.respond?.(cmd,key,calls.length) ?? (cmd==='--scan'?expectedKeys.join('\n'):cmd==='GET'?'100':'20000');
      child.stdout.emit('data',Buffer.from(response+'\n'));close();
    },3);
    return child;
  };
  const context=vm.createContext({assert:(v,m)=>assert(v,m),createHash,Buffer,Map,Set,Error,AggregateError,performance:options.performance??performance,
    setTimeout:options.mode==='timeout'?(fn,_ms)=>setTimeout(fn,20):setTimeout,clearTimeout,spawn,
    redisPrefixContracts:new Map(),transportDiagnostics:diagnostics,transportFailureDiagnostics:new WeakMap(),passwordResetCheckpoint:"not-started",
    execFileSync:(_command,args)=>{options.syncCalls?.push(args.slice(6));return options.syncResult??'';},
    postPublicPasswordResetRequest:async(...args)=>{posts.push(args);return options.post?.(posts.length)??{status:200,text:async()=>'{"ok":true}',headers:{get:()=>null}};}});
  const methods=new vm.Script(selectedSource+'\n({'+names.join(',')+'})').runInContext(context);
  methods.registerRedisPrefixContracts(token,[['source',Array.from({length:13},(_,i)=>`source${i}`)],['main',['user1','user2']],['bad',[]],['guard-default',[]],['guard-production',[]],['guard-local-production',[]]]);
  return {methods,context,calls,children,posts,diagnostics,get active(){return active;},get maximum(){return maximum;}};
}
await check('actual asynchronous snapshots are sequential and let the event loop advance',async()=>{
  const h=fixture();let ticks=0;const ticker=setInterval(()=>ticks++,1);
  try{const s=await h.methods.redisSnapshot(prefix,102);assert.equal(s.keys.length,3);assert.equal(h.calls.length,7);assert.equal(h.maximum,1);assert.equal(h.active,0);assert(ticks>2);}
  finally{clearInterval(ticker);}
});
for(const mode of ['throw','error','signal','nonzero','timeout','overflow','stderr-overflow','stdout-error','stderr-error','kill-throws'])await check(`${mode} fails safely after process close`,async()=>{
  const h=fixture({mode});let settled=false;const outcome=h.methods.redisReadCommand(prefix,'GET',expectedKeys[0]);outcome.catch(()=>{settled=true;});
  if(['error','kill-throws'].includes(mode)){await sleep(10);assert.equal(settled,false);assert.equal(h.active,1);}
  await assert.rejects(outcome,error=>{assert.equal(error.code,'A135_TRANSPORT_FAILED');assert(!error.message.includes('private'));assert(h.active===0);return true;});
});
for(const raw of ['','0','-1','-2','NaN','1.5',' 100','100 ','01','9007199254740992','1001'])await check(`invalid Redis counter ${JSON.stringify(raw)} rejects`,async()=>{
  const h=fixture({respond:cmd=>cmd==='GET'?raw:'20000'});await assert.rejects(h.methods.proveCappedRequest(prefix));assert.equal(h.posts.length,0);
});
for(const raw of ['0','-1','-2','','600001'])await check(`invalid capped TTL ${JSON.stringify(raw)} rejects`,async()=>{
  const h=fixture({respond:cmd=>cmd==='GET'?'100':raw});await assert.rejects(h.methods.proveCappedRequest(prefix));
});
await check('foreign prefix/key and unregistered account hash reject before I/O',async()=>{
  const h=fixture();await assert.rejects(h.methods.redisReadCommand(prefix+'x','GET',expectedKeys[0]));
  await assert.rejects(h.methods.redisReadCommand(prefix,'GET',`${prefix}:account:${digest('foreign')}`));
  assert.equal(h.calls.length,0);assert.throws(()=>h.methods.validateRedisKeys(prefix,expectedKeys[0]+'x',102));
});
await check('duplicate and count overflow scans fail before GET or DEL',async()=>{
  const syncCalls=[];const h=fixture({syncCalls,syncResult:[expectedKeys[0],expectedKeys[0]].join('\n')});
  assert.throws(()=>h.methods.clearRedisPrefix(prefix));assert.equal(syncCalls.length,1);
  const keys=Array.from({length:13},(_,i)=>`${sourcePrefix}:account:${digest(`source${i}`)}`);
  assert.throws(()=>h.methods.validateRedisKeys(sourcePrefix,keys.join('\n'),12));
});
for(const suffix of [' \n','\n\n','\r\n\n'])await check('cleanup rejects malformed final key before DEL '+JSON.stringify(suffix),async()=>{
  const syncCalls=[];const h=fixture({syncCalls,syncResult:expectedKeys[0]+suffix});
  assert.throws(()=>h.methods.clearRedisPrefix(prefix));assert.equal(syncCalls.length,1);assert.equal(syncCalls[0][0],'--scan');
});
await check('forged and cyclic diagnostics never bypass safe public error projection',async()=>{
  const h=fixture();const diagnostic={cookie:'private cookie'};diagnostic.loop=diagnostic;
  const error=Object.assign(new Error('private message'),{diagnostic});
  assert(!h.methods.errorText(error).includes('private'));
  const hostile={get cause(){throw new Error('private getter');}};
  assert(!h.methods.errorText(hostile).includes('private'));
});
await check('cleanup accepts no more than104 exact owned keys',async()=>{
  const h=fixture();assert.throws(()=>h.methods.validateRedisKeys(prefix,'',105));assert.throws(()=>h.methods.registerRedisPrefixContracts(token,[]));
});
await check('whole proof elapsed time is deducted conservatively',async()=>{
  let now=0;const h=fixture({performance:{now:()=>now},respond:cmd=>{now+=3000;return cmd==='GET'?'100':'20000';}});
  await assert.rejects(h.methods.proveCappedRequest(prefix),/TTL/);assert.equal(h.calls.length,4);
});
await check('proof is rechecked immediately before sending HTTP',async()=>{
  const h=fixture({performance:{now:()=>6000}});h.context.proveCappedRequest=async()=>({startedAt:0,minimumTtl:15000});
  await assert.rejects(h.methods.postAlreadyRateLimitedPasswordReset('http://127.0.0.1:1','u','note',prefix));assert.equal(h.posts.length,0);
});
await check('first capped request proves four values before one HTTP send',async()=>{
  const h=fixture();await h.methods.postAlreadyRateLimitedPasswordReset('http://127.0.0.1:1','u','note',prefix);assert.equal(h.posts.length,1);assert.equal(h.calls.length,4);
});
await check('transport retry obtains a new four-value proof and is capped at two',async()=>{
  const h=fixture({post:async()=>{throw Object.assign(new Error('secret endpoint'),{code:'ECONNRESET'});}});
  await assert.rejects(h.methods.postAlreadyRateLimitedPasswordReset('http://127.0.0.1:1','u','note',prefix),e=>e.diagnostic.attempt===2);
  assert.equal(h.calls.length,8);assert.equal(h.posts.length,2);assert(!JSON.stringify(h.diagnostics).includes('secret'));
});
await check('first transport error plus failed second proof cannot send a second request',async()=>{
  const h=fixture({respond:(cmd,_key,n)=>cmd==='GET'?(n>4?'99':'100'):'20000',post:async()=>{throw new Error('secret');}});
  await assert.rejects(h.methods.postAlreadyRateLimitedPasswordReset('http://127.0.0.1:1','u','note',prefix));assert.equal(h.posts.length,1);assert.equal(h.calls.length,5);
});
await check('HTTP rejection or malformed body is returned once for caller assertions, never retried',async()=>{
  const h=fixture({post:async()=>({status:503,text:async()=>'not-json',headers:{get:()=>null}})});
  const r=await h.methods.postAlreadyRateLimitedPasswordReset('http://127.0.0.1:1','u','note',prefix);assert.equal(r.status,503);assert.equal(h.posts.length,1);
});
await check('response-body transport failure uses the same two-attempt bound',async()=>{
  const h=fixture({post:async()=>({status:200,text:async()=>{throw Object.assign(new Error('body secret'),{code:'UND_ERR_SOCKET'});}})});
  await assert.rejects(h.methods.postAlreadyRateLimitedPasswordReset('http://127.0.0.1:1','u','note',prefix));assert.equal(h.posts.length,2);
});
await check('cause and AggregateError trees are bounded, cycle-safe and omit all payload fields',async()=>{
  const h=fixture();const inner=Object.assign(new Error('password=private'),{code:'ECONNRESET',errno:-54,syscall:'read'});inner.cause=inner;
  const error=new AggregateError(Array.from({length:40},()=>new Error('cookie=secret')),'stderr=secret',{cause:inner});
  const d=h.methods.safeTransportDiagnostic('capped-request',performance.now(),error,2);const text=JSON.stringify(d);
  assert(!/private|password|cookie|secret|stderr/.test(text));assert(text.includes('ECONNRESET'));assert(text.length<5000);assert.equal(d.error.cause.errno,-54);
});
await check('short-lived global key is measured first in both real sequential snapshots',async()=>{
  let now=0;const globalKey=`${sourcePrefix}:global`,sourceKey=`${sourcePrefix}:source:${digest('127.0.0.1')}`;
  const keys=[globalKey,sourceKey,...Array.from({length:10},(_,i)=>`${sourcePrefix}:account:${digest(`source${i}`)}`)];
  const h=fixture({performance:{now:()=>now},respond:(cmd,key)=>{
    now+=1800;
    if(cmd==='--scan')return keys.slice().sort().join('\n');
    if(cmd==='GET')return key===globalKey&&now>=60000?'':'10';
    return String((key===globalKey?60000:key===sourceKey?600000:900000)-now);
  }});
  const before=await h.methods.redisSnapshot(sourcePrefix,12),after=await h.methods.redisSnapshot(sourcePrefix,12);
  assert.equal(before.values[globalKey],10);assert.equal(after.values[globalKey],10);assert(after.ttlMs[globalKey]>0);assert(now>60000);
  assert.equal(h.calls[1][7],globalKey);assert.equal(h.calls[26][7],globalKey);assert.equal(h.calls.length,50);
  assert.equal(before.elapsedMs,45000);assert.equal(after.elapsedMs,45000);
});
await check('expired key failure names safe phase, key category and value kind without raw key',async()=>{
  const h=fixture({respond:(cmd,key)=>cmd==='--scan'?expectedKeys.join('\n'):key===expectedKeys[0]?'':'100'});
  h.context.passwordResetCheckpoint='source-after-snapshot';
  await assert.rejects(h.methods.redisSnapshot(prefix,102),error=>{
    const d=JSON.parse(h.methods.errorText(error));assert.equal(d.checkpoint,'source-after-snapshot');
    assert.equal(d.error.redisValueKind,'empty');assert.equal(d.error.redisKeyKind,'global');assert.equal(d.error.redisField,'counter');
    assert(!JSON.stringify(d).includes(prefix));return true;
  });
});
// Actual guard classifiers, without loading installGuard or executing Docker.
const normalizerNames=['safeRegressionDatabaseName','normalizedPsqlArguments','normalizedPgDumpArguments',
  'normalizedCreateDatabaseArguments','normalizedDropDatabaseArguments','normalizedRedisArguments','normalizedDockerInvocation'];
const normalize=new vm.Script(normalizerNames.map(n=>extract(guard,n)).join('\n')+'\nnormalizedDockerInvocation').runInNewContext({
  trustedRegExpTest:Function.call.bind(RegExp.prototype.test),trustedArrayIncludes:Function.call.bind(Array.prototype.includes),
  trustedArraySlice:Function.call.bind(Array.prototype.slice),trustedStringSlice:Function.call.bind(String.prototype.slice),trustedString:String,trustedSetHas:Function.call.bind(Set.prototype.has),
  allowedRedisCommands:new Set(['GET','PTTL']),regressionDockerPostgresContainer:'jdy-erp-postgres',regressionDockerRedisContainer:'jdy-erp-redis',
  regressionDockerToolPaths:{'redis-cli':'/usr/local/bin/redis-cli'}});
await check('actual guard normalizes every new read invocation without broadening commands',async()=>{
  const h=fixture();await h.methods.redisSnapshot(prefix,102);
  for(const call of h.calls){const v=normalize(call);assert(v);assert.equal(v.tool,'redis-cli');assert.equal(v.container,'jdy-erp-redis');}
});
await sleep(0);assert.deepEqual(unhandled,[]);
const result={ok:true,count:cases.length,cases,sourceSha256:digest(source),guardSha256:digest(guard),unhandledRejections:0,
  limits:['Actual source functions with controlled child/HTTP behavior; no actual Docker/Redis or live backend.','Production guard classifier tested without installing the guard; standard targeted gate supplies integration proof.']};
await mkdir(new URL('../verification/a210-r7/',import.meta.url),{recursive:true});
await writeFile(new URL('../verification/a210-r7/transport-contract.json',import.meta.url),JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify(result,null,2));
