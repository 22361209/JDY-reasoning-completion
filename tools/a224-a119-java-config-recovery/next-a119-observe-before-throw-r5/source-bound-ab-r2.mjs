import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import {constants} from 'node:fs';
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';

const NODE={path:'/opt/homebrew/Cellar/node/26.5.1/bin/node',sha256:'84db1fd4614aca4dd5317f06694a5c42f38597c0efd743de509041bf32daadbc',bytes:68032};
const DONOR={path:'/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository/tools/a224-a119-java-config-recovery/next-a119-ordinary-closure-r4/stage/project/scripts/helpers/a119-late-read.mjs',sha256:'6ff8da10e0f850ddbf500a2bca637013b5c4790439e99f9b34751cabfdc1c32b',bytes:9125};
const BOUNDED_SHA='5da525c44438f20305f2d37bfcaaf477b516346a7e1dfd36e9685540591c568c';
const START=' const bounded=async promise=>{',END='\n const target=';
const ORIGINAL="  if(failure)throw failure;\n  const result=await Promise.race([Promise.resolve(promise).then(value=>({value}),error=>({error})),deadline.promise]);";
const OBSERVE_FIRST="  const observed=Promise.resolve(promise).then(value=>({value}),error=>({error}));\n  if(failure)throw failure;\n  const result=await Promise.race([observed,deadline.promise]);";
const MARKERS=['PRIMARY_CAUGHT','CLEANUP_STARTED','CLEANUP_FINISHED','TURN_FINISHED','DONE','PRIMARY_MISMATCH','UNEXPECTED_SUCCESS','HARNESS_FAILED'];
const hash=b=>createHash('sha256').update(b).digest('hex');
const same=(a,b)=>['dev','ino','size','mode','uid','gid','nlink','mtimeNs','ctimeNs'].every(k=>a[k]===b[k]);
async function publicBytes(pin){
 const before=await fs.lstat(pin.path,{bigint:true});assert(before.isFile()&&!before.isSymbolicLink()&&before.nlink===1n&&before.size===BigInt(pin.bytes)&&pin.bytes<=131072&&await fs.realpath(pin.path)===pin.path);
 const fd=await fs.open(pin.path,constants.O_RDONLY|constants.O_NOFOLLOW);let bytes;
 try{assert(same(before,await fd.stat({bigint:true})));bytes=Buffer.alloc(pin.bytes);let offset=0;while(offset<bytes.length){const r=await fd.read(bytes,offset,bytes.length-offset,offset);assert(r.bytesRead>0);offset+=r.bytesRead;}assert(same(before,await fd.stat({bigint:true}))&&same(before,await fs.lstat(pin.path,{bigint:true})));}finally{await fd.close();}
 assert(hash(bytes)===pin.sha256);return bytes;
}
function extract(bytes){
 const text=bytes.toString('utf8');assert(text.split(START).length===2);const start=text.indexOf(START),end=text.indexOf(END,start);assert(end>start);const original=text.slice(start,end);assert(hash(original)===BOUNDED_SHA&&original.split(ORIGINAL).length===2);const corrected=original.replace(ORIGINAL,OBSERVE_FIRST);assert(corrected.replace(OBSERVE_FIRST,ORIGINAL)===original);return {original,corrected};
}
function childSource(bounded){return `
const primary=new Error('SYNTHETIC_PRIMARY'),secondary=new Error('SYNTHETIC_SECONDARY');
let failure=primary;
const deadline={promise:new Promise(()=>{})};
const latch=error=>{failure??=error;return failure;};
${bounded}
const marker=value=>process.stdout.write(value+'\\n');
async function main(){
 try{await bounded(Promise.reject(secondary));marker('UNEXPECTED_SUCCESS');process.exitCode=2;}
 catch(error){if(error!==primary){marker('PRIMARY_MISMATCH');process.exitCode=2;}else marker('PRIMARY_CAUGHT');}
 finally{marker('CLEANUP_STARTED');await new Promise(resolve=>setTimeout(resolve,40));marker('CLEANUP_FINISHED');}
 await new Promise(resolve=>setImmediate(resolve));marker('TURN_FINISHED');marker('DONE');
}
main().catch(()=>{marker('HARNESS_FAILED');process.exitCode=2;});
`;}
let cancelled=false;const active=new Set();
function stop(row){if(row.child.exitCode!==null||row.child.signalCode!==null)return;try{if(row.child.pid)process.kill(-row.child.pid,'SIGKILL');else row.child.kill('SIGKILL');}catch{try{row.child.kill('SIGKILL');}catch{}}}
const onCancel=()=>{cancelled=true;for(const row of active)stop(row);};
async function runChild(arm,source){
 assert(!cancelled);let timedOut=false,overflow=false,spawnFailed=false,bytes=0;const out=[],err=[];
 const child=spawn(NODE.path,['--unhandled-rejections=throw','--input-type=commonjs','--eval',source],{env:{PATH:'/usr/bin:/bin',LANG:'C.UTF-8'},stdio:['ignore','pipe','pipe'],detached:true});
 const row={child};active.add(row);const capture=(target,chunk)=>{bytes+=chunk.length;if(bytes>16384){overflow=true;stop(row);return;}target.push(Buffer.from(chunk));};
 child.stdout.on('data',chunk=>capture(out,chunk));child.stderr.on('data',chunk=>capture(err,chunk));child.on('error',()=>{spawnFailed=true;});child.once('spawn',()=>{if(cancelled)stop(row);});
 const timer=setTimeout(()=>{timedOut=true;stop(row);},10000);let code,signal;
 try{[code,signal]=await new Promise(resolve=>child.once('close',(exit,why)=>resolve([exit,why])));}finally{clearTimeout(timer);active.delete(row);}
 let groupClosed=false;if(child.pid)try{process.kill(-child.pid,0);}catch(error){groupClosed=error.code==='ESRCH';}
 const stdout=Buffer.concat(out).toString('utf8'),stderr=Buffer.concat(err).toString('utf8'),lines=stdout.split('\n').filter(Boolean),stdoutShape=lines.every(line=>MARKERS.includes(line));
 return {arm,exitCode:code,signal:signal===null?null:['SIGKILL','SIGTERM','SIGINT','SIGHUP'].includes(signal)?signal:'OTHER',childClosed:true,groupClosed,outputClosed:child.stdout.closed===true&&child.stderr.closed===true,spawnFailed,timedOut,overflow,stdoutShape,order:lines.filter(line=>MARKERS.includes(line)),syntheticSecondaryFatal:/^Error: SYNTHETIC_SECONDARY\r?$/m.test(stderr),stderrEmpty:stderr.length===0};
}
async function run(){
 assert(process.argv.length===2&&process.execPath===NODE.path&&process.version==='v26.5.1');await publicBytes(NODE);const {original,corrected}=extract(await publicBytes(DONOR));
 for(const signal of ['SIGINT','SIGTERM','SIGHUP'])process.once(signal,onCancel);
 const children=[];try{children.push(await runChild('A',childSource(original)));if(!cancelled)children.push(await runChild('B',childSource(corrected)));}finally{for(const row of active)stop(row);for(const signal of ['SIGINT','SIGTERM','SIGHUP'])process.removeListener(signal,onCancel);}
 const [a,b]=children,closed=children.every(c=>c.childClosed&&c.groupClosed&&c.outputClosed&&!c.spawnFailed&&!c.timedOut&&!c.overflow&&c.stdoutShape);
 const originalFatalObserved=!!a&&a.exitCode!==0&&a.exitCode!==null&&a.signal===null&&a.syntheticSecondaryFatal&&JSON.stringify(a.order)===JSON.stringify(['PRIMARY_CAUGHT','CLEANUP_STARTED']);
 const observedFirstCompleted=!!b&&b.exitCode===0&&b.signal===null&&b.stderrEmpty&&JSON.stringify(b.order)===JSON.stringify(['PRIMARY_CAUGHT','CLEANUP_STARTED','CLEANUP_FINISHED','TURN_FINISHED','DONE']);
 const output={kind:'A119_SYNTHETIC_OBSERVE_BEFORE_THROW_AB',sourceBound:true,cancelled,children,originalFatalObserved,observedFirstCompleted,allChildrenAndOutputsClosed:closed,abExpectationsMet:children.length===2&&!cancelled&&closed&&originalFatalObserved&&observedFirstCompleted,productRootCauseProven:false,businessAccepted:false};process.stdout.write(JSON.stringify(output)+'\n');if(!output.abExpectationsMet)process.exitCode=1;
}
run().catch(()=>{process.stdout.write(JSON.stringify({kind:'A119_SYNTHETIC_OBSERVE_BEFORE_THROW_AB',status:'REFUSED',businessAccepted:false})+'\n');process.exitCode=1;});
