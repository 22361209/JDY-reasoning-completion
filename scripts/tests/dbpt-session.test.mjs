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

const vue = { ref: value => ({ value }), reactive: value => value, computed: fn => ({
  get value() { return typeof fn === "function" ? fn() : fn.get(); },
  set value(value) { fn.set(value); }
}) };

test("login purges legacy passwords and persists only account details", async () => {
  const password = randomUUID();
  const stored = new Map([["jdy:cached-login", JSON.stringify({ username: "u", password, accountSetCode: "A", rememberCredentials: true })]]);
  const writes = [];
  let submitted;
  const env = { ...vue, localStorage: {
    getItem: key => stored.get(key) ?? null,
    setItem: (key, value) => { writes.push(value); stored.set(key, value); },
    removeItem: key => stored.delete(key)
  }, loginSystemUser: async (...args) => {
    submitted = args;
    return { ok: true, session: { authenticated: true, user: {} } };
  } };
  load("app/storageMigration", env);
  load("modules/system/auth/useAuthForms", env);
  const auth = env.useLoginPage();
  assert.equal(auth.loginForm.password, "");
  assert.equal("password" in JSON.parse(stored.get("bld:cached-login")), false);
  auth.loginForm.password = password;
  await auth.loginCurrentUser();
  assert.ok(submitted[1] === password && submitted[2] === "A");
  assert.equal("password" in JSON.parse(stored.get("bld:cached-login")), false);
  assert(!stored.has("jdy:cached-login"));
  assert(writes.every(value => !value.includes(password)));
  stored.clear();
  assert.equal(env.useLoginPage().loginForm.rememberCredentials, false);
});

for (const event of ["storage", "focus", "conflict", "expired", "restore", "logout", "rename"]) {
  test("tenant header and silent tab reset on " + event, async () => {
    const listeners = {};
    let mount, headers, reloads = 0, closes = 0, removed, broadcast;
    const remote = { authenticated: true, user: { username: "u" }, tenant: { id: "A" } };
    const window = {
      location: { origin: "https://erp.example", reload: () => reloads++ },
      alert() {}, addEventListener: (name, fn) => { listeners[name] = fn; },
      dispatchEvent: e => listeners[e.type](e),
      async fetch(_, init) {
        headers = new Headers(init?.headers);
        if (event === "conflict") return new Response(null, { status: 409, headers: { "X-Account-Conflict": "true" } });
        return new Response(null, { status: ["expired","restore"].includes(event) ? 401 : 200 });
      }
    };
    const env = { ...vue, window, Headers, URL, Request, CustomEvent,
      onMounted: fn => { mount = fn; }, onBeforeUnmount() {},
      localStorage: { setItem: (_, value) => { broadcast = JSON.parse(value).reason; } },
      sessionStorage: { removeItem: key => { removed = key; } },
      logoutSystemUser: async () => {},
      fetchAccountSets: async () => ({ accountSets: [{ id: "A", status: "READY", name: remote.tenant.name }] }), fetchPublicAccountSetChoices: async () => [],
      fetchSystemSession: async () => remote };
    for (const path of ["stores/session","stores/tabs","modules/shell/useShellSession"]) load(path, env);
    const session = env.useSessionStore(), tabs = env.useTabStore();
    const shell = env.useShellSession({ loginPageRef: {}, passwordChangeDialogRef: {} });
    await mount();
    tabs.openTab({ id: "edit" });
    tabs.onBeforeClose(() => closes++);
    const epoch = session.loginEpoch.value;
    for (const url of ["/api/system/session","https://other.example/api/private"]) {
      await window.fetch(url);
      assert.equal(headers.has("X-Account-Set-Id"),false);
    }
    if (event === "expired") remote.authenticated = false;
    if (event === "restore") {
      await Promise.all([window.fetch("/api/jobs"), window.fetch("/api/private")]);
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(removed, undefined);
      assert.equal(broadcast, undefined);
      assert.equal(tabs.activeTabId.value, "edit");
      assert.equal(session.loginEpoch.value, epoch);
      return;
    }
    if (event === "rename") {
      for (const path of ["purchase-requisitions/R1", "production/boms/B2/diff?baseId=B1",
        "production/boms/explosion", "production/boms/where-used",
        "production/boms/explosion/export.csv", "production/boms/where-used/export.csv"]) {
        await window.fetch("/api/" + path);
        assert.equal(headers.get("X-Account-Set-Id"), "A", path);
      }
      remote.tenant.name = "新名称";
      await listeners.focus();
      assert.equal(session.tenantName.value, "新名称");
      assert.equal(shell.accountSets.value[0].name, "新名称");
      return;
    }
    await window.fetch("/api/private", { method: "POST", headers: { "Content-Type": "application/json" } });
    assert.equal(headers.get("X-Account-Set-Id"),"A");
    assert.equal(headers.get("Content-Type"),"application/json");
    if (event === "focus") {
      remote.tenant.id = "B";
      await listeners.focus();
    }
    if (event === "storage") listeners.storage({ key: "erp.account.changed" });
    if (event === "expired") await new Promise(resolve => setImmediate(resolve));
    if (event === "logout") await shell.logoutCurrentUser();
    assert.equal(session.loginEpoch.value,epoch+(event === "logout" ? 2 : 1));
    assert.equal(tabs.tabs.value.length,1);
    assert.equal(tabs.activeTabId.value,"home");
    assert.equal(removed,"erp.account.job");
    if (event === "expired") assert.equal(broadcast, "session-expired");
    if (event === "logout") assert.equal(broadcast, "logout");
    assert.equal(closes,0);
    assert.equal(reloads,["expired","logout"].includes(event) ? 0 : 1);
  });
}

test("repair needs tenant ADMIN and manage permission regardless of platform role", () => {
  const page = readFileSync("frontend/src/modules/system/account-set/AccountSetSettingsPage.vue", "utf8");
  const expression = page.match(/const canRepair = ([^;]+);/)[1];
  for (const isAdmin of [false, true]) {
    for (const tenantAdmin of [false, true]) {
      for (const canMaintain of [false, true]) {
        const result = runInNewContext(expression, {
          ...vue, props: { tenantAdmin, canMaintain, isAdmin }, confirmed: vue.ref(true),
          activation: vue.ref({ state: "LOCKED" }), current: vue.ref({ openingState: "LOCKED", initialized: false })
        });
        assert.equal(result.value, tenantAdmin && canMaintain);
      }
    }
  }
});
