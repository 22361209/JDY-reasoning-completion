import * as fs from 'node:fs/promises';
import {constants} from 'node:fs';
import {inspectLoginDom, publicDomDiagnostic} from './login-dom-contract.mjs';

const RUN = '03bda800209b';
const ORIGIN = 'http://127.0.0.1:15270';
const BASE_TENANT = '00000000-0000-0000-0000-000000000001';
const ROLES = Object.freeze(['ADMIN','WAREHOUSE','FINANCE']);
export const A135_LOGIN_LANES = Object.freeze(['ADMIN_API','WAREHOUSE_API','FINANCE_API','WAREHOUSE_UI']);
const laneClaims = new WeakMap();
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const ownErrors = new WeakSet();
const failure = code => { const e = Object.assign(new Error(code), {code}); ownErrors.add(e); return e; };
const check = (value, code) => { if (!value) throw failure(code); };
const safeError = e => ownErrors.has(e) ? e : failure('AGENT_LOGIN_OPERATION_FAILED');
const sameFile = (a, b) => ['dev', 'ino', 'uid', 'gid', 'mode', 'nlink', 'size', 'mtimeMs', 'ctimeMs'].every(k => a[k] === b[k]);
const sameDirectory = (a, b) => ['dev', 'ino', 'uid', 'gid', 'mode'].every(k => a[k] === b[k]);

const plain = value => value && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value))
  && Object.values(Object.getOwnPropertyDescriptors(value)).every(d => !d.get && !d.set);
const keys = (value, expected) => plain(value) && Object.keys(value).sort().join(',') === [...expected].sort().join(',');
const actorView = (actor, role, requireId) => {
  check(plain(actor) && actor.username === `a135_${RUN}_${role.toLowerCase()}` && actor.roleCode === role
    && actor.expectedRole === role && actor.accountSetId === BASE_TENANT && actor.accountSetCode === 'BLD-TEST', 'AGENT_LOGIN_ACTOR_BINDING');
  if(requireId)check(UUID.test(actor.userId),'AGENT_LOGIN_ACTOR_UUID');
  return {username:actor.username,roleCode:role,expectedRole:role,accountSetId:BASE_TENANT,accountSetCode:'BLD-TEST',...(requireId?{userId:actor.userId}:{})};
};
export function assertA135OperatorPlan(plan, requireIds=false) {
  check(plain(plan) && plan.task==='A135_AGENT_COMPANION' && plan.runId===RUN && plan.owner===`a135-agent-${RUN}` && plan.operator==='codex','AGENT_LOGIN_SCOPE');
  const a=plan.admission;
  check(plain(a) && a.source==='A135_AGENT_COMPANION' && a.approved===true && plan.approvedDriver===true && typeof a.futureApprovalId==='string' && a.futureApprovalId.length>0
    && a.operator==='codex' && a.normalUiPassword===true && a.agentLoginCount===4 && a.humanLoginCount===0 && a.userCount===3 && a.approvedUserLimit===3 && a.backendCount===1 && a.screenshotCount===2,'AGENT_LOGIN_AUTHORIZATION');
  check(keys(plan.ports,['frontend','backend','pg','redis']) && plan.ports.frontend===15270 && plan.ports.backend===18270 && plan.ports.pg===54270 && plan.ports.redis===63270
    && plan.frontendOrigin===ORIGIN && plan.apiOrigin==='http://127.0.0.1:18270','AGENT_LOGIN_ORIGIN');
  check(plan.runDir===`/private/tmp/a135-agent-${RUN}` && plan.privateRoot===plan.runDir+'-credentials' && plan.loginCredentialFile===plan.privateRoot+'/login-credentials.txt','AGENT_LOGIN_RUN_BINDING');
  check(keys(plan.actors,ROLES),'AGENT_LOGIN_ACTORS');
  const actors=ROLES.map(role=>actorView(plan.actors[role],role,requireIds));
  if(requireIds)check(new Set(actors.map(x=>x.userId)).size===3,'AGENT_LOGIN_ACTOR_UUID');
  check(Object.isFrozen(plan.a135Control) && keys(plan.a135Control,['signal','assertActive','markRetain','mustRetain']) && ['assertActive','markRetain','mustRetain'].every(k=>typeof plan.a135Control[k]==='function') && typeof plan.a135Control.signal?.addEventListener==='function','AGENT_LOGIN_CONTROL');
  return JSON.stringify({task:plan.task,runId:RUN,owner:plan.owner,operator:plan.operator,admission:{source:a.source,approved:a.approved,futureApprovalId:a.futureApprovalId,operator:a.operator,normalUiPassword:a.normalUiPassword,agentLoginCount:a.agentLoginCount,humanLoginCount:a.humanLoginCount,userCount:a.userCount,approvedUserLimit:a.approvedUserLimit,backendCount:a.backendCount,screenshotCount:a.screenshotCount},runDir:plan.runDir,privateRoot:plan.privateRoot,credentialPath:plan.loginCredentialFile,origins:[plan.frontendOrigin,plan.apiOrigin],ports:plan.ports,actors});
}

/** Four ordered original-form submissions; UUIDs are bound only after actor COMMIT/readback. */
export function createOwnedAgentLogin({plan,signal,beforeLogin,onPublicReceipt=async()=>{},fsIO=fs,timeoutMs=60000}) {
  let basePin,claims;
  const control=plan?.a135Control;
  try {
    basePin=assertA135OperatorPlan(plan);
    check(typeof beforeLogin==='function'&&typeof onPublicReceipt==='function','AGENT_LOGIN_OWNER_REQUIRED');
    check(typeof process.getuid==='function'&&Number.isInteger(timeoutMs)&&timeoutMs>0&&timeoutMs<=60000&&Number.isInteger(constants.O_NOFOLLOW)&&Number.isInteger(constants.O_DIRECTORY),'AGENT_LOGIN_PLATFORM_OR_TIMEOUT');
    check(!laneClaims.has(plan),'AGENT_LOGIN_SINGLE_PROVIDER');
    claims={next:0,failed:false,actorPin:null,file:null};laneClaims.set(plan,claims);
  }catch(e){throw safeError(e);}
  return async function onLoginWaitReady(input) {
    let buffer, password = '', credentialText = '', credentials = null, timer, abortListener, cancelled = false;
    let deadline, binding, page, lane=A135_LOGIN_LANES[Math.min(claims.next,3)], actor, actorPin;
    let domPhase = 'NOT_STARTED', diagnostic = null, receiptFailed = false;
    const wipe = () => { password = ''; credentialText = ''; credentials = null; buffer?.fill(0); };
    const emitDom = async (status, code = null) => {
      const row = Object.freeze({kind:'AGENT_UI_DOM_CHECK', lane, phase:domPhase, status, code, diagnostic});
      let receiptTimer;
      try {
        await Promise.race([
          Promise.resolve().then(() => onPublicReceipt(row)),
          new Promise((_, reject) => { receiptTimer = setTimeout(() => reject(failure('AGENT_LOGIN_RECEIPT_FAILED')), 1000); })
        ]);
      }
      catch { receiptFailed = true; throw failure('AGENT_LOGIN_RECEIPT_FAILED'); }
      finally { clearTimeout(receiptTimer); }
    };
    const active = () => {
      check(!cancelled && !signal?.aborted, 'AGENT_LOGIN_CANCELLED');
      check(Date.now() < deadline, 'AGENT_LOGIN_TIMEOUT');
      check(plan.a135Control===control && assertA135OperatorPlan(plan)===basePin && assertA135OperatorPlan(plan,true)===actorPin, 'AGENT_LOGIN_PLAN_CHANGED');
      control.assertActive();check(!control.mustRetain(),'AGENT_LOGIN_RETAIN_REQUIRED');
      check(input.page === page && JSON.stringify([input.username, input.expectedRole, input.accountSetCode, input.lane, input.waitMs, input.waitStartedAt, input.waitDeadlineAt]) === binding, 'AGENT_LOGIN_ARGUMENT_CHANGED');
      check(page.url() === `${ORIGIN}/`, 'AGENT_LOGIN_PAGE_ORIGIN');
    };
    const step = async fn => { active(); const result = await fn(); active(); return result; };
    const remaining = () => { active(); return Math.max(1, deadline - Date.now()); };
    try {
      check(!claims.failed&&claims.next<4,'AGENT_LOGIN_SINGLE_ATTEMPT');
      lane=A135_LOGIN_LANES[claims.next];claims.failed=true;
      check(input && Object.values(Object.getOwnPropertyDescriptors(input)).every(d => !d.get && !d.set), 'AGENT_LOGIN_ARGUMENTS');
      check(input?.lane===lane,'AGENT_LOGIN_LANE_ORDER');
      check(assertA135OperatorPlan(plan)===basePin,'AGENT_LOGIN_PLAN_CHANGED');
      actorPin=assertA135OperatorPlan(plan,true);
      if(claims.actorPin!==null)check(claims.actorPin===actorPin,'AGENT_LOGIN_ACTOR_CHANGED');
      claims.actorPin=actorPin;actor=actorView(plan.actors[ROLES[Math.min(claims.next,2)]],ROLES[Math.min(claims.next,2)],true);
      if(lane==='WAREHOUSE_UI')actor=actorView(plan.actors.WAREHOUSE,'WAREHOUSE',true);
      check(input && Object.values(Object.getOwnPropertyDescriptors(input)).every(d => !d.get && !d.set), 'AGENT_LOGIN_ARGUMENTS');
      page = input.page;
      check(page && typeof page.url === 'function' && typeof page.evaluate === 'function' && typeof page.getByTestId === 'function', 'AGENT_LOGIN_PAGE_REQUIRED');
      check(input.username === actor.username && input.expectedRole === actor.roleCode && input.accountSetCode === 'BLD-TEST', 'AGENT_LOGIN_ACTOR');
      const now = Date.now();
      check(Number.isInteger(input.waitMs) && input.waitMs > 0 && input.waitMs <= 600000 && Number.isInteger(input.waitStartedAt) && input.waitStartedAt <= now && input.waitDeadlineAt === input.waitStartedAt + input.waitMs, 'AGENT_LOGIN_WAIT_BINDING');
      deadline = Math.min(input.waitDeadlineAt, now + timeoutMs);
      binding = JSON.stringify([input.username, input.expectedRole, input.accountSetCode, input.lane, input.waitMs, input.waitStartedAt, input.waitDeadlineAt]);
      active();
      const work = (async () => {
        const directories = [];
        let file;
        try {
          const owner = async () => {
            await step(() => beforeLogin());
            check(assertA135OperatorPlan(plan,true)===actorPin,'AGENT_LOGIN_ACTOR_CHANGED');
            return actor.userId;
          };
          const actorId=await owner();
          const controls = Object.fromEntries(['username', 'password', 'account-set', 'remember', 'submit'].map(name => [name, page.getByTestId(`login-${name}`)]));
          const dom = async (phase, expectedBound, waitForReady = false) => {
            domPhase = phase; diagnostic = null;
            do {
              const raw = await step(() => page.evaluate(inspectLoginDom, {username:actor.username, accountSetCode:'BLD-TEST', expectedBound}));
              diagnostic = publicDomDiagnostic(raw);
              check(diagnostic, 'AGENT_LOGIN_DOM_DIAGNOSTIC');
              if (diagnostic.reason === 'READY') { await step(() => emitDom('ready')); return; }
              check(waitForReady, 'AGENT_LOGIN_DOM_BINDING');
              await step(() => new Promise(resolve => setTimeout(resolve, Math.min(50, remaining()))));
            } while (true);
          };
          await dom('INITIAL_READY', false, true);
          await step(() => controls.remember.uncheck({timeout:remaining()}));
          await step(() => controls.username.fill(actor.username, {timeout:remaining()}));
          await step(() => controls['account-set'].selectOption('BLD-TEST', {timeout:remaining()}));
          await dom('AFTER_BINDING', true);
          check(await owner() === actorId, 'AGENT_LOGIN_CASE_CHANGED');

          const uid = process.getuid(), runDir = plan.runDir, credentialPath = plan.loginCredentialFile;
          const privateDirectory = st => check(st.isDirectory() && !st.isSymbolicLink() && st.uid === uid && (st.mode & 0o7777) === 0o700, 'AGENT_LOGIN_PRIVATE_DIRECTORY');
          const privateFile = st => check(st.isFile() && !st.isSymbolicLink() && st.uid === uid && (st.mode & 0o7777) === 0o600 && st.nlink === 1 && Number.isInteger(st.size) && st.size > 0 && st.size <= 2048, 'AGENT_LOGIN_PRIVATE_FILE');
          for (const path of [runDir, plan.privateRoot]) {
            const initial = await step(() => fsIO.lstat(path)); privateDirectory(initial);
            check(await step(() => fsIO.realpath(path)) === path, 'AGENT_LOGIN_DIRECTORY_REALPATH');
            // Save late-open handles before checking cancellation, for finally.
            active(); const handle = await fsIO.open(path, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
            directories.push({path,initial,handle}); active();
            const opened = await step(() => handle.stat()); privateDirectory(opened);
            check(sameDirectory(initial, opened), 'AGENT_LOGIN_DIRECTORY_CHANGED');
          }
          const initial = await step(() => fsIO.lstat(credentialPath)); privateFile(initial);
          if(claims.file)check(sameFile(claims.file,initial),'AGENT_LOGIN_CREDENTIAL_CHANGED');
          check(await step(() => fsIO.realpath(credentialPath)) === credentialPath, 'AGENT_LOGIN_FILE_REALPATH');
          active(); file = await fsIO.open(credentialPath, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK); active();
          const opened = await step(() => file.stat()); privateFile(opened);
          check(sameFile(initial, opened), 'AGENT_LOGIN_FILE_CHANGED');
          buffer = Buffer.alloc(2049);
          const read = await step(() => file.read(buffer, 0, 2049, 0));
          check(read.bytesRead === initial.size && read.bytesRead <= 2048, 'AGENT_LOGIN_FILE_SIZE_CHANGED');
          const final = await step(() => file.stat()); privateFile(final);
          const finalPath = await step(() => fsIO.lstat(credentialPath)); privateFile(finalPath);
          check(sameFile(initial, final) && sameFile(initial, finalPath), 'AGENT_LOGIN_FILE_CHANGED');
          for (const item of directories) {
            const finalPath = await step(() => fsIO.lstat(item.path)); privateDirectory(finalPath);
            const finalHandle = await step(() => item.handle.stat()); privateDirectory(finalHandle);
            check(sameDirectory(item.initial, finalPath) && sameDirectory(item.initial, finalHandle)
              && await step(() => fsIO.realpath(item.path)) === item.path, 'AGENT_LOGIN_DIRECTORY_CHANGED');
          }
          check(await step(() => fsIO.realpath(credentialPath)) === credentialPath, 'AGENT_LOGIN_FILE_REALPATH');
          credentialText = buffer.toString('utf8', 0, read.bytesRead);
          const header='A135 Codex normal-UI isolated test; account set BLD-TEST\n\n';
          check(credentialText.startsWith(header),'AGENT_LOGIN_CREDENTIAL_FORMAT');
          credentials=credentialText.slice(header.length).split('\n\n');
          check(credentials.length===3,'AGENT_LOGIN_CREDENTIAL_FORMAT');
          let canonical=header;
          for(const [index,role] of ROLES.entries()){
            const expectedPrefix=`${role}\nUsername: ${plan.actors[role].username}\nInitial password: `;
            const block=credentials[index];
            check(block.startsWith(expectedPrefix),'AGENT_LOGIN_CREDENTIAL_FORMAT');
            let value=block.slice(expectedPrefix.length);
            if(index===2){check(value.endsWith('\n'),'AGENT_LOGIN_CREDENTIAL_FORMAT');value=value.slice(0,-1);}
            check(/^[A-Za-z0-9_-]{32}$/.test(value),'AGENT_LOGIN_CREDENTIAL_FORMAT');
            canonical+=expectedPrefix+value+(index===2?'\n':'\n\n');
            if(role===actor.roleCode)password=value;
            value='';
          }
          check(canonical===credentialText&&password.length===32,'AGENT_LOGIN_CREDENTIAL_FORMAT');canonical='';
          claims.file=initial;
          credentialText = ''; credentials = null;
          await file.close(); file = null;
          for (const item of directories) { await item.handle.close(); item.closed = true; }
          await dom('BEFORE_PASSWORD_FILL', true);
          await step(() => controls.password.fill(password, {timeout:remaining()}));
          wipe();
          await dom('AFTER_PASSWORD_FILL', true);
          check(await owner() === actorId, 'AGENT_LOGIN_CASE_CHANGED');
          await dom('BEFORE_SUBMIT', true);
          // Exactly one normal button click. No retry even if its outcome is unknown.
          await step(() => controls.submit.click({timeout:remaining(), noWaitAfter:true}));
          claims.next++;claims.failed=false;
          return Object.freeze({operator:'codex', method:'normal-ui-password', submitted:true, attempt:1, authenticationVerified:false,lane});
        } finally {
          wipe();
          if (file) await file.close().catch(() => control.markRetain('A135_PRIVATE_CLOSE_FAILED'));
          for (const item of directories) if (!item.closed) await item.handle.close().catch(() => control.markRetain('A135_PRIVATE_CLOSE_FAILED'));
        }
      })();
      const stop = new Promise((_, reject) => {
        timer = setTimeout(() => { cancelled = true; reject(failure('AGENT_LOGIN_TIMEOUT')); }, remaining());
        abortListener = () => { cancelled = true; reject(failure('AGENT_LOGIN_CANCELLED')); };
        signal?.addEventListener('abort', abortListener, {once:true});
        if (signal?.aborted) abortListener();
      });
      return await Promise.race([work, stop]);
    } catch (e) {
      cancelled = true; wipe();
      claims.failed=true;control.markRetain('A135_AGENT_LOGIN_FAILED');
      const error = safeError(e);
      try { if (!receiptFailed) await emitDom('refused', error.code); }
      finally { if (receiptFailed) control.markRetain('A135_RECEIPT_FAILED'); }
      throw error;
    }
    finally { clearTimeout(timer); signal?.removeEventListener('abort', abortListener); wipe(); }
  };
}
