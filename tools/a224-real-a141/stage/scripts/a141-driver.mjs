import {writeFile} from 'node:fs/promises';
import {createA141Native} from './a141-native.mjs';
import {runPreparedA141} from './a141-prepared.mjs';
import {createA141ManualProvider} from './a141-manual-provider.mjs';
import {loadPinnedChromium} from './a141-pinned-browser.mjs';
const check=(v,c)=>{if(!v)throw Object.assign(new Error(c),{code:c});};
export async function runA141Driver(plan,{mockExec,fsIO,signal,offlineEffects}={}) {
 check(plan.admission?.source==='A141'&&plan.admission.futureApprovalId,'A141_FUTURE_APPROVAL_REQUIRED');
 check(plan.mode==='restore_only','A141_ALREADY_ACCEPTED_DATA_MUST_NOT_RERUN');
 const chromium=offlineEffects?.chromium??await loadPinnedChromium(plan);
 const native=createA141Native(plan,{mockExec,fsIO});let aborted=false,closePromise;
 const controller=new AbortController();
 const cancel=()=>{aborted=true;controller.abort();native.cancel();};

 const manualProvider=createA141ManualProvider({plan,chromium,nativeOwner:native,signal:controller.signal,...(offlineEffects?.frontendBinding?{frontendBinding:offlineEffects.frontendBinding}:{})});
 plan.clientOwners.push(manualProvider);
 const wallTimer=setTimeout(cancel,Math.min(plan.maxValidationWallMs??1800000,1800000));signal?.addEventListener('abort',cancel,{once:true});if(signal?.aborted)cancel();
 const owner={...native,plan,runId:plan.runId,sourceRoot:plan.sourceRoot,evidenceRoot:plan.evidenceRoot,manualProvider,
  active(){check(!aborted,'A141_CANCELLED');},
  closeNative(){if(closePromise)return closePromise;closePromise=(async()=>{let manualError;try{const c=await manualProvider.close();check(c.clientsClosed&&manualProvider.drained(),'A141_MANUAL_CLOSE_FAILED');}catch(e){manualError=e;}
   const result=plan.nativeOwnershipEntered?await native.closeNative({retainData:!!manualError}):{clientsClosed:!manualError,cleanupComplete:true,retainData:false,errors:[]};if(manualError)result.errors.push('A141_MANUAL_CLOSE_FAILED');return result;})();return closePromise;}};
 try {owner.active();plan.nativeOwnershipEntered=true;await native.provision();return await runPreparedA141(owner);}
 finally{clearTimeout(wallTimer);signal?.removeEventListener('abort',cancel);await owner.closeNative();await writeFile(plan.evidenceRoot+'/authentication-receipts.json',JSON.stringify({runId:plan.runId,operator:plan.authorization.operator,receipts:manualProvider.receipts()},null,2)+'\n',{flag:'wx',mode:0o600});}
}
