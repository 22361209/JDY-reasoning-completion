// Thin adapter for the existing bound manual runtime. It accepts public identities
// and opaque handles only; password fields, cookies and credentials never enter it.
export function createManualApiSessions({ manual, baseUrl }) {
  const current = new Map();
  const contexts = new Set();
  const browsers = new Set();
  let closePromise;
  const logoutPromises = new Map();
  const publicCloseCodes = new Set([
    "MANUAL_LOGOUT_STATUS_REFUSED", "MANUAL_BROWSER_CLOSURE_UNPROVEN",
    "MANUAL_CLIENT_CLOSURE_UNPROVEN", "MANUAL_RUNTIME_CLOSE_ERRORS",
    "MANUAL_CLOSE_FAILED", "MANUAL_CANCELLED", "ERR_ASSERTION",
    "A135_CLIENT_CLOSE_FAILED", "A135_RECEIPT_FAILED"
  ]);
  const fail = code => { throw Object.assign(new Error(code), { code }); };
  const publicActor = actor => {
    if (!actor || typeof actor.username !== "string" || !actor.username
        || typeof actor.roleCode !== "string" || !actor.roleCode) fail("MANUAL_PUBLIC_IDENTITY_REQUIRED");
    return { username: actor.username, roleCode: actor.roleCode };
  };
  const own = context => {
    if (!context || typeof context.close !== "function") fail("MANUAL_OWNED_CONTEXT_REQUIRED");
    contexts.add(context);
    const browser = context.browser?.();
    if (browser) browsers.add(browser);
    return context;
  };
  const adopt = async (key, actor, context, page = null, accountSetCode) => {
    if (closePromise) fail("MANUAL_SESSION_CLOSING");
    own(context); // Retain the client even when identity binding fails.
    const identity = publicActor(actor);
    const handle = await manual.opaqueOwnership("bind-browser-session", { actor: identity, context });
    if (!handle || typeof handle !== "object") fail("MANUAL_OPAQUE_SESSION_REQUIRED");
    if (typeof accountSetCode !== "string" || !accountSetCode) fail("MANUAL_ACCOUNT_SET_REQUIRED");
    const response = await manual.opaqueOwnership("request-with-session", {
      sessionHandle: handle, baseUrl, pathname: "/api/system/session", options: { method: "GET", timeoutMs: 10000 }
    });
    let session;
    try { session = JSON.parse(response.text); } catch { fail("MANUAL_PUBLIC_SESSION_REQUIRED"); }
    if (response.status !== 200 || session?.authenticated !== true
        || session.user?.username !== identity.username || session.user?.roleCode !== identity.roleCode
        || session.tenant?.code !== accountSetCode) fail("MANUAL_SESSION_SCOPE_MISMATCH");
    current.set(key, { handle, context, page, actor: identity, accountSetCode });
    return handle;
  };
  const open = async (key, actor, accountSetCode, kind = "initial-login") => {
    if (closePromise) fail("MANUAL_SESSION_CLOSING");
    const selector = { ...(actor.username ? { username: actor.username } : { roleCode: actor.roleCode }), accountSetCode };
    const page = await manual.boundPage(selector);
    own(page.context());
    // A role-only boundPage already waits for the human login inside the runtime.
    if (actor.username) await manual.login(page, actor.username, actor.expectedRole, kind);
    const identity = await manual.identity(page, selector);
    return adopt(key, identity, page.context(), page, accountSetCode);
  };
  const record = key => {
    const row = current.get(key);
    if (!row) fail("MANUAL_OWNED_SESSION_REQUIRED");
    return row;
  };
  const request = (handle, pathname, options = {}, cleanup = false) =>
    manual.opaqueOwnership(cleanup ? "cleanup.request-with-session" : "request-with-session",
      { sessionHandle: handle, baseUrl, pathname, options });
  const logout = key => {
    if (logoutPromises.has(key)) return logoutPromises.get(key);
    const row = current.get(key);
    if (!row) return Promise.resolve();
    // Cache before any callback; rejection remains cached and cannot submit a
    // second logout from the leaf finally, closeAll, or a concurrent caller.
    const promise = Promise.resolve().then(async () => {
      const response = await request(row.handle, "/api/system/logout", { method: "POST" }, true);
      if (response.status !== 200 || response.bodyFinished !== true) fail("MANUAL_LOGOUT_STATUS_REFUSED");
      current.delete(key);
      contexts.delete(row.context);
      return response;
    });
    logoutPromises.set(key, promise);
    return promise;
  };
  const closeAll = () => {
    if (closePromise) return closePromise;
    // Lock before invoking any external callback, including synchronous reentry.
    closePromise = Promise.resolve().then(async () => {
      const errors = [];
      const note = (phase, error) => {
        // Never execute an error getter or project arbitrary third-party text.
        let code;
        try { code = Object.getOwnPropertyDescriptor(error, "code")?.value; } catch {}
        errors.push(Object.freeze({phase,code:publicCloseCodes.has(code) ? code : "MANUAL_CLIENT_OPERATION_FAILED"}));
      };
      for (const key of [...current.keys()]) {
        try { await logout(key); } catch (error) { note("logout", error); }
      }
      let directClosed = true;
      for (const context of contexts) {
        try {
          const browser = context.browser?.();
          if (!browser || (browser.isConnected() && browser.contexts().includes(context))) await context.close();
        } catch (error) { directClosed = false; note("context close", error); }
      }
      for (const browser of browsers) {
        try {
          if (browser.isConnected()) await browser.close();
          if (browser.isConnected()) fail("MANUAL_BROWSER_CLOSURE_UNPROVEN");
        } catch (error) { directClosed = false; note("browser close", error); }
      }
      let runtimeClosed = false;
      try {
        const receipt = await manual.opaqueOwnership("cleanup.close-owned-browser-contexts", {});
        if (receipt?.resourcesRemaining !== 0 || !Array.isArray(receipt.errors)) fail("MANUAL_CLIENT_CLOSURE_UNPROVEN");
        for (const error of receipt.errors) note("runtime close", error);
        if (receipt.errors.length) fail("MANUAL_RUNTIME_CLOSE_ERRORS");
        runtimeClosed = true;
      } catch (error) { note("runtime close", error); }
      let disconnected = false;
      try { disconnected = [...browsers].every(browser => !browser.isConnected()); }
      catch (error) { directClosed = false; note("browser verification", error); }
      const result = () => Object.freeze({clientsClosed:directClosed && runtimeClosed && disconnected && errors.length === 0,
        directClosed,runtimeClosed,errors:Object.freeze([...errors])});
      if (typeof manual.recordClientCloseOutcome === "function") {
        try { await manual.recordClientCloseOutcome(result()); }
        catch (error) {
          note("close outcome", error);
          // The native hook marks retain before persistence. A final failed
          // receipt also reaches hooks whose first call itself failed.
          try { await manual.recordClientCloseOutcome(result()); }
          catch (error) { note("close outcome retention", error); }
        }
      }
      const receipt = result(), clientsClosed = receipt.clientsClosed;
      if (clientsClosed) { contexts.clear(); current.clear(); }
      return receipt;
    });
    return closePromise;
  };
  return Object.freeze({ open, adopt, own, request, logout, closeAll, record,
    handle: key => record(key).handle,
    forget: handle => { for (const [key, row] of current) if (row.handle === handle) current.delete(key); },
    retains: context => [...current.values()].some(row => row.context === context) });
}
