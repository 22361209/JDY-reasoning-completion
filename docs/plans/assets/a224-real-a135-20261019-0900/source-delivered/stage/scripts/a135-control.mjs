import assert from 'node:assert/strict';

// This capability is created only after the exact public plan is admitted.
// A retained result is monotonic; cleanup can close clients/backend but cannot
// regain permission to delete the substrate by passing an older false flag.
export function createA135Control({signal,deadlineAt,now=Date.now,onRetain=()=>{}}){
 assert(signal&&typeof signal.aborted==='boolean'&&typeof signal.addEventListener==='function');
 assert(Number.isFinite(deadlineAt)&&typeof now==='function'&&typeof onRetain==='function');
 let retained=false;
 const markRetain=code=>{retained=true;try{onRetain(typeof code==='string'&&/^A135_[A-Z0-9_]{1,80}$/.test(code)?code:'A135_OUTCOME_RETAIN');}catch{retained=true;}};
 const mustRetain=()=>retained||signal.aborted||now()>=deadlineAt;
 const assertActive=()=>{if(mustRetain()){markRetain('A135_DISPATCH_REFUSED');throw Object.assign(new Error('A135_DISPATCH_REFUSED'),{code:'A135_DISPATCH_REFUSED'});}};
 return Object.freeze({signal,assertActive,markRetain,mustRetain});
}
