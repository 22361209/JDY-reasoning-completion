// Source-bound, no-resource fence seam. Root alone executes after independent sandbox review.
// Real filesystem use is limited to the explicit pinned public source files below.
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import {constants} from 'node:fs';
import {createHash} from 'node:crypto';
const P=new URL('../',import.meta.url),BASE=new URL('../../next-a220-simple-path-r2/',import.meta.url);
const EXPECTED={"candidate:scripts/document-native-driver.mjs":{"sha256":"c0b51ddaaf39cf8cd7f29bd35925b758fae3cbfa2e931a5ed38e5d180be914c1","bytes":36429},"candidate:simple-entry.mjs":{"sha256":"6f1aaec1eb6c69b9bfbb836958d719541cfc23bb5991542c0bbfb10e18036bbf","bytes":6755},"candidate:scripts/document-owned-actors.mjs":{"sha256":"b05ba8ff214e5e17344d31f75242ee8939a8314f869ce2b1642a3d6808dd9f24","bytes":10502},"candidate:candidate/scripts/a220-document-role-regression.mjs":{"sha256":"ce3bd53ce60c1904bbfad036b5a2850e956fc69fa9d41a286be8deff6ad96d8d","bytes":93745},"candidate:control/FenceControl.java":{"sha256":"ed2dd76ad0b2041aaaa7a2a1e7862f17edc92750232b5789a06a36958551fef8","bytes":4609},"base:simple-entry.mjs":{"sha256":"ba5b13b9fcab50315739067c125d5ed6f2a148049ebb1cfb210303ea972d7e4e","bytes":6269},"base:candidate/scripts/a220-document-role-regression.mjs":{"sha256":"e3fb9acd2e76451aa7bb64ba630ab5740f5dee90d890f16d83a7b05bc55759c4","bytes":92276}};
const JAVA_REL='control/FenceControl.java';
let phase='PUBLIC_SOURCE_PINS',vectors=0;
const plain=x=>JSON.parse(JSON.stringify(x));
const json=x=>JSON.stringify(x);
const RAW='synthetic-password-and-header-never-public';
const ok=(body={state:'OPEN',activeCount:0},extra={})=>({closed:true,timedOut:false,code:0,signal:null,out:json({status:200,bodyBase64:Buffer.from(json(body)).toString('base64'),bodyFinished:true,...extra}),err:''});
const control=(extra={})=>({kind:'A220_FENCE_CONTROL_FAILURE',phase:'HTTP_SEND',httpStatus:null,bodyBytes:null,bodyFinished:null,refusal:'HTTP_TIMEOUT',...extra});
async function main(){
 const read=async(rel,base=false)=>{
  const key=(base?'base:':'candidate:')+rel;assert(EXPECTED[key]);const text=await readFile(new URL(rel,base?BASE:P),'utf8');
  assert.equal(Buffer.byteLength(text),EXPECTED[key].bytes);assert.equal(createHash('sha256').update(text).digest('hex'),EXPECTED[key].sha256);return text;
 };
 const driver=await read('scripts/document-native-driver.mjs'),entry=await read('simple-entry.mjs'),actorSource=await read('scripts/document-owned-actors.mjs'),leaf=await read('candidate/scripts/a220-document-role-regression.mjs'),java=await read(JAVA_REL);
 const oldEntry=await read('simple-entry.mjs',true),oldLeaf=await read('candidate/scripts/a220-document-role-regression.mjs',true);
 const slice=(s,start,end)=>{const a=s.indexOf(start),b=s.indexOf(end,a+start.length);assert(a>=0&&b>a);return s.slice(a,b);};
 const safe=slice(driver,'const SIMPLE_CODES=','const hash=x=>').replaceAll('export function ','function ');
 const state=slice(driver,' let firstFailure=',' function recordFailure(');
 const record=slice(driver,' function recordFailure(',' let admitted=').replace('function recordFailure(','function originalRecordFailure(');
 const fence=slice(driver,' async function fence(',' async function frontend(');
 const entryProject=slice(entry,'const count=x=>','async function put').replaceAll('export function ','function ');
 const actorLine=actorSource.split('\n').find(x=>x.startsWith('export const ACTOR_LABELS='));assert(actorLine);
 phase='STATIC_ORIGINAL_CONTRACTS';
 for(const key of ['common','original28Accepted','driverUsable','publicationOpenProven']){const current=entry.split('\n').find(x=>x.includes('const '+key+'=')),previous=oldEntry.split('\n').find(x=>x.includes('const '+key+'='));assert.equal(typeof current,'string');assert.equal(current,previous);}
 assert(entry.includes('short:{actors:3,login:3,voids:0}')&&entry.includes('full:{actors:8,login:26,voids:3}'));
 const full=s=>slice(s,"  if(regressionTarget().executionMode==='full'){",'  }else{');assert.equal(full(leaf),full(oldLeaf));
 assert.equal(leaf.split('\n').find(x=>x.startsWith('const roles = ')),oldLeaf.split('\n').find(x=>x.startsWith('const roles = ')));
 for(const key of ['registered','sessionVerified','readMatrixComplete','normalLogoutComplete'])assert(leaf.includes(key)&&entry.includes(key));
 assert(leaf.includes("await createRoles(fixture,['R']);")&&leaf.includes("label:'a220_roles_r'")&&leaf.includes("await readMatrix(fixture,config,lowActor,['read'],doc)")&&leaf.includes('assert(Object.values(result.lowRFence).every(value=>value===true))'));
 assert.equal((actorLine.match(/'a220_[a-z_]+'/g)||[]).length,8);
 for(const token of ['A112_NATIVE_CONTROL_FAILED','A220_FENCE_CONTROL_FAILURE','65536','1048576','Duration.ofSeconds(35)','Duration.ofSeconds(5)'])assert(java.includes(token));
 assert(!java.includes('getMessage()')&&!java.includes('printStackTrace'));
 assert(fence.includes('<=131072')&&fence.includes('timeout:40000'));
 vectors++;
 function harness(inject={}){
  const writes=new Map(),fds=new Map(),events=[],observedErrors=[],persistRows=[],privateJournal=[];let nextFd=1;
  const root='/Users/linzhenyue/Documents/Codex/2026-10-05/task/synthetic-fence-finite',first=root+'/evidence/A220-FIRST-FAILURE.json';
  const counters={scope:0,owner:0,command:0,persist:0,journal:0};
  const fakeSync={constants,openSync(file,flags,mode){assert([first,root+'/evidence'].includes(file));if(flags&constants.O_CREAT){assert.equal(mode,0o600);assert(!writes.has(file));writes.set(file,null);}const fd=nextFd++;fds.set(fd,file);return fd;},writeFileSync(fd,text){assert(fds.has(fd));writes.set(fds.get(fd),JSON.parse(text));events.push('first-persisted');},fsyncSync(fd){assert(fds.has(fd));},closeSync(fd){assert(fds.delete(fd));}};
  const actor={label:'a220_roles_r',username:'synthetic_actor',userId:'00000000-0000-4000-8000-000000000001',requestFenceGeneration:0};
  const plan={reportingRoot:root,runId:'00000000000000000000000000000000',executionMode:'short',privateFenceCapability:RAW,docker:{socket:'synthetic-socket'},toolPath:'synthetic-path'};
  const io={command:async(command,args,options)=>{counters.command++;assert.equal(command,'docker');assert.equal(args.at(-1),'FenceControl');assert.equal(options.timeout,40000);assert(options.stdin.startsWith(RAW+'\n'));if(inject.reject)throw inject.reject;return inject.result??ok();},persist:async row=>{counters.persist++;persistRows.push(plain(row));events.push('diagnostic-persist');if(inject.persistError)throw inject.persistError;}};
  const context=vm.createContext({assert,Buffer,plan,io,syncfs:fakeSync,actors:new Map([[actor.username,actor]]),phases:{evidence:()=>({current:{id:'synthetic-backend'}})},scope:async()=>{counters.scope++;if(inject.scopeError)throw inject.scopeError;},writeOwner:async()=>{counters.owner++;if(inject.ownerError)throw inject.ownerError;},journal:row=>{counters.journal++;privateJournal.push(row);if(inject.journalError)throw inject.journalError;},observedErrors});
  // Only the exact selected lexical functions execute. No imports, constructor, run/admit/provision or native adapter exists in this VM.
  vm.runInContext(actorLine.replace('export ','')+'\n'+safe+'\n'+state+'\n'+record+'\nlet unknown=false;\nfunction recordFailure(error,stage){observedErrors.push(error);return originalRecordFailure(error,stage);}\n'+fence+'\n'+entryProject+'\nglobalThis.seam={fence,recordFailure,projectFence:projectDocumentFenceFailure,projectEntry:projectA220Simple,evidence:()=>({firstFailure,firstFailurePersisted,failureEvents,fenceFailure,fenceFailurePersisted,fenceFailurePersistFailed,unknown})};',context,{timeout:1000});
  const seam=context.seam;
  const publicOutput=()=>{const evidence=plain(seam.evidence()),finite=plain(seam.projectEntry({task:'A220',runId:plan.runId,executionMode:'short'},{ok:false,evidence,outcome:null}));assert(!json([finite,...writes.values(),...persistRows]).includes(RAW));return {evidence,finite};};
  return {seam,actor,counters,writes,events,observedErrors,persistRows,privateJournal,publicOutput,first};
 }
 async function failure(label,inject,expected){
  phase=label;const h=harness(inject);let caught;try{await h.seam.fence(h.actor,'OPEN');}catch(error){caught=error;}assert(caught);assert.equal(caught,h.observedErrors[0]);if(inject.reject)assert.equal(caught,inject.reject);if(inject.journalError)assert.equal(caught,inject.journalError);
  const {evidence,finite}=h.publicOutput();assert(evidence.firstFailurePersisted);assert.equal(evidence.firstFailure.stage,'FENCE_OPEN');assert.equal(finite.ok,false);assert.equal(finite.status,'FAILED_RETAIN');assert.equal(finite.wholeOrdinalAccepted,false);assert.deepEqual(finite.fenceFailure,evidence.fenceFailure);assert.equal(finite.fenceFailurePersisted,evidence.fenceFailurePersisted);assert.equal(finite.fenceFailurePersistFailed,evidence.fenceFailurePersistFailed);
  assert(h.events.indexOf('first-persisted')<h.events.indexOf('diagnostic-persist'));assert.equal(h.counters.command,1);assert.equal(h.counters.persist,1);expected(h,evidence,finite);vectors++;return h;
 }
 await failure('COMMAND_CODE3',{result:{closed:true,timedOut:false,code:3,signal:null,out:json(control()),err:'A112_NATIVE_CONTROL_FAILED\n'}},(h,e)=>{assert.equal(e.unknown,true);assert.equal(e.firstFailure.code,'DOCUMENT_FENCE_UNKNOWN');assert.equal(e.fenceFailure.phase,'COMMAND');assert.deepEqual(e.fenceFailure.controlFailure,control());assert.equal(e.fenceFailure.stderrControlFailureToken,true);});
 await failure('COMMAND_TIMEOUT',{result:{closed:true,timedOut:true,code:null,signal:'SIGKILL',out:'',err:RAW}},(h,e)=>{assert.equal(e.unknown,true);assert.equal(e.fenceFailure.timedOut,true);assert.equal(e.fenceFailure.code,null);assert.equal(e.fenceFailure.controlFailure,null);});
 const rejected=Object.assign(new Error(RAW),{code:'DOCUMENT_OPERATION_REFUSED'});
 await failure('COMMAND_REJECT',{reject:rejected},(h,e)=>{assert.equal(e.unknown,false);for(const key of ['closed','timedOut','code','signal','stdoutUtf8Bytes','stderrUtf8Bytes'])assert.equal(e.fenceFailure[key],null);});
 await failure('COMMAND_MISSING_FIELDS',{result:{}},(h,e)=>{assert.equal(e.unknown,true);for(const key of ['closed','timedOut','code','signal','stdoutUtf8Bytes','stderrUtf8Bytes'])assert.equal(e.fenceFailure[key],null);});
 const scenarios=[['HTTP409',ok(undefined,{status:409}),'ENVELOPE',true,409,true],['BAD_ENVELOPE_JSON',{...ok(),out:'{'},'ENVELOPE',false,null,null],['BODY_NOT_FINISHED',ok(undefined,{bodyFinished:false}),'ENVELOPE',true,200,false],['BAD_BODY_JSON',ok(undefined,{bodyBase64:Buffer.from('{').toString('base64')}),'BODY',true,200,true],['STATE_MISMATCH',ok({state:'CLOSED',activeCount:0}),'STATE',true,200,true],['ACTIVE_COUNT',ok({state:'OPEN',activeCount:1}),'STATE',true,200,true]];
 for(const [name,result,stage,parsed,status,finished]of scenarios)await failure(name,{result},(h,e)=>{assert.equal(e.unknown,false);assert.equal(e.fenceFailure.phase,stage);assert.equal(e.fenceFailure.statusParsed,parsed);assert.equal(e.fenceFailure.status,status);assert.equal(e.fenceFailure.bodyFinished,finished);});
 const journalError=Object.assign(new Error(RAW),{code:'DOCUMENT_OPERATION_REFUSED'}),persistError=new Error(RAW+' secondary');
 const journal=await failure('JOURNAL_AND_PERSIST_SECONDARY',{journalError,persistError},(h,e)=>{assert.equal(e.fenceFailure.phase,'JOURNAL');assert.equal(e.fenceFailurePersisted,false);assert.equal(e.fenceFailurePersistFailed,true);assert.equal(h.counters.journal,1);assert.equal(e.firstFailure.code,journalError.code);});
 phase='FIRST_LATCH_UNCHANGED';const initial=Object.assign(new Error(RAW),{code:'DOCUMENT_ACTOR_COLLISION'}),latched=harness({reject:rejected});latched.seam.recordFailure(initial,'ACTOR_CREATE');let caught;try{await latched.seam.fence(latched.actor,'OPEN');}catch(error){caught=error;}assert.equal(caught,rejected);assert.equal(latched.observedErrors[0],initial);assert.equal(latched.publicOutput().evidence.firstFailure.code,initial.code);assert.equal(latched.writes.size,1);vectors++;
 for(const field of ['scopeError','ownerError']){
  phase=field==='scopeError'?'SCOPE_PRECHECK':'OWNER_PRECHECK';const primary=new Error(RAW),h=harness({[field]:primary});let error;try{await h.seam.fence(h.actor,'OPEN');}catch(e){error=e;}assert.equal(error,primary);assert.equal(h.counters.command,0);assert.equal(h.counters.persist,0);assert.equal(h.counters.journal,0);assert.equal(h.publicOutput().evidence.fenceFailure,null);assert.equal(h.observedErrors.length,0);vectors++;
 }
 phase='CONTROL_STRICT_SCHEMA';const h=harness(),project=x=>plain(h.seam.projectFence({phase:'COMMAND',action:'OPEN',actorLabel:'a220_roles_r',controlFailure:x})).controlFailure;
 for(const name of ['INPUT','HTTP_SEND','OWNER_READ','HEADER_PERSIST','BODY_READ','BODY_LIMIT']){const row=control({phase:name,refusal:name==='BODY_LIMIT'?'BODY_LIMIT':'UNCLASSIFIED',httpStatus:name==='BODY_LIMIT'?200:null,bodyBytes:name==='BODY_LIMIT'?65537:null,bodyFinished:name==='BODY_LIMIT'?false:null});assert.deepEqual(project(row),row);}
 for(const refusal of ['ARGUMENTS','INPUT_SHAPE','INPUT_IO','OWNER_SHAPE','BODY_LIMIT','HTTP_CONNECT_TIMEOUT','HTTP_CONNECT','HTTP_TIMEOUT','HTTP_IO','HEADER_EXISTS','OWNER_IO','HEADER_IO','BODY_IO','UNCLASSIFIED'])assert.deepEqual(project(control({refusal})),control({refusal}));
 for(const row of [control({httpStatus:100,bodyBytes:0,bodyFinished:true}),control({httpStatus:599,bodyBytes:65536,bodyFinished:true})])assert.deepEqual(project(row),row);
 const malformed=[null,{},control({phase:RAW}),control({refusal:RAW}),control({httpStatus:99}),control({httpStatus:600}),control({httpStatus:'200'}),control({bodyBytes:-1}),control({bodyBytes:65538}),control({bodyFinished:'true'}),control({bodyBytes:1}),control({httpStatus:200,bodyFinished:true}),control({httpStatus:200,bodyBytes:65537,bodyFinished:true}),{...control(),bodyBase64:RAW},{...control(),header:RAW},{...control(),sql:RAW}];const missing=control();delete missing.bodyBytes;malformed.push(missing);let getterCalled=false;const getter=control();Object.defineProperty(getter,'phase',{get(){getterCalled=true;throw Error(RAW);},enumerable:true});malformed.push(getter);for(const row of malformed)assert.equal(project(row),null);assert.equal(getterCalled,false);vectors++;
 for(const bytes of [131072,131073]){
  const encoded=json(control()),out=encoded+' '.repeat(bytes-Buffer.byteLength(encoded));await failure(bytes===131072?'OBSERVATION_EXACT_BOUND':'OBSERVATION_OVER_BOUND',{result:{closed:true,timedOut:false,code:3,signal:null,out,err:'A112_NATIVE_CONTROL_FAILED'}},(h,e)=>{assert.equal(e.fenceFailure.stdoutUtf8Bytes,bytes);assert.equal(e.fenceFailure.controlFailure!==null,bytes===131072);});
 }
 phase='SUCCESS_HAS_NO_FAILURE_RECEIPT';const success=harness();assert.equal((await success.seam.fence(success.actor,'OPEN')).state,'OPEN');assert.equal(success.counters.journal,1);assert.equal(success.counters.persist,0);assert.equal(success.publicOutput().evidence.firstFailure,null);assert.equal(success.publicOutput().evidence.fenceFailure,null);assert.equal(success.publicOutput().evidence.unknown,false);vectors++;
 console.log(json({status:'PASS',sourceBound:true,vectors,publicSourcesPinned:Object.keys(EXPECTED).length,realImportsOrConstructors:0,realCommands:0,native:0,DB:0,browser:0,network:0,privateReads:0,allRuntimeIOInMemory:true,oldSuites:0}));
}
try{await main();}catch{console.log(JSON.stringify({status:'FAIL',code:'A220_FENCE_FINITE_TEST_FAILED',phase,vectors,rawErrorExported:false,actual:0,native:0,DB:0,browser:0,privateReads:0}));process.exitCode=1;}
