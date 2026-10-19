const RUN='f1454aea9d484aeea2479ac98adc1052';
function refuse(plan,code){if(plan.outcome)plan.outcome.retainRequired=true;throw Object.assign(new Error(code),{code});}
export function assertFreshDispatchReady(plan,signal){
 if(plan.task!=='A119_UI'||plan.runId!==RUN||plan.owner!=='a224-a119_ui-'+RUN||plan.resourceOwner!==plan.owner||plan.resourceMode!=='FRESH_OWNED_SUBSTRATE_PRESERVE_PRIOR_FAILURES')refuse(plan,'A119_FRESH_DISPATCH_SCOPE');
 const o=plan.outcome;
 if(signal?.aborted||!o||!['sqlUnknown','sqlPending','httpUnknown','clientUnknown','receiptUnknown','retainRequired'].every(k=>o[k]===false)||o.httpPending!==0)refuse(plan,'A119_FRESH_DISPATCH_RETAIN');
}
// No await occurs between this guard and the native adapter's synchronous spawn.
// Closing and observation commands remain available after cancellation.
export function guardFreshNativeDispatch({plan,io,signal}){
 assertFreshDispatchReady(plan,signal);
 return {...io,command(executable,args,options){
  if(executable==='docker'){
   if(!Array.isArray(args)||args[0]!=='--host'||args[1]!==plan.docker.socket)refuse(plan,'A119_FRESH_DISPATCH_DAEMON');
   const operation=args[2],suboperation=args[3];
   if(operation==='create'||operation==='start'||(['network','volume'].includes(operation)&&suboperation==='create'))assertFreshDispatchReady(plan,signal);
  }
  return io.command(executable,args,options);
 }};
}
