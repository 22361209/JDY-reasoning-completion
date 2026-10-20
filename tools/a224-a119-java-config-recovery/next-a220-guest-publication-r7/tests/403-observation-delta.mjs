// New R2 observations only; root runs after source review. No runtime import or real driver IO.
import {readFile,readdir} from 'node:fs/promises';
import {constants} from 'node:fs';
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import vm from 'node:vm';
import assert from 'node:assert/strict';
const PINS={"driver":{"path":"/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository/tools/a224-a119-java-config-recovery/next-a220-owner-read-r4/prefix/scripts/document-native-driver.mjs","sha256":"fe117891b38542d536028f847abcbba79484e7e038bd3a15c01f3fb395bd1a2c","bytes":36935},"java":{"path":"/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository/tools/a224-a119-java-config-recovery/next-a220-owner-read-r4/prefix/control/FenceControl.java","sha256":"deb820ce0f750feeead7517242ba79c9563c8d31eb634365b63d1286313d17f5","bytes":12016},"javaTest":{"path":"/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository/tools/a224-a119-java-config-recovery/next-a220-owner-read-r4/prefix/tests/403-observation-delta.java","sha256":"a2a9bd29d2010c1149df5afddd610a204a0a3980445c197a8c31933f9e1e16f1","bytes":5808},"actors":{"path":"/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository/tools/a224-a119-java-config-recovery/next-a220-owner-read-r4/prefix/scripts/document-owned-actors.mjs","sha256":"b05ba8ff214e5e17344d31f75242ee8939a8314f869ce2b1642a3d6808dd9f24","bytes":10502},"priorJava":{"path":"/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a220-owner-read-diagnostic-20261020-1820/prefix-r1-preservation/source/control/FenceControl.java","sha256":"6e3308c21f1bd19500cbe47b990c4a8f70aeb397e86019869691f42d5f1b1c6c","bytes":5225},"priorDriver":{"path":"/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a220-owner-read-diagnostic-20261020-1820/prefix-r1-preservation/source/scripts/document-native-driver.mjs","sha256":"6e31664d01a66ed850bd14f6232199c2915c4bd11b3513409d675f34c87d80d7","bytes":36606}};
const JAVA='/opt/homebrew/Cellar/openjdk@21/21.0.11/libexec/openjdk.jdk/Contents/Home/bin/java';
const JAVA_PIN={sha256:'04005388bac0c272ea914210ca519ce94b2f873ea3962b9874a6859f74d7f279',bytes:69568};
const CLASS_DIR='/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository/tools/a224-a119-java-config-recovery/next-a220-owner-read-r4/prefix/tests/403-classes';
const hash=x=>createHash('sha256').update(x).digest('hex'),plain=x=>JSON.parse(JSON.stringify(x));
const slice=(text,start,end)=>{const a=text.indexOf(start),b=text.indexOf(end,a+start.length);assert(a>=0&&b>a);return text.slice(a,b);};
const RAW='SYNTHETIC_CAPABILITY_SECRET_NEVER_PUBLIC';
let phase='PUBLIC_PINS',groups=0,checks=0,javaChecks=0;
async function main(){
 const sources={};for(const [key,pin]of Object.entries(PINS)){const bytes=await readFile(pin.path);assert.equal(bytes.length,pin.bytes);assert.equal(hash(bytes),pin.sha256);sources[key]=bytes.toString('utf8');}
 const {driver,java,javaTest,actors,priorJava,priorDriver}=sources;
 phase='SOURCE_ORDER_LIMITS_AND_CLASS_CLOSURE';
 assert.equal((java.match(/Files\.readString\(/g)||[]).length,1);assert.equal((java.match(/\.send\(request,/g)||[]).length,1);
 const normal=slice(java,'      bodyFinished=true;','    }catch(Exception ignored){');
 assert(normal.indexOf('System.out.println(')<normal.indexOf('observe403('));assert(normal.includes('if(response.statusCode()==403){System.out.flush();'));
 const failure=java.slice(java.indexOf('      final String primaryPhase='));assert(failure.includes('emitPrimaryThenObserve(()->{'));assert(failure.indexOf('System.out.flush()')<failure.indexOf('observe403('));assert(failure.indexOf('System.err.flush()')<failure.indexOf('observe403('));
 assert(java.includes('Math.min(deadlineNanos-System.nanoTime(),java.util.concurrent.TimeUnit.SECONDS.toNanos(2))'));
 assert(java.includes('requestDeadline=System.nanoTime()+Duration.ofSeconds(35).toNanos()'));
 assert(java.includes('task.cancel(true);try{stream.close();}catch(Exception ignored){}pool.shutdownNow();'));
 assert(java.includes('readAttempted?new Object[]{null,null,false,"BODY_IO"}:read403Body(response.body(),deadline)'));
 assert(java.includes('Path.of("/run/a112/a220-first-403-observation.json")'));
 assert(java.includes('StandardOpenOption.CREATE_NEW,StandardOpenOption.WRITE,LinkOption.NOFOLLOW_LINKS'));
 assert.equal(slice(java,'  static String refusal(','\n  static String requestDigest(').trim(),slice(priorJava,'  static String refusal(','\n  public static void main(').trim());
 const fence=slice(driver,' async function fence(',' async function frontend('),priorFence=slice(priorDriver,' async function fence(',' async function frontend(');
 const successfulBody=s=>slice(s,'   phase=\'ENVELOPE\';','  }catch(error)');assert.equal(successfulBody(fence),successfulBody(priorFence));
 assert(fence.includes('timeout:40000')&&fence.includes('Buffer.byteLength(r.out,\'utf8\')<=131072'));
 assert.equal(driver.slice(driver.indexOf(' async function frontend(')),priorDriver.slice(priorDriver.indexOf(' async function frontend(')));
 assert(!/FenceControl\s*\{|new\s+[^;]+\)\s*\{/.test(java.replace('public final class FenceControl {',''))); // no anonymous runtime class
 const classes=await readdir(CLASS_DIR);assert(classes.includes('FenceControl.class'));assert(!classes.some(name=>/^FenceControl\$.*\.class$/.test(name)));
 assert(!javaTest.includes('FenceControl.main('));checks++;groups++;
 const safe=slice(driver,'const SIMPLE_CODES=','const hash=x=>').replaceAll('export function ','function ');
 const actorLine=actors.split('\n').find(x=>x.startsWith('export const ACTOR_LABELS='));assert(actorLine);
 const state=slice(driver,' let firstFailure=',' function recordFailure(');
 const record=slice(driver,' function recordFailure(',' let admitted=').replace('function recordFailure(','function originalRecordFailure(');
 function harness({capability=RAW,primary=null,secondary=null}={}){
  const writes=new Map(),fds=new Map(),captured=[],events=[],observed=[];let nextFd=1;
  const root='/SYNTHETIC_PUBLIC_ROOT',plan={reportingRoot:root,runId:'0'.repeat(32),executionMode:'prefix',privateFenceCapability:capability,docker:{socket:'SYNTHETIC_SOCKET'},toolPath:'SYNTHETIC_PATH'};
  const syncfs={constants,openSync(file,flags,mode){assert([root+'/evidence/A220-FIRST-FAILURE.json',root+'/evidence'].includes(file));if(flags&constants.O_CREAT){assert.equal(mode,0o600);assert(!writes.has(file));writes.set(file,null);}const fd=nextFd++;fds.set(fd,file);return fd;},writeFileSync(fd,text){assert(fds.has(fd));writes.set(fds.get(fd),JSON.parse(text));events.push('FIRST');},fsyncSync(fd){assert(fds.has(fd));},closeSync(fd){assert(fds.delete(fd));}};
  const actor={label:'a220_roles_r',username:'SYNTHETIC_ACTOR',userId:'SYNTHETIC_ID',requestFenceGeneration:0};
  const control={kind:'A220_FENCE_CONTROL_FAILURE',phase:'OWNER_READ',httpStatus:403,bodyBytes:null,bodyFinished:false,refusal:'OWNER_IO'};
  const io={command:async(cmd,args,options)=>{assert.equal(cmd,'docker');assert.equal(args.at(-1),'FenceControl');assert.equal(options.timeout,40000);captured.push(options.stdin);if(primary)throw primary;return {closed:true,timedOut:false,code:1,signal:null,out:JSON.stringify(control),err:'A112_NATIVE_CONTROL_FAILED\n'};},persist:async row=>{events.push('DIAGNOSTIC');if(secondary)throw secondary;}};
  const context=vm.createContext({assert,Buffer,hash,syncfs,plan,io,actors:new Map([[actor.username,actor]]),phases:{evidence:()=>({current:{id:'SYNTHETIC_BACKEND'}})},scope:async()=>{},writeOwner:async()=>{},journal:()=>{},observed});
  vm.runInContext(actorLine.replace('export ','')+'\n'+safe+'\n'+state+'\n'+record+'\nlet unknown=false;\nfunction recordFailure(error,stage){observed.push(error);return originalRecordFailure(error,stage);}\n'+fence+'\nglobalThis.seam={fence,project:projectDocumentFenceFailure,recordFailure,evidence:()=>({firstFailure,firstFailurePersisted,fenceFailure,fenceFailurePersisted,fenceFailurePersistFailed,unknown})};',context,{timeout:1000});
  return {seam:context.seam,actor,captured,events,observed,writes,fds};
 }
 phase='DIGEST_OWN_DATA_PRIVACY';const h=harness(),digest=hash('SYNTHETIC_BODY');
 const good=h.seam.project({controlRequestDigest:digest});assert.equal(good.controlRequestDigest,digest);checks++;
 let getterCalls=0;const getter={};Object.defineProperty(getter,'controlRequestDigest',{get(){getterCalls++;throw new Error(RAW);}});
 for(const value of [{controlRequestDigest:RAW},{controlRequestDigest:'A'.repeat(64)},{controlRequestDigest:null},{},Object.create({controlRequestDigest:digest}),getter]){assert.equal(h.seam.project(value).controlRequestDigest,null);checks++;}assert.equal(getterCalls,0);groups++;
 phase='SAME_BODY_BINDING_AND_FIRST_PRIMARY';
 async function call(x,action,expectedUnknown=true){let caught;try{await x.seam.fence(x.actor,action);}catch(error){caught=error;}assert(caught);assert.equal(caught,x.observed.at(-1));assert.equal(x.fds.size,0);const e=plain(x.seam.evidence());assert.equal(e.unknown,expectedUnknown);assert(!JSON.stringify([e,...x.writes.values()]).includes(RAW));return {caught,e};}
 const secondary=new Error(RAW),opened=harness({secondary}),open=await call(opened,'OPEN');
 const lines=opened.captured[0].split('\n');assert.equal(lines.length,3);assert.equal(lines[0],RAW);assert.equal(lines[2],'');
 assert.equal(open.e.fenceFailure.controlRequestDigest,hash(lines[1]));assert.notEqual(open.e.fenceFailure.controlRequestDigest,hash(opened.captured[0]));
 assert.equal(open.e.firstFailure.code,'DOCUMENT_FENCE_UNKNOWN');assert.equal(open.e.fenceFailurePersistFailed,true);assert.equal(open.e.fenceFailurePersisted,false);assert(opened.events.indexOf('FIRST')<opened.events.indexOf('DIAGNOSTIC'));checks++;
 const changedCap=harness({capability:'SYNTHETIC_OTHER_CAPABILITY'}),other=await call(changedCap,'OPEN');assert.equal(other.e.fenceFailure.controlRequestDigest,open.e.fenceFailure.controlRequestDigest);checks++;
 const closed=harness(),close=await call(closed,'CLOSE_AND_DRAIN');assert.notEqual(close.e.fenceFailure.controlRequestDigest,open.e.fenceFailure.controlRequestDigest);checks++;
 const primary=Object.assign(new Error(RAW),{code:'DOCUMENT_OPERATION_REFUSED'}),latched=harness({primary,secondary});const first=Object.assign(new Error(RAW),{code:'DOCUMENT_ACTOR_COLLISION'});latched.seam.recordFailure(first,'ACTOR_CREATE');const last=await call(latched,'OPEN',false);assert.equal(last.caught,primary);assert.equal(last.e.firstFailure.code,'DOCUMENT_ACTOR_COLLISION');assert.equal(latched.writes.size,1);checks++;groups++;
 phase='JAVA_SYNTHETIC_CATEGORY_DEADLINE_AND_PRIMARY';
 const jb=await readFile(JAVA);assert.equal(jb.length,JAVA_PIN.bytes);assert.equal(hash(jb),JAVA_PIN.sha256);
 const r=await new Promise(resolve=>{const child=spawn(JAVA,['-XX:-UsePerfData','-cp',CLASS_DIR,'Observation403DeltaTest'],{cwd:CLASS_DIR,env:{PATH:'/usr/bin:/bin',LANG:'C',LC_ALL:'C',TMPDIR:'/private/tmp'},stdio:['ignore','pipe','pipe']});const out=[],err=[];let count=0,timedOut=false,spawnError=false;const timer=setTimeout(()=>{timedOut=true;child.kill('SIGKILL');},5000);const collect=chunks=>chunk=>{count+=chunk.length;if(count>4096){timedOut=true;child.kill('SIGKILL');}else chunks.push(Buffer.from(chunk));};child.stdout.on('data',collect(out));child.stderr.on('data',collect(err));child.once('error',()=>{spawnError=true;});child.once('close',(code,signal)=>{clearTimeout(timer);resolve({code,signal,timedOut,spawnError,out:Buffer.concat(out).toString('utf8'),err:Buffer.concat(err).toString('utf8'),stdoutClosed:child.stdout.closed,stderrClosed:child.stderr.closed});});});
 assert.equal(r.spawnError,false);assert.equal(r.timedOut,false);assert.equal(r.code,0);assert.equal(r.signal,null);assert.equal(r.err,'');assert(r.stdoutClosed&&r.stderrClosed);const jr=JSON.parse(r.out);assert.deepEqual(Object.keys(jr).sort(),['checks','kind','status']);assert.equal(jr.kind,'A220_403_JAVA_DELTA');assert.equal(jr.status,'PASS');assert(Number.isSafeInteger(jr.checks)&&jr.checks>0&&jr.checks<=100);javaChecks=jr.checks;groups++;
 console.log(JSON.stringify({kind:'A220_403_OBSERVATION_DELTA',status:'PASS',groups,checks,javaChecks,syntheticJavaProcesses:1,runtimeImports:0,realDriverCommands:0,nativeResources:0,DB:0,browser:0,network:0,privateReads:0,oldGateExecuted:false}));
}
try{await main();}catch{console.log(JSON.stringify({kind:'A220_403_OBSERVATION_DELTA',status:'FAIL',phase,groups,checks,javaChecks,rawErrorExported:false,nativeResources:0,DB:0,browser:0,network:0,privateReads:0}));process.exitCode=1;}
