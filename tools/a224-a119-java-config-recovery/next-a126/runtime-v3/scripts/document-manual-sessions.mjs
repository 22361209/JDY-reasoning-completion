import {a126HumanVoidForm} from './a126-human-form.mjs';
import assert from 'node:assert/strict';
const secretKey=/password|cookie|authorization|credential|secret|token/i;
function publicBody(value,seen=new WeakSet()) {
 if(!value||typeof value!=='object')return;
 assert(!seen.has(value),'DOCUMENT_CYCLIC_BODY_REFUSED');seen.add(value);
 for(const [k,d]of Object.entries(Object.getOwnPropertyDescriptors(value))){assert(!secretKey.test(k)&&!d.get&&!d.set,'DOCUMENT_PRIVATE_BODY_REFUSED');publicBody(d.value,seen);}
 seen.delete(value);
}
export function publicRequestOptions(options={}) {
 assert(options&&typeof options==='object');const descriptors=Object.getOwnPropertyDescriptors(options);
 assert(Reflect.ownKeys(descriptors).every(k=>typeof k==='string'&&['method','body','timeoutMs'].includes(k)&&!descriptors[k].get&&!descriptors[k].set),'DOCUMENT_OPTIONS_GETTER_OR_KEY_REFUSED');
 const method=descriptors.method?.value??'GET';assert(['GET','POST','PUT','PATCH','DELETE'].includes(method));
 let body=descriptors.body?.value;if(typeof body==='string'){body=JSON.parse(body);assert(body&&typeof body==='object','DOCUMENT_JSON_BODY_REQUIRED');}publicBody(body);
 const timeoutMs=descriptors.timeoutMs?.value??30000;assert(Number.isInteger(timeoutMs)&&timeoutMs>0&&timeoutMs<=60000);
 return {method,body,timeoutMs};
}
export function projectDocumentSession(raw){
 if(raw?.authenticated===false)return {authenticated:false};
 assert.equal(raw?.authenticated,true);assert.equal(typeof raw.user?.username,'string');assert.equal(typeof raw.user?.roleCode,'string');assert.equal(typeof raw.user?.name,'string');assert.equal(typeof raw.user?.role,'string');
 assert(Array.isArray(raw.user.permissionCodes)&&raw.user.permissionCodes.every(x=>typeof x==='string'));
 for(const k of ['id','code','schemaName','databaseName'])assert.equal(typeof raw.tenant?.[k],'string');
 return {authenticated:true,user:{username:raw.user.username,roleCode:raw.user.roleCode,name:raw.user.name,role:raw.user.role,permissionCodes:[...raw.user.permissionCodes]},tenant:Object.fromEntries(['id','code','name','schemaName','databaseName'].map(k=>[k,raw.tenant[k]]))};
}
// Only public login controls are prepared; password values are never accessed.
export async function prepareDocumentLogin(page,{username,accountSetCode}){
 assert(typeof username==='string'&&username.length>0&&typeof accountSetCode==='string'&&accountSetCode.length>0,'DOCUMENT_LOGIN_BINDING_REQUIRED');
 await page.getByTestId('login-username').fill(username,{timeout:15000});
 await page.getByTestId('login-account-set').selectOption(accountSetCode,{timeout:15000});
 assert.equal(await page.getByTestId('login-account-set').inputValue(),accountSetCode,'DOCUMENT_LOGIN_ACCOUNT_SET_DRIFT');
 await page.getByTestId('login-remember').uncheck({timeout:15000});
 assert.equal(await page.getByTestId('login-remember').isChecked(),false,'DOCUMENT_LOGIN_REMEMBER_NOT_DISABLED');
}
export function createDocumentManualSessions({task,chromium,apiOrigin,frontendOrigin,actorRecords,assertScope,onReceipt=async()=>{},signal,browserExecutable,operator}){
 assert(task==='A126');const cap=2;
 for(const origin of [apiOrigin,frontendOrigin]){const u=new URL(origin);assert.equal(u.protocol,'http:');assert.equal(u.hostname,'127.0.0.1');assert(!['8080','5173'].includes(u.port));assert.equal(u.origin,origin);}
 const handles=new WeakMap(),contexts=new Map(),actorHandles=new Map(),pending=new Set(),observations=[],missing=[];let browser,launchPromise,closePromise,browserStarts=0,peak=0,started=0,logins=0,apiRequests=0,adjustments=0,confirmations=0,closed=false,anonymousTail=Promise.resolve();const reservations=new Set(),cancellations=new Set(),activeRequests=new Set();
 const active=async()=>{assert(!closed&&!signal?.aborted,'DOCUMENT_SESSION_STOPPED');await assertScope();};
 const record=async r=>{observations.push(r);await onReceipt(r);};
 const actorFor=s=>{const matches=[...actorRecords.values()].filter(a=>(!s.username||a.username===s.username)&&(!s.roleCode||a.roleCode===s.roleCode)&&(!s.accountSetCode||a.accountSets.some(x=>x.code===s.accountSetCode)));assert.equal(matches.length,1,'DOCUMENT_ACTOR_NOT_UNIQUE');return matches[0];};
 const trackOperation=thunk=>{const operation=Promise.resolve().then(thunk);activeRequests.add(operation);operation.finally(()=>activeRequests.delete(operation)).catch(()=>{});return operation;};
 const session=context=>trackOperation(async()=>{const r=await context.request.get(apiOrigin+'/api/system/session',{timeout:10000});try{assert.equal(r.status(),200);return projectDocumentSession(await r.json());}finally{await r.dispose();}});
 const verify=(s,a,code)=>{assert.equal(s.authenticated,true);assert.equal(s.user.username,a.username);assert.equal(s.user.roleCode,a.roleCode);assert.equal(s.user.role,a.expectedRole);assert.equal(s.user.name,a.displayName);const account=a.accountSets.find(x=>x.code===code);assert(account);assert.equal(s.tenant.id,account.id);assert.equal(s.tenant.code,code);assert.equal(s.tenant.schemaName,account.schemaName);assert.equal(s.tenant.databaseName,account.databaseName);return s;};
 const cancelError=()=>Object.assign(new Error('DOCUMENT_CANCELLED'),{code:'DOCUMENT_CANCELLED'});
 const cancelled=async thunk=>{await active();let reject;const stopped=new Promise((_,no)=>{reject=no;});const cancel=()=>reject(cancelError());cancellations.add(cancel);signal?.addEventListener('abort',cancel,{once:true});try{if(signal?.aborted)cancel();return await Promise.race([Promise.resolve().then(()=>{assert(!closed&&!signal?.aborted);return thunk();}),stopped]);}finally{cancellations.delete(cancel);signal?.removeEventListener('abort',cancel);}};
 async function closeContext(c){if(!contexts.has(c))return;await c.close();contexts.delete(c);for(const[a,h]of actorHandles)if(handles.get(h)?.context===c)actorHandles.delete(a);}
 async function launch(){await active();if(browser?.isConnected())return browser;if(!launchPromise){launchPromise=(async()=>{assert(browserStarts<(1),'DOCUMENT_BROWSER_START_BUDGET');browserStarts++;const b=await chromium.launch({headless:false,...(browserExecutable?{executablePath:browserExecutable}:{channel:'chromium'})});browser=b;b.on('disconnected',()=>{for(const c of [...contexts.keys()])if(c.browser?.()===b){contexts.delete(c);}for(const[a,h]of actorHandles)if(!contexts.has(handles.get(h).context))actorHandles.delete(a);if(browser===b){browser=null;launchPromise=null;}});if(closed||signal?.aborted){await b.close();throw cancelError();}return b;})();launchPromise.catch(()=>{});}return launchPromise;}
 async function newContext(options={}){
  await active();assert(contexts.size+[...reservations].filter(x=>!x.context).length<cap,'DOCUMENT_EXACT_CONTEXT_BUDGET');const reservation={};reservations.add(reservation);
  reservation.promise=(async()=>{const b=await launch();assert(!closed&&!signal?.aborted);const c=await b.newContext(options);reservation.context=c;contexts.set(c,{login:null});peak=Math.max(peak,contexts.size);started++;c.on('close',()=>{contexts.delete(c);for(const[a,h]of actorHandles)if(handles.get(h)?.context===c)actorHandles.delete(a);});if(closed||signal?.aborted){await closeContext(c);throw cancelError();}return c;})();
  try{return await cancelled(()=>reservation.promise);}finally{reservation.promise.finally(()=>reservations.delete(reservation)).catch(()=>{});}
 }
 async function boundPage(selector){await active();const actor=actorFor(selector),code=selector.accountSetCode??actor.defaultAccountSetCode;const existing=actorHandles.get(actor.username);if(existing){const r=handles.get(existing);if(contexts.has(r.context)&&r.accountSetCode===code&&!r.page.isClosed())return r.page;}
 const c=await newContext({viewport:{width:1366,height:768},acceptDownloads:true});const page=await c.newPage();contexts.get(c).actor=actor;contexts.get(c).accountSetCode=code;await page.goto(frontendOrigin,{waitUntil:'networkidle'});return page;}
 async function login(page,username,expectedRole,kind='initial-login'){
 await active();assert(contexts.has(page.context()),'DOCUMENT_CONTEXT_FOREIGN');const actor=actorFor({username});assert([actor.roleCode,actor.expectedRole].includes(expectedRole));const row=contexts.get(page.context());const code=row.accountSetCode??actor.defaultAccountSetCode;
 const current=await session(page.context());if(current.authenticated){verify(current,actor,code);assert(row.login,'DOCUMENT_UNOBSERVED_EXISTING_SESSION');return row.login;}
 await prepareDocumentLogin(page,{username:actor.username,accountSetCode:code});await active();
 assert(logins<2,'A126_HUMAN_LOGIN_BUDGET');const wait=page.waitForResponse(r=>{const u=new URL(r.url());return [apiOrigin,frontendOrigin].includes(u.origin)&&u.pathname==='/api/system/login'&&r.request().method()==='POST';},{timeout:600000});pending.add(wait);wait.finally(()=>pending.delete(wait)).catch(()=>{});
 assert.equal(typeof operator?.login,'function','A126_NORMAL_UI_OPERATOR_REQUIRED');
 await operator.login({page,actor,accountSetCode:code});
 const r=await cancelled(()=>wait);assert.equal(r.status(),200);assert.equal(await r.finished(),null);const s=verify(await session(page.context()),actor,code);
 const receipt={kind:'NORMAL_UI_LOGIN',operator:'codex',number:++logins,username:actor.username,roleCode:actor.roleCode,accountSetId:s.tenant.id,accountSetCode:code,bodyFinished:true};row.login=receipt;row.actor=actor;row.accountSetCode=code;await record(receipt);return receipt;
 }
 async function bind({actor:selector,context,accountSetCode}){await active();const actor=actorFor({...selector,...(accountSetCode?{accountSetCode}: {})});const row=contexts.get(context);assert(row?.login,'DOCUMENT_HUMAN_LOGIN_REQUIRED');const code=accountSetCode??row.accountSetCode;verify(await session(context),actor,code);const h=Object.freeze({});handles.set(h,{actor,context,page:context.pages()[0],accountSetCode:code});actorHandles.set(actor.username,h);return h;}
 const permitted=pathname=>{assert(typeof pathname==='string'&&pathname.startsWith('/api/')&&!/[\\#\s]/.test(pathname));const u=new URL(pathname,apiOrigin);assert.equal(u.origin,apiOrigin);assert.equal(u.pathname+u.search,pathname);assert(!u.pathname.includes('%')&&!u.pathname.includes('//'),'DOCUMENT_NONCANONICAL_PATH');assert(!u.pathname.startsWith('/api/sales-quotes'),'A126_F021_DEFERRED_NO_REQUESTS');assert(!/\/system\/(login|password|managed-users|security-settings|notification-provider-settings)/.test(u.pathname),'DOCUMENT_SENSITIVE_API_REFUSED');return u;};
 function request(input){const execute=()=>trackOperation(async()=>{const {sessionHandle,baseUrl,pathname,options={}}=input;await active();assert.equal(baseUrl,apiOrigin);const u=permitted(pathname);const {method,body,timeoutMs}=publicRequestOptions(options);assert(++apiRequests<=256,'A126_API_REQUEST_BUDGET');if(u.pathname==='/api/inventory/adjustments')assert(++adjustments<=7,'A126_SEED_REQUEST_BUDGET');
 let c,row,anonymous=false;if(sessionHandle===null||sessionHandle===''){c=await newContext();anonymous=true;}else{assert(sessionHandle&&typeof sessionHandle==='object','DOCUMENT_OPAQUE_HANDLE_REQUIRED');row=handles.get(sessionHandle);assert(row&&contexts.has(row.context),'DOCUMENT_HANDLE_FOREIGN');c=row.context;}
 try{const r=await c.request.fetch(u.href,{method,...(body===undefined?{}:{data:body}),timeout:timeoutMs});let text,status,contentType;try{status=r.status();contentType=r.headers()['content-type']??'';text=await r.text();if(u.pathname==='/api/system/session'&&status===200){const s=projectDocumentSession(JSON.parse(text));if(s.authenticated)verify(s,row.actor,row.accountSetCode);text=JSON.stringify(s);}}finally{await r.dispose();}
 if(u.pathname==='/api/system/logout'&&status===200){assert.equal((await session(c)).authenticated,false);await closeContext(c);}
 return {status,ok:status>=200&&status<300,text,contentType,bodyFinished:true};}finally{if(anonymous)await closeContext(c);}
 });if(input.sessionHandle===null||input.sessionHandle===''){const result=anonymousTail.then(execute,execute);anonymousTail=result.catch(()=>{});return result;}return execute();}
 const forms={salesOut:['销售管理','sales-out-form','sales-out'],salesReturn:['销售管理','sales-return-form','sales-return'],salesOrder:['销售管理','sales-order-form','sales'],purchaseOrder:['采购管理','purchase-order-form','purchase'],otherStockIn:['库存管理','other-in-form','other-stock-in'],materialIssue:['生产管理','material-issue-form','material-issue']};
 async function voidDocument(page,type,billNo,selector){await active();const a=actorFor(selector);verify(await session(page.context()),a,contexts.get(page.context()).accountSetCode);const config=forms[type];assert(config&&/^[A-Za-z0-9_-]+$/.test(billNo));
 const [module,form,test]=config;const no=page.getByTestId(`${test}-bill-no`);if(!await no.isVisible().catch(()=>false)||await no.inputValue()!==billNo){await page.getByTestId('module-'+module).hover();await page.getByTestId('query-'+form).click();await page.getByTestId('list-keyword').fill(billNo);await page.getByTestId('list-query').click();await page.getByTestId('open-document-'+billNo).click();await page.waitForFunction(({test,billNo})=>document.querySelector(`[data-testid="${test}-bill-no"]`)?.value===billNo,{test,billNo});}
 const pathname=`/api/document-lifecycle/${type}/${encodeURIComponent(billNo)}/void`;const wait=page.waitForResponse(r=>[apiOrigin,frontendOrigin].includes(new URL(r.url()).origin)&&new URL(r.url()).pathname===pathname&&r.request().method()==='POST',{timeout:600000});pending.add(wait);wait.finally(()=>pending.delete(wait)).catch(()=>{});await page.getByTestId('void-document').click();await record({kind:'HUMAN_VOID_REQUIRED',username:a.username,type,billNo});const r=await cancelled(()=>wait);assert.equal(r.status(),200);assert.equal(await r.finished(),null);const data=await r.json();publicBody(data);assert.equal(data.status,'VOID');const receipt={method:'POST',pathname,status:r.status(),bodyFinished:true,data,executed:true};await record({kind:'MANUAL_VOID',type,billNo,username:a.username,status:200,bodyFinished:true,data});return receipt;}
 async function confirmPassword({username,pathname,reason,expectedStatuses,passwordMode='correct'}) {
  await active();assert(++confirmations<=5,'A126_MANUAL_CONFIRMATION_BUDGET');const actor=actorFor({username});assert(Array.isArray(expectedStatuses)&&expectedStatuses.every(x=>[200,400,401,403,409].includes(x)));assert(/^\/api\/(document-lifecycle\/salesOrder|sales-outs)\/[A-Z0-9]+\/void$/.test(pathname));
  const page=await boundPage({username,accountSetCode:actor.defaultAccountSetCode});verify(await session(page.context()),actor,actor.defaultAccountSetCode);
  const id='a126-void-'+(observations.filter(x=>x.kind==='NORMAL_UI_LOCAL_PASSWORD_RESPONSE').length+1);const url=frontendOrigin+'/__a126_confirmation/'+id;
  const document=a126HumanVoidForm({id,username,pathname,reason,passwordMode});const route=async r=>{assert.equal(r.request().method(),'GET');await r.fulfill({status:200,contentType:'text/html; charset=utf-8',headers:{'cache-control':'no-store'},body:document});};
  await page.route(url,route);const wait=page.waitForResponse(r=>[apiOrigin,frontendOrigin].includes(new URL(r.url()).origin)&&new URL(r.url()).pathname===pathname&&r.request().method()==='POST',{timeout:600000});pending.add(wait);wait.finally(()=>pending.delete(wait)).catch(()=>{});
  try{await page.goto(url,{waitUntil:'domcontentloaded'});assert.equal(typeof operator?.confirmPassword,'function','A126_NORMAL_UI_OPERATOR_REQUIRED');await operator.confirmPassword({page,actor,id,pathname,reason,passwordMode,expectedStatuses});const r=await cancelled(()=>wait);assert.equal(await r.finished(),null);assert(expectedStatuses.includes(r.status()),'A126_MANUAL_RESPONSE_STATUS');const text=await r.text();const data=JSON.parse(text);publicBody(data);if(r.status()===200)assert.equal(data.status,'VOID');const receipt={ok:r.status()>=200&&r.status()<300,status:r.status(),bodyFinished:true,text,data};await record({kind:'NORMAL_UI_LOCAL_PASSWORD_RESPONSE',operator:'codex',id,username,pathname,status:receipt.status,bodyFinished:true});return receipt;}
  finally{await page.unroute(url,route);}
 }
 function closeAll(){
  if(closePromise)return closePromise;closed=true;for(const cancel of cancellations)cancel();
  closePromise=(async()=>{const errors=[];for(const c of [...contexts.keys()])try{await closeContext(c);}catch(e){errors.push(e);}if(launchPromise)await launchPromise.catch(()=>{});await Promise.allSettled([...reservations].map(x=>x.promise));for(const c of [...contexts.keys()])try{await closeContext(c);}catch(e){errors.push(e);}if(browser?.isConnected())try{await browser.close();}catch(e){errors.push(e);}await Promise.allSettled([...pending,...activeRequests]);assert.equal(pending.size,0);assert.equal(activeRequests.size,0);assert.equal(reservations.size,0);if(errors.length)throw new AggregateError(errors,'DOCUMENT_CLIENT_CLOSURE_FAILED');return {resourcesRemaining:contexts.size+(browser?.isConnected()?1:0)};})();return closePromise;
 }
 signal?.addEventListener('abort',()=>{closeAll().catch(()=>{});},{once:true});

 return {boundPage,login,voidDocument,confirmPassword,request,bind,actorHandles,
 async launchBrowser(){const b=await launch();return new Proxy(b,{get(target,key){if(key==='newContext')return newContext;const v=target[key];return typeof v==='function'?v.bind(target):v;}});},
 async identity(page,selector){const a=actorFor(selector),row=contexts.get(page.context());const current=verify(await session(page.context()),a,row.accountSetCode);return {username:current.user.username,roleCode:current.user.roleCode,displayName:current.user.name,roleName:current.user.role};},
 async opaqueOwnership(op,input){if(op==='bind-browser-session')return bind(input);if(['request-with-session','cleanup.request-with-session'].includes(op))return request(input);if(op==='cleanup.close-owned-browser-contexts')return closeAll();throw Error('DOCUMENT_OPERATION_REFUSED');},
 closeAll,notExecuted(id,reason){missing.push({assertionId:id,reason,status:'NOT_EXECUTED'});},assertOriginalCoverage(){assert.equal(missing.length,0,'DOCUMENT_ORIGINAL_COVERAGE_INCOMPLETE');},coverage:()=>({notExecuted:missing,humanLoginCount:0,normalUiLoginCount:logins,normalUiLocalConfirmations:confirmations,apiPasswordSubmissions:0,erpVoidDialogClaim:false,operator:operator?.coverage(),apiRequests,adjustments,confirmations,maxApiRequests:256,maxManualConfirmations:5,contextsStarted:started,peakContexts:peak,contextLimit:cap,browserStarts,maxBrowserStarts:1,peakBrowsers:1}),observations:()=>observations};
}
