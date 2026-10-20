import assert from 'node:assert/strict';
import http from 'node:http';
import {createHash,randomBytes} from 'node:crypto';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
import {openSync,readSync,closeSync,lstatSync,fstatSync,realpathSync,constants} from 'node:fs';

// Synthetic original-PW-connection observation, not an ERP or terminal acceptance gate.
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
    "path": "/Users/linzhenyue/Documents/Codex/2026-10-05/task/a222-mac-validation-20261008/project/node_modules/playwright-core/lib/coreBundle.js",
    "sha256": "9393fa79e1c67c74edc26b610d65a4f7ed73d345a762465cc88340a33a2454ac",
    "bytes": 3425603
  },
  {
    "path": "/Users/linzhenyue/Documents/Codex/2026-10-05/task/a222-mac-validation-20261008/project/node_modules/playwright-core/lib/utilsBundle.js",
    "sha256": "580f571bf063e2256b51b3946a035bc452fc0e22808d5547b198baea39923a32",
    "bytes": 3239355
  },
  {
    "path": "/Users/linzhenyue/Library/Caches/ms-playwright/chromium-1234/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing",
    "sha256": "a596b1cfc6353e987fcec8d71a23a28cd6a9e7a6b4e20b908e4c4fcffe51158e",
    "bytes": 52112
  }
];
const ORIGIN='http://127.0.0.1:19440',DIAG_MS=25000,CLOSE_MS=5000,TERMINAL_MS=15000,PROTOCOL_CAP=2*1024*1024;
const ownedErrors=new WeakMap();
const error=type=>{const e=new Error('A119_WIRE_DIAGNOSTIC_REFUSED');ownedErrors.set(e,type);return e;};
const need=(condition,type='GUARD')=>{if(!condition)throw error(type);};
const kind=e=>ownedErrors.get(e)??(e instanceof assert.AssertionError?'GUARD':e instanceof SyntaxError?'PARSE':e?.name==='TimeoutError'?'TIMEOUT':'OTHER');
const deferred=()=>{let resolve;const promise=new Promise(done=>{resolve=done;});return {promise,resolve};};
function verify(row){
 need(realpathSync(row.path)===row.path,'SOURCE');const before=lstatSync(row.path,{bigint:true});need(before.isFile()&&!before.isSymbolicLink()&&before.size===BigInt(row.bytes)&&row.bytes<=16*1024*1024,'SOURCE');
 const fd=openSync(row.path,constants.O_RDONLY|constants.O_NOFOLLOW);const hash=createHash('sha256');let count=0;
 try{const inside=fstatSync(fd,{bigint:true});for(const k of ['dev','ino','size','mtimeNs','ctimeNs'])need(inside[k]===before[k],'SOURCE');const bytes=Buffer.alloc(65536);for(;;){const n=readSync(fd,bytes,0,bytes.length,null);if(!n)break;count+=n;need(count<=row.bytes,'SOURCE');hash.update(bytes.subarray(0,n));}const after=fstatSync(fd,{bigint:true});for(const k of ['dev','ino','size','mtimeNs','ctimeNs'])need(after[k]===before[k],'SOURCE');}finally{closeSync(fd);}
 const after=lstatSync(row.path,{bigint:true});for(const k of ['dev','ino','size','mtimeNs','ctimeNs'])need(after[k]===before[k],'SOURCE');need(count===row.bytes&&hash.digest('hex')===row.sha256,'SOURCE');
}
async function main(){
 let stage='SOURCE_VERIFY',firstFailure=null,debug,previousDebug,browser,browserLaunch,context,page,server,observerFrozen=false;
 let traceSession,traceStarted=false,traceEnded=false,traceDetached=false,traceStreamClosed=false,traceStream,traceDone,traceLoss=null,traceBytes=0,traceEventCount=0,traceBufferExceeded=false,traceBinding=false,traceFinish='NONE',traceMatches=0,traceSendMatches=0;const TRACE_CAP=2*1024*1024;
 let contextClosed=false,browserDisconnected=false,serverClosed=false,debugHookInstalled=false,debugInstanceProven=false,contextsCreated=0,socketAccepted=0,socketClosed=0;
 const cleanupErrors=[],sockets=new Set(),socketClosures=[],events=[];let sequence=0;
 const stop=deferred(),rawReady=deferred(),rawCapture=deferred(),pwCapture=deferred(),serverReady=deferred(),terminals=deferred();
 const record=event=>{if(observerFrozen)return;if(events.length>=64){unknown('EVENTS','GUARD');return;}events.push({seq:++sequence,event});};
 const unknown=(at,type)=>{firstFailure??={stage:at,type};stop.resolve();};
 const nonce=randomBytes(16).toString('hex'),documentUrl=ORIGIN+'/document/'+nonce,heldUrl=ORIGIN+'/held/'+nonce;
 const state={protocolMessages:0,protocolBytesAccepted:0,protocolCapExceeded:false,protocolParseAmbiguous:false,contextCreates:0,targetCreates:0,pageAttachments:0,networkEnableAcks:0,frameTreeAcks:0,frameNavigations:0,fetchIssued:0,rawCandidates:0,pageCandidates:0,contextCandidates:0,serverGets:0,rawTerminal:'NONE',pageTerminal:'NONE',contextTerminal:'NONE',rawTerminalCount:0,pageTerminalCount:0,contextTerminalCount:0,rawCancelled:null,bindingSealed:false,targetDetached:false,redirectObserved:false,serverReceived:false,serverPrepared200:false,reloadCompleted:false,releaseRequested:false,responseFinished:false,clientNaturallyClosed:false};
 let deadline=0,contextId,targetId,sessionId,frameId,rawRequestId,pageRequest,contextRequest,pageFrame,serverResponse,pageCreationArmed=false,fetchArmed=false,reloadStarted=false;
 const pending=new Map(),attachments=new Map(),setup=new Map();
 const remember=(id,row)=>{need(Number.isSafeInteger(id)&&id>0&&!pending.has(id),'PARSE');pending.set(id,row);};
 const scalar=x=>typeof x==='string'&&x.length>0&&x.length<=256;
 const rawBinding=()=>state.contextCreates===1&&state.targetCreates===1&&scalar(contextId)&&scalar(targetId)&&scalar(sessionId)&&scalar(frameId)&&state.pageAttachments===1&&state.networkEnableAcks===1&&state.frameTreeAcks===1;
 const pairTarget=()=>{
  if(!targetId)return;
  const matches=[...attachments].filter(([,v])=>v.targetId===targetId&&v.contextId===contextId);
  need(matches.length<=1,'MAPPING_AMBIGUOUS');if(!matches.length)return;
  const [sid]=matches[0];need(!sessionId||sessionId===sid,'MAPPING_AMBIGUOUS');sessionId=sid;
  const row=setup.get(sid);if(row){state.networkEnableAcks=row.network;state.frameTreeAcks=row.tree;if(row.frame){need(!frameId||frameId===row.frame,'MAPPING_AMBIGUOUS');frameId=row.frame;}}
  if(rawBinding())rawReady.resolve();
 };
 const checkTerminals=()=>{if(state.rawTerminal!=='NONE'&&state.pageTerminal!=='NONE'&&state.contextTerminal!=='NONE')terminals.resolve();};
 function onProtocol(direction,message){
  need(message&&typeof message==='object'&&!Array.isArray(message),'PARSE');const method=message.method,params=message.params??{};
  if(direction==='SEND'){
   if(method==='Target.createBrowserContext'){need(!contextId&&state.contextCreates===0,'MAPPING_AMBIGUOUS');state.contextCreates++;remember(message.id,{kind:'CONTEXT'});}
   else if(method==='Target.createTarget'){need(pageCreationArmed&&state.targetCreates===0&&params.url==='about:blank'&&params.browserContextId===contextId,'MAPPING_AMBIGUOUS');state.targetCreates++;remember(message.id,{kind:'TARGET'});}
   else if(attachments.has(message.sessionId)&&(method==='Network.enable'||method==='Page.getFrameTree'))remember(message.id,{kind:method==='Network.enable'?'NETWORK':'TREE',session:message.sessionId});
   need(pending.size<=16,'MAPPING_AMBIGUOUS');return;
  }
  if(Object.hasOwn(message,'id')&&pending.has(message.id)){
   const row=pending.get(message.id);pending.delete(message.id);need(!message.error&&message.result&&typeof message.result==='object','MAPPING_AMBIGUOUS');const result=message.result;
   if(row.kind==='CONTEXT'){need(scalar(result.browserContextId),'MAPPING_AMBIGUOUS');contextId=result.browserContextId;}
   if(row.kind==='TARGET'){need(scalar(result.targetId),'MAPPING_AMBIGUOUS');targetId=result.targetId;}
   if(row.kind==='NETWORK'||row.kind==='TREE'){
    const entry=setup.get(row.session)??{network:0,tree:0};
    if(row.kind==='NETWORK')entry.network++;
    else{entry.tree++;need(scalar(result.frameTree?.frame?.id)&&!result.frameTree.frame.parentId,'MAPPING_AMBIGUOUS');entry.frame=result.frameTree.frame.id;}
    need(entry.network<=1&&entry.tree<=1,'MAPPING_AMBIGUOUS');setup.set(row.session,entry);
   }pairTarget();return;
  }
  if(method==='Target.attachedToTarget'&&params.targetInfo?.type==='page'&&scalar(contextId)&&params.targetInfo.browserContextId===contextId){
   need(scalar(params.sessionId)&&scalar(params.targetInfo.targetId)&&!attachments.has(params.sessionId),'MAPPING_AMBIGUOUS');state.pageAttachments++;need(state.pageAttachments===1,'MAPPING_AMBIGUOUS');attachments.set(params.sessionId,{targetId:params.targetInfo.targetId,contextId});pairTarget();record('RAW_MAIN_TARGET');return;
  }
  if((method==='Target.detachedFromTarget'&&((scalar(sessionId)&&params.sessionId===sessionId)||(scalar(targetId)&&params.targetId===targetId)))||(method==='Target.targetDestroyed'&&params.targetId===targetId)){state.targetDetached=true;unknown('RAW_TARGET','DETACHED');return;}
  if(method==='Page.frameNavigated'&&message.sessionId===sessionId&&!params.frame?.parentId){
   if(!frameId&&params.frame?.url==='about:blank')return;
   need(scalar(params.frame?.id)&&params.frame.id===frameId,'MAPPING_AMBIGUOUS');if(params.frame.url===documentUrl){state.frameNavigations++;need(state.frameNavigations<=2,'MAPPING_AMBIGUOUS');record(reloadStarted?'RAW_FRAME_RELOAD':'RAW_FRAME_DOCUMENT');}return;
  }
  if(method==='Page.frameDetached'&&message.sessionId===sessionId&&params.frameId===frameId){unknown('RAW_FRAME','DETACHED');return;}
  if(method==='Network.requestWillBeSent'&&params.request?.url===heldUrl){
   state.rawCandidates++;need(fetchArmed&&rawBinding()&&message.sessionId===sessionId&&state.rawCandidates===1&&!state.bindingSealed,'MAPPING_AMBIGUOUS');
   need(params.frameId===frameId&&params.type==='Fetch'&&params.request.method==='GET'&&params.documentURL===documentUrl&&!params.redirectResponse&&!params.request.hasPostData&&scalar(params.requestId),'REQUEST');
   rawRequestId=params.requestId;record('RAW_CAPTURE');rawCapture.resolve();return;
  }
  if((method==='Network.loadingFinished'||method==='Network.loadingFailed')&&rawRequestId&&params.requestId===rawRequestId){
   need(message.sessionId===sessionId,'MAPPING_AMBIGUOUS');state.rawTerminalCount++;need(state.rawTerminalCount===1,'MAPPING_AMBIGUOUS');
   state.rawTerminal=method==='Network.loadingFinished'?'FINISHED':params.errorText==='net::ERR_ABORTED'?'ERR_ABORTED':'OTHER';state.rawCancelled=method==='Network.loadingFailed'&&typeof params.canceled==='boolean'?params.canceled:null;record('RAW_'+state.rawTerminal);checkTerminals();
  }
 }
 function protocolSink(...args){
  if(observerFrozen)return;
  try{
   need(this?.namespace==='pw:protocol'&&args.length===1&&typeof args[0]==='string','PARSE');const text=args[0],size=Buffer.byteLength(text);
   if(size>PROTOCOL_CAP-state.protocolBytesAccepted){state.protocolCapExceeded=true;unknown('PROTOCOL_CAP','BYTE_CAP');observerFrozen=true;return;}
   state.protocolBytesAccepted+=size;state.protocolMessages++;
   const match=/^pw:protocol (SEND ► |◀ RECV )(\{[\s\S]*\})$/.exec(text);need(match,'PARSE');
   onProtocol(match[1]==='SEND ► '?'SEND':'RECV',JSON.parse(match[2]));
  }catch(e){state.protocolParseAmbiguous||=kind(e)==='PARSE'||e instanceof SyntaxError;unknown('PROTOCOL_OBSERVER',kind(e));observerFrozen=true;}
 }
 const handlers=new Map(['SIGINT','SIGTERM','SIGHUP'].map(name=>[name,()=>{if(observerFrozen)cleanupErrors.push({stage:'SIGNAL',type:'CANCELLED'});else unknown('SIGNAL','CANCELLED');}]));for(const[name,handler]of handlers)process.on(name,handler);
 const bounded=async(promise,at)=>{stage=at;const observed=Promise.resolve(promise).then(value=>({value}),failure=>({failure}));let timer;try{const left=deadline-Date.now();need(left>0,'TIMEOUT');const row=await Promise.race([observed,stop.promise.then(()=>({stopped:true})),new Promise(resolve=>{timer=setTimeout(()=>resolve({timeout:true}),left);})]);if(row.stopped)throw error(firstFailure?.type??'OTHER');if(row.timeout)throw error('TIMEOUT');if(row.failure)throw row.failure;return row.value;}finally{clearTimeout(timer);}};
 try{
  need(process.argv.length===2&&process.execPath===dependencies[0].path,'SOURCE');for(const dep of dependencies)verify(dep);need(!process.env.DEBUG_FILE&&!process.env.MAX_LOG_LENGTH,'SOURCE');
  stage='DEBUG_HOOK';const require=createRequire(import.meta.url),coreRequire=createRequire(dependencies[2].path),utils=require(dependencies[3].path);need(coreRequire.resolve('./utilsBundle')===dependencies[3].path&&coreRequire('./utilsBundle')===utils,'SOURCE');
  debug=utils.debug;need(typeof debug==='function'&&typeof debug.enable==='function'&&typeof debug.log==='function'&&debug.inspectOpts&&typeof debug.useColors==='function','SOURCE');
  previousDebug={log:debug.log,useColors:debug.useColors,hideDate:debug.inspectOpts.hideDate,namespaces:debug.disable()};debug.log=protocolSink;debug.useColors=()=>false;debug.inspectOpts.hideDate=true;debug.enable('pw:protocol');debugHookInstalled=true;
  need(!require.cache[dependencies[2].path],'SOURCE');
  stage='IMPORT';const {chromium}=await import(pathToFileURL(dependencies[1].path).href);need(coreRequire('./utilsBundle').debug===debug&&debug.log===protocolSink,'SOURCE');debugInstanceProven=true;
  deadline=Date.now()+DIAG_MS;
  server=http.createServer((req,res)=>{res.on('error',()=>{if(observerFrozen)cleanupErrors.push({stage:'SERVER_RESPONSE',type:'IO'});else unknown('SERVER_RESPONSE','IO');});try{
   need(req.socket.remoteAddress==='127.0.0.1'&&req.headers.host==='127.0.0.1:19440'&&req.method==='GET'&&!req.headers.cookie&&!req.headers.authorization,'SCOPE');
   if(req.url===new URL(documentUrl).pathname||req.url==='/favicon.ico'){res.writeHead(req.url==='/favicon.ico'?204:200,{'content-type':'text/html; charset=utf-8','cache-control':'no-store'});res.end(req.url==='/favicon.ico'?undefined:'<!doctype html><title>A119_WIRE_SYNTHETIC</title>');return;}
   need(req.url===new URL(heldUrl).pathname&&fetchArmed&&!observerFrozen,'SCOPE');state.serverGets++;need(state.serverGets===1,'MAPPING_AMBIGUOUS');serverResponse=res;state.serverReceived=true;state.serverPrepared200=true;record('SERVER_HELD');
   res.once('finish',()=>{if(!observerFrozen){state.responseFinished=true;record('SERVER_FINISHED');}});res.once('close',()=>{if(!observerFrozen&&!res.writableFinished){state.clientNaturallyClosed=true;record('SERVER_CLIENT_CLOSE');}});serverReady.resolve();
  }catch(e){unknown('SERVER_REQUEST',kind(e));res.destroy();}});
  server.on('connection',socket=>{socketAccepted++;if(socketAccepted>32){unknown('SERVER_CONNECTION','SCOPE');socket.destroy();return;}sockets.add(socket);const done=deferred();socketClosures.push(done.promise);socket.once('close',()=>{sockets.delete(socket);socketClosed++;done.resolve();});socket.on('error',()=>{});});server.on('error',()=>{if(observerFrozen)cleanupErrors.push({stage:'SERVER_CLOSE',type:'IO'});else unknown('SERVER_START','IO');});
  await bounded(new Promise((resolve,reject)=>{server.once('error',reject);server.listen({host:'127.0.0.1',port:19440,exclusive:true},resolve);}),'SERVER_START');
  browserLaunch=chromium.launch({executablePath:dependencies[4].path,headless:false,timeout:Math.max(1,deadline-Date.now()),args:['--disable-background-networking','--disable-component-update','--no-proxy-server']}).then(value=>{browser=value;browser.once('disconnected',()=>{browserDisconnected=true;if(!observerFrozen)unknown('BROWSER','DETACHED');});return value;});await bounded(browserLaunch,'BROWSER_LAUNCH');
  traceSession=await bounded(browser.newBrowserCDPSession(),'TRACE_SESSION');traceDone=deferred();
  traceSession.on('Tracing.tracingComplete',e=>{traceStream=e.stream;traceLoss=e.dataLossOccurred;traceDone.resolve();});
  traceSession.on('Tracing.bufferUsage',e=>{if(typeof e.percentFull==='number'&&e.percentFull>=0.99){traceBufferExceeded=true;unknown('TRACE_BUFFER','BYTE_CAP');}});
  await bounded(traceSession.send('Tracing.start',{categories:'devtools.timeline',transferMode:'ReturnAsStream',streamFormat:'json',streamCompression:'none',bufferUsageReportingInterval:250}),'TRACE_START');traceStarted=true;
  context=await bounded(browser.newContext({viewport:{width:1280,height:720},locale:'zh-CN',serviceWorkers:'block',acceptDownloads:false}),'CONTEXT_CREATE');contextsCreated++;context.once('close',()=>{contextClosed=true;if(!observerFrozen)unknown('CONTEXT','DETACHED');});
  pageCreationArmed=true;page=await bounded(context.newPage(),'PAGE_CREATE');pageFrame=page.mainFrame();page.once('close',()=>{if(!observerFrozen)unknown('PAGE','DETACHED');});need(context.pages().length===1&&context.pages()[0]===page,'MAPPING_AMBIGUOUS');
  const capture=(side,request)=>{if(observerFrozen)return;try{
   need([documentUrl,heldUrl,ORIGIN+'/favicon.ico'].includes(request.url()),'SCOPE');if(request.url()!==heldUrl)return;
   need(fetchArmed&&request.method()==='GET'&&request.resourceType()==='fetch'&&!request.isNavigationRequest()&&request.frame()===pageFrame&&request.frame().page()===page&&!request.redirectedFrom()&&!request.redirectedTo(),'REQUEST');
   if(side==='PAGE'){state.pageCandidates++;need(state.pageCandidates===1&&!state.bindingSealed,'MAPPING_AMBIGUOUS');pageRequest=request;}else{state.contextCandidates++;need(state.contextCandidates===1&&!state.bindingSealed,'MAPPING_AMBIGUOUS');contextRequest=request;}
   record(side+'_CAPTURE');if(pageRequest&&contextRequest){need(pageRequest===contextRequest,'MAPPING_AMBIGUOUS');pwCapture.resolve();}
  }catch(e){unknown('PW_CAPTURE',kind(e));}};
  const terminal=(side,which,request)=>{if(observerFrozen||request!==(side==='PAGE'?pageRequest:contextRequest))return;try{
   if(request.redirectedFrom()||request.redirectedTo()){state.redirectObserved=true;throw error('REQUEST');}
   const key=side==='PAGE'?'pageTerminal':'contextTerminal',count=side==='PAGE'?'pageTerminalCount':'contextTerminalCount';state[count]++;need(state[count]===1,'MAPPING_AMBIGUOUS');state[key]=which==='FINISHED'?'FINISHED':request.failure()?.errorText==='net::ERR_ABORTED'?'ERR_ABORTED':'OTHER';record(side+'_'+state[key]);checkTerminals();
  }catch(e){unknown('PW_TERMINAL',kind(e));}};
  page.on('request',r=>capture('PAGE',r));context.on('request',r=>capture('CONTEXT',r));page.on('requestfinished',r=>terminal('PAGE','FINISHED',r));context.on('requestfinished',r=>terminal('CONTEXT','FINISHED',r));page.on('requestfailed',r=>terminal('PAGE','FAILED',r));context.on('requestfailed',r=>terminal('CONTEXT','FAILED',r));
  await bounded(rawReady.promise,'PW_MAIN_BIND');need(rawBinding(),'MAPPING_AMBIGUOUS');
  await bounded(page.goto(documentUrl,{waitUntil:'domcontentloaded',timeout:Math.max(1,deadline-Date.now())}),'NAVIGATE');need(state.frameNavigations===1,'MAPPING_AMBIGUOUS');
  fetchArmed=true;state.fetchIssued++;need(state.fetchIssued===1,'REQUEST');await bounded(page.evaluate(url=>{void fetch(url,{cache:'no-store',credentials:'omit'}).catch(()=>{});},heldUrl),'FETCH_START');
  await bounded(Promise.all([rawCapture.promise,pwCapture.promise,serverReady.promise]),'CAPTURE');need(rawBinding()&&state.rawCandidates===1&&state.pageCandidates===1&&state.contextCandidates===1&&state.serverGets===1&&pageRequest===contextRequest,'MAPPING_AMBIGUOUS');state.bindingSealed=true;record('BINDING_SEALED');
  reloadStarted=true;record('RELOAD_STARTED');await bounded(page.reload({waitUntil:'domcontentloaded',timeout:Math.max(1,deadline-Date.now())}),'RELOAD');need(page.mainFrame()===pageFrame&&context.pages().length===1&&context.pages()[0]===page&&state.frameNavigations===2,'MAPPING_AMBIGUOUS');state.reloadCompleted=true;record('RELOAD_FINISHED');
  state.releaseRequested=true;record('RELEASE_REQUESTED');if(!serverResponse.destroyed&&!serverResponse.writableEnded){serverResponse.writeHead(200,{'content-type':'application/json','cache-control':'no-store'});serverResponse.end('{"syntheticHeld":true}');}
  let timer;try{await bounded(Promise.race([terminals.promise,new Promise(resolve=>{timer=setTimeout(resolve,TERMINAL_MS);})]),'TERMINAL_WAIT');}finally{clearTimeout(timer);}
  await bounded(traceSession.send('Tracing.end'),'TRACE_END');await bounded(traceDone.promise,'TRACE_COMPLETE');traceEnded=true;
  need(typeof traceStream==='string'&&traceStream.length>0&&traceLoss===false&&!traceBufferExceeded,'TRACE_LOSS');
  // The original protocol observer remains live through trace completion, then
  // freezes before stream IO and cleanup. Trace is not used as a no-event proof.
  observerFrozen=true;const chunks=[];let eof=false;
  while(!eof){const remaining=TRACE_CAP-traceBytes;need(remaining>0,'BYTE_CAP');const requested=Math.min(65536,remaining);const q=await bounded(traceSession.send('IO.read',{handle:traceStream,size:requested}),'TRACE_READ');need(typeof q.data==='string'&&typeof q.eof==='boolean'&&(q.base64Encoded===undefined||typeof q.base64Encoded==='boolean'),'PARSE');need(q.base64Encoded?q.data.length<=4*Math.ceil(requested/3):Buffer.byteLength(q.data,'utf8')<=requested,'BYTE_CAP');const b=Buffer.from(q.data,q.base64Encoded?'base64':'utf8');need(b.length<=requested&&b.length<=remaining,'BYTE_CAP');traceBytes+=b.length;chunks.push(b);eof=q.eof;}
  await bounded(traceSession.send('IO.close',{handle:traceStream}),'TRACE_STREAM_CLOSE');traceStreamClosed=true;
  const raw=Buffer.concat(chunks),text=new TextDecoder('utf-8',{fatal:true}).decode(raw),trace=JSON.parse(text);raw.fill(0);chunks.forEach(b=>b.fill(0));need(Array.isArray(trace.traceEvents)&&trace.traceEvents.length<=50000,'PARSE');traceEventCount=trace.traceEvents.length;
  const sends=trace.traceEvents.filter(e=>e.name==='ResourceSendRequest'&&e.args?.data?.url===heldUrl);traceSendMatches=sends.length;need(sends.length===1,'TRACE_BINDING');const sent=sends[0],d=sent.args.data;
  need(d.requestId===rawRequestId&&d.frame===frameId&&d.requestMethod==='GET'&&Number.isSafeInteger(sent.pid)&&sent.pid>0&&Number.isFinite(sent.ts),'TRACE_BINDING');traceBinding=true;
  const finishes=trace.traceEvents.filter(e=>e.name==='ResourceFinish'&&e.args?.data?.requestId===rawRequestId);traceMatches=finishes.length;need(finishes.length<=1,'TRACE_BINDING');
  if(finishes.length){const f=finishes[0],v=f.args.data;need(f.pid===sent.pid&&Number.isFinite(f.ts)&&f.ts>=sent.ts&&typeof v.didFail==='boolean','TRACE_BINDING');traceFinish=v.didFail?'INTERNAL_FAILURE_WITHOUT_ABORT_CODE':'INTERNAL_NONMULTIPART_FINISHED';}
  await bounded(traceSession.detach(),'TRACE_SESSION_DETACH');traceDetached=true;
 }catch(e){unknown(stage,kind(e));}
 finally{
  observerFrozen=true;const end=Date.now()+CLOSE_MS;
  const clean=async(at,operation)=>{let timer;try{const observed=Promise.resolve().then(operation).then(()=>({ok:true}),failure=>({failure}));const left=end-Date.now();need(left>0,'TIMEOUT');const row=await Promise.race([observed,new Promise(resolve=>{timer=setTimeout(()=>resolve({timeout:true}),left);})]);if(row.timeout)throw error('TIMEOUT');if(row.failure)throw row.failure;}catch(e){cleanupErrors.push({stage:at,type:kind(e)});}finally{clearTimeout(timer);}};
  if(traceSession&&!traceDetached){await clean('TRACE_FALLBACK_CLOSE',async()=>{if(traceStarted&&!traceEnded){await traceSession.send('Tracing.end');await traceDone.promise;traceEnded=true;}if(traceStream&&!traceStreamClosed){await traceSession.send('IO.close',{handle:traceStream});traceStreamClosed=true;}await traceSession.detach();traceDetached=true;});}
  if(context)await clean('CONTEXT_CLOSE',async()=>{await context.close();need(contextClosed,'GUARD');});
  if(browserLaunch&&!browser)await clean('BROWSER_LAUNCH_DRAIN',async()=>{await browserLaunch;});
  if(browser)await clean('BROWSER_CLOSE',async()=>{await browser.close();need(browserDisconnected&&!browser.isConnected(),'GUARD');});
  for(const socket of sockets)socket.destroy();if(server)await clean('SERVER_CLOSE',async()=>{await new Promise((resolve,reject)=>server.close(e=>e&&e.code!=='ERR_SERVER_NOT_RUNNING'?reject(e):resolve()));need(!server.listening,'IO');serverClosed=true;});else serverClosed=true;
  await clean('SOCKET_CLOSE',async()=>{await Promise.all(socketClosures);need(sockets.size===0&&socketAccepted===socketClosed,'IO');});
  if(debugHookInstalled){debug.disable();debug.log=previousDebug.log;debug.useColors=previousDebug.useColors;if(previousDebug.hideDate===undefined)delete debug.inspectOpts.hideDate;else debug.inspectOpts.hideDate=previousDebug.hideDate;debug.enable(previousDebug.namespaces||'');}
  for(const[name,handler]of handlers)process.off(name,handler);
 }
 const bound=rawBinding()&&state.fetchIssued===1&&state.rawCandidates===1&&state.pageCandidates===1&&state.contextCandidates===1&&state.serverGets===1&&pageRequest===contextRequest&&state.bindingSealed&&state.reloadCompleted&&!state.targetDetached&&!state.redirectObserved;
 const closed=(!context||contextClosed)&&(!browser||browserDisconnected)&&serverClosed&&sockets.size===0&&cleanupErrors.length===0;
 let comparison='UNKNOWN';if(bound&&!firstFailure&&closed){if(state.rawTerminal==='NONE')comparison=state.pageTerminal==='NONE'&&state.contextTerminal==='NONE'?'NEITHER_TERMINAL_OBSERVED':'PW_TERMINAL_RAW_NONE';else comparison=state.pageTerminal==='NONE'&&state.contextTerminal==='NONE'?'RAW_TERMINAL_PW_NONE':state.pageTerminal!=='NONE'&&state.contextTerminal!=='NONE'?'RAW_AND_PW_TERMINAL':'RAW_AND_PARTIAL_PW_TERMINAL';}
 return {kind:'A119_ORIGINAL_PW_WIRE_TRACE_DIAGNOSTIC',status:bound&&!firstFailure&&closed&&state.rawTerminal!=='NONE'?'OBSERVED':'UNKNOWN',firstFailure,comparison,sdkDispatchDifferenceSupported:comparison==='RAW_TERMINAL_PW_NONE',strictControlledBinding:bound,samePWRequestCaptured:!!pageRequest&&pageRequest===contextRequest,rawMainSessionProven:rawBinding(),bindingSealed:state.bindingSealed,samePageReloadCompleted:state.reloadCompleted,debugHookInstalled,debugInstanceProven,counts:{protocolMessages:state.protocolMessages,protocolBytesAccepted:state.protocolBytesAccepted,protocolCap:PROTOCOL_CAP,contextCreates:state.contextCreates,targetCreates:state.targetCreates,pageAttachments:state.pageAttachments,networkEnableAcks:state.networkEnableAcks,frameTreeAcks:state.frameTreeAcks,frameNavigations:state.frameNavigations,fetchIssued:state.fetchIssued,rawCandidates:state.rawCandidates,pageCandidates:state.pageCandidates,contextCandidates:state.contextCandidates,serverGets:state.serverGets},protocolCapExceeded:state.protocolCapExceeded,protocolParseAmbiguous:state.protocolParseAmbiguous,rawTerminal:state.rawTerminal,pageTerminal:state.pageTerminal,contextTerminal:state.contextTerminal,rawTerminalCount:state.rawTerminalCount,pageTerminalCount:state.pageTerminalCount,contextTerminalCount:state.contextTerminalCount,rawCancelled:state.rawCancelled,server:{received:state.serverReceived,prepared200:state.serverPrepared200,releaseRequested:state.releaseRequested,responseFinished:state.responseFinished,clientNaturallyClosed:state.clientNaturallyClosed},events,closure:{contextsCreated,contextClosed,browserDisconnected,browserClosed:browser?!browser.isConnected():!browserLaunch,serverClosed,socketAccepted,socketClosed,socketsRemaining:sockets.size,cleanupErrors},observerFrozenBeforeCleanup:true,rawOriginalPwConnectionObserved:debugHookInstalled&&debugInstanceProven&&state.protocolMessages>0,extraCdpSessions:1,trace:{categories:'devtools.timeline',started:traceStarted,ended:traceEnded,sessionDetached:traceDetached,streamClosed:traceStreamClosed,dataLossOccurred:traceLoss,bufferExceeded:traceBufferExceeded,bytes:traceBytes,byteCap:TRACE_CAP,eventCount:traceEventCount,sendMatches:traceSendMatches,finishMatches:traceMatches,exactRequestIdFrameAndOriginalSessionLinked:traceBinding,terminal:traceFinish,nonMultipartResponse:true,traceFinishHasSessionField:false,internalFinishOnlyNotBusinessConsumption:true,negativeAddsNoTerminalProof:true,rawNoneTracePositive:traceBinding&&traceFinish!=='NONE'&&state.rawTerminal==='NONE',scriptSavedRawTrace:false,browserMayUseTemporaryTraceFile:true},routeInstalled:false,rawLogsSavedOrExported:false,originalERPBusinessAccepted:false,terminalPassClaimed:false,browserNeverEmittedInferred:false,processGroupAndStdioProof:'ROOT_OUTER_REQUIRED',nativeCFT0Proof:'ROOT_POSTFLIGHT_REQUIRED'};
}
try{const result=await main();console.log(JSON.stringify(result));if(result.firstFailure||result.closure.cleanupErrors.length)process.exitCode=1;}
catch{console.log(JSON.stringify({kind:'A119_ORIGINAL_PW_WIRE_TRACE_DIAGNOSTIC',status:'UNKNOWN',firstFailure:{stage:'TOPLEVEL',type:'OTHER'},rawErrorExported:false}));process.exitCode=1;}
