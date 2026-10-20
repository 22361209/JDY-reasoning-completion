// Fixed two-arm synthetic observation. Importing this file starts no resources.
import * as fs from 'node:fs/promises';
import {constants} from 'node:fs';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {ARMS,GUARD_REJECTION_REASONS,API_REJECTION_REASONS,fixedProtocol,createSyntheticService,runArm,classifyPair} from '../next-a119-ui-minimal-r3/two-arm-candidate.mjs';
import {createOwnedFrontend} from '../../a224-a119-browser-handoff/stage/scripts/helpers/owned-frontend.mjs';

const need=x=>{if(!x)throw Error('A119_MINIMAL_BOOTSTRAP_REFUSED');};
const hash=b=>createHash('sha256').update(b).digest('hex');
const own=(x,k)=>{const d=x&&typeof x==='object'?Object.getOwnPropertyDescriptor(x,k):null;return d&&'value'in d?d.value:undefined;};
const b=x=>typeof x==='boolean'?x:null;
const n=(x,max=65)=>Number.isSafeInteger(x)&&x>=0&&x<=max?x:null;
const FLAGS=['oldSession','upstreamReady','switchMarked','reloaded','targetSession','released','targetEmpty'];
const CLOSURE=['observer','scopeObserver','context','browser','gate','frontend','guard','upstream','portsFree'];
const COUNTS=['accepted','rejected','invalidUpstream','errors','apiAccepted','apiRejected'];
const CODE=new Set(['A119_MINIMAL_CONTRACT','A119_MINIMAL_TIMEOUT','A119_MINIMAL_ORIGIN','A119_MINIMAL_INPUT','A119_MINIMAL_RESERVED_PORT','A119_MINIMAL_GUARD_INPUT','A119_MINIMAL_STREAM_CLOSE','A119_MINIMAL_SERVER_CLOSE','A119_MINIMAL_FRONTEND_REQUIRED','A119_MINIMAL_HTML_ONLY','A119_MINIMAL_START_ONCE','A119_MINIMAL_OPEN_ONCE','A119_MINIMAL_BOUND_URL','A119_MINIMAL_SWITCH','A119_MINIMAL_GATE_CLOSE','A119_MINIMAL_FRONT_CLOSE','A119_MINIMAL_ARM','A119_MINIMAL_LAUNCH_INPUT','A119_MINIMAL_OPERATION_TIMEOUT','A119_MINIMAL_CLOSURE_UNPROVEN','A119_MINIMAL_OLD_SESSION','A119_MINIMAL_READY','A119_MINIMAL_TARGET_SESSION','A119_MINIMAL_GATE_RELEASE','A119_MINIMAL_TARGET_EMPTY','A119_MINIMAL_BROWSER_CLOSE','A119_MINIMAL_PORTS','A119_MINIMAL_REFUSED']);
const TERMINALS=new Set(['NONE','FINISHED','FAILED_ABORTED']);
const OBSERVER_CODES=new Set(['NONE','A119_OBSERVER_CANCELLED','A119_OBSERVER_REQUEST_SHAPE','A119_OBSERVER_REQUEST_DUPLICATE','A119_OBSERVER_TERMINAL_DUPLICATE','A119_OBSERVER_TERMINAL_IDENTITY','A119_OBSERVER_TERMINAL_FAILURE','A119_OBSERVER_TERMINAL_SHAPE','A119_OBSERVER_CDP_REDIRECT','A119_OBSERVER_CDP_FRAME_LOADER','A119_OBSERVER_CDP_DUPLICATE','A119_OBSERVER_CDP_SHAPE','A119_OBSERVER_CDP_TERMINAL_DUPLICATE','A119_OBSERVER_CDP_TERMINAL_FAILURE','A119_OBSERVER_CDP_TYPE','A119_OBSERVER_EARLY_DETACH','A119_OBSERVER_SETUP','A119_OBSERVER_LISTENER_CLOSE','A119_OBSERVER_DISABLE','A119_OBSERVER_DETACH','A119_OBSERVER_CLOSE_TIMEOUT','A119_OBSERVER_CLOSE_UNPROVEN','A119_OBSERVER_CAPTURE_MISSING','A119_OBSERVER_CDP_AMBIGUOUS']);
const code=(v,set)=>v===null?null:set.has(v)?v:'UNRECOGNIZED';
function terminal(raw){return {failedCount:n(own(raw,'failedCount'),2),finishedCount:n(own(raw,'finishedCount'),2),terminal:TERMINALS.has(own(raw,'terminal'))?own(raw,'terminal'):null,failed:b(own(raw,'failed')),failureCode:code(own(raw,'failureCode'),OBSERVER_CODES),proven:b(own(raw,'proven'))};}
export function projectCell(raw,arm){
 need(ARMS.includes(arm)&&own(raw,'arm')===arm);
 const observer=own(raw,'preCleanupObserver'),scope=own(raw,'preCleanupScopeObservation');
 return {arm,deadlineMs:own(raw,'deadlineMs')===15000?15000:null,
  flags:Object.fromEntries(FLAGS.map(k=>[k,b(own(own(raw,'flags'),k))])),
  originalCaptured:b(own(observer,'originalCaptured')),observerFailed:b(own(observer,'failed')),observerFailureCode:code(own(observer,'failureCode'),OBSERVER_CODES),
  originalResourceType:['NONE','FETCH','XHR'].includes(own(observer,'originalResourceType'))?own(observer,'originalResourceType'):null,
  pageTerminal:terminal(own(observer,'page')),contextTerminal:terminal(own(observer,'context')),
  cdpTerminal:TERMINALS.has(own(own(observer,'cdp'),'candidateTerminal'))?own(own(observer,'cdp'),'candidateTerminal'):null,
  cdpCandidateProven:b(own(own(observer,'cdp'),'candidateProven')),
  scopeObservedRequests:n(own(scope,'observedRequests')),scopeViolations:n(own(scope,'violations')),scopeInScope:b(own(scope,'inScope')),
  normalProxyConfigured:b(own(raw,'normalProxyConfigured')),loopbackProxyConfigured:b(own(raw,'loopbackProxyConfigured')),
  noDirectBypassProven:false,originalTerminalProven:b(own(raw,'originalTerminalProven')),
  closure:Object.fromEntries(CLOSURE.map(k=>[k,b(own(own(raw,'closure'),k))])),allClosed:b(own(raw,'allClosed')),networkValid:b(own(raw,'networkValid')),
  requestCounts:Object.fromEntries(COUNTS.map(k=>[k,n(own(own(raw,'requestCounts'),k))])),routeRefused:n(own(raw,'routeRefused')),
  guardRejectionReasons:Object.fromEntries(GUARD_REJECTION_REASONS.map(k=>[k,n(own(own(raw,'guardRejectionReasons'),k))])),
  apiRejectionReasons:Object.fromEntries(API_REJECTION_REASONS.map(k=>[k,n(own(own(raw,'apiRejectionReasons'),k))])),
  guardRejectionSumMatches:b(own(raw,'guardRejectionSumMatches')),apiRejectionSumMatches:b(own(raw,'apiRejectionSumMatches')),
  code:code(own(raw,'code'),CODE),validContrastCell:b(own(raw,'validContrastCell')),proxyTerminalNeverAccepted:b(own(raw,'proxyTerminalNeverAccepted')),
  businessAcceptance:false,historicalUnknownCleared:false,reuseApproved:false};
}
function validCell(c){
 return c.validContrastCell===true&&c.deadlineMs===15000&&Object.values(c.flags).every(x=>x===true)&&Object.values(c.closure).every(x=>x===true)
  &&c.allClosed===true&&c.networkValid===true&&c.originalCaptured===true&&c.observerFailed===false&&c.normalProxyConfigured===true&&c.loopbackProxyConfigured===true
  &&c.scopeInScope===true&&c.scopeViolations===0&&c.scopeObservedRequests>0&&c.routeRefused===0&&c.proxyTerminalNeverAccepted===true
  &&Object.values(c.requestCounts).every(x=>Number.isSafeInteger(x))&&['rejected','invalidUpstream','errors','apiRejected'].every(k=>c.requestCounts[k]===0)
  &&c.guardRejectionSumMatches===true&&c.apiRejectionSumMatches===true
  &&Object.values(c.guardRejectionReasons).every(x=>Number.isSafeInteger(x))&&Object.values(c.apiRejectionReasons).every(x=>Number.isSafeInteger(x))
  &&Object.values(c.guardRejectionReasons).reduce((a,b)=>a+b,0)===c.requestCounts.rejected&&Object.values(c.apiRejectionReasons).reduce((a,b)=>a+b,0)===c.requestCounts.apiRejected
  &&(c.code===null||c.code==='A119_MINIMAL_OPERATION_TIMEOUT'&&c.originalTerminalProven===false);
}
export async function dispatchPair(scope,{chromium,createService=createSyntheticService,executeArm=runArm,signal,onCell=async()=>{}}={}){
 const protocol=fixedProtocol(scope.protocol),cells=[];let classification='INCONCLUSIVE_INVALID';
 const launchOptions={executablePath:scope.browserExecutable,args:['--disable-background-networking','--disable-quic','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],env:{HOME:process.env.HOME,LANG:'C.UTF-8',PATH:process.env.PATH,TMPDIR:'/private/tmp'}};
 for(const arm of ARMS){
  signal?.throwIfAborted();const service=createService(protocol,{createFrontend:createOwnedFrontend});
  const raw=await executeArm({arm,protocol,chromium,service,launchOptions,signal});const projected=projectCell(raw,arm);
  projected.validContrastCell=validCell(projected);cells.push(projected);await onCell(projected);
  if(!projected.validContrastCell)break; // No second arm after invalid setup or closure; never a third arm.
 }
 if(cells.length===2)classification=classifyPair(cells);
 return {schemaVersion:1,kind:'A119_TWO_ARM_MINIMAL_OBSERVATION',task:'A119',diagnosticId:scope.diagnosticId,
  status:cells.length===2&&cells.every(c=>c.validContrastCell)?'PAIR_OBSERVED':'INCOMPLETE_RETAIN',classification,cells,
  armsAttempted:cells.length,observationsComplete:cells.length===2&&cells.every(c=>c.validContrastCell),
  allOwnedClosuresProven:cells.length>0&&cells.every(c=>c.allClosed===true&&Object.values(c.closure).every(x=>x===true)),
  noDirectBypassProven:false,hostGuardRequired:false,businessAccepted:false,wholeOrdinalAccepted:false,historicalUnknownCleared:false,
  credentials:0,databaseRedis:0,businessRuns:0,fullRuns:0,automaticRetries:0,privateRawContentExported:false};
}
async function put(file,value){const fd=await fs.open(file,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);try{await fd.writeFile(JSON.stringify(value,null,2)+'\n');await fd.sync();}finally{await fd.close();}const dir=await fs.open(path.dirname(file),constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);try{await dir.sync();}finally{await dir.close();}}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 let scope;
 try{
  need(process.argv.length===5&&process.argv[2]==='--scope');const bytes=await fs.readFile(process.argv[3]);need(hash(bytes)===process.argv[4]);scope=JSON.parse(bytes);
  const manifestBytes=await fs.readFile(scope.browserManifestPin.path);need(hash(manifestBytes)===scope.browserManifestPin.sha256);const manifest=JSON.parse(manifestBytes);
  const {chromium}=await import(pathToFileURL(manifest.modulePath).href);need(chromium.executablePath()===manifest.executablePath);
  const controller=new AbortController(),cancel=()=>controller.abort();for(const s of ['SIGINT','SIGTERM','SIGHUP'])process.on(s,cancel);
  try{const result=await dispatchPair({...scope,browserExecutable:manifest.executablePath},{chromium,signal:controller.signal,onCell:c=>put(scope.outputRoot+'/evidence/A119-MINIMAL-CELL-'+c.arm+'.json',c)});await put(scope.outputRoot+'/evidence/A119-MINIMAL-RESULT.json',result);process.exitCode=result.observationsComplete&&result.allOwnedClosuresProven?0:1;}
  finally{for(const s of ['SIGINT','SIGTERM','SIGHUP'])process.removeListener(s,cancel);}
 }catch{if(scope?.outputRoot)try{await put(scope.outputRoot+'/evidence/A119-MINIMAL-RESULT.json',{schemaVersion:1,kind:'A119_TWO_ARM_MINIMAL_BOOTSTRAP_FAILURE',task:'A119',diagnosticId:scope.diagnosticId,error:'A119_MINIMAL_BOOTSTRAP_REFUSED',businessAccepted:false,wholeOrdinalAccepted:false,historicalUnknownCleared:false,noDirectBypassProven:false,privateRawContentExported:false});}catch{}process.exitCode=1;}
}
