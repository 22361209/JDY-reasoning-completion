import assert from 'node:assert/strict';
const error = code => Object.assign(new Error(code), { code });
const fail = code => { throw error(code); };
const sensitive = /(?:login|password|credential|secret|token)/i;
const forbiddenKeys = /password|cookie|authorization|session.?token|credential|secret/i;
const bodySafe = value => {
  if (!value || typeof value !== 'object') return;
  for (const [key, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(value))) {
    if (forbiddenKeys.test(key) || descriptor.get || descriptor.set) fail('MANUAL_SENSITIVE_BODY_REFUSED');
    bodySafe(descriptor.value);
  }
};
export function createManualBrowserRuntime({ chromium, apiOrigin, frontendOrigin, actors, signal, onPublicReceipt = async () => {}, timeoutMs = 600000, requestAllowlist = [], approvedFutureScope = false, beforeContextUse, onNonsensitivePublicReceipt, verifyOwnedRequestAllowance, getLoginWaitMs, onLoginWaitReady, operator='human', control, maxContexts=1 }) {
  assert(['human','codex'].includes(operator),'LOGIN_OPERATOR_REQUIRED');
  assert(operator!=='codex'||(approvedFutureScope===true&&typeof onLoginWaitReady==='function'&&control),'AGENT_LOGIN_HOOK_REQUIRED');
  assert(maxContexts===1,'A105_ONE_CONTEXT_REQUIRED');
  const api = new URL(apiOrigin), front = new URL(frontendOrigin);
  assert(api.protocol === 'http:' && front.protocol === 'http:' && api.hostname === '127.0.0.1' && front.hostname === '127.0.0.1' && api.origin === apiOrigin && front.origin === frontendOrigin);
  assert(Number.isFinite(timeoutMs) && timeoutMs > 0);
  assert((getLoginWaitMs===undefined&&onLoginWaitReady===undefined)||approvedFutureScope===true,'MANUAL_WAIT_HOOK_SCOPE_REQUIRED');
  assert(getLoginWaitMs===undefined||typeof getLoginWaitMs==='function');
  assert(onLoginWaitReady===undefined||(typeof onLoginWaitReady==='function'&&onLoginWaitReady.constructor.name==='AsyncFunction'));
  assert((!beforeContextUse && !onNonsensitivePublicReceipt && !verifyOwnedRequestAllowance) || approvedFutureScope === true, 'MANUAL_HOOK_SCOPE_REQUIRED');
  for (const hook of [beforeContextUse,onNonsensitivePublicReceipt,verifyOwnedRequestAllowance]) assert(hook === undefined || (typeof hook === 'function' && hook.constructor.name === 'AsyncFunction'), 'MANUAL_ASYNC_HOOK_REQUIRED');
  // Each business allowance is an exact canonical path plus explicit uppercase method.
  assert(Array.isArray(requestAllowlist) && requestAllowlist.every(x => ['GET','POST','PUT','PATCH','DELETE'].includes(x.method) && typeof x.path === 'string' && x.path.startsWith('/api/') && !/[?#%\\\s]/.test(x.path)));
  const allowances = requestAllowlist.map(x=>Object.freeze({...x}));
  let browser, launchPromise, closing = false, closePromise, sequence = 0, loginCount = 0, agentLoginAttempts=0, peakContexts = 0;
  const contexts = new Map(), pendingCreations = new Set(), waits = new Set(), handles = new WeakMap(), receipts = [], cleanupErrors = [];
  const retain=code=>control?.markRetain(code);
  const active = () => { if (closing || signal?.aborted) fail('MANUAL_CANCELLED'); control?.assertActive(); };
  const logoutClaims=new WeakMap();
  const emit = async receipt => { const safe = structuredClone(receipt); receipts.push(safe); try {await onPublicReceipt(structuredClone(safe)); if (onNonsensitivePublicReceipt) await onNonsensitivePublicReceipt(structuredClone(safe));} catch {retain('A105_RECEIPT_FAILED');fail('A105_RECEIPT_FAILED');} };
  const cancelled = async thunk => {
    active(); let rejectWait, listener;
    const stopped = new Promise((_, reject) => { rejectWait = reject; });
    const cancel = () => rejectWait(error('MANUAL_CANCELLED'));
    waits.add(cancel); listener = cancel; signal?.addEventListener('abort', listener, {once:true});
    try {
      active(); // Covers an abort triggered while addEventListener was being registered.
      return await Promise.race([Promise.resolve().then(() => { active(); return thunk(); }), stopped]);
    } finally { waits.delete(cancel); signal?.removeEventListener('abort', listener); }
  };
  const canonical = pathname => {
    if (typeof pathname !== 'string' || !pathname.startsWith('/api/') || /[\\#\s]/.test(pathname) || /%/.test(pathname)) fail('MANUAL_ENDPOINT_REFUSED');
    const u = new URL(pathname, apiOrigin);
    if (u.origin !== apiOrigin || u.pathname + u.search !== pathname || u.pathname.includes('//') || u.pathname.endsWith('/')) fail('MANUAL_ENDPOINT_REFUSED');
    return u;
  };
  const allowed = (pathname, method) => {
    const u = canonical(pathname);
    if (sensitive.test(u.pathname)) fail('MANUAL_SENSITIVE_REQUEST_REFUSED');
    if ((u.pathname === '/api/system/session' && method === 'GET' && !u.search) || (u.pathname === '/api/system/logout' && method === 'POST' && !u.search)) return u;
    if (!allowances.some(x => x.method === method && x.path === u.pathname)) fail('MANUAL_ENDPOINT_NOT_ALLOWLISTED');
    return u;
  };
  const actorFor = selector => {
    const code=selector.accountSetCode??'BLD-TEST';
    const matches=Object.values(actors).filter(a=>(a.accountSetCode??'BLD-TEST')===code && (!selector.username||a.username===selector.username) && (!selector.roleCode||a.roleCode===selector.roleCode));
    assert(matches.length===1,'MANUAL_ACTOR_NOT_UNIQUE');
    const a=matches[0];assert(a.username && a.roleCode);
    if(code!=='BLD-TEST')assert(approvedFutureScope===true && a.accountSetCode===code && typeof a.accountSetId==='string' && a.accountSetId,'MANUAL_TENANT_SQL_PIN_REQUIRED');
    return a;
  };
  const projectSessionResponse = async (response, anonymous = false) => {
    let raw;
    try {
      assert(response.status() === 200, 'MANUAL_SESSION_STATUS');
      raw=await response.json();
    } finally {
      assert(typeof response.dispose === 'function','MANUAL_RESPONSE_DISPOSE_REQUIRED');
      await response.dispose();
    }
    if (anonymous === 'allow' && raw.authenticated === false) return {authenticated:false};
    if (anonymous === true) { assert(raw.authenticated === false, 'MANUAL_LOGOUT_SESSION_ALIVE'); return {authenticated:false}; }
    assert(raw.authenticated === true && typeof raw.user?.username === 'string' && typeof raw.user?.roleCode === 'string' && typeof raw.tenant?.id === 'string' && typeof raw.tenant?.code === 'string', 'MANUAL_PUBLIC_SESSION_REQUIRED');
    return {authenticated:true,user:{username:raw.user.username,roleCode:raw.user.roleCode},tenant:{id:raw.tenant.id,code:raw.tenant.code}};
  };
  const session = async (context, anonymous = false) => {
    assert(contexts.has(context), 'MANUAL_CONTEXT_FOREIGN');
    const response=await context.request.get(apiOrigin + '/api/system/session',{timeout:10000});
    return projectSessionResponse(response,anonymous);
  };
  const verify = (s, actor, code='BLD-TEST') => {
    assert(s.user.username === actor.username && s.user.roleCode === actor.roleCode && s.tenant.code === code, 'MANUAL_IDENTITY_MISMATCH');
    if (actor.accountSetId) assert(s.tenant.id === actor.accountSetId, 'MANUAL_ACCOUNT_SET_ID_MISMATCH');
    return {username:s.user.username,roleCode:s.user.roleCode,accountSetId:s.tenant.id,accountSetCode:s.tenant.code};
  };
  const closeContext = async context => {
    const row = contexts.get(context); if (!row) return;
    await context.close(); contexts.delete(context);
    await emit({kind:'CONTEXT_CLOSED',contextTrack:row.track,contextKind:row.kind});
  };
  const launch = () => {
    active();
    if (!launchPromise) launchPromise = (async () => {
      browser = await chromium.launch({headless:false});
      await emit({kind:'BROWSER_STARTED',headless:false});
      return browser;
    })();
    return launchPromise;
  };
  const openUi = ({viewport={width:1366,height:768},contextKind='UI'}={}) => {
    active(); assert(['API','UI'].includes(contextKind));
    // Pending reservations count too, so racing creation cannot exceed three API and one UI contexts.
    const reservation = {kind:contextKind};
    const all = [...contexts.values(), ...[...pendingCreations].filter(x=>!x.context)];
    assert(all.length < maxContexts && sequence < maxContexts, 'A105_ONE_CONTEXT_REQUIRED');
    const work = (async () => {
      const b = await launch(); active();
      const context = await b.newContext({viewport});
      reservation.context=context;
      const row={track:`context-${++sequence}`,kind:contextKind}; contexts.set(context,row); peakContexts=Math.max(peakContexts,contexts.size);
      await emit({kind:'CONTEXT_STARTED',contextTrack:row.track,contextKind});
      if (closing || signal?.aborted) { await closeContext(context); fail('MANUAL_CANCELLED'); }
      if (beforeContextUse) { await beforeContextUse(context); active(); }
      const page = await context.newPage(); active();
      await page.goto(frontendOrigin,{waitUntil:'networkidle'}); active();
      return {browser:b,context,page,contextTrack:row.track};
    })();
    reservation.promise=work; pendingCreations.add(reservation);
    work.finally(() => pendingCreations.delete(reservation)).catch(()=>{});
    return cancelled(() => work);
  };
  const performLogin = async (page, username, expectedRole, kind='initial-login', {accountSetCode='BLD-TEST'}={}) => {
    active(); const row=contexts.get(page.context()); assert(row,'MANUAL_CONTEXT_FOREIGN');
    const actor=actorFor({username,roleCode:expectedRole,accountSetCode});
    const waitMs=getLoginWaitMs?getLoginWaitMs():timeoutMs;
    assert(Number.isInteger(waitMs)&&waitMs>0&&waitMs<=timeoutMs,'MANUAL_LOGIN_WAIT_LIMIT');
    const waitStartedAt=Date.now(),waitDeadlineAt=waitStartedAt+waitMs;
    const responseObserver=page.waitForResponse(r => {
      const u=new URL(r.url()); return [apiOrigin,frontendOrigin].includes(u.origin) && u.pathname === '/api/system/login' && !u.search && r.request().method()==='POST';
    },{timeout:waitMs});
    responseObserver.catch(()=>{});
    const responsePending=cancelled(()=>responseObserver);responsePending.catch(()=>{});
    if(onLoginWaitReady){if(operator==='codex'){assert(agentLoginAttempts===0,'A105_ONE_LOGIN_REQUIRED');agentLoginAttempts++;}const submission=await onLoginWaitReady({page,username,expectedRole,accountSetCode,waitMs,waitStartedAt,waitDeadlineAt});if(operator==='codex')assert(submission?.operator==='codex'&&submission.method==='normal-ui-password'&&submission.submitted===true,'AGENT_UI_SUBMISSION_REQUIRED');}
    const response=await responsePending;
    assert(response.status()===200 && !(await cancelled(() => response.finished())), 'MANUAL_LOGIN_RESPONSE_INCOMPLETE');
    const s=await cancelled(() => session(page.context())); const identity=verify(s,actor,accountSetCode);
    row.identity=identity;
    const receipt={kind:operator==='codex'?'AGENT_UI_LOGIN':'MANUAL_LOGIN',operator,authenticationMethod:'normal-ui-password',receiptId:`${operator}-login-${++loginCount}`,contextTrack:row.track,contextKind:row.kind,loginKind:kind,status:200,bodyFinished:true,sessionIdentity:identity,...(actor.userId?{actorUserId:actor.userId,actorUserIdSource:'OWNER_SQL_PIN'}:{}),userIdVerifiedBySession:false};
    row.loginReceiptId=receipt.receiptId;
    await emit(receipt); return structuredClone(receipt);
  };
  const login = async (...args) => {try{return await performLogin(...args);}catch{retain('A105_LOGIN_FAILED');fail('A105_LOGIN_FAILED');}};
  const identity = async (page, selector) => {
    active(); const actor=actorFor(selector); const s=await cancelled(() => session(page.context()));
    return {...verify(s,actor,selector.accountSetCode??'BLD-TEST'),expectedRole:actor.roleCode};
  };
  const boundPage = async selector => {
    const actor=actorFor(selector);
    const {page}=await openUi({contextKind:selector.contextKind??'API'});
    // Adapter calls login explicitly for username selectors; role-only selector waits here.
    if (!selector.username) await login(page,actor.username,actor.roleCode,'initial-login',{accountSetCode:selector.accountSetCode??'BLD-TEST'});
    return page;
  };
  const request = async input => {
    const {sessionHandle,baseUrl,pathname}=input;
    if (baseUrl !== apiOrigin) fail('MANUAL_ENDPOINT_REFUSED');
    // Do endpoint/method checks before even reading options.body or invoking any body getter.
    const options=input.options??{};
    const descriptor=Object.getOwnPropertyDescriptor(options,'method');
    if (descriptor?.get || descriptor?.set) fail('MANUAL_OPTIONS_GETTER_REFUSED');
    const method=descriptor?.value??'GET'; const u=allowed(pathname,method);
    const record=handles.get(sessionHandle); assert(record,'MANUAL_HANDLE_FOREIGN');
    if(u.pathname==='/api/system/logout'&&logoutClaims.has(record.context))return logoutClaims.get(record.context);
    assert(contexts.has(record.context),'MANUAL_CONTEXT_FOREIGN');
    if (closing && !(u.pathname==='/api/system/logout')) fail('MANUAL_CANCELLED');
    if (signal?.aborted && !(u.pathname==='/api/system/logout')) fail('MANUAL_CANCELLED');
    const descriptors=Object.getOwnPropertyDescriptors(options);
    if (Object.values(descriptors).some(d=>d.get||d.set)) fail('MANUAL_OPTIONS_GETTER_REFUSED');
    const body=descriptors.body?.value; bodySafe(body);
    const operation=async()=>{
    const response=await record.context.request.fetch(u.href,{method,...(body===undefined?{}:{data:body}),timeout:options.timeoutMs??10000});
    if (u.pathname==='/api/system/session') {
      const s=await projectSessionResponse(response);verify(s,record.actor,record.accountSetCode);
      return {status:200,ok:true,text:JSON.stringify(s),bodyFinished:true};
    }
    let text,status,ok;
    try { status=response.status();ok=response.ok();text=await response.text(); }
    finally { assert(typeof response.dispose==='function','MANUAL_RESPONSE_DISPOSE_REQUIRED');await response.dispose(); }
    if (u.pathname==='/api/system/logout') {
      assert(status===200&&ok,'A105_LOGOUT_STATUS');
      await session(record.context,true);
      const row=contexts.get(record.context);
      await emit({kind:'API_LOGOUT',operator,contextTrack:row.track,status:200,bodyFinished:true,sessionStatus:200,authenticated:false});
      await closeContext(record.context);
    }
    return {status,ok,text,bodyFinished:true};
    };
    if(u.pathname!=='/api/system/logout')return operation();
    const pending=Promise.resolve().then(operation).catch(()=>{retain('A105_LOGOUT_FAILED');fail('A105_LOGOUT_FAILED');});
    logoutClaims.set(record.context,pending);return pending;
  };
  const performUiLogout = async page => {
    active(); assert(contexts.has(page.context()),'MANUAL_CONTEXT_FOREIGN');
    await cancelled(async () => {
      const waiting=page.waitForResponse(r=>{const u=new URL(r.url());return [apiOrigin,frontendOrigin].includes(u.origin)&&u.pathname==='/api/system/logout'&&!u.search&&r.request().method()==='POST';},{timeout:10000});
      waiting.catch(()=>{});
      // Existing App.vue uses details/summary session-account-menu.
      const button=page.getByTestId('session-logout');
      if (!(await button.isVisible({timeout:500}).catch(()=>false))) {
        const menu=page.getByTestId('session-account-menu');
        if (await menu.isVisible({timeout:1000}).catch(()=>false)) {
          const expanded=await menu.evaluate(node=>node.parentElement?.hasAttribute('open')??false);
          if (!expanded) await menu.click();
        } else await page.getByTestId('session-user-name').click();
      }
      await button.click(); const response=await waiting;
      assert(response.status()===200 && !(await response.finished()));
      await page.getByTestId('login-page').waitFor({state:'visible',timeout:10000});
      await session(page.context(),true);
    });
    // Deliberately preserve original page/context for the caller's product assertions.
    const row=contexts.get(page.context()); const receipt={kind:'UI_LOGOUT',contextTrack:row.track,status:200,authenticated:false,sessionStatus:200,pagePreserved:true,bodyFinished:true};await emit(receipt);return receipt;
  };
  const logoutUiPreservingPage = page => {
    if(logoutClaims.has(page.context()))return logoutClaims.get(page.context());
    const pending=Promise.resolve().then(()=>performUiLogout(page)).catch(()=>{retain('A105_LOGOUT_FAILED');fail('A105_LOGOUT_FAILED');});
    logoutClaims.set(page.context(),pending);return pending;
  };
  const closeContexts = () => {
    if (closePromise) return closePromise;
    closing=true; for (const cancel of waits) cancel();
    closePromise=(async()=>{
      const note=(phase)=>{cleanupErrors.push({phase,code:'MANUAL_CLOSE_FAILED'});retain('A105_BROWSER_CLOSE_FAILED');};
      for (const context of [...contexts.keys()]) { try {await closeContext(context);} catch {note('context');} }
      const work=[...pendingCreations].map(x=>x.promise); await Promise.allSettled(work);
      if (launchPromise) await launchPromise.catch(()=>{});
      for (const context of [...contexts.keys()]) { try {await closeContext(context);} catch {note('context');} }
      if (browser) {try {await browser.close();} catch {note('browser');}}
      const connected=!!browser?.isConnected();
      // Browser closure proves even contexts whose direct close failed have no live client.
      if (!connected) contexts.clear();
      const receipt={kind:'BROWSER_CLEANUP',resourcesRemaining:contexts.size+(connected?1:0),errors:structuredClone(cleanupErrors),contextsStarted:sequence,peakContexts,manualLoginCount:operator==='human'?loginCount:0,agentLoginCount:operator==='codex'?loginCount:0,agentLoginAttempts,passwordAutomation:agentLoginAttempts};
      await emit(receipt); return receipt;
    })(); return closePromise;
  };
  const opaqueOwnership = async (operation,input) => {
    if (operation==='bind-browser-session') {
      active(); assert(contexts.has(input.context),'MANUAL_CONTEXT_FOREIGN');
      const actor=actorFor({...input.actor,accountSetCode:input.accountSetCode??input.actor.accountSetCode}), row=contexts.get(input.context);
      assert(row.loginReceiptId,'OBSERVED_AUTHENTICATED_LOGIN_REQUIRED');
      const s=await cancelled(()=>session(input.context)); const verified=verify(s,actor,input.accountSetCode??input.actor.accountSetCode??'BLD-TEST');
      assert(JSON.stringify(verified)===JSON.stringify(row.identity),'MANUAL_SESSION_CHANGED');
      const handle=Object.freeze({}); handles.set(handle,{context:input.context,actor,accountSetCode:verified.accountSetCode,contextTrack:row.track,sessionIdentity:verified});return handle;
    }
    if (operation==='request-with-session'||operation==='cleanup.request-with-session') return request(input);
    if (operation==='cleanup.close-owned-browser-contexts') return closeContexts();
    fail('MANUAL_OPERATION_REFUSED');
  };
  const readPublicSession=async(context,{allowAnonymous=false}={})=>{
    active();const data=await cancelled(()=>session(context,allowAnonymous?'allow':false));
    if(data.authenticated)verify(data,actorFor({username:data.user.username,roleCode:data.user.roleCode,accountSetCode:data.tenant.code}),data.tenant.code);
    return {status:200,bodyFinished:true,data};
  };
  const appendOwnedRequestAllowance=async value=>{
    active();assert(approvedFutureScope===true && verifyOwnedRequestAllowance,'MANUAL_ALLOWANCE_SCOPE_REQUIRED');
    assert(value && typeof value.receiptId==='string' && value.receiptId && ['GET','POST','PUT','PATCH','DELETE'].includes(value.method));
    const u=canonical(value.path);assert(!u.search && !sensitive.test(u.pathname),'MANUAL_SENSITIVE_REQUEST_REFUSED');
    const pin=Object.freeze({method:value.method,path:u.pathname,receiptId:value.receiptId});
    assert(await verifyOwnedRequestAllowance(pin)===true,'MANUAL_COMPLETED_CREATE_RECEIPT_REQUIRED');active();
    allowances.push(pin);return pin;
  };
  // Observer only: the declared operator submits in this owned browser.
  // It deliberately never calls request.postData(), reads a password control,
  // clicks submit, or returns a sensitive response body.
  const observeHumanRequest = async (page, spec, {onArmed}={}) => {
    active(); assert(approvedFutureScope === true, 'MANUAL_OBSERVER_SCOPE_REQUIRED');
    const row = contexts.get(page.context()); assert(row, 'MANUAL_CONTEXT_FOREIGN');
    const fields = Object.getOwnPropertyDescriptors(spec);
    assert(Object.keys(fields).every(k => ['id','path','method','status','anonymous','publicVoidStatus'].includes(k))
      && Object.values(fields).every(d => 'value' in d), 'MANUAL_PUBLIC_OBSERVER_SPEC_REQUIRED');
    const u = canonical(spec.path); assert(!u.search, 'MANUAL_OBSERVER_QUERY_REFUSED');
    assert(typeof spec.id === 'string' && /^[a-z0-9-]+$/.test(spec.id), 'MANUAL_OBSERVER_ID_REQUIRED');
    const permitted = (u.pathname === '/api/system/login' && spec.method === 'POST' && spec.status === 401 && spec.anonymous === true)
      || (u.pathname === '/api/system/password' && spec.method === 'PUT' && [200,400].includes(spec.status))
      || (/^\/api\/system\/managed-users\/[A-Za-z0-9_.-]+\/password$/.test(u.pathname) && spec.method === 'PUT' && spec.status === 403)
      || (/^\/api\/document-lifecycle\/salesOrder\/[A-Za-z0-9_.-]+\/void$/.test(u.pathname) && spec.method === 'POST' && [200,401,409].includes(spec.status));
    assert(permitted, 'MANUAL_EXACT_SENSITIVE_OBSERVER_REFUSED');
    if (spec.anonymous) await cancelled(() => session(page.context(), true));
    else { assert(row.loginReceiptId, 'OBSERVED_AUTHENTICATED_LOGIN_REQUIRED'); const s = await cancelled(() => session(page.context())); assert.equal(s.user.username,row.identity.username); assert.equal(s.user.roleCode,row.identity.roleCode);assert.equal(s.tenant.id,row.identity.accountSetId);assert.equal(s.tenant.code,row.identity.accountSetCode); }
    const pending = cancelled(() => {const waiting=page.waitForResponse(r => { const actual = new URL(r.url());
      return [apiOrigin,frontendOrigin].includes(actual.origin) && actual.pathname === u.pathname && !actual.search && r.request().method() === spec.method;
    }, {timeout:timeoutMs}); onArmed?.(); return waiting;});
    const response=await pending;
    assert(response.status() === spec.status && !(await cancelled(() => response.finished())), 'MANUAL_EXACT_RESPONSE_REQUIRED');
    const receipt = {kind:operator==='codex'?'AGENT_ORIGINAL_REQUEST':'MANUAL_ORIGINAL_REQUEST',operator,assertionId:spec.id,contextTrack:row.track,path:u.pathname,method:spec.method,status:response.status(),bodyFinished:true,executed:true};
    if (spec.publicVoidStatus) { assert(spec.status===200 && u.pathname.endsWith('/void')); const body=await response.json(); assert.equal(body.status,'VOID'); receipt.data={status:body.status}; }
    await emit(receipt); return Object.freeze(receipt);
  };
  return Object.freeze({closePageContext:page=>closeContext(page.context()),observeHumanRequest,appendOwnedRequestAllowance,readPublicSession,boundPage,login,identity,opaqueOwnership,openUi,logoutUiPreservingPage,closeContexts,publicReceipts:()=>structuredClone(receipts),coverage:()=>({passwordAutomation:agentLoginAttempts,manualLoginCount:operator==='human'?loginCount:0,agentLoginCount:operator==='codex'?loginCount:0,agentLoginAttempts,contextsStarted:sequence,peakContexts}),closePromise:()=>closePromise});
}
