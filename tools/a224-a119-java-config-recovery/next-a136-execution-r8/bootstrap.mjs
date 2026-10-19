// One frozen original A136 invocation. Raw legacy values never leave private streams.
import * as fs from 'node:fs/promises';
import {constants} from 'node:fs';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import contract from './contract.json' with {type:'json'};
import failureContract from './failure-report-contract.json' with {type:'json'};
import {executeAssemblyFuture} from '../next-a136/integration-v8/stage/scripts/assembled-entry.mjs';

const PACKAGE=fileURLToPath(new URL('../next-a136/integration-v8/',import.meta.url));
const own=(v,k)=>{const d=v&&typeof v==='object'?Object.getOwnPropertyDescriptor(v,k):null;return d&&Object.hasOwn(d,'value')?d.value:undefined;};
const bool=v=>typeof v==='boolean'?v:null;
const count=(v,max=100000)=>Number.isSafeInteger(v)&&v>=0&&v<=max?v:null;
const require=v=>{if(!v)throw Error('A136_EXECUTION_FAILED_RETAIN');};
const sha=b=>createHash('sha256').update(b).digest('hex');
const signature=s=>['dev','ino','mode','uid','nlink','size','mtimeMs','ctimeMs'].map(k=>s[k]);
const same=(a,b)=>JSON.stringify(signature(a))===JSON.stringify(signature(b));
const list=(v,n)=>Array.isArray(v)&&v.length===n;
const empty=v=>list(v,0);
const allThree=v=>list(v,3)&&v.every(x=>x===true);
async function publicBytes(file,{fsIO=fs,uid=process.getuid()}={}){
 let fd;try{
  const s=await fsIO.lstat(file);require(s.isFile()&&!s.isSymbolicLink()&&s.uid===uid&&s.nlink===1&&!(s.mode&0o022)&&s.size>0&&s.size<=8*1024*1024&&await fsIO.realpath(file)===file);
  fd=await fsIO.open(file,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);require(same(s,await fd.stat()));const b=await fd.readFile();require(b.length===s.size&&same(s,await fd.stat())&&same(s,await fsIO.lstat(file)));return b;
 }finally{if(fd)await fd.close();}
}
export async function verifySourceClosure(proposal,{fsIO=fs,uid=process.getuid()}={}){
 const options={fsIO,uid},closureBytes=await publicBytes(contract.closurePlanPin.path,options);require(sha(closureBytes)===contract.closurePlanPin.sha256&&closureBytes.length===contract.closurePlanPin.bytes);
 const closure=JSON.parse(closureBytes),manifestBytes=await publicBytes(PACKAGE+'RUNTIME-PINS.json',options);require(sha(manifestBytes)===own(proposal,'assemblyManifestSha256'));
 const files=JSON.parse(manifestBytes).files,pins=closure.frozenStagePins;require(list(files,53)&&list(pins,53)&&new Set(files.map(p=>own(p,'path'))).size===53);
 for(const p of pins){require(p.path.startsWith(PACKAGE+'stage/')&&files.filter(f=>own(f,'path')===p.path&&own(f,'realpath')===p.path&&own(f,'sha256')===p.sha256).length===1);const b=await publicBytes(p.path,options);require(sha(b)===p.sha256&&b.length===p.bytes);}
 return Object.freeze({verified:true,count:53});
}

const safeCode=value=>value==='ERR_ASSERTION'?'A136_ASSERTION_FAILED':failureContract.codes.includes(value)?value:'UNCLASSIFIED';
const safePhase=value=>failureContract.phases.includes(value)?value:'UNCLASSIFIED';
// P6 supplies no structured PG SQLSTATE. Never parse messages or export a guessed
// state. Case progress gives only a lower bound, never a synthetic failing site.
function failureRecord(value,{phase='UNCLASSIFIED',stage='BODY_FAILURE',caseLowerBound=null,disposition='OBSERVED_FAILURE'}={}){
 return {phase:safePhase(phase),stage,sourceCode:safeCode(value),caseLowerBound,sqlState:null,disposition};
}
export function projectFailure(raw,cases,caseMapBound){
 const body=own(raw,'body'),primary=own(body,'failure'),fixture=own(body,'fixtureCleanup'),close=own(body,'closeFailures'),abort=own(body,'abort');
 const phase=safePhase(own(primary,'phaseId'));
 const lower=caseMapBound&&phase!=='UNCLASSIFIED'?contract.cases.find((c,i)=>c.phaseId===phase&&cases[i]?.passed!==true)?.id??null:null;
 let firstFailure=primary&&typeof primary==='object'?failureRecord(own(primary,'code'),{phase,stage:lower?'CASE_LOWER_BOUND':'BODY_FAILURE',caseLowerBound:lower}):null;
 const restorationErrors=[],cleanupErrors=[];
 if(own(fixture,'retained')===true){const code=own(fixture,'code');restorationErrors.push(failureRecord(code,{phase,stage:failureContract.stages.includes(own(fixture,'stage'))?own(fixture,'stage'):'FIXTURE_CLEANUP',disposition:typeof code==='string'?'OBSERVED_FAILURE':'RETAINED_UNPROVEN'}));if(!firstFailure&&typeof code==='string')firstFailure=restorationErrors[0];}
 if(Array.isArray(close))for(const entry of close.slice(0,2))cleanupErrors.push(failureRecord(own(entry,'code'),{phase,stage:'PHASE_CLOSE_OR_DRAIN'}));
 const phaseAbort={present:abort!==undefined,closed:bool(own(abort,'closed')),sourceCode:abort===undefined?null:safeCode(own(abort,'code'))};
 if(phaseAbort.present&&phaseAbort.closed!==true)cleanupErrors.push(failureRecord(own(abort,'code'),{phase,stage:'PHASE_ABORT',disposition:phaseAbort.closed===false?'OBSERVED_FAILURE':'RETAINED_UNPROVEN'}));
 if(!firstFailure&&cleanupErrors.length)firstFailure=cleanupErrors[0];
 if(!firstFailure&&own(raw,'error')!==undefined)firstFailure=failureRecord(own(own(raw,'error'),'code'),{stage:'EXECUTION_CATCH'});
 return {firstFailure,restorationErrors,cleanupErrors,phaseAbort};
}

function clauseEvidence(clauses,id){return own(Array.isArray(clauses)?clauses.find(c=>own(c,'id')===id):null,'evidence');}
function responseMatches(e,status){const r=own(e,'response');return own(r,'status')===status&&own(r,'bodyFinished')===true;}
export function project(raw,runId,sourceProof={verified:false,count:0}){
 const body=own(raw,'body'),auth=own(body,'authenticationClosure'),operator=own(auth,'operator'),attempts=own(auth,'attempts'),completed=own(auth,'completed'),fixture=own(body,'fixtureCleanup'),native=own(body,'resourceCleanup');
 const cases=own(body,'caseReceipts'),clauses=own(body,'originalClauseReceipts'),phases=own(body,'phases');
 const caseRows=contract.cases.map((wanted,index)=>{const actual=Array.isArray(cases)?cases[index]:null;return {id:wanted.id,phaseId:wanted.phaseId,passed:own(actual,'id')===wanted.id&&own(actual,'phaseId')===wanted.phaseId&&own(actual,'status')==='PASSED'&&Number.isInteger(own(actual,'generation'))&&own(actual,'generation')>0};});
 const clauseRows=contract.clauses.map(id=>({id,observed:Array.isArray(clauses)&&clauses.filter(c=>own(c,'id')===id&&own(c,'status')==='CONNECTED_OBSERVED').length===1}));
 const wrong=clauseEvidence(clauses,contract.clauses[0]),samePassword=clauseEvidence(clauses,contract.clauses[1]),rename=clauseEvidence(clauses,contract.clauses[2]),ownChange=clauseEvidence(clauses,contract.clauses[3]),denied=clauseEvidence(clauses,contract.clauses[4]),scan=clauseEvidence(clauses,contract.clauses[5]),csv=clauseEvidence(clauses,contract.clauses[6]);
 const rawSuccess=own(raw,'task')==='A136'&&own(raw,'runId')===runId&&own(raw,'originalWholeAccepted')===false&&own(raw,'rootAcceptanceReceiptRequired')===true&&own(body,'mode')==='ACTUAL'&&own(body,'ok')===true&&own(body,'retainResources')!==true&&own(body,'failure')===undefined;
 const fixtureOk=own(fixture,'ok')===true&&own(fixture,'precise')===true&&own(fixture,'fullRowCas')===true&&own(fixture,'backupContentCas')===true;
 const sourceOk=sourceProof.verified===true&&sourceProof.count===53;
 const sourceRestored=rawSuccess&&sourceOk&&fixtureOk;
 const out={schemaVersion:1,kind:'A136_TARGETED_FINITE',task:'A136',ordinal:112,runId,status:'FAILED_RETAIN',ok:false,error:null,fullRuns:0,automaticRetries:0,privateRawContentExported:false,rootAcceptanceReceiptRequired:true,originalWholeAccepted:false,
  cases:caseRows,clauses:clauseRows,executionReturned:rawSuccess,sourceClosureVerified:sourceOk,sourceModuleCount:sourceOk?53:null,
  caseMapBound:own(body,'caseMapId')===contract.caseMapId&&own(body,'caseMapSha256')===contract.caseMapSha256,
  nineCasesPassed:list(cases,9)&&caseRows.every(c=>c.passed)&&own(body,'currentCasesPassed')===true,
  sevenClausesComplete:list(clauses,7)&&clauseRows.every(c=>c.observed)&&own(body,'originalTechnicalClausesComplete')===true&&empty(own(body,'pendingOriginalClauses')),
  twoCasePhasesClosed:list(phases,2)&&phases.every((p,i)=>own(p,'id')===['actor-write','restart-read'][i]&&own(p,'closed')===true),
  fixtureCleanupOk:bool(own(fixture,'ok')),fixtureCleanupPrecise:bool(own(fixture,'precise')),fixtureFullRowCas:bool(own(fixture,'fullRowCas')),backupContentCas:bool(own(fixture,'backupContentCas')),
  authLedgerKnown:own(auth,'unknown')===false&&own(auth,'activeCount')===0&&empty(own(auth,'pendingRequestIds'))&&empty(own(auth,'uncertainRequestIds')),
  authPhasesClosed:list(own(auth,'closedPhases'),3)&&['bootstrap','actor-write','restart-read'].every(p=>auth.closedPhases.filter(x=>x===p).length===1),
  operatorHealthy:own(operator,'operator')==='codex'&&own(operator,'failed')===false,auditWindowStarted:bool(own(auth,'auditWindowStarted')),ownChangePending:bool(own(auth,'ownChangePending')),humanReadinessClaim:bool(own(operator,'humanReadinessClaim')),
  samePasswordRowUnchanged:['passwordHash','version','failedLoginCount'].every(k=>own(own(samePassword,'unchanged'),k)===true)&&responseMatches(samePassword,400),renameSnapshotsImmutable:own(rename,'oldSnapshotImmutable')===true&&list(own(rename,'logIds'),2),wrongLogin401:responseMatches(wrong,401),ownChange200:responseMatches(ownChange,200),deniedReset403:responseMatches(denied,403),csv18FieldParity:own(csv,'fields')===18&&Number.isInteger(own(csv,'userRowCount'))&&csv.userRowCount>=4,
  threePasswordsAbsent:allThree(own(scan,'passwordValuesAbsent')),threeFixedMarkersAbsent:allThree(own(scan,'fixedMarkersAbsent')),secretScanPendingCleared:Array.isArray(clauses)&&clauses.every(c=>own(own(c,'evidence'),'secretScanPending')!==true)&&[wrong,ownChange,denied].every(e=>own(e,'secretScanPending')===false),
  // These fields expressly derive from the exact successful source path, not
  // invented raw report fields or a private-journal projection.
  credentialSlotCommittedBySource:sourceRestored&&own(auth,'ownChangePending')===false&&responseMatches(ownChange,200),fiveAuthRowsProtectedBySource:sourceRestored,zeroOwnedScopesBySource:sourceRestored,displayRestoreBySource:sourceRestored,
  normalUiLoginAttempts:count(own(attempts,'LOGIN'),10),normalUiLoginCompletions:count(own(completed,'LOGIN'),10),localFormAttempts:count(own(attempts,'FORM'),4),localFormCompletions:count(own(completed,'FORM'),4),normalLogoutAttempts:count(own(attempts,'LOGOUT'),9),normalLogoutCompletions:count(own(completed,'LOGOUT'),9),bootstrapAttempts:count(own(attempts,'BOOTSTRAP'),3),bootstrapCompletions:count(own(completed,'BOOTSTRAP'),3),operatorLoginSubmissions:count(own(operator,'normalUiLoginSubmissions'),10),operatorFormSubmissions:count(own(operator,'normalUiLocalPasswordFormSubmissions'),4),apiPasswordSubmissions:count(own(operator,'apiPasswordSubmissions'),0),activeActions:count(own(auth,'activeCount')),pendingActions:Array.isArray(own(auth,'pendingRequestIds'))?count(auth.pendingRequestIds.length):null,uncertainActions:Array.isArray(own(auth,'uncertainRequestIds'))?count(auth.uncertainRequestIds.length):null,businessAttempts:count(own(attempts,'BUSINESS')),businessCompletions:count(own(completed,'BUSINESS')),
  passwordCount:count(own(scan,'passwordCount'),3),checkedAuditRows:count(own(scan,'checkedRows')),caseCount:Array.isArray(cases)?count(cases.length,9):null,clauseCount:Array.isArray(clauses)?count(clauses.length,7):null,phaseCount:Array.isArray(phases)?count(phases.length,2):null,
  nativeClosed:own(native,'closed')===true&&own(native,'runId')===runId,nativeContainerCount:Array.isArray(own(native,'containers'))?count(native.containers.length,2):null,nativeVolumeCount:Array.isArray(own(native,'volumes'))?count(native.volumes.length,2):null,nativeNetworkRemoved:typeof own(native,'network')==='string'&&native.network.length>0,
  privateInputsRemovedBySource:rawSuccess&&sourceOk&&own(native,'closed')===true,
  originalScriptPass:bool(own(body,'originalScriptPass')),fullPass:bool(own(body,'fullPass')),originalCoverageComplete:bool(own(body,'originalCoverageComplete')),unknown:own(auth,'unknown')!==false};
 Object.assign(out,projectFailure(raw,caseRows,out.caseMapBound));
 out.actionObservationBounds={status:out.businessAttempts===null?'UNKNOWN_BUSINESS_ATTEMPTS':'OBSERVED_BUSINESS_ATTEMPTS',maximum:out.businessAttempts===null?null:26+out.businessAttempts};
 const passed=rawSuccess&&contract.passTrue.every(k=>out[k]===true)&&contract.passFalse.every(k=>out[k]===false)&&Object.entries(contract.passCounts).every(([k,n])=>out[k]===n)&&Object.entries(contract.countLimits).every(([k,n])=>Number.isSafeInteger(out[k])&&out[k]>=0&&out[k]<=n)&&out.businessAttempts===out.businessCompletions&&out.businessAttempts>0&&out.checkedAuditRows>=9;
 if(passed){out.status='CURRENT_NINE_PLUS_SEVEN_PASSED';out.ok=true;}else{out.unknown=true;const code=out.firstFailure?.sourceCode??own(own(raw,'error'),'code');out.error=contract.errorCodes.includes(code)?code:'A136_EXECUTION_FAILED_RETAIN';}
 return out;
}
async function writeResult(file,value){let fd;try{fd=await fs.open(file,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);await fd.writeFile(JSON.stringify(value,null,2)+'\n');await fd.sync();}finally{if(fd)await fd.close();}const d=await fs.open(path.dirname(file),constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);try{await d.sync();}finally{await d.close();}}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 const controller=new AbortController();for(const s of ['SIGINT','SIGTERM','SIGHUP'])process.once(s,()=>controller.abort());
 try{
  require(process.argv.length===4&&process.argv[2]==='--spec');const spec=JSON.parse(await fs.readFile(process.argv[3],'utf8'));require(spec.status==='AUTHORIZED_SINGLE_ATTEMPT'&&spec.task==='A136'&&/^[a-f0-9]{32}$/.test(spec.runId));
  const [proposal,ready]=await Promise.all([spec.proposalPin.path,spec.readyPath].map(async p=>JSON.parse(await fs.readFile(p,'utf8'))));let raw,result,sourceProof;
  try{sourceProof=await verifySourceClosure(proposal);raw=await executeAssemblyFuture({proposal,approvalFile:spec.approvalPin.path,ready,signal:controller.signal,onHumanReady:async()=>{}});result=project(raw,spec.runId,sourceProof);}catch(error){result=project(raw,spec.runId,sourceProof);result.firstFailure??=failureRecord(own(error,'code')??own(error,'message'),{stage:'EXECUTION_CATCH'});result.error??='A136_EXECUTION_FAILED_RETAIN';}
  await writeResult(spec.outputRoot+'/evidence/A136-RESULT.json',result);process.exitCode=result.ok?0:1;
 }catch{process.exitCode=1;}
}
