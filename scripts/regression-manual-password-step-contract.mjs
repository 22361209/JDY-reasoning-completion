import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { awaitManualPasswordStep } from './helpers/regression-manual-password-step.mjs';

const origin = 'http://127.0.0.1:19317';
const actor = { username: 'candidate_admin', displayName: '人工测试管理员', roleCode: 'ADMIN', roleName: '系统管理员' };
const user = { username: 'candidate_warehouse', displayName: '人工测试普通用户', roleCode: 'WAREHOUSE', roleName: '仓库员' };
const safeIds = new Set(['login-page', 'content-area', 'session-user-name', 'session-user-role',
  'password-change-dialog', 'session-account-menu', 'session-password-change', 'password-message',
  'module-系统设置', 'entry-user-role-list', 'user-management-summary', 'user-management-message',
  'entry-security-settings', 'security-settings-summary', 'security-settings-message',
  'entry-notification-provider-settings', 'notification-provider-summary', 'notification-provider-message',
  'void-document', 'lifecycle-action-dialog', 'document-status', 'login-message']);
function fakePage(identity = actor) {
  const listeners = new Set(), requestListeners = new Set(), calls = [], texts = new Map([
    ['session-user-name', identity.displayName], ['session-user-role', identity.roleName],
    ['login-message', ''], ['user-management-message', ''],
    ['security-settings-message', ''], ['notification-provider-message', ''],
    ['password-message', ''], ['document-status', '草稿'],
    ['user-management-summary/:scope > strong', user.displayName],
    ['user-management-summary/:scope > span', user.username],
    [`managed-user-${user.username}/:scope > span`, `${user.username} / ${user.roleName} / 启用`]
  ]);
  const publicMethods = { calls, texts, currentUrl: `${origin}/`, listeners, requestListeners,
    url() { return this.currentUrl; },
    on(event, listener) { assert(['request', 'response'].includes(event)); (event === 'request' ? requestListeners : listeners).add(listener); },
    off(event, listener) { assert(['request', 'response'].includes(event)); (event === 'request' ? requestListeners : listeners).delete(listener); },
    async goto(url) { calls.push(['goto', url]); this.currentUrl = url; },
    getByTestId(testId) {
      assert(safeIds.has(testId) || testId === `managed-user-${user.username}`, `unsafe locator ${testId}`);
      const make = (child, filter) => new Proxy({
        async waitFor({ timeout } = {}) {
          calls.push(['visible', testId]);
          if (!filter) return;
          const deadline = Date.now() + timeout;
          const matches = () => {
            const text = texts.get(child ? `${testId}/${child}` : testId);
            return typeof text === 'string' && (filter.hasText instanceof RegExp
              ? filter.hasText.test(text) : text.includes(filter.hasText));
          };
          while (!matches()) {
            if (Date.now() >= deadline) { const error = Error('MANUAL_STEP_TIMEOUT'); error.code = error.message; throw error; }
            await new Promise(resolve => setTimeout(resolve, 1));
          }
        },
        async isVisible() {
          if (publicMethods.isVisibleDelayMs) await new Promise(resolve => setTimeout(resolve, publicMethods.isVisibleDelayMs));
          return testId !== 'password-change-dialog' || publicMethods.dialogOpen === true;
        },
        async click() { calls.push(['click', testId]); if (testId === 'session-password-change') publicMethods.dialogOpen = true; },
        async hover() { calls.push(['hover', testId]); },
        async textContent() { calls.push(['public-text', testId, child]); return texts.get(child ? `${testId}/${child}` : testId); },
        locator(selector) { assert([':scope > strong', ':scope > span'].includes(selector)); return make(selector, filter); },
        filter(options) { assert.deepEqual(Object.keys(options), ['hasText']); return make(child, options); }
      }, { get(target, name) { if (name in target) return target[name]; throw Error(`forbidden locator member ${String(name)}`); } });
      return make();
    },
    emit({ pathname = '/api/system/managed-users/candidate_warehouse/password', method = 'PUT', status = 200,
      responseOrigin = origin, search = '', emitRequest = true, requestOnly = false, requestToken,
      finishDelayMs = 0, finishResult = null } = {}) {
      const request = requestToken || new Proxy({ method() { return method; }, url() { return `${responseOrigin}${pathname}${search}`; } }, {
        get(target, name) { if (['method', 'url'].includes(name)) return target[name]; throw Error(`forbidden request member ${String(name)}`); }
      });
      if (emitRequest) for (const listener of requestListeners) listener(request);
      if (requestOnly) return request;
      const response = new Proxy({ url() { return `${responseOrigin}${pathname}${search}`; }, request() { return request; }, status() { return status; },
        async finished() {
          calls.push(['response-finished-start']);
          if (finishDelayMs) await new Promise(resolve => setTimeout(resolve, finishDelayMs));
          calls.push(['response-finished-end']); return finishResult;
        }
      }, {
        get(target, name) { if (name in target) return target[name]; throw Error(`forbidden response member ${String(name)}`); }
      });
      for (const listener of listeners) listener(response);
      return request;
    }
  };
  return new Proxy(publicMethods, { get(target, name) {
    if (name in target) return target[name]; throw Error(`forbidden page member ${String(name)}`);
  } });
}
function options(page, changes = {}) {
  return { stepId: 'manual_candidate_01', kind: 'admin-reset', actor, target: user,
    trustedDriver: { publicBinding: { runId: 'offline_fixture_only', frontendOrigin: origin, responseOrigin: origin },
      async assertBoundPage(_page, scope) { page.calls.push(['trusted-driver-port', scope.stepId]); } },
    timeoutMs: 300, expectedHttpStatus: 200,
    onReady(checkpoint) { page.calls.push(['ready', checkpoint.stepId]);
      page.texts.set('user-management-message', '密码已重置'); page.emit(); },
    async waitForHumanCompletion(checkpoint) { return { stepId: checkpoint.stepId, completedBy: 'user', completed: true }; },
    ...changes };
}
const rejectCode = (promise, code) => assert.rejects(promise, error => error.code === code && error.message === code);

test('import exposes only a nonstarting function and no runtime dependencies', async () => {
  const source = await readFile(new URL('./helpers/regression-manual-password-step.mjs', import.meta.url), 'utf8');
  assert(!/^import\s/m.test(source));
  assert(!/\.(fill|inputValue|evaluate|cookies|postData|postDataJSON|headers|json|body|storageState|screenshot|launch)\(/.test(source));
});
test('reset observes response metadata, exact public target and explicit user completion', async () => {
  const page = fakePage(), result = await awaitManualPasswordStep(page, options(page));
  assert.deepEqual(result.http, { method: 'PUT', pathname: `/api/system/managed-users/${user.username}/password`, status: 200 });
  assert.equal(result.status, 'MANUAL_OBSERVATION_COMPLETE');
  assert.equal(result.originalScriptPass, false); assert.equal(result.fullPass, false);
  assert.equal(result.runtimeAuthorizationProvenByAdapter, false);
  assert.equal(result.userCompletionRecordMatched, true); assert.equal(result.humanActorProvenByAdapter, false);
  assert.equal(page.listeners.size, 0); assert.equal(page.requestListeners.size, 0);
  assert(!page.calls.some(([op, id]) => op === 'click' && /submit|confirm|save|reset-password/.test(id)));
  assert(page.calls.findIndex(([op]) => op === 'ready') > page.calls.findIndex(([op]) => op === 'trusted-driver-port'));
});
for (const [name, target] of [['ADMIN role', { ...user, roleCode: 'ADMIN' }],
  ['lowercase admin role', { ...user, roleCode: 'admin' }],
  ['ADMIN public role', { ...user, roleName: '系统管理员' }], ['literal admin', { ...user, username: 'ADMIN' }],
  ['self reset', { ...user, username: actor.username }]]) {
  test(`forbids ${name} before page effects`, async () => {
    const page = fakePage(); await rejectCode(awaitManualPasswordStep(page, options(page, { target })), 'MANUAL_RESET_TARGET_FORBIDDEN');
    assert.equal(page.calls.length, 0);
  });
}
test('refuses JSON authorization bits as options', async () => {
  const page = fakePage(); await rejectCode(awaitManualPasswordStep(page, options(page, { binding: { authorized: true } })), 'MANUAL_OPTIONS_NOT_PUBLIC');
  assert.equal(page.calls.length, 0);
});
test('refuses missing trusted driver before page effects', async () => {
  const page = fakePage(); await rejectCode(awaitManualPasswordStep(page, options(page, { trustedDriver: { authorized: true } })), 'MANUAL_DRIVER_UNBOUND');
  assert.equal(page.calls.length, 0);
});
test('boolean-returning guard cannot act as an enforcement port', async () => {
  const page = fakePage(), config = options(page); config.trustedDriver.assertBoundPage = async () => true;
  await rejectCode(awaitManualPasswordStep(page, config), 'MANUAL_DRIVER_ENFORCEMENT_PORT_INVALID');
  assert.equal(page.calls.length, 0);
});
test('refuses secret options without reading them', async () => {
  const page = fakePage(), config = options(page);
  Object.defineProperty(config, 'password', { enumerable: true, get() { throw Error('password read'); } });
  await rejectCode(awaitManualPasswordStep(page, config), 'MANUAL_OPTIONS_NOT_PUBLIC');
});
for (const [label, value] of [['formal frontend', 'http://127.0.0.1:5173'], ['formal API', 'http://127.0.0.1:8080'],
  ['Postgres port', 'http://127.0.0.1:5432'], ['Redis port', 'http://127.0.0.1:6379'],
  ['fixed regression DB port', 'http://127.0.0.1:25432'], ['DNS localhost', 'http://localhost:19317'],
  ['IPv6 localhost', 'http://[::1]:19317'], ['invalid high port', 'http://127.0.0.1:65536'],
  ['external origin', 'http://example.test:19317'], ['URL credentials', 'http://test:secret@127.0.0.1:19317'],
  ['query', `${origin}/?data=opaque`], ['hash', `${origin}/#opaque`]]) {
  test(`refuses ${label}`, async () => {
    const page = fakePage(), config = options(page); config.trustedDriver.publicBinding.frontendOrigin = value;
    await rejectCode(awaitManualPasswordStep(page, config), 'MANUAL_ORIGIN_INVALID'); assert.equal(page.calls.length, 0);
  });
}
for (const [child, bad] of [[':scope > strong', '错误选中姓名'], [':scope > span', 'wrong_selected_user']]) {
  test(`wrong selected reset ${child} blocks before ready`, async () => {
    const page = fakePage(); page.texts.set(`user-management-summary/${child}`, bad);
    await rejectCode(awaitManualPasswordStep(page, options(page)), 'MANUAL_PUBLIC_STATE_MISMATCH');
    assert(!page.calls.some(([op]) => op === 'ready'));
  });
}
test('wrong public target role blocks before ready', async () => {
  const page = fakePage(); page.texts.set(`managed-user-${user.username}/:scope > span`, `${user.username} / 系统管理员 / 启用`);
  await rejectCode(awaitManualPasswordStep(page, options(page)), 'MANUAL_RESET_TARGET_MISMATCH');
});
for (const ack of [true, { stepId: 'other', completedBy: 'user', completed: true },
  { stepId: 'manual_candidate_01', completedBy: 'agent', completed: true },
  { stepId: 'manual_candidate_01', completedBy: 'user', completed: false }]) {
  test(`invalid completion ${JSON.stringify(ack)} fails despite HTTP200`, async () => {
    const page = fakePage(); await rejectCode(awaitManualPasswordStep(page, options(page, { waitForHumanCompletion: async () => ack })), 'MANUAL_USER_COMPLETION_REQUIRED');
  });
}
test('HTTP wrong status cannot pass with user ACK', async () => {
  const page = fakePage(); await rejectCode(awaitManualPasswordStep(page, options(page, { onReady() { page.emit({ status: 403 }); } })), 'MANUAL_RESPONSE_STATUS_MISMATCH');
});
test('HTTP success without matching final public state fails at deadline', async () => {
  const page = fakePage(); page.texts.set('user-management-message', '等待处理');
  await rejectCode(awaitManualPasswordStep(page, options(page, { timeoutMs: 30, onReady() { page.emit(); } })), 'MANUAL_STEP_TIMEOUT');
});
test('duplicate matching manual submissions fail', async () => {
  const page = fakePage(); await rejectCode(awaitManualPasswordStep(page, options(page, { onReady() { page.emit(); page.emit(); } })), 'MANUAL_REQUEST_DUPLICATE');
});
test('wrong origin/path/method do not satisfy expected response; deadline fails', async () => {
  const page = fakePage(); await rejectCode(awaitManualPasswordStep(page, options(page, { timeoutMs: 30,
    onReady() { page.emit({ responseOrigin: 'http://127.0.0.1:19318' }); page.emit({ pathname: '/api/system/password' }); page.emit({ method: 'POST' }); } })), 'MANUAL_STEP_TIMEOUT');
  assert.equal(page.listeners.size, 0);
});
test('missing ACK times out and late ACK does not resume page operations', async () => {
  const page = fakePage(); let release;
  const pending = awaitManualPasswordStep(page, options(page, { timeoutMs: 30, waitForHumanCompletion: () => new Promise(resolve => { release = resolve; }) }));
  await rejectCode(pending, 'MANUAL_STEP_TIMEOUT'); const calls = page.calls.length;
  release({ stepId: 'manual_candidate_01', completedBy: 'user', completed: true });
  await new Promise(resolve => setTimeout(resolve, 10)); assert.equal(page.calls.length, calls); assert.equal(page.listeners.size, 0);
});
test('only one active manual step may observe a page', async () => {
  const page = fakePage(); let release;
  const first = awaitManualPasswordStep(page, options(page, { waitForHumanCompletion: () => new Promise(resolve => { release = resolve; }) }));
  await new Promise(resolve => setTimeout(resolve, 0));
  await rejectCode(awaitManualPasswordStep(page, options(page)), 'MANUAL_PAGE_ALREADY_WAITING');
  release({ stepId: 'manual_candidate_01', completedBy: 'user', completed: true }); await first;
});
for (const kind of ['initial-login', 'post-mutation-login']) {
  test(`${kind} navigates and waits; never handles an initial or new secret`, async () => {
    const page = fakePage(user); const result = await awaitManualPasswordStep(page, options(page, {
      kind, actor: user, target: undefined, onReady() { page.emit({ pathname: '/api/system/login', method: 'POST' }); }
    }));
    assert.equal(result.kind, kind); assert(page.calls.some(([op]) => op === 'goto'));
    assert(!page.calls.some(([op]) => op === 'click'));
  });
}
test('own change opens dialog and stops before all password controls', async () => {
  const page = fakePage(user); await awaitManualPasswordStep(page, options(page, {
    kind: 'own-change', actor: user, target: undefined,
    onReady() { page.texts.set('login-message', '密码已修改'); page.emit({ pathname: '/api/system/password' }); }
  }));
  assert.deepEqual(page.calls.filter(([op]) => op === 'click').map(([,id]) => id), ['session-account-menu', 'session-password-change']);
});
for (const [kind, pathname, message] of [['security-confirm', '/api/system/security-settings', '安全设置已保存'],
  ['provider-confirm', '/api/system/notification-provider-settings', '通知供应商设置已保存']]) {
  test(`${kind} requires human confirmation and matching public message`, async () => {
    const page = fakePage(); await awaitManualPasswordStep(page, options(page, {
      kind, target: undefined, publicMessage: message,
      onReady() { page.texts.set(kind === 'security-confirm' ? 'security-settings-message' : 'notification-provider-message', message); page.emit({ pathname }); }
    }));
    assert(!page.calls.some(([op,id]) => op === 'click' && /save/.test(id)));
  });
}
test('document void uses exact bound path and public VOID status', async () => {
  const page = fakePage(user); await awaitManualPasswordStep(page, options(page, {
    kind: 'document-void', actor: user, target: undefined, document: { type: 'salesReturn', billNo: 'XSTH_CANDIDATE_01' },
    onReady() { page.texts.set('document-status', '已作废'); page.emit({ method: 'POST', pathname: '/api/document-lifecycle/salesReturn/XSTH_CANDIDATE_01/void' }); }
  }));
  assert.deepEqual(page.calls.filter(([op]) => op === 'click').map(([,id]) => id), ['void-document']);
});
test('unsupported void negative has no page side effects', async () => {
  const page = fakePage(user); await rejectCode(awaitManualPasswordStep(page, options(page, {
    kind: 'document-void-rejected', actor: user, target: undefined, expectedHttpStatus: 409,
    document: { type: 'salesOrder', billNo: 'XSDD_CANDIDATE_01' }, publicMessage: '禁止作废'
  })), 'MANUAL_VOID_REJECTION_PUBLIC_SURFACE_UNBOUND'); assert.equal(page.calls.length, 0);
});
test('response URL query is discarded and arbitrary driver errors are sanitized', async () => {
  const page = fakePage(); const result = await awaitManualPasswordStep(page, options(page, {
    onReady() { page.texts.set('user-management-message', '密码已重置'); page.emit({ search: '?opaque_do_not_capture=secret' }); }
  }));
  assert(!JSON.stringify(result).includes('opaque')); assert(!JSON.stringify(result).includes('secret'));
  const config = options(page); config.trustedDriver.assertBoundPage = async () => { throw Error('private request body and cookie'); };
  await rejectCode(awaitManualPasswordStep(page, config), 'MANUAL_DRIVER_OR_PAGE_FAILURE');
});

for (const status of [200, 401, 403, 409]) {
  test(`own-change rejection refuses unsupportedHTTP${status} before effects`, async () => {
    const page = fakePage(user); await rejectCode(awaitManualPasswordStep(page, options(page, {
      kind: 'own-change-rejected', actor: user, target: undefined,
      expectedHttpStatus: status, publicMessage: '拒绝修改'
    })), 'MANUAL_EXPECTATION_INVALID'); assert.equal(page.calls.length, 0);
  });
}
test('own-change business rejection supports400 dialog surface', async () => {
  const page = fakePage(user);
  await awaitManualPasswordStep(page, options(page, {
    kind: 'own-change-rejected', actor: user, target: undefined,
    expectedHttpStatus: 400, publicMessage: '新密码不能与当前密码相同',
    onReady() { page.texts.set('password-message', '新密码不能与当前密码相同'); page.emit({ pathname: '/api/system/password', status: 400 }); }
  }));
});
test('delayed visibility result cannot click after deadline', async () => {
  const page = fakePage(user); page.isVisibleDelayMs = 65;
  await rejectCode(awaitManualPasswordStep(page, options(page, {
    kind: 'own-change', actor: user, target: undefined, timeoutMs: 20,
    onReady() { throw Error('late ready must not occur'); }
  })), 'MANUAL_STEP_TIMEOUT');
  await new Promise(resolve => setTimeout(resolve, 75));
  assert(!page.calls.some(([op]) => op === 'click' || op === 'hover' || op === 'goto'));
  assert.equal(page.listeners.size, 0); assert.equal(page.requestListeners.size, 0);
});
test('pre-ready pending request response cannot stand in for current manual step', async () => {
  const page = fakePage(), config = options(page, { timeoutMs: 30 }); let old;
  config.trustedDriver.assertBoundPage = async () => { if (!old) old = page.emit({ requestOnly: true }); };
  config.onReady = () => { page.emit({ emitRequest: false, requestToken: old }); };
  await rejectCode(awaitManualPasswordStep(page, config), 'MANUAL_STEP_TIMEOUT');
  assert(!page.calls.some(([op]) => op === 'response-finished-start'));
});
test('old response ignored while one matching post-ready request may complete', async () => {
  const page = fakePage(), config = options(page); let old;
  config.trustedDriver.assertBoundPage = async () => { if (!old) old = page.emit({ requestOnly: true }); };
  config.onReady = () => { page.texts.set('user-management-message', '密码已重置'); page.emit({ emitRequest: false, requestToken: old }); page.emit(); };
  const result = await awaitManualPasswordStep(page, config); assert.equal(result.http.status, 200);
  assert.equal(page.calls.filter(([op]) => op === 'response-finished-start').length, 1);
});
test('duplicate response for the same admitted request fails', async () => {
  const page = fakePage(); await rejectCode(awaitManualPasswordStep(page, options(page, {
    onReady() { const request = page.emit(); page.emit({ requestToken: request, emitRequest: false }); }
  })), 'MANUAL_RESPONSE_DUPLICATE');
});
test('HTTP headers alone cannot finish step; failed response completion fails', async () => {
  const page = fakePage(); await rejectCode(awaitManualPasswordStep(page, options(page, {
    onReady() { page.emit({ finishResult: Error('transport-private-data-not-captured') }); }
  })), 'MANUAL_RESPONSE_INCOMPLETE');
});
test('pending response completion times out without late public reads', async () => {
  const page = fakePage(); await rejectCode(awaitManualPasswordStep(page, options(page, {
    timeoutMs: 20, onReady() { page.emit({ finishDelayMs: 65 }); }
  })), 'MANUAL_STEP_TIMEOUT'); const calls = page.calls.length;
  await new Promise(resolve => setTimeout(resolve, 75));
  const later = page.calls.slice(calls); assert.deepEqual(later.map(([op]) => op), ['response-finished-end']);
});
test('finished response then delayed new public message is awaited', async () => {
  const page = fakePage(); page.texts.set('user-management-message', '旧的公开提示'); let changed = false;
  await awaitManualPasswordStep(page, options(page, {
    onReady() {
      page.emit({ finishDelayMs: 15 });
      setTimeout(() => { changed = true; page.texts.set('user-management-message', '密码已重置'); }, 35);
    }
  }));
  assert.equal(changed, true);
  assert(page.calls.findIndex(([op]) => op === 'response-finished-end')
    < page.calls.findLastIndex(([op,id]) => op === 'public-text' && id === 'user-management-message'));
});
test('document status transition after HTTP completion is awaited', async () => {
  const page = fakePage(user); page.texts.set('document-status', '草稿'); let changed = false;
  await awaitManualPasswordStep(page, options(page, {
    kind: 'document-void', actor: user, target: undefined,
    document: { type: 'salesReturn', billNo: 'XSTH_CANDIDATE_02' },
    onReady() {
      page.emit({ method: 'POST', pathname: '/api/document-lifecycle/salesReturn/XSTH_CANDIDATE_02/void' });
      setTimeout(() => { changed = true; page.texts.set('document-status', '已作废'); }, 20);
    }
  })); assert.equal(changed, true);
});
test('pre-existing identical reset success fails before ready', async () => {
  const page = fakePage(); page.texts.set('user-management-message', '密码已重置，待处理找回申请已标记完成');
  await rejectCode(awaitManualPasswordStep(page, options(page)), 'MANUAL_PUBLIC_STATE_STALE');
  assert(!page.calls.some(([op]) => op === 'ready' || op === 'response-finished-start'));
  assert.equal(page.listeners.size, 0); assert.equal(page.requestListeners.size, 0);
});
test('pre-existing identical rejection cannot stand in for new business refusal', async () => {
  const page = fakePage(user); page.texts.set('password-message', '新密码不能与当前密码相同');
  await rejectCode(awaitManualPasswordStep(page, options(page, {
    kind: 'own-change-rejected', actor: user, target: undefined, expectedHttpStatus: 400,
    publicMessage: '新密码不能与当前密码相同', onReady() { throw Error('stale ready must not occur'); }
  })), 'MANUAL_PUBLIC_STATE_STALE');
});
test('late fresh-surface visibility cannot proceed after timeout', async () => {
  const page = fakePage(); page.isVisibleDelayMs = 65;
  await rejectCode(awaitManualPasswordStep(page, options(page, { timeoutMs: 20 })), 'MANUAL_STEP_TIMEOUT');
  const calls = page.calls.length; await new Promise(resolve => setTimeout(resolve, 75));
  assert.equal(page.calls.length, calls); assert(!page.calls.some(([op]) => op === 'ready'));
});
