// Existing driver owns all business, normal UI authentication and native cleanup.
// Legacy streams belong to the Python parent's exclusive private descriptors.
import * as fs from 'node:fs/promises';
import {constants} from 'node:fs';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {runApprovedDocument} from '../next-a220-inspection/scripts/run-approved-document.mjs';

const DOMAINS=['sales','purchase','inventory','production'];
const ROLES=['R','RC','RA','RV','RD','EMPTY','ADMIN'];
const ERRORS=new Set(['DOCUMENT_CANCELLED','DOCUMENT_TARGET_FAILED','DOCUMENT_NORMAL_UI_OPERATION_FAILED','DOCUMENT_SQL_OUTCOME_UNKNOWN','DOCUMENT_FENCE_UNKNOWN','DOCUMENT_READINESS_UNKNOWN','DOCUMENT_SUBSTRATE_READINESS_TIMEOUT','DOCUMENT_CURRENT_JAR_HEALTH_TIMEOUT','DOCUMENT_LEAF_RESULT_REQUIRED','DOCUMENT_PRE_NATIVE_PRIVATE_CLEANUP_FAILED']);
const own=(v,k)=>{const d=v&&typeof v==='object'?Object.getOwnPropertyDescriptor(v,k):null;return d&&Object.hasOwn(d,'value')?d.value:undefined;};
const bool=v=>typeof v==='boolean'?v:null;
const count=(v,max)=>Number.isSafeInteger(v)&&v>=0&&v<=max?v:null;
const array=v=>Array.isArray(v)?v:[];

export function project(raw,runId){
 const e=own(raw,'evidence'),leaf=own(raw,'outcome'),manual=own(e,'manual'),operator=own(manual,'operator'),native=own(e,'native');
 const rows=array(own(leaf,'matrix')).slice(0,29).map(row=>({domain:DOMAINS.includes(own(row,'domain'))?own(row,'domain'):null,role:ROLES.includes(own(row,'role'))?own(row,'role'):null,ok:bool(own(row,'ok'))}));
 const exact28=rows.length===28&&new Set(rows.map(r=>r.domain+'/'+r.role)).size===28&&rows.every(r=>r.domain&&r.role&&r.ok===true);
 const cleanup=array(own(leaf,'cleanup'));
 const out={schemaVersion:1,kind:'A220_TARGETED_FINITE',task:'A220',runId,status:'FAILED_RETAIN',ok:false,
  started:own(e,'started')===true,admitted:own(e,'admitted')===true,bodyEntered:own(e,'bodyEntered')===true,
  closed:own(e,'closed')===true&&own(own(raw,'cleanup'),'closed')===true,
  unknown:own(e,'unknown')!==false,
  actors:{created:count(own(e,'createdActors'),8),remaining:count(own(e,'actorsRemaining'),8)},
  authentication:{normalUiLogins:count(own(manual,'normalUiLoginCount'),26),loginSubmissions:count(own(operator,'normalUiLoginSubmissions'),26),voidSubmissions:count(own(operator,'normalUiVoidSubmissions'),3),humanLogins:count(own(manual,'humanLoginCount'),0),apiPasswordSubmissions:count(own(manual,'apiPasswordSubmissions'),0),operatorFailed:bool(own(operator,'failed'))},
  matrix:{count:count(own(own(e,'result'),'matrix'),28),passed:rows.filter(r=>r.ok===true).length,exact28,rows},
  nativeCleanup:{closed:bool(own(native,'closed')),containerCount:Array.isArray(own(native,'containers'))?count(own(native,'containers').length,2):null,volumeCount:Array.isArray(own(native,'volumes'))?count(own(native,'volumes').length,2):null,networkRemoved:typeof own(native,'network')==='string'&&own(native,'network').length>0},
  leafCleanup:{clientsClosed:bool(own(leaf,'clientsClosed')),unknownWrite:bool(own(leaf,'unknownWrite')),recoveryFailed:bool(own(leaf,'recoveryFailed')),ownedRolesRemoved:bool(own(leaf,'ownedRolesRemoved')),fixtureCount:Array.isArray(own(leaf,'cleanup'))?count(cleanup.length,1):null,fixturesOk:cleanup.length===1&&cleanup.every(row=>own(row,'ok')===true),privateInputsRemoved:own(raw,'privateInputsRemoved')===true,privateInputsRetained:own(raw,'privateInputsRetained')===true},
  error:null,fullRuns:0,automaticRetries:0,privateRawContentExported:false};
 const a=out.authentication,n=out.nativeCleanup,l=out.leafCleanup;
 const passed=own(raw,'ok')===true&&own(raw,'task')==='A220'&&own(e,'task')==='A220'&&own(native,'runId')===runId&&own(own(raw,'cleanup'),'formalWrites')===0&&out.started&&out.admitted&&out.bodyEntered&&out.closed&&!out.unknown&&own(e,'frontendListening')===false&&own(e,'proxyClients')===0&&out.actors.created===8&&out.actors.remaining===0&&a.normalUiLogins===26&&a.loginSubmissions===26&&a.voidSubmissions===3&&a.humanLogins===0&&a.apiPasswordSubmissions===0&&a.operatorFailed===false&&out.matrix.count===28&&exact28&&n.closed===true&&n.containerCount===2&&n.volumeCount===2&&n.networkRemoved&&l.clientsClosed===true&&l.unknownWrite===false&&l.recoveryFailed===false&&l.ownedRolesRemoved===true&&l.fixtureCount===1&&l.fixturesOk&&l.privateInputsRemoved&&!l.privateInputsRetained;
 if(passed){out.status='PASSED';out.ok=true;}else{out.unknown=true;const code=own(own(raw,'error'),'code');out.error=ERRORS.has(code)?code:'DOCUMENT_TARGET_FAILED';}
 return out;
}

async function writeResult(file,value){
 const fd=await fs.open(file,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);
 try{await fd.writeFile(JSON.stringify(value,null,2)+'\n');await fd.sync();}finally{await fd.close();}
 const directory=await fs.open(path.dirname(file),constants.O_RDONLY|constants.O_NOFOLLOW);
 try{await directory.sync();}finally{await directory.close();}
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
 let spec;
 try{
  if(process.argv.length!==4||process.argv[2]!=='--spec')throw Error();
  spec=JSON.parse(await fs.readFile(process.argv[3],'utf8'));
  if(spec.status!=='AUTHORIZED_SINGLE_ATTEMPT'||spec.task!=='A220'||!(/^[a-f0-9]{32}$/.test(spec.runId)))throw Error();
  const [proposal,approval,ready]=await Promise.all([spec.proposalPin.path,spec.approvalPin.path,spec.readyPath].map(async p=>JSON.parse(await fs.readFile(p,'utf8'))));
  let result;
  try{result=project(await runApprovedDocument({proposal,approval,ready,approvalFile:spec.approvalPin.path,onHumanHandoff:async()=>{}}),spec.runId);}
  catch{result=project(null,spec.runId);result.error='A220_BOOTSTRAP_FAILED_RETAIN';}
  await writeResult(spec.outputRoot+'/evidence/A220-RESULT.json',result);
  process.exitCode=result.ok?0:1;
 }catch{process.exitCode=1;}
}
