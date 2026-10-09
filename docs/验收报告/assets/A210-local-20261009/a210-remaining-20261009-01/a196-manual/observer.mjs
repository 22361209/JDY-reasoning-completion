import { chromium } from '/Users/linzhenyue/Projects/JDY 推理补完/node_modules/playwright/index.mjs';
import { readFile, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const OUT=path.dirname(fileURLToPath(import.meta.url));
const resources=JSON.parse(await readFile(path.join(OUT,'evidence/resources-created.json'),'utf8'));
const identities=JSON.parse(await readFile(path.join(OUT,'evidence/identities-created.json'),'utf8'));
if(resources.runId!==identities.runId)throw Error('Current-run bindings differ');
const front=`http://127.0.0.1:${resources.ports.frontend}`,api=`http://127.0.0.1:${resources.ports.backend}`;
if([8080,5173].some(port=>Object.values(resources.ports).includes(port)))throw Error('Manual test cannot use formal ports');
const result={runId:resources.runId,observerPid:process.pid,startedAt:new Date().toISOString(),ok:false,manualOnly:true,passwordInputRead:false,passwordSubmissionAutomated:false,traceHarVideo:false,checkpoints:[],requests:[],screenshots:[]};
const resultFile=path.join(OUT,'evidence/manual-result.json');
let browser,aborted=false;const contexts=[];
let writeQueue=Promise.resolve();
function save(){const bytes=JSON.stringify(result,null,2)+'\n';writeQueue=writeQueue.then(()=>writeFile(resultFile,bytes));return writeQueue;}
async function checkpoint(phase,instruction){result.phase=phase;result.checkpoints.push({phase,instruction,openedAt:new Date().toISOString()});await save();console.log(JSON.stringify({phase,instruction}));}
function check(v,label){if(!v)throw Error(label);(result.assertions??=[]).push(label);}
function observe(phase){return JSON.parse(execFileSync('python3',[path.join(OUT,'runtime.py'),'observe',phase],{encoding:'utf8',stdio:['ignore','pipe','pipe']}));}
function pendingManualResponse(page,pathname,method){return page.waitForResponse(q=>new URL(q.url()).pathname===pathname&&q.request().method()===method&&q.status()===200,{timeout:0});}
async function context(){
 const c=await browser.newContext({viewport:{width:1440,height:900},serviceWorkers:'block'});contexts.push(c);
 await c.route('**/*',route=>{const u=new URL(route.request().url());return [front,api].includes(u.origin)?route.continue():route.abort();});
 const page=await c.newPage();
 page.on('response',q=>{const u=new URL(q.url());if(u.pathname.startsWith('/api/')){result.requests.push({phase:result.phase,pathname:u.pathname,method:q.request().method(),status:q.status(),at:new Date().toISOString()});void save();}});
 return page;
}
async function loginFields(page,user){
 await page.goto(front,{waitUntil:'networkidle'});await page.getByTestId('login-page').waitFor();
 await page.getByTestId('login-username').fill(user.username);
 await page.getByTestId('login-account-set').selectOption('BLD-TEST');
 await page.getByTestId('login-remember').uncheck();
 await page.bringToFront();
}
async function session(page,user){
 await page.getByTestId('content-area').waitFor();
 const q=await page.request.get(front+'/api/system/session',{maxRedirects:0});const data=await q.json();
 check(q.status()===200&&data.authenticated&&data.user.username===user.username&&data.user.roleCode===user.role&&data.tenant.code==='BLD-TEST'&&data.tenant.schemaName==='public','Manual login bound to expected identity/role/account set');
 return {username:data.user.username,roleCode:data.user.roleCode,accountSetCode:data.tenant.code,schemaName:data.tenant.schemaName};
}
async function picture(page,name){
 const file=path.join(OUT,'evidence',name+'.png');
 await page.screenshot({path:file,fullPage:true,mask:[page.locator('input[type="password"],input[data-testid*="password"]')]});
 result.screenshots.push({name:name+'.png',sha256:createHash('sha256').update(await readFile(file)).digest('hex'),at:new Date().toISOString()});await save();
}
async function manualLogin(page,user,phase,instruction){
 await loginFields(page,user);
 const pending=pendingManualResponse(page,'/api/system/login','POST');pending.catch(()=>{});
 await checkpoint(phase,instruction);
 if(phase==='WAREHOUSE_INITIAL_LOGIN')await picture(page,'initial-login-ready');
 await pending;
 const proof=await session(page,user);result.checkpoints.at(-1).completedAt=new Date().toISOString();result.checkpoints.at(-1).session=proof;await save();
}
process.once('SIGTERM',()=>{aborted=true;void browser?.close();});
process.once('SIGINT',()=>{aborted=true;void browser?.close();});
try{
 browser=await chromium.launch({headless:false});
 const warehouse=identities.users.warehouse,admin=identities.users.admin;
 const userPage=await context();
 await manualLogin(userPage,warehouse,'WAREHOUSE_INITIAL_LOGIN','请在这个测试窗口手工输入本机初始口令并点击登录。');
 result.baseline=observe('baseline');
 await userPage.getByTestId('session-account-menu').click();
 await userPage.getByTestId('session-password-change').click();
 await userPage.getByTestId('password-change-dialog').waitFor();
 await picture(userPage,'change-ready');
 const changed=pendingManualResponse(userPage,'/api/system/password','PUT');changed.catch(()=>{});
 await checkpoint('OWN_PASSWORD_CHANGE','已停在修改密码页。请您填写当前密码、新密码和确认密码，再手工点击保存。不要把密码发到聊天。');
 const changedResponse=await changed;check(await changedResponse.finished()===null,'Manual change response complete');
 await userPage.getByTestId('login-message').filter({hasText:'密码已修改'}).waitFor({timeout:10000});
 const afterChange=await userPage.request.get(front+'/api/system/managed-users',{maxRedirects:0});check(afterChange.status()===401,'Protected request rejected after own change and automatic logout');
 result.changed=observe('changed');result.checkpoints.at(-1).completedAt=new Date().toISOString();await save();
 await manualLogin(userPage,warehouse,'CHANGED_PASSWORD_LOGIN','改密已成功。请您手工输入刚设置的新密码并点击登录。');
 await picture(userPage,'changed-password-login');
 const adminPage=await context();await adminPage.bringToFront();
 await manualLogin(adminPage,admin,'ADMIN_INITIAL_LOGIN','请在新开的管理员测试窗口手工输入本机 ADMIN 初始口令并点击登录。');
 await adminPage.getByTestId('module-系统设置').hover();
 await adminPage.getByTestId('entry-user-role-list').click();
 await adminPage.getByTestId('managed-user-'+warehouse.username).click();
 await adminPage.getByTestId('managed-user-password').waitFor();
 result.beforeReset=observe('before-reset');await picture(adminPage,'reset-ready');
 const reset=pendingManualResponse(adminPage,'/api/system/managed-users/'+warehouse.username+'/password','PUT');reset.catch(()=>{});
 await checkpoint('ADMIN_PASSWORD_RESET','已选中本轮普通测试用户，停在管理员重置页。请您填写新的重置密码并手工点击“重置密码”。');
 const resetResponse=await reset;check(await resetResponse.finished()===null,'Manual ADMIN reset response complete');
 result.reset=observe('reset');
 const afterReset=await userPage.request.get(front+'/api/system/managed-users',{maxRedirects:0});check(afterReset.status()===401,'Existing ordinary browser protected request rejected after ADMIN reset');
 result.checkpoints.at(-1).completedAt=new Date().toISOString();await save();
 await userPage.bringToFront();
 await manualLogin(userPage,warehouse,'RESET_PASSWORD_LOGIN','管理员重置已成功。请回到普通用户测试窗口，手工输入重置后的新密码并点击登录。');
 await picture(userPage,'reset-password-login');result.final=observe('final');
 result.ok=true;await checkpoint('COMPLETE','本轮人工改密、重置与两次新密码登录均已观察完成。测试窗口将关闭，随后清理本轮资源。');
}catch(error){result.errorKind=error.name;result.errorMessage=aborted?'User or controller stopped manual observation':String(error.message).slice(0,700);process.exitCode=1;}
finally{
 result.contextsClosed=true;result.browserPhysicalClosed=false;
 for(const c of contexts){try{await c.request.post(front+'/api/system/logout',{data:{},maxRedirects:0});}catch{}try{await c.close();}catch{result.contextsClosed=false;}}
 try{await browser?.close();result.browserPhysicalClosed=Boolean(browser)&&!browser.isConnected();}catch{}
 result.aborted=aborted;result.finishedAt=new Date().toISOString();await save();await writeQueue;console.log(JSON.stringify({ok:result.ok,phase:result.phase,aborted,manualOnly:true}));
}
