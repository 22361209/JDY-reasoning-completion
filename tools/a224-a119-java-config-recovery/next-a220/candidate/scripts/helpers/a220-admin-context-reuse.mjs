import assert from 'node:assert/strict';

// Retain only the one observed ADMIN context. No context creation, login,
// credential extraction or replacement-handle fallback is available here.
export function createA220AdminContextReuse({ manual, apiBase, frontend, drain, releaseLocks, isUnsafe, onFailure }) {
  let retained;
  const failed = error => { if (retained) retained.failed = true; onFailure(error); throw error; };
  const guarded = async action => { try { return await action(); } catch (error) { return failed(error); } };
  function current(actor) {
    assert(retained && retained.actor === actor, 'A220_ADMIN_REUSE_FOREIGN_ACTOR');
    assert(!retained.failed && !retained.closed && !retained.logoutAttempted && !isUnsafe(), 'A220_ADMIN_REUSE_HANDOFF_REQUIRED');
    const { page, context } = retained;
    assert(!page.isClosed() && page.context() === context && context.browser()?.isConnected(), 'A220_ADMIN_REUSE_CONTEXT_LOST');
    const pages = context.pages();
    assert.equal(pages.length, 1, 'A220_ADMIN_REUSE_PAGE_DRIFT');
    assert.equal(pages[0], page, 'A220_ADMIN_REUSE_PAGE_DRIFT');
    assert.equal(actor.username, retained.identity.username, 'A220_ADMIN_REUSE_ACTOR_DRIFT');
    assert.equal(actor.roleCode, 'ADMIN', 'A220_ADMIN_REUSE_ROLE_DRIFT');
    assert.equal(actor.expectedRole, retained.identity.role, 'A220_ADMIN_REUSE_ROLE_DRIFT');
    assert.equal(actor.defaultAccountSetCode, retained.account.code, 'A220_ADMIN_REUSE_ACCOUNT_DRIFT');
    if (retained.parked) assert.equal(page.url(), 'about:blank', 'A220_ADMIN_REUSE_PARKED_PAGE_DRIFT');
    else assert.equal(new URL(page.url()).origin, new URL(frontend).origin, 'A220_ADMIN_REUSE_PAGE_ORIGIN_DRIFT');
    return retained;
  }
  async function observe(actor) {
    const row = current(actor);
    const response = await manual.opaqueOwnership('request-with-session', {
      sessionHandle: row.handle, baseUrl: apiBase, pathname: '/api/system/session', options: { method: 'GET' }
    });
    assert.equal(response.status, 200, 'A220_ADMIN_REUSE_SESSION_FAILED');
    assert.equal(response.bodyFinished, true, 'A220_ADMIN_REUSE_SESSION_UNFINISHED');
    const session = JSON.parse(response.text);
    assert.equal(session.authenticated, true, 'A220_ADMIN_REUSE_SESSION_EXPIRED');
    for (const [key, value] of Object.entries(row.identity)) assert.equal(session.user?.[key], value, 'A220_ADMIN_REUSE_IDENTITY_DRIFT');
    for (const [key, value] of Object.entries(row.account)) assert.equal(session.tenant?.[key], value, 'A220_ADMIN_REUSE_ACCOUNT_DRIFT');
    assert(Array.isArray(session.user.permissionCodes) && session.user.permissionCodes.every(value => typeof value === 'string'), 'A220_ADMIN_REUSE_PERMISSION_UNPROVEN');
    const permissions = [...session.user.permissionCodes].sort();
    if (row.permissions) assert.deepEqual(permissions, row.permissions, 'A220_ADMIN_REUSE_PERMISSION_DRIFT');
    else row.permissions = permissions;
    current(actor); // Also reject a disconnect while the observation was pending.
    return { page: row.page, handle: row.handle };
  }
  return {
    has: actor => retained?.actor === actor,
    remember: (actor, page, handle) => guarded(async () => {
      assert(!retained, 'A220_ADMIN_REUSE_ALREADY_BOUND');
      const account = actor.accountSets.find(value => value.code === actor.defaultAccountSetCode);
      assert(account && actor.roleCode === 'ADMIN' && handle && typeof handle === 'object', 'A220_ADMIN_REUSE_BINDING_REQUIRED');
      retained = { actor, page, context: page.context(), handle, parked: false, failed: false, closed: false, logoutAttempted: false,
        identity: { username: actor.username, roleCode: 'ADMIN', role: actor.expectedRole, name: actor.displayName },
        account: Object.fromEntries(['id', 'code', 'schemaName', 'databaseName'].map(key => { assert.equal(typeof account[key], 'string'); return [key, account[key]]; })) };
      return observe(actor);
    }),
    verify: actor => guarded(() => observe(actor)),
    resume: actor => guarded(async () => {
      const binding = await observe(actor), row = current(actor);
      if (row.parked) {
        await row.page.goto(frontend, { waitUntil: 'networkidle' });
        row.parked = false;
        await row.page.getByTestId('content-area').waitFor();
        await drain(); await observe(actor);
      }
      return binding;
    }),
    park: (fixture, actor) => guarded(async () => {
      await drain(); await observe(actor); const row = current(actor);
      assert(!row.parked, 'A220_ADMIN_REUSE_STAGE_ALREADY_PARKED');
      // The original page is retained, but its old document, Vue callbacks,
      // listeners and lock heartbeat timers are destroyed before lock release.
      await row.page.goto('about:blank', { waitUntil: 'load' }); row.parked = true;
      await drain(); await releaseLocks(fixture, actor); await drain();
      await observe(actor);
    }),
    logout: (actor, { cleanup = false } = {}) => guarded(async () => {
      await drain(); await observe(actor); const row = current(actor);
      // A failed/unknown logout is terminal: cleanup must never repeat it.
      row.logoutAttempted = true;
      const response = await manual.opaqueOwnership(cleanup ? 'cleanup.request-with-session' : 'request-with-session', {
        sessionHandle: row.handle, baseUrl: apiBase, pathname: '/api/system/logout', options: { method: 'POST' }
      });
      assert.equal(response.status, 200, 'A220_ADMIN_REUSE_LOGOUT_FAILED');
      assert.equal(response.bodyFinished, true, 'A220_ADMIN_REUSE_LOGOUT_UNFINISHED');
      // The existing manual-session boundary proves session=false before close.
      assert(row.page.isClosed(), 'A220_ADMIN_REUSE_LOGOUT_CLOSURE_UNPROVEN');
      row.closed = true; return response;
    })
  };
}
