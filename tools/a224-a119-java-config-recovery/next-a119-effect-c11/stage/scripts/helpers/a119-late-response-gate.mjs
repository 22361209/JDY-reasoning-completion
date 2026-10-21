import http from 'node:http';

const CONTROL='__a119_hold',PATH='/api/lists/sales-order-form-list';
const MAX_BODY=1024*1024,MAX_HEADERS=16*1024,DEADLINE_MS=15000,CLOSE_DEADLINE_MS=5000;
const ownFailures=new WeakMap();
const error=code=>{const e=Object.assign(new Error(code),{code});ownFailures.set(e,code);return e;};
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});promise.catch(()=>{});return {promise,resolve,reject};};
export function projectA119LateResponseGateFailure(value){const code=ownFailures.get(value);return code?{code}:null;}

// No server or request is opened by construction. A controlled single-Page
// window pairs one passive Browser Request with one ordinary proxy GET.
export function createA119LateResponseGate({frontendOrigin,apiOrigin,signal,httpIO=http}){
 const origin=value=>{try{const u=new URL(value);if(u.origin!==value||u.protocol!=='http:'||u.hostname!=='127.0.0.1'||!u.port)throw 0;return u;}catch{throw error('A119_GATE_ORIGIN');}};
 const front=origin(frontendOrigin),api=origin(apiOrigin);
 if(front.origin===api.origin||typeof httpIO?.request!=='function')throw error('A119_GATE_TRANSPORT');
 let phase='IDLE',opened=false,bound=false,accepted=false,closing=false,closed=false,failure,work,closePromise,timer;
 let expectedBill,originalUrl,proxyUrl,incoming,upstream,response,body,headers,bytes=0,chunks=[];
 let browserBindingCount=0,proxyBindingCount=0,ordinaryBindingMatched=false,bindingFrozen=false;
 let upstreamComplete=false,readyObserved=false,releaseRequested=false,responseStarted=false,responseFinished=false,clientClosed=false,naturalClientClose=false;
 const ready=deferred(),release=deferred(),read=deferred(),responseClose=deferred(),deadline=deferred(),paired=deferred();
 const objects=new Set();let changed=deferred();
 const publicState=()=>Object.freeze({phase,opened,bound,accepted,upstreamComplete,ready:readyObserved,releaseRequested,responseStarted,responseFinished,clientClosed,naturalClientClose,browserBindingCount,proxyBindingCount,ordinaryBindingMatched,bindingFrozen,bufferBytes:bytes,streamsPending:objects.size,failed:!!failure,closed});
 const clearBody=()=>{if(body){body.fill(0);body=undefined;}for(const chunk of chunks)chunk.fill(0);chunks=[];headers=undefined;bytes=0;};
 const destroyObjects=()=>{for(const object of [...objects]){try{object.destroy();}catch{if(!failure)failure=error('A119_GATE_DESTROY_UNKNOWN');}}};
 const trip=code=>{if(!failure)failure=error(code);if(!closed)phase='FAILED';ready.reject(failure);release.reject(failure);read.reject(failure);responseClose.reject(failure);paired.reject(failure);clearBody();destroyObjects();return failure;};
 const need=(condition,code)=>{if(!condition)throw trip(code);};
 const active=()=>{need(!failure&&!closing&&!closed,'A119_GATE_CLOSED');need(!signal?.aborted,'A119_GATE_CANCELLED');};
 const wait=promise=>Promise.race([promise,deadline.promise]);
 const track=(object,callback)=>{
  need(object&&typeof object.once==='function'&&typeof object.destroy==='function','A119_GATE_STREAM');
  if(object.closed!==true){objects.add(object);object.once('close',()=>{objects.delete(object);changed.resolve();changed=deferred();});}
  if(callback)callback(object);
  if(closing||failure){try{object.destroy();}catch{trip('A119_GATE_DESTROY_UNKNOWN');}}
  return object;
 };
 const allClosed=async()=>{while(objects.size)await wait(changed.promise);};
 const onAbort=()=>{trip('A119_GATE_CANCELLED');close().catch(()=>{});};
 const proof=()=>Object.freeze({released:true,upstreamValidated:true,status:200,oldBillCount:1,responseStarted,responseFinished,clientClosed,naturalClientClose,bufferCleared:bytes===0,streamsClosed:objects.size===0,browserBindingCount,proxyBindingCount,ordinaryBindingMatched,bindingFrozen,browserRequestTerminalProven:false});
 function open({expectedBillNumbers}={}){
  active();need(!opened,'A119_GATE_OPEN_ONCE');need(Array.isArray(expectedBillNumbers)&&expectedBillNumbers.length===1&&typeof expectedBillNumbers[0]==='string'&&expectedBillNumbers[0].length>0&&expectedBillNumbers[0].length<=128&&!/[\x00-\x1f\x7f]/.test(expectedBillNumbers[0]),'A119_GATE_OWNED_BILL');
  opened=true;phase='OPEN';expectedBill=expectedBillNumbers[0];
  timer=setTimeout(()=>{const e=trip('A119_GATE_TIMEOUT');deadline.reject(e);},DEADLINE_MS);
  signal?.addEventListener('abort',onAbort,{once:true});
  const bindRequest=({url,method}={})=>{
   active();browserBindingCount=Math.min(2,browserBindingCount+1);need(!bound&&browserBindingCount===1,'A119_GATE_BIND_ONCE');need(typeof url==='string'&&url.length<=8192,'A119_GATE_REQUEST_URL');let candidate;try{candidate=new URL(url);}catch{throw trip('A119_GATE_REQUEST_URL');}
   need(method==='GET'&&candidate.origin===front.origin&&candidate.pathname===PATH&&!candidate.username&&!candidate.password&&!candidate.hash&&candidate.searchParams.getAll('view').length===1&&candidate.searchParams.get('view')==='header'&&!candidate.searchParams.has(CONTROL),'A119_GATE_REQUEST_SCOPE');
   need(candidate.href===url,'A119_GATE_REQUEST_URL');originalUrl=candidate;bound=true;if(!accepted)phase='BOUND';pair();return originalUrl.href;
  };
  const freezeBinding=()=>{active();need(!bindingFrozen&&bound&&accepted&&ordinaryBindingMatched&&readyObserved&&upstreamComplete&&phase==='READY'&&!releaseRequested&&browserBindingCount===1&&proxyBindingCount===1,'A119_GATE_ORDINARY_ASSOCIATION');bindingFrozen=true;return Object.freeze({bindingFrozen:true,browserBindingCount,proxyBindingCount,ordinaryBindingMatched});};
  return Object.freeze({bindRequest,freezeBinding,ready:async()=>{active();await wait(ready.promise);active();return Object.freeze({status:200,rows:Object.freeze([Object.freeze({billNo:expectedBill})])});},release:async()=>{
   active();need(bindingFrozen&&readyObserved&&work&&!releaseRequested,'A119_GATE_RELEASE_ORDER');releaseRequested=true;phase='RELEASING';release.resolve();await wait(work);active();need(phase==='RELEASED'&&objects.size===0,'A119_GATE_RELEASE_UNKNOWN');return proof();
  },close,drained,state:publicState});
 }
 function ordinary(url){return url.origin===front.origin&&url.pathname===PATH&&url.searchParams.getAll('view').length===1&&url.searchParams.get('view')==='header'&&!url.username&&!url.password&&!url.hash&&!url.searchParams.has(CONTROL);}
 function pair(){if(!bound||!accepted)return;need(browserBindingCount===1&&proxyBindingCount===1&&ordinary(originalUrl)&&ordinary(proxyUrl)&&originalUrl.href===proxyUrl.href,'A119_GATE_ORDINARY_ASSOCIATION');ordinaryBindingMatched=true;paired.resolve();}
 function handles(url){try{const u=new URL(url);return u.searchParams.has(CONTROL)||(opened&&!bindingFrozen&&!closing&&!closed&&phase!=='RELEASED'&&u.pathname===PATH&&u.searchParams.get('view')==='header');}catch{throw trip('A119_GATE_REQUEST_URL');}}
 function handle({req,res,url,target,headers:requestHeaders,track:tracking}={}){
  try{
   active();proxyBindingCount=Math.min(2,proxyBindingCount+1);need(!bindingFrozen&&opened&&!accepted&&proxyBindingCount===1,'A119_GATE_HANDLE_ONCE');
   const u=new URL(url),t=new URL(target);
   need(ordinary(u)&&req?.method==='GET','A119_GATE_REQUEST_MISMATCH');proxyUrl=u;
   need(t.href===new URL(u.pathname+u.search,api).href&&typeof req.pipe==='function'&&tracking&&['upstream','response','socket'].every(k=>typeof tracking[k]==='function'),'A119_GATE_PROXY_MISMATCH');
   accepted=true;phase='READING';response=res;pair();
   need(!response.closed&&!response.destroyed&&!response.headersSent,'A119_GATE_RESPONSE_STATE');track(response,tracking.response);
   response.once('finish',()=>{responseFinished=true;if(!responseStarted&&!closing)trip('A119_GATE_UNEXPECTED_FINISH');});
   response.once('error',()=>{trip('A119_GATE_RESPONSE_ERROR');});
   response.once('close',()=>{clientClosed=true;naturalClientClose=!closing&&!failure&&!responseFinished;if(!readyObserved&&!closing&&!failure)trip('A119_GATE_CLIENT_CLOSED_EARLY');responseClose.resolve();});
   // Either event may arrive first. No upstream dispatch precedes an exact
   // one-to-one browser/proxy URL binding. Headers remain private and opaque.
   work=(async()=>{
    try{
     await wait(paired.promise);active();need(ordinaryBindingMatched,'A119_GATE_ORDINARY_ASSOCIATION');
     const cleanTarget=new URL(originalUrl.pathname+originalUrl.search,api);
     let ended=false;
     upstream=track(httpIO.request(cleanTarget,{method:'GET',headers:requestHeaders,maxHeaderSize:MAX_HEADERS,agent:false},value=>{
      try{
       incoming=track(value,tracking.response);if(closing||failure){incoming.destroy();return;}
       need(incoming.statusCode===200,'A119_GATE_UPSTREAM_STATUS');headers=incoming.headers;
       incoming.on('data',chunk=>{try{need(Buffer.isBuffer(chunk),'A119_GATE_BODY_TYPE');need(bytes+chunk.length<=MAX_BODY,'A119_GATE_BODY_LIMIT');bytes+=chunk.length;chunks.push(Buffer.from(chunk));}catch{for(const b of chunks)b.fill(0);}});
       incoming.once('aborted',()=>trip('A119_GATE_UPSTREAM_ABORTED'));
       incoming.once('error',()=>trip('A119_GATE_UPSTREAM_ERROR'));
       incoming.once('close',()=>{if(!ended&&!closing&&!failure)trip('A119_GATE_UPSTREAM_INCOMPLETE');});
       incoming.once('end',()=>{try{
        need(!failure&&!closing&&incoming.complete===true,'A119_GATE_UPSTREAM_INCOMPLETE');ended=true;body=Buffer.concat(chunks);for(const b of chunks)b.fill(0);chunks=[];
        let parsed;try{parsed=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(body));}catch{throw trip('A119_GATE_JSON');}
        need(parsed&&Array.isArray(parsed.rows)&&parsed.rows.length===1&&parsed.rows[0]&&parsed.rows[0].billNo===expectedBill,'A119_GATE_OWNED_ROWS');
        upstreamComplete=true;readyObserved=true;phase='READY';ready.resolve();read.resolve();
       }catch{for(const b of chunks)b.fill(0);}});
      }catch(e){if(!failure)trip(ownFailures.get(e)??'A119_GATE_UPSTREAM_ERROR');}
     }),tracking.upstream);
     upstream.on('socket',socket=>{try{track(socket,tracking.socket);socket.once('error',()=>trip('A119_GATE_SOCKET_UNKNOWN'));}catch{trip('A119_GATE_SOCKET_UNKNOWN');}});
     upstream.once('error',()=>trip('A119_GATE_UPSTREAM_ERROR'));
     req.pipe(upstream);
     await wait(read.promise);await wait(release.promise);active();
     if(!clientClosed){need(!response.destroyed&&!response.closed&&!response.headersSent,'A119_GATE_RESPONSE_STATE');responseStarted=true;response.writeHead(200,headers);response.end(body);}
     await wait(responseClose.promise);need(clientClosed&&(responseFinished||naturalClientClose),'A119_GATE_RESPONSE_TERMINAL');await allClosed();clearBody();phase='RELEASED';clearTimeout(timer);return proof();
    }catch(e){throw trip(ownFailures.get(e)??'A119_GATE_TRANSPORT_UNKNOWN');}
   })();work.catch(()=>{});return work;
  }catch(e){const rejected=Promise.reject(trip(ownFailures.get(e)??'A119_GATE_REQUEST_INVALID'));rejected.catch(()=>{});return rejected;}
 }
 function drained(){return closed&&objects.size===0&&bytes===0;}
 function close(){return closePromise??=(async()=>{
  closing=true;signal?.removeEventListener('abort',onAbort);clearTimeout(timer);
  // An expired operation deadline cannot be reused to prove stream closure.
  // Cleanup has its own fixed bound and still observes every actual close.
  const closeDeadline=deferred(),closeTimer=setTimeout(()=>closeDeadline.reject(error('A119_GATE_DRAIN_TIMEOUT')),CLOSE_DEADLINE_MS);
  const waitForClose=promise=>Promise.race([promise,closeDeadline.promise]);
  try{
   if(phase!=='RELEASED'&&opened&&!failure)trip('A119_GATE_CLOSED_BEFORE_RELEASE');
   destroyObjects();clearBody();await waitForClose(Promise.resolve(work).catch(()=>{}));
   while(objects.size)await waitForClose(changed.promise);
   closed=true;phase='CLOSED';if(failure)throw failure;return Object.freeze({closed:true,drained:drained(),failed:false,bufferCleared:true,streamsClosed:true});
  }catch(e){if(!failure)failure=ownFailures.has(e)?e:error('A119_GATE_DRAIN_UNKNOWN');if(!closed)phase='FAILED';throw ownFailures.has(e)?e:failure;}
  finally{clearTimeout(closeTimer);}
 })();}
 return Object.freeze({open,handles,handle,close,drained,state:publicState});
}
