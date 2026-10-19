import {createHash} from 'node:crypto';
import {assertFreshBaseline} from './fresh-baseline.mjs';

const RUN='f1454aea9d484aeea2479ac98adc1052';
const JAR='daa37ae4174339d7ea0caed281cb0b835712a68726e289554aab8499007e65f1';
const failures=new WeakMap();
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const id=value=>typeof value==='string'&&/^[0-9a-f]{64}$/.test(value);
const sha=value=>createHash('sha256').update(value).digest('hex');
export function projectFreshBackendFailure(error){return failures.get(error)??null;}

// The underlying generic lifecycle remains unchanged. This invocation adds the
// fixed migration/business phase budget and a separately observed absence gate.
export function createFreshBackendLifecycle({plan,io,runtime,backend,writePublic,signal}){
 let stage='NEW',migrationId=null,businessId=null,starts=0;
 const fail=code=>{plan.outcome.retainRequired=true;const e=new Error(code);failures.set(e,Object.freeze({contractVersion:1,code,stage}));throw e;};
 const need=(value,code)=>{if(!value)fail(code);};
 const clean=()=>{
  need(plan.task==='A119_UI'&&plan.runId===RUN&&plan.owner==='a224-a119_ui-'+RUN&&plan.resourceOwner===plan.owner&&plan.resourceMode==='FRESH_OWNED_SUBSTRATE_PRESERVE_PRIOR_FAILURES','FRESH_BACKEND_SCOPE');
  need(!signal?.aborted,'FRESH_BACKEND_CANCELLED');const o=plan.outcome;
  need(o&&['sqlUnknown','sqlPending','httpUnknown','clientUnknown','receiptUnknown','retainRequired'].every(k=>o[k]===false)&&o.httpPending===0,'FRESH_BACKEND_SHARED_OUTCOME');
  need(plan.budget.backendContainers===2&&plan.budget.backendPeak===1&&plan.budget.migrationBackendContainers===1&&plan.budget.businessBackendContainers===1,'FRESH_BACKEND_BUDGET');
  need(plan.backend.jarSha256===JAR,'FRESH_BACKEND_JAR_PIN');const configs=plan.backend.phaseConfigs;
  need(configs&&same(Object.keys(configs).sort(),['a119-migrate','a119-ui'])&&same(configs['a119-migrate'],configs['a119-ui']),'FRESH_BACKEND_CONFIG_PIN');
  const config=configs['a119-ui'];need(config.port===18277&&typeof config.expectedProperties==='string'&&sha(config.expectedProperties)===config.sha256,'FRESH_BACKEND_CONFIG_PIN');
 };
 const guard=async(fn)=>{try{return await fn();}catch(error){plan.outcome.retainRequired=true;if(failures.has(error))throw error;const e=new Error('FRESH_BACKEND_UNCONFIRMED');failures.set(e,Object.freeze({contractVersion:1,code:'FRESH_BACKEND_UNCONFIRMED',stage}));throw e;}};
 const absent=async(cid)=>{
  need(id(cid),'FRESH_BACKEND_CID');clean();await runtime.assertCurrentIdentity();
  const result=await io.command('docker',['--host',plan.docker.socket,'ps','-a','--no-trunc','--filter','id='+cid,'--format','{{.ID}}'],{env:{PATH:plan.toolPath,LANG:'C',LC_ALL:'C'},timeout:10000});
  clean();need(result?.closed===true&&!result.timedOut&&result.code===0&&result.err===''&&result.out==='','FRESH_BACKEND_ABSENCE_UNPROVEN');await runtime.assertCurrentIdentity();clean();
 };
 const publish=async(name,proof)=>{clean();const receipt=await writePublic(name,proof);need(receipt?.durable===true,'FRESH_BACKEND_RECEIPT_UNPROVEN');clean();};
 const launch=async(phase,expectedCount)=>{
  clean();const before=backend.evidence();need(before.current===null&&before.pending===false&&before.unknown===false&&before.phases===expectedCount-1&&starts===expectedCount-1&&starts<2,'FRESH_BACKEND_PHASE_ORDER');
  await runtime.assertCurrentIdentity();starts++;const current=await backend.startBackendContainerPhase(phase);clean();const after=backend.evidence();
  need(current&&id(current.id)&&after.current?.id===current.id&&after.current.phase===phase&&after.pending===false&&after.unknown===false&&after.phases===expectedCount&&after.createReceipt?.closed===true&&after.createReceipt.code===0&&after.createReceipt.returnedID===current.id,'FRESH_BACKEND_CREATED_UNPROVEN');
  if(migrationId)need(current.id!==migrationId,'FRESH_BACKEND_CID_REUSED');return current.id;
 };
 return Object.freeze({
  startMigration:()=>guard(async()=>{clean();need(stage==='NEW','FRESH_BACKEND_PHASE_ORDER');stage='MIGRATION_STARTING';migrationId=await launch('a119-migrate',1);stage='MIGRATION_RUNNING';return {phase:'a119-migrate',id:migrationId};}),
  closeMigration:health=>guard(async()=>{
   clean();need(stage==='MIGRATION_RUNNING'&&same(health,{status:200,authenticated:false,bodyFinished:true}),'FRESH_BACKEND_MIGRATION_HEALTH');stage='MIGRATION_CLOSING';
   const before=await backend.observeBackendContainer();need(before.id===migrationId,'FRESH_BACKEND_CID');await backend.stopExactBackendContainer();clean();const evidence=backend.evidence();
   need(evidence.current===null&&evidence.pending===false&&evidence.unknown===false&&evidence.phases===1,'FRESH_BACKEND_MIGRATION_CLOSE');await absent(migrationId);
   const proof={contractVersion:1,kind:'A119_MIGRATION_BACKEND_CLOSED',runId:RUN,owner:plan.owner,phase:'a119-migrate',id:migrationId,health:{...health},jarSha256:JAR,configurationSha256:plan.backend.phaseConfigs['a119-ui'].sha256,exactStopRemoveCompleted:true,exactAbsenceVerified:true,startedBackendCount:starts,backendPeak:1,baselineStarted:false};
   await publish('migration-backend-closed.json',proof);stage='MIGRATION_CLOSED';return Object.freeze(proof);
  }),
  startBusiness:baseline=>guard(async()=>{
   clean();need(stage==='MIGRATION_CLOSED','FRESH_BACKEND_PHASE_ORDER');assertFreshBaseline(baseline,{plan});await absent(migrationId);clean();stage='BUSINESS_STARTING';businessId=await launch('a119-ui',2);stage='BUSINESS_RUNNING';
   const proof={contractVersion:1,kind:'A119_BUSINESS_BACKEND_STARTED',runId:RUN,owner:plan.owner,phase:'a119-ui',id:businessId,migrationBackendId:migrationId,differentContainerId:true,jarSha256:JAR,configurationSha256:plan.backend.phaseConfigs['a119-ui'].sha256,sameJarAndConfiguration:true,baselinePoint:'MIGRATION_BACKEND_REMOVED',businessRestartNoWriteProven:false,startedBackendCount:starts,backendPeak:1};
   await publish('business-backend-started.json',proof);return Object.freeze(proof);
  }),
  evidence:()=>Object.freeze({stage,migrationId,businessId,starts,maximumStarts:2,peak:1})
 });
}
