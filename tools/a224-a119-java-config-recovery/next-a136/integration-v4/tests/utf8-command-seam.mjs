import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {EventEmitter} from 'node:events';
import vm from 'node:vm';
import test from 'node:test';

// Exercise the exact candidate method with in-memory streams and clock only.
// No native command, database, browser, credential or private file is accessed.
const source=await readFile(new URL('../stage/scripts/local-runtime.mjs',import.meta.url),'utf8');
const start=source.indexOf(' async command(executable,args,');
const end=source.indexOf('\n async launch(',start);
assert(start>=0&&end>start);
const method=source.slice(start,end).trim();
function harness(){
 const child=new EventEmitter();child.stdout=new EventEmitter();child.stderr=new EventEmitter();
 const kills=[],timers=[],spawnCalls=[];let stdin;
 child.stdin={end:value=>{stdin=value;}};child.kill=signal=>{kills.push(signal);return true;};
 const command=vm.runInNewContext('({'+method+'}).command',{
  Buffer,spawn:(...args)=>{spawnCalls.push(args);return child;},
  setTimeout:(callback,delay)=>{const t={callback,delay,cleared:false};timers.push(t);return t;},
  clearTimeout:timer=>{timer.cleared=true;}
 });
 let settled=false;
 const promise=command('/synthetic/owned-command',['fixed'],{stdin:'synthetic-input',env:{LANG:'C.UTF-8'},cwd:'/synthetic',timeout:37});
 promise.then(()=>{settled=true;},()=>{settled=true;});
 return {child,kills,timers,promise,spawnCalls,settled:()=>settled,stdin:()=>stdin};
}
function bytes(stream,value){for(const b of Buffer.from(value,'utf8'))stream.emit('data',Buffer.from([b]));}
const plain=value=>JSON.parse(JSON.stringify(value));

test('A136 command preserves split UTF8 and original combined byte/close/deadline contract',async()=>{
 {
  const h=harness(),out='中文🙂审计结束',err='错误🚦完成';
  const a=Buffer.from(out),b=Buffer.from(err);
  for(let i=0;i<Math.max(a.length,b.length);i++){
   if(i<a.length)h.child.stdout.emit('data',a.subarray(i,i+1));
   if(i<b.length)h.child.stderr.emit('data',b.subarray(i,i+1));
  }
  await Promise.resolve();assert.equal(h.settled(),false);
  h.child.emit('close',0,null);const r=await h.promise;
  assert.deepEqual(plain(r),{code:0,signal:null,out,err,timedOut:false,closed:true});
  assert(!r.out.includes('\uFFFD')&&!r.err.includes('\uFFFD'));
  assert.deepEqual(h.kills,[]);assert.equal(h.stdin(),'synthetic-input');
  assert.equal(h.spawnCalls.length,1);assert.equal(h.timers[0].delay,37);assert.equal(h.timers[0].cleared,true);
 }
 {
  const h=harness(),limit=1024*1024;
  h.child.stdout.emit('data',Buffer.alloc(limit-7,0x78));
  bytes(h.child.stderr,'界');bytes(h.child.stdout,'🙂');
  h.child.emit('close',0,null);const r=await h.promise;
  assert.equal(Buffer.byteLength(r.out)+Buffer.byteLength(r.err),limit);
  assert.equal(r.err,'界');assert(r.out.endsWith('🙂'));
  assert.equal(r.timedOut,false);assert.equal(r.closed,true);assert.deepEqual(h.kills,[]);
 }
 {
  const h=harness(),limit=1024*1024;
  h.child.stdout.emit('data',Buffer.alloc(limit,0x78));
  h.child.stderr.emit('data',Buffer.from('x'));
  assert.deepEqual(h.kills,['SIGKILL']);await Promise.resolve();assert.equal(h.settled(),false);
  h.child.emit('close',null,'SIGKILL');const r=await h.promise;
  assert.equal(r.timedOut,true);assert.equal(r.closed,true);assert.equal(r.code,null);assert.equal(r.signal,'SIGKILL');
  assert.equal(Buffer.byteLength(r.out)+Buffer.byteLength(r.err),limit);
 }
 {
  const h=harness();bytes(h.child.stdout,'已接收🙂');bytes(h.child.stderr,'超时');
  h.timers[0].callback();assert.deepEqual(h.kills,['SIGKILL']);
  await Promise.resolve();assert.equal(h.settled(),false);
  h.child.emit('close',null,'SIGKILL');const r=await h.promise;
  assert.equal(r.out,'已接收🙂');assert.equal(r.err,'超时');
  assert.equal(r.timedOut,true);assert.equal(r.closed,true);assert.equal(r.code,null);assert.equal(r.signal,'SIGKILL');
  assert.equal(h.timers[0].cleared,true);
 }
});
