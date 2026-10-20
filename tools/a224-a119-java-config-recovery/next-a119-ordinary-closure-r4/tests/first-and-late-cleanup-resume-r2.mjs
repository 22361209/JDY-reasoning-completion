// Continuation after original vectors1-5 passed. Keep all consumed tests and
// receipts immutable. One in-memory assert injection; runtime/expectations same.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {types} from 'node:util';
import path from 'node:path';
import vm from 'node:vm';
const P=new URL('../',import.meta.url),OLD=new URL('../../../a224-real-a119-ui/stage/',import.meta.url);
const ORIGINAL={sha256:'e3b4b63fdffca4ca3907d22d55679a03adca756ef14e3b92c550af7cb648da68',bytes:19410};
let phase='ARGUMENTS',context,selection=null,ids=[];
const cut=(text,start,end)=>{const a=text.indexOf(start),b=text.indexOf(end,a+start.length);assert(a>=0&&b>a);return text.slice(a,b);};
try{
 assert.equal(process.argv.length,3);assert(['--case6','--remaining'].includes(process.argv[2]));selection=process.argv[2]==='--case6'?'case6':'remaining';ids=selection==='case6'?[6]:[7,8,9];
 phase='ORIGINAL_TEST_PIN';const bytes=await readFile(new URL('./first-and-late-cleanup.mjs',import.meta.url));assert.equal(bytes.length,ORIGINAL.bytes);assert.equal(createHash('sha256').update(bytes).digest('hex'),ORIGINAL.sha256);const old=bytes.toString('utf8');
 const header=cut(old,'const PINS=','async function main(){'),prefix=cut(old,'async function main(){'," phase='STATIC_PRESERVED_CONTRACT';");
 const constants=cut(old,' const primary=Object.assign(', ' const double=leafHarness(')+' let caught;\n';
 let case6=cut(old," phase='ENTRY_PRIMARY_BEFORE_CLOSE';"," phase='NATIVE_EMIT_SECONDARY';");
 const missing='entryContext=vm.createContext({plan:entryPlan,';assert.equal(case6.split(missing).length-1,1);
 case6=case6.replace(missing,'entryContext=vm.createContext({assert,plan:entryPlan,');
 const remaining=cut(old," phase='NATIVE_EMIT_SECONDARY';",' console.log(JSON.stringify({status:\'PASS\'');
 // Every assertion below is its original pinned block. Vectors1-5 and the
 // unused leafHarness are deliberately not present in this executable.
 const source=header+prefix+constants+(selection==='case6'?case6:remaining)+'\n return {phase,vectors};\n}\nglobalThis.resume=main;';
 for(const passed of ['STATIC_PRESERVED_CONTRACT','DOM_PRIMARY_AND_LATE_CLOSE','CLOSE_ONLY_PRIMARY','RUN_CASE_PRESERVES_SECONDARY','NONENUM_SIX_PAIRS'])assert(!source.includes("phase='"+passed+"'"));
 context=vm.createContext({P,OLD,assert,readFile,createHash,types,path,vm,URL,Buffer,structuredClone});
 phase='PINNED_LEXICAL_RESUME';vm.runInContext(source,context,{timeout:1000});const result=await context.resume();assert.equal(result.vectors,ids.length);
 console.log(JSON.stringify({status:'PASS',selection,originalVectorIds:ids,vectors:result.vectors,priorPassedVectorsReexecuted:0,runtimeAssertionsModified:0,realModuleImports:0,realCommands:0,native:0,DB:0,browser:0,network:0,privateReads:0,syntheticBusinessAcceptance:false}));
}catch{
 let progress={phase,vectors:0};if(context)try{progress=vm.runInContext('({phase,vectors})',context,{timeout:1000});}catch{}
 console.log(JSON.stringify({status:'FAIL',code:'A119_RESUME_SEAM_FAILED',selection,phase:progress.phase,vectors:progress.vectors,completedOriginalVectorIds:ids.slice(0,progress.vectors),rawErrorExported:false,actual:0,native:0,DB:0,browser:0,privateReads:0}));process.exitCode=1;
}
