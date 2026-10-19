// A126 keeps its existing scoped business/restore/UI contract and private streams.
import * as fs from 'node:fs/promises';
import {constants} from 'node:fs';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {runApprovedDocument} from '../next-a126/runtime-v4/scripts/run-approved-document.mjs';

export const FLOWS=['mainFlow','partialFlow','fullyNoticedPendingShipment','noticeDraftAndGroupedAuditGuard','closeRemaining','redReverse','freeze','void','permissions','pageUsability'];
const SEEDS=[['main',300],['partial',300],['fully-noticed-pending-shipment',120],['close',200],['red',100],['freeze',100],['void-sales-out',50]];
const ERRORS=new Set(['DOCUMENT_CANCELLED','DOCUMENT_TARGET_FAILED','DOCUMENT_NORMAL_UI_OPERATION_FAILED','DOCUMENT_SQL_OUTCOME_UNKNOWN','DOCUMENT_FENCE_UNKNOWN','DOCUMENT_READINESS_UNKNOWN','DOCUMENT_SUBSTRATE_READINESS_TIMEOUT','DOCUMENT_CURRENT_JAR_HEALTH_TIMEOUT','DOCUMENT_LEAF_RESULT_REQUIRED','DOCUMENT_PRE_NATIVE_PRIVATE_CLEANUP_FAILED','DOCUMENT_ORIGINAL_COVERAGE_INCOMPLETE','A126_FIXTURE_HOOK_RETAIN','A126_ORIGINAL_UI_AND_FIXTURE_COUNTS_REQUIRED','A126_BOOTSTRAP_FAILED_RETAIN']);
const own=(v,k)=>{const d=v&&typeof v==='object'?Object.getOwnPropertyDescriptor(v,k):null;return d&&Object.hasOwn(d,'value')?d.value:undefined;};
const bool=v=>typeof v==='boolean'?v:null;
const count=(v,max)=>Number.isSafeInteger(v)&&v>=0&&v<=max?v:null;
const list=v=>Array.isArray(v)?v:[];
const record=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);

export function project(raw,runId,approved={}){
 const e=own(raw,'evidence'),leaf=own(raw,'outcome'),manual=own(e,'manual'),op=own(manual,'operator'),native=own(e,'native'),data=own(leaf,'data');
 const assertions=own(leaf,'assertions'),screenshots=own(leaf,'screenshots'),cleanup=own(leaf,'cleanup'),phases=list(own(cleanup,'phases'));
 const phase=label=>phases.filter(p=>own(p,'label')===label);
 const one=(label,test)=>{const found=phase(label);return found.length===1&&own(found[0],'ok')===true&&test(own(found[0],'result'));};
 const fixtureState=own(e,'ownedFixture'),fixture=own(fixtureState,'fixture'),bound=own(data,'ownedFixture');
 const candidates=[own(raw,'currentCandidate'),own(raw,'executedLeaf')],approval=own(raw,'runtimeApprovalEvidence'),scope=own(raw,'scopeApplicability');
 const intents=own(own(leaf,'artifacts'),'intents'),seeds=list(intents).filter(p=>own(p,'kind')==='inventory_seed');
 const seedValues=seeds.map(p=>own(p,'qtyDelta')),sum=Array.isArray(intents)&&seedValues.every(v=>Number.isSafeInteger(v)&&v>0&&v<=1170)?seedValues.reduce((a,b)=>a+b,0):null;
 const exactSeeds=seeds.length===7&&SEEDS.every(([name,qty],index)=>own(seeds[index],'operation')===name&&own(seeds[index],'qtyDelta')===qty&&own(seeds[index],'state')==='COMPLETED');
 const screenNames=['sales-order-list','delivery-notice-list','sales-out-list'];
 const expectedScreens=Array.isArray(screenshots)&&screenshots.length===3&&screenNames.every((name,index)=>typeof screenshots[index]==='string'&&new RegExp('^verification/playwright/a126-'+name+'-[0-9]{14}-'+runId.slice(0,8)+'\\.png$').test(screenshots[index]));
 const excluded=own(raw,'excludedFeatureIds');
 const out={schemaVersion:1,kind:'A126_TARGETED_FINITE',task:'A126',ordinal:107,runId,status:'FAILED_RETAIN',ok:false,
  started:own(e,'started')===true,admitted:own(e,'admitted')===true,bodyEntered:own(e,'bodyEntered')===true,
  closed:own(e,'closed')===true&&own(own(raw,'cleanup'),'closed')===true,unknown:own(e,'unknown')!==false,
  scope:{outcome:['SCOPED_BUSINESS_ACCEPTED','CURRENT_SCOPE_NOT_ACCEPTED'].includes(own(raw,'scopeOutcome'))?own(raw,'scopeOutcome'):null,businessAccepted:bool(own(raw,'businessAccepted')),originalWholeAccepted:bool(own(raw,'originalWholeAccepted')),f021Excluded:Array.isArray(excluded)&&excluded.length===1&&excluded[0]==='F021'},
  sourceBinding:{candidateApproved:typeof approved.leafSha256==='string'&&own(candidates[0],'path')===approved.candidatePath&&own(candidates[0],'sha256')===approved.leafSha256,executedLeafMatches:own(candidates[1],'path')==='/private/tmp/a126-'+runId+'/project/scripts/a126-sales-daily-usability-regression.mjs'&&own(candidates[1],'sha256')===approved.leafSha256,approvalMatches:own(approval,'path')===approved.approvalPin?.path&&own(approval,'sha256')===approved.approvalPin?.sha256,scopeApplicabilityMatches:own(scope,'path')===approved.scopePin?.path&&own(scope,'sha256')===approved.scopePin?.sha256,runtimeEntry:own(raw,'runtimeApprovalEntry')==='A126'?'A126':null,reusedA112:bool(own(raw,'runtimeApprovalReusedFromA112'))},
  actors:{created:count(own(e,'createdActors'),2),remaining:count(own(e,'actorsRemaining'),2)},
  authentication:{normalUiLogins:count(own(manual,'normalUiLoginCount'),2),loginSubmissions:count(own(op,'normalUiLoginSubmissions'),2),localConfirmations:count(own(manual,'normalUiLocalConfirmations'),5),confirmationResponses:count(own(manual,'confirmations'),5),localConfirmationSubmissions:count(own(op,'normalUiLocalConfirmationSubmissions'),5),humanLogins:count(own(manual,'humanLoginCount'),0),apiPasswordSubmissions:count(own(manual,'apiPasswordSubmissions'),0),operatorApiPasswordSubmissions:count(own(op,'apiPasswordSubmissions'),0),erpVoidDialogClaim:bool(own(manual,'erpVoidDialogClaim')),operatorErpVoidDialogClaim:bool(own(op,'erpVoidDialogClaim')),operatorFailed:bool(own(op,'failed')),notExecutedCount:Array.isArray(own(manual,'notExecuted'))?count(own(manual,'notExecuted').length,256):null},
  coverage:{groups:FLOWS.map(group=>({group,present:record(own(data,group))})),assertionCount:Array.isArray(assertions)?count(assertions.length,4096):null,allAssertionsPassed:Array.isArray(assertions)&&assertions.length>0&&assertions.every(a=>own(a,'ok')===true),screenshotCount:Array.isArray(screenshots)?count(screenshots.length,3):null,originalThreeScreenshotNames:expectedScreens},
  adjustments:{requests:count(own(manual,'adjustments'),7),completedSeedCount:Array.isArray(intents)?count(seeds.filter(p=>own(p,'state')==='COMPLETED').length,7):null,quantityTotal:count(sum,1170),exactOriginalSeven:exactSeeds,apiRequests:count(own(manual,'apiRequests'),256)},
  fixture:{entered:bool(own(fixtureState,'entered')),verified:bool(own(fixtureState,'verified')),unknown:bool(own(fixtureState,'unknown')),committed:own(fixture,'terminal')==='COMMIT'&&own(fixture,'verified')===true&&own(fixture,'kind')==='NON_BUSINESS_TEST_FIXTURE'&&own(fixture,'runId')===runId,zeroBalanceAndNoPostings:own(fixture,'stockPostings')===0&&['onHand','reserved','available'].every(k=>own(own(fixture,'quantities'),k)===0),approvedIdsMatch:own(fixture,'productId')===approved.fixtureIds?.productId&&own(fixture,'balanceId')===approved.fixtureIds?.balanceId&&own(bound,'productId')===approved.fixtureIds?.productId&&own(bound,'balanceId')===approved.fixtureIds?.balanceId,baselineUntilSubstrateRemoval:own(fixture,'closure')==='PRESERVE_IN_A126_BASELINE_UNTIL_VERIFIED_SUBSTRATE_REMOVAL'},
  leafCleanup:{attempted:bool(own(cleanup,'attempted')),success:bool(own(cleanup,'success')),phaseErrorCount:Array.isArray(own(cleanup,'phaseErrors'))?count(own(cleanup,'phaseErrors').length,32):null,
   adminLogout:one('admin logout',r=>own(r,'status')===200&&own(r,'bodyFinished')===true),warehouseLogout:one('warehouse logout',r=>own(r,'status')===200&&own(r,'bodyFinished')===true),
   adminFence:one('admin fence',r=>own(r,'state')==='CLOSED'&&own(r,'activeCount')===0),warehouseFence:one('warehouse fence',r=>own(r,'state')==='CLOSED'&&own(r,'activeCount')===0),
   businessRestored:one('business facts and stock baseline',r=>own(r,'restored')===true),quotesRemoved:phase('business facts and stock baseline').length===1?count(own(own(phase('business facts and stock baseline')[0],'result'),'quotes'),0):null,
   adminIdentity:one('admin identity',r=>own(r,'closed')===true&&own(r,'principalDeleted')===true&&own(r,'requestFenceClosed')===true),warehouseIdentity:one('warehouse identity',r=>own(r,'closed')===true&&own(r,'principalDeleted')===true&&own(r,'requestFenceClosed')===true),manualClients:one('manual clients',r=>own(r,'resourcesRemaining')===0)},
  nativeCleanup:{closed:bool(own(native,'closed')),containerCount:Array.isArray(own(native,'containers'))?count(own(native,'containers').length,2):null,volumeCount:Array.isArray(own(native,'volumes'))?count(own(native,'volumes').length,2):null,networkRemoved:typeof own(native,'network')==='string'&&own(native,'network').length>0},
  // Successful original driver sets removed=true, without a retained=false key.
  // Derive false only from that explicit completed-deletion proof.
  privateInputs:{removed:bool(own(raw,'privateInputsRemoved')),retained:own(raw,'privateInputsRetained')===true?true:own(raw,'privateInputsRemoved')===true?false:null},
  error:null,fullRuns:0,automaticRetries:0,privateRawContentExported:false};
 const a=out.authentication,c=out.coverage,f=out.fixture,l=out.leafCleanup,n=out.nativeCleanup,b=out.sourceBinding;
 const passed=own(raw,'ok')===true&&own(raw,'task')==='A126'&&own(e,'task')==='A126'&&own(leaf,'ok')===true&&own(leaf,'runId')===runId&&own(native,'runId')===runId&&own(own(raw,'cleanup'),'formalWrites')===0&&out.started&&out.admitted&&out.bodyEntered&&out.closed&&!out.unknown&&own(e,'frontendListening')===false&&own(e,'proxyClients')===0&&out.scope.outcome==='SCOPED_BUSINESS_ACCEPTED'&&out.scope.businessAccepted===true&&out.scope.originalWholeAccepted===false&&out.scope.f021Excluded&&b.candidateApproved&&b.executedLeafMatches&&b.approvalMatches&&b.scopeApplicabilityMatches&&b.runtimeEntry==='A126'&&b.reusedA112===false&&out.actors.created===2&&out.actors.remaining===0&&a.normalUiLogins===2&&a.loginSubmissions===2&&a.localConfirmations===5&&a.confirmationResponses===5&&a.localConfirmationSubmissions===5&&a.humanLogins===0&&a.apiPasswordSubmissions===0&&a.operatorApiPasswordSubmissions===0&&a.erpVoidDialogClaim===false&&a.operatorErpVoidDialogClaim===false&&a.operatorFailed===false&&a.notExecutedCount===0&&c.groups.every(r=>r.present)&&c.allAssertionsPassed&&c.screenshotCount===3&&c.originalThreeScreenshotNames&&out.adjustments.requests===7&&out.adjustments.completedSeedCount===7&&out.adjustments.quantityTotal===1170&&out.adjustments.exactOriginalSeven&&out.adjustments.apiRequests!==null&&f.entered===true&&f.verified===true&&f.unknown===false&&f.committed&&f.zeroBalanceAndNoPostings&&f.approvedIdsMatch&&f.baselineUntilSubstrateRemoval&&l.attempted===true&&l.success===true&&l.phaseErrorCount===0&&l.adminLogout&&l.warehouseLogout&&l.adminFence&&l.warehouseFence&&l.businessRestored&&l.quotesRemoved===0&&l.adminIdentity&&l.warehouseIdentity&&l.manualClients&&n.closed===true&&n.containerCount===2&&n.volumeCount===2&&n.networkRemoved&&out.privateInputs.removed===true&&out.privateInputs.retained===false;
 if(passed){out.status='SCOPED_BUSINESS_ACCEPTED';out.ok=true;}else{out.unknown=true;const code=own(own(raw,'error'),'code');out.error=ERRORS.has(code)?code:'DOCUMENT_TARGET_FAILED';}
 return out;
}

async function writeResult(file,value){const fd=await fs.open(file,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);try{await fd.writeFile(JSON.stringify(value,null,2)+'\n');await fd.sync();}finally{await fd.close();}const dir=await fs.open(path.dirname(file),constants.O_RDONLY|constants.O_NOFOLLOW);try{await dir.sync();}finally{await dir.close();}}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 try{
  if(process.argv.length!==4||process.argv[2]!=='--spec')throw Error();
  const spec=JSON.parse(await fs.readFile(process.argv[3],'utf8'));if(spec.status!=='AUTHORIZED_SINGLE_ATTEMPT'||spec.task!=='A126'||!(/^[a-f0-9]{32}$/.test(spec.runId)))throw Error();
  const [proposal,approval,ready]=await Promise.all([spec.proposalPin.path,spec.approvalPin.path,spec.readyPath].map(async p=>JSON.parse(await fs.readFile(p,'utf8'))));
  const candidatePath=fileURLToPath(new URL('../next-a126/runtime-v4/candidate/scripts/a126-sales-daily-usability-regression.mjs',import.meta.url)),candidate=proposal.inputs.inputPins.find(p=>p.path===candidatePath);
  const approved={candidatePath,leafSha256:candidate?.sha256,approvalPin:spec.approvalPin,scopePin:proposal.inputs.scopeApplicability,fixtureIds:proposal.ownedFixtureIds};
  let result;try{result=project(await runApprovedDocument({proposal,approval,ready,approvalFile:spec.approvalPin.path,onHumanHandoff:async()=>{}}),spec.runId,approved);}catch{result=project(null,spec.runId,approved);result.error='A126_BOOTSTRAP_FAILED_RETAIN';}
  await writeResult(spec.outputRoot+'/evidence/A126-RESULT.json',result);process.exitCode=result.ok?0:1;
 }catch{process.exitCode=1;}
}
