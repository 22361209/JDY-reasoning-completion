import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import {createOwnedFrontend} from './helpers/owned-frontend.mjs';
import {createA119LateResponseGate} from './helpers/a119-late-response-gate.mjs';

// Future assembly replaces only its startAssemblyProxy import with this owner.
// This module has no executable entry, claim, credentials or allocation policy.
export async function startA119AssemblyProxy(plan,io,signal){
 signal?.throwIfAborted();assert.equal(plan.task,'A119_UI');assert(!plan.a119LateResponseGate);assert(await io.fixedPortEmpty(plan.ports.frontend));
 const gate=createA119LateResponseGate({...plan.scope,signal});
 const frontend=createOwnedFrontend({...plan.scope,...plan.frontend,signal,lateReadGate:gate});
 plan.a119LateResponseGate=gate;
 try{
  await frontend.start();
  const identity=await io.captureHost({pid:process.pid},{port:plan.ports.frontend});
  plan.proxy={...identity,receiptPath:plan.runDir+'/proxy-receipt.json'};
  await fs.writeFile(plan.proxy.receiptPath,JSON.stringify({runId:plan.runId,apiOrigin:plan.scope.apiOrigin,root:plan.target.frontendRoot,pid:identity.pid,port:plan.ports.frontend})+'\n',{mode:0o600,flag:'wx'});
  return {close:async()=>{await io.observeExactProxy(plan.proxy);const receipt=await frontend.close();assert(frontend.drained());assert(gate.drained());assert(!gate.state().failed);assert(await io.fixedPortEmpty(plan.ports.frontend));return receipt;}};
 }catch(error){
  const cleanupFailures=[];
  try{await frontend.close();}catch{cleanupFailures.push({stage:'PROXY_CLOSE',code:'A119_PROXY_CLOSE_FAILED'});}
  try{assert(frontend.drained());}catch{cleanupFailures.push({stage:'PROXY_DRAIN',code:'A119_PROXY_DRAIN_FAILED'});}
  try{assert(gate.drained());}catch{cleanupFailures.push({stage:'GATE_DRAIN',code:'A119_GATE_DRAIN_FAILED'});}
  // Preserve the original error object; secondary cleanup rows contain no raw details.
  if(cleanupFailures.length&&error&&(typeof error==='object'||typeof error==='function'))try{Object.defineProperty(error,'a119CleanupFailures',{value:Object.freeze(cleanupFailures),enumerable:false});}catch{}
  throw error;
 }
}
