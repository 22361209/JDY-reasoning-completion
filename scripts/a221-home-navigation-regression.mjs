import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import vm from "node:vm";

const root = path.resolve(import.meta.dirname, "..");
const require = createRequire(path.join(root, "frontend/package.json"));
const ts = require("typescript");
const vue = require("vue");
const checks = [];
const sources = new Map();
const frontend = (file) => path.join(root, "frontend/src", file);

function loader(overrides = new Map()) {
  const cache = new Map();
  return function load(file) {
    file = path.resolve(file);
    if (overrides.has(file)) return overrides.get(file);
    if (cache.has(file)) return cache.get(file).exports;
    const source = readFileSync(file, "utf8");
    sources.set(path.relative(root, file), createHash("sha256").update(source).digest("hex"));
    const module = { exports: {} };
    cache.set(file, module);
    const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
    const localRequire = (id) => {
      // Registry form handles are never rendered by this non-browser contract.
      if (id.endsWith(".vue")) return {};
      return id.startsWith(".") ? load(path.resolve(path.dirname(file), `${id}.ts`)) : id === "vue" && overrides.has("vue") ? overrides.get("vue") : require(id);
    };
    vm.runInThisContext(`(function(require, module, exports) { ${compiled}\n})`, { filename: file })(localRequire, module, module.exports);
    return module.exports;
  };
}
const load = loader();
const catalog = load(frontend("modules/catalog.ts")).moduleCatalog;
const navigation = load(frontend("modules/shell/homeNavigation.ts"));
const deliveryPolicy = load(frontend("app/deliveryEntryPolicy.ts"));
const pending = load(frontend("modules/shell/homePendingTodos.ts"));
const allowed = (permissions) => (entry) => entry.permissions?.length
  ? entry.permissions.some((permission) => permissions.includes(permission))
  : !entry.permission || permissions.includes(entry.permission);
const ids = (groups) => groups.flatMap((group) => group.entries.map((entry) => entry.id));
const tick = async () => { await Promise.resolve(); await vue.nextTick(); await Promise.resolve(); };
async function test(name, run) { await run(); checks.push(name); }

await test("Search uses real authorized catalog entries and opens no denied result", () => {
  assert.deepEqual(ids(navigation.searchHomeNavigation(catalog, "采购订单", allowed(["purchase.order.read"]))), ["purchase-order-form"]);
  assert.deepEqual(ids(navigation.searchHomeNavigation(catalog, "销售", allowed(["purchase.order.read"]))), []);
  assert.deepEqual(ids(navigation.searchHomeNavigation(catalog, "采购", () => false)), []);
});
await test("Placeholder shells and unknown routes fail closed, while implemented settings remain searchable", () => {
  assert.deepEqual(ids(navigation.searchHomeNavigation(catalog, "快速", () => true)), []);
  assert.deepEqual(ids(navigation.searchHomeNavigation(catalog, "安全设置", allowed(["system.security.manage"]))), ["security-settings"]);
  for (const mode of ["list", "report", "form", "shell", "panel", "home"]) {
    assert.equal(navigation.isImplementedHomeEntry({ id: "unimplemented-route", label: "未实现", module: "测试", mode }), false);
  }
});
await test("Search supports normalized multiple terms, case, empty and excluded module states", () => {
  assert.deepEqual(ids(navigation.searchHomeNavigation(catalog, "  采购   订单  ", () => true)), ["purchase-order-form"]);
  assert.deepEqual(ids(navigation.searchHomeNavigation(catalog, "bom", () => true)), ["bom-list"]);
  assert.deepEqual(navigation.searchHomeNavigation(catalog, "  ", () => true), []);
  assert.deepEqual(navigation.searchHomeNavigation(catalog.map((module) => ({ ...module, excluded: true })), "采购", () => true), []);
});
await test("All currently rendered catalog functions are recognized except the two known placeholders", () => {
  const rejected = catalog.flatMap((module) => module.groups.flatMap((group) => group.entries))
    .filter((entry) => !navigation.isImplementedHomeEntry(entry)).map((entry) => entry.id);
  assert.deepEqual(rejected, ["quick-sales-shell", "quick-purchase-shell"]);
});
await test("All three todo count queries use the identical named header predicate and actual list routes", () => {
  assert.deepEqual(pending.homePendingTodoDefinitions.map((item) => item.listKey), ["purchase-order-form-list", "sales-order-form-list", "production-task-form-list"]);
  assert.deepEqual(pending.pendingTodoCountQuery(), { keyword: "", page: 1, pageSize: 1, view: "header", columnFilters: { pendingTodo: { operator: "等于", value: "true" } } });
  const first = pending.pendingTodoColumnFilters();
  first.pendingTodo.value = "false";
  assert.equal(pending.pendingTodoColumnFilters().pendingTodo.value, "true");
});

function countsHarness() {
  const active = vue.ref(false), context = vue.ref("session-A/tenant-A");
  const definitions = vue.ref(pending.homePendingTodoDefinitions.map((item) => ({ ...item })));
  const requests = [], unmount = [];
  const isolated = loader(new Map([
    ["vue", { ...vue, onBeforeUnmount: (fn) => unmount.push(fn) }],
    [frontend("services/listApi.ts"), { fetchListRows: (listKey, query) => new Promise((resolve) => requests.push({ listKey, query, resolve })) }]
  ]));
  const scope = vue.effectScope();
  const result = scope.run(() => isolated(frontend("modules/shell/useHomePendingTodos.ts")).useHomePendingTodos({
    isActive: () => active.value, contextKey: () => context.value, definitions: () => definitions.value
  }));
  return { active, context, definitions, requests, states: result.states,
    respond: (index, total, extra = {}) => requests[index].resolve({ ok: true, forbidden: false, message: "", data: { total, rows: [] }, ...extra }),
    stop: () => { unmount.forEach((fn) => fn()); scope.stop(); }
  };
}
async function countTest(name, run) {
  await test(name, async () => { const h = countsHarness(); try { await run(h); } finally { h.stop(); } });
}
await countTest("Inactive home does not query; every authorized card uses API total rather than page rows", async (h) => {
  await tick(); assert.equal(h.requests.length, 0);
  h.active.value = true; await tick(); assert.equal(h.requests.length, 3);
  for (const request of h.requests) assert.deepEqual(request.query, pending.pendingTodoCountQuery());
  h.respond(0, 201); h.respond(1, 0); h.respond(2, 2); await tick();
  assert.equal(h.states.value["purchase-order-form-list"].total, 201);
  assert.equal(h.states.value["sales-order-form-list"].total, 0);
  assert.equal(h.states.value["production-task-form-list"].total, 2);
});
await countTest("A failed or forbidden response never masquerades as a zero count", async (h) => {
  h.active.value = true; await tick();
  h.respond(0, undefined, { ok: false, message: "网络失败" });
  h.respond(1, undefined, { ok: false, forbidden: true, message: "无权查看" });
  h.respond(2, -1); await tick();
  for (const state of Object.values(h.states.value)) { assert.equal(state.total, null); assert.equal(state.loading, false); assert.ok(state.message); }
  assert.equal(h.states.value["sales-order-form-list"].forbidden, true);
});
await countTest("Leaving home clears counts immediately and rejects its late responses", async (h) => {
  h.active.value = true; await tick(); h.active.value = false;
  assert.deepEqual(h.states.value, {}); h.respond(0, 99); await tick(); assert.deepEqual(h.states.value, {});
});
await countTest("Home reentry issues fresh requests and rejects an older visit even after returning", async (h) => {
  h.active.value = true; await tick(); h.active.value = false; h.active.value = true; await tick();
  assert.equal(h.requests.length, 6); h.respond(3, 5); await tick(); h.respond(0, 99); await tick();
  assert.equal(h.states.value["purchase-order-form-list"].total, 5);
});
await countTest("Tenant switch away and back invalidates the old generation", async (h) => {
  h.active.value = true; await tick(); h.context.value = "session-A/tenant-B"; h.context.value = "session-A/tenant-A";
  assert.deepEqual(h.states.value, {}); await tick(); assert.equal(h.requests.length, 6);
  h.respond(0, 99); await tick(); assert.equal(h.states.value["purchase-order-form-list"].total, null);
  h.respond(3, 7); await tick(); assert.equal(h.states.value["purchase-order-form-list"].total, 7);
});
await countTest("Logout and new login discard earlier business values and load the new identity", async (h) => {
  h.active.value = true; await tick(); h.active.value = false; h.context.value = "";
  h.respond(0, 99); await tick(); assert.deepEqual(h.states.value, {});
  h.context.value = "session-B/tenant-A"; h.active.value = true; await tick();
  h.respond(3, 4); await tick(); assert.equal(h.states.value["purchase-order-form-list"].total, 4);
});
await countTest("Permission removal removes the card and rejects in-flight unauthorized totals", async (h) => {
  h.active.value = true; await tick(); h.definitions.value = [pending.homePendingTodoDefinitions[1]]; await tick();
  assert.equal(h.requests.length, 4); h.respond(0, 99); await tick();
  assert.equal(h.states.value["purchase-order-form-list"], undefined);
  h.respond(3, 6); await tick(); assert.equal(h.states.value["sales-order-form-list"].total, 6);
});
await countTest("Unmount clears state and prevents late responses from publishing", async (h) => {
  h.active.value = true; await tick(); h.stop(); h.respond(0, 99); await tick(); assert.deepEqual(h.states.value, {});
});

const appFile = frontend("app/App.vue");
const appSource = readFileSync(appFile, "utf8");
sources.set(path.relative(root, appFile), createHash("sha256").update(appSource).digest("hex"));
const setup = appSource.match(/<script setup lang="ts">([\s\S]*?)<\/script>/)?.[1];
assert.ok(setup);
const ast = ts.createSourceFile(appFile, setup, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
const declarations = new Set(["pendingTodosByList", "pendingTodoRevision", "activePendingTodo", "homeSearchGroups", "authorizedHomePendingTodos", "homeSessionContext"]);
const functions = new Set(["canOpenEntry", "openEntry", "openHomeSearchEntry", "openHomePendingTodo"]);
const actual = ast.statements.filter((node) => ts.isFunctionDeclaration(node) && functions.has(node.name?.text)
  || ts.isVariableStatement(node) && node.declarationList.declarations.some((item) => declarations.has(item.name.getText(ast)))).map((node) => node.getText(ast));
actual.push("globalThis.result = { activePendingTodo, homeSearchGroups, authorizedHomePendingTodos, pendingTodosByList, homeSessionContext, openEntry, openHomeSearchEntry, openHomePendingTodo };");
const actualJs = ts.transpileModule(actual.join("\n"), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText;

function shellHarness(permissionCodes = ["purchase.order.read", "sales.order.read", "production.task.read", "master.data.manage"]) {
  const isolated = loader();
  const tabs = isolated(frontend("stores/tabs.ts")).useTabStore();
  const session = { masterDataSessionKey: vue.ref("actor-A"), accountSetId: vue.ref("tenant-A"), accountSetCode: vue.ref("A"), permissionCodes: vue.ref(permissionCodes),
    hasPermission: (permission) => !permission || session.permissionCodes.value.includes(permission) };
  const isAuthenticated = vue.ref(true), keyword = vue.ref(""), accountSetSwitching = vue.ref(false), states = vue.ref({});
  const ctx = vm.createContext({ ...vue, ...navigation, ...deliveryPolicy, homePendingTodoDefinitions: pending.homePendingTodoDefinitions,
    typedModuleCatalog: catalog, tabs, session, isAuthenticated, keyword, accountSetSwitching, homePendingTodoStates: states,
    stockAlertListEntry: { id: "stock-alert-list" }, stockAlertProductContext: vue.ref(null), receiptTabId: "ar-receipt-form", paymentTabId: "ap-payment-form",
    materialScrapTabId: "material-scrap-form", activeModuleName: vue.ref(""), modulePanelOpen: vue.ref(false), suppressNavigationUntil: vue.ref(0),
    documentPermissionTypeByTabId: () => "", hasDocumentPermission: () => true, isSettlementFormTabId: () => false,
    startNewModuleDocument: () => {}, loadPrintTemplates: () => {}
  });
  const scope = vue.effectScope(); scope.run(() => vm.runInContext(actualJs, ctx));
  return { ...ctx.result, tabs, session, isAuthenticated, keyword, accountSetSwitching, states, stop: () => scope.stop() };
}
async function shellTest(name, run, permissions) {
  await test(name, async () => { const h = shellHarness(permissions); try { await run(h); } finally { h.stop(); } });
}
await shellTest("Actual shell computed excludes unauthorized todo cards and search results", async (h) => {
  assert.deepEqual(Array.from(h.authorizedHomePendingTodos.value, (item) => item.listKey), ["purchase-order-form-list"]);
  h.keyword.value = "销售"; assert.equal(h.homeSearchGroups.value.length, 0);
  h.isAuthenticated.value = false; assert.equal(h.authorizedHomePendingTodos.value.length, 0);
}, ["purchase.order.read"]);
await shellTest("Actual search result navigates through existing openEntry and clears the search", async (h) => {
  h.keyword.value = "客户"; const entry = h.homeSearchGroups.value[0].entries[0];
  h.openHomeSearchEntry(entry); await tick();
  assert.equal(h.tabs.activeTabId.value, "customer-master-list"); assert.equal(h.keyword.value, "");
});
await shellTest("Permission or account-switch changes before search click prevent stale navigation", async (h) => {
  h.keyword.value = "客户"; const entry = h.homeSearchGroups.value[0].entries[0];
  h.session.permissionCodes.value = []; h.openHomeSearchEntry(entry); await tick(); assert.equal(h.tabs.activeTabId.value, "home");
  h.session.permissionCodes.value = ["master.data.manage"]; h.accountSetSwitching.value = true;
  h.openHomeSearchEntry(entry); await tick(); assert.equal(h.tabs.activeTabId.value, "home");
});
await shellTest("Actual todo click opens each same-count list with the scoped label and fresh revision", async (h) => {
  for (const todo of pending.homePendingTodoDefinitions) {
    h.openHomePendingTodo(todo); await tick();
    assert.equal(h.tabs.activeTabId.value, todo.listKey); assert.equal(h.activePendingTodo.value.label, todo.label);
    assert.equal(h.tabs.activeTab.value.kind, "list"); assert.ok(h.activePendingTodo.value.revision > 0);
  }
  const lastRevision = h.activePendingTodo.value.revision;
  h.openHomePendingTodo(pending.homePendingTodoDefinitions[2]); await tick(); assert.ok(h.activePendingTodo.value.revision > lastRevision);
});
await shellTest("Regular query navigation clears only that list's todo filter and other tabs retain theirs", async (h) => {
  h.openHomePendingTodo(pending.homePendingTodoDefinitions[0]); await tick();
  h.openHomePendingTodo(pending.homePendingTodoDefinitions[1]); await tick();
  h.tabs.activeTabId.value = "purchase-order-form-list"; assert.equal(h.activePendingTodo.value.label, "采购待到货");
  await h.openEntry({ ...h.authorizedHomePendingTodos.value[0].entry, mode: "list" });
  assert.equal(h.activePendingTodo.value, null);
  h.tabs.activeTabId.value = "sales-order-form-list"; assert.equal(h.activePendingTodo.value.label, "销售待发货");
});
await shellTest("Denied, logged-out and switching todo clicks do not open a tab", async (h) => {
  h.states.value = { "purchase-order-form-list": { forbidden: true } }; h.openHomePendingTodo(pending.homePendingTodoDefinitions[0]);
  h.isAuthenticated.value = false; h.openHomePendingTodo(pending.homePendingTodoDefinitions[1]);
  h.isAuthenticated.value = true; h.accountSetSwitching.value = true; h.openHomePendingTodo(pending.homePendingTodoDefinitions[2]);
  await tick(); assert.equal(h.tabs.activeTabId.value, "home");
});
await shellTest("Tab overflow cannot leave an orphan pending list context", async (h) => {
  for (let i = 0; i < 19; i += 1) h.tabs.openTab({ id: `test-${i}`, title: "Test", module: "Test", kind: "list" });
  h.openHomePendingTodo(pending.homePendingTodoDefinitions[0]); await tick();
  assert.equal(h.pendingTodosByList["purchase-order-form-list"], undefined); assert.ok(h.tabs.overflowMessage.value);
});
const searchFile = frontend("modules/shell/HomeFeatureSearch.vue");
const searchSource = readFileSync(searchFile, "utf8");
sources.set(path.relative(root, searchFile), createHash("sha256").update(searchSource).digest("hex"));
const searchSetup = searchSource.match(/<script setup lang="ts">([\s\S]*?)<\/script>/)?.[1];
assert.ok(searchSetup);
const searchAst = ts.createSourceFile(searchFile, searchSetup, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
const searchStatements = searchAst.statements.filter((node) => ts.isFunctionDeclaration(node)
  || ts.isVariableStatement(node) && node.declarationList.declarations.some((item) => ["focused", "resultsRef"].includes(item.name.getText(searchAst)))).map((node) => node.getText(searchAst));
const searchJs = ts.transpileModule(searchStatements.join("\n") + "\nglobalThis.result = { focused, resultsRef, updateKeyword, openFirstResult, handleFocusOut, openResult };", {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
}).outputText;
function searchHarness() {
  const events = [], props = { modelValue: "客户", groups: [{ module: "基础资料", entries: [{ id: "customer-master-list" }] }] };
  const context = vm.createContext({ ref: vue.ref, props, emit: (...args) => events.push(args) });
  vm.runInContext(searchJs, context);
  return { ...context.result, props, events };
}
await test("Search resumes after Escape when the user types without refocusing the input", () => {
  const h = searchHarness();
  h.focused.value = false;
  h.updateKeyword({ target: { value: "采购" } });
  assert.equal(h.focused.value, true);
  assert.deepEqual(Array.from(h.events[0]), ["update:modelValue", "采购"]);
  assert.match(searchSource, /@keydown\.esc\.stop="focused = false"/);
  assert.match(searchSource, /@input="updateKeyword"/);
});
await test("Enter opens a unique result, focuses a choice for multiple results, and respects dismissal", () => {
  const h = searchHarness(); h.focused.value = true;
  h.openFirstResult(); assert.equal(h.events[0][0], "open"); assert.equal(h.events[0][1].id, "customer-master-list"); assert.equal(h.focused.value, false);
  h.openFirstResult(); assert.equal(h.events.length, 1);
  let focusedButton = false;
  h.focused.value = true; h.props.groups[0].entries.push({ id: "supplier-master-list" });
  h.resultsRef.value = { querySelector: () => ({ focus: () => { focusedButton = true; } }) };
  h.openFirstResult(); assert.equal(focusedButton, true); assert.equal(h.events.length, 1);
});
await test("Search remains open while keyboard focus moves to a result and closes on external focus", () => {
  const h = searchHarness(); h.focused.value = true;
  h.handleFocusOut({ currentTarget: { contains: () => true }, relatedTarget: {} }); assert.equal(h.focused.value, true);
  h.handleFocusOut({ currentTarget: { contains: () => false }, relatedTarget: null }); assert.equal(h.focused.value, false);
});
await test("Template uses existing search/card navigation styling and shared pending prop", () => {
  assert.match(appSource, /<HomeFeatureSearch v-model="keyword" :groups="homeSearchGroups" @open="openHomeSearchEntry"/);
  assert.match(appSource, /:pending-todo="activePendingTodo"/);
  assert.match(appSource, /data-testid="home-pending-todos"/);
  assert.match(appSource, /tabs\.onBeforeClose\(\(tab\) => \{ delete pendingTodosByList\[tab\.id\]; \}\)/);
  assert.match(appSource, /watch\(homeSessionContext,[\s\S]*?delete pendingTodosByList\[listKey\][\s\S]*?flush: "sync"/);
  assert.doesNotMatch(readFileSync(frontend("modules/shell/useHomePendingTodos.ts"), "utf8"), /localStorage|sessionStorage/);
});

console.log(JSON.stringify({ ok: true, count: checks.length, checks, sourceSha256: Object.fromEntries(sources),
  limits: ["Runs actual TypeScript helpers, Vue computed/watch behavior, and extracted actual App navigation functions with controlled API responses. Browser layout, real HTTP and database authorization are separate gates."] }, null, 2));
