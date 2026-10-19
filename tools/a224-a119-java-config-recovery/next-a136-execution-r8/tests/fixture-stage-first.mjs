// One new affected pure group. Extract functions from public source; no app import.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const base=path.join(root,'..','next-a136-execution-r7');
const checks=[],startedNs=process.hrtime.bigint();
const pin=file=>{const b=fs.readFileSync(file);return {path:file,sha256:createHash('sha256').update(b).digest('hex'),bytes:b.length};};
const put=(file,value)=>{const fd=fs.openSync(file,fs.constants.O_WRONLY|fs.constants.O_CREAT|fs.constants.O_EXCL|fs.constants.O_NOFOLLOW,0o600);try{fs.writeFileSync(fd,JSON.stringify(value,null,2)+'\n');fs.fsyncSync(fd);}finally{fs.closeSync(fd);}};
const need=(condition,label)=>{if(!condition)throw Object.assign(Error('FIXTURE_STAGE_CHECK_FAILED'),{check:label});checks.push(label);};
const first=path.join(root,'evidence','fixture-stage-FIRST.json');
try{
 const sourcePins=['bootstrap.mjs','launch.py','contract.json','candidate-source-closure.json','failure-report-contract.json','tests/fixture-stage-first.mjs'].map(n=>pin(path.join(root,n)));
 sourcePins.push(...['bootstrap.mjs','launch.py','failure-report-contract.json'].map(n=>pin(path.join(base,n))));
 put(path.join(root,'evidence','fixture-stage-SOURCE-PINS-FIRST.json'),{sourcePins});
 const source=fs.readFileSync(path.join(root,'bootstrap.mjs'),'utf8'),old=fs.readFileSync(path.join(base,'bootstrap.mjs'),'utf8');
 const contract=JSON.parse(fs.readFileSync(path.join(root,'contract.json'),'utf8')),policy=JSON.parse(fs.readFileSync(path.join(root,'failure-report-contract.json'),'utf8'));
 const stages=['FIXTURE_CLEANUP_ENTRY','FIXTURE_CLEANUP_BACKUP_IDENTITY_DIGEST','FIXTURE_CLEANUP_DEPENDENCIES','FIXTURE_CLEANUP_BACKUP_CAS','FIXTURE_CLEANUP_ROWS_AUTH_CAS','FIXTURE_CLEANUP_DISPLAY_FINAL_ZERO'];
 need(stages.every(s=>policy.stages.filter(v=>v===s).length===1),'SIX_FIXED_STAGES_SINGLE_ALLOWLIST_MEMBERS');
 const helpers=source.slice(source.indexOf('const own='),source.indexOf('async function publicBytes'));
 const body=source.slice(source.indexOf('const safeCode='),source.indexOf('function clauseEvidence')).replaceAll('export function ','function ');
 const projectFailure=new Function('contract','failureContract',helpers+body+';return projectFailure;')(contract,policy);
 for(const stage of stages){
  const value=projectFailure({body:{fixtureCleanup:{retained:true,code:'A136_BACKUP_CONTENT_CAS',stage}}},[],false);
  need(value.restorationErrors.length===1&&value.restorationErrors[0].stage===stage&&value.firstFailure.stage===stage,'PRESERVE_'+stage);
 }
 const unknown=projectFailure({body:{fixtureCleanup:{retained:true,code:'A136_BACKUP_CONTENT_CAS',stage:'SYNTHETIC_PRIVATE_UNFROZEN_STAGE'}}},[],false);
 need(unknown.restorationErrors[0].stage==='FIXTURE_CLEANUP','UNKNOWN_STAGE_FALLBACK_TO_OLD_FIXED_STAGE');
 const fixture={retained:true,code:'A136_BACKUP_CONTENT_CAS'};Object.defineProperty(fixture,'stage',{get(){throw Error('SYNTHETIC_PRIVATE_GETTER');}});
 need(projectFailure({body:{fixtureCleanup:fixture}},[],false).restorationErrors[0].stage==='FIXTURE_CLEANUP','STAGE_GETTER_NOT_READ_FALLS_BACK');
 const rows=contract.cases.map((r,index)=>({...r,passed:index<7}));
 const result=projectFailure({body:{failure:{phaseId:'restart-read',code:'ERR_ASSERTION'},fixtureCleanup:{retained:true,stage:stages[3],code:'A136_BACKUP_CONTENT_CAS'},closeFailures:[{code:'A136_FENCE_DRAIN_UNKNOWN'}],abort:{closed:false,code:'A136_ACTION_PHASE_UNKNOWN'}}},rows,true);
 need(result.firstFailure.sourceCode==='A136_ASSERTION_FAILED'&&result.firstFailure.stage==='CASE_LOWER_BOUND'&&result.firstFailure.caseLowerBound===contract.cases[7].id&&result.restorationErrors[0].stage===stages[3],'FIXTURE_STAGE_NEVER_OVERWRITES_PRIMARY');
 need(result.cleanupErrors.length===2&&result.cleanupErrors[0].stage==='PHASE_CLOSE_OR_DRAIN'&&result.cleanupErrors[1].stage==='PHASE_ABORT'&&result.phaseAbort.closed===false,'CLEANUP_AND_ABORT_CHANNELS_UNCHANGED');
 need(!JSON.stringify(unknown).includes('SYNTHETIC_PRIVATE')&&[result.firstFailure,...result.restorationErrors,...result.cleanupErrors].every(r=>r.sqlState===null),'NO_RAW_STAGE_AND_NO_GUESSED_SQLSTATE');
 const pass=text=>text.slice(text.indexOf(' const passed='),text.indexOf('\n if(passed)',text.indexOf(' const passed=')));
 need(pass(source)===pass(old),'ORIGINAL_PRODUCER_PASS_EXPRESSION_BYTE_IDENTICAL');
 const launch=fs.readFileSync(path.join(root,'launch.py'),'utf8'),oldLaunch=fs.readFileSync(path.join(base,'launch.py'),'utf8');
 const passReceiver=text=>text.slice(text.indexOf("    if value['ok']:"),text.indexOf('\n    return value',text.indexOf("    if value['ok']:")));
 need(passReceiver(launch)===passReceiver(oldLaunch),'ORIGINAL_RECEIVER_PASS_FAILED_TAIL_BYTE_IDENTICAL');
 const receipt={schemaVersion:1,kind:'A136_WR8_FIXTURE_STAGE_FIRST_PURE',status:'PASS',checkCount:checks.length,checks,attempts:1,automaticRetries:0,elapsedSeconds:Number(process.hrtime.bigint()-startedNs)/1e9,sourcePins,actualRuns:0,applicationImports:0,native:0,database:0,browser:0,privateContentReads:0,old26Reruns:0,old9Plus7Runs:0};
 put(first,receipt);console.log(JSON.stringify({status:'PASS',checks:checks.length,attempts:1,actualRuns:0}));
}catch(error){
 put(first,{schemaVersion:1,kind:'A136_WR8_FIXTURE_STAGE_FIRST_PURE',status:'FAIL',completedChecks:checks,firstFailureCode:typeof error?.check==='string'?error.check:'PURE_SOURCE_STAGE_UNEXPECTED_FAILURE',attempts:1,automaticRetries:0,actualRuns:0});
 console.log(JSON.stringify({status:'FAIL',attempts:1}));process.exitCode=1;
}
