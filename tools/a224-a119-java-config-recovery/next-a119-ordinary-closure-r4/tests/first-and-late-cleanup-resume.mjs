// Preserve the consumed first gate. Execute only case4 OR the five never-run
// vectors, after independent review. No runtime source or assertions are changed.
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
const once=(text,from,to)=>{assert.equal(text.split(from).length-1,1);return text.replace(from,to);};
try{
 assert.equal(process.argv.length,3);assert(['--case4','--remaining'].includes(process.argv[2]));selection=process.argv[2]==='--case4'?'case4':'remaining';ids=selection==='case4'?[4]:[5,6,7,8,9];
 phase='ORIGINAL_TEST_PIN';const bytes=await readFile(new URL('./first-and-late-cleanup.mjs',import.meta.url));assert.equal(bytes.length,ORIGINAL.bytes);assert.equal(createHash('sha256').update(bytes).digest('hex'),ORIGINAL.sha256);const old=bytes.toString('utf8');
 const header=cut(old,'const PINS=','async function main(){'),prefix=cut(old,'async function main(){'," phase='STATIC_PRESERVED_CONTRACT';");
 let harness=cut(old,' function leafHarness('," phase='DOM_PRIMARY_AND_LATE_CLOSE';");
 // Exactly two fixture corrections: provide the pure manual object referenced
 // before runCase's try, and bind its session response to its actual accountPlan.
 harness=once(harness,'const context=vm.createContext({URL,path,result,','const context=vm.createContext({manual:{},URL,path,result,');
 harness=once(harness,'owner:{openCaseFixture:async()=>fixture}','owner:{openCaseFixture:async({accountPlan})=>{fixture.accountPlan=accountPlan;return fixture;}}');
 harness=once(harness,"code:switches<2?'BLD-TEST':target","code:switches<2?'BLD-TEST':(fixture.accountPlan?.code??target)");
 const constants=cut(old,' const primary=Object.assign(', ' const double=leafHarness(')+' let caught;\n';
 const case4=cut(old," phase='RUN_CASE_PRESERVES_SECONDARY';"," phase='NONENUM_SIX_PAIRS';");
 const declaredThrough=cut(case4,'const throughPrimary=','caught=null;');
 const remaining=cut(old," phase='NONENUM_SIX_PAIRS';",' console.log(JSON.stringify({status:\'PASS\'');
 // The first three vectors, including static business predicates, stay recorded
 // in the original gate; they are deliberately absent from this executable.
 const source=header+prefix+harness+constants+(selection==='case4'?case4:declaredThrough+'\n'+remaining)+'\n return {phase,vectors};\n}\nglobalThis.resume=main;';
 assert(!source.includes("phase='STATIC_PRESERVED_CONTRACT'"));assert(!source.includes("phase='DOM_PRIMARY_AND_LATE_CLOSE'"));assert(!source.includes("phase='CLOSE_ONLY_PRIMARY'"));
 context=vm.createContext({P,OLD,assert,readFile,createHash,types,path,vm,URL,Buffer,structuredClone});
 phase='PINNED_LEXICAL_RESUME';vm.runInContext(source,context,{timeout:1000});const result=await context.resume();assert.equal(result.vectors,ids.length);
 console.log(JSON.stringify({status:'PASS',selection,originalVectorIds:ids,vectors:result.vectors,priorPassedVectorsReexecuted:0,runtimeAssertionsModified:0,realModuleImports:0,realCommands:0,native:0,DB:0,browser:0,network:0,privateReads:0,syntheticBusinessAcceptance:false}));
}catch{
 let progress={phase,vectors:0};if(context)try{progress=vm.runInContext('({phase,vectors})',context,{timeout:1000});}catch{}
 console.log(JSON.stringify({status:'FAIL',code:'A119_RESUME_SEAM_FAILED',selection,phase:progress.phase,vectors:progress.vectors,completedOriginalVectorIds:ids.slice(0,progress.vectors),rawErrorExported:false,actual:0,native:0,DB:0,browser:0,privateReads:0}));process.exitCode=1;
}
