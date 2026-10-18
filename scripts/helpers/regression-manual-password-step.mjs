// Offline candidate only. This module does not establish runtime authorization,
// target ownership, fixture ownership, session fencing, or original-script PASS.
// A future reviewed local driver must supply and enforce assertBoundPage.
// Importing this module has no filesystem, browser, HTTP, or process effects.

const kinds = new Set(['initial-login', 'post-mutation-login', 'rejected-login',
  'own-change', 'own-change-rejected', 'admin-reset', 'security-confirm',
  'provider-confirm', 'document-void', 'document-void-rejected']);
const documentTypes = new Set(['salesOrder', 'salesReturn', 'salesOut',
  'purchaseOrder', 'otherStockIn', 'materialIssue']);
const activePages = new WeakSet();
const fail = code => { const error = new Error(code); error.code = code; throw error; };
const id = value => typeof value === 'string' && /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,95}$/.test(value);

function origin(value) {
  let u; try { u = new URL(value); } catch { fail('MANUAL_ORIGIN_INVALID'); }
  if (u.protocol !== 'http:' || u.hostname !== '127.0.0.1'
    || u.username || u.password || u.pathname !== '/' || u.search || u.hash
    || !u.port || Number(u.port) < 1024 || ['8080', '5173', '5432', '6379', '25432'].includes(u.port)
    || u.origin !== value) fail('MANUAL_ORIGIN_INVALID');
  return u.origin;
}
function identity(value) {
  if (!value || !id(value.username) || typeof value.displayName !== 'string'
    || !value.displayName.trim() || value.displayName.length > 120
    || typeof value.roleName !== 'string' || !value.roleName.trim()
    || value.roleName.length > 40 || !id(value.roleCode)) fail('MANUAL_IDENTITY_INVALID');
  return Object.freeze({ username: value.username, displayName: value.displayName,
    roleName: value.roleName, roleCode: value.roleCode });
}
function spec(options) {
  const allowed = new Set(['stepId', 'kind', 'timeoutMs', 'trustedDriver', 'actor', 'target',
    'document', 'expectedHttpStatus', 'publicMessage', 'onReady', 'waitForHumanCompletion']);
  if (options && Object.keys(options).some(key => !allowed.has(key))) fail('MANUAL_OPTIONS_NOT_PUBLIC');
  if (!options || !id(options.stepId) || !kinds.has(options.kind)
    || !Number.isInteger(options.timeoutMs) || options.timeoutMs < 1 || options.timeoutMs > 3600000
    || typeof options.onReady !== 'function' || typeof options.waitForHumanCompletion !== 'function'
    || !options.trustedDriver || typeof options.trustedDriver.assertBoundPage !== 'function')
    fail('MANUAL_DRIVER_UNBOUND');
  const b = options.trustedDriver.publicBinding;
  if (!b || !id(b.runId)) fail('MANUAL_DRIVER_UNBOUND');
  const binding = Object.freeze({ runId: b.runId, frontendOrigin: origin(b.frontendOrigin),
    responseOrigin: origin(b.responseOrigin) });
  const actor = identity(options.actor), kind = options.kind;
  if (kind === 'document-void-rejected') fail('MANUAL_VOID_REJECTION_PUBLIC_SURFACE_UNBOUND');
  if (['security-confirm', 'provider-confirm'].includes(kind) && actor.roleCode.toUpperCase() !== 'ADMIN')
    fail('MANUAL_ADMIN_CONFIRM_ACTOR_REQUIRED');
  const login = ['initial-login', 'post-mutation-login', 'rejected-login'].includes(kind);
  let target, document, method = login ? 'POST' : 'PUT', pathname;
  if (login) pathname = '/api/system/login';
  else if (kind.startsWith('own-change')) pathname = '/api/system/password';
  else if (kind === 'admin-reset') {
    target = identity(options.target);
    if (actor.roleCode.toUpperCase() !== 'ADMIN' || target.roleCode.toUpperCase() === 'ADMIN'
      || target.roleName === '系统管理员' || target.username.toLowerCase() === 'admin'
      || target.username.toLowerCase() === actor.username.toLowerCase()) fail('MANUAL_RESET_TARGET_FORBIDDEN');
    pathname = `/api/system/managed-users/${encodeURIComponent(target.username)}/password`;
  } else if (kind === 'security-confirm') pathname = '/api/system/security-settings';
  else if (kind === 'provider-confirm') pathname = '/api/system/notification-provider-settings';
  else {
    const d = options.document;
    if (!d || !documentTypes.has(d.type) || !id(d.billNo)) fail('MANUAL_DOCUMENT_INVALID');
    document = Object.freeze({ type: d.type, billNo: d.billNo });
    method = 'POST'; pathname = `/api/document-lifecycle/${d.type}/${encodeURIComponent(d.billNo)}/void`;
  }
  const status = options.expectedHttpStatus;
  if (!Number.isInteger(status) || ![200, 400, 401, 403, 409].includes(status)
    || (kind === 'rejected-login' ? status !== 401
      : !kind.endsWith('-rejected') && !['security-confirm', 'provider-confirm'].includes(kind) && status !== 200))
    fail('MANUAL_EXPECTATION_INVALID');
  // The product's shared401 handler returns to the login page. This narrowly
  // scoped dialog observer supports only the400 business rejection surface.
  if (kind === 'own-change-rejected' && status !== 400) fail('MANUAL_EXPECTATION_INVALID');
  if (['own-change-rejected', 'security-confirm', 'provider-confirm', 'document-void-rejected'].includes(kind)
    && (typeof options.publicMessage !== 'string' || !options.publicMessage.trim()
      || options.publicMessage.length > 200)) fail('MANUAL_EXPECTATION_INVALID');
  return Object.freeze({ binding, actor, target, document, kind, method, pathname, status,
    stepId: options.stepId, publicMessage: options.publicMessage });
}

// All locators below resolve fixed public containers/labels, never input fields.
async function visible(page, testId, remaining) {
  await page.getByTestId(testId).waitFor({ state: 'visible', timeout: remaining() });
}
const escapeRegex = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
async function textMatches(page, testId, expected, remaining, child, waitForExpected = false) {
  await visible(page, testId, remaining);
  let locator = page.getByTestId(testId); if (child) locator = locator.locator(child);
  if (waitForExpected) await locator.filter({ hasText: new RegExp(`^\\s*${escapeRegex(expected)}\\s*$`) })
    .waitFor({ state: 'visible', timeout: remaining() });
  const text = await locator.textContent({ timeout: remaining() });
  if (typeof text !== 'string' || text.trim() !== expected) fail('MANUAL_PUBLIC_STATE_MISMATCH');
}
async function messageMatches(page, testId, expected, remaining) {
  const locator = page.getByTestId(testId);
  // Wait for the expected public text, rather than reading a previous message
  // as soon as the HTTP headers arrive. This never resolves to an input.
  await locator.filter({ hasText: expected }).waitFor({ state: 'visible', timeout: remaining() });
  const text = await locator.textContent({ timeout: remaining() });
  if (typeof text !== 'string' || !text.includes(expected)) fail('MANUAL_PUBLIC_STATE_MISMATCH');
}
async function actorMatches(page, actor, remaining, waitForExpected = false) {
  await textMatches(page, 'session-user-name', actor.displayName, remaining, undefined, waitForExpected);
  await textMatches(page, 'session-user-role', actor.roleName, remaining, undefined, waitForExpected);
}
async function resetTargetMatches(page, target, remaining) {
  await textMatches(page, 'user-management-summary', target.displayName, remaining, ':scope > strong');
  await textMatches(page, 'user-management-summary', target.username, remaining, ':scope > span');
  const item = page.getByTestId(`managed-user-${target.username}`);
  await item.waitFor({ state: 'visible', timeout: remaining() });
  const label = await item.locator(':scope > span').textContent({ timeout: remaining() });
  if (typeof label !== 'string' || !label.trim().startsWith(`${target.username} / ${target.roleName} /`))
    fail('MANUAL_RESET_TARGET_MISMATCH');
}
async function navigateToBoundary(page, s, remaining) {
  if (['initial-login', 'post-mutation-login', 'rejected-login'].includes(s.kind)) {
    await page.goto(`${s.binding.frontendOrigin}/`, { waitUntil: 'domcontentloaded', timeout: remaining() });
    await visible(page, 'login-page', remaining); return;
  }
  await actorMatches(page, s.actor, remaining);
  if (s.kind.startsWith('own-change')) {
    // Reuse an already open dialog without toggling the account menu.
    if (!await page.getByTestId('password-change-dialog').isVisible()) {
      await page.getByTestId('session-account-menu').click({ timeout: remaining() });
      await page.getByTestId('session-password-change').click({ timeout: remaining() });
    }
    await visible(page, 'password-change-dialog', remaining);
  } else if (s.kind === 'admin-reset') {
    await page.getByTestId('module-系统设置').hover({ timeout: remaining() });
    await page.getByTestId('entry-user-role-list').click({ timeout: remaining() });
    await page.getByTestId(`managed-user-${s.target.username}`).click({ timeout: remaining() });
    await resetTargetMatches(page, s.target, remaining);
  } else if (s.kind === 'security-confirm' || s.kind === 'provider-confirm') {
    await page.getByTestId('module-系统设置').hover({ timeout: remaining() });
    const provider = s.kind === 'provider-confirm';
    await page.getByTestId(provider ? 'entry-notification-provider-settings' : 'entry-security-settings')
      .click({ timeout: remaining() });
    await visible(page, provider ? 'notification-provider-summary' : 'security-settings-summary', remaining);
  } else {
    // The trusted driver must open the exact bound document using its safe public
    // navigation. assertBoundPage verifies that bill before this adapter runs.
    await page.getByTestId('void-document').click({ timeout: remaining() });
    await visible(page, 'lifecycle-action-dialog', remaining);
  }
}
async function requireFreshPublicSurface(page, s, remaining) {
  const messages = {
    'own-change': ['login-message', '密码已修改'],
    'own-change-rejected': ['password-message', s.publicMessage],
    'admin-reset': ['user-management-message', '密码已重置'],
    'security-confirm': ['security-settings-message', s.publicMessage],
    'provider-confirm': ['notification-provider-message', s.publicMessage],
    'document-void': ['document-status', '已作废']
  };
  const expected = messages[s.kind]; if (!expected) return;
  const locator = page.getByTestId(expected[0]);
  remaining(); const shown = await locator.isVisible(); remaining();
  if (!shown) return;
  const text = await locator.textContent({ timeout: remaining() }); remaining();
  if (typeof text === 'string' && text.includes(expected[1])) fail('MANUAL_PUBLIC_STATE_STALE');
  // A stale success is not cleared or refreshed by the adapter. The future
  // trusted driver must establish a fresh public surface before trying again.
}
async function finalPublicState(page, s, remaining) {
  if (['initial-login', 'post-mutation-login'].includes(s.kind)) {
    await visible(page, 'content-area', remaining); await actorMatches(page, s.actor, remaining, true);
  } else if (s.kind === 'rejected-login') await visible(page, 'login-page', remaining);
  else if (s.kind === 'own-change') {
    await visible(page, 'login-page', remaining);
    await messageMatches(page, 'login-message', '密码已修改', remaining);
  } else if (s.kind === 'own-change-rejected') {
    await visible(page, 'password-change-dialog', remaining);
    await messageMatches(page, 'password-message', s.publicMessage, remaining);
  } else if (s.kind === 'admin-reset') {
    await resetTargetMatches(page, s.target, remaining);
    await messageMatches(page, 'user-management-message', '密码已重置', remaining);
  } else if (s.kind === 'security-confirm')
    await messageMatches(page, 'security-settings-message', s.publicMessage, remaining);
  else if (s.kind === 'provider-confirm')
    await messageMatches(page, 'notification-provider-message', s.publicMessage, remaining);
  else if (s.kind === 'document-void') await textMatches(page, 'document-status', '已作废', remaining, undefined, true);
  else {
    await visible(page, 'lifecycle-action-dialog', remaining);
    // Current product renders the business error outside the dialog. An exact
    // reviewed public error surface must be added before this kind is supported.
    fail('MANUAL_VOID_REJECTION_PUBLIC_SURFACE_UNBOUND');
  }
}

export async function awaitManualPasswordStep(page, options) {
  const s = spec(options);
  if (!page || typeof page.on !== 'function' || typeof page.off !== 'function') fail('MANUAL_PAGE_INVALID');
  if (activePages.has(page)) fail('MANUAL_PAGE_ALREADY_WAITING');
  activePages.add(page);
  const scope = Object.freeze({ ...s.binding, stepId: s.stepId, kind: s.kind,
    actor: s.actor, target: s.target, document: s.document });
  const controller = new AbortController(), deadline = Date.now() + options.timeoutMs;
  const remaining = () => { const ms = deadline - Date.now();
    if (controller.signal.aborted || ms <= 0) fail('MANUAL_STEP_TIMEOUT'); return ms; };
  let timer, armed = false, http, count = 0, requestCount = 0, terminal, resolveHttp, rejectHttp;
  const admittedRequests = new WeakSet();
  const httpPromise = new Promise((resolve, reject) => { resolveHttp = resolve; rejectHttp = reject; });
  httpPromise.catch(() => {});
  const recordFailure = error => { terminal = error; rejectHttp(error); };
  const requestListener = request => {
    if (!armed || controller.signal.aborted) return;
    try {
      remaining();
      const u = new URL(request.url());
      if (u.origin !== s.binding.responseOrigin || u.pathname !== s.pathname
        || request.method() !== s.method) return;
      if (++requestCount !== 1 || admittedRequests.has(request)) fail('MANUAL_REQUEST_DUPLICATE');
      admittedRequests.add(request);
    } catch (error) { recordFailure(error); }
  };
  const observeResponse = async response => {
    if (!armed || controller.signal.aborted) return;
    try {
      remaining();
      const request = response.request();
      // A response from a request that began before the ready checkpoint cannot
      // stand in for the current manual operation, even with the same endpoint.
      if (!admittedRequests.has(request)) return;
      const u = new URL(response.url());
      if (u.origin !== s.binding.responseOrigin || u.pathname !== s.pathname) return;
      const method = request.method(); if (method !== s.method) return;
      count += 1;
      if (count !== 1) fail('MANUAL_RESPONSE_DUPLICATE');
      const status = response.status();
      if (status !== s.status) fail('MANUAL_RESPONSE_STATUS_MISMATCH');
      // finished() observes completion/error only; no body or headers are read.
      const completion = await response.finished();
      remaining();
      if (completion !== null) fail('MANUAL_RESPONSE_INCOMPLETE');
      http = Object.freeze({ method, pathname: u.pathname, status }); resolveHttp(http);
    } catch (error) { recordFailure(error); }
  };
  const responseListener = response => { void observeResponse(response); };
  const assertBound = async () => {
    remaining();
    const u = new URL(page.url());
    if (u.origin !== s.binding.frontendOrigin || u.pathname !== '/' || u.search || u.hash)
      fail('MANUAL_PAGE_TARGET_MISMATCH');
    // This is a required enforcement port, not a JSON authorization bit.
    // A callback stub cannot be used as evidence that a real runtime is bound.
    const guardResult = await options.trustedDriver.assertBoundPage(page, scope);
    if (guardResult !== undefined) fail('MANUAL_DRIVER_ENFORCEMENT_PORT_INVALID');
    remaining();
  };
  const work = async () => {
    await assertBound(); await navigateToBoundary(page, s, remaining); await assertBound();
    await requireFreshPublicSurface(page, s, remaining);
    armed = true;
    const publicCheckpoint = Object.freeze({ stepId: s.stepId, kind: s.kind,
      instruction: '在绑定测试页面手工输入、确认和提交；不要向聊天或回调提供任何密码。' });
    await options.onReady(publicCheckpoint);
    remaining();
    const ack = await options.waitForHumanCompletion({ ...publicCheckpoint, signal: controller.signal });
    if (!ack || ack.stepId !== s.stepId || ack.completedBy !== 'user' || ack.completed !== true)
      fail('MANUAL_USER_COMPLETION_REQUIRED');
    await httpPromise; await assertBound(); await finalPublicState(page, s, remaining);
    if (terminal) throw terminal;
    if (count !== 1 || requestCount !== 1 || controller.signal.aborted) fail('MANUAL_STEP_TIMEOUT');
    return Object.freeze({ stepId: s.stepId, kind: s.kind, status: 'MANUAL_OBSERVATION_COMPLETE',
      http, publicStateMatched: true, userCompletionRecordMatched: true,
      humanActorProvenByAdapter: false, originalScriptPass: false, fullPass: false,
      runtimeAuthorizationProvenByAdapter: false });
  };
  page.on('request', requestListener); page.on('response', responseListener);
  try {
    const timeout = new Promise((_, reject) => { timer = setTimeout(() => {
      controller.abort(); const error = new Error('MANUAL_STEP_TIMEOUT'); error.code = error.message;
      rejectHttp(error); reject(error);
    }, options.timeoutMs); });
    return await Promise.race([work(), timeout]);
  } catch (error) {
    // Do not propagate arbitrary driver/Playwright messages, bodies, or headers.
    const code = typeof error?.code === 'string' && /^MANUAL_[A-Z_]+$/.test(error.code)
      ? error.code : 'MANUAL_DRIVER_OR_PAGE_FAILURE';
    fail(code);
  } finally {
    clearTimeout(timer); controller.abort(); armed = false;
    page.off('request', requestListener); page.off('response', responseListener); activePages.delete(page);
  }
}
