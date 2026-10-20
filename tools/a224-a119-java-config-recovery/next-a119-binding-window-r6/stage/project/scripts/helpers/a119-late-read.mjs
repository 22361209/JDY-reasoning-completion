import {beginA119LateReadDiagnostics} from './a119-late-read-diagnostics.mjs';
import {beginA119LateReadTransport} from './a119-late-read-transport.mjs';
function check(value,code){if(!value)throw Object.assign(new Error(code),{code});}
function signal(){let resolve;const promise=new Promise(done=>{resolve=done;});return {promise,resolve};}
const PATH='/api/lists/sales-order-form-list';

// Controlled single-Page window only. This observer never routes or rewrites a
// request. The exact Page capability was registered by the existing native owner.
export async function prepareA119LateRead(page,{deadlineMs=15000,expectedBillNumbers}={}){
 check(Array.isArray(expectedBillNumbers)&&expectedBillNumbers.length===1&&typeof expectedBillNumbers[0]==='string','A119_OWNED_OLD_BILL_REQUIRED');
 const context=page.context(),frame=page.mainFrame(),front=new URL(page.url()).origin;
 check(new URL(front).protocol==='http:'&&new URL(front).hostname==='127.0.0.1'&&new URL(front).port&&frame.page()===page&&context.pages().length===1&&context.pages()[0]===page,'A119_LATE_READ_PAGE_SCOPE');
 const transport=beginA119LateReadTransport(page,{expectedBillNumbers}),diagnostic=beginA119LateReadDiagnostics(page);
 const captured=signal(),terminal=signal(),deadline=signal();
 let request,rows,failure,expired,activeTask,outcome,readyPromise,closePromise;
 let closed=false,captureSealed=false,enrollmentSealed=false,switched=false,taskDrained=false,upstreamValidated=false,releaseRequested=false,responseReleaseStarted=false,responseReleaseSettled=false,mainFrameNavigated=false,terminalKind='NONE',deadlinePhase=null,lastPhase=null,browserBindingCount=0;
 const cleanupRows=[];
 const record=phase=>{lastPhase=phase;diagnostic?.record(phase,{captured:!!request,upstreamValidated,switchMarked:switched,releaseRequested,responseReleaseStarted,responseReleaseSettled,handlerDrained:taskDrained,mainFrameNavigated,terminal:terminalKind,deadlineReached:deadlinePhase!==null,deadlinePhase});};
 const latch=error=>{failure??=error;captured.resolve();deadline.resolve({error:failure});return failure;};
 const timer=setTimeout(()=>{deadlinePhase=lastPhase??'DEADLINE';record('DEADLINE');expired=Object.assign(new Error('A119_LATE_READ_TIMEOUT'),{code:'A119_LATE_READ_TIMEOUT'});latch(expired);},deadlineMs);
 const bounded=async promise=>{
  const observed=Promise.resolve(promise).then(value=>({value}),error=>({error}));
  if(failure)throw failure;
  const result=await Promise.race([observed,deadline.promise]);
  if(failure||result.error)throw latch(failure??result.error);return result.value;
 };
 const target=url=>url.pathname===PATH&&url.searchParams.get('view')==='header';
 const onRequest=observed=>{
  if(closed||captureSealed||enrollmentSealed)return;
  try{
   if(request&&observed.redirectedFrom()===request)check(false,'A119_LATE_READ_REDIRECT');
   const url=new URL(observed.url());if(!target(url))return;
   browserBindingCount=Math.min(2,browserBindingCount+1);check(browserBindingCount===1&&!request,'A119_LATE_READ_SINGLE_REQUEST');
   check(observed.method()==='GET'&&url.origin===front&&url.href===observed.url()&&url.searchParams.getAll('view').length===1&&!url.searchParams.has('__a119_hold')&&!url.username&&!url.password&&!url.hash,'A119_LATE_READ_REQUEST_SCOPE');
   check(page.context()===context&&page.mainFrame()===frame&&observed.frame()===frame&&observed.frame().page()===page&&context.pages().length===1&&context.pages()[0]===page,'A119_LATE_READ_PAGE_SCOPE');
   check(['fetch','xhr'].includes(observed.resourceType())&&!observed.redirectedFrom()&&!observed.redirectedTo(),'A119_LATE_READ_REQUEST_TYPE');
   request=observed;record('CAPTURED');
   activeTask=Promise.resolve().then(()=>{
    const unchanged=transport.bindRequest({url:request.url(),method:request.method()});
    check(unchanged===request.url(),'A119_LATE_READ_URL_CHANGED');captured.resolve();
   }).catch(error=>{latch(error);}).finally(()=>{taskDrained=true;record('HANDLER_DRAINED');});
  }catch(error){latch(error);}
 };
 const onTerminal=(kind,observed)=>{
  if(closed||captureSealed||observed!==request)return;
  try{
   check(browserBindingCount===1&&!observed.redirectedFrom()&&!observed.redirectedTo(),'A119_LATE_READ_REDIRECT');
   check(terminalKind==='NONE','A119_LATE_READ_TERMINAL_DUPLICATE');
   const errorText=kind==='failed'?observed.failure()?.errorText:undefined;
   terminalKind=kind==='finished'?'FINISHED':switched&&errorText==='net::ERR_ABORTED'?'ABORTED_DURING_SWITCH':'FAILED_OTHER';
   record('ORIGINAL_TERMINAL');terminal.resolve({kind,duringSwitch:switched,errorText});
  }catch(error){latch(error);}
 };
 const failed=observed=>onTerminal('failed',observed),finished=observed=>onTerminal('finished',observed);
 const navigated=observed=>{if(observed===frame&&!mainFrameNavigated){mainFrameNavigated=true;record('MAIN_FRAME_NAVIGATED');}};
 context.on('request',onRequest);page.on('requestfailed',failed);page.on('requestfinished',finished);page.on('framenavigated',navigated);
 const removeListeners=()=>{context.off('request',onRequest);page.off('requestfailed',failed);page.off('requestfinished',finished);page.off('framenavigated',navigated);};
 return {
  ready(){return readyPromise??=(async()=>{try{
   check(!closed,'A119_LATE_READ_CLOSED');await bounded(captured.promise);if(failure)throw failure;
   check(request&&browserBindingCount===1,'A119_LATE_READ_NOT_CAPTURED');const result=await bounded(transport.ready());
   check(result.status===200&&Array.isArray(result.rows),'A119_LATE_READ_UPSTREAM_INVALID');rows=result.rows;
   check(rows.length===1&&rows[0].billNo===expectedBillNumbers[0],'A119_LATE_READ_NOT_FROM_OWNED_CREATE');const binding=transport.freezeBinding();check(binding.bindingFrozen===true&&binding.browserBindingCount===1&&binding.proxyBindingCount===1&&binding.ordinaryBindingMatched===true,'A119_LATE_READ_ORDINARY_ASSOCIATION');enrollmentSealed=true;context.off('request',onRequest);upstreamValidated=true;record('UPSTREAM_READY');
  }catch(error){throw latch(error);}})();},
  markSwitchStarted(){try{check(!closed&&upstreamValidated&&!switched,'A119_LATE_READ_SWITCH_ORDER_INVALID');switched=true;record('SWITCH_MARKED');}catch(error){throw latch(error);}},
  oldBillNumbers(){return (rows??[]).map(row=>row.billNo).filter(value=>typeof value==='string'&&value.length>0);},
  async releaseAfterSwitch(){try{
   check(!closed&&switched&&activeTask&&upstreamValidated&&!releaseRequested,'A119_LATE_READ_SWITCH_ORDER_INVALID');
   releaseRequested=true;record('RELEASE_REQUESTED');responseReleaseStarted=true;record('RESPONSE_RELEASE_STARTED');
   const releasing=Promise.resolve().then(()=>transport.release()).then(proof=>{
    check(proof.released===true&&proof.upstreamValidated===true&&proof.status===200&&proof.oldBillCount===1&&proof.bufferCleared===true&&proof.streamsClosed===true&&proof.browserRequestTerminalProven===false,'A119_LATE_READ_PROXY_RELEASE_INVALID');
    check(proof.browserBindingCount===1&&proof.proxyBindingCount===1&&proof.ordinaryBindingMatched===true&&proof.bindingFrozen===true,'A119_LATE_READ_ORDINARY_ASSOCIATION');
    responseReleaseSettled=true;record('RESPONSE_RELEASE_SETTLED');return proof;
   });
   const [,,end]=await bounded(Promise.all([activeTask,releasing,terminal.promise]));
   if(failure)throw failure;const cancelled=end.kind==='failed'&&end.duringSwitch&&end.errorText==='net::ERR_ABORTED';
   check(cancelled||end.kind==='finished','A119_LATE_READ_TERMINAL_INVALID');check(responseReleaseSettled&&rows&&browserBindingCount===1,'A119_LATE_READ_INCOMPLETE');
   // Stop the old-read capture before the leaf intentionally opens the target list.
   captureSealed=true;context.off('request',onRequest);const observable=rows.some(row=>typeof row.billNo==='string'&&row.billNo.length>0);
   outcome={bindingFrozen:true,browserBindingCount:1,proxyBindingCount:1,status:observable?'OBSERVED':'INCONCLUSIVE',transport:cancelled?'cancelled-on-account-switch':'transport-finished',oldBillCount:this.oldBillNumbers().length,frontendConsumptionProven:false,leakOracle:observable?'TARGET_LIST_REQUIRED':null};
   clearTimeout(timer);return outcome;
  }catch(error){throw latch(error);}},
  outcome(){check(outcome,'A119_LATE_READ_NO_OUTCOME');return {...outcome};},
  cleanupFailures(){return cleanupRows.map(row=>({...row}));},
  close(){return closePromise??=(async()=>{
   record('CLOSE_STARTED');closed=true;captureSealed=true;removeListeners();captured.resolve();
   let closeTimer,closeFailure;
   const secondary=(stage,code,error)=>{cleanupRows.push({stage,code});closeFailure??=error;};
   try{
    try{await transport.close();}catch(error){secondary('TRANSPORT_CLOSE','A119_LATE_TRANSPORT_CLOSE_FAILED',error);}
    if(activeTask&&!taskDrained)try{await Promise.race([activeTask,new Promise((_,reject)=>{closeTimer=setTimeout(()=>reject(Object.assign(new Error('A119_LATE_HANDLER_NOT_DRAINED'),{code:'A119_LATE_HANDLER_NOT_DRAINED'})),deadlineMs);})]);}catch(error){secondary('BINDING_DRAIN','A119_LATE_HANDLER_NOT_DRAINED',error);}
   }finally{
    clearTimeout(closeTimer);clearTimeout(timer);record('CLOSE_FINISHED');
    try{await diagnostic?.drain();}catch(error){secondary('DIAGNOSTIC_DRAIN','A119_LATE_DIAGNOSTIC_DRAIN_FAILED',error);}
   }
   if(closeFailure){const primary=failure??closeFailure;if(primary&&(typeof primary==='object'||typeof primary==='function'))try{Object.defineProperty(primary,'a119CleanupFailures',{value:Object.freeze(cleanupRows.map(row=>Object.freeze({...row}))),enumerable:false});}catch{}throw primary;}
  })();}
 };
}
