import assert from 'node:assert/strict';

// Retain only the provider-owned opaque handle and public session identity.
// Losing either proof requires handoff; this helper cannot create a login.
export function createA142AdminSessionReuse({ manual }) {
  let baseline = null;
  const refuse = reason => {
    const code = `A142_ADMIN_REUSE_${reason}_HANDOFF_REQUIRED`;
    throw Object.assign(new Error(code), { code });
  };
  const same = (actual, expected, reason) => {
    try { assert.deepEqual(actual, expected); } catch { refuse(reason); }
  };
  const bound = (actor, handle) => {
    if (!handle || typeof handle !== 'object' || manual.actorHandles.get(actor.username) !== handle) refuse('HANDLE_LOST');
  };
  async function observe({ actor, handle, accountSetCode }) {
    bound(actor, handle);
    let response;
    try {
      response = await actor.request(handle, '/api/system/session', { method: 'GET', timeoutMs: 10000 });
    } catch { refuse('SESSION_UNPROVEN'); }
    bound(actor, handle);
    if (response?.status !== 200 || response.bodyFinished !== true) refuse('SESSION_UNPROVEN');
    let session;
    try { session = JSON.parse(response.text); } catch { refuse('SESSION_UNPROVEN'); }
    if (session?.authenticated !== true) refuse('SESSION_EXPIRED');
    const account = actor.accountSets.find(value => value.code === accountSetCode);
    if (!account || actor.roleCode !== 'ADMIN') refuse('IDENTITY_DRIFT');
    const identity = {
      username: session.user?.username, roleCode: session.user?.roleCode,
      name: session.user?.name, role: session.user?.role
    };
    same(identity, { username: actor.username, roleCode: 'ADMIN', name: actor.displayName, role: actor.expectedRole }, 'IDENTITY_DRIFT');
    const tenant = Object.fromEntries(['id', 'code', 'schemaName', 'databaseName'].map(key => [key, session.tenant?.[key]]));
    if (!Object.values(tenant).every(value => typeof value === 'string' && value.length > 0)) refuse('TENANT_DRIFT');
    same(tenant, Object.fromEntries(Object.keys(tenant).map(key => [key, account[key]])), 'TENANT_DRIFT');
    const permissions = session.user?.permissionCodes;
    if (!Array.isArray(permissions) || !permissions.every(value => typeof value === 'string') || new Set(permissions).size !== permissions.length) refuse('PERMISSIONS_DRIFT');
    return { identity, tenant, permissions: [...permissions].sort() };
  }
  return {
    async remember(input) {
      // Invalidate the old proof before observing a newly required login.
      baseline = null;
      const current = await observe(input);
      baseline = { handle: input.handle, ...current };
      return input.handle;
    },
    async reuse(input) {
      if (!baseline || input.handle !== baseline.handle) refuse('BASELINE_LOST');
      const current = await observe(input);
      same(current.identity, baseline.identity, 'IDENTITY_DRIFT');
      same(current.tenant, baseline.tenant, 'TENANT_DRIFT');
      same(current.permissions, baseline.permissions, 'PERMISSIONS_DRIFT');
      return input.handle;
    }
  };
}
