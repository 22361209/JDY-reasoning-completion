import * as fs from 'node:fs/promises';
import {constants} from 'node:fs';

const ORIGIN = 'http://127.0.0.1:15280';
const GRANT = 'user_authorized_20261018_codex_normal_ui_login';
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const ownErrors = new WeakSet();
const failure = code => { const e = Object.assign(new Error(code), {code}); ownErrors.add(e); return e; };
const check = (value, code) => { if (!value) throw failure(code); };
const safeError = e => ownErrors.has(e) ? e : failure('AGENT_LOGIN_OPERATION_FAILED');
const sameFile = (a, b) => ['dev', 'ino', 'uid', 'gid', 'mode', 'nlink', 'size', 'mtimeMs', 'ctimeMs'].every(k => a[k] === b[k]);
const sameDirectory = (a, b) => ['dev', 'ino', 'uid', 'gid', 'mode'].every(k => a[k] === b[k]);

function pinnedPlan(plan) {
  const a = plan?.authorization, s = plan?.manualScope, c = plan?.manualAdminBootstrap;
  check(plan?.task === 'A143' && plan.mode === 'current_tenant_only' && /^[a-f0-9]{12}$/.test(plan.runId), 'AGENT_LOGIN_SCOPE');
  check(a?.ready === true && a.operator === 'codex' && a.normalUiPassword === true && a.userGrant === GRANT, 'AGENT_LOGIN_AUTHORIZATION');
  const o = plan.operatorScope;
  check(o && Object.keys(o).sort().join(',') === 'normalUiPassword,operator,userGrant' && o.operator === 'codex' && o.normalUiPassword === true && o.userGrant === GRANT, 'AGENT_LOGIN_OPERATOR_SCOPE');
  check(plan.budget?.agentLogins === 1 && plan.ports?.frontend === 15280 && plan.frontend?.origin === ORIGIN, 'AGENT_LOGIN_BUDGET_OR_ORIGIN');
  check(plan.runDir === `/private/tmp/a143-${plan.runId}` && Array.isArray(plan.databases) && plan.databases.length === 1 && plan.databases[0] === `jdy_a143_current_${plan.runId}`, 'AGENT_LOGIN_RUN_BINDING');
  check(s?.task === 'A143' && s.tenantCode === `A143-MIG-${plan.runId.toUpperCase()}` && UUID.test(s.tenantId), 'AGENT_LOGIN_TENANT');
  check(c?.kind === 'initialize-existing-seed-admin-once' && c.username === 'admin' && c.database === plan.databases[0] && c.algorithm === 'pbkdf2-sha256-v1' && c.credentialPath === `${plan.runDir}/manual-admin.txt`, 'AGENT_LOGIN_CREDENTIAL_BINDING');
  // Only public binding data is retained; the full plan may contain private environment data.
  return JSON.stringify({runId:plan.runId, runDir:plan.runDir, authorization:a, operatorScope:o, budget:plan.budget.agentLogins,
    frontend:plan.frontend.origin, port:plan.ports.frontend, tenant:s, credential:c, database:plan.databases[0]});
}

/** One normal UI submission for the admitted, owned A143 seed admin. Authentication remains the runtime's responsibility. */
export function createOwnedAgentLogin({plan, nativeOwner, signal, beforeLogin, fsIO = fs, timeoutMs = 30000}) {
  let pin;
  try {
    pin = pinnedPlan(plan);
    check(typeof nativeOwner?.assertManualAdminReady === 'function' && typeof beforeLogin === 'function', 'AGENT_LOGIN_OWNER_REQUIRED');
    check(typeof process.getuid === 'function' && Number.isInteger(timeoutMs) && timeoutMs > 0 && timeoutMs <= 600000 && Number.isInteger(constants.O_NOFOLLOW) && Number.isInteger(constants.O_DIRECTORY), 'AGENT_LOGIN_PLATFORM_OR_TIMEOUT');
  } catch (e) { throw safeError(e); }
  let attempted = false;
  return async function onLoginWaitReady(input) {
    let buffer, password = '', timer, abortListener, cancelled = false;
    let deadline, binding, page;
    const wipe = () => { password = ''; buffer?.fill(0); };
    const active = () => {
      check(!cancelled && !signal?.aborted, 'AGENT_LOGIN_CANCELLED');
      check(Date.now() < deadline, 'AGENT_LOGIN_TIMEOUT');
      check(pinnedPlan(plan) === pin, 'AGENT_LOGIN_PLAN_CHANGED');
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
      check(input.username === 'admin' && input.expectedRole === 'ADMIN' && input.accountSetCode === plan.manualScope.tenantCode, 'AGENT_LOGIN_ACTOR');
      const now = Date.now();
      check(Number.isInteger(input.waitMs) && input.waitMs > 0 && input.waitMs <= 600000 && Number.isInteger(input.waitStartedAt) && input.waitStartedAt <= now && input.waitDeadlineAt === input.waitStartedAt + input.waitMs, 'AGENT_LOGIN_WAIT_BINDING');
      deadline = Math.min(input.waitDeadlineAt, now + timeoutMs);
      binding = JSON.stringify([input.username, input.expectedRole, input.accountSetCode, input.waitMs, input.waitStartedAt, input.waitDeadlineAt]);
      active();
      const work = (async () => {
        let directory, file;
        try {
          const owner = async () => {
            await step(() => beforeLogin());
            const seed = await step(() => nativeOwner.assertManualAdminReady());
            check(seed && UUID.test(seed.userId) && seed.username === 'admin' && seed.initializations === 1 && seed.database === plan.databases[0] && seed.credentialFile === plan.manualAdminBootstrap.credentialPath && seed.algorithm === 'pbkdf2-sha256-v1' && seed.mode === 0o600, 'AGENT_LOGIN_SEED_IDENTITY');
            return seed.userId;
          };
          const seedId = await owner();
          const controls = Object.fromEntries(['username', 'password', 'account-set', 'remember', 'submit'].map(name => [name, page.getByTestId(`login-${name}`)]));
          const dom = async expectedBound => {
            // Return booleans only. Never inspect password.value, storage, cookies, tokens or request data.
            const valid = await step(() => page.evaluate(({username, accountSetCode, expectedBound}) => {
              const one = id => { const nodes = document.querySelectorAll(`[data-testid="${id}"]`); return nodes.length === 1 ? nodes[0] : null; };
              const root = one('login-page');
              const user = one('login-username'), passwordInput = one('login-password'), account = one('login-account-set'), remember = one('login-remember'), submit = one('login-submit');
              if (!root || !user || !passwordInput || !account || !remember || !submit) return false;
              const forms = root.querySelectorAll('form');
              if (forms.length !== 1) return false;
              const form = forms[0], nodes = [user, passwordInput, account, remember, submit];
              if (!nodes.every(node => root.contains(node) && node.form === form && !node.disabled && !node.hidden && node.getClientRects().length > 0)) return false;
              if (form.hasAttribute('action') || form.hasAttribute('target') || user.tagName !== 'INPUT' || user.type !== 'text' || user.readOnly || passwordInput.tagName !== 'INPUT' || passwordInput.type !== 'password' || passwordInput.readOnly || account.tagName !== 'SELECT' || account.multiple || remember.tagName !== 'INPUT' || remember.type !== 'checkbox' || submit.tagName !== 'BUTTON' || submit.type !== 'submit') return false;
              if ([...account.options].filter(option => option.value === accountSetCode && !option.disabled).length !== 1) return false;
              return !expectedBound || (user.value === username && account.value === accountSetCode && remember.checked === false);
            }, {username:'admin', accountSetCode:plan.manualScope.tenantCode, expectedBound}));
            check(valid === true, 'AGENT_LOGIN_DOM_BINDING');
          };
          await dom(false);
          await step(() => controls.remember.uncheck({timeout:remaining()}));
          await step(() => controls.username.fill('admin', {timeout:remaining()}));
          await step(() => controls['account-set'].selectOption(plan.manualScope.tenantCode, {timeout:remaining()}));
          await dom(true);
          check(await owner() === seedId, 'AGENT_LOGIN_SEED_CHANGED');

          const uid = process.getuid(), runDir = plan.runDir, credentialPath = plan.manualAdminBootstrap.credentialPath;
          const privateDirectory = st => check(st.isDirectory() && !st.isSymbolicLink() && st.uid === uid && (st.mode & 0o7777) === 0o700, 'AGENT_LOGIN_PRIVATE_DIRECTORY');
          const privateFile = st => check(st.isFile() && !st.isSymbolicLink() && st.uid === uid && (st.mode & 0o7777) === 0o600 && st.nlink === 1 && Number.isInteger(st.size) && st.size > 0 && st.size <= 256, 'AGENT_LOGIN_PRIVATE_FILE');
          const parent = await step(() => fsIO.lstat(runDir)); privateDirectory(parent);
          check(await step(() => fsIO.realpath(runDir)) === runDir, 'AGENT_LOGIN_DIRECTORY_REALPATH');
          // Assign handles before checking cancellation, so late opens still close in finally.
          active(); directory = await fsIO.open(runDir, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW); active();
          const openedParent = await step(() => directory.stat()); privateDirectory(openedParent);
          check(sameDirectory(parent, openedParent), 'AGENT_LOGIN_DIRECTORY_CHANGED');
          const initial = await step(() => fsIO.lstat(credentialPath)); privateFile(initial);
          check(await step(() => fsIO.realpath(credentialPath)) === credentialPath, 'AGENT_LOGIN_FILE_REALPATH');
          active(); file = await fsIO.open(credentialPath, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK); active();
          const opened = await step(() => file.stat()); privateFile(opened);
          check(sameFile(initial, opened), 'AGENT_LOGIN_FILE_CHANGED');
          buffer = Buffer.alloc(257);
          const read = await step(() => file.read(buffer, 0, 257, 0));
          check(read.bytesRead === initial.size && read.bytesRead <= 256, 'AGENT_LOGIN_FILE_SIZE_CHANGED');
          const final = await step(() => file.stat()); privateFile(final);
          const finalPath = await step(() => fsIO.lstat(credentialPath)); privateFile(finalPath);
          const finalParent = await step(() => fsIO.lstat(runDir)); privateDirectory(finalParent);
          check(sameFile(initial, final) && sameFile(initial, finalPath) && sameDirectory(parent, finalParent) && sameDirectory(parent, await step(() => directory.stat())), 'AGENT_LOGIN_FILE_CHANGED');
          check(await step(() => fsIO.realpath(credentialPath)) === credentialPath && await step(() => fsIO.realpath(runDir)) === runDir, 'AGENT_LOGIN_FILE_REALPATH');
          password = buffer.toString('utf8', 0, read.bytesRead);
          check(/^Aa9![A-Za-z0-9_-]{43}\n$/.test(password), 'AGENT_LOGIN_CREDENTIAL_FORMAT');
          password = password.slice(0, -1);
          await file.close(); file = null;
          await directory.close(); directory = null;
          await dom(true);
          await step(() => controls.password.fill(password, {timeout:remaining()}));
          wipe();
          await dom(true);
          check(await owner() === seedId, 'AGENT_LOGIN_SEED_CHANGED');
          await dom(true);
          // Exactly one normal button click. No retry even if its outcome is unknown.
          await step(() => controls.submit.click({timeout:remaining(), noWaitAfter:true}));
          return Object.freeze({operator:'codex', method:'normal-ui-password', submitted:true, attempt:1, authenticationVerified:false});
        } finally {
          wipe();
          if (file) await file.close().catch(() => {});
          if (directory) await directory.close().catch(() => {});
        }
      })();
      const stop = new Promise((_, reject) => {
        timer = setTimeout(() => { cancelled = true; reject(failure('AGENT_LOGIN_TIMEOUT')); }, remaining());
        abortListener = () => { cancelled = true; reject(failure('AGENT_LOGIN_CANCELLED')); };
        signal?.addEventListener('abort', abortListener, {once:true});
        if (signal?.aborted) abortListener();
      });
      return await Promise.race([work, stop]);
    } catch (e) { throw safeError(e); }
    finally { clearTimeout(timer); signal?.removeEventListener('abort', abortListener); wipe(); }
  };
}
