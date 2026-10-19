import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {constants} from 'node:fs';
import * as crypto from 'node:crypto';
import vm from 'node:vm';
import {renderB4Properties} from '../stage/scripts/b4-future-driver.mjs';

export const WORKSPACE='/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-real-a135-20261019-0900';
export const RUN='03bda800209b',ROOT='/private/tmp/a135-agent-'+RUN;
export const sha=x=>crypto.createHash('sha256').update(x).digest('hex');
export const plain=x=>JSON.parse(JSON.stringify(x));
// Narrow external-boundary fixture. No real private paths are opened. Artifact
// authenticity, native implementation and browser/business assertions are not
// established here; those boundaries are explicitly fake.
function virtualFS(){
 const files=new Map(),calls=[];let inode=1;
 const put=(path,kind='file',data='',mode=0o600)=>{const value={path,kind,data:Buffer.from(data),mode,ino:inode++};files.set(path,value);return value;};
 const get=path=>{assert(files.has(path),'unseeded fake filesystem access');return files.get(path);};
 const stat=row=>({dev:1,ino:row.ino,uid:process.getuid(),mode:row.mode,nlink:1,size:row.data.length,mtimeMs:1,ctimeMs:1,isDirectory:()=>row.kind==='dir',isFile:()=>row.kind==='file',isSymbolicLink:()=>false});
 const read=path=>Buffer.from(get(path).data);
 const api={lstat:async p=>stat(get(p)),realpath:async p=>{get(p);return p;},readFile:async p=>read(p),readdir:async p=>{get(p);return [...files.keys()].filter(k=>k.startsWith(p+'/')&&!k.slice(p.length+1).includes('/'));},mkdir:async(p,o)=>{assert(!files.has(p));put(p,'dir','',o.mode);calls.push({kind:'mkdir',path:p});},writeFile:async(p,data,o)=>{assert(!files.has(p));put(p,'file',data,o.mode);calls.push({kind:'write',path:p});},unlink:async p=>{assert(files.delete(p));calls.push({kind:'unlink',path:p});},rmdir:async p=>{assert.equal(get(p).kind,'dir');assert(![...files.keys()].some(k=>k.startsWith(p+'/')));files.delete(p);calls.push({kind:'rmdir',path:p});},open:async(p,flags,mode)=>{calls.push({kind:'open',path:p,flags});if(flags&constants.O_CREAT){assert(!files.has(p));put(p,'file','',mode);}const row=get(p);let closed=false;return {stat:async()=>stat(row),readFile:async()=>Buffer.from(row.data),writeFile:async data=>{row.data=Buffer.from(data);calls.push({kind:'handle-write',path:p});},sync:async()=>{assert(!closed);calls.push({kind:'sync',path:p});},close:async()=>{assert(!closed);closed=true;calls.push({kind:'close',path:p});}};}};
 return {files,calls,put,api};
}
export async function driverFixture(){
 const world=virtualFS(),trace=[],publications=[],sourcePins={},handlers=new Map(),timers=new Set();let admitted,access,owner,provider,closed=false,clock=Date.now();
 const pin=(path,hash='a'.repeat(64))=>({path,realpath:path,sha256:hash});
 const jar='/FAKE_PUBLIC/backend/app.jar',frontend='/FAKE_PUBLIC/frontend/index.html',jdk='/FAKE_PUBLIC/java',pw='/FAKE_PUBLIC/playwright/index.mjs',browser='/FAKE_PUBLIC/chrome';
 const artifactPins=[pin(jar),pin(frontend),pin(jdk),pin('/FAKE_PUBLIC/playwright/package.json'),pin(browser)];
 const images={'postgres:16':'sha256:'+'1'.repeat(64),'redis:7':'sha256:'+'2'.repeat(64),'eclipse-temurin:21-jre':'sha256:'+'3'.repeat(64)};
 const prior={runId:'63af78924118',originalPrepared:pin('/FAKE_PUBLIC/prior/prepared.mjs','947f37e81a888bc24d007f5c85dda7514dad65ec891bb66d76ceebf42b37057e'),originalResult:pin('/FAKE_PUBLIC/prior/result.json','cc49d8fd4a8c1a03109473440b279a9528cf44da43e476db8733bd22cda1d545'),businessRestoration:pin('/FAKE_PUBLIC/prior/business.json'),cleanupResult:pin('/FAKE_PUBLIC/prior/cleanup.json'),finalReview:pin('/FAKE_PUBLIC/prior/review.json'),seal:pin('/FAKE_PUBLIC/prior/evidence/seal.json','d1f97d3ff4065e0fa9c630ec73b0daccc668ff38f392c2b8b04dcedd0017c6ef')};
 const accepted=pin('/FAKE_PUBLIC/accepted.json','f532d8fae9983fbdb8f5f5085f6aa56b86ebfcbf4b1a952e84ab5d879db4dad8');
 const input={runId:RUN,runDir:ROOT,sourceRoot:WORKSPACE+'/actual/project',inputPins:[...artifactPins,pin(pw)],artifactPins,images,docker:{socket:'unix:///Users/linzhenyue/.docker/run/docker.sock',daemonId:'fake-pinned-daemon'},toolPath:'/FAKE_PUBLIC/bin',jar,jdk21:jdk,frontendDist:'/FAKE_PUBLIC/frontend',frontendPins:[{relative:'index.html',sha256:'b'.repeat(64)}],priorEvidence:prior,humanWaitMs:60000,maximumWallMs:1800000,playwrightModule:pw,acceptedArtifacts:accepted,operatorAuthorization:pin(WORKSPACE+'/CONTINUATION-AUTHORIZATION.json')};
 for(const p of [WORKSPACE,WORKSPACE+'/actual',input.sourceRoot])world.put(p,'dir','',0o700);
 const json=(p,data)=>world.put(p,'file',JSON.stringify(data));
 json(prior.originalResult.path,{batch:prior.runId,ok:false,passwordReset:{ok:true,responseContract:{responsesCompared:167},cleanup:{fingerprintRestored:true}}});
 json(prior.businessRestoration.path,{runId:prior.runId,responseChecksPassed:167,fingerprintRestored:true,wholeA135Accepted:false,fixtureResidue:{requests:0}});
 json(prior.cleanupResult.path,{runId:prior.runId,status:'COMPLETE',resourcesRemaining:0,credentialFilesRemaining:0,hostProcessGroupsRemaining:0,elevenPortsClosed:true});
 json(prior.finalReview.path,{runId:prior.runId,wholeA135Accepted:false,stop:{bodyOverallPassed:false},actualResetSection:{uniformResponses:167}});
 world.put('/FAKE_PUBLIC/prior/safe.txt','file','fake sealed public source');json(prior.seal.path,{files:[{path:'safe.txt',bytes:25,sha256:sha('fake sealed public source')}]});
 json(accepted.path,{artifactPins,frontendTree:input.frontendPins,images,daemonObservation:input.docker.daemonId});
 const baseline={containers:['9'.repeat(64)],volumes:['preexisting-volume'],networks:['8'.repeat(64)]};
 const io={daemonIdentity:async()=>input.docker.daemonId,inspect:async(kind,id)=>{assert.equal(kind,'image');assert(Object.values(images).includes(id));return {id,Id:id};},fixedPortEmpty:async port=>[54270,63270,18270,15270].includes(port),command:async(exe,args)=>{assert.equal(exe,'docker');const a=args.slice(2);let rows;if(a[0]==='ps')rows=baseline.containers;else if(a[0]==='volume'&&a[1]==='ls')rows=baseline.volumes;else if(a[0]==='network'&&a[1]==='ls')rows=baseline.networks;else assert.fail('unplanned fake command');trace.push('readonly:'+a[0]);return {closed:true,code:0,timedOut:false,err:'',out:rows.join('\n')+'\n'};},registerFrozenStatement:spec=>{assert.equal(spec.owner,'A135_AGENT_COMPANION');assert.equal(spec.sha256,sha(spec.statement));trace.push('actor-statement-registered');}};
 const persist=async record=>{publications.push(plain(record));trace.push('persist:'+record.kind);};
 const bridgeFactory=plan=>{admitted=plan;const runtime={state:{cleanupReceipt:null},assertCurrentIdentity:async()=>{}};let current=null;const phases={observeBackendContainer:async()=>current,evidence:()=>({current,pending:false,unknown:false})};access={io,runtime,phases,cid:role=>role==='pg'?'4'.repeat(64):'5'.repeat(64),persist};
 return {accessNative:()=>access,provision:async()=>{plan.a135Control.assertActive();trace.push('provision');},startBackend:async phase=>{assert.equal(phase,'main');current={id:'6'.repeat(64)};trace.push('backend');return {containerId:current.id};},sql:async statement=>{assert.equal((statement.match(/UPDATE public.sys_user SET/g)??[]).length,3);return {receipt:{commitState:'COMMITTED'},text:JSON.stringify(Object.values(plan.actors).map((a,i)=>({id:`00000000-0000-4000-8000-00000000000${i+1}`,username:a.username})))};},closeNative:async({retainData})=>{trace.push('native-close');current=null;const retain=retainData||plan.a135Control.mustRetain();if(!retain)runtime.state.cleanupReceipt={closed:true,runId:RUN,containers:['4'.repeat(64),'5'.repeat(64)],volumes:['a135-agent-'+RUN+'-pg','a135-agent-'+RUN+'-redis'],network:'7'.repeat(64)};return {clientsClosed:true,retainData:retain};}};};
 const providerFactory=({plan})=>{provider={waitMainHealth:async()=>{},startFrontend:async()=>{},drain:async()=>{trace.push('provider-close');closed=true;},coverage:()=>({clientsClosed:closed,agentLoginAttempts:4}),abort:()=>{trace.push('provider-abort');}};return provider;};
 const sourceDirectory=new URL('../stage/scripts/',import.meta.url);const context=vm.createContext({Buffer,JSON,URL,AbortController,AbortSignal,structuredClone,console,Date:class extends Date{static now(){return clock;}},setTimeout(fn,ms){const token={fn,ms};timers.add(token);return token;},clearTimeout(token){timers.delete(token);},process:{getuid:()=>process.getuid(),on(signal,handler){if(!handlers.has(signal))handlers.set(signal,new Set());handlers.get(signal).add(handler);},removeListener(signal,handler){handlers.get(signal)?.delete(handler);}}});
 const replacements={
  './b4-native-bridge.mjs':{createB4Bridge:bridgeFactory},
  './b4-manual-provider.mjs':{createB4ManualProvider:providerFactory,publicA135ProviderFailure:()=>'A135_PROVIDER_FAILED'},
  './helpers/login-dom-contract.mjs':{publicDomDiagnostic:()=>({})},
  './b4-future-driver.mjs':{renderB4Properties,waitB4SubstrateReady:async()=>{trace.push('readiness');}},
  './local-runtime.mjs':{verifyInputPins:async pins=>{assert(pins.length>0);for(const p of pins)assert(/^[a-f0-9]{64}$/.test(p.sha256));trace.push('fake-public-pins');},concreteNativeIO:()=>io},
  './human-only-owner.mjs':{createHumanOnlyOwner:(plan,bridge)=>{owner={abort:()=>trace.push('owner-abort'),closeNative:options=>bridge.closeNative(options)};return owner;}},
  './a135-pg-credential-proof.mjs':{verifyA135DatabaseCredentials:async()=>({contractVersion:1,state:'A135_DATABASE_CREDENTIALS_VERIFIED',runId:RUN,databaseOid:'16384',systemIdentifier:'7487023409900560001',serverVersionNumber:160014,positiveCount:1,negativeCount:1,negativeSqlstateObserved:false}),projectA135PgCredentialFailure:()=>null},
  'node:fs/promises':{...world.api,default:world.api},
  'node:crypto':{...crypto,randomBytes:n=>Buffer.alloc(n,7),pbkdf2Sync:(password,salt,iterations,length,digest)=>{assert.equal(iterations,600000);assert.equal(digest,'sha256');return Buffer.alloc(length,8);}},
 };
 const cache=new Map();
 async function load(name){if(cache.has(name))return cache.get(name);const url=new URL(name,sourceDirectory),text=await fs.readFile(url,'utf8');sourcePins[name]=sha(text);const m=new vm.SourceTextModule(text,{context,identifier:url.href});cache.set(name,m);await m.link(async spec=>{if(spec==='./a135-control.mjs')return load('a135-control.mjs');const values=replacements[spec]??(spec.startsWith('node:')?await import(spec):null);assert(values,'unplanned module dependency');const synthetic=new vm.SyntheticModule(Object.keys(values),function(){for(const[k,v]of Object.entries(values))this.setExport(k,v);},{context});return synthetic;});return m;}
 const module=await load('human-only-driver.mjs');await module.evaluate();const driver=module.namespace,control=cache.get('a135-control.mjs').namespace;
 // Shared host JSON intentionally matches real Node module object prototypes.
 context.input=input;const plan=driver.defineHumanOnlyPlan(vm.runInContext('JSON.parse(JSON.stringify(input))',context));
 const approval={status:'APPROVED',id:'A135_FAKE_APPROVAL',scope:plan.approvalScope,runId:RUN,planSha256:sha(JSON.stringify(plan)),budget:driver.humanOnlyBudget,oneRun:true,initialProvisioning:true,automaticPasswordLogin:true,authenticationOperator:'codex',normalUiOnly:true,formalWrites:false,claimDirectory:ROOT+'-approval'};
 const ready={status:'CODEX_OPERATOR_READY',operator:'codex',runId:RUN,authenticationMethod:'normal-ui-password',userInstructionsSha256:plan.operatorAuthorization.sha256};
 return {driver,control,plan,approval,ready,input,world,trace,publications,sourcePins,context,timers,handlers,clock:{get:()=>clock,set:value=>{clock=value;}},emit(signal){for(const fn of [...(handlers.get(signal)??[])])fn();},admitted:()=>admitted,async execute(options={}){return driver.executeHumanOnly({plan,approval,ready,chromium:{executablePath:()=>browser},fsIO:world.api,runBody:async()=>({ok:true}),...options});}};
}
