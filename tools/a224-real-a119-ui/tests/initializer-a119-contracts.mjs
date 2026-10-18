import assert from 'node:assert/strict';
import test from 'node:test';
import {constants} from 'node:fs';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash,pbkdf2Sync} from 'node:crypto';
import {defineAssemblyProposal,admitAssemblyProposal,claimAssemblyOnce,initializeAssemblyPrivate,provisionAssemblyActors,actorBootstrapSql,cleanupAssemblyPrivate} from '../stage/scripts/future-initializer.mjs';
const packet=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const sha=value=>createHash('sha256').update(value).digest('hex');
const proposal=()=>defineAssemblyProposal({task:'A119_UI',runId:'f'.repeat(32),assemblyManifestSha256:'a'.repeat(64),externalInputsSha256:'b'.repeat(64)});
const approval=p=>({status:'APPROVED',approvalId:'offline-test-only',task:p.task,runId:p.runId,scopeDigest:sha(JSON.stringify(p)),assemblyManifestSha256:p.assemblyManifestSha256,externalInputsSha256:p.externalInputsSha256,budget:structuredClone(p.budget),oneRun:true,initialProvisioning:true,automaticPasswordLogin:true,passwordSubmissionByTool:true,formalWrites:false,originalClauses:false,manualOriginalClauses:[],claimDirectory:p.claimDirectory,executionMode:'CODEX_NORMAL_UI_AUTH',operator:'codex',normalUiLogin:true,originalForms:true,humanReadyClaim:false});
const admitted=()=>{const p=proposal(),a=approval(p);return {p,a,plan:admitAssemblyProposal(p,a)};};
function memoryFs(){
 const nodes=new Map(),events=[];let inode=0;
 const fail=code=>{throw Object.assign(Error(code),{code});};
 const node=(name)=>nodes.get(name)||fail('ENOENT');
 const stat=n=>({dev:17,ino:n.ino,uid:process.getuid(),nlink:1,mode:n.mode,isDirectory:()=>n.kind==='dir',isFile:()=>n.kind==='file',isSymbolicLink:()=>n.kind==='link',...n.stat});
 function dir(name){if(nodes.has(name))return;const parent=path.dirname(name);if(parent!==name)dir(parent);nodes.set(name,{kind:'dir',mode:0o700,ino:++inode});}
 function put(name,data,mode=0o600){dir(path.dirname(name));nodes.set(name,{kind:'file',mode,ino:++inode,data:Buffer.from(data)});}
 dir('/private/tmp');
 const fsIO={
  async mkdir(name,{recursive=false,mode}={}){events.push({op:'mkdir',name,recursive,mode});if(nodes.has(name)){if(recursive&&node(name).kind==='dir')return;fail('EEXIST');}if(recursive)dir(path.dirname(name));assert.equal(node(path.dirname(name)).kind,'dir');nodes.set(name,{kind:'dir',mode,ino:++inode});},
  async lstat(name){return stat(node(name));},
  async realpath(name){return node(name).realpath??name;},
  async open(name,flags,mode){events.push({op:'open',name,flags,mode});if(flags==='r'){assert.equal(node(name).kind,'dir');return {async sync(){},async close(){}};}assert.equal(flags,constants.O_CREAT|constants.O_EXCL|constants.O_WRONLY|constants.O_NOFOLLOW);assert.equal(mode,0o600);assert.equal(node(path.dirname(name)).kind,'dir');if(nodes.has(name))fail('EEXIST');put(name,'',mode);return {async writeFile(value){node(name).data=Buffer.from(value);},async sync(){},async close(){}};},
  async writeFile(name,data,{flag,mode}){events.push({op:'writeFile',name,flag,mode});assert.equal(flag,'wx');assert.equal(mode,0o600);assert.equal(node(path.dirname(name)).kind,'dir');if(nodes.has(name))fail('EEXIST');put(name,data,mode);},
  async readFile(name,encoding){const value=Buffer.from(node(name).data);return encoding?value.toString(encoding):value;},
  async copyFile(from,to,flags){events.push({op:'copyFile',from,name:to,flags});assert.equal(flags,constants.COPYFILE_EXCL);assert.equal(node(path.dirname(to)).kind,'dir');if(nodes.has(to))fail('EEXIST');put(to,node(from).data,node(from).mode);},
  async chmod(name,mode){events.push({op:'chmod',name,mode});node(name).mode=mode;},
  async unlink(name){events.push({op:'unlink',name});assert.equal(node(name).kind,'file');nodes.delete(name);}
 };
 return {fsIO,nodes,events,put};
}
async function fixture({claim=true}={}){
 const {p,a,plan}=admitted(),mem=memoryFs();
 const pin=(name,content,relative)=>{mem.put(name,content);return {path:name,realpath:name,sha256:sha(content),...(relative?{relative}:{})};};
 const manifest={files:[pin(packet+'/stage/project/scripts/original-leaf.mjs','offline leaf'),pin(packet+'/stage/control/classes/FenceControl.class','offline control')]};
 const external={toolPath:'/offline/bin',docker:{socket:'unix:///offline/docker.sock',daemonId:'offline-daemon'},images:{'postgres:16':'sha256:'+'1'.repeat(64),'redis:7':'sha256:'+'2'.repeat(64),'eclipse-temurin:21-jre':'sha256:'+'3'.repeat(64)},jar:pin('/offline/backend.jar','offline jar'),frontend:[pin('/offline/index.html','offline frontend','index.html')],runtimeFiles:[pin('/offline/runtime','offline runtime')],jdk21:'/offline/java'};
 plan.outcome={sqlUnknown:false,sqlPending:false,httpUnknown:false,httpPending:0,clientUnknown:false,receiptUnknown:false,retainRequired:false};
 if(claim)await claimAssemblyOnce(plan,a,mem.fsIO);
 return {p,a,plan,manifest,external,...mem};
}

// All acquisitions below are in memory. No real port, process, HTTP, database,
// browser, login or private run directory is accessed by this contract.
test('proposal admits only A119_UI with unchanged isolated resource limits and Codex login declaration',()=>{
 const p=proposal();assert.equal(p.status,'NOT_APPROVED');assert.equal(p.mode,'PROPOSAL_ONLY_NOT_AUTHORIZED');assert.equal(p.approvedDriver,false);assert.equal(p.admission.approved,false);
 assert.equal(p.executionMode,'CODEX_NORMAL_UI_AUTH');assert.equal(p.operator,'codex');assert.equal(p.humanReadyClaim,false);
 assert.equal(p.runDir,'/private/tmp/a224-a119_ui-'+'f'.repeat(32));assert.deepEqual(p.ports,{pg:54276,redis:63276,backend:18276,frontend:15276});
 for(const [key,value]of Object.entries({pgContainers:1,redisContainers:1,backendContainers:1,backendPeak:1,volumes:2,networks:1,frontendProxy:1,fixtureUsers:2,migrationSeedUsers:3,browserLaunches:2,browserContexts:2,browserPeak:1,contextPeak:1,agentSuccessfulLogins:2,humanSuccessfulLogins:0,humanAdditionalSensitiveSubmissions:0,a119OwnedOldSalesOrders:1,a119OwnedOldSalesOrderLines:1,fullRegressionRuns:0,automaticReruns:0,formalWrites:false,initialCredentialGeneration:true,automaticPasswordLogin:true,passwordSubmissionByTool:true}))assert.equal(p.budget[key],value,key);
 for(const task of ['A105','A136','A119_JAVA','a119_ui'])assert.throws(()=>defineAssemblyProposal({...p,task}));
 for(const runId of ['f'.repeat(31),'f'.repeat(33),'F'.repeat(32),'g'.repeat(32),'../run'])assert.throws(()=>defineAssemblyProposal({...p,runId}));
});

test('admission binds exact approval and cannot be replaced by a fabricated human READY',()=>{
 const {p,a,plan}=admitted();assert.deepEqual(plan.agentAuthorization,{operator:'codex',normalUiLogin:true,originalForms:true,task:'A119_UI',runId:p.runId,maxLogins:2});assert.equal(plan.approvedDriver,true);assert.equal(plan.admission.approved,true);assert.equal(p.admission.approved,false);
 const changed={status:'NOT_APPROVED',approvalId:'bad/id',task:'A136',runId:'e'.repeat(32),scopeDigest:'0'.repeat(64),assemblyManifestSha256:'0'.repeat(64),externalInputsSha256:'0'.repeat(64),budget:{...p.budget,browserContexts:3},oneRun:false,initialProvisioning:false,automaticPasswordLogin:false,passwordSubmissionByTool:false,formalWrites:true,originalClauses:true,manualOriginalClauses:['other'],claimDirectory:p.claimDirectory+'-other',executionMode:'HUMAN',operator:'human',normalUiLogin:false,originalForms:false,humanReadyClaim:true};
 for(const [key,value]of Object.entries(changed)){assert.throws(()=>admitAssemblyProposal(p,{...a,[key]:value}),key);const missing={...a};delete missing[key];assert.throws(()=>admitAssemblyProposal(p,missing),key+' missing');}
 const ready={status:'READY_AT_MAC',userProvided:true,runId:p.runId,sourceThreadId:'fake',userMessageId:'fake',observedAt:new Date().toISOString()};
 assert.throws(()=>admitAssemblyProposal(p,{...a,status:'NOT_APPROVED'},ready));assert.throws(()=>admitAssemblyProposal({...p,ready},a));assert.throws(()=>admitAssemblyProposal({...p,ports:{...p.ports,frontend:12345}},a));
});

test('claim is exclusive and verifies approval before creating any file',async()=>{
 const f=await fixture();const record=JSON.parse(await f.fsIO.readFile(f.plan.claimDirectory+'/claim.json','utf8'));assert.deepEqual(record,{status:'CONSUMED_NO_AUTOMATIC_RETRY',runId:f.plan.runId,approvalId:f.a.approvalId,scopeDigest:f.a.scopeDigest});await assert.rejects(claimAssemblyOnce(f.plan,f.a,f.fsIO),/EEXIST/);
 const other=await fixture({claim:false});await assert.rejects(claimAssemblyOnce(other.plan,{...other.a,operator:'human'},other.fsIO));assert.equal(other.events.length,0);
});

test('unadmitted, mutated, missing or altered claims reject before private initialization',async()=>{
 const f=await fixture({claim:false});await assert.rejects(initializeAssemblyPrivate(f.plan,f.external,f.manifest,{fsIO:f.fsIO}),/ENOENT/);assert.equal(f.events.length,0);
 await assert.rejects(initializeAssemblyPrivate(f.p,f.external,f.manifest,{fsIO:f.fsIO}));assert.equal(f.events.length,0);
 for(const [key,value]of [['runDir','/private/tmp/other'],['operator','human'],['agentAuthorization',{...f.plan.agentAuthorization,maxLogins:3}],['budget',{...f.plan.budget,fixtureUsers:3}]]){await assert.rejects(initializeAssemblyPrivate({...f.plan,[key]:value},f.external,f.manifest,{fsIO:f.fsIO}));assert.equal(f.events.length,0);}
 await claimAssemblyOnce(f.plan,f.a,f.fsIO);const count=f.events.length;const file=f.plan.claimDirectory+'/claim.json';const original=Buffer.from(f.nodes.get(file).data);f.nodes.get(file).data=Buffer.from(JSON.stringify({...JSON.parse(original),runId:'e'.repeat(32)}));await assert.rejects(initializeAssemblyPrivate(f.plan,f.external,f.manifest,{fsIO:f.fsIO}),/ASSEMBLY_CLAIM_BINDING/);assert.equal(f.events.length,count);
 f.nodes.get(file).data=original;f.nodes.get(file).mode=0o644;await assert.rejects(initializeAssemblyPrivate(f.plan,f.external,f.manifest,{fsIO:f.fsIO}),/ASSEMBLY_CLAIM_FILE/);assert.equal(f.events.length,count);
});

test('private initialization preserves shared outcome and generates exactly two original ADMIN actors',async()=>{
 const f=await fixture(),outcome=f.plan.outcome;const initialized=await initializeAssemblyPrivate(f.plan,f.external,f.manifest,{fsIO:f.fsIO});assert.strictEqual(initialized.plan,f.plan);assert.strictEqual(f.plan.outcome,outcome);assert.deepEqual(Object.keys(f.plan.caseActors),['normal','fault']);assert.strictEqual(f.plan.caseActors,f.plan.initialActors);
 const credentials=JSON.parse(await f.fsIO.readFile(f.plan.loginCredentialFile,'utf8'));assert.equal(credentials.accountSet,'BLD-TEST');assert.equal(credentials.actors.length,2);assert.notEqual(credentials.actors[0].initialPassword,credentials.actors[1].initialPassword);
 for(const c of credentials.actors){const actor=f.plan.initialActors[c.role];assert.equal(c.username,'r_a119_'+c.role+'_'+f.plan.runId);assert(/^[A-Za-z0-9_-]{32}$/.test(c.initialPassword),'initial password format');assert.equal(actor.roleCode,'ADMIN');assert.equal(actor.generation,0);assert.equal(actor.accountSetId,'00000000-0000-0000-0000-000000000001');assert.equal(actor.accountSetCode,'BLD-TEST');const encoded=f.plan.initialActorHashes[c.role];assert(/^\{pbkdf2-sha256-v1\}[a-f0-9]{96}$/.test(encoded),'PBKDF2 format');const raw=Buffer.from(encoded.slice('{pbkdf2-sha256-v1}'.length),'hex');assert(pbkdf2Sync(c.initialPassword,raw.subarray(0,16),600000,32,'sha256').equals(raw.subarray(16)),'password and hash binding');}
 assert.equal(initialized.created.length,2);assert.deepEqual(initialized.created.map(p=>p.path),[f.plan.loginCredentialFile,f.plan.runDir+'/a119-ui/backend.properties']);assert.deepEqual(Object.keys(f.plan.backend.phaseConfigs),['a119-ui']);assert.deepEqual(f.plan.network,{name:f.plan.owner+'-network'});assert.equal(f.plan.volumes.length,2);assert.equal(f.plan.containers.length,2);
 assert.equal(f.plan.backend.phaseConfigs['a119-ui'].port,18276);const properties=f.plan.backend.phaseConfigs['a119-ui'].expectedProperties;assert(properties.includes('jdy.dev-auth.enabled=false\n'));assert(properties.includes('jdy.security.dev-open-api=false\n'));assert(properties.includes('spring.profiles.active=local\n'));assert(properties.includes('jdy.inventory.test-adjustment-api.allowed-account-set-codes=BLD-TEST\n'));
 for(const pin of f.plan.inputPins){assert.equal(sha(await f.fsIO.readFile(pin.path)),pin.sha256);assert.equal(await f.fsIO.realpath(pin.path),pin.realpath);}
 for(const event of f.events.filter(e=>e.op==='writeFile')){assert.equal(event.flag,'wx');assert.equal(event.mode,0o600);}for(const [name,n]of f.nodes)if(name===f.plan.runDir||name.startsWith(f.plan.runDir+'/'))assert.equal(n.mode,n.kind==='dir'?0o700:0o600);
 const recordText=[...f.nodes].filter(([name])=>name.startsWith(f.plan.claimDirectory+'/')).map(([,n])=>n.data.toString()).join('\n');for(const secret of [f.plan.privateInitialEnv.POSTGRES_PASSWORD,...credentials.actors.map(c=>c.initialPassword),...Object.values(f.plan.initialActorHashes)])assert(!recordText.includes(secret),'metadata records exclude private values');
 // Exact deletion covers only the two tracked private files. Ownership and all
 // failure/initialization receipts plus copied inputs remain available.
 const retained=[...f.nodes.keys()].filter(name=>!initialized.created.some(p=>p.path===name));await cleanupAssemblyPrivate(initialized.created,f.fsIO);for(const name of retained)assert(f.nodes.has(name));assert.deepEqual(f.events.filter(e=>e.op==='unlink').map(e=>e.name),initialized.created.map(p=>p.path));
});

test('copy pin mismatch and cancellation fail without generating credentials',async()=>{
 const f=await fixture();f.manifest.files[0].sha256='0'.repeat(64);await assert.rejects(initializeAssemblyPrivate(f.plan,f.external,f.manifest,{fsIO:f.fsIO}));assert(!f.nodes.has(f.plan.runDir+'/private/login-credentials.json'));assert(!f.plan.initialActors);
 const cancelled=await fixture(),controller=new AbortController();controller.abort();const before=cancelled.events.length;await assert.rejects(initializeAssemblyPrivate(cancelled.plan,cancelled.external,cancelled.manifest,{fsIO:cancelled.fsIO,signal:controller.signal}));assert.equal(cancelled.events.length,before);
});

test('partial acquisition preserves intent and failure metadata without private content',async()=>{
 const f=await fixture(),copyFile=f.fsIO.copyFile;f.fsIO.copyFile=async(...args)=>{await copyFile(...args);throw Error('offline partial copy');};await assert.rejects(initializeAssemblyPrivate(f.plan,f.external,f.manifest,{fsIO:f.fsIO}),/INITIALIZATION_ACQUISITION_FAILED_OR_PARTIAL/);
 const records=[...f.nodes].filter(([name])=>name.startsWith(f.plan.claimDirectory+'/initialization-')).map(([,n])=>JSON.parse(n.data));assert(records.some(r=>r.state==='FAILED_OR_PARTIAL'&&r.kind==='COPY'));assert(records.every(r=>!('password' in r)&&!('content' in r)&&!('sha256' in r)));assert(f.nodes.has(f.plan.sourceRoot+'/scripts/original-leaf.mjs'));assert(!f.nodes.has(f.plan.runDir+'/private/login-credentials.json'));
});

test('actor provisioning issues one original two-actor SQL transaction and no browser or HTTP operation',async()=>{
 const {plan}=admitted();plan.privateOwnerCapability='offline-capability';plan.initialActors=Object.fromEntries(['normal','fault'].map((key,i)=>[key,{userId:'00000000-0000-0000-0000-00000000000'+(i+2),username:'r_a119_'+key+'_'+plan.runId,displayName:'A224 '+key,roleCode:'ADMIN',accountSetId:'00000000-0000-0000-0000-000000000001',accountSetCode:'BLD-TEST',generation:0}]));plan.initialActorHashes={normal:'{pbkdf2-sha256-v1}'+'a'.repeat(96),fault:'{pbkdf2-sha256-v1}'+'b'.repeat(96)};
 const registered=[],executed=[];const poison=new Proxy({}, {get(){throw Error('bootstrap browser/backend access forbidden');}});const runtime={pg:{exec:async s=>{executed.push(s);return JSON.stringify({terminal:'COMMIT',actorCount:2});}}};const io={registerFrozenStatement:entry=>registered.push(entry)};await provisionAssemblyActors(plan,io,runtime,poison,poison);assert.equal(executed.length,1);assert.equal(registered.length,1);assert.equal(registered[0].statement,executed[0]);assert.equal(registered[0].sha256,sha(executed[0]));assert.equal(registered[0].privateOwnerCapability,plan.privateOwnerCapability);
 const sql=actorBootstrapSql(plan,['normal','fault']);assert.equal(executed[0],sql);assert(sql.startsWith("BEGIN; SET LOCAL lock_timeout='5s'; LOCK TABLE public.sys_user,public.sys_user_role,public.sys_user_account_set,public.sys_account_set IN SHARE ROW EXCLUSIVE MODE;"));assert.equal((sql.match(/INSERT INTO public.sys_user\(/g)||[]).length,2);assert.equal((sql.match(/INSERT INTO public.sys_user_role\(/g)||[]).length,2);assert.equal((sql.match(/INSERT INTO public.sys_user_account_set\(/g)||[]).length,2);assert.equal((sql.match(/RAISE EXCEPTION 'ASSEMBLY_ACTOR_SCOPE'/g)||[]).length,2);assert(sql.endsWith("COMMIT; SELECT json_build_object('terminal','COMMIT','actorCount',2);"));assert(!/UPDATE|DELETE|DROP|TRUNCATE|system\/login/.test(sql));
 let attempts=0;await assert.rejects(provisionAssemblyActors(plan,io,{pg:{exec:async()=>{attempts++;return '{"terminal":"ROLLBACK","actorCount":2}';}}},poison,poison));assert.equal(attempts,1);
});

test('private cleanup refuses changed identity, type, mode or bytes and preserves retained evidence',async()=>{
 for(const change of [n=>n.ino++,n=>n.stat={dev:99},n=>n.stat={nlink:2},n=>n.kind='link',n=>n.mode=0o644,n=>n.data=Buffer.from('changed')]){const f=memoryFs(),file='/offline/private/value';f.put(file,'offline private value');f.put('/offline/claim/retained.json','offline receipt');const s=await f.fsIO.lstat(file),pin={path:file,dev:s.dev,ino:s.ino,sha256:sha('offline private value')};change(f.nodes.get(file));await assert.rejects(cleanupAssemblyPrivate([pin],f.fsIO));assert(f.nodes.has(file));assert(f.nodes.has('/offline/claim/retained.json'));assert(!f.events.some(e=>e.op==='unlink'));}
});

test('initializer has no unreachable side-task or human-ready dependency',async()=>{
 const source=await readFile(packet+'/stage/scripts/future-initializer.mjs','utf8');assert(!/A105|A136|READY_AT_MAC|userProvided|onHumanReady|createManualBrowserRuntime|fenceA136NativeActor/.test(source));assert(!/\b(?:rm|rmdir)\s*\(/.test(source));assert(!/plan\.outcome\s*=/.test(source));assert(!/network\s*=\s*\{[^}]*internal\s*:/.test(source));assert.equal(admitAssemblyProposal.length,2);
});
