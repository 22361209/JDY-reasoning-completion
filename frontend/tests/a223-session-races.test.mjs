import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import nodeTest from "node:test";
import vm from "node:vm";

const frontend = path.resolve(import.meta.dirname, "..");
const require = createRequire(path.join(frontend, "package.json"));
const ts = require("typescript");
const vue = require("vue");
const sessionPath = path.join(frontend, "src/modules/shell/useShellSession.ts");
const sessionUrl = "/api/system/session";
const accountSetsUrl = "/api/system/account-sets";
const logoutUrl = "/api/system/logout";
const expiredEvent = "jdy:session-expired";
const test = (name, run) => nodeTest(name, { timeout: 10_000 }, run);
const flush = async () => { await new Promise(setImmediate); await vue.nextTick(); };
const plain = (value) => JSON.parse(JSON.stringify(value));

function remote(username = "alice", name = username) {
  return {
    authenticated: true,
    user: { username, name, role: "Test role", roleCode: "TEST", permissionCodes: [`${username}.read`] },
    tenant: { code: `tenant-${username}`, name: `Tenant ${username}`, id: `id-${username}`, environment: "test", initialized: true },
    period: { accounting: "2026-10", business: "2026-10" }
  };
}

// Use real Vue mounting/unmounting, stores and systemApi parsing. Only the browser
// host and HTTP transport are replaced; lifecycle hooks and composable code are not.
function harness(t) {
  const requests = [], broadcasts = [], errors = [], instances = [];
  const window = new EventTarget();
  window.location = { origin: "http://session-test.local" };
  window.fetch = (input, init) => new Promise((resolve, reject) => requests.push({
    url: new URL(typeof input === "string" || input instanceof URL ? String(input) : input.url, window.location.origin).pathname,
    method: (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase(),
    resolve, reject, claimed: false
  }));
  const context = vm.createContext({
    window, URL, Request, Response, CustomEvent,
    fetch: (...args) => window.fetch(...args),
    localStorage: { setItem: (key, value) => broadcasts.push({ key, ...JSON.parse(value) }) }
  });
  const cache = new Map();
  function load(file) {
    if (cache.has(file)) return cache.get(file).exports;
    const sourcePath = file === sessionPath && process.env.A223_SESSION_SOURCE ? process.env.A223_SESSION_SOURCE : file;
    const source = readFileSync(sourcePath, "utf8");
    const compiled = ts.transpileModule(source, {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS }
    }).outputText;
    const module = { exports: {} };
    cache.set(file, module);
    const localRequire = (id) => id.startsWith(".") ? load(path.resolve(path.dirname(file), `${id}.ts`)) : require(id);
    vm.runInContext(`(function(require, module, exports) { ${compiled}\n})`, context, { filename: file })(localRequire, module, module.exports);
    return module.exports;
  }
  const { useShellSession } = load(sessionPath);
  const store = load(path.join(frontend, "src/stores/session.ts")).useSessionStore();
  const tabs = load(path.join(frontend, "src/stores/tabs.ts")).useTabStore();
  const renderer = vue.createRenderer({
    createElement: (tag) => ({ tag, children: [] }),
    createText: (text) => ({ text }), createComment: (text) => ({ text }),
    insert: (child, parent) => { child.parent = parent; parent.children.push(child); },
    remove: (child) => { child.parent.children.splice(child.parent.children.indexOf(child), 1); },
    setText: (node, text) => { node.text = text; }, setElementText: (node, text) => { node.text = text; },
    parentNode: (node) => node.parent, nextSibling: () => null, patchProp: () => {}
  });
  function mount() {
    const handles = { usernames: [], passwordMessages: [], resets: 0 };
    let shell;
    const app = renderer.createApp({ setup() {
      shell = useShellSession({
        loginPageRef: vue.ref({
          setUsername: (value) => handles.usernames.push(value),
          clearPassword: (value) => handles.passwordMessages.push(value)
        }),
        passwordChangeDialogRef: vue.ref({ resetPasswordForm: () => { handles.resets += 1; } })
      });
      return () => vue.h("div");
    } });
    app.config.errorHandler = (error) => errors.push(error);
    app.mount({ children: [] });
    let mounted = true;
    const instance = { shell, handles, stop() { if (mounted) { mounted = false; app.unmount(); } } };
    instances.push(instance);
    return instance;
  }
  function take(url, method = "GET") {
    const request = requests.find((item) => !item.claimed && item.url === url && item.method === method);
    assert.ok(request, `Missing ${method} ${url}; pending: ${requests.filter((item) => !item.claimed).map((item) => `${item.method} ${item.url}`)}`);
    request.claimed = true;
    return request;
  }
  async function respond(request, body = {}, status = 200) {
    request.resolve(new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));
    await flush();
  }
  async function authenticated(instance, username = "alice") {
    await respond(take(sessionUrl), remote(username));
    await respond(take(accountSetsUrl), { accountSets: [remote(username).tenant] });
    assert.equal(instance.shell.isAuthenticated.value, true);
    assert.equal(store.authenticatedUsername.value, username);
  }
  async function anonymous() {
    await respond(take(sessionUrl), { authenticated: false });
    await respond(take(accountSetsUrl), { accountSets: [{ code: "PUBLIC", name: "Public tenant" }] });
  }
  async function login(instance, username = "bob") {
    const completion = instance.shell.handleLoginSuccess(remote(username));
    await respond(take(accountSetsUrl), { accountSets: [remote(username).tenant] });
    await completion;
  }
  function snapshot(instance) {
    return plain({
      authenticated: instance.shell.isAuthenticated.value, message: instance.shell.loginPageMessage.value,
      user: store.authenticatedUsername.value, name: store.userName.value, epoch: store.loginEpoch.value,
      permissions: store.permissionCodes.value, tenant: store.accountSetCode.value,
      accountSets: instance.shell.accountSets.value, publicChoices: instance.shell.loginAccountSets.value,
      handles: instance.handles, broadcasts, activeTab: tabs.activeTabId.value
    });
  }
  function storage(reason = "logout") {
    const event = new Event("storage");
    Object.assign(event, { key: "jdy:session-invalidation", newValue: JSON.stringify({ reason }) });
    window.dispatchEvent(event);
  }
  t.after(() => { instances.forEach((instance) => instance.stop()); assert.deepEqual(errors, []); });
  return { window, requests, broadcasts, store, tabs, mount, take, respond, authenticated, anonymous, login, snapshot, storage,
    focus: () => window.dispatchEvent(new Event("focus")), expire: () => window.dispatchEvent(new CustomEvent(expiredEvent)) };
}

test("mounted authenticated bootstrap and same-user focus preserve loginEpoch contracts", async (t) => {
  const h = harness(t), instance = h.mount();
  await h.authenticated(instance);
  assert.equal(h.store.loginEpoch.value, 1);
  assert.deepEqual(plain(instance.shell.accountSets.value), [remote().tenant]);
  h.focus(); await h.respond(h.take(sessionUrl), remote("alice", "Updated Alice"));
  assert.equal(h.store.userName.value, "Updated Alice");
  assert.equal(h.store.loginEpoch.value, 1);
  await h.login(instance, "alice");
  assert.equal(h.store.loginEpoch.value, 2);
});

for (const stage of ["session", "account-sets"]) {
  test(`bootstrap ${stage} completion cannot overwrite a newer login`, async (t) => {
    const h = harness(t), instance = h.mount();
    let stale = h.take(sessionUrl);
    if (stage === "account-sets") { await h.respond(stale, remote()); stale = h.take(accountSetsUrl); }
    await h.login(instance);
    const expected = h.snapshot(instance);
    await h.respond(stale, stage === "session" ? remote() : { accountSets: [remote().tenant] });
    assert.deepEqual(h.snapshot(instance), expected);
    assert.equal(h.requests.filter((item) => !item.claimed).length, 0);
  });

  test(`bootstrap ${stage} completion cannot resurrect a logged-out session`, async (t) => {
    const h = harness(t), instance = h.mount();
    let stale = h.take(sessionUrl);
    if (stage === "account-sets") { await h.respond(stale, remote()); stale = h.take(accountSetsUrl); }
    const completion = instance.shell.logoutCurrentUser();
    await h.respond(h.take(logoutUrl, "POST"), {}, 204); await completion;
    await h.respond(h.take(accountSetsUrl), { accountSets: [] });
    const expected = h.snapshot(instance);
    await h.respond(stale, stage === "session" ? remote() : { accountSets: [remote().tenant] });
    assert.deepEqual(h.snapshot(instance), expected);
    assert.equal(instance.shell.isAuthenticated.value, false);
    assert.equal(h.requests.filter((item) => !item.claimed).length, 0);
  });
}

test("late anonymous bootstrap choices cannot replace a newer logged-out generation", async (t) => {
  const h = harness(t), instance = h.mount();
  await h.respond(h.take(sessionUrl), { authenticated: false });
  const staleChoices = h.take(accountSetsUrl);
  h.storage();
  await h.respond(h.take(accountSetsUrl), { accountSets: [{ code: "NEW", name: "New" }] });
  const expected = h.snapshot(instance);
  await h.respond(staleChoices, { accountSets: [{ code: "STALE", name: "Stale" }] });
  assert.deepEqual(h.snapshot(instance), expected);
  assert.equal(h.broadcasts.length, 0);
});

for (const response of [remote("alice", "Stale Alice"), { authenticated: false }]) {
  test(`late focus authenticated=${response.authenticated} cannot overwrite a new login`, async (t) => {
    const h = harness(t), instance = h.mount(); await h.authenticated(instance);
    h.focus(); const stale = h.take(sessionUrl);
    await h.login(instance);
    const expected = h.snapshot(instance);
    await h.respond(stale, response);
    assert.deepEqual(h.snapshot(instance), expected);
  });

  test(`overlapping focus authenticated=${response.authenticated} uses the newest request`, async (t) => {
    const h = harness(t), instance = h.mount(); await h.authenticated(instance);
    h.focus(); const first = h.take(sessionUrl);
    h.focus(); const second = h.take(sessionUrl);
    await h.respond(second, remote("alice", "Newest Alice"));
    const expected = h.snapshot(instance);
    await h.respond(first, response);
    assert.deepEqual(h.snapshot(instance), expected);
  });
}

test("a latest invalid focus response clears the session and older success cannot restore it", async (t) => {
  const h = harness(t), instance = h.mount(); await h.authenticated(instance);
  h.tabs.activeTabId.value = "private-tab";
  h.focus(); const first = h.take(sessionUrl);
  h.focus(); const second = h.take(sessionUrl);
  await h.respond(second, { authenticated: false });
  await h.respond(h.take(accountSetsUrl), { accountSets: [] });
  const expected = h.snapshot(instance);
  await h.respond(first, remote());
  assert.deepEqual(h.snapshot(instance), expected);
  assert.equal(instance.shell.isAuthenticated.value, false);
  assert.equal(h.store.masterDataSessionKey.value, "");
  assert.equal(h.tabs.activeTabId.value, "home");
  assert.equal(h.broadcasts.length, 0);
});

for (const action of ["logoutCurrentUser", "handlePasswordChanged"]) {
  test(`${action} invalidates focus immediately and suppresses checks while logout is pending`, async (t) => {
    const h = harness(t), instance = h.mount(); await h.authenticated(instance);
    h.focus(); const stale = h.take(sessionUrl);
    const previousEpoch = h.store.loginEpoch.value;
    const completion = instance.shell[action]();
    const logout = h.take(logoutUrl, "POST");
    assert.equal(h.store.masterDataSessionKey.value, "");
    assert.equal(h.store.loginEpoch.value, previousEpoch + 1);
    const count = h.requests.length; h.focus(); assert.equal(h.requests.length, count);
    await h.respond(stale, remote());
    assert.equal(h.store.authenticatedUsername.value, "");
    await h.respond(logout, {}, 204); await completion;
    await h.respond(h.take(accountSetsUrl), { accountSets: [] });
    assert.equal(instance.shell.isAuthenticated.value, false);
    assert.equal(h.store.loginEpoch.value, previousEpoch + 2);
    assert.equal(h.broadcasts.length, 1);
    assert.equal(h.broadcasts[0].reason, action === "logoutCurrentUser" ? "logout" : "password-changed");
    assert.equal(instance.handles.resets, 1);
  });

  test(`late ${action} completion cannot clear or broadcast over a newer login`, async (t) => {
    const h = harness(t), instance = h.mount(); await h.authenticated(instance);
    const completion = instance.shell[action]();
    const stale = h.take(logoutUrl, "POST");
    await h.login(instance);
    const expected = h.snapshot(instance);
    await h.respond(stale, {}, 204); await completion;
    assert.deepEqual(h.snapshot(instance), expected);
  });
}

test("overlapping login refreshes publish only the newest user's account sets and identity", async (t) => {
  const h = harness(t), instance = h.mount(); await h.anonymous();
  const first = instance.shell.handleLoginSuccess(remote("alice"));
  const stale = h.take(accountSetsUrl);
  await h.login(instance);
  const expected = h.snapshot(instance);
  await h.respond(stale, { accountSets: [remote().tenant] }); await first;
  assert.deepEqual(h.snapshot(instance), expected);
  assert.equal(h.store.loginEpoch.value, 1);
});

for (const invalidation of ["logout", "expired", "storage"]) {
  test(`login refresh cannot authenticate after ${invalidation} invalidates its generation`, async (t) => {
    const h = harness(t), instance = h.mount(); await h.anonymous();
    const login = instance.shell.handleLoginSuccess(remote());
    const stale = h.take(accountSetsUrl);
    if (invalidation === "logout") {
      const completion = instance.shell.logoutCurrentUser();
      await h.respond(h.take(logoutUrl, "POST"), {}, 204); await completion;
    } else if (invalidation === "expired") h.expire();
    else h.storage();
    await h.respond(h.take(accountSetsUrl), { accountSets: [] });
    const expected = h.snapshot(instance);
    await h.respond(stale, { accountSets: [remote().tenant] }); await login;
    assert.deepEqual(h.snapshot(instance), expected);
    assert.equal(instance.shell.isAuthenticated.value, false);
  });
}

test("a protected request's delayed 401 cannot expire a newer login, but a current 401 does", async (t) => {
  const h = harness(t), instance = h.mount(); await h.authenticated(instance);
  const oldFetch = h.window.fetch("/api/sales/orders"); const old = h.take("/api/sales/orders");
  await h.login(instance, "alice");
  const expected = h.snapshot(instance);
  await h.respond(old, {}, 401); await oldFetch;
  assert.deepEqual(h.snapshot(instance), expected);
  const currentFetch = h.window.fetch(new Request("http://session-test.local/api/sales/orders", { method: "POST" }));
  await h.respond(h.take("/api/sales/orders", "POST"), {}, 401); await currentFetch;
  assert.equal(instance.shell.isAuthenticated.value, false);
  assert.equal(h.broadcasts.length, 1);
  assert.equal(h.broadcasts[0].reason, "session-expired");
});

test("identity learned by focus also invalidates old protected requests without double-incrementing loginEpoch", async (t) => {
  const h = harness(t), instance = h.mount(); await h.authenticated(instance);
  const oldFetch = h.window.fetch("/api/sales/orders"); const old = h.take("/api/sales/orders");
  h.focus(); await h.respond(h.take(sessionUrl), remote("bob"));
  assert.equal(h.store.loginEpoch.value, 2);
  const expected = h.snapshot(instance);
  await h.respond(old, {}, 401); await oldFetch;
  assert.deepEqual(h.snapshot(instance), expected);
});

test("public 401s, non-API 401s and protected 403s preserve the active session", async (t) => {
  const h = harness(t), instance = h.mount(); await h.authenticated(instance);
  const expected = h.snapshot(instance);
  for (const [url, method, status] of [
    [sessionUrl, "GET", 401], [accountSetsUrl, "GET", 401], [logoutUrl, "POST", 401],
    ["/api/system/login", "POST", 401], ["/api/system/health", "GET", 401],
    ["/api/system/password-reset-requests", "POST", 401], ["/outside", "GET", 401], ["/api/sales/orders", "GET", 403]
  ]) {
    const completion = h.window.fetch(new URL(url, h.window.location.origin), { method });
    await h.respond(h.take(url, method), {}, status); await completion;
    assert.deepEqual(h.snapshot(instance), expected);
  }
});

for (const stage of ["bootstrap", "account-sets", "public-choices", "focus", "login", "logout", "password-change"]) {
  test(`unmount prevents late ${stage} results and event handlers from publishing`, async (t) => {
    const h = harness(t), instance = h.mount();
    let request, payload, completion;
    if (stage === "bootstrap") { request = h.take(sessionUrl); payload = remote(); }
    else if (stage === "account-sets" || stage === "public-choices") {
      await h.respond(h.take(sessionUrl), stage === "account-sets" ? remote() : { authenticated: false });
      request = h.take(accountSetsUrl); payload = { accountSets: [remote().tenant] };
    } else {
      await h.authenticated(instance);
      if (stage === "focus") { h.focus(); request = h.take(sessionUrl); payload = remote("bob"); }
      else if (stage === "login") {
        completion = instance.shell.handleLoginSuccess(remote("bob"));
        request = h.take(accountSetsUrl); payload = { accountSets: [remote("bob").tenant] };
      } else {
        completion = instance.shell[stage === "logout" ? "logoutCurrentUser" : "handlePasswordChanged"]();
        request = h.take(logoutUrl, "POST"); payload = {};
      }
    }
    instance.stop(); const expected = h.snapshot(instance), count = h.requests.length;
    h.focus(); h.expire(); h.storage();
    await h.respond(request, payload); await completion;
    const afterUnmount = [instance.shell.handleLoginSuccess(remote("carol")),
      instance.shell.logoutCurrentUser(), instance.shell.handlePasswordChanged()];
    assert.equal(h.requests.length, count);
    await Promise.all(afterUnmount);
    assert.deepEqual(h.snapshot(instance), expected);
    assert.equal(h.requests.length, count);
  });
}

test("the persistent fetch wrapper ignores pre-unmount 401s but expires the remounted shell's current session", async (t) => {
  const h = harness(t), first = h.mount(); await h.authenticated(first);
  const wrappedFetch = h.window.fetch;
  const oldFetch = h.window.fetch("/api/sales/orders"); const old = h.take("/api/sales/orders");
  first.stop(); const second = h.mount(); await h.authenticated(second, "bob");
  assert.equal(h.window.fetch, wrappedFetch);
  const expected = h.snapshot(second);
  await h.respond(old, {}, 401); await oldFetch;
  assert.deepEqual(h.snapshot(second), expected);
  const newFetch = h.window.fetch("/api/sales/orders");
  await h.respond(h.take("/api/sales/orders"), {}, 401); await newFetch;
  assert.equal(second.shell.isAuthenticated.value, false);
  assert.equal(second.handles.resets, 1);
  assert.equal(first.handles.resets, 0);
});
