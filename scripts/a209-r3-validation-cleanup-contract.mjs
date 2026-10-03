#!/usr/bin/env node
// This is a mock control-flow contract, not a database, HTTP or browser test.
// Execute the production scripts' cleanup paths with every I/O capability replaced.
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';

const names={a119:'a119-account-set-switch-ui-regression.mjs',a200:'a200-material-return-regression.mjs',a202:'a202-backup-location-regression.mjs'};
const sources=Object.fromEntries(await Promise.all(Object.entries(names).map(async([key,name])=>[key,await readFile(path.join(import.meta.dirname,name),'utf8')])));
const sourceDigests=Object.fromEntries(Object.entries(sources).map(([key,value])=>[names[key],createHash('sha256').update(value).digest('hex')]));
const report={ok:false,kind:'mock-control-flow',sourceDigests,cases:[],limitations:[
 'No PostgreSQL, Redis, HTTP, browser, child process or real artifact write is executed.',
 'SQL mocks acknowledge success or inject failure; they do not parse SQL or prove transaction, constraint, lock or restoration semantics.',
 'A119 executes its extracted runCase with ownership/database collaborators mocked; A200/A202 execute their complete source with imports replaced by mocks.',
 'Real UI assertions, SQL execution, fixture integration and final suite cleanup remain the responsibility of the formal area run.'
]};
let scenarioCount=0;
const eventIndex=(events,type)=>events.findIndex(event=>event.type===type);
const eventsOf=(events,type)=>events.filter(event=>event.type===type);
const clone=value=>JSON.parse(JSON.stringify(value));

function harness(config={}){
 const events=[],files=new Map(),fixtures=[];
 const processMock={env:{},argv:['node','mock-script',...(config.args??[])],exitCode:0};
 const emit=(type,details={})=>events.push({type,...details});
 const context={assert,path,Buffer,URL,createHash,randomBytes,randomUUID,__scriptsDir:'/mock/jdy/scripts',process:processMock,
  AbortSignal:{timeout:()=>undefined},console:{log:()=>{}},
  mkdir:async()=>{},realpath:async value=>value,
  mkdtemp:async prefix=>prefix+'owned',
  lstat:async()=>({dev:11,ino:22,isDirectory:()=>true,isSymbolicLink:()=>false}),
  rmdir:async file=>{emit('directory-remove',{file});if(config.directoryNotEmpty)throw new Error('mock nonempty directory');},
  writeFile:async(file,source,options={})=>{
   if(options.flag==='wx')assert(!files.has(file),'mock exclusive creation must not overwrite');
   files.set(file,{source:String(source),options:clone(options)});emit('write',{file,options:clone(options)});
  },
  fetch:async()=>({status:401,text:async()=>''}),
  execFileSync:()=>{throw new Error('unconfigured mock SQL invocation');}
 };
 function fixture(label){
  const value={label,username:`r_contract_${label}`,userId:randomUUID(),
   sensitiveArtifactValues:()=>['contract-password',`SESSION=contract-${label}`],
   login:async()=>`SESSION=contract-${label}`,logout:async()=>{},installInBrowser:async()=>{},
   closeAndDrainRequestFence:async()=>{
    emit('drain',{label});
    if(config.drainReject)throw new Error('mock drain rejected');
    return clone(config.drainState??{state:'CLOSED',activeCount:0});
   },
   cleanup:async()=>{emit('identity-cleanup',{label});return {closed:true};}
  };
  fixtures.push(value);return value;
 }
 context.createIsolatedAdminSessionFixture=()=>fixture('admin');
 context.createIsolatedRoleSessionFixture=()=>fixture('limited');
 let clientCount=0;
 context.request={newContext:async()=>{
  const id=++clientCount;
  const response=async endpoint=>({status:()=>403,url:()=>new URL(endpoint,'http://127.0.0.1:8080').href});
  return {get:response,post:response,put:response,delete:response,dispose:async()=>{
   emit('client-close',{id});if(config.clientCloseReject&&id===1)throw new Error('mock client close rejected');
  }};
 }};
 context.chromium={launch:async()=>{throw new Error('unexpected mock browser launch');}};
 function sqlMock(handler){
  context.execFileSync=(executable,argv,options)=>{
   assert.equal(executable,'docker');
   assert.equal(argv.filter(value=>value==='-c').length,1,'controlled SQL must use exactly one -c');
   assert(!Object.hasOwn(options,'input'),'controlled SQL must not use stdin input');
   assert.equal(options.stdio[0],'ignore');
   const statement=argv[argv.indexOf('-c')+1];emit('sql',{statement});return handler(statement);
  };
 }
 return {events,files,fixtures,context,emit,sqlMock,processMock};
}

async function evaluate(source,context,name){
 const sandbox=vm.createContext(context,{codeGeneration:{strings:false,wasm:false}});
 return new vm.Script(`(async()=>{\n${source}\n})()`,{filename:`mock:${name}`}).runInContext(sandbox,{timeout:5000});
}
async function completeScript(key,h){
 const source=sources[key].replace(/^import[^\n]+\n/gm,'').replaceAll('import.meta.dirname','__scriptsDir');
 assert(!/^\s*(?:import|export)\s/m.test(source),'source imports must be completely replaced by mocks');
 return evaluate(`${source}\nreturn result;`,h.context,names[key]);
}
function fileEnding(h,suffix){
 const found=[...h.files].find(([file])=>file.endsWith(suffix));assert(found,`missing artifact ${suffix}`);return found;
}
function manifestBefore(h,suffix,mutation){
 const [file,entry]=fileEnding(h,suffix);
 assert.equal(entry.options.mode,0o600);assert.equal(entry.options.flag,'wx');
 const write=h.events.findIndex(event=>event.type==='write'&&event.file===file);
 assert(write>=0&&write<eventIndex(h.events,mutation),`private ${suffix} must precede ${mutation}`);
 return JSON.parse(entry.source);
}
function identitiesAttempted(h,count){assert.equal(eventsOf(h.events,'identity-cleanup').length,count,'all owned identities must reach cleanup');}
function closedBeforeDrain(h){
 const firstDrain=eventIndex(h.events,'drain');assert(firstDrain>=0);
 for(const type of ['client-close','browser-close'])for(const event of eventsOf(h.events,type))assert(h.events.indexOf(event)<firstDrain);
}

async function a119(config={}){
 scenarioCount++;
 const h=harness(config),account={id:randomUUID(),code:'mock-owned'},state={namespaceOid:'123',tables:['mock'],data:{},grants:[]};
 let exists=false,proofCount=0;
 Object.assign(h.context,{runId:'1234567890abcdef',rootDir:'/mock/jdy',verificationDir:'/mock/jdy/verification',database:'mock',apiBase:'http://mock',frontendUrl:'http://mock',secrets:new Set(),result:{cases:[]},
  literal:value=>`'${String(value).replaceAll("'","''")}'`,same:(a,b)=>JSON.stringify(a)===JSON.stringify(b),safeError:error=>String(error.message),
  sharedAdminDatabaseDigest:()=> 'mock-baseline',accountInventory:()=>[],
  sql:()=>exists?'1':'0',
  browserFetch:async()=>{h.emit('account-create');exists=true;return {status:200,text:JSON.stringify({accountSet:{id:account.id}})};},
  resolveOwnership:()=>{proofCount++;if(config.ownershipReject&&proofCount>1)throw new Error('mock ownership drift');return account;},
  captureOwnedState:()=>state,
  assertA119OwnedAccountStateUnchanged:(before,after)=>assert.deepEqual(after,before),
  removeOwnedAccount:()=>{h.emit('account-remove');exists=false;}
 });
 h.context.chromium={launch:async()=>({newContext:async()=>({newPage:async()=>({goto:async()=>{}})}),close:async()=>{
  h.emit('browser-close');if(config.browserCloseReject)throw new Error('mock browser close rejected');
 }})};
 const start=sources.a119.indexOf('async function runCase('),end=sources.a119.indexOf('\nasync function verifySwitchUi(',start);
 assert(start>=0&&end>start,'A119 runCase extraction anchors must remain intact');
 const outcome=await evaluate(`${sources.a119.slice(start,end)}\nlet error=null;try{await runCase('fault',true)}catch(value){error=String(value.message)}return {error,result};`,h.context,names.a119);
 manifestBefore(h,'-ownership.json','account-create');identitiesAttempted(h,1);closedBeforeDrain(h);
 if(config.browserCloseReject||config.drainReject||config.drainState||config.ownershipReject){
  assert(outcome.error,'failed prerequisite must fail the case');assert.equal(eventsOf(h.events,'account-remove').length,0);
 }else{
  assert.equal(outcome.error,null);assert.equal(outcome.result.cases[0].ok,true);
  assert.equal(outcome.result.cases[0].controlledAfterCreateFaultObserved,true);
  manifestBefore(h,'-before-cleanup.json','account-remove');
  assert(eventIndex(h.events,'identity-cleanup')<eventIndex(h.events,'account-remove'));
 }
 return h;
}

function emptyBusiness(){return Object.fromEntries(['products','warehouses','boms','plans','tasks','snapshots','balances','issues','issueLines','returns','returnLines','transactions','locks'].map(key=>[key,[]]));}
async function a200(config={}){
 scenarioCount++;
 const h=harness({...config,args:['--test-fault-after-seed']}),graph=emptyBusiness();
 h.sqlMock(statement=>{
  if(statement.includes('INSERT INTO public.md_warehouse')){
   h.emit('business-seed');const manifest=manifestBefore(h,'fixture-recovery.json','business-seed'),{ids,codes}=manifest;
   Object.assign(graph,{products:[{id:ids.product,code:codes.product}],warehouses:[{id:ids.warehouse,code:codes.warehouse}],
    boms:[{id:ids.bom,code:codes.bom,product_id:ids.product}],
    plans:[{id:ids.plan,bill_no:codes.plan,bom_id:ids.bom,product_id:ids.product,warehouse_id:ids.warehouse}],
    tasks:[{id:ids.task,bill_no:codes.task,plan_id:ids.plan,bom_id:ids.bom,product_id:ids.product,warehouse_id:ids.warehouse}],
    snapshots:[{id:ids.snapshot,task_id:ids.task,product_id:ids.product,issue_warehouse_id:ids.warehouse,line_no:1}],
    balances:[{id:ids.balance,product_id:ids.product,warehouse_id:ids.warehouse}]
   });
   if(config.foreignSource)graph.transactions.push({id:randomUUID(),product_id:ids.product,warehouse_id:ids.warehouse,source_bill_type:'PURCHASE_IN',source_bill_id:randomUUID()});
   return '';
  }
  if(statement.startsWith('SELECT jsonb_build_object('))return JSON.stringify(graph);
  if(statement.includes('DELETE FROM public.doc_edit_lock')){
   h.emit('business-remove');assert(statement.includes('FOR UPDATE'));assert(statement.includes('IS DISTINCT FROM'));
   Object.assign(graph,emptyBusiness());return '';
  }
  if(statement.startsWith('SELECT (SELECT count(*) FROM public.sys_operation_log'))return '0';
  throw new Error('unexpected A200 mock SQL');
 });
 const outcome=await completeScript('a200',h);
 assert.match(outcome.failure,/injected failure after fixture seed/);assert.equal(outcome.ok,false,'fault remains failed even when recovery succeeds');
 identitiesAttempted(h,2);closedBeforeDrain(h);
 const blocked=config.foreignSource||config.drainReject||config.drainState||config.clientCloseReject;
 assert.equal(outcome.cleanup,!blocked);
 assert.equal(eventsOf(h.events,'business-remove').length,blocked?0:1);
 if(blocked){assert.equal(outcome.recoveryRequired,true);assert.equal(outcome.recoveryRetained,true);}
 else assert.equal(outcome.businessRestored,true);
 fileEnding(h,'/result.json');fileEnding(h,'a200-material-return-regression.json');
 return {h,outcome};
}

const originalSetting={setting_key:'backup.default_directory',setting_value:'/previous/owner-backups',updated_at:'2026-09-30T02:03:04+00:00',updated_by:'00000000-0000-4000-8000-000000000001',version:7};
async function a202(config={}){
 scenarioCount++;
 const h=harness({...config,args:['--test-fault-after-save']});
 const original=config.absent?'':JSON.stringify(originalSetting);let current=original,input='',directory='';
 h.context.mkdtemp=async prefix=>(directory=prefix+'owned');
 const locator=name=>({
  click:async()=>{if(name==='backup-location-save'&&input===directory){h.emit('setting-save');manifestBefore(h,'setting-recovery.json','setting-save');current='mock changed setting';}},
  fill:async value=>{input=value;},filter(){return this;},waitFor:async()=>{},ariaSnapshot:async()=> 'mock page',isVisible:async()=>false,inputValue:async()=>input
 });
 const page={goto:async()=>{},getByTestId:locator,locator};
 h.context.chromium={launch:async()=>({newContext:async()=>({newPage:async()=>page}),close:async()=>{
  h.emit('browser-close');if(config.browserCloseReject)throw new Error('mock browser close rejected');
 }})};
 h.sqlMock(statement=>{
  if(statement.startsWith('SELECT row_to_json(s)'))return current;
  if(statement.startsWith('BEGIN ISOLATION LEVEL SERIALIZABLE;')){
   h.emit('setting-restore',{statement});
   // These checks validate the generated statement only, never SQL execution semantics.
   for(const fragment of ['FOR UPDATE',"current_row->>'updated_by' IS DISTINCT FROM", "current_row->>'setting_value' IS DISTINCT FROM", "(current_row->>'version')::bigint IS DISTINCT FROM",'json_populate_record(NULL::public.sys_setting','IS DISTINCT FROM before_row'])assert(statement.includes(fragment),`missing SQL safeguard: ${fragment}`);
   assert(statement.includes(config.absent?'before_row jsonb := NULL::jsonb':JSON.stringify(originalSetting)));
   if(config.restoreReject)throw new Error('mock database refused restoration');
   current=original;return '';
  }
  if(statement.startsWith("SELECT count(*) FROM public.sys_setting WHERE setting_key='backup.default_directory' AND updated_by="))return '0';
  throw new Error('unexpected A202 mock SQL');
 });
 const outcome=await completeScript('a202',h);
 assert.match(outcome.failure,/injected failure after backup location save/);assert.equal(outcome.ok,false);
 const manifest=manifestBefore(h,'setting-recovery.json','setting-save');
 assert.deepEqual(manifest.original,config.absent?null:originalSetting);
 identitiesAttempted(h,2);closedBeforeDrain(h);
 const drainBlocked=config.drainReject||config.drainState||config.browserCloseReject;
 assert.equal(eventsOf(h.events,'setting-restore').length,drainBlocked?0:1);
 const blocked=drainBlocked||config.restoreReject;
 assert.equal(outcome.cleanup,!blocked);assert.equal(eventsOf(h.events,'directory-remove').length,blocked?0:1);
 if(blocked){assert.equal(outcome.recoveryRequired,true);assert.equal(outcome.recoveryRetained,true);assert.notEqual(outcome.directoryRemoved,true);}
 else{assert.equal(outcome.settingRestored,true);assert.equal(outcome.directoryRemoved,true);assert(eventIndex(h.events,'setting-restore')<eventIndex(h.events,'directory-remove'));}
 fileEnding(h,'/result.json');fileEnding(h,'a202-backup-location-regression.json');
 return {h,outcome};
}

const cases=[
 ['A119 after-create fault closes identity before exact owned-account removal',()=>a119()],
 ['A119 browser close failure retains the account and still attempts identity cleanup',()=>a119({browserCloseReject:true})],
 ['A119 drain or ownership failure always attempts identity cleanup and forbids account removal',async()=>{
  await a119({drainReject:true});await a119({drainState:{state:'OPEN',activeCount:1}});await a119({ownershipReject:true});
 }],
 ['A200 seed fault preserves failure, writes private ownership first and cleans all mocked owned rows',()=>a200()],
 ['A200 rejected/open/active/unmanaged drain or failed client close forbids destructive SQL and closes both identities',async()=>{
  await a200({drainReject:true});await a200({drainState:{state:'OPEN',activeCount:0}});await a200({drainState:{state:'CLOSED',activeCount:1}});await a200({drainState:{state:'UNMANAGED',activeCount:0}});await a200({clientCloseReject:true});
 }],
 ['A200 foreign inventory source is rejected by real ownership validation before deletion',()=>a200({foreignSource:true})],
 ['A202 existing original row is persisted privately before save and restored before directory removal',()=>a202()],
 ['A202 originally absent setting produces the null-row restoration branch',()=>a202({absent:true})],
 ['A202 database restoration refusal retains its directory and recovery evidence',()=>a202({restoreReject:true})],
 ['A202 rejected/open/active/unmanaged drain or browser close failure retains directory and still closes identities',async()=>{
  await a202({drainReject:true});await a202({drainState:{state:'OPEN',activeCount:0}});await a202({drainState:{state:'CLOSED',activeCount:1}});await a202({drainState:{state:'UNMANAGED',activeCount:0}});await a202({browserCloseReject:true});
 }]
];
for(const [name,exercise] of cases){
 try{await exercise();report.cases.push({name,ok:true});}
 catch(error){report.cases.push({name,ok:false,error:String(error.stack||error)});}
}
report.scenarioCount=scenarioCount;
report.ok=report.cases.length===10&&report.cases.every(entry=>entry.ok);
console.log(JSON.stringify(report,null,2));
if(!report.ok)process.exitCode=1;
