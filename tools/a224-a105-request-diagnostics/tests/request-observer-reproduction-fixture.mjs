import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {createA105RequestAdapter,canonicalObserverSql} from '../../a224-real-a105/stage/scripts/a105-owner.mjs';

const sha=value=>createHash('sha256').update(value).digest('hex');
export const ownerSource=fileURLToPath(new URL('../../a224-real-a105/stage/scripts/a105-owner.mjs',import.meta.url));
export const ownerSha256='57fce977adcc440dde7338350f9b1e99c14bb8dfdecd59bc3ed59cfa39230453';
const rosterSource=fileURLToPath(new URL('../../a224-real-a105/evidence/A105-REVIEWED-TABLES.json',import.meta.url));
assert.equal(sha(fs.readFileSync(ownerSource)),ownerSha256,'frozen adapter and BoundOwner source pin');
assert.equal(sha(fs.readFileSync(rosterSource)),'49b197e2a6b7300618482dbaae75881e98e6880dff8d6d13b1b80ae939923394','frozen 105-table roster pin');
const tables=JSON.parse(fs.readFileSync(rosterSource,'utf8')).tables;
assert.equal(tables.length,105);
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const script='scripts/a105-bill-lifecycle-regression.mjs';
export const firstPath='/api/document-locks/salesOrder/SYNTHETIC-ORDER/acquire';
export const secondPath='/api/document-locks/salesOrder/SYNTHETIC-ORDER/release';

export function deferred(){let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};}

// Every row is synthetic. The real BoundOwner validates this complete 105-table
// canonical envelope and its exact zero-balance fixture before a route continues.
function canonicalFixture(){
 const scope={runId:'a'.repeat(32),actorId:id(1),actorUsername:'r_a105_'+'a'.repeat(32),accountSetId:id(2),productId:id(3),balanceId:id(4),warehouseId:id(5),productCode:'A105-SALE-SYNTHETIC',tables:[...tables],databaseProof:{database:'synthetic',user:'synthetic',databaseOid:'16384',systemIdentifier:'9007199254740993123'},apiOrigin:'http://127.0.0.1:18275',frontendOrigin:'http://127.0.0.1:15275',backendContainerPort:8080,nativeFenceEndpoint:'/api/system/regression-request-fence'};
 const product=JSON.stringify({id:scope.productId,code:scope.productCode,is_sale:true,is_inventory:true,enabled:true,audit_status:'AUDITED'});
 const balance=JSON.stringify({id:scope.balanceId,account_set_id:scope.accountSetId,product_id:scope.productId,warehouse_id:scope.warehouseId,qty_on_hand:0,qty_reserved:0,qty_available:0});
 const metadata=JSON.stringify(tables.map(table_name=>({table_name,column_name:'synthetic_id',ordinal_position:1,data_type:'uuid',is_nullable:'NO',column_default:null})));
 scope.fixtureReceipt={kind:'NON_BUSINESS_TEST_FIXTURE',verified:true,terminal:'COMMIT',runId:scope.runId,actorId:scope.actorId,accountSetId:scope.accountSetId,productId:scope.productId,productCode:scope.productCode,balanceId:scope.balanceId,warehouseId:scope.warehouseId,stockPostings:0,closure:'PRESERVE_IN_105_TABLE_BASELINE_UNTIL_VERIFIED_SUBSTRATE_REMOVAL',productRowSha256:sha(product),balanceRowSha256:sha(balance),metadataSha256:sha(metadata)};
 const snapshot={runId:scope.runId,accountSetId:scope.accountSetId,tableNames:[...tables].sort(),databaseProof:scope.databaseProof,metadata,tables:Object.fromEntries(tables.map(t=>[t,'[]']))};
 snapshot.tables.md_product='['+product+']';snapshot.tables.inv_stock_balance='['+balance+']';
 return {scope,raw:JSON.stringify(snapshot)};
}

function installMemoryFs(events){
 const root='/a105-observer-synthetic-only';
 const files=new Map(),fds=new Map();let nextFd=9000;
 const names=['realpathSync','lstatSync','openSync','writeFileSync','fsyncSync','closeSync','readFileSync'];
 const original=Object.fromEntries(names.map(name=>[name,fs[name]]));
 const owned=p=>{assert.equal(typeof p,'string');assert(p===root||new RegExp('^'+root+'/[0-9]{6}-[a-z-]+\\.json$').test(p),'fake FS refuses every nonsynthetic path');return p;};
 const fromFd=fd=>{assert(fds.has(fd),'fake descriptor required');return fds.get(fd);};
 const kind=p=>p===root?'directory':p.slice(root.length+8,-5);
 const replacements={
  realpathSync:p=>owned(p),
  lstatSync:p=>{assert.equal(owned(p),root);return {isDirectory:()=>true,uid:process.getuid(),mode:0o40700};},
  openSync:(p,flags,mode)=>{owned(p);if(p===root)assert.equal(flags,fs.constants.O_RDONLY);else{assert.equal(flags,fs.constants.O_WRONLY|fs.constants.O_CREAT|fs.constants.O_EXCL|fs.constants.O_NOFOLLOW);assert.equal(mode,0o600);assert(!files.has(p));files.set(p,Buffer.alloc(0));}const fd=nextFd++;fds.set(fd,p);events.push('fs-open:'+kind(p));return fd;},
  writeFileSync:(fd,value)=>{const p=fromFd(fd);assert.notEqual(p,root);files.set(p,Buffer.from(value));events.push('fs-write:'+kind(p));},
  fsyncSync:fd=>events.push('fs-sync:'+kind(fromFd(fd))),
  closeSync:fd=>{fromFd(fd);fds.delete(fd);},
  readFileSync:p=>{owned(p);assert(files.has(p));events.push('fs-read:'+kind(p));return Buffer.from(files.get(p));}
 };
 for(const name of names)fs[name]=replacements[name];
 return {root,unknownCodes:()=>[...files].filter(([p])=>p.endsWith('-request-unknown.json')).map(([,b])=>{const x=JSON.parse(b);return {receiptId:x.receiptId,code:x.code};}),restore(){for(const name of names)fs[name]=original[name];assert.equal(fds.size,0,'all fake descriptors closed');}};
}

export async function withObserverRig(options,body){
 const {scope,raw}=canonicalFixture(),events=[],gates=[],operations=[];
 const gate=()=>{const g=deferred();gates.push(g);return g;};
 const afterSnapshotEntered=deferred(),completedEntered=deferred();
 const afterSnapshotGate=gate(),completionGate=gate();
 let readCount=0,retained=false,apiDispatches=0,nextScopeGate=null;
 const control={assertActive(){if(retained)throw Object.assign(Error('SYNTHETIC_RETAIN'),{code:'SYNTHETIC_RETAIN'});},markRetain(){retained=true;events.push('retain');},mustRetain:()=>retained};
 const handlers=new Map();let routeHandler;
 const context={async route(pattern,fn){assert.equal(pattern,'**/api/**');assert(!routeHandler);routeHandler=fn;},on(name,fn){assert(!handlers.has(name));handlers.set(name,fn);}};
 const memory=installMemoryFs(events);let adapter;
 try{
  adapter=createA105RequestAdapter({scope,control,privateDirectory:memory.root,renderRestoreSql:()=>{throw Error('restore forbidden in observer reproduction');},readPublicSession:async()=>{throw Error('login forbidden in observer reproduction');},runtime:{async requireAdmission(){},async assertScope(actual){assert.equal(actual,scope);if(nextScopeGate){const hold=nextScopeGate;nextScopeGate=null;hold.entered.resolve();await hold.release.promise;}},async drainFence(){throw Error('fence mutation forbidden in observer reproduction');}},pg:async(statement,options)=>{assert.equal(statement,canonicalObserverSql(scope.tables,scope.runId,scope.accountSetId));assert.deepEqual(options,{readOnly:true,runId:scope.runId});const index=++readCount;events.push('snapshot-start:'+index);if(index===2){afterSnapshotEntered.resolve();if(optionsForRig.holdAfterSnapshot)await afterSnapshotGate.promise;}events.push('snapshot-return:'+index);return raw;},onCompleted:async()=>{events.push('on-completed');completedEntered.resolve();if(optionsForRig.holdCompletion)await completionGate.promise;}});
  const optionsForRig=options;
  await adapter.runPrepared({initializeNativeRuntime:async()=>{},loadLeaf:async()=>({runPreparedA105:async()=>({syntheticBody:true})})});
  await adapter.attachContext(context);
  const wrap=adapter.wrapA105ManualDriver({async opaqueOwnership(){apiDispatches++;return {status:200,text:'{}',bodyFinished:true};}});
  const rig={adapter,events,afterSnapshotEntered,completedEntered,releaseAfterSnapshot:()=>afterSnapshotGate.resolve(),releaseCompletion:()=>completionGate.resolve(),unknownCodes:memory.unknownCodes,retained:()=>retained,apiDispatches:()=>apiDispatches,readCount:()=>readCount,
   async browserMutation(pathname=firstPath){const request={url:()=>scope.frontendOrigin+pathname,method:()=> 'POST',postData:()=> '{}'};const action={request,continued:0,aborted:0};const pending=routeHandler({request:()=>request,async continue(){action.continued++;events.push('route-continue:'+pathname);},async abort(){action.aborted++;events.push('route-abort:'+pathname);}});operations.push(pending);await pending;return action;},
   emitResponse(action,{holdFinished=false}={}){const finish=gate(),entered=deferred();let returned=false;const response={request:()=>action.request,status:()=>200,async finished(){events.push('body-finished-enter');entered.resolve();const value=await finish.promise;returned=true;events.push('body-finished-return');return value;},async text(){return '{}';}};handlers.get('response')(response);if(!holdFinished)finish.resolve(null);return {entered,returned:()=>returned,release:()=>finish.resolve(null)};},
   startApi(){const pending=wrap.opaqueOwnership(script,'cleanup.request-with-session',{pathname:'/api/system/logout',baseUrl:scope.apiOrigin,options:{method:'POST'}});operations.push(pending);return pending;},
   pauseNextScope(){assert.equal(nextScopeGate,null);const hold={entered:deferred(),release:gate()};nextScopeGate=hold;return hold;}
  };
  await body(rig);
 }finally{
  for(const g of gates)g.resolve(null);
  await Promise.allSettled(operations);
  if(adapter)await adapter.requestEvidence({kind:'SYNTHETIC_FINAL_DRAIN'}).catch(()=>{});
  memory.restore();
 }
}
