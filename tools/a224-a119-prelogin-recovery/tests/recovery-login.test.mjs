// OFFLINE: the real pure proposal/admission/public binder and login helper share
// one VM. Only native readiness, private filesystem and browser DOM are fake.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {constants,readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';

const scripts=new URL('../stage/scripts/',import.meta.url);
const files=['recovery-plan.mjs','required-properties.mjs','helpers/agent-ui-login.mjs','helpers/login-dom-contract.mjs'];
const source=Object.fromEntries(files.map(name=>[name,readFileSync(new URL(name,scripts),'utf8')]));
const run='f1454aea9d484aeea2479ac98adc1052',attempt='b7dbd0adb3f7437d8449d056d3791432';
const currentDir='/private/tmp/a224-a119_ui-recovery-'+attempt,credentialDir='/private/tmp/a224-a119_ui-'+run;
const origin='http://127.0.0.1:15277',oldOrigin='http://127.0.0.1:15276';
const secret={normal:'N'.repeat(32),fault:'F'.repeat(32)};
const sha=value=>createHash('sha256').update(value).digest('hex');
const clean=()=>({sqlUnknown:false,sqlPending:false,httpUnknown:false,httpPending:0,clientUnknown:false,receiptUnknown:false,retainRequired:false});

async function fixture(){
 const context=vm.createContext({Buffer,process:{getuid:()=>process.getuid()},setTimeout,clearTimeout});
 // These builder inputs are JSON-only; keep cloning in the production modules'
 // realm so the host's structuredClone does not manufacture foreign prototypes.
 vm.runInContext('globalThis.structuredClone = value => JSON.parse(JSON.stringify(value))',context);
 const parse=vm.runInContext('(text)=>JSON.parse(text)',context),copy=value=>parse(JSON.stringify(value));
 const modules=new Map(files.map(name=>[name,new vm.SourceTextModule(source[name],{context,identifier:name})]));
 const forbidden=()=>assert.fail('REAL_PRIVATE_IO_FORBIDDEN'),builtins=new Map();
 async function link(name,referencing){
  if(name.startsWith('node:')){if(builtins.has(name))return builtins.get(name);const values=name==='node:assert/strict'?{default:assert}:name==='node:crypto'?{createHash}:name==='node:fs'?{constants}:name==='node:fs/promises'?{lstat:forbidden,realpath:forbidden,open:forbidden}:null;assert(values,'UNEXPECTED_BUILTIN');const m=new vm.SyntheticModule(Object.keys(values),function(){for(const[k,v]of Object.entries(values))this.setExport(k,v);},{context});builtins.set(name,m);return m;}
  const directory=referencing.identifier.includes('/')?referencing.identifier.slice(0,referencing.identifier.lastIndexOf('/')+1):'';const key=directory+name.replace(/^\.\//,'');assert(modules.has(key),'UNEXPECTED_MODULE');return modules.get(key);
 }
 const builder=modules.get('recovery-plan.mjs');await builder.link(link);await builder.evaluate();const helper=modules.get('helpers/agent-ui-login.mjs');await helper.link(link);await helper.evaluate();
 const proposal=builder.namespace.defineRecoveryProposal(copy({task:'A119_UI',runId:run,attemptId:attempt,assemblyManifestSha256:'a'.repeat(64),externalInputsSha256:'b'.repeat(64)}));
 const approval=copy({...proposal,status:'APPROVED',approvalId:'OFFLINE_RECOVERY_APPROVAL',scopeDigest:sha(JSON.stringify(proposal)),oneRun:true,retainedSubstrateReuseApproved:true,automaticPasswordLogin:true,passwordSubmissionByTool:true,normalUiLogin:true,originalForms:true,initialProvisioning:false,formalWrites:false,actorBootstrap:false,passwordReset:false});
 const admitted=builder.namespace.admitRecoveryProposal(proposal,approval);
 const external=copy({jar:{sha256:modules.get('required-properties.mjs').namespace.configurationJarSha256},toolPath:'/fake-only/bin',jdk21:'/fake-only/java',docker:{socket:'unix:///fake-only/docker.sock',daemonId:'FAKE_DAEMON'},images:{'postgres:16':'sha256:'+'c'.repeat(64),'redis:7':'sha256:'+'d'.repeat(64),'eclipse-temurin:21-jre':'sha256:'+'e'.repeat(64)}});
 const plan=builder.namespace.bindRecoveryPublicPlan(admitted,{external,manifest:copy({files:[]})});
 // The real entry owns this shared outcome; the pure public binder does not.
 plan.outcome=copy(clean());
 return {plan,copy,create:helper.namespace.createOwnedAgentLogin};
}

function pageDom(){
 const form={hasAttribute:()=>false},el=(tagName,type)=>({tagName,type,form,disabled:false,hidden:false,readOnly:false,getClientRects:()=>[{}]});
 const user={...el('INPUT','text'),value:''},password=el('INPUT','password'),account={...el('SELECT','select-one'),multiple:false,value:'BLD-TEST',options:[{value:'BLD-TEST',disabled:false}]},remember={...el('INPUT','checkbox'),checked:true},submit=el('BUTTON','submit');
 Object.defineProperty(password,'value',{get(){assert.fail('PASSWORD_DOM_VALUE_READ');}});
 const nodes=[user,password,account,remember,submit],root={querySelectorAll:()=>[form],contains:node=>nodes.includes(node)};
 const ids={'login-page':[root],'login-username':[user],'login-password':[password],'login-account-set':[account],'login-remember':[remember],'login-submit':[submit]};
 return {user,account,remember,evaluate(fn,args){const document={querySelectorAll:selector=>ids[selector.slice(14,-2)]??[]};return vm.runInNewContext('('+fn.toString()+')(args)',{document,args});}};
}

function login(f,label='normal',options={}){
 const {plan}=f,actor=plan.caseActors[label],dom=pageDom(),controller=new AbortController();
 const stats={fsCalls:0,reads:0,ownerCalls:0,passwordFills:[],clicks:0,closed:0,opened:[],buffers:[]},receipts=[];
 const text=JSON.stringify({accountSet:'BLD-TEST',actors:['normal','fault'].map(role=>({role,username:plan.caseActors[role].username,initialPassword:secret[role]}))},null,2)+'\n';
 const dirs=Object.fromEntries([currentDir,credentialDir,credentialDir+'/private'].map((path,i)=>[path,{dev:1,ino:i+10,uid:process.getuid(),gid:20,mode:0o40700,isDirectory:()=>true,isSymbolicLink:()=>false}]));
 const file={dev:1,ino:20,uid:process.getuid(),gid:20,mode:0o100600,nlink:1,size:Buffer.byteLength(text),mtimeMs:1,ctimeMs:1,isFile:()=>true,isSymbolicLink:()=>false};
 const fsIO={
  async lstat(path){stats.fsCalls++;options.beforeStat?.({path,dirs,file});assert(path in dirs||path===credentialDir+'/private/login-credentials.json');return {...(dirs[path]??file)};},
  async realpath(path){stats.fsCalls++;return path;},
  async open(path,flags){stats.fsCalls++;stats.opened.push(path);assert(flags&constants.O_NOFOLLOW);const dir=dirs[path];if(dir)assert(flags&constants.O_DIRECTORY);else{assert.equal(path,credentialDir+'/private/login-credentials.json');assert(flags&constants.O_NONBLOCK);}
   return {async stat(){return {...(dir??file)};},async read(buffer){assert(!dir);stats.reads++;stats.buffers.push(buffer);buffer.write(text);await options.afterRead?.({dirs,file,controller});return {bytesRead:Buffer.byteLength(text)};},async close(){stats.closed++;}};
  }
 };
 const page={url:()=>options.pageOrigin??origin+'/',evaluate:async(fn,args)=>dom.evaluate(fn,args),getByTestId(id){return {async uncheck(){assert.equal(id,'login-remember');dom.remember.checked=false;},async fill(value){if(id==='login-username')dom.user.value=value;else{assert.equal(id,'login-password');stats.passwordFills.push(value);}},async selectOption(value){assert.equal(id,'login-account-set');dom.account.value=value;},async click(){assert.equal(id,'login-submit');stats.clicks++;}};}};
 const args={plan,caseLabel:label,signal:controller.signal,timeoutMs:1500,fsIO,beforeLogin:async()=>{options.beforeOwner?.();},nativeOwner:{async assertCaseActorReady(caseLabel){stats.ownerCalls++;assert.equal(caseLabel,label);return f.copy({task:'A119_UI',runId:run,caseLabel,...Object.fromEntries(['userId','username','roleCode','generation','accountSetId','accountSetCode'].map(key=>[key,actor[key]]))});}},onPublicReceipt:async row=>receipts.push(structuredClone(row))};
 const construct=()=>f.create(args);let hook;
 const start=async()=>{hook??=construct();const now=Date.now();return hook({page,username:actor.username,expectedRole:'ADMIN',accountSetCode:'BLD-TEST',waitMs:1500,waitStartedAt:now,waitDeadlineAt:now+1500});};
 return {args,stats,receipts,construct,start,controller};
}

test('real recovery proposal/admission/binder feeds real helper: new attempt directories and old exact credentials submit once normal then fault',async()=>{
 const f=await fixture();assert.equal(f.plan.runDir,currentDir);assert.equal(f.plan.attemptId,attempt);assert.equal(f.plan.loginCredentialFile,credentialDir+'/private/login-credentials.json');assert.equal(f.plan.scope.frontendOrigin,origin);assert.equal(f.plan.scope.apiOrigin,'http://127.0.0.1:18277');
 const cases=[];for(const label of ['normal','fault']){const h=login(f,label),result=await h.start();cases.push(h);assert.equal(result.submitted,true);assert.equal(result.authenticationVerified,false);assert.equal(result.attempt,1);assert.deepEqual(h.stats.passwordFills,[secret[label]]);assert.equal(h.stats.clicks,1);assert.equal(h.stats.reads,1);assert.equal(h.stats.closed,4);assert.deepEqual(h.stats.opened,[currentDir,credentialDir,credentialDir+'/private',credentialDir+'/private/login-credentials.json']);assert(h.stats.buffers.every(buffer=>buffer.every(byte=>byte===0)));assert.equal(h.receipts.length,5);assert(!JSON.stringify(h.receipts).includes(secret[label]));}
 await assert.rejects(cases[1].start,e=>e.code==='AGENT_LOGIN_SINGLE_ATTEMPT');assert.equal(cases[1].stats.clicks,1);
 assert.throws(()=>login(f).construct(),e=>e.code==='AGENT_LOGIN_CASE_SINGLE_ATTEMPT');
});

test('old or mixed ports/origins, wrong source/attempt/owner/path/actors reject before private or owner operations',async()=>{
 const variants=[p=>{Object.assign(p.ports,{pg:54276,redis:63276,backend:18276,frontend:15276});Object.assign(p.scope,{apiOrigin:'http://127.0.0.1:18276',frontendOrigin:oldOrigin});},...Object.entries({pg:54276,redis:63276,backend:18276,frontend:15276}).map(([key,value])=>p=>{p.ports[key]=value;}),p=>{p.scope.frontendOrigin=oldOrigin;},p=>{p.scope.apiOrigin='http://127.0.0.1:18276';},p=>{p.scope.frontendOrigin='http://localhost:15277';},p=>{p.runId=attempt;},p=>{p.sourceRunId=attempt;},p=>{p.attemptId=run;},p=>{p.resourceMode='FRESH_OWNED_SUBSTRATE_PRESERVE_PRIOR_FAILURES';},p=>{p.owner='foreign';},p=>{p.resourceOwner='foreign';},p=>{p.runDir=credentialDir;},p=>{p.runDir+='/other';},p=>{p.loginCredentialFile=currentDir+'/private/login-credentials.json';},p=>{p.loginCredentialFile='/private/tmp/foreign/login-credentials.json';},p=>{for(const actors of [p.caseActors,p.initialActors])actors.normal.userId='00000000-0000-4000-a000-000000000002';},p=>{for(const actors of [p.caseActors,p.initialActors])actors.normal.username='r_a119_normal_'+attempt;},p=>{p.agentAuthorization.maxLogins=3;}];
 for(const mutate of variants){const f=await fixture();mutate(f.plan);const h=login(f);assert.throws(h.construct,e=>e.code.startsWith('AGENT_LOGIN_'));assert.equal(h.stats.fsCalls,0);assert.equal(h.stats.ownerCalls,0);assert.equal(h.stats.clicks,0);}
});

test('old page origin and attempt drift after hook construction are refused before any credential read',async()=>{
 const old=await fixture(),h=login(old,'normal',{pageOrigin:oldOrigin+'/'});await assert.rejects(h.start,e=>e.code==='AGENT_LOGIN_PAGE_ORIGIN');assert.equal(h.stats.fsCalls,0);assert.equal(h.stats.ownerCalls,0);assert.equal(h.stats.clicks,0);assert(old.plan.outcome.retainRequired);
 const changed=await fixture(),g=login(changed,'normal',{beforeOwner:()=>{changed.plan.attemptId=run;}});await assert.rejects(g.start,e=>e.code==='AGENT_LOGIN_SCOPE');assert.equal(g.stats.fsCalls,0);assert.equal(g.stats.clicks,0);assert(changed.plan.outcome.retainRequired);
});

test('new work directory and retained credential parents keep private identity guards and post-read drift refusal',async()=>{
 for(const path of [currentDir,credentialDir,credentialDir+'/private']){const f=await fixture(),h=login(f,'normal',{beforeStat:({path:current,dirs})=>{if(current===path)dirs[path].mode=0o40755;}});await assert.rejects(h.start,e=>e.code==='AGENT_LOGIN_PRIVATE_DIRECTORY');assert.equal(h.stats.reads,0);assert.equal(h.stats.clicks,0);assert(f.plan.outcome.retainRequired);}
 for(const path of [currentDir,credentialDir,credentialDir+'/private']){const f=await fixture(),h=login(f,'normal',{afterRead:({dirs})=>{dirs[path].ino++;}});await assert.rejects(h.start,e=>e.code==='AGENT_LOGIN_DIRECTORY_CHANGED');assert.equal(h.stats.reads,1);assert.equal(h.stats.passwordFills.length,0);assert.equal(h.stats.clicks,0);assert.equal(h.stats.closed,4);assert(h.stats.buffers.every(buffer=>buffer.every(byte=>byte===0)));assert(f.plan.outcome.retainRequired);}
});

test('unchanged login safety body differs only in reviewed directory roots and carries attempt in the public binding pin',()=>{
 const previous=readFileSync(new URL('../../a224-a119-fresh-sale-fixture/stage/scripts/helpers/agent-ui-login.mjs',import.meta.url),'utf8'),current=source['helpers/agent-ui-login.mjs'];assert.equal(sha(previous),'5d0d69557c33ca82d8e5345f44a56f10d0ecce86a8f91968f09ade24e9d73529');
 const from='  let attempted = false;';assert.equal(current.slice(current.indexOf(from)).replace('[runDir, CREDENTIAL_DIRECTORY, `${CREDENTIAL_DIRECTORY}/private`]','[runDir, `${runDir}/private`]'),previous.slice(previous.indexOf(from)));assert(current.includes('runId:plan.runId,attemptId:plan.attemptId'));assert(current.includes('caseClaims.get(plan.runId)'));assert(current.includes('caseClaims.set(plan.runId, claims)'));
});
