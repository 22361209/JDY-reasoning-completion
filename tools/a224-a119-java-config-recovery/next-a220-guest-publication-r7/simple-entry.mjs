// One A220 entry. Public result is persisted before any process success decision.
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import {constants} from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {runApprovedDocument} from './scripts/run-approved-document.mjs';
import {safeSimpleFailure,projectDocumentFenceFailure} from './scripts/document-native-driver.mjs';
const count=x=>Number.isSafeInteger(x)&&x>=0?x:null;
export function projectA220Simple(proposal,result){
 const e=result?.evidence,o=result?.outcome,mode=proposal.executionMode,events=e?.failureEvents??[];
 const firstFailure=e?.firstFailure??(result?.error?safeSimpleFailure({message:result.error.code},'LEAF'):null);
 const restorationErrors=events.filter(x=>['cleanup/release-locks','cleanup/drain','cleanup/exact-business-delete','cleanup/roles','cleanup/schema'].includes(x.stage));
 const cleanupErrors=events.filter(x=>['NATIVE_CLEANUP','cleanup/logout','cleanup/identities','cleanup'].includes(x.stage));
 const login=count(e?.manual?.operator?.normalUiLoginSubmissions),voids=count(e?.manual?.operator?.normalUiVoidSubmissions);
 const modes={publication:{actors:1,login:0,voids:0},short:{actors:3,login:3,voids:0},full:{actors:8,login:26,voids:3}},expected=modes[mode];assert(expected);
 const keys=o?.matrix?.map(x=>x.domain+'/'+x.role).sort()??[];
 const originalKeys=['sales','purchase','inventory','production'].flatMap(d=>['R','RC','RA','RV','RD','EMPTY','ADMIN'].map(r=>d+'/'+r)).sort();
 const common=result?.ok===true&&result.cleanup?.closed===true&&result.privateInputsRemoved===true&&e?.unknown===false&&e.actorsRemaining===0&&e.createdActors===expected.actors&&login===expected.login&&voids===expected.voids&&!firstFailure&&!restorationErrors.length&&!cleanupErrors.length;
 const original28Accepted=mode==='full'&&common&&o?.ok===true&&o.businessComplete===true&&keys.length===28&&JSON.stringify(keys)===JSON.stringify(originalKeys)&&o.clientsClosed===true&&o.unknownWrite===false&&o.recoveryFailed===false&&o.ownedRolesRemoved===true&&o.sourcePinsUnchanged===true&&o.cleanup?.length===1&&o.cleanup.every(x=>x.ok===true);
 const driverUsable=mode==='short'&&common&&o?.shortBusinessComplete===true&&o.clientsClosed===true&&o.unknownWrite===false&&o.recoveryFailed===false&&o.ownedRolesRemoved===true&&o.sourcePinsUnchanged===true&&o.cleanup?.length===1&&o.cleanup.every(x=>x.ok===true)&&keys.length===0;
 const publicationOpenProven=mode==='publication'&&common&&o?.publicationOpen===true&&keys.length===0;
 return {task:'A220',runId:proposal.runId,mode,status:original28Accepted||driverUsable||publicationOpenProven?'SCOPED_PASS':'FAILED_RETAIN',ok:original28Accepted||driverUsable||publicationOpenProven,driverUsable,publicationOpenProven,original28Accepted,wholeOrdinalAccepted:false,firstFailure,firstFailurePersisted:e?.firstFailurePersisted??false,fenceFailure:projectDocumentFenceFailure(e?.fenceFailure),fenceFailurePersisted:e?.fenceFailurePersisted===true,fenceFailurePersistFailed:e?.fenceFailurePersistFailed===true,lowRFence:o?.lowRFence?Object.fromEntries(['registered','sessionVerified','readMatrixComplete','normalLogoutComplete'].map(k=>[k,typeof o.lowRFence[k]==='boolean'?o.lowRFence[k]:null])):null,restorationErrors,cleanupErrors,retainData:!(original28Accepted||driverUsable||publicationOpenProven),counts:{createdActors:count(e?.createdActors),actorsRemaining:count(e?.actorsRemaining),normalUiLogins:login,normalUiVoidSubmissions:voids,matrix:count(o?.matrix?.length),assertionRecords:count(o?.assertions?.length),screenshots:count(o?.screenshots?.length)},restoration:{clientsClosed:o?.clientsClosed??null,unknownWrite:o?.unknownWrite??null,recoveryFailed:o?.recoveryFailed??null,ownedRolesRemoved:o?.ownedRolesRemoved??null,sourcePinsUnchanged:o?.sourcePinsUnchanged??null,fixtureCleanupCount:count(o?.cleanup?.length),fixtureCleanupOk:o?.cleanup?.every(x=>x.ok===true)??null},cleanup:{nativeClosed:result?.cleanup?.closed??null,privateInputsRemoved:result?.privateInputsRemoved??false,nativeContainers:count(e?.native?.containers?.length),nativeVolumes:count(e?.native?.volumes?.length),nativeNetworkRemoved:typeof e?.native?.network==='string'},formalWrites:0};
}
async function put(file,value){const fd=await fs.open(file,constants.O_CREAT|constants.O_EXCL|constants.O_WRONLY|constants.O_NOFOLLOW,0o600);try{await fd.writeFile(JSON.stringify(value,null,2)+'\n');await fd.sync();}finally{await fd.close();}const dir=await fs.open(path.dirname(file),constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);try{await dir.sync();}finally{await dir.close();}}
export async function runA220Simple(argv=process.argv.slice(2)){
 assert(argv.length===4&&argv[0]==='--approved-run','A220_SIMPLE_ENTRY_ARGUMENTS');
 const [proposal,approval,ready]=await Promise.all(argv.slice(1).map(async f=>JSON.parse(await fs.readFile(f,'utf8'))));assert.equal(proposal.task,'A220');
 assert(['publication','short','full'].includes(proposal.executionMode));assert(path.isAbsolute(proposal.reportingRoot)&&path.normalize(proposal.reportingRoot)===proposal.reportingRoot&&proposal.reportingRoot.startsWith('/Users/linzhenyue/Documents/Codex/2026-10-05/task/'));
 let finite,entryFirst=null,entryFirstPersisted=false;const entryCleanupErrors=[];const onFailure=async(error,stage)=>{const row=safeSimpleFailure(error,stage);entryFirst??=row;if(row.stage==='NATIVE_CLEANUP')entryCleanupErrors.push(row);try{await put(proposal.reportingRoot+'/evidence/A220-FIRST-FAILURE.json',{task:'A220',runId:proposal.runId,mode:proposal.executionMode,firstFailure:entryFirst});entryFirstPersisted=true;}catch{}};
 try{finite=projectA220Simple(proposal,await runApprovedDocument({proposal,approval,ready,approvalFile:argv[2],onFailure}));}
 catch(error){if(!entryFirst)await onFailure(error,'INITIALIZATION');finite={task:'A220',runId:proposal.runId,mode:proposal.executionMode,status:'FAILED_RETAIN',ok:false,driverUsable:false,publicationOpenProven:false,original28Accepted:false,wholeOrdinalAccepted:false,firstFailure:entryFirst,firstFailurePersisted:entryFirstPersisted,fenceFailure:null,fenceFailurePersisted:false,fenceFailurePersistFailed:false,lowRFence:null,restorationErrors:[],restorationOutcome:'UNKNOWN',cleanupErrors:entryCleanupErrors,retainData:true,formalWrites:0};}
 await put(proposal.reportingRoot+'/evidence/A220-RESULT.json',finite);
 if(!finite.ok)process.exitCode=1;return finite;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)runA220Simple().catch(()=>{process.stdout.write(JSON.stringify({task:'A220',status:'RESULT_COLLECTION_FAILED',code:'A220_RESULT_PERSIST_FAILED',wholeOrdinalAccepted:false})+'\n');process.exitCode=1;});
