import * as fs from 'node:fs/promises';
import {constants} from 'node:fs';
import {inspectLoginDom, publicDomDiagnostic} from './login-dom-contract.mjs';

const SOURCE_RUN = 'f1454aea9d484aeea2479ac98adc1052';
const ATTEMPT = 'b7dbd0adb3f7437d8449d056d3791432';
const RUN_DIRECTORY = `/private/tmp/a224-a119_ui-recovery-${ATTEMPT}`;
const CREDENTIAL_DIRECTORY = `/private/tmp/a224-a119_ui-${SOURCE_RUN}`;
const ACTOR_IDS = Object.freeze({normal:'0f71c70d-ed18-4c16-a267-6b17feecdf30',fault:'210689be-6a0f-4e7a-89e6-5638679c6cdc'});
const ORIGIN = 'http://127.0.0.1:15277';
const BASE_TENANT = '00000000-0000-0000-0000-000000000001';
const caseClaims = new Map();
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
const actorView = (actor, label, runId) => {
  check(plain(actor) && UUID.test(actor.userId) && actor.userId === ACTOR_IDS[label] && actor.username === `r_a119_${label}_${runId}`
    && actor.roleCode === 'ADMIN' && actor.generation === 0 && actor.accountSetId === BASE_TENANT
    && actor.accountSetCode === 'BLD-TEST', 'AGENT_LOGIN_CASE_ACTOR');
  return Object.fromEntries(['userId','username','roleCode','generation','accountSetId','accountSetCode'].map(k => [k, actor[k]]));
};
function pinnedPlan(plan, caseLabel) {
  check(plain(plan) && plan.task === 'A119_UI' && plan.runId === SOURCE_RUN && plan.sourceRunId === SOURCE_RUN && plan.attemptId === ATTEMPT
    && plan.resourceMode === 'RETAINED_OWNED_PRELOGIN_SUBSTRATE'
    && ['normal','fault'].includes(caseLabel), 'AGENT_LOGIN_SCOPE');
  const a = plan.agentAuthorization;
  check(keys(a, ['operator','normalUiLogin','originalForms','task','runId','maxLogins'])
    && a.operator === 'codex' && a.normalUiLogin === true && a.originalForms === true
    && a.task === plan.task && a.runId === plan.runId && a.maxLogins === 2, 'AGENT_LOGIN_AUTHORIZATION');
  check(plan.approvedDriver === true && plain(plan.admission) && plan.admission.approved === true, 'AGENT_LOGIN_ADMISSION');
  check(plain(plan.ports) && plan.ports.frontend === 15277 && plan.ports.backend === 18277
    && plan.ports.pg === 54277 && plan.ports.redis === 63277 && plain(plan.scope)
    && plan.scope.frontendOrigin === ORIGIN && plan.scope.apiOrigin === 'http://127.0.0.1:18277', 'AGENT_LOGIN_ORIGIN');
  check(plan.runDir === RUN_DIRECTORY && plan.owner === `a224-a119_ui-${SOURCE_RUN}` && plan.resourceOwner === plan.owner && plain(plan.pg)
    && plan.pg.database === 'jdy_erp' && plan.pg.user === 'jdy'
    && plan.loginCredentialFile === `${CREDENTIAL_DIRECTORY}/private/login-credentials.json`, 'AGENT_LOGIN_RUN_BINDING');
  check(keys(plan.caseActors, ['normal','fault']) && keys(plan.initialActors, ['normal','fault']), 'AGENT_LOGIN_CASES');
  const actors = Object.fromEntries(['normal','fault'].map(label => [label, actorView(plan.caseActors[label], label, plan.runId)]));
  check(actors.normal.userId !== actors.fault.userId
    && ['normal','fault'].every(label => JSON.stringify(actors[label]) === JSON.stringify(actorView(plan.initialActors[label], label, plan.runId))), 'AGENT_LOGIN_ACTOR_BINDING');
  check(keys(plan.outcome, ['sqlUnknown','sqlPending','httpUnknown','httpPending','clientUnknown','receiptUnknown','retainRequired'])
    && ['sqlUnknown','sqlPending','httpUnknown','clientUnknown','receiptUnknown','retainRequired'].every(k => typeof plan.outcome[k] === 'boolean')
    && Number.isInteger(plan.outcome.httpPending) && plan.outcome.httpPending >= 0, 'AGENT_LOGIN_OUTCOME_REQUIRED');
  // No private environment, hash, credential object, or whole plan is serialized.
  return JSON.stringify({task:plan.task,runId:plan.runId,attemptId:plan.attemptId,runDir:plan.runDir,caseLabel,
    authorization:a,actors,origin:ORIGIN,credentialPath:plan.loginCredentialFile,database:plan.pg.database});
}

/** One original-form submission per owned A119 case. Runtime proves authentication. */
export function createOwnedAgentLogin({plan, caseLabel, nativeOwner, signal, beforeLogin, onPublicReceipt = async () => {}, fsIO = fs, timeoutMs = 30000}) {
  let pin, claims, actor;
  try {
    pin = pinnedPlan(plan, caseLabel);
    actor = Object.freeze(actorView(plan.caseActors[caseLabel], caseLabel, plan.runId));
    check(typeof nativeOwner?.assertCaseActorReady === 'function' && typeof beforeLogin === 'function', 'AGENT_LOGIN_OWNER_REQUIRED');
    check(typeof onPublicReceipt === 'function', 'AGENT_LOGIN_RECEIPT_REQUIRED');
    check(typeof process.getuid === 'function' && Number.isInteger(timeoutMs) && timeoutMs > 0 && timeoutMs <= 600000 && Number.isInteger(constants.O_NOFOLLOW) && Number.isInteger(constants.O_DIRECTORY), 'AGENT_LOGIN_PLATFORM_OR_TIMEOUT');
    claims = caseClaims.get(plan.runId) ?? {normal:null,fault:null};
    check(claims[caseLabel] === null && (caseLabel === 'normal' ? claims.fault === null : claims.normal === 'submitted'), 'AGENT_LOGIN_CASE_SINGLE_ATTEMPT');
    claims[caseLabel] = 'reserved'; caseClaims.set(plan.runId, claims);
  } catch (e) { throw safeError(e); }
  let attempted = false;
  return async function onLoginWaitReady(input) {
    let buffer, password = '', credentialText = '', credentials = null, timer, abortListener, cancelled = false;
    let deadline, binding, page;
    let domPhase = 'NOT_STARTED', diagnostic = null, receiptFailed = false;
    const wipe = () => { password = ''; credentialText = ''; credentials = null; buffer?.fill(0); };
    const emitDom = async (status, code = null) => {
      const row = Object.freeze({kind:'AGENT_UI_DOM_CHECK', caseLabel, phase:domPhase, status, code, diagnostic});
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
      check(pinnedPlan(plan, caseLabel) === pin, 'AGENT_LOGIN_PLAN_CHANGED');
      check(!plan.outcome.retainRequired && !plan.outcome.sqlUnknown && !plan.outcome.sqlPending
        && !plan.outcome.httpUnknown && plan.outcome.httpPending === 0 && !plan.outcome.clientUnknown
        && !plan.outcome.receiptUnknown, 'AGENT_LOGIN_RETAIN_REQUIRED');
      check(input.page === page && JSON.stringify([input.username, input.expectedRole, input.accountSetCode, input.waitMs, input.waitStartedAt, input.waitDeadlineAt]) === binding, 'AGENT_LOGIN_ARGUMENT_CHANGED');
      check(page.url() === `${ORIGIN}/`, 'AGENT_LOGIN_PAGE_ORIGIN');
    };
    const step = async fn => { active(); const result = await fn(); active(); return result; };
    const remaining = () => { active(); return Math.max(1, deadline - Date.now()); };
    try {
      check(!attempted, 'AGENT_LOGIN_SINGLE_ATTEMPT');
      attempted = true;
      check(input && Object.values(Object.getOwnPropertyDescriptors(input)).every(d => !d.get && !d.set), 'AGENT_LOGIN_ARGUMENTS');
      page = input.page;
      check(page && typeof page.url === 'function' && typeof page.evaluate === 'function' && typeof page.getByTestId === 'function', 'AGENT_LOGIN_PAGE_REQUIRED');
      check(input.username === actor.username && input.expectedRole === 'ADMIN' && input.accountSetCode === 'BLD-TEST', 'AGENT_LOGIN_ACTOR');
      const now = Date.now();
      check(Number.isInteger(input.waitMs) && input.waitMs > 0 && input.waitMs <= 600000 && Number.isInteger(input.waitStartedAt) && input.waitStartedAt <= now && input.waitDeadlineAt === input.waitStartedAt + input.waitMs, 'AGENT_LOGIN_WAIT_BINDING');
      deadline = Math.min(input.waitDeadlineAt, now + timeoutMs);
      binding = JSON.stringify([input.username, input.expectedRole, input.accountSetCode, input.waitMs, input.waitStartedAt, input.waitDeadlineAt]);
      active();
      const work = (async () => {
        const directories = [];
        let file;
        try {
          const owner = async () => {
            await step(() => beforeLogin());
            const owned = await step(() => nativeOwner.assertCaseActorReady(caseLabel));
            check(keys(owned, ['task','runId','caseLabel',...Object.keys(actor)]) && owned.task === 'A119_UI'
              && owned.runId === plan.runId && owned.caseLabel === caseLabel
              && Object.keys(actor).every(k => owned[k] === actor[k]), 'AGENT_LOGIN_CASE_IDENTITY');
            return owned.userId;
          };
          const actorId = await owner();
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
          for (const path of [runDir, CREDENTIAL_DIRECTORY, `${CREDENTIAL_DIRECTORY}/private`]) {
            const initial = await step(() => fsIO.lstat(path)); privateDirectory(initial);
            check(await step(() => fsIO.realpath(path)) === path, 'AGENT_LOGIN_DIRECTORY_REALPATH');
            // Save late-open handles before checking cancellation, for finally.
            active(); const handle = await fsIO.open(path, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
            directories.push({path,initial,handle}); active();
            const opened = await step(() => handle.stat()); privateDirectory(opened);
            check(sameDirectory(initial, opened), 'AGENT_LOGIN_DIRECTORY_CHANGED');
          }
          const initial = await step(() => fsIO.lstat(credentialPath)); privateFile(initial);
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
          try { credentials = JSON.parse(credentialText); } catch { throw failure('AGENT_LOGIN_CREDENTIAL_FORMAT'); }
          check(keys(credentials, ['accountSet','actors']) && credentials.accountSet === 'BLD-TEST'
            && Array.isArray(credentials.actors) && credentials.actors.length === 2, 'AGENT_LOGIN_CREDENTIAL_FORMAT');
          for (const [index, label] of ['normal','fault'].entries()) {
            const item = credentials.actors[index];
            check(keys(item, ['role','username','initialPassword']) && item.role === label
              && item.username === `r_a119_${label}_${plan.runId}` && typeof item.initialPassword === 'string'
              && /^[A-Za-z0-9_-]{32}$/.test(item.initialPassword), 'AGENT_LOGIN_CREDENTIAL_FORMAT');
          }
          // The exact producer round trip rejects duplicate keys and noncanonical
          // encodings without exposing JSON/parser text in any error receipt.
          check(JSON.stringify(credentials, null, 2) + '\n' === credentialText, 'AGENT_LOGIN_CREDENTIAL_FORMAT');
          password = credentials.actors[caseLabel === 'normal' ? 0 : 1].initialPassword;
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
          claims[caseLabel] = 'submitted';
          return Object.freeze({operator:'codex', method:'normal-ui-password', submitted:true, attempt:1, authenticationVerified:false,caseLabel});
        } finally {
          wipe();
          if (file) await file.close().catch(() => {});
          for (const item of directories) if (!item.closed) await item.handle.close().catch(() => {});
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
      claims[caseLabel] = 'failed';
      plan.outcome.clientUnknown = true; plan.outcome.retainRequired = true;
      const error = safeError(e);
      try { if (!receiptFailed) await emitDom('refused', error.code); }
      finally { if (receiptFailed) plan.outcome.receiptUnknown = true; }
      throw error;
    }
    finally { clearTimeout(timer); signal?.removeEventListener('abort', abortListener); wipe(); }
  };
}
