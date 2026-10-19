import test from 'node:test';
import assert from 'node:assert/strict';
import {createDocumentNormalUIOperator} from '../scripts/document-normal-ui-operator.mjs';
import {createDocumentManualSessions} from '../scripts/document-manual-sessions.mjs';
import {defineDocumentProposal,documentSha,validateDocumentApproval,renderDocumentProperties} from '../scripts/document-proposal.mjs';

// Every credential, file handle, response and browser below is an in-memory
// synthetic value. No initializer, private input, proposal file or native IO runs.
const SECRET='SyntheticOnlyPassword0123456789A';
assert.equal(SECRET.length,32);
const ORIGIN='http://127.0.0.1:15420';
const API='http://127.0.0.1:18420';
const ACCOUNT={id:'11111111-1111-4111-a111-111111111111',code:'BLD-TEST',schemaName:'public',databaseName:'synthetic'};
const ACTOR={label:'synthetic_actor',username:'synthetic_actor',userId:'22222222-2222-4222-a222-222222222222',roleCode:'ADMIN',expectedRole:'系统管理员',displayName:'Synthetic actor',defaultAccountSetCode:ACCOUNT.code,accountSets:[ACCOUNT]};
const PLAN={task:'A220',runId:'a'.repeat(32),runDir:'/private/tmp/a220-synthetic-no-real-directory',frontendOrigin:ORIGIN,actors:[ACTOR]};

function fakeFs({symlink=false,mode=0o100600,drift=false,closeFailure=false}={}) {
 const bytes=Buffer.from('Codex normal-UI only; use only the approved owned actor/account set shown by the original browser.\n\n'+ACTOR.label+'\nUsername: '+ACTOR.username+'\nInitial password: '+SECRET+'\n');
 const events=[];let fileStats=0,reads=0;
 const stat=(file)=>({dev:1,ino:file?3:2,uid:process.getuid(),gid:1,mode:file?mode:0o40700,nlink:1,size:file?bytes.length:1,mtimeMs:1,ctimeMs:1,isDirectory:()=>!file,isFile:()=>file,isSymbolicLink:()=>file&&symlink});
 const io={
  async lstat(path){events.push('lstat');return stat(path.endsWith('.txt'));},
  async realpath(path){return path;},
  async open(path){
   const file=path.endsWith('.txt');events.push(file?'open-file':'open-directory');
   return {
    async stat(){const s=stat(file);if(file&&drift&&++fileStats>1)s.ctimeMs=2;return s;},
    async read(buffer,offset,length,position){assert.equal(position,0);assert(length>bytes.length);bytes.copy(buffer,offset);reads++;events.push('read-file');return {bytesRead:bytes.length};},
    async close(){events.push(file?'close-file':'close-directory');if(closeFailure)throw Error(SECRET);}
   };
  }
 };
 return {io,events,get reads(){return reads;}};
}

function fakePage({origin=ORIGIN,afterFill,fillFailure=false,onClick=()=>{}}={}) {
 const events=[];
 const state={origin,username:ACTOR.username,account:ACCOUNT.code,remember:false,voidUsername:'',billNo:'DOC_SYNTHETIC',dialog:true};
 const page={
  url:()=>state.origin,
  async goto(url){state.origin=url;events.push('goto');},
  isClosed:()=>false,
  getByTestId(id){return {
   async inputValue(){return id==='login-username'?state.username:id==='login-account-set'?state.account:id==='void-username'?state.voidUsername:state.billNo;},
   async isChecked(){return state.remember;},
   async uncheck(){state.remember=false;events.push('uncheck:'+id);},
   async selectOption(value){state.account=value;events.push('select:'+id);},
   async waitFor(){events.push('visible:'+id);},
   async getAttribute(name){assert.equal(name,'type');return 'password';},
   async count(){return 1;},
   async isVisible(){return id==='lifecycle-action-dialog'?state.dialog:true;},
   async innerText(){return '作废';},
   async hover(){events.push('hover:'+id);},
   async fill(value){
    events.push('fill:'+id);
    if(id==='login-password'||id==='void-password'){
     assert.equal(value,SECRET);if(fillFailure)throw Error(SECRET);afterFill?.(state,id);
    }else if(id==='login-username')state.username=value;
    else if(id==='void-username')state.voidUsername=value;
   },
   async click(){events.push('click:'+id);await onClick(id);}
  };},
  async evaluate(){throw Error('SYNTHETIC_EVALUATE_FORBIDDEN');},
  async cookies(){throw Error('SYNTHETIC_COOKIE_EXPORT_FORBIDDEN');},
  async storageState(){throw Error('SYNTHETIC_STORAGE_EXPORT_FORBIDDEN');}
 };
 return {page,state,events};
}

function operatorFixture(options={}) {
 const fs=fakeFs(options);const page=fakePage(options);let retained=0;
 const operator=createDocumentNormalUIOperator({plan:PLAN,assertScope:async()=>{},onRetain:()=>{retained++;if(options.retainFailure)throw Error(SECRET);},fsIO:fs.io});
 return {...page,fs,operator,get retained(){return retained;}};
}
async function fixedFailure(operation,fixture) {
 let caught;try{await operation();}catch(error){caught=error;}
 assert(caught,'operation must refuse');
 assert(caught.message==='DOCUMENT_NORMAL_UI_OPERATION_FAILED','only the fixed operation code may escape');
 assert(!String(caught).includes(SECRET),'synthetic secret must be redacted');
 assert(fixture.retained>0,'failure must mark retention');
 assert.equal(fixture.operator.coverage().failed,true);
}
const login=f=>f.operator.login({page:f.page,actor:ACTOR,accountSetCode:ACCOUNT.code});
const voidOperation=(f,type='purchaseOrder')=>f.operator.voidDocument({page:f.page,actor:ACTOR,type,billNo:'DOC_SYNTHETIC'});

test('CODEX_READY requires both explicit UI grants and refuses old human readiness',()=>{
 const inputs={proposalPath:'/synthetic/A220-PROPOSAL.json',acceptedJar:{sha256:'daa37ae4174339d7ea0caed281cb0b835712a68726e289554aab8499007e65f1'},frontendFiles:Array(375).fill(null),productionFiles:Array(447).fill(null),migrationFiles:Array(128).fill(null)};
 const proposal=defineDocumentProposal('A220',inputs),now=Date.parse('2026-10-19T10:00:00Z');
 const approval={status:'APPROVED',approved:true,approvalId:'synthetic-only',scope:proposal.approvalScope,proposalSha256:documentSha(proposal),runId:proposal.runId,budget:proposal.budget,claimDirectory:proposal.claimDirectory,oneRun:true,initialProvisioning:true,privateCredentialInitialization:true,stockAdjustmentCapabilityForFence:true,formalWrites:false,fullRuns:false,automaticPasswordApiLogin:false,humanReadinessClaim:false,operator:'codex',normalUiPasswordLoginApproved:true,normalUiSensitivePasswordApproved:true};
 const ready={status:'CODEX_READY',userProvided:false,operator:'codex',source:'DIRECT_USER_AUTHORIZATION',runId:proposal.runId,observedAt:'2026-10-19T10:00:00Z'};
 assert.equal(validateDocumentApproval(proposal,approval,ready,now),true);
 for(const change of [{normalUiPasswordLoginApproved:false},{normalUiSensitivePasswordApproved:false},{automaticPasswordApiLogin:true},{humanReadinessClaim:true}])assert.throws(()=>validateDocumentApproval(proposal,{...approval,...change},ready,now));
 assert.throws(()=>validateDocumentApproval(proposal,approval,{...ready,status:'READY_AT_MAC',userProvided:true},now));
 assert.throws(()=>validateDocumentApproval(proposal,approval,{...ready,observedAt:'2026-10-19T09:57:59Z'},now));
 assert.equal(proposal.budget.normalUiLogins,26);assert.equal(proposal.budget.normalUiVoidConfirmations,3);assert.equal(proposal.budget.humanLogins,0);
});

test('rendered reset configuration has all17 conservative keys and keeps security guards',()=>{
 const text=renderDocumentProperties({task:'A220',runId:PLAN.runId,containers:[{role:'pg',name:'synthetic-pg'},{role:'redis',name:'synthetic-redis'}],backend:{sourceFingerprint:'synthetic'}},'d'.repeat(32));
 const props=Object.fromEntries(text.trimEnd().split('\n').map(row=>{const i=row.indexOf('=');return [row.slice(0,i),row.slice(i+1)];}));
 const expected={'redis-host':'synthetic-redis','redis-port':'6379','redis-key-prefix':'jdy:a220:{'+PLAN.runId+'-reset}','redis-connect-timeout':'200ms','redis-read-timeout':'200ms','global-window':'1m','global-max-attempts':'100','source-window':'10m','source-max-attempts':'10','account-cooldown':'15m','account-max-attempts':'1','max-pending':'50','pending-expiry':'72h','history-retention':'90d','cleanup-batch-size':'500','cleanup-fixed-delay-ms':'3600000','cleanup-initial-delay-ms':'3600000'};
 const prefix='jdy.security.password-reset.';
 assert.deepEqual(Object.fromEntries(Object.entries(props).filter(([key])=>key.startsWith(prefix)).map(([key,value])=>[key.slice(prefix.length),value])),expected);
 assert.equal(props['jdy.dev-auth.enabled'],'false');assert.equal(props['jdy.security.dev-open-api'],'false');assert.equal(props['spring.profiles.active'],'local');assert.equal(props['jdy.inventory.test-adjustment-api.allowed-account-set-codes'],'BLD-TEST');
});

test('normal login uses visible password control then native submit and closes every fake handle',async()=>{
 const f=operatorFixture();await login(f);
 assert(f.events.indexOf('visible:login-password')<f.events.indexOf('fill:login-password'));
 assert(f.events.indexOf('fill:login-password')<f.events.indexOf('click:login-submit'));
 assert.equal(f.events.filter(x=>x==='click:login-submit').length,1);
 assert.equal(f.fs.events.filter(x=>x==='close-file').length,1);assert.equal(f.fs.events.filter(x=>x==='close-directory').length,2);
 assert.deepEqual(f.operator.coverage(),{operator:'codex',normalUiLoginSubmissions:1,normalUiVoidSubmissions:0,humanLoginCount:0,apiPasswordSubmissions:0,failed:false});
});

test('three original VOID types bind their bill and use the native confirmation controls',async()=>{
 const f=operatorFixture();
 for(const type of ['purchaseOrder','otherStockIn','materialIssue'])await voidOperation(f,type);
 assert.equal(f.events.filter(x=>x==='click:lifecycle-action-confirm').length,3);
 assert.equal(f.events.filter(x=>x==='fill:void-username').length,3);assert.equal(f.events.filter(x=>x==='fill:lifecycle-reason').length,3);
 assert(f.events.indexOf('visible:lifecycle-action-dialog')<f.events.indexOf('fill:void-password'));
 assert(f.events.indexOf('fill:void-password')<f.events.indexOf('click:lifecycle-action-confirm'));
 assert.equal(f.operator.coverage().normalUiVoidSubmissions,3);
});

test('wrong actor/origin/tenant/remember refuse before reading or submitting a secret',async t=>{
 for(const kind of ['actor','origin','tenant','remember'])await t.test(kind,async()=>{
  const f=operatorFixture();if(kind==='origin')f.state.origin='http://127.0.0.1:19999';if(kind==='tenant')f.state.account='FOREIGN';if(kind==='remember')f.state.remember=true;
  const actor=kind==='actor'?{...ACTOR,userId:'33333333-3333-4333-a333-333333333333'}:ACTOR;
  await fixedFailure(()=>f.operator.login({page:f.page,actor,accountSetCode:ACCOUNT.code}),f);
  assert.equal(f.fs.reads,0);assert(!f.events.includes('fill:login-password'));assert(!f.events.includes('click:login-submit'));
 });
});

test('tenant or remember drift after fill never reaches native submit',async t=>{
 for(const kind of ['tenant','remember'])await t.test(kind,async()=>{
  const f=operatorFixture({afterFill:state=>{if(kind==='tenant')state.account='FOREIGN';else state.remember=true;}});
  await fixedFailure(()=>login(f),f);assert.equal(f.fs.reads,1);assert(!f.events.includes('click:login-submit'));
 });
});

test('VOID wrong bill is refused before private read; bill drift after fill is not submitted',async()=>{
 const initial=operatorFixture();initial.state.billNo='FOREIGN';await fixedFailure(()=>voidOperation(initial),initial);assert.equal(initial.fs.reads,0);
 const drift=operatorFixture({afterFill:state=>{state.billNo='FOREIGN';}});await fixedFailure(()=>voidOperation(drift),drift);assert(!drift.events.includes('click:lifecycle-action-confirm'));
});

test('symlink/mode/metadata drift rejects the synthetic credential file without a submit',async t=>{
 for(const [kind,options]of [['symlink',{symlink:true}],['mode',{mode:0o100644}],['metadata',{drift:true}]])await t.test(kind,async()=>{
  const f=operatorFixture(options);await fixedFailure(()=>login(f),f);assert(!f.events.includes('fill:login-password'));assert(!f.events.includes('click:login-submit'));
 });
});

test('synthetic secret in fill, close or retention errors is replaced by one fixed code',async t=>{
 for(const [kind,options]of [['fill',{fillFailure:true}],['close',{closeFailure:true}],['retain',{fillFailure:true,retainFailure:true}]])await t.test(kind,async()=>{
  const f=operatorFixture(options);await fixedFailure(()=>login(f),f);
  assert.equal(f.fs.events.filter(x=>x==='close-file').length,1);assert.equal(f.fs.events.filter(x=>x==='close-directory').length,2);
 });
});

test('26 login and3 VOID budgets reject the next attempt before another credential read',async()=>{
 const f=operatorFixture();for(let i=0;i<26;i++)await login(f);for(const type of ['purchaseOrder','otherStockIn','materialIssue'])await voidOperation(f,type);
 const reads=f.fs.reads;await assert.rejects(()=>login(f),/DOCUMENT_UI_LOGIN_BUDGET/);await assert.rejects(()=>voidOperation(f),/DOCUMENT_UI_VOID_BUDGET/);
 assert.equal(f.fs.reads,reads);assert.equal(f.operator.coverage().normalUiLoginSubmissions,26);assert.equal(f.operator.coverage().normalUiVoidSubmissions,3);
});

test('session layer arms response before operator click, finishes body then verifies session; password API stays refused',async()=>{
 const events=[];let authenticated=false,pending,fetches=0,context,browser;
 const f=fakePage({onClick:async id=>{
  if(id!=='login-submit'&&id!=='lifecycle-action-confirm')return;
  events.push('native:'+id);assert(pending,'observer must be armed first');
  const loginRequest=id==='login-submit';if(loginRequest)authenticated=true;
  const response={url:()=>API+(loginRequest?'/api/system/login':'/api/document-lifecycle/purchaseOrder/DOC_SYNTHETIC/void'),request:()=>({method:()=> 'POST'}),status:()=>200,async finished(){events.push('body-finished');return null;},async json(){return {status:'VOID'};}};
  assert(pending.predicate(response));pending.resolve(response);pending=null;
 }});
 f.page.waitForResponse=predicate=>{events.push('observer-armed');return new Promise(resolve=>{pending={predicate,resolve};});};
 f.page.context=()=>context;
 context={on(){},pages:()=>[f.page],browser:()=>browser,async newPage(){return f.page;},async close(){events.push('context-close');},request:{async get(){events.push(authenticated?'session-authenticated':'session-anonymous');return {status:()=>200,async json(){return authenticated?{authenticated:true,user:{username:ACTOR.username,roleCode:ACTOR.roleCode,name:ACTOR.displayName,role:ACTOR.expectedRole,permissionCodes:['synthetic.read']},tenant:ACCOUNT}:{authenticated:false};},async dispose(){}};},async fetch(){fetches++;throw Error('SYNTHETIC_PASSWORD_API_FORBIDDEN');}},async storageState(){throw Error('SYNTHETIC_STORAGE_EXPORT_FORBIDDEN');},async cookies(){throw Error('SYNTHETIC_COOKIE_EXPORT_FORBIDDEN');}};
 let connected=true;browser={on(){},isConnected:()=>connected,async newContext(){return context;},async close(){connected=false;}};
 const fs=fakeFs();const normal=createDocumentNormalUIOperator({plan:PLAN,assertScope:async()=>{},fsIO:fs.io});
 const operator={async login(input){events.push('operator-login');return normal.login(input);},async voidDocument(input){events.push('operator-void');return normal.voidDocument(input);},coverage:normal.coverage};
 const sessions=createDocumentManualSessions({task:'A220',chromium:{async launch(){return browser;}},apiOrigin:API,frontendOrigin:ORIGIN,actorRecords:new Map([[ACTOR.username,ACTOR]]),assertScope:async()=>{},operator});
 const page=await sessions.boundPage({username:ACTOR.username,roleCode:ACTOR.roleCode,accountSetCode:ACCOUNT.code});
 await sessions.login(page,ACTOR.username,ACTOR.roleCode);
 assert(events.indexOf('observer-armed')<events.indexOf('operator-login'));assert(events.indexOf('operator-login')<events.indexOf('native:login-submit'));assert(events.indexOf('native:login-submit')<events.indexOf('body-finished'));assert(events.indexOf('body-finished')<events.indexOf('session-authenticated'));
 const before=events.length;await sessions.voidDocument(page,'purchaseOrder','DOC_SYNTHETIC',{username:ACTOR.username,roleCode:ACTOR.roleCode});
 const voidEvents=events.slice(before);assert(voidEvents.indexOf('observer-armed')<voidEvents.indexOf('operator-void'));assert(voidEvents.indexOf('operator-void')<voidEvents.indexOf('native:lifecycle-action-confirm'));assert(voidEvents.indexOf('native:lifecycle-action-confirm')<voidEvents.indexOf('body-finished'));
 await assert.rejects(()=>sessions.request({sessionHandle:null,baseUrl:API,pathname:'/api/system/login',options:{method:'POST',body:{password:SECRET}}}),/DOCUMENT_SENSITIVE_API_REFUSED/);
 assert.equal(fetches,0);assert.equal(sessions.coverage().normalUiLoginCount,1);assert.equal(sessions.coverage().humanLoginCount,0);assert.equal(sessions.coverage().apiPasswordSubmissions,0);
 await sessions.closeAll();assert.equal(connected,false);
});
