import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { runInNewContext } from "node:vm";
import test from "node:test";

const page = readFileSync("frontend/src/modules/system/auth/LoginPage.vue", "utf8");
const login = { authenticated: true, user: { username: "owner", name: "原名" }, tenant: { id: "A" } };
const access = { accountSets: [{ id: "A", status: "READY" }], current: { id: "A" } };
const fresh = { ...login, user: { username: "owner", name: "最新姓名" } };
const tick = () => new Promise(resolve => setImmediate(resolve));

function fixture(read) {
  let timer, message, disposed, mount;
  const listeners = {};
  const env = {
    watch() {},
    AbortController, AbortSignal, window: {
      removeEventListener() {}, addEventListener(name, handler) { listeners[name] = handler; }, fetch() {}
    },
    ref: value => ({ value }), computed: fn => ({ get value() { return fn(); } }),
    onMounted(fn) { mount = fn; }, onBeforeUnmount(fn) { disposed = fn; }, useTabStore: () => ({}),
    setTimeout(fn, ms) { assert.equal(ms, 15000); timer = fn; return fn; },
    clearTimeout(id) { if (timer === id) timer = undefined; },
    fetch: async (url, { signal }) => ({ ok: true, json: () => read(url, signal) }),
    auth: { loginCurrentUser: async () => login }, revealed: { value: false }
  };
  for (const file of ["services/systemApi","services/readWithin","stores/session","modules/shell/useShellSession"]) {
    const source = readFileSync("frontend/src/" + file + ".ts", "utf8");
    runInNewContext(stripTypeScriptTypes(source).replace(/^import [\s\S]*?;/gm, "").replace(/^export /gm, ""), env);
  }
  const shell = env.useShellSession({
    loginPageRef: { value: { setUsername() {}, clearPassword(value) { message = value; } } },
    passwordChangeDialogRef: {}
  });
  env.props = { completeLogin: shell.handleLoginSuccess };
  runInNewContext(page.slice(page.indexOf("const submitting ="), page.indexOf("defineExpose(")) +
    "\nglobalThis.busy = submitting;", env);
  return { shell, session: env.useSessionStore(), submit: env.submitLogin, busy: env.busy,
    observeChanges: async () => {
      // Start as an anonymous browser tab, then restore the actual GET helpers for login.
      const sessionRead = env.fetchSystemSession;
      env.fetchSystemSession = async () => ({ authenticated: false });
      env.fetchPublicAccountSetChoices = async () => [];
      await mount();
      env.fetchSystemSession = sessionRead;
      return () => listeners.storage({ key: "erp.account.changed" });
    },
    expire: () => timer(), cleared: () => !timer, message: () => message, dispose: disposed };
}

test("both login GET response bodies share a deadline and release the form on timeout", async () => {
  assert.match(page, /\.login-form button:not\(:disabled\)/);
  assert.match(page, /\.linear-button:not\(:disabled\):hover/);
  for (const blocked of ["/api/system/account-sets", "/api/system/session"]) {
    let signal;
    const app = fixture((url, current) => {
      if (url !== blocked) return access;
      signal = current;
      return new Promise(() => {});
    });
    const pending = app.submit();
    await tick();
    assert.equal(app.busy.value,true);
    assert.equal(signal.aborted,false);
    app.expire();
    await pending;
    assert.equal(signal.aborted,true);
    assert.equal(app.busy.value,false);
    assert.equal(app.cleared(),true);
    assert.match(app.message(),/超时.*重新登录/);
    assert.equal(app.shell.isAuthenticated.value,false);
    assert.equal(app.shell.accountSets.value.length,0);
  }
});

test("a newer login cancels stale reads and only applies the rechecked session", async () => {
  const late = Promise.withResolvers();
  let first;
  const app = fixture((url,signal) => {
    if (!first) { first = signal; return late.promise; }
    return url.endsWith("/session") ? fresh : access;
  });
  const pending = app.submit();
  await tick();
  await app.shell.handleLoginSuccess(login);
  await pending;
  assert.equal(first.aborted,true);
  assert.equal(app.busy.value,false);
  late.resolve({ ...access, accountSets: [] });
  await tick();
  assert.equal(app.session.userName.value,"最新姓名");
  assert.equal(app.shell.accountSets.value[0].id,"A");
  assert.equal(app.message(),undefined);
});

test("login rejects changed usernames, tenants and lost grants before publishing access", async () => {
  for (const [authorized, current] of [
    [access, { ...fresh, user: { username: "other" } }],
    [access, { ...fresh, tenant: { id: "B" } }],
    [{ ...access, current: { id: "B" } },fresh],
    [{ ...access, accountSets: [] },fresh],
    [access, { authenticated: false }]
  ]) {
    const app = fixture(url => url.endsWith("/session") ? current : authorized);
    await app.submit();
    assert.equal(app.busy.value,false);
    assert.equal(app.shell.accountSets.value.length,0);
    assert.equal(app.shell.isAuthenticated.value,false);
    assert.match(app.message(),/已变化.*重新登录/);
  }
});

test("unmount aborts a pending login body and releases its form without publishing", async () => {
  let signal;
  const app = fixture((url,current) => { signal = current; return new Promise(() => {}); });
  const pending = app.submit();
  await tick();
  app.dispose();
  await pending;
  assert.equal(signal.aborted,true);
  assert.equal(app.busy.value,false);
  assert.equal(app.shell.isAuthenticated.value,false);
  assert.equal(app.cleared(),true);
});

test("an account change aborts login, releases the button and explains how to retry", async () => {
  let signal;
  const app = fixture((url,current) => { signal = current; return new Promise(() => {}); });
  const change = await app.observeChanges();
  const pending = app.submit();
  await tick();
  change();
  await pending;
  assert.equal(signal.aborted,true);
  assert.equal(app.busy.value,false);
  assert.match(app.message(),/中断.*重新登录/);
  assert.equal(app.shell.isAuthenticated.value,false);
});
