import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const requireFrontend = createRequire(new URL("../../frontend/package.json", import.meta.url));
const ts = requireFrontend("typescript");
const vue = requireFrontend("vue");
const read = path => readFileSync(new URL("../../frontend/src/" + path, import.meta.url), "utf8");
const app = read("app/App.vue");
const list = read("components/DataListPage.vue");
const record = read("modules/master-data/MasterDataRecordPage.vue");

function compile(source, dependencies = {}) {
  const exports = {};
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS }
  });
  Function("exports", "require", outputText)(exports, key => dependencies[key]);
  return exports;
}
const nav = compile(read("modules/master-data/materialNavigation.ts"));
const { moduleCatalog } = compile(read("modules/catalog.ts"), {
  "./inventory/stock-alert/definition": { stockAlertListEntry: {} }
});
const material = moduleCatalog.find(m => m.name === "基础资料").groups[0].entries.slice(0, 3);

test("navigation, home search, shortcuts and recents hide dictionary lists and their record tabs", () => {
  assert.deepEqual(material.filter(entry => nav.showInNavigation(entry.id)).map(e => e.id), ["product-master-list"]);
  for (const entry of material.slice(1)) assert.equal(nav.showInNavigation(entry.id + ":record:ABC"), false);
  assert.match(app, /activeEntryGroups = computed[^;]+filter\(canShowEntry\)/);
  assert.match(app, /searchHomeNavigation\(typedModuleCatalog, keyword.value, canShowEntry\)/);
  assert.match(app, /homeQuickGroups = computed[^;]+filter\(canShowEntry\)/);
  assert.match(app, /showInNavigation\(id\) && isAuthenticated.value/);
  assert.match(app, /showInNavigation\(entry.id\) && canOpenEntry\(entry\)/);
});

test("internal entry checks use catalog permissions even for hidden entries", () => {
  for (const [permission, expected] of [
    ["master.data.manage", [true, true, true]],
    ["inventory.stock.view", [true, false, false]],
    ["", [false, false, false]]
  ]) assert.deepEqual(material.map(entry => nav.hasEntryPermission(entry, key => key === permission)), expected);
  assert.match(app, /function openMaterialDictionary[^}]+canMaintainMasterList[^}]+openEntry\(entry\)/);
  assert.match(app, /async function openEntry[^{}]+\{\s*if \(!canOpenEntry\(entry\)\)/);
  assert.match(app, /return hasEntryPermission\(canonical,/);
});

test("only the material list can collapse, and only maintainers get management controls", () => {
  for (const collapsed of [false, true]) {
    assert.deepEqual(nav.categoryControls(true, false, collapsed), { collapsible: true, manage: false, collapsed });
    assert.deepEqual(nav.categoryControls(false, true, collapsed), { collapsible: false, manage: false, collapsed: false });
    assert.equal(nav.categoryControls(true, true, collapsed).manage, true);
  }
  assert.match(list, /categoryCollapsed = ref\(false\)/);
  assert.match(list, /@toggle="categoryCollapsed = !categoryCollapsed"/);
  assert.match(list, /v-if="categoryUI.manage".*product-name-list/);
  assert.match(list, /@manage="emit\('openDictionary', 'product-category-list'\)"/);
  assert.match(read("components/ProductCategorySidebar.vue"), /v-if="controls.manage && !controls.collapsed"/);
  const selector = read("components/MasterSelectorDialog.vue");
  assert.doesNotMatch(selector, /管理类别|名称字典|openDictionary/);
  const sidebar = selector.match(/<ProductCategorySidebar[^>]*\/>/);
  assert.ok(sidebar);
  assert.doesNotMatch(sidebar[0], /:controls=|@manage=|@toggle=/);
});

function facet() {
  const pending = [];
  const { useProductCategoryFacet } = compile(read("components/useProductCategoryFacet.ts"), {
    vue: { ...vue, onBeforeUnmount() {} },
    "../modules/master-data/materialNavigation": nav,
    "../services/masterCandidateApi": {
      fetchMasterCandidates: (key, query) => new Promise(resolve => pending.push({ key, query,
        finish(names, total = names?.length) {
          resolve(names ? { ok: true, data: { total, rows: names.map(name => ({ name, code: name })) } } : { ok: false });
        }
      }))
    }
  });
  return { ...useProductCategoryFacet(), pending };
}

test("return refresh preserves valid filters and clears a disabled or renamed selection only on evidence", async () => {
  const state = facet();
  let cleared = 0;
  for (const names of [["五金"], null, ["五金件"]]) {
    const load = state.loadCategories("五金", () => cleared++);
    const request = state.pending.shift();
    assert.equal(request.key, "product-category-list");
    assert.equal(request.query.columnFilters.auditStatus.value, "已审核");
    assert.equal(request.query.columnFilters.status.value, "启用");
    request.finish(names);
    await load;
    assert.equal(cleared, names?.[0] === "五金件" ? 1 : 0);
  }
  assert.match(list, /watch\(listContext, loadCurrentList\)/);
  assert.match(list, /onMounted\(loadCurrentList\)/);

  assert.match(list, /function selectProductCategory[^}]+reload\(\)/);
});

test("a selection past page one gets exact verification, network failure does not clear it", async () => {
  for (const names of [["其他"], null, []]) {
    const state = facet();
    let cleared = false;
    const load = state.loadCategories("其他", () => { cleared = true; });
    state.pending.shift().finish(["五金"], 501);
    await Promise.resolve();
    const exact = state.pending.shift();
    assert.deepEqual(exact.query.columnFilters.name, { operator: "等于", value: "其他" });
    exact.finish(names);
    await load;
    assert.equal(cleared, names?.length === 0);
  }
});

test("account switch invalidates both pending page and exact category responses", async () => {
  for (const partial of [false, true]) {
    const state = facet();
    const old = state.loadCategories("旧", () => assert.fail("stale reset"));
    if (partial) {
      state.pending.shift().finish(["旧账套"], 501);
      await Promise.resolve();
    }
    state.resetCategories();
    assert.equal(state.loadingCategories.value, false);
    assert.deepEqual(state.categories.value, []);
    const current = state.loadCategories();
    state.pending.pop().finish(["新账套"]);
    await current;
    state.pending.shift().finish([]);
    await old;
    assert.equal(state.categories.value[0].name, "新账套");
  }
  assert.match(app, /watch\(homeSessionContext,[\s\S]*?savedProductFilters.value = undefined/);
  assert.match(list, /watch\(listContext,[\s\S]*?resetCategories\(\);\s*categoryCollapsed.value = false/);
});

test("draft shortcuts require editable fields and confirmation before opening the name form", () => {
  const { isMasterDataFieldEditable } = compile(read("modules/master-data/auditedMaintenance.ts"));
  for (const field of ["name", "category"]) {
    assert.equal(isMasterDataFieldEditable("product", "已审核", field), false);
    assert.equal(isMasterDataFieldEditable("product", "草稿", field), true);
    assert.ok(record.includes("field.name === '" + field + "' && versionValid && !isFieldDisabled(field)"));
  }
  assert.deepEqual(nav.nameCreationRequest("  五金 "), {
    listKey: "product-name-list", fieldName: "name", label: "物料名称", value: "五金"
  });
  assert.match(record, /@click="requestNameCreation">新增并审核/);
  assert.match(record, /@click="confirmLookupCreate">确认新建/);
  assert.match(record, /function confirmLookupCreate[\s\S]*?emit\("createLookup", pending.listKey/);
  assert.match(app, /@create-lookup="openMasterLookupMaintenance"/);
});

test("failed audit or a changed source leaves the original draft intact", () => {
  const source = { form: { name: "原名", spec: "10" }, recentlyAuditedLookupValues: {} };
  const before = structuredClone(source);
  assert.equal(nav.applyAuditedName(source, "原名", "五金", false), false);
  assert.equal(nav.applyAuditedName(source, "其他", "五金", true), false);
  assert.deepEqual(source, before);
  assert.equal(nav.applyAuditedName(source, "原名", "五金", true), true);
  assert.deepEqual(source.form, { name: "五金", spec: "10" });
  assert.equal(source.recentlyAuditedLookupValues.name, "五金");
  assert.match(app, /sourceRecord.form !== returnTarget.sourceForm/);
});

// Exercise the production Vue setup functions with controlled transports and real synchronous watchers.
function section(source, start, end) {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from + start.length);
  assert.ok(from >= 0 && to > from, start);
  return source.slice(from, to);
}
function drive(source, dependencies, exposed) {
  const { outputText } = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022 } });
  return Function(...Object.keys(dependencies), outputText + "\nreturn {" + exposed + "};")(...Object.values(dependencies));
}
function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}
const saved = { ok: true, data: { rows: [{ code: "A", name: "A" }] } };
function nameFlow() {
  const tabs = { overflowMessage: vue.ref(""), activeTabId: vue.ref("new"), tabs: vue.ref(["source", "new", "B"].map(id => ({ id, dirty: true }))) };
  const source = { id: "source", type: "product", form: { name: "原名" }, recentlyAuditedLookupValues: {} };
  const masterRecords = vue.reactive({
    source,
    new: { id: "new", listKey: "product-name-list", type: "productName", originalCode: "", fields: [],
      form: { code: "A", name: "A", status: "启用" },
      lookupCreateReturn: { sourceRecordId: "source", sourceForm: source.form, originalName: "原名" } },
    B: { id: "B", type: "productName", originalCode: "B", editing: true, form: { remark: "未保存" } }
  });
  const target = masterRecords.new;
  const account = vue.ref("账套一");
  const audits = [], writes = [];
  const write = () => {
    const request = deferred();
    writes.push(request);
    return request.promise;
  };
  const { saveActiveMasterRecord } = drive([
    section(app, "let lookupNavigationRevision", "const activeReportDefinition"),
    section(app, "function masterRecordTabId", "function openCreateMasterData"),
    section(app, "async function saveActiveMasterRecord", "async function reverseAuditActiveMasterRecord"),
    section(app, "function isMasterRecordDirty", "function parseMasterVersion")
  ].join("\n"), {
    tabs, masterRecords, watch: vue.watch, computed: vue.computed, homeSessionContext: account,
    documentPermissionRevision: 1, accountSetSwitching: vue.ref(false), canMaintainMasterRecord: () => true,
    canEditMasterDataRecord: () => true, isMasterDataFieldEditable: () => true, clearInactiveMasterFields() {},
    createMasterData: write, updateMasterData: write, applyAuditedName: nav.applyAuditedName,
    mergeMasterDataResponse(record, row) { Object.assign(record.form, row); },
    mergeMasterLifecycleResponse(record, row, fallback) { Object.assign(record.form, fallback); },
    auditMasterData(type, code) {
      const request = deferred();
      audits.push({ type, code, ...request });
      return request.promise;
    }
  }, "saveActiveMasterRecord");
  return { tabs, masterRecords, target, source, account, audits, writes, save: saveActiveMasterRecord };
}

test("retry after failed automatic audit never clears or audits a different dirty draft", async () => {
  const flow = nameFlow();
  const first = flow.save();
  flow.writes[0].resolve(saved);
  await Promise.resolve();
  flow.audits[0].resolve({ ok: false, message: "审核失败" });
  await first;
  assert.equal(flow.target.error, "审核失败");
  assert.equal(flow.source.form.name, "原名");
  flow.target.form.remark = "修正";
  flow.tabs.tabs.value[1].dirty = true;
  const second = flow.save();
  flow.tabs.activeTabId.value = "B";
  flow.writes[1].resolve(saved);
  await Promise.resolve();
  assert.deepEqual(flow.audits.map(a => [a.type, a.code]), [["productName", "A"], ["productName", "A"]]);
  flow.audits[1].resolve(saved);
  await second;
  assert.equal(flow.tabs.activeTabId.value, "B");
  assert.equal(flow.tabs.tabs.value[2].dirty, true);
  assert.equal(flow.masterRecords.B.form.remark, "未保存");
  assert.equal(flow.source.form.name, "原名");
  assert.equal(flow.target.lookupCreateReturn, undefined);
  assert.equal(flow.tabs.tabs.value[1].dirty, false);
});

test("departure during create or audit cancels focus and fill even after switching back", async () => {
  for (const stage of ["create", "audit", "stay"]) {
    const flow = nameFlow();
    const action = flow.save();
    if (stage === "create") flow.tabs.activeTabId.value = "B";
    flow.writes[0].resolve(saved);
    await Promise.resolve();
    if (stage === "audit") {
      flow.tabs.activeTabId.value = "B";
      flow.tabs.activeTabId.value = flow.target.id;
    }
    flow.audits[0].resolve(saved);
    await action;
    assert.equal(flow.tabs.activeTabId.value, stage === "stay" ? "source" : stage === "create" ? "B" : flow.target.id);
    assert.equal(flow.source.form.name, stage === "stay" ? "A" : "原名");
    assert.equal(flow.target.lookupCreateReturn, undefined);
  }
});

test("late create cannot audit after tenant change, tab close or same-ID record replacement", async () => {
  for (const change of ["tenant", "close", "replace", "wrongCode", "missingCode"]) {
    const flow = nameFlow();
    const action = flow.save();
    if (change === "tenant") flow.account.value = "账套二";
    if (change === "close") flow.tabs.tabs.value.splice(1, 1);
    if (change === "replace") flow.masterRecords.new = { ...flow.target };
    flow.writes[0].resolve(change === "wrongCode" ? { ok: true, data: { rows: [{ code: "B" }] } }
      : change === "missingCode" ? { ok: true } : saved);
    await action;
    assert.equal(flow.audits.length, 0);
    assert.equal(flow.source.form.name, "原名");
  }
});

test("return checks the category before one query, preserving keyword, status, column filters and newer edits", async () => {
  for (const outcome of ["valid", "invalid", "offline", "changed"]) {
    const state = facet();
    const calls = [];
    const selected = vue.ref("");
    const query = {};
    const columns = { spec: { operator: "包含", value: "M6" } };
    const props = { savedProductFilters: { context: "tenant:list", category: "其他", keyword: "部件", status: "启用", columns } };
    const noop = () => {};
    const { loadCurrentList, reload } = drive(
      "let pendingProductRestore, productContext;\n" + section(list, "async function loadCurrentList", "watch(listContext, loadCurrentList)") +
      section(list, "async function reload()", "  appliedReport.value = null;") +
      "calls.push({ ...query, category: selectedProductCategory.value }); }",
      { isKitAnalysisList: vue.ref(false), isProductMasterList: vue.ref(true), props, query, calls,
        selectedProductCategory: selected, listContext: vue.ref("tenant:list"), listUnmounted: false,
        loadProductCategories: state.loadCategories, loadDetailViewPreference: noop, resetColumns: noop,
        resetQuery: noop, loadOperationLogPresets: noop, replaceColumnFilters(value) { query.columns = value; }
      }, "loadCurrentList, reload");
    const action = loadCurrentList();
    state.pending.shift().finish(["五金"], 501);
    await Promise.resolve();
    if (outcome === "changed") {
      selected.value = "五金";
      query.keyword = "更新";
      await reload();
    }
    assert.equal(calls.length, 0);
    state.pending.shift().finish(outcome === "valid" ? ["其他"] : outcome === "offline" ? null : []);
    await action;
    assert.deepEqual(calls, [{ category: outcome === "invalid" ? "" : outcome === "changed" ? "五金" : "其他",
      keyword: outcome === "changed" ? "更新" : "部件", status: "启用", columns }]);
    if (outcome === "valid") assert.deepEqual(state.pinnedCategory.value, { name: "其他", code: "其他" });
    if (outcome === "offline") assert.deepEqual(state.pinnedCategory.value, { name: "其他", code: "", pending: true });
  }
  const sidebar = read("components/ProductCategorySidebar.vue");
  assert.match(sidebar, /pinned.name === selectedCategory[\s\S]*?emit\('select', ''\)[\s\S]*?待核验[\s\S]*?清除筛选/);
});

test("a delayed create cannot replace an opened record or duplicate its tab ID", async () => {
  for (const occupied of ["both", "tab", "record"]) {
    const flow = nameFlow();
    const action = flow.save();
    const id = "product-name-list:record:A";
    const { tabs, masterRecords, target } = flow;
    if (occupied === "both") {
      tabs.tabs.value.push({ id: "product-name-list" });
      tabs.activeTabId.value = "product-name-list";
    }
    if (occupied !== "record") tabs.tabs.value.push({ id, dirty: false });
    if (occupied !== "tab") {
      masterRecords[id] = { id, type: "productName", originalCode: "A", form: { name: "A", remark: "" } };
    }
    const existing = masterRecords[id];
    // In the partial occupancy cases keep the shortcut active, so the guard itself must cancel its return.
    if (occupied === "both") tabs.activeTabId.value = id;
    if (existing) existing.form.remark = "未保存的正式页备注";
    if (occupied !== "record") tabs.tabs.value.find(tab => tab.id === id).dirty = true;
    const focus = tabs.activeTabId.value;
    const before = tabs.tabs.value.map(tab => ({ ...tab }));
    flow.writes[0].resolve(saved);
    await Promise.resolve();
    assert.equal(flow.audits.length, 0);
    await action;
    assert.deepEqual(tabs.tabs.value, before);
    assert.equal(new Set(tabs.tabs.value.map(tab => tab.id)).size, before.length);
    assert.equal(tabs.activeTabId.value, focus);
    assert.equal(masterRecords[id], existing);
    if (existing) assert.equal(existing.form.remark, "未保存的正式页备注");
    assert.equal(masterRecords.new, target);
    assert.equal(target.id, "new");
    assert.equal(target.lookupCreateReturn, undefined);
    assert.equal(flow.source.form.name, "原名");
    assert.deepEqual(flow.source.recentlyAuditedLookupValues, {});
    assert.match(target.error, /A.*已保存.*核对.*正式记录/);
    assert.equal(tabs.overflowMessage.value, target.error);
  }
});
