import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {constants} from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {canonicalObserverSql} from '../stage/scripts/a105-owner.mjs';
import {cleanupA105Private} from '../stage/scripts/a105-initializer.mjs';

export const RUN='6519b8f9fd63488f9e07fd360b8e9aff';
export const OUTPUT='/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-real-a105-r2-20261019-1135';
export const DRIVER=new URL('../stage/scripts/a105-native-driver.mjs',import.meta.url);
const sha=value=>createHash('sha256').update(value).digest('hex');
const publicRoster=new URL('../../a224-real-a105/evidence/A105-REVIEWED-TABLES.json',import.meta.url);
const rosterBytes=await fs.readFile(publicRoster);
assert.equal(sha(rosterBytes),'49b197e2a6b7300618482dbaae75881e98e6880dff8d6d13b1b80ae939923394');
const tables=JSON.parse(rosterBytes).tables;
export const quietState=()=>({unknown:false,active:0,queued:0,completing:0,unresolved:0,admissionSealed:true,sealed:true,completed:2,consumed:2,generation:8,admissionGeneration:2});
export const scoped=()=>({runId:RUN,tables:[...tables],accountSetId:'00000000-0000-4000-8000-000000000002'});
export const canonical=scope=>canonicalObserverSql(scope.tables,scope.runId,scope.accountSetId);
export const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});promise.catch(()=>{});return {promise,resolve,reject};};
export const turns=async()=>{for(let i=0;i<4;i++)await new Promise(resolve=>setImmediate(resolve));};

function controlFixture(){
 const controller=new AbortController(),reasons=[];let retained=false;
 const control=Object.freeze({signal:controller.signal,assertActive(){if(retained||controller.signal.aborted)throw Object.assign(Error('SYNTHETIC_CONTROL_RETAIN'),{code:'SYNTHETIC_CONTROL_RETAIN'});},markRetain(code){retained=true;reasons.push(code);},mustRetain:()=>retained||controller.signal.aborted});
 return {control,controller,reasons};
}

function memoryFs(events){
 const files=new Map(),directories=new Set(),syncHooks=new Map();let nextInode=1;
 const put=(p,value)=>files.set(p,{bytes:Buffer.from(value),ino:nextInode++,mtimeMs:1,ctimeMs:1});
 const metadata=p=>{
  const entry=files.get(p),directory=directories.has(p);assert(entry||directory,'strict memory FS missing '+p);
  return {isFile:()=>!!entry,isDirectory:()=>directory,isSymbolicLink:()=>false,dev:77,ino:entry?.ino??1,nlink:1,uid:process.getuid(),mode:directory?0o40700:0o100600,size:entry?.bytes.length??0,mtimeMs:entry?.mtimeMs??1,ctimeMs:entry?.ctimeMs??1};
 };
 const fsIO={
  async readFile(p,encoding){assert(files.has(p),'real file reads forbidden: '+p);const bytes=Buffer.from(files.get(p).bytes);return encoding?bytes.toString(encoding):bytes;},
  async realpath(p){metadata(p);return p;},async lstat(p){return metadata(p);},
  async mkdir(p){assert(!directories.has(p));directories.add(p);events.push(['mkdir',p]);},
  async rename(from,to){assert(files.has(from));files.set(to,files.get(from));files.delete(from);events.push(['rename',from,to]);},
  async open(p,flags,mode){
   const write=flags==='wx'||typeof flags==='number'&&(flags&constants.O_CREAT)!==0;
   if(write){assert(!files.has(p));assert.equal(mode,0o600);put(p,Buffer.alloc(0));}else metadata(p);
   let closed=false;return {
    async writeFile(value){assert(write&&!closed);files.get(p).bytes=Buffer.from(value);events.push(['write',p]);},
    async sync(){assert(!closed);events.push(['sync',p]);const hook=syncHooks.get(p);if(hook){syncHooks.delete(p);await hook();}},
    async close(){assert(!closed);closed=true;events.push(['fd-close',p]);}
   };
  },
  async unlink(p){events.push(['unlink',p]);assert.fail('private deletion forbidden in integration failure contract');},
  async rmdir(p){events.push(['rmdir',p]);assert.fail('private directory deletion forbidden in integration failure contract');}
 };
 return {fsIO,files,directories,put,onSync:(p,fn)=>{assert(!syncHooks.has(p));syncHooks.set(p,fn);}};
}

// This loads the actual production native driver. All boundary modules are strict
// synthetic IO; there is no fallback to Docker, DB, browser, network or private FS.
async function loadDriver(replacements,fetchStub,leafModule){
 const context=vm.createContext({Buffer,process,console,URL,Date,AbortSignal,structuredClone,setTimeout,clearTimeout,Promise,fetch:fetchStub});
 const synthetic=async(spec,values)=>{const m=new vm.SyntheticModule(Object.keys(values),function(){for(const [k,v]of Object.entries(values))this.setExport(k,v);},{context,identifier:spec});await m.link(()=>assert.fail('synthetic imports forbidden'));await m.evaluate();return m;};
 const source=await fs.readFile(DRIVER,'utf8');
 const module=new vm.SourceTextModule(source,{context,identifier:fileURLToPath(DRIVER),initializeImportMeta(meta){meta.url=DRIVER.href;},importModuleDynamically:async spec=>{assert.equal(spec,leafModule.restoreURL);return synthetic(spec,{buildA105RestoreSql:()=>{throw Error('SYNTHETIC_RESTORE_RENDER_NOT_NEEDED');}});}});
 await module.link(async spec=>{
  if(Object.hasOwn(replacements,spec))return synthetic(spec,replacements[spec]);
  assert(['node:path','node:url','node:crypto','node:fs'].includes(spec),'unexpected real import '+spec);
  return synthetic(spec,await import(spec));
 });
 await module.evaluate();return module.namespace;
}

export async function nativeRig(){
 const events=[],memory=memoryFs(events),{control,controller,reasons}=controlFixture();let requestState=quietState(),pinHook=null,scopeHook=null,sqlHook=null,cleanupHook=null,clientFails=false;
 const sourceRoot='/a105-r2-native-integration-synthetic-only/project',privateRoot='/private/tmp/a224-a105-'+RUN+'-credentials';
 const scope={...scoped(),actorId:'00000000-0000-4000-8000-000000000001',actorUsername:'r_a105_'+RUN,generation:0,apiOrigin:'http://127.0.0.1:18274',frontendOrigin:'http://127.0.0.1:15274'};
 const plan={task:'A105',runId:RUN,a105Control:control,scope,sourceRoot,formalProject:'/synthetic-formal-readonly',leafRoot:sourceRoot,leafPath:sourceRoot+'/scripts/a105-bill-lifecycle-regression.mjs',restoreHelperPath:sourceRoot+'/scripts/helpers/a105-owned-restore.mjs',privateDirectory:'/synthetic-private-owner',privateRoot,privateHashFile:privateRoot+'/hash.json',journalDirectory:'/synthetic-journal',approvalFile:'/synthetic-public-approval.json',manualOriginalClauses:['wrong-void-api-401','downstream-void-api-409'],scopeDigest:'synthetic-scope',admission:{source:'A105',approved:true,futureApprovalId:'synthetic-approval'},backend:{tmpPath:'/synthetic-backend-tmp',hostUid:process.getuid()},network:{id:'synthetic-network'},docker:{socket:'synthetic-only'},inputPins:[],frontend:{distDirectory:sourceRoot+'/dist',pins:[{path:sourceRoot+'/dist/index.html',sha256:sha('synthetic public frontend')}]},ports:{frontend:15274},privateFenceCapability:'a'.repeat(32),privateOwnerCapability:'synthetic-owner',createdAt:'2026-10-19T03:35:00Z',toolPath:'/synthetic-tools',operatorConfig:{synthetic:true},requestAllowlist:[]};
 const body={ok:true,assertions:Array.from({length:13},(_,i)=>'synthetic assertion '+i),businessRestore:{ok:true,commitAttempts:1},ui:{screenshots:['verification/playwright/a105-synthetic.png']}};
 const png=Buffer.alloc(24);Buffer.from([137,80,78,71,13,10,26,10]).copy(png);png.writeUInt32BE(2,16);png.writeUInt32BE(2,20);
 const approval=JSON.stringify({status:'APPROVED',task:'A105',runId:RUN,approvalId:plan.admission.futureApprovalId,scopeDigest:plan.scopeDigest,authenticationOperator:'codex',normalUiOnly:true,automaticPasswordLogin:true,passwordSubmissionByTool:true,manualOriginalClauses:plan.manualOriginalClauses});
 memory.put(plan.approvalFile,approval);plan.approvalSha256=sha(approval);
 const passwordHash=JSON.stringify({passwordHash:'{pbkdf2-sha256-v1}'+'0'.repeat(96)});memory.put(plan.privateHashFile,passwordHash);plan.privateHashSha256=sha(passwordHash);
 memory.put(plan.leafPath,'/* SYNTHETIC ORIGINAL LEAF */');memory.put(plan.restoreHelperPath,'/* SYNTHETIC RESTORE EXPORT */');
 plan.leafPins=[plan.leafPath,plan.restoreHelperPath].map(p=>({path:p,sha256:sha(memory.files.get(p).bytes)}));
 const bodyFile=sourceRoot+'/verification/a105-bill-lifecycle-regression.json',pngFile=sourceRoot+'/'+body.ui.screenshots[0],proofFile=OUTPUT+'/evidence/A105-PRECLOSE-PROOF.json';
 memory.put(bodyFile,JSON.stringify(body));memory.put(pngFile,png);for(const p of [path.dirname(bodyFile),path.dirname(pngFile),path.dirname(proofFile)])memory.directories.add(p);
 const actorPin={id:scope.actorId,username:scope.actorUsername,roleCode:'ADMIN',accountSetId:scope.accountSetId,accountSetCode:'BLD-TEST',createdBySelf:true,updatedBySelf:true,generation:0};
 const ownerState={commitAttempted:true,commitSucceeded:true,postVerified:true,unknown:false};
 const runtime={state:{containers:[{role:'pg',id:'synthetic-pg'},{role:'redis',id:'synthetic-redis'}],network:{id:'synthetic-network'},unknown:false,pending:[],cleanupComplete:false},async assertCurrentIdentity(){events.push(['assert-scope']);if(scopeHook){const h=scopeHook;scopeHook=null;await h();}},async provision(){events.push(['provision-synthetic']);},async drainClients(){events.push(['substrate-drain']);},async cleanup(){events.push(['substrate-cleanup-enter']);if(cleanupHook)await cleanupHook();await io.command('docker',['--host','synthetic-only','stop','synthetic-pg']);await io.command('docker',['--host','synthetic-only','rm','synthetic-pg']);runtime.state.cleanupComplete=true;},pg:{async exec(statement,{beforeDispatch}){events.push(['pg-enter']);if(sqlHook){const h=sqlHook;sqlHook=null;await h();}beforeDispatch();events.push(['sql-dispatch',statement]);if(statement.includes("'warehouseId'"))return JSON.stringify({warehouseId:'synthetic-warehouse',databaseProof:{database:'synthetic'}});if(statement.startsWith('BEGIN;'))return JSON.stringify({terminal:'COMMIT',actorId:scope.actorId});return JSON.stringify(actorPin);}}};
 const backend={current:{id:'synthetic-backend'},unknown:false,pending:false};
 const phases={async startBackendContainerPhase(name){assert.equal(name,'a105');events.push(['backend-start-synthetic']);},async observeBackendContainer(){},evidence:()=>({...backend}),async stopExactBackendContainer(){events.push(['backend-close']);backend.current=null;}};
 const io={async captureHost(_a,b){return {pid:123,...b};},async observeHost(p){return p;},exactHost:(a,b)=>a===b,async fixedPortEmpty(){return true;},async persist(){},registerFrozenStatement(){events.push(['register-sql']);},async command(exe,args,options){events.push(['command',exe,args[2]??args[0]]);if(exe==='/bin/ps')return {closed:true,timedOut:false,code:0,out:'synthetic process identity'};if(args.includes('FenceControl')){const data=JSON.parse(options.stdin.split('\n')[1]);return {closed:true,timedOut:false,code:0,out:JSON.stringify({status:200,bodyFinished:true,bodyBase64:Buffer.from(JSON.stringify({state:data.action==='OPEN'?'OPEN':'CLOSED',activeCount:0})).toString('base64')})};}events.push(['substrate-command',args[2]]);return {closed:true,code:0};}};
 const originalCommand=io.command;
 let publicEmitter;
 const adapter={state:()=>({...requestState}),owner:{restorationState:()=>({...ownerState})},attachContext:async()=>{},wrapA105ManualDriver:driver=>driver,async runPrepared({loadLeaf}){const leaf=await loadLeaf();await publicEmitter({kind:'API_LOGOUT',status:200,bodyFinished:true,authenticated:false});await publicEmitter({kind:'BROWSER_CLEANUP',resourcesRemaining:0,errors:[],contextsStarted:1});return leaf.runPreparedA105({});}};
 class FakeLeafModule{constructor(source){assert.equal(source,'/* SYNTHETIC ORIGINAL LEAF */');this.namespace={runPreparedA105:async()=>structuredClone(body)};}async link(){}async evaluate(){}}
 const replacements={
  'node:fs/promises':memory.fsIO,'node:vm':{default:{createContext:()=>({}),SourceTextModule:FakeLeafModule,SyntheticModule:vm.SyntheticModule}},
  './a105-pg-credential-proof.mjs':{verifyA105DatabaseCredentials:async()=>({positiveCount:1,negativeCount:1,wrongPasswordRejected:true})},
  './a105-operator.mjs':{createA105Operator:()=>({coverage:()=>({agentLoginSubmissions:1,sensitiveVoidSubmissions:3,failed:false})})},
  './helpers/a105-owned-fixture.mjs':{createA105OwnedFixture:()=>({prepare:async()=>({productCode:'SYNTHETIC-SALE'}),state:()=>({verified:true,unknown:false})})},
  './assembly-substrate-ready.mjs':{waitAssemblySubstrate:async()=>{}},
  './helpers/owned-frontend.mjs':{createOwnedFrontend:()=>({start:async()=>events.push(['frontend-start-synthetic']),close:async()=>events.push(['frontend-close']),drained:()=>true})},
  './local-runtime.mjs':{createRuntime:()=>runtime,concreteNativeIO:()=>io,createBackendContainerPhases:()=>phases,privateAtomicJournal:()=>async()=>{},nativePreflight:async()=>{},verifyInputPins:async pins=>{events.push(['verify-pins',pins.map(p=>p.path)]);if(pinHook){const h=pinHook;pinHook=null;await h(pins);}}},
  './helpers/manual-browser-runtime.mjs':{createManualBrowserRuntime:options=>{publicEmitter=options.onPublicReceipt;return {async closeContexts(){events.push(['clients-close']);if(clientFails)throw Error('SYNTHETIC_CLIENT_CLOSE');return {resourcesRemaining:0,errors:[]};}};}},
  './a105-human-void.mjs':{waitForA105HumanVoid:()=>assert.fail('browser action forbidden')},
  './helpers/manual-original-form.mjs':{showOriginalManualForm:()=>assert.fail('password form forbidden')},
  './a105-owner.mjs':{createA105RequestAdapter:()=>adapter,canonicalObserverSql}
 };
 const module=await loadDriver(replacements,async()=>({status:200,json:async()=>({authenticated:false})}),{restoreURL:new URL('file://'+plan.restoreHelperPath).href});
 const driver=module.createA105NativeDriver(plan,{control,signal:control.signal,fsIO:memory.fsIO});
 return {module,driver,plan,control,controller,reasons,events,memory,bodyFile,pngFile,proofFile,io,runtime,adapter,
  state:()=>({...requestState}),setState:state=>{requestState={...state};},patchState:patch=>{Object.assign(requestState,patch);},
  onPins:fn=>{pinHook=fn;},onScope:fn=>{scopeHook=fn;},onSql:fn=>{sqlHook=fn;},onCleanup:fn=>{cleanupHook=fn;},failClients:()=>{clientFails=true;},
  originalCommand,privateCleanup:()=>cleanupA105Private(plan,{control,fsIO:memory.fsIO}),
  execute:()=>module.createA105SqlExecutor({plan,control,assertScope:runtime.assertCurrentIdentity,getAdapter:()=>adapter,getIO:()=>io,getRuntime:()=>runtime})
 };
}
