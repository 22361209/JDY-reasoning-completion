import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import { createIsolatedAdminSessionFixture, loginAs, logout, captureRedisSessionForCookie,
  verifyRedisSessionReleased, captureUserSessionInvariant, logoutApiSession } from './helpers/regression-auth.mjs';
import { regressionArtifactPayloadContainsSecret } from './helpers/regression-artifact-secret-detection.mjs';
import { createA58OwnedUserFixture, createA58OperationTracker, createA58RequestLifecycle } from './helpers/a58-owned-user-fixture.mjs';

const root = path.resolve(import.meta.dirname, '..');
const apiBase = process.env.JDY_API_BASE || 'http://127.0.0.1:8080';
const frontend = process.env.JDY_FRONTEND_URL || 'http://127.0.0.1:5173/';
const run = randomUUID().replaceAll('-', '');
const username = `a58_${run}`, displayName = `A58 回归员工 ${run.slice(0, 8)}`;
const initialPassword = `A58!a${randomBytes(16).toString('hex')}`;
const resetPassword = `A58!b${randomBytes(16).toString('hex')}`;
const artifactDir = path.join(root, 'verification/a58', run);
const privateDir = path.join('/tmp', `jdy-a223-r1-a58-${run}`);
const result = { ok: false, runId: run, username, displayName, startedAt: new Date().toISOString(), phase: 'initialization',
  loginFlow: 'formal-login', assertions: [], responses: [], artifacts: [], cleanup: { ok: false }, ordinaryUsesServerFence: false };
const operations = createA58OperationTracker();
const bodyTasks = new Set(), requests = new Map(), sessions = new Map();
let browser, page, admin, fixture, failure, unknownWrite = false, privateFailure = false, browserClosed = false, created = false, index = 0, closureFailed = false, recoveryLogouts = 0;
const requestLifecycles = createA58RequestLifecycle({ operations, requests, onUnknownWrite: () => { unknownWrite = true; } });
const privateSnapshots = [];
const secrets = new Set([initialPassword, resetPassword]);
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const check = (value, label) => { assert(value, `A58 ${label}`); result.assertions.push(label); };
const sql = (statement, { expectedRefusal = false } = {}) => {
  assert(Buffer.byteLength(statement) < 120 * 1024);
  try {
    return execFileSync('docker', ['exec', '-i', process.env.JDY_POSTGRES_CONTAINER || 'jdy-erp-postgres', 'psql', '-X', '-qAt',
      '-v', 'ON_ERROR_STOP=1', '-U', process.env.JDY_DATABASE_USER || 'jdy', '-d', process.env.JDY_POSTGRES_DATABASE || 'jdy_erp', '-c', statement],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 16 * 1024 * 1024 }).trim();
  } catch (error) {
    const primary = String(error?.stderr || '').split(/\r?\n/).find(line => line.trim()) || '';
    if (expectedRefusal && [1, 3].includes(error.status) && /^ERROR:[ \t]+A58_R13_EXPECTED_OWNERSHIP_REFUSAL$/.test(primary)) {
      throw Object.assign(new Error('A58 exact full-row ownership refused'), { code: 'A58_OWNERSHIP_REFUSED' });
    }
    throw new Error('A58 controlled SQL failed; private recovery preserved');
  }
};
async function persist(stage, value) {
  const collect = object => { if (!object || typeof object !== 'object') return; for (const [key, item] of Object.entries(object)) {
    if (typeof item === 'string' && /^(?:password_hash|passwordHash|password|initialPassword|resetPassword|active_session_token|session_token|scope_token|cookie)$/i.test(key)) secrets.add(item);
    else if (item && typeof item === 'object') collect(item);
  } };
  collect(value);
  const raw = JSON.stringify({ runId: run, stage, capturedAt: new Date().toISOString(), ...value }, null, 2) + '\n';
  try {
    const filename = `${String(index++).padStart(4, '0')}-${stage}.json`;
    await writeFile(path.join(privateDir, filename), raw, { flag: 'wx', mode: 0o600 });
    privateSnapshots.push({ filename, sha256: hash(raw), bytes: Buffer.byteLength(raw) });
  } catch { privateFailure = true; throw new Error('A58 durable private recovery write failed'); }
}
async function publish() {
  result.phase = result.phase || 'unknown';
  const safe = JSON.stringify(result, null, 2) + '\n';
  assert(!regressionArtifactPayloadContainsSecret(safe, { exactSecrets: [...secrets, ...(admin?.sensitiveArtifactValues() || [])] }), 'A58 public result contains credentials');
  await writeFile(path.join(artifactDir, 'result.json'), safe);
}
async function bounded(promise, label, milliseconds = 10000) {
  try { return await operations.bounded(promise, milliseconds); }
  catch (error) { if (error.code === 'A58_OBSERVATION_TIMEOUT') closureFailed = true; throw error; }
}
function writeAllowed(event, request) {
  let body; try { body = request.postDataJSON(); } catch { body = null; }
  if (event.method === 'POST' && event.pathname === '/api/system/login') {
    const employee = ['initial-employee-login', 'reset-employee-login'].includes(event.phase);
    return ['creator-login', 'creator-relogin', 'initial-employee-login', 'reset-employee-login'].includes(event.phase)
      && body?.username === (employee ? username : admin.username)
      && body?.accountSetCode === 'BLD-TEST' && Object.keys(body).sort().join(',') === 'accountSetCode,password,username'
      && body?.password === (employee ? event.phase === 'initial-employee-login' ? initialPassword : resetPassword : admin.password);
  }
  if (event.method === 'POST' && event.pathname === '/api/system/logout') return ['creator-logout','initial-employee-logout','creator-final-logout','reset-employee-logout'].includes(event.phase);
  if (event.method === 'POST' && event.pathname === '/api/system/managed-users') return event.phase === 'create-user' && body?.username === username && body?.password === initialPassword && body?.roleCode === 'WAREHOUSE';
  return event.method === 'PUT' && event.pathname === `/api/system/managed-users/${username}/password` && event.phase === 'reset-password' && body?.password === resetPassword;
}
function observe() {
  page.on('request', request => {
    const parsed = new URL(request.url());
    if (!parsed.pathname.startsWith('/api/')) return;
    const event = { method: request.method(), pathname: parsed.pathname, phase: result.phase, originMatches: parsed.origin === new URL(frontend).origin, settled: false };
    if (!['GET','HEAD'].includes(event.method)) {
      event.expected = event.originMatches && writeAllowed(event, request);
      event.duplicate = [...requests.values()].some(prior => prior.method === event.method && prior.pathname === event.pathname && prior.phase === event.phase);
      if (!event.expected || event.duplicate) unknownWrite = true;
    }
    requestLifecycles.start(request, event);
  });
  page.on('requestfailed', request => {
    const event = requests.get(request); if (event) event.requestFailureObserved = true;
    requestLifecycles.failed(request);
  });
  page.on('response', response => {
    const event = requests.get(response.request());
    if (event) { event.responseHeadersObserved = true; event.headerStatus = response.status(); }
    const task = requestLifecycles.response(response.request(), response.status(), () => response.finished());
    if (task) { bodyTasks.add(task); task.finally(() => bodyTasks.delete(task)); }
  });
}
async function settleBodies() {
  try {
    await operations.drain(10000);
    assert(![...requests.values()].some(event => !event.settled), 'A58 API callers remain unsettled');
  } catch (error) {
    closureFailed = true;
    if ([...requests.values()].some(event => !event.settled && !['GET','HEAD'].includes(event.method))) unknownWrite = true;
    throw error;
  }
}
async function receipt(response, kind, password) {
  const request = response.request(); let body;
  try { body = request.postDataJSON(); } catch { body = null; }
  const event = { kind, phase: result.phase, method: request.method(), status: response.status(), settled: false,
    pathnameMatches: new URL(request.url()).pathname === (kind === 'create' ? '/api/system/managed-users' : `/api/system/managed-users/${username}/password`),
    usernameMatches: kind !== 'create' || body?.username === username, passwordMatches: body?.password === password,
    roleMatches: kind !== 'create' || body?.roleCode === 'WAREHOUSE' };
  result.responses.push(event);
  await persist(`${kind}-headers-observed`, { event });
  try {
    const finished = await bounded(response.finished(), `${kind} response`);
    event.settled = !finished; event.completion = finished ? 'transport-error' : 'complete';
  } catch (error) {
    event.completion = error?.code === 'A58_OBSERVATION_TIMEOUT' ? 'observation-deadline' : 'transport-failure';
    await persist(`${kind}-completion-failed`, { event }); throw error;
  }
  await persist(`${kind}-http-observed`, { event });
  check(event.settled && event.status === 200 && event.pathnameMatches && event.usernameMatches && event.passwordMatches && event.roleMatches,
    `${kind}: exact UI target, credential and complete HTTP 200 response`);
  return event;
}
async function rememberObservedCookies() {
  const cookies = await page.context().cookies();
  for (const cookie of cookies) if (cookie.name === 'SESSION') { secrets.add(cookie.value); secrets.add(`SESSION=${cookie.value}`); }
  return cookies;
}
function rememberRedisProof(proof) {
  for (const key of proof.keys || []) secrets.add(key);
  for (const member of proof.members || []) { if (member.key) secrets.add(member.key); if (member.member) secrets.add(member.member); }
}
async function login(usernameValue, passwordValue, expectedRole, phase) {
  result.phase = phase;
  const matching = response => new URL(response.url()).pathname === '/api/system/login' && response.request().method() === 'POST';
  const received = page.waitForResponse(matching, { timeout: 10000 });
  // Attach rejection handling before the UI action; the original timeout remains.
  const responsePromise = received.then(async response => {
    const body = response.request().postDataJSON();
    const event = { kind: 'login', phase, status: response.status(), usernameMatches: body?.username === usernameValue,
      passwordMatches: body?.password === passwordValue, settled: !await bounded(response.finished(), 'login response') };
    result.responses.push(event);
    const cookies = await rememberObservedCookies();
    await persist('login-cookies-observed', { event, cookies });
    if (event.settled && event.status === 200) {
      const payload = await bounded(response.json(), 'login response payload');
      event.authenticated = payload.authenticated === true;
      event.roleMatches = payload.user?.roleCode === (usernameValue === admin.username ? 'ADMIN' : 'WAREHOUSE');
      event.identityMatches = payload.user?.username === usernameValue && payload.tenant?.code === 'BLD-TEST' && payload.tenant?.schemaName === 'public';
      const cookie = cookies.find(item => item.name === 'SESSION');
      assert(cookie && event.identityMatches && event.authenticated && event.roleMatches, 'A58 response session identity mismatch');
      const header = `SESSION=${cookie.value}`; secrets.add(header); secrets.add(cookie.value);
      if (usernameValue === admin.username) admin.trackCookie(header);
      else { const proof = captureRedisSessionForCookie(header, username); rememberRedisProof(proof); sessions.set(header, { proof, released: false }); }
    } else { unknownWrite = true; await persist('failed-login-cookies-observed', { event, cookies }); }
    await persist('login-response-observed', { event, sessions: [...sessions], adminIdentity: { userId: admin.userId, username: admin.username } });
    return event;
  });
  responsePromise.catch(() => {});
  let loginError;
  try { await bounded(loginAs(page, usernameValue, passwordValue, expectedRole), 'formal login total', 30000); } catch (error) { loginError = error; }
  let event; try { event = await bounded(responsePromise, 'login observation'); } catch (error) { loginError ||= error; unknownWrite = true; }
  if (loginError) throw loginError;
  check(event?.settled && event.status === 200 && event.usernameMatches && event.passwordMatches && event.identityMatches,
    `${phase}: actual exact login response`);
  await settleBodies();
}
function expectedState() {
  assert(!unknownWrite && !closureFailed && operations.state().pending === 0 && ![...requests.values()].some(event => !event.settled), 'A58 phase ownership requires completed known requests');
  const employeeLogins = result.responses.filter(event => event.kind === 'login' && ['initial-employee-login','reset-employee-login'].includes(event.phase) && event.settled && event.status === 200).length;
  const resets = result.responses.filter(event => event.kind === 'reset' && event.settled && event.status === 200).length;
  const ordinaryLogouts = [...requests.values()].filter(event => event.pathname === '/api/system/logout' && ['initial-employee-logout','reset-employee-logout'].includes(event.phase) && event.settled && event.status === 200).length + recoveryLogouts;
  return { password: resets ? resetPassword : initialPassword, version: 1 + employeeLogins + resets + ordinaryLogouts,
    generation: resets, active: employeeLogins > ordinaryLogouts, failedLoginCount: 0,
    successfulLogins: employeeLogins, resets, ordinaryLogouts, deniedReads: result.warehouseManagedUsersStatus === 403 ? 1 : 0 };
}
async function logoutCurrent(phase) {
  result.phase = phase; await bounded(logout(page), 'formal logout total', 30000); await settleBodies();
  for (const state of sessions.values()) if (!state.released) {
    state.released = verifyRedisSessionReleased(state.proof).total === 0;
    check(state.released, `${phase}: original ordinary Redis session released`);
  }
}
async function capture(label) {
  if (!closureFailed) await settleBodies();
  const filename = `${label}.png`, domName = `${label}-dom.txt`;
  const passwords = page.locator('input[type=password]');
  let dom = await bounded(page.locator('body').innerText(), 'safe DOM');
  const exactSecrets = [...secrets, ...admin.sensitiveArtifactValues()];
  const encoded = exactSecrets.flatMap(secret => [secret, JSON.stringify(secret).slice(1,-1)]);
  assert(!regressionArtifactPayloadContainsSecret(dom, { exactSecrets: encoded }), 'A58 visible DOM contains credentials; screenshot refused');
  // Validate visible text before saving pixels; mask the actual password controls.
  await bounded(page.screenshot({ path: path.join(artifactDir, filename), fullPage: true, mask: [passwords] }), 'safe screenshot');
  await writeFile(path.join(artifactDir, domName), dom);
  result.artifacts.push({ path: path.relative(root, path.join(artifactDir, filename)), sha256: hash(await readFile(path.join(artifactDir, filename))),
    domPath: path.relative(root, path.join(artifactDir, domName)), domSHA: hash(dom) });
}

await mkdir(path.dirname(artifactDir), { recursive: true });
await mkdir(artifactDir, { recursive: false });
await mkdir(privateDir, { recursive: false, mode: 0o700 });
try {
  await persist('intent', { username, displayName, initialPassword, resetPassword, startedAt: result.startedAt });
  admin = createIsolatedAdminSessionFixture(apiBase, { label: 'a58_creator' });
  await admin.openRequestFence();
  fixture = createA58OwnedUserFixture({ sql, username, displayName, startedAt: result.startedAt, adminId: admin.userId,
    adminUsername: admin.username, password: initialPassword, persist });
  result.preparation = await fixture.prepare();
  browser = await chromium.launch({ headless: true });
  page = await browser.newPage({ viewport: { width: 1366, height: 768 } }); observe();
  await page.goto(frontend, { waitUntil: 'networkidle' });
  await login(admin.username, admin.password, '系统管理员', 'creator-login');
  await page.getByTestId('module-系统设置').hover();
  await page.getByTestId('entry-user-role-list').click();
  await page.getByTestId('user-management-new').click();
  await page.getByTestId('managed-user-username').fill(username);
  await page.getByTestId('managed-user-display-name').fill(displayName);
  await page.getByTestId('managed-user-role').selectOption('WAREHOUSE');
  await page.getByTestId('managed-user-password').fill(initialPassword);
  result.phase = 'create-user';
  const createResponse = page.waitForResponse(response => new URL(response.url()).pathname === '/api/system/managed-users' && response.request().method() === 'POST');
  createResponse.catch(() => {});
  await page.getByTestId('user-management-save').click();
  const creationReceipt = await receipt(await createResponse, 'create', initialPassword);
  await settleBodies(); assert(!unknownWrite && !closureFailed, 'A58 creation callers are not proven closed');
  result.creation = await fixture.adoptCreation(creationReceipt); created = true;
  await page.getByText('用户已保存', { exact: true }).waitFor();
  await page.getByTestId(`managed-user-${username}`).waitFor(); await settleBodies();
  await capture('created-user');
  await logoutCurrent('creator-logout');
  await page.reload({ waitUntil: 'networkidle' });
  await login(username, initialPassword, '仓库员', 'initial-employee-login');
  await page.getByTestId('session-user-name').filter({ hasText: displayName }).waitFor();
  result.initialLogin = await fixture.capture('initial-login-confirmed', expectedState());
  const managedUsersStatus = await bounded(page.evaluate(async () => { const response = await fetch('/api/system/managed-users'); await response.arrayBuffer(); return response.status; }), 'denied read response');
  check(managedUsersStatus === 403, 'WAREHOUSE cannot manage users (HTTP 403)'); result.warehouseManagedUsersStatus = managedUsersStatus;
  await page.getByTestId('module-系统设置').hover();
  await page.getByTestId('entry-user-role-list').waitFor({ state: 'detached' });
  check(true, 'WAREHOUSE user management menu absent'); await capture('warehouse-management-denied');
  await logoutCurrent('initial-employee-logout');
  await fixture.capture('initial-logout-confirmed', expectedState());
  await login(admin.username, admin.password, '系统管理员', 'creator-relogin');
  await page.getByTestId('module-系统设置').hover();
  await page.getByTestId('entry-user-role-list').click();
  await page.getByTestId(`managed-user-${username}`).click();
  check(await page.getByTestId('managed-user-username').inputValue() === username, 'selected reset target is the UI-created employee');
  await page.getByTestId('managed-user-password').fill(resetPassword);
  result.phase = 'reset-password';
  const resetResponse = page.waitForResponse(response => new URL(response.url()).pathname === `/api/system/managed-users/${username}/password` && response.request().method() === 'PUT', { timeout: 10000 });
  resetResponse.catch(() => {});
  await page.getByTestId('managed-user-reset-password').click();
  await receipt(await resetResponse, 'reset', resetPassword);
  await page.getByText('密码已重置，待处理找回申请已标记完成', { exact: true }).waitFor(); await settleBodies();
  result.reset = await fixture.capture('reset-source-confirmed', expectedState());
  check(result.reset.generation === result.initialLogin.generation + 1, 'password reset commits the next credential generation');
  await capture('password-reset-confirmed');
  await logoutCurrent('creator-final-logout');
  await page.reload({ waitUntil: 'networkidle' });
  await login(username, resetPassword, '仓库员', 'reset-employee-login');
  await page.getByTestId('session-user-name').filter({ hasText: displayName }).waitFor();
  const session = await bounded(page.evaluate(async () => { const response = await fetch('/api/system/session'); const data = await response.json(); return { status: response.status, authenticated: data.authenticated,
    username: data.user?.username, roleCode: data.user?.roleCode, accountSetCode: data.tenant?.code, schemaName: data.tenant?.schemaName }; }), 'final session response');
  check(session.status === 200 && session.authenticated && session.username === username && session.roleCode === 'WAREHOUSE'
    && session.accountSetCode === 'BLD-TEST' && session.schemaName === 'public', 'reset credential logs in as exact WAREHOUSE identity and account');
  result.resetSession = session; await fixture.capture('reset-login-confirmed', expectedState());
  await capture('reset-employee-login'); result.businessComplete = true;
  await logoutCurrent('reset-employee-logout'); await fixture.capture('final-logout-confirmed', expectedState());
} catch (error) {
  failure = error; result.failedPhase = result.phase;
  result.failure = { kind: error?.name === 'TimeoutError' ? 'TimeoutError' : 'Error', observationDeadline: error?.code === 'A58_OBSERVATION_TIMEOUT', message: 'A58 stage failed; safe response evidence and private recovery retained' };
  if (page) try { await capture('failure'); } catch { result.failureArtifactIncomplete = true; }
} finally {
  result.phase = 'cleanup';
  const cleanupFailures = [];
  const attempt = async (name, fn) => { try { await fn(); } catch (error) { failure ||= error; cleanupFailures.push(name); } };
  await attempt('caller-drain', async () => { if (page) await settleBodies(); });
  await attempt('browser-close', async () => { if (browser) await bounded(browser.close(), 'browser physical close', 15000); browserClosed = true; });
  await attempt('post-close-drain', settleBodies);
  await attempt('creator-drain', async () => { if (admin) { await admin.closeAndDrainRequestFence(); result.cleanup.adminDrained = true; } });
  await attempt('private-terminal-observation', async () => {
    await persist('caller-terminal-observation', { requests: [...requests.values()], responses: result.responses, sessions: [...sessions], unknownWrite, closureFailed, browserClosed });
    if (fixture && browserClosed) await fixture.recordObservation('final-private-identity-observation');
  });
  if (created && !unknownWrite && !cleanupFailures.length) {
    await attempt('ordinary-session-release', async () => {
      for (const [cookie, state] of sessions) if (!state.released) { await logoutApiSession(apiBase, cookie); state.released = verifyRedisSessionReleased(state.proof).total === 0; assert(state.released); recoveryLogouts += 1; }
      await fixture.capture('cleanup-final-state', expectedState());
      const current = captureUserSessionInvariant(username);
      result.cleanup.redisEmpty = current.database.scopeCount === 0 && current.database.activeSessionTokenDigest === null
        && current.redis.primarySessions.length === 0 && current.redis.relatedKeys.length === 0 && current.redis.expirationMembers.length === 0;
      assert(result.cleanup.redisEmpty);
    });
  }
  if (fixture && !unknownWrite && !closureFailed && !privateFailure && !cleanupFailures.length) await attempt('ordinary-exact-cleanup', async () => {
    result.cleanup.identity = await fixture.cleanup({ clientsClosed: browserClosed, requestsSettled: !unknownWrite && ![...requests.values()].some(event => !event.settled),
      adminDrained: result.cleanup.adminDrained === true, redisEmpty: created ? result.cleanup.redisEmpty === true : true });
  });
  // Retain creator audit if the ordinary identity could not be restored.
  if (admin && !unknownWrite && !closureFailed && !privateFailure && !cleanupFailures.length && result.cleanup.identity) await attempt('creator-cleanup', async () => {
    result.cleanup.creator = await admin.cleanup({ allowForcedRedisRelease: true }); assert(result.cleanup.creator.closed);
  });
  result.cleanup.ok = cleanupFailures.length === 0 && !unknownWrite && !closureFailed && !privateFailure && Boolean(result.cleanup.identity) && result.cleanup.creator?.closed === true;
  result.cleanup.failures = cleanupFailures; result.cleanup.unknownWrite = unknownWrite; result.cleanup.closureFailed = closureFailed; result.cleanup.clientsClosed = browserClosed; result.cleanup.originalOperations = operations.state();
  result.requests = [...requests.values()].map(event => ({ method: event.method, phase: event.phase, settled: event.settled, status: event.status ?? null, expected: event.expected ?? null, failed: event.failed === true, responseHeadersObserved: event.responseHeadersObserved === true, headerStatus: event.headerStatus ?? null, requestFailureObserved: event.requestFailureObserved === true,
    originMatches: event.originMatches, route: event.pathname === '/api/system/login' ? 'formal-login' : event.pathname === '/api/system/logout' ? 'formal-logout'
      : event.pathname === '/api/system/managed-users' ? 'managed-users' : event.pathname === `/api/system/managed-users/${username}/password` ? 'owned-user-password'
      : event.pathname === '/api/system/session' ? 'current-session' : 'other-read-or-unexpected' })); result.recovery = { privateDirectory: privateDir, snapshots: privateSnapshots };
  result.recoveryRequired = !result.cleanup.ok; result.finishedAt = new Date().toISOString();
  result.ok = !failure && result.businessComplete === true && result.cleanup.ok;
  await publish();
  if (result.ok) await writeFile(path.join(root, 'verification/a58-user-management-regression.json'), JSON.stringify(result, null, 2) + '\n');
  process.stdout.write(JSON.stringify({ ok: result.ok, runId: run, assertions: result.assertions.length, failedPhase: result.failedPhase || null,
    cleanup: result.cleanup.ok, result: path.relative(root, path.join(artifactDir, 'result.json')) }) + '\n');
  if (!result.ok) process.exitCode = 1;
}
