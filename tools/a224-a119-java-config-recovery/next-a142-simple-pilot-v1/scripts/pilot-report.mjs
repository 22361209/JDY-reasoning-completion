// One original A142 execution. Only fixed finite facts and public artifact pins leave the private streams.
import * as fs from 'node:fs/promises';
import {constants} from 'node:fs';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import contract from '../full-contract.json' with {type:'json'};
import {safeFailure,own as dataOwn} from './pilot-contract.mjs';

export const GROUPS=Object.freeze([...contract.groups]);
const PACKAGE=fileURLToPath(new URL('../',import.meta.url));
const ERRORS=new Set(['DOCUMENT_CANCELLED','DOCUMENT_TARGET_FAILED','DOCUMENT_NORMAL_UI_OPERATION_FAILED','DOCUMENT_SQL_OUTCOME_UNKNOWN','DOCUMENT_FENCE_UNKNOWN','DOCUMENT_READINESS_UNKNOWN','DOCUMENT_SUBSTRATE_READINESS_TIMEOUT','DOCUMENT_CURRENT_JAR_HEALTH_TIMEOUT','DOCUMENT_LEAF_RESULT_REQUIRED','DOCUMENT_PRE_NATIVE_PRIVATE_CLEANUP_FAILED','DOCUMENT_ORIGINAL_COVERAGE_INCOMPLETE','A142_FINANCE_PRODUCER_RETAIN','A142_ORIGINAL_NORMAL_UI_COUNTS_REQUIRED','A142_BOOTSTRAP_FAILED_RETAIN','A142_CONTROLLED_OPERATION_FAILED']);
const own=(v,k)=>{const d=v&&typeof v==='object'?Object.getOwnPropertyDescriptor(v,k):null;return d&&Object.hasOwn(d,'value')?d.value:undefined;};
const bool=v=>typeof v==='boolean'?v:null;
const count=(v,max=100000)=>Number.isSafeInteger(v)&&v>=0&&v<=max?v:null;
const require=v=>{if(!v)throw Error('A142_BOOTSTRAP_FAILED_RETAIN');};
const hash=b=>createHash('sha256').update(b).digest('hex');
const signature=s=>['dev','ino','mode','uid','nlink','size','mtimeMs','ctimeMs'].map(k=>s[k]);
const same=(a,b)=>JSON.stringify(signature(a))===JSON.stringify(signature(b));
const screenRelatives=runId=>[`verification/a142-sales-return/${runId}/screenshots/a142-sales-return-1366x768-${runId}.png`,`verification/a142-sales-return/${runId}/screenshots/a142-sales-return-list-1920x1080-${runId}.png`];
const zeroKeys={public:['users','roles','customers','accounts','returns','returnLines','returnAllocations','salesOrders','salesOrderLines','deliveryNotices','deliveryNoticeLines','salesOuts','receivables','receipts','warehouse','sharedStockTransactions','logs'],replay:['customers','accounts','products','returns','salesOuts','receivables','logs']};
const residueZero=(v,keys)=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>own(v,k)===0);

// These eight exact public files are the only runtime files read by this adapter.
// No raw result, plan, configuration, environment, journal or credential is read here.
export async function verifyPublicArtifacts(runId,proposal,{fsIO=fs,uid=process.getuid(),sourceOnly=false}={}){
 require(/^[a-f0-9]{32}$/.test(runId));const root='/private/tmp/a142-'+runId+'/project';
 const approved=own(own(proposal,'inputs'),'inputPins');require(Array.isArray(approved));
 for(const item of contract.sourceModules){const pins=approved.filter(p=>own(p,'path')===path.join(PACKAGE,'candidate',item.relative));require(pins.length===1&&pins[0].sha256===item.sha256);}
 const values=[];
 for(const [index,item] of [...contract.sourceModules,...(sourceOnly?[]:screenRelatives(runId).map(relative=>({relative})))].entries()){
  const file=root+'/'+item.relative;let fd;
  try{
   const st=await fsIO.lstat(file);require(st.isFile()&&!st.isSymbolicLink()&&st.uid===uid&&st.nlink===1&&(st.mode&0o022)===0&&st.size>0&&st.size<=8*1024*1024);
   require(await fsIO.realpath(file)===file);
   fd=await fsIO.open(file,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);require(same(st,await fd.stat()));
   const bytes=await fd.readFile();require(bytes.length===st.size&&same(st,await fd.stat())&&same(st,await fsIO.lstat(file)));
   const sha256=hash(bytes);if(index<6)require(st.size===item.bytes&&sha256===item.sha256);
   // Original screenshots use fullPage:true: viewport dimensions name the files,
   // but the original acceptance adds no fixed full-page width/height assertion.
   else{require(bytes.length>=33&&bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])));require(bytes.readUInt32BE(8)===13&&bytes.subarray(12,16).toString('ascii')==='IHDR');require(bytes.readUInt32BE(16)>0&&bytes.readUInt32BE(16)<=0x7fffffff&&bytes.readUInt32BE(20)>0&&bytes.readUInt32BE(20)<=0x7fffffff);}
   values.push({relative:item.relative,path:file,sha256,bytes:bytes.length});
  }finally{if(fd)await fd.close();}
 }
 return values;
}

function validArtifacts(runId,artifacts){
 if(!Array.isArray(artifacts)||artifacts.length!==8)return false;
 const names=[...contract.sourceModules.map(p=>p.relative),...screenRelatives(runId)];
 return artifacts.every((p,i)=>p&&Object.keys(p).sort().join(',')==='bytes,path,relative,sha256'&&p.relative===names[i]&&p.path==='/private/tmp/a142-'+runId+'/project/'+names[i]&&/^[a-f0-9]{64}$/.test(p.sha256)&&Number.isSafeInteger(p.bytes)&&p.bytes>0&&p.bytes<=8*1024*1024&&(i>=6||p.sha256===contract.sourceModules[i].sha256&&p.bytes===contract.sourceModules[i].bytes));
}

export function project(raw,runId,artifacts=[]){
 const e=own(raw,'evidence'),leaf=own(raw,'outcome'),manual=own(e,'manual'),operators=own(manual,'operator'),business=own(operators,'business'),seed=own(operators,'seed');
 const producer=own(e,'financeProducer'),cleanup=own(leaf,'cleanup'),recovery=own(cleanup,'recovery'),stock=own(own(recovery,'stock'),'exactRestore'),tenant=own(leaf,'ownedAccountSet'),native=own(e,'native');
 const assertions=own(leaf,'assertions'),screenshots=own(leaf,'screenshots'),coverage=own(leaf,'coverage');
 const rawSuccess=own(raw,'ok')===true&&own(raw,'kind')==='ACTUAL_TARGETED_RESULT'&&own(raw,'task')==='A142'&&own(e,'task')==='A142'&&own(leaf,'runId')===runId&&own(own(leaf,'contract'),'task')==='A142'&&own(leaf,'ok')===true&&own(leaf,'failure')===null&&own(raw,'error')===undefined;
 const artifactOk=validArtifacts(runId,artifacts),finalProducer=rawSuccess&&artifactOk&&own(producer,'verified')===true&&own(producer,'unknown')===false;
 const sourceRestored=finalProducer&&own(cleanup,'businessRestored')===true;
 const errors=own(recovery,'errors'),phaseErrors=own(cleanup,'phaseErrors');
 const expectedScreens=screenRelatives(runId);
 const out={schemaVersion:1,kind:'A142_TARGETED_FINITE',task:'A142',ordinal:121,runId,status:'FAILED_RETAIN',ok:false,error:null,fullRuns:0,automaticRetries:0,privateRawContentExported:false,
  groups:GROUPS.map(group=>({group,passed:own(coverage,group)===true})),publicArtifacts:artifactOk?artifacts:[],
  started:bool(own(e,'started')),admitted:bool(own(e,'admitted')),bodyEntered:bool(own(e,'bodyEntered')),closed:own(e,'closed')===true&&own(own(raw,'cleanup'),'closed')===true,
  unknown:own(e,'unknown')!==false,leafOk:bool(own(leaf,'ok')),leafFailureEmpty:own(leaf,'failure')===null,sourceModulesVerified:artifactOk,screenshotArtifactsVerified:artifactOk,
  assertionRecordsSuccessful:Array.isArray(assertions)&&assertions.length>0&&assertions.every(a=>typeof own(a,'message')==='string'&&own(a,'message').length>0),
  screenshotsExact:Array.isArray(screenshots)&&screenshots.length===2&&screenshots.every((p,i)=>p===expectedScreens[i]),
  producerEntered:bool(own(producer,'entered')),producerVerified:bool(own(producer,'verified')),producerUnknown:bool(own(producer,'unknown')),
  // These explicitly named fields are inferences from the frozen successful driver:
  // prepare verifies real AR/raw five-table baseline, then driver awaits verifyRetained
  // AFTER the unchanged leaf cleanup. They never stand in for a failed restoration.
  publicNonemptyBaselineBySource:finalProducer,finalRetainedByDriverReturn:finalProducer,normalSeedLogoutBySource:finalProducer,
  mainOperatorHealthy:own(business,'operator')==='codex'&&own(business,'failed')===false&&own(business,'humanLoginCount')===0,
  seedOperatorHealthy:own(seed,'operator')==='codex'&&own(seed,'failed')===false&&own(seed,'humanLoginCount')===0,
  actorsCreated:count(own(e,'createdActors'),5),actorsRemaining:count(own(e,'actorsRemaining'),5),normalUiLogins:count(own(manual,'normalUiLoginCount'),11),seedUiLogins:count(own(manual,'baselineSeedAdminUiLogins'),1),businessUiLogins:count(own(manual,'originalBusinessUiLogins'),10),normalUiVoids:count(own(manual,'normalUiVoidCount'),1),businessLoginSubmissions:count(own(business,'normalUiLoginSubmissions'),10),businessVoidSubmissions:count(own(business,'normalUiVoidSubmissions'),1),seedLoginSubmissions:count(own(seed,'normalUiLoginSubmissions'),1),seedVoidSubmissions:count(own(seed,'normalUiVoidSubmissions'),0),humanLogins:count(own(manual,'humanLoginCount'),0),apiPasswordSubmissions:count(own(manual,'apiPasswordSubmissions'),0),operatorApiPasswordSubmissions:own(business,'apiPasswordSubmissions')===0&&own(seed,'apiPasswordSubmissions')===0?0:null,
  notExecutedCount:Array.isArray(own(manual,'notExecuted'))?count(own(manual,'notExecuted').length):null,openingRows:count(own(producer,'additionalInitialActivationRows'),1),fixtureAdjustmentRequests:count(own(producer,'additionalFixtureAdjustments'),1),fixtureAdjustmentQuantityBySource:finalProducer?5:null,
  sourceModuleCount:artifactOk?6:null,screenshotArtifactCount:artifactOk?2:null,screenshotCount:Array.isArray(screenshots)?count(screenshots.length,2):null,assertionCount:Array.isArray(assertions)?count(assertions.length):null,requestCount:Array.isArray(own(leaf,'requests'))?count(own(leaf,'requests').length):null,
  browserStarts:count(own(manual,'browserStarts'),2),maxBrowserStarts:count(own(manual,'maxBrowserStarts'),2),peakBrowsers:count(own(manual,'peakBrowsers'),1),peakContexts:count(own(manual,'peakContexts'),6),contextLimit:count(own(manual,'contextLimit'),6),
  cleanupAttempted:bool(own(cleanup,'attempted')),cleanupErrorEmpty:own(cleanup,'error')===''&&own(cleanup,'persistenceError')===undefined,cleanupPhaseErrors:phaseErrors===undefined&&cleanup?0:Array.isArray(phaseErrors)?count(phaseErrors.length):null,
  requestOutcomeUncertain:bool(own(cleanup,'requestOutcomeUncertain')),sessionClosureProven:bool(own(cleanup,'sessionClosureProven')),requestsDrained:bool(own(cleanup,'requestsDrained')),pendingRequests:count(own(cleanup,'pendingRequests')),pendingBrowserWrites:count(own(cleanup,'pendingBrowserWrites')),proxyClients:count(own(e,'proxyClients')),frontendListening:bool(own(e,'frontendListening')),businessRestored:bool(own(cleanup,'businessRestored')),identitiesClosed:bool(own(cleanup,'identitiesClosed')),sharedStockRechecked:bool(own(cleanup,'sharedStockRecheckedBeforeDeletion')),
  apiRecoveryAttempted:bool(own(recovery,'attempted')),recoveryErrors:Array.isArray(errors)?count(errors.length):null,balanceFullRowRestored:bool(own(stock,'balanceRestored')),ownedTransactionsRestored:bool(own(stock,'transactionsRestored')),ownedStockTransactions:count(own(stock,'ownedTransactionCount')),cleanupRecoveryRecords:count(own(cleanup,'recoveryRecordCount')),
  publicResidueZero:residueZero(own(own(cleanup,'remaining'),'public'),zeroKeys.public),replayResidueZero:residueZero(own(own(cleanup,'remaining'),'replay'),zeroKeys.replay),
  tenantAttempted:bool(own(tenant,'attempted')),tenantOwned:bool(own(tenant,'ownershipVerified')),tenantRechecked:bool(own(tenant,'ownershipRecheckPassed')),tenantClientsClosed:bool(own(tenant,'clientsClosed')),tenantRequestsDrained:bool(own(tenant,'requestsDrained')),tenantIdentitiesClosed:bool(own(tenant,'identitiesClosed')),tenantRemoved:bool(own(tenant,'removed')),otherAccountsUnchanged:bool(own(tenant,'otherAccountsUnchanged')),sharedSeedAdminUnchanged:bool(own(tenant,'sharedAdminUnchanged')),tenantOk:bool(own(tenant,'ok')),registeredActors:count(own(tenant,'registeredActors')),drainedActors:count(own(tenant,'drainedActors')),closedActors:count(own(tenant,'closedActors')),numberedDocuments:count(own(tenant,'numberedDocuments')),
  replayInitialStateAndNumberingBySource:sourceRestored&&own(tenant,'ok')===true&&own(tenant,'removed')===true&&own(tenant,'otherAccountsUnchanged')===true,
  nativeClosed:bool(own(native,'closed')),nativeContainerCount:Array.isArray(own(native,'containers'))?count(own(native,'containers').length,2):null,nativeVolumeCount:Array.isArray(own(native,'volumes'))?count(own(native,'volumes').length,2):null,nativeNetworkRemoved:typeof own(native,'network')==='string'&&own(native,'network').length>0,
  privateInputsRemoved:bool(own(raw,'privateInputsRemoved')),privateInputsRetained:own(raw,'privateInputsRetained')===true?true:own(raw,'privateInputsRemoved')===true?false:null};
 const passed=rawSuccess&&own(native,'runId')===runId&&own(own(raw,'cleanup'),'formalWrites')===0&&contract.passTrue.every(k=>out[k]===true)&&contract.passFalse.every(k=>out[k]===false)&&Object.entries(contract.passCounts).every(([k,n])=>out[k]===n)&&Object.entries(contract.countLimits).every(([k,n])=>Number.isSafeInteger(out[k])&&out[k]>=0&&out[k]<=n)&&out.assertionCount>0&&out.browserStarts>=1&&out.peakContexts>=1&&out.cleanupRecoveryRecords>0&&out.groups.every(p=>p.passed);
 if(passed){out.status='ORIGINAL_BUSINESS_ACCEPTED';out.ok=true;}else{out.unknown=true;const first=own(own(leaf,'failure'),'code'),code=own(own(raw,'error'),'code');out.error=ERRORS.has(first)?first:ERRORS.has(code)?code:'DOCUMENT_TARGET_FAILED';}
 return out;
}

// A partial failed leaf has no obligation to create the later success PNGs.
export async function projectRunResult(raw,runId,proposal,options){
 const artifacts=own(raw,'ok')===true?await verifyPublicArtifacts(runId,proposal,options):[];
 return project(raw,runId,artifacts);
}


// One finite collector for both modes. FAILED observations are preserved by the
// original count() representation limits; no PASS-zero receiver is applied.
export async function collectPilotResult(raw,runId,proposal,mode,{entryFailure=null,artifactOptions={}}={}){
 let artifacts=[],artifactError=null;try{if(raw?.ok===true)artifacts=await verifyPublicArtifacts(runId,proposal,{...artifactOptions,sourceOnly:mode==='short'});}catch(error){artifactError=safeFailure(error,'PUBLIC_ARTIFACTS');}
 const out=project(raw,runId,mode==='full'?artifacts:[]),leaf=dataOwn(raw,'outcome'),e=dataOwn(raw,'evidence');
 const phaseErrors=dataOwn(dataOwn(leaf,'cleanup'),'phaseErrors'),recoveryErrors=dataOwn(dataOwn(dataOwn(leaf,'cleanup'),'recovery'),'errors');
 const primary=dataOwn(e,'firstFailure')??dataOwn(leaf,'firstFailure')??dataOwn(raw,'error')??entryFailure;
 const firstFailure=primary?safeFailure({code:dataOwn(primary,'code')},dataOwn(primary,'checkpoint')):artifactError;
 const restorationErrors=Array.isArray(recoveryErrors)?recoveryErrors.slice(0,100000).map(r=>safeFailure({code:dataOwn(r,'error')},'RESTORE_API')):[];
 const cleanupErrors=[...(Array.isArray(phaseErrors)?phaseErrors.slice(0,13).map(r=>safeFailure({code:dataOwn(r,'message')},'CLEANUP_'+String(dataOwn(r,'phase')??'').toUpperCase().replaceAll(/[^A-Z0-9]+/g,'_'))):[]),...(Array.isArray(dataOwn(raw,'cleanupErrors'))?raw.cleanupErrors.slice(0,10):[]).map(r=>safeFailure({code:dataOwn(r,'code')},dataOwn(r,'checkpoint')))];
 if(artifactError)cleanupErrors.push(artifactError);
 Object.assign(out,{mode,firstFailure,restorationErrors,cleanupErrors,driverUsable:false,original20Accepted:false,wholeOrdinalAccepted:false,notExecutedGroups:out.groups.filter(r=>!r.passed).map(r=>r.group)});
 if(mode==='full'){out.original20Accepted=out.ok===true&&firstFailure===null&&restorationErrors.length===0&&cleanupErrors.length===0;out.ok=out.original20Accepted;if(!out.ok){out.status='FAILED_RETAIN';out.unknown=true;}return out;}
 const sourceOk=artifacts.length===6&&artifacts.every((p,i)=>p.relative===contract.sourceModules[i].relative&&p.sha256===contract.sourceModules[i].sha256&&p.bytes===contract.sourceModules[i].bytes);
 const successfulSource=raw?.ok===true&&leaf?.ok===true&&sourceOk&&e?.financeProducer?.verified===true&&e?.financeProducer?.unknown===false;
 out.publicArtifacts=sourceOk?artifacts:[];out.sourceModulesVerified=sourceOk;out.sourceModuleCount=sourceOk?6:null;out.screenshotArtifactCount=0;out.fixtureAdjustmentQuantityBySource=successfulSource?5:null;
 for(const key of ['publicNonemptyBaselineBySource','finalRetainedByDriverReturn','normalSeedLogoutBySource','replayInitialStateAndNumberingBySource'])out[key]=successfulSource&&out.businessRestored===true&&out.tenantOk===true;
 const shortTrue=contract.passTrue.filter(k=>!['screenshotArtifactsVerified','screenshotsExact'].includes(k));
 const shortCounts={...contract.passCounts,normalUiLogins:8,businessUiLogins:7,normalUiVoids:0,businessLoginSubmissions:7,businessVoidSubmissions:0,screenshotArtifactCount:0,screenshotCount:0};
 // project() conservatively sets unknown on every non-full result. Only an exact
 // successful raw short return plus all closure checks may clear this new result.
 out.unknown=successfulSource?e?.unknown!==false:true;
 const passed=successfulSource&&shortTrue.every(k=>out[k]===true)&&contract.passFalse.every(k=>out[k]===false)&&Object.entries(shortCounts).every(([k,n])=>out[k]===n)&&Object.entries(contract.countLimits).every(([k,n])=>Number.isSafeInteger(out[k])&&out[k]>=0&&out[k]<=n)&&out.assertionCount>0&&out.cleanupRecoveryRecords>0&&out.browserStarts>=1&&out.peakContexts>=1&&leaf?.pilot?.mode==='short'&&leaf.pilot.logoutVerified===true&&leaf.pilot.anonymousVerified===true&&leaf.pilot.reloginVerified===true&&out.groups.filter(g=>g.passed).map(g=>g.group).sort().join(',')==='cnyUnreceived,reverseRestoration'&&firstFailure===null&&restorationErrors.length===0&&cleanupErrors.length===0;
 out.ok=passed;out.driverUsable=passed;out.status=passed?'SHORT_DRIVER_USABLE':'FAILED_RETAIN';out.error=passed?null:(out.error??'DOCUMENT_TARGET_FAILED');if(!passed)out.unknown=true;return out;
}
