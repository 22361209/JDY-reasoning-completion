import assert from 'node:assert/strict';
export async function waitForA105HumanVoid({page,origins,pathname,signal,humanWaits,onDialogReady}){
 assert(/^\/api\/document-lifecycle\/salesOrder\/[A-Za-z0-9_.-]+\/void$/.test(pathname));signal?.throwIfAborted();
 const waiting=page.waitForResponse(r=>{const u=new URL(r.url());return origins.includes(u.origin)&&u.pathname===pathname&&!u.search&&r.request().method()==='POST';},{timeout:600000});waiting.catch(()=>{});humanWaits.add(waiting);waiting.finally(()=>humanWaits.delete(waiting)).catch(()=>{});
 let rejectAbort;const stopped=new Promise((_,reject)=>{rejectAbort=reject;});
 const onAbort=()=>rejectAbort(Object.assign(new Error('A105_VOID_CANCELLED'),{code:'A105_VOID_CANCELLED'}));signal?.addEventListener('abort',onAbort,{once:true});if(signal?.aborted)onAbort();
 stopped.catch(()=>{});
 try{signal?.throwIfAborted();await page.getByTestId('void-document').click();if(onDialogReady)await onDialogReady({page,pathname});const response=await Promise.race([waiting,stopped]);signal?.throwIfAborted();assert.equal(response.status(),200,'A105_HUMAN_VOID_RECEIPT');assert(!await response.finished(),'A105_HUMAN_VOID_INCOMPLETE');const body=await response.json();assert.equal(body?.status,'VOID','A105_HUMAN_VOID_JSON_STATUS');return {status:200,bodyFinished:true,executed:true,data:{status:body.status}};}
 // Client closure belongs to the independent native cleanup owner.
 catch{throw Object.assign(new Error('A105_VOID_OPERATION_FAILED'),{code:'A105_VOID_OPERATION_FAILED'});}
 finally{signal?.removeEventListener('abort',onAbort);}
}
