import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../tools/a224-document-adapters');
for (const task of ['a126', 'a142', 'a220']) {
  const manual = await import(pathToFileURL(path.join(root, task, 'scripts/document-manual-sessions.mjs')));
  for (const fault of ['none', 'tenant', 'remember', 'missing-option']) {
    test(`${task} public login binding ${fault}; password control is never accessed`, async () => {
      const seen = [];
      let tenant, remember = true;
      const page = { getByTestId(id) {
        seen.push(id);
        assert(['login-username', 'login-account-set', 'login-remember'].includes(id));
        return {
          fill: async value => assert.equal(value, 'r_owned_test'),
          selectOption: async value => { if (fault === 'missing-option') throw Error('OPTION_NOT_AVAILABLE'); tenant = fault === 'tenant' ? 'WRONG' : value; },
          inputValue: async () => tenant,
          uncheck: async () => { remember = fault === 'remember'; },
          isChecked: async () => remember
        };
      } };
      const action = manual.prepareDocumentLogin(page, { username: 'r_owned_test', accountSetCode: 'OWNED-TEST' });
      if (fault === 'none') { await action; assert.equal(tenant, 'OWNED-TEST'); assert.equal(remember, false); }
      else await assert.rejects(action, fault === 'tenant' ? /ACCOUNT_SET_DRIFT/ : fault === 'remember' ? /REMEMBER_NOT_DISABLED/ : /OPTION_NOT_AVAILABLE/);
      assert(!seen.includes('login-password'));
    });
  }

  const owner = await import(pathToFileURL(path.join(root, task, 'scripts/document-owned-actors.mjs')));
  for (const state of [{ live: false, scopes: 0 }, { live: true, scopes: 0 }, { live: false, scopes: 1 }, null, { live: false, scopes: '0' }]) {
    test(`${task} actual identity cleanup retains unproven/live server session ${JSON.stringify(state)}`, async () => {
      const runId = 'a'.repeat(32), statements = [], fenceEvents = [], manualCalls = [];
      const actors = owner.ACTOR_LABELS[task.toUpperCase()].map((label, i) => ({ label, username: `r_${task}_${runId}_${label.toLowerCase()}_${'b'.repeat(12)}`,
        userId: `00000000-0000-4000-a000-${String(i + 1).padStart(12, '0')}`, hashKey: label, roleCode: 'ADMIN' }));
      const actorRecords = new Map();
      const sql = statement => {
        statements.push(statement);
        if (statement.includes('FROM public.sys_account_set WHERE code=ANY')) return JSON.stringify([{ id: '00000000-0000-4000-a000-000000000999', code: 'BLD-TEST', schemaName: 'public', databaseName: 'offline' }]);
        if (statement.startsWith('SELECT (to_jsonb(u)')) return '{}';
        if (statement.startsWith('SELECT COALESCE(jsonb_agg(to_jsonb(r)')) return '[]';
        if (statement.startsWith('SELECT jsonb_agg(nspname')) return '["public"]';
        if (statement.startsWith("SELECT jsonb_build_object('live'")) return JSON.stringify(state);
        if (statement.startsWith('SELECT count(*) FROM public.sys_user')) return '0';
        assert(statement.startsWith('BEGIN;')); return '';
      };
      const m = { actorHandles: new Map(), boundPage: () => { manualCalls.push('new-page'); throw Error('FORBIDDEN_RELOGIN'); }, login: () => { manualCalls.push('login'); throw Error('FORBIDDEN_RELOGIN'); } };
      const fixtures = owner.createDocumentOwnedActors({ plan: { task: task.toUpperCase(), runId, apiOrigin: 'http://127.0.0.1:18999', actors },
        sql, fence: async (_actor, action) => { fenceEvents.push(action); assert.equal(action, 'CLOSE_AND_DRAIN'); return { state: 'CLOSED', activeCount: 0 }; },
        getManual: () => m, privateHashes: { [actors[0].hashKey]: '{pbkdf2-sha256-v1}' + '0'.repeat(96) }, actorRecords, persistSync: () => {} });
      const fixture = fixtures.createIsolatedAdminSessionFixture('http://127.0.0.1:18999', { label: actors[0].label });
      const valid = state?.live === false && state.scopes === 0;
      if (valid) assert.equal((await fixture.cleanup()).principalDeleted, true);
      else await assert.rejects(fixture.cleanup(), /DOCUMENT_(RETAIN_LIVE_SESSION_AFTER_FENCE|SESSION_STATE_UNPROVEN)/);
      assert.deepEqual(manualCalls, []);
      assert.deepEqual(fenceEvents, ['CLOSE_AND_DRAIN']);
      const deleteStatements = statements.filter(s => s.includes('DO $document_cleanup$'));
      assert.equal(deleteStatements.length, valid ? 1 : 0);
      if (valid) {
        assert(deleteStatements[0].includes("'last_session_replaced_at'"));
        assert(deleteStatements[0].includes('DOCUMENT_IDENTITY_CAS_OR_SESSION_DRIFT'));
        assert(!deleteStatements[0].includes("'display_name','enabled'"));
      } else assert.equal(actorRecords.size, 1);
    });
  }
}
