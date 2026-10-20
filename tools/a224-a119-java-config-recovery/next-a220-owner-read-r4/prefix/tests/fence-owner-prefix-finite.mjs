// Fixed public-source lexical seams only. Root executes after independent review.
import {readFile} from 'node:fs/promises';
import {constants} from 'node:fs';
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
const P=new URL('../',import.meta.url);
const OLD=new URL('../../../next-a220-low-r-r3/',import.meta.url);
const JAVA='/opt/homebrew/Cellar/openjdk@21/21.0.11/libexec/openjdk.jdk/Contents/Home/bin/java';
const JAVA_PIN={sha256:'04005388bac0c272ea914210ca519ce94b2f873ea3962b9874a6859f74d7f279',bytes:69568};
const CLASS_DIR='/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository/tools/a224-a119-java-config-recovery/next-a220-owner-read-r4/prefix/control';
const EXPECTED={"candidate:scripts/document-native-driver.mjs":{"sha256":"6e31664d01a66ed850bd14f6232199c2915c4bd11b3513409d675f34c87d80d7","bytes":36606},"candidate:prefix-entry.mjs":{"sha256":"6afe44608a8bceb820c7170db9f073b8969d0e2ad47c81f74cf41c3120fbad2a","bytes":6434},"candidate:scripts/document-owned-actors.mjs":{"sha256":"b05ba8ff214e5e17344d31f75242ee8939a8314f869ce2b1642a3d6808dd9f24","bytes":10502},"candidate:candidate/scripts/a220-document-role-regression.mjs":{"sha256":"8c33cbfdd060b8fbd42aea595af8121b7bd69b2d9d0c694e0fe2124c5e6a6908","bytes":95051},"candidate:control/FenceControl.java":{"sha256":"6e3308c21f1bd19500cbe47b990c4a8f70aeb397e86019869691f42d5f1b1c6c","bytes":5225},"candidate:tests/FenceControlFailureTest.java":{"sha256":"74dde6ba1a316372abee1856cb7424e0ba65c112e64454a94863abf833b4742c","bytes":3724},"candidate:simple-entry.mjs":{"sha256":"6f1aaec1eb6c69b9bfbb836958d719541cfc23bb5991542c0bbfb10e18036bbf","bytes":6755},"old:simple-entry.mjs":{"sha256":"6f1aaec1eb6c69b9bfbb836958d719541cfc23bb5991542c0bbfb10e18036bbf","bytes":6755},"old:candidate/scripts/a220-document-role-regression.mjs":{"sha256":"ce3bd53ce60c1904bbfad036b5a2850e956fc69fa9d41a286be8deff6ad96d8d","bytes":93745},"old:scripts/document-owned-actors.mjs":{"sha256":"b05ba8ff214e5e17344d31f75242ee8939a8314f869ce2b1642a3d6808dd9f24","bytes":10502}};
const RAW='SYNTHETIC_PASSWORD_HEADER_NEVER_PUBLIC';
const OWNER_CODES=['OWNER_NO_SUCH_FILE','OWNER_ACCESS_DENIED','OWNER_MALFORMED_UTF8','OWNER_UNMAPPABLE_UTF8','OWNER_NOT_DIRECTORY','OWNER_FILESYSTEM_LOOP','OWNER_FILESYSTEM_IO'];
let phase='PUBLIC_SOURCE_PINS',groups=0,checks=0;
const plain=x=>JSON.parse(JSON.stringify(x));
const control=refusal=>({kind:'A220_FENCE_CONTROL_FAILURE',phase:'OWNER_READ',httpStatus:403,bodyBytes:null,bodyFinished:false,refusal});
const slice=(text,start,end)=>{const a=text.indexOf(start),b=text.indexOf(end,a+start.length);assert(a>=0&&b>a);return text.slice(a,b);};
async function read(rel,old=false){
 const key=(old?'old:':'candidate:')+rel,pin=EXPECTED[key];assert(pin);
 const bytes=await readFile(new URL(rel,old?OLD:P));assert.equal(bytes.length,pin.bytes);assert.equal(createHash('sha256').update(bytes).digest('hex'),pin.sha256);return bytes.toString('utf8');
}
async function javaClassifier(){
 const bytes=await readFile(JAVA);assert.equal(bytes.length,JAVA_PIN.bytes);assert.equal(createHash('sha256').update(bytes).digest('hex'),JAVA_PIN.sha256);
 // This is the only real child process: a root-compiled synthetic test class, never FenceControl.main.
 const result=await new Promise((resolve,reject)=>{
  const child=spawn(JAVA,['-XX:-UsePerfData','-cp',CLASS_DIR,'FenceControlFailureTest'],{cwd:CLASS_DIR,env:{PATH:'/usr/bin:/bin',LANG:'C',LC_ALL:'C',TMPDIR:'/private/tmp'},stdio:['ignore','pipe','pipe']});
  const out=[],err=[];let size=0,timedOut=false,spawnError=false;
  const timer=setTimeout(()=>{timedOut=true;child.kill('SIGKILL');},5000);
  const collect=chunks=>chunk=>{size+=chunk.length;if(size>4096){timedOut=true;child.kill('SIGKILL');}else chunks.push(Buffer.from(chunk));};
  child.stdout.on('data',collect(out));child.stderr.on('data',collect(err));child.on('error',()=>{spawnError=true;});
  child.once('close',(code,signal)=>{clearTimeout(timer);resolve({code,signal,timedOut,spawnError,out:Buffer.concat(out).toString('utf8'),err:Buffer.concat(err).toString('utf8'),stdoutClosed:child.stdout.closed,stderrClosed:child.stderr.closed});});
 });
 assert.equal(result.spawnError,false);assert.equal(result.timedOut,false);assert.equal(result.code,0);assert.equal(result.signal,null);
 assert.equal(result.out,'A220_FENCE_CLASSIFIER_TEST PASS checks=12\n');assert.equal(result.err,'');assert(result.stdoutClosed&&result.stderrClosed);checks+=12;
}
async function main(){
 const driver=await read('scripts/document-native-driver.mjs'),entry=await read('prefix-entry.mjs'),actors=await read('scripts/document-owned-actors.mjs'),leaf=await read('candidate/scripts/a220-document-role-regression.mjs'),java=await read('control/FenceControl.java');
 await read('tests/FenceControlFailureTest.java');
 const simple=await read('simple-entry.mjs'),oldSimple=await read('simple-entry.mjs',true),oldLeaf=await read('candidate/scripts/a220-document-role-regression.mjs',true),oldActors=await read('scripts/document-owned-actors.mjs',true);
 const actorLine=actors.split('\n').find(line=>line.startsWith('export const ACTOR_LABELS='));assert(actorLine);
 const safe=slice(driver,'const SIMPLE_CODES=','const hash=x=>').replaceAll('export function ','function ');
 const state=slice(driver,' let firstFailure=',' function recordFailure(');
 const record=slice(driver,' function recordFailure(',' let admitted=').replace('function recordFailure(','function originalRecordFailure(');
 const fence=slice(driver,' async function fence(',' async function frontend(');
 const project=slice(entry,'const count=x=>','async function put').replaceAll('export function ','function ');
 phase='STATIC_PREFIX_AND_ORIGINAL_CONTRACTS';
 for(const name of ['common','original28Accepted','driverUsable','publicationOpenProven'])assert.equal(simple.split('\n').find(line=>line.includes('const '+name+'=')),oldSimple.split('\n').find(line=>line.includes('const '+name+'=')));
 const full=text=>slice(text,"  if(regressionTarget().executionMode==='full'){",'  }else{');assert.equal(full(leaf),full(oldLeaf));
 assert.equal(leaf.split('\n').find(line=>line.startsWith('const roles = ')),oldLeaf.split('\n').find(line=>line.startsWith('const roles = ')));
 assert.equal(actorLine,oldActors.split('\n').find(line=>line.startsWith('export const ACTOR_LABELS=')));assert.equal((actorLine.match(/'a220_[a-z_]+'/g)||[]).length,8);
 for(const token of ['Duration.ofSeconds(35)','Duration.ofSeconds(5)','1048576','65536','A112_NATIVE_CONTROL_FAILED'])assert(java.includes(token));
 assert(!java.includes('getMessage()')&&!java.includes('printStackTrace'));assert(fence.includes('<=131072')&&fence.includes('timeout:40000'));
 for(const token of ["await productionPrerequisites(fixture)","await createRoles(fixture); await closeContext(fixture, fixture.admin);","await exerciseDomain(fixture, 'sales', types.sales);","await fixture.controller.registerActor(actor);","assert.equal(sessionHandles.has(actor), false);","result.prefixComplete = true;","await anonymous401(fixture,config);","await browserSetup(fixture.admin); await matrixRA(fixture, config); await closeContext(fixture, fixture.admin);"])assert(leaf.includes(token));
 const stop=slice(leaf,"if (regressionTarget().executionMode === 'prefix') {",'      await openActorSession(actor);');assert(stop.includes('return;')&&stop.includes("assert.equal(roleKey, 'R')"));
 groups++;
 function harness(inject={}){
  const writes=new Map(),fds=new Map(),events=[],observed=[],persisted=[];let nextFd=1;
  const root='/Users/linzhenyue/Documents/Codex/2026-10-05/task/synthetic-owner-prefix',first=root+'/evidence/A220-FIRST-FAILURE.json';
  const counters={command:0,persist:0,journal:0,scope:0,owner:0};
  const syncfs={constants,openSync(file,flags,mode){assert([first,root+'/evidence'].includes(file));if(flags&constants.O_CREAT){assert.equal(mode,0o600);assert(!writes.has(file));writes.set(file,null);}const fd=nextFd++;fds.set(fd,file);return fd;},writeFileSync(fd,text){assert(fds.has(fd));writes.set(fds.get(fd),JSON.parse(text));events.push('FIRST');},fsyncSync(fd){assert(fds.has(fd));},closeSync(fd){assert(fds.delete(fd));}};
  const actor={label:'a220_roles_r',username:'SYNTHETIC_ACTOR',userId:'00000000-0000-4000-8000-000000000001',requestFenceGeneration:0};
  const plan={reportingRoot:root,runId:'00000000000000000000000000000000',executionMode:'prefix',privateFenceCapability:RAW,docker:{socket:'SYNTHETIC_SOCKET'},toolPath:'SYNTHETIC_PATH'};
  const io={command:async(command,args,options)=>{counters.command++;assert.equal(command,'docker');assert.equal(args.at(-1),'FenceControl');assert.equal(options.timeout,40000);assert(options.stdin.startsWith(RAW+'\n'));if(inject.primary)throw inject.primary;return {closed:true,timedOut:false,code:1,signal:null,out:JSON.stringify(control('OWNER_ACCESS_DENIED')),err:'A112_NATIVE_CONTROL_FAILED\n'};},persist:async row=>{counters.persist++;persisted.push(plain(row));events.push('DIAGNOSTIC');if(inject.secondary)throw inject.secondary;}};
  const context=vm.createContext({assert,Buffer,syncfs,plan,io,actors:new Map([[actor.username,actor]]),phases:{evidence:()=>({current:{id:'SYNTHETIC_BACKEND'}})},scope:async()=>{counters.scope++;if(inject.precheck)throw inject.precheck;},writeOwner:async()=>{counters.owner++;},journal:()=>{counters.journal++;},observed});
  // No runtime imports, constructors, run/admit/provision, filesystem, or command execution exist in this VM.
  vm.runInContext(actorLine.replace('export ','')+'\n'+safe+'\n'+state+'\n'+record+'\nlet unknown=false;\nfunction recordFailure(error,stage){observed.push(error);return originalRecordFailure(error,stage);}\n'+fence+'\n'+project+'\nglobalThis.seam={fence,recordFailure,control:projectFenceControlFailure,project:projectA220Prefix,evidence:()=>({firstFailure,firstFailurePersisted,failureEvents,fenceFailure,fenceFailurePersisted,fenceFailurePersistFailed,unknown})};',context,{timeout:1000});
  const seam=context.seam,view=()=>{const evidence=plain(seam.evidence()),finite=plain(seam.project({task:'A220',executionMode:'prefix',runId:plan.runId},{ok:false,evidence,outcome:null}));assert(!JSON.stringify([finite,...writes.values(),...persisted]).includes(RAW));assert.equal(fds.size,0);return {evidence,finite};};
  return {seam,actor,counters,observed,events,writes,persisted,view};
 }
 phase='OWNER_FAILURE_STRICT_DTO';const h=harness();
 for(const refusal of OWNER_CODES){const row=control(refusal);assert.deepEqual(plain(h.seam.control(row)),row);checks++;}
 let getterCalls=0;const getter=control(OWNER_CODES[0]);Object.defineProperty(getter,'refusal',{enumerable:true,get(){getterCalls++;throw Error(RAW);}});
 const missing=control(OWNER_CODES[0]);delete missing.bodyBytes;
 for(const row of [null,{},control(RAW),{...control(OWNER_CODES[0]),phase:'OTHER'},{...control(OWNER_CODES[0]),httpStatus:'403'},{...control(OWNER_CODES[0]),message:RAW},{...control(OWNER_CODES[0]),owner:RAW},missing,getter]){assert.equal(h.seam.control(row),null);checks++;}assert.equal(getterCalls,0);groups++;
 phase='FIRST_FAILURE_AND_OWNER_OUTCOME';const secondary=new Error(RAW),failed=harness({secondary});let caught;try{await failed.seam.fence(failed.actor,'OPEN');}catch(error){caught=error;}assert(caught);assert.equal(caught,failed.observed[0]);let result=failed.view();assert.equal(result.evidence.firstFailure.stage,'FENCE_OPEN');assert.equal(result.evidence.firstFailure.code,'DOCUMENT_FENCE_UNKNOWN');assert.equal(result.evidence.firstFailurePersisted,true);assert.equal(result.evidence.unknown,true);assert.deepEqual(result.evidence.fenceFailure.controlFailure,control('OWNER_ACCESS_DENIED'));assert.equal(result.evidence.fenceFailurePersistFailed,true);assert.equal(result.evidence.fenceFailurePersisted,false);assert(failed.events.indexOf('FIRST')<failed.events.indexOf('DIAGNOSTIC'));assert.equal(result.finite.prefixAccepted,false);assert.equal(result.finite.original28Accepted,false);assert.equal(result.finite.wholeOrdinalAccepted,false);assert.equal(result.finite.fenceFailurePersistFailed,true);checks++;groups++;
 phase='FIRST_LATCH_AND_PRIMARY_IDENTITY';const initial=Object.assign(new Error(RAW),{code:'DOCUMENT_ACTOR_COLLISION'}),primary=Object.assign(new Error(RAW),{code:'DOCUMENT_OPERATION_REFUSED'}),latched=harness({primary,secondary});latched.seam.recordFailure(initial,'ACTOR_CREATE');caught=null;try{await latched.seam.fence(latched.actor,'OPEN');}catch(error){caught=error;}assert.equal(caught,primary);assert.equal(latched.observed[0],initial);assert.equal(latched.observed[1],primary);assert.equal(latched.view().finite.firstFailure.code,'DOCUMENT_ACTOR_COLLISION');assert.equal(latched.writes.size,1);checks++;groups++;
 phase='PRECHECK_NO_FAKE_OUTCOME';const precheck=new Error(RAW),stopped=harness({precheck});caught=null;try{await stopped.seam.fence(stopped.actor,'OPEN');}catch(error){caught=error;}assert.equal(caught,precheck);assert.equal(stopped.counters.command,0);assert.equal(stopped.counters.persist,0);assert.equal(stopped.view().finite.fenceFailure,null);checks++;groups++;
 phase='PREFIX_ACCEPTANCE_AND_NEGATIVE_GATES';
 const proposal={task:'A220',runId:'00000000000000000000000000000000',executionMode:'prefix'};
 const prefixAssertions=['salesOrder/GET: anonymous401 zero-write','salesOrder/POST: anonymous401 zero-write'];
 assert(leaf.includes("sales: { documentType: 'salesOrder'")&&leaf.includes("for(const [method,pathname,body] of [['GET'")&&leaf.includes("result.assertions.push(config.documentType+'/'+method+': anonymous401 zero-write');"));
 const accepted=()=>({ok:true,cleanup:{closed:true},privateInputsRemoved:true,evidence:{unknown:false,actorsRemaining:0,createdActors:3,manual:{operator:{normalUiLoginSubmissions:2,normalUiVoidSubmissions:0}},firstFailure:null,failureEvents:[],native:{containers:['C1','C2'],volumes:['V1','V2'],network:'N1'}},outcome:{ok:true,prefixComplete:true,prefix:{firstROpen:true,stoppedBeforeRLogin:true,roleCount:6,domain:'sales',role:'R'},matrix:[],businessComplete:false,shortBusinessComplete:false,clientsClosed:true,unknownWrite:false,recoveryFailed:false,ownedRolesRemoved:true,sourcePinsUnchanged:true,cleanup:[{ok:true}],assertions:[...prefixAssertions],screenshots:[]}});
 const neverWhole=row=>{for(const key of ['driverUsable','publicationOpenProven','original28Accepted','wholeOrdinalAccepted'])assert.equal(row[key],false);};
 const positive=plain(h.seam.project(proposal,accepted()));assert.equal(positive.prefixAccepted,true);assert.equal(positive.ok,true);assert.equal(positive.status,'SCOPED_PASS');assert.equal(positive.retainData,false);neverWhole(positive);checks++;
 const mutations=[['result',['ok'],false],['result',['cleanup','closed'],false],['result',['privateInputsRemoved'],false],['result',['evidence','unknown'],true],['result',['evidence','actorsRemaining'],1],['result',['evidence','createdActors'],2],['result',['evidence','createdActors'],4],['result',['evidence','manual','operator','normalUiLoginSubmissions'],1],['result',['evidence','manual','operator','normalUiLoginSubmissions'],3],['result',['evidence','manual','operator','normalUiVoidSubmissions'],1],['result',['outcome','ok'],false],['result',['outcome','prefixComplete'],false],['result',['outcome','prefix'],null],['result',['outcome','prefix','firstROpen'],false],['result',['outcome','prefix','stoppedBeforeRLogin'],false],['result',['outcome','prefix','roleCount'],5],['result',['outcome','prefix','domain'],'purchase'],['result',['outcome','prefix','role'],'RA'],['result',['outcome','matrix'],[{}]],['result',['outcome','businessComplete'],true],['result',['outcome','shortBusinessComplete'],true],['result',['outcome','clientsClosed'],false],['result',['outcome','unknownWrite'],true],['result',['outcome','recoveryFailed'],true],['result',['outcome','ownedRolesRemoved'],false],['result',['outcome','sourcePinsUnchanged'],false],['result',['outcome','cleanup'],[]],['result',['outcome','cleanup'],[{ok:true},{ok:true}]],['result',['outcome','cleanup'],[{ok:false}]],['proposal',['executionMode'],'full'],['proposal',['task'],'A142']];
 for(const [where,path,value]of mutations){const p=plain(proposal),r=accepted();let target=where==='proposal'?p:r;for(const key of path.slice(0,-1))target=target[key];target[path.at(-1)]=value;const row=plain(h.seam.project(p,r));assert.equal(row.prefixAccepted,false);assert.equal(row.ok,false);assert.equal(row.status,'FAILED_RETAIN');assert.equal(row.retainData,true);neverWhole(row);checks++;}
 for(const assertions of [null,[],[prefixAssertions[0]],[prefixAssertions[1]],[prefixAssertions[0],'SYNTHETIC_WRONG_ASSERTION'],[prefixAssertions[0],prefixAssertions[0]],[...prefixAssertions,prefixAssertions[0]]]){const r=accepted();r.outcome.assertions=assertions;const row=plain(h.seam.project(proposal,r));assert.equal(row.prefixAccepted,false);neverWhole(row);checks++;}
 const missingAssertions=accepted();delete missingAssertions.outcome.assertions;assert.equal(h.seam.project(proposal,missingAssertions).prefixAccepted,false);checks++;
 for(const path of [['ok'],['cleanup'],['privateInputsRemoved'],['evidence','unknown'],['evidence','actorsRemaining'],['evidence','createdActors'],['evidence','manual'],['outcome','ok'],['outcome','prefixComplete'],['outcome','prefix','firstROpen'],['outcome','prefix','stoppedBeforeRLogin'],['outcome','prefix','roleCount'],['outcome','prefix','domain'],['outcome','prefix','role'],['outcome','matrix'],['outcome','clientsClosed'],['outcome','unknownWrite'],['outcome','recoveryFailed'],['outcome','ownedRolesRemoved'],['outcome','sourcePinsUnchanged'],['outcome','cleanup']]){const r=accepted();let parent=r;for(const key of path.slice(0,-1))parent=parent[key];delete parent[path.at(-1)];assert.equal(h.seam.project(proposal,r).prefixAccepted,false);checks++;}
 const first={stage:'FENCE_OPEN',code:'DOCUMENT_FENCE_UNKNOWN'},restore={stage:'cleanup/drain',code:'DOCUMENT_CLIENT_CLOSURE_FAILED'},cleanup={stage:'NATIVE_CLEANUP',code:'DOCUMENT_OPERATION_REFUSED'};
 const failedAll=accepted();failedAll.evidence.firstFailure=first;failedAll.evidence.failureEvents=[restore,cleanup];const finite=plain(h.seam.project(proposal,failedAll));assert.equal(finite.prefixAccepted,false);assert.deepEqual(finite.firstFailure,first);assert.deepEqual(finite.restorationErrors,[restore]);assert.deepEqual(finite.cleanupErrors,[cleanup]);neverWhole(finite);checks++;
 for(const row of [restore,cleanup]){const r=accepted();r.evidence.failureEvents=[row];assert.equal(h.seam.project(proposal,r).prefixAccepted,false);checks++;}groups++;
 phase='JAVA_SYNTHETIC_CLASSIFIER';await javaClassifier();groups++;
 phase='GATE_COMPLETENESS';assert.equal(groups,7);assert.equal(checks,95);
 console.log(JSON.stringify({status:'PASS',sourceBound:true,groups,checks,javaSyntheticProcesses:1,runtimeImports:0,realDriverCommands:0,nativeResources:0,DB:0,browser:0,network:0,privateReads:0,allRuntimeIOInMemory:true,oldSuites:0,original28Executed:false}));
}
try{await main();}catch{console.log(JSON.stringify({status:'FAIL',code:'A220_OWNER_PREFIX_FINITE_TEST_FAILED',phase,groups,checks,rawErrorExported:false,nativeResources:0,DB:0,browser:0,network:0,privateReads:0}));process.exitCode=1;}
