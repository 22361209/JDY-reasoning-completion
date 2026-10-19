import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import {createA126FixtureHook,A126_DATABASE_PROOF_SQL} from '../scripts/document-a126-fixture-hook.mjs';
import {A126_PRODUCT_COLUMNS,A126_BALANCE_COLUMNS,a126FixtureExpectedRows} from '../scripts/a126-owned-fixture.mjs';
import {evaluateDocumentLeaf} from '../scripts/document-native-driver.mjs';
import {createDocumentManualSessions} from '../scripts/document-manual-sessions.mjs';
import {createDocumentNormalUIOperator} from '../scripts/document-normal-ui-operator.mjs';
import {a126HumanVoidForm} from '../scripts/a126-human-form.mjs';

const hash=x=>createHash('sha256').update(x).digest('hex');
const id=n=>String(n).repeat(8)+'-'+String(n).repeat(4)+'-'+String(n).repeat(4)+'-'+String(n).repeat(4)+'-'+String(n).repeat(12);
const runId='b'.repeat(32),account={id:'00000000-0000-0000-0000-000000000001',code:'BLD-TEST',schemaName:'public',databaseName:'jdy_erp',name:'test'};
const actors=[['admin','ADMIN','系统管理员',1],['warehouse','WAREHOUSE','仓库员',2]].map(([key,roleCode,expectedRole,n])=>({label:'a126_'+key,userId:id(n),username:'r_a126_'+runId+'_'+key+'_0123456789ab',roleCode,expectedRole,displayName:'a126_'+key,accountSets:[account],defaultAccountSetCode:'BLD-TEST'}));
const plan={task:'A126',runId,runDir:'/private/tmp/a126-integration-synthetic',apiOrigin:'http://127.0.0.1:18426',frontendOrigin:'http://127.0.0.1:15426',actors,pg:{user:'jdy',database:'jdy_erp'},ownedFixtureIds:{productId:id(3),balanceId:id(4)}};

test('real host fixture factory is reached through the existing VM target and leaves plan data immutable',async()=>{
 const events=[],databaseProof={database:'jdy_erp',user:'jdy',databaseOid:'16384',systemIdentifier:'7698241349532549158'};
 const scope={runId,actorId:actors[0].userId,actorUsername:actors[0].username,accountSetId:account.id,databaseProof};
 const refs={category:{id:id(5),code:'CPZC',name:'成品总成'},unit:{id:id(6),code:'只',name:'只'},name:{id:id(7),name:'控制臂总成'},customer:{id:id(8),code:'KH-001'},warehouse:{id:id(9),code:'CK-001'}};
 for(const r of Object.values(refs))Object.assign(r,{enabled:true,audit_status:'AUDITED'});
 const before={databaseProof,metadata:JSON.stringify([['md_product',A126_PRODUCT_COLUMNS],['inv_stock_balance',A126_BALANCE_COLUMNS]].flatMap(([table_name,columns])=>columns.map(column_name=>({table_name,column_name})))),references:Object.fromEntries(Object.entries(refs).map(([k,v])=>[k,[JSON.stringify(v)]])),actor:{id:scope.actorId,username:scope.actorUsername,enabled:true,generation:0,createdBySelf:true,updatedBySelf:true,sessionEmpty:true,roleCount:1,adminCount:1,grantCount:1,ownedGrantCount:1,scopeEmpty:true},account:{id:account.id,code:'BLD-TEST',schema:'public',databaseMatches:true,enabled:true,initialized:true,openingLocked:true},products:[JSON.stringify({id:id(2),code:'CP-001'})],balances:[],transactions:[]};
 const rows=a126FixtureExpectedRows(scope,plan.ownedFixtureIds,refs),at='2026-10-19T10:00:00.000Z',productRow=JSON.stringify({...rows.product,system_no:123,created_at:at,updated_at:at}),balanceRow=JSON.stringify({...rows.balance,created_at:at,updated_at:at});
 const commit={terminal:'COMMIT',kind:'NON_BUSINESS_TEST_FIXTURE',runId,...plan.ownedFixtureIds,stockPostings:0,productRow,balanceRow};let observed=0;
 const sql=statement=>{if(statement===A126_DATABASE_PROOF_SQL){events.push('database-proof-sql');return JSON.stringify(databaseProof);}if(statement.includes('A126_FIXTURE_OBSERVE')){events.push('observe');return JSON.stringify(observed++?{...before,products:[...before.products,productRow],balances:[balanceRow]}:before);}assert(statement.includes('A126_NON_BUSINESS_TEST_FIXTURE_SETUP'));events.push('setup');return JSON.stringify(commit);};
 const hook=createA126FixtureHook({plan,actorRecords:new Map(actors.map(a=>[a.username,a])),sql,readControl:async()=>{events.push('pg-control');return {closed:true,timedOut:false,code:0,err:'',out:'Database system identifier: '+databaseProof.systemIdentifier+'\n'};},assertScope:async()=>events.push('scope'),assertActive:()=>{},persistPrivate:async name=>events.push('private:'+name),markRetain(){throw Error('unexpected retention');}});
 const sourceRoot=plan.runDir+'/project',leafPath=sourceRoot+'/scripts/seam.mjs';
 const source=`import {regressionTarget} from './helpers/regression-target-binding.mjs';const t=regressionTarget();const route=await t.prepareOwnedFixture(${JSON.stringify({runId,actorId:actors[0].userId,actorUsername:actors[0].username,accountSetCode:'BLD-TEST'})});export const preparedResult={ok:true,productCode:route.productCode,receiptPersisted:route.receiptPersisted};`;
 const p={...plan,sourceRoot,leafPath,leafPins:[{path:leafPath,realpath:leafPath,sha256:hash(source)}]};
 const fsIO={lstat:async()=>({isFile:()=>true,isSymbolicLink:()=>false}),realpath:async p=>p,readFile:async(_p,encoding)=>encoding?source:Buffer.from(source)};
 const saved=JSON.stringify(p),result=await evaluateDocumentLeaf(p,{fsIO,prepareOwnedFixture:hook.prepare,containerId:'f'.repeat(64)});
 assert.equal(result.productCode,'A126-SALE-'+runId.toUpperCase());assert.equal(result.receiptPersisted,true);assert.equal(JSON.stringify(p),saved);assert.equal(hook.state().verified,true);
 assert(events.indexOf('pg-control')<events.indexOf('setup'));assert(events.indexOf('private:fixture-intent')<events.indexOf('setup'));assert(events.indexOf('setup')<events.indexOf('private:fixture-verified'));await assert.rejects(()=>hook.prepare({}),/HOOK_ONCE/);
});

function uiMemory(){
 const events=[],pages=[],text='Codex normal-UI only; use only the approved owned actor/account set shown by the original browser.\n\n'+actors.map((a,i)=>`${a.label}\nUsername: ${a.username}\nInitial password: ${String.fromCharCode(65+i).repeat(32)}`).join('\n\n')+'\n';
 const stat=file=>({dev:1,ino:file?2:3,uid:process.getuid(),gid:1,mode:file?0o100600:0o40700,nlink:1,size:file?Buffer.byteLength(text):0,mtimeMs:1,ctimeMs:1,isFile:()=>file,isDirectory:()=>!file,isSymbolicLink:()=>false});
 const fsIO={lstat:async p=>stat(p.endsWith('.txt')),realpath:async p=>p,open:async p=>{const file=p.endsWith('.txt');return {stat:async()=>stat(file),read:async b=>{events.push('private-read');const n=Buffer.from(text).copy(b);return {bytesRead:n};},close:async()=>events.push('fd-close')};}};
 let connected=true;const browser={on(){},isConnected:()=>connected,close:async()=>{connected=false;},newContext:async()=>{
  let logged=null;const handlers={};
  const context={newPage:async()=>page,on:(name,fn)=>{handlers[name]=fn;},browser:()=>browser,pages:()=>[page],close:async()=>{handlers.close?.();},request:{get:async()=>({status:()=>200,json:async()=>logged?{authenticated:true,user:{username:logged.username,roleCode:logged.roleCode,name:logged.displayName,role:logged.expectedRole,permissionCodes:[]},tenant:account}:{authenticated:false},dispose:async()=>{}}),fetch:async()=>{logged=null;return {status:()=>200,headers:()=>({}),text:async()=>'{}',dispose:async()=>{}}}}};
  const values=new Map(),publicText=new Map(),routes=new Map();let url=plan.frontendOrigin,wait=null,confirmation=0;
  const response=(pathname,status)=>({url:()=>plan.frontendOrigin+pathname,request:()=>({method:()=> 'POST',postData(){throw Error('password body must never be read');}}),status:()=>status,finished:async()=>{events.push('body-finished');return null;},text:async()=>JSON.stringify(status===200?{status:'VOID'}:{message:'original negative case'}),json:async()=>({status:'VOID'})});
  const page={context:()=>context,isClosed:()=>false,url:()=>url,route:async(u,fn)=>routes.set(u,fn),unroute:async u=>routes.delete(u),goto:async u=>{url=u;if(routes.has(u))await routes.get(u)({request:()=>({method:()=> 'GET'}),fulfill:async({body})=>{for(const m of body.matchAll(/data-testid="a126-confirmation-(id|actor|path|reason|mode)">([^<]*)</g))publicText.set('a126-confirmation-'+m[1],m[2]);}});},waitForResponse:(matcher)=>{events.push('arm');return new Promise(resolve=>{wait={matcher,resolve};});},getByTestId:key=>({fill:async value=>values.set(key,value),selectOption:async value=>values.set(key,value),uncheck:async()=>values.set(key,false),inputValue:async()=>values.get(key),isChecked:async()=>values.get(key),waitFor:async()=>{},count:async()=>1,getAttribute:async()=> 'password',textContent:async()=>publicText.get(key),click:async()=>{
   events.push('submit');assert(wait,'observer must be armed before submit');let r;
   if(key==='login-submit'){logged=actors.find(a=>a.username===values.get('login-username'));assert.equal(values.get('login-password'),String.fromCharCode(65+actors.indexOf(logged)).repeat(32));r=response('/api/system/login',200);}
   else{confirmation=Number(publicText.get('a126-confirmation-id').split('-').at(-1));const actor=actors.find(a=>a.username===publicText.get('a126-confirmation-actor'));const original=String.fromCharCode(65+actors.indexOf(actor)).repeat(32);assert.equal(values.get('a126-confirmation-password'),confirmation===2?original+'_a126_incorrect':original);r=response(publicText.get('a126-confirmation-path'),confirmation===1||confirmation===4?409:confirmation===2?401:200);}
   assert(wait.matcher(r));const resolve=wait.resolve;wait=null;resolve(r);
  }})};pages.push(page);return context;
 }};
 return {events,fsIO,chromium:{launch:async()=>browser},pages};
}
test('existing manual sessions observe two normal logins and all five original local confirmation responses before closure',async()=>{
 const m=uiMemory(),records=new Map(actors.map(a=>[a.username,a]));let retained=false;
 const operator=createDocumentNormalUIOperator({plan,fsIO:m.fsIO,assertScope:async()=>{},onRetain:()=>{retained=true;}});
 const manual=createDocumentManualSessions({task:'A126',chromium:m.chromium,apiOrigin:plan.apiOrigin,frontendOrigin:plan.frontendOrigin,actorRecords:records,assertScope:async()=>{},operator});
 const handles=[];for(const actor of actors){const p=await manual.boundPage({username:actor.username,accountSetCode:'BLD-TEST'});await manual.login(p,actor.username,actor.expectedRole);handles.push(await manual.bind({actor:{username:actor.username},context:p.context(),accountSetCode:'BLD-TEST'}));}
 for(let number=1;number<=5;number++){const actor=actors[number===5?1:0],pathname='/api/'+(number===5?'sales-outs':'document-lifecycle/salesOrder')+'/SO'+number+'/void';const r=await manual.confirmPassword({username:actor.username,pathname,reason:'original reason '+number,passwordMode:number===2?'incorrect':'correct',expectedStatuses:number===2?[400,401,403,409]:number===1||number===4?[409]:[200]});assert(r.bodyFinished);}
 assert.equal(manual.coverage().normalUiLoginCount,2);assert.equal(manual.coverage().confirmations,5);assert.equal(operator.coverage().normalUiLocalConfirmationSubmissions,5);assert.equal(operator.coverage().apiPasswordSubmissions,0);assert.equal(retained,false);
 assert.equal(m.events.filter(x=>x==='arm').length,7);assert.equal(m.events.filter(x=>x==='submit').length,7);assert.equal(m.events.filter(x=>x==='body-finished').length,7);assert.equal(m.events.filter(x=>x==='fd-close').length,21);
 for(const h of handles)await manual.request({sessionHandle:h,baseUrl:plan.apiOrigin,pathname:'/api/system/logout',options:{method:'POST'}});assert.equal((await manual.closeAll()).resourcesRemaining,0);
});
test('the existing fixed local form keeps trusted native submit,same-origin fetch,once-only submission and password clearing',async()=>{
 const html=a126HumanVoidForm({id:'a126-void-2',username:actors[0].username,pathname:'/api/document-lifecycle/salesOrder/SO2/void',reason:'original wrong-password test',passwordMode:'incorrect'});assert(html.includes('不是ERP作废对话框'));
 const script=/<script>([\s\S]*)<\/script>/.exec(html)[1],input={value:'synthetic-wrong-password'},button={disabled:false},result={};let submit,calls=0,finished=false;
 const form={elements:{namedItem:()=>input},addEventListener:(_type,fn)=>{submit=fn;},querySelector:()=>button};
 vm.runInNewContext(script,{document:{querySelector:()=>form,getElementById:()=>result},navigator:{userActivation:{isActive:true}},fetch:async(pathname,options)=>{calls++;assert.equal(pathname,'/api/document-lifecycle/salesOrder/SO2/void');assert.equal(options.credentials,'same-origin');assert.equal(options.redirect,'error');assert.equal(JSON.parse(options.body).password,'synthetic-wrong-password');return {status:401,arrayBuffer:async()=>{finished=true;return new ArrayBuffer(0);}};}});
 await submit({preventDefault(){},isTrusted:false});assert.equal(calls,0);await submit({preventDefault(){},isTrusted:true});await submit({preventDefault(){},isTrusted:true});assert.equal(calls,1);assert(finished);assert.equal(input.value,'');assert.equal(button.disabled,true);
});
