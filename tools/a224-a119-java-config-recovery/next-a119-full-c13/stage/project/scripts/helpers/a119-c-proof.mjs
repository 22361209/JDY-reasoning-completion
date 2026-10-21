import {createHash} from 'node:crypto';

export function cCheck(value,code='A119_C_PROOF_INVALID'){
 if(!value)throw Object.assign(new Error(code),{code});
}
function exact(value,keys){
 cCheck(value&&Object.getPrototypeOf(value)===Object.prototype);
 cCheck(JSON.stringify(Object.keys(value).sort())===JSON.stringify([...keys].sort()));
}
const idKeys=['username','roleCode','tenantId','tenantCode','permissionCount','permissionsSha256'];
export function projectCIdentity(raw){
 cCheck(raw?.authenticated===true&&typeof raw.user?.username==='string'&&raw.user.username.length>0&&raw.user.roleCode==='ADMIN'&&typeof raw.tenant?.id==='string'&&/^[a-f0-9-]{36}$/.test(raw.tenant.id)&&typeof raw.tenant.code==='string','A119_C_IDENTITY_CHANGED');
 const permissions=raw.user.permissionCodes;
 cCheck(Array.isArray(permissions)&&permissions.length>0&&permissions.length<=2048&&permissions.every(v=>typeof v==='string'&&v.length>0)&&new Set(permissions).size===permissions.length,'A119_C_IDENTITY_CHANGED');
 return {username:raw.user.username,roleCode:raw.user.roleCode,tenantId:raw.tenant.id,tenantCode:raw.tenant.code,permissionCount:permissions.length,permissionsSha256:createHash('sha256').update(JSON.stringify([...permissions].sort())).digest('hex')};
}
function identity(value){exact(value,idKeys);cCheck(typeof value.username==='string'&&value.username.length>0&&value.roleCode==='ADMIN'&&typeof value.tenantId==='string'&&/^[a-f0-9-]{36}$/.test(value.tenantId)&&typeof value.tenantCode==='string'&&value.tenantCode.length>0&&Number.isSafeInteger(value.permissionCount)&&value.permissionCount>0&&/^[a-f0-9]{64}$/.test(value.permissionsSha256));}
export function assertCProxy(value){
 exact(value,['responseStarted','responseFinished','clientClosed','naturalClientClose','bufferCleared','streamsClosed','branch']);
 for(const key of ['responseStarted','responseFinished','clientClosed','naturalClientClose','bufferCleared','streamsClosed'])cCheck(typeof value[key]==='boolean');
 cCheck(value.clientClosed&&value.bufferCleared&&value.streamsClosed);
 if(value.branch==='BODY_NOT_SENT_CLIENT_ALREADY_CLOSED')cCheck(!value.responseStarted&&!value.responseFinished&&value.naturalClientClose);
 else {cCheck(value.branch==='PROXY_BODY_WRITE_STARTED');cCheck(value.responseStarted&&(value.responseFinished||value.naturalClientClose));}
 return true;
}
export function createCMutationWindow(page){
 const front=new URL(page.url()).origin;
 let armed=false,finished=false,first=null,total=0,listGets=0,sessionGets=0,mutations=0;
 const fail=code=>{first??=Object.assign(new Error(code),{code});};
 const lost=()=>{if(!finished)fail('A119_C_PAGE_LOST');};
 const onRequest=request=>{
  if(!armed||finished)return;
  try{
   if(++total>256){fail('A119_C_WINDOW_OVERFLOW');return;}
   const method=request.method();
   if(!['GET','HEAD'].includes(method)){mutations++;fail('A119_C_UNEXPECTED_WRITE');}
   const u=new URL(request.url());if(u.origin!==front||!u.pathname.startsWith('/api/'))return;
   if(method==='GET'&&u.pathname==='/api/lists/sales-order-form-list'&&u.searchParams.get('view')==='header')listGets++;
   if(method==='GET'&&u.pathname==='/api/system/session'&&!u.search)sessionGets++;
  }catch{fail('A119_C_WINDOW_UNKNOWN');}
 };
 page.on('request',onRequest);page.on('close',lost);page.on('crash',lost);
 const detach=()=>{page.off('request',onRequest);page.off('close',lost);page.off('crash',lost);};
 return Object.freeze({
  arm(){cCheck(!armed&&!finished&&!first,'A119_C_WINDOW_UNKNOWN');armed=true;},
  finish(){
   cCheck(!finished&&armed,'A119_C_WINDOW_UNKNOWN');
   if(typeof page.listeners==='function'&&!page.listeners('request').includes(onRequest))fail('A119_C_WINDOW_UNKNOWN');
   finished=true;detach();if(first)throw first;
   cCheck(listGets>=1&&sessionGets>=1&&total>=2&&mutations===0,'A119_C_WINDOW_WITNESS_MISSING');
   return {closed:true,totalRequests:total,listGets,sessionGets,mutationRequests:mutations};
  },
  close(){finished=true;detach();}
 });
}
export function assertCNativeProof(value){
 exact(value,['version','transport','contextDestruction','realBrowserConsumption','ownedOldBillCount','bindingFrozen','browserBindingCount','proxyBindingCount','upstreamStatus','proxy','identityBefore','identityAfter','target','mutationWindow']);
 cCheck(value.version==='A119_C_NATIVE_V1'&&value.transport==='UNKNOWN'&&value.contextDestruction==='UNKNOWN'&&value.realBrowserConsumption==='UNKNOWN');
 cCheck(value.ownedOldBillCount===1&&value.bindingFrozen===true&&value.browserBindingCount===1&&value.proxyBindingCount===1&&value.upstreamStatus===200);
 assertCProxy(value.proxy);identity(value.identityBefore);identity(value.identityAfter);
 cCheck(JSON.stringify(value.identityBefore)===JSON.stringify(value.identityAfter),'A119_C_IDENTITY_CHANGED');
 exact(value.target,['status','total','rowCount','domZero','oldBillAbsent','dirtyClosed']);
 cCheck(value.target.status===200&&value.target.total===0&&value.target.rowCount===0&&value.target.domZero===true&&value.target.oldBillAbsent===true&&value.target.dirtyClosed===true);
 exact(value.mutationWindow,['closed','totalRequests','listGets','sessionGets','mutationRequests']);
 const w=value.mutationWindow;cCheck(w.closed===true&&w.mutationRequests===0&&[w.totalRequests,w.listGets,w.sessionGets].every(Number.isSafeInteger)&&w.totalRequests>=2&&w.totalRequests<=256&&w.listGets>=1&&w.sessionGets>=1);
 return true;
}
export function assertCBody(body){
 cCheck(body?.mode==='full'&&body.ok===true&&body.cEvidenceMethod==='A119_C_COMBINED_V1'&&body.frontendConsumptionProven===false&&body.cases?.length===2);
 const normal=body.cases[0];cCheck(normal.label==='normal'&&normal.ok===true&&normal.firstFailure===null);
 const fault=body.cases[1];cCheck(fault.label==='fault'&&fault.ok===true&&fault.firstFailure===null&&fault.controlledAfterCreateFaultObserved===true);
 assertCNativeProof(normal.cNativeProof);
 cCheck(normal.cNativeProof.identityBefore.tenantId===normal.createdAccountId&&normal.cNativeProof.identityBefore.tenantCode===normal.plan?.code);
 cCheck(body.lateReadComplete===true&&normal.lateRead?.frontendConsumptionProven===false&&normal.lateRead.transport==='UNKNOWN'&&normal.lateRead.oldBillCount===1&&normal.lateRead.leakOracle==='TARGET_EMPTY_AND_OLD_BILLS_ABSENT');
 for(const entry of [normal,fault])cCheck(entry.cleanup?.clientsClosed===true&&entry.cleanup.requestsDrained===true&&entry.cleanup.ownershipVerified===true&&entry.cleanup.identityClosed===true&&entry.cleanup.remaining===0&&entry.cleanup.otherAccountsUnchanged===true&&entry.cleanup.sharedAdminDatabaseUnchanged===true&&!entry.cleanup.errors?.length&&!entry.cleanup.lateErrors?.length);
 cCheck(typeof fault.createdAccountId==='string'&&/^[a-f0-9-]{36}$/.test(fault.createdAccountId)&&fault.createdAccountId!==normal.createdAccountId&&typeof fault.plan?.code==='string'&&fault.plan.code!==normal.plan.code);
 cCheck(normal.assertions&&['cancelKeepsDirtySalesOrderTab','cancelKeepsOriginalAccountSet','acceptRefreshesBusinessTabsToHome','homeShowsTargetAccountSet'].every(k=>normal.assertions[k]===true)&&normal.screenshots?.length===2);
 cCheck(body.snapshotPsqlCalls===8&&body.firstFailure===null&&!body.persistenceErrors?.length);
 return true;
}
