// OFFLINE: real new operator/session modules and unchanged accepted DOM/runtime.
// Only page, browser, private file IO and native identity/callbacks are fake.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {constants} from 'node:fs';
import {createOwnedAgentLogin} from '../stage/scripts/helpers/agent-ui-login.mjs';
import {createManualApiSessions} from '../stage/project/scripts/helpers/manual-api-sessions.mjs';
import {createManualBrowserRuntime} from '../stage/scripts/helpers/manual-browser-runtime.mjs';

const origin = 'http://127.0.0.1:15276', api = 'http://127.0.0.1:18276';
const baseTenant = '00000000-0000-0000-0000-000000000001';
const secret = {normal:'N'.repeat(32),fault:'F'.repeat(32)};
const marker = 'OFFLINE_PRIVATE_EXCEPTION_NOT_PUBLIC';
let sequence = 0;
function planFor() {
  const runId = (++sequence).toString(16).padStart(32, '0');
  const runDir = `/private/tmp/a224-a119_ui-${runId}`;
  const actors = Object.fromEntries(['normal','fault'].map((label,i) => [label, {
    userId:`00000000-0000-4000-a000-${String(i+2).padStart(12,'0')}`,
    username:`r_a119_${label}_${runId}`,displayName:`A224 ${label}`,roleCode:'ADMIN',generation:0,
    accountSetId:baseTenant,accountSetCode:'BLD-TEST'}]));
  return {task:'A119_UI',runId,runDir,loginCredentialFile:runDir+'/private/login-credentials.json',
    approvedDriver:true,admission:{approved:true},ports:{pg:54276,redis:63276,backend:18276,frontend:15276},
    scope:{frontendOrigin:origin,apiOrigin:api},pg:{user:'jdy',database:'jdy_erp'},
    agentAuthorization:{operator:'codex',normalUiLogin:true,originalForms:true,task:'A119_UI',runId,maxLogins:2},
    caseActors:actors,initialActors:actors,
    outcome:{sqlUnknown:false,sqlPending:false,httpUnknown:false,httpPending:0,clientUnknown:false,receiptUnknown:false,retainRequired:false}};
}
function domFor() {
  const form={hasAttribute:()=>false};
  const el=(tagName,type)=>({tagName,type,form,disabled:false,hidden:false,readOnly:false,getClientRects:()=>[{}]});
  const user={...el('INPUT','text'),value:''},password=el('INPUT','password');
  Object.defineProperty(password,'value',{get(){throw Error('SENSITIVE_DOM_READ');}});
  const account={...el('SELECT','select-one'),multiple:false,value:'BLD-TEST',options:[{value:'BLD-TEST',disabled:false}]};
  const remember={...el('INPUT','checkbox'),checked:true},submit=el('BUTTON','submit');
  const nodes=[user,password,account,remember,submit],root={querySelectorAll:()=>[form],contains:n=>nodes.includes(n)};
  const ids={'login-page':[root],'login-username':[user],'login-password':[password],
    'login-account-set':[account],'login-remember':[remember],'login-submit':[submit]};
  return {user,password,account,remember,submit,ids,evaluate(fn,args){
    const document={querySelectorAll:s=>ids[s.slice(14,-2)]??[]};
    return vm.runInNewContext(`(${fn.toString()})(args)`,{document,args});
  }};
}
function helper(plan=planFor(),caseLabel='normal',options={}) {
  const actor=plan.caseActors[caseLabel],dom=domFor(),events=[],receipts=[],controller=new AbortController();
  const stats={reads:0,fsCalls:0,fills:[],clicks:0,closed:0,buffers:[],ownerChecks:0};
  const credentials={accountSet:'BLD-TEST',actors:['normal','fault'].map(label=>({role:label,username:plan.caseActors[label].username,initialPassword:secret[label]}))};
  let text=JSON.stringify(credentials,null,2)+'\n';
  if(options.text)text=options.text(text,credentials);
  const dirs=Object.fromEntries([plan.runDir,plan.runDir+'/private'].map((p,i)=>[p,{dev:1,ino:i+2,uid:process.getuid(),gid:20,mode:0o40700,isDirectory:()=>true,isSymbolicLink:()=>false}]));
  const file={dev:1,ino:4,uid:process.getuid(),gid:20,mode:0o100600,nlink:1,size:Buffer.byteLength(text),mtimeMs:1,ctimeMs:1,isFile:()=>true,isSymbolicLink:()=>false};
  const fsIO={
    async lstat(path){stats.fsCalls++;options.beforeStat?.({path,dirs,file,stats});assert.ok(path in dirs||path===plan.loginCredentialFile);return {...(dirs[path]??file)};},
    async realpath(path){stats.fsCalls++;return path;},
    async open(path,flags){
      stats.fsCalls++;assert.ok(flags&constants.O_NOFOLLOW);const dir=dirs[path];
      if(dir)assert.ok(flags&constants.O_DIRECTORY);
      return {async stat(){return {...(dir??file)};},async read(buffer){
        assert.ok(!dir);stats.reads++;events.push('private-read');stats.buffers.push(buffer);
        await options.beforeRead?.({controller,stats,dirs,file});
        buffer.write(text);return {bytesRead:Buffer.byteLength(text)};
      },async close(){stats.closed++;}};
    }
  };
  const page={url:()=>origin+'/',async evaluate(fn,args){options.beforeDom?.({dom,stats,args});return dom.evaluate(fn,args);},getByTestId(id){return {
    async uncheck(){assert.equal(id,'login-remember');dom.remember.checked=false;},
    async fill(value){if(id==='login-username')dom.user.value=value;else{assert.equal(id,'login-password');stats.fills.push(value);}},
    async selectOption(value){assert.equal(id,'login-account-set');dom.account.value=value;},
    async click(){assert.equal(id,'login-submit');stats.clicks++;await options.onClick?.();}
  };}};
  const nativeOwner={async assertCaseActorReady(label){stats.ownerChecks++;assert.equal(label,caseLabel);
    const {displayName,...publicActor}=actor;
    const value={task:plan.task,runId:plan.runId,caseLabel,...publicActor};
    options.ready?.(value);return value;
  }};
  const args={plan,caseLabel,nativeOwner,signal:controller.signal,beforeLogin:async()=>{},fsIO,timeoutMs:options.timeoutMs??1000,
    onPublicReceipt:async row=>{receipts.push(structuredClone(row));events.push('receipt:'+row.phase);await options.emit?.(row);}};
  const hook=createOwnedAgentLogin(args);
  const run=(overrides={})=>{const now=Date.now();return hook({page,username:actor.username,expectedRole:'ADMIN',accountSetCode:'BLD-TEST',waitMs:1000,waitStartedAt:now,waitDeadlineAt:now+1000,...overrides});};
  return {plan,caseLabel,actor,dom,stats,events,receipts,controller,fsIO,page,hook,args,run};
}
const refused=(h,code,input)=>assert.rejects(h.run(input),e=>e.code===code&&e.message===code&&!e.message.includes(marker));
const wiped=h=>assert.ok(h.stats.buffers.every(b=>b.every(v=>v===0)));

test('normal then fault select distinct ordered JSON entries, one submission per case',async()=>{
  const plan=planFor(),normal=helper(plan);const n=await normal.run();
  assert.deepEqual(normal.stats.fills,[secret.normal]);assert.equal(normal.stats.clicks,1);assert.equal(n.authenticationVerified,false);
  assert.ok(normal.events.indexOf('receipt:INITIAL_READY')<normal.events.indexOf('private-read'));wiped(normal);
  const fault=helper(plan,'fault');const f=await fault.run();
  assert.deepEqual(fault.stats.fills,[secret.fault]);assert.equal(fault.stats.clicks,1);assert.equal(f.caseLabel,'fault');wiped(fault);
  assert.ok(normal.receipts.every(r=>r.caseLabel==='normal')&&fault.receipts.every(r=>r.caseLabel==='fault'));
  assert.ok(!JSON.stringify([...normal.receipts,...fault.receipts]).includes(secret.normal));
  assert.throws(()=>createOwnedAgentLogin(normal.args),{code:'AGENT_LOGIN_CASE_SINGLE_ATTEMPT'});
  await refused(fault,'AGENT_LOGIN_SINGLE_ATTEMPT');assert.equal(fault.stats.clicks,1);
});

test('wrong scope/authorization/order/getters refuse before credential operations',()=>{
  for(const mutate of [p=>p.task='A147',p=>p.agentAuthorization.maxLogins=1,p=>p.runDir+='/other',
    p=>p.caseActors.normal.roleCode='WAREHOUSE',p=>p.scope.frontendOrigin='http://127.0.0.1:15280',
    p=>Object.defineProperty(p.agentAuthorization,'maxLogins',{get(){throw Error(marker);},enumerable:true})]) {
    const p=planFor();mutate(p);assert.throws(()=>helper(p),e=>e.code?.startsWith('AGENT_LOGIN_')&&!e.message.includes(marker));
  }
  assert.throws(()=>helper(planFor(),'fault'),{code:'AGENT_LOGIN_CASE_SINGLE_ATTEMPT'});
});

test('selected actor or initial tenant mismatch refuses before secret read',async()=>{
  const wrong=helper();await refused(wrong,'AGENT_LOGIN_ACTOR',{username:'admin'});assert.equal(wrong.stats.fsCalls,0);
  const ready=helper(planFor(),'normal',{ready:value=>value.userId='ffffffff-ffff-4fff-afff-ffffffffffff'});
  await refused(ready,'AGENT_LOGIN_CASE_IDENTITY');assert.equal(ready.stats.fsCalls,0);assert.equal(ready.plan.outcome.retainRequired,true);
});

test('canonical exact two-entry JSON rejects malformed/duplicate/extra/wrong-role inputs',async()=>{
  const variants=[
    ()=>'{bad '+marker,
    (text,data)=>JSON.stringify({...data,extra:marker},null,2)+'\n',
    (text,data)=>JSON.stringify({...data,actors:[...data.actors].reverse()},null,2)+'\n',
    (text,data)=>{data.actors[1].username='foreign';return JSON.stringify(data,null,2)+'\n';},
    (text,data)=>{data.actors[0].initialPassword='short';return JSON.stringify(data,null,2)+'\n';},
    text=>text.replace('"accountSet": "BLD-TEST",','"accountSet": "BLD-TEST",\n  "accountSet": "BLD-TEST",')
  ];
  for(const text of variants){const h=helper(planFor(),'normal',{text});await refused(h,'AGENT_LOGIN_CREDENTIAL_FORMAT');
    assert.equal(h.stats.fills.length,0);assert.equal(h.stats.clicks,0);wiped(h);
    assert.ok(!JSON.stringify(h.receipts).includes(marker));}
});

test('new nested private directory guards reject symlink and post-read identity drift',async()=>{
  const link=helper(planFor(),'normal',{beforeStat:({path,dirs})=>{if(path.endsWith('/private'))dirs[path].isSymbolicLink=()=>true;}});
  await refused(link,'AGENT_LOGIN_PRIVATE_DIRECTORY');assert.equal(link.stats.reads,0);
  const changed=helper(planFor(),'normal',{beforeRead:({dirs})=>{Object.values(dirs)[1].ino++;}});
  await refused(changed,'AGENT_LOGIN_DIRECTORY_CHANGED');assert.equal(changed.stats.fills.length,0);wiped(changed);
});

test('DOM unready and existing unknown stop before JSON read; receipt failure sticks',async()=>{
  const dom=helper(planFor(),'normal',{timeoutMs:35,beforeDom:({dom})=>dom.account.options=[]});
  await refused(dom,'AGENT_LOGIN_TIMEOUT');assert.equal(dom.stats.fsCalls,0);
  const unknown=helper();unknown.plan.outcome.sqlUnknown=true;
  await refused(unknown,'AGENT_LOGIN_RETAIN_REQUIRED');assert.equal(unknown.stats.reads,0);
  const receipt=helper(planFor(),'normal',{emit:()=>{throw Error(marker);}});
  await refused(receipt,'AGENT_LOGIN_RECEIPT_FAILED');assert.equal(receipt.stats.reads,0);
  assert.equal(receipt.plan.outcome.receiptUnknown,true);assert.equal(receipt.plan.outcome.clientUnknown,true);
});

test('abort during two-entry file read closes late handles, wipes and never submits',async()=>{
  const h=helper(planFor(),'normal',{beforeRead:async({controller})=>{controller.abort();await new Promise(r=>setTimeout(r,10));}});
  await refused(h,'AGENT_LOGIN_CANCELLED');await new Promise(r=>setTimeout(r,20));
  assert.equal(h.stats.fills.length,0);assert.equal(h.stats.clicks,0);assert.equal(h.stats.closed,3);wiped(h);
});

async function runtimeCase(plan,label,behavior={}) {
  const state={connected:false,closed:false,authenticated:false,tenant:{id:baseTenant,code:'BLD-TEST'},logoutPosts:0,anonymousGets:0,receipts:[],closeReceipts:[]};
  let responseObserver,context,browser;
  const h=helper(plan,label,{onClick:async()=>{
    state.authenticated=true;
    const response={url:()=>api+'/api/system/login',request:()=>({method:()=> 'POST'}),status:()=>200,finished:async()=>behavior.incompleteLogin?marker:null};
    assert.equal(responseObserver.predicate(response),true);responseObserver.resolve(response);
  }});
  const session=()=>state.authenticated?{authenticated:true,user:{username:h.actor.username,roleCode:'ADMIN'},tenant:state.tenant}:{authenticated:false};
  const response=(data,status=200)=>({status:()=>status,ok:()=>status===200,text:async()=>JSON.stringify(data),json:async()=>data,dispose:async()=>{}});
  context={browser:()=>browser,newPage:async()=>h.page,close:async()=>{state.closed=true;},request:{
    async get(){if(state.logoutPosts)state.anonymousGets++;return response(session());},
    async fetch(url,options){
      if(url===api+'/api/system/session'){assert.equal(options.method,'GET');return response(session());}
      assert.equal(url,api+'/api/system/logout');assert.equal(options.method,'POST');state.logoutPosts++;
      if(!behavior.failedLogout)state.authenticated=false;
      return response({ok:!behavior.failedLogout},behavior.failedLogout?401:200);
    }
  }};
  browser={isConnected:()=>state.connected,contexts:()=>state.connected&&!state.closed?[context]:[],newContext:async()=>context,
    close:async()=>{state.connected=false;state.closed=true;}};
  h.page.context=()=>context;h.page.goto=async url=>assert.equal(url,origin);
  h.page.waitForResponse=predicate=>new Promise(resolve=>{responseObserver={predicate,resolve};});
  const runtime=createManualBrowserRuntime({chromium:{launch:async()=>{state.connected=true;return browser;}},
    apiOrigin:api,frontendOrigin:origin,actors:{admin:h.actor},approvedFutureScope:true,operator:'codex',
    onLoginWaitReady:h.hook,timeoutMs:1000,onPublicReceipt:async row=>state.receipts.push(row)});
  const manual={boundPage:selector=>runtime.boundPage({...selector,contextKind:'UI'}),
    login:(page,name,role,kind)=>runtime.login(page,name,role==='系统管理员'?'ADMIN':role,kind),
    identity:(...args)=>runtime.identity(...args),opaqueOwnership:(...args)=>runtime.opaqueOwnership(...args),
    async recordClientCloseOutcome(row){state.closeReceipts.push(row);if(!row.clientsClosed||row.errors.length){plan.outcome.clientUnknown=true;plan.outcome.retainRequired=true;}}
  };
  const sessions=createManualApiSessions({manual,baseUrl:api});
  const fixture={...h.actor,expectedRole:'系统管理员'};
  return {h,state,sessions,open:()=>sessions.open('admin',fixture,'BLD-TEST')};
}

test('two actual runtime/session integrations authenticate and logout switched-normal / unchanged-fault',async()=>{
  const plan=planFor();
  const normal=await runtimeCase(plan,'normal');const owned=await normal.open();
  normal.state.tenant={id:'11111111-1111-4111-a111-111111111111',code:'OWNED-TARGET'};
  assert.equal(normal.sessions.handle('admin'),owned);
  const closed=await normal.sessions.closeAll();assert.equal(closed.clientsClosed,true);assert.equal(closed.errors.length,0);
  assert.equal(normal.state.logoutPosts,1);assert.equal(normal.state.anonymousGets,1);
  const fault=await runtimeCase(plan,'fault');await fault.open();
  assert.equal(fault.state.tenant.code,'BLD-TEST');assert.equal((await fault.sessions.closeAll()).clientsClosed,true);
  for(const c of [normal,fault]){assert.equal(c.state.logoutPosts,1);assert.equal(c.state.receipts.filter(r=>r.kind==='AGENT_UI_LOGIN').length,1);
    assert.equal(c.state.closeReceipts.length,1);assert.equal(c.state.closeReceipts[0].clientsClosed,true);}
  assert.equal(plan.outcome.retainRequired,false);
});

test('real runtime rejects incomplete login observation despite successful form submission',async()=>{
  const c=await runtimeCase(planFor(),'normal',{incompleteLogin:true});
  await assert.rejects(c.open(),/MANUAL_LOGIN_RESPONSE_INCOMPLETE/);
  assert.equal(c.h.stats.clicks,1);assert.equal(c.state.receipts.filter(r=>r.kind==='AGENT_UI_LOGIN').length,0);
  await c.sessions.closeAll();
});

test('real runtime rejected logout makes close false and hook retains before return',async()=>{
  const plan=planFor(),c=await runtimeCase(plan,'normal',{failedLogout:true});await c.open();
  const first=c.sessions.closeAll();assert.equal(c.sessions.closeAll(),first);
  const receipt=await first;assert.equal(receipt.clientsClosed,false);assert.ok(receipt.errors.length);
  assert.equal(c.state.logoutPosts,1);assert.equal(plan.outcome.retainRequired,true);
  assert.equal(c.state.closeReceipts[0].clientsClosed,false);assert.equal(await c.sessions.closeAll(),receipt);
});

function closingAdapter({runtimeErrors=[],directFailure=false,hookFailure=false,malformedRuntime=false}={}) {
  let connected=true;const seen=[];let sessions,hookCalls=0;
  const browser={isConnected:()=>connected,contexts:()=>connected?[context]:[],close:async()=>{connected=false;}};
  const context={browser:()=>browser,close:async()=>{if(directFailure)throw Error(marker);}};
  const manual={async opaqueOwnership(op){assert.equal(op,'cleanup.close-owned-browser-contexts');
      return malformedRuntime?{resourcesRemaining:0}:{resourcesRemaining:0,errors:runtimeErrors};},
    async recordClientCloseOutcome(receipt){seen.push(receipt);hookCalls++;assert.equal(sessions.closeAll(),sessions.closeAll());
      if(hookFailure&&hookCalls===1)throw Error(marker);}};
  sessions=createManualApiSessions({manual,baseUrl:api});sessions.own(context);
  return {sessions,seen};
}

test('runtime errors and malformed closure cannot become clientsClosed through browser disconnect',async()=>{
  for(const options of [{runtimeErrors:[{code:'RUNTIME_CLOSE_FAILURE'}]},{malformedRuntime:true}]){
    const c=closingAdapter(options),r=await c.sessions.closeAll();
    assert.equal(r.clientsClosed,false);assert.equal(r.runtimeClosed,false);assert.ok(r.errors.length);assert.equal(c.seen[0].clientsClosed,false);
  }
});

test('direct context failure remains failed even after runtime and browser closure',async()=>{
  const c=closingAdapter({directFailure:true}),r=await c.sessions.closeAll();
  assert.equal(r.directClosed,false);assert.equal(r.clientsClosed,false);assert.equal(r.runtimeClosed,true);
  assert.equal(c.seen[0].clientsClosed,false);assert.ok(!JSON.stringify(r).includes(marker));
});

test('outcome hook failure produces a final failed receipt and no closure retry',async()=>{
  const c=closingAdapter({hookFailure:true});const p=c.sessions.closeAll();const r=await p;
  assert.equal(r.clientsClosed,false);assert.equal(c.seen.length,2);assert.equal(c.seen[1].clientsClosed,false);
  assert.equal(c.sessions.closeAll(),p);assert.ok(!JSON.stringify(r).includes(marker));
});

test('close error projection rejects arbitrary uppercase code and never executes getters',async()=>{
  let reads=0;
  const c=closingAdapter({runtimeErrors:[{code:marker},{get code(){reads++;throw Error(marker);}}]});
  const r=await c.sessions.closeAll();
  assert.equal(r.clientsClosed,false);assert.equal(reads,0);
  assert.equal(r.errors.filter(e=>e.code==='MANUAL_CLIENT_OPERATION_FAILED').length,2);
  assert.ok(!JSON.stringify(r).includes(marker));assert.equal(c.seen[0].clientsClosed,false);
});
