import {spawn} from 'node:child_process';
import * as fs from 'node:fs/promises';
import net from 'node:net';
import {fileURLToPath} from 'node:url';
import {RUN,OWNER,need,refuse,parse,exact,evaluateDatabase,redisProjection,failureCode} from './core.mjs';

const ROOT=fileURLToPath(new URL('.',import.meta.url));
export async function runProbe(io){
 const result={status:'REFUSED',diagnosticRunId:RUN,retainedOwnerRunId:OWNER,classification:'UNKNOWN',finiteReasons:[],databaseIdentity:null,counts:null,connectionCount:0,transactionCount:0,redisRequests:0,redisCounts:null,closed:false,unknown:true};
 let bridge;
 try{
  io.active();result.connectionCount=1;bridge=await io.open();
  const proof=await evaluateDatabase({query:async kind=>{result.transactionCount++;return bridge.query(kind);}},{active:io.active,verify:io.verify,compare:io.compare});
  Object.assign(result,proof);io.active();result.redisRequests=1;result.redisCounts=redisProjection(await io.redis());io.active();
  need(result.redisCounts.empty,'REDIS_NOT_EMPTY');result.status='PROJECTED';result.unknown=false;
 }catch(e){result.finiteReasons=[failureCode(e)];}
 finally{
  try{result.closed=await io.close(bridge);need(result.closed,'CLOSE_UNKNOWN');}catch{result.closed=false;if(!result.finiteReasons.includes('CLOSE_UNKNOWN'))result.finiteReasons.push('CLOSE_UNKNOWN');result.unknown=true;result.status='REFUSED';}
 }
 if(result.unknown){result.classification='UNKNOWN';result.databaseIdentity=null;result.counts=null;}
 return result;
}

export function realIO(binding,password,budgetMs){
 const deadline=Date.now()+budgetMs;let child=null,socket=null,ended=false,exit=null,error=false,buffer=Buffer.alloc(0),pending=null,frames=[],closedSeen=false;
 const active=()=>need(Date.now()<deadline-5000,'STATE_DEADLINE');
 const timers=new Set();
 const bounded=(p,ms,code)=>new Promise((resolve,reject)=>{const t=setTimeout(()=>{timers.delete(t);try{refuse(code);}catch(e){reject(e);}},Math.max(1,ms));timers.add(t);p.then(x=>{clearTimeout(t);timers.delete(t);resolve(x);},e=>{clearTimeout(t);timers.delete(t);reject(e);});});
 const next=()=>{active();if(frames.length)return Promise.resolve(frames.shift());need(!ended&&!error,'BRIDGE_UNKNOWN');return bounded(new Promise((resolve,reject)=>{pending={resolve,reject};}),Math.min(20000,deadline-Date.now()-5000),'BRIDGE_UNKNOWN');};
 const deliver=value=>{if(pending){const p=pending;pending=null;p.resolve(value);}else{need(frames.length<2,'BRIDGE_UNKNOWN');frames.push(value);}};
 const kill=()=>{if(child&&!ended){try{child.kill('SIGKILL');}catch{}}};
 const bridge={query:async kind=>{active();need(['METADATA','COMPLETE'].includes(kind),'BRIDGE_UNKNOWN');child.stdin.write(kind+'\n');return next();}};
 return {
  active,
  open:async()=>{
   active();need(child===null,'DATABASE_BUDGET_REJECTED');
   const java=binding.tools.find(p=>p.path.endsWith('/bin/java')).path,jdbc=binding.tools.find(p=>p.path.endsWith('/postgresql-42.7.11.jar')).path;
   child=spawn(java,['-XX:-UsePerfData','-cp',ROOT+'classes:'+jdbc,'RetainedJdbcBridge'],{cwd:ROOT,env:{PATH:'/usr/bin:/bin',HOME:ROOT,TMPDIR:ROOT+'jvm-tmp',LANG:'C'},stdio:['pipe','pipe','pipe']});
   child.stdin.on('error',()=>{error=true;});child.on('error',()=>{error=true;});
   child.stderr.on('data',()=>{error=true;kill();});
   child.stdout.on('data',chunk=>{try{need(chunk.length+buffer.length<=131080,'BRIDGE_UNKNOWN');buffer=Buffer.concat([buffer,chunk]);while(buffer.length>=4){const n=buffer.readUInt32BE();need(n>0&&n<=65536,'BRIDGE_UNKNOWN');if(buffer.length<n+4)break;const v=parse(buffer.subarray(4,n+4).toString('utf8'));buffer=buffer.subarray(n+4);deliver(v);}}catch{error=true;kill();}});
   exit=new Promise(resolve=>child.on('close',(code,signal)=>{ended=true;if(pending){pending.reject(new Error('BRIDGE_UNKNOWN'));pending=null;}resolve(code===0&&signal===null&&!error&&buffer.length===0);}));
   child.stdin.write(password+'\n');password='';const ready=await next();exact(ready,['kind','connections']);need(ready.kind==='OPEN'&&ready.connections===1,'BRIDGE_UNKNOWN');return bridge;
  },
  redis:async()=>{
   active();need(socket===null,'REDIS_REFUSED');
   const response=await bounded(new Promise((resolve,reject)=>{
    let data=Buffer.alloc(0);socket=net.createConnection({host:'127.0.0.1',port:63273});socket.on('error',reject);
    socket.on('connect',()=>socket.write('*2\r\n$4\r\nINFO\r\n$8\r\nkeyspace\r\n'));
    socket.on('data',chunk=>{try{need(data.length+chunk.length<=8210,'REDIS_REFUSED');data=Buffer.concat([data,chunk]);const i=data.indexOf('\r\n');if(i<0)return;const head=data.subarray(0,i).toString('ascii');need(/^\$[0-9]{1,4}$/.test(head),'REDIS_REFUSED');const n=Number(head.slice(1));need(n<=8192,'REDIS_REFUSED');if(data.length<i+2+n+2)return;need(data.length===i+2+n+2&&data.subarray(-2).toString()==='\r\n','REDIS_REFUSED');resolve(data.subarray(i+2,i+2+n).toString('utf8'));}catch(e){reject(e);}});
   }),Math.min(5000,deadline-Date.now()-5000),'REDIS_REFUSED');
   socket.destroy();await bounded(new Promise(resolve=>{if(socket.closed)resolve();else socket.once('close',resolve);}),1000,'CLOSE_UNKNOWN');return response;
  },
  close:async b=>{
   if(socket&&!socket.closed)socket.destroy();let graceful=false;
   try{if(child&&!ended&&!error&&b){child.stdin.write('CLOSE\n');const frame=await next();exact(frame,['kind','connections','transactions']);need(frame.kind==='CLOSED'&&frame.connections===1&&frame.transactions>=1&&frame.transactions<=3,'CLOSE_UNKNOWN');closedSeen=true;child.stdin.end();graceful=await bounded(exit,2000,'CLOSE_UNKNOWN');}}catch{}
   if(child&&!ended){kill();try{await bounded(exit,2000,'CLOSE_UNKNOWN');}catch{}}
   for(const t of timers)clearTimeout(t);timers.clear();buffer.fill(0);buffer=Buffer.alloc(0);frames=[];
   return child===null||Boolean(graceful&&closedSeen&&ended&&(!socket||socket.closed));
  }
 };
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
 let bytes=Buffer.alloc(0);
 try{
  need(process.argv.length===2);for await(const chunk of process.stdin){need(bytes.length+chunk.length<=512);bytes=Buffer.concat([bytes,chunk]);}
  const request=parse(bytes.toString('utf8'),512);bytes.fill(0);exact(request,['password','budgetMs']);need(typeof request.password==='string'&&/^[A-Za-z0-9_-]{43}$/.test(request.password)&&Number.isInteger(request.budgetMs)&&request.budgetMs>=10000&&request.budgetMs<=90000);
  const binding=parse(await fs.readFile(ROOT+'bindings.json','utf8'));const io=realIO(binding,request.password,request.budgetMs);request.password='';
  const result=await runProbe(io);process.stdout.write(JSON.stringify(result)+'\n');process.exitCode=result.unknown?1:0;
 }catch{bytes.fill(0);process.stdout.write(JSON.stringify({status:'REFUSED',code:'STATE_UNKNOWN'})+'\n');process.exitCode=1;}
}
