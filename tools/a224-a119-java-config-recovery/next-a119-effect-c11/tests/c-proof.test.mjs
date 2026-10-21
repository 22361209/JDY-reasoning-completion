import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {assertCNativeProof,assertCBody,createCMutationWindow,projectCIdentity} from '../stage/project/scripts/helpers/a119-c-proof.mjs';
const identity={username:'r_a119_normal_model',roleCode:'ADMIN',tenantId:'00000000-0000-4000-8000-000000000011',tenantCode:'A119-MODEL-B',permissionCount:1,permissionsSha256:'a'.repeat(64)};
function proof(){return {version:'A119_C_NATIVE_V1',transport:'UNKNOWN',contextDestruction:'UNKNOWN',realBrowserConsumption:'UNKNOWN',ownedOldBillCount:1,bindingFrozen:true,browserBindingCount:1,proxyBindingCount:1,upstreamStatus:200,proxy:{responseStarted:false,responseFinished:false,clientClosed:true,naturalClientClose:true,bufferCleared:true,streamsClosed:true,branch:'BODY_NOT_SENT_CLIENT_ALREADY_CLOSED'},identityBefore:{...identity},identityAfter:{...identity},target:{status:200,total:0,rowCount:0,domZero:true,oldBillAbsent:true,dirtyClosed:true},mutationWindow:{closed:true,totalRequests:2,listGets:1,sessionGets:1,mutationRequests:0}};}
function page(){const p=new EventEmitter();p.url=()=> 'http://127.0.0.1:16539/';p.route=()=>assert.fail('passive window attempted interception');return p;}
function emit(p,method,path){p.emit('request',{method:()=>method,url:()=> 'http://127.0.0.1:16539'+path});}
const witness=p=>{emit(p,'GET','/api/lists/sales-order-form-list?view=header');emit(p,'GET','/api/system/session');};
test('valid proof retains UNKNOWN and explicitly labels body not sent',()=>assert.equal(assertCNativeProof(proof()),true));
test('missing, null, string and invented terminal never satisfy closed proof',()=>{
 for(const key of Object.keys(proof())){const p=proof();delete p[key];assert.throws(()=>assertCNativeProof(p));}
 for(const key of ['transport','contextDestruction','realBrowserConsumption']){const p=proof();p[key]='FINISHED';assert.throws(()=>assertCNativeProof(p));}
 for(const value of [null,'true',false]){const p=proof();p.bindingFrozen=value;assert.throws(()=>assertCNativeProof(p));}
 const p=proof();p.extra=true;assert.throws(()=>assertCNativeProof(p));
});
test('body not sent cannot be mislabeled as started; started still not consumer proof',()=>{
 const p=proof();p.proxy.branch='PROXY_BODY_WRITE_STARTED';assert.throws(()=>assertCNativeProof(p));
 p.proxy.responseStarted=true;p.proxy.responseFinished=true;assert.equal(assertCNativeProof(p),true);
 p.realBrowserConsumption='CONSUMED';assert.throws(()=>assertCNativeProof(p));
});
test('identity drift, missing target oracle and write counts reject plausible otherwise-valid result',()=>{
 for(const mutate of [p=>p.identityAfter.tenantId='00000000-0000-4000-8000-000000000012',p=>p.identityAfter.permissionsSha256='b'.repeat(64),p=>p.target.total=1,p=>p.target.oldBillAbsent=false,p=>p.mutationWindow.mutationRequests=1,p=>p.mutationWindow.sessionGets=0]){const p=proof();mutate(p);assert.throws(()=>assertCNativeProof(p));}
});
test('passive mutation window needs both real request-start positive witnesses and detaches',()=>{
 const p=page(),w=createCMutationWindow(p);w.arm();witness(p);assert.deepEqual(w.finish(),{closed:true,totalRequests:2,listGets:1,sessionGets:1,mutationRequests:0});assert.equal(p.listenerCount('request'),0);assert.equal(p.listenerCount('close'),0);
 const q=page(),empty=createCMutationWindow(q);empty.arm();assert.throws(()=>empty.finish(),{code:'A119_C_WINDOW_WITNESS_MISSING'});
});
test('unexpected write fails without intercepting; first cause survives later page close',()=>{
 for(const method of ['POST','PUT','PATCH','DELETE','OPTIONS']){const p=page(),w=createCMutationWindow(p);w.arm();witness(p);emit(p,method,'/api/unplanned');p.emit('close');assert.throws(()=>w.finish(),{code:'A119_C_UNEXPECTED_WRITE'});}
});
test('early page loss and overflow cannot become zero-write pass',()=>{
 const p=page(),w=createCMutationWindow(p);w.arm();witness(p);p.emit('crash');assert.throws(()=>w.finish(),{code:'A119_C_PAGE_LOST'});
 const q=page(),v=createCMutationWindow(q);v.arm();witness(q);for(let i=0;i<255;i++)emit(q,'GET','/api/read');assert.throws(()=>v.finish(),{code:'A119_C_WINDOW_OVERFLOW'});
});
test('identity projection compares actual permission sets without outputting response or credentials',()=>{
 const raw={authenticated:true,user:{username:identity.username,roleCode:'ADMIN',permissionCodes:['z.read','a.read']},tenant:{id:identity.tenantId,code:identity.tenantCode}};
 const a=projectCIdentity(raw),b=projectCIdentity({...raw,user:{...raw.user,permissionCodes:['a.read','z.read']}});assert.deepEqual(a,b);
 assert.throws(()=>projectCIdentity({...raw,user:{...raw.user,permissionCodes:['a','a']}}));
});
test('body acceptance binds exact native target and every original closure prerequisite',()=>{
 const make=()=>({mode:'short',ok:true,cEvidenceMethod:'A119_C_COMBINED_V1',frontendConsumptionProven:false,snapshotPsqlCalls:4,firstFailure:null,lateReadComplete:true,cases:[{label:'normal',ok:true,firstFailure:null,cNativeProof:proof(),createdAccountId:identity.tenantId,plan:{code:identity.tenantCode},lateRead:{frontendConsumptionProven:false,transport:'UNKNOWN',oldBillCount:1,leakOracle:'TARGET_EMPTY_AND_OLD_BILLS_ABSENT'},cleanup:{clientsClosed:true,requestsDrained:true,ownershipVerified:true,identityClosed:true,remaining:0,otherAccountsUnchanged:true,sharedAdminDatabaseUnchanged:true}}]});
 assert.equal(assertCBody(make()),true);
 for(const mutate of [b=>b.cases[0].createdAccountId='wrong',b=>b.cases[0].plan.code='wrong',b=>b.snapshotPsqlCalls=0,b=>b.cases[0].cleanup.identityClosed=false,b=>b.cases[0].cleanup.errors=['later cleanup error'],b=>b.cases[0].firstFailure={stage:'first'},b=>b.frontendConsumptionProven=true,b=>b.cases[0].lateRead.transport='FINISHED']){const b=make();mutate(b);assert.throws(()=>assertCBody(b));}
});
test('window catches backend-origin and non-api mutations before witness filtering',()=>{
 for(const url of ['http://127.0.0.1:19539/api/unplanned','http://127.0.0.1:16539/non-api','https://example.invalid/other-origin']){
  const p=page(),w=createCMutationWindow(p);w.arm();witness(p);
  p.emit('request',{method:()=> 'POST',url:()=>url});
  assert.throws(()=>w.finish(),{code:'A119_C_UNEXPECTED_WRITE'});
 }
});
