import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import path from 'node:path';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
const sourceFile=new URL('../scripts/migration-run.mjs',import.meta.url),source=await readFile(sourceFile,'utf8');
const digest=s=>createHash('sha256').update(s).digest('hex');
async function world({preflightFailure=false,httpUnknown=false,httpPending=false,sqlUnknown=false,closeFailure=false,logoutUnverified=false,closeErrors=false,unsettled=false,frontendOpen=false}={}){
 const events=[],files=new Map(),dirs=new Map([['/offline/package',1],['/offline/shared',2],['/private/tmp',3]]);let ino=4,receipt;
 const runDir='/private/tmp/a142-aaaaaaaaaaaa',evidenceRoot='/offline/results/a142-aaaaaaaaaaaa';
 const plan={task:'A142',runId:'aaaaaaaaaaaa',planSha256:'fake-offline-plan',runDir,evidenceRoot,journalDirectory:runDir+'/journal',inputPins:[],clientOwners:[],databases:['jdy_a142_current_aaaaaaaaaaaa'],manualScope:{tenantCode:'A142-MIG-AAAAAAAAAAAA'},admission:{futureApprovalId:'OFFLINE_ONLY'},backend:{controlPath:runDir+'/control',tmpPath:runDir+'/tmp',phaseConfigs:{'current-tenant':{configPath:runDir+'/current-tenant/backend.properties',expectedProperties:'password=@@DB_PASSWORD@@'}}}};
 const memfs={
  async lstat(f){const row=files.get(f);if(!row&&!dirs.has(f))throw Object.assign(Error('absent'),{code:'ENOENT'});return {dev:1,ino:row?.ino??dirs.get(f),isDirectory:()=>dirs.has(f),isFile:()=>files.has(f),isSymbolicLink:()=>false};},
  async realpath(f){return f;},async mkdir(f){events.push('mkdir');dirs.set(f,ino++);},
  async writeFile(f,text){events.push('write');files.set(f,{ino:ino++,text});if(f.endsWith('/result.json'))receipt=JSON.parse(text);},
  async readFile(f){return files.get(f).text;},async readdir(f){return vm.runInContext('Array',context).from([...dirs.keys(),...files.keys()].filter(x=>x!==f&&path.dirname(x)===f).map(x=>path.basename(x)));},
  async rm(f){events.push('rm');dirs.delete(f);for(const k of [...files.keys()])if(k.startsWith(f+'/'))files.delete(k);}
 };
 const native={cancel(){},async provision(){events.push('provision');},async createDatabase(){events.push('database');},async assertRedisEmpty(){return {ok:true};},async startBackend(){return {id:'offline-backend',baseUrl:'http://127.0.0.1:18280'};},async initializeManualAdmin(){return {username:'admin',credentialFile:runDir+'/manual-admin.txt'};},async closeNative({retainData}){events.push(['cleanup',retainData]);return {cleanupComplete:!retainData,retainData,errors:[]};}};
 const closeOutcome=()=>({started:true,settled:!unsettled,clientsClosed:true,frontendClosed:!frontendOpen,drained:true,normalLogoutVerified:!logoutUnverified&&!closeFailure&&!closeErrors,errors:closeFailure||closeErrors?[{phase:'logout',code:'OFFLINE_LOGOUT_FAILED'}]:[]});
 const manual={async close(){events.push('manual-close');if(closeFailure)throw Error('offline-close');return closeOutcome();},drained:()=>!closeFailure,closeOutcome,httpOutcome:()=>({unknown:httpUnknown,pending:httpPending}),receipts:()=>[]};
 const caseFactory=()=>({async run(){events.push('case');plan.httpOutcomeUnknown=httpUnknown;plan.sqlOutcomeUnknown=sqlUnknown;return {ok:true,assertions:[{passed:true}]};}});
 const context=vm.createContext({Buffer,JSON,AbortController,setTimeout,clearTimeout,structuredClone,process:{argv:[],stdout:{write(){}}}});
 const synthetic=(key,values)=>new vm.SyntheticModule(Object.keys(values),function(){for(const [k,v]of Object.entries(values))this.setExport(k,v);},{context,identifier:key});
 const mod=new vm.SourceTextModule(source,{context,identifier:sourceFile.href,initializeImportMeta(meta){meta.url=sourceFile.href;}});
 await mod.link(async spec=>{
  if(spec==='node:fs/promises')return synthetic(spec,memfs);
  if(spec==='node:crypto')return synthetic(spec,{randomBytes:n=>{events.push('random');return Buffer.alloc(n,1);}});
  if(spec.startsWith('node:'))return synthetic(spec,await import(spec));
  if(spec.endsWith('/migration-plan.mjs'))return synthetic(spec,{admitMigrationPlan:()=>plan,packageRoot:'/offline/package',sharedRoot:'/offline/shared'});
  if(spec.endsWith('/case-common.mjs'))return synthetic(spec,{digest});
  if(spec.endsWith('/a142-case.mjs'))return synthetic(spec,{createA142Case:caseFactory});
  if(spec.endsWith('/a143-case.mjs'))return synthetic(spec,{createA143Case:()=>{throw Error('A143_NOT_ALLOWED');}});
  if(spec.endsWith('/a141-native.mjs'))return synthetic(spec,{createA141Native:()=>native});
  if(spec.endsWith('/agent-provider.mjs'))return synthetic(spec,{createA141ManualProvider:()=>manual});
  if(spec.endsWith('/a141-pinned-browser.mjs'))return synthetic(spec,{loadPinnedChromium:async()=>({})});
  if(spec.endsWith('/a141-frontend.mjs'))return synthetic(spec,{verifyFrozenFrontend:async()=>true});
  if(spec.endsWith('/local-runtime.mjs'))return synthetic(spec,{verifyInputPins:async()=>true,concreteNativeIO:()=>({}),nativePreflight:async()=>{events.push('preflight');if(preflightFailure)throw Error('PREFLIGHT_REFUSED');return {inputPinsVerified:true};}});
  throw Error('unbound import '+spec);
 });
 await mod.evaluate();return {execute:()=>mod.namespace.executeMigration({},{}),events,receipt:()=>receipt};
}
test('actual entry runs native preflight before files, credentials or resources',async()=>{
 const w=await world({preflightFailure:true});await assert.rejects(w.execute(),/PREFLIGHT_REFUSED/);assert.deepEqual(w.events,['preflight']);
});
for(const [name,opts]of [['HTTP unknown',{httpUnknown:true}],['HTTP pending',{httpPending:true}],['SQL unknown',{sqlUnknown:true}],['browser close failed',{closeFailure:true}],['swallowed logout errors with clientsClosed true',{closeErrors:true}],['unsettled cleanup',{unsettled:true}],['frontend still open',{frontendOpen:true}]])
 test('actual entry retains owned data on '+name,async()=>{
  const w=await world(opts),result=await w.execute();assert.equal(result.ok,false);assert.equal(result.cleanup.retainData,true);assert(w.events.some(x=>Array.isArray(x)&&x[0]==='cleanup'&&x[1]===true));assert.equal(w.receipt().execution,'ACTUAL_NATIVE_CODEX_NORMAL_UI');
 });
test('actual entry completes only after drained browser and known request outcomes',async()=>{
 const w=await world(),result=await w.execute();assert.equal(result.ok,true);assert.equal(result.cleanup.retainData,false);assert.equal(result.httpOutcomeUnknown,false);assert.equal(result.normalLogoutVerified,true);assert.equal(result.manualCloseReceipt.errors.length,0);assert.equal(w.events[0],'preflight');assert(w.events.indexOf('manual-close')<w.events.findIndex(x=>Array.isArray(x)&&x[0]==='cleanup'));
});

test('physical cleanup alone cannot accept a missing normal logout proof',async()=>{const w=await world({logoutUnverified:true}),r=await w.execute();assert.equal(r.ok,false);assert.equal(r.normalLogoutVerified,false);assert.equal(r.manualCloseReceipt.clientsClosed,true);assert.equal(r.manualClosed,true);});
