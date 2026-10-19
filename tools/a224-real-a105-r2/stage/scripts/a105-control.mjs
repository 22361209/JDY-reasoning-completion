import assert from 'node:assert/strict';

// This capability is created only after the exact public plan is admitted.
// A retained result is monotonic; cleanup can close clients/backend but cannot
// regain permission to delete the substrate by passing an older false flag.
export function createA105Control({signal,deadlineAt=Date.now()+1800000,now=Date.now,onRetain=()=>{}}){
 assert(signal&&typeof signal.aborted==='boolean'&&typeof signal.addEventListener==='function');
 assert(Number.isFinite(deadlineAt)&&typeof now==='function'&&typeof onRetain==='function');
 let retained=false;
 const markRetain=code=>{retained=true;try{onRetain(typeof code==='string'&&/^A105_[A-Z0-9_]{1,80}$/.test(code)?code:'A105_OUTCOME_RETAIN');}catch{retained=true;}};
 const mustRetain=()=>retained||signal.aborted||now()>=deadlineAt;
 const assertActive=()=>{if(mustRetain()){markRetain('A105_DISPATCH_REFUSED');throw Object.assign(new Error('A105_DISPATCH_REFUSED'),{code:'A105_DISPATCH_REFUSED'});}};
 return Object.freeze({signal,assertActive,markRetain,mustRetain});
}
