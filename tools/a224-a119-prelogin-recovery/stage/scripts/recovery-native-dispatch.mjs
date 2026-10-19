import {assertRecoveryPlan,RECOVERY_PHASE,RECOVERY_MODE} from './recovery-plan.mjs';
import {assertPreloginRecoveryConsumed} from './prelogin-recovery.mjs';
const refuse=(plan,code)=>{plan.outcome.retainRequired=true;throw Object.assign(new Error(code),{code});};
export function assertRecoveryDispatchReady(plan,signal){assertRecoveryPlan(plan);const o=plan.outcome;if(signal?.aborted||!o||!['sqlUnknown','sqlPending','httpUnknown','clientUnknown','receiptUnknown','retainRequired'].every(k=>o[k]===false)||o.httpPending!==0)refuse(plan,'A119_RECOVERY_DISPATCH_RETAIN');}
export function createRecoveryDispatchGate({plan,io,signal}){
 assertRecoveryDispatchReady(plan,signal);let armed=false,createAttempted=false,startAttempted=false,createdId=null;
 const ready=()=>{assertRecoveryDispatchReady(plan,signal);if(!armed)refuse(plan,'A119_RECOVERY_DISPATCH_UNADMITTED');};
 const wrapped={...io,command(executable,args,options){
  if(executable!=='docker')return io.command(executable,args,options);
  if(!Array.isArray(args)||args[0]!=='--host'||args[1]!==plan.docker.socket)refuse(plan,'A119_RECOVERY_DISPATCH_DAEMON');
  const op=args[2],sub=args[3];
  if(['run','restart','build','pull','compose','container'].includes(op)||(['network','volume'].includes(op)&&sub==='create'))refuse(plan,'A119_RECOVERY_SUBSTRATE_CREATION_FORBIDDEN');
  if(op==='create'){
   ready();if(createAttempted||plan.resourceMode!==RECOVERY_MODE||args[args.indexOf('--name')+1]!==plan.owner+'-'+RECOVERY_PHASE||args[args.indexOf('--network')+1]!==plan.network.id||!args.includes(plan.backend.jreImage))refuse(plan,'A119_RECOVERY_BACKEND_CREATE_SCOPE');createAttempted=true;
   return io.command(executable,args,options).then(result=>{if(result?.closed===true&&!result.timedOut&&result.code===0&&typeof result.out==='string'&&/^[a-f0-9]{64}$/.test(result.out.trim()))createdId=result.out.trim();return result;});
  }
  if(op==='start'){ready();if(startAttempted||!createdId||args.length!==4||args[3]!==createdId)refuse(plan,'A119_RECOVERY_BACKEND_START_SCOPE');startAttempted=true;}
  return io.command(executable,args,options);
 }};
 return Object.freeze({io:wrapped,arm({capability,runtime,publication}){if(armed)refuse(plan,'A119_RECOVERY_DISPATCH_ALREADY_ARMED');assertRecoveryDispatchReady(plan,signal);assertPreloginRecoveryConsumed(capability,{plan});if(publication?.durable!==true||runtime.state.adoption?.state!=='OWNED_PRELOGIN_RECOVERY_READY'||runtime.state.adoption?.attemptId!==plan.attemptId||runtime.state.pending.length||runtime.state.unknown)refuse(plan,'A119_RECOVERY_ADOPTION_UNPROVEN');armed=true;},evidence:()=>({armed,backendCreateAttempted:createAttempted,backendStartAttempted:startAttempted,createdId,maximumCreates:1,substrateCreationAllowed:false})});
}
