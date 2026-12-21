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
  assert.match(list, /selectedProductCategory.value === selected\) selectProductCategory\(""\)/);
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
  assert.match(app, /watch\(homeSessionContext,[\s\S]*?savedProductCategory.value = ""/);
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
  assert.match(app, /if \(record.lookupCreateReturn\) \{\s*record.saving = false;\s*await auditActiveMasterRecord/);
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
  const audit = app.slice(app.indexOf("async function auditActiveMasterRecord"), app.indexOf("function returnToMasterLookupSource"));
  assert.match(audit, /await auditMasterData[\s\S]*?if \(!result.ok\) \{[^}]*return;[\s\S]*?returnToMasterLookupSource\(record\)/);
  assert.match(app, /sourceRecord.form !== returnTarget.sourceForm/);
});
