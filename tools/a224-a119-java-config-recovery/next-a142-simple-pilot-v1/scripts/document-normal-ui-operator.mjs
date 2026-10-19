// A142-only reader from the preserved function preparation; session owner observes all real responses.
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import {constants} from 'node:fs';
const same=(a,b)=>['dev','ino','uid','gid','mode','nlink','size','mtimeMs','ctimeMs'].every(k=>a[k]===b[k]);
const sameDir=(a,b)=>['dev','ino','uid','gid','mode'].every(k=>a[k]===b[k]);
/** Normal original forms only. The owning session layer observes each real response. */
function createA142NormalUIOperator({plan,assertScope,onRetain=()=>{},signal,fsIO=fs}) {
 assert.equal(plan.task,'A142');assert.equal(typeof assertScope,'function');
 const credential=plan.runDir+'/private/login-credentials.txt';let loginCount=0,voidCount=0,failed=false;
 const retain=()=>{failed=true;try{onRetain();}catch{}};
 const active=async page=>{assert(!failed&&!signal?.aborted,'DOCUMENT_UI_OPERATOR_STOPPED');await assertScope();assert.equal(new URL(page.url()).origin,plan.frontendOrigin);};
 async function withPassword(page,actor,precheck,perform) {
  let handle,buffer,text='',password='';const directories=[];
  try {
   await active(page);const approved=plan.actors.find(a=>a.username===actor.username&&a.userId===actor.userId);assert(approved,'DOCUMENT_UI_ACTOR_NOT_OWNED');await precheck();await active(page);
   const uid=process.getuid();
   for(const directory of [plan.runDir,plan.runDir+'/private']) {
    const before=await fsIO.lstat(directory);assert(before.isDirectory()&&!before.isSymbolicLink()&&before.uid===uid&&(before.mode&0o7777)===0o700);
    assert.equal(await fsIO.realpath(directory),directory);const fd=await fsIO.open(directory,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);directories.push({directory,before,fd});assert(sameDir(before,await fd.stat()));
   }
   const before=await fsIO.lstat(credential);assert(before.isFile()&&!before.isSymbolicLink()&&before.nlink===1&&before.uid===uid&&(before.mode&0o7777)===0o600&&before.size>0&&before.size<=8192);
   assert.equal(await fsIO.realpath(credential),credential);handle=await fsIO.open(credential,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);assert(same(before,await handle.stat()));
   buffer=Buffer.alloc(before.size+1);const read=await handle.read(buffer,0,buffer.length,0);assert.equal(read.bytesRead,before.size);assert(same(before,await handle.stat())&&same(before,await fsIO.lstat(credential)));
   for(const row of directories)assert(sameDir(row.before,await row.fd.stat())&&sameDir(row.before,await fsIO.lstat(row.directory)));
   text=buffer.toString('utf8',0,read.bytesRead);const header='Codex normal-UI only; use only the approved owned actor/account set shown by the original browser.\n\n';assert(text.startsWith(header));
   const blocks=text.slice(header.length).trimEnd().split('\n\n');assert.equal(blocks.length,plan.actors.length);
   const seen=new Set();for(const block of blocks){const match=/^([A-Za-z0-9_]+)\nUsername: ([A-Za-z0-9_-]+)\nInitial password: ([A-Za-z0-9_-]{32})$/.exec(block);assert(match);const expected=plan.actors.find(a=>a.label===match[1]&&a.username===match[2]);assert(expected&&!seen.has(expected.label));seen.add(expected.label);if(expected===approved)password=match[3];}
   assert.equal(password.length,32);text='';buffer.fill(0);await active(page);await perform(password);password='';await active(page);
  } catch {retain();throw Error('DOCUMENT_NORMAL_UI_OPERATION_FAILED');}
  finally {password='';text='';buffer?.fill(0);let closeFailed=false;for(const fd of [handle,...directories.reverse().map(row=>row.fd)].filter(Boolean)){try{await fd.close();}catch{closeFailed=true;}}if(closeFailed){retain();throw Error('DOCUMENT_NORMAL_UI_OPERATION_FAILED');}}
 }
 return {
  async login({page,actor,accountSetCode}) {
   assert(loginCount<plan.admission.originalBusinessUiLogins,'DOCUMENT_UI_LOGIN_BUDGET');loginCount++;
   const checkPublic=async()=>{const user=page.getByTestId('login-username'),account=page.getByTestId('login-account-set'),remember=page.getByTestId('login-remember');assert.equal(await user.inputValue(),actor.username);assert.equal(await account.inputValue(),accountSetCode);assert.equal(await remember.isChecked(),false);};
   await withPassword(page,actor,checkPublic,async password=>{
    const user=page.getByTestId('login-username'),account=page.getByTestId('login-account-set'),remember=page.getByTestId('login-remember'),input=page.getByTestId('login-password'),submit=page.getByTestId('login-submit');
    assert.equal(await user.inputValue(),actor.username);assert.equal(await account.inputValue(),accountSetCode);assert.equal(await remember.isChecked(),false);
    await input.waitFor({state:'visible',timeout:15000});assert.equal(await input.getAttribute('type'),'password');assert.equal(await input.count(),1);await input.fill(password,{timeout:15000});
    await active(page);await checkPublic();await submit.click({timeout:15000});
   });
  },
  async voidDocument({page,actor,type,billNo}) {
   assert(voidCount<plan.admission.normalUiPositiveVoids&&type==='salesReturn','DOCUMENT_UI_VOID_BUDGET');voidCount++;
   const checkPublic=async()=>{const dialog=page.getByTestId('lifecycle-action-dialog');await dialog.waitFor({state:'visible',timeout:15000});assert.equal(await dialog.count(),1);assert(await dialog.isVisible());assert((await dialog.innerText()).includes('作废'));const test='sales-return';assert.equal(await page.getByTestId(test+'-bill-no').inputValue(),billNo);};
   await withPassword(page,actor,checkPublic,async password=>{
    const dialog=page.getByTestId('lifecycle-action-dialog');await dialog.waitFor({state:'visible',timeout:15000});assert.equal(await dialog.count(),1);assert(await dialog.isVisible());
    assert((await dialog.innerText()).includes('作废'));const input=page.getByTestId('void-password');assert.equal(await input.getAttribute('type'),'password');assert.equal(await input.count(),1);
    await page.getByTestId('void-username').fill(actor.username,{timeout:15000});await page.getByTestId('lifecycle-reason').fill('A142 original positive VOID acceptance',{timeout:15000});await input.fill(password,{timeout:15000});
    await active(page);await checkPublic();assert.equal(await page.getByTestId('void-username').inputValue(),actor.username);await page.getByTestId('lifecycle-action-confirm').click({timeout:15000});
   });
  },
  coverage:()=>({operator:'codex',normalUiLoginSubmissions:loginCount,normalUiVoidSubmissions:voidCount,humanLoginCount:0,apiPasswordSubmissions:0,failed})
 };
}

// Catch public/budget errors as well as private I/O errors; never expose raw exceptions.
export function createDocumentNormalUIOperator(options){
 const core=createA142NormalUIOperator(options);let stopped=false;
 const step=async action=>{try{assert(!stopped,'DOCUMENT_UI_OPERATOR_STOPPED');return await action();}catch{stopped=true;try{options.onRetain?.();}catch{}throw Error('DOCUMENT_NORMAL_UI_OPERATION_FAILED');}};
 return {login:input=>step(()=>core.login(input)),voidDocument:input=>step(()=>core.voidDocument(input)),coverage:()=>({...core.coverage(),failed:stopped||core.coverage().failed})};
}
