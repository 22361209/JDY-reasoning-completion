import { outputFixture, signIn } from "./output-fixture.mjs"
import { PERMISSIONS } from "../../frontend/src/shared/standards/permissions/permissionCatalog.generated.ts"
import { overrideFields, overrideValue, serializeCreateOverrides } from "../../frontend/src/modules/master-data/product/overrides.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync, readdirSync } from "node:fs";
import { createRequire, stripTypeScriptTypes } from "node:module";

const requireFrontend = createRequire(new URL("../../frontend/package.json", import.meta.url));
// Vite already ships the module transformer. Node handles TypeScript syntax.
const { transformSync } = createRequire(requireFrontend.resolve("vite"))("esbuild");
const vue = requireFrontend("vue");
const read = path => readFileSync(new URL("../../frontend/src/" + path, import.meta.url), "utf8");
const app = read("app/App.vue");
const list = read("components/DataListPage.vue");
const record = read("modules/master-data/MasterDataRecordPage.vue");
const lookups = read("modules/master-data/useMasterLookups.ts");

function compile(source, dependencies = {}) {
  const exports = {};
  const { code: outputText } = transformSync(stripTypeScriptTypes(source), { format: "cjs", target: "es2022" });
  const module = { exports };
  Function("module", "exports", "require", outputText)(module, exports, key => key.endsWith("permissionCatalog.generated.ts") ? { PERMISSIONS } : dependencies[key]);
  return module.exports;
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
  assert.match(app, /showInNavigation\(activeEntryId.value\) && isAuthenticated.value/);
  assert.match(app, /showInNavigation\(entry.id\) && canOpenEntry\(entry\)/);
});

test("internal entry checks use catalog permissions even for hidden entries", () => {
  for (const [permission, expected] of [
    ["master.data.manage", [false, true, true]],
    ["master.product.read", [true, false, false]],
    ["inventory.stock.view", [false, false, false]],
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
  assert.doesNotMatch(list, /名称字典/);
  assert.match(list, /<ProductPresetSidebar\s+v-if="isProductMasterList"/);
  const selector = read("components/MasterSelectorDialog.vue");
  assert.doesNotMatch(selector, /管理分类|名称字典|openDictionary|ProductPresetSidebar|useProductNameFacet/);
  assert.match(selector, /<DualTrackMaterialPicker/);
  const sidebar = read("shared/ui-constitution/DualTrackMaterialPicker.vue").match(/<ProductCategorySidebar[^>]*\/>/);
  assert.ok(sidebar);
  assert.doesNotMatch(sidebar[0], /:controls=|@manage=|@toggle=/);
});

function facet(name = false) {
  const pending = [];
  const facets = compile(read("components/useProductCategoryFacet.ts"), {
    "../modules/master-data/product/categoryTree": treeApi,
    vue: { ...vue, onBeforeUnmount() {} },
    "../modules/master-data/materialNavigation": nav,
    "../modules/master-data/useReadChannel": compile(read("modules/master-data/useReadChannel.ts"),
      {vue:{...vue,onScopeDispose(){}}}),
    "../services/masterCandidateApi": {
      fetchMasterCandidates: (key, query,signal) => new Promise(resolve => pending.push({ key, query,signal,
        finish(names, total = names?.length) {
          resolve(names ? { ok: true, data: { total, rows: names.map(name => ({ id:name,name,code:name })) } } : { ok: false });
        }
      }))
    }
  });
  if (name) {
    const { useProductNameFacet } = compile(read("components/useProductNameFacet.ts"), { "./useProductCategoryFacet": facets });
    const state = useProductNameFacet();
    return { pending, ...state, loadCategories: state.loadNames, resetCategories: state.resetNames,
      loadingCategories: state.loadingNames, categories: state.names, pinnedCategory: state.pinnedName };
  }
  return { ...facets.useProductCategoryFacet(), pending };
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

  assert.match(list, /function selectProductPreset[^]+?reload\(\)/);
});

test("a selection past page one gets full paged verification, network failure does not clear it", async () => {
  for (const name of [false, true]) for (const names of [["其他"], null, []]) {
    const state = facet(name);
    let cleared = false;
    const load = state.loadCategories("其他", () => { cleared = true; });
    state.pending.shift().finish(["五金"], 501);
    await Promise.resolve();
    const exact = state.pending.shift();
    assert.equal(exact.key, name ? "product-name-list" : "product-category-list");
    assert.equal(exact.query.page,2);
    exact.finish(names,1+(names?.length ?? 0));
    await load;
    assert.equal(cleared, names?.length === 0);
    assert.deepEqual(state.pinnedCategory.value, !names ? { name: "其他", id:"", code: "", pending: true } : undefined);
    if(names?.length) assert.equal(state.categories.value[1].name,"其他");
  }
});

test("account switch invalidates both pending page and exact category responses", async () => {
  for (const name of [false, true]) for (const partial of [false, true]) {
    const state = facet(name);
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

test("both material forms use the inline preset field and keep verification before saving", () => {
  for (const source of [record, read("modules/master-data/MasterDataFormDialog.vue")]) {
    assert.doesNotMatch(source, /管理名称|管理分类|维护并审核后返回选择|请联系管理员预设并审核|product-category-actions/);
    assert.match(source, /<ProductPresetField/);
  }
  assert.match(read("components/ProductPresetSidebar.vue"), /管理分类[^]*管理名称/);
  const fields = read("modules/master-data/product/fields.ts");
  for (const key of ["name", "category"]) {
    const field = fields.split("\n").find(line => line.includes(`name: "${key}"`));
    assert.match(field, /strict: true/);
    assert.doesNotMatch(field, /createListKey|suggestions:/);
  }
  assert.match(lookups, /await resolveLookupOptionExactly\(field, value\)[\s\S]*?if \(!result.option\)[\s\S]*?return;/);
});

// Exercise the production Vue setup functions with controlled transports and real synchronous watchers.
function section(source, start, end) {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from + start.length);
  assert.ok(from >= 0 && to > from, start);
  return source.slice(from, to);
}
function drive(source, dependencies, exposed) {
  dependencies = { PERMISSIONS, ...dependencies };
  const outputText = stripTypeScriptTypes(source);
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
  const source = { id: "source", type: "product", form: { name: "原名" } };
  const masterRecords = vue.reactive({
    source,
    new: { id: "new", listKey: "product-name-list", type: "productName", originalCode: "", fields: [],
      recordSession: "login", recordAccount: "账套一",
      form: { code: "A", name: "A", status: "启用" } },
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
    section(app, "const activeMasterRecord = ", "const activeReportDefinition"),
    section(app, "function masterRecordTabId", "function openCreateMasterData"),
    section(app, "async function saveActiveMasterRecord", "async function reverseAuditActiveMasterRecord"),
    section(app, "function isMasterRecordDirty", "function parseMasterVersion")
  ].join("\n"), {
    tabs, masterRecords, watch: vue.watch, computed: vue.computed, masterMaintenanceContext: account,
    session: {accountSetId:account,masterDataSessionKey:vue.ref("login")}, documentAppUnmounted:false,
    masterMaintenanceRevision: 1, accountSetSwitching: vue.ref(false), canMaintainMasterRecord: () => true, canActOnMaster: () => true,
    canEditMasterDataRecord: () => true, isMasterDataFieldEditable: () => true, clearInactiveMasterFields() {},
    createMasterData: write, updateMasterData: write,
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

test("saving a standalone name leaves the draft and unrelated dirty tabs intact", async () => {
  const flow = nameFlow();
  const saving = flow.save();
  flow.tabs.activeTabId.value = "B";
  flow.writes[0].resolve(saved);
  await saving;
  assert.equal(flow.audits.length, 0);
  assert.equal(flow.tabs.activeTabId.value, "B");
  assert.equal(flow.masterRecords.B.form.remark, "未保存");
  assert.equal(flow.tabs.tabs.value.find(tab => tab.id === "B").dirty, true);
  assert.equal(flow.source.form.name, "原名");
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
  for (const active of ["category", "name"]) for (const outcome of ["valid", "invalid", "offline", "changed"]) {
    const state = facet();
    const names = facet(true);
    const selectedProductName = vue.ref("");
    const activeFacet = vue.ref("");
    const calls = [];
    const selected = vue.ref("");
    const query = {};
    const columns = { spec: { operator: "包含", value: "M6" } };
    const props = { savedProductFilters: { context: "tenant:list", category: "其他", name: "球销", activeFacet: active, keyword: "部件", status: "启用", columns } };
    const noop = () => {};
    const filtersExpanded = vue.ref(true);
    const { loadCurrentList, reload } = drive(
      "let pendingProductRestore, productContext;\n" + section(list, "function refreshNames()", "\n}\n").concat("}\n") +
      section(list, "async function loadCurrentList", "watch(listContext, loadCurrentList)") +
      section(list, "async function reload()", "  const silent = quietRefresh;") +
      "calls.push({ ...query, category: selectedProductCategory.value, name: selectedProductName.value }); }",
      { filtersExpanded, isKitAnalysisList: vue.ref(false), isProductMasterList: vue.ref(true), props, query, calls,
        selectedProductCategory: selected, selectedProductName, activeFacet, loadNames: names.loadNames, listContext: vue.ref("tenant:list"), listUnmounted: false,
        selectedBranch:vue.computed(()=>state.categories.value.find(x=>x.name===selected.value)),resetNames:names.resetCategories,
        loadProductCategories: state.loadCategories, loadDetailViewPreference: noop, resetColumns: noop,
        resetQuery: noop, loadOperationLogPresets: noop, replaceColumnFilters(value) { query.columns = value; }
      }, "loadCurrentList, reload");
    const action = loadCurrentList();
    assert.equal(filtersExpanded.value,false);
    assert.equal(activeFacet.value, active);
    assert.equal(names.pending.length,0);
    state.pending.shift().finish(["五金"], 2);
    await Promise.resolve();
    if (outcome === "changed") {
      selected.value = "五金";
      query.keyword = "更新";
      await reload();
    }
    assert.equal(calls.length, 0);
    state.pending.shift().finish(outcome==="offline"?null:outcome==="invalid"?["其他分类"]:["其他"],2);
    await new Promise(resolve=>setImmediate(resolve));
    if(outcome!=="offline") {
      assert.equal(calls.length,0);
      const request=names.pending.shift();
      assert.equal(request.query.columnFilters.categoryTreeId?.value,outcome==="invalid"?undefined:selected.value);
      request.finish(outcome==="invalid"?["螺丝"]:["球销"]);
    }
    await action;
    assert.deepEqual(calls, [{ name: outcome === "invalid" ? "" : "球销", category: outcome === "invalid" ? "" : outcome === "changed" ? "五金" : "其他",
      terms: [], keyword: outcome === "changed" ? "更新" : "部件", status: "启用", columns }]);
    if (outcome === "valid") assert.equal(state.categories.value[1].name,"其他");
    if (outcome === "offline") assert.deepEqual(state.pinnedCategory.value, { name: "其他", id:"", code: "", pending: true });
  }
  assert.match(read("components/ProductPresetSidebar.vue"), /pinned.*pending[^]*待核验/);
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
    assert.equal(flow.source.form.name, "原名");
    assert.match(target.error, /A.*已保存.*核对.*正式记录/);
    assert.equal(tabs.overflowMessage.value, target.error);
  }
});

const treeApi = compile(read("modules/master-data/product/categoryTree.ts"));
test("tree and name preserve same-text AND filters; each chip and all button clears its own dimension", async () => {
  const { parse, compileScript } = requireFrontend("@vue/compiler-sfc");
  const { descriptor } = parse(read("components/ProductPresetSidebar.vue"));
  const buttonDescriptor = parse(read("components/ui/AppButton.vue")).descriptor;
  const AppButton = compile(compileScript(buttonDescriptor, { id: "button", inlineTemplate: true }).content, { vue });
  const component = compile(compileScript(descriptor, { id: "preset", inlineTemplate: true }).content, { vue, "../modules/master-data/product/categoryTree": treeApi }).default;
  const selectedProductCategory = vue.ref("");
  const selectedProductName = vue.ref("");
  const active = vue.ref("category");
  const calls = [];
  const { selectProductPreset } = drive(
    section(list, "const listFilters = computed", "const pageFilterLabels") +
    section(list, "function selectProductPreset", "function migratePresetStatusFilter") +
    "function reload() { calls.push(listFilters.value.request); }",
    { computed: vue.computed, selectedProductCategory, selectedProductName, query: {}, calls, pendingProductRestore:undefined, refreshNames(){}, selectedBranch:vue.computed(()=>selectedProductCategory.value?{id:"P"}:undefined),
      snapshotColumnFilters: () => ({}), activePendingTodo: vue.ref(null), activeStockAlertProduct: vue.ref(null),
      isProductMasterList: vue.ref(true), isBomList: vue.ref(false) }, "selectProductPreset");
  const options = [{ id:"P",code: "P", name: "球销" }, { id:"S",code: "S", name: "螺丝" }];
  const manage = vue.ref(false);
  const opened = [];
  const root = { children: [] };
  const node = type => ({ type, children: [], props: {}, text: "", addEventListener() {} });
  const renderer = vue.createRenderer({
    createElement: node, createComment: () => node("#"), createText: text => ({ ...node("#"), text }),
    insert(child, parent, anchor) {
      child.parent = parent;
      parent.children.splice(anchor ? parent.children.indexOf(anchor) : parent.children.length, 0, child);
    },
    remove(child) { child.parent.children.splice(child.parent.children.indexOf(child), 1); },
    patchProp(el, key, _, value) { el.props[key] = value; },
    setText(el, text) { el.text = text; }, setElementText(el, text) { el.text = text; el.children = []; },
    parentNode: el => el.parent, nextSibling: el => el.parent.children[el.parent.children.indexOf(el) + 1]
  });
  const mounted = renderer.createApp({ render: () => vue.h(component, {
    active: active.value, "onUpdate:active": key => { active.value = key; },
    controls: { collapsed: false, manage: manage.value }, categories: options, names: options,
    category: selectedProductCategory.value, name: selectedProductName.value, loading: false, message: "",
    onSelect: selectProductPreset, onManage: key => opened.push(key)
  }) });
  mounted.component("AppButton", AppButton.default);
  mounted.mount(root);
  const flatten = el => [el, ...el.children.flatMap(flatten)];
  const label = el => flatten(el).map(n => n.text).join("").trim();
  const button = text => flatten(root).find(el => el.type === "button" && (el.props["aria-label"]===text || label(el).startsWith(text)));
  async function click(text) {
    assert.ok(button(text), text);
    button(text).props.onClick();
    await vue.nextTick();
  }
  assert.equal(button("管理分类"), undefined);
  await click("球销");
  assert.equal(button("管理名称"), undefined);
  const nameButton = flatten(root).filter(el=>el.type==="button" && label(el)==="球销").at(-1);
  nameButton.props.onClick();
  await vue.nextTick();
  assert.ok(button("分类：球销") && button("名称：球销"));
  const equal = { operator:"等于", value:"球销" };
  const branch = {operator:"等于",value:"P"};
  assert.deepEqual(calls,[{categoryTreeId:branch},{categoryTreeId:branch,name:equal}]);
  await click("全部分类");
  assert.deepEqual(calls.at(-1), { name: equal });
  await click("名称：球销");
  assert.deepEqual(calls.at(-1), {});
  manage.value = true;
  await vue.nextTick();
  await click("管理分类");
  await click("管理名称");
  assert.deepEqual(opened, ["product-category-list", "product-name-list"]);
  mounted.unmount();
});

test("a delayed preset lookup must resolve both fields before save, including unchanged copies", async () => {
  for (const rejected of ["name", "category", null]) {
    const form = { name: "球销", category: "球销" };
    const fields = Object.keys(form).map(name => ({ name, label: name, lookup: { strict: true } }));
    const events = [], requests = [];
    const { requestSave } = drive(
      "let saveValidationSeq = 0;\n" + section(lookups, "function isStrictLookup", "function cancelPendingLookupQueries"),
      { canSave: () => true, save: () => events.push("save"), productFormError: () => "", isFieldDisabled: () => false, localError: vue.ref(""), props: { masterType: "product", fields, form, originalForm: { ...form } },
        activeLookupField: vue.ref(""), protectedAuditStatus: vue.ref("草稿"), lookupValidationSeq: {},
        isFieldVisible: () => true, isFieldRequired: () => true, isMasterDataFieldEditable: () => true,
        cancelLookupQueryTimer() {}, clearInactiveFields() {}, updateField() {}, emit: event => events.push(event),
        resolveLookupOptionExactly(field) {
          const request = deferred();
          requests.push({ field, ...request });
          return request.promise;
        } }, "requestSave");
    const action = requestSave();
    for (const key of ["name", "category"]) {
      assert.deepEqual(events, []);
      const request = requests.shift();
      assert.equal(request.field.name, key);
      request.resolve({ option: rejected === key ? null : { value: "球销" } });
      await Promise.resolve();
      if (rejected === key) break;
    }
    await action;
    assert.deepEqual(events, rejected ? [] : ["save"]);
  }
});

test("name lifecycle uses the displayed version, including zero, without changing other APIs", async () => {
  const calls = [];
  const api = compile('const fetch = require("transport");\n' + read("services/listApi.ts"), {
    transport: async (...args) => { calls.push(args); return Response.json({}); }
  });
  await api.auditMasterData("productName", "A", 0);
  await api.reverseAuditMasterData("productName", "A", 1);
  await api.setMasterDataStatus("productName", "A", false, 2);
  assert.equal((await api.deleteMasterData("productName", "A", 3)).status,400);
  await api.deleteMasterData("productName", "A", 3, "name-id");
  for (const version of [null, -1, 1.5]) {
    const rejected = await api.deleteMasterData("product", "P", version);
    assert.equal(rejected.status, 400);
    assert.equal(rejected.writeOutcome, "rejected");
  }
  for (const version of [undefined,null,-1,1.5]) {
    for (const action of [api.auditMasterData,api.reverseAuditMasterData])
      assert.equal((await action("productCategory","A",version,"id")).status,400);
  }
  await api.auditMasterData("productCategory", "A", 4, "id");
  await api.reverseAuditMasterData("productCategory", "A", 5, "id");
  assert.deepEqual(calls.map(([url]) => url), [
    "/api/master-data/productName/A/audit?expectedVersion=0", "/api/master-data/productName/A/reverse?expectedVersion=1",
    "/api/master-data/productName/A/status?expectedVersion=2", "/api/master-data/productName/A?expectedVersion=3&expectedId=name-id",
    "/api/master-data/productCategory/A/audit?expectedVersion=4&expectedId=id",
    "/api/master-data/productCategory/A/reverse?expectedVersion=5&expectedId=id"
  ]);
});

test("category lifecycle rejects missing identities locally and propagates stale identity conflicts", async () => {
  const requests=[];
  const api=compile('const fetch = require("transport");\n'+read("services/listApi.ts"),{
    transport: async (url,request)=>{
      requests.push([request.method,url]);
      return Response.json({message:"物料分类已变化，请刷新后重试"},{status:409});
    }
  });
  for (const send of [
    id=>api.auditMasterData("productCategory","016",0,id),
    id=>api.reverseAuditMasterData("productCategory","016",1,id),
    id=>api.setMasterDataStatus("productCategory","016",false,0,id),
    id=>api.deleteMasterData("productCategory","016",0,id)
  ]) {
    for (const id of [undefined,"","  "]) {
      const missing=await send(id);
      assert.equal(missing.status,400);
      assert.equal(missing.writeOutcome,"rejected");
      assert.match(missing.message,/身份/);
    }
    const stale=await send("old-id");
    assert.equal(stale.status,409);
    assert.equal(stale.writeOutcome,"rejected");
  }
  assert.deepEqual(requests,[
    ["POST","/api/master-data/productCategory/016/audit?expectedVersion=0&expectedId=old-id"],
    ["POST","/api/master-data/productCategory/016/reverse?expectedVersion=1&expectedId=old-id"],
    ["PATCH","/api/master-data/productCategory/016/status?expectedVersion=0&expectedId=old-id"],
    ["DELETE","/api/master-data/productCategory/016?expectedVersion=0&expectedId=old-id"]
  ]);
});

// Only the HTTP boundary is replaced. Exercise URL construction and response parsing as well.
function transport(row) {
  const writes = [];
  const api = compile('const fetch = require("transport");\n' + read("services/listApi.ts"), {
    transport: async (url, request) => {
      if (!request) return Response.json({ rows: [row], total: 1 });
      const body = request.body && JSON.parse(request.body);
      writes.push({ url, method: request.method, body });
      if (url.split("?")[0].endsWith("/audit")) row.auditStatus = "已审核";
      if (url.split("?")[0].endsWith("/reverse")) row.auditStatus = "草稿";
      if (body?.status) row.status = body.status;
      if (request.method === "DELETE") return Response.json(row);
      row.version++;
      return Response.json(row);
    }
  });
  return { api, writes };
}

function editor(type, fields, editing = true, overrides = {}) {
  const session = compile(read("stores/session.ts"), {vue}).useSessionStore();
  session.authenticatedUsername.value="operator";
  session.accountSetId.value="tenant";
  session.permissionCodes.value=type==="product"?["master.product.write","master.product.audit","master.product.delete"]:["master.data.manage"];
  const listKey = type === "productName" ? "product-name-list" : type+"-master-list";
  const id = editing ? listKey + ":record:A" : "new";
  const form = { name: "球销", code: "A", status: "启用", auditStatus: "草稿", category: "其他" };
  const target = vue.reactive({ id, listKey, editing, type, fields, form, originalForm: { ...form },
    productId: editing ? "row-id" : "", recordAccount: "tenant", recordSession: session.masterDataSessionKey.value,
    maintainPermission:type==="product"?"master.product.write":"master.data.manage",
    sparsePatch: true, version: 0, originalCode: editing ? "A" : "", allowDelete: true });
  const tabs = { tabs: vue.ref([{ id, dirty: true }]), activeTabId: vue.ref(id),
    onBeforeClose(handler) { this.closeNow=tabId=>handler({id:tabId}); } };
  const { api, writes } = transport({ id: editing ? "row-id" : "saved", code: "A", version: 0, status: "启用", auditStatus: "草稿" });
  const scope = vue.effectScope();
  const masterRecords = vue.reactive({ [id]: target });
  const accountSetSwitching = vue.ref(false);
  const actions = scope.run(() => drive([
    section(app, "const activeMasterRecord = ", "const activeReportDefinition"),
    section(app, "tabs.onBeforeClose((tab) => {\n  const type = documentTypeByFormTabId", "const salesOrderFormRef"),
    section(app, "function canActOnMaster", "function newMasterForm"),
    section(app, "function updateActiveMasterField", "function setMasterAttachmentBusy"),
    section(app, "function masterRecordTabId", "function openCreateMasterData"),
    section(app, "const masterDraftRead =", "function markActiveDirty")
  ].join("\n"), {
    ...api, tabs, session, masterRecords, accountSetSwitching, isAuthenticated:vue.ref(true),
    watch: vue.watch, computed: vue.computed, onBeforeUnmount: vue.onScopeDispose, documentAppUnmounted: false,
    ...compile(read("modules/master-data/useReadChannel.ts"), {vue}),
    documentTypeByFormTabId: () => undefined, isMasterFieldVisible: () => true, isMasterFieldRequired: () => false,
    ...compile(read("modules/master-data/auditedMaintenance.ts")), clearInactiveMasterFields() {},
    markActiveDirty() {}, updateMasterTabTitle() {}, refreshImportedList() {}, appFeedback: { confirm: async () => true, success() {} },
    productAttachmentGroup: () => null, isProductReferencePriceField: () => false,
    overrideFields, overrideValue, serializeCreateOverrides, canSetOverrides:{value:true}, ...overrides
  }, "updateActiveMasterField,saveActiveMasterRecord,auditActiveMasterRecord,reverseAuditActiveMasterRecord,toggleActiveMasterStatus,deleteActiveMasterRecord"));
  return { actions, target, writes, tabs, scope, session, masterRecords, accountSetSwitching };
}

test("App saves the displayed name version then uses each returned version for the next lifecycle action", async () => {
  const { actions, writes, target } = editor("productName", [{ name: "remark" }]);
  actions.updateActiveMasterField("remark", "更新");
  await actions.saveActiveMasterRecord();
  await actions.auditActiveMasterRecord();
  await actions.reverseAuditActiveMasterRecord();
  await actions.toggleActiveMasterStatus();
  await actions.toggleActiveMasterStatus();
  await actions.deleteActiveMasterRecord();
  assert.equal(target.error, "");
  assert.deepEqual(writes[0].body, { version: 0, expectedId:"row-id", changes: { remark: "更新" } });
  assert.deepEqual(writes.map(w => [w.method, w.url.split("/productName/A")[1]]), [
    ["PATCH", ""], ["POST", "/audit?expectedVersion=1&expectedId=row-id"], ["POST", "/reverse?expectedVersion=2&expectedId=row-id"],
    ["PATCH", "/status?expectedVersion=3&expectedId=row-id"], ["PATCH", "/status?expectedVersion=4&expectedId=row-id"], ["DELETE", "?expectedVersion=5&expectedId=row-id"]
  ]);
});

test("App binds all category lifecycle actions to the identity from the opened record", async () => {
  const {actions,writes,tabs,scope}=editor("productCategory",[]);
  try {
    tabs.tabs.value[0].dirty=false;
    await actions.auditActiveMasterRecord();
    await actions.reverseAuditActiveMasterRecord();
    await actions.toggleActiveMasterStatus();
    await actions.toggleActiveMasterStatus();
    await actions.deleteActiveMasterRecord();
    assert.deepEqual(writes.map(w=>w.url.split("/productCategory/A")[1]),[
      "/audit?expectedVersion=0&expectedId=row-id","/reverse?expectedVersion=1&expectedId=row-id",
      "/status?expectedVersion=2&expectedId=row-id","/status?expectedVersion=3&expectedId=row-id",
      "?expectedVersion=4&expectedId=row-id"
    ]);
  } finally { scope.stop(); }
});

for (const [type,listKey] of [["productName","product-name-list"],["productCategory","product-category-list"],["unit","unit-master-list"]])
test(type+" batch callers bind selected identity and reject audit and reverse version drift", async () => {
  for (const [action, arg, suffix, status, version] of [
    ["submitAudit", true, "/audit", "启用", 0], ["submitAudit", false, "/reverse", "启用", 7],
    ["submitStatus", true, "/status", "禁用", 8], ["submitStatus", false, "/status", "启用", 9],
    ["submitDelete", undefined, "", "启用", 10], ["submitAudit", true, "/audit", "启用", 11],
    ["submitAudit", false, "/reverse", "启用", 12]
  ]) {
    const row = { code: "A", id: "id", version, status, auditStatus: arg || action === "submitDelete" ? "草稿" : "已审核" };
    const drift = version >= 11;
    const { api, writes } = transport({ ...row, version: drift ? version+1 : version });
    const { useMasterDataMaintenance } = compile(read("modules/master-data/useMasterDataMaintenance.ts"), {
      "../../shared/ui-constitution/dateFormat.ts": await import("../../frontend/src/shared/ui-constitution/dateFormat.ts"),
      vue: { ...vue, onBeforeUnmount() {} }, "../../services/listApi": api,
      "./registry": { masterDataDefinitions: { [listKey]: { type, sparsePatch: true } } },
      "./auditedMaintenance": compile(read("modules/master-data/auditedMaintenance.ts"))
    });
    const selected = vue.ref([row]);
    const maintenance = useMasterDataMaintenance(vue.ref(listKey), vue.ref([row]), selected,
      async () => {}, vue.ref(true), vue.ref("session"), vue.ref("tenant"), vue.ref(false));
    maintenance.rememberSelection(row,true);
    maintenance.clearSelection();
    maintenance.restoreSelection([row]);
    assert.equal(selected.value.length,0);
    maintenance.rememberSelection(row,true);
    maintenance.restoreSelection([row]);
    assert.equal(selected.value.length,1);
    const result = await maintenance[action](arg);
    assert.equal(result.ok, !drift, JSON.stringify(maintenance.receipt.value));
    const query = type==="unit" && action==="submitAudit" ? "?expectedId=id" :
      "?expectedVersion="+version+"&expectedId=id";
    assert.deepEqual(writes.map(w => w.url), drift ? [] : [`/api/master-data/${type}/A${suffix}${query}`]);
    if (drift) {
      assert.equal(result.attempted,0);
      assert.equal(maintenance.receipt.value.items[0].beforeVersion,version);
      assert.match(maintenance.receipt.value.items[0].reason,/已变化/);
    }
  }
});

test("embedded material creation keeps a selected category ID but omits it after typing a new category", async () => {
  const form = { category: "球销", categoryId: "first" };
  const writes = [];
  const { save } = drive(section(read("components/MaterialCreate.vue"), "async function save()", "</script>"), {
    openedAccount: "tenant", form, active: true, reading: vue.ref(false), saving: vue.ref(false), productMasterFields: [],
    session: { accountSetId: vue.ref("tenant"), hasPermission: () => true }, serializeCreateOverrides, maySetOverrides: () => false,
    async createMasterData(type, payload) { writes.push({ type, payload }); return { ok: true }; },
    emit() {}
  }, "save");
  await save();
  assert.deepEqual(writes[0], { type: "product", payload: { category: "球销", categoryId: "first" } });
  Object.assign(form, { category: "拉杆", categoryId: "" });
  await save();
  assert.deepEqual(writes[1], { type: "product", payload: { category: "拉杆" } });
  assert.equal(form.categoryId, "");
});

test("record lookup passes the selected category identity through App create and patch", async () => {
  const field = compile(read("modules/master-data/product/fields.ts"), {
    "../fieldContract": compile(read("modules/master-data/fieldContract.ts"))
  }).productMasterFields.find(f => f.name === "category");
  const choices = [{ id: "first", code: "A", name: "球销" }, { id: "second", code: "球销", name: "其他" }];
  for (const editing of [false, true]) {
    const { target, actions, writes } = editor("product", [field], editing);
    const form = drive([
      "let saveValidationSeq = 0;",
      "const touched = new WeakMap(); function invalidateSave() { saveValidationSeq++; }",
      section(lookups, "function categoryDefaults", "export function useMasterLookups"),
      section(lookups, "function manualUpdate", "function nameScope"),
      section(lookups, "function rowToLookupOption", "function allLookupOptions"),
      section(record, "function updateField", "function isProductAttachmentField"),
      section(lookups, "function selectLookupOption", "function resolveLookupOption("),
      section(lookups, "async function resolveLookupOptionExactly", "function lookupOptionMatchesExactly")
    ].join("\n"), {
      props: { masterType: "product", fields: [field], form: target.form }, protectedAuditStatus: vue.ref("草稿"),
      cancelLookupQueryTimer() {}, lookupValidationSeq: {}, activeLookupField: vue.ref(""), lookupHighlightIndex: vue.ref(0), localError: vue.ref(""),
      isFieldDisabled: () => false, isMasterDataFieldEditable: () => true, normalizeLookupText: v => v.trim(),
      emit(event, ...args) { assert.equal(event, "updateField"); actions.updateActiveMasterField(...args); },
      async queryLookupOptions(field, text, { exactField }) {
        return { options: choices.filter(row => row[exactField] === text).map(row => form.rowToLookupOption(field, row)) };
      }
    }, "selectLookupOption,rowToLookupOption,resolveLookupOptionExactly,updateField");
    form.updateField("category", "球销");
    assert.match((await form.resolveLookupOptionExactly(field, "球销")).error, /歧义/);
    form.selectLookupOption(field, form.rowToLookupOption(field, choices[0]));
    assert.equal((await form.resolveLookupOptionExactly(field, "球销")).option.categoryId, "first");
    await actions.saveActiveMasterRecord();
    assert.deepEqual(editing ? writes[0].body.changes : writes[0].body, { category: "球销", categoryId: "first" });
    form.updateField("category", "其他");
    assert.equal(target.form.categoryId, "");
  }
});

const catalogEntry = moduleCatalog.find(m => m.name === "销售管理").groups.flatMap(g => g.entries).find(e => e.id === "sales-catalog");
const {fitmentBookmark} = compile(read("modules/mobile/mobileModel.ts"));
const homeNav = compile(read("modules/shell/homeNavigation.ts"), {
  "../../components/list/useDataListDefinition": { hasDataListDefinition: () => false },
  "../reports/reportRegistry": { isRegisteredReportEntry: () => false }
});

test("适配独立菜单已退役，只有目录或适配权限可以进入销售管理的产品目录", () => {
  const entries = moduleCatalog.find(m => m.name === "基础资料").groups.flatMap(g => g.entries);
  assert.equal(entries.some(e => e.id === "product-fitment" || e.label === "车型与 OE 适配"), false);
  assert.equal(catalogEntry.label, "产品目录");
  for (const permission of ["sales.catalog.read", "master.fitment.read", "master.fitment.manage", "master.data.manage", ""])
    assert.equal(nav.hasEntryPermission(catalogEntry, code => code === permission),
      permission.startsWith("master.fitment.") || permission === "sales.catalog.read");
});

test("历史收藏、功能搜索和导入回跳均复用产品目录页签并激活适配总表", async () => {
  const policy = compile(read("app/deliveryEntryPolicy.ts"), {
    "./deliveryEntryPolicy.generated": compile(read("app/deliveryEntryPolicy.generated.ts"))
  });
  assert.equal(policy.deliveryCatalogEntryId("product-fitment"), "sales-catalog");
  for (const route of ["#product-fitment", "#/product-fitment", "/product-fitment", "?entry=product-fitment", "#sales-catalog/fitment"])
    assert.equal(fitmentBookmark(new URL(route, "http://erp.test")), true);
  assert.equal(fitmentBookmark(new URL("http://erp.test/#quality")), false);
  const { setup } = compile(`export function setup(env) {
    const {typedModuleCatalog, salesEntries, session, fitmentAllowed, tabs, fitmentRequest,
      isImplementedHomeEntry, hasEntryPermission, deliveryCatalogEntryId, isDeliveryEntryAccessible, fitmentShortcut} = env;
    const stockAlertListEntry={}, canLeaveInspection=()=>true, documentPermissionTypeByTabId=()=>null;
    const pendingTodosByList={}, activeModuleName={}, modulePanelOpen={}, suppressNavigationUntil={};
    ${app.slice(app.indexOf("function canOpenEntry("),app.indexOf("function templateFailure("))}
    ${app.slice(app.indexOf("async function openEntry("),app.indexOf("function selectWorkTab("))}
    ${app.slice(app.indexOf("function openMasterDataImportTargetList("),app.indexOf("  if (listKey.endsWith",app.indexOf("function openMasterDataImportTargetList(")))}
    }
    return {canOpenEntry,openEntry,openMasterDataImportTargetList};
  }`);
  const modules = [{name:"销售管理",groups:[{entries:[catalogEntry]}]}];
  for (const permission of ["master.fitment.read","master.fitment.manage","sales.catalog.read","master.data.manage"]) {
    const allowed = permission.startsWith("master.fitment.");
    const fitmentRequest = vue.ref(0);
    const tabs = compile(read("stores/tabs.ts"), { vue }).useTabStore();
    const state = setup({...homeNav,...policy,...nav, typedModuleCatalog:modules,salesEntries:[catalogEntry],
      fitmentAllowed:{value:allowed},session:{hasPermission:key=>key===permission},tabs,fitmentRequest});
    for (const text of ["车型与 OE 适配", "product-fitment", "适配总表"]) {
      const results = homeNav.searchHomeNavigation(modules, text, state.canOpenEntry);
      assert.equal(results.length, Number(allowed));
      if (allowed) await state.openEntry(results[0].entries[0]);
    }
    state.openMasterDataImportTargetList("product-fitment");
    assert.equal(fitmentRequest.value, allowed ? 4 : 0);
    assert.deepEqual(tabs.tabs.value.map(t=>t.id),allowed ? ["home","sales-catalog"] : ["home"]);
    if (allowed) assert.equal(tabs.activeTab.value.module,"销售管理");
  }
});

test("产品目录与适配视图独立授权，字典和两项导入限定维护权", async () => {
  const { parse, compileScript } = requireFrontend("vue/compiler-sfc");
  const { renderToString } = requireFrontend("vue/server-renderer");
  const { descriptor } = parse(read("modules/shell/CatalogWorkspace.vue"));
  const stub = name => ({setup:()=>()=>vue.h("section",name)});
  const component = compile(compileScript(descriptor,{id:"workspace",inlineTemplate:true}).content,{
    vue, "../sales/catalog-core/CatalogPage.vue":stub("目录数据"),
    "../master-data/fitment/ProductFitmentPage.vue":stub("适配数据"),
    "../master-data/fitment/VehicleDictionary.vue":stub("字典数据")
  }).default;
  for (const catalog of [true,false]) for (const access of ["none","read","manage"]) {
    const manage = access === "manage", fitment = access !== "none";
    for (const shortcut of [0,1]) {
      const html = await renderToString(vue.createSSRApp(component,{catalog,fitment,manage,shortcut,active:true,account:"A"}));
      const showFitment = fitment && (!catalog || shortcut === 1);
      assert.equal(html.includes("目录数据"), catalog && !showFitment);
      assert.equal(html.includes("适配数据"), showFitment);
      for (const text of ["车型字典","批量导入适配车型","批量导入 OE 互换码"])
        assert.equal(html.includes(text),manage);
    }
  }
});

test("unsaved record cost card guards the inner tab, workspace navigation and close", async () => {
  for (const page of ["outsourcing/OutsourcingDocumentForm.vue","purchase/purchase-requisition/PurchaseRequisitionForm.vue"]) {
    const source=read("modules/"+page);
    assert.match(source,/watch\(\(\) => JSON.stringify.*permissionCodes.value.*sort/);
  }
  const appFeedback = { confirm: async () => discard };
  const stores = compile(read("stores/tabs.ts"), { vue, "../components/ui/useAppFeedback.ts": { appFeedback } });
  const { useTabStore, tabSessions } = stores;
  const registry = useTabStore();
  tabSessions.reset("account-A/session-1");
  const request = {entryId:"purchase-order-form",documentType:"purchaseOrder",title:"采购订单",module:"采购管理"};
  const [first,second,third] = Array.from({length:3},()=>registry.openDocumentTab(request).tab);
  assert.equal(registry.openDocumentTab(request),undefined);
  assert.equal(registry.activeTab.value,first);
  assert.notEqual(first.draftId,third.draftId);
  const stable = first.id;
  tabSessions.promote(first,"PO-001");
  tabSessions.promote(second,"PO-002");
  assert.equal(first.id,stable);
  assert.equal(first.draftId,undefined);
  tabSessions.slot(first.id).set("v",1);
  tabSessions.slot(second.id).set("v",2);
  const reopened = registry.openDocumentTab({...request,billNo:"PO-001",collaborationContext:{summary:"待办"}});
  assert.equal(reopened.created,false);
  assert.equal(reopened.tab.collaborationContext.summary,"待办");
  assert.equal(tabSessions.slot(reopened.tab.id).get("v"),1);
  first.settling=true;
  assert.equal(registry.openDocumentTab({...request,billNo:"PO-002",collaborationContext:{summary:"未切换"}}),undefined);
  assert.equal(second.collaborationContext,undefined);
  first.settling=false;
  first.dirty=true;
  registry.requestClose(stable);
  assert.equal(registry.pendingCloseTab.value,first);
  registry.cancelClose();
  const events=compile(read("modules/workspace/workspaceEvents.ts"),{"../../stores/tabs":stores});
  let calls=0;
  const stop=events.onDocumentMutated(()=>calls++);
  const saved=Response.json({billNo:"PO-003",version:0});
  await events.observeDocumentWrite(third,"account-A","/api/purchase-orders/draft",saved,()=>false);
  assert(third.draftId);
  await events.observeDocumentWrite(third,"account-A","/api/purchase-orders/draft",saved,()=>true);
  assert.equal(third.billNo,"PO-003");
  assert.equal(third.draftId,undefined);
  assert.equal(calls,1);
  calls=0;
  events.emitDocumentMutated({action:"saved"});
  stop();
  events.emitDocumentMutated({action:"approved"});
  assert.equal(calls,1);
  const seen=[];
  const unsubscribe=events.onDocumentMutated(e=>seen.push(e));
  for (const [verb,type] of Object.entries({"generate-tasks":"productionTask","generate-requisition":"purchaseRequisition",
    issue:"materialIssue","push-product-in":"productIn","push-material-scrap":"materialScrap",replenish:"productionTask",orders:"purchaseOrder"})) {
    const doc={billNo:"target",version:"4"};
    const data=verb==="orders"?{orders:[doc]}:verb==="generate-tasks"?{productionTasks:[doc]}:verb==="generate-requisition"?{requisitionNo:"target"}:doc;
    await events.observeDocumentWrite(first,"account-A","/api/production/"+verb,Response.json(data),()=>true);
    assert.equal(seen.at(-2).documentType,type);
    assert.equal(seen.at(-2).billNo,"target");
  }
  for (const version of [null,"",false,"3e2","9007199254740992",0,"42"]) {
    for (const verb of ["stock-in","reverse-stock-in","recount","audit-and-issue"]) {
      const before=seen.length;
      await events.observeDocumentWrite(first,"account-A","/api/outsourcing/"+verb,Response.json({version}),()=>true);
      assert.equal(seen.length,before+1);
      assert.equal(seen.at(-1).version,version==="42"?42:version===0?0:undefined);
    }
  }
  unsubscribe();
  const bind=compile("export function bind(tabs,session,onDocumentMutated,tabSessions,documentTypeByFormTabId,releaseDocumentLock){"+
    app.slice(app.indexOf("const stopMutations ="),app.indexOf("onBeforeUnmount(stopMutations)"))+"return stopMutations}");
  const releases=[];
  const unbind=bind.bind(registry,{accountSetId:vue.ref("account-A")},events.onDocumentMutated,tabSessions,()=>request.documentType,(_,no)=>releases.push(no));
  const mutate=(tab,action)=>events.emitDocumentMutated({accountSetId:"account-A",documentType:request.documentType,billNo:tab.billNo,action});
  first.lockedObjectId="PO-001";
  mutate(first,"saved");
  assert.equal(first.lockedObjectId,"PO-001");
  second.dirty=false;
  mutate(second,"approved");
  assert(second.stale);
  assert.equal(tabSessions.slot(second.id).size,0);
  third.dirty=true;
  mutate(third,"approved");
  assert(third.externalConflict);
  assert(third.dirty);
  const shellSource=read("modules/shell/useShellSession.ts");
  const guard=compile("export function blocked(owner,url){"+shellSource.slice(shellSource.indexOf("if (owner?.documentType && (owner.externalConflict"),shellSource.indexOf("if (owner?.documentType) owner.pendingWrites="))+"}");
  assert.equal(guard.blocked(third,{pathname:"/api/purchase-orders/draft"}).status,409);
  assert.equal(guard.blocked(third,{pathname:"/api/document-locks/purchaseOrder/PO-003"}),undefined);
  await events.observeDocumentWrite(third,"account-A","/api/purchase-orders/PO-003",new Response(null,{status:204}),()=>true,"DELETE");
  assert(registry.tabs.value.includes(third));
  assert(third.externallyDeleted && third.externalConflict && third.dirty && third.documentKey);
  mutate(second,"deleted");
  assert(!registry.tabs.value.includes(second));
  assert.equal(second.documentKey,undefined);
  unbind();
  const refresh=compile("export function loader(tabs,createListRecordTarget){const nextTick=async()=>{},documentTypeByFormTabId=()=>undefined,documentAppUnmounted=false,session={accountSetId:{value:'A'}};"+
    app.slice(app.indexOf("async function refreshTab("),app.indexOf("async function openCreateListRecord("))+"return refreshTab}");
  const retry={id:"a",listKey:"production-plan-list",billNo:"A"};
  let succeed=false;
  const reload=refresh.loader({activeTabId:{value:"a"},activeTab:{value:retry}},()=>({open:async row=>row.billNo==="A" && succeed}));
  await reload(retry);
  assert(retry.loadFailed);
  assert.equal(guard.blocked({...retry,documentType:"productionPlan"},{pathname:"/api/production/plans"}).status,409);
  succeed=true;
  await reload(retry);
  assert(!retry.loadFailed);
  const stock=read("modules/inventory/stock-count/StockCountForm.vue");
  const reject=compile("export function run(document){"+stock.slice(stock.indexOf("function applyDetail("),stock.indexOf("\n}",stock.indexOf("function applyDetail("))+2)+"return applyDetail({})}");
  assert.equal(reject.run({applyDetail:()=>false}),false);
  const generic=compile("export function load(tabs){const nextTick=async()=>{},documentTypeByFormTabId=()=> 'stockCount',documentAppUnmounted=false,session={accountSetId:{value:'A'}},"+
    "captureDocumentAccess=()=>()=>true,fetchDocumentDetail=async()=>({ok:true,data:{document:{billNo:'A'}}}),applyDocumentLock=async()=>true,"+
    "openableDocumentTarget=()=>({ref:{value:{applyDetail:()=>false}}});"+
    app.slice(app.indexOf("async function refreshTab("),app.indexOf("async function openCreateListRecord("))+"return refreshTab}");
  retry.pendingWrites=2;
  retry.dirty=true;
  await generic.load({activeTabId:{value:"a"},activeTab:{value:retry}})(retry);
  assert(retry.loadFailed && retry.dirty);
  assert.doesNotMatch(app.slice(app.indexOf("async function applyDocumentLock("),app.indexOf("function applyLockStateToTab(")),/tab\.dirty\s*=\s*false/);
  assert.match(read("modules/purchase/purchase-return/usePurchaseReturnDocument.ts"),/return document\.applyDetail\(detail, loadedMessage, sourceLineNo\)/);
  assert.equal(retry.pendingWrites,2);
  for (const [path,name] of [["production-plan/ProductionPlanForm.vue","loadPlan"],["bom/BomForm.vue","loadBom"]]) {
    const src=read("modules/production/"+path);
    const i=src.indexOf("async function "+name+"(");
    const testLoader=compile("export function load(form,emit){const noop=()=>{},canRead={value:true},planId={value:'old'},closeSources=noop,closeProductLookup=noop,"+
      "invalidateCommand=noop,closeProductSelector=noop,productApplyRequestSeq=new Map(),accessStillCurrent=()=>true,"+
      "pendingCopiedAuditConfirm={},pendingAuditPreviewMessage={},pendingAuditLatestBomCode={},pendingAuditLatestVersionNo={},pendingAuditBlocked={},pendingAuditBlockMessage={},"+
      "closeMaterialSelector=noop,closeParentMaterialSelector=noop,resetParentMaterialLookup=noop,hasError={},message={},versionConflict={},"+
      "fetchBomDetail=async()=>({ok:true,data:{id:'wrong'}}),fetchProductionPlanDetail=async()=>({ok:true,data:{billNo:'wrong'}}),applyPlanData=emit,applyBomData=emit;"+
      "let formGeneration=0,editSeq=0,accessEpoch=0,editRevision=0;"+src.slice(i,src.indexOf("\n}",i)+2)+"return "+name+"}");
    const form={baseBomId:"original",billNo:"A"};
    assert.equal(await testLoader.load(form,()=>assert.fail("错单不得写入或清脏"))("A"),false);
    assert.equal(form.baseBomId,"original");
  }
  const host=read("modules/workspace/DocumentTabHost.vue");
  assert.match(host,/:inert="tab.loadingDetail \|\| tab.loadFailed \|\| tab.externalConflict"/);
  const scroll=compile("export function leave(slot,scrollRestored){const props={tab:{kind:'list'}},scrollers=()=>[],onBeforeUnmount=fn=>fn();"+
    host.slice(host.indexOf("onBeforeUnmount(()=>"),host.indexOf("onMounted(async"))+"}");
  const positions=new Map([["scroll",[[0,77]]]]);
  scroll.leave(positions,false);
  assert.deepEqual(positions.get("scroll"),[[0,77]]);
  scroll.leave(positions,true);
  assert.deepEqual(positions.get("scroll"),[]);
  const silent=compile("export function begin(silent,listState){const loading={},stateMessage={};"+
    list.slice(list.indexOf("loading.value = !silent;"),list.indexOf("if (!silent || filters.conflict)"))+"}");
  const empty={value:"empty"};
  silent.begin(true,empty);
  assert.equal(empty.value,"empty");
  silent.begin(false,empty);
  assert.equal(empty.value,"ready");
  const cash=read("modules/finance/CashTransferForm.vue");
  const accounts=compile("export async function resume(form){const accounts={},accountsLoading={},accountsLoadError={},accountEpoch=1,fetchSnapshotListRows=async()=>({ok:true,data:{rows:[],total:0}});"+
    cash.slice(cash.indexOf("async function loadAccountsOnce"),cash.indexOf("function accountChanged"))+"await loadAccountsOnce()}");
  const transfer={sourceAccountId:"A",targetAccountId:"B",currency:"USD"};
  await accounts.resume(transfer);
  assert.deepEqual(transfer,{sourceAccountId:"A",targetAccountId:"B",currency:"USD"});
  const plan=read("modules/production/production-plan/ProductionPlanForm.vue");
  const redact=compile("export function clean(entryLines,canSales){const closeSources=()=>{};"+
    plan.slice(plan.indexOf("function redactSources"),plan.indexOf("watch(canSales"))+"redactSources()}");
  const lines={value:[{sourceSalesOrderNo:"SO",sourceLine:1,allocatableQty:3,remark:"local"}]};
  redact.clean(lines,{value:true});
  assert.equal(lines.value[0].sourceSalesOrderNo,"SO");
  redact.clean(lines,{value:false});
  assert.deepEqual(lines.value,[{remark:"local"}]);
  let destroy;
  const state=compile(read("modules/workspace/tabState.ts"),{"../../stores/tabs":stores,
    vue:{...vue,onBeforeUnmount:fn=>{destroy=fn;},watch:()=>{}}});
  assert.match(read("modules/sales/sales-out/useSalesOutDocument.ts"), /useDocumentModule\(\{/);
  assert.match(read("modules/documents/useDocumentModule.ts"), /documentModuleSnapshots\.set/);
  for (const path of ["outsourcing/OutsourcingDocumentForm.vue",
    "finance/CashTransferForm.vue","production/production-plan/ProductionPlanForm.vue",
    "production/production-task/ProductionTaskForm.vue","production/bom/BomForm.vue"]) {
    const fields=read("modules/"+path).match(/rememberForm\(\{([^}]+)\}/)[1].split(",");
    const sample=value=>Object.fromEntries(fields.map(k=>[k,k==="form"?vue.reactive({remark:value}):vue.ref([value])]));
    tabSessions.slot(stable).delete("form");
    state.rememberForm(sample(path),()=>"");
    destroy();
    const fresh=sample("");
    assert.equal(state.rememberForm(fresh,()=>""),true);
    assert.equal(fresh.form.remark,path);
    assert.deepEqual(fresh.message.value,[path]);
  }
  assert.match(list,/if \(!silent \|\| filters.conflict\)/);
  assert.match(list,/initial !== signature\(\)/);
  for(const path of readdirSync(new URL("../../frontend/src/",import.meta.url),{recursive:true}).filter(p=>/\.(ts|vue)$/.test(p)))
    if (path === "services/outputPipeline.ts") {
      assert.deepEqual(read(path).match(/window\.open\([^)]*\)/g),['window.open("about:blank", "_blank")']);
      assert.match(read(path),/tab\.opener = null/);
    } else assert.doesNotMatch(read(path),/window\.open\s*\(/,path);
  registry.resetTabsSilently();
  assert.equal(tabSessions.slot(stable).size,0);
  assert.equal(registry.tabs.value.length,1);
  const tabs = useTabStore();
  const original = globalThis.window;
  let discard = false;
  globalThis.window = { confirm: () => discard };
  try {
    tabs.openTab({ id: "record" });
    const handler = app.slice(app.indexOf("function markRecordCostDirty"), app.indexOf("const catalogScope"));
    const guard = record.slice(record.indexOf("const showCost"), record.indexOf("watch(", record.indexOf("const showCost")));
    const build = compile(`export function setup(tabs, ref, appFeedback) {
      ${handler}
      const props = { recordId: "record" };
      const emit = (event, id, value) => markRecordCostDirty(id, value);
      ${guard}
      return { showCost, markDraft, returnToRecord };
    }`).setup;
    assert.match(record, /@dirty="markDraft"/);
    assert.match(app, /@cost-dirty="markRecordCostDirty"/);
    const page = build(tabs, vue.ref, appFeedback);
    page.showCost.value = true;
    page.markDraft(true);
    await page.returnToRecord();
    assert.equal(page.showCost.value, true);
    tabs.activeTabId.value = "home";
    assert.equal(tabs.activeTabId.value, "record");
    assert.equal(tabs.openTab({ id: "next" }), false);
    tabs.requestClose("record");
    assert.equal(tabs.pendingCloseTab.value.id, "record");
    tabs.cancelClose();
    discard = true;
    await page.returnToRecord();
    assert.equal(page.showCost.value, false);
    assert.equal(tabs.activeTab.value.dirty, false);
    page.markDraft(true);
    const approval=await tabs.confirmLeave("next");
    assert.equal(tabs.activeTab.value.dirty,true);
    assert.equal(tabs.openTab({ id: "wrong" },undefined,approval),false);
    assert.equal(tabs.activeTab.value.dirty,true);
    assert.equal(tabs.openTab({ id: "next" },undefined,approval), true);
    assert.equal(tabs.tabs.value.find(t => t.id === "record").dirty, false);
  } finally {
    if (original === undefined) delete globalThis.window;
    else globalThis.window = original;
  }
});

test("collision inspection controls and outgoing parameters require manage", async () => {
  const page = read("modules/master-data/fitment/ProductFitmentPage.vue");
  assert.match(page, /v-if="manage" @click="grouped/);
  assert.match(page, /in visibleIssues/);
  const requests = [];
  const { issues, useFitment } = compile(read("modules/master-data/fitment/useFitment.ts"), {
    vue: { ...vue, onBeforeUnmount() {} },
    "../../../services/productFitmentApi": { fitmentApi: () => ({ request(url) { requests.push(url); return []; } }) }
  });
  const fields = page.slice(page.indexOf("const visibleIssues"), page.indexOf("watch(manage,"));
  const visible = compile(`export function filters(computed, props, issues) {
    const manage = computed(()=>props.manage);
    ${fields}
    return visibleIssues.value;
  }`).filters;
  for (const manage of [false,true]) {
    assert.equal("collision" in visible(vue.computed, { manage }, issues), manage);
    const state = useFitment("account", () => manage);
    state.grouped.value = true;
    state.missing.value = ["vehicle","collision"];
    await state.load();
    const query = new URLSearchParams(requests.pop().split("?")[1]);
    assert.equal(query.has("grouped"), manage);
    assert.deepEqual(query.getAll("missing"), manage ? ["vehicle","collision"] : ["vehicle"]);
  }
});

test("material records keep cost controls and independent fitment, entry rows and notices follow page policy", () => {
  assert.doesNotMatch(record, /FitmentEditor|showFitment|适配车型/);
  assert.doesNotMatch(list, /__fitment|openFitment/);
  assert.match(record, /<CostCardEditor/);
  const { activate } = compile(`export function activate(showCost, dirtyHint) {
    const props = { dirty: true };
    ${record.slice(record.indexOf("function openCost"), record.indexOf("const showCost"))}
    openCost();
  }`);
  for (const active of [true, false]) {
    const hint = vue.ref(false);
    activate(vue.ref(active), hint);
    assert.equal(hint.value, !active);
  }
  assert.match(read("modules/shell/CatalogWorkspace.vue"), /<ProductFitmentPage/);
  const opening = read("modules/inventory/opening-stock/OpeningStockPage.vue");
  const { exercise } = compile(`export function exercise(rows, table, canEdit) {
    ${opening.slice(opening.indexOf("function addRow"), opening.indexOf("function updateAmount"))}
    return { addRow, removeRow };
  }`);
  const first = {}, last = {}, rows = {value:[first,last]}, editable = {value:true};
  let cleared = false;
  const actions = exercise(rows, {value:{rowVisible:()=>false,clearFilters:()=>cleared=true}}, editable);
  actions.addRow(first);
  assert.equal(cleared,true);
  assert.equal(rows.value[2],last);
  actions.removeRow(last);
  actions.removeRow(last);
  assert.equal(rows.value.length,2);
  assert.equal(rows.value[0],first);
  editable.value=false;
  actions.removeRow(first);
  actions.addRow(first);
  assert.equal(rows.value.length,2);
  assert.doesNotMatch(opening, /addOpeningStockRow|key: "operation"/);
  assert.match(opening, /v-if="canEdit && table\?\.activeCount" #tools/);
  const issue = read("modules/outsourcing/OutsourcingDocumentForm.vue");
  assert.match(issue, /kind === 'issue' && batchEditable && lines.length > 1/);
  const rowControls = issue.match(/<template v-if="column.key === 'rowNo'">([\s\S]*?)<\/template>\s*<span v-else-if=/)?.[1];
  assert.ok(rowControls, "the sequence cell must not render a second value block");
  assert.match(rowControls, /v-if="kind === 'workOrder' && canEdit"[^>]*can-add can-remove/);
  assert.doesNotMatch(rowControls.slice(rowControls.indexOf("v-else")), /can-add/);
  assert.doesNotMatch(issue, /key: "remove"/);
  assert.match(issue, /productInput\?\.querySelector\('input'\)\?\.focus\(\)/);
  assert.match(issue, /function clearParentLine\(\)[^]*?lines\.splice\(0, lines\.length, emptyLine\(\)\)/);
  assert.match(issue, /'data-testid':testPrefix\+'-entry-row'/);
  assert.match(issue, /'outsourcing-component-entry-row'/);
  assert.match(issue, /tr\[data-entry-kind\] td\)\s*\{\s*padding-block: 0;/);
  for (const path of ["purchase/purchase-requisition/PurchasePlanningEntryTable", "master-data/fitment/FitmentEditor",
    "master-data/costing/CostCardEditor", "master-data/partner-price/PartnerPricePage"]) {
    assert.match(read("modules/"+path+".vue"), /<EntryRowActions[^]*?@add=[^]*?@remove=/);
  }
  const requisition = read("modules/purchase/purchase-requisition/PurchaseRequisitionForm.vue");
  const { select } = compile(`export function select(entryLines, manual) {
    const canEdit = {value:true}, productOpen = {value:false};
    const clientUuid = () => "new", markDirty = () => {};
    ${requisition.slice(requisition.indexOf("let replacement:"),requisition.indexOf("async function retire"))}
    selectReplacement(0, true);
    addProduct({code:"middle"});
  }`);
  const lines = {value:[first,last]};
  select(lines, {value:false});
  assert.deepEqual(lines.value,[first,last]);
  select(lines, {value:true});
  assert.equal(lines.value[1].productCode,"middle");
  assert.equal(lines.value[2],last);
  assert.match(read("modules/master-data/costing/CostCardEditor.vue"), /operations.length >= 100/);
  const policy = compile(read("app/deliveryEntryPolicy.ts"), {
    "./deliveryEntryPolicy.generated": compile(read("app/deliveryEntryPolicy.generated.ts"))
  });
  for (const id of ["opening-stock-settings","account-set-settings","security-settings","notification-provider-settings"]) {
    assert.equal(policy.entryNotice(id),"");
    assert.equal(policy.deliveryEntryLabel(id),"");
    assert.equal(policy.isDeliveryEntryAccessible(id),true);
  }
  assert.equal(policy.entryNotice("delivery-notice-form-list"), "");
  assert.equal(policy.entryNotice("outsourcing-scrap-form"), "");
});

test("目录标识仅受账套、登录用户和实际目录权限影响，重排不清空草稿与写锁", async t => {
  const session = compile(read("stores/session.ts"), { vue }).useSessionStore();
  const relevant = ["master.product.write","master.fitment.manage","master.fitment.read",
    "sales.catalog.manage","sales.catalog.read","sales.catalogPrice.manage","sales.catalogPrice.read"];
  session.permissionCodes.value = [...relevant, "inventory.stock.view"];
  session.accountSetId.value = "A";
  session.authenticatedUsername.value = "alice";
  const tab = { dirty:true, pendingWrites:1 };
  const scope = vue.effectScope();
  t.after(() => scope.stop());
  assert.match(app, /<CatalogWorkspace[^>]*:key="catalogScope"/);
  const { catalogScope } = scope.run(() => drive(section(app,"const catalogScope","function openFitmentBookmark"), {
    session, ref:vue.ref, computed:vue.computed, watch:vue.watch,
    fitmentPermissions:{manage:"master.fitment.manage",read:"master.fitment.read"},
    partnerTab:()=>tab, markPartnerDirty:(_,value)=>{ tab.dirty=value; }
  }, "catalogScope"));
  const original = catalogScope.value;
  session.permissionCodes.value.reverse();
  await vue.nextTick();
  assert.equal(catalogScope.value,original);
  session.permissionCodes.value = ["sales.inquiry.use", ...relevant, ...relevant];
  await vue.nextTick();
  assert.equal(catalogScope.value,original);
  assert.deepEqual(tab,{dirty:true,pendingWrites:1});
  for (const code of relevant) {
    session.permissionCodes.value = relevant.filter(key => key !== code);
    assert.notEqual(catalogScope.value, original, code);
  }
  session.permissionCodes.value = [...relevant];
  session.accountSetId.value = "B";
  assert.notEqual(catalogScope.value, original);
  await vue.nextTick();
  assert.deepEqual(tab,{dirty:false,pendingWrites:0});
  session.accountSetId.value = "A";
  assert.equal(catalogScope.value,original);
  session.authenticatedUsername.value = "bob";
  assert.notEqual(catalogScope.value, original);
});

const dictionarySource = read("modules/master-data/fitment/VehicleDictionary.vue");
async function dictionaryState(t, request) {
  const scope = vue.effectScope();
  t.after(() => scope.stop());
  const writes = [];
  const state = scope.run(() => drive(section(dictionarySource,"const controller =", "</script>"), {
    ref:vue.ref, computed:vue.computed, watch:vue.watch, onBeforeUnmount:vue.onScopeDispose,
    props:{manage:true,account:"A"}, emit:(key,value)=>{ if (key==="writing") writes.push(value); },
    ...compile(read("modules/master-data/useReadChannel.ts"), {vue}),
    fitmentApi:(account,id,signal)=>({ request:(path,body,method)=>request({path,body,method,signal}) })
  }, "previewMerge,confirmMerge,cancel,source,target,plan,writing,previewing,error,save,edit,submit,refresh,busy"));
  await vue.nextTick();
  return { ...state, writes, close:()=>scope.stop() };
}

test("vehicle dictionary serializes submits and reports refresh errors separately", async t => {
  const form = section(dictionarySource,"<form","</form>");
  assert.equal(form.match(/<input :disabled="busy"/g)?.length, 3);
  const paths = [];
  const state = await dictionaryState(t, async ({path}) => {
    if (!paths.length && path === "dictionary") return [];
    paths.push(path);
    if (path === "dictionary") throw new Error();
  });
  state.edit();
  state.save();
  state.save();
  await state.submit("", {});
  await state.refresh();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(paths, ["models", "dictionary"]);
  assert.match(state.error.value, /读取失败/);
  assert.equal(state.busy.value, false);
});

test("车型合并预览可取消、关闭和超时重试，旧响应不回填，确认合并独占写锁", async t => {
  t.mock.timers.enable({apis:["setTimeout"]});
  const calls = [];
  const state = await dictionaryState(t, request => {
    if (request.path==="dictionary") return Promise.resolve([]);
    const pending=deferred();
    calls.push({...request, ...pending});
    return pending.promise;
  });
  function start() {
    state.source.value = {id:"old",version:1};
    state.target.value = {id:"new",version:2};
    return state.previewMerge();
  }
  assert.match(section(dictionarySource,"<section v-if=\"source","</section>"),/:disabled="writing" @click="cancel">取消/);
  const cancelled = start();
  assert.equal(calls[0].path,"models/merge-preview");
  assert.equal(state.previewing.value,true);
  assert.equal(state.busy.value,false);
  state.cancel();
  assert.equal(calls[0].signal.aborted,true);
  assert.equal(state.source.value,undefined);
  const expired = start();
  calls[0].resolve({confirmation:"cancelled"});
  await cancelled;
  assert.equal(state.plan.value,undefined);
  assert.equal(state.previewing.value,true);
  t.mock.timers.tick(14999);
  assert.equal(calls[1].signal.aborted,false);
  t.mock.timers.tick(1);
  assert.equal(calls[1].signal.aborted,true);
  assert.equal(state.previewing.value,false);
  assert.match(state.error.value,/超时/);
  const retry = state.previewMerge();
  calls[2].resolve({confirmation:"latest"});
  await retry;
  calls[1].resolve({confirmation:"late"});
  await expired;
  assert.equal(state.error.value,"");
  assert.equal(state.plan.value.confirmation,"latest");
  assert.deepEqual(state.writes,[]);
  const save = state.confirmMerge();
  state.confirmMerge();
  state.cancel();
  t.mock.timers.tick(16000);
  assert.equal(calls.length,4);
  assert.equal(calls[3].path,"models/merge");
  assert.equal(calls[3].method,"POST");
  assert.deepEqual(calls[3].body,{source:"old",sourceVersion:1,target:"new",targetVersion:2,confirmation:"latest"});
  assert.equal(calls[3].signal.aborted,false);
  assert.equal(state.writing.value,true);
  assert.equal(state.source.value.id,"old");
  assert.deepEqual(state.writes,[true]);
  calls[3].resolve({});
  await save;
  assert.deepEqual(state.writes,[true,false]);
  const closed = start();
  state.close();
  assert.equal(calls[4].signal.aborted,true);
  calls[4].resolve({confirmation:"closed"});
  await closed;
  t.mock.timers.tick(16000);
  assert.equal(state.error.value,"");
  assert.equal(state.plan.value,undefined);
});

test("cancelled collision preview clears the previous error", async () => {
  const source = read("modules/master-data/fitment/FitmentEditor.vue");
  const { attempt } = compile(`export async function attempt(ref) {
    const editable = ref(true), error = ref("上次失败"), busy = ref(false), writing = ref(false), draft = ref({});
    const controller = new AbortController(), cancel = () => {}, confirmShared = () => false;
    const api = { preview: async () => ({ sources: [{}] }) };
    ${source.slice(source.indexOf("async function save"), source.indexOf("</script>"))}
    await save();
    return error.value;
  }`);
  assert.equal(await attempt(vue.ref), "");
});

test("fitment aborts superseded pages and outstanding requests on account unmount", async () => {
  let unmount;
  const signals = [];
  const { useFitment } = compile(read("modules/master-data/fitment/useFitment.ts"), {
    vue: { ...vue, onBeforeUnmount(fn) { unmount = fn; } },
    "../../../services/productFitmentApi": { fitmentApi(_, __, signal) {
      signals.push(signal);
      return { request: () => new Promise((_, reject) =>
        signal.addEventListener("abort", () => reject(new DOMException("", "AbortError")))) };
    } }
  });
  const state = useFitment("account", () => true);
  const first = state.load();
  const second = state.load(2);
  assert.deepEqual(signals.map(s => s.aborted), [false, true, false]);
  await first;
  assert.equal(state.busy.value, true);
  unmount();
  await second;
  assert.ok(signals.every(s => s.aborted));
  assert.equal(state.error.value, "");
});

test("partner material pages use separate permissions and are published", () => {
  const entries = moduleCatalog.find(m => m.name === "基础资料").groups[0].entries.slice(3, 5);
  const generated = compile(read("app/deliveryEntryPolicy.generated.ts"));
  const policy = compile(read("app/deliveryEntryPolicy.ts"), { "./deliveryEntryPolicy.generated": generated });
  for (const [index, side] of ["customer", "supplier"].entries()) {
    const entry = entries[index];
    assert.equal(entry.id, side + "-material-price");
    assert.equal(entry.label, index ? "供应商物料与价格" : "客户物料与价格");
    assert.ok(read("modules/shell/homeNavigation.ts").includes('"' + entry.id + '"'));
    assert.match(app, /partnerManage\(entry.id\)[\s\S]*markPartnerDirty\(entry.id, false\)/);
    assert.equal(entry.mode, "shell");
    for (const permission of ["master.customerMaterialPrice.read", "master.customerMaterialPrice.manage",
      "master.supplierMaterialPrice.read", "master.supplierMaterialPrice.manage", "master.data.manage", ""]) {
      assert.equal(nav.hasEntryPermission(entry, key => key === permission), permission.startsWith("master." + side + "MaterialPrice."));
    }
    assert.equal(policy.deliveryPolicyForEntry(entry.id).exposure, "published");
    assert.equal(policy.isDeliveryEntryAccessible(entry.id), true);
  }
});

test("采购计划不再注册常规入口，仅订单来源可打开抽屉", () => {
  for (const text of [app, list, read("modules/catalog.ts"), read("modules/shell/homeNavigation.ts")])
    assert.doesNotMatch(text, /purchase-plan-(list|form)/);
  assert.match(read("modules/purchase/purchase-order/PurchaseOrderForm.vue"), /<PurchasePlanForm v-if="historyPlan/);
});

test("采购跟踪受订单读取权控制，可经列表搜索但不注册新建表单", () => {
  const entry = moduleCatalog.flatMap(m => m.groups.flatMap(g => g.entries)).find(e => e.id === "purchase-order-tracking");
  assert.equal(entry.mode, "list");
  assert.match(list, /pushDownPurchaseIn',row,notify/);
  assert.match(read("modules/purchase/OrderTracking.vue"), /<PurchasePlanForm v-if="history" :key="history"/);
  assert.equal(nav.hasEntryPermission(entry, p => p === "purchase.in.create"), false);
  const home = compile(read("modules/shell/homeNavigation.ts"), {
    "../../components/list/useDataListDefinition": { hasDataListDefinition: key => key === entry.id },
    "../reports/reportRegistry": { isRegisteredReportEntry: () => false }
  });
  const search = grant => home.searchHomeNavigation([{name:"采购",groups:[{entries:[entry]}]}], "订单执行", item =>
    nav.hasEntryPermission(item, permission => permission === grant));
  assert.deepEqual(search("purchase.order.read")[0].entries,[entry]);
  assert.deepEqual(search("purchase.order.audit"),[]);
  assert.equal(home.isImplementedHomeEntry({...entry,mode:"form"}),false);
  assert.match(read("modules/purchase/OrderTracking.vue"), /<PurchasePlanForm v-if="history"/);
});

test("跟踪三种物料显示模式均保留数量、单位和币种", () => {
  const { trackingFieldVisible } = compile(read("app/displayMode.ts"));
  const fields = ["productCode","partnerMaterialCode","remainingQty","unit","currency"];
  const visible = mode => fields.filter(field => trackingFieldVisible(field,mode));
  assert.deepEqual(visible("BOTH"),fields);
  assert.deepEqual(visible("OWN"),["productCode",...fields.slice(2)]);
  assert.deepEqual(visible("PARTNER"),fields.slice(1));
});

test("执行跟踪空页保留分组、旧版操作保留筛选和输入，权限失效清空", async () => {
  const source = read("modules/purchase/OrderTracking.vue").split('<script setup lang="ts">')[1].split("</script>")[0];
  const totals=[{unit:"未知单位",orderQty:"5"},{currency:"USD",amount:"8"},{currency:"CNY",amount:"7"}];
  const requests=[];
  const component=compile(`
    const defineProps=()=>({columns:[]}),defineEmits=()=>()=>{};
    const fetch=(...args:any[])=>transport(...args);
    import {transport} from "mock";
    ${source}
    export {rows,totals,load,changeLine,filters,reason,message,selected};
  `, {
    "../../composables/useOutputTask.ts":outputFixture(),
    mock:{transport:async (url,options)=>{
      requests.push([url,options]);
      return requests.length===1 ? Response.json({rows:[],total:4,totals}) : new Response("",{status:requests.length===2?409:403});
    }},
    vue:{...vue,onMounted:()=>{},onBeforeUnmount:()=>{}},
    "../../stores/session":{useSessionStore:()=>({accountSetId:vue.ref("a"),authenticatedUsername:vue.ref("user")})},
    "../../app/displayMode":compile(read("app/displayMode.ts"))
  });
  await component.load(9);
  assert.deepEqual(component.totals.value,totals);
  component.filters.material="料号";
  component.reason.value="原因";
  const row={orderId:"o",orderLineId:"l",version:"4",billNo:"PO",lineNo:"3"};
  await component.changeLine(row);
  assert.deepEqual(JSON.parse(requests[1][1].body),{documentId:"o",lineId:"l",expectedVersion:"4",reason:"原因"});
  assert.match(component.message.value,/刷新/);
  assert.equal(component.reason.value,"原因");
  assert.equal(component.filters.material,"料号");
  await component.changeLine(row);
  assert.deepEqual(component.totals.value,[]);
  assert.equal(component.filters.material,undefined);
});

test("跟踪下载保留服务端防公式转义、负数、引号和跨行文本", async () => {
  const source = read("modules/purchase/OrderTracking.vue").split('<script setup lang="ts">')[1].split("</script>")[0];
  const csv = "\ufeff\"' \ufeff=2\",\"'@name\",\"'+1\",\"'-2\",\"-2\",\"a\"\"b\nc\"\r\n";
  const urls=[];
  let saved;
  const component=compile(`
    const defineProps=()=>({columns:[]}),defineEmits=()=>()=>{};
    import {fetch,document,URL,setTimeout} from "transport";
    ${source}
    export {download,outputMode};
  `, {
    "../../composables/useOutputTask.ts":outputFixture(),
    "../../services/outputPipeline.ts":outputFixture({account:"a",
      fetch:async url=>{urls.push(url);return new Response(csv,{headers:{"Content-Type":"text/csv"}});},
      URL:{createObjectURL:blob=>{saved=blob;return "blob:local";}}
    }),
    transport:{
      fetch:async url=>{urls.push(url);return new Response(csv,{headers:{"Content-Type":"text/csv"}});},
      document:{createElement:()=>({click(){}})},URL:{createObjectURL:blob=>{saved=blob;return "blob:local";}},setTimeout:()=>{}
    },
    vue:{...vue,onMounted:()=>{},onBeforeUnmount:()=>{}},
    "../../stores/session":{useSessionStore:()=>({accountSetId:vue.ref("a"),authenticatedUsername:vue.ref("user")})},
    "../../app/displayMode":compile(`
      const localStorage = {getItem:key=>key.endsWith(":output") ? "PARTNER" : "OWN"};
      ${read("app/displayMode.ts")}
    `)
  });
  assert.equal(component.outputMode(),"PARTNER");
  await Promise.all([component.download(),component.download()]);
  assert.equal(urls.length,1);
  assert.match(urls[0],/displayMode=PARTNER/);
  assert.doesNotMatch(urls[0],/pageSize/);
  assert.deepEqual(Buffer.from(await saved.arrayBuffer()),Buffer.from(csv));
});

test("367 all ten master definitions share the saved draft guard, including version zero", () => {
  const registry = read("modules/master-data/registry.ts");
  const { canAuditMasterDraft } = compile(read("modules/master-data/auditedMaintenance.ts"));
  const types = Array.from(registry.matchAll(/type: "(\w+)",\s*maintainPermission: (?:MASTER_DATA_MAINTAIN_PERMISSION|PERMISSIONS\.MASTER_PRODUCT_WRITE)/g), m=>m[1]);
  assert.equal(new Set(types).size, 10);
  const record = { id:"row", code:"ABC", version:0, auditStatus:"草稿", canMaintain:true, dirty:false, busy:false,
    attachmentBlocked:false, switching:false, sessionKey:"user", recordSession:"user", accountId:"account", recordAccount:"account" };
  for (const auditStatus of ["DRAFT","未审核","草稿"]) assert.equal(canAuditMasterDraft({...record,auditStatus}),true);
  for (const patch of [{id:" "},{code:""},{dirty:true},{busy:true},{attachmentBlocked:true},{canMaintain:false},
    {switching:true},{recordSession:"prior"},{recordAccount:"other"},{accountId:"",recordAccount:""},
    ...["已审核","REVERSED","陌生状态","",undefined,null].map(auditStatus=>({auditStatus})),
    ...[undefined,null,"",false,-1,1.1,Number.MAX_SAFE_INTEGER+1].map(version=>({version}))]) {
    assert.equal(canAuditMasterDraft({...record,...patch}),false,JSON.stringify(patch));
  }
});

test("367 first save confirms identity-only replies in place and never audits automatically", async () => {
  for (const patch of [{},{id:"different"},{version:1},{auditStatus:"unknown"}]) {
    const row={id:"saved",code:"A",version:0,auditStatus:"未审核"};
    const {actions,target,tabs,writes}=editor("product",[],false,{
      createMasterData:async()=>({ok:true,data:{rows:[{id:row.id,code:row.code}]}}),
      fetchListRows:async(key,query)=>{
        assert.equal(key,"product-master-list");
        assert.deepEqual(query.columnFilters.code,{operator:"等于",value:"A"});
        return {ok:true,data:{total:1,rows:[{...row,...patch}]}};
      }
    });
    target.productId="";
    await actions.saveActiveMasterRecord();
    assert.equal(target.productId,"saved");
    assert.equal(target.editing,true);
    assert.equal(tabs.activeTabId.value,target.id);
    assert.equal(writes.length,0);
    await actions.auditActiveMasterRecord();
    assert.equal(writes.length,Object.keys(patch).length ? 0 : 1);
  }
});

const createdDraft = {id:"saved",code:"A",version:0,auditStatus:"未审核"};
const identityReply = {ok:true,data:{rows:[{id:"saved",code:"A"}]}};
const draftReply = {ok:true,data:{total:1,rows:[createdDraft]}};
function pendingCreate(type="product", reply=identityReply) {
  const reads=[], creates=[];
  const flow=editor(type,[{name:"remark"}],false,{
    createMasterData:async (...args)=>{ creates.push(args); return reply; },
    fetchListRows(key,query,{signal}) {
      const read=deferred();
      const {target,tabs}=flow;
      reads.push({...read,signal,key,query,atStart:[target.saving,target.editing,target.productId,
        target.originalCode,target.version,tabs.activeTabId.value,tabs.tabs.value[0].dirty]});
      return read.promise;
    }
  });
  return {...flow,reads,creates};
}

test("367 R2 every identity-only POST binds its tab and releases saving before the independent GET",async()=>{
  for(const type of ["product","customer","supplier","warehouse"]) {
    const {actions,target,reads,creates,writes,scope}=pendingCreate(type);
    await actions.saveActiveMasterRecord();
    const key=type+"-master-list";
    assert.equal(reads.length,1);
    assert.equal(reads[0].key,key);
    assert.deepEqual(reads[0].query.columnFilters.code,{operator:"等于",value:"A"});
    assert.deepEqual(reads[0].atStart,[false,true,"saved","A",null,key+":record:A",false]);
    await actions.auditActiveMasterRecord();
    await actions.saveActiveMasterRecord();
    assert.equal(reads.length,1);
    assert.equal(reads[0].signal.aborted,false);
    assert.equal(writes.length,0);
    reads[0].resolve(draftReply);
    await vue.nextTick();
    assert.equal(target.version,0);
    assert.equal(creates.length,1);
    assert.equal(writes.length,0);
    await actions.auditActiveMasterRecord();
    assert.equal(writes.length,1);
    scope.stop();
  }
});

test("367 R3 owner loss clears pending checks and ignores late responses, tab changes only suspend them",async()=>{
  for (const change of ["close","replace","tab","switching","tenant","login","epoch","revoke","unmount"]) {
    const {actions,target,reads,creates,tabs,masterRecords,scope,session,accountSetSwitching}=pendingCreate();
    await actions.saveActiveMasterRecord();
    assert.equal(reads[0].signal.aborted,false);
    if(change==="close") tabs.closeNow(target.id);
    if(change==="replace") masterRecords[target.id]={...target,draftCheckContext:undefined};
    if(change==="tab") tabs.activeTabId.value="home";
    if(change==="switching") accountSetSwitching.value=true;
    if(change==="tenant") session.accountSetId.value="another";
    if(change==="login") session.authenticatedUsername.value="someone";
    if(change==="epoch") session.loginEpoch.value++;
    if(change==="revoke") session.permissionCodes.value=["inventory.stock.view"];
    if(change==="unmount") scope.stop();
    assert.equal(reads[0].signal.aborted,true,change);
    assert.equal(Boolean(target.draftCheckContext),["tab","switching"].includes(change),change);
    reads[0].resolve(draftReply);
    await vue.nextTick();
    assert.equal(target.version,null,change);
    assert.equal(target.editing,true);
    assert.equal(target.saving,false);
    if(change==="revoke") {
      session.permissionCodes.value=["master.product.write"];
      await actions.saveActiveMasterRecord();
      assert.equal(reads.length,1);
      assert.match(target.error,/版本缺失/);
    }
    assert.equal(creates.length,1);
    scope.stop();
  }
});

test("367 R3 unrelated grant changes during POST and GET preserve the same read, PATCH and audit",async()=>{
  const stock="inventory.stock.view", sales="sales.order.read";
  for(const type of ["product","customer","supplier","warehouse"]) {
    const post=deferred();
    const manage=type==="product"?["master.product.write","master.product.audit","master.product.delete"]:["master.data.manage"];
    const {actions,target,tabs,reads,creates,writes,session,scope}=pendingCreate(type,post.promise);
    const saving=actions.saveActiveMasterRecord();
    session.permissionCodes.value=[...manage,sales];
    post.resolve(identityReply);
    await saving;
    assert.equal(reads.length,1);
    const context=target.draftCheckContext;
    assert.ok(context);
    assert.equal(context.includes(sales),false);
    for(const codes of [[...manage,sales,stock],[stock,...manage,sales],[stock,...manage],[...manage]]) {
      session.permissionCodes.value=codes;
      assert.equal(target.draftCheckContext,context);
      assert.equal(reads[0].signal.aborted,false);
      assert.equal(reads.length,1);
    }
    reads[0].resolve(draftReply);
    await vue.nextTick();
    assert.equal(target.draftCheckContext,undefined);
    assert.equal(target.version,0);
    actions.updateActiveMasterField("remark","回查后修改");
    tabs.tabs.value[0].dirty=true;
    const patch=actions.saveActiveMasterRecord();
    session.permissionCodes.value=[stock,...manage];
    await patch;
    assert.equal(target.version,1);
    assert.equal(tabs.tabs.value[0].dirty,false);
    const audit=actions.auditActiveMasterRecord();
    session.permissionCodes.value=[...manage,stock];
    await audit;
    assert.equal(creates.length,1);
    assert.deepEqual(writes.map(w=>w.method),["PATCH","POST"]);
    assert.deepEqual(writes[0].body,{version:0,expectedId:"saved",changes:{remark:"回查后修改"}});
    assert.equal(writes[1].url,"/api/master-data/"+type+"/A/audit?expectedId=saved");
    assert.equal(target.form.auditStatus,"已审核");
    assert.equal(target.version,2);
    scope.stop();
  }
});

test("367 R3 a suspended record loses its marker on real owner changes or close, even if the owner returns",async()=>{
  for(const change of ["close","revoke","tenant","login"]) {
    const {actions,target,tabs,reads,session,scope}=pendingCreate();
    await actions.saveActiveMasterRecord();
    tabs.activeTabId.value="home";
    assert.ok(target.draftCheckContext);
    if(change==="close") tabs.closeNow(target.id);
    if(change==="tenant") session.accountSetId.value="other";
    if(change==="login") session.authenticatedUsername.value="other";
    if(change==="revoke") session.permissionCodes.value=[];
    assert.equal(target.draftCheckContext,undefined,change);
    session.permissionCodes.value=["master.data.manage"];
    session.accountSetId.value="tenant";
    session.authenticatedUsername.value="operator";
    tabs.activeTabId.value=target.id;
    assert.equal(reads.length,1);
    reads[0].resolve(draftReply);
    await vue.nextTick();
    assert.equal(target.version,null);
    scope.stop();
  }
});

test("367 R3 cancelled account switch resumes only the same account, revoked and regranted POST stays blocked",async()=>{
  const flow=pendingCreate();
  await flow.actions.saveActiveMasterRecord();
  flow.accountSetSwitching.value=true;
  assert.equal(flow.reads[0].signal.aborted,true);
  flow.accountSetSwitching.value=false;
  assert.equal(flow.reads.length,2);
  flow.reads[1].resolve(draftReply);
  await vue.nextTick();
  assert.equal(flow.target.version,0);
  assert.equal(flow.target.draftCheckContext,undefined);
  flow.scope.stop();

  const post=deferred();
  const {actions,target,reads,session,scope}=pendingCreate("supplier",post.promise);
  const saving=actions.saveActiveMasterRecord();
  session.permissionCodes.value=[];
  session.permissionCodes.value=["master.data.manage"];
  post.resolve(identityReply);
  await saving;
  assert.equal(reads.length,0);
  assert.equal(target.draftCheckContext,undefined);
  assert.equal(target.readOnly,true);
  assert.equal(target.version,null);
  scope.stop();
});

test("367 R2 refocus only accepts the current read and preserves newer dirty fields",async()=>{
  const {actions,target,reads,tabs,writes,scope}=pendingCreate();
  await actions.saveActiveMasterRecord();
  tabs.activeTabId.value="home";
  tabs.activeTabId.value=target.id;
  assert.equal(reads.length,2);
  assert.equal(reads[0].signal.aborted,true);
  reads[0].resolve(draftReply);
  await vue.nextTick();
  assert.equal(target.version,null);
  target.form.name="修改未保存";
  tabs.tabs.value[0].dirty=true;
  reads[1].resolve(draftReply);
  await vue.nextTick();
  assert.equal(target.version,0);
  assert.equal(target.originalForm.name,"球销");
  assert.equal(target.form.name,"修改未保存");
  assert.equal(tabs.tabs.value[0].dirty,true);
  await actions.auditActiveMasterRecord();
  assert.equal(writes.length,0);
  scope.stop();
});

test("367 R2 timeout at 15 seconds or non-unique, mismatched or unconfirmed data never enables audit",async t=>{
  t.mock.timers.enable({apis:["setTimeout"]});
  for (const result of ["timeout",{ok:false}, {ok:true,data:{total:0,rows:[]}},
    {ok:true,data:{total:2,rows:[createdDraft]}}, {ok:true,data:{total:1,rows:[createdDraft,createdDraft]}},
    ...[{id:"other"},{code:"B"},{version:1},{version:null},{auditStatus:"未知"},{auditStatus:"已审核"}]
      .map(patch=>({ok:true,data:{total:1,rows:[{...createdDraft,...patch}]}}))]) {
    const {actions,target,reads,writes,creates,scope}=pendingCreate();
    await actions.saveActiveMasterRecord();
    if(result==="timeout"){
      t.mock.timers.tick(14999);
      assert.equal(reads[0].signal.aborted,false);
      t.mock.timers.tick(1);
      assert.equal(reads[0].signal.aborted,true);
    }
    reads[0].resolve(result==="timeout"?draftReply:result);
    await vue.nextTick();
    assert.match(target.error,/资料已保存/);
    assert.equal(target.version,null);
    await actions.saveActiveMasterRecord();
    await actions.auditActiveMasterRecord();
    assert.equal(creates.length,1);
    assert.equal(writes.length,0);
    scope.stop();
  }
});

test("367 R2 a permission revision during POST cannot reopen a successfully created record as new",async()=>{
  const post=deferred();
  const {actions,target,reads,creates,session,scope}=pendingCreate("warehouse",post.promise);
  const saving=actions.saveActiveMasterRecord();
  session.permissionCodes.value=[];
  post.resolve(identityReply);
  await saving;
  assert.deepEqual([target.productId,target.originalCode,target.editing,target.readOnly,target.saving],["saved","A",true,true,false]);
  assert.equal(reads.length,0);
  await actions.saveActiveMasterRecord();
  assert.equal(creates.length,1);
  scope.stop();
});

test("367 view audit writes once, preserves read-only fields and changes the status in place", async () => {
  const { actions,target,writes,tabs } = editor("productName",[]);
  Object.assign(target,{editing:false,readOnly:true});
  tabs.tabs.value[0].dirty=false;
  await actions.auditActiveMasterRecord();
  assert.equal(writes.length,1);
  assert.match(writes[0].url,/productName\/A\/audit\?expectedVersion=0&expectedId=row-id$/);
  assert.equal(target.form.auditStatus,"已审核");
  assert.equal(target.readOnly,true);
  assert.equal(target.editing,false);
  await actions.auditActiveMasterRecord();
  assert.equal(writes.length,1);
});

test("367 saved view rejects unrecognized status, stale owners, busy attachments and dirty drafts at dispatch", async () => {
  const permissions = compile(read("modules/master-data/auditedMaintenance.ts"));
  const {normalizeMasterAuditStatus} = drive(section(app,"function normalizeMasterAuditStatus","function normalizeMasterStatus"),
    permissions,"normalizeMasterAuditStatus");
  for (const status of [null,undefined,"","PENDING","已反审核"]) assert.equal(normalizeMasterAuditStatus(status),"状态未知");
  for (const change of [{dirty:true},{attachmentBusy:true},{attachmentBlocked:true},{recordAccount:"B"},{recordSession:"B"},
    {version:null},{statusUpdating:true},{saving:true},{auditStatus:"状态未知"}]) {
    const { actions,target,writes,tabs } = editor("productName",[]);
    Object.assign(target,{editing:false,readOnly:true},change);
    tabs.tabs.value[0].dirty=!!change.dirty;
    if (change.auditStatus) target.originalForm.auditStatus=target.form.auditStatus=change.auditStatus;
    await actions.auditActiveMasterRecord();
    assert.equal(writes.length,0,JSON.stringify(change));
  }
});

const presetField = read("modules/master-data/product/ProductPresetField.vue");
const presetDialog = read("modules/master-data/product/ProductPresetDialog.vue");
function presetApi(transport) {
  const list = compile('const fetch = require("transport");\n' + read("services/listApi.ts"), { transport });
  return compile(read("modules/master-data/product/presets.ts"), {
    "./categoryTree": treeApi,
    "../../../services/listApi": list,
    "../../../services/masterCandidateApi": compile(read("services/masterCandidateApi.ts"), { "./listApi": list })
  });
}
const draftPreset = { id: "new-id", name: "球头", code: "球头", version: 0, status: "启用", auditStatus: "未审核" };
const presetForm = { name: " 球头 ", code: "011", remark: " 备注 " };

test("preset footer needs management permission and a successful non-exact lookup", async () => {
  const manage = vue.ref(false);
  const gate = drive(section(presetField, "const allowed =", "const options ="), {
    ...vue, props: { disabled: false }, useReadChannel: () => ({}),
    session: { hasPermission: key => key === "master.data.manage" && manage.value }
  }, "offer,matches");
  const row = { ...draftPreset, code: "011", auditStatus: "已审核" };
  const api = presetApi(url => {
    const params = new URL(url, "http://local").searchParams;
    const filters = JSON.parse(params.get("columnFilters"));
    assert.equal(filters.status.value, "启用");
    assert.equal(filters.auditStatus.value, "已审核");
    const rows = params.get("keyword") === "新" ? [] : [row];
    return Response.json({ rows, total: rows.length });
  });
  for (const [category, text, show] of [[false,"球头",false],[true," 011 ",false],[true,"球",true],[false,"新",true]]) {
    manage.value = false;
    gate.matches.value = await api.findPresets(category, text, new AbortController().signal);
    assert.equal(gate.offer.value, false);
    manage.value = true;
    assert.equal(gate.offer.value, show);
  }
  assert.match(presetField, /@lookup-button-click="search\(\)"/);
  assert.match(presetField, /#lookup-footer>\s*<button v-if="offer"/);
  assert.match(read("components/fields/FieldRenderer.vue"), /没有匹配资料[^]*<slot name="lookup-footer"/);
});

test("an exact name on a later page prevents duplicate creation", async () => {
  const row = { ...draftPreset, auditStatus: "已审核" };
  const api = presetApi(url => Response.json({ total: 30, rows: [url.includes("keyword=&") ? row : { ...row, name: "球头总成" }] }));
  const result = await api.findPresets(false, "球头", new AbortController().signal);
  assert.equal(result.canCreate, false);
  assert.equal(result.rows[0].name, "球头");
});

test("native inline preset dialog uses the shared layer, bare IME cancel and write-only close guard", () => {
  assert.match(presetDialog, /<dialog [^>]*@cancel\.prevent(?:\s|>)/);
  assert.match(presetDialog, /<ModalClose :disabled="writing" @close="backdrop.close"/);
  assert.match(presetDialog, /watch\(dialog,[^]*showLayer\(element, backdrop.close\)[^]*flush: "post"/);
  assert.match(presetDialog, /onBeforeUnmount\(\(\) => \{[^]*release\?\.\(\)/);
  assert.match(read("modules/workspace/overlayStack.ts"), /release = modalLayer\(dialog, close\)[^]*try \{ dialog.showModal\(\)[^]*dialog.close\(\); release\(\)/);
  assert.doesNotMatch(presetDialog + presetField, /:inert/);
  assert.match(presetDialog, /name: props.initial.trim\(\)/);
  assert.match(presetDialog, /if \(!active \|\| writing.value \|\| locked.value\) return/);
});

test("create then audit uses returned version and account, updating only the selected preset on the draft", async () => {
  const { actions, target, scope } = editor("product", [], false);
  Object.assign(target.form, { spec: "左", unit: "件" });
  for (const category of [false, true]) {
    const code = category ? "011" : "球头";
    const version = category ? 7 : 0;
    const base = "/api/master-data/" + (category ? "productCategory" : "productName");
    const calls = [];
    const api = presetApi((url, options) => {
      calls.push([url, options.method, options.headers["X-Account-Set-Id"], JSON.parse(options.body)]);
      return Response.json({ ...draftPreset, code, version: version + calls.length - 1, auditStatus: calls.length === 1 ? "未审核" : "已审核" });
    });
    const result = await api.createPreset(category, "tenant", () => true, presetForm);
    assert.deepEqual(calls, [[base, "POST", "tenant", { name: "球头", code, remark: "备注" }],
      [base + "/" + encodeURIComponent(code) + "/audit?expectedVersion=" + version
        + (category ? "&expectedId=new-id" : ""), "POST", "tenant", {}]]);
    const creating = vue.ref(true);
    const view = drive(section(presetField, "function finish(", "</script>"), {
      creating, matches: vue.ref(), allowed: vue.ref(true), nextTick: vue.nextTick,
      emit(event, row) {
        assert.equal(event, "select");
        actions.updateActiveMasterField(category ? "category" : "name", row.name, category ? row.id : undefined);
      }
    }, "finish");
    assert.match(presetDialog, /if \(result.row\) emit\("created", result.row\)/);
    view.finish(result.row);
    assert.equal(creating.value, false);
  }
  assert.deepEqual({ ...target.form }, { name: "球头", category: "球头", categoryId: "new-id",
    code: "A", unit: "件", spec: "左", status: "启用", auditStatus: "草稿" });
  scope.stop();
});

test("category audit binds the created id and zero version, never selecting a conflicting draft", async () => {
  const id = "916f6b72-e91f-4a50-8564-4085aa1bf28d";
  for (const returnedId of [id, undefined, " "]) {
    const calls = [];
    const api = presetApi(url => {
      calls.push(url);
      return calls.length === 1
        ? Response.json({ ...draftPreset, code: "011", id: returnedId })
        : Response.json({ message: "物料分类已变化" }, { status: 409 });
    });
    const result = await api.createPreset(true, "tenant", () => true, presetForm);
    assert.equal(result.row, undefined);
    assert.equal(result.locked, true);
    assert.match(result.error, /已创建草稿，审核未完成，请稍后审核/);
    const base = "/api/master-data/productCategory";
    assert.deepEqual(calls, returnedId === id ? [base, base + "/011/audit?expectedVersion=0&expectedId=" + id] : [base]);
  }
});

test("a failed audit locks the created draft and never publishes a selection", async () => {
  for (const status of [403, 409, 0, 200]) {
    const api = presetApi(url => {
      if (!url.includes("/audit")) return Response.json(draftPreset);
      if (!status) throw Error("offline");
      return Response.json({ ...draftPreset, status: "禁用", auditStatus: "已审核" }, { status });
    });
    const result = await api.createPreset(false, "tenant", () => true, presetForm);
    assert.match(result.error, status === 200 ? /审核结果与新建资料不一致/ : /已创建草稿，审核未完成，请稍后审核/);
    assert.equal(result.row, undefined);
    assert.equal(result.locked, true);
  }
});

test("account conflicts abort candidate, creation and audit, including a session change between writes", async () => {
  for (const stage of ["read", "create", "audit", "changed"]) {
    let calls = 0;
    const api = presetApi(() => {
      calls++;
      if (calls === 1 && ["audit", "changed"].includes(stage)) return Response.json(draftPreset);
      return Response.json({}, { status: 409, headers: { "X-Account-Conflict": "true" } });
    });
    if (stage === "read") await assert.rejects(api.findPresets(true, "球头", new AbortController().signal), /账套已切换/);
    else {
      const result = await api.createPreset(false, "tenant", () => stage !== "changed" || !calls, presetForm);
      assert.equal(result.row, undefined);
      assert.equal(result.locked, true);
      assert.match(result.error, stage === "changed" ? /已创建草稿/ : /账套已切换/);
    }
    assert.equal(calls, stage === "audit" ? 2 : 1);
  }
});

const materialFields = compile(read("modules/master-data/product/fields.ts"), {
  "../fieldContract": compile(read("modules/master-data/fieldContract.ts"))
}).productMasterFields;
const validation = compile(read("modules/master-data/product/validation.ts"));

test("material cards, four-column layout and editable fields share one ordered definition", () => {
  assert.deepEqual([...new Set(materialFields.map(f => f.section))], ["基本资料","特性与默认项","价格与附件备注"]);
  assert.deepEqual(materialFields.slice(0,2).map(f => f.name), ["category","name"]);
  const byName = Object.fromEntries(materialFields.map(field => [field.name, field]));
  assert.equal(byName.remark.type, "textarea");
  assert.equal(byName.defaultSalePrice.step,"0.000001");
  assert.equal(byName.unitVolumeCbm.step,"0.00000001");
  assert.equal(byName.taxRate.required,true);
  assert.equal(byName.taxRate.defaultValue,"13");
  assert.equal(compile(read("modules/master-data/auditedMaintenance.ts")).isMasterDataFieldEditable("product","已审核","remark"),false);
  assert.match(read("styles/base.css"),/\.master-record-page--product \.master-record-fields,\s*\.product-dialog \.master-create-fields\s*\{\s*grid-template-columns: repeat\(4,/);
});

test("material weight and tax validation preserves decimal precision and untouched historical anomalies", () => {
  const check = validation.productFormError;
  const form = { netWeight:"9999999999999999.00000002",grossWeight:"9999999999999999.00000001",taxRate:"0" };
  assert.match(check(form),/毛重/);
  assert.equal(check({...form,remark:"只改备注"},form),"");
  assert.match(check({...form,netWeight:"9999999999999999.00000003"},form),/毛重/);
  assert.equal(check({...form,grossWeight:form.netWeight}),"");
  assert.equal(check({...form,netWeight:""}),"");
  for (const taxRate of ["", "-1", "1.00001", "1e4"]) assert.match(check({taxRate}),/税率/);
  for (const netWeight of ["-1","0.123456789","10000000000000000"]) assert.match(check({taxRate:"13",netWeight}),/重量/);
});

test("copy from product details starts a separate draft without identity or attachment bytes", () => {
  const source = { code:"P", systemNo:"42", category:"成品", categoryId:"cat", name:"球销", remark:"保留",
    defaultWorkshop:"冲压",defaultWorkshopCode:"CY",drawingFileName:"a.pdf",imageFileNames:"b.png",
    drawingFileData:"pdf",imageFileData:"png",auditStatus:"已审核" };
  const {newMasterForm}=drive(section(app,"function newMasterForm","async function openMasterRecord"),{
    masterDataDefinitions:{"product-master-list":{type:"product",fields:materialFields}},
    normalizeMasterStatus: v=>v,normalizeMasterAuditStatus:v=>v,
    productAttachmentFields: compile(read("modules/master-data/product/attachments.ts")).productAttachmentFields
  },"newMasterForm");
  const draft=newMasterForm("product-master-list",source,{copy:true});
  for(const key of ["systemNo","code","drawingFileData","drawingFileName","imageFileData","imageFileNames"]) assert.equal(draft[key],"");
  assert.equal(draft.categoryId,"cat");
  assert.equal(draft.remark,"保留");
  assert.equal(draft.defaultWorkshop,"CY");
  assert.equal(draft.auditStatus,"草稿");
  assert.match(record,/defineAction\("copy"[^]*?props.persisted && props.canMaintain[^]*?!props.dirty/);
  assert.match(app,/function copyActiveProduct\(\)[^]*?openCopyMasterData\(/);
});

function referenceForm(fetchMasterCandidates, mode = {}) {
  const scope=vue.effectScope();
  const session={accountSetId:vue.ref("tenant"),masterDataSessionKey:vue.ref("session")};
  const form=vue.reactive({taxRate:"13",unit:"PCS",defaultWorkshop:"车间",defaultWarehouseCode:"仓库",defaultSupplierCode:"供应商"});
  const fields=materialFields.filter(field => field.name in form && field.lookup);
  const api=compile(lookups, {vue,"../../stores/session":{useSessionStore:()=>session},
    "../../services/masterCandidateApi":{fetchMasterCandidates}, "./product/validation":validation});
  const writes=[];
  const state=scope.run(()=>api.useMasterLookups({form,fields,originalForm:{},masterType:"product",...mode},{
    isFieldDisabled:()=>false,isFieldVisible:()=>true,isFieldRequired:()=>false,canSave:()=>true,
    clearInactiveFields(){},updateField(name,value,id = ""){
      form[name]=value;
      if (name==="category") form.categoryId=id;
    },save(){writes.push({...form});}
  }));
  return {scope,session,form,fields,state,writes};
}

test("quick create and details resolve unit, department, warehouse and supplier to exact codes before saving", async () => {
  for(const view of [record, read("modules/master-data/MasterDataFormDialog.vue")]) {
    assert.match(view,/useMasterLookups\(/);
    assert.match(view,/<MasterLookupDialog/);
    assert.match(view,/@lookup-confirm="confirmLookupHighlight"/);
  }
  const data={"unit-master-list":["PCS","件"],"production-department-list":["CY","车间"],
    "warehouse-master-selector":["WH","仓库"],"supplier-master-selector":["S","供应商"]};
  const testForm=referenceForm(async (list,query,signal)=>{
    assert.ok(signal instanceof AbortSignal);
    const [code,name]=data[list];
    const row={code,name};
    const rows=Object.entries(query.columnFilters).every(([k,v])=>row[k]===v.value)?[row]:[];
    return {ok:true,data:{rows,total:rows.length}};
  });
  await testForm.state.requestSave();
  assert.deepEqual(testForm.writes,[{taxRate:"13",unit:"PCS",defaultWorkshop:"CY",defaultWarehouseCode:"WH",defaultSupplierCode:"S"}]);
  testForm.scope.stop();
});

test("closing or switching accounts aborts material lookups and ignores late exact matches", async () => {
  for (const leave of ["close","switch"]) {
    const wait=deferred();
    let active;
    const {state,scope,session,writes,form}=referenceForm((_,query,signal)=>{active=signal;return wait.promise;});
    const saving=state.requestSave();
    if(leave==="close") scope.stop();
    else session.accountSetId.value="another";
    assert.equal(active.aborted,true);
    wait.resolve({ok:true,data:{total:1,rows:[{code:"X",name:"PCS"}]}});
    await saving;
    assert.equal(form.unit,"PCS");
    assert.deepEqual(writes,[]);
    scope.stop();
  }
});

test("material read deadline aborts the request at 15 seconds without submitting", async t => {
  t.mock.timers.enable({apis:["setTimeout"]});
  const wait=deferred();
  let active;
  const {state,scope,writes}=referenceForm((_,query,signal)=>{active=signal;return wait.promise;});
  const saving=state.requestSave();
  t.mock.timers.tick(14999);
  assert.equal(active.aborted,false);
  t.mock.timers.tick(1);
  assert.equal(active.aborted,true);
  await saving;
  assert.match(state.localError.value,/超时/);
  wait.resolve({ok:true,data:{total:1,rows:[{code:"PCS"}]}});
  await Promise.resolve();
  assert.deepEqual(writes,[]);
  scope.stop();
});

test("BOM parent OR filter applies before paging and rechecks both real flags", async () => {
  const row={status:"启用",auditStatus:"已审核",isProduce:"否",isSubcontract:"是"};
  let sent;
  const api=compile(read("services/masterCandidateApi.ts"),{"./listApi":{fetchListRows:async (_,query)=>{
    sent=query;return {ok:true,data:{rows:[row]}};
  }}});
  const get=async selection=>(await api.fetchProductCandidates({page:2,pageSize:20,keyword:"P"},selection)).ok;
  assert.equal(await get("bomParent"),true);
  assert.equal(sent.columnFilters.bomParent.value,"是");
  assert.equal(sent.page,2);
  assert.equal(await get("produce"),false);
  row.isSubcontract="否";
  assert.equal(await get("bomParent"),false);
  row.isProduce="是";
  assert.equal(await get("bomParent"),true);
  assert.equal(await get("subcontract"),false);
});

test("outsourcing parent search and picker require subcontract eligibility before pagination", async () => {
  let sent;
  const api=compile(read("services/masterCandidateApi.ts"),{"./listApi":{fetchListRows:async (_,query)=>{
    sent=query;
    return {ok:true,data:{rows:[{status:"启用",auditStatus:"已审核",isSubcontract:"否"}]}};
  }}});
  const result=await api.fetchProductCandidates({page:2,pageSize:20,keyword:"P"},"subcontract");
  assert.equal(sent.columnFilters.isSubcontract.value,"是");
  assert.equal(sent.page,2);
  assert.equal(result.ok,false);
  const view=read("modules/outsourcing/OutsourcingDocumentForm.vue");
  assert.match(view,/product-selection="subcontract"/);
  assert.match(view,/<AppReferenceInput kind="product"[^>]*product-selection="subcontract"/);
  assert.match(read("components/ui/referenceSearch.ts"),/fetchProductCandidates\(query,selection,signal\)/);
});

test("category tree keeps orphan and cyclic branches once and reveals ancestors when searching", () => {
  const items = [["A"],["B","A"],["C","missing"],["X","Y"],["Y","X"]].map(([code,parentCode])=>({id:code,name:code,code,parentCode}));
  const tree = (closed,search="")=>treeApi.categoryTree(items,new Set(closed),search).map(node=>[node.row.code,node.depth]);
  assert.deepEqual(tree([]),[["A",0],["B",1],["C",0],["X",0],["Y",1]]);
  assert.deepEqual(tree(["A","X"]),[["A",0],["C",0],["X",0]]);
  assert.deepEqual(tree(["A"],"b"),[["A",0],["B",1]]);
});

test("category defaults respect explicit false, null, manual choices, copies and existing products", () => {
  const {categoryDefaults} = compile(lookups,{vue});
  const row={defaultIsPurchase:false,defaultIsSale:true,defaultIsProduce:null,defaultIsInventory:false,
    defaultIsSubcontract:true,defaultUnitCode:"件",defaultWarehouseCode:"CK"};
  const touched=new Set(["isSale","defaultWarehouseCode"]);
  assert.deepEqual(categoryDefaults(row,touched),{isPurchase:"false",isInventory:"false",isSubcontract:"true",unit:"件"});
  assert.equal(categoryDefaults({...row,defaultCatalogVisible:true},touched).catalogVisible,"true");
  assert.equal(categoryDefaults({...row,defaultCatalogVisible:false},touched).catalogVisible,"false");
  assert.ok(!("catalogVisible" in categoryDefaults({...row,defaultCatalogVisible:false},new Set(["catalogVisible"]))));
  assert.deepEqual(categoryDefaults(row,touched,true),{});
  assert.deepEqual(categoryDefaults(row,touched,false,true),{});
  assert.deepEqual(categoryDefaults({...row,defaultUnitCode:null},new Set(["isPurchase"])).defaultWarehouseCode,"CK");
});

test("scoped name search and precise fallback keep the category and reject duplicate creation outside scope", async () => {
  const calls=[];
  const api=presetApi(url=>{
    const filters=JSON.parse(new URL(url,"http://local").searchParams.get("columnFilters"));
    calls.push(filters);
    return Response.json(filters.categoryId ? {rows:[{...draftPreset,name:"球头总成",auditStatus:"已审核"}],total:30} : {rows:[{...draftPreset,auditStatus:"已审核"}],total:1});
  });
  const result=await api.findPresets(false,"球头",new AbortController().signal,"category-a");
  assert.deepEqual(calls.map(x=>x.categoryId?.value),["category-a","category-a",undefined]);
  assert.equal(calls[1].name.value,"球头");
  assert.equal(result.canCreate,false);
  assert.match(result.message,/调整适用分类/);
});

test("inline name creation starts scoped and submits multiple bindings, category defaults are tri-state",async()=>{
  assert.match(presetDialog,/isUniversal: !props.categoryId, categoryIds: props.categoryId/);
  const calls=[];
  const api=presetApi((url,options)=>{
    calls.push(JSON.parse(options.body));
    return Response.json({...draftPreset,version:calls.length-1,auditStatus:calls.length===1?"未审核":"已审核"});
  });
  const result=await api.createPreset(false,"tenant",()=>true,{...presetForm,isUniversal:false,categoryIds:"a,b"});
  assert.equal(result.row.version,1);
  assert.equal(calls[0].categoryIds,"a,b");
  assert.equal(calls[0].isUniversal,"false");
  const fields=compile(read("modules/master-data/product-category/fields.ts"),{
    "../fieldContract":compile(read("modules/master-data/fieldContract.ts")),"../product/fields":{}
  }).productCategoryFields.filter(field=>field.name.startsWith("defaultIs"));
  assert.equal(fields.length,5);
  for (const field of fields) assert.deepEqual(field.options.map(item=>item.value),["","true","false"]);
});

test("dictionary facet aborts after 15 seconds or reset and ignores late tree responses",async t=>{
  t.mock.timers.enable({apis:["setTimeout"]});
  const state=facet(true);
  const request=state.loadCategories("",undefined,"branch");
  const old=state.pending[0];
  assert.equal(old.query.columnFilters.categoryTreeId.value,"branch");
  t.mock.timers.tick(14999);
  assert.equal(old.signal.aborted,false);
  t.mock.timers.tick(1);
  assert.equal(old.signal.aborted,true);
  old.finish(["过期"]);
  await request;
  const next=state.loadCategories();
  state.resetCategories();
  assert.equal(state.pending[1].signal.aborted,true);
  state.pending[1].finish(["旧账套"]);
  await next;
  assert.deepEqual(state.categories.value,[]);
});

test("typing an exact category code or name applies its template on blur without replacing manual values", async t => {
  t.mock.timers.enable({apis:["setTimeout"]});
  const previous = globalThis.window;
  globalThis.window = globalThis;
  try {
    const categories = [
      {id:"A",code:"X",name:"悬架",defaultIsPurchase:false,defaultIsSale:null,defaultUnitCode:"件",defaultWarehouseCode:"WH"},
      {id:"B",code:"Y",name:"底盘",defaultIsPurchase:true,defaultUnitCode:"套",defaultWarehouseCode:"WH2"}
    ];
    const field = materialFields.find(f => f.name === "category");
    for (const mode of [{}, {persisted:true}, {copiedWithoutAttachments:true}]) {
      const {state,form,scope} = referenceForm(async (list, query) => {
        assert.equal(list, "product-category-list");
        const rows = categories.filter(row => Object.entries(query.columnFilters).every(([key,v]) => row[key] === v.value));
        return {ok:true,data:{rows,total:rows.length}};
      }, mode);
      try {
        Object.assign(form, {isPurchase:"true",isSale:"true"});
        state.manualUpdate("unit","手改");
        const skip = mode.persisted || mode.copiedWithoutAttachments;
        for (const row of categories) {
          state.manualUpdate("category",row.id === "A" ? row.code : row.name);
          assert.equal(form.categoryId,"");
          state.closeLookupLater(field);
          t.mock.timers.tick(121);
          await new Promise(resolve => setImmediate(resolve));
          assert.equal(form.categoryId,row.id);
          assert.equal(form.category,row.name);
          assert.equal(form.unit,"手改");
          assert.equal(form.defaultWarehouseCode,skip ? "仓库" : row.defaultWarehouseCode);
          assert.equal(form.isPurchase,skip ? "true" : String(row.defaultIsPurchase));
          assert.equal(form.isSale,"true");
        }
      } finally { scope.stop(); }
    }
  } finally {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  }
});

test("master creation binds the record account and detects a switch before decoding the response", async () => {
  let headers, decoded = false;
  const api = compile('const fetch = require("transport");\n' + read("services/listApi.ts"), {
    transport: async (_, request) => {
      headers = request.headers;
      return {status:409,headers:new Headers({"X-Account-Conflict":"true"}),json(){decoded=true;throw Error();}};
    }
  });
  const result = await api.createMasterData("product",{code:"P"},"opened");
  assert.equal(headers["X-Account-Set-Id"],"opened");
  assert.equal(result.accountConflict,true);
  assert.equal(decoded,false);
  assert.match(app,/createMasterData\(record.type, payload, record.recordAccount\)/);
});

test("quick creation blocks stale account writes and unlocks before closing on a server conflict", async () => {
  const saving = vue.ref(false), accountSetId = vue.ref("B");
  const writes = [];
  let closed = 0;
  const {save} = drive(section(read("components/MaterialCreate.vue"),"async function save()", "</script>"), {
    openedAccount:"A",session:{accountSetId,hasPermission:()=>true},form:{},saving,reading:vue.ref(false),
    productMasterFields:[],serializeCreateOverrides,maySetOverrides:()=>false,active:true,
    close(){ assert.equal(saving.value,false); closed++; },
    async createMasterData(_,payload,account){ writes.push(account);return {ok:false,accountConflict:true}; }
  },"save");
  await save();
  assert.deepEqual(writes,[]);
  accountSetId.value = "A";
  await save();
  assert.deepEqual(writes,["A"]);
  assert.equal(closed,2);
});

test("material lookups keep readable secondary text and backdrop guards, measurements trim whitespace", () => {
  const css = read("styles/base.css");
  for (const selector of ["button small","em"]) {
    assert.match(css,new RegExp("\\.master-lookup-menu "+selector+"\\s*\\{[^}]*color:\\s*#41566e"));
  }
  const {dialogDismiss} = compile(read("modules/workspace/overlayStack.ts"));
  const box = {getBoundingClientRect:()=>({left:20,top:20,right:300,bottom:200})};
  const outside = {currentTarget:box,target:box,button:0,clientX:10,clientY:80};
  const padding = {...outside,clientX:21};
  const lookup = read("modules/master-data/MasterLookupDialog.vue");
  for (const [source,end] of [[read("components/MaterialCreate.vue"),"async function save()"],
    [presetDialog,"watch(dialog,"],[lookup,"function query("]]) {
    assert.match(source,/@pointerdown\.capture="backdrop.pointerdown" @pointercancel="backdrop.pointercancel" @click="backdrop.click"/);
    const busy=vue.ref(false), events=[];
    const {backdrop} = drive(section(source,"const backdrop =",end), {
      dialogDismiss,active:true,form:{},initialForm:"{}",reading:busy,writing:busy,saving:busy,read:{cancel:()=>events.push("abort")},emit:event=>events.push(event)
    },"backdrop");
    const gesture=(down,up)=>{ backdrop.pointerdown(down); backdrop.click(up); };
    gesture(padding,padding);
    gesture({...outside,target:{}},outside);
    gesture({...padding,clientX:299},outside);
    gesture(outside,padding);
    gesture({...outside,button:2},outside);
    gesture(outside,{...outside,button:2});
    backdrop.pointerdown(outside);
    backdrop.pointercancel();
    backdrop.click(outside);
    if (source !== lookup) {
      backdrop.pointerdown(outside);
      busy.value=true;
      backdrop.click(outside);
      gesture(outside,outside);
      backdrop.pointerdown(outside);
      busy.value=false;
      backdrop.click(outside);
    }
    assert.deepEqual(events,[]);
    gesture(outside,outside);
    assert.deepEqual(events,source === lookup ? ["abort","close"] : ["close"]);
  }
  assert.equal(validation.measurementError(" 1.00000001 "," 1.00000002 "," 0.3 "),"");
  assert.equal(validation.measurementError(" 1.00000002 "," 1.00000001 "," "),"毛重不能小于净重");
});

test("391 product lookups share a restricted selector and never fetch the ledger", async () => {
  const requests=[];
  const api=compile(read("services/masterCandidateApi.ts"),{"./listApi":{fetchListRows:async(key,q)=>{
    requests.push(key);
    assert.equal(q.columnFilters.auditStatus.value,"已审核");
    return {ok:true,data:{rows:[]}};
  }}});
  for(const key of ["product-master-list","product-master-selector"]) await api.fetchMasterCandidates(key,{});
  await api.fetchProductCandidates({},"bomParent");
  assert.deepEqual(requests,Array(3).fill("product-master-selector"));
  assert.match(read("components/useMaterialCatalog.ts"),/hasPermission\(PERMISSIONS.MASTER_PRODUCT_READ\) \? collect/);
});

test("391 losing product write discards new records and restores persisted records before read is revoked", () => {
  const records={old:{id:"old",title:"旧",listKey:"product-master-list",originalCode:"A",form:{spec:"dirty"},
    type:"product",fields:[{name:"drawingFileName"},{name:"imageFileNames"}],attachmentDirtyGroups:["drawing","image"],
    originalForm:{spec:"saved",drawingFileName:"saved.pdf"},editing:true},fresh:{id:"fresh",originalCode:"",listKey:"product-master-list"}};
  const open=["old","fresh","product-master-list"].map(id=>({id,dirty:true}));
  let handler;
  const session={permissionCodes:vue.ref(["master.product.read","sales.order.read"])};
  const closed=[];
  drive(section(app,'watch(() => [...new Set(session.permissionCodes.value)].sort().join("|")','onBeforeUnmount(() => { tabDetailRead.cancel()'),{
    watch:(read,callback)=>{handler=callback;},session,masterRecords:records,masterDataDefinitions:{"product-master-list":{}},
    tabs:{tabs:{value:open},closeNow:id=>{closed.push(id);open.splice(open.findIndex(row=>row.id===id),1);}},
    canMaintainMasterRecord:()=>false,updateMasterTabTitle(){},
  },"");
  handler("read","master.product.read|master.product.write|sales.order.read");
  assert.deepEqual(closed,["fresh"]);
  assert.equal(records.old.form.spec,"saved");
  assert.equal(records.old.form.drawingFileName,"saved.pdf");
  assert.deepEqual(records.old.attachmentDirtyGroups,[]);
  const {buildMasterDataPatch}=drive(section(app,"function buildMasterDataPatch","function serializeMasterDataPatchValue"),
    {...compile(read("modules/master-data/product/attachments.ts")),overrideFields,isMasterDataFieldEditable:()=>true},"buildMasterDataPatch");
  assert.deepEqual(buildMasterDataPatch(records.old).changes,{});
  assert.equal(records.old.readOnly,true);
  assert.equal(open[0].dirty,false);
  session.permissionCodes.value=["sales.order.read"];
  handler("sales.order.read","master.product.read|sales.order.read");
  assert.deepEqual(closed,["fresh","old","product-master-list"]);
  assert.deepEqual(records,{});
  assert.match(section(app,"async function reverseAuditActiveMasterRecord","async function toggleActiveMasterStatus"),/record.editing = canMaintainMasterRecord\(record\)/);
});

test("391 material sidebar, ledger and retry permissions stay independent",()=>{
  const grants=new Set(["master.product.read","master.product.audit"]);
  const deps={props:{listKey:"product-master-list"},session:{hasPermission:key=>grants.has(key)},computed:vue.computed,
    canReadCurrentList:{get value(){return grants.has("master.product.read");}},
    canMaintainCurrentList:vue.ref(false),isProductMasterList:vue.ref(true),categoryControls:nav.categoryControls,ref:vue.ref};
  const {allowedMasterAction,categoryUI}=drive(section(list,"function allowedMasterAction","const masterMaintenance ="),deps,"allowedMasterAction,categoryUI");
  assert.equal(allowedMasterAction("reverse"),true);
  assert.equal(allowedMasterAction("delete"),false);
  const opened=[];
  const {openMasterDataImportTargetList:go}=drive(section(app,"function openMasterDataImportTargetList","function openAccountSetSettings"),
    {...deps,tabs:{openTab:t=>opened.push(t.id)},masterDataImportDefinitionForList:listKey=>({listKey}),activeModuleName:vue.ref("")},
    "openMasterDataImportTargetList");
  go("product-master-list");
  grants.delete("master.product.read");
  grants.add("master.product.write");
  grants.add("master.product.delete");
  deps.canMaintainCurrentList.value=true;
  go("product-master-list");
  assert.deepEqual(opened,["product-master-list"]);
  for (const action of ["audit","reverse","delete","write"]) assert.equal(allowedMasterAction(action),false);
  assert.match(list,/visible: canReadCurrentList.value && supportsCreateCurrentList.value/);
  assert.equal(categoryUI.value.manage,false);
  assert.match(list,/:can-maintain="allowedMasterAction\(masterMaintenance.receipt.value.action\)"/);
  assert.match(list,/categoryUI.value.manage[^]*?presetCreate.value = undefined/);
  assert.match(list,/props.listKey === "product-master-list"\) return session.hasPermission\(PERMISSIONS.MASTER_PRODUCT_READ\)/);
});

test("391 ActionConfirm cancellation invalidates a pending mount and releases the open layer",async()=>{
  const src=read("components/ActionConfirm.vue");
  const panel=vue.ref({}); let opens=0,closed=0,fail=false;
  const {ask,finish}=drive(section(src,"const message =","defineExpose"),{
    panel,options:vue.ref({}),ref:vue.ref,nextTick:vue.nextTick,onBeforeUnmount(){},dialogDismiss:close=>({close}),
    showLayer(){if(fail)throw Error("closed");opens++;return ()=>closed++;},
  },"ask,finish");
  const first=ask("A");finish();
  assert.equal(await first,"");
  assert.equal(opens,0);
  const second=ask("B");await vue.nextTick();finish();
  assert.equal(await second,"");assert.equal(closed,1);
  fail=true;assert.equal(await ask("C"),"");
  assert.match(src,/@pointerdown.capture=/);
  assert.match(src,/cancel: \(\) => finish\(\)/);
  for (const file of ["production/production-task/ProductionTaskForm","production/production-plan/ProductionPlanForm",
      "purchase/purchase-requisition/PurchaseRequisitionForm","outsourcing/OutsourcingDocumentForm"]) {
    const source=read("modules/"+file+".vue");
    assert.match(source,/actionConfirm.value\?\.cancel\(\)/);
    const reverse=section(source,"async function reverse()","\n}");
    assert.ok(reverse.indexOf("ask(")<reverse.search(/saving.value = true|busy.value=true|beginRequest\(\)|await submitOnce/));
    if(!file.includes("production-plan")) for(const state of ["stale","loadingDetail","pendingWrites","settling","externallyDeleted"])
      assert.ok(source.includes("!ownerTab."+state));
  }
});

test("category parents show numeric paths, exclude the full subtree and allow audited rename only", () => {
  const rows = [["1000","螺丝","100"],["100","五金","002"],["015","标准件"],["002","原材料"],["001","成品总成"]]
    .map(([code,name,parentCode])=>({code,name,parentCode,id:code}));
  assert.deepEqual(treeApi.parentOptions(rows).map(row=>row.code),["001","002","015","100","1000"]);
  assert.deepEqual(treeApi.parentOptions(rows,"002").map(row=>row.label),["成品总成","标准件"]);
  assert.equal(treeApi.parentOptions(rows).at(-1).label,"原材料 / 五金 / 螺丝");
  assert.deepEqual(treeApi.categoryTree(rows,new Set(),"").map(node=>node.row.code),["001","002","100","1000","015"]);
  const editable=compile(read("modules/master-data/auditedMaintenance.ts")).isMasterDataFieldEditable;
  assert.equal(editable("productCategory","已审核","name"),true);
  for (const key of ["code","parentCode","remark","sortNo"]) assert.equal(editable("productCategory","已审核",key),false);
});

test("quick category creation checks raw digits and audits the allocated code with its original identity",async()=>{
  const calls=[];
  const api=presetApi((url,options)=>{
    calls.push([url,JSON.parse(options.body)]);
    return Response.json({...draftPreset,code:"1000",version:calls.length-1,
      ...(calls.length===1 ? {defaultCatalogVisible:true} : {auditStatus:"已审核"})});
  });
  for (const code of ["A"," 01","1e3","1-1"," "]) {
    const rejected=await api.createPreset(true,"tenant",()=>true,{...presetForm,code});
    assert.match(rejected.error,/数字/);
  }
  assert.equal(calls.length,0);
  const result=await api.createPreset(true,"tenant",()=>true,{...presetForm,code:"",parentCode:"001",expectedParentId:"root-id"});
  assert.equal(calls[0][1].parentCode,"001");
  assert.equal(calls[0][1].expectedParentId,"root-id");
  assert.match(calls[1][0],/1000\/audit\?expectedVersion=0&expectedId=new-id$/);
  assert.equal(result.row.defaultCatalogVisible,true);
});

test("category editor submits the loaded target identity and the selected parent identity", async () => {
  const { actions,writes,scope }=editor("productCategory",[{name:"parentCode"}]);
  try {
    actions.updateActiveMasterField("parentCode","016","parent-uuid");
    await actions.saveActiveMasterRecord();
    assert.deepEqual(writes[0].body,{version:0,expectedId:"row-id",expectedParentId:"parent-uuid",changes:{parentCode:"016"}});
  } finally { scope.stop(); }
});

test("category reference setup searches both keys, excludes descendants, scopes ESC and discards stale role reads", async () => {
  const {parse,compileScript}=requireFrontend("@vue/compiler-sfc");
  const source=read("modules/master-data/product-category/CategoryReferenceField.vue");
  const component=compileScript(parse(source).descriptor,{id:"category-reference"});
  const session=compile(read("stores/session.ts"),{vue}).useSessionStore();
  const dialog={querySelector:()=>null,contains:()=>false};
  let escape,closed=0;
  const stack=compile('const {window,document}=require("browser");\n'+read("modules/workspace/overlayStack.ts"),{
    browser:{window:{addEventListener:(_,fn)=>{ escape=fn; },removeEventListener:()=>{escape=undefined;}},
      document:{querySelector:()=>dialog}}
  });
  const pop=stack.pushOverlay(()=>closed++,dialog);
  const key=extra=>({key:"Escape",preventDefault(){},stopImmediatePropagation(){},...extra});
  const pending=[],changes=[];
  function request() { const item=deferred(); pending.push(item); return item.promise; }
  const field=compile(component.content,{vue,"../../workspace/overlayStack":stack,
    "../../../services/listApi":{fetchListRows:request},"../../../services/masterCandidateApi":{fetchMasterCandidates:request},
    "../../../stores/session":{useSessionStore:()=>session},"../useReadChannel":compile(read("modules/master-data/useReadChannel.ts"),{vue}),
    "../product/categoryTree":treeApi}).default;
  const props=vue.reactive({field:{name:"parentCode"},self:"002",value:"001",selectedId:"root"});
  const scope=vue.effectScope();
  const state=scope.run(()=>field.setup(props,{expose(){},emit:(...args)=>changes.push(args)}));
  const resolve=async (i,rows)=>{
    pending[i].resolve({ok:true,data:{rows,total:rows.length}});
    await new Promise(done=>setImmediate(done));
  };
  try {
    state.toggle.value={contains:()=>false,querySelector:()=>null,focus(){}};
    session.userRoleCode.value="role2";
    session.permissionCodes.value=["master.data.manage"];
    await resolve(2,[{code:"001",name:"成品",id:"root"},{code:"002",name:"自身",id:"self"},
      {code:"003",parentCode:"002",name:"子",id:"child"},{code:"004",parentCode:"003",name:"孙",id:"grand"},
      {code:"015",parentCode:"001",name:"标准件",id:"part"}]);
    for (const i of [0,1]) await resolve(i,[{code:"999",name:"旧权限",id:"stale"}]);
    assert.equal(state.selected.value,"成品");
    assert.deepEqual(state.options.value.map(row=>row.code),["001","015"]);
    state.show();
    state.query.value="015";
    assert.equal(state.matches.value[0].label,"成品 / 标准件");
    state.query.value="标准";
    assert.equal(state.matches.value[0].code,"015");
    for (const marker of [{keyCode:229},{isComposing:true}]) {
      state.selectMatch(key(marker));
      state.closeMenu(key(marker));
      escape(key(marker));
      assert.equal(state.open.value,true);
      assert.equal(changes.length,0);
    }
    state.closeMenu(key({repeat:true}));
    assert.equal(state.open.value,true);
    escape(key());
    assert.equal(state.open.value,false);
    assert.equal(closed,0);
    escape(key());
    assert.equal(closed,1);
    state.show();
    state.query.value="015";
    state.selectMatch(key());
    assert.deepEqual(changes,[["change","015","part"]]);
    props.field={name:"defaultWarehouseCode",lookup:{listKey:"warehouse-master-selector"}};
    assert.equal(state.options.value.length,0);
    await resolve(3,[{id:"a",name:"总仓",code:"CK01"},{id:"b",name:"总仓",code:"CK02"}]);
    state.show();
    assert.deepEqual(state.matches.value.map(row=>row.label),["总仓（CK01）","总仓（CK02）"]);
    state.query.value="ck02";
    assert.equal(state.matches.value.length,1);
  } finally { scope.stop(); pop(); }
  assert.equal(escape,undefined);
});

test("category grid, selector and preset candidate display the parent name instead of the raw code",()=>{
  const registry=read("modules/master-data/registry.ts");
  const definition=drive("const definitions={"+section(registry,'  "product-category-list": {','  "unit-master-list": {')+"};",
    {MASTER_DATA_MAINTAIN_PERMISSION:"manage",productCategoryFields:[]},"definitions").definitions["product-category-list"];
  const row={code:"100",name:"螺丝",parentCode:"001",parentName:"紧固件"};
  for (const columns of [definition.listColumns,definition.selectorColumns]) {
    const parent=columns.find(c=>c.title==="上级分类" && c.visible);
    assert.equal(row[parent.field],"紧固件");
    assert.ok(!columns.some(c=>["parentCode","sortNo"].includes(c.field)));
  }
  const {options}=drive(section(read("modules/master-data/product/ProductPresetField.vue"),"const options = computed","let timer:"),
    {computed:vue.computed,matches:vue.ref({rows:[row]}),category:vue.ref(true)},"options");
  assert.equal(options.value[0].secondary,"紧固件");
});

test("单位详情禁用启用独立，删除绑定版本和身份并反馈刷新", async () => {
  const messages=[], refresh=[]
  const { actions, writes, target, tabs, masterRecords, scope } = editor("unit", [{name:"code"}], true, {
    appFeedback:{confirm:async()=>true,success:message=>messages.push(message)},refreshImportedList:key=>refresh.push(key)
  })
  try {
    tabs.tabs.value[0].dirty=false
    await actions.auditActiveMasterRecord()
    await actions.reverseAuditActiveMasterRecord()
    await actions.toggleActiveMasterStatus()
    await actions.toggleActiveMasterStatus()
    await actions.deleteActiveMasterRecord()
    assert.deepEqual(writes.map(w=>[w.method,w.url]),[
      ["POST","/api/master-data/unit/A/audit?expectedId=row-id"],
      ["POST","/api/master-data/unit/A/reverse?expectedId=row-id"],
      ["PATCH","/api/master-data/unit/A/status?expectedVersion=2&expectedId=row-id"],
      ["PATCH","/api/master-data/unit/A/status?expectedVersion=3&expectedId=row-id"],
      ["DELETE","/api/master-data/unit/A?expectedVersion=4&expectedId=row-id"]
    ])
    assert.deepEqual(messages,["已删除单位：A"])
    assert.deepEqual(refresh,["unit-master-list"])
    assert.equal(masterRecords[target.id],undefined)
  } finally { scope.stop() }
})

test("同码重建后旧详情保存被拒，异常成功回包也不能替换八类主档身份或删除新档", async () => {
  for (const type of ["product","productCategory","productName","unit","warehouse","productionDepartment","customer","supplier"]) {
    for (const conflict of [true,false]) {
      const requests=[]
      const {actions,target,tabs,writes,scope}=editor(type,[{name:"remark"}],true,{
        patchMasterData:async (kind,code,body)=>{
          requests.push([kind,code,body])
          return conflict ? {ok:false,status:409,message:"资料已变化"} :
            {ok:true,data:{rows:[{id:"new-id",version:1,code,auditStatus:"草稿"}]}}
        }
      })
      try {
        actions.updateActiveMasterField("remark","旧页")
        await actions.saveActiveMasterRecord()
        assert.deepEqual(requests,[[type,"A",{version:0,expectedId:"row-id",changes:{remark:"旧页"}}]])
        assert.match(target.error,/变化/)
        assert.equal(target.productId,"row-id")
        assert.equal(target.version,0)
        assert.equal(tabs.tabs.value[0].dirty,true)
        await actions.deleteActiveMasterRecord()
        assert.equal(writes.length,0)
      } finally { scope.stop() }
    }
  }
})

test("详情删除触发当前列表重载，切换列表时交由原列表上下文加载",()=>{
  assert.match(app,/:refresh-revision="importRevisions\[tabs.activeTabId.value\]"/)
  const props=vue.reactive({listKey:"unit-master-list",refreshRevision:0})
  let reloads=0
  const scope=vue.effectScope()
  try {
    scope.run(()=>drive(section(list,"watch([() => props.listKey, () => props.refreshRevision]", "onMounted(loadCurrentList)"),
      {props,reload:()=>reloads++,watch:(sources,cb)=>vue.watch(sources,cb,{flush:"sync"})},""))
    props.refreshRevision++
    assert.equal(reloads,1)
    props.listKey="warehouse-master-list"
    assert.equal(reloads,1)
  } finally { scope.stop() }
})
