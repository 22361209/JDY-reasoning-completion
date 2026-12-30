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

const vue = { watch() {}, ref: value => ({ value }), reactive: value => value, computed: fn => ({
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

for (const event of ["storage", "focus", "conflict", "expired", "restore", "logout", "rename", "workbench", "role", "kit403"]) {
  test("tenant header and silent tab reset on " + event, async () => {
    const listeners = {};
    let mount, headers, reloads = 0, closes = 0, removed, broadcast;
    const remote = { authenticated: true, user: { username: "u" }, tenant: { id: "A" } };
    let finishBody;
    const window = {
      location: { origin: "https://erp.example", reload: () => reloads++ },
      alert() {}, addEventListener: (name, fn) => { listeners[name] = fn; },
      dispatchEvent: e => listeners[e.type](e),
      async fetch(_, init) {
        headers = new Headers(init?.headers);
        if (event === "kit403" && _ === "/api/sales/kits/save") {
          return new Response(new ReadableStream({start(controller){
            controller.enqueue(new TextEncoder().encode("denied"));
            finishBody=()=>controller.close();
          }}), {status:403});
        }
        if (event === "conflict") return new Response(null, { status: 409, headers: { "X-Account-Conflict": "true" } });
        return new Response(null, { status: ["expired","restore"].includes(event) ? 401 : 200 });
      }
    };
    const env = { ...vue, appFeedback:{error(){}}, window, Headers, URL, Request, Response, CustomEvent, Event,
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
    if (event === "kit403") {
      let refreshes=0;
      listeners["partner-permission-refresh"]=()=>refreshes++;
      const pending=window.fetch("/api/sales/kits/save",{method:"POST"});
      await new Promise(resolve=>setImmediate(resolve));
      assert.equal(refreshes,0);
      finishBody();
      assert.equal(await (await pending).text(),"denied");
      assert.equal(refreshes,1);
      return;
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
    if (event === "workbench") {
      const owner = tabs.activeTab.value;
      Object.assign(owner, {documentType:"salesOrder", externalConflict:true, pendingWrites:0});
      assert.equal((await window.fetch("/api/sales-orders", {method:"PUT"})).status,409);
      const response = await window.fetch("/api/workbench/preferences",{method:"PUT"});
      assert.equal(response.status,200);
      assert.equal(owner.pendingWrites,0);
      assert.equal(headers.get("X-Account-Set-Id"),"A");
      return;
    }
    if (event === "role") {
      const context = window.__bldSessionRequestContext;
      const permissions = session.permissionCodes.value;
      remote.user.roleCode = "OTHER";
      await listeners.focus();
      assert.equal(session.userRoleCode.value,"OTHER");
      assert.equal(session.permissionCodes.value,permissions);
      assert.notEqual(window.__bldSessionRequestContext,context);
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
          ...vue, tenantAdmin:vue.ref(tenantAdmin), canMaintain:vue.ref(canMaintain), isAdmin:vue.ref(isAdmin), props: { tenantAdmin, canMaintain, isAdmin }, confirmed: vue.ref(true),
          activation: vue.ref({ state: "LOCKED" }), current: vue.ref({ openingState: "LOCKED", initialized: false })
        });
        assert.equal(result.value, tenantAdmin && canMaintain);
      }
    }
  }
});

test("login blocks duplicate form submits until account refresh and releases on failure", async () => {
  const page = readFileSync("frontend/src/modules/system/auth/LoginPage.vue", "utf8");
  assert.match(page, /@submit.prevent="submitLogin"/);
  assert.match(page, /:disabled="submitting" data-testid="login-submit"/);
  const login = Promise.withResolvers(), refresh = Promise.withResolvers();
  let calls = 0, completed = 0;
  const env = { ...vue, revealed: vue.ref(false), auth: { loginCurrentUser() { calls++; return login.promise; } },
    props: { completeLogin() { completed++; return refresh.promise; } } };
  runInNewContext(page.slice(page.indexOf("const submitting ="),page.indexOf("defineExpose(")) +
    "\nglobalThis.lock = submitting;", env);
  const pending = env.submitLogin();
  assert.equal(env.lock.value,true);
  await env.submitLogin();
  assert.equal(calls,1);
  login.resolve({authenticated:true});
  await new Promise(resolve => setImmediate(resolve));
  await env.submitLogin();
  assert.equal(calls,1);
  assert.equal(completed,1);
  refresh.resolve();
  await pending;
  assert.equal(env.lock.value,false);
  env.auth.loginCurrentUser = async () => { throw Error("network"); };
  await assert.rejects(env.submitLogin(),/network/);
  assert.equal(env.lock.value,false);
});

test("only platform admins can reset and immediately activate the matching account", async () => {
  const page = readFileSync("frontend/src/modules/system/account-set/AccountSetSettingsPage.vue", "utf8");
  assert.match(page, /v-if="!isAdmin">[^<]*仅平台超级管理员可操作。<\/p>\s*<template v-else>[\s\S]*@click="activate"[\s\S]*@click="reset"[\s\S]*<\/template>/);
  const source = page.slice(page.indexOf("const managed ="),page.indexOf("const canRepair")) +
    page.slice(page.indexOf("let refreshQuery:"),page.indexOf("function reload()")) +
    page.slice(page.indexOf("function activate()"),page.indexOf("const editing =")) +
    '\nglobalThis.enabled = () => canActivate.value && !busy.value; globalThis.resetAllowed = () => canReset.value;';
  for (const isAdmin of [false,true]) {
    const stale = {code:"A",id:"1",openingState:"OPEN",canInitialize:true,initialized:false,status:"READY"};
    const fresh = {...stale,initialized:true};
    let id="1", managedCalls=0, resets=0, activations=0, accept;
    let account=stale;
    const env = { ...vue, AbortController, isAdmin:vue.ref(isAdmin), canMaintain:vue.ref(true), canManage:vue.ref(true), props:{isAdmin,tenantAdmin:true,canMaintain:true,canManage:true,accountSets:[stale],currentAccountSetCode:"A"},
      readWithin: (fn,signal) => fn(signal), version:1, busy:vue.ref(false), message:vue.ref(""),
      backups:vue.ref([]),backupName:vue.ref(""),emit(){},
      ask(title,warning,confirm){ accept=confirm; }, word:vue.ref("重置"), clearBusinessData:vue.ref(true),
      async initializeCurrentAccountSet(input) {
        assert.equal(input.expectedAccountSetId,"1");
        assert.equal(input.clearBusinessData,true);
        resets++;
        account=fresh;
        return {ok:true,message:"初始化成功"};
      },
      async activateCurrentInventory(target) { assert.equal(target,"1"); activations++; return {ok:true,message:""}; },
      fetchManagedAccountSets(){ managedCalls++; return {accountSets:[account]}; },
      fetchAccountSets:()=>({accountSets:[account]}),
      fetchCurrentInventoryActivation:()=>({activation:{accountSetId:id, accountSetCode:"A", state:"OPEN"}}),
      fetchCurrentAccountSetBackups:()=>({backups:[]}) };
    runInNewContext(stripTypeScriptTypes(source),env);
    await env.refresh(1);
    assert.equal(env.enabled(),false);
    assert.equal(env.resetAllowed(),isAdmin);
    env.reset();
    assert.equal(Boolean(accept),isAdmin);
    accept?.();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(resets,Number(isAdmin));
    if (!isAdmin) {
      account=fresh;
      await env.refresh(1);
    }
    assert.equal(env.enabled(),isAdmin);
    assert.equal(managedCalls,isAdmin ? 2 : 0);
    accept=undefined;
    env.activate();
    assert.equal(Boolean(accept),isAdmin);
    if (isAdmin) {
      env.isAdmin.value=env.props.isAdmin=false;
      accept();
      assert.equal(activations,0);
      env.isAdmin.value=env.props.isAdmin=true;
      env.activate();
      accept();
      await new Promise(resolve => setImmediate(resolve));
    }
    assert.equal(activations,Number(isAdmin));
    id="2";
    await env.run(async()=>({ok:true,message:""}));
    assert.equal(env.enabled(),false);
  }
});

test("drawing UI distinguishes a storage error from lock contention on HTTP 503", async () => {
  for (const message of ["私图读写失败，请稍后重试","转图繁忙，请稍后重试"]) {
    const env = { clientUuid:()=>crypto.randomUUID(), fetch:async()=>Response.json({message},{status:503}) };
    const source = readFileSync("frontend/src/modules/quality/qualityApi.ts","utf8");
    runInNewContext(stripTypeScriptTypes(source).replace(/^import .*$/gm,"").replace(/^export /gm,""),env);
    await assert.rejects(env.qualityApi("A",new AbortController().signal).discard({id:"d",revision:1}),{message});
  }
});
