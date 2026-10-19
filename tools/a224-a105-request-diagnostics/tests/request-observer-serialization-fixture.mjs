import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {createA105RequestAdapter,canonicalObserverSql} from '../candidate/a105-owner.mjs';
import {createA105OwnedRecovery,buildA105RestoreSql} from '../../a224-real-a105/stage/project/scripts/helpers/a105-owned-restore.mjs';
export {fixture as frozenOperatorFixture} from '../../a224-real-a105/tests/a105-operator-fixture.mjs';

const sha=value=>createHash('sha256').update(value).digest('hex');
export const candidateSource=fileURLToPath(new URL('../candidate/a105-owner.mjs',import.meta.url));
const rosterSource=fileURLToPath(new URL('../../a224-real-a105/evidence/A105-REVIEWED-TABLES.json',import.meta.url));
assert.equal(sha(fs.readFileSync(rosterSource)),'49b197e2a6b7300618482dbaae75881e98e6880dff8d6d13b1b80ae939923394');
const tables=JSON.parse(fs.readFileSync(rosterSource,'utf8')).tables;
assert.equal(tables.length,105);
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const script='scripts/a105-bill-lifecycle-regression.mjs';
export const billNo='SYNTHETIC-OWNED-ORDER';
export const acquirePath='/api/document-locks/salesOrder/'+billNo+'/acquire';
export const releasePath='/api/document-locks/salesOrder/'+billNo+'/release';
export const logoutPath='/api/system/logout';
export const syntheticError=code=>Object.assign(Error(code),{code});
export function deferred(){let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});promise.catch(()=>{});return {promise,resolve,reject};}
export async function turns(count=6){for(let n=0;n<count;n++)await new Promise(resolve=>setImmediate(resolve));}

function canonicalFixture(config){
 const scope={runId:'b'.repeat(32),actorId:id(1),actorUsername:'r_a105_'+'b'.repeat(32),accountSetId:id(2),productId:id(3),balanceId:id(4),warehouseId:id(5),productCode:'A105-SALE-SERIAL-SYNTHETIC',tables:[...tables],databaseProof:{database:'synthetic',user:'synthetic',databaseOid:'16384',systemIdentifier:'9007199254740993123'},apiOrigin:'http://127.0.0.1:18275',frontendOrigin:'http://127.0.0.1:15275',backendContainerPort:8080,nativeFenceEndpoint:'/api/system/regression-request-fence',generation:1};
 if(config)Object.assign(scope,{runId:config.runId,actorId:config.actor.userId,actorUsername:config.actor.username,accountSetId:config.actor.accountSetId});
 const product=JSON.stringify({id:scope.productId,code:scope.productCode,is_sale:true,is_inventory:true,enabled:true,audit_status:'AUDITED'});
 const balance=JSON.stringify({id:scope.balanceId,account_set_id:scope.accountSetId,product_id:scope.productId,warehouse_id:scope.warehouseId,qty_on_hand:0,qty_reserved:0,qty_available:0,version:0,updated_at:'2026-01-01T00:00:00.000Z'});
 const metadata=JSON.stringify(tables.map(table_name=>({table_name,column_name:'synthetic_id',ordinal_position:1,data_type:'uuid',is_nullable:'NO',column_default:null})));
 scope.fixtureReceipt={kind:'NON_BUSINESS_TEST_FIXTURE',verified:true,terminal:'COMMIT',runId:scope.runId,actorId:scope.actorId,accountSetId:scope.accountSetId,productId:scope.productId,productCode:scope.productCode,balanceId:scope.balanceId,warehouseId:scope.warehouseId,stockPostings:0,closure:'PRESERVE_IN_105_TABLE_BASELINE_UNTIL_VERIFIED_SUBSTRATE_REMOVAL',productRowSha256:sha(product),balanceRowSha256:sha(balance),metadataSha256:sha(metadata)};
 const snapshot={runId:scope.runId,accountSetId:scope.accountSetId,tableNames:[...tables].sort(),databaseProof:scope.databaseProof,metadata,tables:Object.fromEntries(tables.map(t=>[t,'[]']))};
 snapshot.tables.md_product='['+product+']';snapshot.tables.inv_stock_balance='['+balance+']';
 return {scope,snapshot};
}

function installMemoryFs(events){
 const root='/a105-observer-serialization-synthetic-only',files=new Map(),fds=new Map();let nextFd=19000;
 const names=['realpathSync','lstatSync','openSync','writeFileSync','fsyncSync','closeSync','readFileSync'];
 const original=Object.fromEntries(names.map(name=>[name,fs[name]]));
 const owned=p=>{assert.equal(typeof p,'string');assert(p===root||new RegExp('^'+root+'/[0-9]{6}-[a-z-]+\\.json$').test(p),'memory FS forbids every nonsynthetic path');return p;};
 const fromFd=fd=>{assert(fds.has(fd),'memory descriptor required');return fds.get(fd);};
 const kind=p=>p===root?'directory':p.slice(root.length+8,-5);
 const hooks=new Map();
 const replacements={
  realpathSync:p=>owned(p),
  lstatSync:p=>{assert.equal(owned(p),root);return {isDirectory:()=>true,uid:process.getuid(),mode:0o40700};},
  openSync:(p,flags,mode)=>{owned(p);if(p===root)assert.equal(flags,fs.constants.O_RDONLY);else{assert.equal(flags,fs.constants.O_WRONLY|fs.constants.O_CREAT|fs.constants.O_EXCL|fs.constants.O_NOFOLLOW);assert.equal(mode,0o600);assert(!files.has(p));files.set(p,Buffer.alloc(0));}const fd=nextFd++;fds.set(fd,p);events.push({kind:'fs-open',record:kind(p)});return fd;},
  writeFileSync:(fd,value)=>{const p=fromFd(fd);assert.notEqual(p,root);files.set(p,Buffer.from(value));events.push({kind:'fs-write',record:kind(p)});},
  fsyncSync:fd=>{const record=kind(fromFd(fd));events.push({kind:'fs-sync',record});const hook=hooks.get(record);if(hook){hooks.delete(record);hook();}},
  closeSync:fd=>{fromFd(fd);fds.delete(fd);},
  readFileSync:p=>{owned(p);assert(files.has(p));return Buffer.from(files.get(p));}
 };
 for(const name of names)fs[name]=replacements[name];
 return {root,onceSync(record,hook){assert(!hooks.has(record));hooks.set(record,hook);},records(record){return [...files].filter(([p])=>p.endsWith('-'+record+'.json')).map(([,b])=>JSON.parse(b));},restore(){for(const name of names)fs[name]=original[name];assert.equal(fds.size,0,'all memory descriptors closed');}};
}

function installQueueDeadlineClock(){
 const originalSet=globalThis.setTimeout,originalClear=globalThis.clearTimeout,callbacks=new Map();let sequence=0;
 globalThis.setTimeout=(callback,delay,...args)=>{if(delay!==120000)return originalSet(callback,delay,...args);const handle={id:++sequence,unref(){return this;},ref(){return this;},hasRef(){return false;}};callbacks.set(handle,()=>callback(...args));return handle;};
 globalThis.clearTimeout=handle=>{if(callbacks.has(handle)){callbacks.delete(handle);return;}return originalClear(handle);};
 return {pending:()=>[...callbacks.keys()],fire(handle){assert(callbacks.has(handle),'exact120s queued deadline must be armed');const call=callbacks.get(handle);callbacks.delete(handle);call();},restore(){globalThis.setTimeout=originalSet;globalThis.clearTimeout=originalClear;}};
}

// Only the candidate's production adapter/BoundOwner executes. Every transport,
// canonical DB result and private write is supplied by strict in-memory fakes.
export async function withSerializationRig(body,{manualFixture=null}={}){
 const {scope,snapshot}=canonicalFixture(manualFixture?.config),events=[],gates=[],operations=[],actions=[],activeSamples=[],snapshotHooks=new Map(),callbackHooks=[];
 const abortController=new AbortController();let retained=false,readCount=0,apiDispatches=0,fenceDispatches=0,sqlWrites=0,completionCount=0;
 const abortListeners=new Map(),signal=abortController.signal,addListener=signal.addEventListener.bind(signal),removeListener=signal.removeEventListener.bind(signal);
 signal.addEventListener=(name,listener,options)=>{if(name!=='abort')return addListener(name,listener,options);const wrapped=function(event){if(options?.once)abortListeners.delete(listener);return listener.call(this,event);};abortListeners.set(listener,wrapped);return addListener(name,wrapped,options);};
 signal.removeEventListener=(name,listener,options)=>{const wrapped=name==='abort'?(abortListeners.get(listener)??listener):listener;if(name==='abort')abortListeners.delete(listener);return removeListener(name,wrapped,options);};
 const gate=()=>{const g=deferred();gates.push(g);return g;};
 const track=p=>{p.catch(()=>{});operations.push(p);return p;};
 const control={signal:abortController.signal,assertActive(){if(abortController.signal.aborted)throw syntheticError('SYNTHETIC_CANCELLED');if(retained)throw syntheticError('SYNTHETIC_RETAIN');},markRetain(){retained=true;events.push({kind:'retain'});},mustRetain:()=>retained};
 const handlers=new Map();let routeHandler;
 const context=manualFixture?.context??{};
 Object.assign(context,{async route(pattern,fn){assert.equal(pattern,'**/api/**');assert(!routeHandler);routeHandler=fn;},on(name,fn){const current=handlers.get(name)??[];current.push(fn);handlers.set(name,current);},once(name,fn){this.on(name,fn);}});
 const emit=(name,value)=>{for(const handler of handlers.get(name)??[])handler(value);};
 if(manualFixture){const close=context.close.bind(context);context.close=async()=>{const value=await close();events.push({kind:'runtime-context-close'});emit('close');return value;};}
 const apiPlans=new WeakMap(),memory=installMemoryFs(events),deadlineClock=installQueueDeadlineClock();let adapter;
 let restoreScenario=null;
 const readHook=async(index,raw)=>{const h=snapshotHooks.get(index);if(h){snapshotHooks.delete(index);h.entered.resolve();await h.release.promise;if(h.error)throw h.error;}return raw;};
 try{
  adapter=createA105RequestAdapter({scope,control,privateDirectory:memory.root,
   renderRestoreSql:plan=>{if(restoreScenario===null)throw syntheticError('SYNTHETIC_RESTORE_NOT_AUTHORIZED');return buildA105RestoreSql(plan);},
   readPublicSession:async()=>{throw syntheticError('SYNTHETIC_LOGIN_NOT_AUTHORIZED');},
   runtime:{async requireAdmission(){events.push({kind:'admission'});},async assertScope(actual){assert.equal(actual,scope);},async drainFence(input){fenceDispatches++;events.push({kind:'fence'});assert.equal(input.action,'CLOSE_AND_DRAIN');return {status:200,bodyFinished:true,body:{state:'CLOSED',activeCount:0}};}},
   pg:async(statement,options)=>{if(options.readOnly!==true){sqlWrites++;assert.notEqual(restoreScenario,null,'only explicit synthetic restore case admits a fake SQL result');assert.equal((statement.match(/\bCOMMIT;/g)??[]).length,1);assert.match(statement,/A105_FULL_TABLE_CAS_REFUSAL/);assert.match(statement,/A105_BASELINE_BALANCE_BINDING/);events.push({kind:'synthetic-commit'});if(restoreScenario==='unknown-write')throw syntheticError('SYNTHETIC_COMMIT_UNKNOWN');if(restoreScenario==='post-drift')snapshot.tables.md_product='[]';return JSON.stringify({terminal:'COMMIT',protectedTables:105,numberingPreserved:true});}assert.equal(statement,canonicalObserverSql(scope.tables,scope.runId,scope.accountSetId));assert.deepEqual(options,{readOnly:true,runId:scope.runId});activeSamples.push(adapter.state().active);const index=++readCount,raw=JSON.stringify(snapshot);events.push({kind:'snapshot-enter',index});const result=await readHook(index,raw);events.push({kind:'snapshot-return',index});return result;},
   onCompleted:async entry=>{activeSamples.push(adapter.state().active);const index=++completionCount;events.push({kind:'callback-enter',index,receiptId:entry.receiptId,pathname:entry.intent.pathname});const hook=callbackHooks.shift();if(hook){hook.entered.resolve();await hook.release.promise;if(hook.error)throw hook.error;}events.push({kind:'callback-return',index,receiptId:entry.receiptId,pathname:entry.intent.pathname});}
  });
  await adapter.runPrepared({initializeNativeRuntime:async()=>{},loadLeaf:async()=>({runPreparedA105:async()=>({syntheticBody:true})})});
  await adapter.attachContext(context);
  const driver=adapter.wrapA105ManualDriver({async opaqueOwnership(actualScript,operation,args){assert.equal(actualScript,script);assert(['request-with-session','cleanup.request-with-session'].includes(operation));const plan=apiPlans.get(args);assert(plan,'only fixture API plans can dispatch');apiDispatches++;plan.dispatched.resolve();events.push({kind:'api-dispatch',pathname:args.pathname});if(plan.mutate)plan.mutate();if(plan.error)throw plan.error;return plan.response;}});
  const rig={adapter,scope,events,snapshot,activeSamples,
   state:()=>adapter.state(),retained:()=>retained,readCount:()=>readCount,apiDispatches:()=>apiDispatches,fenceDispatches:()=>fenceDispatches,sqlWrites:()=>sqlWrites,
   deadlineTimers:deadlineClock.pending,fireDeadline:deadlineClock.fire,abortListenerCount:()=>abortListeners.size,
   pauseContinuation:gate,
   records:memory.records,onceSync:memory.onceSync,
   recovery(scenario='verified'){assert(['verified','unknown-write','post-drift'].includes(scenario));restoreScenario=scenario;return createA105OwnedRecovery(adapter.owner);},
   async actualRuntimeLogout(){assert(manualFixture);const bridge=adapter.wrapA105ManualDriver({opaqueOwnership:(_script,operation,args)=>manualFixture.runtime.opaqueOwnership(operation,args)});const handle=await bridge.opaqueOwnership(script,'bind-browser-session',{context,actor:manualFixture.config.actor});return bridge.opaqueOwnership(script,'cleanup.request-with-session',{sessionHandle:handle,baseUrl:scope.apiOrigin,pathname:logoutPath,options:{method:'POST'}});},
   cancel(){abortController.abort();},retain(){control.markRetain('SYNTHETIC_EXTERNAL_RETAIN');},
   holdSnapshot(index=readCount+1){assert(!snapshotHooks.has(index));const hold={entered:deferred(),release:gate(),error:null};snapshotHooks.set(index,hold);return hold;},
   holdCompletion(){const hold={entered:deferred(),release:gate(),error:null};callbackHooks.push(hold);return hold;},
   setRows(table,rows){assert(scope.tables.includes(table));snapshot.tables[table]=JSON.stringify(rows);},
   startAPI(pathname,{method='POST',body,mutate,error,response={status:200,text:'{}',bodyFinished:true}}={}){const args={pathname,baseUrl:scope.apiOrigin,options:{method,...(body===undefined?{}:{body})}};const plan={mutate,error,response,dispatched:deferred()};apiPlans.set(args,plan);const pending=track(driver.opaqueOwnership(script,pathname===logoutPath?'cleanup.request-with-session':'request-with-session',args));return {...plan,pending};},
   beginBrowser(pathname=acquirePath,{method='POST',body='{}',mutate,continueError,beforeThrow,bodyGetter}={}){const request={url:()=>scope.frontendOrigin+pathname,method:()=>method,postData:bodyGetter??(()=>body)};const action={request,pathname,continued:0,aborted:0,dispatched:deferred(),abortSeen:deferred()};actions.push(action);const pending=routeHandler({request:()=>request,async continue(){action.continued++;events.push({kind:'browser-dispatch',pathname});if(mutate)mutate();action.dispatched.resolve();if(beforeThrow)await beforeThrow(action);if(continueError)throw continueError;},async abort(){action.aborted++;events.push({kind:'browser-abort',pathname});action.abortSeen.resolve();}});action.pending=track(Promise.resolve(pending));return action;},
   emitResponse(action,{status=200,body='{}',holdFinished=false,finishedValue=null,finishedError=null}={}){const finish=gate(),entered=deferred();const response={request:()=>action.request,status:()=>status,async finished(){events.push({kind:'finished-enter',pathname:action.pathname});entered.resolve();const value=await finish.promise;events.push({kind:'finished-return',pathname:action.pathname});if(finishedError)throw finishedError;return value;},async text(){return body;}};emit('response',response);if(!holdFinished)finish.resolve(finishedValue);return {entered,release:()=>finish.resolve(finishedValue),reject:error=>finish.reject(error)};},
   requestFailed(action){events.push({kind:'requestfailed',pathname:action.pathname});emit('requestfailed',action.request);},
   closeContext(){events.push({kind:'context-close'});emit('close');},
   lock(acquire){snapshot.tables.doc_edit_lock=JSON.stringify(acquire?[{document_type:'salesOrder',bill_no:billNo,holder_user_id:scope.actorId,holder_username:scope.actorUsername,expires_at:'2099-01-01T00:00:00.000Z'}]:[]);},
   async validate(before,after,{kind='SYNTHETIC_UI_BOUNDARY',pathname,method}={}){const item={index:0,intent:{kind,...(pathname?{pathname,method}:{}),},before,state:'INTENT'};await adapter.owner.validateRequestDelta(item,{},after);return {item,after};},
   async boundary(before,intent){return rig.validate(before,await adapter.owner.observeCanonical(),intent);},
   async seedOwnedOrder({locked=false}={}){const before=await adapter.owner.observeCanonical();const created=rig.startAPI('/api/sales-orders/draft',{body:{lines:[{productId:scope.productId,qty:1}]},mutate(){rig.setRows('sales_order',[{id:id(6),bill_no:billNo,created_by:scope.actorId}]);rig.setRows('sales_order_line',[{id:id(7),order_id:id(6),product_id:scope.productId,qty:1}]);},response:{status:201,text:JSON.stringify({id:id(6),billNo}),bodyFinished:true}});await created.pending;let result=await rig.boundary(before,{pathname:'/api/sales-orders/draft',method:'POST'});if(locked){const prior=result.after;await rig.startAPI(acquirePath,{mutate:()=>rig.lock(true)}).pending;result=await rig.boundary(prior,{pathname:acquirePath,method:'POST'});}return result.after;}
  };
  await body(rig);
 }finally{
  for(const g of gates)g.resolve(null);
  abortController.abort();
  emit('close');
  // No synthetic request is allowed to keep the patched fs module installed.
  const deadline=new Promise((_,reject)=>{const timer=setTimeout(()=>reject(syntheticError('SYNTHETIC_TEARDOWN_PENDING')),1000);timer.unref();});
  try{await Promise.race([Promise.allSettled(operations),deadline]);await turns(2);}finally{deadlineClock.restore();memory.restore();}
 }
}
