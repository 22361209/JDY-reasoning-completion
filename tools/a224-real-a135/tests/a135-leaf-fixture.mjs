import assert from 'node:assert/strict';
import * as vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import * as fsConstants from 'node:fs';
import * as crypto from 'node:crypto';
import path from 'node:path';
import {EventEmitter} from 'node:events';
import {deflateSync} from 'node:zlib';
import {fixture as nativeFixture} from './a135-native-fixture.mjs';
import {renderB4Properties} from '../stage/scripts/b4-future-driver.mjs';
import {fileURLToPath} from 'node:url';
const ROOT=fileURLToPath(new URL('../stage/scripts/',import.meta.url));
const RUN='03bda800209b',FRONT='http://127.0.0.1:15270',API='http://127.0.0.1:18270',BASE='00000000-0000-0000-0000-000000000001';
const roles=['ADMIN','WAREHOUSE','FINANCE'];
const secrets=roles.map((_,i)=>String(i+1).repeat(32));
function planFixture(){const abort=new AbortController(),retained=[];const actors=Object.fromEntries(roles.map(role=>[role,{username:`a135_${RUN}_${role.toLowerCase()}`,roleCode:role,expectedRole:role,accountSetId:BASE,accountSetCode:'BLD-TEST'}]));const plan={task:'A135_AGENT_COMPANION',runId:RUN,owner:'a135-agent-'+RUN,operator:'codex',approvedDriver:true,admission:{source:'A135_AGENT_COMPANION',approved:true,futureApprovalId:'owned-approval',operator:'codex',normalUiPassword:true,agentLoginCount:4,humanLoginCount:0,userCount:3,approvedUserLimit:3,backendCount:1,screenshotCount:2},ports:{frontend:15270,backend:18270,pg:54270,redis:63270},frontendOrigin:FRONT,apiOrigin:API,runDir:'/private/tmp/a135-agent-'+RUN,privateRoot:'/private/tmp/a135-agent-'+RUN+'-credentials',actors,frontendPins:[{relative:'index.html',sha256:'f'.repeat(64)}],frontendDist:'/synthetic-public-dist',a135Control:Object.freeze({signal:abort.signal,assertActive(){assert(!abort.signal.aborted&&!retained.length,'RETAINED');},markRetain(code){retained.push(code);},mustRetain(){return retained.length>0;}})};plan.loginCredentialFile=plan.privateRoot+'/login-credentials.txt';return {plan,abort,retained,bind(){roles.forEach((role,i)=>actors[role].userId=`00000000-0000-0000-0000-00000000000${i+2}`);}};}
export async function fixture(options={}){
 const f=planFixture(),{plan}=f;options.mutatePlan?.(plan);const events=[],receipts=[],contexts=[];let reads=0,passwordFills=0,submits=0,unsafeReads=0,connected=false,server,logoutCalls=0;
 const credential='A135 Codex normal-UI isolated test; account set BLD-TEST\n\n'+roles.map((r,i)=>`${r}\nUsername: ${plan.actors[r].username}\nInitial password: ${secrets[i]}`).join('\n\n')+'\n';
 const content=Buffer.from(options.badCredential??credential);
 const native=nativeFixture();const keep={actors:plan.actors,a135Control:plan.a135Control,admission:plan.admission};Object.assign(plan,native.plan,keep);
 const files=new Map(),dirs=new Map([[plan.runDir,1],[plan.privateRoot,2]]),nativeCloses=[],nativePersist=[];let nextInode=10;
 plan.sourceRoot=plan.runDir+'/project';dirs.set(plan.sourceRoot,nextInode++);
 plan.evidenceRootIdentity={directories:[plan.runDir,plan.sourceRoot].map(path=>({path,realpath:path,dev:1,ino:dirs.get(path)}))};
 const config=renderB4Properties(plan,null,'F'.repeat(43),true),configPath=plan.runDir+'/main/backend.properties',jar=Buffer.from('synthetic public JAR bytes');
 for(const dir of [plan.journalDirectory,plan.runDir+'/main',plan.backend.tmpPath,plan.backend.controlPath])dirs.set(dir,nextInode++);
 for(const [p,bytes] of [[configPath,Buffer.from(config)],[plan.backend.jar,jar]])files.set(p,{ino:nextInode++,bytes});
 const sha=value=>crypto.createHash('sha256').update(value).digest('hex');
 plan.backend.phaseConfigs.main={configPath,expectedProperties:config,sha256:sha(config),port:18270};
 plan.inputPins=[{path:plan.backend.jar,realpath:plan.backend.jar,sha256:sha(jar)},{path:configPath,realpath:configPath,sha256:sha(config)}];
 const absent=()=>Object.assign(new Error('ABSENT'),{code:'ENOENT'});
 const exists=()=>Object.assign(new Error('EXISTS'),{code:'EEXIST'});
 const stat=(isDir,ino)=>({dev:1,ino,uid:process.getuid(),gid:20,mode:isDir?0o40700:0o100600,nlink:1,size:isDir?0:content.length,mtimeMs:1,ctimeMs:1,isDirectory:()=>isDir,isFile:()=>!isDir,isSymbolicLink:()=>false});
 const fsIO={
  async lstat(p){if(dirs.has(p))return stat(true,dirs.get(p));if(p===plan.loginCredentialFile){const st=stat(false,3);if(options.badMode)st.mode=0o100644;return st;}if(files.has(p)){const f=files.get(p);return {...stat(false,f.ino),size:f.bytes.length};}throw absent();},
  async realpath(p){await fsIO.lstat(p);return p;},
  async open(p,flags){if(typeof flags==='string'){assert(['wx','r'].includes(flags));flags=flags==='wx'?fsConstants.constants.O_CREAT|fsConstants.constants.O_EXCL:fsConstants.constants.O_RDONLY;}if(flags&fsConstants.constants.O_CREAT){assert(flags&fsConstants.constants.O_EXCL);if(files.has(p))throw exists();assert(dirs.has(path.dirname(p)));files.set(p,{ino:nextInode++,bytes:Buffer.alloc(0)});}await fsIO.lstat(p);return {
   async stat(){return fsIO.lstat(p);},async read(buffer){assert.equal(p,plan.loginCredentialFile);reads++;content.copy(buffer);return {bytesRead:content.length};},
   async readFile(){assert(files.has(p));return Buffer.from(files.get(p).bytes);},async writeFile(bytes){assert(files.has(p));files.get(p).bytes=Buffer.from(bytes);events.push('file-write:'+path.basename(p));if(p.startsWith(plan.journalDirectory+'/')){const row=JSON.parse(String(bytes));nativePersist.push(row);events.push('persist:'+row.kind);if(options.preCloseReceiptFail&&row.kind==='A135_PRE_CLOSE_EVIDENCE')throw Error('SYNTHETIC_PERSIST_FAILURE');}},async sync(){events.push('fsync:'+path.basename(p));},async close(){events.push('file-close');}
  };},
  async mkdir(p){assert(p===plan.sourceRoot+'/verification'||p===plan.sourceRoot+'/verification/playwright');if(dirs.has(p))throw exists();dirs.set(p,nextInode++);},
  async writeFile(p,bytes,opts){assert.equal(opts.flag,'wx');assert.equal(opts.mode,0o600);assert(!files.has(p));assert(dirs.has(path.dirname(p)));files.set(p,{ino:nextInode++,bytes:Buffer.from(bytes)});},async readFile(p){assert(files.has(p));return Buffer.from(files.get(p).bytes);},async readdir(p){assert.equal(p,plan.backend.controlPath);return [];},async link(a,b){assert(files.has(a)&&!files.has(b));files.set(b,files.get(a));},async unlink(p){assert(files.delete(p));}
 };
 const httpIO={createServer(handler){server=new EventEmitter();server.handler=handler;server.listening=false;server.listen=(_args,done)=>{server.listening=true;done();};server.close=done=>{events.push('proxy-close');server.listening=false;done();};return server;},request(){assert.fail('NO_ACTUAL_HTTP');}};
 const fakeProcess=new EventEmitter();fakeProcess.getuid=()=>process.getuid();
 const publicSets={accountSets:[{code:'BLD-TEST',name:'Synthetic test'}]};
 const authSets={accountSets:[{code:'BLD-TEST',name:'Synthetic test',databaseName:'synthetic',schemaName:'public',attachmentPrefix:'synthetic',redisKeyPrefix:'synthetic',environment:'local',initialized:true}],current:{code:'BLD-TEST'}};
 const fetch=async(url,opts)=>{assert.equal(new URL(url).origin,API);assert.equal(opts.method,'GET');const pathname=new URL(url).pathname;const data=pathname==='/api/system/session'?{authenticated:false}:pathname==='/api/system/account-sets'?publicSets:{};const status=pathname==='/api/system/account-sets/manage'?401:200;return {status,ok:status===200,async text(){return JSON.stringify(data);}};};
 const dockerObjects=new Map(),dockerCalls=[];
 function docker(exe,fullArgs){
  assert.equal(exe,'docker');assert.equal(fullArgs[0],'--host');assert.equal(fullArgs[1],plan.docker.socket);const args=fullArgs.slice(2);dockerCalls.push([...args]);
  if(args[0]==='info')return plan.docker.daemonId;
  if(args[0]==='inspect'){assert(dockerObjects.has(args[1]));return JSON.stringify([dockerObjects.get(args[1])]);}
  if(['network','volume'].includes(args[0])){const kind=args[0],id=args.at(-1);if(args[1]==='inspect'){assert(dockerObjects.has(id));return JSON.stringify([dockerObjects.get(id)]);}if(args[1]==='rm'){assert(dockerObjects.delete(id));events.push('remove-'+kind);return id;}
   assert.equal(args[1],'create');const key=kind==='network'?native.networkId:id;dockerObjects.set(key,{...(kind==='network'?{Id:key}:{}),Name:id,Labels:{'a224.owner':plan.owner},Driver:kind==='network'?'bridge':'local',Scope:'local',Options:{}});return key;
  }
  if(args[0]==='create'){
   const value=key=>args[args.indexOf(key)+1],name=value('--name'),isBackend=name===plan.owner+'-main',role=name.endsWith('-pg')?'pg':'redis',spec=plan.containers.find(x=>x.role===role),id=isBackend?'a'.repeat(64):role==='pg'?native.pgId:native.redisId;
   const mounts=[];for(let i=0;i<args.length;i++)if(args[i]==='--mount'){const parts=Object.fromEntries(args[i+1].split(',').map(x=>x.split('=')));mounts.push({Type:parts.type,...(parts.type==='volume'?{Name:parts.source}:{}),Source:parts.source,Destination:parts.target,RW:!Object.hasOwn(parts,'readonly')});}
   const port=isBackend?8080:role==='pg'?5432:6379,hostPort=isBackend?18270:role==='pg'?54270:63270;
   const raw={Id:id,Name:'/'+name,Image:isBackend?plan.backend.jreImage:spec.image,State:{StartedAt:'0001-01-01T00:00:00Z',FinishedAt:'0001-01-01T00:00:00Z',Running:false,Paused:false},Config:{Labels:{'a224.owner':plan.owner},User:isBackend?String(plan.backend.hostUid):'',Cmd:isBackend?['java','-jar','/app/app.jar','--spring.config.location=/app/backend.properties','--server.port=8080']:[]},HostConfig:{NetworkMode:native.networkId,PortBindings:{[port+'/tcp']:[{HostIp:'127.0.0.1',HostPort:String(hostPort)}]},NanoCpus:isBackend?2000000000:0,Memory:isBackend?1073741824:0,PidsLimit:isBackend?256:0,CapDrop:isBackend?['ALL']:[],SecurityOpt:isBackend?['no-new-privileges']:[],ReadonlyRootfs:isBackend},Mounts:mounts,NetworkSettings:{Networks:{[plan.network.name]:{NetworkID:''}}}};dockerObjects.set(id,raw);return id;
  }
  const raw=dockerObjects.get(args.at(-1));assert(raw);
  if(args[0]==='start'){raw.State.Running=true;raw.State.StartedAt=native.startedAt;raw.NetworkSettings.Networks[plan.network.name].NetworkID=native.networkId;return raw.Id;}
  if(args[0]==='stop'){nativeCloses.push({id:raw.Id,sticky:plan.a135Control.mustRetain(),eventIndex:events.length});events.push('native-stop');raw.State.Running=false;raw.State.FinishedAt='2026-10-19T02:00:00.000Z';return raw.Id;}
  if(args[0]==='rm'){assert(dockerObjects.delete(raw.Id));events.push('remove-container');return raw.Id;}
  assert.fail('UNEXPECTED_FAKE_DOCKER_COMMAND');
 }
 const childProcess={execFileSync:docker,spawn(exe,args){const child=new EventEmitter();child.stdout=new EventEmitter();child.stderr=new EventEmitter();child.kill=()=>assert.fail('NO_FAKE_TIMEOUT');child.stdin={end(){queueMicrotask(()=>{try{child.stdout.emit('data',Buffer.from(docker(exe,args)));child.emit('close',0,null);}catch(error){child.emit('error',error);child.emit('close',1,null);}});}};return child;}};
 const context=vm.createContext({console:{log(){}},process:fakeProcess,performance,fetch,Buffer,URL,URLSearchParams,Object,structuredClone,setTimeout,clearTimeout,AbortController,AbortSignal});const modules=new Map();
 const builtins={'node:assert/strict':{default:assert},'node:http':{default:httpIO},'node:net':{default:{createServer(){assert.fail('NO_FAKE_TCP');}}},'node:child_process':childProcess,'node:fs/promises':fsIO,'node:fs':{constants:fsConstants.constants,openSync(){assert.fail('NO_SYNC_FS');},closeSync(){assert.fail('NO_SYNC_FS');}},'node:crypto':crypto,'node:path':{default:path}};
 async function load(file){if(modules.has(file))return modules.get(file);const m=new vm.SourceTextModule(await readFile(file,'utf8'),{context,identifier:file});modules.set(file,m);await m.link(async(spec,from)=>{if(builtins[spec]){const k='builtin:'+spec;if(!modules.has(k)){const values=builtins[spec];modules.set(k,new vm.SyntheticModule(Object.keys(values),function(){for(const [name,value]of Object.entries(values))this.setExport(name,value);},{context}));}return modules.get(k);}return load(path.resolve(path.dirname(from.identifier),spec));});return m;}
 const providerModule=await load(ROOT+'b4-manual-provider.mjs');await providerModule.evaluate();const sessionsModule=await load(ROOT+'helpers/manual-api-sessions.mjs');await sessionsModule.evaluate();
 function response(data,status=200){return {status:()=>status,ok:()=>status>=200&&status<300,async json(){return data;},async text(){return JSON.stringify(data);},async dispose(){events.push('dispose');}};}
 const browser={isConnected:()=>connected,contexts:()=>contexts.filter(x=>!x.closed),async close(){events.push('browser-close');connected=false;for(const c of contexts)c.closed=true;},async newContext({viewport}){assert.equal(viewport.width,1366);assert.equal(viewport.height,768);const c={closed:false,authenticated:false,actor:null,kind:contexts.length===3?'UI':'API',browser:()=>browser,async close(){events.push('context-close-'+contexts.indexOf(c));if(options.contextCloseFail&&contexts.indexOf(c)===0)throw Object.defineProperty({},'message',{get(){unsafeReads++;throw Error('SECRET');}});c.closed=true;},request:{async get(url){assert.equal(url,API+'/api/system/session');return response(c.authenticated?{authenticated:true,user:{username:c.actor.username,roleCode:c.actor.roleCode},tenant:{id:BASE,code:'BLD-TEST'}}:{authenticated:false});},async fetch(url,opts){const pathname=new URL(url).pathname;if(pathname==='/api/system/logout'){logoutCalls++;events.push('logout-'+contexts.indexOf(c));if(options.logoutFail&&contexts.indexOf(c)===0)return response({},500);c.authenticated=false;return response({});}if(pathname==='/api/system/session')return this.get(url);if(pathname==='/api/system/account-sets/manage')return response(authSets,c.actor.roleCode==='ADMIN'?200:403);assert.equal(pathname,'/api/system/account-sets');return response(authSets);}},async newPage(){return createPage(c);}};contexts.push(c);return c;}};
 function createPage(c){
  let user='',tenant='',remember=true,url=FRONT+'/',waiters=[];const page=new EventEmitter();page.context=()=>c;page.url=()=>url;page.isClosed=()=>c.closed;
  page.goto=async destination=>{assert([FRONT,FRONT+'/'].includes(destination));url=FRONT+'/';};page.waitForTimeout=async()=>{};
  page.waitForResponse=predicate=>new Promise(resolve=>waiters.push({predicate,resolve}));
  const dispatch=(pathname,method,data)=>{const r={url:()=>FRONT+pathname,request:()=>({method:()=>method,resourceType:()=> 'fetch'}),status:()=>200,ok:()=>true,async finished(){return null;},async json(){return data;}};for(const item of [...waiters])if(item.predicate(r)){waiters=waiters.filter(w=>w!==item);item.resolve(r);}page.emit('response',r);};
  page.evaluate=async(fn,args)=>{const form={hasAttribute:()=>false},root={contains:()=>true,querySelectorAll:()=>[form]};const make=(tag,type)=>({form,disabled:false,hidden:false,getClientRects:()=>[{}],tagName:tag,type,readOnly:false});const password=make('INPUT','password');Object.defineProperty(password,'value',{get(){unsafeReads++;throw Error('PASSWORD_VALUE_READ');}});const nodes={'login-page':root,'login-username':{...make('INPUT','text'),value:user},'login-password':password,'login-account-set':{...make('SELECT'),multiple:false,value:tenant,options:[{value:'BLD-TEST',disabled:false}]},'login-remember':{...make('INPUT','checkbox'),checked:remember},'login-submit':make('BUTTON','submit')};context.document={querySelectorAll(selector){const name=selector.match(/"([^"]+)"/)[1];return nodes[name]?[nodes[name]]:[];}};return fn(args);};
  page.getByTestId=id=>({
   async uncheck(){assert.equal(id,'login-remember');remember=false;},
   async fill(value){if(id==='login-username')user=value;else{assert.equal(id,'login-password');passwordFills++;const role=roles.find(r=>plan.actors[r].username===user);assert.equal(value,secrets[roles.indexOf(role)]);}},
   async selectOption(value){tenant=value;},async isVisible(){return true;},async waitFor(){},filter(){return this;},
   locator(selector){return {async waitFor(){},async evaluateAll(fn){if(id==='login-account-set')return fn([{value:'BLD-TEST',textContent:'Synthetic test'}]);assert.equal(id,'tenant-switch-list');const rows=[{getAttribute:()=> 'tenant-switch-BLD-TEST',textContent:'Synthetic test'}];if(options.primaryFailure)rows.push({getAttribute:()=> 'tenant-switch-OTHER',textContent:'Other'});return fn(rows);}};},
   async click(){if(id==='login-submit'){submits++;c.actor=Object.values(plan.actors).find(a=>a.username===user);for(const previous of contexts)if(previous!==c&&previous.actor?.username===user)previous.authenticated=false;c.authenticated=true;events.push('submit-'+contexts.indexOf(c));dispatch('/api/system/login','POST',{});dispatch('/api/system/account-sets','GET',authSets);}else{assert.equal(id,'session-logout');logoutCalls++;events.push('ui-logout');c.authenticated=false;dispatch('/api/system/logout','POST',{});dispatch('/api/system/account-sets','GET',publicSets);}}
  });
  page.locator=selector=>({async click(){assert.equal(selector,'details.tenant-switcher > summary');}});
  page.screenshot=async({path:p})=>{assert(dirs.has(path.dirname(p)));assert(!files.has(p));const png=validPng(1366,768);files.set(p,{ino:nextInode++,bytes:png});events.push('png:'+path.basename(p));};return page;
 }
 const chromium={async launch(opts){assert.equal(opts.headless,false);connected=true;return browser;}};
 const provider=providerModule.namespace.createB4ManualProvider({plan,chromium,remainingWallMs:()=>60000,onPublicReceipt:async row=>{receipts.push(row);if(options.receiptFail===row.kind)throw Error('PRIVATE_RECEIPT');}});
 plan.clientOwners=[{close:()=>provider.drain(),drained:()=>{const c=provider.coverage();return c.clientsClosed&&c.proxyClosed&&c.pendingOperations===0;}}];
 const bridgeModule=await load(ROOT+'b4-native-bridge.mjs');await bridgeModule.evaluate();const bridge=bridgeModule.namespace.createB4Bridge(plan,{mockExec:docker,fsIO});
 await bridge.provision();await bridge.startBackend('main');
 const ownerModule=await load(ROOT+'human-only-owner.mjs');await ownerModule.evaluate();const preparedModule=await load(ROOT+'human-only-prepared.mjs');await preparedModule.evaluate();
 const owner=ownerModule.namespace.createHumanOnlyOwner(plan,bridge,provider);
 const sessions=sessionsModule.namespace.createManualApiSessions({manual:provider.manual,baseUrl:API});
 const apiLogins=async()=>{for(const role of roles)await sessions.open(role,plan.actors[role],'BLD-TEST');};
 return {...f,provider,sessions,apiLogins,events,receipts,contexts,owner,run:()=>preparedModule.namespace.runPreparedHumanOnly(owner),files,nativeCloses,nativePersist,bridge,dockerCalls,dockerObjects,get server(){return server;},get counts(){return {reads,passwordFills,submits,unsafeReads,logoutCalls};}};
}

function validPng(width,height){
 const crc=bytes=>{let v=0xffffffff;for(const b of bytes){v^=b;for(let i=0;i<8;i++)v=(v>>>1)^((v&1)?0xedb88320:0);}return (v^0xffffffff)>>>0;};
 const chunk=(kind,data)=>{const type=Buffer.from(kind),out=Buffer.alloc(data.length+12);out.writeUInt32BE(data.length,0);type.copy(out,4);data.copy(out,8);out.writeUInt32BE(crc(Buffer.concat([type,data])),8+data.length);return out;};
 const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(width,0);ihdr.writeUInt32BE(height,4);ihdr[8]=8;ihdr[9]=6;
 return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',ihdr),chunk('IDAT',deflateSync(Buffer.alloc((width*4+1)*height))),chunk('IEND',Buffer.alloc(0))]);
}
