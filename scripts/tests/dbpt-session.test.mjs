import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { runInNewContext } from "node:vm";
import { randomUUID } from "node:crypto";
import test from "node:test";

function load(path, env) {
  const source = readFileSync("frontend/src/" + path + ".ts", "utf8");
  runInNewContext(stripTypeScriptTypes(source).replace(/^import [\s\S]*?;/gm, "").replace(/^export /gm, ""), env);
}

const vue = { ref: value => ({ value }), reactive: value => value, computed: fn => ({ get value() { return fn(); } }) };

test("login purges legacy passwords and persists only account details", async () => {
  const password = randomUUID();
  let stored = JSON.stringify({ username: "u", password, accountSetCode: "A", rememberCredentials: true });
  let submitted;
  const env = { ...vue, localStorage: {
    getItem: () => stored, setItem: (_, value) => { stored = value; }, removeItem: () => { stored = null; }
  }, loginSystemUser: async (...args) => {
    submitted = args;
    return { ok: true, session: { authenticated: true, user: {} } };
  } };
  load("modules/system/auth/useAuthForms", env);
  const auth = env.useLoginPage();
  assert.equal(auth.loginForm.password, "");
  assert.equal("password" in JSON.parse(stored), false);
  auth.loginForm.password = password;
  await auth.loginCurrentUser();
  assert.ok(submitted[1] === password && submitted[2] === "A");
  assert.equal("password" in JSON.parse(stored), false);
  stored = null;
  assert.equal(env.useLoginPage().loginForm.rememberCredentials, false);
});

for (const event of ["storage", "focus", "conflict", "expired"]) {
  test("tenant header and silent tab reset on " + event, async () => {
    const listeners = {};
    let mount, headers, reloads = 0, closes = 0, removed;
    const remote = { authenticated: true, user: { username: "u" }, tenant: { id: "A" } };
    const window = {
      location: { origin: "https://erp.example", reload: () => reloads++ },
      alert() {}, addEventListener: (name, fn) => { listeners[name] = fn; },
      dispatchEvent: e => listeners[e.type](e),
      async fetch(_, init) {
        headers = new Headers(init?.headers);
        if (event === "conflict") return new Response(null, { status: 409, headers: { "X-Account-Conflict": "true" } });
        return new Response(null, { status: event === "expired" ? 401 : 200 });
      }
    };
    const env = { ...vue, window, Headers, URL, Request, CustomEvent,
      onMounted: fn => { mount = fn; }, onBeforeUnmount() {},
      sessionStorage: { removeItem: key => { removed = key; } },
      fetchAccountSets: async () => ({ accountSets: [] }), fetchPublicAccountSetChoices: async () => [],
      fetchSystemSession: async () => remote };
    for (const path of ["stores/session","stores/tabs","modules/shell/useShellSession"]) load(path, env);
    const session = env.useSessionStore(), tabs = env.useTabStore();
    env.useShellSession({ loginPageRef: {}, passwordChangeDialogRef: {} });
    await mount();
    tabs.openTab({ id: "edit" });
    tabs.onBeforeClose(() => closes++);
    const epoch = session.loginEpoch.value;
    for (const url of ["/api/system/session","https://other.example/api/private"]) {
      await window.fetch(url);
      assert.equal(headers.has("X-Account-Set-Id"),false);
    }
    await window.fetch("/api/private", { method: "POST", headers: { "Content-Type": "application/json" } });
    assert.equal(headers.get("X-Account-Set-Id"),"A");
    assert.equal(headers.get("Content-Type"),"application/json");
    if (event === "focus") {
      remote.tenant.id = "B";
      await listeners.focus();
    }
    if (event === "storage") listeners.storage({ key: "erp.account.changed" });
    assert.equal(session.loginEpoch.value,epoch+1);
    assert.equal(tabs.tabs.value.length,1);
    assert.equal(tabs.activeTabId.value,"home");
    assert.equal(removed,"erp.account.job");
    assert.equal(closes,0);
    assert.equal(reloads,event === "expired" ? 0 : 1);
  });
}
