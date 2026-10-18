import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import {virtualFilesystem,externalDockerWorld} from './runtime-external-fixtures.mjs';
import {createConnectedModules} from './connected-loader.mjs';
import {a147Mock,a151Mock} from './case-external-fixtures.mjs';
const stage=path.resolve(import.meta.dirname,'..'),packet=path.resolve(stage,'..'),workspace=path.resolve(packet,'../..');
const outcomes=[];
async function populate(world,dir){world.put(dir,'dir','',0o700);for(const e of await fs.readdir(dir,{withFileTypes:true})){const f=path.join(dir,e.name);if(e.isDirectory())await populate(world,f);else world.put(f,'file',await fs.readFile(f));}}
async function externalBrowser(fixture){
 const events=[],contexts=[];let connected=true;
 const response=(url,method,status,data)=>({url:()=>url,request:()=>({method:()=>method}),status:()=>status,ok:()=>status===200,finished:async()=>null,json:async()=>data,text:async()=>JSON.stringify(data),dispose:async()=>{}});
 const browser={isConnected:()=>connected,contexts:()=>contexts.filter(x=>!x.closed),close:async()=>{connected=false;for(const c of contexts)c.closed=true;},newContext:async()=>{
  const c={authenticated:false,closed:false,browser:()=>browser,close:async()=>{c.closed=true;}};contexts.push(c);
  const session=()=>c.authenticated?{authenticated:true,user:{username:'admin',roleCode:'ADMIN'},tenant:{id:fixture.scope.tenantId,code:fixture.scope.tenantCode}}:{authenticated:false};
  c.request={get:async url=>response(url,'GET',200,session()),fetch:async(url,options)=>{assert(!options.data&&!options.headers,'No credential/body submission');const route=new URL(url).pathname;events.push({path:route,method:options.method});if(route==='/api/system/session')return response(url,'GET',200,session());if(route==='/api/system/logout'){c.authenticated=false;return response(url,'POST',200,{ok:true});}assert(c.authenticated);const r=await fixture.owner.manualProvider.request(fixture.owner.handle,route,options);if(route.endsWith('/backups'))await fixture.owner.manualProvider.allowOwnedRestore({backupId:r.data.backup.id,backupName:r.data.backup.backupName});return response(url,options.method,r.status,r.data);}};
  c.newPage=async()=>{const p=new EventEmitter();p.context=()=>c;p.goto=async()=>{};p.url=()=> 'http://127.0.0.1:15280';p.isClosed=()=>c.closed;p.waitForResponse=predicate=>{const r=response('http://127.0.0.1:15280/api/system/login','POST',200,{ok:true});assert(predicate(r));c.authenticated=true;events.push({kind:'SYNTHETIC_HUMAN_RESPONSE',passwordSubmitted:false});return Promise.resolve(r);};return p;};return c;}};
 return {events,chromium:{launch:async options=>{assert.equal(options.headless,false);assert(options.executablePath);return browser;}},closed:()=>!connected};
}
async function scenario(task,variant='positive'){
 const fixture=task==='A147'?a147Mock():a151Mock(),world=virtualFilesystem();await populate(world,stage);
 for(const d of [workspace,path.dirname(packet),packet,packet+'/actual',packet+'/claims',packet+'/evidence','/private/tmp'])world.put(d,'dir','',0o700);
 world.async.rm=async d=>{for(const p of [...world.entries.keys()])if(p===d||p.startsWith(d+'/'))world.entries.delete(p);};
 const template=JSON.parse(await fs.readFile(stage+'/scripts/runtime-template.json','utf8')),browserPins=JSON.parse(await fs.readFile(stage+'/scripts/browser-pins.json','utf8')),cache=JSON.parse(await fs.readFile(stage+'/scripts/historical-cache-pins.json','utf8'));
 for(const p of new Set([template.backend.jar,template.backend.jdk21,...browserPins.files.map(p=>p.path),...(task==='A151'?cache.map(p=>p.path):[])]))world.put(p,'file',await fs.readFile(p));
 const b=await externalBrowser(fixture),servers=[];
 const httpWorld={createServer:handler=>{const s=new EventEmitter();s.listening=false;s.listen=(options,callback)=>{assert.equal(options.host,'127.0.0.1');assert.equal(options.port,15280);s.listening=true;queueMicrotask(callback);};s.close=callback=>{s.listening=false;queueMicrotask(callback);};s.closeIdleConnections=()=>{};s.address=()=>({address:'127.0.0.1',port:15280});servers.push(s);return s;},request:()=>{throw new Error('Unexpected frontend proxy request in synthetic fixture');}};
 let modules,proposal,planForWorld,outer,host=null;const dbs=new Map(),commands=[];
 const exec=(exe,args,o={})=>{
  if(exe==='/bin/ps')return host?`${host.pid} ${host.pid} Mon Oct 12 00:00:00 2026 ${template.historicalMaven}\n`:'';
  if(exe==='/usr/bin/pgrep')throw Object.assign(Error('NONE'),{status:1});
  if(exe==='/usr/sbin/lsof'){if(args.includes('cwd'))return 'p'+host.pid+'\nn'+host.cwd+'\n';throw Object.assign(Error('NONE'),{status:1});}
  if(exe==='docker'){
   const a=args.slice(2);commands.push(a);
   if(a[0]==='exec'&&a.includes('pg_controldata'))return 'Database system identifier: 12345\n';
   if((a[0]==='inspect'&&!outer.containers.has(a[1]))||(a[0]==='volume'&&a[1]==='inspect'&&!outer.volumes.has(a[2]))||(a[0]==='network'&&a[1]==='inspect'&&!outer.networks.has(a[2])))throw Error('No such resource');
   if(a[0]==='exec'&&a.includes('redis-cli')&&a.includes('DBSIZE')){assert.equal(outer.containers.get(a[1]).Image,planForWorld.images.redis);return '0\n';}
   if(a[0]==='logs')return 'Flyway migration complete\n';
   if(a[0]==='start'){const row=outer.containers.get(a[1]);if(row?.Image===planForWorld.images.jre&&row.Name.endsWith('-upgrade-current'))fixture.owner.startBackend(fixture.scope.database,'current');}
   if(a[0]==='exec'&&a.includes('psql')){
    const text=o.input??'',db=a[a.indexOf('-d')+1];
    if(text.includes('current_database() AS database'))return JSON.stringify({database:'postgres',user:'jdy',server_port:5432,server_version_num:160004,system_identifier:'12345'});
    if(text.startsWith('SELECT row_to_json(x) FROM')){const name=text.match(/d.datname='([^']+)'/)[1];return dbs.has(name)?JSON.stringify(dbs.get(name)):'';}
    if(text.startsWith('CREATE DATABASE')){const name=text.match(/"([^"]+)"/)[1];dbs.set(name,{name,oid:'500',owner:'jdy',system_identifier:'12345'});return '';}
    if(text.startsWith('DROP DATABASE')){assert(b.closed(),'browser closed before dropping');dbs.delete(text.match(/"([^"]+)"/)[1]);return '';}
    if(text.includes("c.relkind IN ('r','p','v','m','S')"))return '0';
    assert.equal(db,fixture.scope.database);if(variant==='sql-response-lost'&&text.includes('DELETE FROM'))throw new Error('SYNTHETIC_SQL_RESPONSE_LOST');if(text.includes("'seedCount'"))return JSON.stringify({userId:'12345678-1234-4123-a123-123456789abc',username:'admin',enabled:true,seedCount:3,activeSession:false,secureFormat:true,roleCodes:['ADMIN']});if(text.startsWith('WITH changed AS (UPDATE public.sys_user'))return JSON.stringify({changed:1,userId:'12345678-1234-4123-a123-123456789abc',secureFormat:true});return fixture.sql(text);
   }
  }
  return outer.execFileSync(exe,args,o);
 };
 const spawn=(exe,args,o)=>{
  const child=new EventEmitter();child.stdout=new EventEmitter();child.stderr=new EventEmitter();child.kill=()=>{child.emit('close',null,'SIGKILL');};
  if(exe===template.historicalMaven){child.pid=700;child.exitCode=null;host={pid:700,cwd:o.cwd};assert(o.cwd.endsWith('-107'));const pom=world.find(o.cwd+'/pom.xml').bytes.toString();assert(pom.includes('<target>107</target>'));assert(args[0]==='-o');queueMicrotask(()=>{child.emit('spawn');setImmediate(()=>{host=null;child.exitCode=0;child.emit('close',0,null);});});return child;}
  child.stdin={end:input=>queueMicrotask(()=>{try{const result=exec(exe,args,{...o,input});child.stdout.emit('data',Buffer.from(result));child.emit('close',0,null);}catch(e){child.stderr.emit('data',Buffer.from(e.message==='No such resource'?'No such resource':e.stack??'OUTER_FAILED'));child.emit('close',1,null);}})};return child;
 };
 const makeModules=()=>createConnectedModules(stage+'/scripts',{fsWorld:world,dockerWorld:{execFileSync:exec,spawn},httpWorld,browserBoundary:{modulePath:browserPins.modulePath,chromium:b.chromium},fetchBoundary:async()=>({ok:true,json:async()=>({status:'UP'})})});
 modules=await makeModules();let entry=await modules.load('migration-run.mjs');proposal=await entry.buildMigrationPlan({task,runId:fixture.scope.token});planForWorld=proposal;outer=externalDockerWorld(proposal);
 const approval={source:task,runId:proposal.runId,mode:'restore_only',planSha256:proposal.planSha256,budget:proposal.budget,approved:true,ready:true,manualLogin:true,initializeSeedAdmin:true,futureApprovalId:'SYNTHETIC_OFFLINE_ONLY'};
 await assert.rejects(entry.executeMigration(proposal,{...approval,budget:{...proposal.budget,userCount:4}}),/exact resources/);await assert.rejects(entry.executeMigration(proposal,{...approval,initializeSeedAdmin:false}));await assert.rejects(entry.executeMigration({...proposal,unapprovedField:'scope expansion'},approval),/drift/);assert.equal(commands.length,0);assert.equal(modules.cryptoCalls.length,0);const refused=JSON.parse(world.find(packet+'/evidence/'+task+'-'+proposal.runId+'-first-preflight-refusal.json').bytes);assert.equal(refused.nativeStarted,false);assert.equal(refused.credentialsGenerated,false);
 if(variant==='sql-response-lost'){await assert.rejects(entry.executeMigration(proposal,approval));const receipt=JSON.parse(world.find(proposal.evidenceRoot+'/result.json').bytes);assert.equal(receipt.sqlOutcomeUnknown,true);assert.equal(receipt.cleanup.retainData,true);assert.equal(receipt.ok,false);assert.equal(dbs.size,1);assert.equal(outer.containers.size,2);assert.equal(receipt.cleanup.cleanupComplete,false);assert(b.closed());const secret=world.find(proposal.manualAdminBootstrap.credentialPath).bytes.toString().trim();assert.equal(world.find(proposal.manualAdminBootstrap.credentialPath).mode,0o600);for(const [p,row] of world.entries)if(p.startsWith(proposal.evidenceRoot+'/')&&row.kind==='file')assert(!row.bytes.toString().includes(secret),'public receipt leaked private manual credential');outcomes.push({task,variant,status:'PASS',fullyConnected:true,realResources:0,unknownSQLRetainsOwnedData:true,manualClientsClosed:true,noPublicSecret:true});return;}
 let result;try{result=await entry.executeMigration(proposal,approval);}catch(e){console.error(task,e.stack);throw e;}
 assert.equal(result.ok,true);assert.equal(dbs.size,0);assert.equal(outer.containers.size+outer.volumes.size+outer.networks.size,0);assert(b.closed());assert(servers.every(s=>!s.listening));assert(world.entries.has(proposal.claimPath));assert(!world.entries.has(proposal.runDir));
 const receipt=JSON.parse(world.find(proposal.evidenceRoot+'/result.json').bytes);assert(receipt.ok&&receipt.clientsClosed&&receipt.cleanup.cleanupComplete);
 const before=commands.length;for(const key of [...world.entries.keys()])if(key===proposal.evidenceRoot||key.startsWith(proposal.evidenceRoot+'/'))world.entries.delete(key);
 modules=await makeModules();entry=await modules.load('migration-run.mjs');await assert.rejects(entry.executeMigration(proposal,approval),e=>e.code==='EEXIST');assert.equal(commands.length,before,'durable claim rejects cross-process replay before resource effects');assert.equal(modules.cryptoCalls.length,0);
 outcomes.push({task,variant,status:'PASS',fullyConnected:true,realResources:0,realCredentials:0,realBrowser:0,realHTTP:0,nativeCommands:commands.length,originalNativeCaseOk:result.ok,exactCleanup:true,persistentClaim:true,outerBoundaryOnly:true,browserEvents:b.events,receiverSourceHashes:modules.sourceHashes});
}
for(const task of ['A147','A151'])await scenario(task);await scenario('A147','sql-response-lost');
await fs.writeFile(packet+'/evidence/ENTRY-CONNECTED-CONTRACT.json',JSON.stringify({status:'PASS',syntheticOnly:true,actualReady:false,cases:outcomes,limitations:['No SQL is executed by PostgreSQL; SQL output and historical OIDs are synthetic.','Authentication is a synthetic browser event only; no actual identity or authorization is proved.','Real native functions, provider, opaque session helper, frontend listener owner and exact cleanup are loaded unchanged; only filesystem/OS/Docker/browser I/O are mocked.']},null,2)+'\n');
console.log(JSON.stringify({status:'PASS',connectedCases:outcomes.length,realResources:0}));
