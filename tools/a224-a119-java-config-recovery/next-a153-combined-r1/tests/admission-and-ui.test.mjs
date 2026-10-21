import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {safeA153Failure,preserveA153Failure,assertA153Authentication} from '../stage/scripts/a153-6e-closure-regression.mjs';
import {createManualBrowserRuntime} from '../stage/scripts/helpers/manual-browser-runtime.mjs';
import {performA153UiLogin} from '../stage/scripts/a153-ui-login.mjs';
import {nativeAdapter} from '../stage/scripts/local-runtime.mjs';
import {initializeOwnedSeedAdmin} from '../stage/scripts/a153-seed-admin.mjs';
import {createHash} from 'node:crypto';
import {acquireA153Bootstrap} from '../stage/scripts/a153-manual-provider.mjs';
import {createA153CurrentBrowserBinding} from '../stage/scripts/helpers/a208-current-browser.mjs';

test('first failure survives secondary cleanup and excludes arbitrary error text',()=>{
 const primary=Object.assign(Error('unexported synthetic detail'),{code:'A153_TEST_PRIMARY'});
 primary.a153FirstFailure=safeA153Failure(primary,'FORMAL_BROWSER','formal');
 const secondary=Object.assign(Error('synthetic private detail'),{code:'A153_TEST_CLEANUP'});
 assert.equal(preserveA153Failure(primary,secondary,'PHASE_RESTORE','formal'),primary);
 assert.deepEqual(primary.a153FirstFailure,{stage:'FORMAL_BROWSER',phase:'formal',code:'A153_TEST_PRIMARY'});
 assert.deepEqual(primary.a153CleanupFailures,[{stage:'PHASE_RESTORE',phase:'formal',code:'A153_TEST_CLEANUP'}]);
 assert.deepEqual(safeA153Failure(new AggregateError([primary,secondary],'synthetic aggregate'),'FORMAL_BROWSER','formal'),primary.a153FirstFailure);
 assert.equal(JSON.stringify({first:primary.a153FirstFailure,cleanup:primary.a153CleanupFailures}).includes('private detail'),false);
});
function manualModel(status=200){
 const events=[];let resolveResponse,connected=true;const contexts=[];
 const response={status:()=>status,finished:async()=>null};
 const session={authenticated:true,user:{username:'owned-admin',roleCode:'ADMIN'},tenant:{id:'00000000-0000-0000-0000-000000000001',code:'BLD-TEST',schemaName:'public',databaseName:'synthetic-db'}};
 const page={goto:async()=>{},waitForResponse:()=>{events.push('observer');return new Promise(r=>{resolveResponse=r;});},context:()=>context};
 const context={newPage:async()=>page,request:{get:async()=>({status:()=>200,json:async()=>session,dispose:async()=>{}})},close:async()=>{const n=contexts.indexOf(context);if(n>=0)contexts.splice(n,1);},browser:()=>browser};
 const browser={newContext:async()=>{contexts.push(context);return context;},contexts:()=>contexts,isConnected:()=>connected,close:async()=>{connected=false;contexts.length=0;}};
 const runtime=createManualBrowserRuntime({chromium:{launch:async()=>browser},apiOrigin:'http://127.0.0.1:16281',frontendOrigin:'http://127.0.0.1:16281',actors:{admin:{username:'owned-admin',roleCode:'ADMIN'}},approvedFutureScope:true,operator:'codex',onLoginWaitReady:async()=>{events.push('hook');assert.deepEqual(events,['observer','hook']);resolveResponse(response);return {operator:'codex',method:'normal-ui-password',submitted:true};}});
 return {runtime,events,page};
}
test('normal UI response observer is installed before the single authorized submission',async()=>{
 const f=manualModel();await f.runtime.openUi({navigate:false});const r=await f.runtime.login(f.page,'owned-admin','ADMIN');assert.equal(r.kind,'AGENT_UI_LOGIN');assert.equal(r.operator,'codex');assert.equal(r.status,200);assert.deepEqual(f.events,['observer','hook']);await f.runtime.closeContexts();
});
test('a refused login cannot produce a successful identity receipt or trigger retry',async()=>{
 const f=manualModel(401);await f.runtime.openUi({navigate:false});await assert.rejects(f.runtime.login(f.page,'owned-admin','ADMIN'));assert.equal(f.runtime.publicReceipts().filter(r=>r.kind==='AGENT_UI_LOGIN').length,0);assert.deepEqual(f.events,['observer','hook']);await f.runtime.closeContexts();
});
const ready={reason:'READY',detail:'none',unique:true,oneForm:true,ownedVisibleEnabled:true,types:true,exactOption:true,bound:true};
function uiModel({seed=false,changed=false}={}){
 const run='b'.repeat(32),root='/private/tmp/a153-'+run;let click=0,readCount=0;const fills=[],receipts=[];let fileOpen=false;
 const actor={phase:'formal',userId:'00000000-0000-0000-0000-000000000011',username:seed?'admin':'a208_synthetic_low',roleCode:seed?'ADMIN':'A208_LOW_SYNTHETIC',accountSetCode:'BLD-TEST'};
 const credentialPath=root+'/private/'+(seed?'formal/manual-admin.txt':'formal-low.json');const bytes=Buffer.from(seed?'Aa9!'+'b'.repeat(43)+'\n':JSON.stringify({username:actor.username,password:'a'.repeat(43)})+'\n');
 const dir=ino=>({dev:1,ino,uid:process.getuid(),gid:20,mode:0o40700,nlink:2,size:64,mtimeMs:1,ctimeMs:1,isDirectory:()=>true,isFile:()=>false,isSymbolicLink:()=>false});
 const file=()=>({dev:1,ino:changed&&fileOpen?11:10,uid:process.getuid(),gid:20,mode:0o100600,nlink:1,size:bytes.length,mtimeMs:1,ctimeMs:1,isDirectory:()=>false,isFile:()=>true,isSymbolicLink:()=>false});
 const metadata=p=>p===credentialPath?file():dir(p===root?2:3);
 const fsIO={lstat:async p=>metadata(p),realpath:async p=>p,open:async p=>{if(p===credentialPath)fileOpen=true;return {stat:async()=>metadata(p),read:async target=>{readCount++;bytes.copy(target);return {bytesRead:bytes.length};},close:async()=>{}};}};
 const page={url:()=> 'http://127.0.0.1:16281/',evaluate:async()=>ready,getByTestId:id=>({uncheck:async()=>{},fill:async v=>fills.push(id),selectOption:async()=>{},click:async()=>{click++;}})};
 const started=Date.now(),input={page,username:actor.username,expectedRole:actor.roleCode,accountSetCode:'BLD-TEST',waitMs:120000,waitStartedAt:started,waitDeadlineAt:started+120000};
 const args={plan:{runId:run,runDir:root,directoryIdentity:{dev:1,ino:2},approval:{operator:'codex',normalUiPassword:true}},input,actor,credentialPath,seed,assertReady:async()=>{},signal:new AbortController().signal,emit:async r=>receipts.push(r),fsIO};return {args,fills,receipts,click:()=>click,reads:()=>readCount};
}
for(const seed of [false,true])test('same-page normal UI supports '+(seed?'owned seed text':'owned dynamic low-role JSON')+' without exporting secrets',async()=>{
 const f=uiModel({seed});const result=await performA153UiLogin(f.args);assert.equal(result.submitted,true);assert.equal(f.click(),1);assert.equal(f.reads(),1);assert(f.fills.includes('login-password'));assert.equal(JSON.stringify(f.receipts).includes('a'.repeat(43)),false);assert.equal(JSON.stringify(f.receipts).includes('b'.repeat(43)),false);
});
test('credential replacement is rejected before any password fill or submission',async()=>{
 const f=uiModel({changed:true});await assert.rejects(performA153UiLogin(f.args),e=>e.code==='A153_UI_FILE_CHANGED');assert.equal(f.click(),0);assert.equal(f.reads(),0);assert.equal(f.fills.includes('login-password'),false);
});
test('mismatched operator or role is rejected before private input access',async()=>{
 const a=uiModel();a.args.plan.approval.operator='human';await assert.rejects(performA153UiLogin(a.args));assert.equal(a.reads(),0);assert.equal(a.click(),0);
 const b=uiModel();b.args.input.expectedRole='ADMIN';await assert.rejects(performA153UiLogin(b.args));assert.equal(b.reads(),0);assert.equal(b.click(),0);
});
function commandModel({streamError=false}={}){
 return nativeAdapter({spawnCommand:()=>{const child=new EventEmitter();child.stdout=new EventEmitter();child.stderr=new EventEmitter();child.stdin=new EventEmitter();child.kill=()=>{};child.stdin.end=()=>queueMicrotask(()=>{const b=Buffer.from('受控中文');child.stdout.emit('data',b.subarray(0,1));child.stdout.emit('data',b.subarray(1,4));child.stdout.emit('data',b.subarray(4));if(streamError)child.stdin.emit('error',Object.assign(Error('unexported'),{code:'EPIPE'}));child.emit('close',0,null);});return child;}});
}
test('command collection decodes split UTF8 only after process close',async()=>{const r=await commandModel().command('synthetic',[]);assert.equal(r.out,'受控中文');assert.equal(r.code,0);assert.equal(r.closed,true);});
test('stdin failure is retained and cannot be accepted as a successful command',async()=>{const r=await commandModel({streamError:true}).command('synthetic',[]);assert.equal(r.code,null);assert.equal(r.streamError,'A153_STDIN_STREAM_ERROR');assert.equal(JSON.stringify(r).includes('unexported'),false);});

test('full acceptance requires six observed UI logins, two API and four UI logouts, and the original eight-context envelope',()=>{
 const good={operator:'codex',normalUiLogins:6,passwordSubmissions:6,normalLogouts:6,browserLaunches:3,contextsStarted:8,contextsClosed:8,peakContexts:3,receipts:[...Array.from({length:6},()=>({kind:'AGENT_UI_LOGIN',operator:'codex',authenticationMethod:'normal-ui-password',status:200,bodyFinished:true})),...['fault','formal'].map(phase=>({kind:'A153_NORMAL_LOGOUT',phase,via:'normal-session-api',status:200,authenticated:false,contextsClosed:true})),...['admin','low'].flatMap(role=>['1366x768','1920x1080'].map(viewport=>({kind:'UI_LOGOUT',role,viewport,via:'browser',status:200,sessionStatus:200,wasAuthenticated:true,authenticated:false})))]};assert.equal(assertA153Authentication(good),true);
 for(const k of ['normalUiLogins','passwordSubmissions','normalLogouts','browserLaunches','contextsStarted','contextsClosed','peakContexts']){const bad=structuredClone(good);bad[k]--;assert.throws(()=>assertA153Authentication(bad));}
 const bad=structuredClone(good);bad.receipts[0].operator='human';assert.throws(()=>assertA153Authentication(bad));
 const missing=structuredClone(good);missing.receipts.pop();assert.throws(()=>assertA153Authentication(missing));
});

test('seed initializer registers original byte and inode pin without exporting it in receipts',async()=>{
 const runDir='/private/tmp/synthetic-seed',credentialPath=runDir+'/manual-admin.txt',userId='00000000-0000-0000-0000-000000000001';let written,queries=0;
 const row={userId,username:'admin',enabled:true,seedCount:3,activeSession:false,secureFormat:true,roleCodes:['ADMIN']};
 const fsIO={lstat:async p=>p===runDir?{isDirectory:()=>true,isSymbolicLink:()=>false,mode:0o40700}:{isFile:()=>true,isSymbolicLink:()=>false,dev:1,ino:10,uid:process.getuid(),mode:0o100600,nlink:1,size:written.length},realpath:async p=>p,open:async()=>({writeFile:async t=>{written=Buffer.from(t);},sync:async()=>{},close:async()=>{}})};
 const result=await initializeOwnedSeedAdmin({plan:{admission:{initializeSeedAdmin:true},databases:['owned'],runDir,manualAdminBootstrap:{kind:'initialize-existing-seed-admin-once',username:'admin',database:'owned',credentialPath,algorithm:'pbkdf2-sha256-v1'}},sql:()=>JSON.stringify(++queries===2?{changed:1,userId,secureFormat:true}:row),fsIO,entropy:n=>Buffer.alloc(n,7)});
 assert.equal(queries,3);assert.equal(result.privateFilePin.path,credentialPath);assert.equal(result.privateFilePin.sha256,createHash('sha256').update(written).digest('hex'));assert.equal(result.privateFilePin.ino,10);assert.equal(result.privateFilePin.size,written.length);assert.equal(Object.keys(result).includes('privateFilePin'),false);assert.equal(JSON.stringify({...result}).includes(result.privateFilePin.sha256),false);
 written.fill(0);
});
for(const kind of ['bootstrap','formal'])test(kind+' construction keeps the first error when close also fails',async()=>{
 const controller=new AbortController(),owner={signal:controller.signal,assertPhase:()=>{},assertBackend:async()=>{},assertBrowserBudget:()=>{},chromium:async()=>({}),registerClient:()=>controller.abort()};
 const proxyFactory=async()=>({origin:'http://127.0.0.1:16281',close:async()=>{throw Error('unexported close detail');}});
 const action=kind==='bootstrap'?()=>acquireA153Bootstrap({owner,backend:{baseUrl:'http://127.0.0.1:19280'},phase:'fault'},{proxyFactory}):()=>createA153CurrentBrowserBinding({owner,fixture:{actors:{}},backendUrl:'http://127.0.0.1:19280'},{proxyFactory});
 await assert.rejects(action,e=>{assert.equal(e.message,kind==='bootstrap'?'A153_BOOTSTRAP_CANCELLED':'A153_BROWSER_CANCELLED');assert.equal(e.a153CleanupFailures.length,1);assert.equal(JSON.stringify(e.a153CleanupFailures).includes('unexported'),false);return true;});
});
