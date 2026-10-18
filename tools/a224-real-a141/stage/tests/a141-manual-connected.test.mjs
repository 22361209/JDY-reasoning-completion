import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {createA141ManualProvider} from '../scripts/a141-manual-provider.mjs';
import {browserFixture} from './a141-external-fixtures.mjs';
const runId='0123456789ab',tenantCode='A141-MIG-'+runId.toUpperCase(),tenantId='00000000-0000-4000-a000-000000000001',backupName=`BK-${tenantCode}-${runId.toUpperCase()}`,restorePath=`/api/system/account-sets/current/backups/${backupName}/restore`;
const cases=[];
for(const variant of ['pass','wrong_role','wrong_tenant','session_401','login_401','no_ready','data_mode','cancel_before']){
 const sql={tenantId,tenantSchema:'tenant_a141_mig_'+runId,mutationBeforeRestore:true,restore(){}},browser=browserFixture(sql,variant),controller=new AbortController();if(variant==='cancel_before')controller.abort();let fronts=0,stops=0;
 const plan={mode:variant==='data_mode'?'data_only':'full_manual',authorization:{manualLogin:true,ready:variant!=='no_ready'}};
 const provider=createA141ManualProvider({plan,chromium:browser.chromium,signal:controller.signal,startFrontend:async()=>{fronts++;return {origin:'http://127.0.0.1:15280'};},stopFrontend:async()=>{stops++;}});
 let handle,error;try{handle=await provider.acquire({backend:{baseUrl:'http://127.0.0.1:18280'},tenantCode,tenantId,backupName});}catch(e){error=e;}
 if(variant==='pass'){
  assert.equal(error,undefined);assert.equal(typeof handle,'object');const session=await provider.request(handle,'/api/system/session');assert.equal(session.data.authenticated,true);assert.equal(session.data.user.roleCode,'ADMIN');assert.equal(session.data.tenant.id,tenantId);
  const before=browser.events.length;
  for(const [route,options]of [['/api/system/login',{method:'POST',body:{username:'admin',password:'OFFLINE'}}],[restorePath,{method:'POST',headers:{Cookie:'OFFLINE'}}],[restorePath,{method:'POST',headers:{Authorization:'OFFLINE'}}],[restorePath,{method:'POST',body:{password:'OFFLINE'}}]])await assert.rejects(provider.request(handle,route,options));
  assert.equal(browser.events.length,before,'forbidden submissions reject before outer browser request');await assert.rejects(provider.request({},restorePath,{method:'POST'}));
  const restored=await provider.request(handle,restorePath,{method:'POST'});assert.equal(restored.status,200);assert.equal(restored.data.ok,true);await assert.rejects(provider.acquire({backend:{baseUrl:'http://127.0.0.1:18280'},tenantCode,tenantId,backupName}));
 }else assert(error,'actual manual receiving guard must reject '+variant);
 const cleanup=await provider.close();assert.equal(cleanup.clientsClosed,true);await provider.close();assert.equal(stops,fronts);if(['no_ready','data_mode'].includes(variant))assert.equal(fronts,0);
 cases.push({variant,status:'PASS',failureCode:error?.code??(error?'MANUAL_RECEIVING_GUARD':null),frontendOuterStarts:fronts,syntheticExternalEvents:browser.events,receipts:provider.receipts(),cleanup});
}
await writeFile(new URL('../../evidence/A141-MANUAL-CONNECTED-TEST.json',import.meta.url),JSON.stringify({status:'PASS',tests:cases.length,realBrowsers:0,realHTTP:0,realCredentials:0,realPasswordActions:0,realSessions:0,actualReceivers:['createA141ManualProvider','createManualBrowserRuntime','createManualApiSessions'],outerMocks:['Chromium context/session HTTP public responses and synthetic manual login response','frontend external start/stop callbacks'],limitation:'Independent manual-provider proof only; full caller is preallocation blocked pending native frontend.',cases},null,2)+'\n');console.log(JSON.stringify({status:'PASS',tests:cases.length,realRuns:0}));
