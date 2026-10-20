import assert from 'node:assert/strict';
import {types} from 'node:util';

const bindings=new WeakMap();
const phases=['ROUTE_INSTALLED','CAPTURED','UPSTREAM_READY','SWITCH_MARKED','RELEASE_REQUESTED','RESPONSE_RELEASE_STARTED','RESPONSE_RELEASE_SETTLED','HANDLER_DRAINED','MAIN_FRAME_NAVIGATED','ORIGINAL_TERMINAL','DEADLINE','CLOSE_STARTED','CLOSE_FINISHED'];
const flags=['captured','upstreamValidated','switchMarked','releaseRequested','responseReleaseStarted','responseReleaseSettled','handlerDrained','mainFrameNavigated','deadlineReached'];
const keys=['kind','seq','phase','elapsedMs',...flags,'terminal','deadlinePhase'];
const failure=()=>Object.assign(new Error('A119_LATE_DIAGNOSTIC_UNPROVEN'),{code:'A119_LATE_DIAGNOSTIC_UNPROVEN'});
export function publicA119LateReadDiagnostic(row){
 assert(row&&typeof row==='object'&&!types.isProxy(row)&&Object.getPrototypeOf(row)===Object.prototype);
 const ds=Object.getOwnPropertyDescriptors(row);assert.deepEqual(Reflect.ownKeys(ds).sort(),[...keys].sort());
 for(const k of keys)assert(ds[k].enumerable&&Object.hasOwn(ds[k],'value'));
 assert.equal(row.kind,'A119_LATE_READ');assert(Number.isInteger(row.seq)&&row.seq>0&&row.seq<=32);assert(phases.includes(row.phase));assert(Number.isInteger(row.elapsedMs)&&row.elapsedMs>=0&&row.elapsedMs<=300000);
 for(const k of flags)assert.equal(typeof row[k],'boolean');
 assert(['NONE','FINISHED','ABORTED_DURING_SWITCH','FAILED_OTHER'].includes(row.terminal));assert(row.deadlinePhase===null||phases.includes(row.deadlinePhase));
 assert.equal(row.deadlineReached,row.deadlinePhase!==null);
 return Object.fromEntries(keys.map(k=>[k,row[k]]));
}
// One binding belongs to the exact native Page obtained by the owner. The queue
// never delays browser operations; its durable completion is required at close.
export function registerA119LateReadDiagnostics(page,{onRecord,onFailure}){
 assert(page&&typeof page==='object'&&!bindings.has(page));assert.equal(typeof onRecord,'function');assert.equal(typeof onFailure,'function');
 let chain=Promise.resolve(),failed=false,released=false,sealed=false,started=false,sequence=0,releasePromise;
 const markFailed=()=>{if(!failed){failed=true;try{onFailure();}catch{ /* drain still refuses */ }}};
 const drain=async()=>{for(;;){const tail=chain;await tail;if(failed)throw failure();if(tail===chain)return;}};
 const binding={
  begin(){if(sealed||released||started)throw failure();started=true;const tick=performance.now();return {
   record(phase,state){if(failed)return;let row;try{if(sealed||released)throw failure();row=publicA119LateReadDiagnostic({kind:'A119_LATE_READ',seq:++sequence,phase,elapsedMs:Math.floor(performance.now()-tick),...state});}catch{markFailed();return;}
    chain=chain.then(async()=>{if(failed)return;try{await onRecord(row);}catch{markFailed();}});},
   drain
  };},
  drain,
  release(){if(!releasePromise){sealed=true;releasePromise=(async()=>{await drain();assert.equal(bindings.get(page),binding);released=true;bindings.delete(page);})();}return releasePromise;}
 };
 bindings.set(page,binding);return Object.freeze({drain:()=>binding.drain(),release:()=>binding.release()});
}
export function beginA119LateReadDiagnostics(page){return bindings.get(page)?.begin()??null;}
