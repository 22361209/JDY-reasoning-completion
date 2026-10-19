import test from 'node:test';
import assert from 'node:assert/strict';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import * as url from 'node:url';
import vm from 'node:vm';
import * as plans from '../stage/scripts/recovery-plan.mjs';
import * as properties from '../stage/scripts/required-properties.mjs';
const file=new URL('../stage/scripts/future-initializer.mjs',import.meta.url),source=await readFile(file,'utf8');
const root=url.fileURLToPath(new URL('../',import.meta.url)).replace(/\/$/,'');
const frozenExternal=JSON.parse(await readFile(new URL('../EXTERNAL-INPUTS.json',import.meta.url),'utf8'));
const jarBytes=await readFile(frozenExternal.jar.path); // Pinned public JAR, never a private/config input.
const sha=x=>crypto.createHash('sha256').update(x).digest('hex');assert.equal(sha(jarBytes),frozenExternal.jar.sha256);
async function loadModules(capability,getPlan){
 const context=vm.createContext({Date,Buffer,process:{getuid:()=>501,pid:123},setTimeout,clearTimeout,AbortSignal});vm.runInContext('globalThis.structuredClone = value => JSON.parse(JSON.stringify(value));',context);
 const host={ 'node:assert/strict':{default:assert},'node:fs/promises':{},'node:fs':{constants:fs.constants},'node:path':{default:path},'node:url':{fileURLToPath:url.fileURLToPath},'node:crypto':{createHash:crypto.createHash,randomBytes:crypto.randomBytes},'./helpers/owned-frontend.mjs':{createOwnedFrontend:()=>{throw Error('native frontend forbidden');}},'./required-properties.mjs':properties,'./prelogin-recovery.mjs':{assertPreloginRecoveryPrepared:(cap,{plan:p})=>{assert.equal(cap,capability);assert.equal(p,getPlan());}}};
 const synthetic=spec=>{const values=host[spec];assert(values,'unexpected '+spec);return new vm.SyntheticModule(Object.keys(values),function(){for(const[k,v]of Object.entries(values))this.setExport(k,v);},{context});};
 const planFile=new URL('../stage/scripts/recovery-plan.mjs',import.meta.url),planModule=new vm.SourceTextModule(await readFile(planFile,'utf8'),{context,identifier:planFile.href});await planModule.link(synthetic);await planModule.evaluate();
 const module=new vm.SourceTextModule(source,{context,identifier:file.href,initializeImportMeta:m=>m.url=file.href});await module.link(spec=>spec==='./recovery-plan.mjs'?planModule:synthetic(spec));await module.evaluate();return {module:module.namespace,livePlans:planModule.namespace};
}
async function fixture(){
 const calls=[],files=new Map(),dirs=new Map(),capability={},controller=new AbortController();let inode=100,plan;const {module,livePlans}=await loadModules(capability,()=>plan);
 const external={...frozenExternal,frontend:[],runtimeFiles:[]};files.set(external.jar.path,{bytes:jarBytes,ino:inode++,mode:0o600});
 const manifest={files:[]};for(const relative of ['stage/control/classes/FenceControl.class','stage/project/scripts/a119-account-set-switch-ui-regression.mjs']){const pathname=root+'/'+relative,bytes=await readFile(pathname);files.set(pathname,{bytes,ino:inode++,mode:0o600});manifest.files.push({path:pathname,realpath:pathname,sha256:sha(bytes)});}
 const proposal=livePlans.defineRecoveryProposal({task:'A119_UI',runId:plans.SOURCE_RUN,attemptId:plans.RECOVERY_ATTEMPT,assemblyManifestSha256:'a'.repeat(64),externalInputsSha256:'b'.repeat(64)});
 const approval={...proposal,status:'APPROVED',approvalId:'FIXED_INITIALIZER_TEST',scopeDigest:sha(JSON.stringify(proposal)),oneRun:true,retainedSubstrateReuseApproved:true,automaticPasswordLogin:true,passwordSubmissionByTool:true,normalUiLogin:true,originalForms:true,initialProvisioning:false,formalWrites:false,actorBootstrap:false,passwordReset:false};
 plan=livePlans.bindRecoveryPublicPlan(livePlans.admitRecoveryProposal(proposal,approval),{external,manifest});plan.privateInitialEnv={POSTGRES_PASSWORD:'F'.repeat(43),POSTGRES_DB:'jdy_erp',POSTGRES_USER:'jdy'};plan.pgReadiness={fixedFake:true};plan.outcome={sqlUnknown:false,sqlPending:false,httpUnknown:false,httpPending:0,clientUnknown:false,receiptUnknown:false,retainRequired:false};
 const stat=p=>{const d=dirs.get(p),f=files.get(p);assert(d||f,'unexpected fake path '+p);const v=d??f;return {uid:501,gid:20,dev:1,ino:v.ino,mode:(d?0o40000:0o100000)|v.mode,nlink:1,size:f?.bytes.length??0,isDirectory:()=>!!d,isFile:()=>!!f,isSymbolicLink:()=>false};};
 const fsIO={lstat:async p=>stat(p),realpath:async p=>p,mkdir:async(p,o)=>{calls.push(['mkdir',p]);if(dirs.has(p)){assert(o.recursive);return;}dirs.set(p,{ino:inode++,mode:o.mode});},writeFile:async(p,b,o)=>{calls.push(['write',p]);assert(!files.has(p));files.set(p,{ino:inode++,mode:o.mode,bytes:Buffer.from(b)});},readFile:async(p,enc)=>{calls.push(['read',p]);assert.notEqual(p,plan.loginCredentialFile,'old credentials must not be opened by artifact initializer');const b=files.get(p)?.bytes;assert(b);return enc?b.toString(enc):Buffer.from(b);},copyFile:async(a,b)=>{calls.push(['copy',b]);assert(files.has(a)&&!files.has(b));files.set(b,{ino:inode++,mode:0o600,bytes:Buffer.from(files.get(a).bytes)});},chmod:async(p,mode)=>{files.get(p).mode=mode;},unlink:async p=>{calls.push(['unlink',p]);assert(files.delete(p));},open:async(p,flags,mode)=>{if(flags==='r'){assert(dirs.has(p));return {sync:async()=>calls.push(['dir-sync',p]),close:async()=>{}};}assert((flags&fs.constants.O_EXCL)!==0&&!files.has(p));files.set(p,{ino:inode++,mode,bytes:Buffer.alloc(0)});return {writeFile:async b=>files.get(p).bytes=Buffer.from(b),sync:async()=>calls.push(['file-sync',p]),close:async()=>{}};}};
 return {module,plan,proposal,approval,manifest,external,capability,controller,fsIO,calls,files,dirs};
}
test('real recovery claim and initializer create only new artifacts and configuration with existing actor credentials untouched',async()=>{
 const f=await fixture();await f.module.claimAssemblyOnce(f.plan,f.approval,f.fsIO);const claim=JSON.parse(f.files.get(f.plan.claimDirectory+'/claim.json').bytes);assert.equal(claim.attemptId,plans.RECOVERY_ATTEMPT);assert.equal(claim.sourceRunId,plans.SOURCE_RUN);assert(f.calls.some(([op,p])=>op==='dir-sync'&&p===f.plan.claimDirectory));
 const result=await f.module.initializeAssemblyPrivate(f.plan,f.external,f.manifest,{recoveryCapability:f.capability,signal:f.controller.signal,fsIO:f.fsIO});assert.equal(result.plan,f.plan);assert.equal(result.created.length,1);assert.equal(result.created[0].path,f.plan.runDir+'/'+plans.RECOVERY_PHASE+'/backend.properties');assert.deepEqual(Object.keys(f.plan.backend.phaseConfigs),[plans.RECOVERY_PHASE]);assert.equal(f.plan.initialActorHashes,undefined);assert.equal(f.plan.privateInitialEnv.POSTGRES_PASSWORD,'F'.repeat(43));assert(!f.calls.some(([op,p])=>p===f.plan.loginCredentialFile));
 const text=f.files.get(result.created[0].path).bytes.toString();properties.assertRequiredPasswordResetProperties(text,{jarSha256:f.external.jar.sha256,redisHost:f.plan.redis.host,redisPort:6379,redisKeyPrefix:f.plan.target.passwordResetRedisPrefix});
 await f.module.cleanupAssemblyPrivate(result.created,f.fsIO);assert(!f.files.has(result.created[0].path));assert.deepEqual(f.calls.filter(([op])=>op==='unlink').map(([,p])=>p),[result.created[0].path]);
});
test('wrong capability public-plan drift and consumed-claim drift reject before any new artifact directory',async()=>{
 for(const mode of ['capability','public-plan','claim']){const f=await fixture();await f.module.claimAssemblyOnce(f.plan,f.approval,f.fsIO);if(mode==='public-plan')f.plan.scope.apiOrigin='http://127.0.0.1:18276';if(mode==='claim')f.files.get(f.plan.claimDirectory+'/claim.json').bytes=Buffer.from(JSON.stringify({...JSON.parse(f.files.get(f.plan.claimDirectory+'/claim.json').bytes),attemptId:'0'.repeat(32)}));const before=f.calls.length;await assert.rejects(f.module.initializeAssemblyPrivate(f.plan,f.external,f.manifest,{recoveryCapability:mode==='capability'?{}:f.capability,signal:f.controller.signal,fsIO:f.fsIO}));assert(!f.calls.slice(before).some(([op])=>['mkdir','copy','write'].includes(op)));}
});
