import assert from 'node:assert/strict';
import {createManualBrowserRuntime} from './helpers/manual-browser-runtime.mjs';
import {createManualApiSessions} from './helpers/manual-api-sessions.mjs';
import {startA153Proxy} from './helpers/a208-current-browser.mjs';

const masterTypes=['product','productName','productCategory','unit','customer','supplier','warehouse','productionDepartment'];
const initial=[['GET','/api/system/session'],['GET','/api/system/health'],['GET','/api/reports/material-scrap-summary'],
  ...['/api/system/account-sets','/api/system/account-sets/current','/api/system/account-sets/current/initialize','/api/system/roles','/api/production/material-scraps/draft'].map(p=>['POST',p]),
  ...masterTypes.map(t=>['POST','/api/master-data/'+t])].map(([method,path])=>({method,path}));

/** Own one visible bootstrap session. The authorized Codex operator supplies/submits the original login form. */
export async function acquireA153Bootstrap({owner,backend,phase},{chromium,proxyFactory=startA153Proxy}={}){
  owner.assertPhase(phase);await owner.assertBackend(backend);
  chromium??=await owner.chromium();
  const proxy=await proxyFactory(backend.baseUrl,'http://127.0.0.1:16280');
  const receipts=new Map(),pending=new Set();let session,runtime,sessions,closed=false,closing,proxyClosed=false;
  const own=promise=>{pending.add(promise);promise.finally(()=>pending.delete(promise)).catch(()=>{});return promise;};
  const close=()=>{if(closing)return closing;closed=true;closing=(async()=>{
    // On cancellation, close the owning contexts and streams first so pending
    // responses settle; normal completion still verifies logout before closure.
    if(owner.signal.aborted){await runtime?.closeContexts();await proxy.close();proxyClosed=true;}
    const result=sessions?await sessions.closeAll():{clientsClosed:true,errors:[]};
    await proxy.close();proxyClosed=true;
    await Promise.allSettled([...pending]);
    assert(result.clientsClosed&&pending.size===0,'A153_BOOTSTRAP_CLIENT_DRAIN');
    const login=runtime?.publicReceipts().find(r=>r.kind==='AGENT_UI_LOGIN');if(login&&result.errors.length===0)await owner.publicReceipt({kind:'A153_NORMAL_LOGOUT',phase,purpose:'bootstrap',via:'normal-session-api',contextTrack:login.contextTrack,status:200,authenticated:false,contextsClosed:true});
    owner.signal.removeEventListener('abort',cancel);
    return {authenticatedAfterLogout:result.errors.length===0?false:null,clientsClosed:true,proxyClosed:true,manualLogin:true,operator:'codex',authenticationMethod:'normal-ui-password'};
  })();return closing;};
  const cancel=()=>{close().catch(()=>{});};
  // Proxy ownership is retained before any runtime or session construction.
  owner.registerClient({close,drained:()=>closed&&proxyClosed&&pending.size===0&&(!runtime||runtime.publicReceipts().some(x=>x.kind==='BROWSER_CLEANUP'&&x.resourcesRemaining===0))});
  owner.signal.addEventListener('abort',cancel,{once:true});
  try {
    assert(!owner.signal.aborted,'A153_BOOTSTRAP_CANCELLED');
    runtime=createManualBrowserRuntime({chromium,apiOrigin:proxy.origin,frontendOrigin:proxy.origin,
      actors:{bootstrap:{username:'admin',roleCode:'ADMIN'}},signal:owner.signal,approvedFutureScope:true,
      requestAllowlist:initial,onPublicReceipt:owner.publicReceipt,operator:'codex',onLoginWaitReady:async input=>owner.loginUi(input,{phase,purpose:'bootstrap'}),
      verifyOwnedRequestAllowance:async pin=>receipts.get(pin.receiptId)===pin.path});
    sessions=createManualApiSessions({manual:runtime,baseUrl:proxy.origin});
    session=await sessions.open('bootstrap',{roleCode:'ADMIN'},'BLD-TEST');
  } catch(error){try{await close();}catch{error.a153CleanupFailures??=[];error.a153CleanupFailures.push({stage:'BOOTSTRAP_CONSTRUCTION_CLOSE',phase,code:'A153_BOOTSTRAP_CLOSE_FAILED'});}throw error;}
  let sequence=0;
  return Object.freeze({
    request(pathname,method='GET',body){assert(!closed,'A153_BOOTSTRAP_CLOSED');return own((async()=>{
      await owner.assertBackend(backend);owner.countRequest();
      const response=await sessions.request(session,pathname,{method,...(body===undefined?{}:{body}),timeoutMs:30000});
      assert(response.bodyFinished&&response.status>=200&&response.status<300,'A153_BOOTSTRAP_RESPONSE_FAILED');
      const data=JSON.parse(response.text);
      // Dynamic mutation paths are admitted only from a completed create response,
      // matched against the independent request identity, never an arbitrary URL.
      let paths=[];
      const master=/^\/api\/master-data\/([a-zA-Z]+)$/.exec(pathname);
      if(method==='POST'&&master){assert(masterTypes.includes(master[1])&&data.code===body.code&&typeof data.id==='string');assert(/^[A-Za-z0-9_-]{1,80}$/.test(data.code));paths=[`/api/master-data/${master[1]}/${data.code}/audit`];}
      if(method==='POST'&&pathname==='/api/production/material-scraps/draft'){assert(data.status==='DRAFT'&&/^[A-Za-z0-9_-]{1,80}$/.test(data.billNo));paths=['audit','reverse'].map(action=>`/api/production/material-scraps/${data.billNo}/${action}`);}
      for(const path of paths){const receiptId=`${phase}-create-${++sequence}`;receipts.set(receiptId,path);await runtime.appendOwnedRequestAllowance({method:'POST',path,receiptId});}
      return data;
    })());},
    async close(){return close();}
  });
}
