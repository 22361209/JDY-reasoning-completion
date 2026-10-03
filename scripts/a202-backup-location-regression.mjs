import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { lstat, mkdir, mkdtemp, realpath, rmdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium, request } from 'playwright';
import { createIsolatedAdminSessionFixture, createIsolatedRoleSessionFixture } from './helpers/regression-auth.mjs';
const api=process.env.JDY_API_BASE || 'http://127.0.0.1:8080';
const ui=process.env.JDY_FRONTEND_URL || 'http://127.0.0.1:5173/';
const container=process.env.JDY_POSTGRES_CONTAINER || 'jdy-erp-postgres';
const database=process.env.JDY_POSTGRES_DATABASE || 'jdy_erp';
const user=process.env.JDY_DATABASE_USER || 'jdy';
const root=path.resolve(import.meta.dirname,'..');
const run='A202-'+randomBytes(6).toString('hex');
const artifactDir=path.join(root,'verification/a202',run);
const runResultPath=path.join(artifactDir,'result.json');
const recoveryPath=path.join(artifactDir,'setting-recovery.json');
const settingQuery="SELECT row_to_json(s) FROM public.sys_setting s WHERE setting_key='backup.default_directory'";
const result={ok:false,run,startedAt:new Date().toISOString(),assertions:[],cleanup:false,runResultPath:path.relative(root,runResultPath)};
const secrets=new Set();
let admin,limited,lowClient,browser,directory,directoryIdentity,original,originalCaptured=false,settingWriteAttempted=false;
function check(value,label){assert(value,label);result.assertions.push(label)}
function sql(statement){
 assert(Buffer.byteLength(statement,'utf8')<120*1024,'A202 controlled SQL exceeds the safe argv size');
 return execFileSync('docker',['exec','-i',container,'psql','-X','-qAt','-v','ON_ERROR_STOP=1','-U',user,'-d',database,'-c',statement],{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
}
function literal(value){return "'"+String(value).replaceAll("'","''")+"'"}
function sanitized(error){
 for(const fixture of [admin,limited])for(const value of fixture?.sensitiveArtifactValues()??[])if(value)secrets.add(value);
 let message=String(error?.message||error);
 for(const value of [...secrets].sort((a,b)=>b.length-a.length))message=message.replaceAll(value,'[redacted]');
 return message;
}
function restoreSetting(){
 if(!originalCaptured)return;
 const originalRow=original?`${literal(original)}::jsonb`:'NULL::jsonb';
 // Compare the whole row under its lock. A foreign writer is never overwritten,
 // and an originally absent setting is restored to absence rather than a stub.
 const restoreBlock=`DECLARE before_row jsonb := ${originalRow}; current_row jsonb; BEGIN
  SELECT to_jsonb(s) INTO current_row FROM public.sys_setting s WHERE setting_key='backup.default_directory';
  IF current_row IS DISTINCT FROM before_row THEN
   IF NOT ${settingWriteAttempted?'TRUE':'FALSE'} OR current_row IS NULL
    OR current_row->>'updated_by' IS DISTINCT FROM ${literal(admin?.userId??'')}
    OR current_row->>'setting_value' IS DISTINCT FROM ${literal(directory??'')}
    OR (current_row->>'version')::bigint IS DISTINCT FROM COALESCE((before_row->>'version')::bigint+1,0)
   THEN RAISE EXCEPTION 'A202 backup setting ownership drift; recovery retained'; END IF;
   DELETE FROM public.sys_setting WHERE setting_key='backup.default_directory' AND to_jsonb(sys_setting)=current_row;
   IF NOT FOUND THEN RAISE EXCEPTION 'A202 owned setting was not removed'; END IF;
   IF before_row IS NOT NULL THEN
    INSERT INTO public.sys_setting SELECT (json_populate_record(NULL::public.sys_setting,before_row::json)).*;
   END IF;
  END IF;
  IF (SELECT to_jsonb(s) FROM public.sys_setting s WHERE setting_key='backup.default_directory') IS DISTINCT FROM before_row
  THEN RAISE EXCEPTION 'A202 original setting row was not exactly restored'; END IF;
 END;`;
 const delimiter=`$a202_${run.slice(5)}$`;
 assert(!restoreBlock.includes(delimiter),'A202 recovery row conflicts with SQL delimiter');
 sql(`BEGIN ISOLATION LEVEL SERIALIZABLE;
 SELECT setting_key FROM public.sys_setting WHERE setting_key='backup.default_directory' FOR UPDATE;
 DO ${delimiter}${restoreBlock}${delimiter};
 COMMIT;`);
 check(sql(settingQuery)===original,'备份位置原设置整行或原始无行状态精确还原');
 if(admin?.userId)check(sql(`SELECT count(*) FROM public.sys_setting WHERE setting_key='backup.default_directory' AND updated_by=${literal(admin.userId)}::uuid`)==='0','测试设置归还且无测试身份引用');
 result.settingRestored=true;
}
try{
 await mkdir(artifactDir,{recursive:true,mode:0o700});
 original=sql(settingQuery);originalCaptured=true;
 directory=await realpath(await mkdtemp(path.join(artifactDir,'directory-')));
 const directoryStat=await lstat(directory);directoryIdentity={dev:directoryStat.dev,ino:directoryStat.ino};
 admin=createIsolatedAdminSessionFixture(api,{label:'a202_ui',allowForcedRedisRelease:true});
 const recovery=JSON.stringify({run,container,database,settingKey:'backup.default_directory',original:original?JSON.parse(original):null,directory,directoryIdentity,owner:{userId:admin.userId,username:admin.username},createdAt:new Date().toISOString()},null,2)+'\n';
 await writeFile(recoveryPath,recovery,{flag:'wx',mode:0o600});
 result.settingRecovery={path:path.relative(root,recoveryPath),sha256:createHash('sha256').update(recovery).digest('hex')};
 const cookie=await admin.login();secrets.add(cookie);
 limited=createIsolatedRoleSessionFixture(api,{roleCode:'WAREHOUSE',expectedRole:'仓库员',label:'a202_denied',allowForcedRedisRelease:true});
 const lowCookie=await limited.login();secrets.add(lowCookie);
 lowClient=await request.newContext({baseURL:api,extraHTTPHeaders:{Cookie:lowCookie}});
 const anonymousRead=await fetch(api+'/api/system/backup-location',{signal:AbortSignal.timeout(20000)});
 await anonymousRead.text();check(anonymousRead.status===401,'匿名读取位置拒绝');
 const anonymousWrite=await fetch(api+'/api/system/backup-location',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({directory}),signal:AbortSignal.timeout(20000)});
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
 await writeFile(path.join(artifactDir,'before-dom.txt'),sanitized(await page.getByTestId('account-set-settings-page').ariaSnapshot()));
 await page.getByTestId('backup-default-directory').fill('relative/backups');
 await page.getByTestId('backup-location-save').click();
 await page.getByTestId('backup-location-message').filter({hasText:'绝对路径'}).waitFor();
 check(sql("SELECT row_to_json(s) FROM public.sys_setting s WHERE setting_key='backup.default_directory'")===original,'无效目录显示错误且不改变设置');
 await page.getByTestId('backup-default-directory').fill(directory);
 settingWriteAttempted=true;
 await page.getByTestId('backup-location-save').click();
 await page.getByTestId('backup-location-message').filter({hasText:'已保存'}).waitFor();
 if(process.argv.includes('--test-fault-after-save'))throw new Error('A202 injected failure after backup location save');
 check(sql("SELECT setting_value FROM public.sys_setting WHERE setting_key='backup.default_directory'")===directory,'页面保存到持久平台设置');
 check(sql(`SELECT count(*) FROM public.sys_operation_log WHERE actor_username=${literal(admin.username)} AND action_code='UPDATE_BACKUP_LOCATION' AND after_state->>'backupDirectory'=${literal(directory)} AND success`)==='1','位置变更记录真实操作员和目录');
 await openSettings();
 check(await page.getByTestId('backup-default-directory').inputValue()===directory,'刷新页面后回读默认位置');
 await page.getByTestId('backup-default-directory').fill('unsaved');
 await page.getByTestId('backup-location-reload').click();
 await page.waitForFunction(value=>document.querySelector('[data-testid="backup-default-directory"]')?.value===value,directory);
 check(await page.getByTestId('backup-default-directory').inputValue()===directory,'重新加载恢复已保存值');
 await writeFile(path.join(artifactDir,'backup-location-dom.txt'),sanitized(await page.getByTestId('account-set-settings-page').ariaSnapshot()));
 if(await page.getByTestId('account-menu-open-account-set').isVisible())await page.getByTestId('session-account-menu').click();
 await page.screenshot({path:path.join(artifactDir,'backup-location.png'),fullPage:true});
 result.ok=true;
}catch(error){result.failure=sanitized(error).slice(0,1800);process.exitCode=1}
finally{
 const failures=[];
 for(const action of [async()=>{if(browser)await browser.close()},async()=>{if(lowClient)await lowClient.dispose()}]){
  try{await action()}catch(error){failures.push(sanitized(error).slice(0,1800))}
 }
 result.clientsClosed=failures.length===0;
 result.requestsDrained=false;
 try{
  if(process.argv.includes('--test-fault-before-drain'))throw new Error('A202 injected unconfirmed request drain');
  const drains=await Promise.allSettled([admin,limited].filter(Boolean).map(fixture=>fixture.closeAndDrainRequestFence()));
  const failed=drains.filter(item=>item.status==='rejected');
  if(failed.length)throw new Error(failed.map(item=>sanitized(item.reason)).join('; '));
  assert(drains.every(item=>item.status==='fulfilled'&&item.value.activeCount===0&&(item.value.state==='CLOSED'||(!settingWriteAttempted&&item.value.state==='UNMANAGED'))),'Request fence response did not prove closure and zero active requests');
  result.requestsDrained=true;
 }catch(error){failures.push(sanitized(error).slice(0,1800))}
 for(const action of [()=>{
  if(originalCaptured&&(!result.clientsClosed||!result.requestsDrained))throw new Error('A202 setting restoration requires closed clients and confirmed drained requests; recovery/directory retained');
  restoreSetting();
 },async()=>{if(limited)assert((await limited.cleanup({allowForcedRedisRelease:true})).closed)},async()=>{if(admin)assert((await admin.cleanup({allowForcedRedisRelease:true})).closed)},async()=>{
  if(!directory)return;
  assert(result.settingRestored===true&&result.clientsClosed&&result.requestsDrained,'A202 temporary directory retained until exact setting restoration');
  const current=await lstat(directory);
  assert(current.isDirectory()&&!current.isSymbolicLink()&&current.dev===directoryIdentity?.dev&&current.ino===directoryIdentity?.ino&&await realpath(directory)===directory,'A202 directory ownership drift');
  // A backup or any unknown entry prevents deletion; only the owned empty directory is removed.
  await rmdir(directory);result.directoryRemoved=true;
 }]){
  try{await action()}catch(error){failures.push(sanitized(error).slice(0,1800))}
 }
 result.cleanup=failures.length===0;
 if(failures.length)result.cleanupFailures=failures;
 if(!result.cleanup){result.ok=false;process.exitCode=1}
 result.settingWriteAttempted=settingWriteAttempted;result.recoveryRetained=Boolean(result.settingRecovery);result.recoveryRequired=!result.cleanup;result.completedAt=new Date().toISOString();
 await mkdir(artifactDir,{recursive:true,mode:0o700});
 const output=JSON.stringify(result,null,2)+'\n';
 await writeFile(runResultPath,output,{mode:0o600});
 await writeFile(path.join(root,'verification/a202-backup-location-regression.json'),output);
 console.log(JSON.stringify(result));
}
