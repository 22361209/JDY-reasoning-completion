import assert from 'node:assert/strict';

// The manual provider proves logout response completion and session=false before
// removing its opaque handle. A browser close alone never supplies that proof.
export function createA142SessionCloser({ manual, actorFixtures, browserContexts, bindBrowserSession, settleBrowserWrites, trackLogout }) {
  const uncertainActors = new Set();

  async function logoutBoundActor(actor, handle) {
    assert(actor && handle && typeof handle === 'object', 'A142_LOGOUT_BOUND_ACTOR_REQUIRED');
    assert(!uncertainActors.has(actor.username), 'A142_LOGOUT_OUTCOME_UNPROVEN');
    try {
      assert.equal(manual.actorHandles.get(actor.username), handle, 'A142_LOGOUT_HANDLE_LOST');
      const receipt = await trackLogout(actor.logout(handle));
      assert.equal(receipt?.status, 200, 'A142_LOGOUT_HTTP_FAILED');
      assert.equal(receipt.bodyFinished, true, 'A142_LOGOUT_BODY_UNFINISHED');
      assert(!manual.actorHandles.has(actor.username), 'A142_LOGOUT_SESSION_NOT_CLOSED');
      return receipt;
    } catch (error) {
      uncertainActors.add(actor.username);
      throw error;
    }
  }

  async function closeContext(context) {
    const actor = actorFixtures[browserContexts.get(context)];
    assert(actor, 'A142_BROWSER_ACTOR_REQUIRED');
    assert(!uncertainActors.has(actor.username), 'A142_LOGOUT_OUTCOME_UNPROVEN');
    try {
      await settleBrowserWrites();
      const handle = await bindBrowserSession(context);
      await logoutBoundActor(actor, handle);
      await context.close();
      browserContexts.delete(context);
    } catch (error) {
      uncertainActors.add(actor.username);
      throw error;
    }
  }

  async function logoutSessions() {
    const errors = [];
    for (const [username, handle] of [...manual.actorHandles]) {
      const actor = Object.values(actorFixtures).find(value => value.username === username);
      try { await logoutBoundActor(actor, handle); } catch (error) { errors.push(error); }
    }
    assert.equal(uncertainActors.size, 0, 'A142_RETAIN_UNPROVEN_LOGOUT');
    if (errors.length) throw new AggregateError(errors, 'A142_SESSION_LOGOUT_INCOMPLETE');
    assert.equal(manual.actorHandles.size, 0, 'A142_BOUND_SESSIONS_REMAIN');
  }

  async function closeBrowser(browser) {
    const errors = [];
    try { await settleBrowserWrites(); } catch (error) { errors.push(error); }
    if (errors.length === 0) {
      for (const context of [...browserContexts.keys()]) {
        try { await closeContext(context); } catch (error) { errors.push(error); }
      }
      // The browser also owns API-session contexts. Close every still-bound
      // actor before destroying it, including actors not used in the UI checks.
      try { await logoutSessions(); } catch (error) { errors.push(error); }
    }
    assert.equal(uncertainActors.size, 0, 'A142_RETAIN_UNPROVEN_LOGOUT');
    if (errors.length) throw new AggregateError(errors, 'A142_BROWSER_LOGOUT_INCOMPLETE');
    assert.equal(manual.actorHandles.size, 0, 'A142_BOUND_SESSIONS_REMAIN');
    await browser.close();
    assert(!browser.isConnected(), 'A142_BROWSER_NOT_CLOSED');
    browserContexts.clear();
  }

  return { closeContext, closeBrowser, logoutSessions };
}
