import assert from 'node:assert/strict';
import http from 'node:http';
import {createHash} from 'node:crypto';
import {openSync,readSync,closeSync,lstatSync,fstatSync,realpathSync,constants} from 'node:fs';
import {pathToFileURL} from 'node:url';

// Standalone synthetic protocol comparison. No ERP/runtime imports or persisted browser state.
const dependencies=[
  {
    "path": "/opt/homebrew/Cellar/node/26.5.1/bin/node",
    "sha256": "84db1fd4614aca4dd5317f06694a5c42f38597c0efd743de509041bf32daadbc",
    "bytes": 68032
  },
  {
    "path": "/Users/linzhenyue/Documents/Codex/2026-10-05/task/a222-mac-validation-20261008/project/node_modules/playwright/index.mjs",
    "sha256": "a0f5715ea22354f922791a9c53dc012d5d5c067ff9cc4cd35ffb7cd272071a9f",
    "bytes": 704
  },
  {
    "path": "/Users/linzhenyue/Documents/Codex/2026-10-05/task/a222-mac-validation-20261008/project/node_modules/playwright/package.json",
    "sha256": "ca170ec143a88ed3043ac953eb3b2377b2b97304104f4e1e23316684ce2c35af",
    "bytes": 1416
  },
  {
    "path": "/Users/linzhenyue/Documents/Codex/2026-10-05/task/a222-mac-validation-20261008/project/node_modules/playwright-core/lib/coreBundle.js",
    "sha256": "9393fa79e1c67c74edc26b610d65a4f7ed73d345a762465cc88340a33a2454ac",
    "bytes": 3425603
  },
  {
    "path": "/Users/linzhenyue/Library/Caches/ms-playwright/chromium-1234/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing",
    "sha256": "a596b1cfc6353e987fcec8d71a23a28cd6a9e7a6b4e20b908e4c4fcffe51158e",
    "bytes": 52112
  }
];
const externalPin={
  "path": "/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository/tools/a224-a119-java-config-recovery/next-a119-binding-window-r6/EXTERNAL-INPUTS.json",
  "sha256": "143720c6344aef7b5331d165299b76cf8874f4b19b90823637ab5e759fae3089",
  "bytes": 550436
};
const origin='http://127.0.0.1:19439',held=origin+'/held';
const DIAG_MS=20000,CLEANUP_MS=5000,TERMINAL_MS=3000;
const failures=new WeakMap();
const refuse=type=>{const e=new Error('A119_PROTOCOL_REFUSED');failures.set(e,type);return e;};
const need=(value,type='GUARD')=>{if(!value)throw refuse(type);};
const classify=e=>failures.get(e)??(e instanceof assert.AssertionError?'GUARD':e?.name==='TimeoutError'?'TIMEOUT':'OTHER');
const signal=()=>{let resolve;const promise=new Promise(done=>{resolve=done;});return {promise,resolve};};
function verify(row){
 need(realpathSync(row.path)===row.path,'SOURCE');const before=lstatSync(row.path,{bigint:true});
 need(before.isFile()&&!before.isSymbolicLink()&&before.size===BigInt(row.bytes)&&row.bytes<=512*1024*1024,'SOURCE');
 const fd=openSync(row.path,constants.O_RDONLY|constants.O_NOFOLLOW);const hash=createHash('sha256');let count=0;
 try{
  const inside=fstatSync(fd,{bigint:true});for(const k of ['dev','ino','size','mtimeNs','ctimeNs'])need(inside[k]===before[k],'SOURCE');
  const chunk=Buffer.alloc(65536);for(;;){const n=readSync(fd,chunk,0,chunk.length,null);if(!n)break;count+=n;need(count<=row.bytes,'SOURCE');hash.update(chunk.subarray(0,n));}
  const after=fstatSync(fd,{bigint:true});for(const k of ['dev','ino','size','mtimeNs','ctimeNs'])need(after[k]===before[k],'SOURCE');
 }finally{closeSync(fd);}
 const after=lstatSync(row.path,{bigint:true});for(const k of ['dev','ino','size','mtimeNs','ctimeNs'])need(after[k]===before[k],'SOURCE');
 need(count===row.bytes&&hash.digest('hex')===row.sha256,'SOURCE');
}
async function main(){
 let stage='SOURCE_VERIFY',firstFailure=null,browser,browserLaunch,context,server,active,serverListening=false,serverClosed=false,browserDisconnected=false;
 const cleanupErrors=[],arms=[],sockets=new Set(),socketClosures=new Set();let socketAccepted=0,socketClosed=0,peakContexts=0,contextsCreated=0,contextsClosed=0;
 const projectArm=arm=>Object.fromEntries(['arm','routeInstalled','routeCallbacks','heldRouteMatches','capturedSameObject','pageCaptureCount','contextCaptureCount','serverHeldCount','serverReceived','prepared200','samePageReload','releaseRequested','serverResponseFinished','clientNaturallyClosed','pageTerminal','contextTerminal','pageTerminalCount','contextTerminalCount','redirectObserved','contextClosed','events'].map(key=>[key,arm[key]]));
 const abort=signal();const latch=(at,type)=>{firstFailure??={stage:at,type};abort.resolve();};
 const handlers=new Map(['SIGINT','SIGTERM','SIGHUP'].map(name=>[name,()=>latch('SIGNAL','CANCELLED')]));
 for(const[name,handler]of handlers)process.on(name,handler);
 let deadline=0;
 const bounded=async(promise,at)=>{stage=at;const observed=Promise.resolve(promise).then(value=>({value}),error=>({error}));let timer;
  try{const ms=deadline-Date.now();need(ms>0,'TIMEOUT');const row=await Promise.race([observed,abort.promise.then(()=>({aborted:true})),new Promise(resolve=>{timer=setTimeout(()=>resolve({timeout:true}),ms);})]);if(row.aborted)throw refuse(firstFailure?.type??'OTHER');if(row.timeout)throw refuse('TIMEOUT');if(row.error)throw row.error;return row.value;}
  finally{clearTimeout(timer);}
 };
 try{
  need(process.execPath===dependencies[0].path,'SOURCE');verify(externalPin);for(const row of dependencies)verify(row);
  stage='IMPORT';const {chromium}=await import(pathToFileURL(dependencies[1].path).href);
  deadline=Date.now()+DIAG_MS;
  const html='<!doctype html><meta charset="utf-8"><title>A119_PROTOCOL_SYNTHETIC</title>';
  const payload=Buffer.from('{"syntheticHeld":true}');
  server=http.createServer((req,res)=>{res.on('error',()=>latch('SERVER_RESPONSE','IO'));try{
   need(req.socket.remoteAddress==='127.0.0.1'&&req.headers.host==='127.0.0.1:19439'&&req.method==='GET'&&!req.headers.cookie&&!req.headers.authorization,'SCOPE');
   if(req.url==='/'||req.url==='/favicon.ico'){res.writeHead(req.url==='/'?200:204,{'content-type':'text/html; charset=utf-8','cache-control':'no-store'});res.end(req.url==='/'?html:undefined);return;}
   need(req.url==='/held'&&active&&!active.cleaning,'SCOPE');const arm=active;arm.serverHeldCount++;need(arm.serverHeldCount===1,'SCOPE');arm.response=res;arm.serverReceived=true;arm.prepared200=true;arm.record('SERVER_HELD');
   res.once('finish',()=>{arm.serverResponseFinished=true;arm.record('SERVER_FINISHED');});
   res.once('close',()=>{if(!res.writableFinished&&!arm.cleaning){arm.clientNaturallyClosed=true;arm.record('SERVER_CLIENT_CLOSE');}});
   arm.serverReady.resolve();
  }catch(e){latch('SERVER_REQUEST',classify(e));res.destroy();}});
  server.on('connection',socket=>{socketAccepted++;if(socketAccepted>32){latch('SERVER_CONNECTION','SCOPE');socket.destroy();return;}sockets.add(socket);const close=signal();socketClosures.add(close.promise);socket.once('close',()=>{sockets.delete(socket);socketClosed++;close.resolve();});socket.on('error',()=>{});});
  server.on('error',()=>latch('SERVER_LISTEN','IO'));
  await bounded(new Promise((resolve,reject)=>{server.once('error',reject);server.listen({host:'127.0.0.1',port:19439,exclusive:true},()=>{serverListening=true;resolve();});}),'SERVER_LISTEN');
  browserLaunch=chromium.launch({executablePath:dependencies[4].path,headless:true,timeout:Math.max(1,deadline-Date.now()),args:['--disable-background-networking','--disable-component-update','--no-proxy-server']}).then(value=>{browser=value;browser.once('disconnected',()=>{browserDisconnected=true;});return value;});
  await bounded(browserLaunch,'BROWSER_LAUNCH');
  for(const routeEnabled of [false,true]){
   need(!context&&browser.contexts().length===0,'CONTEXT');
   context=await bounded(browser.newContext({viewport:{width:1280,height:720},locale:'zh-CN',serviceWorkers:'block',acceptDownloads:false}),'CONTEXT_CREATE');contextsCreated++;peakContexts=Math.max(peakContexts,browser.contexts().length);need(peakContexts===1,'CONTEXT');
   let contextClosed=false;context.once('close',()=>{contextClosed=true;if(active)active.contextClosed=true;});
   const page=await bounded(context.newPage(),'PAGE_CREATE');const frame=page.mainFrame();
   const arm={arm:routeEnabled?'B_NATIVE_SHAPE_ROUTE':'A_NO_ROUTE',routeInstalled:false,routeCallbacks:0,heldRouteMatches:0,serverHeldCount:0,serverReceived:false,prepared200:false,capturedSameObject:false,contextClosed:false,reloadStarted:false,samePageReload:false,releaseRequested:false,serverResponseFinished:false,clientNaturallyClosed:false,cleaning:false,pageCaptureCount:0,contextCaptureCount:0,pageTerminalCount:0,contextTerminalCount:0,pageTerminal:'NONE',contextTerminal:'NONE',redirectObserved:false,events:[],serverReady:signal(),captureReady:signal(),terminalReady:signal()};active=arm;let pageRequest,contextRequest;
   arm.record=event=>{if(arm.events.length>=48){latch('EVENTS','GUARD');return;}arm.events.push({seq:arm.events.length+1,event});};
   const capture=(side,request)=>{try{
    const u=new URL(request.url());need(u.origin===origin&&['/','/held','/favicon.ico'].includes(u.pathname)&&!u.search&&!u.hash&&!u.username&&!u.password,'SCOPE');
    if(request.url()!==held)return;
    need(request.method()==='GET'&&request.frame()===frame&&request.frame().page()===page&&['fetch','xhr'].includes(request.resourceType())&&!request.redirectedFrom()&&!request.redirectedTo(),'REQUEST');
    if(side==='PAGE'){arm.pageCaptureCount++;need(arm.pageCaptureCount===1,'REQUEST');pageRequest=request;}else{arm.contextCaptureCount++;need(arm.contextCaptureCount===1,'REQUEST');contextRequest=request;}
    arm.record(side+'_CAPTURE');if(pageRequest&&contextRequest){need(pageRequest===contextRequest,'REQUEST');arm.capturedSameObject=true;arm.captureReady.resolve();}
   }catch(e){latch('CAPTURE',classify(e));}};
   const terminal=(side,kind,request)=>{try{
    if(arm.cleaning)return;
    if(request!==(side==='PAGE'?pageRequest:contextRequest))return;
    const redirected=!!request.redirectedFrom()||!!request.redirectedTo();arm.redirectObserved||=redirected;
    const value=kind==='FINISHED'?'FINISHED':request.failure()?.errorText==='net::ERR_ABORTED'?'ERR_ABORTED':'OTHER';
    const count=side==='PAGE'?'pageTerminalCount':'contextTerminalCount',key=side==='PAGE'?'pageTerminal':'contextTerminal';arm[count]++;need(arm[count]===1,'REQUEST');arm[key]=value;arm.record(side+'_'+value);
    if(arm.pageTerminal!=='NONE'&&arm.contextTerminal!=='NONE')arm.terminalReady.resolve();
   }catch(e){latch('TERMINAL_LISTENER',classify(e));}};
   // Both arms subscribe to the identical Page+Context event set before navigation/capture.
   page.on('request',request=>capture('PAGE',request));context.on('request',request=>capture('CONTEXT',request));
   page.on('requestfinished',request=>terminal('PAGE','FINISHED',request));context.on('requestfinished',request=>terminal('CONTEXT','FINISHED',request));
   page.on('requestfailed',request=>terminal('PAGE','FAILED',request));context.on('requestfailed',request=>terminal('CONTEXT','FAILED',request));
   page.on('framenavigated',observed=>{if(observed===frame&&arm.reloadStarted)arm.record('MAIN_FRAME_NAVIGATED');});
   if(routeEnabled){
    const exact=url=>{const u=new URL(url);return u.origin===origin&&!u.search&&['/api/system/account-sets','/api/system/account-sets/current'].includes(u.pathname);};
    await bounded(page.route(url=>{const match=exact(url.href);if(url.href===held&&match)arm.heldRouteMatches++;return match;},async(route,request)=>{arm.routeCallbacks++;if(request.method()!=='POST'){await route.continue();return;}await route.continue();}),'ROUTE_INSTALL');arm.routeInstalled=true;
   }
   await bounded(page.goto(origin+'/',{waitUntil:'domcontentloaded',timeout:Math.max(1,deadline-Date.now())}),'NAVIGATE');
   await bounded(page.evaluate(()=>{void fetch('/held',{cache:'no-store',credentials:'omit'}).catch(()=>{});}),'FETCH_START');
   await bounded(Promise.all([arm.serverReady.promise,arm.captureReady.promise]),'CAPTURE');
   arm.reloadStarted=true;arm.record('RELOAD_STARTED');await bounded(page.reload({waitUntil:'domcontentloaded',timeout:Math.max(1,deadline-Date.now())}),'RELOAD');
   arm.samePageReload=page.mainFrame()===frame&&page.context()===context&&context.pages().length===1&&context.pages()[0]===page;need(arm.samePageReload,'REQUEST');arm.record('RELOAD_FINISHED');
   arm.releaseRequested=true;arm.record('RELEASE_REQUESTED');if(!arm.response.destroyed&&!arm.response.writableEnded){arm.response.writeHead(200,{'content-type':'application/json','cache-control':'no-store'});arm.response.end(payload);}
   let timer;try{await bounded(Promise.race([arm.terminalReady.promise,new Promise(resolve=>{timer=setTimeout(resolve,TERMINAL_MS);})]),'TERMINAL_WAIT');}finally{clearTimeout(timer);}
   need(arm.pageCaptureCount===1&&arm.contextCaptureCount===1&&pageRequest===contextRequest&&arm.serverHeldCount===1&&arm.heldRouteMatches===0&&arm.routeCallbacks===0,'REQUEST');
   arm.cleaning=true;await bounded(context.close(),'CONTEXT_CLOSE');need(contextClosed&&browser.contexts().length===0,'CONTEXT');contextsClosed++;context=null;
   arms.push(projectArm(arm));active=null;
  }
 }catch(e){latch(stage,classify(e));}
 finally{
  const cleanupEnd=Date.now()+CLEANUP_MS;
  const clean=async(at,operation)=>{let timer;try{const work=Promise.resolve().then(operation).then(()=>({ok:true}),error=>({error}));const left=cleanupEnd-Date.now();need(left>0,'TIMEOUT');const row=await Promise.race([work,new Promise(resolve=>{timer=setTimeout(()=>resolve({timeout:true}),left);})]);if(row.timeout)throw refuse('TIMEOUT');if(row.error)throw row.error;}catch(e){cleanupErrors.push({stage:at,type:classify(e)});}finally{clearTimeout(timer);}};
  if(active)active.cleaning=true;
  if(context)await clean('CONTEXT_CLOSE',async()=>{await context.close();contextsClosed++;context=null;});
  if(browserLaunch&&!browser)await clean('BROWSER_LAUNCH_DRAIN',async()=>{await browserLaunch;});
  if(browser)await clean('BROWSER_CLOSE',async()=>{await browser.close();need(!browser.isConnected()&&browserDisconnected,'CONTEXT');});
  for(const socket of sockets)socket.destroy();
  if(server)await clean('SERVER_CLOSE',async()=>{await new Promise((resolve,reject)=>server.close(error=>error&&error.code!=='ERR_SERVER_NOT_RUNNING'?reject(error):resolve()));need(!server.listening,'IO');serverClosed=true;});else serverClosed=true;
  await clean('SOCKET_CLOSE',async()=>{await Promise.all(socketClosures);need(sockets.size===0&&socketAccepted===socketClosed,'IO');});
  for(const[name,handler]of handlers)process.off(name,handler);
 }
 const closure={contextsCreated,contextsClosed,peakContexts,browserDisconnected:browser?browserDisconnected:null,browserClosed:browser?!browser.isConnected():!browserLaunch,serverClosed,socketAccepted,socketClosed,socketsRemaining:sockets.size,cleanupErrors};
 const complete=!firstFailure&&arms.length===2&&cleanupErrors.length===0&&contextsCreated===2&&contextsClosed===2&&peakContexts===1&&closure.browserClosed&&serverClosed&&sockets.size===0;
 return {kind:'A119_SYNTHETIC_TERMINAL_PROTOCOL',recordComplete:complete,firstFailure,arms,partialArm:active?projectArm(active):null,closure,PageAndContextSubscriptionsIdentical:true,ERPBusinessAccepted:false,productFirstCauseProven:false,originalR6ParamsPageInferred:false,processGroupAndStdioProof:'ROOT_OUTER_REQUIRED',nativeCFT0Proof:'ROOT_POSTFLIGHT_REQUIRED'};
}
try{const result=await main();console.log(JSON.stringify(result));if(!result.recordComplete)process.exitCode=1;}
catch{console.log(JSON.stringify({kind:'A119_SYNTHETIC_TERMINAL_PROTOCOL',recordComplete:false,firstFailure:{stage:'TOPLEVEL',type:'OTHER'},rawErrorExported:false}));process.exitCode=1;}
