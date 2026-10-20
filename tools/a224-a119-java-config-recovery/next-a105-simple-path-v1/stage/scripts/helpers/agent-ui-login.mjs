import {A105_RUN,A105_SENSITIVE_COUNT} from '../a105-mode.mjs';
import * as fs from 'node:fs/promises';
import {constants} from 'node:fs';
import {inspectLoginDom, publicDomDiagnostic} from './login-dom-contract.mjs';

const RUN=A105_RUN;
const FRONT='http://127.0.0.1:16105', API='http://127.0.0.1:19105';
const ROOT='/private/tmp/a224-a105-'+RUN;
const TENANT='00000000-0000-0000-0000-000000000001';
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const lanes=Object.freeze(A105_SENSITIVE_COUNT===0?['ADMIN_UI']:['ADMIN_UI','VOID_401','VOID_200','VOID_409']);
const claims=new WeakSet(), ownErrors=new WeakSet();
const failure=code=>{const e=Object.assign(new Error(code),{code});ownErrors.add(e);return e;};
const check=(ok,code)=>{if(!ok)throw failure(code);};
const safe=e=>ownErrors.has(e)?e:failure('A105_OPERATOR_OPERATION_FAILED');
const plain=x=>x&&typeof x==='object'&&!Array.isArray(x)&&[Object.prototype,null].includes(Object.getPrototypeOf(x))&&Object.values(Object.getOwnPropertyDescriptors(x)).every(d=>'value' in d);
const exact=(x,keys)=>plain(x)&&Object.keys(x).sort().join(',')===[...keys].sort().join(',');
const sameFile=(a,b)=>['dev','ino','uid','gid','mode','nlink','size','mtimeMs','ctimeMs'].every(k=>a[k]===b[k]);
const sameDirectory=(a,b)=>['dev','ino','uid','gid','mode'].every(k=>a[k]===b[k]);

export function assertA105OperatorConfig(config) {
  check(plain(config)&&config.runId===RUN&&config.runDir===ROOT&&config.privateRoot===ROOT+'-credentials'
    &&config.loginCredentialFile===ROOT+'-credentials/login-credentials.json'&&config.frontendOrigin===FRONT&&config.apiOrigin===API,'A105_OPERATOR_SCOPE');
  const a=config.actor;
  check(plain(a)&&a.username==='r_a105_'+RUN&&UUID.test(a.userId)&&a.roleCode==='ADMIN'&&a.accountSetId===TENANT&&a.accountSetCode==='BLD-TEST','A105_OPERATOR_ACTOR');
  return JSON.stringify({runId:config.runId,runDir:config.runDir,privateRoot:config.privateRoot,loginCredentialFile:config.loginCredentialFile,frontendOrigin:config.frontendOrigin,apiOrigin:config.apiOrigin,actor:{username:a.username,userId:a.userId,roleCode:a.roleCode,accountSetId:a.accountSetId,accountSetCode:a.accountSetCode}});
}

// Only predicate booleans leave page evaluation; password.value is never read.
export function inspectVoidDom({kind,billNo,username,path,id,status,bound}) {
  const one=id=>{const all=document.querySelectorAll(`[data-testid="${id}"]`);return all.length===1?all[0]:null;};
  const valid=node=>node&&!node.disabled&&!node.hidden&&!node.readOnly&&node.getClientRects().length>0;
  if(kind==='original') {
    const form=one('a105-original-form'),password=one('a105-original-password'),submit=one('a105-original-submit');
    return !!(form&&form.tagName==='FORM'&&!form.hasAttribute('action')&&!form.hasAttribute('target')
      &&form.dataset.assertionId===id&&form.dataset.pathname===path&&form.dataset.method==='POST'&&form.dataset.expectedStatus===String(status)&&form.dataset.username===username
      &&valid(password)&&password.tagName==='INPUT'&&password.type==='password'&&password.form===form&&form.contains(password)
      &&valid(submit)&&submit.tagName==='BUTTON'&&submit.type==='submit'&&submit.form===form&&form.contains(submit));
  }
  const root=one('lifecycle-action-dialog'),bill=one('sales-bill-no'),user=one('void-username'),password=one('void-password'),reason=one('lifecycle-reason'),submit=one('lifecycle-action-confirm');
  return !!(root&&valid(root)&&bill&&bill.value===billNo&&valid(user)&&user.tagName==='INPUT'&&user.type==='text'
    &&valid(password)&&password.tagName==='INPUT'&&password.type==='password'&&valid(reason)&&reason.tagName==='TEXTAREA'
    &&valid(submit)&&submit.tagName==='BUTTON'&&submit.type==='button'&&[user,password,reason,submit].every(node=>root.contains(node))
    &&(!bound||(user.value===username&&reason.value==='A105 original manual void')));
}

export function createA105SensitiveUiHelper({config,control,beforeAction,onPublicReceipt=async()=>{},fsIO=fs,timeoutMs=60000}) {
  const pin=assertA105OperatorConfig(config);
  check(Object.isFrozen(control)&&exact(control,['signal','assertActive','markRetain','mustRetain'])&&['assertActive','markRetain','mustRetain'].every(k=>typeof control[k]==='function')&&typeof control.signal?.addEventListener==='function','A105_OPERATOR_CONTROL');
  check(typeof beforeAction==='function'&&typeof onPublicReceipt==='function'&&Number.isInteger(timeoutMs)&&timeoutMs>0&&timeoutMs<=60000,'A105_OPERATOR_OPTIONS');
  check(!claims.has(config),'A105_OPERATOR_SINGLE_PROVIDER');claims.add(config);
  check(Number.isInteger(constants.O_NOFOLLOW)&&Number.isInteger(constants.O_DIRECTORY)&&typeof process.getuid==='function','A105_OPERATOR_PLATFORM');
  let next=0,failed=false,filePin=null,ownedPage=null,ownedContext=null,firstVoidPath=null;
  const submissions=[],attemptedLanes=[];
  const emit=async row=>{try{await onPublicReceipt(Object.freeze(row));}catch{control.markRetain('A105_OPERATOR_RECEIPT_FAILED');throw failure('A105_OPERATOR_RECEIPT_FAILED');}};
  async function perform(lane,input,kind) {
    let buffer,password='',text='',parsed=null,documentHandle,timer,abortListener,cancelled=false,deadline,expectedUrl,formSpec,page,inputPin;
    const wipe=()=>{password='';text='';parsed=null;buffer?.fill(0);};
    const active=()=>{
      check(!cancelled&&!control.signal.aborted,'A105_OPERATOR_CANCELLED');check(Date.now()<deadline,'A105_OPERATOR_TIMEOUT');
      check(assertA105OperatorConfig(config)===pin,'A105_OPERATOR_CONFIG_CHANGED');control.assertActive();check(!control.mustRetain(),'A105_OPERATOR_RETAIN_REQUIRED');
      check(page===input.page&&page===ownedPage&&page.context()===ownedContext&&page.url()===expectedUrl,'A105_OPERATOR_PAGE_CHANGED');
      check(JSON.stringify(kind==='login'?[input.username,input.expectedRole,input.accountSetCode,input.waitMs,input.waitStartedAt,input.waitDeadlineAt]:kind==='original'?[input.spec,input.url]:[input.pathname])===inputPin,'A105_OPERATOR_INPUT_CHANGED');
    };
    const step=async fn=>{active();const result=await fn();active();return result;};
    const remaining=()=>{active();return Math.max(1,deadline-Date.now());};
    const boundDocument=async()=>{check(await step(()=>page.evaluate(handle=>document===handle,documentHandle))===true,'A105_OPERATOR_DOCUMENT_CHANGED');};
    const owner=async()=>{await step(()=>beforeAction({lane,pathname:formSpec?.path??'/api/system/login'}));await boundDocument();};
    const dom=async(bound,ready=false)=>{
      do {
        await boundDocument();
        if(kind==='login') {
          const result=publicDomDiagnostic(await step(()=>page.evaluate(inspectLoginDom,{username:config.actor.username,accountSetCode:'BLD-TEST',expectedBound:bound})));
          check(result,'A105_OPERATOR_DOM_DIAGNOSTIC');
          if(result.reason==='READY')return;
        } else if(await step(()=>page.evaluate(inspectVoidDom,{kind,billNo:formSpec.billNo,username:config.actor.username,path:formSpec.path,id:formSpec.id,status:formSpec.status,bound})))return;
        check(ready,'A105_OPERATOR_DOM_BINDING');await step(()=>new Promise(resolve=>setTimeout(resolve,Math.min(50,remaining()))));
      } while(true);
    };
    try {
      check(!failed&&next<lanes.length&&lanes[next]===lane,'A105_OPERATOR_LANE_ORDER');failed=true;
      check(plain(input)&&(kind!=='original'||plain(input.spec)),'A105_OPERATOR_ARGUMENTS');
      page=input.page;
      inputPin=JSON.stringify(kind==='login'?[input.username,input.expectedRole,input.accountSetCode,input.waitMs,input.waitStartedAt,input.waitDeadlineAt]:kind==='original'?[input.spec,input.url]:[input.pathname]);
      check(page&&typeof page.evaluateHandle==='function'&&typeof page.getByTestId==='function','A105_OPERATOR_ARGUMENTS');
      if(!ownedPage){check(lane==='ADMIN_UI','A105_OPERATOR_LOGIN_FIRST');ownedPage=page;ownedContext=page.context();}
      deadline=Date.now()+timeoutMs;expectedUrl=FRONT+'/';
      if(kind==='login') {
        const now=Date.now();check(input.username===config.actor.username&&input.expectedRole==='ADMIN'&&input.accountSetCode==='BLD-TEST','A105_OPERATOR_LOGIN_BINDING');
        check(Number.isInteger(input.waitMs)&&input.waitMs>0&&input.waitMs<=600000&&Number.isInteger(input.waitStartedAt)&&input.waitStartedAt<=now&&input.waitDeadlineAt===input.waitStartedAt+input.waitMs,'A105_OPERATOR_WAIT_BINDING');
        deadline=Math.min(deadline,input.waitDeadlineAt);
      } else {
        formSpec=kind==='original'?input.spec:{path:input.pathname,status:200};
        check(plain(formSpec)&&/^\/api\/document-lifecycle\/salesOrder\/[A-Za-z0-9_.-]+\/void$/.test(formSpec.path),'A105_OPERATOR_VOID_PATH');
        formSpec={...formSpec,billNo:formSpec.path.split('/')[4]};
        if(lane==='VOID_401')firstVoidPath=formSpec.path;
        else check(lane==='VOID_200'?formSpec.path===firstVoidPath:formSpec.path!==firstVoidPath,'A105_OPERATOR_DOCUMENT_SCOPE');
        if(kind==='original') {
          check(exact(input.spec,['id','username','path','method','status'])&&formSpec.username===config.actor.username&&formSpec.method==='POST'
            &&formSpec.status===(lane==='VOID_401'?401:409)&&formSpec.id===(lane==='VOID_401'?'wrong-void-api-401':'downstream-void-api-409'),'A105_OPERATOR_ORIGINAL_BINDING');
          expectedUrl=FRONT+'/__a224_original/'+formSpec.id;check(input.url===expectedUrl,'A105_OPERATOR_ORIGINAL_URL');
        }
      }
      active();
      const work=(async()=>{
        documentHandle=await page.evaluateHandle(()=>document);active();
        await owner();await dom(false,true);
        if(kind==='login') {
          await step(()=>page.getByTestId('login-remember').uncheck({timeout:remaining()}));
          await step(()=>page.getByTestId('login-username').fill(config.actor.username,{timeout:remaining()}));
          await step(()=>page.getByTestId('login-account-set').selectOption('BLD-TEST',{timeout:remaining()}));
        } else if(kind==='product') {
          await step(()=>page.getByTestId('void-username').fill(config.actor.username,{timeout:remaining()}));
          await step(()=>page.getByTestId('lifecycle-reason').fill('A105 original manual void',{timeout:remaining()}));
        }
        await dom(true);await owner();
        const uid=process.getuid(),directories=[];let file;
        const directory=st=>check(st.isDirectory()&&!st.isSymbolicLink()&&st.uid===uid&&(st.mode&0o7777)===0o700,'A105_OPERATOR_PRIVATE_DIRECTORY');
        const privateFile=st=>check(st.isFile()&&!st.isSymbolicLink()&&st.uid===uid&&(st.mode&0o7777)===0o600&&st.nlink===1&&Number.isInteger(st.size)&&st.size>0&&st.size<=2048,'A105_OPERATOR_PRIVATE_FILE');
        try {
          for(const path of [config.runDir,config.privateRoot]) {
            const initial=await step(()=>fsIO.lstat(path));directory(initial);check(await step(()=>fsIO.realpath(path))===path,'A105_OPERATOR_DIRECTORY_REALPATH');
            active();const handle=await fsIO.open(path,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);directories.push({path,initial,handle});active();
            const opened=await step(()=>handle.stat());directory(opened);check(sameDirectory(initial,opened),'A105_OPERATOR_DIRECTORY_CHANGED');
          }
          const path=config.loginCredentialFile,initial=await step(()=>fsIO.lstat(path));privateFile(initial);
          if(filePin)check(sameFile(filePin,initial),'A105_OPERATOR_CREDENTIAL_CHANGED');
          check(await step(()=>fsIO.realpath(path))===path,'A105_OPERATOR_FILE_REALPATH');
          active();file=await fsIO.open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);active();
          const opened=await step(()=>file.stat());privateFile(opened);check(sameFile(initial,opened),'A105_OPERATOR_FILE_CHANGED');
          buffer=Buffer.alloc(2049);const read=await step(()=>file.read(buffer,0,2049,0));
          check(read.bytesRead===initial.size&&read.bytesRead<=2048,'A105_OPERATOR_FILE_SIZE_CHANGED');
          const final=await step(()=>file.stat()),finalPath=await step(()=>fsIO.lstat(path));privateFile(final);privateFile(finalPath);
          check(sameFile(initial,final)&&sameFile(initial,finalPath),'A105_OPERATOR_FILE_CHANGED');
          for(const item of directories){const a=await step(()=>fsIO.lstat(item.path)),b=await step(()=>item.handle.stat());directory(a);directory(b);check(sameDirectory(item.initial,a)&&sameDirectory(item.initial,b)&&await step(()=>fsIO.realpath(item.path))===item.path,'A105_OPERATOR_DIRECTORY_CHANGED');}
          check(await step(()=>fsIO.realpath(path))===path,'A105_OPERATOR_FILE_REALPATH');
          text=buffer.toString('utf8',0,read.bytesRead);
          try{parsed=JSON.parse(text);}catch{throw failure('A105_OPERATOR_CREDENTIAL_FORMAT');}
          check(exact(parsed,['schemaVersion','runId','username','password'])&&parsed.schemaVersion===1&&parsed.runId===RUN&&parsed.username===config.actor.username&&typeof parsed.password==='string'&&/^[A-Za-z0-9_-]{32}$/.test(parsed.password)
            &&JSON.stringify({schemaVersion:1,runId:RUN,username:config.actor.username,password:parsed.password})+'\n'===text,'A105_OPERATOR_CREDENTIAL_FORMAT');
          password=parsed.password+(lane==='VOID_401'?'-wrong':'');text='';parsed=null;filePin=initial;
        } finally {
          const closed=await Promise.allSettled([...(file?[file.close()]:[]),...directories.map(item=>item.handle.close())]);
          if(closed.some(item=>item.status==='rejected')){control.markRetain('A105_OPERATOR_PRIVATE_CLOSE_FAILED');throw failure('A105_OPERATOR_PRIVATE_CLOSE_FAILED');}
        }
        await owner();await dom(true);
        const passwordId=kind==='login'?'login-password':kind==='original'?'a105-original-password':'void-password';
        await step(()=>page.getByTestId(passwordId).fill(password,{timeout:remaining()}));wipe();
        await dom(true);await owner();await dom(true);
        const submitId=kind==='login'?'login-submit':kind==='original'?'a105-original-submit':'lifecycle-action-confirm';
        // Single attempt, via the existing rendered control; never API substitution.
        active();attemptedLanes.push(lane);
        await step(()=>page.getByTestId(submitId).click({timeout:remaining(),noWaitAfter:true}));
        const receipt={kind:'AGENT_UI_SUBMISSION',operator:'codex',lane,method:'normal-ui-password',submitted:true,attempt:1,authenticationVerified:false};
        submissions.push(receipt);await emit(receipt);next++;failed=false;return Object.freeze(receipt);
      })().finally(async()=>{wipe();if(documentHandle)await documentHandle.dispose().catch(()=>control.markRetain('A105_OPERATOR_HANDLE_CLOSE_FAILED'));});
      const stop=new Promise((_,reject)=>{timer=setTimeout(()=>{cancelled=true;reject(failure('A105_OPERATOR_TIMEOUT'));},remaining());abortListener=()=>{cancelled=true;reject(failure('A105_OPERATOR_CANCELLED'));};control.signal.addEventListener('abort',abortListener,{once:true});if(control.signal.aborted)abortListener();});
      return await Promise.race([work,stop]);
    } catch(e) {cancelled=true;failed=true;wipe();control.markRetain('A105_OPERATOR_FAILED');throw safe(e);}
    finally {clearTimeout(timer);control.signal.removeEventListener('abort',abortListener);wipe();}
  }
  return Object.freeze({
    onLoginWaitReady:async input=>perform('ADMIN_UI',input,'login'),
    originalFormReady:async input=>{check(plain(input)&&plain(input.spec),'A105_OPERATOR_ARGUMENTS');return perform(input.spec.status===401?'VOID_401':'VOID_409',input,'original');},
    productVoidReady:async input=>perform('VOID_200',input,'product'),
    coverage:()=>({operator:'codex',humanLoginCount:0,agentLoginAttempts:attemptedLanes.filter(x=>x==='ADMIN_UI').length,sensitiveVoidAttempts:attemptedLanes.filter(x=>x!=='ADMIN_UI').length,attemptedLanes:[...attemptedLanes],agentLoginSubmissions:submissions.filter(x=>x.lane==='ADMIN_UI').length,sensitiveVoidSubmissions:submissions.filter(x=>x.lane!=='ADMIN_UI').length,lanes:submissions.map(x=>x.lane),failed})
  });
}
