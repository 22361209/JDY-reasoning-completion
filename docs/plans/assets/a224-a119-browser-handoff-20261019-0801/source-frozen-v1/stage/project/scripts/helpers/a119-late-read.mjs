import {beginA119LateReadDiagnostics} from './a119-late-read-diagnostics.mjs';
import {beginA119LateReadTransport} from './a119-late-read-transport.mjs';
function check(value, code) { if (!value) throw Object.assign(new Error(code), { code }); }
function signal() { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; }

// A119 only: the browser's original GET follows its normal network path. The
// owned frontend holds the validated upstream response across the real reload.
export async function prepareA119LateRead(page, { deadlineMs = 15000, expectedBillNumbers } = {}) {
  check(Array.isArray(expectedBillNumbers)&&expectedBillNumbers.length===1&&typeof expectedBillNumbers[0]==='string','A119_OWNED_OLD_BILL_REQUIRED');
  const transport=beginA119LateReadTransport(page,{expectedBillNumbers});
  const diagnostic=beginA119LateReadDiagnostics(page);
  const captured=signal(),terminal=signal(),deadline=signal();
  let request,rows,failure,expired,activeTask,outcome,readyPromise,closePromise;
  let closed=false,switched=false,taskDrained=false,upstreamValidated=false,releaseRequested=false,responseReleaseStarted=false,responseReleaseSettled=false,mainFrameNavigated=false,terminalKind='NONE',deadlinePhase=null,lastPhase='ROUTE_INSTALLED';
  const record=phase=>{lastPhase=phase;diagnostic?.record(phase,{captured:!!request,upstreamValidated,switchMarked:switched,releaseRequested,responseReleaseStarted,responseReleaseSettled,handlerDrained:taskDrained,mainFrameNavigated,terminal:terminalKind,deadlineReached:deadlinePhase!==null,deadlinePhase});};
  const navigated=frame=>{if(frame===page.mainFrame()&&!mainFrameNavigated){mainFrameNavigated=true;record('MAIN_FRAME_NAVIGATED');}};
  const timer=setTimeout(()=>{deadlinePhase=lastPhase;record('DEADLINE');expired=Object.assign(new Error('A119_LATE_READ_TIMEOUT'),{code:'A119_LATE_READ_TIMEOUT'});deadline.resolve({error:expired});},deadlineMs);
  const bounded=async promise=>{
    if(expired)throw expired;
    const value=await Promise.race([Promise.resolve(promise).then(value=>({value}),error=>({error})),deadline.promise]);
    if(expired||value.error)throw expired??value.error;return value.value;
  };
  const failed=observed=>{if(observed===request){const errorText=observed.failure()?.errorText;terminalKind=switched&&errorText==='net::ERR_ABORTED'?'ABORTED_DURING_SWITCH':'FAILED_OTHER';record('ORIGINAL_TERMINAL');terminal.resolve({kind:'failed',duringSwitch:switched,errorText});}};
  const finished=observed=>{if(observed===request){terminalKind='FINISHED';record('ORIGINAL_TERMINAL');terminal.resolve({kind:'finished'});}};
  page.on('framenavigated',navigated);page.on('requestfailed',failed);page.on('requestfinished',finished);
  const match=url=>url.pathname==='/api/lists/sales-order-form-list'&&url.searchParams.get('view')==='header';
  const handler=route=>{
    if(closed)return route.fallback();
    activeTask=Promise.resolve().then(async()=>{
      try{
        check(!request,'A119_LATE_READ_SINGLE_REQUEST');request=route.request();record('CAPTURED');
        check(request.method()==='GET','A119_LATE_READ_NOT_GET');
        const url=transport.bindRequest({url:request.url(),method:request.method()});
        // No request headers, cookies or authentication state are read/copied.
        await route.continue({url});captured.resolve();
      }catch(error){failure=error;captured.resolve();try{await route.abort();}catch{/* cleanup only; failure cannot become a successful cancellation */}}
    }).finally(()=>{taskDrained=true;record('HANDLER_DRAINED');});return activeTask;
  };
  const removeListeners=()=>{page.off('requestfailed',failed);page.off('requestfinished',finished);page.off('framenavigated',navigated);};
  try{await bounded(page.route(match,handler,{times:1}));record('ROUTE_INSTALLED');}
  catch(error){closed=true;clearTimeout(timer);removeListeners();try{await transport.close();}finally{await diagnostic?.drain();}throw error;}
  return {
    ready(){return readyPromise??=(async()=>{check(!closed,'A119_LATE_READ_CLOSED');await bounded(captured.promise);if(failure)throw failure;check(request,'A119_LATE_READ_NOT_CAPTURED');const result=await bounded(transport.ready());check(result.status===200&&Array.isArray(result.rows),'A119_LATE_READ_UPSTREAM_INVALID');rows=result.rows;check(rows.length===1&&rows[0].billNo===expectedBillNumbers[0],'A119_LATE_READ_NOT_FROM_OWNED_CREATE');upstreamValidated=true;record('UPSTREAM_READY');})();},
    markSwitchStarted(){check(!closed,'A119_LATE_READ_CLOSED');check(upstreamValidated&&!switched,'A119_LATE_READ_SWITCH_ORDER_INVALID');switched=true;record('SWITCH_MARKED');},
    oldBillNumbers(){return (rows??[]).map(row=>row.billNo).filter(value=>typeof value==='string'&&value.length>0);},
    async releaseAfterSwitch(){
      check(!closed,'A119_LATE_READ_CLOSED');check(switched&&activeTask&&upstreamValidated&&!releaseRequested,'A119_LATE_READ_SWITCH_ORDER_INVALID');
      releaseRequested=true;record('RELEASE_REQUESTED');responseReleaseStarted=true;record('RESPONSE_RELEASE_STARTED');
      const releasing=Promise.resolve().then(()=>transport.release()).then(proof=>{check(proof.released===true&&proof.upstreamValidated===true&&proof.status===200&&proof.oldBillCount===1&&proof.bufferCleared===true&&proof.streamsClosed===true&&proof.browserRequestTerminalProven===false,'A119_LATE_READ_PROXY_RELEASE_INVALID');responseReleaseSettled=true;record('RESPONSE_RELEASE_SETTLED');return proof;});
      const [,,end]=await bounded(Promise.all([activeTask,releasing,terminal.promise]));
      if(failure)throw failure;
      const cancelled=end.kind==='failed'&&end.duringSwitch&&end.errorText==='net::ERR_ABORTED';
      check(cancelled||end.kind==='finished','A119_LATE_READ_TERMINAL_INVALID');
      check(responseReleaseSettled&&rows,'A119_LATE_READ_INCOMPLETE');
      const observable=rows.some(row=>typeof row.billNo==='string'&&row.billNo.length>0);
      outcome={status:observable?'OBSERVED':'INCONCLUSIVE',transport:cancelled?'cancelled-on-account-switch':'transport-finished',oldBillCount:this.oldBillNumbers().length,frontendConsumptionProven:false,leakOracle:observable?'TARGET_LIST_REQUIRED':null};
      clearTimeout(timer);return outcome;
    },
    outcome(){check(outcome,'A119_LATE_READ_NO_OUTCOME');return {...outcome};},
    close(){return closePromise??=(async()=>{
      record('CLOSE_STARTED');closed=true;captured.resolve();deadline.resolve({error:Object.assign(new Error('A119_LATE_READ_CLOSED'),{code:'A119_LATE_READ_CLOSED'})});
      let closeTimer,closeFailure;
      try{
        // Release is never synthesized during cleanup. The gate cancels its own
        // streams, and a failed/unreleased gate remains a failed cleanup proof.
        try{await transport.close();}catch(error){closeFailure=error;}
        if(activeTask&&!taskDrained)await Promise.race([activeTask,new Promise((_,reject)=>{closeTimer=setTimeout(()=>reject(Object.assign(new Error('A119_LATE_HANDLER_NOT_DRAINED'),{code:'A119_LATE_HANDLER_NOT_DRAINED'})),deadlineMs);})]);
        await page.unroute(match,handler);
        if(closeFailure)throw closeFailure;
      }finally{clearTimeout(closeTimer);clearTimeout(timer);removeListeners();record('CLOSE_FINISHED');await diagnostic?.drain();}
    })();}
  };
}
