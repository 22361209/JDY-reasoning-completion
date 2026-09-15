import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium, request } from 'playwright';
import { createIsolatedAdminSessionFixture, createIsolatedRoleSessionFixture } from './helpers/regression-auth.mjs';
const api=process.env.JDY_API_BASE || 'http://127.0.0.1:8080';
const ui=process.env.JDY_FRONTEND_URL || 'http://127.0.0.1:5173/';
const container=process.env.JDY_POSTGRES_CONTAINER || 'jdy-erp-postgres';
const database=process.env.JDY_POSTGRES_DATABASE || 'jdy_erp';
const user=process.env.JDY_DATABASE_USER || 'jdy';
const result={ok:false,assertions:[],cleanup:false};
let admin,limited,lowClient,browser,directory,original;
function check(value,label){assert(value,label);result.assertions.push(label)}
function sql(statement){return execFileSync('docker',['exec','-i',container,'psql','-X','-qAt','-v','ON_ERROR_STOP=1','-U',user,'-d',database],{input:statement,encoding:'utf8',stdio:['pipe','pipe','pipe']}).trim()}
function literal(value){return "'"+String(value).replaceAll("'","''")+"'"}
try{
 await mkdir('verification/a202',{recursive:true});
 directory=await realpath(await mkdtemp(path.resolve('verification/a202/directory-')));
 original=sql("SELECT row_to_json(s) FROM public.sys_setting s WHERE setting_key='backup.default_directory'");
 admin=createIsolatedAdminSessionFixture(api,{label:'a202_ui',allowForcedRedisRelease:true});
 const cookie=await admin.login();
 limited=createIsolatedRoleSessionFixture(api,{roleCode:'WAREHOUSE',expectedRole:'仓库员',label:'a202_denied',allowForcedRedisRelease:true});
 const lowCookie=await limited.login();
 lowClient=await request.newContext({baseURL:api,extraHTTPHeaders:{Cookie:lowCookie}});
 const anonymousRead=await fetch(api+'/api/system/backup-location');
 await anonymousRead.text();check(anonymousRead.status===401,'匿名读取位置拒绝');
 const anonymousWrite=await fetch(api+'/api/system/backup-location',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({directory})});
 await anonymousWrite.text();check(anonymousWrite.status===401,'匿名修改位置拒绝');
 check((await lowClient.get('/api/system/backup-location')).status()===403,'仓库角色读取位置拒绝');
 check((await lowClient.put('/api/system/backup-location',{data:{directory}})).status()===403,'仓库角色修改位置拒绝');
 await lowClient.dispose(); lowClient=null; await limited.logout(lowCookie);
 browser=await chromium.launch({headless:true});
 const context=await browser.newContext({viewport:{width:1600,height:1100}});
 await admin.logout(cookie); await admin.installInBrowser(context);
 const page=await context.newPage();
 async function openSettings(){
  await page.goto(ui,{waitUntil:'networkidle'});
  await page.getByTestId('session-account-menu').click();
  await page.getByTestId('account-menu-open-account-set').click();
  await page.locator('[data-testid="backup-default-directory"]:not(:disabled)').waitFor();
 }
 await openSettings();
 await writeFile('verification/a202/before-dom.txt',await page.getByTestId('account-set-settings-page').ariaSnapshot());
 await page.getByTestId('backup-default-directory').fill('relative/backups');
 await page.getByTestId('backup-location-save').click();
 await page.getByTestId('backup-location-message').filter({hasText:'绝对路径'}).waitFor();
 check(sql("SELECT row_to_json(s) FROM public.sys_setting s WHERE setting_key='backup.default_directory'")===original,'无效目录显示错误且不改变设置');
 await page.getByTestId('backup-default-directory').fill(directory);
 await page.getByTestId('backup-location-save').click();
 await page.getByTestId('backup-location-message').filter({hasText:'已保存'}).waitFor();
 check(sql("SELECT setting_value FROM public.sys_setting WHERE setting_key='backup.default_directory'")===directory,'页面保存到持久平台设置');
 check(sql(`SELECT count(*) FROM public.sys_operation_log WHERE actor_username=${literal(admin.username)} AND action_code='UPDATE_BACKUP_LOCATION' AND after_state->>'backupDirectory'=${literal(directory)} AND success`)==='1','位置变更记录真实操作员和目录');
 await openSettings();
 check(await page.getByTestId('backup-default-directory').inputValue()===directory,'刷新页面后回读默认位置');
 await page.getByTestId('backup-default-directory').fill('unsaved');
 await page.getByTestId('backup-location-reload').click();
 await page.waitForFunction(value=>document.querySelector('[data-testid="backup-default-directory"]')?.value===value,directory);
 check(await page.getByTestId('backup-default-directory').inputValue()===directory,'重新加载恢复已保存值');
 await writeFile('verification/a202/backup-location-dom.txt',await page.getByTestId('account-set-settings-page').ariaSnapshot());
 if(await page.getByTestId('account-menu-open-account-set').isVisible())await page.getByTestId('session-account-menu').click();
 await page.screenshot({path:'verification/a202/backup-location.png',fullPage:true});
 result.ok=true;
}catch(error){result.failure=String(error.message).slice(0,220);process.exitCode=1}
finally{
 const failures=[];
 for(const action of [async()=>{if(lowClient)await lowClient.dispose()},async()=>{if(browser)await browser.close()},async()=>{
  if(admin?.userId){
   const removal=`DELETE FROM public.sys_setting WHERE setting_key='backup.default_directory' AND updated_by=${literal(admin.userId)}::uuid RETURNING *`;
   if(original)sql(`WITH removed AS (${removal}) INSERT INTO public.sys_setting SELECT (json_populate_record(NULL::public.sys_setting,${literal(original)}::json)).* WHERE EXISTS(SELECT 1 FROM removed)`);
   else sql(removal);
   check(sql(`SELECT count(*) FROM public.sys_setting WHERE setting_key='backup.default_directory' AND updated_by=${literal(admin.userId)}::uuid`)==='0','测试设置归还且无测试身份引用');
  }
 },async()=>{if(limited)assert((await limited.cleanup({allowForcedRedisRelease:true})).closed)},async()=>{if(admin)assert((await admin.cleanup({allowForcedRedisRelease:true})).closed)},async()=>{if(directory)await rm(directory,{recursive:true,force:true})}]){
  try{await action()}catch(error){failures.push(String(error.message).slice(0,220))}
 }
 result.cleanup=failures.length===0;
 if(failures.length)result.cleanupFailures=failures;
 if(!result.cleanup){result.ok=false;process.exitCode=1}
 await writeFile('verification/a202-backup-location-regression.json',JSON.stringify(result,null,2));
 console.log(JSON.stringify(result));
}
