import assert from 'node:assert/strict';
import { chromium, request } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import { createIsolatedAdminSessionFixture, createIsolatedRoleSessionFixture } from './helpers/regression-auth.mjs';
const api=process.env.JDY_API_BASE || 'http://127.0.0.1:8080';
const ui=process.env.JDY_FRONTEND_URL || 'http://127.0.0.1:5173/';
await mkdir('verification/a199',{recursive:true});
let admin,limited,browser,deniedClient;
const result={ok:false, assertions:[], cleanup:false};
function check(value,label){assert(value,label);result.assertions.push(label)}
try{
 admin=createIsolatedAdminSessionFixture(api,{label:'a199_ui',allowForcedRedisRelease:true});
 const cookie=await admin.login();
 limited=createIsolatedRoleSessionFixture(api,{roleCode:'WAREHOUSE',expectedRole:'仓库员',label:'a199_denied',allowForcedRedisRelease:true});
 const low=await limited.login();
 deniedClient=await request.newContext({baseURL:api,extraHTTPHeaders:{Cookie:low}});
 check((await fetch(api+'/api/system/account-sets/current/backups')).status===401,'匿名备份列表拒绝');
 check((await deniedClient.post('/api/system/account-sets/current/backups')).status()===403,'仓库员创建备份拒绝');
 check((await deniedClient.post('/api/system/account-sets/current/backups/missing/restore')).status()===403,'仓库员恢复拒绝');
 check((await fetch(api+'/api/system/account-sets/current/backups',{headers:{Cookie:cookie}})).status===200,'管理员备份列表可读');
 browser=await chromium.launch({headless:true});
 const context=await browser.newContext({viewport:{width:1600,height:1000}});
 await admin.installInBrowser(context);
 const page=await context.newPage();
 await page.goto(ui,{waitUntil:'networkidle'});
 await writeFile('verification/a199/ui-before-dom.txt',await page.locator('body').ariaSnapshot());
 await page.getByTestId('session-account-menu').click();
 await page.getByTestId('account-menu-open-account-set').click();
 const panel=page.getByTestId('account-set-settings-page');
 await panel.waitFor();
 check(await panel.getByText('这里的备份保存在当前数据库，用于当前账套回退。防范数据库或主机故障，还需由运维人员另存完整备份。',{exact:true}).isVisible(),'真实页面显示同库备份边界');
 await writeFile('verification/a199/backup-dom.txt',await panel.ariaSnapshot());
 await page.screenshot({path:'verification/a199/backup.png',fullPage:true});
 result.ok=true;
} catch(error){result.failure=String(error.message).slice(0,160);process.exitCode=1}
finally{
 const failures=[];
 for(const action of [async()=>{if(deniedClient)await deniedClient.dispose()},async()=>{if(browser)await browser.close()},async()=>{if(limited)assert((await limited.cleanup({allowForcedRedisRelease:true})).closed)},async()=>{if(admin)assert((await admin.cleanup({allowForcedRedisRelease:true})).closed)}]){
  try{await action()}catch{failures.push('cleanup failed')}
 }
 result.cleanup=failures.length===0;
 if(!result.cleanup){result.ok=false;process.exitCode=1}
 await writeFile('verification/a199-backup-restore-regression.json',JSON.stringify(result,null,2));
 console.log(JSON.stringify(result));
}
