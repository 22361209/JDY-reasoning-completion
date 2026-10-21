import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import {constants} from 'node:fs';
import {inspectLoginDom,publicDomDiagnostic} from './helpers/login-dom-contract.mjs';

const origin='http://127.0.0.1:16281';
const sameFile=(a,b)=>['dev','ino','uid','gid','mode','nlink','size','mtimeMs','ctimeMs'].every(k=>a[k]===b[k]);
const sameDir=(a,b)=>['dev','ino','uid','gid','mode'].every(k=>a[k]===b[k]);
const fail=code=>{throw Object.assign(new Error(code),{code});};
export async function performA153UiLogin({plan,input,actor,credentialPath,seed,assertReady,signal,emit,fsIO=fs}){
 let handle,buffer,password='',text='',credentials;const directories=[];let domPhase='INITIAL_READY';
 const deadline=Math.min(input.waitDeadlineAt,Date.now()+120000),page=input.page;
 const binding=JSON.stringify([input.username,input.expectedRole,input.accountSetCode,input.waitMs,input.waitStartedAt,input.waitDeadlineAt]);
 const active=()=>{assert(!signal.aborted&&Date.now()<deadline,'A153_UI_LOGIN_CANCELLED_OR_TIMEOUT');assert(page.url()===origin+'/','A153_UI_LOGIN_ORIGIN');assert(binding===JSON.stringify([input.username,input.expectedRole,input.accountSetCode,input.waitMs,input.waitStartedAt,input.waitDeadlineAt]),'A153_UI_LOGIN_ARGUMENT_CHANGED');};
 const step=async fn=>{active();const value=await fn();active();return value;};
 const remaining=()=>Math.max(1,deadline-Date.now());
 try{
  assert(plan.runDir===`/private/tmp/a153-${plan.runId}`&&/^[a-f0-9]{32}$/.test(plan.runId)&&plan.approval.operator==='codex'&&plan.approval.normalUiPassword===true,'A153_UI_OPERATOR_SCOPE');
  assert(input.username===actor.username&&input.expectedRole===actor.roleCode&&input.accountSetCode===actor.accountSetCode&&Number.isSafeInteger(input.waitStartedAt)&&Number.isSafeInteger(input.waitMs)&&input.waitMs>0&&input.waitDeadlineAt===input.waitStartedAt+input.waitMs,'A153_UI_LOGIN_BINDING');
  assert(credentialPath.startsWith(plan.runDir+'/private/')&&!credentialPath.split('/').includes('..'),'A153_UI_CREDENTIAL_SCOPE');
  active();await assertReady();
  const controls=Object.fromEntries(['username','password','account-set','remember','submit'].map(k=>[k,page.getByTestId('login-'+k)]));
  const dom=async(phase,bound,wait=false)=>{domPhase=phase;for(;;){const diagnostic=publicDomDiagnostic(await step(()=>page.evaluate(inspectLoginDom,{username:actor.username,accountSetCode:actor.accountSetCode,expectedBound:bound})));assert(diagnostic,'A153_UI_DOM_DIAGNOSTIC');if(diagnostic.reason==='READY'){await emit({kind:'A153_UI_DOM',phase,status:'ready'});return;}if(!wait)fail('A153_UI_DOM_BINDING');await step(()=>new Promise(r=>setTimeout(r,Math.min(50,remaining()))));}};
  await dom('INITIAL_READY',false,true);await step(()=>controls.remember.uncheck({timeout:remaining()}));await step(()=>controls.username.fill(actor.username,{timeout:remaining()}));await step(()=>controls['account-set'].selectOption(actor.accountSetCode,{timeout:remaining()}));await dom('AFTER_BINDING',true);await assertReady();
  const uid=process.getuid();const dirOK=s=>assert(s.isDirectory()&&!s.isSymbolicLink()&&s.uid===uid&&(s.mode&0o7777)===0o700,'A153_UI_PRIVATE_DIRECTORY');const fileOK=s=>assert(s.isFile()&&!s.isSymbolicLink()&&s.uid===uid&&(s.mode&0o7777)===0o600&&s.nlink===1&&s.size>0&&s.size<=2048,'A153_UI_PRIVATE_FILE');
  const parents=[plan.runDir,plan.runDir+'/private',...(seed?[plan.runDir+'/private/'+actor.phase]:[])];
  for(const path of parents){const before=await step(()=>fsIO.lstat(path));dirOK(before);if(path===plan.runDir)assert(before.dev===plan.directoryIdentity.dev&&before.ino===plan.directoryIdentity.ino,'A153_UI_OWNED_DIRECTORY_CHANGED');assert(await step(()=>fsIO.realpath(path))===path,'A153_UI_DIRECTORY_ALIAS');const fd=await fsIO.open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_DIRECTORY);directories.push({path,before,fd});active();const opened=await step(()=>fd.stat());dirOK(opened);assert(sameDir(before,opened),'A153_UI_DIRECTORY_CHANGED');}
  const before=await step(()=>fsIO.lstat(credentialPath));fileOK(before);assert(await step(()=>fsIO.realpath(credentialPath))===credentialPath,'A153_UI_FILE_ALIAS');handle=await fsIO.open(credentialPath,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);active();const opened=await step(()=>handle.stat());fileOK(opened);assert(sameFile(before,opened),'A153_UI_FILE_CHANGED');
  buffer=Buffer.alloc(2049);const read=await step(()=>handle.read(buffer,0,2049,0));assert(read.bytesRead===before.size&&read.bytesRead<=2048,'A153_UI_CREDENTIAL_SIZE');const after=await step(()=>handle.stat()),pathAfter=await step(()=>fsIO.lstat(credentialPath));fileOK(after);fileOK(pathAfter);assert(sameFile(before,after)&&sameFile(before,pathAfter),'A153_UI_FILE_CHANGED');
  for(const d of directories){const a=await step(()=>d.fd.stat()),b=await step(()=>fsIO.lstat(d.path));dirOK(a);dirOK(b);assert(sameDir(d.before,a)&&sameDir(d.before,b)&&await step(()=>fsIO.realpath(d.path))===d.path,'A153_UI_DIRECTORY_CHANGED');}
  text=buffer.toString('utf8',0,read.bytesRead);
  if(seed){assert(/^Aa9![A-Za-z0-9_-]{43}\n$/.test(text),'A153_UI_SEED_CREDENTIAL_FORMAT');password=text.slice(0,-1);}else{try{credentials=JSON.parse(text);}catch{fail('A153_UI_CREDENTIAL_FORMAT');}assert(Object.keys(credentials).sort().join(',')==='password,username'&&credentials.username===actor.username&&typeof credentials.password==='string'&&/^[A-Za-z0-9_-]{43}$/.test(credentials.password)&&JSON.stringify(credentials)+'\n'===text,'A153_UI_CREDENTIAL_FORMAT');password=credentials.password;}
  await handle.close();handle=null;for(const d of directories){await d.fd.close();d.closed=true;}text='';credentials=null;
  await dom('BEFORE_PASSWORD_FILL',true);await step(()=>controls.password.fill(password,{timeout:remaining()}));password='';buffer.fill(0);await dom('AFTER_PASSWORD_FILL',true);await assertReady();await dom('BEFORE_SUBMIT',true);
  await step(()=>controls.submit.click({timeout:remaining(),noWaitAfter:true}));await emit({kind:'A153_UI_SUBMISSION',status:'submitted',operator:'codex',method:'normal-ui-password',actorUserId:actor.userId});
  return {operator:'codex',method:'normal-ui-password',submitted:true,authenticationVerified:false};
 }catch(e){const code=typeof e?.code==='string'&&/^A153_[A-Z_]{1,80}$/.test(e.code)?e.code:typeof e?.message==='string'&&/^A153_[A-Z_]{1,80}$/.test(e.message)?e.message:'A153_UI_LOGIN_OPERATION_FAILED';const failure=Object.assign(new Error(code,{cause:e}),{code,...(e.a153CommandFailure?{a153CommandFailure:e.a153CommandFailure}:{})});try{await emit({kind:'A153_UI_DOM',phase:domPhase,status:'refused',code});}catch{failure.a153CleanupFailures=[...(e.a153CleanupFailures??[]),{stage:'UI_FAILURE_RECEIPT',phase:null,code:'A153_UI_FAILURE_RECEIPT_WRITE_FAILED'}];}throw failure;}
 finally{password='';text='';credentials=null;buffer?.fill(0);if(handle)await handle.close().catch(()=>{});for(const d of directories)if(!d.closed)await d.fd.close().catch(()=>{});}
}
