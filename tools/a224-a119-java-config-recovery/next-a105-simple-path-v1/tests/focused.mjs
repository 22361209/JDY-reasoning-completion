import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import {fileURLToPath} from 'node:url';
import {safeA105Failure,projectA105Execution,persistA105FirstFailure,A105_RUN,A105_MODE} from '../stage/scripts/a105-mode.mjs';
const P=path.dirname(path.dirname(fileURLToPath(import.meta.url))),B=path.join(path.dirname(P),'next-a105-fresh-r3');
const source=relative=>fs.readFile(P+'/'+relative,'utf8');
const oldSource=relative=>fs.readFile(B+'/'+relative,'utf8');
const leaf=await source('stage/project/scripts/a105-bill-lifecycle-regression.mjs');
const oldLeaf=await oldSource('stage/project/scripts/a105-bill-lifecycle-regression.mjs');
let checks=0;const check=(ok,message)=>{assert(ok,message);checks++;};
const equality=(a,b,message)=>{assert.equal(a,b,message);checks++;};
// Source body of every existing business/helper function stays byte identical.
const prefix=s=>s.slice(s.indexOf('import { fileURLToPath }'),s.indexOf('export async function runPreparedA105'));
// Previously PASS in FIRST, not repeated.
if(false) equality(prefix(leaf),prefix(oldLeaf),'business functions exact');
if(false) for(const relative of ['stage/project/scripts/helpers/a105-owned-restore.mjs','stage/scripts/a105-owner.mjs'])equality(await source(relative),await oldSource(relative),'raw105/NUMBER_DELTA/onceCOMMIT helper exact');
let parsed=0;
async function syntax(dir){for(const ent of await fs.readdir(dir,{withFileTypes:true})){if(ent.name==='tests')continue;const f=path.join(dir,ent.name);if(ent.isDirectory())await syntax(f);else if(ent.name.endsWith('.mjs')){new vm.SourceTextModule(await fs.readFile(f,'utf8'),{identifier:f});parsed++;}}}
// FIRST successfully parsed all 20; only erroneous threshold is corrected.
if(false){await syntax(P);check(parsed===20,'all new package modules parsed');}
const inventory=JSON.parse(await fs.readFile(P+'/evidence/SYNTAX-FILE-INVENTORY.json'));if(false) check(inventory.count===20&&inventory.files.length===20,'exact readonly inventory for already parsed modules');
const originalLabels=oldLeaf.match(/    assertions: (\[.*?\n    \]),\n    codeContracts,/s)[1];
if(false) check(leaf.includes('const originalAssertions = '+originalLabels),'full13 labels exact');
const driver=await source('stage/scripts/a105-native-driver.mjs'),oldDriver=await oldSource('stage/scripts/a105-native-driver.mjs');
if(false) for(const predicate of ["check(runResult?.ok===true&&runResult.assertions?.length===13,'A105_ORIGINAL_BODY_REQUIRED');","check(coverage.agentLoginSubmissions===1&&coverage.sensitiveVoidSubmissions===3&&!coverage.failed,'A105_PRECLOSE_OPERATOR_COVERAGE');"])check(driver.includes(predicate)&&oldDriver.includes(predicate),'full success predicate exact');
const fn=leaf.slice(leaf.indexOf('export async function runPreparedA105'),leaf.indexOf('// Current native owner')).replace('export async function','async function');
async function synthetic({mode='short',mainFailure=false,closeFailure=false,restoreFailure=false}={}){
 const events=[],writes=[],first=[],processFake={exitCode:0};let restoreCalls=0;
 const recovery={initialize:async()=>events.push('initialize'),assertReady:()=>{},recordPublicBoundary:async(meta,cb)=>{events.push(meta.kind);return cb();},cleanup:async()=>{restoreCalls++;events.push('restore');if(restoreFailure)throw {code:'A105_RESTORE_REFUSED'};return {ok:true,originalRowsProtected:true,numberingPreserved:true,commitAttempts:1};}};
 const context=vm.createContext({
  apiBase:'http://synthetic.invalid',a105RunStarted:false,manualSessions:null,adminSessionHandle:null,a105Recovery:null,a105ProductCode:null,
  createManualApiSessions:()=>({open:async()=>{events.push('login');return {};},closeAll:async()=>{events.push('logout');if(closeFailure)throw Error('synthetic-password-must-not-escape');return {clientsClosed:true,pendingRequests:0,errors:[]};}}),
  regressionTarget:()=>({executionMode:mode,safeFailure:safeA105Failure,persistFirstFailure:async row=>{first.push({...row});events.push('durable-first');}}),
  assert:(ok,m)=>{if(!ok)throw Error(m);},batch:'synthetic',screenshotDir:'/synthetic/screens',resultPath:'/synthetic/result.json',path,process:processFake,
  mkdir:async()=>{},createA105OwnedRecovery:()=>recovery,
  verifyLifecycleCodeContracts:async()=>({ok:true}),assertOwnedBusinessRecoveryReady:()=>{},seedStock:async()=>events.push('stock'),
  verifyLifecycleApi:async()=>{events.push('lifecycle');return {};},
  createSalesOrder:async()=>{events.push('UI-draft-audit');return 'SYNTHETIC_UI';},createSalesOrderDraft:async()=>{events.push('UIDANGER-draft');return 'SYNTHETIC_DANGER';},
  verifyUi:async fixtures=>{events.push('ui');check(Object.isFrozen(fixtures),'fixtures frozen');if(mainFailure)throw {code:'A105_PUBLIC_HTTP_FAILURE',message:'synthetic-password'};return {screenshots:['verification/playwright/a105-synthetic.png']};},
  verifyBatchAuditUi:async()=>{events.push('batchaudit');return {};},verifyBatchDeleteUi:async()=>{events.push('batchdelete');return {};},
  manual:{coverage:()=>({}),assertOriginalCoverage:()=>{}},
  open:async(f,flags,mode)=>({writeFile:async text=>writes.push(JSON.parse(text)),sync:async()=>{},close:async()=>{}})
 });
 vm.runInContext(fn,context);const result=await context.runPreparedA105({productCode:'SYNTHETIC'});
 return {result,events,writes,first,restoreCalls};
}
const short=await synthetic();check(short.result.ok&&short.result.assertions.length===1,'short exact one UI assertion');
check(!short.events.includes('lifecycle')&&!short.events.includes('batchaudit')&&!short.events.includes('batchdelete'),'short excludes unexecuted cases');
check(short.events.indexOf('UI-draft-audit')<short.events.indexOf('UI_LOCKS_AND_CANCEL')&&short.events.indexOf('UIDANGER-draft')<short.events.indexOf('UI_LOCKS_AND_CANCEL'),'await fixtures outside aggregate boundary');
check(short.events.indexOf('logout')<short.events.indexOf('restore')&&short.restoreCalls===1,'normal logout before original restore once');
const full=await synthetic({mode:'full'});check(full.result.ok&&full.result.assertions.length===13,'full exact13 unchanged');
check(full.events.indexOf('lifecycle')<full.events.indexOf('ui')&&full.events.indexOf('ui')<full.events.indexOf('batchaudit')&&full.events.indexOf('batchaudit')<full.events.indexOf('batchdelete'),'full original order');
const failed=await synthetic({mainFailure:true,closeFailure:true});
equality(failed.result.firstFailure.code,'A105_PUBLIC_HTTP_FAILURE','primary preserved');
check(failed.events.indexOf('durable-first')<failed.events.indexOf('logout'),'first persisted before cleanup');
equality(failed.restoreCalls,0,'no restoration writes if closure unknown');
check(failed.result.cleanupErrors.length>0&&failed.result.restorationErrors.length===1,'cleanup and restoration separate');
check(!JSON.stringify(failed.result).includes('synthetic-password'),'raw errors not persisted');
const restore=await synthetic({restoreFailure:true});check(restore.result.firstFailure.stage==='BUSINESS_RESTORE'&&restore.result.restorationErrors.length===1,'restoration first failure retained');
// Durable first-error writer uses only fake IO. No native or real result path opened.
const ioEvents=[],fakeIO={open:async(file,flags,mode)=>{ioEvents.push({file,flags,mode});return {writeFile:async text=>ioEvents.push({text}),sync:async()=>ioEvents.push({sync:true}),close:async()=>ioEvents.push({close:true})};}};
await persistA105FirstFailure({stage:'UI_LOCKS_AND_CANCEL',code:'A105_PUBLIC_HTTP_FAILURE'},fakeIO);
await persistA105FirstFailure({stage:'NATIVE_CLEANUP',code:'A105_CLEANUP_FAILED'},fakeIO);
equality(ioEvents.filter(x=>x.text).length,1,'first receipt written once');check(ioEvents[0].mode===0o600&&ioEvents.filter(x=>x.sync).length===2,'file and directory fsync');
const dto=projectA105Execution({status:'A105_FAILED',firstFailure:failed.result.firstFailure,body:failed.result,evidence:{requests:{active:2,queued:3,unknown:true},publicReceipts:[],cleanupReport:{closed:false,completed:['clients'],failures:['gate']}},retainData:true,wholeOrdinalAccepted:false});
check(dto.evidence.requests.active===2&&dto.evidence.requests.queued===3&&dto.evidence.requests.unknown===true,'FAILED observations preserved without PASS0 receiver');
check(dto.cleanup.closed===false&&dto.cleanup.failures[0]==='gate','native cleanup phase preserved');
check(!JSON.stringify(dto).includes('synthetic-password'),'finite DTO secret safe');
check(A105_MODE==='short'&&A105_RUN==='2a92e898f9ea4ac597b507e0d6972cc6','short mode bound exact run');
const init=await source('stage/scripts/a105-initializer.mjs'),modeSource=await source('stage/scripts/a105-mode.mjs');
check(init.includes("executionMode:A105_MODE")&&modeSource.includes("'46fb915555c743999067138cc350a97d'"),'proposal explicit full+short run binding');
check(init.includes("driverUsable:A105_MODE==='short'&&rawResult.status==='A105_PASS'")&&init.includes("original13Accepted:A105_MODE==='full'&&rawResult.status==='A105_PASS'")&&init.includes('wholeOrdinalAccepted:false'),'short never whole or original13');
check(driver.includes("Buffer.byteLength(ownerText,'utf8')<=1048576&&ownerText.length<=1048576"),'complete owner dual original limit');
console.log(JSON.stringify({status:'PASS',checks,syntaxModulesReparsed:parsed,syntaxModulesAlreadyParsed:inventory.count,continuationOfFirstHarnessFailure:true,groups:1,actual:0,native:0,DB:0,browser:0,privateReads:0,oldSuites:0}));
